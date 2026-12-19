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
  'category_code', 'layer1', 'layer2', 'layer3', 'layer4',
];

warehouseRouter.post('/api/erp/upload', requirePerm('warehouse', 'approve'), uploadDisk.single('file'), wrap(async (req, res) => {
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
      if (oq === 0 && iq === 0 && sq === 0 && sa === 0 && cq === 0 && mq === 0) continue;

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
        oq, iq, sq, sa, num(r[idx['COGS']]), mq, num(r[idx['Return Qty']]),
        num(r[idx['Adj Qty']]), cq, num(r[idx['Close Cst']]), num(r[idx['Loss Qty']]),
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

// ─── AGING STOCK (3001 & 9005 — IMPORT + LIVE FIFO) ────────────
const AGING_LAYER1_NAMES = {
  '1': 'DIY & Wood',
  '5': 'Kitchen & Dining',
  '6': 'Interior & Decor',
  '8': 'Lighting',
  '9': 'Horticulture',
  '11': 'Plants',
  '14': 'Outdoor & Garden',
  '15': 'Daily Necessities',
  '18': 'Furniture',
  '20': 'Home Textile',
  '25': 'Food & Beverage',
  '26': 'Lifestyle & Apparel',
};

function parseAgingCellNum(v) {
  if (v === null || v === undefined) return 0;
  const s = String(v).replace(/VND|đ|,|\s/gi, '').trim();
  if (!s || s === '-') return 0;
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}

function stripZero(v) {
  const s = String(v || '').trim();
  return s ? s.replace(/^0+/, '') || '0' : '';
}

function addMonthsYm(ym, delta) {
  if (!/^\d{6}$/.test(String(ym || ''))) return '';
  const y = Number(ym.slice(0, 4));
  const m = Number(ym.slice(4, 6)) - 1 + delta;
  const dt = new Date(Date.UTC(y, m, 1));
  return `${dt.getUTCFullYear()}${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
}

function ymd8ToIso(v) {
  const s = String(v || '').trim();
  return /^\d{8}$/.test(s) ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}` : s;
}

const TRAFFIC_SHORT_RE = /cà phê|ca phe|coffee|arabica|robusta|trà\b|tra\b|tea\b|matcha|mật ong|mat ong|honey|socola|chocolate|nến|nen\b|candle|tinh dầu|tinh dau|essential oil|xịt phòng|xịt gối|room spray|pillow mist|nhang|incense|túi chườm|gối chườm|herbal|dầu gội|xà phòng|soap|shampoo|mứt|bánh|kẹo|snack|thực phẩm|kokedama|cây\s*size/i;

function classifyAgingSegment({ layer1, product_name, name_en, store_code }) {
  const l1 = stripZero(layer1);
  if (l1 === '25' || l1 === '11' || TRAFFIC_SHORT_RE.test(`${product_name || ''} ${name_en || ''}`)) {
    return 'TRAFFIC_SHORT';
  }
  if (l1 === '18' || l1 === '8' || store_code === '9005') {
    return 'FURNITURE';
  }
  return 'GENERAL';
}

function buildFifoBatches(ageMap, reportMonth) {
  const entries = Object.entries(ageMap || {})
    .map(([ageStr, q]) => ({ age: Number(ageStr), qty: Math.round(Number(q) || 0) }))
    .filter(x => !Number.isNaN(x.age) && x.qty > 0)
    .sort((a, b) => a.age - b.age);
  const fifo_batches = entries.slice(0, 6).map(x => ({
    ym: addMonthsYm(reportMonth, -x.age),
    age: x.age,
    qty: x.qty,
  }));
  const oldest = entries.length ? entries[entries.length - 1] : null;
  return {
    fifo_batches,
    oldest_age_months: oldest ? oldest.age : 0,
    oldest_batch_ym: oldest ? addMonthsYm(reportMonth, -oldest.age) : '',
  };
}

function summarizeAgeMap(ageMap) {
  let qty_le3 = 0, qty_4_6 = 0, qty_7_12 = 0, qty_13_24 = 0, qty_25_36 = 0, qty_gt36 = 0;
  for (const [ageStr, q] of Object.entries(ageMap)) {
    const qty = Number(q) || 0;
    if (qty <= 0) continue;
    const age = Number(ageStr);
    if (age <= 3) qty_le3 += qty;
    else if (age <= 6) qty_4_6 += qty;
    else if (age <= 12) qty_7_12 += qty;
    else if (age <= 24) qty_13_24 += qty;
    else if (age <= 36) qty_25_36 += qty;
    else qty_gt36 += qty;
  }
  return { qty_le3, qty_4_6, qty_le6: qty_le3 + qty_4_6, qty_7_12, qty_13_24, qty_25_36, qty_gt36 };
}

function fifoConsumeOldest(ageMap, qtyToRemove) {
  let rem = qtyToRemove;
  const ages = Object.keys(ageMap).map(Number).sort((a, b) => b - a);
  for (const a of ages) {
    if (rem <= 0) break;
    const avail = ageMap[a] || 0;
    if (avail <= 0) continue;
    const take = Math.min(avail, rem);
    ageMap[a] = Number((avail - take).toFixed(4));
    if (ageMap[a] <= 0.0001) delete ageMap[a];
    rem -= take;
  }
}

function shiftAgeMap(ageMap, monthsStep = 1) {
  const next = {};
  for (const [k, v] of Object.entries(ageMap)) {
    const qty = Number(v) || 0;
    if (qty <= 0) continue;
    const nk = Math.min(37, Number(k) + monthsStep);
    next[nk] = (next[nk] || 0) + qty;
  }
  return next;
}

function allocateCostsByBuckets(closeCst, buckets) {
  const qLe3 = Number(buckets.qty_le3) || 0;
  const q46 = Number(buckets.qty_4_6) || 0;
  const q712 = Number(buckets.qty_7_12) || 0;
  const q1324 = Number(buckets.qty_13_24) || 0;
  const q2536 = Number(buckets.qty_25_36) || 0;
  const qGt36 = Number(buckets.qty_gt36) || 0;
  const totQ = qLe3 + q46 + q712 + q1324 + q2536 + qGt36;
  if (totQ <= 0 || closeCst <= 0) {
    return { amt_le3: 0, amt_4_6: 0, amt_le6: 0, amt_7_12: 0, amt_13_24: 0, amt_25_36: 0, amt_gt36: 0 };
  }
  const amt_le3 = Math.round((qLe3 / totQ) * closeCst);
  const amt_4_6 = Math.round((q46 / totQ) * closeCst);
  const amt_7_12 = Math.round((q712 / totQ) * closeCst);
  const amt_13_24 = Math.round((q1324 / totQ) * closeCst);
  const amt_25_36 = Math.round((q2536 / totQ) * closeCst);
  const amt_gt36 = Math.round((qGt36 / totQ) * closeCst);
  return { amt_le3, amt_4_6, amt_le6: amt_le3 + amt_4_6, amt_7_12, amt_13_24, amt_25_36, amt_gt36 };
}

function addAgingRowShape(r) {
  const c = Number(r.close_cst) || 0;
  const qLe3 = Number(r.qty_le3) || 0;
  const q46 = Number(r.qty_4_6) || 0;
  const qLe6 = r.qty_le6 !== undefined && r.qty_le6 !== null ? Number(r.qty_le6) : (qLe3 + q46);
  const aLe3 = Number(r.amt_le3) || 0;
  const a46 = Number(r.amt_4_6) || 0;
  const aLe6 = (aLe3 + a46) > 0 ? (aLe3 + a46) : (Number(r.amt_le6) || 0);
  const a712 = Number(r.amt_7_12) || 0;
  const a1324 = Number(r.amt_13_24) || 0;
  const a2536 = Number(r.amt_25_36) || 0;
  const aGt36 = Number(r.amt_gt36) || 0;
  const pct = (a) => (c > 0 ? Number(((a / c) * 100).toFixed(1)) : 0);
  return {
    ...r,
    close_qty: Math.round(Number(r.close_qty) || 0),
    close_cst: Math.round(c),
    close_cst_m: Number((c / 1e6).toFixed(1)),
    qty_le3: Math.round(qLe3),
    qty_4_6: Math.round(q46),
    qty_le6: Math.round(qLe6 || (qLe3 + q46)),
    qty_7_12: Math.round(Number(r.qty_7_12) || 0),
    qty_13_24: Math.round(Number(r.qty_13_24) || 0),
    qty_25_36: Math.round(Number(r.qty_25_36) || 0),
    qty_gt36: Math.round(Number(r.qty_gt36) || 0),
    amt_le3: Math.round(aLe3),
    amt_4_6: Math.round(a46),
    amt_le6: Math.round(aLe6),
    amt_7_12: Math.round(a712),
    amt_13_24: Math.round(a1324),
    amt_25_36: Math.round(a2536),
    amt_gt36: Math.round(aGt36),
    amt_le3_m: Number((aLe3 / 1e6).toFixed(1)),
    amt_4_6_m: Number((a46 / 1e6).toFixed(1)),
    amt_le6_m: Number((aLe6 / 1e6).toFixed(1)),
    amt_7_12_m: Number((a712 / 1e6).toFixed(1)),
    amt_13_24_m: Number((a1324 / 1e6).toFixed(1)),
    amt_25_36_m: Number((a2536 / 1e6).toFixed(1)),
    amt_gt36_m: Number((aGt36 / 1e6).toFixed(1)),
    pct_le3: pct(aLe3),
    pct_4_6: pct(a46),
    pct_le6: pct(aLe6),
    pct_7_12: pct(a712),
    pct_13_24: pct(a1324),
    pct_25_36: pct(a2536),
    pct_gt36: pct(aGt36),
  };
}

function parseStoredBucketsJson(jsonStr) {
  try {
    const obj = JSON.parse(jsonStr || '{}');
    const out = {};
    for (const [k, v] of Object.entries(obj)) {
      const q = Number(v) || 0;
      if (q <= 0) continue;
      if (k === 'M') out[0] = (out[0] || 0) + q;
      else if (k === '>M-36') out[37] = (out[37] || 0) + q;
      else if (k.startsWith('M-')) {
        const age = parseInt(k.slice(2), 10);
        if (!Number.isNaN(age)) out[age] = (out[age] || 0) + q;
      } else if (/^\d+$/.test(k)) {
        out[Number(k)] = (out[Number(k)] || 0) + q;
      }
    }
    return out;
  } catch {
    return {};
  }
}

function aggregateCategoriesFromItems(items, storeCode) {
  const catMap = new Map();
  for (const it of items) {
    const cat = it.category_code || 'UNKNOWN';
    let cur = catMap.get(cat);
    if (!cur) {
      cur = {
        store_code: storeCode,
        category_code: cat,
        layer1: it.layer1 || '',
        layer1_name: it.layer1_name || '',
        layer2: it.layer2 || '',
        layer3: it.layer3 || '',
        layer4: it.layer4 || '',
        close_qty: 0, close_cst: 0,
        qty_le3: 0, qty_4_6: 0, qty_le6: 0, qty_7_12: 0, qty_13_24: 0, qty_25_36: 0, qty_gt36: 0,
        amt_le3: 0, amt_4_6: 0, amt_le6: 0, amt_7_12: 0, amt_13_24: 0, amt_25_36: 0, amt_gt36: 0,
      };
      catMap.set(cat, cur);
    }
    cur.close_qty += Number(it.close_qty) || 0;
    cur.close_cst += Number(it.close_cst) || 0;
    cur.qty_le3 += Number(it.qty_le3) || 0;
    cur.qty_4_6 += Number(it.qty_4_6) || 0;
    cur.qty_le6 += Number(it.qty_le6) || 0;
    cur.qty_7_12 += Number(it.qty_7_12) || 0;
    cur.qty_13_24 += Number(it.qty_13_24) || 0;
    cur.qty_25_36 += Number(it.qty_25_36) || 0;
    cur.qty_gt36 += Number(it.qty_gt36) || 0;
    cur.amt_le3 += Number(it.amt_le3) || 0;
    cur.amt_4_6 += Number(it.amt_4_6) || 0;
    cur.amt_le6 += Number(it.amt_le6) || 0;
    cur.amt_7_12 += Number(it.amt_7_12) || 0;
    cur.amt_13_24 += Number(it.amt_13_24) || 0;
    cur.amt_25_36 += Number(it.amt_25_36) || 0;
    cur.amt_gt36 += Number(it.amt_gt36) || 0;
  }
  return Array.from(catMap.values()).map(addAgingRowShape);
}

function summarizeAgingGroups(rows, keyFn, extraFn) {
  const map = new Map();
  for (const r of rows) {
    const key = keyFn(r);
    let cur = map.get(key);
    if (!cur) {
      cur = {
        ...extraFn(r),
        close_qty: 0, close_cst: 0,
        qty_le3: 0, qty_4_6: 0, qty_le6: 0, qty_7_12: 0, qty_13_24: 0, qty_25_36: 0, qty_gt36: 0,
        amt_le3: 0, amt_4_6: 0, amt_le6: 0, amt_7_12: 0, amt_13_24: 0, amt_25_36: 0, amt_gt36: 0,
      };
      map.set(key, cur);
    }
    cur.close_qty += Number(r.close_qty) || 0;
    cur.close_cst += Number(r.close_cst) || 0;
    cur.qty_le3 += Number(r.qty_le3) || 0;
    cur.qty_4_6 += Number(r.qty_4_6) || 0;
    cur.qty_le6 += Number(r.qty_le6) || 0;
    cur.qty_7_12 += Number(r.qty_7_12) || 0;
    cur.qty_13_24 += Number(r.qty_13_24) || 0;
    cur.qty_25_36 += Number(r.qty_25_36) || 0;
    cur.qty_gt36 += Number(r.qty_gt36) || 0;
    cur.amt_le3 += Number(r.amt_le3) || 0;
    cur.amt_4_6 += Number(r.amt_4_6) || 0;
    cur.amt_le6 += Number(r.amt_le6) || 0;
    cur.amt_7_12 += Number(r.amt_7_12) || 0;
    cur.amt_13_24 += Number(r.amt_13_24) || 0;
    cur.amt_25_36 += Number(r.amt_25_36) || 0;
    cur.amt_gt36 += Number(r.amt_gt36) || 0;
  }
  return Array.from(map.values()).map(addAgingRowShape);
}

async function computeStoreAgingData(storeCode, reportMonth) {
  const reportMaxDate = `${reportMonth.slice(0, 4)}-${reportMonth.slice(4, 6)}-31`;
  const [importedCatRows, importedItemRows, prodMetaRows, receiptRows, poItemRows] = await Promise.all([
    dbAll(`SELECT * FROM stock_aging_snapshots WHERE report_month = ? AND store_code = ?`, [reportMonth, storeCode]),
    dbAll(`SELECT * FROM stock_aging_items WHERE report_month = ? AND store_code = ?`, [reportMonth, storeCode]),
    dbAll(`SELECT barcode, name_vn, name_en, supplier_name, category, product_family, sub_family, product_type, pos_status FROM products`),
    dbAll(
      `SELECT barcode, purchased_date, po_no, qty, supplier_name
       FROM erp_purchase_receipts
       WHERE store_code = ? AND division != 'Adjust' AND qty > 0 AND purchased_date <= ?
       ORDER BY purchased_date DESC, id DESC`,
      [storeCode, reportMaxDate]
    ),
    dbAll(
      `SELECT poi.barcode, po.po_date, po.po_no, poi.qty, po.supplier_name
       FROM purchase_order_items poi
       JOIN purchase_orders po ON po.id = poi.po_id
       WHERE po.status != 'Cancelled' AND poi.barcode != '' AND po.ship_to_warehouse = ? AND po.po_date <= ?
       ORDER BY po.po_date DESC, po.id DESC`,
      [storeCode, reportMaxDate]
    ),
  ]);
  const prodMap = new Map(prodMetaRows.map(p => [p.barcode, p]));

  const receiptByBc = new Map();
  for (const rr of receiptRows) {
    let cur = receiptByBc.get(rr.barcode);
    if (!cur) {
      cur = {
        latest_receipt_date: rr.purchased_date,
        latest_po_no: rr.po_no || '',
        latest_receipt_qty: Math.round(Number(rr.qty) || 0),
        receipt_count: 0,
        recent_receipts: [],
      };
      receiptByBc.set(rr.barcode, cur);
    }
    cur.receipt_count += 1;
    if (cur.recent_receipts.length < 3) {
      cur.recent_receipts.push({
        date: rr.purchased_date,
        po_no: rr.po_no || '',
        qty: Math.round(Number(rr.qty) || 0),
      });
    }
  }
  for (const pr of poItemRows) {
    if (receiptByBc.has(pr.barcode)) continue;
    receiptByBc.set(pr.barcode, {
      latest_receipt_date: pr.po_date || '',
      latest_po_no: pr.po_no || '',
      latest_receipt_qty: Math.round(Number(pr.qty) || 0),
      receipt_count: 1,
      recent_receipts: [{ date: pr.po_date || '', po_no: pr.po_no || '', qty: Math.round(Number(pr.qty) || 0) }],
    });
  }

  const enrichAgingItem = (baseRow, ageMap) => {
    const seg = classifyAgingSegment(baseRow);
    const { fifo_batches, oldest_age_months, oldest_batch_ym } = buildFifoBatches(ageMap, reportMonth);
    const rc = receiptByBc.get(baseRow.barcode);
    const over3mQty = (Number(baseRow.qty_4_6) || 0) + (Number(baseRow.qty_7_12) || 0) + (Number(baseRow.qty_13_24) || 0) + (Number(baseRow.qty_25_36) || 0) + (Number(baseRow.qty_gt36) || 0);
    return addAgingRowShape({
      ...baseRow,
      aging_segment: seg,
      short_shelf_alert: seg === 'TRAFFIC_SHORT' && over3mQty > 0,
      fifo_batches,
      oldest_age_months,
      oldest_batch_ym,
      latest_receipt_date: rc?.latest_receipt_date || '',
      latest_po_no: rc?.latest_po_no || '',
      latest_receipt_qty: rc?.latest_receipt_qty || 0,
      receipt_count: rc?.receipt_count || 0,
      recent_receipts: rc?.recent_receipts || [],
    });
  };

  if (importedItemRows.length > 0) {
    const items = importedItemRows
      .filter(it => Number(it.close_qty) > 0)
      .map(it => {
        const p = prodMap.get(it.barcode);
        const parsedAge = parseStoredBucketsJson(it.buckets_json);
        const hasAge = Object.keys(parsedAge).length > 0;
        const b = (Number(it.qty_le3) > 0 || Number(it.qty_4_6) > 0 || !hasAge)
          ? {
              qty_le3: Number(it.qty_le3) || 0,
              qty_4_6: Number(it.qty_4_6) || 0,
              qty_le6: Number(it.qty_le6) || 0,
              qty_7_12: Number(it.qty_7_12) || 0,
              qty_13_24: Number(it.qty_13_24) || 0,
              qty_25_36: Number(it.qty_25_36) || 0,
              qty_gt36: Number(it.qty_gt36) || 0,
            }
          : summarizeAgeMap(parsedAge);
        const a = (Number(it.amt_le3) !== 0 || Number(it.amt_4_6) !== 0 || Number(it.amt_7_12) !== 0 || Number(it.amt_13_24) !== 0 || Number(it.amt_25_36) !== 0 || Number(it.amt_gt36) !== 0)
          ? {
              amt_le3: Number(it.amt_le3) || 0,
              amt_4_6: Number(it.amt_4_6) || 0,
              amt_le6: Number(it.amt_le6) || 0,
              amt_7_12: Number(it.amt_7_12) || 0,
              amt_13_24: Number(it.amt_13_24) || 0,
              amt_25_36: Number(it.amt_25_36) || 0,
              amt_gt36: Number(it.amt_gt36) || 0,
            }
          : allocateCostsByBuckets(Number(it.close_cst) || 0, b);
        const l1 = stripZero(it.layer1);
        return enrichAgingItem({
          store_code: storeCode,
          barcode: it.barcode,
          product_name: it.product_name || p?.name_vn || '',
          name_en: p?.name_en || '',
          supplier: p?.supplier_name || 'Khác',
          master_category: p?.category || 'Chưa phân loại',
          product_family: p?.product_family || 'Chưa phân loại',
          sub_family: p?.sub_family || '',
          product_type: p?.product_type || '',
          pos_status: p?.pos_status || '',
          category_code: it.category_code || '',
          layer1: l1,
          layer1_name: AGING_LAYER1_NAMES[l1] || `Layer ${it.layer1 || '?'}`,
          close_qty: it.close_qty,
          close_cst: it.close_cst,
          ...b,
          ...a,
        }, parsedAge);
      });

    const hasCat6Split = importedCatRows.some(c => Number(c.qty_le3) > 0 || Number(c.qty_4_6) > 0);
    const categories = importedCatRows.length > 0 && hasCat6Split
      ? importedCatRows.map(c => addAgingRowShape({
          store_code: storeCode,
          category_code: c.category_code,
          layer1: stripZero(c.layer1),
          layer1_name: AGING_LAYER1_NAMES[stripZero(c.layer1)] || `Layer ${c.layer1 || '?'}`,
          layer2: stripZero(c.layer2),
          layer3: stripZero(c.layer3),
          layer4: stripZero(c.layer4),
          close_qty: c.close_qty,
          close_cst: c.close_cst,
          qty_le3: c.qty_le3, qty_4_6: c.qty_4_6, qty_le6: c.qty_le6,
          qty_7_12: c.qty_7_12, qty_13_24: c.qty_13_24, qty_25_36: c.qty_25_36, qty_gt36: c.qty_gt36,
          amt_le3: c.amt_le3, amt_4_6: c.amt_4_6, amt_le6: c.amt_le6,
          amt_7_12: c.amt_7_12, amt_13_24: c.amt_13_24, amt_25_36: c.amt_25_36, amt_gt36: c.amt_gt36,
        }))
      : aggregateCategoriesFromItems(items, storeCode);
    return { source: 'imported', categories, items };
  }

  const erpRows = await dbAll(
    `SELECT target_month, barcode, product_name, supplier_code, open_qty, income_qty, sales_qty, movement_qty, return_qty, adj_qty, close_qty, close_cst, loss_qty, category_code, layer1, layer2, layer3, layer4
     FROM erp_snapshots
     WHERE store_code = ? AND target_month <= ?
     ORDER BY target_month ASC`,
    [storeCode, reportMonth]
  );

  const baseItemMonthRow = await dbGet(
    `SELECT MAX(report_month) as m FROM stock_aging_items WHERE store_code = ? AND report_month < ?`,
    [storeCode, reportMonth]
  );

  const fifoByBc = new Map();
  const monthsSet = new Set(erpRows.map(r => r.target_month));
  const erpMonths = Array.from(monthsSet).sort();

  const erpByMonth = new Map();
  for (const r of erpRows) {
    const arr = erpByMonth.get(r.target_month) || [];
    arr.push(r);
    erpByMonth.set(r.target_month, arr);
  }

  function stepFifoBarcodeRow(entry, r) {
    entry.meta = {
      product_name: r.product_name || entry.meta.product_name || '',
      category_code: r.category_code || entry.meta.category_code || '',
      layer1: r.layer1 || entry.meta.layer1 || '',
      layer2: r.layer2 || '',
      layer3: r.layer3 || '',
      layer4: r.layer4 || '',
      supplier_code: r.supplier_code || '',
      close_qty: Number(r.close_qty) || 0,
      close_cst: Number(r.close_cst) || 0,
    };
    const inc = Number(r.income_qty) || 0;
    const sal = Number(r.sales_qty) || 0;
    const adj = Number(r.adj_qty) || 0;
    const inflow = Math.max(0, inc) + Math.max(0, adj) + Math.max(0, -sal);
    if (inflow > 0) entry.ageMap[0] = (entry.ageMap[0] || 0) + inflow;
    const outflow = Math.max(0, sal) + Math.max(0, -inc) + Math.max(0, -adj);
    if (outflow > 0) fifoConsumeOldest(entry.ageMap, outflow);

    const curTot = Object.values(entry.ageMap).reduce((s, x) => s + (Number(x) || 0), 0);
    const targetClose = Math.max(0, Number(r.close_qty) || 0);
    if (targetClose <= 0) {
      entry.ageMap = {};
    } else if (curTot > targetClose + 0.001) {
      fifoConsumeOldest(entry.ageMap, curTot - targetClose);
    } else if (targetClose > curTot + 0.001) {
      entry.ageMap[0] = (entry.ageMap[0] || 0) + (targetClose - curTot);
    }
  }

  if (baseItemMonthRow?.m) {
    const baseM = baseItemMonthRow.m;
    const baseItems = await dbAll(`SELECT * FROM stock_aging_items WHERE store_code = ? AND report_month = ?`, [storeCode, baseM]);
    for (const bi of baseItems) {
      fifoByBc.set(bi.barcode, {
        ageMap: parseStoredBucketsJson(bi.buckets_json),
        meta: {
          product_name: bi.product_name,
          category_code: bi.category_code,
          layer1: bi.layer1,
          supplier_code: '',
          close_qty: bi.close_qty,
          close_cst: bi.close_cst,
        },
      });
    }
    for (const ym of erpMonths.filter(m => m > baseM)) {
      const mRows = erpByMonth.get(ym) || [];
      for (const r of mRows) {
        let entry = fifoByBc.get(r.barcode);
        if (!entry) {
          entry = { ageMap: r.open_qty > 0 ? { 1: r.open_qty } : {}, meta: {} };
          fifoByBc.set(r.barcode, entry);
        } else {
          entry.ageMap = shiftAgeMap(entry.ageMap, 1);
        }
        stepFifoBarcodeRow(entry, r);
      }
    }
  } else {
    for (const ym of erpMonths) {
      const mRows = erpByMonth.get(ym) || [];
      for (const r of mRows) {
        let entry = fifoByBc.get(r.barcode);
        if (!entry) {
          const openQ = Math.max(0, Number(r.open_qty) || 0);
          entry = { ageMap: openQ > 0 ? { 1: openQ } : {}, meta: {} };
          fifoByBc.set(r.barcode, entry);
        } else {
          entry.ageMap = shiftAgeMap(entry.ageMap, 1);
        }
        stepFifoBarcodeRow(entry, r);
      }
    }
  }

  const targetErpRows = erpByMonth.get(reportMonth) || [];
  const items = [];
  for (const r of targetErpRows) {
    const cq = Number(r.close_qty) || 0;
    if (cq <= 0) continue;
    const cc = Number(r.close_cst) || 0;
    const entry = fifoByBc.get(r.barcode);
    const b = entry ? summarizeAgeMap(entry.ageMap) : { qty_le3: cq, qty_4_6: 0, qty_le6: cq, qty_7_12: 0, qty_13_24: 0, qty_25_36: 0, qty_gt36: 0 };
    const a = allocateCostsByBuckets(cc, b);
    const p = prodMap.get(r.barcode);
    const l1 = stripZero(r.layer1);
    items.push(enrichAgingItem({
      store_code: storeCode,
      barcode: r.barcode,
      product_name: r.product_name || p?.name_vn || '',
      name_en: p?.name_en || '',
      supplier: p?.supplier_name || r.supplier_code || 'Khác',
      master_category: p?.category || 'Chưa phân loại',
      product_family: p?.product_family || 'Chưa phân loại',
      sub_family: p?.sub_family || '',
      product_type: p?.product_type || '',
      pos_status: p?.pos_status || '',
      category_code: r.category_code || '',
      layer1: l1,
      layer1_name: AGING_LAYER1_NAMES[l1] || `Layer ${l1 || '?'}`,
      layer2: stripZero(r.layer2),
      layer3: stripZero(r.layer3),
      layer4: stripZero(r.layer4),
      close_qty: cq,
      close_cst: cc,
      ...b,
      ...a,
    }, entry?.ageMap || { 0: cq }));
  }

  const hasCat6Split = importedCatRows.some(c => Number(c.qty_le3) > 0 || Number(c.qty_4_6) > 0);
  if (importedCatRows.length > 0 && hasCat6Split) {
    const categories = importedCatRows.map(c => addAgingRowShape({
      store_code: storeCode,
      category_code: c.category_code,
      layer1: stripZero(c.layer1),
      layer1_name: AGING_LAYER1_NAMES[stripZero(c.layer1)] || `Layer ${c.layer1 || '?'}`,
      layer2: stripZero(c.layer2),
      layer3: stripZero(c.layer3),
      layer4: stripZero(c.layer4),
      close_qty: c.close_qty,
      close_cst: c.close_cst,
      qty_le3: c.qty_le3, qty_4_6: c.qty_4_6, qty_le6: c.qty_le6,
      qty_7_12: c.qty_7_12, qty_13_24: c.qty_13_24, qty_25_36: c.qty_25_36, qty_gt36: c.qty_gt36,
      amt_le3: c.amt_le3, amt_4_6: c.amt_4_6, amt_le6: c.amt_le6,
      amt_7_12: c.amt_7_12, amt_13_24: c.amt_13_24, amt_25_36: c.amt_25_36, amt_gt36: c.amt_gt36,
    }));
    return { source: 'imported_category', categories, items };
  }

  const categories = aggregateCategoriesFromItems(items, storeCode);
  return { source: baseItemMonthRow?.m ? 'fifo_rollforward' : 'fifo_computed', categories, items };
}

async function getAgingAvailableMonths() {
  const cached = getServerCache('aging:avail_months');
  if (cached) return cached;
  const [erpMonthRows, agMonthRows, latest9005] = await Promise.all([
    dbAll(`SELECT DISTINCT target_month FROM erp_snapshots WHERE store_code IN ('3001','9005')`),
    dbAll(`SELECT DISTINCT report_month FROM stock_aging_snapshots WHERE store_code IN ('3001','9005')`),
    dbGet(`SELECT MAX(target_month) as m FROM erp_snapshots WHERE store_code = '9005'`),
  ]);
  const available_months = Array.from(new Set([
    ...erpMonthRows.map(r => r.target_month),
    ...agMonthRows.map(r => r.report_month),
  ])).filter(Boolean).sort().reverse();
  const defaultMonth = latest9005?.m || available_months[0] || '202612';
  return setServerCache('aging:avail_months', { available_months, defaultMonth }, 60000);
}

async function buildAgingReport(monthParam, storeParam = 'ALL', metaParam = null) {
  const { available_months, defaultMonth } = metaParam || await getAgingAvailableMonths();
  const report_month = monthParam && available_months.includes(monthParam) ? monthParam : defaultMonth;

  const store_filter = storeParam === '3001' || storeParam === '9005' ? storeParam : 'ALL';
  const targetStores = store_filter === 'ALL' ? ['3001', '9005'] : [store_filter];

  const storeResults = await Promise.all(targetStores.map(async st => [st, await computeStoreAgingData(st, report_month)]));
  const sources = {};
  const allCategories = [];
  const allItems = [];
  for (const [st, res] of storeResults) {
    sources[st] = res.source;
    allCategories.push(...res.categories);
    allItems.push(...res.items);
  }

  const summary_by_store = summarizeAgingGroups(
    allCategories,
    r => r.store_code,
    r => ({ store_code: r.store_code, store_name: r.store_code === '9005' ? 'Kho DC 9005 Toàn Nhất' : 'Store 3001 Lê Thánh Tôn' })
  ).sort((a, b) => a.store_code.localeCompare(b.store_code));

  const grand_total = summarizeAgingGroups(
    allCategories,
    () => 'TOTAL',
    () => ({ store_code: 'ALL', store_name: 'Tổng 3001 + 9005' })
  )[0] || addAgingRowShape({
    store_code: 'ALL', store_name: 'Tổng 3001 + 9005',
    close_qty: 0, close_cst: 0, qty_le3: 0, qty_4_6: 0, qty_le6: 0, qty_7_12: 0, qty_13_24: 0, qty_25_36: 0, qty_gt36: 0,
    amt_le3: 0, amt_4_6: 0, amt_le6: 0, amt_7_12: 0, amt_13_24: 0, amt_25_36: 0, amt_gt36: 0,
  });

  const by_layer1 = summarizeAgingGroups(
    allCategories,
    r => `${r.store_code}:${r.layer1}`,
    r => ({
      store_code: r.store_code,
      layer1: r.layer1,
      layer1_name: AGING_LAYER1_NAMES[r.layer1] || `Layer ${r.layer1 || '?'}`,
    })
  ).sort((a, b) => b.close_cst - a.close_cst);

  const by_category = [...allCategories].sort((a, b) => b.close_cst - a.close_cst);
  const by_master_category = summarizeAgingGroups(
    allItems,
    r => `${r.store_code}:${r.master_category || 'Chưa phân loại'}`,
    r => ({
      store_code: r.store_code,
      master_category: r.master_category || 'Chưa phân loại',
    })
  ).sort((a, b) => b.close_cst - a.close_cst);
  const by_product_family = summarizeAgingGroups(
    allItems,
    r => `${r.store_code}:${r.master_category || 'Chưa phân loại'}:${r.product_family || 'Chưa phân loại'}`,
    r => ({
      store_code: r.store_code,
      master_category: r.master_category || 'Chưa phân loại',
      product_family: r.product_family || 'Chưa phân loại',
    })
  ).sort((a, b) => b.close_cst - a.close_cst);
  const items = [...allItems].sort((a, b) => (b.amt_gt36_m + b.amt_25_36_m + b.amt_13_24_m + b.amt_7_12_m) - (a.amt_gt36_m + a.amt_25_36_m + a.amt_13_24_m + a.amt_7_12_m) || b.close_cst - a.close_cst);

  const trafficItems = items.filter(it => it.aging_segment === 'TRAFFIC_SHORT');
  let tQty = 0, tCst = 0, tLe3Qty = 0, tLe3Cst = 0, tOver3Skus = 0, tOver3Qty = 0, tOver3Cst = 0;
  for (const it of trafficItems) {
    tQty += it.close_qty;
    tCst += it.close_cst;
    tLe3Qty += it.qty_le3;
    tLe3Cst += it.amt_le3;
    const o3q = it.close_qty - it.qty_le3;
    const o3c = it.close_cst - it.amt_le3;
    if (o3q > 0) {
      tOver3Skus++;
      tOver3Qty += o3q;
      tOver3Cst += o3c;
    }
  }

  return {
    report_month,
    store_filter,
    available_months,
    sources,
    grand_total,
    summary_by_store,
    by_layer1,
    by_category,
    by_master_category,
    by_product_family,
    items,
    traffic_summary: {
      sku_count: trafficItems.length,
      total_qty: Math.round(tQty),
      total_cst_m: Number((tCst / 1e6).toFixed(1)),
      le3_qty: Math.round(tLe3Qty),
      le3_cst_m: Number((tLe3Cst / 1e6).toFixed(1)),
      over3m_sku_count: tOver3Skus,
      over3m_qty: Math.round(tOver3Qty),
      over3m_cst_m: Number((tOver3Cst / 1e6).toFixed(1)),
    },
  };
}

warehouseRouter.get('/api/warehouse/aging-stock', requirePerm('warehouse', 'view'), wrap(async (req, res) => {
  const monthParam = String(req.query.month || '').trim();
  const storeParam = String(req.query.store || 'ALL').trim().toUpperCase();
  const store = storeParam === '3001' || storeParam === '9005' ? storeParam : 'ALL';
  const includeItems = req.query.include_items !== '0';

  const meta = await getAgingAvailableMonths();
  const resolvedMonth = monthParam && meta.available_months.includes(monthParam) ? monthParam : meta.defaultMonth;
  const fullKey = `aging:full:${resolvedMonth}:${store}`;
  let data = getServerCache(fullKey);
  if (!data) {
    data = setServerCache(fullKey, await buildAgingReport(resolvedMonth, store, meta), 45000);
  }
  if (!includeItems) {
    const itemsCount = Array.isArray(data.items) ? data.items.length : 0;
    return res.json({ ...data, items: undefined, items_count: itemsCount });
  }
  res.json(data);
}));

warehouseRouter.get('/api/warehouse/aging-stock/barcode-history', requirePerm('warehouse', 'view'), wrap(async (req, res) => {
  const barcode = String(req.query.barcode || '').trim();
  if (!barcode) return res.status(400).json({ error: 'Thiếu mã barcode.' });
  const storeParam = String(req.query.store || 'ALL').trim().toUpperCase();
  const store = storeParam === '3001' || storeParam === '9005' ? storeParam : 'ALL';
  const monthParam = String(req.query.month || '').trim();

  const storeClause = store !== 'ALL' ? ' AND store_code = ?' : '';
  const storeParams = store !== 'ALL' ? [barcode, store] : [barcode];
  const slipStoreClause = store !== 'ALL' ? ' AND ws.warehouse_code = ?' : '';
  const slipParams = store !== 'ALL' ? [barcode, store] : [barcode];

  const [product, receipts, internalPos, erpMonthly, warehouseSlips] = await Promise.all([
    dbGet(
      `SELECT barcode, sku, name_vn, name_en, category, product_family, supplier_code, supplier_name,
              retail_price, cost_price, unit, boxes_per_unit, units_per_box
       FROM products WHERE barcode = ?`,
      [barcode]
    ),
    dbAll(
      `SELECT id, store_code, slip_no, line_no, division, purchased_date, po_no, order_date,
              supplier_code, supplier_name, barcode, item_name, qty, unit_price, amount, updated_at
       FROM erp_purchase_receipts
       WHERE barcode = ?${storeClause}
       ORDER BY purchased_date DESC, po_no DESC, id DESC`,
      storeParams
    ),
    dbAll(
      `SELECT po.id AS po_id, po.po_no, po.revision_no, po.po_date, po.po_category, po.contract_no,
              po.supplier_code, po.supplier_name, po.ship_to_warehouse, po.delivery_schedule,
              po.final_inspection_date, po.payment_mode, po.status, po.ref_nk_slip_no, po.notes,
              poi.product_code, poi.product_name, poi.unit, poi.qty, poi.received_qty,
              poi.unit_price, poi.line_total, poi.remark
       FROM purchase_order_items poi
       JOIN purchase_orders po ON po.id = poi.po_id
       WHERE poi.barcode = ? AND COALESCE(po.status, '') != 'Cancelled'
       ORDER BY po.po_date DESC, po.id DESC`,
      [barcode]
    ),
    dbAll(
      `SELECT target_month, store_code, product_name, supplier_code, open_qty, income_qty,
              sales_qty, sales_amt, cogs, movement_qty, return_qty, adj_qty, close_qty, close_cst,
              loss_qty, category_code, layer1, layer2, layer3, layer4
       FROM erp_snapshots
       WHERE barcode = ?${storeClause}
       ORDER BY target_month DESC, store_code ASC`,
      storeParams
    ),
    dbAll(
      `SELECT ws.id AS slip_id, ws.slip_no, ws.slip_type, ws.slip_date, ws.expected_date,
              ws.warehouse_code, ws.partner_name, ws.purpose, ws.ref_invoice, ws.ref_po,
              ws.status, ws.notes, wsi.unit, wsi.qty, wsi.actual_qty,
              wsi.wh_cartons_req, wsi.wh_cartons_actual, wsi.note AS item_note
       FROM warehouse_slip_items wsi
       JOIN warehouse_slips ws ON ws.id = wsi.slip_id
       WHERE wsi.barcode = ? AND COALESCE(ws.status, '') != 'Cancelled'${slipStoreClause}
       ORDER BY ws.slip_date DESC, ws.id DESC
       LIMIT 30`,
      slipParams
    ),
  ]);

  const distinctPoSet = new Set();
  let receiptsNormalCount = 0;
  let receiptsAdjustCount = 0;
  let receiptsTotalQty = 0;
  let receiptsTotalAmount = 0;
  let firstReceiptDate = '';
  let latestReceiptDate = '';

  for (const r of receipts || []) {
    if (String(r.division || '').toLowerCase() === 'adjust') receiptsAdjustCount += 1;
    else receiptsNormalCount += 1;
    receiptsTotalQty += Number(r.qty || 0);
    receiptsTotalAmount += Number(r.amount || 0);
    const poNo = String(r.po_no || '').trim();
    if (poNo) distinctPoSet.add(poNo);
    const pd = String(r.purchased_date || '').trim();
    if (pd) {
      if (!firstReceiptDate || pd < firstReceiptDate) firstReceiptDate = pd;
      if (!latestReceiptDate || pd > latestReceiptDate) latestReceiptDate = pd;
    }
  }

  let internalPoTotalQty = 0;
  for (const p of internalPos || []) {
    internalPoTotalQty += Number(p.qty || 0);
    const poNo = String(p.po_no || '').trim();
    if (poNo) distinctPoSet.add(poNo);
  }

  let erpInboundMonths = 0;
  let erpTotalIncomeQty = 0;
  for (const m of erpMonthly || []) {
    const inc = Number(m.income_qty || 0);
    if (inc > 0) erpInboundMonths += 1;
    erpTotalIncomeQty += inc;
  }

  res.json({
    barcode,
    store,
    selected_month: monthParam,
    product: product || null,
    summary: {
      receipts_count: (receipts || []).length,
      receipts_normal_count: receiptsNormalCount,
      receipts_adjust_count: receiptsAdjustCount,
      receipts_total_qty: receiptsTotalQty,
      receipts_total_amount: receiptsTotalAmount,
      distinct_po_nos: Array.from(distinctPoSet),
      first_receipt_date: firstReceiptDate,
      latest_receipt_date: latestReceiptDate,
      internal_po_count: (internalPos || []).length,
      internal_po_total_qty: internalPoTotalQty,
      erp_months_count: (erpMonthly || []).length,
      erp_inbound_months: erpInboundMonths,
      erp_total_income_qty: erpTotalIncomeQty,
      warehouse_slips_count: (warehouseSlips || []).length,
    },
    receipts: receipts || [],
    internal_pos: internalPos || [],
    erp_monthly: erpMonthly || [],
    warehouse_slips: warehouseSlips || [],
  });
}));

warehouseRouter.post('/api/warehouse/aging-stock/import', requirePerm('warehouse', 'export'), upload.single('file'), wrap(async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Chưa chọn file CSV Aging Stock.' });
  const text = req.file.buffer.toString('utf8');
  const lines = text.split(/\r?\n/).filter(l => l.trim());
  if (lines.length < 2) return res.status(400).json({ error: 'File CSV trống.' });

  const hdr = fastCsvLine(lines[0].replace(/^\uFEFF/, '')).map(h => h.trim());
  const isBarcodeSheet = hdr.includes('Barcode') && hdr.includes('M') && hdr.includes('CB');
  const isCategorySheet = hdr.includes('Category code') && hdr.includes('Layer1');

  if (!isBarcodeSheet && !isCategorySheet) {
    return res.status(400).json({ error: 'Không nhận diện được cấu trúc CSV Aging Stock (cần sheet 0 Barcode FIFO hoặc sheet 1 Category).' });
  }

  let reportMonth = String(req.body?.report_month || req.query?.month || '').trim();
  if (!reportMonth) {
    const mName = String(req.file.originalname || '').match(/(20\d{4})/);
    if (mName) reportMonth = mName[1];
  }

  let importedRows = 0;
  let storeDetected = '';

  if (isBarcodeSheet) {
    const bucketHeaders = hdr
      .map((h, i) => ({ label: h, idx: i }))
      .filter(x => /^(M|M-\d+|>M-36)$/.test(x.label));
    const parsed = [];
    for (let i = 1; i < lines.length; i++) {
      const c = fastCsvLine(lines[i]);
      if (c.length < 15) continue;
      const storeCode = String(c[0] || '').trim();
      const barcode = String(c[1] || '').trim();
      const productName = String(c[2] || '').trim();
      const mCell = String(c[3] || reportMonth || '').trim();
      if (!storeCode || !barcode || !mCell) continue;
      if (!reportMonth) reportMonth = mCell;
      if (!storeDetected) storeDetected = storeCode;

      const closeQty = parseAgingCellNum(c[12]);
      const closeCst = parseAgingCellNum(c[13]);
      const layers = {};
      let qLe3 = 0, q46 = 0, q712 = 0, q1324 = 0, q2536 = 0, qGt36 = 0;
      for (const bh of bucketHeaders) {
        const val = parseAgingCellNum(c[bh.idx]);
        if (val === 0) continue;
        layers[bh.label] = val;
        if (bh.label === '>M-36') { qGt36 += val; continue; }
        const age = bh.label === 'M' ? 0 : parseInt(bh.label.slice(2), 10);
        if (age <= 3) qLe3 += val;
        else if (age <= 6) q46 += val;
        else if (age <= 12) q712 += val;
        else if (age <= 24) q1324 += val;
        else if (age <= 36) q2536 += val;
        else qGt36 += val;
      }
      const qLe6 = qLe3 + q46;
      const totQ = qLe6 + q712 + q1324 + q2536 + qGt36;
      const ratio = q => (totQ !== 0 && closeCst !== 0 ? Math.round((q / totQ) * closeCst) : 0);
      const exactRatio = q => (totQ !== 0 && closeCst !== 0 ? (q / totQ) * closeCst : 0);
      const aLe3 = ratio(qLe3), a46 = ratio(q46);
      parsed.push({
        report_month: mCell, store_code: storeCode, barcode, product_name: productName,
        close_qty: closeQty, close_cst: closeCst,
        qty_le3: qLe3, qty_4_6: q46, qty_le6: qLe6, qty_7_12: q712, qty_13_24: q1324, qty_25_36: q2536, qty_gt36: qGt36,
        amt_le3: aLe3, amt_4_6: a46, amt_le6: aLe3 + a46, amt_7_12: ratio(q712), amt_13_24: ratio(q1324), amt_25_36: ratio(q2536), amt_gt36: ratio(qGt36),
        _exact: { le3: exactRatio(qLe3), b46: exactRatio(q46), b712: exactRatio(q712), b1324: exactRatio(q1324), b2536: exactRatio(q2536), gt36: exactRatio(qGt36) },
        buckets_json: JSON.stringify(layers),
      });
    }
    const storesSet = Array.from(new Set(parsed.map(r => r.store_code).filter(Boolean)));
    const monthsSet = Array.from(new Set(parsed.map(r => r.report_month).filter(Boolean)));
    const catByKey = new Map();
    if (storesSet.length > 0 && monthsSet.length > 0) {
      const sPh = storesSet.map(() => '?').join(',');
      const mPh = monthsSet.map(() => '?').join(',');
      const erpCats = await dbAll(
        `SELECT store_code, target_month, barcode, category_code, layer1, layer2, layer3, layer4 FROM erp_snapshots WHERE store_code IN (${sPh}) AND target_month IN (${mPh})`,
        [...storesSet, ...monthsSet]
      );
      for (const ec of erpCats) {
        catByKey.set(`${ec.store_code}:${ec.target_month}:${ec.barcode}`, ec);
      }
    }
    const itemCols = [
      'report_month', 'store_code', 'barcode', 'product_name', 'category_code', 'layer1',
      'close_qty', 'close_cst', 'qty_le3', 'qty_4_6', 'qty_le6', 'qty_7_12', 'qty_13_24', 'qty_25_36', 'qty_gt36',
      'amt_le3', 'amt_4_6', 'amt_le6', 'amt_7_12', 'amt_13_24', 'amt_25_36', 'amt_gt36', 'buckets_json', 'source',
    ];
    const itemRows = parsed.map(r => {
      const meta = catByKey.get(`${r.store_code}:${r.report_month}:${r.barcode}`);
      return [
        r.report_month, r.store_code, r.barcode, r.product_name,
        meta?.category_code || '', stripZero(meta?.layer1 || ''),
        r.close_qty, r.close_cst,
        r.qty_le3, r.qty_4_6, r.qty_le6, r.qty_7_12, r.qty_13_24, r.qty_25_36, r.qty_gt36,
        r.amt_le3, r.amt_4_6, r.amt_le6, r.amt_7_12, r.amt_13_24, r.amt_25_36, r.amt_gt36, r.buckets_json, 'imported',
      ];
    });
    await dbBulkWrite('stock_aging_items', itemCols, itemRows, {
      conflictSuffix: `ON CONFLICT(report_month, store_code, barcode) DO UPDATE SET product_name=excluded.product_name, category_code=excluded.category_code, layer1=excluded.layer1, close_qty=excluded.close_qty, close_cst=excluded.close_cst, qty_le3=excluded.qty_le3, qty_4_6=excluded.qty_4_6, qty_le6=excluded.qty_le6, qty_7_12=excluded.qty_7_12, qty_13_24=excluded.qty_13_24, qty_25_36=excluded.qty_25_36, qty_gt36=excluded.qty_gt36, amt_le3=excluded.amt_le3, amt_4_6=excluded.amt_4_6, amt_le6=excluded.amt_le6, amt_7_12=excluded.amt_7_12, amt_13_24=excluded.amt_13_24, amt_25_36=excluded.amt_25_36, amt_gt36=excluded.amt_gt36, buckets_json=excluded.buckets_json, source='imported', updated_at=datetime('now', '+7 hours')`,
    });
    const catAggMap = new Map();
    for (const r of parsed) {
      if (r.close_qty === 0 && r.close_cst === 0) continue;
      const meta = catByKey.get(`${r.store_code}:${r.report_month}:${r.barcode}`);
      const catCode = meta?.category_code || 'UNKNOWN';
      const k = `${r.report_month}:${r.store_code}:${catCode}`;
      let cRow = catAggMap.get(k);
      if (!cRow) {
        cRow = {
          report_month: r.report_month, store_code: r.store_code, category_code: catCode,
          layer1: stripZero(meta?.layer1 || ''), layer2: stripZero(meta?.layer2 || ''),
          layer3: stripZero(meta?.layer3 || ''), layer4: stripZero(meta?.layer4 || ''),
          close_qty: 0, close_cst: 0,
          qty_le3: 0, qty_4_6: 0, qty_le6: 0, qty_7_12: 0, qty_13_24: 0, qty_25_36: 0, qty_gt36: 0,
          amt_le3: 0, amt_4_6: 0, amt_le6: 0, amt_7_12: 0, amt_13_24: 0, amt_25_36: 0, amt_gt36: 0,
        };
        catAggMap.set(k, cRow);
      }
      cRow.close_qty += r.close_qty; cRow.close_cst += r.close_cst;
      cRow.qty_le3 += r.qty_le3; cRow.qty_4_6 += r.qty_4_6; cRow.qty_le6 += r.qty_le6;
      cRow.qty_7_12 += r.qty_7_12; cRow.qty_13_24 += r.qty_13_24; cRow.qty_25_36 += r.qty_25_36; cRow.qty_gt36 += r.qty_gt36;
      cRow.amt_le3 += r._exact.le3; cRow.amt_4_6 += r._exact.b46; cRow.amt_le6 += r._exact.le3 + r._exact.b46;
      cRow.amt_7_12 += r._exact.b712; cRow.amt_13_24 += r._exact.b1324; cRow.amt_25_36 += r._exact.b2536; cRow.amt_gt36 += r._exact.gt36;
    }
    const delPairs = [];
    for (const mVal of monthsSet) {
      for (const sVal of storesSet) {
        delPairs.push({ sql: `DELETE FROM stock_aging_snapshots WHERE report_month = ? AND store_code = ?`, args: [mVal, sVal] });
      }
    }
    if (delPairs.length > 0) await dbBatch(delPairs);
    const catList = Array.from(catAggMap.values());
    const catCols = [
      'report_month', 'store_code', 'category_code', 'layer1', 'layer2', 'layer3', 'layer4',
      'close_qty', 'close_cst', 'qty_le3', 'qty_4_6', 'qty_le6', 'qty_7_12', 'qty_13_24', 'qty_25_36', 'qty_gt36',
      'amt_le3', 'amt_4_6', 'amt_le6', 'amt_7_12', 'amt_13_24', 'amt_25_36', 'amt_gt36', 'source',
    ];
    await dbBulkWrite(
      'stock_aging_snapshots',
      catCols,
      catList.map(c => [
        c.report_month, c.store_code, c.category_code, c.layer1, c.layer2, c.layer3, c.layer4,
        Math.round(c.close_qty), Math.round(c.close_cst),
        Math.round(c.qty_le3), Math.round(c.qty_4_6), Math.round(c.qty_le6),
        Math.round(c.qty_7_12), Math.round(c.qty_13_24), Math.round(c.qty_25_36), Math.round(c.qty_gt36),
        Math.round(c.amt_le3), Math.round(c.amt_4_6), Math.round(c.amt_le6),
        Math.round(c.amt_7_12), Math.round(c.amt_13_24), Math.round(c.amt_25_36), Math.round(c.amt_gt36), 'imported',
      ])
    );
    importedRows = parsed.length;
  } else {
    if (!reportMonth) return res.status(400).json({ error: 'Vui lòng chọn tháng báo cáo (YYYYMM) cho sheet Category.' });
    const parsed = [];
    for (let i = 2; i < lines.length; i++) {
      const c = fastCsvLine(lines[i]);
      if (c.length < 18) continue;
      const storeCode = String(c[0] || '').trim();
      const catCode = String(c[1] || '').trim();
      if (!storeCode || !catCode) continue;
      if (!storeDetected) storeDetected = storeCode;
      parsed.push([
        reportMonth, storeCode, catCode, stripZero(c[2]), stripZero(c[3]), stripZero(c[4]), stripZero(c[5]),
        parseAgingCellNum(c[6]), parseAgingCellNum(c[7]) * 1e6,
        parseAgingCellNum(c[8]), parseAgingCellNum(c[9]), parseAgingCellNum(c[10]), parseAgingCellNum(c[11]), parseAgingCellNum(c[12]),
        parseAgingCellNum(c[13]) * 1e6, parseAgingCellNum(c[14]) * 1e6, parseAgingCellNum(c[15]) * 1e6, parseAgingCellNum(c[16]) * 1e6, parseAgingCellNum(c[17]) * 1e6, 'imported',
      ]);
    }
    const catSheetCols = [
      'report_month', 'store_code', 'category_code', 'layer1', 'layer2', 'layer3', 'layer4',
      'close_qty', 'close_cst', 'qty_le6', 'qty_7_12', 'qty_13_24', 'qty_25_36', 'qty_gt36',
      'amt_le6', 'amt_7_12', 'amt_13_24', 'amt_25_36', 'amt_gt36', 'source',
    ];
    await dbBulkWrite('stock_aging_snapshots', catSheetCols, parsed, {
      conflictSuffix: `ON CONFLICT(report_month, store_code, category_code) DO UPDATE SET layer1=excluded.layer1, layer2=excluded.layer2, layer3=excluded.layer3, layer4=excluded.layer4, close_qty=excluded.close_qty, close_cst=excluded.close_cst, qty_le6=excluded.qty_le6, qty_7_12=excluded.qty_7_12, qty_13_24=excluded.qty_13_24, qty_25_36=excluded.qty_25_36, qty_gt36=excluded.qty_gt36, amt_le6=excluded.amt_le6, amt_7_12=excluded.amt_7_12, amt_13_24=excluded.amt_13_24, amt_25_36=excluded.amt_25_36, amt_gt36=excluded.amt_gt36, source='imported', updated_at=datetime('now', '+7 hours')`,
    });
    importedRows = parsed.length;
  }

  clearServerCache();
  await logAudit(req, 'IMPORT_AGING_STOCK', 'AGING_STOCK', `${storeDetected || 'ALL'}-${reportMonth}`, `Nạp CSV Aging Stock (${isBarcodeSheet ? 'Barcode FIFO' : 'Category'}): ${importedRows} dòng`);
  res.json({ ok: true, report_month: reportMonth, store_code: storeDetected, imported_rows: importedRows, mode: isBarcodeSheet ? 'barcode' : 'category' });
}));

warehouseRouter.post('/api/warehouse/purchase-receipts/import', requirePerm('warehouse', 'export'), uploadDisk.single('file'), wrap(async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Chưa chọn file CSV PurchaseSlipDetail.' });
  const filePath = req.file.path;
  try {
    const rl = readline.createInterface({
      input: fs.createReadStream(filePath, { encoding: 'utf8', highWaterMark: 64 * 1024 }),
      crlfDelay: Infinity,
    });

    let lineIndex = 0;
    let iStore = -1, iSlip = -1, iBc = -1;
    let iDiv = -1, iPDate = -1, iPDateDet = -1, iSupCode = -1, iSupName = -1;
    let iPo = -1, iODate = -1, iLine = -1, iItem = -1, iQty = -1, iPrice = -1, iAmt = -1;
    const rows = [];
    const lineCounter = new Map();
    let minDate = '', maxDate = '';

    for await (const rawLine of rl) {
      if (!rawLine || !rawLine.trim()) continue;
      if (lineIndex === 0) {
        lineIndex++;
        const hdr = fastCsvLine(rawLine.replace(/^\uFEFF/, '')).map(h => h.trim());
        const idx = (name) => hdr.indexOf(name);
        iStore = idx('Store Code*');
        iSlip = idx('Purchase Slip No.');
        iBc = idx('Barcode*');
        if (iStore < 0 || iSlip < 0 || iBc < 0) {
          rl.close();
          return res.status(400).json({ error: 'File CSV không khớp mẫu PurchasSlipDetail (cần Store Code*, Purchase Slip No., Barcode*).' });
        }
        iDiv = idx('Purchase Slip Division');
        iPDate = idx('Purchased Date(yyyymmdd)');
        iPDateDet = idx('Purchased Date Detail(yyyymmdd)');
        iSupCode = idx('Supplier Code');
        iSupName = idx('Supplier Name');
        iPo = idx('PO No.');
        iODate = idx('Order Date(yyyymmdd)');
        iLine = idx('Line No.');
        iItem = idx('Item Name');
        iQty = idx('Purchased Qty*');
        iPrice = idx('Purchase Unit Price*');
        iAmt = idx('Purchased Amount');
        continue;
      }
      lineIndex++;
      const c = fastCsvLine(rawLine);
      const store = String(c[iStore] || '').trim();
      const slip = String(c[iSlip] || '').trim();
      const barcode = String(c[iBc] || '').trim();
      const pDate = ymd8ToIso(c[iPDateDet] || c[iPDate]);
      if (!store || !slip || !barcode || !pDate) continue;

      if (!minDate || pDate < minDate) minDate = pDate;
      if (!maxDate || pDate > maxDate) maxDate = pDate;

      const seqKey = `${store}:${slip}`;
      const rawLineNo = iLine >= 0 ? Number(c[iLine]) : NaN;
      const lineNo = Number.isFinite(rawLineNo) && rawLineNo > 0 ? rawLineNo : (lineCounter.get(seqKey) || 0) + 1;
      lineCounter.set(seqKey, lineNo);

      rows.push([
        store,
        slip,
        lineNo,
        iDiv >= 0 ? String(c[iDiv] || 'Normal').trim() : 'Normal',
        pDate,
        iPo >= 0 ? String(c[iPo] || '').trim() : '',
        iODate >= 0 ? ymd8ToIso(c[iODate] || '') : '',
        iSupCode >= 0 ? String(c[iSupCode] || '').trim() : '',
        iSupName >= 0 ? String(c[iSupName] || '').trim() : '',
        barcode,
        iItem >= 0 ? String(c[iItem] || '').trim() : '',
        iQty >= 0 ? parseAgingCellNum(c[iQty]) : 0,
        iPrice >= 0 ? parseAgingCellNum(c[iPrice]) : 0,
        iAmt >= 0 ? parseAgingCellNum(c[iAmt]) : 0,
      ]);
    }

    if (lineIndex === 0) return res.status(400).json({ error: 'File CSV trống.' });

    const prCols = [
      'store_code', 'slip_no', 'line_no', 'division', 'purchased_date', 'po_no', 'order_date',
      'supplier_code', 'supplier_name', 'barcode', 'item_name', 'qty', 'unit_price', 'amount',
    ];
    await dbBulkWrite('erp_purchase_receipts', prCols, rows, {
      conflictSuffix: `ON CONFLICT(store_code, slip_no, line_no, barcode) DO UPDATE SET division=excluded.division, purchased_date=excluded.purchased_date, po_no=excluded.po_no, order_date=excluded.order_date, supplier_code=excluded.supplier_code, supplier_name=excluded.supplier_name, item_name=excluded.item_name, qty=excluded.qty, unit_price=excluded.unit_price, amount=excluded.amount, updated_at=datetime('now', '+7 hours')`,
    });

    clearServerCache();
    await logAudit(req, 'IMPORT_PURCHASE_RECEIPTS', 'AGING_STOCK', `${minDate || 'CSV'}..${maxDate || ''}`, `Nạp PurchasSlipDetail CSV: ${rows.length} dòng phiếu nhập PO`);
    res.json({ ok: true, imported_rows: rows.length, min_date: minDate, max_date: maxDate });
  } finally {
    fs.promises.unlink(filePath).catch(() => {});
  }
}));

warehouseRouter.get('/api/warehouse/aging-stock/export', requirePerm('warehouse', 'export'), wrap(async (req, res) => {
  const month = String(req.query.month || '').trim();
  const store = String(req.query.store || 'ALL').trim().toUpperCase();
  const report = await buildAgingReport(month, store);

  const wb = XLSX.utils.book_new();
  const mapExportRow = (r, extraCols = {}) => ({
    ...extraCols,
    'Close Qty': r.close_qty,
    'Close Cost (VND)': r.close_cst,
    'Qty <=3M': r.qty_le3,
    'Qty 4-6M': r.qty_4_6,
    'Qty 7-12M': r.qty_7_12,
    'Qty 13-24M': r.qty_13_24,
    'Qty 25-36M': r.qty_25_36,
    'Qty >36M': r.qty_gt36,
    'Amt <=3M (M)': r.amt_le3_m,
    'Amt 4-6M (M)': r.amt_4_6_m,
    'Amt 7-12M (M)': r.amt_7_12_m,
    'Amt 13-24M (M)': r.amt_13_24_m,
    'Amt 25-36M (M)': r.amt_25_36_m,
    'Amt >36M (M)': r.amt_gt36_m,
    '% <=3M': r.pct_le3,
    '% 4-6M': r.pct_4_6,
    '% 7-12M': r.pct_7_12,
    '% 13-24M': r.pct_13_24,
    '% 25-36M': r.pct_25_36,
    '% >36M': r.pct_gt36,
  });

  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet([
    ...report.summary_by_store.map(s => mapExportRow(s, { Store: s.store_code, Name: s.store_name })),
    mapExportRow(report.grand_total, { Store: 'TOTAL', Name: 'All Selected Stores' }),
  ]), 'Summary_Stores');

  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(
    report.by_layer1.map(l => mapExportRow(l, { Store: l.store_code, Layer1: l.layer1, Category: l.layer1_name }))
  ), 'By_Layer1');

  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(
    report.by_category.map(c => mapExportRow(c, { Store: c.store_code, 'Category Code': c.category_code, Layer1: c.layer1, Layer2: c.layer2, Layer3: c.layer3, Layer4: c.layer4 }))
  ), 'By_Category');

  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(
    report.items.map(it => mapExportRow(it, {
      Store: it.store_code,
      Barcode: it.barcode,
      'Product Name': it.product_name,
      Segment: it.aging_segment === 'TRAFFIC_SHORT' ? 'Traffic / Short HSD' : it.aging_segment === 'FURNITURE' ? 'Furniture' : 'General',
      'Alert (>3M)': it.short_shelf_alert ? 'CHECK HSD >3M' : '',
      Supplier: it.supplier,
      'Category Code': it.category_code,
      'Latest Receipt Date': it.latest_receipt_date || '',
      'Latest PO': it.latest_po_no || '',
      'Oldest Batch': it.oldest_batch_ym || '',
      'FIFO Batches': (it.fifo_batches || []).map(b => `${b.ym}(${b.age}M):${b.qty}`).join(' | '),
    }))
  ), 'By_Barcode_FIFO');

  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  res.setHeader('Content-Disposition', `attachment; filename="Benom_Aging_Stock_${report.store_filter}_${report.report_month}.xlsx"`);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.send(buf);
}));

