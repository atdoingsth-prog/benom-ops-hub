import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, FlaskConical, PackagePlus, Plus, Printer, Save, Search, Trash2, X } from 'lucide-react';
import { apiGet, apiSend, fmtVnd, PrintDoc } from '../api';
import { useI18n } from '../i18n';
import NumberInput from './NumberInput';

export interface PoPrefillPayload {
  po_category?: 'FACTORY' | 'TRADING';
  is_sample?: boolean;
  supplier_code?: string;
  supplier_name?: string;
  vendor_legal_name?: string;
  vendor_tax_code?: string;
  vendor_address?: string;
  vendor_bank_account?: string;
  vendor_bank_name?: string;
  vendor_contact?: string;
  contract_no?: string;
  payment_mode?: string;
  payment_term_code?: string;
  items?: Array<{
    barcode: string;
    product_name: string;
    unit?: string;
    qty: number;
    unit_price: number;
    discount_pct?: number;
    additional_rebate_pct?: number;
    vat_rate?: number;
    remark?: string;
  }>;
}

interface PaymentTermRow {
  code: string;
  payment_type: string;
  p1_pct: number;
  p1_days: number;
  p1_condition: string;
  p1_vn: string;
  p1_en: string;
  p2_pct: number;
  p2_days: number;
  p2_condition: string;
  p2_vn: string;
  p2_en: string;
}

interface Props {
  editingPoId?: number | null;
  prefill?: PoPrefillPayload | null;
  onSaved: (po: any) => void;
  onClose: () => void;
  onToast: (msg: string, tone?: 'ok' | 'err') => void;
  onPrint?: (doc: PrintDoc) => void;
}

const WAREHOUSE_ADDR: Record<string, string> = {
  '3001': 'Tầng 3, Lô Anchor Tenant #2, TTTM Parkson Lê Thánh Tôn, 35-45 Bis, P. Sài Gòn, Q.1, TP.HCM',
  '9005': 'Số 10 Đại lộ Độc Lập, KCN Sóng Thần 1, Dĩ An (Kho Toàn Nhất Logistics BD02)',
  '1001': 'Lô G64-G65, Tầng trệt, Aeon Mall Bình Tân, TP.HCM',
};

function calcLine(it: any, defaultVat: number) {
  const qty = Math.max(1, Number(it.qty) || 1);
  const unitPrice = Math.max(0, Number(it.unit_price) || 0);
  const discPct = Math.max(0, Math.min(100, Number(it.discount_pct) || 0));
  const rebatePct = Math.max(0, Math.min(100, Number(it.additional_rebate_pct) || 0));
  const afterDisc = Math.round(unitPrice * (1 - discPct / 100) * (1 - rebatePct / 100));
  const vatRate = it.vat_rate !== undefined && it.vat_rate !== '' ? Math.max(0, Number(it.vat_rate) || 0) : defaultVat;
  const lineSub = Math.round(qty * afterDisc);
  const lineVat = Math.round((lineSub * vatRate) / 100);
  return { afterDisc, vatRate, lineSub, lineVat, lineTotal: lineSub + lineVat };
}

function resolveMasterPoPricing(p: any) {
  const cost = Number(p.cost_price) || 0;
  const disc = Math.max(0, Math.min(99, Number(p.discount_included_pct) || 0));
  const reb = Math.max(0, Math.min(99, Number(p.additional_rebate_pct) || 0));
  const factor = (1 - disc / 100) * (1 - reb / 100);
  const unit_price = cost > 0 && (disc > 0 || reb > 0) && factor > 0 ? Math.round(cost / factor) : cost;
  return { unit_price, discount_pct: disc, additional_rebate_pct: reb };
}

