import { Router } from 'express';
import * as XLSX from 'xlsx';
import { dbAll, dbBatch, dbGet, dbRun } from '../db.mjs';
import { requirePerm } from '../auth.mjs';
import {
  clearServerCache,
  getVnDateTime,
  getVnIsoDate,
  logAudit,
  num,
  wrap,
} from '../lib/helpers.mjs';

export const cycleCountRouter = Router();

async function nextCycleCountDocNo(storeCode = '3001') {
  const ym = getVnIsoDate().slice(0, 7).replace('-', '');
  const prefix = `KK-${storeCode}-${ym}-`;
  const row = await dbGet(
    `SELECT doc_no FROM store_cycle_counts WHERE doc_no LIKE ? ORDER BY doc_no DESC LIMIT 1`,
    [`${prefix}%`]
  );
  let seq = 1;
  if (row?.doc_no) {
    const m = String(row.doc_no).match(/(\d+)$/);
    if (m) seq = Number(m[1]) + 1;
  }
  return `${prefix}${String(seq).padStart(3, '0')}`;
}

async function getLatestErpMap(storeCode = '3001') {
  const latestRow = await dbGet(
    `SELECT MAX(target_month) as m FROM erp_snapshots WHERE store_code = ?`,
    [storeCode]
  );
  const erpMonth = latestRow?.m || '';
  if (!erpMonth) return { erpMonth: '', map: new Map(), rows: [] };
  const [erpRows, prodRows] = await Promise.all([
    dbAll(
      `SELECT barcode, product_name, close_qty, close_cst FROM erp_snapshots WHERE store_code = ? AND target_month = ?`,
      [storeCode, erpMonth]
    ),
    dbAll(`SELECT barcode, name_vn, cost_price FROM products`),
  ]);
  const prodMap = new Map(prodRows.map(p => [String(p.barcode).trim(), p]));
  const map = new Map();
  const rows = [];
  for (const r of erpRows) {
    const bc = String(r.barcode || '').trim();
    if (!bc) continue;
    const qty = num(r.close_qty);
    const cst = num(r.close_cst);
    const prod = prodMap.get(bc);
    const unitCost = qty > 0 && cst > 0
      ? Math.round(cst / qty)
      : Math.round(num(prod?.cost_price));
    const entry = {
      barcode: bc,
      product_name: prod?.name_vn || r.product_name || bc,
      erp_qty: qty,
      unit_cost: unitCost,
    };
    map.set(bc, entry);
    rows.push(entry);
  }
  return { erpMonth, map, rows };
}

cycleCountRouter.get('/api/warehouse/cycle-counts', requirePerm('warehouse', 'view'), wrap(async (req, res) => {
  const storeCode = String(req.query.store || '3001').trim();
  const [sessions, itemAggs, latestErp] = await Promise.all([
    dbAll(
      `SELECT * FROM store_cycle_counts WHERE store_code = ? ORDER BY count_date DESC, id DESC LIMIT 100`,
      [storeCode]
    ),
    dbAll(`
      SELECT cycle_count_id,
             COUNT(*) as sku_count,
             SUM(CASE WHEN diff_qty != 0 THEN 1 ELSE 0 END) as variance_skus,
             SUM(CASE WHEN erp_qty < 0 THEN 1 ELSE 0 END) as neg_skus,
             SUM(diff_qty) as net_diff_qty,
             SUM(diff_value_vnd) as net_diff_value
      FROM store_cycle_count_items
      GROUP BY cycle_count_id
    `),
    getLatestErpMap(storeCode),
  ]);
  const aggMap = new Map(itemAggs.map(a => [a.cycle_count_id, a]));
  const negativeCandidates = latestErp.rows
    .filter(r => r.erp_qty < 0)
    .sort((a, b) => a.erp_qty - b.erp_qty);

  res.json({
    store_code: storeCode,
    latest_erp_month: latestErp.erpMonth,
    negative_stock_count: negativeCandidates.length,
    sessions: sessions.map(s => {
      const a = aggMap.get(s.id) || {};
      return {
        ...s,
        sku_count: Number(a.sku_count || 0),
        variance_skus: Number(a.variance_skus || 0),
        neg_skus: Number(a.neg_skus || 0),
        net_diff_qty: Number(a.net_diff_qty || 0),
        net_diff_value: Math.round(Number(a.net_diff_value || 0)),
      };
    }),
  });
}));

