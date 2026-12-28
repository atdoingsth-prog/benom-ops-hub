import React, { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle, ArrowUpRight, BarChart3, Calendar, CheckCircle2, ChevronDown, ChevronUp,
  Clock, CreditCard, Download, Layers, Maximize2, Package, Receipt, ShoppingBag, Sparkles,
  TrendingDown, TrendingUp, Users, X,
} from 'lucide-react';
import { apiDownload, apiGet, AuthUser, canDo, fmtNum, fmtVnd, NavIntent } from '../api';
import { useI18n } from '../i18n';
import type { PieDatum } from './SalesOverviewPieChart';
import type { SlipDrillQuery } from './SalesOverviewSlipsModal';
import type { KpiBarMetricKey } from './SalesOverviewKpiBarModal';
import DateRangePicker from './DateRangePicker';

const SalesOverviewPieChart = lazy(() => import('./SalesOverviewPieChart'));
const SalesOverviewSlipsModal = lazy(() => import('./SalesOverviewSlipsModal'));
const SalesOverviewKpiBarModal = lazy(() => import('./SalesOverviewKpiBarModal'));
const SlipDetailModal = lazy(() => import('./SlipDetailModal'));
const AllTransactionsOrdersPanel = lazy(() => import('./AllTransactionsOrdersPanel'));

export interface SharedSalesTimeframe {
  granularity: 'week' | 'month' | 'quarter' | 'year';
  period: string;
  fromDate?: string;
  toDate?: string;
  nonce: number;
}

interface Props {
  user: AuthUser;
  onToast: (msg: string, tone?: 'ok' | 'err') => void;
  onNavigate?: (tab: string, intent?: NavIntent) => void;
  syncTimeframe?: SharedSalesTimeframe | null;
  onTimeframeChange?: (granularity: 'week' | 'month' | 'quarter' | 'year', period: string, fromDate?: string, toDate?: string) => void;
  onJumpToMargin?: (granularity: 'week' | 'month' | 'quarter' | 'year', period: string, fromDate?: string, toDate?: string) => void;
}

type ModalCardKey =
  | 'payments'
  | 'revenue_tiers'
  | 'basket_tiers'
  | 'hour_slots'
  | 'dow'
  | 'layer1_rev'
  | 'layer1_cust'
  | 'staff'
  | 'terminals'
  | 'all_transactions';

const TIER_COLORS = ['#A89888', '#6B8EAD', '#3B7A57', '#224B85', '#B57335', '#7C2D12'];
const BASKET_COLORS = ['#B57335', '#224B85', '#234E36', '#6B4E71'];
const SLOT_COLORS = ['#D4A056', '#234E36', '#224B85', '#8B4A3A', '#4A4E69'];
const DOW_COLORS = ['#7F8C8D', '#5D6D7E', '#34495E', '#224B85', '#234E36', '#B57335', '#A50064'];
const CAT_COLORS = ['#224B85', '#234E36', '#B57335', '#6B4E71', '#0066B3', '#A50064', '#C98A2C', '#4E6E58', '#8B4A3A', '#7A6656'];
const STAFF_COLORS = ['#224B85', '#234E36', '#B57335', '#6B4E71', '#C98A2C', '#0066B3', '#8B4A3A', '#95A5A6'];
const POS_COLORS = ['#224B85', '#234E36', '#B57335', '#6B4E71'];

function fmtCompactVnd(v: number): string {
  const abs = Math.abs(v);
  if (abs >= 1_000_000_000) return `${(v / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${Math.round(v / 1_000)}k`;
  return String(Math.round(v));
}

