import React, { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight, BookOpen, Clock, Edit3, ExternalLink, Image as ImageIcon,
  Layers, Package, Plus, Search, SlidersHorizontal, Sparkles, Trash2, UploadCloud, X
} from 'lucide-react';
import { apiGet, apiGetPage, apiSend, apiUpload, AuthUser, canDo, fmtNum, fmtVnd, NavIntent, normalizeRole } from '../api';
import { useI18n } from '../i18n';
import { readSavedTab, writeSavedTab } from '../utils/tabPersistence';
import SubModuleLauncher, { SubModuleHeaderBar } from '../components/SubModuleLauncher';
import type { GuideLightboxData } from '../components/GuideLightboxModal';

const GuideLightboxModal = lazy(() => import('../components/GuideLightboxModal'));
const ProductMasterFormModal = lazy(() => import('../components/ProductMasterFormModal'));
const ProductNamingDictPanel = lazy(() => import('../components/ProductNamingDictPanel'));

interface Props {
  user: AuthUser;
  onToast: (msg: string, tone?: 'ok' | 'err') => void;
  onNavigate?: (tab: string, intent?: NavIntent) => void;
  navIntent?: NavIntent | null;
  onConsumeIntent?: () => void;
}

const PAGE_SIZE = 50;

const DEFAULT_DROPDOWNS = {
  categories: [
    'FURNITURE - Nội thất',
    'LIGHTING - Đèn',
    'HOME ACCESSORIES - Phụ kiện nhà ở',
    'STATIONERY - Văn phòng phẩm',
    'HOME TEXTILES - Sản phẩm vải',
    'Khac',
  ],
  sub_families: [
    'Sofas - Sofa',
    'Armchairs - Ghế bành',
    'Ottomans - Đôn',
    'Sofa Tables - Bàn sofa',
    'Shelves - Kệ',
    'Cabinets - Tủ',
    'Tables - Bàn',
    'Chairs - Ghế',
    'Fabric baskets - Túi vải',
  ],
  product_families: [
    'LIVING ROOM FURNITURE - Nội thất phòng khách',
    'STORAGE FURNITURE - Nội thất lưu trữ',
    'TABLES & CHAIRS - Bàn & Ghế',
    'FLOOR LAMPS - Đèn sàn',
    'TABLE LAMPS - Đèn bàn',
    'DECORATIONS - Đồ trang trí',
    'MIRRORS - Gương',
    'UTILITIES - Đồ gia dụng',
    'ALTAR ITEMS - Đồ thờ cúng',
    'CARDS - Thiệp',
    'SEASONAL STATIONERY - Văn phòng phẩm theo mùa',
    'CUSHIONS - Gối & Vỏ gối',
    'STORAGE - Lưu trữ bằng vải',
    'FUROSHIKI - Khăn gói quà Furoshiki',
    'TABLEWARE - Gốm sứ & ly cốc',
    'FRAGRANCE - Hương thơm',
    'COFFEE - Cà phê',
    'PLANTS - Cây xanh',
    'WELLNESS - Chăm sóc & thư giãn',
    'UMBRELLAS & TOWELS - Ô & khăn',
    'FOOD - Thực phẩm',
  ],
  statuses: ['Active', 'Discontinued', 'Development', 'On Hold', 'Pending Approval'],
  barcode_owners: ['Benom', 'Chua xac dinh'],
  countries: ['Viet Nam', 'Trung Quoc', 'Thai Lan', 'Malaysia', 'An Do', 'Khac'],
  units: ['Cai', 'Bo', 'Hop', 'Chai', 'Tui', 'Cuon', 'Doi', 'Kg'],
  product_types: ['Hàng sản xuất', 'Traffic Builder'],
  pos_statuses: ['Đang bán', 'Ngưng kinh doanh', 'Chưa kích hoạt', 'Không có trên POS 3001'],
};

type GuideCategory = 'ALL' | 'MIRROR' | 'TABLE' | 'CHAIR' | 'SOFA' | 'SHELF' | 'LAMP';
type MasterSubTab = 'products' | 'dict' | 'guides';

function classifyGuideCategory(g: any): GuideCategory {
  const h = `${g.handle || ''} ${g.title || ''}`.toLowerCase();
  if (h.includes('mirror') || h.includes('gương')) return 'MIRROR';
  if (h.includes('sofa')) return 'SOFA';
  if (h.includes('table') || h.includes('desk') || h.includes('bàn')) return 'TABLE';
  if (h.includes('chair') || h.includes('armchair') || h.includes('ottoman') || h.includes('stool') || h.includes('ghế') || h.includes('đôn')) return 'CHAIR';
  if (h.includes('shelf') || h.includes('shelve') || h.includes('kệ')) return 'SHELF';
  if (h.includes('lamp') || h.includes('đèn')) return 'LAMP';
  return 'ALL';
}

