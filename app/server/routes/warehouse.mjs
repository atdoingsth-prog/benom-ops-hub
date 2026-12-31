import { Router } from 'express';
import fs from 'node:fs';
import readline from 'node:readline';
import * as XLSX from 'xlsx';
import { dbAll, dbBatch, dbBulkWrite, dbGet, dbRun } from '../db.mjs';
import { requirePerm } from '../auth.mjs';
import { getServerCache, setServerCache } from '../lib/cache.mjs';
import { isMailerConfigured, sendTransactionalEmail } from '../mailer.mjs';
import {
  batchQueryByIds,
  clearServerCache,
  evaluateToanNhatCutoff,
  fastCsvLine,
  getVnDateTime,
  getVnIsoDate,
  logAudit,
  nextSlipNo,
  num,
  upload,
  uploadDisk,
  wrap,
} from '../lib/helpers.mjs';
import { hasPermission } from '../../shared/permissions.mjs';
import { warehouseAgingRouter } from './warehouseAgingRoutes.mjs';
import { store1001Router } from './store1001Routes.mjs';
import { cycleCountRouter } from './cycleCountRoutes.mjs';

export const warehouseRouter = Router();

// ─── SLIPS (NK / XK — 3-STAGE WORKFLOW + PACKING RULES) ──────
const SLIP_ITEM_COLS = `id, slip_id, barcode, product_name, unit, qty, actual_qty, note,
  COALESCE(boxes_per_unit, 1) as boxes_per_unit,
  COALESCE(units_per_box, 1) as units_per_box,
  COALESCE(wh_cartons_req, 0) as wh_cartons_req,
  wh_cartons_actual,
  COALESCE(part_counts_json, '') as part_counts_json`;

function parseBoxComponents(jsonStr) {
  try {
    const arr = JSON.parse(jsonStr || '[]');
    return Array.isArray(arr) ? arr.map(String) : [];
  } catch {
    return [];
  }
}

function calcPackingForQty(qtyPcs, boxesPerUnit = 1, unitsPerBox = 1, components = []) {
  const bpu = Math.max(1, Number(boxesPerUnit) || 1);
  const upb = Math.max(1, Number(unitsPerBox) || 1);
  const q = Number(qtyPcs) || 0;
  const cartons = bpu > 1 ? q * bpu : (upb > 1 ? Number((q / upb).toFixed(2)) : q);
  let partCounts = '';
  if (bpu > 1) {
    const parts = Array.from({ length: bpu }, (_, idx) => ({
      label: components[idx] || `Kiện ${idx + 1}/${bpu}`,
      req: q,
      actual: null,
    }));
    partCounts = JSON.stringify(parts);
  }
  return { boxes_per_unit: bpu, units_per_box: upb, wh_cartons_req: cartons, part_counts_json: partCounts };
}

warehouseRouter.get('/api/slips', requirePerm('warehouse', 'view'), wrap(async (req, res) => {
  const type = (req.query.type || '').trim();
  const status = (req.query.status || '').trim();
  const whCode = (req.query.warehouse_code || '').trim();
  const limit = Math.max(1, Math.min(150, Number(req.query.limit) || 40));
  const offset = Math.max(0, Number(req.query.offset) || 0);
  const clauses = [];
  const params = [];
  if (type) { clauses.push('slip_type = ?'); params.push(type); }
  if (status) { clauses.push('status = ?'); params.push(status); }
  if (whCode) { clauses.push('warehouse_code = ?'); params.push(whCode); }
  const where = clauses.length ? ` WHERE ${clauses.join(' AND ')}` : '';

  const [countRow, slips] = await Promise.all([
    dbGet(`SELECT COUNT(*) as c FROM warehouse_slips${where}`, params),
    dbAll(`SELECT * FROM warehouse_slips${where} ORDER BY slip_date DESC, id DESC LIMIT ? OFFSET ?`, [...params, limit, offset]),
  ]);
  res.setHeader('X-Total-Count', String(countRow?.c || slips.length));

  const slipIds = slips.map(s => s.id);
  const allItems = await batchQueryByIds(`SELECT ${SLIP_ITEM_COLS} FROM warehouse_slip_items WHERE slip_id IN`, slipIds);
  const itemMap = new Map();
  for (const it of allItems) {
    const arr = itemMap.get(it.slip_id) || [];
    arr.push(it);
    itemMap.set(it.slip_id, arr);
  }
  res.json(slips.map(s => ({ ...s, items: itemMap.get(s.id) || [] })));
}));

// Static /by-no/:slipNo MUST stay before /:id (CS-005)
warehouseRouter.get('/api/slips/by-no/:slipNo', requirePerm('warehouse', 'view'), wrap(async (req, res) => {
  const slipNo = String(req.params.slipNo || '').trim();
  if (!slipNo) return res.status(400).json({ error: 'Thiếu số phiếu kho' });
  const slip = await dbGet('SELECT * FROM warehouse_slips WHERE slip_no = ?', [slipNo]);
  if (!slip) return res.status(404).json({ error: `Không tìm thấy phiếu kho ${slipNo}` });
  const items = await dbAll(`SELECT ${SLIP_ITEM_COLS} FROM warehouse_slip_items WHERE slip_id = ? ORDER BY id ASC`, [slip.id]);
  res.json({ ...slip, items });
}));

warehouseRouter.get('/api/slips/:id', requirePerm('warehouse', 'view'), wrap(async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id) || id <= 0) return res.status(400).json({ error: 'Mã phiếu kho không hợp lệ' });
  const slip = await dbGet('SELECT * FROM warehouse_slips WHERE id = ?', [id]);
  if (!slip) return res.status(404).json({ error: 'Không tìm thấy phiếu kho' });
  const items = await dbAll(`SELECT ${SLIP_ITEM_COLS} FROM warehouse_slip_items WHERE slip_id = ? ORDER BY id ASC`, [slip.id]);
  res.json({ ...slip, items });
}));

const WH_NAMES = {
  '9005': 'Kho 9005 (DC Toàn Nhất)',
  '3001': 'Store 3001 (Showroom)',
  '1001': 'Store 1001 (Aeon Mall Bình Tân)',
};

async function applyStore1001StockDelta(slip, items) {
  if (!slip || String(slip.warehouse_code) !== '1001') return;
  if (!Array.isArray(items) || items.length === 0) return;
  const isNk = slip.slip_type === 'NK';
  const nowStr = getVnDateTime();
  for (const it of items) {
    const bc = String(it.barcode || '').trim();
    const qty = Math.abs(num(it.actual_qty !== null && it.actual_qty !== undefined ? it.actual_qty : it.qty));
    if (!bc || qty <= 0) continue;
    if (isNk) {
      await dbRun(
        `INSERT INTO store_1001_stock (barcode, product_name, scan_qty, note, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(barcode) DO UPDATE SET
           scan_qty = store_1001_stock.scan_qty + excluded.scan_qty,
           product_name = COALESCE(NULLIF(store_1001_stock.product_name, ''), excluded.product_name),
           note = ?,
           updated_at = excluded.updated_at`,
        [bc, String(it.product_name || '').trim(), qty, `Nhập từ phiếu ${slip.slip_no}`, nowStr, `Cộng +${qty} từ ${slip.slip_no}`]
      );
    } else {
      await dbRun(
        `UPDATE store_1001_stock SET scan_qty = MAX(0, scan_qty - ?), note = ?, updated_at = ? WHERE barcode = ?`,
        [qty, `Trừ -${qty} từ ${slip.slip_no}`, nowStr, bc]
      );
    }
  }
}

