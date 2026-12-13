import React, { useEffect, useRef, useState } from 'react';
import { BookOpen, Camera, CheckCircle2, ChevronDown, ChevronUp, Edit3, Eraser, MapPin, Phone, Printer, Sparkles, Star, Trash2, X } from 'lucide-react';
import { apiGet, apiSend } from '../api';
import { compressImageFile } from '../utils/imageCompress';
import { useI18n } from '../i18n';
import KtvListPicker, { KtvEntry, StaffItem } from './KtvListPicker';
import { FRICTION_TAGS, HOUSING_OPTIONS } from '../constants/customerInsight';

interface Props {
  handover: any;
  staffList?: StaffItem[];
  readOnly?: boolean;
  onStaffAdded?: (s: StaffItem) => void;
  onClose: () => void;
  onSaved: () => void;
  onPrint: (h: any) => void;
  onDelete?: (h: any) => void;
}

const NO_KTV_MODES = ['Khách hàng tự lắp đặt', 'Sản phẩm không cần lắp đặt'];
function isNoKtvMode(mode: string) {
  return NO_KTV_MODES.includes(String(mode || '').trim());
}

function initKtvsFromHandover(h: any): KtvEntry[] {
  if (Array.isArray(h.ktvs) && h.ktvs.length > 0) {
    return h.ktvs.map((k: any) => ({ code: k.code || '', name: k.name || '' })).filter((k: KtvEntry) => k.name || k.code);
  }
  const out: KtvEntry[] = [];
  if (h.ktv1_name || h.ktv1_code) out.push({ code: h.ktv1_code || '', name: h.ktv1_name || '' });
  if (h.ktv2_name || h.ktv2_code) out.push({ code: h.ktv2_code || '', name: h.ktv2_name || '' });
  return out;
}

