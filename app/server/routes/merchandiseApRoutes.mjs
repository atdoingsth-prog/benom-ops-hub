import { Router } from 'express';
import * as XLSX from 'xlsx';
import { dbAll, dbGet, dbRun } from '../db.mjs';
import { requireAnyPerm, requirePerm } from '../auth.mjs';
import { getServerCache, setServerCache } from '../lib/cache.mjs';
import {
  clearServerCache,
  getVnDateTime,
  getVnIsoDate,
  logAudit,
  num,
  parseFullCsvText,
  sanitizeSupplierPayload,
  SUPPLIER_EXT_FIELDS,
  upload,
  upsertSupplier,
  wrap,
} from '../lib/helpers.mjs';

export const merchandiseApRouter = Router();

// ─── MERCHANDISE SUPPLIER DIRECTORY ────────────────────────────
const SUPPLIER_SUMMARY_COLS = `code, name, partner_type, category, legal_name, name_en, sub_code, representative_name, tax_code, address, sales_pic, sales_tel, sales_fax_email, acc_pic, acc_tel, acc_fax_email, receipt_of_order, payment_terms, payment_mode, contract_no, contract_signed_date, order_channel, shelf_life_req, bank_name, bank_branch, bank_account, bank_account_holder, contact_info, notes`;

