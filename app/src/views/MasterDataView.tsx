import React, { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { BookOpen, Edit3, ExternalLink, Image as ImageIcon, Package, Search, X } from 'lucide-react';
import { apiGet, apiGetPage, apiSend, AuthUser, fmtVnd } from '../api';
import { useI18n } from '../i18n';
import NumberInput from '../components/NumberInput';
import type { GuideLightboxData } from '../components/GuideLightboxModal';

const GuideLightboxModal = lazy(() => import('../components/GuideLightboxModal'));

interface Props {
  user: AuthUser;
  onToast: (msg: string, tone?: 'ok' | 'err') => void;
}

const PAGE_SIZE = 50;

type GuideCategory = 'ALL' | 'MIRROR' | 'TABLE' | 'CHAIR' | 'SOFA' | 'SHELF' | 'LAMP';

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

export default function MasterDataView({ user, onToast }: Props) {
  const { t, pName } = useI18n();
  const canEditMaster = user.role === 'ADMIN';
  const [subTab, setSubTabState] = useState<'products' | 'guides'>(() =>
    (localStorage.getItem('benom_master_subtab') === 'guides' ? 'guides' : 'products')
  );
  const setSubTab = (v: 'products' | 'guides') => {
    setSubTabState(v);
    localStorage.setItem('benom_master_subtab', v);
  };
  const [q, setQ] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [guideCat, setGuideCat] = useState<GuideCategory>('ALL');
  const [products, setProducts] = useState<any[]>([]);
  const [totalProducts, setTotalProducts] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);

  const [guides, setGuides] = useState<any[]>([]);
  const [lightboxGuide, setLightboxGuide] = useState<GuideLightboxData | null>(null);
  const [editing, setEditing] = useState<any>(null);

  const loadProducts = async (offset = 0, append = false) => {
    if (append) setLoadingMore(true);
    try {
      const { data, total } = await apiGetPage(
        `/api/master/products?q=${encodeURIComponent(q)}&type=${encodeURIComponent(typeFilter)}&limit=${PAGE_SIZE}&offset=${offset}`,
        { cacheMs: 30000 }
      );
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
    if (subTab === 'products') loadProducts(0, false);
    else loadGuides();
  }, [subTab, typeFilter]);

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    if (subTab === 'products') loadProducts(0, false);
    else loadGuides();
  };

  const saveEdit = async () => {
    try {
      await apiSend(`/api/master/products/${encodeURIComponent(editing.barcode)}`, 'PUT', editing);
      window.dispatchEvent(new Event('benom-product-names-dirty'));
      onToast(t(`Đã cập nhật SKU ${editing.barcode}`, `Updated SKU ${editing.barcode}`));
      setEditing(null);
      loadProducts(0, false);
    } catch (e: any) {
      onToast(e.message, 'err');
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

  const filteredGuides = useMemo(() => {
    if (guideCat === 'ALL') return guides;
    return guides.filter(g => classifyGuideCategory(g) === guideCat);
  }, [guides, guideCat]);

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-[#3B281A]">{t('Danh Mục Master & Thư Viện HDLR / HDBQ', 'Master Data & Assembly / Care Guides')}</h1>
          <p className="text-xs text-[#6e5543]">{t('Nguồn sự thật duy nhất (SKU ERP) & bộ bản vẽ .webp Hướng dẫn bảo quản / lắp ráp chính thức từ benom.com.vn.', 'Single Source of Truth (ERP SKUs) & official .webp Care / Assembly Guides from benom.com.vn.')}</p>
        </div>
        <div className="flex bg-[#EFE7DC] p-1 rounded-lg self-start">
          <button
            onClick={() => setSubTab('products')}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${subTab === 'products' ? 'bg-[#3B281A] text-white' : 'text-[#3B281A]'}`}
          >
            <Package className="w-3.5 h-3.5" /> {t('Master Data SKU', 'SKU Master Data')}
          </button>
          <button
            onClick={() => setSubTab('guides')}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${subTab === 'guides' ? 'bg-[#3B281A] text-white' : 'text-[#3B281A]'}`}
          >
            <BookOpen className="w-3.5 h-3.5" /> {t('Thư viện HDLR / HDBQ', 'Assembly & Care Guides')}
          </button>
        </div>
      </div>

      {/* Search Bar */}
      <form onSubmit={handleSearch} className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-[#6e5543] absolute left-3 top-2.5" />
          <input
            value={q}
            onChange={e => setQ(e.target.value)}
            placeholder={
              subTab === 'products'
                ? t('Tìm theo Barcode, tên sản phẩm, NCC...', 'Search by Barcode, product name, supplier...')
                : t('Tìm bản vẽ theo tên SP, dòng SP hoặc Barcode (Be-There, Noma, Murest, Lilow, 893...)', 'Search drawings by product, collection, or Barcode (Be-There, Noma, Murest, Lilow...)')
            }
            className="w-full pl-9 pr-3 py-2 rounded-lg border border-[#D6BCA5] bg-white text-xs"
          />
        </div>
        {subTab === 'products' && (
          <select
            value={typeFilter}
            onChange={e => setTypeFilter(e.target.value)}
            className="px-3 py-2 rounded-lg border border-[#D6BCA5] bg-white text-xs font-medium"
          >
            <option value="">{t('Tất cả phân loại', 'All Item Types')}</option>
            <option value="PRODUCT">{t('Sản phẩm nội thất (PRODUCT)', 'Furniture SKUs (PRODUCT)')}</option>
            <option value="SERVICE_FEE">{t('Phí dịch vụ POS (19 SKU)', 'POS Service Fees (19 SKUs)')}</option>
            <option value="PACKAGING">{t('Bao bì / Túi giấy (BN-*)', 'Packaging / Bags (BN-*)')}</option>
          </select>
        )}
        <button type="submit" className="px-4 py-2 rounded-lg bg-[#3B281A] text-white text-xs font-semibold cursor-pointer">
          {t('Tìm kiếm', 'Search')}
        </button>
      </form>

      {subTab === 'products' ? (
        <div className="bg-white rounded-xl border border-[#E6DDD1] overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="bg-[#F8F4EC] border-b border-[#E6DDD1] text-[#6e5543]">
                  <th className="py-2.5 px-3">Barcode</th>
                  <th className="py-2.5 px-3">{t('Tên sản phẩm / Loại', 'Product Name / Type')}</th>
                  <th className="py-2.5 px-2 text-center">{t('HDBQ / HDLR', 'Guides')}</th>
                  <th className="py-2.5 px-2 text-right">{t('Giá bán', 'Retail Price')}</th>
                  <th className="py-2.5 px-2 text-right">{t('Nặng (kg)', 'Weight (kg)')}</th>
                  <th className="py-2.5 px-2 text-right">P_Handling</th>
                  <th className="py-2.5 px-2 text-right">P_Install</th>
                  <th className="py-2.5 px-2 text-center">{t('Bảo hành', 'Warranty')}</th>
                  <th className="py-2.5 px-2 text-center">Min 3001</th>
                  {canEditMaster && <th className="py-2.5 px-2 text-center">{t('Sửa', 'Edit')}</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0E9DF]">
                {products.map(p => (
                  <tr key={p.barcode} className="hover:bg-[#FAF7F2]">
                    <td className="py-2 px-3 font-mono text-[11px]">{p.barcode}</td>
                    <td className="py-2 px-3">
                      <div className="font-medium text-[#3B281A]">
                        {pName(p.barcode, p.name_vn, p.name_en)}
                        {p.is_top_50 ? <span className="ml-1.5 px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-bold">Top 50</span> : null}
                        {p.net_weight_g >= 25000 ? <span className="ml-1.5 px-1.5 py-0.5 rounded bg-red-100 text-[#9A2B26] text-[10px] font-bold">≥25kg (2 KTV)</span> : null}
                      </div>
                      <div className="text-[10px] text-[#6e5543]">{p.item_type} • {p.supplier_name || '—'}</div>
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
                    <td className="py-2 px-2 text-right font-medium">{p.retail_price ? fmtVnd(p.retail_price) : '—'}</td>
                    <td className="py-2 px-2 text-right">{p.net_weight_g ? (p.net_weight_g / 1000).toFixed(1) : '—'}</td>
                    <td className="py-2 px-2 text-right">{fmtVnd(p.p_handling)}</td>
                    <td className="py-2 px-2 text-right">{fmtVnd(p.p_installation)}</td>
                    <td className="py-2 px-2 text-center">{p.warranty_months ? `${p.warranty_months}${t('T', 'm')}` : t('Không', 'None')}</td>
                    <td className="py-2 px-2 text-center font-semibold">{p.min_stock_3001}</td>
                    {canEditMaster && (
                      <td className="py-2 px-2 text-center">
                        <button onClick={() => setEditing({ ...p })} className="p-1 rounded hover:bg-[#EFE7DC] text-[#3B281A] cursor-pointer">
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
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
      ) : (
        <div className="space-y-4">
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
            {filteredGuides.map(g => (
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
            {filteredGuides.length === 0 && (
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

      {/* Edit Modal */}
      {editing && (
        <div className="fixed inset-0 z-40 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-2xl w-full max-w-md p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-[#E6DDD1] pb-2">
              <div className="font-bold text-[#3B281A]">{t('Cập nhật SKU', 'Edit SKU')} {editing.barcode}</div>
              <button onClick={() => setEditing(null)} className="cursor-pointer"><X className="w-4 h-4" /></button>
            </div>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="col-span-2">
                <label className="font-semibold text-[#6e5543]">{t('Tên sản phẩm (VI)', 'Product Name (VI)')}</label>
                <input value={editing.name_vn || ''} onChange={e => setEditing({ ...editing, name_vn: e.target.value })} className="w-full mt-1 px-2.5 py-1.5 border border-[#D6BCA5] rounded-lg" />
              </div>
              <div className="col-span-2">
                <label className="font-semibold text-[#6e5543]">{t('Tên tiếng Anh (EN)', 'English Name (EN)')}</label>
                <input value={editing.name_en || ''} onChange={e => setEditing({ ...editing, name_en: e.target.value })} placeholder="English product name..." className="w-full mt-1 px-2.5 py-1.5 border border-[#D6BCA5] rounded-lg" />
              </div>
              <div>
                <label className="font-semibold text-[#6e5543]">P_Handling (đ)</label>
                <NumberInput min={0} value={editing.p_handling} onChange={v => setEditing({ ...editing, p_handling: v })} className="w-full mt-1 px-2.5 py-1.5 border border-[#D6BCA5] rounded-lg text-right font-semibold" />
              </div>
              <div>
                <label className="font-semibold text-[#6e5543]">P_Installation (đ)</label>
                <NumberInput min={0} value={editing.p_installation} onChange={v => setEditing({ ...editing, p_installation: v })} className="w-full mt-1 px-2.5 py-1.5 border border-[#D6BCA5] rounded-lg text-right font-semibold" />
              </div>
              <div>
                <label className="font-semibold text-[#6e5543]">{t('Khối lượng (gram)', 'Net Weight (g)')}</label>
                <NumberInput min={0} value={editing.net_weight_g} onChange={v => setEditing({ ...editing, net_weight_g: v })} className="w-full mt-1 px-2.5 py-1.5 border border-[#D6BCA5] rounded-lg text-right font-semibold" />
              </div>
              <div>
                <label className="font-semibold text-[#6e5543]">Min Stock 3001</label>
                <NumberInput min={0} value={editing.min_stock_3001} onChange={v => setEditing({ ...editing, min_stock_3001: v })} className="w-full mt-1 px-2.5 py-1.5 border border-[#D6BCA5] rounded-lg text-right font-semibold" />
              </div>
              <div className="col-span-2 grid grid-cols-3 gap-2">
                <div>
                  <label className="font-semibold text-[#6e5543]">{t('Hộp Rộng (cm)', 'Box W (cm)')}</label>
                  <NumberInput allowDecimal min={0} value={editing.box_w_cm || 0} onChange={v => setEditing({ ...editing, box_w_cm: v })} className="w-full mt-1 px-2 py-1.5 border border-[#D6BCA5] rounded-lg text-right font-semibold" />
                </div>
                <div>
                  <label className="font-semibold text-[#6e5543]">{t('Hộp Sâu (cm)', 'Box D (cm)')}</label>
                  <NumberInput allowDecimal min={0} value={editing.box_d_cm || 0} onChange={v => setEditing({ ...editing, box_d_cm: v })} className="w-full mt-1 px-2 py-1.5 border border-[#D6BCA5] rounded-lg text-right font-semibold" />
                </div>
                <div>
                  <label className="font-semibold text-[#6e5543]">{t('Hộp Cao (cm)', 'Box H (cm)')}</label>
                  <NumberInput allowDecimal min={0} value={editing.box_h_cm || 0} onChange={v => setEditing({ ...editing, box_h_cm: v })} className="w-full mt-1 px-2 py-1.5 border border-[#D6BCA5] rounded-lg text-right font-semibold" />
                </div>
              </div>
              <label className="col-span-2 flex items-center gap-2 mt-1">
                <input type="checkbox" checked={Boolean(editing.is_top_50)} onChange={e => setEditing({ ...editing, is_top_50: e.target.checked ? 1 : 0 })} />
                <span>{t('Đánh dấu SKU Top 50 ưu tiên châm hàng', 'Mark as Top 50 replenishment priority SKU')}</span>
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button onClick={() => setEditing(null)} className="px-3 py-1.5 rounded-lg border border-[#D6BCA5] text-xs cursor-pointer">{t('Hủy', 'Cancel')}</button>
              <button onClick={saveEdit} className="px-4 py-1.5 rounded-lg bg-[#3B281A] text-white text-xs font-semibold cursor-pointer">{t('Lưu thay đổi', 'Save Changes')}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
