import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle, ArrowDownLeft, Building2, Calendar, CheckCircle2, Clock,
  FileSpreadsheet, Layers, Package, Receipt, Store, Truck, Warehouse, X
} from 'lucide-react';
import { apiGet, fmtMonth, fmtNum, fmtVnd } from '../api';
import { useI18n } from '../i18n';

interface Props {
  item: any;
  reportMonth: string;
  onClose: () => void;
  onToast?: (msg: string, tone?: 'ok' | 'err') => void;
  onOpenMaster?: (barcode: string) => void;
}

type HistoryTab = 'all' | 'receipts' | 'internal_pos' | 'erp_monthly' | 'slips';

const MODAL_BUCKETS = [
  { key: 'le3', label: '≤ 3M', cls: 'bg-emerald-50 border-emerald-200 text-[#15803D]' },
  { key: '4_6', label: '4–6M', cls: 'bg-teal-50 border-teal-200 text-[#0F766E]' },
  { key: '7_12', label: '7–12M', cls: 'bg-amber-50 border-amber-200 text-amber-800' },
  { key: '13_24', label: '13–24M', cls: 'bg-orange-50 border-orange-200 text-orange-800' },
  { key: '25_36', label: '25–36M', cls: 'bg-red-50 border-red-200 text-[#9A2B26]' },
  { key: 'gt36', label: '> 36M', cls: 'bg-rose-100 border-rose-300 text-rose-900' },
] as const;

function fmtShortYm(ym: string) {
  if (!ym || ym.length !== 6) return ym || '';
  return `T${ym.slice(4, 6)}/${ym.slice(2, 4)}`;
}

