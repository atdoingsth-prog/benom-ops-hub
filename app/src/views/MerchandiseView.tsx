import React, { lazy, Suspense, useEffect, useState } from 'react';
import {
  ArrowUpRight, Award, BookOpen, Building2, Calendar, Factory, Layers, PackagePlus,
  ShieldCheck, ShoppingBag, Sparkles, Store, Tag, Wallet, Warehouse,
} from 'lucide-react';
import { AuthUser, canDo, NavIntent, PrintDoc } from '../api';
import { useI18n } from '../i18n';
import { readSavedTab, writeSavedTab } from '../utils/tabPersistence';
import SubModuleLauncher, { SubModuleHeaderBar } from '../components/SubModuleLauncher';
import type { PoPrefillPayload } from '../components/PurchaseOrderFormModal';
import type { PurchaseSeason } from '../components/SupplierOrderModal';

const ProductPortfolioPanel = lazy(() => import('../components/ProductPortfolioPanel'));
const PurchaseOrderPanel = lazy(() => import('../components/PurchaseOrderPanel'));
const PurchaseOrdersPanel = lazy(() => import('../components/PurchaseOrdersPanel'));
const PoDeliveryCalendarPanel = lazy(() => import('../components/PoDeliveryCalendarPanel'));
const PoCatalogMasterPanel = lazy(() => import('../components/PoCatalogMasterPanel'));
const SupplierDirectoryPanel = lazy(() => import('../components/SupplierDirectoryPanel'));
const SupplierEvaluationPanel = lazy(() => import('../components/SupplierEvaluationPanel'));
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

type TopMerchMode = 'portfolio' | 'hub' | 'po' | 'suppliers' | 'evaluation' | 'clearance' | 'npd';
type PoInnerTab = 'list' | 'calendar' | 'ap' | 'trading_master' | 'factory_master' | 'planning';
type SupplierInnerTab = 'directory' | 'contracts';

function getDefaultSeason(): PurchaseSeason {
  const m = new Date(Date.now() + 7 * 3600000).getUTCMonth() + 1;
  if (m === 11) return 'PEAK_BF';
  if (m === 12 || m === 1) return 'PEAK_TET';
  return 'NORMAL';
}

