/**
 * Single Source of Truth for Role-Based & Per-User Custom Access Control.
 * Pure ESM JavaScript — shared cleanly between Node.js backend (`app/server/*`)
 * and React + Vite frontend (`app/src/*`).
 */

export const ROLE_CODES = ['ADMIN', 'OPS', 'PRODUCT', 'SALES', 'KTV', 'VIEWER'];

export const LEGACY_ROLE_ALIASES = {
  EDITOR: 'OPS',
};

export const ROLE_META = {
  ADMIN: {
    code: 'ADMIN',
    labelVi: 'Admin (Toàn quyền)',
    labelEn: 'Admin (Full Access)',
    shortVi: 'Admin • Toàn quyền',
    shortEn: 'Admin • Full Access',
    descVi: 'Quản trị hệ thống, chốt khóa kỳ phụ cấp/phiếu kho, nạp ERP & phân quyền user.',
    descEn: 'System admin, locks/approvals, ERP uploads & user access management.',
  },
  OPS: {
    code: 'OPS',
    labelVi: 'Vận hành & Kho (Ops)',
    labelEn: 'Operations & Logistics',
    shortVi: 'Ops • Vận hành & Kho',
    shortEn: 'Ops • Logistics',
    descVi: 'Điều phối đơn hàng, Phiếu kho NK/XK, Báo cáo 3PL, tính Phụ cấp & tiếp nhận Bảo hành.',
    descEn: 'Orders & dispatch, Warehouse slips, 3PL tracking, Allowance & Warranty intake.',
  },
  EDITOR: {
    code: 'EDITOR',
    labelVi: 'Ops / Editor (Tương thích cũ)',
    labelEn: 'Ops / Editor (Legacy)',
    shortVi: 'Ops / Editor • Vận hành',
    shortEn: 'Ops / Editor • Edit',
    descVi: 'Vai trò cũ tự động ánh xạ sang quyền Vận hành & Kho (OPS).',
    descEn: 'Legacy role mapped automatically to Operations & Logistics (OPS).',
  },
  PRODUCT: {
    code: 'PRODUCT',
    labelVi: 'Product & Thu mua (MD)',
    labelEn: 'Product & Merchandise',
    shortVi: 'Product • Đặt hàng & Master',
    shortEn: 'Product • MD & Master',
    descVi: 'Quản lý Đặt hàng (PO), Hồ sơ NCC, Master SKU/HDLR & Kiểm định QC/BM-03.',
    descEn: 'Purchase Orders, Supplier directory, Master SKU/Guides & QC/BM-03 inspection.',
  },
  SALES: {
    code: 'SALES',
    labelVi: 'Cửa hàng / Sales 3001',
    labelEn: 'Store / Sales 3001',
    shortVi: 'Sales • Store 3001',
    shortEn: 'Sales • Store 3001',
    descVi: 'Lên đơn giao & lắp Store 3001, xem tồn 3001/Aging & tạo ticket Bảo hành BM-02.',
    descEn: 'Create/update Store 3001 orders, view Store stock/Aging & log BM-02 warranty tickets.',
  },
  KTV: {
    code: 'KTV',
    labelVi: 'KTV Hiện trường',
    labelEn: 'Field Technician',
    shortVi: 'KTV • Hiện trường',
    shortEn: 'Tech • Field',
    descVi: 'Lịch lắp hôm nay, ký BM-01/05, xuất/nhập Ngũ kim, xem HDLR & phụ cấp cá nhân.',
    descEn: 'Today field jobs, sign BM-01/05, Spare parts tx, Assembly guides & own allowance.',
  },
  VIEWER: {
    code: 'VIEWER',
    labelVi: 'Chỉ xem (Viewer)',
    labelEn: 'Read-Only (Viewer)',
    shortVi: 'Viewer • Chỉ xem',
    shortEn: 'Viewer • Read Only',
    descVi: 'Chỉ xem báo cáo và dữ liệu các phân hệ, không chỉnh sửa hoặc xuất dữ liệu nhạy cảm.',
    descEn: 'Read-only access across operational dashboards without mutations or sensitive admin logs.',
  },
};

