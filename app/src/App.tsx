import React, { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import {
  BarChart3, BookOpen, Calculator, ChevronUp, Database, History, KeyRound, LayoutDashboard, LogOut, Settings, ShieldCheck, ShoppingBag, Truck, Users, Warehouse
} from 'lucide-react';
import {
  apiGet,
  AuthUser,
  canDo,
  clearAuthToken,
  getAuthToken,
  getDefaultTabForUser,
  NavIntent,
  normalizeRole,
  PrintDoc,
  ROLE_META,
} from './api';
import { useI18n } from './i18n';
import LoginScreen from './components/LoginScreen';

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

const NAV_ITEMS = [
  { id: 'dashboard', group: 'overview', labelVi: 'Tổng quan', labelEn: 'Dashboard', shortVi: 'Tổng quan', shortEn: 'Home', icon: LayoutDashboard },
  { id: 'sales', group: 'sales', labelVi: 'Sales & Insight', labelEn: 'Sales & Insight', shortVi: 'Sales', shortEn: 'Sales', icon: Users },
  { id: 'orders', group: 'ops', labelVi: 'Điều phối', labelEn: 'Dispatch', shortVi: 'Điều phối', shortEn: 'Dispatch', icon: Truck },
  { id: 'warehouse', group: 'ops', labelVi: 'Kho vận & ERP', labelEn: 'Warehouse & ERP', shortVi: 'Kho', shortEn: 'Warehouse', icon: Warehouse },
  { id: 'delivery3pl', group: 'ops', labelVi: 'Báo cáo 3PL (POS)', labelEn: '3PL Report (POS)', shortVi: '3PL', shortEn: '3PL', icon: BarChart3 },
  { id: 'allowance', group: 'ops', labelVi: 'Phụ cấp KTV', labelEn: 'Tech Allowance', shortVi: 'Phụ cấp', shortEn: 'Allowance', icon: Calculator },
  { id: 'merchandise', group: 'product', labelVi: 'Đặt hàng (PO)', labelEn: 'Merchandise & PO', shortVi: 'Đặt hàng', shortEn: 'PO', icon: ShoppingBag },
  { id: 'master', group: 'product', labelVi: 'Master & HDLR', labelEn: 'Master & Guides', shortVi: 'Master', shortEn: 'Master', icon: BookOpen },
  { id: 'warranty', group: 'quality', labelVi: 'Bảo hành & QC', labelEn: 'Warranty & QC', shortVi: 'Bảo hành', shortEn: 'QC', icon: ShieldCheck },
];

const NAV_GROUPS = [
  { id: 'overview', labelVi: 'Tổng quan', labelEn: 'Overview' },
  { id: 'sales', labelVi: 'Sales & Khách hàng', labelEn: 'Sales & Customer' },
  { id: 'ops', labelVi: 'Vận hành & Logistics', labelEn: 'Operations & Logistics' },
  { id: 'product', labelVi: 'Product & Merchandise', labelEn: 'Product & Merchandise' },
  { id: 'quality', labelVi: 'Chất lượng & Hậu mãi', labelEn: 'QC & After-Sales' },
];

const VALID_TABS = new Set(NAV_ITEMS.map(n => n.id));

function getInitialTab(): string {
  const fromHash = window.location.hash.replace(/^#/, '').trim();
  if (VALID_TABS.has(fromHash)) return fromHash;
  const fromStorage = localStorage.getItem('benom_active_tab') || '';
  if (VALID_TABS.has(fromStorage)) return fromStorage;
  return 'dashboard';
}

export default function App() {
  const { lang, setLang, t } = useI18n();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [dbMode, setDbMode] = useState('local-sqlite');
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [tab, setTabState] = useState<string>(getInitialTab);
  const [navIntent, setNavIntent] = useState<NavIntent | null>(null);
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
    let resolvedTab = nextTab;
    let resolvedIntent = intent;
    if (nextTab === 'warehouse' && (intent?.subTab === 'po' || intent?.openPoId || intent?.prefillNewPo)) {
      resolvedTab = 'merchandise';
      resolvedIntent = { ...intent, subTab: 'orders' };
    } else if (nextTab === 'delivery3pl' && intent?.subTab === 'quote') {
      resolvedTab = 'orders';
      resolvedIntent = { ...intent, subTab: 'quote' };
    }
    if (!VALID_TABS.has(resolvedTab)) return;
    if (user && !canDo(user, resolvedTab, 'view')) {
      showToast(t('Tài khoản của bạn chưa được cấp quyền truy cập phân hệ này.', 'Your account does not have access to this module.'), 'err');
      return;
    }
    setTabState(resolvedTab);
    localStorage.setItem('benom_active_tab', resolvedTab);
    if (window.location.hash !== `#${resolvedTab}`) {
      window.history.replaceState(null, '', `#${resolvedTab}`);
    }
    if (resolvedIntent) {
      setNavIntent({ ...resolvedIntent, nonce: Date.now() + Math.random() });
    } else {
      setNavIntent(null);
    }
  };

  const setTab = (nextTab: string) => navigateTo(nextTab);

  useEffect(() => {
    if (window.location.hash !== `#${tab}`) {
      window.history.replaceState(null, '', `#${tab}`);
    }
    const onHashChange = () => {
      const h = window.location.hash.replace(/^#/, '').trim();
      if (VALID_TABS.has(h)) {
        setTabState(h);
        localStorage.setItem('benom_active_tab', h);
      }
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const refreshMe = async () => {
    const res = await apiGet<{ user: AuthUser; mode: string }>('/api/auth/me', { force: true });
    setUser(res.user);
    setDbMode(res.mode || 'local-sqlite');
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

  // Route guard: redirect automatically if active tab is not permitted for the logged-in user
  useEffect(() => {
    if (!user) return;
    if (!canDo(user, tab, 'view')) {
      const fallback = getDefaultTabForUser(user);
      if (fallback && fallback !== tab) {
        setTabState(fallback);
        localStorage.setItem('benom_active_tab', fallback);
        window.history.replaceState(null, '', `#${fallback}`);
      }
    }
  }, [user, tab]);

  const visibleNavItems = useMemo(
    () => (user ? NAV_ITEMS.filter(n => canDo(user, n.id, 'view')) : []),
    [user]
  );

  const handleLogout = () => {
    clearAuthToken();
    setUser(null);
  };

  if (checkingAuth) {
    return <div className="min-h-screen bg-[#F8F4EC] flex items-center justify-center text-sm text-[#6e5543]">{t('Đang tải benom Operations Hub...', 'Loading benom Operations Hub...')}</div>;
  }

  if (!user) {
    return (
      <LoginScreen
        onSuccess={u => {
          setUser(u);
          const hashTab = window.location.hash.replace(/^#/, '').trim();
          const preferred = hashTab && VALID_TABS.has(hashTab) && canDo(u, hashTab, 'view')
            ? hashTab
            : getDefaultTabForUser(u);
          setTabState(preferred);
          localStorage.setItem('benom_active_tab', preferred);
          window.history.replaceState(null, '', `#${preferred}`);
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
  const homeTab = getDefaultTabForUser(user);

  return (
    <div className="min-h-screen flex bg-[#F8F4EC] text-[#2A1E15]">
      {/* Desktop Sidebar */}
      <aside className="no-print hidden md:flex md:flex-col w-60 bg-[#3B281A] text-[#F8F4EC] shrink-0 sticky top-0 h-screen">
        <div className="px-5 py-5 border-b border-[#563C28] flex items-start justify-between gap-2">
          <button
            type="button"
            onClick={() => setTab(homeTab)}
            title={t('Về Trang chủ', 'Go to Home')}
            className="text-left cursor-pointer hover:opacity-90 transition-opacity"
          >
            <div className="text-3xl font-bold tracking-tight text-[#F8F4EC]">benom</div>
            <div className="text-[11px] text-[#D6BCA5] mt-0.5 uppercase tracking-widest">Operations Hub</div>
          </button>
          <div className="inline-flex rounded-lg bg-[#563C28] p-0.5 text-[10px] font-bold shrink-0 mt-1">
            <button
              type="button"
              onClick={() => setLang('vi')}
              className={`px-1.5 py-0.5 rounded cursor-pointer ${lang === 'vi' ? 'bg-[#F8F4EC] text-[#3B281A]' : 'text-[#D6BCA5]'}`}
            >
              VI
            </button>
            <button
              type="button"
              onClick={() => setLang('en')}
              className={`px-1.5 py-0.5 rounded cursor-pointer ${lang === 'en' ? 'bg-[#F8F4EC] text-[#3B281A]' : 'text-[#D6BCA5]'}`}
            >
              EN
            </button>
          </div>
        </div>

        <nav className="flex-1 p-3 overflow-y-auto space-y-1">
          {NAV_GROUPS.map((grp, gIdx) => {
            const items = visibleNavItems.filter(n => n.group === grp.id);
            if (items.length === 0) return null;
            return (
              <div key={grp.id} className={gIdx > 0 ? 'pt-1' : ''}>
                {grp.id !== 'overview' && (
                  <div className="text-[10px] uppercase tracking-wider text-[#BFA58C]/80 px-3 pt-2.5 pb-1 font-semibold">
                    {lang === 'en' ? grp.labelEn : grp.labelVi}
                  </div>
                )}
                <div className="space-y-1">
                  {items.map(item => {
                    const Icon = item.icon;
                    const active = tab === item.id;
                    return (
                      <button
                        key={item.id}
                        onClick={() => setTab(item.id)}
                        className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-colors cursor-pointer ${
                          active ? 'bg-[#F8F4EC] text-[#3B281A] font-bold shadow-xs' : 'text-[#E6D5C3] hover:bg-[#563C28]'
                        }`}
                      >
                        <Icon className="w-4 h-4 shrink-0" />
                        <span>{lang === 'en' ? item.labelEn : item.labelVi}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </nav>

        <div className="p-4 border-t border-[#563C28] text-[11px] text-[#D6BCA5] space-y-2">
          <div>
            <div className="font-semibold text-[#F8F4EC] truncate">{user.full_name}</div>
            <div className="inline-block mt-1 px-2 py-0.5 rounded bg-[#563C28] text-[#F8F4EC] text-[10px] font-semibold">
              {roleShortBadge}
            </div>
          </div>

          <div
            className="relative"
            onMouseEnter={() => setShowSettingsMenu(true)}
            onMouseLeave={() => setShowSettingsMenu(false)}
          >
            <button
              type="button"
              onClick={() => setShowSettingsMenu(prev => !prev)}
              aria-expanded={showSettingsMenu}
              className={`w-full py-2 px-3 rounded-lg text-xs font-bold flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                isSysAdmin
                  ? 'bg-[#D6BCA5] text-[#3B281A] hover:bg-[#e4d0bc]'
                  : 'bg-[#563C28] text-[#F8F4EC] hover:bg-[#6a4b33]'
              }`}
            >
              <span className="flex items-center gap-1.5">
                <Settings className="w-3.5 h-3.5 shrink-0" />
                <span>{isSysAdmin ? t('Cài đặt & Quản trị', 'Admin & Settings') : t('Cài đặt & Tài khoản', 'Account & Settings')}</span>
              </span>
              <ChevronUp className={`w-3.5 h-3.5 shrink-0 transition-transform duration-150 ${showSettingsMenu ? '' : 'rotate-180'}`} />
            </button>

            {showSettingsMenu && (
              <div className="absolute bottom-full left-0 right-0 pb-2 z-40">
                <div className="bg-[#2C1D13] border border-[#6a4b33] rounded-xl shadow-2xl p-1.5 space-y-1">
                  {canManageUsers && (
                    <button
                      type="button"
                      onClick={() => { setShowSettingsMenu(false); setShowShare(true); }}
                      className="w-full py-2 px-2.5 rounded-lg text-[#F8F4EC] hover:bg-[#563C28] text-xs font-semibold flex items-center gap-2 text-left cursor-pointer"
                    >
                      <Users className="w-3.5 h-3.5 text-[#D6BCA5] shrink-0" />
                      <span>{t('Chia sẻ & Phân quyền', 'Share & Roles')}</span>
                    </button>
                  )}
                  {canViewBackup && (
                    <button
                      type="button"
                      onClick={() => { setShowSettingsMenu(false); setShowBackup(true); }}
                      className="w-full py-2 px-2.5 rounded-lg text-[#F8F4EC] hover:bg-[#563C28] text-xs font-medium flex items-center gap-2 text-left cursor-pointer"
                    >
                      <Database className="w-3.5 h-3.5 text-[#D6BCA5] shrink-0" />
                      <span>{t('Sao lưu & Hệ thống', 'Backup & System')}</span>
                    </button>
                  )}
                  {canViewAudit && (
                    <button
                      type="button"
                      onClick={() => { setShowSettingsMenu(false); setShowAudit(true); }}
                      className="w-full py-2 px-2.5 rounded-lg text-[#F8F4EC] hover:bg-[#563C28] text-xs font-medium flex items-center gap-2 text-left cursor-pointer"
                    >
                      <History className="w-3.5 h-3.5 text-[#D6BCA5] shrink-0" />
                      <span>{t('Nhật ký kiểm toán', 'Audit Logs')}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => { setShowSettingsMenu(false); setShowChangePwd(true); }}
                    className="w-full py-2 px-2.5 rounded-lg text-[#F8F4EC] hover:bg-[#563C28] text-xs font-medium flex items-center gap-2 text-left cursor-pointer"
                  >
                    <KeyRound className="w-3.5 h-3.5 text-[#D6BCA5] shrink-0" />
                    <span>{t('Đổi mật khẩu', 'Change Password')}</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="flex items-center justify-between pt-1 text-[10px] opacity-80">
            <span>{dbMode === 'turso-cloud' ? 'Cloud 24/7 (Turso)' : 'Local SQLite'}</span>
            <button onClick={handleLogout} className="flex items-center gap-1 text-[#F8F4EC] hover:underline cursor-pointer">
              <LogOut className="w-3 h-3" /> {t('Thoát', 'Sign Out')}
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <main className="no-print flex-1 min-w-0 pb-20 md:pb-8">
        {/* Mobile Top Bar */}
        <header className="md:hidden sticky top-0 z-20 bg-[#3B281A] text-[#F8F4EC] px-4 py-3 flex items-center justify-between shadow-sm">
          <button type="button" onClick={() => setTab(homeTab)} className="text-left cursor-pointer">
            <span className="text-xl font-bold tracking-tight">benom</span>
            <span className="text-[10px] text-[#D6BCA5] ml-2">{roleShortBadge}</span>
          </button>
          <div className="flex items-center gap-2">
            <div className="inline-flex rounded bg-[#563C28] p-0.5 text-[10px] font-bold">
              <button type="button" onClick={() => setLang('vi')} className={`px-1.5 py-0.5 rounded cursor-pointer ${lang === 'vi' ? 'bg-[#F8F4EC] text-[#3B281A]' : 'text-[#D6BCA5]'}`}>VI</button>
              <button type="button" onClick={() => setLang('en')} className={`px-1.5 py-0.5 rounded cursor-pointer ${lang === 'en' ? 'bg-[#F8F4EC] text-[#3B281A]' : 'text-[#D6BCA5]'}`}>EN</button>
            </div>
            {canManageUsers && (
              <button onClick={() => setShowShare(true)} className="px-2.5 py-1 rounded bg-[#D6BCA5] text-[#3B281A] text-[11px] font-bold cursor-pointer">
                {t('Chia sẻ', 'Share')}
              </button>
            )}
            {canViewBackup && (
              <button onClick={() => setShowBackup(true)} title={t('Sao lưu & Hệ thống', 'Backup & System')} className="p-1.5 rounded hover:bg-white/10 cursor-pointer">
                <Database className="w-4 h-4" />
              </button>
            )}
            {canViewAudit && (
              <button onClick={() => setShowAudit(true)} title={t('Nhật ký kiểm toán', 'Audit Logs')} className="p-1.5 rounded hover:bg-white/10 cursor-pointer">
                <History className="w-4 h-4" />
              </button>
            )}
            <button onClick={() => setShowChangePwd(true)} title={t('Đổi mật khẩu', 'Change Password')} className="p-1.5 rounded hover:bg-white/10 cursor-pointer">
              <KeyRound className="w-4 h-4" />
            </button>
            <button onClick={handleLogout} title={t('Đăng xuất', 'Sign Out')} className="p-1.5 rounded hover:bg-white/10 cursor-pointer">
              <LogOut className="w-4 h-4" />
            </button>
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

        <div className="max-w-7xl mx-auto p-4 sm:p-6 lg:p-8">
          <Suspense fallback={<ViewFallback />}>
            {tab === 'dashboard' && canDo(user, 'dashboard', 'view') && <DashboardView user={user} onToast={showToast} onNavigate={navigateTo} />}
            {tab === 'sales' && canDo(user, 'sales', 'view') && (
              <SalesView
                user={user}
                onToast={showToast}
                onNavigate={navigateTo}
                navIntent={tab === 'sales' ? navIntent : null}
                onConsumeIntent={() => setNavIntent(null)}
              />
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
          </Suspense>
        </div>
      </main>

      {/* Mobile Bottom Navigation */}
      <nav className="no-print md:hidden fixed bottom-0 inset-x-0 z-30 bg-[#3B281A] text-[#E6D5C3] border-t border-[#563C28] flex overflow-x-auto">
        {visibleNavItems.map(item => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => setTab(item.id)}
              className={`flex-1 min-w-[66px] py-2.5 px-1 flex flex-col items-center justify-center gap-0.5 text-[10px] cursor-pointer shrink-0 ${
                active ? 'text-[#F8F4EC] bg-[#563C28] font-bold' : 'opacity-80'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span className="truncate max-w-[60px]">{lang === 'en' ? item.shortEn : item.shortVi}</span>
            </button>
          );
        })}
      </nav>

      {/* Toast Notification */}
      {toast && (
        <div className={`no-print fixed bottom-20 md:bottom-6 right-4 z-50 px-4 py-3 rounded-xl shadow-xl text-xs font-semibold text-white max-w-sm ${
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
