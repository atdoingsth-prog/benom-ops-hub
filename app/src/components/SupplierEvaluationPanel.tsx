import React, { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Award,
  BarChart3,
  Building2,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Filter,
  Flame,
  Layers,
  PackageCheck,
  RefreshCw,
  Search,
  ShoppingBag,
  Star,
  Tag,
  TrendingDown,
  TrendingUp,
  UploadCloud,
  Wallet,
  X,
} from 'lucide-react';
import { apiDownload, apiGet, apiSend, AuthUser, canDo, fmtNum, fmtVnd, NavIntent, normalizeRole } from '../api';
import { useI18n } from '../i18n';
import type { PoPrefillPayload } from './PurchaseOrderFormModal';

const SupplierEvaluationCharts = lazy(() => import('./SupplierEvaluationCharts'));

interface Props {
  user: AuthUser;
  onToast: (msg: string, tone?: 'ok' | 'err') => void;
  onNavigate?: (tab: string, intent?: NavIntent) => void;
  onCreatePo?: (prefill: PoPrefillPayload) => void;
  onOpenSupplierDirectory?: (supplierCode: string) => void;
  onOpenPaymentAp?: (supplierCode: string) => void;
  onProposeClearance?: (prefill: NonNullable<NavIntent['prefillClearance']>) => void;
  initialSupplierCode?: string;
}

type EvalTab = 'dashboard' | 'scorecard' | 'skus' | 'ledger';

const PERIOD_OPTIONS = [
  { value: '2026-Q4', labelVi: '2026 — Quý 4 (Hiện tại)', labelEn: '2026 — Q4 (Current)' },
  { value: '2026-Q3', labelVi: '2026 — Quý 3', labelEn: '2026 — Q3' },
  { value: '2026-FY', labelVi: '2026 — Cả năm (FY2026)', labelEn: '2026 — Full Year (FY2026)' },
];

const TIER_STYLES: Record<string, { bg: string; text: string; border: string; labelVi: string; labelEn: string }> = {
  A: { bg: 'bg-emerald-50', text: 'text-emerald-800', border: 'border-emerald-300', labelVi: 'Tier A · Chiến lược', labelEn: 'Tier A · Strategic' },
  B: { bg: 'bg-sky-50', text: 'text-sky-800', border: 'border-sky-300', labelVi: 'Tier B · Ổn định', labelEn: 'Tier B · Stable' },
  C: { bg: 'bg-amber-50', text: 'text-amber-800', border: 'border-amber-300', labelVi: 'Tier C · Cảnh báo', labelEn: 'Tier C · Watchlist' },
  D: { bg: 'bg-rose-50', text: 'text-rose-800', border: 'border-rose-300', labelVi: 'Tier D · Rủi ro', labelEn: 'Tier D · High Risk' },
};

