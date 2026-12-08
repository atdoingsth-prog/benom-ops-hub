import { Router } from 'express';
import * as XLSX from 'xlsx';
import { dbAll, dbBatch, dbGet, dbRun } from '../db.mjs';
import { requireAnyPerm, requirePerm } from '../auth.mjs';
import { getServerCache, setServerCache } from '../lib/cache.mjs';
import {
  clearServerCache,
  getVnDateTime,
  getVnIsoDate,
  logAudit,
  nextPoNo,
  nextSlipNo,
  parseFullCsvText,
  sanitizeSupplierPayload,
  SUPPLIER_EXT_FIELDS,
  upload,
  upsertSupplier,
  wrap,
} from '../lib/helpers.mjs';

export const merchandiseRouter = Router();

function computePoTotals(rawItems, rawVatRate, rawPayMode, rawDepPct) {
  const items = (Array.isArray(rawItems) ? rawItems : []).map(it => {
    const qty = Math.max(1, Number(it.qty) || 1);
    const unitPrice = Math.max(0, Number(it.unit_price) || 0);
    const lineTotal = Math.round(qty * unitPrice);
    return {
      product_code: String(it.product_code || '').trim(),
      barcode: String(it.barcode || '').trim(),
      product_name: String(it.product_name || '').trim(),
      image_url: String(it.image_url || '').trim(),
      unit: String(it.unit || 'Cái').trim() || 'Cái',
      qty,
      received_qty: Math.max(0, Number(it.received_qty) || 0),
      unit_price: unitPrice,
      line_total: lineTotal,
      remark: String(it.remark || '').trim(),
    };
  });
  const subtotal = items.reduce((s, it) => s + it.line_total, 0);
  const vatRate = Math.max(0, Number(rawVatRate ?? 8) || 0);
  const vatAmount = Math.round((subtotal * vatRate) / 100);
  const totalAfterVat = subtotal + vatAmount;
  const paymentMode = String(rawPayMode || '50_50').trim();
  const depPct = paymentMode === '50_50'
    ? Math.max(0, Math.min(100, Number(rawDepPct ?? 50) || 50))
    : paymentMode === 'CUSTOM'
      ? Math.max(0, Math.min(100, Number(rawDepPct) || 0))
      : 0;
  const depositAmount = depPct > 0 ? Math.round((totalAfterVat * depPct) / 100) : 0;
  const balanceAmount = totalAfterVat - depositAmount;
  return { items, subtotal, vatRate, vatAmount, totalAfterVat, paymentMode, depPct, depositAmount, balanceAmount };
}

async function fetchPoWithItems(id) {
  const po = await dbGet(`SELECT * FROM purchase_orders WHERE id = ?`, [id]);
  if (!po) return null;
  const items = await dbAll(`SELECT * FROM purchase_order_items WHERE po_id = ? ORDER BY id ASC`, [id]);
  return { ...po, items };
}

// Static /next-no MUST stay before /:id (CS-005)
merchandiseRouter.get('/api/purchase-orders/next-no', requirePerm('merchandise', 'view'), wrap(async (_req, res) => {
  res.json({ po_no: await nextPoNo() });
}));

merchandiseRouter.get('/api/purchase-orders', requirePerm('merchandise', 'view'), wrap(async (req, res) => {
  const status = String(req.query.status || '').trim();
  const category = String(req.query.po_category || '').trim();
  const supplier = String(req.query.supplier || '').trim();
  const q = String(req.query.q || '').trim();
  const limit = Math.max(1, Math.min(200, Number(req.query.limit) || 40));
  const offset = Math.max(0, Number(req.query.offset) || 0);
  const cacheKey = `po:${status}:${category}:${supplier}:${q}:${limit}:${offset}`;
  const cached = getServerCache(cacheKey);
  if (cached) {
    res.setHeader('X-Total-Count', String(cached.total));
    return res.json(cached);
  }

  let where = ` WHERE 1=1`;
  const params = [];
  if (status) { where += ` AND status = ?`; params.push(status); }
  if (category) { where += ` AND po_category = ?`; params.push(category); }
  if (supplier && supplier !== 'ALL') { where += ` AND supplier_name = ?`; params.push(supplier); }
  if (q) {
    where += ` AND (po_no LIKE ? OR supplier_name LIKE ? OR vendor_legal_name LIKE ? OR contract_no LIKE ?)`;
    params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
  }

  const [countRow, pos, summaryRow] = await Promise.all([
    dbGet(`SELECT COUNT(*) as c FROM purchase_orders ${where}`, params),
    dbAll(`SELECT * FROM purchase_orders ${where} ORDER BY po_date DESC, id DESC LIMIT ? OFFSET ?`, [...params, limit, offset]),
    dbGet(`
      SELECT COUNT(*) as total_pos,
             SUM(CASE WHEN status NOT IN ('Completed','Cancelled') THEN 1 ELSE 0 END) as active_pos,
             SUM(CASE WHEN COALESCE(final_inspection_date,'') != '' AND status IN ('Confirmed','Inspecting') THEN 1 ELSE 0 END) as inspecting_pos,
             COALESCE(SUM(CASE WHEN status != 'Cancelled' THEN total_after_vat ELSE 0 END), 0) as total_value_vnd
      FROM purchase_orders
    `),
  ]);

  if (pos.length > 0) {
    const ids = pos.map(p => p.id);
    const ph = ids.map(() => '?').join(',');
    const allItems = await dbAll(`SELECT * FROM purchase_order_items WHERE po_id IN (${ph}) ORDER BY id ASC`, ids);
    const byPo = new Map();
    for (const it of allItems) {
      if (!byPo.has(it.po_id)) byPo.set(it.po_id, []);
      byPo.get(it.po_id).push(it);
    }
    for (const p of pos) p.items = byPo.get(p.id) || [];
  }

  const total = Number(countRow?.c || pos.length);
  res.setHeader('X-Total-Count', String(total));
  const payload = {
    summary: summaryRow || { total_pos: 0, active_pos: 0, inspecting_pos: 0, total_value_vnd: 0 },
    items: pos,
    total,
  };
  res.json(setServerCache(cacheKey, payload, 45000));
}));

