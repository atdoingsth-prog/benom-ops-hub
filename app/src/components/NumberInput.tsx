import React, { useEffect, useRef, useState } from 'react';
import { getCurrentLang } from '../i18n';

interface NumberInputProps {
  value: number | string | null | undefined;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  allowDecimal?: boolean;
  allowNegative?: boolean;
  allowEmpty?: boolean;
  format?: boolean;
  placeholder?: string;
  className?: string;
  disabled?: boolean;
  required?: boolean;
  title?: string;
  onEmpty?: () => void;
  onKeyDown?: React.KeyboardEventHandler<HTMLInputElement>;
  onBlur?: React.FocusEventHandler<HTMLInputElement>;
}

function getFmt(lang: 'vi' | 'en') {
  return new Intl.NumberFormat(lang === 'en' ? 'en-US' : 'vi-VN', {
    maximumFractionDigits: 4,
  });
}

function formatNumValue(
  raw: number | string | null | undefined,
  allowDecimal: boolean,
  shouldFormat: boolean,
  lang: 'vi' | 'en'
): string {
  if (raw === '' || raw === null || raw === undefined) return '';
  const n = Number(raw);
  if (!Number.isFinite(n)) return '';
  if (allowDecimal) return String(n);
  return shouldFormat ? getFmt(lang).format(Math.round(n)) : String(Math.round(n));
}

function parseRawText(txt: string, allowDecimal: boolean, allowNegative = false): number {
  if (!txt) return 0;
  const trimmed = txt.trim();
  const isNeg = allowNegative && trimmed.startsWith('-');
  const body = isNeg ? trimmed.slice(1) : trimmed;
  if (!allowDecimal) {
    const digits = body.replace(/\D/g, '');
    if (!digits) return 0;
    const n = Number(digits);
    return isNeg ? -n : n;
  }
  const normalized = body.replace(/,/g, '.');
  const n = Number(normalized);
  if (!Number.isFinite(n)) return 0;
  return isNeg ? -n : n;
}

