import { Router } from 'express';
import fs from 'node:fs';
import readline from 'node:readline';
import * as XLSX from 'xlsx';
import { dbAll, dbBatch, dbBulkWrite, dbGet, dbRun } from '../db.mjs';
import { requirePerm } from '../auth.mjs';
import { getServerCache, setServerCache } from '../lib/cache.mjs';
import {
  clearServerCache,
  fastCsvLine,
  getVnIsoDate,
  logAudit,
  upload,
  uploadDisk,
  wrap,
} from '../lib/helpers.mjs';

export const warehouseAgingRouter = Router();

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

warehouseAgingRouter.get('/api/warehouse/aging-stock', requirePerm('warehouse', 'view'), wrap(async (req, res) => {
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

warehouseAgingRouter.get('/api/warehouse/aging-stock/barcode-history', requirePerm('warehouse', 'view'), wrap(async (req, res) => {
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

warehouseAgingRouter.post('/api/warehouse/aging-stock/import', requirePerm('warehouse', 'export'), upload.single('file'), wrap(async (req, res) => {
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

warehouseAgingRouter.post('/api/warehouse/purchase-receipts/import', requirePerm('warehouse', 'export'), uploadDisk.single('file'), wrap(async (req, res) => {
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

warehouseAgingRouter.get('/api/warehouse/aging-stock/export', requirePerm('warehouse', 'export'), wrap(async (req, res) => {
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

