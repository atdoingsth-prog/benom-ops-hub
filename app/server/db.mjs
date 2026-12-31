import { createClient } from '@libsql/client';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { hashPassword } from './auth.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = path.resolve(__dirname, '../data');
export const DB_PATH = path.join(DATA_DIR, 'benom_ops.db');

let _client = null;
let _initialized = false;

export function isCloudDb() {
  return Boolean(process.env.TURSO_DATABASE_URL);
}

export function getClient() {
  if (_client) return _client;
  if (process.env.TURSO_DATABASE_URL) {
    _client = createClient({
      url: process.env.TURSO_DATABASE_URL,
      authToken: process.env.TURSO_AUTH_TOKEN,
    });
  } else {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    // Windows-safe file URL for libsql
    const fileUrl = 'file:' + DB_PATH.replace(/\\/g, '/');
    _client = createClient({ url: fileUrl });
  }
  return _client;
}

function normalizeRow(row) {
  if (!row) return row;
  const obj = {};
  for (const [k, v] of Object.entries(row)) {
    obj[k] = typeof v === 'bigint' ? Number(v) : v;
  }
  return obj;
}

const TRANSIENT_DB_ERR_RE = /SQLITE_BUSY|database is locked|ECONNRESET|ETIMEDOUT|EAI_AGAIN|UND_ERR|fetch failed|network|socket hang up|HTTP status 50[234]/i;

// ─── Lightweight DB Query Observability (P50 / P95 / P99 & Slow Query > 200ms) ───
const SLOW_QUERY_MS = 200;
const MAX_LATENCY_SAMPLES = 500;
const MAX_SLOW_LOGS = 25;
const _dbPerf = {
  totalQueries: 0,
  slowCount: 0,
  maxMs: 0,
  samples: [],
  slowQueries: [],
};

function sanitizeSql(sql) {
  return String(sql || '').replace(/\s+/g, ' ').trim().slice(0, 140);
}

function recordDbQuery(op, sql, durationMs) {
  const ms = Number(durationMs.toFixed(1));
  _dbPerf.totalQueries += 1;
  if (ms > _dbPerf.maxMs) _dbPerf.maxMs = ms;
  _dbPerf.samples.push(ms);
  if (_dbPerf.samples.length > MAX_LATENCY_SAMPLES) _dbPerf.samples.shift();
  if (ms >= SLOW_QUERY_MS) {
    _dbPerf.slowCount += 1;
    const vnTime = new Date(Date.now() + 7 * 3600000).toISOString().slice(11, 19);
    _dbPerf.slowQueries.unshift({ op, ms, time: vnTime, sql: sanitizeSql(sql) });
    if (_dbPerf.slowQueries.length > MAX_SLOW_LOGS) _dbPerf.slowQueries.pop();
  }
}

export function getDbPerfStats() {
  const arr = [..._dbPerf.samples].sort((a, b) => a - b);
  const pct = (p) => {
    if (!arr.length) return 0;
    const idx = Math.min(arr.length - 1, Math.floor((p / 100) * arr.length));
    return arr[idx];
  };
  const avg = arr.length ? Number((arr.reduce((s, x) => s + x, 0) / arr.length).toFixed(1)) : 0;
  return {
    total_queries: _dbPerf.totalQueries,
    sample_size: arr.length,
    avg_ms: avg,
    p50_ms: pct(50),
    p95_ms: pct(95),
    p99_ms: pct(99),
    max_ms: _dbPerf.maxMs,
    slow_threshold_ms: SLOW_QUERY_MS,
    slow_count: _dbPerf.slowCount,
    slow_queries: _dbPerf.slowQueries.slice(0, 15),
  };
}

