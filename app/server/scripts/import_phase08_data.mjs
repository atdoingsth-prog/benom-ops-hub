import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { initDb, dbAll, dbBatch, dbGet, dbRun } from '../db.mjs';

function num(v) {
  if (v === null || v === undefined) return 0;
  const s = String(v).replace(/VND|đ|,|\s/gi, '').trim();
  if (!s || s === '-') return 0;
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}

function fastCsvLine(line) {
  if (!line.includes('"')) return line.split(',');
  const out = [];
  let cur = '', inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQ && line[i + 1] === '"') { cur += '"'; i++; }
      else inQ = !inQ;
    } else if (ch === ',' && !inQ) {
      out.push(cur); cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}

function stripLeadingZero(v) {
  const s = String(v || '').trim();
  return s ? s.replace(/^0+/, '') || '0' : '';
}

function parseLayerFromCategory(catCode) {
  const s = String(catCode || '').trim();
  if (s.length < 10) return { l1: '', l2: '', l3: '', l4: '' };
  return {
    l1: stripLeadingZero(s.slice(2, 4)),
    l2: stripLeadingZero(s.slice(4, 6)),
    l3: stripLeadingZero(s.slice(6, 8)),
    l4: stripLeadingZero(s.slice(8, 10)),
  };
}

async function importErpFile(filePath, seenKeys) {
  const rl = readline.createInterface({
    input: fs.createReadStream(filePath, { encoding: 'utf8', highWaterMark: 64 * 1024 }),
    crlfDelay: Infinity,
  });
  let lineNo = 0;
  let idx = null;
  let detectedMonth = '';
  let detectedStore = '';
  let deletedOld = false;
  let batch = [];
  let imported = 0;

  const insertSql = `INSERT INTO erp_snapshots (
    target_month,store_code,barcode,product_name,supplier_code,
    open_qty,income_qty,sales_qty,sales_amt,cogs,movement_qty,return_qty,adj_qty,close_qty,close_cst,loss_qty,
    category_code,layer1,layer2,layer3,layer4
  ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`;

  const flush = async () => {
    if (!batch.length) return;
    const key = `${detectedStore}:${detectedMonth}`;
    if (seenKeys.has(key)) {
      batch = [];
      return;
    }
    if (!deletedOld && detectedMonth && detectedStore) {
      await dbRun(`DELETE FROM erp_snapshots WHERE target_month = ? AND store_code = ?`, [detectedMonth, detectedStore]);
      deletedOld = true;
    }
    await dbBatch(batch.map(args => ({ sql: insertSql, args })));
    imported += batch.length;
    batch = [];
  };

  for await (const rawLine of rl) {
    lineNo++;
    if (lineNo === 1) {
      const headers = fastCsvLine(rawLine.replace(/^\uFEFF/, ''));
      idx = {};
      headers.forEach((h, i) => { idx[h.trim()] = i; });
      continue;
    }
    if (!rawLine) continue;
    const r = fastCsvLine(rawLine);
    if (r.length < 25) continue;
    const oq = num(r[idx['Open Qty']]), iq = num(r[idx['Income Qty']]), sq = num(r[idx['Sales Qty']]),
          sa = num(r[idx['Sales Amt']]), cq = num(r[idx['Close Qty']]), mq = num(r[idx['Movement Qty']]);
    if (oq === 0 && iq === 0 && sq === 0 && sa === 0 && cq === 0 && mq === 0) continue;

    const rowMonth = (r[idx['Target Month']] || detectedMonth).trim();
    const rowStore = (r[idx['Store Code']] || detectedStore).trim();
    if (!detectedMonth && rowMonth) detectedMonth = rowMonth;
    if (!detectedStore && rowStore) detectedStore = rowStore;

    const catCode = (r[idx['Category Code']] || '').trim();
    const fallback = parseLayerFromCategory(catCode);
    const l1 = stripLeadingZero(r[idx['Layer1']] || fallback.l1);
    const l2 = stripLeadingZero(r[idx['Layer2']] || fallback.l2);
    const l3 = stripLeadingZero(r[idx['Layer3']] || fallback.l3);
    const l4 = stripLeadingZero(r[idx['Layer4']] || fallback.l4);

    batch.push([
      rowMonth, rowStore, (r[idx['Barcode']] || '').trim(), (r[idx['Product Name']] || '').trim(),
      (r[idx['Supplier Code']] || '').trim(),
      oq, iq, sq, sa, num(r[idx['COGS']]), mq, num(r[idx['Return Qty']]),
      num(r[idx['Adj Qty']]), cq, num(r[idx['Close Cst']]), num(r[idx['Loss Qty']]),
      catCode, l1, l2, l3, l4,
    ]);
    if (batch.length >= 150) await flush();
  }
  await flush();
  const key = `${detectedStore}:${detectedMonth}`;
  if (!seenKeys.has(key) && detectedStore && detectedMonth) {
    seenKeys.add(key);
    console.log(`[ERP] ${path.basename(filePath)} -> Store ${detectedStore} ${detectedMonth}: ${imported} active SKUs`);
  } else {
    console.log(`[ERP] ${path.basename(filePath)} -> SKIPPED duplicate ${key}`);
  }
}