// ─── INTER-WAREHOUSE TRANSFER (9005 <-> 3001 <-> 1001): Creates linked XK (source) + NK (target) ───
warehouseRouter.post('/api/slips/transfer', requirePerm('warehouse', 'create'), wrap(async (req, res) => {
  const b = req.body || {};
  const fromWh = String(b.from_warehouse || '').trim();
  const toWh = String(b.to_warehouse || '').trim();
  const validWhs = new Set(['9005', '3001', '1001']);
  if (!validWhs.has(fromWh) || !validWhs.has(toWh)) {
    return res.status(400).json({ error: 'Kho xuất / Kho nhận không hợp lệ (chọn 9005, 3001 hoặc 1001).' });
  }
  if (fromWh === toWh) {
    return res.status(400).json({ error: 'Kho xuất và Kho nhận phải khác nhau.' });
  }
  const slipItems = Array.isArray(b.items) ? b.items : [];
  if (slipItems.length === 0) {
    return res.status(400).json({ error: 'Vui lòng thêm ít nhất 1 sản phẩm để chuyển kho.' });
  }

  const barcodes = Array.from(new Set(slipItems.map(it => String(it.barcode || '').trim()).filter(Boolean)));
  const prodRows = await batchQueryByIds(
    `SELECT barcode, name_vn, COALESCE(boxes_per_unit, 1) as boxes_per_unit, COALESCE(units_per_box, 1) as units_per_box, COALESCE(box_components_json, '') as box_components_json FROM products WHERE barcode IN`,
    barcodes
  );
  const prodMap = new Map(prodRows.map(p => [String(p.barcode || '').trim(), p]));

  const xkPrepared = [];
  const nkPrepared = [];
  for (const it of slipItems) {
    const bc = String(it.barcode || '').trim();
    const qty = Math.abs(num(it.qty));
    if (!bc || qty <= 0) continue;
    const prod = prodMap.get(bc);
    const bpu = Math.max(1, Number(prod?.boxes_per_unit) || 1);
    const upb = Math.max(1, Number(prod?.units_per_box) || 1);
    const name = String(it.product_name || prod?.name_vn || bc).trim();
    if (fromWh === '9005' && upb > 1 && qty % upb !== 0) {
      return res.status(400).json({
        error: `Mã ${bc} (${name}) đóng ${upb} pcs/thùng — Kho 9005 xuất nguyên thùng, vui lòng nhập bội số ${upb} pcs.`,
      });
    }
    const comps = parseBoxComponents(prod?.box_components_json);
    const packXk = fromWh === '9005' ? calcPackingForQty(qty, bpu, upb, comps) : { boxes_per_unit: 1, units_per_box: 1, wh_cartons_req: qty, part_counts_json: [] };
    const packNk = toWh === '9005' ? calcPackingForQty(qty, bpu, upb, comps) : { boxes_per_unit: 1, units_per_box: 1, wh_cartons_req: qty, part_counts_json: [] };
    const unit = String(it.unit || 'Cái').trim();
    const note = String(it.note || '').trim();
    xkPrepared.push({ barcode: bc, product_name: name, unit, qty, note, ...packXk });
    nkPrepared.push({ barcode: bc, product_name: name, unit, qty, note, ...packNk });
  }
  if (xkPrepared.length === 0) {
    return res.status(400).json({ error: 'Vui lòng nhập số lượng > 0 cho ít nhất 1 sản phẩm.' });
  }

  const today = getVnIsoDate();
  const slipDate = String(b.slip_date || '').trim() || today;
  const expectedDate = String(b.expected_date || '').trim() || today;
  const expectedTime = String(b.expected_time || '09:00').trim();
  const carrier = String(b.carrier || 'Nội bộ / Ahamove').trim();
  const notes = String(b.notes || '').trim();
  const createdBy = b.created_by || req.user.full_name || req.user.email;

  const xkSlipNo = await nextSlipNo('XK');
  const nkSlipNo = await nextSlipNo('NK');
  const cutoffWarn = fromWh === '9005' ? evaluateToanNhatCutoff(expectedDate, expectedTime) : '';

  const xkIns = await dbRun(`
    INSERT INTO warehouse_slips (slip_no, slip_type, slip_date, expected_date, expected_time, created_by, partner_code, partner_name, carrier, warehouse_code, target_warehouse, linked_slip_no, purpose, ref_invoice, ref_po, status, cutoff_warning, notes)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
  `, [
    xkSlipNo, 'XK', slipDate, expectedDate, expectedTime, createdBy,
    toWh, WH_NAMES[toWh] || `Kho ${toWh}`, carrier,
    fromWh, toWh, nkSlipNo,
    `Chuyển kho nội bộ (${fromWh} → ${toWh})`,
    '', '', 'Sent', cutoffWarn, notes,
  ]);
  const xkId = Number(xkIns.lastInsertRowid);

  const nkIns = await dbRun(`
    INSERT INTO warehouse_slips (slip_no, slip_type, slip_date, expected_date, expected_time, created_by, partner_code, partner_name, carrier, warehouse_code, target_warehouse, linked_slip_no, purpose, ref_invoice, ref_po, status, cutoff_warning, notes)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
  `, [
    nkSlipNo, 'NK', slipDate, expectedDate, expectedTime, createdBy,
    fromWh, WH_NAMES[fromWh] || `Kho ${fromWh}`, carrier,
    toWh, fromWh, xkSlipNo,
    `Nhận hàng chuyển kho (${fromWh} → ${toWh})`,
    '', '', 'Sent', '', notes,
  ]);
  const nkId = Number(nkIns.lastInsertRowid);

  await dbBatch([
    ...xkPrepared.map(it => ({
      sql: `INSERT INTO warehouse_slip_items (slip_id, barcode, product_name, unit, qty, boxes_per_unit, units_per_box, wh_cartons_req, part_counts_json, note) VALUES (?,?,?,?,?,?,?,?,?,?)`,
      args: [xkId, it.barcode, it.product_name, it.unit, it.qty, it.boxes_per_unit, it.units_per_box, it.wh_cartons_req, JSON.stringify(it.part_counts_json), it.note],
    })),
    ...nkPrepared.map(it => ({
      sql: `INSERT INTO warehouse_slip_items (slip_id, barcode, product_name, unit, qty, boxes_per_unit, units_per_box, wh_cartons_req, part_counts_json, note) VALUES (?,?,?,?,?,?,?,?,?,?)`,
      args: [nkId, it.barcode, it.product_name, it.unit, it.qty, it.boxes_per_unit, it.units_per_box, it.wh_cartons_req, JSON.stringify(it.part_counts_json), it.note],
    })),
  ]);

  await logAudit(
    req,
    'CREATE_TRANSFER',
    'WAREHOUSE_SLIP',
    `${xkSlipNo}↔${nkSlipNo}`,
    `Tạo lệnh chuyển kho ${fromWh} → ${toWh}: Xuất ${xkSlipNo} & Nhập ${nkSlipNo} (${xkPrepared.length} SKU)`
  );
  clearServerCache();
  res.status(201).json({
    ok: true,
    xk_id: xkId,
    xk_slip_no: xkSlipNo,
    nk_id: nkId,
    nk_slip_no: nkSlipNo,
    from_warehouse: fromWh,
    to_warehouse: toWh,
    items_count: xkPrepared.length,
    cutoff_warning: cutoffWarn,
  });
}));

