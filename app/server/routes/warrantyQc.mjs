import { Router } from 'express';
import { dbAll, dbGet, dbRun } from '../db.mjs';
import { requireAnyPerm, requirePerm } from '../auth.mjs';
import { getServerCache, setServerCache } from '../lib/cache.mjs';
import {
  evaluateToanNhatCutoff,
  getVnDateTime,
  getVnIsoDate,
  logAudit,
  nextBm03No,
  nextBm04No,
  nextSlipNo,
  nextTicketNo,
  num,
  wrap,
} from '../lib/helpers.mjs';

export const warrantyQcRouter = Router();

warrantyQcRouter.get('/api/warranty/lookup', requireAnyPerm(['warranty', 'view'], ['orders', 'view']), wrap(async (req, res) => {
  const q = (req.query.q || '').trim();
  if (!q) return res.json([]);
  const rows = await dbAll(`
    SELECT o.invoice_no, o.customer_name, o.customer_phone, o.address,
           COALESCE(NULLIF(o.delivery_date,''), o.order_date) as handover_date,
           oi.barcode, oi.product_name, oi.warranty_months, oi.warranty_policy
    FROM orders o
    JOIN order_items oi ON oi.order_id = o.id
    WHERE o.customer_phone LIKE ? OR o.invoice_no LIKE ? OR o.customer_name LIKE ?
    ORDER BY o.order_date DESC LIMIT 30
  `, [`%${q}%`, `%${q}%`, `%${q}%`]);

  const vnToday = new Date(getVnIsoDate() + 'T00:00:00Z');
  res.json(rows.map(r => {
    let daysLeft = 0;
    let status = 'Không bảo hành';
    if (r.warranty_months > 0 && r.handover_date) {
      const start = new Date(r.handover_date + 'T00:00:00Z');
      const exp = new Date(start);
      exp.setUTCMonth(exp.getUTCMonth() + r.warranty_months);
      daysLeft = Math.ceil((exp - vnToday) / (1000 * 60 * 60 * 24));
      status = daysLeft >= 0 ? 'Còn bảo hành' : 'Hết hạn bảo hành';
    }
    return { ...r, days_left: daysLeft, warranty_status: status };
  }));
}));

warrantyQcRouter.get('/api/warranty/counts', requirePerm('warranty', 'view'), wrap(async (_req, res) => {
  const cached = getServerCache('warranty:counts');
  if (cached) return res.json(cached);
  const [w, b3, b4, qc, sup] = await Promise.all([
    dbGet('SELECT COUNT(*) as c FROM warranty_tickets'),
    dbGet('SELECT COUNT(*) as c FROM bm03_inspections'),
    dbGet('SELECT COUNT(*) as c FROM bm04_incidents'),
    dbGet(`SELECT COALESCE(SUM(defective_qty), 0) as u FROM qc_factory_returns WHERE status != 'Closed'`),
    dbGet('SELECT COALESCE(SUM(hours), 0) as h FROM support_logs'),
  ]);
  res.json(setServerCache('warranty:counts', {
    warranty: w?.c || 0,
    bm03: b3?.c || 0,
    bm04: b4?.c || 0,
    qc_units: qc?.u || 0,
    support_hours: Number((sup?.h || 0).toFixed(1)),
  }, 45000));
}));

warrantyQcRouter.get('/api/warranty', requirePerm('warranty', 'view'), wrap(async (_req, res) => {
  const cached = getServerCache('warranty:list');
  if (cached) return res.json(cached);
  res.json(setServerCache('warranty:list', await dbAll('SELECT * FROM warranty_tickets ORDER BY id DESC'), 45000));
}));