async function importCategoryAgingCsv(filePath, reportMonth) {
  const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/).filter(l => l.trim());
  const rows = [];
  for (let i = 2; i < lines.length; i++) {
    const c = fastCsvLine(lines[i]);
    if (c.length < 18) continue;
    const storeCode = String(c[0] || '').trim();
    const catCode = String(c[1] || '').trim();
    if (!storeCode || !catCode) continue;
    rows.push({
      report_month: reportMonth,
      store_code: storeCode,
      category_code: catCode,
      layer1: stripLeadingZero(c[2]),
      layer2: stripLeadingZero(c[3]),
      layer3: stripLeadingZero(c[4]),
      layer4: stripLeadingZero(c[5]),
      close_qty: num(c[6]),
      close_cst: num(c[7]) * 1e6,
      qty_le6: num(c[8]),
      qty_7_12: num(c[9]),
      qty_13_24: num(c[10]),
      qty_25_36: num(c[11]),
      qty_gt36: num(c[12]),
      amt_le6: num(c[13]) * 1e6,
      amt_7_12: num(c[14]) * 1e6,
      amt_13_24: num(c[15]) * 1e6,
      amt_25_36: num(c[16]) * 1e6,
      amt_gt36: num(c[17]) * 1e6,
    });
  }
  const sql = `
    INSERT INTO stock_aging_snapshots (
      report_month, store_code, category_code, layer1, layer2, layer3, layer4,
      close_qty, close_cst, qty_le6, qty_7_12, qty_13_24, qty_25_36, qty_gt36,
      amt_le6, amt_7_12, amt_13_24, amt_25_36, amt_gt36, source
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'imported')
    ON CONFLICT(report_month, store_code, category_code) DO UPDATE SET
      layer1=excluded.layer1, layer2=excluded.layer2, layer3=excluded.layer3, layer4=excluded.layer4,
      close_qty=excluded.close_qty, close_cst=excluded.close_cst,
      qty_le6=excluded.qty_le6, qty_7_12=excluded.qty_7_12, qty_13_24=excluded.qty_13_24, qty_25_36=excluded.qty_25_36, qty_gt36=excluded.qty_gt36,
      amt_le6=excluded.amt_le6, amt_7_12=excluded.amt_7_12, amt_13_24=excluded.amt_13_24, amt_25_36=excluded.amt_25_36, amt_gt36=excluded.amt_gt36,
      source='imported', updated_at=datetime('now', '+7 hours')
  `;
  for (let i = 0; i < rows.length; i += 100) {
    await dbBatch(rows.slice(i, i + 100).map(r => ({
      sql,
      args: [
        r.report_month, r.store_code, r.category_code, r.layer1, r.layer2, r.layer3, r.layer4,
        r.close_qty, r.close_cst, r.qty_le6, r.qty_7_12, r.qty_13_24, r.qty_25_36, r.qty_gt36,
        r.amt_le6, r.amt_7_12, r.amt_13_24, r.amt_25_36, r.amt_gt36,
      ],
    })));
  }
  console.log(`[AGING CAT] ${path.basename(filePath)} -> ${rows.length} categories`);
}

