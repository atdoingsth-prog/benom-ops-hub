import React, { useEffect, useState } from 'react';
import {
  ArrowRight, Box, CheckCircle2, ExternalLink, Layers, Plus, Search, ShoppingBag, Trash2, X,
} from 'lucide-react';
import { apiGet, apiSend, AuthUser, canDo, fmtNum, fmtVnd } from '../api';
import { useI18n } from '../i18n';
import NumberInput from './NumberInput';
import type { PoPrefillPayload } from './PurchaseOrderFormModal';

interface Props {
  user: AuthUser;
  onToast: (msg: string, tone?: 'ok' | 'err') => void;
  onCreatePoFromNpd?: (prefill: PoPrefillPayload) => void;
}

const STAGES = [
  { key: 'CONCEPT', vi: '1. Concept & CMF', en: '1. Concept & CMF', cls: 'bg-stone-100 text-stone-700 border-stone-300' },
  { key: 'DESIGN_2D3D', vi: '2. Bản vẽ 2D/3D', en: '2. 2D/3D & Pkg', cls: 'bg-indigo-50 text-indigo-800 border-indigo-200' },
  { key: 'SAMPLING', vi: '3. Làm mẫu', en: '3. Sampling', cls: 'bg-amber-50 text-amber-900 border-amber-200' },
  { key: 'COGS_MARGIN', vi: '4. Duyệt COGS/LN', en: '4. COGS/Margin', cls: 'bg-purple-50 text-purple-800 border-purple-200' },
  { key: 'QC_SAMPLE', vi: '5. QC Mẫu (AQL)', en: '5. QC Sample', cls: 'bg-teal-50 text-teal-900 border-teal-200' },
  { key: 'READY_PO', vi: '6. Sẵn sàng PO', en: '6. Ready for PO', cls: 'bg-blue-50 text-[#224B85] border-blue-200' },
  { key: 'LAUNCHED', vi: 'Đã ra mắt', en: 'Launched', cls: 'bg-emerald-50 text-[#234E36] border-emerald-200' },
  { key: 'ON_HOLD', vi: 'Tạm dừng', en: 'On Hold', cls: 'bg-rose-50 text-rose-800 border-rose-200' },
];