warrantyQcRouter.post('/api/warranty', requirePerm('warranty', 'create'), wrap(async (req, res) => {
  const b = req.body;
  const ticketNo = await nextTicketNo();
  const lvl = b.service_level || 'C1';
  const resolveHrs = lvl === 'C3' ? 240 : 48;

  const r = await dbRun(`
    INSERT INTO warranty_tickets (
      ticket_no, invoice_no, handover_no, customer_name, customer_phone, address,
      barcode, product_name, channel, issue_desc, service_level, is_in_warranty,
      fee_service, fee_parts, fee_ship, ktv_assigned, status,
      sla_respond_at, sla_assess_at, sla_resolve_at
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
  `, [
    ticketNo, b.invoice_no || '', b.handover_no || '', b.customer_name || '', b.customer_phone || '',
    b.address || '', b.barcode || '', b.product_name || '', b.channel || 'Zalo OA',
    b.issue_desc || '', lvl, b.is_in_warranty ? 1 : 0,
    b.is_in_warranty ? 0 : (num(b.fee_service) || 100000), num(b.fee_parts), num(b.fee_ship),
    b.ktv_assigned || 'Trần Anh Tuyến', 'New',
    getVnDateTime(2), getVnDateTime(24), getVnDateTime(resolveHrs)
  ]);
  res.json({ id: r.lastInsertRowid, ticket_no: ticketNo });
}));

warrantyQcRouter.put('/api/warranty/:id', requirePerm('warranty', 'update'), wrap(async (req, res) => {
  const b = req.body;
  const existing = await dbGet('SELECT * FROM warranty_tickets WHERE id = ?', [req.params.id]);
  if (!existing) return res.status(404).json({ error: 'Không tìm thấy Ticket bảo hành' });

  const nowVn = getVnDateTime();
  const nextStatus = b.status || existing.status;
  const respondedAt = existing.responded_at || (nextStatus !== 'New' ? nowVn : '');
  const resolvedAt = existing.resolved_at || (['Resolved', 'Closed'].includes(nextStatus) ? nowVn : '');

  await dbRun(
    `UPDATE warranty_tickets SET status=?, service_level=?, ktv_assigned=?, resolution_note=?, bm03_no=?, bm04_no=?, responded_at=?, resolved_at=? WHERE id=?`,
    [nextStatus, b.service_level || existing.service_level, b.ktv_assigned ?? existing.ktv_assigned, b.resolution_note ?? existing.resolution_note, b.bm03_no ?? existing.bm03_no, b.bm04_no ?? existing.bm04_no, respondedAt, resolvedAt, req.params.id]
  );
  res.json({ ok: true, responded_at: respondedAt, resolved_at: resolvedAt });
}));

warrantyQcRouter.get('/api/qc-returns', requirePerm('warranty', 'view'), wrap(async (_req, res) => {
  const cached = getServerCache('qc:list');
  if (cached) return res.json(cached);
  res.json(setServerCache('qc:list', await dbAll('SELECT * FROM qc_factory_returns ORDER BY id DESC'), 45000));
}));

warrantyQcRouter.post('/api/qc-returns', requirePerm('warranty', 'create'), wrap(async (req, res) => {
  const b = req.body;
  if (!b.supplier_name || !b.product_name) {
    return res.status(400).json({ error: 'Vui lòng nhập Nhà cung cấp và Tên sản phẩm.' });
  }
  const defQty = num(b.defective_qty);
  const soldQty = num(b.sold_qty);
  const stockQty = num(b.stock_qty);
  const denom = soldQty + stockQty + defQty;
  const calcRate = num(b.defect_rate) || (denom > 0 ? Number(((defQty / denom) * 100).toFixed(1)) : 0);
  const r = await dbRun(`
    INSERT INTO qc_factory_returns (supplier_name, barcode, product_name, defect_category, issue, defective_qty, sold_qty, stock_qty, defect_rate, action, est_out, est_in, ref_xk_no, status)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
  `, [
    b.supplier_name, b.barcode || '', b.product_name, b.defect_category || 'Khác', b.issue || '', defQty,
    soldQty, stockQty, calcRate, b.action || 'Back to factory',
    b.est_out || 'TBU', b.est_in || 'TBU', b.ref_xk_no || '', b.status || 'Open'
  ]);
  await logAudit(req, 'CREATE_QC_RETURN', 'QC_RETURN', r.lastInsertRowid, `Ghi nhận QC lỗi: ${b.supplier_name} — ${b.product_name} (SL: ${defQty}, nhóm: ${b.defect_category || 'Khác'})`);
  res.json({ id: r.lastInsertRowid, defect_rate: calcRate, ok: true });
}));

