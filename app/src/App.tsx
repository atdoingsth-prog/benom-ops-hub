import React, { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import {
  BarChart3, BookOpen, Briefcase, Building2, Calculator, ChevronDown, ChevronRight, Database, History,
  Home, KeyRound, Layers, LayoutDashboard, LogOut, Package, PackagePlus, Settings, ShieldCheck, ShoppingBag,
  Tag, Truck, Users, Wallet, Warehouse
} from 'lucide-react';
import {
  apiGet,
  AuthUser,
  canDo,
  clearAuthToken,
  getAuthToken,
  NavIntent,
  normalizeRole,
  PrintDoc,
  ROLE_META,
} from './api';
import { useI18n } from './i18n';
import LoginScreen from './components/LoginScreen';
import AppLauncherHome, { LauncherBoxItem } from './components/AppLauncherHome';
import SubModuleLauncher, { SubModuleHeaderBar, SubModuleTile } from './components/SubModuleLauncher';

// On-demand lazy chunks: views & modals only download when opened
const DashboardView = lazy(() => import('./views/DashboardView'));
const MerchandiseView = lazy(() => import('./views/MerchandiseView'));
const OrdersDispatchView = lazy(() => import('./views/OrdersDispatchView'));
const DeliveryTrackingView = lazy(() => import('./views/DeliveryTrackingView'));
const AllowanceView = lazy(() => import('./views/AllowanceView'));
const WarehouseErpView = lazy(() => import('./views/WarehouseErpView'));
const WarrantyQcView = lazy(() => import('./views/WarrantyQcView'));
const MasterDataView = lazy(() => import('./views/MasterDataView'));
const SalesView = lazy(() => import('./views/SalesView'));
const PaymentOpexView = lazy(() => import('./views/PaymentOpexView'));
const ShippingQuotePanel = lazy(() => import('./components/ShippingQuotePanel'));

const PrintModal = lazy(() => import('./components/PrintModal'));
const ShareUsersModal = lazy(() => import('./components/ShareUsersModal'));
const ChangePasswordModal = lazy(() => import('./components/ChangePasswordModal'));
const AuditLogModal = lazy(() => import('./components/AuditLogModal'));
const BackupHealthModal = lazy(() => import('./components/BackupHealthModal'));

function ViewFallback() {
  const { t } = useI18n();
  return (
    <div className="p-10 text-center text-xs text-[#6e5543]">
      <div className="inline-block w-5 h-5 border-2 border-[#D6BCA5] border-t-[#3B281A] rounded-full animate-spin mb-2" />
      <div>{t('Đang tải phân hệ...', 'Loading module...')}</div>
    </div>
  );
}

const MODULE_META: Record<string, { labelVi: string; labelEn: string; dept: string; permKey: string }> = {
  dashboard: { labelVi: 'Dashboard Tổng quan', labelEn: 'Executive Dashboard', dept: 'home', permKey: 'dashboard' },
  sales: { labelVi: 'Sales & Insight', labelEn: 'Sales & Insight', dept: 'home', permKey: 'sales' },
  orders: { labelVi: 'Điều phối', labelEn: 'Dispatch', dept: 'dept_ops', permKey: 'orders' },
  quote: { labelVi: 'Báo giá Ship & Lắp đặt', labelEn: 'Shipping & Install Quote', dept: 'dept_ops', permKey: 'quote' },
  warehouse: { labelVi: 'Kho vận & ERP', labelEn: 'Warehouse & ERP', dept: 'dept_ops', permKey: 'warehouse' },
  delivery3pl: { labelVi: 'Báo cáo 3PL (POS)', labelEn: '3PL Report (POS)', dept: 'dept_ops', permKey: 'delivery3pl' },
  allowance: { labelVi: 'Phụ cấp KTV', labelEn: 'Tech Allowance', dept: 'dept_ops', permKey: 'allowance' },
  merchandise: { labelVi: 'Đặt hàng & NCC (PO)', labelEn: 'Merchandise & PO', dept: 'dept_product', permKey: 'merchandise' },
  master: { labelVi: 'Master & HDLR', labelEn: 'Master & Guides', dept: 'dept_product', permKey: 'master' },
  warranty: { labelVi: 'Bảo hành & QC', labelEn: 'Warranty & QC', dept: 'home', permKey: 'warranty' },
  opex: { labelVi: 'Brand Admin & OPEX', labelEn: 'Brand Admin & OPEX', dept: 'home', permKey: 'opex' },
};

const VALID_TABS = new Set(['home', 'dept_ops', 'dept_product', ...Object.keys(MODULE_META)]);

function parseHashLocation(): { tab: string; intent: NavIntent | null } {
  const raw = window.location.hash.replace(/^#/, '').trim();
  if (!raw) return { tab: 'home', intent: null };
  const qIdx = raw.indexOf('?');
  const baseTab = (qIdx >= 0 ? raw.slice(0, qIdx) : raw).trim();
  const resolvedTab = baseTab === 'delivery3pl' ? 'orders' : baseTab;
  if (!VALID_TABS.has(resolvedTab)) return { tab: 'home', intent: null };
  if (qIdx < 0) {
    return baseTab === 'delivery3pl'
      ? { tab: 'orders', intent: { subTab: 'orders', nonce: Date.now() } }
      : { tab: resolvedTab, intent: null };
  }
  const params = new URLSearchParams(raw.slice(qIdx + 1));
  const intent: NavIntent = { nonce: Date.now() };
  const sub = params.get('sub');
  if (sub) intent.subTab = sub;
  else if (baseTab === 'delivery3pl' || baseTab === 'orders') intent.subTab = 'orders';
  const invoice = params.get('invoice');
  if (invoice) intent.searchInvoice = invoice;
  const orderId = Number(params.get('orderId'));
  if (Number.isFinite(orderId) && orderId > 0) intent.openOrderId = orderId;
  return { tab: resolvedTab, intent };
}

function getInitialTab(): string {
  return parseHashLocation().tab;
}

function getInitialNavIntent(): NavIntent | null {
  return parseHashLocation().intent;
}

export default function App() {
  const { lang, setLang, t } = useI18n();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [dbMode, setDbMode] = useState('local-sqlite');
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [tab, setTabState] = useState<string>(getInitialTab);
  const [navIntent, setNavIntent] = useState<NavIntent | null>(getInitialNavIntent);
  const [printDoc, setPrintDoc] = useState<PrintDoc | null>(null);
  const [showShare, setShowShare] = useState(false);
  const [showChangePwd, setShowChangePwd] = useState(false);
  const [showAudit, setShowAudit] = useState(false);
  const [showBackup, setShowBackup] = useState(false);
  const [showSettingsMenu, setShowSettingsMenu] = useState(false);
  const [toast, setToast] = useState<{ msg: string; tone: 'ok' | 'err' } | null>(null);

  const showToast = (msg: string, tone: 'ok' | 'err' = 'ok') => {
    setToast({ msg, tone });
    setTimeout(() => setToast(null), 4000);
  };

  const navigateTo = (nextTab: string, intent?: NavIntent) => {
    if (nextTab === 'home' || nextTab === 'dept_ops' || nextTab === 'dept_product') {
      setTabState(nextTab);
      setNavIntent(null);
      if (window.location.hash !== `#${nextTab}`) window.history.replaceState(null, '', `#${nextTab}`);
      return;
    }
    let resolvedTab = nextTab;
    let resolvedIntent = intent;
    if (nextTab === 'warehouse' && (intent?.subTab === 'po' || intent?.openPoId || intent?.prefillNewPo)) {
      resolvedTab = 'merchandise';
      resolvedIntent = { ...intent, subTab: 'orders' };
    } else if ((nextTab === 'delivery3pl' || nextTab === 'orders') && intent?.subTab === 'quote') {
      resolvedTab = 'quote';
      resolvedIntent = undefined;
    } else if (nextTab === 'delivery3pl') {
      resolvedTab = 'orders';
      resolvedIntent = { ...intent, subTab: 'orders' };
    }
    if (!VALID_TABS.has(resolvedTab)) return;
    const permKey = MODULE_META[resolvedTab]?.permKey || resolvedTab;
    if (user && !canDo(user, permKey, 'view')) {
      showToast(t('Tài khoản của bạn chưa được cấp quyền truy cập phân hệ này.', 'Your account does not have access to this module.'), 'err');
      return;
    }
    setTabState(resolvedTab);
    if (window.location.hash !== `#${resolvedTab}`) {
      window.history.replaceState(null, '', `#${resolvedTab}`);
    }
    if (resolvedIntent) {
      setNavIntent({ ...resolvedIntent, nonce: Date.now() + Math.random() });
    } else {
      setNavIntent(null);
    }
  };

  useEffect(() => {
    if (window.location.hash !== `#${tab}`) {
      window.history.replaceState(null, '', `#${tab}`);
    }
    const onHashChange = () => {
      const h = window.location.hash.replace(/^#/, '').trim();
      if (VALID_TABS.has(h)) setTabState(h);
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const applyKtvFastEntry = (u: AuthUser, forceCheckHash = true) => {
    const h = window.location.hash.replace(/^#/, '').trim();
    const atRoot = !forceCheckHash || !h || h === 'home';
    if (atRoot && normalizeRole(u.role) === 'KTV' && !canDo(u, 'dashboard', 'view') && canDo(u, 'orders', 'view')) {
      setTabState('orders');
      if (window.location.hash !== '#orders') window.history.replaceState(null, '', '#orders');
      return true;
    }
    return false;
  };

  const refreshMe = async () => {
    const res = await apiGet<{ user: AuthUser; mode: string }>('/api/auth/me', { force: true });
    setUser(res.user);
    setDbMode(res.mode || 'local-sqlite');
    applyKtvFastEntry(res.user, true);
  };

  useEffect(() => {
    const onExpired = () => setUser(null);
    window.addEventListener('benom-auth-expired', onExpired);
    if (getAuthToken()) {
      refreshMe()
        .catch(() => { clearAuthToken(); setUser(null); })
        .finally(() => setCheckingAuth(false));
    } else {
      setCheckingAuth(false);
    }
    return () => window.removeEventListener('benom-auth-expired', onExpired);
  }, []);

  // Route guard
  useEffect(() => {
    if (!user || tab === 'home' || tab === 'dept_ops' || tab === 'dept_product') return;
    const permKey = MODULE_META[tab]?.permKey || tab;
    if (!canDo(user, permKey, 'view')) {
      setTabState('home');
      window.history.replaceState(null, '', '#home');
    }
  }, [user, tab]);

  // Operations Department Tiles (Unified Orders + 3PL Report #1, then Dispatch, Shipping Quote, Warehouse, Allowance)
  const opsTiles: SubModuleTile[] = useMemo(() => {
    if (!user) return [];
    const list: SubModuleTile[] = [];
    const canUnifiedOrders3pl = canDo(user, 'orders.orders', 'view') || canDo(user, 'delivery3pl', 'view');
    if (canUnifiedOrders3pl) {
      list.push({
        id: 'orders_3pl',
        labelVi: 'Đơn hàng & Báo cáo 3PL',
        labelEn: 'Orders & 3PL Report',
        descVi: 'Gộp chung Danh sách Đơn giao/lắp & Đối soát 3PL (POS) trên 1 màn hình, tự động tìm mã hóa đơn',
        descEn: 'Unified Delivery Orders & 3PL (POS) audit on one screen with instant invoice auto-search',
        icon: BarChart3,
        gradient: 'bg-gradient-to-br from-[#2D7A8C] to-[#194E5C]',
      });
    }
    const hasAnyOrdersSub =
      canDo(user, 'orders.ktv_today', 'view') ||
      canDo(user, 'orders.schedule', 'view') ||
      canDo(user, 'orders.orders', 'view') ||
      canDo(user, 'orders.handovers', 'view');
    if (hasAnyOrdersSub) {
      list.push({
        id: 'orders',
        labelVi: 'Điều phối',
        labelEn: 'Dispatch',
        descVi: 'KTV Hiện trường, Lịch Điều phối, Đơn giao/lắp & Biên bản BM-01/05',
        descEn: 'Field Tech, Dispatch Schedule, Orders & BM-01/05 Handovers',
        icon: Truck,
        gradient: 'bg-gradient-to-br from-[#C97B35] to-[#8F4F1B]',
      });
    }
    if (canDo(user, 'quote', 'view')) {
      list.push({
        id: 'quote',
        labelVi: 'Báo giá Ship & Lắp đặt',
        labelEn: 'Shipping & Install Quote',
        descVi: 'Tính nhanh cước Ahamove/Xanh SM & phí lắp đặt theo sản phẩm',
        descEn: 'Instant 3PL shipping quote & product install tariff calculator',
        icon: Calculator,
        gradient: 'bg-gradient-to-br from-[#7B4B94] to-[#4E2C61]',
      });
    }
    if (canDo(user, 'warehouse', 'view')) {
      list.push({
        id: 'warehouse',
        labelVi: 'Kho vận & ERP',
        labelEn: 'Warehouse & ERP',
        descVi: 'Kho 9005 (DC), Store 3001, Aging Stock & Kho Ngũ Kim',
        descEn: 'WH 9005 (DC), Store 3001, FIFO Aging & Spare Parts',
        icon: Warehouse,
        gradient: 'bg-gradient-to-br from-[#5B4636] to-[#3B281A]',
      });
    }
    if (canDo(user, 'allowance', 'view')) {
      list.push({
        id: 'allowance',
        labelVi: 'Phụ cấp KTV',
        labelEn: 'Tech Allowance',
        descVi: 'Bảng tính chốt công theo SOP & định mức P_Handling / P_Install',
        descEn: 'SOP monthly payroll & P_Handling / P_Install rate table',
        icon: Briefcase,
        gradient: 'bg-gradient-to-br from-[#8C5B32] to-[#5C381A]',
      });
    }
    return list;
  }, [user]);

  // Product Department Tiles (flattened: all Product/Merchandise workspaces alongside Master & HDLR)
  const productTiles: SubModuleTile[] = useMemo(() => {
    if (!user) return [];
    const list: SubModuleTile[] = [];
    if (canDo(user, 'merchandise.orders', 'view')) {
      list.push({
        id: 'merch:orders',
        labelVi: 'Đơn Đặt Hàng (PO)',
        labelEn: 'Purchase Orders (PO)',
        descVi: 'Tạo, duyệt PO, theo dõi đặt cọc/thanh toán & tạo phiếu NK 9005',
        descEn: 'Create & track supplier POs, deposits & DC 9005 inbound slips',
        icon: ShoppingBag,
        gradient: 'bg-gradient-to-br from-[#7B4B94] to-[#4E2C61]',
      });
    }
    if (canDo(user, 'merchandise.planning', 'view')) {
      list.push({
        id: 'merch:planning',
        labelVi: 'Tồn An Toàn & Đề Xuất',
        labelEn: 'Safety Stock & Planning',
        descVi: 'Hoạch định định mức tồn 3001 + 9005 & gợi ý đặt hàng theo mùa',
        descEn: 'Safety stock planning (3001 + 9005) & seasonal order suggestions',
        icon: PackagePlus,
        gradient: 'bg-gradient-to-br from-[#2F6B4A] to-[#1C422D]',
      });
    }
    if (canDo(user, 'merchandise.ap', 'view')) {
      list.push({
        id: 'merch:ap',
        labelVi: 'Công nợ NCC & Hợp đồng',
        labelEn: 'Supplier AP & Contracts',
        descVi: 'Lịch cọc/tất toán PO, chứng từ ACC, Hợp đồng khung & NDA NCC',
        descEn: 'PO payment schedule, AP aging, framework contracts & NDA alerts',
        icon: Wallet,
        gradient: 'bg-gradient-to-br from-[#224B85] to-[#163259]',
      });
    }
    if (canDo(user, 'merchandise.clearance', 'view')) {
      list.push({
        id: 'merch:clearance',
        labelVi: 'Clearance / Xả hàng (RACI #5)',
        labelEn: 'Clearance / Markdown',
        descVi: 'Đề xuất giảm giá tồn chậm/Aging >6M, tính Margin & Brand Manager duyệt',
        descEn: 'Slow-moving markdown proposals, margin impact & Brand Mgr approval',
        icon: Tag,
        gradient: 'bg-gradient-to-br from-[#C97B35] to-[#8F4F1B]',
      });
    }
    if (canDo(user, 'merchandise.npd', 'view')) {
      list.push({
        id: 'merch:npd',
        labelVi: 'NPD & Duyệt Mẫu (RACI #1)',
        labelEn: 'NPD & Sample Pipeline',
        descVi: '6 cổng phát triển SP mới: CMF, 2D/3D, Mẫu ≤3 vòng, Bao bì & tạo SKU/PO',
        descEn: '6-stage NPD workflow: CMF, 2D/3D, sampling, packaging & SKU/PO sync',
        icon: Layers,
        gradient: 'bg-gradient-to-br from-[#6B3E75] to-[#412149]',
      });
    }
    if (canDo(user, 'merchandise.suppliers', 'view')) {
      list.push({
        id: 'merch:suppliers',
        labelVi: 'Hồ sơ Nhà Cung Cấp',
        labelEn: 'Supplier Directory',
        descVi: 'Danh bạ 26+ NCC chuẩn hóa: pháp lý, MST, ngân hàng & điều khoản',
        descEn: 'Standardized supplier master: legal, tax code, banking & terms',
        icon: Building2,
        gradient: 'bg-gradient-to-br from-[#5B4636] to-[#3B281A]',
      });
    }
    if (canDo(user, 'master', 'view')) {
      list.push({
        id: 'master',
        labelVi: 'Master & HDLR',
        labelEn: 'Master & Guides',
        descVi: 'Master Data 648+ SKU, Từ điển tên SP & Thư viện HDLR/HDBQ',
        descEn: '648+ SKU Master Data, Naming Dictionary & Assembly Guides',
        icon: BookOpen,
        gradient: 'bg-gradient-to-br from-[#B55D3C] to-[#7D381F]',
      });
    }
    return list;
  }, [user]);

  // Top-level Launcher Boxes: #1 Standalone Dashboard + 4 Department Boxes
  const launcherBoxes: LauncherBoxItem[] = useMemo(() => {
    if (!user) return [];
    const boxes: LauncherBoxItem[] = [];
    if (canDo(user, 'dashboard', 'view')) {
      boxes.push({
        id: 'dashboard',
        isStandalone: true,
        labelVi: 'Dashboard',
        labelEn: 'Dashboard',
        subtitleVi: 'Sales • Ops • Kho • 3PL • Phụ cấp • SP',
        subtitleEn: 'Sales • Ops • WH • 3PL • Pay • Products',
        icon: LayoutDashboard,
        gradient: 'bg-gradient-to-br from-[#2F6B4A] to-[#1C422D]',
      });
    }
    if (canDo(user, 'sales', 'view')) {
      boxes.push({
        id: 'sales',
        labelVi: 'Sales',
        labelEn: 'Sales',
        subtitleVi: 'KH & Thanh toán • Giá & LN • 5W+1H',
        subtitleEn: 'Customers • Margin • 5W+1H',
        icon: Users,
        gradient: 'bg-gradient-to-br from-[#2C64B3] to-[#1A3B6E]',
      });
    }
    if (opsTiles.length > 0) {
      boxes.push({
        id: 'dept_ops',
        labelVi: 'Operations',
        labelEn: 'Operations',
        subtitleVi: 'Điều phối • Báo giá • Kho • 3PL • Phụ cấp',
        subtitleEn: 'Dispatch • Quote • WH • 3PL • Allowance',
        icon: Truck,
        gradient: 'bg-gradient-to-br from-[#C97B35] to-[#8F4F1B]',
      });
    }
    if (productTiles.length > 0) {
      boxes.push({
        id: 'dept_product',
        labelVi: 'Product',
        labelEn: 'Product',
        subtitleVi: 'PO • Tồn SS • Công nợ • Clearance • NPD • Master',
        subtitleEn: 'PO • Safety Stock • AP • Clearance • NPD • Master',
        icon: Package,
        gradient: 'bg-gradient-to-br from-[#7B4B94] to-[#4E2C61]',
      });
    }
    if (canDo(user, 'warranty', 'view')) {
      boxes.push({
        id: 'warranty',
        labelVi: 'QC & Hậu mãi',
        labelEn: 'QC & After-Sales',
        subtitleVi: 'BM-02 • BM-03 • BM-04 • QC Xưởng',
        subtitleEn: 'BM-02 • BM-03 • BM-04 • Factory QC',
        icon: ShieldCheck,
        gradient: 'bg-gradient-to-br from-[#B83B35] to-[#7D201B]',
      });
    }
    if (canDo(user, 'opex', 'view')) {
      boxes.push({
        id: 'opex',
        labelVi: 'Brand Admin & OPEX',
        labelEn: 'Brand Admin & OPEX',
        subtitleVi: 'Đề nghị TT • Dự chi OPEX • RACI #6',
        subtitleEn: 'Payment Requests • OPEX • RACI #6',
        icon: Wallet,
        gradient: 'bg-gradient-to-br from-[#224B85] to-[#142D52]',
      });
    }
    return boxes;
  }, [user, opsTiles.length, productTiles.length]);

  const quickSwitcherOptions = useMemo(() => {
    if (!user) return [];
    return Object.entries(MODULE_META)
      .filter(([, meta]) => canDo(user, meta.permKey, 'view'))
      .map(([id, meta]) => ({ id, label: lang === 'en' ? meta.labelEn : meta.labelVi }));
  }, [user, lang]);

  const handleLogout = () => {
    clearAuthToken();
    setUser(null);
    setTabState('home');
    window.history.replaceState(null, '', '#home');
  };

  if (checkingAuth) {
    return (
      <div className="min-h-screen bg-[#F8F4EC] flex items-center justify-center text-sm text-[#6e5543]">
        {t('Đang tải benom hub 2.0...', 'Loading benom hub 2.0...')}
      </div>
    );
  }

  if (!user) {
    return (
      <LoginScreen
        onSuccess={u => {
          setUser(u);
          if (!applyKtvFastEntry(u, false)) {
            setTabState('home');
            window.history.replaceState(null, '', '#home');
          }
        }}
      />
    );
  }

  const canManageUsers = canDo(user, 'system', 'update');
  const canViewBackup = canDo(user, 'system', 'export');
  const canViewAudit = canDo(user, 'system', 'view');
  const isSysAdmin = canManageUsers || canViewBackup;
  const roleMeta = ROLE_META[user.role] || ROLE_META[normalizeRole(user.role)];
  const roleShortBadge = (lang === 'en' ? roleMeta?.shortEn : roleMeta?.shortVi) || user.role;

  const activeDeptId = MODULE_META[tab]?.dept;
  const activeDeptLabel =
    activeDeptId === 'dept_ops' ? 'Operations'
    : activeDeptId === 'dept_product' ? 'Product'
    : null;

  return (
    <div className="min-h-screen flex flex-col bg-[#F8F4EC] text-[#2A1E15]">
      {/* Clean Slim Top Navigation Bar (No Left Sidebar) */}
      <header className="no-print sticky top-0 z-30 bg-[#3B281A] text-[#F8F4EC] border-b border-[#563C28] shadow-sm">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-3">
          {/* Left: Brand + Breadcrumb + Quick Switcher */}
          <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => navigateTo('home')}
              className="flex items-center gap-1.5 hover:opacity-90 transition-opacity cursor-pointer shrink-0"
              title={t('Về màn hình chính benom hub 2.0', 'Back to benom hub 2.0 Home')}
            >
              <span className="text-lg sm:text-xl font-extrabold tracking-tight text-[#F8F4EC]">benom hub</span>
              <span className="px-1.5 py-0.5 rounded-md bg-[#D6BCA5] text-[#3B281A] text-[10px] font-black leading-none">2.0</span>
            </button>

            {tab !== 'home' && (
              <div className="flex items-center gap-1.5 min-w-0">
                <ChevronRight className="w-4 h-4 text-[#BFA58C] shrink-0" />
                <button
                  type="button"
                  onClick={() => navigateTo('home')}
                  className="hidden sm:inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#563C28]/70 hover:bg-[#563C28] text-[11px] font-semibold text-[#F8F4EC] cursor-pointer shrink-0"
                >
                  <Home className="w-3.5 h-3.5" />
                  {t('Trang chủ', 'Home')}
                </button>
                {activeDeptLabel && activeDeptId && (
                  <>
                    <ChevronRight className="hidden sm:block w-3.5 h-3.5 text-[#BFA58C] shrink-0" />
                    <button
                      type="button"
                      onClick={() => navigateTo(activeDeptId)}
                      className="hidden sm:inline-flex items-center px-2 py-1 rounded-lg bg-[#563C28]/70 hover:bg-[#563C28] text-[11px] font-semibold text-[#F8F4EC] cursor-pointer shrink-0"
                    >
                      {activeDeptLabel}
                    </button>
                  </>
                )}
                <select
                  aria-label={t('Chuyển nhanh phân hệ', 'Switch module')}
                  value={MODULE_META[tab] ? tab : 'home'}
                  onChange={(e) => navigateTo(e.target.value)}
                  className="bg-[#563C28] text-[#F8F4EC] border border-[#7A593E] rounded-lg px-2.5 py-1 text-xs font-bold focus:outline-none focus:border-[#D6BCA5] cursor-pointer max-w-[160px] sm:max-w-[220px] truncate"
                >
                  <option value="home">🏠 {t('Trang chủ', 'Home')}</option>
                  {quickSwitcherOptions.map(opt => (
                    <option key={opt.id} value={opt.id}>{opt.label}</option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {/* Right: Language Toggle + Account & Admin Dropdown */}
          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <div className="inline-flex rounded-lg bg-[#563C28] p-0.5 text-[10px] font-bold">
              <button
                type="button"
                onClick={() => setLang('vi')}
                className={`px-2 py-0.5 rounded cursor-pointer ${lang === 'vi' ? 'bg-[#F8F4EC] text-[#3B281A]' : 'text-[#D6BCA5]'}`}
              >
                VI
              </button>
              <button
                type="button"
                onClick={() => setLang('en')}
                className={`px-2 py-0.5 rounded cursor-pointer ${lang === 'en' ? 'bg-[#F8F4EC] text-[#3B281A]' : 'text-[#D6BCA5]'}`}
              >
                EN
              </button>
            </div>

            <div className="relative">
              <button
                type="button"
                onClick={() => setShowSettingsMenu(prev => !prev)}
                aria-expanded={showSettingsMenu}
                className={`py-1.5 px-2.5 sm:px-3 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors ${
                  isSysAdmin
                    ? 'bg-[#D6BCA5] text-[#3B281A] hover:bg-[#e4d0bc]'
                    : 'bg-[#563C28] text-[#F8F4EC] hover:bg-[#6a4b33]'
                }`}
              >
                <Settings className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden sm:inline max-w-[140px] truncate">{user.full_name}</span>
                <ChevronDown className={`w-3.5 h-3.5 shrink-0 transition-transform ${showSettingsMenu ? 'rotate-180' : ''}`} />
              </button>

              {showSettingsMenu && (
                <>
                  <div className="fixed inset-0 z-30" onClick={() => setShowSettingsMenu(false)} />
                  <div className="absolute right-0 top-full mt-2 w-60 z-40 bg-[#2C1D13] border border-[#6a4b33] rounded-xl shadow-2xl p-2 space-y-1 text-[#F8F4EC]">
                    <div className="px-2.5 py-2 border-b border-[#563C28]">
                      <div className="text-xs font-bold truncate">{user.full_name}</div>
                      <div className="flex items-center justify-between gap-2 mt-1">
                        <span className="px-1.5 py-0.5 rounded bg-[#563C28] text-[10px] font-semibold">{roleShortBadge}</span>
                        <span className="text-[10px] text-[#D6BCA5]">{dbMode === 'turso-cloud' ? 'Cloud 24/7' : 'Local SQLite'}</span>
                      </div>
                    </div>

                    {canManageUsers && (
                      <button
                        type="button"
                        onClick={() => { setShowSettingsMenu(false); setShowShare(true); }}
                        className="w-full py-2 px-2.5 rounded-lg hover:bg-[#563C28] text-xs font-semibold flex items-center gap-2 text-left cursor-pointer"
                      >
                        <Users className="w-3.5 h-3.5 text-[#D6BCA5] shrink-0" />
                        <span>{t('Chia sẻ & Phân quyền', 'Share & Roles')}</span>
                      </button>
                    )}
                    {canViewBackup && (
                      <button
                        type="button"
                        onClick={() => { setShowSettingsMenu(false); setShowBackup(true); }}
                        className="w-full py-2 px-2.5 rounded-lg hover:bg-[#563C28] text-xs font-medium flex items-center gap-2 text-left cursor-pointer"
                      >
                        <Database className="w-3.5 h-3.5 text-[#D6BCA5] shrink-0" />
                        <span>{t('Sao lưu & Hệ thống', 'Backup & System')}</span>
                      </button>
                    )}
                    {canViewAudit && (
                      <button
                        type="button"
                        onClick={() => { setShowSettingsMenu(false); setShowAudit(true); }}
                        className="w-full py-2 px-2.5 rounded-lg hover:bg-[#563C28] text-xs font-medium flex items-center gap-2 text-left cursor-pointer"
                      >
                        <History className="w-3.5 h-3.5 text-[#D6BCA5] shrink-0" />
                        <span>{t('Nhật ký kiểm toán', 'Audit Logs')}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => { setShowSettingsMenu(false); setShowChangePwd(true); }}
                      className="w-full py-2 px-2.5 rounded-lg hover:bg-[#563C28] text-xs font-medium flex items-center gap-2 text-left cursor-pointer"
                    >
                      <KeyRound className="w-3.5 h-3.5 text-[#D6BCA5] shrink-0" />
                      <span>{t('Đổi mật khẩu', 'Change Password')}</span>
                    </button>
                    <div className="pt-1 border-t border-[#563C28]">
                      <button
                        type="button"
                        onClick={() => { setShowSettingsMenu(false); handleLogout(); }}
                        className="w-full py-2 px-2.5 rounded-lg hover:bg-rose-900/60 text-rose-200 text-xs font-semibold flex items-center gap-2 text-left cursor-pointer"
                      >
                        <LogOut className="w-3.5 h-3.5 shrink-0" />
                        <span>{t('Đăng xuất', 'Sign Out')}</span>
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      </header>

      {normalizeRole(user.role) === 'VIEWER' && (!user.permissions_json || user.permissions_json === '{}') && (
        <div className="bg-amber-50 border-b border-amber-200 px-4 py-1.5 text-center text-[11px] text-amber-900 font-medium">
          {lang === 'en' ? (
            <>Signed in as <strong>Read-Only (Viewer)</strong>. Contact Admin for edit permissions.</>
          ) : (
            <>Bạn đang đăng nhập ở chế độ <strong>Chỉ Xem (Viewer)</strong>. Liên hệ Admin để được cấp quyền chỉnh sửa.</>
          )}
        </div>
      )}

      {/* Full-Width Workspace Canvas */}
      <main className="no-print flex-1 w-full">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-5 sm:py-6">
          {tab === 'home' ? (
            <AppLauncherHome
              items={launcherBoxes}
              userName={user.full_name}
              onSelect={(id) => navigateTo(id)}
            />
          ) : tab === 'dept_ops' ? (
            <SubModuleLauncher
              title="Operations"
              subtitle={t(
                'Phòng Vận hành & Logistics — chọn phân hệ làm việc bên dưới.',
                'Operations & Logistics Department — select a module below.'
              )}
              tiles={opsTiles}
              onSelect={(id) => {
                if (id === 'orders_3pl') {
                  navigateTo('orders', { subTab: 'orders' });
                } else {
                  navigateTo(id);
                }
              }}
            />
          ) : tab === 'dept_product' ? (
            <SubModuleLauncher
              title="Product"
              subtitle={t(
                'Phòng Sản phẩm & Thu mua — chọn phân hệ làm việc bên dưới.',
                'Product & Merchandise Department — select a module below.'
              )}
              tiles={productTiles}
              onSelect={(id) => {
                if (id.startsWith('merch:')) {
                  navigateTo('merchandise', { subTab: id.slice(6) });
                } else {
                  navigateTo(id);
                }
              }}
            />
          ) : (
            <Suspense fallback={<ViewFallback />}>
              {tab === 'dashboard' && canDo(user, 'dashboard', 'view') && (
                <DashboardView user={user} onToast={showToast} onNavigate={navigateTo} />
              )}
              {tab === 'sales' && canDo(user, 'sales', 'view') && (
                <SalesView
                  user={user}
                  onToast={showToast}
                  onNavigate={navigateTo}
                  navIntent={tab === 'sales' ? navIntent : null}
                  onConsumeIntent={() => setNavIntent(null)}
                />
              )}
              {tab === 'quote' && canDo(user, 'quote', 'view') && (
                <div className="space-y-4">
                  <SubModuleHeaderBar
                    moduleLabel="Operations"
                    currentLabel={t('Báo giá Ship & Lắp đặt', 'Shipping & Install Quote')}
                    onBack={() => navigateTo('dept_ops')}
                    siblings={opsTiles.map(x => ({ id: x.id, label: lang === 'en' ? x.labelEn : x.labelVi }))}
                    activeId="quote"
                    onSelectSibling={(id) => navigateTo(id)}
                  />
                  <ShippingQuotePanel user={user} onToast={showToast} />
                </div>
              )}
              {tab === 'merchandise' && canDo(user, 'merchandise', 'view') && (
                <MerchandiseView
                  user={user}
                  onToast={showToast}
                  onPrint={setPrintDoc}
                  onNavigate={navigateTo}
                  navIntent={tab === 'merchandise' ? navIntent : null}
                  onConsumeIntent={() => setNavIntent(null)}
                />
              )}
              {tab === 'delivery3pl' && canDo(user, 'delivery3pl', 'view') && (
                <DeliveryTrackingView
                  user={user}
                  onToast={showToast}
                  onNavigate={navigateTo}
                  navIntent={tab === 'delivery3pl' ? navIntent : null}
                  onConsumeIntent={() => setNavIntent(null)}
                />
              )}
              {tab === 'orders' && canDo(user, 'orders', 'view') && (
                <OrdersDispatchView
                  user={user}
                  onToast={showToast}
                  onPrint={setPrintDoc}
                  onNavigate={navigateTo}
                  navIntent={tab === 'orders' ? navIntent : null}
                  onConsumeIntent={() => setNavIntent(null)}
                />
              )}
              {tab === 'allowance' && canDo(user, 'allowance', 'view') && (
                <AllowanceView
                  user={user}
                  onToast={showToast}
                  onNavigate={navigateTo}
                  navIntent={tab === 'allowance' ? navIntent : null}
                  onConsumeIntent={() => setNavIntent(null)}
                />
              )}
              {tab === 'warehouse' && canDo(user, 'warehouse', 'view') && (
                <WarehouseErpView
                  user={user}
                  onToast={showToast}
                  onPrint={setPrintDoc}
                  onNavigate={navigateTo}
                  navIntent={tab === 'warehouse' ? navIntent : null}
                  onConsumeIntent={() => setNavIntent(null)}
                />
              )}
              {tab === 'warranty' && canDo(user, 'warranty', 'view') && (
                <WarrantyQcView
                  user={user}
                  onToast={showToast}
                  onPrint={setPrintDoc}
                  onNavigate={navigateTo}
                  navIntent={tab === 'warranty' ? navIntent : null}
                  onConsumeIntent={() => setNavIntent(null)}
                />
              )}
              {tab === 'master' && canDo(user, 'master', 'view') && (
                <MasterDataView
                  user={user}
                  onToast={showToast}
                  onNavigate={navigateTo}
                  navIntent={tab === 'master' ? navIntent : null}
                  onConsumeIntent={() => setNavIntent(null)}
                />
              )}
              {tab === 'opex' && canDo(user, 'opex', 'view') && (
                <PaymentOpexView
                  user={user}
                  onToast={showToast}
                />
              )}
            </Suspense>
          )}
        </div>
      </main>

      {/* Toast Notification */}
      {toast && (
        <div className={`no-print fixed bottom-6 right-4 z-50 px-4 py-3 rounded-xl shadow-xl text-xs font-semibold text-white max-w-sm ${
          toast.tone === 'err' ? 'bg-[#9A2B26]' : 'bg-[#234E36]'
        }`}>
          {toast.msg}
        </div>
      )}

      {/* Lazy Modals — only downloaded & mounted when opened */}
      <Suspense fallback={null}>
        {printDoc && <PrintModal doc={printDoc} onClose={() => setPrintDoc(null)} />}
        {showShare && canManageUsers && (
          <ShareUsersModal
            currentUser={user}
            onSelfPermissionsUpdated={refreshMe}
            onClose={() => setShowShare(false)}
            onToast={showToast}
          />
        )}
        {showChangePwd && (
          <ChangePasswordModal
            email={user.email}
            onClose={() => setShowChangePwd(false)}
            onToast={showToast}
          />
        )}
        {showAudit && canViewAudit && <AuditLogModal onClose={() => setShowAudit(false)} onToast={showToast} />}
        {showBackup && canViewBackup && <BackupHealthModal onClose={() => setShowBackup(false)} onToast={showToast} />}
      </Suspense>
    </div>
  );
}
