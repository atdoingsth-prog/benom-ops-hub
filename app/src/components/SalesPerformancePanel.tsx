import React, { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle, ArrowDown, ArrowUp, ArrowUpDown, ArrowUpRight, BarChart3,
  Building2, ChevronDown, ChevronRight, ChevronUp, CreditCard, Download, Flame,
  HelpCircle, Layers, Receipt, Search, ShoppingBag, SlidersHorizontal, TrendingUp, Users, Warehouse, X
} from 'lucide-react';
import { apiDownload, apiGet, apiSend, AuthUser, canDo, fmtNum, fmtVnd, NavIntent } from '../api';
import { useI18n } from '../i18n';
import type { SharedSalesTimeframe } from './SalesCustomerOverviewPanel';
import DateRangePicker from './DateRangePicker';

const SalesPerformanceChart = lazy(() => import('./SalesPerformanceChart'));

export type SalesPerfViewMode = 'all' | 'bestsellers' | 'slowmoving' | 'rising' | 'declining';
type Granularity = 'week' | 'month' | 'quarter' | 'year';
type GroupBy = 'barcode' | 'category' | 'supplier' | 'family' | 'product_type';
type SortKey =
  | 'name' | 'qty' | 'qty_delta_pct' | 'avg_price' | 'price_delta_pct' | 'promo_gap_pct'
  | 'cost' | 'cost_delta_pct' | 'rev' | 'rev_delta_pct' | 'profit' | 'profit_delta_pct'
  | 'margin_pct' | 'margin_delta_pp' | 'rev_to_cost_pct' | 'rev_to_cost_delta_pp'
  | 'stock_3001' | 'stock_9005' | 'inv_cost_3001' | 'gmroi_pct';

interface Props {
  user: AuthUser;
  onToast: (msg: string, tone?: 'ok' | 'err') => void;
  onNavigate?: (tab: string, intent?: NavIntent) => void;
  initialView?: SalesPerfViewMode;
  initialNonce?: number;
  syncTimeframe?: SharedSalesTimeframe | null;
  onTimeframeChange?: (granularity: Granularity, overviewPeriod: string, fromDate?: string, toDate?: string) => void;
  onJumpToOverview?: (granularity: Granularity, overviewPeriod: string, fromDate?: string, toDate?: string) => void;
}

const BCG_META: Record<string, { vi: string; en: string; cls: string }> = {
  STAR: { vi: '⭐ Ngôi sao', en: '⭐ Star', cls: 'bg-emerald-50 text-[#234E36] border-emerald-200' },
  CASH_COW: { vi: '🐄 Bò sữa', en: '🐄 Cash Cow', cls: 'bg-blue-50 text-[#224B85] border-blue-200' },
  QUESTION: { vi: '❓ Tiềm năng', en: '❓ Question', cls: 'bg-purple-50 text-purple-800 border-purple-200' },
  DOG: { vi: '🐕 Cân nhắc bỏ', en: '🐕 Dog / Review', cls: 'bg-amber-50 text-amber-900 border-amber-200' },
  SLOW_MOVING: { vi: '🧊 Tồn chậm (0 bán)', en: '🧊 Slow-Moving (0 sold)', cls: 'bg-rose-50 text-rose-800 border-rose-200' },
  INACTIVE: { vi: '— Ngừng bán', en: '— Inactive', cls: 'bg-gray-100 text-gray-600 border-gray-200' },
};

function localizePeriodLabel(rawLabel: string, key: string, lang: 'vi' | 'en') {
  if (lang !== 'en') return rawLabel;
  if (key === 'LAST_90D') return 'Last 90 Days (3M)';
  if (key === 'LAST_60D') return 'Last 60 Days (2M)';
  if (key === 'LAST_30D') return 'Last 30 Days (1M)';
  if (key === 'PREV_WINDOW') return 'Prior Window (same length)';
  return rawLabel;
}

function DeltaBadge({ val, suffix = '%' }: { val: number; suffix?: string }) {
  if (!Number.isFinite(val) || Math.abs(val) < 0.05) {
    return <span className="text-[10px] text-[#8E7C6D] font-mono">0{suffix}</span>;
  }
  const pos = val > 0;
  return (
    <span className={`inline-flex items-center gap-0.5 text-[10px] font-mono font-bold ${pos ? 'text-[#234E36]' : 'text-rose-700'}`}>
      {pos ? '▲' : '▼'} {pos ? '+' : ''}{val}{suffix}
    </span>
  );
}

