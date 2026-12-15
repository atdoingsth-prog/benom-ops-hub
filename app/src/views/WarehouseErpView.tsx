import React, { lazy, Suspense, useEffect, useState } from 'react';
import {
  ArrowUpRight, CheckCircle2, Clock, Download, FileSpreadsheet,
  ShoppingBag, Store, UploadCloud, Warehouse, Wrench, X
} from 'lucide-react';
import { apiDownload, apiGet, apiUpload, AuthUser, canDo, NavIntent, normalizeRole, PrintDoc } from '../api';
import { useI18n } from '../i18n';
import SubModuleLauncher, { SubModuleHeaderBar } from '../components/SubModuleLauncher';

const SparePartsPanel = lazy(() => import('../components/SparePartsPanel'));
const Wh9005MaxStackPanel = lazy(() => import('../components/Wh9005MaxStackPanel'));
const Wh9005DrilldownPanel = lazy(() => import('../components/Wh9005DrilldownPanel'));
const Store3001WarehousePanel = lazy(() => import('../components/Store3001WarehousePanel'));
const AgingStockPanel = lazy(() => import('../components/AgingStockPanel'));
const WarehouseSlipsPanel = lazy(() => import('../components/WarehouseSlipsPanel'));

type TopWhTab = 'wh9005' | 'store3001' | 'aging' | 'erp' | 'spare_parts';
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
  const canUploadErp = canDo(user, 'warehouse', 'approve');
  const isKtvRestricted = normalizeRole(user.role) === 'KTV' && !canDo(user, 'warehouse', 'create') && !canDo(user, 'warehouse', 'export');

  const [subTab, setSubTabState] = useState<TopWhTab | null>(() => {
    if (isKtvRestricted) return 'spare_parts';
    if (navIntent?.subTab) {
      if (['slips', 'max_stack', 'reconcile', 'wh9005', 'erp'].includes(navIntent.subTab)) return 'wh9005';
      if (['store3001', 'aging', 'spare_parts'].includes(navIntent.subTab)) return navIntent.subTab as TopWhTab;
    }
    if (navIntent?.openSlipId || navIntent?.openSlipNo) return 'wh9005';
    return null;
  });
  const [wh9005Sub, setWh9005SubState] = useState<Wh9005SubMode>('slips');
  const setSubTab = (v: TopWhTab | null) => {
    setSubTabState(v);
  };
  const setWh9005Sub = (v: Wh9005SubMode) => {
    setWh9005SubState(v);
  };

  const [agingInitStore, setAgingInitStore] = useState<'ALL' | '3001' | '9005'>('ALL');
  const [agingIntent, setAgingIntent] = useState<{ search?: string; masterCategory?: string; productFamily?: string; nonce: number } | null>(null);
  const [wh9005Meta, setWh9005Meta] = useState<any>(null);
  const [selSup9005, setSelSup9005] = useState('ALL');
  const [store3001SubInit, setStore3001SubInit] = useState<'slips' | 'stock' | 'alerts' | undefined>(undefined);
  const [selSup3001Init, setSelSup3001Init] = useState<string | undefined>(undefined);
  const [openSlipTrigger, setOpenSlipTrigger] = useState<{ id?: number; slipNo?: string; nonce: number } | null>(null);

  // ERP Upload State (embedded modal inside WH 9005 & Store 3001)
  const [showErpModal, setShowErpModal] = useState<boolean>(() => Boolean(navIntent?.subTab === 'erp' && canUploadErp));
  const [erpUploading, setErpUploading] = useState(false);
  const [erpResult, setErpResult] = useState<any>(null);

  // Reconcile State
  const [recUploading, setRecUploading] = useState(false);
  const [recExporting, setRecExporting] = useState(false);
  const [recData, setRecData] = useState<any>(null);
  const [onlyDiff, setOnlyDiff] = useState(true);

  useEffect(() => {
    if (subTab === 'wh9005' && wh9005Sub === 'stock' && !wh9005Meta) {
      apiGet('/api/warehouse/summary?store=9005', { cacheMs: 30000 })
        .then(res => setWh9005Meta(res?.wh9005 || null))
        .catch(() => {});
    }
  }, [subTab, wh9005Sub, wh9005Meta]);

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
    } else if (intent.subTab === 'erp') {
      setSubTab('wh9005');
      setShowErpModal(true);
    } else if (intent.subTab === 'spare_parts') {
      setSubTab('spare_parts');
    }
  }, [navIntent?.nonce]);

  const handleErpFile = async (file: File | undefined) => {
    if (!file) return;
    setErpUploading(true);
    try {
      const { precompactErpCsv } = await import('../lib/csvPrecompact');
      const prep = await precompactErpCsv(file);
      const url = prep.rawLines > 0 ? `/api/erp/upload?raw_lines=${prep.rawLines}` : '/api/erp/upload';
      const res = await apiUpload(url, prep.file);
      setErpResult(res);
      setWh9005Meta(null);
      onToast(t(`Đã nạp ${res.imported_skus} SKU benom cho Store ${res.store_code} (${res.target_month})!`, `Imported ${res.imported_skus} benom SKUs for Store ${res.store_code} (${res.target_month})!`));
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      setErpUploading(false);
    }
  };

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
        {
          id: 'erp',
          labelVi: 'Nạp ERP CSV (9005 & 3001)',
          labelEn: 'Import ERP CSV (9005 & 3001)',
          descVi: 'Cập nhật snapshot tồn kho, bán hàng & giá vốn tháng từ ERP',
          descEn: 'Upload monthly ERP stock, sales & COGS CSV snapshots',
          icon: UploadCloud,
          gradient: 'bg-gradient-to-br from-[#224B85] to-[#17335C]',
        },
      ]).filter(tile => tile.id === 'erp' ? canUploadErp : canDo(user, `warehouse.${tile.id}`, 'view'));

  if (!subTab) {
    return (
      <SubModuleLauncher
        title={t('Kho vận & ERP', 'Warehouse & ERP')}
        subtitle={t(
          'Chọn phân hệ con để quản lý Kho 9005, Store 3001, Aging Stock, nạp ERP hoặc Kho Ngũ Kim.',
          'Select a workspace for DC 9005, Store 3001, FIFO Aging Stock, ERP upload, or Spare Parts.'
        )}
        tiles={whTiles}
        onSelect={(id) => {
          if (id === 'erp') {
            setSubTab('wh9005');
            setShowErpModal(true);
            return;
          }
          setSubTab(id as TopWhTab);
        }}
      />
    );
  }

  return (
    <div className="space-y-4">
      <SubModuleHeaderBar
        moduleLabel={t('Kho vận & ERP', 'Warehouse & ERP')}
        currentLabel={whTiles.find(x => x.id === subTab)?.[lang === 'en' ? 'labelEn' : 'labelVi'] || subTab}
        onBack={() => setSubTab(null)}
        siblings={whTiles.filter(x => x.id !== 'erp').map(x => ({ id: x.id, label: lang === 'en' ? x.labelEn : x.labelVi }))}
        activeId={subTab}
        onSelectSibling={(id) => setSubTab(id as TopWhTab)}
        rightSlot={
          <>
            {canUploadErp && (subTab === 'wh9005' || subTab === 'store3001') && (
              <button
                type="button"
                onClick={() => setShowErpModal(true)}
                className="px-3 py-1.5 rounded-lg bg-[#224B85] text-white text-xs font-semibold hover:bg-[#1a3a68] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <UploadCloud className="w-3.5 h-3.5" />
                {t(`Nạp ERP CSV (${subTab === 'wh9005' ? '9005' : '3001'})`, `Import ERP CSV (${subTab === 'wh9005' ? '9005' : '3001'})`)}
              </button>
            )}
            {onNavigate && canDo(user, 'merchandise', 'view') && (
              <button
                type="button"
                onClick={() => onNavigate('merchandise', { subTab: 'orders' })}
                className="px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white text-[#3B281A] text-xs font-semibold hover:bg-[#FAF7F2] inline-flex items-center gap-1 cursor-pointer"
              >
                <ShoppingBag className="w-3.5 h-3.5 text-amber-800" />
                {t('Đặt hàng (PO)', 'Merchandise (PO)')}
                <ArrowUpRight className="w-3 h-3 opacity-60" />
              </button>
            )}
          </>
        }
      />

      {/* Compact Dropdown sub-navigation when inside WH 9005 */}
      {subTab === 'wh9005' && (
        <div className="flex flex-wrap items-center justify-between gap-2 bg-white px-3.5 py-2.5 rounded-xl border border-[#E6DDD1]">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-bold text-[#224B85] inline-flex items-center gap-1">
              <Warehouse className="w-4 h-4" /> {t('Kho 9005:', 'WH 9005:')}
            </span>
            <select
              aria-label={t('Chế độ Kho 9005', 'WH 9005 View')}
              value={wh9005Sub}
              onChange={(e) => setWh9005Sub(e.target.value as Wh9005SubMode)}
              className="px-2.5 py-1.5 rounded-lg bg-[#224B85] text-white text-xs font-bold cursor-pointer"
            >
              <option value="slips">{t('Phiếu NK / XK 9005', '9005 In/Out Slips')}</option>
              <option value="stock">{t('Tồn kho & Biểu đồ 9005', '9005 Stock & Chart')}</option>
              <option value="max_stack">{t('Xếp chồng (Max Stack)', 'Max Stack (9005)')}</option>
              <option value="reconcile">{t('Đối soát Toàn Nhất', '3-Way Reconcile')}</option>
            </select>
          </div>
          <button
            type="button"
            onClick={() => { setAgingInitStore('9005'); setSubTab('aging'); }}
            className="text-xs font-semibold text-[#3B281A] hover:underline inline-flex items-center gap-1 cursor-pointer"
          >
            <Clock className="w-3.5 h-3.5 text-[#224B85]" /> {t('Xem Aging Stock 9005 →', 'View Aging Stock 9005 →')}
          </button>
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
                <h2 className="font-bold text-[#3B281A]">{t('Đối Soát 3 Chiều: Báo Cáo Excel Toàn Nhất (BD02) vs ERP Kho 9005', '3-Way Reconciliation: Toàn Nhất (BD02) Excel vs ERP WH 9005')}</h2>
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
                  <span>Sheet: <strong>{recData.sheet_used}</strong> (ERP {recData.erp_month})</span>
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
                      <th className="py-2.5 px-3 text-right">ERP 9005 (pcs)</th>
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

      {/* Embedded ERP CSV Import Modal (accessible from WH 9005 & Store 3001) */}
      {showErpModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[1px] flex items-center justify-center p-4" onClick={() => setShowErpModal(false)}>
          <div className="bg-white rounded-2xl p-6 border border-[#E6DDD1] shadow-2xl w-full max-w-2xl space-y-5" onClick={e => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <Warehouse className="w-6 h-6 text-[#3B281A] shrink-0 mt-0.5" />
                <div>
                  <h2 className="font-bold text-[#3B281A]">
                    {t('Nạp File InventoryPLU CSV từ ERP Kohnan', 'Upload Kohnan ERP InventoryPLU CSV')}
                    {subTab === 'wh9005' ? ' — Kho 9005 (DC)' : subTab === 'store3001' ? ' — Store 3001' : ''}
                  </h2>
                  <p className="text-xs text-[#6e5543] mt-1">
                    {t(
                      'Kéo thả file CSV 69 cột tải từ ERP Kohnan (Store 3001, Kho 9005 hoặc Pop-up 1001). Hệ thống tự nhận diện tháng/kho và cập nhật tức thì tồn kho & Dashboard.',
                      'Drop the 69-column InventoryPLU CSV exported from Kohnan ERP (Store 3001, WH 9005, or Pop-up 1001). Auto-detects month/store and updates stock & Dashboard immediately.'
                    )}
                  </p>
                </div>
              </div>
              <button type="button" onClick={() => setShowErpModal(false)} className="p-1.5 rounded-lg hover:bg-[#EFE6D8] cursor-pointer">
                <X className="w-4 h-4 text-[#6A5646]" />
              </button>
            </div>

            {canUploadErp ? (
              <label className="block border-2 border-dashed border-[#D6BCA5] rounded-2xl p-10 text-center bg-[#FAF7F2] hover:bg-[#F3ECE0] cursor-pointer transition-colors">
                <UploadCloud className="w-10 h-10 text-[#3B281A] mx-auto mb-2" />
                <div className="font-bold text-sm text-[#3B281A]">
                  {erpUploading ? t('Đang xử lý & lọc SKU benom...', 'Processing & filtering benom SKUs...') : t('Nhấn để chọn file InventoryPLU_*.csv', 'Click to select InventoryPLU_*.csv')}
                </div>
                <div className="text-xs text-[#6e5543] mt-1">{t('Hỗ trợ file dung lượng lớn (tối đa 150 MB — đọc stream chống tràn RAM)', 'Supports large CSV files (up to 150 MB — streamed parser)')}</div>
                <input type="file" accept=".csv" className="hidden" onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; handleErpFile(f); }} />
              </label>
            ) : (
              <div className="p-5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs">
                {t('Chỉ tài khoản Admin được phép nạp file InventoryPLU_*.csv.', 'Only Admin accounts can upload InventoryPLU_*.csv ERP snapshots.')}
              </div>
            )}

            {erpResult && (
              <div className="p-4 rounded-xl bg-emerald-50 border border-[#234E36] text-[#234E36] text-xs flex items-center gap-3">
                <CheckCircle2 className="w-5 h-5 shrink-0" />
                <div>
                  <strong>{t('Nạp thành công!', 'Upload succeeded!')}</strong> {t('Kho/Store:', 'WH/Store:')} <strong>{erpResult.store_code}</strong> • {t('Tháng:', 'Month:')} <strong>{erpResult.target_month}</strong> • {t('Đã lưu', 'Saved')} <strong>{erpResult.imported_skus}</strong> {t('SKU benom có phát sinh.', 'active benom SKUs.')}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