merchandiseApRouter.get('/api/merchandise/suppliers', requirePerm('merchandise', 'view'), wrap(async (req, res) => {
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
merchandiseApRouter.get('/api/merchandise/suppliers/export', requirePerm('merchandise', 'export'), wrap(async (_req, res) => {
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

merchandiseApRouter.get('/api/merchandise/suppliers/:code', requirePerm('merchandise', 'view'), wrap(async (req, res) => {
  const code = String(req.params.code || '').trim();
  const row = await dbGet(`SELECT * FROM partners WHERE code = ?`, [code]);
  if (!row) return res.status(404).json({ error: 'Không tìm thấy Nhà Cung Cấp.' });
  res.json(row);
}));

merchandiseApRouter.post('/api/merchandise/suppliers', requirePerm('merchandise', 'create'), wrap(async (req, res) => {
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

merchandiseApRouter.put('/api/merchandise/suppliers/:code', requirePerm('merchandise', 'update'), wrap(async (req, res) => {
  const code = String(req.params.code || '').trim();
  try {
    const { before, supplier } = await upsertSupplier(code, req.body);
    await logAudit(req, 'UPDATE_SUPPLIER', 'PARTNER', code, `Cập nhật hồ sơ NCC ${supplier.name} (${code})`, before, supplier);
    res.json({ ok: true, supplier });
  } catch (err) {
    res.status(err.statusCode || 400).json({ error: err.message });
  }
}));

merchandiseApRouter.delete('/api/merchandise/suppliers/:code', requirePerm('merchandise', 'delete'), wrap(async (req, res) => {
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

merchandiseApRouter.post('/api/merchandise/suppliers/import-csv', requirePerm('merchandise', 'export'), upload.single('file'), wrap(async (req, res) => {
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

// ═════════════════════════════════════════════════════════════════════════════
// benom hub 2.2 — PRODUCT DEVELOP COMPLETE (AP/Contracts, Clearance, NPD)
// ═════════════════════════════════════════════════════════════════════════════

export async function nextSeqDocNo(table, col, prefix) {
  const ym = getVnIsoDate().slice(0, 7).replace('-', '');
  const fullPrefix = `${prefix}-${ym}-`;
  const row = await dbGet(`SELECT ${col} as code FROM ${table} WHERE ${col} LIKE ? ORDER BY ${col} DESC LIMIT 1`, [`${fullPrefix}%`]);
  const lastSeq = row?.code ? Number(String(row.code).slice(fullPrefix.length)) || 0 : 0;
  return `${fullPrefix}${String(lastSeq + 1).padStart(3, '0')}`;
}

function addDaysIso(isoDate, days) {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// ─── 1. SUPPLIER AP AGING & CONTRACTS / NDA / COMPLIANCE DOCS ───
merchandiseApRouter.get('/api/merchandise/ap-overview', requireAnyPerm(['merchandise.ap', 'view'], ['merchandise.suppliers', 'view'], ['merchandise', 'view']), wrap(async (_req, res) => {
  const cached = getServerCache('merch:ap-overview');
  if (cached) return res.json(cached);

  const today = getVnIsoDate();
  const in7d = addDaysIso(today, 7);
  const in30d = addDaysIso(today, 30);

  const [paymentsRaw, contractsRaw, posBrief, partnersBrief] = await Promise.all([
    dbAll(`SELECT * FROM po_payments ORDER BY CASE WHEN status = 'Paid' THEN 1 ELSE 0 END ASC, CASE WHEN due_date = '' THEN '9999-12-31' ELSE due_date END ASC, id DESC`),
    dbAll(`SELECT * FROM partner_contracts ORDER BY CASE WHEN expiry_date = '' THEN '9999-12-31' ELSE expiry_date END ASC, id DESC`),
    dbAll(`SELECT id, po_no, supplier_code, supplier_name, total_after_vat, deposit_amount, balance_amount, status, delivery_schedule, final_inspection_date FROM purchase_orders WHERE status != 'Cancelled' ORDER BY id DESC LIMIT 150`),
    dbAll(`SELECT code, name, legal_name, payment_terms, contract_no FROM partners ORDER BY name ASC`),
  ]);

  let totalUnpaidVnd = 0;
  let overdueCount = 0;
  let overdueVnd = 0;
  let due7dCount = 0;
  let docsMissingCount = 0;

  const payments = paymentsRaw.map(p => {
    const isPaid = p.status === 'Paid';
    const isOverdue = !isPaid && Boolean(p.due_date) && p.due_date < today;
    const isDue7d = !isPaid && !isOverdue && Boolean(p.due_date) && p.due_date <= in7d;
    const effectiveStatus = isOverdue ? 'Overdue' : p.status;
    if (!isPaid) {
      totalUnpaidVnd += num(p.amount_vnd);
      if (isOverdue) { overdueCount++; overdueVnd += num(p.amount_vnd); }
      if (isDue7d) due7dCount++;
      if (!Number(p.docs_complete)) docsMissingCount++;
    }
    return { ...p, effective_status: effectiveStatus, is_overdue: isOverdue, is_due_7d: isDue7d };
  });

  let activeContracts = 0;
  let expiring30dCount = 0;
  let expiredContractsCount = 0;
  let complianceVerifiedCount = 0;
  let complianceMissingCount = 0;

  const contracts = contractsRaw.map(c => {
    const isTerm = c.status === 'Terminated';
    const isExpired = !isTerm && Boolean(c.expiry_date) && c.expiry_date < today;
    const isExpiring = !isTerm && !isExpired && Boolean(c.expiry_date) && c.expiry_date <= in30d;
    const effectiveStatus = isTerm ? 'Terminated' : isExpired ? 'Expired' : isExpiring ? 'Expiring Soon' : 'Active';
    if (effectiveStatus === 'Active') activeContracts++;
    else if (effectiveStatus === 'Expiring Soon') expiring30dCount++;
    else if (effectiveStatus === 'Expired') expiredContractsCount++;

    const compStatus = String(c.compliance_status || 'Pending').trim();
    if (compStatus === 'Verified') complianceVerifiedCount++;
    else if (Number(c.po_gate_required) && (compStatus === 'Missing' || compStatus === 'Pending')) complianceMissingCount++;

    return {
      ...c,
      product_category: c.product_category || '',
      compliance_docs: c.compliance_docs || '',
      compliance_status: compStatus,
      po_gate_required: Number(c.po_gate_required) ? 1 : 0,
      effective_status: effectiveStatus,
      is_expiring_30d: isExpiring,
      is_expired: isExpired,
    };
  });

  const payload = {
    today,
    summary: {
      total_payments: payments.length,
      total_unpaid_vnd: Math.round(totalUnpaidVnd),
      overdue_count: overdueCount,
      overdue_vnd: Math.round(overdueVnd),
      due_7d_count: due7dCount,
      docs_missing_count: docsMissingCount,
      total_contracts: contracts.length,
      active_contracts: activeContracts,
      expiring_30d_count: expiring30dCount,
      expired_contracts_count: expiredContractsCount,
      compliance_verified_count: complianceVerifiedCount,
      compliance_missing_count: complianceMissingCount,
    },
    payments,
    contracts,
    pos_brief: posBrief,
    partners_brief: partnersBrief,
  };
  res.json(setServerCache('merch:ap-overview', payload, 30000));
}));

merchandiseApRouter.post('/api/merchandise/ap-payments', requirePerm('merchandise.ap', 'create'), wrap(async (req, res) => {
  const b = req.body || {};
  const supplierName = String(b.supplier_name || '').trim();
  if (!supplierName) return res.status(400).json({ error: 'Vui lòng chọn Nhà cung cấp' });
  const r = await dbRun(`
    INSERT INTO po_payments (
      po_id, po_no, po_cloud_no, supplier_code, supplier_name, payment_stage,
      payment_term_code, payment_no, payment_pct, amount_vnd,
      trigger_date, due_date, paid_date, status, docs_complete, invoice_ref,
      submit_portal_date, pr_no, pr_creation_date, drive_url, notes, created_by
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
  `, [
    b.po_id ? Number(b.po_id) : null,
    String(b.po_no || '').trim(),
    String(b.po_cloud_no || '').trim(),
    String(b.supplier_code || '').trim(),
    supplierName,
    String(b.payment_stage || 'Đặt cọc (Deposit)').trim(),
    String(b.payment_term_code || '').trim(),
    Math.max(1, Number(b.payment_no) || 1),
    Math.max(0, Math.min(100, num(b.payment_pct ?? 100))),
    Math.max(0, num(b.amount_vnd)),
    String(b.trigger_date || '').trim(),
    String(b.due_date || '').trim(),
    String(b.paid_date || '').trim(),
    String(b.status || 'Pending').trim(),
    b.docs_complete ? 1 : 0,
    String(b.invoice_ref || '').trim(),
    String(b.submit_portal_date || '').trim(),
    String(b.pr_no || '').trim(),
    String(b.pr_creation_date || '').trim(),
    String(b.drive_url || '').trim(),
    String(b.notes || '').trim(),
    req.user.full_name || req.user.email,
  ]);
  clearServerCache();
  await logAudit(req, 'CREATE_PO_PAYMENT', 'PO_PAYMENT', String(r.lastInsertRowid), `Tạo đợt thanh toán ${b.po_no || supplierName}: ${Math.round(num(b.amount_vnd)).toLocaleString('vi-VN')}đ (hạn ${b.due_date || '—'})`);
  res.json({ id: r.lastInsertRowid, ok: true });
}));

merchandiseApRouter.put('/api/merchandise/ap-payments/:id', requirePerm('merchandise.ap', 'update'), wrap(async (req, res) => {
  const ex = await dbGet(`SELECT * FROM po_payments WHERE id = ?`, [req.params.id]);
  if (!ex) return res.status(404).json({ error: 'Không tìm thấy khoản thanh toán' });
  const b = req.body || {};
  const nextStatus = b.status !== undefined ? String(b.status).trim() : ex.status;
  const nextPaidDate = b.paid_date !== undefined ? String(b.paid_date).trim() : (nextStatus === 'Paid' && !ex.paid_date ? getVnIsoDate() : ex.paid_date);
  await dbRun(`
    UPDATE po_payments SET
      po_id=?, po_no=?, po_cloud_no=?, supplier_code=?, supplier_name=?, payment_stage=?,
      payment_term_code=?, payment_no=?, payment_pct=?, amount_vnd=?,
      trigger_date=?, due_date=?, paid_date=?, status=?, docs_complete=?, invoice_ref=?,
      submit_portal_date=?, pr_no=?, pr_creation_date=?, drive_url=?, notes=?, updated_at=?
    WHERE id = ?
  `, [
    b.po_id !== undefined ? (b.po_id ? Number(b.po_id) : null) : ex.po_id,
    b.po_no !== undefined ? String(b.po_no).trim() : ex.po_no,
    b.po_cloud_no !== undefined ? String(b.po_cloud_no).trim() : (ex.po_cloud_no || ''),
    b.supplier_code !== undefined ? String(b.supplier_code).trim() : ex.supplier_code,
    b.supplier_name !== undefined ? String(b.supplier_name).trim() : ex.supplier_name,
    b.payment_stage !== undefined ? String(b.payment_stage).trim() : ex.payment_stage,
    b.payment_term_code !== undefined ? String(b.payment_term_code).trim() : (ex.payment_term_code || ''),
    b.payment_no !== undefined ? Math.max(1, Number(b.payment_no) || 1) : (ex.payment_no || 1),
    b.payment_pct !== undefined ? Math.max(0, Math.min(100, num(b.payment_pct))) : (ex.payment_pct ?? 100),
    b.amount_vnd !== undefined ? Math.max(0, num(b.amount_vnd)) : ex.amount_vnd,
    b.trigger_date !== undefined ? String(b.trigger_date).trim() : (ex.trigger_date || ''),
    b.due_date !== undefined ? String(b.due_date).trim() : ex.due_date,
    nextPaidDate,
    nextStatus,
    b.docs_complete !== undefined ? (b.docs_complete ? 1 : 0) : ex.docs_complete,
    b.invoice_ref !== undefined ? String(b.invoice_ref).trim() : ex.invoice_ref,
    b.submit_portal_date !== undefined ? String(b.submit_portal_date).trim() : (ex.submit_portal_date || ''),
    b.pr_no !== undefined ? String(b.pr_no).trim() : (ex.pr_no || ''),
    b.pr_creation_date !== undefined ? String(b.pr_creation_date).trim() : (ex.pr_creation_date || ''),
    b.drive_url !== undefined ? String(b.drive_url).trim() : ex.drive_url,
    b.notes !== undefined ? String(b.notes).trim() : ex.notes,
    getVnDateTime(),
    req.params.id,
  ]);
  clearServerCache();
  await logAudit(req, 'UPDATE_PO_PAYMENT', 'PO_PAYMENT', String(req.params.id), `Cập nhật thanh toán ${ex.po_no || ex.supplier_name}: ${nextStatus}`);
  res.json({ ok: true });
}));

merchandiseApRouter.delete('/api/merchandise/ap-payments/:id', requirePerm('merchandise.ap', 'delete'), wrap(async (req, res) => {
  const ex = await dbGet(`SELECT * FROM po_payments WHERE id = ?`, [req.params.id]);
  if (!ex) return res.status(404).json({ error: 'Không tìm thấy khoản thanh toán' });
  await dbRun(`DELETE FROM po_payments WHERE id = ?`, [req.params.id]);
  clearServerCache();
  await logAudit(req, 'DELETE_PO_PAYMENT', 'PO_PAYMENT', String(req.params.id), `Xóa khoản thanh toán ${ex.po_no || ex.supplier_name}`);
  res.json({ ok: true });
}));

merchandiseApRouter.post('/api/merchandise/contracts', requireAnyPerm(['merchandise.suppliers', 'create'], ['merchandise.ap', 'create'], ['merchandise', 'create']), wrap(async (req, res) => {
  const b = req.body || {};
  const partnerName = String(b.partner_name || '').trim();
  if (!partnerName) return res.status(400).json({ error: 'Vui lòng chọn Nhà cung cấp / Đối tác' });
  const r = await dbRun(`
    INSERT INTO partner_contracts (
      partner_code, partner_name, contract_no, contract_type, signed_date,
      effective_date, expiry_date, status, payment_terms, drive_url,
      product_category, compliance_docs, compliance_status, po_gate_required,
      notes, created_by
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
  `, [
    String(b.partner_code || '').trim(),
    partnerName,
    String(b.contract_no || '').trim(),
    String(b.contract_type || 'Hợp đồng mua bán').trim(),
    String(b.signed_date || '').trim(),
    String(b.effective_date || '').trim(),
    String(b.expiry_date || '').trim(),
    String(b.status || 'Active').trim(),
    String(b.payment_terms || '').trim(),
    String(b.drive_url || '').trim(),
    String(b.product_category || '').trim(),
    String(b.compliance_docs || '').trim(),
    String(b.compliance_status || 'Pending').trim(),
    b.po_gate_required ? 1 : 0,
    String(b.notes || '').trim(),
    req.user.full_name || req.user.email,
  ]);
  clearServerCache();
  await logAudit(req, 'CREATE_CONTRACT', 'PARTNER_CONTRACT', String(r.lastInsertRowid), `Thêm ${b.contract_type || 'Hợp đồng'} ${b.contract_no || ''} — ${partnerName} (Pháp lý SP: ${b.compliance_status || 'Pending'})`);
  res.json({ id: r.lastInsertRowid, ok: true });
}));

merchandiseApRouter.put('/api/merchandise/contracts/:id', requireAnyPerm(['merchandise.suppliers', 'update'], ['merchandise.ap', 'update'], ['merchandise', 'update']), wrap(async (req, res) => {
  const ex = await dbGet(`SELECT * FROM partner_contracts WHERE id = ?`, [req.params.id]);
  if (!ex) return res.status(404).json({ error: 'Không tìm thấy hợp đồng' });
  const b = req.body || {};
  await dbRun(`
    UPDATE partner_contracts SET
      partner_code=?, partner_name=?, contract_no=?, contract_type=?, signed_date=?,
      effective_date=?, expiry_date=?, status=?, payment_terms=?, drive_url=?,
      product_category=?, compliance_docs=?, compliance_status=?, po_gate_required=?,
      notes=?, updated_at=?
    WHERE id = ?
  `, [
    b.partner_code !== undefined ? String(b.partner_code).trim() : ex.partner_code,
    b.partner_name !== undefined ? String(b.partner_name).trim() : ex.partner_name,
    b.contract_no !== undefined ? String(b.contract_no).trim() : ex.contract_no,
    b.contract_type !== undefined ? String(b.contract_type).trim() : ex.contract_type,
    b.signed_date !== undefined ? String(b.signed_date).trim() : ex.signed_date,
    b.effective_date !== undefined ? String(b.effective_date).trim() : ex.effective_date,
    b.expiry_date !== undefined ? String(b.expiry_date).trim() : ex.expiry_date,
    b.status !== undefined ? String(b.status).trim() : ex.status,
    b.payment_terms !== undefined ? String(b.payment_terms).trim() : ex.payment_terms,
    b.drive_url !== undefined ? String(b.drive_url).trim() : ex.drive_url,
    b.product_category !== undefined ? String(b.product_category).trim() : (ex.product_category || ''),
    b.compliance_docs !== undefined ? String(b.compliance_docs).trim() : (ex.compliance_docs || ''),
    b.compliance_status !== undefined ? String(b.compliance_status).trim() : (ex.compliance_status || 'Pending'),
    b.po_gate_required !== undefined ? (b.po_gate_required ? 1 : 0) : (Number(ex.po_gate_required) ? 1 : 0),
    b.notes !== undefined ? String(b.notes).trim() : ex.notes,
    getVnDateTime(),
    req.params.id,
  ]);
  clearServerCache();
  await logAudit(req, 'UPDATE_CONTRACT', 'PARTNER_CONTRACT', String(req.params.id), `Cập nhật hợp đồng ${b.contract_no ?? ex.contract_no} (${ex.partner_name})`);
  res.json({ ok: true });
}));

merchandiseApRouter.delete('/api/merchandise/contracts/:id', requireAnyPerm(['merchandise.suppliers', 'delete'], ['merchandise.ap', 'delete'], ['merchandise', 'delete']), wrap(async (req, res) => {
  const ex = await dbGet(`SELECT * FROM partner_contracts WHERE id = ?`, [req.params.id]);
  if (!ex) return res.status(404).json({ error: 'Không tìm thấy hợp đồng' });
  await dbRun(`DELETE FROM partner_contracts WHERE id = ?`, [req.params.id]);
  clearServerCache();
  await logAudit(req, 'DELETE_CONTRACT', 'PARTNER_CONTRACT', String(req.params.id), `Xóa hợp đồng ${ex.contract_no || ex.partner_name}`);
  res.json({ ok: true });
}));

merchandiseApRouter.get('/api/merchandise/ap-export', requirePerm('merchandise.ap', 'export'), wrap(async (_req, res) => {
  const [payments, contracts] = await Promise.all([
    dbAll(`SELECT po_no, supplier_name, payment_stage, amount_vnd, due_date, paid_date, status, docs_complete, invoice_ref, notes FROM po_payments ORDER BY due_date ASC, id DESC`),
    dbAll(`SELECT partner_code, partner_name, contract_no, contract_type, signed_date, effective_date, expiry_date, status, payment_terms, drive_url, notes FROM partner_contracts ORDER BY expiry_date ASC, id DESC`),
  ]);
  const wb = XLSX.utils.book_new();
  const wsPay = XLSX.utils.json_to_sheet(payments.map(p => ({
    'Số PO': p.po_no,
    'Nhà cung cấp': p.supplier_name,
    'Đợt thanh toán': p.payment_stage,
    'Số tiền (VND)': p.amount_vnd,
    'Hạn thanh toán': p.due_date,
    'Ngày đã trả': p.paid_date,
    'Trạng thái': p.status,
    'Đủ chứng từ': p.docs_complete ? 'Đủ' : 'Thiếu',
    'Số HĐ GTGT': p.invoice_ref,
    'Ghi chú': p.notes,
  })));
  const wsCon = XLSX.utils.json_to_sheet(contracts.map(c => ({
    'Mã NCC': c.partner_code,
    'Nhà cung cấp': c.partner_name,
    'Số hợp đồng': c.contract_no,
    'Loại': c.contract_type,
    'Ngày ký': c.signed_date,
    'Hiệu lực': c.effective_date,
    'Hết hạn': c.expiry_date,
    'Trạng thái': c.status,
    'Điều khoản TT': c.payment_terms,
    'Link Drive': c.drive_url,
    'Ghi chú': c.notes,
  })));
  XLSX.utils.book_append_sheet(wb, wsPay, 'AP_Payments');
  XLSX.utils.book_append_sheet(wb, wsCon, 'Contracts_NDA');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="Benom_AP_Contracts_${getVnIsoDate()}.xlsx"`);
  res.send(buf);
}));


// ── Payment Terms Master & Supplier Mapping ─────────────────────────────────
merchandiseApRouter.get('/api/merchandise/payment-terms', requireAnyPerm(['merchandise.ap', 'view'], ['merchandise.orders', 'view'], ['merchandise.suppliers', 'view'], ['merchandise', 'view']), wrap(async (_req, res) => {
  const [terms, suppliers] = await Promise.all([
    dbAll(`SELECT * FROM payment_terms ORDER BY code ASC`),
    dbAll(`SELECT code, sub_code, name, legal_name, contract_no, payment_term_code, payment_terms, tax_code, bank_account, bank_name, address FROM partners WHERE partner_type IN ('FACTORY', 'TRADING') OR COALESCE(code,'') != '' ORDER BY name ASC`),
  ]);
  res.json({ terms, suppliers });
}));

merchandiseApRouter.post('/api/merchandise/payment-terms', requireAnyPerm(['merchandise.ap', 'create'], ['merchandise.ap', 'update'], ['merchandise', 'update']), wrap(async (req, res) => {
  const b = req.body || {};
  const code = String(b.code || '').trim().toUpperCase();
  if (!code) return res.status(400).json({ error: 'Vui lòng nhập Mã Payment Term (VD: 2T-10, 1T-30).' });
  await dbRun(`
    INSERT INTO payment_terms (code, payment_type, p1_pct, p1_days, p1_condition, p1_vn, p1_en, p2_pct, p2_days, p2_condition, p2_vn, p2_en, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(code) DO UPDATE SET
      payment_type=excluded.payment_type, p1_pct=excluded.p1_pct, p1_days=excluded.p1_days, p1_condition=excluded.p1_condition,
      p1_vn=excluded.p1_vn, p1_en=excluded.p1_en, p2_pct=excluded.p2_pct, p2_days=excluded.p2_days, p2_condition=excluded.p2_condition,
      p2_vn=excluded.p2_vn, p2_en=excluded.p2_en, updated_at=excluded.updated_at
  `, [
    code,
    String(b.payment_type || '1 TIME').trim(),
    num(b.p1_pct ?? 100), Math.max(0, Math.round(num(b.p1_days))), String(b.p1_condition || '').trim(),
    String(b.p1_vn || '').trim(), String(b.p1_en || '').trim(),
    num(b.p2_pct ?? 0), Math.max(0, Math.round(num(b.p2_days))), String(b.p2_condition || '').trim(),
    String(b.p2_vn || '').trim(), String(b.p2_en || '').trim(),
    getVnDateTime(),
  ]);
  clearServerCache({ keepRawAnalytics: true });
  await logAudit(req, 'UPSERT_PAYMENT_TERM', 'PAYMENT_TERM', code, `Lưu mã điều khoản thanh toán ${code}`);
  res.json({ ok: true, code });
}));

merchandiseApRouter.delete('/api/merchandise/payment-terms/:code', requireAnyPerm(['merchandise.ap', 'delete'], ['merchandise', 'delete']), wrap(async (req, res) => {
  const code = String(req.params.code || '').trim();
  await dbRun(`DELETE FROM payment_terms WHERE code = ?`, [code]);
  clearServerCache({ keepRawAnalytics: true });
  res.json({ ok: true });
}));

merchandiseApRouter.put('/api/merchandise/suppliers/:code/payment-term', requireAnyPerm(['merchandise.ap', 'update'], ['merchandise.suppliers', 'update'], ['merchandise', 'update']), wrap(async (req, res) => {
  const supCode = String(req.params.code || '').trim();
  const termCode = String(req.body?.payment_term_code || '').trim();
  await dbRun(`UPDATE partners SET payment_term_code = ? WHERE code = ?`, [termCode, supCode]);
  clearServerCache();
  await logAudit(req, 'ASSIGN_SUPPLIER_PAYMENT_TERM', 'PARTNER', supCode, `Gán Payment Term ${termCode || '—'} cho NCC ${supCode}`);
  res.json({ ok: true });
}));

merchandiseApRouter.post('/api/merchandise/ap-payments/create-pr', requireAnyPerm(['merchandise.ap', 'create'], ['merchandise.ap', 'update']), wrap(async (req, res) => {
  const ids = (Array.isArray(req.body?.payment_ids) ? req.body.payment_ids : []).map(Number).filter(Boolean);
  if (!ids.length) return res.status(400).json({ error: 'Vui lòng tick chọn ít nhất 1 đợt thanh toán để tạo Payment Request.' });
  const ph = ids.map(() => '?').join(',');
  const rows = await dbAll(`SELECT * FROM po_payments WHERE id IN (${ph}) ORDER BY id ASC`, ids);
  if (!rows.length) return res.status(404).json({ error: 'Không tìm thấy đợt thanh toán.' });

  const today = getVnIsoDate();
  const prNo = String(req.body?.pr_no || '').trim() || (await nextSeqDocNo('po_payments', 'pr_no', 'PR'));
  const submitDate = String(req.body?.submit_portal_date || today).trim();

  await dbBatch(rows.map(r => ({
    sql: `UPDATE po_payments SET pr_no = ?, pr_creation_date = ?, submit_portal_date = CASE WHEN COALESCE(submit_portal_date,'') = '' THEN ? ELSE submit_portal_date END, updated_at = ? WHERE id = ?`,
    args: [prNo, today, submitDate, getVnDateTime(), r.id],
  })));

  const first = rows[0];
  const partner = first.supplier_code
    ? await dbGet(`SELECT * FROM partners WHERE code = ?`, [first.supplier_code])
    : await dbGet(`SELECT * FROM partners WHERE legal_name = ? OR name = ? LIMIT 1`, [first.supplier_name, first.supplier_name]);
  const poNos = Array.from(new Set(rows.map(r => r.po_no).filter(Boolean)));
  const cloudNos = Array.from(new Set(rows.map(r => r.po_cloud_no).filter(Boolean)));
  const invNos = Array.from(new Set(rows.map(r => r.invoice_ref).filter(Boolean)));
  const totalAmount = Math.round(rows.reduce((s, r) => s + num(r.amount_vnd), 0));

  clearServerCache({ keepRawAnalytics: true });
  await logAudit(req, 'CREATE_PO_PR', 'PO_PAYMENT', prNo, `Tạo Payment Request ${prNo} cho ${poNos.join(', ')} (${totalAmount.toLocaleString('vi-VN')} đ)`);

  res.json({
    ok: true,
    pr: {
      pr_no: prNo,
      pr_date: today,
      employee_name: req.user?.full_name || 'Phạm Thị Thảo',
      department: 'Benom',
      supplier_name: partner?.legal_name || first.supplier_name,
      supplier_address: partner?.address || '',
      bank_account: partner?.bank_account || '',
      bank_name: partner?.bank_name || '',
      contract_no: partner?.contract_no || '',
      deadline: rows.map(r => r.due_date).filter(Boolean).sort()[0] || '',
      po_nos: poNos,
      cloud_nos: cloudNos,
      invoice_nos: invNos,
      total_amount: totalAmount,
      rows,
    },
  });
}));

