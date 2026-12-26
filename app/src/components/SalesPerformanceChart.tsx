import React, { useMemo, useState } from 'react';
import {
  Bar, CartesianGrid, Cell, ComposedChart, Legend, Line, Pie, PieChart,
  ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import { fmtNum, fmtVnd } from '../api';
import { useI18n } from '../i18n';

export interface TrendPoint {
  period: string;
  label: string;
  qty: number;
  cost: number;
  rev: number;
  profit: number;
  rev_m: number;
  cost_m: number;
  profit_m: number;
  avg_price: number;
  margin_pct: number;
  rev_to_cost_pct: number;
}

export interface BreakdownRow {
  key: string;
  name: string;
  qty: number;
  prev_qty: number;
  rev: number;
  prev_rev: number;
  cost: number;
  prev_cost: number;
  profit: number;
  prev_profit: number;
  avg_price: number;
  prev_avg_price: number;
  margin_pct: number;
  prev_margin_pct: number;
}

export interface ChartBreakdowns {
  category: BreakdownRow[];
  family: BreakdownRow[];
  product_type: BreakdownRow[];
  supplier?: BreakdownRow[];
}

interface Props {
  trend: TrendPoint[];
  breakdowns?: ChartBreakdowns | null;
  granularity: string;
  activePeriod: string;
  comparePeriod: string;
  isNoCompare?: boolean;
  preferredDimension?: 'category' | 'family' | 'product_type' | 'supplier';
}

type DimensionKey = 'category' | 'family' | 'product_type' | 'supplier';
type MetricKey = 'rev' | 'cost' | 'profit' | 'qty' | 'margin_pct' | 'avg_price';

const PIE_COLORS = [
  '#224B85', '#234E36', '#C97B35', '#6B4E71', '#0066B3',
  '#B55D3C', '#2D7A8C', '#8B4513', '#A50064', '#5B4636', '#9C8B7A',
];

function fmtCompactVnd(v: number): string {
  const abs = Math.abs(v);
  if (abs >= 1_000_000_000) return `${(v / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${Math.round(v / 1_000)}k`;
  return fmtNum(Math.round(v));
}

export default function SalesPerformanceChart({
  trend,
  breakdowns,
  granularity,
  activePeriod,
  comparePeriod,
  isNoCompare = false,
  preferredDimension,
}: Props) {
  const { t } = useI18n();
  const [dimension, setDimension] = useState<DimensionKey>(preferredDimension || 'category');
  const [selectedMetrics, setSelectedMetrics] = useState<Record<MetricKey, boolean>>({
    rev: true,
    cost: true,
    profit: true,
    qty: false,
    margin_pct: false,
    avg_price: false,
  });
  const [pieMetric, setPieMetric] = useState<'rev' | 'cost' | 'profit' | 'qty'>('rev');
  const [hoveredPieIdx, setHoveredPieIdx] = useState<number | null>(null);

  // Sync chart dimension automatically when user switches Group By in parent control bar
  React.useEffect(() => {
    if (preferredDimension) setDimension(preferredDimension);
  }, [preferredDimension]);

  const applyMetricPreset = (preset: 'finance' | 'margin_price' | 'volume') => {
    if (preset === 'finance') {
      setSelectedMetrics({ rev: true, cost: true, profit: true, qty: false, margin_pct: false, avg_price: false });
      setPieMetric('rev');
    } else if (preset === 'margin_price') {
      setSelectedMetrics({ rev: false, cost: false, profit: true, qty: false, margin_pct: true, avg_price: true });
      setPieMetric('profit');
    } else {
      setSelectedMetrics({ rev: true, cost: false, profit: false, qty: true, margin_pct: false, avg_price: false });
      setPieMetric('qty');
    }
  };

  const metricMeta: Record<MetricKey, {
    label: string;
    color: string;
    prevColor: string;
    axis: 'money' | 'secondary';
    kind: 'bar' | 'line';
    fmt: (v: number) => string;
  }> = useMemo(() => ({
    rev: {
      label: t('Doanh thu', 'Revenue'),
      color: '#224B85',
      prevColor: '#9BB5D6',
      axis: 'money',
      kind: 'bar',
      fmt: (v) => fmtVnd(Math.round(v)),
    },
    cost: {
      label: t('Chi phí vốn', 'COGS'),
      color: '#B57335',
      prevColor: '#E5C4A1',
      axis: 'money',
      kind: 'bar',
      fmt: (v) => fmtVnd(Math.round(v)),
    },
    profit: {
      label: t('Lợi nhuận', 'Profit'),
      color: '#234E36',
      prevColor: '#9BC4AC',
      axis: 'money',
      kind: 'bar',
      fmt: (v) => fmtVnd(Math.round(v)),
    },
    qty: {
      label: t('SL bán', 'Units'),
      color: '#6B4E71',
      prevColor: '#C9B5CE',
      axis: 'secondary',
      kind: 'line',
      fmt: (v) => `${fmtNum(Math.round(v))} ${t('SP', 'pcs')}`,
    },
    margin_pct: {
      label: t('Biên LN %', 'Margin %'),
      color: '#0D9488',
      prevColor: '#99DFD9',
      axis: 'secondary',
      kind: 'line',
      fmt: (v) => `${Number(v).toFixed(1)}%`,
    },
    avg_price: {
      label: t('Giá bán TB', 'Avg Price'),
      color: '#C2410C',
      prevColor: '#F3B69B',
      axis: 'secondary',
      kind: 'line',
      fmt: (v) => fmtVnd(Math.round(v)),
    },
  }), [t]);

  const toggleMetric = (mk: MetricKey) => {
    setSelectedMetrics(prev => {
      const next = { ...prev, [mk]: !prev[mk] };
      // Keep at least 1 metric checked
      if (!Object.values(next).some(Boolean)) return prev;
      // Sync pieMetric if user checks a pie-compatible metric while current pieMetric was unchecked
      if (mk === 'rev' || mk === 'cost' || mk === 'profit' || mk === 'qty') {
        if (next[mk] && !next[pieMetric]) setPieMetric(mk);
        else if (!next[mk] && pieMetric === mk) {
          const fallback = (['rev', 'cost', 'profit', 'qty'] as const).find(k => next[k]);
          if (fallback) setPieMetric(fallback);
        }
      }
      return next;
    });
  };

  const activeMetricKeys = (['rev', 'cost', 'profit', 'qty', 'margin_pct', 'avg_price'] as MetricKey[]).filter(k => selectedMetrics[k]);
  const hasMoneyAxis = activeMetricKeys.some(k => metricMeta[k].axis === 'money');
  const hasSecondaryAxis = activeMetricKeys.some(k => metricMeta[k].axis === 'secondary');

  const rawDimRows = useMemo(() => {
    const src = breakdowns?.[dimension] || [];
    let rows: BreakdownRow[];
    if (src.length <= 10) {
      rows = src;
    } else {
      const top = src.slice(0, 9);
      const rest = src.slice(9);
      const other: BreakdownRow = {
        key: '__OTHER__',
        name: t(`Khác (${rest.length})`, `Other (${rest.length})`),
        qty: rest.reduce((s, r) => s + r.qty, 0),
        prev_qty: rest.reduce((s, r) => s + r.prev_qty, 0),
        rev: rest.reduce((s, r) => s + r.rev, 0),
        prev_rev: rest.reduce((s, r) => s + r.prev_rev, 0),
        cost: rest.reduce((s, r) => s + r.cost, 0),
        prev_cost: rest.reduce((s, r) => s + r.prev_cost, 0),
        profit: rest.reduce((s, r) => s + r.profit, 0),
        prev_profit: rest.reduce((s, r) => s + r.prev_profit, 0),
        avg_price: 0,
        prev_avg_price: 0,
        margin_pct: 0,
        prev_margin_pct: 0,
      };
      other.avg_price = other.qty > 0 ? Math.round(other.rev / other.qty) : 0;
      other.prev_avg_price = other.prev_qty > 0 ? Math.round(other.prev_rev / other.prev_qty) : 0;
      other.margin_pct = other.rev > 0 ? Number(((other.profit / other.rev) * 100).toFixed(1)) : 0;
      other.prev_margin_pct = other.prev_rev > 0 ? Number(((other.prev_profit / other.prev_rev) * 100).toFixed(1)) : 0;
      rows = [...top, other];
    }

    // Precompute stacked bar segments so Cost + Profit sit inside the Revenue column (Rev = Cost + Profit)
    return rows.map(r => {
      const rev = Math.max(0, Number(r.rev) || 0);
      const cost = Math.max(0, Number(r.cost) || 0);
      const profit = Number(r.profit) || 0;
      const prevRev = Math.max(0, Number(r.prev_rev) || 0);
      const prevCost = Math.max(0, Number(r.prev_cost) || 0);
      const prevProfit = Number(r.prev_profit) || 0;

      const costSharePct = rev > 0 ? Number(((cost / rev) * 100).toFixed(1)) : 0;
      const prevCostSharePct = prevRev > 0 ? Number(((prevCost / prevRev) * 100).toFixed(1)) : 0;

      return {
        ...r,
        stack_cost: cost,
        stack_prev_cost: prevCost,
        stack_profit: Math.max(0, profit),
        stack_prev_profit: Math.max(0, prevProfit),
        stack_rev_rem: Math.max(0, rev - cost),
        stack_prev_rev_rem: Math.max(0, prevRev - prevCost),
        stack_cost_rem: Math.max(0, rev - Math.max(0, profit)),
        stack_prev_cost_rem: Math.max(0, prevRev - Math.max(0, prevProfit)),
        cost_share_pct: costSharePct,
        prev_cost_share_pct: prevCostSharePct,
      };
    });
  }, [breakdowns, dimension, t]);

  // Stacked Revenue mode whenever >= 2 of (rev, cost, profit) are checked
  const isStackedRev = (selectedMetrics.rev && (selectedMetrics.cost || selectedMetrics.profit))
    || (selectedMetrics.cost && selectedMetrics.profit);

  const showPie = isNoCompare || !comparePeriod;

  // Pie dataset for No-Compare mode
  const pieData = useMemo(() => {
    const positive = rawDimRows
      .map((r, i) => ({
        ...r,
        sliceVal: Math.max(0, Number(r[pieMetric]) || 0),
        color: PIE_COLORS[i % PIE_COLORS.length],
      }))
      .filter(r => r.sliceVal > 0);
    const total = positive.reduce((s, r) => s + r.sliceVal, 0);
    return {
      total,
      rows: positive.map(r => ({
        ...r,
        sharePct: total > 0 ? Number(((r.sliceVal / total) * 100).toFixed(1)) : 0,
      })),
    };
  }, [rawDimRows, pieMetric]);

  if (!rawDimRows.length && !trend.length) {
    return (
      <div className="bg-white rounded-xl border border-[#E6DDD1] p-6 text-center text-xs text-[#6e5543]">
        {t('Không có dữ liệu biểu đồ cho bộ lọc hiện tại.', 'No chart data for the current filter.')}
      </div>
    );
  }

  return (
    <div className="bg-white rounded-xl border border-[#E6DDD1] p-4 space-y-3">
      {/* Row 1: Title + Dimension Switcher */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-[#3B281A]">
            {showPie
              ? t(
                  `Biểu đồ tròn phân bổ theo ${dimension === 'category' ? 'Ngành hàng' : dimension === 'family' ? 'Family Product' : dimension === 'supplier' ? 'Nhà cung cấp' : 'Traffic / Manufacture'}`,
                  `Distribution Pie Chart by ${dimension === 'category' ? 'Category' : dimension === 'family' ? 'Product Family' : dimension === 'supplier' ? 'Supplier' : 'Traffic / Manufacture'}`
                )
              : t(
                  `Biểu đồ so sánh theo ${dimension === 'category' ? 'Ngành hàng' : dimension === 'family' ? 'Family Product' : dimension === 'supplier' ? 'Nhà cung cấp' : 'Traffic / Manufacture'}`,
                  `Comparison Chart by ${dimension === 'category' ? 'Category' : dimension === 'family' ? 'Product Family' : dimension === 'supplier' ? 'Supplier' : 'Traffic / Manufacture'}`
                )}
          </h3>
          <p className="text-[11px] text-[#6e5543]">
            {t('Kỳ chính:', 'Active:')} <strong className="text-[#3B281A]">{activePeriod}</strong>
            {!showPie && comparePeriod ? (
              <> • {t('So sánh:', 'Compare:')} <strong className="text-[#224B85]">{comparePeriod}</strong></>
            ) : (
              <> • <span className="text-[#234E36] font-semibold">{t('Chế độ Không so sánh (Biểu đồ tròn)', 'No Comparison (Pie Chart)')}</span></>
            )}
            {' '}({granularity})
          </p>
        </div>

        {/* Dimension Switcher */}
        <div className="inline-flex flex-wrap rounded-lg bg-[#F8F4EC] border border-[#E6DDD1] p-0.5 text-[11px]">
          {([
            { id: 'category', label: t('Ngành hàng', 'Category') },
            { id: 'family', label: 'Family Product' },
            { id: 'product_type', label: 'Traffic / Manufacture' },
            { id: 'supplier', label: t('Nhà cung cấp', 'Supplier') },
          ] as Array<{ id: DimensionKey; label: string }>).map(d => (
            <button
              key={d.id}
              type="button"
              onClick={() => setDimension(d.id)}
              className={`px-2.5 py-1 rounded-md font-semibold transition cursor-pointer ${
                dimension === d.id ? 'bg-[#3B281A] text-white' : 'text-[#6e5543] hover:text-[#3B281A]'
              }`}
            >
              {d.label}
            </button>
          ))}
        </div>
      </div>

      {/* Row 2: Quick Presets + Tickable Metric Checkboxes */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-[#F0E8DC] text-[11px]">
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="inline-flex items-center gap-1 mr-1 pr-2 border-r border-[#E6DDD1]">
            <button
              type="button"
              onClick={() => applyMetricPreset('finance')}
              className="px-2 py-0.5 rounded bg-[#F8F4EC] hover:bg-[#EFE6D8] text-[#3B281A] font-semibold cursor-pointer"
              title={t('Chọn nhanh Doanh thu + Chi phí + Lợi nhuận', 'Quick select Rev + COGS + Profit')}
            >
              {t('Tài chính', 'Finance')}
            </button>
            <button
              type="button"
              onClick={() => applyMetricPreset('volume')}
              className="px-2 py-0.5 rounded bg-[#F8F4EC] hover:bg-[#EFE6D8] text-[#3B281A] font-semibold cursor-pointer"
              title={t('Chọn nhanh Doanh thu + SL bán', 'Quick select Rev + Units')}
            >
              {t('DT & SL', 'Rev & Qty')}
            </button>
            <button
              type="button"
              onClick={() => applyMetricPreset('margin_price')}
              className="px-2 py-0.5 rounded bg-[#F8F4EC] hover:bg-[#EFE6D8] text-[#3B281A] font-semibold cursor-pointer"
              title={t('Chọn nhanh Lợi nhuận + Biên LN % + Giá TB', 'Quick select Profit + Margin % + Avg Price')}
            >
              {t('Biên & Giá', 'Margin & Price')}
            </button>
          </div>
          {(['rev', 'cost', 'profit', 'qty', 'margin_pct', 'avg_price'] as MetricKey[]).map(mk => {
            const meta = metricMeta[mk];
            const checked = selectedMetrics[mk];
            return (
              <label
                key={mk}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border cursor-pointer select-none transition-colors ${
                  checked
                    ? 'bg-[#FAF7F2] border-[#3B281A] text-[#3B281A] font-bold'
                    : 'bg-white border-[#E6DDD1] text-[#8C7A6B] hover:bg-[#FAF7F2]'
                }`}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => toggleMetric(mk)}
                  className="accent-[#3B281A] w-3 h-3 cursor-pointer"
                />
                <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: meta.color }} />
                <span>{meta.label}</span>
              </label>
            );
          })}
        </div>

        {/* Pie Slice Metric selector when in Pie Mode */}
        {showPie && (
          <div className="inline-flex items-center gap-1">
            <span className="text-[#6e5543] font-semibold">{t('Tỷ trọng bánh:', 'Pie slice:')}</span>
            {(['rev', 'cost', 'profit', 'qty'] as const).map(pk => (
              <button
                key={pk}
                type="button"
                onClick={() => setPieMetric(pk)}
                className={`px-2 py-0.5 rounded-md font-semibold border cursor-pointer ${
                  pieMetric === pk
                    ? 'bg-[#224B85] text-white border-[#224B85]'
                    : 'bg-white text-[#6e5543] border-[#E6DDD1] hover:bg-[#F8F4EC]'
                }`}
              >
                {metricMeta[pk].label}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Chart Area: Pie Chart when No Compare, Comparison Column/Composed Chart when Comparing */}
      {showPie ? (
        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center pt-1">
          <div className="md:col-span-6 h-72 w-full">
            {pieData.rows.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-[#9c8675]">
                {t('Chưa có dữ liệu dương để vẽ biểu đồ tròn.', 'No positive data to render pie chart.')}
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <defs>
                    <filter id="perfPieShadow" x="-10%" y="-10%" width="120%" height="120%">
                      <feDropShadow dx="0" dy="4" stdDeviation="4" floodColor="#3B281A" floodOpacity="0.16" />
                    </filter>
                  </defs>
                  <Pie
                    data={pieData.rows}
                    dataKey="sliceVal"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    innerRadius={52}
                    outerRadius={104}
                    paddingAngle={2}
                    filter="url(#perfPieShadow)"
                    onMouseEnter={(_, idx) => setHoveredPieIdx(idx)}
                    onMouseLeave={() => setHoveredPieIdx(null)}
                  >
                    {pieData.rows.map((entry, idx) => (
                      <Cell
                        key={entry.key}
                        fill={entry.color}
                        stroke="#FFFDF9"
                        strokeWidth={hoveredPieIdx === idx ? 3 : 1.5}
                        fillOpacity={hoveredPieIdx === null || hoveredPieIdx === idx ? 1 : 0.72}
                      />
                    ))}
                  </Pie>
                  <Tooltip
                    content={({ active, payload }) => {
                      if (!active || !payload?.length) return null;
                      const r = payload[0].payload;
                      return (
                        <div className="bg-[#3B281A] text-white rounded-xl px-3 py-2 shadow-xl text-xs space-y-1">
                          <div className="font-bold text-amber-200">{r.name} ({r.sharePct}%)</div>
                          {selectedMetrics.rev && <div>{t('Doanh thu:', 'Rev:')} <strong className="font-mono">{fmtVnd(r.rev)}</strong></div>}
                          {selectedMetrics.cost && <div>{t('Chi phí vốn:', 'COGS:')} <strong className="font-mono">{fmtVnd(r.cost)}</strong></div>}
                          {selectedMetrics.profit && <div>{t('Lợi nhuận:', 'Profit:')} <strong className="font-mono text-emerald-300">{fmtVnd(r.profit)}</strong></div>}
                          {selectedMetrics.qty && <div>{t('SL bán:', 'Qty:')} <strong className="font-mono">{fmtNum(r.qty)}</strong></div>}
                          {selectedMetrics.margin_pct && <div>{t('Biên LN:', 'Margin:')} <strong className="font-mono">{r.margin_pct}%</strong></div>}
                          {selectedMetrics.avg_price && <div>{t('Giá TB:', 'Avg Price:')} <strong className="font-mono">{fmtVnd(r.avg_price)}</strong></div>}
                        </div>
                      );
                    }}
                  />
                </PieChart>
              </ResponsiveContainer>
            )}
          </div>

          {/* Right Legend Table */}
          <div className="md:col-span-6 space-y-1.5 max-h-72 overflow-y-auto pr-1">
            <div className="text-[11px] font-bold text-[#6e5543] pb-1 border-b border-[#EFE6D8] flex justify-between">
              <span>{t('Tổng', 'Total')} ({metricMeta[pieMetric].label})</span>
              <span className="font-mono text-[#3B281A]">{metricMeta[pieMetric].fmt(pieData.total)}</span>
            </div>
            {pieData.rows.map((r, idx) => (
              <div
                key={r.key}
                onMouseEnter={() => setHoveredPieIdx(idx)}
                onMouseLeave={() => setHoveredPieIdx(null)}
                className={`flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg text-xs transition-colors ${
                  hoveredPieIdx === idx ? 'bg-[#F8F4EC]' : ''
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ backgroundColor: r.color }} />
                  <span className="font-semibold text-[#3B281A] truncate">{r.name}</span>
                </div>
                <div className="text-right shrink-0 font-mono tabular-nums">
                  <span className="font-bold text-[#3B281A]">{pieMetric === 'qty' ? fmtNum(r.sliceVal) : fmtCompactVnd(r.sliceVal)}</span>
                  <span className="ml-1.5 text-[10.5px] font-bold text-[#224B85]">({r.sharePct}%)</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="h-72 w-full pt-1">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={rawDimRows} margin={{ top: 8, right: 16, left: 4, bottom: 8 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#EFE7DC" vertical={false} />
              <XAxis
                dataKey="name"
                tick={{ fontSize: 10, fill: '#6e5543' }}
                interval={0}
                tickFormatter={(v) => String(v || '').length > 14 ? `${String(v).slice(0, 13)}…` : String(v)}
              />
              {hasMoneyAxis && (
                <YAxis
                  yAxisId="money"
                  tick={{ fontSize: 10, fill: '#6e5543' }}
                  tickFormatter={(v) => fmtCompactVnd(Number(v) || 0)}
                  width={56}
                />
              )}
              {hasSecondaryAxis && (
                <YAxis
                  yAxisId="secondary"
                  orientation={hasMoneyAxis ? 'right' : 'left'}
                  tick={{ fontSize: 10, fill: '#6B4E71' }}
                  tickFormatter={(v) =>
                    selectedMetrics.margin_pct && !selectedMetrics.qty && !selectedMetrics.avg_price
                      ? `${v}%`
                      : fmtCompactVnd(Number(v) || 0)
                  }
                  width={52}
                />
              )}
              <Tooltip
                content={({ active, payload }) => {
                  if (!active || !payload?.length) return null;
                  const r: any = payload[0].payload;
                  const showBreakdown = selectedMetrics.rev || selectedMetrics.cost || selectedMetrics.profit;
                  return (
                    <div className="bg-white border border-[#D6BCA5] rounded-xl px-3 py-2.5 shadow-lg text-xs space-y-1.5 min-w-[240px]">
                      <div className="font-bold text-[#3B281A] border-b border-[#EFE7DC] pb-1">{r.name}</div>
                      {showBreakdown && (
                        <div className="space-y-1">
                          <div className="flex items-center justify-between gap-3">
                            <span style={{ color: metricMeta.rev.color }} className="font-bold">{t('Doanh thu (100%):', 'Revenue (100%):')}</span>
                            <span className="font-mono tabular-nums">
                              <strong>{fmtVnd(Math.round(r.rev || 0))}</strong>
                              <span className="text-[#8C7A6B] ml-1.5">({t('trước:', 'prev:')} {fmtCompactVnd(r.prev_rev || 0)})</span>
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-3 pl-2 border-l-2 border-[#B57335]">
                            <span style={{ color: metricMeta.cost.color }} className="font-semibold">
                              {t('Chi phí vốn', 'COGS')} ({r.cost_share_pct}%):
                            </span>
                            <span className="font-mono tabular-nums">
                              <strong>{fmtVnd(Math.round(r.cost || 0))}</strong>
                              <span className="text-[#8C7A6B] ml-1.5">({r.prev_cost_share_pct}%)</span>
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-3 pl-2 border-l-2 border-[#234E36]">
                            <span style={{ color: metricMeta.profit.color }} className="font-semibold">
                              {t('Lợi nhuận', 'Profit')} ({Number(r.margin_pct || 0).toFixed(1)}%):
                            </span>
                            <span className={`font-mono tabular-nums ${Number(r.profit) < 0 ? 'text-red-600' : ''}`}>
                              <strong>{fmtVnd(Math.round(r.profit || 0))}</strong>
                              <span className="text-[#8C7A6B] ml-1.5">({Number(r.prev_margin_pct || 0).toFixed(1)}%)</span>
                            </span>
                          </div>
                        </div>
                      )}
                      {activeMetricKeys.filter(mk => metricMeta[mk].axis === 'secondary').map(mk => {
                        const m = metricMeta[mk];
                        const curV = Number(r[mk]) || 0;
                        const prevKey = `prev_${mk}`;
                        const prevV = Number(r[prevKey]) || 0;
                        return (
                          <div key={mk} className="flex items-center justify-between gap-3 pt-0.5 border-t border-[#F4EFE8]">
                            <span style={{ color: m.color }} className="font-semibold">{m.label}:</span>
                            <span className="font-mono tabular-nums">
                              <strong>{m.fmt(curV)}</strong>
                              <span className="text-[#8C7A6B] ml-1.5">({t('trước:', 'prev:')} {m.fmt(prevV)})</span>
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  );
                }}
              />
              <Legend wrapperStyle={{ fontSize: 11 }} />
              {/* Mode A: Stacked Revenue Column (COGS + Profit inside Revenue for both Compare & Active period) */}
              {isStackedRev && (selectedMetrics.cost || !selectedMetrics.profit) && (
                <Bar yAxisId="money" stackId="prev" dataKey="stack_prev_cost" name={`${t('Chi phí vốn', 'COGS')} (${comparePeriod})`} fill={metricMeta.cost.prevColor} maxBarSize={28} />
              )}
              {isStackedRev && !selectedMetrics.cost && selectedMetrics.profit && (
                <Bar yAxisId="money" stackId="prev" dataKey="stack_prev_cost_rem" name={`${t('Vốn trong DT', 'COGS in Rev')} (${comparePeriod})`} fill={metricMeta.rev.prevColor} maxBarSize={28} />
              )}
              {isStackedRev && selectedMetrics.profit && (
                <Bar yAxisId="money" stackId="prev" dataKey="stack_prev_profit" name={`${t('Lợi nhuận', 'Profit')} (${comparePeriod})`} fill={metricMeta.profit.prevColor} radius={[3, 3, 0, 0]} maxBarSize={28} />
              )}
              {isStackedRev && !selectedMetrics.profit && selectedMetrics.cost && (
                <Bar yAxisId="money" stackId="prev" dataKey="stack_prev_rev_rem" name={`${t('Phần LN trong DT', 'Profit in Rev')} (${comparePeriod})`} fill={metricMeta.rev.prevColor} radius={[3, 3, 0, 0]} maxBarSize={28} />
              )}

              {isStackedRev && (selectedMetrics.cost || !selectedMetrics.profit) && (
                <Bar yAxisId="money" stackId="cur" dataKey="stack_cost" name={`${t('Chi phí vốn', 'COGS')} (${activePeriod})`} fill={metricMeta.cost.color} maxBarSize={28} />
              )}
              {isStackedRev && !selectedMetrics.cost && selectedMetrics.profit && (
                <Bar yAxisId="money" stackId="cur" dataKey="stack_cost_rem" name={`${t('Vốn trong DT', 'COGS in Rev')} (${activePeriod})`} fill={metricMeta.rev.color} maxBarSize={28} />
              )}
              {isStackedRev && selectedMetrics.profit && (
                <Bar yAxisId="money" stackId="cur" dataKey="stack_profit" name={`${t('Lợi nhuận', 'Profit')} (${activePeriod})`} fill={metricMeta.profit.color} radius={[3, 3, 0, 0]} maxBarSize={28} />
              )}
              {isStackedRev && !selectedMetrics.profit && selectedMetrics.cost && (
                <Bar yAxisId="money" stackId="cur" dataKey="stack_rev_rem" name={`${t('Phần LN trong DT', 'Profit in Rev')} (${activePeriod})`} fill={metricMeta.rev.color} radius={[3, 3, 0, 0]} maxBarSize={28} />
              )}

              {/* Mode B: Single unstacked money metric when only 1 of (rev, cost, profit) is checked */}
              {!isStackedRev && selectedMetrics.rev && (
                <Bar yAxisId="money" dataKey="prev_rev" name={`${t('DT', 'Rev')} (${comparePeriod})`} fill={metricMeta.rev.prevColor} radius={[3, 3, 0, 0]} maxBarSize={26} />
              )}
              {!isStackedRev && selectedMetrics.rev && (
                <Bar yAxisId="money" dataKey="rev" name={`${t('DT', 'Rev')} (${activePeriod})`} fill={metricMeta.rev.color} radius={[3, 3, 0, 0]} maxBarSize={26} />
              )}
              {!isStackedRev && selectedMetrics.cost && (
                <Bar yAxisId="money" dataKey="prev_cost" name={`${t('Chi phí', 'COGS')} (${comparePeriod})`} fill={metricMeta.cost.prevColor} radius={[3, 3, 0, 0]} maxBarSize={26} />
              )}
              {!isStackedRev && selectedMetrics.cost && (
                <Bar yAxisId="money" dataKey="cost" name={`${t('Chi phí', 'COGS')} (${activePeriod})`} fill={metricMeta.cost.color} radius={[3, 3, 0, 0]} maxBarSize={26} />
              )}
              {!isStackedRev && selectedMetrics.profit && (
                <Bar yAxisId="money" dataKey="prev_profit" name={`${t('LN', 'Profit')} (${comparePeriod})`} fill={metricMeta.profit.prevColor} radius={[3, 3, 0, 0]} maxBarSize={26} />
              )}
              {!isStackedRev && selectedMetrics.profit && (
                <Bar yAxisId="money" dataKey="profit" name={`${t('LN', 'Profit')} (${activePeriod})`} fill={metricMeta.profit.color} radius={[3, 3, 0, 0]} maxBarSize={26} />
              )}
              {selectedMetrics.qty && (
                <Line yAxisId="secondary" type="monotone" dataKey="prev_qty" name={`${t('SL', 'Qty')} (${comparePeriod})`} stroke={metricMeta.qty.prevColor} strokeDasharray="4 4" strokeWidth={2} dot={{ r: 2.5 }} />
              )}
              {selectedMetrics.qty && (
                <Line yAxisId="secondary" type="monotone" dataKey="qty" name={`${t('SL', 'Qty')} (${activePeriod})`} stroke={metricMeta.qty.color} strokeWidth={2.5} dot={{ r: 3 }} />
              )}
              {selectedMetrics.margin_pct && (
                <Line yAxisId="secondary" type="monotone" dataKey="prev_margin_pct" name={`${t('Biên LN%', 'Margin%')} (${comparePeriod})`} stroke={metricMeta.margin_pct.prevColor} strokeDasharray="4 4" strokeWidth={2} dot={{ r: 2.5 }} />
              )}
              {selectedMetrics.margin_pct && (
                <Line yAxisId="secondary" type="monotone" dataKey="margin_pct" name={`${t('Biên LN%', 'Margin%')} (${activePeriod})`} stroke={metricMeta.margin_pct.color} strokeWidth={2.5} dot={{ r: 3 }} />
              )}
              {selectedMetrics.avg_price && (
                <Line yAxisId="secondary" type="monotone" dataKey="prev_avg_price" name={`${t('Giá TB', 'Avg Price')} (${comparePeriod})`} stroke={metricMeta.avg_price.prevColor} strokeDasharray="4 4" strokeWidth={2} dot={{ r: 2.5 }} />
              )}
              {selectedMetrics.avg_price && (
                <Line yAxisId="secondary" type="monotone" dataKey="avg_price" name={`${t('Giá TB', 'Avg Price')} (${activePeriod})`} stroke={metricMeta.avg_price.color} strokeWidth={2.5} dot={{ r: 3 }} />
              )}
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
}
