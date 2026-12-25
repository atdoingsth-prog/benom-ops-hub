import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle, Calendar, CheckCircle2, ChevronLeft, ChevronRight,
  ClipboardCheck, Edit3, Package, Plus, RefreshCw, Save, Truck, X,
} from 'lucide-react';
import { apiGet, apiSend, AuthUser, canDo, fmtVnd } from '../api';
import { useI18n } from '../i18n';

interface CalendarEvent {
  event_id: string;
  po_id: number;
  po_no: string;
  event_type: 'delivery' | 'inspection' | 'po_created';
  date: string;
  supplier_name: string;
  po_category: string;
  ship_to_warehouse: string;
  total_after_vat: number;
  status: string;
  is_overdue: boolean;
  label: string;
}

interface CalendarPoRow {
  id: number;
  po_no: string;
  po_date: string;
  po_category: string;
  supplier_name: string;
  ship_to_warehouse: string;
  delivery_schedule: string;
  final_inspection_date: string;
  parsed_delivery_date: string;
  parsed_inspection_date: string;
  total_after_vat: number;
  status: string;
  is_overdue: boolean;
}

interface CalendarResponse {
  today: string;
  month: string;
  summary: {
    total_active_pos: number;
    delivering_this_month: number;
    inspecting_this_month: number;
    overdue_count: number;
    unscheduled_count: number;
  };
  month_events: CalendarEvent[];
  all_pos: CalendarPoRow[];
}

interface Props {
  user: AuthUser;
  onToast: (msg: string, tone?: 'ok' | 'err') => void;
  onOpenPo?: (poId: number) => void;
  onCreateNewPo?: () => void;
}

