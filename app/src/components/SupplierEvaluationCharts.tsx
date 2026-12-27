import React, { useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { fmtNum, fmtVnd } from '../api';
import { useI18n } from '../i18n';

interface Top5Point {
  code: string;
  name: string;
  revenue: number;
  inv_cost: number;
  score: number;
  tier: string;
}

interface MonthlyPoint {
  month: string;
  po_count: number;
  sales_qty_factory: number;
  sales_qty_trading: number;
  sales_qty_total: number;
}

interface Props {
  factoryTop5: Top5Point[];
  tradingTop5: Top5Point[];
  monthlyTrend: MonthlyPoint[];
  onSelectSupplier?: (code: string) => void;
}

function fmtShortM(v: number) {
  const n = Number(v) || 0;
  if (Math.abs(n) >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(2)}B`;
  if (Math.abs(n) >= 1_000_000) return `${Math.round(n / 1_000_000)}M`;
  if (Math.abs(n) >= 1_000) return `${Math.round(n / 1_000)}K`;
  return String(n);
}

export default function SupplierEvaluationCharts({
  factoryTop5,
  tradingTop5,
  monthlyTrend,
  onSelectSupplier,
}: Props) {
  const { t } = useI18n();
  const [groupChart, setGroupChart] = useState<'FACTORY' | 'TRADING'>('FACTORY');

  const activeTop5 = groupChart === 'FACTORY' ? factoryTop5 : tradingTop5;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      {/* Chart 1: Top 5 + Others Revenue vs Inventory Cost */}
      <div className="bg-[#FFFDF9] rounded-2xl border border-[#E6DDD1] p-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div>
            <div className="text-sm font-bold text-[#3B281A]">
              {t('Top 5 NCC: Doanh thu (-VAT) vs Vốn Tồn kho', 'Top 5 Suppliers: Revenue (-VAT) vs Inventory Cost')}
            </div>
            <div className="text-[11px] text-[#6E5543]">
              {t('Nhấp vào cột để xem chi tiết SKU & Heatmap T1–T12 của NCC', 'Click a bar to inspect supplier SKU Heatmap T1–T12')}
            </div>
          </div>
          <div className="inline-flex bg-[#F8F4EC] border border-[#E6DDD1] rounded-xl p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setGroupChart('FACTORY')}
              className={`px-2.5 py-1 rounded-lg font-semibold cursor-pointer transition ${
                groupChart === 'FACTORY' ? 'bg-[#3B281A] text-white' : 'text-[#6E5543] hover:text-[#3B281A]'
              }`}
            >
              Factory (8)
            </button>
            <button
              type="button"
              onClick={() => setGroupChart('TRADING')}
              className={`px-2.5 py-1 rounded-lg font-semibold cursor-pointer transition ${
                groupChart === 'TRADING' ? 'bg-[#3B281A] text-white' : 'text-[#6E5543] hover:text-[#3B281A]'
              }`}
            >
              Trading (19)
            </button>
          </div>
        </div>

        <div className="h-[270px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={activeTop5}
              margin={{ top: 8, right: 12, left: 0, bottom: 18 }}
              onClick={(state: any) => {
                const code = state?.activePayload?.[0]?.payload?.code;
                if (code && code !== 'OTHERS' && onSelectSupplier) onSelectSupplier(code);
              }}
            >
              <CartesianGrid strokeDasharray="3 3" stroke="#EFE7DC" />
              <XAxis dataKey="name" tick={{ fontSize: 10, fill: '#4E3828' }} interval={0} angle={-12} textAnchor="end" height={42} />
              <YAxis tickFormatter={fmtShortM} tick={{ fontSize: 10, fill: '#6E5543' }} width={50} />
              <Tooltip
                formatter={(val: any, name: any) => [fmtVnd(Number(val) || 0), name]}
                contentStyle={{ borderRadius: 12, borderColor: '#E6DDD1', fontSize: 12 }}
              />
              <Legend wrapperStyle={{ fontSize: 11 }} />
              <Bar
                dataKey="revenue"
                name={t('Doanh thu 2026 (-VAT)', 'Revenue 2026 (-VAT)')}
                fill="#224B85"
                radius={[6, 6, 0, 0]}
                className="cursor-pointer"
              />
              <Bar
                dataKey="inv_cost"
                name={t('Giá trị Tồn kho (3001+9005)', 'Inventory Cost (3001+9005)')}
                fill="#C47B2B"
                radius={[6, 6, 0, 0]}
                className="cursor-pointer"
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Chart 2: Monthly PO Count & Sales Qty T1-T12 */}
      <div className="bg-[#FFFDF9] rounded-2xl border border-[#E6DDD1] p-4 shadow-xs">
        <div className="mb-3">
          <div className="text-sm font-bold text-[#3B281A]">
            {t('Xu hướng T1–T12: SL Bán (Factory + Trading) vs Số lượng PO', 'T1–T12 Trend: Sales Qty (Factory + Trading) vs PO Count')}
          </div>
          <div className="text-[11px] text-[#6E5543]">
            {t('Đối chiếu nhịp nhập hàng (PO) và tốc độ tiêu thụ hàng tháng tại Store 3001', 'Compare monthly PO cadence against Store 3001 sell-through')}
          </div>
        </div>

        <div className="h-[270px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={monthlyTrend} margin={{ top: 8, right: 12, left: 0, bottom: 8 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#EFE7DC" />
              <XAxis dataKey="month" tick={{ fontSize: 11, fill: '#4E3828' }} />
              <YAxis yAxisId="left" tick={{ fontSize: 10, fill: '#6E5543' }} width={42} />
              <YAxis yAxisId="right" orientation="right" tick={{ fontSize: 10, fill: '#7B4B94' }} width={32} />
              <Tooltip
                formatter={(val: any, name: any) => [fmtNum(Number(val) || 0), name]}
                contentStyle={{ borderRadius: 12, borderColor: '#E6DDD1', fontSize: 12 }}
              />
              <Legend wrapperStyle={{ fontSize: 11 }} />
              <Bar
                yAxisId="left"
                dataKey="sales_qty_factory"
                stackId="qty"
                name={t('SL Bán Factory', 'Factory Sales Qty')}
                fill="#3B281A"
                radius={[0, 0, 0, 0]}
              />
              <Bar
                yAxisId="left"
                dataKey="sales_qty_trading"
                stackId="qty"
                name={t('SL Bán Trading', 'Trading Sales Qty')}
                fill="#2E7D5B"
                radius={[5, 5, 0, 0]}
              />
              <Line
                yAxisId="right"
                type="monotone"
                dataKey="po_count"
                name={t('Số PO phát sinh', 'PO Count')}
                stroke="#7B4B94"
                strokeWidth={2.5}
                dot={{ r: 3.5, fill: '#7B4B94' }}
              />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
}
