import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle, CheckCircle2, Clock, Download, ExternalLink, FileSpreadsheet,
  Plus, Printer, Receipt, RefreshCw, Send, ShieldCheck, SlidersHorizontal,
  Sparkles, Trash2, Wallet, X, XCircle,
} from 'lucide-react';
import { apiDownload, apiGet, apiSend, AuthUser, canDo, fmtMonth, fmtVnd, NavIntent } from '../api';
import NumberInput from '../components/NumberInput';
import { useI18n } from '../i18n';
import { readSavedTab, writeSavedTab } from '../utils/tabPersistence';
import { buildPaymentRequestPrintHtml } from '../lib/opexPrint';

interface Props {
  user: AuthUser;
  onToast: (msg: string, tone?: 'ok' | 'err') => void;
  navIntent?: NavIntent | null;
  onConsumeIntent?: () => void;
}

const DEPT_QUICK_PRESETS = [
  { dept: 'PRODUCT', category: 'Chi phí Làm mẫu NPD & Thiết kế', labelVi: 'Product · Mẫu NPD / PO', labelEn: 'Product · NPD / PO', titleVi: 'Thanh toán chi phí làm mẫu NPD / Đặt cọc PO ' },
  { dept: 'OPS', category: 'Vận chuyển 3PL & Lưu kho 9005', labelVi: 'Ops · Cước 3PL / Kho', labelEn: 'Ops · 3PL / WH', titleVi: 'Thanh toán cước vận chuyển 3PL / Chi phí Kho 9005 ' },
  { dept: 'SALES', category: 'Phụ cấp & Thưởng Nhân viên', labelVi: 'Sales · Store / Thưởng', labelEn: 'Sales · Store / Bonus', titleVi: 'Đề nghị thanh toán chi phí Store 3001 / Thưởng NV ' },
  { dept: 'MARKETING', category: 'Ngân sách Marketing & Ads', labelVi: 'MKT · Ads / POSM', labelEn: 'MKT · Ads / POSM', titleVi: 'Thanh toán ngân sách chiến dịch Marketing / POSM ' },
  { dept: 'MEMBERSHIP', category: 'Voucher & Quà tặng Membership', labelVi: 'Membership · Quà / Voucher', labelEn: 'Membership · Gifts', titleVi: 'Chi phí quà tặng / chăm sóc khách hàng Thành viên ' },
  { dept: 'QC_CS', category: 'Bảo trì, Bảo hành & Hậu mãi', labelVi: 'QC · Bảo hành / Linh kiện', labelEn: 'QC · Warranty Parts', titleVi: 'Chi phí linh kiện bảo hành / xử lý sự cố BM-02/04 ' },
  { dept: 'BRAND_ADMIN', category: 'Mặt bằng & Tòa nhà', labelVi: 'Admin · Mặt bằng / VPP', labelEn: 'Admin · Facility / Office', titleVi: 'Thanh toán chi phí vận hành hành chính / Mặt bằng ' },
];

const STATUS_META: Record<string, { vi: string; en: string; cls: string; step: number }> = {
  Draft: { vi: 'Nháp (R)', en: 'Draft (R)', cls: 'bg-gray-100 text-gray-700 border-gray-200', step: 0 },
  Submitted: { vi: 'Chờ Brand Mgr (A)', en: 'Pending BM (A)', cls: 'bg-amber-50 text-amber-900 border-amber-300', step: 1 },
  BM_Approved: { vi: 'Chờ BOD ký (FA)', en: 'Pending BOD (FA)', cls: 'bg-blue-50 text-[#224B85] border-blue-300', step: 2 },
  BOD_Approved: { vi: 'Chờ ACC chi trả', en: 'Ready for ACC', cls: 'bg-purple-50 text-purple-900 border-purple-300', step: 3 },
  Paid: { vi: 'ACC Đã chi trả', en: 'Paid by ACC', cls: 'bg-emerald-50 text-[#234E36] border-emerald-300', step: 4 },
  Rejected: { vi: 'Từ chối / Bổ sung', en: 'Rejected', cls: 'bg-red-50 text-[#9A2B26] border-red-300', step: -1 },
};

const EMPTY_FORM = (month: string) => ({
  id: null as number | null,
  opex_month: month && month !== 'ALL' ? month : new Date().toISOString().slice(0, 7),
  request_date: new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10),
  dept: 'OPS',
  category: 'Vận chuyển 3PL & Lưu kho 9005',
  title: '',
  payee_name: '',
  payee_bank: '',
  ref_type: 'OTHER',
  ref_code: '',
  amount_vnd: 0,
  has_vat_invoice: true,
  invoice_no: '',
  doc_url: '',
  due_date: '',
  notes: '',
  submit_now: false,
});

