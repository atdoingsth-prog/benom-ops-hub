import React, { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle, ArrowRightLeft, Check, CheckCircle2, CreditCard, Download, Lightbulb,
  Package, Pencil, Plus, Receipt, RefreshCw, Search, Store, Trash2, UploadCloud, X
} from 'lucide-react';
import { apiDownload, apiGet, apiSend, apiUpload, AuthUser, canDo, fmtMonth, fmtNum, fmtVnd, NavIntent, PrintDoc } from '../api';
import { useI18n } from '../i18n';

const WarehouseSlipsPanel = lazy(() => import('./WarehouseSlipsPanel'));

interface Props {
  user: AuthUser;
  onToast: (msg: string, tone?: 'ok' | 'err') => void;
  onPrint?: (doc: PrintDoc) => void;
  onNavigate?: (tab: string, intent?: NavIntent) => void;
}

type SubMode = 'stock' | 'slips' | 'pos' | 'solution';

export default function Store1001Panel({ user, onToast, onPrint, onNavigate }: Props) {
  const { t, pName } = useI18n();
  const canEdit = canDo(user, 'warehouse.store1001', 'update') || canDo(user, 'warehouse', 'update');
  const canDelete = canDo(user, 'warehouse.store1001', 'delete') || canDo(user, 'warehouse', 'delete');
  const canExport = canDo(user, 'warehouse.store1001', 'export') || canDo(user, 'warehouse', 'export');

  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [subMode, setSubMode] = useState<SubMode>('stock');
  const [importing, setImporting] = useState(false);

  // Stock filters
  const [q, setQ] = useState('');
  const [supplierFilter, setSupplierFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'over_erp' | 'missing_erp' | 'ok'>('ALL');
  const [showAllRows, setShowAllRows] = useState(false);

  // Inline edit / add SKU
  const [editingBc, setEditingBc] = useState<string | null>(null);
  const [editQty, setEditQty] = useState('');
  const [editNote, setEditNote] = useState('');
  const [showAdd, setShowAdd] = useState(false);
  const [newSku, setNewSku] = useState({ barcode: '', product_name: '', scan_qty: '1', note: '' });

  // POS filters
  const [posMonth, setPosMonth] = useState('ALL');

  const load = async (force = false) => {
    setLoading(true);
    try {
      const res = await apiGet('/api/warehouse/store1001', { cacheMs: 30000, force });
      setData(res);
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const handleImportCsv = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImporting(true);
    try {
      const res = await apiUpload('/api/warehouse/store1001/import', file);
      onToast(t(
        `Đã nạp Pivot Scan Store 1001: ${fmtNum(res.imported_skus)} SKU • Tổng ${fmtNum(res.total_qty)} sp!`,
        `Imported Store 1001 Pivot Scan: ${fmtNum(res.imported_skus)} SKUs • Total ${fmtNum(res.total_qty)} pcs!`
      ));
      await load(true);
    } catch (err: any) {
      onToast(err.message, 'err');
    } finally {
      setImporting(false);
    }
  };

  const handleExport = async () => {
    try {
      await apiDownload('/api/warehouse/store1001/export', `Benom_Store1001_AeonBinhTan.xlsx`);
      onToast(t('Đã xuất Excel đối chiếu Store 1001!', 'Exported Store 1001 Excel report!'));
    } catch (err: any) {
      onToast(err.message, 'err');
    }
  };

  const startEdit = (it: any) => {
    setEditingBc(it.barcode);
    setEditQty(String(it.scan_qty));
    setEditNote(it.note || '');
  };

  const saveEdit = async (it: any) => {
    try {
      await apiSend('/api/warehouse/store1001/item', 'PUT', {
        barcode: it.barcode,
        product_name: it.product_name,
        scan_qty: Number(editQty),
        note: editNote,
      });
      setEditingBc(null);
      onToast(t(`Đã cập nhật ${it.barcode}: ${editQty} sp`, `Updated ${it.barcode}: ${editQty} pcs`));
      await load(true);
    } catch (err: any) {
      onToast(err.message, 'err');
    }
  };

  const addSku = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiSend('/api/warehouse/store1001/item', 'PUT', {
        barcode: newSku.barcode.trim(),
        product_name: newSku.product_name.trim(),
        scan_qty: Number(newSku.scan_qty),
        note: newSku.note.trim(),
      });
      setNewSku({ barcode: '', product_name: '', scan_qty: '1', note: '' });
      setShowAdd(false);
      onToast(t('Đã thêm SKU vào tồn kho Store 1001!', 'Added SKU to Store 1001 stock!'));
      await load(true);
    } catch (err: any) {
      onToast(err.message, 'err');
    }
  };

  const deleteSku = async (barcode: string) => {
    if (!window.confirm(t(`Xóa mã ${barcode} khỏi tồn kho Store 1001?`, `Delete SKU ${barcode} from Store 1001?`))) return;
    try {
      await apiSend(`/api/warehouse/store1001/item/${encodeURIComponent(barcode)}`, 'DELETE');
      onToast(t(`Đã xóa SKU ${barcode}`, `Deleted SKU ${barcode}`));
      await load(true);
    } catch (err: any) {
      onToast(err.message, 'err');
    }
  };

  const filteredItems = useMemo(() => {
    const items: any[] = data?.items || [];
    const kw = q.trim().toLowerCase();
    return items.filter(it => {
      if (supplierFilter !== 'ALL' && it.supplier !== supplierFilter) return false;
      if (statusFilter !== 'ALL' && it.recon_status !== statusFilter) return false;
      if (kw) {
        const hay = `${it.barcode} ${it.product_name} ${it.name_en || ''} ${it.supplier} ${it.layer1}`.toLowerCase();
        if (!hay.includes(kw)) return false;
      }
      return true;
    });
  }, [data?.items, q, supplierFilter, statusFilter]);

  const filteredReceipts = useMemo(() => {
    const rs: any[] = data?.pos?.receipts || [];
    return posMonth === 'ALL' ? rs : rs.filter(r => r.sales_month === posMonth);
  }, [data?.pos?.receipts, posMonth]);

  if (loading && !data) {
    return (
      <div className="bg-white rounded-xl p-8 border border-[#E6DDD1] text-center text-xs text-[#6e5543]">
        {t('Đang tải dữ liệu Pop-up Store 1001 (Aeon Mall Bình Tân)...', 'Loading Pop-up Store 1001 (Aeon Mall Binh Tan)...')}
      </div>
    );
  }

  const s = data?.summary || {};
  const mismatchTotal = (s.over_erp_count || 0) + (s.missing_in_erp_count || 0);
  const pos = data?.pos || { payments: {}, daily: [], monthly: [], receipts: [] };
  const payList = [
    { label: t('Tiền mặt', 'Cash'), value: Number(pos.payments?.cash) || 0, color: 'bg-emerald-600' },
    { label: t('Thẻ (Credit)', 'Credit Card'), value: Number(pos.payments?.credit) || 0, color: 'bg-[#224B85]' },
    { label: t('Chuyển khoản', 'Bank Transfer'), value: Number(pos.payments?.bank) || 0, color: 'bg-teal-600' },
    { label: 'MoMo', value: Number(pos.payments?.momo) || 0, color: 'bg-pink-700' },
    { label: 'VNPay', value: Number(pos.payments?.vnpay) || 0, color: 'bg-sky-600' },
    { label: t('Công nợ / Voucher', 'AR / Voucher'), value: (Number(pos.payments?.receivable) || 0) + (Number(pos.payments?.voucher) || 0), color: 'bg-amber-600' },
  ].filter(p => p.value > 0);
  const payTotal = payList.reduce((acc, p) => acc + p.value, 0) || 1;
  const maxDailyRev = Math.max(1, ...(pos.daily || []).map((d: any) => Number(d.revenue) || 0));
  const visibleItems = showAllRows ? filteredItems : filteredItems.slice(0, 50);

  return (
    <div className="space-y-4">
      {/* Context Banner */}
      <div className="bg-amber-50/80 border border-amber-200 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-950">
        <div className="flex items-start gap-2">
          <Store className="w-4 h-4 text-amber-800 shrink-0 mt-0.5" />
          <div>
            <strong>{t('Pop-up Store 1001 — Aeon Mall Bình Tân', 'Pop-up Store 1001 — Aeon Mall Binh Tan')}</strong>{' '}
            {t(
              '(Chưa tách mã trên Cloud Kohnan): Tồn kho thực tế theo dõi qua file Pivot Scan CSV · Doanh thu tách tự động theo máy POS 20 (NV: BÙI PHẠM THANH XUÂN).',
              '(Pending Kohnan Cloud separation): Stock tracked via Pivot Scan CSV · Revenue isolated automatically via POS Terminal 20 (Staff: BUI PHAM THANH XUAN).'
            )}
          </div>
        </div>
        <button
          type="button"
          onClick={() => load(true)}
          className="px-2.5 py-1 rounded-lg bg-white border border-amber-300 text-amber-900 font-semibold inline-flex items-center gap-1 hover:bg-amber-100 cursor-pointer"
        >
          <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} /> {t('Làm mới', 'Refresh')}
        </button>
      </div>

      {/* 5 KPI Cards (matching Store 3001 UX/UI) */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="bg-white rounded-xl p-3.5 border border-[#E6DDD1]">
          <div className="text-[11px] text-[#6e5543] font-medium flex items-center gap-1">
            <Store className="w-3.5 h-3.5 text-[#8F4F1B]" /> Store 1001 (Aeon BT)
          </div>
          <div className="text-xl font-bold text-[#3B281A] mt-1">{fmtNum(s.sku_count)} SKU</div>
          <div className="text-[11px] text-[#6e5543]">{t('Ngày scan:', 'Scan date:')} {s.scan_date || '—'}</div>
        </div>
        <div className="bg-white rounded-xl p-3.5 border border-[#E6DDD1]">
          <div className="text-[11px] text-[#6e5543] font-medium">{t('Tổng SL Tồn 1001', 'Store 1001 Total Qty')}</div>
          <div className="text-xl font-bold text-[#234E36] mt-1">{fmtNum(s.total_scan_qty)} {t('sp', 'pcs')}</div>
          <div className="text-[11px] text-[#6e5543]">{t('Theo Pivot Scan CSV', 'From Pivot Scan CSV')}</div>
        </div>
        <div className="bg-white rounded-xl p-3.5 border border-[#E6DDD1]">
          <div className="text-[11px] text-[#6e5543] font-medium">{t('Giá Trị Vốn 1001', 'Est. Cost Value 1001')}</div>
          <div className="text-xl font-bold text-[#3B281A] mt-1">{fmtVnd(s.total_cost_val)}</div>
          <div className="text-[11px] text-[#6e5543]">{t('Ước theo vốn Cloud 3001', 'Est. from Cloud 3001 cost')}</div>
        </div>
        <div className="bg-white rounded-xl p-3.5 border border-blue-200">
          <div className="text-[11px] text-[#224B85] font-medium flex items-center gap-1">
            <Receipt className="w-3.5 h-3.5" /> {t('Doanh Thu POS 20', 'POS 20 Revenue')}
          </div>
          <div className="text-xl font-bold text-[#224B85] mt-1">{fmtVnd(s.pos_net_sales_incl)}</div>
          <div className="text-[11px] text-[#6e5543]">{fmtNum(s.pos_slips)} bill • {fmtNum(s.pos_items)} {t('sp', 'pcs')}</div>
        </div>
        <div className={`bg-white rounded-xl p-3.5 border ${mismatchTotal > 0 ? 'border-[#9A2B26]' : 'border-[#E6DDD1]'}`}>
          <div className="text-[11px] text-[#6e5543] font-medium">{t('Lệch / Vượt Cloud 3001', 'Cloud 3001 Discrepancy')}</div>
          <div className={`text-xl font-bold mt-1 ${mismatchTotal > 0 ? 'text-[#9A2B26]' : 'text-[#234E36]'}`}>
            {mismatchTotal} SKU
          </div>
          <div className="text-[11px] text-[#6e5543]">
            {s.over_erp_count || 0} {t('vượt tồn', 'over')} • {s.missing_in_erp_count || 0} {t('thiếu mã', 'missing')}
          </div>
        </div>
      </div>

      {/* Sub-mode switcher + Actions */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex flex-wrap rounded-lg border border-[#D6BCA5] bg-white p-1 text-xs gap-0.5">
          <button
            type="button"
            onClick={() => setSubMode('stock')}
            className={`px-3 py-1.5 rounded-md font-semibold cursor-pointer inline-flex items-center gap-1 ${subMode === 'stock' ? 'bg-[#8F4F1B] text-white' : 'text-[#3B281A]'}`}
          >
            <Package className="w-3.5 h-3.5" /> {t('Tồn kho & Đối chiếu 3001', 'Stock & 3001 Reconcile')} ({fmtNum(s.sku_count)})
          </button>
          <button
            type="button"
            onClick={() => setSubMode('slips')}
            className={`px-3 py-1.5 rounded-md font-semibold cursor-pointer inline-flex items-center gap-1 ${subMode === 'slips' ? 'bg-[#224B85] text-white' : 'text-[#3B281A]'}`}
          >
            <ArrowRightLeft className="w-3.5 h-3.5" /> {t('Phiếu NK/XK & Chuyển kho', 'Slips & Transfer')}
          </button>
          <button
            type="button"
            onClick={() => setSubMode('pos')}
            className={`px-3 py-1.5 rounded-md font-semibold cursor-pointer inline-flex items-center gap-1 ${subMode === 'pos' ? 'bg-[#224B85] text-white' : 'text-[#3B281A]'}`}
          >
            <CreditCard className="w-3.5 h-3.5" /> {t('Doanh thu POS 20 (Thanh Xuân)', 'POS 20 Revenue (Thanh Xuan)')} ({fmtNum(s.pos_slips)})
          </button>
          <button
            type="button"
            onClick={() => setSubMode('solution')}
            className={`px-3 py-1.5 rounded-md font-semibold cursor-pointer inline-flex items-center gap-1 ${subMode === 'solution' ? 'bg-[#234E36] text-white' : 'text-[#3B281A]'}`}
          >
            <Lightbulb className="w-3.5 h-3.5" /> {t('Giải pháp & Quy trình', 'Solution & SOP')}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canExport && (
            <label className="px-3 py-1.5 rounded-lg bg-[#8F4F1B] text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-[#733f15] cursor-pointer">
              <UploadCloud className="w-3.5 h-3.5" />
              {importing ? t('Đang nạp...', 'Importing...') : t('Nạp Pivot Scan CSV', 'Import Pivot Scan CSV')}
              <input type="file" accept=".csv" className="hidden" onChange={handleImportCsv} />
            </label>
          )}
          {canExport && (
            <button
              type="button"
              onClick={handleExport}
              className="px-3 py-1.5 rounded-lg bg-[#234E36] text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-[#1b3d2a] cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" /> {t('Xuất Excel 1001', 'Export Excel')}
            </button>
          )}
        </div>
      </div>

      {/* TAB 1B: STORE 1001 SLIPS & INTER-WAREHOUSE TRANSFERS (1001 <-> 3001 <-> 9005) */}
      {subMode === 'slips' && (
        <Suspense fallback={<div className="bg-white rounded-xl border border-[#E6DDD1] p-6 text-center text-xs text-[#6e5543]">{t('Đang tải phiếu kho 1001...', 'Loading Store 1001 slips...')}</div>}>
          <WarehouseSlipsPanel
            user={user}
            warehouseCode="1001"
            onToast={onToast}
            onPrint={onPrint || (() => {})}
            onNavigate={onNavigate}
            onStockChanged={() => load(true)}
          />
        </Suspense>
      )}

      {/* TAB 1: STOCK & Cloud 3001 RECONCILIATION */}
      {subMode === 'stock' && (
        <div className="bg-white rounded-xl border border-[#E6DDD1] overflow-hidden">
          <div className="p-3.5 bg-[#FAF7F2] border-b border-[#E6DDD1] flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#7A6656] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={q}
                  onChange={e => setQ(e.target.value)}
                  placeholder={t('Tìm Barcode, tên SP, NCC...', 'Search barcode, product, supplier...')}
                  className="pl-8 pr-3 py-1.5 rounded-lg border border-[#D6BCA5] bg-white text-xs w-56"
                />
              </div>
              <select
                value={supplierFilter}
                onChange={e => setSupplierFilter(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white text-xs font-semibold text-[#3B281A]"
              >
                <option value="ALL">{t('Tất cả NCC', 'All Suppliers')} ({data?.suppliers?.length || 0})</option>
                {(data?.suppliers || []).map((sup: any) => (
                  <option key={sup.supplier} value={sup.supplier}>{sup.supplier} ({sup.skus} SKU)</option>
                ))}
              </select>
              <select
                value={statusFilter}
                onChange={e => setStatusFilter(e.target.value as any)}
                className="px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white text-xs font-semibold text-[#3B281A]"
              >
                <option value="ALL">{t('Mọi trạng thái', 'All Statuses')}</option>
                <option value="over_erp">{t(`Vượt Cloud 3001 (${s.over_erp_count || 0})`, `Over Cloud 3001 (${s.over_erp_count || 0})`)}</option>
                <option value="missing_erp">{t(`Chưa có Cloud 3001 (${s.missing_in_erp_count || 0})`, `Missing in Cloud (${s.missing_in_erp_count || 0})`)}</option>
                <option value="ok">{t('Hợp lệ / Khớp', 'OK / Reconciled')}</option>
              </select>
            </div>
            {canEdit && (
              <button
                type="button"
                onClick={() => setShowAdd(v => !v)}
                className="px-2.5 py-1.5 rounded-lg bg-[#3B281A] text-white text-xs font-semibold inline-flex items-center gap-1 hover:bg-[#563C28] cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" /> {t('Thêm SKU', 'Add SKU')}
              </button>
            )}
          </div>

          {showAdd && (
            <form onSubmit={addSku} className="p-3.5 bg-amber-50/50 border-b border-amber-200 flex flex-wrap items-end gap-2 text-xs">
              <div>
                <label className="block text-[10px] font-bold text-[#6e5543] mb-0.5">Barcode *</label>
                <input required value={newSku.barcode} onChange={e => setNewSku({ ...newSku, barcode: e.target.value })} className="px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white w-40 font-mono" />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-[#6e5543] mb-0.5">{t('Tên SP', 'Product Name')}</label>
                <input value={newSku.product_name} onChange={e => setNewSku({ ...newSku, product_name: e.target.value })} className="px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white w-56" />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-[#6e5543] mb-0.5">{t('SL Scan', 'Scan Qty')}</label>
                <input type="number" min={0} required value={newSku.scan_qty} onChange={e => setNewSku({ ...newSku, scan_qty: e.target.value })} className="px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white w-20 text-right" />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-[#6e5543] mb-0.5">{t('Ghi chú', 'Note')}</label>
                <input value={newSku.note} onChange={e => setNewSku({ ...newSku, note: e.target.value })} className="px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white w-40" />
              </div>
              <button type="submit" className="px-3 py-1.5 rounded-lg bg-[#234E36] text-white font-bold cursor-pointer">{t('Lưu', 'Save')}</button>
              <button type="button" onClick={() => setShowAdd(false)} className="px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white cursor-pointer">{t('Hủy', 'Cancel')}</button>
            </form>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="bg-[#FAF7F2] border-b border-[#E6DDD1] text-[#6e5543]">
                  <th className="py-2.5 px-3">Barcode</th>
                  <th className="py-2.5 px-3">{t('Sản phẩm & NCC', 'Product & Supplier')}</th>
                  <th className="py-2.5 px-3 text-right">{t('Tồn Scan 1001', '1001 Scan Qty')}</th>
                  <th className="py-2.5 px-3 text-right">{t(`Cloud 3001 (${fmtMonth(s.erp3001_latest_month)})`, `Cloud 3001 (${fmtMonth(s.erp3001_latest_month)})`)}</th>
                  <th className="py-2.5 px-3 text-right">{t('Ước thực tại 3001', 'Est. Parkson 3001')}</th>
                  <th className="py-2.5 px-3 text-right">{t('Đơn giá vốn', 'Unit Cost')}</th>
                  <th className="py-2.5 px-3 text-right">{t('Giá trị vốn 1001', '1001 Cost Val')}</th>
                  <th className="py-2.5 px-3 text-center">{t('Đối chiếu', 'Status')}</th>
                  {(canEdit || canDelete) && <th className="py-2.5 px-3 text-right">{t('Sửa', 'Edit')}</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0E9DF]">
                {visibleItems.map((it: any) => {
                  const isEditing = editingBc === it.barcode;
                  return (
                    <tr key={it.barcode} className="hover:bg-[#FAF7F2]">
                      <td className="py-2 px-3 font-mono text-[11px] whitespace-nowrap">{it.barcode}</td>
                      <td className="py-2 px-3">
                        <div className="font-semibold text-[#3B281A]">{pName(it.barcode, it.product_name)}</div>
                        <div className="text-[10px] text-[#7A6656]">{it.supplier} • {it.layer1}</div>
                      </td>
                      <td className="py-2 px-3 text-right font-bold text-[#8F4F1B]">
                        {isEditing ? (
                          <input
                            type="number"
                            min={0}
                            value={editQty}
                            onChange={e => setEditQty(e.target.value)}
                            className="w-16 px-1.5 py-0.5 border border-[#8F4F1B] rounded text-right bg-white"
                          />
                        ) : fmtNum(it.scan_qty)}
                      </td>
                      <td className="py-2 px-3 text-right text-[#563C28]">{fmtNum(it.erp3001_qty)}</td>
                      <td className={`py-2 px-3 text-right font-semibold ${it.parkson3001_est_qty < 0 ? 'text-[#9A2B26]' : 'text-[#234E36]'}`}>
                        {fmtNum(it.parkson3001_est_qty)}
                      </td>
                      <td className="py-2 px-3 text-right text-[#6e5543]">{it.unit_cost > 0 ? fmtVnd(it.unit_cost) : '—'}</td>
                      <td className="py-2 px-3 text-right font-semibold text-[#3B281A]">{it.cost_val > 0 ? fmtVnd(it.cost_val) : '—'}</td>
                      <td className="py-2 px-3 text-center whitespace-nowrap">
                        {it.recon_status === 'over_erp' ? (
                          <span className="px-2 py-0.5 rounded-full bg-red-50 text-[#9A2B26] border border-red-200 text-[10px] font-bold inline-flex items-center gap-0.5">
                            <AlertTriangle className="w-2.5 h-2.5" /> {t('Vượt Cloud', 'Over Cloud')}
                          </span>
                        ) : it.recon_status === 'missing_erp' ? (
                          <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-900 border border-amber-200 text-[10px] font-bold">
                            {t('Thiếu Cloud', 'No Cloud')}
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-[#234E36] text-[10px] font-bold inline-flex items-center gap-0.5">
                            <CheckCircle2 className="w-2.5 h-2.5" /> OK
                          </span>
                        )}
                      </td>
                      {(canEdit || canDelete) && (
                        <td className="py-2 px-3 text-right whitespace-nowrap">
                          {isEditing ? (
                            <span className="inline-flex items-center gap-1">
                              <button type="button" onClick={() => saveEdit(it)} className="p-1 rounded bg-emerald-600 text-white cursor-pointer"><Check className="w-3 h-3" /></button>
                              <button type="button" onClick={() => setEditingBc(null)} className="p-1 rounded bg-stone-200 text-stone-700 cursor-pointer"><X className="w-3 h-3" /></button>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1">
                              {canEdit && (
                                <button type="button" onClick={() => startEdit(it)} className="p-1 rounded hover:bg-[#EFE6D8] text-[#563C28] cursor-pointer"><Pencil className="w-3 h-3" /></button>
                              )}
                              {canDelete && (
                                <button type="button" onClick={() => deleteSku(it.barcode)} className="p-1 rounded hover:bg-red-50 text-[#9A2B26] cursor-pointer"><Trash2 className="w-3 h-3" /></button>
                              )}
                            </span>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {filteredItems.length > 50 && (
            <div className="p-3 bg-[#FAF7F2] border-t border-[#E6DDD1] text-center">
              <button
                type="button"
                onClick={() => setShowAllRows(v => !v)}
                className="px-4 py-1.5 rounded-lg border border-[#D6BCA5] bg-white text-xs font-bold text-[#3B281A] hover:bg-[#F3ECE0] cursor-pointer"
              >
                {showAllRows
                  ? t('Thu gọn về Top 50', 'Show Top 50')
                  : t(`Xem toàn bộ ${fmtNum(filteredItems.length)} SKU`, `Show all ${fmtNum(filteredItems.length)} SKUs`)}
              </button>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: POS 20 REVENUE (BÙI PHẠM THANH XUÂN) */}
      {subMode === 'pos' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {/* Monthly summary */}
            <div className="bg-white rounded-xl p-4 border border-[#E6DDD1] space-y-2.5">
              <div className="text-xs font-extrabold text-[#3B281A]">{t('Doanh thu theo tháng (POS 20)', 'Monthly Revenue (POS 20)')}</div>
              {(pos.monthly || []).length === 0 ? (
                <div className="text-xs text-[#7A6656] py-3">{t('Chưa có hóa đơn POS 20.', 'No POS 20 receipts yet.')}</div>
              ) : (
                <div className="space-y-2">
                  {(pos.monthly || []).map((m: any) => (
                    <button
                      key={m.month}
                      type="button"
                      onClick={() => setPosMonth(posMonth === m.month ? 'ALL' : m.month)}
                      className={`w-full text-left p-2.5 rounded-lg border text-xs flex items-center justify-between cursor-pointer ${
                        posMonth === m.month ? 'bg-blue-50 border-[#224B85]' : 'bg-[#FAF7F2] border-[#E6DDD1] hover:bg-[#F3ECE0]'
                      }`}
                    >
                      <div>
                        <div className="font-bold text-[#3B281A]">{m.month}</div>
                        <div className="text-[10px] text-[#7A6656]">{fmtNum(m.slips)} bill • {fmtNum(m.items)} sp</div>
                      </div>
                      <div className="font-extrabold text-[#224B85]">{fmtVnd(m.revenue)}</div>
                    </button>
                  ))}
                </div>
              )}
              <div className="pt-2 border-t border-[#EFE6D8] text-[11px] text-[#6e5543]">
                {t('Nhân viên đứng máy:', 'Assigned staff:')} <strong>{(s.pos_staff_names || []).join(', ') || 'BÙI PHẠM THANH XUÂN'}</strong>
              </div>
            </div>

            {/* Payment breakdown */}
            <div className="bg-white rounded-xl p-4 border border-[#E6DDD1] space-y-2.5">
              <div className="text-xs font-extrabold text-[#3B281A]">{t('Cơ cấu thanh toán POS 20', 'POS 20 Payment Mix')}</div>
              <div className="space-y-2">
                {payList.map(p => {
                  const pct = Number(((p.value / payTotal) * 100).toFixed(1));
                  return (
                    <div key={p.label} className="space-y-1 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-[#563C28]">{p.label}</span>
                        <span className="font-bold text-[#3B281A]">{fmtVnd(p.value)} ({pct}%)</span>
                      </div>
                      <div className="h-2 rounded-full bg-[#F0E9DF] overflow-hidden">
                        <div className={`h-full rounded-full ${p.color}`} style={{ width: `${Math.max(2, pct)}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Daily revenue bars */}
            <div className="bg-white rounded-xl p-4 border border-[#E6DDD1] space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-extrabold text-[#3B281A]">{t('Biến động doanh thu theo ngày', 'Daily Revenue Trend')}</span>
                <span className="text-[10px] text-[#7A6656]">{s.pos_min_date} → {s.pos_max_date}</span>
              </div>
              <div className="flex items-end gap-1 h-32 pt-2">
                {(pos.daily || []).slice(-21).map((d: any) => {
                  const h = Math.max(6, Math.round((Number(d.revenue) / maxDailyRev) * 100));
                  return (
                    <div key={d.date} className="flex-1 h-full flex flex-col items-center justify-end group" title={`${d.date}: ${fmtVnd(d.revenue)} (${d.slips} bill)`}>
                      <div className="w-full rounded-t bg-[#224B85]/85 group-hover:bg-[#8F4F1B] transition-colors" style={{ height: `${h}%` }} />
                    </div>
                  );
                })}
              </div>
              <div className="text-[11px] text-[#6e5543]">
                {t('Giá trị TB / bill (AOV):', 'Avg Order Value (AOV):')} <strong className="text-[#3B281A]">{fmtVnd(s.pos_avg_slip_val)}</strong>
              </div>
            </div>
          </div>

          {/* POS 20 Receipts table */}
          <div className="bg-white rounded-xl border border-[#E6DDD1] overflow-hidden">
            <div className="px-4 py-3 bg-[#FAF7F2] border-b border-[#E6DDD1] flex items-center justify-between text-xs">
              <span className="font-bold text-[#3B281A]">
                {t('Danh sách hóa đơn POS 20', 'POS 20 Receipts')} ({filteredReceipts.length})
              </span>
              {posMonth !== 'ALL' && (
                <button type="button" onClick={() => setPosMonth('ALL')} className="text-[#224B85] font-semibold hover:underline cursor-pointer">
                  {t('Hiện tất cả tháng', 'Show all months')}
                </button>
              )}
            </div>
            <div className="overflow-x-auto max-h-[420px]">
              <table className="w-full text-xs text-left">
                <thead className="sticky top-0 bg-[#FAF7F2] border-b border-[#E6DDD1] text-[#6e5543]">
                  <tr>
                    <th className="py-2 px-3">Slip No.</th>
                    <th className="py-2 px-3">{t('Ngày / Giờ', 'Date / Hour')}</th>
                    <th className="py-2 px-3">{t('Nhân viên', 'Staff')}</th>
                    <th className="py-2 px-3 text-center">POS</th>
                    <th className="py-2 px-3 text-center">{t('Loại', 'Type')}</th>
                    <th className="py-2 px-3 text-right">{t('SL SP', 'Items')}</th>
                    <th className="py-2 px-3 text-right">{t('Doanh thu (gồm VAT)', 'Net Sales (incl. VAT)')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F0E9DF]">
                  {filteredReceipts.map((r: any) => (
                    <tr key={r.slip_no} className="hover:bg-[#FAF7F2]">
                      <td className="py-2 px-3 font-mono text-[11px]">{r.slip_no}</td>
                      <td className="py-2 px-3 whitespace-nowrap">{r.sales_date} <span className="text-[#8C7A6B]">({r.hour}h)</span></td>
                      <td className="py-2 px-3">{r.sales_staff}</td>
                      <td className="py-2 px-3 text-center font-bold text-[#224B85]">{r.pos_terminal}</td>
                      <td className="py-2 px-3 text-center">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          r.div_type === 'Sales' ? 'bg-emerald-50 text-[#234E36]' : 'bg-red-50 text-[#9A2B26]'
                        }`}>{r.div_type}</span>
                      </td>
                      <td className="py-2 px-3 text-right">{fmtNum(r.items)}</td>
                      <td className={`py-2 px-3 text-right font-bold ${r.net_sales_incl < 0 ? 'text-[#9A2B26]' : 'text-[#3B281A]'}`}>{fmtVnd(r.net_sales_incl)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: OPERATIONAL SOLUTION & ROADMAP */}
      {subMode === 'solution' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
          <div className="bg-white rounded-xl p-5 border border-[#E6DDD1] space-y-3">
            <h3 className="text-sm font-extrabold text-[#3B281A] flex items-center gap-2">
              <Lightbulb className="w-4 h-4 text-amber-700" />
              {t('1. Cơ chế Tách Số Liệu Ảo (Không chờ Cloud Kohnan)', '1. Virtual Separation Model (Before Cloud Split)')}
            </h3>
            <ul className="space-y-2 text-[#563C28] list-disc pl-5 leading-relaxed">
              <li><b>{t('Doanh thu 1001:', 'Revenue 1001:')}</b> {t('Mỗi khi nạp Journal Transaction CSV trên Dashboard, hệ thống tự động lọc mọi hóa đơn có POS Terminal = 20 (hoặc nhân viên BÙI PHẠM THANH XUÂN) để tính doanh thu riêng cho Aeon Mall Bình Tân.', 'Every Journal Transaction CSV upload auto-isolates POS Terminal 20 (BUI PHAM THANH XUAN) receipts for Aeon Mall Binh Tan.')}</li>
              <li><b>{t('Tồn kho 1001:', 'Stock 1001:')}</b> {t('Dùng trực tiếp file Pivot Scan CSV (Barcode, Tên SP, Sum of Số lượng) làm mốc tồn thực tế của Store 1001 — nạp lại bất cứ lúc nào sau kiểm kê.', 'Directly uses the Pivot Scan CSV as Store 1001 baseline stock — re-import anytime after a cycle count.')}</li>
              <li><b>{t('Bù trừ tồn 3001 (Parkson LTT):', 'Net Parkson 3001 Stock:')}</b> {t('Tự động tính Ước tính thực tại 3001 = Cloud 3001 (gộp) − Tồn Scan 1001, đồng thời cảnh báo đỏ nếu mã nào có Tồn 1001 > Cloud 3001.', 'Auto-calculates Est. Parkson 3001 = Cloud 3001 (merged) − 1001 Scan Qty, flagging SKUs where 1001 > Cloud 3001.')}</li>
            </ul>
          </div>
          <div className="bg-white rounded-xl p-5 border border-[#E6DDD1] space-y-3">
            <h3 className="text-sm font-extrabold text-[#3B281A] flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-[#234E36]" />
              {t('2. Quy trình vận hành chuẩn đề xuất hàng tuần', '2. Recommended Weekly SOP')}
            </h3>
            <ol className="space-y-2 text-[#563C28] list-decimal pl-5 leading-relaxed">
              <li><b>{t('Chốt POS 20 nghiêm ngặt:', 'Strict POS 20 discipline:')}</b> {t('Toàn bộ đơn bán tại Aeon Mall Bình Tân bắt buộc quét trên máy POS 20 để tránh lẫn doanh thu với Store 3001 (POS 01/02).', 'Ring up all Aeon Mall Binh Tan sales exclusively on POS 20 to avoid mixing with Parkson 3001 (POS 01/02).')}</li>
              <li><b>{t('Kiểm kê & nạp Pivot Scan định kỳ:', 'Weekly Pivot Scan refresh:')}</b> {t('Xuất file kiểm kê Pivot cuối tuần → bấm "Nạp Pivot Scan CSV" tại Store 1001 để cập nhật tức thì tồn kho & giá trị vốn.', 'Export weekly scan count → click "Import Pivot Scan CSV" in Store 1001 to refresh stock & cost value.')}</li>
              <li><b>{t('Chuẩn bị sẵn sàng tách mã Cloud 1001:', 'Cloud Cutover readiness:')}</b> {t('Khi Kohnan cấp mã kho 1001 riêng, dùng nút "Xuất Excel 1001" làm biên bản chuyển số dư đầu kỳ (Opening Balance) chuẩn xác.', 'When Kohnan activates Cloud Store 1001, export Excel 1001 directly as the official Opening Balance sheet.')}</li>
            </ol>
          </div>
        </div>
      )}
    </div>
  );
}
