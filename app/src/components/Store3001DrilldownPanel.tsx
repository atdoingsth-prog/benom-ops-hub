import React, { useEffect, useMemo, useState } from 'react';
import { ArrowDownUp, Package, Search, Store, X } from 'lucide-react';
import {
  Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis
} from 'recharts';
import { apiGet, fmtMonth, fmtNum, fmtVnd } from '../api';
import { useI18n } from '../i18n';
import DateRangePicker from './DateRangePicker';

type StoreMetric = 'close_qty' | 'close_cst' | 'sold_3m';
type SortCol = 'close_cst' | 'close_qty' | 'stock_9005' | 'sold_3m' | 'sales_amt';

interface Props {
  targetMonth: string;
  totalCost: number;
  suppliers: any[];
  selectedSupplier: string;
  onSelectSupplier: (sup: string) => void;
  onClose?: () => void;
  onToast: (msg: string, tone?: 'ok' | 'err') => void;
}

export default function Store3001DrilldownPanel({
  targetMonth,
  totalCost,
  suppliers,
  selectedSupplier,
  onSelectSupplier,
  onClose,
  onToast,
}: Props) {
  const { t, pName } = useI18n();
  const [items, setItems] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [productSearch, setProductSearch] = useState('');
  const [productMetric, setProductMetric] = useState<StoreMetric>('close_qty');
  const [chartLimit, setChartLimit] = useState<number>(15);
  const [sortBy, setSortBy] = useState<SortCol>('close_cst');
  const [sortDir, setSortDir] = useState<'desc' | 'asc'>('desc');
  const [highlightedBarcode, setHighlightedBarcode] = useState('');
  const [showChart, setShowChart] = useState(true);
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [rangeSummary, setRangeSummary] = useState<any | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    const effFrom = fromDate || toDate;
    const effTo = toDate || fromDate;
    if (effFrom && effTo && effFrom <= effTo) {
      apiGet<any>(`/api/warehouse/inventory-range?store=3001&from_date=${encodeURIComponent(effFrom)}&to_date=${encodeURIComponent(effTo)}`, { cacheMs: 45000 })
        .then(res => {
          if (!active) return;
          setRangeSummary(res.summary || null);
          setItems((res.items || []).map((it: any) => ({ ...it, sold_3m: it.out_qty || 0, stock_9005: 0 })));
        })
        .catch((e: any) => onToast(e.message, 'err'))
        .finally(() => { if (active) setLoading(false); });
    } else {
      setRangeSummary(null);
      apiGet<{ items: any[] }>('/api/dashboard/store3001-items', { cacheMs: 45000 })
        .then(res => { if (active) setItems(res.items || []); })
        .catch((e: any) => onToast(e.message, 'err'))
        .finally(() => { if (active) setLoading(false); });
    }
    return () => { active = false; };
  }, [fromDate, toDate]);

  const toggleSort = (col: SortCol) => {
    if (sortBy === col) setSortDir(d => (d === 'desc' ? 'asc' : 'desc'));
    else {
      setSortBy(col);
      setSortDir('desc');
    }
  };

  const filteredProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    return items
      .filter((it: any) => {
        if (selectedSupplier !== 'ALL' && it.supplier !== selectedSupplier) return false;
        if (
          q &&
          !String(it.barcode || '').toLowerCase().includes(q) &&
          !String(it.product_name || '').toLowerCase().includes(q) &&
          !pName(it.barcode, it.product_name).toLowerCase().includes(q) &&
          !String(it.supplier || '').toLowerCase().includes(q)
        ) {
          return false;
        }
        return true;
      })
      .sort((a: any, b: any) => {
        const diff = (Number(a[sortBy]) || 0) - (Number(b[sortBy]) || 0);
        return sortDir === 'desc' ? -diff : diff;
      });
  }, [items, selectedSupplier, productSearch, sortBy, sortDir]);

  const productChartData = useMemo(() => {
    if (!showChart) return [];
    const sorted = [...filteredProducts].sort((a, b) => (Number(b[productMetric]) || 0) - (Number(a[productMetric]) || 0));
    const effectiveLimit = chartLimit === 0 ? Math.min(80, sorted.length) : chartLimit;
    return sorted.slice(0, effectiveLimit).map((it: any) => {
      const dispName = pName(it.barcode, it.product_name);
      return {
        ...it,
        label: dispName.length > 28 ? dispName.slice(0, 28) + '…' : dispName,
        val: productMetric === 'close_cst'
          ? Number(((it.close_cst || 0) / 1e6).toFixed(2))
          : Number(it[productMetric] || 0),
      };
    });
  }, [filteredProducts, productMetric, chartLimit, showChart, pName]);

  const filteredTotals = useMemo(() => {
    let qty = 0, cost = 0, salesAmt = 0, sold3m = 0, stock9005 = 0;
    for (const it of filteredProducts) {
      qty += Number(it.close_qty || 0);
      cost += Number(it.close_cst || 0);
      salesAmt += Number(it.sales_amt || 0);
      sold3m += Number(it.sold_3m || 0);
      stock9005 += Number(it.stock_9005 || 0);
    }
    return {
      skuCount: filteredProducts.length,
      qty: Math.round(qty),
      cost: Math.round(cost),
      salesAmt: Math.round(salesAmt),
      sold3m: Math.round(sold3m),
      stock9005: Math.round(stock9005),
    };
  }, [filteredProducts]);

  const metricLabel = productMetric === 'close_qty'
    ? t('Tồn Store 3001 (SL)', 'Store 3001 Stock (Qty)')
    : productMetric === 'close_cst'
      ? t('Giá trị vốn tồn (Triệu VND)', 'Stock Value (M VND)')
      : t('Số lượng bán 3 tháng (SL)', '3M Sold Qty');

  const metricColor = productMetric === 'close_qty'
    ? '#234E36'
    : productMetric === 'close_cst'
      ? '#3B281A'
      : '#224B85';

  const chartHeight = Math.max(280, Math.min(860, productChartData.length * 30 + 50));
  const maxItemCost = useMemo(
    () => Math.max(1, ...filteredProducts.map((x: any) => Number(x.close_cst || 0))),
    [filteredProducts]
  );

  return (
    <div className="bg-white rounded-xl p-5 border border-[#E6DDD1] space-y-4">
      {/* Date-Range Inventory Selector */}
      <div className="bg-[#FAF7F2] rounded-xl border border-[#E6DDD1] p-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-bold text-[#3B281A]">{t('Xem tồn kho theo khoảng ngày:', 'Inventory Date Range:')}</span>
          <DateRangePicker
            fromDate={fromDate}
            toDate={toDate}
            onChange={(f, tDate) => { setFromDate(f); setToDate(tDate); }}
          />
        </div>
        {rangeSummary && (
          <div className="flex flex-wrap items-center gap-3 text-[11px]">
            <span>{t('Đầu kỳ:', 'Opening:')} <b>{fmtNum(rangeSummary.open_qty)}</b></span>
            <span className="text-emerald-700">+{t('Nhập:', 'In:')} <b>{fmtNum(rangeSummary.in_qty)}</b></span>
            <span className="text-rose-700">-{t('Bán/Xuất:', 'Sold/Out:')} <b>{fmtNum(rangeSummary.out_qty)}</b></span>
            <span>{t('Cuối kỳ:', 'Closing:')} <b>{fmtNum(rangeSummary.close_qty)}</b> ({fmtVnd(rangeSummary.close_cst)})</span>
          </div>
        )}
      </div>
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <div className="p-2 rounded-lg bg-[#F8F4EC] text-[#234E36]">
            <Store className="w-5 h-5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-bold text-[#3B281A] text-base">
                Store 3001 — {t('Chi Tiết Tồn Kho Theo Barcode', 'Barcode Stock Breakdown')} ({fmtMonth(targetMonth)})
              </h2>
              {selectedSupplier !== 'ALL' && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-[#234E36] text-[#F8F4EC]">
                  {t('NCC:', 'Supplier:')} {selectedSupplier}
                  <button onClick={() => onSelectSupplier('ALL')} className="hover:text-[#D6BCA5] cursor-pointer" title={t('Bỏ lọc NCC', 'Clear')}>
                    <X className="w-3.5 h-3.5" />
                  </button>
                </span>
              )}
            </div>
            <p className="text-[11px] text-[#6e5543] mt-0.5">
              {t('Tồn kho từng mã sản phẩm tại Parkson Lê Thánh Tôn — đối chiếu trực tiếp tồn Kho 9005, sức bán 3 tháng và giá trị vốn.', 'Per-SKU stock at Parkson Store 3001 vs DC 9005 stock, 3-month velocity, and inventory value.')}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={selectedSupplier}
            onChange={(e) => { onSelectSupplier(e.target.value); setHighlightedBarcode(''); }}
            className="px-3 py-1.5 rounded-lg border border-[#D6BCA5] bg-[#FAF7F2] text-xs font-medium text-[#3B281A]"
          >
            <option value="ALL">{t('Tất cả NCC', 'All Suppliers')} ({suppliers.length} • {items.length} SKU)</option>
            {suppliers.map((s: any) => (
              <option key={s.supplier} value={s.supplier}>
                {s.supplier} ({s.cost_m}M • {s.sku_count} SKU)
              </option>
            ))}
          </select>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#6e5543] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              value={productSearch}
              onChange={(e) => setProductSearch(e.target.value)}
              placeholder={t('Tìm Barcode / Tên SP...', 'Search Barcode / Product...')}
              className="pl-8 pr-7 py-1.5 rounded-lg border border-[#E6DDD1] text-xs text-[#3B281A] w-44"
            />
            {productSearch && (
              <button onClick={() => setProductSearch('')} className="absolute right-2 top-1/2 -translate-y-1/2 text-[#6e5543] cursor-pointer">
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <button
            onClick={() => setShowChart(v => !v)}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer ${showChart ? 'bg-[#234E36] text-white border-[#234E36]' : 'bg-white text-[#3B281A] border-[#D6BCA5] hover:bg-[#F8F4EC]'}`}
          >
            {showChart ? t('Ẩn biểu đồ SP', 'Hide Chart') : t('Xem biểu đồ SP', 'Show Chart')}
          </button>

          {onClose && (
            <button
              onClick={onClose}
              className="px-2.5 py-1.5 rounded-lg border border-[#E6DDD1] text-xs text-[#6e5543] hover:bg-[#FAF7F2] cursor-pointer"
            >
              {t('Thu gọn', 'Collapse')}
            </button>
          )}
        </div>
      </div>

      {loading ? (
        <div className="py-8 text-center text-xs text-[#6e5543]">{t('Đang tải chi tiết từng Barcode Store 3001...', 'Loading Store 3001 Barcode details...')}</div>
      ) : (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            <div className="rounded-lg bg-[#FAF7F2] border border-[#EFE7DC] px-3 py-2">
              <div className="text-[11px] text-[#6e5543]">{t('Số mã SKU tồn', 'Stocked SKUs')}</div>
              <div className="text-base font-bold text-[#3B281A]">{fmtNum(filteredTotals.skuCount)}</div>
            </div>
            <div className="rounded-lg bg-[#FAF7F2] border border-[#EFE7DC] px-3 py-2">
              <div className="text-[11px] text-[#6e5543]">{t('Tổng tồn Store 3001', 'Total 3001 Stock')}</div>
              <div className="text-base font-bold text-[#234E36]">{fmtNum(filteredTotals.qty)} {t('sp', 'pcs')}</div>
            </div>
            <div className="rounded-lg bg-[#FAF7F2] border border-[#EFE7DC] px-3 py-2">
              <div className="text-[11px] text-[#6e5543]">{t('Giá trị vốn tồn 3001', '3001 Stock Cost')}</div>
              <div className="text-base font-bold text-[#3B281A]">
                {fmtVnd(filteredTotals.cost)}{' '}
                {totalCost > 0 && (
                  <span className="text-[11px] font-normal text-[#6e5543]">
                    ({Math.round((filteredTotals.cost / totalCost) * 100)}%)
                  </span>
                )}
              </div>
            </div>
            <div className="rounded-lg bg-[#FAF7F2] border border-[#EFE7DC] px-3 py-2">
              <div className="text-[11px] text-[#6e5543]">{t('Doanh số tháng', 'Monthly Sales')} {fmtMonth(targetMonth)}</div>
              <div className="text-base font-bold text-[#224B85]">{fmtVnd(filteredTotals.salesAmt)}</div>
            </div>
            <div className="rounded-lg bg-[#FAF7F2] border border-[#EFE7DC] px-3 py-2">
              <div className="text-[11px] text-[#6e5543]">{t('Bán 3 tháng • Tồn 9005', '3M Sold • WH 9005 Stock')}</div>
              <div className="text-base font-bold text-[#3B281A]">
                {fmtNum(filteredTotals.sold3m)} <span className="text-xs font-normal text-[#6e5543]">{t('bán ·', 'sold ·')} {fmtNum(filteredTotals.stock9005)} {t('ở 9005', 'at 9005')}</span>
              </div>
            </div>
          </div>

          {showChart && (
            <div className="rounded-xl border border-[#EFE7DC] bg-[#FCFBF9] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <div>
                  <h3 className="font-bold text-[#3B281A] text-xs uppercase tracking-wider flex items-center gap-1.5">
                    <Package className="w-4 h-4 text-[#234E36]" />
                    {t('Biểu Đồ Tổng Hợp Tồn Kho Từng Sản Phẩm', 'Product Inventory Breakdown Chart')} ({selectedSupplier === 'ALL' ? t('Toàn Store 3001', 'All Store 3001') : selectedSupplier})
                  </h3>
                  <p className="text-[11px] text-[#6e5543]">
                    {t('Nhấn thanh sản phẩm để làm nổi bật mã Barcode trong bảng bên dưới', 'Click any bar to highlight that Barcode in the table below')}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="inline-flex rounded-lg border border-[#E6DDD1] bg-white p-0.5 text-[11px]">
                    {([['close_qty', t('SL tồn', 'Stock Qty')], ['close_cst', t('Vốn (Tr đ)', 'Cost (M)')], ['sold_3m', t('Bán 3T', '3M Sold')]] as [StoreMetric, string][]).map(([k, lbl]) => (
                      <button
                        key={k}
                        onClick={() => setProductMetric(k)}
                        className={`px-2 py-1 rounded-md font-semibold cursor-pointer ${productMetric === k ? 'bg-[#3B281A] text-[#F8F4EC]' : 'text-[#6e5543]'}`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                  <div className="inline-flex rounded-lg border border-[#E6DDD1] bg-white p-0.5 text-[11px]">
                    {[15, 30, 0].map(lim => (
                      <button
                        key={lim}
                        onClick={() => setChartLimit(lim)}
                        className={`px-2 py-1 rounded-md cursor-pointer ${chartLimit === lim ? 'bg-[#D6BCA5] text-[#3B281A] font-semibold' : 'text-[#6e5543]'}`}
                      >
                        {lim === 0
                          ? (filteredProducts.length > 80 ? 'Top 80' : `${t('Tất cả', 'All')} (${filteredProducts.length})`)
                          : `Top ${lim}`}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              {productChartData.length > 0 ? (
                <div style={{ height: chartHeight }} className="w-full overflow-y-auto">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={productChartData} layout="vertical" margin={{ top: 4, right: 24, left: 8, bottom: 4 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#EFE7DC" horizontal={false} />
                      <XAxis type="number" tick={{ fontSize: 11, fill: '#6e5543' }} />
                      <YAxis dataKey="label" type="category" width={190} tick={{ fontSize: 11, fill: '#3B281A' }} interval={0} />
                      <Tooltip
                        content={({ active, payload }) => {
                          if (!active || !payload?.length) return null;
                          const it = payload[0].payload;
                          return (
                            <div className="bg-white border border-[#D6BCA5] rounded-lg px-3 py-2 shadow-lg text-xs max-w-xs">
                              <div className="font-bold text-[#3B281A]">{pName(it.barcode, it.product_name)}</div>
                              <div className="font-mono text-[11px] text-[#6e5543] mt-0.5">
                                Barcode: {it.barcode} • {t('NCC:', 'Supplier:')} {it.supplier}
                              </div>
                              <div className="grid grid-cols-2 gap-x-4 gap-y-1 mt-2 pt-1.5 border-t border-[#EFE7DC]">
                                <div>{t('Tồn Store 3001:', 'Store 3001:')} <strong className="text-[#234E36]">{fmtNum(it.close_qty)} {it.unit}</strong></div>
                                <div>{t('Tồn Kho 9005:', 'WH 9005:')} <strong className="text-[#224B85]">{fmtNum(it.stock_9005)}</strong></div>
                                <div>{t('Bán 3 tháng:', '3M Sold:')} <strong>{fmtNum(it.sold_3m)}</strong></div>
                                <div>{t('Bán tháng này:', 'This Month:')} <strong>{fmtNum(it.sales_qty)}</strong></div>
                                <div className="col-span-2">{t('Giá trị vốn tồn:', 'Stock Value:')} <strong className="text-[#3B281A]">{fmtVnd(it.close_cst)}</strong></div>
                                <div className="col-span-2">{t('Doanh số tháng:', 'Monthly Sales:')} <strong className="text-[#224B85]">{fmtVnd(it.sales_amt)}</strong></div>
                              </div>
                            </div>
                          );
                        }}
                      />
                      <Bar
                        dataKey="val"
                        name={metricLabel}
                        radius={[0, 4, 4, 0]}
                        cursor="pointer"
                        onClick={(entry: any) => {
                          if (entry?.barcode) setHighlightedBarcode(prev => (prev === entry.barcode ? '' : entry.barcode));
                        }}
                      >
                        {productChartData.map((entry: any) => (
                          <Cell
                            key={entry.barcode}
                            fill={highlightedBarcode === entry.barcode ? '#9A2B26' : metricColor}
                            opacity={highlightedBarcode && highlightedBarcode !== entry.barcode ? 0.5 : 1}
                          />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <div className="py-8 text-center text-xs text-[#6e5543]">{t('Không có sản phẩm phù hợp.', 'No matching products.')}</div>
              )}
            </div>
          )}

          <div className="overflow-x-auto border border-[#EFE7DC] rounded-xl">
            <div className="max-h-96 overflow-y-auto">
              <table className="w-full text-xs text-left">
                <thead className="sticky top-0 z-10 bg-[#F8F4EC] border-b border-[#E6DDD1] text-[#6e5543]">
                  <tr>
                    <th className="py-2.5 px-3">Barcode</th>
                    <th className="py-2.5 px-3">{t('Tên sản phẩm', 'Product Name')}</th>
                    <th className="py-2.5 px-3">{t('NCC', 'Supplier')}</th>
                    <th className="py-2.5 px-3 text-right">
                      <button onClick={() => toggleSort('close_qty')} className="inline-flex items-center gap-1 cursor-pointer font-semibold">
                        {t('Tồn 3001', '3001 Stock')} <ArrowDownUp className="w-3 h-3" />
                      </button>
                    </th>
                    <th className="py-2.5 px-3 text-right">
                      <button onClick={() => toggleSort('stock_9005')} className="inline-flex items-center gap-1 cursor-pointer font-semibold">
                        {t('Tồn 9005', '9005 Stock')} <ArrowDownUp className="w-3 h-3" />
                      </button>
                    </th>
                    <th className="py-2.5 px-3 text-right">
                      <button onClick={() => toggleSort('sold_3m')} className="inline-flex items-center gap-1 cursor-pointer font-semibold">
                        {t('Bán 3T', '3M Sold')} <ArrowDownUp className="w-3 h-3" />
                      </button>
                    </th>
                    <th className="py-2.5 px-3 text-right">
                      <button onClick={() => toggleSort('sales_amt')} className="inline-flex items-center gap-1 cursor-pointer font-semibold">
                        {t('Doanh số tháng', 'Monthly Sales')} <ArrowDownUp className="w-3 h-3" />
                      </button>
                    </th>
                    <th className="py-2.5 px-3 text-right">
                      <button onClick={() => toggleSort('close_cst')} className="inline-flex items-center gap-1 cursor-pointer font-semibold">
                        {t('Giá trị tồn', 'Stock Value')} <ArrowDownUp className="w-3 h-3" />
                      </button>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F0E9DF]">
                  {filteredProducts.map((it: any) => {
                    const isHi = highlightedBarcode === it.barcode;
                    const pctBar = Math.min(100, Math.round(((it.close_cst || 0) / maxItemCost) * 100));
                    return (
                      <tr
                        key={it.barcode}
                        onClick={() => setHighlightedBarcode(isHi ? '' : it.barcode)}
                        className={`cursor-pointer ${isHi ? 'bg-amber-50/90 ring-1 ring-inset ring-[#9A2B26]/30' : 'hover:bg-[#FAF7F2]'}`}
                      >
                        <td className="py-2 px-3 font-mono text-[11px] text-[#6e5543] whitespace-nowrap">{it.barcode}</td>
                        <td className="py-2 px-3 font-medium text-[#3B281A]">{pName(it.barcode, it.product_name)}</td>
                        <td className="py-2 px-3">
                          <button
                            onClick={(e) => { e.stopPropagation(); onSelectSupplier(it.supplier); }}
                            className="text-[11px] px-2 py-0.5 rounded bg-[#F8F4EC] text-[#3B281A] hover:bg-[#D6BCA5]/50 cursor-pointer"
                          >
                            {it.supplier}
                          </button>
                        </td>
                        <td className="py-2 px-3 text-right font-bold text-[#234E36]">{fmtNum(it.close_qty)}</td>
                        <td className="py-2 px-3 text-right text-[#224B85] font-medium">{fmtNum(it.stock_9005)}</td>
                        <td className="py-2 px-3 text-right text-[#6e5543]">{fmtNum(it.sold_3m)}</td>
                        <td className="py-2 px-3 text-right text-[#6e5543] whitespace-nowrap">{fmtVnd(it.sales_amt)}</td>
                        <td className="py-2 px-3 text-right whitespace-nowrap">
                          <div className="inline-flex flex-col items-end">
                            <span className="font-semibold text-[#3B281A]">{fmtVnd(it.close_cst)}</span>
                            <div className="w-16 h-1.5 bg-[#EFE7DC] rounded-full overflow-hidden mt-0.5">
                              <div className="h-full bg-[#234E36] rounded-full" style={{ width: `${pctBar}%` }} />
                            </div>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {filteredProducts.length === 0 && (
                    <tr><td colSpan={8} className="py-8 text-center text-[#6e5543]">{t('Không tìm thấy sản phẩm nào trong Store 3001.', 'No products found in Store 3001.')}</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