export default function AgingPoHistoryModal({ item, reportMonth, onClose, onOpenMaster }: Props) {
  const { t, pName } = useI18n();
  const [scopeStore, setScopeStore] = useState<'ITEM' | 'ALL'>('ALL');
  const [activeTab, setActiveTab] = useState<HistoryTab>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [history, setHistory] = useState<any>(null);

  const queryStore = scopeStore === 'ITEM' && (item?.store_code === '3001' || item?.store_code === '9005')
    ? item.store_code
    : 'ALL';

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError('');
    const qs = new URLSearchParams({
      barcode: String(item?.barcode || ''),
      store: queryStore,
      month: reportMonth || '',
    });
    apiGet(`/api/warehouse/aging-stock/barcode-history?${qs.toString()}`, { cacheMs: 15000 })
      .then(res => {
        if (!alive) return;
        setHistory(res);
        setLoading(false);
      })
      .catch(e => {
        if (!alive) return;
        setError(e?.message || 'Lỗi tải lịch sử PO.');
        setLoading(false);
      });
    return () => { alive = false; };
  }, [item?.barcode, queryStore, reportMonth]);

  const product = history?.product;
  const summary = history?.summary || {};
  const receipts: any[] = history?.receipts || [];
  const internalPos: any[] = history?.internal_pos || [];
  const erpMonthly: any[] = history?.erp_monthly || [];
  const warehouseSlips: any[] = history?.warehouse_slips || [];

  const displayName = useMemo(
    () => pName(item?.barcode, product?.name_vn || product?.name_en || item?.product_name || item?.barcode),
    [item?.barcode, item?.product_name, product?.name_vn, product?.name_en, pName]
  );

  const fifoBatches: any[] = Array.isArray(item?.fifo_batches) ? item.fifo_batches : [];

  const nonZeroBuckets = useMemo(() => {
    return MODAL_BUCKETS.map(b => ({
      ...b,
      qty: Number(item?.[`qty_${b.key}`] || 0),
      amtM: Number(item?.[`amt_${b.key}_m`] || 0),
      pct: Number(item?.[`pct_${b.key}`] || 0),
    })).filter(b => b.qty > 0 || b.amtM > 0);
  }, [item]);

  const tabs: { id: HistoryTab; label: string; count: number }[] = [
    {
      id: 'all',
      label: t('Tất cả nguồn', 'All Sources'),
      count: receipts.length + internalPos.length + erpMonthly.length + warehouseSlips.length,
    },
    { id: 'receipts', label: t('Phiếu nhập PO (Cloud)', 'Cloud PO Receipts'), count: receipts.length },
    { id: 'internal_pos', label: t('PO Nội bộ', 'Internal POs'), count: internalPos.length },
    { id: 'erp_monthly', label: t('Lịch sử XNT Cloud', 'Cloud Monthly In/Out'), count: erpMonthly.length },
    { id: 'slips', label: t('Phiếu Kho 9005/3001', 'Warehouse Slips'), count: warehouseSlips.length },
  ];

  const showReceipts = activeTab === 'all' || activeTab === 'receipts';
  const showInternalPos = activeTab === 'all' || activeTab === 'internal_pos';
  const showErpMonthly = activeTab === 'all' || activeTab === 'erp_monthly';
  const showSlips = activeTab === 'all' || activeTab === 'slips';

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[1px] flex items-center justify-center p-3 sm:p-5"
      onClick={onClose}
    >
      <div
        className="bg-white border border-[#D6BCA5] rounded-2xl shadow-2xl w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="bg-[#3B281A] text-[#F8F4EC] px-5 py-4 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="px-2 py-0.5 rounded bg-[#F8F4EC]/15 border border-[#D6BCA5]/40 font-mono font-bold tracking-wide">
                {item?.barcode}
              </span>
              <span className={`px-2 py-0.5 rounded font-bold ${item?.store_code === '9005' ? 'bg-blue-100 text-[#224B85]' : 'bg-emerald-100 text-[#234E36]'}`}>
                {item?.store_code === '9005' ? 'Kho 9005 (3PL)' : 'Cửa hàng 3001'}
              </span>
              {reportMonth && (
                <span className="px-2 py-0.5 rounded bg-[#563B27] text-[#E6DDD1]">
                  {t('Kỳ báo cáo', 'Period')}: {fmtMonth(reportMonth)}
                </span>
              )}
              {item?.aging_segment === 'TRAFFIC_SHORT' && (
                <span className={`px-2 py-0.5 rounded font-semibold ${item?.short_shelf_alert ? 'bg-amber-200 text-amber-950' : 'bg-emerald-200 text-emerald-950'}`}>
                  {item?.short_shelf_alert ? t('Traffic · Check HSD >3T', 'Traffic · Check >3M') : 'Traffic (≤3M)'}
                </span>
              )}
            </div>
            <h3 className="text-base sm:text-lg font-bold mt-1.5 leading-snug break-words">
              {displayName}
            </h3>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#E6DDD1] mt-1">
              <span className="inline-flex items-center gap-1">
                <Building2 className="w-3.5 h-3.5 text-[#D6BCA5]" />
                {product?.supplier_name || item?.supplier || t('Chưa rõ NCC', 'Unknown Supplier')}
                {(product?.supplier_code || item?.supplier_code) ? ` (${product?.supplier_code || item?.supplier_code})` : ''}
              </span>
              {item?.category_code && (
                <span>
                  {t('Nhóm', 'Cat')}: <strong className="text-white">{item.category_code}</strong>
                  {item?.layer1_name ? ` · L${item.layer1} ${item.layer1_name}` : ''}
                </span>
              )}
              {product?.retail_price ? (
                <span>{t('Giá bán lẻ', 'Retail')}: <strong className="text-white">{fmtVnd(product.retail_price)}</strong></span>
              ) : null}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {onOpenMaster && item?.barcode && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenMaster(item.barcode);
                }}
                className="px-2.5 py-1 rounded-lg bg-[#F8F4EC] text-[#3B281A] hover:bg-white text-[11px] font-bold cursor-pointer"
              >
                {t('Mở Master Data →', 'Master Data →')}
              </button>
            )}
            {(item?.store_code === '3001' || item?.store_code === '9005') && (
              <div className="inline-flex bg-[#2a1c12] p-0.5 rounded-lg border border-[#D6BCA5]/30 text-[11px]">
                <button
                  type="button"
                  onClick={() => setScopeStore('ALL')}
                  className={`px-2.5 py-1 rounded-md font-semibold transition-colors ${scopeStore === 'ALL' ? 'bg-[#F8F4EC] text-[#3B281A]' : 'text-[#E6DDD1] hover:text-white'}`}
                >
                  {t('Cả 2 kho', 'All Stores')}
                </button>
                <button
                  type="button"
                  onClick={() => setScopeStore('ITEM')}
                  className={`px-2.5 py-1 rounded-md font-semibold transition-colors ${scopeStore === 'ITEM' ? 'bg-[#F8F4EC] text-[#3B281A]' : 'text-[#E6DDD1] hover:text-white'}`}
                >
                  {t('Chỉ kho', 'Only')} {item.store_code}
                </button>
              </div>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg hover:bg-white/10 text-[#E6DDD1] hover:text-white transition-colors"
              aria-label={t('Đóng', 'Close')}
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto bg-[#FAF7F2] p-4 sm:p-5 space-y-4">
          {/* Row Snapshot + FIFO Aging Card */}
          <div className="bg-white border border-[#E6DDD1] rounded-xl p-4 space-y-3">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="bg-[#F8F4EC] border border-[#E6DDD1] rounded-lg px-3 py-2">
                <div className="text-[11px] text-[#6e5543]">{t('Tồn cuối kỳ (Aging)', 'Closing Stock')}</div>
                <div className="text-base font-bold text-[#3B281A] mt-0.5">
                  {fmtNum(item?.close_qty || 0)} <span className="text-xs font-normal text-[#6e5543]">pcs</span>
                </div>
                <div className="text-xs font-semibold text-[#224B85]">{item?.close_cst_m ?? 0}M đ</div>
              </div>

              <div className="bg-[#F8F4EC] border border-[#E6DDD1] rounded-lg px-3 py-2">
                <div className="text-[11px] text-[#6e5543]">{t('Số đơn PO / Phiếu nhập', 'POs / Cloud Receipts')}</div>
                <div className="text-base font-bold text-[#3B281A] mt-0.5">
                  {loading ? '...' : `${(summary.distinct_po_nos || []).length} PO`}
                  <span className="text-xs font-normal text-[#6e5543]"> · {summary.receipts_count || 0} {t('dòng Cloud', 'lines')}</span>
                </div>
                <div className="text-[11px] text-[#6e5543]">
                  Normal: <strong>{summary.receipts_normal_count || 0}</strong> · Adjust: <strong>{summary.receipts_adjust_count || 0}</strong>
                </div>
              </div>

              <div className="bg-[#F8F4EC] border border-[#E6DDD1] rounded-lg px-3 py-2">
                <div className="text-[11px] text-[#6e5543]">{t('Tổng SL nhập Cloud (PO)', 'Total Cloud Receipt Qty')}</div>
                <div className="text-base font-bold text-[#234E36] mt-0.5">
                  {loading ? '...' : fmtNum(summary.receipts_total_qty || 0)} <span className="text-xs font-normal text-[#6e5543]">pcs</span>
                </div>
                <div className="text-[11px] text-[#6e5543] truncate">
                  {summary.receipts_total_amount ? fmtVnd(summary.receipts_total_amount) : t('Chưa có giá trị PO', 'No PO receipt value')}
                </div>
              </div>

              <div className="bg-[#F8F4EC] border border-[#E6DDD1] rounded-lg px-3 py-2">
                <div className="text-[11px] text-[#6e5543]">{t('Khoảng thời gian nhập PO', 'PO Receipt Date Range')}</div>
                <div className="text-xs font-bold text-[#3B281A] mt-1 font-mono">
                  {loading
                    ? '...'
                    : summary.latest_receipt_date
                      ? `${summary.first_receipt_date || '—'} → ${summary.latest_receipt_date}`
                      : t('Chưa có trong PurchasSlipDetail', 'Not in PurchasSlipDetail')}
                </div>
                <div className="text-[11px] text-[#6e5543] mt-0.5">
                  {t('Tháng có nhập Cloud', 'Cloud Inbound Months')}: <strong>{summary.erp_inbound_months || 0}</strong> ({fmtNum(summary.erp_total_income_qty || 0)} pcs)
                </div>
              </div>
            </div>

            {/* 6-bucket summary + FIFO batches */}
            {(nonZeroBuckets.length > 0 || fifoBatches.length > 0) && (
              <div className="pt-2 border-t border-[#F0E9DF] flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 text-xs">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-semibold text-[#6e5543] mr-1">{t('Cơ cấu tuổi tồn:', 'Age Mix:')}</span>
                  {nonZeroBuckets.map(b => (
                    <span key={b.key} className={`px-2 py-0.5 rounded border font-semibold ${b.cls}`}>
                      {b.label}: {fmtNum(b.qty)} pcs ({b.amtM}M · {b.pct}%)
                    </span>
                  ))}
                </div>
                {fifoBatches.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-semibold text-[#6e5543] mr-1">{t('Lô FIFO suy diễn:', 'FIFO Batches:')}</span>
                    {fifoBatches.map((b: any) => (
                      <span key={`${b.ym}-${b.age}`} className="px-2 py-0.5 rounded bg-[#F8F4EC] border border-[#D6BCA5] font-mono text-[11px] text-[#3B281A]">
                        {fmtShortYm(b.ym)} ({b.age}T): <strong>{fmtNum(b.qty)}</strong>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Distinct PO chips */}
          {!loading && (summary.distinct_po_nos || []).length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-xs bg-white border border-[#E6DDD1] rounded-xl px-4 py-2.5">
              <span className="font-semibold text-[#3B281A] inline-flex items-center gap-1 mr-1">
                <Receipt className="w-3.5 h-3.5 text-[#224B85]" />
                {t('Danh sách số PO liên quan:', 'Related PO Numbers:')}
              </span>
              {(summary.distinct_po_nos as string[]).map(poNo => (
                <span key={poNo} className="px-2 py-0.5 rounded-full bg-blue-50 border border-blue-200 text-[#224B85] font-mono font-semibold text-[11px]">
                  {poNo}
                </span>
              ))}
            </div>
          )}

          {/* Filter Tabs */}
          <div className="flex flex-wrap items-center gap-1.5">
            {tabs.map(tb => {
              const active = activeTab === tb.id;
              return (
                <button
                  key={tb.id}
                  type="button"
                  onClick={() => setActiveTab(tb.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                    active
                      ? 'bg-[#3B281A] text-[#F8F4EC] border-[#3B281A]'
                      : 'bg-white text-[#3B281A] border-[#D6BCA5] hover:bg-[#F8F4EC]'
                  }`}
                >
                  {tb.label}
                  <span className={`ml-1.5 px-1.5 py-0.2 rounded-full text-[10px] ${active ? 'bg-white/20 text-white' : 'bg-[#F8F4EC] text-[#6e5543]'}`}>
                    {loading ? '·' : tb.count}
                  </span>
                </button>
              );
            })}
          </div>

          {loading ? (
            <div className="bg-white border border-[#E6DDD1] rounded-xl py-12 text-center text-sm text-[#6e5543]">
              {t('Đang tải lịch sử PO & biến động tồn kho Cloud...', 'Loading PO receipts & Cloud inventory movement history...')}
            </div>
          ) : error ? (
            <div className="bg-red-50 border border-red-200 rounded-xl p-4 text-sm text-[#9A2B26] flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              {error}
            </div>
          ) : (
            <div className="space-y-4">
              {/* Section 1: Cloud Purchase Receipts (PurchasSlipDetail) */}
              {showReceipts && (
                <div className="bg-white border border-[#E6DDD1] rounded-xl overflow-hidden">
                  <div className="px-4 py-2.5 bg-[#F8F4EC] border-b border-[#E6DDD1] flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 font-bold text-sm text-[#3B281A]">
                      <FileSpreadsheet className="w-4 h-4 text-[#224B85]" />
                      {t('1. Lịch sử Phiếu nhập PO từ Cloud (PurchasSlipDetail)', '1. Cloud Purchase Receipts (PurchasSlipDetail)')}
                    </div>
                    <span className="text-xs text-[#6e5543]">
                      {receipts.length} {t('dòng chứng từ', 'receipt lines')}
                    </span>
                  </div>
                  {receipts.length === 0 ? (
                    <div className="px-4 py-5 text-xs text-[#6e5543]">
                      {t(
                        'Chưa có chứng từ nhập PO cho Barcode này trong bảng PurchasSlipDetail (hiện dữ liệu PO Cloud mới import kỳ gần nhất 09–12/2026 tại 3001; lô tồn cũ hơn hoặc hàng điều chuyển kho xem ở mục Biến động XNT Cloud bên dưới).',
                        'No Cloud PO receipt lines in PurchasSlipDetail for this Barcode yet (check Internal POs or Cloud Monthly Inbound timeline below for older/transferred batches).'
                      )}
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead className="bg-[#FAF7F2] text-[#6e5543] border-b border-[#E6DDD1]">
                          <tr>
                            <th className="py-2 px-3 text-left">{t('Kho', 'Store')}</th>
                            <th className="py-2 px-3 text-left">{t('Ngày nhập PO', 'Purchased Date')}</th>
                            <th className="py-2 px-3 text-left">{t('Số PO', 'PO No.')}</th>
                            <th className="py-2 px-3 text-left">{t('Ngày đặt', 'Order Date')}</th>
                            <th className="py-2 px-3 text-left">{t('Số Slip Cloud', 'Slip No.')}</th>
                            <th className="py-2 px-3 text-left">{t('Phân loại', 'Division')}</th>
                            <th className="py-2 px-3 text-left">{t('Nhà cung cấp', 'Supplier')}</th>
                            <th className="py-2 px-3 text-right">{t('SL Nhập', 'Qty')}</th>
                            <th className="py-2 px-3 text-right">{t('Đơn giá', 'Unit Price')}</th>
                            <th className="py-2 px-3 text-right">{t('Thành tiền', 'Amount')}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#F0E9DF]">
                          {receipts.map((r: any) => {
                            const isAdjust = String(r.division || '').toLowerCase() === 'adjust';
                            return (
                              <tr key={r.id} className="hover:bg-[#FAF7F2]">
                                <td className="py-2 px-3">
                                  <span className={`px-1.5 py-0.5 rounded font-bold text-[10px] ${r.store_code === '9005' ? 'bg-blue-50 text-[#224B85]' : 'bg-emerald-50 text-[#234E36]'}`}>
                                    {r.store_code}
                                  </span>
                                </td>
                                <td className="py-2 px-3 font-mono font-semibold text-[#3B281A] whitespace-nowrap">{r.purchased_date || '—'}</td>
                                <td className="py-2 px-3 font-mono font-semibold text-[#224B85] whitespace-nowrap">{r.po_no || '—'}</td>
                                <td className="py-2 px-3 font-mono text-[#6e5543] whitespace-nowrap">{r.order_date || '—'}</td>
                                <td className="py-2 px-3 font-mono text-[#6e5543] whitespace-nowrap">{r.slip_no}{r.line_no ? ` #${r.line_no}` : ''}</td>
                                <td className="py-2 px-3">
                                  <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${isAdjust ? 'bg-amber-100 text-amber-900' : 'bg-emerald-50 text-[#234E36]'}`}>
                                    {r.division || 'Normal'}
                                  </span>
                                </td>
                                <td className="py-2 px-3 max-w-[200px] truncate" title={r.supplier_name || ''}>
                                  {r.supplier_name || r.supplier_code || '—'}
                                </td>
                                <td className={`py-2 px-3 text-right font-bold ${Number(r.qty) < 0 ? 'text-[#9A2B26]' : 'text-[#3B281A]'}`}>
                                  {fmtNum(r.qty)}
                                </td>
                                <td className="py-2 px-3 text-right text-[#6e5543] whitespace-nowrap">{fmtVnd(r.unit_price || 0)}</td>
                                <td className={`py-2 px-3 text-right font-semibold whitespace-nowrap ${Number(r.amount) < 0 ? 'text-[#9A2B26]' : 'text-[#3B281A]'}`}>
                                  {fmtVnd(r.amount || 0)}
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

              {/* Section 2: Internal Purchase Orders (purchase_orders) */}
              {showInternalPos && (
                <div className="bg-white border border-[#E6DDD1] rounded-xl overflow-hidden">
                  <div className="px-4 py-2.5 bg-[#F8F4EC] border-b border-[#E6DDD1] flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 font-bold text-sm text-[#3B281A]">
                      <Package className="w-4 h-4 text-[#234E36]" />
                      {t('2. Đơn Đặt Hàng Nội Bộ (PO System)', '2. Internal Purchase Orders')}
                    </div>
                    <span className="text-xs text-[#6e5543]">
                      {internalPos.length} {t('đơn PO', 'PO lines')}
                    </span>
                  </div>
                  {internalPos.length === 0 ? (
                    <div className="px-4 py-4 text-xs text-[#6e5543]">
                      {t('Chưa có PO nội bộ nào tạo trên hệ thống cho Barcode này.', 'No internal purchase orders created in system for this Barcode.')}
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead className="bg-[#FAF7F2] text-[#6e5543] border-b border-[#E6DDD1]">
                          <tr>
                            <th className="py-2 px-3 text-left">{t('Số PO', 'PO No.')}</th>
                            <th className="py-2 px-3 text-left">{t('Ngày PO', 'PO Date')}</th>
                            <th className="py-2 px-3 text-left">{t('Loại', 'Category')}</th>
                            <th className="py-2 px-3 text-left">{t('Giao về kho', 'Ship To')}</th>
                            <th className="py-2 px-3 text-left">{t('Nhà cung cấp', 'Supplier')}</th>
                            <th className="py-2 px-3 text-right">{t('SL Đặt', 'Ordered')}</th>
                            <th className="py-2 px-3 text-right">{t('Đã nhận', 'Received')}</th>
                            <th className="py-2 px-3 text-right">{t('Thành tiền', 'Line Total')}</th>
                            <th className="py-2 px-3 text-left">{t('Trạng thái / NK Ref', 'Status / NK Ref')}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#F0E9DF]">
                          {internalPos.map((p: any, i: number) => (
                            <tr key={`${p.po_id}-${i}`} className="hover:bg-[#FAF7F2]">
                              <td className="py-2 px-3 font-mono font-bold text-[#224B85] whitespace-nowrap">
                                {p.po_no}{p.revision_no > 0 ? ` (Rev.${p.revision_no})` : ''}
                              </td>
                              <td className="py-2 px-3 font-mono text-[#3B281A] whitespace-nowrap">{p.po_date || '—'}</td>
                              <td className="py-2 px-3 text-[#6e5543]">{p.po_category || 'Domestic'}</td>
                              <td className="py-2 px-3 text-[#3B281A]">{p.ship_to_warehouse || '—'}</td>
                              <td className="py-2 px-3 max-w-[180px] truncate" title={p.supplier_name || ''}>{p.supplier_name || '—'}</td>
                              <td className="py-2 px-3 text-right font-bold text-[#3B281A]">{fmtNum(p.qty || 0)} {p.unit}</td>
                              <td className="py-2 px-3 text-right font-semibold text-[#234E36]">{fmtNum(p.received_qty || 0)}</td>
                              <td className="py-2 px-3 text-right font-semibold whitespace-nowrap">{fmtVnd(p.line_total || 0)}</td>
                              <td className="py-2 px-3">
                                <span className="px-1.5 py-0.5 rounded bg-blue-50 text-[#224B85] font-semibold text-[10px]">
                                  {p.status}
                                </span>
                                {p.ref_nk_slip_no && (
                                  <span className="ml-1 font-mono text-[10px] text-[#6e5543]">{p.ref_nk_slip_no}</span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {/* Section 3: Cloud 16-Month In/Out History (erp_snapshots) */}
              {showErpMonthly && (
                <div className="bg-white border border-[#E6DDD1] rounded-xl overflow-hidden">
                  <div className="px-4 py-2.5 bg-[#F8F4EC] border-b border-[#E6DDD1] flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 font-bold text-sm text-[#3B281A]">
                      <Calendar className="w-4 h-4 text-[#8B5E3C]" />
                      {t('3. Lịch sử Nhập / Xuất / Tồn theo tháng (Cloud InventoryPLU)', '3. Monthly Cloud In / Out / Closing Timeline')}
                    </div>
                    <span className="text-xs text-[#6e5543]">
                      {erpMonthly.length} {t('dòng tháng', 'month rows')} · {t('Dòng tô xanh = có nhập kho (tạo lô FIFO)', 'Highlighted = Inbound month (FIFO layer)')}
                    </span>
                  </div>
                  {erpMonthly.length === 0 ? (
                    <div className="px-4 py-4 text-xs text-[#6e5543]">
                      {t('Chưa có lịch sử InventoryPLU hàng tháng cho Barcode này.', 'No monthly Cloud snapshot rows for this Barcode.')}
                    </div>
                  ) : (
                    <div className="overflow-x-auto max-h-[340px]">
                      <table className="w-full text-xs">
                        <thead className="bg-[#FAF7F2] text-[#6e5543] border-b border-[#E6DDD1] sticky top-0">
                          <tr>
                            <th className="py-2 px-3 text-left">{t('Tháng', 'Month')}</th>
                            <th className="py-2 px-3 text-left">{t('Kho', 'Store')}</th>
                            <th className="py-2 px-2.5 text-right">{t('Đầu kỳ', 'Open')}</th>
                            <th className="py-2 px-2.5 text-right text-[#15803D]">{t('Nhập (Income)', 'Inbound')}</th>
                            <th className="py-2 px-2.5 text-right text-[#224B85]">{t('Bán (Sales)', 'Sales')}</th>
                            <th className="py-2 px-2.5 text-right">{t('Điều chuyển', 'Move')}</th>
                            <th className="py-2 px-2.5 text-right">{t('Điều chỉnh', 'Adj')}</th>
                            <th className="py-2 px-2.5 text-right font-bold">{t('Tồn cuối', 'Close Qty')}</th>
                            <th className="py-2 px-3 text-right">{t('Giá trị tồn', 'Close Cost')}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#F0E9DF]">
                          {erpMonthly.map((m: any) => {
                            const hasInbound = Number(m.income_qty || 0) > 0;
                            const isSelectedMonth = reportMonth && m.target_month === reportMonth;
                            return (
                              <tr
                                key={`${m.target_month}-${m.store_code}`}
                                className={
                                  hasInbound
                                    ? 'bg-emerald-50/60 hover:bg-emerald-50'
                                    : isSelectedMonth
                                      ? 'bg-[#F8F4EC] font-medium'
                                      : 'hover:bg-[#FAF7F2]'
                                }
                              >
                                <td className="py-1.5 px-3 font-mono font-semibold text-[#3B281A] whitespace-nowrap">
                                  {fmtMonth(m.target_month)}
                                  {isSelectedMonth && (
                                    <span className="ml-1.5 px-1.5 py-0.2 rounded bg-[#3B281A] text-[#F8F4EC] text-[9px]">
                                      {t('Đang xem', 'Viewing')}
                                    </span>
                                  )}
                                </td>
                                <td className="py-1.5 px-3">
                                  <span className={`px-1.5 py-0.5 rounded font-bold text-[10px] ${m.store_code === '9005' ? 'bg-blue-50 text-[#224B85]' : 'bg-emerald-50 text-[#234E36]'}`}>
                                    {m.store_code}
                                  </span>
                                </td>
                                <td className="py-1.5 px-2.5 text-right text-[#6e5543]">{fmtNum(m.open_qty || 0)}</td>
                                <td className={`py-1.5 px-2.5 text-right ${hasInbound ? 'font-bold text-[#15803D]' : 'text-[#c2b2a3]'}`}>
                                  {hasInbound ? `+${fmtNum(m.income_qty)}` : '0'}
                                </td>
                                <td className="py-1.5 px-2.5 text-right text-[#224B85]">{fmtNum(m.sales_qty || 0)}</td>
                                <td className="py-1.5 px-2.5 text-right text-[#6e5543]">{fmtNum(m.movement_qty || 0)}</td>
                                <td className="py-1.5 px-2.5 text-right text-[#6e5543]">{fmtNum(m.adj_qty || 0)}</td>
                                <td className="py-1.5 px-2.5 text-right font-bold text-[#3B281A]">{fmtNum(m.close_qty || 0)}</td>
                                <td className="py-1.5 px-3 text-right text-[#3B281A] whitespace-nowrap">{fmtVnd(m.close_cst || 0)}</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {/* Section 4: Warehouse Slips (9005 / 3001) */}
              {showSlips && (
                <div className="bg-white border border-[#E6DDD1] rounded-xl overflow-hidden">
                  <div className="px-4 py-2.5 bg-[#F8F4EC] border-b border-[#E6DDD1] flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 font-bold text-sm text-[#3B281A]">
                      <Truck className="w-4 h-4 text-[#224B85]" />
                      {t('4. Phiếu Xuất / Nhập Kho nội bộ (9005 & 3001)', '4. Internal Warehouse NK/XK Slips')}
                    </div>
                    <span className="text-xs text-[#6e5543]">
                      {warehouseSlips.length} {t('phiếu', 'slips')}
                    </span>
                  </div>
                  {warehouseSlips.length === 0 ? (
                    <div className="px-4 py-4 text-xs text-[#6e5543]">
                      {t('Chưa có phiếu xuất/nhập kho nội bộ ghi nhận cho Barcode này.', 'No internal warehouse slips recorded for this Barcode yet.')}
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead className="bg-[#FAF7F2] text-[#6e5543] border-b border-[#E6DDD1]">
                          <tr>
                            <th className="py-2 px-3 text-left">{t('Số phiếu', 'Slip No.')}</th>
                            <th className="py-2 px-3 text-left">{t('Loại', 'Type')}</th>
                            <th className="py-2 px-3 text-left">{t('Kho', 'WH')}</th>
                            <th className="py-2 px-3 text-left">{t('Ngày phiếu', 'Date')}</th>
                            <th className="py-2 px-3 text-left">{t('Mục đích / PO Ref', 'Purpose / PO Ref')}</th>
                            <th className="py-2 px-3 text-right">{t('SL Đề nghị', 'Req Qty')}</th>
                            <th className="py-2 px-3 text-right">{t('SL Thực tế', 'Actual Qty')}</th>
                            <th className="py-2 px-3 text-left">{t('Trạng thái', 'Status')}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#F0E9DF]">
                          {warehouseSlips.map((s: any, idx: number) => (
                            <tr key={`${s.slip_id}-${idx}`} className="hover:bg-[#FAF7F2]">
                              <td className="py-2 px-3 font-mono font-bold text-[#3B281A] whitespace-nowrap">{s.slip_no}</td>
                              <td className="py-2 px-3">
                                <span className={`px-1.5 py-0.5 rounded font-bold text-[10px] ${s.slip_type === 'NK' ? 'bg-emerald-50 text-[#234E36]' : 'bg-amber-50 text-amber-800'}`}>
                                  {s.slip_type}
                                </span>
                              </td>
                              <td className="py-2 px-3 font-semibold">{s.warehouse_code}</td>
                              <td className="py-2 px-3 font-mono text-[#6e5543] whitespace-nowrap">{s.slip_date || s.expected_date || '—'}</td>
                              <td className="py-2 px-3 text-[#3B281A]">
                                <span>{s.purpose || '—'}</span>
                                {s.ref_po && <span className="ml-1.5 font-mono text-[10px] text-[#224B85]">PO {s.ref_po}</span>}
                                {s.ref_invoice && <span className="ml-1.5 font-mono text-[10px] text-[#6e5543]">HD {s.ref_invoice}</span>}
                              </td>
                              <td className="py-2 px-3 text-right font-semibold">{fmtNum(s.qty || 0)} {s.unit}</td>
                              <td className="py-2 px-3 text-right font-bold text-[#234E36]">
                                {s.actual_qty !== null && s.actual_qty !== undefined ? fmtNum(s.actual_qty) : '—'}
                              </td>
                              <td className="py-2 px-3">
                                <span className="px-1.5 py-0.5 rounded bg-[#F8F4EC] border border-[#D6BCA5] text-[10px] font-semibold text-[#3B281A]">
                                  {s.status}
                                </span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 bg-white border-t border-[#E6DDD1] flex items-center justify-between text-xs text-[#6e5543]">
          <span>
            {t(
              'Mẹo: Nhấp vào các tab trên để lọc riêng Phiếu nhập PO Cloud, PO nội bộ, XNT theo tháng hoặc Phiếu kho.',
              'Tip: Use tabs above to filter Cloud PO receipts, internal POs, monthly XNT, or warehouse slips.'
            )}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg bg-[#3B281A] hover:bg-[#563B27] text-[#F8F4EC] font-semibold transition-colors"
          >
            {t('Đóng', 'Close')}
          </button>
        </div>
      </div>
    </div>
  );
}