export default function HandoverModal({ handover, staffList, readOnly = false, onStaffAdded, onClose, onSaved, onPrint, onDelete }: Props) {
  const { lang, t, pName } = useI18n();
  const initialInstallMode = handover.install_mode || (handover.doc_type === 'BM-05' ? 'Sản phẩm không cần lắp đặt' : 'Kỹ thuật Benom lắp đặt');
  const [staff, setStaff] = useState<StaffItem[]>(staffList || []);
  const [items, setItems] = useState<any[]>(Array.isArray(handover.items) ? handover.items : []);
  const [ktvs, setKtvs] = useState<KtvEntry[]>(() =>
    isNoKtvMode(initialInstallMode) ? [] : initKtvsFromHandover(handover)
  );
  const [form, setForm] = useState({
    customer_name: handover.customer_name || '',
    customer_phone: handover.customer_phone || '',
    address: handover.address || '',
    handover_date: handover.handover_date || new Date().toISOString().slice(0, 10),
    driver_name: handover.driver_name || '',
    driver_phone: handover.driver_phone || '',
    vehicle_plate: handover.vehicle_plate || '',
    install_mode: initialInstallMode,
    check_1: Boolean(handover.check_1 ?? 1),
    check_2: Boolean(handover.check_2 ?? 1),
    check_3: Boolean(handover.check_3 ?? 1),
    check_4: Boolean(handover.check_4 ?? 1),
    issue_note: handover.issue_note || '',
    csat_rating: handover.csat_rating || 5,
    csat_comment: handover.csat_comment || '',
    status: handover.status || 'Pending',
  });
  const needsCustomerFill = !readOnly && (
    /^Khách POS\s/i.test(String(handover.customer_name || '').trim()) ||
    !String(handover.customer_name || '').trim() ||
    (!String(handover.customer_phone || '').trim() && !String(handover.address || '').trim())
  );
  const [editingCustomer, setEditingCustomer] = useState(needsCustomerFill);
  const [photos, setPhotos] = useState<string[]>(() => {
    try { return JSON.parse(handover.photos_json || '[]'); } catch { return []; }
  });
  const [sigUrl, setSigUrl] = useState<string>(handover.signature_data || '');
  const [loadingMedia, setLoadingMedia] = useState(false);
  const [compressing, setCompressing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [showGuides, setShowGuides] = useState(false);
  const [matchedGuides, setMatchedGuides] = useState<any[]>([]);
  const [loadingGuides, setLoadingGuides] = useState(false);
  const [showInsightCapture, setShowInsightCapture] = useState(false);
  const [insightLoaded, setInsightLoaded] = useState(false);
  const [insightForm, setInsightForm] = useState({
    journey_outcome: 'smooth',
    friction_tags: [] as string[],
    housing_type: 'Chưa rõ',
    w_why: '',
    w_how: '',
    ci_space_function: '',
    ci_product_review: '',
    sales_followup_status: 'pending',
    sales_followup_note: '',
  });

  const toggleInsightCapture = async () => {
    const next = !showInsightCapture;
    setShowInsightCapture(next);
    if (next && !insightLoaded && handover.invoice_no) {
      setInsightLoaded(true);
      try {
        const res = await apiGet(`/api/sales/insights/by-invoice/${encodeURIComponent(handover.invoice_no)}`);
        if (res?.insight) {
          setInsightForm({
            journey_outcome: res.insight.journey_outcome || 'smooth',
            friction_tags: Array.isArray(res.insight.friction_tags) ? res.insight.friction_tags : [],
            housing_type: res.insight.housing_type || 'Chưa rõ',
            w_why: res.insight.w_why || '',
            w_how: res.insight.w_how || '',
            ci_space_function: res.insight.ci_space_function || '',
            ci_product_review: res.insight.ci_product_review || '',
            sales_followup_status: res.insight.sales_followup_status || 'pending',
            sales_followup_note: res.insight.sales_followup_note || '',
          });
        }
      } catch { /* ignore if user lacks sales permission */ }
    }
  };

  const toggleGuides = async () => {
    const next = !showGuides;
    setShowGuides(next);
    if (next && matchedGuides.length === 0) {
      setLoadingGuides(true);
      try {
        const names = items.map((it: any) => it.product_name || '').join(' ');
        const barcodes = items.map((it: any) => String(it.barcode || '').trim()).filter(Boolean).join(',');
        setMatchedGuides(await apiGet(`/api/guides/match?barcodes=${encodeURIComponent(barcodes)}&names=${encodeURIComponent(names)}`));
      } catch { /* ignore */ } finally {
        setLoadingGuides(false);
      }
    }
  };

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawing = useRef(false);
  const [hasSig, setHasSig] = useState(Boolean(handover.signature_data || handover.has_signature));

  // Lazy-load full signature_data & photos_json from GET /api/handovers/:id (TASK-10)
  useEffect(() => {
    if (handover.id && handover.signature_data === undefined) {
      setLoadingMedia(true);
      apiGet(`/api/handovers/${handover.id}`)
        .then(full => {
          setSigUrl(full.signature_data || '');
          setHasSig(Boolean(full.signature_data));
          if (Array.isArray(full.items)) setItems(full.items);
          try {
            const parsed = JSON.parse(full.photos_json || '[]');
            if (Array.isArray(parsed)) setPhotos(parsed);
          } catch { /* ignore */ }
        })
        .catch(() => {})
        .finally(() => setLoadingMedia(false));
    }
  }, [handover.id]);

  useEffect(() => {
    if (!staffList || staffList.length === 0) {
      apiGet('/api/master/lookups', { cacheMs: 300000 }).then(res => setStaff(res.staff || [])).catch(() => {});
    } else {
      setStaff(staffList);
    }
  }, [staffList]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (sigUrl) {
      const img = new Image();
      img.onload = () => ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      img.src = sigUrl;
    }
  }, [sigUrl]);

  const getPos = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * e.currentTarget.width,
      y: ((e.clientY - rect.top) / rect.height) * e.currentTarget.height,
    };
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (readOnly) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.setPointerCapture(e.pointerId);
    drawing.current = true;
    setHasSig(true);
    const ctx = canvas.getContext('2d')!;
    const p = getPos(e);
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#1f1610';
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (readOnly || !drawing.current || !canvasRef.current) return;
    const ctx = canvasRef.current.getContext('2d')!;
    const p = getPos(e);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
  };

  const onPointerUp = () => {
    drawing.current = false;
  };

  const clearSignature = () => {
    if (readOnly) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    setHasSig(false);
    setSigUrl('');
  };

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []).slice(0, 4);
    e.target.value = '';
    if (files.length === 0) return;
    setCompressing(true);
    try {
      const compressed = await Promise.all(files.map(f => compressImageFile(f, 1280, 0.72)));
      setPhotos(prev => [...prev, ...compressed].slice(-4));
    } catch (err: any) {
      alert(err.message || 'Lỗi xử lý ảnh');
    } finally {
      setCompressing(false);
    }
  };

  const isNoKtvInstall = isNoKtvMode(form.install_mode);

  const handleSave = async (markCompleted: boolean) => {
    setSaving(true);
    try {
      const sigData = hasSig && canvasRef.current ? canvasRef.current.toDataURL('image/png') : '';
      const effectiveKtvs = isNoKtvInstall ? [] : ktvs;
      const payload = {
        ...form,
        ktvs: effectiveKtvs,
        ktv1_code: effectiveKtvs[0]?.code || '',
        ktv1_name: effectiveKtvs[0]?.name || '',
        ktv2_code: effectiveKtvs[1]?.code || '',
        ktv2_name: effectiveKtvs[1]?.name || '',
        status: markCompleted ? 'Completed' : form.status,
        signature_data: sigData,
        photos_json: JSON.stringify(photos),
      };
      await apiSend(`/api/handovers/${handover.id}`, 'PUT', payload);
      if (handover.invoice_no && (showInsightCapture || insightLoaded)) {
        await apiSend(`/api/sales/insights/${encodeURIComponent(handover.invoice_no)}`, 'PUT', {
          ...insightForm,
          journey_date: form.handover_date,
          w_where: form.address,
          sentiment_score: form.csat_rating,
          source: 'handover',
        }).catch(() => {});
      }
      onSaved();
      onClose();
    } catch (err: any) {
      alert(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-40 bg-black/50 flex items-center justify-center p-2 sm:p-4 overflow-y-auto">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[94vh] flex flex-col overflow-hidden border border-[#E6DDD1]">
        {/* Header */}
        <div className="px-5 py-4 bg-[#3B281A] text-[#F8F4EC] flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-xs uppercase tracking-wider text-[#D6BCA5]">
              {handover.doc_type === 'BM-05' ? t('Phiếu Giao Hàng (BM-05)', 'Delivery Note (BM-05)') : t('Biên Bản Giao Nhận & Lắp Đặt (BM-01)', 'Delivery & Installation Handover (BM-01)')}
            </div>
            <div className="text-lg font-bold flex flex-wrap items-center gap-2">
              <span>{handover.doc_no} • {t('ĐH', 'Order')} {handover.invoice_no}</span>
              {handover.merged_invoices && (
                <span className="px-2 py-0.5 rounded-full bg-purple-400/25 text-purple-100 text-[11px] font-semibold">
                  {t('Gộp:', 'Merged:')} {handover.merged_invoices}
                </span>
              )}
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => {
                const printKtvs = isNoKtvInstall ? [] : ktvs;
                onPrint({
                  ...handover,
                  ...form,
                  items,
                  ktvs: printKtvs,
                  ktv1_code: printKtvs[0]?.code || '',
                  ktv1_name: printKtvs[0]?.name || '',
                  ktv2_code: printKtvs[1]?.code || '',
                  ktv2_name: printKtvs[1]?.name || '',
                  signature_data: hasSig && canvasRef.current ? canvasRef.current.toDataURL('image/png') : sigUrl,
                });
              }}
              className="px-3 py-1.5 rounded-lg bg-[#563C28] text-xs font-medium flex items-center gap-1 hover:bg-[#6a4b33] cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" /> {t('In PDF', 'Print PDF')}
            </button>
            <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-white/15 cursor-pointer">
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-5 text-sm">
          {loadingMedia && (
            <div className="px-3 py-2 rounded-lg bg-[#F8F4EC] border border-[#D6BCA5] text-xs text-[#6e5543]">
              {t('Đang tải chữ ký & ảnh nghiệm thu từ Cloud...', 'Loading signature & field photos from Cloud...')}
            </div>
          )}

          {/* Customer summary + Editable Customer Info + 1-tap Call/Maps & Quick HDLR/HDBQ */}
          <div className="bg-[#F8F4EC] p-3.5 rounded-xl border border-[#E6DDD1] space-y-2.5">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <div className="font-semibold text-[#3B281A]">
                  {form.customer_name || t('Chưa có tên khách', 'No customer name')} {form.customer_phone ? `— ${form.customer_phone}` : ''}
                </div>
                <div className="text-xs text-[#6e5543] mt-0.5">{form.address || t('Chưa có địa chỉ giao hàng', 'No delivery address')}</div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                {!readOnly && (
                  <button
                    type="button"
                    onClick={() => setEditingCustomer(v => !v)}
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold flex items-center gap-1 cursor-pointer border ${
                      editingCustomer
                        ? 'bg-[#3B281A] text-white border-[#3B281A]'
                        : 'bg-white text-[#3B281A] border-[#D6BCA5] hover:bg-[#FAF7F2]'
                    }`}
                  >
                    <Edit3 className="w-3 h-3" /> {editingCustomer ? t('Xong sửa KH', 'Done') : t('Sửa thông tin KH', 'Edit Customer')}
                  </button>
                )}
                {form.customer_phone && (
                  <a
                    href={`tel:${String(form.customer_phone).replace(/\s+/g, '')}`}
                    className="px-2.5 py-1.5 rounded-lg bg-[#234E36] text-white text-[11px] font-semibold flex items-center gap-1 hover:bg-[#1b3d2a]"
                  >
                    <Phone className="w-3 h-3" /> {t('Gọi khách', 'Call')}
                  </a>
                )}
                {form.address && (
                  <a
                    href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(form.address)}`}
                    target="_blank"
                    rel="noreferrer"
                    className="px-2.5 py-1.5 rounded-lg bg-white border border-[#D6BCA5] text-[#224B85] text-[11px] font-semibold flex items-center gap-1 hover:bg-blue-50"
                  >
                    <MapPin className="w-3 h-3" /> {t('Bản đồ', 'Maps')}
                  </a>
                )}
              </div>
            </div>

            {!readOnly && editingCustomer && (
              <div className="pt-2.5 border-t border-[#E6DDD1] grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                <div>
                  <label className="block text-[11px] font-semibold text-[#6e5543] mb-1">{t('Tên khách hàng', 'Customer Name')}</label>
                  <input
                    value={form.customer_name}
                    onChange={e => setForm({ ...form, customer_name: e.target.value })}
                    placeholder={t('VD: Chị Lan / Anh Minh...', 'e.g. Ms. Lan / Mr. Minh...')}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white text-xs text-[#3B281A]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-[#6e5543] mb-1">{t('Số điện thoại', 'Phone Number')}</label>
                  <input
                    value={form.customer_phone}
                    onChange={e => setForm({ ...form, customer_phone: e.target.value })}
                    placeholder={t('VD: 0909 123 456', 'e.g. 0909 123 456')}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white text-xs text-[#3B281A] font-mono"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-semibold text-[#6e5543] mb-1">{t('Địa chỉ giao hàng (Tự động đồng bộ về Đơn hàng gốc)', 'Delivery Address (Auto-syncs to Order)')}</label>
                  <input
                    value={form.address}
                    onChange={e => setForm({ ...form, address: e.target.value })}
                    placeholder={t('Nhập địa chỉ giao hàng chi tiết...', 'Enter detailed delivery address...')}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white text-xs text-[#3B281A]"
                  />
                </div>
              </div>
            )}

            {items.length > 0 && (
              <div className="pt-2 border-t border-[#E6DDD1] space-y-1 text-xs">
                {items.map((it: any, i: number) => (
                  <div key={i} className="flex justify-between items-center gap-2">
                    <span>
                      {it.source_warehouse ? <strong className="font-mono text-[10px] px-1 py-0.5 mr-1 rounded bg-white border border-[#D6BCA5]">{it.source_warehouse}</strong> : '• '}
                      {pName(it.barcode, it.product_name)}
                      {it.orig_invoice && it.orig_invoice !== handover.invoice_no ? (
                        <span className="ml-1.5 px-1.5 py-0.5 rounded bg-purple-50 border border-purple-200 text-purple-800 font-mono text-[10px] font-semibold">
                          Bill {it.orig_invoice}
                        </span>
                      ) : null}
                      {it.moving_no ? <span className="text-[10px] text-[#6e5543] ml-1">(Moving {it.moving_no})</span> : null}
                    </span>
                    <span className="font-semibold shrink-0">SL: {it.qty}</span>
                  </div>
                ))}
              </div>
            )}

            <div className="pt-2 border-t border-[#E6DDD1]">
              <button
                type="button"
                onClick={toggleGuides}
                className="w-full px-3 py-1.5 rounded-lg bg-white border border-[#D6BCA5] text-xs font-semibold text-[#3B281A] flex items-center justify-between hover:bg-[#FAF7F2] cursor-pointer"
              >
                <span className="flex items-center gap-1.5">
                  <BookOpen className="w-3.5 h-3.5 text-[#224B85]" />
                  Xem nhanh HDLR / HDBQ sản phẩm trong đơn
                </span>
                <span className="text-[11px] text-[#6e5543]">{showGuides ? 'Thu gọn ▲' : 'Mở tài liệu ▼'}</span>
              </button>

              {showGuides && (
                <div className="mt-2 space-y-2 max-h-60 overflow-y-auto pr-1">
                  {loadingGuides ? (
                    <div className="text-xs text-[#6e5543] py-2 text-center">Đang tìm tài liệu HDLR / HDBQ khớp sản phẩm...</div>
                  ) : matchedGuides.length === 0 ? (
                    <div className="text-xs text-[#6e5543] py-2 text-center">Chưa có tài liệu hướng dẫn khớp với sản phẩm trong đơn.</div>
                  ) : (
                    matchedGuides.map((g: any, idx: number) => (
                      <details key={g.id || idx} open={idx === 0} className="bg-white rounded-lg border border-[#E6DDD1] p-2.5">
                        <summary className="cursor-pointer font-semibold text-xs text-[#3B281A] flex items-center justify-between gap-2">
                          <span className="truncate">{g.title}</span>
                          <span className="shrink-0 px-1.5 py-0.5 rounded bg-[#F8F4EC] text-[10px] font-bold text-[#224B85]">
                            {g.guide_type || 'HDLR'} {g.product_line ? `• ${g.product_line}` : ''}
                          </span>
                        </summary>
                        {Array.isArray(g.images) && g.images.length > 0 ? (
                          <div className="mt-2 pt-2 border-t border-[#F0E9DF] grid grid-cols-1 sm:grid-cols-2 gap-2">
                            {g.images.map((im: any, iIdx: number) => (
                              <a
                                key={iIdx}
                                href={im.cdn_url}
                                target="_blank"
                                rel="noreferrer"
                                className="block rounded-lg overflow-hidden border border-[#E6DDD1] bg-[#FAF7F2] hover:border-[#224B85]"
                                title="Nhấn để mở ảnh bản vẽ kích thước lớn"
                              >
                                <img
                                  src={im.cdn_url}
                                  alt={im.label}
                                  loading="lazy"
                                  onError={(e) => {
                                    const el = e.currentTarget;
                                    if (im.local_path && !el.dataset.fb) {
                                      el.dataset.fb = '1';
                                      el.src = im.local_path;
                                    }
                                  }}
                                  className="w-full h-36 object-cover object-top"
                                />
                                <div className="px-2 py-1 bg-white text-[10px] font-semibold text-[#224B85] truncate">
                                  {String(iIdx + 1).padStart(2, '0')}. {im.label} (Nhấn để phóng to ↗)
                                </div>
                              </a>
                            ))}
                          </div>
                        ) : (
                          <pre className="mt-2 pt-2 border-t border-[#F0E9DF] whitespace-pre-wrap font-sans text-[11px] text-[#3B281A] leading-relaxed max-h-44 overflow-y-auto">
                            {g.content_md}
                          </pre>
                        )}
                      </details>
                    ))
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Date & Install Mode */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-[#6e5543] mb-1">{t('Ngày bàn giao', 'Handover Date')}</label>
              <input
                type="date"
                disabled={readOnly}
                value={form.handover_date}
                onChange={e => setForm({ ...form, handover_date: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-[#D6BCA5] text-sm disabled:bg-gray-50"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#6e5543] mb-1">{t('Hình thức lắp đặt', 'Installation Mode')}</label>
              <select
                disabled={readOnly}
                value={form.install_mode}
                onChange={e => {
                  const nextMode = e.target.value;
                  setForm({ ...form, install_mode: nextMode });
                  if (isNoKtvMode(nextMode)) setKtvs([]);
                }}
                className="w-full px-3 py-2 rounded-lg border border-[#D6BCA5] text-sm bg-white disabled:bg-gray-50"
              >
                <option value="Sản phẩm không cần lắp đặt">{t('Sản phẩm không cần lắp đặt', 'No Installation Required')}</option>
                <option value="Khách hàng tự lắp đặt">{t('Khách hàng tự lắp đặt', 'Customer Self-Installation')}</option>
                <option value="Kỹ thuật Benom lắp đặt">{t('Kỹ thuật Benom lắp đặt', 'benom Technician Installation')}</option>
                <option value="Hẹn kỹ thuật Benom lắp sau">{t('Hẹn kỹ thuật Benom lắp sau (Tự tạo BM-01)', 'Schedule benom Tech Later (Auto-create BM-01)')}</option>
              </select>
            </div>
          </div>

          {/* Auto-expanding KTV Dropdown Picker (locked when no install required or customer self-installs) */}
          <KtvListPicker
            staff={staff}
            value={isNoKtvInstall ? [] : ktvs}
            disabled={readOnly || isNoKtvInstall}
            disabledReason={
              form.install_mode === 'Sản phẩm không cần lắp đặt'
                ? t('Sản phẩm không cần lắp đặt — Không cần gán Kỹ thuật viên và không được chọn danh sách KTV tham gia.', 'No installation required — Technicians cannot be assigned.')
                : form.install_mode === 'Khách hàng tự lắp đặt'
                  ? t('Khách hàng tự lắp đặt — Không cần gán Kỹ thuật viên và không được chọn danh sách KTV tham gia.', 'Customer self-installation — Technicians cannot be assigned.')
                  : t('Chế độ chỉ xem — Không thể chỉnh sửa danh sách Kỹ thuật viên.', 'Read-only mode — Cannot edit technicians.')
            }
            onChange={v => !readOnly && !isNoKtvInstall && setKtvs(v)}
            onStaffAdded={s => {
              setStaff(prev => [...prev.filter(x => x.emp_code !== s.emp_code), s].sort((a, b) => a.emp_code.localeCompare(b.emp_code)));
              if (onStaffAdded) onStaffAdded(s);
            }}
          />

          {/* 4-point checklist */}
          <div className="space-y-2">
            <div className="font-semibold text-[#3B281A]">{t('Checklist nghiệm thu 4 điểm', '4-Point Acceptance Checklist')}</div>
            {[
              ['check_1', t('1. Đúng mẫu mã, kích thước, màu sắc và đủ số lượng', '1. Correct model, size, color, and full quantity')],
              ['check_2', t('2. Ngoại quan nguyên vẹn, không trầy xước / móp méo', '2. Intact appearance, no scratches or dents')],
              ['check_3', t('3. Lắp đặt chắc chắn, cân bằng, vận hành trơn tru', '3. Securely installed, leveled, and operating smoothly')],
              ['check_4', t('4. Đã vệ sinh khu vực lắp & hướng dẫn sử dụng / HDBQ', '4. Cleaned work area & provided care instructions')],
            ].map(([key, label]) => (
              <label key={key} className="flex items-start gap-2.5 p-2.5 rounded-lg border border-[#E6DDD1] hover:bg-[#F8F4EC] cursor-pointer">
                <input
                  type="checkbox"
                  disabled={readOnly}
                  checked={(form as any)[key]}
                  onChange={e => setForm({ ...form, [key]: e.target.checked })}
                  className="mt-0.5 w-4 h-4 accent-[#234E36]"
                />
                <span className="text-xs sm:text-sm">{label}</span>
              </label>
            ))}
          </div>

          {/* Photos (Compressed JPEG <= 1280px) */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <div>
                <span className="font-semibold text-[#3B281A]">{t('Ảnh nghiệm thu hiện trường', 'Field Sign-off Photos')} ({photos.length}/4)</span>
                <div className="text-[10px] text-[#6e5543]">{t('Tự động nén nhẹ JPEG 1280px để gửi siêu nhanh qua 4G & tiết kiệm Cloud', 'Auto-compressed JPEG 1280px for fast 4G upload')}</div>
              </div>
              {!readOnly && (
                <label className="px-3 py-1.5 rounded-lg bg-[#F8F4EC] border border-[#D6BCA5] text-xs font-semibold text-[#3B281A] flex items-center gap-1.5 cursor-pointer hover:bg-[#efe6d8]">
                  <Camera className="w-3.5 h-3.5" /> {compressing ? t('Đang nén ảnh...', 'Compressing...') : t('Chụp / Tải ảnh', 'Take / Upload Photos')}
                  <input type="file" accept="image/*" capture="environment" multiple className="hidden" onChange={handlePhotoUpload} />
                </label>
              )}
            </div>
            {photos.length > 0 && (
              <div className="grid grid-cols-4 gap-2">
                {photos.map((src, i) => (
                  <div key={i} className="relative group">
                    <img src={src} alt={`Acceptance ${i + 1}`} className="w-full h-20 object-cover rounded-lg border border-[#D6BCA5]" />
                    {!readOnly && (
                      <button
                        type="button"
                        onClick={() => setPhotos(prev => prev.filter((_, idx) => idx !== i))}
                        title={t('Xóa ảnh này', 'Remove photo')}
                        className="absolute top-1 right-1 p-1 rounded-full bg-black/65 text-white hover:bg-[#9A2B26] cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* CSAT 1-5 stars */}
          <div className="bg-[#F8F4EC] p-4 rounded-xl border border-[#D6BCA5]">
            <div className="font-semibold text-[#3B281A] mb-2">{t('Khách hàng đánh giá dịch vụ giao lắp (CSAT)', 'Customer Service Rating (CSAT)')}</div>
            <div className="flex items-center gap-2 mb-2">
              {[1, 2, 3, 4, 5].map(star => (
                <button
                  key={star}
                  type="button"
                  disabled={readOnly}
                  onClick={() => setForm({ ...form, csat_rating: star })}
                  className="p-1 cursor-pointer transition-transform hover:scale-110 disabled:cursor-default"
                >
                  <Star className={`w-7 h-7 ${star <= form.csat_rating ? 'fill-amber-500 text-amber-500' : 'text-gray-300'}`} />
                </button>
              ))}
              <span className="text-xs font-semibold text-[#3B281A] ml-2">{form.csat_rating}/5 {t('sao', 'stars')}</span>
            </div>
            <input
              disabled={readOnly}
              value={form.csat_comment}
              onChange={e => setForm({ ...form, csat_comment: e.target.value })}
              placeholder={t('Góp ý nhanh của khách hàng (tùy chọn)...', 'Optional customer feedback...')}
              className="w-full px-3 py-2 rounded-lg border border-[#D6BCA5] bg-white text-xs disabled:bg-gray-50"
            />
          </div>

          {/* 30-second Post-Delivery 5W+1H & Customer Insight Quick Capture */}
          {handover.invoice_no && (
            <div className="rounded-xl border border-[#224B85]/30 bg-blue-50/40 overflow-hidden">
              <button
                type="button"
                onClick={toggleInsightCapture}
                className="w-full px-4 py-2.5 flex items-center justify-between text-xs font-bold text-[#224B85] hover:bg-blue-50 cursor-pointer"
              >
                <span className="flex items-center gap-1.5">
                  <Sparkles className="w-4 h-4" />
                  {t('Ghi nhận nhanh 30s: Hành trình 5W & Customer Insight (Gửi về Sales)', 'Quick 30s Capture: 5W Journey & Customer Insight (Syncs to Sales)')}
                </span>
                {showInsightCapture ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
              </button>
              {showInsightCapture && (
                <div className="p-4 pt-2 border-t border-blue-200/60 space-y-2.5 text-xs">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="text-[11px] font-semibold text-[#3B281A]">{t('Trạng thái giao lắp', 'Execution Outcome')}</label>
                      <select
                        disabled={readOnly}
                        value={insightForm.journey_outcome}
                        onChange={e => setInsightForm(p => ({ ...p, journey_outcome: e.target.value }))}
                        className="w-full mt-1 px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white"
                      >
                        <option value="smooth">{t('Suôn sẻ', 'Smooth')}</option>
                        <option value="minor_friction">{t('Có trở ngại nhẹ', 'Minor Friction')}</option>
                        <option value="incident">{t('Phát sinh sự cố', 'Incident')}</option>
                      </select>
                    </div>
                    <div>
                      <label className="text-[11px] font-semibold text-[#3B281A]">{t('Loại không gian / Nhà ở', 'Housing Type')}</label>
                      <select
                        disabled={readOnly}
                        value={insightForm.housing_type}
                        onChange={e => setInsightForm(p => ({ ...p, housing_type: e.target.value }))}
                        className="w-full mt-1 px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white"
                      >
                        {HOUSING_OPTIONS.map(o => <option key={o.value} value={o.value}>{lang === 'en' ? o.labelEn : o.labelVi}</option>)}
                      </select>
                    </div>
                  </div>

                  <div>
                    <div className="text-[11px] font-semibold text-[#3B281A] mb-1">{t('Tick nhanh trở ngại gặp phải (nếu có):', 'Quick Friction Tags (if any):')}</div>
                    <div className="flex flex-wrap gap-1">
                      {FRICTION_TAGS.map(ft => {
                        const active = insightForm.friction_tags.includes(ft.code);
                        return (
                          <button
                            key={ft.code}
                            type="button"
                            disabled={readOnly}
                            onClick={() => setInsightForm(p => {
                              const nextTags = active ? p.friction_tags.filter(c => c !== ft.code) : [...p.friction_tags, ft.code];
                              return {
                                ...p,
                                friction_tags: nextTags,
                                journey_outcome: nextTags.length > 0 && p.journey_outcome === 'smooth' ? 'minor_friction' : p.journey_outcome,
                              };
                            })}
                            className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border cursor-pointer ${
                              active ? 'bg-[#9A2B26] text-white border-[#9A2B26]' : 'bg-white text-[#3B281A] border-[#D6BCA5]'
                            }`}
                          >
                            {active ? '✓ ' : '+ '}{lang === 'en' ? ft.labelEn : ft.labelVi}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      disabled={readOnly}
                      value={insightForm.w_why}
                      onChange={e => setInsightForm(p => ({ ...p, w_why: e.target.value }))}
                      placeholder={t('Vấn đề & tâm lý khách tại chỗ (5W Why)...', 'On-site issue & customer attitude...')}
                      className="px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white"
                    />
                    <input
                      disabled={readOnly}
                      value={insightForm.ci_product_review}
                      onChange={e => setInsightForm(p => ({ ...p, ci_product_review: e.target.value }))}
                      placeholder={t('Phản hồi SP / Không gian nhà khách...', 'Product & space observation...')}
                      className="px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white"
                    />
                  </div>

                  <label className="flex items-center gap-2 text-[11px] font-semibold text-[#224B85] cursor-pointer">
                    <input
                      type="checkbox"
                      disabled={readOnly}
                      checked={insightForm.sales_followup_status === 'pending'}
                      onChange={e => setInsightForm(p => ({ ...p, sales_followup_status: e.target.checked ? 'pending' : 'none' }))}
                      className="w-3.5 h-3.5 accent-[#224B85]"
                    />
                    {t('Đẩy vào Hàng đợi Sales Follow-up (hỏi thêm hành vi/nguồn mua sau 24h)', 'Flag for 24h Sales Follow-up Queue')}
                  </label>
                </div>
              )}
            </div>
          )}

          {/* Signature Pad */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <span className="font-semibold text-[#3B281A]">{t('Chữ ký điện tử khách hàng', 'Customer E-Signature')}</span>
              {!readOnly && (
                <button type="button" onClick={clearSignature} className="text-xs text-[#9A2B26] flex items-center gap-1 hover:underline cursor-pointer">
                  <Eraser className="w-3.5 h-3.5" /> {t('Ký lại', 'Clear')}
                </button>
              )}
            </div>
            <canvas
              ref={canvasRef}
              width={560}
              height={160}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerLeave={onPointerUp}
              className={`w-full h-36 border-2 border-dashed border-[#D6BCA5] rounded-xl bg-white touch-none ${readOnly ? 'cursor-default' : 'cursor-crosshair'}`}
            />
            <div className="text-[11px] text-[#6e5543] mt-1">{t('Ký trực tiếp bằng tay (trên điện thoại/tablet) hoặc chuột.', 'Sign directly with touch or mouse.')}</div>
          </div>

          {/* Issue note */}
          <div>
            <label className="block text-xs font-semibold text-[#6e5543] mb-1">{t('Ghi chú phát sinh / tồn đọng (nếu có)', 'Issue / Follow-up Notes (if any)')}</label>
            <input
              disabled={readOnly}
              value={form.issue_note}
              onChange={e => setForm({ ...form, issue_note: e.target.value })}
              placeholder={t('VD: Thiếu 1 nút bọc chân ghế, hẹn bổ sung...', 'e.g. Missing 1 felt pad, scheduled follow-up...')}
              className="w-full px-3 py-2 rounded-lg border border-[#D6BCA5] text-sm disabled:bg-gray-50"
            />
          </div>
        </div>

        {/* Footer Actions */}
        <div className="px-5 py-3.5 bg-[#F8F4EC] border-t border-[#E6DDD1] flex items-center justify-between gap-2.5">
          <div>
            {!readOnly && onDelete && (
              <button
                type="button"
                disabled={saving || compressing}
                onClick={() => onDelete(handover)}
                className="px-3 py-2 rounded-lg border border-red-300 bg-red-50 text-red-700 font-semibold text-xs inline-flex items-center gap-1.5 hover:bg-red-100 cursor-pointer disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" /> {t('Xóa biên bản', 'Delete Handover')}
              </button>
            )}
          </div>
          <div className="flex items-center justify-end gap-2.5">
            {readOnly ? (
              <button
                onClick={onClose}
                className="px-4 py-2 rounded-lg bg-[#3B281A] text-white font-semibold text-xs hover:bg-[#563C28] cursor-pointer"
              >
                {t('Đóng (Chế độ chỉ xem)', 'Close (Read-only)')}
              </button>
            ) : (
              <>
                <button
                  disabled={saving || compressing}
                  onClick={() => handleSave(false)}
                  className="px-4 py-2 rounded-lg border border-[#3B281A] text-[#3B281A] font-semibold text-xs hover:bg-[#efe6d8] cursor-pointer"
                >
                  {t('Lưu nháp', 'Save Draft')}
                </button>
                <button
                  disabled={saving || compressing}
                  onClick={() => handleSave(true)}
                  className="px-4 py-2 rounded-lg bg-[#234E36] text-white font-semibold text-xs flex items-center gap-1.5 hover:bg-[#1c3e2b] cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" /> {t('Hoàn tất & Tự động đồng bộ ĐH', 'Complete & Auto-sync Order')}
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