cycleCountRouter.get('/api/warehouse/cycle-counts/:id', requirePerm('warehouse', 'view'), wrap(async (req, res) => {
  const session = await dbGet(`SELECT * FROM store_cycle_counts WHERE id = ?`, [req.params.id]);
  if (!session) return res.status(404).json({ error: 'Không tìm thấy phiếu kiểm kê.' });
  const items = await dbAll(
    `SELECT * FROM store_cycle_count_items WHERE cycle_count_id = ? ORDER BY erp_qty ASC, barcode ASC`,
    [session.id]
  );
  res.json({ ...session, items });
}));

cycleCountRouter.post('/api/warehouse/cycle-counts', requirePerm('warehouse', 'create'), wrap(async (req, res) => {
  const b = req.body || {};
  const storeCode = String(b.store_code || '3001').trim();
  const scope = ['negative_stock', 'custom', 'low_stock'].includes(b.scope) ? b.scope : 'negative_stock';
  const countDate = String(b.count_date || getVnIsoDate()).trim();
  const { erpMonth, map, rows } = await getLatestErpMap(storeCode);

  let seedItems = [];
  if (Array.isArray(b.items) && b.items.length > 0) {
    seedItems = b.items.map(it => {
      const bc = String(it.barcode || '').trim();
      const erp = map.get(bc);
      const erpQty = it.erp_qty !== undefined ? num(it.erp_qty) : (erp?.erp_qty ?? 0);
      const countedQty = it.counted_qty !== undefined ? num(it.counted_qty) : Math.max(0, erpQty);
      const unitCost = it.unit_cost !== undefined ? num(it.unit_cost) : (erp?.unit_cost ?? 0);
      const diffQty = countedQty - erpQty;
      return {
        barcode: bc,
        product_name: it.product_name || erp?.product_name || bc,
        erp_qty: erpQty,
        counted_qty: countedQty,
        diff_qty: diffQty,
        unit_cost: unitCost,
        diff_value_vnd: Math.round(diffQty * unitCost),
        reason: String(it.reason || (erpQty < 0 ? 'Lệch POS / Chưa nhập chuyển kho ERP' : '')).trim(),
        resolution: String(it.resolution || (erpQty < 0 ? 'Đề xuất điều chỉnh tồn âm ERP' : '')).trim(),
      };
    }).filter(x => x.barcode);
  } else if (scope === 'negative_stock') {
    seedItems = rows
      .filter(r => r.erp_qty < 0)
      .sort((a, b2) => a.erp_qty - b2.erp_qty)
      .map(r => ({
        barcode: r.barcode,
        product_name: r.product_name,
        erp_qty: r.erp_qty,
        counted_qty: 0,
        diff_qty: 0 - r.erp_qty,
        unit_cost: r.unit_cost,
        diff_value_vnd: Math.round((0 - r.erp_qty) * r.unit_cost),
        reason: 'Tồn âm ERP (bán vượt tồn hoặc chưa hạch toán chuyển kho)',
        resolution: 'Kiểm đếm thực tế & gửi ACC điều chỉnh ERP',
      }));
  } else if (scope === 'low_stock') {
    seedItems = rows
      .filter(r => r.erp_qty <= 2)
      .sort((a, b2) => a.erp_qty - b2.erp_qty)
      .slice(0, 60)
      .map(r => ({
        barcode: r.barcode,
        product_name: r.product_name,
        erp_qty: r.erp_qty,
        counted_qty: Math.max(0, r.erp_qty),
        diff_qty: Math.max(0, r.erp_qty) - r.erp_qty,
        unit_cost: r.unit_cost,
        diff_value_vnd: Math.round((Math.max(0, r.erp_qty) - r.erp_qty) * r.unit_cost),
        reason: r.erp_qty < 0 ? 'Tồn âm ERP' : '',
        resolution: r.erp_qty < 0 ? 'Kiểm đếm thực tế & điều chỉnh ERP' : '',
      }));
  }

  const docNo = await nextCycleCountDocNo(storeCode);
  const actor = req.user.full_name || req.user.email || '';
  const r = await dbRun(
    `INSERT INTO store_cycle_counts (doc_no, store_code, count_date, erp_month, scope, status, counted_by, notes)
     VALUES (?,?,?,?,?,'Draft',?,?)`,
    [docNo, storeCode, countDate, erpMonth, scope, actor, String(b.notes || '').trim()]
  );
  const ccId = Number(r.lastInsertRowid);

  if (seedItems.length > 0) {
    await dbBatch(seedItems.map(it => ({
      sql: `INSERT INTO store_cycle_count_items
            (cycle_count_id, barcode, product_name, erp_qty, counted_qty, diff_qty, unit_cost, diff_value_vnd, reason, resolution)
            VALUES (?,?,?,?,?,?,?,?,?,?)`,
      args: [ccId, it.barcode, it.product_name, it.erp_qty, it.counted_qty, it.diff_qty, it.unit_cost, it.diff_value_vnd, it.reason, it.resolution],
    })));
  }

  clearServerCache();
  await logAudit(req, 'CREATE_CYCLE_COUNT', 'CYCLE_COUNT', docNo, `Tạo phiếu kiểm kê nhanh Store ${storeCode} (${docNo}, ${seedItems.length} SKU)`);
  res.json({ ok: true, id: ccId, doc_no: docNo, sku_count: seedItems.length });
}));

