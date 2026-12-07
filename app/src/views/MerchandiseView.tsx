import React, { lazy, Suspense, useEffect, useState } from 'react';
import { ArrowUpRight, BookOpen, Building2, PackagePlus, ShoppingBag, Warehouse } from 'lucide-react';
import { AuthUser, canDo, NavIntent, PrintDoc } from '../api';
import { useI18n } from '../i18n';
import type { PoPrefillPayload } from '../components/PurchaseOrderFormModal';
import type { PurchaseSeason } from '../components/SupplierOrderModal';

const PurchaseOrderPanel = lazy(() => import('../components/PurchaseOrderPanel'));
const PurchaseOrdersPanel = lazy(() => import('../components/PurchaseOrdersPanel'));
const SupplierDirectoryPanel = lazy(() => import('../components/SupplierDirectoryPanel'));
const SupplierOrderModal = lazy(() => import('../components/SupplierOrderModal'));

interface Props {
  user: AuthUser;
  onToast: (msg: string, tone?: 'ok' | 'err') => void;
  onPrint: (doc: PrintDoc) => void;
  onNavigate?: (tab: string, intent?: NavIntent) => void;
  navIntent?: NavIntent | null;
  onConsumeIntent?: () => void;
}

function getDefaultSeason(): PurchaseSeason {
  const m = new Date(Date.now() + 7 * 3600000).getUTCMonth() + 1;
  if (m === 11) return 'PEAK_BF';
  if (m === 12 || m === 1) return 'PEAK_TET';
  return 'NORMAL';
}

