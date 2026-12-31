import React, { lazy, Suspense, useEffect, useState } from 'react';
import {
  ArrowUpRight, ClipboardCheck, Clock, Download, FileSpreadsheet,
  PackagePlus, ShoppingBag, Store, UploadCloud, Warehouse, Wrench
} from 'lucide-react';
import { apiDownload, apiGet, apiUpload, AuthUser, canDo, fmtMonth, fmtNum, fmtVnd, NavIntent, normalizeRole, PrintDoc } from '../api';
import { useI18n } from '../i18n';
import { readSavedTab, writeSavedTab } from '../utils/tabPersistence';
import SubModuleLauncher, { SubModuleHeaderBar } from '../components/SubModuleLauncher';

const SparePartsPanel = lazy(() => import('../components/SparePartsPanel'));
const Wh9005MaxStackPanel = lazy(() => import('../components/Wh9005MaxStackPanel'));
const Wh9005DrilldownPanel = lazy(() => import('../components/Wh9005DrilldownPanel'));
const Store3001WarehousePanel = lazy(() => import('../components/Store3001WarehousePanel'));
const Store1001Panel = lazy(() => import('../components/Store1001Panel'));
const AgingStockPanel = lazy(() => import('../components/AgingStockPanel'));
const WarehouseSlipsPanel = lazy(() => import('../components/WarehouseSlipsPanel'));

type TopWhTab = 'wh9005' | 'store3001' | 'store1001' | 'aging' | 'spare_parts';
type Wh9005SubMode = 'slips' | 'stock' | 'max_stack' | 'reconcile';

interface Props {
  user: AuthUser;
  onToast: (msg: string, tone?: 'ok' | 'err') => void;
  onPrint: (doc: PrintDoc) => void;
  onNavigate?: (tab: string, intent?: NavIntent) => void;
  navIntent?: NavIntent | null;
  onConsumeIntent?: () => void;
}

