import multer from 'multer';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dbAll, dbGet, dbRun } from '../db.mjs';
import {
  clearServerCache,
  getVnDateTime,
  getVnIsoDate,
  getVnShiftedDate,
  getVnYearMonth,
  logAudit,
} from './cache.mjs';

export {
  clearServerCache,
  getVnDateTime,
  getVnIsoDate,
  getVnShiftedDate,
  getVnYearMonth,
  logAudit,
};

export const UPLOAD_TMP_DIR = path.join(os.tmpdir(), 'benom-ops-uploads');
fs.mkdirSync(UPLOAD_TMP_DIR, { recursive: true });

export const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024 } });

// Disk-backed upload for large ERP/POS CSV files (up to 150 MB) streamed line-by-line to stay under 512 MB RAM
export const uploadDisk = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      fs.mkdir(UPLOAD_TMP_DIR, { recursive: true }, err => cb(err, UPLOAD_TMP_DIR));
    },
  }),
  limits: { fileSize: 150 * 1024 * 1024 },
});

export const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

export function num(v) {
  if (v === null || v === undefined) return 0;
  const s = String(v).replace(/VND|đ|,|\s/gi, '').trim();
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}

export function calcDistanceAllowance(km) {
  const d = Number(km) || 0;
  if (d <= 0) return 0;
  if (d < 5) return 20000;
  if (d < 10) return 40000;
  if (d <= 20) return 70000;
  return 100000 + Math.ceil(d - 20) * 5000;
}

export function getIsoDateDow(isoDateStr) {
  const m = String(isoDateStr || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return -1;
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).getUTCDay();
}

export function evaluateToanNhatCutoff(expectedDate, expectedTime) {
  const warnings = [];
  const vnNow = getVnShiftedDate();
  const hourNow = vnNow.getUTCHours();
  const todayIso = getVnIsoDate();
  const parsedHour = expectedTime
    ? parseInt(String(expectedTime).replace(/[^\d]/g, '').slice(0, 2), 10)
    : NaN;

  if (expectedDate) {
    const dow = getIsoDateDow(expectedDate);
    if (dow === 0) warnings.push('Chủ nhật: phụ phí xếp dỡ 200%–250% + 100.000đ/giờ giám sát (PLHĐ 01).');
    if (dow === 6 && !Number.isNaN(parsedHour) && parsedHour >= 13) {
      warnings.push('Chiều Thứ 7: phụ phí xếp dỡ 150%–200% + 100.000đ/giờ giám sát.');
    }
    if (expectedDate === todayIso) {
      warnings.push('Đơn gấp trong ngày (< 4 giờ): Hợp đồng 019-2026 tính phí bốc xếp 200%.');
    } else if (expectedDate > todayIso) {
      const tomorrowIso = getVnIsoDate(1);
      if (expectedDate === tomorrowIso && hourNow >= 16 && hourNow < 18) {
        warnings.push('Gửi lệnh 16h00–18h00 (GMT+7): Toàn Nhất giao chiều ngày N+1 (Đ5.2).');
      } else if (expectedDate === tomorrowIso && hourNow >= 18) {
        warnings.push('Gửi sau 18h00 (GMT+7): tính sang chu kỳ ngày làm việc kế tiếp.');
      }
    }
  }
  if (!Number.isNaN(parsedHour) && parsedHour >= 17) {
    warnings.push('Ngoài giờ 17h–21h: phí 150% + 100.000đ/giờ giám sát.');
  }
  return warnings.join(' | ');
}

export function fastCsvLine(line) {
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

export function parseFullCsvText(text) {
  const rows = [];
  let row = [], cur = '', inQ = false;
  const clean = String(text || '').replace(/^\uFEFF/, '');
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (ch === '"') {
      if (inQ && clean[i + 1] === '"') { cur += '"'; i++; }
      else inQ = !inQ;
    } else if (ch === ',' && !inQ) {
      row.push(cur); cur = '';
    } else if ((ch === '\n' || ch === '\r') && !inQ) {
      if (ch === '\r' && clean[i + 1] === '\n') i++;
      row.push(cur);
      rows.push(row);
      row = []; cur = '';
    } else {
      cur += ch;
    }
  }
  if (cur.length > 0 || row.length > 0) {
    row.push(cur);
    rows.push(row);
  }
  return rows;
}

export async function batchQueryByIds(sqlPrefix, ids) {
  if (!ids || ids.length === 0) return [];
  const out = [];
  for (let i = 0; i < ids.length; i += 200) {
    const slice = ids.slice(i, i + 200);
    const ph = slice.map(() => '?').join(',');
    const rows = await dbAll(`${sqlPrefix} (${ph})`, slice);
    out.push(...rows);
  }
  return out;
}

