import React, { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import {
  AlertOctagon, Award, BarChart3, BookOpen, Briefcase, Calculator, ChevronDown, ChevronRight,
  ClipboardCheck, ClipboardList, Clock, Crown, Database, Factory, Globe, Handshake, History, Home, KeyRound,
  Layers, LayoutDashboard, LogOut, Megaphone, Package, Palette, Search, ShieldCheck, ShoppingBag,
  Sparkles, Tag, Target, Ticket, TrendingUp, Truck, Users, Wallet, Warehouse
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
import AppLauncherHome, { LauncherBoxItem } from './components/AppLauncherHome';
import SubModuleLauncher, { SubModuleHeaderBar, SubModuleTile } from './components/SubModuleLauncher';
import type { CommandItem } from './components/CommandPaletteModal';

// On-demand lazy chunks: views & modals only download when opened
const LoginScreen = lazy(() => import('./components/LoginScreen'));
const DashboardView = lazy(() => import('./views/DashboardView'));
const MerchandiseView = lazy(() => import('./views/MerchandiseView'));
const OrdersDispatchView = lazy(() => import('./views/OrdersDispatchView'));
const DeliveryTrackingView = lazy(() => import('./views/DeliveryTrackingView'));
const AllowanceView = lazy(() => import('./views/AllowanceView'));
const WarehouseErpView = lazy(() => import('./views/WarehouseErpView'));
const WarrantyQcView = lazy(() => import('./views/WarrantyQcView'));
const MasterDataView = lazy(() => import('./views/MasterDataView'));
const SalesView = lazy(() => import('./views/SalesView'));
const MembershipView = lazy(() => import('./views/MembershipView'));
const BrandingMarketingView = lazy(() => import('./views/BrandingMarketingView'));
const PaymentOpexView = lazy(() => import('./views/PaymentOpexView'));
const ShippingQuotePanel = lazy(() => import('./components/ShippingQuotePanel'));

const PrintModal = lazy(() => import('./components/PrintModal'));
const ShareUsersModal = lazy(() => import('./components/ShareUsersModal'));
const ChangePasswordModal = lazy(() => import('./components/ChangePasswordModal'));
const AuditLogModal = lazy(() => import('./components/AuditLogModal'));
const BackupHealthModal = lazy(() => import('./components/BackupHealthModal'));
const CommandPaletteModal = lazy(() => import('./components/CommandPaletteModal'));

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
  merchandise: { labelVi: 'Đặt hàng & NCC (PO)', labelEn: 'Merchandise & PO', dept: 'dept_product', permKey: 'merchandise' },
  master: { labelVi: 'Master & HDLR', labelEn: 'Master & Guides', dept: 'dept_product', permKey: 'master' },
  membership: { labelVi: 'Membership', labelEn: 'Membership', dept: 'home', permKey: 'membership' },
  marketing: { labelVi: 'Branding & Marketing', labelEn: 'Branding & Marketing', dept: 'home', permKey: 'marketing' },
  orders: { labelVi: 'Điều phối', labelEn: 'Dispatch', dept: 'dept_ops', permKey: 'orders' },
  quote: { labelVi: 'Báo giá Ship & Lắp đặt', labelEn: 'Shipping & Install Quote', dept: 'dept_ops', permKey: 'quote' },
  warehouse: { labelVi: 'Kho vận & Cloud', labelEn: 'Warehouse & Cloud', dept: 'dept_ops', permKey: 'warehouse' },
  delivery3pl: { labelVi: 'Báo cáo 3PL (POS)', labelEn: '3PL Report (POS)', dept: 'dept_ops', permKey: 'delivery3pl' },
  allowance: { labelVi: 'Phụ cấp KTV', labelEn: 'Tech Allowance', dept: 'dept_ops', permKey: 'allowance' },
  opex: { labelVi: 'Brand Admin & OPEX', labelEn: 'Brand Admin & OPEX', dept: 'dept_ops', permKey: 'opex' },
  warranty: { labelVi: 'Bảo hành & QC', labelEn: 'Warranty & QC', dept: 'home', permKey: 'warranty' },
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
  const newForInvoice = params.get('newForInvoice');
  if (newForInvoice) intent.newForInvoice = newForInvoice;
  const ticket = params.get('ticket');
  if (ticket) intent.openTicketNo = ticket;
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
  const [showCmdPalette, setShowCmdPalette] = useState(false);

  const isModifiedClick = (e: React.MouseEvent) =>
    e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0;
  const [toast, setToast] = useState<{ msg: string; tone: 'ok' | 'err' } | null>(null);

  // Global Ctrl+K / Cmd+K Command Palette shortcut
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setShowCmdPalette(prev => !prev);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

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
        labelVi: 'Shipments Tracking & 3PL',
        labelEn: 'Shipments Tracking & 3PL',
        descVi: 'Theo dõi giao hàng (Shipments Tracking) & Đối soát 3PL (POS) trên 1 màn hình, tự động tìm mã hóa đơn',
        descEn: 'Unified Shipments Tracking & 3PL (POS) audit on one screen with instant invoice auto-search',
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
        labelVi: 'Kho vận & Cloud',
        labelEn: 'Warehouse & Cloud',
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
    if (canDo(user, 'opex', 'view')) {
      list.push({
        id: 'opex',
        labelVi: 'Brand Admin & OPEX',
        labelEn: 'Brand Admin & OPEX',
        descVi: 'Đề nghị thanh toán, dự chi OPEX theo phòng ban & luồng duyệt RACI #6',
        descEn: 'Payment requests, department OPEX budgets & RACI #6 approval flow',
        icon: Wallet,
        gradient: 'bg-gradient-to-br from-[#2F6B4A] to-[#1C422D]',
      });
    }
    return list;
  }, [user]);

  // Product Department Tiles (flattened: all Product/Merchandise workspaces alongside Master & HDLR)
  const productTiles: SubModuleTile[] = useMemo(() => {
    if (!user) return [];
    const list: SubModuleTile[] = [];
    if (canDo(user, 'merchandise.portfolio', 'view')) {
      list.push({
        id: 'merch:portfolio',
        labelVi: 'Ma trận Danh mục (Bubble)',
        labelEn: 'Portfolio Bubble Matrix',
        descVi: 'Phân tích xu hướng SP theo BA · PM · Finance: DT, LN, Vốn tồn, Moving & GMROI',
        descEn: 'BA · PM · Finance bubble matrix: Rev, Margin, Stock Cash, Velocity & GMROI',
        icon: Sparkles,
        gradient: 'bg-gradient-to-br from-[#235D53] to-[#133832]',
      });
    }
    const canSeeMerchHub =
      canDo(user, 'merchandise.orders', 'view') ||
      canDo(user, 'merchandise.planning', 'view') ||
      canDo(user, 'merchandise.ap', 'view') ||
      canDo(user, 'merchandise.suppliers', 'view');
    if (canSeeMerchHub) {
      list.push({
        id: 'merch:hub',
        labelVi: 'Merchandise (PO & NCC)',
        labelEn: 'Merchandise (PO & Suppliers)',
        descVi: 'Đơn Đặt Hàng (Lịch giao · Tồn SS · Công nợ AP) & Hồ sơ NCC (HĐ · Pháp lý SP)',
        descEn: 'PO (Delivery Calendar · Safety Stock · AP) & Supplier Directory (Contracts · Legal Certs)',
        icon: ShoppingBag,
        gradient: 'bg-gradient-to-br from-[#7B4B94] to-[#4E2C61]',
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

  // Top-level Launcher Boxes (Exact 6-module sequence: Tổng quan -> Sales & Insight -> Product -> Branding & Marketing -> Operations (+OPEX) -> QC & Hậu mãi)
  const launcherBoxes: LauncherBoxItem[] = useMemo(() => {
    if (!user) return [];
    const boxes: LauncherBoxItem[] = [];

    // 1. Tổng quan
    if (canDo(user, 'dashboard', 'view')) {
      boxes.push({
        id: 'dashboard',
        labelVi: 'Tổng quan',
        labelEn: 'Overview',
        subtitleVi: 'Dashboard 6 trụ cột: Sales • Ops • Kho • 3PL • Phụ cấp • SP',
        subtitleEn: '6-Pillar Executive Dashboard',
        icon: LayoutDashboard,
        toneClass: 'bg-[#E8F1EC] text-[#234E36]',
      });
    }

    // 2. Sales & Insight
    if (canDo(user, 'sales', 'view')) {
      const salesChildren = [
        {
          id: 'sales:overview',
          perm: 'sales.overview',
          labelVi: 'Khách hàng & Thanh toán',
          labelEn: 'Customer & Payment',
          icon: BarChart3,
          toneClass: 'bg-[#E8EFF8] text-[#224B85]',
          href: '#sales?sub=overview',
          onSelect: () => navigateTo('sales', { subTab: 'overview' }),
        },
        {
          id: 'sales:performance',
          perm: 'sales.performance',
          labelVi: 'Bán hàng, Giá & Lợi nhuận',
          labelEn: 'Sales & Margin',
          icon: TrendingUp,
          toneClass: 'bg-[#E8F1EC] text-[#234E36]',
          href: '#sales?sub=performance',
          onSelect: () => navigateTo('sales', { subTab: 'performance' }),
        },
        {
          id: 'sales:staff',
          perm: 'sales.staff',
          labelVi: 'Hiệu suất Nhân viên',
          labelEn: 'Staff Performance',
          icon: Target,
          toneClass: 'bg-[#EFE8DF] text-[#3B281A]',
          href: '#sales?sub=staff',
          onSelect: () => navigateTo('sales', { subTab: 'staff' }),
        },
        {
          id: 'sales:insight',
          perm: 'sales.insight',
          labelVi: 'Customer Insight 5W+1H',
          labelEn: 'Customer Insight',
          icon: Users,
          toneClass: 'bg-[#F8ECE0] text-[#9E5619]',
          href: '#sales?sub=insight',
          onSelect: () => navigateTo('sales', { subTab: 'insight' }),
        },
        {
          id: 'sales:bonus',
          perm: 'sales.bonus',
          labelVi: 'Phụ cấp & Thưởng NV',
          labelEn: 'Staff Bonus',
          icon: Award,
          toneClass: 'bg-[#F5EBD8] text-[#7A4B1E]',
          href: '#sales?sub=bonus',
          onSelect: () => navigateTo('sales', { subTab: 'bonus' }),
        },
      ]
        .filter(item => canDo(user, item.perm, 'view'))
        .map(({ perm: _perm, ...rest }) => rest);

      boxes.push({
        id: 'sales',
        labelVi: 'Sales & Insight',
        labelEn: 'Sales & Insight',
        subtitleVi: 'KH & Thanh toán • Margin/BCG • Hiệu suất NV • 5W+1H • Thưởng',
        subtitleEn: 'Customers • Margin/BCG • Staff KPI • 5W+1H • Bonus',
        icon: Users,
        toneClass: 'bg-[#E8EFF8] text-[#224B85]',
        children: salesChildren.length > 0 ? salesChildren : undefined,
      });
    }

    // 3. Product
    if (productTiles.length > 0) {
      const prodToneById: Record<string, string> = {
        'merch:portfolio': 'bg-[#E6F1EE] text-[#1D544A]',
        'merch:hub': 'bg-[#F1EAF5] text-[#5D3573]',
        'merch:clearance': 'bg-[#F8ECE0] text-[#9E5619]',
        'merch:npd': 'bg-[#EFE8F3] text-[#542C60]',
        master: 'bg-[#F5E8E2] text-[#8F3F24]',
      };
      boxes.push({
        id: 'dept_product',
        labelVi: 'Product',
        labelEn: 'Product',
        subtitleVi: 'PO & NCC • Bubble Matrix • Clearance • NPD • Master SKU',
        subtitleEn: 'PO & Suppliers • Portfolio • Clearance • NPD • Master',
        icon: Package,
        toneClass: 'bg-[#F1EAF5] text-[#5D3573]',
        children: productTiles.map(tile => ({
          id: tile.id,
          labelVi: tile.labelVi,
          labelEn: tile.labelEn,
          icon: tile.icon,
          toneClass: prodToneById[tile.id] || 'bg-[#EFE8DF] text-[#3B281A]',
          href: tile.id.startsWith('merch:') ? `#merchandise?sub=${tile.id.slice(6)}` : `#${tile.id}`,
          onSelect: () => {
            if (tile.id.startsWith('merch:')) navigateTo('merchandise', { subTab: tile.id.slice(6) });
            else navigateTo(tile.id);
          },
        })),
      });
    }

    // 4. Membership (CRM, 2027 Loyalty Tiers & E-Vouchers — right after Product, before Branding & Marketing)
    if (canDo(user, 'membership', 'view')) {
      const memChildren = [
        {
          id: 'membership:dashboard',
          perm: 'membership.dashboard',
          labelVi: 'Dashboard Khách hàng',
          labelEn: 'Customer Dashboard',
          icon: LayoutDashboard,
          toneClass: 'bg-[#E8F1EC] text-[#234E36]',
          href: '#membership?sub=dashboard',
          onSelect: () => navigateTo('membership', { subTab: 'dashboard' }),
        },
        {
          id: 'membership:customers',
          perm: 'membership.customers',
          labelVi: 'Danh bạ & Hồ sơ KH',
          labelEn: 'Customer Directory',
          icon: Users,
          toneClass: 'bg-[#E8EFF8] text-[#224B85]',
          href: '#membership?sub=customers',
          onSelect: () => navigateTo('membership', { subTab: 'customers' }),
        },
        {
          id: 'membership:vouchers',
          perm: 'membership.vouchers',
          labelVi: 'Quản lý E-Voucher',
          labelEn: 'E-Voucher Management',
          icon: Ticket,
          toneClass: 'bg-[#F8ECE0] text-[#9E5619]',
          href: '#membership?sub=vouchers',
          onSelect: () => navigateTo('membership', { subTab: 'vouchers' }),
        },
        {
          id: 'membership:policy',
          perm: 'membership.policy',
          labelVi: 'Hạng & Thể lệ 2027',
          labelEn: '2027 Tiers & Terms',
          icon: BookOpen,
          toneClass: 'bg-[#F1EAF5] text-[#5D3573]',
          href: '#membership?sub=policy',
          onSelect: () => navigateTo('membership', { subTab: 'policy' }),
        },
      ]
        .filter(item => canDo(user, item.perm, 'view'))
        .map(({ perm: _perm, ...rest }) => rest);

      boxes.push({
        id: 'membership',
        labelVi: 'Membership',
        labelEn: 'Membership',
        subtitleVi: 'Hạng 2027 (Bronze→Diamond) • Hồ sơ KH • E-Voucher • JCCH',
        subtitleEn: '2027 Tiers (Bronze→Diamond) • CRM • E-Vouchers • JCCH',
        icon: Crown,
        toneClass: 'bg-[#F5EBD8] text-[#7A4B1E]',
        children: memChildren.length > 0 ? memChildren : undefined,
      });
    }

    // 5. Branding & Marketing (Roadmap 30 ngày)
    if (canDo(user, 'marketing', 'view')) {
      const mktChildren = [
        {
          id: 'mkt:campaigns',
          perm: 'marketing.campaigns',
          labelVi: 'Chiến dịch & Ngân sách',
          labelEn: 'Campaigns & Budget',
          icon: Megaphone,
          toneClass: 'bg-[#F5E8E2] text-[#8F3F24]',
          href: '#marketing?sub=campaigns',
          onSelect: () => navigateTo('marketing', { subTab: 'campaigns' }),
        },
        {
          id: 'mkt:briefs',
          perm: 'marketing.briefs',
          labelVi: 'Brief & Brand Assets',
          labelEn: 'Briefs & Brand Assets',
          icon: Palette,
          toneClass: 'bg-[#F1EAF5] text-[#5D3573]',
          href: '#marketing?sub=briefs',
          onSelect: () => navigateTo('marketing', { subTab: 'briefs' }),
        },
        {
          id: 'mkt:consignment',
          perm: 'marketing.consignment',
          labelVi: 'Ký gửi & Co-Branding',
          labelEn: 'Consignment Partners',
          icon: Handshake,
          toneClass: 'bg-[#E8F1EC] text-[#234E36]',
          href: '#marketing?sub=consignment',
          onSelect: () => navigateTo('marketing', { subTab: 'consignment' }),
        },
        {
          id: 'mkt:ecom',
          perm: 'marketing.ecom',
          labelVi: 'Đơn E-Com & Website',
          labelEn: 'E-Com & Website',
          icon: Globe,
          toneClass: 'bg-[#E8EFF8] text-[#224B85]',
          href: '#marketing?sub=ecom',
          onSelect: () => navigateTo('marketing', { subTab: 'ecom' }),
        },
      ]
        .filter(item => canDo(user, item.perm, 'view'))
        .map(({ perm: _perm, ...rest }) => rest);

      boxes.push({
        id: 'marketing',
        labelVi: 'Branding & Marketing',
        labelEn: 'Branding & Marketing',
        subtitleVi: 'Chiến dịch & ROAS • Brief Thiết kế • Ký gửi • E-Commerce',
        subtitleEn: 'Campaigns & ROAS • Creative Briefs • Consignment • E-Com',
        icon: Megaphone,
        toneClass: 'bg-[#F5E8E2] text-[#8F3F24]',
        children: mktChildren.length > 0 ? mktChildren : undefined,
      });
    }

    // 5. Operations (bao gồm cả Brand Admin & OPEX)
    if (opsTiles.length > 0) {
      const opsToneById: Record<string, string> = {
        orders_3pl: 'bg-[#E6F2F4] text-[#1D5B6B]',
        orders: 'bg-[#F8ECE0] text-[#9E5619]',
        quote: 'bg-[#F1EAF5] text-[#5D3573]',
        warehouse: 'bg-[#EFE8DF] text-[#3B281A]',
        allowance: 'bg-[#F5EBD8] text-[#7A4B1E]',
        opex: 'bg-[#E8F1EC] text-[#234E36]',
      };
      boxes.push({
        id: 'dept_ops',
        labelVi: 'Operations',
        labelEn: 'Operations',
        subtitleVi: 'Shipments & 3PL • Điều phối • Báo giá • Kho • Phụ cấp • OPEX',
        subtitleEn: 'Shipments & 3PL • Dispatch • Quote • WH • Allowance • OPEX',
        icon: Truck,
        toneClass: 'bg-[#F8ECE0] text-[#9E5619]',
        children: opsTiles.map(tile => ({
          id: tile.id,
          labelVi: tile.labelVi,
          labelEn: tile.labelEn,
          icon: tile.icon,
          toneClass: opsToneById[tile.id] || 'bg-[#EFE8DF] text-[#3B281A]',
          href: tile.id === 'orders_3pl' ? '#orders?sub=orders' : `#${tile.id}`,
          onSelect: () => {
            if (tile.id === 'orders_3pl') navigateTo('orders', { subTab: 'orders' });
            else navigateTo(tile.id);
          },
        })),
      });
    }

    // 6. QC & Hậu mãi (3 nhóm chuẩn SOD: Bảo hành [BM-02/03/04] • QC Nhà cung cấp [Trả xưởng & AQL] • Support)
    if (canDo(user, 'warranty', 'view')) {
      const warrantyChildren = [
        ...(canDo(user, 'warranty.warranty', 'view') || canDo(user, 'warranty.bm03', 'view') || canDo(user, 'warranty.bm04', 'view') ? [{
          id: 'warranty:warranty',
          labelVi: 'Bảo hành (BM-02/03/04)',
          labelEn: 'Warranty (BM-02/03/04)',
          icon: ShieldCheck,
          toneClass: 'bg-[#E8F1EC] text-[#234E36]',
          href: '#warranty?sub=warranty',
          onSelect: () => navigateTo('warranty', { subTab: 'warranty' }),
        }] : []),
        ...(canDo(user, 'warranty.qc', 'view') || canDo(user, 'warranty.qc_lot', 'view') ? [{
          id: 'warranty:qc_supplier',
          labelVi: 'QC Nhà cung cấp',
          labelEn: 'Supplier QC (Factory & AQL)',
          icon: Factory,
          toneClass: 'bg-[#F8ECE0] text-[#9E5619]',
          href: '#warranty?sub=qc_supplier',
          onSelect: () => navigateTo('warranty', { subTab: 'qc_supplier' }),
        }] : []),
        ...(canDo(user, 'warranty.support', 'view') ? [{
          id: 'warranty:support',
          labelVi: 'Giờ Support chéo',
          labelEn: 'Cross-Team Support',
          icon: Clock,
          toneClass: 'bg-[#EFE8DF] text-[#3B281A]',
          href: '#warranty?sub=support',
          onSelect: () => navigateTo('warranty', { subTab: 'support' }),
        }] : []),
      ];

      boxes.push({
        id: 'warranty',
        labelVi: 'QC & Hậu mãi',
        labelEn: 'QC & Warranty',
        subtitleVi: 'Bảo hành (BM-02/03/04) • QC Nhà cung cấp • Support',
        subtitleEn: 'Warranty (BM-02/03/04) • Supplier QC • Support',
        icon: ShieldCheck,
        toneClass: 'bg-[#F8E7E6] text-[#9A2B26]',
        children: warrantyChildren.length > 0 ? warrantyChildren : undefined,
      });
    }

    return boxes;
  }, [user, opsTiles, productTiles]);

  const commandItems: CommandItem[] = useMemo(() => {
    if (!user) return [];
    const list: CommandItem[] = [
      {
        id: 'cmd-home',
        labelVi: 'Trang chủ benom hub',
        labelEn: 'benom hub Home',
        groupVi: 'Điều hướng',
        groupEn: 'Navigation',
        keywords: 'home trang chu',
        icon: Home,
        toneClass: 'bg-[#EFE8DF] text-[#3B281A]',
        onSelect: () => navigateTo('home'),
      },
    ];
    for (const box of launcherBoxes) {
      if (box.children && box.children.length > 0) {
        for (const sub of box.children) {
          list.push({
            id: `cmd-${sub.id}`,
            labelVi: sub.labelVi,
            labelEn: sub.labelEn,
            groupVi: box.labelVi,
            groupEn: box.labelEn,
            keywords: `${sub.id} ${box.labelVi} ${box.labelEn}`,
            icon: sub.icon,
            toneClass: sub.toneClass,
            onSelect: sub.onSelect,
          });
        }
      } else {
        list.push({
          id: `cmd-${box.id}`,
          labelVi: box.labelVi,
          labelEn: box.labelEn,
          groupVi: 'Phân hệ chính',
          groupEn: 'Main Module',
          keywords: `${box.id} ${box.subtitleVi || ''} ${box.subtitleEn || ''}`,
          icon: box.icon,
          toneClass: box.toneClass,
          onSelect: () => navigateTo(box.id),
        });
      }
    }
    return list;
  }, [user, launcherBoxes]);

  const headerDateLabel = useMemo(() => {
    const now = new Date();
    const parts = new Intl.DateTimeFormat(lang === 'en' ? 'en-US' : 'vi-VN', {
      timeZone: 'Asia/Ho_Chi_Minh',
      weekday: 'short',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    }).formatToParts(now);
    const wd = parts.find(p => p.type === 'weekday')?.value || '';
    const d = parts.find(p => p.type === 'day')?.value || '';
    const m = parts.find(p => p.type === 'month')?.value || '';
    const y = parts.find(p => p.type === 'year')?.value || '';
    return `${d}/${m}/${y} (${wd})`;
  }, [lang]);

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
        {t('Đang tải benom hub 3.0...', 'Loading benom hub 3.0...')}
      </div>
    );
  }

  if (!user) {
    return (
      <Suspense fallback={<div className="min-h-screen bg-[#F8F4EC]" />}>
        <LoginScreen
          onSuccess={u => {
            setUser(u);
            if (!applyKtvFastEntry(u, false)) {
              setTabState('home');
              window.history.replaceState(null, '', '#home');
            }
          }}
        />
      </Suspense>
    );
  }

  const canManageUsers = canDo(user, 'system', 'update');
  const canViewBackup = canDo(user, 'system', 'export');
  const canViewAudit = canDo(user, 'system', 'view');
  const roleMeta = ROLE_META[user.role] || ROLE_META[normalizeRole(user.role)];
  const roleShortBadge = (lang === 'en' ? roleMeta?.shortEn : roleMeta?.shortVi) || user.role;

  const activeDeptId = MODULE_META[tab]?.dept;
  const activeDeptLabel =
    activeDeptId === 'dept_ops' ? 'Operations'
    : activeDeptId === 'dept_product' ? 'Product'
    : null;

  const nameParts = String(user?.full_name || 'B').trim().split(/\s+/).filter(Boolean);
  const userInitials = nameParts.length <= 1
    ? (nameParts[0] || 'B').slice(0, 2).toUpperCase()
    : (nameParts[0][0] + nameParts[nameParts.length - 1][0]).toUpperCase();

  return (
    <div className="min-h-screen flex flex-col bg-[#F8F4EC] text-[#2A1E15]">
      {/* Compact Warm Light Header (benom hub 3.0 — #FFFDF9 + hairline #E6DDD1 + Espresso #3B281A) */}
      <header className="no-print sticky top-0 z-30 bg-[#FFFDF9]/95 backdrop-blur-md text-[#3B281A] border-b border-[#E6DDD1]">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 h-[52px] flex items-center justify-between gap-3">
          {/* Left: Brand + Clean Breadcrumb + Right-Clickable Quick Switcher */}
          <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
            <a
              href="#home"
              onClick={e => {
                if (isModifiedClick(e)) return;
                e.preventDefault();
                navigateTo('home');
              }}
              className="flex items-center gap-1.5 hover:opacity-80 transition-opacity cursor-pointer shrink-0"
              title={t('Về màn hình chính benom hub 3.0 (Chuột phải để mở tab mới)', 'Back to benom hub 3.0 Home (Right-click to open in new tab)')}
            >
              <span className="text-[19px] font-extrabold tracking-tight text-[#3B281A] leading-none">benom</span>
              <span className="px-1.5 py-0.5 rounded-md bg-[#F3ECE1] border border-[#E6DDD1] text-[#563C28] text-[10px] font-extrabold tracking-tight leading-none">
                hub 3.0
              </span>
            </a>

            {tab !== 'home' && (
              <div className="flex items-center gap-1.5 min-w-0">
                <ChevronRight className="w-3.5 h-3.5 text-[#C5B097] shrink-0" />
                <a
                  href="#home"
                  onClick={e => {
                    if (isModifiedClick(e)) return;
                    e.preventDefault();
                    navigateTo('home');
                  }}
                  className="hidden sm:inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold text-[#6E5543] hover:bg-[#F3ECE1] hover:text-[#3B281A] transition-colors cursor-pointer shrink-0"
                  title={t('Trang chủ (Chuột phải để mở tab mới)', 'Home (Right-click to open in new tab)')}
                >
                  <Home className="w-3.5 h-3.5" />
                  {t('Trang chủ', 'Home')}
                </a>
                {activeDeptLabel && activeDeptId && (
                  <>
                    <ChevronRight className="hidden sm:block w-3.5 h-3.5 text-[#C5B097] shrink-0" />
                    <a
                      href={`#${activeDeptId}`}
                      onClick={e => {
                        if (isModifiedClick(e)) return;
                        e.preventDefault();
                        navigateTo(activeDeptId);
                      }}
                      className="hidden sm:inline-flex items-center px-2 py-1 rounded-lg text-[11px] font-semibold text-[#6E5543] hover:bg-[#F3ECE1] hover:text-[#3B281A] transition-colors cursor-pointer shrink-0"
                      title={t(`${activeDeptLabel} (Chuột phải để mở tab mới)`, `${activeDeptLabel} (Right-click to open in new tab)`)}
                    >
                      {activeDeptLabel}
                    </a>
                  </>
                )}
                <select
                  aria-label={t('Chuyển nhanh phân hệ', 'Switch module')}
                  value={MODULE_META[tab] ? tab : 'home'}
                  onChange={(e) => navigateTo(e.target.value)}
                  className="bg-[#F8F4EC] text-[#3B281A] border border-[#E6DDD1] hover:border-[#C9B39B] rounded-lg px-2.5 py-1 text-xs font-bold focus:outline-none focus:border-[#3B281A] cursor-pointer max-w-[165px] sm:max-w-[220px] truncate transition-colors"
                >
                  <option value="home">{t('Trang chủ', 'Home')}</option>
                  {quickSwitcherOptions.map(opt => (
                    <option key={opt.id} value={opt.id}>{opt.label}</option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {/* Right: Ctrl+K Quick Jump + VN Date + Language Toggle + Account Dropdown */}
          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => setShowCmdPalette(true)}
              className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-[#F8F4EC] hover:bg-[#F1E8DC] border border-[#E6DDD1] text-[#7A6656] hover:text-[#3B281A] text-xs transition-colors cursor-pointer"
              title={t('Tìm nhanh phân hệ (Ctrl+K)', 'Quick jump (Ctrl+K)')}
            >
              <Search className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden md:inline text-[11px] font-medium">{t('Tìm nhanh...', 'Quick jump...')}</span>
              <kbd className="hidden md:inline-block px-1.5 py-0.5 rounded bg-[#FFFDF9] border border-[#E6DDD1] text-[9px] font-mono font-bold text-[#8C7A6B]">
                Ctrl K
              </kbd>
            </button>

            <span className="hidden lg:inline-block text-[11px] font-medium text-[#8C7A6B] tnum px-1">
              {headerDateLabel}
            </span>

            <div className="inline-flex rounded-lg bg-[#F3ECE1] border border-[#E6DDD1] p-0.5 text-[10px] font-bold">
              <button
                type="button"
                onClick={() => setLang('vi')}
                className={`px-2 py-0.5 rounded-md cursor-pointer transition-colors ${
                  lang === 'vi' ? 'bg-[#FFFDF9] text-[#3B281A] shadow-xs' : 'text-[#8C7A6B] hover:text-[#3B281A]'
                }`}
              >
                VI
              </button>
              <button
                type="button"
                onClick={() => setLang('en')}
                className={`px-2 py-0.5 rounded-md cursor-pointer transition-colors ${
                  lang === 'en' ? 'bg-[#FFFDF9] text-[#3B281A] shadow-xs' : 'text-[#8C7A6B] hover:text-[#3B281A]'
                }`}
              >
                EN
              </button>
            </div>

            <div className="relative">
              <button
                type="button"
                onClick={() => setShowSettingsMenu(prev => !prev)}
                aria-expanded={showSettingsMenu}
                className="py-1 pl-1.5 pr-2.5 rounded-xl bg-[#F8F4EC] hover:bg-[#EFE6D8] border border-[#E6DDD1] text-[#3B281A] text-xs font-bold flex items-center gap-2 cursor-pointer transition-colors"
              >
                <span className="w-6 h-6 rounded-lg bg-[#3B281A] text-[#F8F4EC] text-[10px] font-extrabold flex items-center justify-center shrink-0">
                  {userInitials}
                </span>
                <span className="hidden sm:inline max-w-[135px] truncate">{user.full_name}</span>
                <ChevronDown className={`w-3.5 h-3.5 text-[#8C7A6B] shrink-0 transition-transform ${showSettingsMenu ? 'rotate-180' : ''}`} />
              </button>

              {showSettingsMenu && (
                <>
                  <div className="fixed inset-0 z-30" onClick={() => setShowSettingsMenu(false)} />
                  <div className="absolute right-0 top-full mt-2 w-60 z-40 bg-[#FFFDF9] border border-[#E6DDD1] rounded-2xl shadow-[0_18px_42px_-12px_rgba(59,40,26,0.22)] p-2 space-y-1 text-[#3B281A] animate-benom-ribbon">
                    <div className="px-2.5 py-2 border-b border-[#EFE6D8]">
                      <div className="text-xs font-bold truncate">{user.full_name}</div>
                      <div className="flex items-center justify-between gap-2 mt-1">
                        <span className="px-1.5 py-0.5 rounded-md bg-[#F3ECE1] text-[#563C28] text-[10px] font-bold">{roleShortBadge}</span>
                        <span className="text-[10px] text-[#8C7A6B]">{dbMode === 'turso-cloud' ? 'Cloud 24/7' : 'Local SQLite'}</span>
                      </div>
                    </div>

                    {canManageUsers && (
                      <button
                        type="button"
                        onClick={() => { setShowSettingsMenu(false); setShowShare(true); }}
                        className="w-full py-2 px-2.5 rounded-xl hover:bg-[#F8F4EC] text-xs font-semibold flex items-center gap-2 text-left cursor-pointer"
                      >
                        <Users className="w-3.5 h-3.5 text-[#7A6656] shrink-0" />
                        <span>{t('Chia sẻ & Phân quyền', 'Share & Roles')}</span>
                      </button>
                    )}
                    {canViewBackup && (
                      <button
                        type="button"
                        onClick={() => { setShowSettingsMenu(false); setShowBackup(true); }}
                        className="w-full py-2 px-2.5 rounded-xl hover:bg-[#F8F4EC] text-xs font-medium flex items-center gap-2 text-left cursor-pointer"
                      >
                        <Database className="w-3.5 h-3.5 text-[#7A6656] shrink-0" />
                        <span>{t('Sao lưu & Hệ thống', 'Backup & System')}</span>
                      </button>
                    )}
                    {canViewAudit && (
                      <button
                        type="button"
                        onClick={() => { setShowSettingsMenu(false); setShowAudit(true); }}
                        className="w-full py-2 px-2.5 rounded-xl hover:bg-[#F8F4EC] text-xs font-medium flex items-center gap-2 text-left cursor-pointer"
                      >
                        <History className="w-3.5 h-3.5 text-[#7A6656] shrink-0" />
                        <span>{t('Nhật ký kiểm toán', 'Audit Logs')}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => { setShowSettingsMenu(false); setShowChangePwd(true); }}
                      className="w-full py-2 px-2.5 rounded-xl hover:bg-[#F8F4EC] text-xs font-medium flex items-center gap-2 text-left cursor-pointer"
                    >
                      <KeyRound className="w-3.5 h-3.5 text-[#7A6656] shrink-0" />
                      <span>{t('Đổi mật khẩu', 'Change Password')}</span>
                    </button>
                    <div className="pt-1 border-t border-[#EFE6D8]">
                      <button
                        type="button"
                        onClick={() => { setShowSettingsMenu(false); handleLogout(); }}
                        className="w-full py-2 px-2.5 rounded-xl hover:bg-[#F8E7E6] text-[#9A2B26] text-xs font-semibold flex items-center gap-2 text-left cursor-pointer"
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
        {tab === 'home' ? (
          <AppLauncherHome
            items={launcherBoxes}
            user={user}
            userName={user.full_name}
            onSelect={(id) => navigateTo(id)}
            onToast={showToast}
            onNavigate={navigateTo}
          />
        ) : (
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-4 sm:py-5">
          {tab === 'dept_ops' ? (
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
              {tab === 'membership' && canDo(user, 'membership', 'view') && (
                <MembershipView
                  user={user}
                  onToast={showToast}
                  onNavigate={navigateTo}
                  navIntent={tab === 'membership' ? navIntent : null}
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
                  <ShippingQuotePanel user={user} onToast={showToast} onNavigate={navigateTo} />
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
              {tab === 'marketing' && canDo(user, 'marketing', 'view') && (
                <BrandingMarketingView
                  user={user}
                  onToast={showToast}
                  onNavigate={navigateTo}
                  navIntent={tab === 'marketing' ? navIntent : null}
                  onConsumeIntent={() => setNavIntent(null)}
                />
              )}
              {tab === 'opex' && canDo(user, 'opex', 'view') && (
                <div className="space-y-4">
                  <SubModuleHeaderBar
                    moduleLabel="Operations"
                    currentLabel={t('Brand Admin & OPEX', 'Brand Admin & OPEX')}
                    onBack={() => navigateTo('dept_ops')}
                    siblings={opsTiles.map(x => ({ id: x.id, label: lang === 'en' ? x.labelEn : x.labelVi }))}
                    activeId="opex"
                    onSelectSibling={(id) => {
                      if (id === 'orders_3pl') navigateTo('orders', { subTab: 'orders' });
                      else navigateTo(id);
                    }}
                  />
                  <PaymentOpexView
                    user={user}
                    onToast={showToast}
                    navIntent={tab === 'opex' ? navIntent : null}
                    onConsumeIntent={() => setNavIntent(null)}
                  />
                </div>
              )}
            </Suspense>
          )}
        </div>
        )}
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
        {showCmdPalette && <CommandPaletteModal items={commandItems} onClose={() => setShowCmdPalette(false)} />}
      </Suspense>
    </div>
  );
}
