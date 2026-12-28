/**
 * Single Source of Truth for Role-Based & Per-User Granular Sub-Module Access Control.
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
    descVi: 'Sales & Insight, Báo giá Ship, lên đơn giao/lắp Store 3001, xem tồn 3001/Aging & tạo BM-02.',
    descEn: 'Sales & Insight, Shipping Quote, Store 3001 orders, Store stock/Aging & BM-02 warranty.',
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

export const PERMISSION_GROUPS = [
  { id: 'dashboard', labelVi: 'Dashboard Tổng quan', labelEn: 'Executive Dashboard' },
  { id: 'sales', labelVi: 'Sales & Insight', labelEn: 'Sales & Insight' },
  { id: 'product', labelVi: 'Product (Đặt hàng PO · Master & HDLR)', labelEn: 'Product (Merchandise PO · Master & Guides)' },
  { id: 'membership', labelVi: 'Membership (Khách hàng · Hạng 2027 · Voucher)', labelEn: 'Membership (CRM · 2027 Tiers · Vouchers)' },
  { id: 'marketing', labelVi: 'Branding & Marketing (RACI #2, #3, #4)', labelEn: 'Branding & Marketing (RACI #2, #3, #4)' },
  { id: 'ops', labelVi: 'Operations (3PL · Điều phối · Kho · Phụ cấp · OPEX)', labelEn: 'Operations (3PL · Dispatch · WH · Allowance · OPEX)' },
  { id: 'quality', labelVi: 'QC & Hậu mãi (BM-02/03/04)', labelEn: 'QC & After-Sales (BM-02/03/04)' },
  { id: 'system', labelVi: 'Hệ thống & Quản trị', labelEn: 'System & Governance' },
];

/**
 * Granular sub-module permissions.
 * Each item optionally specifies `parent` (one of the legacy coarse module keys:
 * sales, orders, warehouse, allowance, merchandise, master, warranty) so parent
 * API guards automatically roll up from granted child sub-modules!
 */
