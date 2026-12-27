import React, { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle, CheckCircle2, Download, ExternalLink, FileCheck2,
  FileText, Plus, Printer, Search, ShieldCheck, Trash2, Wallet, X,
} from 'lucide-react';
import { apiDownload, apiGet, apiSend, AuthUser, canDo, fmtNum, fmtVnd, PrintDoc } from '../api';
import { useI18n } from '../i18n';
import NumberInput from './NumberInput';

const PaymentTermsPanel = lazy(() => import('./PaymentTermsPanel'));
const PurchaseOrderFormModal = lazy(() => import('./PurchaseOrderFormModal'));

function printPaymentRequestDoc(pr: any) {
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
  <style>
    body{font-family:Arial,sans-serif;font-size:12px;color:#111;padding:24px;line-height:1.45}
    h1{font-size:17px;text-align:center;margin:8px 0 2px;text-transform:uppercase}
    .sub{text-align:center;font-size:12px;font-weight:700;margin-bottom:14px}
    .meta{width:100%;border-collapse:collapse;margin-bottom:12px}
    .meta td{padding:4px 6px;vertical-align:top}
    .tbl{width:100%;border-collapse:collapse;margin-top:8px}
    .tbl th,.tbl td{border:1px solid #333;padding:6px 8px}
    .tbl th{background:#f3ede3;font-size:11px}
    .sigs{display:grid;grid-template-columns:repeat(3,1fr);gap:16px;margin-top:32px;text-align:center}
    .sigs .box{min-height:90px}
    @media print{button{display:none}}
  </style></head><body>
    <div style="display:flex;justify-content:space-between;font-size:11px;border-bottom:2px solid #222;padding-bottom:6px">
      <div><strong>CÔNG TY TNHH KOHNAN VIỆT NAM</strong><br/>Phòng 5F-05, Tầng 5, Lotte Mart Phú Thọ, 968 Đường 3/2, TP.HCM</div>
      <div style="text-align:right"><strong>PR No.: ${pr.pr_no}</strong><br/>Date: ${pr.pr_date}</div>
    </div>
    <h1>GIẤY ĐỀ NGHỊ THANH TOÁN</h1>
    <div class="sub">PAYMENT REQUEST FORM</div>
    <table class="meta">
      <tr><td style="width:170px"><strong>Người đề nghị / Requester:</strong></td><td>${pr.employee_name || 'Phạm Thị Thảo'}</td><td style="width:140px"><strong>Bộ phận / Dept:</strong></td><td>${pr.department || 'Benom'}</td></tr>
      <tr><td><strong>Nhà cung cấp / Payee:</strong></td><td colspan="3"><strong>${pr.supplier_name || ''}</strong></td></tr>
      <tr><td><strong>Địa chỉ / Address:</strong></td><td colspan="3">${pr.supplier_address || ''}</td></tr>
      <tr><td><strong>Tài khoản / Bank Account:</strong></td><td>${pr.bank_account || ''}</td><td><strong>Ngân hàng / Bank:</strong></td><td>${pr.bank_name || ''}</td></tr>
      <tr><td><strong>Số PO Nội bộ (BN):</strong></td><td>${(pr.po_nos || []).join(', ') || '—'}</td><td><strong>Số PO Cloud:</strong></td><td>${(pr.cloud_nos || []).join(', ') || '—'}</td></tr>
      <tr><td><strong>Hạn thanh toán / Deadline:</strong></td><td><strong>${pr.deadline || '—'}</strong></td><td><strong>Số HĐ / Contract:</strong></td><td>${pr.contract_no || '—'}</td></tr>
    </table>
    <table class="tbl">
      <thead><tr><th style="width:40px">STT</th><th>Số PO (BN / Cloud)</th><th>Đợt thanh toán</th><th>Số Hóa Đơn VAT</th><th style="text-align:right">Số tiền (VND)</th></tr></thead>
      <tbody>
        ${rowsHtml}
        <tr><td colspan="4" style="text-align:right;font-weight:700">TỔNG CỘNG / TOTAL (VND)</td><td style="text-align:right;font-weight:700;font-size:13px">${Number(pr.total_amount || 0).toLocaleString('vi-VN')}</td></tr>
      </tbody>
    </table>
    <div class="sigs">
      <div class="box"><strong>Người lập biểu / Prepared by</strong><br/><br/><br/><br/>Phạm Thị Thảo</div>
      <div class="box"><strong>Kiểm tra / Verified by</strong><br/><br/><br/><br/>Trần Thị Quỳnh Nhi</div>
      <div class="box"><strong>Phê duyệt / Approved by</strong><br/><br/><br/><br/>Hama Takeshi</div>
    </div>
    <div style="text-align:center;margin-top:20px"><button onclick="window.print()" style="padding:8px 18px;font-weight:700;cursor:pointer">In Giấy Đề Nghị Thanh Toán (Print)</button></div>
  </body></html>`);
  w.document.close();
}

interface Props {
  user: AuthUser;
  onToast: (msg: string, tone?: 'ok' | 'err') => void;
  mode?: 'both' | 'ap' | 'contracts';
  initialSearch?: string;
  onPrint?: (doc: PrintDoc) => void;
}

export default function ApContractsPanel({ user, onToast, mode = 'both', initialSearch = '', onPrint }: Props) {
  const { t } = useI18n();
  const canCreate = mode === 'contracts'
    ? (canDo(user, 'merchandise.suppliers', 'create') || canDo(user, 'merchandise.ap', 'create'))
    : canDo(user, 'merchandise.ap', 'create');
  const canUpdate = mode === 'contracts'
    ? (canDo(user, 'merchandise.suppliers', 'update') || canDo(user, 'merchandise.ap', 'update'))
    : canDo(user, 'merchandise.ap', 'update');
  const canDelete = mode === 'contracts'
    ? (canDo(user, 'merchandise.suppliers', 'delete') || canDo(user, 'merchandise.ap', 'delete'))
    : canDo(user, 'merchandise.ap', 'delete');
  const canExport = canDo(user, 'merchandise.ap', 'export') || canDo(user, 'merchandise.suppliers', 'export');

  const [tab, setTab] = useState<'payments' | 'contracts'>(mode === 'contracts' ? 'contracts' : 'payments');
  const [apSubTab, setApSubTab] = useState<'tracking' | 'terms'>('tracking');
  const [selectedPayIds, setSelectedPayIds] = useState<number[]>([]);
  const [prCreating, setPrCreating] = useState(false);
  const activeTab: 'payments' | 'contracts' = mode === 'ap' ? 'payments' : mode === 'contracts' ? 'contracts' : tab;
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<any>(null);
  const [q, setQ] = useState(initialSearch);
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [poDetailId, setPoDetailId] = useState<number | null>(null);
  const [paySortKey, setPaySortKey] = useState<string>('due_date');
  const [paySortDir, setPaySortDir] = useState<'asc' | 'desc'>('desc');
  const [conSortKey, setConSortKey] = useState<string>('partner_name');
  const [conSortDir, setConSortDir] = useState<'asc' | 'desc'>('asc');

  useEffect(() => {
    if (initialSearch) setQ(initialSearch);
  }, [initialSearch]);

  const togglePaySort = (k: string) => {
    if (paySortKey === k) setPaySortDir(d => (d === 'asc' ? 'desc' : 'asc'));
    else { setPaySortKey(k); setPaySortDir(['amount_vnd', 'due_date'].includes(k) ? 'desc' : 'asc'); }
  };
  const payArrow = (k: string) => (paySortKey === k ? (paySortDir === 'asc' ? ' ▲' : ' ▼') : '');
  const toggleConSort = (k: string) => {
    if (conSortKey === k) setConSortDir(d => (d === 'asc' ? 'desc' : 'asc'));
    else { setConSortKey(k); setConSortDir('asc'); }
  };
  const conArrow = (k: string) => (conSortKey === k ? (conSortDir === 'asc' ? ' ▲' : ' ▼') : '');

  const [showPayForm, setShowPayForm] = useState(false);
  const [editPayId, setEditPayId] = useState<number | null>(null);
  const [payForm, setPayForm] = useState({
    po_id: '' as string | number,
    po_no: '',
    po_cloud_no: '',
    payment_term_code: '',
    payment_no: 1,
    payment_pct: 50,
    supplier_code: '',
    supplier_name: '',
    payment_stage: 'Đặt cọc (Deposit)',
    amount_vnd: 0,
    trigger_date: '',
    due_date: '',
    paid_date: '',
    submit_portal_date: '',
    pr_no: '',
    status: 'Pending',
    docs_complete: false,
    invoice_ref: '',
    drive_url: '',
    notes: '',
  });

  const [showConForm, setShowConForm] = useState(false);
  const [editConId, setEditConId] = useState<number | null>(null);
  const [conForm, setConForm] = useState({
    partner_code: '',
    partner_name: '',
    contract_no: '',
    contract_type: 'Hợp đồng mua bán',
    signed_date: '',
    effective_date: '',
    expiry_date: '',
    status: 'Active',
    payment_terms: '',
    drive_url: '',
    product_category: '',
    compliance_docs: '',
    compliance_status: 'Pending',
    po_gate_required: false,
    notes: '',
  });

  const load = async (force = false) => {
    setLoading(true);
    try {
      const res = await apiGet('/api/merchandise/ap-overview', { cacheMs: 30000, force });
      setData(res);
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const summary = data?.summary || {};
  const posBrief: any[] = data?.pos_brief || [];
  const partnersBrief: any[] = data?.partners_brief || [];

  const filteredPayments = useMemo(() => {
    const list: any[] = data?.payments || [];
    const lq = q.trim().toLowerCase();
    const out = list.filter(p => {
      if (statusFilter !== 'ALL' && p.effective_status !== statusFilter) return false;
      if (lq) {
        const hay = `${p.po_no} ${p.po_cloud_no || ''} ${p.pr_no || ''} ${p.payment_term_code || ''} ${p.supplier_name} ${p.payment_stage} ${p.invoice_ref} ${p.notes}`.toLowerCase();
        if (!hay.includes(lq)) return false;
      }
      return true;
    });
    const mul = paySortDir === 'asc' ? 1 : -1;
    out.sort((a, b) => {
      if (paySortKey === 'amount_vnd') return ((Number(a.amount_vnd) || 0) - (Number(b.amount_vnd) || 0)) * mul;
      return String(a[paySortKey] || '').localeCompare(String(b[paySortKey] || ''), 'vi') * mul;
    });
    return out;
  }, [data?.payments, q, statusFilter, paySortKey, paySortDir]);

  const toggleSelectPay = (id: number) => {
    setSelectedPayIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
  };

  const handleCreatePr = async () => {
    if (!selectedPayIds.length) return;
    setPrCreating(true);
    try {
      const res = await apiSend<{ ok: boolean; pr: any }>('/api/merchandise/ap-payments/create-pr', 'POST', { payment_ids: selectedPayIds });
      onToast(t(`Đã tạo Payment Request ${res.pr?.pr_no} cho ${selectedPayIds.length} đợt thanh toán!`, `Created Payment Request ${res.pr?.pr_no}!`));
      setSelectedPayIds([]);
      await load(true);
      if (res.pr) printPaymentRequestDoc(res.pr);
    } catch (err: any) {
      onToast(err.message, 'err');
    } finally {
      setPrCreating(false);
    }
  };

  const filteredContracts = useMemo(() => {
    const list: any[] = data?.contracts || [];
    const lq = q.trim().toLowerCase();
    const out = list.filter(c => {
      if (statusFilter === 'COMP_VERIFIED' && c.compliance_status !== 'Verified') return false;
      else if (statusFilter === 'COMP_MISSING' && !(c.po_gate_required && c.compliance_status !== 'Verified')) return false;
      else if (statusFilter !== 'ALL' && statusFilter !== 'COMP_VERIFIED' && statusFilter !== 'COMP_MISSING' && c.effective_status !== statusFilter) return false;
      if (lq) {
        const hay = `${c.partner_code} ${c.partner_name} ${c.contract_no} ${c.contract_type} ${c.product_category || ''} ${c.compliance_docs || ''} ${c.notes}`.toLowerCase();
        if (!hay.includes(lq)) return false;
      }
      return true;
    });
    const mul = conSortDir === 'asc' ? 1 : -1;
    out.sort((a, b) => String(a[conSortKey] || '').localeCompare(String(b[conSortKey] || ''), 'vi') * mul);
    return out;
  }, [data?.contracts, q, statusFilter, conSortKey, conSortDir]);

  const openNewPayment = () => {
    setEditPayId(null);
    setPayForm({
      po_id: '', po_no: '', po_cloud_no: '', payment_term_code: '', payment_no: 1, payment_pct: 50,
      supplier_code: '', supplier_name: '',
      payment_stage: 'Đặt cọc (Deposit)', amount_vnd: 0, trigger_date: '', due_date: '', paid_date: '',
      submit_portal_date: '', pr_no: '',
      status: 'Pending', docs_complete: false, invoice_ref: '', drive_url: '', notes: '',
    });
    setShowPayForm(true);
  };

  const openEditPayment = (p: any) => {
    setEditPayId(p.id);
    setPayForm({
      po_id: p.po_id || '',
      po_no: p.po_no || '',
      po_cloud_no: p.po_cloud_no || '',
      payment_term_code: p.payment_term_code || '',
      payment_no: Number(p.payment_no) || 1,
      payment_pct: Number(p.payment_pct) || 0,
      supplier_code: p.supplier_code || '',
      supplier_name: p.supplier_name || '',
      payment_stage: p.payment_stage || 'Đặt cọc (Deposit)',
      amount_vnd: Number(p.amount_vnd) || 0,
      trigger_date: p.trigger_date || '',
      due_date: p.due_date || '',
      paid_date: p.paid_date || '',
      submit_portal_date: p.submit_portal_date || '',
      pr_no: p.pr_no || '',
      status: p.status || 'Pending',
      docs_complete: Boolean(p.docs_complete),
      invoice_ref: p.invoice_ref || '',
      drive_url: p.drive_url || '',
      notes: p.notes || '',
    });
    setShowPayForm(true);
  };

  const onSelectPo = (poIdStr: string) => {
    const found = posBrief.find(x => String(x.id) === poIdStr);
    if (!found) {
      setPayForm(f => ({ ...f, po_id: '', po_no: '' }));
      return;
    }
    const suggestedAmt = payForm.payment_stage.includes('Tất toán')
      ? (Number(found.balance_amount) || Number(found.total_after_vat) || 0)
      : (Number(found.deposit_amount) || Number(found.total_after_vat) || 0);
    setPayForm(f => ({
      ...f,
      po_id: found.id,
      po_no: found.po_no,
      supplier_code: found.supplier_code || '',
      supplier_name: found.supplier_name || '',
      amount_vnd: suggestedAmt,
      due_date: f.due_date || found.final_inspection_date || '',
    }));
  };

  const savePayment = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (editPayId) {
        await apiSend(`/api/merchandise/ap-payments/${editPayId}`, 'PUT', payForm);
        onToast(t('Đã cập nhật đợt thanh toán NCC!', 'Updated supplier payment!'));
      } else {
        await apiSend('/api/merchandise/ap-payments', 'POST', payForm);
        onToast(t('Đã tạo đợt thanh toán công nợ NCC!', 'Created supplier payment schedule!'));
      }
      setShowPayForm(false);
      await load(true);
    } catch (err: any) {
      onToast(err.message, 'err');
    }
  };

  const markPaid = async (p: any) => {
    try {
      await apiSend(`/api/merchandise/ap-payments/${p.id}`, 'PUT', { status: 'Paid' });
      onToast(t(`Đã đánh dấu thanh toán xong ${p.po_no || p.supplier_name}!`, 'Marked as Paid!'));
      await load(true);
    } catch (err: any) {
      onToast(err.message, 'err');
    }
  };

  const toggleDocs = async (p: any) => {
    try {
      await apiSend(`/api/merchandise/ap-payments/${p.id}`, 'PUT', { docs_complete: !p.docs_complete });
      await load(true);
    } catch (err: any) {
      onToast(err.message, 'err');
    }
  };

  const deletePayment = async (id: number) => {
    if (!window.confirm(t('Xóa khoản thanh toán này?', 'Delete this payment record?'))) return;
    try {
      await apiSend(`/api/merchandise/ap-payments/${id}`, 'DELETE');
      onToast(t('Đã xóa khoản thanh toán!', 'Payment deleted!'));
      await load(true);
    } catch (err: any) {
      onToast(err.message, 'err');
    }
  };

  const openNewContract = () => {
    setEditConId(null);
    setConForm({
      partner_code: '', partner_name: '', contract_no: '',
      contract_type: 'Hợp đồng mua bán', signed_date: '', effective_date: '', expiry_date: '',
      status: 'Active', payment_terms: '', drive_url: '',
      product_category: '', compliance_docs: '', compliance_status: 'Pending', po_gate_required: false,
      notes: '',
    });
    setShowConForm(true);
  };

  const openEditContract = (c: any) => {
    setEditConId(c.id);
    setConForm({
      partner_code: c.partner_code || '',
      partner_name: c.partner_name || '',
      contract_no: c.contract_no || '',
      contract_type: c.contract_type || 'Hợp đồng mua bán',
      signed_date: c.signed_date || '',
      effective_date: c.effective_date || '',
      expiry_date: c.expiry_date || '',
      status: c.status || 'Active',
      payment_terms: c.payment_terms || '',
      drive_url: c.drive_url || '',
      product_category: c.product_category || '',
      compliance_docs: c.compliance_docs || '',
      compliance_status: c.compliance_status || 'Pending',
      po_gate_required: Boolean(c.po_gate_required),
      notes: c.notes || '',
    });
    setShowConForm(true);
  };

  const saveContract = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (editConId) {
        await apiSend(`/api/merchandise/contracts/${editConId}`, 'PUT', conForm);
        onToast(t('Đã cập nhật hợp đồng/NDA!', 'Updated contract/NDA!'));
      } else {
        await apiSend('/api/merchandise/contracts', 'POST', conForm);
        onToast(t('Đã lưu hồ sơ hợp đồng/NDA NCC!', 'Saved supplier contract/NDA!'));
      }
      setShowConForm(false);
      await load(true);
    } catch (err: any) {
      onToast(err.message, 'err');
    }
  };

  const deleteContract = async (id: number) => {
    if (!window.confirm(t('Xóa hồ sơ hợp đồng này?', 'Delete this contract record?'))) return;
    try {
      await apiSend(`/api/merchandise/contracts/${id}`, 'DELETE');
      onToast(t('Đã xóa hợp đồng!', 'Contract deleted!'));
      await load(true);
    } catch (err: any) {
      onToast(err.message, 'err');
    }
  };

  const exportExcel = async () => {
    try {
      await apiDownload('/api/merchandise/ap-export', 'Benom_AP_Contracts.xlsx');
      onToast(t('Đã xuất Excel Công nợ & Hợp đồng NCC!', 'Exported AP & Contracts Excel!'));
    } catch (err: any) {
      onToast(err.message, 'err');
    }
  };

  const payBadge = (st: string) => {
    if (st === 'Paid') return 'bg-emerald-50 text-[#234E36] border-emerald-200';
    if (st === 'Overdue') return 'bg-rose-50 text-rose-800 border-rose-200';
    if (st === 'Approved') return 'bg-blue-50 text-[#224B85] border-blue-200';
    return 'bg-amber-50 text-amber-900 border-amber-200';
  };

  const conBadge = (st: string) => {
    if (st === 'Active') return 'bg-emerald-50 text-[#234E36] border-emerald-200';
    if (st === 'Expiring Soon') return 'bg-amber-50 text-amber-900 border-amber-200';
    if (st === 'Expired') return 'bg-rose-50 text-rose-800 border-rose-200';
    return 'bg-stone-100 text-stone-600 border-stone-200';
  };

  const compBadge = (st: string, gateRequired: boolean) => {
    if (st === 'Verified') return { cls: 'bg-emerald-50 text-[#234E36] border-emerald-200', label: t('✓ Đủ pháp lý mở PO', '✓ PO Ready') };
    if (st === 'NotRequired') return { cls: 'bg-stone-100 text-stone-600 border-stone-200', label: t('Không bắt buộc', 'Not Required') };
    if (gateRequired || st === 'Missing') return { cls: 'bg-rose-50 text-rose-800 border-rose-200', label: t('Chặn PO — Thiếu CN', 'PO Gate Blocked') };
    return { cls: 'bg-amber-50 text-amber-900 border-amber-200', label: t('Đang bổ sung', 'Pending Docs') };
  };

  return (
    <div className="space-y-4">
      {/* Pre-PO Legal Compliance Gate Banner (shown in Contracts mode) */}
      {mode === 'contracts' && (
        <div className="bg-[#FFF9F0] border border-[#E5C9A8] rounded-xl p-3.5 flex items-start gap-2.5 text-xs text-[#4E3828]">
          <ShieldCheck className="w-4 h-4 text-[#B55D3C] shrink-0 mt-0.5" />
          <div>
            <div className="font-bold text-[#2B1D13]">
              {t('Cổng Kiểm soát Pháp lý & Chứng nhận Sản phẩm trước khi ký Hợp đồng / mở PO', 'Pre-Contract & Pre-PO Legal Compliance Gate')}
            </div>
            <p className="mt-0.5 text-[11.5px] leading-relaxed">
              {t(
                'Quản lý Hợp đồng nguyên tắc, NDA và Hồ sơ pháp lý sản phẩm (Tự công bố ATTP, Phiếu kiểm nghiệm, CO/CQ, MSDS...) gắn liền với từng Nhà cung cấp — đặc biệt bắt buộc đối với hàng tiêu dùng ăn uống (Cà phê, Chocolate, Mật ong, Trà...) và hàng tiếp xúc trực tiếp với da/người trước khi tạo PO nhập kho & lên kệ.',
                'Manage Framework Contracts, NDAs, and Product Legal Certifications (Food Safety Self-Declaration, Lab Test, CO/CQ, MSDS) per Supplier — mandatory for F&B (Coffee, Chocolate, Honey) and skin/body-contact items before issuing official POs.'
              )}
            </p>
          </div>
        </div>
      )}

      {/* KPI Cards */}
      {mode === 'contracts' ? (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="bg-[#FFFDF9] border border-[#E6DAC8] rounded-xl p-3.5 shadow-sm">
            <div className="flex items-center justify-between text-[11px] font-semibold text-[#7A6656]">
              <span>{t('Hợp đồng & Hồ sơ hiệu lực', 'Active Contracts & Docs')}</span>
              <FileText className="w-3.5 h-3.5 text-[#4E2C61]" />
            </div>
            <div className="text-lg font-extrabold text-[#3B281A] font-mono mt-1">
              {fmtNum(summary.active_contracts || 0)} <span className="text-xs font-normal text-[#7A6656]">/ {summary.total_contracts || 0}</span>
            </div>
          </div>
          <div className="bg-[#FFFDF9] border border-[#E6DAC8] rounded-xl p-3.5 shadow-sm">
            <div className="flex items-center justify-between text-[11px] font-semibold text-[#7A6656]">
              <span>{t('Đủ hồ sơ pháp lý mở PO', 'PO-Ready (Verified)')}</span>
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-700" />
            </div>
            <div className="text-lg font-extrabold text-emerald-700 font-mono mt-1">{fmtNum(summary.compliance_verified_count || 0)}</div>
          </div>
          <div className="bg-[#FFFDF9] border border-[#E6DAC8] rounded-xl p-3.5 shadow-sm">
            <div className="flex items-center justify-between text-[11px] font-semibold text-[#7A6656]">
              <span>{t('Thiếu Chứng nhận (Chặn PO)', 'Missing Certs (PO Gate)')}</span>
              <AlertTriangle className="w-3.5 h-3.5 text-rose-700" />
            </div>
            <div className={`text-lg font-extrabold font-mono mt-1 ${(summary.compliance_missing_count || 0) > 0 ? 'text-rose-700' : 'text-[#234E36]'}`}>
              {fmtNum(summary.compliance_missing_count || 0)}
            </div>
          </div>
          <div className="bg-[#FFFDF9] border border-[#E6DAC8] rounded-xl p-3.5 shadow-sm">
            <div className="flex items-center justify-between text-[11px] font-semibold text-[#7A6656]">
              <span>{t('HĐ sắp hết hạn / Đã hết hạn', 'Expiring ≤30d / Expired')}</span>
              <FileCheck2 className="w-3.5 h-3.5 text-amber-700" />
            </div>
            <div className="text-lg font-extrabold text-[#3B281A] font-mono mt-1">
              <span className="text-amber-700">{summary.expiring_30d_count || 0}</span>
              <span className="text-xs font-normal text-[#7A6656]"> / </span>
              <span className="text-rose-700">{summary.expired_contracts_count || 0}</span>
            </div>
          </div>
        </div>
      ) : (
        <div className={`grid grid-cols-2 ${mode === 'ap' ? 'lg:grid-cols-3' : 'lg:grid-cols-4'} gap-3`}>
          <div className="bg-[#FFFDF9] border border-[#E6DAC8] rounded-xl p-3.5 shadow-sm">
            <div className="flex items-center justify-between text-[11px] font-semibold text-[#7A6656]">
              <span>{t('Tổng công nợ chưa trả', 'Total Unpaid AP')}</span>
              <Wallet className="w-3.5 h-3.5 text-[#224B85]" />
            </div>
            <div className="text-lg font-extrabold text-[#224B85] font-mono mt-1">{fmtVnd(summary.total_unpaid_vnd || 0)}</div>
            <div className="text-[10px] text-[#7A6656] mt-0.5">
              {t('Đến hạn 7 ngày:', 'Due ≤7d:')} <b className="text-amber-800">{summary.due_7d_count || 0}</b>
            </div>
          </div>

          <div className="bg-[#FFFDF9] border border-[#E6DAC8] rounded-xl p-3.5 shadow-sm">
            <div className="flex items-center justify-between text-[11px] font-semibold text-[#7A6656]">
              <span>{t('Quá hạn thanh toán', 'Overdue AP')}</span>
              <AlertTriangle className="w-3.5 h-3.5 text-rose-700" />
            </div>
            <div className={`text-lg font-extrabold font-mono mt-1 ${summary.overdue_count > 0 ? 'text-rose-700' : 'text-[#234E36]'}`}>
              {fmtNum(summary.overdue_count || 0)} {t('khoản', 'items')}
            </div>
            <div className="text-[10px] text-[#7A6656] mt-0.5">{fmtVnd(summary.overdue_vnd || 0)}</div>
          </div>

          <div className="bg-[#FFFDF9] border border-[#E6DAC8] rounded-xl p-3.5 shadow-sm">
            <div className="flex items-center justify-between text-[11px] font-semibold text-[#7A6656]">
              <span>{t('Thiếu chứng từ thanh toán', 'Missing AP Docs')}</span>
              <FileCheck2 className="w-3.5 h-3.5 text-amber-700" />
            </div>
            <div className={`text-lg font-extrabold font-mono mt-1 ${summary.docs_missing_count > 0 ? 'text-amber-800' : 'text-[#234E36]'}`}>
              {fmtNum(summary.docs_missing_count || 0)}
            </div>
            <div className="text-[10px] text-[#7A6656] mt-0.5">{t('Cần đủ HĐ/PO/NK trước chuyển ACC', 'Required before ACC payout')}</div>
          </div>

          {mode === 'both' && (
            <div className="bg-[#FFFDF9] border border-[#E6DAC8] rounded-xl p-3.5 shadow-sm">
              <div className="flex items-center justify-between text-[11px] font-semibold text-[#7A6656]">
                <span>{t('Hợp đồng & NDA NCC', 'Supplier Contracts')}</span>
                <FileText className="w-3.5 h-3.5 text-[#4E2C61]" />
              </div>
              <div className="text-lg font-extrabold text-[#3B281A] font-mono mt-1">
                {fmtNum(summary.active_contracts || 0)} <span className="text-xs font-normal text-[#7A6656]">/ {summary.total_contracts || 0}</span>
              </div>
              <div className="text-[10px] text-[#7A6656] mt-0.5">
                {t('Sắp hết hạn ≤30N:', 'Expiring ≤30d:')} <b className="text-amber-800">{summary.expiring_30d_count || 0}</b> • {t('Hết hạn:', 'Expired:')} <b className="text-rose-700">{summary.expired_contracts_count || 0}</b>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Toolbar */}
      <div className="bg-white border border-[#E6DDD1] rounded-xl p-3 flex flex-wrap items-center justify-between gap-2">
        {mode === 'both' ? (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => { setTab('payments'); setStatusFilter('ALL'); }}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${activeTab === 'payments' ? 'bg-[#3B281A] text-white' : 'bg-[#F4ECE0] text-[#3B281A] hover:bg-[#E8DBC8]'}`}
            >
              {t(`Công nợ & Lịch TT (${summary.total_payments || 0})`, `AP Payments (${summary.total_payments || 0})`)}
            </button>
            <button
              type="button"
              onClick={() => { setTab('contracts'); setStatusFilter('ALL'); }}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${activeTab === 'contracts' ? 'bg-[#3B281A] text-white' : 'bg-[#F4ECE0] text-[#3B281A] hover:bg-[#E8DBC8]'}`}
            >
              {t(`Hợp đồng & NDA (${summary.total_contracts || 0})`, `Contracts & NDA (${summary.total_contracts || 0})`)}
            </button>
          </div>
        ) : mode === 'ap' ? (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setApSubTab('tracking')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${apSubTab === 'tracking' ? 'bg-[#3B281A] text-white' : 'bg-[#F4ECE0] text-[#3B281A] hover:bg-[#E8DBC8]'}`}
            >
              {t(`Payment Tracking (${summary.total_payments || 0})`, `Payment Tracking (${summary.total_payments || 0})`)}
            </button>
            <button
              type="button"
              onClick={() => setApSubTab('terms')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${apSubTab === 'terms' ? 'bg-[#3B281A] text-white' : 'bg-[#F4ECE0] text-[#3B281A] hover:bg-[#E8DBC8]'}`}
            >
              {t('Payment Terms & Gán NCC', 'Payment Terms & Suppliers')}
            </button>
          </div>
        ) : (
          <div className="text-xs font-bold text-[#3B281A] flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4 text-[#4E2C61]" />
            <span>
              {t(`Hợp đồng, NDA & Chứng nhận Pháp lý SP (${summary.total_contracts || 0})`, `Supplier Contracts, NDA & Product Compliance (${summary.total_contracts || 0})`)}
            </span>
          </div>
        )}

        {!(mode === 'ap' && apSubTab === 'terms') && (
          <div className="flex flex-wrap items-center gap-2">
            {activeTab === 'payments' && selectedPayIds.length > 0 && canUpdate && (
              <button
                type="button"
                disabled={prCreating}
                onClick={handleCreatePr}
                className="px-3 py-1.5 rounded-lg bg-[#234E36] text-white text-xs font-bold hover:bg-[#1a3a28] inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
              >
                <Printer className="w-3.5 h-3.5" />
                {prCreating
                  ? t('Đang tạo PR...', 'Creating PR...')
                  : t(`Tạo & In Payment Request (${selectedPayIds.length})`, `Create & Print PR (${selectedPayIds.length})`)}
              </button>
            )}
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#8E7C6D] absolute left-2.5 top-2" />
              <input
                value={q}
                onChange={e => setQ(e.target.value)}
                placeholder={activeTab === 'payments' ? t('Tìm BN PO, PO Cloud, PR, NCC...', 'Search BN PO, Cloud PO, PR, supplier...') : t('Tìm NCC, HĐ, danh mục SP, ATTP...', 'Search supplier, contract, cert...')}
                className="pl-8 pr-2.5 py-1.5 rounded-lg border border-[#D6BCA5] text-xs w-52"
              />
            </div>
            <select
              value={statusFilter}
              onChange={e => setStatusFilter(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] text-xs bg-white"
            >
              <option value="ALL">{t('Tất cả trạng thái', 'All Status')}</option>
              {activeTab === 'payments' ? (
                <>
                  <option value="Overdue">{t('Quá hạn', 'Overdue')}</option>
                  <option value="Pending">{t('Chờ thanh toán', 'Pending')}</option>
                  <option value="Approved">{t('Đã duyệt chi', 'Approved')}</option>
                  <option value="Paid">{t('Đã thanh toán', 'Paid')}</option>
                </>
              ) : (
                <>
                  <option value="Active">{t('HĐ còn hiệu lực', 'Active')}</option>
                  <option value="Expiring Soon">{t('Sắp hết hạn (≤30N)', 'Expiring ≤30d')}</option>
                  <option value="Expired">{t('Đã hết hạn', 'Expired')}</option>
                  <option value="COMP_VERIFIED">{t('✓ Đủ pháp lý mở PO', '✓ PO Ready (Verified)')}</option>
                  <option value="COMP_MISSING">{t('⚠ Thiếu CN — Chặn PO', '⚠ PO Gate Blocked')}</option>
                </>
              )}
            </select>
            {canExport && (
              <button
                type="button"
                onClick={exportExcel}
                className="px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white text-[#3B281A] text-xs font-semibold hover:bg-[#FAF7F2] inline-flex items-center gap-1 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" /> Excel
              </button>
            )}
            {canCreate && (
              <button
                type="button"
                onClick={() => activeTab === 'payments' ? openNewPayment() : openNewContract()}
                className="px-3 py-1.5 rounded-lg bg-[#224B85] text-white text-xs font-bold hover:bg-[#1a3a68] inline-flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                {activeTab === 'payments' ? t('Thêm đợt thanh toán', 'Add Payment') : t('Thêm HĐ / Chứng nhận SP', 'Add Contract / Cert')}
              </button>
            )}
          </div>
        )}
      </div>

      {/* Payment Terms Tab (when mode === 'ap' && apSubTab === 'terms') */}
      {mode === 'ap' && apSubTab === 'terms' ? (
        <Suspense fallback={<div className="p-8 text-center text-xs text-[#6e5543] bg-white rounded-xl border border-[#E6DDD1]">{t('Đang tải Payment Terms...', 'Loading Payment Terms...')}</div>}>
          <PaymentTermsPanel canEdit={canUpdate || canCreate} canDelete={canDelete} onToast={onToast} />
        </Suspense>
      ) : (
      /* Table */
      <div className="bg-white border border-[#E6DDD1] rounded-xl overflow-hidden shadow-sm">
        <div className="overflow-x-auto">
          {activeTab === 'payments' ? (
            <table className="w-full text-xs">
              <thead className="bg-[#F6EFE4] text-[#6e5543] border-b border-[#E6DDD1]">
                <tr>
                  <th className="py-2.5 px-2 text-center w-8" title={t('Chọn tạo Payment Request', 'Select for Payment Request')}>{t('Chọn', 'Select')}</th>
                  <th onClick={() => togglePaySort('po_no')} className="py-2.5 px-3 text-left cursor-pointer hover:text-[#3B281A] select-none">{t('Mã PO Nội bộ / PO Cloud', 'Internal PO / Cloud PO')}{payArrow('po_no')}</th>
                  <th onClick={() => togglePaySort('supplier_name')} className="py-2.5 px-3 text-left cursor-pointer hover:text-[#3B281A] select-none">{t('Nhà cung cấp & Điều khoản', 'Supplier & Payment Term')}{payArrow('supplier_name')}</th>
                  <th onClick={() => togglePaySort('payment_stage')} className="py-2.5 px-3 text-left cursor-pointer hover:text-[#3B281A] select-none">{t('Đợt thanh toán (%)', 'Payment Tranche (%)')}{payArrow('payment_stage')}</th>
                  <th onClick={() => togglePaySort('amount_vnd')} className="py-2.5 px-3 text-right cursor-pointer hover:text-[#3B281A] select-none">{t('Số tiền thanh toán', 'Payment Amount')}{payArrow('amount_vnd')}</th>
                  <th onClick={() => togglePaySort('due_date')} className="py-2.5 px-3 text-left cursor-pointer hover:text-[#3B281A] select-none">{t('Ngày kích hoạt / Hạn thanh toán', 'Trigger Date / Due Date')}{payArrow('due_date')}</th>
                  <th onClick={() => togglePaySort('pr_no')} className="py-2.5 px-3 text-left cursor-pointer hover:text-[#3B281A] select-none">{t('Mã Payment Request / Portal', 'Payment Request No. / Portal')}{payArrow('pr_no')}</th>
                  <th onClick={() => togglePaySort('effective_status')} className="py-2.5 px-3 text-center cursor-pointer hover:text-[#3B281A] select-none">{t('Trạng thái thanh toán', 'Payment Status')}{payArrow('effective_status')}</th>
                  <th className="py-2.5 px-3 text-right">{t('Thao tác', 'Actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFE7DC]">
                {loading ? (
                  <tr><td colSpan={9} className="py-8 text-center text-[#6e5543]">{t('Đang tải Payment Tracking...', 'Loading Payment Tracking...')}</td></tr>
                ) : filteredPayments.length === 0 ? (
                  <tr><td colSpan={9} className="py-8 text-center text-[#6e5543]">{t('Chưa có đợt thanh toán nào.', 'No payment schedules yet.')}</td></tr>
                ) : filteredPayments.map(p => (
                  <tr key={p.id} className={`hover:bg-[#FAF7F2] ${selectedPayIds.includes(p.id) ? 'bg-blue-50/50' : ''}`}>
                    <td className="py-2.5 px-2 text-center">
                      <input
                        type="checkbox"
                        checked={selectedPayIds.includes(p.id)}
                        onChange={() => toggleSelectPay(p.id)}
                        className="accent-[#234E36] cursor-pointer"
                      />
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      {p.po_id ? (
                        <button
                          type="button"
                          onClick={() => setPoDetailId(Number(p.po_id))}
                          className="font-mono font-bold text-[#224B85] hover:underline bg-amber-50 hover:bg-amber-100 px-2 py-0.5 rounded border border-amber-200 cursor-pointer"
                          title={t('Nhấp để mở chi tiết PO (PO Detail)', 'Click to open PO Detail')}
                        >
                          {p.po_no || '—'}
                        </button>
                      ) : (
                        <div className="font-mono font-bold text-[#3B281A]">{p.po_no || '—'}</div>
                      )}
                      {p.po_cloud_no && <div className="text-[10px] font-mono text-[#224B85] mt-0.5">Cloud: {p.po_cloud_no}</div>}
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="font-semibold text-[#3B281A] max-w-[180px] truncate" title={p.supplier_name}>{p.supplier_name}</div>
                      {p.payment_term_code && (
                        <span className="inline-block mt-0.5 px-1.5 py-0.2 rounded bg-blue-50 text-[#224B85] border border-blue-200 font-mono text-[10px] font-bold">
                          {p.payment_term_code}
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="font-semibold text-[#3B281A]">
                        {p.payment_stage} {Number(p.payment_pct) > 0 ? `(${p.payment_pct}%)` : ''}
                      </div>
                      {p.invoice_ref && <div className="text-[10px] font-mono text-[#6e5543]">HĐ: {p.invoice_ref}</div>}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono font-bold text-[#224B85] whitespace-nowrap">{fmtVnd(p.amount_vnd)}</td>
                    <td className="py-2.5 px-3 font-mono text-[11px] whitespace-nowrap">
                      {p.trigger_date && <div className="text-[10px] text-[#7A6351]">Trg: {p.trigger_date}</div>}
                      <div className={p.is_overdue ? 'text-rose-700 font-bold' : p.is_due_7d ? 'text-amber-800 font-bold' : 'text-[#3B281A]'}>
                        Due: {p.due_date || '—'}
                      </div>
                      {p.paid_date && <div className="text-[10px] text-[#234E36]">Paid: {p.paid_date}</div>}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[11px] whitespace-nowrap">
                      {p.pr_no ? <div className="font-bold text-[#234E36]">{p.pr_no}</div> : <span className="text-[#A08F80]">—</span>}
                      {p.submit_portal_date && <div className="text-[10px] text-[#6e5543]">Portal: {p.submit_portal_date}</div>}
                    </td>
                    <td className="py-2.5 px-3 text-center">
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${payBadge(p.effective_status)}`}>
                        {p.effective_status}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right whitespace-nowrap space-x-1">
                      {canUpdate && p.status !== 'Paid' && (
                        <button type="button" onClick={() => markPaid(p)} className="px-2 py-1 rounded bg-[#234E36] text-white text-[10px] font-bold hover:bg-[#1a3a28] cursor-pointer" title={t('Đánh dấu đã trả', 'Mark Paid')}>
                          <CheckCircle2 className="w-3 h-3 inline mr-0.5" />Paid
                        </button>
                      )}
                      {canUpdate && (
                        <button type="button" onClick={() => openEditPayment(p)} className="px-2 py-1 rounded border border-[#D6BCA5] text-[#3B281A] text-[10px] font-semibold hover:bg-[#F4ECE0] cursor-pointer">
                          {t('Sửa', 'Edit')}
                        </button>
                      )}
                      {canDelete && (
                        <button type="button" onClick={() => deletePayment(p.id)} className="p-1 rounded text-rose-700 hover:bg-rose-50 cursor-pointer">
                          <Trash2 className="w-3.5 h-3.5 inline" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <table className="w-full text-xs">
              <thead className="bg-[#F6EFE4] text-[#6e5543] border-b border-[#E6DDD1]">
                <tr>
                  <th onClick={() => toggleConSort('partner_name')} className="py-2.5 px-3 text-left cursor-pointer hover:text-[#3B281A] select-none">{t('Nhà cung cấp', 'Supplier')}{conArrow('partner_name')}</th>
                  <th onClick={() => toggleConSort('contract_no')} className="py-2.5 px-3 text-left cursor-pointer hover:text-[#3B281A] select-none">{t('Số hợp đồng / Loại hồ sơ', 'Contract No. / Document Type')}{conArrow('contract_no')}</th>
                  <th onClick={() => toggleConSort('product_category')} className="py-2.5 px-3 text-left cursor-pointer hover:text-[#3B281A] select-none">{t('Danh mục sản phẩm & Chứng nhận pháp lý', 'Product Category & Legal Certifications')}{conArrow('product_category')}</th>
                  <th onClick={() => toggleConSort('expiry_date')} className="py-2.5 px-3 text-left cursor-pointer hover:text-[#3B281A] select-none">{t('Ngày ký / Ngày hết hạn', 'Signed Date / Expiry Date')}{conArrow('expiry_date')}</th>
                  <th onClick={() => toggleConSort('compliance_status')} className="py-2.5 px-3 text-center cursor-pointer hover:text-[#3B281A] select-none">{t('Cổng pháp lý mở PO', 'PO Legal Gate')}{conArrow('compliance_status')}</th>
                  <th onClick={() => toggleConSort('effective_status')} className="py-2.5 px-3 text-center cursor-pointer hover:text-[#3B281A] select-none">{t('Hiệu lực hợp đồng', 'Contract Status')}{conArrow('effective_status')}</th>
                  <th className="py-2.5 px-3 text-right">{t('Thao tác', 'Actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFE7DC]">
                {loading ? (
                  <tr><td colSpan={7} className="py-8 text-center text-[#6e5543]">{t('Đang tải hợp đồng & hồ sơ pháp lý...', 'Loading contracts & compliance docs...')}</td></tr>
                ) : filteredContracts.length === 0 ? (
                  <tr><td colSpan={7} className="py-8 text-center text-[#6e5543]">{t('Chưa có hợp đồng / hồ sơ chứng nhận SP nào được lưu.', 'No supplier contracts or compliance docs recorded yet.')}</td></tr>
                ) : filteredContracts.map(c => {
                  const cb = compBadge(c.compliance_status, Boolean(c.po_gate_required));
                  return (
                    <tr key={c.id} className="hover:bg-[#FAF7F2]">
                      <td className="py-2.5 px-3">
                        <div className="font-bold text-[#3B281A]">{c.partner_name}</div>
                        {c.partner_code && <div className="text-[10px] font-mono text-[#6e5543]">{c.partner_code}</div>}
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-mono font-bold text-[#224B85]">{c.contract_no || '—'}</div>
                        <div className="text-[11px] text-[#6e5543]">{c.contract_type}</div>
                      </td>
                      <td className="py-2.5 px-3 text-[11px] text-[#3B281A] max-w-[230px]">
                        <div className="font-semibold truncate">{c.product_category || '—'}</div>
                        {c.compliance_docs && (
                          <div className="text-[10px] text-[#6e5543] truncate" title={c.compliance_docs}>
                            {c.compliance_docs}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[11px]">
                        <div>{t('Ký:', 'Sign:')} {c.signed_date || '—'}</div>
                        <div className={c.is_expired ? 'text-rose-700 font-bold' : c.is_expiring_30d ? 'text-amber-800 font-bold' : 'text-[#234E36]'}>
                          {t('Hạn:', 'Exp:')} {c.expiry_date || t('Vô thời hạn', 'Open')}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-center">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border whitespace-nowrap ${cb.cls}`}>
                          {cb.label}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-center">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${conBadge(c.effective_status)}`}>
                          {c.effective_status}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap space-x-1">
                        {c.drive_url && (
                          <a href={c.drive_url} target="_blank" rel="noreferrer" className="inline-flex items-center px-2 py-1 rounded border border-[#D6BCA5] text-[#224B85] text-[10px] font-semibold hover:bg-blue-50">
                            <ExternalLink className="w-3 h-3 mr-0.5" />Drive
                          </a>
                        )}
                        {canUpdate && (
                          <button type="button" onClick={() => openEditContract(c)} className="px-2 py-1 rounded border border-[#D6BCA5] text-[#3B281A] text-[10px] font-semibold hover:bg-[#F4ECE0] cursor-pointer">
                            {t('Sửa', 'Edit')}
                          </button>
                        )}
                        {canDelete && (
                          <button type="button" onClick={() => deleteContract(c.id)} className="p-1 rounded text-rose-700 hover:bg-rose-50 cursor-pointer">
                            <Trash2 className="w-3.5 h-3.5 inline" />
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
      )}

      {/* Payment Modal */}
      {showPayForm && (
        <div className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-3">
          <form onSubmit={savePayment} className="bg-white rounded-2xl border border-[#D6BCA5] shadow-xl max-w-lg w-full p-5 space-y-3 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-[#EFE7DC] pb-2">
              <h3 className="font-bold text-sm text-[#3B281A]">
                {editPayId ? t('Cập nhật khoản thanh toán NCC', 'Edit Supplier Payment') : t('Tạo lịch thanh toán công nợ NCC', 'New Supplier Payment')}
              </h3>
              <button type="button" onClick={() => setShowPayForm(false)} className="p-1 text-[#6e5543] hover:text-[#3B281A] cursor-pointer"><X className="w-4 h-4" /></button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <label className="block sm:col-span-2">
                <span className="font-semibold text-[#6e5543]">{t('Chọn nhanh từ PO sẵn có', 'Link to Purchase Order')}</span>
                <select
                  value={String(payForm.po_id)}
                  onChange={e => onSelectPo(e.target.value)}
                  className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5]"
                >
                  <option value="">{t('-- Chọn PO (tùy chọn) --', '-- Select PO (optional) --')}</option>
                  {posBrief.map(po => (
                    <option key={po.id} value={po.id}>{po.po_no} — {po.supplier_name} ({fmtVnd(po.total_after_vat)})</option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="font-semibold text-[#6e5543]">{t('Nhà cung cấp *', 'Supplier *')}</span>
                <input required value={payForm.supplier_name} onChange={e => setPayForm(f => ({ ...f, supplier_name: e.target.value }))} className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5]" />
              </label>
              <label className="block">
                <span className="font-semibold text-[#6e5543]">{t('Đợt thanh toán', 'Payment Stage')}</span>
                <select value={payForm.payment_stage} onChange={e => setPayForm(f => ({ ...f, payment_stage: e.target.value }))} className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5]">
                  <option value="Đặt cọc (Deposit)">Đặt cọc (Deposit)</option>
                  <option value="Thanh toán đợt 2">Thanh toán đợt 2</option>
                  <option value="Tất toán (Balance)">Tất toán (Balance)</option>
                  <option value="Khác">Khác</option>
                </select>
              </label>
              <label className="block">
                <span className="font-semibold text-[#6e5543]">{t('Số tiền (VND) *', 'Amount (VND) *')}</span>
                <NumberInput value={payForm.amount_vnd} onChange={v => setPayForm(f => ({ ...f, amount_vnd: v }))} className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] font-mono" />
              </label>
              <label className="block">
                <span className="font-semibold text-[#6e5543]">{t('Số PO Nội bộ (BN)', 'BN PO No.')}</span>
                <input value={payForm.po_no} onChange={e => setPayForm(f => ({ ...f, po_no: e.target.value }))} className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] font-mono" />
              </label>
              <label className="block">
                <span className="font-semibold text-[#224B85]">{t('Số PO Cloud', 'PO Cloud No.')}</span>
                <input value={payForm.po_cloud_no} onChange={e => setPayForm(f => ({ ...f, po_cloud_no: e.target.value }))} className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-blue-300 font-mono" />
              </label>
              <label className="block">
                <span className="font-semibold text-[#6e5543]">{t('Mã Payment Term', 'Payment Term')}</span>
                <input value={payForm.payment_term_code} onChange={e => setPayForm(f => ({ ...f, payment_term_code: e.target.value }))} placeholder="2T-10 / 1T-30..." className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] font-mono" />
              </label>
              <label className="block">
                <span className="font-semibold text-[#6e5543]">{t('% Thanh toán đợt này', 'Payment %')}</span>
                <NumberInput format={false} value={payForm.payment_pct} onChange={v => setPayForm(f => ({ ...f, payment_pct: v }))} className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] font-mono" />
              </label>
              <label className="block">
                <span className="font-semibold text-[#6e5543]">{t('Trigger Date (PO / Giao)', 'Trigger Date')}</span>
                <input type="date" value={payForm.trigger_date} onChange={e => setPayForm(f => ({ ...f, trigger_date: e.target.value }))} className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5]" />
              </label>
              <label className="block">
                <span className="font-semibold text-[#6e5543]">{t('Hạn thanh toán (Due Date)', 'Due Date')}</span>
                <input type="date" value={payForm.due_date} onChange={e => setPayForm(f => ({ ...f, due_date: e.target.value }))} className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5]" />
              </label>
              <label className="block">
                <span className="font-semibold text-[#6e5543]">{t('Ngày gửi Portal', 'Submit Portal Date')}</span>
                <input type="date" value={payForm.submit_portal_date} onChange={e => setPayForm(f => ({ ...f, submit_portal_date: e.target.value }))} className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5]" />
              </label>
              <label className="block">
                <span className="font-semibold text-[#6e5543]">{t('Số PR (Payment Request)', 'PR No.')}</span>
                <input value={payForm.pr_no} onChange={e => setPayForm(f => ({ ...f, pr_no: e.target.value }))} className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] font-mono" />
              </label>
              <label className="block">
                <span className="font-semibold text-[#6e5543]">{t('Trạng thái', 'Status')}</span>
                <select value={payForm.status} onChange={e => setPayForm(f => ({ ...f, status: e.target.value }))} className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5]">
                  <option value="Pending">Pending</option>
                  <option value="Approved">Approved</option>
                  <option value="Paid">Paid</option>
                </select>
              </label>
              <label className="block">
                <span className="font-semibold text-[#6e5543]">{t('Số hóa đơn GTGT', 'VAT Invoice Ref')}</span>
                <input value={payForm.invoice_ref} onChange={e => setPayForm(f => ({ ...f, invoice_ref: e.target.value }))} className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5]" />
              </label>
              <label className="block sm:col-span-2">
                <span className="font-semibold text-[#6e5543]">{t('Link chứng từ Google Drive', 'Google Drive Link')}</span>
                <input value={payForm.drive_url} onChange={e => setPayForm(f => ({ ...f, drive_url: e.target.value }))} placeholder="https://drive.google.com/..." className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5]" />
              </label>
              <label className="sm:col-span-2 inline-flex items-center gap-2 font-semibold text-[#3B281A]">
                <input type="checkbox" checked={payForm.docs_complete} onChange={e => setPayForm(f => ({ ...f, docs_complete: e.target.checked }))} />
                {t('Đã đủ bộ chứng từ (PO + Hóa đơn + Phiếu NK/BBBG) sẵn sàng chuyển Kế toán', 'Full document set ready for Accounting')}
              </label>
              <label className="block sm:col-span-2">
                <span className="font-semibold text-[#6e5543]">{t('Ghi chú', 'Notes')}</span>
                <textarea rows={2} value={payForm.notes} onChange={e => setPayForm(f => ({ ...f, notes: e.target.value }))} className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5]" />
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-[#EFE7DC]">
              <button type="button" onClick={() => setShowPayForm(false)} className="px-3 py-1.5 rounded-lg border border-[#D6BCA5] text-xs font-semibold cursor-pointer">{t('Hủy', 'Cancel')}</button>
              <button type="submit" className="px-4 py-1.5 rounded-lg bg-[#224B85] text-white text-xs font-bold hover:bg-[#1a3a68] cursor-pointer">{t('Lưu thanh toán', 'Save Payment')}</button>
            </div>
          </form>
        </div>
      )}

      {/* Contract Modal */}
      {showConForm && (
        <div className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-3">
          <form onSubmit={saveContract} className="bg-white rounded-2xl border border-[#D6BCA5] shadow-xl max-w-lg w-full p-5 space-y-3 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-[#EFE7DC] pb-2">
              <h3 className="font-bold text-sm text-[#3B281A]">
                {editConId ? t('Cập nhật Hợp đồng / NDA', 'Edit Contract / NDA') : t('Thêm Hợp đồng / NDA Nhà Cung Cấp', 'Add Supplier Contract / NDA')}
              </h3>
              <button type="button" onClick={() => setShowConForm(false)} className="p-1 text-[#6e5543] hover:text-[#3B281A] cursor-pointer"><X className="w-4 h-4" /></button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <label className="block sm:col-span-2">
                <span className="font-semibold text-[#6e5543]">{t('Chọn NCC từ Danh bạ', 'Pick from Supplier Directory')}</span>
                <select
                  value={conForm.partner_code}
                  onChange={e => {
                    const pt = partnersBrief.find(x => x.code === e.target.value);
                    if (pt) setConForm(f => ({ ...f, partner_code: pt.code, partner_name: pt.name, payment_terms: f.payment_terms || pt.payment_terms || '', contract_no: f.contract_no || pt.contract_no || '' }));
                    else setConForm(f => ({ ...f, partner_code: e.target.value }));
                  }}
                  className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5]"
                >
                  <option value="">{t('-- Chọn NCC --', '-- Select Supplier --')}</option>
                  {partnersBrief.map(pt => <option key={pt.code} value={pt.code}>{pt.code} — {pt.name}</option>)}
                </select>
              </label>
              <label className="block">
                <span className="font-semibold text-[#6e5543]">{t('Tên Nhà cung cấp *', 'Supplier Name *')}</span>
                <input required value={conForm.partner_name} onChange={e => setConForm(f => ({ ...f, partner_name: e.target.value }))} className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5]" />
              </label>
              <label className="block">
                <span className="font-semibold text-[#6e5543]">{t('Loại hồ sơ', 'Document Type')}</span>
                <select value={conForm.contract_type} onChange={e => setConForm(f => ({ ...f, contract_type: e.target.value }))} className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5]">
                  <option value="Hợp đồng mua bán">Hợp đồng mua bán / Nguyên tắc</option>
                  <option value="NDA">Thỏa thuận bảo mật (NDA)</option>
                  <option value="HĐ Ký gửi">Hợp đồng Ký gửi (Consignment)</option>
                  <option value="Công bố ATTP / Kiểm nghiệm">Tự công bố ATTP / Kiểm nghiệm SP</option>
                  <option value="Chứng nhận CO/CQ / MSDS">Chứng nhận SP (CO/CQ, MSDS, Hợp quy)</option>
                  <option value="Phụ lục giá">Phụ lục báo giá</option>
                  <option value="Hồ sơ pháp lý">Hồ sơ pháp lý (ĐKKD/Thuế)</option>
                </select>
              </label>
              <label className="block">
                <span className="font-semibold text-[#6e5543]">{t('Danh mục sản phẩm áp dụng', 'Product Category Scope')}</span>
                <select value={conForm.product_category} onChange={e => setConForm(f => ({ ...f, product_category: e.target.value, po_gate_required: /F&B|Tiếp xúc/i.test(e.target.value) ? true : f.po_gate_required }))} className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5]">
                  <option value="">{t('-- Chọn danh mục hàng --', '-- Select category --')}</option>
                  <option value="F&B (Cà phê / Chocolate / Mật ong / Trà)">F&amp;B (Cà phê / Chocolate / Mật ong / Trà)</option>
                  <option value="Tiếp xúc da / Hương thơm (Nến / Tinh dầu / Care)">Tiếp xúc da / Hương thơm (Nến / Tinh dầu / Care)</option>
                  <option value="Tiếp xúc thực phẩm (Gốm / Ly / Chén / Bát)">Tiếp xúc thực phẩm (Gốm / Ly / Chén / Bát)</option>
                  <option value="Nội thất & Dệt may">Nội thất &amp; Dệt may</option>
                  <option value="Đồ trang trí / Quà tặng / Khác">Đồ trang trí / Quà tặng / Khác</option>
                </select>
              </label>
              <label className="block">
                <span className="font-semibold text-[#6e5543]">{t('Trạng thái pháp lý SP (PO Gate)', 'Product Compliance Status')}</span>
                <select value={conForm.compliance_status} onChange={e => setConForm(f => ({ ...f, compliance_status: e.target.value }))} className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5]">
                  <option value="Verified">{t('✓ Đã thẩm định — Đủ điều kiện mở PO', '✓ Verified — PO Ready')}</option>
                  <option value="Pending">{t('Đang bổ sung hồ sơ', 'Pending Docs')}</option>
                  <option value="Missing">{t('Thiếu chứng nhận — Chặn mở PO', 'Missing — Block PO')}</option>
                  <option value="NotRequired">{t('Không bắt buộc chứng nhận riêng', 'Not Required')}</option>
                </select>
              </label>
              <label className="block sm:col-span-2">
                <span className="font-semibold text-[#6e5543]">{t('Chi tiết giấy tờ pháp lý (Công bố ATTP, Kiểm nghiệm, CO/CQ, MSDS...)', 'Legal Certs Checklist (Food Safety, Lab Test, CO/CQ, MSDS...)')}</span>
                <input value={conForm.compliance_docs} onChange={e => setConForm(f => ({ ...f, compliance_docs: e.target.value }))} placeholder="VD: Bản tự công bố ATTP số 01/2026, Phiếu kiểm nghiệm Eurofins, GPKD, Hóa đơn VAT..." className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5]" />
              </label>
              <label className="sm:col-span-2 inline-flex items-center gap-2 font-semibold text-[#3B281A]">
                <input type="checkbox" checked={conForm.po_gate_required} onChange={e => setConForm(f => ({ ...f, po_gate_required: e.target.checked }))} />
                {t('Bắt buộc hoàn tất hồ sơ pháp lý / công bố SP trước khi ký HĐ & tạo PO nhập kho (F&B, tiếp xúc da/người)', 'Require verified legal certification before signing contract & creating PO')}
              </label>
              <label className="block">
                <span className="font-semibold text-[#6e5543]">{t('Số hợp đồng', 'Contract No.')}</span>
                <input value={conForm.contract_no} onChange={e => setConForm(f => ({ ...f, contract_no: e.target.value }))} className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5]" />
              </label>
              <label className="block">
                <span className="font-semibold text-[#6e5543]">{t('Ngày ký', 'Signed Date')}</span>
                <input type="date" value={conForm.signed_date} onChange={e => setConForm(f => ({ ...f, signed_date: e.target.value }))} className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5]" />
              </label>
              <label className="block">
                <span className="font-semibold text-[#6e5543]">{t('Ngày hết hạn (cảnh báo trước 30N)', 'Expiry Date (30d alert)')}</span>
                <input type="date" value={conForm.expiry_date} onChange={e => setConForm(f => ({ ...f, expiry_date: e.target.value }))} className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5]" />
              </label>
              <label className="block">
                <span className="font-semibold text-[#6e5543]">{t('Điều khoản thanh toán', 'Payment Terms')}</span>
                <input value={conForm.payment_terms} onChange={e => setConForm(f => ({ ...f, payment_terms: e.target.value }))} placeholder="Cọc 50%, 50% sau NK 7 ngày" className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5]" />
              </label>
              <label className="block sm:col-span-2">
                <span className="font-semibold text-[#6e5543]">{t('Link file PDF trên Google Drive', 'Google Drive PDF Link')}</span>
                <input value={conForm.drive_url} onChange={e => setConForm(f => ({ ...f, drive_url: e.target.value }))} placeholder="https://drive.google.com/..." className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5]" />
              </label>
              <label className="block sm:col-span-2">
                <span className="font-semibold text-[#6e5543]">{t('Ghi chú', 'Notes')}</span>
                <textarea rows={2} value={conForm.notes} onChange={e => setConForm(f => ({ ...f, notes: e.target.value }))} className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5]" />
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-[#EFE7DC]">
              <button type="button" onClick={() => setShowConForm(false)} className="px-3 py-1.5 rounded-lg border border-[#D6BCA5] text-xs font-semibold cursor-pointer">{t('Hủy', 'Cancel')}</button>
              <button type="submit" className="px-4 py-1.5 rounded-lg bg-[#224B85] text-white text-xs font-bold hover:bg-[#1a3a68] cursor-pointer">{t('Lưu hợp đồng', 'Save Contract')}</button>
            </div>
          </form>
        </div>
      )}

      {/* Lazy PO Detail Modal opened directly from Payment Tracking */}
      {poDetailId && (
        <Suspense fallback={null}>
          <PurchaseOrderFormModal
            editingPoId={poDetailId}
            onSaved={() => load(true)}
            onClose={() => setPoDetailId(null)}
            onToast={onToast}
            onPrint={onPrint}
          />
        </Suspense>
      )}
    </div>
  );
}
