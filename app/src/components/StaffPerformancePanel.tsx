import React, { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check, ChevronDown, Pencil, Receipt, RefreshCw, Search, Target, TrendingUp, Users, X,
} from 'lucide-react';
import { apiGet, apiSend, AuthUser, canDo, fmtNum, fmtVnd } from '../api';
import { useI18n } from '../i18n';
import NumberInput from './NumberInput';

const StaffPerformanceCharts = lazy(() => import('./StaffPerformanceCharts'));

interface Props {
  user: AuthUser;
  onToast: (msg: string, tone?: 'ok' | 'err') => void;
}

export default function StaffPerformancePanel({ user, onToast }: Props) {
  const { t } = useI18n();
  const canEditKpi = canDo(user, 'sales.staff', 'update') || canDo(user, 'sales', 'update');

  const [month, setMonth] = useState<string>('');
  const [store, setStore] = useState<'ALL' | '3001' | '1001'>('ALL');
  const [selectedStaff, setSelectedStaff] = useState<string[]>([]);
  const [staffMenuOpen, setStaffMenuOpen] = useState(false);
  const staffMenuRef = useRef<HTMLDivElement | null>(null);

  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [activeStaffRow, setActiveStaffRow] = useState<string | null>(null);
  const [editingStaff, setEditingStaff] = useState<string | null>(null);
  const [kpiInput, setKpiInput] = useState<number>(0);

  // Staff drill-down orders & 2 charts
  const [detailData, setDetailData] = useState<any>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [slipSearch, setSlipSearch] = useState('');
  const [onlyDiscountSlips, setOnlyDiscountSlips] = useState(false);
  const [slipLimit, setSlipLimit] = useState(30);

  // Close multi-select dropdown when clicking outside
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (staffMenuRef.current && !staffMenuRef.current.contains(e.target as Node)) {
        setStaffMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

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

  const allStaffList: any[] = data?.staff || [];

  // Filtered staff rows based on multi-select dropdown
  const filteredStaff = useMemo(() => {
    if (selectedStaff.length === 0) return allStaffList;
    const set = new Set(selectedStaff);
    return allStaffList.filter(s => set.has(s.name));
  }, [allStaffList, selectedStaff]);

  // Recalculate KPI strip dynamically for selected staff(s)
  const kpiSummary = useMemo(() => {
    const revExcl = filteredStaff.reduce((s, r) => s + (Number(r.net_sales_excl) || 0), 0);
    const slips = filteredStaff.reduce((s, r) => s + (Number(r.sales_slips) || 0), 0);
    const discExcl = filteredStaff.reduce((s, r) => s + (Number(r.total_discount_excl) || 0), 0);
    const kpiTarget = filteredStaff.reduce((s, r) => s + (Number(r.kpi_target_excl) || 0), 0);
    return {
      staff_count: filteredStaff.length,
      sales_slips: slips,
      net_sales_excl: Math.round(revExcl),
      total_discount_excl: Math.round(discExcl),
      discount_rate_pct: revExcl > 0 ? Number(((discExcl / revExcl) * 100).toFixed(2)) : 0,
      total_kpi_target_excl: Math.round(kpiTarget),
      overall_kpi_pct: kpiTarget > 0 ? Number(((revExcl / kpiTarget) * 100).toFixed(1)) : null,
    };
  }, [filteredStaff]);

  // Which staff scope to load for the right-side charts & order list
  const effectiveDetailStaff = useMemo(() => {
    if (activeStaffRow) return [activeStaffRow];
    if (selectedStaff.length > 0) return selectedStaff;
    if (filteredStaff.length > 0) return [filteredStaff[0].name];
    return [];
  }, [activeStaffRow, selectedStaff, filteredStaff]);

  const detailKey = `${month || data?.month || ''}::${store}::${effectiveDetailStaff.join('||')}`;

  useEffect(() => {
    if (!effectiveDetailStaff.length || !(month || data?.month)) {
      setDetailData(null);
      return;
    }
    let alive = true;
    setLoadingDetail(true);
    const qs = new URLSearchParams({
      month: month || data?.month || 'ALL',
      store,
      staff: effectiveDetailStaff.join('||'),
    });
    apiGet(`/api/sales/staff-performance/details?${qs.toString()}`, { cacheMs: 20000 })
      .then((res: any) => {
        if (alive) {
          setDetailData(res);
          setSlipLimit(30);
        }
      })
      .catch((err: any) => {
        if (alive) onToast(err.message, 'err');
      })
      .finally(() => {
        if (alive) setLoadingDetail(false);
      });
    return () => { alive = false; };
  }, [detailKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggleStaffSelection = (name: string) => {
    setActiveStaffRow(null);
    setSelectedStaff(prev =>
      prev.includes(name) ? prev.filter(n => n !== name) : [...prev, name]
    );
  };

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

  const filteredSlips = useMemo(() => {
    const raw: any[] = detailData?.slips || [];
    const q = slipSearch.trim().toLowerCase();
    return raw.filter(s => {
      if (onlyDiscountSlips && !(s.disc_on_total_excl > 0)) return false;
      if (q) {
        const hay = `${s.slip_no} ${s.sales_date} ${s.sales_staff} ${s.items_summary} ${s.channel}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [detailData?.slips, slipSearch, onlyDiscountSlips]);

  const scopeTitle = activeStaffRow
    ? activeStaffRow
    : selectedStaff.length > 0
      ? selectedStaff.join(', ')
      : (filteredStaff[0]?.name || t('Tất cả nhân viên', 'All Staff'));

  return (
    <div className="space-y-4">
      {/* Toolbar: Month -> Store -> Multi-Select Staff Dropdown -> Refresh */}
      <div className="bg-[#FFFDF9] border border-[#E6DAC8] rounded-xl p-3.5 shadow-sm flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label={t('Chọn tháng', 'Month')}
            value={month || data?.month || ''}
            onChange={(e) => { setMonth(e.target.value); setActiveStaffRow(null); }}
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
            onChange={(e) => { setStore(e.target.value as any); setActiveStaffRow(null); }}
            className="text-xs font-semibold border border-[#DCCBB6] rounded-lg px-2.5 py-1.5 bg-white text-[#3B281A] cursor-pointer"
          >
            <option value="ALL">{t('Tất cả cửa hàng (3001 + 1001)', 'All Stores (3001 + 1001)')}</option>
            <option value="3001">Store 3001 — Parkson LTT</option>
            <option value="1001">Store 1001 — Aeon BT (POS 20)</option>
          </select>

          {/* Multi-Select Staff Dropdown (placed right after Store dropdown) */}
          <div className="relative" ref={staffMenuRef}>
            <button
              type="button"
              onClick={() => setStaffMenuOpen(o => !o)}
              className={`text-xs font-semibold border rounded-lg px-3 py-1.5 inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                selectedStaff.length > 0
                  ? 'bg-[#224B85] text-white border-[#224B85]'
                  : 'bg-white text-[#3B281A] border-[#DCCBB6] hover:bg-[#FAF7F2]'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              <span>
                {selectedStaff.length === 0
                  ? t(`Nhân viên: Tất cả (${allStaffList.length})`, `Staff: All (${allStaffList.length})`)
                  : selectedStaff.length === 1
                    ? selectedStaff[0]
                    : t(`Đã chọn ${selectedStaff.length} NV`, `${selectedStaff.length} Staff Selected`)}
              </span>
              <ChevronDown className="w-3.5 h-3.5 opacity-80" />
            </button>

            {staffMenuOpen && (
              <div className="absolute left-0 mt-1.5 w-72 bg-white rounded-xl border border-[#DCCBB6] shadow-xl z-40 overflow-hidden">
                <div className="px-3 py-2 bg-[#FAF7F2] border-b border-[#E6DDD1] flex items-center justify-between text-[11px]">
                  <span className="font-bold text-[#3B281A]">{t('Chọn 1 hoặc nhiều nhân viên', 'Select 1 or multiple staff')}</span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => { setSelectedStaff(allStaffList.map(s => s.name)); setActiveStaffRow(null); }}
                      className="text-[#224B85] font-semibold hover:underline cursor-pointer"
                    >
                      {t('Tất cả', 'All')}
                    </button>
                    <button
                      type="button"
                      onClick={() => { setSelectedStaff([]); setActiveStaffRow(null); }}
                      className="text-rose-700 font-semibold hover:underline cursor-pointer"
                    >
                      {t('Bỏ lọc', 'Clear')}
                    </button>
                  </div>
                </div>
                <div className="max-h-64 overflow-y-auto divide-y divide-[#F0E9DF] text-xs">
                  {allStaffList.map((st: any) => {
                    const checked = selectedStaff.includes(st.name);
                    return (
                      <label
                        key={st.name}
                        className={`flex items-center justify-between gap-2 px-3 py-2 cursor-pointer hover:bg-[#FAF7F2] ${checked ? 'bg-blue-50/50' : ''}`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleStaffSelection(st.name)}
                            className="accent-[#224B85] w-3.5 h-3.5 cursor-pointer shrink-0"
                          />
                          <span className="font-semibold text-[#3B281A] truncate">{st.name}</span>
                        </div>
                        <span className="text-[10.5px] font-mono text-[#234E36] shrink-0">
                          {fmtNum(Math.round(st.net_sales_excl / 1e6))}M
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {selectedStaff.length > 0 && (
            <button
              type="button"
              onClick={() => { setSelectedStaff([]); setActiveStaffRow(null); }}
              className="text-[11px] font-semibold text-rose-700 hover:underline inline-flex items-center gap-0.5 cursor-pointer"
            >
              <X className="w-3 h-3" /> {t('Xóa lọc NV', 'Reset')}
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={() => load(month, store, true)}
          className="px-3 py-1.5 rounded-lg border border-[#DCCBB6] bg-white text-xs font-semibold text-[#3B281A] inline-flex items-center gap-1 hover:bg-[#FAF7F2] cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> {t('Làm mới', 'Refresh')}
        </button>
      </div>

      {/* 4 KPI Cards (now includes % Discount / Net Sale excl. Tax) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white rounded-xl p-3.5 border border-[#E6DDD1]">
          <div className="text-[11px] text-[#6e5543] font-medium flex items-center gap-1">
            <TrendingUp className="w-3.5 h-3.5 text-[#234E36]" /> {t('Tổng Net Sale (chưa VAT)', 'Total Net Sale (excl. Tax)')}
          </div>
          <div className="text-xl font-extrabold text-[#234E36] mt-1 font-mono tabular-nums">{fmtVnd(kpiSummary.net_sales_excl)}</div>
          <div className="text-[11px] text-[#6e5543]">{fmtNum(kpiSummary.sales_slips)} bill</div>
        </div>
        <div className="bg-white rounded-xl p-3.5 border border-[#E6DDD1]">
          <div className="text-[11px] text-[#6e5543] font-medium flex items-center gap-1">
            <Target className="w-3.5 h-3.5 text-[#224B85]" /> {t('Tổng KPI & % Đạt', 'Total KPI & Achievement')}
          </div>
          <div className="text-xl font-extrabold text-[#224B85] mt-1 font-mono tabular-nums">
            {kpiSummary.overall_kpi_pct !== null ? `${kpiSummary.overall_kpi_pct}%` : '—'}
          </div>
          <div className="text-[11px] text-[#6e5543]">{t('Mục tiêu:', 'Target:')} {fmtVnd(kpiSummary.total_kpi_target_excl)}</div>
        </div>
        <div className="bg-white rounded-xl p-3.5 border border-amber-200">
          <div className="text-[11px] text-amber-900 font-medium flex items-center justify-between gap-1">
            <span>{t('Tổng Giảm Giá (excl. Tax)', 'Total Discount (excl. Tax)')}</span>
            <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-bold font-mono">
              {kpiSummary.discount_rate_pct}% DT
            </span>
          </div>
          <div className="text-xl font-extrabold text-amber-800 mt-1 font-mono tabular-nums">{fmtVnd(kpiSummary.total_discount_excl)}</div>
          <div className="text-[11px] text-[#6e5543]">
            {t('Tỷ lệ giảm giá / Net Sale:', 'Discount / Net Sale:')} <strong className="font-mono text-amber-900">{kpiSummary.discount_rate_pct}%</strong>
          </div>
        </div>
        <div className="bg-white rounded-xl p-3.5 border border-[#E6DDD1]">
          <div className="text-[11px] text-[#6e5543] font-medium flex items-center gap-1">
            <Users className="w-3.5 h-3.5 text-[#5B4636]" /> {t('Nhân sự đang xem', 'Staff in View')}
          </div>
          <div className="text-xl font-extrabold text-[#3B281A] mt-1 font-mono">{fmtNum(kpiSummary.staff_count)} NV</div>
          <div className="text-[11px] text-[#6e5543]">{t('Bấm dòng NV để xem đơn & biểu đồ', 'Click row for orders & charts')}</div>
        </div>
      </div>

      {/* Staff Summary Table */}
      <div className="bg-white rounded-xl border border-[#E6DDD1] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left tabular-nums">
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
                <th className="py-2.5 px-3 text-right">{t('% CK / DT', 'Disc %')}</th>
                <th className="py-2.5 px-3 text-center">{t('Đơn CK', 'Disc. Slips')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F0E9DF]">
              {filteredStaff.map((st: any) => {
                const isSelectedRow = effectiveDetailStaff.length === 1 && effectiveDetailStaff[0] === st.name;
                const isEd = editingStaff === st.name;
                const pctKpi = st.kpi_achievement_pct;
                const discRate = st.discount_rate_pct ?? (st.net_sales_excl > 0 ? Number(((st.total_discount_excl / st.net_sales_excl) * 100).toFixed(2)) : 0);
                return (
                  <tr
                    key={st.name}
                    onClick={() => {
                      if (isEd) return;
                      setActiveStaffRow(st.name);
                      setOnlyDiscountSlips(false);
                    }}
                    className={`cursor-pointer transition-colors ${
                      isSelectedRow ? 'bg-blue-50/70' : 'hover:bg-[#FAF7F2]'
                    }`}
                  >
                    <td className="py-2.5 px-3 font-bold text-[#3B281A]">
                      <div className="flex items-center gap-1.5">
                        {isSelectedRow && <span className="w-1.5 h-4 rounded-full bg-[#224B85] shrink-0" />}
                        <span>{st.name}</span>
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono font-bold text-[#234E36]">{fmtVnd(st.net_sales_excl)}</td>
                    <td className="py-2.5 px-3 text-right font-mono font-bold text-[#224B85]">{st.revenue_share_pct}%</td>
                    <td className="py-2.5 px-3 text-right font-mono">
                      {fmtNum(st.sales_slips)} <span className="text-[10px] text-[#7A6656]">({st.slips_share_pct}%)</span>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono">{fmtVnd(st.aov_excl)}</td>
                    <td className="py-2.5 px-3 text-right font-mono">{st.upt}</td>
                    <td className="py-2.5 px-3 text-right font-mono whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                      {isEd ? (
                        <span className="inline-flex items-center gap-1">
                          <NumberInput
                            min={0}
                            value={kpiInput}
                            onChange={(val) => setKpiInput(val)}
                            className="w-28 px-2 py-0.5 border border-[#224B85] rounded text-right bg-white font-mono text-xs"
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
                              onClick={() => { setEditingStaff(st.name); setKpiInput(Number(st.kpi_target_excl || 0)); }}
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
                    <td className="py-2.5 px-3 text-right font-mono">
                      {discRate > 0 ? (
                        <span className={`px-1.5 py-0.5 rounded text-[10.5px] font-bold ${
                          discRate >= 5 ? 'bg-rose-50 text-rose-700' : 'bg-amber-50 text-amber-900'
                        }`}>
                          {discRate}%
                        </span>
                      ) : (
                        <span className="text-[#A89888]">0%</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-center" onClick={(e) => e.stopPropagation()}>
                      {st.discount_count > 0 ? (
                        <button
                          type="button"
                          onClick={() => {
                            setActiveStaffRow(st.name);
                            setOnlyDiscountSlips(true);
                          }}
                          className="px-2 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-amber-900 font-bold text-[10px] cursor-pointer hover:bg-amber-100"
                        >
                          {st.discount_count} bill
                        </button>
                      ) : <span className="text-[#A89888]">0</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Split Workspace: Left = All Orders of Clicked/Selected Staff | Right = 2 Charts (Category + Traffic/Manufacture) */}
      {effectiveDetailStaff.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Left: Full Orders List */}
          <div className="lg:col-span-7 bg-white rounded-xl border border-[#E6DDD1] overflow-hidden">
            <div className="p-3 bg-[#FCF9F4] border-b border-[#E6DDD1] flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-xs font-extrabold text-[#3B281A] flex items-center gap-1.5">
                  <Receipt className="w-3.5 h-3.5 text-[#224B85]" />
                  {t(`Toàn bộ Đơn hàng — ${scopeTitle}`, `All Orders — ${scopeTitle}`)}
                  <span className="px-1.5 py-0.5 rounded-full bg-blue-50 text-[#224B85] text-[10px] font-bold">
                    {filteredSlips.length}
                  </span>
                </h4>
                {detailData?.totals && (
                  <p className="text-[10.5px] text-[#6e5543] mt-0.5 font-mono">
                    Net: <b>{fmtVnd(detailData.totals.net_sales_excl)}</b> • CK: <b>{fmtVnd(detailData.totals.total_discount_excl)}</b> ({detailData.totals.discount_rate_pct}%)
                  </p>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setOnlyDiscountSlips(v => !v)}
                  className={`px-2 py-1 rounded-lg border text-[10.5px] font-semibold cursor-pointer ${
                    onlyDiscountSlips
                      ? 'bg-amber-600 text-white border-amber-600'
                      : 'bg-white text-[#6e5543] border-[#D6BCA5] hover:bg-[#F8F4EC]'
                  }`}
                >
                  {t('Chỉ đơn CK', 'Discounted Only')}
                </button>
                <div className="relative">
                  <Search className="w-3 h-3 text-[#8E7C6D] absolute left-2 top-1/2 -translate-y-1/2" />
                  <input
                    value={slipSearch}
                    onChange={e => setSlipSearch(e.target.value)}
                    placeholder={t('Tìm số bill, SP...', 'Search slip, item...')}
                    className="pl-6 pr-2 py-1 rounded-lg border border-[#D6BCA5] text-[11px] bg-white w-36"
                  />
                </div>
              </div>
            </div>

            {loadingDetail ? (
              <div className="p-8 text-center text-xs text-[#6e5543]">
                {t('Đang tải danh sách đơn hàng của nhân viên...', 'Loading staff orders...')}
              </div>
            ) : filteredSlips.length === 0 ? (
              <div className="p-8 text-center text-xs text-[#9c8675]">
                {t('Không có đơn hàng nào khớp bộ lọc.', 'No orders match this filter.')}
              </div>
            ) : (
              <>
                <div className="overflow-x-auto max-h-[500px] overflow-y-auto">
                  <table className="w-full text-[11px] text-left tabular-nums">
                    <thead className="sticky top-0 bg-[#F8F4EC] border-b border-[#E6DDD1] text-[#6e5543] text-[10px] uppercase">
                      <tr>
                        <th className="py-2 px-2.5">Slip No.</th>
                        <th className="py-2 px-2">{t('Ngày / POS', 'Date / POS')}</th>
                        <th className="py-2 px-2 text-center">SL</th>
                        <th className="py-2 px-2 text-right">{t('Net Sale (excl.)', 'Net Sale')}</th>
                        <th className="py-2 px-2 text-right">{t('Giảm giá / %', 'Discount / %')}</th>
                        <th className="py-2 px-2.5">{t('Sản phẩm', 'Items')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F0E9DF]">
                      {filteredSlips.slice(0, slipLimit).map((s: any) => (
                        <tr key={s.slip_no} className={`hover:bg-[#FAF7F2] ${s.div_type === 'Return' ? 'bg-rose-50/40' : ''}`}>
                          <td className="py-2 px-2.5 font-mono font-bold text-[#224B85] whitespace-nowrap">
                            {s.slip_no}
                            {s.div_type === 'Return' && (
                              <span className="ml-1 px-1 py-0.2 rounded bg-rose-100 text-rose-700 text-[9px]">Return</span>
                            )}
                          </td>
                          <td className="py-2 px-2 whitespace-nowrap text-[#6e5543]">
                            <div>{s.sales_date} ({s.hour}h)</div>
                            <div className="text-[9.5px]">S{s.store_code} • POS {s.pos_terminal}</div>
                          </td>
                          <td className="py-2 px-2 text-center font-mono">{fmtNum(s.items)}</td>
                          <td className={`py-2 px-2 text-right font-mono font-bold whitespace-nowrap ${s.net_sales_excl < 0 ? 'text-rose-700' : 'text-[#234E36]'}`}>
                            {fmtVnd(s.net_sales_excl)}
                          </td>
                          <td className="py-2 px-2 text-right font-mono whitespace-nowrap">
                            {s.disc_on_total_excl > 0 ? (
                              <span className="text-amber-800 font-bold">
                                {fmtVnd(s.disc_on_total_excl)} <span className="text-[9.5px]">({s.disc_pct}%)</span>
                              </span>
                            ) : <span className="text-[#b5a392]">—</span>}
                          </td>
                          <td className="py-2 px-2.5 text-[#3B281A] max-w-[200px] truncate" title={s.items_summary || ''}>
                            {s.items_summary || <span className="text-[#A89888] italic">{t('Chưa có detail', 'No detail')}</span>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {filteredSlips.length > slipLimit && (
                  <div className="p-2.5 bg-[#FAF7F2] border-t border-[#E6DDD1] text-center">
                    <button
                      type="button"
                      onClick={() => setSlipLimit(l => l + 40)}
                      className="px-3 py-1 rounded-lg border border-[#D6BCA5] bg-white text-[11px] font-bold text-[#3B281A] hover:bg-[#EFE6D8] cursor-pointer"
                    >
                      {t(`Xem thêm (${slipLimit} / ${filteredSlips.length})`, `Load more (${slipLimit} / ${filteredSlips.length})`)}
                    </button>
                  </div>
                )}
              </>
            )}
          </div>

          {/* Right: 2 Staff Charts (Category + Traffic/Manufacture) */}
          <div className="lg:col-span-5">
            <Suspense fallback={<div className="bg-white rounded-xl border border-[#E6DDD1] p-8 text-center text-xs text-[#6e5543]">{t('Đang tải biểu đồ...', 'Loading charts...')}</div>}>
              <StaffPerformanceCharts
                titleScope={scopeTitle}
                byCategory={detailData?.by_category || []}
                byProductType={detailData?.by_product_type || []}
                loading={loadingDetail}
              />
            </Suspense>
          </div>
        </div>
      )}
    </div>
  );
}