export default function MasterDataView({ user, onToast, onNavigate, navIntent, onConsumeIntent }: Props) {
  const { lang, t, pName } = useI18n();
  const canCreateMaster = canDo(user, 'master', 'create');
  const canUpdateMaster = canDo(user, 'master', 'update');
  const canDeleteMaster = canDo(user, 'master', 'delete');
  const canImportMaster = canDo(user, 'master', 'export');
  const canEditMaster = canCreateMaster || canUpdateMaster;
  const isKtvGuidesOnly = normalizeRole(user.role) === 'KTV' && !canUpdateMaster && !canCreateMaster;

  const [subTab, setSubTabState] = useState<MasterSubTab | null>(() => {
    if (isKtvGuidesOnly) return 'guides';
    if (navIntent?.subTab === 'guides' || navIntent?.subTab === 'dict' || navIntent?.subTab === 'products') {
      return navIntent.subTab as MasterSubTab;
    }
    return readSavedTab<MasterSubTab>('master:subTab', ['products', 'dict', 'guides']);
  });
  const setSubTab = (v: MasterSubTab | null) => {
    setSubTabState(v);
    writeSavedTab('master:subTab', v);
  };

  const [q, setQ] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [familyFilter, setFamilyFilter] = useState('');
  const [productTypeFilter, setProductTypeFilter] = useState('');
  const [posStatusFilter, setPosStatusFilter] = useState('');
  const [guideCat, setGuideCat] = useState<GuideCategory>('ALL');

  const [products, setProducts] = useState<any[]>([]);
  const [totalProducts, setTotalProducts] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [summary, setSummary] = useState<any>(null);
  const [importingCsv, setImportingCsv] = useState(false);
  const csvInputRef = useRef<HTMLInputElement | null>(null);

  const [guides, setGuides] = useState<any[]>([]);
  const [lightboxGuide, setLightboxGuide] = useState<GuideLightboxData | null>(null);
  const [formModal, setFormModal] = useState<{ mode: 'create' | 'edit'; product?: any } | null>(null);
  const [deletingBc, setDeletingBc] = useState<string | null>(null);

  const dropdowns = summary?.dropdowns || DEFAULT_DROPDOWNS;

  const loadSummary = async (force = false) => {
    try {
      const res = await apiGet('/api/master/products/summary', { cacheMs: 30000, force });
      setSummary(res);
    } catch {
      /* optional summary */
    }
  };

  const loadProducts = async (
    offset = 0,
    append = false,
    overrideParams?: { q?: string; category?: string; product_family?: string; product_type?: string; pos_status?: string; type?: string }
  ) => {
    if (append) setLoadingMore(true);
    try {
      const params = new URLSearchParams({
        q: (overrideParams?.q !== undefined ? overrideParams.q : q).trim(),
        type: overrideParams?.type !== undefined ? overrideParams.type : typeFilter,
        category: overrideParams?.category !== undefined ? overrideParams.category : categoryFilter,
        product_family: overrideParams?.product_family !== undefined ? overrideParams.product_family : familyFilter,
        product_type: overrideParams?.product_type !== undefined ? overrideParams.product_type : productTypeFilter,
        pos_status: overrideParams?.pos_status !== undefined ? overrideParams.pos_status : posStatusFilter,
        limit: String(PAGE_SIZE),
        offset: String(offset),
      });
      const { data, total } = await apiGetPage(`/api/master/products?${params.toString()}`, { cacheMs: 0 });
      setProducts(prev => (append ? [...prev, ...data] : data));
      setTotalProducts(total);
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      if (append) setLoadingMore(false);
    }
  };

  const loadGuides = async () => {
    try {
      const list = await apiGet<any[]>(`/api/guides?summary=1&q=${encodeURIComponent(q)}`, { cacheMs: 60000 });
      setGuides((list || []).filter(g => (g.image_count || 0) > 0));
    } catch (e: any) {
      onToast(e.message, 'err');
    }
  };

  const openGuideById = async (guideId: number, initialIndex = 0) => {
    try {
      const full = await apiGet<any>(`/api/guides/${guideId}`, { cacheMs: 300000 });
      if (full?.images?.length > 0) {
        setLightboxGuide({ ...full, initialIndex });
      } else {
        onToast(t('Tài liệu này chưa có ảnh bản vẽ .webp', 'This guide has no .webp drawings yet'), 'err');
      }
    } catch (e: any) {
      onToast(e.message, 'err');
    }
  };

  useEffect(() => {
    loadSummary();
  }, []);

  useEffect(() => {
    if (subTab === 'products') loadProducts(0, false);
    else if (subTab === 'guides') loadGuides();
  }, [subTab, typeFilter, categoryFilter, familyFilter, productTypeFilter, posStatusFilter]);

  useEffect(() => {
    if (!navIntent?.nonce) return;
    const nextQ = navIntent.masterSearch || '';
    const nextCat = navIntent.masterCategory || '';
    const nextFam = navIntent.masterFamily || '';
    if (nextQ || nextCat || nextFam) {
      setSubTab('products');
      setQ(nextQ);
      setCategoryFilter(nextCat);
      setFamilyFilter(nextFam);
      loadProducts(0, false, { q: nextQ, category: nextCat, product_family: nextFam });
    }
    onConsumeIntent?.();
  }, [navIntent?.nonce]);

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    if (subTab === 'products') loadProducts(0, false);
    else if (subTab === 'guides') loadGuides();
  };

  const handleDeleteProduct = async (p: any) => {
    const label = pName(p.barcode, p.name_vn, p.name_en);
    if (!confirm(t(`Xóa sản phẩm "${label}" (${p.barcode}) khỏi Master Data? Hành động này không xóa lịch sử đơn hàng cũ.`, `Delete "${label}" (${p.barcode}) from Master Data? Historical orders remain untouched.`))) {
      return;
    }
    setDeletingBc(p.barcode);
    try {
      await apiSend(`/api/master/products/${encodeURIComponent(p.barcode)}`, 'DELETE');
      window.dispatchEvent(new Event('benom-product-names-dirty'));
      onToast(t(`Đã xóa SKU ${p.barcode} khỏi Master Data`, `Deleted SKU ${p.barcode}`));
      loadProducts(0, false);
      loadSummary(true);
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      setDeletingBc(null);
    }
  };

  const handleCsvUpload = async (file: File | undefined) => {
    if (!file) return;
    setImportingCsv(true);
    try {
      const res = await apiUpload('/api/master/products/import-csv', file);
      window.dispatchEvent(new Event('benom-product-names-dirty'));
      onToast(t(`Đã nạp Master CSV: ${res.total_processed} SKU (+${res.inserted} mới, ${res.updated} cập nhật)!`, `Imported Master CSV: ${res.total_processed} SKUs (+${res.inserted} new, ${res.updated} updated)!`));
      loadProducts(0, false);
      loadSummary(true);
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      setImportingCsv(false);
      if (csvInputRef.current) csvInputRef.current.value = '';
    }
  };

  const catCounts = useMemo(() => {
    const c: Record<GuideCategory, number> = { ALL: guides.length, MIRROR: 0, TABLE: 0, CHAIR: 0, SOFA: 0, SHELF: 0, LAMP: 0 };
    for (const g of guides) {
      const cat = classifyGuideCategory(g);
      if (cat !== 'ALL') c[cat]++;
    }
    return c;
  }, [guides]);

  const totals = summary?.totals || {};
  const byCategory: any[] = summary?.by_category || [];

  const masterTiles = [
    ...(!isKtvGuidesOnly ? [
      {
        id: 'products',
        labelVi: 'Master Data SKU',
        labelEn: 'SKU Master Data',
        descVi: 'Quản lý 648+ SKU: Category, Family, kích thước đóng gói, POS 3001',
        descEn: 'Manage 648+ SKUs: Category, Family, packing dims & POS status',
        badge: totals.product_skus || undefined,
        icon: Package,
        gradient: 'bg-gradient-to-br from-[#B55D3C] to-[#7D381F]',
      },
      {
        id: 'dict',
        labelVi: 'Từ điển Tên SP',
        labelEn: 'Naming Dictionary',
        descVi: 'Quy chuẩn đặt tên sản phẩm, chất liệu & ý nghĩa mã dòng hàng',
        descEn: 'Product naming standards, materials & family meanings',
        icon: Sparkles,
        gradient: 'bg-gradient-to-br from-[#2C64B3] to-[#1A3B6E]',
      },
    ] : []),
    {
      id: 'guides',
      labelVi: 'Thư viện HDLR / HDBQ',
      labelEn: 'Assembly & Care Guides',
      descVi: 'Hướng dẫn lắp ráp & bảo quản trực quan cho KTV và khách hàng',
      descEn: 'Visual assembly & care guides for technicians and customers',
      badge: guides.length || undefined,
      icon: BookOpen,
      gradient: 'bg-gradient-to-br from-[#2F6B4A] to-[#1C422D]',
    },
  ].filter(tile => canDo(user, `master.${tile.id}`, 'view'));

  if (!subTab) {
    return (
      <SubModuleLauncher
        title={t('Master Data & Thư viện HDLR', 'Product Master & Guides')}
        subtitle={t(
          'Chọn danh mục Master SKU, Từ điển tên sản phẩm hoặc Thư viện hướng dẫn lắp ráp.',
          'Select SKU Master Data, Naming Dictionary, or Visual Assembly Guides.'
        )}
        tiles={masterTiles}
        onSelect={(id) => setSubTab(id as MasterSubTab)}
      />
    );
  }

  return (
    <div className="space-y-4">
      <SubModuleHeaderBar
        moduleLabel={t('Master & HDLR', 'Master & Guides')}
        currentLabel={masterTiles.find(x => x.id === subTab)?.[lang === 'en' ? 'labelEn' : 'labelVi'] || subTab}
        onBack={() => setSubTab(null)}
        siblings={masterTiles.map(x => ({ id: x.id, label: lang === 'en' ? x.labelEn : x.labelVi }))}
        activeId={subTab}
        onSelectSibling={(id) => setSubTab(id as MasterSubTab)}
        rightSlot={onNavigate && canDo(user, 'allowance', 'view') && !isKtvGuidesOnly ? (
          <button
            type="button"
            onClick={() => onNavigate('allowance', { subTab: 'rates' })}
            className="px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white hover:bg-[#FAF7F2] text-xs font-semibold text-[#3B281A] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <SlidersHorizontal className="w-3.5 h-3.5 text-[#234E36]" />
            {t('P_Handling & P_Install', 'P_Handling & P_Install')}
            <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        ) : undefined}
      />

      {subTab === 'products' && (
        <>
          {/* Summary KPI Strip */}
          {summary && (
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              <button
                type="button"
                onClick={() => { setProductTypeFilter(''); setPosStatusFilter(''); setCategoryFilter(''); setFamilyFilter(''); }}
                className="bg-white rounded-xl p-3 border border-[#E6DDD1] text-left hover:border-[#3B281A] cursor-pointer"
              >
                <div className="text-[11px] text-[#6e5543] font-semibold">{t('Tổng SKU Master', 'Total SKUs')}</div>
                <div className="text-xl font-bold text-[#3B281A] mt-0.5">{fmtNum(totals.product_skus || 0)}</div>
              </button>
              <button
                type="button"
                onClick={() => setProductTypeFilter(p => (p === 'Hàng sản xuất' ? '' : 'Hàng sản xuất'))}
                className={`rounded-xl p-3 border text-left cursor-pointer ${productTypeFilter === 'Hàng sản xuất' ? 'bg-[#3B281A] text-white border-[#3B281A]' : 'bg-white border-[#E6DDD1] hover:border-[#3B281A]'}`}
              >
                <div className={`text-[11px] font-semibold ${productTypeFilter === 'Hàng sản xuất' ? 'text-[#D6BCA5]' : 'text-[#6e5543]'}`}>
                  Hàng sản xuất
                </div>
                <div className="text-xl font-bold mt-0.5">{fmtNum(totals.manufactured || 0)}</div>
              </button>
              <button
                type="button"
                onClick={() => setProductTypeFilter(p => (p === 'Traffic Builder' ? '' : 'Traffic Builder'))}
                className={`rounded-xl p-3 border text-left cursor-pointer ${productTypeFilter === 'Traffic Builder' ? 'bg-[#224B85] text-white border-[#224B85]' : 'bg-white border-[#E6DDD1] hover:border-[#224B85]'}`}
              >
                <div className={`text-[11px] font-semibold ${productTypeFilter === 'Traffic Builder' ? 'text-blue-100' : 'text-[#6e5543]'}`}>
                  Traffic Builder
                </div>
                <div className="text-xl font-bold mt-0.5">{fmtNum(totals.traffic_builder || 0)}</div>
              </button>
              <button
                type="button"
                onClick={() => setPosStatusFilter(p => (p === 'Đang bán' ? '' : 'Đang bán'))}
                className={`rounded-xl p-3 border text-left cursor-pointer ${posStatusFilter === 'Đang bán' ? 'bg-[#234E36] text-white border-[#234E36]' : 'bg-white border-[#E6DDD1] hover:border-[#234E36]'}`}
              >
                <div className={`text-[11px] font-semibold ${posStatusFilter === 'Đang bán' ? 'text-emerald-100' : 'text-[#6e5543]'}`}>
                  {t('Đang bán POS 3001', 'Selling POS 3001')}
                </div>
                <div className="text-xl font-bold mt-0.5">{fmtNum(totals.active_pos || 0)}</div>
              </button>
              <div className="bg-white rounded-xl p-3 border border-[#E6DDD1] flex flex-col justify-between">
                <div className="text-[11px] text-[#6e5543] font-semibold">{t('Liên kết nhanh Kho vận', 'Warehouse Shortcut')}</div>
                {onNavigate && (
                  <button
                    type="button"
                    onClick={() => onNavigate('warehouse', { subTab: 'aging', agingMasterCategory: categoryFilter || undefined, agingProductFamily: familyFilter || undefined })}
                    className="mt-1 px-2.5 py-1.5 rounded-lg bg-[#FAF7F2] hover:bg-[#EFE7DC] border border-[#D6BCA5] text-[11px] font-bold text-[#3B281A] inline-flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <Clock className="w-3.5 h-3.5 text-[#224B85]" /> {t('Xem Aging Stock theo Category →', 'Open Aging by Category →')}
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Category Quick Pills */}
          {byCategory.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <button
                type="button"
                onClick={() => setCategoryFilter('')}
                className={`px-2.5 py-1 rounded-full border font-semibold cursor-pointer ${
                  categoryFilter === '' ? 'bg-[#3B281A] text-white border-[#3B281A]' : 'bg-white text-[#6e5543] border-[#D6BCA5] hover:bg-[#F8F4EC]'
                }`}
              >
                {t('Tất cả Category', 'All Categories')}
              </button>
              {byCategory.map((c: any) => (
                <button
                  key={c.category}
                  type="button"
                  onClick={() => setCategoryFilter(prev => (prev === c.category ? '' : c.category))}
                  className={`px-2.5 py-1 rounded-full border font-semibold cursor-pointer ${
                    categoryFilter === c.category ? 'bg-[#3B281A] text-white border-[#3B281A]' : 'bg-white text-[#3B281A] border-[#D6BCA5] hover:bg-[#F8F4EC]'
                  }`}
                >
                  {c.category} <span className="opacity-75">({c.total})</span>
                </button>
              ))}
            </div>
          )}

          {/* Search & Multi-filter Bar + Actions */}
          <form onSubmit={handleSearch} className="bg-white rounded-xl p-3.5 border border-[#E6DDD1] flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[210px]">
              <Search className="w-4 h-4 text-[#6e5543] absolute left-3 top-2.5" />
              <input
                value={q}
                onChange={e => setQ(e.target.value)}
                placeholder={t('Tìm Barcode, SKU, Tên SP (VN/EN), NCC...', 'Search Barcode, SKU, Name, Supplier...')}
                className="w-full pl-9 pr-3 py-2 rounded-lg border border-[#D6BCA5] bg-white text-xs"
              />
            </div>

            <select value={familyFilter} onChange={e => setFamilyFilter(e.target.value)} className="px-2.5 py-2 rounded-lg border border-[#D6BCA5] bg-white text-xs font-medium max-w-[200px]">
              <option value="">{t('Tất cả Product Family', 'All Product Families')}</option>
              {dropdowns.product_families.map((f: string) => <option key={f} value={f}>{f}</option>)}
            </select>

            <select value={posStatusFilter} onChange={e => setPosStatusFilter(e.target.value)} className="px-2.5 py-2 rounded-lg border border-[#D6BCA5] bg-white text-xs font-medium">
              <option value="">{t('Tất cả POS 3001', 'All POS 3001')}</option>
              {dropdowns.pos_statuses.map((ps: string) => <option key={ps} value={ps}>{ps}</option>)}
            </select>

            <select value={typeFilter} onChange={e => setTypeFilter(e.target.value)} className="px-2.5 py-2 rounded-lg border border-[#D6BCA5] bg-white text-xs font-medium">
              <option value="">{t('Tất cả Item Type', 'All Item Types')}</option>
              <option value="PRODUCT">PRODUCT</option>
              <option value="SERVICE_FEE">SERVICE_FEE</option>
              <option value="PACKAGING">PACKAGING</option>
            </select>

            <button type="submit" className="px-3.5 py-2 rounded-lg bg-[#3B281A] text-white text-xs font-semibold cursor-pointer">
              {t('Lọc', 'Filter')}
            </button>

            {(canImportMaster || canCreateMaster) && (
              <div className="flex items-center gap-2 ml-auto">
                {canImportMaster && (
                  <>
                    <input
                      ref={csvInputRef}
                      type="file"
                      accept=".csv"
                      className="hidden"
                      onChange={e => handleCsvUpload(e.target.files?.[0])}
                    />
                    <button
                      type="button"
                      disabled={importingCsv}
                      onClick={() => csvInputRef.current?.click()}
                      className="px-3 py-2 rounded-lg border border-[#D6BCA5] bg-[#FAF7F2] hover:bg-[#EFE7DC] text-xs font-semibold text-[#3B281A] inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <UploadCloud className="w-3.5 h-3.5" /> {importingCsv ? t('Đang nạp...', 'Importing...') : t('Nạp Master CSV', 'Import CSV')}
                    </button>
                  </>
                )}
                {canCreateMaster && (
                  <button
                    type="button"
                    onClick={() => setFormModal({ mode: 'create' })}
                    className="px-3.5 py-2 rounded-lg bg-[#234E36] hover:bg-[#1b3d2a] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" /> {t('Thêm sản phẩm', 'Add Product')}
                  </button>
                )}
              </div>
            )}
          </form>

          {/* Products Table */}
          <div className="bg-white rounded-xl border border-[#E6DDD1] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="bg-[#F8F4EC] border-b border-[#E6DDD1] text-[#6e5543]">
                    <th className="py-2.5 px-3">Barcode / SKU</th>
                    <th className="py-2.5 px-3">{t('Tên sản phẩm & NCC', 'Product & Supplier')}</th>
                    <th className="py-2.5 px-2.5">{t('Category / Family', 'Category / Family')}</th>
                    <th className="py-2.5 px-2">{t('Loại & POS 3001', 'Type & POS 3001')}</th>
                    <th className="py-2.5 px-2 text-right">{t('Giá bán', 'Retail Price')}</th>
                    <th className="py-2.5 px-2 text-right">{t('Nặng / CBM', 'Wt / CBM')}</th>
                    <th className="py-2.5 px-2 text-center">{t('HDBQ / HDLR', 'Guides')}</th>
                    <th className="py-2.5 px-2.5 text-center">{t('Thao tác', 'Actions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F0E9DF]">
                  {products.map(p => (
                    <tr key={p.barcode} className="hover:bg-[#FAF7F2]">
                      <td className="py-2 px-3 align-top">
                        <div className="font-mono text-[11px] font-semibold text-[#3B281A]">{p.barcode}</div>
                        {p.sku && <div className="font-mono text-[10px] text-[#6e5543]">{p.sku}</div>}
                      </td>
                      <td className="py-2 px-3 max-w-[260px]">
                        <div className="font-semibold text-[#3B281A]">
                          {pName(p.barcode, p.name_vn, p.name_en)}
                          {p.is_top_50 ? <span className="ml-1.5 px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-bold">Top 50</span> : null}
                          {p.net_weight_g >= 25000 ? <span className="ml-1.5 px-1.5 py-0.5 rounded bg-red-100 text-[#9A2B26] text-[10px] font-bold">≥25kg</span> : null}
                        </div>
                        <div className="text-[10px] text-[#6e5543] truncate">
                          {p.supplier_name || '—'} {p.color ? `· ${p.color}` : ''} {p.country ? `· ${p.country}` : ''}
                        </div>
                      </td>
                      <td className="py-2 px-2.5">
                        {p.category ? (
                          <button
                            type="button"
                            onClick={() => setCategoryFilter(p.category)}
                            className="block text-left text-[11px] font-semibold text-[#224B85] hover:underline cursor-pointer"
                          >
                            {p.category}
                          </button>
                        ) : (
                          <span className="text-[11px] text-[#a38f7e]">—</span>
                        )}
                        {(p.product_family || p.sub_family) && (
                          <div className="text-[10px] text-[#6e5543]">
                            {p.product_family || ''}{p.product_family && p.sub_family ? ' · ' : ''}{p.sub_family ? <span className="font-semibold text-[#3B281A]">{p.sub_family}</span> : ''}
                          </div>
                        )}
                      </td>
                      <td className="py-2 px-2 whitespace-nowrap">
                        <div className="flex flex-col gap-1">
                          {p.product_type && (
                            <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold w-fit ${p.product_type === 'Hàng sản xuất' ? 'bg-[#EFE7DC] text-[#3B281A]' : 'bg-blue-50 text-[#224B85]'}`}>
                              {p.product_type === 'Hàng sản xuất' ? t('Hàng sản xuất', 'Manufacture (benom)') : p.product_type}
                            </span>
                          )}
                          {p.pos_status && (
                            <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold w-fit ${
                              p.pos_status === 'Đang bán' ? 'bg-emerald-50 text-[#234E36]' :
                              p.pos_status === 'Ngưng kinh doanh' ? 'bg-red-50 text-[#9A2B26]' :
                              'bg-gray-100 text-gray-700'
                            }`}>
                              {p.pos_status}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-2 px-2 text-right font-semibold text-[#3B281A] whitespace-nowrap">
                        {p.retail_price ? fmtVnd(p.retail_price) : '—'}
                      </td>
                      <td className="py-2 px-2 text-right whitespace-nowrap">
                        <div className="font-medium">{p.net_weight_g ? `${(p.net_weight_g / 1000).toFixed(1)} kg` : '—'}</div>
                        <div className="text-[10px] text-[#6e5543]">
                          {p.cbm_m3 > 0 ? `${Number(p.cbm_m3).toFixed(4)} m³` : (p.box_w_cm > 0 ? `${p.box_w_cm}×${p.box_d_cm}×${p.box_h_cm}` : '—')}
                        </div>
                      </td>
                      <td className="py-2 px-2 text-center whitespace-nowrap">
                        {p.guide_id ? (
                          <button
                            type="button"
                            onClick={() => openGuideById(p.guide_id, 0)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-full bg-blue-50 text-[#224B85] border border-blue-200 hover:bg-blue-100 text-[10px] font-bold cursor-pointer"
                            title={t(`Mở bản vẽ .webp HDBQ & HDLR — ${p.guide_title}`, `Open .webp Guide — ${p.guide_title}`)}
                          >
                            <ImageIcon className="w-3 h-3" /> {p.guide_image_count} {t('ảnh', 'imgs')}
                          </button>
                        ) : (
                          <span className="text-[10px] text-[#a38f7e]">—</span>
                        )}
                      </td>
                      <td className="py-2 px-2.5 text-center whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {onNavigate && (
                            <button
                              type="button"
                              onClick={() => onNavigate('warehouse', { subTab: 'aging', agingSearch: p.barcode })}
                              className="px-2 py-1 rounded bg-[#FAF7F2] hover:bg-[#EFE7DC] border border-[#D6BCA5] text-[10px] font-semibold text-[#224B85] cursor-pointer"
                              title={t('Xem tồn kho & Aging Stock của Barcode này', 'View Aging Stock for this Barcode')}
                            >
                              Aging →
                            </button>
                          )}
                          {canUpdateMaster && (
                            <button
                              type="button"
                              onClick={() => setFormModal({ mode: 'edit', product: p })}
                              className="p-1.5 rounded hover:bg-[#EFE7DC] text-[#3B281A] cursor-pointer"
                              title={t('Chỉnh sửa sản phẩm', 'Edit product')}
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {canDeleteMaster && (
                            <button
                              type="button"
                              disabled={deletingBc === p.barcode}
                              onClick={() => handleDeleteProduct(p)}
                              className="p-1.5 rounded hover:bg-red-50 text-[#9A2B26] cursor-pointer disabled:opacity-50"
                              title={t('Xóa sản phẩm', 'Delete product')}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                  {products.length === 0 && (
                    <tr>
                      <td colSpan={8} className="py-8 text-center text-[#6e5543]">
                        {t('Không tìm thấy sản phẩm nào khớp bộ lọc.', 'No matching products found.')}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            {products.length < totalProducts && (
              <div className="p-3 bg-[#FAF7F2] border-t border-[#E6DDD1] flex items-center justify-between text-xs">
                <span className="text-[#6e5543]">{t('Đang hiển thị', 'Showing')} <strong>{products.length}</strong> / {totalProducts} SKU</span>
                <button
                  disabled={loadingMore}
                  onClick={() => loadProducts(products.length, true)}
                  className="px-4 py-1.5 rounded-lg bg-[#3B281A] text-white font-semibold hover:bg-[#563C28] cursor-pointer disabled:opacity-60"
                >
                  {loadingMore ? t('Đang tải...', 'Loading...') : t(`Tải thêm ${Math.min(PAGE_SIZE, totalProducts - products.length)} SKU`, `Load ${Math.min(PAGE_SIZE, totalProducts - products.length)} more SKUs`)}
                </button>
              </div>
            )}
          </div>
        </>
      )}

      {subTab === 'dict' && (
        <Suspense fallback={<div className="bg-white rounded-xl p-8 text-center text-xs text-[#6e5543] border border-[#E6DDD1]">{t('Đang tải từ điển sản phẩm...', 'Loading dictionary...')}</div>}>
          <ProductNamingDictPanel
            onSelectCollectionSearch={(kw) => {
              setSubTab('products');
              setQ(kw);
              loadProducts(0, false, { q: kw });
            }}
          />
        </Suspense>
      )}

      {subTab === 'guides' && (
        <div className="space-y-4">
          <form onSubmit={handleSearch} className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-4 h-4 text-[#6e5543] absolute left-3 top-2.5" />
              <input
                value={q}
                onChange={e => setQ(e.target.value)}
                placeholder={t('Tìm bản vẽ theo tên SP, dòng SP hoặc Barcode (Be-There, Noma, Murest, Lilow, 893...)', 'Search drawings by product, collection, or Barcode...')}
                className="w-full pl-9 pr-3 py-2 rounded-lg border border-[#D6BCA5] bg-white text-xs"
              />
            </div>
            <button type="submit" className="px-4 py-2 rounded-lg bg-[#3B281A] text-white text-xs font-semibold cursor-pointer">
              {t('Tìm kiếm', 'Search')}
            </button>
          </form>

          {/* Category Filter Pills for Official .webp Guides */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            {([
              ['ALL', `${t('Tất cả bản vẽ', 'All Guides')} (${catCounts.ALL})`],
              ['TABLE', `${t('Bàn', 'Tables')} (${catCounts.TABLE})`],
              ['CHAIR', `${t('Ghế & Đôn', 'Chairs & Stools')} (${catCounts.CHAIR})`],
              ['SOFA', `Sofa (${catCounts.SOFA})`],
              ['SHELF', `${t('Kệ', 'Shelves')} (${catCounts.SHELF})`],
              ['MIRROR', `${t('Gương', 'Mirrors')} (${catCounts.MIRROR})`],
              ['LAMP', `${t('Đèn', 'Lamps')} (${catCounts.LAMP})`],
            ] as [GuideCategory, string][]).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => setGuideCat(k)}
                className={`px-3 py-1.5 rounded-lg font-semibold cursor-pointer border transition-colors ${
                  guideCat === k
                    ? 'bg-[#3B281A] text-[#F8F4EC] border-[#3B281A]'
                    : 'bg-white text-[#3B281A] border-[#D6BCA5] hover:bg-[#F8F4EC]'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {(guideCat === 'ALL' ? guides : guides.filter(g => classifyGuideCategory(g) === guideCat)).map(g => (
              <div key={g.id} className="bg-white rounded-xl p-4 border border-[#E6DDD1] space-y-2.5 flex flex-col justify-between">
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="px-2 py-0.5 rounded bg-[#F8F4EC] border border-[#D6BCA5] text-[10px] font-bold text-[#3B281A]">
                        {g.product_line || 'benom'} • {g.guide_type || 'HDBQ & HDLR'}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-blue-50 border border-blue-200 text-[10px] font-bold text-[#224B85] inline-flex items-center gap-1">
                        <ImageIcon className="w-3 h-3" /> {g.images.length} {t('ảnh .webp', '.webp imgs')}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {g.source_url && (
                        <a
                          href={g.source_url}
                          target="_blank"
                          rel="noreferrer"
                          className="text-[11px] text-[#6e5543] hover:text-[#3B281A]"
                          title={t('Mở trên benom.com.vn', 'Open on benom.com.vn')}
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={() => setLightboxGuide({ ...g, initialIndex: 0 })}
                        className="text-[11px] font-semibold text-[#224B85] hover:underline cursor-pointer"
                      >
                        {t('Phóng to', 'Zoom')}
                      </button>
                    </div>
                  </div>

                  <h3 className="font-bold text-sm text-[#3B281A]">{g.title}</h3>

                  {g.barcodes && g.barcodes.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {g.barcodes.slice(0, 6).map((bc: string) => (
                        <span key={bc} className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-[#FAF7F2] border border-[#EFE7DC] text-[#6e5543]">
                          {bc}
                        </span>
                      ))}
                      {g.barcodes.length > 6 && (
                        <span className="text-[10px] text-[#6e5543] px-1">+{g.barcodes.length - 6} {t('mã', 'more')}</span>
                      )}
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-2 pt-1">
                    {g.images.slice(0, 4).map((im: any, idx: number) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => setLightboxGuide({ ...g, initialIndex: idx })}
                        className="group relative rounded-lg overflow-hidden border border-[#E6DDD1] bg-[#FAF7F2] hover:border-[#224B85] text-left cursor-pointer"
                      >
                        <img
                          src={im.cdn_url}
                          alt={`${g.title} - ${im.label}`}
                          loading="lazy"
                          onError={(e) => {
                            const el = e.currentTarget;
                            if (im.local_path && !el.dataset.fb) {
                              el.dataset.fb = '1';
                              el.src = im.local_path;
                            }
                          }}
                          className="w-full h-32 object-cover object-top group-hover:scale-[1.02] transition-transform"
                        />
                        <div className="px-2 py-1 bg-white/95 border-t border-[#EFE7DC] text-[10px] font-semibold text-[#3B281A] truncate">
                          {String(idx + 1).padStart(2, '0')}. {im.label}
                        </div>
                      </button>
                    ))}
                    {g.images.length > 4 && (
                      <button
                        type="button"
                        onClick={() => setLightboxGuide({ ...g, initialIndex: 4 })}
                        className="col-span-2 py-1.5 rounded-lg bg-[#F8F4EC] text-[11px] font-semibold text-[#224B85] hover:bg-[#EFE7DC] cursor-pointer"
                      >
                        {t(`+ Xem thêm ${g.images.length - 4} ảnh hướng dẫn khác`, `+ View ${g.images.length - 4} more guide images`)}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))}
            {guides.length === 0 && (
              <div className="col-span-full py-10 text-center text-xs text-[#6e5543] bg-white rounded-xl border border-[#E6DDD1]">
                {t('Không tìm thấy bản vẽ hướng dẫn nào khớp từ khóa.', 'No matching guides found.')}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Lazy-loaded Visual Guide Lightbox Modal */}
      {lightboxGuide && (
        <Suspense fallback={null}>
          <GuideLightboxModal guide={lightboxGuide} onClose={() => setLightboxGuide(null)} />
        </Suspense>
      )}

      {/* Lazy-loaded Master Data Add / Edit Modal */}
      {formModal && (
        <Suspense fallback={null}>
          <ProductMasterFormModal
            mode={formModal.mode}
            initialProduct={formModal.product}
            dropdowns={dropdowns}
            onSaved={() => {
              setFormModal(null);
              loadProducts(0, false);
              loadSummary(true);
            }}
            onClose={() => setFormModal(null)}
            onToast={onToast}
          />
        </Suspense>
      )}
    </div>
  );
}
