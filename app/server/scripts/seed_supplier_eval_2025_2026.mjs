import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { initDb, dbRun, dbBulkWrite, dbGet, dbAll } from '../db.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const UPLOAD_DIR = 'C:/Users/Admin/.gemini/antigravity/brain/d060e592-8e6d-49fd-abb5-528bbee1827f/.user_uploaded';
const SEED_OUT = path.resolve(__dirname, '../seeds/supplier_eval_2025_2026.json.gz');

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  const src = String(text || '').replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      continue;
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function parseNum(v) {
  const s = String(v ?? '').trim();
  if (!s || s === '-' || s === '#VALUE!' || s === '#N/A') return 0;
  const cleaned = s.replace(/,/g, '').replace(/%/g, '').trim();
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : 0;
}

function parseFlexDate(raw) {
  const s = String(raw || '').trim();
  if (!s) return { iso: '', month: 0 };
  // yyyymmdd
  if (/^\d{8}$/.test(s)) {
    const y = s.slice(0, 4);
    const m = s.slice(4, 6);
    const d = s.slice(6, 8);
    return { iso: `${y}-${m}-${d}`, month: Number(m) };
  }
  // dd/mm/yyyy or m/d/yyyy
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) {
    let a = Number(m[1]);
    let b = Number(m[2]);
    const y = Number(m[3]);
    // If first part > 12 it is definitely dd/mm/yyyy; otherwise US m/d/yyyy from Google Sheets export
    let month, day;
    if (a > 12) {
      day = a;
      month = b;
    } else if (b > 12) {
      month = a;
      day = b;
    } else {
      // Sheets default in these CSVs is m/d/yyyy (e.g. 7/7/2026, 4/21/2026, 12/8/2026)
      month = a;
      day = b;
    }
    const mm = String(month).padStart(2, '0');
    const dd = String(day).padStart(2, '0');
    return { iso: `${y}-${mm}-${dd}`, month };
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    return { iso: s, month: Number(s.slice(5, 7)) };
  }
  return { iso: '', month: 0 };
}

function readCsvFile(filename) {
  const full = path.join(UPLOAD_DIR, filename);
  return parseCsv(fs.readFileSync(full, 'utf8'));
}

