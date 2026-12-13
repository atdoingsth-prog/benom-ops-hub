import React, { useState } from 'react';
import {
  Bar, CartesianGrid, ComposedChart, Legend, Line,
  ResponsiveContainer, Tooltip, XAxis, YAxis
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

interface Props {
  trend: TrendPoint[];
  granularity: string;
  activePeriod: string;
  comparePeriod: string;
}

export default function SalesPerformanceChart({ trend, granularity, activePeriod, comparePeriod }: Props) {
  const { t } = useI18n();
  const [mode, setMode] = useState<'financial' | 'ratios' | 'price_qty'>('financial');

  // Show at most the last 24 periods so weekly charts remain readable
  const chartData = trend.length > 24 ? trend.slice(-24) : trend;

  if (!chartData.length) {
    return (
      <div className="bg-white rounded-xl border border-[#E6DDD1] p-6 text-center text-xs text-[#6e5543]">
        {t('Không có dữ liệu xu hướng cho bộ lọc hiện tại.', 'No trend data for the current filter.')}
      </div>
    );
  }

  return (
    <div className="bg-white rounded-xl border border-[#E6DDD1] p-4 space-y-3">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-[#3B281A]">
            {t(
              `Xu hướng theo ${granularity === 'week' ? 'Tuần' : granularity === 'quarter' ? 'Quý' : granularity === 'year' ? 'Năm' : 'Tháng'} (${chartData.length} kỳ)`,
              `${granularity === 'week' ? 'Weekly' : granularity === 'quarter' ? 'Quarterly' : granularity === 'year' ? 'Annual' : 'Monthly'} Performance Trend (${chartData.length} periods)`
            )}
          </h3>
          <p className="text-[11px] text-[#6e5543]">
            {t('Kỳ chính:', 'Active:')} <strong className="text-[#3B281A]">{activePeriod}</strong>
            {comparePeriod && (
              <> • {t('So sánh:', 'Compare:')} <strong className="text-[#224B85]">{comparePeriod}</strong></>
            )}
          </p>
        </div>
        <div className="inline-flex rounded-lg bg-[#F8F4EC] border border-[#E6DDD1] p-0.5 text-[11px]">
          {[
            { id: 'financial', label: t('Doanh thu / Chi phí / LN', 'Rev / Cost / Profit') },
            { id: 'ratios', label: t('Biên LN % & DT/CP %', 'Margin % & Rev/Cost %') },
            { id: 'price_qty', label: t('SL bán & Giá bán TB', 'Qty & Avg Price') },
          ].map(m => (
            <button
              key={m.id}
              type="button"
              onClick={() => setMode(m.id as any)}
              className={`px-2.5 py-1 rounded-md font-semibold transition cursor-pointer ${
                mode === m.id ? 'bg-[#3B281A] text-white' : 'text-[#6e5543] hover:text-[#3B281A]'
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>

      <div className="h-64 w-full">
        <ResponsiveContainer width="100%" height="100%">
          {mode === 'financial' ? (
            <ComposedChart data={chartData} margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#EFE7DC" />
              <XAxis dataKey="label" tick={{ fontSize: 10, fill: '#6e5543' }} interval="preserveStartEnd" />
              <YAxis tick={{ fontSize: 10, fill: '#6e5543' }} tickFormatter={v => `${v}M`} />
              <Tooltip
                content={({ active, payload }) => {
                  if (!active || !payload?.length) return null;
                  const p: TrendPoint = payload[0].payload;
                  return (
                    <div className="bg-white border border-[#D6BCA5] rounded-lg px-3 py-2 shadow-md text-xs space-y-1">
                      <div className="font-bold text-[#3B281A]">{p.label}</div>
                      <div className="text-[#224B85]">{t('Doanh thu:', 'Revenue:')} <strong>{fmtVnd(p.rev)}</strong></div>
                      <div className="text-[#8B5A2B]">{t('Chi phí vốn:', 'COGS:')} <strong>{fmtVnd(p.cost)}</strong></div>
                      <div className="text-[#234E36]">{t('Lợi nhuận gộp:', 'Gross Profit:')} <strong>{fmtVnd(p.profit)}</strong></div>
                      <div className="border-t border-[#EFE7DC] pt-1 text-[11px] text-[#6e5543]">
                        {t('LN/DT:', 'Margin:')} <strong>{p.margin_pct}%</strong> • {t('DT/CP:', 'Rev/Cost:')} <strong>{p.rev_to_cost_pct}%</strong>
                      </div>
                    </div>
                  );
                }}
              />
              <Legend wrapperStyle={{ fontSize: 11 }} />
              <Bar dataKey="rev_m" name={t('Doanh thu (tr đ)', 'Revenue (M)')} fill="#224B85" radius={[3, 3, 0, 0]} maxBarSize={28} />
              <Bar dataKey="cost_m" name={t('Chi phí vốn (tr đ)', 'COGS (M)')} fill="#D6BCA5" radius={[3, 3, 0, 0]} maxBarSize={28} />
              <Line type="monotone" dataKey="profit_m" name={t('Lợi nhuận gộp (tr đ)', 'Gross Profit (M)')} stroke="#234E36" strokeWidth={2.5} dot={{ r: 3 }} />
            </ComposedChart>
          ) : mode === 'ratios' ? (
            <ComposedChart data={chartData} margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#EFE7DC" />
              <XAxis dataKey="label" tick={{ fontSize: 10, fill: '#6e5543' }} interval="preserveStartEnd" />
              <YAxis yAxisId="left" tick={{ fontSize: 10, fill: '#234E36' }} tickFormatter={v => `${v}%`} />
              <YAxis yAxisId="right" orientation="right" tick={{ fontSize: 10, fill: '#224B85' }} tickFormatter={v => `${v}%`} />
              <Tooltip
                content={({ active, payload }) => {
                  if (!active || !payload?.length) return null;
                  const p: TrendPoint = payload[0].payload;
                  return (
                    <div className="bg-white border border-[#D6BCA5] rounded-lg px-3 py-2 shadow-md text-xs space-y-1">
                      <div className="font-bold text-[#3B281A]">{p.label}</div>
                      <div className="text-[#234E36]">{t('Lợi nhuận / Doanh thu:', 'Profit / Revenue:')} <strong>{p.margin_pct}%</strong></div>
                      <div className="text-[#224B85]">{t('Doanh thu / Chi phí:', 'Revenue / Cost:')} <strong>{p.rev_to_cost_pct}% ({(p.rev_to_cost_pct / 100).toFixed(2)}x)</strong></div>
                      <div className="text-[11px] text-[#6e5543]">{t('Doanh thu:', 'Rev:')} {fmtVnd(p.rev)}</div>
                    </div>
                  );
                }}
              />
              <Legend wrapperStyle={{ fontSize: 11 }} />
              <Line yAxisId="left" type="monotone" dataKey="margin_pct" name={t('Lợi nhuận / Doanh thu (%)', 'Profit / Revenue (%)')} stroke="#234E36" strokeWidth={2.5} dot={{ r: 3 }} />
              <Line yAxisId="right" type="monotone" dataKey="rev_to_cost_pct" name={t('Doanh thu / Chi phí (%)', 'Revenue / Cost (%)')} stroke="#224B85" strokeWidth={2.5} dot={{ r: 3 }} />
            </ComposedChart>
          ) : (
            <ComposedChart data={chartData} margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#EFE7DC" />
              <XAxis dataKey="label" tick={{ fontSize: 10, fill: '#6e5543' }} interval="preserveStartEnd" />
              <YAxis yAxisId="left" tick={{ fontSize: 10, fill: '#6e5543' }} />
              <YAxis yAxisId="right" orientation="right" tick={{ fontSize: 10, fill: '#8B5A2B' }} tickFormatter={v => `${Math.round(v / 1000)}k`} />
              <Tooltip
                content={({ active, payload }) => {
                  if (!active || !payload?.length) return null;
                  const p: TrendPoint = payload[0].payload;
                  return (
                    <div className="bg-white border border-[#D6BCA5] rounded-lg px-3 py-2 shadow-md text-xs space-y-1">
                      <div className="font-bold text-[#3B281A]">{p.label}</div>
                      <div className="text-[#224B85]">{t('Số lượng bán:', 'Units Sold:')} <strong>{fmtNum(p.qty)}</strong></div>
                      <div className="text-[#8B5A2B]">{t('Giá bán bình quân:', 'Avg Selling Price:')} <strong>{fmtVnd(p.avg_price)}</strong></div>
                      <div className="text-[11px] text-[#6e5543]">{t('Doanh thu:', 'Revenue:')} {fmtVnd(p.rev)}</div>
                    </div>
                  );
                }}
              />
              <Legend wrapperStyle={{ fontSize: 11 }} />
              <Bar yAxisId="left" dataKey="qty" name={t('Số lượng bán (SP)', 'Units Sold')} fill="#7C5638" radius={[3, 3, 0, 0]} maxBarSize={28} />
              <Line yAxisId="right" type="monotone" dataKey="avg_price" name={t('Giá bán bình quân (đ)', 'Avg Selling Price (VND)')} stroke="#C2410C" strokeWidth={2.5} dot={{ r: 3 }} />
            </ComposedChart>
          )}
        </ResponsiveContainer>
      </div>
    </div>
  );
}
