import React, { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight, BarChart3, Check, ChevronDown, ChevronUp, Download, GitMerge, Plus, Search, Sparkles, Trash2, Truck, X
} from 'lucide-react';
import { apiDownload, apiGet, apiSend, AuthUser, canDo, fmtMonth, fmtVnd, NavIntent } from '../api';
import NumberInput from '../components/NumberInput';
import { useI18n } from '../i18n';

const Delivery3plChart = lazy(() => import('../components/Delivery3plChart'));
const SlipDetailModal = lazy(() => import('../components/SlipDetailModal'));
const MergeModal = lazy(() => import('../components/MergeModal'));

interface Props {
  user: AuthUser;
  onToast: (msg: string, tone?: 'ok' | 'err') => void;
  onNavigate?: (tab: string, intent?: NavIntent) => void;
  navIntent?: NavIntent | null;
  onConsumeIntent?: () => void;
  embedded?: boolean;
  externalSearchQ?: string;
  onOrderSynced?: () => void;
  openSlipNo?: string | null;
  onConsumeOpenSlip?: () => void;
}

const CARRIERS = ['', 'Ahamove', 'Xanh SM', '247 Express', 'Sagawa', 'Toàn Nhất Logistics', 'Nhất Tín Logistics', 'Kỹ thuật Benom', 'Benom staff', 'Lalamove', 'Viettel Post', 'Khác'];

function recompute3plSummary(rows: any[]) {
  const pivotMap = new Map<string, any>();
  let gCount = 0, gFee = 0, gDel = 0, gInst = 0, gSales = 0;

  for (const r of rows) {
    const key = String(r.carrier_3pl || '').trim() || 'Chưa phân bổ 3PL';
    const p = pivotMap.get(key) || {
      carrier_3pl: key,
      slip_count: 0,
      sum_fee: 0,
      sum_delivery_cust: 0,
      sum_install_cust: 0,
      sum_net_sales: 0,
    };
    const fee = Number(r.fee_3pl) || 0;
    const del = Number(r.delivery_cust_pay) || 0;
    const inst = Number(r.install_cust_pay) || 0;
    const sales = Number(r.net_sales_excl_tax) || 0;
    p.slip_count += 1;
    p.sum_fee += fee;
    p.sum_delivery_cust += del;
    p.sum_install_cust += inst;
    p.sum_net_sales += sales;
    pivotMap.set(key, p);

    gCount += 1;
    gFee += fee;
    gDel += del;
    gInst += inst;
    gSales += sales;
  }

  const pivot = Array.from(pivotMap.values())
    .sort((a, b) => b.sum_fee - a.sum_fee || b.slip_count - a.slip_count)
    .map(p => ({
      ...p,
      fee_to_sales_pct: p.sum_net_sales > 0 ? Number(((p.sum_fee / p.sum_net_sales) * 100).toFixed(2)) : 0,
      net_ship_gap: p.sum_delivery_cust - p.sum_fee,
    }));

  const grand_total = {
    slip_count: gCount,
    sum_fee: gFee,
    sum_delivery_cust: gDel,
    sum_install_cust: gInst,
    sum_net_sales: gSales,
    fee_to_sales_pct: gSales > 0 ? Number(((gFee / gSales) * 100).toFixed(2)) : 0,
    net_ship_gap: gDel - gFee,
  };

  return { pivot, grand_total };
}