warehouseRouter.post('/api/slips', requirePerm('warehouse', 'create'), wrap(async (req, res) => {
  const b = req.body;
  const slipType = b.slip_type === 'NK' ? 'NK' : 'XK';
  const whCode = String(b.warehouse_code || '9005').trim();
  const slipItems = Array.isArray(b.items) ? b.items : [];
  if (slipItems.length === 0) return res.status(400).json({ error: 'Vui lòng thêm ít nhất 1 dòng sản phẩm cho phiếu.' });

  const barcodes = Array.from(new Set(slipItems.map(it => String(it.barcode || '').trim()).filter(Boolean)));
  const prodRows = await batchQueryByIds(
    `SELECT barcode, name_vn, COALESCE(boxes_per_unit, 1) as boxes_per_unit, COALESCE(units_per_box, 1) as units_per_box, COALESCE(box_components_json, '') as box_components_json FROM products WHERE barcode IN`,
    barcodes
  );
  const prodMap = new Map(prodRows.map(p => [p.barcode, p]));

  const preparedItems = [];
  for (const it of slipItems) {
    const bc = String(it.barcode || '').trim();
    const prod = prodMap.get(bc);
    const qty = Math.max(1, num(it.qty) || 1);
    const bpu = Math.max(1, Number(it.boxes_per_unit ?? prod?.boxes_per_unit) || 1);
    const upb = Math.max(1, Number(it.units_per_box ?? prod?.units_per_box) || 1);
    const name = String(it.product_name || prod?.name_vn || '').trim();
    if (whCode === '9005' && upb > 1 && qty % upb !== 0) {
      return res.status(400).json({
        error: `Mã ${bc} (${name}) đóng ${upb} pcs/thùng — Kho 9005 Toàn Nhất quản lý nguyên thùng để tính CBM, không xuất/nhập lẻ ${qty} pcs. Vui lòng chọn bội số ${upb} pcs (hoặc lấy hàng lẻ tại Store 3001).`,
      });
    }
    const comps = parseBoxComponents(prod?.box_components_json);
    const pack = calcPackingForQty(qty, bpu, upb, comps);
    preparedItems.push({
      barcode: bc,
      product_name: name,
      unit: it.unit || (upb > 1 || bpu > 1 ? 'Cái/Bộ' : 'Thùng'),
      qty,
      note: String(it.note || '').trim(),
      ...pack,
    });
  }

  const slipNo = await nextSlipNo(slipType);
  const warning = whCode === '9005' ? evaluateToanNhatCutoff(b.expected_date, b.expected_time) : '';
  const initStatus = b.status === 'Draft' ? 'Draft' : 'Sent';
  const defaultPartner = whCode === '3001' ? 'NCC Giao trực tiếp (Store 3001)' : 'Toàn Nhất Logistics';
  const defaultPurpose = whCode === '3001'
    ? (slipType === 'NK' ? 'Nhập hàng Traffic / PO về Store 3001' : 'Xuất hàng tại Store 3001')
    : (slipType === 'NK' ? 'Nhập PO NCC' : 'Giao khách');
  const r = await dbRun(`
    INSERT INTO warehouse_slips (slip_no, slip_type, slip_date, expected_date, expected_time, created_by, partner_code, partner_name, carrier, warehouse_code, purpose, ref_invoice, ref_po, status, cutoff_warning, notes)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
  `, [
    slipNo, slipType, b.slip_date || getVnIsoDate(),
    b.expected_date || '', b.expected_time || '', req.user.full_name || b.created_by || 'Trần Anh Tuyến',
    b.partner_code || '', b.partner_name || defaultPartner, b.carrier || '',
    whCode, b.purpose || defaultPurpose,
    b.ref_invoice || '', b.ref_po || '', initStatus, warning, b.notes || ''
  ]);
  const sid = r.lastInsertRowid;
  await dbBatch(preparedItems.map(it => ({
    sql: `INSERT INTO warehouse_slip_items (slip_id, barcode, product_name, unit, qty, actual_qty, note, boxes_per_unit, units_per_box, wh_cartons_req, wh_cartons_actual, part_counts_json) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    args: [sid, it.barcode, it.product_name, it.unit, it.qty, null, it.note, it.boxes_per_unit, it.units_per_box, it.wh_cartons_req, null, it.part_counts_json],
  })));
  await logAudit(req, 'CREATE_SLIP', 'WAREHOUSE_SLIP', slipNo, `Công đoạn 1 — Tạo phiếu ${slipType} ${slipNo} (${preparedItems.length} dòng, ${initStatus})`);
  clearServerCache();
  res.json({ id: sid, slip_no: slipNo, status: initStatus, cutoff_warning: warning });
}));

warehouseRouter.put('/api/slips/:id/count', requirePerm('warehouse', 'update'), wrap(async (req, res) => {
  const id = Number(req.params.id);
  const slip = await dbGet('SELECT * FROM warehouse_slips WHERE id = ?', [id]);
  if (!slip) return res.status(404).json({ error: 'Không tìm thấy phiếu kho.' });
  if (slip.status === 'Cancelled') return res.status(400).json({ error: 'Phiếu đã hủy — không thể cập nhật kiểm đếm.' });
  if (slip.status === 'Completed') return res.status(423).json({ error: 'Phiếu đã được xác nhận cuối & khóa sổ (Completed). Cần Admin mở khóa mới chỉnh được.' });

  const { notes, items } = req.body || {};
  const existingItems = await dbAll(`SELECT ${SLIP_ITEM_COLS} FROM warehouse_slip_items WHERE slip_id = ?`, [id]);
  const existMap = new Map(existingItems.map(it => [it.id, it]));

  const batch = [];
  for (const it of (Array.isArray(items) ? items : [])) {
    if (!it.id || !existMap.has(Number(it.id))) continue;
    const cur = existMap.get(Number(it.id));
    const bpu = Math.max(1, Number(cur.boxes_per_unit) || 1);
    const upb = Math.max(1, Number(cur.units_per_box) || 1);
    let actQty = it.actual_qty !== '' && it.actual_qty !== null && it.actual_qty !== undefined ? Math.max(0, num(it.actual_qty)) : null;
    const partJson = it.part_counts_json !== undefined ? String(it.part_counts_json || '') : (cur.part_counts_json || '');
    let actCartons = null;

    if (bpu > 1 && partJson) {
      try {
        const parts = JSON.parse(partJson);
        if (Array.isArray(parts) && parts.length >= bpu) {
          const counts = parts.map(p => Math.max(0, num(p.actual)));
          actQty = Math.min(...counts);
          actCartons = counts.reduce((s, x) => s + x, 0);
        }
      } catch { /* fallback */ }
    }
    if (actCartons === null && actQty !== null) {
      if (slip.warehouse_code === '9005' && upb > 1 && actQty % upb !== 0) {
        return res.status(400).json({
          error: `Mã ${cur.barcode} (${cur.product_name}) đóng ${upb} pcs/thùng — SL thực tế tại Kho 9005 (${actQty} pcs) phải là bội số nguyên thùng (${upb} pcs).`,
        });
      }
      actCartons = bpu > 1 ? actQty * bpu : (upb > 1 ? Number((actQty / upb).toFixed(2)) : actQty);
    }

    batch.push({
      sql: `UPDATE warehouse_slip_items SET actual_qty=?, wh_cartons_actual=?, part_counts_json=?, note=COALESCE(?, note) WHERE id=? AND slip_id=?`,
      args: [actQty, actCartons, partJson, it.note ?? null, cur.id, id],
    });
  }
  if (batch.length > 0) await dbBatch(batch);

  const nowStr = getVnDateTime();
  const nextNotes = notes !== undefined ? String(notes) : slip.notes;
  await dbRun(
    `UPDATE warehouse_slips SET status='Counted', notes=?, counted_by=?, counted_at=? WHERE id=?`,
    [nextNotes, req.user.full_name || req.user.email, nowStr, id]
  );
  await logAudit(req, 'COUNT_SLIP', 'WAREHOUSE_SLIP', slip.slip_no, `Công đoạn 2 — Cập nhật SL thực tế ${slip.slip_no} (Chờ duyệt cuối)`, { status: slip.status }, { status: 'Counted', counted_by: req.user.full_name });
  clearServerCache();
  res.json({ ok: true, status: 'Counted', counted_by: req.user.full_name || req.user.email, counted_at: nowStr });
}));

warehouseRouter.put('/api/slips/:id/approve', requirePerm('warehouse', 'approve'), wrap(async (req, res) => {
  const id = Number(req.params.id);
  const slip = await dbGet('SELECT * FROM warehouse_slips WHERE id = ?', [id]);
  if (!slip) return res.status(404).json({ error: 'Không tìm thấy phiếu kho.' });
  if (slip.status === 'Cancelled') return res.status(400).json({ error: 'Phiếu đã hủy — không thể xác nhận.' });

  const action = String(req.body?.action || 'approve').trim().toLowerCase();
  const approvalNote = String(req.body?.approval_note || '').trim();
  const nowStr = getVnDateTime();

  if (action === 'reject') {
    await dbRun(
      `UPDATE warehouse_slips SET status='Sent', approval_note=? WHERE id=?`,
      [approvalNote || 'Trả về kiểm đếm lại', id]
    );
    await logAudit(req, 'REJECT_SLIP', 'WAREHOUSE_SLIP', slip.slip_no, `Công đoạn 3 — Trả về kiểm đếm lại ${slip.slip_no}: ${approvalNote || 'Kiểm tra lại SL thực tế'}`, { status: slip.status }, { status: 'Sent' });
    clearServerCache();
    return res.json({ ok: true, status: 'Sent' });
  }

  if (action === 'reopen') {
    await dbRun(
      `UPDATE warehouse_slips SET status='Counted', approved_by='', approved_at='', approval_note=? WHERE id=?`,
      [approvalNote || `Mở khóa bởi ${req.user.full_name} lúc ${nowStr}`, id]
    );
    await logAudit(req, 'REOPEN_SLIP', 'WAREHOUSE_SLIP', slip.slip_no, `Mở khóa phiếu ${slip.slip_no} về trạng thái Chờ duyệt (Counted)`, { status: slip.status }, { status: 'Counted' });
    clearServerCache();
    return res.json({ ok: true, status: 'Counted' });
  }

  const curItems = await dbAll(`SELECT ${SLIP_ITEM_COLS} FROM warehouse_slip_items WHERE slip_id = ?`, [id]);
  const fillMissing = curItems
    .filter(it => it.actual_qty === null || it.actual_qty === undefined)
    .map(it => ({
      sql: `UPDATE warehouse_slip_items SET actual_qty=?, wh_cartons_actual=? WHERE id=?`,
      args: [it.qty, it.wh_cartons_req || it.qty, it.id],
    }));
  if (fillMissing.length > 0) await dbBatch(fillMissing);

  await dbRun(
    `UPDATE warehouse_slips SET status='Completed', approved_by=?, approved_at=?, approval_note=?, counted_by=COALESCE(NULLIF(counted_by,''), ?), counted_at=COALESCE(NULLIF(counted_at,''), ?) WHERE id=?`,
    [req.user.full_name || req.user.email, nowStr, approvalNote, req.user.full_name || req.user.email, nowStr, id]
  );
  if (slip.status !== 'Completed') {
    await applyStore1001StockDelta(slip, curItems);
  }
  await logAudit(req, 'APPROVE_SLIP', 'WAREHOUSE_SLIP', slip.slip_no, `Công đoạn 3 — Xác nhận cuối & Khóa phiếu ${slip.slip_no}${approvalNote ? ` (${approvalNote})` : ''}`, { status: slip.status }, { status: 'Completed', approved_by: req.user.full_name });
  clearServerCache();
  res.json({ ok: true, status: 'Completed', approved_by: req.user.full_name || req.user.email, approved_at: nowStr });
}));

warehouseRouter.put('/api/slips/:id/status', requirePerm('warehouse', 'update'), wrap(async (req, res) => {
  const { id } = req.params;
  const { status, cancel_reason, notes, items } = req.body;
  const slip = await dbGet('SELECT * FROM warehouse_slips WHERE id = ?', [id]);
  if (!slip) return res.status(404).json({ error: 'Không tìm thấy phiếu' });
  const canApprove = hasPermission(req.user, 'warehouse', 'approve');
  if (slip.status === 'Completed' && !canApprove) {
    return res.status(423).json({ error: 'Phiếu đã chốt ở Công đoạn 3 (Completed) — cần quyền Duyệt/Khóa mới mở khóa được.' });
  }
  if (status === 'Completed' && !canApprove) {
    return res.status(403).json({ error: 'Chỉ người có quyền quyết định (Duyệt/Khóa) mới được xác nhận cuối (Công đoạn 3 — Completed).' });
  }
  let warning = slip.cutoff_warning || '';
  if (status === 'Cancelled' && !warning.includes('Đ5.3')) {
    warning = (warning ? warning + ' | ' : '') + 'Lưu ý Đ5.3: Hủy lệnh trễ < 2h trước giờ hẹn bị tính 50% phí xếp dỡ.';
  }
  const nextNotes = notes !== undefined
    ? String(notes)
    : (cancel_reason ? `${slip.notes || ''} [Hủy: ${cancel_reason}]`.trim() : slip.notes);
  await dbRun(
    `UPDATE warehouse_slips SET status=?, cutoff_warning=?, notes=? WHERE id=?`,
    [status || slip.status, warning, nextNotes, id]
  );
  if (Array.isArray(items) && items.length > 0) {
    const batch = items
      .filter(it => it.id)
      .map(it => ({
        sql: `UPDATE warehouse_slip_items SET actual_qty=?, note=COALESCE(?, note) WHERE id=? AND slip_id=?`,
        args: [it.actual_qty !== '' && it.actual_qty !== null && it.actual_qty !== undefined ? num(it.actual_qty) : null, it.note ?? null, it.id, id],
      }));
    if (batch.length > 0) await dbBatch(batch);
  }
  await logAudit(req, status === 'Cancelled' ? 'CANCEL_SLIP' : 'UPDATE_SLIP', 'WAREHOUSE_SLIP', slip.slip_no, `${slip.slip_no}: ${slip.status} → ${status || slip.status}${cancel_reason ? ` (${cancel_reason})` : ''}`, { status: slip.status }, { status: status || slip.status });
  clearServerCache();
  res.json({ ok: true, cutoff_warning: warning });
}));

const SLIP_EMAIL_PRESETS = {
  '9005': {
    label: 'Kho 9005 Toàn Nhất (BD02)',
    to: 'nam.nguyen@toannhat.com, tuan.ngo@toannhat.com, loi.phan@toannhat.com, dung.trinh@toannhat.com, tien.thai@toannhat.com, uyen.nguyen@toannhat.com, doc02@toannhat.com',
    cc: 'tuyen.tran@kohnanvn.com, nhi.tran@kohnanvn.com, xuan.bui@kohnanvn.com, uyennhi.tran@kohnanvn.com, service.benom@kohnanvn.com',
  },
  '3001': {
    label: 'Store 3001 (Parkson Lê Thánh Tôn)',
    to: 'service.benom@kohnanvn.com, tuyen.tran@kohnanvn.com',
    cc: 'nhi.tran@kohnanvn.com, xuan.bui@kohnanvn.com, uyennhi.tran@kohnanvn.com',
  },
};

function escHtml(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildSlipEmailHtml({ slip, items, greeting, includeActual = false }) {
  const isNk = slip.slip_type === 'NK';
  const whCode = slip.warehouse_code || '9005';
  const is3001 = whCode === '3001';
  const BRAND_BROWN = '#3B281A';
  const BRAND_CREAM = '#F8F4EC';
  const BRAND_IVORY = '#FAF7F2';
  const BRAND_SAND = '#D6BCA5';
  const BRAND_BORDER = '#E6DDD1';
  const BRAND_MUTED = '#6e5543';
  const BRAND_INK = '#2A1E15';
  const SEM_ACCENT = isNk ? '#234E36' : '#224B85';
  const badgeBg = isNk ? '#ECFDF5' : '#EFF6FF';
  const titleVn = isNk ? 'PHIẾU YÊU CẦU NHẬP KHO (NK)' : 'PHIẾU YÊU CẦU XUẤT KHO (XK)';
  const titleEn = isNk ? 'Warehouse Inbound Request' : 'Warehouse Outbound Request';
  const whLabel = is3001 ? 'Store 3001 • Parkson Lê Thánh Tôn' : `Kho ${whCode} • Toàn Nhất BD02`;

  let totalReq = 0;
  let totalCartons = 0;
  let totalActual = 0;
  const rowsHtml = (items || []).map((it, idx) => {
    const q = Number(it.qty) || 0;
    const bpu = Math.max(1, Number(it.boxes_per_unit) || 1);
    const upb = Math.max(1, Number(it.units_per_box) || 1);
    const reqC = Number(it.wh_cartons_req) || (bpu > 1 ? q * bpu : upb > 1 ? Number((q / upb).toFixed(2)) : q);
    const act = it.actual_qty !== null && it.actual_qty !== undefined ? Number(it.actual_qty) : null;
    totalReq += q;
    totalCartons += reqC;
    if (act !== null) totalActual += act;
    const packDesc = bpu > 1 ? ` (${bpu} kiện/bộ)` : upb > 1 ? ` (${upb} pcs/thùng CBM)` : '';
    const bg = idx % 2 === 0 ? '#FFFFFF' : BRAND_IVORY;
    return `<tr style="background:${bg};color:${BRAND_INK}">
      <td style="padding:8px;border:1px solid ${BRAND_BORDER};text-align:center;color:${BRAND_MUTED}">${idx + 1}</td>
      <td style="padding:8px;border:1px solid ${BRAND_BORDER};font-family:Consolas,'Courier New',monospace;font-size:12px;color:${BRAND_INK}">${escHtml(it.barcode)}</td>
      <td style="padding:8px 10px;border:1px solid ${BRAND_BORDER};font-weight:600;color:${BRAND_BROWN}">${escHtml(it.product_name || '(chưa có tên)')}</td>
      <td style="padding:8px;border:1px solid ${BRAND_BORDER};text-align:center;font-weight:700;color:${BRAND_BROWN}">${q} ${escHtml(it.unit || '')}</td>
      <td style="padding:8px;border:1px solid ${BRAND_BORDER};text-align:center;color:${SEM_ACCENT};font-weight:600">${reqC} ${bpu > 1 ? 'Kiện' : 'Thùng'}<span style="font-weight:400;color:${BRAND_MUTED};font-size:11px">${escHtml(packDesc)}</span></td>
      ${includeActual ? `<td style="padding:8px;border:1px solid ${BRAND_BORDER};text-align:center;font-weight:700;color:#234E36">${act !== null ? act : '—'}</td>` : ''}
      <td style="padding:8px;border:1px solid ${BRAND_BORDER};font-size:12px;color:${BRAND_MUTED}">${escHtml(it.note || '')}</td>
    </tr>`;
  }).join('');

  const greetingHtml = escHtml(greeting || '').replace(/\r?\n/g, '<br/>');
  const S_LBL = `background:${BRAND_CREAM};padding:8px 10px;font-size:12px;font-weight:600;color:${BRAND_MUTED};border:1px solid ${BRAND_BORDER};width:19%`;
  const S_LBH = `background:#F3ECE0;padding:8px 10px;font-size:12px;font-weight:700;color:${BRAND_BROWN};border:1px solid ${BRAND_SAND};width:19%`;
  const S_VAL = `background:#FFFFFF;padding:8px 10px;font-size:12px;color:${BRAND_INK};border:1px solid ${BRAND_BORDER}`;

  return `<div style="font-family:'Be Vietnam Pro','Segoe UI',Arial,sans-serif;background:${BRAND_CREAM};padding:22px 14px;color:${BRAND_INK}">
    <div style="max-width:740px;margin:0 auto;background:#FFFFFF;border-radius:14px;overflow:hidden;border:1px solid ${BRAND_BORDER}">
      <div style="background:${BRAND_BROWN};color:${BRAND_CREAM};padding:20px 24px">
        <table style="width:100%;border-collapse:collapse">
          <tr>
            <td style="vertical-align:top">
              <div style="font-size:28px;font-weight:700;letter-spacing:-0.5px;line-height:1.1;color:${BRAND_CREAM}">benom</div>
              <div style="font-size:11px;color:${BRAND_SAND};letter-spacing:1.4px;text-transform:uppercase;margin-top:4px">beautifully normal • Operations Hub • Kohnan Việt Nam</div>
            </td>
            <td style="vertical-align:top;text-align:right">
              <div style="display:inline-block;background:${badgeBg};color:${SEM_ACCENT};padding:4px 10px;border-radius:999px;font-size:11px;font-weight:700;letter-spacing:0.4px">${titleVn}</div>
              <div style="font-size:11px;color:${BRAND_SAND};margin-top:6px;font-style:italic">${titleEn}</div>
              <div style="font-size:15px;font-weight:700;font-family:Consolas,'Courier New',monospace;color:#FFFFFF;margin-top:2px">${escHtml(slip.slip_no)}</div>
            </td>
          </tr>
        </table>
      </div>

      <div style="padding:22px 24px">
        <div style="font-size:13.5px;line-height:1.75;color:${BRAND_INK};margin-bottom:18px;padding-bottom:14px;border-bottom:1px solid ${BRAND_BORDER}">
          ${greetingHtml}
        </div>

        <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.8px;color:${BRAND_BROWN};margin-bottom:8px">
          Thông tin phiếu kho • ${escHtml(whLabel)}
        </div>
        <table style="width:100%;border-collapse:collapse;margin-bottom:16px">
          <tr>
            <td style="${S_LBL}">Số phiếu</td><td style="${S_VAL};font-weight:700;font-family:Consolas,'Courier New',monospace;color:${BRAND_BROWN}">${escHtml(slip.slip_no)}</td>
            <td style="${S_LBL}">Ngày lập phiếu</td><td style="${S_VAL}">${escHtml(slip.slip_date || '—')}</td>
            <td style="${S_LBL}">Người lập (CĐ 1)</td><td style="${S_VAL}">${escHtml(slip.created_by || '—')}</td>
          </tr>
          <tr>
            <td style="${S_LBL}">Đối tác / NCC</td><td style="${S_VAL};font-weight:600;color:${SEM_ACCENT}">${escHtml(slip.partner_name || '—')}</td>
            <td style="${S_LBL}">Đơn vị vận chuyển</td><td style="${S_VAL};font-weight:600">${escHtml(slip.carrier || '—')}</td>
            <td style="${S_LBL}">Mục đích</td><td style="${S_VAL}">${escHtml(slip.purpose || '—')}</td>
          </tr>
          <tr>
            <td style="${S_LBH}">Ngày dự kiến</td><td style="${S_VAL};font-weight:700;color:${BRAND_BROWN}">${escHtml(slip.expected_date || '—')}</td>
            <td style="${S_LBH}">Giờ dự kiến</td><td style="${S_VAL};font-weight:700;color:${BRAND_BROWN}">${escHtml(slip.expected_time || '—')}</td>
            <td style="${S_LBL}">Tham chiếu / Ghi chú</td><td style="${S_VAL}">${escHtml([slip.ref_invoice || slip.ref_po, slip.notes].filter(Boolean).join(' • ') || '—')}</td>
          </tr>
          ${slip.approved_by ? `<tr>
            <td style="${S_LBL}">Kiểm đếm (CĐ 2)</td><td style="${S_VAL}">${escHtml(slip.counted_by || '—')} (${escHtml(slip.counted_at || '')})</td>
            <td style="${S_LBL}">Xác nhận cuối (CĐ 3)</td><td colspan="3" style="${S_VAL};color:#234E36;font-weight:700">${escHtml(slip.approved_by)} (${escHtml(slip.approved_at || '')})${slip.approval_note ? ` — ${escHtml(slip.approval_note)}` : ''}</td>
          </tr>` : ''}
        </table>

        ${slip.cutoff_warning ? `<div style="margin-bottom:14px;padding:10px 14px;background:#FEF2F2;border:1px solid #9A2B26;border-radius:8px;color:#9A2B26;font-size:12px"><strong>Lưu ý Hợp đồng 019-2026:</strong> ${escHtml(slip.cutoff_warning)}</div>` : ''}

        <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.8px;color:${BRAND_BROWN};margin-bottom:8px">
          Chi tiết hàng hóa (${(items || []).length} mã hàng · Tổng ${totalReq} SP / ${totalCartons} Kiện-Thùng)
        </div>
        <table style="width:100%;border-collapse:collapse">
          <thead>
            <tr style="background:${BRAND_BROWN};color:${BRAND_CREAM}">
              <th style="padding:8px;font-size:11.5px;border:1px solid ${BRAND_BROWN};text-align:center;width:5%">STT</th>
              <th style="padding:8px;font-size:11.5px;border:1px solid ${BRAND_BROWN};text-align:left;width:18%">Barcode</th>
              <th style="padding:8px 10px;font-size:11.5px;border:1px solid ${BRAND_BROWN};text-align:left">Tên sản phẩm</th>
              <th style="padding:8px;font-size:11.5px;border:1px solid ${BRAND_BROWN};text-align:center;width:11%">SL ERP</th>
              <th style="padding:8px;font-size:11.5px;border:1px solid ${BRAND_BROWN};text-align:center;width:15%">Kho (Kiện/Thùng)</th>
              ${includeActual ? `<th style="padding:8px;font-size:11.5px;border:1px solid ${BRAND_BROWN};text-align:center;width:9%">Thực tế</th>` : ''}
              <th style="padding:8px;font-size:11.5px;border:1px solid ${BRAND_BROWN};text-align:left;width:18%">Ghi chú dòng</th>
            </tr>
          </thead>
          <tbody>
            ${rowsHtml}
            <tr style="background:${BRAND_CREAM}">
              <td colspan="3" style="padding:9px 12px;border:1px solid ${BRAND_SAND};text-align:right;font-weight:700;color:${BRAND_BROWN}">TỔNG CỘNG / TOTAL</td>
              <td style="padding:9px;border:1px solid ${BRAND_SAND};text-align:center;font-weight:700;font-size:14px;color:${BRAND_BROWN}">${totalReq}</td>
              <td style="padding:9px;border:1px solid ${BRAND_SAND};text-align:center;font-weight:700;color:${SEM_ACCENT}">${totalCartons}</td>
              ${includeActual ? `<td style="padding:9px;border:1px solid ${BRAND_SAND};text-align:center;font-weight:700;color:#234E36">${totalActual}</td>` : ''}
              <td style="padding:9px;border:1px solid ${BRAND_SAND};font-size:11.5px;color:${BRAND_MUTED}">${(items || []).length} mã hàng</td>
            </tr>
          </tbody>
        </table>

        <div style="margin-top:20px;padding-top:14px;border-top:1px solid ${BRAND_BORDER};font-size:11.5px;color:${BRAND_MUTED};line-height:1.6">
          <strong>CÔNG TY TNHH KOHNAN VIỆT NAM — Thương hiệu benom</strong><br/>
          Tầng 3, 35–45 Lê Thánh Tôn, P. Sài Gòn, TP.HCM | Hotline/Zalo: (+84) 964 052 051 | Email: service.benom@kohnanvn.com
        </div>
      </div>
    </div>
  </div>`;
}

async function resolveSlipEmailContext(id) {
  const slip = await dbGet('SELECT * FROM warehouse_slips WHERE id = ?', [id]);
  if (!slip) return null;
  const items = await dbAll(`SELECT ${SLIP_ITEM_COLS} FROM warehouse_slip_items WHERE slip_id = ? ORDER BY id ASC`, [slip.id]);
  const whCode = slip.warehouse_code === '3001' ? '3001' : '9005';
  const preset = SLIP_EMAIL_PRESETS[whCode] || SLIP_EMAIL_PRESETS['9005'];

  let partnerEmail = '';
  const partnerQ = String(slip.partner_name || '').trim();
  if (partnerQ && !/toàn nhất|ncc giao trực tiếp/i.test(partnerQ)) {
    const matched = await dbGet(
      `SELECT receipt_of_order, sales_fax_email, acc_fax_email FROM partners
       WHERE LOWER(name) LIKE ? OR LOWER(legal_name) LIKE ? LIMIT 1`,
      [`%${partnerQ.toLowerCase()}%`, `%${partnerQ.toLowerCase()}%`]
    );
    if (matched) {
      const candidates = [matched.receipt_of_order, matched.sales_fax_email]
        .flatMap(v => String(v || '').split(/[;,\s]+/))
        .filter(s => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s));
      partnerEmail = Array.from(new Set(candidates)).join(', ');
    }
  }

  const isNk = slip.slip_type === 'NK';
  const typePhrase = isNk ? 'Phiếu nhập kho' : 'Phiếu xuất kho';
  const whTag = whCode === '3001' ? ' (Store 3001)' : ' (Kho 9005)';
  const defaultSubject = `[Kohnan Benom] ${typePhrase} ${slip.slip_no}${whTag}`;
  const defaultGreeting = isNk
    ? `Dear anh/chị,\n\nBenom xin gửi phiếu nhập kho ${slip.slip_no}${whTag} đến quý đơn vị. Vui lòng kiểm tra thông tin hàng hóa, số lượng kiện/thùng và ghi chú chi tiết bên dưới.\n\nTrân trọng,`
    : `Dear anh/chị,\n\nBenom xin gửi phiếu xuất kho ${slip.slip_no}${whTag} đến quý đơn vị. Vui lòng kiểm tra thông tin chi tiết bên dưới.\n\nTrân trọng,`;

  const defaultTo = (isNk && whCode === '3001' && partnerEmail)
    ? `${partnerEmail}, ${preset.to}`
    : preset.to;

  return {
    slip,
    items,
    whCode,
    preset,
    partnerEmail,
    defaultSubject,
    defaultGreeting,
    defaultTo,
    defaultCc: preset.cc,
  };
}

warehouseRouter.get('/api/slips/:id/email-draft', requirePerm('warehouse', 'update'), wrap(async (req, res) => {
  const ctx = await resolveSlipEmailContext(Number(req.params.id));
  if (!ctx) return res.status(404).json({ error: 'Không tìm thấy phiếu kho.' });
  const includeActual = ctx.slip.status === 'Counted' || ctx.slip.status === 'Completed';
  const previewHtml = buildSlipEmailHtml({
    slip: ctx.slip,
    items: ctx.items,
    greeting: ctx.defaultGreeting,
    includeActual,
  });
  res.json({
    mailer_configured: isMailerConfigured(),
    presets: SLIP_EMAIL_PRESETS,
    partner_email: ctx.partnerEmail,
    default_to: ctx.defaultTo,
    default_cc: ctx.defaultCc,
    default_subject: ctx.defaultSubject,
    default_greeting: ctx.defaultGreeting,
    include_actual_default: includeActual,
    preview_html: previewHtml,
    slip: ctx.slip,
    items: ctx.items,
  });
}));

warehouseRouter.post('/api/slips/:id/send-email', requirePerm('warehouse', 'update'), wrap(async (req, res) => {
  const ctx = await resolveSlipEmailContext(Number(req.params.id));
  if (!ctx) return res.status(404).json({ error: 'Không tìm thấy phiếu kho.' });
  const b = req.body || {};
  const to = String(b.to ?? ctx.defaultTo).trim();
  const cc = String(b.cc ?? ctx.defaultCc).trim();
  const subject = String(b.subject ?? ctx.defaultSubject).trim() || ctx.defaultSubject;
  const greeting = String(b.greeting ?? ctx.defaultGreeting);
  const includeActual = b.include_actual !== undefined ? Boolean(b.include_actual) : (ctx.slip.status === 'Counted' || ctx.slip.status === 'Completed');

  const html = buildSlipEmailHtml({ slip: ctx.slip, items: ctx.items, greeting, includeActual });
  const result = await sendTransactionalEmail({ to, cc, subject, html, senderName: 'Kohnan Vietnam · Benom' });

  if (result.sent) {
    await logAudit(
      req,
      'EMAIL_SLIP',
      'WAREHOUSE_SLIP',
      ctx.slip.slip_no,
      `Gửi email phiếu ${ctx.slip.slip_no} (Kho ${ctx.whCode}) tới ${result.to_count} người nhận${result.cc_count ? `, CC ${result.cc_count}` : ''} qua ${result.provider}`,
      null,
      { to, cc, subject, provider: result.provider }
    );
    return res.json({ ok: true, ...result, html });
  }
  if (!to) {
    return res.status(400).json({ ok: false, error: result.error, html });
  }
  res.json({ ok: false, ...result, html });
}));

// ─── ERP STREAMING CSV UPLOAD & TOÀN NHẤT 3-WAY RECONCILE ─────
const ERP_COLS = [
  'target_month', 'store_code', 'barcode', 'product_name', 'supplier_code',
  'open_qty', 'income_qty', 'sales_qty', 'sales_amt', 'cogs', 'movement_qty',
  'return_qty', 'adj_qty', 'close_qty', 'close_cst', 'loss_qty',
  'discard_cst', 'theft_cst', 'loss_cst', 'gp_amt_net',
  'category_code', 'layer1', 'layer2', 'layer3', 'layer4',
];

warehouseRouter.post('/api/erp/upload', uploadDisk.single('file'), wrap(async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Chưa chọn file CSV' });
  const filePath = req.file.path;
  const stripZ = (v) => { const s = String(v || '').trim(); return s ? s.replace(/^0+/, '') || '0' : ''; };

  try {
    const rl = readline.createInterface({
      input: fs.createReadStream(filePath, { encoding: 'utf8', highWaterMark: 128 * 1024 }),
      crlfDelay: Infinity,
    });

    let lineNo = 0;
    let idx = null;
    let minRequiredCols = 0;
    let detectedMonth = '';
    let detectedStore = '';
    let totalRawLines = 0;
    const activeRows = [];
    const distinctPairs = new Map();

    for await (const rawLine of rl) {
      lineNo++;
      if (lineNo === 1) {
        const cleanHeader = rawLine.replace(/^\uFEFF/, '');
        const headers = fastCsvLine(cleanHeader);
        idx = {};
        headers.forEach((h, i) => { idx[h.trim()] = i; });
        if (idx['Barcode'] === undefined || idx['Close Qty'] === undefined) {
          rl.close();
          return res.status(400).json({ error: 'File không đúng chuẩn 69 cột ERP Kohnan (thiếu Barcode / Close Qty)' });
        }
        minRequiredCols = Math.max(idx['Barcode'], idx['Close Qty']) + 1;
        continue;
      }
      if (!rawLine) continue;
      totalRawLines++;
      const r = fastCsvLine(rawLine);
      if (r.length < minRequiredCols) continue;
      const oq = num(r[idx['Open Qty']]), iq = num(r[idx['Income Qty']]), sq = num(r[idx['Sales Qty']]),
            sa = num(r[idx['Sales Amt']]), cq = num(r[idx['Close Qty']]), mq = num(r[idx['Movement Qty']]);
      const discardCst = idx['Discard Cst'] !== undefined ? num(r[idx['Discard Cst']]) : 0;
      const theftCst = idx['Theft Cst'] !== undefined ? num(r[idx['Theft Cst']]) : 0;
      const lossCst = idx['Loss Cst'] !== undefined ? num(r[idx['Loss Cst']]) : 0;
      const cogsVal = num(r[idx['COGS']]);
      const gpAmtNet = idx['G.P.Amt(COGS/EXP/LOSS)'] !== undefined
        ? num(r[idx['G.P.Amt(COGS/EXP/LOSS)']])
        : (sa - cogsVal - lossCst);
      if (oq === 0 && iq === 0 && sq === 0 && sa === 0 && cq === 0 && mq === 0 && discardCst === 0 && theftCst === 0 && lossCst === 0) continue;

      const rowMonth = (r[idx['Target Month']] || detectedMonth).trim();
      const rowStore = (r[idx['Store Code']] || detectedStore).trim();
      if (!detectedMonth && rowMonth) detectedMonth = rowMonth;
      if (!detectedStore && rowStore) detectedStore = rowStore;
      if (rowMonth && rowStore) {
        const pk = `${rowMonth}:${rowStore}`;
        if (!distinctPairs.has(pk)) distinctPairs.set(pk, [rowMonth, rowStore]);
      }

      const catCode = idx['Category Code'] !== undefined ? String(r[idx['Category Code']] || '').trim() : '';
      const l1 = idx['Layer1'] !== undefined ? stripZ(r[idx['Layer1']]) : (catCode.length >= 4 ? stripZ(catCode.slice(2, 4)) : '');
      const l2 = idx['Layer2'] !== undefined ? stripZ(r[idx['Layer2']]) : (catCode.length >= 6 ? stripZ(catCode.slice(4, 6)) : '');
      const l3 = idx['Layer3'] !== undefined ? stripZ(r[idx['Layer3']]) : (catCode.length >= 8 ? stripZ(catCode.slice(6, 8)) : '');
      const l4 = idx['Layer4'] !== undefined ? stripZ(r[idx['Layer4']]) : (catCode.length >= 10 ? stripZ(catCode.slice(8, 10)) : '');

      activeRows.push([
        rowMonth,
        rowStore,
        (r[idx['Barcode']] || '').trim(),
        (r[idx['Product Name']] || '').trim(),
        (r[idx['Supplier Code']] || '').trim(),
        oq, iq, sq, sa, cogsVal, mq, num(r[idx['Return Qty']]),
        num(r[idx['Adj Qty']]), cq, num(r[idx['Close Cst']]), num(r[idx['Loss Qty']]),
        discardCst, theftCst, lossCst, gpAmtNet,
        catCode, l1, l2, l3, l4,
      ]);
    }

    if (lineNo < 2) {
      return res.status(400).json({ error: 'File CSV trống' });
    }

    if (distinctPairs.size > 0) {
      await dbBatch(
        Array.from(distinctPairs.values()).map(([m, s]) => ({
          sql: `DELETE FROM erp_snapshots WHERE target_month = ? AND store_code = ?`,
          args: [m, s],
        }))
      );
    }
    await dbBulkWrite('erp_snapshots', ERP_COLS, activeRows);
    clearServerCache();

    const importedCount = activeRows.length;
    const reportedRawLines = Math.max(totalRawLines, Number(req.query.raw_lines) || 0);
    if (detectedMonth && detectedStore) {
      await logAudit(req, 'UPLOAD_ERP_CSV', 'ERP', `${detectedStore}-${detectedMonth}`, `Nạp ERP CSV Store ${detectedStore} (${detectedMonth}): ${importedCount} SKU hoạt động / ${reportedRawLines} dòng gốc`);
    }
    res.json({ ok: true, target_month: detectedMonth, store_code: detectedStore, imported_skus: importedCount, total_raw_lines: reportedRawLines });
  } finally {
    fs.promises.unlink(filePath).catch(() => {});
  }
}));

warehouseRouter.post('/api/toannhat/reconcile', requirePerm('warehouse', 'export'), upload.single('file'), wrap(async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Chưa chọn file Excel Toàn Nhất' });
  const wb = XLSX.read(req.file.buffer, { type: 'buffer' });
  const tonSheetName = wb.SheetNames.find(n => {
    const norm = n.normalize('NFC').toLowerCase();
    return norm.includes('tồn') || norm.includes('ton');
  }) || wb.SheetNames[0];
  const rows = XLSX.utils.sheet_to_json(wb.Sheets[tonSheetName], { header: 1, defval: '' });

  const hIdx = rows.findIndex(r => r.some(c => {
    const s = String(c).normalize('NFC').trim().toLowerCase();
    return s.includes('mã vật tư') || s.includes('mã hàng') || s === 'barcode';
  }));
  if (hIdx < 0) return res.status(400).json({ error: `Không tìm thấy cột 'Mã vật tư' trong sheet '${tonSheetName}'` });

  const header = rows[hIdx].map(c => String(c).normalize('NFC').trim().toLowerCase());
  const colBc = header.findIndex(h => h.includes('mã vật tư') || h.includes('mã hàng') || h === 'barcode');
  const colName = header.findIndex(h => h.includes('tên vật tư') || h.includes('tên hàng') || h.includes('product'));
  let colClose = header.findIndex(h => h.includes('tồn cuối') && h.includes('sl'));
  if (colClose < 0) colClose = header.findIndex(h => h.includes('cuối kỳ') || h.includes('tồn cuối'));
  if (colClose < 0) colClose = 17;

  const [latest9005Row, prodPackRows] = await Promise.all([
    dbGet(`SELECT MAX(target_month) as m FROM erp_snapshots WHERE store_code = '9005'`),
    dbAll(`SELECT barcode, name_vn, COALESCE(boxes_per_unit, 1) as boxes_per_unit, COALESCE(units_per_box, 1) as units_per_box FROM products`),
  ]);
  const packMap = new Map(prodPackRows.map(p => [p.barcode, p]));

  const tnMap = new Map();
  for (let i = hIdx + 1; i < rows.length; i++) {
    const r = rows[i];
    const rawCode = String(r[colBc] || '').trim();
    if (!rawCode) continue;
    const rawName = String(r[colName] || '').trim();
    const isDamaged = /^(BD02|MOP)-\s*(?:R|M)\b/i.test(rawCode) || /^BD02-\s*M\d/i.test(rawCode) || /^\(MÓP\)/i.test(rawName);
    const bc = rawCode.replace(/^(BD02|MOP)-\s*(?:R\s*|M\s*)?/i, '').trim();
    if (!bc || bc.toLowerCase().includes('tổng')) continue;
    const qty = num(r[colClose]);
    const pack = packMap.get(bc);
    const isMultiBox = Number(pack?.boxes_per_unit || 1) > 1;
    const isPart2Row = isMultiBox && /\b(chân|ngăn lưu trữ|k2|kiện\s*2)\b/i.test(rawName);

    const cur = tnMap.get(bc) || {
      barcode: bc,
      name: rawName,
      tn_qty: 0,
      tn_part1_qty: 0,
      tn_part2_qty: 0,
      damaged_qty: 0,
    };
    if (!isPart2Row && rawName && !cur.name) cur.name = rawName;
    if (isDamaged) {
      cur.damaged_qty += qty;
    } else if (isMultiBox) {
      if (isPart2Row) cur.tn_part2_qty += qty;
      else cur.tn_part1_qty += qty;
    } else {
      cur.tn_qty += qty;
    }
    tnMap.set(bc, cur);
  }

  const latest9005 = String(req.query.month || '').trim() || latest9005Row?.m || '202612';
  const erpRows = await dbAll(`SELECT barcode, product_name, close_qty FROM erp_snapshots WHERE store_code = '9005' AND target_month = ? AND close_qty != 0`, [latest9005]);
  const erpMap = new Map(erpRows.map(r => [r.barcode, r]));

  const allBcs = new Set([...tnMap.keys(), ...erpMap.keys()]);
  const comparison = [];
  let matched = 0, mismatched = 0;

  for (const bc of allBcs) {
    const tn = tnMap.get(bc);
    const erp = erpMap.get(bc);
    const pack = packMap.get(bc);
    const bpu = Math.max(1, Number(pack?.boxes_per_unit) || 1);
    const upb = Math.max(1, Number(pack?.units_per_box) || 1);
    const erpQty = erp?.close_qty || 0;

    let tnGoodPcs = tn?.tn_qty || 0;
    let tnDamagedPcs = tn?.damaged_qty || 0;
    let tnCartons = tnGoodPcs + tnDamagedPcs;
    let packingNote = '';
    let partMismatch = false;
    let erpOddWarning = false;

    if (bpu > 1) {
      const p1 = tn?.tn_part1_qty || 0;
      const p2 = tn?.tn_part2_qty || 0;
      tnGoodPcs = Math.min(p1, p2);
      tnCartons = p1 + p2 + tnDamagedPcs;
      partMismatch = p1 !== p2;
      packingNote = partMismatch
        ? `⚠ Lệch cặp kiện (${bpu} kiện/bộ): K1 (Mặt+Chân)=${p1} vs K2 (Ngăn lưu trữ/CHÂN)=${p2} → ${tnGoodPcs} bộ đủ`
        : `${bpu} kiện/bộ: K1 (Mặt+Chân)=${p1} · K2 (Ngăn lưu trữ/CHÂN)=${p2} → ${tnGoodPcs} bộ đủ`;
    } else if (upb > 1) {
      const rawGoodCartons = tn?.tn_qty || 0;
      const rawDmgCartons = tn?.damaged_qty || 0;
      tnCartons = rawGoodCartons + rawDmgCartons;
      tnGoodPcs = rawGoodCartons * upb;
      tnDamagedPcs = rawDmgCartons * upb;
      erpOddWarning = erpQty > 0 && erpQty % upb !== 0;
      packingNote = `Nguyên thùng CBM (${upb} pcs/thùng): ${rawGoodCartons} thùng × ${upb} = ${tnGoodPcs} pcs` +
        (erpOddWarning ? ` · ⚠ ERP 9005 lẻ (${erpQty} pcs — kiểm tra chuyển 3001)` : '');
    }

    const tnQty = tnGoodPcs + tnDamagedPcs;
    const diff = tnQty - erpQty;
    const isMatched = diff === 0 && !partMismatch && !erpOddWarning;
    if (isMatched) matched++;
    else mismatched++;

    let statusText = diff === 0 ? 'Khớp' : (diff > 0 ? 'Toàn Nhất dư' : 'ERP 9005 dư');
    if (partMismatch) statusText = 'Lệch cặp kiện';
    else if (erpOddWarning && diff === 0) statusText = 'Cảnh báo ERP lẻ';

    comparison.push({
      barcode: bc,
      product_name: erp?.product_name || pack?.name_vn || tn?.name || bc,
      erp_9005_qty: erpQty,
      toannhat_cartons: tnCartons,
      toannhat_good_qty: tnGoodPcs,
      toannhat_damaged_qty: tnDamagedPcs,
      toannhat_total_qty: tnQty,
      boxes_per_unit: bpu,
      units_per_box: upb,
      packing_note: packingNote,
      diff,
      status: statusText,
    });
  }

  comparison.sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff) || (b.packing_note ? 1 : 0) - (a.packing_note ? 1 : 0));
  res.json({ sheet_used: tonSheetName, erp_month: latest9005, total_skus: comparison.length, matched, mismatched, comparison });
}));

warehouseRouter.post('/api/toannhat/reconcile/export', requirePerm('warehouse', 'export'), wrap(async (req, res) => {
  const { erp_month = '', comparison = [] } = req.body || {};
  if (!Array.isArray(comparison) || comparison.length === 0) {
    return res.status(400).json({ error: 'Không có dữ liệu đối soát để xuất Excel.' });
  }
  const toRow = r => ({
    'Barcode (Chuẩn hóa)': r.barcode,
    'Tên sản phẩm': r.product_name,
    'Tồn ERP 9005 (pcs)': r.erp_9005_qty,
    'SL Thùng/Kiện Toàn Nhất (CBM)': r.toannhat_cartons ?? r.toannhat_total_qty,
    'Toàn Nhất Hàng Tốt (Quy đổi pcs)': r.toannhat_good_qty,
    'Toàn Nhất Hàng Hư (R)': r.toannhat_damaged_qty,
    'Tổng Tồn Toàn Nhất (pcs)': r.toannhat_total_qty,
    'Chênh Lệch (TN - ERP)': r.diff,
    'Kết Luận': r.status,
    'Quy Cách & Ghi Chú Đối Soát': r.packing_note || '',
  });
  const diffRows = comparison.filter(r => r.diff !== 0 || r.toannhat_damaged_qty > 0).map(toRow);
  const allRows = comparison.map(toRow);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(diffRows.length ? diffRows : [{ 'Thông báo': '100% mã hàng khớp tồn & không có hàng hư hỏng' }]), 'Ma_Lech_Va_Hu_Hong');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(allRows), 'Toan_Bo_Doi_Soat');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  const tag = erp_month || getVnIsoDate();
  res.setHeader('Content-Disposition', `attachment; filename="Bien_Ban_Doi_Soat_Toan_Nhat_9005_${tag}.xlsx"`);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.send(buf);
}));

