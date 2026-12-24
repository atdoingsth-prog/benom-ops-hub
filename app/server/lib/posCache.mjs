import { dbAll, dbGet } from '../db.mjs';
import { getServerCache, setServerCache } from './cache.mjs';

const RAW_TTL_MS = 15 * 60 * 1000; // 15 min — invalidated immediately on any CSV import/mutation via clearServerCache()

// Centralized fallback VAT multiplier when a receipt lacks exact pos_slips.net_sales_excl_tax
export const DEFAULT_VAT_RATE = 1.08;

const DEFAULT_TERMINAL_STORE_MAP = { '20': '1001', '020': '1001' };

/**
 * Dynamic POS terminal -> store_code mapping loaded from schema_meta('pos_terminal_store_map').
 * Allows onboarding Store #3 / new POS terminals without code edits.
 */
export async function loadTerminalStoreMap() {
  const cached = getServerCache('raw:pos_terminal_store_map');
  if (cached) return cached;
  let parsed = { ...DEFAULT_TERMINAL_STORE_MAP };
  try {
    const row = await dbGet(`SELECT value FROM schema_meta WHERE key = 'pos_terminal_store_map'`);
    if (row?.value) {
      const obj = JSON.parse(row.value);
      if (obj && typeof obj === 'object') parsed = { ...DEFAULT_TERMINAL_STORE_MAP, ...obj };
    }
  } catch { /* fallback to defaults */ }
  return setServerCache('raw:pos_terminal_store_map', parsed, RAW_TTL_MS);
}

export function isStore1001Terminal(posTerminal, terminalMap = DEFAULT_TERMINAL_STORE_MAP) {
  const term = String(posTerminal || '').trim();
  return terminalMap[term] === '1001';
}

export function resolveStoreCode(storeCode, posTerminal, terminalMap = DEFAULT_TERMINAL_STORE_MAP) {
  const term = String(posTerminal || '').trim();
  if (term && terminalMap[term]) return String(terminalMap[term]);
  const s = String(storeCode || '').trim();
  return s || '3001';
}

// Official Benom Super Master v0.2 (11_NCC) Vendor -> Business Model mapping
const MANUFACTURE_VENDOR_CODES = new Set([
  '100806', '100807', '100808', '100809', '100815', '100830', '100831', '100891', '100899',
  'NEW-001', 'NEW-002', 'NEW-003', 'NEW-004', 'NEW-005', 'NEW-006', 'NEW-007', 'NEW-008',
]);
const TRAFFIC_VENDOR_CODES = new Set([
  '100234', '100523', '100645', '100773', '100810', '100811', '100812', '100813', '100814',
  '100818', '100819', '100820', '100821', '100839', '100843', '100845', '100855', '100866',
  '100900', 'NEW-010', 'NEW-012',
]);
const MANUFACTURE_NAME_RE = /hiểu đức|hieu duc|savimex|cabay|apetit|an do|gaia|elek|á đông|a dong|gốm nghệ|gom nghe|meno ceramic|gốm thắng|gom thang|trường thái|truong thai|isseiki|oriental rain|vũ atelier|vu atelier|thạch việt|thach viet|mika|viet hi tech|dreampod/i;
const TRAFFIC_NAME_RE = /nắng ceramic|nang ceramic|kinto|hario|okinawa|nippon|areme|the bee|quinta|happier|blue in green|pacamara|người làm vườn|nguoi lam vuon|springhill|hương như|huong nhu|huongnhu|sakura|tbros|maison'?s nectar|imacha|à ơi|a oi|uruan|cocoa project/i;

/**
 * Resolve normalized Business Model for analytics:
 * returns 'Manufacture (benom)', 'Traffic Builder', or '' (if truly unknown / service fee).
 */
export function resolveBusinessModel(productType, supplierCode = '', supplierName = '') {
  const pt = String(productType || '').trim();
  if (pt) {
    if (/hàng sản xuất|hang san xuat|manufacture/i.test(pt)) return 'Manufacture (benom)';
    if (/traffic/i.test(pt)) return 'Traffic Builder';
  }
  const sc = String(supplierCode || '').trim().toUpperCase();
  if (sc) {
    if (MANUFACTURE_VENDOR_CODES.has(sc)) return 'Manufacture (benom)';
    if (TRAFFIC_VENDOR_CODES.has(sc)) return 'Traffic Builder';
  }
  const sn = String(supplierName || '').trim();
  if (sn) {
    if (MANUFACTURE_NAME_RE.test(sn)) return 'Manufacture (benom)';
    if (TRAFFIC_NAME_RE.test(sn)) return 'Traffic Builder';
  }
  return '';
}

