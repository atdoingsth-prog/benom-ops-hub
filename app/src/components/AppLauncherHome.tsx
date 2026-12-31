import React, { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Calculator, ChevronDown, RefreshCw, Truck, UploadCloud, UserPlus, X, Zap } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { AuthUser, canDo, invalidateApiCache, NavIntent } from '../api';
import { useI18n } from '../i18n';
import type { DashboardCsvType } from './DashboardCsvUploadModal';

const DashboardCsvUploadModal = lazy(() => import('./DashboardCsvUploadModal'));
const HomeSalesQuickModal = lazy(() => import('./HomeSalesQuickModal'));

export interface RibbonSubItem {
  id: string;
  labelVi: string;
  labelEn: string;
  icon: LucideIcon;
  toneClass: string;
  href?: string;
  onSelect: () => void;
}

export interface LauncherBoxItem {
  id: string;
  labelVi: string;
  labelEn: string;
  subtitleVi?: string;
  subtitleEn?: string;
  icon: LucideIcon;
  toneClass: string;
  href?: string;
  children?: RibbonSubItem[];
}

function isModifiedClick(e: React.MouseEvent): boolean {
  return e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0;
}

interface Props {
  items: LauncherBoxItem[];
  user: AuthUser;
  userName: string;
  onSelect: (id: string) => void;
  onToast: (msg: string, tone?: 'ok' | 'err') => void;
  onNavigate?: (tab: string, intent?: NavIntent) => void;
}