warrantyQcRouter.put('/api/qc-returns/:id', requirePerm('warranty', 'update'), wrap(async (req, res) => {
  const b = req.body;
  const existing = await dbGet('SELECT * FROM qc_factory_returns WHERE id = ?', [req.params.id]);
  if (!existing) return res.status(404).json({ error: 'Không tìm thấy dòng QC' });
  await dbRun(
    `UPDATE qc_factory_returns SET status=?, defect_category=?, issue=?, est_out=?, est_in=?, ref_xk_no=?, ref_nk_no=? WHERE id=?`,
    [
      b.status ?? existing.status,
      b.defect_category ?? existing.defect_category ?? 'Khác',
      b.issue ?? existing.issue,
      b.est_out ?? existing.est_out,
      b.est_in ?? existing.est_in,
      b.ref_xk_no ?? existing.ref_xk_no,
      b.ref_nk_no ?? existing.ref_nk_no,
      req.params.id
    ]
  );
  await logAudit(req, 'UPDATE_QC_RETURN', 'QC_RETURN', req.params.id, `Cập nhật QC ${existing.product_name}: ${existing.status} → ${b.status ?? existing.status}`);
  res.json({ ok: true });
}));

warrantyQcRouter.post('/api/qc-returns/:id/generate-slip', requireAnyPerm(['warranty', 'create'], ['warehouse', 'create']), wrap(async (req, res) => {
  const q = await dbGet('SELECT * FROM qc_factory_returns WHERE id = ?', [req.params.id]);
  if (!q) return res.status(404).json({ error: 'Không tìm thấy bản ghi QC trả xưởng' });
  const slipType = req.body?.slip_type === 'NK' ? 'NK' : 'XK';
  const slipNo = await nextSlipNo(slipType);
  const today = getVnIsoDate();
  const expDate = req.body?.expected_date || getVnIsoDate(1);
  const expTime = req.body?.expected_time || '09:00';
  const warning = evaluateToanNhatCutoff(expDate, expTime);
  const purpose = slipType === 'XK' ? `Trả NCC / QC (${q.supplier_name})` : `Nhập lại hàng QC từ xưởng (${q.supplier_name})`;
  const notes = `[QC #${q.id}] ${q.defect_category || ''} — ${q.issue || ''}`.trim();

  const r = await dbRun(`
    INSERT INTO warehouse_slips (slip_no, slip_type, slip_date, expected_date, expected_time, created_by, partner_name, carrier, warehouse_code, purpose, status, cutoff_warning, notes)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
  `, [slipNo, slipType, today, expDate, expTime, req.user.full_name, q.supplier_name, 'Xe xưởng NCC', '9005', purpose, 'Sent', warning, notes]);
  const sid = r.lastInsertRowid;
  await dbRun(
    `INSERT INTO warehouse_slip_items (slip_id, barcode, product_name, unit, qty, note) VALUES (?,?,?,?,?,?)`,
    [sid, q.barcode || '', q.product_name, 'Cái', Math.max(1, num(q.defective_qty)), q.issue || '']
  );

  if (slipType === 'XK') {
    await dbRun(`UPDATE qc_factory_returns SET ref_xk_no=?, status=CASE WHEN status='Open' THEN 'Sent to Factory' ELSE status END WHERE id=?`, [slipNo, q.id]);
  } else {
    await dbRun(`UPDATE qc_factory_returns SET ref_nk_no=?, status=CASE WHEN status IN ('Open','Sent to Factory') THEN 'Returned' ELSE status END WHERE id=?`, [slipNo, q.id]);
  }
  await logAudit(req, 'QC_GENERATE_SLIP', 'QC_RETURN', q.id, `Tạo phiếu ${slipNo} cho lô QC ${q.product_name} (${q.supplier_name}, SL: ${q.defective_qty})`);
  res.json({ ok: true, slip_id: sid, slip_no: slipNo, slip_type: slipType, cutoff_warning: warning });
}));

warrantyQcRouter.get('/api/bm03', requirePerm('warranty', 'view'), wrap(async (_req, res) => {
  const cached = getServerCache('bm03:list');
  if (cached) return res.json(cached);
  const rows = await dbAll(`
    SELECT id, doc_no, doc_date, ticket_id, ticket_no, invoice_no, handover_no, location,
           tech_name, wh_rep, customer_name, customer_phone, barcode, product_name, qty,
           receive_date, packaging_state, damage_types_json, damage_other, root_cause,
           customer_resolution, replacement_code, appointment_date, refund_amount,
           warehouse_disposition, inv_adj_code, status, created_at,
           CASE WHEN signature_data != '' THEN 1 ELSE 0 END as has_signature,
           CASE WHEN photos_json != '' AND photos_json != '[]' THEN 1 ELSE 0 END as has_photos
    FROM bm03_inspections ORDER BY id DESC LIMIT 100
  `);
  res.json(setServerCache('bm03:list', rows, 45000));
}));

