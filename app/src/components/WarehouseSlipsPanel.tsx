import React, { lazy, Suspense, useEffect, useState } from 'react';
import {
  AlertTriangle, ArrowRightLeft, ArrowUpRight, Ban, ClipboardCheck, Mail, Plus, Printer, X
} from 'lucide-react';
import { apiGet, apiGetPage, apiSend, AuthUser, canDo, NavIntent, PrintDoc } from '../api';
import { useI18n } from '../i18n';
import NumberInput from './NumberInput';

const SlipEmailModal = lazy(() => import('./SlipEmailModal'));
const WarehouseTransferModal = lazy(() => import('./WarehouseTransferModal'));
const SLIP_PAGE_SIZE = 40;

interface Props {
  user: AuthUser;
  warehouseCode: '9005' | '3001' | '1001';
  onToast: (msg: string, tone?: 'ok' | 'err') => void;
  onPrint: (doc: PrintDoc) => void;
  onNavigate?: (tab: string, intent?: NavIntent) => void;
  openSlipTrigger?: { id?: number; slipNo?: string; nonce: number } | null;
  onStockChanged?: () => void;
}

export default function WarehouseSlipsPanel({
  user,
  warehouseCode,
  onToast,
  onPrint,
  onNavigate,
  openSlipTrigger,
  onStockChanged,
}: Props) {
  const { t, pName } = useI18n();
  const canEditSlips = canDo(user, 'warehouse', 'create') || canDo(user, 'warehouse', 'update');
  const canApproveSlips = canDo(user, 'warehouse', 'approve');
  const is9005 = warehouseCode === '9005';
  const is3001 = warehouseCode === '3001';
  const is1001 = warehouseCode === '1001';

  const [slips, setSlips] = useState<any[]>([]);
  const [totalSlips, setTotalSlips] = useState(0);
  const [loadingMoreSlips, setLoadingMoreSlips] = useState(false);
  const [slipFilter, setSlipFilter] = useState('');
  const [stageFilter, setStageFilter] = useState('');
  const [showNewSlip, setShowNewSlip] = useState(false);
  const [showTransfer, setShowTransfer] = useState(false);

  const defaultSlipForm = () => ({
    slip_type: (is3001 || is1001) ? 'NK' : 'XK',
    expected_date: new Date(Date.now() + ((is3001 || is1001) ? 0 : 86400000)).toISOString().slice(0, 10),
    expected_time: '09:00',
    warehouse_code: warehouseCode,
    partner_name: is1001 ? 'Store 3001 / Kho 9005' : is3001 ? 'NCC Giao trực tiếp (Store 3001)' : 'Toàn Nhất Logistics',
    carrier: is1001 ? 'Nội bộ / Ahamove' : is3001 ? 'NCC giao trực tiếp' : 'Ahamove',
    purpose: is1001 ? 'Nhập / Xuất hàng Store 1001 (Aeon Bình Tân)' : is3001 ? 'Nhập hàng Traffic / PO về Store 3001' : 'Giao khách',
    ref_invoice: '',
    notes: '',
    items: [] as any[],
  });

  const [skuSearch, setSkuSearch] = useState('');
  const [skuResults, setSkuResults] = useState<any[]>([]);
  const [newSlip, setNewSlip] = useState<any>(defaultSlipForm);

  // Stage 2 (Count) & Stage 3 (Final Approval) Modal & Email Preview Modal
  const [completingSlip, setCompletingSlip] = useState<any>(null);
  const [savingActual, setSavingActual] = useState(false);
  const [approvingSlip, setApprovingSlip] = useState(false);
  const [approvalNote, setApprovalNote] = useState('');
  const [emailSlipId, setEmailSlipId] = useState<number | null>(null);

  const loadSlips = async (offset = 0, append = false) => {
    if (append) setLoadingMoreSlips(true);
    try {
      const qs = new URLSearchParams({
        warehouse_code: warehouseCode,
        type: slipFilter,
        limit: String(SLIP_PAGE_SIZE),
        offset: String(offset),
      });
      if (stageFilter) qs.set('status', stageFilter);
      const { data, total } = await apiGetPage(`/api/slips?${qs.toString()}`, { cacheMs: 15000, force: !append });
      setSlips(prev => (append ? [...prev, ...data] : data));
      setTotalSlips(total);
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      if (append) setLoadingMoreSlips(false);
    }
  };

  useEffect(() => {
    loadSlips(0, false);
  }, [warehouseCode, slipFilter, stageFilter]);

  useEffect(() => {
    if (!openSlipTrigger?.nonce) return;
    (async () => {
      try {
        if (openSlipTrigger.id) {
          const full = await apiGet(`/api/slips/${openSlipTrigger.id}`);
          openCompleteSlip(full);
        } else if (openSlipTrigger.slipNo) {
          const full = await apiGet(`/api/slips/by-no/${encodeURIComponent(openSlipTrigger.slipNo)}`);
          openCompleteSlip(full);
        }
      } catch (e: any) {
        onToast(e.message, 'err');
      }
    })();
  }, [openSlipTrigger?.nonce]);

  const searchSkuWithStock = async (val: string) => {
    setSkuSearch(val);
    if (val.trim().length < 2) { setSkuResults([]); return; }
    try {
      const stockParam = is1001 ? 'include_stock_1001=1' : is3001 ? 'include_stock_3001=1' : 'include_stock_9005=1';
      const res = await apiGet(`/api/master/products?q=${encodeURIComponent(val.trim())}&${stockParam}`);
      setSkuResults(res.slice(0, 8));
    } catch { /* ignore */ }
  };

  const addSkuToSlip = (p: any) => {
    const bpu = Math.max(1, Number(p.boxes_per_unit) || 1);
    const upb = Math.max(1, Number(p.units_per_box) || 1);
    const defaultQty = is9005 && upb > 1 ? upb : 1;
    let defaultNote = '';
    if (bpu > 1) {
      defaultNote = 'Đủ 2 kiện/bộ: Kiện 1 (Mặt+Chân) + Kiện 2 (Ngăn lưu trữ - mã TN: CHÂN)';
    } else if (is9005 && upb > 1) {
      defaultNote = `Nguyên thùng tính CBM (${upb} pcs/thùng — không khui thùng tại 9005)`;
    }
    const stockVal = is1001 ? Number(p.stock_1001 || 0) : is3001 ? Number(p.stock_3001 || 0) : Number(p.stock_9005 || 0);
    setNewSlip((prev: any) => ({
      ...prev,
      items: [
        ...prev.items,
        {
          barcode: p.barcode,
          product_name: p.name_vn,
          unit: is3001 ? (p.unit || 'Cái') : ((bpu > 1 || upb > 1) ? 'Cái/Bộ' : (p.unit || 'Thùng')),
          qty: defaultQty,
          note: defaultNote,
          boxes_per_unit: bpu,
          units_per_box: upb,
          box_components_json: p.box_components_json || '',
          stock_cur: stockVal,
        },
      ],
    }));
    setSkuSearch('');
    setSkuResults([]);
  };

  const submitNewSlip = async (e: React.FormEvent) => {
    e.preventDefault();
    const validItems = (newSlip.items || []).filter((it: any) => it.barcode || it.product_name);
    if (validItems.length === 0) {
      onToast(t('Vui lòng chọn ít nhất 1 sản phẩm cho phiếu NK/XK!', 'Please add at least 1 product to the slip!'), 'err');
      return;
    }
    if (is9005) {
      for (const it of validItems) {
        const upb = Math.max(1, Number(it.units_per_box) || 1);
        if (upb > 1 && Number(it.qty) % upb !== 0) {
          onToast(
            t(
              `Mã ${it.barcode} đóng ${upb} pcs/thùng — Kho 9005 chỉ xuất/nhập nguyên thùng (bội số ${upb} pcs) để tính CBM!`,
              `SKU ${it.barcode} is ${upb} pcs/carton — WH 9005 handles full cartons only (multiples of ${upb} pcs) for CBM billing!`
            ),
            'err'
          );
          return;
        }
      }
    }
    try {
      const res = await apiSend('/api/slips', 'POST', { ...newSlip, warehouse_code: warehouseCode, items: validItems });
      onToast(
        t(`Công đoạn 1: Đã tạo phiếu ${res.slip_no} (Kho ${warehouseCode})`, `Stage 1: Created slip ${res.slip_no} (WH ${warehouseCode})`) +
          (res.cutoff_warning ? t(' (Có cảnh báo Cut-off)', ' (Cut-off warning)') : '')
      );
      setShowNewSlip(false);
      setNewSlip(defaultSlipForm());
      loadSlips(0, false);
    } catch (err: any) {
      onToast(err.message, 'err');
    }
  };

  const openCompleteSlip = (s: any) => {
    setApprovalNote(s.approval_note || '');
    setCompletingSlip({
      ...s,
      editNotes: s.notes || '',
      editItems: (s.items || []).map((it: any) => {
        const bpu = Math.max(1, Number(it.boxes_per_unit) || 1);
        const upb = Math.max(1, Number(it.units_per_box) || 1);
        let parts: Array<{ label: string; req: number; actual: number }> = [];
        if (bpu > 1) {
          try {
            const parsed = JSON.parse(it.part_counts_json || '[]');
            if (Array.isArray(parsed) && parsed.length >= bpu) {
              parts = parsed.map((p: any, idx: number) => ({
                label: p.label || `Kiện ${idx + 1}/${bpu}`,
                req: Number(p.req ?? it.qty) || 0,
                actual: p.actual !== null && p.actual !== undefined ? Number(p.actual) : Number(it.actual_qty ?? it.qty),
              }));
            }
          } catch { /* fallback */ }
          if (parts.length < bpu) {
            parts = [
              { label: 'Kiện 1/2: Mặt bàn + Chân bàn', req: Number(it.qty) || 0, actual: Number(it.actual_qty ?? it.qty) },
              { label: 'Kiện 2/2: Ngăn lưu trữ (TN: CHÂN)', req: Number(it.qty) || 0, actual: Number(it.actual_qty ?? it.qty) },
            ];
          }
        }
        return {
          ...it,
          boxes_per_unit: bpu,
          units_per_box: upb,
          actual_qty: it.actual_qty !== null && it.actual_qty !== undefined ? Number(it.actual_qty) : Number(it.qty),
          parts,
          note: it.note || '',
        };
      }),
    });
  };

  const saveStage2Count = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!completingSlip) return;
    setSavingActual(true);
    try {
      await apiSend(`/api/slips/${completingSlip.id}/count`, 'PUT', {
        notes: completingSlip.editNotes,
        items: completingSlip.editItems.map((it: any) => ({
          id: it.id,
          actual_qty: Number(it.actual_qty),
          part_counts_json: it.boxes_per_unit > 1 ? JSON.stringify(it.parts || []) : '',
          note: it.note,
        })),
      });
      onToast(t(
        `Công đoạn 2: Đã lưu SL thực tế cho ${completingSlip.slip_no} → Chờ người có quyết định xác nhận cuối!`,
        `Stage 2: Saved actual count for ${completingSlip.slip_no} → Awaiting final approval!`
      ));
      const fresh = await apiGet(`/api/slips/${completingSlip.id}`);
      openCompleteSlip(fresh);
      loadSlips(0, false);
    } catch (err: any) {
      onToast(err.message, 'err');
    } finally {
      setSavingActual(false);
    }
  };

  const handleStage3Approve = async (action: 'approve' | 'reject' | 'reopen') => {
    if (!completingSlip) return;
    setApprovingSlip(true);
    try {
      await apiSend(`/api/slips/${completingSlip.id}/approve`, 'PUT', {
        action,
        approval_note: approvalNote,
      });
      if (action === 'approve') {
        onToast(t(`Công đoạn 3: Đã XÁC NHẬN CUỐI & KHÓA phiếu ${completingSlip.slip_no}!`, `Stage 3: Final APPROVED & LOCKED ${completingSlip.slip_no}!`));
        setCompletingSlip(null);
      } else if (action === 'reject') {
        onToast(t(`Đã trả phiếu ${completingSlip.slip_no} về bước Kiểm đếm lại!`, `Returned ${completingSlip.slip_no} for recount!`));
        const fresh = await apiGet(`/api/slips/${completingSlip.id}`);
        openCompleteSlip(fresh);
      } else {
        onToast(t(`Đã mở khóa phiếu ${completingSlip.slip_no} về Chờ duyệt (Counted).`, `Reopened ${completingSlip.slip_no} to Counted.`));
        const fresh = await apiGet(`/api/slips/${completingSlip.id}`);
        openCompleteSlip(fresh);
      }
      loadSlips(0, false);
    } catch (err: any) {
      onToast(err.message, 'err');
    } finally {
      setApprovingSlip(false);
    }
  };

  const cancelSlip = async (s: any) => {
    const promptMsg = is9005
      ? t(`Nhập lý do hủy phiếu ${s.slip_no} (Lưu ý Đ5.3: hủy < 2h bị tính 50% phí xếp dỡ):`, `Reason for cancelling ${s.slip_no} (Contract 5.3: <2h notice incurs 50% handling fee):`)
      : t(`Nhập lý do hủy phiếu Store 3001 ${s.slip_no}:`, `Reason for cancelling Store 3001 slip ${s.slip_no}:`);
    const reason = prompt(promptMsg);
    if (reason === null) return;
    try {
      await apiSend(`/api/slips/${s.id}/status`, 'PUT', { status: 'Cancelled', cancel_reason: reason || 'Hủy lệnh' });
      onToast(t(`Đã chuyển phiếu ${s.slip_no} sang trạng thái Cancelled (giữ nguyên số thứ tự).`, `Cancelled ${s.slip_no} (sequence number preserved).`));
      loadSlips(0, false);
    } catch (e: any) {
      onToast(e.message, 'err');
    }
  };

  // Live Cut-off preview (ONLY applies to Toàn Nhất WH 9005)
  const cutoffPreview = (() => {
    if (!is9005) return [];
    const warns: string[] = [];
    const vnNow = new Date(Date.now() + 7 * 3600000);
    const vnHour = vnNow.getUTCHours();
    const todayIso = `${vnNow.getUTCFullYear()}-${String(vnNow.getUTCMonth() + 1).padStart(2, '0')}-${String(vnNow.getUTCDate()).padStart(2, '0')}`;
    const vnTomorrow = new Date(Date.now() + (7 + 24) * 3600000);
    const tomorrowIso = `${vnTomorrow.getUTCFullYear()}-${String(vnTomorrow.getUTCMonth() + 1).padStart(2, '0')}-${String(vnTomorrow.getUTCDate()).padStart(2, '0')}`;
    const expHour = parseInt(String(newSlip.expected_time || '').slice(0, 2), 10);

    if (newSlip.expected_date) {
      const m = newSlip.expected_date.match(/^(\d{4})-(\d{2})-(\d{2})/);
      const dow = m ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).getUTCDay() : -1;
      if (dow === 0) warns.push('Chủ nhật: phụ phí xếp dỡ 200%–250% + 100k/h giám sát (PLHĐ 01).');
      if (dow === 6 && !Number.isNaN(expHour) && expHour >= 13) warns.push('Chiều Thứ 7: phụ phí 150%–200% + 100k/h.');
      if (newSlip.expected_date === todayIso) {
        warns.push('Đơn gấp trong ngày (< 4h): phí xếp dỡ 200% (HĐ 019-2026).');
      } else if (newSlip.expected_date === tomorrowIso && vnHour >= 16 && vnHour < 18) {
        warns.push('Gửi lệnh 16h00–18h00 (GMT+7): Toàn Nhất giao chiều ngày N+1 (Đ5.2).');
      } else if (newSlip.expected_date === tomorrowIso && vnHour >= 18) {
        warns.push('Gửi sau 18h00 (GMT+7): tính sang chu kỳ ngày làm việc kế tiếp.');
      }
    }
    if (!Number.isNaN(expHour) && expHour >= 17) warns.push('Ngoài giờ 17h–21h: phí 150% + 100k/h giám sát.');
    return warns;
  })();

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex gap-1.5">
            {[['', t('Tất cả', 'All')], ['NK', t('Nhập kho (NK)', 'Inbound (NK)')], ['XK', t('Xuất kho (XK)', 'Outbound (XK)')]].map(([val, lbl]) => (
              <button
                key={val}
                type="button"
                onClick={() => setSlipFilter(val)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer ${slipFilter === val ? 'bg-[#3B281A] text-white border-[#3B281A]' : 'bg-white text-[#3B281A] border-[#D6BCA5]'}`}
              >
                {lbl}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-1 text-[11px]">
            {[
              ['', t('Mọi công đoạn', 'All stages')],
              ['Sent', t('CĐ 1: Đã tạo / Chờ kiểm', 'S1: Pending Count')],
              ['Counted', t('CĐ 2: Chờ duyệt cuối', 'S2: Pending Approval')],
              ['Completed', t('CĐ 3: Đã chốt', 'S3: Approved')],
            ].map(([st, lbl]) => (
              <button
                key={st}
                type="button"
                onClick={() => setStageFilter(st)}
                className={`px-2.5 py-1 rounded-full border font-semibold cursor-pointer ${
                  stageFilter === st ? (is3001 ? 'bg-[#234E36] text-white border-[#234E36]' : 'bg-[#224B85] text-white border-[#224B85]') : 'bg-[#FAF7F2] text-[#6e5543] border-[#D6BCA5] hover:bg-[#EFE7DC]'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>
        {canEditSlips && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowTransfer(true)}
              className="px-3.5 py-2 rounded-lg bg-[#224B85] hover:bg-[#193968] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              title={t('Chuyển hàng giữa Kho 9005, Store 3001 và Store 1001 (tạo đồng thời phiếu XK & NK)', 'Transfer stock between WH 9005, Store 3001, and Store 1001')}
            >
              <ArrowRightLeft className="w-3.5 h-3.5" />
              {t('Chuyển kho (9005 ↔ 3001 ↔ 1001)', 'Transfer Stock')}
            </button>
            <button
              type="button"
              onClick={() => { setNewSlip(defaultSlipForm()); setShowNewSlip(true); }}
              className={`px-3.5 py-2 rounded-lg text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${is3001 ? 'bg-[#234E36] hover:bg-[#1b3d2a]' : is1001 ? 'bg-[#8F4F1B] hover:bg-[#703d14]' : 'bg-[#3B281A] hover:bg-[#563C28]'}`}
            >
              <Plus className="w-4 h-4" />
              {is1001
                ? t('CĐ 1: Lập phiếu NK / XK 1001', 'Stage 1: New 1001 Slip')
                : is3001
                  ? t('CĐ 1: Lập phiếu NK / XK 3001', 'Stage 1: New 3001 Slip')
                  : t('CĐ 1: Lập phiếu NK / XK', 'Stage 1: New Slip (NK/XK)')}
            </button>
          </div>
        )}
      </div>

      <div className="bg-white rounded-xl border border-[#E6DDD1] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead>
              <tr className="bg-[#F8F4EC] border-b border-[#E6DDD1] text-[#6e5543]">
                <th className="py-2.5 px-3">{t('Số phiếu', 'Slip No.')}</th>
                <th className="py-2.5 px-3">{t('Ngày lập / Hẹn kho', 'Date / Slot')}</th>
                <th className="py-2.5 px-3">{t('Mục đích & Đối tác', 'Purpose & Partner')}</th>
                <th className="py-2.5 px-3">{t('Hàng hóa (YC / Thực tế)', 'Items (Req / Actual)')}</th>
                <th className="py-2.5 px-2 text-center">{t('Công đoạn', 'Stage')}</th>
                <th className="py-2.5 px-3 text-right">{t('Thao tác', 'Actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F0E9DF]">
              {slips.map(s => (
                <tr key={s.id} className={`hover:bg-[#FAF7F2] ${s.status === 'Cancelled' ? 'opacity-60' : ''}`}>
                  <td className="py-2.5 px-3 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => openCompleteSlip(s)}
                      className={`px-2 py-0.5 rounded font-bold text-[11px] font-mono cursor-pointer hover:opacity-80 inline-flex items-center gap-0.5 ${
                        s.slip_type === 'NK' ? 'bg-emerald-50 text-[#234E36]' : 'bg-blue-50 text-[#224B85]'
                      }`}
                      title={t('Mở chi tiết & kiểm đếm phiếu kho', 'Open slip details & actual count')}
                    >
                      {s.slip_no} <ArrowUpRight className="w-3 h-3" />
                    </button>
                  </td>
                  <td className="py-2.5 px-3 whitespace-nowrap">
                    <div className="font-medium text-[#3B281A]">{s.slip_date}</div>
                    {s.expected_date && <div className="text-[10px] text-[#6e5543]">{t('Hẹn:', 'Slot:')} {s.expected_date} {s.expected_time}</div>}
                  </td>
                  <td className="py-2.5 px-3">
                    <div className="font-semibold text-[#3B281A] flex flex-wrap items-center gap-1.5">
                      <span>{s.purpose}</span>
                      {s.target_warehouse && (
                        <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-800 border border-indigo-200 text-[10px] font-mono font-bold">
                          ⇄ {s.slip_type === 'XK' ? `→ ${s.target_warehouse}` : `← ${s.target_warehouse}`}
                          {s.linked_slip_no ? ` (${s.linked_slip_no})` : ''}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-[#6e5543]">
                      {s.partner_name}
                      {s.ref_invoice ? (
                        <>
                          {' • '}
                          <button
                            type="button"
                            onClick={() => onNavigate?.('orders', { subTab: 'orders', openOrderInvoice: s.ref_invoice })}
                            className="font-mono font-semibold text-[#224B85] hover:underline cursor-pointer"
                          >
                            {t('ĐH/PO', 'Ref')} {s.ref_invoice}
                          </button>
                        </>
                      ) : ''}
                    </div>
                    {s.cutoff_warning && (
                      <div className="mt-1 text-[10px] text-[#9A2B26] font-medium flex items-center gap-1">
                        <AlertTriangle className="w-3 h-3 shrink-0" /> {s.cutoff_warning}
                      </div>
                    )}
                  </td>
                  <td className="py-2.5 px-3 max-w-[260px]">
                    {s.items?.slice(0, 2).map((it: any, i: number) => (
                      <div key={i} className="truncate">
                        • {pName(it.barcode, it.product_name) || it.barcode} ({t('YC:', 'Req:')} {it.qty}
                        {it.actual_qty !== null && it.actual_qty !== undefined ? (
                          <span className={it.actual_qty !== it.qty ? ' text-[#9A2B26] font-bold' : ' text-[#234E36] font-semibold'}> / {t('TT:', 'Act:')} {it.actual_qty}</span>
                        ) : ''})
                      </div>
                    ))}
                    {s.items?.length > 2 && <div className="text-[10px] text-[#6e5543]">+{s.items.length - 2} {t('dòng khác', 'more items')}</div>}
                  </td>
                  <td className="py-2.5 px-2 text-center">
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold whitespace-nowrap ${
                      s.status === 'Cancelled' ? 'bg-red-50 text-[#9A2B26]' :
                      s.status === 'Completed' ? 'bg-emerald-50 text-[#234E36]' :
                      s.status === 'Counted' ? 'bg-blue-50 text-[#224B85] border border-blue-200' :
                      'bg-amber-50 text-amber-800'
                    }`}>
                      {s.status === 'Counted'
                        ? t('CĐ 2 · Chờ duyệt cuối', 'S2 · Pending Approval')
                        : s.status === 'Completed'
                          ? t('CĐ 3 · Đã chốt', 'S3 · Approved')
                          : s.status === 'Cancelled'
                            ? t('Đã hủy', 'Cancelled')
                            : t('CĐ 1 · Chờ kiểm đếm', 'S1 · Pending Count')}
                    </span>
                    {s.approved_by && s.status === 'Completed' && (
                      <div className="text-[9px] text-[#6e5543] mt-0.5 truncate max-w-[110px] mx-auto" title={`${s.approved_by} (${s.approved_at})`}>
                        ✓ {s.approved_by}
                      </div>
                    )}
                  </td>
                  <td className="py-2.5 px-3 text-right whitespace-nowrap space-x-1">
                    {canEditSlips && s.status !== 'Cancelled' && (
                      <button
                        type="button"
                        onClick={() => openCompleteSlip(s)}
                        className={`px-2 py-1 rounded text-white text-[11px] font-semibold cursor-pointer ${
                          s.status === 'Counted' && canApproveSlips
                            ? 'bg-[#224B85] hover:bg-[#1a3a68]'
                            : s.status === 'Completed'
                              ? 'bg-[#6D4C3D] hover:bg-[#563C28]'
                              : 'bg-[#234E36] hover:bg-[#1b3d2a]'
                        }`}
                      >
                        <ClipboardCheck className="w-3 h-3 inline mr-0.5" />
                        {s.status === 'Counted' && canApproveSlips
                          ? t('CĐ 3: Duyệt', 'S3: Approve')
                          : s.status === 'Completed'
                            ? t('Chi tiết', 'View')
                            : t('CĐ 2: Thực tế', 'S2: Count')}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onPrint({ type: 'SLIP', data: s })}
                      className="px-2 py-1 rounded border border-[#D6BCA5] text-[#3B281A] hover:bg-[#F8F4EC] text-[11px] font-semibold cursor-pointer"
                    >
                      <Printer className="w-3 h-3 inline mr-0.5" /> {t('In PDF', 'PDF')}
                    </button>
                    {canEditSlips && s.status !== 'Cancelled' && (
                      <button
                        type="button"
                        onClick={() => setEmailSlipId(s.id)}
                        className="px-2 py-1 rounded border border-blue-200 bg-blue-50/70 text-[#224B85] hover:bg-blue-100 text-[11px] font-semibold cursor-pointer"
                        title={t('Xem trước & chỉnh sửa email gửi phiếu kho', 'Preview & edit slip email')}
                      >
                        <Mail className="w-3 h-3 inline mr-0.5" /> {t('Email', 'Email')}
                      </button>
                    )}
                    {canEditSlips && s.status !== 'Cancelled' && s.status !== 'Completed' && (
                      <button
                        type="button"
                        onClick={() => cancelSlip(s)}
                        className="px-2 py-1 rounded border border-red-200 text-[#9A2B26] hover:bg-red-50 text-[11px] cursor-pointer"
                        title={t('Hủy phiếu (không xóa số thứ tự)', 'Cancel slip (preserves sequence)')}
                      >
                        <Ban className="w-3 h-3 inline" />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {slips.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-[#6e5543]">
                    {is3001
                      ? t('Chưa có phiếu Nhập/Xuất kho Store 3001 nào. Nhấn "CĐ 1: Lập phiếu NK / XK 3001" để tạo phiếu nhập hàng Traffic hoặc xuất kho tại cửa hàng.', 'No Store 3001 warehouse slips yet. Click "Stage 1: New 3001 Slip" to create one.')
                      : t('Không có phiếu kho nào khớp bộ lọc.', 'No warehouse slips matching filter.')}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {slips.length < totalSlips && (
          <div className="p-3 bg-[#FAF7F2] border-t border-[#E6DDD1] flex items-center justify-between text-xs">
            <span className="text-[#6e5543]">{t('Đang hiển thị', 'Showing')} <strong>{slips.length}</strong> / {totalSlips} {t('phiếu', 'slips')}</span>
            <button
              type="button"
              disabled={loadingMoreSlips}
              onClick={() => loadSlips(slips.length, true)}
              className="px-4 py-1.5 rounded-lg bg-[#3B281A] text-white font-semibold hover:bg-[#563C28] cursor-pointer disabled:opacity-60"
            >
              {loadingMoreSlips ? t('Đang tải...', 'Loading...') : t(`Tải thêm ${Math.min(SLIP_PAGE_SIZE, totalSlips - slips.length)} phiếu cũ`, `Load ${Math.min(SLIP_PAGE_SIZE, totalSlips - slips.length)} older slips`)}
            </button>
          </div>
        )}
      </div>

      {/* Stage 2 (Actual Count) & Stage 3 (Final Decision-Maker Approval) Modal */}
      {completingSlip && (() => {
        const slipIs9005 = (completingSlip.warehouse_code || warehouseCode) === '9005';
        const isLocked = completingSlip.status === 'Completed' || completingSlip.status === 'Cancelled';
        const readOnlyStage2 = !canEditSlips || isLocked;
        const isAdmin = canApproveSlips;
        const stageNum = completingSlip.status === 'Completed' ? 3 : completingSlip.status === 'Counted' ? 2 : 1;
        return (
          <div className="fixed inset-0 z-40 bg-black/50 flex items-center justify-center p-3 overflow-y-auto" onClick={() => setCompletingSlip(null)}>
            <form onSubmit={saveStage2Count} onClick={e => e.stopPropagation()} className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl overflow-hidden">
              <div className={`px-5 py-3.5 text-[#F8F4EC] flex items-center justify-between gap-2 ${slipIs9005 ? 'bg-[#3B281A]' : 'bg-[#234E36]'}`}>
                <div className="min-w-0">
                  <div className="text-[11px] opacity-80 uppercase">
                    {slipIs9005
                      ? (completingSlip.slip_type === 'NK' ? t('Phiếu Nhập Kho Toàn Nhất 9005 (NK)', 'WH 9005 Inbound Slip (NK)') : t('Phiếu Xuất Kho Toàn Nhất 9005 (XK)', 'WH 9005 Outbound Slip (XK)'))
                      : (completingSlip.slip_type === 'NK' ? t('Phiếu Nhập Kho Store 3001 (NK)', 'Store 3001 Inbound Slip (NK)') : t('Phiếu Xuất Kho Store 3001 (XK)', 'Store 3001 Outbound Slip (XK)'))}
                  </div>
                  <div className="font-bold text-sm flex flex-wrap items-center gap-2">
                    <span>{completingSlip.slip_no}</span>
                    {completingSlip.ref_invoice && (
                      <button
                        type="button"
                        onClick={() => {
                          const inv = completingSlip.ref_invoice;
                          setCompletingSlip(null);
                          onNavigate?.('orders', { subTab: 'orders', openOrderInvoice: inv });
                        }}
                        className="px-2 py-0.5 rounded-full bg-white/15 text-[#F8F4EC] hover:bg-white/25 text-[11px] font-mono inline-flex items-center gap-1 cursor-pointer"
                      >
                        {t('ĐH/PO', 'Ref')} {completingSlip.ref_invoice} <ArrowUpRight className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {canEditSlips && completingSlip.status !== 'Cancelled' && (
                    <button
                      type="button"
                      onClick={() => setEmailSlipId(completingSlip.id)}
                      className="px-2.5 py-1.5 rounded-lg bg-[#224B85] text-xs font-semibold hover:bg-[#1a3a68] cursor-pointer inline-flex items-center gap-1"
                    >
                      <Mail className="w-3.5 h-3.5" /> {t('Gửi Mail', 'Email')}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onPrint({ type: 'SLIP', data: completingSlip })}
                    className="px-2.5 py-1.5 rounded-lg bg-white/15 text-xs font-semibold hover:bg-white/25 cursor-pointer inline-flex items-center gap-1"
                  >
                    <Printer className="w-3.5 h-3.5" /> {t('In PDF', 'PDF')}
                  </button>
                  <button type="button" onClick={() => setCompletingSlip(null)} className="p-1 cursor-pointer"><X className="w-5 h-5" /></button>
                </div>
              </div>

              <div className="p-5 space-y-3.5 text-xs max-h-[76vh] overflow-y-auto">
                {/* 3-Stage Visual Stepper */}
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { n: 1, title: t('CĐ 1: Tạo phiếu', 'S1: Created'), sub: `${completingSlip.created_by || '—'} • ${completingSlip.slip_date || ''}` },
                    { n: 2, title: t('CĐ 2: SL thực tế', 'S2: Actual Count'), sub: completingSlip.counted_by ? `${completingSlip.counted_by} • ${completingSlip.counted_at}` : t('Chưa kiểm đếm', 'Pending count') },
                    { n: 3, title: t('CĐ 3: Xác nhận cuối', 'S3: Final Approval'), sub: completingSlip.approved_by ? `${completingSlip.approved_by} • ${completingSlip.approved_at}` : t('Chờ Admin duyệt', 'Pending Admin') },
                  ].map(st => {
                    const done = stageNum >= st.n && (st.n === 1 || (st.n === 2 && Boolean(completingSlip.counted_by || stageNum >= 2)) || (st.n === 3 && completingSlip.status === 'Completed'));
                    const active = (st.n === 2 && stageNum === 1) || (st.n === 3 && stageNum === 2);
                    return (
                      <div key={st.n} className={`p-2.5 rounded-xl border ${done ? 'bg-emerald-50 border-emerald-200 text-[#234E36]' : active ? 'bg-blue-50 border-blue-300 text-[#224B85]' : 'bg-[#FAF7F2] border-[#E6DDD1] text-[#6e5543]'}`}>
                        <div className="font-bold text-[11px]">{done ? '✓ ' : `${st.n}. `}{st.title}</div>
                        <div className="text-[10px] opacity-85 truncate mt-0.5" title={st.sub}>{st.sub}</div>
                      </div>
                    );
                  })}
                </div>

                <div className="p-3 rounded-xl bg-[#FAF7F2] border border-[#E6DDD1] grid grid-cols-2 gap-2 text-[11px]">
                  <div><span className="text-[#6e5543]">{t('Mục đích:', 'Purpose:')}</span> <strong className="text-[#3B281A]">{completingSlip.purpose || '—'}</strong></div>
                  <div><span className="text-[#6e5543]">{t('Đối tác / ĐVVC:', 'Partner / Carrier:')}</span> <strong className="text-[#3B281A]">{completingSlip.partner_name}{completingSlip.carrier ? ` • ${completingSlip.carrier}` : ''}</strong></div>
                  <div><span className="text-[#6e5543]">{t('Ngày lập:', 'Created:')}</span> <strong className="text-[#3B281A]">{completingSlip.slip_date || '—'}</strong></div>
                  <div><span className="text-[#6e5543]">{t('Hẹn kho', 'WH Slot')} {completingSlip.warehouse_code || warehouseCode}:</span> <strong className="text-[#3B281A]">{completingSlip.expected_date || '—'} {completingSlip.expected_time || ''}</strong></div>
                </div>

                {completingSlip.cutoff_warning && (
                  <div className="p-2.5 rounded-lg bg-red-50 border border-[#9A2B26] text-[#9A2B26] text-[11px] flex items-start gap-1.5">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{completingSlip.cutoff_warning}</span>
                  </div>
                )}

                <div>
                  <label className="font-semibold text-[#6e5543]">{t('Ghi chú chung của phiếu', 'General Slip Notes')}</label>
                  <input
                    disabled={readOnlyStage2}
                    value={completingSlip.editNotes}
                    onChange={e => setCompletingSlip({ ...completingSlip, editNotes: e.target.value })}
                    className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg disabled:bg-gray-50"
                  />
                </div>

                <div className="space-y-2">
                  <div className="font-bold text-[#3B281A]">
                    {t(`Công đoạn 2: Kiểm đếm thực tế tại Kho ${completingSlip.warehouse_code || warehouseCode}`, `Stage 2: Actual Physical Count at WH ${completingSlip.warehouse_code || warehouseCode}`)}
                  </div>
                  {completingSlip.editItems.map((it: any, idx: number) => {
                    const bpu = Math.max(1, Number(it.boxes_per_unit) || 1);
                    const upb = Math.max(1, Number(it.units_per_box) || 1);
                    const diff = Number(it.actual_qty) - Number(it.qty);
                    const partMismatch = bpu > 1 && it.parts?.length >= 2 && Number(it.parts[0].actual) !== Number(it.parts[1].actual);
                    const raimaOdd = slipIs9005 && upb > 1 && Number(it.actual_qty) % upb !== 0;
                    return (
                      <div key={it.id || idx} className={`p-3 rounded-xl border space-y-2 ${partMismatch || raimaOdd ? 'bg-red-50/40 border-[#9A2B26]' : 'bg-[#FAF7F2] border-[#E6DDD1]'}`}>
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="font-semibold text-[#3B281A]">{pName(it.barcode, it.product_name) || it.barcode}</div>
                            <div className="font-mono text-[10px] text-[#6e5543] mt-0.5">
                              {it.barcode} • {t('YC (Cloud):', 'Req (Cloud):')} <strong>{it.qty}</strong> {it.unit}
                              {bpu > 1 && <span className="ml-1.5 px-1.5 py-0.5 rounded bg-blue-50 text-[#224B85] font-sans font-semibold">{bpu} kiện/bộ = {Number(it.qty) * bpu} kiện</span>}
                              {slipIs9005 && upb > 1 && <span className="ml-1.5 px-1.5 py-0.5 rounded bg-amber-50 text-amber-900 font-sans font-semibold">{upb} pcs/thùng = {Number(it.qty) / upb} thùng CBM</span>}
                            </div>
                          </div>
                          {bpu === 1 && (
                            <div className="flex items-center gap-1.5 shrink-0">
                              <span className="text-[11px] text-[#6e5543]">{t('Thực tế:', 'Actual:')}</span>
                              <NumberInput
                                min={0}
                                disabled={readOnlyStage2}
                                value={it.actual_qty}
                                onChange={v => {
                                  const arr = [...completingSlip.editItems];
                                  arr[idx].actual_qty = v;
                                  setCompletingSlip({ ...completingSlip, editItems: arr });
                                }}
                                className={`w-16 px-2 py-1 rounded border text-center font-bold bg-white disabled:bg-gray-50 ${diff !== 0 || raimaOdd ? 'border-[#9A2B26] text-[#9A2B26]' : 'border-[#234E36] text-[#234E36]'}`}
                              />
                              {slipIs9005 && upb > 1 && (
                                <span className="text-[10px] font-semibold text-[#6e5543]">({(Number(it.actual_qty) / upb).toFixed(1).replace(/\.0$/, '')} thùng)</span>
                              )}
                            </div>
                          )}
                        </div>

                        {bpu > 1 && it.parts?.length >= 2 && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                            {it.parts.map((pt: any, pIdx: number) => (
                              <div key={pIdx} className="flex items-center justify-between gap-2 bg-white px-2.5 py-1.5 rounded-lg border border-[#D6BCA5]">
                                <div className="text-[11px] font-medium text-[#3B281A]">{pt.label}</div>
                                <NumberInput
                                  min={0}
                                  disabled={readOnlyStage2}
                                  value={pt.actual}
                                  onChange={v => {
                                    const arr = [...completingSlip.editItems];
                                    arr[idx].parts[pIdx].actual = v;
                                    arr[idx].actual_qty = Math.min(...arr[idx].parts.map((x: any) => Number(x.actual) || 0));
                                    setCompletingSlip({ ...completingSlip, editItems: arr });
                                  }}
                                  className="w-14 px-1.5 py-1 rounded border border-[#224B85] text-center font-bold text-[#224B85]"
                                />
                              </div>
                            ))}
                            <div className="sm:col-span-2 text-[11px] flex items-center justify-between">
                              <span>
                                {t('Bộ hoàn chỉnh thực tế:', 'Complete sets:')} <strong className={partMismatch ? 'text-[#9A2B26]' : 'text-[#234E36]'}>{it.actual_qty}</strong> • {t('Tổng kiện:', 'Total cartons:')} <strong>{it.parts.reduce((s: number, x: any) => s + (Number(x.actual) || 0), 0)}</strong>
                              </span>
                              {partMismatch && <span className="text-[#9A2B26] font-bold">⚠ {t('Lệch cặp kiện!', 'Box pair mismatch!')}</span>}
                            </div>
                          </div>
                        )}

                        {raimaOdd && (
                          <div className="text-[11px] text-[#9A2B26] font-semibold">
                            ⚠ {t(`Kho 9005 chỉ xuất/nhập nguyên thùng (${upb} pcs/thùng) để tính CBM — SL thực tế phải là số chẵn!`, `WH 9005 requires full cartons (${upb} pcs/carton) for CBM billing!`)}
                          </div>
                        )}

                        <input
                          disabled={readOnlyStage2}
                          value={it.note}
                          onChange={e => {
                            const arr = [...completingSlip.editItems];
                            arr[idx].note = e.target.value;
                            setCompletingSlip({ ...completingSlip, editItems: arr });
                          }}
                          placeholder={t('Ghi chú dòng barcode (chênh lệch / HSD / tình trạng thùng)...', 'Line barcode note (discrepancy / expiry / carton state)...')}
                          className="w-full px-2.5 py-1.5 rounded border border-[#D6BCA5] bg-white text-[11px] disabled:bg-gray-50"
                        />
                      </div>
                    );
                  })}
                </div>

                {/* Stage 3: Final Decision-Maker Confirmation Panel */}
                {completingSlip.status !== 'Cancelled' && (
                  <div className={`p-3.5 rounded-xl border space-y-2.5 ${completingSlip.status === 'Completed' ? 'bg-emerald-50 border-emerald-300' : 'bg-blue-50/70 border-blue-200'}`}>
                    <div className="flex items-center justify-between gap-2">
                      <div className="font-bold text-xs text-[#3B281A]">
                        {t('Công đoạn 3: Xác nhận cuối cùng (Người có quyết định)', 'Stage 3: Final Decision-Maker Confirmation')}
                      </div>
                      {completingSlip.status === 'Completed' && (
                        <span className="px-2 py-0.5 rounded-full bg-[#234E36] text-white text-[10px] font-bold">
                          ✓ {t('ĐÃ CHỐT & KHÓA', 'APPROVED & LOCKED')}
                        </span>
                      )}
                    </div>

                    {completingSlip.status === 'Completed' ? (
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#234E36]">
                        <div>
                          {t('Đã duyệt bởi', 'Approved by')} <strong>{completingSlip.approved_by || 'Admin'}</strong> ({completingSlip.approved_at || '—'})
                          {completingSlip.approval_note ? ` — "${completingSlip.approval_note}"` : ''}
                        </div>
                        {isAdmin && (
                          <button
                            type="button"
                            disabled={approvingSlip}
                            onClick={() => handleStage3Approve('reopen')}
                            className="px-2.5 py-1 rounded-lg border border-[#3B281A] text-[#3B281A] bg-white font-semibold hover:bg-[#FAF7F2] cursor-pointer"
                          >
                            {t('Mở khóa chỉnh sửa', 'Reopen / Unlock')}
                          </button>
                        )}
                      </div>
                    ) : isAdmin ? (
                      <div className="space-y-2">
                        <input
                          value={approvalNote}
                          onChange={e => setApprovalNote(e.target.value)}
                          placeholder={t('Ghi chú phê duyệt cuối (hoặc lý do trả về kiểm đếm lại)...', 'Final approval note (or reason to return for recount)...')}
                          className="w-full px-2.5 py-1.5 rounded-lg border border-blue-200 bg-white text-[11px]"
                        />
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={approvingSlip}
                            onClick={() => handleStage3Approve('approve')}
                            className="px-4 py-1.5 rounded-lg bg-[#224B85] text-white font-semibold hover:bg-[#1a3a68] cursor-pointer disabled:opacity-60"
                          >
                            ✓ {approvingSlip ? t('Đang chốt...', 'Approving...') : t('Xác nhận cuối & Khóa phiếu', 'Final Approve & Lock')}
                          </button>
                          {completingSlip.status === 'Counted' && (
                            <button
                              type="button"
                              disabled={approvingSlip}
                              onClick={() => handleStage3Approve('reject')}
                              className="px-3 py-1.5 rounded-lg border border-amber-400 bg-amber-50 text-amber-900 font-semibold hover:bg-amber-100 cursor-pointer disabled:opacity-60"
                            >
                              ↩ {t('Trả về kiểm đếm lại', 'Return for Recount')}
                            </button>
                          )}
                        </div>
                      </div>
                    ) : (
                      <div className="text-[11px] text-[#224B85]">
                        {completingSlip.status === 'Counted'
                          ? t('Đã hoàn tất Công đoạn 2 — đang chờ Người có quyền quyết định (Admin) xác nhận cuối & khóa phiếu.', 'Stage 2 complete — awaiting Decision-Maker (Admin) final approval.')
                          : t('Sau khi lưu SL thực tế ở Công đoạn 2, phiếu sẽ chuyển sang Chờ Admin xác nhận cuối.', 'After saving Stage 2 actual counts, slip moves to Pending Admin Approval.')}
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="px-5 py-3 bg-[#F8F4EC] border-t border-[#E6DDD1] flex justify-end gap-2">
                <button type="button" onClick={() => setCompletingSlip(null)} className="px-4 py-2 rounded-lg border border-[#D6BCA5] text-xs cursor-pointer">
                  {readOnlyStage2 ? t('Đóng', 'Close') : t('Hủy', 'Cancel')}
                </button>
                {!readOnlyStage2 && (
                  <button disabled={savingActual} type="submit" className="px-5 py-2 rounded-lg bg-[#234E36] text-white text-xs font-semibold hover:bg-[#1b3d2a] cursor-pointer disabled:opacity-60">
                    {savingActual ? t('Đang lưu...', 'Saving...') : t('Lưu Công đoạn 2 (SL Thực tế)', 'Save Stage 2 (Actual Count)')}
                  </button>
                )}
              </div>
            </form>
          </div>
        );
      })()}

      {/* Stage 1 Modal: Create Slip (9005 or 3001) */}
      {showNewSlip && (
        <div className="fixed inset-0 z-40 bg-black/50 flex items-center justify-center p-3 overflow-y-auto">
          <form onSubmit={submitNewSlip} className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl overflow-hidden">
            <div className={`px-5 py-3.5 text-[#F8F4EC] flex items-center justify-between ${is3001 ? 'bg-[#234E36]' : 'bg-[#3B281A]'}`}>
              <div className="font-bold">
                {is3001
                  ? t('Công đoạn 1: Lập Phiếu Nhập / Xuất Kho Store 3001 (Hàng Traffic / Cửa hàng)', 'Stage 1: Create Store 3001 Inbound / Outbound Slip')
                  : t('Công đoạn 1: Lập Phiếu Nhập / Xuất Kho 9005 (Toàn Nhất)', 'Stage 1: Create WH 9005 Inbound / Outbound Slip')}
              </div>
              <button type="button" onClick={() => setShowNewSlip(false)} className="cursor-pointer"><X className="w-5 h-5" /></button>
            </div>
            <div className="p-5 space-y-3 text-xs max-h-[75vh] overflow-y-auto">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold text-[#6e5543]">{t('Loại phiếu', 'Slip Type')}</label>
                  <select
                    value={newSlip.slip_type}
                    onChange={e => {
                      const nextType = e.target.value;
                      setNewSlip({
                        ...newSlip,
                        slip_type: nextType,
                        purpose: is3001
                          ? (nextType === 'NK' ? 'Nhập hàng Traffic / PO về Store 3001' : 'Xuất hàng tại Store 3001')
                          : (nextType === 'NK' ? 'Nhập PO NCC' : 'Giao khách'),
                      });
                    }}
                    className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg bg-white"
                  >
                    <option value="NK">{t('Nhập kho (NK)', 'Inbound (NK)')}</option>
                    <option value="XK">{t('Xuất kho (XK)', 'Outbound (XK)')}</option>
                  </select>
                </div>
                <div>
                  <label className="font-semibold text-[#6e5543]">{t('Mục đích', 'Purpose')}</label>
                  <input value={newSlip.purpose} onChange={e => setNewSlip({ ...newSlip, purpose: e.target.value })} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg" />
                </div>
                <div>
                  <label className="font-semibold text-[#6e5543]">{t('Ngày hẹn / Dự kiến', 'Scheduled Date')}</label>
                  <input type="date" value={newSlip.expected_date} onChange={e => setNewSlip({ ...newSlip, expected_date: e.target.value })} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg" />
                </div>
                <div>
                  <label className="font-semibold text-[#6e5543]">{t('Giờ dự kiến', 'Time Slot')}</label>
                  <input type="time" value={newSlip.expected_time} onChange={e => setNewSlip({ ...newSlip, expected_time: e.target.value })} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg" />
                </div>
                <div>
                  <label className="font-semibold text-[#6e5543]">{t('Đối tác / NCC', 'Partner / Supplier')}</label>
                  <input value={newSlip.partner_name} onChange={e => setNewSlip({ ...newSlip, partner_name: e.target.value })} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg" />
                </div>
                <div>
                  <label className="font-semibold text-[#6e5543]">{t('Chứng từ tham chiếu (PO / ĐH)', 'Ref Doc (PO / Order)')}</label>
                  <input value={newSlip.ref_invoice} onChange={e => setNewSlip({ ...newSlip, ref_invoice: e.target.value })} placeholder={is3001 ? t('VD: PO 362475...', 'e.g. PO 362475...') : ''} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg" />
                </div>
                <div className="col-span-2">
                  <label className="font-semibold text-[#6e5543]">{t('Ghi chú chung của phiếu', 'General Slip Notes')}</label>
                  <input
                    value={newSlip.notes}
                    onChange={e => setNewSlip({ ...newSlip, notes: e.target.value })}
                    placeholder={is3001 ? t('VD: Nhập lô cà phê / trà / nến thơm kiểm tra HSD mới...', 'e.g. Traffic batch coffee/tea/candle expiry check...') : t('VD: Hàng gấp, yêu cầu bốc xếp Toàn Nhất...', 'e.g. Urgent order...')}
                    className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg"
                  />
                </div>
              </div>

              {cutoffPreview.length > 0 && (
                <div className="p-3 rounded-lg bg-red-50 border border-[#9A2B26] text-[#9A2B26] space-y-1">
                  <div className="font-bold flex items-center gap-1"><AlertTriangle className="w-4 h-4" /> {t('Cảnh báo Hợp đồng 019-2026 (Toàn Nhất):', 'Contract 019-2026 Cut-off Alert (Toàn Nhất):')}</div>
                  {cutoffPreview.map((w, i) => <div key={i}>• {w}</div>)}
                </div>
              )}

              <div className="bg-[#F8F4EC] p-3.5 rounded-xl border border-[#D6BCA5] space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-[#3B281A]">
                    {t(`Chọn hàng hóa từ Master Data (Hiện tồn Cloud ${warehouseCode})`, `Pick from Master Data (Cloud ${warehouseCode} stock)`)}
                  </span>
                  <button
                    type="button"
                    onClick={() => setNewSlip({ ...newSlip, items: [...newSlip.items, { barcode: '', product_name: '', unit: is3001 ? 'Cái' : 'Thùng', qty: 1, note: '', boxes_per_unit: 1, units_per_box: 1 }] })}
                    className="text-[#224B85] font-semibold hover:underline cursor-pointer"
                  >
                    + {t('Nhập tay 1 dòng', 'Add manual line')}
                  </button>
                </div>
                <div className="relative">
                  <input
                    value={skuSearch}
                    onChange={e => searchSkuWithStock(e.target.value)}
                    placeholder={is3001 ? t('Gõ tên hàng Traffic / Barcode (VD: Cà phê, Nến, Trà, 893...)', 'Type Traffic item or Barcode (e.g. Coffee, Candle, 893...)') : t('Gõ tên sản phẩm hoặc Barcode (VD: Stillie, Raima, Noma, 893...)', 'Type product name or Barcode (e.g. Stillie, Raima, Noma...)')}
                    className="w-full px-3 py-2 border border-[#D6BCA5] rounded-lg bg-white"
                  />
                  {skuResults.length > 0 && (
                    <div className="absolute z-20 left-0 right-0 mt-1 bg-white border border-[#3B281A] rounded-lg shadow-xl max-h-48 overflow-y-auto">
                      {skuResults.map(p => {
                        const stQty = is3001 ? Number(p.stock_3001 || 0) : Number(p.stock_9005 || 0);
                        return (
                          <button
                            type="button"
                            key={p.barcode}
                            onClick={() => addSkuToSlip(p)}
                            className="w-full text-left px-3 py-2 hover:bg-[#F8F4EC] flex justify-between items-center border-b border-[#F0E9DF] cursor-pointer"
                          >
                            <div>
                              <div className="font-semibold text-[#3B281A] flex items-center gap-1.5">
                                <span>{pName(p.barcode, p.name_vn, p.name_en)}</span>
                                {Number(p.boxes_per_unit) > 1 && <span className="px-1.5 py-0.5 rounded bg-blue-50 text-[#224B85] text-[9px] font-bold">{p.boxes_per_unit} kiện/bộ</span>}
                                {is9005 && Number(p.units_per_box) > 1 && <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-900 text-[9px] font-bold">{p.units_per_box} pcs/thùng CBM</span>}
                              </div>
                              <div className="font-mono text-[10px] text-[#6e5543]">{p.barcode} • {p.supplier_name || 'benom'}</div>
                            </div>
                            <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${stQty > 0 ? 'bg-emerald-50 text-[#234E36]' : 'bg-red-50 text-[#9A2B26]'}`}>
                              {t(`Tồn ${warehouseCode}:`, `${warehouseCode} Stock:`)} {stQty}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {newSlip.items.length > 0 && (
                  <div className="space-y-2">
                    {newSlip.items.map((it: any, i: number) => {
                      const bpu = Math.max(1, Number(it.boxes_per_unit) || 1);
                      const upb = Math.max(1, Number(it.units_per_box) || 1);
                      const overStock = newSlip.slip_type === 'XK' && it.stock_cur !== undefined && it.qty > it.stock_cur;
                      const oddCbm = is9005 && upb > 1 && Number(it.qty) % upb !== 0;
                      const roundedCartons = Math.ceil(Number(it.qty) / upb);
                      return (
                        <div key={i} className={`p-2.5 rounded-lg bg-white border space-y-1.5 ${overStock || oddCbm ? 'border-[#9A2B26]' : 'border-[#E6DDD1]'}`}>
                          <div className="grid grid-cols-12 gap-2 items-center">
                            <input placeholder="Barcode" value={it.barcode} onChange={e => { const a = [...newSlip.items]; a[i].barcode = e.target.value; setNewSlip({ ...newSlip, items: a }); }} className="col-span-3 px-2 py-1 border border-[#D6BCA5] rounded font-mono text-[11px]" />
                            <input placeholder={t('Tên sản phẩm', 'Product name')} value={it.product_name} onChange={e => { const a = [...newSlip.items]; a[i].product_name = e.target.value; setNewSlip({ ...newSlip, items: a }); }} className="col-span-5 px-2 py-1 border border-[#D6BCA5] rounded" />
                            <input placeholder={t('ĐVT', 'Unit')} value={it.unit} onChange={e => { const a = [...newSlip.items]; a[i].unit = e.target.value; setNewSlip({ ...newSlip, items: a }); }} className="col-span-2 px-1.5 py-1 border border-[#D6BCA5] rounded text-center" />
                            <NumberInput min={1} format={false} value={it.qty} onChange={v => { const a = [...newSlip.items]; a[i].qty = Math.max(1, v || 1); setNewSlip({ ...newSlip, items: a }); }} className="col-span-1 px-1 py-1 border border-[#D6BCA5] rounded text-center font-bold" />
                            <button type="button" onClick={() => setNewSlip({ ...newSlip, items: newSlip.items.filter((_: any, idx: number) => idx !== i) })} className="col-span-1 flex justify-center text-[#9A2B26] cursor-pointer">
                              <X className="w-4 h-4" />
                            </button>
                          </div>

                          {bpu > 1 && (
                            <div className="text-[10px] px-2 py-1 rounded bg-blue-50 text-[#224B85] font-medium">
                              📦 {t(`Quy cách ${bpu} kiện/bộ: ${it.qty} bộ = ${Number(it.qty) * bpu} kiện (${it.qty} Mặt+Chân + ${it.qty} Ngăn lưu trữ).`, `Multi-box (${bpu}/unit): ${it.qty} sets = ${Number(it.qty) * bpu} cartons.`)}
                            </div>
                          )}
                          {is9005 && upb > 1 && !oddCbm && (
                            <div className="text-[10px] px-2 py-1 rounded bg-emerald-50 text-[#234E36] font-medium">
                              📦 {t(`Nguyên thùng CBM (${upb} pcs/thùng): ${it.qty} pcs = ${Number(it.qty) / upb} Thùng nguyên gửi Toàn Nhất.`, `Full Carton CBM (${upb} pcs/carton): ${it.qty} pcs = ${Number(it.qty) / upb} full cartons.`)}
                            </div>
                          )}
                          {oddCbm && (
                            <div className="text-[10px] p-2 rounded bg-red-50 border border-red-200 text-[#9A2B26] flex flex-wrap items-center justify-between gap-2">
                              <span>
                                ⚠ <strong>{t(`Không xuất/nhập lẻ ${it.qty} pcs tại Kho 9005!`, `Cannot split ${it.qty} pcs at WH 9005!`)}</strong>{' '}
                                {t(`Toàn Nhất quản lý nguyên thùng (${upb} pcs/thùng) tính CBM:`, `Toàn Nhất bills full cartons (${upb} pcs/carton):`)}
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  const a = [...newSlip.items];
                                  const newQty = roundedCartons * upb;
                                  const spare = newQty - Number(it.qty);
                                  a[i].qty = newQty;
                                  a[i].note = `Nguyên thùng CBM (${roundedCartons} thùng = ${newQty} pcs): Giao khách ${it.qty} pcs, chuyển ${spare} pcs dư về Store 3001`;
                                  setNewSlip({ ...newSlip, items: a });
                                }}
                                className="px-2 py-1 rounded bg-[#9A2B26] text-white font-bold cursor-pointer hover:bg-[#7f1d1d]"
                              >
                                {t(`Làm tròn ${roundedCartons} Thùng (${roundedCartons * upb} pcs)`, `Round to ${roundedCartons} Cartons (${roundedCartons * upb} pcs)`)}
                              </button>
                            </div>
                          )}

                          <input
                            value={it.note || ''}
                            onChange={e => { const a = [...newSlip.items]; a[i].note = e.target.value; setNewSlip({ ...newSlip, items: a }); }}
                            placeholder={is3001 ? t('Ghi chú dòng barcode (VD: HSD / lô SX / kiểm đếm hộp lẻ)...', 'Line barcode note (e.g. expiry date / lot / box check)...') : t('Ghi chú riêng cho dòng barcode này...', 'Line-item barcode note...')}
                            className="w-full px-2.5 py-1 border border-[#D6BCA5] rounded bg-[#FAF7F2] text-[11px]"
                          />

                          {overStock && (
                            <div className="text-[10px] text-[#9A2B26] font-semibold">
                              ⚠ {t(`Cảnh báo: Số lượng xuất (${it.qty}) vượt tồn Cloud ${warehouseCode} hiện tại (${it.stock_cur})!`, `Warning: Outbound qty (${it.qty}) exceeds Cloud ${warehouseCode} stock (${it.stock_cur})!`)}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
            <div className="px-5 py-3 bg-[#F8F4EC] border-t border-[#E6DDD1] flex justify-end gap-2">
              <button type="button" onClick={() => setShowNewSlip(false)} className="px-4 py-2 rounded-lg border border-[#D6BCA5] text-xs cursor-pointer">{t('Hủy', 'Cancel')}</button>
              <button type="submit" className={`px-5 py-2 rounded-lg text-white text-xs font-semibold cursor-pointer ${is3001 ? 'bg-[#234E36]' : 'bg-[#3B281A]'}`}>
                {t('Lưu Công đoạn 1 (Tạo phiếu)', 'Save Stage 1 (Create Slip)')}
              </button>
            </div>
          </form>
        </div>
      )}

      {showTransfer && (
        <Suspense fallback={null}>
          <WarehouseTransferModal
            defaultFrom={warehouseCode}
            onClose={() => setShowTransfer(false)}
            onPrint={onPrint}
            onSuccess={() => {
              loadSlips(0, false);
              onStockChanged?.();
            }}
            onToast={onToast}
          />
        </Suspense>
      )}

      {emailSlipId !== null && (
        <Suspense fallback={null}>
          <SlipEmailModal
            slipId={emailSlipId}
            onClose={() => setEmailSlipId(null)}
            onPrint={onPrint}
            onToast={onToast}
          />
        </Suspense>
      )}
    </div>
  );
}
