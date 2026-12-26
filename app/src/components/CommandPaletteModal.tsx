import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CornerDownLeft, Search, X } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useI18n } from '../i18n';

export interface CommandItem {
  id: string;
  labelVi: string;
  labelEn: string;
  groupVi: string;
  groupEn: string;
  keywords?: string;
  icon: LucideIcon;
  toneClass?: string;
  onSelect: () => void;
}

interface Props {
  items: CommandItem[];
  onClose: () => void;
}

function norm(s: string) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase();
}

export default function CommandPaletteModal({ items, onClose }: Props) {
  const { lang, t } = useI18n();
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const filtered = useMemo(() => {
    const q = norm(query.trim());
    if (!q) return items;
    return items.filter(it => {
      const hay = norm(`${it.labelVi} ${it.labelEn} ${it.groupVi} ${it.groupEn} ${it.keywords || ''}`);
      return hay.includes(q);
    });
  }, [items, query]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIdx(i => (filtered.length ? (i + 1) % filtered.length : 0));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIdx(i => (filtered.length ? (i - 1 + filtered.length) % filtered.length : 0));
      } else if (e.key === 'Enter' && filtered[activeIdx]) {
        e.preventDefault();
        filtered[activeIdx].onSelect();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [filtered, activeIdx, onClose]);

  return (
    <div
      className="fixed inset-0 z-50 bg-[#2A1E15]/35 backdrop-blur-[2px] flex items-start justify-center pt-[12vh] px-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg bg-[#FFFDF9] border border-[#E6DDD1] rounded-2xl shadow-[0_24px_60px_-15px_rgba(59,40,26,0.28)] overflow-hidden animate-benom-ribbon"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 px-4 py-3 border-b border-[#EFE6D8]">
          <Search className="w-4 h-4 text-[#8C7A6B] shrink-0" />
          <input
            ref={inputRef}
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder={t('Tìm nhanh phân hệ (PO, Kho 9005, Phụ cấp, 3PL, Sales...)', 'Jump to any module (PO, WH 9005, Allowance, 3PL, Sales...)')}
            className="flex-1 bg-transparent text-sm text-[#3B281A] placeholder:text-[#A89888] focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg text-[#8C7A6B] hover:bg-[#F3ECE1] hover:text-[#3B281A] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-[55vh] overflow-y-auto p-2 space-y-0.5">
          {filtered.length === 0 ? (
            <div className="py-10 text-center text-xs text-[#8C7A6B]">
              {t('Không tìm thấy phân hệ phù hợp.', 'No matching module found.')}
            </div>
          ) : (
            filtered.map((it, idx) => {
              const Icon = it.icon;
              const isActive = idx === activeIdx;
              return (
                <button
                  key={it.id}
                  type="button"
                  onMouseEnter={() => setActiveIdx(idx)}
                  onClick={() => {
                    it.onSelect();
                    onClose();
                  }}
                  className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl text-left transition-colors cursor-pointer ${
                    isActive ? 'bg-[#F3ECE1] text-[#3B281A]' : 'text-[#4A3728] hover:bg-[#FAF6EF]'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${it.toneClass || 'bg-[#EFE6D8] text-[#3B281A]'}`}>
                      <Icon className="w-4 h-4" strokeWidth={2} />
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-bold truncate">
                        {lang === 'en' ? it.labelEn : it.labelVi}
                      </div>
                      <div className="text-[10px] text-[#8C7A6B] truncate">
                        {lang === 'en' ? it.groupEn : it.groupVi}
                      </div>
                    </div>
                  </div>
                  {isActive && (
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#FFFDF9] border border-[#E6DDD1] text-[10px] font-semibold text-[#7A6656] shrink-0">
                      <CornerDownLeft className="w-3 h-3" /> Enter
                    </span>
                  )}
                </button>
              );
            })
          )}
        </div>

        <div className="px-4 py-2 bg-[#FAF6EF] border-t border-[#EFE6D8] flex items-center justify-between text-[10px] text-[#8C7A6B]">
          <span>{t('Dùng ↑ ↓ để chọn • Enter để mở', 'Use ↑ ↓ to navigate • Enter to open')}</span>
          <span className="font-mono">Esc</span>
        </div>
      </div>
    </div>
  );
}