warrantyQcRouter.get('/api/bm03/:id', requirePerm('warranty', 'view'), wrap(async (req, res) => {
  const row = await dbGet('SELECT * FROM bm03_inspections WHERE id = ?', [req.params.id]);
  if (!row) return res.status(404).json({ error: 'Không tìm thấy biên bản BM-03' });
  res.json(row);
}));

warrantyQcRouter.post('/api/bm03', requirePerm('warranty', 'update'), wrap(async (req, res) => {
  const b = req.body;
  const docNo = await nextBm03No();
  const r = await dbRun(`
    INSERT INTO bm03_inspections (
      doc_no, doc_date, ticket_id, ticket_no, invoice_no, handover_no, location,
      tech_name, wh_rep, customer_name, customer_phone, barcode, product_name, qty,
      receive_date, packaging_state, damage_types_json, damage_other, root_cause,
      customer_resolution, replacement_code, appointment_date, refund_amount,
      warehouse_disposition, inv_adj_code, photos_json, signature_data, status
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
  `, [
    docNo, b.doc_date || getVnIsoDate(), b.ticket_id || null, b.ticket_no || '', b.invoice_no || '', b.handover_no || '',
    b.location || 'Nhà khách hàng', b.tech_name || req.user.full_name, b.wh_rep || '',
    b.customer_name || '', b.customer_phone || '', b.barcode || '', b.product_name || '', num(b.qty) || 1,
    b.receive_date || '', b.packaging_state || 'Bao bì gốc',
    JSON.stringify(Array.isArray(b.damage_types) ? b.damage_types : []),
    b.damage_other || '', b.root_cause || 'Lỗi NSX/NCC',
    b.customer_resolution || 'Đổi mới 1-1', b.replacement_code || '', b.appointment_date || '', num(b.refund_amount),
    b.warehouse_disposition || 'Nhập DC 9005 claim NCC', b.inv_adj_code || '',
    b.photos_json || '[]', b.signature_data || '', b.status || 'Open'
  ]);
  if (b.ticket_id) {
    await dbRun('UPDATE warranty_tickets SET bm03_no = ? WHERE id = ?', [docNo, b.ticket_id]);
  } else if (b.ticket_no) {
    await dbRun('UPDATE warranty_tickets SET bm03_no = ? WHERE ticket_no = ?', [docNo, b.ticket_no]);
  }
  await logAudit(req, 'CREATE_BM03', 'BM03', docNo, `Lập BM-03 ${docNo} cho ${b.product_name} (${b.customer_name}) — ${b.customer_resolution}`);
  res.json({ id: r.lastInsertRowid, doc_no: docNo, ok: true });
}));

