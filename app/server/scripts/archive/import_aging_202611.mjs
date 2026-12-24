import fs from 'node:fs';
import { initDb, dbAll, dbBatch, dbRun } from '../db.mjs';

const DEFAULT_FILES = [
  {
    store: '9005',
    reportMonth: '202611',
    barcodeCsv: 'C:/Users/Admin/.gemini/antigravity/brain/d060e592-8e6d-49fd-abb5-528bbee1827f/.user_uploaded/media_1796622368028_be44f0c3.csv',
  },
  {
    store: '3001',
    reportMonth: '202611',
    barcodeCsv: 'C:/Users/Admin/.gemini/antigravity/brain/d060e592-8e6d-49fd-abb5-528bbee1827f/.user_uploaded/media_1796622368043_63a03946.csv',
  },
];

function fastCsvLine(line) {
  if (!line.includes('"')) return line.split(',');
  const out = [];
  let cur = '';
  let inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQ && line[i + 1] === '"') { cur += '"'; i++; }
      else inQ = !inQ;
    } else if (ch === ',' && !inQ) {
      out.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}

function parseNum(v) {
  if (v === null || v === undefined) return 0;
  const s = String(v).replace(/["\s,]/g, '');
  if (!s || s === '-') return 0;
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}

function stripZero(v) {
  const s = String(v || '').trim();
  return s ? s.replace(/^0+/, '') || '0' : '';
}

function allocateBucketAmounts(closeCst, buckets) {
  const keys = ['le3', '4_6', '7_12', '13_24', '25_36', 'gt36'];
  const qs = {
    le3: buckets.qty_le3,
    '4_6': buckets.qty_4_6,
    '7_12': buckets.qty_7_12,
    '13_24': buckets.qty_13_24,
    '25_36': buckets.qty_25_36,
    gt36: buckets.qty_gt36,
  };
  const totQ = keys.reduce((s, k) => s + qs[k], 0);
  if (totQ === 0 || closeCst === 0) {
    return { amt_le3: 0, amt_4_6: 0, amt_le6: 0, amt_7_12: 0, amt_13_24: 0, amt_25_36: 0, amt_gt36: 0 };
  }
  const exact = {};
  const rounded = {};
  let sumR = 0;
  let maxKey = null;
  let maxAbs = -1;
  for (const k of keys) {
    exact[k] = (qs[k] / totQ) * closeCst;
    rounded[k] = Math.round(exact[k]);
    sumR += rounded[k];
    if (qs[k] !== 0 && Math.abs(exact[k]) > maxAbs) {
      maxAbs = Math.abs(exact[k]);
      maxKey = k;
    }
  }
  // Adjust 1-VND rounding delta onto the largest active bucket so bucket sum equals Math.round(closeCst)
  const target = Math.round(closeCst);
  if (maxKey && sumR !== target) {
    rounded[maxKey] += target - sumR;
  }
  return {
    amt_le3: rounded.le3,
    amt_4_6: rounded['4_6'],
    amt_le6: rounded.le3 + rounded['4_6'],
    amt_7_12: rounded['7_12'],
    amt_13_24: rounded['13_24'],
    amt_25_36: rounded['25_36'],
    amt_gt36: rounded.gt36,
    _exact: exact,
  };
}

async function importStoreBarcodeAging({ store, reportMonth, barcodeCsv }) {
  const text = fs.readFileSync(barcodeCsv, 'utf8');
  const lines = text.split(/\r?\n/).filter(l => l.trim());
  const hdr = fastCsvLine(lines[0].replace(/^\uFEFF/, '')).map(h => h.trim());
  const bucketHeaders = hdr
    .map((h, idx) => ({ label: h, idx }))
    .filter(x => /^(M|M-\d+|>M-36)$/.test(x.label));

  const erpRows = await dbAll(
    `SELECT id, barcode, open_qty, income_qty, sales_qty, adj_qty, close_qty, close_cst, category_code, layer1, layer2, layer3, layer4
     FROM erp_snapshots WHERE store_code = ? AND target_month = ?`,
    [store, reportMonth]
  );
  const erpByBc = new Map(erpRows.map(r => [r.barcode, r]));

  const items = [];
  const catAgg = new Map();
  const erpUpdates = [];

  for (let i = 1; i < lines.length; i++) {
    const c = fastCsvLine(lines[i]);
    if (c.length < 15) continue;
    const rowStore = String(c[0] || '').trim();
    const barcode = String(c[1] || '').trim();
    const productName = String(c[2] || '').trim();
    const rowMonth = String(c[3] || reportMonth).trim();
    if (!rowStore || !barcode || rowStore !== store || rowMonth !== reportMonth) continue;

    const ob = parseNum(c[4]);
    const inc = parseNum(c[6]);
    const sal = parseNum(c[8]);
    const adj = parseNum(c[10]);
    const closeQty = parseNum(c[12]);
    const closeCst = parseNum(c[13]);

    const layers = {};
    let qLe3 = 0, q46 = 0, q712 = 0, q1324 = 0, q2536 = 0, qGt36 = 0;
    for (const bh of bucketHeaders) {
      const val = parseNum(c[bh.idx]);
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
    const amts = allocateBucketAmounts(closeCst, {
      qty_le3: qLe3, qty_4_6: q46, qty_7_12: q712, qty_13_24: q1324, qty_25_36: q2536, qty_gt36: qGt36,
    });
    const erpMeta = erpByBc.get(barcode);
    const catCode = erpMeta?.category_code || '';
    const l1 = stripZero(erpMeta?.layer1 || '');

    items.push({
      report_month: reportMonth,
      store_code: store,
      barcode,
      product_name: productName,
      category_code: catCode,
      layer1: l1,
      close_qty: closeQty,
      close_cst: closeCst,
      qty_le3: qLe3, qty_4_6: q46, qty_le6: qLe6, qty_7_12: q712, qty_13_24: q1324, qty_25_36: q2536, qty_gt36: qGt36,
      amt_le3: amts.amt_le3, amt_4_6: amts.amt_4_6, amt_le6: amts.amt_le6,
      amt_7_12: amts.amt_7_12, amt_13_24: amts.amt_13_24, amt_25_36: amts.amt_25_36, amt_gt36: amts.amt_gt36,
      buckets_json: JSON.stringify(layers),
    });

    if (closeQty !== 0 || closeCst !== 0) {
      const catKey = catCode || 'UNKNOWN';
      let cat = catAgg.get(catKey);
      if (!cat) {
        cat = {
          report_month: reportMonth,
          store_code: store,
          category_code: catKey,
          layer1: l1,
          layer2: stripZero(erpMeta?.layer2 || ''),
          layer3: stripZero(erpMeta?.layer3 || ''),
          layer4: stripZero(erpMeta?.layer4 || ''),
          close_qty: 0, close_cst: 0,
          qty_le3: 0, qty_4_6: 0, qty_le6: 0, qty_7_12: 0, qty_13_24: 0, qty_25_36: 0, qty_gt36: 0,
          amt_le3: 0, amt_4_6: 0, amt_le6: 0, amt_7_12: 0, amt_13_24: 0, amt_25_36: 0, amt_gt36: 0,
        };
        catAgg.set(catKey, cat);
      }
      cat.close_qty += closeQty;
      cat.close_cst += closeCst;
      cat.qty_le3 += qLe3; cat.qty_4_6 += q46; cat.qty_le6 += qLe6;
      cat.qty_7_12 += q712; cat.qty_13_24 += q1324; cat.qty_25_36 += q2536; cat.qty_gt36 += qGt36;
      if (amts._exact) {
        cat.amt_le3 += amts._exact.le3;
        cat.amt_4_6 += amts._exact['4_6'];
        cat.amt_le6 += amts._exact.le3 + amts._exact['4_6'];
        cat.amt_7_12 += amts._exact['7_12'];
        cat.amt_13_24 += amts._exact['13_24'];
        cat.amt_25_36 += amts._exact['25_36'];
        cat.amt_gt36 += amts._exact.gt36;
      }
    }

    if (erpMeta && (
      Math.abs((Number(erpMeta.close_qty) || 0) - closeQty) > 0.001 ||
      Math.abs((Number(erpMeta.income_qty) || 0) - inc) > 0.001 ||
      Math.abs((Number(erpMeta.sales_qty) || 0) - sal) > 0.001 ||
      Math.abs((Number(erpMeta.adj_qty) || 0) - adj) > 0.001
    )) {
      erpUpdates.push({
        id: erpMeta.id,
        barcode,
        open_qty: ob,
        income_qty: inc,
        sales_qty: sal,
        adj_qty: adj,
        close_qty: closeQty,
        close_cst: closeCst,
      });
    }
  }

  // Replace month+store cleanly in both aging tables
  await dbRun(`DELETE FROM stock_aging_items WHERE report_month = ? AND store_code = ?`, [reportMonth, store]);
  await dbRun(`DELETE FROM stock_aging_snapshots WHERE report_month = ? AND store_code = ?`, [reportMonth, store]);

  const itemSql = `
    INSERT INTO stock_aging_items (
      report_month, store_code, barcode, product_name, category_code, layer1,
      close_qty, close_cst, qty_le3, qty_4_6, qty_le6, qty_7_12, qty_13_24, qty_25_36, qty_gt36,
      amt_le3, amt_4_6, amt_le6, amt_7_12, amt_13_24, amt_25_36, amt_gt36, buckets_json, source
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'imported')
  `;
  for (let i = 0; i < items.length; i += 100) {
    await dbBatch(items.slice(i, i + 100).map(r => ({
      sql: itemSql,
      args: [
        r.report_month, r.store_code, r.barcode, r.product_name, r.category_code, r.layer1,
        r.close_qty, r.close_cst, r.qty_le3, r.qty_4_6, r.qty_le6, r.qty_7_12, r.qty_13_24, r.qty_25_36, r.qty_gt36,
        r.amt_le3, r.amt_4_6, r.amt_le6, r.amt_7_12, r.amt_13_24, r.amt_25_36, r.amt_gt36, r.buckets_json,
      ],
    })));
  }

  const catList = Array.from(catAgg.values());
  const catSql = `
    INSERT INTO stock_aging_snapshots (
      report_month, store_code, category_code, layer1, layer2, layer3, layer4,
      close_qty, close_cst, qty_le3, qty_4_6, qty_le6, qty_7_12, qty_13_24, qty_25_36, qty_gt36,
      amt_le3, amt_4_6, amt_le6, amt_7_12, amt_13_24, amt_25_36, amt_gt36, source
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'imported')
  `;
  for (let i = 0; i < catList.length; i += 100) {
    await dbBatch(catList.slice(i, i + 100).map(c => ({
      sql: catSql,
      args: [
        c.report_month, c.store_code, c.category_code, c.layer1, c.layer2, c.layer3, c.layer4,
        Math.round(c.close_qty), Math.round(c.close_cst),
        Math.round(c.qty_le3), Math.round(c.qty_4_6), Math.round(c.qty_le6),
        Math.round(c.qty_7_12), Math.round(c.qty_13_24), Math.round(c.qty_25_36), Math.round(c.qty_gt36),
        Math.round(c.amt_le3), Math.round(c.amt_4_6), Math.round(c.amt_le6),
        Math.round(c.amt_7_12), Math.round(c.amt_13_24), Math.round(c.amt_25_36), Math.round(c.amt_gt36),
      ],
    })));
  }

  if (erpUpdates.length > 0) {
    await dbBatch(erpUpdates.map(u => ({
      sql: `UPDATE erp_snapshots SET open_qty=?, income_qty=?, sales_qty=?, adj_qty=?, close_qty=?, close_cst=? WHERE id=?`,
      args: [u.open_qty, u.income_qty, u.sales_qty, u.adj_qty, u.close_qty, u.close_cst, u.id],
    })));
  }

  const totQty = catList.reduce((s, c) => s + c.close_qty, 0);
  const totCst = catList.reduce((s, c) => s + c.close_cst, 0);
  console.log(`[aging-202611] Store ${store}: items=${items.length}, categories=${catList.length}, erpSynced=${erpUpdates.length}, close_qty=${totQty}, close_cst=${Math.round(totCst)}`);
}

await initDb();
for (const cfg of DEFAULT_FILES) {
  await importStoreBarcodeAging(cfg);
}
console.log('[aging-202611] Done.');
process.exit(0);
