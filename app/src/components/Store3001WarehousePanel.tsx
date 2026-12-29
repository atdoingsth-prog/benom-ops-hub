import React, { lazy, Suspense, useEffect, useState } from 'react';
import {
  ArrowRightLeft, CheckCircle2, ClipboardCheck, Clock, PackagePlus, ShieldAlert, Store
} from 'lucide-react';
import { apiGet, apiSend, AuthUser, canDo, fmtMonth, fmtNum, fmtVnd, NavIntent, PrintDoc } from '../api';
import { useI18n } from '../i18n';
import { readSavedTab, writeSavedTab } from '../utils/tabPersistence';

const Store3001DrilldownPanel = lazy(() => import('./Store3001DrilldownPanel'));
const WarehouseSlipsPanel = lazy(() => import('./WarehouseSlipsPanel'));
const Store3001CycleCountPanel = lazy(() => import('./Store3001CycleCountPanel'));

interface Props {
  user: AuthUser;
  onToast: (msg: string, tone?: 'ok' | 'err') => void;
  onPrint: (doc: PrintDoc) => void;
  onNavigate?: (tab: string, intent?: NavIntent) => void;
  initialSubMode?: 'slips' | 'stock' | 'alerts' | 'cycle_count';
  initialSupplier?: string;
  onOpenAging3001: () => void;
  onOpenTransferSlips: (slipId?: number) => void;
}

