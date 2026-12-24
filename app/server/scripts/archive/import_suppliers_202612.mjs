import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { initDb, dbAll, dbBatch, dbRun } from '../db.mjs';
import { parseFullCsvText, sanitizeSupplierPayload, SUPPLIER_EXT_FIELDS } from '../lib/helpers.mjs';

const DEFAULT_CSV = 'C:/Users/Admin/.gemini/antigravity/brain/d060e592-8e6d-49fd-abb5-528bbee1827f/scratch/suppliers_202612.csv';
const SEED_OUT = path.resolve(process.cwd(), 'server/seeds/suppliers_202612.json.gz');

function cleanTax(v) {
  const s = String(v || '').trim();
  return /^\d{9}$/.test(s) ? `0${s}` : s;
}

function cleanBankNo(v) {
  return String(v || '').replace(/\s*\(VND\)\s*$/i, '').trim();
}

function dedupeEmails(v) {
  return Array.from(new Set(String(v || '').split(';').map(s => s.trim()).filter(Boolean))).join('; ');
}

function extractBankBranch(bankStr) {
  const m = String(bankStr || '').match(/(?:Chi nhánh|CN|PGD)[:\s\-–]*(.+)$/i);
  return m ? m[1].trim() : '';
}

const KNOWN_CODE_OVERRIDES = {
  'GỐM THẮNG': '100891',
  "MAISON'S NECTAR": '100866',
  'ORIENTAL RAIN': 'SUP-101',
  'À ƠI AROMA': 'SUP-102',
  'ĐẠT VŨ': 'SUP-103',
};

await initDb();
const csvPath = process.argv[2] || DEFAULT_CSV;
const rows = parseFullCsvText(fs.readFileSync(csvPath, 'utf8'));
const hdrIdx = rows.findIndex(r => r.some(c => /SUPPLIER CODE/i.test(c)) && r.some(c => /SHORT NAME/i.test(c)));
if (hdrIdx < 0) throw new Error('Invalid standard supplier CSV header');

const hdr = rows[hdrIdx].map(c => String(c || '').replace(/\s+/g, ' ').trim().toUpperCase());
const col = needle => hdr.findIndex(h => h.includes(needle));
const pick = (r, i) => (i >= 0 && i < r.length ? String(r[i] || '').replace(/\s*\n\s*/g, '; ').trim() : '');

const cCode = col('SUPPLIER CODE');
const cSub = col('SUB CODE');
const cShort = col('SHORT NAME');
const cNameVn = col('NAME (VN)');
const cNameEn = col('NAME (EN)');
const cAddr = col('ADRESS') >= 0 ? col('ADRESS') : col('ADDRESS');
const cClass = col('CLASSSIFY') >= 0 ? col('CLASSSIFY') : col('CLASSIFY');
const cLine = col('PRODUCT LINE');
const cTax = col('TAX CODE');
const cContract = col('CONTRACT CODE');
const cSigned = col('SIGNED DATE');
const cOrder = col('ĐẶT HÀNG');
const cExp = col('EXPIRATION DATE');
const cStk = col('STK');
const cBank = col('NGÂN HÀNG');
const cEmail = col('EMAIL');
const cNote = col('GHI CHÚ');

const existing = await dbAll(`SELECT * FROM partners`);
const byCode = new Map(existing.map(p => [String(p.code || '').trim(), p]));

const cols = ['code', ...SUPPLIER_EXT_FIELDS];
const updates = SUPPLIER_EXT_FIELDS.map(f => `${f} = excluded.${f}`).join(', ');
const upsertSql = `INSERT INTO partners (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')}) ON CONFLICT(code) DO UPDATE SET ${updates}`;

const seedRecords = [];
const stmts = [];
let inserted = 0, updated = 0;

