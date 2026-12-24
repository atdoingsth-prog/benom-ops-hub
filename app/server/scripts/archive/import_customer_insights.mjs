import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { initDb, dbAll, dbBatch, dbRun } from '../db.mjs';
import { CI_FIELDS, parseInsightCsvRows } from '../routes/sales.mjs';

const DEFAULT_CSV = 'C:/Users/Admin/.gemini/antigravity/brain/d060e592-8e6d-49fd-abb5-528bbee1827f/scratch/customer_insights_source.csv';
const SEED_OUT = path.resolve(process.cwd(), 'server/seeds/customer_insights_202612.json.gz');

await initDb();
const csvPath = process.argv[2] || DEFAULT_CSV;
const parsed = parseInsightCsvRows(fs.readFileSync(csvPath, 'utf8'));
const invs = parsed.map(p => p.invoice_no);
const ph = invs.map(() => '?').join(',');

const [ordRows, posRows] = await Promise.all([
  dbAll(`SELECT invoice_no, delivery_date, order_date, address FROM orders WHERE invoice_no IN (${ph})`, invs),
  dbAll(`SELECT slip_no, sales_day FROM pos_slips WHERE slip_no IN (${ph})`, invs),
]);
const ordMap = new Map(ordRows.map(o => [o.invoice_no, o]));
const posMap = new Map(posRows.map(p => [p.slip_no, p]));

const seedRecords = parsed.map(p => {
  const o = ordMap.get(p.invoice_no);
  const ps = posMap.get(p.invoice_no);
  return {
    ...p,
    journey_date: p.journey_date || o?.delivery_date || o?.order_date || ps?.sales_day || '',
    w_where: p.w_where || o?.address || '',
    recorded_by: 'Trần Anh Tuyến & Team',
    source: 'seed',
  };
});

const sql = `
  INSERT INTO customer_insights (invoice_no, ${CI_FIELDS.join(',')}, updated_at)
  VALUES (?, ${CI_FIELDS.map(() => '?').join(',')}, datetime('now', '+7 hours'))
  ON CONFLICT(invoice_no) DO UPDATE SET
    ${CI_FIELDS.map(f => `${f}=excluded.${f}`).join(', ')},
    updated_at=datetime('now', '+7 hours')
`;

await dbBatch(seedRecords.map(r => ({
  sql,
  args: [r.invoice_no, ...CI_FIELDS.map(f => r[f] ?? (f === 'sentiment_score' ? 5 : ''))],
})));

await dbRun(`INSERT OR REPLACE INTO schema_meta (key, value) VALUES ('customer_insights_seed_v1', datetime('now', '+7 hours'))`);

fs.mkdirSync(path.dirname(SEED_OUT), { recursive: true });
const gz = zlib.gzipSync(JSON.stringify(seedRecords));
fs.writeFileSync(SEED_OUT, gz);

const filled = seedRecords.filter(r => r.journey_outcome !== 'pending').length;
console.log('[customer-insights-seed] Done:', {
  total: seedRecords.length,
  filled,
  pending: seedRecords.length - filled,
  followupPending: seedRecords.filter(r => r.sales_followup_status === 'pending').length,
  seedBytes: gz.length,
});
process.exit(0);