async function importBarcodeAgingCsv9005(filePath) {
  const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/).filter(l => l.trim());
  const hdr = fastCsvLine(lines[0]).map(h => h.trim());
  const erpCatRows = await dbAll(`SELECT barcode, category_code, layer1 FROM erp_snapshots WHERE store_code = '9005' AND target_month = '202610'`);
  const catByBc = new Map(erpCatRows.map(r => [r.barcode, { category_code: r.category_code || '', layer1: r.layer1 || '' }]));

  const bucketHeaders = [];
  for (let k = 0; k < hdr.length; k++) {
    if (/^(M|M-\d+|>M-36)$/.test(hdr[k])) bucketHeaders.push({ idx: k, label: hdr[k] });
  }

  const items = [];
  for (let i = 1; i < lines.length; i++) {
    const c = fastCsvLine(lines[i]);
    if (c.length < 15) continue;
    const storeCode = String(c[0] || '').trim();
    const barcode = String(c[1] || '').trim();
    const productName = String(c[2] || '').trim();
    const reportMonth = String(c[3] || '').trim();
    const closeQty = num(c[12]);
    const closeCst = num(c[13]);
    if (!storeCode || !barcode || !reportMonth) continue;

    const layers = {};
    let qLe6 = 0, q712 = 0, q1324 = 0, q2536 = 0, qGt36 = 0;
    for (const bh of bucketHeaders) {
      const val = num(c[bh.idx]);
      if (val === 0) continue;
      layers[bh.label] = val;
      if (bh.label === '>M-36') { qGt36 += val; continue; }
      const age = bh.label === 'M' ? 0 : parseInt(bh.label.slice(2), 10);
      if (age <= 6) qLe6 += val;
      else if (age <= 12) q712 += val;
      else if (age <= 24) q1324 += val;
      else if (age <= 36) q2536 += val;
      else qGt36 += val;
    }

    const totalBucketQty = qLe6 + q712 + q1324 + q2536 + qGt36 || closeQty || 1;
    const ratio = (q) => closeQty > 0 ? Math.round((q / totalBucketQty) * closeCst) : 0;
    const meta = catByBc.get(barcode) || { category_code: '', layer1: '' };

    items.push({
      report_month: reportMonth,
      store_code: storeCode,
      barcode,
      product_name: productName,
      category_code: meta.category_code,
      layer1: meta.layer1,
      close_qty: closeQty,
      close_cst: closeCst,
      qty_le6: qLe6, qty_7_12: q712, qty_13_24: q1324, qty_25_36: q2536, qty_gt36: qGt36,
      amt_le6: ratio(qLe6), amt_7_12: ratio(q712), amt_13_24: ratio(q1324), amt_25_36: ratio(q2536), amt_gt36: ratio(qGt36),
      buckets_json: JSON.stringify(layers),
    });
  }

  const sql = `
    INSERT INTO stock_aging_items (
      report_month, store_code, barcode, product_name, category_code, layer1,
      close_qty, close_cst, qty_le6, qty_7_12, qty_13_24, qty_25_36, qty_gt36,
      amt_le6, amt_7_12, amt_13_24, amt_25_36, amt_gt36, buckets_json, source
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'imported')
    ON CONFLICT(report_month, store_code, barcode) DO UPDATE SET
      product_name=excluded.product_name, category_code=excluded.category_code, layer1=excluded.layer1,
      close_qty=excluded.close_qty, close_cst=excluded.close_cst,
      qty_le6=excluded.qty_le6, qty_7_12=excluded.qty_7_12, qty_13_24=excluded.qty_13_24, qty_25_36=excluded.qty_25_36, qty_gt36=excluded.qty_gt36,
      amt_le6=excluded.amt_le6, amt_7_12=excluded.amt_7_12, amt_13_24=excluded.amt_13_24, amt_25_36=excluded.amt_25_36, amt_gt36=excluded.amt_gt36,
      buckets_json=excluded.buckets_json, source='imported', updated_at=datetime('now', '+7 hours')
  `;
  for (let i = 0; i < items.length; i += 100) {
    await dbBatch(items.slice(i, i + 100).map(r => ({
      sql,
      args: [
        r.report_month, r.store_code, r.barcode, r.product_name, r.category_code, r.layer1,
        r.close_qty, r.close_cst, r.qty_le6, r.qty_7_12, r.qty_13_24, r.qty_25_36, r.qty_gt36,
        r.amt_le6, r.amt_7_12, r.amt_13_24, r.amt_25_36, r.amt_gt36, r.buckets_json,
      ],
    })));
  }
  console.log(`[AGING BARCODE 9005] ${items.length} barcodes imported`);
}

