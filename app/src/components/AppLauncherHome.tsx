import React from 'react';
import type { LucideIcon } from 'lucide-react';
import { useI18n } from '../i18n';

export interface LauncherBoxItem {
  id: string;
  labelVi: string;
  labelEn: string;
  subtitleVi?: string;
  subtitleEn?: string;
  badge?: string;
  isStandalone?: boolean;
  icon: LucideIcon;
  gradient: string;
  iconColor?: string;
}

interface Props {
  items: LauncherBoxItem[];
  userName: string;
  onSelect: (id: string) => void;
}

export default function AppLauncherHome({ items, userName, onSelect }: Props) {
  const { lang, t } = useI18n();

  const dashboardItem = items.find(i => i.isStandalone);
  const deptItems = items.filter(i => !i.isStandalone);

  const renderTile = (item: LauncherBoxItem) => {
    const Icon = item.icon;
    return (
      <button
        key={item.id}
        type="button"
        onClick={() => onSelect(item.id)}
        className="group flex flex-col items-center text-center focus:outline-none cursor-pointer relative"
      >
        <div
          className={`w-[82px] h-[82px] sm:w-[92px] sm:h-[92px] rounded-[22px] sm:rounded-[24px] flex items-center justify-center shadow-[0_12px_26px_-8px_rgba(59,40,26,0.34)] border border-white/40 transition-all duration-200 group-hover:-translate-y-1.5 group-hover:shadow-[0_20px_34px_-10px_rgba(59,40,26,0.42)] group-active:scale-95 ${item.gradient}`}
        >
          <Icon className={`w-9 h-9 sm:w-10 sm:h-10 drop-shadow-sm ${item.iconColor || 'text-white'}`} strokeWidth={1.9} />
        </div>
        <span className="mt-3 text-xs sm:text-sm font-extrabold text-[#3B281A] leading-snug group-hover:text-[#224B85] transition-colors">
          {lang === 'en' ? item.labelEn : item.labelVi}
        </span>
        {(item.subtitleVi || item.subtitleEn) && (
          <span className="mt-0.5 text-[11px] text-[#8C7A6B] leading-tight line-clamp-2 max-w-[140px]">
            {lang === 'en' ? item.subtitleEn : item.subtitleVi}
          </span>
        )}
      </button>
    );
  };

  return (
    <div className="max-w-5xl mx-auto py-8 sm:py-14 space-y-8">
      {/* Greeting */}
      <div className="space-y-1">
        <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-[#3B281A]">
          {t(`Xin chào, ${userName}`, `Welcome, ${userName}`)}
        </h1>
        <p className="text-xs sm:text-sm text-[#7A6656]">
          {t(
            'Chọn Dashboard tổng quan hoặc phòng ban bên dưới để mở các phân hệ tương ứng.',
            'Select Executive Dashboard or a department below to open its modules.'
          )}
        </p>
      </div>

      {/* Unified Horizontal Box Bar: Dashboard (Standalone #1) + Department Boxes */}
      <section className="bg-[#FFFDF9] border border-[#E6DAC8] rounded-3xl px-6 py-8 sm:px-10 sm:py-10 shadow-sm space-y-6">
        <div className="flex items-center justify-between border-b border-[#EFE6D8] pb-3">
          <h2 className="text-sm font-bold text-[#6A5646] tracking-wide">
            benom hub 2.0
          </h2>
          <span className="text-[11px] font-mono text-[#9C8B7A]">
            {dashboardItem ? 'Dashboard + ' : ''}{deptItems.length} {t('phòng ban', 'departments')}
          </span>
        </div>

        <div className="flex flex-wrap items-start justify-center sm:justify-start gap-6 sm:gap-9">
          {dashboardItem && (
            <>
              {renderTile(dashboardItem)}
              {deptItems.length > 0 && (
                <div className="hidden sm:block self-stretch w-px bg-[#E6DAC8] my-2" aria-hidden="true" />
              )}
            </>
          )}
          {deptItems.map(renderTile)}
        </div>
      </section>
    </div>
  );
}