function normSearch(v: string): string {
  return String(v || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase()
    .trim();
}

function fmtShortVnd(v: number): string {
  const n = Number(v) || 0;
  if (Math.abs(n) >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(2)}B`;
  if (Math.abs(n) >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (Math.abs(n) >= 1_000) return `${Math.round(n / 1_000)}K`;
  return String(Math.round(n));
}

function heatCellClass(qty: number): string {
  if (qty <= 0) return 'text-[#C2B6A8] bg-transparent';
  if (qty >= 50) return 'bg-[#1F5E3B] text-white font-bold';
  if (qty >= 20) return 'bg-[#3C8D5E] text-white font-semibold';
  if (qty >= 8) return 'bg-[#8CC6A3] text-[#1D3E2B] font-semibold';
  if (qty >= 3) return 'bg-[#D7EFE0] text-[#234E36]';
  return 'bg-[#F2F8F4] text-[#4E6E5B]';
}

export default function SupplierEvaluationPanel({
  user,
  onToast,
  onNavigate,
  onCreatePo,
  onOpenSupplierDirectory,
  onOpenPaymentAp,
  onProposeClearance,
  initialSupplierCode,
}: Props) {
  const { lang, t, pName } = useI18n();
  const normRole = normalizeRole(user?.role);
  const canEdit = canDo(user, 'merchandise.evaluation', 'update') || canDo(user, 'merchandise', 'update');
  const canRateProduct = canEdit && (normRole === 'ADMIN' || normRole === 'PRODUCT');
  const canRateOps = canEdit && (normRole === 'ADMIN' || normRole === 'OPS');
  const canRateSales = canEdit && (normRole === 'ADMIN' || normRole === 'SALES');
  const canCreate = canDo(user, 'merchandise.evaluation', 'create') || canDo(user, 'merchandise', 'create');
  const canExport = canDo(user, 'merchandise.evaluation', 'export') || canDo(user, 'merchandise', 'export');

  const [activeTab, setActiveTab] = useState<EvalTab>(initialSupplierCode ? 'skus' : 'dashboard');
  const [period, setPeriod] = useState('2026-Q4');
  const [data, setData] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);

  // Scorecard filters (all dropdowns + live search)
  const [groupFilter, setGroupFilter] = useState<'ALL' | 'FACTORY' | 'TRADING'>('ALL');
  const [tierFilter, setTierFilter] = useState<'ALL' | 'A' | 'B' | 'C' | 'D'>('ALL');
  const [coopFilter, setCoopFilter] = useState('ALL');
  const [searchQ, setSearchQ] = useState('');
  const [scSortKey, setScSortKey] = useState<string>('total_score');
  const [scSortDir, setScSortDir] = useState<'asc' | 'desc'>('desc');
  const [skuSortKey, setSkuSortKey] = useState<string>('rev_excl_vat');
  const [skuSortDir, setSkuSortDir] = useState<'asc' | 'desc'>('desc');
  const [poSortKey, setPoSortKey] = useState<string>('order_date');
  const [poSortDir, setPoSortDir] = useState<'asc' | 'desc'>('desc');
  const [rcSortKey, setRcSortKey] = useState<string>('purchased_date');
  const [rcSortDir, setRcSortDir] = useState<'asc' | 'desc'>('desc');

  const mkToggle = (curKey: string, setKey: (k: string) => void, setDir: React.Dispatch<React.SetStateAction<'asc' | 'desc'>>) => (k: string) => {
    if (curKey === k) setDir(d => (d === 'asc' ? 'desc' : 'asc'));
    else { setKey(k); setDir('desc'); }
  };
  const arrow = (curKey: string, curDir: 'asc' | 'desc', k: string) => (curKey === k ? (curDir === 'asc' ? ' ▲' : ' ▼') : '');
  const toggleScSort = mkToggle(scSortKey, setScSortKey, setScSortDir);
  const toggleSkuSort = mkToggle(skuSortKey, setSkuSortKey, setSkuSortDir);
  const togglePoSort = mkToggle(poSortKey, setPoSortKey, setPoSortDir);
  const toggleRcSort = mkToggle(rcSortKey, setRcSortKey, setRcSortDir);

  // Qualitative rating modal (30% score — 3 departments: Product 12 · Ops 8 · Sales 10)
  const [ratingTarget, setRatingTarget] = useState<any | null>(null);
  const [ratingForm, setRatingForm] = useState({
    product: { c1: 4, c2: 4, notes: '' },
    ops: { c1: 4, c2: 4, notes: '' },
    sales: { c1: 4, c2: 4, notes: '' },
  });
  const [savingRating, setSavingRating] = useState(false);

  // Tab 3: SKU Heatmap drill-down
  const [selectedSupCode, setSelectedSupCode] = useState(initialSupplierCode || '100806');
  const [skuData, setSkuData] = useState<any | null>(null);
  const [loadingSkus, setLoadingSkus] = useState(false);
  const [skuFilter, setSkuFilter] = useState<'ALL' | 'DEAD' | 'LOW' | 'ACTIVE'>('ALL');
  const [skuSearch, setSkuSearch] = useState('');
  const [checkedBarcodes, setCheckedBarcodes] = useState<Set<string>>(new Set());

  // Tab 4: Ledger & Cloud Receipts
  const [ledgerMode, setLedgerMode] = useState<'PO' | 'RECEIPTS'>('PO');
  const [ledgerYear, setLedgerYear] = useState<'ALL' | '2026' | '2025'>('ALL');
  const [ledgerType, setLedgerType] = useState<'ALL' | 'COMMERCIAL' | 'SAMPLE'>('ALL');
  const [ledgerStore, setLedgerStore] = useState<'ALL' | '3001' | '9005'>('ALL');
  const [ledgerSup, setLedgerSup] = useState('');
  const [ledgerQ, setLedgerQ] = useState('');
  const [ledgerData, setLedgerData] = useState<{ po_ledger: any[]; cloud_receipts: any[] } | null>(null);
  const [loadingLedger, setLoadingLedger] = useState(false);
  const [uploadingCsv, setUploadingCsv] = useState(false);
  const csvInputRef = useRef<HTMLInputElement | null>(null);

  const loadMain = async (force = false) => {
    setLoading(true);
    try {
      const res = await apiGet(`/api/merchandise/supplier-evaluation?period=${encodeURIComponent(period)}`, {
        cacheMs: 120000,
        force,
      });
      setData(res);
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadMain(false);
  }, [period]);

  const loadSkuDrilldown = async (code: string, force = false) => {
    if (!code) return;
    setLoadingSkus(true);
    setCheckedBarcodes(new Set());
    try {
      const res = await apiGet(`/api/merchandise/supplier-evaluation/${encodeURIComponent(code)}/skus`, {
        cacheMs: 120000,
        force,
      });
      setSkuData(res);
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      setLoadingSkus(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'skus' && selectedSupCode) {
      loadSkuDrilldown(selectedSupCode);
    }
  }, [activeTab, selectedSupCode]);

  const loadLedger = async (force = false) => {
    setLoadingLedger(true);
    try {
      const qs = new URLSearchParams({
        year: ledgerYear,
        po_type: ledgerType,
        store_code: ledgerStore,
        supplier_code: ledgerSup,
        q: ledgerQ,
      });
      const res = await apiGet(`/api/merchandise/supplier-evaluation/ledger?${qs.toString()}`, {
        cacheMs: 60000,
        force,
      });
      setLedgerData(res);
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      setLoadingLedger(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'ledger') {
      loadLedger(false);
    }
  }, [activeTab, ledgerYear, ledgerType, ledgerStore, ledgerSup]);

  const scorecard: any[] = data?.scorecard || [];
  const kpis = data?.kpis;

  const filteredScorecard = useMemo(() => {
    const q = normSearch(searchQ);
    const out = scorecard.filter(s => {
      if (groupFilter !== 'ALL' && s.group_code !== groupFilter) return false;
      if (tierFilter !== 'ALL' && s.tier !== tierFilter) return false;
      if (coopFilter !== 'ALL' && s.cooperation_status !== coopFilter) return false;
      if (q) {
        const hay = normSearch(`${s.supplier_code} ${s.supplier_name} ${s.short_name} ${s.action_rec}`);
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    const mul = scSortDir === 'asc' ? 1 : -1;
    const numKeys = new Set(['total_score', 'quantitative_score', 'po_val_2026', 'rev_excl_vat_2026', 'gmroi', 'inv_cost_total', 'active_sku_ratio_pct', 'fill_rate_pct']);
    out.sort((a, b) => {
      if (numKeys.has(scSortKey)) return ((Number(a[scSortKey]) || 0) - (Number(b[scSortKey]) || 0)) * mul;
      return String(a[scSortKey] || '').localeCompare(String(b[scSortKey] || ''), 'vi') * mul;
    });
    return out;
  }, [scorecard, groupFilter, tierFilter, coopFilter, searchQ, scSortKey, scSortDir]);

  const selectedSupplierRow = useMemo(
    () => scorecard.find(s => s.supplier_code === selectedSupCode) || null,
    [scorecard, selectedSupCode]
  );

  const filteredSkus = useMemo(() => {
    const list: any[] = skuData?.skus || [];
    const q = normSearch(skuSearch);
    const out = list.filter(r => {
      if (skuFilter === 'DEAD' && !r.is_dead_stock) return false;
      if (skuFilter === 'LOW' && !r.is_low_stock) return false;
      if (skuFilter === 'ACTIVE' && (Number(r.qty_total) || 0) <= 0) return false;
      if (q) {
        const hay = normSearch(`${r.barcode_n} ${r.sample_code} ${r.product_name} ${r.product_name_full}`);
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    const mul = skuSortDir === 'asc' ? 1 : -1;
    out.sort((a, b) => {
      if (['qty_total', 'rev_excl_vat', 'inv_qty_total', 'inv_cost_total'].includes(skuSortKey)) {
        return ((Number(a[skuSortKey]) || 0) - (Number(b[skuSortKey]) || 0)) * mul;
      }
      return String(a[skuSortKey] || '').localeCompare(String(b[skuSortKey] || ''), 'vi') * mul;
    });
    return out;
  }, [skuData, skuFilter, skuSearch, skuSortKey, skuSortDir]);

  const filteredLedgerPo = useMemo(() => {
    const list = ledgerData?.po_ledger || [];
    const q = normSearch(ledgerQ);
    const out = q
      ? list.filter(r => normSearch(`${r.supplier_code} ${r.supplier_name} ${r.po_cloud_no} ${r.bn_po_no} ${r.purchase_slip_no} ${r.invoice_no}`).includes(q))
      : [...list];
    const mul = poSortDir === 'asc' ? 1 : -1;
    out.sort((a, b) => {
      if (['year', 'total_qty', 'amount_excl_vat', 'amount_incl_vat'].includes(poSortKey)) {
        return ((Number(a[poSortKey]) || 0) - (Number(b[poSortKey]) || 0)) * mul;
      }
      return String(a[poSortKey] || '').localeCompare(String(b[poSortKey] || ''), 'vi') * mul;
    });
    return out;
  }, [ledgerData, ledgerQ, poSortKey, poSortDir]);

  const filteredReceipts = useMemo(() => {
    const list = ledgerData?.cloud_receipts || [];
    const q = normSearch(ledgerQ);
    const out = q
      ? list.filter(r => normSearch(`${r.supplier_code} ${r.supplier_name} ${r.po_no} ${r.purchase_slip_no} ${r.adjust_slip_no} ${r.barcode} ${r.item_name}`).includes(q))
      : [...list];
    const mul = rcSortDir === 'asc' ? 1 : -1;
    out.sort((a, b) => {
      if (['purchased_qty', 'purchased_amount'].includes(rcSortKey)) {
        return ((Number(a[rcSortKey]) || 0) - (Number(b[rcSortKey]) || 0)) * mul;
      }
      return String(a[rcSortKey] || '').localeCompare(String(b[rcSortKey] || ''), 'vi') * mul;
    });
    return out;
  }, [ledgerData, ledgerQ, rcSortKey, rcSortDir]);

  const openRatingModal = (row: any) => {
    const ds = row.dept_scores || {};
    setRatingTarget(row);
    setRatingForm({
      product: { c1: Number(ds.product?.c1) || 4, c2: Number(ds.product?.c2) || 4, notes: ds.product?.notes || '' },
      ops: { c1: Number(ds.ops?.c1) || 4, c2: Number(ds.ops?.c2) || 4, notes: ds.ops?.notes || '' },
      sales: { c1: Number(ds.sales?.c1) || 4, c2: Number(ds.sales?.c2) || 4, notes: ds.sales?.notes || '' },
    });
  };

  const saveQualitativeRating = async () => {
    if (!ratingTarget) return;
    setSavingRating(true);
    try {
      const payload: any = {
        period_key: period,
        supplier_name: ratingTarget.supplier_name,
      };
      if (canRateProduct) payload.product = ratingForm.product;
      if (canRateOps) payload.ops = ratingForm.ops;
      if (canRateSales) payload.sales = ratingForm.sales;
      await apiSend(`/api/merchandise/supplier-evaluation/${encodeURIComponent(ratingTarget.supplier_code)}/qualitative`, 'PUT', payload);
      onToast(t(`Đã lưu điểm đánh giá 3 phòng ban cho ${ratingTarget.short_name}`, `Saved 3-department rating for ${ratingTarget.short_name}`), 'ok');
      setRatingTarget(null);
      await loadMain(true);
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      setSavingRating(false);
    }
  };

  const handleExportExcel = async () => {
    setExporting(true);
    try {
      await apiDownload(
        `/api/merchandise/supplier-evaluation/export?period=${encodeURIComponent(period)}`,
        `benom_Supplier_Evaluation_${period}.xlsx`
      );
      onToast(t('Đã xuất báo cáo Excel 3 sheet thành công', 'Exported 3-sheet Excel report'), 'ok');
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      setExporting(false);
    }
  };

  const handleUploadReceiptsCsv = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingCsv(true);
    try {
      const text = await file.text();
      const res = await apiSend('/api/merchandise/supplier-evaluation/upload-receipts', 'POST', { csv_text: text });
      onToast(
        t(
          `Đã nạp Cloud Receipts: +${res.inserted} dòng mới (bỏ qua ${res.skipped} dòng trùng)`,
          `Imported Cloud Receipts: +${res.inserted} new rows (${res.skipped} duplicates skipped)`
        ),
        'ok'
      );
      await Promise.all([loadMain(true), loadLedger(true)]);
    } catch (err: any) {
      onToast(err.message, 'err');
    } finally {
      setUploadingCsv(false);
    }
  };

  const handleCreatePoFromSelectedSkus = () => {
    if (!onCreatePo || !selectedSupplierRow) return;
    const chosen = (skuData?.skus || []).filter((s: any) => checkedBarcodes.has(s.barcode_n));
    const partner = skuData?.partner;
    onCreatePo({
      po_category: selectedSupplierRow.group_code === 'FACTORY' ? 'FACTORY' : 'TRADING',
      supplier_code: selectedSupplierRow.supplier_code,
      supplier_name: selectedSupplierRow.supplier_name,
      vendor_legal_name: partner?.legal_name || selectedSupplierRow.supplier_name,
      vendor_tax_code: partner?.tax_code || '',
      vendor_address: partner?.address || '',
      vendor_bank_account: partner?.bank_account || '',
      vendor_bank_name: partner?.bank_name || '',
      contract_no: partner?.contract_no || selectedSupplierRow.contract_no || '',
      payment_mode: partner?.payment_terms || '50_50',
      items: chosen.map((it: any) => ({
        barcode: it.barcode_n,
        product_name: it.product_name_full || it.product_name,
        unit: it.unit || 'Cái',
        qty: Math.max(5, Math.ceil((Number(it.qty_total) || 12) / 6)),
        unit_price: Number(it.unit_cost) || 0,
        remark: it.sample_code ? `Sample: ${it.sample_code}` : '',
      })),
    });
  };

  const jumpToSupplierSkus = (code: string) => {
    setSelectedSupCode(code);
    setActiveTab('skus');
  };

  return (
    <div className="space-y-4">
      {/* Top Action & Tab Bar (Warm Paper benom hub 3.0) */}
      <div className="bg-[#FFFDF9] rounded-2xl border border-[#E6DDD1] p-2.5 flex flex-wrap items-center justify-between gap-2 shadow-[0_4px_14px_-10px_rgba(59,40,26,0.12)]">
        <div className="flex flex-wrap items-center gap-1.5">
          {([
            { id: 'dashboard', label: t('1. Executive Dashboard', '1. Executive Dashboard'), icon: BarChart3 },
            { id: 'scorecard', label: t('2. Bảng Đánh Giá (70/30)', '2. Scorecard (70/30)'), icon: Award },
            { id: 'skus', label: t('3. Chi tiết SKU & Heatmap T1–T12', '3. SKU Heatmap T1–T12'), icon: Flame },
            { id: 'ledger', label: t('4. Đối soát PO & Cloud (25–26)', '4. PO & Cloud Ledger'), icon: FileSpreadsheet },
          ] as const).map(tb => {
            const Icon = tb.icon;
            const active = activeTab === tb.id;
            return (
              <button
                key={tb.id}
                type="button"
                onClick={() => setActiveTab(tb.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer ${
                  active
                    ? 'bg-[#3B281A] text-[#FFFDF9] shadow-xs'
                    : 'text-[#6E5543] hover:bg-[#F8F4EC] hover:text-[#3B281A]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {tb.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={period}
            onChange={e => setPeriod(e.target.value)}
            className="px-2.5 py-1.5 rounded-xl border border-[#D6BCA5] bg-white text-xs font-semibold text-[#3B281A] cursor-pointer"
          >
            {PERIOD_OPTIONS.map(o => (
              <option key={o.value} value={o.value}>{lang === 'en' ? o.labelEn : o.labelVi}</option>
            ))}
          </select>

          {canExport && (
            <button
              type="button"
              onClick={handleExportExcel}
              disabled={exporting}
              className="px-3 py-1.5 rounded-xl border border-[#D6BCA5] bg-white hover:bg-[#FAF7F2] text-xs font-bold text-[#234E36] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
              {exporting ? t('Đang xuất...', 'Exporting...') : t('Xuất Excel', 'Export Excel')}
            </button>
          )}

          <button
            type="button"
            onClick={() => loadMain(true)}
            disabled={loading}
            className="p-1.5 rounded-xl border border-[#E6DDD1] bg-white hover:bg-[#FAF7F2] text-[#6E5543] cursor-pointer"
            title={t('Làm mới dữ liệu', 'Refresh')}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {loading && !data ? (
        <div className="p-12 text-center text-xs text-[#6E5543] bg-[#FFFDF9] rounded-2xl border border-[#E6DDD1]">
          {t('Đang tổng hợp dữ liệu Đánh giá Nhà Cung Cấp (PO · Sales · Cloud Receipts · QC)...', 'Aggregating Supplier Evaluation data...')}
        </div>
      ) : null}

      {/* ═══════════════════ TAB 1: EXECUTIVE DASHBOARD ═══════════════════ */}
      {activeTab === 'dashboard' && kpis && (
        <div className="space-y-4">
          {/* KPI Strip: 2025 vs 2026 + Revenue + Inventory + Unpaid */}
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
            <div className="bg-[#FFFDF9] rounded-2xl border border-[#E6DDD1] p-3.5 shadow-xs">
              <div className="text-[11px] font-semibold text-[#6E5543]">{t('Tổng NCC Đánh giá', 'Evaluated Suppliers')}</div>
              <div className="text-2xl font-extrabold text-[#3B281A] mt-1">{kpis.total_suppliers}</div>
              <div className="text-[11px] text-[#6E5543] mt-1">
                Factory: <strong className="text-[#3B281A]">{kpis.factory_count}</strong> · Trading: <strong className="text-[#3B281A]">{kpis.trading_count}</strong>
              </div>
              <div className="text-[10px] text-emerald-700 mt-0.5">
                {t('NCC có PO:', 'Active PO:')} {kpis.active_po_sups_2025} → <strong>{kpis.active_po_sups_2026}</strong>
              </div>
            </div>

            <div className="bg-[#FFFDF9] rounded-2xl border border-[#E6DDD1] p-3.5 shadow-xs">
              <div className="text-[11px] font-semibold text-[#6E5543]">{t('Số PO (2025 → 2026)', 'PO Count (2025 → 2026)')}</div>
              <div className="text-2xl font-extrabold text-[#3B281A] mt-1">
                {kpis.po_count_2026}
                <span className="text-xs font-semibold text-[#6E5543] ml-1.5">vs {kpis.po_count_2025}</span>
              </div>
              <div className="text-[11px] text-[#6E5543] mt-1">
                {t('Thương mại:', 'Comm:')} <strong>{kpis.po_comm_2026}</strong> · {t('Mẫu:', 'Sample:')} <strong>{kpis.po_sample_2026}</strong>
              </div>
            </div>

            <div className="bg-[#FFFDF9] rounded-2xl border border-[#E6DDD1] p-3.5 shadow-xs">
              <div className="text-[11px] font-semibold text-[#6E5543]">{t('Giá trị PO 2026 (-VAT)', 'PO Value 2026 (-VAT)')}</div>
              <div className="text-2xl font-extrabold text-[#224B85] mt-1">{fmtShortVnd(kpis.po_val_2026)}</div>
              <div className="text-[11px] text-[#6E5543] mt-1">
                2025: <strong>{fmtShortVnd(kpis.po_val_2025)}</strong>
              </div>
            </div>

            <div className="bg-[#FFFDF9] rounded-2xl border border-[#E6DDD1] p-3.5 shadow-xs">
              <div className="text-[11px] font-semibold text-[#6E5543]">{t('Công nợ chưa TT 2026', 'Unpaid AP 2026')}</div>
              <div className={`text-2xl font-extrabold mt-1 ${kpis.unpaid_2026 > 0 ? 'text-rose-700' : 'text-emerald-700'}`}>
                {fmtShortVnd(kpis.unpaid_2026)}
              </div>
              <div className="text-[11px] text-[#6E5543] mt-1">
                {t('Đã TT:', 'Paid:')} <strong>{fmtShortVnd(kpis.paid_2026)}</strong>
              </div>
            </div>

            <div className="bg-[#FFFDF9] rounded-2xl border border-[#E6DDD1] p-3.5 shadow-xs">
              <div className="text-[11px] font-semibold text-[#6E5543]">{t('Doanh thu 2026 (-VAT)', 'Revenue 2026 (-VAT)')}</div>
              <div className="text-2xl font-extrabold text-[#234E36] mt-1">{fmtShortVnd(kpis.rev_total_2026)}</div>
              <div className="text-[11px] text-[#6E5543] mt-1">
                Fac: <strong>{fmtShortVnd(kpis.rev_factory_2026)}</strong> · Trd: <strong>{fmtShortVnd(kpis.rev_trading_2026)}</strong>
              </div>
            </div>

            <div className="bg-[#FFFDF9] rounded-2xl border border-[#E6DDD1] p-3.5 shadow-xs">
              <div className="text-[11px] font-semibold text-[#6E5543]">{t('Vốn Tồn kho (3001+9005)', 'Inventory Cost (3001+9005)')}</div>
              <div className="text-2xl font-extrabold text-[#B45309] mt-1">{fmtShortVnd(kpis.inv_cost_total)}</div>
              <div className="text-[11px] text-[#6E5543] mt-1">
                Fac: <strong>{((kpis.inv_cost_factory / Math.max(1, kpis.inv_cost_total)) * 100).toFixed(1)}%</strong> · Trd: <strong>{((kpis.inv_cost_trading / Math.max(1, kpis.inv_cost_total)) * 100).toFixed(1)}%</strong>
              </div>
            </div>
          </div>

          {/* Tier A / B / C / D Clickable Distribution Strip */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {(['A', 'B', 'C', 'D'] as const).map(tier => {
              const st = TIER_STYLES[tier];
              const cnt = kpis.tier_counts?.[tier] || 0;
              return (
                <button
                  key={tier}
                  type="button"
                  onClick={() => {
                    setTierFilter(tier);
                    setActiveTab('scorecard');
                  }}
                  className={`${st.bg} border ${st.border} rounded-2xl p-3 text-left hover:shadow-sm transition cursor-pointer flex items-center justify-between`}
                >
                  <div>
                    <div className={`text-xs font-extrabold ${st.text}`}>{lang === 'en' ? st.labelEn : st.labelVi}</div>
                    <div className="text-[11px] text-[#6E5543] mt-0.5">
                      {tier === 'A' ? t('>= 80 điểm', '>= 80 pts') : tier === 'B' ? t('65 – 79.9 điểm', '65 – 79.9 pts') : tier === 'C' ? t('50 – 64.9 điểm', '50 – 64.9 pts') : t('< 50 điểm', '< 50 pts')}
                    </div>
                  </div>
                  <div className={`text-2xl font-black ${st.text}`}>{cnt}</div>
                </button>
              );
            })}
          </div>

          {/* Lazy Recharts Visualizations */}
          <Suspense fallback={<div className="p-8 text-center text-xs text-[#6E5543] bg-[#FFFDF9] rounded-2xl border border-[#E6DDD1]">{t('Đang tải biểu đồ phân tích...', 'Loading charts...')}</div>}>
            <SupplierEvaluationCharts
              factoryTop5={data?.charts?.factory_top5 || []}
              tradingTop5={data?.charts?.trading_top5 || []}
              monthlyTrend={data?.charts?.monthly_trend || []}
              onSelectSupplier={jumpToSupplierSkus}
            />
          </Suspense>

          {/* Actionable Alerts Strip (Unpaid AP + High Dead Stock) */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="bg-[#FFFDF9] rounded-2xl border border-[#E6DDD1] p-4 shadow-xs">
              <div className="text-xs font-extrabold text-[#3B281A] mb-2.5 flex items-center gap-1.5">
                <Award className="w-4 h-4 text-emerald-700" />
                {t('Top 5 Nhà Cung Cấp Điểm Cao Nhất (Scorecard 70/30)', 'Top 5 Highest-Scoring Suppliers')}
              </div>
              <div className="space-y-1.5">
                {scorecard.slice(0, 5).map(s => {
                  const st = TIER_STYLES[s.tier];
                  return (
                    <div
                      key={s.supplier_code}
                      onClick={() => jumpToSupplierSkus(s.supplier_code)}
                      className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#FAF7F2] hover:bg-[#F3ECE1] cursor-pointer transition text-xs"
                    >
                      <div className="min-w-0">
                        <span className="font-mono text-[11px] text-[#6E5543] mr-1.5">#{s.rank}</span>
                        <span className="font-bold text-[#3B281A]">{s.short_name}</span>
                        <span className="text-[10px] text-[#6E5543] ml-1.5">({s.supplier_code})</span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-[11px] font-semibold text-[#234E36]">{fmtShortVnd(s.rev_excl_vat_2026)}</span>
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold border ${st.bg} ${st.text} ${st.border}`}>
                          {s.tier} · {s.total_score}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="bg-[#FFFDF9] rounded-2xl border border-[#E6DDD1] p-4 shadow-xs">
              <div className="text-xs font-extrabold text-[#3B281A] mb-2.5 flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 text-amber-600" />
                {t('Cảnh báo Cần Xử lý (Công nợ chưa TT · Dead Stock · Tồn > 18M)', 'Action Alerts (Unpaid AP · Dead Stock · Overstock)')}
              </div>
              <div className="space-y-1.5 max-h-[220px] overflow-y-auto pr-1">
                {scorecard
                  .filter(s => s.unpaid_2026 > 0 || s.dead_stock_cost > 30_000_000 || (s.stock_cover_months >= 18 && s.inv_cost_total > 100_000_000))
                  .slice(0, 6)
                  .map(s => (
                    <div
                      key={s.supplier_code}
                      onClick={() => jumpToSupplierSkus(s.supplier_code)}
                      className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-amber-50/70 hover:bg-amber-100/70 border border-amber-200/70 cursor-pointer transition text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-bold text-[#3B281A] truncate">{s.short_name} ({s.supplier_code})</div>
                        <div className="text-[11px] text-amber-900 truncate">{lang === 'en' ? (s.action_rec_en || s.action_rec) : s.action_rec}</div>
                      </div>
                      <ArrowUpRight className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                    </div>
                  ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ═══════════════════ TAB 2: SCORECARD 70/30 ═══════════════════ */}
      {activeTab === 'scorecard' && (
        <div className="space-y-3">
          {/* Compact Dropdown Filter Bar */}
          <div className="bg-[#FFFDF9] rounded-2xl border border-[#E6DDD1] p-3 flex flex-wrap items-center gap-2 shadow-xs">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-3.5 h-3.5 text-[#8A7360] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQ}
                onChange={e => setSearchQ(e.target.value)}
                placeholder={t('Tìm theo mã NCC, tên NCC, đề xuất...', 'Search supplier code, name...')}
                className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-[#D6BCA5] bg-white text-xs text-[#3B281A] focus:outline-none focus:border-[#3B281A]"
              />
            </div>

            <select
              value={groupFilter}
              onChange={e => setGroupFilter(e.target.value as any)}
              className="px-2.5 py-1.5 rounded-xl border border-[#D6BCA5] bg-white text-xs font-semibold text-[#3B281A] cursor-pointer"
            >
              <option value="ALL">{t(`Nhóm NCC: Tất cả (${scorecard.length})`, `Group: All (${scorecard.length})`)}</option>
              <option value="FACTORY">Factory / Manufacturer ({kpis?.factory_count || 0})</option>
              <option value="TRADING">Trading / Wholeseller ({kpis?.trading_count || 0})</option>
            </select>

            <select
              value={tierFilter}
              onChange={e => setTierFilter(e.target.value as any)}
              className="px-2.5 py-1.5 rounded-xl border border-[#D6BCA5] bg-white text-xs font-semibold text-[#3B281A] cursor-pointer"
            >
              <option value="ALL">{t('Xếp hạng: Tất cả Tier', 'Tier: All')}</option>
              <option value="A">{t('Tier A (>= 80 điểm)', 'Tier A (>= 80 pts)')}</option>
              <option value="B">{t('Tier B (65–79.9 điểm)', 'Tier B (65–79.9 pts)')}</option>
              <option value="C">{t('Tier C (50–64.9 điểm)', 'Tier C (50–64.9 pts)')}</option>
              <option value="D">{t('Tier D (< 50 điểm)', 'Tier D (< 50 pts)')}</option>
            </select>

            <select
              value={coopFilter}
              onChange={e => setCoopFilter(e.target.value)}
              className="px-2.5 py-1.5 rounded-xl border border-[#D6BCA5] bg-white text-xs font-semibold text-[#3B281A] cursor-pointer"
            >
              <option value="ALL">{t('Hợp tác: Tất cả', 'Cooperation: All')}</option>
              <option value="Có giao dịch cả 2025 và 2026">{t('Có giao dịch cả 2025 & 2026', 'Active in both 2025 & 2026')}</option>
              <option value="NCC mới phát sinh năm 2026">{t('Nhà cung cấp mới năm 2026', 'New Supplier in 2026')}</option>
              <option value="Chỉ phát sinh 2025">{t('Chỉ phát sinh năm 2025', '2025 Only (Inactive 2026)')}</option>
              <option value="Chưa phát sinh PO 2025-2026">{t('Chưa phát sinh PO 2025–2026', 'No POs in 2025–2026')}</option>
            </select>
          </div>

          {/* Scorecard Table */}
          <div className="bg-[#FFFDF9] rounded-2xl border border-[#E6DDD1] overflow-hidden shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="bg-[#F8F4EC] border-b border-[#E6DDD1] text-[#4E3828] text-[11px]">
                    <th onClick={() => toggleScSort('total_score')} className="py-2.5 px-2.5 text-left font-bold cursor-pointer hover:text-[#224B85] select-none">{t('Xếp hạng / Điểm tổng', 'Tier & Total Score')}{arrow(scSortKey, scSortDir, 'total_score')}</th>
                    <th onClick={() => toggleScSort('short_name')} className="py-2.5 px-2.5 text-left font-bold min-w-[190px] cursor-pointer hover:text-[#224B85] select-none">{t('Nhà cung cấp', 'Supplier Name')}{arrow(scSortKey, scSortDir, 'short_name')}</th>
                    <th onClick={() => toggleScSort('quantitative_score')} className="py-2.5 px-2 text-center font-bold cursor-pointer hover:text-[#224B85] select-none">{t('Điểm Định lượng / Định tính', 'Quantitative / Qualitative')}{arrow(scSortKey, scSortDir, 'quantitative_score')}</th>
                    <th onClick={() => toggleScSort('po_val_2026')} className="py-2.5 px-2 text-right font-bold cursor-pointer hover:text-[#224B85] select-none">{t('Đơn đặt hàng (2025 → 2026)', 'Purchase Orders (2025 → 2026)')}{arrow(scSortKey, scSortDir, 'po_val_2026')}</th>
                    <th onClick={() => toggleScSort('rev_excl_vat_2026')} className="py-2.5 px-2 text-right font-bold cursor-pointer hover:text-[#224B85] select-none">{t('Doanh thu 2026 (Chưa VAT)', 'Revenue 2026 (Excl. VAT)')}{arrow(scSortKey, scSortDir, 'rev_excl_vat_2026')}</th>
                    <th onClick={() => toggleScSort('gmroi')} className="py-2.5 px-2 text-right font-bold cursor-pointer hover:text-[#224B85] select-none">{t('Biên lợi nhuận & GMROI', 'Gross Margin & GMROI')}{arrow(scSortKey, scSortDir, 'gmroi')}</th>
                    <th onClick={() => toggleScSort('inv_cost_total')} className="py-2.5 px-2 text-right font-bold cursor-pointer hover:text-[#224B85] select-none">{t('Giá trị tồn kho & Số tháng tồn', 'Inventory Cost & Stock Cover')}{arrow(scSortKey, scSortDir, 'inv_cost_total')}</th>
                    <th onClick={() => toggleScSort('active_sku_ratio_pct')} className="py-2.5 px-2 text-right font-bold cursor-pointer hover:text-[#224B85] select-none">{t('Tỷ lệ SKU bán được & Tồn chết', 'Active SKU Ratio & Dead Stock')}{arrow(scSortKey, scSortDir, 'active_sku_ratio_pct')}</th>
                    <th onClick={() => toggleScSort('fill_rate_pct')} className="py-2.5 px-2 text-center font-bold cursor-pointer hover:text-[#224B85] select-none">{t('Tỷ lệ giao đủ & Lead Time', 'Fill Rate & Lead Time')}{arrow(scSortKey, scSortDir, 'fill_rate_pct')}</th>
                    <th className="py-2.5 px-2.5 text-left font-bold min-w-[180px]">{t('Đề xuất hành động & Liên kết', 'Recommended Action & Links')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFE7DC]">
                  {filteredScorecard.map(s => {
                    const st = TIER_STYLES[s.tier];
                    return (
                      <tr key={s.supplier_code} className="hover:bg-[#FAF7F2] transition">
                        <td className="py-2.5 px-2.5 align-top whitespace-nowrap">
                          <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-extrabold border ${st.bg} ${st.text} ${st.border}`}>
                            {s.tier} · {s.total_score}
                          </span>
                          <div className="text-[10px] text-[#8A7360] mt-0.5 font-mono">{t(`Hạng #${s.rank}`, `Rank #${s.rank}`)}</div>
                        </td>
                        <td className="py-2.5 px-2.5 align-top">
                          <button
                            type="button"
                            onClick={() => jumpToSupplierSkus(s.supplier_code)}
                            className="font-bold text-[#3B281A] hover:text-[#224B85] hover:underline text-left cursor-pointer"
                          >
                            {s.short_name}
                          </button>
                          <div className="text-[10px] text-[#6E5543] flex flex-wrap items-center gap-1 mt-0.5">
                            <span className="font-mono bg-[#F3ECE1] px-1.5 py-0.2 rounded">{s.supplier_code}</span>
                            <span className={s.group_code === 'FACTORY' ? 'text-[#7B4B94] font-semibold' : 'text-[#224B85] font-semibold'}>
                              {s.group_code === 'FACTORY' ? 'Factory' : 'Trading'}
                            </span>
                            {s.payment_term_code && (
                              <span className="bg-white border border-[#E6DDD1] px-1 rounded text-[9px]">{s.payment_term_code}</span>
                            )}
                          </div>
                          <div className="text-[10px] text-[#8A7360] mt-0.5">{lang === 'en' ? (s.cooperation_status_en || s.cooperation_status) : s.cooperation_status}</div>
                        </td>
                        <td className="py-2.5 px-2 align-top text-center whitespace-nowrap">
                          <div className="text-[11px] font-semibold text-[#3B281A]">
                            <span title={t('Định lượng (tối đa 70)', 'Quantitative (max 70)')}>{s.quantitative_score}</span>
                            <span className="text-[#8A7360] mx-0.5">+</span>
                            <span className="text-amber-700" title={t('Định tính 3 phòng ban (12-8-10 = 30)', '3-Dept Qualitative (12-8-10 = 30)')}>{s.qualitative_score}</span>
                          </div>
                          <div className="flex items-center justify-center gap-1 mt-0.5 text-[9px] font-mono">
                            <span className={s.dept_scores?.product?.rated ? 'text-emerald-700 font-bold' : 'text-[#A89A8D]'} title={`Product: ${s.dept_scores?.product?.score ?? 9.6}/12`}>
                              {s.dept_scores?.product?.rated ? '✓P' : '○P'}
                            </span>
                            <span className={s.dept_scores?.ops?.rated ? 'text-emerald-700 font-bold' : 'text-[#A89A8D]'} title={`Operations: ${s.dept_scores?.ops?.score ?? 6.4}/8`}>
                              {s.dept_scores?.ops?.rated ? '✓O' : '○O'}
                            </span>
                            <span className={s.dept_scores?.sales?.rated ? 'text-emerald-700 font-bold' : 'text-[#A89A8D]'} title={`Sales: ${s.dept_scores?.sales?.score ?? 8.0}/10`}>
                              {s.dept_scores?.sales?.rated ? '✓S' : '○S'}
                            </span>
                          </div>
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => openRatingModal(s)}
                              className={`mt-1 px-2 py-0.5 rounded-lg text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer border transition ${
                                (s.rated_depts_count || 0) > 0
                                  ? 'bg-amber-50 border-amber-300 text-amber-800 hover:bg-amber-100'
                                  : 'bg-white border-[#D6BCA5] text-[#6E5543] hover:bg-[#F8F4EC]'
                              }`}
                            >
                              <Star className="w-2.5 h-2.5 fill-amber-400 text-amber-500" />
                              {(s.rated_depts_count || 0) > 0 ? `${t('Sửa', 'Edit')} (${s.rated_depts_count}/3)` : t('Chấm 30%', 'Rate 30%')}
                            </button>
                          )}
                        </td>
                        <td className="py-2.5 px-2 align-top text-right whitespace-nowrap">
                          <div className="font-bold text-[#3B281A]">
                            {s.po_count_2025} → {s.po_count_2026} <span className="text-[10px] font-normal text-[#6E5543]">PO</span>
                          </div>
                          <div className="text-[10px] text-[#6E5543]">{fmtShortVnd(s.po_val_2026)}</div>
                          {s.po_yoy_pct !== null && (
                            <div className={`text-[10px] font-semibold inline-flex items-center gap-0.5 ${s.po_yoy_pct >= 0 ? 'text-emerald-700' : 'text-rose-600'}`}>
                              {s.po_yoy_pct >= 0 ? <TrendingUp className="w-2.5 h-2.5" /> : <TrendingDown className="w-2.5 h-2.5" />}
                              {s.po_yoy_pct > 0 ? '+' : ''}{s.po_yoy_pct}%
                            </div>
                          )}
                          {s.unpaid_2026 > 0 && (
                            <div className="text-[10px] font-bold text-rose-700">{t('Công nợ:', 'Unpaid:')} {fmtShortVnd(s.unpaid_2026)}</div>
                          )}
                        </td>
                        <td className="py-2.5 px-2 align-top text-right whitespace-nowrap">
                          <div className="font-bold text-[#234E36]">{fmtShortVnd(s.rev_excl_vat_2026)}</div>
                          <div className="text-[10px] text-[#6E5543]">{fmtNum(s.sales_qty_2026)} pcs</div>
                        </td>
                        <td className="py-2.5 px-2 align-top text-right whitespace-nowrap">
                          <div className="font-semibold text-[#3B281A]">{s.avg_margin_pct}%</div>
                          <div className={`text-[10px] font-bold ${s.gmroi >= 1.2 ? 'text-emerald-700' : s.gmroi >= 0.6 ? 'text-amber-700' : 'text-rose-700'}`}>
                            GMROI: {s.gmroi}x
                          </div>
                        </td>
                        <td className="py-2.5 px-2 align-top text-right whitespace-nowrap">
                          <div className="font-bold text-[#B45309]">{fmtShortVnd(s.inv_cost_total)}</div>
                          <div className="text-[10px] text-[#6E5543]">
                            {fmtNum(s.inv_qty_total)} pcs ({fmtNum(s.inv_qty_3001)}/{fmtNum(s.inv_qty_9005)})
                          </div>
                          <div className={`text-[10px] font-semibold ${s.stock_cover_months > 12 ? 'text-rose-700' : s.stock_cover_months > 6 ? 'text-amber-700' : 'text-emerald-700'}`}>
                            Cover: {s.stock_cover_months >= 99 ? '>99M' : `${s.stock_cover_months}M`}
                          </div>
                        </td>
                        <td className="py-2.5 px-2 align-top text-right whitespace-nowrap">
                          <div className="font-semibold text-[#3B281A]">{s.active_sku_ratio_pct}%</div>
                          <div className="text-[10px] text-[#6E5543]">{s.sku_active}/{s.sku_total} SKU</div>
                          {s.dead_stock_skus > 0 && (
                            <div className="text-[10px] font-semibold text-rose-700">
                              Dead: {s.dead_stock_skus} ({fmtShortVnd(s.dead_stock_cost)})
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-2 align-top text-center whitespace-nowrap">
                          <div className="text-[11px] font-semibold text-[#3B281A]">
                            {s.fill_rate_pct !== null ? `${s.fill_rate_pct}%` : '—'}
                          </div>
                          <div className="text-[10px] text-[#6E5543]">
                            LT: {s.avg_lead_time_days !== null ? `${s.avg_lead_time_days}d` : '—'}
                          </div>
                          {(s.adjust_slip_count > 0 || s.qc_defect_count > 0) && (
                            <div className="text-[10px] font-bold text-rose-700">
                              Adj: {s.adjust_slip_count} · QC: {s.qc_defect_count}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-2.5 align-top">
                          <div className="text-[11px] text-[#3B281A] leading-snug mb-1.5">{lang === 'en' ? (s.action_rec_en || s.action_rec) : s.action_rec}</div>
                          <div className="flex flex-wrap items-center gap-1">
                            <button
                              type="button"
                              onClick={() => jumpToSupplierSkus(s.supplier_code)}
                              className="px-1.5 py-0.5 rounded bg-[#F8F4EC] hover:bg-[#EFE7DC] text-[#3B281A] text-[10px] font-bold cursor-pointer"
                            >
                              SKU Heatmap
                            </button>
                            {onOpenSupplierDirectory && (
                              <button
                                type="button"
                                onClick={() => onOpenSupplierDirectory(s.supplier_code)}
                                className="px-1.5 py-0.5 rounded bg-[#FAF7F2] border border-[#E6DDD1] hover:bg-[#EFE7DC] text-[#6E5543] text-[10px] font-semibold cursor-pointer"
                              >
                                {t('Hồ sơ NCC ↗', 'Supplier Profile ↗')}
                              </button>
                            )}
                            {onOpenPaymentAp && s.unpaid_2026 > 0 && (
                              <button
                                type="button"
                                onClick={() => onOpenPaymentAp(s.supplier_code)}
                                className="px-1.5 py-0.5 rounded bg-rose-50 border border-rose-200 hover:bg-rose-100 text-rose-800 text-[10px] font-bold cursor-pointer"
                              >
                                {t('Công nợ ↗', 'AP Tracking ↗')}
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {filteredScorecard.length === 0 && (
                    <tr>
                      <td colSpan={10} className="py-8 text-center text-xs text-[#6E5543]">
                        {t('Không có nhà cung cấp nào khớp bộ lọc.', 'No suppliers match your filters.')}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ═══════════════════ TAB 3: SKU HEATMAP T1-T12 ═══════════════════ */}
      {activeTab === 'skus' && (
        <div className="space-y-3">
          {/* Supplier Selector & Actions Bar */}
          <div className="bg-[#FFFDF9] rounded-2xl border border-[#E6DDD1] p-3 flex flex-wrap items-center justify-between gap-2 shadow-xs">
            <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[260px]">
              <select
                value={selectedSupCode}
                onChange={e => setSelectedSupCode(e.target.value)}
                className="px-3 py-1.5 rounded-xl border border-[#3B281A] bg-white text-xs font-bold text-[#3B281A] max-w-[340px] cursor-pointer"
              >
                {scorecard.map(s => (
                  <option key={s.supplier_code} value={s.supplier_code}>
                    [{s.supplier_code}] {s.short_name} — Tier {s.tier} ({s.total_score}{t(' điểm', ' pts')}) · {s.sku_total} SKU
                  </option>
                ))}
              </select>

              <select
                value={skuFilter}
                onChange={e => setSkuFilter(e.target.value as any)}
                className="px-2.5 py-1.5 rounded-xl border border-[#D6BCA5] bg-white text-xs font-semibold text-[#3B281A] cursor-pointer"
              >
                <option value="ALL">{t('Lọc SKU: Tất cả', 'Filter: All SKUs')}</option>
                <option value="ACTIVE">{t('Đang có doanh số (>0)', 'Active Sales (>0)')}</option>
                <option value="DEAD">{t('Dead Stock (Bán = 0, Tồn > 0)', 'Dead Stock (0 sales)')}</option>
                <option value="LOW">{t('Low Stock (Sắp hết hàng)', 'Low Stock Alert')}</option>
              </select>

              <div className="relative min-w-[170px]">
                <Search className="w-3.5 h-3.5 text-[#8A7360] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={skuSearch}
                  onChange={e => setSkuSearch(e.target.value)}
                  placeholder={t('Tìm Barcode / Tên SP...', 'Search Barcode / Name...')}
                  className="pl-8 pr-3 py-1.5 rounded-xl border border-[#D6BCA5] bg-white text-xs text-[#3B281A] w-full"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {canCreate && onCreatePo && (
                <button
                  type="button"
                  disabled={checkedBarcodes.size === 0}
                  onClick={handleCreatePoFromSelectedSkus}
                  className="px-3 py-1.5 rounded-xl bg-[#3B281A] hover:bg-[#523926] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
                >
                  <ShoppingBag className="w-3.5 h-3.5" />
                  {t(`Tạo PO mới (${checkedBarcodes.size} SKU)`, `Create PO (${checkedBarcodes.size} SKUs)`)}
                </button>
              )}
              {selectedSupplierRow && canEdit && (
                <button
                  type="button"
                  onClick={() => openRatingModal(selectedSupplierRow)}
                  className="px-3 py-1.5 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-500" />
                  {t('Chấm điểm 30%', 'Rate 30%')}
                </button>
              )}
            </div>
          </div>

          {/* Selected Supplier Mini-Summary Strip */}
          {selectedSupplierRow && (
            <div className="bg-[#F8F4EC] rounded-2xl border border-[#E6DDD1] px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div>
                <span className="font-extrabold text-[#3B281A]">{selectedSupplierRow.supplier_name}</span>
                <span className="ml-2 font-mono text-[11px] text-[#6E5543]">({selectedSupplierRow.supplier_code})</span>
                <span className="ml-2 text-[11px] text-[#6E5543]">· {selectedSupplierRow.supplier_group}</span>
              </div>
              <div className="flex flex-wrap items-center gap-4 text-[11px]">
                <span>{t('Doanh thu 2026:', 'Revenue 2026:')} <strong className="text-[#234E36]">{fmtVnd(selectedSupplierRow.rev_excl_vat_2026)}</strong></span>
                <span>{t('Tồn kho (3001+9005):', 'Inventory (3001+9005):')} <strong className="text-[#B45309]">{fmtVnd(selectedSupplierRow.inv_cost_total)}</strong></span>
                <span>{t('Hàng tồn chết:', 'Dead Stock:')} <strong className="text-rose-700">{selectedSupplierRow.dead_stock_skus} SKU ({fmtShortVnd(selectedSupplierRow.dead_stock_cost)})</strong></span>
                <span>GMROI: <strong className="text-[#3B281A]">{selectedSupplierRow.gmroi}x</strong></span>
              </div>
            </div>
          )}

          {/* SKU Heatmap Table */}
          <div className="bg-[#FFFDF9] rounded-2xl border border-[#E6DDD1] overflow-hidden shadow-xs">
            {loadingSkus ? (
              <div className="p-8 text-center text-xs text-[#6E5543]">{t('Đang tải chi tiết SKU & Heatmap T1–T12...', 'Loading SKU Heatmap...')}</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-[11px] border-collapse">
                  <thead>
                    <tr className="bg-[#F8F4EC] border-b border-[#E6DDD1] text-[#4E3828]">
                      <th className="py-2 px-2 text-center w-8">
                        <input
                          type="checkbox"
                          checked={filteredSkus.length > 0 && filteredSkus.every(r => checkedBarcodes.has(r.barcode_n))}
                          onChange={e => {
                            if (e.target.checked) setCheckedBarcodes(new Set(filteredSkus.map(r => r.barcode_n)));
                            else setCheckedBarcodes(new Set());
                          }}
                        />
                      </th>
                      <th onClick={() => toggleSkuSort('product_name')} className="py-2 px-2 text-left font-bold min-w-[180px] cursor-pointer hover:text-[#224B85] select-none">{t('Mã Barcode / Tên sản phẩm', 'Barcode / Product Name')}{arrow(skuSortKey, skuSortDir, 'product_name')}</th>
                      {Array.from({ length: 12 }, (_, i) => (
                        <th key={i} className="py-2 px-1 text-center font-bold w-8">{t(`Tháng ${i + 1}`, `M${i + 1}`)}</th>
                      ))}
                      <th onClick={() => toggleSkuSort('qty_total')} className="py-2 px-2 text-right font-bold cursor-pointer hover:text-[#224B85] select-none">{t('Tổng số lượng bán', 'Total Sales Qty')}{arrow(skuSortKey, skuSortDir, 'qty_total')}</th>
                      <th onClick={() => toggleSkuSort('rev_excl_vat')} className="py-2 px-2 text-right font-bold cursor-pointer hover:text-[#224B85] select-none">{t('Doanh thu (Chưa VAT)', 'Revenue (Excl. VAT)')}{arrow(skuSortKey, skuSortDir, 'rev_excl_vat')}</th>
                      <th onClick={() => toggleSkuSort('inv_qty_total')} className="py-2 px-2 text-right font-bold cursor-pointer hover:text-[#224B85] select-none">{t('Tồn kho (3001 / 9005)', 'Inventory Qty (3001 / 9005)')}{arrow(skuSortKey, skuSortDir, 'inv_qty_total')}</th>
                      <th onClick={() => toggleSkuSort('inv_cost_total')} className="py-2 px-2 text-right font-bold cursor-pointer hover:text-[#224B85] select-none">{t('Giá trị tồn kho', 'Inventory Cost')}{arrow(skuSortKey, skuSortDir, 'inv_cost_total')}</th>
                      <th className="py-2 px-2 text-center font-bold">{t('Trạng thái tồn kho', 'Inventory Status')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EFE7DC]">
                    {filteredSkus.map(r => (
                      <tr key={r.barcode_n} className="hover:bg-[#FAF7F2]">
                        <td className="py-1.5 px-2 text-center">
                          <input
                            type="checkbox"
                            checked={checkedBarcodes.has(r.barcode_n)}
                            onChange={e => {
                              const next = new Set(checkedBarcodes);
                              if (e.target.checked) next.add(r.barcode_n);
                              else next.delete(r.barcode_n);
                              setCheckedBarcodes(next);
                            }}
                          />
                        </td>
                        <td className="py-1.5 px-2">
                          <div className="font-semibold text-[#3B281A] truncate max-w-[230px]" title={pName(r.barcode_n, r.product_name_full || r.product_name, r.product_name_en)}>
                            {pName(r.barcode_n, r.product_name_full || r.product_name, r.product_name_en)}
                          </div>
                          <div className="text-[10px] font-mono text-[#8A7360]">
                            {r.barcode_n} {r.sample_code ? `· ${r.sample_code}` : ''}
                          </div>
                        </td>
                        {(r.monthly_qty || []).map((q: number, idx: number) => (
                          <td key={idx} className={`py-1.5 px-1 text-center font-mono text-[10px] border-x border-[#F5EFE6] ${heatCellClass(q)}`}>
                            {q > 0 ? q : '·'}
                          </td>
                        ))}
                        <td className="py-1.5 px-2 text-right font-bold text-[#3B281A]">{fmtNum(r.qty_total)}</td>
                        <td className="py-1.5 px-2 text-right font-semibold text-[#234E36]">{fmtShortVnd(r.rev_excl_vat)}</td>
                        <td className="py-1.5 px-2 text-right text-[#6E5543]">
                          <strong>{fmtNum(r.inv_qty_3001)}</strong> / {fmtNum(r.inv_qty_9005)}
                        </td>
                        <td className="py-1.5 px-2 text-right font-semibold text-[#B45309]">{fmtShortVnd(r.inv_cost_total)}</td>
                        <td className="py-1.5 px-2 text-center whitespace-nowrap">
                          {r.is_dead_stock ? (
                            <div className="inline-flex items-center gap-1">
                              <span className="px-1.5 py-0.5 rounded bg-rose-50 border border-rose-200 text-rose-700 text-[10px] font-bold">Dead</span>
                              {onProposeClearance && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onProposeClearance({
                                      barcode: r.barcode_n,
                                      product_name: r.product_name_full || r.product_name,
                                      supplier_name: selectedSupplierRow?.supplier_name || '',
                                      stock_3001: Number(r.inv_qty_3001) || 0,
                                      stock_9005: Number(r.inv_qty_9005) || 0,
                                      cost_price: Number(r.unit_cost) || 0,
                                      retail_price: Number(r.retail_price) || 0,
                                      tied_capital_vnd: Number(r.inv_cost_total) || 0,
                                      source_reason: 'Supplier Eval Dead Stock (0 sales 2026)',
                                    })
                                  }
                                  className="px-1.5 py-0.5 rounded bg-[#3B281A] text-white text-[10px] font-bold hover:bg-[#523926] cursor-pointer"
                                  title={t('Đề xuất Clearance (RACI #5)', 'Propose Clearance')}
                                >
                                  Clearance ↗
                                </button>
                              )}
                            </div>
                          ) : r.is_low_stock ? (
                            <span className="px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-800 text-[10px] font-bold">Low Stock</span>
                          ) : (
                            <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 text-[10px] font-semibold">OK</span>
                          )}
                        </td>
                      </tr>
                    ))}
                    {filteredSkus.length === 0 && (
                      <tr>
                        <td colSpan={19} className="py-8 text-center text-xs text-[#6E5543]">
                          {t('Nhà cung cấp này chưa có dữ liệu SKU bán/tồn hoặc không khớp bộ lọc.', 'No SKU rows found.')}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ═══════════════════ TAB 4: PO LEDGER & CLOUD RECEIPTS ═══════════════════ */}
      {activeTab === 'ledger' && (
        <div className="space-y-3">
          <div className="bg-[#FFFDF9] rounded-2xl border border-[#E6DDD1] p-3 flex flex-wrap items-center justify-between gap-2 shadow-xs">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex bg-[#F8F4EC] border border-[#E6DDD1] rounded-xl p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setLedgerMode('PO')}
                  className={`px-3 py-1 rounded-lg font-bold cursor-pointer ${ledgerMode === 'PO' ? 'bg-[#3B281A] text-white' : 'text-[#6E5543]'}`}
                >
                  {t(`Lịch sử PO 2025–2026 (${filteredLedgerPo.length})`, `PO Ledger (${filteredLedgerPo.length})`)}
                </button>
                <button
                  type="button"
                  onClick={() => setLedgerMode('RECEIPTS')}
                  className={`px-3 py-1 rounded-lg font-bold cursor-pointer ${ledgerMode === 'RECEIPTS' ? 'bg-[#3B281A] text-white' : 'text-[#6E5543]'}`}
                >
                  {t(`Phiếu nhập Cloud 3001/9005 (${filteredReceipts.length})`, `Cloud Receipts (${filteredReceipts.length})`)}
                </button>
              </div>

              {ledgerMode === 'PO' ? (
                <>
                  <select value={ledgerYear} onChange={e => setLedgerYear(e.target.value as any)} className="px-2.5 py-1.5 rounded-xl border border-[#D6BCA5] bg-white text-xs font-semibold text-[#3B281A]">
                    <option value="ALL">{t('Năm: 2025 & 2026', 'Year: 2025 & 2026')}</option>
                    <option value="2026">{t('Chỉ năm 2026', '2026 Only')}</option>
                    <option value="2025">{t('Chỉ năm 2025', '2025 Only')}</option>
                  </select>
                  <select value={ledgerType} onChange={e => setLedgerType(e.target.value as any)} className="px-2.5 py-1.5 rounded-xl border border-[#D6BCA5] bg-white text-xs font-semibold text-[#3B281A]">
                    <option value="ALL">{t('Loại đơn hàng: Tất cả', 'Order Type: All')}</option>
                    <option value="COMMERCIAL">{t('PO Thương mại', 'Commercial PO')}</option>
                    <option value="SAMPLE">{t('PO Hàng mẫu (Sample)', 'Sample PO')}</option>
                  </select>
                </>
              ) : (
                <select value={ledgerStore} onChange={e => setLedgerStore(e.target.value as any)} className="px-2.5 py-1.5 rounded-xl border border-[#D6BCA5] bg-white text-xs font-semibold text-[#3B281A]">
                  <option value="ALL">{t('Kho: 3001 & 9005', 'Warehouse: 3001 & 9005')}</option>
                  <option value="3001">{t('Cửa hàng Store 3001', 'Store 3001')}</option>
                  <option value="9005">{t('Kho 9005 (DC)', 'Warehouse 9005 (DC)')}</option>
                </select>
              )}

              <select value={ledgerSup} onChange={e => setLedgerSup(e.target.value)} className="px-2.5 py-1.5 rounded-xl border border-[#D6BCA5] bg-white text-xs font-semibold text-[#3B281A] max-w-[200px]">
                <option value="">{t(`Tất cả Nhà cung cấp (${scorecard.length})`, `All Suppliers (${scorecard.length})`)}</option>
                {scorecard.map(s => (
                  <option key={s.supplier_code} value={s.supplier_code}>{s.supplier_code} · {s.short_name}</option>
                ))}
              </select>

              <div className="relative min-w-[180px]">
                <Search className="w-3.5 h-3.5 text-[#8A7360] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={ledgerQ}
                  onChange={e => setLedgerQ(e.target.value)}
                  placeholder={t('Tìm PO Cloud, BN-, Slip, IV...', 'Search PO Cloud, Slip...')}
                  className="pl-8 pr-3 py-1.5 rounded-xl border border-[#D6BCA5] bg-white text-xs text-[#3B281A] w-full"
                />
              </div>
            </div>

            {canCreate && (
              <div>
                <input ref={csvInputRef} type="file" accept=".csv" className="hidden" onChange={handleUploadReceiptsCsv} />
                <button
                  type="button"
                  onClick={() => csvInputRef.current?.click()}
                  disabled={uploadingCsv}
                  className="px-3 py-1.5 rounded-xl bg-[#224B85] hover:bg-[#1B3C6B] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <UploadCloud className="w-3.5 h-3.5" />
                  {uploadingCsv ? t('Đang nạp...', 'Importing...') : t('Nạp CSV Cloud Receipts', 'Upload Cloud Receipts CSV')}
                </button>
              </div>
            )}
          </div>

          <div className="bg-[#FFFDF9] rounded-2xl border border-[#E6DDD1] overflow-hidden shadow-xs">
            {loadingLedger ? (
              <div className="p-8 text-center text-xs text-[#6E5543]">{t('Đang tải dữ liệu đối soát...', 'Loading ledger...')}</div>
            ) : ledgerMode === 'PO' ? (
              <div className="overflow-x-auto max-h-[540px]">
                <table className="w-full text-[11px] border-collapse">
                  <thead className="sticky top-0 bg-[#F8F4EC] border-b border-[#E6DDD1] text-[#4E3828]">
                    <tr>
                      <th onClick={() => togglePoSort('year')} className="py-2 px-2 text-left font-bold cursor-pointer hover:text-[#224B85] select-none">{t('Năm', 'Year')}{arrow(poSortKey, poSortDir, 'year')}</th>
                      <th onClick={() => togglePoSort('order_date')} className="py-2 px-2 text-left font-bold cursor-pointer hover:text-[#224B85] select-none">{t('Ngày đặt hàng', 'Order Date')}{arrow(poSortKey, poSortDir, 'order_date')}</th>
                      <th onClick={() => togglePoSort('supplier_name')} className="py-2 px-2 text-left font-bold cursor-pointer hover:text-[#224B85] select-none">{t('Nhà cung cấp', 'Supplier')}{arrow(poSortKey, poSortDir, 'supplier_name')}</th>
                      <th onClick={() => togglePoSort('po_cloud_no')} className="py-2 px-2 text-left font-bold cursor-pointer hover:text-[#224B85] select-none">{t('Mã PO Cloud / Purchase Slip', 'PO Cloud / Purchase Slip')}{arrow(poSortKey, poSortDir, 'po_cloud_no')}</th>
                      <th onClick={() => togglePoSort('bn_po_no')} className="py-2 px-2 text-left font-bold cursor-pointer hover:text-[#224B85] select-none">{t('Mã PO Nội bộ (BN)', 'Internal PO No.')}{arrow(poSortKey, poSortDir, 'bn_po_no')}</th>
                      <th onClick={() => togglePoSort('po_type')} className="py-2 px-2 text-center font-bold cursor-pointer hover:text-[#224B85] select-none">{t('Loại đơn hàng', 'Order Type')}{arrow(poSortKey, poSortDir, 'po_type')}</th>
                      <th onClick={() => togglePoSort('total_qty')} className="py-2 px-2 text-right font-bold cursor-pointer hover:text-[#224B85] select-none">{t('Tổng số lượng', 'Total Quantity')}{arrow(poSortKey, poSortDir, 'total_qty')}</th>
                      <th onClick={() => togglePoSort('amount_excl_vat')} className="py-2 px-2 text-right font-bold cursor-pointer hover:text-[#224B85] select-none">{t('Giá trị chưa thuế', 'Amount (Excl. VAT)')}{arrow(poSortKey, poSortDir, 'amount_excl_vat')}</th>
                      <th onClick={() => togglePoSort('amount_incl_vat')} className="py-2 px-2 text-right font-bold cursor-pointer hover:text-[#224B85] select-none">{t('Tổng tiền sau thuế', 'Total (Incl. VAT)')}{arrow(poSortKey, poSortDir, 'amount_incl_vat')}</th>
                      <th className="py-2 px-2 text-left font-bold">{t('Số hóa đơn (Invoice)', 'Invoice No.')}</th>
                      <th onClick={() => togglePoSort('payment_status')} className="py-2 px-2 text-center font-bold cursor-pointer hover:text-[#224B85] select-none">{t('Trạng thái thanh toán', 'Payment Status')}{arrow(poSortKey, poSortDir, 'payment_status')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EFE7DC]">
                    {filteredLedgerPo.map(r => {
                      const unpaid = /chưa/i.test(String(r.payment_status || ''));
                      return (
                        <tr key={r.id} className="hover:bg-[#FAF7F2]">
                          <td className="py-1.5 px-2 font-mono font-bold text-[#3B281A]">{r.year}</td>
                          <td className="py-1.5 px-2 font-mono text-[#6E5543] whitespace-nowrap">{r.order_date || '—'}</td>
                          <td className="py-1.5 px-2">
                            <span className="font-mono text-[10px] text-[#6E5543] mr-1">{r.supplier_code}</span>
                            <span className="font-semibold text-[#3B281A]">{r.supplier_name}</span>
                          </td>
                          <td className="py-1.5 px-2 font-mono text-[#224B85] whitespace-nowrap">
                            {r.po_cloud_no || '—'} {r.purchase_slip_no ? `/ ${r.purchase_slip_no}` : ''}
                          </td>
                          <td className="py-1.5 px-2 font-mono text-[#3B281A] max-w-[180px] truncate" title={r.bn_po_no}>
                            {r.bn_po_no || '—'}
                          </td>
                          <td className="py-1.5 px-2 text-center whitespace-nowrap">
                            <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${r.po_type === 'SAMPLE' ? 'bg-purple-50 text-purple-800 border border-purple-200' : 'bg-[#F8F4EC] text-[#4E3828]'}`}>
                              {r.po_type === 'SAMPLE' ? t('Hàng mẫu', 'Sample') : t('Thương mại', 'Commercial')}
                            </span>
                          </td>
                          <td className="py-1.5 px-2 text-right font-mono">{r.total_qty ? fmtNum(r.total_qty) : '—'}</td>
                          <td className="py-1.5 px-2 text-right font-semibold text-[#3B281A]">{fmtVnd(r.amount_excl_vat)}</td>
                          <td className="py-1.5 px-2 text-right font-bold text-[#224B85]">{fmtVnd(r.amount_incl_vat)}</td>
                          <td className="py-1.5 px-2 font-mono text-[#6E5543]">{r.invoice_no || '—'}</td>
                          <td className="py-1.5 px-2 text-center whitespace-nowrap">
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${unpaid ? 'bg-rose-50 text-rose-700 border border-rose-200' : 'bg-emerald-50 text-emerald-700'}`}>
                              {unpaid ? t('Chưa thanh toán', 'Unpaid') : t('Đã thanh toán', 'Paid')}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="overflow-x-auto max-h-[540px]">
                <table className="w-full text-[11px] border-collapse">
                  <thead className="sticky top-0 bg-[#F8F4EC] border-b border-[#E6DDD1] text-[#4E3828]">
                    <tr>
                      <th onClick={() => toggleRcSort('store_code')} className="py-2 px-2 text-center font-bold cursor-pointer hover:text-[#224B85] select-none">{t('Mã Kho', 'Warehouse')}{arrow(rcSortKey, rcSortDir, 'store_code')}</th>
                      <th onClick={() => toggleRcSort('po_no')} className="py-2 px-2 text-left font-bold cursor-pointer hover:text-[#224B85] select-none">{t('Mã PO Cloud', 'PO Cloud No.')}{arrow(rcSortKey, rcSortDir, 'po_no')}</th>
                      <th onClick={() => toggleRcSort('purchased_date')} className="py-2 px-2 text-left font-bold cursor-pointer hover:text-[#224B85] select-none">{t('Ngày đặt → Ngày nhập', 'Order Date → Receipt Date')}{arrow(rcSortKey, rcSortDir, 'purchased_date')}</th>
                      <th onClick={() => toggleRcSort('supplier_name')} className="py-2 px-2 text-left font-bold cursor-pointer hover:text-[#224B85] select-none">{t('Nhà cung cấp', 'Supplier')}{arrow(rcSortKey, rcSortDir, 'supplier_name')}</th>
                      <th onClick={() => toggleRcSort('purchase_slip_no')} className="py-2 px-2 text-left font-bold cursor-pointer hover:text-[#224B85] select-none">{t('Phiếu nhập / Phiếu điều chỉnh', 'Purchase Slip / Adjust Slip')}{arrow(rcSortKey, rcSortDir, 'purchase_slip_no')}</th>
                      <th onClick={() => toggleRcSort('item_name')} className="py-2 px-2 text-left font-bold cursor-pointer hover:text-[#224B85] select-none">{t('Mã Barcode / Tên sản phẩm', 'Barcode / Product Name')}{arrow(rcSortKey, rcSortDir, 'item_name')}</th>
                      <th onClick={() => toggleRcSort('purchased_qty')} className="py-2 px-2 text-right font-bold cursor-pointer hover:text-[#224B85] select-none">{t('Số lượng nhập', 'Received Quantity')}{arrow(rcSortKey, rcSortDir, 'purchased_qty')}</th>
                      <th onClick={() => toggleRcSort('purchased_amount')} className="py-2 px-2 text-right font-bold cursor-pointer hover:text-[#224B85] select-none">{t('Giá trị nhập kho', 'Receipt Amount')}{arrow(rcSortKey, rcSortDir, 'purchased_amount')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EFE7DC]">
                    {filteredReceipts.slice(0, 300).map(r => {
                      const hasAdj = Boolean(r.adjust_slip_no);
                      const zeroQty = (Number(r.purchased_qty) || 0) <= 0;
                      return (
                        <tr key={r.id} className={`hover:bg-[#FAF7F2] ${hasAdj ? 'bg-rose-50/40' : zeroQty ? 'bg-amber-50/40' : ''}`}>
                          <td className="py-1.5 px-2 text-center font-mono font-bold">{r.store_code}</td>
                          <td className="py-1.5 px-2 font-mono text-[#224B85] font-semibold">{r.po_no}</td>
                          <td className="py-1.5 px-2 font-mono text-[#6E5543] whitespace-nowrap">
                            {r.order_date || '—'} → {r.purchased_date || t('Chưa nhập', 'Not received')}
                          </td>
                          <td className="py-1.5 px-2 max-w-[160px] truncate" title={r.supplier_name}>
                            <span className="font-mono text-[10px] text-[#6E5543] mr-1">{r.supplier_code}</span>
                            {r.supplier_name}
                          </td>
                          <td className="py-1.5 px-2 font-mono whitespace-nowrap">
                            {r.purchase_slip_no || '—'}
                            {hasAdj && (
                              <span className="ml-1 px-1.5 py-0.5 rounded bg-rose-100 text-rose-800 text-[10px] font-bold">
                                Adj: {r.adjust_slip_no}
                              </span>
                            )}
                          </td>
                          <td className="py-1.5 px-2 max-w-[220px] truncate" title={pName(r.barcode, r.item_name)}>
                            <span className="font-mono text-[10px] text-[#8A7360] mr-1">{r.barcode}</span>
                            {pName(r.barcode, r.item_name)}
                          </td>
                          <td className={`py-1.5 px-2 text-right font-bold ${zeroQty ? 'text-amber-700' : 'text-[#3B281A]'}`}>
                            {fmtNum(r.purchased_qty)}
                          </td>
                          <td className="py-1.5 px-2 text-right font-semibold text-[#234E36]">
                            {fmtVnd(r.purchased_amount)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ═══════════════════ 3-DEPARTMENT 360° QUALITATIVE RATING MODAL (12 - 8 - 10 = 30%) ═══════════════════ */}
      {ratingTarget && (() => {
        const pScore = Number((((ratingForm.product.c1 + ratingForm.product.c2) / 10) * 12).toFixed(1));
        const oScore = Number((((ratingForm.ops.c1 + ratingForm.ops.c2) / 10) * 8).toFixed(1));
        const sScore = Number((((ratingForm.sales.c1 + ratingForm.sales.c2) / 10) * 10).toFixed(1));
        const sum30 = Number((pScore + oScore + sScore).toFixed(1));
        const ds = ratingTarget.dept_scores || {};

        const deptCards: Array<{
          key: 'product' | 'ops' | 'sales';
          title: string;
          maxPts: number;
          score: number;
          editable: boolean;
          accent: string;
          c1Label: string;
          c2Label: string;
          notePlaceholder: string;
          ratedBy: string;
          ratedAt: string;
        }> = [
          {
            key: 'product',
            title: t('1. Phòng Product / Merchandise', '1. Product / Merchandise'),
            maxPts: 12,
            score: pScore,
            editable: canRateProduct,
            accent: 'border-[#7B4B94]/30 bg-[#FAF6FC]',
            c1Label: t('Chính sách Giá, MOQ & Chiết khấu thương mại', 'Pricing, MOQ & Commercial Rebates'),
            c2Label: t('Chính sách Đổi trả, Chứng từ pháp lý (ATTP/Công bố) & Hợp tác phát triển SP', 'Return Policy, Legal Compliance & Product Co-development'),
            notePlaceholder: t('Nhận xét của Product: giá vốn, MOQ, chứng từ pháp lý, đàm phán quý tới...', 'Product notes: cost, MOQ, legal certs, next-quarter negotiation...'),
            ratedBy: ds.product?.rated_by || '',
            ratedAt: ds.product?.rated_at || '',
          },
          {
            key: 'ops',
            title: t('2. Phòng Operations (Kho · QC · KTV)', '2. Operations (Warehouse · QC · Tech)'),
            maxPts: 8,
            score: oScore,
            editable: canRateOps,
            accent: 'border-[#224B85]/30 bg-[#F4F8FD]',
            c1Label: t('Chất lượng hàng hóa, đóng gói & quy cách kiện (QC / Độ bền / Dễ lắp)', 'Product Quality, Packaging & Carton Specs (QC / Durability / Assembly)'),
            c2Label: t('Kỷ luật giao nhận, chứng từ kho & hỗ trợ xử lý lỗi/bảo hành (BM-02/03)', 'Delivery Discipline, Warehouse Docs & Warranty/Defect Support'),
            notePlaceholder: t('Nhận xét của Operations: chất lượng kiện carton, tỷ lệ lỗi lắp đặt, tốc độ đổi hàng...', 'Ops notes: carton strength, assembly issues, replacement speed...'),
            ratedBy: ds.ops?.rated_by || '',
            ratedAt: ds.ops?.rated_at || '',
          },
          {
            key: 'sales',
            title: t('3. Phòng Sales (Store 3001 / 1001 & CSKH)', '3. Sales (Store 3001 / 1001 & CS)'),
            maxPts: 10,
            score: sScore,
            editable: canRateSales,
            accent: 'border-[#234E36]/30 bg-[#F3FAF6]',
            c1Label: t('Mức độ hài lòng & phản hồi của khách hàng tại cửa hàng (Thẩm mỹ, giá trị)', 'Customer Satisfaction & Store Feedback (Aesthetics, Value)'),
            c2Label: t('Hỗ trợ mẫu thử/trưng bày, tài liệu SP & tốc độ phản hồi khi khách cần tư vấn', 'Sample/Display Support, Sales Materials & Inquiry Response Speed'),
            notePlaceholder: t('Nhận xét của Sales: phản hồi khách mua hàng, điểm mạnh/yếu khi tư vấn chốt đơn...', 'Sales notes: shopper feedback, display samples, selling points...'),
            ratedBy: ds.sales?.rated_by || '',
            ratedAt: ds.sales?.rated_at || '',
          },
        ];

        return (
          <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-3 overflow-y-auto">
            <div className="bg-[#FFFDF9] rounded-2xl border border-[#E6DDD1] shadow-2xl w-full max-w-2xl max-h-[92vh] flex flex-col overflow-hidden">
              <div className="px-5 py-3.5 bg-[#3B281A] text-[#FFFDF9] flex items-center justify-between shrink-0">
                <div>
                  <div className="font-bold text-sm">
                    {t('Đánh giá Định tính 360° — 3 Phòng ban (Product 12 · Ops 8 · Sales 10 = 30đ)', '360° Qualitative Rating — 3 Departments (Product 12 · Ops 8 · Sales 10 = 30 pts)')}
                  </div>
                  <div className="text-[11px] text-[#D6BCA5]">{ratingTarget.supplier_code} · {ratingTarget.supplier_name} ({period})</div>
                </div>
                <button type="button" onClick={() => setRatingTarget(null)} className="p-1 rounded-lg hover:bg-white/15 cursor-pointer">
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-4 space-y-3 overflow-y-auto">
                {deptCards.map(dc => {
                  const deptVal = ratingForm[dc.key];
                  return (
                    <div key={dc.key} className={`rounded-xl border p-3.5 space-y-2.5 ${dc.accent} ${!dc.editable ? 'opacity-75' : ''}`}>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="text-xs font-extrabold text-[#3B281A] flex items-center gap-2">
                          <span>{dc.title}</span>
                          {!dc.editable && (
                            <span className="px-1.5 py-0.5 rounded bg-white/80 border border-[#D6BCA5] text-[10px] font-semibold text-[#6E5543]">
                              {t('Chỉ xem', 'Read-only')}
                            </span>
                          )}
                        </div>
                        <div className="text-xs font-extrabold text-[#3B281A]">
                          {dc.score} / {dc.maxPts} {t('điểm', 'pts')}
                        </div>
                      </div>

                      {([
                        { field: 'c1' as const, label: dc.c1Label },
                        { field: 'c2' as const, label: dc.c2Label },
                      ]).map(crit => {
                        const val = deptVal[crit.field];
                        return (
                          <div key={crit.field} className="flex items-center justify-between gap-3">
                            <div className="text-[11px] font-semibold text-[#3B281A] leading-snug">{crit.label}</div>
                            <div className="flex items-center gap-0.5 shrink-0">
                              {[1, 2, 3, 4, 5].map(star => (
                                <button
                                  key={star}
                                  type="button"
                                  disabled={!dc.editable}
                                  onClick={() => setRatingForm(f => ({ ...f, [dc.key]: { ...f[dc.key], [crit.field]: star } }))}
                                  className={`p-0.5 ${dc.editable ? 'cursor-pointer' : 'cursor-not-allowed'}`}
                                >
                                  <Star className={`w-4 h-4 transition ${star <= val ? 'fill-amber-400 text-amber-500' : 'text-[#D6BCA5]'}`} />
                                </button>
                              ))}
                              <span className="ml-1 text-[11px] font-bold text-[#3B281A] w-6 text-right">{val}/5</span>
                            </div>
                          </div>
                        );
                      })}

                      <input
                        type="text"
                        disabled={!dc.editable}
                        value={deptVal.notes}
                        onChange={e => setRatingForm(f => ({ ...f, [dc.key]: { ...f[dc.key], notes: e.target.value } }))}
                        placeholder={dc.notePlaceholder}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white text-[11px] text-[#3B281A] disabled:bg-white/60"
                      />

                      <div className="text-[10px] text-[#6E5543]">
                        {dc.ratedBy
                          ? `${t('Đã chấm bởi:', 'Rated by:')} ${dc.ratedBy} (${dc.ratedAt})`
                          : t('Chưa chấm trong kỳ này (tạm giữ mức trung tính 4/5)', 'Not rated yet this period (neutral 4/5 default)')}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="px-5 py-3 bg-[#F8F4EC] border-t border-[#E6DDD1] flex flex-wrap items-center justify-between gap-2 shrink-0">
                <div className="text-xs text-[#6E5543]">
                  <span className="font-semibold">Product {pScore}/12</span> · <span className="font-semibold">Ops {oScore}/8</span> · <span className="font-semibold">Sales {sScore}/10</span>
                  <span className="ml-2 text-sm font-extrabold text-[#3B281A]">= {sum30} / 30</span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setRatingTarget(null)}
                    className="px-4 py-1.5 rounded-xl border border-[#D6BCA5] bg-white text-xs font-semibold text-[#6E5543] hover:bg-[#FAF7F2] cursor-pointer"
                  >
                    {t('Hủy', 'Cancel')}
                  </button>
                  <button
                    type="button"
                    disabled={savingRating || (!canRateProduct && !canRateOps && !canRateSales)}
                    onClick={saveQualitativeRating}
                    className="px-4 py-1.5 rounded-xl bg-[#3B281A] hover:bg-[#523926] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                  >
                    {savingRating ? t('Đang lưu...', 'Saving...') : t('Lưu Điểm Đánh Giá', 'Save Rating')}
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