function DeltaBadge({ val, unit = '%', invert = false }: { val: number | null | undefined; unit?: string; invert?: boolean }) {
  if (val === null || val === undefined || Number.isNaN(val)) return null;
  const good = invert ? val <= 0 : val >= 0;
  const isZero = val === 0;
  const cls = isZero
    ? 'bg-stone-100 text-stone-600'
    : good
      ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
      : 'bg-rose-50 text-rose-800 border border-rose-200';
  return (
    <span className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[10px] font-bold ${cls}`}>
      {!isZero && (val > 0 ? <TrendingUp className="w-2.5 h-2.5" /> : <TrendingDown className="w-2.5 h-2.5" />)}
      {val > 0 ? `+${val}${unit}` : `${val}${unit}`}
    </span>
  );
}

function ChartFallback() {
  return <div className="h-[240px] flex items-center justify-center text-xs text-[#8C7A6B]">...</div>;
}

function MiniBarSparkline({
  points,
  activePeriod,
  comparePeriod,
  barColor,
  mutedColor,
  formatVal,
}: {
  points: Array<{ period: string; value: number }>;
  activePeriod: string;
  comparePeriod: string;
  barColor: string;
  mutedColor: string;
  formatVal: (v: number) => string;
}) {
  const byPeriod = new Map(points.map(p => [p.period, p]));
  const slice: Array<{ period: string; value: number; isActive: boolean }> = [];
  if (comparePeriod && comparePeriod !== activePeriod && byPeriod.has(comparePeriod)) {
    const cp = byPeriod.get(comparePeriod)!;
    slice.push({ period: cp.period, value: cp.value, isActive: false });
  }
  if (activePeriod && byPeriod.has(activePeriod)) {
    const ap = byPeriod.get(activePeriod)!;
    slice.push({ period: ap.period, value: ap.value, isActive: true });
  }
  if (!slice.length) return null;
  const maxVal = Math.max(0.0001, ...slice.map(p => p.value));
  return (
    <div className="mt-2.5 pt-2 border-t border-[#F0E8DC] flex items-end gap-2 h-11">
      {slice.map((p) => {
        const pctH = Math.max(18, Math.round((p.value / maxVal) * 100));
        return (
          <div
            key={p.period}
            title={`${p.period}: ${formatVal(p.value)}`}
            className="flex-1 h-full flex flex-col justify-end items-center gap-0.5"
          >
            <div className="w-full flex-1 flex items-end">
              <div
                className="w-full rounded-t-[4px] transition-all"
                style={{
                  height: `${pctH}%`,
                  backgroundColor: p.isActive ? barColor : mutedColor,
                }}
              />
            </div>
            <span className={`text-[9px] font-mono leading-none ${p.isActive ? 'font-bold text-[#3B281A]' : 'text-[#8C7A6B]'}`}>
              {p.period}
            </span>
          </div>
        );
      })}
    </div>
  );
}

export default function SalesCustomerOverviewPanel({
  user, onToast, onNavigate, syncTimeframe, onTimeframeChange, onJumpToMargin,
}: Props) {
  const { lang, t } = useI18n();
  const canExport = canDo(user, 'sales', 'export');

  const [storeFilter, setStoreFilter] = useState<'ALL' | '3001' | '1001'>('ALL');
  const [granularity, setGranularity] = useState<'week' | 'month' | 'quarter' | 'year'>(syncTimeframe?.granularity || 'month');
  const [period, setPeriod] = useState<string>(syncTimeframe?.period || '');
  const [compare, setCompare] = useState<'prev' | 'yoy' | 'none'>('prev');
  const [fromDate, setFromDate] = useState<string>(syncTimeframe?.fromDate || '');
  const [toDate, setToDate] = useState<string>(syncTimeframe?.toDate || '');
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(false);

  const [tierMetric, setTierMetric] = useState<'revenue' | 'customers'>('revenue');
  const [basketMetric, setBasketMetric] = useState<'customers' | 'revenue'>('customers');
  const [dowMetric, setDowMetric] = useState<'revenue' | 'slips'>('revenue');
  const [catMetric, setCatMetric] = useState<'revenue' | 'customers'>('revenue');
  const [activeCard, setActiveCard] = useState<ModalCardKey | null>(null);
  const [activeKpiChart, setActiveKpiChart] = useState<KpiBarMetricKey | null>(null);
  const [activeInsightIdx, setActiveInsightIdx] = useState<number | null>(null);
  const [showReconcile, setShowReconcile] = useState(false);
  const [showAllStaff, setShowAllStaff] = useState(false);
  const [slipDrill, setSlipDrill] = useState<SlipDrillQuery | null>(null);
  const [detailSlipNo, setDetailSlipNo] = useState<string | null>(null);

  useEffect(() => {
    if (!syncTimeframe?.nonce) return;
    setGranularity(syncTimeframe.granularity);
    setPeriod(syncTimeframe.period || '');
    setFromDate(syncTimeframe.fromDate || '');
    setToDate(syncTimeframe.toDate || '');
  }, [syncTimeframe?.nonce]); // eslint-disable-line react-hooks/exhaustive-deps

  const load = useCallback(async (g = granularity, p = period, c = compare, st = storeFilter, opts?: { silent?: boolean; force?: boolean }) => {
    if (!opts?.silent) setLoading(true);
    try {
      const qs = new URLSearchParams({ granularity: g, compare: c, store: st });
      const effFrom = fromDate || toDate;
      const effTo = toDate || fromDate;
      if (effFrom && effTo && effFrom <= effTo) {
        qs.set('from_date', effFrom);
        qs.set('to_date', effTo);
      } else if (p) {
        qs.set('period', p);
      }
      const res = await apiGet(`/api/sales/overview?${qs.toString()}`, { cacheMs: 120000, force: opts?.force });
      setData(res);
      if (res?.period && !(fromDate && toDate)) {
        onTimeframeChange?.(g, res.period);
      }
    } catch (err: any) {
      onToast(err.message, 'err');
    } finally {
      if (!opts?.silent) setLoading(false);
    }
  }, [granularity, period, compare, storeFilter, fromDate, toDate, onToast, onTimeframeChange]);

  useEffect(() => {
    load(granularity, period, compare, storeFilter);
  }, [granularity, period, compare, storeFilter, fromDate, toDate]); // eslint-disable-line react-hooks/exhaustive-deps

  const openSlips = (filterType: string, filterValue: string, title: string) => {
    const activeP = period || data?.period || '';
    if (!activeP) return;
    setSlipDrill({ store: storeFilter, granularity, period: activeP, filterType, filterValue, title });
  };

  const handleGranularity = (g: 'week' | 'month' | 'quarter' | 'year') => {
    setGranularity(g);
    setPeriod('');
  };

  const handleExport = async () => {
    try {
      const qs = new URLSearchParams({ granularity, compare, store: storeFilter });
      if (period) qs.set('period', period);
      await apiDownload(
        `/api/sales/overview/export?${qs.toString()}`,
        `Benom_Sales_Overview_${storeFilter}_${granularity}_${data?.period || 'latest'}.xlsx`
      );
      onToast(t('Đã xuất báo cáo Excel Tổng quan!', 'Exported Excel Overview report!'));
    } catch (err: any) {
      onToast(err.message, 'err');
    }
  };

  // Pie datasets (memoized)
  const paymentPie: PieDatum[] = useMemo(() => (
    (data?.payments || []).map((p: any) => ({
      key: p.key,
      name: lang === 'en' ? p.labelEn : p.labelVi,
      value: Math.max(0, p.amount),
      sharePct: p.share_pct,
      subText: `${fmtNum(p.slips)} ${t('bill', 'slips')} • AOV ${fmtVnd(p.avg_ticket)}`,
      color: p.color,
    }))
  ), [data?.payments, lang, t]);

  const revenueTierPie: PieDatum[] = useMemo(() => (
    (data?.revenue_tiers || []).map((tr: any, i: number) => ({
      key: tr.key,
      name: lang === 'en' ? tr.labelEn : tr.labelVi,
      value: tierMetric === 'revenue' ? tr.revenue : tr.customers,
      sharePct: tierMetric === 'revenue' ? tr.revenue_share_pct : tr.customer_share_pct,
      subText: tierMetric === 'revenue'
        ? `${fmtNum(tr.customers)} ${t('khách', 'cust')} (${tr.customer_share_pct}%) • AOV ${fmtVnd(tr.aov)}`
        : `${fmtVnd(tr.revenue)} (${tr.revenue_share_pct}%) • ${tr.avg_items} SP/${t('KH', 'cust')}`,
      color: TIER_COLORS[i % TIER_COLORS.length],
    }))
  ), [data?.revenue_tiers, tierMetric, lang, t]);

  const basketTierPie: PieDatum[] = useMemo(() => (
    (data?.basket_tiers || []).map((b: any, i: number) => ({
      key: b.key,
      name: lang === 'en' ? b.labelEn : b.labelVi,
      value: basketMetric === 'customers' ? b.customers : b.revenue,
      sharePct: basketMetric === 'customers' ? b.customer_share_pct : b.revenue_share_pct,
      subText: basketMetric === 'customers'
        ? `${fmtVnd(b.revenue)} (${b.revenue_share_pct}%) • AOV ${fmtVnd(b.aov)}`
        : `${fmtNum(b.customers)} ${t('khách', 'cust')} (${b.customer_share_pct}%)`,
      color: BASKET_COLORS[i % BASKET_COLORS.length],
    }))
  ), [data?.basket_tiers, basketMetric, lang, t]);

  const slotPie: PieDatum[] = useMemo(() => (
    (data?.hour_slots || []).map((s: any, i: number) => ({
      key: s.key,
      name: lang === 'en' ? s.labelEn : s.labelVi,
      value: s.revenue,
      sharePct: s.revenue_share_pct,
      subText: `${fmtNum(s.slips)} ${t('bill', 'slips')} (${s.slips_share_pct}%) • AOV ${fmtVnd(s.aov)}`,
      color: SLOT_COLORS[i % SLOT_COLORS.length],
    }))
  ), [data?.hour_slots, lang, t]);

  const dowPie: PieDatum[] = useMemo(() => (
    (data?.day_of_week || []).map((d: any, i: number) => ({
      key: d.key,
      name: lang === 'en' ? d.labelEn : d.labelVi,
      value: dowMetric === 'revenue' ? d.revenue : d.slips,
      sharePct: dowMetric === 'revenue' ? d.revenue_share_pct : d.slips_share_pct,
      subText: `${fmtNum(d.slips)} ${t('bill', 'slips')} • AOV ${fmtVnd(d.aov)}`,
      color: DOW_COLORS[i % DOW_COLORS.length],
    }))
  ), [data?.day_of_week, dowMetric, lang, t]);

  const categoryRevPie: PieDatum[] = useMemo(() => {
    const cats = data?.categories || [];
    const top = cats.slice(0, 7);
    const rest = cats.slice(7);
    const items: PieDatum[] = top.map((c: any, i: number) => ({
      key: c.layer1,
      name: c.layer1,
      value: c.net_incl,
      sharePct: c.revenue_share_pct,
      subText: `${fmtNum(c.customer)} ${t('KH', 'cust')} • ${fmtNum(c.qty)} SP • CK ${c.discount_rate_pct}%`,
      color: CAT_COLORS[i % CAT_COLORS.length],
    }));
    if (rest.length) {
      const restVal = rest.reduce((s: number, c: any) => s + c.net_incl, 0);
      const restPct = rest.reduce((s: number, c: any) => s + c.revenue_share_pct, 0);
      items.push({
        key: 'OTHER',
        name: t(`Khác (${rest.length} ngành)`, `Other (${rest.length})`),
        value: restVal,
        sharePct: Number(restPct.toFixed(1)),
        color: '#9C8B7A',
      });
    }
    return items;
  }, [data?.categories, t]);

  const categoryCustPie: PieDatum[] = useMemo(() => {
    const cats = [...(data?.categories || [])].sort((a: any, b: any) => b.customer - a.customer);
    const top = cats.slice(0, 7);
    const rest = cats.slice(7);
    const items: PieDatum[] = top.map((c: any, i: number) => ({
      key: c.layer1,
      name: c.layer1,
      value: c.customer,
      sharePct: c.customer_share_pct,
      subText: `${fmtVnd(c.net_incl)} (${c.revenue_share_pct}%) • AOV ${fmtVnd(c.aov)} • UPT ${c.upt}`,
      color: CAT_COLORS[i % CAT_COLORS.length],
    }));
    if (rest.length) {
      const restVal = rest.reduce((s: number, c: any) => s + c.customer, 0);
      const restPct = rest.reduce((s: number, c: any) => s + c.customer_share_pct, 0);
      items.push({
        key: 'OTHER',
        name: t(`Khác (${rest.length} ngành)`, `Other (${rest.length})`),
        value: restVal,
        sharePct: Number(restPct.toFixed(1)),
        color: '#9C8B7A',
      });
    }
    return items;
  }, [data?.categories, t]);

  const staffPie: PieDatum[] = useMemo(() => {
    const list = data?.staff || [];
    const top = list.slice(0, 6);
    const rest = list.slice(6);
    const items: PieDatum[] = top.map((s: any, i: number) => ({
      key: s.name,
      name: s.name,
      value: Math.max(0, s.revenue),
      sharePct: s.revenue_share_pct,
      subText: `${fmtNum(s.sales_slips)} ${t('bill', 'slips')} • AOV ${fmtVnd(s.aov)} • UPT ${s.upt}`,
      color: STAFF_COLORS[i % STAFF_COLORS.length],
    }));
    if (rest.length) {
      const rVal = rest.reduce((sum: number, s: any) => sum + Math.max(0, s.revenue), 0);
      const rPct = rest.reduce((sum: number, s: any) => sum + s.revenue_share_pct, 0);
      items.push({
        key: 'OTHER_STAFF',
        name: t(`Khác (${rest.length} NV)`, `Other (${rest.length})`),
        value: rVal,
        sharePct: Number(rPct.toFixed(1)),
        color: '#95A5A6',
      });
    }
    return items;
  }, [data?.staff, t]);

  const terminalPie: PieDatum[] = useMemo(() => (
    (data?.terminals || []).map((tm: any, i: number) => ({
      key: tm.code,
      name: tm.terminal,
      value: Math.max(0, tm.revenue),
      sharePct: tm.revenue_share_pct,
      subText: `${fmtNum(tm.slips)} ${t('bill', 'slips')} (${tm.slips_share_pct}%) • ${t('Hủy', 'Void')}: ${tm.delete_slips}`,
      color: POS_COLORS[i % POS_COLORS.length],
    }))
  ), [data?.terminals, t]);

  const maxHourlyRev = useMemo(() => Math.max(1, ...(data?.hourly || []).map((h: any) => h.revenue)), [data?.hourly]);

  const k = data?.kpis;
  const periods = [...(data?.available_periods || [])].reverse();
  const visibleStaff = showAllStaff ? (data?.staff || []) : (data?.staff || []).slice(0, 8);

  // Summary headline stats for each compact box
  const topPay = data?.payments?.[0];
  const topTier = [...(data?.revenue_tiers || [])].sort((a: any, b: any) => b.revenue - a.revenue)[0];
  const topBasket = [...(data?.basket_tiers || [])].sort((a: any, b: any) => b.customers - a.customers)[0];
  const topSlot = [...(data?.hour_slots || [])].sort((a: any, b: any) => b.revenue - a.revenue)[0];
  const topDow = [...(data?.day_of_week || [])].sort((a: any, b: any) => b.revenue - a.revenue)[0];
  const topCatRev = data?.categories?.[0];
  const topCatCust = [...(data?.categories || [])].sort((a: any, b: any) => b.customer - a.customer)[0];
  const topStaff = data?.staff?.[0];
  const topPos = data?.terminals?.[0];

  const compactCards: Array<{
    key: ModalCardKey;
    icon: any;
    accent: string;
    title: string;
    headline: string;
    sub: string;
  }> = [
    {
      key: 'payments',
      icon: CreditCard,
      accent: 'from-[#2C64B3] to-[#1A3B6E]',
      title: t('Hình thức Thanh toán', 'Payment Method Mix'),
      headline: topPay ? `${lang === 'en' ? topPay.labelEn : topPay.labelVi} (${topPay.share_pct}%)` : '—',
      sub: `${data?.payments?.length || 0} ${t('loại thanh toán', 'methods')} • ${fmtCompactVnd(k?.payment_total || 0)}`,
    },
    {
      key: 'revenue_tiers',
      icon: Users,
      accent: 'from-[#C97B35] to-[#8F4F1B]',
      title: t('Khách theo Phân khúc DT', 'Customers by Revenue Tier'),
      headline: topTier ? `${lang === 'en' ? topTier.labelEn : topTier.labelVi} (${topTier.revenue_share_pct}%)` : '—',
      sub: `${fmtNum(k?.customers || 0)} ${t('khách', 'cust')} • AOV ${fmtCompactVnd(k?.aov || 0)}`,
    },
    {
      key: 'basket_tiers',
      icon: Package,
      accent: 'from-[#2F6B4A] to-[#1C422D]',
      title: t('Giỏ hàng (Items / Đơn)', 'Basket Size (UPT)'),
      headline: topBasket ? `${lang === 'en' ? topBasket.labelEn : topBasket.labelVi} (${topBasket.customer_share_pct}%)` : '—',
      sub: `UPT ${k?.upt || 0} • ${fmtNum(k?.net_items || 0)} ${t('SP', 'pcs')}`,
    },
    {
      key: 'hour_slots',
      icon: Clock,
      accent: 'from-[#B55D3C] to-[#7D381F]',
      title: t('Khung giờ vàng', 'Peak Time Slots'),
      headline: topSlot ? `${lang === 'en' ? topSlot.labelEn : topSlot.labelVi} (${topSlot.revenue_share_pct}%)` : '—',
      sub: `${fmtNum(topSlot?.slips || 0)} ${t('bill giờ đỉnh', 'peak slips')} • 09h–22h`,
    },
    {
      key: 'dow',
      icon: Calendar,
      accent: 'from-[#2D7A8C] to-[#194E5C]',
      title: t('Ngày trong tuần', 'Day of Week'),
      headline: topDow ? `${lang === 'en' ? topDow.labelEn : topDow.labelVi} (${topDow.revenue_share_pct}%)` : '—',
      sub: `${t('TB/ngày:', 'Avg/day:')} ${fmtCompactVnd(k?.avg_rev_per_day || 0)}`,
    },
    {
      key: 'layer1_rev',
      icon: Layers,
      accent: 'from-[#234E36] to-[#163423]',
      title: t('Ngành hàng Layer 1', 'Layer 1 Category'),
      headline: topCatRev ? `${topCatRev.layer1} (${topCatRev.revenue_share_pct}% DT • ${topCatRev.customer_share_pct}% KH)` : '—',
      sub: `${data?.categories?.length || 0} ${t('ngành', 'cats')} • ${fmtNum(data?.category_totals?.customer || 0)} ${t('lượt KH', 'visits')} • ${data?.layer1_period || '—'}`,
    },
    {
      key: 'terminals',
      icon: Receipt,
      accent: 'from-[#8C5B32] to-[#5C381A]',
      title: t('Tỷ trọng Quầy POS', 'POS Terminal Share'),
      headline: topPos ? `${topPos.terminal} (${topPos.revenue_share_pct}%)` : '—',
      sub: `${data?.terminals?.length || 0} ${t('quầy POS hoạt động', 'active POS terminals')}`,
    },
    {
      key: 'all_transactions',
      icon: ShoppingBag,
      accent: 'from-[#224B85] to-[#17335C]',
      title: t('Toàn bộ Đơn Transaction (Online / Offline)', 'All Transaction Orders (Online / Offline)'),
      headline: `${fmtNum(k?.customers || 0)} ${t('đơn POS', 'orders')} • ${fmtCompactVnd(Math.round((k?.net_sales_incl || 0) / 1.08))}`,
      sub: t('Delivery / Non-Delivery · Kênh bán · NV Sale chăm sóc', 'Delivery / Non-Delivery · Channel · Sales Rep'),
    },
  ];

  const activeInsight = activeInsightIdx !== null ? data?.insights?.[activeInsightIdx] : null;

  return (
    <div className="space-y-4">
      {/* Compact Dropdown Toolbar */}
      <div className="bg-[#FFFDF9] border border-[#E6DAC8] rounded-xl p-3.5 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label={t('Chọn cửa hàng', 'Store Filter')}
            value={storeFilter}
            onChange={(e) => { setStoreFilter(e.target.value as 'ALL' | '3001' | '1001'); setPeriod(''); }}
            className={`text-xs font-bold border rounded-lg px-2.5 py-1.5 cursor-pointer ${
              storeFilter === '1001'
                ? 'bg-[#8F4F1B] border-[#8F4F1B] text-white'
                : storeFilter === '3001'
                  ? 'bg-[#234E36] border-[#234E36] text-white'
                  : 'bg-[#FAF7F2] border-[#DCCBB6] text-[#3B281A]'
            }`}
          >
            <option value="ALL">{t('Tất cả cửa hàng (3001 + 1001)', 'All Stores (3001 + 1001)')}</option>
            <option value="3001">{t('Store 3001 — Parkson LTT', 'Store 3001 — Parkson LTT')}</option>
            <option value="1001">{t('Store 1001 — Aeon BT (POS 20)', 'Store 1001 — Aeon BT (POS 20)')}</option>
          </select>

          <select
            aria-label={t('Chu kỳ phân tích', 'Granularity')}
            value={granularity}
            onChange={(e) => handleGranularity(e.target.value as any)}
            className="text-xs font-bold border border-[#DCCBB6] rounded-lg px-2.5 py-1.5 bg-[#3B281A] text-[#FBF7F0] cursor-pointer"
          >
            <option value="week">{t('Chu kỳ: Tuần', 'Period: Week')}</option>
            <option value="month">{t('Chu kỳ: Tháng', 'Period: Month')}</option>
            <option value="quarter">{t('Chu kỳ: Quý', 'Period: Quarter')}</option>
            <option value="year">{t('Chu kỳ: Năm', 'Period: Year')}</option>
          </select>

          <select
            aria-label={t('Chọn kỳ', 'Select Period')}
            value={period || data?.period || ''}
            onChange={(e) => setPeriod(e.target.value)}
            className="text-xs font-semibold border border-[#DCCBB6] rounded-lg px-2.5 py-1.5 bg-white text-[#3B281A] cursor-pointer"
          >
            {periods.map((p: string) => (
              <option key={p} value={p}>{p}</option>
            ))}
          </select>

          <select
            aria-label={t('So sánh', 'Compare')}
            value={compare}
            onChange={(e) => setCompare(e.target.value as any)}
            className="text-xs font-medium border border-[#DCCBB6] rounded-lg px-2.5 py-1.5 bg-white text-[#563C28] cursor-pointer"
          >
            <option value="prev">{t('So với kỳ trước', 'vs Previous Period')}</option>
            <option value="yoy">{t('So với cùng kỳ năm trước', 'vs YoY')}</option>
            <option value="none">{t('Không so sánh', 'No Compare')}</option>
          </select>

          <DateRangePicker
            fromDate={fromDate}
            toDate={toDate}
            onChange={(f, tDate) => { setFromDate(f); setToDate(tDate); }}
          />

          {data?.compare_period && (
            <span className="text-[11px] font-medium px-2 py-1 rounded-md bg-[#F4ECE0] text-[#563C28]">
              {t('vs', 'vs')} <b>{data.compare_period}</b>
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onJumpToMargin && (data?.period || period || fromDate || toDate) && (
            <button
              type="button"
              onClick={() => onJumpToMargin(granularity, period || data?.period || '', fromDate, toDate)}
              className="px-3 py-1.5 rounded-lg bg-[#F4ECE0] border border-[#DCCBB6] text-[#3B281A] text-xs font-bold flex items-center gap-1 hover:bg-[#EAE0CE] cursor-pointer"
            >
              <TrendingUp className="w-3.5 h-3.5 text-[#234E36]" />
              {t('Giá & Lợi nhuận kỳ này', 'Price & Margin')}
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          )}
          {canExport && (
            <button
              type="button"
              onClick={handleExport}
              className="px-3 py-1.5 rounded-lg bg-[#234E36] text-white text-xs font-semibold flex items-center gap-1.5 hover:bg-[#1b3d2a] cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" /> {t('Xuất Excel', 'Export Excel')}
            </button>
          )}
        </div>
      </div>

      {storeFilter === '1001' && (
        <div className="bg-amber-50/85 border border-amber-200 rounded-xl px-4 py-2 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-2">
          <span>
            <b>Store 1001 — Aeon Mall Bình Tân (Pop-up):</b>{' '}
            {t(
              'Số liệu được tách tự động theo máy POS 20 (NV: BÙI PHẠM THANH XUÂN). Báo cáo Layer 1 Cloud vẫn đang gộp chung tại Store 3001.',
              'Automatically isolated by POS Terminal 20 (Staff: BUI PHAM THANH XUAN). Cloud Layer 1 category report remains merged under Store 3001.'
            )}
          </span>
        </div>
      )}

      {loading && !data && (
        <div className="bg-[#FFFDF9] border border-[#E6DAC8] rounded-xl p-10 text-center text-sm text-[#7A6656]">
          {t('Đang tổng hợp dữ liệu khách hàng & thanh toán...', 'Loading customer & payment analytics...')}
        </div>
      )}

      {k && (
        <>
          {/* 5 Non-Redundant Executive KPI Cards with Mini Bar Charts (Click to open full Bar Chart) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            {/* 1. Bills / Slips */}
            <div
              role="button"
              tabIndex={0}
              onClick={() => setActiveKpiChart('slips')}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') setActiveKpiChart('slips'); }}
              className="text-left bg-[#FFFDF9] border border-[#E6DAC8] hover:border-[#224B85] rounded-xl p-3.5 shadow-sm transition-colors cursor-pointer"
            >
              <div className="flex items-center justify-between text-[11px] font-semibold text-[#7A6656]">
                <span className="flex items-center gap-1" title={t('Nhấp để xem biểu đồ cột xu hướng', 'Click to view column trend chart')}>
                  {t('Bill / GD (Slips)', 'Bills / Slips')}
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); openSlips('all', '', t('Tất cả Hóa đơn bán', 'All Sales Slips')); }}
                    className="px-1.5 py-0.5 rounded bg-blue-50 text-[#224B85] hover:bg-blue-100 text-[9.5px] font-bold inline-flex items-center gap-0.5 cursor-pointer"
                    title={t('Mở danh sách hóa đơn', 'Open slips list')}
                  >
                    Bill <ArrowUpRight className="w-2.5 h-2.5" />
                  </button>
                  <Users className="w-3.5 h-3.5 text-[#224B85]" />
                </div>
              </div>
              <div className="text-xl font-extrabold text-[#3B281A] mt-1 font-mono tabular-nums">{fmtNum(k.customers)}</div>
              <div className="flex items-center justify-between gap-1 mt-1">
                <span className="text-[10px] text-[#7A6656]">{k.avg_orders_per_day}/{t('ngày', 'day')}</span>
                <DeltaBadge val={k.delta?.customers_pct} />
              </div>
              <MiniBarSparkline
                points={(data?.trend || []).map((r: any) => ({ period: r.period, value: Number(r.customers) || 0 }))}
                activePeriod={data?.period || ''}
                comparePeriod={data?.compare_period || ''}
                barColor="#224B85"
                mutedColor="#C5D6EA"
                formatVal={(v) => `${fmtNum(v)} ${t('bill', 'slips')}`}
              />
            </div>

            {/* 2. Net Sale (excl. Tax) */}
            <div
              role="button"
              tabIndex={0}
              onClick={() => setActiveKpiChart('net_sale')}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') setActiveKpiChart('net_sale'); }}
              className="text-left bg-[#FFFDF9] border border-[#E6DAC8] hover:border-[#234E36] rounded-xl p-3.5 shadow-sm transition-colors cursor-pointer"
            >
              <div className="flex items-center justify-between text-[11px] font-semibold text-[#7A6656]">
                <span>{t('Net Sale (excl. Tax)', 'Net Sale (excl. Tax)')}</span>
                <Receipt className="w-3.5 h-3.5 text-[#234E36]" />
              </div>
              <div className="text-xl font-extrabold text-[#234E36] mt-1 font-mono tabular-nums">{fmtCompactVnd(k.net_sales_excl ?? Math.round((k.net_sales_incl || 0) / 1.08))}</div>
              <div className="flex items-center justify-between gap-1 mt-1">
                <span className="text-[10px] text-[#7A6656]">{fmtCompactVnd(k.avg_rev_per_day_excl ?? Math.round((k.avg_rev_per_day || 0) / 1.08))}/{t('ngày', 'day')}</span>
                <DeltaBadge val={k.delta?.net_sales_excl_pct ?? k.delta?.net_sales_incl_pct} />
              </div>
              <MiniBarSparkline
                points={(data?.trend || []).map((r: any) => ({ period: r.period, value: Number(r.net_sales_excl ?? Math.round((r.net_sales_incl || 0) / 1.08)) || 0 }))}
                activePeriod={data?.period || ''}
                comparePeriod={data?.compare_period || ''}
                barColor="#234E36"
                mutedColor="#B9D7C5"
                formatVal={(v) => fmtVnd(v)}
              />
            </div>

            {/* 3. Items / Bill (UPT) */}
            <div
              role="button"
              tabIndex={0}
              onClick={() => setActiveKpiChart('upt')}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') setActiveKpiChart('upt'); }}
              className="text-left bg-[#FFFDF9] border border-[#E6DAC8] hover:border-[#B57335] rounded-xl p-3.5 shadow-sm transition-colors cursor-pointer"
            >
              <div className="flex items-center justify-between text-[11px] font-semibold text-[#7A6656]">
                <span>{t('Items / Bill (UPT)', 'Items / Bill (UPT)')}</span>
                <Package className="w-3.5 h-3.5 text-[#B57335]" />
              </div>
              <div className="text-xl font-extrabold text-[#3B281A] mt-1 font-mono tabular-nums">{k.upt}</div>
              <div className="flex items-center justify-between gap-1 mt-1">
                <span className="text-[10px] text-[#7A6656]">{fmtNum(k.net_items)} {t('SP', 'pcs')}</span>
                <DeltaBadge val={k.delta?.upt_pct} />
              </div>
              <MiniBarSparkline
                points={(data?.trend || []).map((r: any) => ({ period: r.period, value: Number(r.upt) || 0 }))}
                activePeriod={data?.period || ''}
                comparePeriod={data?.compare_period || ''}
                barColor="#B57335"
                mutedColor="#EAD0B5"
                formatVal={(v) => `${Number(v).toFixed(2)} SP/bill`}
              />
            </div>

            {/* 4. DT / Bill (AOV excl.) — unified (removed duplicate ARPC) */}
            <div
              role="button"
              tabIndex={0}
              onClick={() => setActiveKpiChart('aov')}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') setActiveKpiChart('aov'); }}
              className="text-left bg-[#FFFDF9] border border-[#E6DAC8] hover:border-[#6B4E71] rounded-xl p-3.5 shadow-sm transition-colors cursor-pointer"
            >
              <div className="flex items-center justify-between text-[11px] font-semibold text-[#7A6656]">
                <span>{t('DT / Bill (AOV excl.)', 'Rev / Bill (AOV excl.)')}</span>
                <ShoppingBag className="w-3.5 h-3.5 text-[#6B4E71]" />
              </div>
              <div className="text-xl font-extrabold text-[#224B85] mt-1 font-mono tabular-nums">{fmtCompactVnd(k.aov_excl ?? Math.round((k.aov || 0) / 1.08))}</div>
              <div className="flex items-center justify-between gap-1 mt-1">
                <span className="text-[10px] text-[#7A6656] font-mono tabular-nums">
                  {fmtVnd(k.aov_excl ?? Math.round((k.aov || 0) / 1.08))}
                </span>
                <DeltaBadge val={k.delta?.aov_pct} />
              </div>
              <MiniBarSparkline
                points={(data?.trend || []).map((r: any) => ({ period: r.period, value: Number(r.aov_excl ?? Math.round((r.aov || 0) / 1.08)) || 0 }))}
                activePeriod={data?.period || ''}
                comparePeriod={data?.compare_period || ''}
                barColor="#6B4E71"
                mutedColor="#D6C6DA"
                formatVal={(v) => fmtVnd(v)}
              />
            </div>

            {/* 5. Void / Return Rate */}
            <div
              role="button"
              tabIndex={0}
              onClick={() => setActiveKpiChart('void_rate')}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') setActiveKpiChart('void_rate'); }}
              className="text-left bg-[#FFFDF9] border border-[#E6DAC8] hover:border-rose-400 rounded-xl p-3.5 shadow-sm transition-colors cursor-pointer"
            >
              <div className="flex items-center justify-between text-[11px] font-semibold text-[#7A6656]">
                <span>{t('Hủy / Trả', 'Void / Ret')}</span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); openSlips('void_return', '', t('Hóa đơn Hủy (Delete/Offset) & Trả hàng', 'Voided & Returned Slips')); }}
                    className="px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 hover:bg-rose-100 text-[9.5px] font-bold inline-flex items-center gap-0.5 cursor-pointer"
                    title={t('Mở danh sách hóa đơn hủy/trả', 'Open void/return slips')}
                  >
                    Bill <ArrowUpRight className="w-2.5 h-2.5" />
                  </button>
                  <AlertTriangle className="w-3.5 h-3.5 text-rose-600" />
                </div>
              </div>
              <div className="text-xl font-extrabold text-rose-700 mt-1 font-mono tabular-nums">{k.delete_rate_slip_pct}%</div>
              <div className="flex items-center justify-between gap-1 mt-1">
                <span className="text-[10px] text-[#7A6656]">
                  {k.delete_slips} {t('hủy', 'void')} • {k.return_slips} {t('trả', 'ret')}
                </span>
                <DeltaBadge val={k.delta?.delete_rate_pp} unit="pp" invert />
              </div>
              <MiniBarSparkline
                points={(data?.trend || []).map((r: any) => ({ period: r.period, value: Number(r.delete_rate_slip_pct) || 0 }))}
                activePeriod={data?.period || ''}
                comparePeriod={data?.compare_period || ''}
                barColor="#BE123C"
                mutedColor="#F5C2CE"
                formatVal={(v) => `${Number(v).toFixed(2)}%`}
              />
            </div>
          </div>

          {/* 4 Collapsed Executive Role Insight Boxes (Click to Pop-Up) */}
          {!!data?.insights?.length && (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
              {data.insights.map((ins: any, idx: number) => {
                const toneCls =
                  ins.tone === 'blue' ? 'bg-blue-50/80 border-blue-200 text-[#1B3A68] hover:border-blue-400'
                  : ins.tone === 'emerald' ? 'bg-emerald-50/80 border-emerald-200 text-[#1D422E] hover:border-emerald-400'
                  : ins.tone === 'amber' ? 'bg-amber-50/80 border-amber-200 text-[#6F4213] hover:border-amber-400'
                  : ins.tone === 'rose' ? 'bg-rose-50/80 border-rose-200 text-rose-900 hover:border-rose-400'
                  : 'bg-stone-50 border-stone-200 text-stone-800 hover:border-stone-400';
                return (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => setActiveInsightIdx(idx)}
                    className={`border rounded-xl px-3.5 py-2.5 text-left transition-all cursor-pointer flex items-center justify-between gap-2 ${toneCls}`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-wider opacity-85">
                        <Sparkles className="w-3 h-3 shrink-0" /> {ins.role}
                      </div>
                      <div className="text-xs font-bold truncate mt-0.5">
                        {lang === 'en' ? ins.titleEn : ins.titleVi}
                      </div>
                    </div>
                    <Maximize2 className="w-3.5 h-3.5 shrink-0 opacity-60" />
                  </button>
                );
              })}
            </div>
          )}

          {/* 9 Compact Interactive Chart Boxes (Unified benom hub 3.0 Soft Warm Surface) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {compactCards.map((card, idx) => {
              const Icon = card.icon;
              const softTones = [
                'bg-[#E8EFF8] text-[#224B85]',
                'bg-[#E8F1EC] text-[#234E36]',
                'bg-[#F8ECE0] text-[#9E5619]',
                'bg-[#F1EAF5] text-[#5D3573]',
                'bg-[#E6F2F4] text-[#1D5B6B]',
                'bg-[#F5EBD8] text-[#7A4B1E]',
                'bg-[#F8E7E6] text-[#9A2B26]',
                'bg-[#EFE8DF] text-[#3B281A]',
                'bg-[#F5E8E2] text-[#8F3F24]',
              ];
              const softCls = softTones[idx % softTones.length];
              return (
                <button
                  key={card.key}
                  type="button"
                  onClick={() => setActiveCard(card.key)}
                  className="group bg-[#FFFDF9] border border-[#E6DDD1] hover:border-[#C9B39B] rounded-[22px] p-4 shadow-[0_8px_22px_-12px_rgba(59,40,26,0.14)] hover:shadow-[0_16px_30px_-14px_rgba(59,40,26,0.2)] hover:-translate-y-0.5 transition-all text-left flex items-center gap-3.5 cursor-pointer"
                >
                  <div className={`w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform ${softCls}`}>
                    <Icon className="w-5 h-5" strokeWidth={1.9} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-xs font-extrabold text-[#3B281A] group-hover:text-[#224B85] transition-colors truncate">
                        {card.title}
                      </span>
                      <Maximize2 className="w-3.5 h-3.5 text-[#A89888] group-hover:text-[#224B85] shrink-0" />
                    </div>
                    <div className="text-[13px] font-bold text-[#234E36] truncate mt-0.5">{card.headline}</div>
                    <div className="text-[11px] text-[#7A6656] truncate mt-0.5">{card.sub}</div>
                  </div>
                </button>
              );
            })}
          </div>

          {/* 15-Month Reconciliation Table (Collapsible) */}
          <div className="bg-[#FFFDF9] border border-[#E6DAC8] rounded-xl shadow-sm overflow-hidden">
            <button
              type="button"
              onClick={() => setShowReconcile(v => !v)}
              className="w-full px-4 py-3 flex items-center justify-between hover:bg-[#FBF7F0] cursor-pointer text-left"
            >
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-[#234E36]" />
                <div>
                  <div className="text-sm font-extrabold text-[#3B281A]">
                    {t('Đối soát Doanh thu Tháng Hệ thống (POS Receipts vs Layer 1)', 'System Monthly Revenue Reconciliation (POS vs Layer 1)')}
                  </div>
                  <div className="text-[11px] text-[#7A6656]">
                    {t(`${data?.monthly_reconciliation?.length || 0} tháng liên tục đã đồng bộ`, `${data?.monthly_reconciliation?.length || 0} consecutive months synced`)}
                  </div>
                </div>
              </div>
              {showReconcile ? <ChevronUp className="w-4 h-4 text-[#7A6656]" /> : <ChevronDown className="w-4 h-4 text-[#7A6656]" />}
            </button>
            {showReconcile && (
              <div className="px-4 pb-4 overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-[#E6DAC8] text-[#7A6656] text-[10px] uppercase">
                      <th className="text-left py-2">{t('Tháng', 'Month')}</th>
                      <th className="text-right py-2">POS Slips</th>
                      <th className="text-right py-2">POS Items</th>
                      <th className="text-right py-2">Net Sale (excl. Tax)</th>
                      <th className="text-right py-2">AOV (excl.)</th>
                      <th className="text-right py-2">UPT</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(data?.monthly_reconciliation || []).map((m: any) => (
                      <tr key={m.month} className="border-b border-[#F3ECE0] hover:bg-[#FBF7F0]">
                        <td className="py-1.5 font-mono font-bold text-[#3B281A]">{m.month}</td>
                        <td className="py-1.5 text-right font-mono">
                          <div>{fmtNum(m.pos_slips)}</div>
                          {m.delta_slips_pct !== null && m.delta_slips_pct !== undefined && <DeltaBadge val={m.delta_slips_pct} />}
                        </td>
                        <td className="py-1.5 text-right font-mono">
                          <div>{fmtNum(m.pos_items)}</div>
                          {m.delta_items_pct !== null && m.delta_items_pct !== undefined && <DeltaBadge val={m.delta_items_pct} />}
                        </td>
                        <td className="py-1.5 text-right font-mono font-bold text-[#234E36]">
                          <div>{fmtVnd(m.pos_excl ?? Math.round((m.pos_incl || 0) / 1.08))}</div>
                          {m.delta_excl_pct !== null && m.delta_excl_pct !== undefined && <DeltaBadge val={m.delta_excl_pct} />}
                        </td>
                        <td className="py-1.5 text-right font-mono">
                          <div>{fmtCompactVnd(m.pos_aov_excl ?? Math.round((m.pos_aov || 0) / 1.08))}</div>
                          {m.delta_aov_pct !== null && m.delta_aov_pct !== undefined && <DeltaBadge val={m.delta_aov_pct} />}
                        </td>
                        <td className="py-1.5 text-right font-mono">
                          <div>{m.pos_upt}</div>
                          {m.delta_upt_pct !== null && m.delta_upt_pct !== undefined && <DeltaBadge val={m.delta_upt_pct} />}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {/* Pop-Up Modal for Role Insight Detail */}
      {activeInsight && (
        <div className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[1px] flex items-center justify-center p-4" onClick={() => setActiveInsightIdx(null)}>
          <div className="bg-[#FFFDF9] border border-[#DCCBB6] rounded-2xl shadow-2xl w-full max-w-lg p-5 space-y-3" onClick={e => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-[#224B85]">
                <Sparkles className="w-4 h-4" /> {activeInsight.role}
              </div>
              <button type="button" onClick={() => setActiveInsightIdx(null)} className="p-1 rounded-lg hover:bg-[#EFE6D8] cursor-pointer">
                <X className="w-4 h-4 text-[#6A5646]" />
              </button>
            </div>
            <h3 className="text-base font-extrabold text-[#3B281A]">
              {lang === 'en' ? activeInsight.titleEn : activeInsight.titleVi}
            </h3>
            <p className="text-xs sm:text-sm text-[#563C28] leading-relaxed">
              {lang === 'en' ? activeInsight.detailEn : activeInsight.detailVi}
            </p>
          </div>
        </div>
      )}

      {/* Pop-Up Modal for Selected Chart & Breakdown Table */}
      {activeCard && k && (
        <div className="fixed inset-0 z-40 bg-black/50 backdrop-blur-[1px] flex items-center justify-center p-3 sm:p-5" onClick={() => setActiveCard(null)}>
          <div
            className={`bg-[#FFFDF9] border border-[#DCCBB6] rounded-2xl shadow-2xl w-full ${activeCard === 'all_transactions' ? 'max-w-6xl' : 'max-w-4xl'} max-h-[88vh] flex flex-col overflow-hidden`}
            onClick={e => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="px-5 py-3.5 border-b border-[#E6DAC8] bg-[#FBF7F0] flex items-center justify-between gap-3">
              <div>
                <h3 className="text-sm sm:text-base font-extrabold text-[#3B281A]">
                  {compactCards.find(c => c.key === activeCard)?.title}
                </h3>
                <p className="text-[11px] text-[#7A6656]">
                  {t('Kỳ:', 'Period:')} <b>{data?.period}</b> • {t('Rê chuột để nổi miếng bánh • Click miếng bánh để xem danh sách POS Slips', 'Hover slice to elevate • Click slice to inspect POS Slips')}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {activeCard === 'revenue_tiers' && (
                  <select value={tierMetric} onChange={e => setTierMetric(e.target.value as any)} className="text-xs font-bold border border-[#DCCBB6] rounded-lg px-2 py-1 bg-white text-[#3B281A] cursor-pointer">
                    <option value="revenue">% {t('Doanh thu', 'Revenue')}</option>
                    <option value="customers">% {t('Khách hàng', 'Customers')}</option>
                  </select>
                )}
                {activeCard === 'basket_tiers' && (
                  <select value={basketMetric} onChange={e => setBasketMetric(e.target.value as any)} className="text-xs font-bold border border-[#DCCBB6] rounded-lg px-2 py-1 bg-white text-[#3B281A] cursor-pointer">
                    <option value="customers">% {t('Khách hàng', 'Customers')}</option>
                    <option value="revenue">% {t('Doanh thu', 'Revenue')}</option>
                  </select>
                )}
                {activeCard === 'dow' && (
                  <select value={dowMetric} onChange={e => setDowMetric(e.target.value as any)} className="text-xs font-bold border border-[#DCCBB6] rounded-lg px-2 py-1 bg-white text-[#3B281A] cursor-pointer">
                    <option value="revenue">% {t('Doanh thu', 'Revenue')}</option>
                    <option value="slips">% {t('Số Bill', 'Slips')}</option>
                  </select>
                )}
                {(activeCard === 'layer1_rev' || activeCard === 'layer1_cust') && (
                  <select value={catMetric} onChange={e => setCatMetric(e.target.value as any)} className="text-xs font-bold border border-[#DCCBB6] rounded-lg px-2 py-1 bg-white text-[#3B281A] cursor-pointer">
                    <option value="revenue">% {t('Doanh thu', 'Revenue')}</option>
                    <option value="customers">% {t('Số Bill / KH', 'Slips / Cust')}</option>
                  </select>
                )}
                <button type="button" onClick={() => setActiveCard(null)} className="p-1.5 rounded-lg hover:bg-[#EFE6D8] cursor-pointer">
                  <X className="w-4 h-4 text-[#6A5646]" />
                </button>
              </div>
            </div>

            {/* Modal Body */}
            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {activeCard === 'payments' && (
                <>
                  <Suspense fallback={<ChartFallback />}>
                    <SalesOverviewPieChart
                      data={paymentPie}
                      centerLabel={t('Tổng thanh toán', 'Total Paid')}
                      centerValue={fmtCompactVnd(k.payment_total)}
                      formatValue={(v) => fmtVnd(v)}
                      onSliceClick={(d) => openSlips('payment', d.key, d.name)}
                    />
                  </Suspense>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-[#E6DAC8] text-[#7A6656] text-[10px] uppercase">
                          <th className="text-left py-1.5">{t('Loại', 'Method')}</th>
                          <th className="text-right py-1.5">{t('Bill', 'Slips')}</th>
                          <th className="text-right py-1.5">{t('Doanh thu', 'Amount')}</th>
                          <th className="text-right py-1.5">{t('Tỷ trọng', 'Share')}</th>
                          <th className="text-right py-1.5">AOV</th>
                          <th className="text-right py-1.5">Δ%</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(data?.payments || []).map((p: any) => (
                          <tr key={p.key} onClick={() => openSlips('payment', p.key, lang === 'en' ? p.labelEn : p.labelVi)} className="border-b border-[#F3ECE0] hover:bg-[#FBF7F0] cursor-pointer">
                            <td className="py-1.5 font-semibold text-[#3B281A] flex items-center gap-1.5">
                              <span className="w-2 h-2 rounded-full" style={{ background: p.color }} />
                              {lang === 'en' ? p.labelEn : p.labelVi}
                            </td>
                            <td className="py-1.5 text-right font-mono">{fmtNum(p.slips)} <span className="text-[10px] text-[#8C7A6B]">({p.slips_share_pct}%)</span></td>
                            <td className="py-1.5 text-right font-mono font-bold text-[#3B281A]">{fmtVnd(p.amount)}</td>
                            <td className="py-1.5 text-right font-mono font-bold text-[#224B85]">{p.share_pct}%</td>
                            <td className="py-1.5 text-right font-mono text-[#563C28]">{fmtCompactVnd(p.avg_ticket)}</td>
                            <td className="py-1.5 text-right"><DeltaBadge val={p.amount_delta_pct} /></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}

              {activeCard === 'revenue_tiers' && (
                <>
                  <Suspense fallback={<ChartFallback />}>
                    <SalesOverviewPieChart
                      data={revenueTierPie}
                      centerLabel={tierMetric === 'revenue' ? t('DT bán', 'Gross Sales') : t('Khách hàng', 'Customers')}
                      centerValue={tierMetric === 'revenue' ? fmtCompactVnd(k.gross_sales_incl) : fmtNum(k.customers)}
                      formatValue={(v) => tierMetric === 'revenue' ? fmtVnd(v) : `${fmtNum(v)} ${t('khách', 'cust')}`}
                      onSliceClick={(d) => openSlips('revenue_tier', d.key, d.name)}
                    />
                  </Suspense>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-[#E6DAC8] text-[#7A6656] text-[10px] uppercase">
                          <th className="text-left py-1.5">{t('Phân khúc', 'Tier')}</th>
                          <th className="text-right py-1.5">{t('SL KH', 'Cust')}</th>
                          <th className="text-right py-1.5">% KH</th>
                          <th className="text-right py-1.5">{t('Doanh thu', 'Revenue')}</th>
                          <th className="text-right py-1.5">% DT</th>
                          <th className="text-right py-1.5">UPT</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(data?.revenue_tiers || []).map((tr: any, i: number) => (
                          <tr key={tr.key} onClick={() => openSlips('revenue_tier', tr.key, lang === 'en' ? tr.labelEn : tr.labelVi)} className="border-b border-[#F3ECE0] hover:bg-[#FBF7F0] cursor-pointer">
                            <td className="py-1.5 font-semibold text-[#3B281A] flex items-center gap-1.5">
                              <span className="w-2 h-2 rounded-full" style={{ background: TIER_COLORS[i % TIER_COLORS.length] }} />
                              {lang === 'en' ? tr.labelEn : tr.labelVi}
                            </td>
                            <td className="py-1.5 text-right font-mono">{fmtNum(tr.customers)}</td>
                            <td className="py-1.5 text-right font-mono text-[#7A6656]">{tr.customer_share_pct}%</td>
                            <td className="py-1.5 text-right font-mono font-bold text-[#3B281A]">{fmtVnd(tr.revenue)}</td>
                            <td className="py-1.5 text-right font-mono font-bold text-[#234E36]">{tr.revenue_share_pct}%</td>
                            <td className="py-1.5 text-right font-mono text-[#563C28]">{tr.avg_items}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}

              {activeCard === 'basket_tiers' && (
                <Suspense fallback={<ChartFallback />}>
                  <SalesOverviewPieChart
                    data={basketTierPie}
                    centerLabel={t('UPT Trung bình', 'Avg UPT')}
                    centerValue={`${k.upt} SP`}
                    formatValue={(v) => basketMetric === 'revenue' ? fmtVnd(v) : `${fmtNum(v)} ${t('khách', 'cust')}`}
                    onSliceClick={(d) => openSlips('basket_tier', d.key, d.name)}
                  />
                </Suspense>
              )}

              {activeCard === 'hour_slots' && (
                <>
                  <Suspense fallback={<ChartFallback />}>
                    <SalesOverviewPieChart
                      data={slotPie}
                      centerLabel={t('Tổng bill bán', 'Sales Slips')}
                      centerValue={fmtNum(k.sales_slips)}
                      formatValue={(v) => fmtVnd(v)}
                      onSliceClick={(d) => openSlips('hour_slot', d.key, d.name)}
                    />
                  </Suspense>
                  <div className="pt-3 border-t border-[#EFE6D8]">
                    <div className="text-[10px] font-bold text-[#7A6656] uppercase mb-2">
                      {t('Lưu lượng theo giờ (09h–22h)', 'Hourly Traffic (09h–22h)')}
                    </div>
                    <div className="grid grid-cols-7 sm:grid-cols-14 gap-1.5 items-end h-[72px]">
                      {(data?.hourly || []).map((h: any) => {
                        const pctH = Math.max(8, Math.round((h.revenue / maxHourlyRev) * 100));
                        return (
                          <div key={h.hour} className="flex flex-col items-center gap-0.5 h-full justify-end group" title={`${h.label}: ${fmtNum(h.slips)} bill • ${fmtVnd(h.revenue)}`}>
                            <div className="w-full rounded-t bg-[#B57335]/80 group-hover:bg-[#224B85] transition-colors" style={{ height: `${pctH}%` }} />
                            <span className="text-[9px] text-[#7A6656] font-mono">{String(h.hour).padStart(2, '0')}</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </>
              )}

              {activeCard === 'dow' && (
                <Suspense fallback={<ChartFallback />}>
                  <SalesOverviewPieChart
                    data={dowPie}
                    centerLabel={t('TB / ngày', 'Avg / day')}
                    centerValue={dowMetric === 'revenue' ? fmtCompactVnd(k.avg_rev_per_day) : String(k.avg_orders_per_day)}
                    formatValue={(v) => dowMetric === 'revenue' ? fmtVnd(v) : `${fmtNum(v)} ${t('bill', 'slips')}`}
                    onSliceClick={(d) => openSlips('dow', d.key, d.name)}
                  />
                </Suspense>
              )}

              {(activeCard === 'layer1_rev' || activeCard === 'layer1_cust') && (
                <>
                  <Suspense fallback={<ChartFallback />}>
                    <SalesOverviewPieChart
                      data={catMetric === 'revenue' ? categoryRevPie : categoryCustPie}
                      centerLabel={catMetric === 'revenue' ? t('Net Sale (excl.)', 'Net Sale (excl.)') : t('Lượt KH', 'Cat Visits')}
                      centerValue={catMetric === 'revenue' ? fmtCompactVnd(data?.category_totals?.net_excl || Math.round((data?.category_totals?.net_incl || 0) / 1.08)) : fmtNum(data?.category_totals?.customer || 0)}
                      formatValue={(v) => catMetric === 'revenue' ? fmtVnd(Math.round(v / 1.08)) : `${fmtNum(v)} ${t('KH', 'cust')}`}
                    />
                  </Suspense>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-[#E6DAC8] text-[#7A6656] text-[10px] uppercase">
                          <th className="text-left py-2">{t('Ngành hàng Layer 1', 'Layer 1 Category')}</th>
                          <th className="text-right py-2">{t('KH', 'Cust')}</th>
                          <th className="text-right py-2">% KH</th>
                          <th className="text-right py-2">{t('SL SP', 'Qty')}</th>
                          <th className="text-right py-2">{t('DT (incl.)', 'Net (incl.)')}</th>
                          <th className="text-right py-2">% DT</th>
                          <th className="text-right py-2">{t('CK %', 'Disc %')}</th>
                          <th className="text-right py-2">AOV</th>
                          <th className="text-right py-2">UPT</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(data?.categories || []).map((c: any) => (
                          <tr key={c.layer1} className="border-b border-[#F3ECE0] hover:bg-[#FBF7F0]">
                            <td className="py-1.5 font-semibold text-[#3B281A]">{c.layer1}</td>
                            <td className="py-1.5 text-right font-mono">{fmtNum(c.customer)}</td>
                            <td className="py-1.5 text-right font-mono text-[#7A6656]">{c.customer_share_pct}%</td>
                            <td className="py-1.5 text-right font-mono">{fmtNum(c.qty)}</td>
                            <td className="py-1.5 text-right font-mono font-bold text-[#3B281A]">{fmtVnd(c.net_incl)}</td>
                            <td className="py-1.5 text-right font-mono font-bold text-[#224B85]">{c.revenue_share_pct}%</td>
                            <td className="py-1.5 text-right font-mono text-amber-800">{c.discount_rate_pct}%</td>
                            <td className="py-1.5 text-right font-mono">{fmtCompactVnd(c.aov)}</td>
                            <td className="py-1.5 text-right font-mono">{c.upt}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}

              {activeCard === 'staff' && (
                <>
                  <Suspense fallback={<ChartFallback />}>
                    <SalesOverviewPieChart
                      data={staffPie}
                      centerLabel={t('Doanh thu', 'Revenue')}
                      centerValue={fmtCompactVnd(k.net_sales_incl)}
                      formatValue={(v) => fmtVnd(v)}
                      onSliceClick={(d) => { if (d.key !== 'OTHER_STAFF') openSlips('staff', d.key, d.name); }}
                    />
                  </Suspense>
                  <div className="flex justify-end">
                    {(data?.staff?.length || 0) > 8 && (
                      <button type="button" onClick={() => setShowAllStaff(v => !v)} className="text-xs font-semibold text-[#224B85] hover:underline cursor-pointer">
                        {showAllStaff ? t('Thu gọn (Top 8)', 'Show Top 8') : t(`Xem tất cả (${data.staff.length})`, `View all (${data.staff.length})`)}
                      </button>
                    )}
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-[#E6DAC8] text-[#7A6656] text-[10px] uppercase">
                          <th className="text-left py-1.5">{t('Nhân viên', 'Staff')}</th>
                          <th className="text-right py-1.5">{t('Bill', 'Slips')}</th>
                          <th className="text-right py-1.5">% Bill</th>
                          <th className="text-right py-1.5">{t('Doanh thu', 'Revenue')}</th>
                          <th className="text-right py-1.5">% DT</th>
                          <th className="text-right py-1.5">AOV</th>
                          <th className="text-right py-1.5">UPT</th>
                          <th className="text-right py-1.5">{t('Hủy', 'Void')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {visibleStaff.map((s: any) => (
                          <tr key={s.name} onClick={() => openSlips('staff', s.name, s.name)} className="border-b border-[#F3ECE0] hover:bg-[#FBF7F0] cursor-pointer">
                            <td className="py-1.5 font-semibold text-[#3B281A]">{s.name}</td>
                            <td className="py-1.5 text-right font-mono">{fmtNum(s.sales_slips)}</td>
                            <td className="py-1.5 text-right font-mono text-[#7A6656]">{s.slips_share_pct}%</td>
                            <td className="py-1.5 text-right font-mono font-bold text-[#3B281A]">{fmtVnd(s.revenue)}</td>
                            <td className="py-1.5 text-right font-mono font-bold text-[#224B85]">{s.revenue_share_pct}%</td>
                            <td className="py-1.5 text-right font-mono">{fmtCompactVnd(s.aov)}</td>
                            <td className="py-1.5 text-right font-mono">{s.upt}</td>
                            <td className={`py-1.5 text-right font-mono ${s.delete_rate_pct > 5 ? 'text-rose-700 font-bold' : 'text-[#7A6656]'}`}>
                              {s.delete_slips} ({s.delete_rate_pct}%)
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}

              {activeCard === 'terminals' && (
                <Suspense fallback={<ChartFallback />}>
                  <SalesOverviewPieChart
                    data={terminalPie}
                    centerLabel={t('Số quầy', 'Terminals')}
                    centerValue={String(data?.terminals?.length || 0)}
                    formatValue={(v) => fmtVnd(v)}
                    onSliceClick={(d) => openSlips('terminal', d.key, d.name)}
                  />
                </Suspense>
              )}

              {activeCard === 'all_transactions' && (
                <Suspense fallback={<div className="py-10 text-center text-xs text-[#6e5543]">{t('Đang tải toàn bộ đơn hàng Transaction...', 'Loading all transaction orders...')}</div>}>
                  <AllTransactionsOrdersPanel user={user} onToast={onToast} onNavigate={onNavigate} />
                </Suspense>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Lazy-loaded KPI Bar Chart Modal */}
      {activeKpiChart && (
        <Suspense fallback={null}>
          <SalesOverviewKpiBarModal
            initialMetric={activeKpiChart}
            trend={data?.trend || []}
            activePeriod={data?.period || ''}
            comparePeriod={data?.compare_period || ''}
            granularity={granularity}
            onSelectPeriod={(p) => setPeriod(p)}
            onOpenSlips={(ft) =>
              openSlips(
                ft,
                '',
                ft === 'void_return'
                  ? t('Hóa đơn Hủy (Delete/Offset) & Trả hàng', 'Voided & Returned Slips')
                  : t('Tất cả Hóa đơn bán', 'All Sales Slips')
              )
            }
            onClose={() => setActiveKpiChart(null)}
          />
        </Suspense>
      )}

      {/* Lazy-loaded POS Slips Drill-Down Modal */}
      {slipDrill && (
        <Suspense fallback={null}>
          <SalesOverviewSlipsModal
            query={slipDrill}
            onClose={() => setSlipDrill(null)}
            onOpenSlipDetail={(sn) => setDetailSlipNo(sn)}
            onJumpToMargin={onJumpToMargin}
            onToast={onToast}
          />
        </Suspense>
      )}

      {/* Lazy-loaded SKU / 3PL Slip Detail Modal */}
      {detailSlipNo && (
        <Suspense fallback={null}>
          <SlipDetailModal
            slipNo={detailSlipNo}
            canEdit={false}
            onClose={() => setDetailSlipNo(null)}
            onPushToDispatch={async () => {}}
            onToast={onToast}
          />
        </Suspense>
      )}
    </div>
  );
}
