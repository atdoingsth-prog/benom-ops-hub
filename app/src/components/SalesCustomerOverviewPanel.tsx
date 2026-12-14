import React, { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle, ArrowUpRight, BarChart3, Calendar, CheckCircle2, ChevronDown, ChevronUp,
  Clock, CreditCard, Download, Package, Receipt, ShoppingBag, Sparkles,
  TrendingDown, TrendingUp, UploadCloud, Users,
} from 'lucide-react';
import { apiDownload, apiGet, apiUpload, AuthUser, canDo, fmtNum, fmtVnd } from '../api';
import { useI18n } from '../i18n';
import type { PieDatum } from './SalesOverviewPieChart';
import type { SlipDrillQuery } from './SalesOverviewSlipsModal';

const SalesOverviewPieChart = lazy(() => import('./SalesOverviewPieChart'));
const SalesOverviewSlipsModal = lazy(() => import('./SalesOverviewSlipsModal'));
const SlipDetailModal = lazy(() => import('./SlipDetailModal'));

export interface SharedSalesTimeframe {
  granularity: 'week' | 'month' | 'quarter' | 'year';
  period: string; // normalized overview token: YYYY-Www | YYYY-MM | YYYY-Q# | YYYY
  nonce: number;
}

interface Props {
  user: AuthUser;
  onToast: (msg: string, tone?: 'ok' | 'err') => void;
  syncTimeframe?: SharedSalesTimeframe | null;
  onTimeframeChange?: (granularity: 'week' | 'month' | 'quarter' | 'year', period: string) => void;
  onJumpToMargin?: (granularity: 'week' | 'month' | 'quarter' | 'year', period: string) => void;
}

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
  return <div className="h-[230px] flex items-center justify-center text-xs text-[#8C7A6B]">...</div>;
}