warrantyQcRouter.put('/api/bm03/:id', requirePerm('warranty', 'update'), wrap(async (req, res) => {
  const b = req.body;
  const ex = await dbGet('SELECT * FROM bm03_inspections WHERE id = ?', [req.params.id]);
  if (!ex) return res.status(404).json({ error: 'Không tìm thấy biên bản BM-03' });
  await dbRun(`
    UPDATE bm03_inspections SET
      doc_date=?, location=?, tech_name=?, wh_rep=?, customer_name=?, customer_phone=?,
      barcode=?, product_name=?, qty=?, receive_date=?, packaging_state=?,
      damage_types_json=?, damage_other=?, root_cause=?, customer_resolution=?,
      replacement_code=?, appointment_date=?, refund_amount=?, warehouse_disposition=?,
      inv_adj_code=?, photos_json=?, signature_data=?, status=?
    WHERE id=?
  `, [
    b.doc_date ?? ex.doc_date, b.location ?? ex.location, b.tech_name ?? ex.tech_name, b.wh_rep ?? ex.wh_rep,
    b.customer_name ?? ex.customer_name, b.customer_phone ?? ex.customer_phone,
    b.barcode ?? ex.barcode, b.product_name ?? ex.product_name, b.qty !== undefined ? num(b.qty) : ex.qty,
    b.receive_date ?? ex.receive_date, b.packaging_state ?? ex.packaging_state,
    Array.isArray(b.damage_types) ? JSON.stringify(b.damage_types) : (b.damage_types_json ?? ex.damage_types_json),
    b.damage_other ?? ex.damage_other, b.root_cause ?? ex.root_cause,
    b.customer_resolution ?? ex.customer_resolution, b.replacement_code ?? ex.replacement_code,
    b.appointment_date ?? ex.appointment_date, b.refund_amount !== undefined ? num(b.refund_amount) : ex.refund_amount,
    b.warehouse_disposition ?? ex.warehouse_disposition, b.inv_adj_code ?? ex.inv_adj_code,
    b.photos_json ?? ex.photos_json, b.signature_data ?? ex.signature_data, b.status ?? ex.status,
    req.params.id
  ]);
  await logAudit(req, 'UPDATE_BM03', 'BM03', ex.doc_no, `Cập nhật BM-03 ${ex.doc_no}: status=${b.status ?? ex.status}, kho=${b.warehouse_disposition ?? ex.warehouse_disposition}`);
  res.json({ ok: true });
}));

warrantyQcRouter.get('/api/bm04', requirePerm('warranty', 'view'), wrap(async (_req, res) => {
  const cached = getServerCache('bm04:list');
  if (cached) return res.json(cached);
  const rows = await dbAll(`
    SELECT id, doc_no, doc_date, location, ticket_id, ticket_no, invoice_no, carrier, awb_no, route,
           vehicle_plate, driver_name, driver_phone, driver_cccd, packaging_checks_json,
           evidence_checks_json, cause_assessment, items_json, goods_disposition,
           claim_amount, claim_deadline_at, claim_status, notes, created_at,
           CASE WHEN driver_signature_data != '' THEN 1 ELSE 0 END as has_signature,
           CASE WHEN photos_json != '' AND photos_json != '[]' THEN 1 ELSE 0 END as has_photos
    FROM bm04_incidents ORDER BY id DESC LIMIT 100
  `);
  res.json(setServerCache('bm04:list', rows, 45000));
}));

warrantyQcRouter.get('/api/bm04/:id', requirePerm('warranty', 'view'), wrap(async (req, res) => {
  const row = await dbGet('SELECT * FROM bm04_incidents WHERE id = ?', [req.params.id]);
  if (!row) return res.status(404).json({ error: 'Không tìm thấy biên bản BM-04' });
  res.json(row);
}));

warrantyQcRouter.post('/api/bm04', requirePerm('warranty', 'update'), wrap(async (req, res) => {
  const b = req.body;
  const docNo = await nextBm04No();
  const claimDeadline = getVnDateTime(48);
  const r = await dbRun(`
    INSERT INTO bm04_incidents (
      doc_no, doc_date, location, ticket_id, ticket_no, invoice_no, carrier, awb_no, route,
      vehicle_plate, driver_name, driver_phone, driver_cccd, packaging_checks_json,
      evidence_checks_json, cause_assessment, items_json, goods_disposition,
      claim_amount, claim_deadline_at, claim_status, photos_json, driver_signature_data, notes
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
  `, [
    docNo, b.doc_date || getVnIsoDate(), b.location || 'Kho DC 9005',
    b.ticket_id || null, b.ticket_no || '', b.invoice_no || '',
    b.carrier || 'Ahamove', b.awb_no || '', b.route || '',
    b.vehicle_plate || '', b.driver_name || '', b.driver_phone || '', b.driver_cccd || '',
    JSON.stringify(Array.isArray(b.packaging_checks) ? b.packaging_checks : []),
    JSON.stringify(Array.isArray(b.evidence_checks) ? b.evidence_checks : []),
    b.cause_assessment || 'Chằng buộc sai quy cách/va đập',
    JSON.stringify(Array.isArray(b.items) ? b.items : []),
    b.goods_disposition || 'Tạm giữ tại DC 9005 cách ly',
    num(b.claim_amount), claimDeadline, b.claim_status || 'Open',
    b.photos_json || '[]', b.driver_signature_data || '', b.notes || ''
  ]);
  if (b.ticket_id) {
    await dbRun('UPDATE warranty_tickets SET bm04_no = ? WHERE id = ?', [docNo, b.ticket_id]);
  } else if (b.ticket_no) {
    await dbRun('UPDATE warranty_tickets SET bm04_no = ? WHERE ticket_no = ?', [docNo, b.ticket_no]);
  }
  await logAudit(req, 'CREATE_BM04', 'BM04', docNo, `Lập BM-04 ${docNo} claim 3PL ${b.carrier || ''} — ĐH ${b.invoice_no || '—'} (${num(b.claim_amount).toLocaleString('vi-VN')}đ)`);
  res.json({ id: r.lastInsertRowid, doc_no: docNo, claim_deadline_at: claimDeadline, ok: true });
}));

