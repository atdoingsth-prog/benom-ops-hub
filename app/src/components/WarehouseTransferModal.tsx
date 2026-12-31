import React, { useState } from 'react';
import { ArrowRight, ArrowRightLeft, CheckCircle2, Plus, Printer, Search, Trash2, X } from 'lucide-react';
import { apiGet, apiSend, PrintDoc } from '../api';
import { useI18n } from '../i18n';
import NumberInput from './NumberInput';

export type WhCode = '9005' | '3001' | '1001';

interface Props {
  defaultFrom: WhCode;
  onClose: () => void;
  onSuccess: (res: any) => void;
  onPrint?: (doc: PrintDoc) => void;
  onToast: (msg: string, tone?: 'ok' | 'err') => void;
}

const WH_OPTIONS: Array<{ code: WhCode; labelVi: string; labelEn: string }> = [
  { code: '9005', labelVi: 'Kho 9005 — DC Toàn Nhất', labelEn: 'WH 9005 — Toan Nhat DC' },
  { code: '3001', labelVi: 'Store 3001 — Showroom benom', labelEn: 'Store 3001 — benom Showroom' },
  { code: '1001', labelVi: 'Store 1001 — Aeon Mall Bình Tân', labelEn: 'Store 1001 — Aeon Mall Binh Tan' },
];

function pickDefaultTo(from: WhCode): WhCode {
  if (from === '3001') return '1001';
  if (from === '1001') return '3001';
  return '3001';
}

