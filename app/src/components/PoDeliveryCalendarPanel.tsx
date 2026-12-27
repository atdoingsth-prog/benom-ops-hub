import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle, Calendar, CheckCircle2, ChevronLeft, ChevronRight,
  ClipboardCheck, Edit3, FlaskConical, Package, Plus, RefreshCw, Save, Truck, X,
} from 'lucide-react';
import { apiGet, apiSend, AuthUser, canDo, fmtVnd } from '../api';
import { useI18n } from '../i18n';

interface CalendarEvent {
  event_id: string;
  po_id: number;
  po_no: string;
  po_cloud_no?: string;
  is_sample?: number;
  event_type: 'delivery' | 'delivered' | 'inspection' | 'po_created';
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
  po_cloud_no?: string;
  purchase_slip_no?: string;
  is_sample?: number;
  po_date: string;
  po_category: string;
  supplier_name: string;
  ship_to_warehouse: string;
  delivery_schedule: string;
  requested_delivery_date?: string;
  confirmed_delivery_date?: string;
  actual_delivery_date?: string;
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
  all_events?: CalendarEvent[];
  month_events: CalendarEvent[];
  all_pos: CalendarPoRow[];
}

interface Props {
  user: AuthUser;
  onToast: (msg: string, tone?: 'ok' | 'err') => void;
  onOpenPo?: (poId: number) => void;
  onCreateNewPo?: () => void;
}

type ViewMode = 'day' | 'week' | 'month';

function getTodayIso(): string {
  return new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
}

