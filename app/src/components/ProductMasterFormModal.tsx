import React, { useState } from 'react';
import { FileCheck2, Package, Ruler, Save, Tag, X } from 'lucide-react';
import { apiSend } from '../api';
import { useI18n } from '../i18n';
import NumberInput from './NumberInput';

interface Dropdowns {
  categories: string[];
  sub_families: string[];
  product_families: string[];
  statuses: string[];
  barcode_owners: string[];
  countries: string[];
  units: string[];
  product_types: string[];
  pos_statuses: string[];
}

interface Props {
  mode: 'create' | 'edit';
  initialProduct?: any;
  dropdowns: Dropdowns;
  onSaved: (barcode: string) => void;
  onClose: () => void;
  onToast: (msg: string, tone?: 'ok' | 'err') => void;
}

type ModalTab = 'identity' | 'commercial' | 'specs' | 'compliance';

const BLANK_PRODUCT = {
  barcode: '',
  sku: '',
  product_id: '',
  image_url: '',
  barcode_owner: 'Benom',
  name_vn: '',
  name_en: '',
  version_vn: '',
  version_en: '',
  category: 'FURNITURE - Nội thất',
  product_family: 'TABLES & CHAIRS - Bàn & Ghế',
  sub_family: '',
  product_type: 'Hàng sản xuất',
  pos_status: 'Đang bán',
  status: 'Active',
  launching_time: '',
  item_type: 'PRODUCT',
  supplier_code: '',
  supplier_name: '',
  unit: 'Cai',
  retail_price: 0,
  cost_price: 0,
  discount_included_pct: 0,
  additional_rebate_pct: 0,
  material: '',
  color: '',
  volume_ml: 0,
  description: '',
  length_mm: 0,
  width_mm: 0,
  height_mm: 0,
  net_weight_g: 0,
  gross_weight_g: 0,
  box_w_cm: 0,
  box_d_cm: 0,
  box_h_cm: 0,
  box_type: '',
  cbm_m3: 0,
  moq: 0,
  packing_qty: 1,
  number_of_ctn: 1,
  max_stack: 1,
  warranty_policy: 'Không bảo hành',
  warranty_months: 0,
  shelf_life: 'Không có',
  country: 'Viet Nam',
  has_label: 0,
  has_hdlr: 0,
  has_hdbq: 0,
  has_hangtag: 0,
  carton_artwork: '',
  test_qc_report: '',
  compliance_notes: '',
  product_brief: '',
  product_photo_link: '',
  lifecycle_status: '',
  dev_progress_pct: 0,
  min_stock_3001: 0,
  is_top_50: 0,
};