export default function NumberInput({
  value,
  onChange,
  min,
  max,
  allowDecimal = false,
  allowNegative = false,
  allowEmpty = false,
  format,
  placeholder = '0',
  className = '',
  disabled = false,
  required = false,
  title,
  onEmpty,
  onKeyDown,
  onBlur,
}: NumberInputProps) {
  const shouldFormat = format !== undefined ? format : !allowDecimal;
  const lang = getCurrentLang();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const focusedRef = useRef(false);
  const [text, setText] = useState<string>(() =>
    formatNumValue(value, allowDecimal, shouldFormat, lang)
  );

  // Sync external updates (presets, POS autofill, language switch, row reload)
  useEffect(() => {
    const isExtEmpty = value === '' || value === null || value === undefined;
    const extNum = Number(value || 0);
    if (!focusedRef.current) {
      setText(formatNumValue(value, allowDecimal, shouldFormat, lang));
      return;
    }
    if (allowEmpty && isExtEmpty && text === '') return;
    const curParsed = parseRawText(text, allowDecimal, allowNegative);
    if (Math.abs(extNum - curParsed) > 1e-6 && !(text === '' && extNum === 0) && text !== '-') {
      setText(formatNumValue(value, allowDecimal, shouldFormat, lang));
    }
  }, [value, lang, allowDecimal, allowNegative, allowEmpty, shouldFormat]);

  const handleFocus = (e: React.FocusEvent<HTMLInputElement>) => {
    focusedRef.current = true;
    if (allowEmpty && (value === '' || value === null || value === undefined)) {
      setText('');
      return;
    }
    const curNum = Number(value || 0);
    if (curNum === 0 && (min === undefined || min <= 0)) {
      setText('');
      return;
    }
    // Select all cleanly on focus so replacing works effortlessly
    const target = e.target;
    requestAnimationFrame(() => {
      if (document.activeElement === target) {
        target.select();
      }
    });
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    const selStart = e.target.selectionStart ?? raw.length;
    const isNeg = allowNegative && raw.trimStart().startsWith('-');

    if (!allowDecimal) {
      // Count digits left of cursor before stripping separators
      let digitsBefore = 0;
      for (let i = 0; i < selStart; i++) {
        if (/\d/.test(raw[i])) digitsBefore++;
      }

      let digits = raw.replace(/\D/g, '');
      if (digits.length > 1) {
        digits = digits.replace(/^0+/, '') || '0';
      }

      if (!digits) {
        if (isNeg) {
          setText('-');
          onChange(0);
          return;
        }
        setText('');
        if (allowEmpty && onEmpty) onEmpty();
        else onChange(0);
        return;
      }

      const absNum = Number(digits);
      const signedNum = isNeg && absNum !== 0 ? -absNum : absNum;
      const formattedBody = shouldFormat ? getFmt(getCurrentLang()).format(absNum) : digits;
      const formatted = isNeg ? `-${formattedBody}` : formattedBody;
      setText(formatted);
      onChange(signedNum);

      // Restore caret accurately across thousand separators
      requestAnimationFrame(() => {
        const el = inputRef.current;
        if (!el || document.activeElement !== el) return;
        let seen = 0;
        let nextPos = formatted.length;
        if (digitsBefore === 0) {
          nextPos = isNeg ? 1 : 0;
        } else {
          for (let i = 0; i < formatted.length; i++) {
            if (/\d/.test(formatted[i])) {
              seen++;
              if (seen >= digitsBefore) {
                nextPos = i + 1;
                break;
              }
            }
          }
        }
        el.setSelectionRange(nextPos, nextPos);
      });
      return;
    }

    // Decimal mode: convert comma to dot, keep digits, optional leading minus, and at most one dot
    let cleaned = raw.replace(/,/g, '.').replace(/[^\d.-]/g, '');
    const decNeg = allowNegative && cleaned.startsWith('-');
    cleaned = cleaned.replace(/-/g, '');
    const dotIdx = cleaned.indexOf('.');
    if (dotIdx !== -1) {
      cleaned = cleaned.slice(0, dotIdx + 1) + cleaned.slice(dotIdx + 1).replace(/\./g, '');
    }
    if (cleaned.length > 1 && cleaned.startsWith('0') && !cleaned.startsWith('0.')) {
      cleaned = cleaned.replace(/^0+/, '') || '0';
    }
    const nextText = decNeg ? `-${cleaned}` : cleaned;
    setText(nextText);
    if (!cleaned || cleaned === '.') {
      if (allowEmpty && !decNeg && onEmpty) onEmpty();
      else onChange(0);
      return;
    }
    const parsed = Number(nextText);
    if (Number.isFinite(parsed)) {
      onChange(parsed);
    }
  };

  const handleBlur = (e: React.FocusEvent<HTMLInputElement>) => {
    focusedRef.current = false;
    if (allowEmpty && (!text || text === '-' || text === '.')) {
      setText('');
      if (onEmpty) onEmpty();
      onBlur?.(e);
      return;
    }
    let finalNum: number;
    if (!text || text === '-' || text === '.') {
      finalNum = min !== undefined && min > 0 ? min : 0;
    } else {
      finalNum = parseRawText(text, allowDecimal, allowNegative);
      if (min !== undefined && finalNum < min) finalNum = min;
      if (max !== undefined && finalNum > max) finalNum = max;
    }
    setText(formatNumValue(finalNum, allowDecimal, shouldFormat, getCurrentLang()));
    if (finalNum !== Number(value || 0) || text === '') {
      onChange(finalNum);
    }
    onBlur?.(e);
  };

  return (
    <input
      ref={inputRef}
      type="text"
      inputMode={allowDecimal ? 'decimal' : 'numeric'}
      value={text}
      onFocus={handleFocus}
      onChange={handleChange}
      onBlur={handleBlur}
      onKeyDown={onKeyDown}
      placeholder={placeholder}
      disabled={disabled}
      required={required}
      title={title}
      className={className}
    />
  );
}