function resolveInitialState(navIntent?: NavIntent | null): {
  mode: TopMerchMode;
  poTab: PoInnerTab;
  supTab: SupplierInnerTab;
} {
  const st = navIntent?.subTab;
  if (st === 'portfolio') return { mode: 'portfolio', poTab: 'list', supTab: 'directory' };
  if (st === 'clearance' || navIntent?.prefillClearance) return { mode: 'clearance', poTab: 'list', supTab: 'directory' };
  if (st === 'npd') return { mode: 'npd', poTab: 'list', supTab: 'directory' };
  if (st === 'orders' || st === 'po' || navIntent?.openPoId || navIntent?.prefillNewPo) return { mode: 'po', poTab: 'list', supTab: 'directory' };
  if (st === 'calendar') return { mode: 'po', poTab: 'calendar', supTab: 'directory' };
  if (st === 'planning' || navIntent?.openSupplierModal) return { mode: 'po', poTab: 'planning', supTab: 'directory' };
  if (st === 'ap') return { mode: 'po', poTab: 'ap', supTab: 'directory' };
  if (st === 'contracts') return { mode: 'suppliers', poTab: 'list', supTab: 'contracts' };
  if (st === 'suppliers') return { mode: 'suppliers', poTab: 'list', supTab: 'directory' };
  if (st === 'evaluation') return { mode: 'evaluation', poTab: 'list', supTab: 'directory' };
  return { mode: 'hub', poTab: 'list', supTab: 'directory' };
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

  const init = resolveInitialState(navIntent);
  const hasExplicitIntent = Boolean(navIntent?.subTab || navIntent?.openPoId || navIntent?.prefillNewPo || navIntent?.prefillClearance || navIntent?.openSupplierModal);
  const [mode, setModeState] = useState<TopMerchMode>(() => {
    if (hasExplicitIntent) return init.mode;
    return readSavedTab<TopMerchMode>('merch:mode', ['hub', 'po', 'suppliers', 'evaluation', 'portfolio', 'clearance', 'npd']) || init.mode;
  });
  const [poTab, setPoTabState] = useState<PoInnerTab>(() => {
    if (hasExplicitIntent) return init.poTab;
    return readSavedTab<PoInnerTab>('merch:poTab', ['list', 'calendar', 'ap', 'trading_master', 'factory_master', 'planning']) || init.poTab;
  });
  const [supTab, setSupTabState] = useState<SupplierInnerTab>(() => {
    if (hasExplicitIntent) return init.supTab;
    return readSavedTab<SupplierInnerTab>('merch:supTab', ['directory', 'contracts']) || init.supTab;
  });
  const setMode = (v: TopMerchMode) => { setModeState(v); writeSavedTab('merch:mode', v); };
  const setPoTab = (v: PoInnerTab) => { setPoTabState(v); writeSavedTab('merch:poTab', v); };
  const setSupTab = (v: SupplierInnerTab) => { setSupTabState(v); writeSavedTab('merch:supTab', v); };

  const [season, setSeason] = useState<PurchaseSeason>(getDefaultSeason);
  const [refreshKey, setRefreshKey] = useState(0);
  const [supplierModal, setSupplierModal] = useState<{
    supplierName: string;
    supplierCode?: string;
    focusBarcode?: string;
  } | null>(null);
  const [pendingPoPrefill, setPendingPoPrefill] = useState<PoPrefillPayload | null>(
    () => navIntent?.prefillNewPo || null
  );
  const [pendingOpenPoId, setPendingOpenPoId] = useState<number | null>(
    () => navIntent?.openPoId || null
  );
  const [apSearchInit, setApSearchInit] = useState<string>('');
  const [pendingClearancePrefill, setPendingClearancePrefill] = useState<NavIntent['prefillClearance'] | null>(
    () => navIntent?.prefillClearance || null
  );

  useEffect(() => {
    if (!navIntent?.nonce) return;
    const intent = navIntent;
    onConsumeIntent?.();
    const next = resolveInitialState(intent);
    setMode(next.mode);
    setPoTab(next.poTab);
    setSupTab(next.supTab);
    if (intent.prefillNewPo) setPendingPoPrefill(intent.prefillNewPo);
    if (intent.openPoId) setPendingOpenPoId(intent.openPoId);
    if (intent.prefillClearance) setPendingClearancePrefill(intent.prefillClearance);
    if (intent.openSupplierModal) setSupplierModal(intent.openSupplierModal);
  }, [navIntent?.nonce]);

  const canSeePo =
    canDo(user, 'merchandise.orders', 'view') ||
    canDo(user, 'merchandise.planning', 'view') ||
    canDo(user, 'merchandise.ap', 'view');
  const canSeeSuppliers =
    canDo(user, 'merchandise.suppliers', 'view') ||
    canDo(user, 'merchandise.ap', 'view');
  const canSeeEvaluation =
    canDo(user, 'merchandise.evaluation', 'view') ||
    canDo(user, 'merchandise.suppliers', 'view') ||
    canDo(user, 'merchandise', 'view');

  const [evalSupplierCode, setEvalSupplierCode] = useState<string | undefined>(undefined);

  // Inside Merchandise Hub: 3 interconnected pillars (PO · Supplier Directory · Supplier Evaluation)
  const merchHubTiles = [
    ...(canSeePo ? [{
      id: 'po',
      labelVi: 'Đơn Đặt Hàng (PO)',
      labelEn: 'Purchase Orders (PO)',
      descVi: 'Quản lý PO, Lịch giao hàng (Delivery Calendar), Tồn an toàn (Safety Stock) & Công nợ NCC (Supplier AP)',
      descEn: 'PO list, Delivery Calendar, Safety Stock planning & Supplier AP payment schedule',
      icon: ShoppingBag,
      gradient: 'bg-gradient-to-br from-[#7B4B94] to-[#4E2C61]',
    }] : []),
    ...(canSeeSuppliers ? [{
      id: 'suppliers',
      labelVi: 'Hồ sơ Nhà Cung Cấp (Supplier Directory)',
      labelEn: 'Supplier Directory & Contracts',
      descVi: 'Danh bạ NCC chuẩn hóa + Hợp đồng, NDA & Chứng nhận Pháp lý SP (ATTP / Công bố SP trước khi mở PO)',
      descEn: 'Standardized Supplier Directory + Contracts, NDA & Product Legal Certifications (Pre-PO Gate)',
      icon: Building2,
      gradient: 'bg-gradient-to-br from-[#5B4636] to-[#3B281A]',
    }] : []),
    ...(canSeeEvaluation ? [{
      id: 'evaluation',
      labelVi: 'Đánh giá Nhà Cung Cấp (Scorecard)',
      labelEn: 'Supplier Evaluation & Scorecard',
      descVi: 'Xếp hạng 27 NCC (70% Định lượng + 30% Định tính), Heatmap SKU T1–T12, GMROI, Lead Time & Đối soát PO/Cloud 2025–2026',
      descEn: '27-Supplier Scorecard (70/30), T1–T12 SKU Heatmap, GMROI, Lead Time & 2025–2026 PO/Cloud Ledger',
      icon: Award,
      gradient: 'bg-gradient-to-br from-[#234E36] to-[#163323]',
    }] : []),
  ];

  // Top-level Product sibling shortcuts
  const productSiblings = [
    ...(canDo(user, 'merchandise.portfolio', 'view') ? [{ id: 'portfolio', label: t('Ma trận Danh mục (Bubble)', 'Portfolio Bubble') }] : []),
    ...((canSeePo || canSeeSuppliers) ? [{ id: 'hub', label: t('Merchandise (PO & NCC)', 'Merchandise') }] : []),
    ...(canDo(user, 'merchandise.clearance', 'view') ? [{ id: 'clearance', label: t('Clearance (RACI #5)', 'Clearance') }] : []),
    ...(canDo(user, 'merchandise.npd', 'view') ? [{ id: 'npd', label: t('NPD & Mẫu (RACI #1)', 'NPD Pipeline') }] : []),
  ];

  const rightLinks = onNavigate ? (
    <>
      <button
        type="button"
        onClick={() => onNavigate('warehouse')}
        className="px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white text-[#3B281A] text-xs font-semibold hover:bg-[#FAF7F2] inline-flex items-center gap-1 cursor-pointer"
      >
        <Warehouse className="w-3.5 h-3.5 text-[#224B85]" />
        {t('Warehouse & Cloud', 'Warehouse & Cloud')}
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
  ) : undefined;

  // ── 1. Merchandise Hub (2 Pillars: PO & Supplier Directory) ─────────────────
  if (mode === 'hub') {
    return (
      <div className="space-y-4">
        <SubModuleHeaderBar
          moduleLabel={t('Product', 'Product')}
          currentLabel={t('Merchandise (PO & NCC)', 'Merchandise')}
          onBack={() => (onNavigate ? onNavigate('dept_product') : undefined)}
          siblings={productSiblings}
          activeId="hub"
          onSelectSibling={(id) => setMode(id as TopMerchMode)}
          rightSlot={rightLinks}
        />
        <SubModuleLauncher
          title={t('Merchandise — Quản trị Mua hàng & Nhà cung cấp', 'Merchandise — Purchasing & Suppliers')}
          subtitle={t(
            'Chọn Đơn Đặt Hàng (PO · Lịch giao · Safety Stock · Supplier AP), Hồ sơ Nhà Cung Cấp (Danh bạ · Hợp đồng & Pháp lý) hoặc Đánh giá Nhà Cung Cấp (Scorecard 70/30 · Heatmap T1–T12).',
            'Select Purchase Orders, Supplier Directory (Contracts & Compliance), or Supplier Evaluation (70/30 Scorecard & T1–T12 Heatmap).'
          )}
          tiles={merchHubTiles}
          onSelect={(id) => {
            if (id === 'po') { setMode('po'); setPoTab('list'); }
            else if (id === 'suppliers') { setMode('suppliers'); setSupTab('directory'); }
            else if (id === 'evaluation') { setEvalSupplierCode(undefined); setMode('evaluation'); }
          }}
        />
      </div>
    );
  }

  // ── 2. Merchandise -> PO (List | Delivery Calendar | Safety Stock | Supplier AP) ──
  if (mode === 'po') {
    const allPoSubTabs: Array<{ id: PoInnerTab; label: string; icon: any; visible: boolean }> = [
      { id: 'list', label: t('PO Tracking & Template', 'PO Tracking & Template'), icon: ShoppingBag, visible: canDo(user, 'merchandise.orders', 'view') },
      { id: 'calendar', label: t('Delivery Calendar', 'Delivery Calendar'), icon: Calendar, visible: canDo(user, 'merchandise.orders', 'view') },
      { id: 'ap', label: t('Payment (Tracking & Terms)', 'Payment (Tracking & Terms)'), icon: Wallet, visible: canDo(user, 'merchandise.ap', 'view') },
      { id: 'trading_master', label: t('Trading Master (Traffic)', 'Trading Master'), icon: Store, visible: canDo(user, 'merchandise.orders', 'view') },
      { id: 'factory_master', label: t('Factory Master (Mfg)', 'Factory Master'), icon: Factory, visible: canDo(user, 'merchandise.orders', 'view') },
      { id: 'planning', label: t('Safety Stock', 'Safety Stock'), icon: PackagePlus, visible: canDo(user, 'merchandise.planning', 'view') },
    ];
    const poSubTabs = allPoSubTabs.filter(x => x.visible);

    return (
      <div className="space-y-4">
        <SubModuleHeaderBar
          moduleLabel={t('Product › Merchandise', 'Product › Merchandise')}
          currentLabel={t('Đơn Đặt Hàng (PO)', 'Purchase Orders (PO)')}
          onBack={() => setMode('hub')}
          siblings={merchHubTiles.map(x => ({ id: x.id, label: lang === 'en' ? x.labelEn : x.labelVi }))}
          activeId="po"
          onSelectSibling={(id) => {
            if (id === 'suppliers') { setMode('suppliers'); setSupTab('directory'); }
            else if (id === 'evaluation') { setEvalSupplierCode(undefined); setMode('evaluation'); }
          }}
          rightSlot={rightLinks}
        />

        {/* Pill Sub-Tab Bar inside PO (unified benom hub 3.0 Warm Paper strip) */}
        <div className="bg-[#FFFDF9] rounded-2xl border border-[#E6DDD1] p-1.5 flex flex-wrap items-center gap-1.5 shadow-[0_4px_14px_-10px_rgba(59,40,26,0.12)]">
          {poSubTabs.map(st => {
            const Icon = st.icon;
            const active = poTab === st.id;
            return (
              <button
                key={st.id}
                type="button"
                onClick={() => setPoTab(st.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer ${
                  active
                    ? 'bg-[#3B281A] text-[#FFFDF9] shadow-xs'
                    : 'text-[#6E5543] hover:bg-[#F8F4EC] hover:text-[#3B281A]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {st.label}
              </button>
            );
          })}
        </div>

        {poTab === 'list' && (
          <Suspense fallback={<div className="p-8 text-center text-xs text-[#6e5543] bg-white rounded-xl border border-[#E6DDD1]">{t('Đang tải danh sách Đơn Đặt Hàng (PO)...', 'Loading Purchase Orders...')}</div>}>
            <PurchaseOrdersPanel
              user={user}
              onToast={onToast}
              onPrint={onPrint}
              onNavigate={onNavigate}
              onOpenPaymentTracking={(poNo) => {
                setApSearchInit(poNo);
                setPoTab('ap');
              }}
              prefillPo={pendingPoPrefill}
              openPoId={pendingOpenPoId}
              onConsumedPrefill={() => {
                setPendingPoPrefill(null);
                setPendingOpenPoId(null);
              }}
            />
          </Suspense>
        )}

        {poTab === 'calendar' && (
          <Suspense fallback={<div className="p-8 text-center text-xs text-[#6e5543] bg-white rounded-xl border border-[#E6DDD1]">{t('Đang tải Lịch Giao Hàng PO...', 'Loading PO Delivery Calendar...')}</div>}>
            <PoDeliveryCalendarPanel
              user={user}
              onToast={onToast}
              onOpenPo={(poId) => {
                setPendingOpenPoId(poId);
                setPoTab('list');
              }}
              onCreateNewPo={() => {
                setPendingPoPrefill({ po_category: 'FACTORY' });
                setPoTab('list');
              }}
            />
          </Suspense>
        )}

        {poTab === 'planning' && (
          <Suspense fallback={<div className="p-8 text-center text-xs text-[#6e5543] bg-white rounded-xl border border-[#E6DDD1]">{t('Đang tải Tồn An Toàn & Đề xuất PO...', 'Loading Safety Stock & Planning...')}</div>}>
            <PurchaseOrderPanel
              season={season}
              onChangeSeason={setSeason}
              onOpenSupplierOrder={setSupplierModal}
              onToast={onToast}
              refreshKey={refreshKey}
            />
          </Suspense>
        )}

        {poTab === 'ap' && (
          <Suspense fallback={<div className="p-8 text-center text-xs text-[#6e5543] bg-white rounded-xl border border-[#E6DDD1]">{t('Đang tải Công nợ NCC (Supplier AP)...', 'Loading Supplier AP...')}</div>}>
            <ApContractsPanel user={user} onToast={onToast} mode="ap" initialSearch={apSearchInit} onPrint={onPrint} />
          </Suspense>
        )}

        {(poTab === 'trading_master' || poTab === 'factory_master') && (
          <Suspense fallback={<div className="p-8 text-center text-xs text-[#6e5543] bg-white rounded-xl border border-[#E6DDD1]">{t('Đang tải danh mục Master...', 'Loading Master Catalog...')}</div>}>
            <PoCatalogMasterPanel
              catalogType={poTab === 'factory_master' ? 'FACTORY' : 'TRADING'}
              canCreatePo={canDo(user, 'merchandise', 'create')}
              canEditMaster={canDo(user, 'master', 'update') || canDo(user, 'merchandise', 'update') || canDo(user, 'merchandise.orders', 'update')}
              onCreatePo={(prefill) => {
                setPendingPoPrefill(prefill);
                setPoTab('list');
              }}
              onNavigate={onNavigate}
              onToast={onToast}
            />
          </Suspense>
        )}

        {/* Lazy Supplier Order Modal */}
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
                setPoTab('list');
              }}
            />
          </Suspense>
        )}
      </div>
    );
  }

  // ── 3. Merchandise -> Supplier Directory (Directory | Contracts & Legal Compliance) ──
  if (mode === 'suppliers') {
    return (
      <div className="space-y-4">
        <SubModuleHeaderBar
          moduleLabel={t('Product › Merchandise', 'Product › Merchandise')}
          currentLabel={t('Hồ sơ Nhà Cung Cấp', 'Supplier Directory')}
          onBack={() => setMode('hub')}
          siblings={merchHubTiles.map(x => ({ id: x.id, label: lang === 'en' ? x.labelEn : x.labelVi }))}
          activeId="suppliers"
          onSelectSibling={(id) => {
            if (id === 'po') { setMode('po'); setPoTab('list'); }
            else if (id === 'evaluation') { setEvalSupplierCode(undefined); setMode('evaluation'); }
          }}
          rightSlot={rightLinks}
        />

        {/* 2-Pill Sub-Tab Bar inside Supplier Directory */}
        <div className="bg-white rounded-xl border border-[#E6DDD1] p-1.5 flex flex-wrap items-center gap-1.5 shadow-xs">
          <button
            type="button"
            onClick={() => setSupTab('directory')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer ${
              supTab === 'directory' ? 'bg-[#3B281A] text-white shadow-xs' : 'text-[#4E3828] hover:bg-[#FAF7F2]'
            }`}
          >
            <Building2 className="w-3.5 h-3.5" />
            {t('Danh bạ Nhà Cung Cấp (Directory)', 'Supplier Directory')}
          </button>
          <button
            type="button"
            onClick={() => setSupTab('contracts')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer ${
              supTab === 'contracts' ? 'bg-[#3B281A] text-white shadow-xs' : 'text-[#4E3828] hover:bg-[#FAF7F2]'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            {t('Hợp đồng, NDA & Chứng nhận Pháp lý SP', 'Contracts, NDA & Legal Compliance')}
          </button>
        </div>

        {supTab === 'directory' && (
          <Suspense fallback={<div className="p-8 text-center text-xs text-[#6e5543] bg-white rounded-xl border border-[#E6DDD1]">{t('Đang tải Hồ Sơ Nhà Cung Cấp...', 'Loading Supplier Directory...')}</div>}>
            <SupplierDirectoryPanel
              user={user}
              onToast={onToast}
              onNavigate={onNavigate}
              onCreatePo={prefill => {
                setPendingPoPrefill(prefill);
                setMode('po');
                setPoTab('list');
              }}
            />
          </Suspense>
        )}

        {supTab === 'contracts' && (
          <Suspense fallback={<div className="p-8 text-center text-xs text-[#6e5543] bg-white rounded-xl border border-[#E6DDD1]">{t('Đang tải Hợp đồng & Hồ sơ Pháp lý SP...', 'Loading Contracts & Product Legal Certs...')}</div>}>
            <ApContractsPanel user={user} onToast={onToast} mode="contracts" />
          </Suspense>
        )}
      </div>
    );
  }

  // ── 3B. Merchandise -> Supplier Evaluation & Scorecard (3-way linked) ────────
  if (mode === 'evaluation') {
    return (
      <div className="space-y-4">
        <SubModuleHeaderBar
          moduleLabel={t('Product › Merchandise', 'Product › Merchandise')}
          currentLabel={t('Đánh giá Nhà Cung Cấp (Scorecard)', 'Supplier Evaluation')}
          onBack={() => setMode('hub')}
          siblings={merchHubTiles.map(x => ({ id: x.id, label: lang === 'en' ? x.labelEn : x.labelVi }))}
          activeId="evaluation"
          onSelectSibling={(id) => {
            if (id === 'po') { setMode('po'); setPoTab('list'); }
            else if (id === 'suppliers') { setMode('suppliers'); setSupTab('directory'); }
          }}
          rightSlot={rightLinks}
        />

        <Suspense fallback={<div className="p-8 text-center text-xs text-[#6e5543] bg-white rounded-xl border border-[#E6DDD1]">{t('Đang tải phân hệ Đánh giá Nhà Cung Cấp...', 'Loading Supplier Evaluation...')}</div>}>
          <SupplierEvaluationPanel
            user={user}
            onToast={onToast}
            onNavigate={onNavigate}
            initialSupplierCode={evalSupplierCode}
            onCreatePo={prefill => {
              setPendingPoPrefill(prefill);
              setMode('po');
              setPoTab('list');
            }}
            onOpenSupplierDirectory={() => {
              setMode('suppliers');
              setSupTab('directory');
            }}
            onOpenPaymentAp={() => {
              setMode('po');
              setPoTab('ap');
            }}
            onProposeClearance={prefill => {
              setPendingClearancePrefill(prefill);
              setMode('clearance');
            }}
          />
        </Suspense>
      </div>
    );
  }

  // ── 4. Top-level Product Siblings: Portfolio Bubble, Clearance, NPD ──────────
  const currentTitle =
    mode === 'portfolio'
      ? t('Ma trận Danh mục (Bubble)', 'Portfolio Bubble Matrix')
      : mode === 'clearance'
        ? t('Clearance / Xả hàng (RACI #5)', 'Clearance / Markdown')
        : t('NPD & Duyệt Mẫu (RACI #1)', 'NPD & Sample Pipeline');

  return (
    <div className="space-y-4">
      <SubModuleHeaderBar
        moduleLabel={t('Product', 'Product')}
        currentLabel={currentTitle}
        onBack={() => (onNavigate ? onNavigate('dept_product') : setMode('hub'))}
        siblings={productSiblings}
        activeId={mode}
        onSelectSibling={(id) => setMode(id as TopMerchMode)}
        rightSlot={rightLinks}
      />

      {mode === 'portfolio' && (
        <Suspense fallback={<div className="p-8 text-center text-xs text-[#6e5543] bg-white rounded-xl border border-[#E6DDD1]">{t('Đang tải Ma trận Danh mục & Xu hướng Sản phẩm...', 'Loading Product Portfolio Bubble Matrix...')}</div>}>
          <ProductPortfolioPanel onToast={onToast} onNavigate={onNavigate} />
        </Suspense>
      )}

      {mode === 'clearance' && (
        <Suspense fallback={<div className="p-8 text-center text-xs text-[#6e5543] bg-white rounded-xl border border-[#E6DDD1]">{t('Đang tải Đề xuất Clearance / Xả hàng...', 'Loading Clearance Proposals...')}</div>}>
          <ClearancePanel
            user={user}
            onToast={onToast}
            prefill={pendingClearancePrefill}
            onClearPrefill={() => setPendingClearancePrefill(null)}
          />
        </Suspense>
      )}

      {mode === 'npd' && (
        <Suspense fallback={<div className="p-8 text-center text-xs text-[#6e5543] bg-white rounded-xl border border-[#E6DDD1]">{t('Đang tải NPD Pipeline & Duyệt Mẫu...', 'Loading NPD Pipeline...')}</div>}>
          <NpdPipelinePanel
            user={user}
            onToast={onToast}
            onCreatePoFromNpd={prefill => {
              setPendingPoPrefill(prefill);
              setMode('po');
              setPoTab('list');
            }}
            onCreatePrFromNpd={prefill => {
              if (onNavigate) onNavigate('opex', { prefillPr: prefill } as any);
            }}
          />
        </Suspense>
      )}
    </div>
  );
}