cycleCountRouter.put('/api/warehouse/cycle-counts/:id', requirePerm('warehouse', 'update'), wrap(async (req, res) => {
  const session = await dbGet(`SELECT * FROM store_cycle_counts WHERE id = ?`, [req.params.id]);
  if (!session) return res.status(404).json({ error: 'Không tìm thấy phiếu kiểm kê.' });
  if (session.status === 'Finalized') {
    return res.status(423).json({ error: `Phiếu kiểm kê ${session.doc_no} đã chốt khóa, không thể chỉnh sửa.` });
  }
  const b = req.body || {};
  await dbRun(
    `UPDATE store_cycle_counts SET count_date=?, notes=?, counted_by=?, updated_at=datetime('now', '+7 hours') WHERE id=?`,
    [b.count_date || session.count_date, b.notes ?? session.notes, b.counted_by || session.counted_by || req.user.full_name, session.id]
  );

  if (Array.isArray(b.items)) {
    const { map } = await getLatestErpMap(session.store_code || '3001');
    const stmts = [{ sql: `DELETE FROM store_cycle_count_items WHERE cycle_count_id = ?`, args: [session.id] }];
    for (const it of b.items) {
      const bc = String(it.barcode || '').trim();
      if (!bc) continue;
      const erp = map.get(bc);
      const erpQty = it.erp_qty !== undefined ? num(it.erp_qty) : (erp?.erp_qty ?? 0);
      const countedQty = Math.max(0, num(it.counted_qty));
      const unitCost = it.unit_cost !== undefined ? num(it.unit_cost) : (erp?.unit_cost ?? 0);
      const diffQty = countedQty - erpQty;
      stmts.push({
        sql: `INSERT INTO store_cycle_count_items
              (cycle_count_id, barcode, product_name, erp_qty, counted_qty, diff_qty, unit_cost, diff_value_vnd, reason, resolution)
              VALUES (?,?,?,?,?,?,?,?,?,?)`,
        args: [
          session.id, bc, it.product_name || erp?.product_name || bc,
          erpQty, countedQty, diffQty, unitCost, Math.round(diffQty * unitCost),
          String(it.reason || '').trim(), String(it.resolution || '').trim(),
        ],
      });
    }
    await dbBatch(stmts);
  }

  clearServerCache();
  await logAudit(req, 'UPDATE_CYCLE_COUNT', 'CYCLE_COUNT', session.doc_no, `Cập nhật phiếu kiểm kê ${session.doc_no}`);
  res.json({ ok: true });
}));

