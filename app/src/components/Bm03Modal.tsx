import React, { useEffect, useRef, useState } from 'react';
import { Camera, CheckCircle2, Eraser, Printer, Trash2, X } from 'lucide-react';
import { apiGet, apiSend } from '../api';
import { compressImageFile } from '../utils/imageCompress';
import { useI18n } from '../i18n';
import NumberInput from './NumberInput';

const DAMAGE_OPTIONS = [
  { value: 'Gãy/nứt khung chịu lực', en: 'Broken/cracked load-bearing frame' },
  { value: 'Biến dạng khung/mối hàn', en: 'Deformed frame / weld joint' },
  { value: 'Mút lún >20%, đứt lò xo', en: 'Foam sag >20% / broken spring' },
  { value: 'Nứt vỡ mặt gỗ/đá/gương', en: 'Cracked wood / stone / mirror surface' },
  { value: 'Cong vênh/bong keo gỗ', en: 'Warped wood / adhesive peeling' },
];

interface Props {
  initial?: any; // existing record (with id) or prefill object (without id)
  readOnly?: boolean;
  onClose: () => void;
  onSaved: () => void;
  onPrint: (doc: any) => void;
}

export default function Bm03Modal({ initial, readOnly = false, onClose, onSaved, onPrint }: Props) {
  const { t } = useI18n();
  const isEdit = Boolean(initial?.id);
  const [form, setForm] = useState({
    doc_date: initial?.doc_date || new Date().toISOString().slice(0, 10),
    ticket_id: initial?.ticket_id || null,
    ticket_no: initial?.ticket_no || '',
    invoice_no: initial?.invoice_no || '',
    handover_no: initial?.handover_no || '',
    location: initial?.location || 'Nhà khách hàng',
    tech_name: initial?.tech_name || 'Trần Anh Tuyến',
    wh_rep: initial?.wh_rep || '',
    customer_name: initial?.customer_name || '',
    customer_phone: initial?.customer_phone || '',
    barcode: initial?.barcode || '',
    product_name: initial?.product_name || '',
    qty: initial?.qty || 1,
    receive_date: initial?.receive_date || '',
    packaging_state: initial?.packaging_state || 'Bao bì gốc',
    damage_types: (() => {
      try {
        const arr = JSON.parse(initial?.damage_types_json || '[]');
        return Array.isArray(arr) ? arr : [];
      } catch { return []; }
    })() as string[],
    damage_other: initial?.damage_other || '',
    root_cause: initial?.root_cause || 'Lỗi NSX/NCC',
    customer_resolution: initial?.customer_resolution || 'Đổi mới 1-1',
    replacement_code: initial?.replacement_code || '',
    appointment_date: initial?.appointment_date || '',
    refund_amount: initial?.refund_amount || 0,
    warehouse_disposition: initial?.warehouse_disposition || 'Nhập DC 9005 claim NCC',
    inv_adj_code: initial?.inv_adj_code || '',
    status: initial?.status || 'Open',
  });

  const [photos, setPhotos] = useState<string[]>([]);
  const [sigUrl, setSigUrl] = useState<string>(initial?.signature_data || '');
  const [hasSig, setHasSig] = useState(Boolean(initial?.signature_data || initial?.has_signature));
  const [loading, setLoading] = useState(false);
  const [compressing, setCompressing] = useState(false);
  const [saving, setSaving] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawing = useRef(false);

  useEffect(() => {
    if (isEdit && initial.signature_data === undefined) {
      setLoading(true);
      apiGet(`/api/bm03/${initial.id}`)
        .then(full => {
          setSigUrl(full.signature_data || '');
          setHasSig(Boolean(full.signature_data));
          try {
            const parsed = JSON.parse(full.photos_json || '[]');
            if (Array.isArray(parsed)) setPhotos(parsed);
          } catch { /* ignore */ }
        })
        .catch(() => {})
        .finally(() => setLoading(false));
    }
  }, [isEdit, initial?.id]);

  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, c.width, c.height);
    if (sigUrl) {
      const img = new Image();
      img.onload = () => ctx.drawImage(img, 0, 0, c.width, c.height);
      img.src = sigUrl;
    }
  }, [sigUrl]);

  const toggleDamage = (opt: string) => {
    if (readOnly) return;
    setForm(prev => ({
      ...prev,
      damage_types: prev.damage_types.includes(opt)
        ? prev.damage_types.filter(x => x !== opt)
        : [...prev.damage_types, opt],
    }));
  };

  const getPos = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * e.currentTarget.width, y: ((e.clientY - r.top) / r.height) * e.currentTarget.height };
  };

  const onDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (readOnly || !canvasRef.current) return;
    canvasRef.current.setPointerCapture(e.pointerId);
    drawing.current = true;
    setHasSig(true);
    const ctx = canvasRef.current.getContext('2d')!;
    const p = getPos(e);
    ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineWidth = 2.5; ctx.lineCap = 'round'; ctx.strokeStyle = '#1f1610';
  };
  const onMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (readOnly || !drawing.current || !canvasRef.current) return;
    const ctx = canvasRef.current.getContext('2d')!;
    const p = getPos(e);
    ctx.lineTo(p.x, p.y); ctx.stroke();
  };
  const onUp = () => { drawing.current = false; };
  const clearSig = () => {
    if (readOnly || !canvasRef.current) return;
    const ctx = canvasRef.current.getContext('2d')!;
    ctx.fillStyle = '#FFFFFF'; ctx.fillRect(0, 0, canvasRef.current.width, canvasRef.current.height);
    setHasSig(false); setSigUrl('');
  };

  const onPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []).slice(0, 4);
    e.target.value = '';
    if (!files.length) return;
    setCompressing(true);
    try {
      const comp = await Promise.all(files.map(f => compressImageFile(f, 1280, 0.72)));
      setPhotos(prev => [...prev, ...comp].slice(-4));
    } finally {
      setCompressing(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const sigData = hasSig && canvasRef.current ? canvasRef.current.toDataURL('image/png') : '';
      const payload = {
        ...form,
        photos_json: JSON.stringify(photos),
        signature_data: sigData,
      };
      if (isEdit) {
        await apiSend(`/api/bm03/${initial.id}`, 'PUT', payload);
      } else {
        await apiSend('/api/bm03', 'POST', payload);
      }
      onSaved();
      onClose();
    } catch (err: any) {
      alert(err.message || t('Lỗi lưu BM-03', 'Failed to save BM-03'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-40 bg-black/50 flex items-center justify-center p-2 sm:p-4 overflow-y-auto">
      <form onSubmit={handleSave} className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[93vh] flex flex-col overflow-hidden border border-[#E6DDD1]">
        <div className="px-5 py-3.5 bg-[#3B281A] text-[#F8F4EC] flex items-center justify-between">
          <div>
            <div className="text-[11px] uppercase tracking-wider text-[#D6BCA5]">{t('BM-03/SOP-CS-04 • Cấp độ 3', 'BM-03/SOP-CS-04 • Tier 3')}</div>
            <div className="font-bold text-base">
              {t('Biên Bản Kiểm Định Kỹ Thuật & Thu Hồi', 'Technical Inspection & Return Form')} {initial?.doc_no ? `• ${initial.doc_no}` : t('(Mới)', '(New)')}
            </div>
          </div>
          <div className="flex items-center gap-2">
            {isEdit && (
              <button
                type="button"
                onClick={() => onPrint({
                  ...initial,
                  ...form,
                  damage_types_json: JSON.stringify(form.damage_types),
                  signature_data: hasSig && canvasRef.current ? canvasRef.current.toDataURL('image/png') : sigUrl,
                })}
                className="px-3 py-1.5 rounded-lg bg-[#563C28] text-xs font-semibold flex items-center gap-1 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" /> {t('In A4', 'Print A4')}
              </button>
            )}
            <button type="button" onClick={onClose} className="p-1 rounded hover:bg-white/15 cursor-pointer"><X className="w-5 h-5" /></button>
          </div>
        </div>

        <div className="p-5 overflow-y-auto space-y-4 text-xs">
          {loading && <div className="p-2 rounded bg-[#F8F4EC] text-[#6e5543]">{t('Đang tải ảnh & chữ ký...', 'Loading photos & signature...')}</div>}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="font-semibold text-[#6e5543]">{t('Ngày lập', 'Date')}</label>
              <input disabled={readOnly} type="date" value={form.doc_date} onChange={e => setForm({ ...form, doc_date: e.target.value })} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg" />
            </div>
            <div>
              <label className="font-semibold text-[#6e5543]">{t('Mã Ticket BM-02', 'BM-02 Ticket No.')}</label>
              <input disabled={readOnly} value={form.ticket_no} onChange={e => setForm({ ...form, ticket_no: e.target.value })} placeholder="TK-..." className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg font-mono" />
            </div>
            <div>
              <label className="font-semibold text-[#6e5543]">{t('Mã đơn hàng gốc', 'Original Order ID')}</label>
              <input disabled={readOnly} value={form.invoice_no} onChange={e => setForm({ ...form, invoice_no: e.target.value })} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg font-mono" />
            </div>
            <div>
              <label className="font-semibold text-[#6e5543]">{t('Địa điểm kiểm định', 'Inspection Location')}</label>
              <select disabled={readOnly} value={form.location} onChange={e => setForm({ ...form, location: e.target.value })} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg bg-white">
                <option value="Nhà khách hàng">{t('Nhà khách hàng', 'Customer Home')}</option>
                <option value="Store 3001">Store 3001</option>
                <option value="Kho DC 9005">{t('Kho DC 9005', 'DC 9005 Warehouse')}</option>
              </select>
            </div>
            <div>
              <label className="font-semibold text-[#6e5543]">{t('Kỹ thuật kiểm định', 'Inspector / Technician')}</label>
              <input disabled={readOnly} value={form.tech_name} onChange={e => setForm({ ...form, tech_name: e.target.value })} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg" />
            </div>
            <div>
              <label className="font-semibold text-[#6e5543]">{t('Trạng thái', 'Status')}</label>
              <select disabled={readOnly} value={form.status} onChange={e => setForm({ ...form, status: e.target.value })} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg bg-white font-semibold">
                <option value="Open">{t('Open (Chờ duyệt SCM)', 'Open (Pending SCM)')}</option>
                <option value="Approved">{t('Approved (Đã duyệt thu hồi)', 'Approved (Return Approved)')}</option>
                <option value="Closed">{t('Closed (Đã điều chỉnh Cloud)', 'Closed (Cloud Adjusted)')}</option>
              </select>
            </div>
            <div>
              <label className="font-semibold text-[#6e5543]">{t('Khách hàng *', 'Customer *')}</label>
              <input disabled={readOnly} required value={form.customer_name} onChange={e => setForm({ ...form, customer_name: e.target.value })} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg" />
            </div>
            <div>
              <label className="font-semibold text-[#6e5543]">{t('SĐT khách hàng', 'Customer Phone')}</label>
              <input disabled={readOnly} value={form.customer_phone} onChange={e => setForm({ ...form, customer_phone: e.target.value })} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg" />
            </div>
            <div>
              <label className="font-semibold text-[#6e5543]">{t('Đóng gói thu hồi', 'Return Packaging')}</label>
              <select disabled={readOnly} value={form.packaging_state} onChange={e => setForm({ ...form, packaging_state: e.target.value })} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg bg-white">
                <option value="Bao bì gốc">{t('Bao bì gốc', 'Original packaging')}</option>
                <option value="Bọc màng PE">{t('Bọc màng PE / Chống sốc', 'PE wrap / Cushioning')}</option>
              </select>
            </div>
          </div>

          <div className="bg-[#FAF7F2] p-3.5 rounded-xl border border-[#E6DDD1] grid grid-cols-1 sm:grid-cols-12 gap-2.5">
            <div className="sm:col-span-4">
              <label className="font-semibold text-[#6e5543]">Barcode</label>
              <input disabled={readOnly} value={form.barcode} onChange={e => setForm({ ...form, barcode: e.target.value })} className="w-full mt-1 px-2.5 py-1.5 border border-[#D6BCA5] rounded-lg bg-white font-mono" />
            </div>
            <div className="sm:col-span-6">
              <label className="font-semibold text-[#6e5543]">{t('Tên sản phẩm thu hồi *', 'Returned Product Name *')}</label>
              <input disabled={readOnly} required value={form.product_name} onChange={e => setForm({ ...form, product_name: e.target.value })} className="w-full mt-1 px-2.5 py-1.5 border border-[#D6BCA5] rounded-lg bg-white" />
            </div>
            <div className="sm:col-span-2">
              <label className="font-semibold text-[#6e5543]">{t('SL', 'Qty')}</label>
              <NumberInput disabled={readOnly} min={1} format={false} value={form.qty} onChange={v => setForm({ ...form, qty: Math.max(1, v || 1) })} className="w-full mt-1 px-2 py-1.5 border border-[#D6BCA5] rounded-lg bg-white text-center font-bold" />
            </div>
          </div>

          {/* III. Kết quả kiểm định */}
          <div className="space-y-2">
            <div className="font-bold text-[#3B281A]">{t('III. Hiện trạng hư hỏng & Nguyên nhân', 'III. Defect Condition & Root Cause')}</div>
            <div className="flex flex-wrap gap-2">
              {DAMAGE_OPTIONS.map(opt => (
                <label key={opt.value} className={`px-2.5 py-1.5 rounded-lg border cursor-pointer flex items-center gap-1.5 ${form.damage_types.includes(opt.value) ? 'bg-red-50 border-[#9A2B26] text-[#9A2B26] font-semibold' : 'bg-white border-[#D6BCA5]'}`}>
                  <input disabled={readOnly} type="checkbox" checked={form.damage_types.includes(opt.value)} onChange={() => toggleDamage(opt.value)} className="accent-[#9A2B26]" />
                  <span>{t(opt.value, opt.en)}</span>
                </label>
              ))}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="font-semibold text-[#6e5543]">{t('Mô tả chi tiết / Khác', 'Detailed Notes / Other')}</label>
                <input disabled={readOnly} value={form.damage_other} onChange={e => setForm({ ...form, damage_other: e.target.value })} placeholder={t('Ghi rõ vị trí nứt/gãy...', 'Describe crack/defect location...')} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg" />
              </div>
              <div>
                <label className="font-semibold text-[#6e5543]">{t('Xác định nguyên nhân', 'Root Cause Assessment')}</label>
                <select disabled={readOnly} value={form.root_cause} onChange={e => setForm({ ...form, root_cause: e.target.value })} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg bg-white font-semibold">
                  <option value="Lỗi NSX/NCC">{t('Lỗi NSX/NCC (vật liệu, keo dán, cơ khí)', 'Supplier/Mfg Defect (material, glue, hardware)')}</option>
                  <option value="Lỗi vận chuyển">{t('Lỗi vận chuyển', 'Transit / Shipping Damage')}</option>
                  <option value="Lỗi lắp ráp">{t('Lỗi lắp ráp', 'Assembly Issue')}</option>
                  <option value="Lỗi sử dụng/ngoại cảnh">{t('Lỗi sử dụng / ngoại cảnh', 'Usage / External Impact')}</option>
                </select>
              </div>
            </div>
          </div>

          {/* IV. Quyết định xử lý */}
          <div className="bg-[#F8F4EC] p-3.5 rounded-xl border border-[#D6BCA5] space-y-3">
            <div className="font-bold text-[#3B281A]">{t('IV. Phương án xử lý Khách hàng & Kho DC 9005', 'IV. Customer & DC 9005 Disposition')}</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="font-semibold text-[#6e5543]">{t('Hướng xử lý với Khách hàng', 'Customer Resolution')}</label>
                <select disabled={readOnly} value={form.customer_resolution} onChange={e => setForm({ ...form, customer_resolution: e.target.value })} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg bg-white">
                  <option value="Đổi mới 1-1">{t('Đổi mới 1-1', '1-for-1 Replacement')}</option>
                  <option value="Đổi model tương đương">{t('Đổi model tương đương', 'Equivalent Model Exchange')}</option>
                  <option value="Hoàn tiền">{t('Hoàn tiền', 'Refund')}</option>
                </select>
              </div>
              <div>
                <label className="font-semibold text-[#6e5543]">{t('Quản trị kho DC 9005', 'DC 9005 Warehouse Disposition')}</label>
                <select disabled={readOnly} value={form.warehouse_disposition} onChange={e => setForm({ ...form, warehouse_disposition: e.target.value })} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg bg-white">
                  <option value="Nhập DC 9005 claim NCC">{t('Nhập DC 9005 claim NCC', 'Receive to DC 9005 for Vendor Claim')}</option>
                  <option value="Nhập 9005 gia công B-grade">{t('Nhập 9005 gia công B-grade', 'Receive to DC 9005 for B-grade Rework')}</option>
                  <option value="Hủy bỏ">{t('Hủy bỏ', 'Write-off / Scrap')}</option>
                </select>
              </div>
              <div>
                <label className="font-semibold text-[#6e5543]">{t('Mã đổi mới / Ngày hẹn', 'Replacement SKU / Scheduled Date')}</label>
                <input disabled={readOnly} value={form.replacement_code} onChange={e => setForm({ ...form, replacement_code: e.target.value })} placeholder={t('Mã SKU mới / ngày giao...', 'New SKU / delivery date...')} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg bg-white" />
              </div>
              <div>
                <label className="font-semibold text-[#6e5543]">{t('Mã Inventory Adjustment (Cloud)', 'Inventory Adjustment Code (Cloud)')}</label>
                <input disabled={readOnly} value={form.inv_adj_code} onChange={e => setForm({ ...form, inv_adj_code: e.target.value })} placeholder={t('Mã điều chỉnh tồn kho...', 'Adjustment document ID...')} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg bg-white font-mono" />
              </div>
            </div>
          </div>

          {/* Photos & Signature */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <span className="font-bold text-[#3B281A]">{t('Ảnh kiểm định', 'Inspection Photos')} ({photos.length}/4)</span>
              {!readOnly && (
                <label className="px-2.5 py-1 rounded-lg bg-[#F8F4EC] border border-[#D6BCA5] font-semibold cursor-pointer flex items-center gap-1">
                  <Camera className="w-3.5 h-3.5" /> {compressing ? t('Đang nén...', 'Compressing...') : t('Chụp / Tải ảnh', 'Capture / Upload')}
                  <input type="file" accept="image/*" capture="environment" multiple className="hidden" onChange={onPhoto} />
                </label>
              )}
            </div>
            {photos.length > 0 && (
              <div className="grid grid-cols-4 gap-2">
                {photos.map((src, i) => (
                  <div key={i} className="relative">
                    <img src={src} alt={`BM03-${i}`} className="w-full h-20 object-cover rounded-lg border border-[#D6BCA5]" />
                    {!readOnly && (
                      <button type="button" onClick={() => setPhotos(p => p.filter((_, idx) => idx !== i))} className="absolute top-1 right-1 p-1 rounded-full bg-black/65 text-white cursor-pointer">
                        <Trash2 className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <span className="font-bold text-[#3B281A]">{t('Chữ ký Khách hàng / Người bàn giao', 'Customer / Handover Signature')}</span>
              {!readOnly && (
                <button type="button" onClick={clearSig} className="text-[#9A2B26] flex items-center gap-1 hover:underline cursor-pointer">
                  <Eraser className="w-3.5 h-3.5" /> {t('Ký lại', 'Clear')}
                </button>
              )}
            </div>
            <canvas
              ref={canvasRef}
              width={560}
              height={130}
              onPointerDown={onDown}
              onPointerMove={onMove}
              onPointerUp={onUp}
              onPointerLeave={onUp}
              className="w-full h-28 border-2 border-dashed border-[#D6BCA5] rounded-xl bg-white touch-none cursor-crosshair"
            />
          </div>
        </div>

        <div className="px-5 py-3 bg-[#F8F4EC] border-t border-[#E6DDD1] flex justify-end gap-2">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-lg border border-[#D6BCA5] text-xs cursor-pointer">{t('Đóng', 'Close')}</button>
          {!readOnly && (
            <button disabled={saving || compressing} type="submit" className="px-5 py-2 rounded-lg bg-[#234E36] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-60">
              <CheckCircle2 className="w-4 h-4" /> {saving ? t('Đang lưu...', 'Saving...') : t('Lưu Biên bản BM-03', 'Save BM-03 Form')}
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
