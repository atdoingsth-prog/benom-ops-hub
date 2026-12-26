import React, { useEffect, useState } from 'react';
import {
  CheckCircle2, ClipboardCheck, Download, Lock, Plus, Search, ShieldAlert, Trash2, Unlock, X,
} from 'lucide-react';
import { apiDownload, apiGet, apiSend, AuthUser, canDo, fmtMonth, fmtNum, fmtVnd } from '../api';
import NumberInput from './NumberInput';
import { useI18n } from '../i18n';

interface Props {
  user: AuthUser;
  storeCode?: string;
  onToast: (msg: string, tone?: 'ok' | 'err') => void;
  autoCreateNegative?: boolean;
  onConsumedAutoCreate?: () => void;
}

const REASON_PRESETS = [
  'Tồn âm Cloud (bán vượt tồn / chưa nhập chuyển kho)',
  'Lệch mã barcode POS khi thu ngân quét',
  'Hàng trưng bày / mượn chụp hình chưa hoàn trả',
  'Hàng hư hỏng / bể vỡ chưa lập biên bản xuất hủy',
  'Chưa hạch toán phiếu chuyển kho 9005 → 3001',
  'Khớp tồn thực tế',
  'Khác',
];

export default function Store3001CycleCountPanel({
  user,
  storeCode = '3001',
  onToast,
  autoCreateNegative,
  onConsumedAutoCreate,
}: Props) {
  const { t, pName } = useI18n();
  const canCreate = canDo(user, 'warehouse', 'create');
  const canUpdate = canDo(user, 'warehouse', 'update');
  const canDelete = canDo(user, 'warehouse', 'delete');
  const canExport = canDo(user, 'warehouse', 'export');

  const [meta, setMeta] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [activeSession, setActiveSession] = useState<any>(null);
  const [saving, setSaving] = useState(false);
  const [skuSearch, setSkuSearch] = useState('');
  const [skuResults, setSkuResults] = useState<any[]>([]);

  const loadList = async (openId?: number) => {
    setLoading(true);
    try {
      const res = await apiGet(`/api/warehouse/cycle-counts?store=${encodeURIComponent(storeCode)}`, { force: true });
      setMeta(res);
      if (openId) {
        const detail = await apiGet(`/api/warehouse/cycle-counts/${openId}`, { force: true });
        setActiveSession(detail);
      } else if (activeSession?.id) {
        const stillExists = (res.sessions || []).some((s: any) => s.id === activeSession.id);
        if (stillExists) {
          const detail = await apiGet(`/api/warehouse/cycle-counts/${activeSession.id}`, { force: true });
          setActiveSession(detail);
        } else {
          setActiveSession(null);
        }
      }
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadList();
  }, [storeCode]);

  const handleCreateSession = async (scope: 'negative_stock' | 'low_stock' | 'custom') => {
    setCreating(true);
    try {
      const res = await apiSend('/api/warehouse/cycle-counts', 'POST', {
        store_code: storeCode,
        scope,
        notes:
          scope === 'negative_stock'
            ? 'Kiểm kê xử lý các mã tồn âm Cloud Store 3001'
            : scope === 'low_stock'
              ? 'Kiểm kê nhanh nhóm tồn thấp (≤ 2 sp) Store 3001'
              : 'Kiểm kê định kỳ theo danh sách SKU chọn tay',
      });
      onToast(t(`Đã tạo phiếu kiểm kê ${res.doc_no} (${res.sku_count} SKU)!`, `Created cycle count ${res.doc_no} (${res.sku_count} SKUs)!`));
      await loadList(res.id);
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      setCreating(false);
    }
  };

  useEffect(() => {
    if (autoCreateNegative && canCreate && !creating) {
      onConsumedAutoCreate?.();
      handleCreateSession('negative_stock');
    }
  }, [autoCreateNegative]);

  const openSession = async (id: number) => {
    try {
      const detail = await apiGet(`/api/warehouse/cycle-counts/${id}`, { force: true });
      setActiveSession(detail);
    } catch (e: any) {
      onToast(e.message, 'err');
    }
  };

  const handleSearchSku = async (val: string) => {
    setSkuSearch(val);
    if (val.trim().length < 2) {
      setSkuResults([]);
      return;
    }
    try {
      const list = await apiGet(`/api/master/products?q=${encodeURIComponent(val.trim())}&limit=12`, { cacheMs: 30000 });
      setSkuResults(Array.isArray(list) ? list : []);
    } catch {
      setSkuResults([]);
    }
  };

  const addSkuToSession = (p: any) => {
    if (!activeSession) return;
    const exists = (activeSession.items || []).some((it: any) => it.barcode === p.barcode);
    if (exists) {
      onToast(t(`SKU ${p.barcode} đã có trong phiếu kiểm kê.`, `SKU ${p.barcode} is already in this session.`), 'err');
      return;
    }
    const erpQty = Number(p.stock_3001 ?? 0);
    const unitCost = Math.round(Number(p.cost_price ?? 0));
    const countedQty = Math.max(0, erpQty);
    const diffQty = countedQty - erpQty;
    setActiveSession({
      ...activeSession,
      items: [
        ...(activeSession.items || []),
        {
          barcode: p.barcode,
          product_name: p.name_vn || p.barcode,
          erp_qty: erpQty,
          counted_qty: countedQty,
          diff_qty: diffQty,
          unit_cost: unitCost,
          diff_value_vnd: Math.round(diffQty * unitCost),
          reason: erpQty < 0 ? 'Tồn âm Cloud (bán vượt tồn / chưa nhập chuyển kho)' : '',
          resolution: erpQty < 0 ? 'Kiểm đếm thực tế & gửi ACC điều chỉnh Cloud' : '',
        },
      ],
    });
    setSkuSearch('');
    setSkuResults([]);
  };

  const updateItemField = (idx: number, field: string, value: any) => {
    if (!activeSession) return;
    const next = [...(activeSession.items || [])];
    const row = { ...next[idx], [field]: value };
    if (field === 'counted_qty') {
      const counted = Math.max(0, Number(value) || 0);
      row.counted_qty = counted;
      row.diff_qty = counted - (Number(row.erp_qty) || 0);
      row.diff_value_vnd = Math.round(row.diff_qty * (Number(row.unit_cost) || 0));
    }
    next[idx] = row;
    setActiveSession({ ...activeSession, items: next });
  };

  const handleSaveSession = async () => {
    if (!activeSession) return;
    setSaving(true);
    try {
      await apiSend(`/api/warehouse/cycle-counts/${activeSession.id}`, 'PUT', {
        count_date: activeSession.count_date,
        counted_by: activeSession.counted_by,
        notes: activeSession.notes,
        items: activeSession.items,
      });
      onToast(t(`Đã lưu số kiểm đếm phiếu ${activeSession.doc_no}!`, `Saved cycle count ${activeSession.doc_no}!`));
      await loadList(activeSession.id);
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleFinalize = async (reopen = false) => {
    if (!activeSession) return;
    setSaving(true);
    try {
      if (!reopen) {
        await apiSend(`/api/warehouse/cycle-counts/${activeSession.id}`, 'PUT', {
          count_date: activeSession.count_date,
          counted_by: activeSession.counted_by,
          notes: activeSession.notes,
          items: activeSession.items,
        });
      }
      await apiSend(`/api/warehouse/cycle-counts/${activeSession.id}/finalize`, 'PUT', { reopen });
      onToast(
        reopen
          ? t(`Đã mở lại phiếu kiểm kê ${activeSession.doc_no}.`, `Reopened ${activeSession.doc_no}.`)
          : t(`Đã chốt khóa phiếu ${activeSession.doc_no}! Có thể xuất Excel gửi ACC điều chỉnh Cloud.`, `Finalized ${activeSession.doc_no}! Ready to export for Cloud adjustment.`)
      );
      await loadList(activeSession.id);
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteSession = async (s: any) => {
    if (!confirm(t(`Xóa phiếu kiểm kê ${s.doc_no}?`, `Delete cycle count ${s.doc_no}?`))) return;
    try {
      await apiSend(`/api/warehouse/cycle-counts/${s.id}`, 'DELETE');
      onToast(t(`Đã xóa phiếu ${s.doc_no}.`, `Deleted ${s.doc_no}.`));
      if (activeSession?.id === s.id) setActiveSession(null);
      await loadList();
    } catch (e: any) {
      onToast(e.message, 'err');
    }
  };

  const handleExport = async (s: any) => {
    try {
      await apiDownload(`/api/warehouse/cycle-counts/${s.id}/export`, `Benom_${s.doc_no}.xlsx`);
      onToast(t(`Đã xuất Excel điều chỉnh Cloud: Benom_${s.doc_no}.xlsx`, `Exported Benom_${s.doc_no}.xlsx`));
    } catch (e: any) {
      onToast(e.message, 'err');
    }
  };

  const sessions: any[] = meta?.sessions || [];
  const isFinalized = activeSession?.status === 'Finalized';

  return (
    <div className="space-y-4">
      {/* Action Bar */}
      <div className="bg-white rounded-xl border border-[#E6DDD1] p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="font-bold text-sm text-[#3B281A] flex items-center gap-2">
            <ClipboardCheck className="w-4 h-4 text-[#234E36]" />
            {t(`Kiểm kê nhanh Store ${storeCode} (Cycle Count)`, `Store ${storeCode} Quick Cycle Count`)}
          </div>
          <div className="text-[11px] text-[#6e5543] mt-0.5">
            {t('Đối chiếu tồn thực tế tại cửa hàng với Cloud kỳ', 'Reconcile physical store stock against Cloud')} <strong>{fmtMonth(meta?.latest_erp_month || '') || '—'}</strong> •{' '}
            <span className={meta?.negative_stock_count > 0 ? 'text-[#9A2B26] font-bold' : 'text-[#234E36] font-semibold'}>
              {meta?.negative_stock_count ?? 0} {t('mã tồn âm Cloud cần xử lý', 'negative Cloud SKUs')}
            </span>
          </div>
        </div>

        {canCreate && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={creating}
              onClick={() => handleCreateSession('negative_stock')}
              className="px-3 py-1.5 rounded-lg bg-[#9A2B26] text-white text-xs font-semibold hover:bg-[#7d221e] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <ShieldAlert className="w-3.5 h-3.5" />
              {t('Tạo phiếu từ Tồn Âm Cloud', 'Count Negative Cloud SKUs')} ({meta?.negative_stock_count ?? 0})
            </button>
            <button
              type="button"
              disabled={creating}
              onClick={() => handleCreateSession('low_stock')}
              className="px-3 py-1.5 rounded-lg border border-[#D6BCA5] bg-[#FAF7F2] text-[#3B281A] text-xs font-semibold hover:bg-[#EFE7DC] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <Plus className="w-3.5 h-3.5" />
              {t('Kiểm kê nhóm Tồn thấp (≤2)', 'Count Low Stock (≤2)')}
            </button>
            <button
              type="button"
              disabled={creating}
              onClick={() => handleCreateSession('custom')}
              className="px-3 py-1.5 rounded-lg bg-[#234E36] text-white text-xs font-semibold hover:bg-[#1a3b29] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <Plus className="w-3.5 h-3.5" />
              {t('Phiếu trống (Chọn SKU)', 'Blank Count Sheet')}
            </button>
          </div>
        )}
      </div>

      {/* Active Session Editor */}
      {activeSession && (
        <div className="bg-white rounded-xl border-2 border-[#234E36]/40 overflow-hidden shadow-sm">
          <div className="px-4 py-3 bg-[#F8F4EC] border-b border-[#E6DDD1] flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono font-bold text-sm text-[#3B281A]">{activeSession.doc_no}</span>
              <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${isFinalized ? 'bg-emerald-100 text-[#234E36]' : 'bg-amber-100 text-amber-900'}`}>
                {isFinalized ? t('Đã chốt khóa', 'Finalized') : t('Đang kiểm đếm (Nháp)', 'Draft Counting')}
              </span>
              <span className="text-[11px] text-[#6e5543]">
                {t('Ngày:', 'Date:')} <strong>{activeSession.count_date}</strong> • Cloud: <strong>{fmtMonth(activeSession.erp_month)}</strong>
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {canExport && (
                <button
                  type="button"
                  onClick={() => handleExport(activeSession)}
                  className="px-2.5 py-1.5 rounded-lg border border-[#234E36] text-[#234E36] bg-white text-xs font-semibold hover:bg-emerald-50 inline-flex items-center gap-1 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" /> {t('Xuất Excel điều chỉnh Cloud', 'Export Cloud Adj Excel')}
                </button>
              )}
              {canUpdate && !isFinalized && (
                <>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={handleSaveSession}
                    className="px-3 py-1.5 rounded-lg bg-[#3B281A] text-white text-xs font-semibold hover:bg-[#563C28] cursor-pointer disabled:opacity-60"
                  >
                    {saving ? t('Đang lưu...', 'Saving...') : t('Lưu số đếm', 'Save Count')}
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => handleToggleFinalize(false)}
                    className="px-3 py-1.5 rounded-lg bg-[#234E36] text-white text-xs font-semibold hover:bg-[#1a3b29] inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                  >
                    <Lock className="w-3.5 h-3.5" /> {t('Chốt phiếu kiểm kê', 'Finalize')}
                  </button>
                </>
              )}
              {canUpdate && isFinalized && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => handleToggleFinalize(true)}
                  className="px-2.5 py-1.5 rounded-lg border border-amber-400 bg-amber-50 text-amber-900 text-xs font-semibold hover:bg-amber-100 inline-flex items-center gap-1 cursor-pointer"
                >
                  <Unlock className="w-3.5 h-3.5" /> {t('Mở lại', 'Reopen')}
                </button>
              )}
              <button
                type="button"
                onClick={() => setActiveSession(null)}
                className="p-1.5 rounded-lg hover:bg-[#E6DDD1] text-[#6e5543] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="p-4 space-y-3">
            {/* Metadata & SKU Adder */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-xs">
              <div>
                <label className="text-[11px] font-semibold text-[#6e5543]">{t('Người kiểm đếm', 'Counted By')}</label>
                <input
                  disabled={isFinalized}
                  value={activeSession.counted_by || ''}
                  onChange={e => setActiveSession({ ...activeSession, counted_by: e.target.value })}
                  className="w-full mt-1 px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] disabled:bg-gray-50"
                />
              </div>
              <div className="md:col-span-2">
                <label className="text-[11px] font-semibold text-[#6e5543]">{t('Ghi chú phiếu kiểm kê', 'Session Notes')}</label>
                <input
                  disabled={isFinalized}
                  value={activeSession.notes || ''}
                  onChange={e => setActiveSession({ ...activeSession, notes: e.target.value })}
                  className="w-full mt-1 px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] disabled:bg-gray-50"
                />
              </div>
            </div>

            {!isFinalized && canUpdate && (
              <div className="relative max-w-md text-xs">
                <Search className="w-3.5 h-3.5 text-[#6e5543] absolute left-2.5 top-2.5" />
                <input
                  value={skuSearch}
                  onChange={e => handleSearchSku(e.target.value)}
                  placeholder={t('+ Thêm SKU khác vào phiếu kiểm kê (gõ tên hoặc Barcode)...', '+ Add another SKU to count sheet...')}
                  className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-[#D6BCA5] bg-[#FAF7F2] focus:bg-white"
                />
                {skuResults.length > 0 && (
                  <div className="absolute z-20 left-0 right-0 mt-1 bg-white border border-[#D6BCA5] rounded-lg shadow-lg max-h-48 overflow-y-auto">
                    {skuResults.map(p => (
                      <button
                        type="button"
                        key={p.barcode}
                        onClick={() => addSkuToSession(p)}
                        className="w-full text-left px-3 py-2 hover:bg-[#F8F4EC] border-b border-[#F0E9DF] flex justify-between items-center cursor-pointer"
                      >
                        <div>
                          <div className="font-semibold text-[#3B281A]">{pName(p.barcode, p.name_vn, p.name_en)}</div>
                          <div className="font-mono text-[10px] text-[#6e5543]">{p.barcode} • Cloud 3001: {p.stock_3001 ?? 0}</div>
                        </div>
                        <span className="text-[11px] font-bold text-[#234E36]">+ {t('Thêm', 'Add')}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Items table */}
            <div className="overflow-x-auto border border-[#E6DDD1] rounded-lg">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="bg-[#F8F4EC] border-b border-[#E6DDD1] text-[#6e5543]">
                    <th className="py-2 px-2.5">SKU / {t('Sản phẩm', 'Product')}</th>
                    <th className="py-2 px-2 text-right">{t('Tồn Cloud', 'Cloud Qty')}</th>
                    <th className="py-2 px-2 text-center">{t('Tồn Thực tế', 'Counted')}</th>
                    <th className="py-2 px-2 text-right">{t('Chênh lệch', 'Variance')}</th>
                    <th className="py-2 px-2 text-right">{t('Giá trị lệch', 'Variance Value')}</th>
                    <th className="py-2 px-2.5">{t('Nguyên nhân', 'Reason')}</th>
                    <th className="py-2 px-2.5">{t('Đề xuất xử lý Cloud', 'Cloud Action')}</th>
                    {!isFinalized && <th className="py-2 px-2"></th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F0E9DF]">
                  {(activeSession.items || []).length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-6 text-center text-[#6e5543]">
                        {t('Chưa có SKU nào trong phiếu. Dùng ô tìm kiếm phía trên để thêm SKU cần kiểm kê.', 'No SKUs yet. Use the search box above to add SKUs.')}
                      </td>
                    </tr>
                  ) : (activeSession.items || []).map((it: any, idx: number) => (
                    <tr key={`${it.barcode}-${idx}`} className={Number(it.erp_qty) < 0 ? 'bg-red-50/40' : ''}>
                      <td className="py-2 px-2.5">
                        <div className="font-semibold text-[#3B281A]">{pName(it.barcode, it.product_name)}</div>
                        <div className="font-mono text-[10px] text-[#6e5543]">{it.barcode}</div>
                      </td>
                      <td className={`py-2 px-2 text-right font-mono font-bold ${Number(it.erp_qty) < 0 ? 'text-[#9A2B26]' : 'text-[#3B281A]'}`}>
                        {fmtNum(it.erp_qty)}
                      </td>
                      <td className="py-2 px-2 text-center">
                        {isFinalized ? (
                          <span className="font-mono font-bold text-[#234E36]">{fmtNum(it.counted_qty)}</span>
                        ) : (
                          <NumberInput
                            min={0}
                            format={false}
                            value={it.counted_qty}
                            onChange={v => updateItemField(idx, 'counted_qty', v)}
                            className="w-16 px-2 py-1 border border-[#D6BCA5] rounded text-center font-mono font-bold bg-white"
                          />
                        )}
                      </td>
                      <td className={`py-2 px-2 text-right font-mono font-bold ${Number(it.diff_qty) === 0 ? 'text-[#234E36]' : Number(it.diff_qty) > 0 ? 'text-[#224B85]' : 'text-[#9A2B26]'}`}>
                        {Number(it.diff_qty) > 0 ? `+${fmtNum(it.diff_qty)}` : fmtNum(it.diff_qty)}
                      </td>
                      <td className="py-2 px-2 text-right font-mono text-[11px] text-[#6e5543]">
                        {fmtVnd(it.diff_value_vnd)}
                      </td>
                      <td className="py-2 px-2.5 min-w-[170px]">
                        {isFinalized ? (
                          <span>{it.reason || '—'}</span>
                        ) : (
                          <select
                            value={REASON_PRESETS.includes(it.reason) ? it.reason : 'Khác'}
                            onChange={e => updateItemField(idx, 'reason', e.target.value)}
                            className="w-full px-2 py-1 border border-[#D6BCA5] rounded bg-white text-[11px]"
                          >
                            {REASON_PRESETS.map(r => <option key={r} value={r}>{r}</option>)}
                          </select>
                        )}
                      </td>
                      <td className="py-2 px-2.5 min-w-[160px]">
                        {isFinalized ? (
                          <span>{it.resolution || '—'}</span>
                        ) : (
                          <input
                            value={it.resolution || ''}
                            onChange={e => updateItemField(idx, 'resolution', e.target.value)}
                            placeholder={t('Hướng xử lý...', 'Resolution...')}
                            className="w-full px-2 py-1 border border-[#D6BCA5] rounded bg-white text-[11px]"
                          />
                        )}
                      </td>
                      {!isFinalized && (
                        <td className="py-2 px-2 text-right">
                          <button
                            type="button"
                            onClick={() => setActiveSession({
                              ...activeSession,
                              items: activeSession.items.filter((_: any, i: number) => i !== idx),
                            })}
                            className="text-[#9A2B26] hover:bg-red-50 p-1 rounded cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Sessions History Table */}
      <div className="bg-white rounded-xl border border-[#E6DDD1] overflow-hidden">
        <div className="px-4 py-2.5 bg-[#FAF7F2] border-b border-[#E6DDD1] font-bold text-xs text-[#3B281A]">
          {t('Lịch sử Phiếu Kiểm kê nhanh', 'Cycle Count Session History')} ({sessions.length})
        </div>
        {loading ? (
          <div className="p-6 text-center text-xs text-[#6e5543]">{t('Đang tải...', 'Loading...')}</div>
        ) : sessions.length === 0 ? (
          <div className="p-8 text-center text-xs text-[#6e5543]">
            {t('Chưa có phiếu kiểm kê nào cho Store 3001. Nhấn nút phía trên để tạo phiếu kiểm kê xử lý tồn âm Cloud.', 'No cycle counts yet. Click a button above to start counting.')}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="bg-[#F8F4EC] border-b border-[#E6DDD1] text-[#6e5543]">
                  <th className="py-2 px-3">{t('Số Phiếu', 'Doc No.')}</th>
                  <th className="py-2 px-3">{t('Ngày / Kỳ Cloud', 'Date / Cloud')}</th>
                  <th className="py-2 px-3 text-right">{t('Số SKU', 'SKUs')}</th>
                  <th className="py-2 px-3 text-right">{t('SKU lệch', 'Variances')}</th>
                  <th className="py-2 px-3 text-right">{t('Giá trị lệch', 'Net Diff Value')}</th>
                  <th className="py-2 px-3">{t('Người kiểm', 'Counted By')}</th>
                  <th className="py-2 px-2 text-center">{t('Trạng thái', 'Status')}</th>
                  <th className="py-2 px-3 text-right">{t('Thao tác', 'Actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0E9DF]">
                {sessions.map(s => (
                  <tr key={s.id} className={`hover:bg-[#FAF7F2] ${activeSession?.id === s.id ? 'bg-emerald-50/40' : ''}`}>
                    <td className="py-2 px-3 font-mono font-bold text-[#3B281A]">{s.doc_no}</td>
                    <td className="py-2 px-3 text-[#6e5543]">{s.count_date} • Cloud {fmtMonth(s.erp_month)}</td>
                    <td className="py-2 px-3 text-right font-mono">{s.sku_count}</td>
                    <td className={`py-2 px-3 text-right font-mono font-bold ${s.variance_skus > 0 ? 'text-[#9A2B26]' : 'text-[#234E36]'}`}>
                      {s.variance_skus}
                    </td>
                    <td className="py-2 px-3 text-right font-mono">{fmtVnd(s.net_diff_value)}</td>
                    <td className="py-2 px-3 text-[#6e5543]">{s.counted_by || '—'}</td>
                    <td className="py-2 px-2 text-center">
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold inline-flex items-center gap-1 ${s.status === 'Finalized' ? 'bg-emerald-50 text-[#234E36]' : 'bg-amber-50 text-amber-800'}`}>
                        {s.status === 'Finalized' && <CheckCircle2 className="w-3 h-3" />}
                        {s.status === 'Finalized' ? t('Đã chốt', 'Finalized') : t('Nháp', 'Draft')}
                      </span>
                    </td>
                    <td className="py-2 px-3 text-right space-x-1.5 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => openSession(s.id)}
                        className="px-2.5 py-1 rounded bg-[#3B281A] text-white text-[11px] font-semibold hover:bg-[#563C28] cursor-pointer"
                      >
                        {t('Mở phiếu', 'Open')}
                      </button>
                      {canExport && (
                        <button
                          type="button"
                          onClick={() => handleExport(s)}
                          className="p-1 rounded border border-[#D6BCA5] text-[#234E36] hover:bg-emerald-50 cursor-pointer align-middle"
                          title={t('Xuất Excel điều chỉnh Cloud', 'Export Excel')}
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {canDelete && s.status !== 'Finalized' && (
                        <button
                          type="button"
                          onClick={() => handleDeleteSession(s)}
                          className="p-1 rounded text-[#9A2B26] hover:bg-red-50 cursor-pointer align-middle"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
