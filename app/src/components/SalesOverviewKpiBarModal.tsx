import React, { useMemo, useState } from 'react';
import {
  Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import { ArrowUpRight, BarChart3, X } from 'lucide-react';
import { fmtNum, fmtVnd } from '../api';
import { useI18n } from '../i18n';

export type KpiBarMetricKey = 'slips' | 'net_sale' | 'upt' | 'aov' | 'void_rate';

interface Props {
  initialMetric: KpiBarMetricKey;
  trend: any[];
  activePeriod: string;
  comparePeriod: string;
  granularity: string;
  onSelectPeriod?: (period: string) => void;
  onOpenSlips?: (filterType: 'all' | 'void_return') => void;
  onClose: () => void;
}

function fmtCompactVnd(v: number): string {
  const abs = Math.abs(v);
  if (abs >= 1_000_000_000) return `${(v / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${Math.round(v / 1_000)}k`;
  return fmtNum(Math.round(v));
}

export default function SalesOverviewKpiBarModal({
  initialMetric,
  trend,
  activePeriod,
  comparePeriod,
  granularity,
  onSelectPeriod,
  onOpenSlips,
  onClose,
}: Props) {
  const { lang, t } = useI18n();
  const [metric, setMetric] = useState<KpiBarMetricKey>(initialMetric);
  const [localCompare, setLocalCompare] = useState<string>(comparePeriod || '');

  const metricDefs: Record<KpiBarMetricKey, {
    labelVi: string;
    labelEn: string;
    color: string;
    mutedColor: string;
    invertDelta?: boolean;
    getVal: (row: any) => number;
    fmtVal: (v: number) => string;
    fmtDeltaAbs: (d: number) => string;
    fmtAxis: (v: number) => string;
    subText: (row: any) => string;
  }> = useMemo(() => ({
    slips: {
      labelVi: 'Bill / GD (Slips)',
      labelEn: 'Bills / Slips',
      color: '#224B85',
      mutedColor: '#9BB5D6',
      getVal: (r) => Number(r.customers) || 0,
      fmtVal: (v) => `${fmtNum(Math.round(v))} ${t('bill', 'slips')}`,
      fmtDeltaAbs: (d) => `${d >= 0 ? '+' : ''}${fmtNum(Math.round(d))} ${t('bill', 'slips')}`,
      fmtAxis: (v) => fmtNum(Math.round(v)),
      subText: (r) => `${fmtNum(r.net_items || 0)} ${t('SP', 'items')} • Net ${fmtCompactVnd(r.net_sales_excl ?? Math.round((r.net_sales_incl || 0) / 1.08))}`,
    },
    net_sale: {
      labelVi: 'Net Sale (excl. Tax)',
      labelEn: 'Net Sale (excl. Tax)',
      color: '#234E36',
      mutedColor: '#95BFA7',
      getVal: (r) => Number(r.net_sales_excl ?? Math.round((r.net_sales_incl || 0) / 1.08)) || 0,
      fmtVal: (v) => fmtVnd(Math.round(v)),
      fmtDeltaAbs: (d) => `${d >= 0 ? '+' : '-'}${fmtVnd(Math.abs(Math.round(d)))}`,
      fmtAxis: (v) => fmtCompactVnd(v),
      subText: (r) => `${fmtNum(r.customers || 0)} ${t('bill', 'slips')} • AOV ${fmtCompactVnd(r.aov_excl ?? Math.round((r.aov || 0) / 1.08))}`,
    },
    upt: {
      labelVi: 'Items / Bill (UPT)',
      labelEn: 'Items / Bill (UPT)',
      color: '#B57335',
      mutedColor: '#DFBA94',
      getVal: (r) => Number(r.upt) || 0,
      fmtVal: (v) => `${Number(v).toFixed(2)} ${t('SP/bill', 'items/bill')}`,
      fmtDeltaAbs: (d) => `${d >= 0 ? '+' : ''}${d.toFixed(2)} ${t('SP/bill', 'items/bill')}`,
      fmtAxis: (v) => Number(v).toFixed(1),
      subText: (r) => `${fmtNum(r.net_items || 0)} ${t('SP', 'items')} / ${fmtNum(r.customers || 0)} ${t('bill', 'slips')}`,
    },
    aov: {
      labelVi: 'DT / Bill (AOV excl.)',
      labelEn: 'Rev / Bill (AOV excl.)',
      color: '#6B4E71',
      mutedColor: '#BDA8C2',
      getVal: (r) => Number(r.aov_excl ?? Math.round((r.aov || 0) / 1.08)) || 0,
      fmtVal: (v) => fmtVnd(Math.round(v)),
      fmtDeltaAbs: (d) => `${d >= 0 ? '+' : '-'}${fmtVnd(Math.abs(Math.round(d)))}`,
      fmtAxis: (v) => fmtCompactVnd(v),
      subText: (r) => `${fmtNum(r.customers || 0)} ${t('bill', 'slips')} • UPT ${r.upt || 0}`,
    },
    void_rate: {
      labelVi: 'Tỷ lệ Hủy / Trả (%)',
      labelEn: 'Void / Return Rate (%)',
      color: '#BE123C',
      mutedColor: '#F2A3B6',
      invertDelta: true,
      getVal: (r) => Number(r.delete_rate_slip_pct) || 0,
      fmtVal: (v) => `${Number(v).toFixed(2)}%`,
      fmtDeltaAbs: (d) => `${d >= 0 ? '+' : ''}${d.toFixed(2)}pp`,
      fmtAxis: (v) => `${Number(v).toFixed(1)}%`,
      subText: (r) => `${r.delete_slips || 0} ${t('hủy', 'void')} • ${r.return_slips || 0} ${t('trả', 'ret')}`,
    },
  }), [t]);

  const def = metricDefs[metric];
  const trendByPeriod = useMemo(() => new Map((trend || []).map((r: any) => [r.period, r])), [trend]);

  // Show ONLY comparePeriod (if any) and activePeriod
  const chartData = useMemo(() => {
    const list: Array<{ period: string; label: string; value: number; subText: string; isActive: boolean }> = [];
    if (localCompare && localCompare !== activePeriod && trendByPeriod.has(localCompare)) {
      const r = trendByPeriod.get(localCompare);
      list.push({
        period: r.period,
        label: `${r.period} (${t('Kỳ so sánh', 'Compare')})`,
        value: def.getVal(r),
        subText: def.subText(r),
        isActive: false,
      });
    }
    const act = trendByPeriod.get(activePeriod) || (trend || [])[trend.length - 1];
    if (act) {
      list.push({
        period: act.period,
        label: `${act.period} (${t('Kỳ đang xem', 'Active')})`,
        value: def.getVal(act),
        subText: def.subText(act),
        isActive: true,
      });
    }
    return list;
  }, [trendByPeriod, trend, activePeriod, localCompare, def, t]);

  const activePoint = chartData.find(d => d.isActive) || null;
  const comparePoint = chartData.find(d => !d.isActive) || null;
  const diffAbs = activePoint && comparePoint ? activePoint.value - comparePoint.value : null;
  const diffPct =
    activePoint && comparePoint && comparePoint.value > 0
      ? Number((((activePoint.value - comparePoint.value) / comparePoint.value) * 100).toFixed(1))
      : null;
  const diffGood = diffAbs !== null ? (def.invertDelta ? diffAbs <= 0 : diffAbs >= 0) : true;

  const otherPeriods = useMemo(
    () => (trend || []).map((r: any) => r.period).filter((p: string) => p !== activePeriod).reverse(),
    [trend, activePeriod]
  );

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[1px] flex items-center justify-center p-3 sm:p-5"
      onClick={onClose}
    >
      <div
        className="bg-[#FFFDF9] border border-[#DCCBB6] rounded-2xl shadow-2xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-3.5 bg-[#FBF7F0] border-b border-[#E6DAC8] flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-extrabold text-[#3B281A] flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-[#224B85]" />
              {t('Biểu đồ cột so sánh:', 'Comparison Column Chart:')} {lang === 'en' ? def.labelEn : def.labelVi}
            </h3>
            <p className="text-[11px] text-[#7A6656] mt-0.5">
              {t('Kỳ đang xem:', 'Active:')} <b>{activePeriod || '—'}</b>
              {localCompare && localCompare !== activePeriod
                ? <> • {t('So sánh với:', 'vs')} <b>{localCompare}</b></>
                : <> • {t('Không so sánh', 'Single period')}</>}
              {' '}({granularity})
            </p>
          </div>
          <div className="flex items-center gap-2">
            <select
              aria-label={t('Chọn kỳ so sánh', 'Compare period')}
              value={localCompare}
              onChange={(e) => setLocalCompare(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg border border-[#D8CBB8] bg-white text-xs font-semibold text-[#3B281A] cursor-pointer"
            >
              <option value="">{t('Không so sánh', 'No compare')}</option>
              {otherPeriods.map((p: string) => (
                <option key={p} value={p}>{t('So với', 'vs')} {p}</option>
              ))}
            </select>
            {(metric === 'slips' || metric === 'void_rate') && onOpenSlips && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenSlips(metric === 'void_rate' ? 'void_return' : 'all');
                }}
                className="px-2.5 py-1.5 rounded-lg bg-[#224B85] text-white text-[11px] font-bold inline-flex items-center gap-1 hover:bg-[#193864] cursor-pointer"
              >
                {t('Xem Bill', 'Slips')} <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg hover:bg-[#EFE6D8] cursor-pointer"
              aria-label="Close"
            >
              <X className="w-4 h-4 text-[#6A5646]" />
            </button>
          </div>
        </div>

        {/* Metric Switcher Pills */}
        <div className="px-5 pt-3 flex flex-wrap items-center gap-1.5">
          {(['slips', 'net_sale', 'upt', 'aov', 'void_rate'] as KpiBarMetricKey[]).map((mk) => {
            const mDef = metricDefs[mk];
            const active = mk === metric;
            return (
              <button
                key={mk}
                type="button"
                onClick={() => setMetric(mk)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#3B281A] text-white'
                    : 'bg-[#F8F4EC] text-[#6e5543] border border-[#E6DDD1] hover:bg-[#EFE6D8]'
                }`}
              >
                {lang === 'en' ? mDef.labelEn : mDef.labelVi}
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4">
          {/* Focused Comparison Summary Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
            <div className="bg-[#FCF9F4] border border-[#E6DDD1] rounded-xl p-3">
              <div className="text-[10.5px] font-semibold text-[#7A6656]">
                {t(`Kỳ đang xem (${activePoint?.period || '—'})`, `Active (${activePoint?.period || '—'})`)}
              </div>
              <div className="text-base font-extrabold text-[#3B281A] font-mono tabular-nums mt-0.5">
                {activePoint ? def.fmtVal(activePoint.value) : '—'}
              </div>
              <div className="text-[10.5px] text-[#7A6656] mt-0.5">{activePoint?.subText}</div>
            </div>

            <div className="bg-[#FCF9F4] border border-[#E6DDD1] rounded-xl p-3">
              <div className="text-[10.5px] font-semibold text-[#7A6656]">
                {comparePoint
                  ? t(`Kỳ so sánh (${comparePoint.period})`, `Compare (${comparePoint.period})`)
                  : t('Kỳ so sánh', 'Compare Period')}
              </div>
              <div className="text-base font-extrabold text-[#6e5543] font-mono tabular-nums mt-0.5">
                {comparePoint ? def.fmtVal(comparePoint.value) : t('Không so sánh', 'None')}
              </div>
              <div className="text-[10.5px] text-[#7A6656] mt-0.5">{comparePoint?.subText || '—'}</div>
            </div>

            <div className={`border rounded-xl p-3 ${diffAbs === null ? 'bg-stone-50 border-stone-200' : diffGood ? 'bg-emerald-50/70 border-emerald-200' : 'bg-rose-50/70 border-rose-200'}`}>
              <div className="text-[10.5px] font-semibold text-[#6e5543]">{t('Chênh lệch', 'Variance')}</div>
              <div className={`text-base font-extrabold font-mono tabular-nums mt-0.5 ${diffAbs === null ? 'text-stone-500' : diffGood ? 'text-[#234E36]' : 'text-rose-700'}`}>
                {diffAbs !== null ? def.fmtDeltaAbs(diffAbs) : '—'}
              </div>
              <div className="text-[10.5px] font-bold mt-0.5 text-[#6e5543]">
                {diffPct !== null ? `${diffPct >= 0 ? '+' : ''}${diffPct}%` : '—'}
              </div>
            </div>
          </div>

          {/* Focused 1-or-2 Column Bar Chart */}
          <div className="bg-white border border-[#E6DDD1] rounded-xl p-4 h-[300px]">
            {chartData.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-[#9c8675]">
                {t('Chưa có dữ liệu cho kỳ đang chọn.', 'No data for selected period.')}
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData} margin={{ top: 18, right: 24, left: 8, bottom: 8 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#EFE6D8" vertical={false} />
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 12, fill: '#3B281A', fontWeight: 600 }}
                    axisLine={{ stroke: '#E6DDD1' }}
                    tickLine={false}
                  />
                  <YAxis
                    tick={{ fontSize: 11, fill: '#6e5543' }}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={(v) => def.fmtAxis(Number(v) || 0)}
                    width={68}
                  />
                  <Tooltip
                    cursor={{ fill: '#F8F4EC', opacity: 0.6 }}
                    content={({ active, payload }) => {
                      if (!active || !payload?.length) return null;
                      const d = payload[0].payload;
                      return (
                        <div className="bg-[#3B281A] text-white rounded-xl px-3 py-2 shadow-xl text-xs space-y-0.5">
                          <div className="font-bold text-amber-200">{d.label}</div>
                          <div className="font-mono font-extrabold text-sm">{def.fmtVal(d.value)}</div>
                          <div className="text-[10.5px] text-amber-100/80">{d.subText}</div>
                        </div>
                      );
                    }}
                  />
                  <Bar
                    dataKey="value"
                    radius={[8, 8, 0, 0]}
                    maxBarSize={88}
                    className="cursor-pointer"
                    onClick={(barData: any) => {
                      if (barData?.period && !barData.isActive && onSelectPeriod) {
                        onSelectPeriod(barData.period);
                      }
                    }}
                  >
                    {chartData.map((entry) => (
                      <Cell
                        key={entry.period}
                        fill={entry.isActive ? def.color : def.mutedColor}
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
