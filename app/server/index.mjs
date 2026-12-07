import express from 'express';
import cors from 'cors';
import multer from 'multer';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import readline from 'node:readline';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import * as XLSX from 'xlsx';
import {
  initDb, dbAll, dbGet, dbRun, dbBatch, isCloudDb,
  isSofaProduct, SOFA_MAX_STACK, SAFE_STACK_HEIGHT_CM,
} from './db.mjs';
import {
  hashPassword, verifyPassword, signToken, requireAuth, requireRoles,
  setAuthUserLoader, invalidateAuthCache
} from './auth.mjs';
import { isMailerConfigured, sendInviteEmail, sendTransactionalEmail } from './mailer.mjs';
import { importMasterCsvRows } from './scripts/import_master_data_csv.mjs';

setAuthUserLoader(id =>
  dbGet('SELECT id, email, full_name, role, department, active, password_hash FROM users WHERE id = ?', [id])
);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.resolve(__dirname, '../dist');
const GUIDE_MEDIA_DIR = path.resolve(__dirname, '../../03_data/product_guides_webp');
const PORT = process.env.PORT || 3005;

const app = express();
app.disable('x-powered-by');
app.use(cors({ exposedHeaders: ['X-Total-Count', 'Content-Disposition'] }));
app.use(express.json({ limit: '15mb' }));
if (fs.existsSync(GUIDE_MEDIA_DIR)) {
  app.use('/guide-media', express.static(GUIDE_MEDIA_DIR, { maxAge: '7d', immutable: true }));
}

// Zero-dependency async Gzip compression for JSON API payloads >= 1 KB (cuts mobile 4G wire size 75-85% without blocking event loop)
app.use((req, res, next) => {
  const acceptsGzip = /\bgzip\b/i.test(req.headers['accept-encoding'] || '');
  if (!acceptsGzip) return next();
  const origJson = res.json.bind(res);
  res.json = (body) => {
    const raw = Buffer.from(JSON.stringify(body), 'utf8');
    if (raw.length < 1024) {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      return res.send(raw);
    }
    zlib.gzip(raw, { level: 6 }, (err, gz) => {
      if (err) {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        return res.send(raw);
      }
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Vary', 'Accept-Encoding');
      res.setHeader('Content-Length', String(gz.length));
      return res.end(gz);
    });
    return res;
  };
  next();
});

// Lightweight server-side TTL cache for read-heavy analytics, auto-cleared on any write mutation
const _serverCache = new Map();
function getServerCache(key) {
  const hit = _serverCache.get(key);
  if (hit && hit.exp > Date.now()) return hit.val;
  if (hit) _serverCache.delete(key);
  return undefined;
}
function setServerCache(key, val, ttlMs = 45000) {
  _serverCache.set(key, { exp: Date.now() + ttlMs, val });
  return val;
}
function clearServerCache() {
  _serverCache.clear();
}
app.use('/api', (req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.on('finish', () => {
      if (res.statusCode < 400) clearServerCache();
    });
  }
  next();
});

const UPLOAD_TMP_DIR = path.join(os.tmpdir(), 'benom-ops-uploads');
fs.mkdirSync(UPLOAD_TMP_DIR, { recursive: true });
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024 } });
// Disk-backed upload for large ERP/POS CSV files (up to 150 MB) streamed line-by-line to stay safely under Render Free 512 MB RAM
const uploadDisk = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      fs.mkdir(UPLOAD_TMP_DIR, { recursive: true }, err => cb(err, UPLOAD_TMP_DIR));
    },
  }),
  limits: { fileSize: 150 * 1024 * 1024 },
});

// Async error wrapper
const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// ─── HELPERS ──────────────────────────────────────────────────
function num(v) {
  if (v === null || v === undefined) return 0;
  const s = String(v).replace(/VND|đ|,|\s/gi, '').trim();
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}

function calcDistanceAllowance(km) {
  const d = Number(km) || 0;
  if (d <= 0) return 0;
  if (d < 5) return 20000;
  if (d < 10) return 40000;
  if (d <= 20) return 70000;
  return 100000 + Math.ceil(d - 20) * 5000;
}

const VN_OFFSET_MS = 7 * 60 * 60 * 1000;

function getVnShiftedDate(baseMs = Date.now()) {
  return new Date(baseMs + VN_OFFSET_MS);
}

function getVnIsoDate(offsetDays = 0) {
  const d = getVnShiftedDate(Date.now() + offsetDays * 86400000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function getVnYearMonth() {
  return getVnIsoDate().slice(0, 7);
}

function getVnDateTime(offsetHours = 0) {
  const d = getVnShiftedDate(Date.now() + offsetHours * 3600000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${y}-${m}-${day} ${hh}:${mm}`;
}

function getIsoDateDow(isoDateStr) {
  const m = String(isoDateStr || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return -1;
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).getUTCDay();
}

function evaluateToanNhatCutoff(expectedDate, expectedTime) {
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

async function nextSlipNo(type) {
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

async function nextHandoverNo(docType) {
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

async function nextTicketNo() {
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

async function nextBm03No() {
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

async function nextBm04No() {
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

async function logAudit(req, action, entityType, entityId, summary, beforeObj = null, afterObj = null) {
  try {
    const u = req?.user || {};
    await dbRun(
      `INSERT INTO audit_logs (created_at, user_id, user_email, user_name, user_role, action, entity_type, entity_id, summary, before_json, after_json)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      [
        getVnDateTime(),
        u.id || null,
        u.email || '',
        u.full_name || 'System',
        u.role || '',
        action,
        entityType,
        String(entityId || ''),
        String(summary || ''),
        beforeObj ? JSON.stringify(beforeObj).slice(0, 2000) : '',
        afterObj ? JSON.stringify(afterObj).slice(0, 2000) : '',
      ]
    );
  } catch (err) {
    console.warn('[Audit] Failed to write audit log:', err.message);
  }
}

async function getLockedAllowanceMonth(dateStr) {
  const ym = String(dateStr || '').slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(ym)) return null;
  return dbGet('SELECT * FROM allowance_locks WHERE month_ym = ?', [ym]);
}

async function calcWarehouse9005Footprint(includeItems = false, latestByStoreMap = null) {
  let latestMap = latestByStoreMap;
  if (!latestMap) {
    const rowsM = await dbAll(`SELECT store_code, MAX(target_month) as m FROM erp_snapshots WHERE store_code IN ('9005','3001','1001') GROUP BY store_code`);
    latestMap = new Map(rowsM.map(r => [r.store_code, r.m]));
  }
  const latest = latestMap.get('9005') || '202611';
  const latest3001 = latestMap.get('3001') || '202611';
  const latest1001 = latestMap.get('1001') || '';

  const rows = await dbAll(includeItems ? `
    SELECT e.barcode, e.product_name, e.supplier_code, e.close_qty, e.close_cst,
           p.supplier_name, p.category, p.product_family, p.unit,
           p.box_w_cm, p.box_d_cm, p.box_h_cm, p.qty_per_pcs, p.qty_per_box, p.max_stack,
           COALESCE(s3.close_qty, 0) as stock_3001,
           COALESCE(s1.close_qty, 0) as stock_1001
    FROM erp_snapshots e
    LEFT JOIN products p ON p.barcode = e.barcode
    LEFT JOIN erp_snapshots s3 ON s3.barcode = e.barcode AND s3.store_code = '3001' AND s3.target_month = ?
    LEFT JOIN erp_snapshots s1 ON s1.barcode = e.barcode AND s1.store_code = '1001' AND s1.target_month = ?
    WHERE e.store_code = '9005' AND e.target_month = ? AND e.close_qty > 0
  ` : `
    SELECT e.barcode, e.supplier_code, e.close_qty, e.close_cst,
           p.supplier_name, p.box_w_cm, p.box_d_cm, p.qty_per_pcs, p.qty_per_box, p.max_stack
    FROM erp_snapshots e
    LEFT JOIN products p ON p.barcode = e.barcode
    WHERE e.store_code = '9005' AND e.target_month = ? AND e.close_qty > 0
  `, includeItems ? [latest3001, latest1001, latest] : [latest]);

  let totalArea = 0;
  let totalQty = 0;
  let totalCost = 0;
  const bySupplier = new Map();
  const items = [];

  for (const r of rows) {
    const w = r.box_w_cm || 0;
    const d = r.box_d_cm || 0;
    const h = r.box_h_cm || 0;
    const baseArea = (w * d) / 10000;
    const denom = (r.qty_per_pcs || 1) * (r.qty_per_box || 1);
    const maxStack = Math.max(1, r.max_stack || 1);
    const positions = baseArea > 0 ? Math.ceil((r.close_qty / denom) / maxStack) : 0;
    const footprint = positions * baseArea * 1.15;
    const supName = r.supplier_name || r.supplier_code || 'Khác';

    totalArea += footprint;
    totalQty += r.close_qty;
    totalCost += r.close_cst || 0;

    const cur = bySupplier.get(supName) || { supplier: supName, supplier_code: r.supplier_code || '', sku_count: 0, qty: 0, area_m2: 0, cost: 0 };
    cur.sku_count += 1;
    cur.qty += r.close_qty;
    cur.area_m2 += footprint;
    cur.cost += r.close_cst || 0;
    bySupplier.set(supName, cur);

    if (includeItems) {
      items.push({
        barcode: r.barcode,
        product_name: r.product_name,
        supplier: supName,
        supplier_code: r.supplier_code || '',
        category: r.category || '',
        product_family: r.product_family || '',
        unit: r.unit || 'Cái',
        close_qty: Math.round(r.close_qty),
        stock_3001: Math.round(r.stock_3001 || 0),
        stock_1001: Math.round(r.stock_1001 || 0),
        close_cst: Math.round(r.close_cst || 0),
        box_w_cm: w,
        box_d_cm: d,
        box_h_cm: h,
        qty_per_pcs: r.qty_per_pcs || 1,
        qty_per_box: r.qty_per_box || 1,
        max_stack: maxStack,
        is_sofa: isSofaProduct(r.product_name),
        base_area_m2: Number(baseArea.toFixed(4)),
        positions,
        footprint_m2: Number(footprint.toFixed(2)),
        est_monthly_cost: Math.round(footprint * 109000),
      });
    }
  }

  const suppliers = Array.from(bySupplier.values())
    .sort((a, b) => b.area_m2 - a.area_m2)
    .map(s => ({
      ...s,
      qty: Math.round(s.qty),
      cost: Math.round(s.cost),
      area_m2: Number(s.area_m2.toFixed(2)),
      share_pct: totalArea > 0 ? Number(((s.area_m2 / totalArea) * 100).toFixed(1)) : 0,
      est_monthly_cost: Math.round(s.area_m2 * 109000),
    }));

  return {
    target_month: latest,
    cap_m2: 300,
    sku_count: rows.length,
    total_area_m2: Number(totalArea.toFixed(2)),
    utilization_pct: Number(((totalArea / 300) * 100).toFixed(1)),
    overflow_blocks_50m2: totalArea > 300 ? Math.ceil((totalArea - 300) / 50) : 0,
    total_qty: Math.round(totalQty),
    total_cost: Math.round(totalCost),
    suppliers,
    ...(includeItems ? { items: items.sort((a, b) => b.footprint_m2 - a.footprint_m2) } : {}),
  };
}

async function calcStore3001Inventory(includeItems = false, latestByStoreMap = null, last3Months = null) {
  let latestMap = latestByStoreMap;
  if (!latestMap) {
    const rowsM = await dbAll(`SELECT store_code, MAX(target_month) as m FROM erp_snapshots WHERE store_code IN ('9005','3001','1001') GROUP BY store_code`);
    latestMap = new Map(rowsM.map(r => [r.store_code, r.m]));
  }
  const latest3001 = latestMap.get('3001') || '202611';
  const latest9005 = latestMap.get('9005') || '202611';
  const latest1001 = latestMap.get('1001') || '';

  let m3 = last3Months;
  if (includeItems && (!m3 || !m3.length)) {
    const months = await dbAll(`SELECT DISTINCT target_month FROM erp_snapshots WHERE store_code = '3001' ORDER BY target_month DESC LIMIT 3`);
    m3 = months.map(r => r.target_month);
  }
  const ph3 = m3 && m3.length ? m3.map(() => '?').join(',') : '?';
  const mArgs3 = m3 && m3.length ? m3 : [latest3001];

  const rows = await dbAll(includeItems ? `
    SELECT e.barcode, e.product_name, e.supplier_code, e.close_qty, e.close_cst, e.sales_qty, e.sales_amt,
           p.supplier_name, p.category, p.product_family, p.unit, p.retail_price,
           COALESCE(s9.close_qty, 0) as stock_9005,
           COALESCE(s1.close_qty, 0) as stock_1001,
           COALESCE(r3.sold_3m, 0) as sold_3m
    FROM erp_snapshots e
    LEFT JOIN products p ON p.barcode = e.barcode
    LEFT JOIN erp_snapshots s9 ON s9.barcode = e.barcode AND s9.store_code = '9005' AND s9.target_month = ?
    LEFT JOIN erp_snapshots s1 ON s1.barcode = e.barcode AND s1.store_code = '1001' AND s1.target_month = ?
    LEFT JOIN (
      SELECT barcode, SUM(sales_qty) as sold_3m
      FROM erp_snapshots WHERE store_code = '3001' AND target_month IN (${ph3})
      GROUP BY barcode
    ) r3 ON r3.barcode = e.barcode
    WHERE e.store_code = '3001' AND e.target_month = ? AND e.close_qty > 0
  ` : `
    SELECT e.barcode, e.supplier_code, e.close_qty, e.close_cst, e.sales_qty, e.sales_amt,
           p.supplier_name
    FROM erp_snapshots e
    LEFT JOIN products p ON p.barcode = e.barcode
    WHERE e.store_code = '3001' AND e.target_month = ? AND e.close_qty > 0
  `, includeItems ? [latest9005, latest1001, ...mArgs3, latest3001] : [latest3001]);

  let totalQty = 0;
  let totalCost = 0;
  let totalSalesAmt = 0;
  let totalSalesQty = 0;
  const bySupplier = new Map();
  const items = [];

  for (const r of rows) {
    const qty = Number(r.close_qty || 0);
    const cost = Number(r.close_cst || 0);
    const salesAmt = Number(r.sales_amt || 0);
    const salesQty = Number(r.sales_qty || 0);
    const supName = r.supplier_name || r.supplier_code || 'Khác';

    totalQty += qty;
    totalCost += cost;
    totalSalesAmt += salesAmt;
    totalSalesQty += salesQty;

    const cur = bySupplier.get(supName) || {
      supplier: supName,
      supplier_code: r.supplier_code || '',
      sku_count: 0,
      qty: 0,
      cost: 0,
      sales_amt: 0,
      sales_qty: 0,
    };
    cur.sku_count += 1;
    cur.qty += qty;
    cur.cost += cost;
    cur.sales_amt += salesAmt;
    cur.sales_qty += salesQty;
    bySupplier.set(supName, cur);

    if (includeItems) {
      items.push({
        barcode: r.barcode,
        product_name: r.product_name,
        supplier: supName,
        supplier_code: r.supplier_code || '',
        category: r.category || '',
        product_family: r.product_family || '',
        unit: r.unit || 'Cái',
        close_qty: Math.round(qty),
        stock_9005: Math.round(r.stock_9005 || 0),
        stock_1001: Math.round(r.stock_1001 || 0),
        close_cst: Math.round(cost),
        sales_qty: Math.round(salesQty),
        sales_amt: Math.round(salesAmt),
        sold_3m: Math.round(r.sold_3m || 0),
        retail_price: Math.round(r.retail_price || 0),
      });
    }
  }

  const suppliers = Array.from(bySupplier.values())
    .sort((a, b) => b.cost - a.cost)
    .map(s => ({
      ...s,
      qty: Math.round(s.qty),
      cost: Math.round(s.cost),
      cost_m: Number((s.cost / 1e6).toFixed(1)),
      sales_amt: Math.round(s.sales_amt),
      sales_qty: Math.round(s.sales_qty),
      share_pct: totalCost > 0 ? Number(((s.cost / totalCost) * 100).toFixed(1)) : 0,
    }));

  return {
    target_month: latest3001,
    sku_count: rows.length,
    total_qty: Math.round(totalQty),
    total_cost: Math.round(totalCost),
    total_sales_amt: Math.round(totalSalesAmt),
    total_sales_qty: Math.round(totalSalesQty),
    suppliers,
    ...(includeItems ? { items: items.sort((a, b) => b.close_cst - a.close_cst) } : {}),
  };
}

// ─── 0. PUBLIC HEALTH & AUTH ROUTES ───────────────────────────
// Zero-DB lightweight health probe for Render & free keep-alive pings (burns 0 Turso row reads!)
app.head('/api/health', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.status(204).end();
});

app.get('/api/health', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    ok: true,
    mode: isCloudDb() ? 'turso-cloud' : 'local-sqlite',
    vn_time: getVnDateTime(),
    uptime_s: Math.round(process.uptime()),
  });
});

app.post('/api/auth/login', wrap(async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  if (!email || !password) return res.status(400).json({ error: 'Vui lòng nhập Email và Mật khẩu.' });

  const user = await dbGet('SELECT * FROM users WHERE LOWER(email) = ?', [email]);
  if (!user || !user.active || !verifyPassword(password, user.password_hash)) {
    return res.status(401).json({ error: 'Email hoặc mật khẩu không đúng (hoặc tài khoản đã bị khóa).' });
  }
  const token = signToken(user);
  res.json({
    token,
    user: { id: user.id, email: user.email, full_name: user.full_name, role: user.role, department: user.department },
  });
}));

// Require authentication for all remaining /api/* routes
app.use('/api', requireAuth);

app.get('/api/auth/me', (req, res) => {
  res.json({ user: req.user, mode: isCloudDb() ? 'turso-cloud' : 'local-sqlite' });
});

app.post('/api/auth/change-password', wrap(async (req, res) => {
  const currentPwd = String(req.body.current_password || '');
  const newPwd = String(req.body.new_password || '').trim();
  if (!currentPwd || newPwd.length < 6) {
    return res.status(400).json({ error: 'Vui lòng nhập mật khẩu hiện tại và mật khẩu mới tối thiểu 6 ký tự.' });
  }
  const user = await dbGet('SELECT * FROM users WHERE id = ?', [req.user.id]);
  if (!user || !verifyPassword(currentPwd, user.password_hash)) {
    return res.status(400).json({ error: 'Mật khẩu hiện tại không chính xác.' });
  }
  const newHash = hashPassword(newPwd);
  await dbRun('UPDATE users SET password_hash = ? WHERE id = ?', [newHash, req.user.id]);
  invalidateAuthCache(req.user.id);
  const freshToken = signToken({ ...user, password_hash: newHash });
  res.json({ ok: true, token: freshToken });
}));

// ─── USER SHARING & RBAC (ADMIN ONLY - Google Sheets Style) ───
app.get('/api/users', requireRoles('ADMIN'), wrap(async (req, res) => {
  const users = await dbAll('SELECT id, email, full_name, role, department, active, created_at FROM users ORDER BY id ASC');
  res.json(users);
}));

app.get('/api/users/mailer-status', requireRoles('ADMIN'), (req, res) => {
  res.json({ configured: isMailerConfigured() });
});

app.post('/api/users', requireRoles('ADMIN'), wrap(async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const fullName = String(req.body.full_name || '').trim();
  const role = ['ADMIN', 'EDITOR', 'KTV', 'VIEWER'].includes(req.body.role) ? req.body.role : 'VIEWER';
  const password = String(req.body.password || 'benom2026');
  const department = String(req.body.department || 'benom').trim();
  if (!email || !fullName) return res.status(400).json({ error: 'Vui lòng nhập Email và Họ tên.' });

  const dup = await dbGet('SELECT id FROM users WHERE LOWER(email) = ?', [email]);
  if (dup) return res.status(409).json({ error: `Email ${email} đã tồn tại trong hệ thống.` });

  const r = await dbRun(
    `INSERT INTO users (email, full_name, password_hash, role, department, active) VALUES (?,?,?,?,?,1)`,
    [email, fullName, hashPassword(password), role, department]
  );
  await logAudit(req, 'CREATE_USER', 'USER', email, `Tạo tài khoản ${email} (${role} - ${department})`);

  const origin = process.env.APP_URL || `${req.headers['x-forwarded-proto'] || req.protocol}://${req.get('host')}`;
  let emailResult = { sent: false, configured: isMailerConfigured() };
  if (req.body.send_email !== false) {
    try {
      emailResult = await sendInviteEmail({
        to: email,
        fullName,
        password,
        role,
        appUrl: origin,
        invitedBy: req.user.full_name,
        isReset: false,
      });
    } catch (err) {
      emailResult = { sent: false, configured: true, error: err.message };
    }
  }

  res.json({ id: r.lastInsertRowid, ok: true, email_result: emailResult });
}));

app.put('/api/users/:id', requireRoles('ADMIN'), wrap(async (req, res) => {
  const { id } = req.params;
  const b = req.body;
  const role = ['ADMIN', 'EDITOR', 'KTV', 'VIEWER'].includes(b.role) ? b.role : 'VIEWER';
  let emailResult = null;
  if (b.new_password && String(b.new_password).trim().length >= 4) {
    const newPwd = String(b.new_password).trim();
    await dbRun(
      `UPDATE users SET full_name=?, role=?, department=?, active=?, password_hash=? WHERE id=?`,
      [b.full_name, role, b.department || 'benom', b.active ? 1 : 0, hashPassword(newPwd), id]
    );
    const u = await dbGet('SELECT email, full_name, role FROM users WHERE id = ?', [id]);
    if (u && isMailerConfigured()) {
      const origin = process.env.APP_URL || `${req.headers['x-forwarded-proto'] || req.protocol}://${req.get('host')}`;
      try {
        emailResult = await sendInviteEmail({
          to: u.email,
          fullName: u.full_name,
          password: newPwd,
          role: u.role,
          appUrl: origin,
          invitedBy: req.user.full_name,
          isReset: true,
        });
      } catch (err) {
        emailResult = { sent: false, configured: true, error: err.message };
      }
    }
  } else {
    await dbRun(
      `UPDATE users SET full_name=?, role=?, department=?, active=? WHERE id=?`,
      [b.full_name, role, b.department || 'benom', b.active ? 1 : 0, id]
    );
  }
  invalidateAuthCache(id);
  await logAudit(req, 'UPDATE_USER', 'USER', id, `Cập nhật user #${id} (${b.full_name}): role=${role}, active=${b.active ? 1 : 0}${b.new_password ? ', reset mật khẩu' : ''}`);
  res.json({ ok: true, email_result: emailResult });
}));

app.delete('/api/users/:id', requireRoles('ADMIN'), wrap(async (req, res) => {
  const targetId = Number(req.params.id);
  if (targetId === Number(req.user.id)) {
    return res.status(400).json({ error: 'Không thể tự xóa tài khoản Admin đang đăng nhập!' });
  }
  const targetUser = await dbGet('SELECT email, full_name, role FROM users WHERE id = ?', [targetId]);
  await dbRun('DELETE FROM users WHERE id = ?', [targetId]);
  invalidateAuthCache(targetId);
  await logAudit(req, 'DELETE_USER', 'USER', targetUser?.email || targetId, `Xóa tài khoản ${targetUser?.email || targetId}`, targetUser, null);
  res.json({ ok: true });
}));

// ─── 1. DASHBOARD & ERP ANALYTICS (PARALLELIZED + ON-DEMAND DRILLDOWN) ───
app.get('/api/dashboard', wrap(async (req, res) => {
  const cached = getServerCache('dashboard:summary');
  if (cached) return res.json(cached);

  // Batch 1: all independent KPI & trend queries in parallel (1 Turso RTT instead of 10!)
  const [orderStats, tracking3plRaw, ticketStats, qcStats, csatStats, rawTrend, rawTrend9005, latestRows] = await Promise.all([
    dbGet(`
      SELECT COUNT(*) as total_orders,
             COALESCE(SUM(CASE WHEN require_install = 1 THEN 1 ELSE 0 END), 0) as install_orders,
             COALESCE(SUM(CASE WHEN status = 'Done' THEN 1 ELSE 0 END), 0) as done_orders,
             COALESCE(SUM(shipping_fee_3pl), 0) as total_3pl_cost,
             COALESCE(SUM(customer_paid_fee), 0) as total_cust_fee,
             COALESCE(SUM(CASE WHEN is_promo_free_ship = 1 THEN 1 ELSE 0 END), 0) as promo_free_orders
      FROM orders
      WHERE status != 'Merged' AND merged_into_order_id IS NULL
    `),
    dbGet(`
      SELECT
        COALESCE(SUM(CASE WHEN COALESCE(merged_into, '') = '' THEN 1 ELSE 0 END), 0) as slip_count,
        COALESCE(SUM(fee_3pl), 0) as total_3pl_cost,
        COALESCE(SUM(delivery_cust_pay), 0) as total_delivery_cust,
        COALESCE(SUM(install_cust_pay), 0) as total_install_cust,
        COALESCE(SUM(delivery_cust_pay + install_cust_pay), 0) as total_cust_fee,
        COALESCE(SUM(net_sales_excl_tax), 0) as total_net_sales,
        COALESCE(SUM(CASE WHEN COALESCE(merged_into, '') = '' AND delivery_cust_pay = 0 AND install_cust_pay = 0 THEN 1 ELSE 0 END), 0) as freeship_count
      FROM delivery_tracking
      WHERE COALESCE(merged_into, '') = ''
         OR merged_into IN (SELECT slip_no FROM delivery_tracking WHERE COALESCE(merged_into, '') = '')
    `),
    dbGet(`
      SELECT COUNT(*) as total,
             COALESCE(SUM(CASE WHEN status NOT IN ('Closed','Resolved') THEN 1 ELSE 0 END), 0) as open_count
      FROM warranty_tickets
    `),
    dbGet(`
      SELECT COUNT(*) as skus, COALESCE(SUM(defective_qty), 0) as units
      FROM qc_factory_returns WHERE status != 'Closed'
    `),
    dbGet(`
      SELECT COUNT(*) as count, ROUND(AVG(csat_rating), 2) as avg_rating
      FROM handovers WHERE csat_rating > 0
    `),
    dbAll(`
      SELECT target_month,
             COUNT(*) as active_skus,
             ROUND(SUM(sales_qty), 0) as sales_qty,
             ROUND(SUM(sales_amt), 0) as sales_amt,
             ROUND(SUM(cogs), 0) as cogs,
             ROUND(SUM(close_qty), 0) as close_qty,
             ROUND(SUM(close_cst), 0) as close_cst,
             SUM(CASE WHEN close_qty < 0 THEN 1 ELSE 0 END) as neg_skus
      FROM erp_snapshots
      WHERE store_code = '3001'
      GROUP BY target_month ORDER BY target_month ASC
    `),
    dbAll(`
      SELECT target_month,
             COUNT(*) as active_skus_9005,
             ROUND(SUM(close_qty), 0) as close_qty_9005,
             ROUND(SUM(close_cst), 0) as close_cst_9005
      FROM erp_snapshots
      WHERE store_code = '9005'
      GROUP BY target_month ORDER BY target_month ASC
    `),
    dbAll(`SELECT store_code, MAX(target_month) as m FROM erp_snapshots WHERE store_code IN ('9005','3001','1001') GROUP BY store_code`),
  ]);

  const wh9005TrendMap = new Map(rawTrend9005.map(r => [r.target_month, r]));
  const store3001Trend = rawTrend.map(r => {
    const t9 = wh9005TrendMap.get(r.target_month);
    return {
      ...r,
      close_qty_9005: num(t9?.close_qty_9005),
      close_cst_9005: num(t9?.close_cst_9005),
      gp_pct: r.sales_amt > 0 ? Number((((r.sales_amt - r.cogs) / r.sales_amt) * 100).toFixed(1)) : 0,
    };
  });

  const latestMap = new Map(latestRows.map(r => [r.store_code, r.m]));
  const latest3001 = store3001Trend.length ? store3001Trend[store3001Trend.length - 1].target_month : (latestMap.get('3001') || '202611');
  const latest9005 = latestMap.get('9005') || '202611';
  const last3Months = store3001Trend.slice(-3).map(x => x.target_month);
  const ph = last3Months.length ? last3Months.map(() => '?').join(',') : '?';
  const mArgs = last3Months.length ? last3Months : [latest3001];

  // Batch 2: dependent analytics in parallel (skips heavy items[] and Top 50 lists until requested!)
  const [wh9005, wh3001, negativeStock, replenishAlerts, slowMoving, slowMovingTotal, bestSellers, bestSellersTotal] = await Promise.all([
    calcWarehouse9005Footprint(false, latestMap),
    calcStore3001Inventory(false, latestMap, last3Months),
    dbAll(`
      SELECT barcode, product_name, close_qty, store_code
      FROM erp_snapshots
      WHERE store_code = '3001' AND target_month = ? AND close_qty < 0
      ORDER BY close_qty ASC
    `, [latest3001]),
    dbAll(`
      SELECT s3.barcode, s3.product_name, s3.close_qty as stock_3001,
             COALESCE(s9.close_qty, 0) as stock_9005,
             COALESCE(r3.sold_3m, 0) as sold_3m,
             COALESCE(p.is_top_50, 0) as is_top_50,
             COALESCE(p.min_stock_3001, 2) as min_stock
      FROM erp_snapshots s3
      LEFT JOIN erp_snapshots s9 ON s9.barcode = s3.barcode AND s9.store_code = '9005' AND s9.target_month = ?
      LEFT JOIN (
        SELECT barcode, SUM(sales_qty) as sold_3m
        FROM erp_snapshots WHERE store_code = '3001' AND target_month IN (${ph})
        GROUP BY barcode
      ) r3 ON r3.barcode = s3.barcode
      LEFT JOIN products p ON p.barcode = s3.barcode
      WHERE s3.store_code = '3001' AND s3.target_month = ?
        AND COALESCE(r3.sold_3m, 0) >= 2 AND s3.close_qty <= 1 AND COALESCE(s9.close_qty, 0) > 0
      ORDER BY r3.sold_3m DESC
    `, [latest9005, ...mArgs, latest3001]),
    dbAll(`
      SELECT s3.barcode, s3.product_name, s3.close_qty,
             COALESCE(s9.close_qty, 0) as stock_9005,
             ROUND(s3.close_cst, 0) as close_cst,
             COALESCE(p.supplier_name, s3.supplier_code) as supplier
      FROM erp_snapshots s3
      LEFT JOIN erp_snapshots s9 ON s9.barcode = s3.barcode AND s9.store_code = '9005' AND s9.target_month = ?
      LEFT JOIN (
        SELECT barcode, SUM(sales_qty) as sold_3m
        FROM erp_snapshots WHERE store_code = '3001' AND target_month IN (${ph})
        GROUP BY barcode
      ) r3 ON r3.barcode = s3.barcode
      LEFT JOIN products p ON p.barcode = s3.barcode
      WHERE s3.store_code = '3001' AND s3.target_month = ?
        AND s3.close_qty > 0 AND COALESCE(r3.sold_3m, 0) <= 0
      ORDER BY s3.close_cst DESC LIMIT 6
    `, [latest9005, ...mArgs, latest3001]),
    dbGet(`
      SELECT COUNT(*) as count, ROUND(COALESCE(SUM(s3.close_cst), 0), 0) as total_cost
      FROM erp_snapshots s3
      LEFT JOIN (
        SELECT barcode, SUM(sales_qty) as sold_3m
        FROM erp_snapshots WHERE store_code = '3001' AND target_month IN (${ph})
        GROUP BY barcode
      ) r3 ON r3.barcode = s3.barcode
      WHERE s3.store_code = '3001' AND s3.target_month = ?
        AND s3.close_qty > 0 AND COALESCE(r3.sold_3m, 0) <= 0
    `, [...mArgs, latest3001]),
    dbAll(`
      SELECT r.barcode,
             COALESCE(NULLIF(p.name_vn,''), MAX(r.product_name)) as product_name,
             COALESCE(NULLIF(p.supplier_name,''), MAX(r.supplier_code), 'Khác') as supplier,
             ROUND(SUM(r.sales_qty), 0) as sold_qty,
             ROUND(SUM(r.sales_amt), 0) as sales_amt,
             ROUND(SUM(r.cogs), 0) as cogs,
             COALESCE(s3.close_qty, 0) as stock_3001,
             COALESCE(s9.close_qty, 0) as stock_9005,
             COALESCE(p.min_stock_3001, 2) as min_stock
      FROM erp_snapshots r
      LEFT JOIN products p ON p.barcode = r.barcode
      LEFT JOIN erp_snapshots s3 ON s3.barcode = r.barcode AND s3.store_code = '3001' AND s3.target_month = ?
      LEFT JOIN erp_snapshots s9 ON s9.barcode = r.barcode AND s9.store_code = '9005' AND s9.target_month = ?
      WHERE r.store_code = '3001' AND r.target_month IN (${ph})
        AND COALESCE(NULLIF(p.item_type,''), 'PRODUCT') = 'PRODUCT'
      GROUP BY r.barcode
      HAVING SUM(r.sales_qty) > 0
      ORDER BY SUM(r.sales_amt) DESC LIMIT 6
    `, [latest3001, latest9005, ...mArgs]),
    dbGet(`
      SELECT COUNT(*) as count,
             ROUND(COALESCE(SUM(sold_qty), 0), 0) as total_qty,
             ROUND(COALESCE(SUM(sales_amt), 0), 0) as total_sales_amt
      FROM (
        SELECT r.barcode, SUM(r.sales_qty) as sold_qty, SUM(r.sales_amt) as sales_amt
        FROM erp_snapshots r
        LEFT JOIN products p ON p.barcode = r.barcode
        WHERE r.store_code = '3001' AND r.target_month IN (${ph})
          AND COALESCE(NULLIF(p.item_type,''), 'PRODUCT') = 'PRODUCT'
        GROUP BY r.barcode
        HAVING SUM(r.sales_qty) > 0
      )
    `, mArgs),
  ]);

  const tracking3plStats = {
    slip_count: num(tracking3plRaw?.slip_count),
    total_3pl_cost: num(tracking3plRaw?.total_3pl_cost),
    total_delivery_cust: num(tracking3plRaw?.total_delivery_cust),
    total_install_cust: num(tracking3plRaw?.total_install_cust),
    total_cust_fee: num(tracking3plRaw?.total_cust_fee),
    total_net_sales: num(tracking3plRaw?.total_net_sales),
    freeship_count: num(tracking3plRaw?.freeship_count),
    fee_to_sales_pct: num(tracking3plRaw?.total_net_sales) > 0
      ? Number(((num(tracking3plRaw?.total_3pl_cost) / num(tracking3plRaw?.total_net_sales)) * 100).toFixed(2))
      : 0,
  };

  const payload = {
    orderStats, tracking3plStats, ticketStats, qcStats, csatStats,
    wh9005, wh3001, store3001Trend, latest3001,
    negativeStock, replenishAlerts,
    slowMoving, slowMovingTotal, slowMovingMonths: last3Months,
    bestSellers, bestSellersTotal, bestSellersMonths: last3Months,
  };
  res.json(setServerCache('dashboard:summary', payload, 45000));
}));

// On-demand Warehouse 9005 per-barcode drilldown (loaded only when user clicks a supplier / opens drilldown)
app.get('/api/dashboard/wh9005-items', wrap(async (req, res) => {
  const cached = getServerCache('dashboard:wh9005-items');
  if (cached) return res.json(cached);
  const full = await calcWarehouse9005Footprint(true);
  const payload = { target_month: full.target_month, items: full.items || [] };
  res.json(setServerCache('dashboard:wh9005-items', payload, 45000));
}));

// Warehouse 9005 Max Stack Management (dedicated panel inside Warehouse 9005)
app.get('/api/warehouse/max-stack', wrap(async (req, res) => {
  const cached = getServerCache('warehouse:max-stack');
  if (cached) return res.json(cached);
  const full = await calcWarehouse9005Footprint(true);
  const payload = {
    ...full,
    sofa_max_stack: SOFA_MAX_STACK,
    safe_stack_height_cm: SAFE_STACK_HEIGHT_CM,
  };
  res.json(setServerCache('warehouse:max-stack', payload, 30000));
}));

app.put('/api/warehouse/max-stack', requireRoles('ADMIN', 'EDITOR'), wrap(async (req, res) => {
  const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];
  if (rawItems.length === 0) {
    return res.status(400).json({ error: 'Vui lòng gửi ít nhất 1 sản phẩm cần cập nhật Max Stack.' });
  }
  const normalized = [];
  const seen = new Set();
  for (const it of rawItems) {
    const bc = String(it?.barcode || '').trim();
    if (!bc || seen.has(bc)) continue;
    seen.add(bc);
    const ms = Math.round(Number(it?.max_stack));
    if (!Number.isFinite(ms) || ms < 1 || ms > 99) {
      return res.status(400).json({ error: `Max Stack không hợp lệ cho SKU ${bc} (chỉ cho phép 1–99 tầng).` });
    }
    const entry = { barcode: bc, max_stack: ms };
    for (const dimKey of ['box_w_cm', 'box_d_cm', 'box_h_cm']) {
      if (it?.[dimKey] !== undefined && it[dimKey] !== null && it[dimKey] !== '') {
        const v = Number(it[dimKey]);
        if (!Number.isFinite(v) || v < 0 || v > 500) {
          return res.status(400).json({ error: `Kích thước hộp (${dimKey}) không hợp lệ cho SKU ${bc} (0–500 cm).` });
        }
        entry[dimKey] = Number(v.toFixed(1));
      }
    }
    normalized.push(entry);
  }
  if (normalized.length === 0) {
    return res.status(400).json({ error: 'Không có barcode hợp lệ để cập nhật.' });
  }

  const existingRows = await batchQueryByIds(
    `SELECT barcode, name_vn, max_stack, box_w_cm, box_d_cm, box_h_cm FROM products WHERE barcode IN`,
    normalized.map(x => x.barcode)
  );
  const existingMap = new Map(existingRows.map(r => [r.barcode, r]));

  // SOP Guardrail: Sofa / Ghế Bành strictly capped at <= 2 stacking layers
  for (const item of normalized) {
    const cur = existingMap.get(item.barcode);
    if (!cur) continue;
    if (isSofaProduct(cur.name_vn) && item.max_stack > SOFA_MAX_STACK) {
      return res.status(400).json({
        error: `Sản phẩm Sofa "${cur.name_vn}" (${cur.barcode}) chỉ cho phép xếp chồng tối đa ${SOFA_MAX_STACK} tầng.`,
      });
    }
  }

  const stmts = [];
  const changes = [];
  for (const item of normalized) {
    const cur = existingMap.get(item.barcode);
    if (!cur) continue;
    const prevVal = Math.max(1, Number(cur.max_stack) || 1);
    const nextW = item.box_w_cm !== undefined ? item.box_w_cm : (Number(cur.box_w_cm) || 0);
    const nextD = item.box_d_cm !== undefined ? item.box_d_cm : (Number(cur.box_d_cm) || 0);
    const nextH = item.box_h_cm !== undefined ? item.box_h_cm : (Number(cur.box_h_cm) || 0);
    const dimChanged =
      nextW !== (Number(cur.box_w_cm) || 0) ||
      nextD !== (Number(cur.box_d_cm) || 0) ||
      nextH !== (Number(cur.box_h_cm) || 0);

    if (prevVal === item.max_stack && !dimChanged) continue;
    stmts.push({
      sql: `UPDATE products SET max_stack = ?, box_w_cm = ?, box_d_cm = ?, box_h_cm = ? WHERE barcode = ?`,
      args: [item.max_stack, nextW, nextD, nextH, item.barcode],
    });
    changes.push({
      barcode: item.barcode,
      name_vn: cur.name_vn,
      before: { max_stack: prevVal, box: `${cur.box_w_cm || 0}x${cur.box_d_cm || 0}x${cur.box_h_cm || 0}` },
      after: { max_stack: item.max_stack, box: `${nextW}x${nextD}x${nextH}` },
    });
  }

  if (stmts.length > 0) {
    await dbBatch(stmts);
    await logAudit(
      req,
      'UPDATE_MAX_STACK',
      'PRODUCT',
      changes.length === 1 ? changes[0].barcode : 'WH9005',
      `Cập nhật Max Stack / KT hộp Kho 9005 cho ${changes.length} SKU`,
      changes.map(c => ({ barcode: c.barcode, ...c.before })),
      changes.map(c => ({ barcode: c.barcode, ...c.after }))
    );
  }
  clearServerCache();
  const warehouse = await calcWarehouse9005Footprint(true);
  res.json({
    ok: true,
    updated: changes.length,
    warehouse: { ...warehouse, sofa_max_stack: SOFA_MAX_STACK, safe_stack_height_cm: SAFE_STACK_HEIGHT_CM },
  });
}));

app.post('/api/warehouse/max-stack/calibrate', requireRoles('ADMIN', 'EDITOR'), wrap(async (req, res) => {
  const requestedHeight = Number(req.body?.target_height_cm);
  const full = await calcWarehouse9005Footprint(true);
  const items = full.items || [];

  const simulateArea = (heightCm) => {
    let total = 0;
    const updates = [];
    for (const it of items) {
      let next = it.max_stack;
      if (it.is_sofa) {
        next = SOFA_MAX_STACK;
      } else if (it.box_h_cm > 0) {
        next = Math.max(1, Math.min(40, Math.floor(heightCm / it.box_h_cm)));
      }
      const denom = (it.qty_per_pcs || 1) * (it.qty_per_box || 1);
      const baseArea = (it.box_w_cm * it.box_d_cm) / 10000;
      const pos = baseArea > 0 ? Math.ceil((it.close_qty / denom) / next) : 0;
      total += pos * baseArea * 1.15;
      if (next !== it.max_stack) {
        updates.push({ barcode: it.barcode, before: it.max_stack, after: next });
      }
    }
    return { total, updates };
  };

  let chosenHeight = Number.isFinite(requestedHeight) && requestedHeight >= 60 && requestedHeight <= 260
    ? Math.round(requestedHeight)
    : SAFE_STACK_HEIGHT_CM;

  if (!Number.isFinite(requestedHeight)) {
    // Auto-select stacking height cap closest to 300 m² (with Sofa fixed <= 2)
    let bestDiff = Infinity;
    for (let h = 240; h >= 60; h -= 5) {
      const { total } = simulateArea(h);
      const diff = Math.abs(300 - total);
      if (diff < bestDiff) {
        bestDiff = diff;
        chosenHeight = h;
      }
    }
  }

  const sim = simulateArea(chosenHeight);
  let updates = sim.updates;
  // If best height still slightly exceeds 300.5 m² (e.g. non-sofa items have headroom up to 210cm), greedily step up
  if (!Number.isFinite(requestedHeight) && sim.total > 300.5) {
    const curMap = new Map(items.map(it => {
      let s = it.is_sofa ? SOFA_MAX_STACK : (it.box_h_cm > 0 ? Math.max(1, Math.min(40, Math.floor(chosenHeight / it.box_h_cm))) : it.max_stack);
      return [it.barcode, { it, ms: s }];
    }));
    let tot = sim.total;
    const candidates = [...curMap.values()].filter(x => !x.it.is_sofa && x.it.box_w_cm > 0 && x.it.box_d_cm > 0 && x.it.box_h_cm > 0);
    while (tot > 300.5) {
      let bestPick = null;
      let bestSaved = 0;
      for (const c of candidates) {
        const nextMs = c.ms + 1;
        if (nextMs > 40 || nextMs * c.it.box_h_cm > 210) continue;
        const denom = (c.it.qty_per_pcs || 1) * (c.it.qty_per_box || 1);
        const baseArea = (c.it.box_w_cm * c.it.box_d_cm) / 10000;
        const curPos = Math.ceil((c.it.close_qty / denom) / c.ms);
        const nextPos = Math.ceil((c.it.close_qty / denom) / nextMs);
        const saved = (curPos - nextPos) * baseArea * 1.15;
        if (saved > bestSaved) {
          bestSaved = saved;
          bestPick = c;
        }
      }
      if (!bestPick || bestSaved <= 0) break;
      bestPick.ms += 1;
      tot -= bestSaved;
    }
    updates = [];
    for (const c of curMap.values()) {
      if (c.ms !== c.it.max_stack) {
        updates.push({ barcode: c.it.barcode, before: c.it.max_stack, after: c.ms });
      }
    }
  }
  if (updates.length > 0) {
    await dbBatch(updates.map(u => ({ sql: `UPDATE products SET max_stack = ? WHERE barcode = ?`, args: [u.after, u.barcode] })));
    await logAudit(
      req,
      'CALIBRATE_MAX_STACK',
      'PRODUCT',
      'WH9005',
      `Tự cân bằng Max Stack Kho 9005 (trần cao ${chosenHeight} cm, Sofa ≤ ${SOFA_MAX_STACK}): ${updates.length} SKU`,
      null,
      { target_height_cm: chosenHeight, updated_skus: updates.length }
    );
  }
  clearServerCache();
  const warehouse = await calcWarehouse9005Footprint(true);
  res.json({
    ok: true,
    target_height_cm: chosenHeight,
    updated: updates.length,
    warehouse: { ...warehouse, sofa_max_stack: SOFA_MAX_STACK, safe_stack_height_cm: SAFE_STACK_HEIGHT_CM },
  });
}));

// On-demand Store 3001 per-barcode drilldown (loaded only when user clicks a supplier / opens drilldown)
app.get('/api/dashboard/store3001-items', wrap(async (req, res) => {
  const cached = getServerCache('dashboard:store3001-items');
  if (cached) return res.json(cached);
  const full = await calcStore3001Inventory(true);
  const payload = { target_month: full.target_month, items: full.items || [] };
  res.json(setServerCache('dashboard:store3001-items', payload, 45000));
}));

// On-demand Slow-Moving SKUs at Store 3001 for 30 / 60 / 90 days (1 / 2 / 3 latest ERP months)
app.get('/api/dashboard/slow-moving', wrap(async (req, res) => {
  const days = [30, 60, 90].includes(Number(req.query.days)) ? Number(req.query.days) : 90;
  const limit = Math.max(6, Math.min(100, Number(req.query.limit) || 50));
  const cacheKey = `dashboard:slow-moving:${days}:${limit}`;
  const cached = getServerCache(cacheKey);
  if (cached) return res.json(cached);

  const monthCount = days === 30 ? 1 : days === 60 ? 2 : 3;
  const [monthsRows, latest9005Row] = await Promise.all([
    dbAll(`SELECT DISTINCT target_month FROM erp_snapshots WHERE store_code = '3001' ORDER BY target_month DESC LIMIT ?`, [monthCount]),
    dbGet(`SELECT MAX(target_month) as m FROM erp_snapshots WHERE store_code = '9005'`),
  ]);
  const months = monthsRows.map(r => r.target_month);
  const latest3001 = months[0] || '202611';
  const latest9005 = latest9005Row?.m || '202611';
  const ph = months.length ? months.map(() => '?').join(',') : '?';
  const mArgs = months.length ? months : [latest3001];

  const [items, total] = await Promise.all([
    dbAll(`
      SELECT s3.barcode, s3.product_name, s3.close_qty,
             COALESCE(s9.close_qty, 0) as stock_9005,
             ROUND(s3.close_cst, 0) as close_cst,
             COALESCE(p.supplier_name, s3.supplier_code) as supplier
      FROM erp_snapshots s3
      LEFT JOIN erp_snapshots s9 ON s9.barcode = s3.barcode AND s9.store_code = '9005' AND s9.target_month = ?
      LEFT JOIN (
        SELECT barcode, SUM(sales_qty) as sold_w
        FROM erp_snapshots WHERE store_code = '3001' AND target_month IN (${ph})
        GROUP BY barcode
      ) r ON r.barcode = s3.barcode
      LEFT JOIN products p ON p.barcode = s3.barcode
      WHERE s3.store_code = '3001' AND s3.target_month = ?
        AND s3.close_qty > 0 AND COALESCE(r.sold_w, 0) <= 0
      ORDER BY s3.close_cst DESC LIMIT ?
    `, [latest9005, ...mArgs, latest3001, limit]),
    dbGet(`
      SELECT COUNT(*) as count, ROUND(COALESCE(SUM(s3.close_cst), 0), 0) as total_cost
      FROM erp_snapshots s3
      LEFT JOIN (
        SELECT barcode, SUM(sales_qty) as sold_w
        FROM erp_snapshots WHERE store_code = '3001' AND target_month IN (${ph})
        GROUP BY barcode
      ) r ON r.barcode = s3.barcode
      WHERE s3.store_code = '3001' AND s3.target_month = ?
        AND s3.close_qty > 0 AND COALESCE(r.sold_w, 0) <= 0
    `, [...mArgs, latest3001]),
  ]);

  res.json(setServerCache(cacheKey, { days, months: [...months].reverse(), total: total || { count: 0, total_cost: 0 }, items }, 45000));
}));

// On-demand Best-Selling SKUs at Store 3001 for 30 / 60 / 90 days (sorted by Revenue or Qty)
app.get('/api/dashboard/best-sellers', wrap(async (req, res) => {
  const days = [30, 60, 90].includes(Number(req.query.days)) ? Number(req.query.days) : 90;
  const sort = req.query.sort === 'sales_qty' ? 'sales_qty' : 'sales_amt';
  const limit = Math.max(6, Math.min(100, Number(req.query.limit) || 50));
  const cacheKey = `dashboard:best-sellers:${days}:${sort}:${limit}`;
  const cached = getServerCache(cacheKey);
  if (cached) return res.json(cached);

  const monthCount = days === 30 ? 1 : days === 60 ? 2 : 3;
  const [monthsRows, latest9005Row] = await Promise.all([
    dbAll(`SELECT DISTINCT target_month FROM erp_snapshots WHERE store_code = '3001' ORDER BY target_month DESC LIMIT ?`, [monthCount]),
    dbGet(`SELECT MAX(target_month) as m FROM erp_snapshots WHERE store_code = '9005'`),
  ]);
  const months = monthsRows.map(r => r.target_month);
  const latest3001 = months[0] || '202611';
  const latest9005 = latest9005Row?.m || '202611';
  const ph = months.length ? months.map(() => '?').join(',') : '?';
  const mArgs = months.length ? months : [latest3001];
  const orderCol = sort === 'sales_qty' ? 'SUM(r.sales_qty) DESC, SUM(r.sales_amt) DESC' : 'SUM(r.sales_amt) DESC, SUM(r.sales_qty) DESC';

  const [items, total] = await Promise.all([
    dbAll(`
      SELECT r.barcode,
             COALESCE(NULLIF(p.name_vn,''), MAX(r.product_name)) as product_name,
             COALESCE(NULLIF(p.supplier_name,''), MAX(r.supplier_code), 'Khác') as supplier,
             ROUND(SUM(r.sales_qty), 0) as sold_qty,
             ROUND(SUM(r.sales_amt), 0) as sales_amt,
             ROUND(SUM(r.cogs), 0) as cogs,
             COALESCE(s3.close_qty, 0) as stock_3001,
             COALESCE(s9.close_qty, 0) as stock_9005,
             COALESCE(p.min_stock_3001, 2) as min_stock
      FROM erp_snapshots r
      LEFT JOIN products p ON p.barcode = r.barcode
      LEFT JOIN erp_snapshots s3 ON s3.barcode = r.barcode AND s3.store_code = '3001' AND s3.target_month = ?
      LEFT JOIN erp_snapshots s9 ON s9.barcode = r.barcode AND s9.store_code = '9005' AND s9.target_month = ?
      WHERE r.store_code = '3001' AND r.target_month IN (${ph})
        AND COALESCE(NULLIF(p.item_type,''), 'PRODUCT') = 'PRODUCT'
      GROUP BY r.barcode
      HAVING SUM(r.sales_qty) > 0
      ORDER BY ${orderCol} LIMIT ?
    `, [latest3001, latest9005, ...mArgs, limit]),
    dbGet(`
      SELECT COUNT(*) as count,
             ROUND(COALESCE(SUM(sold_qty), 0), 0) as total_qty,
             ROUND(COALESCE(SUM(sales_amt), 0), 0) as total_sales_amt
      FROM (
        SELECT r.barcode, SUM(r.sales_qty) as sold_qty, SUM(r.sales_amt) as sales_amt
        FROM erp_snapshots r
        LEFT JOIN products p ON p.barcode = r.barcode
        WHERE r.store_code = '3001' AND r.target_month IN (${ph})
          AND COALESCE(NULLIF(p.item_type,''), 'PRODUCT') = 'PRODUCT'
        GROUP BY r.barcode
        HAVING SUM(r.sales_qty) > 0
      )
    `, mArgs),
  ]);

  res.json(setServerCache(cacheKey, { days, sort, months: [...months].reverse(), total: total || { count: 0, total_qty: 0, total_sales_amt: 0 }, items }, 45000));
}));

// ─── PURCHASE ORDER / SAFETY STOCK PLANNING (3001 + 9005 & SEASONALITY) ─
const SEASON_PROFILES = {
  NORMAL: {
    id: 'NORMAL',
    label: 'Ngày thường (Chuẩn)',
    multipliers: { A: 1.0, B: 1.0, C: 1.0 },
    extraLeadDays: 0,
    description: 'Tối ưu vòng quay vốn ngày thường dựa trên sức bán thực tế 3–6 tháng.',
  },
  PEAK_BF: {
    id: 'PEAK_BF',
    label: 'Black Friday / Cuối năm',
    multipliers: { A: 1.45, B: 1.35, C: 1.15 },
    extraLeadDays: 3,
    description: 'Ưu tiên tăng +35% đến +45% tồn kho an toàn & +3 ngày đệm cho mùa sale cuối năm.',
  },
  PEAK_TET: {
    id: 'PEAK_TET',
    label: 'Cao điểm Tết Nguyên Đán',
    multipliers: { A: 1.65, B: 1.5, C: 1.25 },
    extraLeadDays: 10,
    description: 'Ưu tiên tăng +50% đến +65% tồn kho an toàn & +10 ngày đệm lịch nghỉ Tết của xưởng/NCC.',
  },
};

function normSupKey(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function getSuggestedSeason() {
  const m = getVnShiftedDate().getUTCMonth() + 1;
  if (m === 11) return 'PEAK_BF';
  if (m === 12 || m === 1) return 'PEAK_TET';
  return 'NORMAL';
}

function resolvePartnerForProduct(p, partnerByCode, partnerByNorm, partnersList) {
  const code = String(p.supplier_code || '').trim();
  if (code && partnerByCode.has(code)) return partnerByCode.get(code);
  const supNorm = normSupKey(p.supplier_name);
  if (supNorm && partnerByNorm.has(supNorm)) return partnerByNorm.get(supNorm);
  if (supNorm.length >= 4) {
    for (const pt of partnersList) {
      const pNorm = normSupKey(pt.name);
      if (pNorm && (pNorm.includes(supNorm) || supNorm.includes(pNorm))) return pt;
    }
  }
  return null;
}

async function computePurchaseDataset(seasonInput) {
  const season = SEASON_PROFILES[seasonInput] ? seasonInput : 'NORMAL';
  const cacheKey = `dashboard:purchase-dataset:${season}`;
  const cached = getServerCache(cacheKey);
  if (cached) return cached;

  const seasonCfg = SEASON_PROFILES[season];
  const [latestRows, monthRows3001, products, partners] = await Promise.all([
    dbAll(`SELECT store_code, MAX(target_month) as m FROM erp_snapshots WHERE store_code IN ('3001','9005') GROUP BY store_code`),
    dbAll(`SELECT DISTINCT target_month FROM erp_snapshots WHERE store_code = '3001' ORDER BY target_month DESC LIMIT 6`),
    dbAll(`
      SELECT barcode, name_vn, supplier_code, supplier_name, product_family,
             cost_price, retail_price, min_stock_3001, is_top_50, unit, status
      FROM products
      WHERE COALESCE(NULLIF(item_type,''), 'PRODUCT') = 'PRODUCT'
        AND LOWER(COALESCE(status,'')) NOT LIKE '%discontinue%'
    `),
    dbAll(`SELECT * FROM partners ORDER BY name ASC`),
  ]);

  const latestMap = new Map(latestRows.map(r => [r.store_code, r.m]));
  const latest3001 = latestMap.get('3001') || '202611';
  const latest9005 = latestMap.get('9005') || '202611';
  const months6 = monthRows3001.map(r => r.target_month);
  if (months6.length === 0) months6.push(latest3001);
  const months3 = months6.slice(0, 3);
  const m6Set = new Set(months6);
  const m3Set = new Set(months3);
  const ph6 = months6.map(() => '?').join(',');

  const [salesRows, stock3001Rows, stock9005Rows] = await Promise.all([
    dbAll(
      `SELECT barcode, target_month, SUM(sales_qty) as qty FROM erp_snapshots WHERE store_code = '3001' AND target_month IN (${ph6}) GROUP BY barcode, target_month`,
      months6
    ),
    dbAll(`SELECT barcode, close_qty FROM erp_snapshots WHERE store_code = '3001' AND target_month = ?`, [latest3001]),
    dbAll(`SELECT barcode, close_qty FROM erp_snapshots WHERE store_code = '9005' AND target_month = ?`, [latest9005]),
  ]);

  const s3Map = new Map(stock3001Rows.map(r => [r.barcode, Number(r.close_qty) || 0]));
  const s9Map = new Map(stock9005Rows.map(r => [r.barcode, Number(r.close_qty) || 0]));
  const salesMap = new Map();
  for (const r of salesRows) {
    if (!salesMap.has(r.barcode)) salesMap.set(r.barcode, new Map());
    salesMap.get(r.barcode).set(r.target_month, Math.max(0, Number(r.qty) || 0));
  }

  const partnerByCode = new Map(partners.map(pt => [String(pt.code || '').trim(), pt]));
  const partnerByNorm = new Map(partners.map(pt => [normSupKey(pt.name), pt]));

  const skuCountBySupplier = new Map();
  const rows = [];

  for (const p of products) {
    const partner = resolvePartnerForProduct(p, partnerByCode, partnerByNorm, partners);
    if (partner && String(partner.partner_type || '').toUpperCase() === 'DISCONTINUE') continue;

    const supName = partner?.name || p.supplier_name || 'Chưa phân loại NCC';
    const supCode = partner?.code || p.supplier_code || '';
    const partnerType = partner?.partner_type || 'TRADING';
    skuCountBySupplier.set(supName, (skuCountBySupplier.get(supName) || 0) + 1);

    const stock3001 = s3Map.get(p.barcode) || 0;
    const stock9005 = s9Map.get(p.barcode) || 0;
    const totalStock = stock3001 + stock9005;
    const effectiveStock = Math.max(0, totalStock);

    const mSales = salesMap.get(p.barcode);
    let sold3m = 0;
    let sold6m = 0;
    let peakMonthly = 0;
    const series6 = [];
    if (mSales) {
      for (const m of months6) {
        if (!m6Set.has(m)) continue;
        const v = mSales.get(m) || 0;
        series6.push(v);
        sold6m += v;
        if (m3Set.has(m)) sold3m += v;
        if (v > peakMonthly) peakMonthly = v;
      }
    }

    const avg3m = months3.length > 0 ? sold3m / months3.length : 0;
    const avg6m = months6.length > 0 ? sold6m / months6.length : 0;
    const baseMonthlyVel = months6.length >= 4 ? (0.7 * avg3m + 0.3 * avg6m) : avg3m;

    let stdMonthly = 0;
    if (series6.length > 1 && avg6m > 0) {
      const variance = series6.reduce((acc, v) => acc + Math.pow(v - avg6m, 2), 0) / series6.length;
      stdMonthly = Math.sqrt(variance);
    }

    const isTop50 = Number(p.is_top_50) === 1;
    const abcTier = (isTop50 || baseMonthlyVel >= 8) ? 'A' : (baseMonthlyVel >= 2 ? 'B' : 'C');
    const zVal = abcTier === 'A' ? 1.65 : abcTier === 'B' ? 1.28 : 1.04;

    const isFactory = String(partnerType).toUpperCase() === 'FACTORY';
    const baseLeadDays = isFactory ? 30 : partner?.partner_type === 'TRADING' ? 14 : 21;
    const reviewDays = isFactory ? 45 : 30;
    const floorBufferDays = isFactory ? 10 : 7;
    const leadTimeDays = baseLeadDays + seasonCfg.extraLeadDays;

    const seasonFactor = seasonCfg.multipliers[abcTier];
    const adjMonthlyVel = baseMonthlyVel * seasonFactor;
    const adjDailyVel = adjMonthlyVel / 30;

    const statSs = zVal * (stdMonthly / 30) * Math.sqrt(leadTimeDays) * seasonFactor;
    const floorSs = adjDailyVel * floorBufferDays;
    const displayFloor = Math.max(Number(p.min_stock_3001) || 0, abcTier === 'A' ? 2 : (baseMonthlyVel > 0 ? 1 : 0));
    const safetyStock = (baseMonthlyVel > 0 || isTop50)
      ? Math.max(displayFloor, Math.ceil(Math.max(statSs, floorSs)))
      : displayFloor;

    const reorderPoint = (baseMonthlyVel > 0 || isTop50)
      ? Math.ceil(adjDailyVel * leadTimeDays) + safetyStock
      : displayFloor;
    const targetStock = (baseMonthlyVel > 0 || isTop50)
      ? Math.ceil(adjDailyVel * (leadTimeDays + reviewDays)) + safetyStock
      : displayFloor;
    const suggestedOrderQty = (totalStock <= reorderPoint && (baseMonthlyVel > 0 || isTop50 || totalStock < 0))
      ? Math.max(1, targetStock - effectiveStock)
      : 0;
    const docDays = adjDailyVel > 0 ? Math.round(effectiveStock / adjDailyVel) : 999;

    let urgency = 'SAFE';
    if (baseMonthlyVel > 0 || isTop50 || totalStock < 0) {
      if (totalStock < 0 || (totalStock === 0 && baseMonthlyVel > 0) || totalStock < safetyStock) urgency = 'CRITICAL';
      else if (totalStock <= reorderPoint) urgency = 'WARNING';
    }

    rows.push({
      barcode: p.barcode,
      product_name: p.name_vn,
      unit: p.unit || 'Cái',
      supplier_code: supCode,
      supplier_name: supName,
      partner_type: partnerType,
      partner_category: partner?.category || p.product_family || '',
      partner_contact: partner?.contact_info || '',
      abc_tier: abcTier,
      stock_3001: stock3001,
      stock_9005: stock9005,
      total_stock: totalStock,
      sold_3m: Math.round(sold3m),
      sold_6m: Math.round(sold6m),
      peak_monthly: Math.round(peakMonthly),
      base_monthly_vel: Number(baseMonthlyVel.toFixed(1)),
      adj_monthly_vel: Number(adjMonthlyVel.toFixed(1)),
      season_factor: seasonFactor,
      lead_time_days: leadTimeDays,
      safety_stock: safetyStock,
      reorder_point: reorderPoint,
      target_stock: targetStock,
      suggested_order_qty: suggestedOrderQty,
      doc_days: docDays,
      urgency,
      cost_price: Number(p.cost_price) || 0,
    });
  }

  const urgRank = { CRITICAL: 0, WARNING: 1, SAFE: 2 };
  rows.sort((a, b) => {
    const ur = urgRank[a.urgency] - urgRank[b.urgency];
    if (ur !== 0) return ur;
    if (a.doc_days !== b.doc_days) return a.doc_days - b.doc_days;
    return b.adj_monthly_vel - a.adj_monthly_vel;
  });

  const supAgg = new Map();
  let criticalCount = 0;
  let warningCount = 0;
  for (const r of rows) {
    if (r.urgency === 'CRITICAL') criticalCount++;
    else if (r.urgency === 'WARNING') warningCount++;
    const cur = supAgg.get(r.supplier_name) || { name: r.supplier_name, count: 0, need_count: 0 };
    cur.count++;
    if (r.urgency !== 'SAFE') cur.need_count++;
    supAgg.set(r.supplier_name, cur);
  }
  const suppliers = [...supAgg.values()].sort((a, b) => b.need_count - a.need_count || b.count - a.count || a.name.localeCompare(b.name));

  const dataset = {
    season,
    suggested_season: getSuggestedSeason(),
    season_meta: seasonCfg,
    latest3001,
    latest9005,
    skuCountBySupplier,
    summary: {
      total_active: rows.length,
      critical_count: criticalCount,
      warning_count: warningCount,
      need_order_count: criticalCount + warningCount,
    },
    suppliers,
    rows,
  };
  return setServerCache(cacheKey, dataset, 60000);
}

app.get('/api/dashboard/purchase-suggestions', wrap(async (req, res) => {
  const dataset = await computePurchaseDataset(String(req.query.season || 'NORMAL'));
  const urgency = String(req.query.urgency || 'NEED_ORDER');
  const supplier = String(req.query.supplier || 'ALL').trim();
  const q = String(req.query.q || '').trim().toLowerCase();
  const limit = Math.max(1, Math.min(200, Number(req.query.limit) || 12));
  const offset = Math.max(0, Number(req.query.offset) || 0);

  const filtered = dataset.rows.filter(r => {
    if (urgency === 'NEED_ORDER' && r.urgency === 'SAFE') return false;
    if (urgency === 'CRITICAL' && r.urgency !== 'CRITICAL') return false;
    if (supplier && supplier !== 'ALL' && r.supplier_name !== supplier) return false;
    if (q) {
      return (
        String(r.barcode).toLowerCase().includes(q) ||
        String(r.product_name || '').toLowerCase().includes(q) ||
        String(r.supplier_name || '').toLowerCase().includes(q)
      );
    }
    return true;
  });

  res.setHeader('X-Total-Count', String(filtered.length));
  res.json({
    season: dataset.season,
    suggested_season: dataset.suggested_season,
    season_meta: dataset.season_meta,
    latest3001: dataset.latest3001,
    latest9005: dataset.latest9005,
    summary: {
      ...dataset.summary,
      filtered_count: filtered.length,
    },
    suppliers: dataset.suppliers,
    items: filtered.slice(offset, offset + limit),
  });
}));

app.get('/api/dashboard/supplier-info', wrap(async (req, res) => {
  const season = String(req.query.season || 'NORMAL');
  const supplierQuery = String(req.query.supplier || '').trim();
  const supplierNameFallback = String(req.query.supplier_name || supplierQuery).trim();
  const focusBarcode = String(req.query.barcode || '').trim();

  const [dataset, partners] = await Promise.all([
    computePurchaseDataset(season),
    dbAll(`SELECT * FROM partners ORDER BY name ASC`),
  ]);

  const qNorm = normSupKey(supplierQuery);
  const nameNorm = normSupKey(supplierNameFallback);
  const partner = partners.find(pt =>
    (supplierQuery && String(pt.code || '').trim() === supplierQuery) ||
    (qNorm && normSupKey(pt.name) === qNorm) ||
    (nameNorm && normSupKey(pt.name) === nameNorm) ||
    (nameNorm.length >= 4 && (normSupKey(pt.name).includes(nameNorm) || nameNorm.includes(normSupKey(pt.name))))
  );

  let focusItem = focusBarcode ? dataset.rows.find(r => r.barcode === focusBarcode) || null : null;
  if (!focusItem && focusBarcode) {
    const prod = await dbGet(`SELECT barcode, name_vn, supplier_code, supplier_name, unit, min_stock_3001 FROM products WHERE barcode = ?`, [focusBarcode]);
    if (prod) {
      focusItem = {
        barcode: prod.barcode,
        product_name: prod.name_vn,
        unit: prod.unit || 'Cái',
        supplier_code: partner?.code || prod.supplier_code || '',
        supplier_name: partner?.name || prod.supplier_name || supplierNameFallback,
        stock_3001: 0,
        stock_9005: 0,
        total_stock: 0,
        adj_monthly_vel: 0,
        safety_stock: Number(prod.min_stock_3001) || 2,
        reorder_point: Number(prod.min_stock_3001) || 2,
        suggested_order_qty: Number(prod.min_stock_3001) || 2,
      };
    }
  }

  const matchSupName = partner?.name || focusItem?.supplier_name || supplierNameFallback;
  const matchNorm = normSupKey(matchSupName);
  const supItems = dataset.rows.filter(r =>
    r.barcode !== focusBarcode &&
    ((partner?.code && r.supplier_code === partner.code) || normSupKey(r.supplier_name) === matchNorm || normSupKey(r.supplier_name) === nameNorm)
  );
  const otherLowStock = supItems.filter(r => r.urgency !== 'SAFE').slice(0, 20);
  const isFactory = String(partner?.partner_type || focusItem?.partner_type || '').toUpperCase() === 'FACTORY';
  const seasonCfg = SEASON_PROFILES[season] || SEASON_PROFILES.NORMAL;

    res.json({
    supplier: {
      code: partner?.code || focusItem?.supplier_code || supplierQuery || '',
      name: partner?.name || matchSupName || 'Nhà cung cấp benom',
      partner_type: partner?.partner_type || (isFactory ? 'FACTORY' : 'TRADING'),
      category: partner?.category || focusItem?.partner_category || '',
      contact_info: partner?.contact_info || '',
      legal_name: partner?.legal_name || '',
      tax_code: partner?.tax_code || '',
      address: partner?.address || '',
      bank_account: partner?.bank_account || '',
      bank_name: partner?.bank_name || '',
      contract_no: partner?.contract_no || '',
      payment_terms: partner?.payment_terms || (isFactory ? '50_50' : '100_NET30'),
      lead_time_days: (isFactory ? 30 : 14) + seasonCfg.extraLeadDays,
      sku_count: dataset.skuCountBySupplier.get(partner?.name || matchSupName) || supItems.length + (focusItem ? 1 : 0),
    },
    focus_item: focusItem,
    other_low_stock_items: otherLowStock,
  });
}));

async function getGuideBarcodeMap() {
  const cached = getServerCache('guides:barcode-map');
  if (cached) return cached;
  const rows = await dbAll(`SELECT id, title, handle, barcodes_json, images_json FROM product_guides WHERE images_json IS NOT NULL AND images_json != '' AND images_json != '[]'`);
  const map = new Map();
  for (const r of rows) {
    let bcs = [];
    let imgs = [];
    try { bcs = JSON.parse(r.barcodes_json || '[]'); } catch { bcs = []; }
    try { imgs = JSON.parse(r.images_json || '[]'); } catch { imgs = []; }
    if (!Array.isArray(imgs) || imgs.length === 0) continue;
    for (const bc of (Array.isArray(bcs) ? bcs : [])) {
      const clean = String(bc || '').trim();
      if (clean && !map.has(clean)) {
        map.set(clean, { guide_id: r.id, guide_title: r.title, guide_handle: r.handle || '', guide_image_count: imgs.length });
      }
    }
  }
  return setServerCache('guides:barcode-map', map, 120000);
}

// ─── 2. MASTER DATA & GUIDES (PAGINATED + LEAN PROJECTION) ─────
const MASTER_DROPDOWN_TAXONOMY = {
  categories: [
    'FURNITURE - Nội thất',
    'LIGHTING - Đèn',
    'HOME ACCESSORIES - Phụ kiện nhà ở',
    'STATIONERY - Văn phòng phẩm',
    'HOME TEXTILES - Sản phẩm vải',
    'Khac',
  ],
  sub_families: [
    'Sofas - Sofa',
    'Armchairs - Ghế bành',
    'Ottomans - Đôn',
    'Sofa Tables - Bàn sofa',
    'Shelves - Kệ',
    'Cabinets - Tủ',
    'Tables - Bàn',
    'Chairs - Ghế',
    'Fabric baskets - Túi vải',
  ],
  product_families: [
    'LIVING ROOM FURNITURE - Nội thất phòng khách',
    'STORAGE FURNITURE - Nội thất lưu trữ',
    'TABLES & CHAIRS - Bàn & Ghế',
    'FLOOR LAMPS - Đèn sàn',
    'TABLE LAMPS - Đèn bàn',
    'DECORATIONS - Đồ trang trí',
    'MIRRORS - Gương',
    'UTILITIES - Đồ gia dụng',
    'ALTAR ITEMS - Đồ thờ cúng',
    'CARDS - Thiệp',
    'SEASONAL STATIONERY - Văn phòng phẩm theo mùa',
    'CUSHIONS - Gối & Vỏ gối',
    'STORAGE - Lưu trữ bằng vải',
    'FUROSHIKI - Khăn gói quà Furoshiki',
    'TABLEWARE - Gốm sứ & ly cốc',
    'FRAGRANCE - Hương thơm',
    'COFFEE - Cà phê',
    'PLANTS - Cây xanh',
    'WELLNESS - Chăm sóc & thư giãn',
    'UMBRELLAS & TOWELS - Ô & khăn',
    'FOOD - Thực phẩm',
  ],
  statuses: ['Active', 'Discontinued', 'Development', 'On Hold', 'Pending Approval'],
  barcode_owners: ['Benom', 'Chua xac dinh'],
  countries: ['Viet Nam', 'Trung Quoc', 'Thai Lan', 'Malaysia', 'An Do', 'Khac'],
  units: ['Cai', 'Bo', 'Hop', 'Chai', 'Tui', 'Cuon', 'Doi', 'Kg'],
  product_types: ['Hàng sản xuất', 'Traffic Builder'],
  pos_statuses: ['Đang bán', 'Ngưng kinh doanh', 'Chưa kích hoạt', 'Không có trên POS 3001'],
};

app.get('/api/master/products/summary', wrap(async (_req, res) => {
  const cached = getServerCache('master:products:summary');
  if (cached) return res.json(cached);

  const [totalsRow, byCatRows, byFamRows, byTypeFamRows] = await Promise.all([
    dbGet(`
      SELECT
        COUNT(*) AS total_skus,
        SUM(CASE WHEN item_type = 'PRODUCT' THEN 1 ELSE 0 END) AS product_skus,
        SUM(CASE WHEN product_type = 'Traffic Builder' THEN 1 ELSE 0 END) AS traffic_builder,
        SUM(CASE WHEN product_type = 'Hàng sản xuất' THEN 1 ELSE 0 END) AS manufactured,
        SUM(CASE WHEN pos_status = 'Đang bán' THEN 1 ELSE 0 END) AS active_pos,
        SUM(CASE WHEN pos_status = 'Ngưng kinh doanh' THEN 1 ELSE 0 END) AS discontinued_pos,
        SUM(CASE WHEN pos_status = 'Chưa kích hoạt' THEN 1 ELSE 0 END) AS inactive_pos,
        SUM(CASE WHEN pos_status = 'Không có trên POS 3001' THEN 1 ELSE 0 END) AS not_on_pos
      FROM products
    `),
    dbAll(`
      SELECT
        COALESCE(NULLIF(TRIM(category), ''), 'Chưa phân loại') AS category,
        COUNT(*) AS total,
        SUM(CASE WHEN pos_status = 'Đang bán' THEN 1 ELSE 0 END) AS selling
      FROM products
      WHERE item_type = 'PRODUCT'
      GROUP BY COALESCE(NULLIF(TRIM(category), ''), 'Chưa phân loại')
      ORDER BY total DESC
    `),
    dbAll(`
      SELECT
        COALESCE(NULLIF(TRIM(category), ''), 'Chưa phân loại') AS category,
        COALESCE(NULLIF(TRIM(product_family), ''), 'Chưa phân loại') AS product_family,
        COUNT(*) AS total,
        SUM(CASE WHEN pos_status = 'Đang bán' THEN 1 ELSE 0 END) AS selling
      FROM products
      WHERE item_type = 'PRODUCT'
      GROUP BY COALESCE(NULLIF(TRIM(category), ''), 'Chưa phân loại'), COALESCE(NULLIF(TRIM(product_family), ''), 'Chưa phân loại')
      ORDER BY total DESC
    `),
    dbAll(`
      SELECT
        COALESCE(NULLIF(TRIM(product_type), ''), 'Khác') AS product_type,
        COALESCE(NULLIF(TRIM(product_family), ''), 'Chưa phân loại') AS product_family,
        COUNT(*) AS total,
        SUM(CASE WHEN pos_status = 'Đang bán' THEN 1 ELSE 0 END) AS selling,
        SUM(CASE WHEN pos_status = 'Ngưng kinh doanh' THEN 1 ELSE 0 END) AS discontinued,
        SUM(CASE WHEN pos_status = 'Chưa kích hoạt' THEN 1 ELSE 0 END) AS inactive,
        SUM(CASE WHEN pos_status = 'Không có trên POS 3001' THEN 1 ELSE 0 END) AS not_on_pos
      FROM products
      WHERE product_type != ''
      GROUP BY COALESCE(NULLIF(TRIM(product_type), ''), 'Khác'), COALESCE(NULLIF(TRIM(product_family), ''), 'Chưa phân loại')
      ORDER BY product_type ASC, total DESC
    `),
  ]);

  res.json(setServerCache('master:products:summary', {
    totals: totalsRow || {},
    by_category: byCatRows || [],
    by_family: byFamRows || [],
    by_type_family: byTypeFamRows || [],
    dropdowns: MASTER_DROPDOWN_TAXONOMY,
  }, 60000));
}));

app.get('/api/master/products', wrap(async (req, res) => {
  const q = (req.query.q || '').trim();
  const type = (req.query.type || '').trim();
  const category = (req.query.category || '').trim();
  const productFamily = (req.query.product_family || '').trim();
  const subFamily = (req.query.sub_family || '').trim();
  const productType = (req.query.product_type || '').trim();
  const posStatus = (req.query.pos_status || '').trim();
  const status = (req.query.status || '').trim();
  const includeStock = req.query.include_stock_9005 === '1';
  const includeStock3001 = req.query.include_stock_3001 === '1';
  const includeAllStock = req.query.include_all_stock === '1';
  const includeDims = req.query.include_dims === '1';
  const defaultLimit = (includeStock || includeStock3001 || includeAllStock) ? 20 : 50;
  const limit = Math.max(1, Math.min(300, Number(req.query.limit) || defaultLimit));
  const offset = Math.max(0, Number(req.query.offset) || 0);

  let latestStockMonth = '';
  const targetStockWh = includeStock ? '9005' : includeStock3001 ? '3001' : '';
  if (targetStockWh) {
    latestStockMonth = (await dbGet(`SELECT MAX(target_month) as m FROM erp_snapshots WHERE store_code = ?`, [targetStockWh]))?.m || '202612';
  }

  let where = ` WHERE 1=1`;
  const filterParams = [];
  if (q) {
    where += ` AND (p.barcode LIKE ? OR p.sku LIKE ? OR p.name_vn LIKE ? OR p.name_en LIKE ? OR p.version_vn LIKE ? OR p.version_en LIKE ? OR p.supplier_name LIKE ? OR p.category LIKE ? OR p.product_family LIKE ?)`;
    filterParams.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
  }
  if (type) {
    where += ` AND p.item_type = ?`;
    filterParams.push(type);
  }
  if (category) {
    if (category === 'Chưa phân loại') where += ` AND COALESCE(TRIM(p.category), '') = ''`;
    else {
      where += ` AND p.category = ?`;
      filterParams.push(category);
    }
  }
  if (productFamily) {
    if (productFamily === 'Chưa phân loại') where += ` AND COALESCE(TRIM(p.product_family), '') = ''`;
    else {
      where += ` AND p.product_family = ?`;
      filterParams.push(productFamily);
    }
  }
  if (subFamily) {
    where += ` AND p.sub_family = ?`;
    filterParams.push(subFamily);
  }
  if (productType) {
    where += ` AND p.product_type = ?`;
    filterParams.push(productType);
  }
  if (posStatus) {
    where += ` AND p.pos_status = ?`;
    filterParams.push(posStatus);
  }
  if (status) {
    where += ` AND p.status = ?`;
    filterParams.push(status);
  }

  const dimCols = includeDims
    ? `, p.qty_per_box`
    : '';
  const cols = `p.barcode, p.sku, p.product_id, p.image_url, p.barcode_owner,
                p.name_vn, p.name_en, p.version_vn, p.version_en,
                p.category, p.product_family, p.sub_family, p.product_type, p.pos_status, p.status,
                p.launching_time, p.item_type, p.supplier_code, p.supplier_name, p.unit,
                p.retail_price, p.cost_price, p.material, p.color, p.volume_ml, p.description,
                p.length_mm, p.width_mm, p.height_mm, p.net_weight_g, p.gross_weight_g,
                p.box_w_cm, p.box_d_cm, p.box_h_cm, p.box_type, p.cbm_m3,
                p.moq, p.packing_qty, p.number_of_ctn, p.max_stack,
                p.p_handling, p.install_level, p.p_installation,
                p.warranty_policy, p.warranty_months, p.shelf_life, p.country,
                p.has_label, p.has_hdlr, p.has_hdbq, p.has_hangtag,
                p.carton_artwork, p.test_qc_report, p.compliance_notes,
                p.product_brief, p.product_photo_link, p.lifecycle_status, p.dev_progress_pct,
                p.min_stock_3001, p.is_top_50,
                COALESCE(p.boxes_per_unit, 1) as boxes_per_unit, COALESCE(p.units_per_box, 1) as units_per_box, COALESCE(p.box_components_json, '') as box_components_json${dimCols}`;
  const orderSql = q
    ? `ORDER BY CASE WHEN p.barcode = ? THEN 0 ELSE 1 END, p.is_top_50 DESC, p.net_weight_g DESC, p.name_vn ASC`
    : `ORDER BY p.is_top_50 DESC, CASE WHEN COALESCE(p.product_type, '') != '' THEN 0 ELSE 1 END, p.net_weight_g DESC, p.name_vn ASC`;
  const selectSql = targetStockWh
    ? `SELECT ${cols}, COALESCE(e.close_qty, 0) as stock_${targetStockWh}
       FROM products p
       LEFT JOIN erp_snapshots e ON e.barcode = p.barcode AND e.store_code = ? AND e.target_month = ?
       ${where} ${orderSql} LIMIT ? OFFSET ?`
    : `SELECT ${cols} FROM products p ${where} ${orderSql} LIMIT ? OFFSET ?`;
  const selectParams = [
    ...(targetStockWh ? [targetStockWh, latestStockMonth] : []),
    ...filterParams,
    ...(q ? [q] : []),
    limit,
    offset,
  ];

  const [countRow, prods, guideMap] = await Promise.all([
    dbGet(`SELECT COUNT(*) as c FROM products p ${where}`, filterParams),
    dbAll(selectSql, selectParams),
    getGuideBarcodeMap(),
  ]);
  res.setHeader('X-Total-Count', String(countRow?.c || prods.length));
  const attachGuide = (p) => {
    const g = guideMap.get(String(p.barcode || '').trim());
    return g ? { ...p, ...g } : p;
  };
  if (!includeAllStock || prods.length === 0) return res.json(prods.map(attachGuide));

  const latestByStore = await dbAll(`SELECT store_code, MAX(target_month) as m FROM erp_snapshots WHERE store_code IN ('9005','3001','1001') GROUP BY store_code`);
  const stockMap = new Map();
  const barcodes = prods.map(p => p.barcode);
  const ph = barcodes.map(() => '?').join(',');
  // Parallelize 3 store stock lookups instead of sequential loop
  const snapBatches = await Promise.all(
    latestByStore
      .filter(row => row.store_code && row.m)
      .map(async row => ({
        store: row.store_code,
        rows: await dbAll(
          `SELECT barcode, close_qty FROM erp_snapshots WHERE store_code = ? AND target_month = ? AND barcode IN (${ph})`,
          [row.store_code, row.m, ...barcodes]
        ),
      }))
  );
  for (const batch of snapBatches) {
    for (const s of batch.rows) {
      const cur = stockMap.get(s.barcode) || { s9005: 0, s3001: 0, s1001: 0 };
      if (batch.store === '9005') cur.s9005 = s.close_qty || 0;
      else if (batch.store === '3001') cur.s3001 = s.close_qty || 0;
      else if (batch.store === '1001') cur.s1001 = s.close_qty || 0;
      stockMap.set(s.barcode, cur);
    }
  }
  res.json(prods.map(p => {
    const st = stockMap.get(p.barcode) || { s9005: 0, s3001: 0, s1001: 0 };
    return attachGuide({ ...p, stock_9005: st.s9005, stock_3001: st.s3001, stock_1001: st.s1001 });
  }));
}));

app.get('/api/master/product-names-en', wrap(async (req, res) => {
  const cached = getServerCache('master:names-en');
  if (cached) return res.json(cached);
  const rows = await dbAll(`
    SELECT barcode, name_vn, name_en
    FROM products
    WHERE COALESCE(TRIM(name_en), '') != ''
  `);
  const byBarcode = {};
  const byVi = {};
  for (const r of rows) {
    const en = String(r.name_en || '').trim();
    if (!en) continue;
    if (r.barcode) byBarcode[r.barcode] = en;
    const vnKey = String(r.name_vn || '').trim().toLowerCase();
    if (vnKey && !byVi[vnKey]) byVi[vnKey] = en;
  }
  res.json(setServerCache('master:names-en', { byBarcode, byVi }, 300000));
}));

app.post('/api/master/products', requireRoles('ADMIN', 'EDITOR'), wrap(async (req, res) => {
  const b = req.body || {};
  const barcode = String(b.barcode || '').trim();
  const nameVn = String(b.name_vn || b.version_vn || '').trim();
  if (!barcode || !nameVn) {
    return res.status(400).json({ error: 'Vui lòng nhập đầy đủ Barcode và Tên sản phẩm (VI).' });
  }
  const existing = await dbGet(`SELECT barcode FROM products WHERE barcode = ?`, [barcode]);
  if (existing) {
    return res.status(409).json({ error: `Barcode "${barcode}" đã tồn tại trong Master Data.` });
  }
  const maxStack = Math.max(1, Math.round(num(b.max_stack) || 1));
  if (isSofaProduct(nameVn) && maxStack > SOFA_MAX_STACK) {
    return res.status(400).json({ error: `Sản phẩm Sofa "${nameVn}" chỉ cho phép xếp chồng tối đa ${SOFA_MAX_STACK} tầng.` });
  }

  await dbRun(`
    INSERT INTO products (
      barcode, sku, product_id, image_url, barcode_owner,
      name_vn, name_en, version_vn, version_en,
      category, product_family, sub_family, product_type, pos_status, status, launching_time,
      item_type, supplier_code, supplier_name, unit,
      retail_price, cost_price, material, color, volume_ml, description,
      length_mm, width_mm, height_mm, net_weight_g, gross_weight_g,
      box_w_cm, box_d_cm, box_h_cm, box_type, cbm_m3,
      moq, packing_qty, number_of_ctn, max_stack,
      p_handling, install_level, p_installation,
      warranty_policy, warranty_months, shelf_life, country,
      has_label, has_hdlr, has_hdbq, has_hangtag,
      carton_artwork, test_qc_report, compliance_notes,
      product_brief, product_photo_link, lifecycle_status, dev_progress_pct,
      min_stock_3001, is_top_50
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
  `, [
    barcode, String(b.sku || '').trim(), String(b.product_id || '').trim(), String(b.image_url || '').trim(), String(b.barcode_owner || 'Benom').trim(),
    nameVn, String(b.name_en || b.version_en || '').trim(), String(b.version_vn || '').trim(), String(b.version_en || '').trim(),
    String(b.category || '').trim(), String(b.product_family || '').trim(), String(b.sub_family || '').trim(),
    String(b.product_type || 'Hàng sản xuất').trim(), String(b.pos_status || 'Chưa kích hoạt').trim(), String(b.status || 'Active').trim(), String(b.launching_time || '').trim(),
    String(b.item_type || 'PRODUCT').trim(), String(b.supplier_code || '').trim(), String(b.supplier_name || '').trim(), String(b.unit || 'Cai').trim(),
    num(b.retail_price), num(b.cost_price), String(b.material || '').trim(), String(b.color || '').trim(), num(b.volume_ml), String(b.description || '').trim(),
    num(b.length_mm), num(b.width_mm), num(b.height_mm), num(b.net_weight_g), num(b.gross_weight_g),
    num(b.box_w_cm), num(b.box_d_cm), num(b.box_h_cm), String(b.box_type || '').trim(), num(b.cbm_m3),
    num(b.moq), num(b.packing_qty), num(b.number_of_ctn), maxStack,
    b.p_handling !== undefined ? num(b.p_handling) : 15000, b.install_level || 'No', b.p_installation !== undefined ? num(b.p_installation) : 0,
    String(b.warranty_policy || 'Không bảo hành').trim(), num(b.warranty_months), String(b.shelf_life || '').trim(), String(b.country || 'Viet Nam').trim(),
    b.has_label ? 1 : 0, b.has_hdlr ? 1 : 0, b.has_hdbq ? 1 : 0, b.has_hangtag ? 1 : 0,
    String(b.carton_artwork || '').trim(), String(b.test_qc_report || '').trim(), String(b.compliance_notes || '').trim(),
    String(b.product_brief || '').trim(), String(b.product_photo_link || '').trim(), String(b.lifecycle_status || '').trim(), num(b.dev_progress_pct),
    num(b.min_stock_3001), b.is_top_50 ? 1 : 0,
  ]);
  clearServerCache();
  await logAudit(req, 'CREATE_SKU_MASTER', 'PRODUCT', barcode, `Thêm mới SKU ${barcode} (${nameVn})`, null, { barcode, name_vn: nameVn, category: b.category || '', product_type: b.product_type || '' });
  res.status(201).json({ ok: true, barcode });
}));

app.put('/api/master/products/:barcode', requireRoles('ADMIN', 'EDITOR'), wrap(async (req, res) => {
  const { barcode } = req.params;
  const b = req.body || {};
  const before = await dbGet(`SELECT * FROM products WHERE barcode = ?`, [barcode]);
  if (!before) return res.status(404).json({ error: 'Không tìm thấy SKU' });

  const pickStr = (k, def = '') => (b[k] !== undefined ? String(b[k] ?? '').trim() : (before[k] ?? def));
  const pickNum = (k, def = 0) => (b[k] !== undefined ? num(b[k]) : (Number(before[k]) || def));
  const pickBool = (k) => (b[k] !== undefined ? (b[k] ? 1 : 0) : (before[k] ? 1 : 0));

  const nextNameVn = pickStr('name_vn', before.name_vn);
  const nextMaxStack = b.max_stack !== undefined ? Math.max(1, Math.round(num(b.max_stack))) : Math.max(1, Number(before.max_stack) || 1);

  if (isSofaProduct(nextNameVn) && nextMaxStack > SOFA_MAX_STACK) {
    return res.status(400).json({ error: `Sản phẩm Sofa "${nextNameVn}" chỉ cho phép xếp chồng tối đa ${SOFA_MAX_STACK} tầng.` });
  }

  await dbRun(`
    UPDATE products SET
      sku=?, product_id=?, image_url=?, barcode_owner=?,
      name_vn=?, name_en=?, version_vn=?, version_en=?,
      category=?, product_family=?, sub_family=?, product_type=?, pos_status=?, status=?, launching_time=?,
      item_type=?, supplier_code=?, supplier_name=?, unit=?,
      retail_price=?, cost_price=?, material=?, color=?, volume_ml=?, description=?,
      length_mm=?, width_mm=?, height_mm=?, net_weight_g=?, gross_weight_g=?,
      box_w_cm=?, box_d_cm=?, box_h_cm=?, box_type=?, cbm_m3=?,
      moq=?, packing_qty=?, number_of_ctn=?, max_stack=?,
      p_handling=?, install_level=?, p_installation=?,
      warranty_policy=?, warranty_months=?, shelf_life=?, country=?,
      has_label=?, has_hdlr=?, has_hdbq=?, has_hangtag=?,
      carton_artwork=?, test_qc_report=?, compliance_notes=?,
      product_brief=?, product_photo_link=?, lifecycle_status=?, dev_progress_pct=?,
      min_stock_3001=?, is_top_50=?
    WHERE barcode=?
  `, [
    pickStr('sku'), pickStr('product_id'), pickStr('image_url'), pickStr('barcode_owner'),
    nextNameVn, pickStr('name_en'), pickStr('version_vn'), pickStr('version_en'),
    pickStr('category'), pickStr('product_family'), pickStr('sub_family'), pickStr('product_type'), pickStr('pos_status'), pickStr('status', 'Active'), pickStr('launching_time'),
    pickStr('item_type', 'PRODUCT'), pickStr('supplier_code'), pickStr('supplier_name'), pickStr('unit', 'Cai'),
    pickNum('retail_price'), pickNum('cost_price'), pickStr('material'), pickStr('color'), pickNum('volume_ml'), pickStr('description'),
    pickNum('length_mm'), pickNum('width_mm'), pickNum('height_mm'), pickNum('net_weight_g'), pickNum('gross_weight_g'),
    pickNum('box_w_cm'), pickNum('box_d_cm'), pickNum('box_h_cm'), pickStr('box_type'), pickNum('cbm_m3'),
    pickNum('moq'), pickNum('packing_qty'), pickNum('number_of_ctn'), nextMaxStack,
    b.p_handling !== undefined ? num(b.p_handling) : (Number(before.p_handling) ?? 15000),
    b.install_level !== undefined ? String(b.install_level || 'No') : (before.install_level || 'No'),
    b.p_installation !== undefined ? num(b.p_installation) : (Number(before.p_installation) || 0),
    pickStr('warranty_policy', 'Không bảo hành'), pickNum('warranty_months'), pickStr('shelf_life'), pickStr('country'),
    pickBool('has_label'), pickBool('has_hdlr'), pickBool('has_hdbq'), pickBool('has_hangtag'),
    pickStr('carton_artwork'), pickStr('test_qc_report'), pickStr('compliance_notes'),
    pickStr('product_brief'), pickStr('product_photo_link'), pickStr('lifecycle_status'), pickNum('dev_progress_pct'),
    pickNum('min_stock_3001'), pickBool('is_top_50'), barcode,
  ]);
  clearServerCache();
  await logAudit(req, 'UPDATE_SKU_MASTER', 'PRODUCT', barcode, `Cập nhật Master Data SKU ${barcode} (${nextNameVn})`, {
    name_vn: before.name_vn, category: before.category, product_family: before.product_family, retail_price: before.retail_price, pos_status: before.pos_status,
  }, {
    name_vn: nextNameVn, category: pickStr('category'), product_family: pickStr('product_family'), retail_price: pickNum('retail_price'), pos_status: pickStr('pos_status'),
  });
  res.json({ ok: true });
}));

app.delete('/api/master/products/:barcode', requireRoles('ADMIN', 'EDITOR'), wrap(async (req, res) => {
  const { barcode } = req.params;
  const before = await dbGet(`SELECT barcode, name_vn, category, product_family FROM products WHERE barcode = ?`, [barcode]);
  if (!before) return res.status(404).json({ error: 'Không tìm thấy SKU để xóa.' });
  await dbRun(`DELETE FROM products WHERE barcode = ?`, [barcode]);
  clearServerCache();
  await logAudit(req, 'DELETE_SKU_MASTER', 'PRODUCT', barcode, `Xóa SKU ${barcode} (${before.name_vn}) khỏi Master Data`, before, null);
  res.json({ ok: true, deleted: barcode });
}));

app.post('/api/master/products/import-csv', requireRoles('ADMIN', 'EDITOR'), upload.single('file'), wrap(async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Chưa chọn file CSV Master Data.' });
  const text = req.file.buffer.toString('utf8');
  const result = await importMasterCsvRows(text);
  clearServerCache();
  await logAudit(req, 'IMPORT_MASTER_CSV', 'PRODUCT', 'batch', `Nạp Master Data CSV (${result.total_processed} SKU: +${result.inserted} mới, ${result.updated} cập nhật)`, null, result);
  res.json({ ok: true, ...result });
}));

app.get('/api/master/lookups', wrap(async (req, res) => {
  const cached = getServerCache('master:lookups');
  if (cached) return res.json(cached);
  const [staff, warehouses, partners] = await Promise.all([
    dbAll('SELECT * FROM staff WHERE active = 1 ORDER BY emp_code, full_name'),
    dbAll('SELECT * FROM warehouses ORDER BY code'),
    dbAll('SELECT * FROM partners ORDER BY partner_type, name'),
  ]);
  res.json(setServerCache('master:lookups', { staff, warehouses, partners }, 120000));
}));

app.put('/api/master/partners/:code', requireRoles('ADMIN', 'EDITOR'), wrap(async (req, res) => {
  const code = String(req.params.code || '').trim();
  const name = String(req.body?.name || '').trim();
  const partnerType = String(req.body?.partner_type || 'TRADING').trim().toUpperCase();
  const category = String(req.body?.category || '').trim();
  const contactInfo = String(req.body?.contact_info || '').trim();
  if (!code || !name) {
    return res.status(400).json({ error: 'Thiếu mã hoặc tên Nhà Cung Cấp.' });
  }
  const before = await dbGet(`SELECT * FROM partners WHERE code = ?`, [code]);
  const legalName = req.body?.legal_name !== undefined ? String(req.body.legal_name || '').trim() : (before?.legal_name || '');
  const taxCode = req.body?.tax_code !== undefined ? String(req.body.tax_code || '').trim() : (before?.tax_code || '');
  const address = req.body?.address !== undefined ? String(req.body.address || '').trim() : (before?.address || '');
  const bankAccount = req.body?.bank_account !== undefined ? String(req.body.bank_account || '').trim() : (before?.bank_account || '');
  const bankName = req.body?.bank_name !== undefined ? String(req.body.bank_name || '').trim() : (before?.bank_name || '');
  const contractNo = req.body?.contract_no !== undefined ? String(req.body.contract_no || '').trim() : (before?.contract_no || '');
  const paymentTerms = req.body?.payment_terms !== undefined ? String(req.body.payment_terms || '').trim() : (before?.payment_terms || '');

  await dbRun(
    `INSERT INTO partners (code, name, partner_type, category, contact_info, legal_name, tax_code, address, bank_account, bank_name, contract_no, payment_terms)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(code) DO UPDATE SET
       name = excluded.name,
       partner_type = excluded.partner_type,
       category = excluded.category,
       contact_info = excluded.contact_info,
       legal_name = excluded.legal_name,
       tax_code = excluded.tax_code,
       address = excluded.address,
       bank_account = excluded.bank_account,
       bank_name = excluded.bank_name,
       contract_no = excluded.contract_no,
       payment_terms = excluded.payment_terms`,
    [code, name, partnerType, category, contactInfo, legalName, taxCode, address, bankAccount, bankName, contractNo, paymentTerms]
  );
  clearServerCache();
  await logAudit(req, 'UPDATE_PARTNER', 'PARTNER', code, `Cập nhật thông tin NCC ${name} (${code})`, before || null, {
    code, name, partner_type: partnerType, category, contact_info: contactInfo, tax_code: taxCode, contract_no: contractNo,
  });
  res.json({
    ok: true,
    partner: {
      code, name, partner_type: partnerType, category, contact_info: contactInfo,
      legal_name: legalName, tax_code: taxCode, address, bank_account: bankAccount, bank_name: bankName, contract_no: contractNo, payment_terms: paymentTerms,
    },
  });
}));

app.post('/api/master/staff', requireRoles('ADMIN', 'EDITOR', 'KTV'), wrap(async (req, res) => {
  const empCode = String(req.body.emp_code || '').trim();
  const fullName = String(req.body.full_name || '').trim();
  const role = String(req.body.role || 'Hỗ trợ lắp đặt').trim();
  const department = String(req.body.department || 'Operations').trim();
  if (!empCode || !fullName) {
    return res.status(400).json({ error: 'Vui lòng nhập đầy đủ Mã NV (ID) và Họ tên Kỹ thuật viên.' });
  }
  await dbRun(
    `INSERT OR REPLACE INTO staff (emp_code, full_name, role, department, active) VALUES (?,?,?,?,1)`,
    [empCode, fullName, role, department]
  );
  res.json({ ok: true, staff: { emp_code: empCode, full_name: fullName, role, department, active: 1 } });
}));

function parseKtvs(row) {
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

function normalizeKtvInput(b, fallbackRow = null) {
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

function parseJsonArraySafe(raw) {
  try {
    const arr = JSON.parse(raw || '[]');
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

app.get('/api/guides', wrap(async (req, res) => {
  const q = (req.query.q || '').trim();
  const summary = req.query.summary === '1';
  const cacheKey = `guides:list:${summary ? '1' : '0'}:${q.toLowerCase()}`;
  const cached = getServerCache(cacheKey);
  if (cached) return res.json(cached);

  const selectCols = summary
    ? `id, title, product_line, guide_type, handle, source_url, barcodes_json, images_json, substr(content_md, 1, 220) as content_md`
    : `id, title, product_line, guide_type, handle, source_url, barcodes_json, images_json, content_md`;
  const orderSql = `ORDER BY CASE WHEN images_json IS NOT NULL AND images_json != '' AND images_json != '[]' THEN 0 ELSE 1 END, product_line ASC, title ASC, id ASC`;

  const rows = q
    ? await dbAll(
        `SELECT ${selectCols} FROM product_guides WHERE title LIKE ? OR product_line LIKE ? OR handle LIKE ? OR barcodes_json LIKE ? OR content_md LIKE ? ${orderSql}`,
        [`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`]
      )
    : await dbAll(`SELECT ${selectCols} FROM product_guides ${orderSql}`);

  const formatted = rows.map(g => {
    const images = parseJsonArraySafe(g.images_json);
    const barcodes = parseJsonArraySafe(g.barcodes_json);
    const cleanText = String(g.content_md || '').replace(/[#*_\\!]|\[.*?\]/g, ' ').replace(/\s+/g, ' ').trim();
    const title = String(g.title || '').trim() || cleanText.slice(0, 80) || `Tài liệu ${g.guide_type || 'HDLR'} #${g.id}`;
    if (!summary) {
      return { ...g, title, images, barcodes, image_count: images.length };
    }
    return {
      id: g.id,
      title,
      product_line: g.product_line || 'Chung',
      guide_type: g.guide_type || 'HDLR',
      handle: g.handle || '',
      source_url: g.source_url || '',
      barcodes,
      images,
      image_count: images.length,
      preview: cleanText.slice(0, 160),
    };
  });
  res.json(setServerCache(cacheKey, formatted, 60000));
}));

// Quick HDLR/HDBQ matcher for KTV on-site inside BM-01 HandoverModal (TASK-14 + official benom.com.vn .webp sheets)
app.get('/api/guides/match', wrap(async (req, res) => {
  const names = String(req.query.names || '').trim().toLowerCase();
  const barcodesParam = String(req.query.barcodes || '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
  const barcodeSet = new Set(barcodesParam);

  const all = await dbAll(`
    SELECT id, title, product_line, guide_type, handle, source_url, barcodes_json, images_json, content_md
    FROM product_guides
    ORDER BY CASE WHEN images_json IS NOT NULL AND images_json != '' AND images_json != '[]' THEN 0 ELSE 1 END, product_line, id
  `);

  const normalized = all.map(g => {
    let title = String(g.title || '').trim();
    if (!title) {
      const firstLine = String(g.content_md || '')
        .split(/\r?\n/)
        .map(l => l.replace(/[#*_\\!]|\[.*?\]/g, '').trim())
        .find(l => l.length > 2);
      title = firstLine ? firstLine.slice(0, 90) : `Tài liệu ${g.guide_type || 'HDLR'} #${g.id}`;
    }
    const images = parseJsonArraySafe(g.images_json);
    const barcodes = parseJsonArraySafe(g.barcodes_json);
    return {
      id: g.id,
      title,
      product_line: g.product_line || 'Chung',
      guide_type: g.guide_type || 'HDLR',
      handle: g.handle || '',
      source_url: g.source_url || '',
      barcodes,
      images,
      image_count: images.length,
      content_md: g.content_md || '',
    };
  });

  if (!names && barcodeSet.size === 0) return res.json(normalized.slice(0, 6));

  const stopWords = new Set(['benom', 'màu', 'trắng', 'nâu', 'đen', 'xám', 'nhiên', 'kích', 'thước', 'loại', 'chiếc', 'thùng', 'chân', 'vải', 'xanh', 'cam', 'tầng']);
  const tokens = Array.from(
    new Set(
      names
        .split(/[\s\-_/(),.+]+/)
        .map(w => w.trim())
        .filter(w => w.length >= 3 && !stopWords.has(w) && !/^\d/.test(w))
    )
  );

  const scored = normalized
    .map(g => {
      let score = 0;
      // 1. Exact ERP barcode match (highest confidence!)
      if (barcodeSet.size > 0 && g.barcodes.some(bc => barcodeSet.has(String(bc).trim()))) {
        score += 120;
      }
      const line = String(g.product_line || '').toLowerCase();
      const titleLow = String(g.title || '').toLowerCase();
      const handleLow = String(g.handle || '').toLowerCase();
      const contentLow = String(g.content_md || '').toLowerCase();

      if (line && line !== 'chung' && names.includes(line)) score += 25;
      for (const tok of tokens) {
        if (titleLow.includes(tok) || handleLow.includes(tok)) score += tok.length >= 4 ? 10 : 5;
        if (contentLow.includes(tok)) score += tok.length >= 4 ? 4 : 2;
      }
      if (score > 0 && g.image_count > 0) score += 20;
      return { guide: g, score };
    })
    .filter(x => x.score > 0)
    .sort((a, b) => b.score - a.score);

  const seen = new Set();
  const deduped = [];
  for (const x of scored) {
    const key = x.guide.handle || String(x.guide.content_md || '').trim().slice(0, 120);
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(x.guide);
    if (deduped.length >= 6) break;
  }

  res.json(deduped.length > 0 ? deduped : normalized.slice(0, 4));
}));

app.get('/api/guides/:id', wrap(async (req, res) => {
  const row = await dbGet('SELECT id, title, product_line, guide_type, handle, source_url, barcodes_json, images_json, content_md FROM product_guides WHERE id = ?', [req.params.id]);
  if (!row) return res.status(404).json({ error: 'Không tìm thấy tài liệu hướng dẫn' });
  const images = parseJsonArraySafe(row.images_json);
  const barcodes = parseJsonArraySafe(row.barcodes_json);
  res.json({ ...row, images, barcodes, image_count: images.length });
}));

// ─── 2B. SPARE PARTS / KHO NGŨ KIM KTV (TASK-15) ──────────────
app.get('/api/spare-parts', wrap(async (req, res) => {
  const cached = getServerCache('spare-parts');
  if (cached) return res.json(cached);
  const [parts, logs] = await Promise.all([
    dbAll('SELECT * FROM spare_parts ORDER BY (stock_qty <= min_stock) DESC, category ASC, name ASC'),
    dbAll('SELECT * FROM spare_part_logs ORDER BY id DESC LIMIT 40'),
  ]);
  res.json(setServerCache('spare-parts', {
    parts: parts.map(p => ({ ...p, is_low_stock: Number(p.stock_qty) <= Number(p.min_stock) })),
    logs,
  }, 45000));
}));

app.post('/api/spare-parts', requireRoles('ADMIN', 'EDITOR'), wrap(async (req, res) => {
  const b = req.body;
  const code = String(b.code || '').trim().toUpperCase();
  const name = String(b.name || '').trim();
  if (!code || !name) return res.status(400).json({ error: 'Vui lòng nhập Mã ngũ kim và Tên vật tư.' });
  const r = await dbRun(
    `INSERT INTO spare_parts (code, name, category, unit, stock_qty, min_stock, location, notes, updated_at) VALUES (?,?,?,?,?,?,?,?,?)`,
    [code, name, b.category || 'Ốc vít & Liên kết', b.unit || 'Cái', num(b.stock_qty), num(b.min_stock) || 10, b.location || 'Store 3001 / Túi đồ KTV', b.notes || '', getVnDateTime()]
  );
  await logAudit(req, 'CREATE_SPARE_PART', 'SPARE_PART', code, `Thêm vật tư ngũ kim ${code} — ${name} (tồn đầu: ${num(b.stock_qty)})`);
  res.json({ id: r.lastInsertRowid, ok: true });
}));

app.post('/api/spare-parts/:id/tx', requireRoles('ADMIN', 'EDITOR', 'KTV'), wrap(async (req, res) => {
  const part = await dbGet('SELECT * FROM spare_parts WHERE id = ?', [req.params.id]);
  if (!part) return res.status(404).json({ error: 'Không tìm thấy vật tư ngũ kim' });
  const txType = req.body.tx_type === 'IN' ? 'IN' : 'OUT';
  const qty = Math.abs(num(req.body.qty));
  if (qty <= 0) return res.status(400).json({ error: 'Số lượng phải lớn hơn 0.' });

  const nextStock = txType === 'IN' ? Number(part.stock_qty) + qty : Math.max(0, Number(part.stock_qty) - qty);
  const nowVn = getVnDateTime();
  const staffName = String(req.body.staff_name || req.user.full_name || '').trim();
  const refDoc = String(req.body.ref_doc || '').trim();
  const notes = String(req.body.notes || '').trim();

  await dbRun(`UPDATE spare_parts SET stock_qty = ?, updated_at = ? WHERE id = ?`, [nextStock, nowVn, part.id]);
  await dbRun(
    `INSERT INTO spare_part_logs (part_id, part_code, part_name, tx_type, qty, staff_name, ref_doc, notes, created_at) VALUES (?,?,?,?,?,?,?,?,?)`,
    [part.id, part.code, part.name, txType, qty, staffName, refDoc, notes, nowVn]
  );
  await logAudit(
    req,
    txType === 'IN' ? 'SPARE_PART_IN' : 'SPARE_PART_OUT',
    'SPARE_PART',
    part.code,
    `${txType === 'IN' ? 'Nhập' : 'Xuất KTV'} ${qty} ${part.unit} ${part.name} (tồn: ${part.stock_qty} → ${nextStock})${refDoc ? ` • ${refDoc}` : ''}`
  );
  res.json({ ok: true, stock_qty: nextStock });
}));

// ─── 3. ORDERS & DISPATCH ─────────────────────────────────────
async function batchQueryByIds(sqlPrefix, ids) {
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

app.get('/api/orders', wrap(async (req, res) => {
  const q = (req.query.q || '').trim();
  const status = (req.query.status || '').trim();
  const limit = Math.max(1, Math.min(200, Number(req.query.limit) || 60));
  const offset = Math.max(0, Number(req.query.offset) || 0);

  let where = ` WHERE 1=1`;
  const params = [];
  if (status) {
    where += ` AND status = ?`;
    params.push(status);
  } else {
    where += ` AND status != 'Merged' AND merged_into_order_id IS NULL`;
  }
  if (q) {
    where += ` AND (invoice_no LIKE ? OR merged_invoices LIKE ? OR customer_name LIKE ? OR customer_phone LIKE ? OR tracking_no LIKE ?)`;
    params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
  }
  const [countRow, orders] = await Promise.all([
    dbGet(`SELECT COUNT(*) as c FROM orders${where}`, params),
    dbAll(`SELECT * FROM orders${where} ORDER BY order_date DESC, id DESC LIMIT ? OFFSET ?`, [...params, limit, offset]),
  ]);
  res.setHeader('X-Total-Count', String(countRow?.c || orders.length));

  const orderIds = orders.map(o => o.id);
  const invoiceNos = Array.from(new Set(orders.map(o => o.invoice_no).filter(Boolean)));

  const [allItems, allHos, mergedChildren, allSlips] = await Promise.all([
    batchQueryByIds(`SELECT id, order_id, barcode, product_name, unit, qty, net_weight_g, source_warehouse, moving_no, orig_order_id, orig_invoice FROM order_items WHERE order_id IN`, orderIds),
    batchQueryByIds(`SELECT id, doc_no, doc_type, invoice_no, status, csat_rating FROM handovers WHERE invoice_no IN`, invoiceNos),
    batchQueryByIds(`SELECT id, invoice_no, customer_name, customer_paid_fee, shipping_fee_3pl, merged_into_order_id FROM orders WHERE merged_into_order_id IN`, orderIds),
    batchQueryByIds(`SELECT id, slip_no, slip_type, ref_invoice, status FROM warehouse_slips WHERE ref_invoice IN`, invoiceNos),
  ]);

  const itemMap = new Map();
  for (const it of allItems) {
    const arr = itemMap.get(it.order_id) || [];
    arr.push(it);
    itemMap.set(it.order_id, arr);
  }
  const hoMap = new Map();
  for (const h of allHos) {
    const arr = hoMap.get(h.invoice_no) || [];
    arr.push(h);
    hoMap.set(h.invoice_no, arr);
  }
  const mergedMap = new Map();
  for (const mc of mergedChildren) {
    const arr = mergedMap.get(mc.merged_into_order_id) || [];
    arr.push(mc);
    mergedMap.set(mc.merged_into_order_id, arr);
  }
  const slipMap = new Map();
  for (const ws of allSlips) {
    const arr = slipMap.get(ws.ref_invoice) || [];
    arr.push(ws);
    slipMap.set(ws.ref_invoice, arr);
  }

  const result = orders.map(o => {
    const items = itemMap.get(o.id) || [];
    const maxWeightG = items.reduce((m, it) => Math.max(m, it.net_weight_g || 0), 0);
    return {
      ...o,
      ktvs: parseKtvs(o),
      items,
      handovers: hoMap.get(o.invoice_no) || [],
      warehouse_slips: slipMap.get(o.invoice_no) || [],
      merged_children: mergedMap.get(o.id) || [],
      requires_two_ktv: maxWeightG >= 25000,
    };
  });
  res.json(result);
}));

async function hydrateOrderByRow(o) {
  if (!o) return null;
  const inv = String(o.invoice_no || '').trim();
  const [items, handovers, merged_children, warehouse_slips] = await Promise.all([
    dbAll(`SELECT id, order_id, barcode, product_name, unit, qty, net_weight_g, source_warehouse, moving_no, orig_order_id, orig_invoice FROM order_items WHERE order_id = ? ORDER BY id ASC`, [o.id]),
    inv ? dbAll(`SELECT id, doc_no, doc_type, invoice_no, status, csat_rating FROM handovers WHERE invoice_no = ? ORDER BY id DESC`, [inv]) : [],
    dbAll(`SELECT id, invoice_no, customer_name, customer_paid_fee, shipping_fee_3pl, merged_into_order_id FROM orders WHERE merged_into_order_id = ?`, [o.id]),
    inv ? dbAll(`SELECT id, slip_no, slip_type, ref_invoice, status FROM warehouse_slips WHERE ref_invoice = ? ORDER BY id DESC`, [inv]) : [],
  ]);
  const maxWeightG = items.reduce((m, it) => Math.max(m, it.net_weight_g || 0), 0);
  return {
    ...o,
    ktvs: parseKtvs(o),
    items,
    handovers,
    warehouse_slips,
    merged_children,
    requires_two_ktv: maxWeightG >= 25000,
  };
}

app.get('/api/orders/by-invoice/:invoiceNo', wrap(async (req, res) => {
  const inv = String(req.params.invoiceNo || '').trim();
  if (!inv) return res.status(400).json({ error: 'Thiếu mã hóa đơn' });
  let row = await dbGet(
    `SELECT * FROM orders WHERE invoice_no = ? ORDER BY CASE WHEN status IN ('Cancelled','Merged') THEN 1 ELSE 0 END, id DESC LIMIT 1`,
    [inv]
  );
  if (!row) {
    row = await dbGet(
      `SELECT * FROM orders WHERE merged_invoices LIKE ? ORDER BY CASE WHEN status IN ('Cancelled','Merged') THEN 1 ELSE 0 END, id DESC LIMIT 1`,
      [`%${inv}%`]
    );
  }
  if (!row) return res.status(404).json({ error: `Không tìm thấy đơn hàng ${inv} bên Điều phối` });
  res.json(await hydrateOrderByRow(row));
}));

app.get('/api/orders/:id', wrap(async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id) || id <= 0) return res.status(400).json({ error: 'Mã đơn hàng không hợp lệ' });
  const row = await dbGet('SELECT * FROM orders WHERE id = ?', [id]);
  if (!row) return res.status(404).json({ error: 'Không tìm thấy đơn hàng' });
  res.json(await hydrateOrderByRow(row));
}));

app.post('/api/orders', requireRoles('ADMIN', 'EDITOR'), wrap(async (req, res) => {
  const b = req.body;
  const items = Array.isArray(b.items) ? b.items : [];
  const reqInstall = b.require_install ? 1 : 0;
  // SOP guardrail: customer self-install (require_install=0) must never carry KTV assignments
  const ktvNorm = reqInstall
    ? normalizeKtvInput(b)
    : { list: [], json: '[]', ktv1_code: '', ktv1_name: '', ktv2_code: '', ktv2_name: '' };

  // Batch-lookup all item barcodes in 1 query instead of N sequential DB round-trips
  const barcodes = Array.from(new Set(items.map(it => String(it.barcode || '').trim()).filter(Boolean)));
  const prodRows = await batchQueryByIds('SELECT * FROM products WHERE barcode IN', barcodes);
  const prodByBarcode = new Map(prodRows.map(p => [p.barcode, p]));

  const requiresTwo = items.some(it => {
    const prod = prodByBarcode.get(String(it.barcode || '').trim());
    return (prod?.net_weight_g || num(it.net_weight_g)) >= 25000;
  });
  if (reqInstall && requiresTwo && ktvNorm.list.length < 2) {
    return res.status(400).json({
      error: 'Quy tắc an toàn Benom: Đơn có sản phẩm ≥ 25 kg bắt buộc phân công tối thiểu 2 KTV!',
    });
  }

  const invoiceNo = String(b.invoice_no || '').trim();
  if (!invoiceNo) {
    return res.status(400).json({ error: 'Vui lòng nhập Mã hóa đơn POS!' });
  }
  // Prevent duplicate orders (e.g., accidental double-click on Save)
  if (!b.allow_duplicate) {
    const dupOrder = await dbGet(`SELECT id, customer_name FROM orders WHERE invoice_no = ? AND status != 'Cancelled' LIMIT 1`, [invoiceNo]);
    if (dupOrder) {
      return res.status(409).json({
        error: `Đơn hàng ${invoiceNo} (${dupOrder.customer_name}) đã tồn tại! Vui lòng mở nút Sửa nếu cần cập nhật.`,
      });
    }
  }

  const defaultWh = b.source_warehouse || '9005';
  const distinctWhs = Array.from(new Set(items.map(it => (it.source_warehouse || defaultWh).trim()).filter(Boolean)));
  const summaryWh = distinctWhs.length > 0 ? distinctWhs.join(' + ') : defaultWh;

  const r = await dbRun(`
    INSERT INTO orders (
      invoice_no, order_date, delivery_date, customer_name, customer_phone, address, region,
      distance_km, carrier, tracking_no, source_warehouse, moving_no, pic_sales, channel,
      shipping_fee_3pl, customer_paid_fee, is_promo_free_ship, require_install, is_stairs,
      ktv1_name, ktv1_code, ktv2_name, ktv2_code, ktvs_json, status, install_status, notes
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
  `, [
    invoiceNo, b.order_date || getVnIsoDate(), b.delivery_date || '',
    b.customer_name || '', String(b.customer_phone || '').trim(), b.address || '', b.region || 'HCM',
    num(b.distance_km), b.carrier || 'Ahamove', b.tracking_no || '', summaryWh,
    b.moving_no || '', b.pic_sales || '', b.channel || '',
    num(b.shipping_fee_3pl), num(b.customer_paid_fee), b.is_promo_free_ship ? 1 : 0,
    reqInstall, b.is_stairs ? 1 : 0,
    ktvNorm.ktv1_name, ktvNorm.ktv1_code, ktvNorm.ktv2_name, ktvNorm.ktv2_code, ktvNorm.json,
    b.status || 'New', reqInstall ? 'Chờ lắp đặt' : 'Không yêu cầu', b.notes || ''
  ]);
  const oid = r.lastInsertRowid;

  if (items.length > 0) {
    await dbBatch(items.map(it => {
      const p = prodByBarcode.get(String(it.barcode || '').trim());
      return {
        sql: `INSERT INTO order_items (order_id, barcode, product_name, unit, qty, net_weight_g, warranty_months, warranty_policy, p_handling_unit, p_installation_unit, source_warehouse, moving_no) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
        args: [
          oid, it.barcode || '', it.product_name || p?.name_vn || '', it.unit || p?.unit || 'Cái',
          num(it.qty) || 1, p?.net_weight_g || num(it.net_weight_g),
          p?.warranty_months || 0, p?.warranty_policy || 'Không bảo hành',
          p ? p.p_handling : 15000, p ? p.p_installation : 0,
          (it.source_warehouse || defaultWh).trim(),
          String(it.moving_no || b.moving_no || '').trim(),
        ],
      };
    }));
  }

  // Sync carrier & 3PL fee to delivery_tracking if this POS slip already exists there
  if (invoiceNo && (b.carrier || num(b.shipping_fee_3pl) > 0)) {
    await dbRun(`
      UPDATE delivery_tracking
      SET carrier_3pl = CASE WHEN carrier_3pl = '' AND ? != '' THEN ? ELSE carrier_3pl END,
          fee_3pl = CASE WHEN fee_3pl = 0 AND ? > 0 THEN ? ELSE fee_3pl END,
          updated_at = datetime('now', '+7 hours')
      WHERE slip_no = ?
    `, [b.carrier || '', b.carrier || '', num(b.shipping_fee_3pl), num(b.shipping_fee_3pl), invoiceNo]);
  }
  res.json({ id: oid, ok: true });
}));

app.put('/api/orders/:id', requireRoles('ADMIN', 'EDITOR'), wrap(async (req, res) => {
  const { id } = req.params;
  const b = req.body;
  const existing = await dbGet('SELECT * FROM orders WHERE id = ?', [id]);
  if (!existing) return res.status(404).json({ error: 'Không tìm thấy đơn hàng' });

  const nextRequireInstall = b.require_install !== undefined ? (b.require_install ? 1 : 0) : existing.require_install;
  // SOP guardrail: customer self-install (require_install=0) clears KTV assignment so no allowance leaks
  const ktvNorm = nextRequireInstall
    ? normalizeKtvInput(b, existing)
    : { list: [], json: '[]', ktv1_code: '', ktv1_name: '', ktv2_code: '', ktv2_name: '' };
  const nextStatus = b.status ?? existing.status;

  // Guardrail (TASK-13): Block edits to allowance-affecting fields on orders in a LOCKED allowance month
  const existingPeriodDate = existing.delivery_date || existing.order_date;
  const lockedInfo = existing.require_install ? await getLockedAllowanceMonth(existingPeriodDate) : null;
  if (lockedInfo) {
    const allowanceChanged =
      (b.distance_km !== undefined && num(b.distance_km) !== num(existing.distance_km)) ||
      (b.is_stairs !== undefined && (b.is_stairs ? 1 : 0) !== existing.is_stairs) ||
      (b.require_install !== undefined && nextRequireInstall !== existing.require_install) ||
      (b.delivery_date !== undefined && String(b.delivery_date) !== String(existing.delivery_date || '')) ||
      (ktvNorm.json !== JSON.stringify(parseKtvs(existing)));
    if (allowanceChanged) {
      return res.status(423).json({
        error: `Kỳ phụ cấp ${lockedInfo.month_ym} đã được KHÓA bởi ${lockedInfo.locked_by} (${lockedInfo.locked_at}). Admin cần Mở khóa kỳ trước khi sửa km/thang bộ/KTV/ngày giao.`,
      });
    }
  }

  // Batch-lookup updated item barcodes once (eliminates N+1 queries on Turso Cloud)
  const hasItemsUpdate = Array.isArray(b.items);
  const prodByBarcode = new Map();
  if (hasItemsUpdate && b.items.length > 0) {
    const bcs = Array.from(new Set(b.items.map(it => String(it.barcode || '').trim()).filter(Boolean)));
    const prodRows = await batchQueryByIds('SELECT * FROM products WHERE barcode IN', bcs);
    for (const p of prodRows) prodByBarcode.set(p.barcode, p);
  }

  // Enforce >= 25kg safety lock on updates as well (unless order is Cancelled)
  if (nextRequireInstall && nextStatus !== 'Cancelled') {
    let maxWeight = 0;
    if (hasItemsUpdate) {
      for (const it of b.items) {
        const prod = prodByBarcode.get(String(it.barcode || '').trim());
        maxWeight = Math.max(maxWeight, prod?.net_weight_g || num(it.net_weight_g));
      }
    } else {
      const wRow = await dbGet('SELECT MAX(net_weight_g) as max_w FROM order_items WHERE order_id = ?', [id]);
      maxWeight = wRow?.max_w || 0;
    }
    if (maxWeight >= 25000 && ktvNorm.list.length < 2) {
      return res.status(400).json({
        error: 'Quy tắc an toàn Benom: Đơn có sản phẩm ≥ 25 kg bắt buộc phân công tối thiểu 2 KTV!',
      });
    }
  }

  const nextCarrier = b.carrier ?? existing.carrier;
  const nextFee3pl = b.shipping_fee_3pl !== undefined ? num(b.shipping_fee_3pl) : existing.shipping_fee_3pl;
  const defaultWh = b.source_warehouse ?? existing.source_warehouse ?? '9005';
  const distinctWhs = hasItemsUpdate
    ? Array.from(new Set(b.items.map(it => (it.source_warehouse || '9005').trim()).filter(Boolean)))
    : [];
  const nextSourceWh = distinctWhs.length > 0 ? distinctWhs.join(' + ') : defaultWh;
  const nextInstallStatus = !nextRequireInstall
    ? 'Không yêu cầu'
    : (b.install_status ?? existing.install_status);

  await dbRun(`
    UPDATE orders SET
      invoice_no=?, customer_name=?, customer_phone=?, address=?, region=?, source_warehouse=?,
      status=?, carrier=?, tracking_no=?, distance_km=?, shipping_fee_3pl=?,
      customer_paid_fee=?, is_promo_free_ship=?, is_stairs=?, require_install=?,
      ktv1_name=?, ktv1_code=?, ktv2_name=?, ktv2_code=?, ktvs_json=?,
      install_status=?, delivery_date=?, notes=?
    WHERE id=?
  `, [
    b.invoice_no !== undefined ? String(b.invoice_no).trim() : existing.invoice_no,
    b.customer_name ?? existing.customer_name,
    b.customer_phone !== undefined ? String(b.customer_phone).trim() : existing.customer_phone,
    b.address ?? existing.address,
    b.region ?? existing.region,
    nextSourceWh,
    nextStatus,
    nextCarrier,
    b.tracking_no ?? existing.tracking_no,
    b.distance_km !== undefined ? num(b.distance_km) : existing.distance_km,
    nextFee3pl,
    b.customer_paid_fee !== undefined ? num(b.customer_paid_fee) : existing.customer_paid_fee,
    b.is_promo_free_ship !== undefined ? (b.is_promo_free_ship ? 1 : 0) : existing.is_promo_free_ship,
    b.is_stairs !== undefined ? (b.is_stairs ? 1 : 0) : existing.is_stairs,
    nextRequireInstall,
    ktvNorm.ktv1_name, ktvNorm.ktv1_code, ktvNorm.ktv2_name, ktvNorm.ktv2_code, ktvNorm.json,
    nextInstallStatus,
    b.delivery_date ?? existing.delivery_date,
    b.notes ?? existing.notes,
    id
  ]);

  if (hasItemsUpdate) {
    const itemStmts = [
      { sql: 'DELETE FROM order_items WHERE order_id = ?', args: [id] },
      ...b.items.map(it => {
        const p = prodByBarcode.get(String(it.barcode || '').trim());
        return {
          sql: `INSERT INTO order_items (order_id, barcode, product_name, unit, qty, net_weight_g, warranty_months, warranty_policy, p_handling_unit, p_installation_unit, source_warehouse, moving_no, orig_order_id, orig_invoice) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          args: [
            id, it.barcode || '', it.product_name || p?.name_vn || '', it.unit || p?.unit || 'Cái',
            num(it.qty) || 1, p?.net_weight_g || num(it.net_weight_g),
            p?.warranty_months || 0, p?.warranty_policy || 'Không bảo hành',
            p ? p.p_handling : num(it.p_handling_unit) || 15000,
            p ? p.p_installation : num(it.p_installation_unit) || 0,
            (it.source_warehouse || '9005').trim(),
            String(it.moving_no || '').trim(),
            it.orig_order_id ?? null,
            String(it.orig_invoice || '').trim(),
          ],
        };
      }),
    ];
    await dbBatch(itemStmts);
  }

  // Sync edited customer info (name, phone, address, warehouse) to any linked handovers (BM-01 / BM-05)
  const nextCustName = b.customer_name ?? existing.customer_name;
  const nextCustPhone = b.customer_phone !== undefined ? String(b.customer_phone).trim() : existing.customer_phone;
  const nextAddr = b.address ?? existing.address;
  await dbRun(
    `UPDATE handovers SET customer_name=?, customer_phone=?, address=?, warehouse_code=? WHERE order_id=? OR invoice_no=?`,
    [nextCustName, nextCustPhone, nextAddr, nextSourceWh, id, existing.invoice_no]
  );

  // 2-way sync carrier & 3PL fee to delivery_tracking if linked by invoice_no (supports explicit 0)
  if (existing.invoice_no) {
    const syncFee = b.shipping_fee_3pl !== undefined ? 1 : 0;
    await dbRun(`
      UPDATE delivery_tracking
      SET carrier_3pl = CASE WHEN ? != '' THEN ? ELSE carrier_3pl END,
          fee_3pl = CASE WHEN ? = 1 THEN ? ELSE fee_3pl END,
          area = CASE WHEN ? != '' THEN ? ELSE area END,
          updated_at = datetime('now', '+7 hours')
      WHERE slip_no = ?
    `, [nextCarrier || '', nextCarrier || '', syncFee, nextFee3pl, b.region || '', b.region || '', existing.invoice_no]);
  }
  await logAudit(req, 'UPDATE_ORDER', 'ORDER', existing.invoice_no || id, `Cập nhật ĐH ${existing.invoice_no}: ${existing.status}→${nextStatus}, Kho ${nextSourceWh}, 3PL ${nextCarrier} (${nextFee3pl}đ)`, {
    status: existing.status, carrier: existing.carrier, shipping_fee_3pl: existing.shipping_fee_3pl, distance_km: existing.distance_km, is_stairs: existing.is_stairs
  }, {
    status: nextStatus, carrier: nextCarrier, shipping_fee_3pl: nextFee3pl, distance_km: b.distance_km !== undefined ? num(b.distance_km) : existing.distance_km, is_stairs: b.is_stairs !== undefined ? (b.is_stairs ? 1 : 0) : existing.is_stairs
  });
  res.json({ ok: true });
}));

app.delete('/api/orders/:id', requireRoles('ADMIN', 'EDITOR'), wrap(async (req, res) => {
  const { id } = req.params;
  const existing = await dbGet('SELECT * FROM orders WHERE id = ?', [id]);
  if (!existing) return res.status(404).json({ error: 'Không tìm thấy đơn hàng' });
  const periodDate = existing.delivery_date || existing.order_date;
  const lockedInfo = existing.require_install ? await getLockedAllowanceMonth(periodDate) : null;
  if (lockedInfo) {
    return res.status(423).json({ error: `Kỳ phụ cấp ${lockedInfo.month_ym} đã bị KHÓA — không thể xóa đơn trong kỳ đã chốt.` });
  }
  await dbRun('DELETE FROM order_items WHERE order_id = ?', [id]);
  await dbRun('DELETE FROM orders WHERE id = ?', [id]);
  await logAudit(req, 'DELETE_ORDER', 'ORDER', existing.invoice_no || id, `Xóa đơn hàng ${existing.invoice_no} (${existing.customer_name})`, { invoice_no: existing.invoice_no, customer_name: existing.customer_name }, null);
  res.json({ ok: true });
}));

app.post('/api/orders/:id/generate-xk', requireRoles('ADMIN', 'EDITOR'), wrap(async (req, res) => {
  const o = await dbGet('SELECT * FROM orders WHERE id = ?', [req.params.id]);
  if (!o) return res.status(404).json({ error: 'Không tìm thấy đơn hàng' });
  const allItems = await dbAll('SELECT * FROM order_items WHERE order_id = ?', [o.id]);
  // Only export items picked from Warehouse 9005 (Toàn Nhất) — exclude items picked at Store 3001 or Pop-up 1001!
  const items9005 = allItems.filter(it => {
    const wh = (it.source_warehouse || o.source_warehouse || '9005').trim();
    return wh === '9005' || wh.includes('9005');
  });
  if (items9005.length === 0) {
    return res.status(400).json({ error: `Đơn ${o.invoice_no} không có sản phẩm nào lấy tại Kho 9005 Toàn Nhất (tất cả lấy ở 3001/1001)!` });
  }
  const slipNo = await nextSlipNo('XK');
  const today = getVnIsoDate();
  const expDate = req.body.expected_date || o.delivery_date || today;
  const expTime = req.body.expected_time || '09:00';
  const warning = evaluateToanNhatCutoff(expDate, expTime);
  const movingNos = Array.from(new Set(items9005.map(it => it.moving_no).filter(Boolean))).join(', ');

  const r = await dbRun(`
    INSERT INTO warehouse_slips (slip_no, slip_type, slip_date, expected_date, expected_time, created_by, partner_name, carrier, warehouse_code, purpose, ref_invoice, status, cutoff_warning, notes)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
  `, [
    slipNo, 'XK', today, expDate, expTime, req.user.full_name, 'Toàn Nhất Logistics', o.carrier || 'Ahamove', '9005',
    'Giao khách', o.invoice_no, 'Draft', warning,
    `Xuất kho 9005 giao ĐH ${o.invoice_no} - ${o.customer_name}${movingNos ? ` (Moving: ${movingNos})` : ''}${items9005.length < allItems.length ? ` [Chỉ gồm ${items9005.length}/${allItems.length} SP lấy từ 9005]` : ''}`
  ]);
  const sid = r.lastInsertRowid;
  for (const it of items9005) {
    await dbRun(
      `INSERT INTO warehouse_slip_items (slip_id, barcode, product_name, unit, qty, note) VALUES (?,?,?,?,?,?)`,
      [sid, it.barcode, it.product_name, it.unit, it.qty, it.moving_no ? `Moving ${it.moving_no}` : '']
    );
  }
  res.json({ id: sid, slip_no: slipNo, items_count: items9005.length, total_order_items: allItems.length, cutoff_warning: warning });
}));

function isNoKtvInstallMode(mode) {
  const m = String(mode || '').trim();
  return m === 'Khách hàng tự lắp đặt' || m === 'Sản phẩm không cần lắp đặt';
}

async function mergeOrdersInDb(req, masterOrderId, childOrderIds, sync3pl = true) {
  const masterId = Number(masterOrderId);
  const childIds = Array.from(new Set((childOrderIds || []).map(Number).filter(id => id && id !== masterId)));
  if (!masterId || childIds.length === 0) {
    throw Object.assign(new Error('Vui lòng chọn 1 đơn chính và ít nhất 1 đơn phụ cần gộp!'), { statusCode: 400 });
  }
  const master = await dbGet('SELECT * FROM orders WHERE id = ?', [masterId]);
  if (!master) throw Object.assign(new Error('Không tìm thấy đơn hàng chính'), { statusCode: 404 });
  if (master.status === 'Merged' || master.merged_into_order_id) {
    throw Object.assign(new Error(`Đơn chính ${master.invoice_no} đã được gộp vào đơn khác — vui lòng chọn đơn gốc!`), { statusCode: 400 });
  }

  const children = await batchQueryByIds('SELECT * FROM orders WHERE id IN', childIds);
  if (children.length === 0) throw Object.assign(new Error('Không tìm thấy đơn phụ cần gộp'), { statusCode: 404 });

  // Locked allowance month check across master & all children
  const allAffected = [master, ...children];
  for (const o of allAffected) {
    if (o.require_install) {
      const locked = await getLockedAllowanceMonth(o.delivery_date || o.order_date);
      if (locked) {
        throw Object.assign(new Error(`Kỳ phụ cấp ${locked.month_ym} đã KHÓA — không thể gộp đơn ${o.invoice_no}.`), { statusCode: 423 });
      }
    }
  }

  const existingMerged = String(master.merged_invoices || '').split(',').map(s => s.trim()).filter(Boolean);
  const mergedSet = new Set(existingMerged);
  const movingSet = new Set(String(master.moving_no || '').split(',').map(s => s.trim()).filter(Boolean));

  let addCustFee = 0;
  let addFee3pl = 0;
  let nextReqInstall = master.require_install ? 1 : 0;
  const childNotes = [];

  for (const ch of children) {
    if (ch.status === 'Merged' || ch.merged_into_order_id) continue;
    mergedSet.add(ch.invoice_no);
    for (const mInv of String(ch.merged_invoices || '').split(',').map(s => s.trim()).filter(Boolean)) {
      mergedSet.add(mInv);
    }
    for (const mv of String(ch.moving_no || '').split(',').map(s => s.trim()).filter(Boolean)) {
      movingSet.add(mv);
    }
    addCustFee += num(ch.customer_paid_fee);
    addFee3pl += num(ch.shipping_fee_3pl);
    if (ch.require_install) nextReqInstall = 1;
    if (ch.notes) childNotes.push(`${ch.invoice_no}: ${ch.notes}`);

    // Move child order items into master order (preserving orig_order_id & orig_invoice for 100% lossless unmerge!)
    await dbRun(
      `UPDATE order_items SET order_id = ?, orig_order_id = COALESCE(orig_order_id, ?), orig_invoice = CASE WHEN orig_invoice = '' THEN ? ELSE orig_invoice END WHERE order_id = ?`,
      [masterId, ch.id, ch.invoice_no, ch.id]
    );
    // Mark child order as Merged (hidden from active dispatch & allowance, fully reversible)
    await dbRun(
      `UPDATE orders SET merged_into_order_id = ?, status = 'Merged' WHERE id = ?`,
      [masterId, ch.id]
    );
    // Sync 3PL delivery_tracking consolidation if requested
    if (sync3pl && master.invoice_no && ch.invoice_no && master.invoice_no !== ch.invoice_no) {
      await dbRun(
        `UPDATE delivery_tracking SET merged_into = ?, updated_at = datetime('now', '+7 hours') WHERE slip_no = ?`,
        [master.invoice_no, ch.invoice_no]
      );
    }
  }

  // Recompute master's combined source_warehouse from all its items
  const allMasterItems = await dbAll('SELECT source_warehouse FROM order_items WHERE order_id = ?', [masterId]);
  const whSet = new Set(allMasterItems.map(it => (it.source_warehouse || '').trim()).filter(Boolean));
  const nextWh = whSet.size > 0 ? Array.from(whSet).join(' + ') : (master.source_warehouse || '9005');
  const nextCustFee = num(master.customer_paid_fee) + addCustFee;
  const nextFee3pl = num(master.shipping_fee_3pl) > 0 ? num(master.shipping_fee_3pl) : addFee3pl;
  const mergedInvStr = Array.from(mergedSet).join(', ');
  const movingStr = Array.from(movingSet).join(', ');
  const mergeTag = `[Gộp từ: ${children.map(c => c.invoice_no).join(', ')}]`;
  const nextNotes = [master.notes, !String(master.notes || '').includes(mergeTag) ? mergeTag : ''].filter(Boolean).join(' | ');

  await dbRun(`
    UPDATE orders SET
      merged_invoices = ?,
      source_warehouse = ?,
      moving_no = ?,
      customer_paid_fee = ?,
      shipping_fee_3pl = ?,
      require_install = ?,
      notes = ?
    WHERE id = ?
  `, [mergedInvStr, nextWh, movingStr, nextCustFee, nextFee3pl, nextReqInstall, nextNotes, masterId]);

  await logAudit(
    req,
    'MERGE_ORDERS',
    'ORDER',
    master.invoice_no,
    `Gộp ${children.length} đơn (${children.map(c => c.invoice_no).join(', ')}) vào ĐH chính ${master.invoice_no} (${master.customer_name})`
  );

  return { ok: true, master_order_id: masterId, master_invoice_no: master.invoice_no, merged_invoices: mergedInvStr, merged_count: children.length };
}

app.post('/api/orders/merge', requireRoles('ADMIN', 'EDITOR'), wrap(async (req, res) => {
  const { master_order_id, child_order_ids, sync_3pl = true } = req.body || {};
  try {
    const out = await mergeOrdersInDb(req, master_order_id, child_order_ids, sync_3pl);
    res.json(out);
  } catch (err) {
    res.status(err.statusCode || 400).json({ error: err.message });
  }
}));

app.post('/api/orders/:id/unmerge', requireRoles('ADMIN', 'EDITOR'), wrap(async (req, res) => {
  const paramId = Number(req.params.id);
  const target = await dbGet('SELECT * FROM orders WHERE id = ?', [paramId]);
  if (!target) return res.status(404).json({ error: 'Không tìm thấy đơn hàng cần tách' });

  // Support calling with either childOrderId OR masterOrderId (+ optional body.child_order_id)
  const isChildCall = Boolean(target.merged_into_order_id);
  const masterId = isChildCall ? Number(target.merged_into_order_id) : paramId;
  const childIdFilter = isChildCall ? paramId : (req.body?.child_order_id ? Number(req.body.child_order_id) : null);
  const master = isChildCall ? await dbGet('SELECT * FROM orders WHERE id = ?', [masterId]) : target;
  if (!master) return res.status(404).json({ error: 'Không tìm thấy đơn hàng chính' });

  const children = childIdFilter
    ? await dbAll('SELECT * FROM orders WHERE id = ? AND merged_into_order_id = ?', [childIdFilter, masterId])
    : await dbAll('SELECT * FROM orders WHERE merged_into_order_id = ?', [masterId]);
  if (children.length === 0) return res.status(400).json({ error: 'Không có đơn phụ nào để tách!' });

  let subCustFee = 0;
  for (const ch of children) {
    await dbRun('UPDATE order_items SET order_id = ? WHERE order_id = ? AND orig_order_id = ?', [ch.id, masterId, ch.id]);
    await dbRun(`UPDATE orders SET merged_into_order_id = NULL, status = 'New' WHERE id = ?`, [ch.id]);
    await dbRun(`UPDATE delivery_tracking SET merged_into = '', updated_at = datetime('now', '+7 hours') WHERE slip_no = ? AND merged_into = ?`, [ch.invoice_no, master.invoice_no]);
    subCustFee += num(ch.customer_paid_fee);
  }

  const remainingChildren = await dbAll('SELECT invoice_no FROM orders WHERE merged_into_order_id = ?', [masterId]);
  const remainingItems = await dbAll('SELECT source_warehouse FROM order_items WHERE order_id = ?', [masterId]);
  const whSet = new Set(remainingItems.map(it => (it.source_warehouse || '').trim()).filter(Boolean));
  const nextWh = whSet.size > 0 ? Array.from(whSet).join(' + ') : (master.source_warehouse || '9005');
  const nextCustFee = Math.max(0, num(master.customer_paid_fee) - subCustFee);

  await dbRun(
    `UPDATE orders SET merged_invoices = ?, source_warehouse = ?, customer_paid_fee = ? WHERE id = ?`,
    [remainingChildren.map(c => c.invoice_no).join(', '), nextWh, nextCustFee, masterId]
  );

  await logAudit(req, 'UNMERGE_ORDERS', 'ORDER', master.invoice_no, `Tách ${children.map(c => c.invoice_no).join(', ')} khỏi ĐH chính ${master.invoice_no}`);
  res.json({ ok: true, unmerged: children.map(c => c.invoice_no) });
}));

app.post('/api/orders/:id/generate-handover', requireRoles('ADMIN', 'EDITOR', 'KTV'), wrap(async (req, res) => {
  const o = await dbGet('SELECT * FROM orders WHERE id = ?', [req.params.id]);
  if (!o) return res.status(404).json({ error: 'Không tìm thấy đơn hàng' });
  const docType = req.body.doc_type || (o.require_install ? 'BM-01' : 'BM-05');
  const existing = await dbGet(`SELECT doc_no FROM handovers WHERE invoice_no = ? AND doc_type = ? AND status != 'Cancelled'`, [o.invoice_no, docType]);
  if (existing && !req.body.allow_duplicate) {
    return res.status(409).json({ error: `Đơn ${o.invoice_no} đã có phiếu ${existing.doc_no}!` });
  }
  const docNo = await nextHandoverNo(docType);
  const installMode = req.body.install_mode || (docType === 'BM-01' ? 'Kỹ thuật Benom lắp đặt' : 'Sản phẩm không cần lắp đặt');
  const noKtv = isNoKtvInstallMode(installMode);
  const ktvsJson = noKtv ? '[]' : JSON.stringify(parseKtvs(o));
  const r = await dbRun(`
    INSERT INTO handovers (doc_no, doc_type, order_id, invoice_no, handover_date, warehouse_code, customer_name, customer_phone, address, carrier, install_mode, ktv1_name, ktv1_code, ktv2_name, ktv2_code, ktvs_json, status)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
  `, [
    docNo, docType, o.id, o.invoice_no, o.delivery_date || getVnIsoDate(),
    o.source_warehouse || '9005', o.customer_name, o.customer_phone, o.address, o.carrier,
    installMode,
    noKtv ? '' : o.ktv1_name,
    noKtv ? '' : o.ktv1_code,
    noKtv ? '' : o.ktv2_name,
    noKtv ? '' : o.ktv2_code,
    ktvsJson, 'Pending'
  ]);
  res.json({ id: r.lastInsertRowid, doc_no: docNo, doc_type: docType });
}));

// ─── 4. HANDOVERS (BM-01 / BM-05 Mobile + CSAT, PAGINATED + LEAN LIST) ────
app.get('/api/handovers', wrap(async (req, res) => {
  const q = String(req.query.q || '').trim();
  const docType = String(req.query.doc_type || '').trim();
  const status = String(req.query.status || '').trim();
  const limit = Math.max(1, Math.min(200, Number(req.query.limit) || 60));
  const offset = Math.max(0, Number(req.query.offset) || 0);

  let where = ` WHERE 1=1`;
  const params = [];
  if (docType) {
    where += ` AND doc_type = ?`;
    params.push(docType);
  }
  if (status) {
    where += ` AND status = ?`;
    params.push(status);
  }
  if (q) {
    where += ` AND (doc_no LIKE ? OR invoice_no LIKE ? OR customer_name LIKE ? OR customer_phone LIKE ? OR address LIKE ?)`;
    params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
  }

  // Lightweight list query: omit heavy Base64 signature_data, photos_json & full item rows for fast 4G/Turso loads
  const [countRow, list] = await Promise.all([
    dbGet(`SELECT COUNT(*) as c FROM handovers${where}`, params),
    dbAll(`
      SELECT id, doc_no, doc_type, order_id, invoice_no, handover_date, warehouse_code,
             customer_name, customer_phone, address, carrier, driver_name, driver_phone, vehicle_plate,
             install_mode, ktv1_name, ktv1_code, ktv2_name, ktv2_code, ktvs_json,
             check_1, check_2, check_3, check_4, issue_note, due_date,
             csat_rating, csat_comment, status, created_at,
             CASE WHEN signature_data IS NOT NULL AND signature_data != '' THEN 1 ELSE 0 END as has_signature,
             CASE WHEN photos_json IS NOT NULL AND photos_json != '' AND photos_json != '[]' THEN 1 ELSE 0 END as has_photos
      FROM handovers
      ${where}
      ORDER BY id DESC LIMIT ? OFFSET ?
    `, [...params, limit, offset]),
  ]);
  res.setHeader('X-Total-Count', String(countRow?.c || list.length));

  const orderIds = Array.from(new Set(list.map(h => h.order_id).filter(Boolean)));
  const itemSummaryMap = new Map();
  let linkedOrders = [];
  if (orderIds.length > 0) {
    const summaryPromise = (async () => {
      const rows = [];
      for (let i = 0; i < orderIds.length; i += 200) {
        const slice = orderIds.slice(i, i + 200);
        const ph = slice.map(() => '?').join(',');
        rows.push(...await dbAll(
          `SELECT order_id, COUNT(*) as cnt, GROUP_CONCAT(product_name, ' | ') as summary FROM order_items WHERE order_id IN (${ph}) GROUP BY order_id`,
          slice
        ));
      }
      return rows;
    })();
    const [sumRows, ordRows] = await Promise.all([
      summaryPromise,
      batchQueryByIds(`SELECT id, merged_invoices FROM orders WHERE id IN`, orderIds),
    ]);
    for (const r of sumRows) itemSummaryMap.set(r.order_id, r);
    linkedOrders = ordRows;
  }

  const mergedMap = new Map(linkedOrders.map(o => [o.id, o.merged_invoices || '']));
  res.json(list.map(h => {
    const sum = h.order_id ? itemSummaryMap.get(h.order_id) : null;
    return {
      ...h,
      ktvs: parseKtvs(h),
      merged_invoices: h.order_id ? (mergedMap.get(h.order_id) || '') : '',
      items_count: Number(sum?.cnt || 0),
      items_summary: sum?.summary || '',
    };
  }));
}));

app.get('/api/handovers/:id', wrap(async (req, res) => {
  const h = await dbGet('SELECT * FROM handovers WHERE id = ?', [req.params.id]);
  if (!h) return res.status(404).json({ error: 'Không tìm thấy biên bản' });
  const [items, linkedOrder] = h.order_id
    ? await Promise.all([
        dbAll('SELECT * FROM order_items WHERE order_id = ? ORDER BY id ASC', [h.order_id]),
        dbGet('SELECT merged_invoices FROM orders WHERE id = ?', [h.order_id]),
      ])
    : [[], null];
  res.json({ ...h, ktvs: parseKtvs(h), merged_invoices: linkedOrder?.merged_invoices || '', items });
}));

app.put('/api/handovers/:id', requireRoles('ADMIN', 'EDITOR', 'KTV'), wrap(async (req, res) => {
  const { id } = req.params;
  const b = req.body;
  const h = await dbGet('SELECT * FROM handovers WHERE id = ?', [id]);
  if (!h) return res.status(404).json({ error: 'Không tìm thấy biên bản' });

  const newDate = b.handover_date || h.handover_date || '';
  const newInstallMode = b.install_mode ?? h.install_mode ?? '';
  const isSelfInstall = isNoKtvInstallMode(newInstallMode);
  const ktvNorm = isSelfInstall
    ? { ktv1_name: '', ktv1_code: '', ktv2_name: '', ktv2_code: '', json: '[]' }
    : normalizeKtvInput(b, h);
  const newStatus = b.status || h.status;
  const nextCustName = b.customer_name !== undefined ? String(b.customer_name).trim() : h.customer_name;
  const nextCustPhone = b.customer_phone !== undefined ? String(b.customer_phone).trim() : h.customer_phone;
  const nextAddress = b.address !== undefined ? String(b.address).trim() : h.address;

  await dbRun(`
    UPDATE handovers SET
      handover_date=?, customer_name=?, customer_phone=?, address=?,
      ktv1_name=?, ktv1_code=?, ktv2_name=?, ktv2_code=?, ktvs_json=?,
      driver_name=?, driver_phone=?, vehicle_plate=?,
      install_mode=?, check_1=?, check_2=?, check_3=?, check_4=?, issue_note=?, due_date=?,
      signature_data=?, photos_json=?, csat_rating=?, csat_comment=?, status=?
    WHERE id=?
  `, [
    newDate, nextCustName, nextCustPhone, nextAddress,
    ktvNorm.ktv1_name, ktvNorm.ktv1_code, ktvNorm.ktv2_name, ktvNorm.ktv2_code, ktvNorm.json,
    b.driver_name ?? h.driver_name, b.driver_phone ?? h.driver_phone, b.vehicle_plate ?? h.vehicle_plate,
    newInstallMode,
    b.check_1 ? 1 : 0, b.check_2 ? 1 : 0, b.check_3 ? 1 : 0, b.check_4 ? 1 : 0,
    b.issue_note ?? h.issue_note, b.due_date ?? h.due_date,
    b.signature_data ?? h.signature_data, b.photos_json ?? h.photos_json,
    num(b.csat_rating), b.csat_comment ?? h.csat_comment, newStatus, id
  ]);

  // Resolve linked Order by order_id or fallback by invoice_no
  let targetOrderId = h.order_id;
  if (!targetOrderId && h.invoice_no) {
    const matchedOrder = await dbGet('SELECT id FROM orders WHERE invoice_no = ? ORDER BY id DESC LIMIT 1', [h.invoice_no]);
    if (matchedOrder) {
      targetOrderId = matchedOrder.id;
      await dbRun('UPDATE handovers SET order_id = ? WHERE id = ?', [targetOrderId, id]);
    }
  }

  // Always sync customer info, ALL KTVs (1..N), delivery_date & require_install back to the linked Order!
  if (targetOrderId) {
    const isBenomInstall = !isSelfInstall && (h.doc_type === 'BM-01' || /benom lắp/i.test(newInstallMode));
    await dbRun(`
      UPDATE orders SET
        customer_name = CASE WHEN ? != '' THEN ? ELSE customer_name END,
        customer_phone = CASE WHEN ? != '' THEN ? ELSE customer_phone END,
        address = CASE WHEN ? != '' THEN ? ELSE address END,
        ktv1_name = ?,
        ktv1_code = ?,
        ktv2_name = ?,
        ktv2_code = ?,
        ktvs_json = ?,
        delivery_date = CASE WHEN ? != '' THEN ? ELSE delivery_date END,
        require_install = CASE WHEN ? = 1 THEN 0 WHEN ? = 1 THEN 1 ELSE require_install END,
        install_status = CASE WHEN ? = 1 THEN 'Không yêu cầu' ELSE install_status END
      WHERE id = ?
    `, [
      nextCustName, nextCustName, nextCustPhone, nextCustPhone, nextAddress, nextAddress,
      ktvNorm.ktv1_name, ktvNorm.ktv1_code, ktvNorm.ktv2_name, ktvNorm.ktv2_code, ktvNorm.json,
      newDate, newDate, isSelfInstall ? 1 : 0, isBenomInstall ? 1 : 0, isSelfInstall ? 1 : 0, targetOrderId
    ]);

    if (newStatus === 'Completed') {
      if (h.doc_type === 'BM-01') {
        await dbRun(
          `UPDATE orders SET status='Done', install_status=?, delivery_date=COALESCE(NULLIF(?,''), NULLIF(delivery_date,''), ?) WHERE id=?`,
          [isSelfInstall ? 'Không yêu cầu' : 'Đã lắp & Nghiệm thu', newDate, getVnIsoDate(), targetOrderId]
        );
      } else if (h.doc_type === 'BM-05') {
        if (newInstallMode === 'Hẹn kỹ thuật Benom lắp sau') {
          const dup = await dbGet(`SELECT id FROM handovers WHERE invoice_no=? AND doc_type='BM-01'`, [h.invoice_no]);
          if (!dup) {
            const bm01No = await nextHandoverNo('BM-01');
            await dbRun(`
              INSERT INTO handovers (doc_no, doc_type, order_id, invoice_no, handover_date, warehouse_code, customer_name, customer_phone, address, carrier, install_mode, status)
              VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
            `, [bm01No, 'BM-01', targetOrderId, h.invoice_no, '', h.warehouse_code, nextCustName, nextCustPhone, nextAddress, h.carrier, 'Kỹ thuật Benom lắp đặt (tách từ BM-05)', 'Pending']);
          }
        } else {
          await dbRun(
            `UPDATE orders SET status='Done', delivery_date=COALESCE(NULLIF(?,''), NULLIF(delivery_date,''), ?) WHERE id=?`,
            [newDate, getVnIsoDate(), targetOrderId]
          );
        }
      }
    }
  }
  res.json({ ok: true });
}));

app.delete('/api/handovers/:id', requireRoles('ADMIN', 'EDITOR'), wrap(async (req, res) => {
  const { id } = req.params;
  const h = await dbGet(`
    SELECT id, doc_no, doc_type, order_id, invoice_no, handover_date, customer_name,
           ktv1_name, ktv1_code, ktv2_name, ktv2_code, ktvs_json, csat_rating, status, created_at
    FROM handovers WHERE id = ?
  `, [id]);
  if (!h) return res.status(404).json({ error: 'Không tìm thấy biên bản' });

  // Allowance lock guardrail: protect the sole BM-01 of an order in a locked period, while still allowing duplicate cleanup
  if (h.doc_type === 'BM-01') {
    const periodDate = h.handover_date || (h.created_at || '').slice(0, 10);
    const lockedInfo = await getLockedAllowanceMonth(periodDate);
    if (lockedInfo) {
      const other = h.invoice_no
        ? await dbGet(
            `SELECT COUNT(*) as c FROM handovers WHERE invoice_no = ? AND doc_type = 'BM-01' AND id != ?`,
            [h.invoice_no, id]
          )
        : null;
      if (Number(other?.c || 0) === 0) {
        return res.status(423).json({
          error: `Kỳ phụ cấp ${lockedInfo.month_ym} đã bị KHÓA — không thể xóa biên bản BM-01 duy nhất của đơn trong kỳ đã chốt.`,
        });
      }
    }
  }

  await dbRun('DELETE FROM handovers WHERE id = ?', [id]);
  const beforeMeta = {
    id: h.id,
    doc_no: h.doc_no,
    doc_type: h.doc_type,
    order_id: h.order_id,
    invoice_no: h.invoice_no,
    handover_date: h.handover_date,
    customer_name: h.customer_name,
    status: h.status,
    ktvs: parseKtvs(h),
    csat_rating: h.csat_rating,
  };
  await logAudit(
    req,
    'DELETE_HANDOVER',
    'HANDOVER',
    h.doc_no || String(id),
    `Xóa biên bản ${h.doc_type} ${h.doc_no} (HĐ ${h.invoice_no || '—'} - ${h.customer_name || '—'})`,
    beforeMeta,
    null
  );
  clearServerCache();
  res.json({ ok: true, id: h.id, doc_no: h.doc_no });
}));

// ─── 5. TECHNICIAN ALLOWANCE ENGINE (SOP COMPLIANT, N KTVs) ────
async function computeAllowance(monthInput, scopeInput = 'completed') {
  const scope = ['completed', 'bm01_only', 'all'].includes(scopeInput) ? scopeInput : 'completed';

  const [monthsRows, bm01Rows, allLocks] = await Promise.all([
    dbAll(`
      SELECT DISTINCT substr(COALESCE(NULLIF(delivery_date,''), order_date), 1, 7) as ym
      FROM orders
      WHERE require_install = 1
        AND status NOT IN ('Cancelled', 'Merged')
        AND (ktv1_name != '' OR ktv2_name != '' OR (ktvs_json IS NOT NULL AND ktvs_json != '' AND ktvs_json != '[]'))
        AND length(COALESCE(NULLIF(delivery_date,''), order_date)) >= 7
      ORDER BY ym DESC
    `),
    dbAll(`SELECT id, order_id, invoice_no, doc_no, status FROM handovers WHERE doc_type = 'BM-01' AND status != 'Cancelled'`),
    dbAll('SELECT month_ym, locked_by, locked_at, grand_total, order_count, notes FROM allowance_locks ORDER BY month_ym DESC'),
  ]);
  const available_months = monthsRows.map(r => r.ym).filter(Boolean);
  const currentVnMonth = getVnYearMonth();
  if (!available_months.includes(currentVnMonth)) {
    available_months.unshift(currentVnMonth);
  }

  let effectiveMonth = monthInput;
  if (monthInput === 'LATEST') {
    effectiveMonth = available_months[0] || currentVnMonth;
  } else if (monthInput === 'ALL') {
    effectiveMonth = '';
  }

  const orders = await dbAll(`
    SELECT * FROM orders
    WHERE require_install = 1
      AND status NOT IN ('Cancelled', 'Merged')
      AND (ktv1_name != '' OR ktv2_name != '' OR (ktvs_json IS NOT NULL AND ktvs_json != '' AND ktvs_json != '[]'))
      AND (? = '' OR COALESCE(NULLIF(delivery_date,''), order_date) LIKE ?)
    ORDER BY COALESCE(NULLIF(delivery_date,''), order_date) ASC, id ASC
  `, [effectiveMonth, `${effectiveMonth}%`]);

  // Map BM-01 handovers to verify SOP compliance (BEN-PRO-TechnicianAllowance Bước 4 & 6)
  const bm01ByOrderId = new Map();
  const bm01ByInvoice = new Map();
  for (const h of bm01Rows) {
    if (h.order_id && (!bm01ByOrderId.has(h.order_id) || h.status === 'Completed')) {
      bm01ByOrderId.set(h.order_id, h);
    }
    if (h.invoice_no && (!bm01ByInvoice.has(h.invoice_no) || h.status === 'Completed')) {
      bm01ByInvoice.set(h.invoice_no, h);
    }
  }

  let excludedPendingCount = 0;
  let unverifiedBm01Count = 0;
  const eligibleOrders = [];

  for (const o of orders) {
    if (o.status === 'Cancelled') continue;
    const bm01 = bm01ByOrderId.get(o.id) || bm01ByInvoice.get(o.invoice_no) || null;
    const hasCompletedBm01 = bm01?.status === 'Completed';
    const isHistoricalInstallDone = /đã lắp|nghiệm thu/i.test(o.install_status || '');
    const isPendingOrder = ['New', 'In Transit'].includes(o.status) || /chờ lắp/i.test(o.install_status || '');
    const isVerified = hasCompletedBm01 || isHistoricalInstallDone;
    const isCompletedEligible = hasCompletedBm01 || isHistoricalInstallDone || !isPendingOrder;

    if (!isCompletedEligible) excludedPendingCount++;

    const include =
      scope === 'all' ? true :
      scope === 'bm01_only' ? isVerified :
      isCompletedEligible;

    if (!include) continue;
    if (!isVerified) unverifiedBm01Count++;

    eligibleOrders.push({
      order: o,
      bm01_id: bm01?.id || null,
      bm01_doc_no: bm01?.doc_no || '',
      bm01_status: hasCompletedBm01
        ? 'Đã ký BM-01'
        : isHistoricalInstallDone
          ? 'Đã nghiệm thu (Lịch sử)'
          : bm01
            ? `BM-01 ${bm01.status}`
            : 'Chưa có BM-01',
      is_verified_bm01: isVerified,
    });
  }

  // Targeted order_items lookup instead of full-table scan
  const itemMap = new Map();
  if (eligibleOrders.length > 0) {
    const ids = eligibleOrders.map(e => e.order.id);
    for (let i = 0; i < ids.length; i += 200) {
      const slice = ids.slice(i, i + 200);
      const ph = slice.map(() => '?').join(',');
      const batchItems = await dbAll(`SELECT * FROM order_items WHERE order_id IN (${ph}) ORDER BY id ASC`, slice);
      for (const it of batchItems) {
        const arr = itemMap.get(it.order_id) || [];
        arr.push(it);
        itemMap.set(it.order_id, arr);
      }
    }
  }

  const lines = [];
  const ktvTotals = new Map();

  for (const entry of eligibleOrders) {
    const o = entry.order;
    const ktvs = parseKtvs(o);
    if (ktvs.length === 0) continue;
    const items = itemMap.get(o.id) || [];
    const kFloor = o.is_stairs ? 1.2 : 1.0;
    const pDistOrder = calcDistanceAllowance(o.distance_km);
    const dateStr = o.delivery_date || o.order_date;

    items.forEach((it, idx) => {
      const pHandling = (it.p_handling_unit || 0) * (it.qty || 1);
      const pInstall = (it.p_installation_unit || 0) * (it.qty || 1);
      const pDistLine = idx === 0 ? pDistOrder : 0;
      const totalLine = Math.round(pHandling * kFloor + pInstall + pDistLine);
      const sharePerKtv = totalLine / ktvs.length;

      lines.push({
        order_id: o.id, date: dateStr, invoice_no: o.invoice_no, customer_name: o.customer_name,
        order_status: o.status, bm01_id: entry.bm01_id, bm01_doc_no: entry.bm01_doc_no, bm01_status: entry.bm01_status,
        is_verified_bm01: entry.is_verified_bm01,
        barcode: it.barcode, product_name: it.product_name, qty: it.qty, distance_km: o.distance_km,
        is_stairs: o.is_stairs, k_floor: kFloor,
        ktv_count: ktvs.length,
        ktvs: ktvs.map(k => ({ ...k, pay: Math.round(sharePerKtv) })),
        ktv1: ktvs[0]?.name || '',
        ktv2: ktvs[1]?.name || '',
        p_handling: pHandling, p_installation: pInstall, p_distance: pDistLine,
        total: totalLine,
        share_per_ktv: Math.round(sharePerKtv),
        pay_ktv1: ktvs[0] ? Math.round(sharePerKtv) : 0,
        pay_ktv2: ktvs[1] ? Math.round(sharePerKtv) : 0,
      });

      for (const k of ktvs) {
        const key = k.name || k.code;
        const c = ktvTotals.get(key) || { code: k.code, name: k.name || k.code, orders: new Set(), total: 0 };
        if (k.code && !c.code) c.code = k.code;
        c.orders.add(o.invoice_no);
        c.total += sharePerKtv;
        ktvTotals.set(key, c);
      }
    });
  }

  const summary = Array.from(ktvTotals.values())
    .map(x => ({ ktv_code: x.code, ktv_name: x.name, order_count: x.orders.size, total_allowance: Math.round(x.total) }))
    .sort((a, b) => b.total_allowance - a.total_allowance);

  const lockInfo = effectiveMonth ? (allLocks.find(l => l.month_ym === effectiveMonth) || null) : null;

  return {
    month: effectiveMonth || 'ALL',
    scope,
    available_months,
    lock_info: lockInfo,
    locked_months: allLocks.map(l => l.month_ym),
    excluded_pending_count: excludedPendingCount,
    unverified_bm01_count: unverifiedBm01Count,
    grand_total: summary.reduce((s, x) => s + x.total_allowance, 0),
    summary,
    lines,
  };
}

app.get('/api/allowance', wrap(async (req, res) => {
  const month = (req.query.month ?? 'LATEST').toString().trim();
  const scope = (req.query.scope ?? 'completed').toString().trim();
  const cacheKey = `allowance:${month}:${scope}`;
  const cached = getServerCache(cacheKey);
  if (cached) return res.json(cached);
  res.json(setServerCache(cacheKey, await computeAllowance(month, scope), 45000));
}));

app.post('/api/allowance/lock', requireRoles('ADMIN'), wrap(async (req, res) => {
  const monthYm = String(req.body.month || '').trim();
  const scope = String(req.body.scope || 'completed').trim();
  const notes = String(req.body.notes || '').trim();
  if (!/^\d{4}-\d{2}$/.test(monthYm)) {
    return res.status(400).json({ error: 'Vui lòng chọn 1 tháng cụ thể (YYYY-MM) để chốt & khóa kỳ.' });
  }
  const existing = await dbGet('SELECT * FROM allowance_locks WHERE month_ym = ?', [monthYm]);
  if (existing) {
    return res.status(409).json({ error: `Kỳ ${monthYm} đã được khóa trước đó bởi ${existing.locked_by}.` });
  }
  const report = await computeAllowance(monthYm, scope);
  const uniqueOrders = new Set(report.lines.map(l => l.invoice_no)).size;
  const lockedAt = getVnDateTime();
  await dbRun(
    `INSERT INTO allowance_locks (month_ym, locked_by, locked_at, grand_total, order_count, snapshot_json, notes) VALUES (?,?,?,?,?,?,?)`,
    [monthYm, req.user.full_name, lockedAt, report.grand_total, uniqueOrders, JSON.stringify({ scope, summary: report.summary }), notes]
  );
  await logAudit(req, 'LOCK_ALLOWANCE_PERIOD', 'ALLOWANCE', monthYm, `Chốt & khóa kỳ phụ cấp ${monthYm}: ${report.grand_total.toLocaleString('vi-VN')}đ (${uniqueOrders} đơn)`, null, {
    month_ym: monthYm, grand_total: report.grand_total, order_count: uniqueOrders, notes
  });
  res.json({ ok: true, month_ym: monthYm, locked_by: req.user.full_name, locked_at: lockedAt, grand_total: report.grand_total });
}));

app.delete('/api/allowance/lock/:monthYm', requireRoles('ADMIN'), wrap(async (req, res) => {
  const monthYm = String(req.params.monthYm || '').trim();
  const reason = String(req.body?.reason || req.query?.reason || 'Admin mở khóa điều chỉnh').trim();
  const existing = await dbGet('SELECT * FROM allowance_locks WHERE month_ym = ?', [monthYm]);
  if (!existing) return res.status(404).json({ error: `Kỳ ${monthYm} chưa bị khóa.` });
  await dbRun('DELETE FROM allowance_locks WHERE month_ym = ?', [monthYm]);
  await logAudit(req, 'UNLOCK_ALLOWANCE_PERIOD', 'ALLOWANCE', monthYm, `Mở khóa kỳ phụ cấp ${monthYm} — Lý do: ${reason}`, {
    locked_by: existing.locked_by, locked_at: existing.locked_at, grand_total: existing.grand_total
  }, { unlocked: true, reason });
  res.json({ ok: true });
}));

app.get('/api/allowance/export', requireRoles('ADMIN', 'EDITOR'), wrap(async (req, res) => {
  const month = (req.query.month ?? 'LATEST').toString().trim();
  const scope = (req.query.scope ?? 'completed').toString().trim();
  const data = await computeAllowance(month, scope);
  const wb = XLSX.utils.book_new();
  const wsSum = XLSX.utils.json_to_sheet(data.summary.map(s => ({
    'Mã NV (ID)': s.ktv_code || '',
    'Kỹ Thuật Viên': s.ktv_name,
    'Số đơn hàng': s.order_count,
    'Tổng Phụ Cấp (VND)': s.total_allowance,
  })));
  const wsDet = XLSX.utils.json_to_sheet(data.lines.map(l => ({
    'Ngày': l.date, 'Mã hóa đơn': l.invoice_no, 'Khách hàng': l.customer_name,
    'Trạng thái ĐH': l.order_status, 'Mã BM-01': l.bm01_doc_no || '', 'Đối soát BM-01': l.bm01_status,
    'Barcode': l.barcode, 'Sản phẩm': l.product_name, 'SL': l.qty, 'Km': l.distance_km,
    'K_Floor': l.k_floor, 'P_Handling': l.p_handling, 'P_Installation': l.p_installation,
    'P_Distance': l.p_distance, 'Tổng Dòng': l.total,
    'Số KTV': l.ktv_count,
    'Thù lao mỗi KTV': l.share_per_ktv,
    'Danh sách KTV (ID - Tên)': (l.ktvs || []).map(k => k.code ? `${k.code} - ${k.name}` : k.name).join('; '),
  })));
  XLSX.utils.book_append_sheet(wb, wsSum, 'Tong_Hop_KTV');
  XLSX.utils.book_append_sheet(wb, wsDet, 'Chi_Tiet_Phu_Cap');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  res.setHeader('Content-Disposition', `attachment; filename="Benom_Phu_Cap_KTV_${data.month || 'ALL'}.xlsx"`);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.send(buf);
}));

app.get('/api/allowance/rates', wrap(async (req, res) => {
  const q = String(req.query.q || '').trim();
  const category = String(req.query.category || '').trim();
  const installLevel = String(req.query.install_level || '').trim();
  const onlyInstall = req.query.only_install === '1';
  const limit = Math.max(1, Math.min(300, Number(req.query.limit) || 100));
  const offset = Math.max(0, Number(req.query.offset) || 0);

  let where = ` WHERE item_type = 'PRODUCT'`;
  const params = [];
  if (q) {
    where += ` AND (barcode LIKE ? OR sku LIKE ? OR name_vn LIKE ? OR name_en LIKE ? OR category LIKE ? OR product_family LIKE ?)`;
    params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
  }
  if (category) {
    where += ` AND category = ?`;
    params.push(category);
  }
  if (installLevel) {
    where += ` AND install_level = ?`;
    params.push(installLevel);
  }
  if (onlyInstall) {
    where += ` AND p_installation > 0`;
  }

  const [countRow, sumRow, rows, catRows] = await Promise.all([
    dbGet(`SELECT COUNT(*) AS c FROM products ${where}`, params),
    dbGet(`SELECT COUNT(*) AS total_skus, SUM(CASE WHEN p_installation > 0 THEN 1 ELSE 0 END) AS with_install, SUM(CASE WHEN net_weight_g >= 25000 THEN 1 ELSE 0 END) AS heavy_25kg FROM products WHERE item_type = 'PRODUCT'`),
    dbAll(
      `SELECT barcode, sku, name_vn, name_en, category, product_family, supplier_name,
              net_weight_g, p_handling, install_level, p_installation, item_type, status
       FROM products ${where}
       ORDER BY CASE WHEN p_installation > 0 THEN 0 ELSE 1 END, p_installation DESC, net_weight_g DESC, name_vn ASC
       LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    ),
    dbAll(`SELECT DISTINCT category FROM products WHERE item_type = 'PRODUCT' AND TRIM(category) != '' ORDER BY category ASC`),
  ]);

  res.setHeader('X-Total-Count', String(countRow?.c || rows.length));
  res.json({
    items: rows,
    total: Number(countRow?.c || rows.length),
    summary: sumRow || { total_skus: 0, with_install: 0, heavy_25kg: 0 },
    categories: (catRows || []).map(r => r.category),
  });
}));

app.put('/api/allowance/rates/:barcode', requireRoles('ADMIN', 'EDITOR'), wrap(async (req, res) => {
  const { barcode } = req.params;
  const b = req.body || {};
  const before = await dbGet(`SELECT barcode, name_vn, p_handling, install_level, p_installation FROM products WHERE barcode = ?`, [barcode]);
  if (!before) return res.status(404).json({ error: 'Không tìm thấy SKU.' });

  const pHandling = b.p_handling !== undefined ? Math.max(0, num(b.p_handling)) : (Number(before.p_handling) || 0);
  const pInstallation = b.p_installation !== undefined ? Math.max(0, num(b.p_installation)) : (Number(before.p_installation) || 0);
  const installLevel = b.install_level !== undefined ? String(b.install_level || 'No').trim() : (before.install_level || 'No');

  await dbRun(
    `UPDATE products SET p_handling = ?, install_level = ?, p_installation = ? WHERE barcode = ?`,
    [pHandling, installLevel, pInstallation, barcode]
  );
  clearServerCache();
  await logAudit(req, 'UPDATE_ALLOWANCE_RATE', 'ALLOWANCE', barcode, `Cập nhật định mức KTV SKU ${barcode} (${before.name_vn})`, before, {
    p_handling: pHandling, install_level: installLevel, p_installation: pInstallation,
  });
  res.json({ ok: true, barcode, p_handling: pHandling, install_level: installLevel, p_installation: pInstallation });
}));

// ─── 6. WAREHOUSE SLIPS (NK / XK — 3-STAGE WORKFLOW + PACKING RULES) ──
const SLIP_ITEM_COLS = `id, slip_id, barcode, product_name, unit, qty, actual_qty, note,
  COALESCE(boxes_per_unit, 1) as boxes_per_unit,
  COALESCE(units_per_box, 1) as units_per_box,
  COALESCE(wh_cartons_req, 0) as wh_cartons_req,
  wh_cartons_actual,
  COALESCE(part_counts_json, '') as part_counts_json`;

function parseBoxComponents(jsonStr) {
  try {
    const arr = JSON.parse(jsonStr || '[]');
    return Array.isArray(arr) ? arr.map(String) : [];
  } catch {
    return [];
  }
}

function calcPackingForQty(qtyPcs, boxesPerUnit = 1, unitsPerBox = 1, components = []) {
  const bpu = Math.max(1, Number(boxesPerUnit) || 1);
  const upb = Math.max(1, Number(unitsPerBox) || 1);
  const q = Number(qtyPcs) || 0;
  const cartons = bpu > 1 ? q * bpu : (upb > 1 ? Number((q / upb).toFixed(2)) : q);
  let partCounts = '';
  if (bpu > 1) {
    const parts = Array.from({ length: bpu }, (_, idx) => ({
      label: components[idx] || `Kiện ${idx + 1}/${bpu}`,
      req: q,
      actual: null,
    }));
    partCounts = JSON.stringify(parts);
  }
  return { boxes_per_unit: bpu, units_per_box: upb, wh_cartons_req: cartons, part_counts_json: partCounts };
}

app.get('/api/slips', wrap(async (req, res) => {
  const type = (req.query.type || '').trim();
  const status = (req.query.status || '').trim();
  const whCode = (req.query.warehouse_code || '').trim();
  const limit = Math.max(1, Math.min(150, Number(req.query.limit) || 40));
  const offset = Math.max(0, Number(req.query.offset) || 0);
  const clauses = [];
  const params = [];
  if (type) { clauses.push('slip_type = ?'); params.push(type); }
  if (status) { clauses.push('status = ?'); params.push(status); }
  if (whCode) { clauses.push('warehouse_code = ?'); params.push(whCode); }
  const where = clauses.length ? ` WHERE ${clauses.join(' AND ')}` : '';

  const [countRow, slips] = await Promise.all([
    dbGet(`SELECT COUNT(*) as c FROM warehouse_slips${where}`, params),
    dbAll(`SELECT * FROM warehouse_slips${where} ORDER BY slip_date DESC, id DESC LIMIT ? OFFSET ?`, [...params, limit, offset]),
  ]);
  res.setHeader('X-Total-Count', String(countRow?.c || slips.length));

  const slipIds = slips.map(s => s.id);
  const allItems = await batchQueryByIds(`SELECT ${SLIP_ITEM_COLS} FROM warehouse_slip_items WHERE slip_id IN`, slipIds);
  const itemMap = new Map();
  for (const it of allItems) {
    const arr = itemMap.get(it.slip_id) || [];
    arr.push(it);
    itemMap.set(it.slip_id, arr);
  }
  res.json(slips.map(s => ({ ...s, items: itemMap.get(s.id) || [] })));
}));

app.get('/api/slips/by-no/:slipNo', wrap(async (req, res) => {
  const slipNo = String(req.params.slipNo || '').trim();
  if (!slipNo) return res.status(400).json({ error: 'Thiếu số phiếu kho' });
  const slip = await dbGet('SELECT * FROM warehouse_slips WHERE slip_no = ?', [slipNo]);
  if (!slip) return res.status(404).json({ error: `Không tìm thấy phiếu kho ${slipNo}` });
  const items = await dbAll(`SELECT ${SLIP_ITEM_COLS} FROM warehouse_slip_items WHERE slip_id = ? ORDER BY id ASC`, [slip.id]);
  res.json({ ...slip, items });
}));

app.get('/api/slips/:id', wrap(async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id) || id <= 0) return res.status(400).json({ error: 'Mã phiếu kho không hợp lệ' });
  const slip = await dbGet('SELECT * FROM warehouse_slips WHERE id = ?', [id]);
  if (!slip) return res.status(404).json({ error: 'Không tìm thấy phiếu kho' });
  const items = await dbAll(`SELECT ${SLIP_ITEM_COLS} FROM warehouse_slip_items WHERE slip_id = ? ORDER BY id ASC`, [slip.id]);
  res.json({ ...slip, items });
}));

// STAGE 1: Create Warehouse Slip (with per-line barcode notes & Stillie/Raima packing validation)
app.post('/api/slips', requireRoles('ADMIN', 'EDITOR'), wrap(async (req, res) => {
  const b = req.body;
  const slipType = b.slip_type === 'NK' ? 'NK' : 'XK';
  const whCode = String(b.warehouse_code || '9005').trim();
  const slipItems = Array.isArray(b.items) ? b.items : [];
  if (slipItems.length === 0) return res.status(400).json({ error: 'Vui lòng thêm ít nhất 1 dòng sản phẩm cho phiếu.' });

  const barcodes = Array.from(new Set(slipItems.map(it => String(it.barcode || '').trim()).filter(Boolean)));
  const prodRows = await batchQueryByIds(
    `SELECT barcode, name_vn, COALESCE(boxes_per_unit, 1) as boxes_per_unit, COALESCE(units_per_box, 1) as units_per_box, COALESCE(box_components_json, '') as box_components_json FROM products WHERE barcode IN`,
    barcodes
  );
  const prodMap = new Map(prodRows.map(p => [p.barcode, p]));

  // Validate full-carton CBM rule for WH 9005 (e.g. Raima: 2 pcs / carton, no split cartons at Toàn Nhất)
  const preparedItems = [];
  for (const it of slipItems) {
    const bc = String(it.barcode || '').trim();
    const prod = prodMap.get(bc);
    const qty = Math.max(1, num(it.qty) || 1);
    const bpu = Math.max(1, Number(it.boxes_per_unit ?? prod?.boxes_per_unit) || 1);
    const upb = Math.max(1, Number(it.units_per_box ?? prod?.units_per_box) || 1);
    const name = String(it.product_name || prod?.name_vn || '').trim();
    if (whCode === '9005' && upb > 1 && qty % upb !== 0) {
      return res.status(400).json({
        error: `Mã ${bc} (${name}) đóng ${upb} pcs/thùng — Kho 9005 Toàn Nhất quản lý nguyên thùng để tính CBM, không xuất/nhập lẻ ${qty} pcs. Vui lòng chọn bội số ${upb} pcs (hoặc lấy hàng lẻ tại Store 3001).`,
      });
    }
    const comps = parseBoxComponents(prod?.box_components_json);
    const pack = calcPackingForQty(qty, bpu, upb, comps);
    preparedItems.push({
      barcode: bc,
      product_name: name,
      unit: it.unit || (upb > 1 || bpu > 1 ? 'Cái/Bộ' : 'Thùng'),
      qty,
      note: String(it.note || '').trim(),
      ...pack,
    });
  }

  const slipNo = await nextSlipNo(slipType);
  const warning = whCode === '9005' ? evaluateToanNhatCutoff(b.expected_date, b.expected_time) : '';
  const initStatus = b.status === 'Draft' ? 'Draft' : 'Sent';
  const defaultPartner = whCode === '3001' ? 'NCC Giao trực tiếp (Store 3001)' : 'Toàn Nhất Logistics';
  const defaultPurpose = whCode === '3001'
    ? (slipType === 'NK' ? 'Nhập hàng Traffic / PO về Store 3001' : 'Xuất hàng tại Store 3001')
    : (slipType === 'NK' ? 'Nhập PO NCC' : 'Giao khách');
  const r = await dbRun(`
    INSERT INTO warehouse_slips (slip_no, slip_type, slip_date, expected_date, expected_time, created_by, partner_code, partner_name, carrier, warehouse_code, purpose, ref_invoice, ref_po, status, cutoff_warning, notes)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
  `, [
    slipNo, slipType, b.slip_date || getVnIsoDate(),
    b.expected_date || '', b.expected_time || '', req.user.full_name || b.created_by || 'Trần Anh Tuyến',
    b.partner_code || '', b.partner_name || defaultPartner, b.carrier || '',
    whCode, b.purpose || defaultPurpose,
    b.ref_invoice || '', b.ref_po || '', initStatus, warning, b.notes || ''
  ]);
  const sid = r.lastInsertRowid;
  await dbBatch(preparedItems.map(it => ({
    sql: `INSERT INTO warehouse_slip_items (slip_id, barcode, product_name, unit, qty, actual_qty, note, boxes_per_unit, units_per_box, wh_cartons_req, wh_cartons_actual, part_counts_json) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    args: [sid, it.barcode, it.product_name, it.unit, it.qty, null, it.note, it.boxes_per_unit, it.units_per_box, it.wh_cartons_req, null, it.part_counts_json],
  })));
  await logAudit(req, 'CREATE_SLIP', 'WAREHOUSE_SLIP', slipNo, `Công đoạn 1 — Tạo phiếu ${slipType} ${slipNo} (${preparedItems.length} dòng, ${initStatus})`);
  clearServerCache();
  res.json({ id: sid, slip_no: slipNo, status: initStatus, cutoff_warning: warning });
}));

// STAGE 2: Record Actual Physical Count (moves slip to 'Counted' awaiting Stage 3 decision-maker approval)
app.put('/api/slips/:id/count', requireRoles('ADMIN', 'EDITOR'), wrap(async (req, res) => {
  const id = Number(req.params.id);
  const slip = await dbGet('SELECT * FROM warehouse_slips WHERE id = ?', [id]);
  if (!slip) return res.status(404).json({ error: 'Không tìm thấy phiếu kho.' });
  if (slip.status === 'Cancelled') return res.status(400).json({ error: 'Phiếu đã hủy — không thể cập nhật kiểm đếm.' });
  if (slip.status === 'Completed') return res.status(423).json({ error: 'Phiếu đã được xác nhận cuối & khóa sổ (Completed). Cần Admin mở khóa mới chỉnh được.' });

  const { notes, items } = req.body || {};
  const existingItems = await dbAll(`SELECT ${SLIP_ITEM_COLS} FROM warehouse_slip_items WHERE slip_id = ?`, [id]);
  const existMap = new Map(existingItems.map(it => [it.id, it]));

  const batch = [];
  for (const it of (Array.isArray(items) ? items : [])) {
    if (!it.id || !existMap.has(Number(it.id))) continue;
    const cur = existMap.get(Number(it.id));
    const bpu = Math.max(1, Number(cur.boxes_per_unit) || 1);
    const upb = Math.max(1, Number(cur.units_per_box) || 1);
    let actQty = it.actual_qty !== '' && it.actual_qty !== null && it.actual_qty !== undefined ? Math.max(0, num(it.actual_qty)) : null;
    let partJson = it.part_counts_json !== undefined ? String(it.part_counts_json || '') : (cur.part_counts_json || '');
    let actCartons = null;

    if (bpu > 1 && partJson) {
      try {
        const parts = JSON.parse(partJson);
        if (Array.isArray(parts) && parts.length >= bpu) {
          const counts = parts.map(p => Math.max(0, num(p.actual)));
          actQty = Math.min(...counts); // Complete sets = min of box components
          actCartons = counts.reduce((s, x) => s + x, 0);
        }
      } catch { /* fallback */ }
    }
    if (actCartons === null && actQty !== null) {
      if (slip.warehouse_code === '9005' && upb > 1 && actQty % upb !== 0) {
        return res.status(400).json({
          error: `Mã ${cur.barcode} (${cur.product_name}) đóng ${upb} pcs/thùng — SL thực tế tại Kho 9005 (${actQty} pcs) phải là bội số nguyên thùng (${upb} pcs).`,
        });
      }
      actCartons = bpu > 1 ? actQty * bpu : (upb > 1 ? Number((actQty / upb).toFixed(2)) : actQty);
    }

    batch.push({
      sql: `UPDATE warehouse_slip_items SET actual_qty=?, wh_cartons_actual=?, part_counts_json=?, note=COALESCE(?, note) WHERE id=? AND slip_id=?`,
      args: [actQty, actCartons, partJson, it.note ?? null, cur.id, id],
    });
  }
  if (batch.length > 0) await dbBatch(batch);

  const nowStr = getVnDateTime();
  const nextNotes = notes !== undefined ? String(notes) : slip.notes;
  await dbRun(
    `UPDATE warehouse_slips SET status='Counted', notes=?, counted_by=?, counted_at=? WHERE id=?`,
    [nextNotes, req.user.full_name || req.user.email, nowStr, id]
  );
  await logAudit(req, 'COUNT_SLIP', 'WAREHOUSE_SLIP', slip.slip_no, `Công đoạn 2 — Cập nhật SL thực tế ${slip.slip_no} (Chờ duyệt cuối)`, { status: slip.status }, { status: 'Counted', counted_by: req.user.full_name });
  clearServerCache();
  res.json({ ok: true, status: 'Counted', counted_by: req.user.full_name || req.user.email, counted_at: nowStr });
}));

// STAGE 3: Final Decision-Maker Confirmation & Lock (ADMIN ONLY)
app.put('/api/slips/:id/approve', requireRoles('ADMIN'), wrap(async (req, res) => {
  const id = Number(req.params.id);
  const slip = await dbGet('SELECT * FROM warehouse_slips WHERE id = ?', [id]);
  if (!slip) return res.status(404).json({ error: 'Không tìm thấy phiếu kho.' });
  if (slip.status === 'Cancelled') return res.status(400).json({ error: 'Phiếu đã hủy — không thể xác nhận.' });

  const action = String(req.body?.action || 'approve').trim().toLowerCase();
  const approvalNote = String(req.body?.approval_note || '').trim();
  const nowStr = getVnDateTime();

  if (action === 'reject') {
    await dbRun(
      `UPDATE warehouse_slips SET status='Sent', approval_note=? WHERE id=?`,
      [approvalNote || 'Trả về kiểm đếm lại', id]
    );
    await logAudit(req, 'REJECT_SLIP', 'WAREHOUSE_SLIP', slip.slip_no, `Công đoạn 3 — Trả về kiểm đếm lại ${slip.slip_no}: ${approvalNote || 'Kiểm tra lại SL thực tế'}`, { status: slip.status }, { status: 'Sent' });
    clearServerCache();
    return res.json({ ok: true, status: 'Sent' });
  }

  if (action === 'reopen') {
    await dbRun(
      `UPDATE warehouse_slips SET status='Counted', approved_by='', approved_at='', approval_note=? WHERE id=?`,
      [approvalNote || `Mở khóa bởi ${req.user.full_name} lúc ${nowStr}`, id]
    );
    await logAudit(req, 'REOPEN_SLIP', 'WAREHOUSE_SLIP', slip.slip_no, `Mở khóa phiếu ${slip.slip_no} về trạng thái Chờ duyệt (Counted)`, { status: slip.status }, { status: 'Counted' });
    clearServerCache();
    return res.json({ ok: true, status: 'Counted' });
  }

  // Final Approve & Lock -> Completed
  // Ensure every item has actual_qty populated (defaulting to req qty if admin confirms directly after Sent)
  const curItems = await dbAll(`SELECT ${SLIP_ITEM_COLS} FROM warehouse_slip_items WHERE slip_id = ?`, [id]);
  const fillMissing = curItems
    .filter(it => it.actual_qty === null || it.actual_qty === undefined)
    .map(it => ({
      sql: `UPDATE warehouse_slip_items SET actual_qty=?, wh_cartons_actual=? WHERE id=?`,
      args: [it.qty, it.wh_cartons_req || it.qty, it.id],
    }));
  if (fillMissing.length > 0) await dbBatch(fillMissing);

  await dbRun(
    `UPDATE warehouse_slips SET status='Completed', approved_by=?, approved_at=?, approval_note=?, counted_by=COALESCE(NULLIF(counted_by,''), ?), counted_at=COALESCE(NULLIF(counted_at,''), ?) WHERE id=?`,
    [req.user.full_name || req.user.email, nowStr, approvalNote, req.user.full_name || req.user.email, nowStr, id]
  );
  await logAudit(req, 'APPROVE_SLIP', 'WAREHOUSE_SLIP', slip.slip_no, `Công đoạn 3 — Xác nhận cuối & Khóa phiếu ${slip.slip_no}${approvalNote ? ` (${approvalNote})` : ''}`, { status: slip.status }, { status: 'Completed', approved_by: req.user.full_name });
  clearServerCache();
  res.json({ ok: true, status: 'Completed', approved_by: req.user.full_name || req.user.email, approved_at: nowStr });
}));

app.put('/api/slips/:id/status', requireRoles('ADMIN', 'EDITOR'), wrap(async (req, res) => {
  const { id } = req.params;
  const { status, cancel_reason, notes, items } = req.body;
  const slip = await dbGet('SELECT * FROM warehouse_slips WHERE id = ?', [id]);
  if (!slip) return res.status(404).json({ error: 'Không tìm thấy phiếu' });
  if (slip.status === 'Completed' && req.user.role !== 'ADMIN') {
    return res.status(423).json({ error: 'Phiếu đã chốt ở Công đoạn 3 (Completed) — chỉ Admin được phép mở khóa.' });
  }
  if (status === 'Completed' && req.user.role !== 'ADMIN') {
    return res.status(403).json({ error: 'Chỉ người có quyền quyết định (Admin) mới được xác nhận cuối (Công đoạn 3 — Completed).' });
  }
  let warning = slip.cutoff_warning || '';
  if (status === 'Cancelled' && !warning.includes('Đ5.3')) {
    warning = (warning ? warning + ' | ' : '') + 'Lưu ý Đ5.3: Hủy lệnh trễ < 2h trước giờ hẹn bị tính 50% phí xếp dỡ.';
  }
  const nextNotes = notes !== undefined
    ? String(notes)
    : (cancel_reason ? `${slip.notes || ''} [Hủy: ${cancel_reason}]`.trim() : slip.notes);
  await dbRun(
    `UPDATE warehouse_slips SET status=?, cutoff_warning=?, notes=? WHERE id=?`,
    [status || slip.status, warning, nextNotes, id]
  );
  if (Array.isArray(items) && items.length > 0) {
    const batch = items
      .filter(it => it.id)
      .map(it => ({
        sql: `UPDATE warehouse_slip_items SET actual_qty=?, note=COALESCE(?, note) WHERE id=? AND slip_id=?`,
        args: [it.actual_qty !== '' && it.actual_qty !== null && it.actual_qty !== undefined ? num(it.actual_qty) : null, it.note ?? null, it.id, id],
      }));
    if (batch.length > 0) await dbBatch(batch);
  }
  await logAudit(req, status === 'Cancelled' ? 'CANCEL_SLIP' : 'UPDATE_SLIP', 'WAREHOUSE_SLIP', slip.slip_no, `${slip.slip_no}: ${slip.status} → ${status || slip.status}${cancel_reason ? ` (${cancel_reason})` : ''}`, { status: slip.status }, { status: status || slip.status });
  clearServerCache();
  res.json({ ok: true, cutoff_warning: warning });
}));

const SLIP_EMAIL_PRESETS = {
  '9005': {
    label: 'Kho 9005 Toàn Nhất (BD02)',
    to: 'nam.nguyen@toannhat.com, tuan.ngo@toannhat.com, loi.phan@toannhat.com, dung.trinh@toannhat.com, tien.thai@toannhat.com, uyen.nguyen@toannhat.com, doc02@toannhat.com',
    cc: 'tuyen.tran@kohnanvn.com, nhi.tran@kohnanvn.com, xuan.bui@kohnanvn.com, uyennhi.tran@kohnanvn.com, service.benom@kohnanvn.com',
  },
  '3001': {
    label: 'Store 3001 (Parkson Lê Thánh Tôn)',
    to: 'service.benom@kohnanvn.com, tuyen.tran@kohnanvn.com',
    cc: 'nhi.tran@kohnanvn.com, xuan.bui@kohnanvn.com, uyennhi.tran@kohnanvn.com',
  },
};

function escHtml(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildSlipEmailHtml({ slip, items, greeting, includeActual = false }) {
  const isNk = slip.slip_type === 'NK';
  const whCode = slip.warehouse_code || '9005';
  const is3001 = whCode === '3001';
  const BRAND_BROWN = '#3B281A';
  const BRAND_CREAM = '#F8F4EC';
  const BRAND_IVORY = '#FAF7F2';
  const BRAND_SAND = '#D6BCA5';
  const BRAND_BORDER = '#E6DDD1';
  const BRAND_MUTED = '#6e5543';
  const BRAND_INK = '#2A1E15';
  const SEM_ACCENT = isNk ? '#234E36' : '#224B85';
  const badgeBg = isNk ? '#ECFDF5' : '#EFF6FF';
  const titleVn = isNk ? 'PHIẾU YÊU CẦU NHẬP KHO (NK)' : 'PHIẾU YÊU CẦU XUẤT KHO (XK)';
  const titleEn = isNk ? 'Warehouse Inbound Request' : 'Warehouse Outbound Request';
  const whLabel = is3001 ? 'Store 3001 • Parkson Lê Thánh Tôn' : `Kho ${whCode} • Toàn Nhất BD02`;

  let totalReq = 0;
  let totalCartons = 0;
  let totalActual = 0;
  const rowsHtml = (items || []).map((it, idx) => {
    const q = Number(it.qty) || 0;
    const bpu = Math.max(1, Number(it.boxes_per_unit) || 1);
    const upb = Math.max(1, Number(it.units_per_box) || 1);
    const reqC = Number(it.wh_cartons_req) || (bpu > 1 ? q * bpu : upb > 1 ? Number((q / upb).toFixed(2)) : q);
    const act = it.actual_qty !== null && it.actual_qty !== undefined ? Number(it.actual_qty) : null;
    totalReq += q;
    totalCartons += reqC;
    if (act !== null) totalActual += act;
    const packDesc = bpu > 1 ? ` (${bpu} kiện/bộ)` : upb > 1 ? ` (${upb} pcs/thùng CBM)` : '';
    const bg = idx % 2 === 0 ? '#FFFFFF' : BRAND_IVORY;
    return `<tr style="background:${bg};color:${BRAND_INK}">
      <td style="padding:8px;border:1px solid ${BRAND_BORDER};text-align:center;color:${BRAND_MUTED}">${idx + 1}</td>
      <td style="padding:8px;border:1px solid ${BRAND_BORDER};font-family:Consolas,'Courier New',monospace;font-size:12px;color:${BRAND_INK}">${escHtml(it.barcode)}</td>
      <td style="padding:8px 10px;border:1px solid ${BRAND_BORDER};font-weight:600;color:${BRAND_BROWN}">${escHtml(it.product_name || '(chưa có tên)')}</td>
      <td style="padding:8px;border:1px solid ${BRAND_BORDER};text-align:center;font-weight:700;color:${BRAND_BROWN}">${q} ${escHtml(it.unit || '')}</td>
      <td style="padding:8px;border:1px solid ${BRAND_BORDER};text-align:center;color:${SEM_ACCENT};font-weight:600">${reqC} ${bpu > 1 ? 'Kiện' : 'Thùng'}<span style="font-weight:400;color:${BRAND_MUTED};font-size:11px">${escHtml(packDesc)}</span></td>
      ${includeActual ? `<td style="padding:8px;border:1px solid ${BRAND_BORDER};text-align:center;font-weight:700;color:#234E36">${act !== null ? act : '—'}</td>` : ''}
      <td style="padding:8px;border:1px solid ${BRAND_BORDER};font-size:12px;color:${BRAND_MUTED}">${escHtml(it.note || '')}</td>
    </tr>`;
  }).join('');

  const greetingHtml = escHtml(greeting || '').replace(/\r?\n/g, '<br/>');
  const S_LBL = `background:${BRAND_CREAM};padding:8px 10px;font-size:12px;font-weight:600;color:${BRAND_MUTED};border:1px solid ${BRAND_BORDER};width:19%`;
  const S_LBH = `background:#F3ECE0;padding:8px 10px;font-size:12px;font-weight:700;color:${BRAND_BROWN};border:1px solid ${BRAND_SAND};width:19%`;
  const S_VAL = `background:#FFFFFF;padding:8px 10px;font-size:12px;color:${BRAND_INK};border:1px solid ${BRAND_BORDER}`;

  return `<div style="font-family:'Be Vietnam Pro','Segoe UI',Arial,sans-serif;background:${BRAND_CREAM};padding:22px 14px;color:${BRAND_INK}">
    <div style="max-width:740px;margin:0 auto;background:#FFFFFF;border-radius:14px;overflow:hidden;border:1px solid ${BRAND_BORDER}">
      <div style="background:${BRAND_BROWN};color:${BRAND_CREAM};padding:20px 24px">
        <table style="width:100%;border-collapse:collapse">
          <tr>
            <td style="vertical-align:top">
              <div style="font-size:28px;font-weight:700;letter-spacing:-0.5px;line-height:1.1;color:${BRAND_CREAM}">benom</div>
              <div style="font-size:11px;color:${BRAND_SAND};letter-spacing:1.4px;text-transform:uppercase;margin-top:4px">beautifully normal • Operations Hub • Kohnan Việt Nam</div>
            </td>
            <td style="vertical-align:top;text-align:right">
              <div style="display:inline-block;background:${badgeBg};color:${SEM_ACCENT};padding:4px 10px;border-radius:999px;font-size:11px;font-weight:700;letter-spacing:0.4px">${titleVn}</div>
              <div style="font-size:11px;color:${BRAND_SAND};margin-top:6px;font-style:italic">${titleEn}</div>
              <div style="font-size:15px;font-weight:700;font-family:Consolas,'Courier New',monospace;color:#FFFFFF;margin-top:2px">${escHtml(slip.slip_no)}</div>
            </td>
          </tr>
        </table>
      </div>

      <div style="padding:22px 24px">
        <div style="font-size:13.5px;line-height:1.75;color:${BRAND_INK};margin-bottom:18px;padding-bottom:14px;border-bottom:1px solid ${BRAND_BORDER}">
          ${greetingHtml}
        </div>

        <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.8px;color:${BRAND_BROWN};margin-bottom:8px">
          Thông tin phiếu kho • ${escHtml(whLabel)}
        </div>
        <table style="width:100%;border-collapse:collapse;margin-bottom:16px">
          <tr>
            <td style="${S_LBL}">Số phiếu</td><td style="${S_VAL};font-weight:700;font-family:Consolas,'Courier New',monospace;color:${BRAND_BROWN}">${escHtml(slip.slip_no)}</td>
            <td style="${S_LBL}">Ngày lập phiếu</td><td style="${S_VAL}">${escHtml(slip.slip_date || '—')}</td>
            <td style="${S_LBL}">Người lập (CĐ 1)</td><td style="${S_VAL}">${escHtml(slip.created_by || '—')}</td>
          </tr>
          <tr>
            <td style="${S_LBL}">Đối tác / NCC</td><td style="${S_VAL};font-weight:600;color:${SEM_ACCENT}">${escHtml(slip.partner_name || '—')}</td>
            <td style="${S_LBL}">Đơn vị vận chuyển</td><td style="${S_VAL};font-weight:600">${escHtml(slip.carrier || '—')}</td>
            <td style="${S_LBL}">Mục đích</td><td style="${S_VAL}">${escHtml(slip.purpose || '—')}</td>
          </tr>
          <tr>
            <td style="${S_LBH}">Ngày dự kiến</td><td style="${S_VAL};font-weight:700;color:${BRAND_BROWN}">${escHtml(slip.expected_date || '—')}</td>
            <td style="${S_LBH}">Giờ dự kiến</td><td style="${S_VAL};font-weight:700;color:${BRAND_BROWN}">${escHtml(slip.expected_time || '—')}</td>
            <td style="${S_LBL}">Tham chiếu / Ghi chú</td><td style="${S_VAL}">${escHtml([slip.ref_invoice || slip.ref_po, slip.notes].filter(Boolean).join(' • ') || '—')}</td>
          </tr>
          ${slip.approved_by ? `<tr>
            <td style="${S_LBL}">Kiểm đếm (CĐ 2)</td><td style="${S_VAL}">${escHtml(slip.counted_by || '—')} (${escHtml(slip.counted_at || '')})</td>
            <td style="${S_LBL}">Xác nhận cuối (CĐ 3)</td><td colspan="3" style="${S_VAL};color:#234E36;font-weight:700">${escHtml(slip.approved_by)} (${escHtml(slip.approved_at || '')})${slip.approval_note ? ` — ${escHtml(slip.approval_note)}` : ''}</td>
          </tr>` : ''}
        </table>

        ${slip.cutoff_warning ? `<div style="margin-bottom:14px;padding:10px 14px;background:#FEF2F2;border:1px solid #9A2B26;border-radius:8px;color:#9A2B26;font-size:12px"><strong>Lưu ý Hợp đồng 019-2026:</strong> ${escHtml(slip.cutoff_warning)}</div>` : ''}

        <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.8px;color:${BRAND_BROWN};margin-bottom:8px">
          Chi tiết hàng hóa (${(items || []).length} mã hàng · Tổng ${totalReq} SP / ${totalCartons} Kiện-Thùng)
        </div>
        <table style="width:100%;border-collapse:collapse">
          <thead>
            <tr style="background:${BRAND_BROWN};color:${BRAND_CREAM}">
              <th style="padding:8px;font-size:11.5px;border:1px solid ${BRAND_BROWN};text-align:center;width:5%">STT</th>
              <th style="padding:8px;font-size:11.5px;border:1px solid ${BRAND_BROWN};text-align:left;width:18%">Barcode</th>
              <th style="padding:8px 10px;font-size:11.5px;border:1px solid ${BRAND_BROWN};text-align:left">Tên sản phẩm</th>
              <th style="padding:8px;font-size:11.5px;border:1px solid ${BRAND_BROWN};text-align:center;width:11%">SL ERP</th>
              <th style="padding:8px;font-size:11.5px;border:1px solid ${BRAND_BROWN};text-align:center;width:15%">Kho (Kiện/Thùng)</th>
              ${includeActual ? `<th style="padding:8px;font-size:11.5px;border:1px solid ${BRAND_BROWN};text-align:center;width:9%">Thực tế</th>` : ''}
              <th style="padding:8px;font-size:11.5px;border:1px solid ${BRAND_BROWN};text-align:left;width:18%">Ghi chú dòng</th>
            </tr>
          </thead>
          <tbody>
            ${rowsHtml}
            <tr style="background:${BRAND_CREAM}">
              <td colspan="3" style="padding:9px 12px;border:1px solid ${BRAND_SAND};text-align:right;font-weight:700;color:${BRAND_BROWN}">TỔNG CỘNG / TOTAL</td>
              <td style="padding:9px;border:1px solid ${BRAND_SAND};text-align:center;font-weight:700;font-size:14px;color:${BRAND_BROWN}">${totalReq}</td>
              <td style="padding:9px;border:1px solid ${BRAND_SAND};text-align:center;font-weight:700;color:${SEM_ACCENT}">${totalCartons}</td>
              ${includeActual ? `<td style="padding:9px;border:1px solid ${BRAND_SAND};text-align:center;font-weight:700;color:#234E36">${totalActual}</td>` : ''}
              <td style="padding:9px;border:1px solid ${BRAND_SAND};font-size:11.5px;color:${BRAND_MUTED}">${(items || []).length} mã hàng</td>
            </tr>
          </tbody>
        </table>

        <div style="margin-top:20px;padding-top:14px;border-top:1px solid ${BRAND_BORDER};font-size:11.5px;color:${BRAND_MUTED};line-height:1.6">
          <strong>CÔNG TY TNHH KOHNAN VIỆT NAM — Thương hiệu benom</strong><br/>
          Tầng 3, 35–45 Lê Thánh Tôn, P. Sài Gòn, TP.HCM | Hotline/Zalo: (+84) 964 052 051 | Email: service.benom@kohnanvn.com
        </div>
      </div>
    </div>
  </div>`;
}

async function resolveSlipEmailContext(id) {
  const slip = await dbGet('SELECT * FROM warehouse_slips WHERE id = ?', [id]);
  if (!slip) return null;
  const items = await dbAll(`SELECT ${SLIP_ITEM_COLS} FROM warehouse_slip_items WHERE slip_id = ? ORDER BY id ASC`, [slip.id]);
  const whCode = slip.warehouse_code === '3001' ? '3001' : '9005';
  const preset = SLIP_EMAIL_PRESETS[whCode] || SLIP_EMAIL_PRESETS['9005'];

  // Try matching supplier emails from partners directory (if supplier name matches)
  let partnerEmail = '';
  const partnerQ = String(slip.partner_name || '').trim();
  if (partnerQ && !/toàn nhất|ncc giao trực tiếp/i.test(partnerQ)) {
    const matched = await dbGet(
      `SELECT receipt_of_order, sales_fax_email, acc_fax_email FROM partners
       WHERE LOWER(name) LIKE ? OR LOWER(legal_name) LIKE ? LIMIT 1`,
      [`%${partnerQ.toLowerCase()}%`, `%${partnerQ.toLowerCase()}%`]
    );
    if (matched) {
      const candidates = [matched.receipt_of_order, matched.sales_fax_email]
        .flatMap(v => String(v || '').split(/[;,\s]+/))
        .filter(s => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s));
      partnerEmail = Array.from(new Set(candidates)).join(', ');
    }
  }

  const isNk = slip.slip_type === 'NK';
  const typePhrase = isNk ? 'Phiếu nhập kho' : 'Phiếu xuất kho';
  const whTag = whCode === '3001' ? ' (Store 3001)' : ' (Kho 9005)';
  const defaultSubject = `[Kohnan Benom] ${typePhrase} ${slip.slip_no}${whTag}`;
  const defaultGreeting = isNk
    ? `Dear anh/chị,\n\nBenom xin gửi phiếu nhập kho ${slip.slip_no}${whTag} đến quý đơn vị. Vui lòng kiểm tra thông tin hàng hóa, số lượng kiện/thùng và ghi chú chi tiết bên dưới.\n\nTrân trọng,`
    : `Dear anh/chị,\n\nBenom xin gửi phiếu xuất kho ${slip.slip_no}${whTag} đến quý đơn vị. Vui lòng kiểm tra thông tin chi tiết bên dưới.\n\nTrân trọng,`;

  const defaultTo = (isNk && whCode === '3001' && partnerEmail)
    ? `${partnerEmail}, ${preset.to}`
    : preset.to;

  return {
    slip,
    items,
    whCode,
    preset,
    partnerEmail,
    defaultSubject,
    defaultGreeting,
    defaultTo,
    defaultCc: preset.cc,
  };
}

app.get('/api/slips/:id/email-draft', requireRoles('ADMIN', 'EDITOR'), wrap(async (req, res) => {
  const ctx = await resolveSlipEmailContext(Number(req.params.id));
  if (!ctx) return res.status(404).json({ error: 'Không tìm thấy phiếu kho.' });
  const includeActual = ctx.slip.status === 'Counted' || ctx.slip.status === 'Completed';
  const previewHtml = buildSlipEmailHtml({
    slip: ctx.slip,
    items: ctx.items,
    greeting: ctx.defaultGreeting,
    includeActual,
  });
  res.json({
    mailer_configured: isMailerConfigured(),
    presets: SLIP_EMAIL_PRESETS,
    partner_email: ctx.partnerEmail,
    default_to: ctx.defaultTo,
    default_cc: ctx.defaultCc,
    default_subject: ctx.defaultSubject,
    default_greeting: ctx.defaultGreeting,
    include_actual_default: includeActual,
    preview_html: previewHtml,
    slip: ctx.slip,
    items: ctx.items,
  });
}));

app.post('/api/slips/:id/send-email', requireRoles('ADMIN', 'EDITOR'), wrap(async (req, res) => {
  const ctx = await resolveSlipEmailContext(Number(req.params.id));
  if (!ctx) return res.status(404).json({ error: 'Không tìm thấy phiếu kho.' });
  const b = req.body || {};
  const to = String(b.to ?? ctx.defaultTo).trim();
  const cc = String(b.cc ?? ctx.defaultCc).trim();
  const subject = String(b.subject ?? ctx.defaultSubject).trim() || ctx.defaultSubject;
  const greeting = String(b.greeting ?? ctx.defaultGreeting);
  const includeActual = b.include_actual !== undefined ? Boolean(b.include_actual) : (ctx.slip.status === 'Counted' || ctx.slip.status === 'Completed');

  const html = buildSlipEmailHtml({ slip: ctx.slip, items: ctx.items, greeting, includeActual });
  const result = await sendTransactionalEmail({ to, cc, subject, html, senderName: 'Kohnan Vietnam · Benom' });

  if (result.sent) {
    await logAudit(
      req,
      'EMAIL_SLIP',
      'WAREHOUSE_SLIP',
      ctx.slip.slip_no,
      `Gửi email phiếu ${ctx.slip.slip_no} (Kho ${ctx.whCode}) tới ${result.to_count} người nhận${result.cc_count ? `, CC ${result.cc_count}` : ''} qua ${result.provider}`,
      null,
      { to, cc, subject, provider: result.provider }
    );
    return res.json({ ok: true, ...result, html });
  }
  if (!to) {
    return res.status(400).json({ ok: false, error: result.error, html });
  }
  res.json({ ok: false, ...result, html });
}));

// ─── 7. ERP CSV UPLOAD (STREAMING, LOW-RAM) & TOÀN NHẤT 3-WAY RECONCILIATION ───
app.post('/api/erp/upload', requireRoles('ADMIN'), uploadDisk.single('file'), wrap(async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Chưa chọn file CSV' });
  const filePath = req.file.path;
  const insertSql = `INSERT INTO erp_snapshots (target_month,store_code,barcode,product_name,supplier_code,open_qty,income_qty,sales_qty,sales_amt,cogs,movement_qty,return_qty,adj_qty,close_qty,close_cst,loss_qty,category_code,layer1,layer2,layer3,layer4) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`;
  const stripZ = (v) => { const s = String(v || '').trim(); return s ? s.replace(/^0+/, '') || '0' : ''; };

  try {
    const rl = readline.createInterface({
      input: fs.createReadStream(filePath, { encoding: 'utf8', highWaterMark: 64 * 1024 }),
      crlfDelay: Infinity,
    });

    let lineNo = 0;
    let idx = null;
    let detectedMonth = '';
    let detectedStore = '';
    let deletedOld = false;
    let importedCount = 0;
    let totalRawLines = 0;
    let batch = [];

    const flushBatch = async () => {
      if (batch.length === 0) return;
      if (!deletedOld && detectedMonth && detectedStore) {
        await dbRun(`DELETE FROM erp_snapshots WHERE target_month = ? AND store_code = ?`, [detectedMonth, detectedStore]);
        deletedOld = true;
      }
      await dbBatch(batch.map(args => ({ sql: insertSql, args })));
      importedCount += batch.length;
      batch = [];
    };

    for await (const rawLine of rl) {
      lineNo++;
      if (lineNo === 1) {
        const cleanHeader = rawLine.replace(/^\uFEFF/, '');
        const headers = fastCsvLine(cleanHeader);
        idx = {};
        headers.forEach((h, i) => { idx[h.trim()] = i; });
        if (idx['Barcode'] === undefined || idx['Close Qty'] === undefined) {
          rl.close();
          return res.status(400).json({ error: 'File không đúng chuẩn 69 cột ERP Kohnan (thiếu Barcode / Close Qty)' });
        }
        continue;
      }
      if (!rawLine) continue;
      totalRawLines++;
      const r = fastCsvLine(rawLine);
      if (r.length < 25) continue;
      const oq = num(r[idx['Open Qty']]), iq = num(r[idx['Income Qty']]), sq = num(r[idx['Sales Qty']]),
            sa = num(r[idx['Sales Amt']]), cq = num(r[idx['Close Qty']]), mq = num(r[idx['Movement Qty']]);
      if (oq === 0 && iq === 0 && sq === 0 && sa === 0 && cq === 0 && mq === 0) continue;

      const rowMonth = (r[idx['Target Month']] || detectedMonth).trim();
      const rowStore = (r[idx['Store Code']] || detectedStore).trim();
      if (!detectedMonth && rowMonth) detectedMonth = rowMonth;
      if (!detectedStore && rowStore) detectedStore = rowStore;

      const catCode = idx['Category Code'] !== undefined ? String(r[idx['Category Code']] || '').trim() : '';
      const l1 = idx['Layer1'] !== undefined ? stripZ(r[idx['Layer1']]) : (catCode.length >= 4 ? stripZ(catCode.slice(2, 4)) : '');
      const l2 = idx['Layer2'] !== undefined ? stripZ(r[idx['Layer2']]) : (catCode.length >= 6 ? stripZ(catCode.slice(4, 6)) : '');
      const l3 = idx['Layer3'] !== undefined ? stripZ(r[idx['Layer3']]) : (catCode.length >= 8 ? stripZ(catCode.slice(6, 8)) : '');
      const l4 = idx['Layer4'] !== undefined ? stripZ(r[idx['Layer4']]) : (catCode.length >= 10 ? stripZ(catCode.slice(8, 10)) : '');

      batch.push([
        rowMonth,
        rowStore,
        (r[idx['Barcode']] || '').trim(),
        (r[idx['Product Name']] || '').trim(),
        (r[idx['Supplier Code']] || '').trim(),
        oq, iq, sq, sa, num(r[idx['COGS']]), mq, num(r[idx['Return Qty']]),
        num(r[idx['Adj Qty']]), cq, num(r[idx['Close Cst']]), num(r[idx['Loss Qty']]),
        catCode, l1, l2, l3, l4,
      ]);

      if (batch.length >= 100) {
        await flushBatch();
      }
    }

    if (lineNo < 2) {
      return res.status(400).json({ error: 'File CSV trống' });
    }
    await flushBatch();
    clearServerCache();

    if (detectedMonth && detectedStore) {
      await logAudit(req, 'UPLOAD_ERP_CSV', 'ERP', `${detectedStore}-${detectedMonth}`, `Nạp ERP CSV Store ${detectedStore} (${detectedMonth}): ${importedCount} SKU hoạt động / ${totalRawLines} dòng gốc`);
    }
    res.json({ ok: true, target_month: detectedMonth, store_code: detectedStore, imported_skus: importedCount, total_raw_lines: totalRawLines });
  } finally {
    fs.promises.unlink(filePath).catch(() => {});
  }
}));

app.post('/api/toannhat/reconcile', requireRoles('ADMIN', 'EDITOR'), upload.single('file'), wrap(async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Chưa chọn file Excel Toàn Nhất' });
  const wb = XLSX.read(req.file.buffer, { type: 'buffer' });
  const tonSheetName = wb.SheetNames.find(n => {
    const norm = n.normalize('NFC').toLowerCase();
    return norm.includes('tồn') || norm.includes('ton');
  }) || wb.SheetNames[0];
  const rows = XLSX.utils.sheet_to_json(wb.Sheets[tonSheetName], { header: 1, defval: '' });

  const hIdx = rows.findIndex(r => r.some(c => {
    const s = String(c).normalize('NFC').trim().toLowerCase();
    return s.includes('mã vật tư') || s.includes('mã hàng') || s === 'barcode';
  }));
  if (hIdx < 0) return res.status(400).json({ error: `Không tìm thấy cột 'Mã vật tư' trong sheet '${tonSheetName}'` });

  const header = rows[hIdx].map(c => String(c).normalize('NFC').trim().toLowerCase());
  const colBc = header.findIndex(h => h.includes('mã vật tư') || h.includes('mã hàng') || h === 'barcode');
  const colName = header.findIndex(h => h.includes('tên vật tư') || h.includes('tên hàng') || h.includes('product'));
  let colClose = header.findIndex(h => h.includes('tồn cuối') && h.includes('sl'));
  if (colClose < 0) colClose = header.findIndex(h => h.includes('cuối kỳ') || h.includes('tồn cuối'));
  if (colClose < 0) colClose = 17;

  const [latest9005Row, prodPackRows] = await Promise.all([
    dbGet(`SELECT MAX(target_month) as m FROM erp_snapshots WHERE store_code = '9005'`),
    dbAll(`SELECT barcode, name_vn, COALESCE(boxes_per_unit, 1) as boxes_per_unit, COALESCE(units_per_box, 1) as units_per_box FROM products`),
  ]);
  const packMap = new Map(prodPackRows.map(p => [p.barcode, p]));

  const tnMap = new Map();
  for (let i = hIdx + 1; i < rows.length; i++) {
    const r = rows[i];
    const rawCode = String(r[colBc] || '').trim();
    if (!rawCode) continue;
    const rawName = String(r[colName] || '').trim();
    const isDamaged = /^(BD02|MOP)-\s*(?:R|M)\b/i.test(rawCode) || /^BD02-\s*M\d/i.test(rawCode) || /^\(MÓP\)/i.test(rawName);
    const bc = rawCode.replace(/^(BD02|MOP)-\s*(?:R\s*|M\s*)?/i, '').trim();
    if (!bc || bc.toLowerCase().includes('tổng')) continue;
    const qty = num(r[colClose]);
    const pack = packMap.get(bc);
    const isMultiBox = Number(pack?.boxes_per_unit || 1) > 1;
    const isPart2Row = isMultiBox && /\b(chân|ngăn lưu trữ|k2|kiện\s*2)\b/i.test(rawName);

    const cur = tnMap.get(bc) || {
      barcode: bc,
      name: rawName,
      tn_qty: 0,
      tn_part1_qty: 0,
      tn_part2_qty: 0,
      damaged_qty: 0,
    };
    if (!isPart2Row && rawName && !cur.name) cur.name = rawName;
    if (isDamaged) {
      cur.damaged_qty += qty;
    } else if (isMultiBox) {
      if (isPart2Row) cur.tn_part2_qty += qty;
      else cur.tn_part1_qty += qty;
    } else {
      cur.tn_qty += qty;
    }
    tnMap.set(bc, cur);
  }

  const latest9005 = String(req.query.month || '').trim() || latest9005Row?.m || '202612';
  const erpRows = await dbAll(`SELECT barcode, product_name, close_qty FROM erp_snapshots WHERE store_code = '9005' AND target_month = ? AND close_qty != 0`, [latest9005]);
  const erpMap = new Map(erpRows.map(r => [r.barcode, r]));

  const allBcs = new Set([...tnMap.keys(), ...erpMap.keys()]);
  const comparison = [];
  let matched = 0, mismatched = 0;

  for (const bc of allBcs) {
    const tn = tnMap.get(bc);
    const erp = erpMap.get(bc);
    const pack = packMap.get(bc);
    const bpu = Math.max(1, Number(pack?.boxes_per_unit) || 1);
    const upb = Math.max(1, Number(pack?.units_per_box) || 1);
    const erpQty = erp?.close_qty || 0;

    let tnGoodPcs = tn?.tn_qty || 0;
    let tnDamagedPcs = tn?.damaged_qty || 0;
    let tnCartons = tnGoodPcs + tnDamagedPcs;
    let packingNote = '';
    let partMismatch = false;
    let erpOddWarning = false;

    if (bpu > 1) {
      const p1 = tn?.tn_part1_qty || 0;
      const p2 = tn?.tn_part2_qty || 0;
      tnGoodPcs = Math.min(p1, p2);
      tnCartons = p1 + p2 + tnDamagedPcs;
      partMismatch = p1 !== p2;
      packingNote = partMismatch
        ? `⚠ Lệch cặp kiện (${bpu} kiện/bộ): K1 (Mặt+Chân)=${p1} vs K2 (Ngăn lưu trữ/CHÂN)=${p2} → ${tnGoodPcs} bộ đủ`
        : `${bpu} kiện/bộ: K1 (Mặt+Chân)=${p1} · K2 (Ngăn lưu trữ/CHÂN)=${p2} → ${tnGoodPcs} bộ đủ`;
    } else if (upb > 1) {
      const rawGoodCartons = tn?.tn_qty || 0;
      const rawDmgCartons = tn?.damaged_qty || 0;
      tnCartons = rawGoodCartons + rawDmgCartons;
      tnGoodPcs = rawGoodCartons * upb;
      tnDamagedPcs = rawDmgCartons * upb;
      erpOddWarning = erpQty > 0 && erpQty % upb !== 0;
      packingNote = `Nguyên thùng CBM (${upb} pcs/thùng): ${rawGoodCartons} thùng × ${upb} = ${tnGoodPcs} pcs` +
        (erpOddWarning ? ` · ⚠ ERP 9005 lẻ (${erpQty} pcs — kiểm tra chuyển 3001)` : '');
    }

    const tnQty = tnGoodPcs + tnDamagedPcs;
    const diff = tnQty - erpQty;
    const isMatched = diff === 0 && !partMismatch && !erpOddWarning;
    if (isMatched) matched++;
    else mismatched++;

    let statusText = diff === 0 ? 'Khớp' : (diff > 0 ? 'Toàn Nhất dư' : 'ERP 9005 dư');
    if (partMismatch) statusText = 'Lệch cặp kiện';
    else if (erpOddWarning && diff === 0) statusText = 'Cảnh báo ERP lẻ';

    comparison.push({
      barcode: bc,
      product_name: erp?.product_name || pack?.name_vn || tn?.name || bc,
      erp_9005_qty: erpQty,
      toannhat_cartons: tnCartons,
      toannhat_good_qty: tnGoodPcs,
      toannhat_damaged_qty: tnDamagedPcs,
      toannhat_total_qty: tnQty,
      boxes_per_unit: bpu,
      units_per_box: upb,
      packing_note: packingNote,
      diff,
      status: statusText,
    });
  }

  comparison.sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff) || (b.packing_note ? 1 : 0) - (a.packing_note ? 1 : 0));
  res.json({ sheet_used: tonSheetName, erp_month: latest9005, total_skus: comparison.length, matched, mismatched, comparison });
}));

app.post('/api/toannhat/reconcile/export', requireRoles('ADMIN', 'EDITOR'), wrap(async (req, res) => {
  const { erp_month = '', sheet_used = '', comparison = [] } = req.body || {};
  if (!Array.isArray(comparison) || comparison.length === 0) {
    return res.status(400).json({ error: 'Không có dữ liệu đối soát để xuất Excel.' });
  }
  const toRow = r => ({
    'Barcode (Chuẩn hóa)': r.barcode,
    'Tên sản phẩm': r.product_name,
    'Tồn ERP 9005 (pcs)': r.erp_9005_qty,
    'SL Thùng/Kiện Toàn Nhất (CBM)': r.toannhat_cartons ?? r.toannhat_total_qty,
    'Toàn Nhất Hàng Tốt (Quy đổi pcs)': r.toannhat_good_qty,
    'Toàn Nhất Hàng Hư (R)': r.toannhat_damaged_qty,
    'Tổng Tồn Toàn Nhất (pcs)': r.toannhat_total_qty,
    'Chênh Lệch (TN - ERP)': r.diff,
    'Kết Luận': r.status,
    'Quy Cách & Ghi Chú Đối Soát': r.packing_note || '',
  });
  const diffRows = comparison.filter(r => r.diff !== 0 || r.toannhat_damaged_qty > 0).map(toRow);
  const allRows = comparison.map(toRow);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(diffRows.length ? diffRows : [{ 'Thông báo': '100% mã hàng khớp tồn & không có hàng hư hỏng' }]), 'Ma_Lech_Va_Hu_Hong');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(allRows), 'Toan_Bo_Doi_Soat');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  const tag = erp_month || getVnIsoDate();
  res.setHeader('Content-Disposition', `attachment; filename="Bien_Ban_Doi_Soat_Toan_Nhat_9005_${tag}.xlsx"`);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.send(buf);
}));

// ─── 8. WARRANTY (BM-02/03/04), QC RETURNS & SUPPORT LOGS ─────
app.get('/api/warranty/lookup', wrap(async (req, res) => {
  const q = (req.query.q || '').trim();
  if (!q) return res.json([]);
  const rows = await dbAll(`
    SELECT o.invoice_no, o.customer_name, o.customer_phone, o.address,
           COALESCE(NULLIF(o.delivery_date,''), o.order_date) as handover_date,
           oi.barcode, oi.product_name, oi.warranty_months, oi.warranty_policy
    FROM orders o
    JOIN order_items oi ON oi.order_id = o.id
    WHERE o.customer_phone LIKE ? OR o.invoice_no LIKE ? OR o.customer_name LIKE ?
    ORDER BY o.order_date DESC LIMIT 30
  `, [`%${q}%`, `%${q}%`, `%${q}%`]);

  const vnToday = new Date(getVnIsoDate() + 'T00:00:00Z');
  res.json(rows.map(r => {
    let daysLeft = 0;
    let status = 'Không bảo hành';
    if (r.warranty_months > 0 && r.handover_date) {
      const start = new Date(r.handover_date + 'T00:00:00Z');
      const exp = new Date(start);
      exp.setUTCMonth(exp.getUTCMonth() + r.warranty_months);
      daysLeft = Math.ceil((exp - vnToday) / (1000 * 60 * 60 * 24));
      status = daysLeft >= 0 ? 'Còn bảo hành' : 'Hết hạn bảo hành';
    }
    return { ...r, days_left: daysLeft, warranty_status: status };
  }));
}));

// Lightweight badge counts for WarrantyQcView so only active sub-tab loads rows
app.get('/api/warranty/counts', wrap(async (req, res) => {
  const cached = getServerCache('warranty:counts');
  if (cached) return res.json(cached);
  const [w, b3, b4, qc, sup] = await Promise.all([
    dbGet('SELECT COUNT(*) as c FROM warranty_tickets'),
    dbGet('SELECT COUNT(*) as c FROM bm03_inspections'),
    dbGet('SELECT COUNT(*) as c FROM bm04_incidents'),
    dbGet(`SELECT COALESCE(SUM(defective_qty), 0) as u FROM qc_factory_returns WHERE status != 'Closed'`),
    dbGet('SELECT COALESCE(SUM(hours), 0) as h FROM support_logs'),
  ]);
  res.json(setServerCache('warranty:counts', {
    warranty: w?.c || 0,
    bm03: b3?.c || 0,
    bm04: b4?.c || 0,
    qc_units: qc?.u || 0,
    support_hours: Number((sup?.h || 0).toFixed(1)),
  }, 45000));
}));

app.get('/api/warranty', wrap(async (req, res) => {
  const cached = getServerCache('warranty:list');
  if (cached) return res.json(cached);
  res.json(setServerCache('warranty:list', await dbAll('SELECT * FROM warranty_tickets ORDER BY id DESC'), 45000));
}));

app.post('/api/warranty', requireRoles('ADMIN', 'EDITOR'), wrap(async (req, res) => {
  const b = req.body;
  const ticketNo = await nextTicketNo();
  const lvl = b.service_level || 'C1';
  const resolveHrs = lvl === 'C3' ? 240 : 48;

  const r = await dbRun(`
    INSERT INTO warranty_tickets (
      ticket_no, invoice_no, handover_no, customer_name, customer_phone, address,
      barcode, product_name, channel, issue_desc, service_level, is_in_warranty,
      fee_service, fee_parts, fee_ship, ktv_assigned, status,
      sla_respond_at, sla_assess_at, sla_resolve_at
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
  `, [
    ticketNo, b.invoice_no || '', b.handover_no || '', b.customer_name || '', b.customer_phone || '',
    b.address || '', b.barcode || '', b.product_name || '', b.channel || 'Zalo OA',
    b.issue_desc || '', lvl, b.is_in_warranty ? 1 : 0,
    b.is_in_warranty ? 0 : (num(b.fee_service) || 100000), num(b.fee_parts), num(b.fee_ship),
    b.ktv_assigned || 'Trần Anh Tuyến', 'New',
    getVnDateTime(2), getVnDateTime(24), getVnDateTime(resolveHrs)
  ]);
  res.json({ id: r.lastInsertRowid, ticket_no: ticketNo });
}));

app.put('/api/warranty/:id', requireRoles('ADMIN', 'EDITOR', 'KTV'), wrap(async (req, res) => {
  const b = req.body;
  const existing = await dbGet('SELECT * FROM warranty_tickets WHERE id = ?', [req.params.id]);
  if (!existing) return res.status(404).json({ error: 'Không tìm thấy Ticket bảo hành' });

  const nowVn = getVnDateTime();
  const nextStatus = b.status || existing.status;
  const respondedAt = existing.responded_at || (nextStatus !== 'New' ? nowVn : '');
  const resolvedAt = existing.resolved_at || (['Resolved', 'Closed'].includes(nextStatus) ? nowVn : '');

  await dbRun(
    `UPDATE warranty_tickets SET status=?, service_level=?, ktv_assigned=?, resolution_note=?, bm03_no=?, bm04_no=?, responded_at=?, resolved_at=? WHERE id=?`,
    [nextStatus, b.service_level || existing.service_level, b.ktv_assigned ?? existing.ktv_assigned, b.resolution_note ?? existing.resolution_note, b.bm03_no ?? existing.bm03_no, b.bm04_no ?? existing.bm04_no, respondedAt, resolvedAt, req.params.id]
  );
  res.json({ ok: true, responded_at: respondedAt, resolved_at: resolvedAt });
}));

app.get('/api/qc-returns', wrap(async (req, res) => {
  const cached = getServerCache('qc:list');
  if (cached) return res.json(cached);
  res.json(setServerCache('qc:list', await dbAll('SELECT * FROM qc_factory_returns ORDER BY id DESC'), 45000));
}));

app.post('/api/qc-returns', requireRoles('ADMIN', 'EDITOR'), wrap(async (req, res) => {
  const b = req.body;
  if (!b.supplier_name || !b.product_name) {
    return res.status(400).json({ error: 'Vui lòng nhập Nhà cung cấp và Tên sản phẩm.' });
  }
  const defQty = num(b.defective_qty);
  const soldQty = num(b.sold_qty);
  const stockQty = num(b.stock_qty);
  const denom = soldQty + stockQty + defQty;
  const calcRate = num(b.defect_rate) || (denom > 0 ? Number(((defQty / denom) * 100).toFixed(1)) : 0);
  const r = await dbRun(`
    INSERT INTO qc_factory_returns (supplier_name, barcode, product_name, defect_category, issue, defective_qty, sold_qty, stock_qty, defect_rate, action, est_out, est_in, ref_xk_no, status)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
  `, [
    b.supplier_name, b.barcode || '', b.product_name, b.defect_category || 'Khác', b.issue || '', defQty,
    soldQty, stockQty, calcRate, b.action || 'Back to factory',
    b.est_out || 'TBU', b.est_in || 'TBU', b.ref_xk_no || '', b.status || 'Open'
  ]);
  await logAudit(req, 'CREATE_QC_RETURN', 'QC_RETURN', r.lastInsertRowid, `Ghi nhận QC lỗi: ${b.supplier_name} — ${b.product_name} (SL: ${defQty}, nhóm: ${b.defect_category || 'Khác'})`);
  res.json({ id: r.lastInsertRowid, defect_rate: calcRate, ok: true });
}));

app.put('/api/qc-returns/:id', requireRoles('ADMIN', 'EDITOR'), wrap(async (req, res) => {
  const b = req.body;
  const existing = await dbGet('SELECT * FROM qc_factory_returns WHERE id = ?', [req.params.id]);
  if (!existing) return res.status(404).json({ error: 'Không tìm thấy dòng QC' });
  await dbRun(
    `UPDATE qc_factory_returns SET status=?, defect_category=?, issue=?, est_out=?, est_in=?, ref_xk_no=?, ref_nk_no=? WHERE id=?`,
    [
      b.status ?? existing.status,
      b.defect_category ?? existing.defect_category ?? 'Khác',
      b.issue ?? existing.issue,
      b.est_out ?? existing.est_out,
      b.est_in ?? existing.est_in,
      b.ref_xk_no ?? existing.ref_xk_no,
      b.ref_nk_no ?? existing.ref_nk_no,
      req.params.id
    ]
  );
  await logAudit(req, 'UPDATE_QC_RETURN', 'QC_RETURN', req.params.id, `Cập nhật QC ${existing.product_name}: ${existing.status} → ${b.status ?? existing.status}`);
  res.json({ ok: true });
}));

app.post('/api/qc-returns/:id/generate-slip', requireRoles('ADMIN', 'EDITOR'), wrap(async (req, res) => {
  const q = await dbGet('SELECT * FROM qc_factory_returns WHERE id = ?', [req.params.id]);
  if (!q) return res.status(404).json({ error: 'Không tìm thấy bản ghi QC trả xưởng' });
  const slipType = req.body?.slip_type === 'NK' ? 'NK' : 'XK';
  const slipNo = await nextSlipNo(slipType);
  const today = getVnIsoDate();
  const expDate = req.body?.expected_date || getVnIsoDate(1);
  const expTime = req.body?.expected_time || '09:00';
  const warning = evaluateToanNhatCutoff(expDate, expTime);
  const purpose = slipType === 'XK' ? `Trả NCC / QC (${q.supplier_name})` : `Nhập lại hàng QC từ xưởng (${q.supplier_name})`;
  const notes = `[QC #${q.id}] ${q.defect_category || ''} — ${q.issue || ''}`.trim();

  const r = await dbRun(`
    INSERT INTO warehouse_slips (slip_no, slip_type, slip_date, expected_date, expected_time, created_by, partner_name, carrier, warehouse_code, purpose, status, cutoff_warning, notes)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
  `, [slipNo, slipType, today, expDate, expTime, req.user.full_name, q.supplier_name, 'Xe xưởng NCC', '9005', purpose, 'Sent', warning, notes]);
  const sid = r.lastInsertRowid;
  await dbRun(
    `INSERT INTO warehouse_slip_items (slip_id, barcode, product_name, unit, qty, note) VALUES (?,?,?,?,?,?)`,
    [sid, q.barcode || '', q.product_name, 'Cái', Math.max(1, num(q.defective_qty)), q.issue || '']
  );

  if (slipType === 'XK') {
    await dbRun(`UPDATE qc_factory_returns SET ref_xk_no=?, status=CASE WHEN status='Open' THEN 'Sent to Factory' ELSE status END WHERE id=?`, [slipNo, q.id]);
  } else {
    await dbRun(`UPDATE qc_factory_returns SET ref_nk_no=?, status=CASE WHEN status IN ('Open','Sent to Factory') THEN 'Returned' ELSE status END WHERE id=?`, [slipNo, q.id]);
  }
  await logAudit(req, 'QC_GENERATE_SLIP', 'QC_RETURN', q.id, `Tạo phiếu ${slipNo} cho lô QC ${q.product_name} (${q.supplier_name}, SL: ${q.defective_qty})`);
  res.json({ ok: true, slip_id: sid, slip_no: slipNo, slip_type: slipType, cutoff_warning: warning });
}));

// ─── 8B. BM-03 (INSPECTION & RETURN) & BM-04 (3PL INCIDENT/CLAIM) ───
app.get('/api/bm03', wrap(async (req, res) => {
  const cached = getServerCache('bm03:list');
  if (cached) return res.json(cached);
  const rows = await dbAll(`
    SELECT id, doc_no, doc_date, ticket_id, ticket_no, invoice_no, handover_no, location,
           tech_name, wh_rep, customer_name, customer_phone, barcode, product_name, qty,
           receive_date, packaging_state, damage_types_json, damage_other, root_cause,
           customer_resolution, replacement_code, appointment_date, refund_amount,
           warehouse_disposition, inv_adj_code, status, created_at,
           CASE WHEN signature_data != '' THEN 1 ELSE 0 END as has_signature,
           CASE WHEN photos_json != '' AND photos_json != '[]' THEN 1 ELSE 0 END as has_photos
    FROM bm03_inspections ORDER BY id DESC LIMIT 100
  `);
  res.json(setServerCache('bm03:list', rows, 45000));
}));

app.get('/api/bm03/:id', wrap(async (req, res) => {
  const row = await dbGet('SELECT * FROM bm03_inspections WHERE id = ?', [req.params.id]);
  if (!row) return res.status(404).json({ error: 'Không tìm thấy biên bản BM-03' });
  res.json(row);
}));

app.post('/api/bm03', requireRoles('ADMIN', 'EDITOR', 'KTV'), wrap(async (req, res) => {
  const b = req.body;
  const docNo = await nextBm03No();
  const r = await dbRun(`
    INSERT INTO bm03_inspections (
      doc_no, doc_date, ticket_id, ticket_no, invoice_no, handover_no, location,
      tech_name, wh_rep, customer_name, customer_phone, barcode, product_name, qty,
      receive_date, packaging_state, damage_types_json, damage_other, root_cause,
      customer_resolution, replacement_code, appointment_date, refund_amount,
      warehouse_disposition, inv_adj_code, photos_json, signature_data, status
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
  `, [
    docNo, b.doc_date || getVnIsoDate(), b.ticket_id || null, b.ticket_no || '', b.invoice_no || '', b.handover_no || '',
    b.location || 'Nhà khách hàng', b.tech_name || req.user.full_name, b.wh_rep || '',
    b.customer_name || '', b.customer_phone || '', b.barcode || '', b.product_name || '', num(b.qty) || 1,
    b.receive_date || '', b.packaging_state || 'Bao bì gốc',
    JSON.stringify(Array.isArray(b.damage_types) ? b.damage_types : []),
    b.damage_other || '', b.root_cause || 'Lỗi NSX/NCC',
    b.customer_resolution || 'Đổi mới 1-1', b.replacement_code || '', b.appointment_date || '', num(b.refund_amount),
    b.warehouse_disposition || 'Nhập DC 9005 claim NCC', b.inv_adj_code || '',
    b.photos_json || '[]', b.signature_data || '', b.status || 'Open'
  ]);
  if (b.ticket_id) {
    await dbRun('UPDATE warranty_tickets SET bm03_no = ? WHERE id = ?', [docNo, b.ticket_id]);
  } else if (b.ticket_no) {
    await dbRun('UPDATE warranty_tickets SET bm03_no = ? WHERE ticket_no = ?', [docNo, b.ticket_no]);
  }
  await logAudit(req, 'CREATE_BM03', 'BM03', docNo, `Lập BM-03 ${docNo} cho ${b.product_name} (${b.customer_name}) — ${b.customer_resolution}`);
  res.json({ id: r.lastInsertRowid, doc_no: docNo, ok: true });
}));

app.put('/api/bm03/:id', requireRoles('ADMIN', 'EDITOR', 'KTV'), wrap(async (req, res) => {
  const b = req.body;
  const ex = await dbGet('SELECT * FROM bm03_inspections WHERE id = ?', [req.params.id]);
  if (!ex) return res.status(404).json({ error: 'Không tìm thấy biên bản BM-03' });
  await dbRun(`
    UPDATE bm03_inspections SET
      doc_date=?, location=?, tech_name=?, wh_rep=?, customer_name=?, customer_phone=?,
      barcode=?, product_name=?, qty=?, receive_date=?, packaging_state=?,
      damage_types_json=?, damage_other=?, root_cause=?, customer_resolution=?,
      replacement_code=?, appointment_date=?, refund_amount=?, warehouse_disposition=?,
      inv_adj_code=?, photos_json=?, signature_data=?, status=?
    WHERE id=?
  `, [
    b.doc_date ?? ex.doc_date, b.location ?? ex.location, b.tech_name ?? ex.tech_name, b.wh_rep ?? ex.wh_rep,
    b.customer_name ?? ex.customer_name, b.customer_phone ?? ex.customer_phone,
    b.barcode ?? ex.barcode, b.product_name ?? ex.product_name, b.qty !== undefined ? num(b.qty) : ex.qty,
    b.receive_date ?? ex.receive_date, b.packaging_state ?? ex.packaging_state,
    Array.isArray(b.damage_types) ? JSON.stringify(b.damage_types) : (b.damage_types_json ?? ex.damage_types_json),
    b.damage_other ?? ex.damage_other, b.root_cause ?? ex.root_cause,
    b.customer_resolution ?? ex.customer_resolution, b.replacement_code ?? ex.replacement_code,
    b.appointment_date ?? ex.appointment_date, b.refund_amount !== undefined ? num(b.refund_amount) : ex.refund_amount,
    b.warehouse_disposition ?? ex.warehouse_disposition, b.inv_adj_code ?? ex.inv_adj_code,
    b.photos_json ?? ex.photos_json, b.signature_data ?? ex.signature_data, b.status ?? ex.status,
    req.params.id
  ]);
  await logAudit(req, 'UPDATE_BM03', 'BM03', ex.doc_no, `Cập nhật BM-03 ${ex.doc_no}: status=${b.status ?? ex.status}, kho=${b.warehouse_disposition ?? ex.warehouse_disposition}`);
  res.json({ ok: true });
}));

app.get('/api/bm04', wrap(async (req, res) => {
  const cached = getServerCache('bm04:list');
  if (cached) return res.json(cached);
  const rows = await dbAll(`
    SELECT id, doc_no, doc_date, location, ticket_id, ticket_no, invoice_no, carrier, awb_no, route,
           vehicle_plate, driver_name, driver_phone, driver_cccd, packaging_checks_json,
           evidence_checks_json, cause_assessment, items_json, goods_disposition,
           claim_amount, claim_deadline_at, claim_status, notes, created_at,
           CASE WHEN driver_signature_data != '' THEN 1 ELSE 0 END as has_signature,
           CASE WHEN photos_json != '' AND photos_json != '[]' THEN 1 ELSE 0 END as has_photos
    FROM bm04_incidents ORDER BY id DESC LIMIT 100
  `);
  res.json(setServerCache('bm04:list', rows, 45000));
}));

app.get('/api/bm04/:id', wrap(async (req, res) => {
  const row = await dbGet('SELECT * FROM bm04_incidents WHERE id = ?', [req.params.id]);
  if (!row) return res.status(404).json({ error: 'Không tìm thấy biên bản BM-04' });
  res.json(row);
}));

app.post('/api/bm04', requireRoles('ADMIN', 'EDITOR', 'KTV'), wrap(async (req, res) => {
  const b = req.body;
  const docNo = await nextBm04No();
  const claimDeadline = getVnDateTime(48); // SOP: phản hồi đền bù trong 48h
  const r = await dbRun(`
    INSERT INTO bm04_incidents (
      doc_no, doc_date, location, ticket_id, ticket_no, invoice_no, carrier, awb_no, route,
      vehicle_plate, driver_name, driver_phone, driver_cccd, packaging_checks_json,
      evidence_checks_json, cause_assessment, items_json, goods_disposition,
      claim_amount, claim_deadline_at, claim_status, photos_json, driver_signature_data, notes
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
  `, [
    docNo, b.doc_date || getVnIsoDate(), b.location || 'Kho DC 9005',
    b.ticket_id || null, b.ticket_no || '', b.invoice_no || '',
    b.carrier || 'Ahamove', b.awb_no || '', b.route || '',
    b.vehicle_plate || '', b.driver_name || '', b.driver_phone || '', b.driver_cccd || '',
    JSON.stringify(Array.isArray(b.packaging_checks) ? b.packaging_checks : []),
    JSON.stringify(Array.isArray(b.evidence_checks) ? b.evidence_checks : []),
    b.cause_assessment || 'Chằng buộc sai quy cách/va đập',
    JSON.stringify(Array.isArray(b.items) ? b.items : []),
    b.goods_disposition || 'Tạm giữ tại DC 9005 cách ly',
    num(b.claim_amount), claimDeadline, b.claim_status || 'Open',
    b.photos_json || '[]', b.driver_signature_data || '', b.notes || ''
  ]);
  if (b.ticket_id) {
    await dbRun('UPDATE warranty_tickets SET bm04_no = ? WHERE id = ?', [docNo, b.ticket_id]);
  } else if (b.ticket_no) {
    await dbRun('UPDATE warranty_tickets SET bm04_no = ? WHERE ticket_no = ?', [docNo, b.ticket_no]);
  }
  await logAudit(req, 'CREATE_BM04', 'BM04', docNo, `Lập BM-04 ${docNo} claim 3PL ${b.carrier || ''} — ĐH ${b.invoice_no || '—'} (${num(b.claim_amount).toLocaleString('vi-VN')}đ)`);
  res.json({ id: r.lastInsertRowid, doc_no: docNo, claim_deadline_at: claimDeadline, ok: true });
}));

app.put('/api/bm04/:id', requireRoles('ADMIN', 'EDITOR', 'KTV'), wrap(async (req, res) => {
  const b = req.body;
  const ex = await dbGet('SELECT * FROM bm04_incidents WHERE id = ?', [req.params.id]);
  if (!ex) return res.status(404).json({ error: 'Không tìm thấy biên bản BM-04' });
  await dbRun(`
    UPDATE bm04_incidents SET
      doc_date=?, location=?, invoice_no=?, carrier=?, awb_no=?, route=?,
      vehicle_plate=?, driver_name=?, driver_phone=?, driver_cccd=?,
      packaging_checks_json=?, evidence_checks_json=?, cause_assessment=?,
      items_json=?, goods_disposition=?, claim_amount=?, claim_status=?,
      photos_json=?, driver_signature_data=?, notes=?
    WHERE id=?
  `, [
    b.doc_date ?? ex.doc_date, b.location ?? ex.location, b.invoice_no ?? ex.invoice_no,
    b.carrier ?? ex.carrier, b.awb_no ?? ex.awb_no, b.route ?? ex.route,
    b.vehicle_plate ?? ex.vehicle_plate, b.driver_name ?? ex.driver_name,
    b.driver_phone ?? ex.driver_phone, b.driver_cccd ?? ex.driver_cccd,
    Array.isArray(b.packaging_checks) ? JSON.stringify(b.packaging_checks) : (b.packaging_checks_json ?? ex.packaging_checks_json),
    Array.isArray(b.evidence_checks) ? JSON.stringify(b.evidence_checks) : (b.evidence_checks_json ?? ex.evidence_checks_json),
    b.cause_assessment ?? ex.cause_assessment,
    Array.isArray(b.items) ? JSON.stringify(b.items) : (b.items_json ?? ex.items_json),
    b.goods_disposition ?? ex.goods_disposition,
    b.claim_amount !== undefined ? num(b.claim_amount) : ex.claim_amount,
    b.claim_status ?? ex.claim_status,
    b.photos_json ?? ex.photos_json,
    b.driver_signature_data ?? ex.driver_signature_data,
    b.notes ?? ex.notes,
    req.params.id
  ]);
  await logAudit(req, 'UPDATE_BM04', 'BM04', ex.doc_no, `Cập nhật BM-04 ${ex.doc_no}: claim=${b.claim_status ?? ex.claim_status}, giá trị=${(b.claim_amount !== undefined ? num(b.claim_amount) : ex.claim_amount).toLocaleString('vi-VN')}đ`);
  res.json({ ok: true });
}));

// ─── 8C. AUDIT TRAIL LOGS (GOVERNANCE / ACC) ──────────────────
app.get('/api/audit-logs', wrap(async (req, res) => {
  const entityType = String(req.query.entity_type || '').trim();
  const q = String(req.query.q || '').trim();
  const limit = Math.min(200, Math.max(10, Number(req.query.limit) || 100));
  let sql = 'SELECT * FROM audit_logs WHERE 1=1';
  const params = [];
  if (entityType) {
    sql += ' AND entity_type = ?';
    params.push(entityType);
  }
  if (q) {
    sql += ' AND (summary LIKE ? OR entity_id LIKE ? OR user_name LIKE ? OR action LIKE ?)';
    params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
  }
  sql += ` ORDER BY id DESC LIMIT ${limit}`;
  res.json(await dbAll(sql, params));
}));

app.get('/api/support-logs', wrap(async (req, res) => {
  const cached = getServerCache('support:list');
  if (cached) return res.json(cached);
  res.json(setServerCache('support:list', await dbAll('SELECT * FROM support_logs ORDER BY log_date DESC, id DESC'), 45000));
}));

app.post('/api/support-logs', requireRoles('ADMIN', 'EDITOR', 'KTV'), wrap(async (req, res) => {
  const b = req.body;
  const r = await dbRun(`INSERT INTO support_logs (log_date, staff_name, category, location, hours, notes) VALUES (?,?,?,?,?,?)`,
    [b.log_date || getVnIsoDate(), b.staff_name || req.user.full_name, b.category, b.location || '', num(b.hours), b.notes || '']);
  res.json({ id: r.lastInsertRowid, ok: true });
}));

// ─── 9. 3PL DELIVERY TRACKING FROM POS TRANSACTION_DETAIL ─────
function parseSalesDayToIso(rawDay) {
  const s = String(rawDay || '').trim();
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  return '';
}

async function buildDeliveryReport(monthFilter) {
  const monthsRows = await dbAll(`SELECT DISTINCT sales_month FROM delivery_tracking WHERE sales_month != '' ORDER BY sales_month DESC`);
  const available_months = monthsRows.map(r => r.sales_month);

  const effectiveMonth =
    !monthFilter || monthFilter === 'LATEST'
      ? (available_months[0] || getVnYearMonth())
      : monthFilter;

  const RANGE_COUNT = { '3M': 3, '6M': 6, '1Y': 12 };
  const rangeCount = RANGE_COUNT[effectiveMonth] || 0;
  const selected_months = rangeCount > 0
    ? available_months.slice(0, rangeCount)
    : effectiveMonth === 'ALL'
      ? [...available_months]
      : effectiveMonth ? [effectiveMonth] : [];

  let rawRows;
  if (rangeCount > 0) {
    if (selected_months.length > 0) {
      const ph = selected_months.map(() => '?').join(',');
      rawRows = await dbAll(
        `SELECT * FROM delivery_tracking WHERE sales_month IN (${ph}) ORDER BY sales_month DESC, sales_day DESC, slip_no DESC`,
        selected_months
      );
    } else {
      rawRows = [];
    }
  } else if (effectiveMonth && effectiveMonth !== 'ALL') {
    rawRows = await dbAll(`SELECT * FROM delivery_tracking WHERE sales_month = ? ORDER BY sales_day DESC, slip_no DESC`, [effectiveMonth]);
  } else {
    rawRows = await dbAll(`SELECT * FROM delivery_tracking ORDER BY sales_month DESC, sales_day DESC, slip_no DESC`);
  }

  // Also pull any cross-month child slips merged into a master slip in this view
  const rawSlipSet = new Set(rawRows.map(r => r.slip_no));
  const masterCandidates = rawRows.filter(r => !r.merged_into).map(r => r.slip_no);
  const crossChildren = masterCandidates.length
    ? await batchQueryByIds(`SELECT * FROM delivery_tracking WHERE merged_into IN`, masterCandidates)
    : [];

  // Group child slips by their master slip_no
  const childrenByMaster = new Map();
  const seenChild = new Set();
  for (const r of [...rawRows, ...crossChildren]) {
    const m = String(r.merged_into || '').trim();
    if (!m || seenChild.has(r.slip_no)) continue;
    seenChild.add(r.slip_no);
    const arr = childrenByMaster.get(m) || [];
    arr.push(r);
    childrenByMaster.set(m, arr);
  }

  // Build consolidated rows: hide child rows whose master is present (or exists in DB), roll up their amounts into Master!
  const consolidatedRows = [];
  for (const r of rawRows) {
    const m = String(r.merged_into || '').trim();
    if (m && (rawSlipSet.has(m) || effectiveMonth === 'ALL')) continue;
    const kids = childrenByMaster.get(r.slip_no) || [];
    const sumDel = num(r.delivery_cust_pay) + kids.reduce((a, k) => a + num(k.delivery_cust_pay), 0);
    const sumInst = num(r.install_cust_pay) + kids.reduce((a, k) => a + num(k.install_cust_pay), 0);
    const sumFee = num(r.fee_3pl) + kids.reduce((a, k) => a + num(k.fee_3pl), 0);
    const sumSales = num(r.net_sales_excl_tax) + kids.reduce((a, k) => a + num(k.net_sales_excl_tax), 0);
    const combinedItems = [r.items_summary, ...kids.map(k => k.items_summary)].filter(Boolean).join(' + ');
    consolidatedRows.push({
      ...r,
      own_fee_3pl: num(r.fee_3pl),
      own_delivery_cust_pay: num(r.delivery_cust_pay),
      own_install_cust_pay: num(r.install_cust_pay),
      own_net_sales_excl_tax: num(r.net_sales_excl_tax),
      delivery_cust_pay: sumDel,
      install_cust_pay: sumInst,
      fee_3pl: sumFee,
      net_sales_excl_tax: sumSales,
      items_summary: combinedItems,
      merged_slips: kids.map(k => ({
        slip_no: k.slip_no,
        sales_day: k.sales_day,
        delivery_cust_pay: num(k.delivery_cust_pay),
        install_cust_pay: num(k.install_cust_pay),
        fee_3pl: num(k.fee_3pl),
        net_sales_excl_tax: num(k.net_sales_excl_tax),
        items_summary: k.items_summary || '',
        note: k.note || '',
      })),
    });
  }

  const pivotMap = new Map();
  let gCount = 0, gFee = 0, gDel = 0, gInst = 0, gSales = 0;

  for (const r of consolidatedRows) {
    const key = (r.carrier_3pl || '').trim() || 'Chưa phân bổ 3PL';
    const p = pivotMap.get(key) || {
      carrier_3pl: key,
      slip_count: 0,
      sum_fee: 0,
      sum_delivery_cust: 0,
      sum_install_cust: 0,
      sum_net_sales: 0,
    };
    p.slip_count += 1;
    p.sum_fee += num(r.fee_3pl);
    p.sum_delivery_cust += num(r.delivery_cust_pay);
    p.sum_install_cust += num(r.install_cust_pay);
    p.sum_net_sales += num(r.net_sales_excl_tax);
    pivotMap.set(key, p);

    gCount += 1;
    gFee += num(r.fee_3pl);
    gDel += num(r.delivery_cust_pay);
    gInst += num(r.install_cust_pay);
    gSales += num(r.net_sales_excl_tax);
  }

  const pivot = Array.from(pivotMap.values())
    .sort((a, b) => b.sum_fee - a.sum_fee || b.slip_count - a.slip_count)
    .map(p => ({
      ...p,
      fee_to_sales_pct: p.sum_net_sales > 0 ? Number(((p.sum_fee / p.sum_net_sales) * 100).toFixed(2)) : 0,
      net_ship_gap: p.sum_delivery_cust - p.sum_fee,
    }));

  const grand_total = {
    slip_count: gCount,
    sum_fee: gFee,
    sum_delivery_cust: gDel,
    sum_install_cust: gInst,
    sum_net_sales: gSales,
    fee_to_sales_pct: gSales > 0 ? Number(((gFee / gSales) * 100).toFixed(2)) : 0,
    net_ship_gap: gDel - gFee,
  };

  // Annotate linked dispatch orders (TASK-08 2-way integration + customer name & tracking_no)
  const slipNos = consolidatedRows.map(r => r.slip_no).filter(Boolean);
  const linkedOrders = await batchQueryByIds(
    `SELECT id, invoice_no, customer_name, customer_phone, tracking_no, status, require_install, merged_invoices FROM orders WHERE invoice_no IN`,
    slipNos
  );
  const orderBySlip = new Map();
  for (const lo of linkedOrders) {
    if (!orderBySlip.has(lo.invoice_no) || lo.status !== 'Cancelled') orderBySlip.set(lo.invoice_no, lo);
  }
  const enrichedRows = consolidatedRows.map(r => {
    const lo = orderBySlip.get(r.slip_no);
    return {
      ...r,
      linked_order_id: lo?.id || null,
      linked_order_status: lo?.status || '',
      linked_require_install: lo?.require_install || 0,
      linked_customer_name: lo?.customer_name || '',
      linked_tracking_no: lo?.tracking_no || '',
    };
  });

  // Auto-detect merge suggestions (e.g., fee-only slip referencing another slip in Note, or same tracking_no & customer!)
  const visibleMap = new Map(enrichedRows.map(r => [r.slip_no, r]));
  const merge_suggestions = [];
  const suggestedPairs = new Set();

  for (const r of enrichedRows) {
    const mRef = String(r.note || '').match(/(3001\d{9})/);
    if (mRef && mRef[1] !== r.slip_no && visibleMap.has(mRef[1])) {
      const target = visibleMap.get(mRef[1]);
      const pairKey = `${target.slip_no}<-${r.slip_no}`;
      if (!suggestedPairs.has(pairKey)) {
        suggestedPairs.add(pairKey);
        merge_suggestions.push({
          master_slip_no: target.slip_no,
          child_slip_no: r.slip_no,
          reason: `Ghi chú bill ${r.slip_no} ghi nhận thu phí cho ĐH ${target.slip_no}${target.linked_customer_name ? ` (${target.linked_customer_name})` : ''}`,
        });
      }
    }
  }

  const byTracking = new Map();
  for (const r of enrichedRows) {
    const trk = String(r.linked_tracking_no || '').trim();
    if (!trk || trk.length < 5) continue;
    const arr = byTracking.get(trk) || [];
    arr.push(r);
    byTracking.set(trk, arr);
  }
  for (const [trk, arr] of byTracking) {
    if (arr.length < 2) continue;
    // Sort: slip with fee_3pl > 0 first as Master
    const sorted = [...arr].sort((a, b) => num(b.fee_3pl) - num(a.fee_3pl) || num(b.net_sales_excl_tax) - num(a.net_sales_excl_tax));
    const master = sorted[0];
    for (let i = 1; i < sorted.length; i++) {
      const ch = sorted[i];
      const pairKey = `${master.slip_no}<-${ch.slip_no}`;
      if (!suggestedPairs.has(pairKey)) {
        suggestedPairs.add(pairKey);
        merge_suggestions.push({
          master_slip_no: master.slip_no,
          child_slip_no: ch.slip_no,
          reason: `Chung mã vận đơn ${trk}${master.linked_customer_name ? ` — ${master.linked_customer_name}` : ''}`,
        });
      }
    }
  }

  return {
    month: effectiveMonth,
    available_months,
    selected_months: [...selected_months].sort(),
    pivot,
    grand_total,
    rows: enrichedRows,
    merge_suggestions,
  };
}

app.get('/api/delivery-tracking', wrap(async (req, res) => {
  const month = String(req.query.month || 'LATEST').trim();
  const cacheKey = `delivery:${month}`;
  const cached = getServerCache(cacheKey);
  if (cached) return res.json(cached);
  const report = await buildDeliveryReport(month);
  setServerCache(cacheKey, report, 45000);
  if (month === 'LATEST' && report?.month) {
    setServerCache(`delivery:${report.month}`, report, 45000);
  }
  res.json(report);
}));

app.get('/api/delivery-tracking/lookup-pos', wrap(async (req, res) => {
  const q = String(req.query.q || '').trim();
  if (!q) return res.json([]);
  const rows = await dbAll(
    `SELECT * FROM pos_slips WHERE slip_no LIKE ? OR items_summary LIKE ? ORDER BY sales_day DESC LIMIT 20`,
    [`%${q}%`, `%${q}%`]
  );
  res.json(rows);
}));

app.post('/api/delivery-tracking/merge', requireRoles('ADMIN', 'EDITOR'), wrap(async (req, res) => {
  const masterSlip = String(req.body?.master_slip_no || '').trim();
  const childSlips = Array.from(new Set((req.body?.child_slip_nos || []).map(s => String(s || '').trim()).filter(s => s && s !== masterSlip)));
  const alsoMergeOrders = req.body?.also_merge_orders !== false;
  if (!masterSlip || childSlips.length === 0) {
    return res.status(400).json({ error: 'Vui lòng chọn 1 No Slip. chính và ít nhất 1 No Slip. phụ cần gộp!' });
  }
  const masterDt = await dbGet('SELECT * FROM delivery_tracking WHERE slip_no = ?', [masterSlip]);
  if (!masterDt) return res.status(404).json({ error: `Không tìm thấy hóa đơn ${masterSlip} trong Báo cáo 3PL` });
  if (masterDt.merged_into) {
    return res.status(400).json({ error: `Hóa đơn ${masterSlip} đang được gộp vào ${masterDt.merged_into} — vui lòng chọn đơn gốc!` });
  }

  for (const cs of childSlips) {
    // Re-parent any grandchildren if cs was previously a master
    await dbRun(`UPDATE delivery_tracking SET merged_into = ?, updated_at = datetime('now', '+7 hours') WHERE merged_into = ?`, [masterSlip, cs]);
    await dbRun(`UPDATE delivery_tracking SET merged_into = ?, updated_at = datetime('now', '+7 hours') WHERE slip_no = ?`, [masterSlip, cs]);
  }

  // Optionally consolidate matching dispatch orders as well
  let ordersMerged = 0;
  if (alsoMergeOrders) {
    const masterOrd = await dbGet(`SELECT id FROM orders WHERE invoice_no = ? AND status NOT IN ('Cancelled','Merged') ORDER BY id DESC LIMIT 1`, [masterSlip]);
    if (masterOrd) {
      const childOrds = await batchQueryByIds(`SELECT id, invoice_no FROM orders WHERE status NOT IN ('Cancelled','Merged') AND invoice_no IN`, childSlips);
      const validChildIds = childOrds.map(o => o.id).filter(id => id !== masterOrd.id);
      if (validChildIds.length > 0) {
        try {
          await mergeOrdersInDb(req, masterOrd.id, validChildIds, false);
          ordersMerged = validChildIds.length;
        } catch (err) {
          console.warn('[Merge 3PL -> Orders sync warning]:', err.message);
        }
      } else {
        // Even if child slip was fee-only (no order row in orders), add its customer_paid_fee into master order & annotate merged_invoices!
        const childDtRows = await batchQueryByIds(`SELECT slip_no, delivery_cust_pay, install_cust_pay FROM delivery_tracking WHERE slip_no IN`, childSlips);
        const extraCustFee = childDtRows.reduce((a, r) => a + num(r.delivery_cust_pay) + num(r.install_cust_pay), 0);
        const curMasterOrd = await dbGet('SELECT customer_paid_fee, merged_invoices FROM orders WHERE id = ?', [masterOrd.id]);
        const invSet = new Set([...String(curMasterOrd?.merged_invoices || '').split(',').map(s => s.trim()).filter(Boolean), ...childSlips]);
        await dbRun(
          `UPDATE orders SET merged_invoices = ?, customer_paid_fee = ? WHERE id = ?`,
          [Array.from(invSet).join(', '), num(curMasterOrd?.customer_paid_fee) + extraCustFee, masterOrd.id]
        );
      }
    }
  }

  await logAudit(req, 'MERGE_3PL_SLIPS', '3PL', masterSlip, `Gộp ${childSlips.length} bill (${childSlips.join(', ')}) vào No Slip. chính ${masterSlip}`);
  res.json({ ok: true, master_slip_no: masterSlip, merged_count: childSlips.length, orders_merged: ordersMerged });
}));

app.post('/api/delivery-tracking/unmerge', requireRoles('ADMIN', 'EDITOR'), wrap(async (req, res) => {
  const childSlip = String(req.body?.child_slip_no || '').trim();
  const masterSlip = String(req.body?.master_slip_no || '').trim();
  if (!childSlip && !masterSlip) return res.status(400).json({ error: 'Thiếu mã hóa đơn cần tách!' });

  let unmergedSlips = [];
  if (childSlip) {
    const ch = await dbGet('SELECT slip_no, merged_into, delivery_cust_pay, install_cust_pay FROM delivery_tracking WHERE slip_no = ?', [childSlip]);
    if (ch && ch.merged_into) {
      await dbRun(`UPDATE delivery_tracking SET merged_into = '', updated_at = datetime('now', '+7 hours') WHERE slip_no = ?`, [childSlip]);
      unmergedSlips = [childSlip];
      // Also unmerge linked order if it was merged into master order
      const masterOrd = await dbGet(`SELECT id, merged_invoices, customer_paid_fee FROM orders WHERE invoice_no = ? AND status != 'Cancelled' ORDER BY id DESC LIMIT 1`, [ch.merged_into]);
      if (masterOrd) {
        const chOrd = await dbGet(`SELECT id FROM orders WHERE invoice_no = ? AND merged_into_order_id = ?`, [childSlip, masterOrd.id]);
        if (chOrd) {
          await dbRun('UPDATE order_items SET order_id = ? WHERE order_id = ? AND orig_order_id = ?', [chOrd.id, masterOrd.id, chOrd.id]);
          await dbRun(`UPDATE orders SET merged_into_order_id = NULL, status = 'New' WHERE id = ?`, [chOrd.id]);
        }
        const nextInvs = String(masterOrd.merged_invoices || '').split(',').map(s => s.trim()).filter(s => s && s !== childSlip);
        const subFee = num(ch.delivery_cust_pay) + num(ch.install_cust_pay);
        await dbRun(`UPDATE orders SET merged_invoices = ?, customer_paid_fee = ? WHERE id = ?`, [nextInvs.join(', '), Math.max(0, num(masterOrd.customer_paid_fee) - subFee), masterOrd.id]);
      }
    }
  } else if (masterSlip) {
    const kids = await dbAll('SELECT slip_no FROM delivery_tracking WHERE merged_into = ?', [masterSlip]);
    unmergedSlips = kids.map(k => k.slip_no);
    await dbRun(`UPDATE delivery_tracking SET merged_into = '', updated_at = datetime('now', '+7 hours') WHERE merged_into = ?`, [masterSlip]);
  }

  await logAudit(req, 'UNMERGE_3PL_SLIPS', '3PL', masterSlip || childSlip, `Tách bill ${unmergedSlips.join(', ')} khỏi đơn gộp`);
  res.json({ ok: true, unmerged: unmergedSlips });
}));

app.get('/api/delivery-tracking/:slipNo/detail', wrap(async (req, res) => {
  const slipNo = String(req.params.slipNo || '').trim();
  if (!slipNo) return res.status(400).json({ error: 'Thiếu mã hóa đơn (Slip No.)' });

  const [tracking, pos, order, handovers, warehouseSlips, warrantyTickets, mergedSlips] = await Promise.all([
    dbGet(`SELECT * FROM delivery_tracking WHERE slip_no = ?`, [slipNo]),
    dbGet(`SELECT * FROM pos_slips WHERE slip_no = ?`, [slipNo]),
    dbGet(`SELECT * FROM orders WHERE invoice_no = ? ORDER BY CASE WHEN status = 'Cancelled' THEN 1 ELSE 0 END, id DESC LIMIT 1`, [slipNo]),
    dbAll(`SELECT id, doc_no, doc_type, handover_date, warehouse_code, customer_name, carrier, install_mode, ktv1_name, ktv1_code, ktv2_name, ktv2_code, ktvs_json, csat_rating, csat_comment, status FROM handovers WHERE invoice_no = ? ORDER BY id DESC`, [slipNo]),
    dbAll(`SELECT id, slip_no, slip_type, slip_date, expected_date, warehouse_code, carrier, purpose, status, notes FROM warehouse_slips WHERE ref_invoice = ? ORDER BY id DESC`, [slipNo]),
    dbAll(`SELECT id, ticket_no, created_at, product_name, service_level, issue_desc, status FROM warranty_tickets WHERE invoice_no = ? ORDER BY id DESC`, [slipNo]),
    dbAll(`SELECT * FROM delivery_tracking WHERE merged_into = ? ORDER BY sales_day ASC, slip_no ASC`, [slipNo]),
  ]);

  let orderItems = [];
  if (order) {
    orderItems = await dbAll(`SELECT * FROM order_items WHERE order_id = ? ORDER BY id ASC`, [order.id]);
  }

  if (!tracking && !pos && !order) {
    return res.status(404).json({ error: `Không tìm thấy thông tin cho hóa đơn ${slipNo}` });
  }

  // Roll up merged slips into summary totals for the detail popup too
  const aggTracking = tracking
    ? {
        ...tracking,
        own_delivery_cust_pay: num(tracking.delivery_cust_pay),
        own_install_cust_pay: num(tracking.install_cust_pay),
        own_fee_3pl: num(tracking.fee_3pl),
        own_net_sales_excl_tax: num(tracking.net_sales_excl_tax),
        delivery_cust_pay: num(tracking.delivery_cust_pay) + mergedSlips.reduce((a, k) => a + num(k.delivery_cust_pay), 0),
        install_cust_pay: num(tracking.install_cust_pay) + mergedSlips.reduce((a, k) => a + num(k.install_cust_pay), 0),
        fee_3pl: num(tracking.fee_3pl) + mergedSlips.reduce((a, k) => a + num(k.fee_3pl), 0),
        net_sales_excl_tax: num(tracking.net_sales_excl_tax) + mergedSlips.reduce((a, k) => a + num(k.net_sales_excl_tax), 0),
      }
    : null;

  res.json({
    slip_no: slipNo,
    tracking: aggTracking,
    pos: pos || null,
    order: order || null,
    order_items: orderItems,
    handovers,
    warehouse_slips: warehouseSlips,
    warranty_tickets: warrantyTickets,
    merged_slips: mergedSlips,
  });
}));

app.post('/api/delivery-tracking/:slipNo/push-to-order', requireRoles('ADMIN', 'EDITOR'), wrap(async (req, res) => {
  const slipNo = String(req.params.slipNo || '').trim();
  const existingOrder = await dbGet(`SELECT id, status, require_install FROM orders WHERE invoice_no = ? ORDER BY CASE WHEN status IN ('Cancelled','Merged') THEN 1 ELSE 0 END, id DESC LIMIT 1`, [slipNo]);
  if (existingOrder) {
    const existingHandover = await dbGet(
      `SELECT id, doc_type FROM handovers WHERE order_id = ? OR invoice_no = ? ORDER BY id DESC LIMIT 1`,
      [existingOrder.id, slipNo]
    );
    return res.json({
      ok: true,
      existed: true,
      order_id: existingOrder.id,
      status: existingOrder.status,
      require_install: existingOrder.require_install || 0,
      existing_handover_id: existingHandover?.id || null,
    });
  }
  const dt = await dbGet(`SELECT * FROM delivery_tracking WHERE slip_no = ?`, [slipNo]);
  const pos = await dbGet(`SELECT * FROM pos_slips WHERE slip_no = ?`, [slipNo]);
  const src = dt || pos;
  if (!src) return res.status(404).json({ error: `Không tìm thấy hóa đơn POS ${slipNo}` });

  const custPayTotal = num(src.delivery_cust_pay) + num(src.install_cust_pay);
  const reqInstall = num(src.install_cust_pay) > 0 ? 1 : 0;
  const isFree = num(src.delivery_cust_pay) === 0 ? 1 : 0;
  const r = await dbRun(`
    INSERT INTO orders (
      invoice_no, order_date, delivery_date, customer_name, customer_phone, address, region,
      distance_km, carrier, tracking_no, source_warehouse, shipping_fee_3pl, customer_paid_fee,
      is_promo_free_ship, require_install, is_stairs, ktvs_json, status, install_status, notes
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
  `, [
    slipNo,
    src.sales_day || getVnIsoDate(),
    '',
    req.body?.customer_name || `Khách POS ${slipNo}`,
    req.body?.customer_phone || '',
    req.body?.address || '',
    dt?.area || 'HCM',
    0,
    dt?.carrier_3pl || 'Ahamove',
    '',
    '9005',
    num(dt?.fee_3pl),
    custPayTotal,
    isFree,
    reqInstall,
    0,
    '[]',
    'New',
    reqInstall ? 'Chờ lắp đặt' : '',
    [dt?.note, src.items_summary ? `POS: ${src.items_summary}` : ''].filter(Boolean).join(' | '),
  ]);
  const oid = r.lastInsertRowid;

  // Parse items_summary e.g. "Bàn Noma (x1), Ghế Cheri (x2)" and match against Master Data when possible
  const rawSummary = String(src.items_summary || '').replace(/\s*\(\+\d+\)$/, '').trim();
  const parsedEntries = rawSummary
    ? rawSummary.split(/,\s*/).map(chunk => {
        const m = chunk.match(/^(.+?)\s*\(x([\d.]+)\)$/i);
        return { name: (m ? m[1] : chunk).trim(), qty: m ? num(m[2]) || 1 : 1 };
      }).filter(x => x.name)
    : [];

  for (const it of parsedEntries) {
    const prod = await dbGet(`SELECT * FROM products WHERE LOWER(name_vn) = LOWER(?) OR name_vn LIKE ? LIMIT 1`, [it.name, `%${it.name}%`]);
    await dbRun(`
      INSERT INTO order_items (order_id, barcode, product_name, unit, qty, net_weight_g, warranty_months, warranty_policy, p_handling_unit, p_installation_unit)
      VALUES (?,?,?,?,?,?,?,?,?,?)
    `, [
      oid, prod?.barcode || '', prod?.name_vn || it.name, prod?.unit || 'Cái', it.qty,
      prod?.net_weight_g || 0, prod?.warranty_months || 0, prod?.warranty_policy || 'Không bảo hành',
      prod ? prod.p_handling : 15000, prod ? prod.p_installation : 0,
    ]);
  }

  res.json({
    ok: true,
    existed: false,
    order_id: oid,
    require_install: reqInstall,
    existing_handover_id: null,
    items_created: parsedEntries.length,
  });
}));

async function parseTransactionDetailCsvStream(filePath) {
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
      if (iSlip < 0 || iExcl < 0 || iIncl < 0) {
        rl.close();
        throw new Error('File không đúng chuẩn transaction_detail ERP Kohnan (thiếu Slip No. / Amount)');
      }
      continue;
    }
    if (!rawLine || !rawLine.trim()) continue;
    const cols = fastCsvLine(rawLine);
    const slipNo = (cols[iSlip] || '').trim();
    const div = (cols[iDiv] || '').trim();
    if (!slipNo || div === 'Delete') continue;

    const isoDay = parseSalesDayToIso(cols[iDay]);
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
        slip_no: slipNo,
        sales_month: month,
        sales_day: isoDay,
        store_code: store,
        delivery_cust_pay: 0,
        install_cust_pay: 0,
        net_sales_excl_tax: 0,
        gross_sales_incl_tax: 0,
        has_furniture: 0,
        items: [],
      };
      slipMap.set(slipNo, cur);
    }

    cur.net_sales_excl_tax += amtExcl;
    cur.gross_sales_incl_tax += amtIncl;
    if (l1 === 'FURNITURE/STORAGE') cur.has_furniture = 1;

    if (l1 === 'SERVICES') {
      if (/phí vận chuyển|vận chuyển|giao hàng/i.test(name)) {
        cur.delivery_cust_pay += amtIncl;
      } else if (/phí lắp đặt|lắp đặt/i.test(name)) {
        cur.install_cust_pay += amtIncl;
      }
    } else if (name && qty !== 0) {
      cur.items.push(`${name} (x${qty})`);
    }
  }

  if (lineNo < 2) throw new Error('File transaction_detail CSV trống');
  return Array.from(slipMap.values()).map(s => ({
    ...s,
    items_summary: s.items.slice(0, 4).join(', ') + (s.items.length > 4 ? ` (+${s.items.length - 4})` : ''),
  }));
}

app.post('/api/delivery-tracking/upload-pos', requireRoles('ADMIN', 'EDITOR'), uploadDisk.single('file'), wrap(async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Chưa chọn file transaction_detail CSV' });
  const filePath = req.file.path;
  try {
    const slips = await parseTransactionDetailCsvStream(filePath);
    const monthsFound = new Set();
    const posSql = `INSERT OR REPLACE INTO pos_slips (slip_no,sales_month,sales_day,store_code,delivery_cust_pay,install_cust_pay,net_sales_excl_tax,gross_sales_incl_tax,has_furniture,items_summary) VALUES (?,?,?,?,?,?,?,?,?,?)`;

    for (let i = 0; i < slips.length; i += 100) {
      const chunk = slips.slice(i, i + 100).map(s => {
        if (s.sales_month) monthsFound.add(s.sales_month);
        return {
          sql: posSql,
          args: [s.slip_no, s.sales_month, s.sales_day, s.store_code, s.delivery_cust_pay, s.install_cust_pay, s.net_sales_excl_tax, s.gross_sales_incl_tax, s.has_furniture, s.items_summary],
        };
      });
      await dbBatch(chunk);
    }

    // Upsert slips that have delivery or installation customer payment into delivery_tracking (preserving manual 3PL/Fee/Area/Note!)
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
      const chunk = deliverySlips.slice(i, i + 100).map(s => ({
        sql: trackSql,
        args: [s.slip_no, s.sales_month, s.sales_day, s.store_code, s.delivery_cust_pay, s.install_cust_pay, s.net_sales_excl_tax, s.items_summary],
      }));
      await dbBatch(chunk);
    }

    const sortedMonths = Array.from(monthsFound).sort();
    await logAudit(req, 'UPLOAD_POS_CSV', '3PL', sortedMonths.join(',') || 'POS', `Nạp POS CSV: ${slips.length} hóa đơn (${deliverySlips.length} đơn có giao/lắp)`);
    res.json({
      ok: true,
      months: sortedMonths,
      total_pos_slips: slips.length,
      auto_tracked_delivery_slips: deliverySlips.length,
    });
  } finally {
    fs.promises.unlink(filePath).catch(() => {});
  }
}));

app.post('/api/delivery-tracking', requireRoles('ADMIN', 'EDITOR'), wrap(async (req, res) => {
  const b = req.body;
  const slipNo = String(b.slip_no || '').trim();
  if (!slipNo) return res.status(400).json({ error: 'Vui lòng nhập Số hóa đơn (No Slip.)' });

  const pos = await dbGet(`SELECT * FROM pos_slips WHERE slip_no = ?`, [slipNo]);
  const salesMonth = b.sales_month || pos?.sales_month || getVnYearMonth();
  const salesDay = b.sales_day || pos?.sales_day || getVnIsoDate();

  await dbRun(`
    INSERT INTO delivery_tracking (slip_no,sales_month,sales_day,store_code,delivery_cust_pay,install_cust_pay,fee_3pl,net_sales_excl_tax,carrier_3pl,area,note,items_summary)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(slip_no) DO UPDATE SET
      carrier_3pl=excluded.carrier_3pl,
      fee_3pl=excluded.fee_3pl,
      area=excluded.area,
      note=excluded.note,
      updated_at=datetime('now', '+7 hours')
  `, [
    slipNo,
    salesMonth,
    salesDay,
    b.store_code || pos?.store_code || '3001',
    b.delivery_cust_pay !== undefined ? num(b.delivery_cust_pay) : (pos?.delivery_cust_pay || 0),
    b.install_cust_pay !== undefined ? num(b.install_cust_pay) : (pos?.install_cust_pay || 0),
    num(b.fee_3pl),
    b.net_sales_excl_tax !== undefined ? num(b.net_sales_excl_tax) : (pos?.net_sales_excl_tax || 0),
    b.carrier_3pl || '',
    b.area || 'HCM',
    b.note || '',
    pos?.items_summary || b.items_summary || '',
  ]);
  res.json({ ok: true, matched_pos: Boolean(pos) });
}));

app.put('/api/delivery-tracking/:slipNo', requireRoles('ADMIN', 'EDITOR'), wrap(async (req, res) => {
  const slipNo = req.params.slipNo;
  const b = req.body;
  const before = await dbGet('SELECT carrier_3pl, fee_3pl, area, note FROM delivery_tracking WHERE slip_no = ?', [slipNo]);
  await dbRun(`
    UPDATE delivery_tracking SET
      carrier_3pl=?, fee_3pl=?, area=?, note=?,
      delivery_cust_pay=COALESCE(?, delivery_cust_pay),
      install_cust_pay=COALESCE(?, install_cust_pay),
      net_sales_excl_tax=COALESCE(?, net_sales_excl_tax),
      updated_at=datetime('now', '+7 hours')
    WHERE slip_no=?
  `, [
    b.carrier_3pl ?? '',
    num(b.fee_3pl),
    b.area ?? 'HCM',
    b.note ?? '',
    b.delivery_cust_pay !== undefined ? num(b.delivery_cust_pay) : null,
    b.install_cust_pay !== undefined ? num(b.install_cust_pay) : null,
    b.net_sales_excl_tax !== undefined ? num(b.net_sales_excl_tax) : null,
    slipNo,
  ]);
  // Prevent double-counting fee_3pl when editing a Master slip that has merged child slips
  if (b.fee_3pl !== undefined) {
    await dbRun(`UPDATE delivery_tracking SET fee_3pl = 0 WHERE merged_into = ?`, [slipNo]);
  }
  // Prevent double-counting fee_3pl when editing a Master slip that has merged child slips
  if (b.fee_3pl !== undefined) {
    await dbRun(`UPDATE delivery_tracking SET fee_3pl = 0 WHERE merged_into = ?`, [slipNo]);
  }
  // 2-way sync carrier, 3PL fee (including explicit 0), & customer fee back to orders if linked
  const syncFee = b.fee_3pl !== undefined ? 1 : 0;
  let syncCust = 0;
  let consolidatedCustFee = 0;
  if (b.delivery_cust_pay !== undefined || b.install_cust_pay !== undefined) {
    const aggCust = await dbGet(
      `SELECT COALESCE(SUM(delivery_cust_pay + install_cust_pay), 0) as total_cust
       FROM delivery_tracking WHERE slip_no = ? OR merged_into = ?`,
      [slipNo, slipNo]
    );
    syncCust = 1;
    consolidatedCustFee = num(aggCust?.total_cust);
  }
  await dbRun(`
    UPDATE orders
    SET carrier = CASE WHEN ? != '' THEN ? ELSE carrier END,
        shipping_fee_3pl = CASE WHEN ? = 1 THEN ? ELSE shipping_fee_3pl END,
        customer_paid_fee = CASE WHEN ? = 1 THEN ? ELSE customer_paid_fee END,
        region = CASE WHEN ? != '' THEN ? ELSE region END
    WHERE invoice_no = ?
  `, [b.carrier_3pl ?? '', b.carrier_3pl ?? '', syncFee, num(b.fee_3pl), syncCust, consolidatedCustFee, b.area ?? '', b.area ?? '', slipNo]);
  await logAudit(req, 'UPDATE_3PL_FEE', 'DELIVERY_3PL', slipNo, `Sửa 3PL ${slipNo}: ${b.carrier_3pl || '—'} (${num(b.fee_3pl).toLocaleString('vi-VN')}đ)`, before, {
    carrier_3pl: b.carrier_3pl ?? '', fee_3pl: num(b.fee_3pl), area: b.area ?? 'HCM'
  });
  res.json({ ok: true });
}));

app.delete('/api/delivery-tracking/:slipNo', requireRoles('ADMIN', 'EDITOR'), wrap(async (req, res) => {
  const before = await dbGet('SELECT slip_no, carrier_3pl, fee_3pl, net_sales_excl_tax FROM delivery_tracking WHERE slip_no = ?', [req.params.slipNo]);
  await dbRun(`DELETE FROM delivery_tracking WHERE slip_no = ?`, [req.params.slipNo]);
  await logAudit(req, 'DELETE_3PL_ROW', 'DELIVERY_3PL', req.params.slipNo, `Xóa hóa đơn ${req.params.slipNo} khỏi báo cáo 3PL`, before, null);
  res.json({ ok: true });
}));

app.get('/api/delivery-tracking/export', requireRoles('ADMIN', 'EDITOR'), wrap(async (req, res) => {
  const month = String(req.query.month || 'LATEST').trim();
  const report = await buildDeliveryReport(month);
  const wb = XLSX.utils.book_new();
  const wsPivot = XLSX.utils.json_to_sheet([
    ...report.pivot.map(p => ({
      '3PL': p.carrier_3pl,
      'COUNTA of No Slip.': p.slip_count,
      'SUM of Fee': p.sum_fee,
      'SUM of Delivery Customer Payment': p.sum_delivery_cust,
      'SUM of Installation Customer Payment': p.sum_install_cust,
      'SUM of Net Sales (Tax excl.)': p.sum_net_sales,
      'Fee / Net Sales (%)': p.fee_to_sales_pct,
    })),
    {
      '3PL': 'Grand Total',
      'COUNTA of No Slip.': report.grand_total.slip_count,
      'SUM of Fee': report.grand_total.sum_fee,
      'SUM of Delivery Customer Payment': report.grand_total.sum_delivery_cust,
      'SUM of Installation Customer Payment': report.grand_total.sum_install_cust,
      'SUM of Net Sales (Tax excl.)': report.grand_total.sum_net_sales,
      'Fee / Net Sales (%)': report.grand_total.fee_to_sales_pct,
    },
  ]);
  const wsDet = XLSX.utils.json_to_sheet(report.rows.map(r => ({
    'No Slip.': r.slip_no,
    'Merged Slips': (r.merged_slips || []).map(k => k.slip_no).join(', '),
    'Customer': r.linked_customer_name || '',
    'Sales Day': r.sales_day,
    'Delivery Customer Payment': r.delivery_cust_pay,
    'Installation Customer Payment': r.install_cust_pay,
    'Fee': r.fee_3pl,
    'Net Sales (Tax excl.)': r.net_sales_excl_tax,
    '3PL': r.carrier_3pl,
    'Area': r.area,
    'Note': r.note,
    'Items': r.items_summary,
  })));
  XLSX.utils.book_append_sheet(wb, wsPivot, 'Pivot_3PL');
  XLSX.utils.book_append_sheet(wb, wsDet, 'Chi_Tiet_Giao_Hang');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  res.setHeader('Content-Disposition', `attachment; filename="Benom_3PL_Delivery_Report_${month}.xlsx"`);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.send(buf);
}));

// ─── 10. ADMIN SYSTEM HEALTH & 1-CLICK DATA BACKUP (0-COST SOVEREIGNTY) ───
app.get('/api/admin/system-status', requireRoles('ADMIN'), wrap(async (req, res) => {
  const mem = process.memoryUsage();
  const tableSpecs = [
    ['products', 'Master SKU'],
    ['erp_snapshots', 'ERP Snapshots'],
    ['orders', 'Đơn giao & lắp'],
    ['order_items', 'Dòng SP trong đơn'],
    ['handovers', 'Biên bản BM-01/05'],
    ['warehouse_slips', 'Phiếu Kho 9005'],
    ['pos_slips', 'Hóa đơn POS'],
    ['delivery_tracking', 'Theo dõi 3PL'],
    ['warranty_tickets', 'Bảo hành BM-02'],
    ['bm03_inspections', 'Kiểm định BM-03'],
    ['bm04_incidents', 'Sự cố 3PL BM-04'],
    ['qc_factory_returns', 'QC Xưởng NCC'],
    ['spare_parts', 'Kho Ngũ Kim KTV'],
    ['product_guides', 'Thư viện HDLR/HDBQ'],
    ['purchase_orders', 'Đơn Đặt Hàng (PO)'],
    ['partners', 'Hồ sơ Nhà cung cấp'],
    ['stock_aging_snapshots', 'Aging Stock (Category)'],
    ['stock_aging_items', 'Aging Stock (Barcode)'],
    ['erp_purchase_receipts', 'Lịch sử Phiếu Nhập ERP (PO)'],
    ['shipping_tariffs', 'Bảng cước 3PL'],
    ['audit_logs', 'Nhật ký kiểm toán'],
    ['users', 'Tài khoản người dùng'],
  ];
  const [counts, lastBackup] = await Promise.all([
    Promise.all(tableSpecs.map(async ([tbl, label]) => {
      const r = await dbGet(`SELECT COUNT(*) as c FROM ${tbl}`);
      return { table: tbl, label, rows: Number(r?.c || 0) };
    })),
    dbGet(`SELECT created_at, user_name, summary FROM audit_logs WHERE action = 'EXPORT_FULL_BACKUP' ORDER BY id DESC LIMIT 1`),
  ]);

  res.json({
    mode: isCloudDb() ? 'turso-cloud' : 'local-sqlite',
    vn_time: getVnDateTime(),
    uptime_s: Math.round(process.uptime()),
    memory: {
      rss_mb: Number((mem.rss / 1024 / 1024).toFixed(1)),
      heap_used_mb: Number((mem.heapUsed / 1024 / 1024).toFixed(1)),
      render_free_limit_mb: 512,
    },
    last_backup: lastBackup || null,
    tables: counts,
    total_rows: counts.reduce((s, x) => s + x.rows, 0),
  });
}));

app.get('/api/admin/backup', requireRoles('ADMIN'), wrap(async (req, res) => {
  const includeMedia = req.query.include_media !== '0';
  const [
    users, products, staff, warehouses, partners,
    orders, order_items, warehouse_slips, warehouse_slip_items,
    handovers, warranty_tickets, qc_factory_returns,
    bm03_inspections, bm04_incidents, allowance_locks,
    spare_parts, spare_part_logs, support_logs,
    product_guides, pos_slips, delivery_tracking,
    erp_snapshots, shipping_tariffs, purchase_orders,
    purchase_order_items, stock_aging_snapshots, stock_aging_items, erp_purchase_receipts, audit_logs,
  ] = await Promise.all([
    dbAll('SELECT id, email, full_name, role, department, active, created_at FROM users ORDER BY id ASC'),
    dbAll('SELECT * FROM products ORDER BY barcode ASC'),
    dbAll('SELECT * FROM staff ORDER BY emp_code ASC'),
    dbAll('SELECT * FROM warehouses ORDER BY code ASC'),
    dbAll('SELECT * FROM partners ORDER BY code ASC'),
    dbAll('SELECT * FROM orders ORDER BY id ASC'),
    dbAll('SELECT * FROM order_items ORDER BY id ASC'),
    dbAll('SELECT * FROM warehouse_slips ORDER BY id ASC'),
    dbAll('SELECT * FROM warehouse_slip_items ORDER BY id ASC'),
    includeMedia
      ? dbAll('SELECT * FROM handovers ORDER BY id ASC')
      : dbAll(`SELECT id, doc_no, doc_type, order_id, invoice_no, handover_date, warehouse_code, customer_name, customer_phone, address, carrier, driver_name, driver_phone, vehicle_plate, install_mode, ktv1_name, ktv1_code, ktv2_name, ktv2_code, ktvs_json, check_1, check_2, check_3, check_4, issue_note, due_date, csat_rating, csat_comment, status, created_at FROM handovers ORDER BY id ASC`),
    dbAll('SELECT * FROM warranty_tickets ORDER BY id ASC'),
    dbAll('SELECT * FROM qc_factory_returns ORDER BY id ASC'),
    includeMedia
      ? dbAll('SELECT * FROM bm03_inspections ORDER BY id ASC')
      : dbAll(`SELECT id, doc_no, doc_date, ticket_id, ticket_no, invoice_no, handover_no, location, tech_name, wh_rep, customer_name, customer_phone, barcode, product_name, qty, receive_date, packaging_state, damage_types_json, damage_other, root_cause, customer_resolution, replacement_code, appointment_date, refund_amount, warehouse_disposition, inv_adj_code, status, created_at FROM bm03_inspections ORDER BY id ASC`),
    includeMedia
      ? dbAll('SELECT * FROM bm04_incidents ORDER BY id ASC')
      : dbAll(`SELECT id, doc_no, doc_date, location, ticket_id, ticket_no, invoice_no, carrier, awb_no, route, vehicle_plate, driver_name, driver_phone, driver_cccd, packaging_checks_json, evidence_checks_json, cause_assessment, items_json, goods_disposition, claim_amount, claim_deadline_at, claim_status, notes, created_at FROM bm04_incidents ORDER BY id ASC`),
    dbAll('SELECT * FROM allowance_locks ORDER BY month_ym ASC'),
    dbAll('SELECT * FROM spare_parts ORDER BY id ASC'),
    dbAll('SELECT * FROM spare_part_logs ORDER BY id ASC'),
    dbAll('SELECT * FROM support_logs ORDER BY id ASC'),
    dbAll('SELECT * FROM product_guides ORDER BY id ASC'),
    dbAll('SELECT * FROM pos_slips ORDER BY slip_no ASC'),
    dbAll('SELECT * FROM delivery_tracking ORDER BY slip_no ASC'),
    dbAll('SELECT * FROM erp_snapshots ORDER BY id ASC'),
    dbAll('SELECT * FROM shipping_tariffs ORDER BY id ASC'),
    dbAll('SELECT * FROM purchase_orders ORDER BY id ASC'),
    dbAll('SELECT * FROM purchase_order_items ORDER BY id ASC'),
    dbAll('SELECT * FROM stock_aging_snapshots ORDER BY report_month DESC, store_code, category_code'),
    dbAll('SELECT * FROM stock_aging_items ORDER BY report_month DESC, store_code, barcode'),
    dbAll('SELECT * FROM erp_purchase_receipts ORDER BY purchased_date DESC, id DESC'),
    dbAll('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 1000'),
  ]);

  const tables = {
    users, products, staff, warehouses, partners,
    orders, order_items, warehouse_slips, warehouse_slip_items,
    handovers, warranty_tickets, qc_factory_returns,
    bm03_inspections, bm04_incidents, allowance_locks,
    spare_parts, spare_part_logs, support_logs,
    product_guides, pos_slips, delivery_tracking,
    erp_snapshots, shipping_tariffs, purchase_orders,
    purchase_order_items, stock_aging_snapshots, stock_aging_items, erp_purchase_receipts, audit_logs,
  };
  const rowCounts = Object.fromEntries(Object.entries(tables).map(([k, v]) => [k, v.length]));
  const totalRows = Object.values(rowCounts).reduce((a, b) => a + b, 0);
  const dateTag = getVnIsoDate();
  const fileName = `benom_ops_backup_${dateTag}${includeMedia ? '_full' : '_lite'}.json`;

  const payload = {
    schema_version: '1.0',
    app: 'benom Operations Hub',
    exported_at_vn: getVnDateTime(),
    exported_by: req.user.email,
    db_mode: isCloudDb() ? 'turso-cloud' : 'local-sqlite',
    include_media: includeMedia,
    total_rows: totalRows,
    row_counts: rowCounts,
    tables,
  };

  await logAudit(req, 'EXPORT_FULL_BACKUP', 'SYSTEM', fileName, `Xuất sao lưu ${includeMedia ? 'đầy đủ (kèm ảnh/chữ ký)' : 'nhanh (không gồm ảnh Base64)'}: ${totalRows.toLocaleString('vi-VN')} dòng dữ liệu`);

  const rawBuf = Buffer.from(JSON.stringify(payload), 'utf8');
  res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  if (/\bgzip\b/i.test(req.headers['accept-encoding'] || '')) {
    const gz = zlib.gzipSync(rawBuf, { level: 6 });
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Vary', 'Accept-Encoding');
    res.setHeader('Content-Length', String(gz.length));
    return res.end(gz);
  }
  res.setHeader('Content-Length', String(rawBuf.length));
  res.end(rawBuf);
}));

// ─── SHIPPING QUOTE TARIFFS (AHAMOVE / XANH SM / CPN / CHÀNH XE) ─
app.get('/api/shipping/tariffs', wrap(async (_req, res) => {
  const cached = getServerCache('shipping:tariffs');
  if (cached) return res.json(cached);
  const row = await dbGet(`SELECT config_json, updated_by, updated_at FROM shipping_tariffs WHERE id = 'default'`);
  let parsed = null;
  if (row?.config_json) {
    try { parsed = JSON.parse(row.config_json); } catch { parsed = null; }
  }
  res.json(setServerCache('shipping:tariffs', {
    config: parsed,
    updated_by: row?.updated_by || null,
    updated_at: row?.updated_at || null,
  }, 300000));
}));

app.put('/api/shipping/tariffs', requireRoles('ADMIN', 'EDITOR'), wrap(async (req, res) => {
  const before = await dbGet(`SELECT config_json, updated_by, updated_at FROM shipping_tariffs WHERE id = 'default'`);
  if (req.body?.reset === true) {
    await dbRun(`DELETE FROM shipping_tariffs WHERE id = 'default'`);
    clearServerCache();
    await logAudit(req, 'RESET_SHIPPING_TARIFFS', 'shipping_tariffs', 'default', 'Khôi phục bảng cước vận chuyển mặc định', before || null, { reset: true });
    return res.json({ ok: true, reset: true });
  }
  const cfg = req.body?.config;
  if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) {
    return res.status(400).json({ error: 'Cấu hình bảng giá không hợp lệ.' });
  }
  const updatedBy = req.user?.full_name || req.user?.email || 'Admin';
  const updatedAt = getVnDateTime();
  const serialized = JSON.stringify(cfg);
  await dbRun(
    `INSERT INTO shipping_tariffs (id, config_json, updated_by, updated_at)
     VALUES ('default', ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       config_json = excluded.config_json,
       updated_by = excluded.updated_by,
       updated_at = excluded.updated_at`,
    [serialized, updatedBy, updatedAt]
  );
  clearServerCache();
  await logAudit(req, 'UPDATE_SHIPPING_TARIFFS', 'shipping_tariffs', 'default', `Cập nhật bảng cước báo giá vận chuyển`, before ? { updated_by: before.updated_by, updated_at: before.updated_at } : null, { updated_by: updatedBy, updated_at: updatedAt });
  res.json({ ok: true, updated_by: updatedBy, updated_at: updatedAt });
}));

// ─── PURCHASE ORDERS (FACTORY & TRAFFIC / TRADING POs) ────────
async function nextPoNo() {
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

app.get('/api/purchase-orders/next-no', wrap(async (_req, res) => {
  res.json({ po_no: await nextPoNo() });
}));

app.get('/api/purchase-orders', wrap(async (req, res) => {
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

app.get('/api/purchase-orders/:id', wrap(async (req, res) => {
  const po = await fetchPoWithItems(Number(req.params.id));
  if (!po) return res.status(404).json({ error: 'Không tìm thấy Đơn Đặt Hàng (PO).' });
  res.json(po);
}));

app.post('/api/purchase-orders', requireRoles('ADMIN', 'EDITOR'), wrap(async (req, res) => {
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

app.put('/api/purchase-orders/:id', requireRoles('ADMIN', 'EDITOR'), wrap(async (req, res) => {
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

app.put('/api/purchase-orders/:id/status', requireRoles('ADMIN', 'EDITOR'), wrap(async (req, res) => {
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

app.post('/api/purchase-orders/:id/create-nk-slip', requireRoles('ADMIN', 'EDITOR'), wrap(async (req, res) => {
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

app.delete('/api/purchase-orders/:id', requireRoles('ADMIN'), wrap(async (req, res) => {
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

// ─── 12. WAREHOUSE AGING STOCK (3001 & 9005 — IMPORT + LIVE FIFO) ───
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

function parseFullCsvText(text) {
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

function monthDiff(fromYm, toYm) {
  const fy = Number(fromYm.slice(0, 4)), fm = Number(fromYm.slice(4, 6));
  const ty = Number(toYm.slice(0, 4)), tm = Number(toYm.slice(4, 6));
  return (ty - fy) * 12 + (tm - fm);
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
    .sort((a, b) => a.age - b.age); // newest batch first (age 0, 1, 2...)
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
  return {
    qty_le3,
    qty_4_6,
    qty_le6: qty_le3 + qty_4_6,
    qty_7_12,
    qty_13_24,
    qty_25_36,
    qty_gt36,
  };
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
  return {
    amt_le3,
    amt_4_6,
    amt_le6: amt_le3 + amt_4_6,
    amt_7_12,
    amt_13_24,
    amt_25_36,
    amt_gt36,
  };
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

  // Case 1: Exact imported items exist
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

  // Pull ERP snapshots up to reportMonth
  const erpRows = await dbAll(
    `SELECT target_month, barcode, product_name, supplier_code, open_qty, income_qty, sales_qty, movement_qty, return_qty, adj_qty, close_qty, close_cst, loss_qty, category_code, layer1, layer2, layer3, layer4
     FROM erp_snapshots
     WHERE store_code = ? AND target_month <= ?
     ORDER BY target_month ASC`,
    [storeCode, reportMonth]
  );

  // Check if a prior imported item baseline exists (< reportMonth)
  const baseItemMonthRow = await dbGet(
    `SELECT MAX(report_month) as m FROM stock_aging_items WHERE store_code = ? AND report_month < ?`,
    [storeCode, reportMonth]
  );

  const fifoByBc = new Map(); // barcode -> { ageMap, meta }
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
    // Verified Kohnan ERP balance equation: OB + Income - Sales + Adj = CB
    const inc = Number(r.income_qty) || 0;
    const sal = Number(r.sales_qty) || 0;
    const adj = Number(r.adj_qty) || 0;
    const inflow = Math.max(0, inc) + Math.max(0, adj) + Math.max(0, -sal);
    if (inflow > 0) entry.ageMap[0] = (entry.ageMap[0] || 0) + inflow;
    const outflow = Math.max(0, sal) + Math.max(0, -inc) + Math.max(0, -adj);
    if (outflow > 0) fifoConsumeOldest(entry.ageMap, outflow);

    // Reconcile queue total strictly to ERP close_qty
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
    // Pure ERP FIFO starting from store opening month (202509: open_qty = 0)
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

  // Filter items active in reportMonth with close_qty > 0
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

  // Case 2: Imported category summary exists — only use directly if it already includes the ≤3M / 4–6M split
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

app.get('/api/warehouse/aging-stock', wrap(async (req, res) => {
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

app.get('/api/warehouse/aging-stock/barcode-history', wrap(async (req, res) => {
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

app.post('/api/warehouse/aging-stock/import', requireRoles('ADMIN', 'EDITOR'), upload.single('file'), wrap(async (req, res) => {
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
    const sql = `
      INSERT INTO stock_aging_items (
        report_month, store_code, barcode, product_name, category_code, layer1,
        close_qty, close_cst, qty_le3, qty_4_6, qty_le6, qty_7_12, qty_13_24, qty_25_36, qty_gt36,
        amt_le3, amt_4_6, amt_le6, amt_7_12, amt_13_24, amt_25_36, amt_gt36, buckets_json, source
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'imported')
      ON CONFLICT(report_month, store_code, barcode) DO UPDATE SET
        product_name=excluded.product_name, category_code=excluded.category_code, layer1=excluded.layer1,
        close_qty=excluded.close_qty, close_cst=excluded.close_cst,
        qty_le3=excluded.qty_le3, qty_4_6=excluded.qty_4_6, qty_le6=excluded.qty_le6,
        qty_7_12=excluded.qty_7_12, qty_13_24=excluded.qty_13_24, qty_25_36=excluded.qty_25_36, qty_gt36=excluded.qty_gt36,
        amt_le3=excluded.amt_le3, amt_4_6=excluded.amt_4_6, amt_le6=excluded.amt_le6,
        amt_7_12=excluded.amt_7_12, amt_13_24=excluded.amt_13_24, amt_25_36=excluded.amt_25_36, amt_gt36=excluded.amt_gt36,
        buckets_json=excluded.buckets_json, source='imported', updated_at=datetime('now', '+7 hours')
    `;
    for (let i = 0; i < parsed.length; i += 100) {
      await dbBatch(parsed.slice(i, i + 100).map(r => {
        const meta = catByKey.get(`${r.store_code}:${r.report_month}:${r.barcode}`);
        return {
          sql,
          args: [
            r.report_month, r.store_code, r.barcode, r.product_name,
            meta?.category_code || '', stripZero(meta?.layer1 || ''),
            r.close_qty, r.close_cst,
            r.qty_le3, r.qty_4_6, r.qty_le6, r.qty_7_12, r.qty_13_24, r.qty_25_36, r.qty_gt36,
            r.amt_le3, r.amt_4_6, r.amt_le6, r.amt_7_12, r.amt_13_24, r.amt_25_36, r.amt_gt36, r.buckets_json,
          ],
        };
      }));
    }
    // Automatically rebuild category snapshots with exact 6-bucket split for imported store/month pairs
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
    for (const mVal of monthsSet) {
      for (const sVal of storesSet) {
        await dbRun(`DELETE FROM stock_aging_snapshots WHERE report_month = ? AND store_code = ?`, [mVal, sVal]);
      }
    }
    const catList = Array.from(catAggMap.values());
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
        parseAgingCellNum(c[13]) * 1e6, parseAgingCellNum(c[14]) * 1e6, parseAgingCellNum(c[15]) * 1e6, parseAgingCellNum(c[16]) * 1e6, parseAgingCellNum(c[17]) * 1e6,
      ]);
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
    for (let i = 0; i < parsed.length; i += 100) {
      await dbBatch(parsed.slice(i, i + 100).map(args => ({ sql, args })));
    }
    importedRows = parsed.length;
  }

  clearServerCache();
  await logAudit(req, 'IMPORT_AGING_STOCK', 'AGING_STOCK', `${storeDetected || 'ALL'}-${reportMonth}`, `Nạp CSV Aging Stock (${isBarcodeSheet ? 'Barcode FIFO' : 'Category'}): ${importedRows} dòng`);
  res.json({ ok: true, report_month: reportMonth, store_code: storeDetected, imported_rows: importedRows, mode: isBarcodeSheet ? 'barcode' : 'category' });
}));

app.post('/api/warehouse/purchase-receipts/import', requireRoles('ADMIN', 'EDITOR'), uploadDisk.single('file'), wrap(async (req, res) => {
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

    const sql = `
      INSERT INTO erp_purchase_receipts (
        store_code, slip_no, line_no, division, purchased_date, po_no, order_date,
        supplier_code, supplier_name, barcode, item_name, qty, unit_price, amount
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(store_code, slip_no, line_no, barcode) DO UPDATE SET
        division=excluded.division, purchased_date=excluded.purchased_date, po_no=excluded.po_no,
        order_date=excluded.order_date, supplier_code=excluded.supplier_code, supplier_name=excluded.supplier_name,
        item_name=excluded.item_name, qty=excluded.qty, unit_price=excluded.unit_price, amount=excluded.amount,
        updated_at=datetime('now', '+7 hours')
    `;
    for (let i = 0; i < rows.length; i += 100) {
      await dbBatch(rows.slice(i, i + 100).map(args => ({ sql, args })));
    }

    clearServerCache();
    await logAudit(req, 'IMPORT_PURCHASE_RECEIPTS', 'AGING_STOCK', `${minDate || 'CSV'}..${maxDate || ''}`, `Nạp PurchasSlipDetail CSV: ${rows.length} dòng phiếu nhập PO`);
    res.json({ ok: true, imported_rows: rows.length, min_date: minDate, max_date: maxDate });
  } finally {
    fs.promises.unlink(filePath).catch(() => {});
  }
}));

app.get('/api/warehouse/aging-stock/export', requireRoles('ADMIN', 'EDITOR'), wrap(async (req, res) => {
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

// ─── 13. MERCHANDISE SUPPLIER DIRECTORY (BẢNG THÔNG TIN CSV) ─────
const SUPPLIER_EXT_FIELDS = [
  'name', 'partner_type', 'category', 'contact_info', 'legal_name', 'tax_code', 'address',
  'bank_account', 'bank_name', 'contract_no', 'payment_terms',
  'representative_name', 'postal_code', 'tel', 'fax', 'establishment_date', 'total_employees',
  'capital', 'annual_sales', 'net_income', 'main_product_line', 'main_bank', 'ipo_info',
  'sales_postal_code', 'sales_address', 'sales_dept_name', 'sales_pic', 'sales_tel', 'sales_fax_email',
  'acc_postal_code', 'acc_address', 'acc_dept_name', 'acc_pic', 'acc_tel', 'acc_fax_email',
  'receipt_of_order', 'delivery_terms', 'payment_mode',
  'swift_code', 'bank_branch', 'bank_branch_address', 'bank_account_holder',
];

function sanitizeSupplierPayload(body, existing = null) {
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

const SUPPLIER_SUMMARY_COLS = `code, name, partner_type, category, legal_name, representative_name, tax_code, address, sales_pic, sales_tel, sales_fax_email, acc_pic, acc_tel, acc_fax_email, payment_terms, payment_mode, contract_no, bank_name, bank_branch, bank_account, bank_account_holder, contact_info`;

app.get('/api/merchandise/suppliers', wrap(async (req, res) => {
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
    const profileFieldsFilled = [pt.legal_name, pt.representative_name, pt.tax_code, pt.address, pt.sales_pic || pt.acc_pic, pt.bank_account].filter(x => String(x || '').trim()).length;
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

app.post('/api/merchandise/suppliers', requireRoles('ADMIN', 'EDITOR'), wrap(async (req, res) => {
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

app.put('/api/merchandise/suppliers/:code', requireRoles('ADMIN', 'EDITOR'), wrap(async (req, res) => {
  const code = String(req.params.code || '').trim();
  const existing = await dbGet(`SELECT * FROM partners WHERE code = ?`, [code]);
  const name = String(req.body?.name || existing?.name || req.body?.legal_name || '').trim();
  if (!code || !name) return res.status(400).json({ error: 'Thiếu mã hoặc tên Nhà Cung Cấp.' });

  const data = sanitizeSupplierPayload({ ...req.body, name }, existing);
  const cols = ['code', ...SUPPLIER_EXT_FIELDS];
  const updates = SUPPLIER_EXT_FIELDS.map(f => `${f} = excluded.${f}`).join(', ');
  await dbRun(
    `INSERT INTO partners (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')}) ON CONFLICT(code) DO UPDATE SET ${updates}`,
    [code, ...SUPPLIER_EXT_FIELDS.map(f => data[f])]
  );
  clearServerCache();
  await logAudit(req, 'UPDATE_SUPPLIER', 'PARTNER', code, `Cập nhật hồ sơ NCC ${data.name} (${code})`, existing || null, { code, ...data });
  res.json({ ok: true, supplier: { code, ...data } });
}));

app.delete('/api/merchandise/suppliers/:code', requireRoles('ADMIN'), wrap(async (req, res) => {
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

app.post('/api/merchandise/suppliers/import-csv', requireRoles('ADMIN', 'EDITOR'), upload.single('file'), wrap(async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Chưa chọn file CSV Bảng Thông Tin NCC.' });
  const rows = parseFullCsvText(req.file.buffer.toString('utf8'));
  const hdrIdx = rows.findIndex(r =>
    r.some(c => /COMPANY PROFILE/i.test(c)) && r.some(c => /TAX CODE/i.test(c))
  );
  if (hdrIdx < 0) {
    return res.status(400).json({ error: 'File CSV không khớp mẫu Bảng Thông Tin NCC (cần cột COMPANY PROFILE & TAX CODE).' });
  }
  const hdr = rows[hdrIdx].map(c => String(c || '').replace(/\s+/g, ' ').trim().toUpperCase());
  const findCol = (needle, from = 0) => hdr.findIndex((h, i) => i >= from && h.includes(needle));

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

  // Sales & Accounting dept blocks share POSTAL CODE, ADDRESS, NAME OF DEPT., PERSON IN CHARGE, TEL, FAX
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

  const existingPartners = await dbAll(`SELECT * FROM partners`);
  const byTax = new Map(existingPartners.filter(p => p.tax_code).map(p => [String(p.tax_code).trim(), p]));
  const byLegal = new Map(existingPartners.filter(p => p.legal_name).map(p => [String(p.legal_name).trim().toLowerCase(), p]));
  const byName = new Map(existingPartners.map(p => [String(p.name || '').trim().toLowerCase(), p]));
  const pick = (r, i) => (i >= 0 && i < r.length ? String(r[i] || '').replace(/\s*\n\s*/g, '; ').trim() : '');

  let inserted = 0, updated = 0, skipped = 0;
  let nextSupSeq = 200;
  for (const p of existingPartners) {
    const m = String(p.code || '').match(/^SUP-(\d+)$/i);
    if (m) nextSupSeq = Math.max(nextSupSeq, Number(m[1]));
  }

  const cols = ['code', ...SUPPLIER_EXT_FIELDS];
  const updates = SUPPLIER_EXT_FIELDS.map(f => `${f} = excluded.${f}`).join(', ');
  const upsertSql = `INSERT INTO partners (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')}) ON CONFLICT(code) DO UPDATE SET ${updates}`;
  const batchStmts = [];

  for (let i = hdrIdx + 1; i < rows.length; i++) {
    const r = rows[i];
    const company = pick(r, cCompany);
    const tax = pick(r, cTax);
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
      bank_account: pick(r, cAccNo),
      bank_branch_address: pick(r, cBranchAddr),
      bank_account_holder: pick(r, cAccHolder),
    }, matched);

    batchStmts.push({ sql: upsertSql, args: [code, ...SUPPLIER_EXT_FIELDS.map(f => payload[f])] });
    if (matched) updated++;
    else inserted++;
  }

  for (let i = 0; i < batchStmts.length; i += 100) {
    await dbBatch(batchStmts.slice(i, i + 100));
  }

  clearServerCache();
  await logAudit(req, 'IMPORT_SUPPLIERS_CSV', 'PARTNER', 'CSV', `Nạp CSV Bảng Thông Tin NCC: thêm ${inserted}, cập nhật ${updated}, bỏ qua ${skipped}`);
  res.json({ ok: true, inserted, updated, skipped });
}));

app.get('/api/merchandise/suppliers/export', requireRoles('ADMIN', 'EDITOR'), wrap(async (_req, res) => {
  const rows = await dbAll(`SELECT * FROM partners WHERE UPPER(COALESCE(partner_type, 'TRADING')) NOT IN ('CARRIER', '3PL') ORDER BY name ASC`);
  const sheetRows = rows.map((p, i) => ({
    'No.': i + 1,
    'Code': p.code,
    'Brand Name': p.name,
    'Type': p.partner_type,
    'Category': p.category,
    'COMPANY PROFILE (Legal Name)': p.legal_name,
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
    'RECEIPT OF ORDER': p.receipt_of_order,
    'DELIVERY': p.delivery_terms,
    'PAYMENT TERM': p.payment_terms,
    'PAYMENT MODE': p.payment_mode,
    'CONTRACT NO': p.contract_no,
    'SWIFT CODE': p.swift_code,
    'BANK NAME': p.bank_name,
    'BRANCH NAME': p.bank_branch,
    'ACCOUNT No.': p.bank_account,
    'BRANCH ADDRESS': p.bank_branch_address,
    'NAME OF ACCOUNT HOLDER': p.bank_account_holder,
  }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(sheetRows), 'Suppliers_Master');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  res.setHeader('Content-Disposition', `attachment; filename="Benom_Suppliers_Directory_${getVnIsoDate()}.xlsx"`);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.send(buf);
}));

app.get('/api/merchandise/suppliers/:code', wrap(async (req, res) => {
  const code = String(req.params.code || '').trim();
  const row = await dbGet(`SELECT * FROM partners WHERE code = ?`, [code]);
  if (!row) return res.status(404).json({ error: 'Không tìm thấy Nhà Cung Cấp.' });
  res.json(row);
}));

// Global API error handler
app.use((err, req, res, next) => {
  console.error('[API Error]', err);
  res.status(500).json({ error: err.message || 'Lỗi hệ thống nội bộ' });
});

// Serve built frontend in production with in-memory gzip & immutable long-term asset caching
if (fs.existsSync(DIST_DIR)) {
  const gzStaticCache = new Map();
  const MIME_BY_EXT = {
    '.js': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.html': 'text/html; charset=utf-8',
    '.svg': 'image/svg+xml',
  };
  const sendGzippedFile = (req, res, filePath, isImmutable) => {
    const ext = path.extname(filePath).toLowerCase();
    const mime = MIME_BY_EXT[ext];
    if (!mime || !/\bgzip\b/i.test(req.headers['accept-encoding'] || '')) return false;
    try {
      const stat = fs.statSync(filePath);
      const cacheKey = `${filePath}:${stat.mtimeMs}`;
      let gz = gzStaticCache.get(cacheKey);
      if (!gz) {
        gz = zlib.gzipSync(fs.readFileSync(filePath), { level: 9 });
        gzStaticCache.set(cacheKey, gz);
      }
      res.setHeader('Content-Type', mime);
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Vary', 'Accept-Encoding');
      res.setHeader('Cache-Control', isImmutable ? 'public, max-age=31536000, immutable' : 'no-cache');
      res.setHeader('Content-Length', String(gz.length));
      res.end(gz);
      return true;
    } catch {
      return false;
    }
  };

  app.get('/assets/*', (req, res, next) => {
    const rel = path.normalize(req.path).replace(/^([/\\])+/, '');
    const full = path.join(DIST_DIR, rel);
    if (full.startsWith(DIST_DIR) && fs.existsSync(full) && sendGzippedFile(req, res, full, true)) return;
    next();
  });

  app.use('/assets', express.static(path.join(DIST_DIR, 'assets'), { maxAge: '1y', immutable: true }));
  app.use(express.static(DIST_DIR, { index: false, maxAge: '1h' }));
  app.get('*', (req, res) => {
    if (!req.path.startsWith('/api')) {
      const indexPath = path.join(DIST_DIR, 'index.html');
      if (sendGzippedFile(req, res, indexPath, false)) return;
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(indexPath);
    }
  });
}

initDb().then(() => {
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`\n  benom Operations Hub (${isCloudDb() ? 'Turso Cloud' : 'Local SQLite'}) running at http://localhost:${PORT}\n`);
  });
}).catch(err => {
  console.error('Failed to initialize database:', err);
  process.exit(1);
});
