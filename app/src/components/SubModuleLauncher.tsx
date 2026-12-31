import React from 'react';
import { ArrowLeft } from 'lucide-react';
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
  toneClass?: string;
}

/**
 * Maps legacy dark gradient classes into the unified benom hub 3.0 soft-tinted warm icon palette
 * so every inner module launcher matches the Home Floating Dock 100%.
 */
function resolveSoftTone(tile: SubModuleTile): string {
  if (tile.toneClass) return tile.toneClass;
  const g = String(tile.gradient || '').toLowerCase();
  // Teal / Cyan (Orders & 3PL, Portfolio)
  if (g.includes('2d7a8c') || g.includes('235d53') || g.includes('0f766e') || g.includes('teal')) {
    return 'bg-[#E6F2F4] text-[#1D5B6B]';
  }
  // Forest Green (Dashboard, Margin, Warranty BM-02, Guides, QC Lot)
  if (g.includes('2f6b4a') || g.includes('234e36') || g.includes('1c422d') || g.includes('emerald') || g.includes('green')) {
    return 'bg-[#E8F1EC] text-[#234E36]';
  }
  // Heritage Blue (Sales Overview, BM-03, Naming Dict, OPEX)
  if (g.includes('2c64b3') || g.includes('224b85') || g.includes('1a3b6e') || g.includes('blue')) {
    return 'bg-[#E8EFF8] text-[#224B85]';
  }
  // Terracotta Red (BM-04, Claims, Alerts)
  if (g.includes('b83b35') || g.includes('9a2b26') || g.includes('7d201b') || g.includes('red') || g.includes('rose')) {
    return 'bg-[#F8E7E6] text-[#9A2B26]';
  }
  // Plum / Purple (Quote, Merchandise, NPD)
  if (g.includes('7b4b94') || g.includes('6b3e75') || g.includes('4e2c61') || g.includes('purple') || g.includes('violet')) {
    return 'bg-[#F1EAF5] text-[#5D3573]';
  }
  // Warm Terracotta / Rust (Master SKU)
  if (g.includes('b55d3c') || g.includes('7d381f')) {
    return 'bg-[#F5E8E2] text-[#8F3F24]';
  }
  // Warm Amber / Ochre (Dispatch, Clearance, Insight, Factory QC, Allowance)
  if (g.includes('c97b35') || g.includes('8c5b32') || g.includes('8b4513') || g.includes('amber') || g.includes('orange')) {
    return 'bg-[#F8ECE0] text-[#9E5619]';
  }
  // Default Espresso Warm Linen (Warehouse, Staff, Support)
  return 'bg-[#EFE8DF] text-[#3B281A]';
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
    <div className="max-w-[1040px] mx-auto py-8 sm:py-12 flex flex-col items-center">
      <div className="text-center mb-8 sm:mb-10 space-y-1.5">
        <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-[#3B281A]">{title}</h1>
        {subtitle && <p className="text-xs sm:text-sm text-[#8C7A6B] max-w-xl mx-auto">{subtitle}</p>}
      </div>

      <div
        className={
          tiles.length === 6
            ? 'grid grid-cols-2 sm:grid-cols-3 gap-4 sm:gap-5 justify-items-center'
            : 'flex flex-wrap items-stretch justify-center gap-4 sm:gap-5 w-full'
        }
      >
        {tiles.map(tile => {
          const Icon = tile.icon;
          const softTone = resolveSoftTone(tile);
          const tooltip = lang === 'en' ? tile.descEn : tile.descVi;
          return (
            <button
              key={tile.id}
              type="button"
              onClick={() => onSelect(tile.id)}
              title={tooltip}
              className="group relative w-[148px] sm:w-[162px] aspect-square bg-[#FFFDF9] border border-[#E6DDD1] hover:border-[#C9B39B] rounded-[26px] p-4 flex flex-col items-center justify-center text-center shadow-[0_10px_26px_-12px_rgba(59,40,26,0.14)] hover:shadow-[0_20px_36px_-14px_rgba(59,40,26,0.22)] hover:-translate-y-1.5 active:scale-[0.98] transition-all duration-200 cursor-pointer focus:outline-none"
            >
              {tile.badge !== undefined && tile.badge !== '' && (
                <span className="absolute top-3 right-3 px-2 py-0.5 rounded-full bg-[#F3ECE1] border border-[#E6DDD1] text-[#3B281A] text-[10px] font-extrabold tnum">
                  {tile.badge}
                </span>
              )}
              <div
                className={`w-[62px] h-[62px] rounded-2xl flex items-center justify-center transition-transform duration-200 group-hover:scale-105 ${softTone}`}
              >
                <Icon className="w-7 h-7" strokeWidth={1.85} />
              </div>
              <div className="mt-3.5 text-[13px] font-bold text-[#3B281A] group-hover:text-[#563C28] transition-colors leading-tight line-clamp-2">
                {lang === 'en' ? tile.labelEn : tile.labelVi}
              </div>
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
  return (
    <div className="bg-[#FFFDF9] border border-[#E6DDD1] rounded-2xl px-3 py-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 shadow-[0_4px_14px_-10px_rgba(59,40,26,0.12)]">
      <div className="flex flex-wrap items-center gap-1.5 min-w-0">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-[#F8F4EC] hover:bg-[#EFE6D8] border border-[#E6DDD1] text-[#563C28] text-xs font-bold transition-colors cursor-pointer shrink-0"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>{moduleLabel}</span>
        </button>

        <div className="h-4 w-px bg-[#E6DDD1] shrink-0 hidden sm:block" aria-hidden="true" />

        {siblings && siblings.length > 1 && onSelectSibling ? (
          <div className="flex flex-wrap items-center gap-1" role="tablist">
            {siblings.map(s => {
              const isActive = s.id === activeId;
              return (
                <button
                  key={s.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => onSelectSibling(s.id)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition-all cursor-pointer ${
                    isActive
                      ? 'bg-[#3B281A] text-[#FFFDF9] shadow-xs'
                      : 'text-[#6E5543] hover:bg-[#F8F4EC] hover:text-[#3B281A]'
                  }`}
                >
                  {s.label}
                </button>
              );
            })}
          </div>
        ) : (
          <span className="font-extrabold text-[#3B281A] text-xs sm:text-sm truncate px-1">{currentLabel}</span>
        )}
      </div>

      {rightSlot && <div className="flex flex-wrap items-center gap-2 ml-auto shrink-0">{rightSlot}</div>}
    </div>
  );
}
