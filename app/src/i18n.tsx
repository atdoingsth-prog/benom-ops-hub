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

interface I18nContextValue {
  lang: Lang;
  setLang: (next: Lang) => void;
  toggleLang: () => void;
  t: (vi: string, en: string) => string;
  tr: (text: string) => string;
}

const I18nContext = createContext<I18nContextValue>({
  lang: _currentLang,
  setLang: () => {},
  toggleLang: () => {},
  t: (vi, en) => (_currentLang === 'en' ? en : vi),
  tr: (text) => translateValue(text, _currentLang),
});

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const [lang, setLangState] = useState<Lang>(_currentLang);

  const setLang = (next: Lang) => {
    _currentLang = next;
    setLangState(next);
    if (typeof window !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, next);
      document.documentElement.lang = next;
    }
  };

  useEffect(() => {
    _currentLang = lang;
    if (typeof document !== 'undefined') {
      document.documentElement.lang = lang;
    }
  }, [lang]);

  const toggleLang = () => setLang(lang === 'vi' ? 'en' : 'vi');
  const t = (vi: string, en: string) => (lang === 'en' ? en : vi);
  const tr = (text: string) => translateValue(text, lang);

  return (
    <I18nContext.Provider value={{ lang, setLang, toggleLang, t, tr }}>
      {children}
    </I18nContext.Provider>
  );
}

export function useI18n() {
  return useContext(I18nContext);
}