merchandiseRouter.get('/api/purchase-orders/:id', requirePerm('merchandise', 'view'), wrap(async (req, res) => {
  const po = await fetchPoWithItems(Number(req.params.id));
  if (!po) return res.status(404).json({ error: 'Không tìm thấy Đơn Đặt Hàng (PO).' });
  res.json(po);
}));

merchandiseRouter.post('/api/purchase-orders', requirePerm('merchandise', 'create'), wrap(async (req, res) => {
  const b = req.body || {};
  const supplierName = String(b.supplier_name || '').trim();
  if (!supplierName) return res.status(400).json({ error: 'Vui lòng nhập Tên Nhà Cung Cấp.' });
  const calc = computePoTotals(b.items, b.vat_rate, b.payment_mode, b.deposit_pct);
  if (calc.items.length === 0) return res.status(400).json({ error: 'Đơn PO phải có ít nhất 1 dòng sản phẩm.' });

  const poNo = String(b.po_no || '').trim() || (await nextPoNo());
  const poDate = String(b.po_date || getVnIsoDate()).trim();
  const createdBy = req.user?.full_name || req.user?.email || 'Admin';
  const nowStr = getVnDateTime();

  const ins = await dbRun(
    `INSERT INTO purchase_orders (
      po_no, revision_no, po_date, po_category, contract_no,
      supplier_code, supplier_name, vendor_legal_name, vendor_tax_code,
      vendor_address, vendor_bank_account, vendor_bank_name, vendor_contact,
      ship_to_warehouse, ship_to_address, delivery_schedule, final_inspection_date,
      vat_rate, subtotal, vat_amount, total_after_vat,
      payment_mode, deposit_pct, deposit_amount, balance_amount, payment_terms_note,
      status, notes, created_by, created_at, updated_at
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      poNo, 1, poDate, String(b.po_category || 'FACTORY').trim(), String(b.contract_no || '').trim(),
      String(b.supplier_code || '').trim(), supplierName,
      String(b.vendor_legal_name || supplierName).trim(), String(b.vendor_tax_code || '').trim(),
      String(b.vendor_address || '').trim(), String(b.vendor_bank_account || '').trim(),
      String(b.vendor_bank_name || '').trim(), String(b.vendor_contact || '').trim(),
      String(b.ship_to_warehouse || '3001').trim(), String(b.ship_to_address || '').trim(),
      String(b.delivery_schedule || '').trim(), String(b.final_inspection_date || '').trim(),
      calc.vatRate, calc.subtotal, calc.vatAmount, calc.totalAfterVat,
      calc.paymentMode, calc.depPct, calc.depositAmount, calc.balanceAmount, String(b.payment_terms_note || '').trim(),
      String(b.status || 'Draft').trim(), String(b.notes || '').trim(), createdBy, nowStr, nowStr,
    ]
  );
  const poId = Number(ins.lastInsertRowid);
  await dbBatch(
    calc.items.map(it => ({
      sql: `INSERT INTO purchase_order_items (po_id, product_code, barcode, product_name, image_url, unit, qty, received_qty, unit_price, line_total, remark)
            VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      args: [poId, it.product_code, it.barcode, it.product_name, it.image_url, it.unit, it.qty, it.received_qty, it.unit_price, it.line_total, it.remark],
    }))
  );
  clearServerCache();
  await logAudit(req, 'CREATE_PO', 'PO', poNo, `Tạo Đơn Đặt Hàng ${poNo} (${supplierName}) — ${calc.totalAfterVat.toLocaleString('vi-VN')} đ`, null, { po_no: poNo, total_after_vat: calc.totalAfterVat });
  res.json({ ok: true, po: await fetchPoWithItems(poId) });
}));