export const ACTIONS = [
  { key: 'view', shortVi: 'V', shortEn: 'V', labelVi: 'Xem', labelEn: 'View' },
  { key: 'create', shortVi: 'C', shortEn: 'C', labelVi: 'Thêm', labelEn: 'Create' },
  { key: 'update', shortVi: 'U', shortEn: 'U', labelVi: 'Sửa', labelEn: 'Update' },
  { key: 'delete', shortVi: 'D', shortEn: 'D', labelVi: 'Xóa', labelEn: 'Delete' },
  { key: 'export', shortVi: 'X', shortEn: 'X', labelVi: 'Xuất/Nhập', labelEn: 'Export/Import' },
  { key: 'approve', shortVi: 'A', shortEn: 'A', labelVi: 'Duyệt/Khóa', labelEn: 'Approve/Lock' },
];

export const MODULES = [
  {
    key: 'dashboard',
    labelVi: 'Tổng quan (Dashboard)',
    labelEn: 'Overview Dashboard',
    actions: ['view', 'export'],
    noteVi: 'X = Tải báo cáo / đề xuất',
  },
  {
    key: 'sales',
    labelVi: 'Sales & Customer Insight',
    labelEn: 'Sales & Customer Insight',
    actions: ['view', 'create', 'update', 'delete', 'export'],
    noteVi: 'Hành trình 5W+1H, chân dung KH & follow-up sau giao lắp',
  },
  {
    key: 'orders',
    labelVi: 'Điều phối & Lắp đặt',
    labelEn: 'Dispatch & Orders',
    actions: ['view', 'create', 'update', 'delete', 'export'],
    noteVi: 'KTV mặc định chỉ thấy Lịch hôm nay & BM-01/05',
  },
  {
    key: 'warehouse',
    labelVi: 'Kho vận & ERP (9005 / 3001)',
    labelEn: 'Warehouse & ERP',
    actions: ['view', 'create', 'update', 'delete', 'export', 'approve'],
    noteVi: 'A = Chốt khóa Phiếu Bước 3 & Nạp ERP CSV',
  },
  {
    key: 'delivery3pl',
    labelVi: 'Báo cáo 3PL (POS)',
    labelEn: '3PL Report (POS)',
    actions: ['view', 'create', 'update', 'delete', 'export'],
  },
  {
    key: 'allowance',
    labelVi: 'Phụ cấp KTV',
    labelEn: 'Tech Allowance',
    actions: ['view', 'update', 'export', 'approve'],
    noteVi: 'U = Sửa biểu phí, A = Chốt/Mở khóa kỳ',
  },
  {
    key: 'merchandise',
    labelVi: 'Đặt hàng (PO) & NCC',
    labelEn: 'Merchandise & PO',
    actions: ['view', 'create', 'update', 'delete', 'export'],
  },
  {
    key: 'master',
    labelVi: 'Master Data & HDLR',
    labelEn: 'Master & Guides',
    actions: ['view', 'create', 'update', 'delete', 'export'],
    noteVi: 'KTV mặc định chỉ xem Thư viện HDLR',
  },
  {
    key: 'warranty',
    labelVi: 'Bảo hành & QC (BM-02/03/04)',
    labelEn: 'Warranty & QC',
    actions: ['view', 'create', 'update', 'delete'],
  },
  {
    key: 'system',
    labelVi: 'Hệ thống & Quản trị',
    labelEn: 'System & Governance',
    actions: ['view', 'update', 'export'],
    actionLabelsVi: {
      view: 'Nhật ký kiểm toán',
      update: 'Phân quyền User',
      export: 'Sao lưu & Health',
    },
    actionLabelsEn: {
      view: 'Audit Logs',
      update: 'Manage Users',
      export: 'Backup & Health',
    },
  },
];

const MODULE_MAP = new Map(MODULES.map(m => [m.key, m]));