cycleCountRouter.put('/api/warehouse/cycle-counts/:id/finalize', requirePerm('warehouse', 'update'), wrap(async (req, res) => {
  const session = await dbGet(`SELECT * FROM store_cycle_counts WHERE id = ?`, [req.params.id]);
  if (!session) return res.status(404).json({ error: 'Không tìm thấy phiếu kiểm kê.' });
  const nextStatus = req.body?.reopen ? 'Draft' : 'Finalized';
  const actor = req.user.full_name || req.user.email || '';
  await dbRun(
    `UPDATE store_cycle_counts
     SET status = ?, approved_by = ?, approved_at = ?, updated_at = datetime('now', '+7 hours')
     WHERE id = ?`,
    [nextStatus, nextStatus === 'Finalized' ? actor : '', nextStatus === 'Finalized' ? getVnDateTime() : '', session.id]
  );
  clearServerCache();
  await logAudit(
    req,
    nextStatus === 'Finalized' ? 'FINALIZE_CYCLE_COUNT' : 'REOPEN_CYCLE_COUNT',
    'CYCLE_COUNT',
    session.doc_no,
    `${nextStatus === 'Finalized' ? 'Chốt khóa' : 'Mở lại'} phiếu kiểm kê Store ${session.store_code} (${session.doc_no})`
  );
  res.json({ ok: true, status: nextStatus });
}));

cycleCountRouter.delete('/api/warehouse/cycle-counts/:id', requirePerm('warehouse', 'delete'), wrap(async (req, res) => {
  const session = await dbGet(`SELECT * FROM store_cycle_counts WHERE id = ?`, [req.params.id]);
  if (!session) return res.status(404).json({ error: 'Không tìm thấy phiếu kiểm kê.' });
  if (session.status === 'Finalized') {
    return res.status(423).json({ error: 'Phiếu kiểm kê đã chốt khóa — mở lại trước khi xóa.' });
  }
  await dbRun(`DELETE FROM store_cycle_count_items WHERE cycle_count_id = ?`, [session.id]);
  await dbRun(`DELETE FROM store_cycle_counts WHERE id = ?`, [session.id]);
  clearServerCache();
  await logAudit(req, 'DELETE_CYCLE_COUNT', 'CYCLE_COUNT', session.doc_no, `Xóa phiếu kiểm kê ${session.doc_no}`);
  res.json({ ok: true });
}));

cycleCountRouter.get('/api/warehouse/cycle-counts/:id/export', requirePerm('warehouse', 'export'), wrap(async (req, res) => {
  const session = await dbGet(`SELECT * FROM store_cycle_counts WHERE id = ?`, [req.params.id]);
  if (!session) return res.status(404).json({ error: 'Không tìm thấy phiếu kiểm kê.' });
  const items = await dbAll(
    `SELECT * FROM store_cycle_count_items WHERE cycle_count_id = ? ORDER BY diff_qty ASC, barcode ASC`,
    [session.id]
  );
  const wb = XLSX.utils.book_new();
  const rows = items.map((it, idx) => ({
    'STT': idx + 1,
    'Số Phiếu': session.doc_no,
    'Kho': session.store_code,
    'Ngày kiểm kê': session.count_date,
    'Kỳ ERP': session.erp_month,
    'Barcode': it.barcode,
    'Tên sản phẩm': it.product_name,
    'Tồn ERP': it.erp_qty,
    'Tồn Thực tế': it.counted_qty,
    'Chênh lệch (Thực - ERP)': it.diff_qty,
    'Đơn giá vốn (VND)': it.unit_cost,
    'Giá trị lệch (VND)': it.diff_value_vnd,
    'Nguyên nhân': it.reason,
    'Đề xuất xử lý ERP': it.resolution,
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'Cycle_Count_ERP_Adj');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  res.setHeader('Content-Disposition', `attachment; filename="Benom_${session.doc_no}.xlsx"`);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.send(buf);
}));