export default function PurchaseOrderFormModal({ editingPoId, prefill, onSaved, onClose, onToast, onPrint }: Props) {
  const { t, pName } = useI18n();
  const isEdit = Boolean(editingPoId);
  const [loading, setLoading] = useState(Boolean(editingPoId));
  const [saving, setSaving] = useState(false);
  const [partners, setPartners] = useState<any[]>([]);
  const [paymentTerms, setPaymentTerms] = useState<PaymentTermRow[]>([]);
  const [skuSearch, setSkuSearch] = useState('');
  const [skuResults, setSkuResults] = useState<any[]>([]);
  const [bumpRevision, setBumpRevision] = useState(false);
  const [moqMap, setMoqMap] = useState<Record<string, number>>({});
  const [showExtraDiscountCols, setShowExtraDiscountCols] = useState(false);

  const [form, setForm] = useState<any>({
    po_no: '',
    revision_no: 1,
    po_date: new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10),
    po_category: prefill?.po_category || 'FACTORY',
    is_sample: Boolean(prefill?.is_sample),
    contract_no: prefill?.contract_no || '',
    supplier_code: prefill?.supplier_code || '',
    supplier_name: prefill?.supplier_name || '',
    vendor_legal_name: prefill?.vendor_legal_name || '',
    vendor_tax_code: prefill?.vendor_tax_code || '',
    vendor_address: prefill?.vendor_address || '',
    vendor_bank_account: prefill?.vendor_bank_account || '',
    vendor_bank_name: prefill?.vendor_bank_name || '',
    vendor_contact: prefill?.vendor_contact || '',
    ship_to_warehouse: '3001',
    ship_to_address: WAREHOUSE_ADDR['3001'],
    delivery_schedule: '',
    requested_delivery_date: '',
    confirmed_delivery_date: '',
    actual_delivery_date: '',
    final_inspection_date: '',
    po_cloud_no: '',
    purchase_slip_no: '',
    invoice_no: '',
    approval_status: 'Pending',
    description: '',
    vat_rate: 8,
    payment_term_code: prefill?.payment_term_code || '',
    payment_mode: prefill?.payment_mode || (prefill?.po_category === 'TRADING' ? '100_NET30' : '50_50'),
    deposit_pct: prefill?.payment_mode === '50_50' || (!prefill?.payment_mode && (prefill?.po_category || 'FACTORY') === 'FACTORY') ? 50 : 0,
    payment_terms_note: '',
    status: 'Draft',
    notes: '',
    items: Array.isArray(prefill?.items)
      ? prefill!.items.map(it => ({
          product_code: '',
          barcode: it.barcode || '',
          product_name: it.product_name || '',
          image_url: '',
          unit: it.unit || 'Cái',
          qty: Number(it.qty) || 1,
          unit_price: Number(it.unit_price) || 0,
          discount_pct: Number(it.discount_pct) || 0,
          vat_rate: it.vat_rate ?? 8,
          remark: it.remark || '',
        }))
      : ([] as any[]),
  });

  useEffect(() => {
    Promise.all([
      apiGet<{ partners: any[] }>('/api/master/lookups', { cacheMs: 120000 }).catch(() => ({ partners: [] })),
      apiGet<{ terms: PaymentTermRow[]; suppliers: any[] }>('/api/merchandise/payment-terms', { cacheMs: 60000 }).catch(() => ({ terms: [], suppliers: [] })),
      apiGet<any[]>('/api/master/products?type=PRODUCT&limit=1500', { cacheMs: 120000 }).catch(() => []),
    ]).then(([lk, pt, prods]) => {
      const mMap: Record<string, number> = {};
      for (const pr of Array.isArray(prods) ? prods : []) {
        const bc = String(pr.barcode || '').trim();
        const mv = Number(pr.moq) || 0;
        if (bc && mv > 0) mMap[bc] = mv;
      }
      setMoqMap(mMap);
      const supTermMap = new Map<string, string>();
      for (const s of pt.suppliers || []) {
        if (s.code && s.payment_term_code) supTermMap.set(String(s.code), String(s.payment_term_code));
      }
      const mergedPartners = (lk.partners || [])
        .filter(p => p.partner_type === 'FACTORY' || p.partner_type === 'TRADING')
        .map(p => ({ ...p, payment_term_code: p.payment_term_code || supTermMap.get(String(p.code)) || '' }));
      setPartners(mergedPartners);
      setPaymentTerms(pt.terms || []);
    });

    if (editingPoId) {
      setLoading(true);
      apiGet(`/api/purchase-orders/${editingPoId}`)
        .then(po => {
          setForm({
            ...po,
            is_sample: Boolean(Number(po.is_sample)),
            requested_delivery_date: po.requested_delivery_date || '',
            confirmed_delivery_date: po.confirmed_delivery_date || po.delivery_schedule || '',
            actual_delivery_date: po.actual_delivery_date || '',
            po_cloud_no: po.po_cloud_no || '',
            purchase_slip_no: po.purchase_slip_no || '',
            invoice_no: po.invoice_no || '',
            approval_status: po.approval_status || 'Pending',
            payment_term_code: po.payment_term_code || '',
            description: po.description || '',
            items: (po.items || []).map((it: any) => ({
              product_code: it.product_code || '',
              barcode: it.barcode || '',
              product_name: it.product_name || '',
              image_url: it.image_url || '',
              unit: it.unit || 'Cái',
              qty: Number(it.qty) || 1,
              unit_price: Number(it.unit_price) || 0,
              discount_pct: Number(it.discount_pct) || 0,
              vat_rate: it.vat_rate !== undefined && it.vat_rate !== null ? Number(it.vat_rate) : (Number(po.vat_rate) || 8),
              remark: it.remark || '',
            })),
          });
        })
        .catch((e: any) => onToast(e.message, 'err'))
        .finally(() => setLoading(false));
    } else {
      apiGet<{ po_no: string }>(`/api/purchase-orders/next-no?date=${form.po_date}`)
        .then(res => {
          if (res?.po_no) setForm((prev: any) => ({ ...prev, po_no: prev.po_no || res.po_no }));
        })
        .catch(() => {});
    }
  }, [editingPoId]);

  const activeTerm = useMemo(
    () => paymentTerms.find(x => x.code === form.payment_term_code) || null,
    [paymentTerms, form.payment_term_code]
  );

  const applyPaymentTerm = (termCode: string) => {
    const found = paymentTerms.find(x => x.code === termCode);
    if (!found) {
      setForm((prev: any) => ({ ...prev, payment_term_code: termCode }));
      return;
    }
    const is2Time = Number(found.p2_pct) > 0;
    setForm((prev: any) => ({
      ...prev,
      payment_term_code: found.code,
      payment_mode: is2Time ? '50_50' : '100_NET30',
      deposit_pct: is2Time ? Number(found.p1_pct) || 50 : 0,
      payment_terms_note: [found.p1_vn, found.p2_vn].filter(Boolean).join(' | '),
    }));
  };

  const applyPartner = (pt: any) => {
    const isFact = String(pt.partner_type || '').toUpperCase() === 'FACTORY';
    const termCode = pt.payment_term_code || '';
    const foundTerm = paymentTerms.find(x => x.code === termCode);
    const is2Time = foundTerm ? Number(foundTerm.p2_pct) > 0 : isFact;
    const nextPay = foundTerm ? (is2Time ? '50_50' : '100_NET30') : (pt.payment_terms || (isFact ? '50_50' : '100_NET30'));
    const nextDep = foundTerm ? (is2Time ? Number(foundTerm.p1_pct) || 50 : 0) : (nextPay === '50_50' ? 50 : 0);
    setForm((prev: any) => ({
      ...prev,
      supplier_code: pt.code || '',
      supplier_name: pt.name || '',
      po_category: isFact ? 'FACTORY' : 'TRADING',
      vendor_legal_name: pt.legal_name || pt.name || '',
      vendor_tax_code: pt.tax_code || '',
      vendor_address: pt.address || '',
      vendor_bank_account: pt.bank_account || '',
      vendor_bank_name: pt.bank_name || '',
      vendor_contact: pt.contact_info || pt.receipt_of_order || '',
      contract_no: pt.contract_no || prev.contract_no,
      payment_term_code: termCode || prev.payment_term_code,
      payment_mode: nextPay,
      deposit_pct: nextDep,
      payment_terms_note: foundTerm ? [foundTerm.p1_vn, foundTerm.p2_vn].filter(Boolean).join(' | ') : prev.payment_terms_note,
    }));
  };

  const onSupplierCodeChange = (val: string) => {
    setForm((prev: any) => ({ ...prev, supplier_code: val }));
    const trimmed = val.trim().toLowerCase();
    if (!trimmed) return;
    const exact = partners.find(p => String(p.code || '').toLowerCase() === trimmed || String(p.sub_code || '').toLowerCase() === trimmed);
    if (exact) applyPartner(exact);
  };

  const searchSku = async (val: string) => {
    setSkuSearch(val);
    if (val.trim().length < 2) { setSkuResults([]); return; }
    try {
      const res = await apiGet<any[]>(`/api/purchase-orders/lookup-sku?q=${encodeURIComponent(val.trim())}&limit=10`);
      setSkuResults(res);
    } catch { /* ignore */ }
  };

  const addSkuLine = (p: any) => {
    const pricing = resolveMasterPoPricing(p);
    setForm((prev: any) => ({
      ...prev,
      items: [
        ...prev.items,
        {
          product_code: p.sku || '',
          barcode: p.barcode || '',
          product_name: p.name_vn || '',
          image_url: Array.isArray(p.guide_images) && p.guide_images[0] ? p.guide_images[0] : '',
          unit: p.unit || 'Cái',
          qty: Math.max(1, Number(p.moq) || 1),
          unit_price: pricing.unit_price,
          discount_pct: pricing.discount_pct,
          additional_rebate_pct: pricing.additional_rebate_pct,
          vat_rate: Number(prev.vat_rate) || 8,
          remark: '',
        },
      ],
    }));
    setSkuSearch('');
    setSkuResults([]);
  };

  const lookupBarcodeInline = async (idx: number, barcodeVal: string) => {
    const bc = barcodeVal.trim();
    if (bc.length < 6) return;
    try {
      const res = await apiGet<any[]>(`/api/purchase-orders/lookup-sku?q=${encodeURIComponent(bc)}&limit=5`);
      const exact = res.find(p => String(p.barcode || '').trim() === bc) || res[0];
      if (exact) {
        const pricing = resolveMasterPoPricing(exact);
        updateLine(idx, {
          product_code: exact.sku || '',
          product_name: exact.name_vn || '',
          unit: exact.unit || 'Cái',
          unit_price: pricing.unit_price,
          discount_pct: pricing.discount_pct,
          additional_rebate_pct: pricing.additional_rebate_pct,
        });
      }
    } catch { /* ignore */ }
  };

  const addEmptyLine = () => {
    setForm((prev: any) => ({
      ...prev,
      items: [
        ...prev.items,
        {
          product_code: '',
          barcode: '',
          product_name: '',
          image_url: '',
          unit: 'Cái',
          qty: 1,
          unit_price: 0,
          discount_pct: 0,
          additional_rebate_pct: 0,
          vat_rate: Number(prev.vat_rate) || 8,
          remark: '',
        },
      ],
    }));
  };

  const updateLine = (idx: number, patch: any) => {
    setForm((prev: any) => ({
      ...prev,
      items: prev.items.map((it: any, i: number) => (i === idx ? { ...it, ...patch } : it)),
    }));
  };

  const removeLine = (idx: number) => {
    setForm((prev: any) => ({
      ...prev,
      items: prev.items.filter((_: any, i: number) => i !== idx),
    }));
  };

  const defaultVat = Math.max(0, Number(form.vat_rate) || 0);
  const totals = useMemo(() => {
    let sub = 0;
    let vat = 0;
    for (const it of form.items || []) {
      const c = calcLine(it, defaultVat);
      sub += c.lineSub;
      vat += c.lineVat;
    }
    const grand = sub + vat;
    const effectiveDepPct = activeTerm
      ? (Number(activeTerm.p2_pct) > 0 ? Number(activeTerm.p1_pct) || 50 : 0)
      : (form.payment_mode === '50_50' ? (Number(form.deposit_pct) || 50) : form.payment_mode === 'CUSTOM' ? (Number(form.deposit_pct) || 0) : 0);
    const depositAmount = effectiveDepPct > 0 ? Math.round((grand * effectiveDepPct) / 100) : 0;
    const balanceAmount = grand - depositAmount;
    return { sub, vat, grand, effectiveDepPct, depositAmount, balanceAmount };
  }, [form.items, defaultVat, form.payment_mode, form.deposit_pct, activeTerm]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.supplier_name?.trim()) {
      onToast(t('Vui lòng chọn hoặc nhập Tên Nhà Cung Cấp!', 'Please select or enter a Supplier Name!'), 'err');
      return;
    }
    const validItems = (form.items || []).filter((it: any) => it.product_name?.trim() || it.barcode?.trim());
    if (validItems.length === 0) {
      onToast(t('Vui lòng thêm ít nhất 1 sản phẩm vào đơn PO!', 'Please add at least 1 item to the PO!'), 'err');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        ...form,
        is_sample: form.is_sample ? 1 : 0,
        delivery_schedule: form.confirmed_delivery_date || form.requested_delivery_date || form.delivery_schedule || '',
        items: validItems,
        bump_revision: isEdit ? bumpRevision : false,
      };
      const res = isEdit
        ? await apiSend(`/api/purchase-orders/${editingPoId}`, 'PUT', payload)
        : await apiSend('/api/purchase-orders', 'POST', payload);
      onToast(
        isEdit
          ? t(`Đã cập nhật ${res.po?.po_no || form.po_no}!`, `Updated ${res.po?.po_no || form.po_no}!`)
          : t(`Đã tạo ${form.is_sample ? 'Đơn Hàng Mẫu' : 'Đơn Đặt Hàng'} ${res.po?.po_no}!`, `Created ${form.is_sample ? 'Sample PO' : 'Purchase Order'} ${res.po?.po_no}!`)
      );
      onSaved(res.po);
      onClose();
    } catch (err: any) {
      onToast(err.message, 'err');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-2 sm:p-4">
      <form
        onSubmit={handleSubmit}
        className="bg-white rounded-2xl border border-[#D6BCA5] shadow-2xl w-full max-w-6xl max-h-[93vh] flex flex-col overflow-hidden"
      >
        <div className="px-5 py-3.5 bg-[#3B281A] text-[#F8F4EC] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            {form.is_sample ? <FlaskConical className="w-5 h-5 text-fuchsia-300" /> : <PackagePlus className="w-5 h-5 text-amber-300" />}
            <div>
              <h3 className="text-sm sm:text-base font-bold flex items-center gap-2">
                <span>
                  {isEdit
                    ? t(`PO Detail: ${form.po_no} (Rev v${form.revision_no || 1})`, `PO Detail: ${form.po_no} (Rev v${form.revision_no || 1})`)
                    : form.is_sample
                      ? t('Tạo Đơn Đặt Hàng Mẫu (Sample PO Template)', 'Create Sample PO Template')
                      : t('PO Template — Lập Đơn Đặt Hàng Nhà Cung Cấp', 'PO Template — Create Supplier Purchase Order')}
                </span>
                {form.is_sample && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-fuchsia-500/25 text-fuchsia-100 border border-fuchsia-300/40">
                    SAMPLE PO
                  </span>
                )}
              </h3>
              <p className="text-[11px] text-[#D6BCA5]">
                {t('Tự động liên kết Master Data, Supplier Directory, Payment Term & Delivery Calendar.', 'Auto-linked with Master Data, Supplier Directory, Payment Terms & Delivery Calendar.')}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            {isEdit && onPrint && !loading && (
              <button
                type="button"
                onClick={() => onPrint({ type: 'PO', data: form })}
                className="px-2.5 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" /> {t('In PO', 'Print PO')}
              </button>
            )}
            <button type="button" onClick={onClose} className="p-1.5 rounded-lg hover:bg-white/10 cursor-pointer">
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="p-5 overflow-y-auto space-y-4 text-xs">
          {loading ? (
            <div className="py-12 text-center text-[#6e5543]">{t('Đang tải chi tiết Đơn Đặt Hàng...', 'Loading Purchase Order details...')}</div>
          ) : (
            <>
              {/* Sample PO Mode Toggle Banner */}
              <div className={`rounded-xl border p-3 flex flex-wrap items-center justify-between gap-2 ${
                form.is_sample ? 'bg-fuchsia-50 border-fuchsia-300' : 'bg-[#FAF7F2] border-[#E6DDD1]'
              }`}>
                <label className="flex items-center gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(form.is_sample)}
                    onChange={e => setForm((prev: any) => ({ ...prev, is_sample: e.target.checked }))}
                    className="w-4 h-4 accent-fuchsia-700"
                  />
                  <div>
                    <div className="font-bold text-[#3B281A] flex items-center gap-1.5">
                      <FlaskConical className="w-3.5 h-3.5 text-fuchsia-700" />
                      {t('Đặt hàng mẫu / Hàng trưng bày & mẫu thử cho khách (Sample PO)', 'Sample Order / Display & Customer Testing (Sample PO)')}
                    </div>
                    <div className="text-[11px] text-[#6e5543]">
                      {form.is_sample
                        ? t('Đang bật chế độ Hàng Mẫu: Vẫn theo dõi trên PO Tracking & Delivery Calendar, KHÔNG tạo đợt thanh toán trong Payment Tracking.', 'Sample mode ON: Tracked in PO Tracking & Delivery Calendar, EXCLUDED from Payment Tracking.')
                        : t('Tích chọn nếu đây là đơn đặt hàng mẫu trưng bày/mẫu thử (không theo dõi công nợ Payment Tracking).', 'Check this if ordering display/testing samples (excluded from Payment Tracking).')}
                    </div>
                  </div>
                </label>
                {form.is_sample && (
                  <span className="px-2.5 py-1 rounded-full bg-fuchsia-700 text-white text-[10px] font-bold">
                    {t('Không tạo công nợ Payment', 'Excluded from Payment Tracking')}
                  </span>
                )}
              </div>

              {/* Row 1: PO Header */}
              <div className="grid grid-cols-2 sm:grid-cols-6 gap-2.5 bg-[#FAF7F2] p-3.5 rounded-xl border border-[#E6DDD1]">
                <label>
                  <span className="text-[10px] font-semibold text-[#6e5543]">{t('Loại PO', 'PO Type')}</span>
                  <select
                    value={form.po_category}
                    onChange={e => {
                      const cat = e.target.value as 'FACTORY' | 'TRADING';
                      setForm((prev: any) => ({ ...prev, po_category: cat }));
                    }}
                    className="w-full mt-1 px-2 py-1.5 rounded-lg border border-[#D6BCA5] bg-white font-bold"
                  >
                    <option value="FACTORY">FACTORY (SX)</option>
                    <option value="TRADING">TRADING</option>
                  </select>
                </label>
                <label>
                  <span className="text-[10px] font-semibold text-[#6e5543]">{t('Mã PO Nội bộ (BN-...)', 'Internal PO No.')}</span>
                  <input
                    required
                    value={form.po_no}
                    onChange={e => setForm({ ...form, po_no: e.target.value })}
                    placeholder="BN261226"
                    className="w-full mt-1 px-2 py-1.5 rounded-lg border border-[#D6BCA5] font-mono font-bold bg-white"
                  />
                </label>
                <label>
                  <span className="text-[10px] font-semibold text-[#6e5543]">{t('Ngày lập PO', 'PO Date')}</span>
                  <input
                    type="date"
                    value={form.po_date}
                    onChange={e => setForm({ ...form, po_date: e.target.value })}
                    className="w-full mt-1 px-2 py-1.5 rounded-lg border border-[#D6BCA5] bg-white"
                  />
                </label>
                <label>
                  <span className="text-[10px] font-semibold text-[#6e5543]">{t('Số Hợp đồng', 'Contract No.')}</span>
                  <input
                    value={form.contract_no}
                    onChange={e => setForm({ ...form, contract_no: e.target.value })}
                    placeholder="HĐ tự điền theo NCC"
                    className="w-full mt-1 px-2 py-1.5 rounded-lg border border-[#D6BCA5] bg-white"
                  />
                </label>
                <label>
                  <span className="text-[10px] font-semibold text-[#6e5543]">{t('Trạng thái duyệt', 'Approval')}</span>
                  <select
                    value={form.approval_status || 'Pending'}
                    onChange={e => setForm({ ...form, approval_status: e.target.value })}
                    className="w-full mt-1 px-2 py-1.5 rounded-lg border border-[#D6BCA5] bg-white font-semibold"
                  >
                    {['Pending', 'Approved', 'Rejected'].map(st => (
                      <option key={st} value={st}>{st}</option>
                    ))}
                  </select>
                </label>
                <label>
                  <span className="text-[10px] font-semibold text-[#6e5543]">{t('Trạng thái giao', 'Delivery Status')}</span>
                  <select
                    value={form.status}
                    onChange={e => setForm({ ...form, status: e.target.value })}
                    className="w-full mt-1 px-2 py-1.5 rounded-lg border border-[#D6BCA5] bg-white font-semibold"
                  >
                    {['Draft', 'Sent', 'Confirmed', 'Inspecting', 'Delivered', 'Completed', 'Cancelled'].map(st => (
                      <option key={st} value={st}>{st}</option>
                    ))}
                  </select>
                </label>
              </div>

              {/* Row 2: Vendor Details (Supplier Code auto-fill) */}
              <div className="border border-[#E6DDD1] rounded-xl p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-bold text-[#3B281A]">
                    {t('1. Nhà Cung Cấp (Nhập Supplier Code hoặc chọn NCC để tự điền thông tin & Payment Term)', '1. Supplier Info (Enter Supplier Code or pick to auto-fill & Payment Term)')}
                  </div>
                  <select
                    value={form.supplier_code || ''}
                    onChange={e => {
                      const pt = partners.find(x => x.code === e.target.value);
                      if (pt) applyPartner(pt);
                    }}
                    className="px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-[#FAF7F2] text-xs font-semibold text-[#3B281A] max-w-xs"
                  >
                    <option value="">{t('-- Chọn nhanh NCC từ Supplier Directory --', '-- Quick-select from Supplier Directory --')}</option>
                    {partners.map(p => (
                      <option key={p.code} value={p.code}>
                        {p.code} · {p.name} {p.payment_term_code ? `[${p.payment_term_code}]` : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                  <label>
                    <span className="text-[10px] text-[#6e5543] font-semibold">{t('Mã NCC (Supplier Code)', 'Supplier Code')}</span>
                    <input
                      value={form.supplier_code || ''}
                      onChange={e => onSupplierCodeChange(e.target.value)}
                      placeholder="VD: 100793"
                      className="w-full mt-0.5 px-2.5 py-1.5 rounded border border-[#D6BCA5] font-mono font-bold bg-[#FFFDF9]"
                    />
                  </label>
                  <label>
                    <span className="text-[10px] text-[#6e5543] font-semibold">{t('Tên thương hiệu NCC *', 'Supplier Brand Name *')}</span>
                    <input
                      required
                      value={form.supplier_name}
                      onChange={e => setForm({ ...form, supplier_name: e.target.value })}
                      placeholder={t('VD: HIỂU ĐỨC', 'e.g. HIEU DUC')}
                      className="w-full mt-0.5 px-2.5 py-1.5 rounded border border-[#D6BCA5] font-bold"
                    />
                  </label>
                  <label className="sm:col-span-2">
                    <span className="text-[10px] text-[#6e5543] font-semibold">{t('Tên pháp lý (Hợp đồng / VAT)', 'Legal Entity Name')}</span>
                    <input
                      value={form.vendor_legal_name}
                      onChange={e => setForm({ ...form, vendor_legal_name: e.target.value })}
                      className="w-full mt-0.5 px-2.5 py-1.5 rounded border border-[#D6BCA5]"
                    />
                  </label>
                  <label>
                    <span className="text-[10px] text-[#6e5543] font-semibold">{t('Mã số thuế (MST)', 'Tax Code')}</span>
                    <input
                      value={form.vendor_tax_code}
                      onChange={e => setForm({ ...form, vendor_tax_code: e.target.value })}
                      className="w-full mt-0.5 px-2.5 py-1.5 rounded border border-[#D6BCA5] font-mono"
                    />
                  </label>
                  <label>
                    <span className="text-[10px] text-[#6e5543] font-semibold">{t('Số tài khoản (STK)', 'Bank Account')}</span>
                    <input
                      value={form.vendor_bank_account}
                      onChange={e => setForm({ ...form, vendor_bank_account: e.target.value })}
                      className="w-full mt-0.5 px-2.5 py-1.5 rounded border border-[#D6BCA5] font-mono"
                    />
                  </label>
                  <label className="sm:col-span-2">
                    <span className="text-[10px] text-[#6e5543] font-semibold">{t('Ngân hàng & Chi nhánh', 'Bank & Branch')}</span>
                    <input
                      value={form.vendor_bank_name}
                      onChange={e => setForm({ ...form, vendor_bank_name: e.target.value })}
                      className="w-full mt-0.5 px-2.5 py-1.5 rounded border border-[#D6BCA5]"
                    />
                  </label>
                  <label className="sm:col-span-3">
                    <span className="text-[10px] text-[#6e5543] font-semibold">{t('Địa chỉ NCC', 'Supplier Address')}</span>
                    <input
                      value={form.vendor_address}
                      onChange={e => setForm({ ...form, vendor_address: e.target.value })}
                      className="w-full mt-0.5 px-2.5 py-1.5 rounded border border-[#D6BCA5]"
                    />
                  </label>
                  <label>
                    <span className="text-[10px] text-[#6e5543] font-semibold">{t('Email / SĐT NCC', 'Contact')}</span>
                    <input
                      value={form.vendor_contact}
                      onChange={e => setForm({ ...form, vendor_contact: e.target.value })}
                      className="w-full mt-0.5 px-2.5 py-1.5 rounded border border-[#D6BCA5]"
                    />
                  </label>
                </div>
              </div>

              {/* Row 3: Delivery Schedule & Cloud System Codes */}
              <div className="border border-[#E6DDD1] rounded-xl p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-[#3B281A]">
                    {t('2. Lịch Giao Nhận (Delivery Calendar) & Mã Đối Chiếu Hệ Thống Cloud', '2. Delivery Schedule & Cloud System References')}
                  </span>
                  <div className="flex gap-1">
                    {(['3001', '9005', '1001'] as const).map(wh => (
                      <button
                        key={wh}
                        type="button"
                        onClick={() => setForm({ ...form, ship_to_warehouse: wh, ship_to_address: WAREHOUSE_ADDR[wh] })}
                        className={`px-2 py-0.5 rounded text-[10px] font-bold cursor-pointer ${
                          form.ship_to_warehouse === wh ? 'bg-[#3B281A] text-white' : 'bg-[#EFE7DC] text-[#3B281A]'
                        }`}
                      >
                        {t('Kho', 'WH')} {wh}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <label>
                    <span className="text-[10px] font-semibold text-[#6e5543]">{t('Ngày giao yêu cầu (Req. Delivery)', 'Requested Delivery')}</span>
                    <input
                      type="date"
                      value={form.requested_delivery_date || ''}
                      onChange={e => setForm({ ...form, requested_delivery_date: e.target.value })}
                      className="w-full mt-0.5 px-2 py-1.5 rounded border border-[#D6BCA5]"
                    />
                  </label>
                  <label>
                    <span className="text-[10px] font-semibold text-[#6e5543]">{t('Ngày NCC xác nhận (Confirmed)', 'Confirmed Delivery')}</span>
                    <input
                      type="date"
                      value={form.confirmed_delivery_date || ''}
                      onChange={e => setForm({ ...form, confirmed_delivery_date: e.target.value, delivery_schedule: e.target.value })}
                      className="w-full mt-0.5 px-2 py-1.5 rounded border border-[#D6BCA5]"
                    />
                  </label>
                  <label>
                    <span className="text-[10px] font-semibold text-[#6e5543]">{t('Ngày QC Final Inspection', 'QC Final Inspection Date')}</span>
                    <input
                      type="date"
                      value={form.final_inspection_date || ''}
                      onChange={e => setForm({ ...form, final_inspection_date: e.target.value })}
                      className="w-full mt-0.5 px-2 py-1.5 rounded border border-[#D6BCA5]"
                    />
                  </label>
                  <label>
                    <span className="text-[10px] font-semibold text-emerald-800">{t('Ngày thực nhận (Actual Delivery)', 'Actual Delivery Date')}</span>
                    <input
                      type="date"
                      value={form.actual_delivery_date || ''}
                      onChange={e => setForm({ ...form, actual_delivery_date: e.target.value })}
                      className="w-full mt-0.5 px-2 py-1.5 rounded border border-emerald-400 bg-emerald-50/40 font-semibold"
                    />
                  </label>

                  <label>
                    <span className="text-[10px] font-semibold text-[#224B85]">{t('Mã PO Cloud (PO thực nhập)', 'PO Cloud No.')}</span>
                    <input
                      value={form.po_cloud_no || ''}
                      onChange={e => setForm({ ...form, po_cloud_no: e.target.value })}
                      placeholder="VD: 202612150001"
                      className="w-full mt-0.5 px-2 py-1.5 rounded border border-blue-300 bg-blue-50/30 font-mono font-bold"
                    />
                  </label>
                  <label>
                    <span className="text-[10px] font-semibold text-[#224B85]">{t('Số Purchase Slip (Cloud)', 'Purchase Slip No.')}</span>
                    <input
                      value={form.purchase_slip_no || ''}
                      onChange={e => setForm({ ...form, purchase_slip_no: e.target.value })}
                      placeholder="VD: 202612180005"
                      className="w-full mt-0.5 px-2 py-1.5 rounded border border-blue-300 bg-blue-50/30 font-mono"
                    />
                  </label>
                  <label>
                    <span className="text-[10px] font-semibold text-[#6e5543]">{t('Số Hóa Đơn VAT (Invoice No.)', 'VAT Invoice No.')}</span>
                    <input
                      value={form.invoice_no || ''}
                      onChange={e => setForm({ ...form, invoice_no: e.target.value })}
                      placeholder="VD: 00001234"
                      className="w-full mt-0.5 px-2 py-1.5 rounded border border-[#D6BCA5] font-mono"
                    />
                  </label>
                  <label>
                    <span className="text-[10px] font-semibold text-[#6e5543]">{t('Mô tả ngắn đơn hàng', 'Order Description')}</span>
                    <input
                      value={form.description || ''}
                      onChange={e => setForm({ ...form, description: e.target.value })}
                      placeholder="VD: Restock T12 / Hàng mẫu..."
                      className="w-full mt-0.5 px-2 py-1.5 rounded border border-[#D6BCA5]"
                    />
                  </label>
                </div>
              </div>

              {/* Row 4: Items (Master Data lookup + Discount % + VAT %) */}
              <div className="border border-[#E6DDD1] rounded-xl p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-bold text-[#3B281A]">
                    {t('3. Chi tiết sản phẩm (PO Detail — liên kết Master Data, tự điền Tên SP & Giá vốn)', '3. PO Detail Line Items (Master Data linked)')}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(!(form.items || []).some((it: any) => Number(it.discount_pct || 0) > 0) ||
                      !(form.items || []).some((it: any) => Number(it.additional_rebate_pct || 0) > 0)) && (
                      <button
                        type="button"
                        onClick={() => setShowExtraDiscountCols(s => !s)}
                        className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                          showExtraDiscountCols
                            ? 'border-fuchsia-300 bg-fuchsia-50 text-fuchsia-900'
                            : 'border-[#D6BCA5] bg-white text-[#6e5543] hover:bg-[#FAF7F2]'
                        }`}
                      >
                        {showExtraDiscountCols
                          ? t('Ẩn cột chiết khấu trống', 'Hide empty discount cols')
                          : t('+ Hiện cột Chiết khấu / Additional Rebate', '+ Show Discount / Additional Rebate')}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={addEmptyLine}
                      className="px-2.5 py-1 rounded-lg border border-[#D6BCA5] text-[11px] font-semibold hover:bg-[#FAF7F2] flex items-center gap-1 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" /> {t('Thêm dòng nhập tay', 'Add manual row')}
                    </button>
                  </div>
                </div>

                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[#6e5543] absolute left-3 top-2.5" />
                  <input
                    value={skuSearch}
                    onChange={e => searchSku(e.target.value)}
                    placeholder={t('Nhập Barcode hoặc Tên SP để thêm nhanh từ Master Data (tự điền Giá nhập)...', 'Search Barcode or Product Name from Master Data (auto-fills cost price)...')}
                    className="w-full pl-9 pr-3 py-2 rounded-lg border border-[#D6BCA5] outline-none"
                  />
                  {skuResults.length > 0 && (
                    <div className="absolute left-0 right-0 mt-1 bg-white border border-[#3B281A] rounded-lg shadow-xl z-20 max-h-52 overflow-y-auto divide-y divide-[#F0E8DE]">
                      {skuResults.map(p => (
                        <button
                          key={p.barcode}
                          type="button"
                          onClick={() => addSkuLine(p)}
                          className="w-full text-left px-3 py-2 hover:bg-[#FAF7F2] flex items-center justify-between cursor-pointer"
                        >
                          <div>
                            <div className="font-bold text-[#3B281A]">{pName(p.barcode, p.name_vn, p.name_en)}</div>
                            <div className="font-mono text-[10px] text-[#6e5543]">
                              {p.barcode} • {p.product_type || '—'} • {t('NCC:', 'Sup:')} {p.supplier_name || '—'}
                            </div>
                          </div>
                          <div className="text-right shrink-0">
                            <span className="font-bold text-[#224B85]">{fmtVnd(p.cost_price)}</span>
                            <div className="flex items-center justify-end gap-1 mt-0.5">
                              {Number(p.discount_included_pct) > 0 && (
                                <span className="px-1.5 py-0.5 rounded bg-sky-50 border border-sky-200 text-sky-900 text-[9px] font-bold">
                                  CK -{p.discount_included_pct}%
                                </span>
                              )}
                              {Number(p.additional_rebate_pct) > 0 && (
                                <span className="px-1.5 py-0.5 rounded bg-fuchsia-50 border border-fuchsia-200 text-fuchsia-900 text-[9px] font-bold">
                                  Rebate -{p.additional_rebate_pct}%
                                </span>
                              )}
                            </div>
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {(() => {
                  const moqViolations = (form.items || []).filter((it: any) => {
                    const m = moqMap[String(it.barcode || '').trim()] || 0;
                    return m > 0 && (Number(it.qty) || 0) < m;
                  });
                  if (!moqViolations.length) return null;
                  return (
                    <div className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 flex items-start gap-2 text-xs text-amber-900">
                      <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                      <div>
                        <strong>{t(`Cảnh báo MOQ (${moqViolations.length} sản phẩm dưới mức đặt tối thiểu):`, `MOQ Warning (${moqViolations.length} items below Minimum Order Quantity):`)}</strong>{' '}
                        {moqViolations.map((it: any) => `${it.barcode} (${it.qty} < MOQ ${moqMap[String(it.barcode || '').trim()]})`).join(' · ')}
                      </div>
                    </div>
                  );
                })()}

                {(() => {
                  const hasAnyDisc = (form.items || []).some((it: any) => Number(it.discount_pct || 0) > 0);
                  const hasAnyReb = (form.items || []).some((it: any) => Number(it.additional_rebate_pct || 0) > 0);
                  const showDiscCol = showExtraDiscountCols || hasAnyDisc;
                  const showRebCol = showExtraDiscountCols || hasAnyReb;
                  const showNetCol = showDiscCol || showRebCol;
                  return (
                <div className="overflow-x-auto border border-[#E6DDD1] rounded-lg">
                  <table className="w-full text-left">
                    <thead className="bg-amber-100/70 text-[11px] text-[#3B281A]">
                      <tr>
                        <th className="p-2">{t('Mã Barcode', 'Barcode')}</th>
                        <th className="p-2">{t('Tên sản phẩm', 'Product Name')}</th>
                        <th className="p-2 w-16 text-center">{t('Đơn vị tính', 'Unit')}</th>
                        <th className="p-2 w-24 text-center">{t('Số lượng / MOQ', 'Quantity / MOQ')}</th>
                        <th className="p-2 w-24 text-right">{t('Đơn giá gốc', 'Unit Price')}</th>
                        {showDiscCol && <th className="p-2 w-20 text-center text-sky-900">{t('Chiết khấu cơ bản (%)', 'Discount Included (%)')}</th>}
                        {showRebCol && <th className="p-2 w-20 text-center text-fuchsia-900">{t('Chiết khấu bổ sung (%)', 'Additional Rebate (%)')}</th>}
                        {showNetCol && <th className="p-2 w-24 text-right">{t('Giá nhập trước VAT', 'Purchase Price (Before VAT)')}</th>}
                        <th className="p-2 w-16 text-center">{t('Thuế VAT (%)', 'VAT (%)')}</th>
                        <th className="p-2 w-28 text-right">{t('Thành tiền', 'Line Total')}</th>
                        <th className="p-2 w-8"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F0E8DE]">
                      {form.items.map((it: any, idx: number) => {
                        const c = calcLine(it, defaultVat);
                        const itemMoq = moqMap[String(it.barcode || '').trim()] || 0;
                        const belowMoq = itemMoq > 0 && (Number(it.qty) || 0) < itemMoq;
                        return (
                          <tr key={idx} className={belowMoq ? 'bg-amber-50/60' : ''}>
                            <td className="p-1.5">
                              <input
                                value={it.barcode}
                                onChange={e => updateLine(idx, { barcode: e.target.value })}
                                onBlur={e => { if (!it.product_name || !Number(it.unit_price)) lookupBarcodeInline(idx, e.target.value); }}
                                placeholder="Barcode"
                                className="w-28 px-1.5 py-1 rounded border border-[#D6BCA5] font-mono text-[11px]"
                              />
                            </td>
                            <td className="p-1.5 min-w-[170px]">
                              <input
                                value={it.product_name}
                                onChange={e => updateLine(idx, { product_name: e.target.value })}
                                className="w-full px-1.5 py-1 rounded border border-[#D6BCA5] font-semibold"
                              />
                            </td>
                            <td className="p-1.5">
                              <input
                                value={it.unit}
                                onChange={e => updateLine(idx, { unit: e.target.value })}
                                className="w-14 px-1 py-1 rounded border border-[#D6BCA5] text-center"
                              />
                            </td>
                            <td className="p-1.5 text-center">
                              <NumberInput
                                min={1}
                                format={false}
                                value={it.qty}
                                onChange={v => updateLine(idx, { qty: Math.max(1, v || 1) })}
                                className={`w-16 px-1 py-1 rounded border text-center font-bold ${belowMoq ? 'border-amber-500 bg-amber-100/70 text-amber-950' : 'border-[#D6BCA5]'}`}
                              />
                              {itemMoq > 0 && (
                                <div className={`text-[10px] mt-0.5 font-semibold ${belowMoq ? 'text-amber-800' : 'text-emerald-700'}`}>
                                  {belowMoq ? `⚠ MOQ ≥ ${itemMoq}` : `MOQ: ${itemMoq}`}
                                </div>
                              )}
                            </td>
                            <td className="p-1.5">
                              <NumberInput
                                min={0}
                                value={it.unit_price}
                                onChange={v => updateLine(idx, { unit_price: Math.max(0, v) })}
                                className="w-24 px-1.5 py-1 rounded border border-[#D6BCA5] text-right font-mono font-semibold"
                              />
                            </td>
                            {showDiscCol && (
                              <td className="p-1.5 text-center">
                                <NumberInput
                                  allowDecimal
                                  min={0}
                                  max={100}
                                  format={false}
                                  value={it.discount_pct || 0}
                                  onChange={v => updateLine(idx, { discount_pct: Math.max(0, Math.min(100, v)) })}
                                  className="w-14 px-1 py-1 rounded border border-sky-300 bg-sky-50/40 text-center font-mono font-semibold text-sky-900"
                                />
                              </td>
                            )}
                            {showRebCol && (
                              <td className="p-1.5 text-center">
                                <NumberInput
                                  allowDecimal
                                  min={0}
                                  max={100}
                                  format={false}
                                  value={it.additional_rebate_pct || 0}
                                  onChange={v => updateLine(idx, { additional_rebate_pct: Math.max(0, Math.min(100, v)) })}
                                  className="w-14 px-1 py-1 rounded border border-fuchsia-300 bg-fuchsia-50/40 text-center font-mono font-semibold text-fuchsia-900"
                                />
                              </td>
                            )}
                            {showNetCol && (
                              <td className="p-1.5 text-right font-mono text-[11px] font-bold text-[#3B281A]">
                                {fmtVnd(c.afterDisc)}
                              </td>
                            )}
                            <td className="p-1.5">
                              <NumberInput
                                min={0}
                                max={20}
                                format={false}
                                value={it.vat_rate ?? defaultVat}
                                onChange={v => updateLine(idx, { vat_rate: Math.max(0, v) })}
                                className="w-12 px-1 py-1 rounded border border-[#D6BCA5] text-center font-mono"
                              />
                            </td>
                            <td className="p-1.5 text-right font-mono font-bold text-[#3B281A]">
                              {fmtVnd(c.lineTotal)}
                            </td>
                            <td className="p-1.5 text-center">
                              <button type="button" onClick={() => removeLine(idx)} className="text-red-700 p-1 cursor-pointer">
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                  );
                })()}
              </div>

              {/* Row 5: Payment Term & Totals */}
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 bg-[#FAF7F2] p-4 rounded-xl border border-[#E6DDD1]">
                <div className="sm:col-span-7 space-y-2.5">
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    <label>
                      <span className="text-[10px] font-semibold text-[#6e5543]">{t('Mã Payment Term (HĐ)', 'Payment Term Code')}</span>
                      <select
                        value={form.payment_term_code || ''}
                        onChange={e => applyPaymentTerm(e.target.value)}
                        className="w-full mt-0.5 px-2 py-1.5 rounded border border-[#D6BCA5] bg-white font-bold text-[#224B85]"
                      >
                        <option value="">{t('-- Chọn mã Term --', '-- Select Term --')}</option>
                        {paymentTerms.map(pt => (
                          <option key={pt.code} value={pt.code}>
                            {pt.code} ({pt.payment_type})
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      <span className="text-[10px] font-semibold text-[#6e5543]">{t('VAT mặc định (%)', 'Default VAT (%)')}</span>
                      <select
                        value={form.vat_rate}
                        onChange={e => setForm({ ...form, vat_rate: Number(e.target.value) })}
                        className="w-full mt-0.5 px-2 py-1.5 rounded border border-[#D6BCA5] bg-white font-bold"
                      >
                        <option value={8}>8% VAT</option>
                        <option value={10}>10% VAT</option>
                        <option value={0}>{t('0% (Không VAT)', '0% (No VAT)')}</option>
                      </select>
                    </label>
                    <label>
                      <span className="text-[10px] font-semibold text-[#6e5543]">{t('Chế độ TT dự phòng', 'Fallback Mode')}</span>
                      <select
                        value={form.payment_mode}
                        onChange={e => {
                          const m = e.target.value;
                          setForm({ ...form, payment_mode: m, deposit_pct: m === '50_50' ? 50 : m === 'CUSTOM' ? 30 : 0 });
                        }}
                        className="w-full mt-0.5 px-2 py-1.5 rounded border border-[#D6BCA5] bg-white font-semibold"
                      >
                        <option value="50_50">50/50 (2 Đợt)</option>
                        <option value="100_NET30">100% Net 30</option>
                        <option value="100_COD">100% COD</option>
                        <option value="CUSTOM">{t('Tùy chỉnh %', 'Custom %')}</option>
                      </select>
                    </label>
                  </div>

                  {activeTerm && (() => {
                    const supDefaultTerm = partners.find(p => String(p.code || '') === String(form.supplier_code || ''))?.payment_term_code || '';
                    const isOverridden = Boolean(supDefaultTerm && supDefaultTerm !== activeTerm.code);
                    const isTwoTimes = activeTerm.payment_type === '2 TIMES' && Number(activeTerm.p2_pct) > 0;
                    return (
                      <div className={`rounded-lg border p-2.5 text-[11px] space-y-1.5 ${isOverridden ? 'bg-amber-50/80 border-amber-300 text-amber-950' : 'bg-blue-50/70 border-blue-200 text-[#1E3A5F]'}`}>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="font-bold">
                            {isOverridden
                              ? t(`Điều khoản áp dụng riêng cho PO này: ${activeTerm.code} (HĐ gốc NCC: ${supDefaultTerm})`, `PO-Specific Override: ${activeTerm.code} (Supplier Default: ${supDefaultTerm})`)
                              : t(`Điều khoản thanh toán theo HĐ: ${activeTerm.code}`, `Contract Payment Schedule: ${activeTerm.code}`)}
                          </div>
                          {isTwoTimes && (
                            <button
                              type="button"
                              onClick={() => applyPaymentTerm('1 TIME')}
                              className="px-2 py-0.5 rounded-md bg-[#3B281A] hover:bg-[#523926] text-white text-[10px] font-bold cursor-pointer"
                            >
                              {t('Đổi PO này → 100% sau giao', 'Override PO → 100% on Delivery')}
                            </button>
                          )}
                          {isOverridden && (
                            <button
                              type="button"
                              onClick={() => applyPaymentTerm(supDefaultTerm)}
                              className="px-2 py-0.5 rounded-md bg-white border border-amber-400 text-amber-900 hover:bg-amber-100 text-[10px] font-bold cursor-pointer"
                            >
                              {t(`Khôi phục mặc định (${supDefaultTerm})`, `Reset to Default (${supDefaultTerm})`)}
                            </button>
                          )}
                        </div>
                        {activeTerm.p1_vn && <div>• <strong>{t('Đợt 1', 'Tranche 1')} ({activeTerm.p1_pct}%):</strong> {activeTerm.p1_vn}</div>}
                        {activeTerm.p2_vn && <div>• <strong>{t('Đợt 2', 'Tranche 2')} ({activeTerm.p2_pct}%):</strong> {activeTerm.p2_vn}</div>}
                      </div>
                    );
                  })()}

                  <label className="block">
                    <span className="text-[10px] font-semibold text-[#6e5543]">{t('Ghi chú trên PO', 'PO Notes')}</span>
                    <input
                      value={form.notes || ''}
                      onChange={e => setForm({ ...form, notes: e.target.value })}
                      placeholder={t('VD: Kiểm hàng trước xuất 1-2 ngày, đổi quy cách đóng gói...', 'e.g. Inspect 1-2 days before dispatch...')}
                      className="w-full mt-0.5 px-2.5 py-1.5 rounded border border-[#D6BCA5] bg-white"
                    />
                  </label>
                  {isEdit && (
                    <label className="flex items-center gap-2 font-semibold text-[#3B281A] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={bumpRevision}
                        onChange={e => setBumpRevision(e.target.checked)}
                        className="accent-[#3B281A]"
                      />
                      {t(`Tăng phiên bản điều chỉnh PO (Rev v${(Number(form.revision_no) || 1) + 1})`, `Bump PO Revision (Rev v${(Number(form.revision_no) || 1) + 1})`)}
                    </label>
                  )}
                </div>

                <div className="sm:col-span-5 bg-white rounded-xl border border-[#D6BCA5] p-3.5 space-y-1.5">
                  <div className="flex justify-between"><span>{t('Tổng trước thuế:', 'Subtotal:')}</span><strong className="font-mono">{fmtVnd(totals.sub)}</strong></div>
                  <div className="flex justify-between text-[#9A2B26]"><span>{t('Thuế VAT:', 'VAT:')}</span><strong className="font-mono">{fmtVnd(totals.vat)}</strong></div>
                  <div className="flex justify-between text-sm font-extrabold text-[#3B281A] pt-1 border-t border-[#EFE7DC]">
                    <span>{t('Tổng sau VAT:', 'Total incl. VAT:')}</span><span className="font-mono">{fmtVnd(totals.grand)}</span>
                  </div>
                  {form.is_sample ? (
                    <div className="text-[11px] text-fuchsia-800 font-semibold pt-1">
                      {t('Đơn Hàng Mẫu: Không đẩy sang Payment Tracking.', 'Sample PO: Excluded from Payment Tracking.')}
                    </div>
                  ) : totals.depositAmount > 0 ? (
                    <div className="text-[11px] text-[#6e5543] pt-1 space-y-0.5">
                      <div className="flex justify-between"><span>• {t('Đợt 1', '1st Payment')} ({totals.effectiveDepPct}%):</span><strong className="font-mono">{fmtVnd(totals.depositAmount)}</strong></div>
                      <div className="flex justify-between"><span>• {t('Đợt 2', '2nd Payment')} ({100 - totals.effectiveDepPct}%):</span><strong className="font-mono">{fmtVnd(totals.balanceAmount)}</strong></div>
                    </div>
                  ) : (
                    <div className="text-[11px] text-[#6e5543] pt-1">
                      {t('Thanh toán 1 đợt (100%):', 'Single Payment (100%):')} <strong className="font-mono">{fmtVnd(totals.balanceAmount)}</strong>
                    </div>
                  )}
                </div>
              </div>
            </>
          )}
        </div>

        <div className="px-5 py-3 bg-[#F8F4EC] border-t border-[#E6DDD1] flex justify-end gap-2">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-lg border border-[#D6BCA5] bg-white text-xs cursor-pointer">
            {t('Hủy', 'Cancel')}
          </button>
          <button
            type="submit"
            disabled={saving || loading}
            className="px-5 py-2 rounded-lg bg-[#3B281A] text-white text-xs font-semibold flex items-center gap-1.5 hover:bg-[#563C28] cursor-pointer disabled:opacity-60"
          >
            <Save className="w-3.5 h-3.5" />
            {saving
              ? t('Đang lưu...', 'Saving...')
              : isEdit
                ? t('Lưu PO Detail', 'Save PO Detail')
                : form.is_sample
                  ? t('Tạo Đơn Hàng Mẫu (Sample PO)', 'Create Sample PO')
                  : t('Tạo PO & Lưu vào PO Tracking', 'Create PO & Save to Tracking')}
          </button>
        </div>
      </form>
    </div>
  );
}