merchandiseRouter.put('/api/purchase-orders/:id', requirePerm('merchandise', 'update'), wrap(async (req, res) => {
  const poId = Number(req.params.id);
  const existing = await fetchPoWithItems(poId);
  if (!existing) return res.status(404).json({ error: 'Không tìm thấy Đơn Đặt Hàng (PO).' });

  const b = req.body || {};
  const supplierName = String(b.supplier_name || existing.supplier_name).trim();
  const calc = computePoTotals(b.items, b.vat_rate ?? existing.vat_rate, b.payment_mode ?? existing.payment_mode, b.deposit_pct ?? existing.deposit_pct);
  if (calc.items.length === 0) return res.status(400).json({ error: 'Đơn PO phải có ít nhất 1 dòng sản phẩm.' });

  const nextRev = b.bump_revision ? (Number(existing.revision_no) || 1) + 1 : (Number(existing.revision_no) || 1);
  const nowStr = getVnDateTime();

  await dbRun(
    `UPDATE purchase_orders SET
      po_no=?, revision_no=?, po_date=?, po_category=?, contract_no=?,
      supplier_code=?, supplier_name=?, vendor_legal_name=?, vendor_tax_code=?,
      vendor_address=?, vendor_bank_account=?, vendor_bank_name=?, vendor_contact=?,
      ship_to_warehouse=?, ship_to_address=?, delivery_schedule=?, final_inspection_date=?,
      vat_rate=?, subtotal=?, vat_amount=?, total_after_vat=?,
      payment_mode=?, deposit_pct=?, deposit_amount=?, balance_amount=?, payment_terms_note=?,
      status=?, notes=?, updated_at=?
     WHERE id=?`,
    [
      String(b.po_no || existing.po_no).trim(), nextRev,
      String(b.po_date ?? existing.po_date).trim(), String(b.po_category ?? existing.po_category).trim(),
      String(b.contract_no ?? existing.contract_no).trim(), String(b.supplier_code ?? existing.supplier_code).trim(),
      supplierName, String(b.vendor_legal_name ?? existing.vendor_legal_name).trim(),
      String(b.vendor_tax_code ?? existing.vendor_tax_code).trim(), String(b.vendor_address ?? existing.vendor_address).trim(),
      String(b.vendor_bank_account ?? existing.vendor_bank_account).trim(), String(b.vendor_bank_name ?? existing.vendor_bank_name).trim(),
      String(b.vendor_contact ?? existing.vendor_contact).trim(), String(b.ship_to_warehouse ?? existing.ship_to_warehouse).trim(),
      String(b.ship_to_address ?? existing.ship_to_address).trim(), String(b.delivery_schedule ?? existing.delivery_schedule).trim(),
      String(b.final_inspection_date ?? existing.final_inspection_date).trim(),
      calc.vatRate, calc.subtotal, calc.vatAmount, calc.totalAfterVat,
      calc.paymentMode, calc.depPct, calc.depositAmount, calc.balanceAmount,
      String(b.payment_terms_note ?? existing.payment_terms_note).trim(),
      String(b.status ?? existing.status).trim(), String(b.notes ?? existing.notes).trim(),
      nowStr, poId,
    ]
  );
  await dbBatch([
    { sql: `DELETE FROM purchase_order_items WHERE po_id = ?`, args: [poId] },
    ...calc.items.map(it => ({
      sql: `INSERT INTO purchase_order_items (po_id, product_code, barcode, product_name, image_url, unit, qty, received_qty, unit_price, line_total, remark)
            VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      args: [poId, it.product_code, it.barcode, it.product_name, it.image_url, it.unit, it.qty, it.received_qty, it.unit_price, it.line_total, it.remark],
    })),
  ]);
  clearServerCache();
  await logAudit(req, 'UPDATE_PO', 'PO', existing.po_no, `Cập nhật ${existing.po_no} (Rev v${nextRev})`, { revision_no: existing.revision_no, total_after_vat: existing.total_after_vat }, { revision_no: nextRev, total_after_vat: calc.totalAfterVat });
  res.json({ ok: true, po: await fetchPoWithItems(poId) });
}));

merchandiseRouter.put('/api/purchase-orders/:id/status', requirePerm('merchandise', 'update'), wrap(async (req, res) => {
  const poId = Number(req.params.id);
  const existing = await dbGet(`SELECT * FROM purchase_orders WHERE id = ?`, [poId]);
  if (!existing) return res.status(404).json({ error: 'Không tìm thấy Đơn Đặt Hàng (PO).' });

  const b = req.body || {};
  const nextStatus = b.status !== undefined ? String(b.status).trim() : existing.status;
  const depPaid = b.deposit_paid !== undefined ? (b.deposit_paid ? 1 : 0) : existing.deposit_paid;
  const depDate = b.deposit_paid_date !== undefined ? String(b.deposit_paid_date || '') : (depPaid && !existing.deposit_paid_date ? getVnIsoDate() : existing.deposit_paid_date);
  const balPaid = b.balance_paid !== undefined ? (b.balance_paid ? 1 : 0) : existing.balance_paid;
  const balDate = b.balance_paid_date !== undefined ? String(b.balance_paid_date || '') : (balPaid && !existing.balance_paid_date ? getVnIsoDate() : existing.balance_paid_date);

  await dbRun(
    `UPDATE purchase_orders SET
      status=?, final_inspection_date=?, delivery_schedule=?,
      deposit_paid=?, deposit_paid_date=?, balance_paid=?, balance_paid_date=?, updated_at=?
     WHERE id=?`,
    [
      nextStatus,
      b.final_inspection_date !== undefined ? String(b.final_inspection_date || '') : existing.final_inspection_date,
      b.delivery_schedule !== undefined ? String(b.delivery_schedule || '') : existing.delivery_schedule,
      depPaid, depDate, balPaid, balDate, getVnDateTime(), poId,
    ]
  );

  if (Array.isArray(b.items) && b.items.length > 0) {
    await dbBatch(
      b.items
        .filter(it => it && it.id)
        .map(it => ({
          sql: `UPDATE purchase_order_items SET received_qty = ? WHERE id = ? AND po_id = ?`,
          args: [Math.max(0, Number(it.received_qty) || 0), Number(it.id), poId],
        }))
    );
  }
  clearServerCache();
  await logAudit(req, 'UPDATE_PO_STATUS', 'PO', existing.po_no, `Cập nhật trạng thái ${existing.po_no}: ${nextStatus}`, { status: existing.status }, { status: nextStatus, deposit_paid: depPaid, balance_paid: balPaid });
  res.json({ ok: true, po: await fetchPoWithItems(poId) });
}));

merchandiseRouter.post('/api/purchase-orders/:id/create-nk-slip', requireAnyPerm(['merchandise', 'update'], ['warehouse', 'create']), wrap(async (req, res) => {
  const poId = Number(req.params.id);
  const po = await fetchPoWithItems(poId);
  if (!po) return res.status(404).json({ error: 'Không tìm thấy Đơn Đặt Hàng (PO).' });
  if (po.ref_nk_slip_no) {
    const existSlip = await dbGet(`SELECT id, slip_no FROM warehouse_slips WHERE slip_no = ?`, [po.ref_nk_slip_no]);
    if (existSlip) return res.json({ ok: true, existed: true, slip_id: existSlip.id, slip_no: existSlip.slip_no });
  }

  const slipNo = await nextSlipNo('NK');
  const todayIso = getVnIsoDate();
  const whCode = po.ship_to_warehouse === '9005' ? '9005' : (po.ship_to_warehouse || '3001');
  const ins = await dbRun(
    `INSERT INTO warehouse_slips (slip_no, slip_type, slip_date, expected_date, expected_time, warehouse_code, partner_name, carrier, purpose, ref_invoice, notes, cutoff_warning, status)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      slipNo, 'NK', todayIso, todayIso, '09:00', whCode,
      po.supplier_name, 'NCC Giao trực tiếp', `Nhập hàng NCC theo ${po.po_no}`, po.po_no,
      `Tạo tự động từ ${po.po_no} (${po.vendor_legal_name || po.supplier_name})`, '', 'Draft',
    ]
  );
  const slipId = Number(ins.lastInsertRowid);
  await dbBatch(
    (po.items || []).map(it => ({
      sql: `INSERT INTO warehouse_slip_items (slip_id, barcode, product_name, unit, qty) VALUES (?,?,?,?,?)`,
      args: [slipId, it.barcode || 'CUSTOM', it.product_name, it.unit || 'Cái', Math.max(1, Number(it.qty) || 1)],
    }))
  );
  await dbRun(`UPDATE purchase_orders SET ref_nk_slip_no = ?, updated_at = ? WHERE id = ?`, [slipNo, getVnDateTime(), poId]);
  clearServerCache();
  await logAudit(req, 'CREATE_NK_FROM_PO', 'PO', po.po_no, `Tạo phiếu Nhập Kho ${slipNo} từ ${po.po_no}`, null, { slip_no: slipNo, warehouse_code: whCode });
  res.json({ ok: true, slip_id: slipId, slip_no: slipNo });
}));

merchandiseRouter.delete('/api/purchase-orders/:id', requirePerm('merchandise', 'delete'), wrap(async (req, res) => {
  const poId = Number(req.params.id);
  const existing = await dbGet(`SELECT * FROM purchase_orders WHERE id = ?`, [poId]);
  if (!existing) return res.status(404).json({ error: 'Không tìm thấy Đơn Đặt Hàng (PO).' });
  if (existing.status !== 'Draft' && existing.status !== 'Cancelled') {
    return res.status(400).json({ error: 'Chỉ được xóa PO đang ở trạng thái Draft hoặc Cancelled.' });
  }
  await dbBatch([
    { sql: `DELETE FROM purchase_order_items WHERE po_id = ?`, args: [poId] },
    { sql: `DELETE FROM purchase_orders WHERE id = ?`, args: [poId] },
  ]);
  clearServerCache();
  await logAudit(req, 'DELETE_PO', 'PO', existing.po_no, `Xóa PO ${existing.po_no}`, existing, null);
  res.json({ ok: true });
}));

// ─── MERCHANDISE SUPPLIER DIRECTORY ────────────────────────────
const SUPPLIER_SUMMARY_COLS = `code, name, partner_type, category, legal_name, name_en, sub_code, representative_name, tax_code, address, sales_pic, sales_tel, sales_fax_email, acc_pic, acc_tel, acc_fax_email, receipt_of_order, payment_terms, payment_mode, contract_no, contract_signed_date, order_channel, shelf_life_req, bank_name, bank_branch, bank_account, bank_account_holder, contact_info, notes`;

merchandiseRouter.get('/api/merchandise/suppliers', requirePerm('merchandise', 'view'), wrap(async (req, res) => {
  const includeLogistics = req.query.include_logistics === '1';
  const summary = req.query.summary === '1';
  const cacheKey = `suppliers:${includeLogistics ? 'all' : 'trade'}:${summary ? 'sum' : 'full'}`;
  const cached = getServerCache(cacheKey);
  if (cached) return res.json(cached);

  const selectCols = summary ? SUPPLIER_SUMMARY_COLS : '*';
  const [partners, skuStats, poStats] = await Promise.all([
    dbAll(
      includeLogistics
        ? `SELECT ${selectCols} FROM partners ORDER BY partner_type, name ASC`
        : `SELECT ${selectCols} FROM partners WHERE UPPER(COALESCE(partner_type, 'TRADING')) NOT IN ('CARRIER', '3PL') ORDER BY name ASC`
    ),
    dbAll(`SELECT COALESCE(NULLIF(TRIM(supplier_code), ''), '') as supplier_code, supplier_name, COUNT(*) as sku_count FROM products WHERE item_type = 'PRODUCT' GROUP BY supplier_code, supplier_name`),
    dbAll(`SELECT supplier_code, supplier_name, COUNT(*) as po_count, ROUND(COALESCE(SUM(total_after_vat), 0), 0) as total_po_vnd FROM purchase_orders WHERE status != 'Cancelled' GROUP BY supplier_code, supplier_name`),
  ]);

  const skuByCode = new Map();
  const skuByName = new Map();
  for (const s of skuStats) {
    if (s.supplier_code) skuByCode.set(String(s.supplier_code).trim(), (skuByCode.get(String(s.supplier_code).trim()) || 0) + Number(s.sku_count || 0));
    const nk = String(s.supplier_name || '').trim().toLowerCase();
    if (nk) skuByName.set(nk, (skuByName.get(nk) || 0) + Number(s.sku_count || 0));
  }

  const poByCode = new Map();
  const poByName = new Map();
  for (const p of poStats) {
    if (p.supplier_code) {
      const cur = poByCode.get(String(p.supplier_code).trim()) || { po_count: 0, total_po_vnd: 0 };
      cur.po_count += Number(p.po_count || 0);
      cur.total_po_vnd += Number(p.total_po_vnd || 0);
      poByCode.set(String(p.supplier_code).trim(), cur);
    }
    const nk = String(p.supplier_name || '').trim().toLowerCase();
    if (nk) {
      const cur = poByName.get(nk) || { po_count: 0, total_po_vnd: 0 };
      cur.po_count += Number(p.po_count || 0);
      cur.total_po_vnd += Number(p.total_po_vnd || 0);
      poByName.set(nk, cur);
    }
  }

  const rows = partners.map(pt => {
    const c = String(pt.code || '').trim();
    const nk = String(pt.name || '').trim().toLowerCase();
    const skuCount = skuByCode.get(c) || skuByName.get(nk) || 0;
    const poInfo = poByCode.get(c) || poByName.get(nk) || { po_count: 0, total_po_vnd: 0 };
    const profileFieldsFilled = [pt.legal_name, pt.tax_code, pt.address, pt.sales_pic || pt.acc_pic || pt.receipt_of_order, pt.contract_no || pt.representative_name, pt.bank_account].filter(x => String(x || '').trim()).length;
    return {
      ...pt,
      sku_count: skuCount,
      po_count: poInfo.po_count,
      total_po_vnd: poInfo.total_po_vnd,
      profile_completeness: Math.round((profileFieldsFilled / 6) * 100),
    };
  });

  res.json(setServerCache(cacheKey, rows, 60000));
}));

// Static /export MUST stay before /:code (CS-005)
merchandiseRouter.get('/api/merchandise/suppliers/export', requirePerm('merchandise', 'export'), wrap(async (_req, res) => {
  const rows = await dbAll(`SELECT * FROM partners WHERE UPPER(COALESCE(partner_type, 'TRADING')) NOT IN ('CARRIER', '3PL') ORDER BY name ASC`);
  const sheetRows = rows.map((p, i) => ({
    'No.': i + 1,
    'Code': p.code,
    'Sub Code': p.sub_code,
    'Brand Name': p.name,
    'Type': p.partner_type,
    'Category': p.category,
    'COMPANY PROFILE (Legal Name VN)': p.legal_name,
    'Legal Name (EN)': p.name_en,
    'NAME OF REPRESENTATIVE': p.representative_name,
    'POSTAL CODE': p.postal_code,
    'ADDRESS (Head Office)': p.address,
    'TEL': p.tel,
    'FAX': p.fax,
    'DATE OF ESTABLISHMENT': p.establishment_date,
    'TOTAL EMPLOYEES': p.total_employees,
    'CAPITAL': p.capital,
    'ANNUAL SALES': p.annual_sales,
    'NET INCOME': p.net_income,
    'MAIN PRODUCT LINE': p.main_product_line,
    'MAIN BANK': p.main_bank,
    'TAX CODE': p.tax_code,
    'IPO': p.ipo_info,
    'SALES POSTAL CODE': p.sales_postal_code,
    'SALES ADDRESS': p.sales_address,
    'SALES DEPT': p.sales_dept_name,
    'SALES PIC': p.sales_pic,
    'SALES TEL': p.sales_tel,
    'SALES FAX/EMAIL': p.sales_fax_email,
    'ACC POSTAL CODE': p.acc_postal_code,
    'ACC ADDRESS': p.acc_address,
    'ACC DEPT': p.acc_dept_name,
    'ACC PIC': p.acc_pic,
    'ACC TEL': p.acc_tel,
    'ACC FAX/EMAIL': p.acc_fax_email,
    'RECEIPT OF ORDER (Email)': p.receipt_of_order,
    'ORDER CHANNEL': p.order_channel,
    'DELIVERY': p.delivery_terms,
    'PRODUCT EXPIRATION DATE': p.shelf_life_req,
    'PAYMENT TERM': p.payment_terms,
    'PAYMENT MODE': p.payment_mode,
    'CONTRACT NO': p.contract_no,
    'CONTRACT SIGNED DATE': p.contract_signed_date,
    'SWIFT CODE': p.swift_code,
    'BANK NAME': p.bank_name,
    'BRANCH NAME': p.bank_branch,
    'ACCOUNT No.': p.bank_account,
    'BRANCH ADDRESS': p.bank_branch_address,
    'NAME OF ACCOUNT HOLDER': p.bank_account_holder,
    'NOTES': p.notes,
  }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(sheetRows), 'Suppliers_Master');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  res.setHeader('Content-Disposition', `attachment; filename="Benom_Suppliers_Directory_${getVnIsoDate()}.xlsx"`);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.send(buf);
}));

merchandiseRouter.get('/api/merchandise/suppliers/:code', requirePerm('merchandise', 'view'), wrap(async (req, res) => {
  const code = String(req.params.code || '').trim();
  const row = await dbGet(`SELECT * FROM partners WHERE code = ?`, [code]);
  if (!row) return res.status(404).json({ error: 'Không tìm thấy Nhà Cung Cấp.' });
  res.json(row);
}));

merchandiseRouter.post('/api/merchandise/suppliers', requirePerm('merchandise', 'create'), wrap(async (req, res) => {
  const name = String(req.body?.name || req.body?.legal_name || '').trim();
  let code = String(req.body?.code || '').trim();
  if (!name) return res.status(400).json({ error: 'Vui lòng nhập Tên Nhà Cung Cấp.' });
  if (!code) {
    const existingAll = await dbAll(`SELECT code FROM partners WHERE code LIKE 'SUP-%'`);
    let maxN = 100;
    for (const r of existingAll) {
      const m = String(r.code || '').match(/^SUP-(\d+)$/);
      if (m) maxN = Math.max(maxN, Number(m[1]));
    }
    code = `SUP-${maxN + 1}`;
  }
  const existing = await dbGet(`SELECT * FROM partners WHERE code = ?`, [code]);
  if (existing) return res.status(400).json({ error: `Mã Nhà Cung Cấp ${code} đã tồn tại.` });

  const data = sanitizeSupplierPayload({ ...req.body, name });
  const cols = ['code', ...SUPPLIER_EXT_FIELDS];
  await dbRun(
    `INSERT INTO partners (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`,
    [code, ...SUPPLIER_EXT_FIELDS.map(f => data[f])]
  );
  clearServerCache();
  await logAudit(req, 'CREATE_SUPPLIER', 'PARTNER', code, `Thêm Nhà Cung Cấp ${data.name} (${code})`, null, { code, ...data });
  res.json({ ok: true, supplier: { code, ...data } });
}));

merchandiseRouter.put('/api/merchandise/suppliers/:code', requirePerm('merchandise', 'update'), wrap(async (req, res) => {
  const code = String(req.params.code || '').trim();
  try {
    const { before, supplier } = await upsertSupplier(code, req.body);
    await logAudit(req, 'UPDATE_SUPPLIER', 'PARTNER', code, `Cập nhật hồ sơ NCC ${supplier.name} (${code})`, before, supplier);
    res.json({ ok: true, supplier });
  } catch (err) {
    res.status(err.statusCode || 400).json({ error: err.message });
  }
}));

merchandiseRouter.delete('/api/merchandise/suppliers/:code', requirePerm('merchandise', 'delete'), wrap(async (req, res) => {
  const code = String(req.params.code || '').trim();
  const existing = await dbGet(`SELECT * FROM partners WHERE code = ?`, [code]);
  if (!existing) return res.status(404).json({ error: 'Không tìm thấy Nhà Cung Cấp.' });
  const linkedPo = await dbGet(`SELECT COUNT(*) as c FROM purchase_orders WHERE supplier_code = ? OR LOWER(supplier_name) = LOWER(?)`, [code, existing.name]);
  if (Number(linkedPo?.c || 0) > 0) {
    return res.status(400).json({ error: `Nhà Cung Cấp ${existing.name} đang gắn với ${linkedPo.c} Đơn PO — vui lòng chuyển Loại sang DISCONTINUE thay vì xóa.` });
  }
  await dbRun(`DELETE FROM partners WHERE code = ?`, [code]);
  clearServerCache();
  await logAudit(req, 'DELETE_SUPPLIER', 'PARTNER', code, `Xóa Nhà Cung Cấp ${existing.name} (${code})`, existing, null);
  res.json({ ok: true });
}));

merchandiseRouter.post('/api/merchandise/suppliers/import-csv', requirePerm('merchandise', 'export'), upload.single('file'), wrap(async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Chưa chọn file CSV Bảng Thông Tin NCC.' });
  const rows = parseFullCsvText(req.file.buffer.toString('utf8'));
  const legacyHdrIdx = rows.findIndex(r =>
    r.some(c => /COMPANY PROFILE/i.test(c)) && r.some(c => /TAX CODE/i.test(c))
  );
  const stdHdrIdx = rows.findIndex(r =>
    r.some(c => /SHORT NAME|SUPPLIER CODE/i.test(c)) && r.some(c => /NAME \(VN\)|TAX CODE/i.test(c))
  );
  const hdrIdx = legacyHdrIdx >= 0 ? legacyHdrIdx : stdHdrIdx;
  if (hdrIdx < 0) {
    return res.status(400).json({ error: 'File CSV không khớp mẫu NCC (cần COMPANY PROFILE + TAX CODE hoặc SUPPLIER CODE / SHORT NAME / NAME (VN) + TAX CODE).' });
  }
  const isStandardSheet = legacyHdrIdx < 0;
  const hdr = rows[hdrIdx].map(c => String(c || '').replace(/\s+/g, ' ').trim().toUpperCase());
  const findCol = (needle, from = 0) => hdr.findIndex((h, i) => i >= from && h.includes(needle));
  const pick = (r, i) => (i >= 0 && i < r.length ? String(r[i] || '').replace(/\s*\n\s*/g, '; ').trim() : '');
  const cleanTax = v => (/^\d{9}$/.test(v) ? `0${v}` : v);
  const cleanBankNo = v => String(v || '').replace(/\s*\(VND\)\s*$/i, '').trim();
  const dedupeEmailList = v => Array.from(new Set(String(v || '').split(';').map(s => s.trim()).filter(Boolean))).join('; ');

  const existingPartners = await dbAll(`SELECT * FROM partners`);
  const byCode = new Map(existingPartners.map(p => [String(p.code || '').trim(), p]));
  const byTax = new Map(existingPartners.filter(p => p.tax_code).map(p => [String(p.tax_code).trim(), p]));
  const byLegal = new Map(existingPartners.filter(p => p.legal_name).map(p => [String(p.legal_name).trim().toLowerCase(), p]));
  const byName = new Map(existingPartners.map(p => [String(p.name || '').trim().toLowerCase(), p]));

  let inserted = 0, updated = 0, skipped = 0;
  let nextSupSeq = 100;
  for (const p of existingPartners) {
    const m = String(p.code || '').match(/^SUP-(\d+)$/i);
    if (m) nextSupSeq = Math.max(nextSupSeq, Number(m[1]));
  }

  const cols = ['code', ...SUPPLIER_EXT_FIELDS];
  const updates = SUPPLIER_EXT_FIELDS.map(f => `${f} = excluded.${f}`).join(', ');
  const upsertSql = `INSERT INTO partners (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')}) ON CONFLICT(code) DO UPDATE SET ${updates}`;
  const batchStmts = [];

  if (isStandardSheet) {
    const cCode = findCol('SUPPLIER CODE');
    const cSub = findCol('SUB CODE');
    const cShort = findCol('SHORT NAME');
    const cNameVn = findCol('NAME (VN)');
    const cNameEn = findCol('NAME (EN)');
    const cAddr = findCol('ADRESS') >= 0 ? findCol('ADRESS') : findCol('ADDRESS');
    const cClass = findCol('CLASSSIFY') >= 0 ? findCol('CLASSSIFY') : findCol('CLASSIFY');
    const cLine = findCol('PRODUCT LINE');
    const cTax = findCol('TAX CODE');
    const cContract = findCol('CONTRACT CODE');
    const cSigned = findCol('SIGNED DATE');
    const cOrder = findCol('ĐẶT HÀNG');
    const cExp = findCol('EXPIRATION DATE');
    const cStk = findCol('STK');
    const cBank = findCol('NGÂN HÀNG');
    const cEmail = findCol('EMAIL');
    const cNote = findCol('GHI CHÚ');

    for (let i = hdrIdx + 1; i < rows.length; i++) {
      const r = rows[i];
      const rawCode = pick(r, cCode);
      const shortName = pick(r, cShort);
      const legalName = pick(r, cNameVn);
      const tax = cleanTax(pick(r, cTax));
      if (!shortName && !legalName) { skipped++; continue; }

      let matched = (rawCode && byCode.get(rawCode))
        || (tax && byTax.get(tax))
        || (legalName && byLegal.get(legalName.toLowerCase()))
        || (shortName && byName.get(shortName.toLowerCase()));
      if (!matched && legalName.includes('GỐM NGHỆ')) matched = byCode.get('100891');
      if (!matched && shortName.toUpperCase().includes('MAISON')) matched = byCode.get('100866');

      const code = rawCode || matched?.code || `SUP-${++nextSupSeq}`;
      const clsRaw = pick(r, cClass).toLowerCase();
      const partnerType = clsRaw.includes('manufactur') || clsRaw.includes('factory') ? 'FACTORY' : 'TRADING';
      const emails = dedupeEmailList(pick(r, cEmail));
      const stk = cleanBankNo(pick(r, cStk));
      const bank = pick(r, cBank);
      const pLine = pick(r, cLine);

      const payload = sanitizeSupplierPayload({
        name: shortName || matched?.name || legalName,
        sub_code: pick(r, cSub) || matched?.sub_code || '',
        partner_type: partnerType,
        category: matched?.category || pLine || '',
        legal_name: legalName || matched?.legal_name || '',
        name_en: pick(r, cNameEn) || matched?.name_en || '',
        address: pick(r, cAddr) || matched?.address || '',
        main_product_line: pLine || matched?.main_product_line || '',
        tax_code: tax || matched?.tax_code || '',
        contract_no: pick(r, cContract) || matched?.contract_no || '',
        contract_signed_date: pick(r, cSigned) || matched?.contract_signed_date || '',
        order_channel: pick(r, cOrder) || matched?.order_channel || '',
        shelf_life_req: pick(r, cExp) || matched?.shelf_life_req || '',
        bank_account: stk || matched?.bank_account || '',
        bank_name: bank || matched?.bank_name || '',
        main_bank: (stk || bank) ? [stk, bank].filter(Boolean).join(' - ') : (matched?.main_bank || ''),
        receipt_of_order: emails || matched?.receipt_of_order || '',
        sales_fax_email: matched?.sales_fax_email || emails || '',
        notes: pick(r, cNote) || matched?.notes || '',
      }, matched);

      batchStmts.push({ sql: upsertSql, args: [code, ...SUPPLIER_EXT_FIELDS.map(f => payload[f])] });
      if (matched) updated++;
      else inserted++;
    }
  } else {
    const cCompany = findCol('COMPANY PROFILE');
    const cRep = findCol('NAME OF REPRESENTATIVE');
    const cPostal = findCol('POSTAL CODE', cCompany);
    const cAddr = findCol('ADDRESS', cCompany);
    const cTel = findCol('TEL', cCompany);
    const cFax = findCol('FAX', cCompany);
    const cEst = findCol('DATE OF THE ESTABLISHMENT');
    const cEmp = findCol('TOTAL EMPLOYEES');
    const cCap = findCol('CAPITAL');
    const cSales = findCol('ANNUAL SALES');
    const cNet = findCol('NET INCOME');
    const cProd = findCol('MAIN PRODUCT LINE');
    const cMainBank = findCol('MAIN BANK');
    const cTax = findCol('TAX CODE');
    const cIpo = findCol('IPO');

    const cSalesPostal = cIpo >= 0 ? findCol('POSTAL CODE', cIpo) : -1;
    const cSalesAddr = cSalesPostal >= 0 ? findCol('ADDRESS', cSalesPostal) : -1;
    const cSalesDept = cSalesPostal >= 0 ? findCol('NAME OF DEPT', cSalesPostal) : -1;
    const cSalesPic = cSalesPostal >= 0 ? findCol('PERSON IN CHARGE', cSalesPostal) : -1;
    const cSalesTel = cSalesPostal >= 0 ? findCol('TEL', cSalesPostal) : -1;
    const cSalesFax = cSalesPostal >= 0 ? findCol('FAX', cSalesPostal) : -1;

    const cAccPostal = cSalesFax >= 0 ? findCol('POSTAL CODE', cSalesFax) : -1;
    const cAccAddr = cAccPostal >= 0 ? findCol('ADDRESS', cAccPostal) : -1;
    const cAccDept = cAccPostal >= 0 ? findCol('NAME OF DEPT', cAccPostal) : -1;
    const cAccPic = cAccPostal >= 0 ? findCol('PERSON IN CHARGE', cAccPostal) : -1;
    const cAccTel = cAccPostal >= 0 ? findCol('TEL', cAccPostal) : -1;
    const cAccFax = cAccPostal >= 0 ? findCol('FAX', cAccPostal) : -1;

    const cReceipt = findCol('RECEIPT OF ORDER');
    const cDelivery = findCol('DELIVERY');
    const cPayTerm = findCol('PAYMENT TERM');
    const cPayMode = findCol('PAYMENT MODE');
    const cSwift = findCol('SWIFT CODE');
    const cBankName = findCol('BANK NAME');
    const cBranch = findCol('BRANCH NAME');
    const cAccNo = findCol('ACCOUNT NO');
    const cBranchAddr = findCol('BRANCH ADDRESS');
    const cAccHolder = findCol('ACCOUNT HOLDER');

    for (let i = hdrIdx + 1; i < rows.length; i++) {
      const r = rows[i];
      const company = pick(r, cCompany);
      const tax = cleanTax(pick(r, cTax));
      if (!company || /^(mẫu|không tìm thấy)/i.test(company) || (tax === '14' && company === 'Mẫu 1')) {
        skipped++;
        continue;
      }

      let matched = (tax && byTax.get(tax)) || byLegal.get(company.toLowerCase()) || byName.get(company.toLowerCase());
      if (!matched) {
        const compNorm = company.toLowerCase();
        matched = existingPartners.find(p => {
          const pn = String(p.name || '').toLowerCase();
          return pn.length >= 4 && (compNorm.includes(pn) || (pn.includes('gaia') && compNorm.includes('an do')) || (pn.includes('bee') && compNorm.includes('bees4life')));
        });
      }

      const code = matched?.code || `SUP-${++nextSupSeq}`;
      const shortName = matched?.name || company.replace(/\s+(COMPANY LIMITED|CO\.,?\s*LTD|CORPORATION|JOINT STOCK COMPANY|BUSINESS HOUSEHOLD)$/i, '').trim();
      const payload = sanitizeSupplierPayload({
        name: shortName,
        partner_type: matched?.partner_type || 'TRADING',
        category: matched?.category || '',
        legal_name: company,
        representative_name: pick(r, cRep),
        postal_code: pick(r, cPostal),
        address: pick(r, cAddr),
        tel: pick(r, cTel),
        fax: pick(r, cFax),
        establishment_date: pick(r, cEst),
        total_employees: pick(r, cEmp),
        capital: pick(r, cCap),
        annual_sales: pick(r, cSales),
        net_income: pick(r, cNet),
        main_product_line: pick(r, cProd),
        main_bank: pick(r, cMainBank),
        tax_code: tax,
        ipo_info: pick(r, cIpo),
        sales_postal_code: pick(r, cSalesPostal),
        sales_address: pick(r, cSalesAddr),
        sales_dept_name: pick(r, cSalesDept),
        sales_pic: pick(r, cSalesPic),
        sales_tel: pick(r, cSalesTel),
        sales_fax_email: pick(r, cSalesFax),
        acc_postal_code: pick(r, cAccPostal),
        acc_address: pick(r, cAccAddr),
        acc_dept_name: pick(r, cAccDept),
        acc_pic: pick(r, cAccPic),
        acc_tel: pick(r, cAccTel),
        acc_fax_email: pick(r, cAccFax),
        receipt_of_order: pick(r, cReceipt),
        delivery_terms: pick(r, cDelivery),
        payment_terms: pick(r, cPayTerm) || matched?.payment_terms || '',
        payment_mode: pick(r, cPayMode),
        swift_code: pick(r, cSwift),
        bank_name: pick(r, cBankName),
        bank_branch: pick(r, cBranch),
        bank_account: cleanBankNo(pick(r, cAccNo)),
        bank_branch_address: pick(r, cBranchAddr),
        bank_account_holder: pick(r, cAccHolder),
      }, matched);

      batchStmts.push({ sql: upsertSql, args: [code, ...SUPPLIER_EXT_FIELDS.map(f => payload[f])] });
      if (matched) updated++;
      else inserted++;
    }
  }

  for (let i = 0; i < batchStmts.length; i += 100) {
    await dbBatch(batchStmts.slice(i, i + 100));
  }

  clearServerCache();
  await logAudit(req, 'IMPORT_SUPPLIERS_CSV', 'PARTNER', 'CSV', `Nạp CSV Bảng Thông Tin NCC: thêm ${inserted}, cập nhật ${updated}, bỏ qua ${skipped}`);
  res.json({ ok: true, inserted, updated, skipped });
}));
