import React from 'react';
import {
  Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import { fmtNum, fmtVnd } from '../api';
import { useI18n } from '../i18n';

interface TierRow {
  tier: string;
  color: string;
  count: number;
  share_pct: number;
  spend_12m_excl: number;
  spend_lifetime_excl: number;
  orders: number;
  avg_spend_excl: number;
}

interface TrendRow {
  period: string;
  orders: number;
  active_buyers: number;
  rev_excl: number;
  aov_excl: number;
}

interface Props {
  tierDistribution: TierRow[];
  trend: TrendRow[];
  activePeriod: string;
  comparePeriod: string;
  onSelectTier?: (tier: string) => void;
}

const fmtCompact = (v: number) => {
  const n = Number(v) || 0;
  if (Math.abs(n) >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (Math.abs(n) >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (Math.abs(n) >= 1e3) return `${Math.round(n / 1e3)}k`;
  return String(Math.round(n));
};

export default function MembershipCharts({
  tierDistribution,
  trend,
  activePeriod,
  comparePeriod,
  onSelectTier,
}: Props) {
  const { t } = useI18n();
  const totalMembers = tierDistribution.reduce((s, r) => s + r.count, 0);
  const recentTrend = trend.slice(-12);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
      {/* Circle / Donut Chart: Customer Tier Distribution */}
      <div className="lg:col-span-5 bg-white rounded-xl border border-[#E6DDD1] p-4 shadow-sm flex flex-col">
        <div className="flex items-center justify-between mb-2">
          <div>
            <h3 className="text-sm font-extrabold text-[#3B281A]">
              {t('Cơ cấu Hạng Thành viên (2027)', 'Member Tier Distribution (2027)')}
            </h3>
            <p className="text-[11px] text-[#7A6656]">
              {t('Click vào từng hạng để lọc danh sách khách hàng', 'Click any tier to filter customer directory')}
            </p>
          </div>
          <span className="px-2 py-0.5 rounded-full bg-[#FAF7F2] border border-[#E6DDD1] text-[11px] font-bold text-[#3B281A] font-mono">
            {fmtNum(totalMembers)} KH
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center flex-1">
          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={tierDistribution.filter(d => d.count > 0)}
                  dataKey="count"
                  nameKey="tier"
                  cx="50%"
                  cy="50%"
                  innerRadius={48}
                  outerRadius={78}
                  paddingAngle={2}
                  onClick={(entry: any) => entry?.tier && onSelectTier?.(entry.tier)}
                  className="cursor-pointer"
                >
                  {tierDistribution.filter(d => d.count > 0).map((entry) => (
                    <Cell key={entry.tier} fill={entry.color} stroke="#FFFDF9" strokeWidth={2} />
                  ))}
                </Pie>
                <Tooltip
                  formatter={(value: any, name: any) => [`${fmtNum(Number(value))} KH`, name]}
                  contentStyle={{ borderRadius: 10, borderColor: '#E6DDD1', fontSize: 12 }}
                />
              </PieChart>
            </ResponsiveContainer>
          </div>

          <div className="space-y-2">
            {tierDistribution.map(row => (
              <button
                key={row.tier}
                type="button"
                onClick={() => onSelectTier?.(row.tier)}
                className="w-full text-left p-2 rounded-lg border border-[#EFE6DA] hover:border-[#3B281A] hover:bg-[#FAF7F2] transition-colors cursor-pointer"
              >
                <div className="flex items-center justify-between text-xs">
                  <span className="inline-flex items-center gap-1.5 font-bold text-[#3B281A]">
                    <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: row.color }} />
                    {row.tier}
                  </span>
                  <span className="font-mono font-extrabold text-[#3B281A]">
                    {fmtNum(row.count)} <span className="text-[10px] font-semibold text-[#7A6656]">({row.share_pct}%)</span>
                  </span>
                </div>
                <div className="flex items-center justify-between text-[10.5px] text-[#7A6656] mt-0.5">
                  <span>{t('DT 12T:', '12M Rev:')} <b className="font-mono text-[#234E36]">{fmtCompact(row.spend_12m_excl)}</b></span>
                  <span>{fmtNum(row.orders)} {t('đơn', 'ord')}</span>
                </div>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Period Revenue & Orders Comparison Chart */}
      <div className="lg:col-span-7 bg-white rounded-xl border border-[#E6DDD1] p-4 shadow-sm flex flex-col">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
          <div>
            <h3 className="text-sm font-extrabold text-[#3B281A]">
              {t('Xu hướng Doanh thu (-VAT) & Số đơn Thành viên theo kỳ', 'Member Net Revenue (-VAT) & Orders by Period')}
            </h3>
            <p className="text-[11px] text-[#7A6656]">
              {t('Kỳ đang xem:', 'Active:')} <b className="text-[#234E36]">{activePeriod}</b>
              {comparePeriod ? (
                <> • {t('So sánh:', 'Compare:')} <b className="text-[#224B85]">{comparePeriod}</b></>
              ) : null}
            </p>
          </div>
        </div>

        <div className="h-60 w-full flex-1">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={recentTrend} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#F0E8DC" vertical={false} />
              <XAxis dataKey="period" tick={{ fontSize: 11, fill: '#6e5543' }} />
              <YAxis yAxisId="rev" tickFormatter={fmtCompact} tick={{ fontSize: 11, fill: '#234E36' }} width={52} />
              <YAxis yAxisId="ord" orientation="right" tick={{ fontSize: 11, fill: '#224B85' }} width={34} />
              <Tooltip
                formatter={(val: any, name: any) => {
                  if (name === 'rev_excl' || String(name).includes('Doanh thu') || String(name).includes('Revenue')) {
                    return [fmtVnd(Number(val)), t('Doanh thu (-VAT)', 'Net Revenue (-VAT)')];
                  }
                  return [`${fmtNum(Number(val))} ${t('đơn', 'orders')}`, t('Số đơn', 'Orders')];
                }}
                contentStyle={{ borderRadius: 10, borderColor: '#E6DDD1', fontSize: 12 }}
              />
              <Legend wrapperStyle={{ fontSize: 11 }} />
              <Bar yAxisId="rev" dataKey="rev_excl" name={t('Doanh thu (-VAT)', 'Net Revenue (-VAT)')} radius={[5, 5, 0, 0]} maxBarSize={32}>
                {recentTrend.map((entry) => (
                  <Cell
                    key={entry.period}
                    fill={
                      entry.period === activePeriod
                        ? '#234E36'
                        : entry.period === comparePeriod
                          ? '#224B85'
                          : '#B7D1C2'
                    }
                  />
                ))}
              </Bar>
              <Bar yAxisId="ord" dataKey="orders" name={t('Số đơn hàng', 'Orders')} fill="#C97B35" radius={[4, 4, 0, 0]} maxBarSize={16} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
}
