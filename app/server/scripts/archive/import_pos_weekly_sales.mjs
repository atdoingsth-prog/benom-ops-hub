import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { initDb, dbAll, dbBatch, dbRun } from '../db.mjs';
import { fastCsvLine, num } from '../lib/helpers.mjs';

const DIRS = [
  'd:/Projects/benom operations SOP/03_data/transaction',
  'C:/Users/Admin/.gemini/antigravity/brain/d060e592-8e6d-49fd-abb5-528bbee1827f/.user_uploaded',
];
const SEED_OUT = path.resolve(process.cwd(), 'server/seeds/pos_weekly_sales_202612.json.gz');

function parseSalesDayToIso(raw) {
  const s = String(raw || '').trim();
  let m = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  return '';
}

function getIsoWeekInfo(isoDate) {
  const [y, mo, da] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, mo - 1, da));
  const dayNum = dt.getUTCDay() || 7; // Mon=1..Sun=7
  const mon = new Date(dt.getTime() - (dayNum - 1) * 86400000);
  const thu = new Date(dt.getTime() + (4 - dayNum) * 86400000);
  const yearStart = new Date(Date.UTC(thu.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil((((thu.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
  const weekKey = `${thu.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
  const weekStart = mon.toISOString().slice(0, 10);
  return { weekKey, weekStart };
}

await initDb();

// Build exact unit-cost lookup: erp_snapshots (target_month, barcode) -> fallback latest erp unit cost -> products.cost_price
const [erpCosts, prodCosts] = await Promise.all([
  dbAll(`SELECT target_month, barcode, sales_qty, cogs, close_qty, close_cst FROM erp_snapshots WHERE store_code = '3001'`),
  dbAll(`SELECT barcode, cost_price, item_type FROM products`),
]);

const unitCostByMonthBc = new Map();
const unitCostByBc = new Map();
for (const e of erpCosts) {
  let u = 0;
  if (Math.abs(Number(e.sales_qty)) > 0.001 && Number(e.cogs) > 0) {
    u = Number(e.cogs) / Number(e.sales_qty);
  } else if (Number(e.close_qty) > 0 && Number(e.close_cst) > 0) {
    u = Number(e.close_cst) / Number(e.close_qty);
  }
  if (u > 0) {
    unitCostByMonthBc.set(`${e.target_month}:${e.barcode}`, u);
    unitCostByBc.set(e.barcode, u);
  }
}
const prodCostMap = new Map(prodCosts.map(p => [p.barcode, Number(p.cost_price) || 0]));

// Discover all transaction_detail CSVs
const csvFiles = [];
for (const d of DIRS) {
  if (!fs.existsSync(d)) continue;
  for (const name of fs.readdirSync(d)) {
    if (!name.endsWith('.csv')) continue;
    const fp = path.join(d, name);
    const fd = fs.openSync(fp, 'r');
    const buf = Buffer.alloc(400);
    const bytes = fs.readSync(fd, buf, 0, 400, 0);
    fs.closeSync(fd);
    const head = buf.slice(0, bytes).toString('utf8');
    if (head.includes('Trading DateTime') && head.includes('Sales Unit Price')) {
      csvFiles.push(fp);
    }
  }
}

const seenLines = new Set(); // slipNo:seqNo:barcode deduplication across overlapping exports
const weeklyAgg = new Map(); // store:weekKey:barcode -> agg

for (const fp of csvFiles) {
  const lines = fs.readFileSync(fp, 'utf8').split(/\r?\n/).filter(l => l.trim());
  if (lines.length < 2) continue;
  const hdr = fastCsvLine(lines[0].replace(/^\uFEFF/, '')).map(h => h.trim());
  const idx = k => hdr.findIndex(h => h.toLowerCase() === k.toLowerCase());
  const iDay = idx('Sales Day');
  const iStore = idx('Store');
  const iSlip = idx('Slip No.');
  const iSeq = idx('Seq No.');
  const iBc = idx('Barcode');
  const iQty = idx('QTY');
  const iDisc1 = idx('-Disc on Item');
  const iDisc2 = idx('%Disc on Item');
  const iDisc3 = idx('-Disc on Item(From Sale)');
  const iDisc4 = idx('%Disc on Item(From Sale)');
  const iExcl = idx('Amount(Tax excl.)');
  const iIncl = idx('Amount(Tax incl.)');

  for (let i = 1; i < lines.length; i++) {
    const c = fastCsvLine(lines[i]);
    if (c.length < 15) continue;
    const isoDay = parseSalesDayToIso(c[iDay]);
    const store = String(c[iStore] || '3001').trim();
    const slip = String(c[iSlip] || '').trim();
    const seq = String(c[iSeq] || i).trim();
    const barcode = String(c[iBc] || '').trim();
    if (!isoDay || !barcode || !slip) continue;

    const lineKey = `${store}:${slip}:${seq}:${barcode}`;
    if (seenLines.has(lineKey)) continue;
    seenLines.add(lineKey);

    const qty = num(c[iQty]);
    const amtExcl = num(c[iExcl]);
    const amtIncl = num(c[iIncl]);
    const discAbs =
      Math.abs(num(c[iDisc1])) +
      Math.abs(num(c[iDisc2])) +
      Math.abs(num(c[iDisc3])) +
      Math.abs(num(c[iDisc4]));

    const { weekKey, weekStart } = getIsoWeekInfo(isoDay);
    const salesMonth = `${isoDay.slice(0, 4)}${isoDay.slice(5, 7)}`;
    const unitCost =
      unitCostByMonthBc.get(`${salesMonth}:${barcode}`) ||
      unitCostByBc.get(barcode) ||
      prodCostMap.get(barcode) ||
      0;
    const lineCogs = qty * unitCost;

    const aggKey = `${store}:${weekKey}:${barcode}`;
    let cur = weeklyAgg.get(aggKey);
    if (!cur) {
      cur = { s: store, w: weekKey, ws: weekStart, m: salesMonth, b: barcode, q: 0, sa: 0, si: 0, d: 0, c: 0 };
      weeklyAgg.set(aggKey, cur);
    }
    cur.q += qty;
    cur.sa += amtExcl;
    cur.si += amtIncl;
    cur.d += discAbs;
    cur.c += lineCogs;
  }
}

const rows = Array.from(weeklyAgg.values())
  .filter(r => r.q !== 0 || r.sa !== 0)
  .map(r => ({
    ...r,
    q: Number(r.q.toFixed(2)),
    sa: Math.round(r.sa),
    si: Math.round(r.si),
    d: Math.round(r.d),
    c: Math.round(r.c),
  }))
  .sort((a, b) => a.w.localeCompare(b.w) || a.b.localeCompare(b.b));

await dbRun(`DELETE FROM pos_weekly_sales`);
const sql = `
  INSERT INTO pos_weekly_sales (store_code, week_key, week_start, sales_month, barcode, qty, sales_amt, sales_incl, discount_amt, cogs)
  VALUES (?,?,?,?,?,?,?,?,?,?)
`;
for (let i = 0; i < rows.length; i += 100) {
  await dbBatch(rows.slice(i, i + 100).map(r => ({
    sql,
    args: [r.s, r.w, r.ws, r.m, r.b, r.q, r.sa, r.si, r.d, r.c],
  })));
}
await dbRun(`INSERT OR REPLACE INTO schema_meta (key, value) VALUES ('pos_weekly_sales_seed_v1', datetime('now', '+7 hours'))`);

fs.mkdirSync(path.dirname(SEED_OUT), { recursive: true });
const gz = zlib.gzipSync(JSON.stringify(rows));
fs.writeFileSync(SEED_OUT, gz);

const weeks = Array.from(new Set(rows.map(r => r.w))).sort();
console.log('[pos-weekly-sales] Done:', {
  csvFiles: csvFiles.length,
  dedupLines: seenLines.size,
  weeklyRows: rows.length,
  weekCount: weeks.length,
  firstWeek: weeks[0],
  lastWeek: weeks[weeks.length - 1],
  seedBytes: gz.length,
});
process.exit(0);