// ─── SPARE PARTS / KHO NGŨ KIM KTV ─────────────────────────────
warehouseRouter.get('/api/spare-parts', requirePerm('warehouse', 'view'), wrap(async (_req, res) => {
  const cached = getServerCache('spare-parts');
  if (cached) return res.json(cached);
  const [parts, logs] = await Promise.all([
    dbAll('SELECT * FROM spare_parts ORDER BY (stock_qty <= min_stock) DESC, category ASC, name ASC'),
    dbAll('SELECT * FROM spare_part_logs ORDER BY id DESC LIMIT 40'),
  ]);
  res.json(setServerCache('spare-parts', {
    parts: parts.map(p => ({ ...p, is_low_stock: Number(p.stock_qty) <= Number(p.min_stock) })),
    logs,
  }, 45000));
}));

warehouseRouter.post('/api/spare-parts', requirePerm('warehouse', 'create'), wrap(async (req, res) => {
  const b = req.body;
  const code = String(b.code || '').trim().toUpperCase();
  const name = String(b.name || '').trim();
  if (!code || !name) return res.status(400).json({ error: 'Vui lòng nhập Mã ngũ kim và Tên vật tư.' });
  const r = await dbRun(
    `INSERT INTO spare_parts (code, name, category, unit, stock_qty, min_stock, location, notes, updated_at) VALUES (?,?,?,?,?,?,?,?,?)`,
    [code, name, b.category || 'Ốc vít & Liên kết', b.unit || 'Cái', num(b.stock_qty), num(b.min_stock) || 10, b.location || 'Store 3001 / Túi đồ KTV', b.notes || '', getVnDateTime()]
  );
  await logAudit(req, 'CREATE_SPARE_PART', 'SPARE_PART', code, `Thêm vật tư ngũ kim ${code} — ${name} (tồn đầu: ${num(b.stock_qty)})`);
  res.json({ id: r.lastInsertRowid, ok: true });
}));

