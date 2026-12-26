import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle, BarChart3, ChevronDown, ChevronUp, Clock, Download, Layers, Package, Search, Store, UploadCloud, Warehouse, X
} from 'lucide-react';
import {
  Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis
} from 'recharts';
import { apiDownload, apiGet, apiUpload, AuthUser, canDo, fmtMonth, fmtNum, fmtVnd, NavIntent } from '../api';
import { useI18n } from '../i18n';

const AgingPoHistoryModal = lazy(() => import('./AgingPoHistoryModal'));

interface Props {
  user: AuthUser;
  initialStore?: 'ALL' | '3001' | '9005';
  onToast: (msg: string, tone?: 'ok' | 'err') => void;
  onNavigate?: (tab: string, intent?: NavIntent) => void;
  agingIntent?: { search?: string; masterCategory?: string; productFamily?: string; nonce: number } | null;
  onConsumeAgingIntent?: () => void;
}

type ViewMode = 'summary' | 'master_category' | 'layer1' | 'category' | 'barcode';
type MetricMode = 'amt' | 'qty';
type SegmentFilter = 'ALL' | 'FURNITURE';
type BucketKey = 'ALL' | 'le3' | '4_6' | '7_12' | '13_24' | '25_36' | 'gt36';

const BUCKET_META = [
  { key: 'le3', label: '≤ 3M', color: '#15803D', bg: 'bg-emerald-50 border-emerald-200 text-emerald-900', activeBg: 'ring-2 ring-[#15803D] bg-emerald-100/80 border-[#15803D] text-emerald-950', textCls: 'text-[#15803D]' },
  { key: '4_6', label: '4–6M', color: '#0F766E', bg: 'bg-teal-50 border-teal-200 text-teal-900', activeBg: 'ring-2 ring-[#0F766E] bg-teal-100/80 border-[#0F766E] text-teal-950', textCls: 'text-[#0F766E]' },
  { key: '7_12', label: '7–12M', color: '#D97706', bg: 'bg-amber-50 border-amber-200 text-amber-800', activeBg: 'ring-2 ring-[#D97706] bg-amber-100/80 border-[#D97706] text-amber-950', textCls: 'text-amber-800' },
  { key: '13_24', label: '13–24M', color: '#EA580C', bg: 'bg-orange-50 border-orange-200 text-orange-800', activeBg: 'ring-2 ring-[#EA580C] bg-orange-100/80 border-[#EA580C] text-orange-950', textCls: 'text-orange-800' },
  { key: '25_36', label: '25–36M', color: '#B91C1C', bg: 'bg-red-50 border-red-200 text-[#9A2B26]', activeBg: 'ring-2 ring-[#B91C1C] bg-red-100/80 border-[#B91C1C] text-[#7F1D1D]', textCls: 'text-[#9A2B26]' },
  { key: 'gt36', label: '> 36M', color: '#7F1D1D', bg: 'bg-rose-100 border-rose-300 text-rose-900', activeBg: 'ring-2 ring-[#7F1D1D] bg-rose-200/80 border-[#7F1D1D] text-rose-950', textCls: 'text-rose-900' },
] as const;

function fmtShortYm(ym: string) {
  if (!ym || ym.length !== 6) return ym || '';
  return `T${ym.slice(4, 6)}/${ym.slice(2, 4)}`;
}