export async function nextSlipNo(type) {
  const year = getVnShiftedDate().getUTCFullYear();
  const prefix = `${type}-${year}-`;
  const rows = await dbAll(`SELECT slip_no FROM warehouse_slips WHERE slip_no LIKE ?`, [`${prefix}%`]);
  let max = 0;
  for (const r of rows) {
    const n = parseInt(r.slip_no.slice(prefix.length), 10);
    if (!Number.isNaN(n) && n > max) max = n;
  }
  return prefix + String(max + 1).padStart(4, '0');
}

export async function nextHandoverNo(docType) {
  const now = getVnShiftedDate();
  const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
  const yy = String(now.getUTCFullYear()).slice(-2);
  const prefix = docType === 'BM-05' ? `PGH-${mm}${yy}-` : `BB-${mm}${yy}-`;
  const rows = await dbAll(`SELECT doc_no FROM handovers WHERE doc_no LIKE ?`, [`${prefix}%`]);
  let max = 0;
  for (const r of rows) {
    const n = parseInt(r.doc_no.slice(prefix.length), 10);
    if (!Number.isNaN(n) && n > max) max = n;
  }
  return prefix + String(max + 1).padStart(3, '0');
}

export async function nextTicketNo() {
  const now = getVnShiftedDate();
  const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
  const yy = String(now.getUTCFullYear()).slice(-2);
  const prefix = `TK-${mm}${yy}-`;
  const rows = await dbAll(`SELECT ticket_no FROM warranty_tickets WHERE ticket_no LIKE ?`, [`${prefix}%`]);
  let max = 0;
  for (const r of rows) {
    const n = parseInt(r.ticket_no.slice(prefix.length), 10);
    if (!Number.isNaN(n) && n > max) max = n;
  }
  return prefix + String(max + 1).padStart(3, '0');
}

export async function nextBm03No() {
  const now = getVnShiftedDate();
  const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
  const yy = String(now.getUTCFullYear()).slice(-2);
  const prefix = `BBTH-${mm}${yy}-`;
  const rows = await dbAll(`SELECT doc_no FROM bm03_inspections WHERE doc_no LIKE ?`, [`${prefix}%`]);
  let max = 0;
  for (const r of rows) {
    const n = parseInt(r.doc_no.slice(prefix.length), 10);
    if (!Number.isNaN(n) && n > max) max = n;
  }
  return prefix + String(max + 1).padStart(3, '0');
}

export async function nextBm04No() {
  const now = getVnShiftedDate();
  const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
  const yy = String(now.getUTCFullYear()).slice(-2);
  const prefix = `SC-${mm}${yy}-`;
  const rows = await dbAll(`SELECT doc_no FROM bm04_incidents WHERE doc_no LIKE ?`, [`${prefix}%`]);
  let max = 0;
  for (const r of rows) {
    const n = parseInt(r.doc_no.slice(prefix.length), 10);
    if (!Number.isNaN(n) && n > max) max = n;
  }
  return prefix + String(max + 1).padStart(3, '0');
}

export async function nextPoNo() {
  const d = getVnShiftedDate();
  const yy = String(d.getUTCFullYear()).slice(-2);
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const base = `PO BN${yy}${mm}${dd}`;
  const existing = await dbAll(`SELECT po_no FROM purchase_orders WHERE po_no LIKE ?`, [`${base}%`]);
  if (existing.length === 0) return base;
  const used = new Set(existing.map(r => String(r.po_no || '').trim()));
  if (!used.has(base)) return base;
  let seq = 2;
  while (used.has(`${base}-${String(seq).padStart(2, '0')}`)) seq++;
  return `${base}-${String(seq).padStart(2, '0')}`;
}

export async function getLockedAllowanceMonth(dateStr) {
  const ym = String(dateStr || '').slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(ym)) return null;
  return dbGet('SELECT * FROM allowance_locks WHERE month_ym = ?', [ym]);
}

export function parseKtvs(row) {
  if (row?.ktvs_json) {
    try {
      const arr = JSON.parse(row.ktvs_json);
      if (Array.isArray(arr) && arr.length > 0) {
        return arr
          .map(x => ({ code: String(x?.code || '').trim(), name: String(x?.name || '').trim() }))
          .filter(x => x.name || x.code);
      }
    } catch { /* fallback below */ }
  }
  const out = [];
  if (row?.ktv1_name || row?.ktv1_code) out.push({ code: String(row.ktv1_code || '').trim(), name: String(row.ktv1_name || '').trim() });
  if (row?.ktv2_name || row?.ktv2_code) out.push({ code: String(row.ktv2_code || '').trim(), name: String(row.ktv2_name || '').trim() });
  return out;
}

