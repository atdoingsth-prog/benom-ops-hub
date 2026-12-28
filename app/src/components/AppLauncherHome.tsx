import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, X } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useI18n } from '../i18n';

export interface RibbonSubItem {
  id: string;
  labelVi: string;
  labelEn: string;
  icon: LucideIcon;
  toneClass: string;
  onSelect: () => void;
}

export interface LauncherBoxItem {
  id: string;
  labelVi: string;
  labelEn: string;
  subtitleVi?: string;
  subtitleEn?: string;
  icon: LucideIcon;
  toneClass: string;
  children?: RibbonSubItem[];
}

interface Props {
  items: LauncherBoxItem[];
  userName: string;
  onSelect: (id: string) => void;
}

function getVnTodayLabel(lang: string) {
  const now = new Date();
  const fmt = new Intl.DateTimeFormat(lang === 'en' ? 'en-US' : 'vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
  const parts = fmt.formatToParts(now);
  const weekday = parts.find(p => p.type === 'weekday')?.value || '';
  const day = parts.find(p => p.type === 'day')?.value || '';
  const month = parts.find(p => p.type === 'month')?.value || '';
  const year = parts.find(p => p.type === 'year')?.value || '';
  return `${weekday}, ${day}/${month}/${year}`;
}

export default function AppLauncherHome({ items, userName, onSelect }: Props) {
  const { lang, t } = useI18n();
  const [openRibbonId, setOpenRibbonId] = useState<string | null>(null);
  const closeTimerRef = useRef<number | null>(null);

  const todayLabel = useMemo(() => getVnTodayLabel(lang), [lang]);
  const activeRibbonItem = useMemo(
    () => items.find(i => i.id === openRibbonId && i.children && i.children.length > 0) || null,
    [items, openRibbonId]
  );

  const cancelCloseTimer = () => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  const scheduleClose = (delayMs = 260) => {
    cancelCloseTimer();
    closeTimerRef.current = window.setTimeout(() => {
      setOpenRibbonId(null);
      closeTimerRef.current = null;
    }, delayMs);
  };

  useEffect(() => {
    return () => cancelCloseTimer();
  }, []);

  useEffect(() => {
    if (!openRibbonId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        cancelCloseTimer();
        setOpenRibbonId(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [openRibbonId]);

  const handleTileHover = (item: LauncherBoxItem) => {
    cancelCloseTimer();
    if (item.children && item.children.length > 0) {
      setOpenRibbonId(item.id);
    } else {
      setOpenRibbonId(null);
    }
  };

  const handleTileClick = (item: LauncherBoxItem) => {
    cancelCloseTimer();
    if (item.children && item.children.length > 0) {
      // Touch / click fallback toggles the ribbon
      setOpenRibbonId(prev => (prev === item.id ? null : item.id));
    } else {
      setOpenRibbonId(null);
      onSelect(item.id);
    }
  };

  return (
    <div
      className="benom-warm-atmosphere relative min-h-[calc(100vh-52px)] w-full flex flex-col"
      onClick={() => {
        if (openRibbonId) {
          cancelCloseTimer();
          setOpenRibbonId(null);
        }
      }}
    >
      {/* Fixed-overlay Hover Top Icon Ribbon — zero layout shift when hovering across modules */}
      {activeRibbonItem && (
        <div
          key={activeRibbonItem.id}
          className="fixed top-[52px] left-0 right-0 z-20 bg-[#FFFDF9]/96 backdrop-blur-md border-b border-[#E6DDD1] shadow-[0_16px_38px_-14px_rgba(59,40,26,0.2)] animate-benom-ribbon"
          onMouseEnter={cancelCloseTimer}
          onMouseLeave={() => scheduleClose(220)}
          onClick={e => e.stopPropagation()}
        >
          <div className="max-w-[1200px] mx-auto px-4 sm:px-8 py-3.5">
            <div className="flex items-center justify-between mb-2.5">
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-extrabold uppercase tracking-wider text-[#3B281A]">
                  {lang === 'en' ? activeRibbonItem.labelEn : activeRibbonItem.labelVi}
                </span>
                <span className="text-[11px] text-[#C5B097]">•</span>
                <span className="text-[11px] text-[#8C7A6B]">
                  {t('Chọn nhanh phân hệ bên dưới', 'Select a workspace below')}
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  cancelCloseTimer();
                  setOpenRibbonId(null);
                }}
                className="p-1 rounded-lg text-[#8C7A6B] hover:text-[#3B281A] hover:bg-[#F3ECE1] transition-colors cursor-pointer"
                title={t('Đóng thanh chọn nhanh (Esc)', 'Close ribbon (Esc)')}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-wrap items-start gap-2 sm:gap-4">
              {activeRibbonItem.children!.map(sub => {
                const SubIcon = sub.icon;
                return (
                  <button
                    key={sub.id}
                    type="button"
                    onClick={() => {
                      cancelCloseTimer();
                      setOpenRibbonId(null);
                      sub.onSelect();
                    }}
                    className="group flex flex-col items-center text-center w-[96px] sm:w-[114px] py-2 px-2 rounded-2xl hover:bg-[#F8F4EC] border border-transparent hover:border-[#E6DDD1] transition-all duration-150 cursor-pointer"
                  >
                    <div
                      className={`w-11 h-11 rounded-2xl flex items-center justify-center transition-transform duration-150 group-hover:-translate-y-0.5 group-hover:shadow-sm ${sub.toneClass}`}
                    >
                      <SubIcon className="w-5 h-5" strokeWidth={1.9} />
                    </div>
                    <span className="mt-2 text-[11px] sm:text-xs font-bold text-[#3B281A] leading-tight line-clamp-2 group-hover:text-[#563C28]">
                      {lang === 'en' ? sub.labelEn : sub.labelVi}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Center Floating Dock */}
      <div className="flex-1 flex flex-col items-center justify-center px-4 sm:px-6 py-10 sm:py-14">
        <div className="w-full max-w-[1240px] flex flex-col items-center">
          {/* Calm Minimal Greeting */}
          <div
            className={`text-center mb-9 sm:mb-12 space-y-1.5 transition-opacity duration-200 ${
              activeRibbonItem ? 'opacity-40' : 'opacity-100'
            }`}
          >
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#FFFDF9]/80 border border-[#E6DDD1] text-[11px] font-semibold text-[#7A6656] mb-1">
              <span>{todayLabel}</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-[#3B281A]">
              {t(`Xin chào, ${userName}`, `Welcome back, ${userName}`)}
            </h1>
            <p className="text-xs sm:text-sm text-[#8C7A6B]">
              {t(
                'Rê chuột vào phòng ban để hiện nhanh các phân hệ con hoặc nhấn Ctrl+K để tìm kiếm.',
                'Hover a department to reveal its workspaces or press Ctrl+K to jump anywhere.'
              )}
            </p>
          </div>

          {/* Floating Squircle Tiles — balanced single-row desktop dock (7 modules) & centered wrap on tablet/mobile */}
          <div
            className="flex flex-wrap items-stretch justify-center gap-3.5 sm:gap-4 w-full"
            onMouseLeave={() => {
              if (openRibbonId) scheduleClose(280);
            }}
          >
            {items.map(item => {
              const Icon = item.icon;
              const isExpanded = openRibbonId === item.id;
              const isDimmed = Boolean(activeRibbonItem && !isExpanded);
              const hasRibbon = Boolean(item.children && item.children.length > 0);
              return (
                <button
                  key={item.id}
                  type="button"
                  onMouseEnter={() => handleTileHover(item)}
                  onClick={e => {
                    e.stopPropagation();
                    handleTileClick(item);
                  }}
                  title={lang === 'en' ? item.subtitleEn : item.subtitleVi}
                  className={`group relative w-[144px] sm:w-[154px] aspect-square bg-[#FFFDF9] rounded-[26px] border flex flex-col items-center justify-center p-4 text-center transition-all duration-200 cursor-pointer focus:outline-none ${
                    isExpanded
                      ? 'border-[#3B281A] ring-4 ring-[#3B281A]/10 shadow-[0_18px_36px_-12px_rgba(59,40,26,0.24)] -translate-y-1.5 opacity-100'
                      : isDimmed
                        ? 'border-[#E6DDD1] opacity-55 scale-[0.98] hover:opacity-100'
                        : 'border-[#E6DDD1] shadow-[0_10px_26px_-12px_rgba(59,40,26,0.14)] hover:border-[#C9B39B] hover:-translate-y-1.5 hover:shadow-[0_20px_36px_-14px_rgba(59,40,26,0.22)] active:scale-[0.98]'
                  }`}
                >
                  <div
                    className={`w-[62px] h-[62px] rounded-2xl flex items-center justify-center transition-transform duration-200 group-hover:scale-105 ${item.toneClass}`}
                  >
                    <Icon className="w-7 h-7" strokeWidth={1.85} />
                  </div>

                  <span className="mt-3.5 text-[13px] font-bold text-[#3B281A] leading-tight group-hover:text-[#563C28]">
                    {lang === 'en' ? item.labelEn : item.labelVi}
                  </span>

                  {hasRibbon && (
                    <span
                      className={`mt-1 inline-flex items-center gap-0.5 text-[10px] font-semibold transition-colors ${
                        isExpanded ? 'text-[#3B281A]' : 'text-[#9C8B7A] group-hover:text-[#563C28]'
                      }`}
                    >
                      <span>{item.children!.length} {t('mục', 'apps')}</span>
                      <ChevronDown className={`w-3 h-3 transition-transform ${isExpanded ? 'rotate-180' : ''}`} />
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
