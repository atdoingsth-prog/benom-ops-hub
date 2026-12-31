import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle, ArrowLeft, CheckCircle2, FileText, Package, Search, ShieldCheck, User, Wrench, X
} from 'lucide-react';
import { apiGet, apiSend, fmtVnd } from '../api';
import { useI18n } from '../i18n';
import NumberInput from './NumberInput';

interface Props {
  initialInvoiceNo?: string;
  initialManualData?: {
    invoice_no?: string;
    customer_name?: string;
    customer_phone?: string;
    address?: string;
    barcode?: string;
    product_name?: string;
    is_in_warranty?: boolean;
  } | null;
  onClose: () => void;
  onCreated: (ticket: any) => void;
  onToast: (msg: string, tone?: 'ok' | 'err') => void;
}

interface InvoiceItemRow {
  barcode: string;
  product_name: string;
  qty: number;
  unit_price: number;
  line_total: number;
}

const CHANNEL_OPTIONS = ['Zalo OA', 'Hotline', 'Store 3001', 'Pop-up 1001', 'Facebook / IG', 'Website'];

export default function WarrantyTicketCreateModal({
  initialInvoiceNo,
  initialManualData,
  onClose,
  onCreated,
  onToast,
}: Props) {
  const { t, pName } = useI18n();

  const [manualMode, setManualMode] = useState(Boolean(initialManualData && !initialInvoiceNo));
  const [invoiceQuery, setInvoiceQuery] = useState(initialInvoiceNo || initialManualData?.invoice_no || '');
  const [loadingInvoice, setLoadingInvoice] = useState(false);
  const [invoiceError, setInvoiceError] = useState('');
  const [invoiceDetail, setInvoiceDetail] = useState<any>(null);
  const [fallbackMatches, setFallbackMatches] = useState<any[]>([]);

  // Step 2: selected product for warranty
  const [selectedItem, setSelectedItem] = useState<InvoiceItemRow | null>(null);
  const [createdTickets, setCreatedTickets] = useState<Array<{ ticket_no: string; product_name: string; barcode: string }>>([]);
  const [submitting, setSubmitting] = useState(false);

  const [form, setForm] = useState({
    invoice_no: initialInvoiceNo || initialManualData?.invoice_no || '',
    customer_name: initialManualData?.customer_name || '',
    customer_phone: initialManualData?.customer_phone || '',
    address: initialManualData?.address || '',
    barcode: initialManualData?.barcode || '',
    product_name: initialManualData?.product_name || '',
    channel: 'Zalo OA',
    service_level: 'C1' as 'C1' | 'C2' | 'C3',
    is_in_warranty: initialManualData?.is_in_warranty ?? true,
    ktv_assigned: 'Trần Anh Tuyến',
    issue_desc: '',
    fee_service: 0,
    fee_parts: 0,
    fee_ship: 0,
  });

  const fetchInvoiceDetail = async (rawSlipNo: string) => {
    const q = rawSlipNo.trim();
    if (!q) return;
    setLoadingInvoice(true);
    setInvoiceError('');
    setFallbackMatches([]);
    setSelectedItem(null);
    try {
      const detail = await apiGet(`/api/delivery-tracking/${encodeURIComponent(q)}/detail`);
      const hasAnyData = Boolean(
        detail?.pos || detail?.order || detail?.tracking ||
        (Array.isArray(detail?.line_items) && detail.line_items.length > 0) ||
        (Array.isArray(detail?.order_items) && detail.order_items.length > 0)
      );
      if (hasAnyData) {
        setInvoiceDetail(detail);
        setManualMode(false);
        const custName = detail.member?.full_name || detail.order?.customer_name || detail.tracking?.customer_name || '';
        const custPhone = detail.member?.phone || detail.order?.customer_phone || detail.tracking?.customer_phone || '';
        const custAddr = detail.order?.address || detail.member?.address || '';
        setForm(prev => ({
          ...prev,
          invoice_no: detail.slip_no || q,
          customer_name: custName,
          customer_phone: custPhone,
          address: custAddr,
        }));
        return;
      }
      // Fallback: search by phone / partial invoice / customer name
      const matches = await apiGet(`/api/warranty/lookup?q=${encodeURIComponent(q)}`);
      if (Array.isArray(matches) && matches.length > 0) {
        setInvoiceDetail(null);
        setFallbackMatches(matches.slice(0, 10));
      } else {
        setInvoiceDetail(null);
        setInvoiceError(t(
          `Không tìm thấy hóa đơn "${q}" trên POS / Operations. Bạn có thể chuyển sang "Nhập thủ công".`,
          `No POS / Operations invoice found for "${q}". You can switch to "Manual Entry".`
        ));
      }
    } catch (err: any) {
      setInvoiceDetail(null);
      setInvoiceError(err?.message || t('Lỗi tra cứu hóa đơn', 'Failed to lookup invoice'));
    } finally {
      setLoadingInvoice(false);
    }
  };

  useEffect(() => {
    if (initialInvoiceNo && initialInvoiceNo.trim()) {
      fetchInvoiceDetail(initialInvoiceNo);
    }
  }, [initialInvoiceNo]);

  // Normalize line items from POS receipts (preferred) or Operations order_items
  const invoiceItems = useMemo<InvoiceItemRow[]>(() => {
    if (!invoiceDetail) return [];
    const posLines = Array.isArray(invoiceDetail.line_items) ? invoiceDetail.line_items : [];
    if (posLines.length > 0) {
      return posLines
        .filter((it: any) => !String(it.product_name || it.item_name || '').toLowerCase().includes('phí giao') && !String(it.barcode || '').startsWith('999'))
        .map((it: any) => ({
          barcode: String(it.barcode || ''),
          product_name: String(it.product_name || it.item_name || it.barcode || '—'),
          qty: Number(it.qty || it.quantity || 1),
          unit_price: Number(it.unit_price || it.sales_price || 0),
          line_total: Number(it.net_sales_excl ?? it.line_total ?? it.sales_amt ?? 0),
        }));
    }
    const ordItems = Array.isArray(invoiceDetail.order_items) ? invoiceDetail.order_items : [];
    return ordItems.map((it: any) => ({
      barcode: String(it.barcode || ''),
      product_name: String(it.product_name || it.barcode || '—'),
      qty: Number(it.qty || 1),
      unit_price: 0,
      line_total: 0,
    }));
  }, [invoiceDetail]);

  const existingTicketByBarcode = useMemo(() => {
    const map = new Map<string, any[]>();
    const list = Array.isArray(invoiceDetail?.warranty_tickets) ? invoiceDetail.warranty_tickets : [];
    for (const tk of list) {
      const key = String(tk.barcode || tk.product_name || '').trim();
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(tk);
    }
    return map;
  }, [invoiceDetail]);

  const startWarrantyForItem = (item: InvoiceItemRow) => {
    setSelectedItem(item);
    setForm(prev => ({
      ...prev,
      barcode: item.barcode,
      product_name: item.product_name,
      service_level: 'C1',
      is_in_warranty: true,
      issue_desc: '',
      fee_service: 0,
      fee_parts: 0,
      fee_ship: 0,
    }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.customer_name.trim() || !form.customer_phone.trim()) {
      onToast(t('Vui lòng nhập Tên khách hàng và Số điện thoại', 'Please enter Customer Name and Phone'), 'err');
      return;
    }
    if (!form.product_name.trim() || !form.issue_desc.trim()) {
      onToast(t('Vui lòng chọn sản phẩm và nhập mô tả sự cố', 'Please select a product and enter issue description'), 'err');
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiSend('/api/warranty', 'POST', {
        ...form,
        is_in_warranty: form.is_in_warranty ? 1 : 0,
        fee_service: Number(form.fee_service || 0),
        fee_parts: Number(form.fee_parts || 0),
        fee_ship: Number(form.fee_ship || 0),
      });
      onToast(t(
        `Đã tạo Ticket bảo hành ${res.ticket_no} (tự động tính mốc SLA GMT+7)!`,
        `Created Warranty Ticket ${res.ticket_no} (auto-calculated GMT+7 SLAs)!`
      ));
      onCreated(res);
      if (manualMode) {
        onClose();
      } else {
        setCreatedTickets(prev => [...prev, { ticket_no: res.ticket_no, product_name: form.product_name, barcode: form.barcode }]);
        setSelectedItem(null);
      }
    } catch (err: any) {
      onToast(err?.message || t('Lỗi tạo phiếu bảo hành', 'Failed to create warranty ticket'), 'err');
    } finally {
      setSubmitting(false);
    }
  };

  const totalCost = Number(form.fee_service || 0) + Number(form.fee_parts || 0) + Number(form.fee_ship || 0);

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-3 overflow-y-auto">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-3xl overflow-hidden my-auto max-h-[92vh] flex flex-col">
        {/* Header */}
        <div className="px-5 py-3.5 bg-[#3B281A] text-[#F8F4EC] flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-[#E5C9A8]" />
            <div>
              <div className="font-bold text-sm">
                {t('Tạo Phiếu Tiếp Nhận Bảo Hành (BM-02)', 'Create Warranty Intake Ticket (BM-02)')}
              </div>
              <div className="text-[11px] text-[#E5C9A8]">
                {manualMode
                  ? t('Chế độ nhập thủ công (đơn không có mã hóa đơn POS)', 'Manual entry mode (orders without POS invoice)')
                  : t('Bước 1: Nhập mã hóa đơn → Bước 2: Chọn sản phẩm & Mức độ SLA', 'Step 1: Enter Invoice No. → Step 2: Select Product & SLA Level')}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setManualMode(v => !v);
                setSelectedItem(null);
              }}
              className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-[11px] font-semibold text-[#F8F4EC] cursor-pointer"
            >
              {manualMode ? t('← Tra cứu theo Mã HĐ', '← Lookup by Invoice') : t('Nhập thủ công', 'Manual Entry')}
            </button>
            <button type="button" onClick={onClose} className="p-1 hover:bg-white/10 rounded-lg cursor-pointer">
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4 text-xs flex-1">
          {/* Created Tickets Success Banner (for multi-item invoices) */}
          {createdTickets.length > 0 && (
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-[#234E36] flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <div>
                  <div className="font-bold">
                    {t(`Đã tạo ${createdTickets.length} phiếu bảo hành từ hóa đơn ${form.invoice_no}:`, `Created ${createdTickets.length} warranty ticket(s) for invoice ${form.invoice_no}:`)}
                  </div>
                  <div className="text-[11px] mt-0.5">
                    {createdTickets.map(tk => `${tk.ticket_no} (${tk.product_name})`).join(' • ')}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="px-3 py-1.5 rounded-lg bg-[#234E36] text-white text-[11px] font-bold cursor-pointer"
              >
                {t('Hoàn tất & Đóng', 'Done & Close')}
              </button>
            </div>
          )}

          {/* STEP 1: INVOICE LOOKUP (when not in manual mode) */}
          {!manualMode && (
            <>
              <form
                onSubmit={e => {
                  e.preventDefault();
                  fetchInvoiceDetail(invoiceQuery);
                }}
                className="bg-[#FAF7F2] p-3.5 rounded-xl border border-[#E6DDD1] space-y-2"
              >
                <label className="font-bold text-[#3B281A] flex items-center gap-1.5">
                  <FileText className="w-4 h-4 text-[#224B85]" />
                  {t('Bước 1: Nhập Mã hóa đơn (POS Slip No.) hoặc SĐT khách hàng', 'Step 1: Enter Invoice / POS Slip No. or Customer Phone')}
                </label>
                <div className="flex gap-2">
                  <div className="relative flex-1">
                    <Search className="w-4 h-4 text-[#6e5543] absolute left-3 top-2.5" />
                    <input
                      autoFocus={!initialInvoiceNo}
                      value={invoiceQuery}
                      onChange={e => setInvoiceQuery(e.target.value)}
                      placeholder={t('VD: 3001020005674 hoặc SĐT 09...', 'e.g. 3001020005674 or phone 09...')}
                      className="w-full pl-9 pr-3 py-2 rounded-lg border border-[#D6BCA5] bg-white font-mono text-xs"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={loadingInvoice || !invoiceQuery.trim()}
                    className="px-4 py-2 rounded-lg bg-[#224B85] text-white font-semibold hover:bg-[#1a3a6b] cursor-pointer disabled:opacity-50 whitespace-nowrap"
                  >
                    {loadingInvoice ? t('Đang tra...', 'Loading...') : t('Tra cứu hóa đơn', 'Lookup Invoice')}
                  </button>
                </div>
                {invoiceError && (
                  <div className="text-[11px] text-[#9A2B26] flex items-center gap-1.5 pt-1">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" /> {invoiceError}
                  </div>
                )}
              </form>

              {/* Fallback matches if user typed phone / customer name */}
              {fallbackMatches.length > 0 && (
                <div className="rounded-xl border border-[#E6DDD1] overflow-hidden">
                  <div className="px-3.5 py-2 bg-[#F8F4EC] font-bold text-[#3B281A]">
                    {t('Chọn hóa đơn phù hợp:', 'Select matching invoice:')}
                  </div>
                  <div className="divide-y divide-[#F0E9DF] max-h-52 overflow-y-auto">
                    {fallbackMatches.map((m, idx) => (
                      <div key={idx} className="px-3.5 py-2 flex items-center justify-between gap-2 hover:bg-[#FAF7F2]">
                        <div>
                          <div className="font-bold text-[#3B281A]">
                            <span className="font-mono text-[#224B85]">{m.invoice_no || '—'}</span> • {m.customer_name} ({m.customer_phone})
                          </div>
                          <div className="text-[11px] text-[#6e5543]">
                            {pName(m.barcode, m.product_name)} • {t('Giao:', 'Delivered:')} {m.handover_date || '—'}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            if (m.invoice_no) {
                              setInvoiceQuery(m.invoice_no);
                              fetchInvoiceDetail(m.invoice_no);
                            }
                          }}
                          className="px-2.5 py-1 rounded-lg bg-[#3B281A] text-white text-[11px] font-semibold cursor-pointer shrink-0"
                        >
                          {t('Tải hóa đơn', 'Load Invoice')}
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Loaded Invoice Summary & Product Table */}
              {invoiceDetail && (
                <div className="space-y-3">
                  {/* Customer & Order Info Grid */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="p-3 rounded-xl bg-[#FAF7F2] border border-[#E6DDD1] space-y-1">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-[#6e5543] flex items-center gap-1">
                        <User className="w-3.5 h-3.5 text-[#234E36]" /> {t('Thông tin Khách hàng', 'Customer Information')}
                      </div>
                      <div className="font-bold text-sm text-[#3B281A]">
                        {form.customer_name || t('(Chưa có tên — nhập ở Bước 2)', '(No name — enter in Step 2)')}
                        {invoiceDetail.member?.member_code && (
                          <span className="ml-1.5 px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-mono">
                            {invoiceDetail.member.member_code} • {invoiceDetail.member.tier || 'Member'}
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-[#6e5543]">
                        {t('SĐT:', 'Phone:')} <strong className="text-[#3B281A]">{form.customer_phone || '—'}</strong>
                      </div>
                      {form.address && (
                        <div className="text-[11px] text-[#6e5543] truncate" title={form.address}>
                          {t('Địa chỉ:', 'Address:')} {form.address}
                        </div>
                      )}
                    </div>

                    <div className="p-3 rounded-xl bg-[#FAF7F2] border border-[#E6DDD1] space-y-1">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-[#6e5543] flex items-center gap-1">
                        <FileText className="w-3.5 h-3.5 text-[#224B85]" /> {t('Thông tin Đơn hàng', 'Order Summary')}
                      </div>
                      <div className="font-bold text-sm font-mono text-[#224B85] flex items-center gap-2">
                        <span>{invoiceDetail.slip_no}</span>
                        {invoiceDetail.order?.status && (
                          <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-[#234E36] text-[10px] font-sans">
                            {invoiceDetail.order.status}
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-[#6e5543]">
                        {t('Ngày mua / giao:', 'Sales / Delivery Date:')}{' '}
                        <strong className="text-[#3B281A]">
                          {invoiceDetail.pos?.sales_day || invoiceDetail.order?.delivery_date || invoiceDetail.order?.order_date || '—'}
                        </strong>
                      </div>
                      {invoiceDetail.bill_summary?.gross_sales_incl > 0 && (
                        <div className="text-[11px] text-[#6e5543]">
                          {t('Tổng giá trị đơn:', 'Order Total:')}{' '}
                          <strong className="text-[#3B281A]">{fmtVnd(invoiceDetail.bill_summary.gross_sales_incl)}</strong>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Product List Table (shown when not yet in Step 2) */}
                  {!selectedItem && (
                    <div className="rounded-xl border border-[#E6DDD1] overflow-hidden">
                      <div className="px-3.5 py-2.5 bg-[#F8F4EC] border-b border-[#E6DDD1] flex items-center justify-between">
                        <div className="font-bold text-[#3B281A] flex items-center gap-1.5">
                          <Package className="w-4 h-4 text-[#C97B35]" />
                          {t(`Danh sách sản phẩm trong hóa đơn (${invoiceItems.length}) — Chọn sản phẩm cần bảo hành`, `Invoice Products (${invoiceItems.length}) — Select item for warranty`)}
                        </div>
                      </div>
                      {invoiceItems.length === 0 ? (
                        <div className="p-6 text-center text-[#6e5543]">
                          {t('Hóa đơn này chưa có chi tiết dòng sản phẩm. Bấm "Nhập thủ công" ở góc trên để tạo phiếu.', 'No line items found on this invoice. Click "Manual Entry" above to proceed.')}
                        </div>
                      ) : (
                        <div className="overflow-x-auto">
                          <table className="w-full text-xs text-left">
                            <thead>
                              <tr className="bg-[#FAF7F2] border-b border-[#E6DDD1] text-[#6e5543]">
                                <th className="py-2 px-3">Barcode</th>
                                <th className="py-2 px-3">{t('Tên sản phẩm', 'Product Name')}</th>
                                <th className="py-2 px-2 text-center">{t('SL', 'Qty')}</th>
                                <th className="py-2 px-3 text-right">{t('Thành tiền', 'Amount')}</th>
                                <th className="py-2 px-3 text-right">{t('Thao tác', 'Action')}</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#F0E9DF]">
                              {invoiceItems.map((item, idx) => {
                                const prevTickets = existingTicketByBarcode.get(item.barcode) || existingTicketByBarcode.get(item.product_name) || [];
                                const justCreated = createdTickets.find(tk => tk.barcode === item.barcode && tk.product_name === item.product_name);
                                return (
                                  <tr key={`${item.barcode}-${idx}`} className="hover:bg-[#FAF7F2]">
                                    <td className="py-2.5 px-3 font-mono text-[11px] text-[#6e5543]">{item.barcode || '—'}</td>
                                    <td className="py-2.5 px-3">
                                      <div className="font-semibold text-[#3B281A]">{pName(item.barcode, item.product_name)}</div>
                                      {prevTickets.length > 0 && (
                                        <div className="text-[10px] text-amber-800 mt-0.5">
                                          {t('Đã có phiếu trước đó:', 'Previous ticket(s):')}{' '}
                                          {prevTickets.map((tk: any) => `${tk.ticket_no} (${tk.status})`).join(', ')}
                                        </div>
                                      )}
                                      {justCreated && (
                                        <div className="text-[10px] text-[#234E36] font-bold mt-0.5">
                                          ✓ {t('Vừa tạo:', 'Just created:')} {justCreated.ticket_no}
                                        </div>
                                      )}
                                    </td>
                                    <td className="py-2.5 px-2 text-center font-bold">{item.qty}</td>
                                    <td className="py-2.5 px-3 text-right font-mono text-[#3B281A]">
                                      {item.line_total > 0 ? fmtVnd(item.line_total) : '—'}
                                    </td>
                                    <td className="py-2.5 px-3 text-right">
                                      <button
                                        type="button"
                                        onClick={() => startWarrantyForItem(item)}
                                        className="px-3 py-1.5 rounded-lg bg-[#234E36] hover:bg-[#1a3b29] text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                                      >
                                        <Wrench className="w-3 h-3" /> {t('Tiến hành Bảo hành', 'Start Warranty')}
                                      </button>
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </>
          )}

          {/* STEP 2: WARRANTY CLAIM DETAILS (shown after picking a product OR in manual mode) */}
          {(manualMode || selectedItem) && (
            <form id="bm02-create-form" onSubmit={handleSubmit} className="space-y-4">
              {selectedItem && !manualMode && (
                <div className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200 flex items-center justify-between gap-2">
                  <div>
                    <div className="text-[10px] font-bold uppercase text-[#234E36]">
                      {t('Bước 2: Đang lập phiếu bảo hành cho sản phẩm', 'Step 2: Creating warranty ticket for product')}
                    </div>
                    <div className="font-bold text-sm text-[#3B281A] mt-0.5">
                      {pName(selectedItem.barcode, selectedItem.product_name)}
                      {selectedItem.barcode && <span className="ml-2 font-mono text-[11px] text-[#6e5543]">({selectedItem.barcode})</span>}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedItem(null)}
                    className="px-2.5 py-1.5 rounded-lg bg-white border border-[#D6BCA5] text-[#3B281A] text-[11px] font-semibold inline-flex items-center gap-1 hover:bg-[#FAF7F2] cursor-pointer shrink-0"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" /> {t('Chọn SP khác', 'Pick Another Item')}
                  </button>
                </div>
              )}

              {/* Customer & Product fields (editable in manual mode OR if missing from invoice) */}
              {(manualMode || !form.customer_name || !form.customer_phone) && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 rounded-xl bg-[#FAF7F2] border border-[#E6DDD1]">
                  <div>
                    <label className="font-semibold text-[#6e5543]">{t('Khách hàng *', 'Customer Name *')}</label>
                    <input
                      required
                      value={form.customer_name}
                      onChange={e => setForm({ ...form, customer_name: e.target.value })}
                      className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg bg-white"
                    />
                  </div>
                  <div>
                    <label className="font-semibold text-[#6e5543]">{t('Số điện thoại *', 'Phone *')}</label>
                    <input
                      required
                      value={form.customer_phone}
                      onChange={e => setForm({ ...form, customer_phone: e.target.value })}
                      className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg bg-white"
                    />
                  </div>
                  {manualMode && (
                    <>
                      <div>
                        <label className="font-semibold text-[#6e5543]">{t('Mã hóa đơn (nếu có)', 'Invoice No. (optional)')}</label>
                        <input
                          value={form.invoice_no}
                          onChange={e => setForm({ ...form, invoice_no: e.target.value })}
                          className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg bg-white font-mono"
                        />
                      </div>
                      <div>
                        <label className="font-semibold text-[#6e5543]">Barcode</label>
                        <input
                          value={form.barcode}
                          onChange={e => setForm({ ...form, barcode: e.target.value })}
                          className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg bg-white font-mono"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="font-semibold text-[#6e5543]">{t('Tên sản phẩm *', 'Product Name *')}</label>
                        <input
                          required
                          value={form.product_name}
                          onChange={e => setForm({ ...form, product_name: e.target.value })}
                          className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg bg-white"
                        />
                      </div>
                    </>
                  )}
                  <div className="sm:col-span-2">
                    <label className="font-semibold text-[#6e5543]">{t('Địa chỉ xử lý', 'Service Address')}</label>
                    <input
                      value={form.address}
                      onChange={e => setForm({ ...form, address: e.target.value })}
                      className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg bg-white"
                    />
                  </div>
                </div>
              )}

              {/* SLA Level Selection Cards */}
              <div>
                <label className="font-bold text-[#3B281A] block mb-1.5">
                  {t('Mức độ xử lý (Service Level / SLA) *', 'Service Level (SLA) *')}
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {([
                    {
                      code: 'C1' as const,
                      titleVi: 'Cấp 1 — Tại nhà',
                      titleEn: 'Tier 1 — On-site',
                      descVi: 'KTV xử lý tại nhà khách • SLA 48h',
                      descEn: 'Tech visits customer site • 48h SLA',
                    },
                    {
                      code: 'C2' as const,
                      titleVi: 'Cấp 2 — Thay linh kiện',
                      titleEn: 'Tier 2 — Parts Swap',
                      descVi: 'Thay ngũ kim / phụ kiện • SLA 48h',
                      descEn: 'Hardware / parts swap • 48h SLA',
                    },
                    {
                      code: 'C3' as const,
                      titleVi: 'Cấp 3 — Thu hồi về xưởng',
                      titleEn: 'Tier 3 — Factory Return',
                      descVi: 'Lập BM-03 đổi mới / sửa xưởng • 7–10 ngày',
                      descEn: 'BM-03 return / rework • 7–10d SLA',
                    },
                  ]).map(opt => {
                    const active = form.service_level === opt.code;
                    return (
                      <button
                        type="button"
                        key={opt.code}
                        onClick={() => setForm({ ...form, service_level: opt.code })}
                        className={`text-left p-3 rounded-xl border transition-all cursor-pointer ${
                          active
                            ? 'bg-[#3B281A] text-white border-[#3B281A] shadow-sm'
                            : 'bg-white text-[#3B281A] border-[#D6BCA5] hover:bg-[#FAF7F2]'
                        }`}
                      >
                        <div className="font-bold text-xs">{t(opt.titleVi, opt.titleEn)}</div>
                        <div className={`text-[10px] mt-0.5 ${active ? 'text-[#E5C9A8]' : 'text-[#6e5543]'}`}>
                          {t(opt.descVi, opt.descEn)}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Channel, KTV & Warranty Scope */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="font-semibold text-[#6e5543]">{t('Kênh tiếp nhận', 'Intake Channel')}</label>
                  <select
                    value={form.channel}
                    onChange={e => setForm({ ...form, channel: e.target.value })}
                    className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg bg-white"
                  >
                    {CHANNEL_OPTIONS.map(c => <option key={c} value={c}>{c}</option>)}
                  </select>
                </div>
                <div>
                  <label className="font-semibold text-[#6e5543]">{t('KTV phụ trách', 'Assigned Tech')}</label>
                  <input
                    value={form.ktv_assigned}
                    onChange={e => setForm({ ...form, ktv_assigned: e.target.value })}
                    className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg"
                  />
                </div>
                <div className="flex items-end">
                  <label className={`w-full px-3 py-2 rounded-lg border flex items-center gap-2 cursor-pointer font-semibold ${
                    form.is_in_warranty
                      ? 'bg-emerald-50 border-emerald-300 text-[#234E36]'
                      : 'bg-amber-50 border-amber-300 text-amber-900'
                  }`}>
                    <input
                      type="checkbox"
                      checked={form.is_in_warranty}
                      onChange={e => setForm({ ...form, is_in_warranty: e.target.checked })}
                    />
                    <span>{form.is_in_warranty ? t('Trong bảo hành (Miễn phí)', 'In Warranty (Free)') : t('Ngoài bảo hành (Tính phí)', 'Out of Warranty (Paid)')}</span>
                  </label>
                </div>
              </div>

              {/* Issue Description */}
              <div>
                <label className="font-semibold text-[#6e5543]">{t('Mô tả sự cố chi tiết *', 'Detailed Issue Description *')}</label>
                <textarea
                  required
                  rows={3}
                  value={form.issue_desc}
                  onChange={e => setForm({ ...form, issue_desc: e.target.value })}
                  placeholder={t('Mô tả tình trạng lỗi, vị trí hư hỏng, yêu cầu của khách hàng...', 'Describe the defect, damaged area, customer request...')}
                  className="w-full mt-1 px-3 py-2 border border-[#D6BCA5] rounded-lg"
                />
              </div>

              {/* Cost Breakdown */}
              <div className="p-3.5 rounded-xl bg-[#FAF7F2] border border-[#E6DDD1] space-y-2">
                <div className="flex items-center justify-between">
                  <div className="font-bold text-[#3B281A]">
                    {t('Chi phí bảo hành / sửa chữa (có thể cập nhật lại sau)', 'Warranty / Repair Costs (can be updated later)')}
                  </div>
                  <div className="font-mono font-bold text-[#224B85]">
                    {t('Tổng:', 'Total:')} {fmtVnd(totalCost)}
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-2.5">
                  <div>
                    <label className="text-[11px] font-semibold text-[#6e5543]">{t('Phí dịch vụ / KTV (đ)', 'Service / Tech Fee')}</label>
                    <NumberInput
                      min={0}
                      value={form.fee_service}
                      onChange={v => setForm({ ...form, fee_service: v })}
                      className="w-full mt-1 px-2.5 py-1.5 border border-[#D6BCA5] rounded-lg bg-white font-mono text-right"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-[#6e5543]">{t('Phí linh kiện (đ)', 'Parts Fee')}</label>
                    <NumberInput
                      min={0}
                      value={form.fee_parts}
                      onChange={v => setForm({ ...form, fee_parts: v })}
                      className="w-full mt-1 px-2.5 py-1.5 border border-[#D6BCA5] rounded-lg bg-white font-mono text-right"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-[#6e5543]">{t('Phí vận chuyển (đ)', 'Shipping Fee')}</label>
                    <NumberInput
                      min={0}
                      value={form.fee_ship}
                      onChange={v => setForm({ ...form, fee_ship: v })}
                      className="w-full mt-1 px-2.5 py-1.5 border border-[#D6BCA5] rounded-lg bg-white font-mono text-right"
                    />
                  </div>
                </div>
              </div>
            </form>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 bg-[#F8F4EC] border-t border-[#E6DDD1] flex items-center justify-between gap-2 shrink-0">
          <div className="text-[11px] text-[#6e5543]">
            {!manualMode && !selectedItem
              ? t('Chọn "Tiến hành Bảo hành" trên dòng sản phẩm để sang Bước 2.', 'Click "Start Warranty" on any product row to continue to Step 2.')
              : t('Hệ thống tự động tính SLA phản hồi 2h / xử lý 48h (hoặc 7–10 ngày cho C3) theo GMT+7.', 'Auto-calculates 2h response / 48h resolution (or 7–10d for C3) SLA in GMT+7.')}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg border border-[#D6BCA5] text-xs font-semibold text-[#3B281A] hover:bg-[#EFE7DC] cursor-pointer"
            >
              {t('Đóng', 'Close')}
            </button>
            {(manualMode || selectedItem) && (
              <button
                type="submit"
                form="bm02-create-form"
                disabled={submitting}
                className="px-5 py-2 rounded-lg bg-[#3B281A] hover:bg-[#563C28] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                {submitting ? t('Đang lưu...', 'Saving...') : t('Tạo Ticket BM-02', 'Create BM-02 Ticket')}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
