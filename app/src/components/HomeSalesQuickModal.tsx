import React, { lazy, Suspense } from 'react';
import { Users, X } from 'lucide-react';
import { AuthUser, NavIntent } from '../api';
import { useI18n } from '../i18n';

const AllTransactionsOrdersPanel = lazy(() => import('./AllTransactionsOrdersPanel'));

interface Props {
  user: AuthUser;
  initialTab?: 'transactions' | 'add_member';
  onClose: () => void;
  onToast: (msg: string, tone?: 'ok' | 'err') => void;
  onNavigate?: (tab: string, intent?: NavIntent) => void;
}

export default function HomeSalesQuickModal({
  user,
  onClose,
  onToast,
  onNavigate,
}: Props) {
  const { t } = useI18n();

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[1px] flex items-center justify-center p-2.5 sm:p-4"
      onClick={onClose}
    >
      <div
        className="bg-[#FAF7F2] border border-[#DCCBB6] rounded-2xl shadow-2xl w-full max-w-6xl max-h-[92vh] flex flex-col overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="px-5 py-3.5 bg-[#3B281A] text-white flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
              <Users className="w-5 h-5 text-[#F4D9B6]" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-extrabold truncate">
                {t('Khách hàng & Đơn Transaction (Đồng bộ Membership + Shipments)', 'Customers & Transactions (Syncs Membership + Shipments)')}
              </h2>
              <p className="text-[11px] text-[#E6D5C3] truncate">
                {t(
                  'Chọn mã hóa đơn để nhập đầy đủ hồ sơ Khách hàng / Internal — tự động đồng bộ sang Membership & Operations Shipments',
                  'Select any invoice to enter full Customer / Internal profile — auto-syncs to Membership & Operations Shipments'
                )}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-white/15 cursor-pointer shrink-0"
            aria-label="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Unified Body: All Transactions with full Customer / Internal intake inside each Transaction */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5">
          <Suspense fallback={<div className="py-12 text-center text-xs text-[#7A6656]">{t('Đang tải danh sách đơn Transaction...', 'Loading Transaction Orders...')}</div>}>
            <AllTransactionsOrdersPanel
              user={user}
              onToast={onToast}
              onNavigate={(tab, intent) => {
                onClose();
                onNavigate?.(tab, intent);
              }}
            />
          </Suspense>
        </div>
      </div>
    </div>
  );
}
