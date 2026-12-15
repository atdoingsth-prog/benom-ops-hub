import React from 'react';
import { ArrowLeft, ChevronRight } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useI18n } from '../i18n';

export interface SubModuleTile {
  id: string;
  labelVi: string;
  labelEn: string;
  descVi?: string;
  descEn?: string;
  badge?: string | number;
  icon: LucideIcon;
  gradient: string;
  iconColor?: string;
}

interface LauncherProps {
  title: string;
  subtitle?: string;
  tiles: SubModuleTile[];
  onSelect: (id: string) => void;
}

export default function SubModuleLauncher({ title, subtitle, tiles, onSelect }: LauncherProps) {
  const { lang } = useI18n();

  return (
    <div className="max-w-4xl mx-auto py-4 sm:py-8 space-y-7">
      <div className="space-y-1">
        <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-[#3B281A]">{title}</h1>
        {subtitle && <p className="text-xs sm:text-sm text-[#7A6656]">{subtitle}</p>}
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-5 sm:gap-6">
        {tiles.map(tile => {
          const Icon = tile.icon;
          return (
            <button
              key={tile.id}
              type="button"
              onClick={() => onSelect(tile.id)}
              className="group bg-[#FFFDF9] border border-[#E6DAC8] hover:border-[#C5B097] rounded-3xl p-5 flex flex-col items-center text-center shadow-sm hover:shadow-lg hover:-translate-y-1 transition-all duration-200 cursor-pointer relative"
            >
              {tile.badge !== undefined && tile.badge !== '' && (
                <span className="absolute top-3 right-3 px-2 py-0.5 rounded-full bg-[#3B281A] text-[#FBF7F0] text-[10px] font-bold font-mono">
                  {tile.badge}
                </span>
              )}
              <div
                className={`w-[70px] h-[70px] sm:w-[76px] sm:h-[76px] rounded-[20px] flex items-center justify-center shadow-[0_10px_22px_-8px_rgba(59,40,26,0.28)] border border-white/40 transition-transform duration-200 group-hover:scale-105 ${tile.gradient}`}
              >
                <Icon className={`w-8 h-8 sm:w-9 sm:h-9 drop-shadow-sm ${tile.iconColor || 'text-white'}`} strokeWidth={1.9} />
              </div>
              <div className="mt-3.5 text-sm font-extrabold text-[#3B281A] group-hover:text-[#224B85] transition-colors leading-snug">
                {lang === 'en' ? tile.labelEn : tile.labelVi}
              </div>
              {(tile.descVi || tile.descEn) && (
                <div className="mt-1 text-[11px] text-[#7A6656] leading-relaxed line-clamp-2">
                  {lang === 'en' ? tile.descEn : tile.descVi}
                </div>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

interface BackBarProps {
  moduleLabel: string;
  currentLabel: string;
  onBack: () => void;
  siblings?: Array<{ id: string; label: string }>;
  activeId?: string;
  onSelectSibling?: (id: string) => void;
  rightSlot?: React.ReactNode;
}

export function SubModuleHeaderBar({
  moduleLabel,
  currentLabel,
  onBack,
  siblings,
  activeId,
  onSelectSibling,
  rightSlot,
}: BackBarProps) {
  const { t } = useI18n();
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 pb-1">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-[#E6DAC8] text-[#3B281A] font-semibold hover:bg-[#FBF7F0] cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          {moduleLabel}
        </button>
        <ChevronRight className="w-3.5 h-3.5 text-[#A89888]" />
        {siblings && siblings.length > 1 && onSelectSibling ? (
          <select
            aria-label={t('Chuyển nhanh phân hệ con', 'Switch sub-module')}
            value={activeId || ''}
            onChange={(e) => onSelectSibling(e.target.value)}
            className="text-xs font-extrabold text-[#3B281A] bg-white border border-[#DCCBB6] rounded-lg px-2.5 py-1.5 focus:outline-none focus:border-[#224B85] cursor-pointer"
          >
            {siblings.map(s => (
              <option key={s.id} value={s.id}>{s.label}</option>
            ))}
          </select>
        ) : (
          <span className="font-extrabold text-[#3B281A] text-sm">{currentLabel}</span>
        )}
      </div>
      {rightSlot && <div className="flex flex-wrap items-center gap-2">{rightSlot}</div>}
    </div>
  );
}