function emptyMatrix(defaultVal = false) {
  const m = {};
  for (const mod of MODULES) {
    m[mod.key] = {};
    for (const act of mod.actions) {
      m[mod.key][act] = defaultVal;
    }
  }
  return m;
}

function buildRoleMatrix(spec) {
  const m = emptyMatrix(false);
  for (const mod of MODULES) {
    const s = spec[mod.key] || {};
    for (const act of mod.actions) {
      m[mod.key][act] = Boolean(s[act]);
    }
  }
  return m;
}

export const ROLE_DEFAULT_PERMISSIONS = {
  ADMIN: emptyMatrix(true),
  OPS: buildRoleMatrix({
    dashboard: { view: true, export: true },
    sales: { view: true, create: true, update: true, delete: false, export: true },
    orders: { view: true, create: true, update: true, delete: true, export: true },
    warehouse: { view: true, create: true, update: true, delete: false, export: true, approve: false },
    delivery3pl: { view: true, create: true, update: true, delete: false, export: true },
    allowance: { view: true, update: true, export: true, approve: false },
    merchandise: { view: true, create: false, update: false, delete: false, export: false },
    master: { view: true, create: false, update: true, delete: false, export: false },
    warranty: { view: true, create: true, update: true, delete: false },
    system: { view: true, update: false, export: false },
  }),
  PRODUCT: buildRoleMatrix({
    dashboard: { view: true, export: false },
    sales: { view: true, create: false, update: false, delete: false, export: true },
    orders: {},
    warehouse: { view: true, create: false, update: false, delete: false, export: false, approve: false },
    delivery3pl: {},
    allowance: {},
    merchandise: { view: true, create: true, update: true, delete: false, export: true },
    master: { view: true, create: true, update: true, delete: true, export: true },
    warranty: { view: true, create: true, update: true, delete: false },
    system: { view: true, update: false, export: false },
  }),
  SALES: buildRoleMatrix({
    dashboard: { view: true, export: false },
    sales: { view: true, create: true, update: true, delete: false, export: true },
    orders: { view: true, create: true, update: true, delete: false, export: false },
    warehouse: { view: true, create: false, update: false, delete: false, export: false, approve: false },
    delivery3pl: {},
    allowance: {},
    merchandise: {},
    master: { view: true, create: false, update: false, delete: false, export: false },
    warranty: { view: true, create: true, update: true, delete: false },
    system: {},
  }),
  KTV: buildRoleMatrix({
    dashboard: {},
    sales: { view: true, create: true, update: true, delete: false, export: false },
    orders: { view: true, create: false, update: true, delete: false, export: false },
    warehouse: { view: true, create: false, update: true, delete: false, export: false, approve: false },
    delivery3pl: {},
    allowance: { view: true, update: false, export: false, approve: false },
    merchandise: {},
    master: { view: true, create: false, update: false, delete: false, export: false },
    warranty: { view: true, create: false, update: true, delete: false },
    system: {},
  }),
  VIEWER: buildRoleMatrix({
    dashboard: { view: true },
    sales: { view: true },
    orders: { view: true },
    warehouse: { view: true },
    delivery3pl: { view: true },
    allowance: { view: true },
    merchandise: { view: true },
    master: { view: true },
    warranty: { view: true },
    system: {},
  }),
};

export function normalizeRole(role) {
  const upper = String(role || 'VIEWER').trim().toUpperCase();
  const mapped = LEGACY_ROLE_ALIASES[upper] || upper;
  return ROLE_DEFAULT_PERMISSIONS[mapped] ? mapped : 'VIEWER';
}

export function isValidRoleInput(role) {
  const upper = String(role || '').trim().toUpperCase();
  return ROLE_CODES.includes(upper) || Boolean(LEGACY_ROLE_ALIASES[upper]);
}

export function normalizeRawRoleInput(role) {
  const upper = String(role || 'VIEWER').trim().toUpperCase();
  if (ROLE_CODES.includes(upper) || LEGACY_ROLE_ALIASES[upper]) return upper;
  return 'VIEWER';
}