export default function MerchandiseView({
  user,
  onToast,
  onPrint,
  onNavigate,
  navIntent,
  onConsumeIntent,
}: Props) {
  const { t } = useI18n();
  const canEdit = canDo(user, 'merchandise', 'create') || canDo(user, 'merchandise', 'update');

  const [subTab, setSubTabState] = useState<'planning' | 'orders' | 'suppliers'>(() => {
    const saved = localStorage.getItem('benom_merch_subtab');
    return saved === 'orders' || saved === 'suppliers' ? saved : 'planning';
  });
  const setSubTab = (v: 'planning' | 'orders' | 'suppliers') => {
    setSubTabState(v);
    localStorage.setItem('benom_merch_subtab', v);
  };

  const [season, setSeason] = useState<PurchaseSeason>(getDefaultSeason);
  const [refreshKey, setRefreshKey] = useState(0);
  const [supplierModal, setSupplierModal] = useState<{
    supplierName: string;
    supplierCode?: string;
    focusBarcode?: string;
  } | null>(null);
  const [pendingPoPrefill, setPendingPoPrefill] = useState<PoPrefillPayload | null>(null);
  const [pendingOpenPoId, setPendingOpenPoId] = useState<number | null>(null);

  useEffect(() => {
    if (!navIntent?.nonce) return;
    const intent = navIntent;
    onConsumeIntent?.();
    if (intent.subTab === 'orders' || intent.subTab === 'po' || intent.openPoId || intent.prefillNewPo) {
      setSubTab('orders');
      if (intent.prefillNewPo) setPendingPoPrefill(intent.prefillNewPo);
      if (intent.openPoId) setPendingOpenPoId(intent.openPoId);
      return;
    }
    if (intent.subTab === 'suppliers') {
      setSubTab('suppliers');
      return;
    }
    if (intent.subTab === 'planning' || intent.openSupplierModal) {
      setSubTab('planning');
      if (intent.openSupplierModal) {
        setSupplierModal(intent.openSupplierModal);
      }
    }
  }, [navIntent?.nonce]);

  return (
    <div className="space-y-5">
      {/* SOD Header: Product Team — Merchandise Senior */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-bold text-[#3B281A]">
              {t('Đặt Hàng & Thu Mua (Merchandise)', 'Merchandise & Purchasing')}
            </h1>
            <span className="px-2.5 py-0.5 rounded-full bg-[#EFE7DC] text-[#3B281A] border border-[#D6BCA5] text-[10px] font-bold uppercase tracking-wide">
              Product Team • Merchandise Senior
            </span>
          </div>
          <p className="text-xs text-[#6e5543] mt-0.5">
            {t(
              'Hoạch định tồn kho an toàn (3001 + 9005), đặt hàng Nhà Cung Cấp (PO), theo dõi công nợ cọc/thanh toán & tạo phiếu Nhập Kho 9005.',
              'Safety stock planning (3001 + 9005), supplier Purchase Orders (PO), deposit/balance tracking & direct 9005 inbound NK slips.'
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start lg:self-auto">
          <div className="flex bg-[#EFE7DC] p-1 rounded-lg gap-0.5">
            <button
              type="button"
              onClick={() => setSubTab('planning')}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                subTab === 'planning' ? 'bg-[#3B281A] text-white' : 'text-[#3B281A]'
              }`}
            >
              <PackagePlus className="w-3.5 h-3.5" />
              {t('Tồn An Toàn & Đề Xuất', 'Safety Stock & Planning')}
            </button>
            <button
              type="button"
              onClick={() => setSubTab('orders')}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                subTab === 'orders' ? 'bg-[#3B281A] text-white' : 'text-[#3B281A]'
              }`}
            >
              <ShoppingBag className="w-3.5 h-3.5" />
              {t('Đơn Đặt Hàng (PO)', 'Purchase Orders (PO)')}
            </button>
            <button
              type="button"
              onClick={() => setSubTab('suppliers')}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                subTab === 'suppliers' ? 'bg-[#3B281A] text-white' : 'text-[#3B281A]'
              }`}
            >
              <Building2 className="w-3.5 h-3.5" />
              {t('Nhà Cung Cấp (NCC)', 'Suppliers')}
            </button>
          </div>

          {onNavigate && (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => onNavigate('warehouse', { subTab: 'slips' })}
                className="px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white text-[#3B281A] text-[11px] font-semibold hover:bg-[#FAF7F2] inline-flex items-center gap-1 cursor-pointer"
                title={t('Mở phân hệ Kho 9005 (NK/XK)', 'Open Warehouse 9005 Slips')}
              >
                <Warehouse className="w-3.5 h-3.5 text-[#224B85]" />
                {t('Kho 9005 (NK)', 'WH 9005')}
                <ArrowUpRight className="w-3 h-3 opacity-60" />
              </button>
              <button
                type="button"
                onClick={() => onNavigate('master')}
                className="px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white text-[#3B281A] text-[11px] font-semibold hover:bg-[#FAF7F2] inline-flex items-center gap-1 cursor-pointer"
                title={t('Mở Master SKU & Nhà Cung Cấp', 'Open Master SKU & Suppliers')}
              >
                <BookOpen className="w-3.5 h-3.5 text-[#234E36]" />
                {t('Master SKU & NCC', 'Master & NCC')}
                <ArrowUpRight className="w-3 h-3 opacity-60" />
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Sub-tab 1: Safety Stock & Reorder Suggestions */}
      {subTab === 'planning' && (
        <Suspense
          fallback={
            <div className="p-8 text-center text-xs text-[#6e5543] bg-white rounded-xl border border-[#E6DDD1]">
              {t('Đang tải đề xuất Đặt hàng Nhà Cung Cấp...', 'Loading Safety Stock & Purchase Suggestions...')}
            </div>
          }
        >
          <PurchaseOrderPanel
            season={season}
            onChangeSeason={setSeason}
            onOpenSupplierOrder={setSupplierModal}
            onToast={onToast}
            refreshKey={refreshKey}
          />
        </Suspense>
      )}

      {/* Sub-tab 2: Purchase Orders Management */}
      {subTab === 'orders' && (
        <Suspense
          fallback={
            <div className="p-8 text-center text-xs text-[#6e5543] bg-white rounded-xl border border-[#E6DDD1]">
              {t('Đang tải danh sách Đơn Đặt Hàng (PO)...', 'Loading Purchase Orders (PO)...')}
            </div>
          }
        >
          <PurchaseOrdersPanel
            user={user}
            onToast={onToast}
            onPrint={onPrint}
            onNavigate={onNavigate}
            prefillPo={pendingPoPrefill}
            openPoId={pendingOpenPoId}
            onConsumedPrefill={() => {
              setPendingPoPrefill(null);
              setPendingOpenPoId(null);
            }}
          />
        </Suspense>
      )}

      {/* Sub-tab 3: Supplier Information Directory (Bảng Thông Tin NCC) */}
      {subTab === 'suppliers' && (
        <Suspense
          fallback={
            <div className="p-8 text-center text-xs text-[#6e5543] bg-white rounded-xl border border-[#E6DDD1]">
              {t('Đang tải Hồ Sơ Nhà Cung Cấp...', 'Loading Supplier Directory...')}
            </div>
          }
        >
          <SupplierDirectoryPanel
            user={user}
            onToast={onToast}
            onNavigate={onNavigate}
            onCreatePo={prefill => {
              setPendingPoPrefill(prefill);
              setSubTab('orders');
            }}
          />
        </Suspense>
      )}

      {/* Lazy Supplier Directory & Quick PO Prefill Modal */}
      {supplierModal && (
        <Suspense fallback={null}>
          <SupplierOrderModal
            supplierName={supplierModal.supplierName}
            supplierCode={supplierModal.supplierCode}
            focusBarcode={supplierModal.focusBarcode}
            season={season}
            canEdit={canEdit}
            onClose={() => setSupplierModal(null)}
            onToast={onToast}
            onPartnerUpdated={() => setRefreshKey(k => k + 1)}
            onCreatePo={prefill => {
              setSupplierModal(null);
              setPendingPoPrefill(prefill);
              setSubTab('orders');
            }}
          />
        </Suspense>
      )}
    </div>
  );
}
