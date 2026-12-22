import React, { useEffect, useState } from 'react';
import {
  AlertTriangle, CheckCircle2, ClipboardCheck, ExternalLink, Plus, Search, Trash2, X,
} from 'lucide-react';
import { apiGet, apiSend, AuthUser, canDo, fmtNum } from '../api';
import { useI18n } from '../i18n';
import NumberInput from './NumberInput';

interface Props {
  user: AuthUser;
  onToast: (msg: string, tone?: 'ok' | 'err') => void;
  onChanged?: () => void;
}

export default function QcLotInspectionsPanel({ user, onToast, onChanged }: Props) {
  const { t } = useI18n();
  const canCreate = canDo(user, 'warranty.qc_lot', 'create');
  const canUpdate = canDo(user, 'warranty.qc_lot', 'update');
  const canDelete = canDo(user, 'warranty.qc_lot', 'delete');

  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<any>(null);
  const [resultFilter, setResultFilter] = useState('ALL');
  const [q, setQ] = useState('');

  const [showForm, setShowForm] = useState(false);
  const [editId, setEditId] = useState<number | null>(null);
  const [form, setForm] = useState({
    po_id: '' as string | number,
    po_no: '',
    supplier_code: '',
    supplier_name: '',
    barcode: '',
    product_name: '',
    inspection_type: 'Final',
    inspection_date: '',
    inspector_name: user.full_name || '',
    lot_qty: 100,
    sample_qty: 20,
    defect_qty: 0,
    aql_threshold_pct: 1.0,
    result: 'Pass',
    defect_summary: '',
    capa_required: false,
    capa_action: '',
    capa_due_date: '',
    capa_status: 'None',
    report_url: '',
    notes: '',
  });

  const load = async (force = false) => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (resultFilter !== 'ALL') qs.set('result', resultFilter);
      if (q.trim()) qs.set('q', q.trim());
      const res = await apiGet(`/api/qc-lots?${qs.toString()}`, { cacheMs: 25000, force });
      setData(res);
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, [resultFilter]);

  const posBrief: any[] = data?.pos_brief || [];
  const summary = data?.summary || {};
  const items: any[] = data?.items || [];
  const today = data?.today || '';

  const previewRate = form.sample_qty > 0 ? Number(((form.defect_qty / form.sample_qty) * 100).toFixed(2)) : 0;
  const previewExceedsAql = previewRate > form.aql_threshold_pct;

  const openNew = () => {
    setEditId(null);
    setForm({
      po_id: '', po_no: '', supplier_code: '', supplier_name: '', barcode: '', product_name: '',
      inspection_type: 'Final', inspection_date: today || '', inspector_name: user.full_name || '',
      lot_qty: 100, sample_qty: 20, defect_qty: 0, aql_threshold_pct: 1.0,
      result: 'Pass', defect_summary: '', capa_required: false, capa_action: '',
      capa_due_date: '', capa_status: 'None', report_url: '', notes: '',
    });
    setShowForm(true);
  };

  const openEdit = (r: any) => {
    setEditId(r.id);
    setForm({
      po_id: r.po_id || '',
      po_no: r.po_no || '',
      supplier_code: r.supplier_code || '',
      supplier_name: r.supplier_name || '',
      barcode: r.barcode || '',
      product_name: r.product_name || '',
      inspection_type: r.inspection_type || 'Final',
      inspection_date: r.inspection_date || '',
      inspector_name: r.inspector_name || '',
      lot_qty: Number(r.lot_qty) || 0,
      sample_qty: Number(r.sample_qty) || 0,
      defect_qty: Number(r.defect_qty) || 0,
      aql_threshold_pct: Number(r.aql_threshold_pct ?? 1.0),
      result: r.result || 'Pass',
      defect_summary: r.defect_summary || '',
      capa_required: Boolean(r.capa_required),
      capa_action: r.capa_action || '',
      capa_due_date: r.capa_due_date || '',
      capa_status: r.capa_status || 'None',
      report_url: r.report_url || '',
      notes: r.notes || '',
    });
    setShowForm(true);
  };

  const onSelectPo = (poIdStr: string) => {
    const po = posBrief.find(x => String(x.id) === poIdStr);
    if (!po) {
      setForm(f => ({ ...f, po_id: '', po_no: '' }));
      return;
    }
    setForm(f => ({
      ...f,
      po_id: po.id,
      po_no: po.po_no,
      supplier_code: po.supplier_code || '',
      supplier_name: po.supplier_name || '',
    }));
  };

  const saveForm = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (editId) {
        await apiSend(`/api/qc-lots/${editId}`, 'PUT', form);
        onToast(t('Đã cập nhật biên bản QC lô AQL!', 'Updated QC lot inspection!'));
      } else {
        await apiSend('/api/qc-lots', 'POST', form);
        onToast(t('Đã lưu biên bản QC kiểm hàng lô (AQL)!', 'Saved QC lot inspection!'));
      }
      setShowForm(false);
      await load(true);
      onChanged?.();
    } catch (err: any) {
      onToast(err.message, 'err');
    }
  };

  const closeCapa = async (r: any) => {
    try {
      await apiSend(`/api/qc-lots/${r.id}`, 'PUT', { capa_status: 'Closed' });
      onToast(t(`Đã đóng CAPA cho ${r.inspection_no}!`, `CAPA closed for ${r.inspection_no}!`));
      await load(true);
      onChanged?.();
    } catch (err: any) {
      onToast(err.message, 'err');
    }
  };

  const removeRow = async (id: number) => {
    if (!window.confirm(t('Xóa biên bản QC lô này?', 'Delete this QC lot inspection?'))) return;
    try {
      await apiSend(`/api/qc-lots/${id}`, 'DELETE');
      onToast(t('Đã xóa biên bản QC lô!', 'QC lot deleted!'));
      await load(true);
      onChanged?.();
    } catch (err: any) {
      onToast(err.message, 'err');
    }
  };

  const resCls = (r: string) => {
    if (r === 'Pass') return 'bg-emerald-50 text-[#234E36] border-emerald-200';
    if (r === 'Conditional') return 'bg-amber-50 text-amber-900 border-amber-200';
    return 'bg-rose-50 text-rose-800 border-rose-200';
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-[#FFFDF9] border border-[#E6DAC8] rounded-xl p-3.5 shadow-sm">
          <div className="text-[11px] font-semibold text-[#7A6656]">{t('Tổng lô đã kiểm (AQL)', 'Total Lot Inspections')}</div>
          <div className="text-xl font-extrabold text-[#3B281A] font-mono mt-1">{fmtNum(summary.total || 0)}</div>
          <div className="text-[10px] text-[#7A6656]">{t('KPI: 100% lô PO có báo cáo QC', 'KPI: 100% PO lots inspected')}</div>
        </div>
        <div className="bg-[#FFFDF9] border border-[#E6DAC8] rounded-xl p-3.5 shadow-sm">
          <div className="text-[11px] font-semibold text-[#7A6656]">{t('Tỷ lệ Đạt (Pass Rate)', 'Pass Rate')}</div>
          <div className="text-xl font-extrabold text-[#234E36] font-mono mt-1">{summary.pass_rate_pct || 0}%</div>
          <div className="text-[10px] text-[#7A6656]">Pass: {summary.pass_count || 0} • Fail: <b className="text-rose-700">{summary.fail_count || 0}</b></div>
        </div>
        <div className="bg-[#FFFDF9] border border-[#E6DAC8] rounded-xl p-3.5 shadow-sm">
          <div className="text-[11px] font-semibold text-[#7A6656]">{t('Tỷ lệ lỗi mẫu (KPI < 1%)', 'Sample Defect Rate (<1%)')}</div>
          <div className={`text-xl font-extrabold font-mono mt-1 ${(summary.overall_defect_pct || 0) > 1 ? 'text-rose-700' : 'text-[#234E36]'}`}>
            {summary.overall_defect_pct || 0}%
          </div>
          <div className="text-[10px] text-[#7A6656]">{t('Chuẩn AQL benom < 1.0%', 'Target AQL < 1.0%')}</div>
        </div>
        <div className="bg-[#FFFDF9] border border-[#E6DAC8] rounded-xl p-3.5 shadow-sm">
          <div className="text-[11px] font-semibold text-[#7A6656]">{t('CAPA đang mở', 'Open CAPA Actions')}</div>
          <div className={`text-xl font-extrabold font-mono mt-1 ${(summary.open_capa || 0) > 0 ? 'text-amber-800' : 'text-[#234E36]'}`}>
            {fmtNum(summary.open_capa || 0)}
          </div>
          <div className="text-[10px] text-[#7A6656]">{t('Quá hạn đóng:', 'Overdue:')} <b className="text-rose-700">{summary.overdue_capa || 0}</b></div>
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
              placeholder={t('Tìm mã QCL, PO, NCC, SP...', 'Search QCL, PO, supplier, product...')}
              className="pl-8 pr-2.5 py-1.5 rounded-lg border border-[#D6BCA5] text-xs w-56"
            />
          </div>
          <select value={resultFilter} onChange={e => setResultFilter(e.target.value)} className="px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] text-xs bg-white">
            <option value="ALL">{t('Tất cả kết quả', 'All Results')}</option>
            <option value="Pass">Pass</option>
            <option value="Conditional">Conditional</option>
            <option value="Fail">Fail</option>
          </select>
        </div>
        {canCreate && (
          <button type="button" onClick={openNew} className="px-3 py-1.5 rounded-lg bg-[#234E36] text-white text-xs font-bold hover:bg-[#1a3a28] inline-flex items-center gap-1 cursor-pointer">
            <Plus className="w-3.5 h-3.5" /> {t('Lập biên bản QC Lô (AQL)', 'New QC Lot Inspection')}
          </button>
        )}
      </div>

      {/* Table */}
      <div className="bg-white border border-[#E6DDD1] rounded-xl overflow-hidden shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-[#F6EFE4] text-[#6e5543] border-b border-[#E6DDD1]">
              <tr>
                <th className="py-2.5 px-3 text-left">{t('Mã QC / Loại / Ngày', 'Code / Type / Date')}</th>
                <th className="py-2.5 px-3 text-left">{t('PO / Nhà cung cấp / SP', 'PO / Supplier / Product')}</th>
                <th className="py-2.5 px-3 text-right">{t('SL Lô / Mẫu / Lỗi', 'Lot / Sample / Defect')}</th>
                <th className="py-2.5 px-3 text-center">{t('Tỷ lệ lỗi vs AQL', 'Defect % vs AQL')}</th>
                <th className="py-2.5 px-3 text-left">{t('Khắc phục CAPA', 'CAPA Tracking')}</th>
                <th className="py-2.5 px-3 text-right">{t('Thao tác', 'Actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EFE7DC]">
              {loading ? (
                <tr><td colSpan={6} className="py-8 text-center text-[#6e5543]">{t('Đang tải báo cáo QC lô...', 'Loading QC lot inspections...')}</td></tr>
              ) : items.length === 0 ? (
                <tr><td colSpan={6} className="py-8 text-center text-[#6e5543]">{t('Chưa có báo cáo QC kiểm hàng lô nào.', 'No QC lot inspections yet.')}</td></tr>
              ) : items.map(r => {
                const capaOverdue = Number(r.capa_required) === 1 && r.capa_status !== 'Closed' && r.capa_due_date && today && r.capa_due_date < today;
                return (
                  <tr key={r.id} className="hover:bg-[#FAF7F2]">
                    <td className="py-2.5 px-3 font-mono">
                      <div className="font-bold text-[#224B85]">{r.inspection_no}</div>
                      <div className="text-[10px] text-[#6e5543]">{r.inspection_type} • {r.inspection_date || '—'}</div>
                    </td>
                    <td className="py-2.5 px-3 max-w-[240px]">
                      <div className="font-bold text-[#3B281A] truncate" title={r.product_name}>{r.product_name}</div>
                      <div className="text-[10px] text-[#6e5543] truncate">
                        {r.po_no ? `${r.po_no} • ` : ''}{r.supplier_name}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono">
                      <div>{fmtNum(r.lot_qty)} / {fmtNum(r.sample_qty)}</div>
                      <div className={`text-[10px] font-bold ${r.defect_qty > 0 ? 'text-rose-700' : 'text-[#234E36]'}`}>
                        {t('Lỗi:', 'Def:')} {fmtNum(r.defect_qty)}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-center font-mono">
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${resCls(r.result)}`}>
                        {r.result} ({r.defect_rate_pct}%)
                      </span>
                      <div className="text-[9.5px] text-[#6e5543] mt-0.5">AQL ≤ {r.aql_threshold_pct}%</div>
                    </td>
                    <td className="py-2.5 px-3 text-[11px] max-w-[220px]">
                      {Number(r.capa_required) === 1 ? (
                        <div>
                          <div className="flex items-center gap-1">
                            <span className={`px-1.5 py-0.5 rounded text-[9.5px] font-bold ${r.capa_status === 'Closed' ? 'bg-emerald-50 text-[#234E36]' : capaOverdue ? 'bg-rose-50 text-rose-800' : 'bg-amber-50 text-amber-900'}`}>
                              CAPA: {r.capa_status}
                            </span>
                            {r.capa_due_date && <span className={`font-mono text-[10px] ${capaOverdue ? 'text-rose-700 font-bold' : 'text-[#6e5543]'}`}>{r.capa_due_date}</span>}
                          </div>
                          {r.capa_action && <div className="truncate text-[10px] text-[#3B281A] mt-0.5" title={r.capa_action}>{r.capa_action}</div>}
                        </div>
                      ) : <span className="text-[10px] text-[#8E7C6D]">—</span>}
                    </td>
                    <td className="py-2.5 px-3 text-right whitespace-nowrap space-x-1">
                      {r.report_url && (
                        <a href={r.report_url} target="_blank" rel="noreferrer" className="inline-flex items-center px-1.5 py-1 rounded border border-[#D6BCA5] text-[#224B85] hover:bg-blue-50" title="Báo cáo Drive">
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                      {canUpdate && Number(r.capa_required) === 1 && r.capa_status !== 'Closed' && (
                        <button type="button" onClick={() => closeCapa(r)} className="px-2 py-1 rounded bg-[#234E36] text-white text-[10px] font-bold hover:bg-[#1a3a28] cursor-pointer">
                          <CheckCircle2 className="w-3 h-3 inline mr-0.5" />Đóng CAPA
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
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal */}
      {showForm && (
        <div className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-3">
          <form onSubmit={saveForm} className="bg-white rounded-2xl border border-[#D6BCA5] shadow-xl max-w-xl w-full p-5 space-y-3 max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-[#EFE7DC] pb-2">
              <h3 className="font-bold text-sm text-[#3B281A] flex items-center gap-1.5">
                <ClipboardCheck className="w-4 h-4 text-[#234E36]" />
                {editId ? t('Cập nhật Biên bản QC Lô (AQL)', 'Edit QC Lot Inspection') : t('Lập Biên bản QC Kiểm hàng Lô tại Xưởng', 'New Factory QC Lot Inspection')}
              </h3>
              <button type="button" onClick={() => setShowForm(false)} className="p-1 text-[#6e5543] cursor-pointer"><X className="w-4 h-4" /></button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <label className="block sm:col-span-2">
                <span className="font-semibold text-[#6e5543]">{t('Gắn với Đơn Đặt Hàng (PO)', 'Link Purchase Order (PO)')}</span>
                <select value={String(form.po_id)} onChange={e => onSelectPo(e.target.value)} className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5]">
                  <option value="">{t('-- Chọn PO (tùy chọn) --', '-- Select PO (optional) --')}</option>
                  {posBrief.map(po => <option key={po.id} value={po.id}>{po.po_no} — {po.supplier_name}</option>)}
                </select>
              </label>
              <label className="block">
                <span className="font-semibold text-[#6e5543]">{t('Nhà cung cấp / Xưởng *', 'Supplier / Factory *')}</span>
                <input required value={form.supplier_name} onChange={e => setForm(f => ({ ...f, supplier_name: e.target.value }))} className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5]" />
              </label>
              <label className="block">
                <span className="font-semibold text-[#6e5543]">{t('Tên sản phẩm *', 'Product Name *')}</span>
                <input required value={form.product_name} onChange={e => setForm(f => ({ ...f, product_name: e.target.value }))} className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5]" />
              </label>
              <label className="block">
                <span className="font-semibold text-[#6e5543]">{t('Giai đoạn kiểm tra', 'Inspection Stage')}</span>
                <select value={form.inspection_type} onChange={e => setForm(f => ({ ...f, inspection_type: e.target.value }))} className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5]">
                  <option value="Sample">Sample (Mẫu thử)</option>
                  <option value="Inline">Inline (Giữa chuyền)</option>
                  <option value="Final">Final (Trước xuất xưởng)</option>
                </select>
              </label>
              <label className="block">
                <span className="font-semibold text-[#6e5543]">{t('Ngày kiểm tra', 'Inspection Date')}</span>
                <input type="date" value={form.inspection_date} onChange={e => setForm(f => ({ ...f, inspection_date: e.target.value }))} className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5]" />
              </label>
              <div className="sm:col-span-2 grid grid-cols-2 sm:grid-cols-4 gap-2 bg-[#FAF7F2] p-2.5 rounded-xl border border-[#E6DDD1]">
                <label className="block">
                  <span className="text-[10px] font-semibold text-[#6e5543]">{t('SL Lô (Lot)', 'Lot Qty')}</span>
                  <NumberInput value={form.lot_qty} onChange={v => setForm(f => ({ ...f, lot_qty: v }))} className="mt-0.5 w-full px-2 py-1 rounded border border-[#D6BCA5] bg-white font-mono" />
                </label>
                <label className="block">
                  <span className="text-[10px] font-semibold text-[#6e5543]">{t('SL Mẫu kiểm', 'Sample Qty')}</span>
                  <NumberInput value={form.sample_qty} onChange={v => setForm(f => ({ ...f, sample_qty: v }))} className="mt-0.5 w-full px-2 py-1 rounded border border-[#D6BCA5] bg-white font-mono" />
                </label>
                <label className="block">
                  <span className="text-[10px] font-semibold text-[#6e5543]">{t('SL Lỗi', 'Defect Qty')}</span>
                  <NumberInput value={form.defect_qty} onChange={v => setForm(f => ({ ...f, defect_qty: v }))} className="mt-0.5 w-full px-2 py-1 rounded border border-[#D6BCA5] bg-white font-mono" />
                </label>
                <label className="block">
                  <span className="text-[10px] font-semibold text-[#6e5543]">AQL %</span>
                  <NumberInput value={form.aql_threshold_pct} onChange={v => setForm(f => ({ ...f, aql_threshold_pct: v }))} className="mt-0.5 w-full px-2 py-1 rounded border border-[#D6BCA5] bg-white font-mono" />
                </label>
              </div>

              {previewExceedsAql && (
                <div className="sm:col-span-2 flex items-center gap-2 rounded-xl bg-rose-50 border border-rose-200 px-3 py-2 text-rose-800 font-semibold text-[11px]">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  {t(`Tỷ lệ lỗi ${previewRate}% vượt chuẩn AQL (${form.aql_threshold_pct}%) → Hệ thống tự đánh dấu Fail & mở CAPA bắt buộc.`, `Defect rate ${previewRate}% exceeds AQL (${form.aql_threshold_pct}%) → Auto Fail & CAPA required.`)}
                </div>
              )}

              <label className="block">
                <span className="font-semibold text-[#6e5543]">{t('Kết luận QC', 'QC Verdict')}</span>
                <select value={previewExceedsAql && form.result === 'Pass' ? 'Fail' : form.result} onChange={e => setForm(f => ({ ...f, result: e.target.value }))} className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5]">
                  <option value="Pass">Pass (Đạt xuất xưởng)</option>
                  <option value="Conditional">Conditional (Đạt có điều kiện)</option>
                  <option value="Fail">Fail (Không đạt — Bắt buộc CAPA)</option>
                </select>
              </label>
              <label className="block">
                <span className="font-semibold text-[#6e5543]">{t('Link Ảnh / Báo cáo Google Drive', 'Report Google Drive Link')}</span>
                <input value={form.report_url} onChange={e => setForm(f => ({ ...f, report_url: e.target.value }))} placeholder="https://drive.google.com/..." className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5]" />
              </label>
              <label className="block sm:col-span-2">
                <span className="font-semibold text-[#6e5543]">{t('Mô tả lỗi phát hiện', 'Defect Summary')}</span>
                <input value={form.defect_summary} onChange={e => setForm(f => ({ ...f, defect_summary: e.target.value }))} className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5]" />
              </label>
              <label className="block sm:col-span-2">
                <span className="font-semibold text-[#6e5543]">{t('Hành động khắc phục & phòng ngừa (CAPA)', 'CAPA Corrective Action')}</span>
                <input value={form.capa_action} onChange={e => setForm(f => ({ ...f, capa_action: e.target.value }))} placeholder="VD: Xưởng sơn lại 100% lô & kiểm tra lại trước 25/12" className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5]" />
              </label>
              <label className="block">
                <span className="font-semibold text-[#6e5543]">{t('Hạn đóng CAPA', 'CAPA Due Date')}</span>
                <input type="date" value={form.capa_due_date} onChange={e => setForm(f => ({ ...f, capa_due_date: e.target.value }))} className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5]" />
              </label>
              <label className="block">
                <span className="font-semibold text-[#6e5543]">{t('Trạng thái CAPA', 'CAPA Status')}</span>
                <select value={form.capa_status} onChange={e => setForm(f => ({ ...f, capa_status: e.target.value }))} className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5]">
                  <option value="None">None</option>
                  <option value="Open">Open</option>
                  <option value="In Progress">In Progress</option>
                  <option value="Closed">Closed</option>
                </select>
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-[#EFE7DC]">
              <button type="button" onClick={() => setShowForm(false)} className="px-3 py-1.5 rounded-lg border border-[#D6BCA5] text-xs font-semibold cursor-pointer">{t('Hủy', 'Cancel')}</button>
              <button type="submit" className="px-4 py-1.5 rounded-lg bg-[#234E36] text-white text-xs font-bold hover:bg-[#1a3a28] cursor-pointer">{t('Lưu biên bản QC', 'Save QC Lot')}</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