export default function DeliveryTrackingView({
  user,
  onToast,
  onNavigate,
  navIntent,
  onConsumeIntent,
  embedded = false,
  externalSearchQ,
  onOrderSynced,
  openSlipNo,
  onConsumeOpenSlip,
}: Props) {
  const { t, tr, pSummary } = useI18n();
  const canCreate = canDo(user, 'delivery3pl', 'create');
  const canUpdate = canDo(user, 'delivery3pl', 'update');
  const canDelete = canDo(user, 'delivery3pl', 'delete');
  const canExport = canDo(user, 'delivery3pl', 'export');
  const canEdit = canUpdate;
  const [pushingSlip, setPushingSlip] = useState<string | null>(null);
  const [savingSlip, setSavingSlip] = useState<string | null>(null);
  const [savingAll, setSavingAll] = useState(false);
  const [detailSlipNo, setDetailSlipNo] = useState<string | null>(null);
  const [mergeModal, setMergeModal] = useState<{ open: boolean; masterKey?: string | null; childKeys?: string[] }>({ open: false });
  const [quickMergingKey, setQuickMergingKey] = useState<string | null>(null);
  const [month, setMonthState] = useState<string>(() => localStorage.getItem('benom_3pl_month') || 'LATEST');
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [searchQ, setSearchQ] = useState('');
  const [onlyTariffAlerts, setOnlyTariffAlerts] = useState(false);
  const [showPivotSummary, setShowPivotSummary] = useState(!embedded);
  const [visibleLimit, setVisibleLimit] = useState(50);
  const [edits, setEdits] = useState<Record<string, any>>({});
  const resolvedMonthRef = useRef<string | null>(null);
  const autoExpandedQueryRef = useRef<string>('');
  const effectiveSearchQ = embedded ? (externalSearchQ ?? '') : searchQ;

  const setMonth = (m: string) => {
    setMonthState(m);
    localStorage.setItem('benom_3pl_month', m);
  };

  // Add Manual / Freeship Slip Modal
  const [showAdd, setShowAdd] = useState(false);
  const [posQuery, setPosQuery] = useState('');
  const [posMatches, setPosMatches] = useState<any[]>([]);
  const [newSlip, setNewSlip] = useState({
    slip_no: '',
    sales_month: new Date().toISOString().slice(0, 7),
    sales_day: new Date().toISOString().slice(0, 10),
    delivery_cust_pay: 0,
    install_cust_pay: 0,
    fee_3pl: 0,
    net_sales_excl_tax: 0,
    carrier_3pl: 'Ahamove',
    area: 'HCM',
    note: '',
    items_summary: '',
  });

  const load = async (m = month, force = false, opts?: { silent?: boolean }) => {
    const silent = Boolean(opts?.silent);
    if (!silent) setLoading(true);
    try {
      const res = await apiGet(`/api/delivery-tracking?month=${encodeURIComponent(m)}`, { cacheMs: 120000, force });
      setData(res);
      if (!silent) setVisibleLimit(50);
      // If requested LATEST (or resolved month differs from 'LATEST'), sync dropdown without triggering a duplicate 2nd fetch
      if (m === 'LATEST' && res.month && res.month !== 'LATEST') {
        resolvedMonthRef.current = res.month;
        setMonthState(res.month);
        localStorage.setItem('benom_3pl_month', res.month);
      }
      setEdits(prev => {
        const next: Record<string, any> = {};
        for (const r of (res.rows || [])) {
          if (silent && prev[r.slip_no]?.dirty) {
            next[r.slip_no] = prev[r.slip_no];
          } else {
            next[r.slip_no] = {
              carrier_3pl: r.carrier_3pl || '',
              fee_3pl: r.fee_3pl || 0,
              area: r.area || 'HCM',
              note: r.note || '',
              dirty: false,
            };
          }
        }
        return next;
      });
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    if (resolvedMonthRef.current === month) {
      resolvedMonthRef.current = null;
      return;
    }
    load(month);
  }, [month]);

  useEffect(() => {
    if (!navIntent?.nonce) return;
    const slip = navIntent.open3plSlipNo;
    const nextSub = navIntent.subTab;
    const nextMonth = navIntent.delivery3plMonth;
    onConsumeIntent?.();
    if (nextSub === 'quote') {
      onNavigate?.('orders', { subTab: 'quote' });
      return;
    }
    if (nextMonth) {
      setMonth(nextMonth);
    }
    if (slip) {
      setDetailSlipNo(slip);
    }
  }, [navIntent?.nonce]);

  useEffect(() => {
    if (!openSlipNo) return;
    setDetailSlipNo(openSlipNo);
    onConsumeOpenSlip?.();
  }, [openSlipNo]);

  const setField = (slipNo: string, field: string, value: any) => {
    setEdits(prev => ({
      ...prev,
      [slipNo]: { ...prev[slipNo], [field]: value, dirty: true },
    }));
  };

  const saveRow = async (slipNo: string) => {
    const ed = edits[slipNo];
    if (!ed) return;
    const payload = {
      carrier_3pl: ed.carrier_3pl || '',
      fee_3pl: Number(ed.fee_3pl) || 0,
      area: ed.area || 'HCM',
      note: ed.note || '',
    };
    setSavingSlip(slipNo);
    try {
      await apiSend(`/api/delivery-tracking/${encodeURIComponent(slipNo)}`, 'PUT', payload);
      setData((prev: any) => {
        if (!prev?.rows) return prev;
        const nextRows = prev.rows.map((r: any) => (r.slip_no === slipNo ? { ...r, ...payload } : r));
        const { pivot, grand_total } = recompute3plSummary(nextRows);
        return { ...prev, rows: nextRows, pivot, grand_total };
      });
      setEdits(prev => ({
        ...prev,
        [slipNo]: { ...payload, dirty: false },
      }));
      onToast(t(`Đã lưu đơn ${slipNo}`, `Saved slip ${slipNo}`));
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      setSavingSlip(null);
    }
  };

  const dirtySlipNos = useMemo(
    () => Object.keys(edits).filter(k => edits[k]?.dirty),
    [edits]
  );

  const saveAllDirty = async () => {
    if (dirtySlipNos.length === 0) return;
    setSavingAll(true);
    try {
      const updates: Record<string, any> = {};
      await Promise.all(
        dirtySlipNos.map(async (slipNo) => {
          const ed = edits[slipNo];
          const payload = {
            carrier_3pl: ed.carrier_3pl || '',
            fee_3pl: Number(ed.fee_3pl) || 0,
            area: ed.area || 'HCM',
            note: ed.note || '',
          };
          await apiSend(`/api/delivery-tracking/${encodeURIComponent(slipNo)}`, 'PUT', payload);
          updates[slipNo] = payload;
        })
      );
      setData((prev: any) => {
        if (!prev?.rows) return prev;
        const nextRows = prev.rows.map((r: any) => (updates[r.slip_no] ? { ...r, ...updates[r.slip_no] } : r));
        const { pivot, grand_total } = recompute3plSummary(nextRows);
        return { ...prev, rows: nextRows, pivot, grand_total };
      });
      setEdits(prev => {
        const next = { ...prev };
        for (const slipNo of Object.keys(updates)) {
          next[slipNo] = { ...updates[slipNo], dirty: false };
        }
        return next;
      });
      onToast(t(`Đã lưu ${dirtySlipNos.length} dòng thay đổi!`, `Saved ${dirtySlipNos.length} changed rows!`));
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      setSavingAll(false);
    }
  };

  const deleteRow = async (slipNo: string) => {
    if (!confirm(t(`Xóa hóa đơn ${slipNo} khỏi bảng theo dõi giao hàng?`, `Delete slip ${slipNo} from tracking table?`))) return;
    try {
      await apiSend(`/api/delivery-tracking/${encodeURIComponent(slipNo)}`, 'DELETE');
      setData((prev: any) => {
        if (!prev?.rows) return prev;
        const nextRows = prev.rows.filter((r: any) => r.slip_no !== slipNo);
        const { pivot, grand_total } = recompute3plSummary(nextRows);
        return { ...prev, rows: nextRows, pivot, grand_total };
      });
      setEdits(prev => {
        const next = { ...prev };
        delete next[slipNo];
        return next;
      });
      onToast(t(`Đã xóa đơn ${slipNo}`, `Deleted slip ${slipNo}`));
    } catch (e: any) {
      onToast(e.message, 'err');
    }
  };

  const pushToDispatch = async (slipNo: string) => {
    setPushingSlip(slipNo);
    try {
      const res = await apiSend(`/api/delivery-tracking/${encodeURIComponent(slipNo)}/push-to-order`, 'POST', {});
      if (res.existed) {
        onToast(`Hóa đơn ${slipNo} đã có bên Điều phối (${res.status}) — Đang mở Biên bản / Phiếu giao hàng!`);
      } else {
        onToast(`Đã đẩy ${slipNo} sang Điều phối (${res.items_created || 0} dòng SP) — Đang mở Biên bản / Phiếu giao hàng!`);
      }
      onOrderSynced?.();
      if (onNavigate && res.order_id && !embedded) {
        if (res.existing_handover_id) {
          onNavigate('orders', { subTab: 'handovers', openHandoverId: res.existing_handover_id });
        } else {
          onNavigate('orders', {
            subTab: 'handovers',
            openOrCreateHandoverForOrderId: res.order_id,
            preferredDocType: res.require_install ? 'BM-01' : 'BM-05',
          });
        }
        return;
      }
      await load(month, true, { silent: true });
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      setPushingSlip(null);
    }
  };

  const searchPosSlip = async (val: string) => {
    setPosQuery(val);
    setNewSlip(prev => ({ ...prev, slip_no: val }));
    if (val.trim().length < 3) { setPosMatches([]); return; }
    try {
      setPosMatches(await apiGet(`/api/delivery-tracking/lookup-pos?q=${encodeURIComponent(val)}`));
    } catch { /* ignore */ }
  };

  const pickPosSlip = (p: any) => {
    setNewSlip(prev => ({
      ...prev,
      slip_no: p.slip_no,
      sales_month: p.sales_month || prev.sales_month,
      sales_day: p.sales_day || prev.sales_day,
      delivery_cust_pay: p.delivery_cust_pay || 0,
      install_cust_pay: p.install_cust_pay || 0,
      net_sales_excl_tax: p.net_sales_excl_tax || 0,
      items_summary: p.items_summary || '',
    }));
    setPosQuery(p.slip_no);
    setPosMatches([]);
  };

  const submitManualSlip = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiSend('/api/delivery-tracking', 'POST', newSlip);
      onToast(`Đã thêm hóa đơn ${newSlip.slip_no}${res.matched_pos ? ' (khớp doanh thu POS tự động)' : ''}!`);
      setShowAdd(false);
      setPosQuery('');
      await load(month, true, { silent: true });
    } catch (err: any) {
      onToast(err.message, 'err');
    }
  };

  const quickAcceptSuggestion = async (s: { master_slip_no: string; child_slip_no: string }) => {
    const key = `${s.master_slip_no}<-${s.child_slip_no}`;
    setQuickMergingKey(key);
    try {
      await apiSend('/api/delivery-tracking/merge', 'POST', {
        master_slip_no: s.master_slip_no,
        child_slip_nos: [s.child_slip_no],
        also_merge_orders: true,
      });
      onToast(`Đã gộp bill ${s.child_slip_no} vào đơn chính ${s.master_slip_no}!`);
      await load(month, true, { silent: true });
      onOrderSynced?.();
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      setQuickMergingKey(null);
    }
  };

  const filteredRows = useMemo(() => (data?.rows || []).filter((r: any) => {
    if (onlyTariffAlerts && r.tariff_flag !== 'over_15') return false;
    if (!effectiveSearchQ.trim()) return true;
    const q = effectiveSearchQ.trim().toLowerCase();
    return (
      String(r.slip_no).toLowerCase().includes(q) ||
      String(r.carrier_3pl || '').toLowerCase().includes(q) ||
      String(r.items_summary || '').toLowerCase().includes(q) ||
      pSummary(r.items_summary || '').toLowerCase().includes(q) ||
      String(r.note || '').toLowerCase().includes(q) ||
      String(r.linked_customer_name || '').toLowerCase().includes(q) ||
      (r.merged_slips || []).some((m: any) => String(m.slip_no).toLowerCase().includes(q))
    );
  }), [data?.rows, effectiveSearchQ, onlyTariffAlerts]);

  // Auto-expand to ALL months when typing an invoice number not found in the active month
  useEffect(() => {
    const q = effectiveSearchQ.trim();
    if (!q) {
      autoExpandedQueryRef.current = '';
      return;
    }
    if (!loading && data && filteredRows.length === 0 && month !== 'ALL' && /^\d{6,}$/.test(q) && autoExpandedQueryRef.current !== q) {
      autoExpandedQueryRef.current = q;
      setMonth('ALL');
    }
  }, [effectiveSearchQ, loading, data, filteredRows.length, month]);

  const chartData = useMemo(() => (data?.pivot || [])
    .filter((p: any) => p.sum_fee > 0 || p.sum_delivery_cust > 0)
    .map((p: any) => ({
      name: p.carrier_3pl,
      fee: Math.round(p.sum_fee / 1000),
      cust: Math.round(p.sum_delivery_cust / 1000),
    })), [data?.pivot]);

  const gt = data?.grand_total || { slip_count: 0, sum_fee: 0, sum_delivery_cust: 0, sum_install_cust: 0, sum_net_sales: 0, fee_to_sales_pct: 0, net_ship_gap: 0 };

  const periodLabel = month === 'ALL'
    ? t('Tất cả', 'All')
    : month === '3M'
      ? t('3 tháng gần nhất', 'Last 3M')
      : month === '6M'
        ? t('6 tháng gần nhất', 'Last 6M')
        : month === '1Y'
          ? t('1 năm gần nhất', 'Last 1Y')
          : fmtMonth(month);
  const isRangeToken = month === 'ALL' || month === '3M' || month === '6M' || month === '1Y';

  return (
    <div className={embedded ? 'space-y-4' : 'space-y-6'}>
          {/* Header */}
          <div className={`flex flex-col lg:flex-row lg:items-center justify-between gap-3 ${embedded ? 'bg-[#FAF7F2] border border-[#E6DDD1] rounded-xl p-3' : ''}`}>
            <div>
              {embedded ? (
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-bold text-[#3B281A] flex items-center gap-1.5">
                    <BarChart3 className="w-4 h-4 text-[#2D7A8C]" />
                    {t('Báo cáo & Đối soát 3PL (POS)', '3PL Delivery Tracking (POS)')}
                    <span className="px-2 py-0.5 rounded-full bg-white border border-[#D6BCA5] text-[11px] font-bold text-[#224B85]">
                      {filteredRows.length} {t('hóa đơn', 'slips')}
                    </span>
                  </h2>
                  <button
                    type="button"
                    onClick={() => setShowPivotSummary(v => !v)}
                    className="px-2.5 py-1 rounded-lg bg-white border border-[#D6BCA5] text-[11px] font-semibold text-[#3B281A] hover:bg-[#F8F4EC] inline-flex items-center gap-1 cursor-pointer"
                  >
                    {showPivotSummary ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                    {showPivotSummary ? t('Ẩn KPI & Pivot 3PL', 'Hide KPI & Pivot') : t('Xem KPI & Pivot 3PL', 'Show KPI & Pivot')}
                  </button>
                </div>
              ) : (
                <>
                  <h1 className="text-2xl font-bold text-[#3B281A]">{t('Theo Dõi Giao Hàng 3PL (Từ POS Transaction Detail)', '3PL Delivery Tracking (From POS Transaction Detail)')}</h1>
                  <p className="text-xs text-[#6e5543] mt-0.5">
                    {t(
                      'Thay thế hoàn toàn Google Sheets: tự tách Phí giao/lắp & Net Sales (Tax excl.) từ POS, điền 3PL & Fee trực tiếp và xuất bảng Pivot. (Nạp CSV tại Dashboard)',
                      'Replaces Google Sheets: auto-splits delivery/install fees & Net Sales (Tax excl.) from POS, inline 3PL & Fee entry, and Pivot export. (Upload CSV on Dashboard)'
                    )}
                  </p>
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* Quick Multi-Period Selector: 3M / 6M / 1Y / ALL */}
              <div className="inline-flex rounded-lg border border-[#D6BCA5] bg-[#FAF7F2] p-0.5 text-xs">
                {([
                  ['3M', t('3 Tháng', '3M')],
                  ['6M', t('6 Tháng', '6M')],
                  ['1Y', t('1 Năm', '1Y')],
                  ['ALL', t('Tất cả', 'All')],
                ] as const).map(([val, lbl]) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => setMonth(val)}
                    className={`px-2.5 py-1.5 rounded-md font-bold cursor-pointer transition-colors ${
                      month === val ? 'bg-[#3B281A] text-white' : 'text-[#3B281A] hover:bg-[#EFE7DC]'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>

              <select
                value={isRangeToken ? '' : (month === 'LATEST' ? (data?.month || '') : month)}
                onChange={e => e.target.value && setMonth(e.target.value)}
                className={`px-3 py-2 rounded-lg border text-xs font-bold ${
                  !isRangeToken ? 'border-[#3B281A] bg-white text-[#3B281A]' : 'border-[#D6BCA5] bg-[#FAF7F2] text-[#6e5543]'
                }`}
              >
                <option value="" disabled>{t('-- Chọn từng tháng --', '-- Single Month --')}</option>
                {(data?.available_months || []).map((m: string) => (
                  <option key={m} value={m}>{fmtMonth(m)}</option>
                ))}
              </select>

              {canCreate && (
                <>
                  <button
                    onClick={() => setMergeModal({ open: true, masterKey: null, childKeys: [] })}
                    className="px-3 py-2 rounded-lg border border-purple-700 text-purple-900 bg-purple-50 text-xs font-semibold flex items-center gap-1 hover:bg-purple-100 cursor-pointer"
                    title={t('Gộp bill thu phí ship / bill mua thêm giao chung 1 chuyến', 'Merge shipping-fee slips / add-on orders onto one trip')}
                  >
                    <GitMerge className="w-4 h-4" /> {t('Gộp đơn', 'Merge Slips')}
                  </button>

                  <button
                    onClick={() => { setNewSlip({ ...newSlip, sales_month: isRangeToken ? (data?.available_months?.[0] || '2026-11') : month }); setShowAdd(true); }}
                    className="px-3 py-2 rounded-lg border border-[#3B281A] text-[#3B281A] bg-white text-xs font-semibold flex items-center gap-1 hover:bg-[#F8F4EC] cursor-pointer"
                  >
                    <Plus className="w-4 h-4" /> {t('Thêm đơn Freeship', 'Add Freeship Order')}
                  </button>
                </>
              )}

              {canExport && (
                <button
                  disabled={exporting || loading}
                  onClick={async () => {
                    setExporting(true);
                    try {
                      const m = data?.month || month;
                      await apiDownload(`/api/delivery-tracking/export?month=${encodeURIComponent(m)}`, `Benom_3PL_Delivery_Report_${m}.xlsx`);
                      onToast(t(`Đã xuất Excel Báo cáo 3PL (${periodLabel})!`, `Exported 3PL Excel Report (${periodLabel})!`));
                    } catch (e: any) {
                      onToast(e.message, 'err');
                    } finally {
                      setExporting(false);
                    }
                  }}
                  className="px-3.5 py-2 rounded-lg bg-[#234E36] text-white text-xs font-semibold flex items-center gap-1.5 hover:bg-[#1b3d2a] cursor-pointer disabled:opacity-60"
                >
                  <Download className="w-4 h-4" /> {exporting ? t('Đang xuất...', 'Exporting...') : t('Xuất Excel Pivot', 'Export Pivot Excel')}
                </button>
              )}
            </div>
          </div>

          {loading || !data ? (
            <div className="p-8 text-center text-[#6e5543] text-sm">{t('Đang tải báo cáo giao hàng 3PL...', 'Loading 3PL delivery report...')}</div>
          ) : (
        <>
          {showPivotSummary && (
          <>
          {/* KPI Summary */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white rounded-xl p-4 border border-[#E6DDD1]">
              <div className="text-xs text-[#6e5543] font-medium">
                {t('Tổng Đơn Giao', 'Total Shipments')} ({periodLabel})
              </div>
              {isRangeToken && Array.isArray(data?.selected_months) && data.selected_months.length > 0 && (
                <div className="text-[10px] text-[#224B85] font-medium mt-0.5">
                  {fmtMonth(data.selected_months[0])} – {fmtMonth(data.selected_months[data.selected_months.length - 1])} ({data.selected_months.length} {t('tháng', 'mos')})
                </div>
              )}
              <div className="text-2xl font-bold text-[#3B281A] mt-1.5">{gt.slip_count} {t('đơn', 'orders')}</div>
              <div className="text-[11px] text-[#6e5543] mt-1">{t('Theo hóa đơn POS (No Slip.)', 'By POS Invoice (Slip No.)')}</div>
            </div>
            <div className="bg-white rounded-xl p-4 border border-[#E6DDD1]">
              <div className="text-xs text-[#6e5543] font-medium">{t('SUM of Fee (Thực chi 3PL)', 'SUM of 3PL Fee (Actual)')}</div>
              <div className="text-2xl font-bold text-[#9A2B26] mt-1.5">{fmtVnd(gt.sum_fee)}</div>
              <div className="text-[11px] font-semibold text-[#3B281A] mt-1">
                {t('Tỷ lệ Fee / Net Sales:', 'Fee / Net Sales Ratio:')} <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900">{gt.fee_to_sales_pct}%</span>
              </div>
            </div>
            <div className="bg-white rounded-xl p-4 border border-[#E6DDD1]">
              <div className="text-xs text-[#6e5543] font-medium">{t('Khách Thanh Toán (Giao + Lắp)', 'Customer Paid (Deliv. + Install)')}</div>
              <div className="text-2xl font-bold text-[#234E36] mt-1.5">{fmtVnd(gt.sum_delivery_cust + gt.sum_install_cust)}</div>
              <div className="text-[11px] text-[#6e5543] mt-1">
                {t('Giao:', 'Deliv.:')} {fmtVnd(gt.sum_delivery_cust)} • {t('Lắp:', 'Install:')} {fmtVnd(gt.sum_install_cust)}
              </div>
            </div>
            <div className="bg-white rounded-xl p-4 border border-[#E6DDD1]">
              <div className="text-xs text-[#6e5543] font-medium">SUM of Net Sales (Tax excl.)</div>
              <div className="text-2xl font-bold text-[#224B85] mt-1.5">{fmtVnd(gt.sum_net_sales)}</div>
              <div className={`text-[11px] mt-1 font-semibold ${gt.net_ship_gap >= 0 ? 'text-[#234E36]' : 'text-[#9A2B26]'}`}>
                {t('Bù lỗ / Dư ship:', 'Shipping Net Gap:')} {gt.net_ship_gap >= 0 ? '+' : ''}{fmtVnd(gt.net_ship_gap)}
              </div>
            </div>
          </div>

          {/* Pivot Table + Chart */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            <div className="lg:col-span-2 bg-white rounded-xl border border-[#E6DDD1] overflow-hidden">
              <div className="px-4 py-3 bg-[#F8F4EC] border-b border-[#E6DDD1] flex items-center justify-between">
                <span className="font-bold text-sm text-[#3B281A] flex items-center gap-1.5">
                  <BarChart3 className="w-4 h-4 text-[#3B281A]" /> {t('Bảng Tổng Hợp Pivot Theo Đơn Vị 3PL', '3PL Carrier Pivot Summary')}
                </span>
                <span className="text-[11px] text-[#6e5543]">{t('Tự động cập nhật khi bạn sửa Fee / 3PL bên dưới', 'Auto-updates when you edit Fee / 3PL below')}</span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead>
                    <tr className="bg-[#FAF7F2] border-b border-[#E6DDD1] text-[#6e5543]">
                      <th className="py-2.5 px-3">3PL</th>
                      <th className="py-2.5 px-2 text-center">{t('Số đơn', 'Slips')}</th>
                      <th className="py-2.5 px-3 text-right">SUM of Fee</th>
                      <th className="py-2.5 px-3 text-right">Delivery Cust.</th>
                      <th className="py-2.5 px-3 text-right">Install Cust.</th>
                      <th className="py-2.5 px-3 text-right">Net Sales (Excl.)</th>
                      <th className="py-2.5 px-3 text-right">% Fee/Sales</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F0E9DF]">
                    {data.pivot.map((p: any) => (
                      <tr key={p.carrier_3pl} className="hover:bg-[#FAF7F2]">
                        <td className="py-2.5 px-3 font-bold text-[#3B281A]">{tr(p.carrier_3pl)}</td>
                        <td className="py-2.5 px-2 text-center font-semibold">{p.slip_count}</td>
                        <td className="py-2.5 px-3 text-right font-semibold text-[#9A2B26]">{fmtVnd(p.sum_fee)}</td>
                        <td className="py-2.5 px-3 text-right text-[#234E36]">{fmtVnd(p.sum_delivery_cust)}</td>
                        <td className="py-2.5 px-3 text-right">{fmtVnd(p.sum_install_cust)}</td>
                        <td className="py-2.5 px-3 text-right font-medium">{fmtVnd(p.sum_net_sales)}</td>
                        <td className="py-2.5 px-3 text-right font-bold">
                          <span className={`px-1.5 py-0.5 rounded text-[11px] ${p.fee_to_sales_pct > 5 ? 'bg-red-50 text-[#9A2B26]' : 'bg-emerald-50 text-[#234E36]'}`}>
                            {p.fee_to_sales_pct}%
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="bg-[#3B281A] text-[#F8F4EC] font-bold">
                      <td className="py-2.5 px-3">Grand Total</td>
                      <td className="py-2.5 px-2 text-center">{gt.slip_count}</td>
                      <td className="py-2.5 px-3 text-right">{fmtVnd(gt.sum_fee)}</td>
                      <td className="py-2.5 px-3 text-right">{fmtVnd(gt.sum_delivery_cust)}</td>
                      <td className="py-2.5 px-3 text-right">{fmtVnd(gt.sum_install_cust)}</td>
                      <td className="py-2.5 px-3 text-right">{fmtVnd(gt.sum_net_sales)}</td>
                      <td className="py-2.5 px-3 text-right">{gt.fee_to_sales_pct}%</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>

            <Suspense fallback={<div className="bg-white rounded-xl p-6 border border-[#E6DDD1] text-xs text-[#6e5543] flex items-center justify-center">{t('Đang tải biểu đồ...', 'Loading chart...')}</div>}>
              <Delivery3plChart chartData={chartData} />
            </Suspense>
          </div>
          </>
          )}

          {/* Smart Auto-Detected Merge Suggestions */}
          {canEdit && Array.isArray(data.merge_suggestions) && data.merge_suggestions.length > 0 && (
            <div className="bg-purple-50/70 rounded-xl border border-purple-200 p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-bold text-xs text-purple-950 flex items-center gap-1.5">
                  <Sparkles className="w-4 h-4 text-purple-700" />
                  {t('Gợi ý gộp đơn tự động', 'Smart Auto Merge Suggestions')} ({data.merge_suggestions.length})
                </div>
                <span className="text-[11px] text-purple-800">{t('Gộp để cộng dồn phí ship/lắp vào 1 chuyến duy nhất (có thể tách lại bất cứ lúc nào)', 'Merge to roll shipping/install fees into 1 trip (can be unmerged anytime)')}</span>
              </div>
              <div className="space-y-1.5">
                {data.merge_suggestions.slice(0, 6).map((s: any) => {
                  const sKey = `${s.master_slip_no}<-${s.child_slip_no}`;
                  return (
                    <div key={sKey} className="bg-white rounded-lg border border-purple-200/80 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="min-w-0 flex-1">
                        <span className="font-mono font-bold text-purple-900">{s.child_slip_no}</span>
                        <span className="mx-1.5 text-[#6e5543]">→ {t('gộp vào', 'merge into')} →</span>
                        <span className="font-mono font-bold text-[#3B281A]">{s.master_slip_no}</span>
                        <span className="ml-2 text-[11px] text-[#6e5543]">({s.reason})</span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => setMergeModal({ open: true, masterKey: s.master_slip_no, childKeys: [s.child_slip_no] })}
                          className="px-2.5 py-1 rounded-lg border border-purple-300 text-purple-900 text-[11px] font-semibold hover:bg-purple-50 cursor-pointer"
                        >
                          {t('Xem trước', 'Preview')}
                        </button>
                        <button
                          type="button"
                          disabled={quickMergingKey === sKey}
                          onClick={() => quickAcceptSuggestion(s)}
                          className="px-2.5 py-1 rounded-lg bg-purple-700 text-white text-[11px] font-semibold hover:bg-purple-800 cursor-pointer inline-flex items-center gap-1 disabled:opacity-50"
                        >
                          <GitMerge className="w-3 h-3" /> {quickMergingKey === sKey ? t('Đang gộp...', 'Merging...') : t('Gộp ngay', 'Merge Now')}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Inline-Editable Slip Detail Table */}
          <div className="bg-white rounded-xl border border-[#E6DDD1] overflow-hidden">
            <div className="p-4 bg-[#F8F4EC] border-b border-[#E6DDD1] flex flex-wrap items-center justify-between gap-3">
              <div className="font-bold text-sm text-[#3B281A] flex items-center gap-1.5">
                <Truck className="w-4 h-4" /> {t('Chi Tiết Từng Hóa Đơn Giao Hàng', 'Delivery Slip Breakdown')} ({filteredRows.length})
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {canUpdate && dirtySlipNos.length > 0 && (
                  <button
                    type="button"
                    disabled={savingAll}
                    onClick={saveAllDirty}
                    className="px-3 py-1.5 rounded-lg bg-[#234E36] text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-[#1b3d2a] cursor-pointer disabled:opacity-60 shadow-sm"
                  >
                    <Check className="w-3.5 h-3.5" />
                    {savingAll
                      ? t('Đang lưu...', 'Saving...')
                      : t(`Lưu tất cả thay đổi (${dirtySlipNos.length})`, `Save all changes (${dirtySlipNos.length})`)}
                  </button>
                )}
                {Number(data?.tariff_alerts_summary?.flagged_count || 0) > 0 && (
                  <button
                    type="button"
                    onClick={() => setOnlyTariffAlerts(v => !v)}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-bold border inline-flex items-center gap-1 cursor-pointer transition-colors ${
                      onlyTariffAlerts
                        ? 'bg-[#9A2B26] text-white border-[#9A2B26]'
                        : 'bg-red-50 text-[#9A2B26] border-red-300 hover:bg-red-100'
                    }`}
                    title={t(
                      `Cờ cảnh báo cước 3PL vượt >15% biểu cước chuẩn (Tổng vượt: ${fmtVnd(data?.tariff_alerts_summary?.total_overrun_vnd || 0)})`,
                      `3PL fees exceeding standard tariff by >15% (Total overrun: ${fmtVnd(data?.tariff_alerts_summary?.total_overrun_vnd || 0)})`
                    )}
                  >
                    ⚠ {t('Lệch cước >15%', 'Fee >15% Alert')} ({data.tariff_alerts_summary.flagged_count})
                  </button>
                )}
                {!embedded && (
                  <div className="relative w-64">
                    <Search className="w-3.5 h-3.5 text-[#6e5543] absolute left-3 top-2.5" />
                    <input
                      value={searchQ}
                      onChange={e => setSearchQ(e.target.value)}
                      placeholder={t('Nhập mã hóa đơn, 3PL, sản phẩm...', 'Type Slip No., 3PL, product...')}
                      className="w-full pl-8 pr-7 py-1.5 rounded-lg border border-[#D6BCA5] bg-white text-xs"
                    />
                    {searchQ && (
                      <button type="button" onClick={() => setSearchQ('')} className="absolute right-2 top-2 text-[#6e5543] hover:text-[#3B281A] cursor-pointer">
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="bg-[#FAF7F2] border-b border-[#E6DDD1] text-[#6e5543]">
                    <th className="py-2.5 px-3">{t('No Slip. / Ngày', 'Slip No. / Date')}</th>
                    <th className="py-2.5 px-2 text-right">Delivery Cust.</th>
                    <th className="py-2.5 px-2 text-right">Install Cust.</th>
                    <th className="py-2.5 px-2 text-right">Net Sales (Excl.)</th>
                    <th className="py-2.5 px-2">3PL</th>
                    <th className="py-2.5 px-2">Fee (3PL)</th>
                    <th className="py-2.5 px-2">Area</th>
                    <th className="py-2.5 px-2">Note</th>
                    <th className="py-2.5 px-2 text-center">{t('Điều phối', 'Dispatch')}</th>
                    {(canUpdate || canDelete) && <th className="py-2.5 px-2 text-center">{t('Lưu', 'Save')}</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F0E9DF]">
                  {filteredRows.length === 0 && (
                    <tr>
                      <td colSpan={10} className="py-8 px-4 text-center text-xs text-[#6e5543]">
                        <div>{t('Không tìm thấy hóa đơn 3PL nào khớp điều kiện.', 'No matching 3PL slips found.')}</div>
                        {effectiveSearchQ.trim() && month !== 'ALL' && (
                          <button
                            type="button"
                            onClick={() => setMonth('ALL')}
                            className="mt-2 px-3 py-1.5 rounded-lg bg-[#224B85] text-white text-xs font-semibold hover:bg-[#193966] cursor-pointer"
                          >
                            {t(`Tìm "${effectiveSearchQ.trim()}" trên Tất cả các tháng`, `Search "${effectiveSearchQ.trim()}" across All Months`)}
                          </button>
                        )}
                      </td>
                    </tr>
                  )}
                  {filteredRows.slice(0, visibleLimit).map((r: any) => {
                    const ed = edits[r.slip_no] || { carrier_3pl: r.carrier_3pl, fee_3pl: r.fee_3pl, area: r.area, note: r.note, dirty: false };
                    return (
                      <tr key={r.slip_no} className={`hover:bg-[#FAF7F2] ${ed.dirty ? 'bg-amber-50/40' : ''}`}>
                        <td className="py-2 px-3 max-w-[240px]">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setDetailSlipNo(r.slip_no)}
                              className="font-mono font-bold text-[#224B85] hover:text-[#3B281A] hover:underline cursor-pointer text-left inline-flex items-center gap-1"
                              title="Nhấn để xem thông tin chi tiết đơn hàng"
                            >
                              {r.slip_no}
                              <ArrowUpRight className="w-3 h-3 opacity-70 shrink-0" />
                            </button>
                            {Array.isArray(r.merged_slips) && r.merged_slips.length > 0 && (
                              <button
                                type="button"
                                onClick={() => setDetailSlipNo(r.slip_no)}
                                className="px-1.5 py-0.5 rounded-full bg-purple-100 text-purple-900 text-[10px] font-bold inline-flex items-center gap-0.5 hover:bg-purple-200 cursor-pointer"
                                title={`Đã gộp: ${r.merged_slips.map((m: any) => m.slip_no).join(', ')} — Nhấn để xem hoặc tách`}
                              >
                                <GitMerge className="w-2.5 h-2.5" /> +{r.merged_slips.length}
                              </button>
                            )}
                          </div>
                          <div className="text-[10px] text-[#6e5543]">
                            {r.sales_day}
                            {r.linked_customer_name && !/^Khách POS\s/i.test(r.linked_customer_name) ? ` • ${r.linked_customer_name}` : ''}
                          </div>
                          {r.items_summary && <div className="text-[10px] text-[#6e5543] truncate" title={pSummary(r.items_summary)}>{pSummary(r.items_summary)}</div>}
                        </td>
                        <td className="py-2 px-2 text-right whitespace-nowrap text-[#234E36] font-medium">{fmtVnd(r.delivery_cust_pay)}</td>
                        <td className="py-2 px-2 text-right whitespace-nowrap">{fmtVnd(r.install_cust_pay)}</td>
                        <td className="py-2 px-2 text-right whitespace-nowrap font-semibold text-[#3B281A]">{fmtVnd(r.net_sales_excl_tax)}</td>
                        <td className="py-2 px-2">
                          {canEdit ? (
                            <select
                              value={ed.carrier_3pl}
                              onChange={e => setField(r.slip_no, 'carrier_3pl', e.target.value)}
                              className="px-2 py-1 rounded border border-[#D6BCA5] bg-white text-xs font-medium"
                            >
                              {CARRIERS.map(c => <option key={c} value={c}>{c || '— Chọn 3PL —'}</option>)}
                            </select>
                          ) : (
                            <span className="font-medium text-[#3B281A]">{r.carrier_3pl || '—'}</span>
                          )}
                        </td>
                        <td className="py-2 px-2">
                          {canEdit ? (
                            <NumberInput
                              min={0}
                              value={ed.fee_3pl}
                              onChange={v => setField(r.slip_no, 'fee_3pl', v)}
                              onKeyDown={e => e.key === 'Enter' && saveRow(r.slip_no)}
                              className={`w-28 px-2 py-1 rounded border bg-white text-right font-semibold text-[#9A2B26] ${r.tariff_flag === 'over_15' ? 'border-[#9A2B26] bg-red-50/60' : 'border-[#D6BCA5]'}`}
                            />
                          ) : (
                            <span className="font-semibold text-[#9A2B26]">{fmtVnd(r.fee_3pl)}</span>
                          )}
                          {r.tariff_flag === 'over_15' && (
                            <div
                              className="mt-1 inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-red-100 text-[#9A2B26] text-[10px] font-bold"
                              title={`${r.tariff_basis}: chuẩn ${fmtVnd(r.expected_fee_3pl)} → lệch +${fmtVnd(r.tariff_variance_vnd)} (+${r.tariff_variance_pct}%)`}
                            >
                              ⚠ +{r.tariff_variance_pct}% {t('vs chuẩn', 'vs std')} ({fmtVnd(r.expected_fee_3pl)})
                            </div>
                          )}
                        </td>
                        <td className="py-2 px-2">
                          {canEdit ? (
                            <input
                              value={ed.area}
                              onChange={e => setField(r.slip_no, 'area', e.target.value)}
                              onKeyDown={e => e.key === 'Enter' && saveRow(r.slip_no)}
                              className="w-20 px-2 py-1 rounded border border-[#D6BCA5] bg-white"
                            />
                          ) : (
                            <span>{r.area || '—'}</span>
                          )}
                        </td>
                        <td className="py-2 px-2">
                          {canEdit ? (
                            <input
                              value={ed.note}
                              onChange={e => setField(r.slip_no, 'note', e.target.value)}
                              onKeyDown={e => e.key === 'Enter' && saveRow(r.slip_no)}
                              placeholder={t('Ghi chú...', 'Note...')}
                              className="w-28 px-2 py-1 rounded border border-[#D6BCA5] bg-white"
                            />
                          ) : (
                            <span className="text-[#6e5543]">{r.note || '—'}</span>
                          )}
                        </td>
                        <td className="py-2 px-2 text-center whitespace-nowrap">
                          {r.linked_order_id ? (
                            <button
                              type="button"
                              onClick={() =>
                                onNavigate?.('orders', {
                                  subTab: 'handovers',
                                  openOrCreateHandoverForOrderId: r.linked_order_id,
                                  preferredDocType: r.linked_require_install ? 'BM-01' : 'BM-05',
                                })
                              }
                              className="px-2 py-1 rounded-full bg-emerald-50 text-[#234E36] text-[10px] font-bold hover:bg-emerald-100 cursor-pointer inline-flex items-center gap-0.5"
                              title={t('Mở popup Biên bản / Phiếu giao hàng (BM-01/BM-05)', 'Open Handover / Delivery Note popup (BM-01/BM-05)')}
                            >
                              ✓ {r.linked_order_status ? tr(r.linked_order_status) : t('Đã ĐP', 'Dispatched')} <ArrowUpRight className="w-3 h-3" />
                            </button>
                          ) : (canCreate || canUpdate) ? (
                            <button
                              type="button"
                              disabled={pushingSlip === r.slip_no}
                              onClick={() => pushToDispatch(r.slip_no)}
                              className="px-2 py-1 rounded-lg bg-[#224B85] text-white text-[10px] font-semibold hover:bg-[#1a3a68] cursor-pointer disabled:opacity-60"
                              title={t('Tạo đơn giao/lắp bên Điều phối & tự đồng bộ 3PL', 'Create dispatch order & auto-sync 3PL')}
                            >
                              {pushingSlip === r.slip_no ? '...' : t('+ Đẩy ĐP', '+ Dispatch')}
                            </button>
                          ) : (
                            <span className="text-[10px] text-[#6e5543]">—</span>
                          )}
                        </td>
                        {(canUpdate || canDelete) && (
                          <td className="py-2 px-2 text-center whitespace-nowrap space-x-1">
                            {canUpdate && (
                              <button
                                type="button"
                                disabled={savingSlip === r.slip_no}
                                onClick={() => saveRow(r.slip_no)}
                                className={`p-1.5 rounded-lg cursor-pointer disabled:opacity-50 ${ed.dirty ? 'bg-[#234E36] text-white shadow-sm' : 'bg-[#F8F4EC] text-[#3B281A] hover:bg-[#EFE7DC]'}`}
                                title={t('Lưu dòng này (không tải lại trang)', 'Save row (no page reload)')}
                              >
                                <Check className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {canDelete && (
                              <button
                                type="button"
                                onClick={() => deleteRow(r.slip_no)}
                                className="p-1.5 rounded-lg bg-red-50 text-[#9A2B26] hover:bg-red-100 cursor-pointer"
                                title={t('Xóa khỏi bảng theo dõi', 'Delete from tracking table')}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {filteredRows.length > visibleLimit && (
              <div className="p-3 bg-[#FAF7F2] border-t border-[#E6DDD1] flex items-center justify-between text-xs">
                <span className="text-[#6e5543]">{t('Đang hiển thị', 'Showing')} <strong>{visibleLimit}</strong> / {filteredRows.length} {t('hóa đơn', 'slips')}</span>
                <button
                  type="button"
                  onClick={() => setVisibleLimit(v => v + 50)}
                  className="px-4 py-1.5 rounded-lg bg-[#3B281A] text-white font-semibold hover:bg-[#563C28] cursor-pointer"
                >
                  {t('Hiển thị thêm', 'Show more')} {Math.min(50, filteredRows.length - visibleLimit)} {t('hóa đơn', 'slips')}
                </button>
              </div>
            )}
          </div>
            </>
          )}

      {/* Slip No. Detail Pop-up Modal (lazy-loaded on-demand only when clicked) */}
      {detailSlipNo && (
        <Suspense fallback={null}>
          <SlipDetailModal
            slipNo={detailSlipNo}
            canEdit={canEdit}
            onClose={() => setDetailSlipNo(null)}
            onPushToDispatch={pushToDispatch}
            onChanged={() => load(month, true)}
            onNavigate={onNavigate}
            onToast={onToast}
          />
        </Suspense>
      )}

      {/* Merge Slips Modal (lazy-loaded on-demand) */}
      {mergeModal.open && (
        <Suspense fallback={null}>
          <MergeModal
            mode="3pl"
            rows={data?.rows || []}
            initialMasterKey={mergeModal.masterKey}
            initialChildKeys={mergeModal.childKeys}
            onClose={() => setMergeModal({ open: false })}
            onMerged={() => { load(month, true); onOrderSynced?.(); }}
            onToast={onToast}
          />
        </Suspense>
      )}

      {/* Add Freeship / Manual Slip Modal */}
      {showAdd && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-3">
          <form onSubmit={submitManualSlip} className="bg-white rounded-2xl shadow-2xl w-full max-w-lg overflow-hidden border border-[#E6DDD1]">
            <div className="px-5 py-3.5 bg-[#3B281A] text-[#F8F4EC] flex items-center justify-between">
              <div className="font-bold text-sm">{t('Thêm Hóa Đơn Giao Hàng (Freeship / Không quẹt mã phí ship)', 'Add Delivery Slip (Freeship / No POS Ship Fee SKU)')}</div>
              <button type="button" onClick={() => setShowAdd(false)} className="cursor-pointer"><X className="w-5 h-5" /></button>
            </div>
            <div className="p-5 space-y-3 text-xs">
              <div className="relative">
                <label className="font-semibold text-[#6e5543]">{t('Tìm & chọn No Slip. từ POS (tự điền Net Sales) *', 'Search & pick POS Slip No. (auto-fills Net Sales) *')}</label>
                <input
                  required
                  value={posQuery}
                  onChange={e => searchPosSlip(e.target.value)}
                  placeholder={t('Gõ số Slip No. (VD: 3001020004394) hoặc tên sản phẩm...', 'Enter Slip No. (e.g. 3001020004394) or product name...')}
                  className="w-full mt-1 px-3 py-2 border border-[#D6BCA5] rounded-lg"
                />
                {posMatches.length > 0 && (
                  <div className="absolute z-20 left-0 right-0 mt-1 bg-white border border-[#D6BCA5] rounded-lg shadow-lg max-h-44 overflow-y-auto">
                    {posMatches.map(p => (
                      <button
                        type="button"
                        key={p.slip_no}
                        onClick={() => pickPosSlip(p)}
                        className="w-full text-left px-3 py-2 hover:bg-[#F8F4EC] border-b border-[#F0E9DF] flex justify-between cursor-pointer"
                      >
                        <div>
                          <div className="font-mono font-bold text-[#3B281A]">{p.slip_no} ({p.sales_day})</div>
                          <div className="text-[10px] text-[#6e5543] truncate max-w-[260px]">{pSummary(p.items_summary)}</div>
                        </div>
                        <span className="font-semibold text-[#224B85]">{fmtVnd(p.net_sales_excl_tax)}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold text-[#6e5543]">{t('Đơn vị 3PL', '3PL Carrier')}</label>
                  <select value={newSlip.carrier_3pl} onChange={e => setNewSlip({ ...newSlip, carrier_3pl: e.target.value })} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg bg-white">
                    {CARRIERS.filter(Boolean).map(c => <option key={c} value={c}>{c}</option>)}
                  </select>
                </div>
                <div>
                  <label className="font-semibold text-[#6e5543]">{t('Fee 3PL thực chi (đ)', 'Actual 3PL Fee (VND)')}</label>
                  <NumberInput min={0} value={newSlip.fee_3pl} onChange={v => setNewSlip({ ...newSlip, fee_3pl: v })} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg text-right font-semibold" />
                </div>
                <div>
                  <label className="font-semibold text-[#6e5543]">{t('Khu vực (Area)', 'Area')}</label>
                  <input value={newSlip.area} onChange={e => setNewSlip({ ...newSlip, area: e.target.value })} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg" />
                </div>
                <div>
                  <label className="font-semibold text-[#6e5543]">Net Sales (Tax excl.)</label>
                  <NumberInput min={0} value={newSlip.net_sales_excl_tax} onChange={v => setNewSlip({ ...newSlip, net_sales_excl_tax: v })} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg text-right font-semibold" />
                </div>
                <div className="col-span-2">
                  <label className="font-semibold text-[#6e5543]">{t('Ghi chú (Note)', 'Note')}</label>
                  <input value={newSlip.note} onChange={e => setNewSlip({ ...newSlip, note: e.target.value })} placeholder={t('VD: Freeship đơn > 5tr, Replenish...', 'e.g. Freeship > 5M, Replenish...')} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg" />
                </div>
              </div>
            </div>
            <div className="px-5 py-3 bg-[#F8F4EC] border-t border-[#E6DDD1] flex justify-end gap-2">
              <button type="button" onClick={() => setShowAdd(false)} className="px-4 py-2 rounded-lg border border-[#D6BCA5] text-xs cursor-pointer">{t('Hủy', 'Cancel')}</button>
              <button type="submit" className="px-5 py-2 rounded-lg bg-[#3B281A] text-white text-xs font-semibold cursor-pointer">{t('Thêm vào bảng', 'Add to Table')}</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
