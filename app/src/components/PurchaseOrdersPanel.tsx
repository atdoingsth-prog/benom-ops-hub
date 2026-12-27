import React, { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import {
  ArrowUpRight, CopyPlus, Edit3, FileText, FlaskConical, PackagePlus,
  Plus, Printer, Search, Trash2, Wallet, Warehouse,
} from 'lucide-react';
import { apiGet, apiSend, AuthUser, canDo, fmtNum, fmtVnd, NavIntent, PrintDoc } from '../api';
import { useI18n } from '../i18n';
import type { PoPrefillPayload } from './PurchaseOrderFormModal';

const PurchaseOrderFormModal = lazy(() => import('./PurchaseOrderFormModal'));

function printPrWindow(pr: any) {
  const w = window.open('', '_blank', 'width=900,height=720');
  if (!w) return;
  const rowsHtml = (pr.rows || []).map((r: any, idx: number) => `
    <tr>
      <td style="text-align:center">${idx + 1}</td>
      <td>${r.po_no || ''} ${r.po_cloud_no ? `<br/><small>Cloud: ${r.po_cloud_no}</small>` : ''}</td>
      <td>${r.payment_stage || ''} ${r.payment_pct ? `(${r.payment_pct}%)` : ''}</td>
      <td>${r.invoice_ref || ''}</td>
      <td style="text-align:right;font-weight:700">${Number(r.amount_vnd || 0).toLocaleString('vi-VN')}</td>
    </tr>
  `).join('');
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"/><title>Payment Request ${pr.pr_no}</title>
  <style>body{font-family:Arial,sans-serif;font-size:12px;color:#111;padding:24px;line-height:1.45}h1{font-size:17px;text-align:center;margin:8px 0 2px;text-transform:uppercase}.sub{text-align:center;font-size:12px;font-weight:700;margin-bottom:14px}.meta{width:100%;border-collapse:collapse;margin-bottom:12px}.meta td{padding:4px 6px;vertical-align:top}.tbl{width:100%;border-collapse:collapse;margin-top:8px}.tbl th,.tbl td{border:1px solid #333;padding:6px 8px}.tbl th{background:#f3ede3;font-size:11px}.sigs{display:grid;grid-template-columns:repeat(3,1fr);gap:16px;margin-top:32px;text-align:center}@media print{button{display:none}}</style></head><body>
    <div style="display:flex;justify-content:space-between;font-size:11px;border-bottom:2px solid #222;padding-bottom:6px">
      <div><strong>CÔNG TY TNHH KOHNAN VIỆT NAM</strong><br/>Phòng 5F-05, Tầng 5, Lotte Mart Phú Thọ, 968 Đường 3/2, TP.HCM</div>
      <div style="text-align:right"><strong>PR No.: ${pr.pr_no}</strong><br/>Date: ${pr.pr_date}</div>
    </div>
    <h1>GIẤY ĐỀ NGHỊ THANH TOÁN</h1><div class="sub">PAYMENT REQUEST FORM</div>
    <table class="meta">
      <tr><td style="width:170px"><strong>Người đề nghị / Requester:</strong></td><td>${pr.employee_name || ''}</td><td style="width:140px"><strong>Bộ phận / Dept:</strong></td><td>${pr.department || 'Benom'}</td></tr>
      <tr><td><strong>Nhà cung cấp / Payee:</strong></td><td colspan="3"><strong>${pr.supplier_name || ''}</strong></td></tr>
      <tr><td><strong>Địa chỉ / Address:</strong></td><td colspan="3">${pr.supplier_address || ''}</td></tr>
      <tr><td><strong>Tài khoản / Bank Account:</strong></td><td>${pr.bank_account || ''}</td><td><strong>Ngân hàng / Bank:</strong></td><td>${pr.bank_name || ''}</td></tr>
      <tr><td><strong>Số PO Nội bộ (BN):</strong></td><td>${(pr.po_nos || []).join(', ') || '—'}</td><td><strong>Số PO Cloud:</strong></td><td>${(pr.cloud_nos || []).join(', ') || '—'}</td></tr>
      <tr><td><strong>Hạn thanh toán / Deadline:</strong></td><td><strong>${pr.deadline || '—'}</strong></td><td><strong>Số HĐ / Contract:</strong></td><td>${pr.contract_no || '—'}</td></tr>
    </table>
    <table class="tbl">
      <thead><tr><th style="width:40px">STT</th><th>Số PO (BN / Cloud)</th><th>Đợt thanh toán</th><th>Số Hóa Đơn VAT</th><th style="text-align:right">Số tiền (VND)</th></tr></thead>
      <tbody>${rowsHtml}<tr><td colspan="4" style="text-align:right;font-weight:700">TỔNG CỘNG / TOTAL (VND)</td><td style="text-align:right;font-weight:700;font-size:13px">${Number(pr.total_amount || 0).toLocaleString('vi-VN')}</td></tr></tbody>
    </table>
    <div class="sigs"><div><strong>Người lập biểu / Prepared by</strong><br/><br/><br/><br/>${pr.employee_name || ''}</div><div><strong>Kiểm tra / Verified by</strong><br/><br/><br/><br/>Trần Thị Quỳnh Nhi</div><div><strong>Phê duyệt / Approved by</strong><br/><br/><br/><br/>Hama Takeshi</div></div>
    <div style="text-align:center;margin-top:20px"><button onclick="window.print()" style="padding:8px 18px;font-weight:700;cursor:pointer">In Giấy Đề Nghị Thanh Toán (Print)</button></div>
  </body></html>`);
  w.document.close();
}

interface Props {
  user: AuthUser;
  onToast: (msg: string, tone?: 'ok' | 'err') => void;
  onPrint: (doc: PrintDoc) => void;
  onNavigate?: (tab: string, intent?: NavIntent) => void;
  onOpenPaymentTracking?: (poNo: string) => void;
  prefillPo?: PoPrefillPayload | null;
  openPoId?: number | null;
  onConsumedPrefill?: () => void;
}

const STATUS_STYLE: Record<string, string> = {
  Draft: 'bg-gray-100 text-gray-800 border-gray-300',
  Sent: 'bg-blue-50 text-blue-900 border-blue-200',
  Confirmed: 'bg-indigo-50 text-indigo-900 border-indigo-200',
  Inspecting: 'bg-amber-50 text-amber-900 border-amber-300',
  Delivered: 'bg-teal-50 text-teal-900 border-teal-200',
  Completed: 'bg-emerald-50 text-[#234E36] border-emerald-200',
  Cancelled: 'bg-red-50 text-[#9A2B26] border-red-200',
};

const PAY_STATUS_BADGE: Record<string, { cls: string; vi: string; en: string }> = {
  Sample: { cls: 'bg-fuchsia-50 text-fuchsia-800 border-fuchsia-200', vi: 'Hàng Mẫu (Không TT)', en: 'Sample (No AP)' },
  Paid: { cls: 'bg-emerald-50 text-[#234E36] border-emerald-200', vi: 'Đã TT đủ', en: 'Paid' },
  Partial: { cls: 'bg-blue-50 text-[#224B85] border-blue-200', vi: 'TT một phần', en: 'Partial' },
  Overdue: { cls: 'bg-rose-50 text-rose-800 border-rose-200', vi: 'Quá hạn TT', en: 'Overdue' },
  Pending: { cls: 'bg-amber-50 text-amber-900 border-amber-200', vi: 'Chờ TT', en: 'Pending' },
  Unscheduled: { cls: 'bg-stone-100 text-stone-600 border-stone-200', vi: 'Chưa lịch TT', en: 'Unscheduled' },
};

export default function PurchaseOrdersPanel({
  user,
  onToast,
  onPrint,
  onNavigate,
  onOpenPaymentTracking,
  prefillPo,
  openPoId,
  onConsumedPrefill,
}: Props) {
  const { t, pName } = useI18n();
  const canCreate = canDo(user, 'merchandise', 'create');
  const canEdit = canDo(user, 'merchandise', 'update');
  const isAdmin = canDo(user, 'merchandise', 'delete');

  const [categoryFilter, setCategoryFilter] = useState<'ALL' | 'FACTORY' | 'TRADING'>('ALL');
  const [sampleFilter, setSampleFilter] = useState<'ALL' | '0' | '1'>('ALL');
  const [statusFilter, setStatusFilter] = useState('');
  const [q, setQ] = useState('');
  const [limit, setLimit] = useState(50);
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [sortKey, setSortKey] = useState<string>('po_date');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  const toggleSort = (key: string) => {
    if (sortKey === key) setSortDir(d => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortKey(key);
      setSortDir(['total_after_vat', 'po_date'].includes(key) ? 'desc' : 'asc');
    }
  };
  const sortArrow = (key: string) => (sortKey === key ? (sortDir === 'asc' ? ' ▲' : ' ▼') : '');

  const [formModal, setFormModal] = useState<{
    open: boolean;
    editingPoId?: number | null;
    prefill?: PoPrefillPayload | null;
  }>({ open: false });

  const loadPos = async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        ...(statusFilter ? { status: statusFilter } : {}),
        ...(categoryFilter !== 'ALL' ? { po_category: categoryFilter } : {}),
        ...(sampleFilter !== 'ALL' ? { is_sample: sampleFilter } : {}),
        ...(q.trim() ? { q: q.trim() } : {}),
        limit: String(limit),
        offset: '0',
      });
      setData(await apiGet(`/api/purchase-orders?${qs.toString()}`));
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadPos();
  }, [categoryFilter, sampleFilter, statusFilter, q, limit]);

  useEffect(() => {
    if (prefillPo) {
      setFormModal({ open: true, editingPoId: null, prefill: prefillPo });
      onConsumedPrefill?.();
    } else if (openPoId) {
      setFormModal({ open: true, editingPoId: openPoId, prefill: null });
      onConsumedPrefill?.();
    }
  }, [prefillPo, openPoId]);

  const changePoStatus = async (po: any, nextStatus: string) => {
    try {
      await apiSend(`/api/purchase-orders/${po.id}/status`, 'PUT', { status: nextStatus });
      onToast(`Đã chuyển ${po.po_no} → ${nextStatus}!`);
      await loadPos();
    } catch (e: any) {
      onToast(e.message, 'err');
    }
  };

  const createNkFromPo = async (po: any) => {
    try {
      const res = await apiSend(`/api/purchase-orders/${po.id}/create-nk-slip`, 'POST', {});
      onToast(res.existed ? `Phiếu ${res.slip_no} đã tồn tại — Đang mở!` : `Đã tạo phiếu Nhập Kho ${res.slip_no} từ ${po.po_no}!`);
      await loadPos();
      if (res.slip_id && onNavigate) {
        onNavigate('warehouse', { subTab: 'slips', openSlipId: res.slip_id });
      }
    } catch (e: any) {
      onToast(e.message, 'err');
    }
  };

  const deletePo = async (po: any) => {
    if (!confirm(`Xóa Đơn Đặt Hàng ${po.po_no}?`)) return;
    try {
      await apiSend(`/api/purchase-orders/${po.id}`, 'DELETE');
      onToast(`Đã xóa ${po.po_no}!`);
      await loadPos();
    } catch (e: any) {
      onToast(e.message, 'err');
    }
  };

  const changePoPaymentStatus = async (po: any, nextPayStatus: string) => {
    try {
      await apiSend(`/api/purchase-orders/${po.id}/payment-status`, 'PUT', { payment_status: nextPayStatus });
      onToast(t(`Đã cập nhật trạng thái thanh toán ${po.po_no} → ${nextPayStatus}!`, `Updated payment status for ${po.po_no} → ${nextPayStatus}!`));
      await loadPos();
    } catch (e: any) {
      onToast(e.message, 'err');
    }
  };

  const duplicatePo = async (po: any) => {
    try {
      const full = await apiGet(`/api/purchase-orders/${po.id}`);
      setFormModal({
        open: true,
        editingPoId: null,
        prefill: {
          po_category: full.po_category === 'TRADING' ? 'TRADING' : 'FACTORY',
          is_sample: Boolean(Number(full.is_sample)),
          supplier_code: full.supplier_code || '',
          supplier_name: full.supplier_name || '',
          vendor_legal_name: full.vendor_legal_name || '',
          vendor_tax_code: full.vendor_tax_code || '',
          vendor_address: full.vendor_address || '',
          vendor_bank_account: full.vendor_bank_account || '',
          vendor_bank_name: full.vendor_bank_name || '',
          vendor_contact: full.vendor_contact || '',
          contract_no: full.contract_no || '',
          payment_mode: full.payment_mode || '50_50',
          payment_term_code: full.payment_term_code || '',
          items: (full.items || []).map((it: any) => ({
            barcode: it.barcode || '',
            product_name: it.product_name || '',
            unit: it.unit || 'Cái',
            qty: Number(it.qty) || 1,
            unit_price: Number(it.unit_price) || 0,
            discount_pct: Number(it.discount_pct) || 0,
            vat_rate: it.vat_rate ?? full.vat_rate ?? 8,
            remark: it.remark || '',
          })),
        },
      });
      onToast(t(`Đã nhân bản dữ liệu từ ${po.po_no} sang đơn PO mới!`, `Duplicated ${po.po_no} into a new PO template!`));
    } catch (e: any) {
      onToast(e.message, 'err');
    }
  };

  const createPaymentRequestFromPo = async (po: any) => {
    try {
      const res = await apiSend<{ ok: boolean; pr: any }>(`/api/purchase-orders/${po.id}/create-pr`, 'POST', {});
      onToast(t(`Đã tạo Giấy Đề Nghị Thanh Toán ${res.pr?.pr_no} cho ${po.po_no}!`, `Created Payment Request ${res.pr?.pr_no} for ${po.po_no}!`));
      await loadPos();
      if (res.pr) printPrWindow(res.pr);
    } catch (e: any) {
      onToast(e.message, 'err');
    }
  };

  const summary = data?.summary || { total_pos: 0, active_pos: 0, sample_pos: 0, missing_cloud_pos: 0, total_value_vnd: 0 };
  const rawRows: any[] = data?.items || [];
  const rows = useMemo(() => {
    const arr = [...rawRows];
    const mul = sortDir === 'asc' ? 1 : -1;
    arr.sort((a, b) => {
      if (sortKey === 'total_after_vat') return ((Number(a.total_after_vat) || 0) - (Number(b.total_after_vat) || 0)) * mul;
      if (sortKey === 'delivery_date') {
        const da = a.actual_delivery_date || a.confirmed_delivery_date || a.requested_delivery_date || '';
        const db = b.actual_delivery_date || b.confirmed_delivery_date || b.requested_delivery_date || '';
        return da.localeCompare(db) * mul;
      }
      return String(a[sortKey] || '').localeCompare(String(b[sortKey] || ''), 'vi') * mul;
    });
    return arr;
  }, [rawRows, sortKey, sortDir]);
  const total = Number(data?.total || rows.length);

  return (
    <div className="space-y-4">
      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white rounded-xl p-4 border border-[#E6DDD1]">
          <div className="text-[11px] text-[#6e5543]">{t('Tổng PO Tracking (BN-...)', 'Total POs Tracked')}</div>
          <div className="text-2xl font-bold text-[#3B281A] mt-1">{fmtNum(summary.total_pos)} PO</div>
          <div className="text-[10px] text-[#7A6351] mt-0.5">{t('Đang mở:', 'Active:')} <b>{fmtNum(summary.active_pos)}</b></div>
        </div>
        <div className="bg-white rounded-xl p-4 border border-[#E6DDD1]">
          <div className="text-[11px] text-[#6e5543]">{t('Đơn Đặt Hàng Mẫu (Sample)', 'Sample POs (No AP)')}</div>
          <div className="text-2xl font-bold text-fuchsia-700 mt-1">{fmtNum(summary.sample_pos || 0)} PO</div>
          <div className="text-[10px] text-[#7A6351] mt-0.5">{t('Chỉ theo dõi giao nhận, không Payment', 'Delivery only, excluded from AP')}</div>
        </div>
        <div className="bg-white rounded-xl p-4 border border-[#E6DDD1]">
          <div className="text-[11px] text-[#6e5543]">{t('Chưa nhập Mã PO Cloud', 'Missing PO Cloud No.')}</div>
          <div className={`text-2xl font-bold mt-1 ${(summary.missing_cloud_pos || 0) > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
            {fmtNum(summary.missing_cloud_pos || 0)} PO
          </div>
          <div className="text-[10px] text-[#7A6351] mt-0.5">{t('Click dòng PO để điền PO Cloud / Slip', 'Click PO row to enter Cloud No.')}</div>
        </div>
        <div className="bg-white rounded-xl p-4 border border-[#E6DDD1]">
          <div className="text-[11px] text-[#6e5543]">{t('Tổng giá trị PO Thương mại', 'Commercial PO Value')}</div>
          <div className="text-xl font-bold text-[#234E36] mt-1">{fmtVnd(summary.total_value_vnd)}</div>
          <div className="text-[10px] text-[#7A6351] mt-0.5">{t('Đã trừ đơn Sample & Hủy', 'Excludes Sample & Cancelled')}</div>
        </div>
      </div>

      {/* Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg bg-[#EFE7DC] p-0.5 text-xs">
            {[
              ['ALL', t('Tất cả', 'All')],
              ['FACTORY', 'FACTORY'],
              ['TRADING', 'TRADING'],
            ].map(([id, lbl]) => (
              <button
                key={id}
                type="button"
                onClick={() => setCategoryFilter(id as any)}
                className={`px-2.5 py-1.5 rounded-md font-semibold cursor-pointer ${categoryFilter === id ? 'bg-[#3B281A] text-white' : 'text-[#3B281A]'}`}
              >
                {lbl}
              </button>
            ))}
          </div>

          <div className="inline-flex rounded-lg bg-[#F5EDF8] p-0.5 text-xs border border-fuchsia-200/70">
            {[
              ['ALL', t('Mọi loại', 'All Modes')],
              ['0', t('PO Thương mại', 'Commercial')],
              ['1', t('Hàng mẫu', 'Sample')],
            ].map(([id, lbl]) => (
              <button
                key={id}
                type="button"
                onClick={() => setSampleFilter(id as any)}
                className={`px-2.5 py-1.5 rounded-md font-semibold cursor-pointer ${sampleFilter === id ? 'bg-fuchsia-700 text-white' : 'text-fuchsia-900'}`}
              >
                {lbl}
              </button>
            ))}
          </div>

          <select
            value={statusFilter}
            onChange={e => setStatusFilter(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white text-xs font-semibold text-[#3B281A]"
          >
            <option value="">{t('Tất cả trạng thái', 'All Statuses')}</option>
            {['Draft', 'Sent', 'Confirmed', 'Inspecting', 'Delivered', 'Completed', 'Cancelled'].map(s => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#6e5543] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              value={q}
              onChange={e => setQ(e.target.value)}
              placeholder={t('Tìm BN PO / PO Cloud / Slip / NCC...', 'Search BN PO / Cloud / Slip / Supplier...')}
              className="pl-8 pr-3 py-1.5 rounded-lg border border-[#D6BCA5] bg-white text-xs w-56 outline-none"
            />
          </div>
        </div>

        {canCreate && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setFormModal({ open: true, editingPoId: null, prefill: { is_sample: true } })}
              className="px-3 py-2 rounded-lg border border-fuchsia-300 bg-fuchsia-50 text-fuchsia-900 text-xs font-semibold flex items-center gap-1.5 hover:bg-fuchsia-100 cursor-pointer"
            >
              <FlaskConical className="w-3.5 h-3.5" /> {t('Đặt hàng mẫu (Sample)', 'Sample PO')}
            </button>
            <button
              type="button"
              onClick={() => setFormModal({ open: true, editingPoId: null, prefill: null })}
              className="px-3.5 py-2 rounded-lg bg-[#3B281A] text-white text-xs font-semibold flex items-center gap-1.5 hover:bg-[#563C28] cursor-pointer"
            >
              <Plus className="w-4 h-4" /> {t('Tạo PO mới (Template)', 'New PO (Template)')}
            </button>
          </div>
        )}
      </div>

      {/* Hint bar */}
      <div className="text-[11px] text-[#7A6351] px-1">
        {t('💡 Click vào bất kỳ dòng PO nào để mở popup PO Detail (thêm/sửa/xóa SKU, nhập Ngày thực nhận, Mã PO Cloud & Purchase Slip No.).', '💡 Click any PO row to open the editable PO Detail popup (edit items, Actual Delivery Date, PO Cloud No. & Purchase Slip No.).')}
      </div>

      {/* PO Tracking Table */}
      <div className="bg-white rounded-xl border border-[#E6DDD1] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead>
              <tr className="bg-[#F8F4EC] border-b border-[#E6DDD1] text-[#6e5543]">
                <th onClick={() => toggleSort('po_no')} className="py-2.5 px-3 cursor-pointer hover:text-[#3B281A] select-none">{t('Mã PO Nội bộ / PO Cloud', 'Internal PO / Cloud PO')}{sortArrow('po_no')}</th>
                <th onClick={() => toggleSort('supplier_name')} className="py-2.5 px-3 cursor-pointer hover:text-[#3B281A] select-none">{t('Nhà cung cấp & Điều khoản', 'Supplier & Payment Term')}{sortArrow('supplier_name')}</th>
                <th onClick={() => toggleSort('delivery_date')} className="py-2.5 px-3 cursor-pointer hover:text-[#3B281A] select-none">{t('Lịch giao hàng / Thực nhận', 'Delivery Schedule / Actual')}{sortArrow('delivery_date')}</th>
                <th className="py-2.5 px-3">{t('Chi tiết sản phẩm & Nhập kho', 'Order Items & Stock-In Slip')}</th>
                <th onClick={() => toggleSort('total_after_vat')} className="py-2.5 px-3 text-right cursor-pointer hover:text-[#3B281A] select-none">{t('Tổng tiền sau VAT', 'Total Amount (Incl. VAT)')}{sortArrow('total_after_vat')}</th>
                <th onClick={() => toggleSort('status')} className="py-2.5 px-2 text-center cursor-pointer hover:text-[#3B281A] select-none">{t('Trạng thái giao hàng', 'Delivery Status')}{sortArrow('status')}</th>
                <th onClick={() => toggleSort('payment_status_agg')} className="py-2.5 px-2 text-center cursor-pointer hover:text-[#3B281A] select-none">{t('Trạng thái thanh toán', 'Payment Status')}{sortArrow('payment_status_agg')}</th>
                <th className="py-2.5 px-3 text-right">{t('Thao tác', 'Actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F0E9DF]">
              {loading && rows.length === 0 ? (
                <tr><td colSpan={8} className="py-8 text-center text-[#6e5543]">{t('Đang tải PO Tracking...', 'Loading PO Tracking...')}</td></tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-[#6e5543] space-y-2">
                    <PackagePlus className="w-7 h-7 mx-auto text-[#D6BCA5]" />
                    <div>{t('Chưa có PO nào khớp bộ lọc.', 'No Purchase Orders match this filter.')}</div>
                  </td>
                </tr>
              ) : rows.map(po => {
                const payMeta = PAY_STATUS_BADGE[po.payment_status_agg || 'Pending'] || PAY_STATUS_BADGE.Pending;
                const isSample = Boolean(Number(po.is_sample));
                return (
                  <tr
                    key={po.id}
                    onClick={() => setFormModal({ open: true, editingPoId: po.id, prefill: null })}
                    className={`hover:bg-[#FAF7F2] cursor-pointer ${po.status === 'Cancelled' ? 'opacity-60' : ''}`}
                  >
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono font-bold text-[#3B281A] bg-amber-100 px-2 py-0.5 rounded">{po.po_no}</span>
                        {isSample && (
                          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-fuchsia-100 text-fuchsia-900">
                            SAMPLE
                          </span>
                        )}
                        {Number(po.revision_no || 1) > 1 && (
                          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-purple-100 text-purple-900">
                            v{po.revision_no}
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] text-[#6e5543] mt-0.5 font-mono">
                        {po.po_date}
                        {po.po_cloud_no ? ` · Cloud: ${po.po_cloud_no}` : ''}
                      </div>
                      {po.purchase_slip_no && (
                        <div className="text-[10px] text-[#224B85] font-mono">Slip: {po.purchase_slip_no}</div>
                      )}
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="flex items-center gap-1.5">
                        <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                          po.po_category === 'FACTORY' ? 'bg-purple-100 text-purple-900' : 'bg-blue-100 text-blue-900'
                        }`}>
                          {po.po_category === 'FACTORY' ? 'FACTORY' : 'TRADING'}
                        </span>
                        <span className="font-bold text-[#3B281A]">{po.supplier_name}</span>
                      </div>
                      <div className="text-[10px] text-[#6e5543] mt-0.5 flex flex-wrap items-center gap-1.5">
                        {po.payment_term_code && (
                          <span className="px-1.5 py-0.2 rounded bg-blue-50 text-[#224B85] font-mono font-bold border border-blue-200">
                            {po.payment_term_code}
                          </span>
                        )}
                        <span>{t('Kho', 'WH')}: <strong>{po.ship_to_warehouse || '3001'}</strong></span>
                        {po.contract_no && <span>• HĐ: {po.contract_no}</span>}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <div className="text-[11px] font-semibold text-[#3B281A]">
                        {po.confirmed_delivery_date || po.requested_delivery_date || po.delivery_schedule || <span className="text-amber-700">{t('Chưa hẹn lịch', 'Unscheduled')}</span>}
                      </div>
                      {po.actual_delivery_date && (
                        <div className="text-[10px] font-bold text-emerald-700">
                          ✓ {t('Thực nhận:', 'Actual:')} {po.actual_delivery_date}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-3 max-w-[210px]">
                      {(po.items || []).slice(0, 2).map((it: any, idx: number) => (
                        <div key={idx} className="truncate">• {pName(it.barcode, it.product_name)} (<strong>×{it.qty}</strong>)</div>
                      ))}
                      {(po.items || []).length > 2 && <div className="text-[10px] text-[#6e5543]">+{(po.items || []).length - 2} SKU</div>}
                      {(po.items || []).length === 0 && po.description && (
                        <div className="text-[11px] text-[#6e5543] truncate">{po.description}</div>
                      )}
                      {po.ref_nk_slip_no && (
                        <button
                          type="button"
                          onClick={e => { e.stopPropagation(); onNavigate?.('warehouse', { subTab: 'slips', openSlipNo: po.ref_nk_slip_no }); }}
                          className="mt-1 px-1.5 py-0.5 rounded bg-emerald-50 text-[#234E36] border border-emerald-200 font-mono text-[10px] font-bold inline-flex items-center gap-0.5 hover:bg-emerald-100 cursor-pointer"
                        >
                          {po.ref_nk_slip_no} <ArrowUpRight className="w-2.5 h-2.5" />
                        </button>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right whitespace-nowrap">
                      <div className="font-extrabold text-[#3B281A] font-mono">{fmtVnd(po.total_after_vat)}</div>
                      {!isSample && Number(po.unpaid_amount || 0) > 0 && (
                        <div className="text-[10px] text-amber-800 font-mono">{t('Còn nợ:', 'Due:')} {fmtVnd(po.unpaid_amount)}</div>
                      )}
                    </td>
                    <td className="py-2.5 px-2 text-center" onClick={e => e.stopPropagation()}>
                      {canEdit ? (
                        <select
                          value={po.status}
                          onChange={e => changePoStatus(po, e.target.value)}
                          className={`px-2 py-1 rounded-full border text-[10px] font-bold cursor-pointer ${STATUS_STYLE[po.status] || 'bg-gray-100'}`}
                        >
                          {['Draft', 'Sent', 'Confirmed', 'Inspecting', 'Delivered', 'Completed', 'Cancelled'].map(s => (
                            <option key={s} value={s}>{s}</option>
                          ))}
                        </select>
                      ) : (
                        <span className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${STATUS_STYLE[po.status] || 'bg-gray-100'}`}>
                          {po.status}
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-2 text-center whitespace-nowrap" onClick={e => e.stopPropagation()}>
                      {isSample ? (
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${PAY_STATUS_BADGE.Sample.cls}`}>
                          {t(PAY_STATUS_BADGE.Sample.vi, PAY_STATUS_BADGE.Sample.en)}
                        </span>
                      ) : canEdit ? (
                        <select
                          value={['Pending', 'Partial', 'Paid', 'Overdue'].includes(po.payment_status_agg) ? po.payment_status_agg : 'Pending'}
                          onChange={e => changePoPaymentStatus(po, e.target.value)}
                          title={`Đã TT: ${fmtVnd(po.paid_amount || 0)} | Còn lại: ${fmtVnd(po.unpaid_amount || 0)}`}
                          className={`px-2 py-1 rounded-full border text-[10px] font-bold cursor-pointer ${payMeta.cls}`}
                        >
                          <option value="Pending">{t('Chờ thanh toán', 'Pending')}</option>
                          <option value="Partial">{t('Thanh toán một phần', 'Partial')}</option>
                          <option value="Paid">{t('Đã thanh toán đủ', 'Paid')}</option>
                          <option value="Overdue">{t('Quá hạn thanh toán', 'Overdue')}</option>
                        </select>
                      ) : (
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${payMeta.cls}`}>
                          {t(payMeta.vi, payMeta.en)}
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right whitespace-nowrap space-x-1" onClick={e => e.stopPropagation()}>
                      <button
                        type="button"
                        onClick={() => onPrint({ type: 'PO', data: po })}
                        className="px-2 py-1 rounded border border-[#D6BCA5] text-[#3B281A] hover:bg-[#F8F4EC] text-[11px] font-semibold cursor-pointer"
                        title={t('In đơn đặt hàng A4', 'Print Purchase Order A4')}
                      >
                        <Printer className="w-3 h-3 inline" />
                      </button>
                      {canCreate && (
                        <button
                          type="button"
                          onClick={() => duplicatePo(po)}
                          className="px-2 py-1 rounded border border-blue-200 text-[#224B85] bg-blue-50 hover:bg-blue-100 text-[11px] font-semibold cursor-pointer"
                          title={t('Nhân bản đơn đặt hàng (Duplicate PO)', 'Duplicate Purchase Order')}
                        >
                          <CopyPlus className="w-3 h-3 inline" />
                        </button>
                      )}
                      {!isSample && canCreate && (
                        <button
                          type="button"
                          onClick={() => createPaymentRequestFromPo(po)}
                          className="px-2 py-1 rounded border border-emerald-200 text-[#234E36] bg-emerald-50 hover:bg-emerald-100 text-[11px] font-semibold cursor-pointer"
                          title={t('Tạo Giấy Đề Nghị Thanh Toán (Payment Request)', 'Create Payment Request')}
                        >
                          <FileText className="w-3 h-3 inline" />
                        </button>
                      )}
                      {!isSample && onOpenPaymentTracking && (
                        <button
                          type="button"
                          onClick={() => onOpenPaymentTracking(po.po_no)}
                          className="px-2 py-1 rounded border border-amber-200 text-amber-900 bg-amber-50 hover:bg-amber-100 text-[11px] font-semibold cursor-pointer"
                          title={t('Xem chi tiết tại Payment Tracking', 'View in Payment Tracking')}
                        >
                          <Wallet className="w-3 h-3 inline" />
                        </button>
                      )}
                      {canEdit && (
                        <>
                          <button
                            type="button"
                            onClick={() => setFormModal({ open: true, editingPoId: po.id, prefill: null })}
                            className="px-2 py-1 rounded border border-[#D6BCA5] text-[#3B281A] hover:bg-[#FAF7F2] text-[11px] font-semibold cursor-pointer"
                            title={t('Mở PO Detail', 'Open PO Detail')}
                          >
                            <Edit3 className="w-3 h-3 inline" />
                          </button>
                          {!po.ref_nk_slip_no && po.status !== 'Cancelled' && (
                            <button
                              type="button"
                              onClick={() => createNkFromPo(po)}
                              className="px-2 py-1 rounded bg-[#234E36] text-white hover:bg-[#1b3d2a] text-[11px] font-semibold cursor-pointer"
                              title={t('Tạo Phiếu Nhập Kho (NK)', 'Create Stock-In Slip (NK)')}
                            >
                              <Warehouse className="w-3 h-3 inline" />
                            </button>
                          )}
                        </>
                      )}
                      {isAdmin && (po.status === 'Draft' || po.status === 'Cancelled') && (
                        <button
                          type="button"
                          onClick={() => deletePo(po)}
                          className="px-1.5 py-1 rounded border border-red-200 text-[#9A2B26] hover:bg-red-50 text-[11px] cursor-pointer"
                          title={t('Xóa PO', 'Delete PO')}
                        >
                          <Trash2 className="w-3 h-3 inline" />
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {rows.length < total && (
          <div className="p-3 bg-[#FAF7F2] border-t border-[#E6DDD1] flex items-center justify-between text-xs">
            <span className="text-[#6e5543]">Đang hiển thị <strong>{rows.length}</strong> / {total} PO</span>
            <button
              type="button"
              onClick={() => setLimit(l => l + 50)}
              className="px-4 py-1.5 rounded-lg bg-[#3B281A] text-white font-semibold hover:bg-[#563C28] cursor-pointer"
            >
              Xem thêm
            </button>
          </div>
        )}
      </div>

      {/* Lazy PO Create / Edit Detail Modal */}
      {formModal.open && (
        <Suspense fallback={null}>
          <PurchaseOrderFormModal
            editingPoId={formModal.editingPoId}
            prefill={formModal.prefill}
            onSaved={() => loadPos()}
            onClose={() => setFormModal({ open: false })}
            onToast={onToast}
            onPrint={onPrint}
          />
        </Suspense>
      )}
    </div>
  );
}
