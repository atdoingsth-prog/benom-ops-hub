import React, { lazy, Suspense, useEffect, useState } from 'react';
import {
  ArrowUpRight, BookOpen, Building2, Layers, PackagePlus, ShoppingBag, Tag, Wallet, Warehouse,
} from 'lucide-react';
import { AuthUser, canDo, NavIntent, PrintDoc } from '../api';
import { useI18n } from '../i18n';
import SubModuleLauncher, { SubModuleHeaderBar } from '../components/SubModuleLauncher';
import type { PoPrefillPayload } from '../components/PurchaseOrderFormModal';
import type { PurchaseSeason } from '../components/SupplierOrderModal';

const PurchaseOrderPanel = lazy(() => import('../components/PurchaseOrderPanel'));
const PurchaseOrdersPanel = lazy(() => import('../components/PurchaseOrdersPanel'));
const SupplierDirectoryPanel = lazy(() => import('../components/SupplierDirectoryPanel'));
const SupplierOrderModal = lazy(() => import('../components/SupplierOrderModal'));
const ApContractsPanel = lazy(() => import('../components/ApContractsPanel'));
const ClearancePanel = lazy(() => import('../components/ClearancePanel'));
const NpdPipelinePanel = lazy(() => import('../components/NpdPipelinePanel'));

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
  const { lang, t } = useI18n();
  const canEdit = canDo(user, 'merchandise', 'create') || canDo(user, 'merchandise', 'update');

  type MerchSubTab = 'planning' | 'orders' | 'suppliers' | 'ap' | 'clearance' | 'npd';
  const [subTab, setSubTabState] = useState<MerchSubTab | null>(() => {
    if (navIntent?.subTab === 'orders' || navIntent?.subTab === 'po' || navIntent?.openPoId || navIntent?.prefillNewPo) return 'orders';
    if (navIntent?.subTab === 'suppliers') return 'suppliers';
    if (navIntent?.subTab === 'ap') return 'ap';
    if (navIntent?.subTab === 'clearance' || navIntent?.prefillClearance) return 'clearance';
    if (navIntent?.subTab === 'npd') return 'npd';
    if (navIntent?.subTab === 'planning' || navIntent?.openSupplierModal) return 'planning';
    return null;
  });
  const setSubTab = (v: MerchSubTab | null) => {
    setSubTabState(v);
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
  const [pendingClearancePrefill, setPendingClearancePrefill] = useState<NavIntent['prefillClearance'] | null>(
    () => navIntent?.prefillClearance || null
  );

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
    if (intent.subTab === 'ap') {
      setSubTab('ap');
      return;
    }
    if (intent.subTab === 'clearance' || intent.prefillClearance) {
      setSubTab('clearance');
      if (intent.prefillClearance) setPendingClearancePrefill(intent.prefillClearance);
      return;
    }
    if (intent.subTab === 'npd') {
      setSubTab('npd');
      return;
    }
    if (intent.subTab === 'planning' || intent.openSupplierModal) {
      setSubTab('planning');
      if (intent.openSupplierModal) {
        setSupplierModal(intent.openSupplierModal);
      }
    }
  }, [navIntent?.nonce]);

  const merchTiles = [
    {
      id: 'orders',
      labelVi: 'Đơn Đặt Hàng (PO)',
      labelEn: 'Purchase Orders (PO)',
      descVi: 'Tạo, duyệt PO, theo dõi đặt cọc/thanh toán & tạo phiếu NK 9005',
      descEn: 'Create & track supplier POs, deposits & DC 9005 inbound slips',
      icon: ShoppingBag,
      gradient: 'bg-gradient-to-br from-[#7B4B94] to-[#4E2C61]',
    },
    {
      id: 'planning',
      labelVi: 'Tồn An Toàn & Đề Xuất',
      labelEn: 'Safety Stock & Planning',
      descVi: 'Hoạch định định mức tồn 3001 + 9005 & gợi ý đặt hàng theo mùa',
      descEn: 'Safety stock planning (3001 + 9005) & seasonal order suggestions',
      icon: PackagePlus,
      gradient: 'bg-gradient-to-br from-[#2F6B4A] to-[#1C422D]',
    },
    {
      id: 'ap',
      labelVi: 'Công nợ NCC & Hợp đồng',
      labelEn: 'Supplier AP & Contracts',
      descVi: 'Lịch cọc/tất toán PO, chứng từ ACC, Hợp đồng khung & NDA NCC',
      descEn: 'PO payment schedule, AP aging, framework contracts & NDA alerts',
      icon: Wallet,
      gradient: 'bg-gradient-to-br from-[#224B85] to-[#163259]',
    },
    {
      id: 'clearance',
      labelVi: 'Clearance / Xả hàng (RACI #5)',
      labelEn: 'Clearance / Markdown',
      descVi: 'Đề xuất giảm giá tồn chậm/Aging >6M, tính Margin & Brand Manager duyệt',
      descEn: 'Slow-moving markdown proposals, margin impact & Brand Mgr approval',
      icon: Tag,
      gradient: 'bg-gradient-to-br from-[#C97B35] to-[#8F4F1B]',
    },
    {
      id: 'npd',
      labelVi: 'NPD & Duyệt Mẫu (RACI #1)',
      labelEn: 'NPD & Sample Pipeline',
      descVi: '6 cổng phát triển SP mới: CMF, 2D/3D, Mẫu ≤3 vòng, Bao bì & tạo SKU/PO',
      descEn: '6-stage NPD workflow: CMF, 2D/3D, sampling, packaging & SKU/PO sync',
      icon: Layers,
      gradient: 'bg-gradient-to-br from-[#6B3E75] to-[#412149]',
    },
    {
      id: 'suppliers',
      labelVi: 'Hồ sơ Nhà Cung Cấp',
      labelEn: 'Supplier Directory',
      descVi: 'Danh bạ 26+ NCC chuẩn hóa: pháp lý, MST, ngân hàng & điều khoản',
      descEn: 'Standardized supplier master: legal, tax code, banking & terms',
      icon: Building2,
      gradient: 'bg-gradient-to-br from-[#5B4636] to-[#3B281A]',
    },
  ].filter(tile => canDo(user, `merchandise.${tile.id}`, 'view'));

  if (!subTab) {
    return (
      <SubModuleLauncher
        title={t('Đặt hàng & Nhà cung cấp (PO)', 'Merchandise & Purchasing')}
        subtitle={t(
          'Chọn phân hệ con để quản lý đơn đặt hàng PO, hồ sơ NCC hoặc hoạch định tồn an toàn.',
          'Select a workspace for Purchase Orders, Suppliers, or Safety Stock planning.'
        )}
        tiles={merchTiles}
        onSelect={(id) => setSubTab(id as any)}
      />
    );
  }

  return (
    <div className="space-y-4">
      <SubModuleHeaderBar
        moduleLabel={t('Product', 'Product')}
        currentLabel={merchTiles.find(x => x.id === subTab)?.[lang === 'en' ? 'labelEn' : 'labelVi'] || subTab}
        onBack={() => (onNavigate ? onNavigate('dept_product') : setSubTab(null))}
        siblings={merchTiles.map(x => ({ id: x.id, label: lang === 'en' ? x.labelEn : x.labelVi }))}
        activeId={subTab}
        onSelectSibling={(id) => setSubTab(id as any)}
        rightSlot={onNavigate ? (
          <>
            <button
              type="button"
              onClick={() => onNavigate('warehouse', { subTab: 'slips' })}
              className="px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white text-[#3B281A] text-xs font-semibold hover:bg-[#FAF7F2] inline-flex items-center gap-1 cursor-pointer"
            >
              <Warehouse className="w-3.5 h-3.5 text-[#224B85]" />
              {t('Kho 9005 (NK)', 'WH 9005')}
              <ArrowUpRight className="w-3 h-3 opacity-60" />
            </button>
            <button
              type="button"
              onClick={() => onNavigate('master')}
              className="px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white text-[#3B281A] text-xs font-semibold hover:bg-[#FAF7F2] inline-flex items-center gap-1 cursor-pointer"
            >
              <BookOpen className="w-3.5 h-3.5 text-[#234E36]" />
              {t('Master SKU', 'Master SKU')}
              <ArrowUpRight className="w-3 h-3 opacity-60" />
            </button>
          </>
        ) : undefined}
      />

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

      {/* Sub-tab 4: Supplier AP Aging & Contracts / NDA */}
      {subTab === 'ap' && (
        <Suspense
          fallback={
            <div className="p-8 text-center text-xs text-[#6e5543] bg-white rounded-xl border border-[#E6DDD1]">
              {t('Đang tải Công nợ NCC & Hợp đồng/NDA...', 'Loading Supplier AP & Contracts...')}
            </div>
          }
        >
          <ApContractsPanel user={user} onToast={onToast} />
        </Suspense>
      )}

      {/* Sub-tab 5: Clearance / Markdown Proposals (RACI #5) */}
      {subTab === 'clearance' && (
        <Suspense
          fallback={
            <div className="p-8 text-center text-xs text-[#6e5543] bg-white rounded-xl border border-[#E6DDD1]">
              {t('Đang tải Đề xuất Clearance / Xả hàng...', 'Loading Clearance Proposals...')}
            </div>
          }
        >
          <ClearancePanel
            user={user}
            onToast={onToast}
            prefill={pendingClearancePrefill}
            onClearPrefill={() => setPendingClearancePrefill(null)}
          />
        </Suspense>
      )}

      {/* Sub-tab 6: NPD Pipeline & Sample Approval (RACI #1) */}
      {subTab === 'npd' && (
        <Suspense
          fallback={
            <div className="p-8 text-center text-xs text-[#6e5543] bg-white rounded-xl border border-[#E6DDD1]">
              {t('Đang tải NPD Pipeline & Duyệt Mẫu...', 'Loading NPD Pipeline...')}
            </div>
          }
        >
          <NpdPipelinePanel
            user={user}
            onToast={onToast}
            onCreatePoFromNpd={prefill => {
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
