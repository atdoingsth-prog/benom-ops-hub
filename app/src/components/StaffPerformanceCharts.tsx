import React, { useState } from 'react';
import {
  Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import { fmtNum, fmtVnd } from '../api';
import { useI18n } from '../i18n';

interface BreakdownItem {
  name: string;
  rev_excl: number;
  qty: number;
  share_pct: number;
}

interface Props {
  titleScope: string;
  byCategory: BreakdownItem[];
  byProductType: BreakdownItem[];
  loading?: boolean;
}

const CAT_COLORS = ['#224B85', '#234E36', '#C97B35', '#6B4E71', '#0066B3', '#B55D3C', '#2D7A8C', '#8B4513', '#9C8B7A'];
const TYPE_COLORS: Record<string, string> = {
  'Manufacture (benom)': '#234E36',
  'Traffic Builder': '#224B85',
  'Chưa phân loại': '#9C8B7A',
};

function fmtCompact(v: number): string {
  const abs = Math.abs(v);
  if (abs >= 1e9) return `${(v / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${(v / 1e6).toFixed(1)}M`;
  if (abs >= 1e3) return `${Math.round(v / 1e3)}k`;
  return fmtNum(Math.round(v));
}

export default function StaffPerformanceCharts({ titleScope, byCategory, byProductType, loading }: Props) {
  const { t } = useI18n();
  const [hoveredTypeIdx, setHoveredTypeIdx] = useState<number | null>(null);

  if (loading) {
    return (
      <div className="space-y-3">
        <div className="bg-white rounded-xl border border-[#E6DDD1] p-8 text-center text-xs text-[#6e5543]">
          {t('Đang tải biểu đồ theo nhân viên...', 'Loading staff charts...')}
        </div>
      </div>
    );
  }

  const topCats = byCategory.length > 8
    ? [
        ...byCategory.slice(0, 7),
        {
          name: t(`Khác (${byCategory.length - 7})`, `Other (${byCategory.length - 7})`),
          rev_excl: byCategory.slice(7).reduce((s, x) => s + x.rev_excl, 0),
          qty: byCategory.slice(7).reduce((s, x) => s + x.qty, 0),
          share_pct: Number(byCategory.slice(7).reduce((s, x) => s + x.share_pct, 0).toFixed(1)),
        },
      ]
    : byCategory;

  return (
    <div className="space-y-4">
      {/* Chart 1: Revenue by Category */}
      <div className="bg-white rounded-xl border border-[#E6DDD1] p-4 space-y-2.5">
        <div>
          <h4 className="text-xs font-extrabold text-[#3B281A]">
            {t('1. Doanh số bán theo Ngành hàng (Net excl. Tax)', '1. Sales by Category (Net excl. Tax)')}
          </h4>
          <p className="text-[10.5px] text-[#6e5543] truncate">{titleScope}</p>
        </div>
        {topCats.length === 0 ? (
          <div className="py-8 text-center text-xs text-[#9c8675]">
            {t('Chưa có dữ liệu ngành hàng cho nhân viên này.', 'No category data available.')}
          </div>
        ) : (
          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={topCats} layout="vertical" margin={{ top: 4, right: 18, left: 4, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#EFE6D8" horizontal={false} />
                <XAxis type="number" tick={{ fontSize: 10, fill: '#6e5543' }} tickFormatter={(v) => fmtCompact(Number(v) || 0)} />
                <YAxis
                  type="category"
                  dataKey="name"
                  width={108}
                  tick={{ fontSize: 10, fill: '#3B281A', fontWeight: 600 }}
                  tickFormatter={(v) => String(v || '').length > 15 ? `${String(v).slice(0, 14)}…` : String(v)}
                />
                <Tooltip
                  cursor={{ fill: '#F8F4EC', opacity: 0.7 }}
                  content={({ active, payload }) => {
                    if (!active || !payload?.length) return null;
                    const d: BreakdownItem = payload[0].payload;
                    return (
                      <div className="bg-[#3B281A] text-white rounded-lg px-3 py-2 shadow-xl text-xs space-y-0.5">
                        <div className="font-bold text-amber-200">{d.name}</div>
                        <div className="font-mono font-extrabold">{fmtVnd(d.rev_excl)} ({d.share_pct}%)</div>
                        <div className="text-[10.5px] text-amber-100/80">{fmtNum(d.qty)} {t('SP', 'items')}</div>
                      </div>
                    );
                  }}
                />
                <Bar dataKey="rev_excl" radius={[0, 4, 4, 0]} maxBarSize={18}>
                  {topCats.map((entry, idx) => (
                    <Cell key={entry.name} fill={CAT_COLORS[idx % CAT_COLORS.length]} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      {/* Chart 2: Revenue by Traffic Builder / Manufacture (benom) */}
      <div className="bg-white rounded-xl border border-[#E6DDD1] p-4 space-y-2.5">
        <div>
          <h4 className="text-xs font-extrabold text-[#3B281A]">
            {t('2. Doanh số theo Traffic Builder / Manufacture (benom)', '2. Sales by Traffic Builder / Manufacture (benom)')}
          </h4>
          <p className="text-[10.5px] text-[#6e5543] truncate">{titleScope}</p>
        </div>
        {byProductType.length === 0 ? (
          <div className="py-8 text-center text-xs text-[#9c8675]">
            {t('Chưa có dữ liệu phân loại sản phẩm.', 'No product type data available.')}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
            <div className="sm:col-span-6 h-48 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <defs>
                    <filter id="staffTypePieShadow" x="-10%" y="-10%" width="120%" height="120%">
                      <feDropShadow dx="0" dy="3" stdDeviation="3" floodColor="#3B281A" floodOpacity="0.16" />
                    </filter>
                  </defs>
                  <Pie
                    data={byProductType}
                    dataKey="rev_excl"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    innerRadius={36}
                    outerRadius={72}
                    paddingAngle={2}
                    filter="url(#staffTypePieShadow)"
                    onMouseEnter={(_, idx) => setHoveredTypeIdx(idx)}
                    onMouseLeave={() => setHoveredTypeIdx(null)}
                  >
                    {byProductType.map((entry, idx) => (
                      <Cell
                        key={entry.name}
                        fill={TYPE_COLORS[entry.name] || CAT_COLORS[idx % CAT_COLORS.length]}
                        stroke="#FFFDF9"
                        strokeWidth={hoveredTypeIdx === idx ? 2.5 : 1.5}
                      />
                    ))}
                  </Pie>
                  <Tooltip
                    content={({ active, payload }) => {
                      if (!active || !payload?.length) return null;
                      const d: BreakdownItem = payload[0].payload;
                      return (
                        <div className="bg-[#3B281A] text-white rounded-lg px-3 py-2 shadow-xl text-xs space-y-0.5">
                          <div className="font-bold text-amber-200">{d.name}</div>
                          <div className="font-mono font-extrabold">{fmtVnd(d.rev_excl)} ({d.share_pct}%)</div>
                          <div className="text-[10.5px] text-amber-100/80">{fmtNum(d.qty)} {t('SP', 'items')}</div>
                        </div>
                      );
                    }}
                  />
                </PieChart>
              </ResponsiveContainer>
            </div>
            <div className="sm:col-span-6 space-y-2 text-xs">
              {byProductType.map((entry, idx) => {
                const clr = TYPE_COLORS[entry.name] || CAT_COLORS[idx % CAT_COLORS.length];
                return (
                  <div
                    key={entry.name}
                    onMouseEnter={() => setHoveredTypeIdx(idx)}
                    onMouseLeave={() => setHoveredTypeIdx(null)}
                    className={`p-2 rounded-lg border transition-colors ${
                      hoveredTypeIdx === idx ? 'bg-[#F8F4EC] border-[#D6BCA5]' : 'bg-[#FCF9F4] border-[#F0E8DC]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-bold text-[#3B281A] truncate">
                        <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ backgroundColor: clr }} />
                        {entry.name}
                      </span>
                      <span className="font-mono font-extrabold text-[#224B85]">{entry.share_pct}%</span>
                    </div>
                    <div className="flex items-center justify-between text-[10.5px] text-[#6e5543] mt-0.5 font-mono">
                      <span>{fmtVnd(entry.rev_excl)}</span>
                      <span>{fmtNum(entry.qty)} SP</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