export default function WarehouseErpView({ user, onToast, onPrint, onNavigate, navIntent, onConsumeIntent }: Props) {
  const { lang, t, pName } = useI18n();
  const canEditSlips = canDo(user, 'warehouse', 'create') || canDo(user, 'warehouse', 'update');
  const canExportWarehouse = canDo(user, 'warehouse', 'export');
  const isKtvRestricted = normalizeRole(user.role) === 'KTV' && !canDo(user, 'warehouse', 'create') && !canDo(user, 'warehouse', 'export');

  const [subTab, setSubTabState] = useState<TopWhTab | null>(() => {
    if (isKtvRestricted) return 'spare_parts';
    if (navIntent?.subTab) {
      if (['slips', 'max_stack', 'reconcile', 'wh9005'].includes(navIntent.subTab)) return 'wh9005';
      if (['store3001', 'store1001', 'aging', 'spare_parts'].includes(navIntent.subTab)) return navIntent.subTab as TopWhTab;
    }
    if (navIntent?.openSlipId || navIntent?.openSlipNo) return 'wh9005';
    return readSavedTab<TopWhTab>('warehouse:subTab', ['wh9005', 'store3001', 'store1001', 'aging', 'spare_parts']);
  });
  const [wh9005Sub, setWh9005SubState] = useState<Wh9005SubMode>(() => {
    if (navIntent?.subTab && ['slips', 'max_stack', 'reconcile'].includes(navIntent.subTab)) {
      return navIntent.subTab as Wh9005SubMode;
    }
    return readSavedTab<Wh9005SubMode>('warehouse:wh9005Sub', ['slips', 'max_stack', 'reconcile']) || 'slips';
  });
  const setSubTab = (v: TopWhTab | null) => {
    setSubTabState(v);
    writeSavedTab('warehouse:subTab', v);
  };
  const setWh9005Sub = (v: Wh9005SubMode) => {
    setWh9005SubState(v);
    writeSavedTab('warehouse:wh9005Sub', v);
  };

  const [agingInitStore, setAgingInitStore] = useState<'ALL' | '3001' | '9005'>('ALL');
  const [agingIntent, setAgingIntent] = useState<{ search?: string; masterCategory?: string; productFamily?: string; nonce: number } | null>(null);
  const [wh9005Meta, setWh9005Meta] = useState<any>(null);
  const [selSup9005, setSelSup9005] = useState('ALL');
  const [store3001SubInit, setStore3001SubInit] = useState<'slips' | 'stock' | 'alerts' | undefined>(undefined);
  const [selSup3001Init, setSelSup3001Init] = useState<string | undefined>(undefined);
  const [openSlipTrigger, setOpenSlipTrigger] = useState<{ id?: number; slipNo?: string; nonce: number } | null>(null);

  // Reconcile State
  const [recUploading, setRecUploading] = useState(false);
  const [recExporting, setRecExporting] = useState(false);
  const [recData, setRecData] = useState<any>(null);
  const [onlyDiff, setOnlyDiff] = useState(true);

  useEffect(() => {
    if (subTab === 'wh9005' && !wh9005Meta) {
      apiGet('/api/warehouse/summary?store=9005', { cacheMs: 30000 })
        .then(res => setWh9005Meta(res?.wh9005 || null))
        .catch(() => {});
    }
  }, [subTab, wh9005Meta]);

  // Cross-module deep-link consumer
  useEffect(() => {
    if (!navIntent?.nonce) return;
    const intent = navIntent;
    onConsumeIntent?.();
    if (intent.subTab === 'wh9005') {
      setSubTab('wh9005');
      if (intent.wh9005Sub) setWh9005Sub(intent.wh9005Sub);
      if (intent.selectedSupplier) setSelSup9005(intent.selectedSupplier);
    } else if (intent.subTab === 'slips' || intent.openSlipId || intent.openSlipNo) {
      setSubTab('wh9005');
      setWh9005Sub('slips');
      if (intent.openSlipId || intent.openSlipNo) {
        setOpenSlipTrigger({ id: intent.openSlipId, slipNo: intent.openSlipNo, nonce: Date.now() });
      }
    } else if (intent.subTab === 'max_stack') {
      setSubTab('wh9005');
      setWh9005Sub('max_stack');
    } else if (intent.subTab === 'reconcile') {
      setSubTab('wh9005');
      setWh9005Sub('reconcile');
    } else if (intent.subTab === 'store3001') {
      setSubTab('store3001');
      if (intent.store3001Sub) setStore3001SubInit(intent.store3001Sub);
      if (intent.selectedSupplier) setSelSup3001Init(intent.selectedSupplier);
    } else if (intent.subTab === 'store1001') {
      setSubTab('store1001');
    } else if (intent.subTab === 'aging') {
      setSubTab('aging');
      if (intent.agingStore) setAgingInitStore(intent.agingStore);
      if (intent.agingSearch || intent.agingMasterCategory || intent.agingProductFamily) {
        setAgingIntent({
          search: intent.agingSearch,
          masterCategory: intent.agingMasterCategory,
          productFamily: intent.agingProductFamily,
          nonce: Date.now(),
        });
      }
    } else if (intent.subTab === 'spare_parts') {
      setSubTab('spare_parts');
    }
  }, [navIntent?.nonce]);

  const handleReconcileFile = async (file: File | undefined) => {
    if (!file) return;
    setRecUploading(true);
    try {
      const res = await apiUpload('/api/toannhat/reconcile', file);
      setRecData(res);
      onToast(t(`Đối soát xong ${res.total_skus} SKU: Khớp ${res.matched}, Lệch ${res.mismatched}`, `Reconciled ${res.total_skus} SKUs: ${res.matched} matched, ${res.mismatched} mismatched`));
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      setRecUploading(false);
    }
  };

  const exportReconcileExcel = async () => {
    if (!recData) return;
    setRecExporting(true);
    try {
      await apiDownload(
        '/api/toannhat/reconcile/export',
        `Bien_Ban_Doi_Soat_Toan_Nhat_9005_${recData.erp_month || '2026'}.xlsx`,
        { erp_month: recData.erp_month, sheet_used: recData.sheet_used, comparison: recData.comparison }
      );
      onToast(t('Đã xuất Excel Biên bản Đối soát Toàn Nhất (HĐ 019-2026)!', 'Exported Toàn Nhất Reconciliation Report (.xlsx)!'));
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      setRecExporting(false);
    }
  };

  const whTiles = (isKtvRestricted
    ? [{
        id: 'spare_parts',
        labelVi: 'Kho Ngũ Kim (KTV)',
        labelEn: 'Spare Parts (Tech)',
        descVi: 'Quản lý ốc vít, phụ kiện & nhật ký xuất vật tư KTV',
        descEn: 'Screws, fittings & technician spare parts log',
        icon: Wrench,
        gradient: 'bg-gradient-to-br from-[#5B4636] to-[#3B281A]',
      }]
    : [
        {
          id: 'wh9005',
          labelVi: 'Kho 9005 (DC)',
          labelEn: 'Warehouse 9005 (DC)',
          descVi: 'Phiếu NK/XK 3 công đoạn, tồn kho, Max Stack & đối soát Toàn Nhất',
          descEn: '3-stage slips, stock chart, Max Stack & 3-way reconciliation',
          icon: Warehouse,
          gradient: 'bg-gradient-to-br from-[#2C64B3] to-[#1A3B6E]',
        },
        {
          id: 'store3001',
          labelVi: 'Store 3001',
          labelEn: 'Store 3001',
          descVi: 'Phiếu NK/XK hàng Traffic & tồn kho trưng bày tại cửa hàng',
          descEn: 'Traffic in/out slips & showroom display inventory',
          icon: Store,
          gradient: 'bg-gradient-to-br from-[#2F6B4A] to-[#1C422D]',
        },
        {
          id: 'store1001',
          labelVi: 'Store 1001 (Aeon BT)',
          labelEn: 'Store 1001 (Aeon BT)',
          descVi: 'Pop-up Aeon Mall Bình Tân: Tồn Pivot Scan & Doanh thu POS 20',
          descEn: 'Aeon Mall Binh Tan Pop-up: Pivot Scan stock & POS 20 revenue',
          icon: Store,
          gradient: 'bg-gradient-to-br from-[#B86F2D] to-[#7C4415]',
        },
        {
          id: 'aging',
          labelVi: 'Aging Stock (3001 & 9005)',
          labelEn: 'Aging Stock (3001 & 9005)',
          descVi: 'Tuổi tồn FIFO theo 6 giai đoạn & lịch sử PO nhập từng SKU',
          descEn: '6-stage FIFO stock age & SKU PO receipt history',
          icon: Clock,
          gradient: 'bg-gradient-to-br from-[#C97B35] to-[#8F4F1B]',
        },
        {
          id: 'spare_parts',
          labelVi: 'Kho Ngũ Kim (KTV)',
          labelEn: 'Spare Parts (Tech)',
          descVi: 'Quản lý ốc vít, phụ kiện & nhật ký xuất vật tư KTV',
          descEn: 'Screws, fittings & technician spare parts log',
          icon: Wrench,
          gradient: 'bg-gradient-to-br from-[#5B4636] to-[#3B281A]',
        },
      ]).filter(tile => canDo(user, `warehouse.${tile.id}`, 'view'));

  if (!subTab) {
    return (
      <SubModuleLauncher
        title={t('Kho vận & Cloud', 'Warehouse & Cloud')}
        subtitle={t(
          'Chọn phân hệ con để quản lý Kho 9005, Store 3001, Pop-up Store 1001, Aging Stock hoặc Kho Ngũ Kim.',
          'Select a workspace for DC 9005, Store 3001, Pop-up Store 1001, FIFO Aging Stock, or Spare Parts.'
        )}
        tiles={whTiles}
        onSelect={(id) => setSubTab(id as TopWhTab)}
      />
    );
  }

  return (
    <div className="space-y-4">
      <SubModuleHeaderBar
        moduleLabel={t('Kho vận & Cloud', 'Warehouse & Cloud')}
        currentLabel={whTiles.find(x => x.id === subTab)?.[lang === 'en' ? 'labelEn' : 'labelVi'] || subTab}
        onBack={() => setSubTab(null)}
        siblings={whTiles.map(x => ({ id: x.id, label: lang === 'en' ? x.labelEn : x.labelVi }))}
        activeId={subTab}
        onSelectSibling={(id) => setSubTab(id as TopWhTab)}
        rightSlot={
          onNavigate && canDo(user, 'merchandise', 'view') ? (
            <button
              type="button"
              onClick={() => onNavigate('merchandise', { subTab: 'orders' })}
              className="px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white text-[#3B281A] text-xs font-semibold hover:bg-[#FAF7F2] inline-flex items-center gap-1 cursor-pointer"
            >
              <ShoppingBag className="w-3.5 h-3.5 text-amber-800" />
              {t('Đặt hàng (PO)', 'Merchandise (PO)')}
              <ArrowUpRight className="w-3 h-3 opacity-60" />
            </button>
          ) : undefined
        }
      />

      {/* WH 9005 KPI Strip + Pill Sub-mode Switcher (matching Store 3001 UX/UI) */}
      {subTab === 'wh9005' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="bg-white rounded-xl p-3.5 border border-[#E6DDD1]">
              <div className="text-[11px] text-[#6e5543] font-medium flex items-center gap-1">
                <Warehouse className="w-3.5 h-3.5 text-[#224B85]" /> {t('Kho 9005', 'WH 9005')} ({wh9005Meta?.target_month ? fmtMonth(wh9005Meta.target_month) : '...'})
              </div>
              <div className="text-xl font-bold text-[#3B281A] mt-1">{fmtNum(wh9005Meta?.sku_count || 0)} SKU</div>
              <div className="text-[11px] text-[#6e5543]">{wh9005Meta?.suppliers?.length || 0} {t('NCC', 'Suppliers')}</div>
            </div>
            <div className="bg-white rounded-xl p-3.5 border border-[#E6DDD1]">
              <div className="text-[11px] text-[#6e5543] font-medium">{t('Tổng SL Tồn 9005', 'DC 9005 Total Qty')}</div>
              <div className="text-xl font-bold text-[#224B85] mt-1">{fmtNum(wh9005Meta?.total_qty || 0)} {t('sp', 'pcs')}</div>
              <div className="text-[11px] text-[#6e5543]">{t('Kho Toàn Nhất BD02', 'Toan Nhat BD02 DC')}</div>
            </div>
            <div className="bg-white rounded-xl p-3.5 border border-[#E6DDD1]">
              <div className="text-[11px] text-[#6e5543] font-medium">{t('Giá Trị Vốn Tồn 9005', 'DC 9005 Inventory Value')}</div>
              <div className="text-xl font-bold text-[#3B281A] mt-1">{fmtVnd(wh9005Meta?.total_cost || 0)}</div>
              <div className="text-[11px] text-[#6e5543]">{t('Theo Cloud cuối kỳ', 'Per Cloud closing stock')}</div>
            </div>
            <div className={`bg-white rounded-xl p-3.5 border ${(wh9005Meta?.utilization_pct || 0) > 100 ? 'border-[#9A2B26]' : 'border-[#E6DDD1]'}`}>
              <div className="text-[11px] text-[#6e5543] font-medium">{t('Diện Tích / Sức Chứa', 'Area / Capacity')}</div>
              <div className={`text-xl font-bold mt-1 ${(wh9005Meta?.utilization_pct || 0) > 100 ? 'text-[#9A2B26]' : 'text-[#234E36]'}`}>
                {wh9005Meta?.total_area_m2 || 0} / {wh9005Meta?.cap_m2 || 300} m²
              </div>
              <div className="text-[11px] text-[#6e5543]">{wh9005Meta?.utilization_pct || 0}% {t('công suất thuê', 'utilization')}</div>
            </div>
            <div className="bg-white rounded-xl p-3.5 border border-[#E6DDD1] flex flex-col justify-between">
              <div>
                <div className="text-[11px] text-[#6e5543] font-medium">{t('Tràn Sức Chứa', 'Overflow Blocks')}</div>
                <div className={`text-xl font-bold mt-1 ${(wh9005Meta?.overflow_blocks_50m2 || 0) > 0 ? 'text-[#9A2B26]' : 'text-[#234E36]'}`}>
                  {(wh9005Meta?.overflow_blocks_50m2 || 0) > 0 ? `+${wh9005Meta.overflow_blocks_50m2} block` : t('An toàn', 'Healthy')}
                </div>
              </div>
              <button
                type="button"
                onClick={() => { setAgingInitStore('9005'); setSubTab('aging'); }}
                className="mt-1 text-[11px] font-semibold text-[#3B281A] hover:underline inline-flex items-center gap-1 cursor-pointer"
              >
                <Clock className="w-3 h-3" /> {t('Xem Aging Stock 9005 →', 'View Aging Stock 9005 →')}
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex flex-wrap rounded-lg border border-[#D6BCA5] bg-white p-1 text-xs gap-0.5">
              <button
                type="button"
                onClick={() => setWh9005Sub('slips')}
                className={`px-3 py-1.5 rounded-md font-semibold cursor-pointer inline-flex items-center gap-1 ${wh9005Sub === 'slips' ? 'bg-[#224B85] text-white' : 'text-[#3B281A]'}`}
              >
                <ClipboardCheck className="w-3.5 h-3.5" /> {t('Phiếu NK / XK 9005', '9005 In/Out Slips')}
              </button>
              <button
                type="button"
                onClick={() => setWh9005Sub('stock')}
                className={`px-3 py-1.5 rounded-md font-semibold cursor-pointer ${wh9005Sub === 'stock' ? 'bg-[#224B85] text-white' : 'text-[#3B281A]'}`}
              >
                {t('Tồn kho & Biểu đồ Kho 9005', 'DC 9005 Stock & Chart')}
              </button>
              <button
                type="button"
                onClick={() => setWh9005Sub('max_stack')}
                className={`px-3 py-1.5 rounded-md font-semibold cursor-pointer ${wh9005Sub === 'max_stack' ? 'bg-[#224B85] text-white' : 'text-[#3B281A]'}`}
              >
                {t('Xếp chồng (Max Stack)', 'Max Stack (9005)')}
              </button>
              <button
                type="button"
                onClick={() => setWh9005Sub('reconcile')}
                className={`px-3 py-1.5 rounded-md font-semibold cursor-pointer ${wh9005Sub === 'reconcile' ? 'bg-[#234E36] text-white' : 'text-[#3B281A]'}`}
              >
                {t('Đối soát Toàn Nhất', '3-Way Reconcile')}
              </button>
            </div>
            {onNavigate && (
              <button
                type="button"
                onClick={() => onNavigate('merchandise', { subTab: 'planning' })}
                className="px-3 py-1.5 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 text-xs font-semibold hover:bg-amber-100 inline-flex items-center gap-1 cursor-pointer"
              >
                <PackagePlus className="w-3.5 h-3.5" /> {t('Hoạch định Tồn An Toàn (PO) →', 'Safety Stock Planning →')}
              </button>
            )}
          </div>
        </div>
      )}

      {/* TAB 1A: WH 9005 SLIPS (3-STAGE WORKFLOW) */}
      {subTab === 'wh9005' && wh9005Sub === 'slips' && (
        <Suspense fallback={<div className="bg-white rounded-xl p-6 border border-[#E6DDD1] text-center text-xs text-[#6e5543]">{t('Đang tải danh sách phiếu Kho 9005...', 'Loading WH 9005 slips...')}</div>}>
          <WarehouseSlipsPanel
            user={user}
            warehouseCode="9005"
            onToast={onToast}
            onPrint={onPrint}
            onNavigate={onNavigate}
            openSlipTrigger={openSlipTrigger}
          />
        </Suspense>
      )}

      {/* TAB 1B: WH 9005 STOCK DRILLDOWN */}
      {subTab === 'wh9005' && wh9005Sub === 'stock' && (
        <Suspense fallback={<div className="bg-white rounded-xl p-6 border border-[#E6DDD1] text-center text-xs text-[#6e5543]">{t('Đang tải bảng tồn kho Kho 9005...', 'Loading WH 9005 stock...')}</div>}>
          <Wh9005DrilldownPanel
            targetMonth={wh9005Meta?.target_month || '202612'}
            totalAreaM2={wh9005Meta?.total_area_m2 || 0}
            suppliers={wh9005Meta?.suppliers || []}
            selectedSupplier={selSup9005}
            onSelectSupplier={setSelSup9005}
            onToast={onToast}
          />
        </Suspense>
      )}

      {/* TAB 1C: WAREHOUSE 9005 MAX STACK MANAGEMENT (lazy-loaded) */}
      {subTab === 'wh9005' && wh9005Sub === 'max_stack' && (
        <Suspense fallback={<div className="bg-white rounded-xl p-6 border border-[#E6DDD1] text-center text-xs text-[#6e5543]">{t('Đang tải bảng Max Stack Kho 9005...', 'Loading DC 9005 Max Stack table...')}</div>}>
          <Wh9005MaxStackPanel user={user} onToast={onToast} />
        </Suspense>
      )}

      {/* TAB 1D: TOAN NHAT 3-WAY RECONCILIATION */}
      {subTab === 'wh9005' && wh9005Sub === 'reconcile' && (
        <div className="space-y-4">
          <div className="bg-white rounded-2xl p-6 border border-[#E6DDD1] space-y-4">
            <div className="flex items-start gap-3">
              <FileSpreadsheet className="w-6 h-6 text-[#234E36] shrink-0 mt-0.5" />
              <div>
                <h2 className="font-bold text-[#3B281A]">{t('Đối Soát 3 Chiều: Báo Cáo Excel Toàn Nhất (BD02) vs Cloud Kho 9005', '3-Way Reconciliation: Toàn Nhất (BD02) Excel vs Cloud WH 9005')}</h2>
                <p className="text-xs text-[#6e5543] mt-1">
                  {t(
                    'Tải lên file BÁO CÁO TỒN KHO CÔNG TY KOHNAN THÁNG ...xlsx từ Toàn Nhất. Tự động bóc tiền tố BD02- / M / R, ghép cặp 2 kiện Stillie (Mặt+Chân & Ngăn lưu trữ/CHÂN), quy đổi nguyên thùng CBM Raima (×2 pcs) và xuất Biên bản Excel ký trong hạn 2 ngày làm việc.',
                    'Upload Toàn Nhất monthly stock report (.xlsx). Auto-strips BD02- / M / R prefixes, pairs 2-box Stillie sets, converts Raima full cartons (×2 pcs CBM), and exports sign-off Excel.'
                  )}
                </p>
              </div>
            </div>

            {canExportWarehouse ? (
              <label className="block border-2 border-dashed border-[#D6BCA5] rounded-2xl p-8 text-center bg-[#FAF7F2] hover:bg-[#F3ECE0] cursor-pointer">
                <UploadCloud className="w-9 h-9 text-[#234E36] mx-auto mb-2" />
                <div className="font-bold text-sm text-[#3B281A]">
                  {recUploading ? t('Đang đối soát tồn kho 3 chiều...', 'Running 3-way stock reconciliation...') : t('Chọn file Excel (.xlsx) Báo cáo tồn kho Toàn Nhất', 'Select Toàn Nhất Inventory Report (.xlsx)')}
                </div>
                <input type="file" accept=".xlsx,.xls" className="hidden" onChange={e => handleReconcileFile(e.target.files?.[0])} />
              </label>
            ) : (
              <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs">
                {t('Tính năng tải lên đối soát Excel Toàn Nhất chỉ dành cho vai trò Admin / Editor.', 'Toàn Nhất Excel reconciliation upload is restricted to Admin / Editor roles.')}
              </div>
            )}
          </div>

          {recData && (
            <div className="bg-white rounded-xl border border-[#E6DDD1] overflow-hidden">
              <div className="p-4 bg-[#F8F4EC] border-b border-[#E6DDD1] flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-3 text-xs">
                  <span>Sheet: <strong>{recData.sheet_used}</strong> (Cloud {recData.erp_month})</span>
                  <span className="px-2.5 py-1 rounded-full bg-emerald-50 text-[#234E36] font-bold">{t('Khớp:', 'Matched:')} {recData.matched} SKU</span>
                  <span className="px-2.5 py-1 rounded-full bg-red-50 text-[#9A2B26] font-bold">{t('Lệch:', 'Mismatch:')} {recData.mismatched} SKU</span>
                </div>
                <div className="flex items-center gap-3">
                  <label className="flex items-center gap-2 text-xs font-semibold text-[#3B281A] cursor-pointer">
                    <input type="checkbox" checked={onlyDiff} onChange={e => setOnlyDiff(e.target.checked)} className="accent-[#9A2B26]" />
                    {t('Chỉ hiện mã lệch', 'Only mismatches')}
                  </label>
                  {canExportWarehouse && (
                    <button
                      disabled={recExporting}
                      onClick={exportReconcileExcel}
                      className="px-3 py-1.5 rounded-lg bg-[#234E36] text-white text-xs font-semibold flex items-center gap-1.5 hover:bg-[#1b3d2a] cursor-pointer disabled:opacity-60"
                    >
                      <Download className="w-3.5 h-3.5" /> {recExporting ? t('Đang xuất...', 'Exporting...') : t('Xuất Biên bản Excel', 'Export Excel Report')}
                    </button>
                  )}
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead>
                    <tr className="bg-[#FAF7F2] border-b border-[#E6DDD1] text-[#6e5543]">
                      <th className="py-2.5 px-3">{t('Barcode (Đã chuẩn hóa)', 'Barcode (Normalized)')}</th>
                      <th className="py-2.5 px-3">{t('Tên sản phẩm & Quy cách quy đổi', 'Product Name & Packing Rule')}</th>
                      <th className="py-2.5 px-3 text-right">Cloud 9005 (pcs)</th>
                      <th className="py-2.5 px-3 text-right">{t('Thùng/Kiện TN (CBM)', 'TN Cartons (CBM)')}</th>
                      <th className="py-2.5 px-3 text-right">{t('TN Tốt (pcs)', 'TN Good (pcs)')}</th>
                      <th className="py-2.5 px-3 text-right">{t('TN Hư (R)', 'TN Damaged (R)')}</th>
                      <th className="py-2.5 px-3 text-right">{t('Chênh lệch', 'Diff')}</th>
                      <th className="py-2.5 px-3 text-center">{t('Kết luận', 'Result')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F0E9DF]">
                    {recData.comparison
                      .filter((r: any) => !onlyDiff || r.diff !== 0 || r.status !== 'Khớp')
                      .map((r: any) => (
                        <tr key={r.barcode} className="hover:bg-[#FAF7F2]">
                          <td className="py-2 px-3 font-mono text-[11px]">{r.barcode}</td>
                          <td className="py-2 px-3">
                            <div className="font-medium text-[#3B281A]">{pName(r.barcode, r.product_name)}</div>
                            {r.packing_note && (
                              <div className="text-[10px] text-[#224B85] font-medium mt-0.5">{r.packing_note}</div>
                            )}
                          </td>
                          <td className="py-2 px-3 text-right font-semibold">{r.erp_9005_qty}</td>
                          <td className="py-2 px-3 text-right font-mono text-[#6e5543]">{r.toannhat_cartons ?? r.toannhat_total_qty}</td>
                          <td className="py-2 px-3 text-right">{r.toannhat_good_qty}</td>
                          <td className="py-2 px-3 text-right text-[#9A2B26]">{r.toannhat_damaged_qty || '—'}</td>
                          <td className={`py-2 px-3 text-right font-bold ${r.diff === 0 ? 'text-[#234E36]' : 'text-[#9A2B26]'}`}>
                            {r.diff > 0 ? `+${r.diff}` : r.diff}
                          </td>
                          <td className="py-2 px-3 text-center">
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${r.status === 'Khớp' ? 'bg-emerald-50 text-[#234E36]' : 'bg-red-50 text-[#9A2B26]'}`}>
                              {r.status}
                            </span>
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: STORE 3001 DEDICATED MANAGEMENT (Slips + Stock + Alerts) */}
      {subTab === 'store3001' && (
        <Suspense fallback={<div className="bg-white rounded-xl p-6 border border-[#E6DDD1] text-center text-xs text-[#6e5543]">{t('Đang tải phân hệ Store 3001...', 'Loading Store 3001 module...')}</div>}>
          <Store3001WarehousePanel
            user={user}
            onToast={onToast}
            onPrint={onPrint}
            onNavigate={onNavigate}
            initialSubMode={store3001SubInit}
            initialSupplier={selSup3001Init}
            onOpenAging3001={() => { setAgingInitStore('3001'); setSubTab('aging'); }}
            onOpenTransferSlips={(slipId) => {
              setSubTab('wh9005');
              setWh9005Sub('slips');
              if (slipId) setOpenSlipTrigger({ id: slipId, nonce: Date.now() });
            }}
          />
        </Suspense>
      )}

      {/* TAB 2B: STORE 1001 (AEON MALL BÌNH TÂN POP-UP) */}
      {subTab === 'store1001' && (
        <Suspense fallback={<div className="bg-white rounded-xl p-6 border border-[#E6DDD1] text-center text-xs text-[#6e5543]">{t('Đang tải phân hệ Store 1001...', 'Loading Store 1001 module...')}</div>}>
          <Store1001Panel user={user} onToast={onToast} onPrint={onPrint} onNavigate={onNavigate} />
        </Suspense>
      )}

      {/* TAB 3: AGING STOCK (3001 & 9005) */}
      {subTab === 'aging' && (
        <Suspense fallback={<div className="bg-white rounded-xl p-6 border border-[#E6DDD1] text-center text-xs text-[#6e5543]">{t('Đang tải Báo cáo Aging Stock...', 'Loading Aging Stock report...')}</div>}>
          <AgingStockPanel
            user={user}
            initialStore={agingInitStore}
            onToast={onToast}
            onNavigate={onNavigate}
            agingIntent={agingIntent}
            onConsumeAgingIntent={() => setAgingIntent(null)}
          />
        </Suspense>
      )}

      {/* TAB 5: SPARE PARTS / HARDWARE MINI WAREHOUSE (lazy-loaded) */}
      {subTab === 'spare_parts' && (
        <Suspense fallback={<div className="bg-white rounded-xl p-6 border border-[#E6DDD1] text-center text-xs text-[#6e5543]">{t('Đang tải Kho Ngũ Kim KTV...', 'Loading Spare Parts Inventory...')}</div>}>
          <SparePartsPanel user={user} onToast={onToast} />
        </Suspense>
      )}
    </div>
  );
}