export function parsePermissionsOverride(raw) {
  if (!raw) return {};
  let obj = raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return {};
    try {
      obj = JSON.parse(trimmed);
    } catch {
      return {};
    }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return {};
  const clean = {};
  for (const [modKey, acts] of Object.entries(obj)) {
    const modDef = MODULE_MAP.get(modKey);
    if (!modDef || !acts || typeof acts !== 'object' || Array.isArray(acts)) continue;
    const validActs = {};
    for (const actKey of modDef.actions) {
      if (typeof acts[actKey] === 'boolean') {
        validActs[actKey] = acts[actKey];
      }
    }
    if (Object.keys(validActs).length > 0) {
      clean[modKey] = validActs;
    }
  }
  return clean;
}

export function computeOverrideDelta(role, effectivePerms) {
  const base = ROLE_DEFAULT_PERMISSIONS[normalizeRole(role)];
  const parsed = parsePermissionsOverride(effectivePerms);
  const delta = {};
  for (const modDef of MODULES) {
    const modKey = modDef.key;
    const modParsed = parsed[modKey];
    if (!modParsed) continue;
    const modDelta = {};
    for (const actKey of modDef.actions) {
      if (typeof modParsed[actKey] !== 'boolean') continue;
      if (modParsed[actKey] !== Boolean(base[modKey]?.[actKey])) {
        modDelta[actKey] = modParsed[actKey];
      }
    }
    if (Object.keys(modDelta).length > 0) {
      delta[modKey] = modDelta;
    }
  }
  return delta;
}

export function resolveUserPermissions(user) {
  const normRole = normalizeRole(user?.role);
  const base = ROLE_DEFAULT_PERMISSIONS[normRole];
  const resolved = emptyMatrix(false);
  for (const modDef of MODULES) {
    for (const actKey of modDef.actions) {
      resolved[modDef.key][actKey] = Boolean(base[modDef.key]?.[actKey]);
    }
  }
  const overrides = parsePermissionsOverride(user?.permissions_override ?? user?.permissions_json);
  for (const [modKey, acts] of Object.entries(overrides)) {
    if (!resolved[modKey]) continue;
    for (const [actKey, val] of Object.entries(acts)) {
      if (typeof val === 'boolean' && actKey in resolved[modKey]) {
        resolved[modKey][actKey] = val;
      }
    }
  }
  // Safeguard: ADMIN cannot lose core user-admin & backup access
  if (normRole === 'ADMIN') {
    resolved.system.update = true;
    resolved.system.export = true;
  }
  return resolved;
}

export function hasPermission(user, module, action = 'view') {
  if (!user) return false;
  if (user.permissions && typeof user.permissions === 'object') {
    const modPerms = user.permissions[module];
    if (modPerms && typeof modPerms[action] === 'boolean') {
      return modPerms[action];
    }
  }
  const resolved = resolveUserPermissions(user);
  return Boolean(resolved[module]?.[action]);
}

export function getVisibleModules(user) {
  if (!user) return [];
  return MODULES
    .filter(m => m.key !== 'system' && hasPermission(user, m.key, 'view'))
    .map(m => m.key);
}

export function getDefaultTabForUser(user) {
  if (!user) return 'dashboard';
  if (normalizeRole(user.role) === 'KTV' && hasPermission(user, 'orders', 'view') && !hasPermission(user, 'dashboard', 'view')) {
    return 'orders';
  }
  if (hasPermission(user, 'dashboard', 'view')) return 'dashboard';
  const visible = getVisibleModules(user);
  return visible[0] || 'orders';
}

export function countPermissionOverrides(role, overrideRaw) {
  const base = ROLE_DEFAULT_PERMISSIONS[normalizeRole(role)];
  const override = parsePermissionsOverride(overrideRaw);
  let added = 0;
  let removed = 0;
  for (const [modKey, acts] of Object.entries(override)) {
    for (const [actKey, val] of Object.entries(acts)) {
      const defVal = Boolean(base[modKey]?.[actKey]);
      if (val && !defVal) added++;
      else if (!val && defVal) removed++;
    }
  }
  return { added, removed, total: added + removed };
}