export default function SalesPerformancePanel({
  user, onToast, onNavigate, initialView, initialNonce,
  syncTimeframe, onTimeframeChange, onJumpToOverview,
}: Props) {
  const { lang, t, pName } = useI18n();
  const canExport = canDo(user, 'sales', 'export');

  const toPerfPeriod = (g: Granularity, overviewP: string) => {
    if (!overviewP) return '';
    if (g === 'month' && /^\d{4}-\d{2}$/.test(overviewP)) return overviewP.replace('-', '');
    return overviewP;
  };

  const [granularity, setGranularity] = useState<Granularity>(syncTimeframe?.granularity || 'month');
  const [period, setPeriod] = useState<string>(
    initialView === 'bestsellers' || initialView === 'slowmoving'
      ? 'LAST_90D'
      : (syncTimeframe?.period ? toPerfPeriod(syncTimeframe.granularity, syncTimeframe.period) : '')
  );
  const [compare, setCompare] = useState<string>('prev');
  const [fromDate, setFromDate] = useState<string>(syncTimeframe?.fromDate || '');
  const [toDate, setToDate] = useState<string>(syncTimeframe?.toDate || '');
  const [groupBy, setGroupBy] = useState<GroupBy>('barcode');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [supplierFilter, setSupplierFilter] = useState<string>('ALL');
  const [familyFilter, setFamilyFilter] = useState<string>('ALL');
  const [productTypeFilter, setProductTypeFilter] = useState<string>('ALL');
  const [quickView, setQuickView] = useState<SalesPerfViewMode>(initialView || 'all');
  const [bcgFilter, setBcgFilter] = useState<string>('ALL');
  const [showBcgGuide, setShowBcgGuide] = useState<boolean>(false);
  const [searchQ, setSearchQ] = useState<string>('');

  const [sortKey, setSortKey] = useState<SortKey>(initialView === 'slowmoving' ? 'inv_cost_3001' : 'rev');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [showChart, setShowChart] = useState<boolean>(true);
  const [showExtraFilters, setShowExtraFilters] = useState<boolean>(false);
  const [colPreset, setColPreset] = useState<'essential' | 'finance' | 'inventory' | 'all'>('essential');
  const [compactNum, setCompactNum] = useState<boolean>(true);
  const [visibleLimit, setVisibleLimit] = useState<number>(30);

  // Inline barcode drill-down state for Supplier / Category rows
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [drilldownRows, setDrilldownRows] = useState<Record<string, any[]>>({});
  const [drilldownLoading, setDrilldownLoading] = useState<string | null>(null);

  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [exporting, setExporting] = useState<boolean>(false);
  const [reloadTick, setReloadTick] = useState<number>(0);
  const [claimEditOpen, setClaimEditOpen] = useState<boolean>(false);
  const [claimAmtInput, setClaimAmtInput] = useState<string>('');
  const [claimNoteInput, setClaimNoteInput] = useState<string>('');
  const [claimSaving, setClaimSaving] = useState<boolean>(false);

  // Clear expanded drill-down whenever the query slice changes
  useEffect(() => {
    setExpandedKey(null);
    setDrilldownRows({});
  }, [granularity, period, compare, groupBy, categoryFilter, supplierFilter, familyFilter, productTypeFilter]);

  // Sync deep-link from DashboardView (Best-Sellers / Slow-Moving)
  useEffect(() => {
    if (!initialView) return;
    setQuickView(initialView);
    if (initialView === 'bestsellers') {
      setGranularity('month');
      setPeriod('LAST_90D');
      setGroupBy('barcode');
      setSortKey('rev');
      setSortDir('desc');
    } else if (initialView === 'slowmoving') {
      setGranularity('month');
      setPeriod('LAST_90D');
      setGroupBy('barcode');
      setSortKey('inv_cost_3001');
      setSortDir('desc');
    }
  }, [initialView, initialNonce]);

  // Sync when parent pushes a timeframe from Customer & Payment Overview
  useEffect(() => {
    if (!syncTimeframe?.nonce) return;
    setGranularity(syncTimeframe.granularity);
    setPeriod(toPerfPeriod(syncTimeframe.granularity, syncTimeframe.period));
    setFromDate(syncTimeframe.fromDate || '');
    setToDate(syncTimeframe.toDate || '');
  }, [syncTimeframe?.nonce]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    let active = true;
    setLoading(true);
    const qs = new URLSearchParams({
      granularity,
      group_by: groupBy,
      compare,
      category: categoryFilter,
      supplier: supplierFilter,
      family: familyFilter,
      product_type: productTypeFilter,
    });
    const effFrom = fromDate || toDate;
    const effTo = toDate || fromDate;
    if (effFrom && effTo && effFrom <= effTo) {
      qs.set('from_date', effFrom);
      qs.set('to_date', effTo);
    } else if (period) {
      qs.set('period', period);
    }
    apiGet(`/api/sales/performance?${qs.toString()}`, { cacheMs: 120000 })
      .then((res: any) => {
        if (!active) return;
        setData(res);
        if (res?.slip_context?.overview_period) {
          onTimeframeChange?.(res.slip_context.overview_granularity || granularity, res.slip_context.overview_period);
        }
      })
      .catch((e: any) => {
        if (active) onToast(e.message, 'err');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [granularity, period, compare, groupBy, categoryFilter, supplierFilter, familyFilter, productTypeFilter, fromDate, toDate, reloadTick]);

  const handleGranularityChange = (g: Granularity) => {
    setGranularity(g);
    setPeriod(''); // let server select default period for new granularity
    setCompare('prev');
    setVisibleLimit(30);
  };

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir(d => (d === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'name' ? 'asc' : 'desc');
    }
  };

  // Toggle inline barcode breakdown when clicking a Supplier or Category row
  const toggleRowDrilldown = async (rowKey: string) => {
    if (groupBy === 'barcode') return;
    if (expandedKey === rowKey) {
      setExpandedKey(null);
      return;
    }
    setExpandedKey(rowKey);
    if (drilldownRows[rowKey]) return;
    setDrilldownLoading(rowKey);
    try {
      const qs = new URLSearchParams({
        granularity,
        group_by: 'barcode',
        compare,
        category: groupBy === 'category' ? rowKey : categoryFilter,
        supplier: groupBy === 'supplier' ? rowKey : supplierFilter,
        family: groupBy === 'family' ? rowKey : familyFilter,
        product_type: groupBy === 'product_type' ? rowKey : productTypeFilter,
      });
      if (period || data?.period) qs.set('period', period || data.period);
      const res: any = await apiGet(`/api/sales/performance?${qs.toString()}`, { cacheMs: 30000 });
      setDrilldownRows(prev => ({ ...prev, [rowKey]: res?.rows || [] }));
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      setDrilldownLoading(null);
    }
  };

  const openFullBarcodeSlice = (rowKey: string) => {
    if (groupBy === 'category') setCategoryFilter(rowKey);
    if (groupBy === 'supplier') setSupplierFilter(rowKey);
    if (groupBy === 'family') setFamilyFilter(rowKey);
    if (groupBy === 'product_type') setProductTypeFilter(rowKey);
    setGroupBy('barcode');
    setExpandedKey(null);
    setVisibleLimit(50);
  };

  const filteredSortedRows = useMemo(() => {
    const raw: any[] = data?.rows || [];
    const q = searchQ.trim().toLowerCase();
    const list = raw.filter(r => {
      if (quickView === 'bestsellers' && r.qty <= 0) return false;
      if (quickView === 'slowmoving' && !(r.qty <= 0 && r.stock_3001 > 0)) return false;
      if (quickView === 'rising' && !(r.qty > 0 && r.rev_delta_pct > 10)) return false;
      if (quickView === 'declining' && !(r.prev_rev > 0 && r.rev_delta_pct < -10)) return false;
      if (bcgFilter !== 'ALL' && r.bcg_quadrant !== bcgFilter) return false;
      if (!q) return true;
      return (
        String(r.barcode || '').toLowerCase().includes(q) ||
        String(r.name || '').toLowerCase().includes(q) ||
        String(r.name_en || '').toLowerCase().includes(q) ||
        String(r.category || '').toLowerCase().includes(q) ||
        String(r.supplier || '').toLowerCase().includes(q) ||
        String(r.product_family || '').toLowerCase().includes(q)
      );
    });

    list.sort((a, b) => {
      if (sortKey === 'name') {
        const av = String(a.name || a.key || '');
        const bv = String(b.name || b.key || '');
        return sortDir === 'asc' ? av.localeCompare(bv) : bv.localeCompare(av);
      }
      const av = Number(a[sortKey] || 0);
      const bv = Number(b[sortKey] || 0);
      return sortDir === 'asc' ? av - bv : bv - av;
    });
    return list;
  }, [data?.rows, searchQ, quickView, bcgFilter, sortKey, sortDir]);

  // Dynamic TOTAL and AVERAGE over currently filtered rows so user always gets exact stats for any slice
  const sliceSummary = useMemo(() => {
    const rows = filteredSortedRows;
    let qty = 0, prevQty = 0, cost = 0, prevCost = 0, rev = 0, prevRev = 0, profit = 0, prevProfit = 0;
    let s3001 = 0, s9005 = 0, inv3 = 0, inv9 = 0;
    for (const r of rows) {
      qty += r.qty || 0;
      prevQty += r.prev_qty || 0;
      cost += r.cost || 0;
      prevCost += r.prev_cost || 0;
      rev += r.rev || 0;
      prevRev += r.prev_rev || 0;
      profit += r.profit || 0;
      prevProfit += r.prev_profit || 0;
      s3001 += r.stock_3001 || 0;
      s9005 += r.stock_9005 || 0;
      inv3 += r.inv_cost_3001 || 0;
      inv9 += r.inv_cost_9005 || 0;
    }
    const avgPrice = qty > 0 ? Math.round(rev / qty) : 0;
    const prevAvgPrice = prevQty > 0 ? Math.round(prevRev / prevQty) : 0;
    const marginPct = rev > 0 ? Number(((profit / rev) * 100).toFixed(1)) : 0;
    const prevMarginPct = prevRev > 0 ? Number(((prevProfit / prevRev) * 100).toFixed(1)) : 0;
    const revToCostPct = cost > 0 ? Number(((rev / cost) * 100).toFixed(1)) : 0;
    const prevRevToCostPct = prevCost > 0 ? Number(((prevRev / prevCost) * 100).toFixed(1)) : 0;
    const revToCostX = cost > 0 ? Number((rev / cost).toFixed(2)) : 0;
    const totalInv = inv3 + inv9;
    const gmroiPct = totalInv > 0 ? Number(((profit / totalInv) * 100).toFixed(1)) : 0;

    const pctD = (c: number, p: number) => (Math.abs(p) < 0.001 ? (c > 0 ? 100 : 0) : Number((((c - p) / Math.abs(p)) * 100).toFixed(1)));

    // Arithmetic average across rows (using selling rows if available, otherwise all filtered rows)
    const active = rows.filter(r => r.qty > 0);
    const base = active.length > 0 ? active : rows;
    const n = base.length || 1;
    const avgRow = {
      count: base.length,
      qty: Number((base.reduce((s, r) => s + (r.qty || 0), 0) / n).toFixed(1)),
      avg_price: Math.round(base.reduce((s, r) => s + (r.avg_price || 0), 0) / n),
      cost: Math.round(base.reduce((s, r) => s + (r.cost || 0), 0) / n),
      rev: Math.round(base.reduce((s, r) => s + (r.rev || 0), 0) / n),
      profit: Math.round(base.reduce((s, r) => s + (r.profit || 0), 0) / n),
      margin_pct: Number((base.reduce((s, r) => s + (r.margin_pct || 0), 0) / n).toFixed(1)),
      rev_to_cost_pct: Number((base.reduce((s, r) => s + (r.rev_to_cost_pct || 0), 0) / n).toFixed(1)),
      rev_to_cost_x: Number((base.reduce((s, r) => s + (r.rev_to_cost_x || 0), 0) / n).toFixed(2)),
      stock_3001: Number((base.reduce((s, r) => s + (r.stock_3001 || 0), 0) / n).toFixed(1)),
      stock_9005: Number((base.reduce((s, r) => s + (r.stock_9005 || 0), 0) / n).toFixed(1)),
      inv_cost_3001: Math.round(base.reduce((s, r) => s + (r.inv_cost_3001 || 0), 0) / n),
      gmroi_pct: Number((base.reduce((s, r) => s + (r.gmroi_pct || 0), 0) / n).toFixed(1)),
    };

    return {
      total: {
        count: rows.length,
        qty,
        qty_delta_pct: pctD(qty, prevQty),
        avg_price: avgPrice,
        price_delta_pct: pctD(avgPrice, prevAvgPrice),
        cost,
        cost_delta_pct: pctD(cost, prevCost),
        rev,
        rev_delta_pct: pctD(rev, prevRev),
        profit,
        profit_delta_pct: pctD(profit, prevProfit),
        margin_pct: marginPct,
        margin_delta_pp: Number((marginPct - prevMarginPct).toFixed(1)),
        rev_to_cost_pct: revToCostPct,
        rev_to_cost_x: revToCostX,
        rev_to_cost_delta_pp: Number((revToCostPct - prevRevToCostPct).toFixed(1)),
        stock_3001: s3001,
        stock_9005: s9005,
        inv_cost_3001: inv3,
        inv_cost_9005: inv9,
        gmroi_pct: gmroiPct,
      },
      avg: avgRow,
    };
  }, [filteredSortedRows]);

  const isFullUnfilteredSlice = quickView === 'all' && bcgFilter === 'ALL' && !searchQ.trim();
  const displayGpProfit = isFullUnfilteredSlice && data?.totals ? Number(data.totals.profit ?? sliceSummary.total.profit) : sliceSummary.total.profit;
  const displayGpProfitDelta = isFullUnfilteredSlice && data?.totals ? Number(data.totals.profit_delta_pct ?? sliceSummary.total.profit_delta_pct) : sliceSummary.total.profit_delta_pct;
  const displayGpMargin = isFullUnfilteredSlice && data?.totals ? Number(data.totals.margin_pct ?? sliceSummary.total.margin_pct) : sliceSummary.total.margin_pct;
  const displayGpMarginDelta = isFullUnfilteredSlice && data?.totals ? Number(data.totals.margin_delta_pp ?? sliceSummary.total.margin_delta_pp) : sliceSummary.total.margin_delta_pp;
  const periodLossCst = Number(data?.totals?.loss_cst || 0);
  const periodClaimback = Number(data?.totals?.claimback_amt || 0);
  const activeClaimYm = String(data?.totals?.claimback_ym || (/^\d{6}$/.test(period) ? `${period.slice(0, 4)}-${period.slice(4, 6)}` : ''));

  const openClaimEditor = () => {
    setClaimAmtInput(String(Math.round(Number(data?.totals?.claimback_amt || 0))));
    setClaimNoteInput(String(data?.totals?.claimback_note || ''));
    setClaimEditOpen(true);
  };

  const saveClaimback = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeClaimYm) return;
    setClaimSaving(true);
    try {
      const amt = Math.round(Number(String(claimAmtInput).replace(/[^0-9-]/g, '')) || 0);
      await apiSend(`/api/sales/gp-adjustments/${encodeURIComponent(activeClaimYm)}`, 'PUT', {
        claimback_amt: amt,
        note: claimNoteInput.trim(),
      });
      onToast(t(`Đã cập nhật Claimback tháng ${activeClaimYm}: ${fmtVnd(amt)}`, `Updated Claimback for ${activeClaimYm}: ${fmtVnd(amt)}`));
      setClaimEditOpen(false);
      setReloadTick(n => n + 1);
    } catch (err: any) {
      onToast(err.message, 'err');
    } finally {
      setClaimSaving(false);
    }
  };

  const handleExport = async () => {
    setExporting(true);
    try {
      const qs = new URLSearchParams({
        granularity,
        period: period || data?.period || '',
        compare,
        group_by: groupBy,
        category: categoryFilter,
        supplier: supplierFilter,
        family: familyFilter,
        product_type: productTypeFilter,
      });
      await apiDownload(`/api/sales/performance/export?${qs.toString()}`, `Benom_Sales_Margin_${granularity}_${period || 'current'}_${groupBy}.xlsx`);
      onToast(t('Đã xuất báo cáo Excel Phân tích Bán hàng & Lợi nhuận!', 'Exported Sales & Margin Excel report!'));
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      setExporting(false);
    }
  };

  const SortTh = ({ k, label, sub, align = 'right' }: { k: SortKey; label: string; sub?: string; align?: 'left' | 'right' }) => {
    const active = sortKey === k;
    const isName = k === 'name';
    return (
      <th
        onClick={() => toggleSort(k)}
        className={`py-2.5 px-2.5 cursor-pointer select-none hover:bg-[#EFE7DC]/70 transition whitespace-nowrap ${
          align === 'left' ? 'text-left' : 'text-right'
        } ${active ? 'text-[#224B85] bg-[#EFE7DC]/50' : 'text-[#6e5543]'} ${
          isName ? 'sticky left-0 z-30 bg-[#F6EFE4] shadow-[2px_0_4px_-2px_rgba(59,40,26,0.12)]' : ''
        }`}
      >
        <div className={`inline-flex items-center gap-1 ${align === 'right' ? 'justify-end' : ''}`}>
          <div>
            <div className="font-bold text-[11px] leading-tight">{label}</div>
            {sub && <div className="text-[9px] font-normal opacity-80">{sub}</div>}
          </div>
          {active ? (
            sortDir === 'desc' ? <ArrowDown className="w-3 h-3 shrink-0" /> : <ArrowUp className="w-3 h-3 shrink-0" />
          ) : (
            <ArrowUpDown className="w-3 h-3 opacity-35 shrink-0" />
          )}
        </div>
      </th>
    );
  };

  const bcgCounts = data?.bcg_counts || {};
  const visibleRows = filteredSortedRows.slice(0, visibleLimit);

  return (
    <div className="space-y-4">
      {/* Overview Period Bar (Simplified from 5 role lenses -> Overview only) */}
      <div className="bg-white rounded-xl border border-[#E6DDD1] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex items-center gap-2">
          <span className="px-3 py-1 rounded-lg bg-[#3B281A] text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-sm">
            <BarChart3 className="w-3.5 h-3.5" />
            {t('Tổng quan (Overview)', 'Overview')}
          </span>
          <span className="text-[11px] text-[#6e5543]">
            {t(
              'Phân tích giá bán, doanh thu, chi phí, lợi nhuận & hiệu suất vốn đa kỳ',
              'Multi-period selling price, revenue, cost, margin & inventory return'
            )}
          </span>
        </div>
        <div className="text-[11px] text-[#6e5543]">
          {data?.period_label && (
            <>
              {t('Kỳ phân tích:', 'Period:')} <strong className="text-[#3B281A]">{localizePeriodLabel(data.period_label, data.period, lang)}</strong>
              {data?.compare_label && (
                <> vs <strong className="text-[#224B85]">{localizePeriodLabel(data.compare_label, data.compare, lang)}</strong></>
              )}
            </>
          )}
        </div>
      </div>

      {/* Cross-Module Bridge: POS Slips, Customers & Profit/Slip Context for Active Period */}
      {data?.slip_context && (
        <div className="bg-gradient-to-r from-[#FBF7F0] via-[#FFFDF9] to-[#F3F7FC] rounded-xl border border-[#DCCBB6] px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
            <span className="inline-flex items-center gap-1.5 font-extrabold text-[#3B281A]">
              <Receipt className="w-4 h-4 text-[#224B85]" />
              {t('Liên kết POS Slips:', 'POS Slips Bridge:')}
            </span>
            <span className="inline-flex items-center gap-1 text-[#563C28]">
              <Users className="w-3.5 h-3.5 text-[#224B85]" />
              <b>{fmtNum(data.slip_context.slips)}</b> {t('hóa đơn (slips)', 'slips')}
            </span>
            {Number(data.slip_context.net_sales_excl) > 0 && (
              <span className="text-[#563C28]">
                {t('Tổng POS (-VAT):', 'POS Total (-VAT):')}{' '}
                <b className="font-mono text-[#234E36]">{fmtVnd(data.slip_context.net_sales_excl)}</b>
              </span>
            )}
            <span className="text-[#563C28]">
              AOV (-VAT): <b className="font-mono text-[#224B85]">{fmtVnd(data.slip_context.aov_excl ?? data.slip_context.aov)}</b>
            </span>
            <span className="text-[#563C28]">
              UPT: <b className="font-mono text-[#3B281A]">{data.slip_context.upt}</b> {t('SP/bill', 'pcs/slip')}
            </span>
            <span className="inline-flex items-center gap-1 text-[#563C28]">
              <CreditCard className="w-3.5 h-3.5 text-[#234E36]" />
              {t('Không tiền mặt:', 'Cashless:')} <b className="font-mono">{data.slip_context.cashless_pct}%</b>
            </span>
            {Number(data.slip_context.net_sales_excl) > 0 &&
              categoryFilter === 'ALL' && supplierFilter === 'ALL' && familyFilter === 'ALL' && productTypeFilter === 'ALL' &&
              bcgFilter === 'ALL' && !searchQ.trim() &&
              Math.abs((Number(data.slip_context.net_sales_excl) || 0) - (Number(sliceSummary.total.rev) || 0)) >= 100000 && (
                <span
                  className="text-[11px] px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 font-medium"
                  title={t(
                    'Bảng dưới chỉ tính hàng hóa SKU từ Cloud Inventory (loại phí DV giao/lắp, túi giấy & phụ thuộc ngày nạp Inventory mới nhất). Tổng POS (-VAT) là doanh thu thực thu chuẩn khớp Kohnan Cloud.',
                    'Table below reflects merchandise SKUs from Cloud Inventory (excludes delivery/install services & depends on latest Inventory CSV cutoff). POS Total (-VAT) is the exact reconciled store revenue.'
                  )}
                >
                  {t('Chênh lệch DV/Ship & kỳ nạp Cloud:', 'Services/Ship & Cloud cutoff gap:')}{' '}
                  <b className="font-mono">
                    {fmtVnd((Number(data.slip_context.net_sales_excl) || 0) - (Number(sliceSummary.total.rev) || 0))}
                  </b>
                </span>
              )}
          </div>
          {onJumpToOverview && (
            <button
              type="button"
              onClick={() => onJumpToOverview(data.slip_context.overview_granularity || granularity, data.slip_context.overview_period || '', fromDate, toDate)}
              className="px-3 py-1.5 rounded-lg bg-[#224B85] text-white text-xs font-semibold inline-flex items-center gap-1 hover:bg-[#1a3a68] cursor-pointer shrink-0"
            >
              {t('Xem Khách hàng, Thanh toán & Slips kỳ này', 'View Customers, Payments & Slips')}
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      {/* Streamlined Dropdown Control Bar */}
      <div className="bg-white rounded-xl border border-[#E6DDD1] p-3 space-y-2.5">
        <div className="flex flex-wrap items-center gap-2 justify-between">
          <div className="flex flex-wrap items-center gap-2">
            {/* Granularity Dropdown */}
            <select
              aria-label={t('Chu kỳ', 'Granularity')}
              value={granularity}
              onChange={e => handleGranularityChange(e.target.value as Granularity)}
              className="px-2.5 py-1.5 rounded-lg bg-[#224B85] text-white text-xs font-bold cursor-pointer"
            >
              <option value="week">{t('Chu kỳ: Tuần', 'Period: Week')}</option>
              <option value="month">{t('Chu kỳ: Tháng', 'Period: Month')}</option>
              <option value="quarter">{t('Chu kỳ: Quý', 'Period: Quarter')}</option>
              <option value="year">{t('Chu kỳ: Năm', 'Period: Year')}</option>
            </select>

            <DateRangePicker
              fromDate={fromDate}
              toDate={toDate}
              onChange={(f, tDate) => { setFromDate(f); setToDate(tDate); }}
            />

            {/* Period A */}
            <select
              aria-label="Period"
              value={period || data?.period || ''}
              onChange={e => setPeriod(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg border border-[#E6DDD1] bg-[#FAF7F2] text-xs font-semibold text-[#3B281A] cursor-pointer"
            >
              {(data?.available_periods || []).map((p: any) => (
                <option key={p.key} value={p.key}>{lang === 'en' ? (p.labelEn || p.label) : p.label}</option>
              ))}
            </select>

            <span className="text-[11px] font-bold text-[#8E7C6D]">vs</span>

            {/* Compare Period B */}
            <select
              aria-label="Compare period"
              value={compare}
              onChange={e => setCompare(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg border border-[#E6DDD1] bg-[#FAF7F2] text-xs font-semibold text-[#224B85] cursor-pointer"
            >
              <option value="prev">{t('Kỳ liền trước (Prev)', 'Previous Period')}</option>
              <option value="yoy">{t('Cùng kỳ năm trước (YoY)', 'Same Period Last Year (YoY)')}</option>
              <option value="none">{t('Không so sánh', 'No Comparison')}</option>
              {(data?.available_periods || [])
                .filter((p: any) => p.key !== (period || data?.period) && !p.key.startsWith('LAST_'))
                .map((p: any) => (
                  <option key={p.key} value={p.key}>
                    {t('So với', 'Compare')} {lang === 'en' ? (p.labelEn || p.label) : p.label}
                  </option>
                ))}
            </select>

            {/* Group By Dropdown (5 dimensions) */}
            <select
              aria-label={t('Nhóm theo', 'Group By')}
              value={groupBy}
              onChange={e => { setGroupBy(e.target.value as GroupBy); setVisibleLimit(30); }}
              className="px-2.5 py-1.5 rounded-lg bg-[#3B281A] text-white text-xs font-bold cursor-pointer"
            >
              <option value="barcode">{t('Nhóm: Barcode / SP', 'Group: Barcode / SKU')}</option>
              <option value="category">{t('Nhóm: Ngành hàng', 'Group: Category')}</option>
              <option value="supplier">{t('Nhóm: Nhà cung cấp', 'Group: Supplier')}</option>
              <option value="family">{t('Nhóm: Family Product', 'Group: Family Product')}</option>
              <option value="product_type">{t('Nhóm: Traffic / Manufacture', 'Group: Traffic / Manufacture')}</option>
            </select>

            {/* Contextual 2nd Dropdown — dynamically matches selected Group By */}
            {groupBy === 'family' ? (
              <select
                aria-label="Product Family filter"
                value={familyFilter}
                onChange={e => setFamilyFilter(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-[#3B281A]/40 bg-[#FAF7F2] text-xs font-semibold text-[#3B281A] max-w-[220px] cursor-pointer"
              >
                <option value="ALL">{t('Tất cả Family Product', 'All Product Families')} ({(data?.filters?.families || []).length})</option>
                {(data?.filters?.families || []).map((f: string) => (
                  <option key={f} value={f}>{f}</option>
                ))}
              </select>
            ) : groupBy === 'product_type' ? (
              <select
                aria-label="Product Type filter"
                value={productTypeFilter}
                onChange={e => setProductTypeFilter(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-[#3B281A]/40 bg-[#FAF7F2] text-xs font-semibold text-[#3B281A] cursor-pointer"
              >
                <option value="ALL">{t('Tất cả Phân loại (Traffic / Manufacture)', 'All Types (Traffic / Manufacture)')}</option>
                <option value="Traffic Builder">Traffic Builder</option>
                <option value="Manufacture (benom)">Manufacture (benom)</option>
              </select>
            ) : groupBy === 'supplier' ? (
              <select
                aria-label="Supplier filter"
                value={supplierFilter}
                onChange={e => setSupplierFilter(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-[#3B281A]/40 bg-[#FAF7F2] text-xs font-semibold text-[#3B281A] max-w-[220px] cursor-pointer"
              >
                <option value="ALL">{t('Tất cả NCC', 'All Suppliers')} ({(data?.filters?.suppliers || []).length})</option>
                {(data?.filters?.suppliers || []).map((s: string) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            ) : (
              <select
                aria-label="Category filter"
                value={categoryFilter}
                onChange={e => setCategoryFilter(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-[#E6DDD1] text-xs font-semibold bg-white text-[#3B281A] max-w-[200px] cursor-pointer"
              >
                <option value="ALL">{t('Tất cả Ngành hàng', 'All Categories')}</option>
                {(data?.filters?.categories || []).filter((c: string) => c !== 'Chưa phân loại').map((c: string) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowExtraFilters(s => !s)}
              className={`px-2.5 py-1.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1 cursor-pointer ${
                showExtraFilters || categoryFilter !== 'ALL' || supplierFilter !== 'ALL' || familyFilter !== 'ALL' || productTypeFilter !== 'ALL'
                  ? 'border-[#224B85] bg-blue-50 text-[#224B85]'
                  : 'border-[#E6DDD1] bg-[#FAF7F2] hover:bg-[#EFE7DC] text-[#563C28]'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              {t('Lọc chéo', 'Cross-Filters')}
            </button>
            <button
              type="button"
              onClick={() => setShowBcgGuide(s => !s)}
              className="px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-[#FAF7F2] hover:bg-[#EFE7DC] text-[#563C28] text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
            >
              <HelpCircle className="w-3.5 h-3.5" />
              {showBcgGuide ? t('Ẩn BCG', 'Hide BCG') : t('BCG', 'BCG')}
            </button>
            <button
              type="button"
              onClick={() => setShowChart(s => !s)}
              className={`px-2.5 py-1.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1 cursor-pointer ${
                showChart
                  ? 'border-[#3B281A] bg-[#3B281A] text-white'
                  : 'border-[#E6DDD1] bg-[#FAF7F2] hover:bg-[#EFE7DC] text-[#563C28]'
              }`}
            >
              {showChart ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              {t('Biểu đồ', 'Chart')}
            </button>
            {canExport && (
              <button
                type="button"
                disabled={exporting}
                onClick={handleExport}
                className="px-3 py-1.5 rounded-lg bg-[#234E36] text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-[#1b3d2a] cursor-pointer disabled:opacity-60"
              >
                <Download className="w-3.5 h-3.5" />
                {exporting ? t('Đang xuất...', 'Exporting...') : t('Xuất Excel', 'Export Excel')}
              </button>
            )}
          </div>
        </div>

        {/* Collapsible Cross-Filter Drawer (only opens on demand) */}
        {showExtraFilters && (
          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#EFE7DC] bg-[#FCF9F4] -mx-3 px-3 py-2">
            <span className="text-[11px] font-bold text-[#6e5543]">{t('Lọc chéo nâng cao:', 'Cross-filters:')}</span>
            <select
              aria-label="Category cross-filter"
              value={categoryFilter}
              onChange={e => setCategoryFilter(e.target.value)}
              className="px-2.5 py-1 rounded-lg border border-[#E6DDD1] text-xs bg-white text-[#3B281A] cursor-pointer"
            >
              <option value="ALL">{t('Tất cả Ngành hàng', 'All Categories')}</option>
              {(data?.filters?.categories || []).filter((c: string) => c !== 'Chưa phân loại').map((c: string) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
            <select
              aria-label="Supplier cross-filter"
              value={supplierFilter}
              onChange={e => setSupplierFilter(e.target.value)}
              className="px-2.5 py-1 rounded-lg border border-[#E6DDD1] text-xs bg-white text-[#3B281A] max-w-[190px] cursor-pointer"
            >
              <option value="ALL">{t('Tất cả NCC', 'All Suppliers')}</option>
              {(data?.filters?.suppliers || []).map((s: string) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
            <select
              aria-label="Family cross-filter"
              value={familyFilter}
              onChange={e => setFamilyFilter(e.target.value)}
              className="px-2.5 py-1 rounded-lg border border-[#E6DDD1] text-xs bg-white text-[#3B281A] max-w-[190px] cursor-pointer"
            >
              <option value="ALL">{t('Tất cả Family Product', 'All Product Families')}</option>
              {(data?.filters?.families || []).map((f: string) => (
                <option key={f} value={f}>{f}</option>
              ))}
            </select>
            <select
              aria-label="Type cross-filter"
              value={productTypeFilter}
              onChange={e => setProductTypeFilter(e.target.value)}
              className="px-2.5 py-1 rounded-lg border border-[#E6DDD1] text-xs bg-white text-[#3B281A] cursor-pointer"
            >
              <option value="ALL">{t('Phân loại: Tất cả', 'Type: All')}</option>
              <option value="Traffic Builder">Traffic Builder</option>
              <option value="Manufacture (benom)">Manufacture (benom)</option>
            </select>
          </div>
        )}

        {/* Row 2: Quick View + BCG + Search + Active Filter Chips */}
        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#EFE7DC]">
          <select
            aria-label={t('Lọc nhanh', 'Quick View')}
            value={quickView}
            onChange={e => {
              const v = e.target.value as SalesPerfViewMode;
              setQuickView(v);
              setBcgFilter('ALL');
              if (v === 'slowmoving') { setSortKey('inv_cost_3001'); setSortDir('desc'); }
              else if (v === 'bestsellers') { setSortKey('rev'); setSortDir('desc'); }
              else if (v === 'rising') { setSortKey('rev_delta_pct'); setSortDir('desc'); }
              else if (v === 'declining') { setSortKey('rev_delta_pct'); setSortDir('asc'); }
              setVisibleLimit(30);
            }}
            className="px-2.5 py-1.5 rounded-lg border border-[#E6DDD1] text-xs font-semibold bg-white text-[#3B281A] cursor-pointer"
          >
            <option value="all">{t('Hiển thị: Tất cả', 'View: All')}</option>
            <option value="bestsellers">{t('🔥 Bán chạy nhất', '🔥 Best-Sellers')}</option>
            <option value="slowmoving">{t('⚠️ Tồn chậm (0 bán)', '⚠️ Slow-Moving (0 sold)')}</option>
            <option value="rising">{t('📈 Tăng trưởng >10%', '📈 Rising >10%')}</option>
            <option value="declining">{t('📉 Giảm >10%', '📉 Declining >10%')}</option>
          </select>

          <select
            aria-label="BCG Matrix filter"
            value={bcgFilter}
            onChange={e => setBcgFilter(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg border border-[#E6DDD1] text-xs font-semibold bg-white text-[#3B281A] cursor-pointer"
          >
            <option value="ALL">{t('BCG: Tất cả', 'BCG: All')} ({data?.totals?.row_count || 0})</option>
            {(['STAR', 'CASH_COW', 'QUESTION', 'DOG', 'SLOW_MOVING'] as const).map(k => (
              <option key={k} value={k}>
                {lang === 'en' ? BCG_META[k].en : BCG_META[k].vi} ({bcgCounts[k] || 0})
              </option>
            ))}
          </select>

          <div className="relative flex-1 min-w-[180px]">
            <Search className="w-3.5 h-3.5 text-[#8E7C6D] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQ}
              onChange={e => setSearchQ(e.target.value)}
              placeholder={t('Tìm barcode, tên SP, ngành hàng, Family, NCC...', 'Search barcode, product, category, family, supplier...')}
              className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-[#E6DDD1] text-xs bg-[#FAF7F2] focus:bg-white focus:outline-none focus:border-[#3B281A]"
            />
          </div>

          {/* Active Cross-Filter Chips (1-click remove) */}
          {(categoryFilter !== 'ALL' || supplierFilter !== 'ALL' || familyFilter !== 'ALL' || productTypeFilter !== 'ALL') && (
            <div className="flex flex-wrap items-center gap-1.5">
              {categoryFilter !== 'ALL' && (
                <button type="button" onClick={() => setCategoryFilter('ALL')} className="px-2 py-1 rounded-full bg-blue-50 text-[#224B85] border border-blue-200 text-[10.5px] font-bold inline-flex items-center gap-1 cursor-pointer">
                  {categoryFilter} <X className="w-3 h-3" />
                </button>
              )}
              {supplierFilter !== 'ALL' && (
                <button type="button" onClick={() => setSupplierFilter('ALL')} className="px-2 py-1 rounded-full bg-amber-50 text-amber-900 border border-amber-200 text-[10.5px] font-bold inline-flex items-center gap-1 cursor-pointer">
                  NCC: {supplierFilter} <X className="w-3 h-3" />
                </button>
              )}
              {familyFilter !== 'ALL' && (
                <button type="button" onClick={() => setFamilyFilter('ALL')} className="px-2 py-1 rounded-full bg-emerald-50 text-[#234E36] border border-emerald-200 text-[10.5px] font-bold inline-flex items-center gap-1 cursor-pointer">
                  Family: {familyFilter} <X className="w-3 h-3" />
                </button>
              )}
              {productTypeFilter !== 'ALL' && (
                <button type="button" onClick={() => setProductTypeFilter('ALL')} className="px-2 py-1 rounded-full bg-purple-50 text-purple-800 border border-purple-200 text-[10.5px] font-bold inline-flex items-center gap-1 cursor-pointer">
                  {productTypeFilter} <X className="w-3 h-3" />
                </button>
              )}
            </div>
          )}
        </div>

        {/* Collapsible BCG Guide */}
        <div className="space-y-2">

          {showBcgGuide && (() => {
            const benchRev = Number(data?.bcg_thresholds?.median_sold_rev || data?.bcg_thresholds?.avg_sold_rev || data?.averages?.rev || 0);
            const marginBench = Number(data?.bcg_thresholds?.overall_margin_pct ?? data?.totals?.margin_pct ?? 0);
            return (
              <div className="rounded-xl bg-[#FAF7F2] border border-[#E6DDD1] p-3 space-y-2 text-[11px]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-bold text-[#3B281A]">
                    {t('Cách đọc các con số trong Ma trận BCG (tính tự động theo kỳ đang chọn):', 'How BCG Matrix Numbers Are Calculated (dynamic for the active period):')}
                  </div>
                  <div className="text-[#6e5543]">
                    {t('Ngưỡng phân loại (Trung vị tránh lệch SKU giá cao):', 'Thresholds (Median avoids luxury-SKU skew):')}{' '}
                    <strong className="text-[#224B85] font-mono">{t('Trung vị DT', 'Median Rev')} = {fmtVnd(benchRev)}</strong> •{' '}
                    <strong className="text-[#234E36] font-mono">{t('Biên LN chung', 'Overall Margin')} = {marginBench}%</strong>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
                  <div className="rounded-lg bg-emerald-50/80 border border-emerald-200 p-2 space-y-0.5">
                    <div className="font-bold text-[#234E36]">⭐ {t('Ngôi sao', 'Star')} ({bcgCounts.STAR || 0})</div>
                    <div className="text-[10px] text-[#234E36]/90">
                      {t(`DT ≥ ${fmtVnd(benchRev)} & LN/DT ≥ ${marginBench}%`, `Rev ≥ ${fmtVnd(benchRev)} & Margin ≥ ${marginBench}%`)}
                    </div>
                    <div className="text-[10px] text-[#3B281A]">
                      {t('Chủ lực sinh lời cao → ưu tiên tồn kho & mở rộng.', 'High-margin winners → protect stock & scale.')}
                    </div>
                  </div>
                  <div className="rounded-lg bg-blue-50/80 border border-blue-200 p-2 space-y-0.5">
                    <div className="font-bold text-[#224B85]">🐄 {t('Bò sữa', 'Cash Cow')} ({bcgCounts.CASH_COW || 0})</div>
                    <div className="text-[10px] text-[#224B85]/90">
                      {t(`DT ≥ ${fmtVnd(benchRev)} & LN/DT < ${marginBench}%`, `Rev ≥ ${fmtVnd(benchRev)} & Margin < ${marginBench}%`)}
                    </div>
                    <div className="text-[10px] text-[#3B281A]">
                      {t('Bán chạy tạo dòng tiền → đàm phán giảm giá vốn NCC.', 'Strong cashflow volume → renegotiate COGS.')}
                    </div>
                  </div>
                  <div className="rounded-lg bg-purple-50/80 border border-purple-200 p-2 space-y-0.5">
                    <div className="font-bold text-purple-800">❓ {t('Tiềm năng', 'Question')} ({bcgCounts.QUESTION || 0})</div>
                    <div className="text-[10px] text-purple-800/90">
                      {t(`DT < ${fmtVnd(benchRev)} & LN/DT ≥ ${marginBench}%`, `Rev < ${fmtVnd(benchRev)} & Margin ≥ ${marginBench}%`)}
                    </div>
                    <div className="text-[10px] text-[#3B281A]">
                      {t('Biên lợi nhuận tốt nhưng bán ít → phù hợp chạy Ads / Bundle.', 'High margin, low volume → boost with Ads/Bundles.')}
                    </div>
                  </div>
                  <div className="rounded-lg bg-amber-50/80 border border-amber-200 p-2 space-y-0.5">
                    <div className="font-bold text-amber-900">🐕 {t('Cân nhắc bỏ', 'Dog / Review')} ({bcgCounts.DOG || 0})</div>
                    <div className="text-[10px] text-amber-900/90">
                      {t(`DT < ${fmtVnd(benchRev)} & LN/DT < ${marginBench}%`, `Rev < ${fmtVnd(benchRev)} & Margin < ${marginBench}%`)}
                    </div>
                    <div className="text-[10px] text-[#3B281A]">
                      {t('Bán chậm & biên thấp → cân nhắc ngừng nhập mới.', 'Low rev & low margin → review to discontinue.')}
                    </div>
                  </div>
                  <div className="rounded-lg bg-rose-50/80 border border-rose-200 p-2 space-y-0.5">
                    <div className="font-bold text-rose-800">🧊 {t('Tồn chậm (0 bán)', 'Slow-Moving')} ({bcgCounts.SLOW_MOVING || 0})</div>
                    <div className="text-[10px] text-rose-800/90">
                      {t('SL bán = 0 & Tồn Store 3001 > 0', 'Qty sold = 0 & Store 3001 stock > 0')}
                    </div>
                    <div className="text-[10px] text-[#3B281A]">
                      {t('Đang chôn vốn trưng bày → đảo kệ hoặc Flash Sale.', 'Tied floor capital → rotate display or markdown.')}
                    </div>
                  </div>
                </div>
                <div className="text-[10px] text-[#6e5543]">
                  {t(
                    'Lưu ý: Số trong ngoặc (…) là số lượng dòng (Barcode / Ngành hàng / NCC) thuộc từng nhóm ở kỳ đang chọn. Nhóm chưa bán và hết tồn sẽ không hiển thị vào 5 nhóm này nên tổng có thể nhỏ hơn "Tất cả".',
                    'Note: Numbers in (…) count the lines (Barcodes / Categories / Suppliers) in each bucket for the active period. Inactive rows with zero sales and zero 3001 stock are excluded, so buckets may sum slightly below "All".'
                  )}
                </div>
              </div>
            );
          })()}
        </div>
      </div>

      {/* KPI Summary Strip (Net Sale exclude Tax) */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3">
        <div
          className="bg-white rounded-xl border border-[#E6DDD1] p-3.5"
          title={t(
            'Doanh thu thuần hàng hóa SKU từ báo cáo Cloud Inventory (loại phí vận chuyển, lắp đặt, bao bì để tính đúng COGS & Biên LN gộp %)',
            'Merchandise SKU net revenue from Cloud Inventory (excludes delivery/install services & bags for accurate COGS & Gross Margin %)'
          )}
        >
          <div className="text-[11px] font-semibold text-[#6e5543]">{t('Doanh thu Hàng hóa (-VAT)', 'Merchandise Net Sale (-VAT)')}</div>
          <div className="text-base sm:text-lg font-extrabold text-[#224B85] font-mono mt-1">{fmtVnd(sliceSummary.total.rev)}</div>
          <div className="flex items-center justify-between mt-1">
            <DeltaBadge val={sliceSummary.total.rev_delta_pct} />
            <span className="text-[10px] text-[#6e5543]">{t('TB:', 'Avg:')} {fmtNum(Math.round(sliceSummary.avg.rev / 1e6 * 10) / 10)}M</span>
          </div>
        </div>

        <div className="bg-white rounded-xl border border-[#E6DDD1] p-3.5">
          <div className="text-[11px] font-semibold text-[#6e5543]">{t('Chi phí vốn (COGS)', 'Cost of Goods')}</div>
          <div className="text-base sm:text-lg font-extrabold text-[#7C5638] font-mono mt-1">{fmtVnd(sliceSummary.total.cost)}</div>
          <div className="flex items-center justify-between mt-1">
            <DeltaBadge val={sliceSummary.total.cost_delta_pct} />
            <span className="text-[10px] text-[#6e5543]">
              {sliceSummary.total.rev > 0 ? `${((sliceSummary.total.cost / sliceSummary.total.rev) * 100).toFixed(1)}% ${t('DT', 'Rev')}` : '—'}
            </span>
          </div>
        </div>

        <div
          className="bg-white rounded-xl border border-[#E6DDD1] p-3.5"
          title={t(
            `GP = Sale - COGS - Discard/Theft + Claimback\n• Sale - COGS: ${fmtVnd(data?.totals?.gp_cogs ?? sliceSummary.total.profit)}\n• Discard/Theft (Loss): -${fmtVnd(periodLossCst)}\n• Claimback: +${fmtVnd(periodClaimback)}`,
            `GP = Sale - COGS - Discard/Theft + Claimback\n• Sale - COGS: ${fmtVnd(data?.totals?.gp_cogs ?? sliceSummary.total.profit)}\n• Discard/Theft (Loss): -${fmtVnd(periodLossCst)}\n• Claimback: +${fmtVnd(periodClaimback)}`
          )}
        >
          <div className="text-[11px] font-semibold text-[#6e5543]">{t('Lợi nhuận gộp (GP)', 'Gross Profit (GP)')}</div>
          <div className="text-base sm:text-lg font-extrabold text-[#234E36] font-mono mt-1">{fmtVnd(displayGpProfit)}</div>
          <div className="flex items-center justify-between mt-1">
            <DeltaBadge val={displayGpProfitDelta} />
            <span className="text-[10px] font-bold text-[#234E36]">GP%: {displayGpMargin}%</span>
          </div>
          {isFullUnfilteredSlice && (periodLossCst !== 0 || periodClaimback !== 0) && (
            <div className="text-[9.5px] text-[#6e5543] mt-1 font-mono truncate">
              {periodLossCst !== 0 && <span className="text-rose-700">Loss -{fmtNum(Math.round(periodLossCst / 1e5) / 10)}M</span>}
              {periodLossCst !== 0 && periodClaimback !== 0 && ' • '}
              {periodClaimback !== 0 && <span className="text-[#234E36]">CB +{fmtNum(Math.round(periodClaimback / 1e5) / 10)}M</span>}
            </div>
          )}
        </div>

        <div className="bg-white rounded-xl border border-[#E6DDD1] p-3.5 relative">
          <div className="flex items-center justify-between gap-1">
            <div className="text-[11px] font-semibold text-[#6e5543]">{t('Biên GP% (Chuẩn P&L)', 'Official GP% (P&L)')}</div>
            {canDo(user, 'sales', 'update') && activeClaimYm && (
              <button
                type="button"
                onClick={openClaimEditor}
                className="text-[9.5px] font-bold px-1.5 py-0.5 rounded bg-[#FAF7F2] hover:bg-[#EFE7DC] border border-[#D6BCA5] text-[#3B281A] cursor-pointer"
                title={t('Nhập khoản Claimback / Rebate NCC của tháng này', 'Edit monthly Supplier Claimback / Rebate')}
              >
                {periodClaimback ? `CB: ${Math.round(periodClaimback / 1e5) / 10}M ✎` : '+ Claimback'}
              </button>
            )}
          </div>
          <div className="text-base sm:text-lg font-extrabold text-[#234E36] font-mono mt-1">{displayGpMargin}%</div>
          <div className="flex items-center justify-between mt-1">
            <DeltaBadge val={displayGpMarginDelta} suffix="pp" />
            <span className="text-[10px] text-[#6e5543]" title={t('(Sale - COGS - Discard/Theft + Claimback) / Sale', '(Sale - COGS - Discard/Theft + Claimback) / Sale')}>
              {t('Thuần:', 'COGS:')} {data?.totals?.margin_cogs_pct ?? sliceSummary.total.margin_pct}%
            </span>
          </div>
          {claimEditOpen && activeClaimYm && (
            <form
              onSubmit={saveClaimback}
              className="mt-2 pt-2 border-t border-[#EFE7DC] space-y-1.5 text-[11px]"
            >
              <div className="font-bold text-[#3B281A]">
                {t(`Claimback tháng ${activeClaimYm} (VND)`, `Claimback ${activeClaimYm} (VND)`)}
              </div>
              <input
                type="number"
                value={claimAmtInput}
                onChange={e => setClaimAmtInput(e.target.value)}
                placeholder="VD: 5000000"
                className="w-full px-2 py-1 rounded border border-[#D6BCA5] font-mono text-xs bg-[#FAF7F2]"
              />
              <input
                type="text"
                value={claimNoteInput}
                onChange={e => setClaimNoteInput(e.target.value)}
                placeholder={t('Ghi chú (VD: Rebate NCC quý, Claim lỗi...)', 'Note (e.g. Supplier rebate, claim...)')}
                className="w-full px-2 py-1 rounded border border-[#D6BCA5] text-[11px] bg-white"
              />
              <div className="flex items-center justify-end gap-1.5">
                <button type="button" onClick={() => setClaimEditOpen(false)} className="px-2 py-0.5 rounded border border-[#D6BCA5] text-[#6e5543] cursor-pointer">
                  {t('Hủy', 'Cancel')}
                </button>
                <button type="submit" disabled={claimSaving} className="px-2.5 py-0.5 rounded bg-[#234E36] text-white font-bold cursor-pointer disabled:opacity-50">
                  {claimSaving ? '...' : t('Lưu', 'Save')}
                </button>
              </div>
            </form>
          )}
        </div>

        <div className="bg-white rounded-xl border border-[#E6DDD1] p-3.5">
          <div className="text-[11px] font-semibold text-[#6e5543]">{t('SL bán • Giá bán TB', 'Units • Avg Price')}</div>
          <div className="text-base sm:text-lg font-extrabold text-[#3B281A] font-mono mt-1">
            {fmtNum(sliceSummary.total.qty)} <span className="text-xs font-semibold text-[#6e5543]">{t('sp', 'pcs')}</span>
          </div>
          <div className="flex items-center justify-between mt-1 gap-1">
            <span className="text-[10px] font-mono font-bold text-[#C2410C]">{fmtVnd(sliceSummary.total.avg_price)}</span>
            <span className="text-[10px] text-[#6e5543]" title={Number(data?.annual_multiplier || 1) > 1.05 ? t(`GMROI năm hóa (~12 tháng): ${Math.round(sliceSummary.total.gmroi_pct * Number(data?.annual_multiplier || 1))}%`, `Annualized GMROI: ${Math.round(sliceSummary.total.gmroi_pct * Number(data?.annual_multiplier || 1))}%`) : ''}>
              GMROI: {sliceSummary.total.gmroi_pct}%
              {Number(data?.annual_multiplier || 1) > 1.05 && (
                <span className="text-[#234E36] font-semibold"> ({Math.round(sliceSummary.total.gmroi_pct * Number(data?.annual_multiplier || 1))}%/yr)</span>
              )}
            </span>
          </div>
        </div>
      </div>

      {/* Lazy Multi-Period Trend Chart */}
      {showChart && (
        <Suspense fallback={<div className="bg-white rounded-xl border border-[#E6DDD1] p-6 text-center text-xs text-[#6e5543]">{t('Đang tải biểu đồ...', 'Loading trend chart...')}</div>}>
          <SalesPerformanceChart
            trend={data?.trend || []}
            breakdowns={data?.chart_breakdowns || null}
            granularity={granularity}
            activePeriod={localizePeriodLabel(data?.period_label || period, data?.period || period, lang)}
            comparePeriod={compare === 'none' ? '' : localizePeriodLabel(data?.compare_label || '', data?.compare || '', lang)}
            isNoCompare={compare === 'none' || !data?.compare}
            preferredDimension={groupBy === 'barcode' ? undefined : groupBy}
          />
        </Suspense>
      )}

      {/* Main Sortable Comparison Table with Pinned TOTAL & AVERAGE Rows */}
      {(() => {
        const showPrice = colPreset === 'essential' || colPreset === 'finance' || colPreset === 'all';
        const showCost = colPreset === 'finance' || colPreset === 'all';
        const showRevToCost = colPreset === 'finance' || colPreset === 'all';
        const showStock = colPreset === 'inventory' || colPreset === 'all';
        const showGmroiBcg = colPreset === 'essential' || colPreset === 'inventory' || colPreset === 'all';
        const showAction = groupBy === 'barcode' && (colPreset === 'inventory' || colPreset === 'all');
        const totalCols =
          1 + // Name
          1 + // Qty
          (showPrice ? 1 : 0) +
          (showCost ? 1 : 0) +
          1 + // Rev
          1 + // Profit
          1 + // Margin %
          (showRevToCost ? 1 : 0) +
          (showStock ? 1 : 0) +
          (showGmroiBcg ? 1 : 0) +
          (showAction ? 1 : 0);

        const fmtMoney = (v: number) => {
          if (!compactNum) return fmtVnd(v);
          const abs = Math.abs(v);
          if (abs >= 1_000_000_000) return `${(v / 1_000_000_000).toFixed(2)}B`;
          if (abs >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M`;
          if (abs >= 1_000) return `${Math.round(v / 1_000)}k`;
          return fmtNum(v);
        };

        const maxVisibleRev = Math.max(1, ...visibleRows.map((x: any) => Math.max(0, Number(x.rev || 0))));

        const marginPillCls = (m: number) =>
          m >= 40
            ? 'bg-emerald-50 text-[#1D5B39] border-emerald-200'
            : m >= 25
              ? 'bg-amber-50 text-amber-900 border-amber-200'
              : 'bg-rose-50 text-rose-800 border-rose-200';

        return (
      <div className="bg-white rounded-2xl border border-[#E6DDD1] shadow-sm overflow-hidden">
        <div className="px-4 py-3 border-b border-[#EFE7DC] flex flex-wrap items-center justify-between gap-2.5 bg-[#FAF7F2]">
          <div>
            <h3 className="font-extrabold text-sm text-[#3B281A] flex items-center gap-1.5">
              {quickView === 'bestsellers' ? <Flame className="w-4 h-4 text-[#234E36]" /> : quickView === 'slowmoving' ? <AlertTriangle className="w-4 h-4 text-amber-600" /> : <TrendingUp className="w-4 h-4 text-[#224B85]" />}
              {t(
                `Bảng So sánh Giá bán, Doanh thu, Chi phí & Lợi nhuận (${filteredSortedRows.length} dòng)`,
                `Price, Sales, Cost & Margin Comparison Table (${filteredSortedRows.length} rows)`
              )}
            </h3>
            <p className="text-[11px] text-[#6e5543]">
              {t(
                'Nhấn tiêu đề cột để sắp xếp ↑/↓ • Rê chuột lên số gọn để xem chính xác từng đồng VND.',
                'Click any header to sort ↑/↓ • Hover compact figures to view exact VND values.'
              )}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label={t('Chế độ cột', 'Column preset')}
              value={colPreset}
              onChange={(e) => setColPreset(e.target.value as any)}
              className="px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white text-xs font-bold text-[#3B281A] cursor-pointer"
            >
              <option value="essential">{t('Cột: Gọn dễ nhìn (7 cột)', 'Columns: Essential (7)')}</option>
              <option value="finance">{t('Cột: Tài chính & COGS', 'Columns: Finance & COGS')}</option>
              <option value="inventory">{t('Cột: Tồn kho & GMROI', 'Columns: Stock & GMROI')}</option>
              <option value="all">{t('Cột: Đầy đủ tất cả', 'Columns: Full (All)')}</option>
            </select>
            <select
              aria-label={t('Định dạng số', 'Number format')}
              value={compactNum ? 'compact' : 'full'}
              onChange={(e) => setCompactNum(e.target.value === 'compact')}
              className="px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white text-xs font-semibold text-[#563C28] cursor-pointer"
            >
              <option value="compact">{t('Số: Gọn (M / k)', 'Format: Compact (M/k)')}</option>
              <option value="full">{t('Số: Đầy đủ (VND)', 'Format: Exact VND')}</option>
            </select>
            <span className="text-[11px] text-[#6e5543] font-mono bg-white px-2 py-1 rounded-lg border border-[#EFE7DC]">
              <strong>{visibleRows.length}</strong> / <strong>{filteredSortedRows.length}</strong>
            </span>
          </div>
        </div>

        <div className="overflow-auto max-h-[72vh]">
          <table className="w-full text-xs border-collapse tabular-nums">
            <thead className="sticky top-0 z-20 shadow-[0_1px_0_0_#E6DDD1]">
              <tr className="bg-[#F6EFE4] border-b border-[#E6DDD1]">
                <SortTh
                  k="name"
                  label={
                    groupBy === 'category'
                      ? t('Ngành hàng', 'Category')
                      : groupBy === 'supplier'
                        ? t('Nhà cung cấp', 'Supplier')
                        : groupBy === 'family'
                          ? 'Family Product'
                          : groupBy === 'product_type'
                            ? t('Phân loại (Traffic / Manufacture)', 'Type (Traffic / Manufacture)')
                            : t('Barcode / Sản phẩm', 'Barcode / Product')
                  }
                  align="left"
                />
                <SortTh k="qty" label={t('SL bán', 'Qty')} sub="% • Δ%" />
                {showPrice && <SortTh k="avg_price" label={t('Giá bán TB', 'Avg Price')} sub={t('Δ% vs kỳ trước', 'Δ% vs prior')} />}
                {showCost && <SortTh k="cost" label={t('Chi phí (COGS)', 'Cost (COGS)')} sub="% • Δ%" />}
                <SortTh k="rev" label={t('Doanh thu', 'Revenue')} sub="% • Δ%" />
                <SortTh k="profit" label={t('Lợi nhuận', 'Profit')} sub="% • Δ%" />
                <SortTh k="margin_pct" label={t('Biên LN %', 'Margin %')} sub="Δpp" />
                {showRevToCost && <SortTh k="rev_to_cost_pct" label={t('DT / CP', 'Rev / Cost')} sub="% • x" />}
                {showStock && <SortTh k="stock_3001" label={t('Tồn 3001 / 9005', 'Stock 3001/9005')} sub={t('Vốn tồn 3001', '3001 Capital')} />}
                {showGmroiBcg && <SortTh k="gmroi_pct" label="BCG / GMROI" sub="%" />}
                {showAction && <th className="py-2.5 px-3 text-right text-[11px] font-bold text-[#6e5543]">{t('Tác vụ', 'Action')}</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EFE7DC]">
              {/* Pinned Row 1: TOTAL */}
              <tr className="bg-[#EFE7DA] font-bold border-b-2 border-[#D6BCA5]">
                <td className="py-3 px-3 text-[#3B281A] sticky left-0 z-10 bg-[#EFE7DA] shadow-[2px_0_4px_-2px_rgba(59,40,26,0.12)]">
                  <div className="text-xs font-extrabold">∑ {t('TỔNG CỘNG', 'TOTAL')}</div>
                  <div className="text-[10px] font-medium text-[#6e5543]">{sliceSummary.total.count} {t('dòng', 'rows')}</div>
                </td>
                <td className="py-3 px-3 text-right font-mono">
                  <div className="text-[13px]">{fmtNum(sliceSummary.total.qty)}</div>
                  <DeltaBadge val={sliceSummary.total.qty_delta_pct} />
                </td>
                {showPrice && (
                  <td className="py-3 px-3 text-right font-mono whitespace-nowrap" title={fmtVnd(sliceSummary.total.avg_price)}>
                    <div className="text-[13px]">{fmtMoney(sliceSummary.total.avg_price)}</div>
                    <DeltaBadge val={sliceSummary.total.price_delta_pct} />
                  </td>
                )}
                {showCost && (
                  <td className="py-3 px-3 text-right font-mono text-[#7C5638] whitespace-nowrap" title={fmtVnd(sliceSummary.total.cost)}>
                    <div className="text-[13px]">{fmtMoney(sliceSummary.total.cost)}</div>
                    <DeltaBadge val={sliceSummary.total.cost_delta_pct} />
                  </td>
                )}
                <td className="py-3 px-3 text-right font-mono text-[#224B85] whitespace-nowrap" title={fmtVnd(sliceSummary.total.rev)}>
                  <div className="text-[13px] font-extrabold">{fmtMoney(sliceSummary.total.rev)}</div>
                  <DeltaBadge val={sliceSummary.total.rev_delta_pct} />
                </td>
                <td className="py-3 px-3 text-right font-mono text-[#234E36] whitespace-nowrap" title={fmtVnd(sliceSummary.total.profit)}>
                  <div className="text-[13px] font-extrabold">{fmtMoney(sliceSummary.total.profit)}</div>
                  <DeltaBadge val={sliceSummary.total.profit_delta_pct} />
                </td>
                <td className="py-3 px-3 text-right font-mono">
                  <span className={`inline-block px-2 py-0.5 rounded-full border text-xs font-extrabold ${marginPillCls(sliceSummary.total.margin_pct)}`}>
                    {sliceSummary.total.margin_pct}%
                  </span>
                  <div className="mt-0.5"><DeltaBadge val={sliceSummary.total.margin_delta_pp} suffix="pp" /></div>
                </td>
                {showRevToCost && (
                  <td className="py-3 px-3 text-right font-mono text-[#3B281A]">
                    <div>{sliceSummary.total.rev_to_cost_pct}%</div>
                    <div className="text-[10px] text-[#224B85]">{sliceSummary.total.rev_to_cost_x}x</div>
                  </td>
                )}
                {showStock && (
                  <td className="py-3 px-3 text-right font-mono" title={fmtVnd(sliceSummary.total.inv_cost_3001)}>
                    <div>{fmtNum(sliceSummary.total.stock_3001)} / {fmtNum(sliceSummary.total.stock_9005)}</div>
                    <div className="text-[10px] text-[#6e5543]">{fmtMoney(sliceSummary.total.inv_cost_3001)}</div>
                  </td>
                )}
                {showGmroiBcg && (
                  <td className="py-3 px-3 text-right font-mono text-[#234E36]">
                    {sliceSummary.total.gmroi_pct}%
                  </td>
                )}
                {showAction && <td className="py-3 px-3 text-right text-[10px] text-[#6e5543]">—</td>}
              </tr>

              {/* Pinned Row 2: AVERAGE */}
              <tr className="bg-[#EEF4FC] font-semibold border-b-2 border-blue-200/80">
                <td className="py-2.5 px-3 text-[#224B85] sticky left-0 z-10 bg-[#EEF4FC] shadow-[2px_0_4px_-2px_rgba(34,75,133,0.12)]">
                  <div>x̄ {t('TRUNG BÌNH / DÒNG', 'AVERAGE / ROW')}</div>
                  <div className="text-[10px] font-normal text-[#6e5543]">{t(`Trên ${sliceSummary.avg.count} dòng có bán`, `Across ${sliceSummary.avg.count} active`)}</div>
                </td>
                <td className="py-2.5 px-3 text-right font-mono text-[#3B281A]">{fmtNum(sliceSummary.avg.qty)}</td>
                {showPrice && <td className="py-2.5 px-3 text-right font-mono text-[#C2410C] whitespace-nowrap" title={fmtVnd(sliceSummary.avg.avg_price)}>{fmtMoney(sliceSummary.avg.avg_price)}</td>}
                {showCost && <td className="py-2.5 px-3 text-right font-mono text-[#7C5638] whitespace-nowrap" title={fmtVnd(sliceSummary.avg.cost)}>{fmtMoney(sliceSummary.avg.cost)}</td>}
                <td className="py-2.5 px-3 text-right font-mono text-[#224B85] whitespace-nowrap" title={fmtVnd(sliceSummary.avg.rev)}>{fmtMoney(sliceSummary.avg.rev)}</td>
                <td className="py-2.5 px-3 text-right font-mono text-[#234E36] whitespace-nowrap" title={fmtVnd(sliceSummary.avg.profit)}>{fmtMoney(sliceSummary.avg.profit)}</td>
                <td className="py-2.5 px-3 text-right font-mono text-[#234E36]">{sliceSummary.avg.margin_pct}%</td>
                {showRevToCost && (
                  <td className="py-2.5 px-3 text-right font-mono text-[#3B281A]">
                    {sliceSummary.avg.rev_to_cost_pct}% <span className="text-[10px] text-[#224B85]">({sliceSummary.avg.rev_to_cost_x}x)</span>
                  </td>
                )}
                {showStock && (
                  <td className="py-2.5 px-3 text-right font-mono text-[#6e5543]">
                    {fmtNum(sliceSummary.avg.stock_3001)} / {fmtNum(sliceSummary.avg.stock_9005)}
                  </td>
                )}
                {showGmroiBcg && <td className="py-2.5 px-3 text-right font-mono text-[#234E36]">{sliceSummary.avg.gmroi_pct}%</td>}
                {showAction && <td className="py-2.5 px-3 text-right text-[10px] text-[#6e5543]">—</td>}
              </tr>

              {loading ? (
                <tr>
                  <td colSpan={totalCols} className="py-12 text-center text-[#6e5543]">
                    {t('Đang tổng hợp dữ liệu bán hàng & lợi nhuận...', 'Computing sales & margin analytics...')}
                  </td>
                </tr>
              ) : visibleRows.length === 0 ? (
                <tr>
                  <td colSpan={totalCols} className="py-12 text-center text-[#6e5543]">
                    {t('Không có dòng dữ liệu phù hợp với bộ lọc hiện tại.', 'No rows match the current filter.')}
                  </td>
                </tr>
              ) : (
                visibleRows.map((r: any, idx: number) => {
                  const bcg = BCG_META[r.bcg_quadrant] || BCG_META.DOG;
                  const displayName = groupBy === 'barcode'
                    ? pName(r.barcode, r.name, r.name_en)
                    : r.name;
                  const canExpand = groupBy !== 'barcode';
                  const isExpanded = canExpand && expandedKey === r.key;
                  const childRows = isExpanded ? (drilldownRows[r.key] || []) : [];
                  const isLoadingChild = drilldownLoading === r.key;
                  const revBarPct = r.rev > 0 ? Math.max(4, Math.min(100, Math.round((r.rev / maxVisibleRev) * 100))) : 0;
                  const rowBg = isExpanded
                    ? 'bg-[#EFE7DC]/70'
                    : idx % 2 === 1
                      ? 'bg-[#FCF9F4]'
                      : 'bg-white';
                  return (
                    <React.Fragment key={r.key}>
                    <tr
                      onClick={() => { if (canExpand) toggleRowDrilldown(r.key); }}
                      className={`transition-colors ${rowBg} ${
                        canExpand ? 'cursor-pointer hover:bg-[#F3EADF]' : 'hover:bg-[#F7F1E8]'
                      } ${isExpanded ? 'border-l-4 border-l-[#224B85]' : ''}`}
                    >
                      <td className={`py-3 px-3 max-w-[290px] sticky left-0 z-10 shadow-[2px_0_4px_-2px_rgba(59,40,26,0.08)] ${rowBg}`}>
                        <div className="flex items-center gap-1.5">
                          <span className="text-[10px] font-mono font-bold text-[#9C8B7A] w-5 shrink-0 text-right">#{idx + 1}</span>
                          {canExpand && (
                            isExpanded
                              ? <ChevronDown className="w-3.5 h-3.5 text-[#224B85] shrink-0" />
                              : <ChevronRight className="w-3.5 h-3.5 text-[#8E7C6D] shrink-0" />
                          )}
                          <div className="font-bold text-[#3B281A] truncate text-[12.5px]" title={displayName}>{displayName}</div>
                        </div>
                        <div className={`flex flex-wrap items-center gap-1.5 text-[10px] text-[#6e5543] mt-1 pl-6`}>
                          {groupBy === 'barcode' && <span className="font-mono bg-[#F4ECE0] px-1.5 py-0.5 rounded text-[#563C28]">{r.barcode}</span>}
                          {groupBy !== 'category' && r.category && <span className="truncate max-w-[115px]">{r.category}</span>}
                          {groupBy !== 'supplier' && r.supplier && <span className="text-[#8E7C6D] truncate max-w-[115px]">• {r.supplier}</span>}
                          {groupBy !== 'barcode' && (
                            <span className="font-mono text-[#224B85]">
                              {r.active_sold_skus}/{r.sku_count} SKU{r.slow_skus > 0 ? ` • ${r.slow_skus} slow` : ''}
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Qty */}
                      <td className="py-3 px-3 text-right font-mono">
                        <div className="text-[13px] font-extrabold text-[#3B281A]">{fmtNum(r.qty)}</div>
                        <div className="flex items-center justify-end gap-1 mt-0.5">
                          <span className="text-[10px] text-[#8E7C6D]">{r.qty_share_pct}%</span>
                          <DeltaBadge val={r.qty_delta_pct} />
                        </div>
                      </td>

                      {/* Avg Selling Price */}
                      {showPrice && (
                        <td className="py-3 px-3 text-right font-mono whitespace-nowrap" title={r.avg_price > 0 ? fmtVnd(r.avg_price) : ''}>
                          <div className="text-[13px] font-bold text-[#3B281A]">{r.avg_price > 0 ? fmtMoney(r.avg_price) : '—'}</div>
                          <div className="flex items-center justify-end gap-1 mt-0.5">
                            <DeltaBadge val={r.price_delta_pct} />
                            {r.promo_gap_pct > 3 && (
                              <span className="text-[9px] px-1 rounded bg-orange-50 text-orange-800 border border-orange-200" title={t('Chênh lệch so với giá niêm yết', 'Discount gap vs retail')}>
                                -{r.promo_gap_pct}%
                              </span>
                            )}
                          </div>
                        </td>
                      )}

                      {/* Cost */}
                      {showCost && (
                        <td className="py-3 px-3 text-right font-mono whitespace-nowrap" title={fmtVnd(r.cost)}>
                          <div className="text-[13px] text-[#7C5638] font-semibold">{fmtMoney(r.cost)}</div>
                          <div className="flex items-center justify-end gap-1 mt-0.5">
                            <span className="text-[10px] text-[#8E7C6D]">{r.cost_share_pct}%</span>
                            <DeltaBadge val={r.cost_delta_pct} />
                          </div>
                        </td>
                      )}

                      {/* Revenue with inline visual contribution bar */}
                      <td className="py-3 px-3 text-right font-mono whitespace-nowrap min-w-[115px]" title={fmtVnd(r.rev)}>
                        <div className="text-[13px] text-[#224B85] font-extrabold">{fmtMoney(r.rev)}</div>
                        <div className="w-full h-1.5 bg-[#EDF2F9] rounded-full overflow-hidden mt-1">
                          <div className="h-full bg-[#224B85]/75 rounded-full" style={{ width: `${revBarPct}%` }} />
                        </div>
                        <div className="flex items-center justify-end gap-1 mt-0.5">
                          <span className="text-[10px] text-[#8E7C6D]">{r.rev_share_pct}%</span>
                          <DeltaBadge val={r.rev_delta_pct} />
                        </div>
                      </td>

                      {/* Profit */}
                      <td className="py-3 px-3 text-right font-mono whitespace-nowrap" title={fmtVnd(r.profit)}>
                        <div className={`text-[13px] font-extrabold ${r.profit >= 0 ? 'text-[#234E36]' : 'text-rose-700'}`}>{fmtMoney(r.profit)}</div>
                        <div className="flex items-center justify-end gap-1 mt-0.5">
                          <span className="text-[10px] text-[#8E7C6D]">{r.profit_share_pct}%</span>
                          <DeltaBadge val={r.profit_delta_pct} />
                        </div>
                      </td>

                      {/* Margin % (Color-Coded Pill) */}
                      <td className="py-3 px-3 text-right font-mono">
                        <span className={`inline-block px-2 py-0.5 rounded-full border text-xs font-extrabold ${marginPillCls(r.margin_pct)}`}>
                          {r.margin_pct}%
                        </span>
                        <div className="mt-0.5"><DeltaBadge val={r.margin_delta_pp} suffix="pp" /></div>
                      </td>

                      {/* Rev / Cost */}
                      {showRevToCost && (
                        <td className="py-3 px-3 text-right font-mono">
                          <div className="font-bold text-[#3B281A]">{r.rev_to_cost_pct}%</div>
                          <div className="text-[10px] text-[#224B85] font-semibold">{r.rev_to_cost_x}x</div>
                        </td>
                      )}

                      {/* Stock 3001 / 9005 */}
                      {showStock && (
                        <td className="py-3 px-3 text-right font-mono" title={r.inv_cost_3001 > 0 ? fmtVnd(r.inv_cost_3001) : ''}>
                          <div className="font-semibold text-[#3B281A]">
                            <span className={r.qty > 0 && r.stock_3001 <= 2 ? 'text-rose-700 font-bold' : ''}>{fmtNum(r.stock_3001)}</span>
                            <span className="text-[#8E7C6D]"> / </span>
                            <span className="text-[#224B85]">{fmtNum(r.stock_9005)}</span>
                          </div>
                          <div className="flex items-center justify-end gap-1 mt-0.5 text-[10px] text-[#6e5543]">
                            <span>{r.inv_cost_3001 > 0 ? fmtMoney(r.inv_cost_3001) : '—'}</span>
                            {r.weeks_of_cover != null && r.weeks_of_cover > 0 && (
                              <span
                                title={t(`Số tuần tồn kho hiện tại (${r.weeks_of_cover} tuần theo tốc độ bán kỳ này)`, `${r.weeks_of_cover} weeks of stock cover at current velocity`)}
                                className={`px-1 rounded text-[9px] font-bold border ${
                                  r.weeks_of_cover < 2
                                    ? 'bg-rose-50 text-rose-700 border-rose-200'
                                    : r.weeks_of_cover > 26
                                      ? 'bg-amber-50 text-amber-800 border-amber-200'
                                      : 'bg-stone-50 text-[#6e5543] border-stone-200'
                                }`}
                              >
                                {r.weeks_of_cover}w
                              </span>
                            )}
                          </div>
                        </td>
                      )}

                      {/* BCG & GMROI */}
                      {showGmroiBcg && (
                        <td className="py-3 px-3 text-right">
                          <span className={`inline-block px-2 py-0.5 rounded-full border text-[10px] font-bold whitespace-nowrap ${bcg.cls}`}>
                            {lang === 'en' ? bcg.en : bcg.vi}
                          </span>
                          <div className="font-mono text-[10px] font-bold text-[#6e5543] mt-0.5">
                            GMROI {r.gmroi_pct}%
                            {r.annualized_gmroi_pct > 0 && Number(data?.annual_multiplier || 1) > 1.05 && (
                              <span className="text-[9px] font-normal text-[#234E36]"> ({r.annualized_gmroi_pct}%/yr)</span>
                            )}
                          </div>
                        </td>
                      )}

                      {/* Quick Action Links */}
                      {showAction && (
                        <td className="py-3 px-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            {onNavigate && r.stock_9005 > 0 && r.qty > 0 && (
                              <button
                                type="button"
                                onClick={() => onNavigate('warehouse', { subTab: 'wh9005', wh9005Sub: 'slips' })}
                                className="px-2 py-1 rounded-md bg-[#234E36] text-white text-[10px] font-semibold hover:bg-[#1b3d2a] cursor-pointer"
                                title={t('Mở Phiếu xuất Kho DC 9005 → Store 3001', 'Open DC 9005 → Store 3001 Dispatch Slips')}
                              >
                                + XK 9005
                              </button>
                            )}
                            {onNavigate && groupBy === 'barcode' && (r.bcg_quadrant === 'SLOW_MOVING' || r.bcg_quadrant === 'DOG') && canDo(user, 'merchandise.clearance', 'create') && (
                              <button
                                type="button"
                                onClick={() => onNavigate('merchandise', {
                                  subTab: 'clearance',
                                  prefillClearance: {
                                    barcode: r.barcode,
                                    product_name: r.name,
                                    supplier_name: r.supplier || '',
                                    stock_3001: Number(r.stock_3001) || 0,
                                    stock_9005: Number(r.stock_9005) || 0,
                                    cost_price: Number(r.cost_price) || (r.stock_3001 > 0 ? Math.round((r.inv_cost_3001 || 0) / r.stock_3001) : 0),
                                    retail_price: Number(r.retail_price) || Number(r.avg_price) || 0,
                                    tied_capital_vnd: Math.round((r.inv_cost_3001 || 0) + (r.inv_cost_9005 || 0)),
                                    source_reason: r.bcg_quadrant === 'SLOW_MOVING' ? 'BCG Slow-Moving' : 'Aging > 6M',
                                  },
                                })}
                                className="px-2 py-1 rounded-md bg-[#C97B35] text-white text-[10px] font-semibold hover:bg-[#a66224] cursor-pointer"
                                title={t('Tạo đề xuất Xả hàng / Clearance (RACI #5)', 'Propose Clearance / Markdown (RACI #5)')}
                              >
                                {t('Xả hàng', 'Clearance')}
                              </button>
                            )}
                            {onNavigate && (
                              <button
                                type="button"
                                onClick={() => onNavigate('warehouse', { subTab: 'aging', agingSearch: r.barcode })}
                                className="px-2 py-1 rounded-md bg-[#F8F4EC] border border-[#E6DDD1] text-[#563C28] text-[10px] font-semibold hover:bg-[#EFE7DC] cursor-pointer"
                                title={t('Xem tuổi tồn kho & lịch sử PO', 'Inspect Aging Stock & PO History')}
                              >
                                <Warehouse className="w-3 h-3 inline mr-0.5" />Aging
                              </button>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                    {isExpanded && (
                      <tr className="bg-[#FAF7F2]">
                        <td colSpan={totalCols} className="p-3 border-l-4 border-l-[#224B85]">
                          <div className="bg-white rounded-xl border border-[#D6BCA5] overflow-hidden">
                            <div className="px-3 py-2 bg-[#F8F4EC] border-b border-[#EFE7DC] flex flex-wrap items-center justify-between gap-2 text-[11px]">
                              <div className="font-bold text-[#3B281A]">
                                {t(
                                  `Chi tiết Barcode thuộc ${groupBy === 'supplier' ? 'Nhà cung cấp' : 'Ngành hàng'}: ${r.name} (${childRows.length} SKU)`,
                                  `Barcode Breakdown for ${groupBy === 'supplier' ? 'Supplier' : 'Category'}: ${r.name} (${childRows.length} SKUs)`
                                )}
                              </div>
                              <button
                                type="button"
                                onClick={e => { e.stopPropagation(); openFullBarcodeSlice(r.key); }}
                                className="px-2.5 py-1 rounded-lg bg-[#224B85] text-white font-semibold hover:bg-[#1a3a68] cursor-pointer"
                              >
                                {t('Mở toàn bảng Barcode này →', 'Open full Barcode table →')}
                              </button>
                            </div>
                            {isLoadingChild ? (
                              <div className="p-4 text-center text-xs text-[#6e5543]">
                                {t('Đang tải chi tiết các dòng barcode...', 'Loading barcode rows...')}
                              </div>
                            ) : childRows.length === 0 ? (
                              <div className="p-4 text-center text-xs text-[#6e5543]">
                                {t('Không có barcode nào trong nhóm này.', 'No barcodes found in this group.')}
                              </div>
                            ) : (
                              <div className="overflow-x-auto max-h-[360px] overflow-y-auto">
                                <table className="w-full text-[11px] border-collapse">
                                  <thead className="bg-[#FAF7F2] sticky top-0 border-b border-[#E6DDD1] text-[#6e5543]">
                                    <tr>
                                      <th className="py-1.5 px-2.5 text-left font-bold">{t('Barcode / Sản phẩm', 'Barcode / Product')}</th>
                                      <th className="py-1.5 px-2 text-right font-bold">{t('SL', 'Qty')}</th>
                                      <th className="py-1.5 px-2 text-right font-bold">{t('Giá bán TB', 'Avg Price')}</th>
                                      <th className="py-1.5 px-2 text-right font-bold">{t('Chi phí', 'COGS')}</th>
                                      <th className="py-1.5 px-2 text-right font-bold">{t('Doanh thu', 'Revenue')}</th>
                                      <th className="py-1.5 px-2 text-right font-bold">{t('Lợi nhuận', 'Profit')}</th>
                                      <th className="py-1.5 px-2 text-right font-bold">{t('LN/DT %', 'Margin %')}</th>
                                      <th className="py-1.5 px-2 text-right font-bold">{t('DT/CP', 'Rev/Cost')}</th>
                                      <th className="py-1.5 px-2 text-right font-bold">{t('Tồn 3001/9005', '3001/9005')}</th>
                                      <th className="py-1.5 px-2 text-right font-bold">BCG</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-[#EFE7DC]">
                                    {childRows.map((cr: any) => {
                                      const cBcg = BCG_META[cr.bcg_quadrant] || BCG_META.DOG;
                                      const cName = pName(cr.barcode, cr.name, cr.name_en);
                                      return (
                                        <tr key={cr.barcode} className="hover:bg-[#FAF7F2]">
                                          <td className="py-1.5 px-2.5 max-w-[260px]">
                                            <div className="font-semibold text-[#3B281A] truncate" title={cName}>{cName}</div>
                                            <div className="font-mono text-[10px] text-[#6e5543]">
                                              {cr.barcode}
                                              {groupBy === 'supplier' && cr.category ? ` • ${cr.category}` : ''}
                                              {groupBy === 'category' && cr.supplier ? ` • ${cr.supplier}` : ''}
                                            </div>
                                          </td>
                                          <td className="py-1.5 px-2 text-right font-mono font-bold">{fmtNum(cr.qty)}</td>
                                          <td className="py-1.5 px-2 text-right font-mono whitespace-nowrap">{cr.avg_price > 0 ? fmtVnd(cr.avg_price) : '—'}</td>
                                          <td className="py-1.5 px-2 text-right font-mono whitespace-nowrap text-[#7C5638]">{fmtVnd(cr.cost)}</td>
                                          <td className="py-1.5 px-2 text-right font-mono whitespace-nowrap font-bold text-[#224B85]">{fmtVnd(cr.rev)}</td>
                                          <td className={`py-1.5 px-2 text-right font-mono whitespace-nowrap font-bold ${cr.profit >= 0 ? 'text-[#234E36]' : 'text-rose-700'}`}>{fmtVnd(cr.profit)}</td>
                                          <td className="py-1.5 px-2 text-right font-mono font-bold">{cr.margin_pct}%</td>
                                          <td className="py-1.5 px-2 text-right font-mono whitespace-nowrap">{cr.rev_to_cost_pct}% ({cr.rev_to_cost_x}x)</td>
                                          <td className="py-1.5 px-2 text-right font-mono whitespace-nowrap">{fmtNum(cr.stock_3001)} / {fmtNum(cr.stock_9005)}</td>
                                          <td className="py-1.5 px-2 text-right">
                                            <span className={`inline-block px-1.5 py-0.5 rounded-full border text-[9px] font-bold whitespace-nowrap ${cBcg.cls}`}>
                                              {lang === 'en' ? cBcg.en : cBcg.vi}
                                            </span>
                                          </td>
                                        </tr>
                                      );
                                    })}
                                  </tbody>
                                </table>
                              </div>
                            )}
                          </div>
                        </td>
                      </tr>
                    )}
                    </React.Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Load More Pagination */}
        {visibleLimit < filteredSortedRows.length && (
          <div className="p-3 bg-[#FAF7F2] border-t border-[#EFE7DC] flex items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => setVisibleLimit(v => v + 50)}
              className="px-4 py-1.5 rounded-lg bg-white border border-[#E6DDD1] text-xs font-semibold text-[#3B281A] hover:bg-[#EFE7DC] cursor-pointer"
            >
              {t(`Xem thêm 50 dòng (còn ${filteredSortedRows.length - visibleLimit})`, `Load 50 more (${filteredSortedRows.length - visibleLimit} left)`)}
            </button>
            <button
              type="button"
              onClick={() => setVisibleLimit(filteredSortedRows.length)}
              className="px-3 py-1.5 rounded-lg bg-[#3B281A] text-white text-xs font-semibold hover:bg-[#563C28] cursor-pointer"
            >
              {t(`Hiện tất cả (${filteredSortedRows.length})`, `Show all (${filteredSortedRows.length})`)}
            </button>
          </div>
        )}
      </div>
        );
      })()}
    </div>
  );
}
