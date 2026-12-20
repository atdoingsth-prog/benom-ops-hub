import React, { useEffect, useState } from 'react';
import {
  Check, ChevronDown, ChevronUp, Pencil, RefreshCw, Target, TrendingUp, Users, X,
} from 'lucide-react';
import { apiGet, apiSend, AuthUser, canDo, fmtNum, fmtVnd } from '../api';
import { useI18n } from '../i18n';

interface Props {
  user: AuthUser;
  onToast: (msg: string, tone?: 'ok' | 'err') => void;
}

export default function StaffPerformancePanel({ user, onToast }: Props) {
  const { t } = useI18n();
  const canEditKpi = canDo(user, 'sales.staff', 'update') || canDo(user, 'sales', 'update');

  const [month, setMonth] = useState<string>('');
  const [store, setStore] = useState<'ALL' | '3001' | '1001'>('ALL');
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [expandedStaff, setExpandedStaff] = useState<string | null>(null);
  const [editingStaff, setEditingStaff] = useState<string | null>(null);
  const [kpiInput, setKpiInput] = useState<string>('');

  const load = async (m = month, st = store, force = false) => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ store: st });
      if (m) qs.set('month', m);
      const res = await apiGet(`/api/sales/staff-performance?${qs.toString()}`, { cacheMs: 20000, force });
      setData(res);
      if (!m && res?.month) setMonth(res.month);
    } catch (err: any) {
      onToast(err.message, 'err');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load(month, store);
  }, [month, store]); // eslint-disable-line react-hooks/exhaustive-deps

  const saveKpi = async (staffName: string) => {
    if (!month || month === 'ALL') {
      onToast(t('Vui lòng chọn 1 tháng cụ thể để đặt KPI.', 'Please choose a specific month to set KPI.'), 'err');
      return;
    }
    try {
      await apiSend('/api/sales/staff-kpi', 'PUT', {
        sales_month: month,
        staff_name: staffName,
        kpi_target_excl: Number(kpiInput) || 0,
      });
      setEditingStaff(null);
      onToast(t(`Đã lưu KPI cho ${staffName}!`, `Saved KPI target for ${staffName}!`));
      await load(month, store, true);
    } catch (err: any) {
      onToast(err.message, 'err');
    }
  };

  const tot = data?.totals || {};
  const list: any[] = data?.staff || [];

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="bg-[#FFFDF9] border border-[#E6DAC8] rounded-xl p-3.5 shadow-sm flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label={t('Chọn tháng', 'Month')}
            value={month || data?.month || ''}
            onChange={(e) => setMonth(e.target.value)}
            className="text-xs font-bold border border-[#DCCBB6] rounded-lg px-2.5 py-1.5 bg-[#3B281A] text-white cursor-pointer"
          >
            <option value="ALL">{t('Tất cả tháng', 'All Months')}</option>
            {(data?.available_months || []).map((m: string) => (
              <option key={m} value={m}>{m}</option>
            ))}
          </select>
          <select
            aria-label={t('Chọn cửa hàng', 'Store')}
            value={store}
            onChange={(e) => setStore(e.target.value as any)}
            className="text-xs font-semibold border border-[#DCCBB6] rounded-lg px-2.5 py-1.5 bg-white text-[#3B281A] cursor-pointer"
          >
            <option value="ALL">{t('Tất cả cửa hàng (3001 + 1001)', 'All Stores (3001 + 1001)')}</option>
            <option value="3001">Store 3001 — Parkson LTT</option>
            <option value="1001">Store 1001 — Aeon BT (POS 20)</option>
          </select>
        </div>
        <button
          type="button"
          onClick={() => load(month, store, true)}
          className="px-3 py-1.5 rounded-lg border border-[#DCCBB6] bg-white text-xs font-semibold text-[#3B281A] inline-flex items-center gap-1 hover:bg-[#FAF7F2] cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> {t('Làm mới', 'Refresh')}
        </button>
      </div>

      {/* 4 KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white rounded-xl p-3.5 border border-[#E6DDD1]">
          <div className="text-[11px] text-[#6e5543] font-medium flex items-center gap-1">
            <TrendingUp className="w-3.5 h-3.5 text-[#234E36]" /> {t('Tổng Net Sale (chưa VAT)', 'Total Net Sale (excl. Tax)')}
          </div>
          <div className="text-xl font-extrabold text-[#234E36] mt-1">{fmtVnd(tot.net_sales_excl || 0)}</div>
          <div className="text-[11px] text-[#6e5543]">{fmtNum(tot.sales_slips || 0)} bill</div>
        </div>
        <div className="bg-white rounded-xl p-3.5 border border-[#E6DDD1]">
          <div className="text-[11px] text-[#6e5543] font-medium flex items-center gap-1">
            <Target className="w-3.5 h-3.5 text-[#224B85]" /> {t('Tổng KPI & % Đạt', 'Total KPI & Achievement')}
          </div>
          <div className="text-xl font-extrabold text-[#224B85] mt-1">
            {tot.overall_kpi_pct !== null && tot.overall_kpi_pct !== undefined ? `${tot.overall_kpi_pct}%` : '—'}
          </div>
          <div className="text-[11px] text-[#6e5543]">{t('Mục tiêu:', 'Target:')} {fmtVnd(tot.total_kpi_target_excl || 0)}</div>
        </div>
        <div className="bg-white rounded-xl p-3.5 border border-amber-200">
          <div className="text-[11px] text-amber-900 font-medium">{t('Tổng Giảm Giá (excl. Tax)', 'Total Discount (excl. Tax)')}</div>
          <div className="text-xl font-extrabold text-amber-800 mt-1">{fmtVnd(tot.total_discount_excl || 0)}</div>
          <div className="text-[11px] text-[#6e5543]">{t('Bấm từng NV để xem từng bill CK', 'Expand row to inspect discounted slips')}</div>
        </div>
        <div className="bg-white rounded-xl p-3.5 border border-[#E6DDD1]">
          <div className="text-[11px] text-[#6e5543] font-medium flex items-center gap-1">
            <Users className="w-3.5 h-3.5 text-[#5B4636]" /> {t('Nhân sự phát sinh DT', 'Active Staff')}
          </div>
          <div className="text-xl font-extrabold text-[#3B281A] mt-1">{fmtNum(tot.staff_count || 0)} NV</div>
          <div className="text-[11px] text-[#6e5543]">{month === 'ALL' ? t('Toàn kỳ', 'All time') : month}</div>
        </div>
      </div>

      {/* Staff Table */}
      <div className="bg-white rounded-xl border border-[#E6DDD1] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead>
              <tr className="bg-[#FAF7F2] border-b border-[#E6DDD1] text-[#6e5543] text-[10px] uppercase">
                <th className="py-2.5 px-3">{t('Nhân viên / Thu ngân', 'Staff / Cashier')}</th>
                <th className="py-2.5 px-3 text-right">{t('Net Sale (excl. Tax)', 'Net Sale (excl. Tax)')}</th>
                <th className="py-2.5 px-3 text-right">{t('% Tổng DT', '% Share')}</th>
                <th className="py-2.5 px-3 text-right">{t('Bill / % Bill', 'Slips / %')}</th>
                <th className="py-2.5 px-3 text-right">AOV (excl.)</th>
                <th className="py-2.5 px-3 text-right">UPT</th>
                <th className="py-2.5 px-3 text-right">{t('KPI Mục tiêu (excl.)', 'KPI Target (excl.)')}</th>
                <th className="py-2.5 px-3 text-center">{t('% Đạt KPI', 'KPI %')}</th>
                <th className="py-2.5 px-3 text-right">{t('Tổng Giảm giá', 'Discounts')}</th>
                <th className="py-2.5 px-3 text-center">{t('Đơn CK', 'Disc. Slips')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F0E9DF]">
              {list.map((st: any) => {
                const isExp = expandedStaff === st.name;
                const isEd = editingStaff === st.name;
                const pctKpi = st.kpi_achievement_pct;
                return (
                  <React.Fragment key={st.name}>
                    <tr className="hover:bg-[#FAF7F2]">
                      <td className="py-2.5 px-3 font-bold text-[#3B281A]">{st.name}</td>
                      <td className="py-2.5 px-3 text-right font-mono font-bold text-[#234E36]">{fmtVnd(st.net_sales_excl)}</td>
                      <td className="py-2.5 px-3 text-right font-mono font-bold text-[#224B85]">{st.revenue_share_pct}%</td>
                      <td className="py-2.5 px-3 text-right font-mono">
                        {fmtNum(st.sales_slips)} <span className="text-[10px] text-[#7A6656]">({st.slips_share_pct}%)</span>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono">{fmtVnd(st.aov_excl)}</td>
                      <td className="py-2.5 px-3 text-right font-mono">{st.upt}</td>
                      <td className="py-2.5 px-3 text-right font-mono whitespace-nowrap">
                        {isEd ? (
                          <span className="inline-flex items-center gap-1">
                            <input
                              type="number"
                              min={0}
                              step={1000000}
                              value={kpiInput}
                              onChange={e => setKpiInput(e.target.value)}
                              className="w-24 px-1.5 py-0.5 border border-[#224B85] rounded text-right bg-white"
                            />
                            <button type="button" onClick={() => saveKpi(st.name)} className="p-1 rounded bg-emerald-600 text-white cursor-pointer"><Check className="w-3 h-3" /></button>
                            <button type="button" onClick={() => setEditingStaff(null)} className="p-1 rounded bg-stone-200 text-stone-700 cursor-pointer"><X className="w-3 h-3" /></button>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5">
                            <span>{st.kpi_target_excl > 0 ? fmtVnd(st.kpi_target_excl) : '—'}</span>
                            {canEditKpi && month !== 'ALL' && (
                              <button
                                type="button"
                                onClick={() => { setEditingStaff(st.name); setKpiInput(String(st.kpi_target_excl || 0)); }}
                                className="p-0.5 rounded hover:bg-[#EFE6D8] text-[#563C28] cursor-pointer"
                                title={t('Đặt KPI mục tiêu tháng', 'Set monthly KPI target')}
                              >
                                <Pencil className="w-3 h-3" />
                              </button>
                            )}
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-center">
                        {pctKpi !== null && pctKpi !== undefined ? (
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            pctKpi >= 100 ? 'bg-emerald-50 text-[#234E36] border border-emerald-200'
                              : pctKpi >= 70 ? 'bg-amber-50 text-amber-900 border border-amber-200'
                                : 'bg-rose-50 text-rose-800 border border-rose-200'
                          }`}>{pctKpi}%</span>
                        ) : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono font-bold text-amber-800">
                        {st.total_discount_excl > 0 ? fmtVnd(st.total_discount_excl) : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-center">
                        {st.discount_count > 0 ? (
                          <button
                            type="button"
                            onClick={() => setExpandedStaff(isExp ? null : st.name)}
                            className="px-2 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-amber-900 font-bold text-[10px] inline-flex items-center gap-0.5 cursor-pointer hover:bg-amber-100"
                          >
                            {st.discount_count} bill {isExp ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                          </button>
                        ) : <span className="text-[#A89888]">0</span>}
                      </td>
                    </tr>
                    {isExp && (
                      <tr className="bg-amber-50/35">
                        <td colSpan={10} className="px-6 py-3">
                          <div className="text-[11px] font-bold text-[#3B281A] mb-2">
                            {t(`Chi tiết các đơn có Giảm giá (Discount) — ${st.name}`, `Discounted Orders — ${st.name}`)}
                          </div>
                          <table className="w-full text-[11px] bg-white rounded-lg border border-amber-200 overflow-hidden">
                            <thead>
                              <tr className="bg-amber-50 text-amber-950 border-b border-amber-200">
                                <th className="py-1.5 px-2.5 text-left">Slip No.</th>
                                <th className="py-1.5 px-2.5 text-left">{t('Ngày bán', 'Date')}</th>
                                <th className="py-1.5 px-2.5 text-center">POS</th>
                                <th className="py-1.5 px-2.5 text-right">{t('Net Sale (excl. Tax)', 'Net Sale (excl. Tax)')}</th>
                                <th className="py-1.5 px-2.5 text-right">{t('Giảm giá (excl. Tax)', 'Discount (excl. Tax)')}</th>
                                <th className="py-1.5 px-2.5 text-right">% CK</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-amber-100">
                              {st.discount_slips.map((ds: any) => (
                                <tr key={ds.slip_no}>
                                  <td className="py-1.5 px-2.5 font-mono font-bold text-[#224B85]">{ds.slip_no}</td>
                                  <td className="py-1.5 px-2.5">{ds.sales_date}</td>
                                  <td className="py-1.5 px-2.5 text-center">{ds.pos_terminal}</td>
                                  <td className="py-1.5 px-2.5 text-right font-mono">{fmtVnd(ds.net_sales_excl)}</td>
                                  <td className="py-1.5 px-2.5 text-right font-mono font-bold text-amber-800">{fmtVnd(ds.disc_on_total_excl)}</td>
                                  <td className="py-1.5 px-2.5 text-right font-mono">{ds.disc_pct}%</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