// ─── STORE 1001 (AEON MALL BÌNH TÂN POP-UP) ──────────────────
// Context: ERP is still shared under Store 3001; physical stock comes from
// Pivot scan CSV (`store_1001_stock`) and revenue is isolated via POS Terminal 20
// (cashier/sales staff "BÙI PHẠM THANH XUÂN").

const STORE_1001_POS_WHERE = `pos_terminal IN ('20', '020')`;

async function buildStore1001Report() {
  const latestErpRow = await dbGet(`SELECT MAX(target_month) as m FROM erp_snapshots WHERE store_code = '3001'`);
  const latest3001 = latestErpRow?.m || '';

  const [scanRows, erp3001Rows, posReceipts, productRows] = await Promise.all([
    dbAll(`SELECT barcode, product_name, scan_qty, scan_date, note, updated_by, updated_at FROM store_1001_stock ORDER BY scan_qty DESC, barcode ASC`),
    latest3001
      ? dbAll(`SELECT barcode, product_name, supplier_code, layer1, close_qty, close_cst FROM erp_snapshots WHERE store_code = '3001' AND target_month = ?`, [latest3001])
      : Promise.resolve([]),
    dbAll(`
      SELECT slip_no, store_code, pos_terminal, trading_dt, sales_date, sales_month, hour,
             div_type, items, net_sales_incl, disc_on_total, sales_staff,
             cash, credit, receivable, vnpay, bank, momo, change_voucher, excess_voucher
      FROM pos_receipts
      WHERE ${STORE_1001_POS_WHERE}
      ORDER BY sales_date DESC, slip_no DESC
    `),
    dbAll(`SELECT barcode, name_vn, name_en, supplier_name, supplier_code, category, retail_price, cost_price FROM products`),
  ]);

  const erpMap = new Map(erp3001Rows.map(r => [String(r.barcode).trim(), r]));
  const prodMap = new Map(productRows.map(p => [String(p.barcode).trim(), p]));

  let totalScanQty = 0;
  let totalCostVal = 0;
  let totalRetailVal = 0;
  let overErpCount = 0;
  let missingInErpCount = 0;
  let latestScanDate = '';
  const bySupplier = new Map();
  const byCategory = new Map();

  const items = scanRows.map(r => {
    const bc = String(r.barcode || '').trim();
    const scanQty = Number(r.scan_qty) || 0;
    const erp = erpMap.get(bc);
    const prod = prodMap.get(bc);
    const erp3001Qty = erp ? Number(erp.close_qty) || 0 : 0;
    const erp3001Cst = erp ? Number(erp.close_cst) || 0 : 0;
    const unitCost = erp3001Qty > 0 && erp3001Cst > 0
      ? Math.round(erp3001Cst / erp3001Qty)
      : Math.round(Number(prod?.cost_price) || 0);
    const costVal = Math.round(unitCost * scanQty);
    const retailPrice = Number(prod?.retail_price) || 0;
    const retailVal = Math.round(retailPrice * scanQty);
    const parkson3001Est = erp3001Qty - scanQty;

    let reconStatus = 'ok';
    if (!erp) {
      reconStatus = 'missing_erp';
      missingInErpCount += 1;
    } else if (scanQty > erp3001Qty) {
      reconStatus = 'over_erp';
      overErpCount += 1;
    }

    const supplier = prod?.supplier_name || erp?.supplier_code || prod?.supplier_code || 'Khác';
    const layer1 = erp?.layer1 || prod?.category || 'Khác';

    totalScanQty += scanQty;
    totalCostVal += costVal;
    totalRetailVal += retailVal;
    if (r.scan_date && r.scan_date > latestScanDate) latestScanDate = r.scan_date;

    const sup = bySupplier.get(supplier) || { supplier, skus: 0, qty: 0, cost_val: 0 };
    sup.skus += 1; sup.qty += scanQty; sup.cost_val += costVal;
    bySupplier.set(supplier, sup);

    const cat = byCategory.get(layer1) || { layer1, skus: 0, qty: 0, cost_val: 0 };
    cat.skus += 1; cat.qty += scanQty; cat.cost_val += costVal;
    byCategory.set(layer1, cat);

    return {
      barcode: bc,
      product_name: prod?.name_vn || r.product_name || erp?.product_name || bc,
      name_en: prod?.name_en || '',
      supplier,
      layer1,
      scan_qty: scanQty,
      scan_date: r.scan_date || '',
      erp3001_qty: erp3001Qty,
      parkson3001_est_qty: parkson3001Est,
      unit_cost: unitCost,
      cost_val: costVal,
      retail_price: retailPrice,
      retail_val: retailVal,
      recon_status: reconStatus,
      note: r.note || '',
      updated_by: r.updated_by || '',
      updated_at: r.updated_at || '',
    };
  });

  // Aggregate POS 20 (Bùi Phạm Thanh Xuân)
  let posSlips = 0;
  let posReturns = 0;
  let posItems = 0;
  let posNetSalesIncl = 0;
  let posMinDate = '';
  let posMaxDate = '';
  const payTotals = { cash: 0, credit: 0, bank: 0, momo: 0, vnpay: 0, receivable: 0, voucher: 0 };
  const dailyMap = new Map();
  const monthlyMap = new Map();
  const staffSet = new Set();

  for (const p of posReceipts) {
    const isSale = p.div_type === 'Sales';
    const isReturn = p.div_type === 'Return';
    const isActive = isSale || isReturn;
    const rev = Number(p.net_sales_incl) || 0;
    const qty = Number(p.items) || 0;
    if (p.sales_staff) staffSet.add(p.sales_staff);

    if (isSale) posSlips += 1;
    if (isReturn) posReturns += 1;
    if (isActive) {
      posItems += qty;
      posNetSalesIncl += rev;
      if (p.sales_date && (!posMinDate || p.sales_date < posMinDate)) posMinDate = p.sales_date;
      if (p.sales_date && (!posMaxDate || p.sales_date > posMaxDate)) posMaxDate = p.sales_date;
      payTotals.cash += Number(p.cash) || 0;
      payTotals.credit += Number(p.credit) || 0;
      payTotals.bank += Number(p.bank) || 0;
      payTotals.momo += Number(p.momo) || 0;
      payTotals.vnpay += Number(p.vnpay) || 0;
      payTotals.receivable += Number(p.receivable) || 0;
      payTotals.voucher += (Number(p.change_voucher) || 0) + (Number(p.excess_voucher) || 0);

      if (p.sales_date) {
        const d = dailyMap.get(p.sales_date) || { date: p.sales_date, slips: 0, items: 0, revenue: 0 };
        if (isSale) d.slips += 1;
        d.items += qty;
        d.revenue += rev;
        dailyMap.set(p.sales_date, d);
      }
      if (p.sales_month) {
        const m = monthlyMap.get(p.sales_month) || { month: p.sales_month, slips: 0, items: 0, revenue: 0 };
        if (isSale) m.slips += 1;
        m.items += qty;
        m.revenue += rev;
        monthlyMap.set(p.sales_month, m);
      }
    }
  }

  return {
    summary: {
      sku_count: items.length,
      total_scan_qty: totalScanQty,
      total_cost_val: Math.round(totalCostVal),
      total_retail_val: Math.round(totalRetailVal),
      erp3001_latest_month: latest3001,
      over_erp_count: overErpCount,
      missing_in_erp_count: missingInErpCount,
      scan_date: latestScanDate,
      pos_slips: posSlips,
      pos_returns: posReturns,
      pos_items: posItems,
      pos_net_sales_incl: Math.round(posNetSalesIncl),
      pos_avg_slip_val: posSlips > 0 ? Math.round(posNetSalesIncl / posSlips) : 0,
      pos_min_date: posMinDate,
      pos_max_date: posMaxDate,
      pos_staff_names: Array.from(staffSet),
    },
    suppliers: Array.from(bySupplier.values()).sort((a, b) => b.cost_val - a.cost_val || b.qty - a.qty),
    categories: Array.from(byCategory.values()).sort((a, b) => b.cost_val - a.cost_val || b.qty - a.qty),
    items,
    pos: {
      payments: payTotals,
      daily: Array.from(dailyMap.values()).sort((a, b) => a.date.localeCompare(b.date)),
      monthly: Array.from(monthlyMap.values()).sort((a, b) => b.month.localeCompare(a.month)),
      receipts: posReceipts.slice(0, 200),
      total_receipts: posReceipts.length,
    },
  };
}