warehouseRouter.post('/api/spare-parts/:id/tx', requirePerm('warehouse', 'update'), wrap(async (req, res) => {
  const part = await dbGet('SELECT * FROM spare_parts WHERE id = ?', [req.params.id]);
  if (!part) return res.status(404).json({ error: 'Không tìm thấy vật tư ngũ kim' });
  const txType = req.body.tx_type === 'IN' ? 'IN' : 'OUT';
  const qty = Math.abs(num(req.body.qty));
  if (qty <= 0) return res.status(400).json({ error: 'Số lượng phải lớn hơn 0.' });

  const nextStock = txType === 'IN' ? Number(part.stock_qty) + qty : Math.max(0, Number(part.stock_qty) - qty);
  const nowVn = getVnDateTime();
  const staffName = String(req.body.staff_name || req.user.full_name || '').trim();
  const refDoc = String(req.body.ref_doc || '').trim();
  const notes = String(req.body.notes || '').trim();

  await dbRun(`UPDATE spare_parts SET stock_qty = ?, updated_at = ? WHERE id = ?`, [nextStock, nowVn, part.id]);
  await dbRun(
    `INSERT INTO spare_part_logs (part_id, part_code, part_name, tx_type, qty, staff_name, ref_doc, notes, created_at) VALUES (?,?,?,?,?,?,?,?,?)`,
    [part.id, part.code, part.name, txType, qty, staffName, refDoc, notes, nowVn]
  );
  await logAudit(
    req,
    txType === 'IN' ? 'SPARE_PART_IN' : 'SPARE_PART_OUT',
    'SPARE_PART',
    part.code,
    `${txType === 'IN' ? 'Nhập' : 'Xuất KTV'} ${qty} ${part.unit} ${part.name} (tồn: ${part.stock_qty} → ${nextStock})${refDoc ? ` • ${refDoc}` : ''}`
  );
  res.json({ ok: true, stock_qty: nextStock });
}));


