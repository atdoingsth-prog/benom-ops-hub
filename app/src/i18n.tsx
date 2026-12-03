import React, { createContext, useContext, useEffect, useState } from 'react';

export type Lang = 'vi' | 'en';

const STORAGE_KEY = 'benom_lang';

function detectInitialLang(): Lang {
  if (typeof window !== 'undefined') {
    const qp = new URLSearchParams(window.location.search).get('lang');
    if (qp === 'en' || qp === 'vi') return qp;
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'en' || saved === 'vi') return saved;
  }
  return 'vi';
}

let _currentLang: Lang = detectInitialLang();

export function getCurrentLang(): Lang {
  return _currentLang;
}

const SHARED_EN_MAP: Record<string, string> = {
  // Roles
  ADMIN: 'Admin • Full Access',
  EDITOR: 'Editor • Read/Write',
  KTV: 'Technician • Field',
  VIEWER: 'Viewer • Read Only',

  // Statuses & SOP states
  'Đã ký BM-01': 'BM-01 Signed',
  'Đã nghiệm thu (Lịch sử)': 'Accepted (Historical)',
  'Chưa có BM-01': 'No BM-01',
  'Chưa phân bổ 3PL': 'Unassigned 3PL',
  'Đã nghiệm thu': 'Accepted',
  'Chờ ký hiện trường': 'Pending Field Sign-off',
  'Đã hoàn thành': 'Completed',
  'Chờ duyệt': 'Pending',
  'Đang giao': 'In Transit',
  'Mới tạo': 'New',
  'Hoàn tất': 'Done',
  'Đã hủy': 'Cancelled',
  'Chưa gán': 'Unassigned',

  // Install modes (preserving DB enum strings while translating UI labels)
  'Kỹ thuật Benom lắp đặt': 'benom Technician Installation',
  'Khách hàng tự lắp đặt': 'Customer Self-Installation',
  'Sản phẩm không cần lắp đặt': 'No Installation Required',
  'Không cần gán (SP không lắp đặt)': 'No tech needed (No install item)',
  'Không cần gán (KH tự lắp)': 'No tech needed (Self-install)',
  'Không cần gán (Không lắp đặt)': 'No tech needed (No install)',

  // Warranty & Warehouse purposes
  'Không bảo hành': 'No Warranty',
  'Giao khách': 'Customer Delivery',
  'Nhập PO NCC': 'Supplier PO Receiving',
  'Chuyển kho nội bộ (9005 → 3001)': 'Internal Transfer (9005 → 3001)',
  'Trả hàng bảo hành/lỗi NSX': 'Factory Defect Return',
  'Nhà khách hàng': 'Customer Residence',
  'Kho DC 9005': 'DC Warehouse 9005',
  'Lỗi NSX/NCC': 'Manufacturer / Supplier Defect',
  'Đổi mới 1-1': '1-for-1 Replacement',
  'Nhập DC 9005 claim NCC': 'Return to DC 9005 for Supplier Claim',
  'Chằng buộc sai quy cách/va đập': 'Improper Securing / Transit Impact',
  'Tạm giữ tại DC 9005 cách ly': 'Quarantined at DC 9005',
  'Khác': 'Other',
};

export function translateValue(text: string, lang: Lang = _currentLang): string {
  if (!text || lang === 'vi') return text;
  if (SHARED_EN_MAP[text]) return SHARED_EN_MAP[text];
  // Partial dynamic prefixes
  if (text.startsWith('BM-01 ')) return text;
  return text;
}

// ─── Product Name English Dictionary (loaded lazily only when lang === 'en') ───
interface ProductNameDict {
  byBarcode: Record<string, string>;
  byVi: Record<string, string>;
}

let _prodNameDict: ProductNameDict = { byBarcode: {}, byVi: {} };
let _prodNameLoaded = false;
let _prodNamePromise: Promise<void> | null = null;
const _dictListeners = new Set<() => void>();

function notifyDictListeners() {
  _dictListeners.forEach(fn => {
    try { fn(); } catch { /* ignore */ }
  });
}