warehouseRouter.get('/api/warehouse/store1001', requirePerm('warehouse', 'view'), wrap(async (_req, res) => {
  const cacheKey = 'wh:store1001';
  const cached = getServerCache(cacheKey);
  if (cached) return res.json(cached);
  const report = await buildStore1001Report();
  res.json(setServerCache(cacheKey, report, 30000));
}));

warehouseRouter.post('/api/warehouse/store1001/import', requirePerm('warehouse', 'export'), upload.single('file'), wrap(async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Vui lòng chọn file CSV Pivot Scan của Store 1001.' });
  const raw = req.file.buffer.toString('utf8').replace(/^\uFEFF/, '');
  const lines = raw.split(/\r?\n/).filter(l => l.trim().length > 0);
  if (lines.length < 2) return res.status(400).json({ error: 'File CSV trống hoặc không có dòng dữ liệu.' });

  const header = fastCsvLine(lines[0]).map(h => h.trim().toLowerCase());
  const bcIdx = header.findIndex(h => h.includes('barcode') || h.includes('mã vạch') || h === 'sku');
  const nameIdx = header.findIndex(h => h.includes('tên') || h.includes('product') || h.includes('name'));
  const qtyIdx = header.findIndex(h => h.includes('số lượng') || h.includes('qty') || h.includes('quantity') || h.includes('sum'));
  if (bcIdx < 0 || qtyIdx < 0) {
    return res.status(400).json({ error: 'Không tìm thấy cột Barcode hoặc Số lượng trong file CSV.' });
  }

  const scanDate = String(req.body?.scan_date || getVnIsoDate()).trim() || getVnIsoDate();
  const replaceAll = String(req.body?.replace ?? '1') !== '0';
  const aggregated = new Map();

  for (let i = 1; i < lines.length; i++) {
    const cols = fastCsvLine(lines[i]);
    const bc = String(cols[bcIdx] || '').trim();
    if (!bc || /grand\s*total|tổng\s*cộng|total/i.test(bc)) continue;
    const qtyRaw = String(cols[qtyIdx] || '0').replace(/,/g, '').trim();
    const qty = Math.round(Number(qtyRaw));
    if (!Number.isFinite(qty) || qty < 0) continue;
    const pName = nameIdx >= 0 ? String(cols[nameIdx] || '').trim() : '';
    const prev = aggregated.get(bc);
    aggregated.set(bc, {
      barcode: bc,
      product_name: pName || prev?.product_name || '',
      scan_qty: (prev?.scan_qty || 0) + qty,
    });
  }

  const rows = Array.from(aggregated.values());
  if (rows.length === 0) return res.status(400).json({ error: 'Không đọc được dòng Barcode hợp lệ nào từ CSV.' });

  if (replaceAll) {
    await dbRun(`DELETE FROM store_1001_stock`);
  }
  const sql = `
    INSERT INTO store_1001_stock (barcode, product_name, scan_qty, scan_date, note, updated_by, updated_at)
    VALUES (?, ?, ?, ?, 'Import Pivot Scan CSV', ?, datetime('now', '+7 hours'))
    ON CONFLICT(barcode) DO UPDATE SET
      product_name = CASE WHEN excluded.product_name != '' THEN excluded.product_name ELSE store_1001_stock.product_name END,
      scan_qty = excluded.scan_qty,
      scan_date = excluded.scan_date,
      note = excluded.note,
      updated_by = excluded.updated_by,
      updated_at = excluded.updated_at
  `;
  for (let i = 0; i < rows.length; i += 100) {
    await dbBatch(rows.slice(i, i + 100).map(r => ({
      sql,
      args: [r.barcode, r.product_name, r.scan_qty, scanDate, req.user.full_name || req.user.email],
    })));
  }

  const totalQty = rows.reduce((s, r) => s + r.scan_qty, 0);
  clearServerCache('wh:store1001');
  await logAudit(req.user, 'IMPORT', 'STORE_1001', scanDate, `Nạp Pivot Scan Store 1001: ${rows.length} SKU, tổng ${totalQty} sp (${replaceAll ? 'thay thế toàn bộ' : 'cộng dồn/cập nhật'})`);
  res.json({ ok: true, imported_skus: rows.length, total_qty: totalQty, scan_date: scanDate, replaced: replaceAll });
}));

