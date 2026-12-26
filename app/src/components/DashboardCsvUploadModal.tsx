import React, { useState } from 'react';
import { CheckCircle2, FileSpreadsheet, Receipt, Truck, UploadCloud, Warehouse, X } from 'lucide-react';
import { apiUpload, AuthUser, canDo, fmtNum } from '../api';
import { useI18n } from '../i18n';

export type DashboardCsvType = 'transaction' | 'transaction_detail' | 'erp';

interface Props {
  user: AuthUser;
  initialType: DashboardCsvType;
  onClose: () => void;
  onSuccess: () => void;
  onToast: (msg: string, tone?: 'ok' | 'err') => void;
}

export default function DashboardCsvUploadModal({ user, initialType, onClose, onSuccess, onToast }: Props) {
  const { lang, t } = useI18n();
  const canTx = canDo(user, 'sales', 'export');
  const canTxDetail = canDo(user, 'delivery3pl', 'export');
  const canErp = canDo(user, 'warehouse', 'approve');

  const [csvType, setCsvType] = useState<DashboardCsvType>(initialType);
  const [replaceMonth, setReplaceMonth] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [result, setResult] = useState<{ type: DashboardCsvType; data: any } | null>(null);

  const meta: Record<DashboardCsvType, {
    icon: any;
    color: string;
    titleVi: string;
    titleEn: string;
    descVi: string;
    descEn: string;
    fileHint: string;
    allowed: boolean;
  }> = {
    transaction: {
      icon: Receipt,
      color: 'from-[#2C64B3] to-[#1A3B6E]',
      titleVi: 'Nạp Journal Transaction CSV (POS Header)',
      titleEn: 'Import Journal Transaction CSV (POS Header)',
      descVi: 'Cập nhật tức thì doanh thu tháng, số khách hàng, hóa đơn (slips), thu ngân, phương thức thanh toán & hủy/trả trên Sales & Dashboard.',
      descEn: 'Instantly updates monthly revenue, customer slips, cashiers, payment methods & void/return analytics on Sales & Dashboard.',
      fileHint: 'transaction_*.csv (Trading DateTime, Sales Day, Store, POS, Slip No., Cash/Credit/Bank/MoMo/VNPay...)',
      allowed: canTx,
    },
    transaction_detail: {
      icon: Truck,
      color: 'from-[#2D7A8C] to-[#194E5C]',
      titleVi: 'Nạp Journal Transaction_Detail CSV (3PL & SKU)',
      titleEn: 'Import Journal Transaction_Detail CSV (3PL & SKU)',
      descVi: 'Tự động tách phí giao hàng / lắp đặt, Net Sales (Tax excl.) và danh sách đơn giao cho Báo cáo 3PL & tra cứu chi tiết hóa đơn.',
      descEn: 'Auto-splits delivery/install fees, Net Sales (Tax excl.), and tracked delivery slips for 3PL Report & slip item lookup.',
      fileHint: 'transaction_detail_*.csv (tự động nén tiền xử lý chống tràn RAM)',
      allowed: canTxDetail,
    },
    erp: {
      icon: Warehouse,
      color: 'from-[#5B4636] to-[#3B281A]',
      titleVi: 'Nạp Inventory 9005/3001 CSV (InventoryPLU)',
      titleEn: 'Import Inventory 9005/3001 CSV (InventoryPLU)',
      descVi: 'Kéo thả file 69 cột từ Cloud Kohnan (áp dụng cho cả Kho 9005, Store 3001 và Pop-up 1001). Tự nhận diện kho/tháng, lọc SKU benom và cập nhật tồn kho & diện tích.',
      descEn: 'Drop the 69-column InventoryPLU CSV (WH 9005, Store 3001, or Pop-up 1001). Auto-detects store/month, filters benom SKUs & updates stock/area.',
      fileHint: 'InventoryPLU_*.csv (tối đa 150 MB — tự động nén & stream)',
      allowed: canErp,
    },
  };

  const active = meta[csvType];
  const ActiveIcon = active.icon;

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    setResult(null);
    try {
      if (csvType === 'transaction') {
        const url = replaceMonth ? '/api/sales/import-transactions?replace_month=1' : '/api/sales/import-transactions';
        const res = await apiUpload(url, file);
        setResult({ type: 'transaction', data: res });
        const removedNote = res.removed_stale_slips > 0
          ? t(` • Đã dọn ${fmtNum(res.removed_stale_slips)} phiếu cũ thừa`, ` • Removed ${fmtNum(res.removed_stale_slips)} stale slips`)
          : '';
        onToast(
          t(
            `Đã nạp ${fmtNum(res.total_slips)} phiếu transaction (${(res.months || []).join(', ')})${removedNote}!`,
            `Imported ${fmtNum(res.total_slips)} POS transaction slips (${(res.months || []).join(', ')})${removedNote}!`
          )
        );
      } else if (csvType === 'transaction_detail') {
        const { precompactPosTransactionCsv } = await import('../lib/csvPrecompact');
        const prep = await precompactPosTransactionCsv(file);
        const url = replaceMonth ? '/api/delivery-tracking/upload-pos?replace_month=1' : '/api/delivery-tracking/upload-pos';
        const res = await apiUpload(url, prep.file);
        setResult({ type: 'transaction_detail', data: res });
        const removedNote = res.removed_stale_slips > 0
          ? t(` • Dọn ${fmtNum(res.removed_stale_slips)} POS cũ`, ` • Removed ${fmtNum(res.removed_stale_slips)} stale slips`)
          : '';
        onToast(
          t(
            `Đã nạp ${fmtNum(res.total_pos_slips)} hóa đơn POS • Tự tách ${fmtNum(res.auto_tracked_delivery_slips)} đơn có giao/lắp${removedNote}!`,
            `Imported ${fmtNum(res.total_pos_slips)} POS slips • Auto-tracked ${fmtNum(res.auto_tracked_delivery_slips)} delivery slips${removedNote}!`
          )
        );
      } else {
        const { precompactErpCsv } = await import('../lib/csvPrecompact');
        const prep = await precompactErpCsv(file);
        const url = prep.rawLines > 0 ? `/api/erp/upload?raw_lines=${prep.rawLines}` : '/api/erp/upload';
        const res = await apiUpload(url, prep.file);
        setResult({ type: 'erp', data: res });
        onToast(
          t(
            `Đã nạp ${fmtNum(res.imported_skus)} SKU benom cho Kho/Store ${res.store_code} (${res.target_month})!`,
            `Imported ${fmtNum(res.imported_skus)} benom SKUs for WH/Store ${res.store_code} (${res.target_month})!`
          )
        );
      }
      onSuccess();
    } catch (err: any) {
      onToast(err.message, 'err');
    } finally {
      setUploading(false);
    }
  };

  const switcherOptions: Array<{ key: DashboardCsvType; shortLabel: string; label: string; icon: any; allowed: boolean }> = [
    { key: 'transaction', shortLabel: 'Journal Transaction', label: 'Journal Transaction CSV (POS Header)', icon: Receipt, allowed: canTx },
    { key: 'transaction_detail', shortLabel: 'Transaction_Detail', label: 'Journal Transaction_Detail CSV (3PL)', icon: Truck, allowed: canTxDetail },
    { key: 'erp', shortLabel: 'Inventory 9005/3001', label: 'Inventory 9005/3001 CSV', icon: Warehouse, allowed: canErp },
  ];

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[1px] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="bg-[#FFFDF9] border border-[#DCCBB6] rounded-2xl shadow-2xl w-full max-w-2xl overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="px-5 py-4 bg-[#FBF7F0] border-b border-[#E6DAC8] flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className={`w-10 h-10 rounded-xl bg-gradient-to-br ${active.color} text-white flex items-center justify-center shrink-0 shadow-sm`}>
              <ActiveIcon className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-extrabold text-[#3B281A] truncate">
                {lang === 'en' ? active.titleEn : active.titleVi}
              </h2>
              <p className="text-[11px] text-[#7A6656] truncate">
                {t('Nạp dữ liệu CSV nhanh ngay tại Dashboard — tự động cập nhật toàn hệ thống', 'Quick CSV import directly from Dashboard — auto-refreshes all KPIs')}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-[#EFE6D8] cursor-pointer shrink-0"
            aria-label="Close"
          >
            <X className="w-4 h-4 text-[#6A5646]" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4">
          {/* Quick 3-Type Selector Tabs */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {switcherOptions.filter(o => o.allowed).map(o => {
              const Icon = o.icon;
              const isActive = csvType === o.key;
              return (
                <button
                  key={o.key}
                  type="button"
                  onClick={() => { setCsvType(o.key); setResult(null); }}
                  className={`px-3 py-2 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                    isActive
                      ? 'bg-[#3B281A] text-white border-[#3B281A] shadow-sm'
                      : 'bg-[#FAF7F2] text-[#563C28] border-[#DCCBB6] hover:bg-[#F3ECE0]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{o.shortLabel}</span>
                </button>
              );
            })}
          </div>

          <p className="text-xs text-[#563C28] leading-relaxed">
            {lang === 'en' ? active.descEn : active.descVi}
          </p>

          {(csvType === 'transaction' || csvType === 'transaction_detail') && active.allowed && (
            <label className="flex items-start gap-2.5 p-3 rounded-xl bg-amber-50/70 border border-amber-200 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={replaceMonth}
                onChange={e => setReplaceMonth(e.target.checked)}
                className="mt-0.5 rounded border-amber-400 text-[#3B281A] focus:ring-[#3B281A] cursor-pointer"
              />
              <div className="text-[11px] leading-snug">
                <div className="font-bold text-[#3B281A]">
                  {t('Thay thế trọn tháng (Replace Month — dọn dữ liệu cũ thừa cùng tháng)', 'Replace Full Month (prune stale slips in the same month)')}
                </div>
                <div className="text-[#6e5543] mt-0.5">
                  {t(
                    'Chỉ tick khi file CSV xuất lũy kế từ đầu tháng đến hôm nay: tự động xóa các mã hóa đơn cũ không còn trong file mới (vẫn bảo toàn cước 3PL & ghi chú nhập tay). Nếu chỉ nạp riêng 1 ngày, hãy bỏ tick.',
                    'Enable only when uploading a full month-to-date CSV: removes stale slips not present in the new file while preserving manually entered 3PL fees & notes. Leave unchecked for single-day partial uploads.'
                  )}
                </div>
              </div>
            </label>
          )}

          {active.allowed ? (
            <label
              onDragEnter={(e) => { e.preventDefault(); e.stopPropagation(); if (!uploading) setDragActive(true); }}
              onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); if (!uploading) setDragActive(true); }}
              onDragLeave={(e) => { e.preventDefault(); e.stopPropagation(); setDragActive(false); }}
              onDrop={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setDragActive(false);
                if (uploading) return;
                const f = e.dataTransfer?.files?.[0];
                if (f) handleFile(f);
              }}
              className={`block border-2 border-dashed rounded-2xl p-9 text-center transition-colors ${
                dragActive
                  ? 'border-[#224B85] bg-blue-50/70'
                  : 'border-[#D6BCA5] bg-[#FAF7F2] hover:bg-[#F3ECE0]'
              } ${uploading ? 'opacity-65 pointer-events-none' : 'cursor-pointer'}`}
            >
              <UploadCloud className={`w-10 h-10 text-[#3B281A] mx-auto mb-2 ${uploading ? 'animate-bounce' : ''}`} />
              <div className="font-extrabold text-sm text-[#3B281A]">
                {uploading
                  ? t('Đang xử lý & đồng bộ dữ liệu lên hệ thống...', 'Processing & syncing CSV data...')
                  : dragActive
                    ? t('Thả file CSV vào đây để nạp ngay!', 'Drop CSV file here to upload!')
                    : t('Kéo thả file CSV vào đây hoặc nhấn để chọn file', 'Drag & drop CSV here or click to choose')}
              </div>
              <div className="text-[11px] text-[#7A6656] mt-1.5 inline-flex items-center gap-1 justify-center">
                <FileSpreadsheet className="w-3.5 h-3.5 shrink-0" />
                <span>{active.fileHint}</span>
              </div>
              <input
                type="file"
                accept=".csv,text/csv,text/plain"
                disabled={uploading}
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  handleFile(f);
                }}
              />
            </label>
          ) : (
            <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs">
              {t('Tài khoản của bạn chưa được cấp quyền nạp loại file CSV này.', 'Your account does not have permission to import this CSV type.')}
            </div>
          )}

          {result && (
            <div className="p-4 rounded-xl bg-emerald-50 border border-[#234E36] text-[#234E36] text-xs flex items-start gap-3">
              <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                <div className="font-extrabold">{t('Nạp dữ liệu thành công!', 'Import succeeded!')}</div>
                {result.type === 'transaction' && (
                  <div>
                    {t('Đã đồng bộ', 'Synced')} <strong>{fmtNum(result.data.total_slips)}</strong> {t('phiếu POS Header', 'POS Header slips')} •{' '}
                    {t('Các tháng:', 'Months:')} <strong>{(result.data.months || []).join(', ')}</strong>
                    {result.data.removed_stale_slips > 0 && (
                      <> • {t('Đã dọn', 'Pruned')} <strong>{fmtNum(result.data.removed_stale_slips)}</strong> {t('phiếu cũ thừa', 'stale slips')}</>
                    )}.
                  </div>
                )}
                {result.type === 'transaction_detail' && (
                  <div>
                    {t('Đã nạp', 'Imported')} <strong>{fmtNum(result.data.total_pos_slips)}</strong> {t('hóa đơn POS', 'POS slips')} •{' '}
                    {t('Tự tách', 'Auto-tracked')} <strong>{fmtNum(result.data.auto_tracked_delivery_slips)}</strong> {t('đơn có phí giao/lắp', 'delivery/install slips')}
                    {result.data.removed_stale_slips > 0 && (
                      <> • {t('Đã dọn', 'Pruned')} <strong>{fmtNum(result.data.removed_stale_slips)}</strong> {t('hóa đơn POS cũ', 'stale POS slips')}</>
                    )}.
                  </div>
                )}
                {result.type === 'erp' && (
                  <div>
                    {t('Kho/Store:', 'WH/Store:')} <strong>{result.data.store_code}</strong> •{' '}
                    {t('Tháng:', 'Month:')} <strong>{result.data.target_month}</strong> •{' '}
                    {t('Đã lưu', 'Saved')} <strong>{fmtNum(result.data.imported_skus)}</strong> {t('SKU benom', 'benom SKUs')}.
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