export default function PaymentOpexView({ user, onToast, navIntent, onConsumeIntent }: Props) {
  const { lang, t } = useI18n();
  const canCreate = canDo(user, 'opex', 'create');
  const canUpdate = canDo(user, 'opex', 'update');
  const canDelete = canDo(user, 'opex', 'delete');
  const canExport = canDo(user, 'opex', 'export');
  const canApprove = canDo(user, 'opex', 'approve');

  const [tab, setTabState] = useState<'requests' | 'budgets'>(
    () => readSavedTab<'requests' | 'budgets'>('opex:tab', ['requests', 'budgets']) || 'requests'
  );
  const setTab = (v: 'requests' | 'budgets') => {
    setTabState(v);
    writeSavedTab('opex:tab', v);
  };
  const [month, setMonth] = useState('');
  const [deptFilter, setDeptFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [scopeFilter, setScopeFilter] = useState<'all' | 'mine' | 'pending'>('all');
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);

  // Create/Edit Modal
  const [showModal, setShowModal] = useState(false);
  const [form, setForm] = useState<any>(() => EMPTY_FORM(''));
  const [saving, setSaving] = useState(false);

  // Cross-module quick pull modal
  const [showPull, setShowPull] = useState(false);
  const [pullItems, setPullItems] = useState<any[]>([]);
  const [loadingPull, setLoadingPull] = useState(false);

  // Inline budget editing state
  const [budgetEdits, setBudgetEdits] = useState<Record<string, number>>({});
  const [savingBudgetDept, setSavingBudgetDept] = useState<string | null>(null);

  const load = async (force = false) => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (month) qs.set('month', month);
      if (deptFilter !== 'ALL') qs.set('dept', deptFilter);
      if (statusFilter !== 'ALL') qs.set('status', statusFilter);
      const res = await apiGet(`/api/opex/summary?${qs.toString()}`, { cacheMs: 60000, force });
      setData(res);
      const nextMap: Record<string, number> = {};
      for (const d of (res.by_dept || [])) {
        nextMap[d.dept] = Number(d.budget_vnd) || 0;
      }
      setBudgetEdits(nextMap);
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [month, deptFilter, statusFilter]);

  const activeMonth = month || data?.month || new Date().toISOString().slice(0, 7);
  const summary = data?.summary || {};
  const depts: any[] = data?.depts || [];
  const categories: string[] = data?.categories || [];
  const rawRequests: any[] = data?.requests || [];
  const requests = useMemo(() => {
    if (scopeFilter === 'mine') {
      const meName = String(user.full_name || '').trim().toLowerCase();
      const meEmail = String(user.email || '').trim().toLowerCase();
      return rawRequests.filter(r => {
        const cb = String(r.created_by || '').trim().toLowerCase();
        return cb && (cb === meName || cb === meEmail);
      });
    }
    if (scopeFilter === 'pending') {
      return rawRequests.filter(r => ['Submitted', 'BM_Approved', 'BOD_Approved'].includes(r.status));
    }
    return rawRequests;
  }, [rawRequests, scopeFilter, user.full_name, user.email]);

  useEffect(() => {
    if (!navIntent?.nonce) return;
    if ((navIntent as any).prefillPr) {
      openNewForm((navIntent as any).prefillPr);
      onConsumeIntent?.();
    }
  }, [navIntent?.nonce]);

  const openNewForm = (prefill?: Partial<ReturnType<typeof EMPTY_FORM>>) => {
    setForm({ ...EMPTY_FORM(activeMonth), ...prefill });
    setShowModal(true);
  };

  const openEditForm = (r: any) => {
    setForm({
      id: r.id,
      opex_month: r.opex_month,
      request_date: r.request_date,
      dept: r.dept,
      category: r.category,
      title: r.title,
      payee_name: r.payee_name || '',
      payee_bank: r.payee_bank || '',
      ref_type: r.ref_type || 'OTHER',
      ref_code: r.ref_code || '',
      amount_vnd: Number(r.amount_vnd) || 0,
      has_vat_invoice: Boolean(r.has_vat_invoice),
      invoice_no: r.invoice_no || '',
      doc_url: r.doc_url || '',
      due_date: r.due_date || '',
      notes: r.notes || '',
      submit_now: false,
    });
    setShowModal(true);
  };

  const submitForm = async (e: React.FormEvent, submitNow = false) => {
    e.preventDefault();
    setSaving(true);
    try {
      if (form.id) {
        await apiSend(`/api/opex/requests/${form.id}`, 'PUT', form);
        if (submitNow) {
          await apiSend(`/api/opex/requests/${form.id}/transition`, 'PUT', { action: 'submit' });
        }
        onToast(t('Đã cập nhật đề nghị thanh toán!', 'Updated payment request!'));
      } else {
        const res = await apiSend('/api/opex/requests', 'POST', { ...form, submit_now: submitNow });
        onToast(t(`Đã lập phiếu ${res.pr_no}${submitNow ? ' và trình Brand Manager duyệt' : ''}!`, `Created ${res.pr_no}!`));
      }
      setShowModal(false);
      await load(true);
    } catch (err: any) {
      onToast(err.message, 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleTransition = async (r: any, action: string) => {
    let body: any = { action };
    if (action === 'reject') {
      const reason = prompt(t(`Nhập lý do từ chối / yêu cầu bổ sung chứng từ cho ${r.pr_no}:`, `Rejection reason for ${r.pr_no}:`));
      if (!reason || !reason.trim()) return;
      body.reason = reason.trim();
    } else if (action === 'acc_pay') {
      const paidDate = prompt(
        t(`Xác nhận ACC đã thanh toán phiếu ${r.pr_no} (${fmtVnd(r.amount_vnd)}).\nNgày chi trả (YYYY-MM-DD):`, `Confirm ACC payment for ${r.pr_no}.\nPaid date (YYYY-MM-DD):`),
        new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10)
      );
      if (paidDate === null) return;
      body.paid_date = paidDate.trim();
    }
    try {
      await apiSend(`/api/opex/requests/${r.id}/transition`, 'PUT', body);
      onToast(t(`Đã cập nhật trạng thái phiếu ${r.pr_no}!`, `Transitioned ${r.pr_no}!`));
      await load(true);
    } catch (e: any) {
      onToast(e.message, 'err');
    }
  };

  const handleDelete = async (r: any) => {
    if (!confirm(t(`Xóa phiếu đề nghị thanh toán ${r.pr_no}?`, `Delete ${r.pr_no}?`))) return;
    try {
      await apiSend(`/api/opex/requests/${r.id}`, 'DELETE');
      onToast(t(`Đã xóa phiếu ${r.pr_no}.`, `Deleted ${r.pr_no}.`));
      await load(true);
    } catch (e: any) {
      onToast(e.message, 'err');
    }
  };

  const openPullSources = async () => {
    setShowPull(true);
    setLoadingPull(true);
    try {
      const m = activeMonth === 'ALL' ? new Date().toISOString().slice(0, 7) : activeMonth;
      const res = await apiGet(`/api/opex/pull-sources?month=${encodeURIComponent(m)}`, { force: true });
      setPullItems(res.suggestions || []);
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      setLoadingPull(false);
    }
  };

  const handleSaveDeptBudget = async (deptCode: string) => {
    if (!activeMonth || activeMonth === 'ALL') {
      onToast(t('Vui lòng chọn 1 tháng cụ thể (không chọn Tất cả) để thiết lập dự chi OPEX.', 'Select a specific month to edit OPEX budget.'), 'err');
      return;
    }
    setSavingBudgetDept(deptCode);
    try {
      await apiSend('/api/opex/budgets', 'PUT', {
        opex_month: activeMonth,
        dept: deptCode,
        category: 'ALL',
        budget_vnd: Number(budgetEdits[deptCode]) || 0,
      });
      onToast(t(`Đã cập nhật dự chi OPEX khối ${deptCode} (${fmtMonth(activeMonth)})!`, `Saved ${deptCode} OPEX budget!`));
      await load(true);
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      setSavingBudgetDept(null);
    }
  };

  const handlePrintPr = (r: any) => {
    const html = buildPaymentRequestPrintHtml(r);
    const w = window.open('', '_blank', 'width=880,height=720');
    if (!w) {
      onToast(t('Trình duyệt đang chặn popup in.', 'Browser blocked print popup.'), 'err');
      return;
    }
    w.document.open();
    w.document.write(html);
    w.document.close();
    w.focus();
    setTimeout(() => w.print(), 250);
  };

  const handleExportExcel = async () => {
    setExporting(true);
    try {
      await apiDownload(`/api/opex/export?month=${encodeURIComponent(activeMonth)}`, `Benom_OPEX_RACI6_${activeMonth}.xlsx`);
      onToast(t(`Đã xuất Excel OPEX & Đề nghị Thanh toán (${activeMonth})!`, `Exported OPEX Excel (${activeMonth})!`));
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Header & RACI #6 Workflow Strip */}
      <div className="bg-white rounded-2xl border border-[#E6DDD1] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Wallet className="w-5 h-5 text-[#224B85]" />
              <h2 className="text-base font-bold text-[#3B281A]">
                {t('Brand Admin & Đề Nghị Thanh Toán / OPEX (RACI #6)', 'Brand Admin & Payment Requests / OPEX (RACI #6)')}
              </h2>
            </div>
            <p className="text-xs text-[#6e5543] mt-0.5">
              {t(
                'Luồng phê duyệt tập trung: ① Bộ phận lập (R) → ② Brand Manager duyệt (A) → ③ BOD ký duyệt (FA) → ④ ACC xác nhận chi trả',
                'Centralized RACI #6 workflow: ① Dept Request (R) → ② Brand Manager (A) → ③ BOD Final Approval (FA) → ④ ACC Paid'
              )}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={month || data?.month || ''}
              onChange={e => setMonth(e.target.value)}
              className="px-3 py-1.5 rounded-lg border border-[#D6BCA5] bg-white text-xs font-bold text-[#3B281A] cursor-pointer"
            >
              <option value="ALL">{t('Tất cả các tháng', 'All Months')}</option>
              {(data?.available_months || []).map((m: string) => (
                <option key={m} value={m}>{fmtMonth(m)}</option>
              ))}
            </select>
            {canCreate && (
              <>
                <button
                  type="button"
                  onClick={openPullSources}
                  className="px-3 py-1.5 rounded-lg border border-[#224B85] bg-blue-50 text-[#224B85] text-xs font-semibold hover:bg-blue-100 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5" /> {t('Kéo nhanh PO / 3PL / Thưởng', 'Pull PO / 3PL / Bonus')}
                </button>
                <button
                  type="button"
                  onClick={() => openNewForm()}
                  className="px-3.5 py-1.5 rounded-lg bg-[#3B281A] text-white text-xs font-semibold hover:bg-[#563C28] inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" /> {t('Lập Đề nghị Thanh toán', 'New Payment Request')}
                </button>
              </>
            )}
            {canExport && (
              <button
                type="button"
                disabled={exporting}
                onClick={handleExportExcel}
                className="px-3 py-1.5 rounded-lg bg-[#234E36] text-white text-xs font-semibold hover:bg-[#1a3b29] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" /> {exporting ? t('Đang xuất...', 'Exporting...') : t('Xuất Excel ACC', 'Export ACC Excel')}
              </button>
            )}
          </div>
        </div>

        {/* KPI Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          <div className="rounded-xl p-3 border border-[#E6DDD1] bg-[#FAF7F2]">
            <div className="text-[11px] text-[#6e5543]">{t('Dự chi OPEX tháng', 'Monthly OPEX Budget')}</div>
            <div className="text-lg font-bold text-[#3B281A] mt-0.5">{fmtVnd(summary.total_budget_vnd || 0)}</div>
            <div className="text-[10px] text-[#6e5543]">
              {t('Đã dùng:', 'Used:')} <strong className={(summary.utilization_pct || 0) > 100 ? 'text-[#9A2B26]' : 'text-[#234E36]'}>{summary.utilization_pct || 0}%</strong>
            </div>
          </div>
          <div className="rounded-xl p-3 border border-[#E6DDD1] bg-white">
            <div className="text-[11px] text-[#6e5543]">{t('Đã trình / Cam kết chi', 'Committed OPEX')}</div>
            <div className="text-lg font-bold text-[#224B85] mt-0.5">{fmtVnd(summary.total_committed_vnd || 0)}</div>
            <div className="text-[10px] text-[#6e5543]">{summary.total_count || 0} {t('phiếu đề nghị', 'requests')}</div>
          </div>
          <div className="rounded-xl p-3 border border-[#E6DDD1] bg-white">
            <div className="text-[11px] text-[#6e5543]">{t('ACC Đã chi thực tế', 'Paid by ACC')}</div>
            <div className="text-lg font-bold text-[#234E36] mt-0.5">{fmtVnd(summary.total_paid_vnd || 0)}</div>
            <div className="text-[10px] text-[#6e5543]">{t('Chờ ACC chi:', 'Ready ACC:')} <strong>{summary.ready_acc_count || 0}</strong></div>
          </div>
          <div className="rounded-xl p-3 border border-amber-200 bg-amber-50/50">
            <div className="text-[11px] text-amber-900 font-medium">{t('Hàng chờ Duyệt (RACI #6)', 'Approval Queue')}</div>
            <div className="text-lg font-bold text-amber-950 mt-0.5">
              {(summary.pending_bm_count || 0) + (summary.pending_bod_count || 0)} {t('phiếu', 'pending')}
            </div>
            <div className="text-[10px] text-amber-900">
              BM (A): <strong>{summary.pending_bm_count || 0}</strong> • BOD (FA): <strong>{summary.pending_bod_count || 0}</strong>
            </div>
          </div>
          <div className={`rounded-xl p-3 border ${(summary.overdue_count || 0) > 0 ? 'border-[#9A2B26] bg-red-50/50' : 'border-[#E6DDD1] bg-white'}`}>
            <div className="text-[11px] text-[#6e5543]">{t('Cảnh báo Hạn & Hóa đơn', 'Due & VAT Alerts')}</div>
            <div className={`text-lg font-bold mt-0.5 ${(summary.overdue_count || 0) > 0 ? 'text-[#9A2B26]' : 'text-[#234E36]'}`}>
              {summary.overdue_count || 0} {t('quá hạn', 'overdue')}
            </div>
            <div className="text-[10px] text-[#6e5543]">{t('Thiếu HĐ VAT:', 'No VAT inv:')} <strong>{summary.missing_vat_count || 0}</strong></div>
          </div>
        </div>
        {/* Quick 1-Click Department PR Presets (All 7 Departments) */}
        {canCreate && (
          <div className="pt-2 border-t border-[#EFE6D8] flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-bold text-[#7A6656] mr-1">
              {t('Lập nhanh PR theo bộ phận:', 'Quick PR by Dept:')}
            </span>
            {DEPT_QUICK_PRESETS.map(p => (
              <button
                key={p.dept}
                type="button"
                onClick={() => openNewForm({ dept: p.dept, category: p.category, title: p.titleVi })}
                className="px-2.5 py-1 rounded-xl bg-[#F8F4EC] hover:bg-[#3B281A] text-[#3B281A] hover:text-[#FFFDF9] border border-[#E6DDD1] text-[11px] font-semibold transition-colors cursor-pointer"
              >
                + {lang === 'en' ? p.labelEn : p.labelVi}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Sub-tab & Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl border border-[#E6DDD1] bg-[#FFFDF9] p-1 text-xs gap-1">
            <button
              type="button"
              onClick={() => setTab('requests')}
              className={`px-3 py-1.5 rounded-lg font-bold cursor-pointer inline-flex items-center gap-1.5 ${tab === 'requests' ? 'bg-[#3B281A] text-white' : 'text-[#3B281A]'}`}
            >
              <Receipt className="w-3.5 h-3.5" /> {t('Cổng Đề nghị Thanh toán', 'Payment Requests')} ({requests.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('budgets')}
              className={`px-3 py-1.5 rounded-lg font-bold cursor-pointer inline-flex items-center gap-1.5 ${tab === 'budgets' ? 'bg-[#224B85] text-white' : 'text-[#3B281A]'}`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" /> {t('OPEX Thực chi vs Dự chi', 'OPEX Budget vs Actual')}
            </button>
          </div>

          {tab === 'requests' && (
            <div className="inline-flex rounded-xl border border-[#E6DDD1] bg-[#FFFDF9] p-1 text-[11px] gap-1">
              {([
                ['all', t('Tất cả', 'All')],
                ['mine', t('Phiếu của tôi', 'My PRs')],
                ['pending', t('Chờ duyệt', 'Pending Approval')],
              ] as const).map(([k, lbl]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setScopeFilter(k)}
                  className={`px-2.5 py-1 rounded-lg font-bold cursor-pointer transition-colors ${
                    scopeFilter === k ? 'bg-[#F3ECE1] text-[#3B281A]' : 'text-[#7A6656] hover:text-[#3B281A]'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
          )}
        </div>

        {tab === 'requests' && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <select
              value={deptFilter}
              onChange={e => setDeptFilter(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white font-medium cursor-pointer"
            >
              <option value="ALL">{t('Tất cả Bộ phận', 'All Departments')}</option>
              {depts.map(d => <option key={d.code} value={d.code}>{lang === 'en' ? d.labelEn : d.labelVi}</option>)}
            </select>
            <select
              value={statusFilter}
              onChange={e => setStatusFilter(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white font-medium cursor-pointer"
            >
              <option value="ALL">{t('Tất cả Trạng thái', 'All Statuses')}</option>
              {Object.entries(STATUS_META).map(([k, m]) => (
                <option key={k} value={k}>{lang === 'en' ? m.en : m.vi}</option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => load(true)}
              className="p-1.5 rounded-lg border border-[#D6BCA5] bg-white text-[#3B281A] hover:bg-[#F8F4EC] cursor-pointer"
              title={t('Tải lại', 'Refresh')}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        )}
      </div>

      {loading && !data ? (
        <div className="bg-white rounded-xl border border-[#E6DDD1] p-10 text-center text-xs text-[#6e5543]">
          {t('Đang tải dữ liệu OPEX & Đề nghị Thanh toán...', 'Loading OPEX & Payment Requests...')}
        </div>
      ) : tab === 'budgets' ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {/* Budget vs Actual by Dept */}
          <div className="lg:col-span-2 bg-white rounded-xl border border-[#E6DDD1] overflow-hidden">
            <div className="px-4 py-3 bg-[#FAF7F2] border-b border-[#E6DDD1] flex items-center justify-between">
              <div className="font-bold text-xs text-[#3B281A]">
                {t('Theo dõi OPEX Thực chi vs Dự chi theo Khối Phòng Ban', 'Department OPEX Budget vs Actual')} ({activeMonth === 'ALL' ? t('Tất cả', 'All') : fmtMonth(activeMonth)})
              </div>
              <span className="text-[11px] text-[#6e5543]">{t('Cảnh báo đỏ khi vượt > 100% dự chi', 'Red alert when > 100% budget')}</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="bg-[#F8F4EC] border-b border-[#E6DDD1] text-[#6e5543]">
                    <th className="py-2.5 px-3">{t('Khối / Bộ phận', 'Department')}</th>
                    <th className="py-2.5 px-3 text-right">{t('Dự chi tháng (VND)', 'Monthly Budget')}</th>
                    <th className="py-2.5 px-3 text-right">{t('Đã cam kết', 'Committed')}</th>
                    <th className="py-2.5 px-3 text-right">{t('ACC Đã chi', 'Paid')}</th>
                    <th className="py-2.5 px-3 text-right">{t('% Sử dụng', '% Used')}</th>
                    {canUpdate && activeMonth !== 'ALL' && <th className="py-2.5 px-2 text-right">{t('Lưu', 'Save')}</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F0E9DF]">
                  {(data?.by_dept || []).map((d: any) => {
                    const over = d.budget_vnd > 0 && d.utilization_pct > 100;
                    const near = d.budget_vnd > 0 && d.utilization_pct >= 85 && d.utilization_pct <= 100;
                    return (
                      <tr key={d.dept} className={over ? 'bg-red-50/40' : ''}>
                        <td className="py-2.5 px-3">
                          <div className="font-bold text-[#3B281A]">{lang === 'en' ? d.labelEn : d.labelVi}</div>
                          <div className="text-[10px] text-[#6e5543]">{d.request_count} {t('phiếu trong kỳ', 'requests')}</div>
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          {canUpdate && activeMonth !== 'ALL' ? (
                            <NumberInput
                              min={0}
                              value={budgetEdits[d.dept] ?? d.budget_vnd}
                              onChange={v => setBudgetEdits(prev => ({ ...prev, [d.dept]: v }))}
                              className="w-32 px-2 py-1 border border-[#D6BCA5] rounded bg-white text-right font-semibold"
                            />
                          ) : (
                            <span className="font-semibold">{fmtVnd(d.budget_vnd)}</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right font-semibold text-[#224B85]">{fmtVnd(d.committed_vnd)}</td>
                        <td className="py-2.5 px-3 text-right font-semibold text-[#234E36]">{fmtVnd(d.paid_vnd)}</td>
                        <td className="py-2.5 px-3 text-right">
                          <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                            over ? 'bg-red-100 text-[#9A2B26]' : near ? 'bg-amber-100 text-amber-900' : 'bg-emerald-50 text-[#234E36]'
                          }`}>
                            {d.budget_vnd > 0 ? `${d.utilization_pct}%` : '—'}
                          </span>
                        </td>
                        {canUpdate && activeMonth !== 'ALL' && (
                          <td className="py-2.5 px-2 text-right">
                            <button
                              type="button"
                              disabled={savingBudgetDept === d.dept}
                              onClick={() => handleSaveDeptBudget(d.dept)}
                              className="px-2.5 py-1 rounded bg-[#224B85] text-white text-[11px] font-semibold hover:bg-[#193966] cursor-pointer disabled:opacity-50"
                            >
                              {savingBudgetDept === d.dept ? '...' : t('Lưu', 'Save')}
                            </button>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Spend by Category */}
          <div className="bg-white rounded-xl border border-[#E6DDD1] overflow-hidden">
            <div className="px-4 py-3 bg-[#FAF7F2] border-b border-[#E6DDD1] font-bold text-xs text-[#3B281A]">
              {t('Cơ cấu Chi phí theo Hạng mục OPEX', 'OPEX Breakdown by Category')}
            </div>
            <div className="divide-y divide-[#F0E9DF] text-xs max-h-96 overflow-y-auto">
              {(data?.by_category || []).length === 0 ? (
                <div className="p-6 text-center text-[#6e5543]">{t('Chưa có khoản chi nào trong kỳ.', 'No expenses in this period.')}</div>
              ) : (data?.by_category || []).map((c: any) => (
                <div key={c.category} className="px-4 py-2.5 flex items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold text-[#3B281A]">{c.category}</div>
                    <div className="text-[10px] text-[#6e5543]">{c.count} {t('phiếu', 'reqs')} • {t('Đã chi:', 'Paid:')} {fmtVnd(c.paid_vnd)}</div>
                  </div>
                  <div className="font-mono font-bold text-[#224B85] whitespace-nowrap">{fmtVnd(c.committed_vnd)}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : (
        /* Payment Requests Table */
        <div className="bg-white rounded-xl border border-[#E6DDD1] overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="bg-[#F8F4EC] border-b border-[#E6DDD1] text-[#6e5543]">
                  <th className="py-2.5 px-3">{t('Số phiếu / Ngày', 'PR No. / Date')}</th>
                  <th className="py-2.5 px-3">{t('Bộ phận & Hạng mục', 'Dept & Category')}</th>
                  <th className="py-2.5 px-3">{t('Nội dung & Thụ hưởng', 'Title & Payee')}</th>
                  <th className="py-2.5 px-3 text-right">{t('Số tiền', 'Amount')}</th>
                  <th className="py-2.5 px-2 text-center">{t('Tiến trình RACI #6', 'RACI #6 Status')}</th>
                  <th className="py-2.5 px-3 text-right">{t('Phê duyệt & Thao tác', 'Approval & Actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0E9DF]">
                {requests.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-[#6e5543]">
                      {t('Chưa có Đề nghị Thanh toán nào trong kỳ. Nhấn "Lập Đề nghị Thanh toán" hoặc "Kéo nhanh PO / 3PL / Thưởng" để bắt đầu.', 'No payment requests in this period.')}
                    </td>
                  </tr>
                ) : requests.map(r => {
                  const st = STATUS_META[r.status] || STATUS_META.Draft;
                  const isOverdue = !['Paid', 'Rejected'].includes(r.status) && r.due_date && r.due_date < new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
                  return (
                    <tr key={r.id} className="hover:bg-[#FAF7F2]">
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <div className="font-mono font-bold text-[#3B281A]">{r.pr_no}</div>
                        <div className="text-[10px] text-[#6e5543]">{r.request_date} • {fmtMonth(r.opex_month)}</div>
                        {r.due_date && (
                          <div className={`text-[10px] font-semibold ${isOverdue ? 'text-[#9A2B26]' : 'text-[#6e5543]'}`}>
                            {t('Hạn:', 'Due:')} {r.due_date} {isOverdue ? '⚠' : ''}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3">
                        <span className="px-1.5 py-0.5 rounded bg-[#EFE7DC] text-[#3B281A] font-mono text-[10px] font-bold">{r.dept}</span>
                        <div className="text-[11px] font-semibold text-[#3B281A] mt-0.5">{r.category}</div>
                        {r.ref_code && (
                          <div className="text-[10px] font-mono text-[#224B85]">{r.ref_type}: {r.ref_code}</div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 max-w-[260px]">
                        <div className="font-semibold text-[#3B281A]">{r.title}</div>
                        <div className="text-[11px] text-[#6e5543]">{r.payee_name || '—'}</div>
                        <div className="flex flex-wrap items-center gap-1.5 mt-0.5 text-[10px]">
                          <span className={r.has_vat_invoice ? 'text-[#234E36] font-semibold' : 'text-amber-800'}>
                            {r.has_vat_invoice ? `✓ VAT ${r.invoice_no || ''}` : t('Chưa có HĐ VAT', 'No VAT inv')}
                          </span>
                          {r.doc_url && (
                            <a href={r.doc_url} target="_blank" rel="noreferrer" className="text-[#224B85] hover:underline inline-flex items-center gap-0.5">
                              <ExternalLink className="w-2.5 h-2.5" /> {t('Chứng từ', 'Docs')}
                            </a>
                          )}
                        </div>
                        {r.reject_reason && (
                          <div className="text-[10px] text-[#9A2B26] mt-0.5">✕ {r.reject_reason}</div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap font-mono font-bold text-[#9A2B26]">
                        {fmtVnd(r.amount_vnd)}
                      </td>
                      <td className="py-2.5 px-2 text-center whitespace-nowrap">
                        <span className={`px-2 py-0.5 rounded-full border text-[10px] font-bold inline-block ${st.cls}`}>
                          {lang === 'en' ? st.en : st.vi}
                        </span>
                        <div className="text-[9px] text-[#6e5543] mt-1 space-y-0.5">
                          {r.bm_approved_by && <div>A: {r.bm_approved_by}</div>}
                          {r.bod_approved_by && <div>FA: {r.bod_approved_by}</div>}
                          {r.acc_paid_by && <div className="text-[#234E36] font-semibold">ACC: {r.paid_date || r.acc_paid_at}</div>}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap space-x-1">
                        {canUpdate && (r.status === 'Draft' || r.status === 'Rejected') && (
                          <button
                            type="button"
                            onClick={() => handleTransition(r, 'submit')}
                            className="px-2 py-1 rounded bg-[#224B85] text-white text-[11px] font-semibold hover:bg-[#193966] inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Send className="w-3 h-3" /> {t('Trình duyệt', 'Submit')}
                          </button>
                        )}
                        {canApprove && r.status === 'Submitted' && (
                          <button
                            type="button"
                            onClick={() => handleTransition(r, 'bm_approve')}
                            className="px-2 py-1 rounded bg-amber-600 text-white text-[11px] font-semibold hover:bg-amber-700 inline-flex items-center gap-1 cursor-pointer"
                          >
                            <ShieldCheck className="w-3 h-3" /> {t('BM Duyệt (A)', 'BM Approve')}
                          </button>
                        )}
                        {canApprove && r.status === 'BM_Approved' && (
                          <button
                            type="button"
                            onClick={() => handleTransition(r, 'bod_approve')}
                            className="px-2 py-1 rounded bg-purple-700 text-white text-[11px] font-semibold hover:bg-purple-800 inline-flex items-center gap-1 cursor-pointer"
                          >
                            <CheckCircle2 className="w-3 h-3" /> {t('BOD Ký (FA)', 'BOD Sign')}
                          </button>
                        )}
                        {canApprove && r.status === 'BOD_Approved' && (
                          <button
                            type="button"
                            onClick={() => handleTransition(r, 'acc_pay')}
                            className="px-2 py-1 rounded bg-[#234E36] text-white text-[11px] font-semibold hover:bg-[#1a3b29] inline-flex items-center gap-1 cursor-pointer"
                          >
                            <CheckCircle2 className="w-3 h-3" /> {t('ACC Đã chi', 'Mark Paid')}
                          </button>
                        )}
                        {canApprove && ['Submitted', 'BM_Approved', 'BOD_Approved'].includes(r.status) && (
                          <button
                            type="button"
                            onClick={() => handleTransition(r, 'reject')}
                            className="p-1 rounded text-[#9A2B26] hover:bg-red-50 cursor-pointer align-middle"
                            title={t('Từ chối / Yêu cầu bổ sung', 'Reject')}
                          >
                            <XCircle className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handlePrintPr(r)}
                          className="p-1 rounded border border-[#D6BCA5] text-[#3B281A] hover:bg-[#F8F4EC] cursor-pointer align-middle"
                          title={t('In Phiếu Đề nghị Thanh toán A4', 'Print A4 Form')}
                        >
                          <Printer className="w-3.5 h-3.5" />
                        </button>
                        {canUpdate && !['BOD_Approved', 'Paid'].includes(r.status) && (
                          <button
                            type="button"
                            onClick={() => openEditForm(r)}
                            className="px-2 py-1 rounded border border-[#D6BCA5] text-[#3B281A] text-[11px] hover:bg-[#F8F4EC] cursor-pointer align-middle"
                          >
                            {t('Sửa', 'Edit')}
                          </button>
                        )}
                        {canDelete && ['Draft', 'Rejected'].includes(r.status) && (
                          <button
                            type="button"
                            onClick={() => handleDelete(r)}
                            className="p-1 rounded text-[#9A2B26] hover:bg-red-50 cursor-pointer align-middle"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Create / Edit Payment Request Modal */}
      {showModal && (
        <div className="fixed inset-0 z-40 bg-black/50 flex items-center justify-center p-3 overflow-y-auto">
          <form onSubmit={e => submitForm(e, false)} className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[92vh] flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 bg-[#3B281A] text-[#F8F4EC] flex items-center justify-between">
              <div className="font-bold text-sm">
                {form.id ? t('Cập Nhật Đề Nghị Thanh Toán', 'Edit Payment Request') : t('Lập Đề Nghị Thanh Toán Mới (RACI #6)', 'New Payment Request (RACI #6)')}
              </div>
              <button type="button" onClick={() => setShowModal(false)} className="cursor-pointer"><X className="w-5 h-5" /></button>
            </div>
            <div className="p-5 overflow-y-auto space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="font-semibold text-[#6e5543]">{t('Tháng OPEX *', 'OPEX Month *')}</label>
                  <input type="month" required value={form.opex_month} onChange={e => setForm({ ...form, opex_month: e.target.value })} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg" />
                </div>
                <div>
                  <label className="font-semibold text-[#6e5543]">{t('Khối / Bộ phận *', 'Department *')}</label>
                  <select value={form.dept} onChange={e => setForm({ ...form, dept: e.target.value })} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg bg-white">
                    {depts.map(d => <option key={d.code} value={d.code}>{lang === 'en' ? d.labelEn : d.labelVi}</option>)}
                  </select>
                </div>
                <div>
                  <label className="font-semibold text-[#6e5543]">{t('Hạn thanh toán', 'Due Date')}</label>
                  <input type="date" value={form.due_date} onChange={e => setForm({ ...form, due_date: e.target.value })} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg" />
                </div>
                <div className="sm:col-span-2">
                  <label className="font-semibold text-[#6e5543]">{t('Hạng mục chi phí *', 'Cost Category *')}</label>
                  <select value={form.category} onChange={e => setForm({ ...form, category: e.target.value })} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg bg-white">
                    {categories.map(c => <option key={c} value={c}>{c}</option>)}
                  </select>
                </div>
                <div>
                  <label className="font-semibold text-[#6e5543]">{t('Số tiền đề nghị (VND) *', 'Amount (VND) *')}</label>
                  <NumberInput min={0} value={form.amount_vnd} onChange={v => setForm({ ...form, amount_vnd: v })} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg text-right font-bold text-[#9A2B26]" />
                </div>
                <div className="sm:col-span-3">
                  <label className="font-semibold text-[#6e5543]">{t('Nội dung thanh toán *', 'Payment Description *')}</label>
                  <input required value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} placeholder={t('VD: Thanh toán cước vận chuyển 3PL Ahamove T12/2026...', 'e.g. Ahamove 3PL settlement Dec 2026...')} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg" />
                </div>
                <div className="sm:col-span-2">
                  <label className="font-semibold text-[#6e5543]">{t('Đơn vị thụ hưởng (NCC / Đối tác / NV)', 'Payee Name')}</label>
                  <input value={form.payee_name} onChange={e => setForm({ ...form, payee_name: e.target.value })} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg" />
                </div>
                <div>
                  <label className="font-semibold text-[#6e5543]">{t('Mã tham chiếu (PO / 3PL)', 'Reference Code')}</label>
                  <input value={form.ref_code} onChange={e => setForm({ ...form, ref_code: e.target.value })} placeholder="PO-..., 3PL-..." className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg font-mono" />
                </div>
                <div className="sm:col-span-3">
                  <label className="font-semibold text-[#6e5543]">{t('Thông tin chuyển khoản (STK & Ngân hàng)', 'Bank Account Details')}</label>
                  <input value={form.payee_bank} onChange={e => setForm({ ...form, payee_bank: e.target.value })} placeholder={t('STK — Ngân hàng — Chủ tài khoản', 'Account No. — Bank — Holder')} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg" />
                </div>
                <div className="flex items-center gap-2 pt-4">
                  <input type="checkbox" checked={form.has_vat_invoice} onChange={e => setForm({ ...form, has_vat_invoice: e.target.checked })} className="accent-[#3B281A]" />
                  <span className="font-semibold text-[#3B281A]">{t('Đã có Hóa đơn VAT', 'Has VAT Invoice')}</span>
                </div>
                <div>
                  <label className="font-semibold text-[#6e5543]">{t('Số hóa đơn VAT', 'VAT Invoice No.')}</label>
                  <input value={form.invoice_no} onChange={e => setForm({ ...form, invoice_no: e.target.value })} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg font-mono" />
                </div>
                <div>
                  <label className="font-semibold text-[#6e5543]">{t('Link chứng từ (Google Drive)', 'Document URL (Drive)')}</label>
                  <input value={form.doc_url} onChange={e => setForm({ ...form, doc_url: e.target.value })} placeholder="https://drive.google.com/..." className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg" />
                </div>
                <div className="sm:col-span-3">
                  <label className="font-semibold text-[#6e5543]">{t('Ghi chú', 'Notes')}</label>
                  <input value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg" />
                </div>
              </div>
            </div>
            <div className="px-5 py-3 bg-[#F8F4EC] border-t border-[#E6DDD1] flex justify-end gap-2">
              <button type="button" onClick={() => setShowModal(false)} className="px-4 py-2 rounded-lg border border-[#D6BCA5] text-xs cursor-pointer">{t('Hủy', 'Cancel')}</button>
              <button disabled={saving} type="submit" className="px-4 py-2 rounded-lg bg-[#3B281A] text-white text-xs font-semibold hover:bg-[#563C28] cursor-pointer disabled:opacity-60">
                {t('Lưu Nháp', 'Save Draft')}
              </button>
              <button disabled={saving} type="button" onClick={e => submitForm(e, true)} className="px-4 py-2 rounded-lg bg-[#224B85] text-white text-xs font-semibold hover:bg-[#193966] cursor-pointer disabled:opacity-60">
                {t('Lưu & Trình BM duyệt', 'Save & Submit')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Quick Pull Modal (PO Payments / 3PL Monthly / Staff Bonus) */}
      {showPull && (
        <div className="fixed inset-0 z-40 bg-black/50 flex items-center justify-center p-3 overflow-y-auto">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[85vh] flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 bg-[#224B85] text-white flex items-center justify-between">
              <div className="font-bold text-sm flex items-center gap-2">
                <Sparkles className="w-4 h-4" /> {t('Kéo nhanh Chứng từ Chờ Thanh toán (PO / 3PL / Thưởng)', 'Quick Pull Payables (PO / 3PL / Bonus)')}
              </div>
              <button type="button" onClick={() => setShowPull(false)} className="cursor-pointer"><X className="w-5 h-5" /></button>
            </div>
            <div className="p-4 overflow-y-auto space-y-2 text-xs">
              {loadingPull ? (
                <div className="p-8 text-center text-[#6e5543]">{t('Đang quét Công nợ PO, Cước 3PL & Kỳ thưởng...', 'Scanning PO payables, 3PL fees & bonus...')}</div>
              ) : pullItems.length === 0 ? (
                <div className="p-8 text-center text-[#6e5543]">{t('Không có khoản chờ thanh toán nào trong tháng này.', 'No pending payables found for this month.')}</div>
              ) : pullItems.map((it, idx) => (
                <div key={idx} className="p-3 rounded-xl border border-[#E6DDD1] flex flex-wrap items-center justify-between gap-2 hover:bg-[#FAF7F2]">
                  <div>
                    <div className="flex items-center gap-1.5">
                      <span className="px-1.5 py-0.5 rounded bg-[#EFE7DC] text-[#3B281A] font-mono text-[10px] font-bold">{it.source}</span>
                      <span className="font-bold text-[#3B281A]">{it.title}</span>
                      {it.already_requested && (
                        <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-[#234E36] text-[10px] font-bold">{t('Đã lập phiếu', 'Already Requested')}</span>
                      )}
                    </div>
                    <div className="text-[11px] text-[#6e5543] mt-0.5">
                      {it.payee_name} • {it.dept} • {t('Hạn:', 'Due:')} {it.due_date || '—'}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-bold text-[#9A2B26]">{fmtVnd(it.amount_vnd)}</span>
                    <button
                      type="button"
                      onClick={() => {
                        setShowPull(false);
                        openNewForm({
                          dept: it.dept,
                          category: it.category,
                          title: it.title,
                          payee_name: it.payee_name,
                          ref_type: it.ref_type,
                          ref_code: it.ref_code,
                          amount_vnd: it.amount_vnd,
                          due_date: it.due_date || '',
                          has_vat_invoice: Boolean(it.has_vat_invoice),
                        });
                      }}
                      className="px-2.5 py-1.5 rounded-lg bg-[#3B281A] text-white text-[11px] font-semibold hover:bg-[#563C28] cursor-pointer"
                    >
                      {t('Tạo phiếu →', 'Create PR →')}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