export default function Store3001WarehousePanel({
  user,
  onToast,
  onPrint,
  onNavigate,
  initialSubMode,
  initialSupplier,
  onOpenAging3001,
  onOpenTransferSlips,
}: Props) {
  const { t, pName } = useI18n();
  const canEdit = canDo(user, 'warehouse', 'create');
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [subMode, setSubModeState] = useState<'slips' | 'stock' | 'alerts' | 'cycle_count'>(
    () => initialSubMode || readSavedTab<'slips' | 'stock' | 'alerts' | 'cycle_count'>('warehouse:store3001Sub', ['slips', 'stock', 'alerts', 'cycle_count']) || 'slips'
  );
  const setSubMode = (v: 'slips' | 'stock' | 'alerts' | 'cycle_count') => {
    setSubModeState(v);
    writeSavedTab('warehouse:store3001Sub', v);
  };
  const [autoCreateNegCycle, setAutoCreateNegCycle] = useState(false);
  const [selectedSupplier, setSelectedSupplier] = useState(initialSupplier || 'ALL');

  useEffect(() => {
    if (initialSubMode) setSubMode(initialSubMode);
  }, [initialSubMode]);

  useEffect(() => {
    if (initialSupplier) setSelectedSupplier(initialSupplier);
  }, [initialSupplier]);

  const load = async () => {
    setLoading(true);
    try {
      setData(await apiGet('/api/warehouse/summary?store=3001', { cacheMs: 30000 }));
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const handleQuickReplenish = async (item: any) => {
    try {
      const qty = Math.min(item.stock_9005, Math.max(2, (item.min_stock || 2) - item.stock_3001));
      const res = await apiSend('/api/slips', 'POST', {
        slip_type: 'XK',
        warehouse_code: '9005',
        partner_name: 'Toàn Nhất Logistics',
        purpose: 'Chuyển kho nội bộ (9005 → 3001)',
        expected_date: new Date(Date.now() + 86400000).toISOString().slice(0, 10),
        expected_time: '09:00',
        notes: `Châm hàng nhanh về Store 3001 (tồn 3001: ${item.stock_3001}, bán 3T: ${item.sold_3m})`,
        items: [{ barcode: item.barcode, product_name: item.product_name, unit: 'Cái', qty }],
      });
      onToast(t(`Đã tạo phiếu xuất chuyển kho ${res.slip_no} (${qty} cái)!`, `Created transfer XK slip ${res.slip_no} (${qty} pcs)!`));
      onOpenTransferSlips(res.id);
    } catch (e: any) {
      onToast(e.message, 'err');
    }
  };

  if (loading || !data) {
    return (
      <div className="bg-white rounded-xl p-8 border border-[#E6DDD1] text-center text-xs text-[#6e5543]">
        {t('Đang tải dữ liệu tồn kho Store 3001...', 'Loading Store 3001 inventory...')}
      </div>
    );
  }

  const wh3001 = data.wh3001 || { target_month: data.latest3001, sku_count: 0, total_qty: 0, total_cost: 0, suppliers: [] };
  const negativeStock: any[] = data.negativeStock || [];
  const replenishAlerts: any[] = data.replenishAlerts || [];

  return (
    <div className="space-y-4">
      {/* Store 3001 KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="bg-white rounded-xl p-3.5 border border-[#E6DDD1]">
          <div className="text-[11px] text-[#6e5543] font-medium flex items-center gap-1">
            <Store className="w-3.5 h-3.5 text-[#234E36]" /> Store 3001 ({fmtMonth(wh3001.target_month)})
          </div>
          <div className="text-xl font-bold text-[#3B281A] mt-1">{fmtNum(wh3001.sku_count)} SKU</div>
          <div className="text-[11px] text-[#6e5543]">{wh3001.suppliers?.length || 0} {t('NCC', 'Suppliers')}</div>
        </div>
        <div className="bg-white rounded-xl p-3.5 border border-[#E6DDD1]">
          <div className="text-[11px] text-[#6e5543] font-medium">{t('Tổng SL Tồn 3001', 'Store 3001 Total Qty')}</div>
          <div className="text-xl font-bold text-[#234E36] mt-1">{fmtNum(wh3001.total_qty)} {t('sp', 'pcs')}</div>
          <div className="text-[11px] text-[#6e5543]">{t('Parkson Lê Thánh Tôn', 'Parkson Le Thanh Ton')}</div>
        </div>
        <div className="bg-white rounded-xl p-3.5 border border-[#E6DDD1]">
          <div className="text-[11px] text-[#6e5543] font-medium">{t('Giá Trị Vốn Tồn 3001', 'Store 3001 Inventory Value')}</div>
          <div className="text-xl font-bold text-[#3B281A] mt-1">{fmtVnd(wh3001.total_cost)}</div>
          <div className="text-[11px] text-[#6e5543]">{t('Theo Cloud cuối kỳ', 'Per Cloud closing stock')}</div>
        </div>
        <div className={`bg-white rounded-xl p-3.5 border ${negativeStock.length > 0 ? 'border-[#9A2B26]' : 'border-[#E6DDD1]'}`}>
          <div className="text-[11px] text-[#6e5543] font-medium">{t('Mã Tồn Âm Cloud', 'Negative Cloud Stock')}</div>
          <div className={`text-xl font-bold mt-1 ${negativeStock.length > 0 ? 'text-[#9A2B26]' : 'text-[#234E36]'}`}>
            {negativeStock.length} SKU
          </div>
          <div className="text-[11px] text-[#6e5543]">{t('Cần kiểm kê điều chỉnh', 'Needs Cloud adjustment')}</div>
        </div>
        <div className="bg-white rounded-xl p-3.5 border border-[#E6DDD1] flex flex-col justify-between">
          <div>
            <div className="text-[11px] text-[#6e5543] font-medium">{t('Châm Hàng Từ 9005', '9005 → 3001 Replenish')}</div>
            <div className="text-xl font-bold text-[#224B85] mt-1">{replenishAlerts.length} SKU</div>
          </div>
          <button
            type="button"
            onClick={onOpenAging3001}
            className="mt-1 text-[11px] font-semibold text-[#3B281A] hover:underline inline-flex items-center gap-1 cursor-pointer"
          >
            <Clock className="w-3 h-3" /> {t('Xem Aging Stock 3001 →', 'View Aging Stock 3001 →')}
          </button>
        </div>
      </div>

      {/* Sub-mode switcher */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex flex-wrap rounded-lg border border-[#D6BCA5] bg-white p-1 text-xs gap-0.5">
          <button
            type="button"
            onClick={() => setSubMode('slips')}
            className={`px-3 py-1.5 rounded-md font-semibold cursor-pointer inline-flex items-center gap-1 ${subMode === 'slips' ? 'bg-[#234E36] text-white' : 'text-[#3B281A]'}`}
          >
            <ClipboardCheck className="w-3.5 h-3.5" /> {t('Phiếu NK / XK 3001', '3001 In/Out Slips')}
          </button>
          <button
            type="button"
            onClick={() => setSubMode('stock')}
            className={`px-3 py-1.5 rounded-md font-semibold cursor-pointer ${subMode === 'stock' ? 'bg-[#234E36] text-white' : 'text-[#3B281A]'}`}
          >
            {t('Tồn kho & Biểu đồ Store 3001', 'Store 3001 Stock & Chart')}
          </button>
          <button
            type="button"
            onClick={() => setSubMode('alerts')}
            className={`px-3 py-1.5 rounded-md font-semibold cursor-pointer ${subMode === 'alerts' ? 'bg-[#9A2B26] text-white' : 'text-[#3B281A]'}`}
          >
            {t('Cảnh báo Tồn Âm & Châm Hàng', 'Negative Stock & Replenish')} ({negativeStock.length + replenishAlerts.length})
          </button>
          <button
            type="button"
            onClick={() => setSubMode('cycle_count')}
            className={`px-3 py-1.5 rounded-md font-semibold cursor-pointer inline-flex items-center gap-1 ${subMode === 'cycle_count' ? 'bg-[#3B281A] text-white' : 'text-[#3B281A]'}`}
          >
            <ClipboardCheck className="w-3.5 h-3.5" /> {t('Kiểm kê nhanh (Cycle Count)', 'Quick Cycle Count')}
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

      {subMode === 'slips' ? (
        <Suspense fallback={<div className="bg-white rounded-xl p-6 border border-[#E6DDD1] text-center text-xs text-[#6e5543]">{t('Đang tải Phiếu NK / XK Store 3001...', 'Loading Store 3001 slips...')}</div>}>
          <WarehouseSlipsPanel
            user={user}
            warehouseCode="3001"
            onToast={onToast}
            onPrint={onPrint}
            onNavigate={onNavigate}
          />
        </Suspense>
      ) : subMode === 'stock' ? (
        <Suspense fallback={<div className="bg-white rounded-xl p-6 border border-[#E6DDD1] text-center text-xs text-[#6e5543]">{t('Đang tải bảng tồn kho Store 3001...', 'Loading Store 3001 table...')}</div>}>
          <Store3001DrilldownPanel
            targetMonth={wh3001.target_month}
            totalCost={wh3001.total_cost}
            suppliers={wh3001.suppliers || []}
            selectedSupplier={selectedSupplier}
            onSelectSupplier={setSelectedSupplier}
            onToast={onToast}
          />
        </Suspense>
      ) : subMode === 'cycle_count' ? (
        <Suspense fallback={<div className="bg-white rounded-xl p-6 border border-[#E6DDD1] text-center text-xs text-[#6e5543]">{t('Đang tải công cụ Kiểm kê nhanh Store 3001...', 'Loading Store 3001 Cycle Count...')}</div>}>
          <Store3001CycleCountPanel
            user={user}
            storeCode="3001"
            onToast={onToast}
            autoCreateNegative={autoCreateNegCycle}
            onConsumedAutoCreate={() => setAutoCreateNegCycle(false)}
          />
        </Suspense>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="bg-white rounded-xl p-5 border border-[#E6DDD1]">
            <div className="flex items-center justify-between gap-2 mb-3">
              <div className="flex items-center gap-2">
                <ShieldAlert className="w-5 h-5 text-[#9A2B26]" />
                <h3 className="font-bold text-[#3B281A] text-sm">
                  {t('Cảnh Báo Tồn Kho Âm Store 3001', 'Negative Stock Alerts (Store 3001)')} ({negativeStock.length} SKU)
                </h3>
              </div>
              <div className="flex items-center gap-1.5">
                {canEdit && negativeStock.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setAutoCreateNegCycle(true);
                      setSubMode('cycle_count');
                    }}
                    className="px-2.5 py-1 rounded-lg bg-[#9A2B26] text-white text-[11px] font-semibold hover:bg-[#7d221e] cursor-pointer"
                  >
                    {t('Lập phiếu Kiểm kê', 'Create Cycle Count')}
                  </button>
                )}
                <span className="text-[11px] px-2 py-0.5 rounded-full bg-red-50 text-[#9A2B26] font-semibold">
                  {t('Cần điều chỉnh Cloud', 'Needs Cloud Adj')}
                </span>
              </div>
            </div>
            {negativeStock.length === 0 ? (
              <div className="text-xs text-[#234E36] flex items-center gap-1.5 py-4">
                <CheckCircle2 className="w-4 h-4" /> {t('Không có mã tồn âm!', 'No negative stock SKUs!')}
              </div>
            ) : (
              <div className="divide-y divide-[#EFE7DC] text-xs max-h-96 overflow-y-auto">
                {negativeStock.map((it: any) => (
                  <div key={it.barcode} className="py-2.5 flex items-center justify-between gap-2">
                    <div>
                      <div className="font-semibold text-[#3B281A]">{pName(it.barcode, it.product_name)}</div>
                      <div className="font-mono text-[11px] text-[#6e5543]">{it.barcode}</div>
                    </div>
                    <span className="px-2.5 py-1 rounded-md bg-red-50 text-[#9A2B26] font-bold">{it.close_qty}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bg-white rounded-xl p-5 border border-[#E6DDD1]">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <ArrowRightLeft className="w-5 h-5 text-[#224B85]" />
                <h3 className="font-bold text-[#3B281A] text-sm">
                  {t('Đề Xuất Châm Hàng 9005 → 3001', 'Store Replenishment 9005 → 3001')} ({replenishAlerts.length} SKU)
                </h3>
              </div>
              <span className="text-[11px] px-2 py-0.5 rounded-full bg-blue-50 text-[#224B85] font-semibold">
                {t('Sắp hết tại Store', 'Low at Store')}
              </span>
            </div>
            {replenishAlerts.length === 0 ? (
              <div className="text-xs text-[#234E36] py-4">
                {t('Tồn kho các mã bán chạy tại Store 3001 đang ổn định.', 'Best-seller stock levels at Store 3001 are healthy.')}
              </div>
            ) : (
              <div className="divide-y divide-[#EFE7DC] text-xs max-h-96 overflow-y-auto">
                {replenishAlerts.map((it: any) => (
                  <div key={it.barcode} className="py-2.5 flex items-center justify-between gap-2">
                    <div>
                      <div className="font-semibold text-[#3B281A]">{pName(it.barcode, it.product_name)}</div>
                      <div className="text-[11px] text-[#6e5543]">
                        Store 3001: <strong className="text-[#9A2B26]">{it.stock_3001}</strong> • {t('Kho 9005:', 'DC 9005:')} <strong className="text-[#234E36]">{it.stock_9005}</strong> • {t('Bán 3T:', 'Sold 3M:')} {it.sold_3m}
                      </div>
                    </div>
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => handleQuickReplenish(it)}
                        className="shrink-0 px-2.5 py-1.5 rounded-lg bg-[#224B85] text-white text-[11px] font-semibold hover:bg-[#1a3a68] cursor-pointer"
                      >
                        {t('Tạo XK chuyển kho', 'Create Transfer XK')}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