export function ensureProductNamesEnLoaded(force = false): void {
  if (typeof window === 'undefined') return;
  if (_prodNameLoaded && !force) return;
  if (_prodNamePromise && !force) return;
  const token = localStorage.getItem('benom_ops_token');
  if (!token) return;

  _prodNamePromise = fetch('/api/master/product-names-en', {
    headers: { Authorization: `Bearer ${token}` },
  })
    .then(r => (r.ok ? r.json() : null))
    .then(data => {
      if (data && data.byBarcode && data.byVi) {
        _prodNameDict = { byBarcode: data.byBarcode, byVi: data.byVi };
        _prodNameLoaded = true;
        notifyDictListeners();
      }
    })
    .catch(() => { /* fallback cleanly to VI name */ })
    .finally(() => {
      _prodNamePromise = null;
    });
}

export function getProductName(
  barcode?: string | null,
  fallbackVi?: string | null,
  inlineEn?: string | null,
  lang: Lang = _currentLang
): string {
  const fb = String(fallbackVi || '').trim();
  if (lang !== 'en') return fb || String(inlineEn || '').trim();
  const inline = String(inlineEn || '').trim();
  if (inline) return inline;
  const bc = String(barcode || '').trim();
  if (bc && _prodNameDict.byBarcode[bc]) return _prodNameDict.byBarcode[bc];
  if (fb) {
    const viKey = fb.toLowerCase();
    if (_prodNameDict.byVi[viKey]) return _prodNameDict.byVi[viKey];
  }
  return fb;
}

export function translateProductSummary(summary?: string | null, lang: Lang = _currentLang): string {
  const s = String(summary || '').trim();
  if (!s || lang !== 'en') return s;
  // Split summaries joined by " | ", " + ", or "; " while preserving delimiters
  return s
    .split(/(\s*\|\s*|\s+\+\s+|;\s*)/)
    .map((part, idx) => {
      if (idx % 2 === 1) return part;
      const trimmed = part.trim();
      if (!trimmed) return part;
      // Preserve optional suffix like " (x2)"
      const m = trimmed.match(/^(.*?)(\s*\(x?\d+\))$/i);
      if (m) {
        return getProductName(undefined, m[1], undefined, 'en') + m[2];
      }
      return getProductName(undefined, trimmed, undefined, 'en');
    })
    .join('');
}

interface I18nContextValue {
  lang: Lang;
  setLang: (next: Lang) => void;
  toggleLang: () => void;
  t: (vi: string, en: string) => string;
  tr: (text: string) => string;
  pName: (barcode?: string | null, fallbackVi?: string | null, inlineEn?: string | null) => string;
  pSummary: (summary?: string | null) => string;
}

const I18nContext = createContext<I18nContextValue>({
  lang: _currentLang,
  setLang: () => {},
  toggleLang: () => {},
  t: (vi, en) => (_currentLang === 'en' ? en : vi),
  tr: (text) => translateValue(text, _currentLang),
  pName: (bc, fb, en) => getProductName(bc, fb, en, _currentLang),
  pSummary: (s) => translateProductSummary(s, _currentLang),
});

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const [lang, setLangState] = useState<Lang>(_currentLang);
  const [, setDictVersion] = useState(0);

  const setLang = (next: Lang) => {
    _currentLang = next;
    setLangState(next);
    if (typeof window !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, next);
      document.documentElement.lang = next;
      if (next === 'en') ensureProductNamesEnLoaded();
    }
  };

  useEffect(() => {
    const onUpdate = () => setDictVersion(v => v + 1);
    const onDirty = () => {
      if (_currentLang === 'en') ensureProductNamesEnLoaded(true);
    };
    _dictListeners.add(onUpdate);
    window.addEventListener('benom-product-names-dirty', onDirty);
    return () => {
      _dictListeners.delete(onUpdate);
      window.removeEventListener('benom-product-names-dirty', onDirty);
    };
  }, []);

  useEffect(() => {
    _currentLang = lang;
    if (typeof document !== 'undefined') {
      document.documentElement.lang = lang;
    }
    if (lang === 'en') {
      ensureProductNamesEnLoaded();
    }
  }, [lang]);

  const toggleLang = () => setLang(lang === 'vi' ? 'en' : 'vi');
  const t = (vi: string, en: string) => (lang === 'en' ? en : vi);
  const tr = (text: string) => translateValue(text, lang);
  const pName = (bc?: string | null, fb?: string | null, en?: string | null) =>
    getProductName(bc, fb, en, lang);
  const pSummary = (s?: string | null) => translateProductSummary(s, lang);

  return (
    <I18nContext.Provider value={{ lang, setLang, toggleLang, t, tr, pName, pSummary }}>
      {children}
    </I18nContext.Provider>
  );
}

export function useI18n() {
  return useContext(I18nContext);
}