export default function WarehouseTransferModal({ defaultFrom, onClose, onSuccess, onPrint, onToast }: Props) {
  const { lang, t } = useI18n();
  const [fromWh, setFromWh] = useState<WhCode>(defaultFrom);
  const [toWh, setToWh] = useState<WhCode>(pickDefaultTo(defaultFrom));
  const [expectedDate, setExpectedDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [expectedTime, setExpectedTime] = useState('09:00');
  const [carrier, setCarrier] = useState('Nội bộ / Ahamove');
  const [notes, setNotes] = useState('');
  const [items, setItems] = useState<any[]>([]);
  const [skuSearch, setSkuSearch] = useState('');
  const [skuResults, setSkuResults] = useState<any[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [autoPrint, setAutoPrint] = useState(true);
  const [createdResult, setCreatedResult] = useState<{
    xk_id: number;
    xk_slip_no: string;
    nk_id: number;
    nk_slip_no: string;
    from_warehouse: string;
    to_warehouse: string;
  } | null>(null);
  const [printingSlipId, setPrintingSlipId] = useState<number | null>(null);

  const openSlipPrint = async (slipId: number) => {
    if (!onPrint) return;
    setPrintingSlipId(slipId);
    try {
      const full = await apiGet(`/api/slips/${slipId}`);
      onPrint({ type: 'SLIP', data: full });
    } catch (err: any) {
      onToast(err.message, 'err');
    } finally {
      setPrintingSlipId(null);
    }
  };

  const handleFromChange = (nextFrom: WhCode) => {
    setFromWh(nextFrom);
    if (nextFrom === toWh) {
      setToWh(pickDefaultTo(nextFrom));
    }
    setSkuResults([]);
  };

  const handleSwap = () => {
    const prevFrom = fromWh;
    const prevTo = toWh;
    setFromWh(prevTo);
    setToWh(prevFrom);
    setSkuResults([]);
  };

  const searchSku = async (val: string) => {
    setSkuSearch(val);
    if (val.trim().length < 2) {
      setSkuResults([]);
      return;
    }
    try {
      const stockParam = fromWh === '9005'
        ? 'include_stock_9005=1'
        : fromWh === '1001'
          ? 'include_stock_1001=1'
          : 'include_stock_3001=1';
      const res = await apiGet(`/api/master/products?q=${encodeURIComponent(val.trim())}&${stockParam}`);
      setSkuResults(Array.isArray(res) ? res.slice(0, 10) : []);
    } catch { /* ignore */ }
  };

  const addItem = (p: any) => {
    const upb = Math.max(1, Number(p.units_per_box) || 1);
    const defaultQty = fromWh === '9005' && upb > 1 ? upb : 1;
    const stockVal = fromWh === '9005'
      ? Number(p.stock_9005 || 0)
      : fromWh === '1001'
        ? Number(p.stock_1001 || 0)
        : Number(p.stock_3001 || 0);
    setItems(prev => {
      const existIdx = prev.findIndex(x => x.barcode === p.barcode);
      if (existIdx >= 0) {
        return prev.map((x, i) => i === existIdx ? { ...x, qty: Number(x.qty) + defaultQty } : x);
      }
      return [
        ...prev,
        {
          barcode: p.barcode,
          product_name: p.name_vn || p.name_en || p.barcode,
          unit: p.unit || 'Cái',
          qty: defaultQty,
          units_per_box: upb,
          stock_cur: stockVal,
          note: '',
        },
      ];
    });
    setSkuSearch('');
    setSkuResults([]);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (fromWh === toWh) {
      onToast(t('Kho xuất và Kho nhận phải khác nhau!', 'Source and destination warehouses must differ!'), 'err');
      return;
    }
    const valid = items.filter(it => it.barcode && Number(it.qty) > 0);
    if (valid.length === 0) {
      onToast(t('Vui lòng thêm ít nhất 1 sản phẩm để chuyển kho!', 'Please add at least 1 product to transfer!'), 'err');
      return;
    }
    if (fromWh === '9005') {
      for (const it of valid) {
        const upb = Math.max(1, Number(it.units_per_box) || 1);
        if (upb > 1 && Number(it.qty) % upb !== 0) {
          onToast(
            t(
              `Mã ${it.barcode} đóng ${upb} pcs/thùng — Kho 9005 xuất nguyên thùng, vui lòng nhập bội số ${upb}.`,
              `SKU ${it.barcode} packs ${upb} pcs/carton — WH 9005 requires multiples of ${upb}.`
            ),
            'err'
          );
          return;
        }
      }
    }
    setSubmitting(true);
    try {
      const res = await apiSend('/api/slips/transfer', 'POST', {
        from_warehouse: fromWh,
        to_warehouse: toWh,
        expected_date: expectedDate,
        expected_time: expectedTime,
        carrier,
        notes,
        items: valid.map(it => ({
          barcode: it.barcode,
          product_name: it.product_name,
          unit: it.unit,
          qty: Number(it.qty),
          note: it.note || '',
        })),
      });
      onToast(
        t(
          `Đã tạo lệnh chuyển kho ${fromWh} → ${toWh}: Phiếu xuất ${res.xk_slip_no} & Phiếu nhập ${res.nk_slip_no}!`,
          `Created transfer ${fromWh} → ${toWh}: Outbound ${res.xk_slip_no} & Inbound ${res.nk_slip_no}!`
        )
      );
      onSuccess(res);
      setCreatedResult(res);
      if (autoPrint && onPrint && res.xk_id) {
        await openSlipPrint(res.xk_id);
      }
    } catch (err: any) {
      onToast(err.message, 'err');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[1px] flex items-center justify-center p-3 overflow-y-auto"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        onClick={e => e.stopPropagation()}
        className="bg-[#FAF7F2] rounded-2xl border border-[#DCCBB6] shadow-2xl w-full max-w-3xl max-h-[92vh] flex flex-col overflow-hidden text-xs"
      >
        {/* Header */}
        <div className="px-5 py-3.5 bg-[#3B281A] text-white flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ArrowRightLeft className="w-5 h-5 text-[#F4D9B6]" />
            <div>
              <div className="font-extrabold text-sm">
                {t('Lập Lệnh Chuyển Kho Nội Bộ (9005 ↔ 3001 ↔ 1001)', 'Inter-Warehouse Transfer (9005 ↔ 3001 ↔ 1001)')}
              </div>
              <div className="text-[11px] text-[#E6D5C3]">
                {t(
                  'Tự động sinh đồng thời 1 Phiếu Xuất (XK) ở kho gửi và 1 Phiếu Nhập (NK) liên kết ở kho nhận',
                  'Automatically generates a paired Outbound (XK) slip at source and Inbound (NK) slip at destination'
                )}
              </div>
            </div>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg hover:bg-white/15 cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4">
          {createdResult ? (
            <div className="bg-white rounded-2xl border border-emerald-200 p-6 text-center space-y-4">
              <CheckCircle2 className="w-12 h-12 text-[#234E36] mx-auto" />
              <div>
                <div className="text-base font-extrabold text-[#3B281A]">
                  {t(`Đã lập Lệnh Chuyển Kho ${createdResult.from_warehouse} → ${createdResult.to_warehouse}!`, `Transfer ${createdResult.from_warehouse} → ${createdResult.to_warehouse} Created!`)}
                </div>
                <p className="text-xs text-[#6e5543] mt-1">
                  {t(
                    'Hệ thống đã tự động sinh đồng thời Phiếu Xuất Kho (XK) và Phiếu Nhập Kho (NK) đối ứng. In phiếu bên dưới để bàn giao giữa 2 kho & đơn vị vận chuyển:',
                    'Both paired Outbound (XK) and Inbound (NK) slips have been generated. Print slips below for handover:'
                  )}
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-w-xl mx-auto">
                <button
                  type="button"
                  disabled={printingSlipId === createdResult.xk_id}
                  onClick={() => openSlipPrint(createdResult.xk_id)}
                  className="p-3.5 rounded-xl bg-[#224B85] hover:bg-[#193968] text-white font-bold flex flex-col items-center gap-1 cursor-pointer disabled:opacity-55"
                >
                  <span className="inline-flex items-center gap-1.5 text-sm">
                    <Printer className="w-4 h-4" />
                    {t('In Phiếu Xuất Chuyển Kho', 'Print Outbound Slip')}
                  </span>
                  <span className="font-mono text-[11px] text-blue-100">
                    {createdResult.xk_slip_no} • Kho {createdResult.from_warehouse}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={printingSlipId === createdResult.nk_id}
                  onClick={() => openSlipPrint(createdResult.nk_id)}
                  className="p-3.5 rounded-xl bg-[#234E36] hover:bg-[#1b3d2a] text-white font-bold flex flex-col items-center gap-1 cursor-pointer disabled:opacity-55"
                >
                  <span className="inline-flex items-center gap-1.5 text-sm">
                    <Printer className="w-4 h-4" />
                    {t('In Phiếu Nhập Chuyển Kho', 'Print Inbound Slip')}
                  </span>
                  <span className="font-mono text-[11px] text-emerald-100">
                    {createdResult.nk_slip_no} • Kho {createdResult.to_warehouse}
                  </span>
                </button>
              </div>
              <div className="pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-5 py-2 rounded-lg border border-[#D6BCA5] bg-[#FAF7F2] font-bold text-[#3B281A] hover:bg-[#EFE7DC] cursor-pointer"
                >
                  {t('Hoàn tất & Đóng', 'Done & Close')}
                </button>
              </div>
            </div>
          ) : (
            <>
          {/* Source -> Destination Selector */}
          <div className="bg-white rounded-xl border border-[#E6DDD1] p-3.5 grid grid-cols-1 sm:grid-cols-[1fr_auto_1fr] items-end gap-2.5">
            <div>
              <label className="block text-[10.5px] font-bold text-[#6e5543] uppercase mb-1">
                {t('Kho Xuất (Từ kho)', 'From Warehouse (Outbound XK)')}
              </label>
              <select
                value={fromWh}
                onChange={e => handleFromChange(e.target.value as WhCode)}
                className="w-full px-3 py-2 rounded-lg border border-[#D6BCA5] bg-[#FAF7F2] font-bold text-[#3B281A]"
              >
                {WH_OPTIONS.map(o => (
                  <option key={o.code} value={o.code}>{lang === 'en' ? o.labelEn : o.labelVi}</option>
                ))}
              </select>
            </div>

            <button
              type="button"
              onClick={handleSwap}
              title={t('Đảo chiều Kho xuất ↔ Kho nhận', 'Swap Source ↔ Destination')}
              className="mx-auto px-2.5 py-2 rounded-lg bg-[#EFE7DC] hover:bg-[#E4D5C2] text-[#3B281A] font-bold inline-flex items-center gap-1 cursor-pointer"
            >
              <ArrowRight className="w-4 h-4" />
            </button>

            <div>
              <label className="block text-[10.5px] font-bold text-[#6e5543] uppercase mb-1">
                {t('Kho Nhận (Đến kho)', 'To Warehouse (Inbound NK)')}
              </label>
              <select
                value={toWh}
                onChange={e => setToWh(e.target.value as WhCode)}
                className="w-full px-3 py-2 rounded-lg border border-[#234E36]/40 bg-emerald-50/40 font-bold text-[#234E36]"
              >
                {WH_OPTIONS.filter(o => o.code !== fromWh).map(o => (
                  <option key={o.code} value={o.code}>{lang === 'en' ? o.labelEn : o.labelVi}</option>
                ))}
              </select>
            </div>
          </div>

          {/* Schedule & Carrier */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div>
              <label className="block text-[10.5px] font-bold text-[#6e5543] mb-1">{t('Ngày chuyển dự kiến', 'Expected Date')}</label>
              <input
                type="date"
                value={expectedDate}
                onChange={e => setExpectedDate(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white"
              />
            </div>
            <div>
              <label className="block text-[10.5px] font-bold text-[#6e5543] mb-1">{t('Khung giờ', 'Time Slot')}</label>
              <input
                type="time"
                value={expectedTime}
                onChange={e => setExpectedTime(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white"
              />
            </div>
            <div>
              <label className="block text-[10.5px] font-bold text-[#6e5543] mb-1">{t('Đơn vị vận chuyển', 'Carrier')}</label>
              <input
                value={carrier}
                onChange={e => setCarrier(e.target.value)}
                placeholder="Ahamove / KTV nội bộ..."
                className="w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white"
              />
            </div>
          </div>

          {/* SKU Search with live source stock */}
          <div className="space-y-2">
            <label className="block text-[10.5px] font-bold text-[#6e5543] uppercase">
              {t(`Tìm & Thêm sản phẩm chuyển từ Kho ${fromWh}`, `Search & Add SKUs from WH ${fromWh}`)}
            </label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#7A6656] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={skuSearch}
                onChange={e => searchSku(e.target.value)}
                placeholder={t('Nhập Barcode hoặc tên sản phẩm (VD: Claro, Stillie, Kayuragi...)', 'Search Barcode or product name...')}
                className="w-full pl-8 pr-3 py-2 rounded-lg border border-[#D6BCA5] bg-white"
              />
              {skuResults.length > 0 && (
                <div className="absolute left-0 right-0 top-full mt-1 z-30 bg-white border border-[#D6BCA5] rounded-xl shadow-xl max-h-56 overflow-y-auto divide-y divide-[#F0E9DF]">
                  {skuResults.map(p => {
                    const stVal = fromWh === '9005' ? p.stock_9005 : fromWh === '1001' ? p.stock_1001 : p.stock_3001;
                    return (
                      <button
                        key={p.barcode}
                        type="button"
                        onClick={() => addItem(p)}
                        className="w-full text-left px-3 py-2 hover:bg-[#FAF7F2] flex items-center justify-between gap-2 cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="font-bold text-[#3B281A] truncate">{p.name_vn || p.name_en}</div>
                          <div className="text-[10.5px] text-[#7A6656] font-mono">{p.barcode} • {p.supplier_name || ''}</div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold font-mono ${Number(stVal || 0) > 0 ? 'bg-emerald-50 text-[#234E36]' : 'bg-stone-100 text-stone-500'}`}>
                            {t(`Tồn ${fromWh}:`, `Stock ${fromWh}:`)} {stVal ?? 0}
                          </span>
                          <Plus className="w-4 h-4 text-[#234E36]" />
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Selected Items Table */}
            <div className="bg-white rounded-xl border border-[#E6DDD1] overflow-hidden">
              <table className="w-full text-xs text-left">
                <thead className="bg-[#F8F4EC] text-[#6e5543] border-b border-[#E6DDD1]">
                  <tr>
                    <th className="py-2 px-3">{t('Sản phẩm / Barcode', 'Product / Barcode')}</th>
                    <th className="py-2 px-2 text-center">{t(`Tồn ${fromWh}`, `Stock ${fromWh}`)}</th>
                    <th className="py-2 px-2 text-center w-24">{t('SL chuyển', 'Qty')}</th>
                    <th className="py-2 px-2">{t('Ghi chú dòng', 'Line Note')}</th>
                    <th className="py-2 px-2 w-8" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F0E9DF]">
                  {items.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-6 text-center text-[#7A6656]">
                        {t('Chưa có sản phẩm nào — tìm ở ô phía trên để thêm vào lệnh chuyển kho.', 'No items yet — search above to add SKUs.')}
                      </td>
                    </tr>
                  ) : items.map((it, idx) => (
                    <tr key={it.barcode}>
                      <td className="py-2 px-3">
                        <div className="font-bold text-[#3B281A]">{it.product_name}</div>
                        <div className="text-[10px] font-mono text-[#7A6656]">{it.barcode}</div>
                      </td>
                      <td className="py-2 px-2 text-center font-mono font-bold text-[#563C28]">{it.stock_cur ?? '—'}</td>
                      <td className="py-2 px-2 text-center">
                        <NumberInput
                          value={it.qty}
                          onChange={val => setItems(prev => prev.map((x, i) => i === idx ? { ...x, qty: Math.max(1, Number(val) || 1) } : x))}
                          className="w-20 px-2 py-1 rounded border border-[#D6BCA5] text-center font-mono font-bold"
                        />
                      </td>
                      <td className="py-2 px-2">
                        <input
                          value={it.note || ''}
                          onChange={e => setItems(prev => prev.map((x, i) => i === idx ? { ...x, note: e.target.value } : x))}
                          placeholder={t('Ghi chú...', 'Note...')}
                          className="w-full px-2 py-1 rounded border border-[#E6DDD1]"
                        />
                      </td>
                      <td className="py-2 px-2 text-center">
                        <button
                          type="button"
                          onClick={() => setItems(prev => prev.filter((_, i) => i !== idx))}
                          className="p-1 text-rose-600 hover:bg-rose-50 rounded cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div>
            <label className="block text-[10.5px] font-bold text-[#6e5543] mb-1">{t('Ghi chú chung lệnh chuyển kho', 'Transfer Notes')}</label>
            <input
              value={notes}
              onChange={e => setNotes(e.target.value)}
              placeholder={t('VD: Bổ sung trưng bày pop-up Aeon Bình Tân, trả hàng tồn về 3001...', 'e.g. Pop-up replenishment, return stock to 3001...')}
              className="w-full px-3 py-2 rounded-lg border border-[#D6BCA5] bg-white"
            />
          </div>

          {onPrint && (
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#3B281A] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={autoPrint}
                onChange={e => setAutoPrint(e.target.checked)}
                className="accent-[#224B85] rounded"
              />
              <Printer className="w-3.5 h-3.5 text-[#224B85]" />
              {t('Tự động mở Phiếu Xuất Chuyển Kho (A4/PDF) ngay sau khi tạo lệnh', 'Auto-open Outbound Transfer Slip (A4/PDF) immediately after creating')}
            </label>
          )}
            </>
          )}
        </div>

        {/* Footer */}
        {!createdResult && (
        <div className="px-5 py-3 bg-[#FFFDF9] border-t border-[#E6DAC8] flex items-center justify-between gap-2">
          <div className="text-[11px] text-[#7A6656]">
            {toWh === '1001' || fromWh === '1001'
              ? t('Khi duyệt chốt (CĐ 3) phiếu kho 1001, tồn Store 1001 sẽ tự động cộng/trừ.', 'Completing (Stage 3) a 1001 slip automatically updates Store 1001 stock.')
              : t('Tạo đồng thời phiếu XK ở kho xuất và phiếu NK ở kho nhận.', 'Creates paired XK (source) and NK (destination) slips.')}
          </div>
          <div className="flex items-center gap-2">
            <button type="button" onClick={onClose} className="px-4 py-2 rounded-lg border border-[#D6BCA5] bg-white font-semibold cursor-pointer">
              {t('Hủy', 'Cancel')}
            </button>
            <button
              type="submit"
              disabled={submitting || items.length === 0}
              className="px-5 py-2 rounded-lg bg-[#224B85] hover:bg-[#193968] text-white font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <ArrowRightLeft className="w-3.5 h-3.5" />
              {submitting ? t('Đang tạo...', 'Creating...') : t(`Tạo & In phiếu chuyển ${fromWh} → ${toWh}`, `Create & Print ${fromWh} → ${toWh}`)}
            </button>
          </div>
        </div>
        )}
      </form>
    </div>
  );
}
