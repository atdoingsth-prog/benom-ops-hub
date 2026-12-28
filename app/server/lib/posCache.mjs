import { dbAll, dbGet } from '../db.mjs';
import { getOrComputeCache, getServerCache, setServerCache } from './cache.mjs';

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
  return getOrComputeCache('raw:pos_receipts_lean', RAW_TTL_MS, async () => {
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
    return rows;
  });
}

/**
 * Shared map of exact POS Net Sales (excl. Tax) & effective VAT ratio by slip_no from pos_slips (15 min TTL).
 * Stores { excl, gross, ratio } so calcNetSalesExcl applies exact per-slip VAT mix (8%/10%/0%)
 * while ALWAYS honoring slip-level subtotal discounts from pos_receipts.net_sales_incl.
 */
export async function loadPosSlipNetExclMap() {
  return getOrComputeCache('raw:pos_slip_net_excl_map', RAW_TTL_MS, async () => {
    const rows = await dbAll(`
      SELECT slip_no, net_sales_excl_tax, gross_sales_incl_tax
      FROM pos_slips
      WHERE net_sales_excl_tax IS NOT NULL AND net_sales_excl_tax != 0
    `);
    const map = new Map();
    for (const r of rows) {
      const k = String(r.slip_no || '').trim();
      const excl = Number(r.net_sales_excl_tax);
      const gross = Number(r.gross_sales_incl_tax);
      if (!k || !Number.isFinite(excl) || excl === 0) continue;
      let ratio = null;
      if (Number.isFinite(gross) && gross !== 0) {
        const vatFactor = gross / excl;
        // Valid Vietnam VAT range: 0% to 15% (covers 0%, 5%, 8%, 10% mixed baskets)
        if (vatFactor >= 0.999 && vatFactor <= 1.151) {
          ratio = excl / gross;
        }
      }
      map.set(k, { excl: Math.round(excl), gross: Number.isFinite(gross) ? Math.round(gross) : 0, ratio });
    }
    return map;
  });
}

/**
 * Single Source of Truth for exact tax-excluded sales per slip across ALL modules
 * (Dashboard, Sales Overview, Reconciliation, Staff Performance, Sales Bonus, All Transactions):
 * 1) If pos_slips has a valid effective VAT ratio (excl / gross), multiply pos_receipts.net_sales_incl * ratio.
 *    - Zero subtotal discount -> equals exact pos_slips.net_sales_excl_tax (preserving 8%/10%/0% VAT mix).
 *    - With subtotal/promo discount -> applies full discount AND preserves exact slip VAT mix.
 *    - Return slips (incl < 0) -> naturally preserves negative sign.
 * 2) Fallback when slip is missing from pos_slips or lacks valid gross: net_sales_incl / DEFAULT_VAT_RATE.
 */
export function calcNetSalesExcl(slipNo, netSalesIncl, slipExclMap, vatRate = DEFAULT_VAT_RATE) {
  const incl = Number(netSalesIncl) || 0;
  if (incl === 0) return 0;
  const k = String(slipNo || '').trim();
  const entry = k && slipExclMap ? slipExclMap.get(k) : undefined;
  if (entry && typeof entry === 'object' && Number.isFinite(entry.ratio) && entry.ratio > 0) {
    return Math.round(incl * entry.ratio);
  }
  if (typeof entry === 'number' && entry !== 0) {
    if (incl < 0 && entry > 0) return -Math.abs(entry);
    return entry;
  }
  return Math.round(incl / vatRate);
}

/**
 * Shared Layer-1 monthly sales cache (15 min TTL).
 */
export async function loadLayer1Monthly3001() {
  return getOrComputeCache('raw:layer1_monthly_3001', RAW_TTL_MS, () =>
    dbAll(`SELECT * FROM layer1_monthly_sales WHERE store_code = '3001' ORDER BY sales_month ASC`)
  );
}

/**
 * Shared product barcode/name lookup map (15 min TTL) used by /api/delivery-tracking/:slipNo/detail
 * so opening a single slip modal never runs GROUP BY over the entire erp_snapshots table.
 */
export async function loadProductNameLookup() {
  return getOrComputeCache('raw:product_name_lookup', RAW_TTL_MS, async () => {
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
    return { pByBc, nameToBc, normCompact };
  });
}