export default function AgingStockPanel({ user, initialStore = 'ALL', onToast, onNavigate, agingIntent, onConsumeAgingIntent }: Props) {
  const { t, pName } = useI18n();
  const canEdit = canDo(user, 'warehouse', 'export');

  const [storeFilter, setStoreFilter] = useState<'ALL' | '3001' | '9005'>(initialStore);
  const [month, setMonth] = useState<string>('');
  const [viewMode, setViewMode] = useState<ViewMode>('layer1');
  const [metric, setMetric] = useState<MetricMode>('amt');
  const [selectedLayer1, setSelectedLayer1] = useState<string>('ALL');
  const [selectedMasterCat, setSelectedMasterCat] = useState<string>('ALL');
  const [selectedProductFamily, setSelectedProductFamily] = useState<string>('ALL');
  const [productTypeFilter, setProductTypeFilter] = useState<string>('ALL');
  const [segmentFilter, setSegmentFilter] = useState<SegmentFilter>('ALL');
  const [selectedBucket, setSelectedBucket] = useState<BucketKey>('ALL');
  const [searchQ, setSearchQ] = useState('');
  const [visibleLimit, setVisibleLimit] = useState(50);
  const tableSectionRef = useRef<HTMLDivElement | null>(null);

  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [itemsLoaded, setItemsLoaded] = useState(false);
  const [loadingItems, setLoadingItems] = useState(false);
  const [showChart, setShowChart] = useState(true);
  const lastFetchedKeyRef = useRef('');
  const [importing, setImporting] = useState(false);
  const [importingPo, setImportingPo] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [selectedHistoryItem, setSelectedHistoryItem] = useState<any>(null);

  useEffect(() => {
    setStoreFilter(initialStore);
  }, [initialStore]);

  useEffect(() => {
    if (!agingIntent?.nonce) return;
    if (agingIntent.search !== undefined) setSearchQ(agingIntent.search);
    if (agingIntent.masterCategory) setSelectedMasterCat(agingIntent.masterCategory);
    if (agingIntent.productFamily) setSelectedProductFamily(agingIntent.productFamily);
    setViewMode('barcode');
    setVisibleLimit(50);
    onConsumeAgingIntent?.();
  }, [agingIntent?.nonce]);

  const load = async (m = month, st = storeFilter, force = false, opts?: { silent?: boolean }) => {
    const silent = Boolean(opts?.silent);
    const needItems = viewMode === 'barcode';
    const reqKey = `${m}:${st}`;
    if (!force && lastFetchedKeyRef.current === reqKey && (!needItems || itemsLoaded)) {
      return;
    }
    if (!silent) setLoading(true);
    try {
      const qs = new URLSearchParams({ store: st, include_items: needItems ? '1' : '0' });
      if (m) qs.set('month', m);
      const res = await apiGet(`/api/warehouse/aging-stock?${qs.toString()}`, { cacheMs: 35000, force });
      const resolvedM = res.report_month || m;
      lastFetchedKeyRef.current = `${resolvedM}:${st}`;
      setData(res);
      setItemsLoaded(needItems || Array.isArray(res.items));
      if (!m && res.report_month) setMonth(res.report_month);
      if (!silent) setVisibleLimit(50);
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      if (!silent) setLoading(false);
    }
  };

  const ensureBarcodeItems = async () => {
    if (itemsLoaded || loadingItems || loading) return;
    const m = data?.report_month || month;
    if (!m) return;
    setLoadingItems(true);
    try {
      const qs = new URLSearchParams({ store: storeFilter, month: m, include_items: '1' });
      const res = await apiGet(`/api/warehouse/aging-stock?${qs.toString()}`, { cacheMs: 35000 });
      setData((prev: any) => (prev ? { ...prev, items: res.items || [] } : res));
      setItemsLoaded(true);
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      setLoadingItems(false);
    }
  };

  useEffect(() => {
    load(month, storeFilter);
  }, [month, storeFilter]);

  useEffect(() => {
    if (viewMode === 'barcode' && data && !itemsLoaded) {
      ensureBarcodeItems();
    }
  }, [viewMode, itemsLoaded, Boolean(data)]);

  const handleImportCsv = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImporting(true);
    try {
      const url = `/api/warehouse/aging-stock/import${month ? `?month=${encodeURIComponent(month)}` : ''}`;
      const res = await apiUpload(url, file);
      onToast(t(
        `Đã nạp ${res.imported_rows} dòng Aging Stock (${res.store_code || 'Store'} • ${fmtMonth(res.report_month)})!`,
        `Imported ${res.imported_rows} Aging Stock rows (${res.store_code || 'Store'} • ${fmtMonth(res.report_month)})!`
      ));
      if (res.report_month) setMonth(res.report_month);
      await load(res.report_month || month, storeFilter, true, { silent: true });
    } catch (err: any) {
      onToast(err.message, 'err');
    } finally {
      setImporting(false);
    }
  };

  const handleImportPoReceipts = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImportingPo(true);
    try {
      const res = await apiUpload('/api/warehouse/purchase-receipts/import', file);
      onToast(t(
        `Đã nạp ${res.imported_rows} dòng PurchaseSlipDetail (${res.min_date} → ${res.max_date})!`,
        `Imported ${res.imported_rows} PurchaseSlipDetail rows (${res.min_date} → ${res.max_date})!`
      ));
      await load(month, storeFilter, true, { silent: true });
    } catch (err: any) {
      onToast(err.message, 'err');
    } finally {
      setImportingPo(false);
    }
  };

  const handleExport = async () => {
    setExporting(true);
    try {
      const m = data?.report_month || month;
      await apiDownload(
        `/api/warehouse/aging-stock/export?month=${encodeURIComponent(m)}&store=${encodeURIComponent(storeFilter)}`,
        `Benom_Aging_Stock_${storeFilter}_${m}.xlsx`
      );
      onToast(t(`Đã xuất Excel Aging Stock (${storeFilter} • ${fmtMonth(m)})!`, `Exported Aging Stock Excel (${storeFilter} • ${fmtMonth(m)})!`));
    } catch (err: any) {
      onToast(err.message, 'err');
    } finally {
      setExporting(false);
    }
  };

  const gt = data?.grand_total || {
    close_qty: 0, close_cst: 0, close_cst_m: 0,
    qty_le3: 0, qty_4_6: 0, qty_le6: 0, qty_7_12: 0, qty_13_24: 0, qty_25_36: 0, qty_gt36: 0,
    amt_le3_m: 0, amt_4_6_m: 0, amt_le6_m: 0, amt_7_12_m: 0, amt_13_24_m: 0, amt_25_36_m: 0, amt_gt36_m: 0,
    pct_le3: 0, pct_4_6: 0, pct_le6: 0, pct_7_12: 0, pct_13_24: 0, pct_25_36: 0, pct_gt36: 0,
  };

  const layerOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const r of (data?.by_layer1 || [])) {
      if (!map.has(r.layer1)) map.set(r.layer1, r.layer1_name);
    }
    return Array.from(map.entries()).sort((a, b) => Number(a[0]) - Number(b[0]));
  }, [data?.by_layer1]);

  const masterCatOptions = useMemo(() => {
    const set = new Set<string>();
    for (const r of (data?.by_master_category || [])) {
      if (r.master_category) set.add(r.master_category);
    }
    return Array.from(set).sort();
  }, [data?.by_master_category]);

  const productFamilyOptions = useMemo(() => {
    const set = new Set<string>();
    for (const r of (data?.by_product_family || [])) {
      if (selectedMasterCat !== 'ALL' && r.master_category !== selectedMasterCat) continue;
      if (r.product_family) set.add(r.product_family);
    }
    return Array.from(set).sort();
  }, [data?.by_product_family, selectedMasterCat]);

  const chartData = useMemo(() => {
    if (!data) return [];
    const src =
      viewMode === 'summary' ? (data.summary_by_store || []) :
      viewMode === 'master_category' ? (data.by_master_category || []).slice(0, 12) :
      (data.by_layer1 || []).slice(0, 12);
    return src.map((r: any) => ({
      name: viewMode === 'summary'
        ? (r.store_code === '9005' ? t('Kho 9005', 'WH 9005') : 'Store 3001')
        : viewMode === 'master_category'
          ? `${r.store_code} · ${r.master_category}`.slice(0, 26)
          : `${r.store_code} · L${r.layer1} ${r.layer1_name}`.slice(0, 26),
      le3: metric === 'amt' ? (r.amt_le3_m || 0) : (r.qty_le3 || 0),
      b4_6: metric === 'amt' ? (r.amt_4_6_m || 0) : (r.qty_4_6 || 0),
      b7_12: metric === 'amt' ? r.amt_7_12_m : r.qty_7_12,
      b13_24: metric === 'amt' ? r.amt_13_24_m : r.qty_13_24,
      b25_36: metric === 'amt' ? r.amt_25_36_m : r.qty_25_36,
      gt36: metric === 'amt' ? r.amt_gt36_m : r.qty_gt36,
    }));
  }, [data, viewMode, metric, t]);

  const filteredTableRows = useMemo(() => {
    if (!data) return [];
    const q = searchQ.trim().toLowerCase();
    const list =
      viewMode === 'summary' ? (data.summary_by_store || []) :
      viewMode === 'master_category' ? (data.by_master_category || []) :
      viewMode === 'layer1' ? (data.by_layer1 || []) :
      viewMode === 'category' ? (data.by_category || []) :
      (data.items || []);

    const out = list.filter((r: any) => {
      if (selectedLayer1 !== 'ALL' && String(r.layer1 || '') !== selectedLayer1 && viewMode !== 'summary' && viewMode !== 'master_category') return false;
      if (selectedMasterCat !== 'ALL' && (viewMode === 'master_category' || viewMode === 'barcode')) {
        if ((r.master_category || 'Chưa phân loại') !== selectedMasterCat) return false;
      }
      if (viewMode === 'barcode') {
        if (selectedProductFamily !== 'ALL' && (r.product_family || 'Chưa phân loại') !== selectedProductFamily) return false;
        if (productTypeFilter !== 'ALL' && (r.product_type || '') !== productTypeFilter) return false;
        if (segmentFilter === 'FURNITURE' && r.aging_segment !== 'FURNITURE') return false;
      }
      if (selectedBucket !== 'ALL' && viewMode !== 'summary') {
        const bQty = Number(r[`qty_${selectedBucket}`] || 0);
        const bAmt = Number(r[`amt_${selectedBucket}`] || 0);
        if (bQty <= 0 && bAmt <= 0) return false;
      }
      if (!q) return true;
      return (
        String(r.barcode || '').toLowerCase().includes(q) ||
        String(r.product_name || '').toLowerCase().includes(q) ||
        (r.barcode ? pName(r.barcode, r.product_name).toLowerCase().includes(q) : false) ||
        String(r.master_category || '').toLowerCase().includes(q) ||
        String(r.product_family || '').toLowerCase().includes(q) ||
        String(r.category_code || '').toLowerCase().includes(q) ||
        String(r.layer1_name || '').toLowerCase().includes(q) ||
        String(r.supplier || '').toLowerCase().includes(q) ||
        String(r.latest_po_no || '').toLowerCase().includes(q)
      );
    });

    if (selectedBucket !== 'ALL' && viewMode !== 'summary') {
      return [...out].sort((a: any, b: any) =>
        (Number(b[`amt_${selectedBucket}`] || 0) - Number(a[`amt_${selectedBucket}`] || 0)) ||
        (Number(b[`qty_${selectedBucket}`] || 0) - Number(a[`qty_${selectedBucket}`] || 0))
      );
    }
    return out;
  }, [data, viewMode, selectedLayer1, selectedMasterCat, selectedProductFamily, productTypeFilter, selectedBucket, segmentFilter, searchQ, pName]);

  const bucketFilteredSummary = useMemo(() => {
    if (selectedBucket === 'ALL') return null;
    let qty = 0, amt = 0;
    for (const r of filteredTableRows) {
      qty += Number(r[`qty_${selectedBucket}`] || 0);
      amt += Number(r[`amt_${selectedBucket}`] || 0);
    }
    return {
      count: filteredTableRows.length,
      qty: Math.round(qty),
      amtM: Number((amt / 1e6).toFixed(1)),
    };
  }, [filteredTableRows, selectedBucket]);

  const selectBucketTab = (bucket: BucketKey, scrollToTable = false) => {
    setSelectedBucket(bucket);
    setVisibleLimit(50);
    if (bucket !== 'ALL') {
      setViewMode('barcode');
    }
    if (scrollToTable) {
      setTimeout(() => tableSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
    }
  };

  const shownRows = useMemo(
    () => (viewMode === 'barcode' || viewMode === 'category') ? filteredTableRows.slice(0, visibleLimit) : filteredTableRows,
    [filteredTableRows, viewMode, visibleLimit]
  );

  const ageOver12CostM = Number(((gt.amt_13_24_m || 0) + (gt.amt_25_36_m || 0) + (gt.amt_gt36_m || 0)).toFixed(1));
  const ageOver12Pct = Number(((gt.pct_13_24 || 0) + (gt.pct_25_36 || 0) + (gt.pct_gt36 || 0)).toFixed(1));

  return (
    <div className="space-y-4">
      {/* Header & Controls */}
      <div className="bg-white rounded-xl p-4 sm:p-5 border border-[#E6DDD1] space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Clock className="w-5 h-5 text-[#3B281A]" />
              <h2 className="font-bold text-base text-[#3B281A]">
                {t('Báo Cáo Tuổi Hàng Tồn Kho — FIFO Aging Stock (3001 & 9005)', 'Inventory Aging Stock Report — FIFO (Store 3001 & WH 9005)')}
              </h2>
              {data?.sources && (
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#F8F4EC] border border-[#D6BCA5] text-[#6e5543] font-semibold">
                  {Object.entries(data.sources).map(([k, v]) =>
                    `${k}: ${v === 'imported' ? t('File Aging gốc', 'Imported Sheet') : v === 'imported_category' ? t('Category Aging + FIFO', 'Category Sheet + FIFO') : t('Tính FIFO từ Cloud', 'Cloud FIFO')}`
                  ).join(' • ')}
                </span>
              )}
            </div>
            <p className="text-xs text-[#6e5543] mt-0.5">
              {t(
                'Phân nhóm tuổi tồn kho FIFO từng đợt nhập (≤3T, 4–6T, 7–12T, 13–24T, 25–36T, >36T) kèm truy vết ngày phiếu nhập & lịch sử PO.',
                'Per-batch FIFO aging across 6 buckets (≤3M, 4–6M, 7–12M, 13–24M, 25–36M, >36M) with PO receipt traceability.'
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Store selector */}
            <div className="inline-flex rounded-lg border border-[#D6BCA5] bg-[#FAF7F2] p-0.5 text-xs">
              {([
                ['ALL', t('Tất cả (3001 + 9005)', 'All (3001 + 9005)')],
                ['3001', 'Store 3001'],
                ['9005', t('Kho 9005', 'WH 9005')],
              ] as const).map(([st, lbl]) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStoreFilter(st)}
                  className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${storeFilter === st ? 'bg-[#3B281A] text-white' : 'text-[#3B281A] hover:bg-[#EFE7DC]'}`}
                >
                  {lbl}
                </button>
              ))}
            </div>

            {/* Report Month selector */}
            <select
              value={month || data?.report_month || ''}
              onChange={e => setMonth(e.target.value)}
              className="px-3 py-1.5 rounded-lg border border-[#D6BCA5] bg-white text-xs font-bold text-[#3B281A]"
            >
              {(data?.available_months || []).map((m: string) => (
                <option key={m} value={m}>{fmtMonth(m)} ({m})</option>
              ))}
            </select>

            {canEdit && (
              <>
                <label className="px-2.5 py-1.5 rounded-lg bg-[#224B85] text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-[#1a3a68] cursor-pointer">
                  <UploadCloud className="w-3.5 h-3.5" />
                  {importing ? t('Đang nạp...', 'Importing...') : t('Nạp CSV Aging', 'Import Aging CSV')}
                  <input type="file" accept=".csv" className="hidden" onChange={handleImportCsv} />
                </label>

                <label className="px-2.5 py-1.5 rounded-lg bg-[#6D4C3D] text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-[#563C28] cursor-pointer">
                  <UploadCloud className="w-3.5 h-3.5" />
                  {importingPo ? t('Đang nạp PO...', 'Importing PO...') : t('Nạp PO Receipts', 'Import PO Receipts')}
                  <input type="file" accept=".csv" className="hidden" onChange={handleImportPoReceipts} />
                </label>

                <button
                  type="button"
                  onClick={handleExport}
                  disabled={exporting || loading}
                  className="px-2.5 py-1.5 rounded-lg bg-[#234E36] text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-[#1b3d2a] cursor-pointer disabled:opacity-60"
                >
                  <Download className="w-3.5 h-3.5" />
                  {exporting ? t('Đang xuất...', 'Exporting...') : t('Xuất Excel', 'Export Excel')}
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      {loading || !data ? (
        <div className="bg-white rounded-xl p-10 border border-[#E6DDD1] text-center text-xs text-[#6e5543]">
          {t('Đang tổng hợp tuổi hàng tồn kho FIFO...', 'Computing FIFO inventory aging...')}
        </div>
      ) : (
        <>
          {/* KPI Bucket Strip (Total + 6 Clickable Stage Cards) */}
          <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-7 gap-2.5">
            <button
              type="button"
              onClick={() => selectBucketTab('ALL', false)}
              className={`text-left bg-white rounded-xl p-3.5 border cursor-pointer transition-all ${selectedBucket === 'ALL' ? 'ring-2 ring-[#3B281A] border-[#3B281A]' : 'border-[#D6BCA5] hover:bg-[#FAF7F2]'}`}
            >
              <div className="text-[11px] font-medium text-[#6e5543]">
                {t('Tổng Tồn Cuối Kỳ', 'Total Closing Stock')}
              </div>
              <div className="text-[15px] leading-snug font-bold text-[#3B281A] mt-1">{fmtVnd(gt.close_cst)}</div>
              <div className="text-[11px] text-[#6e5543] mt-0.5">
                <strong>{fmtNum(gt.close_qty)}</strong> {t('sp', 'pcs')} • &gt;12M: <strong className="text-[#9A2B26]">{ageOver12Pct}%</strong> ({ageOver12CostM}M)
              </div>
            </button>

            {BUCKET_META.map(b => {
              const q = Number(gt[`qty_${b.key}`] || 0);
              const amtM = Number(gt[`amt_${b.key}_m`] || 0);
              const pct = Number(gt[`pct_${b.key}`] || 0);
              const active = selectedBucket === b.key;
              return (
                <button
                  key={b.key}
                  type="button"
                  onClick={() => selectBucketTab(active ? 'ALL' : b.key, !active)}
                  title={t(`Nhấn để xem danh sách hàng tồn ở giai đoạn ${b.label}`, `Click to view stock list in ${b.label}`)}
                  className={`text-left rounded-xl p-3.5 border cursor-pointer transition-all ${active ? b.activeBg : `${b.bg} hover:opacity-90`}`}
                >
                  <div className="flex items-center justify-between text-[11px] font-bold">
                    <span>{b.label}</span>
                    <span>{pct}%</span>
                  </div>
                  <div className="text-lg font-bold mt-1">{amtM} M</div>
                  <div className="text-[11px] opacity-85 mt-0.5 flex items-center justify-between">
                    <span>{fmtNum(q)} {t('sp', 'pcs')}</span>
                    <span className="text-[10px] underline">{active ? t('Đang lọc', 'Active') : t('Xem DS →', 'List →')}</span>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Chart */}
          {chartData.length > 0 && (
            <div className="bg-white rounded-xl p-4 sm:p-5 border border-[#E6DDD1]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-bold text-sm text-[#3B281A] flex items-center gap-1.5">
                    <BarChart3 className="w-4 h-4 text-[#224B85]" />
                    {t('Phân Bố Tuổi Tồn Kho (6 Mốc)', 'Inventory Aging Distribution (6 Buckets)')} ({metric === 'amt' ? t('Triệu VND', 'M VND') : t('Số lượng', 'Qty')})
                  </h3>
                </div>
                <div className="flex items-center gap-2">
                  {showChart && (
                    <div className="inline-flex rounded-lg border border-[#E6DDD1] bg-[#FAF7F2] p-0.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() => setMetric('amt')}
                        className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${metric === 'amt' ? 'bg-[#3B281A] text-white' : 'text-[#6e5543]'}`}
                      >
                        {t('Giá trị (Tr đ)', 'Value (M VND)')}
                      </button>
                      <button
                        type="button"
                        onClick={() => setMetric('qty')}
                        className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${metric === 'qty' ? 'bg-[#3B281A] text-white' : 'text-[#6e5543]'}`}
                      >
                        {t('Số lượng (SP)', 'Qty (Pcs)')}
                      </button>
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowChart(v => !v)}
                    className="px-2.5 py-1 rounded-lg border border-[#D6BCA5] bg-[#FAF7F2] text-[11px] font-semibold text-[#3B281A] hover:bg-[#EFE7DC] inline-flex items-center gap-1 cursor-pointer"
                  >
                    {showChart ? <><ChevronUp className="w-3.5 h-3.5" /> {t('Ẩn biểu đồ', 'Hide Chart')}</> : <><ChevronDown className="w-3.5 h-3.5" /> {t('Hiện biểu đồ', 'Show Chart')}</>}
                  </button>
                </div>
              </div>
              {showChart && (
                <div className="h-64 mt-3">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={chartData} margin={{ top: 6, right: 12, left: 26, bottom: 8 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#EFE7DC" />
                      <XAxis dataKey="name" tick={{ fontSize: 10, fill: '#3B281A' }} interval={0} angle={chartData.length > 6 ? -15 : 0} textAnchor={chartData.length > 6 ? 'end' : 'middle'} height={chartData.length > 6 ? 50 : 28} />
                      <YAxis tick={{ fontSize: 11, fill: '#6e5543' }} />
                      <Tooltip formatter={(v: any, name: any) => [metric === 'amt' ? `${v}M` : fmtNum(v), name]} />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                      <Bar dataKey="le3" stackId="a" name="≤ 3M" fill="#15803D" />
                      <Bar dataKey="b4_6" stackId="a" name="4–6M" fill="#0F766E" />
                      <Bar dataKey="b7_12" stackId="a" name="7–12M" fill="#D97706" />
                      <Bar dataKey="b13_24" stackId="a" name="13–24M" fill="#EA580C" />
                      <Bar dataKey="b25_36" stackId="a" name="25–36M" fill="#B91C1C" />
                      <Bar dataKey="gt36" stackId="a" name="> 36M" fill="#7F1D1D" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>
          )}

          {/* View Mode, Age-Stage Tabs & Search Controls */}
          <div ref={tableSectionRef} className="bg-white rounded-xl p-4 border border-[#E6DDD1] space-y-3">
            {/* Interactive Aging Stage Tabs (ALL, ≤ 3M, 4–6M, 7–12M, 13–24M, 25–36M, > 36M) */}
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[#EFE7DC]">
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <span className="text-[11px] font-bold text-[#6e5543] mr-1">
                  {t('Giai đoạn tuổi tồn:', 'Aging Stage Tabs:')}
                </span>
                <button
                  type="button"
                  onClick={() => selectBucketTab('ALL', false)}
                  className={`px-3 py-1.5 rounded-lg border font-semibold cursor-pointer transition-colors ${
                    selectedBucket === 'ALL'
                      ? 'bg-[#3B281A] text-white border-[#3B281A]'
                      : 'bg-[#FAF7F2] text-[#3B281A] border-[#D6BCA5] hover:bg-[#EFE7DC]'
                  }`}
                >
                  {t('Tất cả mốc', 'All Buckets')}
                </button>
                {BUCKET_META.map(b => {
                  const q = Number(gt[`qty_${b.key}`] || 0);
                  const active = selectedBucket === b.key;
                  return (
                    <button
                      key={b.key}
                      type="button"
                      onClick={() => selectBucketTab(active ? 'ALL' : b.key, false)}
                      className={`px-3 py-1.5 rounded-lg border font-semibold cursor-pointer inline-flex items-center gap-1.5 transition-all ${
                        active
                          ? 'text-white border-transparent shadow-sm'
                          : 'bg-white text-[#3B281A] border-[#D6BCA5] hover:bg-[#FAF7F2]'
                      }`}
                      style={active ? { backgroundColor: b.color } : undefined}
                    >
                      <span>{b.label}</span>
                      <span className={`text-[10px] px-1.5 py-0.2 rounded-full ${active ? 'bg-white/20 text-white' : 'bg-[#F8F4EC] text-[#6e5543]'}`}>
                        {fmtNum(q)}
                      </span>
                    </button>
                  );
                })}
              </div>

              {bucketFilteredSummary && (
                <div className="text-[11px] px-2.5 py-1 rounded-lg bg-[#F8F4EC] border border-[#D6BCA5] text-[#3B281A]">
                  {t('Mốc', 'Bucket')} <strong>{BUCKET_META.find(x => x.key === selectedBucket)?.label}</strong>:{' '}
                  <strong>{fmtNum(bucketFilteredSummary.count)}</strong> {viewMode === 'barcode' ? 'SKU' : t('nhóm', 'groups')} •{' '}
                  <strong>{fmtNum(bucketFilteredSummary.qty)}</strong> {t('sp', 'pcs')} •{' '}
                  <strong>{bucketFilteredSummary.amtM}M</strong>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap bg-[#EFE7DC] p-1 rounded-lg gap-0.5 text-xs">
                {([
                  ['summary', t('Tổng hợp Store', 'Store Summary'), Store],
                  ['master_category', t('Theo Master Category', 'By Master Category'), Package],
                  ['layer1', t('Theo Layer 1', 'By Layer 1'), Layers],
                  ['category', t('Theo Category Cloud', 'By Cloud Category'), Warehouse],
                  ['barcode', t('Chi tiết Barcode (FIFO)', 'Barcode FIFO Detail'), Package],
                ] as const).map(([m, lbl, Icon]) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => { setViewMode(m); setVisibleLimit(50); }}
                    className={`px-3 py-1.5 rounded-md font-semibold flex items-center gap-1.5 cursor-pointer ${viewMode === m ? 'bg-[#3B281A] text-white' : 'text-[#3B281A]'}`}
                  >
                    <Icon className="w-3.5 h-3.5" /> {lbl}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {masterCatOptions.length > 0 && viewMode !== 'summary' && (
                  <select
                    value={selectedMasterCat}
                    onChange={e => {
                      setSelectedMasterCat(e.target.value);
                      setSelectedProductFamily('ALL');
                      setVisibleLimit(50);
                    }}
                    className="px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-[#FAF7F2] text-xs font-medium text-[#3B281A] max-w-[200px]"
                  >
                    <option value="ALL">{t('Tất cả Master Category', 'All Master Categories')}</option>
                    {masterCatOptions.map(c => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                )}

                {viewMode === 'barcode' && productFamilyOptions.length > 0 && (
                  <select
                    value={selectedProductFamily}
                    onChange={e => { setSelectedProductFamily(e.target.value); setVisibleLimit(50); }}
                    className="px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-[#FAF7F2] text-xs font-medium text-[#3B281A] max-w-[200px]"
                  >
                    <option value="ALL">{t('Tất cả Product Family', 'All Product Families')}</option>
                    {productFamilyOptions.map(f => (
                      <option key={f} value={f}>{f}</option>
                    ))}
                  </select>
                )}

                {viewMode !== 'summary' && viewMode !== 'master_category' && (
                  <select
                    value={selectedLayer1}
                    onChange={e => setSelectedLayer1(e.target.value)}
                    className="px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-[#FAF7F2] text-xs font-medium text-[#3B281A]"
                  >
                    <option value="ALL">{t('Tất cả Layer 1', 'All Layer 1')}</option>
                    {layerOptions.map(([l1, nm]) => (
                      <option key={l1} value={l1}>L{l1} — {nm}</option>
                    ))}
                  </select>
                )}

                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[#6e5543] absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    value={searchQ}
                    onChange={e => setSearchQ(e.target.value)}
                    placeholder={t('Tìm Barcode, PO, Category, Tên SP...', 'Search Barcode, PO, Category...')}
                    className="pl-8 pr-7 py-1.5 rounded-lg border border-[#D6BCA5] text-xs w-56"
                  />
                  {searchQ && (
                    <button type="button" onClick={() => setSearchQ('')} className="absolute right-2 top-1/2 -translate-y-1/2 text-[#6e5543] cursor-pointer">
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {onNavigate && (
                  <button
                    type="button"
                    onClick={() => onNavigate('master', {
                      masterCategory: selectedMasterCat !== 'ALL' ? selectedMasterCat : undefined,
                      masterFamily: selectedProductFamily !== 'ALL' ? selectedProductFamily : undefined,
                      masterSearch: searchQ.trim() || undefined,
                    })}
                    className="px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white hover:bg-[#FAF7F2] text-xs font-semibold text-[#224B85] cursor-pointer"
                  >
                    Master Data →
                  </button>
                )}
              </div>
            </div>

            {viewMode === 'barcode' && (
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                {([
                  ['ALL', t('Tất cả SKU', 'All SKUs')],
                  ['FURNITURE', t('Nội thất & Hàng lớn (DC 9005 / L18)', 'Furniture & Large Items')],
                ] as const).map(([seg, lbl]) => (
                  <button
                    key={seg}
                    type="button"
                    onClick={() => { setSegmentFilter(seg); setVisibleLimit(50); }}
                    className={`px-2.5 py-1 rounded-full border font-semibold cursor-pointer ${
                      segmentFilter === seg
                        ? 'bg-[#3B281A] text-white border-[#3B281A]'
                        : 'bg-[#FAF7F2] text-[#6e5543] border-[#D6BCA5] hover:bg-[#EFE7DC]'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
                <span className="mx-1 text-[#D6BCA5]">|</span>
                {(['ALL', 'Hàng sản xuất', 'Traffic Builder'] as const).map(pt => (
                  <button
                    key={pt}
                    type="button"
                    onClick={() => { setProductTypeFilter(pt); setVisibleLimit(50); }}
                    className={`px-2.5 py-1 rounded-full border font-semibold cursor-pointer ${
                      productTypeFilter === pt
                        ? 'bg-[#224B85] text-white border-[#224B85]'
                        : 'bg-[#FAF7F2] text-[#6e5543] border-[#D6BCA5] hover:bg-[#EFE7DC]'
                    }`}
                  >
                    {pt === 'ALL' ? t('Mọi loại SP', 'All Product Types') : pt}
                  </button>
                ))}
              </div>
            )}

            {/* Table */}
            <div className="overflow-x-auto border border-[#EFE7DC] rounded-xl">
              <div className="max-h-[480px] overflow-y-auto">
                <table className="w-full text-xs text-left">
                  <thead className="sticky top-0 z-10 bg-[#F8F4EC] border-b border-[#E6DDD1] text-[#6e5543]">
                    <tr>
                      <th className="py-2.5 px-2.5">Store</th>
                      {viewMode === 'barcode' && (
                        <>
                          <th className="py-2.5 px-2.5">Barcode</th>
                          <th className="py-2.5 px-2.5">{t('Tên sản phẩm', 'Product Name')}</th>
                          <th className="py-2.5 px-2.5">{t('Đợt nhập FIFO & Ngày PO', 'FIFO Batches & Last PO')}</th>
                        </>
                      )}
                      {viewMode === 'category' && (
                        <>
                          <th className="py-2.5 px-2.5">Category Cloud</th>
                          <th className="py-2.5 px-2.5">Layer 1–4</th>
                        </>
                      )}
                      {viewMode === 'master_category' && (
                        <th className="py-2.5 px-2.5">Master Category</th>
                      )}
                      {viewMode === 'layer1' && (
                        <th className="py-2.5 px-2.5">Layer 1</th>
                      )}
                      {viewMode === 'summary' && (
                        <th className="py-2.5 px-2.5">{t('Kho / Cửa hàng', 'Location')}</th>
                      )}
                      <th className="py-2.5 px-2 text-right">{t('Tồn', 'Qty')}</th>
                      <th className="py-2.5 px-2 text-right">{t('Vốn (M)', 'Cost (M)')}</th>
                      {BUCKET_META.map(b => (
                        <th
                          key={b.key}
                          onClick={() => {
                            setSelectedBucket(selectedBucket === b.key ? 'ALL' : b.key);
                            setVisibleLimit(50);
                          }}
                          className={`py-2.5 px-2 text-right cursor-pointer select-none ${b.textCls} ${selectedBucket === b.key ? 'bg-[#EFE7DC] underline' : 'hover:bg-[#EFE7DC]/50'}`}
                          title={t('Nhấn để lọc/bỏ lọc theo mốc này', 'Click to filter by this bucket')}
                        >
                          {b.label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F0E9DF]">
                    {shownRows.map((r: any, idx: number) => {
                      const renderBucket = (bKey: string) => {
                        const q = Number(r[`qty_${bKey}`] || 0);
                        const aM = Number(r[`amt_${bKey}_m`] || 0);
                        const p = Number(r[`pct_${bKey}`] || 0);
                        if (q === 0 && aM === 0) return <span className="text-[#c2b2a3]">—</span>;
                        return (
                          <div className="leading-tight">
                            <div className="font-semibold">{metric === 'amt' ? `${aM}M` : fmtNum(q)}</div>
                            <div className="text-[10px] opacity-75">
                              {metric === 'amt' ? `${fmtNum(q)} · ${p}%` : `${aM}M · ${p}%`}
                            </div>
                          </div>
                        );
                      };
                      const key = `${r.store_code}-${r.barcode || r.category_code || r.master_category || r.layer1 || idx}`;
                      return (
                        <tr
                          key={key}
                          onClick={() => {
                            if (viewMode === 'layer1' && r.layer1) {
                              setSelectedLayer1(String(r.layer1));
                              setViewMode('barcode');
                            } else if (viewMode === 'master_category' && r.master_category) {
                              setSelectedMasterCat(String(r.master_category));
                              setSelectedProductFamily('ALL');
                              setViewMode('barcode');
                            } else if (viewMode === 'barcode') {
                              setSelectedHistoryItem(r);
                            }
                          }}
                          title={viewMode === 'barcode' ? t('Nhấp để xem chi tiết & lịch sử PO', 'Click to view PO details & history') : undefined}
                          className={`${viewMode === 'layer1' || viewMode === 'master_category' || viewMode === 'barcode' ? 'cursor-pointer hover:bg-[#F3ECE0]' : 'hover:bg-[#FAF7F2]'} transition-colors`}
                        >
                          <td className="py-2 px-2.5">
                            <span className={`px-1.5 py-0.5 rounded font-bold text-[10px] ${r.store_code === '9005' ? 'bg-blue-50 text-[#224B85]' : 'bg-emerald-50 text-[#234E36]'}`}>
                              {r.store_code}
                            </span>
                          </td>
                          {viewMode === 'barcode' && (
                            <>
                              <td className="py-2 px-2.5 font-mono text-[11px] text-[#6e5543] whitespace-nowrap">{r.barcode}</td>
                              <td className="py-2 px-2.5 max-w-[260px]">
                                <div className="font-medium text-[#3B281A] truncate" title={pName(r.barcode, r.product_name)}>
                                  {pName(r.barcode, r.product_name)}
                                </div>
                                <div className="flex flex-wrap items-center gap-1 mt-0.5 text-[10px] text-[#6e5543]">
                                  <span>{r.supplier}</span>
                                  {r.master_category && r.master_category !== 'Chưa phân loại' && (
                                    <span className="px-1.5 py-0.2 rounded bg-[#F8F4EC] border border-[#E6DDD1] text-[#3B281A] font-medium">
                                      {r.master_category.split(' - ')[0]}{r.product_family && r.product_family !== 'Chưa phân loại' ? ` · ${r.product_family.split(' - ')[0]}` : ''}
                                    </span>
                                  )}
                                  {r.product_type && (
                                    <span className={`px-1.5 py-0.2 rounded font-semibold ${r.product_type === 'Hàng sản xuất' ? 'bg-[#EFE7DC] text-[#3B281A]' : 'bg-blue-50 text-[#224B85]'}`}>
                                      {r.product_type}
                                    </span>
                                  )}
                                  {r.aging_segment === 'TRAFFIC_SHORT' && (
                                    <span className={`px-1.5 py-0.2 rounded font-semibold ${r.short_shelf_alert ? 'bg-amber-100 text-amber-900' : 'bg-emerald-50 text-[#15803D]'}`}>
                                      {r.short_shelf_alert ? t('Check HSD >3T', 'Check HSD >3M') : 'Traffic ≤3M'}
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="py-2 px-2.5 min-w-[200px]">
                                <div className="flex flex-wrap gap-1">
                                  {(r.fifo_batches || []).slice(0, 3).map((b: any) => (
                                    <span key={`${b.ym}-${b.age}`} className="px-1.5 py-0.5 rounded bg-[#F8F4EC] border border-[#E6DDD1] text-[10px] font-mono text-[#3B281A]">
                                      {fmtShortYm(b.ym)} ({b.age}T): <strong>{fmtNum(b.qty)}</strong>
                                    </span>
                                  ))}
                                  {(r.fifo_batches || []).length > 3 && (
                                    <span className="text-[10px] text-[#6e5543]">+{(r.fifo_batches || []).length - 3}</span>
                                  )}
                                </div>
                                <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px]">
                                  {r.latest_receipt_date && (
                                    <span className="text-[#224B85] font-medium">
                                      {t('Nhập', 'Rcvd')}: {r.latest_receipt_date}
                                      {r.latest_po_no ? ` · PO ${r.latest_po_no}` : ''}
                                    </span>
                                  )}
                                  <span className="text-[#8B5E3C] font-semibold underline decoration-dotted">
                                    {t('Lịch sử PO →', 'PO History →')}
                                  </span>
                                  {onNavigate && canDo(user, 'merchandise.clearance', 'create') && ((r.amt_7_12 || 0) + (r.amt_13_24 || 0) + (r.amt_25_36 || 0) + (r.amt_gt36 || 0)) > 0 && (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        const qty = Number(r.close_qty) || 0;
                                        const cst = Number(r.close_cst) || 0;
                                        onNavigate('merchandise', {
                                          subTab: 'clearance',
                                          prefillClearance: {
                                            barcode: r.barcode,
                                            product_name: r.product_name || r.barcode,
                                            supplier_name: r.supplier_name || r.supplier_code || '',
                                            stock_3001: r.store_code === '3001' ? qty : 0,
                                            stock_9005: r.store_code === '9005' ? qty : 0,
                                            cost_price: qty > 0 ? Math.round(cst / qty) : 0,
                                            retail_price: Number(r.retail_price) || 0,
                                            tied_capital_vnd: Math.round(cst),
                                            source_reason: 'Aging > 6M',
                                          },
                                        });
                                      }}
                                      className="px-1.5 py-0.5 rounded bg-[#C97B35] text-white font-bold hover:bg-[#a66224] cursor-pointer"
                                    >
                                      {t('Xả hàng →', 'Clearance →')}
                                    </button>
                                  )}
                                </div>
                              </td>
                            </>
                          )}
                          {viewMode === 'category' && (
                            <>
                              <td className="py-2 px-2.5 font-mono text-[11px] font-semibold text-[#3B281A]">{r.category_code}</td>
                              <td className="py-2 px-2.5 text-[11px] text-[#6e5543]">
                                L{r.layer1} ({r.layer1_name}) · {r.layer2}/{r.layer3}/{r.layer4}
                              </td>
                            </>
                          )}
                          {viewMode === 'master_category' && (
                            <td className="py-2 px-2.5 font-semibold text-[#3B281A]">
                              {r.master_category} <span className="text-[10px] text-[#224B85] font-normal ml-1">({t('Nhấp lọc Barcode →', 'Click for Barcodes →')})</span>
                            </td>
                          )}
                          {viewMode === 'layer1' && (
                            <td className="py-2 px-2.5 font-semibold text-[#3B281A]">
                              L{r.layer1} — {r.layer1_name}
                            </td>
                          )}
                          {viewMode === 'summary' && (
                            <td className="py-2 px-2.5 font-semibold text-[#3B281A]">{r.store_name}</td>
                          )}
                          <td className="py-2 px-2 text-right font-bold text-[#3B281A]">{fmtNum(r.close_qty)}</td>
                          <td className="py-2 px-2 text-right font-bold text-[#3B281A] whitespace-nowrap">{r.close_cst_m}M</td>
                          {BUCKET_META.map(b => (
                            <td key={b.key} className={`py-2 px-2 text-right ${b.textCls} ${selectedBucket === b.key ? 'bg-[#F8F4EC] font-bold' : ''}`}>
                              {renderBucket(b.key)}
                            </td>
                          ))}
                        </tr>
                      );
                    })}
                    {viewMode === 'barcode' && loadingItems ? (
                      <tr>
                        <td colSpan={12} className="py-8 text-center text-[#6e5543]">
                          {t('Đang tải chi tiết từng Barcode FIFO & lịch sử phiếu nhập PO...', 'Loading Barcode FIFO batches & PO receipts...')}
                        </td>
                      </tr>
                    ) : shownRows.length === 0 && (
                      <tr>
                        <td colSpan={12} className="py-8 text-center text-[#6e5543]">
                          <AlertTriangle className="w-4 h-4 inline mr-1 opacity-60" />
                          {t('Không có dữ liệu Aging Stock khớp bộ lọc.', 'No Aging Stock rows matching filter.')}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              {filteredTableRows.length > shownRows.length && (
                <div className="p-3 bg-[#FAF7F2] border-t border-[#E6DDD1] flex items-center justify-between text-xs">
                  <span className="text-[#6e5543]">
                    {t('Đang hiển thị', 'Showing')} <strong>{shownRows.length}</strong> / {filteredTableRows.length} {t('dòng', 'rows')}
                  </span>
                  <button
                    type="button"
                    onClick={() => setVisibleLimit(v => v + 100)}
                    className="px-3.5 py-1.5 rounded-lg bg-[#3B281A] text-white font-semibold hover:bg-[#563C28] cursor-pointer"
                  >
                    + {t('Xem thêm 100 dòng', 'Load 100 more')}
                  </button>
                </div>
              )}
            </div>
          </div>
        </>
      )}

      {selectedHistoryItem && (
        <Suspense fallback={null}>
          <AgingPoHistoryModal
            item={selectedHistoryItem}
            reportMonth={data?.report_month || month}
            onClose={() => setSelectedHistoryItem(null)}
            onToast={onToast}
            onOpenMaster={onNavigate ? (bc) => onNavigate('master', { masterSearch: bc }) : undefined}
          />
        </Suspense>
      )}
    </div>
  );
}