for (let i = hdrIdx + 1; i < rows.length; i++) {
  const r = rows[i];
  const shortName = pick(r, cShort);
  const legalName = pick(r, cNameVn);
  if (!shortName && !legalName) continue;

  const rawCode = pick(r, cCode);
  const code = rawCode || KNOWN_CODE_OVERRIDES[shortName.toUpperCase()] || '';
  if (!code) throw new Error(`Missing code for ${shortName}`);

  const prev = byCode.get(code) || null;
  const clsRaw = pick(r, cClass).toLowerCase();
  const partnerType = clsRaw.includes('manufactur') || clsRaw.includes('factory') ? 'FACTORY' : 'TRADING';
  const productLine = pick(r, cLine);
  const taxCode = cleanTax(pick(r, cTax));
  const stkRaw = pick(r, cStk);
  const bankAccount = cleanBankNo(stkRaw);
  const bankName = pick(r, cBank);
  const bankBranch = prev?.bank_branch || extractBankBranch(bankName);
  const emails = dedupeEmails(pick(r, cEmail));
  const addr = pick(r, cAddr);
  const contractNo = pick(r, cContract);
  const contractSignedDate = pick(r, cSigned);
  const orderChannel = pick(r, cOrder);
  const shelfLifeReq = pick(r, cExp);
  const notes = pick(r, cNote);
  const subCode = pick(r, cSub);
  const nameEn = pick(r, cNameEn);

  const patch = {
    code,
    name: shortName,
    sub_code: subCode,
    partner_type: partnerType,
    category: prev?.category || productLine,
    legal_name: legalName,
    name_en: nameEn,
    address: addr,
    main_product_line: productLine || prev?.main_product_line || '',
    tax_code: taxCode || prev?.tax_code || '',
    contract_no: contractNo,
    contract_signed_date: contractSignedDate,
    order_channel: orderChannel,
    shelf_life_req: shelfLifeReq,
    bank_account: bankAccount || prev?.bank_account || '',
    bank_name: bankName || prev?.bank_name || '',
    bank_branch: bankBranch,
    bank_account_holder: prev?.bank_account_holder || legalName,
    main_bank: (stkRaw || bankName) ? [stkRaw, bankName].filter(Boolean).join(' ') : (prev?.main_bank || ''),
    receipt_of_order: emails || prev?.receipt_of_order || '',
    sales_fax_email: prev?.sales_fax_email || emails || '',
    notes,
  };
  seedRecords.push(patch);

  const fullPayload = sanitizeSupplierPayload(patch, prev);
  stmts.push({ sql: upsertSql, args: [code, ...SUPPLIER_EXT_FIELDS.map(f => fullPayload[f])] });
  if (prev) updated++;
  else inserted++;
}

await dbBatch(stmts);

// Remove obsolete empty placeholder SUP-1 ('Gốm nghệ') if unreferenced and 100891 exists
const sup1Used = await dbAll(
  `SELECT (SELECT COUNT(*) FROM products WHERE supplier_code='SUP-1') + (SELECT COUNT(*) FROM purchase_orders WHERE supplier_code='SUP-1') + (SELECT COUNT(*) FROM warehouse_slips WHERE partner_code='SUP-1') as c`
);
let deletedPlaceholder = false;
if (Number(sup1Used[0]?.c || 0) === 0 && byCode.has('SUP-1')) {
  await dbRun(`DELETE FROM partners WHERE code = 'SUP-1'`);
  deletedPlaceholder = true;
}

await dbRun(`INSERT OR REPLACE INTO schema_meta (key, value) VALUES ('suppliers_standard_202612_v1', datetime('now', '+7 hours'))`);

fs.mkdirSync(path.dirname(SEED_OUT), { recursive: true });
const gz = zlib.gzipSync(JSON.stringify(seedRecords));
fs.writeFileSync(SEED_OUT, gz);

console.log('[suppliers-202612] Done:', { total: seedRecords.length, inserted, updated, deletedPlaceholder, seedBytes: gz.length });
process.exit(0);