function shiftMonth(ym: string, delta: number): string {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export default function PoDeliveryCalendarPanel({ user, onToast, onOpenPo, onCreateNewPo }: Props) {
  const { t } = useI18n();
  const canEdit = canDo(user, 'merchandise.orders', 'update') || canDo(user, 'merchandise', 'update');

  const [month, setMonth] = useState<string>(() => new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 7));
  const [data, setData] = useState<CalendarResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [filterType, setFilterType] = useState<'ALL' | 'delivery' | 'inspection' | 'po_created'>('ALL');
  const [editPo, setEditPo] = useState<CalendarPoRow | null>(null);
  const [editForm, setEditForm] = useState({ delivery_schedule: '', final_inspection_date: '', ship_to_warehouse: '3001' });
  const [saving, setSaving] = useState(false);

  const load = async (force = false) => {
    setLoading(true);
    try {
      const res = await apiGet<CalendarResponse>(`/api/purchase-orders/calendar?month=${month}`, { cacheMs: 30000, force });
      setData(res);
    } catch (e: any) {
      onToast(e.message || t('Lỗi tải Lịch Giao Hàng PO', 'Failed to load PO Delivery Calendar'), 'err');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, [month]);

  const calendarCells = useMemo(() => {
    const [y, m] = month.split('-').map(Number);
    const firstDay = new Date(Date.UTC(y, m - 1, 1));
    const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
    // Monday = 0 ... Sunday = 6
    const startOffset = (firstDay.getUTCDay() + 6) % 7;

    const eventsByDate = new Map<string, CalendarEvent[]>();
    for (const ev of data?.month_events || []) {
      if (filterType !== 'ALL' && ev.event_type !== filterType) continue;
      const list = eventsByDate.get(ev.date) || [];
      list.push(ev);
      eventsByDate.set(ev.date, list);
    }

    const cells: Array<{ date: string | null; dayNum: number | null; events: CalendarEvent[] }> = [];
    for (let i = 0; i < startOffset; i++) cells.push({ date: null, dayNum: null, events: [] });
    for (let d = 1; d <= daysInMonth; d++) {
      const iso = `${month}-${String(d).padStart(2, '0')}`;
      cells.push({ date: iso, dayNum: d, events: eventsByDate.get(iso) || [] });
    }
    while (cells.length % 7 !== 0) cells.push({ date: null, dayNum: null, events: [] });
    return cells;
  }, [month, data?.month_events, filterType]);

  const openScheduleModal = (po: CalendarPoRow) => {
    setEditPo(po);
    setEditForm({
      delivery_schedule: po.parsed_delivery_date || po.delivery_schedule || '',
      final_inspection_date: po.parsed_inspection_date || po.final_inspection_date || '',
      ship_to_warehouse: po.ship_to_warehouse || '3001',
    });
  };

  const saveSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editPo) return;
    setSaving(true);
    try {
      await apiSend(`/api/purchase-orders/${editPo.id}/schedule`, 'PUT', editForm);
      onToast(t(`Đã cập nhật lịch giao cho ${editPo.po_no}!`, `Updated schedule for ${editPo.po_no}!`));
      setEditPo(null);
      await load(true);
    } catch (err: any) {
      onToast(err.message, 'err');
    } finally {
      setSaving(false);
    }
  };

  const summary = data?.summary;
  const activePos = useMemo(
    () => (data?.all_pos || []).filter(p => !['Completed'].includes(p.status)),
    [data?.all_pos]
  );

  return (
    <div className="space-y-4">
      {/* Header + Controls */}
      <div className="bg-white rounded-2xl border border-[#E6DDD1] p-4 shadow-xs flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#224B85] to-[#163259] text-white inline-flex items-center justify-center">
            <Calendar className="w-4 h-4" />
          </span>
          <div>
            <h2 className="text-base font-bold text-[#2B1D13]">
              {t('Lịch Giao Hàng PO (PO Delivery Calendar)', 'PO Delivery Calendar')}
            </h2>
            <p className="text-xs text-[#7A6351]">
              {t(
                'Tự động đồng bộ từ các đơn PO đã khởi tạo: ngày giao dự kiến, ngày QC Final Inspection & cảnh báo trễ hạn',
                'Auto-synced from created POs: expected delivery dates, QC Final Inspection & overdue alerts'
              )}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center rounded-lg border border-[#D6BCA5] bg-[#FAF7F2]">
            <button
              type="button"
              onClick={() => setMonth(m => shiftMonth(m, -1))}
              className="p-1.5 hover:bg-[#EFE6D8] rounded-l-lg cursor-pointer"
              title={t('Tháng trước', 'Previous month')}
            >
              <ChevronLeft className="w-4 h-4 text-[#3B281A]" />
            </button>
            <input
              type="month"
              value={month}
              onChange={e => e.target.value && setMonth(e.target.value)}
              className="bg-transparent px-2 py-1 text-xs font-bold text-[#2B1D13] focus:outline-none"
            />
            <button
              type="button"
              onClick={() => setMonth(m => shiftMonth(m, 1))}
              className="p-1.5 hover:bg-[#EFE6D8] rounded-r-lg cursor-pointer"
              title={t('Tháng sau', 'Next month')}
            >
              <ChevronRight className="w-4 h-4 text-[#3B281A]" />
            </button>
          </div>

          <select
            value={filterType}
            onChange={e => setFilterType(e.target.value as any)}
            className="px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white text-xs text-[#3B281A]"
          >
            <option value="ALL">{t('Tất cả mốc lịch', 'All Milestones')}</option>
            <option value="delivery">{t('Ngày giao hàng (Delivery)', 'Delivery Date')}</option>
            <option value="inspection">{t('Kiểm hàng QC (Inspection)', 'QC Inspection')}</option>
            <option value="po_created">{t('PO chưa hẹn lịch giao', 'Unscheduled POs')}</option>
          </select>

          <button
            type="button"
            onClick={() => load(true)}
            className="px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white hover:bg-[#FAF7F2] text-xs font-semibold text-[#3B281A] inline-flex items-center gap-1 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            {t('Làm mới', 'Refresh')}
          </button>

          {onCreateNewPo && (
            <button
              type="button"
              onClick={onCreateNewPo}
              className="px-3 py-1.5 rounded-lg bg-[#3B281A] hover:bg-[#2B1D13] text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              {t('Tạo PO mới', 'New PO')}
            </button>
          )}
        </div>
      </div>

      {/* KPI Strip */}
      {summary && (
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          <div className="bg-white rounded-xl border border-[#E6DDD1] p-3">
            <div className="text-[11px] text-[#7A6351]">{t('PO đang mở', 'Active POs')}</div>
            <div className="text-lg font-bold text-[#2B1D13]">{summary.total_active_pos}</div>
          </div>
          <div className="bg-white rounded-xl border border-[#E6DDD1] p-3">
            <div className="text-[11px] text-[#7A6351]">{t('Giao hàng trong tháng', 'Delivering This Month')}</div>
            <div className="text-lg font-bold text-emerald-700">{summary.delivering_this_month}</div>
          </div>
          <div className="bg-white rounded-xl border border-[#E6DDD1] p-3">
            <div className="text-[11px] text-[#7A6351]">{t('QC Final trong tháng', 'QC Final This Month')}</div>
            <div className="text-lg font-bold text-[#224B85]">{summary.inspecting_this_month}</div>
          </div>
          <div className="bg-white rounded-xl border border-[#E6DDD1] p-3">
            <div className="text-[11px] text-[#7A6351]">{t('Trễ lịch giao', 'Overdue Delivery')}</div>
            <div className={`text-lg font-bold ${summary.overdue_count > 0 ? 'text-red-600' : 'text-emerald-700'}`}>
              {summary.overdue_count}
            </div>
          </div>
          <div className="bg-white rounded-xl border border-[#E6DDD1] p-3 col-span-2 lg:col-span-1">
            <div className="text-[11px] text-[#7A6351]">{t('Chưa có ngày giao', 'Missing Delivery Date')}</div>
            <div className={`text-lg font-bold ${summary.unscheduled_count > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
              {summary.unscheduled_count}
            </div>
          </div>
        </div>
      )}

      {/* Monthly Calendar Grid */}
      <div className="bg-white rounded-2xl border border-[#E6DDD1] p-4 shadow-xs space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#6e5543]">
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded bg-emerald-500" />
              {t('Giao hàng PO (Delivery)', 'PO Delivery')}
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded bg-blue-500" />
              {t('QC Final Inspection', 'QC Final Inspection')}
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded bg-red-500" />
              {t('Trễ hạn (Overdue)', 'Overdue')}
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded bg-amber-400" />
              {t('PO mới chưa hẹn ngày giao', 'Unscheduled PO')}
            </span>
          </div>
          <span>{t('Click vào thẻ PO trên lịch để mở chi tiết đơn PO', 'Click a PO badge to open PO details')}</span>
        </div>

        <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-bold text-[#6e5543] bg-[#FAF7F2] py-1.5 rounded-lg border border-[#EFE7DC]">
          {['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'].map(d => (
            <div key={d}>{d}</div>
          ))}
        </div>

        <div className="grid grid-cols-7 gap-1">
          {calendarCells.map((cell, idx) => {
            const isToday = cell.date === data?.today;
            return (
              <div
                key={idx}
                className={`min-h-[92px] rounded-lg border p-1.5 flex flex-col gap-1 ${
                  cell.date
                    ? isToday
                      ? 'bg-[#FFFBF2] border-[#C97B35]'
                      : 'bg-white border-[#EFE7DC]'
                    : 'bg-[#FAF7F2]/50 border-transparent'
                }`}
              >
                {cell.dayNum !== null && (
                  <div className={`text-[11px] font-bold flex items-center justify-between ${isToday ? 'text-[#C97B35]' : 'text-[#5C4636]'}`}>
                    <span>{cell.dayNum}</span>
                    {isToday && <span className="text-[9px] px-1 rounded bg-[#C97B35] text-white">Hôm nay</span>}
                  </div>
                )}
                <div className="space-y-1 overflow-y-auto max-h-[82px]">
                  {cell.events.map(ev => {
                    const cls = ev.is_overdue
                      ? 'bg-red-50 border-red-300 text-red-900'
                      : ev.event_type === 'delivery'
                        ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                        : ev.event_type === 'inspection'
                          ? 'bg-blue-50 border-blue-300 text-blue-900'
                          : 'bg-amber-50 border-amber-300 text-amber-900';
                    return (
                      <button
                        key={ev.event_id}
                        type="button"
                        onClick={() => onOpenPo?.(ev.po_id)}
                        className={`w-full text-left px-1.5 py-1 rounded border text-[10px] leading-tight hover:opacity-90 cursor-pointer ${cls}`}
                        title={`${ev.po_no} · ${ev.supplier_name} · ${ev.label} (${fmtVnd(ev.total_after_vat)})`}
                      >
                        <div className="font-bold truncate flex items-center gap-1">
                          {ev.event_type === 'delivery' ? <Truck className="w-2.5 h-2.5 shrink-0" /> : ev.event_type === 'inspection' ? <ClipboardCheck className="w-2.5 h-2.5 shrink-0" /> : <Package className="w-2.5 h-2.5 shrink-0" />}
                          <span>{ev.po_no}</span>
                        </div>
                        <div className="truncate opacity-85">{ev.supplier_name} · K{ev.ship_to_warehouse}</div>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* PO Schedule Tracker List (Quick Edit Delivery Date without page reload) */}
      <div className="bg-white rounded-2xl border border-[#E6DDD1] p-4 shadow-xs space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold text-[#2B1D13]">
              {t('Danh sách Lịch giao từng PO đang mở', 'Active PO Delivery Schedule Tracker')}
            </h3>
            <p className="text-xs text-[#7A6351]">
              {t('Cập nhật nhanh ngày giao dự kiến, ngày kiểm QC Final & kho nhận (3001 / 9005 / 1001)', 'Quickly update expected delivery date, QC Final date & destination warehouse')}
            </p>
          </div>
        </div>

        {activePos.length === 0 ? (
          <div className="py-8 text-center text-xs text-[#8C7564] bg-[#FAF7F2] rounded-xl border border-dashed border-[#D6BCA5]">
            {t('Chưa có đơn PO nào đang mở. Tạo PO mới để lịch giao tự động xuất hiện tại đây.', 'No active POs yet. Create a PO to auto-populate the delivery calendar.')}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-[#FAF7F2] text-[#6e5543] text-left border-b border-[#E6DDD1]">
                  <th className="py-2 px-2.5 font-semibold">Số PO</th>
                  <th className="py-2 px-2.5 font-semibold">{t('Nhà cung cấp', 'Supplier')}</th>
                  <th className="py-2 px-2.5 font-semibold">{t('Kho nhận', 'Ship To')}</th>
                  <th className="py-2 px-2.5 font-semibold">{t('Ngày QC Final', 'QC Final Date')}</th>
                  <th className="py-2 px-2.5 font-semibold">{t('Ngày giao dự kiến', 'Delivery Schedule')}</th>
                  <th className="py-2 px-2.5 font-semibold text-right">{t('Giá trị PO', 'PO Value')}</th>
                  <th className="py-2 px-2.5 font-semibold">{t('Trạng thái', 'Status')}</th>
                  <th className="py-2 px-2.5 font-semibold text-right">{t('Thao tác', 'Action')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F2EAE0]">
                {activePos.map(po => (
                  <tr key={po.id} className="hover:bg-[#FCFBF8]">
                    <td className="py-2 px-2.5 font-bold text-[#224B85]">
                      <button type="button" onClick={() => onOpenPo?.(po.id)} className="hover:underline cursor-pointer">
                        {po.po_no}
                      </button>
                      <div className="text-[10px] text-[#8C7564] font-normal">{po.po_date}</div>
                    </td>
                    <td className="py-2 px-2.5 font-medium text-[#2B1D13]">{po.supplier_name}</td>
                    <td className="py-2 px-2.5 font-mono text-[11px]">{po.ship_to_warehouse || '—'}</td>
                    <td className="py-2 px-2.5">{po.final_inspection_date || <span className="text-[#8C7564]">—</span>}</td>
                    <td className="py-2 px-2.5">
                      {po.delivery_schedule ? (
                        <span className={`inline-flex items-center gap-1 font-semibold ${po.is_overdue ? 'text-red-600' : 'text-emerald-700'}`}>
                          {po.is_overdue && <AlertTriangle className="w-3.5 h-3.5" />}
                          {po.delivery_schedule}
                        </span>
                      ) : (
                        <span className="text-amber-700 font-medium">{t('Chưa hẹn lịch', 'Not scheduled')}</span>
                      )}
                    </td>
                    <td className="py-2 px-2.5 text-right font-semibold">{fmtVnd(po.total_after_vat)}</td>
                    <td className="py-2 px-2.5">
                      <span className="px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-[#FAF7F2] border border-[#E0D4C5] text-[#4E3828]">
                        {po.status}
                      </span>
                    </td>
                    <td className="py-2 px-2.5 text-right">
                      {canEdit && (
                        <button
                          type="button"
                          onClick={() => openScheduleModal(po)}
                          className="px-2 py-1 rounded-lg border border-[#D6BCA5] bg-white hover:bg-[#FAF7F2] text-[11px] font-semibold text-[#3B281A] inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Edit3 className="w-3 h-3" />
                          {t('Sửa lịch', 'Edit')}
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

      {/* Inline Quick Schedule Edit Modal */}
      {editPo && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <form
            onSubmit={saveSchedule}
            className="bg-white rounded-2xl border border-[#D6BCA5] shadow-xl max-w-md w-full p-5 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-[#EFE7DC] pb-2">
              <div>
                <h3 className="text-sm font-bold text-[#2B1D13]">
                  {t('Cập nhật Lịch giao PO:', 'Update PO Schedule:')} {editPo.po_no}
                </h3>
                <p className="text-xs text-[#7A6351]">{editPo.supplier_name}</p>
              </div>
              <button type="button" onClick={() => setEditPo(null)} className="p-1 rounded hover:bg-[#FAF7F2] cursor-pointer">
                <X className="w-4 h-4 text-[#6e5543]" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-[#3B281A] mb-1">
                  {t('Ngày giao hàng dự kiến (Delivery Schedule)', 'Expected Delivery Date')}
                </label>
                <input
                  type="date"
                  value={editForm.delivery_schedule}
                  onChange={e => setEditForm(f => ({ ...f, delivery_schedule: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-[#D6BCA5]"
                />
              </div>
              <div>
                <label className="block font-semibold text-[#3B281A] mb-1">
                  {t('Ngày kiểm hàng QC Final (Final Inspection)', 'QC Final Inspection Date')}
                </label>
                <input
                  type="date"
                  value={editForm.final_inspection_date}
                  onChange={e => setEditForm(f => ({ ...f, final_inspection_date: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-[#D6BCA5]"
                />
              </div>
              <div>
                <label className="block font-semibold text-[#3B281A] mb-1">
                  {t('Kho nhận hàng', 'Destination Warehouse')}
                </label>
                <select
                  value={editForm.ship_to_warehouse}
                  onChange={e => setEditForm(f => ({ ...f, ship_to_warehouse: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-[#D6BCA5] bg-white"
                >
                  <option value="9005">9005 — Kho DC Toàn Nhất</option>
                  <option value="3001">3001 — Store Parkson Q.1</option>
                  <option value="1001">1001 — Pop-up Aeon Mall Bình Tân</option>
                </select>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-[#EFE7DC]">
              <button
                type="button"
                onClick={() => setEditPo(null)}
                className="px-3 py-1.5 rounded-lg border border-[#D6BCA5] text-xs font-semibold text-[#5C4636] cursor-pointer"
              >
                {t('Hủy', 'Cancel')}
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-1.5 rounded-lg bg-[#2F6B4A] hover:bg-[#235238] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <Save className="w-3.5 h-3.5" />
                {saving ? t('Đang lưu...', 'Saving...') : t('Lưu lịch giao', 'Save Schedule')}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