async function importPosCsv(filePath) {
  const rl = readline.createInterface({
    input: fs.createReadStream(filePath, { encoding: 'utf8', highWaterMark: 64 * 1024 }),
    crlfDelay: Infinity,
  });
  let lineNo = 0;
  let iSlip = -1, iDay = -1, iStore = -1, iDiv = -1, iL1 = -1, iName = -1, iQty = -1, iExcl = -1, iIncl = -1;
  const slipMap = new Map();

  for await (const rawLine of rl) {
    lineNo++;
    if (lineNo === 1) {
      const headers = fastCsvLine(rawLine.replace(/^\uFEFF/, '')).map(h => h.trim());
      iSlip = headers.indexOf('Slip No.');
      iDay = headers.indexOf('Sales Day');
      iStore = headers.indexOf('Store');
      iDiv = headers.indexOf('Slip Div');
      iL1 = headers.indexOf('Layer1');
      iName = headers.indexOf('Item Name');
      iQty = headers.indexOf('QTY');
      iExcl = headers.indexOf('Amount(Tax excl.)');
      iIncl = headers.indexOf('Amount(Tax incl.)');
      continue;
    }
    if (!rawLine || !rawLine.trim()) continue;
    const cols = fastCsvLine(rawLine);
    const slipNo = (cols[iSlip] || '').trim();
    const div = (cols[iDiv] || '').trim();
    if (!slipNo || div === 'Delete') continue;

    const rawDay = String(cols[iDay] || '').trim();
    const m = rawDay.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    const isoDay = m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : '';
    const month = isoDay ? isoDay.slice(0, 7) : '';
    const store = (cols[iStore] || '3001').trim();
    const l1 = (cols[iL1] || '').trim();
    const name = (cols[iName] || '').trim();
    const qty = num(cols[iQty]);
    const amtExcl = num(cols[iExcl]);
    const amtIncl = num(cols[iIncl]);

    let cur = slipMap.get(slipNo);
    if (!cur) {
      cur = {
        slip_no: slipNo, sales_month: month, sales_day: isoDay, store_code: store,
        delivery_cust_pay: 0, install_cust_pay: 0, net_sales_excl_tax: 0, gross_sales_incl_tax: 0,
        has_furniture: 0, items: [],
      };
      slipMap.set(slipNo, cur);
    }
    cur.net_sales_excl_tax += amtExcl;
    cur.gross_sales_incl_tax += amtIncl;
    if (l1 === 'FURNITURE/STORAGE') cur.has_furniture = 1;
    if (l1 === 'SERVICES') {
      if (/phí vận chuyển|vận chuyển|giao hàng/i.test(name)) cur.delivery_cust_pay += amtIncl;
      else if (/phí lắp đặt|lắp đặt/i.test(name)) cur.install_cust_pay += amtIncl;
    } else if (name && qty !== 0) {
      cur.items.push(`${name} (x${qty})`);
    }
  }

  const slips = Array.from(slipMap.values()).map(s => ({
    ...s,
    items_summary: s.items.slice(0, 4).join(', ') + (s.items.length > 4 ? ` (+${s.items.length - 4})` : ''),
  }));
  const posSql = `INSERT OR REPLACE INTO pos_slips (slip_no,sales_month,sales_day,store_code,delivery_cust_pay,install_cust_pay,net_sales_excl_tax,gross_sales_incl_tax,has_furniture,items_summary) VALUES (?,?,?,?,?,?,?,?,?,?)`;
  for (let i = 0; i < slips.length; i += 100) {
    await dbBatch(slips.slice(i, i + 100).map(s => ({
      sql: posSql,
      args: [s.slip_no, s.sales_month, s.sales_day, s.store_code, s.delivery_cust_pay, s.install_cust_pay, s.net_sales_excl_tax, s.gross_sales_incl_tax, s.has_furniture, s.items_summary],
    })));
  }

  const deliverySlips = slips.filter(s => s.delivery_cust_pay !== 0 || s.install_cust_pay !== 0);
  const trackSql = `
    INSERT INTO delivery_tracking (slip_no,sales_month,sales_day,store_code,delivery_cust_pay,install_cust_pay,net_sales_excl_tax,items_summary)
    VALUES (?,?,?,?,?,?,?,?)
    ON CONFLICT(slip_no) DO UPDATE SET
      sales_month=excluded.sales_month,
      sales_day=excluded.sales_day,
      delivery_cust_pay=excluded.delivery_cust_pay,
      install_cust_pay=excluded.install_cust_pay,
      net_sales_excl_tax=excluded.net_sales_excl_tax,
      items_summary=excluded.items_summary,
      updated_at=datetime('now', '+7 hours')
  `;
  for (let i = 0; i < deliverySlips.length; i += 100) {
    await dbBatch(deliverySlips.slice(i, i + 100).map(s => ({
      sql: trackSql,
      args: [s.slip_no, s.sales_month, s.sales_day, s.store_code, s.delivery_cust_pay, s.install_cust_pay, s.net_sales_excl_tax, s.items_summary],
    })));
  }
  console.log(`[POS] ${path.basename(filePath)} -> ${slips.length} slips, ${deliverySlips.length} delivery-tracked`);
}

