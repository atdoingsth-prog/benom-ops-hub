import React, { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import {
  ArrowUpRight, BookOpen, Edit3, Factory, FlaskConical, Package, Plus, Search, Store,
} from 'lucide-react';
import { apiGet, fmtNum, fmtVnd, NavIntent } from '../api';
import { useI18n } from '../i18n';
import type { PoPrefillPayload } from './PurchaseOrderFormModal';

const ProductMasterFormModal = lazy(() => import('./ProductMasterFormModal'));

const FALLBACK_DROPDOWNS = {
  categories: ['FURNITURE - Nội thất', 'LIGHTING - Đèn', 'HOME ACCESSORIES - Phụ kiện nhà ở', 'STATIONERY - Văn phòng phẩm', 'HOME TEXTILES - Sản phẩm vải', 'Khac'],
  sub_families: [],
  product_families: [],
  statuses: ['Active', 'Discontinued', 'Draft'],
  barcode_owners: ['Benom', 'Supplier'],
  countries: ['Vietnam', 'Japan', 'China', 'Thailand'],
  units: ['Cái', 'Bộ', 'Chậu', 'Hộp', 'Túi', 'PCS'],
  product_types: ['Hàng sản xuất', 'Traffic Builder'],
  pos_statuses: ['Đang bán', 'Chờ mở bán', 'Ngưng bán'],
};

interface Props {
  catalogType: 'TRADING' | 'FACTORY';
  canCreatePo: boolean;
  canEditMaster?: boolean;
  onCreatePo: (prefill: PoPrefillPayload) => void;
  onNavigate?: (tab: string, intent?: NavIntent) => void;
  onToast: (msg: string, tone?: 'ok' | 'err') => void;
}

export default function PoCatalogMasterPanel({
  catalogType,
  canCreatePo,
  canEditMaster = false,
  onCreatePo,
  onNavigate,
  onToast,
}: Props) {
  const { t, pName } = useI18n();
  const isFactory = catalogType === 'FACTORY';

  const [products, setProducts] = useState<any[]>([]);
  const [partners, setPartners] = useState<any[]>([]);
  const [dropdowns, setDropdowns] = useState<any>(FALLBACK_DROPDOWNS);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [supFilter, setSupFilter] = useState('ALL');
  const [catFilter, setCatFilter] = useState('ALL');
  const [limit, setLimit] = useState(50);
  const [selectedBarcodes, setSelectedBarcodes] = useState<string[]>([]);
  const [editModal, setEditModal] = useState<{ mode: 'create' | 'edit'; product?: any } | null>(null);
  const [sortKey, setSortKey] = useState<string>('name_vn');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  const toggleSort = (key: string) => {
    if (sortKey === key) setSortDir(d => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortKey(key);
      setSortDir(['cost_price', 'retail_price', 'moq', 'margin', 'discount_included_pct', 'additional_rebate_pct'].includes(key) ? 'desc' : 'asc');
    }
  };
  const sortArrow = (key: string) => (sortKey === key ? (sortDir === 'asc' ? ' ▲' : ' ▼') : '');

  const loadData = (force = false) => {
    setLoading(true);
    Promise.all([
      apiGet<any[]>('/api/master/products?type=PRODUCT&limit=1500', { cacheMs: 120000, force }),
      apiGet<{ partners: any[] }>('/api/master/lookups', { cacheMs: 120000, force }),
      apiGet<{ dropdowns?: any }>('/api/master/summary', { cacheMs: 120000 }).catch(() => ({ dropdowns: null })),
    ])
      .then(([prods, lk, sum]) => {
        setProducts(Array.isArray(prods) ? prods : []);
        setPartners(lk?.partners || []);
        if (sum?.dropdowns) setDropdowns(sum.dropdowns);
      })
      .catch((e: any) => onToast(e.message, 'err'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadData(false);
  }, []);

  // Reset selection & filters cleanly when switching between Trading Master & Factory Master
  useEffect(() => {
    setSelectedBarcodes([]);
    setSupFilter('ALL');
    setCatFilter('ALL');
    setLimit(50);
  }, [catalogType]);

  const scopedProducts = useMemo(() => {
    return products.filter(p => {
      const pt = String(p.product_type || '').toLowerCase();
      const matchFactory = pt.includes('sản xuất') || pt.includes('manufactur') || pt.includes('factory');
      return isFactory ? matchFactory : !matchFactory;
    });
  }, [products, isFactory]);

  const suppliersList = useMemo(() => {
    const s = new Set<string>();
    for (const p of scopedProducts) {
      if (p.supplier_name) s.add(String(p.supplier_name));
    }
    return Array.from(s).sort((a, b) => a.localeCompare(b));
  }, [scopedProducts]);

  const categoriesList = useMemo(() => {
    const s = new Set<string>();
    for (const p of scopedProducts) {
      if (p.category) s.add(String(p.category));
    }
    return Array.from(s).sort((a, b) => a.localeCompare(b));
  }, [scopedProducts]);

  const filtered = useMemo(() => {
    const lq = q.trim().toLowerCase();
    return scopedProducts.filter(p => {
      if (supFilter !== 'ALL' && p.supplier_name !== supFilter) return false;
      if (catFilter !== 'ALL' && p.category !== catFilter) return false;
      if (lq) {
        const hay = `${p.barcode} ${p.sku || ''} ${p.name_vn || ''} ${p.name_en || ''} ${p.supplier_name || ''} ${p.supplier_code || ''} ${p.category || ''} ${p.family || ''} ${p.sub_family || ''}`.toLowerCase();
        if (!hay.includes(lq)) return false;
      }
      return true;
    });
  }, [scopedProducts, supFilter, catFilter, q]);

  const kpis = useMemo(() => {
    const total = scopedProducts.length;
    const withCost = scopedProducts.filter(p => Number(p.cost_price) > 0);
    const avgCost = withCost.length > 0
      ? Math.round(withCost.reduce((s, p) => s + Number(p.cost_price), 0) / withCost.length)
      : 0;
    const withMargin = scopedProducts.filter(p => Number(p.retail_price) > 0 && Number(p.cost_price) > 0);
    const avgMargin = withMargin.length > 0
      ? Math.round((withMargin.reduce((s, p) => s + ((Number(p.retail_price) - Number(p.cost_price)) / Number(p.retail_price)) * 100, 0) / withMargin.length) * 10) / 10
      : 0;
    return { total, supCount: suppliersList.length, avgCost, avgMargin };
  }, [scopedProducts, suppliersList]);

  const toggleBarcode = (bc: string) => {
    setSelectedBarcodes(prev => prev.includes(bc) ? prev.filter(x => x !== bc) : [...prev, bc]);
  };

  const triggerCreatePo = (isSample: boolean) => {
    const picked = scopedProducts.filter(p => selectedBarcodes.includes(p.barcode));
    if (!picked.length) return;
    const first = picked[0];
    const partner = partners.find(
      pt => (first.supplier_code && String(pt.code) === String(first.supplier_code)) ||
            (first.supplier_name && String(pt.name || '').toLowerCase() === String(first.supplier_name).toLowerCase())
    );
    onCreatePo({
      po_category: catalogType,
      is_sample: isSample,
      supplier_code: partner?.code || first.supplier_code || '',
      supplier_name: partner?.name || first.supplier_name || '',
      vendor_legal_name: partner?.legal_name || partner?.name || first.supplier_name || '',
      vendor_tax_code: partner?.tax_code || '',
      vendor_address: partner?.address || '',
      vendor_bank_account: partner?.bank_account || '',
      vendor_bank_name: partner?.bank_name || '',
      vendor_contact: partner?.contact_info || partner?.receipt_of_order || '',
      contract_no: partner?.contract_no || '',
      payment_term_code: partner?.payment_term_code || '',
      items: picked.map(p => {
        const cost = Number(p.cost_price) || 0;
        const disc = Math.max(0, Math.min(99, Number(p.discount_included_pct) || 0));
        const reb = Math.max(0, Math.min(99, Number(p.additional_rebate_pct) || 0));
        const factor = (1 - disc / 100) * (1 - reb / 100);
        const grossUnit = cost > 0 && (disc > 0 || reb > 0) && factor > 0 ? Math.round(cost / factor) : cost;
        return {
          barcode: p.barcode,
          product_name: p.name_vn || '',
          unit: p.unit || 'Cái',
          qty: Math.max(1, Number(p.moq) || 1),
          unit_price: grossUnit,
          discount_pct: disc,
          additional_rebate_pct: reb,
          vat_rate: 8,
        };
      }),
    });
    setSelectedBarcodes([]);
  };

  const sortedFiltered = useMemo(() => {
    const arr = [...filtered];
    const mul = sortDir === 'asc' ? 1 : -1;
    arr.sort((a, b) => {
      if (sortKey === 'margin') {
        const ma = Number(a.retail_price) > 0 ? ((Number(a.retail_price) - Number(a.cost_price)) / Number(a.retail_price)) * 100 : -999;
        const mb = Number(b.retail_price) > 0 ? ((Number(b.retail_price) - Number(b.cost_price)) / Number(b.retail_price)) * 100 : -999;
        return (ma - mb) * mul;
      }
      if (['cost_price', 'retail_price', 'moq', 'discount_included_pct', 'additional_rebate_pct'].includes(sortKey)) {
        return ((Number(a[sortKey]) || 0) - (Number(b[sortKey]) || 0)) * mul;
      }
      return String(a[sortKey] || '').localeCompare(String(b[sortKey] || ''), 'vi') * mul;
    });
    return arr;
  }, [filtered, sortKey, sortDir]);

  const visibleRows = sortedFiltered.slice(0, limit);

  return (
    <div className="space-y-4">
      {/* Header Banner */}
      <div className="bg-white rounded-2xl border border-[#E6DDD1] p-4 shadow-xs flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className={`w-10 h-10 rounded-2xl inline-flex items-center justify-center ${
            isFactory ? 'bg-[#F1EAF5] text-[#5D3573]' : 'bg-[#E8EFF8] text-[#224B85]'
          }`}>
            {isFactory ? <Factory className="w-4 h-4" /> : <Store className="w-4 h-4" />}
          </span>
          <div>
            <h2 className="text-base font-bold text-[#2B1D13]">
              {isFactory
                ? t('Factory / Manufacturer Master (Hàng Sản Xuất benom)', 'Factory / Manufacturer Master (benom Mfg)')
                : t('Trading / Traffic Builder Master (Hàng Thương Mại)', 'Trading / Traffic Builder Master')}
            </h2>
            <p className="text-xs text-[#7A6351]">
              {t(
                'Đồng bộ trực tiếp từ Master Data (Single Source of Truth — không trùng lặp). Tick chọn SKU để tạo nhanh PO hoặc Đơn Hàng Mẫu.',
                'Live-linked to Master Data (Single Source of Truth — zero duplication). Select SKUs to create a PO or Sample PO in 1 click.'
              )}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canEditMaster && (
            <button
              type="button"
              onClick={() => setEditModal({
                mode: 'create',
                product: { product_type: isFactory ? 'Hàng sản xuất' : 'Traffic Builder' },
              })}
              className="px-3 py-1.5 rounded-lg bg-[#3B281A] hover:bg-[#563C28] text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              {isFactory ? t('Thêm SKU Sản xuất', 'Add Mfg SKU') : t('Thêm SKU Trading', 'Add Trading SKU')}
            </button>
          )}
          {onNavigate && (
            <button
              type="button"
              onClick={() => onNavigate('master')}
              className="px-3 py-1.5 rounded-lg border border-[#D6BCA5] bg-white hover:bg-[#FAF7F2] text-xs font-semibold text-[#3B281A] inline-flex items-center gap-1 cursor-pointer"
            >
              <BookOpen className="w-3.5 h-3.5 text-[#234E36]" />
              {t('Mở Master Data gốc', 'Open Master Data')}
              <ArrowUpRight className="w-3 h-3 opacity-60" />
            </button>
          )}
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white rounded-xl p-3.5 border border-[#E6DDD1]">
          <div className="text-[11px] text-[#6e5543]">{t('Tổng số SKU danh mục', 'Total Master SKUs')}</div>
          <div className="text-xl font-extrabold text-[#3B281A] mt-0.5 font-mono">{fmtNum(kpis.total)}</div>
        </div>
        <div className="bg-white rounded-xl p-3.5 border border-[#E6DDD1]">
          <div className="text-[11px] text-[#6e5543]">{t('Số Nhà Cung Cấp', 'Active Suppliers')}</div>
          <div className="text-xl font-extrabold text-[#224B85] mt-0.5 font-mono">{fmtNum(kpis.supCount)}</div>
        </div>
        <div className="bg-white rounded-xl p-3.5 border border-[#E6DDD1]">
          <div className="text-[11px] text-[#6e5543]">{t('Giá nhập trung bình (Cost)', 'Average Purchase Cost')}</div>
          <div className="text-xl font-extrabold text-[#3B281A] mt-0.5 font-mono">{fmtVnd(kpis.avgCost)}</div>
        </div>
        <div className="bg-white rounded-xl p-3.5 border border-[#E6DDD1]">
          <div className="text-[11px] text-[#6e5543]">{t('Biên lợi nhuận gộp trung bình', 'Average Gross Margin')}</div>
          <div className="text-xl font-extrabold text-[#234E36] mt-0.5 font-mono">{kpis.avgMargin}%</div>
        </div>
      </div>

      {/* Toolbar & Selection Action Bar */}
      <div className="bg-white rounded-xl border border-[#E6DDD1] p-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#6e5543] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              value={q}
              onChange={e => setQ(e.target.value)}
              placeholder={t('Tìm Barcode, SKU, Tên SP, Family...', 'Search Barcode, SKU, Name, Family...')}
              className="pl-8 pr-3 py-1.5 rounded-lg border border-[#D6BCA5] bg-white text-xs w-56 outline-none"
            />
          </div>
          <select
            value={supFilter}
            onChange={e => setSupFilter(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white text-xs max-w-[200px]"
          >
            <option value="ALL">{t(`Tất cả NCC (${suppliersList.length})`, `All Suppliers (${suppliersList.length})`)}</option>
            {suppliersList.map(s => <option key={s} value={s}>{s}</option>)}
          </select>
          <select
            value={catFilter}
            onChange={e => setCatFilter(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white text-xs max-w-[180px]"
          >
            <option value="ALL">{t(`Tất cả ngành hàng (${categoriesList.length})`, `All Categories (${categoriesList.length})`)}</option>
            {categoriesList.map(c => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>

        {canCreatePo && selectedBarcodes.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => triggerCreatePo(true)}
              className="px-3 py-1.5 rounded-lg border border-fuchsia-300 bg-fuchsia-50 text-fuchsia-900 text-xs font-bold inline-flex items-center gap-1 hover:bg-fuchsia-100 cursor-pointer"
            >
              <FlaskConical className="w-3.5 h-3.5" />
              {t(`Đặt hàng mẫu (${selectedBarcodes.length} SKU)`, `Sample PO (${selectedBarcodes.length})`)}
            </button>
            <button
              type="button"
              onClick={() => triggerCreatePo(false)}
              className="px-3.5 py-1.5 rounded-lg bg-[#3B281A] text-white text-xs font-bold inline-flex items-center gap-1 hover:bg-[#563C28] cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              {t(`Tạo PO (${selectedBarcodes.length} SKU)`, `Create PO (${selectedBarcodes.length})`)}
            </button>
          </div>
        )}
      </div>

      {/* Master Table */}
      <div className="bg-white rounded-xl border border-[#E6DDD1] overflow-hidden shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-[#F8F4EC] border-b border-[#E6DDD1] text-[#6e5543]">
              <tr>
                <th className="py-2.5 px-2.5 text-center w-8">{t('Chọn', 'Select')}</th>
                <th onClick={() => toggleSort('barcode')} className="py-2.5 px-3 cursor-pointer hover:text-[#3B281A] select-none">{t('Mã Barcode / SKU', 'Barcode / SKU')}{sortArrow('barcode')}</th>
                <th onClick={() => toggleSort('name_vn')} className="py-2.5 px-3 cursor-pointer hover:text-[#3B281A] select-none">{t('Tên sản phẩm', 'Product Name')}{sortArrow('name_vn')}</th>
                <th onClick={() => toggleSort('category')} className="py-2.5 px-3 cursor-pointer hover:text-[#3B281A] select-none">{t('Ngành hàng / Nhóm sản phẩm', 'Category / Product Family')}{sortArrow('category')}</th>
                <th onClick={() => toggleSort('supplier_name')} className="py-2.5 px-3 cursor-pointer hover:text-[#3B281A] select-none">{t('Nhà cung cấp', 'Supplier')}{sortArrow('supplier_name')}</th>
                <th onClick={() => toggleSort('unit')} className="py-2.5 px-2 text-center cursor-pointer hover:text-[#3B281A] select-none">{t('Đơn vị tính', 'Unit')}{sortArrow('unit')}</th>
                <th onClick={() => toggleSort('moq')} className="py-2.5 px-2 text-center cursor-pointer hover:text-[#3B281A] select-none">{t('Đặt tối thiểu (MOQ)', 'Minimum Order Quantity (MOQ)')}{sortArrow('moq')}</th>
                <th onClick={() => toggleSort('cost_price')} className="py-2.5 px-3 text-right cursor-pointer hover:text-[#3B281A] select-none">{t('Giá nhập trước VAT', 'Purchase Price (Before VAT)')}{sortArrow('cost_price')}</th>
                <th onClick={() => toggleSort('discount_included_pct')} className="py-2.5 px-2 text-center cursor-pointer hover:text-[#3B281A] select-none">{t('Chiết khấu cơ bản (%)', 'Discount Included (%)')}{sortArrow('discount_included_pct')}</th>
                <th onClick={() => toggleSort('additional_rebate_pct')} className="py-2.5 px-2 text-center cursor-pointer hover:text-[#3B281A] select-none">{t('Chiết khấu bổ sung (%)', 'Additional Rebate (%)')}{sortArrow('additional_rebate_pct')}</th>
                <th onClick={() => toggleSort('retail_price')} className="py-2.5 px-3 text-right cursor-pointer hover:text-[#3B281A] select-none">{t('Giá bán lẻ', 'Retail Price')}{sortArrow('retail_price')}</th>
                <th onClick={() => toggleSort('margin')} className="py-2.5 px-2 text-right cursor-pointer hover:text-[#3B281A] select-none">{t('Biên lợi nhuận (%)', 'Gross Margin (%)')}{sortArrow('margin')}</th>
                {canEditMaster && <th className="py-2.5 px-3 text-right">{t('Thao tác', 'Actions')}</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F0E9DF]">
              {loading ? (
                <tr><td colSpan={canEditMaster ? 13 : 12} className="py-8 text-center text-[#6e5543]">{t('Đang tải dữ liệu Master...', 'Loading Master Data...')}</td></tr>
              ) : visibleRows.length === 0 ? (
                <tr>
                  <td colSpan={canEditMaster ? 13 : 12} className="py-10 text-center text-[#6e5543]">
                    <Package className="w-7 h-7 mx-auto text-[#D6BCA5] mb-1" />
                    {t('Không tìm thấy SKU nào khớp bộ lọc.', 'No SKUs match this filter.')}
                  </td>
                </tr>
              ) : visibleRows.map(p => {
                const cost = Number(p.cost_price) || 0;
                const retail = Number(p.retail_price) || 0;
                const margin = retail > 0 && cost > 0 ? Math.round(((retail - cost) / retail) * 1000) / 10 : null;
                const checked = selectedBarcodes.includes(p.barcode);
                return (
                  <tr
                    key={p.barcode}
                    onClick={() => canCreatePo && toggleBarcode(p.barcode)}
                    className={`hover:bg-[#FAF7F2] ${canCreatePo ? 'cursor-pointer' : ''} ${checked ? 'bg-amber-50/70' : ''}`}
                  >
                    <td className="py-2 px-2.5 text-center" onClick={e => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        disabled={!canCreatePo}
                        checked={checked}
                        onChange={() => toggleBarcode(p.barcode)}
                        className="accent-[#3B281A] cursor-pointer"
                      />
                    </td>
                    <td className="py-2 px-3 font-mono whitespace-nowrap">
                      <div className="font-bold text-[#3B281A]">{p.barcode}</div>
                      {p.sku && <div className="text-[10px] text-[#7A6351]">{p.sku}</div>}
                    </td>
                    <td className="py-2 px-3">
                      <div className="font-semibold text-[#3B281A]">{pName(p.barcode, p.name_vn, p.name_en)}</div>
                      {p.sub_family && <div className="text-[10px] text-[#7A6351]">{p.sub_family}</div>}
                    </td>
                    <td className="py-2 px-3">
                      <div className="font-medium text-[#3B281A]">{p.category || '—'}</div>
                      {p.family && <div className="text-[10px] text-[#7A6351]">{p.family}</div>}
                    </td>
                    <td className="py-2 px-3">
                      <div className="font-semibold text-[#224B85]">{p.supplier_name || '—'}</div>
                      {p.supplier_code && <div className="text-[10px] font-mono text-[#7A6351]">{p.supplier_code}</div>}
                    </td>
                    <td className="py-2 px-2 text-center text-[#6e5543]">{p.unit || 'Cái'}</td>
                    <td className="py-2 px-2 text-center font-mono">
                      {Number(p.moq) > 0 ? (
                        <span className="px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-900 font-bold text-[11px]">
                          {fmtNum(p.moq)}
                        </span>
                      ) : (
                        <span className="text-[#A89A8D]">—</span>
                      )}
                    </td>
                    <td className="py-2 px-3 text-right font-mono font-bold text-[#3B281A] whitespace-nowrap">{fmtVnd(cost)}</td>
                    <td className="py-2 px-2 text-center font-mono whitespace-nowrap">
                      {Number(p.discount_included_pct) > 0 ? (
                        <span className="px-2 py-0.5 rounded-full bg-sky-50 border border-sky-200 text-sky-900 font-bold text-[11px]">
                          {Number(p.discount_included_pct)}%
                        </span>
                      ) : <span className="text-[#A89A8D]">—</span>}
                    </td>
                    <td className="py-2 px-2 text-center font-mono whitespace-nowrap">
                      {Number(p.additional_rebate_pct) > 0 ? (
                        <span className="px-2 py-0.5 rounded-full bg-fuchsia-50 border border-fuchsia-200 text-fuchsia-900 font-bold text-[11px]">
                          {Number(p.additional_rebate_pct)}%
                        </span>
                      ) : <span className="text-[#A89A8D]">—</span>}
                    </td>
                    <td className="py-2 px-3 text-right font-mono text-[#6e5543] whitespace-nowrap">{fmtVnd(retail)}</td>
                    <td className="py-2 px-2 text-right font-mono font-bold whitespace-nowrap">
                      {margin !== null ? (
                        <span className={margin < 25 ? 'text-rose-700' : 'text-[#234E36]'}>{margin}%</span>
                      ) : <span className="text-[#A08F80]">—</span>}
                    </td>
                    {canEditMaster && (
                      <td className="py-2 px-3 text-right whitespace-nowrap" onClick={e => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={() => setEditModal({ mode: 'edit', product: p })}
                          className="px-2 py-1 rounded-lg border border-[#D6BCA5] bg-white hover:bg-[#FAF7F2] text-[11px] font-semibold text-[#3B281A] inline-flex items-center gap-1 cursor-pointer"
                          title={t('Sửa thông tin Barcode này (đồng bộ Master Data)', 'Edit this Barcode (syncs Master Data)')}
                        >
                          <Edit3 className="w-3 h-3" /> {t('Sửa', 'Edit')}
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {visibleRows.length < filtered.length && (
          <div className="p-3 bg-[#FAF7F2] border-t border-[#E6DDD1] flex items-center justify-between text-xs">
            <span className="text-[#6e5543]">
              {t('Đang hiển thị', 'Showing')} <strong>{visibleRows.length}</strong> / {filtered.length} SKU
            </span>
            <button
              type="button"
              onClick={() => setLimit(l => l + 50)}
              className="px-4 py-1.5 rounded-lg bg-[#3B281A] text-white font-semibold hover:bg-[#563C28] cursor-pointer"
            >
              {t('Xem thêm', 'Load more')}
            </button>
          </div>
        )}
      </div>
      {/* Lazy Product Master Edit/Create Modal */}
      {editModal && (
        <Suspense fallback={null}>
          <ProductMasterFormModal
            mode={editModal.mode}
            initialProduct={editModal.product}
            dropdowns={dropdowns}
            onSaved={() => {
              setEditModal(null);
              loadData(true);
            }}
            onClose={() => setEditModal(null)}
            onToast={onToast}
          />
        </Suspense>
      )}
    </div>
  );
}