// Date-Range Inventory Analysis (Opening, Inbound, Outbound/Sales, Closing & Delta)
warehouseRouter.get('/api/warehouse/inventory-range', requirePerm('warehouse', 'view'), wrap(async (req, res) => {
  const store = String(req.query.store || '3001').trim() === '9005' ? '9005' : '3001';
  const rawFrom = String(req.query.from_date || '').trim();
  const rawTo = String(req.query.to_date || '').trim();
  const fromDate = /^\d{4}-\d{2}-\d{2}$/.test(rawFrom) ? rawFrom : (/^\d{4}-\d{2}-\d{2}$/.test(rawTo) ? rawTo : '');
  const toDate = /^\d{4}-\d{2}-\d{2}$/.test(rawTo) ? rawTo : fromDate;
  if (!fromDate || !toDate || fromDate > toDate) {
    return res.status(400).json({ error: 'Vui lòng chọn khoảng thời gian hợp lệ (Từ ngày <= Đến ngày).' });
  }
  const cacheKey = `wh:inv_range:${store}:${fromDate}:${toDate}`;
  const cached = getServerCache(cacheKey);
  if (cached) return res.json(cached);

  const availRows = await dbAll(`SELECT DISTINCT target_month FROM erp_snapshots WHERE store_code = ? ORDER BY target_month ASC`, [store]);
  const availableMonths = availRows.map(r => String(r.target_month || '')).filter(Boolean);
  const startYm = fromDate.slice(0, 7).replace('-', '');
  const endYm = toDate.slice(0, 7).replace('-', '');

  const resolveMonth = (ym, fallbackLast = true) => {
    if (!availableMonths.length) return ym;
    if (availableMonths.includes(ym)) return ym;
    const le = availableMonths.filter(m => m <= ym);
    if (le.length) return le[le.length - 1];
    return fallbackLast ? availableMonths[availableMonths.length - 1] : availableMonths[0];
  };
  const startMonth = resolveMonth(startYm, false);
  const endMonth = resolveMonth(endYm, true);
  const monthsInRange = availableMonths.filter(m => m >= startMonth && m <= endMonth);

  const [startSnaps, endSnaps, rangeSnaps, slipMoves, posSlips, prodRows] = await Promise.all([
    dbAll(`SELECT barcode, product_name, supplier_code, open_qty, close_qty, close_cst FROM erp_snapshots WHERE store_code = ? AND target_month = ?`, [store, startMonth]),
    dbAll(`SELECT barcode, product_name, supplier_code, close_qty, close_cst, sales_qty, sales_amt FROM erp_snapshots WHERE store_code = ? AND target_month = ?`, [store, endMonth]),
    monthsInRange.length > 0
      ? dbAll(`SELECT barcode, SUM(COALESCE(income_qty, 0)) as pur_qty, SUM(COALESCE(sales_qty, 0)) as s_qty, SUM(COALESCE(sales_amt, 0)) as s_amt FROM erp_snapshots WHERE store_code = ? AND target_month >= ? AND target_month <= ? GROUP BY barcode`, [store, startMonth, endMonth])
      : Promise.resolve([]),
    dbAll(
      `SELECT ws.slip_type, wsi.barcode, SUM(COALESCE(wsi.actual_qty, wsi.qty, 0)) as qty
       FROM warehouse_slips ws
       JOIN warehouse_slip_items wsi ON wsi.slip_id = ws.id
       WHERE ws.warehouse_code = ? AND ws.status != 'Cancelled' AND ws.slip_date >= ? AND ws.slip_date <= ?
       GROUP BY ws.slip_type, wsi.barcode`,
      [store, fromDate, toDate]
    ),
    store === '3001'
      ? dbAll(`SELECT net_sales_excl_tax, items_json, items_summary FROM pos_slips WHERE sales_day >= ? AND sales_day <= ?`, [fromDate, toDate])
      : Promise.resolve([]),
    dbAll(`SELECT barcode, name_vn, name_en, supplier_name, retail_price, cost_price FROM products`),
  ]);

  const prodMap = new Map(prodRows.map(p => [String(p.barcode || '').trim(), p]));
  const startMap = new Map(startSnaps.map(r => [String(r.barcode || '').trim(), r]));
  const endMap = new Map(endSnaps.map(r => [String(r.barcode || '').trim(), r]));
  const rangeSnapMap = new Map(rangeSnaps.map(r => [String(r.barcode || '').trim(), r]));

  const normName = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const nameToBarcode = new Map();
  for (const p of prodRows) {
    const bc = String(p.barcode || '').trim();
    if (!bc) continue;
    if (p.name_vn) nameToBarcode.set(normName(p.name_vn), bc);
    if (p.name_en) nameToBarcode.set(normName(p.name_en), bc);
  }
  for (const r of [...startSnaps, ...endSnaps]) {
    const bc = String(r.barcode || '').trim();
    if (bc && r.product_name && !nameToBarcode.has(normName(r.product_name))) {
      nameToBarcode.set(normName(r.product_name), bc);
    }
  }

  const slipInMap = new Map();
  const slipOutMap = new Map();
  for (const m of slipMoves) {
    const bc = String(m.barcode || '').trim();
    if (!bc) continue;
    if (m.slip_type === 'NK') slipInMap.set(bc, (slipInMap.get(bc) || 0) + (Number(m.qty) || 0));
    else slipOutMap.set(bc, (slipOutMap.get(bc) || 0) + (Number(m.qty) || 0));
  }

  const posSalesMap = new Map();
  for (const sr of posSlips) {
    let parsedItems = [];
    if (sr.items_json) {
      try { parsedItems = JSON.parse(sr.items_json); } catch { parsedItems = []; }
    }
    if (Array.isArray(parsedItems) && parsedItems.length > 0) {
      for (const it of parsedItems) {
        const bc = String(it.barcode || '').trim();
        if (!bc) continue;
        const cur = posSalesMap.get(bc) || { qty: 0, amt: 0 };
        cur.qty += Number(it.qty) || 0;
        cur.amt += Number(it.net_excl) || Math.round((Number(it.net_incl || it.amount || 0)) / 1.08);
        posSalesMap.set(bc, cur);
      }
    } else if (sr.items_summary && String(sr.items_summary).trim()) {
      const parts = String(sr.items_summary).split(/,\s*(?=[^,]*?\(x-?\d+)/i);
      const lines = [];
      for (const rawPart of parts) {
        const m = rawPart.trim().match(/^(.+?)\s*\(x(-?\d+)\)\s*$/i);
        if (!m) continue;
        const qty = Number(m[2]) || 0;
        if (qty === 0) continue;
        const bc = nameToBarcode.get(normName(m[1]));
        if (!bc) continue;
        const pr = prodMap.get(bc);
        const weight = Math.max(1, (Number(pr?.retail_price) || Number(pr?.cost_price) || 100000) * Math.abs(qty));
        lines.push({ bc, qty, weight });
      }
      if (lines.length > 0) {
        const totalW = lines.reduce((s, l) => s + l.weight, 0) || 1;
        const slipNet = Number(sr.net_sales_excl_tax) || 0;
        for (const ln of lines) {
          const cur = posSalesMap.get(ln.bc) || { qty: 0, amt: 0 };
          cur.qty += ln.qty;
          cur.amt += Math.round(slipNet * (ln.weight / totalW));
          posSalesMap.set(ln.bc, cur);
        }
      }
    }
  }

  const allBcs = new Set([...startMap.keys(), ...endMap.keys(), ...slipInMap.keys(), ...slipOutMap.keys(), ...posSalesMap.keys()]);
  const items = [];
  let sumOpenQty = 0, sumOpenCst = 0, sumInQty = 0, sumOutQty = 0, sumSalesAmt = 0, sumCloseQty = 0, sumCloseCst = 0;

  for (const bc of allBcs) {
    const st = startMap.get(bc);
    const en = endMap.get(bc);
    const rg = rangeSnapMap.get(bc);
    const pr = prodMap.get(bc);
    const pos = posSalesMap.get(bc);

    const openQty = Number(st?.open_qty ?? st?.close_qty ?? 0) || 0;
    const unitCostEst = (Number(en?.close_qty) > 0 && Number(en?.close_cst) > 0)
      ? (Number(en.close_cst) / Number(en.close_qty))
      : (Number(st?.close_qty) > 0 && Number(st?.close_cst) > 0)
        ? (Number(st.close_cst) / Number(st.close_qty))
        : (Number(pr?.cost_price) || 0);
    const openCst = Math.round(openQty * unitCostEst);
    const closeQty = Number(en?.close_qty ?? 0) || 0;
    const closeCst = Number(en?.close_cst ?? 0) || 0;
    const inQty = (slipInMap.get(bc) || 0) || (Number(rg?.pur_qty) || 0);
    const hasPosPeriodData = store === '3001' && posSalesMap.size > 0;
    const outQty = store === '3001'
      ? (hasPosPeriodData ? (pos?.qty || 0) : (Number(rg?.s_qty) || 0))
      : (slipOutMap.get(bc) || 0);
    const salesAmt = store === '3001'
      ? (hasPosPeriodData ? (pos?.amt || 0) : (Number(rg?.s_amt) || 0))
      : 0;

    if (openQty === 0 && closeQty === 0 && inQty === 0 && outQty === 0) continue;

    sumOpenQty += openQty;
    sumOpenCst += openCst;
    sumInQty += inQty;
    sumOutQty += outQty;
    sumSalesAmt += salesAmt;
    sumCloseQty += closeQty;
    sumCloseCst += closeCst;

    items.push({
      barcode: bc,
      product_name: pr?.name_vn || en?.product_name || st?.product_name || bc,
      supplier: pr?.supplier_name || en?.supplier_code || st?.supplier_code || 'Khác',
      open_qty: Math.round(openQty),
      open_cst: Math.round(openCst),
      in_qty: Math.round(inQty),
      out_qty: Math.round(outQty),
      sales_amt: Math.round(salesAmt),
      close_qty: Math.round(closeQty),
      close_cst: Math.round(closeCst),
      delta_qty: Math.round(closeQty - openQty),
      delta_cst: Math.round(closeCst - openCst),
    });
  }

  items.sort((a, b) => b.close_cst - a.close_cst || b.out_qty - a.out_qty);

  const payload = {
    store,
    from_date: fromDate,
    to_date: toDate,
    start_month: startMonth,
    end_month: endMonth,
    available_months: availableMonths,
    summary: {
      sku_count: items.length,
      open_qty: Math.round(sumOpenQty),
      open_cst: Math.round(sumOpenCst),
      in_qty: Math.round(sumInQty),
      out_qty: Math.round(sumOutQty),
      sales_amt: Math.round(sumSalesAmt),
      close_qty: Math.round(sumCloseQty),
      close_cst: Math.round(sumCloseCst),
      delta_qty: Math.round(sumCloseQty - sumOpenQty),
      delta_cst: Math.round(sumCloseCst - sumOpenCst),
    },
    items,
  };
  setServerCache(cacheKey, payload, 60000);
  res.json(payload);
}));

// Mount modular sub-routers (Aging Stock FIFO, Store 1001 Pop-up & Store 3001 Cycle Count)
warehouseRouter.use(warehouseAgingRouter);
warehouseRouter.use(store1001Router);
warehouseRouter.use(cycleCountRouter);