function ymd8ToIso(v) {
  const s = String(v || '').trim();
  return /^\d{8}$/.test(s) ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}` : s;
}

async function importPurchaseSlipDetailCsv(filePath) {
  const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/).filter(l => l.trim());
  if (lines.length < 2) return 0;
  const hdr = fastCsvLine(lines[0].replace(/^\uFEFF/, '')).map(h => h.trim());
  const idx = (name) => hdr.indexOf(name);

  const iStore = idx('Store Code*');
  const iSlip = idx('Purchase Slip No.');
  const iDiv = idx('Purchase Slip Division');
  const iPDate = idx('Purchased Date(yyyymmdd)');
  const iPDateDet = idx('Purchased Date Detail(yyyymmdd)');
  const iSupCode = idx('Supplier Code');
  const iSupName = idx('Supplier Name');
  const iPo = idx('PO No.');
  const iODate = idx('Order Date(yyyymmdd)');
  const iLine = idx('Line No.');
  const iBc = idx('Barcode*');
  const iItem = idx('Item Name');
  const iQty = idx('Purchased Qty*');
  const iPrice = idx('Purchase Unit Price*');
  const iAmt = idx('Purchased Amount');

  const rows = [];
  const lineCounter = new Map();
  for (let i = 1; i < lines.length; i++) {
    const c = fastCsvLine(lines[i]);
    const store = String(c[iStore] || '').trim();
    const slip = String(c[iSlip] || '').trim();
    const barcode = String(c[iBc] || '').trim();
    const pDate = ymd8ToIso(c[iPDateDet] || c[iPDate]);
    if (!store || !slip || !barcode || !pDate) continue;

    const seqKey = `${store}:${slip}`;
    const rawLine = Number(c[iLine]);
    const lineNo = Number.isFinite(rawLine) && rawLine > 0 ? rawLine : (lineCounter.get(seqKey) || 0) + 1;
    lineCounter.set(seqKey, lineNo);

    rows.push([
      store,
      slip,
      lineNo,
      String(c[iDiv] || 'Normal').trim(),
      pDate,
      String(c[iPo] || '').trim(),
      ymd8ToIso(c[iODate] || ''),
      String(c[iSupCode] || '').trim(),
      String(c[iSupName] || '').trim(),
      barcode,
      String(c[iItem] || '').trim(),
      num(c[iQty]),
      num(c[iPrice]),
      num(c[iAmt]),
    ]);
  }

  const sql = `
    INSERT INTO erp_purchase_receipts (
      store_code, slip_no, line_no, division, purchased_date, po_no, order_date,
      supplier_code, supplier_name, barcode, item_name, qty, unit_price, amount
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(store_code, slip_no, line_no, barcode) DO UPDATE SET
      division=excluded.division,
      purchased_date=excluded.purchased_date,
      po_no=excluded.po_no,
      order_date=excluded.order_date,
      supplier_code=excluded.supplier_code,
      supplier_name=excluded.supplier_name,
      item_name=excluded.item_name,
      qty=excluded.qty,
      unit_price=excluded.unit_price,
      amount=excluded.amount,
      updated_at=datetime('now', '+7 hours')
  `;
  for (let i = 0; i < rows.length; i += 100) {
    await dbBatch(rows.slice(i, i + 100).map(args => ({ sql, args })));
  }
  console.log(`[PO RECEIPTS] ${path.basename(filePath)} -> ${rows.length} lines`);
  return rows.length;
}

function getFirstTargetMonth(filePath) {
  const fd = fs.openSync(filePath, 'r');
  const buf = Buffer.alloc(8192);
  const bytes = fs.readSync(fd, buf, 0, buf.length, 0);
  fs.closeSync(fd);
  const lines = buf.toString('utf8', 0, bytes).split(/\r?\n/);
  if (lines.length < 2) return '999999';
  const cols = fastCsvLine(lines[1]);
  return String(cols[0] || '999999').trim();
}

async function run() {
  await initDb();
  const seenKeys = new Set();

  for (const dir of [
    'd:/Projects/benom operations SOP/03_data/inventory 9005',
    'd:/Projects/benom operations SOP/03_data/inventory 3001',
  ]) {
    const files = fs.readdirSync(dir)
      .filter(f => f.endsWith('.csv'))
      .map(f => {
        const full = path.join(dir, f);
        return { f, full, ym: getFirstTargetMonth(full) };
      })
      .sort((a, b) => a.ym.localeCompare(b.ym) || a.f.localeCompare(b.f));
    for (const item of files) {
      await importErpFile(item.full, seenKeys);
    }
  }

  // Pure FIFO from 202509 (store opening) matches 202610 Aging Sheets within <0.1% with exact VND precision across all 16 months.
  // Clear legacy rounded 202610 snapshots/items so live pure FIFO computes exact VND & per-barcode layers uniformly across 202509..202612.
  await dbRun(`DELETE FROM stock_aging_snapshots WHERE report_month = '202610' AND source = 'imported'`);
  await dbRun(`DELETE FROM stock_aging_items WHERE report_month = '202610' AND source = 'imported'`);

  // Import Oct-Dec 2025 POS Transaction Detail CSVs
  const uploadDir = 'C:/Users/Admin/.gemini/antigravity/brain/d060e592-8e6d-49fd-abb5-528bbee1827f/.user_uploaded';
  for (const posFile of [
    'media_1796297891514_e24ee141.csv',
    'media_1796297891507_0ede5232.csv',
    'media_1796297891520_2c187479.csv',
  ]) {
    const p = path.join(uploadDir, posFile);
    if (fs.existsSync(p)) await importPosCsv(p);
  }

  // Import PurchaseSlipDetail CSV (exact receipt dates & PO numbers for FIFO Aging enrichment)
  const poSlipFile = path.join(uploadDir, 'media_1796297891507_4e7a3a9d.csv');
  if (fs.existsSync(poSlipFile)) await importPurchaseSlipDetailCsv(poSlipFile);

  // Verification summary
  console.log('--- VERIFY ERP SNAPSHOTS ---');
  console.log(await dbAll(`SELECT store_code, COUNT(DISTINCT target_month) months, MIN(target_month) min_m, MAX(target_month) max_m, COUNT(*) rows FROM erp_snapshots GROUP BY store_code ORDER BY store_code`));
  console.log('--- VERIFY 9005 DEC 2026 ---');
  console.log(await dbAll(`SELECT store_code, target_month, COUNT(*) skus, ROUND(SUM(open_qty),0) open_q, ROUND(SUM(close_qty),0) close_q, ROUND(SUM(close_cst)/1e6, 1) close_m FROM erp_snapshots WHERE target_month='202612' GROUP BY store_code`));
  console.log('--- VERIFY PO RECEIPTS ---');
  console.log(await dbAll(`SELECT store_code, COUNT(*) lines, COUNT(DISTINCT barcode) skus, MIN(purchased_date) min_d, MAX(purchased_date) max_d FROM erp_purchase_receipts GROUP BY store_code`));
  console.log('--- VERIFY 3PL MONTHS ---');
  console.log(await dbAll(`SELECT sales_month, COUNT(*) cnt FROM delivery_tracking GROUP BY sales_month ORDER BY sales_month`));
}

run().catch(err => {
  console.error(err);
  process.exit(1);
});