warehouseRouter.put('/api/warehouse/store1001/item', requirePerm('warehouse', 'update'), wrap(async (req, res) => {
  const barcode = String(req.body?.barcode || '').trim();
  const productName = String(req.body?.product_name || '').trim();
  const scanQty = Math.round(Number(req.body?.scan_qty));
  const note = String(req.body?.note || '').trim();
  const scanDate = String(req.body?.scan_date || getVnIsoDate()).trim() || getVnIsoDate();
  if (!barcode) return res.status(400).json({ error: 'Thiếu Barcode sản phẩm.' });
  if (!Number.isFinite(scanQty) || scanQty < 0) return res.status(400).json({ error: 'Số lượng tồn không hợp lệ (>= 0).' });

  await dbRun(`
    INSERT INTO store_1001_stock (barcode, product_name, scan_qty, scan_date, note, updated_by, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, datetime('now', '+7 hours'))
    ON CONFLICT(barcode) DO UPDATE SET
      product_name = CASE WHEN excluded.product_name != '' THEN excluded.product_name ELSE store_1001_stock.product_name END,
      scan_qty = excluded.scan_qty,
      scan_date = excluded.scan_date,
      note = excluded.note,
      updated_by = excluded.updated_by,
      updated_at = excluded.updated_at
  `, [barcode, productName, scanQty, scanDate, note, req.user.full_name || req.user.email]);

  clearServerCache('wh:store1001');
  await logAudit(req.user, 'UPDATE', 'STORE_1001', barcode, `Cập nhật tồn Store 1001 SKU ${barcode}: ${scanQty} sp${note ? ` (${note})` : ''}`);
  res.json({ ok: true, barcode, scan_qty: scanQty });
}));