export const MODULES = [
  // Dashboard
  {
    key: 'dashboard',
    group: 'dashboard',
    labelVi: 'Dashboard Tổng quan (6 trụ cột)',
    labelEn: 'Executive Dashboard (6 Pillars)',
    actions: ['view', 'export'],
  },

  // Sales
  {
    key: 'sales.overview',
    group: 'sales',
    parent: 'sales',
    labelVi: 'Tổng quan Khách hàng & Thanh toán',
    labelEn: 'Customer & Payment Overview',
    actions: ['view', 'export'],
    noteVi: 'X = Nạp transaction CSV & Xuất Excel',
  },
  {
    key: 'sales.performance',
    group: 'sales',
    parent: 'sales',
    labelVi: 'Phân tích Bán hàng, Giá & Lợi nhuận',
    labelEn: 'Sales, Price & Margin Analytics',
    actions: ['view', 'export'],
  },
  {
    key: 'sales.staff',
    group: 'sales',
    parent: 'sales',
    labelVi: 'Hiệu suất Thu ngân / Nhân viên (KPI & Discount)',
    labelEn: 'Staff / Cashier Performance (KPI & Discounts)',
    actions: ['view', 'update', 'export'],
  },
  {
    key: 'sales.insight',
    group: 'sales',
    parent: 'sales',
    labelVi: 'Customer Insight 5W+1H',
    labelEn: 'Customer Insight 5W+1H',
    actions: ['view', 'create', 'update', 'delete', 'export'],
  },
  {
    key: 'sales.bonus',
    group: 'sales',
    parent: 'sales',
    labelVi: 'Phụ cấp & Thưởng Nhân viên (BEN-SAL-Bonus)',
    labelEn: 'Staff Bonus & Allowance (BEN-SAL-Bonus)',
    actions: ['view', 'create', 'update', 'delete', 'export', 'approve'],
    noteVi: 'A = Duyệt & Khóa kỳ thưởng gửi Kế toán (ACC)',
  },

  // Operations
  {
    key: 'delivery3pl',
    group: 'ops',
    labelVi: 'Báo cáo 3PL (POS)',
    labelEn: '3PL Report (POS)',
    actions: ['view', 'create', 'update', 'delete', 'export'],
  },
  {
    key: 'orders.ktv_today',
    group: 'ops',
    parent: 'orders',
    labelVi: 'Điều phối: KTV Hiện trường (4G)',
    labelEn: 'Dispatch: Field Tech (4G)',
    actions: ['view', 'update'],
  },
  {
    key: 'orders.schedule',
    group: 'ops',
    parent: 'orders',
    labelVi: 'Điều phối: Lịch Điều phối',
    labelEn: 'Dispatch: Schedule',
    actions: ['view', 'update'],
  },
  {
    key: 'orders.orders',
    group: 'ops',
    parent: 'orders',
    labelVi: 'Điều phối: Danh sách Đơn hàng',
    labelEn: 'Dispatch: Delivery Orders',
    actions: ['view', 'create', 'update', 'delete', 'export'],
  },
  {
    key: 'orders.handovers',
    group: 'ops',
    parent: 'orders',
    labelVi: 'Điều phối: Biên bản BM-01 / 05',
    labelEn: 'Dispatch: Handovers BM-01/05',
    actions: ['view', 'create', 'update', 'delete'],
  },
  {
    key: 'quote',
    group: 'ops',
    parent: 'orders',
    labelVi: 'Báo giá Ship & Lắp đặt',
    labelEn: 'Shipping & Install Quote',
    actions: ['view', 'update'],
    noteVi: 'U = Chỉnh sửa bảng cước 3PL',
  },
  {
    key: 'warehouse.wh9005',
    group: 'ops',
    parent: 'warehouse',
    labelVi: 'Kho vận: Kho 9005 (DC) & Nạp ERP',
    labelEn: 'Warehouse: WH 9005 (DC) & ERP',
    actions: ['view', 'create', 'update', 'delete', 'export', 'approve'],
    noteVi: 'A = Chốt khóa Phiếu Bước 3 & Nạp ERP CSV',
  },
  {
    key: 'warehouse.store3001',
    group: 'ops',
    parent: 'warehouse',
    labelVi: 'Kho vận: Store 3001 & Nạp ERP',
    labelEn: 'Warehouse: Store 3001 & ERP',
    actions: ['view', 'create', 'update', 'export', 'approve'],
  },
  {
    key: 'warehouse.store1001',
    group: 'ops',
    parent: 'warehouse',
    labelVi: 'Kho vận: Store 1001 (Aeon Mall Bình Tân)',
    labelEn: 'Warehouse: Store 1001 (Aeon Binh Tan)',
    actions: ['view', 'create', 'update', 'delete', 'export'],
    noteVi: 'Pop-up dùng chung ERP 3001 · Doanh thu tách theo POS 20',
  },
  {
    key: 'warehouse.aging',
    group: 'ops',
    parent: 'warehouse',
    labelVi: 'Kho vận: Aging Stock (3001 & 9005)',
    labelEn: 'Warehouse: Aging Stock (3001 & 9005)',
    actions: ['view', 'export'],
  },
  {
    key: 'warehouse.spare_parts',
    group: 'ops',
    parent: 'warehouse',
    labelVi: 'Kho vận: Kho Ngũ Kim (KTV)',
    labelEn: 'Warehouse: Spare Parts (Tech)',
    actions: ['view', 'create', 'update'],
  },
  {
    key: 'allowance.calc',
    group: 'ops',
    parent: 'allowance',
    labelVi: 'Phụ cấp KTV: Bảng tính Phụ cấp',
    labelEn: 'Allowance: Monthly Payout',
    actions: ['view', 'export', 'approve'],
    noteVi: 'A = Chốt / Mở khóa kỳ kế toán',
  },
  {
    key: 'allowance.rates',
    group: 'ops',
    parent: 'allowance',
    labelVi: 'Phụ cấp KTV: Định mức P_Handling & P_Install',
    labelEn: 'Allowance: P_Handling & P_Install Rates',
    actions: ['view', 'update'],
  },

  // Product
  {
    key: 'merchandise.portfolio',
    group: 'product',
    parent: 'merchandise',
    labelVi: 'Product: Ma trận Danh mục & Xu hướng SP (Bubble)',
    labelEn: 'Product: Portfolio & Trend Bubble Matrix',
    actions: ['view', 'export'],
    noteVi: 'Góc nhìn BA · PM · Finance (DT, LN, Vốn tồn, Moving, GMROI)',
  },
  {
    key: 'merchandise.orders',
    group: 'product',
    parent: 'merchandise',
    labelVi: 'Đặt hàng: Đơn Đặt Hàng (PO)',
    labelEn: 'Merchandise: Purchase Orders (PO)',
    actions: ['view', 'create', 'update', 'delete', 'export'],
  },
  {
    key: 'merchandise.suppliers',
    group: 'product',
    parent: 'merchandise',
    labelVi: 'Đặt hàng: Hồ sơ Nhà Cung Cấp (NCC)',
    labelEn: 'Merchandise: Supplier Directory',
    actions: ['view', 'create', 'update', 'delete', 'export'],
  },
  {
    key: 'merchandise.evaluation',
    group: 'product',
    parent: 'merchandise',
    labelVi: 'Đặt hàng: Đánh giá Nhà Cung Cấp (Scorecard)',
    labelEn: 'Merchandise: Supplier Evaluation & Scorecard',
    actions: ['view', 'create', 'update', 'export'],
    noteVi: 'Scorecard 70/30, Heatmap SKU T1–T12 & Đối soát PO/Cloud 2025–2026',
  },
  {
    key: 'merchandise.planning',
    group: 'product',
    parent: 'merchandise',
    labelVi: 'Đặt hàng: Tồn An Toàn & Đề Xuất',
    labelEn: 'Merchandise: Safety Stock & Planning',
    actions: ['view', 'export'],
  },
  {
    key: 'merchandise.ap',
    group: 'product',
    parent: 'merchandise',
    labelVi: 'Product: Công nợ NCC (AP) & Hợp đồng/NDA',
    labelEn: 'Product: Supplier AP & Contracts/NDA',
    actions: ['view', 'create', 'update', 'delete', 'export'],
  },
  {
    key: 'merchandise.clearance',
    group: 'product',
    parent: 'merchandise',
    labelVi: 'Product: Đề xuất Clearance / Xả hàng (RACI #5)',
    labelEn: 'Product: Clearance / Markdown (RACI #5)',
    actions: ['view', 'create', 'update', 'delete', 'approve'],
    noteVi: 'A = Brand Manager duyệt mức giảm giá xả tồn',
  },
  {
    key: 'merchandise.npd',
    group: 'product',
    parent: 'merchandise',
    labelVi: 'Product: NPD & Duyệt Mẫu (RACI #1)',
    labelEn: 'Product: NPD & Sample Approval (RACI #1)',
    actions: ['view', 'create', 'update', 'delete', 'approve'],
    noteVi: 'A = Duyệt chuyển Mass PO / Tạo Master SKU',
  },
  {
    key: 'master.products',
    group: 'product',
    parent: 'master',
    labelVi: 'Master: Master Data SKU',
    labelEn: 'Master: SKU Master Data',
    actions: ['view', 'create', 'update', 'delete', 'export'],
  },
  {
    key: 'master.dict',
    group: 'product',
    parent: 'master',
    labelVi: 'Master: Từ điển Tên SP',
    labelEn: 'Master: Naming Dictionary',
    actions: ['view', 'update'],
  },
  {
    key: 'master.guides',
    group: 'product',
    parent: 'master',
    labelVi: 'Master: Thư viện HDLR / HDBQ',
    labelEn: 'Master: Assembly & Care Guides',
    actions: ['view', 'create', 'update'],
  },

  // QC & After-Sales
  {
    key: 'warranty.warranty',
    group: 'quality',
    parent: 'warranty',
    labelVi: 'Bảo hành BM-02',
    labelEn: 'Warranty BM-02',
    actions: ['view', 'create', 'update', 'delete'],
  },
  {
    key: 'warranty.bm03',
    group: 'quality',
    parent: 'warranty',
    labelVi: 'Kiểm định BM-03',
    labelEn: 'Inspection BM-03',
    actions: ['view', 'create', 'update', 'delete'],
  },
  {
    key: 'warranty.bm04',
    group: 'quality',
    parent: 'warranty',
    labelVi: 'Sự cố 3PL BM-04',
    labelEn: '3PL Claims BM-04',
    actions: ['view', 'create', 'update', 'delete'],
  },
  {
    key: 'warranty.qc',
    group: 'quality',
    parent: 'warranty',
    labelVi: 'QC Trả xưởng NCC',
    labelEn: 'Factory QC Returns',
    actions: ['view', 'create', 'update', 'delete'],
  },
  {
    key: 'warranty.qc_lot',
    group: 'quality',
    parent: 'warranty',
    labelVi: 'QC Kiểm hàng Lô (AQL & CAPA)',
    labelEn: 'QC Lot Inspection (AQL & CAPA)',
    actions: ['view', 'create', 'update', 'delete'],
  },
  {
    key: 'warranty.support',
    group: 'quality',
    parent: 'warranty',
    labelVi: 'Giờ Support chéo',
    labelEn: 'Cross-Team Support',
    actions: ['view', 'create', 'update'],
  },

  // Branding & Marketing (Roadmap Tuần 2 — RACI #2, #3, #4)
  {
    key: 'marketing.campaigns',
    group: 'marketing',
    parent: 'marketing',
    labelVi: 'Marketing: Chiến dịch & Ngân sách (RACI #3)',
    labelEn: 'Marketing: Campaigns & Budget (RACI #3)',
    actions: ['view', 'create', 'update', 'delete', 'export', 'approve'],
  },
  {
    key: 'marketing.briefs',
    group: 'marketing',
    parent: 'marketing',
    labelVi: 'Marketing: Brief Thiết kế & Brand Assets',
    labelEn: 'Marketing: Creative Briefs & Brand Assets',
    actions: ['view', 'create', 'update', 'delete', 'approve'],
  },
  {
    key: 'marketing.consignment',
    group: 'marketing',
    parent: 'marketing',
    labelVi: 'Marketing: Đối tác Ký gửi & Co-Branding (RACI #2)',
    labelEn: 'Marketing: Consignment & Co-Branding (RACI #2)',
    actions: ['view', 'create', 'update', 'delete', 'export'],
  },
  {
    key: 'marketing.ecom',
    group: 'marketing',
    parent: 'marketing',
    labelVi: 'Marketing: Đơn E-Commerce & Website (RACI #4)',
    labelEn: 'Marketing: E-Commerce & Website Orders (RACI #4)',
    actions: ['view', 'create', 'update', 'delete', 'export'],
  },

  // Brand Admin & OPEX (RACI #6 — thuộc Operations)
  {
    key: 'opex',
    group: 'ops',
    labelVi: 'Operations: Đề nghị Thanh toán & Dự chi OPEX (RACI #6)',
    labelEn: 'Operations: Payment Requests & OPEX Budget (RACI #6)',
    actions: ['view', 'create', 'update', 'delete', 'export', 'approve'],
    noteVi: 'A = Brand Manager duyệt (A), BOD ký (FA) & ACC xác nhận chi',
  },

  // Membership (CRM, 2027 Loyalty Tiers & E-Vouchers)
  {
    key: 'membership.dashboard',
    group: 'membership',
    parent: 'membership',
    labelVi: 'Dashboard Khách hàng Thành viên',
    labelEn: 'Executive Customer Dashboard',
    actions: ['view', 'export'],
  },
  {
    key: 'membership.customers',
    group: 'membership',
    parent: 'membership',
    labelVi: 'Danh bạ & Chi tiết Khách hàng (CRM)',
    labelEn: 'Customer Directory & Detail (CRM)',
    actions: ['view', 'create', 'update', 'delete', 'export'],
  },
  {
    key: 'membership.vouchers',
    group: 'membership',
    parent: 'membership',
    labelVi: 'Quản lý Voucher & Cấp phát Ưu đãi',
    labelEn: 'Voucher Management & Issuance',
    actions: ['view', 'create', 'update', 'delete', 'approve'],
  },
  {
    key: 'membership.policy',
    group: 'membership',
    parent: 'membership',
    labelVi: 'Điều kiện Hạng & Thể lệ 2027',
    labelEn: 'Tier Schema & 2027 Program Terms',
    actions: ['view'],
  },

  // System
  {
    key: 'system',
    group: 'system',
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

// Parent modules that automatically roll up from their granular child sub-modules
export const PARENT_MODULE_KEYS = ['sales', 'orders', 'warehouse', 'allowance', 'merchandise', 'master', 'warranty', 'membership', 'marketing'];
const CHILDREN_BY_PARENT = new Map();
for (const p of PARENT_MODULE_KEYS) {
  CHILDREN_BY_PARENT.set(p, MODULES.filter(m => m.parent === p));
}

const MODULE_MAP = new Map(MODULES.map(m => [m.key, m]));
const ALL_ACTION_KEYS = ACTIONS.map(a => a.key);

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
    // Allow shorthand by parent key if sub-module key is not explicitly overridden
    const s = spec[mod.key] !== undefined ? spec[mod.key] : (mod.parent ? spec[mod.parent] : {}) || {};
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
    quote: { view: true, update: true },
    warehouse: { view: true, create: true, update: true, delete: false, export: true, approve: false },
    delivery3pl: { view: true, create: true, update: true, delete: false, export: true },
    allowance: { view: true, update: true, export: true, approve: false },
    merchandise: { view: true, create: false, update: false, delete: false, export: false },
    'merchandise.evaluation': { view: true, update: true },
    master: { view: true, create: false, update: true, delete: false, export: false },
    warranty: { view: true, create: true, update: true, delete: false },
    membership: { view: true, create: true, update: true, delete: false, export: true, approve: false },
    marketing: { view: true, create: true, update: true, delete: false, export: true, approve: false },
    opex: { view: true, create: true, update: true, delete: false, export: true, approve: false },
    system: { view: true, update: false, export: false },
  }),
  PRODUCT: buildRoleMatrix({
    dashboard: { view: true, export: false },
    sales: { view: true, create: false, update: false, delete: false, export: true },
    orders: {},
    quote: {},
    warehouse: { view: true, create: false, update: false, delete: false, export: false, approve: false },
    delivery3pl: {},
    allowance: {},
    merchandise: { view: true, create: true, update: true, delete: false, export: true },
    master: { view: true, create: true, update: true, delete: true, export: true },
    warranty: { view: true, create: true, update: true, delete: false },
    membership: { view: true, create: true, update: true, delete: false, export: true, approve: false },
    marketing: { view: true, create: true, update: true, delete: false, export: true, approve: false },
    opex: { view: true, create: true, update: true, delete: false, export: true, approve: false },
    system: { view: true, update: false, export: false },
  }),
  SALES: buildRoleMatrix({
    dashboard: { view: true, export: false },
    sales: { view: true, create: true, update: true, delete: false, export: true },
    'orders.ktv_today': {},
    'orders.schedule': { view: true },
    'orders.orders': { view: true, create: true, update: true, delete: false, export: false },
    'orders.handovers': { view: true },
    quote: { view: true, update: false },
    'warehouse.wh9005': {},
    'warehouse.store3001': { view: true },
    'warehouse.store1001': { view: true },
    'warehouse.aging': { view: true },
    'warehouse.spare_parts': {},
    delivery3pl: {},
    allowance: {},
    merchandise: {},
    'merchandise.evaluation': { view: true, update: true },
    master: { view: true, create: false, update: false, delete: false, export: false },
    'warranty.warranty': { view: true, create: true, update: true, delete: false },
    'warranty.bm03': { view: true },
    'warranty.bm04': { view: true },
    'warranty.qc': {},
    'warranty.qc_lot': {},
    'warranty.support': {},
    membership: { view: true, create: true, update: true, delete: false, export: true, approve: false },
    marketing: { view: true, create: true, update: true, delete: false, export: true, approve: false },
    opex: { view: true, create: true, update: true, delete: false, export: true, approve: false },
    system: {},
  }),
  KTV: buildRoleMatrix({
    dashboard: {},
    'sales.overview': {},
    'sales.performance': {},
    'sales.staff': {},
    'sales.insight': { view: true, create: true, update: true },
    'sales.bonus': {},
    'orders.ktv_today': { view: true, update: true },
    'orders.schedule': {},
    'orders.orders': {},
    'orders.handovers': { view: true, update: true },
    quote: {},
    'warehouse.wh9005': {},
    'warehouse.store3001': {},
    'warehouse.store1001': {},
    'warehouse.aging': {},
    'warehouse.spare_parts': { view: true, create: true, update: true },
    delivery3pl: {},
    'allowance.calc': { view: true },
    'allowance.rates': {},
    merchandise: {},
    'master.products': {},
    'master.dict': {},
    'master.guides': { view: true },
    'warranty.warranty': { view: true, update: true },
    'warranty.bm03': { view: true, update: true },
    'warranty.bm04': { view: true, update: true },
    'warranty.qc': {},
    'warranty.qc_lot': {},
    'warranty.support': { view: true, create: true, update: true },
    membership: {},
    marketing: {},
    opex: {},
    system: {},
  }),
  VIEWER: buildRoleMatrix({
    dashboard: { view: true },
    sales: { view: true },
    orders: { view: true },
    quote: { view: true },
    warehouse: { view: true },
    delivery3pl: { view: true },
    allowance: { view: true },
    merchandise: { view: true },
    master: { view: true },
    warranty: { view: true },
    membership: { view: true },
    marketing: { view: true },
    opex: { view: true },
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

/**
 * Parse overrides cleanly — supports BOTH new granular keys (`sales.overview`, `quote`, ...)
 * AND legacy coarse keys (`sales`, `orders`, `warehouse`, ...) by fanning legacy keys out to their children!
 */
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

  // Pass 1: legacy coarse parent keys fan out to children (lowest precedence)
  for (const [modKey, acts] of Object.entries(obj)) {
    if (!acts || typeof acts !== 'object' || Array.isArray(acts)) continue;
    const children = CHILDREN_BY_PARENT.get(modKey);
    if (!children || MODULE_MAP.has(modKey)) continue;
    for (const child of children) {
      const validActs = {};
      for (const actKey of child.actions) {
        if (typeof acts[actKey] === 'boolean') validActs[actKey] = acts[actKey];
      }
      if (Object.keys(validActs).length > 0) {
        clean[child.key] = { ...(clean[child.key] || {}), ...validActs };
      }
    }
  }

  // Pass 2: explicit granular keys override any legacy fan-out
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
      clean[modKey] = { ...(clean[modKey] || {}), ...validActs };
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

  // Roll up parent module keys (`sales`, `orders`, `warehouse`, `allowance`, `merchandise`, `master`, `warranty`)
  // so existing backend API routes & parent checks remain 100% compatible!
  for (const parentKey of PARENT_MODULE_KEYS) {
    const children = CHILDREN_BY_PARENT.get(parentKey) || [];
    const rollup = {};
    for (const actKey of ALL_ACTION_KEYS) {
      rollup[actKey] = children.some(c => Boolean(resolved[c.key]?.[actKey]));
    }
    resolved[parentKey] = rollup;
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
  const topKeys = ['dashboard', 'sales', 'orders', 'quote', 'warehouse', 'delivery3pl', 'allowance', 'merchandise', 'master', 'warranty', 'membership', 'marketing', 'opex'];
  return topKeys.filter(k => hasPermission(user, k, 'view'));
}

export function getDefaultTabForUser(user) {
  if (!user) return 'home';
  return 'home';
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
