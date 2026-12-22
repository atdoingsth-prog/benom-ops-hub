import React, { useEffect, useState } from 'react';
import {
  CheckCircle2, Flame, Play, Plus, Search, Tag, Trash2, X, XCircle,
} from 'lucide-react';
import { apiGet, apiSend, AuthUser, canDo, fmtNum, fmtVnd, NavIntent } from '../api';
import { useI18n } from '../i18n';
import NumberInput from './NumberInput';

interface Props {
  user: AuthUser;
  onToast: (msg: string, tone?: 'ok' | 'err') => void;
  prefill?: NavIntent['prefillClearance'] | null;
  onClearPrefill?: () => void;
}

export default function ClearancePanel({ user, onToast, prefill, onClearPrefill }: Props) {
  const { t } = useI18n();
  const canCreate = canDo(user, 'merchandise.clearance', 'create');
  const canUpdate = canDo(user, 'merchandise.clearance', 'update');
  const canDelete = canDo(user, 'merchandise.clearance', 'delete');
  const canApprove = canDo(user, 'merchandise.clearance', 'approve');

  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<any>(null);
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [q, setQ] = useState('');

  const [showForm, setShowForm] = useState(false);
  const [editId, setEditId] = useState<number | null>(null);
  const [form, setForm] = useState({
    title: '',
    barcode: '',
    product_name: '',
    supplier_name: '',
    stock_3001: 0,
    stock_9005: 0,
    cost_price: 0,
    retail_price: 0,
    proposed_discount_pct: 25,
    source_reason: 'Aging > 6M',
    mkt_action: '',
    store_action: '',
    start_date: '',
    end_date: '',
  });

  const [decidingRow, setDecidingRow] = useState<any>(null);
  const [decisionNote, setDecisionNote] = useState('');

  const load = async (force = false) => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (statusFilter !== 'ALL') qs.set('status', statusFilter);
      if (q.trim()) qs.set('q', q.trim());
      const res = await apiGet(`/api/merchandise/clearance?${qs.toString()}`, { cacheMs: 25000, force });
      setData(res);
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, [statusFilter]);

  useEffect(() => {
    if (!prefill) return;
    setEditId(null);
    setForm({
      title: `Clearance - ${prefill.product_name}`,
      barcode: prefill.barcode || '',
      product_name: prefill.product_name || '',
      supplier_name: prefill.supplier_name || '',
      stock_3001: Number(prefill.stock_3001) || 0,
      stock_9005: Number(prefill.stock_9005) || 0,
      cost_price: Number(prefill.cost_price) || 0,
      retail_price: Number(prefill.retail_price) || 0,
      proposed_discount_pct: 25,
      source_reason: prefill.source_reason || 'Aging > 6M',
      mkt_action: 'Đăng bài Flash Sale Social + Website Banner',
      store_action: 'Đẩy ra khu vực Clearance đầu kệ + gắn thẻ giảm giá',
      start_date: '',
      end_date: '',
    });
    setShowForm(true);
    onClearPrefill?.();
  }, [prefill]);

  const previewPrice = form.retail_price > 0 ? Math.round(form.retail_price * (1 - form.proposed_discount_pct / 100)) : 0;
  const previewNet = previewPrice / 1.08;
  const previewMargin = previewNet > 0 ? Number((((previewNet - form.cost_price) / previewNet) * 100).toFixed(1)) : 0;
  const previewTied = Math.round((form.stock_3001 + form.stock_9005) * form.cost_price);

  const openNew = () => {
    setEditId(null);
    setForm({
      title: '', barcode: '', product_name: '', supplier_name: '',
      stock_3001: 0, stock_9005: 0, cost_price: 0, retail_price: 0,
      proposed_discount_pct: 25, source_reason: 'Aging > 6M',
      mkt_action: '', store_action: '', start_date: '', end_date: '',
    });
    setShowForm(true);
  };

  const openEdit = (r: any) => {
    setEditId(r.id);
    setForm({
      title: r.title || '',
      barcode: r.barcode || '',
      product_name: r.product_name || '',
      supplier_name: r.supplier_name || '',
      stock_3001: Number(r.stock_3001) || 0,
      stock_9005: Number(r.stock_9005) || 0,
      cost_price: Number(r.cost_price) || 0,
      retail_price: Number(r.retail_price) || 0,
      proposed_discount_pct: Number(r.proposed_discount_pct) || 0,
      source_reason: r.source_reason || 'Aging > 6M',
      mkt_action: r.mkt_action || '',
      store_action: r.store_action || '',
      start_date: r.start_date || '',
      end_date: r.end_date || '',
    });
    setShowForm(true);
  };

  const saveForm = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (editId) {
        await apiSend(`/api/merchandise/clearance/${editId}`, 'PUT', form);
        onToast(t('Đã cập nhật đề xuất Clearance!', 'Updated clearance proposal!'));
      } else {
        await apiSend('/api/merchandise/clearance', 'POST', form);
        onToast(t('Đã gửi đề xuất Clearance chờ Brand Manager duyệt!', 'Submitted clearance proposal for approval!'));
      }
      setShowForm(false);
      await load(true);
    } catch (err: any) {
      onToast(err.message, 'err');
    }
  };

  const submitDecision = async (decision: 'Approved' | 'Rejected') => {
    if (!decidingRow) return;
    try {
      await apiSend(`/api/merchandise/clearance/${decidingRow.id}/decision`, 'POST', {
        decision,
        approval_note: decisionNote,
      });
      onToast(decision === 'Approved' ? t('Đã duyệt giá Clearance (A)!', 'Clearance approved!') : t('Đã từ chối đề xuất Clearance.', 'Clearance rejected.'));
      setDecidingRow(null);
      setDecisionNote('');
      await load(true);
    } catch (err: any) {
      onToast(err.message, 'err');
    }
  };

  const advanceStatus = async (r: any, nextStatus: string) => {
    try {
      await apiSend(`/api/merchandise/clearance/${r.id}`, 'PUT', { status: nextStatus });
      onToast(t(`Đã chuyển trạng thái sang ${nextStatus}`, `Status updated to ${nextStatus}`));
      await load(true);
    } catch (err: any) {
      onToast(err.message, 'err');
    }
  };

  const removeRow = async (id: number) => {
    if (!window.confirm(t('Xóa đề xuất xả hàng này?', 'Delete this clearance proposal?'))) return;
    try {
      await apiSend(`/api/merchandise/clearance/${id}`, 'DELETE');
      onToast(t('Đã xóa đề xuất Clearance!', 'Proposal deleted!'));
      await load(true);
    } catch (err: any) {
      onToast(err.message, 'err');
    }
  };

  const summary = data?.summary || {};
  const items: any[] = data?.items || [];

  const statusCls = (st: string) => {
    if (st === 'Approved') return 'bg-emerald-50 text-[#234E36] border-emerald-200';
    if (st === 'In Execution') return 'bg-blue-50 text-[#224B85] border-blue-200';
    if (st === 'Completed') return 'bg-stone-100 text-stone-700 border-stone-200';
    if (st === 'Rejected') return 'bg-rose-50 text-rose-800 border-rose-200';
    return 'bg-amber-50 text-amber-900 border-amber-200';
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-[#FFFDF9] border border-[#E6DAC8] rounded-xl p-3.5 shadow-sm">
          <div className="text-[11px] font-semibold text-[#7A6656]">{t('Chờ Brand Manager duyệt (A)', 'Pending Approval (A)')}</div>
          <div className="text-xl font-extrabold text-amber-800 font-mono mt-1">{fmtNum(summary.pending || 0)}</div>
          <div className="text-[10px] text-[#7A6656]">{t('RACI #5: PD/Mer đề xuất → BM duyệt', 'RACI #5: Product → Brand Mgr')}</div>
        </div>
        <div className="bg-[#FFFDF9] border border-[#E6DAC8] rounded-xl p-3.5 shadow-sm">
          <div className="text-[11px] font-semibold text-[#7A6656]">{t('Đã duyệt / Đang chạy xả', 'Approved / Active')}</div>
          <div className="text-xl font-extrabold text-[#224B85] font-mono mt-1">{fmtNum((summary.approved || 0) + (summary.in_execution || 0))}</div>
          <div className="text-[10px] text-[#7A6656]">{t('Hoàn tất:', 'Completed:')} {summary.completed || 0}</div>
        </div>
        <div className="bg-[#FFFDF9] border border-[#E6DAC8] rounded-xl p-3.5 shadow-sm">
          <div className="text-[11px] font-semibold text-[#7A6656]">{t('Vốn tồn đang đề xuất giải phóng', 'Tied Capital Targeted')}</div>
          <div className="text-lg font-extrabold text-rose-700 font-mono mt-1">{fmtVnd(summary.tied_capital_vnd || 0)}</div>
          <div className="text-[10px] text-[#7A6656]">{t('Tính theo giá vốn tồn 3001+9005', 'Based on COGS × stock')}</div>
        </div>
        <div className="bg-[#FFFDF9] border border-[#E6DAC8] rounded-xl p-3.5 shadow-sm">
          <div className="text-[11px] font-semibold text-[#7A6656]">{t('Doanh thu dự kiến thu hồi', 'Est. Cash Recovery')}</div>
          <div className="text-lg font-extrabold text-[#234E36] font-mono mt-1">{fmtVnd(summary.est_recovery_vnd || 0)}</div>
          <div className="text-[10px] text-[#7A6656]">{t('Sau chiết khấu đề xuất', 'After proposed markdown')}</div>
        </div>
      </div>

      {/* Toolbar */}
      <div className="bg-white border border-[#E6DDD1] rounded-xl p-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#8E7C6D] absolute left-2.5 top-2" />
            <input
              value={q}
              onChange={e => setQ(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && load(true)}
              placeholder={t('Tìm mã CLR, barcode, SP...', 'Search CLR, barcode, product...')}
              className="pl-8 pr-2.5 py-1.5 rounded-lg border border-[#D6BCA5] text-xs w-52"
            />
          </div>
          <select value={statusFilter} onChange={e => setStatusFilter(e.target.value)} className="px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] text-xs bg-white">
            <option value="ALL">{t('Tất cả trạng thái', 'All Status')}</option>
            <option value="Pending Approval">{t('Chờ duyệt (BM)', 'Pending Approval')}</option>
            <option value="Approved">{t('Đã duyệt', 'Approved')}</option>
            <option value="In Execution">{t('Đang chạy MKT/Store', 'In Execution')}</option>
            <option value="Completed">{t('Hoàn tất', 'Completed')}</option>
            <option value="Rejected">{t('Từ chối', 'Rejected')}</option>
          </select>
        </div>
        {canCreate && (
          <button type="button" onClick={openNew} className="px-3 py-1.5 rounded-lg bg-[#C97B35] text-white text-xs font-bold hover:bg-[#a66224] inline-flex items-center gap-1 cursor-pointer">
            <Plus className="w-3.5 h-3.5" /> {t('Tạo đề xuất Clearance', 'New Clearance Proposal')}
          </button>
        )}
      </div>

      {/* List */}
      <div className="bg-white border border-[#E6DDD1] rounded-xl overflow-hidden shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-[#F6EFE4] text-[#6e5543] border-b border-[#E6DDD1]">
              <tr>
                <th className="py-2.5 px-3 text-left">{t('Mã / Sản phẩm', 'Code / Product')}</th>
                <th className="py-2.5 px-3 text-right">{t('Tồn 3001/9005', 'Stock 3001/9005')}</th>
                <th className="py-2.5 px-3 text-right">{t('Giá niêm yết → Xả', 'Retail → Markdown')}</th>
                <th className="py-2.5 px-3 text-right">{t('Biên LN dự kiến', 'Proj. Margin')}</th>
                <th className="py-2.5 px-3 text-left">{t('Kế hoạch MKT & Store', 'MKT & Store Plan')}</th>
                <th className="py-2.5 px-3 text-center">{t('Trạng thái', 'Status')}</th>
                <th className="py-2.5 px-3 text-right">{t('Thao tác', 'Actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EFE7DC]">
              {loading ? (
                <tr><td colSpan={7} className="py-8 text-center text-[#6e5543]">{t('Đang tải danh sách Clearance...', 'Loading clearance proposals...')}</td></tr>
              ) : items.length === 0 ? (
                <tr><td colSpan={7} className="py-8 text-center text-[#6e5543]">{t('Chưa có đề xuất xả hàng. Bạn có thể bấm nút "Đề xuất Xả hàng" trực tiếp từ Aging Stock hoặc BCG Slow-Moving.', 'No clearance proposals yet.')}</td></tr>
              ) : items.map(r => (
                <tr key={r.id} className="hover:bg-[#FAF7F2]">
                  <td className="py-2.5 px-3 max-w-[240px]">
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono font-bold text-[#224B85]">{r.proposal_no}</span>
                      <span className="px-1.5 py-0.5 rounded bg-[#F4ECE0] text-[9.5px] font-semibold text-[#6e5543]">{r.source_reason}</span>
                    </div>
                    <div className="font-bold text-[#3B281A] truncate" title={r.product_name}>{r.product_name}</div>
                    <div className="text-[10px] text-[#6e5543] font-mono">{r.barcode || '—'} {r.supplier_name ? `• ${r.supplier_name}` : ''}</div>
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono">
                    <div className="font-bold text-[#3B281A]">{fmtNum(r.stock_3001)} / {fmtNum(r.stock_9005)}</div>
                    <div className="text-[10px] text-rose-700">{fmtVnd(r.tied_capital_vnd)}</div>
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono whitespace-nowrap">
                    <div className="text-[10px] line-through text-[#8E7C6D]">{fmtVnd(r.retail_price)}</div>
                    <div className="font-extrabold text-[#C2410C]">
                      {fmtVnd(r.proposed_price)} <span className="text-[10px] px-1 rounded bg-orange-50 border border-orange-200">-{r.proposed_discount_pct}%</span>
                    </div>
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono">
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${r.projected_margin_pct < 0 ? 'bg-rose-50 text-rose-800 border-rose-200' : r.projected_margin_pct < 15 ? 'bg-amber-50 text-amber-900 border-amber-200' : 'bg-emerald-50 text-[#234E36] border-emerald-200'}`}>
                      {r.projected_margin_pct}%
                    </span>
                    <div className="text-[10px] text-[#6e5543] mt-0.5">COGS {fmtVnd(r.cost_price)}</div>
                  </td>
                  <td className="py-2.5 px-3 text-[11px] max-w-[220px]">
                    {r.mkt_action && <div className="truncate text-[#224B85]" title={r.mkt_action}>MKT: {r.mkt_action}</div>}
                    {r.store_action && <div className="truncate text-[#234E36]" title={r.store_action}>Store: {r.store_action}</div>}
                    {r.approved_by && <div className="text-[10px] text-[#6e5543]">A: {r.approved_by} ({r.approved_at?.slice(0, 10)})</div>}
                  </td>
                  <td className="py-2.5 px-3 text-center">
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border whitespace-nowrap ${statusCls(r.status)}`}>{r.status}</span>
                  </td>
                  <td className="py-2.5 px-3 text-right whitespace-nowrap space-x-1">
                    {canApprove && r.status === 'Pending Approval' && (
                      <button type="button" onClick={() => { setDecidingRow(r); setDecisionNote(''); }} className="px-2 py-1 rounded bg-[#234E36] text-white text-[10px] font-bold hover:bg-[#1a3a28] cursor-pointer">
                        {t('Duyệt (A)', 'Approve')}
                      </button>
                    )}
                    {canUpdate && r.status === 'Approved' && (
                      <button type="button" onClick={() => advanceStatus(r, 'In Execution')} className="px-2 py-1 rounded bg-[#224B85] text-white text-[10px] font-bold hover:bg-[#1a3a68] cursor-pointer">
                        <Play className="w-2.5 h-2.5 inline mr-0.5" />{t('Chạy', 'Run')}
                      </button>
                    )}
                    {canUpdate && r.status === 'In Execution' && (
                      <button type="button" onClick={() => advanceStatus(r, 'Completed')} className="px-2 py-1 rounded bg-[#3B281A] text-white text-[10px] font-bold cursor-pointer">
                        {t('Đóng', 'Close')}
                      </button>
                    )}
                    {canUpdate && (
                      <button type="button" onClick={() => openEdit(r)} className="px-2 py-1 rounded border border-[#D6BCA5] text-[10px] font-semibold hover:bg-[#F4ECE0] cursor-pointer">
                        {t('Sửa', 'Edit')}
                      </button>
                    )}
                    {canDelete && (
                      <button type="button" onClick={() => removeRow(r.id)} className="p-1 rounded text-rose-700 hover:bg-rose-50 cursor-pointer">
                        <Trash2 className="w-3.5 h-3.5 inline" />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create/Edit Modal */}
      {showForm && (
        <div className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-3">
          <form onSubmit={saveForm} className="bg-white rounded-2xl border border-[#D6BCA5] shadow-xl max-w-xl w-full p-5 space-y-3 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-[#EFE7DC] pb-2">
              <h3 className="font-bold text-sm text-[#3B281A] flex items-center gap-1.5">
                <Tag className="w-4 h-4 text-[#C97B35]" />
                {editId ? t('Cập nhật đề xuất Clearance', 'Edit Clearance Proposal') : t('Tạo đề xuất Xả hàng / Markdown (RACI #5)', 'New Clearance Proposal (RACI #5)')}
              </h3>
              <button type="button" onClick={() => setShowForm(false)} className="p-1 text-[#6e5543] cursor-pointer"><X className="w-4 h-4" /></button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <label className="block sm:col-span-2">
                <span className="font-semibold text-[#6e5543]">{t('Tên sản phẩm *', 'Product Name *')}</span>
                <input required value={form.product_name} onChange={e => setForm(f => ({ ...f, product_name: e.target.value }))} className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5]" />
              </label>
              <label className="block">
                <span className="font-semibold text-[#6e5543]">Barcode</span>
                <input value={form.barcode} onChange={e => setForm(f => ({ ...f, barcode: e.target.value }))} className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] font-mono" />
              </label>
              <label className="block">
                <span className="font-semibold text-[#6e5543]">{t('Lý do / Nguồn', 'Source Reason')}</span>
                <select value={form.source_reason} onChange={e => setForm(f => ({ ...f, source_reason: e.target.value }))} className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5]">
                  <option value="Aging > 6M">Aging &gt; 6M</option>
                  <option value="BCG Slow-Moving">BCG Slow-Moving (0 bán)</option>
                  <option value="Đổi mẫu / Cuối mùa">Đổi mẫu / Cuối mùa</option>
                  <option value="Hàng trưng bày">Hàng trưng bày (Display)</option>
                </select>
              </label>
              <label className="block">
                <span className="font-semibold text-[#6e5543]">{t('Tồn Store 3001', 'Stock 3001')}</span>
                <NumberInput value={form.stock_3001} onChange={v => setForm(f => ({ ...f, stock_3001: v }))} className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] font-mono" />
              </label>
              <label className="block">
                <span className="font-semibold text-[#6e5543]">{t('Tồn Kho 9005', 'Stock 9005')}</span>
                <NumberInput value={form.stock_9005} onChange={v => setForm(f => ({ ...f, stock_9005: v }))} className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] font-mono" />
              </label>
              <label className="block">
                <span className="font-semibold text-[#6e5543]">{t('Giá vốn (COGS)', 'Unit Cost (COGS)')}</span>
                <NumberInput value={form.cost_price} onChange={v => setForm(f => ({ ...f, cost_price: v }))} className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] font-mono" />
              </label>
              <label className="block">
                <span className="font-semibold text-[#6e5543]">{t('Giá bán niêm yết (VAT)', 'Retail Price (incl. VAT)')}</span>
                <NumberInput value={form.retail_price} onChange={v => setForm(f => ({ ...f, retail_price: v }))} className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] font-mono" />
              </label>
              <label className="block">
                <span className="font-semibold text-[#6e5543]">{t('% Giảm giá đề xuất', 'Proposed Markdown %')}</span>
                <NumberInput value={form.proposed_discount_pct} onChange={v => setForm(f => ({ ...f, proposed_discount_pct: Math.min(95, Math.max(0, v)) }))} className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] font-mono font-bold text-[#C2410C]" />
              </label>
              <div className="rounded-xl bg-[#FAF7F2] border border-[#E6DDD1] p-2.5 flex flex-col justify-center">
                <div className="text-[10px] text-[#6e5543]">{t('Giá sau giảm → Biên LN (ex-VAT):', 'Clearance Price → Margin:')}</div>
                <div className="font-mono font-extrabold text-sm text-[#3B281A]">
                  {fmtVnd(previewPrice)} •{' '}
                  <span className={previewMargin < 0 ? 'text-rose-700' : 'text-[#234E36]'}>{previewMargin}%</span>
                </div>
                <div className="text-[10px] text-[#6e5543]">{t('Vốn giải phóng:', 'Tied capital:')} {fmtVnd(previewTied)}</div>
              </div>
              <label className="block sm:col-span-2">
                <span className="font-semibold text-[#6e5543]">{t('Đề xuất kênh Marketing (C)', 'Marketing Action (C)')}</span>
                <input value={form.mkt_action} onChange={e => setForm(f => ({ ...f, mkt_action: e.target.value }))} placeholder="VD: Flash Sale cuối tuần, chạy Reels xả kho..." className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5]" />
              </label>
              <label className="block sm:col-span-2">
                <span className="font-semibold text-[#6e5543]">{t('Đề xuất trưng bày Sales Store (C/R)', 'Store Visual Merchandising Action (C/R)')}</span>
                <input value={form.store_action} onChange={e => setForm(f => ({ ...f, store_action: e.target.value }))} placeholder="VD: Đưa ra khu Clearance đầu cửa hàng..." className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5]" />
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-[#EFE7DC]">
              <button type="button" onClick={() => setShowForm(false)} className="px-3 py-1.5 rounded-lg border border-[#D6BCA5] text-xs font-semibold cursor-pointer">{t('Hủy', 'Cancel')}</button>
              <button type="submit" className="px-4 py-1.5 rounded-lg bg-[#C97B35] text-white text-xs font-bold hover:bg-[#a66224] cursor-pointer">{t('Lưu & Trình duyệt', 'Save & Submit')}</button>
            </div>
          </form>
        </div>
      )}

      {/* Brand Manager Approval Modal */}
      {decidingRow && (
        <div className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-3">
          <div className="bg-white rounded-2xl border border-[#D6BCA5] shadow-xl max-w-md w-full p-5 space-y-3">
            <div className="flex items-center justify-between border-b border-[#EFE7DC] pb-2">
              <h3 className="font-bold text-sm text-[#3B281A] flex items-center gap-1.5">
                <Flame className="w-4 h-4 text-amber-600" />
                {t(`Phê duyệt Clearance (A): ${decidingRow.proposal_no}`, `Approve Clearance: ${decidingRow.proposal_no}`)}
              </h3>
              <button type="button" onClick={() => setDecidingRow(null)} className="p-1 text-[#6e5543] cursor-pointer"><X className="w-4 h-4" /></button>
            </div>
            <div className="bg-[#FAF7F2] rounded-xl p-3 text-xs space-y-1">
              <div className="font-bold text-[#3B281A]">{decidingRow.product_name}</div>
              <div>{t('Giá xả:', 'Clearance:')} <b className="text-[#C2410C] font-mono">{fmtVnd(decidingRow.proposed_price)} (-{decidingRow.proposed_discount_pct}%)</b> • Margin: <b className={decidingRow.projected_margin_pct < 0 ? 'text-rose-700' : 'text-[#234E36]'}>{decidingRow.projected_margin_pct}%</b></div>
              <div>{t('Tồn cần giải phóng:', 'Stock:')} {decidingRow.stock_3001} (3001) + {decidingRow.stock_9005} (9005)</div>
            </div>
            <label className="block text-xs">
              <span className="font-semibold text-[#6e5543]">{t('Ghi chú phê duyệt (Brand Manager)', 'Approval Note')}</span>
              <textarea rows={2} value={decisionNote} onChange={e => setDecisionNote(e.target.value)} className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5]" placeholder={t('VD: Đồng ý giảm 25% trong 14 ngày...', 'e.g. Approved 25% markdown for 14 days...')} />
            </label>
            <div className="flex justify-end gap-2 pt-2 border-t border-[#EFE7DC]">
              <button type="button" onClick={() => submitDecision('Rejected')} className="px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-bold hover:bg-rose-700 inline-flex items-center gap-1 cursor-pointer">
                <XCircle className="w-3.5 h-3.5" /> {t('Từ chối', 'Reject')}
              </button>
              <button type="button" onClick={() => submitDecision('Approved')} className="px-4 py-1.5 rounded-lg bg-[#234E36] text-white text-xs font-bold hover:bg-[#1a3a28] inline-flex items-center gap-1 cursor-pointer">
                <CheckCircle2 className="w-3.5 h-3.5" /> {t('Phê duyệt (A)', 'Approve')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