export function normalizeKtvInput(b, fallbackRow = null) {
  let list = [];
  if (Array.isArray(b.ktvs)) {
    list = b.ktvs
      .map(x => ({ code: String(x?.code || '').trim(), name: String(x?.name || '').trim() }))
      .filter(x => x.name || x.code);
  } else if (b.ktv1_name !== undefined || b.ktv2_name !== undefined) {
    if (String(b.ktv1_name || '').trim()) list.push({ code: String(b.ktv1_code || '').trim(), name: String(b.ktv1_name || '').trim() });
    if (String(b.ktv2_name || '').trim()) list.push({ code: String(b.ktv2_code || '').trim(), name: String(b.ktv2_name || '').trim() });
  } else if (fallbackRow) {
    list = parseKtvs(fallbackRow);
  }
  return {
    list,
    json: JSON.stringify(list),
    ktv1_code: list[0]?.code || '',
    ktv1_name: list[0]?.name || '',
    ktv2_code: list[1]?.code || '',
    ktv2_name: list[1]?.name || '',
  };
}

export function isNoKtvInstallMode(mode) {
  const m = String(mode || '').trim();
  return m === 'Khách hàng tự lắp đặt' || m === 'Sản phẩm không cần lắp đặt';
}

export function parseJsonArraySafe(raw) {
  try {
    const arr = JSON.parse(raw || '[]');
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

// Unified Partner / Supplier Directory Upsert (shared by /api/master/partners/:code & /api/merchandise/suppliers/:code)
export const SUPPLIER_EXT_FIELDS = [
  'name', 'partner_type', 'category', 'contact_info', 'legal_name', 'tax_code', 'address',
  'bank_account', 'bank_name', 'contract_no', 'payment_terms',
  'representative_name', 'postal_code', 'tel', 'fax', 'establishment_date', 'total_employees',
  'capital', 'annual_sales', 'net_income', 'main_product_line', 'main_bank', 'ipo_info',
  'sales_postal_code', 'sales_address', 'sales_dept_name', 'sales_pic', 'sales_tel', 'sales_fax_email',
  'acc_postal_code', 'acc_address', 'acc_dept_name', 'acc_pic', 'acc_tel', 'acc_fax_email',
  'receipt_of_order', 'delivery_terms', 'payment_mode',
  'swift_code', 'bank_branch', 'bank_branch_address', 'bank_account_holder',
  'sub_code', 'name_en', 'contract_signed_date', 'order_channel', 'shelf_life_req', 'notes',
];

export function sanitizeSupplierPayload(body, existing = null) {
  const out = {};
  for (const f of SUPPLIER_EXT_FIELDS) {
    if (body && body[f] !== undefined) out[f] = String(body[f] ?? '').trim();
    else if (existing && existing[f] !== undefined) out[f] = String(existing[f] ?? '').trim();
    else out[f] = '';
  }
  out.partner_type = (out.partner_type || 'TRADING').toUpperCase();
  if (!out.contact_info) {
    const parts = [
      out.sales_pic ? `Sales: ${out.sales_pic}${out.sales_tel ? ` (${out.sales_tel})` : ''}` : '',
      out.acc_pic && out.acc_pic !== out.sales_pic ? `Acc: ${out.acc_pic}${out.acc_tel ? ` (${out.acc_tel})` : ''}` : '',
    ].filter(Boolean);
    out.contact_info = parts.join(' • ');
  }
  return out;
}

export async function upsertSupplier(code, rawBody, existing = null) {
  const before = existing !== undefined && existing !== null
    ? existing
    : await dbGet(`SELECT * FROM partners WHERE code = ?`, [code]);
  const name = String(rawBody?.name || before?.name || rawBody?.legal_name || '').trim();
  if (!code || !name) {
    throw Object.assign(new Error('Thiếu mã hoặc tên Nhà Cung Cấp.'), { statusCode: 400 });
  }
  const data = sanitizeSupplierPayload({ ...rawBody, name }, before);
  const cols = ['code', ...SUPPLIER_EXT_FIELDS];
  const updates = SUPPLIER_EXT_FIELDS.map(f => `${f} = excluded.${f}`).join(', ');
  await dbRun(
    `INSERT INTO partners (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')}) ON CONFLICT(code) DO UPDATE SET ${updates}`,
    [code, ...SUPPLIER_EXT_FIELDS.map(f => data[f])]
  );
  clearServerCache();
  return { before: before || null, supplier: { code, ...data } };
}