warehouseRouter.delete('/api/warehouse/store1001/item/:barcode', requirePerm('warehouse', 'delete'), wrap(async (req, res) => {
  const barcode = String(req.params.barcode || '').trim();
  if (!barcode) return res.status(400).json({ error: 'Thiếu Barcode sản phẩm.' });
  await dbRun(`DELETE FROM store_1001_stock WHERE barcode = ?`, [barcode]);
  clearServerCache('wh:store1001');
  await logAudit(req.user, 'DELETE', 'STORE_1001', barcode, `Xóa SKU ${barcode} khỏi danh sách tồn Store 1001`);
  res.json({ ok: true, deleted: barcode });
}));

warehouseRouter.get('/api/warehouse/store1001/export', requirePerm('warehouse', 'export'), wrap(async (_req, res) => {
  const report = await buildStore1001Report();
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(
    report.items.map(it => ({
      Barcode: it.barcode,
      'Tên sản phẩm': it.product_name,
      NCC: it.supplier,
      'Ngành hàng': it.layer1,
      'Tồn Pivot Scan 1001': it.scan_qty,
      'ERP 3001 (Gộp)': it.erp3001_qty,
      'Ước tính thực tại 3001 (Parkson)': it.parkson3001_est_qty,
      'Đơn giá vốn': it.unit_cost,
      'Giá trị vốn 1001': it.cost_val,
      'Giá bán lẻ': it.retail_price,
      'Trạng thái đối chiếu': it.recon_status === 'over_erp' ? 'Vượt tồn ERP 3001' : it.recon_status === 'missing_erp' ? 'Chưa có trên ERP 3001' : 'Khớp / Hợp lệ',
      'Ngày scan': it.scan_date,
      'Ghi chú': it.note,
    }))
  ), 'Stock_1001_vs_3001');

  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(
    report.pos.receipts.map(r => ({
      'Số phiếu (Slip)': r.slip_no,
      'Ngày bán': r.sales_date,
      'POS Terminal': r.pos_terminal,
      'Nhân viên': r.sales_staff,
      'Loại': r.div_type,
      'Số SP': r.items,
      'Doanh thu (Gồm VAT)': r.net_sales_incl,
      'Tiền mặt': r.cash,
      'Thẻ': r.credit,
      'Chuyển khoản': r.bank,
      'MoMo': r.momo,
      'VNPay': r.vnpay,
    }))
  ), 'POS20_Revenue_1001');

  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  res.setHeader('Content-Disposition', `attachment; filename="Benom_Store1001_AeonBinhTan_${getVnIsoDate()}.xlsx"`);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.send(buf);
}));