warrantyQcRouter.put('/api/bm04/:id', requirePerm('warranty', 'update'), wrap(async (req, res) => {
  const b = req.body;
  const ex = await dbGet('SELECT * FROM bm04_incidents WHERE id = ?', [req.params.id]);
  if (!ex) return res.status(404).json({ error: 'Không tìm thấy biên bản BM-04' });
  await dbRun(`
    UPDATE bm04_incidents SET
      doc_date=?, location=?, invoice_no=?, carrier=?, awb_no=?, route=?,
      vehicle_plate=?, driver_name=?, driver_phone=?, driver_cccd=?,
      packaging_checks_json=?, evidence_checks_json=?, cause_assessment=?,
      items_json=?, goods_disposition=?, claim_amount=?, claim_status=?,
      photos_json=?, driver_signature_data=?, notes=?
    WHERE id=?
  `, [
    b.doc_date ?? ex.doc_date, b.location ?? ex.location, b.invoice_no ?? ex.invoice_no,
    b.carrier ?? ex.carrier, b.awb_no ?? ex.awb_no, b.route ?? ex.route,
    b.vehicle_plate ?? ex.vehicle_plate, b.driver_name ?? ex.driver_name,
    b.driver_phone ?? ex.driver_phone, b.driver_cccd ?? ex.driver_cccd,
    Array.isArray(b.packaging_checks) ? JSON.stringify(b.packaging_checks) : (b.packaging_checks_json ?? ex.packaging_checks_json),
    Array.isArray(b.evidence_checks) ? JSON.stringify(b.evidence_checks) : (b.evidence_checks_json ?? ex.evidence_checks_json),
    b.cause_assessment ?? ex.cause_assessment,
    Array.isArray(b.items) ? JSON.stringify(b.items) : (b.items_json ?? ex.items_json),
    b.goods_disposition ?? ex.goods_disposition,
    b.claim_amount !== undefined ? num(b.claim_amount) : ex.claim_amount,
    b.claim_status ?? ex.claim_status,
    b.photos_json ?? ex.photos_json,
    b.driver_signature_data ?? ex.driver_signature_data,
    b.notes ?? ex.notes,
    req.params.id
  ]);
  await logAudit(req, 'UPDATE_BM04', 'BM04', ex.doc_no, `Cập nhật BM-04 ${ex.doc_no}: claim=${b.claim_status ?? ex.claim_status}, giá trị=${(b.claim_amount !== undefined ? num(b.claim_amount) : ex.claim_amount).toLocaleString('vi-VN')}đ`);
  res.json({ ok: true });
}));

warrantyQcRouter.get('/api/support-logs', requirePerm('warranty', 'view'), wrap(async (_req, res) => {
  const cached = getServerCache('support:list');
  if (cached) return res.json(cached);
  res.json(setServerCache('support:list', await dbAll('SELECT * FROM support_logs ORDER BY log_date DESC, id DESC'), 45000));
}));

warrantyQcRouter.post('/api/support-logs', requirePerm('warranty', 'update'), wrap(async (req, res) => {
  const b = req.body;
  const r = await dbRun(
    `INSERT INTO support_logs (log_date, staff_name, category, location, hours, notes) VALUES (?,?,?,?,?,?)`,
    [b.log_date || getVnIsoDate(), b.staff_name || req.user.full_name, b.category, b.location || '', num(b.hours), b.notes || '']
  );
  res.json({ id: r.lastInsertRowid, ok: true });
}));