export default function SalesCustomerOverviewPanel({ user, onToast, syncTimeframe, onTimeframeChange, onJumpToMargin }: Props) {
  const { lang, t } = useI18n();
  const canExport = canDo(user, 'sales', 'export');

  const [granularity, setGranularity] = useState<'week' | 'month' | 'quarter' | 'year'>(syncTimeframe?.granularity || 'month');
  const [period, setPeriod] = useState<string>(syncTimeframe?.period || '');
  const [compare, setCompare] = useState<'prev' | 'yoy' | 'none'>('prev');
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);

  const [tierMetric, setTierMetric] = useState<'revenue' | 'customers'>('revenue');
  const [basketMetric, setBasketMetric] = useState<'customers' | 'revenue'>('customers');
  const [dowMetric, setDowMetric] = useState<'revenue' | 'slips'>('revenue');
  const [showReconcile, setShowReconcile] = useState(false);
  const [showAllStaff, setShowAllStaff] = useState(false);
  const [slipDrill, setSlipDrill] = useState<SlipDrillQuery | null>(null);
  const [detailSlipNo, setDetailSlipNo] = useState<string | null>(null);

  // Sync when parent pushes a timeframe from Sales, Price & Margin Analytics
  useEffect(() => {
    if (!syncTimeframe?.nonce) return;
    setGranularity(syncTimeframe.granularity);
    setPeriod(syncTimeframe.period || '');
  }, [syncTimeframe?.nonce]); // eslint-disable-line react-hooks/exhaustive-deps

  const load = useCallback(async (g = granularity, p = period, c = compare, opts?: { silent?: boolean }) => {
    if (!opts?.silent) setLoading(true);
    try {
      const qs = new URLSearchParams({ granularity: g, compare: c });
      if (p) qs.set('period', p);
      const res = await apiGet(`/api/sales/overview?${qs.toString()}`);
      setData(res);
      if (res?.period) {
        if (!p) setPeriod(res.period);
        onTimeframeChange?.(g, res.period);
      }
    } catch (err: any) {
      onToast(err.message, 'err');
    } finally {
      if (!opts?.silent) setLoading(false);
    }
  }, [granularity, period, compare, onToast, onTimeframeChange]);

  const openSlips = (filterType: string, filterValue: string, title: string) => {
    const activeP = period || data?.period || '';
    if (!activeP) return;
    setSlipDrill({ granularity, period: activeP, filterType, filterValue, title });
  };

  useEffect(() => {
    load(granularity, period, compare);
  }, [granularity, period, compare]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleGranularity = (g: 'week' | 'month' | 'quarter' | 'year') => {
    setGranularity(g);
    setPeriod(''); // let backend pick latest for the new granularity
  };

  const handleUploadTransactions = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploading(true);
    try {
      const res = await apiUpload('/api/sales/import-transactions', file);
      onToast(
        t(
          `Đã nạp ${res.total_slips} phiếu transaction (${(res.months || []).join(', ')}) — dữ liệu đã cập nhật!`,
          `Imported ${res.total_slips} transaction slips (${(res.months || []).join(', ')}) — overview updated!`
        )
      );
      if (granularity === 'month' && res.latest_month) setPeriod(res.latest_month);
      await load(granularity, granularity === 'month' && res.latest_month ? res.latest_month : period, compare, { silent: true });
    } catch (err: any) {
      onToast(err.message, 'err');
    } finally {
      setUploading(false);
    }
  };

  const handleExport = async () => {
    try {
      const qs = new URLSearchParams({ granularity, compare });
      if (period) qs.set('period', period);
      await apiDownload(
        `/api/sales/overview/export?${qs.toString()}`,
        `Benom_Sales_Overview_${granularity}_${data?.period || 'latest'}.xlsx`
      );
      onToast(t('Đã xuất báo cáo Excel Tổng quan!', 'Exported Excel Overview report!'));
    } catch (err: any) {
      onToast(err.message, 'err');
    }
  };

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

  const categoryPie: PieDatum[] = useMemo(() => {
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

  const maxHourlyRev = useMemo(() => {
    return Math.max(1, ...(data?.hourly || []).map((h: any) => h.revenue));
  }, [data?.hourly]);

  const k = data?.kpis;
  const periods = [...(data?.available_periods || [])].reverse();
  const visibleStaff = showAllStaff ? (data?.staff || []) : (data?.staff || []).slice(0, 6);

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="bg-[#FFFDF9] border border-[#E6DAC8] rounded-xl p-3.5 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-[#DCCBB6] bg-[#FBF7F0] p-0.5">
            {([
              ['week', t('Tuần', 'Week')],
              ['month', t('Tháng', 'Month')],
              ['quarter', t('Quý', 'Quarter')],
              ['year', t('Năm', 'Year')],
            ] as const).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => handleGranularity(val)}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-all cursor-pointer ${
                  granularity === val ? 'bg-[#3B281A] text-[#FBF7F0] shadow-sm' : 'text-[#6A5646] hover:text-[#3B281A]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5">
            <Calendar className="w-4 h-4 text-[#8C7A6B]" />
            <select
              value={period || data?.period || ''}
              onChange={(e) => setPeriod(e.target.value)}
              className="text-xs font-semibold border border-[#DCCBB6] rounded-lg px-2.5 py-1.5 bg-white text-[#3B281A]"
            >
              {periods.map((p: string) => (
                <option key={p} value={p}>{p}</option>
              ))}
            </select>
          </div>

          <select
            value={compare}
            onChange={(e) => setCompare(e.target.value as any)}
            className="text-xs font-medium border border-[#DCCBB6] rounded-lg px-2.5 py-1.5 bg-white text-[#563C28]"
          >
            <option value="prev">{t('So với kỳ trước', 'vs Previous Period')}</option>
            <option value="yoy">{t('So với cùng kỳ năm trước', 'vs YoY')}</option>
            <option value="none">{t('Không so sánh', 'No Compare')}</option>
          </select>

          {data?.compare_period && (
            <span className="text-[11px] font-medium px-2 py-1 rounded-md bg-[#F4ECE0] text-[#563C28]">
              {t('Kỳ SS:', 'vs')} <b>{data.compare_period}</b>
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onJumpToMargin && (data?.period || period) && (
            <button
              type="button"
              onClick={() => onJumpToMargin(granularity, period || data?.period || '')}
              className="px-3 py-1.5 rounded-lg bg-[#F4ECE0] border border-[#DCCBB6] text-[#3B281A] text-xs font-bold flex items-center gap-1 hover:bg-[#EAE0CE] cursor-pointer"
              title={t('Mở tab Phân tích Giá & Lợi nhuận đúng theo khung thời gian này', 'Open Price & Margin Analytics synced to this exact period')}
            >
              <TrendingUp className="w-3.5 h-3.5 text-[#234E36]" />
              {t('Xem Giá & Lợi nhuận kỳ này', 'Price & Margin for Period')}
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          )}
          {canExport && (
            <label
              className="px-3 py-1.5 rounded-lg bg-[#224B85] text-white text-xs font-semibold flex items-center gap-1.5 hover:bg-[#1a3a68] cursor-pointer"
              title={t('Nạp file transaction_*.csv (POS Header: Khách hàng, Thu ngân, Thanh toán, Hủy/Trả)', 'Import transaction_*.csv (POS Header: Customers, Staff, Payments, Voids/Returns)')}
            >
              <UploadCloud className="w-3.5 h-3.5" />
              {uploading ? t('Đang nạp...', 'Importing...') : t('Nạp transaction CSV', 'Import transaction CSV')}
              <input type="file" accept=".csv" className="hidden" onChange={handleUploadTransactions} />
            </label>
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

      {loading && !data && (
        <div className="bg-[#FFFDF9] border border-[#E6DAC8] rounded-xl p-10 text-center text-sm text-[#7A6656]">
          {t('Đang tổng hợp dữ liệu khách hàng & thanh toán...', 'Loading customer & payment analytics...')}
        </div>
      )}

      {k && (
        <>
          {/* 6 Executive KPI Cards */}
          <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
            <button
              type="button"
              onClick={() => openSlips('all', '', t('Tất cả Hóa đơn bán', 'All Sales Slips'))}
              className="text-left bg-[#FFFDF9] border border-[#E6DAC8] hover:border-[#224B85] rounded-xl p-3.5 shadow-sm transition-colors cursor-pointer"
              title={t('Click để xem danh sách toàn bộ POS Slips kỳ này', 'Click to view all POS Slips in this period')}
            >
              <div className="flex items-center justify-between text-[11px] font-semibold text-[#7A6656]">
                <span className="flex items-center gap-1">{t('Khách hàng / Bill', 'Customers / Slips')} <ArrowUpRight className="w-3 h-3 text-[#224B85]" /></span>
                <Users className="w-3.5 h-3.5 text-[#224B85]" />
              </div>
              <div className="text-xl font-extrabold text-[#3B281A] mt-1">{fmtNum(k.customers)}</div>
              <div className="flex items-center justify-between gap-1 mt-1">
                <span className="text-[10px] text-[#7A6656]">{k.avg_orders_per_day}/{t('ngày', 'day')}</span>
                <DeltaBadge val={k.delta?.customers_pct} />
              </div>
            </button>

            <div className="bg-[#FFFDF9] border border-[#E6DAC8] rounded-xl p-3.5 shadow-sm">
              <div className="flex items-center justify-between text-[11px] font-semibold text-[#7A6656]">
                <span>{t('Doanh thu (incl.)', 'Net Revenue (incl.)')}</span>
                <Receipt className="w-3.5 h-3.5 text-[#234E36]" />
              </div>
              <div className="text-xl font-extrabold text-[#234E36] mt-1">{fmtCompactVnd(k.net_sales_incl)}</div>
              <div className="flex items-center justify-between gap-1 mt-1">
                <span className="text-[10px] text-[#7A6656]">{fmtCompactVnd(k.avg_rev_per_day)}/{t('ngày', 'day')}</span>
                <DeltaBadge val={k.delta?.net_sales_incl_pct} />
              </div>
            </div>

            <div className="bg-[#FFFDF9] border border-[#E6DAC8] rounded-xl p-3.5 shadow-sm">
              <div className="flex items-center justify-between text-[11px] font-semibold text-[#7A6656]">
                <span>{t('Items / Khách (UPT)', 'Items / Cust (UPT)')}</span>
                <Package className="w-3.5 h-3.5 text-[#B57335]" />
              </div>
              <div className="text-xl font-extrabold text-[#3B281A] mt-1">{k.upt}</div>
              <div className="flex items-center justify-between gap-1 mt-1">
                <span className="text-[10px] text-[#7A6656]">{fmtNum(k.net_items)} {t('SP', 'pcs')}</span>
                <DeltaBadge val={k.delta?.upt_pct} />
              </div>
            </div>

            <div className="bg-[#FFFDF9] border border-[#E6DAC8] rounded-xl p-3.5 shadow-sm">
              <div className="flex items-center justify-between text-[11px] font-semibold text-[#7A6656]">
                <span>{t('DT / Đơn hàng (AOV)', 'Rev / Order (AOV)')}</span>
                <ShoppingBag className="w-3.5 h-3.5 text-[#6B4E71]" />
              </div>
              <div className="text-xl font-extrabold text-[#224B85] mt-1">{fmtCompactVnd(k.aov)}</div>
              <div className="flex items-center justify-between gap-1 mt-1">
                <span className="text-[10px] text-[#7A6656]">{fmtVnd(k.aov)}</span>
                <DeltaBadge val={k.delta?.aov_pct} />
              </div>
            </div>

            <div className="bg-[#FFFDF9] border border-[#E6DAC8] rounded-xl p-3.5 shadow-sm">
              <div className="flex items-center justify-between text-[11px] font-semibold text-[#7A6656]">
                <span>{t('DT / Khách (ARPC)', 'Rev / Cust (ARPC)')}</span>
                <BarChart3 className="w-3.5 h-3.5 text-[#234E36]" />
              </div>
              <div className="text-xl font-extrabold text-[#3B281A] mt-1">{fmtCompactVnd(k.arpc)}</div>
              <div className="flex items-center justify-between gap-1 mt-1">
                <span className="text-[10px] text-[#7A6656]">{fmtVnd(k.arpc)}</span>
                <DeltaBadge val={k.delta?.arpc_pct} />
              </div>
            </div>

            <button
              type="button"
              onClick={() => openSlips('void_return', '', t('Hóa đơn Hủy (Delete/Offset) & Trả hàng', 'Voided & Returned Slips'))}
              className="text-left bg-[#FFFDF9] border border-[#E6DAC8] hover:border-rose-400 rounded-xl p-3.5 shadow-sm transition-colors cursor-pointer"
              title={t('Click để kiểm tra danh sách bill hủy & trả hàng', 'Click to inspect voided & returned slips')}
            >
              <div className="flex items-center justify-between text-[11px] font-semibold text-[#7A6656]">
                <span className="flex items-center gap-1">{t('Hủy / Trả hàng', 'Void / Return Rate')} <ArrowUpRight className="w-3 h-3 text-rose-600" /></span>
                <AlertTriangle className="w-3.5 h-3.5 text-rose-600" />
              </div>
              <div className="text-xl font-extrabold text-rose-700 mt-1">{k.delete_rate_slip_pct}%</div>
              <div className="flex items-center justify-between gap-1 mt-1">
                <span className="text-[10px] text-[#7A6656]">
                  {k.delete_slips} {t('hủy', 'void')} • {k.return_slips} {t('trả', 'ret')}
                </span>
                <DeltaBadge val={k.delta?.delete_rate_pp} unit="pp" invert />
              </div>
            </button>
          </div>

          {/* BA Strategic Insights */}
          {!!data?.insights?.length && (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
              {data.insights.map((ins: any, idx: number) => {
                const toneCls =
                  ins.tone === 'blue' ? 'bg-blue-50/70 border-blue-200 text-[#1B3A68]'
                  : ins.tone === 'emerald' ? 'bg-emerald-50/70 border-emerald-200 text-[#1D422E]'
                  : ins.tone === 'amber' ? 'bg-amber-50/70 border-amber-200 text-[#6F4213]'
                  : ins.tone === 'rose' ? 'bg-rose-50/70 border-rose-200 text-rose-900'
                  : 'bg-stone-50 border-stone-200 text-stone-800';
                return (
                  <div key={idx} className={`border rounded-xl p-3 ${toneCls}`}>
                    <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider opacity-80 mb-1">
                      <Sparkles className="w-3 h-3" /> {ins.role}
                    </div>
                    <div className="text-xs font-extrabold leading-snug">
                      {lang === 'en' ? ins.titleEn : ins.titleVi}
                    </div>
                    <div className="text-[11px] opacity-85 mt-1 leading-relaxed">
                      {lang === 'en' ? ins.detailEn : ins.detailVi}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Row 1: Payment Methods + Revenue Tiers */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            <div className="bg-[#FFFDF9] border border-[#E6DAC8] rounded-xl p-4 shadow-sm">
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-2">
                  <CreditCard className="w-4 h-4 text-[#224B85]" />
                  <div>
                    <h3 className="text-sm font-extrabold text-[#3B281A]">
                      {t('Cơ cấu Hình thức Thanh toán', 'Payment Method Mix')}
                    </h3>
                    <p className="text-[11px] text-[#7A6656]">
                      {t('Rê chuột vào miếng bánh để xem hiệu ứng nổi & tỷ trọng %', 'Hover pie slices for elevated shadow & % breakdown')}
                    </p>
                  </div>
                </div>
              </div>
              <Suspense fallback={<ChartFallback />}>
                  <SalesOverviewPieChart
                    data={paymentPie}
                    centerLabel={t('Tổng thanh toán', 'Total Paid')}
                    centerValue={fmtCompactVnd(k.payment_total)}
                    formatValue={(v) => fmtVnd(v)}
                    onSliceClick={(d) => openSlips('payment', d.key, d.name)}
                  />
              </Suspense>
              <div className="mt-3 overflow-x-auto">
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
                      <tr key={p.key} className="border-b border-[#F3ECE0] hover:bg-[#FBF7F0]">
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
            </div>

            <div className="bg-[#FFFDF9] border border-[#E6DAC8] rounded-xl p-4 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <div className="flex items-center gap-2">
                  <Users className="w-4 h-4 text-[#B57335]" />
                  <div>
                    <h3 className="text-sm font-extrabold text-[#3B281A]">
                      {t('Khách hàng theo Phân khúc Doanh thu', 'Customers by Revenue Tier')}
                    </h3>
                    <p className="text-[11px] text-[#7A6656]">
                      {t('Phân bổ giá trị giỏ hàng & đóng góp doanh thu %', 'Order value distribution & % revenue contribution')}
                    </p>
                  </div>
                </div>
                <div className="inline-flex rounded-md border border-[#DCCBB6] bg-[#FBF7F0] p-0.5 text-[10px] font-bold">
                  <button
                    type="button"
                    onClick={() => setTierMetric('revenue')}
                    className={`px-2 py-1 rounded cursor-pointer ${tierMetric === 'revenue' ? 'bg-[#3B281A] text-white' : 'text-[#6A5646]'}`}
                  >
                    % {t('Doanh thu', 'Revenue')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setTierMetric('customers')}
                    className={`px-2 py-1 rounded cursor-pointer ${tierMetric === 'customers' ? 'bg-[#3B281A] text-white' : 'text-[#6A5646]'}`}
                  >
                    % {t('Khách', 'Customers')}
                  </button>
                </div>
              </div>
              <Suspense fallback={<ChartFallback />}>
                  <SalesOverviewPieChart
                    data={revenueTierPie}
                    centerLabel={tierMetric === 'revenue' ? t('DT bán', 'Gross Sales') : t('Khách hàng', 'Customers')}
                    centerValue={tierMetric === 'revenue' ? fmtCompactVnd(k.gross_sales_incl) : fmtNum(k.customers)}
                    formatValue={(v) => tierMetric === 'revenue' ? fmtVnd(v) : `${fmtNum(v)} ${t('khách', 'cust')}`}
                    onSliceClick={(d) => openSlips('revenue_tier', d.key, d.name)}
                  />
              </Suspense>
              <div className="mt-3 overflow-x-auto">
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
                      <tr key={tr.key} className="border-b border-[#F3ECE0] hover:bg-[#FBF7F0]">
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
            </div>
          </div>

          {/* Row 2: Basket Size (Items/Customer) + Hour Slots */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            <div className="bg-[#FFFDF9] border border-[#E6DAC8] rounded-xl p-4 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <div className="flex items-center gap-2">
                  <Package className="w-4 h-4 text-[#234E36]" />
                  <div>
                    <h3 className="text-sm font-extrabold text-[#3B281A]">
                      {t('Số lượng Khách theo Items / Đơn (UPT)', 'Customers by Basket Size (Items/Slip)')}
                    </h3>
                    <p className="text-[11px] text-[#7A6656]">
                      {t('Đánh giá hiệu quả Cross-sell & Combo tại cửa hàng', 'Measures cross-sell & bundle effectiveness')}
                    </p>
                  </div>
                </div>
                <div className="inline-flex rounded-md border border-[#DCCBB6] bg-[#FBF7F0] p-0.5 text-[10px] font-bold">
                  <button
                    type="button"
                    onClick={() => setBasketMetric('customers')}
                    className={`px-2 py-1 rounded cursor-pointer ${basketMetric === 'customers' ? 'bg-[#3B281A] text-white' : 'text-[#6A5646]'}`}
                  >
                    % {t('Khách', 'Customers')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setBasketMetric('revenue')}
                    className={`px-2 py-1 rounded cursor-pointer ${basketMetric === 'revenue' ? 'bg-[#3B281A] text-white' : 'text-[#6A5646]'}`}
                  >
                    % {t('Doanh thu', 'Revenue')}
                  </button>
                </div>
              </div>
              <Suspense fallback={<ChartFallback />}>
                <SalesOverviewPieChart
                  data={basketTierPie}
                  centerLabel={t('UPT Trung bình', 'Avg UPT')}
                  centerValue={`${k.upt} SP`}
                  formatValue={(v) => basketMetric === 'revenue' ? fmtVnd(v) : `${fmtNum(v)} ${t('khách', 'cust')}`}
                  onSliceClick={(d) => openSlips('basket_tier', d.key, d.name)}
                />
              </Suspense>
            </div>

            <div className="bg-[#FFFDF9] border border-[#E6DAC8] rounded-xl p-4 shadow-sm">
              <div className="flex items-center gap-2 mb-3">
                <Clock className="w-4 h-4 text-[#8B4A3A]" />
                <div>
                  <h3 className="text-sm font-extrabold text-[#3B281A]">
                    {t('Phân bổ Doanh thu theo Khung giờ vàng', 'Revenue Share by Time Slot')}
                  </h3>
                  <p className="text-[11px] text-[#7A6656]">
                    {t('Tối ưu ca trực nhân sự & lịch chạy Promo theo khung giờ', 'Optimize staffing shifts & flash promo scheduling')}
                  </p>
                </div>
              </div>
              <Suspense fallback={<ChartFallback />}>
                <SalesOverviewPieChart
                  data={slotPie}
                  centerLabel={t('Tổng bill bán', 'Sales Slips')}
                  centerValue={fmtNum(k.sales_slips)}
                  formatValue={(v) => fmtVnd(v)}
                  onSliceClick={(d) => openSlips('hour_slot', d.key, d.name)}
                />
              </Suspense>
              {/* Compact hourly bar strip */}
              <div className="mt-3 pt-3 border-t border-[#EFE6D8]">
                <div className="text-[10px] font-bold text-[#7A6656] uppercase mb-1.5">
                  {t('Lưu lượng theo giờ (09h–22h)', 'Hourly Traffic (09h–22h)')}
                </div>
                <div className="grid grid-cols-7 sm:grid-cols-14 gap-1 items-end h-[56px]">
                  {(data?.hourly || []).map((h: any) => {
                    const pctH = Math.max(8, Math.round((h.revenue / maxHourlyRev) * 100));
                    return (
                      <div key={h.hour} className="flex flex-col items-center gap-0.5 h-full justify-end group" title={`${h.label}: ${fmtNum(h.slips)} bill • ${fmtVnd(h.revenue)}`}>
                        <div
                          className="w-full rounded-t bg-[#B57335]/80 group-hover:bg-[#224B85] transition-colors"
                          style={{ height: `${pctH}%` }}
                        />
                        <span className="text-[9px] text-[#7A6656] font-mono">{String(h.hour).padStart(2, '0')}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>

          {/* Row 3: Day of Week + Layer 1 Categories */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            <div className="bg-[#FFFDF9] border border-[#E6DAC8] rounded-xl p-4 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <div className="flex items-center gap-2">
                  <Calendar className="w-4 h-4 text-[#224B85]" />
                  <div>
                    <h3 className="text-sm font-extrabold text-[#3B281A]">
                      {t('Doanh thu & Khách theo Ngày trong tuần', 'Revenue & Traffic by Day of Week')}
                    </h3>
                    <p className="text-[11px] text-[#7A6656]">
                      {t('So sánh cuối tuần vs ngày thường', 'Weekend vs weekday performance mix')}
                    </p>
                  </div>
                </div>
                <div className="inline-flex rounded-md border border-[#DCCBB6] bg-[#FBF7F0] p-0.5 text-[10px] font-bold">
                  <button
                    type="button"
                    onClick={() => setDowMetric('revenue')}
                    className={`px-2 py-1 rounded cursor-pointer ${dowMetric === 'revenue' ? 'bg-[#3B281A] text-white' : 'text-[#6A5646]'}`}
                  >
                    % {t('Doanh thu', 'Revenue')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setDowMetric('slips')}
                    className={`px-2 py-1 rounded cursor-pointer ${dowMetric === 'slips' ? 'bg-[#3B281A] text-white' : 'text-[#6A5646]'}`}
                  >
                    % {t('Bill', 'Slips')}
                  </button>
                </div>
              </div>
              <Suspense fallback={<ChartFallback />}>
                <SalesOverviewPieChart
                  data={dowPie}
                  centerLabel={t('TB / ngày', 'Avg / day')}
                  centerValue={dowMetric === 'revenue' ? fmtCompactVnd(k.avg_rev_per_day) : String(k.avg_orders_per_day)}
                  formatValue={(v) => dowMetric === 'revenue' ? fmtVnd(v) : `${fmtNum(v)} ${t('bill', 'slips')}`}
                  onSliceClick={(d) => openSlips('dow', d.key, d.name)}
                />
              </Suspense>
            </div>

            <div className="bg-[#FFFDF9] border border-[#E6DAC8] rounded-xl p-4 shadow-sm">
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-2">
                  <BarChart3 className="w-4 h-4 text-[#234E36]" />
                  <div>
                    <h3 className="text-sm font-extrabold text-[#3B281A]">
                      {t('Cơ cấu Ngành hàng Layer 1', 'Layer 1 Category Mix')}
                    </h3>
                    <p className="text-[11px] text-[#7A6656]">
                      {t(`Kỳ Layer 1: ${data?.layer1_period || '—'}`, `Layer 1 period: ${data?.layer1_period || '—'}`)}
                      {data?.layer1_is_fallback_month && ` (${t('tham chiếu tháng', 'month ref')})`}
                    </p>
                  </div>
                </div>
              </div>
              <Suspense fallback={<ChartFallback />}>
                <SalesOverviewPieChart
                  data={categoryPie}
                  centerLabel={t('DT Layer 1', 'Layer 1 Rev')}
                  centerValue={fmtCompactVnd(data?.category_totals?.net_incl || 0)}
                  formatValue={(v) => fmtVnd(v)}
                />
              </Suspense>
            </div>
          </div>

          {/* Layer 1 Category Full Table */}
          {!!data?.categories?.length && (
            <div className="bg-[#FFFDF9] border border-[#E6DAC8] rounded-xl p-4 shadow-sm">
              <h3 className="text-sm font-extrabold text-[#3B281A] mb-2">
                {t('Bảng phân tích chi tiết Ngành hàng Layer 1', 'Detailed Layer 1 Category Breakdown')} ({data.layer1_period})
              </h3>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-[#E6DAC8] text-[#7A6656] text-[10px] uppercase">
                      <th className="text-left py-2">{t('Ngành hàng', 'Category')}</th>
                      <th className="text-right py-2">{t('Khách hàng', 'Customers')}</th>
                      <th className="text-right py-2">% KH</th>
                      <th className="text-right py-2">{t('SL SP', 'Qty')}</th>
                      <th className="text-right py-2">{t('DT (incl.)', 'Net (incl.)')}</th>
                      <th className="text-right py-2">% DT</th>
                      <th className="text-right py-2">{t('DT (excl.)', 'Net (excl.)')}</th>
                      <th className="text-right py-2">{t('Chiết khấu', 'Disc %')}</th>
                      <th className="text-right py-2">AOV</th>
                      <th className="text-right py-2">UPT</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.categories.map((c: any) => (
                      <tr key={c.layer1} className="border-b border-[#F3ECE0] hover:bg-[#FBF7F0]">
                        <td className="py-1.5 font-semibold text-[#3B281A]">{c.layer1}</td>
                        <td className="py-1.5 text-right font-mono">{fmtNum(c.customer)}</td>
                        <td className="py-1.5 text-right font-mono text-[#7A6656]">{c.customer_share_pct}%</td>
                        <td className="py-1.5 text-right font-mono">{fmtNum(c.qty)}</td>
                        <td className="py-1.5 text-right font-mono font-bold text-[#3B281A]">{fmtVnd(c.net_incl)}</td>
                        <td className="py-1.5 text-right font-mono font-bold text-[#224B85]">{c.revenue_share_pct}%</td>
                        <td className="py-1.5 text-right font-mono text-[#563C28]">{fmtVnd(c.net_excl)}</td>
                        <td className="py-1.5 text-right font-mono text-amber-800">{c.discount_rate_pct}%</td>
                        <td className="py-1.5 text-right font-mono">{fmtCompactVnd(c.aov)}</td>
                        <td className="py-1.5 text-right font-mono">{c.upt}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Row 4: Staff Productivity + POS Terminals */}
          <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
            <div className="xl:col-span-2 bg-[#FFFDF9] border border-[#E6DAC8] rounded-xl p-4 shadow-sm">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-sm font-extrabold text-[#3B281A]">
                  {t('Hiệu suất Thu ngân / Nhân viên Bán hàng', 'Cashier & Sales Staff Productivity')} ({data?.staff?.length || 0})
                </h3>
                {(data?.staff?.length || 0) > 6 && (
                  <button
                    type="button"
                    onClick={() => setShowAllStaff(v => !v)}
                    className="text-xs font-semibold text-[#224B85] hover:underline cursor-pointer"
                  >
                    {showAllStaff ? t('Thu gọn (Top 6)', 'Show Top 6') : t(`Xem tất cả (${data.staff.length})`, `View all (${data.staff.length})`)}
                  </button>
                )}
              </div>
              <Suspense fallback={<ChartFallback />}>
                <SalesOverviewPieChart
                  data={staffPie}
                  centerLabel={t('Doanh thu', 'Revenue')}
                  centerValue={fmtCompactVnd(k.net_sales_incl)}
                  formatValue={(v) => fmtVnd(v)}
                  onSliceClick={(d) => { if (d.key !== 'OTHER_STAFF') openSlips('staff', d.key, d.name); }}
                />
              </Suspense>
              <div className="mt-3 overflow-x-auto">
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
                      <tr key={s.name} className="border-b border-[#F3ECE0] hover:bg-[#FBF7F0]">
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
            </div>

            <div className="bg-[#FFFDF9] border border-[#E6DAC8] rounded-xl p-4 shadow-sm flex flex-col">
              <h3 className="text-sm font-extrabold text-[#3B281A] mb-1">
                {t('Tỷ trọng Quầy POS', 'POS Terminal Share')}
              </h3>
              <p className="text-[11px] text-[#7A6656] mb-3">
                {t('Phân tải giao dịch & bill hủy theo máy POS', 'Traffic & void distribution per POS terminal')}
              </p>
              <Suspense fallback={<ChartFallback />}>
                <SalesOverviewPieChart
                  data={terminalPie}
                  centerLabel={t('Số quầy', 'Terminals')}
                  centerValue={String(data?.terminals?.length || 0)}
                  formatValue={(v) => fmtVnd(v)}
                  onSliceClick={(d) => openSlips('terminal', d.key, d.name)}
                />
              </Suspense>
            </div>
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
                    {t(`${data?.monthly_reconciliation?.length || 0} tháng liên tục đã đồng bộ vào cơ sở dữ liệu`, `${data?.monthly_reconciliation?.length || 0} consecutive months synced in database`)}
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
                      <th className="text-right py-2">POS DT (incl.)</th>
                      <th className="text-right py-2">AOV</th>
                      <th className="text-right py-2">UPT</th>
                      <th className="text-right py-2">L1 Items</th>
                      <th className="text-right py-2">L1 DT (excl.)</th>
                      <th className="text-right py-2">L1 DT (incl.)</th>
                      <th className="text-right py-2">{t('Chênh lệch', 'Diff (incl.)')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(data?.monthly_reconciliation || []).map((m: any) => (
                      <tr key={m.month} className="border-b border-[#F3ECE0] hover:bg-[#FBF7F0]">
                        <td className="py-1.5 font-mono font-bold text-[#3B281A]">{m.month}</td>
                        <td className="py-1.5 text-right font-mono">{fmtNum(m.pos_slips)}</td>
                        <td className="py-1.5 text-right font-mono">{fmtNum(m.pos_items)}</td>
                        <td className="py-1.5 text-right font-mono font-bold text-[#234E36]">{fmtVnd(m.pos_incl)}</td>
                        <td className="py-1.5 text-right font-mono">{fmtCompactVnd(m.pos_aov)}</td>
                        <td className="py-1.5 text-right font-mono">{m.pos_upt}</td>
                        <td className="py-1.5 text-right font-mono text-[#563C28]">{fmtNum(m.l1_qty)}</td>
                        <td className="py-1.5 text-right font-mono text-[#563C28]">{fmtVnd(m.l1_excl)}</td>
                        <td className="py-1.5 text-right font-mono text-[#224B85]">{fmtVnd(m.l1_incl)}</td>
                        <td className={`py-1.5 text-right font-mono ${Math.abs(m.diff_incl) > 5_000_000 ? 'text-amber-700 font-bold' : 'text-[#7A6656]'}`}>
                          {fmtVnd(m.diff_incl)}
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