export default function NpdPipelinePanel({ user, onToast, onCreatePoFromNpd }: Props) {
  const { lang, t } = useI18n();
  const canCreate = canDo(user, 'merchandise.npd', 'create');
  const canUpdate = canDo(user, 'merchandise.npd', 'update');
  const canDelete = canDo(user, 'merchandise.npd', 'delete');
  const canApprove = canDo(user, 'merchandise.npd', 'approve');

  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<any>(null);
  const [stageFilter, setStageFilter] = useState('ALL');
  const [q, setQ] = useState('');

  const [showForm, setShowForm] = useState(false);
  const [editId, setEditId] = useState<number | null>(null);
  const [form, setForm] = useState({
    product_name: '',
    product_name_en: '',
    collection_name: '',
    category: '',
    product_type: 'Hàng sản xuất',
    supplier_code: '',
    supplier_name: '',
    stage: 'CONCEPT',
    sample_rounds: 0,
    target_cogs: 0,
    target_retail: 0,
    target_launch_date: '',
    owner_pd: '',
    owner_design: '',
    owner_packaging: '',
    owner_qc: '',
    cmf_notes: '',
    drawing_url: '',
    dieline_url: '',
    box_w_cm: 0,
    box_d_cm: 0,
    box_h_cm: 0,
    net_weight_g: 0,
    max_stack: 1,
    qc_sample_status: 'Pending',
    notes: '',
  });

  const load = async (force = false) => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (stageFilter !== 'ALL') qs.set('stage', stageFilter);
      if (q.trim()) qs.set('q', q.trim());
      const res = await apiGet(`/api/merchandise/npd?${qs.toString()}`, { cacheMs: 25000, force });
      setData(res);
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, [stageFilter]);

  const openNew = () => {
    setEditId(null);
    setForm({
      product_name: '', product_name_en: '', collection_name: '', category: '',
      product_type: 'Hàng sản xuất', supplier_code: '', supplier_name: '', stage: 'CONCEPT',
      sample_rounds: 0, target_cogs: 0, target_retail: 0, target_launch_date: '',
      owner_pd: user.full_name || '', owner_design: '', owner_packaging: '', owner_qc: '',
      cmf_notes: '', drawing_url: '', dieline_url: '',
      box_w_cm: 0, box_d_cm: 0, box_h_cm: 0, net_weight_g: 0, max_stack: 1,
      qc_sample_status: 'Pending', notes: '',
    });
    setShowForm(true);
  };

  const openEdit = (r: any) => {
    setEditId(r.id);
    setForm({
      product_name: r.product_name || '',
      product_name_en: r.product_name_en || '',
      collection_name: r.collection_name || '',
      category: r.category || '',
      product_type: r.product_type || 'Hàng sản xuất',
      supplier_code: r.supplier_code || '',
      supplier_name: r.supplier_name || '',
      stage: r.stage || 'CONCEPT',
      sample_rounds: Number(r.sample_rounds) || 0,
      target_cogs: Number(r.target_cogs) || 0,
      target_retail: Number(r.target_retail) || 0,
      target_launch_date: r.target_launch_date || '',
      owner_pd: r.owner_pd || '',
      owner_design: r.owner_design || '',
      owner_packaging: r.owner_packaging || '',
      owner_qc: r.owner_qc || '',
      cmf_notes: r.cmf_notes || '',
      drawing_url: r.drawing_url || '',
      dieline_url: r.dieline_url || '',
      box_w_cm: Number(r.box_w_cm) || 0,
      box_d_cm: Number(r.box_d_cm) || 0,
      box_h_cm: Number(r.box_h_cm) || 0,
      net_weight_g: Number(r.net_weight_g) || 0,
      max_stack: Number(r.max_stack) || 1,
      qc_sample_status: r.qc_sample_status || 'Pending',
      notes: r.notes || '',
    });
    setShowForm(true);
  };

  const saveForm = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (editId) {
        await apiSend(`/api/merchandise/npd/${editId}`, 'PUT', form);
        onToast(t('Đã cập nhật dự án NPD!', 'Updated NPD project!'));
      } else {
        await apiSend('/api/merchandise/npd', 'POST', form);
        onToast(t('Đã tạo dự án phát triển SP mới (NPD)!', 'Created new NPD project!'));
      }
      setShowForm(false);
      await load(true);
    } catch (err: any) {
      onToast(err.message, 'err');
    }
  };

  const convertToMasterSku = async (r: any) => {
    const customBarcode = window.prompt(
      t(`Nhập mã Barcode Master SKU cho "${r.product_name}" (để trống để tự sinh):`, `Enter Master SKU barcode for "${r.product_name}" (leave blank to auto-generate):`),
      r.converted_barcode || ''
    );
    if (customBarcode === null) return;
    try {
      const res = await apiSend(`/api/merchandise/npd/${r.id}/convert-sku`, 'POST', { barcode: customBarcode.trim() });
      onToast(t(`Đã đồng bộ Master SKU ${res.barcode} và chuyển cổng Sẵn sàng PO!`, `Synced Master SKU ${res.barcode} → Ready for PO!`));
      await load(true);
    } catch (err: any) {
      onToast(err.message, 'err');
    }
  };

  const removeRow = async (id: number) => {
    if (!window.confirm(t('Xóa dự án NPD này?', 'Delete this NPD project?'))) return;
    try {
      await apiSend(`/api/merchandise/npd/${id}`, 'DELETE');
      onToast(t('Đã xóa dự án NPD!', 'Deleted NPD project!'));
      await load(true);
    } catch (err: any) {
      onToast(err.message, 'err');
    }
  };

  const previewNet = form.target_retail / 1.08;
  const previewMargin = previewNet > 0 ? Number((((previewNet - form.target_cogs) / previewNet) * 100).toFixed(1)) : 0;

  const summary = data?.summary || {};
  const stageCounts = summary.stage_counts || {};
  const items: any[] = data?.items || [];
  const today = data?.today || '';

  return (
    <div className="space-y-4">
      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-[#FFFDF9] border border-[#E6DAC8] rounded-xl p-3.5 shadow-sm">
          <div className="text-[11px] font-semibold text-[#7A6656]">{t('Tổng dự án NPD', 'Total NPD Projects')}</div>
          <div className="text-xl font-extrabold text-[#3B281A] font-mono mt-1">{fmtNum(summary.total || 0)}</div>
          <div className="text-[10px] text-[#7A6656]">{t('Đã ra mắt:', 'Launched:')} <b className="text-[#234E36]">{summary.launched || 0}</b></div>
        </div>
        <div className="bg-[#FFFDF9] border border-[#E6DAC8] rounded-xl p-3.5 shadow-sm">
          <div className="text-[11px] font-semibold text-[#7A6656]">{t('Sẵn sàng đặt Mass PO', 'Ready for Mass PO')}</div>
          <div className="text-xl font-extrabold text-[#224B85] font-mono mt-1">{fmtNum(summary.ready_po || 0)}</div>
          <div className="text-[10px] text-[#7A6656]">{t('RACI #1: Đã duyệt mẫu & COGS', 'Sample & COGS approved')}</div>
        </div>
        <div className="bg-[#FFFDF9] border border-[#E6DAC8] rounded-xl p-3.5 shadow-sm">
          <div className="text-[11px] font-semibold text-[#7A6656]">{t('Vòng mẫu TB (KPI ≤ 3)', 'Avg Sample Rounds (≤3)')}</div>
          <div className={`text-xl font-extrabold font-mono mt-1 ${(summary.avg_sample_rounds || 0) > 3 ? 'text-rose-700' : 'text-[#234E36]'}`}>
            {summary.avg_sample_rounds || 0}
          </div>
          <div className="text-[10px] text-[#7A6656]">{t('Vượt > 3 vòng:', '>3 rounds:')} <b className="text-amber-800">{summary.over_3_rounds || 0}</b></div>
        </div>
        <div className="bg-[#FFFDF9] border border-[#E6DAC8] rounded-xl p-3.5 shadow-sm">
          <div className="text-[11px] font-semibold text-[#7A6656]">{t('Trễ lịch ra mắt NPD', 'Overdue NPD Launch')}</div>
          <div className={`text-xl font-extrabold font-mono mt-1 ${(summary.overdue_launch || 0) > 0 ? 'text-rose-700' : 'text-[#234E36]'}`}>
            {fmtNum(summary.overdue_launch || 0)}
          </div>
          <div className="text-[10px] text-[#7A6656]">{t('Mục tiêu đúng hạn ≥ 90%', 'KPI On-time ≥ 90%')}</div>
        </div>
      </div>

      {/* Stage Funnel Pills */}
      <div className="flex flex-wrap items-center gap-1.5 bg-white border border-[#E6DDD1] rounded-xl p-2.5">
        <button
          type="button"
          onClick={() => setStageFilter('ALL')}
          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${stageFilter === 'ALL' ? 'bg-[#3B281A] text-white' : 'bg-[#F4ECE0] text-[#3B281A]'}`}
        >
          {t('Tất cả', 'All')} ({summary.total || 0})
        </button>
        {STAGES.map(st => (
          <button
            key={st.key}
            type="button"
            onClick={() => setStageFilter(st.key)}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer transition ${
              stageFilter === st.key ? 'ring-2 ring-[#224B85] ' + st.cls : st.cls + ' opacity-85 hover:opacity-100'
            }`}
          >
            {lang === 'en' ? st.en : st.vi} ({stageCounts[st.key] || 0})
          </button>
        ))}
      </div>

      {/* Search + Add */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-[#8E7C6D] absolute left-2.5 top-2" />
          <input
            value={q}
            onChange={e => setQ(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && load(true)}
            placeholder={t('Tìm mã NPD, tên SP, BST, NCC...', 'Search NPD code, product, collection...')}
            className="pl-8 pr-2.5 py-1.5 rounded-lg border border-[#D6BCA5] text-xs w-64 bg-white"
          />
        </div>
        {canCreate && (
          <button type="button" onClick={openNew} className="px-3 py-1.5 rounded-lg bg-[#4E2C61] text-white text-xs font-bold hover:bg-[#3b204a] inline-flex items-center gap-1 cursor-pointer">
            <Plus className="w-3.5 h-3.5" /> {t('Thêm dự án NPD mới', 'New NPD Project')}
          </button>
        )}
      </div>

      {/* Table */}
      <div className="bg-white border border-[#E6DDD1] rounded-xl overflow-hidden shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-[#F6EFE4] text-[#6e5543] border-b border-[#E6DDD1]">
              <tr>
                <th className="py-2.5 px-3 text-left">{t('Mã NPD / Sản phẩm', 'NPD / Product')}</th>
                <th className="py-2.5 px-3 text-center">{t('Cổng hiện tại', 'Stage')}</th>
                <th className="py-2.5 px-3 text-right">{t('COGS → Giá bán (LN%)', 'COGS → Retail (Margin)')}</th>
                <th className="py-2.5 px-3 text-center">{t('Mẫu & QC', 'Samples & QC')}</th>
                <th className="py-2.5 px-3 text-left">{t('Bao bì & Bản vẽ', 'Packaging & Docs')}</th>
                <th className="py-2.5 px-3 text-left">{t('Lịch ra mắt', 'Target Launch')}</th>
                <th className="py-2.5 px-3 text-right">{t('Thao tác', 'Actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EFE7DC]">
              {loading ? (
                <tr><td colSpan={7} className="py-8 text-center text-[#6e5543]">{t('Đang tải danh sách NPD...', 'Loading NPD pipeline...')}</td></tr>
              ) : items.length === 0 ? (
                <tr><td colSpan={7} className="py-8 text-center text-[#6e5543]">{t('Chưa có dự án NPD nào. Bấm "Thêm dự án NPD mới" để khởi tạo.', 'No NPD projects yet.')}</td></tr>
              ) : items.map(r => {
                const stMeta = STAGES.find(x => x.key === r.stage) || STAGES[0];
                const isLate = Boolean(r.target_launch_date && today && r.target_launch_date < today && !['LAUNCHED', 'ON_HOLD'].includes(r.stage));
                return (
                  <tr key={r.id} className="hover:bg-[#FAF7F2]">
                    <td className="py-2.5 px-3 max-w-[230px]">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono font-bold text-[#4E2C61]">{r.project_code}</span>
                        {r.converted_barcode && <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-[#234E36] font-mono text-[9.5px] font-bold">SKU {r.converted_barcode}</span>}
                      </div>
                      <div className="font-bold text-[#3B281A] truncate" title={r.product_name}>{r.product_name}</div>
                      <div className="text-[10px] text-[#6e5543] truncate">
                        {[r.collection_name, r.category, r.supplier_name].filter(Boolean).join(' • ') || '—'}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-center">
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border whitespace-nowrap ${stMeta.cls}`}>
                        {lang === 'en' ? stMeta.en : stMeta.vi}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono whitespace-nowrap">
                      <div className="text-[11px] text-[#6e5543]">{fmtVnd(r.target_cogs)} → <b className="text-[#3B281A]">{fmtVnd(r.target_retail)}</b></div>
                      <div className={`text-[10px] font-bold ${Number(r.target_margin_pct) >= 40 ? 'text-[#234E36]' : 'text-amber-800'}`}>
                        Margin {r.target_margin_pct}%
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-center font-mono">
                      <div className={`font-bold ${Number(r.sample_rounds) > 3 ? 'text-rose-700' : 'text-[#3B281A]'}`}>
                        {r.sample_rounds} {t('vòng', 'rds')}
                      </div>
                      <div className={`text-[10px] font-bold ${r.qc_sample_status === 'Pass' ? 'text-[#234E36]' : r.qc_sample_status === 'Fail' ? 'text-rose-700' : 'text-[#7A6656]'}`}>
                        QC: {r.qc_sample_status}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-[10px]">
                      {r.box_w_cm > 0 && (
                        <div className="font-mono text-[#3B281A]"><Box className="w-3 h-3 inline mr-0.5 text-[#6e5543]" />{r.box_w_cm}×{r.box_d_cm}×{r.box_h_cm}cm • Stack {r.max_stack}</div>
                      )}
                      <div className="flex items-center gap-2 mt-0.5">
                        {r.drawing_url && <a href={r.drawing_url} target="_blank" rel="noreferrer" className="text-[#224B85] hover:underline inline-flex items-center gap-0.5"><ExternalLink className="w-2.5 h-2.5" />2D/3D</a>}
                        {r.dieline_url && <a href={r.dieline_url} target="_blank" rel="noreferrer" className="text-[#4E2C61] hover:underline inline-flex items-center gap-0.5"><ExternalLink className="w-2.5 h-2.5" />Dieline</a>}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[11px]">
                      <div className={isLate ? 'text-rose-700 font-bold' : 'text-[#3B281A]'}>{r.target_launch_date || '—'}</div>
                      {r.owner_pd && <div className="text-[10px] text-[#6e5543]">PD: {r.owner_pd}</div>}
                    </td>
                    <td className="py-2.5 px-3 text-right whitespace-nowrap space-x-1">
                      {canApprove && !r.converted_barcode && (
                        <button type="button" onClick={() => convertToMasterSku(r)} className="px-2 py-1 rounded bg-[#234E36] text-white text-[10px] font-bold hover:bg-[#1a3a28] cursor-pointer" title={t('Tạo Master SKU & chuyển Ready PO', 'Create Master SKU')}>
                          <CheckCircle2 className="w-3 h-3 inline mr-0.5" />SKU
                        </button>
                      )}
                      {onCreatePoFromNpd && r.converted_barcode && (
                        <button
                          type="button"
                          onClick={() => onCreatePoFromNpd({
                            po_category: r.product_type === 'Hàng sản xuất' ? 'FACTORY' : 'TRADING',
                            supplier_code: r.supplier_code || '',
                            supplier_name: r.supplier_name || '',
                            items: [{
                              barcode: r.converted_barcode,
                              product_name: r.product_name,
                              unit: 'Cái',
                              qty: 20,
                              unit_price: Number(r.target_cogs) || 0,
                              remark: `Mass PO từ ${r.project_code}`,
                            }],
                          })}
                          className="px-2 py-1 rounded bg-[#224B85] text-white text-[10px] font-bold hover:bg-[#1a3a68] cursor-pointer"
                        >
                          <ShoppingBag className="w-3 h-3 inline mr-0.5" />PO <ArrowRight className="w-2.5 h-2.5 inline" />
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

      {/* Create/Edit NPD Modal */}
      {showForm && (
        <div className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-3">
          <form onSubmit={saveForm} className="bg-white rounded-2xl border border-[#D6BCA5] shadow-xl max-w-2xl w-full p-5 space-y-3 max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-[#EFE7DC] pb-2">
              <h3 className="font-bold text-sm text-[#3B281A] flex items-center gap-1.5">
                <Layers className="w-4 h-4 text-[#4E2C61]" />
                {editId ? t('Cập nhật Dự án NPD (RACI #1)', 'Edit NPD Project') : t('Khởi tạo Dự án Phát triển Sản phẩm Mới (NPD)', 'New NPD Project (RACI #1)')}
              </h3>
              <button type="button" onClick={() => setShowForm(false)} className="p-1 text-[#6e5543] cursor-pointer"><X className="w-4 h-4" /></button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <label className="block sm:col-span-2">
                <span className="font-semibold text-[#6e5543]">{t('Tên sản phẩm (VI) *', 'Product Name (VI) *')}</span>
                <input required value={form.product_name} onChange={e => setForm(f => ({ ...f, product_name: e.target.value }))} className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5]" />
              </label>
              <label className="block">
                <span className="font-semibold text-[#6e5543]">{t('Tên tiếng Anh', 'English Name')}</span>
                <input value={form.product_name_en} onChange={e => setForm(f => ({ ...f, product_name_en: e.target.value }))} className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5]" />
              </label>
              <label className="block">
                <span className="font-semibold text-[#6e5543]">{t('Bộ sưu tập / Collection', 'Collection')}</span>
                <input value={form.collection_name} onChange={e => setForm(f => ({ ...f, collection_name: e.target.value }))} className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5]" />
              </label>
              <label className="block">
                <span className="font-semibold text-[#6e5543]">{t('Ngành hàng', 'Category')}</span>
                <input value={form.category} onChange={e => setForm(f => ({ ...f, category: e.target.value }))} placeholder="Sofa / Dining / Decor..." className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5]" />
              </label>
              <label className="block">
                <span className="font-semibold text-[#6e5543]">{t('Cổng hiện tại', 'Current Stage')}</span>
                <select value={form.stage} onChange={e => setForm(f => ({ ...f, stage: e.target.value }))} className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5]">
                  {STAGES.map(st => <option key={st.key} value={st.key}>{lang === 'en' ? st.en : st.vi}</option>)}
                </select>
              </label>
              <label className="block">
                <span className="font-semibold text-[#6e5543]">{t('Xưởng / NCC dự kiến', 'Target Factory / Supplier')}</span>
                <input value={form.supplier_name} onChange={e => setForm(f => ({ ...f, supplier_name: e.target.value }))} className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5]" />
              </label>
              <label className="block">
                <span className="font-semibold text-[#6e5543]">{t('Số vòng mẫu (KPI ≤ 3)', 'Sample Rounds (≤3)')}</span>
                <NumberInput value={form.sample_rounds} onChange={v => setForm(f => ({ ...f, sample_rounds: v }))} className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] font-mono" />
              </label>
              <label className="block">
                <span className="font-semibold text-[#6e5543]">{t('QC Duyệt mẫu', 'QC Sample Status')}</span>
                <select value={form.qc_sample_status} onChange={e => setForm(f => ({ ...f, qc_sample_status: e.target.value }))} className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5]">
                  <option value="Pending">Pending</option>
                  <option value="Pass">Pass</option>
                  <option value="Fail">Fail</option>
                </select>
              </label>
              <label className="block">
                <span className="font-semibold text-[#6e5543]">{t('COGS mục tiêu (VND)', 'Target COGS')}</span>
                <NumberInput value={form.target_cogs} onChange={v => setForm(f => ({ ...f, target_cogs: v }))} className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] font-mono" />
              </label>
              <label className="block">
                <span className="font-semibold text-[#6e5543]">{t('Giá bán mục tiêu (VAT)', 'Target Retail (VAT)')}</span>
                <NumberInput value={form.target_retail} onChange={v => setForm(f => ({ ...f, target_retail: v }))} className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] font-mono" />
              </label>
              <div className="rounded-xl bg-[#FAF7F2] border border-[#E6DDD1] p-2 flex flex-col justify-center">
                <span className="text-[10px] text-[#6e5543]">{t('Biên LN mục tiêu (ex-VAT)', 'Target Margin')}</span>
                <span className={`font-mono font-extrabold text-base ${previewMargin >= 40 ? 'text-[#234E36]' : 'text-amber-800'}`}>{previewMargin}%</span>
              </div>
              <label className="block">
                <span className="font-semibold text-[#6e5543]">{t('Ngày ra mắt dự kiến', 'Target Launch Date')}</span>
                <input type="date" value={form.target_launch_date} onChange={e => setForm(f => ({ ...f, target_launch_date: e.target.value }))} className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5]" />
              </label>
              <label className="block">
                <span className="font-semibold text-[#6e5543]">PD AM / Design</span>
                <input value={form.owner_pd} onChange={e => setForm(f => ({ ...f, owner_pd: e.target.value }))} className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5]" />
              </label>
              <label className="block">
                <span className="font-semibold text-[#6e5543]">Packaging / QC</span>
                <input value={form.owner_packaging} onChange={e => setForm(f => ({ ...f, owner_packaging: e.target.value }))} className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5]" />
              </label>

              {/* Packaging specs for Warehouse 9005 */}
              <div className="sm:col-span-3 grid grid-cols-2 sm:grid-cols-5 gap-2 bg-[#FAF7F2] p-2.5 rounded-xl border border-[#E6DDD1]">
                <label className="block">
                  <span className="text-[10px] font-semibold text-[#6e5543]">Box W (cm)</span>
                  <NumberInput value={form.box_w_cm} onChange={v => setForm(f => ({ ...f, box_w_cm: v }))} className="mt-0.5 w-full px-2 py-1 rounded border border-[#D6BCA5] bg-white font-mono" />
                </label>
                <label className="block">
                  <span className="text-[10px] font-semibold text-[#6e5543]">Box D (cm)</span>
                  <NumberInput value={form.box_d_cm} onChange={v => setForm(f => ({ ...f, box_d_cm: v }))} className="mt-0.5 w-full px-2 py-1 rounded border border-[#D6BCA5] bg-white font-mono" />
                </label>
                <label className="block">
                  <span className="text-[10px] font-semibold text-[#6e5543]">Box H (cm)</span>
                  <NumberInput value={form.box_h_cm} onChange={v => setForm(f => ({ ...f, box_h_cm: v }))} className="mt-0.5 w-full px-2 py-1 rounded border border-[#D6BCA5] bg-white font-mono" />
                </label>
                <label className="block">
                  <span className="text-[10px] font-semibold text-[#6e5543]">{t('Nặng (gram)', 'Weight (g)')}</span>
                  <NumberInput value={form.net_weight_g} onChange={v => setForm(f => ({ ...f, net_weight_g: v }))} className="mt-0.5 w-full px-2 py-1 rounded border border-[#D6BCA5] bg-white font-mono" />
                </label>
                <label className="block">
                  <span className="text-[10px] font-semibold text-[#6e5543]">Max Stack</span>
                  <NumberInput value={form.max_stack} onChange={v => setForm(f => ({ ...f, max_stack: Math.max(1, v) }))} className="mt-0.5 w-full px-2 py-1 rounded border border-[#D6BCA5] bg-white font-mono" />
                </label>
              </div>

              <label className="block sm:col-span-3">
                <span className="font-semibold text-[#6e5543]">{t('Link Bản vẽ 2D/3D (Google Drive)', '2D/3D Drawing Link (Drive)')}</span>
                <input value={form.drawing_url} onChange={e => setForm(f => ({ ...f, drawing_url: e.target.value }))} placeholder="https://drive.google.com/..." className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5]" />
              </label>
              <label className="block sm:col-span-3">
                <span className="font-semibold text-[#6e5543]">{t('Link Dieline Bao bì (Google Drive)', 'Packaging Dieline Link (Drive)')}</span>
                <input value={form.dieline_url} onChange={e => setForm(f => ({ ...f, dieline_url: e.target.value }))} placeholder="https://drive.google.com/..." className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5]" />
              </label>
              <label className="block sm:col-span-3">
                <span className="font-semibold text-[#6e5543]">{t('Ghi chú CMF & Mẫu thử', 'CMF & Sample Notes')}</span>
                <textarea rows={2} value={form.cmf_notes} onChange={e => setForm(f => ({ ...f, cmf_notes: e.target.value }))} className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5]" />
              </label>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-[#EFE7DC]">
              <button type="button" onClick={() => setShowForm(false)} className="px-3 py-1.5 rounded-lg border border-[#D6BCA5] text-xs font-semibold cursor-pointer">{t('Hủy', 'Cancel')}</button>
              <button type="submit" className="px-4 py-1.5 rounded-lg bg-[#4E2C61] text-white text-xs font-bold hover:bg-[#3b204a] cursor-pointer">{t('Lưu dự án NPD', 'Save NPD Project')}</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
