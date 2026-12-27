import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Calendar, ChevronLeft, ChevronRight, X } from 'lucide-react';
import { useI18n } from '../i18n';

interface Props {
  fromDate: string;
  toDate: string;
  onChange: (from: string, to: string) => void;
  placeholderVi?: string;
  placeholderEn?: string;
}

const MONTHS_VI = ['Tháng 1', 'Tháng 2', 'Tháng 3', 'Tháng 4', 'Tháng 5', 'Tháng 6', 'Tháng 7', 'Tháng 8', 'Tháng 9', 'Tháng 10', 'Tháng 11', 'Tháng 12'];
const MONTHS_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WD_VI = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];
const WD_EN = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];

function getVnToday(): string {
  return new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
}

function fmtDisplay(iso: string, lang: 'vi' | 'en'): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return '';
  const [y, m, d] = iso.split('-');
  return lang === 'en' ? `${y}-${m}-${d}` : `${d}/${m}/${y}`;
}

export default function DateRangePicker({
  fromDate,
  toDate,
  onChange,
  placeholderVi = 'Chọn ngày / khoảng ngày',
  placeholderEn = 'Select date / range',
}: Props) {
  const { lang, t } = useI18n();
  const [open, setOpen] = useState(false);
  const [pickingEnd, setPickingEnd] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  const today = useMemo(getVnToday, []);
  const anchorIso = fromDate || toDate || today;
  const [viewYear, setViewYear] = useState<number>(() => Number(anchorIso.slice(0, 4)) || 2026);
  const [viewMonth, setViewMonth] = useState<number>(() => Number(anchorIso.slice(5, 7)) || 12);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
        setPickingEnd(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [open]);

  const cells = useMemo(() => {
    const first = new Date(Date.UTC(viewYear, viewMonth - 1, 1));
    const daysInMonth = new Date(Date.UTC(viewYear, viewMonth, 0)).getUTCDate();
    const offset = (first.getUTCDay() + 6) % 7;
    const out: Array<{ iso: string | null; day: number | null }> = [];
    for (let i = 0; i < offset; i++) out.push({ iso: null, day: null });
    for (let d = 1; d <= daysInMonth; d++) {
      out.push({
        iso: `${viewYear}-${String(viewMonth).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
        day: d,
      });
    }
    while (out.length % 7 !== 0) out.push({ iso: null, day: null });
    return out;
  }, [viewYear, viewMonth]);

  const stepMonth = (delta: number) => {
    const d = new Date(Date.UTC(viewYear, viewMonth - 1 + delta, 1));
    setViewYear(d.getUTCFullYear());
    setViewMonth(d.getUTCMonth() + 1);
  };

  const handleDayClick = (iso: string) => {
    if (!pickingEnd || !fromDate) {
      // First click sets a single-day selection immediately & waits for optional 2nd click
      onChange(iso, iso);
      setPickingEnd(true);
    } else {
      if (iso < fromDate) onChange(iso, fromDate);
      else onChange(fromDate, iso);
      setPickingEnd(false);
      setOpen(false);
    }
  };

  const applyPreset = (type: 'today' | 'last7' | 'thisMonth' | 'lastMonth') => {
    const [y, m, d] = today.split('-').map(Number);
    if (type === 'today') {
      onChange(today, today);
    } else if (type === 'last7') {
      const start = new Date(Date.UTC(y, m - 1, d - 6)).toISOString().slice(0, 10);
      onChange(start, today);
    } else if (type === 'thisMonth') {
      const start = `${y}-${String(m).padStart(2, '0')}-01`;
      onChange(start, today);
    } else {
      const prevFirst = new Date(Date.UTC(y, m - 2, 1));
      const prevLast = new Date(Date.UTC(y, m - 1, 0));
      onChange(prevFirst.toISOString().slice(0, 10), prevLast.toISOString().slice(0, 10));
    }
    setPickingEnd(false);
    setOpen(false);
  };

  const effFrom = fromDate || toDate;
  const effTo = toDate || fromDate;
  const hasVal = Boolean(effFrom);
  const labelText = hasVal
    ? (effFrom === effTo ? fmtDisplay(effFrom, lang) : `${fmtDisplay(effFrom, lang)} → ${fmtDisplay(effTo, lang)}`)
    : t(placeholderVi, placeholderEn);

  const months = lang === 'en' ? MONTHS_EN : MONTHS_VI;
  const weekdays = lang === 'en' ? WD_EN : WD_VI;

  return (
    <div ref={wrapRef} className="relative inline-flex items-center">
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs transition cursor-pointer ${
          hasVal
            ? 'bg-[#FFFDF9] border-[#3B281A] text-[#3B281A] font-bold'
            : 'bg-[#FAF7F2] border-[#DCCBB6] text-[#6E5543] font-semibold hover:bg-[#F3ECE1]'
        }`}
      >
        <Calendar className="w-3.5 h-3.5 text-[#6E5543]" />
        <span>{labelText}</span>
      </button>

      {hasVal && (
        <button
          type="button"
          onClick={() => { onChange('', ''); setPickingEnd(false); }}
          className="ml-1 p-1 rounded-md hover:bg-[#EFE7DC] text-[#6E5543] cursor-pointer"
          title={t('Xóa lọc ngày', 'Clear date range')}
        >
          <X className="w-3.5 h-3.5" />
        </button>
      )}

      {open && (
        <div className="absolute left-0 top-full mt-1.5 z-50 w-[280px] bg-[#FFFDF9] border border-[#D6BCA5] rounded-2xl shadow-2xl p-3 space-y-2.5 text-xs">
          {/* Month / Year Navigation */}
          <div className="flex items-center justify-between gap-1">
            <button type="button" onClick={() => stepMonth(-1)} className="p-1 rounded-lg hover:bg-[#F3ECE1] cursor-pointer">
              <ChevronLeft className="w-4 h-4 text-[#3B281A]" />
            </button>
            <div className="flex items-center gap-1">
              <select
                value={viewMonth}
                onChange={e => setViewMonth(Number(e.target.value))}
                className="bg-transparent font-bold text-[#3B281A] text-xs cursor-pointer focus:outline-none"
              >
                {months.map((lbl, idx) => (
                  <option key={idx + 1} value={idx + 1}>{lbl}</option>
                ))}
              </select>
              <select
                value={viewYear}
                onChange={e => setViewYear(Number(e.target.value))}
                className="bg-transparent font-bold text-[#3B281A] text-xs cursor-pointer focus:outline-none"
              >
                {[2025, 2026, 2027, 2028].map(y => (
                  <option key={y} value={y}>{y}</option>
                ))}
              </select>
            </div>
            <button type="button" onClick={() => stepMonth(1)} className="p-1 rounded-lg hover:bg-[#F3ECE1] cursor-pointer">
              <ChevronRight className="w-4 h-4 text-[#3B281A]" />
            </button>
          </div>

          {/* Hint */}
          <div className="text-[10px] text-center text-[#7A6351]">
            {pickingEnd
              ? t('Click ngày kết thúc (hoặc giữ nguyên 1 ngày)', 'Click end date (or close for 1 day)')
              : t('Click 1 ngày để xem trong ngày, click thêm để chọn khoảng', 'Click 1 date for single day, click 2nd for range')}
          </div>

          {/* Weekday Headers */}
          <div className="grid grid-cols-7 gap-0.5 text-center text-[10px] font-bold text-[#7A6351]">
            {weekdays.map(w => <div key={w} className="py-0.5">{w}</div>)}
          </div>

          {/* Day Cells */}
          <div className="grid grid-cols-7 gap-0.5 text-center">
            {cells.map((c, idx) => {
              if (!c.iso) return <div key={idx} />;
              const isStart = c.iso === effFrom;
              const isEnd = c.iso === effTo;
              const inRange = Boolean(effFrom && effTo && c.iso > effFrom && c.iso < effTo);
              const isToday = c.iso === today;
              return (
                <button
                  key={c.iso}
                  type="button"
                  onClick={() => handleDayClick(c.iso!)}
                  className={`py-1.5 rounded-lg text-[11px] font-semibold transition cursor-pointer ${
                    isStart || isEnd
                      ? 'bg-[#3B281A] text-white font-bold'
                      : inRange
                        ? 'bg-[#EFE7DC] text-[#3B281A]'
                        : isToday
                          ? 'border border-[#C97B35] text-[#C97B35] hover:bg-[#FAF7F2]'
                          : 'text-[#3B281A] hover:bg-[#F3ECE1]'
                  }`}
                >
                  {c.day}
                </button>
              );
            })}
          </div>

          {/* Quick Presets + Clear */}
          <div className="pt-2 border-t border-[#EFE7DC] flex flex-wrap items-center justify-between gap-1">
            <div className="flex flex-wrap gap-1">
              <button type="button" onClick={() => applyPreset('today')} className="px-2 py-0.5 rounded bg-[#F8F4EC] hover:bg-[#EFE7DC] text-[10px] font-semibold text-[#3B281A] cursor-pointer">
                {t('Hôm nay', 'Today')}
              </button>
              <button type="button" onClick={() => applyPreset('last7')} className="px-2 py-0.5 rounded bg-[#F8F4EC] hover:bg-[#EFE7DC] text-[10px] font-semibold text-[#3B281A] cursor-pointer">
                {t('7 ngày', 'Last 7d')}
              </button>
              <button type="button" onClick={() => applyPreset('thisMonth')} className="px-2 py-0.5 rounded bg-[#F8F4EC] hover:bg-[#EFE7DC] text-[10px] font-semibold text-[#3B281A] cursor-pointer">
                {t('Tháng này', 'This Month')}
              </button>
              <button type="button" onClick={() => applyPreset('lastMonth')} className="px-2 py-0.5 rounded bg-[#F8F4EC] hover:bg-[#EFE7DC] text-[10px] font-semibold text-[#3B281A] cursor-pointer">
                {t('Tháng trước', 'Last Month')}
              </button>
            </div>
            <button
              type="button"
              onClick={() => { onChange('', ''); setPickingEnd(false); setOpen(false); }}
              className="text-[10px] font-bold text-rose-700 hover:underline cursor-pointer"
            >
              {t('Xóa', 'Clear')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
