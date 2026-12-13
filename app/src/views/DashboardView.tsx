import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle, ArrowRightLeft, BarChart3, CheckCircle2, Flame,
  PackagePlus, ShieldAlert, ShoppingBag, Star, Store, TrendingUp, Truck, Warehouse
} from 'lucide-react';
import {
  Bar, BarChart, CartesianGrid, Cell, ComposedChart, Legend, Line,
  ResponsiveContainer, Tooltip, XAxis, YAxis
} from 'recharts';
import { apiGet, AuthUser, canDo, fmtMonth, fmtNum, fmtVnd, NavIntent } from '../api';
import { useI18n } from '../i18n';

interface Props {
  user: AuthUser;
  onToast: (msg: string, tone?: 'ok' | 'err') => void;
  onNavigate: (tab: string, intent?: NavIntent) => void;
}

export default function DashboardView({ user, onToast, onNavigate }: Props) {
  const { t, pName } = useI18n();
  const canOpenWarehouse = canDo(user, 'warehouse', 'view');
  const canUploadErp = canDo(user, 'warehouse', 'approve');
  const canOpenMerchandise = canDo(user, 'merchandise', 'view');
  const canOpenSales = canDo(user, 'sales', 'view');
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  const [sup3001Metric, setSup3001Metric] = useState<'cost_m' | 'qty'>('cost_m');

  const load = async () => {
    setLoading(true);
    try {
      setData(await apiGet('/api/dashboard', { cacheMs: 30000 }));
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const openWh9005Stock = (supplier = 'ALL') => {
    onNavigate('warehouse', { subTab: 'wh9005', wh9005Sub: 'stock', selectedSupplier: supplier });
  };

  const openStore3001Stock = (supplier = 'ALL') => {
    onNavigate('warehouse', { subTab: 'store3001', store3001Sub: 'stock', selectedSupplier: supplier });
  };

  const trendChart = useMemo(() => (data?.store3001Trend || []).map((r: any) => ({
    month: fmtMonth(r.target_month),
    salesM: Number((r.sales_amt / 1e6).toFixed(1)),
    inv3001M: Number((r.close_cst / 1e6).toFixed(1)),
    inv9005M: Number(((r.close_cst_9005 || 0) / 1e6).toFixed(1)),
    invTotalM: Number((((r.close_cst || 0) + (r.close_cst_9005 || 0)) / 1e6).toFixed(1)),
    gp: r.gp_pct,
  })), [data?.store3001Trend]);

  const wh9005Suppliers: any[] = data?.wh9005?.suppliers || [];
  const wh3001Suppliers: any[] = data?.wh3001?.suppliers || [];

  const sup9005Chart = useMemo(() => wh9005Suppliers.slice(0, 8).map((s: any) => ({
    fullSupplier: s.supplier,
    name: s.supplier.length > 16 ? s.supplier.slice(0, 16) + '…' : s.supplier,
    area: s.area_m2,
    qty: s.qty,
    skuCount: s.sku_count || 0,
    sharePct: s.share_pct || 0,
  })), [wh9005Suppliers]);

  const sup3001Chart = useMemo(() => {
    const sorted = [...wh3001Suppliers].sort((a, b) => (Number(b[sup3001Metric]) || 0) - (Number(a[sup3001Metric]) || 0));
    return sorted.slice(0, 8).map((s: any) => ({
      fullSupplier: s.supplier,
      name: s.supplier.length > 16 ? s.supplier.slice(0, 16) + '…' : s.supplier,
      val: sup3001Metric === 'cost_m' ? s.cost_m : s.qty,
      costM: s.cost_m,
      cost: s.cost,
      qty: s.qty,
      skuCount: s.sku_count || 0,
      sharePct: s.share_pct || 0,
    }));
  }, [wh3001Suppliers, sup3001Metric]);

  if (loading || !data) {
    return <div className="p-8 text-center text-[#6e5543] text-sm">{t('Đang tải dữ liệu vận hành benom...', 'Loading benom operations data...')}</div>;
  }

  const { orderStats, tracking3plStats, wh9005, wh3001, negativeStock, replenishAlerts, slowMovingTotal, bestSellersTotal, ticketStats, qcStats, csatStats } = data;
  const t3 = tracking3plStats || {
    slip_count: orderStats.total_orders,
    total_3pl_cost: orderStats.total_3pl_cost,
    total_cust_fee: orderStats.total_cust_fee,
    fee_to_sales_pct: 0,
    freeship_count: orderStats.promo_free_orders,
  };
  const otifPct = orderStats.total_orders > 0 ? Math.round((orderStats.done_orders / orderStats.total_orders) * 100) : 0;
  const isOverCap = wh9005.total_area_m2 >= 285;
  const bestSummary = bestSellersTotal || { count: 0, total_qty: 0, total_sales_amt: 0 };
  const slowSummary = slowMovingTotal || { count: 0, total_cost: 0 };

  return (
    <div className="space-y-6">
      {/* Page Title */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold text-[#3B281A]">{t('Tổng Quan Vận Hành benom', 'benom Operations Dashboard')}</h1>
          <p className="text-xs text-[#6e5543] mt-0.5">
            {t(`Dữ liệu thực tế ERP 3001 (${fmtMonth(data.latest3001)}) • Kho 9005 Toàn Nhất (${fmtMonth(wh9005.target_month)}) • Điều phối & Hậu mãi`, `Live ERP Store 3001 (${fmtMonth(data.latest3001)}) • DC 9005 (${fmtMonth(wh9005.target_month)}) • Dispatch & After-sales`)}
          </p>
        </div>
        {canOpenWarehouse && (
          <button
            onClick={() => onNavigate('warehouse', { subTab: canUploadErp ? 'erp' : 'wh9005' })}
            className="self-start sm:self-auto px-3.5 py-2 rounded-lg bg-[#3B281A] text-[#F8F4EC] text-xs font-semibold hover:bg-[#563C28] cursor-pointer"
          >
            {canUploadErp ? t('+ Nạp file ERP CSV / Toàn Nhất mới', '+ Import ERP CSV / Warehouse Slips') : t('Mở Kho Vận & ERP', 'Open Warehouse & ERP')}
          </button>
        )}
      </div>

      {/* KPI Grid (clickable quick-navigation cards) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <button
          type="button"
          onClick={() => onNavigate('orders', { subTab: 'orders' })}
          title={t('Số liệu từ module Điều Phối (đơn điều phối 2025–2026)', 'Source: Dispatch orders register (2025–2026)')}
          className="text-left bg-white rounded-xl p-4 border border-[#E6DDD1] shadow-xs hover:border-[#3B281A]/40 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs text-[#6e5543] font-medium">
            <span>{t('Đơn Điều Phối & Lắp', 'Dispatch & Install Orders')}</span>
            <Truck className="w-4 h-4 text-[#224B85]" />
          </div>
          <div className="text-2xl font-bold text-[#3B281A] mt-2">{fmtNum(orderStats.total_orders)}</div>
          <div className="text-[11px] text-[#234E36] mt-1 font-medium">
            {t('Hoàn tất:', 'Done:')} {otifPct}% • {t('Có lắp đặt:', 'Install:')} {orderStats.install_orders}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('delivery3pl', { subTab: 'report', delivery3plMonth: 'ALL' })}
          title={t('Đồng bộ trực tiếp với Báo cáo Theo dõi 3PL (Tất cả hóa đơn POS 2026)', 'Synced directly with 3PL Delivery Tracking Report (All 2026 POS slips)')}
          className="text-left bg-white rounded-xl p-4 border border-[#E6DDD1] shadow-xs hover:border-[#3B281A]/40 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs text-[#6e5543] font-medium">
            <span>{t('Chi Phí Ship 3PL (POS)', '3PL Shipping Cost (POS)')}</span>
            <TrendingUp className="w-4 h-4 text-[#3B281A]" />
          </div>
          <div className="text-2xl font-bold text-[#3B281A] mt-2">{fmtVnd(t3.total_3pl_cost)}</div>
          <div className="text-[11px] text-[#6e5543] mt-1">
            {t('Khách đóng:', 'Cust. Paid:')} {fmtVnd(t3.total_cust_fee)} • {fmtNum(t3.slip_count)} {t('đơn POS', 'POS slips')}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('warehouse', { subTab: 'wh9005', wh9005Sub: 'stock' })}
          className={`text-left bg-white rounded-xl p-4 border shadow-xs hover:border-[#3B281A]/40 transition-colors cursor-pointer ${isOverCap ? 'border-[#9A2B26]' : 'border-[#E6DDD1]'}`}
        >
          <div className="flex items-center justify-between text-xs text-[#6e5543] font-medium">
            <span>{t('Diện Tích Kho 9005', 'DC 9005 Footprint')}</span>
            <Warehouse className={`w-4 h-4 ${isOverCap ? 'text-[#9A2B26]' : 'text-[#234E36]'}`} />
          </div>
          <div className="text-2xl font-bold text-[#3B281A] mt-2">
            {wh9005.total_area_m2} <span className="text-sm font-normal text-[#6e5543]">/ 300 m²</span>
          </div>
          <div className="w-full h-2 bg-[#F8F4EC] rounded-full overflow-hidden mt-2">
            <div
              className={`h-full rounded-full ${wh9005.utilization_pct >= 95 ? 'bg-[#9A2B26]' : wh9005.utilization_pct >= 85 ? 'bg-amber-600' : 'bg-[#234E36]'}`}
              style={{ width: `${Math.min(100, wh9005.utilization_pct)}%` }}
            />
          </div>
          <div className="text-[11px] text-[#6e5543] mt-1">
            {wh9005.utilization_pct}% {t('trần HĐ 019-2026', 'of 300m² cap')} • {fmtNum(wh9005.total_qty)} {t('sp', 'pcs')} ({wh9005.sku_count} SKU)
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('warranty', { subTab: 'warranty' })}
          className="text-left bg-white rounded-xl p-4 border border-[#E6DDD1] shadow-xs hover:border-[#3B281A]/40 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs text-[#6e5543] font-medium">
            <span>{t('CSAT & Hậu Mãi', 'CSAT & After-sales')}</span>
            <Star className="w-4 h-4 text-amber-500" />
          </div>
          <div className="text-2xl font-bold text-[#3B281A] mt-2">
            {csatStats.avg_rating ? `${csatStats.avg_rating} ★` : t('Chưa có', 'N/A')}
          </div>
          <div className="text-[11px] text-[#9A2B26] mt-1 font-medium">
            {t('BH đang mở:', 'Open Tickets:')} {ticketStats.open_count} • QC: {qcStats.units} {t('cái', 'pcs')} ({qcStats.skus} SKU)
          </div>
        </button>
      </div>

      {/* Sales & Stacked Ending Inventory Trend Chart (Store 3001 + WH 9005) */}
      <div className="bg-white rounded-xl p-5 border border-[#E6DDD1]">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
          <div>
            <h2 className="font-bold text-[#3B281A] text-sm">
              {t('Doanh Số & Giá Trị Tồn Kho 3001 + 9005 (Triệu VND)', 'Sales & Stacked Ending Inventory 3001 + 9005 (M VND)')}
            </h2>
            <p className="text-[11px] text-[#6e5543]">
              {t('Theo dữ liệu ERP InventoryPLU (Tồn Kho 9005 chồng trên Tồn Store 3001 + Đường Doanh số Store 3001)', 'Source: ERP InventoryPLU Snapshots (WH 9005 stacked on Store 3001 + Store 3001 Sales Line)')}
            </p>
          </div>
          <div className="text-xs text-[#6e5543] flex flex-wrap items-center gap-3">
            {wh3001 && (
              <span>
                Store 3001: <strong className="text-[#234E36]">{fmtNum(wh3001.total_qty)} {t('sp', 'pcs')}</strong> • <strong className="text-[#3B281A]">{fmtVnd(wh3001.total_cost)}</strong>
              </span>
            )}
            {wh9005 && (
              <span>
                {t('Kho 9005:', 'WH 9005:')} <strong className="text-[#224B85]">{fmtNum(wh9005.total_qty)} {t('sp', 'pcs')}</strong> • <strong className="text-[#224B85]">{fmtVnd(wh9005.total_cost)}</strong>
              </span>
            )}
          </div>
        </div>
        <div className="h-64">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={trendChart}>
              <CartesianGrid strokeDasharray="3 3" stroke="#EFE7DC" />
              <XAxis dataKey="month" tick={{ fontSize: 10, fill: '#6e5543' }} interval={0} angle={-20} textAnchor="end" height={42} />
              <YAxis tick={{ fontSize: 11, fill: '#6e5543' }} />
              <Tooltip
                content={({ active, payload, label }) => {
                  if (!active || !payload?.length) return null;
                  const p = payload[0].payload;
                  return (
                    <div className="bg-white border border-[#D6BCA5] rounded-lg px-3 py-2 shadow-md text-xs space-y-0.5">
                      <div className="font-bold text-[#3B281A]">{label}</div>
                      <div className="text-[#3B281A]">
                        {t('Doanh số 3001:', '3001 Sales:')} <strong>{fmtNum(p.salesM)}M</strong>
                      </div>
                      <div className="text-[#8a6547]">
                        {t('Tồn Store 3001:', 'Store 3001 Inv:')} <strong>{fmtNum(p.inv3001M)}M</strong>
                      </div>
                      <div className="text-[#224B85]">
                        {t('Tồn Kho 9005:', 'WH 9005 Inv:')} <strong>{fmtNum(p.inv9005M)}M</strong>
                      </div>
                      <div className="border-t border-[#EFE7DC] pt-0.5 font-bold text-[#234E36]">
                        {t('Tổng tồn (3001 + 9005):', 'Total Inv (3001 + 9005):')} {fmtNum(p.invTotalM)}M
                      </div>
                    </div>
                  );
                }}
              />
              <Legend wrapperStyle={{ fontSize: 11 }} />
              <Bar dataKey="inv3001M" stackId="inv" name={t('Tồn Store 3001 (tr đ)', 'Store 3001 Inv (M VND)')} fill="#D6BCA5" />
              <Bar dataKey="inv9005M" stackId="inv" name={t('Tồn Kho 9005 (tr đ)', 'WH 9005 Inv (M VND)')} fill="#224B85" radius={[4, 4, 0, 0]} />
              <Line type="monotone" dataKey="salesM" name={t('Doanh số tháng (tr đ)', 'Monthly Sales (M VND)')} stroke="#3B281A" strokeWidth={2.5} dot={{ r: 3 }} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Side-by-side Supplier Distribution Charts: Kho 9005 & Store 3001 */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Kho 9005 Supplier Breakdown */}
        <div className="bg-white rounded-xl p-5 border border-[#E6DDD1] flex flex-col">
          <div className="flex items-start justify-between gap-2 mb-1">
            <div>
              <h2 className="font-bold text-[#3B281A] text-sm flex items-center gap-1.5">
                <Warehouse className="w-4 h-4 text-[#224B85]" />
                {t('Kho 9005 — Phân Bổ Diện Tích Theo NCC (m²)', 'Warehouse 9005 — Area Allocation by Supplier (m²)')}
              </h2>
              <p className="text-[11px] text-[#6e5543]">
                {t('Nhấn cột hoặc tên NCC để mở bảng tồn chi tiết từng Barcode bên Kho Vận', 'Click any bar or supplier pill to open barcode details in Warehouse')}
              </p>
            </div>
          </div>
          <div className="h-60 mt-2">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={sup9005Chart} layout="vertical" margin={{ left: 4, right: 16 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#EFE7DC" />
                <XAxis type="number" tick={{ fontSize: 11, fill: '#6e5543' }} />
                <YAxis dataKey="name" type="category" width={108} tick={{ fontSize: 10, fill: '#3B281A' }} />
                <Tooltip
                  content={({ active, payload }) => {
                    if (!active || !payload?.length) return null;
                    const p = payload[0].payload;
                    return (
                      <div className="bg-white border border-[#D6BCA5] rounded-lg px-3 py-2 shadow-md text-xs">
                        <div className="font-bold text-[#3B281A]">{p.fullSupplier}</div>
                        <div className="text-[#224B85] font-semibold mt-0.5">
                          {t('Diện tích:', 'Area:')} {p.area} m² ({p.sharePct}%)
                        </div>
                        <div className="text-[#6e5543]">
                          {t('Tồn 9005:', 'WH 9005 Stock:')} <strong>{fmtNum(p.qty)}</strong> {t('sp', 'pcs')} • <strong>{p.skuCount}</strong> SKU
                        </div>
                        <div className="text-[10px] text-[#234E36] mt-1 font-medium">
                          ▸ {t('Nhấn để mở chi tiết trong Kho 9005', 'Click to open details in WH 9005')}
                        </div>
                      </div>
                    );
                  }}
                />
                <Bar
                  dataKey="area"
                  radius={[0, 4, 4, 0]}
                  cursor="pointer"
                  onClick={(entry: any) => {
                    if (entry?.fullSupplier) openWh9005Stock(entry.fullSupplier);
                  }}
                >
                  {sup9005Chart.map((entry: any) => (
                    <Cell key={entry.fullSupplier} fill="#224B85" />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div className="mt-3 pt-2.5 border-t border-[#EFE7DC] flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
            {wh9005Suppliers.map((s: any) => (
              <button
                key={s.supplier}
                onClick={() => openWh9005Stock(s.supplier)}
                className="px-2 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer border bg-[#FAF7F2] text-[#3B281A] border-[#E6DDD1] hover:border-[#224B85] hover:bg-[#F3ECE2]"
                title={`${s.supplier}: ${s.area_m2} m² • ${fmtNum(s.qty)} ${t('sp', 'pcs')} • ${s.sku_count} SKU`}
              >
                {s.supplier} <span className="text-[#6e5543]">({s.area_m2}m² · {s.sku_count})</span>
              </button>
            ))}
          </div>
        </div>

        {/* Store 3001 Supplier Breakdown */}
        <div className="bg-white rounded-xl p-5 border border-[#E6DDD1] flex flex-col">
          <div className="flex items-start justify-between gap-2 mb-1">
            <div>
              <h2 className="font-bold text-[#3B281A] text-sm flex items-center gap-1.5">
                <Store className="w-4 h-4 text-[#234E36]" />
                {t(`Store 3001 — Phân Bổ Tồn Kho Theo NCC (${sup3001Metric === 'cost_m' ? 'Triệu VND' : 'SL tồn'})`, `Store 3001 — Inventory by Supplier (${sup3001Metric === 'cost_m' ? 'M VND' : 'Qty'})`)}
              </h2>
              <p className="text-[11px] text-[#6e5543]">
                {t('Nhấn cột hoặc tên NCC để mở bảng tồn chi tiết từng Barcode bên Kho Vận', 'Click any bar or supplier pill to open barcode details in Warehouse')}
              </p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <div className="inline-flex rounded-md border border-[#E6DDD1] bg-[#FAF7F2] p-0.5 text-[10px]">
                <button
                  onClick={() => setSup3001Metric('cost_m')}
                  className={`px-2 py-0.5 rounded font-semibold cursor-pointer ${sup3001Metric === 'cost_m' ? 'bg-[#234E36] text-white' : 'text-[#6e5543]'}`}
                >
                  {t('Vốn (Tr đ)', 'Cost (M VND)')}
                </button>
                <button
                  onClick={() => setSup3001Metric('qty')}
                  className={`px-2 py-0.5 rounded font-semibold cursor-pointer ${sup3001Metric === 'qty' ? 'bg-[#234E36] text-white' : 'text-[#6e5543]'}`}
                >
                  {t('SL tồn', 'Qty (Stock)')}
                </button>
              </div>
            </div>
          </div>
          <div className="h-60 mt-2">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={sup3001Chart} layout="vertical" margin={{ left: 4, right: 16 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#EFE7DC" />
                <XAxis type="number" tick={{ fontSize: 11, fill: '#6e5543' }} />
                <YAxis dataKey="name" type="category" width={108} tick={{ fontSize: 10, fill: '#3B281A' }} />
                <Tooltip
                  content={({ active, payload }) => {
                    if (!active || !payload?.length) return null;
                    const p = payload[0].payload;
                    return (
                      <div className="bg-white border border-[#D6BCA5] rounded-lg px-3 py-2 shadow-md text-xs">
                        <div className="font-bold text-[#3B281A]">{p.fullSupplier}</div>
                        <div className="text-[#234E36] font-semibold mt-0.5">
                          {t('Vốn tồn:', 'Stock Cost:')} {fmtVnd(p.cost)} ({p.sharePct}%)
                        </div>
                        <div className="text-[#6e5543]">
                          {t('Tồn 3001:', '3001 Stock:')} <strong>{fmtNum(p.qty)}</strong> {t('sp', 'pcs')} • <strong>{p.skuCount}</strong> SKU
                        </div>
                        <div className="text-[10px] text-[#224B85] mt-1 font-medium">
                          ▸ {t('Nhấn để mở chi tiết trong Store 3001', 'Click to open details in Store 3001')}
                        </div>
                      </div>
                    );
                  }}
                />
                <Bar
                  dataKey="val"
                  radius={[0, 4, 4, 0]}
                  cursor="pointer"
                  onClick={(entry: any) => {
                    if (entry?.fullSupplier) openStore3001Stock(entry.fullSupplier);
                  }}
                >
                  {sup3001Chart.map((entry: any) => (
                    <Cell key={entry.fullSupplier} fill="#234E36" />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div className="mt-3 pt-2.5 border-t border-[#EFE7DC] flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
            {wh3001Suppliers.map((s: any) => (
              <button
                key={s.supplier}
                onClick={() => openStore3001Stock(s.supplier)}
                className="px-2 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer border bg-[#FAF7F2] text-[#3B281A] border-[#E6DDD1] hover:border-[#234E36] hover:bg-[#F3ECE2]"
                title={`${s.supplier}: ${fmtVnd(s.cost)} • ${fmtNum(s.qty)} ${t('sp', 'pcs')} • ${s.sku_count} SKU`}
              >
                {s.supplier}{' '}
                <span className="text-[#6e5543]">
                  ({sup3001Metric === 'cost_m' ? `${s.cost_m}${t('tr', 'M')}` : `${fmtNum(s.qty)}${t('sp', 'pcs')}`} · {s.sku_count})
                </span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Quick Navigation Strip to Dedicated Warehouse 9005 & Store 3001 Stock Tables (avoids UI duplication) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white rounded-xl p-4 border border-[#E6DDD1] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-lg bg-[#F8F4EC] text-[#224B85]">
              <BarChart3 className="w-5 h-5" />
            </div>
            <div>
              <div className="font-bold text-sm text-[#3B281A]">
                {t('Tra Cứu & Biểu Đồ Tồn Kho 9005', 'Warehouse 9005 — Inventory Lookup & Charts')} ({wh9005.sku_count} SKU • {wh9005Suppliers.length} {t('NCC', 'Suppliers')})
              </div>
              <div className="text-[11px] text-[#6e5543]">
                {t('Xem tồn kho từng Barcode, diện tích m² & tạo phiếu NK/XK bên Kho vận.', 'View per-barcode stock, m² footprint & slips in Warehouse.')}
              </div>
            </div>
          </div>
          <button
            onClick={() => openWh9005Stock('ALL')}
            className="px-3.5 py-2 rounded-lg bg-[#224B85] text-white text-xs font-semibold hover:bg-[#1a3a68] cursor-pointer shrink-0"
          >
            {t('Mở chi tiết 9005 →', 'Open 9005 Details →')}
          </button>
        </div>

        {wh3001 && (
          <div className="bg-white rounded-xl p-4 border border-[#E6DDD1] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-lg bg-[#F8F4EC] text-[#234E36]">
                <Store className="w-5 h-5" />
              </div>
              <div>
                <div className="font-bold text-sm text-[#3B281A]">
                  {t('Tra Cứu & Biểu Đồ Tồn Store 3001', 'Store 3001 — Inventory Lookup & Charts')} ({wh3001.sku_count} SKU • {wh3001Suppliers.length} {t('NCC', 'Suppliers')})
                </div>
                <div className="text-[11px] text-[#6e5543]">
                  {t('Xem tồn kho từng Barcode, sức bán 3T & cảnh báo tại Store Lê Thánh Tôn.', 'View per-barcode stock, 3M velocity & alerts at Store 3001.')}
                </div>
              </div>
            </div>
            <button
              onClick={() => openStore3001Stock('ALL')}
              className="px-3.5 py-2 rounded-lg bg-[#234E36] text-white text-xs font-semibold hover:bg-[#1a3c29] cursor-pointer shrink-0"
            >
              {t('Mở chi tiết 3001 →', 'Open 3001 Details →')}
            </button>
          </div>
        )}
      </div>

      {/* Compact Executive Alert Cards (full interactive remediation lives in Warehouse -> Store 3001 -> Alerts) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="bg-white rounded-xl p-5 border border-[#E6DDD1] flex flex-col justify-between gap-3">
          <div>
            <div className="flex items-center justify-between mb-2">
              <div className="flex items-center gap-2">
                <ShieldAlert className="w-5 h-5 text-[#9A2B26]" />
                <h2 className="font-bold text-[#3B281A] text-sm">{t('Cảnh Báo Tồn Kho Âm Store 3001', 'Negative Stock Alerts (Store 3001)')} ({negativeStock.length} SKU)</h2>
              </div>
              <span className="text-[11px] px-2 py-0.5 rounded-full bg-red-50 text-[#9A2B26] font-semibold">{t('Cần điều chỉnh ERP', 'Needs ERP Adj')}</span>
            </div>
            {negativeStock.length === 0 ? (
              <div className="text-xs text-[#234E36] flex items-center gap-1.5 py-2"><CheckCircle2 className="w-4 h-4" /> {t('Không có mã tồn âm!', 'No negative stock SKUs!')}</div>
            ) : (
              <div className="divide-y divide-[#EFE7DC] text-xs">
                {negativeStock.slice(0, 3).map((it: any) => (
                  <div key={it.barcode} className="py-2 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-semibold text-[#3B281A] truncate">{pName(it.barcode, it.product_name)}</div>
                      <div className="font-mono text-[10px] text-[#6e5543]">{it.barcode}</div>
                    </div>
                    <span className="px-2 py-0.5 rounded bg-red-50 text-[#9A2B26] font-bold shrink-0">{it.close_qty}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
          {negativeStock.length > 0 && canOpenWarehouse && (
            <button
              type="button"
              onClick={() => onNavigate('warehouse', { subTab: 'store3001', store3001Sub: 'alerts' })}
              className="self-start text-xs font-semibold text-[#9A2B26] hover:underline cursor-pointer"
            >
              {t(`Xem tất cả ${negativeStock.length} SKU & xử lý bên Store 3001 →`, `Open all ${negativeStock.length} SKUs in Store 3001 →`)}
            </button>
          )}
        </div>

        <div className="bg-white rounded-xl p-5 border border-[#E6DDD1] flex flex-col justify-between gap-3">
          <div>
            <div className="flex items-center justify-between mb-2">
              <div className="flex items-center gap-2">
                <ArrowRightLeft className="w-5 h-5 text-[#224B85]" />
                <h2 className="font-bold text-[#3B281A] text-sm">{t('Đề Xuất Châm Hàng 9005 → 3001', 'Store Replenishment 9005 → 3001')} ({replenishAlerts.length} SKU)</h2>
              </div>
              {canOpenMerchandise && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onNavigate('merchandise', { subTab: 'planning' })}
                    className="text-[11px] px-2.5 py-0.5 rounded-full bg-amber-50 border border-amber-300 text-amber-900 font-semibold hover:bg-amber-100 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <PackagePlus className="w-3 h-3" /> {t('Đặt hàng NCC →', 'Order PO →')}
                  </button>
                </div>
              )}
            </div>
            {replenishAlerts.length === 0 ? (
              <div className="text-xs text-[#234E36] py-2">{t('Tồn kho các mã bán chạy tại Store 3001 đang ổn định.', 'Best-seller stock levels at Store 3001 are healthy.')}</div>
            ) : (
              <div className="divide-y divide-[#EFE7DC] text-xs">
                {replenishAlerts.slice(0, 3).map((it: any) => (
                  <div key={it.barcode} className="py-2 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-semibold text-[#3B281A] truncate">{pName(it.barcode, it.product_name)}</div>
                      <div className="text-[10px] text-[#6e5543]">
                        3001: <strong className="text-[#9A2B26]">{it.stock_3001}</strong> • 9005: <strong className="text-[#234E36]">{it.stock_9005}</strong> • 3T: {it.sold_3m}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
          {replenishAlerts.length > 0 && canOpenWarehouse && (
            <button
              type="button"
              onClick={() => onNavigate('warehouse', { subTab: 'store3001', store3001Sub: 'alerts' })}
              className="self-start text-xs font-semibold text-[#224B85] hover:underline cursor-pointer"
            >
              {t(`Mở tạo phiếu XK 9005 → 3001 (${replenishAlerts.length} SKU) →`, `Open transfer XK wizard (${replenishAlerts.length} SKUs) →`)}
            </button>
          )}
        </div>
      </div>

      {/* Cross-Module Card: Standalone Merchandise & Purchasing (Product Team) */}
      <div className="bg-white rounded-xl p-4 sm:p-5 border border-[#E6DDD1] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="p-2.5 rounded-xl bg-amber-50 text-amber-800 border border-amber-200 shrink-0">
            <PackagePlus className="w-5 h-5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-bold text-[#3B281A] text-sm">
                {t('Phân hệ Đặt Hàng & Thu Mua — Product Team (Merchandise)', 'Merchandise & Purchasing Module — Product Team')}
              </h2>
              <span className="px-2 py-0.5 rounded-full bg-[#EFE7DC] text-[#3B281A] text-[10px] font-bold">SOD: Merchandise Senior</span>
            </div>
            <p className="text-[11px] text-[#6e5543] mt-0.5">
              {t(
                'Đặt hàng nhà cung cấp (PO), kế hoạch tồn an toàn 3001 + 9005 theo mùa vụ (Black Friday / Tết), công nợ & tạo phiếu nhập kho 9005 đã tách thành phân hệ độc lập.',
                'Safety stock planning (3001 + 9005, BF/Tet seasonality), supplier POs, payment tracking & 9005 inbound slips now live in a dedicated Product Team module.'
              )}
            </p>
          </div>
        </div>
        {canOpenMerchandise && (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate('merchandise', { subTab: 'planning' })}
              className="px-3.5 py-2 rounded-lg bg-[#3B281A] text-white text-xs font-semibold hover:bg-[#563C28] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <PackagePlus className="w-3.5 h-3.5" /> {t('Mở Kế hoạch Tồn an toàn →', 'Open Safety Stock Plan →')}
            </button>
            <button
              type="button"
              onClick={() => onNavigate('merchandise', { subTab: 'orders' })}
              className="px-3.5 py-2 rounded-lg bg-[#FAF7F2] border border-[#D6BCA5] text-[#3B281A] text-xs font-semibold hover:bg-[#EFE7DC] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <ShoppingBag className="w-3.5 h-3.5" /> {t('Quản lý Đơn Đặt Hàng (PO) →', 'Manage Purchase Orders →')}
            </button>
          </div>
        )}
      </div>

      {/* Moved to Sales & Insight: Compact Executive Gateway for Best-Sellers, Slow-Moving & Margin Analytics */}
      {canOpenSales && (
        <div className="bg-white rounded-xl p-5 border border-[#E6DDD1] flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-2.5">
            <Flame className="w-5 h-5 text-[#234E36] shrink-0 mt-0.5" />
            <div>
              <h2 className="font-bold text-[#3B281A] text-sm">
                {t('Phân Tích Bán Chạy, Hàng Chậm & Lợi Nhuận (Đã tách sang Sales & Insight)', 'Best-Sellers, Slow-Moving & Margin Intelligence (Moved to Sales & Insight)')}
              </h2>
              <p className="text-xs text-[#6e5543] mt-0.5">
                {t(
                  `90 ngày gần nhất: ${fmtNum(bestSummary.count)} SKU bán chạy (${fmtNum(bestSummary.total_qty)} sp • ${fmtVnd(bestSummary.total_sales_amt)}) • ${fmtNum(slowSummary.count)} SKU chậm luân chuyển (${fmtVnd(slowSummary.total_cost)} vốn đọng). So sánh chuyên sâu theo Tuần / Tháng / Quý / Năm tại phân hệ Sales & Insight.`,
                  `Last 90 days: ${fmtNum(bestSummary.count)} Best-Sellers (${fmtNum(bestSummary.total_qty)} pcs • ${fmtVnd(bestSummary.total_sales_amt)}) • ${fmtNum(slowSummary.count)} Slow-Moving (${fmtVnd(slowSummary.total_cost)} tied capital). Explore Weekly / Monthly / Quarterly / Yearly price & margin comparisons inside Sales & Insight.`
                )}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate('sales', { subTab: 'performance', salesPerfView: 'bestsellers' })}
              className="px-3.5 py-2 rounded-lg bg-[#234E36] text-white text-xs font-semibold hover:bg-[#1a3c29] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Flame className="w-3.5 h-3.5" /> {t('Phân tích Bán chạy & Lợi nhuận →', 'Best-Sellers & Margin Analytics →')}
            </button>
            <button
              type="button"
              onClick={() => onNavigate('sales', { subTab: 'performance', salesPerfView: 'slowmoving' })}
              className="px-3.5 py-2 rounded-lg bg-amber-600 text-white text-xs font-semibold hover:bg-amber-700 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <AlertTriangle className="w-3.5 h-3.5" /> {t('Hàng chậm & Clearance →', 'Slow-Moving & Clearance →')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
