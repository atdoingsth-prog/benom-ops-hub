import React, { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpDown,
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  Download,
  Eye,
  EyeOff,
  Layers,
  Palette,
  RefreshCw,
  Search,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import { apiGet, fmtNum, fmtVnd, getAuthToken, NavIntent } from '../api';
import { useI18n } from '../i18n';
import type { AxisMode, PortfolioBubble, PortfolioMedians } from './ProductPortfolioBubbleChart';

const ProductPortfolioBubbleChart = lazy(() => import('./ProductPortfolioBubbleChart'));

interface CategoryRoleRow {
  bm: string;
  business_model: string;
  category: string;
  revenue: number;
  cogs: number;
  profit: number;
  units_sold: number;
  cash_in_stock: number;
  stock_qty_total: number;
  sku_count: number;
  rev_share_pct: number;
  unit_share_pct: number;
  margin_pct: number;
  role: 'Revenue driver' | 'Traffic driver' | 'Balanced';
}

interface DesignDimRow {
  label: string;
  sku_count: number;
  units_sold: number;
  revenue: number;
  profit: number;
  stock_qty_total: number;
  cash_in_stock: number;
  margin_pct: number;
  sell_through_pct: number;
}

interface PortfolioResponse {
  meta: {
    period_mode: string;
    period: string;
    months_included: string[];
    window_months: number;
    period_label: string;
    latest_month_3001: string;
    latest_month_9005: string;
    preset: string;
    group_by: string;
    hide_seasonal: boolean;
    min_months: number;
    total_skus: number;
    total_groups: number;
    capped_groups: number;
  };
  kpis: {
    revenue_total: number;
    profit_total: number;
    units_total: number;
    rev_per_month: number;
    profit_per_month: number;
    margin_pct: number;
    cash_in_stock: number;
    stock_qty_total: number;
    sell_through_pct: number;
    gmroi: number;
    action_counts: Record<string, number>;
  };
  medians: PortfolioMedians;
  bubbles: PortfolioBubble[];
  category_roles: CategoryRoleRow[];
  design_view: {
    by_color: DesignDimRow[];
    by_material: DesignDimRow[];
  };
  filters: {
    months: string[];
    quarters: string[];
    years: string[];
    categories: string[];
    families: string[];
    suppliers: string[];
  };
}

interface Props {
  onToast: (msg: string, tone?: 'ok' | 'err') => void;
  onNavigate?: (tab: string, intent?: NavIntent) => void;
}

const ACTION_META: Record<string, { vi: string; en: string; cls: string }> = {
  expand_reorder: { vi: 'Mở rộng / Đặt thêm', en: 'Expand / Reorder', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  fix_margin: { vi: 'Chỉnh giá / Margin', en: 'Fix Margin', cls: 'bg-red-50 text-red-800 border-red-200' },
  overstocked: { vi: 'Tồn cao (>18T)', en: 'Overstocked (>18M)', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  slow_seller: { vi: 'Bán chậm (<20%)', en: 'Slow Seller', cls: 'bg-rose-50 text-rose-800 border-rose-200' },
  wait_for_data: { vi: 'Chờ dữ liệu (<6T)', en: 'Wait (<6M)', cls: 'bg-sky-50 text-sky-800 border-sky-200' },
  healthy: { vi: 'Ổn định', en: 'Healthy', cls: 'bg-stone-100 text-stone-700 border-stone-200' },
};

export default function ProductPortfolioPanel({ onToast, onNavigate }: Props) {
  const { t } = useI18n();

  // Filter states (Anti-Double-Fetch: never call setPeriod inside load)
  const [preset, setPreset] = useState<'all' | 'furniture_mfg' | 'small_mfg' | 'tb_supplier'>('furniture_mfg');
  const [groupBy, setGroupBy] = useState<string>('design_line');
  const [periodMode, setPeriodMode] = useState<string>('ytd');
  const [period, setPeriod] = useState<string>('');
  const [hideSeasonal, setHideSeasonal] = useState<boolean>(true);
  const [minMonths, setMinMonths] = useState<number>(0);

  // Local instant UI controls (0 API calls)
  const [axisMode, setAxisMode] = useState<AxisMode>('portfolio');
  const [showLabels, setShowLabels] = useState<boolean>(true);
  const [chartFullscreen, setChartFullscreen] = useState<boolean>(false);
  const [selectedBubbleId, setSelectedBubbleId] = useState<string | null>(null);
  const [actionFilter, setActionFilter] = useState<string>('ALL');
  const [searchText, setSearchText] = useState<string>('');
  const [sortCol, setSortCol] = useState<string>('rev_per_month');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [openCatRoles, setOpenCatRoles] = useState<boolean>(false);
  const [openDesignView, setOpenDesignView] = useState<boolean>(false);

  const [data, setData] = useState<PortfolioResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [exporting, setExporting] = useState<boolean>(false);
  const [reloadTick, setReloadTick] = useState<number>(0);

  const queryString = useMemo(() => {
    const qs = new URLSearchParams();
    qs.set('preset', preset);
    qs.set('group_by', groupBy);
    qs.set('period_mode', periodMode);
    if (period && ['month', 'quarter', 'year'].includes(periodMode)) qs.set('period', period);
    qs.set('hide_seasonal', hideSeasonal ? '1' : '0');
    if (minMonths > 0) qs.set('min_months', String(minMonths));
    return qs.toString();
  }, [preset, groupBy, periodMode, period, hideSeasonal, minMonths]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    apiGet<PortfolioResponse>(`/api/merchandise/portfolio-matrix?${queryString}`, { cacheMs: 120000 })
      .then(res => {
        if (!alive) return;
        setData(res);
      })
      .catch(err => {
        if (!alive) return;
        onToast(err?.message || t('Lỗi tải Ma trận Danh mục', 'Failed to load Portfolio Matrix'), 'err');
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => { alive = false; };
  }, [queryString, reloadTick]);

  useEffect(() => {
    if (!chartFullscreen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setChartFullscreen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [chartFullscreen]);

  const applyPreset = (p: 'all' | 'furniture_mfg' | 'small_mfg' | 'tb_supplier') => {
    setPreset(p);
    setSelectedBubbleId(null);
    if (p === 'tb_supplier') {
      setGroupBy('supplier');
    } else if (p === 'furniture_mfg' || p === 'small_mfg') {
      setGroupBy('design_line');
    }
    if (p === 'small_mfg') setHideSeasonal(true);
  };

  const handleExportExcel = async () => {
    setExporting(true);
    try {
      const token = getAuthToken();
      const resp = await fetch(`/api/merchandise/portfolio-matrix/export?${queryString}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Benom_Product_Portfolio_${preset}_${groupBy}.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
      onToast(t('Đã xuất file Excel Ma trận Danh mục (3 sheets)', 'Exported Portfolio Matrix Excel (3 sheets)'));
    } catch (e: any) {
      onToast(e?.message || t('Lỗi xuất Excel', 'Excel export failed'), 'err');
    } finally {
      setExporting(false);
    }
  };

  const selectedBubble = useMemo(() => {
    if (!selectedBubbleId || !data?.bubbles) return null;
    return data.bubbles.find(b => b.id === selectedBubbleId) || null;
  }, [selectedBubbleId, data?.bubbles]);

  // Auto-generated BA / PM / Finance Product View commentary (inspired by Slides 19-21)
  const autoInsights = useMemo(() => {
    if (!data?.bubbles?.length) return [];
    const bs = data.bubbles;
    const heroes = bs.filter(b => b.quadrant === 'hero' && !b.negative_margin).slice(0, 4);
    const negMargins = bs.filter(b => b.negative_margin).sort((a, b) => a.margin_pct - b.margin_pct).slice(0, 3);
    const overstocked = bs.filter(b => b.action_code === 'overstocked').sort((a, b) => b.cash_in_stock - a.cash_in_stock).slice(0, 4);
    const reorderUrgent = bs.filter(b => b.action_code === 'expand_reorder' && b.stock_cover_months < 3).slice(0, 4);
    const slowSellers = bs.filter(b => b.action_code === 'slow_seller').sort((a, b) => b.cash_in_stock - a.cash_in_stock).slice(0, 4);

    const lines: { tone: 'good' | 'warn' | 'danger' | 'info'; text: string }[] = [];
    if (heroes.length) {
      lines.push({
        tone: 'good',
        text: t(
          `Nhóm Hero dẫn đầu: ${heroes.map(x => `${x.label} (${x.margin_pct}%)`).join(', ')} — bán đều và biên lợi nhuận tốt, ưu tiên giữ tồn an toàn.`,
          `Leading Hero group: ${heroes.map(x => `${x.label} (${x.margin_pct}%)`).join(', ')} — strong velocity and healthy margin.`
        ),
      });
    }
    if (negMargins.length) {
      lines.push({
        tone: 'danger',
        text: t(
          `Cảnh báo lỗ biên (<0%): ${negMargins.map(x => `${x.label} (${x.margin_pct}%)`).join(', ')} — càng bán càng lỗ, cần rà soát giá vốn/giá bán ngay.`,
          `Negative margin alert: ${negMargins.map(x => `${x.label} (${x.margin_pct}%)`).join(', ')} — review pricing/COGS immediately.`
        ),
      });
    }
    if (reorderUrgent.length) {
      lines.push({
        tone: 'info',
        text: t(
          `Cần đặt hàng sớm (<3T tồn): ${reorderUrgent.map(x => `${x.label} (${x.stock_cover_months}T)`).join(', ')} — tránh đứt hàng mất doanh thu.`,
          `Reorder soon (<3M cover): ${reorderUrgent.map(x => `${x.label} (${x.stock_cover_months}M)`).join(', ')} — avoid stockout.`
        ),
      });
    }
    if (overstocked.length) {
      lines.push({
        tone: 'warn',
        text: t(
          `Giam vốn tồn kho (>18T phủ): ${overstocked.map(x => `${x.label} (${fmtVnd(x.cash_in_stock)})`).join(', ')} — ngưng đặt thêm, tối ưu MOQ / xả biến thể chậm.`,
          `Cash-heavy (>18M cover): ${overstocked.map(x => `${x.label} (${fmtVnd(x.cash_in_stock)})`).join(', ')} — pause reorder & trim slow variants.`
        ),
      });
    }
    if (slowSellers.length) {
      lines.push({
        tone: 'danger',
        text: t(
          `Bán chậm (Sell-through <20% sau ≥6T): ${slowSellers.map(x => `${x.label} (${x.sell_through_pct}%)`).join(', ')} — cân nhắc Clearance hoặc thay thiết kế.`,
          `Slow sellers (<20% ST after ≥6M): ${slowSellers.map(x => `${x.label} (${x.sell_through_pct}%)`).join(', ')} — consider Clearance or redesign.`
        ),
      });
    }
    return lines;
  }, [data?.bubbles, t]);

  const tableRows = useMemo(() => {
    if (!data?.bubbles) return [];
    const q = searchText.trim().toLowerCase();
    const list = data.bubbles.filter(b => {
      if (actionFilter !== 'ALL' && b.action_code !== actionFilter) return false;
      if (q && !`${b.label} ${b.sublabel} ${b.category} ${b.supplier}`.toLowerCase().includes(q)) return false;
      return true;
    });
    return [...list].sort((a: any, b: any) => {
      const av = a[sortCol] ?? 0;
      const bv = b[sortCol] ?? 0;
      if (typeof av === 'string') return sortDir === 'asc' ? av.localeCompare(bv) : bv.localeCompare(av);
      return sortDir === 'asc' ? av - bv : bv - av;
    });
  }, [data?.bubbles, actionFilter, searchText, sortCol, sortDir]);

  const toggleSort = (col: string) => {
    if (sortCol === col) setSortDir(d => (d === 'desc' ? 'asc' : 'desc'));
    else { setSortCol(col); setSortDir('desc'); }
  };

  const kpis = data?.kpis;

  return (
    <div className="space-y-4">
      {/* Header & Presets Card */}
      <div className="bg-white rounded-2xl border border-[#E6DDD1] p-4 shadow-xs space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center justify-center w-8 h-8 rounded-xl bg-gradient-to-br from-[#2F6B4A] to-[#1C422D] text-white">
                <Sparkles className="w-4 h-4" />
              </span>
              <div>
                <h2 className="text-base font-bold text-[#2B1D13]">
                  {t('Ma trận Danh mục & Xu hướng Sản phẩm (Bubble Matrix)', 'Product Portfolio & Trend Bubble Matrix')}
                </h2>
                <p className="text-xs text-[#7A6351]">
                  {t(
                    'Góc nhìn BA · Product Management · Finance — Doanh thu (-VAT), Biên LN, Vốn tồn kho (3001 + 9005), Tốc độ Moving & GMROI',
                    'BA · Product Management · Finance View — Net Revenue (excl. VAT), Margin, Stock Capital (3001 + 9005), Velocity & GMROI'
                  )}
                  {data?.meta?.period_label ? ` • ${data.meta.period_label}` : ''}
                </p>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setReloadTick(n => n + 1)}
              className="px-3 py-1.5 rounded-lg border border-[#D6BCA5] bg-white hover:bg-[#FAF7F2] text-xs font-semibold text-[#3B281A] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              {t('Làm mới', 'Refresh')}
            </button>
            <button
              type="button"
              disabled={exporting}
              onClick={handleExportExcel}
              className="px-3 py-1.5 rounded-lg bg-[#2F6B4A] hover:bg-[#235238] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <Download className="w-3.5 h-3.5" />
              {exporting ? t('Đang xuất...', 'Exporting...') : t('Xuất Excel (3 sheets)', 'Export Excel')}
            </button>
          </div>
        </div>

        {/* 1-Tap Slide Presets */}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-[#8C7564] mr-1">
            {t('Bộ lọc nhanh:', 'Presets:')}
          </span>
          {[
            { id: 'furniture_mfg', vi: 'Nội thất (Own-made)', en: 'Furniture (Own-made)' },
            { id: 'small_mfg', vi: 'Đồ nhỏ, Vải & Thờ cúng (Own-made)', en: 'Small items, Textiles & Altar' },
            { id: 'tb_supplier', vi: 'Traffic Builder theo NCC', en: 'Traffic Builder by Supplier' },
            { id: 'all', vi: 'Toàn bộ Danh mục', en: 'All Portfolio' },
          ].map(p => (
            <button
              key={p.id}
              type="button"
              onClick={() => applyPreset(p.id as any)}
              className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition cursor-pointer ${
                preset === p.id
                  ? 'bg-[#3B281A] text-white border-[#3B281A] shadow-xs'
                  : 'bg-[#FAF7F2] text-[#4E3828] border-[#E0D4C5] hover:bg-[#F1E8DC]'
              }`}
            >
              {t(p.vi, p.en)}
            </button>
          ))}
        </div>

        {/* Compact Period & Grouping Row */}
        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#F2EAE0]">
          <select
            value={periodMode}
            onChange={e => { setPeriodMode(e.target.value); setPeriod(''); }}
            className="px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white text-xs text-[#3B281A]"
          >
            <option value="ytd">{t('Kỳ: Lũy kế năm (YTD)', 'Period: YTD')}</option>
            <option value="12m">{t('Kỳ: 12 tháng gần nhất', 'Period: Last 12M')}</option>
            <option value="6m">{t('Kỳ: 6 tháng gần nhất', 'Period: Last 6M')}</option>
            <option value="3m">{t('Kỳ: 3 tháng gần nhất', 'Period: Last 3M')}</option>
            <option value="all">{t('Kỳ: Toàn bộ dữ liệu', 'Period: All Time')}</option>
            <option value="month">{t('Chọn Tháng cụ thể', 'Specific Month')}</option>
            <option value="quarter">{t('Chọn Quý cụ thể', 'Specific Quarter')}</option>
            <option value="year">{t('Chọn Năm cụ thể', 'Specific Year')}</option>
          </select>

          {['month', 'quarter', 'year'].includes(periodMode) && (
            <select
              value={period || data?.meta.period || ''}
              onChange={e => setPeriod(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white text-xs text-[#3B281A]"
            >
              {(periodMode === 'month'
                ? data?.filters.months || []
                : periodMode === 'quarter'
                  ? data?.filters.quarters || []
                  : data?.filters.years || []
              ).map(opt => (
                <option key={opt} value={opt}>{opt}</option>
              ))}
            </select>
          )}

          <select
            value={groupBy}
            onChange={e => { setGroupBy(e.target.value); setSelectedBubbleId(null); }}
            className="px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white text-xs font-semibold text-[#3B281A]"
          >
            <option value="design_line">{t('Nhóm: Dòng SP (Design Line)', 'Group: Design Line')}</option>
            <option value="barcode">{t('Nhóm: Barcode / SKU (Top 120)', 'Group: Barcode / SKU')}</option>
            <option value="category">{t('Nhóm: Ngành hàng (Category)', 'Group: Category')}</option>
            <option value="family">{t('Nhóm: Product Family', 'Group: Product Family')}</option>
            <option value="sub_family">{t('Nhóm: Sub Family', 'Group: Sub Family')}</option>
            <option value="supplier">{t('Nhóm: Nhà cung cấp (NCC)', 'Group: Supplier')}</option>
          </select>

          <label className="inline-flex items-center gap-1.5 text-xs text-[#5C4636] cursor-pointer select-none ml-1">
            <input
              type="checkbox"
              checked={hideSeasonal}
              onChange={e => setHideSeasonal(e.target.checked)}
              className="rounded border-[#C9B9A6]"
            />
            {t('Ẩn hàng mùa vụ (Lì xì / Thiệp)', 'Hide seasonal (Lucky-money / Cards)')}
          </label>
          <label className="inline-flex items-center gap-1.5 text-xs text-[#5C4636] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={minMonths >= 3}
              onChange={e => setMinMonths(e.target.checked ? 3 : 0)}
              className="rounded border-[#C9B9A6]"
            />
            {t('Chỉ SKU ≥ 3T lên kệ', 'Only SKUs ≥ 3M on shelf')}
          </label>
          {data?.meta && (
            <span className="ml-auto text-[11px] text-[#8C7564]">
              {fmtNum(data.meta.total_skus)} SKU → <strong>{fmtNum(data.meta.capped_groups)}</strong> {t('bong bóng', 'bubbles')}
              {data.meta.total_groups > data.meta.capped_groups ? ` (Top ${data.meta.capped_groups}/${data.meta.total_groups})` : ''}
              {' · '}Tồn: 3001 ({data.meta.latest_month_3001}) + 9005 ({data.meta.latest_month_9005})
            </span>
          )}
        </div>
      </div>

      {/* KPI Summary Strip */}
      {kpis && (
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          <div className="bg-white rounded-xl border border-[#E6DDD1] p-3">
            <div className="text-[11px] text-[#7A6351] font-medium">{t('Doanh thu / tháng (-VAT)', 'Revenue / Month (excl. VAT)')}</div>
            <div className="text-lg font-bold text-[#2B1D13] mt-0.5">{fmtVnd(kpis.rev_per_month)}</div>
            <div className="text-[11px] text-[#8C7564]">{t('Tổng kỳ:', 'Total:')} {fmtVnd(kpis.revenue_total)}</div>
          </div>
          <div className="bg-white rounded-xl border border-[#E6DDD1] p-3">
            <div className="text-[11px] text-[#7A6351] font-medium">{t('Lợi nhuận / tháng & Margin', 'Profit / Month & Margin')}</div>
            <div className="flex items-baseline gap-2 mt-0.5">
              <span className="text-lg font-bold text-emerald-700">{fmtVnd(kpis.profit_per_month)}</span>
              <span className={`text-xs font-bold px-1.5 py-0.5 rounded ${kpis.margin_pct < 25 ? 'bg-amber-50 text-amber-700' : 'bg-emerald-50 text-emerald-700'}`}>
                {kpis.margin_pct}%
              </span>
            </div>
            <div className="text-[11px] text-[#8C7564]">{t('Tổng LN:', 'Total Profit:')} {fmtVnd(kpis.profit_total)}</div>
          </div>
          <div className="bg-white rounded-xl border border-[#E6DDD1] p-3">
            <div className="text-[11px] text-[#7A6351] font-medium">{t('Vốn tồn kho (3001 + 9005)', 'Cash in Stock (3001 + 9005)')}</div>
            <div className="text-lg font-bold text-[#3B281A] mt-0.5">{fmtVnd(kpis.cash_in_stock)}</div>
            <div className="text-[11px] text-[#8C7564]">{fmtNum(kpis.stock_qty_total)} pcs {t('tồn cuối', 'on hand')}</div>
          </div>
          <div className="bg-white rounded-xl border border-[#E6DDD1] p-3">
            <div className="text-[11px] text-[#7A6351] font-medium">{t('Sell-through & Hiệu quả vốn (GMROI)', 'Sell-through & GMROI')}</div>
            <div className="flex items-baseline gap-2 mt-0.5">
              <span className="text-lg font-bold text-[#224B85]">{kpis.sell_through_pct}%</span>
              <span className="text-xs font-bold text-[#6B3E75] bg-purple-50 px-1.5 py-0.5 rounded">GMROI {kpis.gmroi}x</span>
            </div>
            <div className="text-[11px] text-[#8C7564]">{fmtNum(kpis.units_total)} pcs {t('đã bán', 'sold')}</div>
          </div>
          <div className="bg-white rounded-xl border border-[#E6DDD1] p-3 col-span-2 lg:col-span-1">
            <div className="text-[11px] text-[#7A6351] font-medium">{t('Cảnh báo Hành động', 'Action Signals')}</div>
            <div className="flex flex-wrap gap-1 mt-1.5">
              <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-800 text-[10.5px] font-semibold">
                Hero: {kpis.action_counts.expand_reorder || 0}
              </span>
              <span className="px-1.5 py-0.5 rounded bg-red-50 text-red-800 text-[10.5px] font-semibold">
                Margin: {kpis.action_counts.fix_margin || 0}
              </span>
              <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 text-[10.5px] font-semibold">
                &gt;18T: {kpis.action_counts.overstocked || 0}
              </span>
              <span className="px-1.5 py-0.5 rounded bg-rose-50 text-rose-800 text-[10.5px] font-semibold">
                Slow: {kpis.action_counts.slow_seller || 0}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Main Bubble Chart + Product View Commentary */}
      <div
        className={
          chartFullscreen
            ? 'fixed inset-0 z-50 bg-[#FAF7F2] p-4 flex flex-col gap-3 overflow-hidden'
            : 'bg-white rounded-2xl border border-[#E6DDD1] p-4 shadow-xs space-y-3'
        }
      >
        {/* Axis Mode Switcher + Chart Toggles */}
        <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex flex-wrap items-center gap-1.5">
            {[
              { id: 'portfolio', vi: '1. Portfolio (SL × DT × Vốn)', en: '1. Portfolio (Units × Rev × Cash)' },
              { id: 'finance', vi: '2. Tài chính (Sell-through × Margin)', en: '2. Finance (ST% × Margin%)' },
              { id: 'moving', vi: '3. Moving (Stock Cover × LN)', en: '3. Moving (Cover × Profit)' },
              { id: 'gmroi', vi: '4. Vốn (GMROI × LN)', en: '4. Capital (GMROI × Profit)' },
            ].map(m => (
              <button
                key={m.id}
                type="button"
                onClick={() => setAxisMode(m.id as AxisMode)}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition cursor-pointer ${
                  axisMode === m.id
                    ? 'bg-[#2F6B4A] text-white border-[#2F6B4A]'
                    : 'bg-[#FAF7F2] text-[#4E3828] border-[#E0D4C5] hover:bg-[#F0E6D8]'
                }`}
              >
                {t(m.vi, m.en)}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowLabels(s => !s)}
              className="px-2.5 py-1.5 rounded-lg text-xs font-semibold border border-[#D6BCA5] bg-white text-[#4E3828] hover:bg-[#FAF7F2] inline-flex items-center gap-1 cursor-pointer"
            >
              {showLabels ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              {showLabels ? t('Ẩn nhãn', 'Hide Labels') : t('Hiện nhãn', 'Show Labels')}
            </button>
          </div>
        </div>

        {/* Chart + Right-side Product View Callout */}
        <div className={chartFullscreen ? 'flex-1 min-h-0 flex flex-col' : 'grid grid-cols-1 xl:grid-cols-4 gap-4'}>
          <div className={chartFullscreen ? 'flex-1 min-h-0' : 'xl:col-span-3'}>
            <Suspense
              fallback={
                <div className="h-[460px] flex items-center justify-center text-xs text-[#6e5543] bg-[#FAF7F2] rounded-xl border border-[#E6DDD1]">
                  {t('Đang tải biểu đồ Bubble Matrix...', 'Loading Bubble Matrix chart...')}
                </div>
              }
            >
              {data ? (
                <ProductPortfolioBubbleChart
                  bubbles={data.bubbles}
                  medians={data.medians}
                  axisMode={axisMode}
                  selectedId={selectedBubbleId}
                  showLabels={showLabels}
                  isFullscreen={chartFullscreen}
                  onToggleFullscreen={() => setChartFullscreen(f => !f)}
                  onSelect={(b) => {
                    setSelectedBubbleId(prev => (prev === b.id ? null : b.id));
                    if (chartFullscreen) setChartFullscreen(false);
                  }}
                />
              ) : (
                <div className="h-[460px] flex items-center justify-center text-xs text-[#6e5543] bg-[#FAF7F2] rounded-xl border border-[#E6DDD1]">
                  {t('Đang phân tích dữ liệu...', 'Analyzing portfolio data...')}
                </div>
              )}
            </Suspense>
          </div>

          {/* Product View Insight Box (hidden in fullscreen so chart gets 100% viewport) */}
          {!chartFullscreen && (
          <div className="bg-[#F6F1EA] rounded-xl border border-[#E6DDD1] p-4 flex flex-col justify-between space-y-3">
            <div className="space-y-2.5">
              <div className="flex items-center gap-1.5 text-sm font-bold text-[#2B1D13]">
                <TrendingUp className="w-4 h-4 text-[#2F6B4A]" />
                {t('Nhận định nhanh (Product & Finance View)', 'Product & Finance View')}
              </div>
              {autoInsights.length === 0 ? (
                <p className="text-xs text-[#6e5543]">{t('Chưa có đủ dữ liệu để tổng hợp nhận định.', 'Not enough data for automated commentary.')}</p>
              ) : (
                <ul className="space-y-2 text-xs leading-relaxed text-[#3B281A]">
                  {autoInsights.map((ins, i) => (
                    <li key={i} className="flex items-start gap-2">
                      <span
                        className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${
                          ins.tone === 'good'
                            ? 'bg-emerald-600'
                            : ins.tone === 'danger'
                              ? 'bg-red-600'
                              : ins.tone === 'warn'
                                ? 'bg-amber-600'
                                : 'bg-sky-600'
                        }`}
                      />
                      <span>{ins.text}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="pt-3 border-t border-[#E2D6C7] text-[11px] text-[#6e5543] space-y-1">
              <div className="font-semibold text-[#3B281A]">{t('Hướng dẫn đọc nhanh:', 'Quick Guide:')}</div>
              <div>• {t('Giữ Ctrl + cuộn chuột để phóng to/thu nhỏ vùng bất kỳ; kéo chuột để di chuyển khi đang zoom.', 'Hold Ctrl + scroll to zoom into any region; drag to pan when zoomed.')}</div>
              <div>• {t('Click vào bất kỳ bong bóng nào để mở bảng chi tiết SKU & nút hành động (PO / Clearance / Aging).', 'Click any bubble to drill down into child SKUs & action links.')}</div>
              <div>• {t('Đường đứt nét là trung vị (Median) của nhóm đang lọc.', 'Dashed lines represent the active group median.')}</div>
            </div>
          </div>
          )}
        </div>
      </div>

      {/* Selected Bubble Drill-Down Panel */}
      {selectedBubble && (
        <div className="bg-white rounded-2xl border-2 border-[#3B281A]/30 p-4 shadow-sm space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#EFE7DC]">
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-bold text-[#2B1D13]">
                  {t('Chi tiết SKU thuộc nhóm:', 'SKU Drill-Down:')} {selectedBubble.label}
                </h3>
                <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border ${(ACTION_META[selectedBubble.action_code] || ACTION_META.healthy).cls}`}>
                  {t((ACTION_META[selectedBubble.action_code] || ACTION_META.healthy).vi, (ACTION_META[selectedBubble.action_code] || ACTION_META.healthy).en)}
                </span>
              </div>
              <p className="text-xs text-[#7A6351] mt-0.5">
                {selectedBubble.sku_count} SKU · {selectedBubble.months_on_shelf}T · DT/T: <strong>{fmtVnd(selectedBubble.rev_per_month)}</strong> · Margin: <strong>{selectedBubble.margin_pct}%</strong> · Vốn tồn: <strong>{fmtVnd(selectedBubble.cash_in_stock)}</strong> · GMROI: <strong>{selectedBubble.gmroi}x</strong>
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {onNavigate && (
                <>
                  <button
                    type="button"
                    onClick={() => onNavigate('warehouse', { subTab: 'aging' })}
                    className="px-2.5 py-1 rounded-lg border border-[#D6BCA5] bg-[#FAF7F2] hover:bg-[#EFE6D8] text-xs font-semibold text-[#3B281A] inline-flex items-center gap-1 cursor-pointer"
                  >
                    Aging Stock <ArrowUpRight className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('merchandise', { subTab: 'clearance' })}
                    className="px-2.5 py-1 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-xs font-semibold text-amber-900 inline-flex items-center gap-1 cursor-pointer"
                  >
                    Clearance <ArrowUpRight className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('merchandise', { subTab: 'orders' })}
                    className="px-2.5 py-1 rounded-lg border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-xs font-semibold text-emerald-900 inline-flex items-center gap-1 cursor-pointer"
                  >
                    {t('Tạo PO', 'Create PO')} <ArrowUpRight className="w-3 h-3" />
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => setSelectedBubbleId(null)}
                className="px-2.5 py-1 rounded-lg border border-[#D6BCA5] bg-white text-xs text-[#6e5543] hover:bg-[#FAF7F2] cursor-pointer"
              >
                {t('Đóng', 'Close')}
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-[#FAF7F2] text-[#6e5543] text-left border-b border-[#E6DDD1]">
                  <th className="py-2 px-2.5 font-semibold">Barcode / SKU</th>
                  <th className="py-2 px-2.5 font-semibold">{t('Tên sản phẩm', 'Product Name')}</th>
                  <th className="py-2 px-2.5 font-semibold">{t('Màu / Chất liệu', 'Color / Material')}</th>
                  <th className="py-2 px-2.5 font-semibold text-right">{t('SL/T', 'U/Mo')}</th>
                  <th className="py-2 px-2.5 font-semibold text-right">{t('DT/T (-VAT)', 'Rev/Mo')}</th>
                  <th className="py-2 px-2.5 font-semibold text-right">Margin</th>
                  <th className="py-2 px-2.5 font-semibold text-right">3001 / 9005</th>
                  <th className="py-2 px-2.5 font-semibold text-right">{t('Vốn tồn', 'Stock Cash')}</th>
                  <th className="py-2 px-2.5 font-semibold text-right">ST %</th>
                  <th className="py-2 px-2.5 font-semibold text-right">Cover</th>
                  <th className="py-2 px-2.5 font-semibold text-right">GMROI</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F2EAE0]">
                {selectedBubble.children.map(c => (
                  <tr key={c.barcode} className="hover:bg-[#FCFBF8]">
                    <td className="py-2 px-2.5 font-mono text-[11px] text-[#5C4636]">
                      <div>{c.barcode}</div>
                      {c.sku && <div className="text-[10px] text-[#8C7564]">{c.sku}</div>}
                    </td>
                    <td className="py-2 px-2.5">
                      <div className="font-medium text-[#2B1D13]">{c.name_vn}</div>
                      <div className="text-[10.5px] text-[#8C7564]">{c.supplier_name} · {c.months_on_shelf}T</div>
                    </td>
                    <td className="py-2 px-2.5 text-[11px] text-[#5C4636]">
                      <div>{c.color_group}</div>
                      <div className="text-[10px] text-[#8C7564]">{c.material_group}</div>
                    </td>
                    <td className="py-2 px-2.5 text-right font-semibold">{fmtNum(c.units_per_month)}</td>
                    <td className="py-2 px-2.5 text-right font-semibold">{fmtVnd(c.rev_per_month)}</td>
                    <td className={`py-2 px-2.5 text-right font-semibold ${c.margin_pct < 0 ? 'text-red-600' : c.margin_pct < 22 ? 'text-amber-700' : 'text-emerald-700'}`}>
                      {c.margin_pct}%
                    </td>
                    <td className="py-2 px-2.5 text-right text-[#5C4636]">
                      {fmtNum(c.stock_qty_3001)} / {fmtNum(c.stock_qty_9005)}
                    </td>
                    <td className="py-2 px-2.5 text-right font-medium">{fmtVnd(c.cash_in_stock)}</td>
                    <td className="py-2 px-2.5 text-right">{c.sell_through_pct}%</td>
                    <td className={`py-2 px-2.5 text-right font-medium ${c.stock_cover_months > 18 ? 'text-amber-700' : ''}`}>
                      {c.stock_cover_months >= 99 ? '99+T' : `${c.stock_cover_months}T`}
                    </td>
                    <td className="py-2 px-2.5 text-right font-semibold text-[#6B3E75]">{c.gmroi}x</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Collapsible Drawers: Category Role Matrix (Slide 18) & Design View (Slide 12-13) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        {/* Category Role Matrix */}
        <div className="bg-white rounded-2xl border border-[#E6DDD1] overflow-hidden">
          <button
            type="button"
            onClick={() => setOpenCatRoles(o => !o)}
            className="w-full px-4 py-3 flex items-center justify-between text-left hover:bg-[#FAF7F2] transition cursor-pointer"
          >
            <div className="flex items-center gap-2">
              <Layers className="w-4 h-4 text-[#7B4B94]" />
              <div>
                <div className="text-xs font-bold text-[#2B1D13]">
                  {t('Ma trận Vai trò Ngành hàng (Category Role — Slide 18)', 'Category Role Matrix (Slide 18)')}
                </div>
                <div className="text-[11px] text-[#8C7564]">
                  {t('% Doanh thu vs % Số lượng & Biên lợi nhuận theo MFG / TB', '% Revenue vs % Units & Gross Margin (MFG / TB)')}
                </div>
              </div>
            </div>
            {openCatRoles ? <ChevronDown className="w-4 h-4 text-[#6e5543]" /> : <ChevronRight className="w-4 h-4 text-[#6e5543]" />}
          </button>
          {openCatRoles && data?.category_roles && (
            <div className="p-3 pt-0 border-t border-[#F2EAE0] overflow-x-auto">
              <table className="w-full text-xs mt-2">
                <thead>
                  <tr className="bg-[#FAF7F2] text-[#6e5543] text-left border-b border-[#E6DDD1]">
                    <th className="py-1.5 px-2 font-semibold">BM</th>
                    <th className="py-1.5 px-2 font-semibold">{t('Ngành hàng', 'Category')}</th>
                    <th className="py-1.5 px-2 font-semibold text-right">% DT</th>
                    <th className="py-1.5 px-2 font-semibold text-right">% SL</th>
                    <th className="py-1.5 px-2 font-semibold text-right">Margin</th>
                    <th className="py-1.5 px-2 font-semibold text-right">{t('Vốn tồn', 'Cash')}</th>
                    <th className="py-1.5 px-2 font-semibold">{t('Vai trò', 'Role')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F2EAE0]">
                  {data.category_roles.map((r, i) => (
                    <tr key={i} className="hover:bg-[#FCFBF8]">
                      <td className="py-1.5 px-2">
                        <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${r.bm === 'MFG' ? 'bg-[#3B281A] text-white' : 'bg-[#EDE5D8] text-[#4E3828]'}`}>
                          {r.bm}
                        </span>
                      </td>
                      <td className="py-1.5 px-2 font-medium text-[#2B1D13]">{r.category}</td>
                      <td className="py-1.5 px-2 text-right font-bold">{r.rev_share_pct}%</td>
                      <td className="py-1.5 px-2 text-right">{r.unit_share_pct}%</td>
                      <td className={`py-1.5 px-2 text-right font-semibold ${r.margin_pct < 25 ? 'text-red-600' : 'text-emerald-700'}`}>
                        {r.margin_pct}%
                      </td>
                      <td className="py-1.5 px-2 text-right text-[#5C4636]">{fmtVnd(r.cash_in_stock)}</td>
                      <td className="py-1.5 px-2">
                        <span className={`text-[11px] font-semibold ${
                          r.role === 'Revenue driver'
                            ? 'text-[#224B85]'
                            : r.role === 'Traffic driver'
                              ? 'text-[#A67213]'
                              : 'text-[#3B281A]'
                        }`}>
                          {r.role}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Design View: Color & Material (Slide 12-13) */}
        <div className="bg-white rounded-2xl border border-[#E6DDD1] overflow-hidden">
          <button
            type="button"
            onClick={() => setOpenDesignView(o => !o)}
            className="w-full px-4 py-3 flex items-center justify-between text-left hover:bg-[#FAF7F2] transition cursor-pointer"
          >
            <div className="flex items-center gap-2">
              <Palette className="w-4 h-4 text-[#C97B35]" />
              <div>
                <div className="text-xs font-bold text-[#2B1D13]">
                  {t('Góc nhìn Thiết kế: Màu sắc & Chất liệu (Slide 12–13)', 'Design View: Color & Material (Slide 12–13)')}
                </div>
                <div className="text-[11px] text-[#8C7564]">
                  {t('Phân tích Sell-through %, Doanh thu & Vốn tồn theo Màu sắc / Chất liệu', 'Sell-through %, Revenue & Stock Capital by Color & Material')}
                </div>
              </div>
            </div>
            {openDesignView ? <ChevronDown className="w-4 h-4 text-[#6e5543]" /> : <ChevronRight className="w-4 h-4 text-[#6e5543]" />}
          </button>
          {openDesignView && data?.design_view && (
            <div className="p-3 pt-2 border-t border-[#F2EAE0] grid grid-cols-1 sm:grid-cols-2 gap-3">
              {[
                { title: t('Theo Màu sắc (Color)', 'By Color'), rows: data.design_view.by_color.slice(0, 8) },
                { title: t('Theo Chất liệu (Material)', 'By Material'), rows: data.design_view.by_material.slice(0, 8) },
              ].map((sec, idx) => (
                <div key={idx} className="space-y-1.5">
                  <div className="text-[11px] font-bold uppercase tracking-wide text-[#6e5543]">{sec.title}</div>
                  {sec.rows.map(item => (
                    <div key={item.label} className="bg-[#FAF7F2] rounded-lg p-2 border border-[#EFE7DC]">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-[#2B1D13] truncate pr-2">{item.label}</span>
                        <span className="font-bold text-[#224B85] shrink-0">ST {item.sell_through_pct}%</span>
                      </div>
                      <div className="w-full h-1.5 bg-[#E6DDD1] rounded-full overflow-hidden my-1">
                        <div
                          className="h-full bg-[#2F6B4A] rounded-full"
                          style={{ width: `${Math.min(100, item.sell_through_pct)}%` }}
                        />
                      </div>
                      <div className="flex items-center justify-between text-[10.5px] text-[#7A6351]">
                        <span>{item.sku_count} SKU · DT {fmtVnd(item.revenue)}</span>
                        <span>{t('Vốn:', 'Cash:')} {fmtVnd(item.cash_in_stock)}</span>
                      </div>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Full Sortable Matrix Table */}
      <div className="bg-white rounded-2xl border border-[#E6DDD1] p-4 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {[
              { id: 'ALL', vi: 'Tất cả', en: 'All' },
              { id: 'expand_reorder', vi: 'Mở rộng / Đặt thêm', en: 'Expand' },
              { id: 'fix_margin', vi: 'Chỉnh Margin', en: 'Fix Margin' },
              { id: 'overstocked', vi: 'Tồn >18T', en: 'Overstocked' },
              { id: 'slow_seller', vi: 'Bán chậm', en: 'Slow Seller' },
              { id: 'wait_for_data', vi: 'Chờ <6T', en: 'Wait <6M' },
              { id: 'healthy', vi: 'Ổn định', en: 'Healthy' },
            ].map(tab => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActionFilter(tab.id)}
                className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition cursor-pointer ${
                  actionFilter === tab.id
                    ? 'bg-[#3B281A] text-white border-[#3B281A]'
                    : 'bg-[#FAF7F2] text-[#5C4636] border-[#E0D4C5] hover:bg-[#EFE6D8]'
                }`}
              >
                {t(tab.vi, tab.en)}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-60">
            <Search className="w-3.5 h-3.5 text-[#8C7564] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchText}
              onChange={e => setSearchText(e.target.value)}
              placeholder={t('Tìm dòng SP, barcode, NCC...', 'Search line, barcode, supplier...')}
              className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-[#D6BCA5] text-xs bg-white text-[#2B1D13]"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="bg-[#FAF7F2] text-[#6e5543] text-left border-b border-[#E6DDD1]">
                <th className="py-2 px-2.5 font-semibold">{t('Nhóm / Dòng SP', 'Group / Design Line')}</th>
                <th className="py-2 px-2.5 font-semibold text-right cursor-pointer" onClick={() => toggleSort('units_per_month')}>
                  <span className="inline-flex items-center gap-0.5">{t('SL/T', 'U/Mo')} <ArrowUpDown className="w-3 h-3" /></span>
                </th>
                <th className="py-2 px-2.5 font-semibold text-right cursor-pointer" onClick={() => toggleSort('rev_per_month')}>
                  <span className="inline-flex items-center gap-0.5">{t('DT/T (-VAT)', 'Rev/Mo')} <ArrowUpDown className="w-3 h-3" /></span>
                </th>
                <th className="py-2 px-2.5 font-semibold text-right cursor-pointer" onClick={() => toggleSort('profit_per_month')}>
                  <span className="inline-flex items-center gap-0.5">{t('LN/T', 'Profit/Mo')} <ArrowUpDown className="w-3 h-3" /></span>
                </th>
                <th className="py-2 px-2.5 font-semibold text-right cursor-pointer" onClick={() => toggleSort('margin_pct')}>
                  <span className="inline-flex items-center gap-0.5">Margin <ArrowUpDown className="w-3 h-3" /></span>
                </th>
                <th className="py-2 px-2.5 font-semibold text-right cursor-pointer" onClick={() => toggleSort('cash_in_stock')}>
                  <span className="inline-flex items-center gap-0.5">{t('Vốn tồn', 'Stock Cash')} <ArrowUpDown className="w-3 h-3" /></span>
                </th>
                <th className="py-2 px-2.5 font-semibold text-right cursor-pointer" onClick={() => toggleSort('sell_through_pct')}>
                  <span className="inline-flex items-center gap-0.5">ST % <ArrowUpDown className="w-3 h-3" /></span>
                </th>
                <th className="py-2 px-2.5 font-semibold text-right cursor-pointer" onClick={() => toggleSort('stock_cover_months')}>
                  <span className="inline-flex items-center gap-0.5">Cover <ArrowUpDown className="w-3 h-3" /></span>
                </th>
                <th className="py-2 px-2.5 font-semibold text-right cursor-pointer" onClick={() => toggleSort('gmroi')}>
                  <span className="inline-flex items-center gap-0.5">GMROI <ArrowUpDown className="w-3 h-3" /></span>
                </th>
                <th className="py-2 px-2.5 font-semibold">{t('Khuyến nghị', 'Action')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F2EAE0]">
              {tableRows.map(b => {
                const act = ACTION_META[b.action_code] || ACTION_META.healthy;
                const isSel = selectedBubbleId === b.id;
                return (
                  <tr
                    key={b.id}
                    onClick={() => setSelectedBubbleId(prev => (prev === b.id ? null : b.id))}
                    className={`cursor-pointer transition ${isSel ? 'bg-[#F4ECE1]' : 'hover:bg-[#FCFBF8]'}`}
                  >
                    <td className="py-2 px-2.5">
                      <div className="font-semibold text-[#2B1D13] flex items-center gap-1.5">
                        {b.negative_margin && <AlertTriangle className="w-3.5 h-3.5 text-red-600 shrink-0" />}
                        <span>{b.label}</span>
                      </div>
                      <div className="text-[10.5px] text-[#8C7564]">{b.sublabel} · {b.sku_count} SKU · {b.months_on_shelf}T</div>
                    </td>
                    <td className="py-2 px-2.5 text-right font-semibold">{fmtNum(b.units_per_month)}</td>
                    <td className="py-2 px-2.5 text-right font-bold text-[#2B1D13]">{fmtVnd(b.rev_per_month)}</td>
                    <td className={`py-2 px-2.5 text-right font-semibold ${b.profit_per_month < 0 ? 'text-red-600' : 'text-emerald-700'}`}>
                      {fmtVnd(b.profit_per_month)}
                    </td>
                    <td className={`py-2 px-2.5 text-right font-bold ${b.margin_pct < 0 ? 'text-red-600' : b.margin_pct < 22 ? 'text-amber-700' : 'text-emerald-700'}`}>
                      {b.margin_pct}%
                    </td>
                    <td className="py-2 px-2.5 text-right font-medium text-[#3B281A]">
                      <div>{fmtVnd(b.cash_in_stock)}</div>
                      <div className="text-[10px] text-[#8C7564]">{fmtNum(b.stock_qty_total)} pcs</div>
                    </td>
                    <td className="py-2 px-2.5 text-right">{b.sell_through_pct}%</td>
                    <td className={`py-2 px-2.5 text-right font-medium ${b.stock_cover_months > 18 ? 'text-amber-700' : ''}`}>
                      {b.stock_cover_months >= 99 ? '99+T' : `${b.stock_cover_months}T`}
                    </td>
                    <td className="py-2 px-2.5 text-right font-bold text-[#6B3E75]">{b.gmroi}x</td>
                    <td className="py-2 px-2.5">
                      <span className={`inline-block px-2 py-0.5 rounded-full text-[10.5px] font-semibold border ${act.cls}`}>
                        {t(act.vi, act.en)}
                      </span>
                    </td>
                  </tr>
                );
              })}
              {tableRows.length === 0 && (
                <tr>
                  <td colSpan={10} className="py-8 text-center text-[#8C7564]">
                    {t('Không có nhóm sản phẩm nào khớp bộ lọc.', 'No product groups matching filter.')}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
