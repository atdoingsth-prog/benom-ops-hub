import React, { lazy, Suspense, useEffect, useState } from 'react';
import {
  ArrowUpRight, BarChart3, BookOpen, Calculator, Clock, CreditCard,
  LayoutDashboard, Lock, Package, Receipt, RefreshCw, ShieldCheck, ShoppingBag,
  Star, Truck, UploadCloud, Users, Warehouse,
} from 'lucide-react';
import { apiGet, AuthUser, canDo, fmtNum, fmtVnd, NavIntent } from '../api';
import { useI18n } from '../i18n';
import type { DashboardCsvType } from '../components/DashboardCsvUploadModal';

const DashboardCsvUploadModal = lazy(() => import('../components/DashboardCsvUploadModal'));

interface Props {
  user: AuthUser;
  onToast: (msg: string, tone?: 'ok' | 'err') => void;
  onNavigate?: (tab: string, intent?: NavIntent) => void;
}

function fmtShortVnd(v: number): string {
  const abs = Math.abs(v);
  if (abs >= 1_000_000_000) return `${(v / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${Math.round(v / 1_000)}k`;
  return String(Math.round(v));
}

export default function DashboardView({ user, onToast, onNavigate }: Props) {
  const { t } = useI18n();
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [csvModalType, setCsvModalType] = useState<DashboardCsvType | null>(null);

  const canUploadTx = canDo(user, 'sales', 'export');
  const canUploadTxDetail = canDo(user, 'delivery3pl', 'export');
  const canUploadErp = canDo(user, 'warehouse', 'approve');

  const load = async (force = false) => {
    setLoading(true);
    try {
      const res = await apiGet('/api/dashboard/hub-summary', { force, cacheMs: 30000 });
      setData(res);
    } catch (err: any) {
      onToast(err.message, 'err');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const jump = (tab: string, intent?: NavIntent) => {
    onNavigate?.(tab, intent);
  };

  if (loading && !data) {
    return (
      <div className="p-12 text-center text-sm text-[#7A6656]">
        {t('Đang tổng hợp bảng điều hành 6 phân hệ...', 'Loading 6-pillar executive dashboard...')}
      </div>
    );
  }

  const s = data?.sales || {};
  const o = data?.operations || {};
  const w = data?.warehouse || {};
  const l = data?.logistics || {};
  const a = data?.allowance || {};
  const p = data?.products || {};

  const recentMonths = s.recent_months || [];
  const maxMonthRev = Math.max(1, ...recentMonths.map((m: any) => Number(m.net_sales_incl || 0)));
  const agingOver6mPct = w.aging_total_val > 0 ? Number(((w.aging_over_6m_val / w.aging_total_val) * 100).toFixed(1)) : 0;
  const whUtilPct = w.capacity_m2 > 0 ? Math.min(100, Math.round((w.footprint_m2 / w.capacity_m2) * 100)) : 0;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-[#3B281A] flex items-center gap-2">
            <LayoutDashboard className="w-6 h-6 text-[#234E36]" />
            {t('Tổng quan Điều hành — benom hub 2.0', 'Executive Overview — benom hub 2.0')}
          </h1>
          <p className="text-xs text-[#6e5543] mt-0.5">
            {t(
              'Toàn cảnh 6 trụ cột: Sales · Operations · Warehouse · Logistics · Allowance · Products — bấm vào từng nút để đi thẳng vào phân hệ chi tiết.',
              'Live 6-pillar overview: Sales · Operations · Warehouse · Logistics · Allowance · Products — click any link to jump directly into its module.'
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canUploadTx && (
            <button
              type="button"
              onClick={() => setCsvModalType('transaction')}
              className="px-3 py-1.5 rounded-lg bg-[#224B85] text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-[#1a3a68] cursor-pointer shadow-xs"
              title={t('Nạp file transaction_*.csv (POS Header: Khách hàng, Thanh toán, Doanh thu)', 'Import transaction_*.csv (POS Header: Customers, Payments, Revenue)')}
            >
              <UploadCloud className="w-3.5 h-3.5" />
              {t('Nạp Journal Transaction', 'Upload Journal Transaction')}
            </button>
          )}
          {canUploadTxDetail && (
            <button
              type="button"
              onClick={() => setCsvModalType('transaction_detail')}
              className="px-3 py-1.5 rounded-lg bg-[#194E5C] text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-[#133b46] cursor-pointer shadow-xs"
              title={t('Nạp file transaction_detail_*.csv (3PL & Chi tiết SKU)', 'Import transaction_detail_*.csv (3PL & SKU details)')}
            >
              <UploadCloud className="w-3.5 h-3.5" />
              {t('Nạp Journal Transaction_Detail', 'Upload Journal Transaction_Detail')}
            </button>
          )}
          {canUploadErp && (
            <button
              type="button"
              onClick={() => setCsvModalType('erp')}
              className="px-3 py-1.5 rounded-lg bg-[#3B281A] text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-[#563C28] cursor-pointer shadow-xs"
              title={t('Nạp file InventoryPLU_*.csv cho Kho 9005 / Store 3001', 'Import InventoryPLU_*.csv for WH 9005 / Store 3001')}
            >
              <UploadCloud className="w-3.5 h-3.5" />
              {t('Nạp Inventory 9005/3001', 'Upload Inventory 9005/3001')}
            </button>
          )}
          <button
            type="button"
            onClick={() => load(true)}
            disabled={loading}
            className="px-3 py-1.5 rounded-lg bg-white border border-[#DCCBB6] text-xs font-semibold text-[#3B281A] inline-flex items-center gap-1.5 hover:bg-[#FBF7F0] cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            {t('Làm mới', 'Refresh')}
          </button>
        </div>
      </div>

      {/* 6 Executive Pillars Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-5">
        {/* 1. SALES PILLAR */}
        <section className="bg-[#FFFDF9] border border-[#E6DAC8] rounded-2xl p-5 shadow-sm flex flex-col justify-between gap-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#2C64B3] to-[#1A3B6E] text-white flex items-center justify-center shadow-sm">
                  <Users className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-sm font-extrabold text-[#3B281A]">Sales</h2>
                  <div className="text-[11px] text-[#7A6656]">
                    {t('Kỳ POS mới nhất:', 'Latest POS month:')} <b>{s.latest_month || '—'}</b>
                  </div>
                </div>
              </div>
              <span className="px-2 py-0.5 rounded-full bg-blue-50 text-[#224B85] border border-blue-200 text-[10px] font-bold">
                {s.total_months || 0} {t('tháng', 'mo')}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div className="bg-[#FBF7F0] rounded-xl p-3 border border-[#EFE6D8]">
                <div className="text-[10px] font-semibold text-[#7A6656]">{t('Doanh thu kỳ mới', 'Latest Revenue')}</div>
                <div className="text-lg font-extrabold text-[#234E36] mt-0.5">{fmtShortVnd(s.net_sales_incl || 0)}</div>
                <div className="text-[10px] text-[#7A6656]">{fmtNum(s.slips || 0)} {t('bill bán', 'slips')}</div>
              </div>
              <div className="bg-[#FBF7F0] rounded-xl p-3 border border-[#EFE6D8]">
                <div className="text-[10px] font-semibold text-[#7A6656]">AOV • UPT</div>
                <div className="text-lg font-extrabold text-[#224B85] mt-0.5">{fmtShortVnd(s.aov || 0)}</div>
                <div className="text-[10px] text-[#7A6656]">UPT {s.upt || 0} • <CreditCard className="w-2.5 h-2.5 inline" /> {s.cashless_pct || 0}%</div>
              </div>
            </div>

            {/* Compact 6-month revenue trend strip */}
            {recentMonths.length > 0 && (
              <div className="pt-1">
                <div className="flex items-center justify-between text-[10px] text-[#7A6656] mb-1">
                  <span>{t('Xu hướng 6 tháng gần nhất', 'Last 6 Months Revenue')}</span>
                  <span className="font-mono font-semibold text-[#3B281A]">
                    {t('Lũy kế:', 'Total:')} {fmtShortVnd(s.total_rev_all || 0)}
                  </span>
                </div>
                <div className="grid grid-cols-6 gap-1.5 items-end h-[46px]">
                  {recentMonths.map((m: any) => {
                    const h = Math.max(14, Math.round((Number(m.net_sales_incl || 0) / maxMonthRev) * 100));
                    return (
                      <div key={m.sales_month} className="flex flex-col items-center gap-0.5 h-full justify-end" title={`${m.sales_month}: ${fmtVnd(m.net_sales_incl)} (${m.slips} slips)`}>
                        <div className="w-full rounded-t bg-[#224B85]/80 hover:bg-[#224B85]" style={{ height: `${h}%` }} />
                        <span className="text-[9px] font-mono text-[#7A6656]">{String(m.sales_month).slice(5)}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <div className="flex flex-wrap gap-1.5 pt-3 border-t border-[#EFE6D8]">
            {canDo(user, 'sales', 'view') && (
              <>
                <button type="button" onClick={() => jump('sales', { subTab: 'overview' })} className="px-2.5 py-1.5 rounded-lg bg-[#224B85] text-white text-[11px] font-semibold inline-flex items-center gap-1 hover:bg-[#1a3a68] cursor-pointer">
                  {t('KH & Thanh toán', 'Customers & Pay')} <ArrowUpRight className="w-3 h-3" />
                </button>
                <button type="button" onClick={() => jump('sales', { subTab: 'performance' })} className="px-2.5 py-1.5 rounded-lg bg-[#F4ECE0] text-[#3B281A] text-[11px] font-semibold inline-flex items-center gap-1 hover:bg-[#E8DBC8] cursor-pointer">
                  {t('Giá & Lợi nhuận', 'Price & Margin')} <ArrowUpRight className="w-3 h-3" />
                </button>
                <button type="button" onClick={() => jump('sales', { subTab: 'insight' })} className="px-2.5 py-1.5 rounded-lg bg-[#F4ECE0] text-[#3B281A] text-[11px] font-semibold inline-flex items-center gap-1 hover:bg-[#E8DBC8] cursor-pointer">
                  5W+1H ({s.ci_filled || 0}/{s.ci_total || 0}) <ArrowUpRight className="w-3 h-3" />
                </button>
              </>
            )}
          </div>
        </section>

        {/* 2. OPERATIONS PILLAR */}
        <section className="bg-[#FFFDF9] border border-[#E6DAC8] rounded-2xl p-5 shadow-sm flex flex-col justify-between gap-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#C97B35] to-[#8F4F1B] text-white flex items-center justify-center shadow-sm">
                  <Truck className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-sm font-extrabold text-[#3B281A]">Operations</h2>
                  <div className="text-[11px] text-[#7A6656]">{t('Điều phối, Báo giá & Hậu mãi', 'Dispatch, Quotes & After-Sales')}</div>
                </div>
              </div>
              <div className="flex items-center gap-1.5 flex-wrap justify-end">
                {o.month_orders > 0 && (
                  <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-[#234E36] border border-emerald-200 text-[10px] font-bold">
                    {o.current_month?.slice(5)}: {o.month_completion_pct || 0}% ({o.month_done}/{o.month_orders})
                  </span>
                )}
                {o.avg_csat > 0 && (
                  <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-900 border border-amber-200 text-[10px] font-bold inline-flex items-center gap-1">
                    <Star className="w-3 h-3 fill-amber-500 text-amber-500" /> {o.avg_csat}/5
                  </span>
                )}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => canDo(user, 'orders', 'view') && jump('orders', { subTab: 'orders' })}
                className="text-left bg-[#FBF7F0] hover:bg-[#F3EADF] rounded-xl p-3 border border-[#EFE6D8] transition cursor-pointer"
              >
                <div className="text-[10px] font-semibold text-[#7A6656]">{t('Tổng đơn giao/lắp', 'Total Dispatch Orders')}</div>
                <div className="text-lg font-extrabold text-[#3B281A] mt-0.5">{fmtNum(o.total_orders || 0)}</div>
                <div className="text-[10px] text-[#7A6656]">
                  {t('Đang xử lý:', 'Open:')} <b className="text-amber-800">{fmtNum(o.open_orders || 0)}</b> • {t('Xong:', 'Done:')} <b className="text-[#234E36]">{fmtNum(o.done_orders || 0)}</b>
                </div>
              </button>
              <button
                type="button"
                onClick={() => canDo(user, 'warranty', 'view') ? jump('warranty', { subTab: 'warranty' }) : jump('orders', { subTab: 'handovers' })}
                className="text-left bg-[#FBF7F0] hover:bg-[#F3EADF] rounded-xl p-3 border border-[#EFE6D8] transition cursor-pointer"
              >
                <div className="text-[10px] font-semibold text-[#7A6656]">{t('Biên bản & Bảo hành', 'Handovers & QC')}</div>
                <div className="text-lg font-extrabold text-[#234E36] mt-0.5">{fmtNum(o.handovers_total || 0)} <span className="text-xs font-semibold text-[#7A6656]">BM</span></div>
                <div className="text-[10px] text-[#7A6656]">
                  BM-02: <b className="text-rose-700">{o.warranty_open || 0}</b>
                  {o.warranty_overdue > 0 && <span className="text-rose-700 font-bold"> ({o.warranty_overdue} {t('quá SLA', 'overdue')})</span>}
                  {' '}• QC: <b>{o.qc_defective_units || 0}</b>
                </div>
              </button>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5 pt-3 border-t border-[#EFE6D8]">
            {canDo(user, 'orders', 'view') && (
              <>
                <button type="button" onClick={() => jump('orders', { subTab: 'orders' })} className="px-2.5 py-1.5 rounded-lg bg-[#8F4F1B] text-white text-[11px] font-semibold inline-flex items-center gap-1 hover:bg-[#703d14] cursor-pointer">
                  {t('Điều phối', 'Dispatch')} <ArrowUpRight className="w-3 h-3" />
                </button>
                <button type="button" onClick={() => jump('orders', { subTab: 'handovers' })} className="px-2.5 py-1.5 rounded-lg bg-[#F4ECE0] text-[#3B281A] text-[11px] font-semibold inline-flex items-center gap-1 hover:bg-[#E8DBC8] cursor-pointer">
                  {t('Biên bản BM-01/05', 'Handovers')} <ArrowUpRight className="w-3 h-3" />
                </button>
                <button type="button" onClick={() => jump('quote')} className="px-2.5 py-1.5 rounded-lg bg-[#F4ECE0] text-[#3B281A] text-[11px] font-semibold inline-flex items-center gap-1 hover:bg-[#E8DBC8] cursor-pointer">
                  {t('Báo giá Ship & Lắp', 'Shipping Quote')} <ArrowUpRight className="w-3 h-3" />
                </button>
              </>
            )}
            {canDo(user, 'warranty', 'view') && (
              <button type="button" onClick={() => jump('warranty', { subTab: 'warranty' })} className="px-2.5 py-1.5 rounded-lg bg-[#F4ECE0] text-[#3B281A] text-[11px] font-semibold inline-flex items-center gap-1 hover:bg-[#E8DBC8] cursor-pointer">
                <ShieldCheck className="w-3 h-3 text-rose-700" /> {t('Bảo hành & QC', 'Warranty & QC')} <ArrowUpRight className="w-3 h-3" />
              </button>
            )}
          </div>
        </section>

        {/* 3. WAREHOUSE PILLAR */}
        <section className="bg-[#FFFDF9] border border-[#E6DAC8] rounded-2xl p-5 shadow-sm flex flex-col justify-between gap-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#5B4636] to-[#3B281A] text-white flex items-center justify-center shadow-sm">
                  <Warehouse className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-sm font-extrabold text-[#3B281A]">Warehouse</h2>
                  <div className="text-[11px] text-[#7A6656]">DC 9005 ({w.month_9005 || '—'}) • Store 3001 ({w.month_3001 || '—'})</div>
                </div>
              </div>
              <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${whUtilPct > 90 ? 'bg-rose-50 text-rose-800 border-rose-200' : 'bg-emerald-50 text-[#234E36] border-emerald-200'}`}>
                9005: {w.footprint_m2 ? `${w.footprint_m2.toFixed(0)}/${w.capacity_m2}m²` : '—'}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => canDo(user, 'warehouse', 'view') && jump('warehouse', { subTab: 'wh9005' })}
                className="text-left bg-[#FBF7F0] hover:bg-[#F3EADF] rounded-xl p-3 border border-[#EFE6D8] transition cursor-pointer"
              >
                <div className="text-[10px] font-semibold text-[#7A6656]">{t('Tồn Kho 9005 (DC)', 'WH 9005 Stock')}</div>
                <div className="text-lg font-extrabold text-[#3B281A] mt-0.5">{fmtShortVnd(w.cost_9005 || 0)}</div>
                <div className="text-[10px] text-[#7A6656]">{fmtNum(w.qty_9005 || 0)} pcs • {fmtNum(w.skus_9005 || 0)} SKU</div>
              </button>
              <button
                type="button"
                onClick={() => canDo(user, 'warehouse', 'view') && jump('warehouse', { subTab: 'store3001' })}
                className="text-left bg-[#FBF7F0] hover:bg-[#F3EADF] rounded-xl p-3 border border-[#EFE6D8] transition cursor-pointer"
              >
                <div className="text-[10px] font-semibold text-[#7A6656]">{t('Tồn Store 3001', 'Store 3001 Stock')}</div>
                <div className="text-lg font-extrabold text-[#224B85] mt-0.5">{fmtShortVnd(w.cost_3001 || 0)}</div>
                <div className="text-[10px] text-[#7A6656]">{fmtNum(w.qty_3001 || 0)} pcs • {fmtNum(w.skus_3001 || 0)} SKU</div>
              </button>
            </div>

            <div className="space-y-1.5">
              <button
                type="button"
                onClick={() => canDo(user, 'warehouse', 'view') && jump('warehouse', { subTab: 'aging' })}
                className="w-full flex items-center justify-between text-[11px] bg-amber-50/70 hover:bg-amber-100/70 border border-amber-200 rounded-xl px-3 py-2 text-amber-950 transition cursor-pointer"
              >
                <span className="inline-flex items-center gap-1 font-semibold">
                  <Clock className="w-3.5 h-3.5 text-amber-700" />
                  {t('Tồn Aging > 6 tháng:', 'Aging > 6M Stock:')}
                </span>
                <span className="font-mono font-bold">{fmtShortVnd(w.aging_over_6m_val || 0)} ({agingOver6mPct}%) →</span>
              </button>
              {(w.negative_skus_3001 > 0 || w.replenish_needed_count > 0) && (
                <button
                  type="button"
                  onClick={() => canDo(user, 'warehouse', 'view') && jump('warehouse', { subTab: 'store3001', store3001Sub: 'alerts' })}
                  className="w-full flex items-center justify-between text-[11px] bg-rose-50/80 hover:bg-rose-100/80 border border-rose-200 rounded-xl px-3 py-1.5 text-rose-900 transition cursor-pointer"
                >
                  <span className="font-semibold">
                    {w.negative_skus_3001 > 0 && <>{t(`Tồn âm 3001: ${w.negative_skus_3001} SKU`, `Negative 3001: ${w.negative_skus_3001}`)}</>}
                    {w.negative_skus_3001 > 0 && w.replenish_needed_count > 0 && ' • '}
                    {w.replenish_needed_count > 0 && <>{t(`Cần bổ sung kệ: ${w.replenish_needed_count}`, `Replenish: ${w.replenish_needed_count}`)}</>}
                  </span>
                  <ArrowUpRight className="w-3.5 h-3.5 shrink-0" />
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5 pt-3 border-t border-[#EFE6D8]">
            {canDo(user, 'warehouse', 'view') && (
              <>
                <button type="button" onClick={() => jump('warehouse', { subTab: 'wh9005' })} className="px-2.5 py-1.5 rounded-lg bg-[#3B281A] text-white text-[11px] font-semibold inline-flex items-center gap-1 hover:bg-[#563C28] cursor-pointer">
                  {t('Kho 9005', 'WH 9005')} <ArrowUpRight className="w-3 h-3" />
                </button>
                <button type="button" onClick={() => jump('warehouse', { subTab: 'store3001' })} className="px-2.5 py-1.5 rounded-lg bg-[#F4ECE0] text-[#3B281A] text-[11px] font-semibold inline-flex items-center gap-1 hover:bg-[#E8DBC8] cursor-pointer">
                  Store 3001 <ArrowUpRight className="w-3 h-3" />
                </button>
                <button type="button" onClick={() => jump('warehouse', { subTab: 'aging' })} className="px-2.5 py-1.5 rounded-lg bg-[#F4ECE0] text-[#3B281A] text-[11px] font-semibold inline-flex items-center gap-1 hover:bg-[#E8DBC8] cursor-pointer">
                  Aging Stock <ArrowUpRight className="w-3 h-3" />
                </button>
                {canDo(user, 'warehouse', 'approve') && (
                  <button type="button" onClick={() => jump('warehouse', { subTab: 'erp' })} className="px-2.5 py-1.5 rounded-lg bg-[#224B85] text-white text-[11px] font-semibold inline-flex items-center gap-1 hover:bg-[#1a3a68] cursor-pointer">
                    + ERP CSV
                  </button>
                )}
              </>
            )}
          </div>
        </section>

        {/* 4. LOGISTICS (3PL) PILLAR */}
        <section className="bg-[#FFFDF9] border border-[#E6DAC8] rounded-2xl p-5 shadow-sm flex flex-col justify-between gap-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#2D7A8C] to-[#194E5C] text-white flex items-center justify-center shadow-sm">
                  <BarChart3 className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-sm font-extrabold text-[#3B281A]">Logistics (3PL)</h2>
                  <div className="text-[11px] text-[#7A6656]">
                    {t('Kỳ đối soát 3PL mới nhất:', 'Latest 3PL period:')} <b>{l.latest_month || '—'}</b>
                  </div>
                </div>
              </div>
              <div className="text-right">
                <span
                  title={t('Tỷ lệ Phí 3PL / Doanh thu đơn CÓ GIAO (chưa VAT)', '3PL Cost / Delivered Orders Net Sales (excl. VAT)')}
                  className="px-2 py-0.5 rounded-full bg-teal-50 text-teal-900 border border-teal-200 text-[10px] font-bold inline-block"
                >
                  {l.fee_ratio_pct || 0}% / {t('DT giao (chưa VAT)', 'Deliv. Sales')}
                </span>
                {l.fee_vs_store_sales_pct > 0 && (
                  <div className="text-[9.5px] text-[#7A6656] mt-0.5 font-mono">
                    {l.fee_vs_store_sales_pct}% / {t('Tổng DT POS', 'Store POS Rev')}
                  </div>
                )}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div className="bg-[#FBF7F0] rounded-xl p-3 border border-[#EFE6D8]">
                <div className="text-[10px] font-semibold text-[#7A6656]">{t('Phí 3PL thực chi (tháng)', '3PL Cost (Month)')}</div>
                <div className="text-lg font-extrabold text-rose-700 mt-0.5">{fmtShortVnd(l.month_fee_3pl || 0)}</div>
                <div className="text-[10px] text-[#7A6656]">{fmtNum(l.month_slips || 0)} {t('đơn giao', 'slips')}</div>
              </div>
              <div className="bg-[#FBF7F0] rounded-xl p-3 border border-[#EFE6D8]">
                <div className="text-[10px] font-semibold text-[#7A6656]">{t('Khách trả Giao & Lắp', 'Customer Paid')}</div>
                <div className="text-lg font-extrabold text-[#234E36] mt-0.5">{fmtShortVnd(l.month_cust_paid || 0)}</div>
                <div className="text-[10px] text-[#7A6656]">
                  {t('Thu hồi cước:', 'Recovery:')} <b className="text-[#224B85]">{l.cust_recovery_pct || 0}%</b> • {fmtNum(l.total_slips_all || 0)} {t('lũy kế', 'total')}
                </div>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5 pt-3 border-t border-[#EFE6D8]">
            {canDo(user, 'delivery3pl', 'view') && (
              <button type="button" onClick={() => jump('delivery3pl')} className="px-2.5 py-1.5 rounded-lg bg-[#194E5C] text-white text-[11px] font-semibold inline-flex items-center gap-1 hover:bg-[#133b46] cursor-pointer">
                {t('Mở Báo cáo 3PL (POS)', 'Open 3PL Report (POS)')} <ArrowUpRight className="w-3 h-3" />
              </button>
            )}
            {canDo(user, 'orders', 'view') && (
              <button type="button" onClick={() => jump('quote')} className="px-2.5 py-1.5 rounded-lg bg-[#F4ECE0] text-[#3B281A] text-[11px] font-semibold inline-flex items-center gap-1 hover:bg-[#E8DBC8] cursor-pointer">
                {t('Báo giá cước 3PL', '3PL Rate Quote')} <ArrowUpRight className="w-3 h-3" />
              </button>
            )}
          </div>
        </section>

        {/* 5. ALLOWANCE PILLAR */}
        <section className="bg-[#FFFDF9] border border-[#E6DAC8] rounded-2xl p-5 shadow-sm flex flex-col justify-between gap-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#8C5B32] to-[#5C381A] text-white flex items-center justify-center shadow-sm">
                  <Calculator className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-sm font-extrabold text-[#3B281A]">Allowance</h2>
                  <div className="text-[11px] text-[#7A6656]">{t('Phụ cấp KTV & Định mức lắp đặt', 'Tech Allowance & Install Rates')}</div>
                </div>
              </div>
              {a.latest_locked_month && (
                <span className="px-2 py-0.5 rounded-full bg-stone-100 text-[#3B281A] border border-[#DCCBB6] text-[10px] font-bold inline-flex items-center gap-1">
                  <Lock className="w-2.5 h-2.5" /> {a.latest_locked_month}
                </span>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div className="bg-[#FBF7F0] rounded-xl p-3 border border-[#EFE6D8]">
                <div className="text-[10px] font-semibold text-[#7A6656]">{t('Đơn lắp đặt đủ chuẩn', 'Eligible Install Jobs')}</div>
                <div className="text-lg font-extrabold text-[#3B281A] mt-0.5">{fmtNum(a.completed_installs || 0)}</div>
                <div className="text-[10px] text-[#7A6656]">{t('Tổng đơn lắp:', 'Total install:')} {fmtNum(a.eligible_orders || 0)}</div>
              </div>
              <div className="bg-[#FBF7F0] rounded-xl p-3 border border-[#EFE6D8]">
                <div className="text-[10px] font-semibold text-[#7A6656]">{t('Nhân sự hoạt động', 'Active Staff')}</div>
                <div className="text-lg font-extrabold text-[#8C5B32] mt-0.5">{fmtNum(a.active_staff || 0)}</div>
                <div className="text-[10px] text-[#7A6656]">
                  {a.latest_locked_month ? `${t('Kỳ chốt:', 'Locked:')} ${a.latest_locked_month}` : t('Chưa khóa kỳ', 'No locked period')}
                </div>
              </div>
            </div>

            {(a.open_month_installs > 0 || a.open_month_unverified_bm01 > 0) && (
              <button
                type="button"
                onClick={() => canDo(user, 'allowance', 'view') && jump('allowance', { subTab: 'calc' })}
                className="w-full flex items-center justify-between text-[11px] bg-amber-50/75 hover:bg-amber-100/75 border border-amber-200 rounded-xl px-3 py-1.5 text-amber-950 transition cursor-pointer"
              >
                <span className="font-semibold">
                  {t(`Kỳ mở chưa chốt (${a.open_month || 'MTD'}): ${a.open_month_installs} đơn lắp`, `Open period (${a.open_month || 'MTD'}): ${a.open_month_installs} jobs`)}
                  {a.open_month_unverified_bm01 > 0 && (
                    <b className="text-rose-700"> • {a.open_month_unverified_bm01} {t('thiếu BM-01', 'pending BM-01')}</b>
                  )}
                </span>
                <ArrowUpRight className="w-3.5 h-3.5 shrink-0" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap gap-1.5 pt-3 border-t border-[#EFE6D8]">
            {canDo(user, 'allowance', 'view') && (
              <>
                <button type="button" onClick={() => jump('allowance', { subTab: 'calc' })} className="px-2.5 py-1.5 rounded-lg bg-[#5C381A] text-white text-[11px] font-semibold inline-flex items-center gap-1 hover:bg-[#462a13] cursor-pointer">
                  {t('Bảng tính Phụ cấp', 'Allowance Payout')} <ArrowUpRight className="w-3 h-3" />
                </button>
                <button type="button" onClick={() => jump('allowance', { subTab: 'rates' })} className="px-2.5 py-1.5 rounded-lg bg-[#F4ECE0] text-[#3B281A] text-[11px] font-semibold inline-flex items-center gap-1 hover:bg-[#E8DBC8] cursor-pointer">
                  {t('Định mức P_Handling/Install', 'Handling/Install Rates')} <ArrowUpRight className="w-3 h-3" />
                </button>
              </>
            )}
          </div>
        </section>

        {/* 6. PRODUCTS PILLAR */}
        <section className="bg-[#FFFDF9] border border-[#E6DAC8] rounded-2xl p-5 shadow-sm flex flex-col justify-between gap-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#7B4B94] to-[#4E2C61] text-white flex items-center justify-center shadow-sm">
                  <Package className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-sm font-extrabold text-[#3B281A]">Products</h2>
                  <div className="text-[11px] text-[#7A6656]">{t('Master SKU, PO, NCC & HDLR', 'Master SKU, PO, Suppliers & Guides')}</div>
                </div>
              </div>
              <span className="px-2 py-0.5 rounded-full bg-purple-50 text-purple-900 border border-purple-200 text-[10px] font-bold">
                {fmtNum(p.suppliers_count || 0)} NCC
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => canDo(user, 'master', 'view') && jump('master', { subTab: 'products' })}
                className="text-left bg-[#FBF7F0] hover:bg-[#F3EADF] rounded-xl p-3 border border-[#EFE6D8] transition cursor-pointer"
              >
                <div className="text-[10px] font-semibold text-[#7A6656]">{t('Master Data SKU', 'Master SKUs')}</div>
                <div className="text-lg font-extrabold text-[#3B281A] mt-0.5">{fmtNum(p.total_skus || 0)}</div>
                <div className="text-[10px] text-[#7A6656]">{t('Đang bán POS:', 'Selling:')} <b className="text-[#234E36]">{fmtNum(p.selling_pos || 0)}</b></div>
              </button>
              <button
                type="button"
                onClick={() => canDo(user, 'merchandise', 'view') && jump('merchandise', { subTab: 'orders' })}
                className="text-left bg-[#FBF7F0] hover:bg-[#F3EADF] rounded-xl p-3 border border-[#EFE6D8] transition cursor-pointer"
              >
                <div className="text-[10px] font-semibold text-[#7A6656]">{t('Đơn đặt hàng (PO)', 'Purchase Orders')}</div>
                <div className="text-lg font-extrabold text-[#4E2C61] mt-0.5">{fmtNum(p.total_pos || 0)}</div>
                <div className="text-[10px] text-[#7A6656]">
                  {t('Đang mở:', 'Open:')} <b>{p.open_pos || 0}</b> • HDLR: <b>{p.guides_count || 0}</b>
                </div>
              </button>
            </div>

            {(p.critical_reorder_count > 0 || p.need_order_count > 0) && (
              <button
                type="button"
                onClick={() => canDo(user, 'merchandise', 'view') && jump('merchandise', { subTab: 'planning' })}
                className="w-full flex items-center justify-between text-[11px] bg-purple-50/75 hover:bg-purple-100/75 border border-purple-200 rounded-xl px-3 py-1.5 text-purple-950 transition cursor-pointer"
              >
                <span className="font-semibold">
                  {t(`Hoạch định tồn: ${p.critical_reorder_count} SKU khẩn cấp / ${p.need_order_count} cần đặt PO`, `Safety Stock: ${p.critical_reorder_count} critical / ${p.need_order_count} need PO`)}
                </span>
                <ArrowUpRight className="w-3.5 h-3.5 shrink-0" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap gap-1.5 pt-3 border-t border-[#EFE6D8]">
            {canDo(user, 'merchandise', 'view') && (
              <>
                <button type="button" onClick={() => jump('merchandise', { subTab: 'orders' })} className="px-2.5 py-1.5 rounded-lg bg-[#4E2C61] text-white text-[11px] font-semibold inline-flex items-center gap-1 hover:bg-[#3c214b] cursor-pointer">
                  <ShoppingBag className="w-3 h-3" /> {t('Đặt hàng (PO)', 'POs')} <ArrowUpRight className="w-3 h-3" />
                </button>
                <button type="button" onClick={() => jump('merchandise', { subTab: 'planning' })} className="px-2.5 py-1.5 rounded-lg bg-[#F4ECE0] text-[#3B281A] text-[11px] font-semibold inline-flex items-center gap-1 hover:bg-[#E8DBC8] cursor-pointer">
                  {t('Tồn an toàn (SS)', 'Safety Stock')} <ArrowUpRight className="w-3 h-3" />
                </button>
                <button type="button" onClick={() => jump('merchandise', { subTab: 'suppliers' })} className="px-2.5 py-1.5 rounded-lg bg-[#F4ECE0] text-[#3B281A] text-[11px] font-semibold inline-flex items-center gap-1 hover:bg-[#E8DBC8] cursor-pointer">
                  {t('Hồ sơ NCC', 'Suppliers')} <ArrowUpRight className="w-3 h-3" />
                </button>
              </>
            )}
            {canDo(user, 'master', 'view') && (
              <button type="button" onClick={() => jump('master', { subTab: 'products' })} className="px-2.5 py-1.5 rounded-lg bg-[#F4ECE0] text-[#3B281A] text-[11px] font-semibold inline-flex items-center gap-1 hover:bg-[#E8DBC8] cursor-pointer">
                <BookOpen className="w-3 h-3 text-[#B55D3C]" /> {t('Master & HDLR', 'Master & Guides')} <ArrowUpRight className="w-3 h-3" />
              </button>
            )}
          </div>
        </section>
      </div>

      {/* Lazy Pop-Up Modal for Quick CSV Uploads (transaction / transaction_detail / ERP 9005 & 3001) */}
      {csvModalType && (
        <Suspense fallback={null}>
          <DashboardCsvUploadModal
            user={user}
            initialType={csvModalType}
            onClose={() => setCsvModalType(null)}
            onSuccess={() => load(true)}
            onToast={onToast}
          />
        </Suspense>
      )}
    </div>
  );
}