function getVnTodayLabel(lang: string) {
  const now = new Date();
  const fmt = new Intl.DateTimeFormat(lang === 'en' ? 'en-US' : 'vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
  const parts = fmt.formatToParts(now);
  const weekday = parts.find(p => p.type === 'weekday')?.value || '';
  const day = parts.find(p => p.type === 'day')?.value || '';
  const month = parts.find(p => p.type === 'month')?.value || '';
  const year = parts.find(p => p.type === 'year')?.value || '';
  return `${weekday}, ${day}/${month}/${year}`;
}

export default function AppLauncherHome({ items, user, userName, onSelect, onToast, onNavigate }: Props) {
  const { lang, t } = useI18n();
  const [openRibbonId, setOpenRibbonId] = useState<string | null>(null);
  const [salesRibbonOpen, setSalesRibbonOpen] = useState(false);
  const [csvModalType, setCsvModalType] = useState<DashboardCsvType | null>(null);
  const [salesQuickOpen, setSalesQuickOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const closeTimerRef = useRef<number | null>(null);

  const salesQuickItems = useMemo(() => {
    const list: Array<{
      id: string;
      labelVi: string;
      labelEn: string;
      descVi: string;
      descEn: string;
      icon: LucideIcon;
      toneClass: string;
      href?: string;
      onSelect: () => void;
    }> = [];

    if (canDo(user, 'sales', 'view') || canDo(user, 'membership', 'view') || canDo(user, 'orders', 'view')) {
      list.push({
        id: 'sales_quick:customers',
        labelVi: 'Khách hàng & Đơn POS',
        labelEn: 'Customers & POS Orders',
        descVi: 'Gắn KH / Internal vào Transaction, đồng bộ Membership & Shipments',
        descEn: 'Assign Customer / Internal to Transactions, sync Membership & Shipments',
        icon: UserPlus,
        toneClass: 'bg-[#E8F1EC] text-[#234E36]',
        onSelect: () => setSalesQuickOpen(true),
      });
    }
    if (canDo(user, 'quote', 'view')) {
      list.push({
        id: 'sales_quick:quote',
        labelVi: 'Báo giá Ship & Lắp đặt',
        labelEn: 'Shipping & Install Quote',
        descVi: 'Tính cước 247 / Sagawa / Toàn Nhất / Ahamove & phí lắp đặt',
        descEn: 'Calculate 3PL carrier tariffs & installation fees',
        icon: Calculator,
        toneClass: 'bg-[#F1EAF5] text-[#5D3573]',
        href: '#quote',
        onSelect: () => onNavigate?.('quote'),
      });
    }
    if (canDo(user, 'orders', 'view') || canDo(user, 'delivery3pl', 'view')) {
      list.push({
        id: 'sales_quick:shipments',
        labelVi: 'Shipments Tracking & 3PL',
        labelEn: 'Shipments Tracking & 3PL',
        descVi: 'Theo dõi đơn giao lắp, mã vận đơn 3PL, biên bản & Bảo hành',
        descEn: 'Track delivery & install orders, 3PL AWB, handovers & Warranty',
        icon: Truck,
        toneClass: 'bg-[#E6F2F4] text-[#1D5B6B]',
        href: '#orders?sub=orders',
        onSelect: () => onNavigate?.('orders', { subTab: 'orders' }),
      });
    }
    return list;
  }, [user, onNavigate]);

  const todayLabel = useMemo(() => getVnTodayLabel(lang), [lang]);
  const activeRibbonItem = useMemo(
    () => items.find(i => i.id === openRibbonId && i.children && i.children.length > 0) || null,
    [items, openRibbonId]
  );

  const cancelCloseTimer = () => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  const scheduleClose = (delayMs = 260) => {
    cancelCloseTimer();
    closeTimerRef.current = window.setTimeout(() => {
      setOpenRibbonId(null);
      closeTimerRef.current = null;
    }, delayMs);
  };

  useEffect(() => {
    return () => cancelCloseTimer();
  }, []);

  useEffect(() => {
    if (!openRibbonId && !salesRibbonOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        cancelCloseTimer();
        setOpenRibbonId(null);
        setSalesRibbonOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [openRibbonId, salesRibbonOpen]);

  const handleTileHover = (item: LauncherBoxItem) => {
    cancelCloseTimer();
    if (salesRibbonOpen) setSalesRibbonOpen(false);
    if (item.children && item.children.length > 0) {
      setOpenRibbonId(item.id);
    } else {
      setOpenRibbonId(null);
    }
  };

  const handleTileClick = (item: LauncherBoxItem) => {
    cancelCloseTimer();
    if (item.children && item.children.length > 0) {
      // Touch / click fallback toggles the ribbon
      setOpenRibbonId(prev => (prev === item.id ? null : item.id));
    } else {
      setOpenRibbonId(null);
      onSelect(item.id);
    }
  };

  return (
    <div
      className="benom-warm-atmosphere relative min-h-[calc(100vh-52px)] w-full flex flex-col"
      onClick={() => {
        if (openRibbonId) {
          cancelCloseTimer();
          setOpenRibbonId(null);
        }
        if (salesRibbonOpen) setSalesRibbonOpen(false);
      }}
    >
      {/* Fixed-overlay Hover Top Icon Ribbon — zero layout shift when hovering across modules */}
      {activeRibbonItem && (
        <div
          key={activeRibbonItem.id}
          className="fixed top-[52px] left-0 right-0 z-20 bg-[#FFFDF9]/96 backdrop-blur-md border-b border-[#E6DDD1] shadow-[0_16px_38px_-14px_rgba(59,40,26,0.2)] animate-benom-ribbon"
          onMouseEnter={cancelCloseTimer}
          onMouseLeave={() => scheduleClose(220)}
          onClick={e => e.stopPropagation()}
        >
          <div className="max-w-[1200px] mx-auto px-4 sm:px-8 py-3.5">
            <div className="flex items-center justify-between mb-2.5">
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-extrabold uppercase tracking-wider text-[#3B281A]">
                  {lang === 'en' ? activeRibbonItem.labelEn : activeRibbonItem.labelVi}
                </span>
                <span className="text-[11px] text-[#C5B097]">•</span>
                <span className="text-[11px] text-[#8C7A6B]">
                  {t('Chọn nhanh phân hệ bên dưới', 'Select a workspace below')}
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  cancelCloseTimer();
                  setOpenRibbonId(null);
                }}
                className="p-1 rounded-lg text-[#8C7A6B] hover:text-[#3B281A] hover:bg-[#F3ECE1] transition-colors cursor-pointer"
                title={t('Đóng thanh chọn nhanh (Esc)', 'Close ribbon (Esc)')}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-wrap items-start gap-2 sm:gap-4">
              {activeRibbonItem.children!.map(sub => {
                const SubIcon = sub.icon;
                const inner = (
                  <>
                    <div
                      className={`w-11 h-11 rounded-2xl flex items-center justify-center transition-transform duration-150 group-hover:-translate-y-0.5 group-hover:shadow-sm ${sub.toneClass}`}
                    >
                      <SubIcon className="w-5 h-5" strokeWidth={1.9} />
                    </div>
                    <span className="mt-2 text-[11px] sm:text-xs font-bold text-[#3B281A] leading-tight line-clamp-2 group-hover:text-[#563C28]">
                      {lang === 'en' ? sub.labelEn : sub.labelVi}
                    </span>
                  </>
                );
                const cls = "group flex flex-col items-center text-center w-[96px] sm:w-[114px] py-2 px-2 rounded-2xl hover:bg-[#F8F4EC] border border-transparent hover:border-[#E6DDD1] transition-all duration-150 cursor-pointer";
                return sub.href ? (
                  <a
                    key={sub.id}
                    href={sub.href}
                    onClick={e => {
                      if (isModifiedClick(e)) return;
                      e.preventDefault();
                      cancelCloseTimer();
                      setOpenRibbonId(null);
                      sub.onSelect();
                    }}
                    className={cls}
                  >
                    {inner}
                  </a>
                ) : (
                  <button
                    key={sub.id}
                    type="button"
                    onClick={() => {
                      cancelCloseTimer();
                      setOpenRibbonId(null);
                      sub.onSelect();
                    }}
                    className={cls}
                  >
                    {inner}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Center Floating Dock */}
      <div className="flex-1 flex flex-col items-center justify-center px-4 sm:px-6 py-10 sm:py-14">
        <div className="w-full max-w-[1240px] flex flex-col items-center">
          {/* Calm Minimal Greeting */}
          <div
            className={`text-center mb-9 sm:mb-12 space-y-1.5 transition-opacity duration-200 ${
              activeRibbonItem ? 'opacity-40' : 'opacity-100'
            }`}
          >
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#FFFDF9]/80 border border-[#E6DDD1] text-[11px] font-semibold text-[#7A6656] mb-1">
              <span>{todayLabel}</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-[#3B281A]">
              {t(`Xin chào, ${userName}`, `Welcome back, ${userName}`)}
            </h1>
            <p className="text-xs sm:text-sm text-[#8C7A6B]">
              {t(
                'Rê chuột vào phòng ban để hiện nhanh các phân hệ con hoặc nhấn Ctrl+K để tìm kiếm.',
                'Hover a department to reveal its workspaces or press Ctrl+K to jump anywhere.'
              )}
            </p>
          </div>

          {/* Floating Squircle Tiles — balanced single-row desktop dock (7 modules) & centered wrap on tablet/mobile */}
          <div
            className="flex flex-wrap items-stretch justify-center gap-3.5 sm:gap-4 w-full"
            onMouseLeave={() => {
              if (openRibbonId) scheduleClose(280);
            }}
          >
            {items.map(item => {
              const Icon = item.icon;
              const isExpanded = openRibbonId === item.id;
              const isDimmed = Boolean(activeRibbonItem && !isExpanded);
              const hasRibbon = Boolean(item.children && item.children.length > 0);
              return (
                <a
                  key={item.id}
                  href={item.href || `#${item.id}`}
                  onMouseEnter={() => handleTileHover(item)}
                  onClick={e => {
                    e.stopPropagation();
                    if (isModifiedClick(e)) return;
                    e.preventDefault();
                    handleTileClick(item);
                  }}
                  title={lang === 'en' ? item.subtitleEn : item.subtitleVi}
                  className={`group relative w-[144px] sm:w-[154px] aspect-square bg-[#FFFDF9] rounded-[26px] border flex flex-col items-center justify-center p-4 text-center transition-all duration-200 cursor-pointer focus:outline-none ${
                    isExpanded
                      ? 'border-[#3B281A] ring-4 ring-[#3B281A]/10 shadow-[0_18px_36px_-12px_rgba(59,40,26,0.24)] -translate-y-1.5 opacity-100'
                      : isDimmed
                        ? 'border-[#E6DDD1] opacity-55 scale-[0.98] hover:opacity-100'
                        : 'border-[#E6DDD1] shadow-[0_10px_26px_-12px_rgba(59,40,26,0.14)] hover:border-[#C9B39B] hover:-translate-y-1.5 hover:shadow-[0_20px_36px_-14px_rgba(59,40,26,0.22)] active:scale-[0.98]'
                  }`}
                >
                  <div
                    className={`w-[62px] h-[62px] rounded-2xl flex items-center justify-center transition-transform duration-200 group-hover:scale-105 ${item.toneClass}`}
                  >
                    <Icon className="w-7 h-7" strokeWidth={1.85} />
                  </div>

                  <span className="mt-3.5 text-[13px] font-bold text-[#3B281A] leading-tight group-hover:text-[#563C28]">
                    {lang === 'en' ? item.labelEn : item.labelVi}
                  </span>

                  {hasRibbon && (
                    <span
                      className={`mt-1 inline-flex items-center gap-0.5 text-[10px] font-semibold transition-colors ${
                        isExpanded ? 'text-[#3B281A]' : 'text-[#9C8B7A] group-hover:text-[#563C28]'
                      }`}
                    >
                      <span>{item.children!.length} {t('mục', 'apps')}</span>
                      <ChevronDown className={`w-3 h-3 transition-transform ${isExpanded ? 'rotate-180' : ''}`} />
                    </span>
                  )}
                </a>
              );
            })}
          </div>
        </div>
      </div>

      {/* Floating Right-Middle Quick Actions on Home (Sales Quick Icon Ribbon + Nạp CSV + Làm mới) */}
      <div
        className="fixed right-2.5 top-1/2 -translate-y-1/2 z-40 flex flex-col gap-1.5"
        onClick={e => e.stopPropagation()}
      >
        {salesQuickItems.length > 0 && (
          <button
            type="button"
            onClick={() => {
              cancelCloseTimer();
              setOpenRibbonId(null);
              setSalesRibbonOpen(v => !v);
            }}
            title={t(
              'Thao tác nhanh cho Sales Team: Khách hàng & Đơn POS • Báo giá Ship & Lắp đặt • Shipments & 3PL',
              'Sales Team Quick Ribbon: Customers & POS • Shipping Quote • Shipments & 3PL'
            )}
            className={`relative w-16 px-1.5 py-2 rounded-xl shadow-lg border backdrop-blur-xs flex flex-col items-center justify-center gap-0.5 transition-all cursor-pointer ${
              salesRibbonOpen
                ? 'bg-[#1b3d2a] text-white border-[#E5C9A8] ring-4 ring-[#234E36]/25 scale-105'
                : 'bg-[#234E36]/95 hover:bg-[#1b3d2a] text-white border-white/15 opacity-95 hover:opacity-100 hover:scale-105'
            }`}
          >
            <span className="absolute -top-1.5 -left-1.5 w-4 h-4 rounded-full bg-[#C97B35] text-white text-[9px] font-extrabold flex items-center justify-center shadow">
              {salesQuickItems.length}
            </span>
            <Zap className="w-4 h-4" />
            <span className="text-[9px] font-extrabold leading-tight text-center">{t('Sales', 'Sales')}</span>
          </button>
        )}
        <button
          type="button"
          onClick={() => { setSalesRibbonOpen(false); setCsvModalType('transaction'); }}
          title={t(
            'Nạp CSV: Journal Transaction, Transaction_Detail hoặc Inventory 9005/3001',
            'Import CSV: Journal Transaction, Transaction_Detail, or Inventory 9005/3001'
          )}
          className="w-16 px-1.5 py-1.5 rounded-xl bg-[#3B281A]/95 hover:bg-[#563C28] text-white shadow-lg border border-white/15 backdrop-blur-xs flex flex-col items-center justify-center gap-0.5 transition-all cursor-pointer opacity-95 hover:opacity-100 hover:scale-105"
        >
          <UploadCloud className="w-3.5 h-3.5" />
          <span className="text-[9px] font-bold leading-tight text-center">{t('Nạp CSV', 'CSV')}</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setSalesRibbonOpen(false);
            setRefreshing(true);
            invalidateApiCache();
            onToast(t('Đã làm mới dữ liệu toàn hệ thống!', 'Refreshed system data!'));
            window.setTimeout(() => setRefreshing(false), 450);
          }}
          disabled={refreshing}
          title={t('Làm mới dữ liệu', 'Refresh data')}
          className="w-16 px-1.5 py-1.5 rounded-xl bg-white/95 hover:bg-[#FBF7F0] text-[#3B281A] shadow-lg border border-[#DCCBB6] backdrop-blur-xs flex flex-col items-center justify-center gap-0.5 transition-all cursor-pointer opacity-95 hover:opacity-100 hover:scale-105 disabled:opacity-55"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          <span className="text-[9px] font-bold leading-tight text-center">{t('Làm mới', 'Refresh')}</span>
        </button>
      </div>

      {/* Pop-up Icon Ribbon for Sales Team (3 Quick Modules right on Home screen) */}
      {salesRibbonOpen && salesQuickItems.length > 0 && (
        <div
          className="fixed inset-0 z-30 bg-[#3B281A]/20 backdrop-blur-[1.5px] flex items-center justify-center p-4"
          onClick={() => setSalesRibbonOpen(false)}
        >
          <div
            className="w-full max-w-[680px] bg-[#FFFDF9]/98 backdrop-blur-md rounded-3xl border border-[#DCCBB6] shadow-[0_24px_60px_-16px_rgba(59,40,26,0.32)] p-5 sm:p-6 animate-benom-ribbon"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2 mb-4 pb-3 border-b border-[#EFE6D8]">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-[#234E36] text-white flex items-center justify-center shadow-xs">
                  <Zap className="w-4 h-4" />
                </div>
                <div>
                  <div className="text-sm font-extrabold text-[#3B281A]">
                    {t('Thao tác Nhanh — Sales Team', 'Sales Team Quick Ribbon')}
                  </div>
                  <div className="text-[11px] text-[#7A6656]">
                    {t('Chọn nhanh 1 trong 3 công cụ bán hàng & giao lắp thường dùng nhất', 'Jump straight into your 3 most-used sales & delivery tools')}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSalesRibbonOpen(false)}
                className="p-1.5 rounded-xl text-[#8C7A6B] hover:text-[#3B281A] hover:bg-[#F3ECE1] transition-colors cursor-pointer"
                title={t('Đóng (Esc)', 'Close (Esc)')}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {salesQuickItems.map((item, idx) => {
                const SubIcon = item.icon;
                const inner = (
                  <>
                    <div className="w-full flex items-center justify-between mb-1">
                      <span className="text-[10px] font-bold text-[#9C8B7A] font-mono">0{idx + 1}</span>
                      <span className="text-[10px] font-bold text-[#234E36] opacity-0 group-hover:opacity-100 transition-opacity">
                        {t('Mở →', 'Open →')}
                      </span>
                    </div>
                    <div
                      className={`w-14 h-14 rounded-2xl flex items-center justify-center transition-transform duration-150 group-hover:scale-105 shadow-xs ${item.toneClass}`}
                    >
                      <SubIcon className="w-7 h-7" strokeWidth={1.9} />
                    </div>
                    <span className="mt-3 text-[13px] font-extrabold text-[#3B281A] leading-tight group-hover:text-[#234E36]">
                      {lang === 'en' ? item.labelEn : item.labelVi}
                    </span>
                    <span className="mt-1 text-[11px] text-[#7A6656] leading-snug line-clamp-2">
                      {lang === 'en' ? item.descEn : item.descVi}
                    </span>
                  </>
                );
                const cls = "group flex flex-col items-center text-center p-4 rounded-2xl bg-white hover:bg-[#FAF7F2] border border-[#E6DDD1] hover:border-[#3B281A] hover:-translate-y-0.5 hover:shadow-md transition-all duration-150 cursor-pointer";
                return item.href ? (
                  <a
                    key={item.id}
                    href={item.href}
                    onClick={e => {
                      if (isModifiedClick(e)) return;
                      e.preventDefault();
                      setSalesRibbonOpen(false);
                      item.onSelect();
                    }}
                    className={cls}
                  >
                    {inner}
                  </a>
                ) : (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setSalesRibbonOpen(false);
                      item.onSelect();
                    }}
                    className={cls}
                  >
                    {inner}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Lazy Pop-up: Quick Customer & Transaction Hub (2 tabs) */}
      {salesQuickOpen && (
        <Suspense fallback={null}>
          <HomeSalesQuickModal
            user={user}
            onClose={() => setSalesQuickOpen(false)}
            onToast={onToast}
            onNavigate={onNavigate}
          />
        </Suspense>
      )}

      {/* Lazy Pop-up: Quick CSV Upload (identical to Dashboard) */}
      {csvModalType && (
        <Suspense fallback={null}>
          <DashboardCsvUploadModal
            user={user}
            initialType={csvModalType}
            onClose={() => setCsvModalType(null)}
            onSuccess={() => invalidateApiCache()}
            onToast={onToast}
          />
        </Suspense>
      )}
    </div>
  );
}