async function withDbRetry(opName, fn) {
  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const msg = String(err?.message || err || '');
      if (attempt < 2 && TRANSIENT_DB_ERR_RE.test(msg)) {
        const delayMs = attempt === 0 ? 150 : 450;
        console.warn(`[DB Retry] ${opName} transient error (attempt ${attempt + 1}/2, retry in ${delayMs}ms): ${msg.slice(0, 140)}`);
        await new Promise(r => setTimeout(r, delayMs));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

export async function dbAll(sql, args = []) {
  const t0 = performance.now();
  try {
    const res = await withDbRetry('dbAll', () => getClient().execute({ sql, args }));
    return res.rows.map(normalizeRow);
  } finally {
    recordDbQuery('dbAll', sql, performance.now() - t0);
  }
}

export async function dbGet(sql, args = []) {
  const t0 = performance.now();
  try {
    const res = await withDbRetry('dbGet', () => getClient().execute({ sql, args }));
    return res.rows.length ? normalizeRow(res.rows[0]) : undefined;
  } finally {
    recordDbQuery('dbGet', sql, performance.now() - t0);
  }
}

export async function dbRun(sql, args = []) {
  const t0 = performance.now();
  try {
    const res = await withDbRetry('dbRun', () => getClient().execute({ sql, args }));
    return {
      rowsAffected: res.rowsAffected,
      lastInsertRowid: res.lastInsertRowid !== undefined ? Number(res.lastInsertRowid) : 0,
    };
  } finally {
    recordDbQuery('dbRun', sql, performance.now() - t0);
  }
}

export async function dbBatch(statements) {
  const t0 = performance.now();
  try {
    return await withDbRetry('dbBatch', () => getClient().batch(statements, 'write'));
  } finally {
    recordDbQuery('dbBatch', `BATCH(${statements?.length || 0}): ${statements?.[0]?.sql || ''}`, performance.now() - t0);
  }
}

/**
 * High-throughput multi-row bulk writer optimized for Turso Cloud HTTPS & Local SQLite.
 * Packs up to `rowsPerStmt` (~400 rows / <=10,000 bind params) per SQL INSERT and up to `stmtsPerBatch` (4)
 * statements per single `dbBatch()` transaction (~1,600 rows per network round-trip).
 */
export async function dbBulkWrite(table, columns, rows, opts = {}) {
  if (!rows || rows.length === 0) return 0;
  const colCount = columns.length;
  const mode = opts.mode || 'INSERT';
  const conflictSuffix = opts.conflictSuffix ? ` ${opts.conflictSuffix.trim()}` : '';
  const maxParamsPerStmt = Math.max(colCount, Number(opts.maxParamsPerStmt) || 10000);
  const rowsPerStmt = Math.max(1, Math.min(400, Math.floor(maxParamsPerStmt / colCount)));
  const stmtsPerBatch = Math.max(1, Number(opts.stmtsPerBatch) || 4);
  const rowPlaceholder = `(${columns.map(() => '?').join(',')})`;
  const colList = columns.join(',');

  const stmts = [];
  for (let i = 0; i < rows.length; i += rowsPerStmt) {
    const slice = rows.slice(i, i + rowsPerStmt);
    const valuesSql = Array.from({ length: slice.length }, () => rowPlaceholder).join(',');
    const args = [];
    for (const r of slice) {
      for (let c = 0; c < colCount; c++) args.push(r[c] !== undefined ? r[c] : null);
    }
    stmts.push({
      sql: `${mode} INTO ${table} (${colList}) VALUES ${valuesSql}${conflictSuffix}`,
      args,
    });
  }

  for (let i = 0; i < stmts.length; i += stmtsPerBatch) {
    const chunk = stmts.slice(i, i + stmtsPerBatch);
    if (chunk.length === 1) {
      await dbRun(chunk[0].sql, chunk[0].args);
    } else {
      await dbBatch(chunk);
    }
  }
  return rows.length;
}

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT UNIQUE NOT NULL,
    full_name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'VIEWER',
    department TEXT DEFAULT 'benom',
    permissions_json TEXT DEFAULT '',
    active INTEGER DEFAULT 1,
    created_at TEXT DEFAULT (datetime('now', '+7 hours'))
  )`,
  `CREATE TABLE IF NOT EXISTS products (
    barcode TEXT PRIMARY KEY,
    sku TEXT DEFAULT '',
    name_vn TEXT NOT NULL,
    name_en TEXT DEFAULT '',
    category TEXT DEFAULT '',
    product_family TEXT DEFAULT '',
    item_type TEXT DEFAULT 'PRODUCT',
    supplier_code TEXT DEFAULT '',
    supplier_name TEXT DEFAULT '',
    retail_price REAL DEFAULT 0,
    cost_price REAL DEFAULT 0,
    unit TEXT DEFAULT 'Cái',
    length_mm REAL DEFAULT 0,
    width_mm REAL DEFAULT 0,
    height_mm REAL DEFAULT 0,
    net_weight_g REAL DEFAULT 0,
    box_w_cm REAL DEFAULT 0,
    box_d_cm REAL DEFAULT 0,
    box_h_cm REAL DEFAULT 0,
    qty_per_pcs REAL DEFAULT 1,
    qty_per_box REAL DEFAULT 1,
    max_stack REAL DEFAULT 1,
    p_handling REAL DEFAULT 15000,
    install_level TEXT DEFAULT 'No',
    p_installation REAL DEFAULT 0,
    warranty_policy TEXT DEFAULT 'Không bảo hành',
    warranty_months INTEGER DEFAULT 0,
    has_hdlr INTEGER DEFAULT 0,
    has_hdbq INTEGER DEFAULT 0,
    min_stock_3001 INTEGER DEFAULT 0,
    is_top_50 INTEGER DEFAULT 0,
    status TEXT DEFAULT 'Active'
  )`,
  `CREATE TABLE IF NOT EXISTS staff (
    emp_code TEXT PRIMARY KEY,
    full_name TEXT NOT NULL,
    role TEXT DEFAULT '',
    department TEXT DEFAULT 'Operations',
    phone TEXT DEFAULT '',
    email TEXT DEFAULT '',
    active INTEGER DEFAULT 1
  )`,
  `CREATE TABLE IF NOT EXISTS warehouses (
    code TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    type TEXT DEFAULT 'Store',
    address TEXT DEFAULT '',
    capacity_m2 REAL DEFAULT 0,
    monthly_fee_vnd REAL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS partners (
    code TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    partner_type TEXT DEFAULT 'TRADING',
    category TEXT DEFAULT '',
    contact_info TEXT DEFAULT '',
    legal_name TEXT DEFAULT '',
    tax_code TEXT DEFAULT '',
    address TEXT DEFAULT '',
    bank_account TEXT DEFAULT '',
    bank_name TEXT DEFAULT '',
    contract_no TEXT DEFAULT '',
    payment_terms TEXT DEFAULT '',
    representative_name TEXT DEFAULT '',
    postal_code TEXT DEFAULT '',
    tel TEXT DEFAULT '',
    fax TEXT DEFAULT '',
    establishment_date TEXT DEFAULT '',
    total_employees TEXT DEFAULT '',
    capital TEXT DEFAULT '',
    annual_sales TEXT DEFAULT '',
    net_income TEXT DEFAULT '',
    main_product_line TEXT DEFAULT '',
    main_bank TEXT DEFAULT '',
    ipo_info TEXT DEFAULT '',
    sales_postal_code TEXT DEFAULT '',
    sales_address TEXT DEFAULT '',
    sales_dept_name TEXT DEFAULT '',
    sales_pic TEXT DEFAULT '',
    sales_tel TEXT DEFAULT '',
    sales_fax_email TEXT DEFAULT '',
    acc_postal_code TEXT DEFAULT '',
    acc_address TEXT DEFAULT '',
    acc_dept_name TEXT DEFAULT '',
    acc_pic TEXT DEFAULT '',
    acc_tel TEXT DEFAULT '',
    acc_fax_email TEXT DEFAULT '',
    receipt_of_order TEXT DEFAULT '',
    delivery_terms TEXT DEFAULT '',
    payment_mode TEXT DEFAULT '',
    swift_code TEXT DEFAULT '',
    bank_branch TEXT DEFAULT '',
    bank_branch_address TEXT DEFAULT '',
    bank_account_holder TEXT DEFAULT '',
    sub_code TEXT DEFAULT '',
    name_en TEXT DEFAULT '',
    contract_signed_date TEXT DEFAULT '',
    order_channel TEXT DEFAULT '',
    shelf_life_req TEXT DEFAULT '',
    notes TEXT DEFAULT ''
  )`,
  `CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    invoice_no TEXT NOT NULL,
    order_date TEXT DEFAULT '',
    delivery_date TEXT DEFAULT '',
    customer_name TEXT DEFAULT '',
    customer_phone TEXT DEFAULT '',
    address TEXT DEFAULT '',
    region TEXT DEFAULT 'HCM',
    distance_km REAL DEFAULT 0,
    carrier TEXT DEFAULT '',
    tracking_no TEXT DEFAULT '',
    source_warehouse TEXT DEFAULT '9005',
    moving_no TEXT DEFAULT '',
    pic_sales TEXT DEFAULT '',
    channel TEXT DEFAULT '',
    shipping_fee_3pl REAL DEFAULT 0,
    customer_paid_fee REAL DEFAULT 0,
    is_promo_free_ship INTEGER DEFAULT 0,
    require_install INTEGER DEFAULT 0,
    is_stairs INTEGER DEFAULT 0,
    ktv1_name TEXT DEFAULT '',
    ktv1_code TEXT DEFAULT '',
    ktv2_name TEXT DEFAULT '',
    ktv2_code TEXT DEFAULT '',
    ktvs_json TEXT DEFAULT '[]',
    status TEXT DEFAULT 'New',
    install_status TEXT DEFAULT '',
    notes TEXT DEFAULT '',
    merged_into_order_id INTEGER DEFAULT NULL,
    merged_invoices TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now', '+7 hours'))
  )`,
  `CREATE TABLE IF NOT EXISTS order_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER NOT NULL,
    barcode TEXT DEFAULT '',
    product_name TEXT DEFAULT '',
    unit TEXT DEFAULT 'Cái',
    qty REAL DEFAULT 1,
    net_weight_g REAL DEFAULT 0,
    warranty_months INTEGER DEFAULT 0,
    warranty_policy TEXT DEFAULT 'Không bảo hành',
    p_handling_unit REAL DEFAULT 15000,
    p_installation_unit REAL DEFAULT 0,
    source_warehouse TEXT DEFAULT '',
    moving_no TEXT DEFAULT '',
    orig_order_id INTEGER DEFAULT NULL,
    orig_invoice TEXT DEFAULT '',
    FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS warehouse_slips (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    slip_no TEXT UNIQUE NOT NULL,
    slip_type TEXT NOT NULL,
    slip_date TEXT DEFAULT '',
    expected_date TEXT DEFAULT '',
    expected_time TEXT DEFAULT '',
    created_by TEXT DEFAULT 'Trần Anh Tuyến',
    partner_code TEXT DEFAULT '',
    partner_name TEXT DEFAULT '',
    carrier TEXT DEFAULT '',
    warehouse_code TEXT DEFAULT '9005',
    target_warehouse TEXT DEFAULT '',
    linked_slip_no TEXT DEFAULT '',
    purpose TEXT DEFAULT 'Giao khách',
    ref_invoice TEXT DEFAULT '',
    ref_po TEXT DEFAULT '',
    status TEXT DEFAULT 'Sent',
    cutoff_warning TEXT DEFAULT '',
    notes TEXT DEFAULT '',
    counted_by TEXT DEFAULT '',
    counted_at TEXT DEFAULT '',
    approved_by TEXT DEFAULT '',
    approved_at TEXT DEFAULT '',
    approval_note TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now', '+7 hours'))
  )`,
  `CREATE TABLE IF NOT EXISTS warehouse_slip_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    slip_id INTEGER NOT NULL,
    barcode TEXT DEFAULT '',
    product_name TEXT DEFAULT '',
    unit TEXT DEFAULT 'Thùng',
    qty REAL DEFAULT 1,
    actual_qty REAL,
    note TEXT DEFAULT '',
    boxes_per_unit INTEGER DEFAULT 1,
    units_per_box INTEGER DEFAULT 1,
    wh_cartons_req REAL DEFAULT 0,
    wh_cartons_actual REAL,
    part_counts_json TEXT DEFAULT '',
    FOREIGN KEY (slip_id) REFERENCES warehouse_slips(id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS schema_meta (
    key TEXT PRIMARY KEY,
    value TEXT DEFAULT ''
  )`,
  `CREATE TABLE IF NOT EXISTS handovers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    doc_no TEXT UNIQUE NOT NULL,
    doc_type TEXT DEFAULT 'BM-01',
    order_id INTEGER,
    invoice_no TEXT DEFAULT '',
    handover_date TEXT DEFAULT '',
    warehouse_code TEXT DEFAULT '9005',
    customer_name TEXT DEFAULT '',
    customer_phone TEXT DEFAULT '',
    address TEXT DEFAULT '',
    carrier TEXT DEFAULT '',
    driver_name TEXT DEFAULT '',
    driver_phone TEXT DEFAULT '',
    vehicle_plate TEXT DEFAULT '',
    install_mode TEXT DEFAULT 'Kỹ thuật Benom lắp đặt',
    ktv1_name TEXT DEFAULT '',
    ktv1_code TEXT DEFAULT '',
    ktv2_name TEXT DEFAULT '',
    ktv2_code TEXT DEFAULT '',
    ktvs_json TEXT DEFAULT '[]',
    check_1 INTEGER DEFAULT 1,
    check_2 INTEGER DEFAULT 1,
    check_3 INTEGER DEFAULT 1,
    check_4 INTEGER DEFAULT 1,
    issue_note TEXT DEFAULT '',
    due_date TEXT DEFAULT '',
    signature_data TEXT DEFAULT '',
    photos_json TEXT DEFAULT '[]',
    csat_rating INTEGER DEFAULT 0,
    csat_comment TEXT DEFAULT '',
    status TEXT DEFAULT 'Pending',
    created_at TEXT DEFAULT (datetime('now', '+7 hours'))
  )`,
  `CREATE TABLE IF NOT EXISTS warranty_tickets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ticket_no TEXT UNIQUE NOT NULL,
    created_at TEXT DEFAULT (datetime('now', '+7 hours')),
    invoice_no TEXT DEFAULT '',
    handover_no TEXT DEFAULT '',
    customer_name TEXT DEFAULT '',
    customer_phone TEXT DEFAULT '',
    address TEXT DEFAULT '',
    barcode TEXT DEFAULT '',
    product_name TEXT DEFAULT '',
    channel TEXT DEFAULT 'Zalo OA',
    issue_desc TEXT DEFAULT '',
    service_level TEXT DEFAULT 'C1',
    is_in_warranty INTEGER DEFAULT 1,
    fee_service REAL DEFAULT 0,
    fee_parts REAL DEFAULT 0,
    fee_ship REAL DEFAULT 0,
    ktv_assigned TEXT DEFAULT '',
    status TEXT DEFAULT 'New',
    sla_respond_at TEXT DEFAULT '',
    sla_assess_at TEXT DEFAULT '',
    sla_resolve_at TEXT DEFAULT '',
    responded_at TEXT DEFAULT '',
    resolved_at TEXT DEFAULT '',
    bm03_no TEXT DEFAULT '',
    bm04_no TEXT DEFAULT '',
    resolution_note TEXT DEFAULT ''
  )`,
  `CREATE TABLE IF NOT EXISTS qc_factory_returns (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    supplier_name TEXT NOT NULL,
    barcode TEXT DEFAULT '',
    product_name TEXT NOT NULL,
    issue TEXT DEFAULT '',
    defective_qty INTEGER DEFAULT 0,
    sold_qty INTEGER DEFAULT 0,
    stock_qty INTEGER DEFAULT 0,
    defect_rate REAL DEFAULT 0,
    action TEXT DEFAULT 'Back to factory',
    est_out TEXT DEFAULT '',
    est_in TEXT DEFAULT '',
    ref_xk_no TEXT DEFAULT '',
    ref_nk_no TEXT DEFAULT '',
    status TEXT DEFAULT 'Open'
  )`,
  `CREATE TABLE IF NOT EXISTS erp_snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    target_month TEXT NOT NULL,
    store_code TEXT NOT NULL,
    barcode TEXT NOT NULL,
    product_name TEXT DEFAULT '',
    supplier_code TEXT DEFAULT '',
    open_qty REAL DEFAULT 0,
    income_qty REAL DEFAULT 0,
    sales_qty REAL DEFAULT 0,
    sales_amt REAL DEFAULT 0,
    cogs REAL DEFAULT 0,
    movement_qty REAL DEFAULT 0,
    return_qty REAL DEFAULT 0,
    adj_qty REAL DEFAULT 0,
    close_qty REAL DEFAULT 0,
    close_cst REAL DEFAULT 0,
    loss_qty REAL DEFAULT 0,
    discard_cst REAL DEFAULT 0,
    theft_cst REAL DEFAULT 0,
    loss_cst REAL DEFAULT 0,
    gp_amt_net REAL DEFAULT 0,
    category_code TEXT DEFAULT '',
    layer1 TEXT DEFAULT '',
    layer2 TEXT DEFAULT '',
    layer3 TEXT DEFAULT '',
    layer4 TEXT DEFAULT ''
  )`,
  `CREATE INDEX IF NOT EXISTS idx_erp_month_store ON erp_snapshots(target_month, store_code)`,
  `CREATE INDEX IF NOT EXISTS idx_erp_barcode ON erp_snapshots(barcode)`,
  `CREATE TABLE IF NOT EXISTS stock_aging_snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    report_month TEXT NOT NULL,
    store_code TEXT NOT NULL,
    category_code TEXT NOT NULL,
    layer1 TEXT DEFAULT '',
    layer2 TEXT DEFAULT '',
    layer3 TEXT DEFAULT '',
    layer4 TEXT DEFAULT '',
    close_qty REAL DEFAULT 0,
    close_cst REAL DEFAULT 0,
    qty_le3 REAL DEFAULT 0,
    qty_4_6 REAL DEFAULT 0,
    qty_le6 REAL DEFAULT 0,
    qty_7_12 REAL DEFAULT 0,
    qty_13_24 REAL DEFAULT 0,
    qty_25_36 REAL DEFAULT 0,
    qty_gt36 REAL DEFAULT 0,
    amt_le3 REAL DEFAULT 0,
    amt_4_6 REAL DEFAULT 0,
    amt_le6 REAL DEFAULT 0,
    amt_7_12 REAL DEFAULT 0,
    amt_13_24 REAL DEFAULT 0,
    amt_25_36 REAL DEFAULT 0,
    amt_gt36 REAL DEFAULT 0,
    source TEXT DEFAULT 'imported',
    updated_at TEXT DEFAULT (datetime('now', '+7 hours')),
    UNIQUE(report_month, store_code, category_code)
  )`,
  `CREATE TABLE IF NOT EXISTS stock_aging_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    report_month TEXT NOT NULL,
    store_code TEXT NOT NULL,
    barcode TEXT NOT NULL,
    product_name TEXT DEFAULT '',
    category_code TEXT DEFAULT '',
    layer1 TEXT DEFAULT '',
    close_qty REAL DEFAULT 0,
    close_cst REAL DEFAULT 0,
    qty_le3 REAL DEFAULT 0,
    qty_4_6 REAL DEFAULT 0,
    qty_le6 REAL DEFAULT 0,
    qty_7_12 REAL DEFAULT 0,
    qty_13_24 REAL DEFAULT 0,
    qty_25_36 REAL DEFAULT 0,
    qty_gt36 REAL DEFAULT 0,
    amt_le3 REAL DEFAULT 0,
    amt_4_6 REAL DEFAULT 0,
    amt_le6 REAL DEFAULT 0,
    amt_7_12 REAL DEFAULT 0,
    amt_13_24 REAL DEFAULT 0,
    amt_25_36 REAL DEFAULT 0,
    amt_gt36 REAL DEFAULT 0,
    buckets_json TEXT DEFAULT '{}',
    source TEXT DEFAULT 'imported',
    updated_at TEXT DEFAULT (datetime('now', '+7 hours')),
    UNIQUE(report_month, store_code, barcode)
  )`,
  `CREATE TABLE IF NOT EXISTS erp_purchase_receipts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    store_code TEXT NOT NULL,
    slip_no TEXT NOT NULL,
    line_no INTEGER DEFAULT 1,
    division TEXT DEFAULT 'Normal',
    purchased_date TEXT NOT NULL,
    po_no TEXT DEFAULT '',
    order_date TEXT DEFAULT '',
    supplier_code TEXT DEFAULT '',
    supplier_name TEXT DEFAULT '',
    barcode TEXT NOT NULL,
    item_name TEXT DEFAULT '',
    qty REAL DEFAULT 0,
    unit_price REAL DEFAULT 0,
    amount REAL DEFAULT 0,
    updated_at TEXT DEFAULT (datetime('now', '+7 hours')),
    UNIQUE(store_code, slip_no, line_no, barcode)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_aging_snap_month_store ON stock_aging_snapshots(report_month, store_code)`,
  `CREATE INDEX IF NOT EXISTS idx_aging_items_month_store ON stock_aging_items(report_month, store_code)`,
  `CREATE INDEX IF NOT EXISTS idx_aging_items_barcode ON stock_aging_items(barcode)`,
  `CREATE INDEX IF NOT EXISTS idx_purchase_receipts_bc_store ON erp_purchase_receipts(barcode, store_code, purchased_date DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_purchase_receipts_po ON erp_purchase_receipts(po_no)`,
  `CREATE TABLE IF NOT EXISTS support_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    log_date TEXT NOT NULL,
    staff_name TEXT DEFAULT 'Trần Anh Tuyến',
    category TEXT NOT NULL,
    location TEXT DEFAULT '',
    hours REAL DEFAULT 0,
    notes TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now', '+7 hours'))
  )`,
  `CREATE TABLE IF NOT EXISTS product_guides (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    product_line TEXT DEFAULT '',
    guide_type TEXT DEFAULT 'HDLR',
    content_md TEXT NOT NULL,
    handle TEXT DEFAULT '',
    source_url TEXT DEFAULT '',
    barcodes_json TEXT DEFAULT '[]',
    images_json TEXT DEFAULT '[]'
  )`,
  `CREATE TABLE IF NOT EXISTS pos_slips (
    slip_no TEXT PRIMARY KEY,
    sales_month TEXT NOT NULL,
    sales_day TEXT DEFAULT '',
    store_code TEXT DEFAULT '3001',
    delivery_cust_pay REAL DEFAULT 0,
    install_cust_pay REAL DEFAULT 0,
    net_sales_excl_tax REAL DEFAULT 0,
    gross_sales_incl_tax REAL DEFAULT 0,
    has_furniture INTEGER DEFAULT 0,
    items_summary TEXT DEFAULT ''
  )`,
  `CREATE INDEX IF NOT EXISTS idx_pos_slips_month ON pos_slips(sales_month)`,
  `CREATE TABLE IF NOT EXISTS delivery_tracking (
    slip_no TEXT PRIMARY KEY,
    sales_month TEXT NOT NULL,
    sales_day TEXT DEFAULT '',
    store_code TEXT DEFAULT '3001',
    delivery_cust_pay REAL DEFAULT 0,
    install_cust_pay REAL DEFAULT 0,
    fee_3pl REAL DEFAULT 0,
    net_sales_excl_tax REAL DEFAULT 0,
    carrier_3pl TEXT DEFAULT '',
    area TEXT DEFAULT 'HCM',
    note TEXT DEFAULT '',
    items_summary TEXT DEFAULT '',
    merged_into TEXT DEFAULT '',
    updated_at TEXT DEFAULT (datetime('now', '+7 hours'))
  )`,
  `CREATE TABLE IF NOT EXISTS bm03_inspections (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    doc_no TEXT UNIQUE NOT NULL,
    doc_date TEXT DEFAULT '',
    ticket_id INTEGER,
    ticket_no TEXT DEFAULT '',
    invoice_no TEXT DEFAULT '',
    handover_no TEXT DEFAULT '',
    location TEXT DEFAULT 'Nhà khách hàng',
    tech_name TEXT DEFAULT '',
    wh_rep TEXT DEFAULT '',
    customer_name TEXT DEFAULT '',
    customer_phone TEXT DEFAULT '',
    barcode TEXT DEFAULT '',
    product_name TEXT DEFAULT '',
    qty REAL DEFAULT 1,
    receive_date TEXT DEFAULT '',
    packaging_state TEXT DEFAULT 'Bao bì gốc',
    damage_types_json TEXT DEFAULT '[]',
    damage_other TEXT DEFAULT '',
    root_cause TEXT DEFAULT 'Lỗi NSX/NCC',
    customer_resolution TEXT DEFAULT 'Đổi mới 1-1',
    replacement_code TEXT DEFAULT '',
    appointment_date TEXT DEFAULT '',
    refund_amount REAL DEFAULT 0,
    warehouse_disposition TEXT DEFAULT 'Nhập DC 9005 claim NCC',
    inv_adj_code TEXT DEFAULT '',
    photos_json TEXT DEFAULT '[]',
    signature_data TEXT DEFAULT '',
    status TEXT DEFAULT 'Open',
    created_at TEXT DEFAULT (datetime('now', '+7 hours'))
  )`,
  `CREATE TABLE IF NOT EXISTS bm04_incidents (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    doc_no TEXT UNIQUE NOT NULL,
    doc_date TEXT DEFAULT '',
    location TEXT DEFAULT 'Kho DC 9005',
    ticket_id INTEGER,
    ticket_no TEXT DEFAULT '',
    invoice_no TEXT DEFAULT '',
    carrier TEXT DEFAULT 'Ahamove',
    awb_no TEXT DEFAULT '',
    route TEXT DEFAULT '',
    vehicle_plate TEXT DEFAULT '',
    driver_name TEXT DEFAULT '',
    driver_phone TEXT DEFAULT '',
    driver_cccd TEXT DEFAULT '',
    packaging_checks_json TEXT DEFAULT '[]',
    evidence_checks_json TEXT DEFAULT '[]',
    cause_assessment TEXT DEFAULT 'Chằng buộc sai quy cách/va đập',
    items_json TEXT DEFAULT '[]',
    goods_disposition TEXT DEFAULT 'Tạm giữ tại DC 9005 cách ly',
    claim_amount REAL DEFAULT 0,
    claim_deadline_at TEXT DEFAULT '',
    claim_status TEXT DEFAULT 'Open',
    photos_json TEXT DEFAULT '[]',
    driver_signature_data TEXT DEFAULT '',
    notes TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now', '+7 hours'))
  )`,
  `CREATE TABLE IF NOT EXISTS allowance_locks (
    month_ym TEXT PRIMARY KEY,
    locked_by TEXT NOT NULL,
    locked_at TEXT NOT NULL,
    grand_total REAL DEFAULT 0,
    order_count INTEGER DEFAULT 0,
    snapshot_json TEXT DEFAULT '{}',
    notes TEXT DEFAULT ''
  )`,
  `CREATE TABLE IF NOT EXISTS audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT NOT NULL,
    user_id INTEGER,
    user_email TEXT DEFAULT '',
    user_name TEXT DEFAULT '',
    user_role TEXT DEFAULT '',
    action TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id TEXT DEFAULT '',
    summary TEXT DEFAULT '',
    before_json TEXT DEFAULT '',
    after_json TEXT DEFAULT ''
  )`,
  `CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_logs(entity_type)`,
  `CREATE INDEX IF NOT EXISTS idx_audit_action ON audit_logs(action, id DESC)`,
  `CREATE TABLE IF NOT EXISTS spare_parts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    category TEXT DEFAULT 'Ngũ kim liên kết',
    unit TEXT DEFAULT 'Bộ',
    stock_qty REAL DEFAULT 0,
    min_stock REAL DEFAULT 10,
    location TEXT DEFAULT 'Kho Store 3001 / Túi đồ KTV',
    notes TEXT DEFAULT '',
    updated_at TEXT DEFAULT (datetime('now', '+7 hours'))
  )`,
  `CREATE TABLE IF NOT EXISTS spare_part_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    part_id INTEGER NOT NULL,
    part_code TEXT DEFAULT '',
    part_name TEXT DEFAULT '',
    tx_type TEXT NOT NULL,
    qty REAL NOT NULL,
    staff_name TEXT DEFAULT '',
    ref_doc TEXT DEFAULT '',
    notes TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now', '+7 hours'))
  )`,
  `CREATE TABLE IF NOT EXISTS shipping_tariffs (
    id TEXT PRIMARY KEY,
    config_json TEXT NOT NULL,
    updated_by TEXT DEFAULT '',
    updated_at TEXT DEFAULT (datetime('now', '+7 hours'))
  )`,
  `CREATE TABLE IF NOT EXISTS purchase_orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    po_no TEXT UNIQUE NOT NULL,
    revision_no INTEGER DEFAULT 1,
    po_date TEXT DEFAULT '',
    po_category TEXT DEFAULT 'FACTORY',
    contract_no TEXT DEFAULT '',
    supplier_code TEXT DEFAULT '',
    supplier_name TEXT NOT NULL,
    vendor_legal_name TEXT DEFAULT '',
    vendor_tax_code TEXT DEFAULT '',
    vendor_address TEXT DEFAULT '',
    vendor_bank_account TEXT DEFAULT '',
    vendor_bank_name TEXT DEFAULT '',
    vendor_contact TEXT DEFAULT '',
    ship_to_warehouse TEXT DEFAULT '3001',
    ship_to_address TEXT DEFAULT '',
    delivery_schedule TEXT DEFAULT '',
    final_inspection_date TEXT DEFAULT '',
    vat_rate REAL DEFAULT 8,
    subtotal REAL DEFAULT 0,
    vat_amount REAL DEFAULT 0,
    total_after_vat REAL DEFAULT 0,
    payment_mode TEXT DEFAULT '50_50',
    deposit_pct REAL DEFAULT 50,
    deposit_amount REAL DEFAULT 0,
    deposit_paid INTEGER DEFAULT 0,
    deposit_paid_date TEXT DEFAULT '',
    balance_amount REAL DEFAULT 0,
    balance_paid INTEGER DEFAULT 0,
    balance_paid_date TEXT DEFAULT '',
    payment_terms_note TEXT DEFAULT '',
    status TEXT DEFAULT 'Draft',
    ref_nk_slip_no TEXT DEFAULT '',
    notes TEXT DEFAULT '',
    created_by TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now', '+7 hours')),
    updated_at TEXT DEFAULT (datetime('now', '+7 hours'))
  )`,
  `CREATE TABLE IF NOT EXISTS purchase_order_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    po_id INTEGER NOT NULL,
    product_code TEXT DEFAULT '',
    barcode TEXT DEFAULT '',
    product_name TEXT NOT NULL,
    image_url TEXT DEFAULT '',
    unit TEXT DEFAULT 'Cái',
    qty REAL DEFAULT 1,
    received_qty REAL DEFAULT 0,
    unit_price REAL DEFAULT 0,
    line_total REAL DEFAULT 0,
    remark TEXT DEFAULT ''
  )`,
  `CREATE TABLE IF NOT EXISTS customer_insights (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    invoice_no TEXT UNIQUE NOT NULL,
    journey_date TEXT DEFAULT '',
    w_who TEXT DEFAULT '',
    w_what TEXT DEFAULT '',
    w_where TEXT DEFAULT '',
    w_why TEXT DEFAULT '',
    w_how TEXT DEFAULT '',
    ci_demographics TEXT DEFAULT '',
    ci_occupation TEXT DEFAULT '',
    ci_buying_behavior TEXT DEFAULT '',
    ci_space_function TEXT DEFAULT '',
    ci_product_review TEXT DEFAULT '',
    journey_outcome TEXT DEFAULT 'smooth',
    friction_tags_json TEXT DEFAULT '[]',
    acquisition_channel TEXT DEFAULT '',
    housing_type TEXT DEFAULT '',
    customer_segment TEXT DEFAULT '',
    decision_driver TEXT DEFAULT '',
    sentiment_score INTEGER DEFAULT 5,
    upsell_potential TEXT DEFAULT '',
    sales_followup_status TEXT DEFAULT 'pending',
    sales_followup_note TEXT DEFAULT '',
    customer_gender TEXT DEFAULT '',
    customer_age_group TEXT DEFAULT '',
    customer_nationality TEXT DEFAULT '',
    purchase_frequency TEXT DEFAULT '',
    budget_tier TEXT DEFAULT '',
    interior_style TEXT DEFAULT '',
    competitor_considered TEXT DEFAULT '',
    post_purchase_feedback_json TEXT DEFAULT '',
    recorded_by TEXT DEFAULT '',
    source TEXT DEFAULT 'manual',
    updated_at TEXT DEFAULT (datetime('now', '+7 hours'))
  )`,
  // Performance indexes for Turso Cloud & Local SQLite (eliminates full-table scans on joins & filters)
  `CREATE INDEX IF NOT EXISTS idx_po_date_id ON purchase_orders(po_date DESC, id DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_po_supplier ON purchase_orders(supplier_name)`,
  `CREATE INDEX IF NOT EXISTS idx_po_status ON purchase_orders(status, po_category)`,
  `CREATE INDEX IF NOT EXISTS idx_po_items_po ON purchase_order_items(po_id)`,
  `CREATE INDEX IF NOT EXISTS idx_erp_store_month_bc ON erp_snapshots(store_code, target_month, barcode)`,
  `CREATE INDEX IF NOT EXISTS idx_orders_invoice ON orders(invoice_no)`,
  `CREATE INDEX IF NOT EXISTS idx_orders_date_id ON orders(order_date DESC, id DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_orders_delivery_date ON orders(delivery_date)`,
  `CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items(order_id)`,
  `CREATE INDEX IF NOT EXISTS idx_handovers_invoice ON handovers(invoice_no)`,
  `CREATE INDEX IF NOT EXISTS idx_handovers_order ON handovers(order_id)`,
  `CREATE INDEX IF NOT EXISTS idx_handovers_doctype ON handovers(doc_type, status)`,
  `CREATE INDEX IF NOT EXISTS idx_slips_type_date ON warehouse_slips(slip_type, slip_date DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_slips_ref_invoice ON warehouse_slips(ref_invoice)`,
  `CREATE INDEX IF NOT EXISTS idx_slip_items_slip ON warehouse_slip_items(slip_id)`,
  `CREATE INDEX IF NOT EXISTS idx_warranty_invoice ON warranty_tickets(invoice_no)`,
  `CREATE INDEX IF NOT EXISTS idx_products_type_top ON products(item_type, is_top_50 DESC, net_weight_g DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_spare_part_logs_part ON spare_part_logs(part_id, id DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_product_guides_line ON product_guides(product_line)`,
  `CREATE INDEX IF NOT EXISTS idx_orders_active_sort ON orders(status, merged_into_order_id, order_date DESC, id DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_orders_install_status ON orders(require_install, status, delivery_date)`,
  `CREATE INDEX IF NOT EXISTS idx_delivery_month_day ON delivery_tracking(sales_month, sales_day DESC, slip_no DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_bm03_ticket ON bm03_inspections(ticket_id)`,
  `CREATE INDEX IF NOT EXISTS idx_bm03_invoice ON bm03_inspections(invoice_no)`,
  `CREATE INDEX IF NOT EXISTS idx_bm04_ticket ON bm04_incidents(ticket_id)`,
  `CREATE INDEX IF NOT EXISTS idx_bm04_invoice ON bm04_incidents(invoice_no)`,
  `CREATE INDEX IF NOT EXISTS idx_qc_status ON qc_factory_returns(status)`,
  `CREATE INDEX IF NOT EXISTS idx_warranty_status ON warranty_tickets(status)`,
  `CREATE INDEX IF NOT EXISTS idx_slips_ref_po ON warehouse_slips(ref_po)`,
  `CREATE INDEX IF NOT EXISTS idx_po_ref_nk ON purchase_orders(ref_nk_slip_no)`,
  `CREATE INDEX IF NOT EXISTS idx_ci_invoice ON customer_insights(invoice_no)`,
  `CREATE INDEX IF NOT EXISTS idx_ci_outcome ON customer_insights(journey_outcome, sales_followup_status)`,
  `CREATE INDEX IF NOT EXISTS idx_ci_date ON customer_insights(journey_date DESC, id DESC)`,
  `CREATE TABLE IF NOT EXISTS pos_weekly_sales (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    store_code TEXT DEFAULT '3001',
    week_key TEXT NOT NULL,
    week_start TEXT DEFAULT '',
    sales_month TEXT NOT NULL,
    barcode TEXT NOT NULL,
    qty REAL DEFAULT 0,
    sales_amt REAL DEFAULT 0,
    sales_incl REAL DEFAULT 0,
    discount_amt REAL DEFAULT 0,
    cogs REAL DEFAULT 0,
    UNIQUE(store_code, week_key, barcode)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_pos_weekly_week ON pos_weekly_sales(store_code, week_key)`,
  `CREATE INDEX IF NOT EXISTS idx_pos_weekly_bc ON pos_weekly_sales(barcode)`,
  `CREATE INDEX IF NOT EXISTS idx_pos_weekly_month ON pos_weekly_sales(sales_month)`,
  `CREATE TABLE IF NOT EXISTS pos_receipts (
    slip_no TEXT PRIMARY KEY,
    store_code TEXT DEFAULT '3001',
    pos_terminal TEXT DEFAULT '',
    trading_dt TEXT NOT NULL,
    sales_date TEXT NOT NULL,
    sales_month TEXT NOT NULL,
    hour INTEGER DEFAULT 0,
    slip_div TEXT DEFAULT 'Sales',
    div_type TEXT DEFAULT 'Sales',
    items REAL DEFAULT 0,
    net_sales_incl REAL DEFAULT 0,
    disc_on_total REAL DEFAULT 0,
    disc_pct REAL DEFAULT 0,
    sales_staff TEXT DEFAULT '',
    approver TEXT DEFAULT '',
    reason_tran_void TEXT DEFAULT '',
    reason_subtotal_disc TEXT DEFAULT '',
    reason_hold TEXT DEFAULT '',
    reason_return TEXT DEFAULT '',
    reason_delete TEXT DEFAULT '',
    rounding_adjust REAL DEFAULT 0,
    adjusted_total REAL DEFAULT 0,
    cash REAL DEFAULT 0,
    credit REAL DEFAULT 0,
    receivable REAL DEFAULT 0,
    vnpay REAL DEFAULT 0,
    bank REAL DEFAULT 0,
    momo REAL DEFAULT 0,
    change_voucher REAL DEFAULT 0,
    excess_voucher REAL DEFAULT 0,
    ec_order_no TEXT DEFAULT '',
    updated_at TEXT DEFAULT (datetime('now', '+7 hours'))
  )`,
  `CREATE INDEX IF NOT EXISTS idx_pos_rcpt_month ON pos_receipts(sales_month, div_type)`,
  `CREATE INDEX IF NOT EXISTS idx_pos_rcpt_date ON pos_receipts(sales_date, div_type)`,
  `CREATE INDEX IF NOT EXISTS idx_pos_rcpt_staff ON pos_receipts(sales_staff)`,
  `CREATE INDEX IF NOT EXISTS idx_pos_rcpt_pos ON pos_receipts(pos_terminal)`,
  `CREATE TABLE IF NOT EXISTS layer1_monthly_sales (
    store_code TEXT DEFAULT '3001',
    sales_month TEXT NOT NULL,
    layer1 TEXT NOT NULL,
    customer INTEGER DEFAULT 0,
    gross_incl REAL DEFAULT 0,
    discount REAL DEFAULT 0,
    net_incl REAL DEFAULT 0,
    vat REAL DEFAULT 0,
    net_excl REAL DEFAULT 0,
    qty REAL DEFAULT 0,
    yearly_customer INTEGER DEFAULT 0,
    yearly_sales_incl REAL DEFAULT 0,
    yearly_net_incl REAL DEFAULT 0,
    yearly_pi REAL DEFAULT 0,
    PRIMARY KEY (store_code, sales_month, layer1)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_layer1_month ON layer1_monthly_sales(store_code, sales_month)`,
  `CREATE TABLE IF NOT EXISTS monthly_gp_adjustments (
    month_ym TEXT PRIMARY KEY,
    claimback_amt REAL DEFAULT 0,
    note TEXT DEFAULT '',
    updated_by TEXT DEFAULT '',
    updated_at TEXT DEFAULT (datetime('now', '+7 hours'))
  )`,
  `CREATE INDEX IF NOT EXISTS idx_pos_slips_month ON pos_slips(sales_month, sales_day DESC)`,
  // ─── benom hub 2.2: Product Develop (AP/Contracts, Clearance RACI #5, NPD RACI #1, QC Lot AQL) ───
  `CREATE TABLE IF NOT EXISTS payment_terms (
    code TEXT PRIMARY KEY,
    payment_type TEXT DEFAULT '1 TIME',
    p1_pct REAL DEFAULT 100,
    p1_days INTEGER DEFAULT 30,
    p1_condition TEXT DEFAULT 'END OF MONTH OF GOODS RECEIVED',
    p1_vn TEXT DEFAULT '',
    p1_en TEXT DEFAULT '',
    p2_pct REAL DEFAULT 0,
    p2_days INTEGER DEFAULT 0,
    p2_condition TEXT DEFAULT '',
    p2_vn TEXT DEFAULT '',
    p2_en TEXT DEFAULT '',
    updated_at TEXT DEFAULT (datetime('now', '+7 hours'))
  )`,
  `CREATE TABLE IF NOT EXISTS po_payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    po_id INTEGER,
    po_no TEXT DEFAULT '',
    supplier_code TEXT DEFAULT '',
    supplier_name TEXT NOT NULL,
    payment_stage TEXT DEFAULT 'Đặt cọc (Deposit)',
    amount_vnd REAL DEFAULT 0,
    due_date TEXT DEFAULT '',
    paid_date TEXT DEFAULT '',
    status TEXT DEFAULT 'Pending',
    docs_complete INTEGER DEFAULT 0,
    invoice_ref TEXT DEFAULT '',
    drive_url TEXT DEFAULT '',
    notes TEXT DEFAULT '',
    created_by TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now', '+7 hours')),
    updated_at TEXT DEFAULT (datetime('now', '+7 hours'))
  )`,
  `CREATE INDEX IF NOT EXISTS idx_po_payments_po ON po_payments(po_id, po_no)`,
  `CREATE INDEX IF NOT EXISTS idx_po_payments_due ON po_payments(status, due_date)`,
  `CREATE TABLE IF NOT EXISTS partner_contracts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    partner_code TEXT DEFAULT '',
    partner_name TEXT NOT NULL,
    contract_no TEXT DEFAULT '',
    contract_type TEXT DEFAULT 'Hợp đồng mua bán',
    signed_date TEXT DEFAULT '',
    effective_date TEXT DEFAULT '',
    expiry_date TEXT DEFAULT '',
    status TEXT DEFAULT 'Active',
    payment_terms TEXT DEFAULT '',
    drive_url TEXT DEFAULT '',
    product_category TEXT DEFAULT '',
    compliance_docs TEXT DEFAULT '',
    compliance_status TEXT DEFAULT 'Pending',
    po_gate_required INTEGER DEFAULT 0,
    notes TEXT DEFAULT '',
    created_by TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now', '+7 hours')),
    updated_at TEXT DEFAULT (datetime('now', '+7 hours'))
  )`,
  `CREATE INDEX IF NOT EXISTS idx_partner_contracts_code ON partner_contracts(partner_code, partner_name)`,
  `CREATE INDEX IF NOT EXISTS idx_partner_contracts_expiry ON partner_contracts(status, expiry_date)`,
  `CREATE TABLE IF NOT EXISTS clearance_proposals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    proposal_no TEXT UNIQUE NOT NULL,
    title TEXT DEFAULT '',
    barcode TEXT DEFAULT '',
    product_name TEXT NOT NULL,
    supplier_name TEXT DEFAULT '',
    stock_3001 REAL DEFAULT 0,
    stock_9005 REAL DEFAULT 0,
    cost_price REAL DEFAULT 0,
    retail_price REAL DEFAULT 0,
    proposed_discount_pct REAL DEFAULT 20,
    proposed_price REAL DEFAULT 0,
    projected_margin_pct REAL DEFAULT 0,
    tied_capital_vnd REAL DEFAULT 0,
    source_reason TEXT DEFAULT 'Aging > 6M',
    mkt_action TEXT DEFAULT '',
    store_action TEXT DEFAULT '',
    status TEXT DEFAULT 'Pending Approval',
    proposed_by TEXT DEFAULT '',
    approved_by TEXT DEFAULT '',
    approved_at TEXT DEFAULT '',
    approval_note TEXT DEFAULT '',
    start_date TEXT DEFAULT '',
    end_date TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now', '+7 hours')),
    updated_at TEXT DEFAULT (datetime('now', '+7 hours'))
  )`,
  `CREATE INDEX IF NOT EXISTS idx_clearance_status ON clearance_proposals(status, id DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_clearance_barcode ON clearance_proposals(barcode)`,
  `CREATE TABLE IF NOT EXISTS npd_projects (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_code TEXT UNIQUE NOT NULL,
    product_name TEXT NOT NULL,
    product_name_en TEXT DEFAULT '',
    collection_name TEXT DEFAULT '',
    category TEXT DEFAULT '',
    product_type TEXT DEFAULT 'Hàng sản xuất',
    supplier_code TEXT DEFAULT '',
    supplier_name TEXT DEFAULT '',
    stage TEXT DEFAULT 'CONCEPT',
    sample_rounds INTEGER DEFAULT 0,
    target_cogs REAL DEFAULT 0,
    target_retail REAL DEFAULT 0,
    target_margin_pct REAL DEFAULT 0,
    target_launch_date TEXT DEFAULT '',
    owner_pd TEXT DEFAULT '',
    owner_design TEXT DEFAULT '',
    owner_packaging TEXT DEFAULT '',
    owner_qc TEXT DEFAULT '',
    cmf_notes TEXT DEFAULT '',
    drawing_url TEXT DEFAULT '',
    dieline_url TEXT DEFAULT '',
    box_w_cm REAL DEFAULT 0,
    box_d_cm REAL DEFAULT 0,
    box_h_cm REAL DEFAULT 0,
    net_weight_g REAL DEFAULT 0,
    max_stack REAL DEFAULT 1,
    qc_sample_status TEXT DEFAULT 'Pending',
    converted_barcode TEXT DEFAULT '',
    converted_po_no TEXT DEFAULT '',
    notes TEXT DEFAULT '',
    created_by TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now', '+7 hours')),
    updated_at TEXT DEFAULT (datetime('now', '+7 hours'))
  )`,
  `CREATE INDEX IF NOT EXISTS idx_npd_stage ON npd_projects(stage, target_launch_date)`,
  `CREATE TABLE IF NOT EXISTS qc_lot_inspections (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    inspection_no TEXT UNIQUE NOT NULL,
    po_id INTEGER,
    po_no TEXT DEFAULT '',
    supplier_code TEXT DEFAULT '',
    supplier_name TEXT NOT NULL,
    barcode TEXT DEFAULT '',
    product_name TEXT NOT NULL,
    inspection_type TEXT DEFAULT 'Final',
    inspection_date TEXT DEFAULT '',
    inspector_name TEXT DEFAULT '',
    lot_qty REAL DEFAULT 0,
    sample_qty REAL DEFAULT 0,
    defect_qty REAL DEFAULT 0,
    defect_rate_pct REAL DEFAULT 0,
    aql_threshold_pct REAL DEFAULT 1.0,
    result TEXT DEFAULT 'Pass',
    defect_summary TEXT DEFAULT '',
    capa_required INTEGER DEFAULT 0,
    capa_action TEXT DEFAULT '',
    capa_due_date TEXT DEFAULT '',
    capa_status TEXT DEFAULT 'None',
    capa_closed_at TEXT DEFAULT '',
    report_url TEXT DEFAULT '',
    notes TEXT DEFAULT '',
    created_by TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now', '+7 hours')),
    updated_at TEXT DEFAULT (datetime('now', '+7 hours'))
  )`,
  `CREATE INDEX IF NOT EXISTS idx_qcl_po ON qc_lot_inspections(po_no, inspection_date DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_qcl_capa ON qc_lot_inspections(capa_status, result)`,
  // ─── Store 1001 (Aeon Mall Bình Tân Pop-up) Pivot Scan Baseline ───
  `CREATE TABLE IF NOT EXISTS store_1001_stock (
    barcode TEXT PRIMARY KEY,
    product_name TEXT DEFAULT '',
    scan_qty INTEGER NOT NULL DEFAULT 0,
    scan_date TEXT DEFAULT '',
    note TEXT DEFAULT '',
    updated_by TEXT DEFAULT '',
    updated_at TEXT DEFAULT (datetime('now', '+7 hours'))
  )`,
  `CREATE INDEX IF NOT EXISTS idx_s1001_updated ON store_1001_stock(updated_at DESC)`,
  // ─── benom hub 2.4: Staff Sales KPIs, Order Channel & Sales Rep Tracking ───
  `CREATE TABLE IF NOT EXISTS staff_sales_kpis (
    sales_month TEXT NOT NULL,
    staff_name TEXT NOT NULL,
    kpi_target_excl REAL NOT NULL DEFAULT 0,
    note TEXT DEFAULT '',
    updated_by TEXT DEFAULT '',
    updated_at TEXT DEFAULT (datetime('now', '+7 hours')),
    PRIMARY KEY (sales_month, staff_name)
  )`,
  `CREATE TABLE IF NOT EXISTS order_meta_overrides (
    slip_no TEXT PRIMARY KEY,
    channel TEXT NOT NULL DEFAULT 'Offline',
    online_platform TEXT DEFAULT '',
    sales_care_staff TEXT DEFAULT '',
    order_type_override TEXT DEFAULT '',
    note TEXT DEFAULT '',
    updated_by TEXT DEFAULT '',
    updated_at TEXT DEFAULT (datetime('now', '+7 hours'))
  )`,
  `CREATE INDEX IF NOT EXISTS idx_omo_channel ON order_meta_overrides(channel, online_platform)`,
  `CREATE INDEX IF NOT EXISTS idx_omo_staff ON order_meta_overrides(sales_care_staff)`,
  `CREATE TABLE IF NOT EXISTS sales_channels (
    name TEXT PRIMARY KEY,
    sort_order INTEGER DEFAULT 10,
    created_by TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now', '+7 hours'))
  )`,
  // ─── benom hub 2.5: Sales Staff Bonus & Allowance Policy (BEN-SAL-Bonus-v1.0) ───
  `CREATE TABLE IF NOT EXISTS sales_bonus_periods (
    sales_month TEXT PRIMARY KEY,
    doc_code TEXT DEFAULT 'BEN-SAL-Bonus-v1.0',
    revenue_cap_excl REAL DEFAULT 1000000000,
    store_growth_min_pct REAL DEFAULT 110,
    store_rev_mode TEXT DEFAULT 'benom',
    store_rev_this_excl REAL DEFAULT 0,
    store_rev_last_excl REAL DEFAULT 0,
    benom_target_excl REAL DEFAULT 400000000,
    benom_rev_override_excl REAL DEFAULT NULL,
    tier_35m_reward REAL DEFAULT 500000,
    brand_manager_name TEXT DEFAULT 'Trần Thị Quỳnh Nhi',
    prepared_by_name TEXT DEFAULT 'Bùi Phạm Thanh Xuân',
    status TEXT DEFAULT 'Draft',
    locked INTEGER DEFAULT 0,
    locked_by TEXT DEFAULT '',
    locked_at TEXT DEFAULT '',
    approved_by TEXT DEFAULT '',
    approved_at TEXT DEFAULT '',
    paid_at TEXT DEFAULT '',
    notes TEXT DEFAULT '',
    updated_by TEXT DEFAULT '',
    updated_at TEXT DEFAULT (datetime('now', '+7 hours'))
  )`,
  `CREATE TABLE IF NOT EXISTS sales_bonus_staff (
    sales_month TEXT NOT NULL,
    emp_code TEXT NOT NULL,
    full_name TEXT NOT NULL,
    role_title TEXT DEFAULT '',
    department TEXT DEFAULT '',
    team_group TEXT DEFAULT 'STORE',
    pos_alias TEXT DEFAULT '',
    is_official INTEGER DEFAULT 1,
    no_discipline INTEGER DEFAULT 1,
    still_working INTEGER DEFAULT 1,
    manual_adj_vnd REAL DEFAULT 0,
    adj_reason TEXT DEFAULT '',
    emp_signed INTEGER DEFAULT 0,
    emp_signed_at TEXT DEFAULT '',
    updated_by TEXT DEFAULT '',
    updated_at TEXT DEFAULT (datetime('now', '+7 hours')),
    PRIMARY KEY (sales_month, emp_code)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_sbs_month ON sales_bonus_staff(sales_month)`,
  `CREATE TABLE IF NOT EXISTS sales_bonus_transparency (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sales_month TEXT NOT NULL,
    record_date TEXT DEFAULT '',
    slip_no TEXT DEFAULT '',
    emp_code TEXT DEFAULT '',
    staff_name TEXT DEFAULT '',
    issue_type TEXT DEFAULT 'Phân bổ lại hóa đơn',
    description TEXT NOT NULL,
    adjustment_vnd REAL DEFAULT 0,
    override_earner_code TEXT DEFAULT '',
    resolution TEXT DEFAULT '',
    status TEXT DEFAULT 'Approved',
    created_by TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now', '+7 hours'))
  )`,
  `CREATE INDEX IF NOT EXISTS idx_sbt_month ON sales_bonus_transparency(sales_month)`,
  // ─── benom hub 2.6: Store 3001 Cycle Count & Brand Admin / OPEX (RACI #6) ───
  `CREATE TABLE IF NOT EXISTS store_cycle_counts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    doc_no TEXT UNIQUE NOT NULL,
    store_code TEXT NOT NULL DEFAULT '3001',
    count_date TEXT NOT NULL,
    erp_month TEXT DEFAULT '',
    scope TEXT DEFAULT 'negative_stock',
    status TEXT DEFAULT 'Draft',
    counted_by TEXT DEFAULT '',
    approved_by TEXT DEFAULT '',
    approved_at TEXT DEFAULT '',
    notes TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now', '+7 hours')),
    updated_at TEXT DEFAULT (datetime('now', '+7 hours'))
  )`,
  `CREATE INDEX IF NOT EXISTS idx_cc_store_date ON store_cycle_counts(store_code, count_date DESC, id DESC)`,
  `CREATE TABLE IF NOT EXISTS store_cycle_count_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    cycle_count_id INTEGER NOT NULL,
    barcode TEXT NOT NULL,
    product_name TEXT DEFAULT '',
    erp_qty REAL DEFAULT 0,
    counted_qty REAL DEFAULT 0,
    diff_qty REAL DEFAULT 0,
    unit_cost REAL DEFAULT 0,
    diff_value_vnd REAL DEFAULT 0,
    reason TEXT DEFAULT '',
    resolution TEXT DEFAULT '',
    FOREIGN KEY (cycle_count_id) REFERENCES store_cycle_counts(id) ON DELETE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS idx_cci_cc ON store_cycle_count_items(cycle_count_id)`,
  `CREATE TABLE IF NOT EXISTS payment_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    pr_no TEXT UNIQUE NOT NULL,
    opex_month TEXT NOT NULL,
    request_date TEXT NOT NULL,
    dept TEXT NOT NULL DEFAULT 'OPS',
    category TEXT NOT NULL DEFAULT 'Khác',
    title TEXT NOT NULL,
    payee_name TEXT DEFAULT '',
    payee_bank TEXT DEFAULT '',
    ref_type TEXT DEFAULT 'OTHER',
    ref_code TEXT DEFAULT '',
    amount_vnd REAL NOT NULL DEFAULT 0,
    has_vat_invoice INTEGER DEFAULT 0,
    invoice_no TEXT DEFAULT '',
    doc_url TEXT DEFAULT '',
    due_date TEXT DEFAULT '',
    status TEXT NOT NULL DEFAULT 'Draft',
    requested_by TEXT DEFAULT '',
    bm_approved_by TEXT DEFAULT '',
    bm_approved_at TEXT DEFAULT '',
    bod_approved_by TEXT DEFAULT '',
    bod_approved_at TEXT DEFAULT '',
    acc_paid_by TEXT DEFAULT '',
    acc_paid_at TEXT DEFAULT '',
    paid_date TEXT DEFAULT '',
    reject_reason TEXT DEFAULT '',
    notes TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now', '+7 hours')),
    updated_at TEXT DEFAULT (datetime('now', '+7 hours'))
  )`,
  `CREATE INDEX IF NOT EXISTS idx_pr_month_dept ON payment_requests(opex_month, dept, status)`,
  `CREATE INDEX IF NOT EXISTS idx_pr_status_due ON payment_requests(status, due_date)`,
  `CREATE TABLE IF NOT EXISTS opex_budgets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    opex_month TEXT NOT NULL,
    dept TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'ALL',
    budget_vnd REAL NOT NULL DEFAULT 0,
    note TEXT DEFAULT '',
    updated_by TEXT DEFAULT '',
    updated_at TEXT DEFAULT (datetime('now', '+7 hours')),
    UNIQUE(opex_month, dept, category)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_opex_b_month ON opex_budgets(opex_month, dept)`,
  // ─── benom hub 3.0: Supplier Performance Evaluation & Scorecard (Merchandise) ───
  `CREATE TABLE IF NOT EXISTS supplier_evaluations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    supplier_code TEXT NOT NULL,
    supplier_name TEXT DEFAULT '',
    period_key TEXT NOT NULL DEFAULT '2026-Q4',
    q_quality REAL DEFAULT 4,
    q_comm REAL DEFAULT 4,
    q_moq_price REAL DEFAULT 4,
    q_return_policy REAL DEFAULT 4,
    prod_price_moq REAL DEFAULT 4,
    prod_policy_legal REAL DEFAULT 4,
    prod_notes TEXT DEFAULT '',
    prod_rated_by TEXT DEFAULT '',
    prod_rated_at TEXT DEFAULT '',
    ops_quality_pack REAL DEFAULT 4,
    ops_delivery_qc REAL DEFAULT 4,
    ops_notes TEXT DEFAULT '',
    ops_rated_by TEXT DEFAULT '',
    ops_rated_at TEXT DEFAULT '',
    sales_cust_sat REAL DEFAULT 4,
    sales_support_display REAL DEFAULT 4,
    sales_notes TEXT DEFAULT '',
    sales_rated_by TEXT DEFAULT '',
    sales_rated_at TEXT DEFAULT '',
    qualitative_score REAL DEFAULT 24,
    notes TEXT DEFAULT '',
    evaluated_by TEXT DEFAULT '',
    updated_at TEXT DEFAULT (datetime('now', '+7 hours')),
    UNIQUE(supplier_code, period_key)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_sup_eval_period ON supplier_evaluations(period_key, supplier_code)`,
  `CREATE TABLE IF NOT EXISTS supplier_po_ledger (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    year INTEGER NOT NULL,
    supplier_code TEXT NOT NULL,
    supplier_name TEXT NOT NULL,
    supplier_group TEXT DEFAULT 'Trading / Wholeseller',
    order_date TEXT DEFAULT '',
    order_month INTEGER DEFAULT 0,
    po_cloud_no TEXT DEFAULT '',
    purchase_slip_no TEXT DEFAULT '',
    bn_po_no TEXT DEFAULT '',
    po_type TEXT DEFAULT 'COMMERCIAL',
    total_qty REAL DEFAULT 0,
    amount_excl_vat REAL DEFAULT 0,
    vat_rate TEXT DEFAULT '8%',
    amount_incl_vat REAL DEFAULT 0,
    invoice_date TEXT DEFAULT '',
    invoice_no TEXT DEFAULT '',
    payment_status TEXT DEFAULT 'Đã thanh toán',
    notes TEXT DEFAULT '',
    source TEXT DEFAULT 'seed_2025_2026',
    created_at TEXT DEFAULT (datetime('now', '+7 hours'))
  )`,
  `CREATE INDEX IF NOT EXISTS idx_spl_year_sup ON supplier_po_ledger(year, supplier_code)`,
  `CREATE INDEX IF NOT EXISTS idx_spl_cloud ON supplier_po_ledger(po_cloud_no)`,
  `CREATE TABLE IF NOT EXISTS supplier_cloud_receipts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    store_code TEXT NOT NULL,
    store_name TEXT DEFAULT '',
    po_no TEXT NOT NULL,
    order_date TEXT DEFAULT '',
    supplier_code TEXT NOT NULL,
    supplier_name TEXT DEFAULT '',
    purchased_date TEXT DEFAULT '',
    purchase_record_date TEXT DEFAULT '',
    purchase_slip_no TEXT DEFAULT '',
    adjust_slip_no TEXT DEFAULT '',
    purchase_slip_line_no TEXT DEFAULT '',
    po_line_no TEXT DEFAULT '',
    barcode TEXT DEFAULT '',
    item_code TEXT DEFAULT '',
    item_name TEXT DEFAULT '',
    purchased_qty REAL DEFAULT 0,
    purchase_unit_price REAL DEFAULT 0,
    purchased_amount REAL DEFAULT 0,
    link_iv_no TEXT DEFAULT '',
    invoice_qty REAL DEFAULT 0,
    invoice_unit_price REAL DEFAULT 0,
    invoice_amount REAL DEFAULT 0,
    dedup_key TEXT UNIQUE NOT NULL,
    created_at TEXT DEFAULT (datetime('now', '+7 hours'))
  )`,
  `CREATE INDEX IF NOT EXISTS idx_scr_sup ON supplier_cloud_receipts(supplier_code, store_code)`,
  `CREATE INDEX IF NOT EXISTS idx_scr_po ON supplier_cloud_receipts(po_no, barcode)`,
  `CREATE TABLE IF NOT EXISTS supplier_sku_baseline (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    supplier_code TEXT NOT NULL,
    supplier_name TEXT NOT NULL,
    supplier_group TEXT NOT NULL DEFAULT 'Trading / Wholeseller',
    sample_code TEXT DEFAULT '',
    current_barcode TEXT DEFAULT '',
    new_barcode TEXT DEFAULT '',
    barcode_n TEXT NOT NULL,
    product_name TEXT DEFAULT '',
    qty_m1 REAL DEFAULT 0,
    qty_m2 REAL DEFAULT 0,
    qty_m3 REAL DEFAULT 0,
    qty_m4 REAL DEFAULT 0,
    qty_m5 REAL DEFAULT 0,
    qty_m6 REAL DEFAULT 0,
    qty_m7 REAL DEFAULT 0,
    qty_m8 REAL DEFAULT 0,
    qty_m9 REAL DEFAULT 0,
    qty_m10 REAL DEFAULT 0,
    qty_m11 REAL DEFAULT 0,
    qty_m12 REAL DEFAULT 0,
    qty_total REAL DEFAULT 0,
    rev_excl_vat REAL DEFAULT 0,
    inv_qty_3001 REAL DEFAULT 0,
    inv_qty_9005 REAL DEFAULT 0,
    inv_qty_total REAL DEFAULT 0,
    inv_cost_3001 REAL DEFAULT 0,
    inv_cost_9005 REAL DEFAULT 0,
    inv_cost_total REAL DEFAULT 0,
    UNIQUE(supplier_code, barcode_n)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_ssb_sup ON supplier_sku_baseline(supplier_code, supplier_group)`,
  // ─── benom hub 3.0: Membership CRM, Loyalty Tiers (2027) & E-Voucher Wallet ───
  `CREATE TABLE IF NOT EXISTS members (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    member_code TEXT UNIQUE NOT NULL,
    phone TEXT UNIQUE NOT NULL,
    alt_phones TEXT DEFAULT '',
    full_name TEXT NOT NULL,
    email TEXT DEFAULT '',
    birthday TEXT DEFAULT '',
    gender TEXT DEFAULT '',
    address TEXT DEFAULT '',
    area TEXT DEFAULT 'HCM',
    source_channel TEXT DEFAULT 'Store',
    registered_date TEXT DEFAULT '',
    is_excluded INTEGER DEFAULT 0,
    exclusion_reason TEXT DEFAULT '',
    is_jcch INTEGER DEFAULT 0,
    jcch_company TEXT DEFAULT '',
    marketing_opt_in INTEGER DEFAULT 1,
    tags TEXT DEFAULT '',
    notes TEXT DEFAULT '',
    created_by TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now', '+7 hours')),
    updated_at TEXT DEFAULT (datetime('now', '+7 hours'))
  )`,
  `CREATE INDEX IF NOT EXISTS idx_members_phone ON members(phone)`,
  `CREATE INDEX IF NOT EXISTS idx_members_name ON members(full_name)`,
  `CREATE INDEX IF NOT EXISTS idx_members_area ON members(area)`,
  `CREATE TABLE IF NOT EXISTS member_slips (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    member_id INTEGER NOT NULL,
    slip_no TEXT UNIQUE NOT NULL,
    sales_date TEXT DEFAULT '',
    channel TEXT DEFAULT 'Store',
    amount_incl_fallback REAL DEFAULT 0,
    delivery_fee_incl REAL DEFAULT 0,
    install_fee_incl REAL DEFAULT 0,
    is_excluded INTEGER DEFAULT 0,
    source TEXT DEFAULT 'manual',
    notes TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now', '+7 hours')),
    FOREIGN KEY (member_id) REFERENCES members(id) ON DELETE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS idx_mslips_member ON member_slips(member_id, sales_date DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_mslips_date ON member_slips(sales_date)`,
  `CREATE TABLE IF NOT EXISTS vouchers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    name_en TEXT DEFAULT '',
    voucher_type TEXT NOT NULL DEFAULT 'TIER_GIFT',
    discount_type TEXT NOT NULL DEFAULT 'FIXED',
    discount_value REAL NOT NULL DEFAULT 0,
    max_discount_vnd REAL DEFAULT 0,
    min_order_vnd REAL DEFAULT 0,
    target_tier TEXT DEFAULT 'ALL',
    validity_days INTEGER DEFAULT 60,
    valid_from TEXT DEFAULT '',
    valid_to TEXT DEFAULT '',
    usage_limit_total INTEGER DEFAULT 0,
    usage_limit_per_member INTEGER DEFAULT 1,
    stackable_with_tier INTEGER DEFAULT 1,
    stackable_with_voucher INTEGER DEFAULT 0,
    exclude_discount_30pct INTEGER DEFAULT 1,
    max_total_discount_pct REAL DEFAULT 20,
    active INTEGER DEFAULT 1,
    description TEXT DEFAULT '',
    created_by TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now', '+7 hours')),
    updated_at TEXT DEFAULT (datetime('now', '+7 hours'))
  )`,
  `CREATE TABLE IF NOT EXISTS member_vouchers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    member_id INTEGER NOT NULL,
    voucher_id INTEGER NOT NULL,
    voucher_code TEXT NOT NULL,
    serial_code TEXT UNIQUE NOT NULL,
    status TEXT NOT NULL DEFAULT 'Available',
    issued_at TEXT NOT NULL,
    expires_at TEXT DEFAULT '',
    redeemed_at TEXT DEFAULT '',
    redeemed_slip_no TEXT DEFAULT '',
    discount_applied_vnd REAL DEFAULT 0,
    issued_by TEXT DEFAULT '',
    notes TEXT DEFAULT '',
    FOREIGN KEY (member_id) REFERENCES members(id) ON DELETE CASCADE,
    FOREIGN KEY (voucher_id) REFERENCES vouchers(id) ON DELETE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS idx_mv_member ON member_vouchers(member_id, status)`,
  `CREATE INDEX IF NOT EXISTS idx_mv_voucher ON member_vouchers(voucher_id, status)`,
  `CREATE TABLE IF NOT EXISTS member_care_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    member_id INTEGER NOT NULL,
    benefit_type TEXT NOT NULL DEFAULT 'HOME_CARE',
    benefit_year INTEGER NOT NULL DEFAULT 2027,
    service_date TEXT DEFAULT '',
    ktv_name TEXT DEFAULT '',
    status TEXT DEFAULT 'Completed',
    notes TEXT DEFAULT '',
    created_by TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now', '+7 hours')),
    FOREIGN KEY (member_id) REFERENCES members(id) ON DELETE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS idx_mcare_member ON member_care_logs(member_id, benefit_year)`,
];

const SCHEMA_VERSION = '2026-12-31-v42';

// Shared Unicode-safe predicate for upholstered sofa line (Sofa + Ghế Bành) — max 2 stacking layers
export function isSofaProduct(name) {
  return /sofa|ghế\s*bành/i.test(String(name || ''));
}
export const SOFA_MAX_STACK = 2;
// Safe manual stacking height for DC 9005 (cm) used by one-time calibration (area ≈ 299.94 m² vs 300 m² cap)
export const SAFE_STACK_HEIGHT_CM = 120;

export async function initDb() {
  if (_initialized) return;
  // Enable WAL mode & busy timeout on Local SQLite for safe concurrent multi-user reads + writes
  if (!isCloudDb()) {
    await dbRun('PRAGMA journal_mode = WAL').catch(() => {});
    await dbRun('PRAGMA busy_timeout = 5000').catch(() => {});
  }
  // Execute all CREATE TABLE / CREATE INDEX statements in 1 batch round-trip (huge Turso Cloud cold-start win)
  await dbBatch(SCHEMA_STATEMENTS.map(sql => ({ sql, args: [] })));
  const metaRow = await dbGet(`SELECT value FROM schema_meta WHERE key = 'schema_version'`).catch(() => null);
  if (metaRow?.value === SCHEMA_VERSION) {
    _initialized = true;
    return;
  }
  // Safe migrations for existing Local/Turso databases
  await Promise.all([
    `ALTER TABLE orders ADD COLUMN ktvs_json TEXT DEFAULT '[]'`,
    `ALTER TABLE handovers ADD COLUMN ktvs_json TEXT DEFAULT '[]'`,
    `ALTER TABLE order_items ADD COLUMN source_warehouse TEXT DEFAULT ''`,
    `ALTER TABLE order_items ADD COLUMN moving_no TEXT DEFAULT ''`,
    `ALTER TABLE qc_factory_returns ADD COLUMN defect_category TEXT DEFAULT 'Khác'`,
    `ALTER TABLE product_guides ADD COLUMN handle TEXT DEFAULT ''`,
    `ALTER TABLE product_guides ADD COLUMN source_url TEXT DEFAULT ''`,
    `ALTER TABLE product_guides ADD COLUMN barcodes_json TEXT DEFAULT '[]'`,
    `ALTER TABLE product_guides ADD COLUMN images_json TEXT DEFAULT '[]'`,
    `ALTER TABLE orders ADD COLUMN merged_into_order_id INTEGER DEFAULT NULL`,
    `ALTER TABLE orders ADD COLUMN merged_invoices TEXT DEFAULT ''`,
    `ALTER TABLE orders ADD COLUMN is_different_recipient INTEGER DEFAULT 0`,
    `ALTER TABLE orders ADD COLUMN recipient_name TEXT DEFAULT ''`,
    `ALTER TABLE orders ADD COLUMN recipient_phone TEXT DEFAULT ''`,
    `ALTER TABLE orders ADD COLUMN recipient_address TEXT DEFAULT ''`,
    `ALTER TABLE orders ADD COLUMN recipient_type TEXT DEFAULT ''`,
    `ALTER TABLE orders ADD COLUMN gift_message TEXT DEFAULT ''`,
    `ALTER TABLE orders ADD COLUMN hide_price_on_handover INTEGER DEFAULT 0`,
    `ALTER TABLE order_items ADD COLUMN orig_order_id INTEGER DEFAULT NULL`,
    `ALTER TABLE order_items ADD COLUMN orig_invoice TEXT DEFAULT ''`,
    `ALTER TABLE pos_slips ADD COLUMN items_json TEXT DEFAULT ''`,
    `ALTER TABLE delivery_tracking ADD COLUMN merged_into TEXT DEFAULT ''`,
    `ALTER TABLE partners ADD COLUMN legal_name TEXT DEFAULT ''`,
    `ALTER TABLE partners ADD COLUMN tax_code TEXT DEFAULT ''`,
    `ALTER TABLE partners ADD COLUMN address TEXT DEFAULT ''`,
    `ALTER TABLE partners ADD COLUMN bank_account TEXT DEFAULT ''`,
    `ALTER TABLE partners ADD COLUMN bank_name TEXT DEFAULT ''`,
    `ALTER TABLE partners ADD COLUMN contract_no TEXT DEFAULT ''`,
    `ALTER TABLE partners ADD COLUMN payment_terms TEXT DEFAULT ''`,
    `ALTER TABLE partners ADD COLUMN representative_name TEXT DEFAULT ''`,
    `ALTER TABLE partners ADD COLUMN postal_code TEXT DEFAULT ''`,
    `ALTER TABLE partners ADD COLUMN tel TEXT DEFAULT ''`,
    `ALTER TABLE partners ADD COLUMN fax TEXT DEFAULT ''`,
    `ALTER TABLE partners ADD COLUMN establishment_date TEXT DEFAULT ''`,
    `ALTER TABLE partners ADD COLUMN total_employees TEXT DEFAULT ''`,
    `ALTER TABLE partners ADD COLUMN capital TEXT DEFAULT ''`,
    `ALTER TABLE partners ADD COLUMN annual_sales TEXT DEFAULT ''`,
    `ALTER TABLE partners ADD COLUMN net_income TEXT DEFAULT ''`,
    `ALTER TABLE partners ADD COLUMN main_product_line TEXT DEFAULT ''`,
    `ALTER TABLE partner_contracts ADD COLUMN product_category TEXT DEFAULT ''`,
    `ALTER TABLE partner_contracts ADD COLUMN compliance_docs TEXT DEFAULT ''`,
    `ALTER TABLE partner_contracts ADD COLUMN compliance_status TEXT DEFAULT 'Pending'`,
    `ALTER TABLE partner_contracts ADD COLUMN po_gate_required INTEGER DEFAULT 0`,
    `ALTER TABLE partners ADD COLUMN payment_term_code TEXT DEFAULT ''`,
    `ALTER TABLE purchase_orders ADD COLUMN is_sample INTEGER DEFAULT 0`,
    `ALTER TABLE purchase_orders ADD COLUMN po_cloud_no TEXT DEFAULT ''`,
    `ALTER TABLE purchase_orders ADD COLUMN purchase_slip_no TEXT DEFAULT ''`,
    `ALTER TABLE purchase_orders ADD COLUMN invoice_no TEXT DEFAULT ''`,
    `ALTER TABLE purchase_orders ADD COLUMN requested_delivery_date TEXT DEFAULT ''`,
    `ALTER TABLE purchase_orders ADD COLUMN confirmed_delivery_date TEXT DEFAULT ''`,
    `ALTER TABLE purchase_orders ADD COLUMN actual_delivery_date TEXT DEFAULT ''`,
    `ALTER TABLE purchase_orders ADD COLUMN approval_status TEXT DEFAULT 'Pending'`,
    `ALTER TABLE purchase_orders ADD COLUMN payment_term_code TEXT DEFAULT ''`,
    `ALTER TABLE purchase_orders ADD COLUMN description TEXT DEFAULT ''`,
    `ALTER TABLE purchase_orders ADD COLUMN approval_file_url TEXT DEFAULT ''`,
    `ALTER TABLE products ADD COLUMN discount_included_pct REAL DEFAULT 0`,
    `ALTER TABLE products ADD COLUMN additional_rebate_pct REAL DEFAULT 0`,
    `ALTER TABLE purchase_order_items ADD COLUMN discount_pct REAL DEFAULT 0`,
    `ALTER TABLE purchase_order_items ADD COLUMN additional_rebate_pct REAL DEFAULT 0`,
    `ALTER TABLE purchase_order_items ADD COLUMN unit_price_after_disc REAL DEFAULT 0`,
    `ALTER TABLE purchase_order_items ADD COLUMN vat_rate REAL DEFAULT 8`,
    `ALTER TABLE po_payments ADD COLUMN po_cloud_no TEXT DEFAULT ''`,
    `ALTER TABLE po_payments ADD COLUMN payment_term_code TEXT DEFAULT ''`,
    `ALTER TABLE po_payments ADD COLUMN payment_no INTEGER DEFAULT 1`,
    `ALTER TABLE po_payments ADD COLUMN payment_pct REAL DEFAULT 100`,
    `ALTER TABLE po_payments ADD COLUMN trigger_date TEXT DEFAULT ''`,
    `ALTER TABLE po_payments ADD COLUMN submit_portal_date TEXT DEFAULT ''`,
    `ALTER TABLE po_payments ADD COLUMN pr_no TEXT DEFAULT ''`,
    `ALTER TABLE po_payments ADD COLUMN pr_creation_date TEXT DEFAULT ''`,
    `ALTER TABLE supplier_evaluations ADD COLUMN prod_price_moq REAL DEFAULT 4`,
    `ALTER TABLE supplier_evaluations ADD COLUMN prod_policy_legal REAL DEFAULT 4`,
    `ALTER TABLE supplier_evaluations ADD COLUMN prod_notes TEXT DEFAULT ''`,
    `ALTER TABLE supplier_evaluations ADD COLUMN prod_rated_by TEXT DEFAULT ''`,
    `ALTER TABLE supplier_evaluations ADD COLUMN prod_rated_at TEXT DEFAULT ''`,
    `ALTER TABLE supplier_evaluations ADD COLUMN ops_quality_pack REAL DEFAULT 4`,
    `ALTER TABLE supplier_evaluations ADD COLUMN ops_delivery_qc REAL DEFAULT 4`,
    `ALTER TABLE supplier_evaluations ADD COLUMN ops_notes TEXT DEFAULT ''`,
    `ALTER TABLE supplier_evaluations ADD COLUMN ops_rated_by TEXT DEFAULT ''`,
    `ALTER TABLE supplier_evaluations ADD COLUMN ops_rated_at TEXT DEFAULT ''`,
    `ALTER TABLE supplier_evaluations ADD COLUMN sales_cust_sat REAL DEFAULT 4`,
    `ALTER TABLE supplier_evaluations ADD COLUMN sales_support_display REAL DEFAULT 4`,
    `ALTER TABLE supplier_evaluations ADD COLUMN sales_notes TEXT DEFAULT ''`,
    `ALTER TABLE supplier_evaluations ADD COLUMN sales_rated_by TEXT DEFAULT ''`,
    `ALTER TABLE supplier_evaluations ADD COLUMN sales_rated_at TEXT DEFAULT ''`,
    `ALTER TABLE members ADD COLUMN is_jcch INTEGER DEFAULT 0`,
    `ALTER TABLE members ADD COLUMN jcch_company TEXT DEFAULT ''`,
    `ALTER TABLE partners ADD COLUMN main_bank TEXT DEFAULT ''`,
    `ALTER TABLE partners ADD COLUMN ipo_info TEXT DEFAULT ''`,
    `ALTER TABLE partners ADD COLUMN sales_postal_code TEXT DEFAULT ''`,
    `ALTER TABLE partners ADD COLUMN sales_address TEXT DEFAULT ''`,
    `ALTER TABLE partners ADD COLUMN sales_dept_name TEXT DEFAULT ''`,
    `ALTER TABLE partners ADD COLUMN sales_pic TEXT DEFAULT ''`,
    `ALTER TABLE partners ADD COLUMN sales_tel TEXT DEFAULT ''`,
    `ALTER TABLE partners ADD COLUMN sales_fax_email TEXT DEFAULT ''`,
    `ALTER TABLE partners ADD COLUMN acc_postal_code TEXT DEFAULT ''`,
    `ALTER TABLE partners ADD COLUMN acc_address TEXT DEFAULT ''`,
    `ALTER TABLE partners ADD COLUMN acc_dept_name TEXT DEFAULT ''`,
    `ALTER TABLE partners ADD COLUMN acc_pic TEXT DEFAULT ''`,
    `ALTER TABLE partners ADD COLUMN acc_tel TEXT DEFAULT ''`,
    `ALTER TABLE partners ADD COLUMN acc_fax_email TEXT DEFAULT ''`,
    `ALTER TABLE partners ADD COLUMN receipt_of_order TEXT DEFAULT ''`,
    `ALTER TABLE partners ADD COLUMN delivery_terms TEXT DEFAULT ''`,
    `ALTER TABLE partners ADD COLUMN payment_mode TEXT DEFAULT ''`,
    `ALTER TABLE partners ADD COLUMN swift_code TEXT DEFAULT ''`,
    `ALTER TABLE partners ADD COLUMN bank_branch TEXT DEFAULT ''`,
    `ALTER TABLE partners ADD COLUMN bank_branch_address TEXT DEFAULT ''`,
    `ALTER TABLE partners ADD COLUMN bank_account_holder TEXT DEFAULT ''`,
    `ALTER TABLE partners ADD COLUMN sub_code TEXT DEFAULT ''`,
    `ALTER TABLE partners ADD COLUMN name_en TEXT DEFAULT ''`,
    `ALTER TABLE partners ADD COLUMN contract_signed_date TEXT DEFAULT ''`,
    `ALTER TABLE partners ADD COLUMN order_channel TEXT DEFAULT ''`,
    `ALTER TABLE partners ADD COLUMN shelf_life_req TEXT DEFAULT ''`,
    `ALTER TABLE partners ADD COLUMN notes TEXT DEFAULT ''`,
    `ALTER TABLE erp_snapshots ADD COLUMN category_code TEXT DEFAULT ''`,
    `ALTER TABLE erp_snapshots ADD COLUMN layer1 TEXT DEFAULT ''`,
    `ALTER TABLE erp_snapshots ADD COLUMN layer2 TEXT DEFAULT ''`,
    `ALTER TABLE erp_snapshots ADD COLUMN layer3 TEXT DEFAULT ''`,
    `ALTER TABLE erp_snapshots ADD COLUMN layer4 TEXT DEFAULT ''`,
    `ALTER TABLE erp_snapshots ADD COLUMN discard_cst REAL DEFAULT 0`,
    `ALTER TABLE erp_snapshots ADD COLUMN theft_cst REAL DEFAULT 0`,
    `ALTER TABLE erp_snapshots ADD COLUMN loss_cst REAL DEFAULT 0`,
    `ALTER TABLE erp_snapshots ADD COLUMN gp_amt_net REAL DEFAULT 0`,
    `ALTER TABLE warehouse_slips ADD COLUMN target_warehouse TEXT DEFAULT ''`,
    `ALTER TABLE warehouse_slips ADD COLUMN linked_slip_no TEXT DEFAULT ''`,
    `ALTER TABLE stock_aging_snapshots ADD COLUMN qty_le3 REAL DEFAULT 0`,
    `ALTER TABLE stock_aging_snapshots ADD COLUMN qty_4_6 REAL DEFAULT 0`,
    `ALTER TABLE stock_aging_snapshots ADD COLUMN amt_le3 REAL DEFAULT 0`,
    `ALTER TABLE stock_aging_snapshots ADD COLUMN amt_4_6 REAL DEFAULT 0`,
    `ALTER TABLE stock_aging_items ADD COLUMN qty_le3 REAL DEFAULT 0`,
    `ALTER TABLE stock_aging_items ADD COLUMN qty_4_6 REAL DEFAULT 0`,
    `ALTER TABLE stock_aging_items ADD COLUMN amt_le3 REAL DEFAULT 0`,
    `ALTER TABLE stock_aging_items ADD COLUMN amt_4_6 REAL DEFAULT 0`,
    `ALTER TABLE products ADD COLUMN boxes_per_unit INTEGER DEFAULT 1`,
    `ALTER TABLE products ADD COLUMN units_per_box INTEGER DEFAULT 1`,
    `ALTER TABLE products ADD COLUMN box_components_json TEXT DEFAULT ''`,
    `ALTER TABLE warehouse_slips ADD COLUMN counted_by TEXT DEFAULT ''`,
    `ALTER TABLE warehouse_slips ADD COLUMN counted_at TEXT DEFAULT ''`,
    `ALTER TABLE warehouse_slips ADD COLUMN approved_by TEXT DEFAULT ''`,
    `ALTER TABLE warehouse_slips ADD COLUMN approved_at TEXT DEFAULT ''`,
    `ALTER TABLE warehouse_slips ADD COLUMN approval_note TEXT DEFAULT ''`,
    `ALTER TABLE warehouse_slip_items ADD COLUMN boxes_per_unit INTEGER DEFAULT 1`,
    `ALTER TABLE warehouse_slip_items ADD COLUMN units_per_box INTEGER DEFAULT 1`,
    `ALTER TABLE warehouse_slip_items ADD COLUMN wh_cartons_req REAL DEFAULT 0`,
    `ALTER TABLE warehouse_slip_items ADD COLUMN wh_cartons_actual REAL`,
    `ALTER TABLE warehouse_slip_items ADD COLUMN part_counts_json TEXT DEFAULT ''`,
    `ALTER TABLE order_meta_overrides ADD COLUMN order_type_override TEXT DEFAULT ''`,
    `ALTER TABLE customer_insights ADD COLUMN customer_gender TEXT DEFAULT ''`,
    `ALTER TABLE customer_insights ADD COLUMN customer_age_group TEXT DEFAULT ''`,
    `ALTER TABLE customer_insights ADD COLUMN customer_nationality TEXT DEFAULT ''`,
    `ALTER TABLE customer_insights ADD COLUMN purchase_frequency TEXT DEFAULT ''`,
    `ALTER TABLE customer_insights ADD COLUMN budget_tier TEXT DEFAULT ''`,
    `ALTER TABLE customer_insights ADD COLUMN interior_style TEXT DEFAULT ''`,
    `ALTER TABLE customer_insights ADD COLUMN competitor_considered TEXT DEFAULT ''`,
    `ALTER TABLE customer_insights ADD COLUMN post_purchase_feedback_json TEXT DEFAULT ''`,
    `ALTER TABLE products ADD COLUMN product_id TEXT DEFAULT ''`,
    `ALTER TABLE products ADD COLUMN image_url TEXT DEFAULT ''`,
    `ALTER TABLE products ADD COLUMN barcode_owner TEXT DEFAULT ''`,
    `ALTER TABLE products ADD COLUMN version_en TEXT DEFAULT ''`,
    `ALTER TABLE products ADD COLUMN version_vn TEXT DEFAULT ''`,
    `ALTER TABLE orders ADD COLUMN promised_date TEXT DEFAULT ''`,
    `ALTER TABLE orders ADD COLUMN completed_at TEXT DEFAULT ''`,
    `ALTER TABLE products ADD COLUMN launching_time TEXT DEFAULT ''`,
    `ALTER TABLE products ADD COLUMN sub_family TEXT DEFAULT ''`,
    `ALTER TABLE products ADD COLUMN material TEXT DEFAULT ''`,
    `ALTER TABLE products ADD COLUMN color TEXT DEFAULT ''`,
    `ALTER TABLE products ADD COLUMN volume_ml REAL DEFAULT 0`,
    `ALTER TABLE products ADD COLUMN description TEXT DEFAULT ''`,
    `ALTER TABLE products ADD COLUMN moq REAL DEFAULT 0`,
    `ALTER TABLE products ADD COLUMN packing_qty REAL DEFAULT 0`,
    `ALTER TABLE products ADD COLUMN number_of_ctn REAL DEFAULT 0`,
    `ALTER TABLE products ADD COLUMN gross_weight_g REAL DEFAULT 0`,
    `ALTER TABLE products ADD COLUMN box_type TEXT DEFAULT ''`,
    `ALTER TABLE products ADD COLUMN carton_artwork TEXT DEFAULT ''`,
    `ALTER TABLE products ADD COLUMN has_label INTEGER DEFAULT 0`,
    `ALTER TABLE products ADD COLUMN has_hangtag INTEGER DEFAULT 0`,
    `ALTER TABLE products ADD COLUMN test_qc_report TEXT DEFAULT ''`,
    `ALTER TABLE products ADD COLUMN compliance_notes TEXT DEFAULT ''`,
    `ALTER TABLE products ADD COLUMN product_brief TEXT DEFAULT ''`,
    `ALTER TABLE products ADD COLUMN product_photo_link TEXT DEFAULT ''`,
    `ALTER TABLE products ADD COLUMN lifecycle_status TEXT DEFAULT ''`,
    `ALTER TABLE products ADD COLUMN dev_progress_pct REAL DEFAULT 0`,
    `ALTER TABLE products ADD COLUMN shelf_life TEXT DEFAULT ''`,
    `ALTER TABLE products ADD COLUMN country TEXT DEFAULT ''`,
    `ALTER TABLE products ADD COLUMN cbm_m3 REAL DEFAULT 0`,
    `ALTER TABLE products ADD COLUMN product_type TEXT DEFAULT ''`,
    `ALTER TABLE products ADD COLUMN pos_status TEXT DEFAULT ''`,
    `ALTER TABLE users ADD COLUMN permissions_json TEXT DEFAULT ''`,
  ].map(alterSql => dbRun(alterSql).catch(() => { /* column already exists */ })));
  await Promise.all([
    `CREATE INDEX IF NOT EXISTS idx_product_guides_handle ON product_guides(handle)`,
    `CREATE INDEX IF NOT EXISTS idx_orders_merged ON orders(merged_into_order_id)`,
    `CREATE INDEX IF NOT EXISTS idx_delivery_tracking_merged ON delivery_tracking(merged_into)`,
    `CREATE INDEX IF NOT EXISTS idx_slips_status ON warehouse_slips(status, slip_date DESC)`,
    `CREATE INDEX IF NOT EXISTS idx_slips_wh_date ON warehouse_slips(warehouse_code, slip_date DESC)`,
    `CREATE INDEX IF NOT EXISTS idx_slip_items_barcode ON warehouse_slip_items(barcode)`,
    `CREATE INDEX IF NOT EXISTS idx_po_items_barcode ON purchase_order_items(barcode)`,
    `CREATE INDEX IF NOT EXISTS idx_erp_barcode_month ON erp_snapshots(barcode, target_month DESC)`,
    `CREATE INDEX IF NOT EXISTS idx_products_category ON products(category)`,
    `CREATE INDEX IF NOT EXISTS idx_products_family ON products(product_family)`,
    `CREATE INDEX IF NOT EXISTS idx_products_type ON products(product_type)`,
    `CREATE INDEX IF NOT EXISTS idx_products_pos_status ON products(pos_status)`,
  ].map(idxSql => dbRun(idxSql).catch(() => {})));

  // Non-destructive packaging rules for multi-box (Stillie: 1 pcs = 2 boxes) & full-carton CBM (Raima: 2 pcs = 1 carton)
  await dbBatch([
    {
      sql: `UPDATE products SET boxes_per_unit = 2, units_per_box = 1, box_components_json = ? WHERE barcode IN ('8935273401266','8935273401273','8935273401280','8935273401297')`,
      args: [JSON.stringify(['Kiện 1/2: Mặt bàn + Chân bàn', 'Kiện 2/2: Ngăn lưu trữ (TN: CHÂN)'])],
    },
    {
      sql: `UPDATE products SET boxes_per_unit = 1, units_per_box = 2, box_components_json = ? WHERE barcode IN ('8935273401327','8935273401334')`,
      args: [JSON.stringify(['Nguyên thùng (2 pcs/thùng — Tính CBM Toàn Nhất)'])],
    },
  ]).catch(() => {});

  // Non-destructive supplier directory enrichment from Bảng Thông Tin CSV & PurchaseSlip master
  const supplierProfiles = [
    {
      code: '100807', name: 'ELEK', partner_type: 'FACTORY', category: 'đèn',
      legal_name: 'ELEK COMPANY LIMITED', representative_name: 'Marc Bregeault',
      address: '194/24A, Noi Hoa 1, Binh An, Di An, Binh Duong, Vietnam', tel: '028 54432602',
      establishment_date: '18/12/2023', main_product_line: 'Manufacturing of electrical lighting equipment',
      main_bank: '2024278888 Ngân Hàng TMCP ngoại thương Việt Nam - CN Tân Bình Dương (Vietcombank)',
      tax_code: '3703177599', sales_pic: 'Phan Thị Thu Sương', sales_tel: '0977342546',
      acc_pic: 'Phan Thị Thu Sương', acc_tel: '0977342546', receipt_of_order: 'support@elek.vn',
      bank_name: 'Ngân Hàng TMCP ngoại thương Việt Nam (Vietcombank)', bank_branch: 'Tân Bình Dương',
      bank_account: '2024278888', bank_account_holder: 'Công Ty TNHH ELEK',
    },
    {
      code: '100806', name: 'HIỂU ĐỨC', partner_type: 'FACTORY', category: 'bàn ghế kệ',
      legal_name: 'HIEU DUC FORESTRY PROCESSING TRADING CO., LTD', representative_name: 'HUYNH THI GIANG THANH',
      address: 'Plot 1488, Map Folio 16, Quarter 6, Thoi Hoa Ward, Ben Cat City, Binh Duong Province, Vietnam',
      tel: '84 (0274)- 351-0515', fax: '84 (274)-351-0519', establishment_date: '4/4/1998',
      main_product_line: 'Production of beds, cabinets, tables, chairs (semi-finished wooden furniture)',
      main_bank: '0071000331350 Ngân Hàng TMCP Ngoại Thương Việt Nam – Chi Nhánh Tp Hồ Chí Minh.',
      tax_code: '0301479650', sales_pic: 'Thúy Hồng', sales_tel: '0908384275', sales_fax_email: 'thuyhong@hieuduc.com.vn',
      acc_address: 'Lầu 5, 52 Đông Du, F Bến Nghé, Quận 1, TP. Hồ Chí Minh', acc_pic: 'Lê Thị Lương',
      acc_tel: '0931841216', acc_fax_email: 'luong.lt@hieuduc.com.vn', swift_code: 'BFTVVNVX007',
      bank_name: 'Ngân Hàng TMCP ngoại thương Việt Nam (Vietcombank)', bank_branch: 'TP.Hồ Chí Minh',
      bank_account: '0071000331350', bank_branch_address: 'No.5 Me Linh St., Dist.1, Ho Chi Minh City, Viet Nam',
      bank_account_holder: 'CT TNHH CB LAM SAN VA TM HIEU DUC',
      contract_no: '01/2025/HĐMB/HD-KN', payment_terms: '50_50',
    },
    {
      code: '100809', name: 'SAVIMEX', partner_type: 'FACTORY', category: 'sofa, đồ bọc vải, kệ',
      legal_name: 'SAVIMEX CORPORATION', representative_name: 'KIM HONG JIN',
      address: '194 Nguyen Cong Tru Str, Nguyen Thai Binh Ward, District 1, HCMC, Viet Nam',
      establishment_date: '28/05/2001', capital: '251,899,650,000',
      main_product_line: 'Production of beds, cabinets, tables, chairs (Manufacture of wood products)',
      main_bank: '0071001303667 Vietcombank - HCM', tax_code: '0302317892',
      sales_pic: 'Trần Thanh Tùng', sales_tel: '0914332335', sales_fax_email: 'tungtt@savimex.com',
      acc_pic: 'Trần Thanh Tùng', acc_tel: '0914332335', acc_fax_email: 'tungtt@savimex.com',
      bank_name: 'Ngân Hàng TMCP ngoại thương Việt Nam (Vietcombank)', bank_branch: 'TP.Hồ Chí Minh',
      bank_account: '0071001303667', bank_account_holder: 'Công Ty Cổ Phần Hợp Tác Kinh Tế Và Xuất Nhập Khẩu Savimex',
    },
    {
      code: '100808', name: 'CABAY', partner_type: 'FACTORY', category: 'đồ dùng gỗ nhỏ',
      legal_name: 'CABAY JOINT STOCK COMPANY', representative_name: 'DO LAM VIEN',
      address: '47/6/17 Truong Chinh, Ward 11, Tan Binh District, HCMC, Viet Nam', tel: '090 144 7257',
      establishment_date: '12/2/2017',
      main_product_line: 'Production of handicraft products: ceramics, porcelain, wood, lacquer, rattan, bamboo, interior decorations',
      main_bank: '251526789 Ngân hàng Cổ phần Á Châu – chi nhánh Phan Đăng Lưu', tax_code: '0314770031',
      sales_pic: 'Đỗ Lâm Viên', sales_tel: '0901447257', sales_fax_email: 'vien.do@thecabay.com',
      acc_pic: 'Lê Hiền Thảo', acc_tel: '0936156725', acc_fax_email: 'tap.cabay@gmail.com',
      receipt_of_order: 'vien.do@thecabay.com', bank_name: 'Ngân hàng thương mại cổ phần Á Châu (ACB)',
      bank_branch: 'Phan Dang Luu', bank_account: '251526789', bank_account_holder: 'Công ty Cổ Phần CABAY',
    },
    {
      code: '100815', name: 'GAIA (ANDO)', partner_type: 'FACTORY', category: 'đồ bàn thờ',
      legal_name: 'AN DO COMPANY LIMITED', representative_name: 'VU THI CAM TU',
      address: 'Hamlet 3 Bat Trang, Bat Trang Commune, Gia Lam District, Hanoi City', tel: '093.238.9218',
      establishment_date: '28/10/2005', capital: '4,800,000,000',
      main_product_line: 'Wholesale of ceramics, porcelain, glass',
      main_bank: '50299868 tại Ngân hàng thương mại cổ phần Á Châu (ACB) chi nhánh Kim Đồng',
      tax_code: '0101810265', sales_pic: 'Đỗ Hoàng Yến', sales_tel: '0949905568', sales_fax_email: 'yenlamstudio@gmail.com',
      acc_address: '222 Giang Cao, Bát Tràng, Gia Lâm, Hà Nội', acc_pic: 'Mr Hùng',
      acc_tel: '0932389218', acc_fax_email: 'yenlamstudio@gmail.com', receipt_of_order: 'yenlamstudio@gmail.com',
      bank_name: 'Ngân hàng thương mại cổ phần Á Châu (ACB)', bank_branch: 'Kim Đồng',
      bank_account: '50299868', bank_account_holder: 'Công Ty TNHH AN DO',
    },
    {
      code: '100810', name: 'THE BEE', partner_type: 'TRADING', category: 'nến thơm, xịt phòng',
      legal_name: 'BEES4LIFE Co., Ltd', representative_name: 'NGUYEN HONG QUAN',
      address: 'No. 6/3 Ho Xuan Huong Street, Ward 9, Da Lat City, Lam Dong Province, Vietnam', tel: '0916 302 172',
      establishment_date: '11/5/2020', capital: '9,000,000,000',
      main_product_line: 'Producing Organic scented candles, handmade candles, room sprays, block sprays, essential oils',
      main_bank: '117002867438 at VietinBank, Lâm Đồng chi nhánh Đà Lạt', tax_code: '5801447134',
      sales_pic: 'Tứ Toàn', sales_tel: '0931535286', sales_fax_email: 'mocanh.dalat@gmail.com',
      acc_pic: 'Tứ Toàn', acc_tel: '0931535286', acc_fax_email: 'mocanh.dalat@gmail.com',
      bank_name: 'Ngân hàng TMCP Công Thương Việt Nam', bank_account: '117002867438',
      bank_account_holder: 'Công ty TNHH BEES4LIFE',
    },
    {
      code: '100819', name: 'SPRINGHILL', partner_type: 'TRADING', category: 'túi chườm thảo mộc',
      legal_name: 'SPRINGHILL VIETNAM CO.,LTD', representative_name: 'TRAN THI PHUONG UYEN',
      address: '212/2B NGUYEN TRAI STREET, NGUYEN CU TRINH WARD, DISTRICT 1, HO CHI MINH CITY, VIETNAM', tel: '0886 0939 86',
      establishment_date: '8/8/2022', capital: '1,000,000,000',
      main_product_line: 'Production of aromatic bags, essential oils',
      main_bank: '111002922995 (VND) tại VIETINBANK - Chi nhánh 3 TP. Hồ Chí Minh', tax_code: '0317416423',
      acc_pic: 'An Hạnh', acc_tel: '0971726167', acc_fax_email: 'care@springhill.com.vn',
      bank_name: 'Ngân hàng Thương mại Cổ phần Công Thương Việt Nam (VIETINBANK)',
      bank_branch: 'Chi nhánh 3 TP. Hồ Chí Minh', bank_account: '111002922995',
      bank_account_holder: 'CÔNG TY TNHH SPRINGHILL VIETNAM',
    },
    {
      code: '100811', name: 'IMACHA', partner_type: 'DISCONTINUE', category: 'bột matcha',
      legal_name: 'IMACHA BUSINESS HOUSEHOLD', representative_name: 'NGUYEN THI HUONG',
      address: '252/10 Co Bac Street, Co Giang Ward, District 1, Ho Chi Minh City, Vietnam', tel: '0707 556 974',
      establishment_date: '12/10/2024', capital: '10,000,000',
      main_product_line: 'Wholesale food (4632 Main); Retail on Demand by Mail or Internet (4791)',
      tax_code: '8364141386-001',
    },
  ];
  const extraLegalPartners = [
    ['100234', 'NIPPON', 'TRADING', 'nhang trầm', 'CONG TY TNHH THUONG MAI NIPPON KODO VIET NAM'],
    ['100813', 'SON PACAMARA', 'TRADING', 'cà phê', 'CONG TY TNHH SON FARM PACAMARA'],
    ['100818', 'QUINTA', 'TRADING', 'nhang trầm', 'CONG TY TNHH QUINTA VIET NAM'],
    ['100820', 'LY GIA VIEN (KINTO)', 'TRADING', 'đồ dùng thuỷ tinh', 'CONG TY TNHH MOT THANH VIEN LY GIA VIEN'],
    ['100821', 'NGƯỜI LÀM VƯỜN', 'TRADING', 'cây xanh, garden', 'HO KINH DOANH TIEM CAY NGUOI LAM VUON'],
    ['100830', 'APETIT', 'TRADING', 'đồ vải, đệm, gối', 'CONG TY TNHH MTV SXTM DICH VU HANG NGA'],
    ['100891', 'Gốm Thắng', 'FACTORY', 'ceramic', 'HO KINH DOANH GOM NGHE'],
    ['100773', 'FAMILY SAKURA', 'TRADING', 'gia dụng / gốm', 'CONG TY TNHH FAMILY SAKURA'],
    ['100812', 'SKG', 'TRADING', 'thiết bị / phụ kiện', 'CONG TY TNHH TU VAN VA THUONG MAI SKG'],
    ['100814', 'BLUE IN GREEN', 'TRADING', 'cà phê', 'CONG TY TNHH THUONG MAI BLUE IN GREEN'],
    ['100899', 'TRƯỜNG THÁI', 'TRADING', 'in ấn / bao bì', 'CONG TY TNHH THIET KE IN NHANH TRUONG THAI'],
  ];

  const supStmts = [];
  for (const sp of supplierProfiles) {
    supStmts.push({
      sql: `INSERT OR IGNORE INTO partners (code, name, partner_type, category) VALUES (?, ?, ?, ?)`,
      args: [sp.code, sp.name, sp.partner_type, sp.category],
    });
    const keys = Object.keys(sp).filter(k => k !== 'code' && k !== 'name' && k !== 'partner_type' && k !== 'category');
    const sets = keys.map(k => `${k} = CASE WHEN COALESCE(TRIM(${k}), '') = '' THEN ? ELSE ${k} END`).join(', ');
    supStmts.push({
      sql: `UPDATE partners SET ${sets} WHERE code = ? AND COALESCE(TRIM(representative_name), '') = ''`,
      args: [...keys.map(k => sp[k] || ''), sp.code],
    });
  }
  for (const [code, name, ptype, cat, legal] of extraLegalPartners) {
    supStmts.push({
      sql: `INSERT OR IGNORE INTO partners (code, name, partner_type, category, legal_name) VALUES (?, ?, ?, ?, ?)`,
      args: [code, name, ptype, cat, legal],
    });
    supStmts.push({
      sql: `UPDATE partners SET legal_name = ? WHERE code = ? AND COALESCE(TRIM(legal_name), '') = ''`,
      args: [legal, code],
    });
  }
  await dbBatch(supStmts).catch(() => {});

  // Check seed status in 1 parallel batch instead of 4 sequential round-trips
  const [userCount, whCount, stCount, spCount] = await Promise.all([
    dbGet('SELECT COUNT(*) as c FROM users'),
    dbGet('SELECT COUNT(*) as c FROM warehouses'),
    dbGet('SELECT COUNT(*) as c FROM staff'),
    dbGet('SELECT COUNT(*) as c FROM spare_parts'),
  ]);
  if (!userCount || userCount.c === 0) {
    const defaultPwd = hashPassword(process.env.DEFAULT_ADMIN_PASSWORD || 'benom2026');
    const defaults = [
      ['admin@benom.vn', 'Trần Anh Tuyến (Operations Lead)', defaultPwd, 'ADMIN', 'Operations'],
      ['ktv@benom.vn', 'Kỹ thuật viên benom (Mobile 4G)', defaultPwd, 'KTV', 'Technical'],
      ['store@benom.vn', 'Store 3001 / Pop-up 1001 / CSKH', defaultPwd, 'EDITOR', 'Store & CS'],
      ['viewer@benom.vn', 'Quản lý / Marketing (Chỉ Xem)', defaultPwd, 'VIEWER', 'Management'],
    ];
    for (const u of defaults) {
      await dbRun(
        `INSERT OR IGNORE INTO users (email, full_name, password_hash, role, department, active) VALUES (?,?,?,?,?,1)`,
        u
      );
    }
    console.log('[Auth] Seeded 4 default role accounts (password: benom2026).');
  }
  // Seed base warehouses & staff if empty (useful on fresh Turso cloud DB)
  if (!whCount || whCount.c === 0) {
    const whs = [
      ['3001', 'Store benom Parkson Lê Thánh Tôn', 'Store', 'Tầng 3, 35-45 Lê Thánh Tôn, Q.1, TP.HCM', 0, 0],
      ['9005', 'Kho DC Toàn Nhất (BD02 - Sóng Thần 1)', '3PL Warehouse', 'Số 10 ĐL Độc Lập, KCN Sóng Thần 1, Dĩ An', 300, 32700000],
      ['1001', 'Pop-up Store benom Aeon Bình Tân', 'Pop-up', 'Aeon Mall Bình Tân, TP.HCM', 0, 0],
    ];
    await dbBatch(whs.map(w => ({ sql: `INSERT OR IGNORE INTO warehouses (code, name, type, address, capacity_m2, monthly_fee_vnd) VALUES (?,?,?,?,?,?)`, args: w })));
  }
  if (!stCount || stCount.c === 0) {
    const staffRows = [
      ['260135', 'Trần Anh Tuyến', 'Operations Lead', 'Operations'],
      ['KTV01', 'Nguyễn Huy Hoàng Tuấn', 'Kỹ thuật viên', 'Operations'],
      ['KTV02', 'Trương Văn Tính', 'Kỹ thuật viên', 'Operations'],
    ];
    await dbBatch(staffRows.map(s => ({ sql: `INSERT OR IGNORE INTO staff (emp_code, full_name, role, department, active) VALUES (?,?,?,?,1)`, args: s })));
  }
  // Seed default furniture hardware / spare parts kit if empty (TASK-15)
  if (!spCount || spCount.c === 0) {
    const defaultsSp = [
      ['NK-OC-M6', 'Bulông lục giác M6 + Long đền (Bàn/Ghế/Kệ)', 'Ốc vít & Liên kết', 'Cái', 100, 30, 'Túi đồ KTV / Store 3001', 'Dùng cho ghế Cheri, kệ Keepsake, bàn trà'],
      ['NK-OC-M8', 'Bulông lục giác M8 chịu lực (Bàn ăn/Giường)', 'Ốc vít & Liên kết', 'Cái', 80, 20, 'Túi đồ KTV / Store 3001', 'Dùng cho bàn ăn Noma, khung giường Kito'],
      ['NK-CAM-15', 'Ốc cam liên kết + Chốt gỗ ø8 (Tủ/Kệ)', 'Ốc vít & Liên kết', 'Bộ', 60, 20, 'Store 3001', 'Khắc phục hở mối nối tủ/kệ lắp ráp'],
      ['NK-BL-GM', 'Bản lề giảm chấn cánh tủ (Thẳng/Cong)', 'Bản lề & Ray trượt', 'Cái', 24, 10, 'Store 3001', 'Bảo hành Cấp 1–2 cân chỉnh cánh tủ'],
      ['NK-BAS-GUONG', 'Bộ bas treo tường + Tắc kê ø8 & Vít khoan', 'Phụ kiện treo tường', 'Bộ', 30, 10, 'Túi đồ KTV', 'Treo gương Be-there, kệ treo tường Nolyn'],
      ['NK-NUT-CHAN', 'Nút đệm nỉ / cao su chống trầy sàn gỗ', 'Bảo vệ & Hoàn thiện', 'Cái', 120, 40, 'Túi đồ KTV', 'Chống trầy sàn khi bàn giao bàn/ghế'],
      ['NK-SAP-GO', 'Sáp / Dầu dưỡng gỗ tự nhiên & Dầu bôi trơn bi', 'Bảo dưỡng đồ gỗ', 'Chai', 6, 2, 'Store 3001', 'Bảo dưỡng bàn xoay Noma & mặt gỗ định kỳ'],
      ['NK-BUT-DAM', 'Bút dặm màu sơn gỗ (Tự nhiên / Óc chó / Đen)', 'Xử lý bề mặt gỗ', 'Cây', 9, 3, 'Túi đồ KTV', 'Chấm dặm vết xước nhẹ tại nhà khách (Cấp 1)'],
    ];
    await dbBatch(defaultsSp.map(sp => ({
      sql: `INSERT OR IGNORE INTO spare_parts (code, name, category, unit, stock_qty, min_stock, location, notes) VALUES (?,?,?,?,?,?,?,?)`,
      args: sp,
    })));
  }
  // One-time Max Stack calibration for DC 9005 (runs exactly once per DB, never overrides later manual edits)
  const calibRow = await dbGet(`SELECT value FROM schema_meta WHERE key = 'maxstack_calib_v1'`).catch(() => null);
  if (!calibRow) {
    try {
      const prodRows = await dbAll(`SELECT barcode, name_vn, box_h_cm, max_stack FROM products`);
      const stmts = [];
      for (const p of prodRows) {
        const cur = Math.max(1, Number(p.max_stack) || 1);
        let next = cur;
        if (isSofaProduct(p.name_vn)) {
          next = Math.min(cur, SOFA_MAX_STACK);
        } else if (Number(p.box_h_cm) > 0) {
          const capLayers = Math.max(1, Math.floor(SAFE_STACK_HEIGHT_CM / Number(p.box_h_cm)));
          next = Math.min(cur, capLayers);
        }
        if (next !== cur) {
          stmts.push({ sql: `UPDATE products SET max_stack = ? WHERE barcode = ?`, args: [next, p.barcode] });
        }
      }
      stmts.push({
        sql: `INSERT OR REPLACE INTO schema_meta (key, value) VALUES ('maxstack_calib_v1', datetime('now', '+7 hours'))`,
        args: [],
      });
      await dbBatch(stmts);
    } catch (err) {
      console.error('[DB] Max Stack calibration failed:', err.message);
    }
  }

  // One-time backfill for missing product/carton dims, English product names, and 9005 Max Stack calibration (~300 m²)
  const v2CalibRow = await dbGet(`SELECT value FROM schema_meta WHERE key = 'dims_en_calib_v2'`).catch(() => null);
  if (!v2CalibRow) {
    try {
      const EXPLICIT_DIM_PATCHES = {
        '8935273401020': { box_w_cm: 34, box_d_cm: 34, box_h_cm: 47, forceBox: true },
        '8935273401037': { box_w_cm: 34, box_d_cm: 34, box_h_cm: 47, forceBox: true },
        '8935382602059': { box_w_cm: 11.5, box_d_cm: 11.5, box_h_cm: 7, net_weight_g: 138, forceBox: true },
        '8935382602066': { box_w_cm: 11.5, box_d_cm: 11.5, box_h_cm: 7, net_weight_g: 138, forceBox: true },
        '4963264502290': { box_w_cm: 7.4, box_d_cm: 7.4, box_h_cm: 19.7, forceBox: true },
        '8935382602035': { box_w_cm: 18, box_d_cm: 18, box_h_cm: 6.5, net_weight_g: 400 },
        '8935382602042': { box_w_cm: 18, box_d_cm: 18, box_h_cm: 6.5, net_weight_g: 400 },
        '8935273400863': { length_mm: 250, width_mm: 140, height_mm: 100, net_weight_g: 500, box_w_cm: 25, box_d_cm: 14, box_h_cm: 10 },
        '8935273401778': { height_mm: 150, box_w_cm: 50, box_d_cm: 50, box_h_cm: 15 },
        '8935273401785': { height_mm: 20, box_w_cm: 25, box_d_cm: 25, box_h_cm: 2 },
        '8935273401792': { height_mm: 20, box_w_cm: 25, box_d_cm: 25, box_h_cm: 2 },
        '8935273401808': { height_mm: 20, box_w_cm: 25, box_d_cm: 25, box_h_cm: 2 },
        '8935273401815': { height_mm: 20, box_w_cm: 25, box_d_cm: 25, box_h_cm: 2 },
        '8935273455948': { height_mm: 20, box_w_cm: 25, box_d_cm: 25, box_h_cm: 2 },
        '8935273455955': { height_mm: 20, box_w_cm: 25, box_d_cm: 25, box_h_cm: 2 },
        '8935273455962': { height_mm: 20, box_w_cm: 25, box_d_cm: 25, box_h_cm: 2 },
        '8938564660045': { width_mm: 15 },
        '8938564660052': { width_mm: 15 },
        '8938564660069': { width_mm: 15 },
        '8938564660076': { width_mm: 15 },
        '8935273467255': { height_mm: 10 },
      };

      const EXPLICIT_EN_NAMES = {
        '2016253896008': 'Delivery Fee',
        '2016253902006': 'Product Installation Fee 1',
        '2016253919004': 'Product Installation Fee 2',
        '2016253926002': 'Product Installation Fee 3',
        '2016253933000': 'Product Installation Fee 4',
        '2016253940008': 'Product Installation Fee 5',
        '8935273402393': 'Light Purple Lavender Eye Care Couple Box',
        '8935273421196': 'Delivery Fee (Under 10km)',
        '8935273421202': 'Delivery Fee (10-20km)',
        '8935273421219': 'Delivery Fee (20-30km)',
        '8935273452374': 'benom Shipping Fee 1',
        '8935273452381': 'benom Shipping Fee 2',
        '8935273452398': 'benom Shipping Fee 3',
        '8935273452404': 'benom Shipping Fee 4',
        '8935273452411': 'benom Shipping Fee 5',
        '8935273452428': 'benom Shipping Fee 6',
        '8935273452435': 'benom Shipping Fee 7',
        '8935273452442': 'benom Shipping Fee 8',
        '8935273452459': 'benom Installation Fee 1',
        '8935273452466': 'benom Installation Fee 2',
        '8935273455849': 'Murest Sofa 2M Dark Ash Legs Brick Red Fabric',
        'BN-11111': 'Fabric Tote Bag',
        'BN-11112': 'Large FOC Paper Bag',
        'BN-11114': 'Metal Hanging Bar',
        'BN-11115': 'Defective Goods Carton',
        'BN-20001': 'Elia Lamp Empty Box',
        'BN-20002': 'Livia Lamp Empty Box',
        'BN-20003': 'Lumee Lamp Empty Box',
        'BN-20004': 'Solace Lamp Empty Box',
        'BN-29091': 'Ceramic Altar Set',
        'BN-29092': 'Stainless Steel Queue Stanchion',
        'BN-29093': 'Patterned Floor Tile 10x10',
      };

      const polishEnName = (raw) => {
        let s = String(raw || '').trim();
        if (!s) return '';
        s = s
          .replace(/\bMã Hàng\s+/gi, 'Item #')
          .replace(/ - Xanh dương nhạt$/i, ' - Light Blue')
          .replace(/ - Xanh dương$/i, ' - Blue')
          .replace(/ - Xanh navy$/i, ' - Navy')
          .replace(/ - Xám xanh$/i, ' - Slate Blue')
          .replace(/ - Tím nhạt$/i, ' - Lavender')
          .replace(/ - Trắng kem$/i, ' - Cream White')
          .replace(/ - Trắng$/i, ' - White')
          .replace(/ - Đen$/i, ' - Black')
          .replace(/ - Be$/i, ' - Beige')
          .replace(/ - Hồng$/i, ' - Pink')
          .replace(/ - Vàng nhạt$/i, ' - Light Yellow')
          .replace(/ - Vàng$/i, ' - Yellow');
        // Title-case if string has >= 4 letters and is entirely lowercase (e.g. 'dozy cushion inner')
        if (/[a-z]/.test(s) && s === s.toLowerCase()) {
          s = s.replace(/\b([a-z])/g, (_, ch) => ch.toUpperCase());
        }
        return s;
      };

      const allProds = await dbAll(`
        SELECT barcode, name_vn, name_en, length_mm, width_mm, height_mm, net_weight_g,
               box_w_cm, box_d_cm, box_h_cm, qty_per_pcs, qty_per_box, max_stack
        FROM products
      `);

      const stmts = [];
      const prodByBc = new Map();

      for (const p of allProds) {
        const patch = EXPLICIT_DIM_PATCHES[p.barcode] || null;
        let l = Number(p.length_mm) || 0;
        let w = Number(p.width_mm) || 0;
        let h = Number(p.height_mm) || 0;
        let nw = Number(p.net_weight_g) || 0;
        let bw = Number(p.box_w_cm) || 0;
        let bd = Number(p.box_d_cm) || 0;
        let bh = Number(p.box_h_cm) || 0;
        let ms = Math.max(1, Number(p.max_stack) || 1);

        if (patch) {
          if (patch.length_mm && l <= 0) l = patch.length_mm;
          if (patch.width_mm && w <= 0) w = patch.width_mm;
          if (patch.height_mm && h <= 0) h = patch.height_mm;
          if (patch.net_weight_g && nw <= 0) nw = patch.net_weight_g;
          if (patch.forceBox) {
            bw = patch.box_w_cm;
            bd = patch.box_d_cm;
            bh = patch.box_h_cm;
          } else if (bw <= 0 || bd <= 0 || bh <= 0) {
            if (patch.box_w_cm) bw = patch.box_w_cm;
            if (patch.box_d_cm) bd = patch.box_d_cm;
            if (patch.box_h_cm) bh = patch.box_h_cm;
          }
        }

        const wasMissingBox = bw <= 0 || bd <= 0 || bh <= 0 || Boolean(patch?.forceBox);
        if (l > 0 && w > 0) {
          if (h <= 0) h = 15;
          if (bw <= 0 || bd <= 0 || bh <= 0) {
            bw = Number((l / 10).toFixed(1));
            bd = Number((w / 10).toFixed(1));
            bh = Number((Math.max(h, 15) / 10).toFixed(1));
          }
        }

        if (isSofaProduct(p.name_vn)) {
          ms = Math.min(ms, SOFA_MAX_STACK);
        } else if (wasMissingBox && bh > 0) {
          ms = Math.max(1, Math.min(40, Math.floor(SAFE_STACK_HEIGHT_CM / bh)));
        }

        const curEn = String(p.name_en || '').trim();
        let nextEn = EXPLICIT_EN_NAMES[p.barcode] || polishEnName(curEn);
        if (!nextEn && p.name_vn) nextEn = p.name_vn;

        const rowObj = {
          ...p,
          length_mm: l,
          width_mm: w,
          height_mm: h,
          net_weight_g: nw,
          box_w_cm: bw,
          box_d_cm: bd,
          box_h_cm: bh,
          max_stack: ms,
          name_en: nextEn,
        };
        prodByBc.set(p.barcode, rowObj);

        if (
          l !== (Number(p.length_mm) || 0) ||
          w !== (Number(p.width_mm) || 0) ||
          h !== (Number(p.height_mm) || 0) ||
          nw !== (Number(p.net_weight_g) || 0) ||
          bw !== (Number(p.box_w_cm) || 0) ||
          bd !== (Number(p.box_d_cm) || 0) ||
          bh !== (Number(p.box_h_cm) || 0) ||
          ms !== Math.max(1, Number(p.max_stack) || 1) ||
          nextEn !== curEn
        ) {
          stmts.push({
            sql: `UPDATE products
                  SET name_en = ?, length_mm = ?, width_mm = ?, height_mm = ?, net_weight_g = ?,
                      box_w_cm = ?, box_d_cm = ?, box_h_cm = ?, max_stack = ?
                  WHERE barcode = ?`,
            args: [nextEn, l, w, h, nw, bw, bd, bh, ms, p.barcode],
          });
        }
      }

      // Balance DC 9005 Max Stack cleanly so total footprint with all 109 SKUs stays ~300 m² (Sofa <= 2)
      const m9005Row = await dbGet(`SELECT MAX(target_month) as m FROM erp_snapshots WHERE store_code = '9005'`).catch(() => null);
      if (m9005Row?.m) {
        const snapRows = await dbAll(
          `SELECT barcode, product_name, close_qty FROM erp_snapshots WHERE store_code = '9005' AND target_month = ? AND close_qty > 0`,
          [m9005Row.m]
        );
        const whItems = snapRows
          .map(s => {
            const p = prodByBc.get(s.barcode);
            if (!p) return null;
            const ba = (p.box_w_cm * p.box_d_cm) / 10000;
            const den = (Number(p.qty_per_pcs) || 1) * (Number(p.qty_per_box) || 1);
            return {
              barcode: s.barcode,
              name: s.product_name || p.name_vn,
              qty: Number(s.close_qty) || 0,
              ba,
              den,
              bh: p.box_h_cm,
              ms: p.max_stack,
              isSofa: isSofaProduct(s.product_name || p.name_vn),
            };
          })
          .filter(Boolean);

        const calcTotalArea = () =>
          whItems.reduce((sum, x) => {
            if (x.ba <= 0) return sum;
            return sum + Math.ceil((x.qty / x.den) / x.ms) * x.ba * 1.15;
          }, 0);

        let guard = 0;
        const adjusted = new Map();
        while (calcTotalArea() > 300.5 && guard < 120) {
          guard++;
          let bestItem = null;
          let bestSaving = 0;
          for (const x of whItems) {
            if (x.isSofa || x.ba <= 0 || x.bh <= 0) continue;
            const nextMs = x.ms + 1;
            if (nextMs > 40 || nextMs * x.bh > 210) continue;
            const curPos = Math.ceil((x.qty / x.den) / x.ms);
            const nextPos = Math.ceil((x.qty / x.den) / nextMs);
            const saving = (curPos - nextPos) * x.ba * 1.15;
            if (saving > bestSaving) {
              bestSaving = saving;
              bestItem = x;
            }
          }
          if (!bestItem || bestSaving <= 0) break;
          bestItem.ms += 1;
          adjusted.set(bestItem.barcode, bestItem.ms);
        }

        for (const [bc, finalMs] of adjusted.entries()) {
          stmts.push({ sql: `UPDATE products SET max_stack = ? WHERE barcode = ?`, args: [finalMs, bc] });
        }
      }

      stmts.push({
        sql: `INSERT OR REPLACE INTO schema_meta (key, value) VALUES ('dims_en_calib_v2', datetime('now', '+7 hours'))`,
        args: [],
      });
      await dbBatch(stmts);
    } catch (err) {
      console.error('[DB] dims_en_calib_v2 migration failed:', err.message);
    }
  }

  // One-time Aging Stock 202611 authoritative baseline sync (9005 + 3001 + 7 ERP 202611 diffs)
  const aging2611Row = await dbGet(`SELECT value FROM schema_meta WHERE key = 'aging_202611_baseline_v1'`).catch(() => null);
  if (!aging2611Row) {
    try {
      const seedGzPath = path.join(__dirname, 'seeds', 'aging_202611.json.gz');
      if (fs.existsSync(seedGzPath)) {
        const seed = JSON.parse(zlib.gunzipSync(fs.readFileSync(seedGzPath)).toString('utf8'));
        await dbRun(`DELETE FROM stock_aging_items WHERE report_month = '202611' AND store_code IN ('9005', '3001')`);
        await dbRun(`DELETE FROM stock_aging_snapshots WHERE report_month = '202611' AND store_code IN ('9005', '3001')`);
        const itemSql = `
          INSERT INTO stock_aging_items (
            report_month, store_code, barcode, product_name, category_code, layer1,
            close_qty, close_cst, qty_le3, qty_4_6, qty_le6, qty_7_12, qty_13_24, qty_25_36, qty_gt36,
            amt_le3, amt_4_6, amt_le6, amt_7_12, amt_13_24, amt_25_36, amt_gt36, buckets_json, source
          ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'imported')
        `;
        for (let i = 0; i < (seed.items || []).length; i += 100) {
          await dbBatch(seed.items.slice(i, i + 100).map(r => ({
            sql: itemSql,
            args: [
              r.report_month, r.store_code, r.barcode, r.product_name, r.category_code, r.layer1,
              r.close_qty, r.close_cst, r.qty_le3, r.qty_4_6, r.qty_le6, r.qty_7_12, r.qty_13_24, r.qty_25_36, r.qty_gt36,
              r.amt_le3, r.amt_4_6, r.amt_le6, r.amt_7_12, r.amt_13_24, r.amt_25_36, r.amt_gt36, r.buckets_json,
            ],
          })));
        }
        const snapSql = `
          INSERT INTO stock_aging_snapshots (
            report_month, store_code, category_code, layer1, layer2, layer3, layer4,
            close_qty, close_cst, qty_le3, qty_4_6, qty_le6, qty_7_12, qty_13_24, qty_25_36, qty_gt36,
            amt_le3, amt_4_6, amt_le6, amt_7_12, amt_13_24, amt_25_36, amt_gt36, source
          ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'imported')
        `;
        for (let i = 0; i < (seed.snaps || []).length; i += 100) {
          await dbBatch(seed.snaps.slice(i, i + 100).map(c => ({
            sql: snapSql,
            args: [
              c.report_month, c.store_code, c.category_code, c.layer1, c.layer2, c.layer3, c.layer4,
              c.close_qty, c.close_cst, c.qty_le3, c.qty_4_6, c.qty_le6, c.qty_7_12, c.qty_13_24, c.qty_25_36, c.qty_gt36,
              c.amt_le3, c.amt_4_6, c.amt_le6, c.amt_7_12, c.amt_13_24, c.amt_25_36, c.amt_gt36,
            ],
          })));
        }
        if (Array.isArray(seed.erp) && seed.erp.length > 0) {
          await dbBatch(seed.erp.map(u => ({
            sql: `UPDATE erp_snapshots SET open_qty=?, income_qty=?, sales_qty=?, adj_qty=?, close_qty=?, close_cst=? WHERE target_month=? AND store_code=? AND barcode=?`,
            args: [u.open_qty, u.income_qty, u.sales_qty, u.adj_qty, u.close_qty, u.close_cst, u.target_month, u.store_code, u.barcode],
          })));
        }
        await dbRun(`INSERT OR REPLACE INTO schema_meta (key, value) VALUES ('aging_202611_baseline_v1', datetime('now', '+7 hours'))`);
        console.log(`[DB] Seeded Aging Stock 202611 baseline (${seed.items?.length || 0} items, ${seed.snaps?.length || 0} categories).`);
      }
    } catch (err) {
      console.error('[DB] aging_202611_baseline_v1 seed failed:', err.message);
    }
  }

  // One-time standardized 26-supplier master sync (2026-12-08) for Local SQLite & Turso Cloud
  const sup2612Row = await dbGet(`SELECT value FROM schema_meta WHERE key = 'suppliers_standard_202612_v1'`).catch(() => null);
  if (!sup2612Row) {
    try {
      const supSeedPath = path.join(__dirname, 'seeds', 'suppliers_202612.json.gz');
      if (fs.existsSync(supSeedPath)) {
        const patches = JSON.parse(zlib.gunzipSync(fs.readFileSync(supSeedPath)).toString('utf8'));
        const existingRows = await dbAll(`SELECT * FROM partners`);
        const existingMap = new Map(existingRows.map(p => [String(p.code || '').trim(), p]));
        const fields = [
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
        const cols = ['code', ...fields];
        const updates = fields.map(f => `${f} = excluded.${f}`).join(', ');
        const sql = `INSERT INTO partners (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')}) ON CONFLICT(code) DO UPDATE SET ${updates}`;
        const stmts = patches.map(patch => {
          const prev = existingMap.get(patch.code) || {};
          const merged = {};
          for (const f of fields) {
            merged[f] = String(patch[f] !== undefined ? patch[f] : (prev[f] ?? '')).trim();
          }
          return { sql, args: [patch.code, ...fields.map(f => merged[f])] };
        });
        await dbBatch(stmts);
        if (existingMap.has('SUP-1')) {
          const refRow = await dbGet(
            `SELECT (SELECT COUNT(*) FROM products WHERE supplier_code='SUP-1') + (SELECT COUNT(*) FROM purchase_orders WHERE supplier_code='SUP-1') + (SELECT COUNT(*) FROM warehouse_slips WHERE partner_code='SUP-1') as c`
          );
          if (Number(refRow?.c || 0) === 0) {
            await dbRun(`DELETE FROM partners WHERE code = 'SUP-1'`);
          }
        }
        await dbRun(`INSERT OR REPLACE INTO schema_meta (key, value) VALUES ('suppliers_standard_202612_v1', datetime('now', '+7 hours'))`);
        console.log(`[DB] Seeded standardized supplier directory (${patches.length} suppliers).`);
      }
    } catch (err) {
      console.error('[DB] suppliers_standard_202612_v1 seed failed:', err.message);
    }
  }

  // One-time Customer Insight 5W+1H baseline seed (2026-12-13) for Local SQLite & Turso Cloud
  const ciSeedRow = await dbGet(`SELECT value FROM schema_meta WHERE key = 'customer_insights_seed_v1'`).catch(() => null);
  if (!ciSeedRow) {
    try {
      const ciSeedPath = path.join(__dirname, 'seeds', 'customer_insights_202612.json.gz');
      if (fs.existsSync(ciSeedPath)) {
        const rows = JSON.parse(zlib.gunzipSync(fs.readFileSync(ciSeedPath)).toString('utf8'));
        const ciFields = [
          'invoice_no', 'journey_date', 'w_who', 'w_what', 'w_where', 'w_why', 'w_how',
          'ci_demographics', 'ci_occupation', 'ci_buying_behavior', 'ci_space_function', 'ci_product_review',
          'journey_outcome', 'friction_tags_json', 'acquisition_channel', 'housing_type',
          'customer_segment', 'decision_driver', 'sentiment_score', 'upsell_potential',
          'sales_followup_status', 'sales_followup_note', 'recorded_by', 'source',
        ];
        const sql = `INSERT INTO customer_insights (${ciFields.join(',')}) VALUES (${ciFields.map(() => '?').join(',')}) ON CONFLICT(invoice_no) DO UPDATE SET ${ciFields.slice(1).map(f => `${f}=excluded.${f}`).join(',')}`;
        for (let i = 0; i < rows.length; i += 100) {
          await dbBatch(rows.slice(i, i + 100).map(r => ({
            sql,
            args: ciFields.map(f => r[f] ?? (f === 'sentiment_score' ? 5 : f === 'friction_tags_json' ? '[]' : '')),
          })));
        }
        await dbRun(`INSERT OR REPLACE INTO schema_meta (key, value) VALUES ('customer_insights_seed_v1', datetime('now', '+7 hours'))`);
        console.log(`[DB] Seeded Sales Customer Insight (${rows.length} journeys).`);
      }
    } catch (err) {
      console.error('[DB] customer_insights_seed_v1 failed:', err.message);
    }
  }

  // One-time weekly POS sales rollup seed (2026-12-13) for Local SQLite & Turso Cloud
  const posWSeedRow = await dbGet(`SELECT value FROM schema_meta WHERE key = 'pos_weekly_sales_seed_v1'`).catch(() => null);
  if (!posWSeedRow) {
    try {
      const seedPath = path.join(__dirname, 'seeds', 'pos_weekly_sales_202612.json.gz');
      if (fs.existsSync(seedPath)) {
        const rows = JSON.parse(zlib.gunzipSync(fs.readFileSync(seedPath)).toString('utf8'));
        const sql = `
          INSERT INTO pos_weekly_sales (store_code, week_key, week_start, sales_month, barcode, qty, sales_amt, sales_incl, discount_amt, cogs)
          VALUES (?,?,?,?,?,?,?,?,?,?)
          ON CONFLICT(store_code, week_key, barcode) DO UPDATE SET
            week_start=excluded.week_start, sales_month=excluded.sales_month,
            qty=excluded.qty, sales_amt=excluded.sales_amt, sales_incl=excluded.sales_incl,
            discount_amt=excluded.discount_amt, cogs=excluded.cogs
        `;
        for (let i = 0; i < rows.length; i += 100) {
          await dbBatch(rows.slice(i, i + 100).map(r => ({
            sql,
            args: [r.s, r.w, r.ws, r.m, r.b, r.q, r.sa, r.si, r.d, r.c],
          })));
        }
        await dbRun(`INSERT OR REPLACE INTO schema_meta (key, value) VALUES ('pos_weekly_sales_seed_v1', datetime('now', '+7 hours'))`);
        console.log(`[DB] Seeded pos_weekly_sales (${rows.length} weekly SKU rollups).`);
      }
    } catch (err) {
      console.error('[DB] pos_weekly_sales_seed_v1 failed:', err.message);
    }
  }

  // One-time POS Receipt Header seed (2026-12-14) for Local SQLite & Turso Cloud
  const posRcptSeedRow = await dbGet(`SELECT value FROM schema_meta WHERE key = 'pos_receipts_seed_v1'`).catch(() => null);
  if (!posRcptSeedRow) {
    try {
      const seedPath = path.join(__dirname, 'seeds', 'pos_receipts_202612.json.gz');
      if (fs.existsSync(seedPath)) {
        const rows = JSON.parse(zlib.gunzipSync(fs.readFileSync(seedPath)).toString('utf8'));
        const sql = `
          INSERT INTO pos_receipts (
            slip_no, store_code, pos_terminal, trading_dt, sales_date, sales_month, hour,
            slip_div, div_type, items, net_sales_incl, disc_on_total, disc_pct,
            sales_staff, approver, reason_tran_void, reason_subtotal_disc, reason_hold, reason_return, reason_delete,
            rounding_adjust, adjusted_total, cash, credit, receivable, vnpay, bank, momo,
            change_voucher, excess_voucher, ec_order_no
          ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
          ON CONFLICT(slip_no) DO UPDATE SET
            store_code=excluded.store_code, pos_terminal=excluded.pos_terminal, trading_dt=excluded.trading_dt,
            sales_date=excluded.sales_date, sales_month=excluded.sales_month, hour=excluded.hour,
            slip_div=excluded.slip_div, div_type=excluded.div_type, items=excluded.items,
            net_sales_incl=excluded.net_sales_incl, disc_on_total=excluded.disc_on_total, disc_pct=excluded.disc_pct,
            sales_staff=excluded.sales_staff, approver=excluded.approver,
            reason_tran_void=excluded.reason_tran_void, reason_subtotal_disc=excluded.reason_subtotal_disc,
            reason_hold=excluded.reason_hold, reason_return=excluded.reason_return, reason_delete=excluded.reason_delete,
            rounding_adjust=excluded.rounding_adjust, adjusted_total=excluded.adjusted_total,
            cash=excluded.cash, credit=excluded.credit, receivable=excluded.receivable,
            vnpay=excluded.vnpay, bank=excluded.bank, momo=excluded.momo,
            change_voucher=excluded.change_voucher, excess_voucher=excluded.excess_voucher,
            ec_order_no=excluded.ec_order_no, updated_at=datetime('now', '+7 hours')
        `;
        for (let i = 0; i < rows.length; i += 100) {
          await dbBatch(rows.slice(i, i + 100).map(r => ({
            sql,
            args: [
              r.sn, r.st, r.pt, r.dt, r.sd, r.sm, r.hr,
              r.dv, r.ty, r.it, r.ns, r.do, r.dp,
              r.sf, r.ap, r.rv, r.rd, r.rh, r.rr, r.rl,
              r.ra, r.at, r.ca, r.cr, r.rc, r.vn, r.bk, r.mo,
              r.cv, r.ev, r.ec,
            ],
          })));
        }
        await dbRun(`INSERT OR REPLACE INTO schema_meta (key, value) VALUES ('pos_receipts_seed_v1', datetime('now', '+7 hours'))`);
        console.log(`[DB] Seeded pos_receipts (${rows.length} POS slips).`);
      }
    } catch (err) {
      console.error('[DB] pos_receipts_seed_v1 failed:', err.message);
    }
  }

  // One-time Layer1 Monthly Sales seed (2026-12-14) for Local SQLite & Turso Cloud
  const l1SeedRow = await dbGet(`SELECT value FROM schema_meta WHERE key = 'layer1_monthly_sales_seed_v1'`).catch(() => null);
  if (!l1SeedRow) {
    try {
      const seedPath = path.join(__dirname, 'seeds', 'layer1_monthly_sales_202612.json.gz');
      if (fs.existsSync(seedPath)) {
        const rows = JSON.parse(zlib.gunzipSync(fs.readFileSync(seedPath)).toString('utf8'));
        const sql = `
          INSERT INTO layer1_monthly_sales (
            store_code, sales_month, layer1, customer, gross_incl, discount, net_incl, vat, net_excl, qty,
            yearly_customer, yearly_sales_incl, yearly_net_incl, yearly_pi
          ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
          ON CONFLICT(store_code, sales_month, layer1) DO UPDATE SET
            customer=excluded.customer, gross_incl=excluded.gross_incl, discount=excluded.discount,
            net_incl=excluded.net_incl, vat=excluded.vat, net_excl=excluded.net_excl, qty=excluded.qty,
            yearly_customer=excluded.yearly_customer, yearly_sales_incl=excluded.yearly_sales_incl,
            yearly_net_incl=excluded.yearly_net_incl, yearly_pi=excluded.yearly_pi
        `;
        for (let i = 0; i < rows.length; i += 100) {
          await dbBatch(rows.slice(i, i + 100).map(r => ({
            sql,
            args: [r.st, r.sm, r.l1, r.cu, r.gi, r.di, r.ni, r.va, r.ne, r.qt, r.yc, r.ys, r.yn, r.yp],
          })));
        }
        await dbRun(`INSERT OR REPLACE INTO schema_meta (key, value) VALUES ('layer1_monthly_sales_seed_v1', datetime('now', '+7 hours'))`);
        console.log(`[DB] Seeded layer1_monthly_sales (${rows.length} monthly category rows).`);
      }
    } catch (err) {
      console.error('[DB] layer1_monthly_sales_seed_v1 failed:', err.message);
    }
  }

  const s1001SeedRow = await dbGet(`SELECT value FROM schema_meta WHERE key = 'store_1001_stock_seed_v1'`).catch(() => null);
  if (!s1001SeedRow) {
    try {
      await dbRun(
        `INSERT OR IGNORE INTO warehouses (code, name, type, address, capacity_m2, monthly_fee_vnd) VALUES (?,?,?,?,?,?)`,
        ['1001', 'Pop-up Store 1001 (Aeon Mall Bình Tân)', 'POPUP', 'Aeon Mall Bình Tân, TP.HCM (Dùng chung ERP 3001 / POS 20)', 0, 0]
      );
      const seedPath = path.join(__dirname, 'data', 'store1001Seed.json');
      if (fs.existsSync(seedPath)) {
        const rows = JSON.parse(fs.readFileSync(seedPath, 'utf8'));
        const scanDate = new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
        const sql = `
          INSERT OR IGNORE INTO store_1001_stock (barcode, product_name, scan_qty, scan_date, note, updated_by, updated_at)
          VALUES (?, ?, ?, ?, 'Seed Pivot Scan ban đầu', 'System', datetime('now', '+7 hours'))
        `;
        for (let i = 0; i < rows.length; i += 100) {
          await dbBatch(rows.slice(i, i + 100).map(r => ({
            sql,
            args: [String(r[0] || '').trim(), String(r[1] || '').trim(), Number(r[2]) || 0, scanDate],
          })));
        }
        await dbRun(`INSERT OR REPLACE INTO schema_meta (key, value) VALUES ('store_1001_stock_seed_v1', datetime('now', '+7 hours'))`);
        console.log(`[DB] Seeded store_1001_stock (${rows.length} SKUs).`);
      }
    } catch (err) {
      console.error('[DB] store_1001_stock_seed_v1 failed:', err.message);
    }
  }

  const chSeed = ['Website Haravan', 'Instagram', 'Meta', 'Facebook', 'Zalo OA', 'Website'];
  await dbBatch(chSeed.map((name, idx) => ({
    sql: `INSERT OR IGNORE INTO sales_channels (name, sort_order, created_by) VALUES (?, ?, 'System')`,
    args: [name, idx + 1],
  }))).catch(() => {});

  // Official Benom Payment Term Codes (PO Module v2)
  const ptSeed = [
    ['2T-10', '2 TIMES', 50, 10, 'PO DATE',
      'Thanh toán đợt 1 – 50% (trong vòng 10 ngày làm việc kể từ ngày ký Hợp đồng hoặc Đơn đặt hàng).',
      '1st Payment - 50% (within 10 working days from the signing date of the Contract or PO)',
      50, 30, 'END OF MONTH OF GOODS RECEIVED',
      'Thanh toán đợt 2 – 50% (sau 30 ngày kể từ cuối tháng có ngày nhận hàng).',
      '2nd Payment - 50% (30 days after the end of the month in which goods are received.)'],
    ['2T-15', '2 TIMES', 50, 15, 'PO DATE',
      'Thanh toán đợt 1 – 50% (trong vòng 15 ngày làm việc kể từ ngày ký Hợp đồng hoặc Đơn đặt hàng).',
      '1st Payment - 50% (within 15 working days from the signing date of the Contract or PO)',
      50, 30, 'END OF MONTH OF GOODS RECEIVED',
      'Thanh toán đợt 2 – 50% (sau 30 ngày kể từ cuối tháng có ngày nhận hàng).',
      '2nd Payment - 50% (30 days after the end of the month in which goods are received.)'],
    ['2T-10-10', '2 TIMES', 50, 10, 'PO DATE',
      'Thanh toán đợt 1 – 50% (trong vòng 10 ngày làm việc kể từ ngày ký Hợp đồng hoặc Đơn đặt hàng).',
      '1st Payment - 50% (within 10 working days from the signing date of the Contract or PO)',
      50, 10, 'END OF MONTH OF GOODS RECEIVED',
      'Thanh toán đợt 2 – 50% (sau 10 ngày kể từ cuối tháng có ngày nhận hàng).',
      '2nd Payment - 50% (10 days after the end of the month in which goods are received.)'],
    ['1T-30', '1 TIME', 100, 30, 'END OF MONTH OF GOODS RECEIVED',
      'Thanh toán – 100% (trong vòng 30 ngày kể từ cuối tháng có ngày nhận hàng).',
      'Payment - 100% (within 30 days after the end of the month in which goods are received)',
      0, 0, '', '', ''],
    ['1T-45', '1 TIME', 100, 45, 'END OF MONTH OF GOODS RECEIVED',
      'Thanh toán – 100% (trong vòng 45 ngày kể từ cuối tháng có ngày nhận hàng).',
      'Payment - 100% (within 45 days after the end of the month in which goods are received)',
      0, 0, '', '', ''],
    ['1 TIME', '1 TIME', 100, 0, 'GOODS & DOCUMENTS RECEIVED',
      'Thanh toán – 100% sau khi nhận đủ hàng và chứng từ hợp lệ.',
      'Payment - 100% upon receipt of goods and valid documents.',
      0, 0, '', '', ''],
  ];
  await dbBatch(ptSeed.map(row => ({
    sql: `INSERT OR IGNORE INTO payment_terms (code, payment_type, p1_pct, p1_days, p1_condition, p1_vn, p1_en, p2_pct, p2_days, p2_condition, p2_vn, p2_en) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    args: row,
  }))).catch(() => {});

  const supTermMap = [
    ['100806', '2T-10'], ['100810', '2T-10-10'], ['100814', '1T-30'],
    ['100818', '2T-10'], ['100819', '2T-10'], ['100821', '1T-30'],
    ['100234', '1T-45'], ['100891', '2T-10'], ['100808', '1T-30'],
    ['100820', '1T-30'], ['100900', '2T-15'], ['100807', '1 TIME'],
  ];
  await dbBatch(supTermMap.map(([code, term]) => ({
    sql: `UPDATE partners SET payment_term_code = ? WHERE code = ? AND COALESCE(payment_term_code, '') = ''`,
    args: [term, code],
  }))).catch(() => {});

  // One-time 2026 PO baseline seed (18 POs + 131 line items + 23 payments) for fresh Turso Cloud DBs
  const poSeedRow = await dbGet(`SELECT value FROM schema_meta WHERE key = 'po_202612_seed_v1'`).catch(() => null);
  if (!poSeedRow) {
    try {
      const existingPoCount = Number((await dbGet(`SELECT COUNT(*) as c FROM purchase_orders`).catch(() => null))?.c || 0);
      const poSeedPath = path.join(__dirname, 'seeds', 'po_202612.json.gz');
      if (existingPoCount === 0 && fs.existsSync(poSeedPath)) {
        const seed = JSON.parse(zlib.gunzipSync(fs.readFileSync(poSeedPath)).toString('utf8'));
        const pos = Array.isArray(seed.pos) ? seed.pos : [];
        const items = Array.isArray(seed.items) ? seed.items : [];
        const payments = Array.isArray(seed.payments) ? seed.payments : [];
        const poIdByOldId = new Map();
        const poIdByNo = new Map();

        const poCols = [
          'po_no', 'revision_no', 'po_date', 'po_category', 'contract_no',
          'supplier_code', 'supplier_name', 'vendor_legal_name', 'vendor_tax_code',
          'vendor_address', 'vendor_bank_account', 'vendor_bank_name',
          'ship_to_warehouse', 'delivery_schedule', 'requested_delivery_date',
          'confirmed_delivery_date', 'actual_delivery_date',
          'po_cloud_no', 'purchase_slip_no', 'invoice_no',
          'subtotal', 'vat_rate', 'vat_amount', 'total_after_vat',
          'payment_mode', 'payment_term_code', 'deposit_pct', 'deposit_amount', 'balance_amount',
          'approval_status', 'status', 'description', 'approval_file_url',
          'is_sample', 'notes', 'created_by', 'created_at', 'updated_at',
        ];
        const poPlaceholders = poCols.map(() => '?').join(',');
        for (const p of pos) {
          const r = await dbRun(
            `INSERT OR IGNORE INTO purchase_orders (${poCols.join(',')}) VALUES (${poPlaceholders})`,
            poCols.map(c => (p[c] === undefined ? '' : p[c]))
          );
          const inserted = r?.lastInsertRowid
            ? { id: Number(r.lastInsertRowid) }
            : await dbGet(`SELECT id FROM purchase_orders WHERE po_no = ?`, [p.po_no]);
          if (inserted?.id) {
            if (p.id != null) poIdByOldId.set(Number(p.id), Number(inserted.id));
            poIdByNo.set(String(p.po_no || ''), Number(inserted.id));
          }
        }

        const itemCols = [
          'po_id', 'product_code', 'barcode', 'product_name', 'image_url',
          'unit', 'qty', 'received_qty', 'unit_price', 'discount_pct',
          'unit_price_after_disc', 'vat_rate', 'line_total', 'remark',
        ];
        const itemPlaceholders = itemCols.map(() => '?').join(',');
        const itemStmts = [];
        for (const it of items) {
          const mappedPoId = poIdByOldId.get(Number(it.po_id));
          if (!mappedPoId) continue;
          itemStmts.push({
            sql: `INSERT INTO purchase_order_items (${itemCols.join(',')}) VALUES (${itemPlaceholders})`,
            args: itemCols.map(c => (c === 'po_id' ? mappedPoId : (it[c] === undefined ? '' : it[c]))),
          });
        }
        for (let i = 0; i < itemStmts.length; i += 80) {
          await dbBatch(itemStmts.slice(i, i + 80));
        }

        const payCols = [
          'po_id', 'po_no', 'supplier_code', 'supplier_name', 'payment_stage',
          'amount_vnd', 'due_date', 'paid_date', 'status', 'docs_complete',
          'invoice_ref', 'drive_url', 'notes', 'created_by', 'created_at',
          'updated_at', 'po_cloud_no', 'payment_term_code', 'payment_no',
          'payment_pct', 'trigger_date', 'submit_portal_date', 'pr_no', 'pr_creation_date',
        ];
        const payPlaceholders = payCols.map(() => '?').join(',');
        const payStmts = [];
        for (const pay of payments) {
          const mappedPoId = poIdByOldId.get(Number(pay.po_id)) ?? poIdByNo.get(String(pay.po_no || '')) ?? null;
          payStmts.push({
            sql: `INSERT INTO po_payments (${payCols.join(',')}) VALUES (${payPlaceholders})`,
            args: payCols.map(c => (c === 'po_id' ? mappedPoId : (pay[c] === undefined ? '' : pay[c]))),
          });
        }
        for (let i = 0; i < payStmts.length; i += 80) {
          await dbBatch(payStmts.slice(i, i + 80));
        }
        console.log(`[DB] Seeded 2026 PO baseline (${pos.length} POs, ${itemStmts.length} items, ${payStmts.length} payments).`);
      }
      await dbRun(`INSERT OR REPLACE INTO schema_meta (key, value) VALUES ('po_202612_seed_v1', datetime('now', '+7 hours'))`);
    } catch (err) {
      console.error('[DB] po_202612_seed_v1 failed:', err.message);
    }
  }

  // One-time 2025-2026 Supplier Performance Evaluation baseline seed for fresh Turso Cloud / SQLite DBs
  const supEvalSeedRow = await dbGet(`SELECT value FROM schema_meta WHERE key = 'supplier_eval_2025_2026_v1'`).catch(() => null);
  if (!supEvalSeedRow) {
    try {
      const existingLedgerCount = Number((await dbGet(`SELECT COUNT(*) as c FROM supplier_po_ledger`).catch(() => null))?.c || 0);
      const evalSeedPath = path.join(__dirname, 'seeds', 'supplier_eval_2025_2026.json.gz');
      if (existingLedgerCount === 0 && fs.existsSync(evalSeedPath)) {
        const seed = JSON.parse(zlib.gunzipSync(fs.readFileSync(evalSeedPath)).toString('utf8'));
        const ledger = Array.isArray(seed.po_ledger) ? seed.po_ledger : [];
        const receipts = Array.isArray(seed.cloud_receipts) ? seed.cloud_receipts : [];
        const skus = Array.isArray(seed.sku_baseline) ? seed.sku_baseline : [];
        const extraPartners = Array.isArray(seed.partners) ? seed.partners : [];

        if (extraPartners.length) {
          await dbBulkWrite(
            'partners',
            ['code', 'name', 'partner_type', 'category'],
            extraPartners.map(p => [p.code, p.name, p.partner_type, p.category]),
            { mode: 'INSERT OR IGNORE' }
          );
        }
        if (ledger.length) {
          await dbBulkWrite(
            'supplier_po_ledger',
            ['year', 'supplier_code', 'supplier_name', 'supplier_group', 'order_date', 'order_month', 'po_cloud_no', 'purchase_slip_no', 'bn_po_no', 'po_type', 'total_qty', 'amount_excl_vat', 'vat_rate', 'amount_incl_vat', 'invoice_date', 'invoice_no', 'payment_status', 'notes', 'source'],
            ledger.map(r => [r.year, r.supplier_code, r.supplier_name, r.supplier_group, r.order_date, r.order_month, r.po_cloud_no, r.purchase_slip_no, r.bn_po_no, r.po_type, r.total_qty, r.amount_excl_vat, r.vat_rate, r.amount_incl_vat, r.invoice_date, r.invoice_no, r.payment_status, r.notes, r.source || 'seed_2025_2026'])
          );
        }
        if (receipts.length) {
          await dbBulkWrite(
            'supplier_cloud_receipts',
            ['store_code', 'store_name', 'po_no', 'order_date', 'supplier_code', 'supplier_name', 'purchased_date', 'purchase_record_date', 'purchase_slip_no', 'adjust_slip_no', 'purchase_slip_line_no', 'po_line_no', 'barcode', 'item_code', 'item_name', 'purchased_qty', 'purchase_unit_price', 'purchased_amount', 'link_iv_no', 'invoice_qty', 'invoice_unit_price', 'invoice_amount', 'dedup_key'],
            receipts.map(r => [r.store_code, r.store_name, r.po_no, r.order_date, r.supplier_code, r.supplier_name, r.purchased_date, r.purchase_record_date, r.purchase_slip_no, r.adjust_slip_no, r.purchase_slip_line_no, r.po_line_no, r.barcode, r.item_code, r.item_name, r.purchased_qty, r.purchase_unit_price, r.purchased_amount, r.link_iv_no, r.invoice_qty, r.invoice_unit_price, r.invoice_amount, r.dedup_key]),
            { mode: 'INSERT OR IGNORE' }
          );
        }
        if (skus.length) {
          await dbBulkWrite(
            'supplier_sku_baseline',
            ['supplier_code', 'supplier_name', 'supplier_group', 'sample_code', 'current_barcode', 'new_barcode', 'barcode_n', 'product_name', 'qty_m1', 'qty_m2', 'qty_m3', 'qty_m4', 'qty_m5', 'qty_m6', 'qty_m7', 'qty_m8', 'qty_m9', 'qty_m10', 'qty_m11', 'qty_m12', 'qty_total', 'rev_excl_vat', 'inv_qty_3001', 'inv_qty_9005', 'inv_qty_total', 'inv_cost_3001', 'inv_cost_9005', 'inv_cost_total'],
            skus.map(r => [r.supplier_code, r.supplier_name, r.supplier_group, r.sample_code, r.current_barcode, r.new_barcode, r.barcode_n, r.product_name, r.qty_m1, r.qty_m2, r.qty_m3, r.qty_m4, r.qty_m5, r.qty_m6, r.qty_m7, r.qty_m8, r.qty_m9, r.qty_m10, r.qty_m11, r.qty_m12, r.qty_total, r.rev_excl_vat, r.inv_qty_3001, r.inv_qty_9005, r.inv_qty_total, r.inv_cost_3001, r.inv_cost_9005, r.inv_cost_total]),
            { mode: 'INSERT OR REPLACE' }
          );
        }
        console.log(`[DB] Seeded Supplier Evaluation 2025-2026 baseline (${ledger.length} PO ledger, ${receipts.length} Cloud receipts, ${skus.length} SKUs).`);
      }
      await dbRun(`INSERT OR REPLACE INTO schema_meta (key, value) VALUES ('supplier_eval_2025_2026_v1', datetime('now', '+7 hours'))`);
    } catch (err) {
      console.error('[DB] supplier_eval_2025_2026_v1 failed:', err.message);
    }
  }

  // P2: Dynamic POS terminal -> store_code config + backfill Store 1001
  await dbRun(
    `INSERT OR IGNORE INTO schema_meta (key, value) VALUES ('pos_terminal_store_map', ?)`,
    [JSON.stringify({ '20': '1001', '020': '1001' })]
  ).catch(() => {});
  await dbRun(
    `UPDATE pos_receipts SET store_code = '1001' WHERE pos_terminal IN ('20', '020') AND COALESCE(store_code, '') != '1001'`
  ).catch(() => {});

  // P6: Drop 3 redundant duplicate/prefix indexes to speed up CSV bulk writes
  await Promise.all([
    dbRun(`DROP INDEX IF EXISTS idx_warehouse_slips_ref_invoice`).catch(() => {}),
    dbRun(`DROP INDEX IF EXISTS idx_delivery_tracking_month`).catch(() => {}),
    dbRun(`DROP INDEX IF EXISTS idx_erp_store_month`).catch(() => {}),
  ]);

  // Backfill completed_at for historical Done orders (OTIF baseline)
  await dbRun(
    `UPDATE orders SET completed_at = COALESCE(NULLIF(delivery_date,''), order_date) WHERE status = 'Done' AND COALESCE(completed_at,'') = ''`
  ).catch(() => {});

  await dbRun(
    `INSERT OR REPLACE INTO schema_meta (key, value) VALUES ('schema_version', ?)`,
    [SCHEMA_VERSION]
  ).catch(() => {});
  _initialized = true;
}