/**
 * Shared lean POS receipts cache (15 min TTL, ~2-3 MB RAM for ~6k rows).
 * Reused across Sales Overview, Sales Performance slip_context, Staff Performance & All Transactions
 * so switching months / weeks / quarters / years does 0 Turso Cloud round-trips.
 */
export async function loadPosReceiptsLean() {
  const cached = getServerCache('raw:pos_receipts_lean');
  if (cached) return cached;

  const [rows, termMap] = await Promise.all([
    dbAll(`
      SELECT slip_no, store_code, pos_terminal, trading_dt, sales_date, sales_month, hour,
             div_type, items, net_sales_incl, disc_on_total, disc_pct, sales_staff,
             cash, credit, receivable, vnpay, bank, momo, change_voucher, excess_voucher,
             reason_return, reason_delete, reason_tran_void
      FROM pos_receipts
      ORDER BY trading_dt ASC, slip_no ASC
    `),
    loadTerminalStoreMap(),
  ]);
  for (const r of rows) {
    r.store_code = resolveStoreCode(r.store_code, r.pos_terminal, termMap);
  }
  return setServerCache('raw:pos_receipts_lean', rows, RAW_TTL_MS);
}

/**
 * Shared map of exact POS Net Sales (excl. Tax) by slip_no from pos_slips (15 min TTL).
 * Prioritizes exact POS tax-excluded amounts over hardcoded / 1.08 division (P1).
 */
export async function loadPosSlipNetExclMap() {
  const cached = getServerCache('raw:pos_slip_net_excl_map');
  if (cached) return cached;

  const rows = await dbAll(`
    SELECT slip_no, net_sales_excl_tax
    FROM pos_slips
    WHERE net_sales_excl_tax IS NOT NULL AND net_sales_excl_tax != 0
  `);
  const map = new Map();
  for (const r of rows) {
    const k = String(r.slip_no || '').trim();
    const v = Number(r.net_sales_excl_tax);
    if (k && Number.isFinite(v) && v !== 0) map.set(k, Math.round(v));
  }
  return setServerCache('raw:pos_slip_net_excl_map', map, RAW_TTL_MS);
}

/**
 * Resolve exact tax-excluded sales for a slip:
 * 1) Exact pos_slips.net_sales_excl_tax (preserving negative sign on Return slips)
 * 2) Fallback: net_sales_incl / DEFAULT_VAT_RATE
 */
export function calcNetSalesExcl(slipNo, netSalesIncl, slipExclMap, vatRate = DEFAULT_VAT_RATE) {
  const incl = Number(netSalesIncl) || 0;
  const k = String(slipNo || '').trim();
  const exact = k && slipExclMap ? slipExclMap.get(k) : undefined;
  if (exact !== undefined && exact !== 0) {
    if (incl < 0 && exact > 0) return -Math.abs(exact);
    return exact;
  }
  return Math.round(incl / vatRate);
}

/**
 * Shared Layer-1 monthly sales cache (15 min TTL).
 */
export async function loadLayer1Monthly3001() {
  const cached = getServerCache('raw:layer1_monthly_3001');
  if (cached) return cached;

  const rows = await dbAll(`SELECT * FROM layer1_monthly_sales WHERE store_code = '3001' ORDER BY sales_month ASC`);
  return setServerCache('raw:layer1_monthly_3001', rows, RAW_TTL_MS);
}

/**
 * Shared product barcode/name lookup map (15 min TTL) used by /api/delivery-tracking/:slipNo/detail
 * so opening a single slip modal never runs GROUP BY over the entire erp_snapshots table.
 */
export async function loadProductNameLookup() {
  const cached = getServerCache('raw:product_name_lookup');
  if (cached) return cached;

  const [prods, erpNames] = await Promise.all([
    dbAll(`SELECT barcode, name_vn, name_en, retail_price FROM products`),
    dbAll(`SELECT barcode, product_name FROM erp_snapshots WHERE COALESCE(product_name,'') != '' GROUP BY barcode, product_name`),
  ]);

  const normCompact = (s) =>
    String(s || '').toLowerCase().normalize('NFC').replace(/[%.,\-_/()#+&:\s]+/g, '').trim();

  const pByBc = new Map(prods.map(p => [String(p.barcode || '').trim(), p]));
  const nameToBc = new Map();
  for (const e of erpNames) {
    const k = normCompact(e.product_name);
    if (k && !nameToBc.has(k)) nameToBc.set(k, String(e.barcode || '').trim());
  }
  for (const p of prods) {
    for (const nm of [p.name_vn, p.name_en]) {
      const k = normCompact(nm);
      if (k && !nameToBc.has(k)) nameToBc.set(k, String(p.barcode || '').trim());
    }
  }
  return setServerCache('raw:product_name_lookup', { pByBc, nameToBc, normCompact }, RAW_TTL_MS);
}