function shiftIsoDate(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

function shiftMonth(ym: string, delta: number): string {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

function getWeekDates(anchorIso: string): string[] {
  const [y, m, d] = anchorIso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const mondayOffset = (dt.getUTCDay() + 6) % 7;
  const mon = new Date(Date.UTC(y, m - 1, d - mondayOffset));
  const out: string[] = [];
  for (let i = 0; i < 7; i++) {
    const cur = new Date(mon.getTime() + i * 86400000);
    out.push(cur.toISOString().slice(0, 10));
  }
  return out;
}

const WEEKDAYS_VI = ['Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7', 'Chủ nhật'];
const WEEKDAYS_EN = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MONTHS_VI = ['Tháng 1', 'Tháng 2', 'Tháng 3', 'Tháng 4', 'Tháng 5', 'Tháng 6', 'Tháng 7', 'Tháng 8', 'Tháng 9', 'Tháng 10', 'Tháng 11', 'Tháng 12'];
const MONTHS_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export default function PoDeliveryCalendarPanel({ user, onToast, onOpenPo, onCreateNewPo }: Props) {
  const { lang, t } = useI18n();
  const WEEKDAYS = lang === 'en' ? WEEKDAYS_EN : WEEKDAYS_VI;
  const MONTHS = lang === 'en' ? MONTHS_EN : MONTHS_VI;
  const canEdit = canDo(user, 'merchandise.orders', 'update') || canDo(user, 'merchandise', 'update');

  const [viewMode, setViewMode] = useState<ViewMode>('month');
  const [selectedDate, setSelectedDate] = useState<string>(getTodayIso);
  const [selectedDayFilter, setSelectedDayFilter] = useState<string | null>(null);
  const [month, setMonth] = useState<string>(() => getTodayIso().slice(0, 7));
  const [data, setData] = useState<CalendarResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [filterType, setFilterType] = useState<'ALL' | 'delivery' | 'delivered' | 'inspection' | 'po_created'>('ALL');
  const [editPo, setEditPo] = useState<CalendarPoRow | null>(null);
  const [editForm, setEditForm] = useState({
    delivery_schedule: '',
    actual_delivery_date: '',
    final_inspection_date: '',
    ship_to_warehouse: '3001',
    po_cloud_no: '',
    purchase_slip_no: '',
  });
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

  // Keep month synced when navigating day/week across month boundaries
  useEffect(() => {
    const ym = selectedDate.slice(0, 7);
    if (ym && ym !== month) setMonth(ym);
  }, [selectedDate]);

  const allEvents = useMemo(() => {
    const src = data?.all_events || data?.month_events || [];
    if (filterType === 'ALL') return src;
    return src.filter(ev => ev.event_type === filterType);
  }, [data?.all_events, data?.month_events, filterType]);

  const eventsByDate = useMemo(() => {
    const map = new Map<string, CalendarEvent[]>();
    for (const ev of allEvents) {
      const list = map.get(ev.date) || [];
      list.push(ev);
      map.set(ev.date, list);
    }
    return map;
  }, [allEvents]);

  const weekDates = useMemo(() => getWeekDates(selectedDate), [selectedDate]);

  const calendarCells = useMemo(() => {
    const [y, m] = month.split('-').map(Number);
    const firstDay = new Date(Date.UTC(y, m - 1, 1));
    const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const startOffset = (firstDay.getUTCDay() + 6) % 7;

    const cells: Array<{ date: string | null; dayNum: number | null; events: CalendarEvent[] }> = [];
    for (let i = 0; i < startOffset; i++) cells.push({ date: null, dayNum: null, events: [] });
    for (let d = 1; d <= daysInMonth; d++) {
      const iso = `${month}-${String(d).padStart(2, '0')}`;
      cells.push({ date: iso, dayNum: d, events: eventsByDate.get(iso) || [] });
    }
    while (cells.length % 7 !== 0) cells.push({ date: null, dayNum: null, events: [] });
    return cells;
  }, [month, eventsByDate]);

  // Contextual filtered PO list matching clicked Day / Week / Month
  const scopedPos = useMemo(() => {
    const all = data?.all_pos || [];
    if (viewMode === 'day') {
      return all.filter(po =>
        po.parsed_delivery_date === selectedDate ||
        po.actual_delivery_date === selectedDate ||
        po.parsed_inspection_date === selectedDate ||
        po.po_date === selectedDate
      );
    }
    if (viewMode === 'week') {
      if (selectedDayFilter) {
        return all.filter(po =>
          po.parsed_delivery_date === selectedDayFilter ||
          po.actual_delivery_date === selectedDayFilter ||
          po.parsed_inspection_date === selectedDayFilter
        );
      }
      const set = new Set(weekDates);
      return all.filter(po =>
        set.has(po.parsed_delivery_date) ||
        set.has(po.actual_delivery_date || '') ||
        set.has(po.parsed_inspection_date)
      );
    }
    // Month view
    if (selectedDayFilter) {
      return all.filter(po =>
        po.parsed_delivery_date === selectedDayFilter ||
        po.actual_delivery_date === selectedDayFilter ||
        po.parsed_inspection_date === selectedDayFilter
      );
    }
    const inMonth = all.filter(po =>
      (po.parsed_delivery_date || '').startsWith(month) ||
      (po.actual_delivery_date || '').startsWith(month) ||
      (po.parsed_inspection_date || '').startsWith(month)
    );
    return inMonth.length > 0 ? inMonth : all.filter(p => !['Completed'].includes(p.status));
  }, [data?.all_pos, viewMode, selectedDate, selectedDayFilter, weekDates, month]);

  const openScheduleModal = (po: CalendarPoRow) => {
    setEditPo(po);
    setEditForm({
      delivery_schedule: po.confirmed_delivery_date || po.parsed_delivery_date || po.delivery_schedule || '',
      actual_delivery_date: po.actual_delivery_date || '',
      final_inspection_date: po.parsed_inspection_date || po.final_inspection_date || '',
      ship_to_warehouse: po.ship_to_warehouse || '3001',
      po_cloud_no: po.po_cloud_no || '',
      purchase_slip_no: po.purchase_slip_no || '',
    });
  };

  const saveSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editPo) return;
    setSaving(true);
    try {
      await apiSend(`/api/purchase-orders/${editPo.id}/schedule`, 'PUT', editForm);
      onToast(t(`Đã cập nhật lịch giao & PO Cloud cho ${editPo.po_no}!`, `Updated schedule & Cloud PO for ${editPo.po_no}!`));
      setEditPo(null);
      await load(true);
    } catch (err: any) {
      onToast(err.message, 'err');
    } finally {
      setSaving(false);
    }
  };

  const stepPeriod = (delta: number) => {
    setSelectedDayFilter(null);
    if (viewMode === 'day') setSelectedDate(d => shiftIsoDate(d, delta));
    else if (viewMode === 'week') setSelectedDate(d => shiftIsoDate(d, delta * 7));
    else setMonth(m => shiftMonth(m, delta));
  };

  const scopeTitle = useMemo(() => {
    if (viewMode === 'day') return t(`Đơn PO giao / nhận trong ngày ${selectedDate}`, `POs scheduled on ${selectedDate}`);
    if (viewMode === 'week') {
      return selectedDayFilter
        ? t(`Đơn PO ngày ${selectedDayFilter} (Tuần ${weekDates[0]} → ${weekDates[6]})`, `POs on ${selectedDayFilter}`)
        : t(`Đơn PO dự kiến giao / nhận trong tuần ${weekDates[0]} → ${weekDates[6]}`, `POs in week ${weekDates[0]} → ${weekDates[6]}`);
    }
    return selectedDayFilter
      ? t(`Đơn PO giao / nhận ngày ${selectedDayFilter}`, `POs on ${selectedDayFilter}`)
      : t(`Đơn PO dự kiến giao / nhận trong tháng ${month}`, `POs in month ${month}`);
  }, [viewMode, selectedDate, selectedDayFilter, weekDates, month, t]);

  const summary = data?.summary;

  const renderEventPill = (ev: CalendarEvent) => {
    const cls = ev.is_overdue
      ? 'bg-red-50 border-red-300 text-red-900'
      : ev.event_type === 'delivered'
        ? 'bg-teal-50 border-teal-300 text-teal-900'
        : ev.event_type === 'delivery'
          ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
          : ev.event_type === 'inspection'
            ? 'bg-blue-50 border-blue-300 text-blue-900'
            : 'bg-amber-50 border-amber-300 text-amber-900';
    return (
      <button
        key={ev.event_id}
        type="button"
        onClick={e => { e.stopPropagation(); onOpenPo?.(ev.po_id); }}
        className={`w-full text-left px-1.5 py-1 rounded border text-[10px] leading-tight hover:opacity-90 cursor-pointer ${cls}`}
        title={`${ev.po_no} · ${ev.supplier_name} · ${ev.label} (${fmtVnd(ev.total_after_vat)})`}
      >
        <div className="font-bold truncate flex items-center gap-1">
          {ev.event_type === 'delivered' ? <CheckCircle2 className="w-2.5 h-2.5 shrink-0" /> : ev.event_type === 'delivery' ? <Truck className="w-2.5 h-2.5 shrink-0" /> : ev.event_type === 'inspection' ? <ClipboardCheck className="w-2.5 h-2.5 shrink-0" /> : <Package className="w-2.5 h-2.5 shrink-0" />}
          <span>{ev.po_no}</span>
          {Number(ev.is_sample) === 1 && <FlaskConical className="w-2.5 h-2.5 text-fuchsia-700 shrink-0" />}
        </div>
        <div className="truncate opacity-85">{ev.supplier_name} · K{ev.ship_to_warehouse}</div>
      </button>
    );
  };

  return (
    <div className="space-y-4">
      {/* Header + View Switcher (Day / Week / Month) */}
      <div className="bg-white rounded-2xl border border-[#E6DDD1] p-4 shadow-xs flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="w-10 h-10 rounded-2xl bg-[#E8EFF8] text-[#224B85] inline-flex items-center justify-center">
            <Calendar className="w-4 h-4" />
          </span>
          <div>
            <h2 className="text-base font-bold text-[#2B1D13]">
              {t('Lịch Giao Hàng PO (Delivery Calendar)', 'PO Delivery Calendar')}
            </h2>
            <p className="text-xs text-[#7A6351]">
              {t(
                'Click vào Ngày / Tuần / Tháng để xem danh sách PO dự kiến giao & thực nhận (bao gồm cả Đơn Hàng Mẫu)',
                'Click any Day / Week / Month to inspect expected & actual PO deliveries (including Sample POs)'
              )}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Day / Week / Month Switcher */}
          <div className="inline-flex rounded-lg bg-[#EFE7DC] p-0.5 text-xs">
            {([
              ['day', t('Ngày', 'Day')],
              ['week', t('Tuần', 'Week')],
              ['month', t('Tháng', 'Month')],
            ] as const).map(([m, lbl]) => (
              <button
                key={m}
                type="button"
                onClick={() => { setViewMode(m); setSelectedDayFilter(null); }}
                className={`px-2.5 py-1.5 rounded-md font-bold cursor-pointer ${viewMode === m ? 'bg-[#3B281A] text-white' : 'text-[#3B281A]'}`}
              >
                {lbl}
              </button>
            ))}
          </div>

          <div className="inline-flex items-center rounded-lg border border-[#D6BCA5] bg-[#FAF7F2]">
            <button type="button" onClick={() => stepPeriod(-1)} className="p-1.5 hover:bg-[#EFE6D8] rounded-l-lg cursor-pointer">
              <ChevronLeft className="w-4 h-4 text-[#3B281A]" />
            </button>
            {viewMode === 'month' ? (
              <div className="inline-flex items-center gap-1 px-1.5 py-0.5">
                <select
                  aria-label={t('Chọn tháng', 'Select Month')}
                  value={Number(month.split('-')[1]) || 1}
                  onChange={e => {
                    const y = month.split('-')[0] || '2026';
                    const m = String(Number(e.target.value)).padStart(2, '0');
                    setMonth(`${y}-${m}`);
                    setSelectedDayFilter(null);
                  }}
                  className="bg-transparent text-xs font-bold text-[#2B1D13] focus:outline-none cursor-pointer"
                >
                  {MONTHS.map((label, idx) => (
                    <option key={idx + 1} value={idx + 1}>{label}</option>
                  ))}
                </select>
                <select
                  aria-label={t('Chọn năm', 'Select Year')}
                  value={Number(month.split('-')[0]) || 2026}
                  onChange={e => {
                    const m = month.split('-')[1] || '01';
                    setMonth(`${e.target.value}-${m}`);
                    setSelectedDayFilter(null);
                  }}
                  className="bg-transparent text-xs font-bold text-[#2B1D13] focus:outline-none cursor-pointer"
                >
                  {[2025, 2026, 2027, 2028].map(y => (
                    <option key={y} value={y}>{y}</option>
                  ))}
                </select>
              </div>
            ) : (
              <input
                type="date"
                value={selectedDate}
                onChange={e => { if (e.target.value) { setSelectedDate(e.target.value); setSelectedDayFilter(null); } }}
                className="bg-transparent px-2 py-1 text-xs font-bold text-[#2B1D13] focus:outline-none"
              />
            )}
            <button type="button" onClick={() => stepPeriod(1)} className="p-1.5 hover:bg-[#EFE6D8] rounded-r-lg cursor-pointer">
              <ChevronRight className="w-4 h-4 text-[#3B281A]" />
            </button>
          </div>

          <select
            value={filterType}
            onChange={e => setFilterType(e.target.value as any)}
            className="px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white text-xs text-[#3B281A]"
          >
            <option value="ALL">{t('Tất cả mốc lịch', 'All Milestones')}</option>
            <option value="delivery">{t('Dự kiến giao (Expected)', 'Expected Delivery')}</option>
            <option value="delivered">{t('Đã nhận thực tế (Actual)', 'Actual Delivered')}</option>
            <option value="inspection">{t('Kiểm hàng QC (Inspection)', 'QC Inspection')}</option>
          </select>

          <button
            type="button"
            onClick={() => load(true)}
            className="px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white hover:bg-[#FAF7F2] text-xs font-semibold text-[#3B281A] inline-flex items-center gap-1 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>

          {onCreateNewPo && (
            <button
              type="button"
              onClick={onCreateNewPo}
              className="px-3 py-1.5 rounded-lg bg-[#3B281A] hover:bg-[#2B1D13] text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" /> {t('Tạo PO mới', 'New PO')}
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
            <div className={`text-lg font-bold ${summary.overdue_count > 0 ? 'text-red-600' : 'text-emerald-700'}`}>{summary.overdue_count}</div>
          </div>
          <div className="bg-white rounded-xl border border-[#E6DDD1] p-3 col-span-2 lg:col-span-1">
            <div className="text-[11px] text-[#7A6351]">{t('Chưa có ngày giao', 'Missing Delivery Date')}</div>
            <div className={`text-lg font-bold ${summary.unscheduled_count > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>{summary.unscheduled_count}</div>
          </div>
        </div>
      )}

      {/* Calendar Visual Grid (Month or Week) */}
      {viewMode === 'month' && (
        <div className="bg-white rounded-2xl border border-[#E6DDD1] p-4 shadow-xs space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#6e5543]">
            <div className="flex flex-wrap items-center gap-3">
              <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded bg-emerald-500" /> {t('Dự kiến giao', 'Expected')}</span>
              <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded bg-teal-500" /> {t('Đã nhận thực tế', 'Actual Delivered')}</span>
              <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded bg-blue-500" /> {t('QC Final', 'QC Final')}</span>
              <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded bg-red-500" /> {t('Trễ hạn', 'Overdue')}</span>
            </div>
            <span>{t('Click ô ngày để lọc danh sách PO bên dưới · Click thẻ PO để mở PO Detail', 'Click a day cell to filter POs below · Click a badge to open PO Detail')}</span>
          </div>

          <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-bold text-[#6e5543] bg-[#FAF7F2] py-1.5 rounded-lg border border-[#EFE7DC]">
            {WEEKDAYS.map(d => <div key={d}>{d}</div>)}
          </div>

          <div className="grid grid-cols-7 gap-1">
            {calendarCells.map((cell, idx) => {
              const isToday = cell.date === data?.today;
              const isSelected = Boolean(cell.date && selectedDayFilter === cell.date);
              return (
                <div
                  key={idx}
                  onClick={() => cell.date && setSelectedDayFilter(prev => prev === cell.date ? null : cell.date)}
                  className={`min-h-[88px] rounded-lg border p-1.5 flex flex-col gap-1 transition ${
                    cell.date
                      ? isSelected
                        ? 'bg-blue-50/70 border-[#224B85] ring-1 ring-[#224B85] cursor-pointer'
                        : isToday
                          ? 'bg-[#FFFBF2] border-[#C97B35] cursor-pointer'
                          : 'bg-white border-[#EFE7DC] hover:border-[#D6BCA5] cursor-pointer'
                      : 'bg-[#FAF7F2]/50 border-transparent'
                  }`}
                >
                  {cell.dayNum !== null && (
                    <div className={`text-[11px] font-bold flex items-center justify-between ${isSelected ? 'text-[#224B85]' : isToday ? 'text-[#C97B35]' : 'text-[#5C4636]'}`}>
                      <span>{cell.dayNum}</span>
                      {cell.events.length > 0 && (
                        <span className="text-[9px] px-1 rounded bg-[#EFE7DC] text-[#3B281A]">{cell.events.length}</span>
                      )}
                    </div>
                  )}
                  <div className="space-y-1 overflow-y-auto max-h-[78px]">
                    {cell.events.map(renderEventPill)}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {viewMode === 'week' && (
        <div className="bg-white rounded-2xl border border-[#E6DDD1] p-4 shadow-xs space-y-2">
          <div className="text-xs font-bold text-[#3B281A]">
            {t(`Tuần từ ${weekDates[0]} đến ${weekDates[6]}`, `Week ${weekDates[0]} → ${weekDates[6]}`)}
            <span className="font-normal text-[#7A6351] ml-2">{t('(Click cột ngày để lọc riêng ngày đó)', '(Click a day column to filter)')}</span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-7 gap-2">
            {weekDates.map((iso, i) => {
              const evs = eventsByDate.get(iso) || [];
              const isToday = iso === data?.today;
              const isSelected = selectedDayFilter === iso;
              return (
                <div
                  key={iso}
                  onClick={() => setSelectedDayFilter(prev => prev === iso ? null : iso)}
                  className={`min-h-[140px] rounded-xl border p-2 flex flex-col gap-1.5 cursor-pointer transition ${
                    isSelected
                      ? 'bg-blue-50/70 border-[#224B85] ring-1 ring-[#224B85]'
                      : isToday
                        ? 'bg-[#FFFBF2] border-[#C97B35]'
                        : 'bg-white border-[#EFE7DC] hover:border-[#D6BCA5]'
                  }`}
                >
                  <div className="flex items-center justify-between border-b border-[#EFE7DC] pb-1">
                    <span className="text-xs font-bold text-[#3B281A]">{WEEKDAYS[i]}</span>
                    <span className="text-[11px] font-mono text-[#6e5543]">{iso.slice(5)}</span>
                  </div>
                  <div className="space-y-1 flex-1">
                    {evs.length === 0 ? (
                      <div className="text-[10px] text-[#A08F80] italic pt-2 text-center">—</div>
                    ) : evs.map(renderEventPill)}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Scoped PO Delivery / Receipt List */}
      <div className="bg-white rounded-2xl border border-[#E6DDD1] p-4 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-[#2B1D13]">{scopeTitle} ({scopedPos.length} PO)</h3>
            <p className="text-xs text-[#7A6351]">
              {t('Cập nhật nhanh Ngày thực nhận (Actual Delivery), Mã PO Cloud & Purchase Slip No. (tự động đồng bộ sang Payment Tracking)', 'Quick-edit Actual Delivery Date, PO Cloud No. & Purchase Slip No. (auto-syncs with Payment Tracking)')}
            </p>
          </div>
          {selectedDayFilter && (
            <button
              type="button"
              onClick={() => setSelectedDayFilter(null)}
              className="px-2.5 py-1 rounded-lg bg-[#FAF7F2] border border-[#D6BCA5] text-xs font-semibold text-[#3B281A] hover:bg-[#EFE7DC] cursor-pointer"
            >
              {t('Xem cả kỳ', 'Show full period')} ×
            </button>
          )}
        </div>

        {scopedPos.length === 0 ? (
          <div className="py-8 text-center text-xs text-[#8C7564] bg-[#FAF7F2] rounded-xl border border-dashed border-[#D6BCA5]">
            {t('Không có đơn PO nào có lịch giao/nhận trong khung thời gian đang chọn.', 'No POs scheduled in this selected timeframe.')}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-[#FAF7F2] text-[#6e5543] text-left border-b border-[#E6DDD1]">
                  <th className="py-2 px-2.5 font-semibold">{t('PO Nội bộ / PO Cloud', 'BN PO / Cloud PO')}</th>
                  <th className="py-2 px-2.5 font-semibold">{t('Nhà cung cấp', 'Supplier')}</th>
                  <th className="py-2 px-2.5 font-semibold">{t('Kho', 'WH')}</th>
                  <th className="py-2 px-2.5 font-semibold">{t('Dự kiến giao', 'Confirmed Date')}</th>
                  <th className="py-2 px-2.5 font-semibold">{t('Thực nhận (Actual)', 'Actual Delivery')}</th>
                  <th className="py-2 px-2.5 font-semibold text-right">{t('Giá trị PO', 'PO Value')}</th>
                  <th className="py-2 px-2.5 font-semibold">{t('Trạng thái', 'Status')}</th>
                  <th className="py-2 px-2.5 font-semibold text-right">{t('Thao tác', 'Action')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F2EAE0]">
                {scopedPos.map(po => (
                  <tr key={po.id} className="hover:bg-[#FCFBF8]">
                    <td className="py-2 px-2.5">
                      <div className="flex items-center gap-1">
                        <button type="button" onClick={() => onOpenPo?.(po.id)} className="font-mono font-bold text-[#224B85] hover:underline cursor-pointer">
                          {po.po_no}
                        </button>
                        {Number(po.is_sample) === 1 && (
                          <span className="px-1.5 py-0.2 rounded bg-fuchsia-100 text-fuchsia-900 text-[9px] font-bold">SAMPLE</span>
                        )}
                      </div>
                      <div className="text-[10px] font-mono text-[#7A6351]">
                        {po.po_cloud_no ? `Cloud: ${po.po_cloud_no}` : po.po_date}
                      </div>
                    </td>
                    <td className="py-2 px-2.5 font-medium text-[#2B1D13]">{po.supplier_name}</td>
                    <td className="py-2 px-2.5 font-mono text-[11px]">{po.ship_to_warehouse || '—'}</td>
                    <td className="py-2 px-2.5 font-mono">
                      {po.confirmed_delivery_date || po.delivery_schedule ? (
                        <span className={`inline-flex items-center gap-1 font-semibold ${po.is_overdue ? 'text-red-600' : 'text-[#3B281A]'}`}>
                          {po.is_overdue && <AlertTriangle className="w-3.5 h-3.5" />}
                          {po.confirmed_delivery_date || po.delivery_schedule}
                        </span>
                      ) : (
                        <span className="text-amber-700 font-medium">{t('Chưa hẹn lịch', 'Not scheduled')}</span>
                      )}
                    </td>
                    <td className="py-2 px-2.5 font-mono">
                      {po.actual_delivery_date ? (
                        <span className="text-emerald-700 font-bold">✓ {po.actual_delivery_date}</span>
                      ) : (
                        <span className="text-[#A08F80]">—</span>
                      )}
                    </td>
                    <td className="py-2 px-2.5 text-right font-mono font-semibold">{fmtVnd(po.total_after_vat)}</td>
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
                          <Edit3 className="w-3 h-3" /> {t('Cập nhật', 'Update')}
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

      {/* Inline Quick Schedule & Cloud PO Update Modal */}
      {editPo && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <form
            onSubmit={saveSchedule}
            className="bg-white rounded-2xl border border-[#D6BCA5] shadow-xl max-w-md w-full p-5 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-[#EFE7DC] pb-2">
              <div>
                <h3 className="text-sm font-bold text-[#2B1D13]">
                  {t('Cập nhật Lịch giao & Mã Cloud:', 'Update Schedule & Cloud Refs:')} {editPo.po_no}
                </h3>
                <p className="text-xs text-[#7A6351]">{editPo.supplier_name}</p>
              </div>
              <button type="button" onClick={() => setEditPo(null)} className="p-1 rounded hover:bg-[#FAF7F2] cursor-pointer">
                <X className="w-4 h-4 text-[#6e5543]" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <label className="block">
                <span className="font-semibold text-[#3B281A]">{t('Ngày giao dự kiến', 'Confirmed Delivery')}</span>
                <input
                  type="date"
                  value={editForm.delivery_schedule}
                  onChange={e => setEditForm(f => ({ ...f, delivery_schedule: e.target.value }))}
                  className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5]"
                />
              </label>
              <label className="block">
                <span className="font-semibold text-emerald-800">{t('Ngày thực nhận (Actual)', 'Actual Delivery Date')}</span>
                <input
                  type="date"
                  value={editForm.actual_delivery_date}
                  onChange={e => setEditForm(f => ({ ...f, actual_delivery_date: e.target.value }))}
                  className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-emerald-400 bg-emerald-50/40 font-semibold"
                />
              </label>
              <label className="block">
                <span className="font-semibold text-[#224B85]">{t('Mã PO Cloud', 'PO Cloud No.')}</span>
                <input
                  value={editForm.po_cloud_no}
                  onChange={e => setEditForm(f => ({ ...f, po_cloud_no: e.target.value }))}
                  placeholder="202612..."
                  className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-blue-300 font-mono"
                />
              </label>
              <label className="block">
                <span className="font-semibold text-[#224B85]">{t('Purchase Slip No.', 'Purchase Slip No.')}</span>
                <input
                  value={editForm.purchase_slip_no}
                  onChange={e => setEditForm(f => ({ ...f, purchase_slip_no: e.target.value }))}
                  placeholder="202612..."
                  className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-blue-300 font-mono"
                />
              </label>
              <label className="block">
                <span className="font-semibold text-[#3B281A]">{t('Ngày QC Final', 'QC Final Date')}</span>
                <input
                  type="date"
                  value={editForm.final_inspection_date}
                  onChange={e => setEditForm(f => ({ ...f, final_inspection_date: e.target.value }))}
                  className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5]"
                />
              </label>
              <label className="block">
                <span className="font-semibold text-[#3B281A]">{t('Kho nhận hàng', 'Warehouse')}</span>
                <select
                  value={editForm.ship_to_warehouse}
                  onChange={e => setEditForm(f => ({ ...f, ship_to_warehouse: e.target.value }))}
                  className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white"
                >
                  <option value="9005">9005 — Kho DC Toàn Nhất</option>
                  <option value="3001">3001 — Store Parkson Q.1</option>
                  <option value="1001">1001 — Pop-up Aeon Mall Bình Tân</option>
                </select>
              </label>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-[#EFE7DC]">
              <button type="button" onClick={() => setEditPo(null)} className="px-3 py-1.5 rounded-lg border border-[#D6BCA5] text-xs font-semibold text-[#5C4636] cursor-pointer">
                {t('Hủy', 'Cancel')}
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-1.5 rounded-lg bg-[#2F6B4A] hover:bg-[#235238] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <Save className="w-3.5 h-3.5" />
                {saving ? t('Đang lưu...', 'Saving...') : t('Lưu cập nhật', 'Save Update')}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