async function main() {
  await initDb();

  // 1. Read SUPPLIER_SUMMARY to get canonical 27 supplier codes, names, and groups
  const summaryRows = readCsvFile('media_1798376084663_23430ebf.csv');
  const supplierMeta = new Map();
  const partnersSeed = [];
  for (let i = 1; i < summaryRows.length; i++) {
    const r = summaryRows[i];
    const code = String(r[0] || '').trim();
    const name = String(r[1] || '').trim();
    const group = String(r[2] || '').trim();
    if (!code || !/^\d+$/.test(code)) continue;
    supplierMeta.set(code, { code, name, group });
    partnersSeed.push({
      code,
      name,
      partner_type: group.toLowerCase().includes('factory') ? 'Supplier' : 'Supplier',
      category: group.toLowerCase().includes('factory') ? 'Factory / Manufacturer' : 'Trading / Wholeseller',
    });
  }

  // 2. Parse 2025 PO Ledger (Tổng hợp công nợ NCC 2025)
  const rows2025 = readCsvFile('media_1798376084602_172987d4.csv');
  const poLedger = [];
  let lastCode25 = '';
  let lastName25 = '';
  for (let i = 2; i < rows2025.length; i++) {
    const r = rows2025[i];
    const rawName = String(r[0] || '').trim();
    const rawCode = String(r[1] || '').trim();
    if (rawName.toLowerCase().startsWith('tổng') || rawName.toLowerCase().startsWith('total')) continue;
    const excl = parseNum(r[6]);
    const incl = parseNum(r[8]);
    const qty = parseNum(r[5]);
    const bnPo = String(r[10] || '').trim();
    const poCloud = String(r[3] || '').trim();
    const slipNo = String(r[4] || '').trim();
    const invNo = String(r[9] || '').trim();
    if (!rawCode && !poCloud && !bnPo && excl === 0 && incl === 0) continue;

    const code = /^\d+$/.test(rawCode) ? rawCode : lastCode25;
    const meta = supplierMeta.get(code);
    const name = meta?.name || rawName || lastName25;
    if (!code) continue;
    lastCode25 = code;
    lastName25 = name;

    const { iso, month } = parseFlexDate(r[2]);
    const isSample = /mẫu|sample/i.test(bnPo);
    const vatRate = String(r[7] || '8%').trim() || '8%';
    const computedIncl = incl > 0 ? incl : Math.round(excl * (1 + (parseNum(vatRate) || 8) / 100));

    poLedger.push({
      year: 2025,
      supplier_code: code,
      supplier_name: name,
      supplier_group: meta?.group || 'Trading / Wholeseller',
      order_date: iso,
      order_month: month,
      po_cloud_no: poCloud,
      purchase_slip_no: slipNo,
      bn_po_no: bnPo,
      po_type: isSample ? 'SAMPLE' : 'COMMERCIAL',
      total_qty: qty,
      amount_excl_vat: excl,
      vat_rate: vatRate,
      amount_incl_vat: computedIncl,
      invoice_date: '',
      invoice_no: invNo,
      payment_status: 'Đã thanh toán',
      notes: '',
      source: 'seed_2025',
    });
  }

  // 3. Parse 2026 PO Ledger (Tổng hợp công nợ NCC 2026 + cross-reference PO_DETAIL_2026 for SAMPLE flag)
  const poDetail26Rows = readCsvFile('media_1798376084557_5bf70456.csv');
  const sampleKeys26 = new Set();
  for (let i = 1; i < poDetail26Rows.length; i++) {
    const r = poDetail26Rows[i];
    const poTypeText = String(r[7] || '').trim();
    if (/mẫu|sample/i.test(poTypeText)) {
      const key = `${String(r[1] || '').trim()}|${String(r[4] || '').trim()}|${String(r[6] || '').trim()}`;
      sampleKeys26.add(key);
    }
  }

  const rows2026 = readCsvFile('media_1798376084614_2feb2744.csv');
  let lastCode26 = '';
  let lastName26 = '';
  for (let i = 1; i < rows2026.length; i++) {
    const r = rows2026[i];
    const rawName = String(r[0] || '').trim();
    const rawCode = String(r[1] || '').trim();
    if (rawName.toLowerCase().startsWith('tổng') || rawName.toLowerCase().startsWith('total')) continue;
    const poCloud = String(r[3] || '').trim();
    const slipNo = String(r[4] || '').trim();
    const qty = parseNum(r[5]);
    const excl = parseNum(r[6]);
    const vatRate = String(r[7] || '8%').trim() || '8%';
    const inclRaw = parseNum(r[8]);
    const invDate = parseFlexDate(r[9]).iso;
    const invNo = String(r[10] || '').trim();
    const bnPo = String(r[11] || '').trim();
    const statusRaw = String(r[12] || '').trim();

    if (!rawCode && !poCloud && !bnPo && excl === 0 && inclRaw === 0) continue;

    const code = /^\d+$/.test(rawCode) ? rawCode : lastCode26;
    const meta = supplierMeta.get(code);
    const name = meta?.name || rawName || lastName26;
    if (!code) continue;
    lastCode26 = code;
    lastName26 = name;

    const { iso, month } = parseFlexDate(r[2]);
    const sampleKey = `${code}|${poCloud}|${bnPo}`;
    const isSample = sampleKeys26.has(sampleKey) || /mẫu|sample/i.test(bnPo);
    const vatNum = parseNum(vatRate);
    const computedIncl = inclRaw > 0 ? inclRaw : Math.round(excl * (1 + (vatNum || 0) / 100));
    const isUnpaid = /chưa/i.test(statusRaw);
    const paymentStatus = isUnpaid ? 'Chưa thanh toán – chưa submit' : 'Đã thanh toán';

    poLedger.push({
      year: 2026,
      supplier_code: code,
      supplier_name: name,
      supplier_group: meta?.group || 'Trading / Wholeseller',
      order_date: iso,
      order_month: month,
      po_cloud_no: poCloud,
      purchase_slip_no: slipNo,
      bn_po_no: bnPo,
      po_type: isSample ? 'SAMPLE' : 'COMMERCIAL',
      total_qty: qty,
      amount_excl_vat: excl,
      vat_rate: vatRate,
      amount_incl_vat: computedIncl,
      invoice_date: invDate,
      invoice_no: invNo,
      payment_status: paymentStatus,
      notes: statusRaw,
      source: 'seed_2026',
    });
  }

  // 4. Parse Cloud Purchase Receipts (3001 + 9005)
  const cloudReceipts = [];
  const seenDedup = new Set();
  for (const fname of ['media_1798376084608_4cdaf06f.csv', 'media_1798376084580_556d1b91.csv']) {
    const rows = readCsvFile(fname);
    for (let i = 1; i < rows.length; i++) {
      const r = rows[i];
      const storeCode = String(r[0] || '').trim();
      const poNo = String(r[2] || '').trim();
      const supCode = String(r[4] || '').trim();
      if (!storeCode || !poNo || !supCode) continue;
      const purchaseSlipNo = String(r[8] || '').trim();
      const adjustSlipNo = String(r[9] || '').trim();
      const poLineNo = String(r[11] || '').trim();
      const barcode = String(r[12] || '').trim();
      const dedupKey = `${storeCode}|${poNo}|${purchaseSlipNo}|${adjustSlipNo}|${poLineNo}|${barcode}`;
      if (seenDedup.has(dedupKey)) continue;
      seenDedup.add(dedupKey);
      cloudReceipts.push({
        store_code: storeCode,
        store_name: String(r[1] || '').trim(),
        po_no: poNo,
        order_date: parseFlexDate(r[3]).iso,
        supplier_code: supCode,
        supplier_name: String(r[5] || '').trim(),
        purchased_date: parseFlexDate(r[6]).iso,
        purchase_record_date: parseFlexDate(r[7]).iso,
        purchase_slip_no: purchaseSlipNo,
        adjust_slip_no: adjustSlipNo,
        purchase_slip_line_no: String(r[10] || '').trim(),
        po_line_no: poLineNo,
        barcode,
        item_code: String(r[13] || '').trim(),
        item_name: String(r[14] || '').trim(),
        purchased_qty: parseNum(r[15]),
        purchase_unit_price: parseNum(r[16]),
        purchased_amount: parseNum(r[17]),
        link_iv_no: String(r[18] || '').trim(),
        invoice_qty: parseNum(r[19]),
        invoice_unit_price: parseNum(r[20]),
        invoice_amount: parseNum(r[21]),
        dedup_key: dedupKey,
      });
    }
  }

  // 5. Parse SKU Sales & Inventory Baseline (Trading + Factory — keeping 100820 and 100523 separate!)
  const skuMap = new Map();
  const skuFiles = [
    { file: 'media_1798376084557_ed304b38.csv', group: 'Trading / Wholeseller' },
    { file: 'media_1798376084558_2e6aadf8.csv', group: 'Factory / Manufacturer' },
  ];
  for (const { file, group } of skuFiles) {
    const rows = readCsvFile(file);
    for (let i = 1; i < rows.length; i++) {
      const r = rows[i];
      const supCode = String(r[1] || '').trim();
      const supName = String(r[2] || '').trim();
      const barcodeN = String(r[6] || r[4] || r[5] || '').trim();
      if (!supCode || !/^\d+$/.test(supCode) || !barcodeN) continue;
      const key = `${supCode}|${barcodeN}`;
      const existing = skuMap.get(key);
      const rowObj = {
        supplier_code: supCode,
        supplier_name: supplierMeta.get(supCode)?.name || supName,
        supplier_group: supplierMeta.get(supCode)?.group || group,
        sample_code: String(r[3] || '').trim(),
        current_barcode: String(r[4] || '').trim(),
        new_barcode: String(r[5] || '').trim(),
        barcode_n: barcodeN,
        product_name: String(r[7] || '').trim(),
        qty_m1: parseNum(r[8]),
        qty_m2: parseNum(r[9]),
        qty_m3: parseNum(r[10]),
        qty_m4: parseNum(r[11]),
        qty_m5: parseNum(r[12]),
        qty_m6: parseNum(r[13]),
        qty_m7: parseNum(r[14]),
        qty_m8: parseNum(r[15]),
        qty_m9: parseNum(r[16]),
        qty_m10: parseNum(r[17]),
        qty_m11: parseNum(r[18]),
        qty_m12: parseNum(r[19]),
        qty_total: parseNum(r[20]),
        rev_excl_vat: parseNum(r[21]),
        inv_qty_3001: parseNum(r[22]),
        inv_qty_9005: parseNum(r[23]),
        inv_qty_total: parseNum(r[24]),
        inv_cost_3001: parseNum(r[25]),
        inv_cost_9005: parseNum(r[26]),
        inv_cost_total: parseNum(r[27]),
      };
      if (!existing) {
        skuMap.set(key, rowObj);
      } else {
        for (let m = 1; m <= 12; m++) existing[`qty_m${m}`] += rowObj[`qty_m${m}`];
        existing.qty_total += rowObj.qty_total;
        existing.rev_excl_vat += rowObj.rev_excl_vat;
        existing.inv_qty_3001 += rowObj.inv_qty_3001;
        existing.inv_qty_9005 += rowObj.inv_qty_9005;
        existing.inv_qty_total += rowObj.inv_qty_total;
        existing.inv_cost_3001 += rowObj.inv_cost_3001;
        existing.inv_cost_9005 += rowObj.inv_cost_9005;
        existing.inv_cost_total += rowObj.inv_cost_total;
      }
    }
  }
  const skuBaseline = Array.from(skuMap.values());

  // 6. Write compressed seed file for Turso Cloud / Render auto-seeding
  fs.mkdirSync(path.dirname(SEED_OUT), { recursive: true });
  const seedPayload = {
    generated_at: new Date().toISOString(),
    partners: partnersSeed,
    po_ledger: poLedger,
    cloud_receipts: cloudReceipts,
    sku_baseline: skuBaseline,
  };
  fs.writeFileSync(SEED_OUT, zlib.gzipSync(Buffer.from(JSON.stringify(seedPayload), 'utf8'), { level: 9 }));

  // 7. Apply to local DB cleanly (idempotent refresh)
  await dbBulkWrite(
    'partners',
    ['code', 'name', 'partner_type', 'category'],
    partnersSeed.map(p => [p.code, p.name, p.partner_type, p.category]),
    { mode: 'INSERT OR IGNORE' }
  );

  await dbRun(`DELETE FROM supplier_po_ledger WHERE source IN ('seed_2025', 'seed_2026', 'seed_2025_2026')`);
  await dbBulkWrite(
    'supplier_po_ledger',
    ['year', 'supplier_code', 'supplier_name', 'supplier_group', 'order_date', 'order_month', 'po_cloud_no', 'purchase_slip_no', 'bn_po_no', 'po_type', 'total_qty', 'amount_excl_vat', 'vat_rate', 'amount_incl_vat', 'invoice_date', 'invoice_no', 'payment_status', 'notes', 'source'],
    poLedger.map(r => [r.year, r.supplier_code, r.supplier_name, r.supplier_group, r.order_date, r.order_month, r.po_cloud_no, r.purchase_slip_no, r.bn_po_no, r.po_type, r.total_qty, r.amount_excl_vat, r.vat_rate, r.amount_incl_vat, r.invoice_date, r.invoice_no, r.payment_status, r.notes, r.source])
  );

  await dbBulkWrite(
    'supplier_cloud_receipts',
    ['store_code', 'store_name', 'po_no', 'order_date', 'supplier_code', 'supplier_name', 'purchased_date', 'purchase_record_date', 'purchase_slip_no', 'adjust_slip_no', 'purchase_slip_line_no', 'po_line_no', 'barcode', 'item_code', 'item_name', 'purchased_qty', 'purchase_unit_price', 'purchased_amount', 'link_iv_no', 'invoice_qty', 'invoice_unit_price', 'invoice_amount', 'dedup_key'],
    cloudReceipts.map(r => [r.store_code, r.store_name, r.po_no, r.order_date, r.supplier_code, r.supplier_name, r.purchased_date, r.purchase_record_date, r.purchase_slip_no, r.adjust_slip_no, r.purchase_slip_line_no, r.po_line_no, r.barcode, r.item_code, r.item_name, r.purchased_qty, r.purchase_unit_price, r.purchased_amount, r.link_iv_no, r.invoice_qty, r.invoice_unit_price, r.invoice_amount, r.dedup_key]),
    { mode: 'INSERT OR IGNORE' }
  );

  await dbBulkWrite(
    'supplier_sku_baseline',
    ['supplier_code', 'supplier_name', 'supplier_group', 'sample_code', 'current_barcode', 'new_barcode', 'barcode_n', 'product_name', 'qty_m1', 'qty_m2', 'qty_m3', 'qty_m4', 'qty_m5', 'qty_m6', 'qty_m7', 'qty_m8', 'qty_m9', 'qty_m10', 'qty_m11', 'qty_m12', 'qty_total', 'rev_excl_vat', 'inv_qty_3001', 'inv_qty_9005', 'inv_qty_total', 'inv_cost_3001', 'inv_cost_9005', 'inv_cost_total'],
    skuBaseline.map(r => [r.supplier_code, r.supplier_name, r.supplier_group, r.sample_code, r.current_barcode, r.new_barcode, r.barcode_n, r.product_name, r.qty_m1, r.qty_m2, r.qty_m3, r.qty_m4, r.qty_m5, r.qty_m6, r.qty_m7, r.qty_m8, r.qty_m9, r.qty_m10, r.qty_m11, r.qty_m12, r.qty_total, r.rev_excl_vat, r.inv_qty_3001, r.inv_qty_9005, r.inv_qty_total, r.inv_cost_3001, r.inv_cost_9005, r.inv_cost_total]),
    { mode: 'INSERT OR REPLACE' }
  );

  await dbRun(`INSERT OR REPLACE INTO schema_meta (key, value) VALUES ('supplier_eval_2025_2026_v1', datetime('now', '+7 hours'))`);

  // 8. Verification report
  const v25 = await dbGet(`SELECT COUNT(*) as cnt, COUNT(DISTINCT supplier_code) as sups, SUM(amount_excl_vat) as excl, SUM(amount_incl_vat) as incl, SUM(CASE WHEN po_type='SAMPLE' THEN 1 ELSE 0 END) as samples FROM supplier_po_ledger WHERE year = 2025`);
  const v26 = await dbGet(`SELECT COUNT(*) as cnt, COUNT(DISTINCT supplier_code) as sups, SUM(amount_excl_vat) as excl, SUM(CASE WHEN payment_status='Đã thanh toán' THEN amount_incl_vat ELSE 0 END) as paid, SUM(CASE WHEN payment_status!='Đã thanh toán' THEN amount_incl_vat ELSE 0 END) as unpaid, SUM(CASE WHEN po_type='SAMPLE' THEN 1 ELSE 0 END) as samples FROM supplier_po_ledger WHERE year = 2026`);
  const vSku = await dbGet(`SELECT COUNT(*) as cnt, COUNT(DISTINCT supplier_code) as sups, SUM(qty_total) as qty, SUM(rev_excl_vat) as rev, SUM(inv_qty_total) as inv_qty, SUM(inv_cost_total) as inv_cost FROM supplier_sku_baseline`);
  const vRec = await dbGet(`SELECT COUNT(*) as cnt, SUM(CASE WHEN store_code='3001' THEN 1 ELSE 0 END) as c3001, SUM(CASE WHEN store_code='9005' THEN 1 ELSE 0 END) as c9005 FROM supplier_cloud_receipts`);

  console.log('=== SEED VERIFICATION ===');
  console.log('Seed gzip size:', (fs.statSync(SEED_OUT).size / 1024).toFixed(1), 'KB');
  console.log('2025 PO Ledger:', v25);
  console.log('2026 PO Ledger:', v26);
  console.log('Cloud Receipts:', vRec);
  console.log('SKU Baseline:', vSku);
  console.log('100820 vs 100523 check:', await dbAll(`SELECT supplier_code, supplier_name, COUNT(*) as skus, ROUND(SUM(rev_excl_vat)) as rev FROM supplier_sku_baseline WHERE supplier_code IN ('100820', '100523') GROUP BY supplier_code`));
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