export default function ProductMasterFormModal({ mode, initialProduct, dropdowns, onSaved, onClose, onToast }: Props) {
  const { t } = useI18n();
  const [activeTab, setActiveTab] = useState<ModalTab>('identity');
  const [form, setForm] = useState<any>(() =>
    mode === 'edit' && initialProduct ? { ...BLANK_PRODUCT, ...initialProduct } : { ...BLANK_PRODUCT }
  );
  const [saving, setSaving] = useState(false);

  const setField = (k: string, v: any) => setForm((prev: any) => ({ ...prev, [k]: v }));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const barcode = String(form.barcode || '').trim();
    const nameVn = String(form.name_vn || form.version_vn || '').trim();
    if (!barcode || !nameVn) {
      onToast(t('Vui lòng nhập Barcode và Tên sản phẩm (VI).', 'Please enter Barcode and Product Name (VI).'), 'err');
      setActiveTab('identity');
      return;
    }
    setSaving(true);
    try {
      const payload = { ...form, barcode, name_vn: nameVn };
      if (mode === 'create') {
        await apiSend('/api/master/products', 'POST', payload);
        onToast(t(`Đã thêm mới SKU ${barcode}`, `Created SKU ${barcode}`));
      } else {
        await apiSend(`/api/master/products/${encodeURIComponent(barcode)}`, 'PUT', payload);
        onToast(t(`Đã cập nhật SKU ${barcode}`, `Updated SKU ${barcode}`));
      }
      window.dispatchEvent(new Event('benom-product-names-dirty'));
      onSaved(barcode);
    } catch (err: any) {
      onToast(err.message, 'err');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[1px] flex items-center justify-center p-3 sm:p-5" onClick={onClose}>
      <form
        onSubmit={handleSubmit}
        onClick={e => e.stopPropagation()}
        className="bg-white rounded-2xl border border-[#D6BCA5] shadow-2xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-5 py-3.5 bg-[#3B281A] text-[#F8F4EC] flex items-center justify-between">
          <div>
            <h3 className="text-base font-bold">
              {mode === 'create'
                ? t('Thêm Sản phẩm Mới vào Master Data', 'Add New Product to Master Data')
                : t(`Chỉnh sửa Master Data SKU: ${form.barcode}`, `Edit Master Data SKU: ${form.barcode}`)}
            </h3>
            <p className="text-[11px] text-[#D6BCA5]">
              {t('Quản lý đầy đủ 60+ trường chuẩn từ Master CSV (P_Handling & P_Install chỉnh tại tab Phụ cấp KTV).', 'Manages all Master CSV fields (P_Handling & P_Install live in the Allowance module).')}
            </p>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg hover:bg-white/10 cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Inner Tabs */}
        <div className="px-5 pt-3 bg-[#FAF7F2] border-b border-[#E6DDD1] flex flex-wrap gap-1.5">
          {([
            ['identity', Package, t('1. Định danh & Phân loại', '1. Identity & Taxonomy')],
            ['commercial', Tag, t('2. Giá, NCC & POS 3001', '2. Commercial, Supplier & POS')],
            ['specs', Ruler, t('3. Kích thước & Đóng gói', '3. Dimensions & Packing')],
            ['compliance', FileCheck2, t('4. Tài liệu & Tuân thủ', '4. Docs & Compliance')],
          ] as [ModalTab, any, string][]).map(([id, Icon, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setActiveTab(id)}
              className={`px-3 py-2 rounded-t-lg text-xs font-semibold flex items-center gap-1.5 border-b-2 transition-colors cursor-pointer ${
                activeTab === id
                  ? 'bg-white border-[#3B281A] text-[#3B281A]'
                  : 'border-transparent text-[#6e5543] hover:text-[#3B281A]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" /> {label}
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4 text-xs flex-1">
          {activeTab === 'identity' && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="font-semibold text-[#6e5543]">Barcode *</label>
                <input
                  value={form.barcode}
                  disabled={mode === 'edit'}
                  onChange={e => setField('barcode', e.target.value)}
                  placeholder="89352734..."
                  className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg font-mono disabled:bg-[#FAF7F2]"
                />
              </div>
              <div>
                <label className="font-semibold text-[#6e5543]">SKU / Product ID</label>
                <div className="grid grid-cols-2 gap-1.5 mt-1">
                  <input value={form.sku || ''} onChange={e => setField('sku', e.target.value)} placeholder="SKU (BN...)" className="px-2 py-2 border border-[#D6BCA5] rounded-lg font-mono" />
                  <input value={form.product_id || ''} onChange={e => setField('product_id', e.target.value)} placeholder="Product ID" className="px-2 py-2 border border-[#D6BCA5] rounded-lg" />
                </div>
              </div>
              <div>
                <label className="font-semibold text-[#6e5543]">{t('Chủ sở hữu Barcode', 'Barcode Owner')}</label>
                <select value={form.barcode_owner || ''} onChange={e => setField('barcode_owner', e.target.value)} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg bg-white">
                  <option value="">—</option>
                  {dropdowns.barcode_owners.map(o => <option key={o} value={o}>{o}</option>)}
                </select>
              </div>

              <div className="sm:col-span-2">
                <label className="font-semibold text-[#6e5543]">{t('Tên sản phẩm (VI) *', 'Product Name (VI) *')}</label>
                <input value={form.name_vn || ''} onChange={e => setField('name_vn', e.target.value)} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg font-semibold" />
              </div>
              <div>
                <label className="font-semibold text-[#6e5543]">{t('Phiên bản (Version VN)', 'Version VN')}</label>
                <input value={form.version_vn || ''} onChange={e => setField('version_vn', e.target.value)} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg" />
              </div>

              <div className="sm:col-span-2">
                <label className="font-semibold text-[#6e5543]">{t('Tên tiếng Anh (EN)', 'Product Name (EN)')}</label>
                <input value={form.name_en || ''} onChange={e => setField('name_en', e.target.value)} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg" />
              </div>
              <div>
                <label className="font-semibold text-[#6e5543]">Version EN</label>
                <input value={form.version_en || ''} onChange={e => setField('version_en', e.target.value)} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg" />
              </div>

              <div>
                <label className="font-semibold text-[#6e5543]">Category</label>
                <select value={form.category || ''} onChange={e => setField('category', e.target.value)} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg bg-white">
                  <option value="">—</option>
                  {dropdowns.categories.map(c => <option key={c} value={c}>{c}</option>)}
                </select>
              </div>
              <div>
                <label className="font-semibold text-[#6e5543]">Product Family</label>
                <select value={form.product_family || ''} onChange={e => setField('product_family', e.target.value)} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg bg-white">
                  <option value="">—</option>
                  {dropdowns.product_families.map(f => <option key={f} value={f}>{f}</option>)}
                </select>
              </div>
              <div>
                <label className="font-semibold text-[#6e5543]">Sub Family</label>
                <select value={form.sub_family || ''} onChange={e => setField('sub_family', e.target.value)} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg bg-white">
                  <option value="">—</option>
                  {dropdowns.sub_families.map(sf => <option key={sf} value={sf}>{sf}</option>)}
                </select>
              </div>

              <div>
                <label className="font-semibold text-[#6e5543]">{t('Business Model (Loại SP)', 'Business Model')}</label>
                <select value={form.product_type || ''} onChange={e => setField('product_type', e.target.value)} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg bg-white font-semibold">
                  <option value="">—</option>
                  {dropdowns.product_types.map(pt => (
                    <option key={pt} value={pt}>
                      {pt === 'Hàng sản xuất' ? t('Hàng sản xuất', 'Manufacture (benom)') : pt}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="font-semibold text-[#6e5543]">Item Type (Cloud)</label>
                <select value={form.item_type || 'PRODUCT'} onChange={e => setField('item_type', e.target.value)} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg bg-white">
                  <option value="PRODUCT">PRODUCT</option>
                  <option value="SERVICE_FEE">SERVICE_FEE</option>
                  <option value="PACKAGING">PACKAGING</option>
                </select>
              </div>
              <div>
                <label className="font-semibold text-[#6e5543]">Status</label>
                <select value={form.status || 'Active'} onChange={e => setField('status', e.target.value)} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg bg-white">
                  {dropdowns.statuses.map(st => <option key={st} value={st}>{st}</option>)}
                </select>
              </div>
            </div>
          )}

          {activeTab === 'commercial' && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="font-semibold text-[#6e5543]">{t('Giá bán lẻ (VND)', 'Retail Price (VND)')}</label>
                <NumberInput min={0} value={form.retail_price || 0} onChange={v => setField('retail_price', v)} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg text-right font-bold" />
              </div>
              <div>
                <label className="font-semibold text-[#6e5543]">{t('Giá nhập trước VAT (Purchase Price Before VAT)', 'Purchase Price (Before VAT)')}</label>
                <NumberInput min={0} value={form.cost_price || 0} onChange={v => setField('cost_price', v)} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg text-right font-semibold" />
              </div>
              <div>
                <label className="font-semibold text-[#6e5543]">{t('Trạng thái KD POS 3001', 'POS 3001 Status')}</label>
                <select value={form.pos_status || ''} onChange={e => setField('pos_status', e.target.value)} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg bg-white font-semibold">
                  <option value="">—</option>
                  {dropdowns.pos_statuses.map(ps => <option key={ps} value={ps}>{ps}</option>)}
                </select>
              </div>

              <div>
                <label className="font-semibold text-sky-900">{t('Chiết khấu cơ bản — Discount Included (%)', 'Discount Included (%)')}</label>
                <NumberInput allowDecimal min={0} max={99} format={false} value={form.discount_included_pct || 0} onChange={v => setField('discount_included_pct', Math.max(0, Math.min(99, v)))} className="w-full mt-1 px-2.5 py-2 border border-sky-300 bg-sky-50/40 rounded-lg text-right font-mono font-bold text-sky-900" />
              </div>
              <div>
                <label className="font-semibold text-fuchsia-900">{t('Chiết khấu bổ sung — Additional Rebate (%)', 'Additional Rebate (%)')}</label>
                <NumberInput allowDecimal min={0} max={99} format={false} value={form.additional_rebate_pct || 0} onChange={v => setField('additional_rebate_pct', Math.max(0, Math.min(99, v)))} className="w-full mt-1 px-2.5 py-2 border border-fuchsia-300 bg-fuchsia-50/40 rounded-lg text-right font-mono font-bold text-fuchsia-900" />
              </div>
              <div className="rounded-lg border border-[#E6DDD1] bg-[#FAF7F2] px-3 py-2 flex flex-col justify-center">
                {(() => {
                  const c = Number(form.cost_price) || 0;
                  const d = Math.max(0, Math.min(99, Number(form.discount_included_pct) || 0));
                  const r = Math.max(0, Math.min(99, Number(form.additional_rebate_pct) || 0));
                  const f = (1 - d / 100) * (1 - r / 100);
                  const gross = c > 0 && f > 0 ? Math.round(c / f) : c;
                  const effPct = Math.round((1 - f) * 10000) / 100;
                  return (
                    <>
                      <div className="text-[10px] text-[#6e5543]">
                        {t('Đơn giá gốc NCC quy đổi (Unit Price):', 'Implied Gross Unit Price:')}
                      </div>
                      <div className="font-mono font-bold text-[#3B281A] text-xs mt-0.5">
                        {gross.toLocaleString('vi-VN')} đ
                        {effPct > 0 && <span className="ml-1.5 text-[10px] text-emerald-700">(-{effPct}%)</span>}
                      </div>
                    </>
                  );
                })()}
              </div>

              <div>
                <label className="font-semibold text-[#6e5543]">{t('Mã NCC (Partner Code)', 'Supplier Code')}</label>
                <input value={form.supplier_code || ''} onChange={e => setField('supplier_code', e.target.value)} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg font-mono" />
              </div>
              <div className="sm:col-span-2">
                <label className="font-semibold text-[#6e5543]">{t('Tên Nhà cung cấp / NSX (Partner Name)', 'Supplier / Manufacturer')}</label>
                <input value={form.supplier_name || ''} onChange={e => setField('supplier_name', e.target.value)} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg" />
              </div>

              <div>
                <label className="font-semibold text-[#6e5543]">{t('Đơn vị tính (Unit)', 'Unit')}</label>
                <select value={form.unit || 'Cai'} onChange={e => setField('unit', e.target.value)} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg bg-white">
                  {dropdowns.units.map(u => <option key={u} value={u}>{u}</option>)}
                </select>
              </div>
              <div>
                <label className="font-semibold text-[#6e5543]">{t('Xuất xứ (Country)', 'Origin Country')}</label>
                <select value={form.country || ''} onChange={e => setField('country', e.target.value)} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg bg-white">
                  <option value="">—</option>
                  {dropdowns.countries.map(c => <option key={c} value={c}>{c}</option>)}
                </select>
              </div>
              <div>
                <label className="font-semibold text-[#6e5543]">{t('Hạn sử dụng', 'Shelf Life')}</label>
                <input value={form.shelf_life || ''} onChange={e => setField('shelf_life', e.target.value)} placeholder="36 tháng / Không có" className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg" />
              </div>

              <div>
                <label className="font-semibold text-[#6e5543]">{t('Chính sách bảo hành', 'Warranty Policy')}</label>
                <input value={form.warranty_policy || ''} onChange={e => setField('warranty_policy', e.target.value)} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg" />
              </div>
              <div>
                <label className="font-semibold text-[#6e5543]">{t('Số tháng BH', 'Warranty (Months)')}</label>
                <NumberInput min={0} value={form.warranty_months || 0} onChange={v => setField('warranty_months', v)} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg text-right" />
              </div>
              <div>
                <label className="font-semibold text-[#6e5543]">Min Stock 3001 & Launching</label>
                <div className="grid grid-cols-2 gap-1.5 mt-1">
                  <NumberInput min={0} value={form.min_stock_3001 || 0} onChange={v => setField('min_stock_3001', v)} className="px-2 py-2 border border-[#D6BCA5] rounded-lg text-right" />
                  <input value={form.launching_time || ''} onChange={e => setField('launching_time', e.target.value)} placeholder="Launch date" className="px-2 py-2 border border-[#D6BCA5] rounded-lg" />
                </div>
              </div>

              <label className="sm:col-span-3 flex items-center gap-2 pt-1 cursor-pointer">
                <input type="checkbox" checked={Boolean(form.is_top_50)} onChange={e => setField('is_top_50', e.target.checked ? 1 : 0)} className="accent-[#3B281A]" />
                <span className="font-semibold text-[#3B281A]">{t('Đánh dấu SKU Top 50 ưu tiên châm hàng', 'Mark as Top 50 replenishment priority SKU')}</span>
              </label>
            </div>
          )}

          {activeTab === 'specs' && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="font-semibold text-[#6e5543]">{t('Chất liệu (Material)', 'Material')}</label>
                <input value={form.material || ''} onChange={e => setField('material', e.target.value)} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg" />
              </div>
              <div>
                <label className="font-semibold text-[#6e5543]">{t('Màu sắc (Color)', 'Color')}</label>
                <input value={form.color || ''} onChange={e => setField('color', e.target.value)} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg" />
              </div>

              <div>
                <label className="font-semibold text-[#6e5543]">Length SP (mm)</label>
                <NumberInput min={0} value={form.length_mm || 0} onChange={v => setField('length_mm', v)} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg text-right" />
              </div>
              <div>
                <label className="font-semibold text-[#6e5543]">Width SP (mm)</label>
                <NumberInput min={0} value={form.width_mm || 0} onChange={v => setField('width_mm', v)} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg text-right" />
              </div>
              <div>
                <label className="font-semibold text-[#6e5543]">Height SP (mm)</label>
                <NumberInput min={0} value={form.height_mm || 0} onChange={v => setField('height_mm', v)} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg text-right" />
              </div>

              <div>
                <label className="font-semibold text-[#6e5543]">Net Weight (g)</label>
                <NumberInput min={0} value={form.net_weight_g || 0} onChange={v => setField('net_weight_g', v)} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg text-right font-semibold" />
              </div>
              <div>
                <label className="font-semibold text-[#6e5543]">Gross Weight (g)</label>
                <NumberInput min={0} value={form.gross_weight_g || 0} onChange={v => setField('gross_weight_g', v)} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg text-right" />
              </div>
              <div>
                <label className="font-semibold text-[#6e5543]">Volume (ml)</label>
                <NumberInput min={0} value={form.volume_ml || 0} onChange={v => setField('volume_ml', v)} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg text-right" />
              </div>

              <div>
                <label className="font-semibold text-[#6e5543]">{t('Hộp Rộng W (cm)', 'Box W (cm)')}</label>
                <NumberInput allowDecimal min={0} value={form.box_w_cm || 0} onChange={v => setField('box_w_cm', v)} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg text-right" />
              </div>
              <div>
                <label className="font-semibold text-[#6e5543]">{t('Hộp Sâu D (cm)', 'Box D (cm)')}</label>
                <NumberInput allowDecimal min={0} value={form.box_d_cm || 0} onChange={v => setField('box_d_cm', v)} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg text-right" />
              </div>
              <div>
                <label className="font-semibold text-[#6e5543]">{t('Hộp Cao H (cm)', 'Box H (cm)')}</label>
                <NumberInput allowDecimal min={0} value={form.box_h_cm || 0} onChange={v => setField('box_h_cm', v)} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg text-right" />
              </div>

              <div>
                <label className="font-semibold text-[#6e5543]">MOQ / Packing Qty / Số kiện</label>
                <div className="grid grid-cols-3 gap-1.5 mt-1">
                  <NumberInput min={0} value={form.moq || 0} onChange={v => setField('moq', v)} className="px-2 py-2 border border-[#D6BCA5] rounded-lg text-right" title="MOQ" />
                  <NumberInput min={0} value={form.packing_qty || 0} onChange={v => setField('packing_qty', v)} className="px-2 py-2 border border-[#D6BCA5] rounded-lg text-right" title="pcs/ctn" />
                  <NumberInput min={0} value={form.number_of_ctn || 0} onChange={v => setField('number_of_ctn', v)} className="px-2 py-2 border border-[#D6BCA5] rounded-lg text-right" title="Số kiện" />
                </div>
              </div>
              <div>
                <label className="font-semibold text-[#6e5543]">Box Type & CBM (m³)</label>
                <div className="grid grid-cols-2 gap-1.5 mt-1">
                  <input value={form.box_type || ''} onChange={e => setField('box_type', e.target.value)} placeholder="DC / Âm dương" className="px-2 py-2 border border-[#D6BCA5] rounded-lg" />
                  <NumberInput allowDecimal min={0} value={form.cbm_m3 || 0} onChange={v => setField('cbm_m3', v)} className="px-2 py-2 border border-[#D6BCA5] rounded-lg text-right" />
                </div>
              </div>
              <div>
                <label className="font-semibold text-[#6e5543]">Max Stack (Kho 9005)</label>
                <NumberInput min={1} value={form.max_stack || 1} onChange={v => setField('max_stack', Math.max(1, v))} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg text-right font-bold" />
              </div>
            </div>
          )}

          {activeTab === 'compliance' && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 p-3 rounded-xl bg-[#FAF7F2] border border-[#E6DDD1]">
                {([
                  ['has_label', 'Label'],
                  ['has_hdlr', 'HDLR (Lắp ráp)'],
                  ['has_hdbq', 'HDBQ (Bảo quản)'],
                  ['has_hangtag', 'Hangtag'],
                ] as const).map(([k, lbl]) => (
                  <label key={k} className="flex items-center gap-2 font-semibold text-[#3B281A] cursor-pointer">
                    <input type="checkbox" checked={Boolean(form[k])} onChange={e => setField(k, e.target.checked ? 1 : 0)} className="accent-[#3B281A]" />
                    <span>{lbl}</span>
                  </label>
                ))}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold text-[#6e5543]">Image Link / Product Photo</label>
                  <input value={form.image_url || ''} onChange={e => setField('image_url', e.target.value)} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg" />
                </div>
                <div>
                  <label className="font-semibold text-[#6e5543]">Carton Artwork Link</label>
                  <input value={form.carton_artwork || ''} onChange={e => setField('carton_artwork', e.target.value)} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg" />
                </div>
                <div>
                  <label className="font-semibold text-[#6e5543]">Test QC Report Link</label>
                  <input value={form.test_qc_report || ''} onChange={e => setField('test_qc_report', e.target.value)} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg" />
                </div>
                <div>
                  <label className="font-semibold text-[#6e5543]">Compliance Notes</label>
                  <input value={form.compliance_notes || ''} onChange={e => setField('compliance_notes', e.target.value)} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg" />
                </div>
                <div className="sm:col-span-2">
                  <label className="font-semibold text-[#6e5543]">{t('Mô tả sản phẩm (Description)', 'Description')}</label>
                  <textarea rows={3} value={form.description || ''} onChange={e => setField('description', e.target.value)} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg" />
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 bg-[#FAF7F2] border-t border-[#E6DDD1] flex justify-end gap-2">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-lg border border-[#D6BCA5] bg-white text-xs cursor-pointer">
            {t('Hủy', 'Cancel')}
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-5 py-2 rounded-lg bg-[#3B281A] hover:bg-[#563C28] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            <Save className="w-3.5 h-3.5" /> {saving ? t('Đang lưu...', 'Saving...') : mode === 'create' ? t('Tạo sản phẩm', 'Create Product') : t('Lưu thay đổi', 'Save Changes')}
          </button>
        </div>
      </form>
    </div>
  );
}
