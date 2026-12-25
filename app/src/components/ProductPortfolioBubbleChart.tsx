import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Maximize2, Minimize2, RotateCcw, ZoomIn, ZoomOut } from 'lucide-react';
import {
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from 'recharts';
import { fmtNum, fmtVnd } from '../api';
import { useI18n } from '../i18n';

export type AxisMode = 'portfolio' | 'finance' | 'moving' | 'gmroi';

export interface PortfolioSkuChild {
  barcode: string;
  sku: string;
  name_vn: string;
  name_en: string;
  design_line: string;
  business_model: string;
  category: string;
  family: string;
  sub_family: string;
  supplier_code: string;
  supplier_name: string;
  color_group: string;
  material_group: string;
  pos_status: string;
  retail_price: number;
  cost_price: number;
  months_on_shelf: number;
  units_sold: number;
  revenue: number;
  cogs: number;
  profit: number;
  rev_per_month: number;
  units_per_month: number;
  profit_per_month: number;
  margin_pct: number;
  stock_qty_3001: number;
  stock_qty_9005: number;
  stock_qty_total: number;
  cash_in_stock: number;
  sell_through_pct: number;
  stock_cover_months: number;
  gmroi: number;
}

export interface PortfolioBubble {
  id: string;
  label: string;
  sublabel: string;
  business_model: string;
  category: string;
  supplier: string;
  sku_count: number;
  months_on_shelf: number;
  units_sold: number;
  revenue: number;
  cogs: number;
  profit: number;
  rev_per_month: number;
  rev_per_month_m: number;
  units_per_month: number;
  profit_per_month: number;
  profit_per_month_m: number;
  margin_pct: number;
  stock_qty_3001: number;
  stock_qty_9005: number;
  stock_qty_total: number;
  cash_in_stock: number;
  cash_in_stock_m: number;
  sell_through_pct: number;
  stock_cover_months: number;
  gmroi: number;
  negative_margin: boolean;
  quadrant: 'hero' | 'revenue_driver' | 'traffic_driver' | 'needs_review';
  action_code: 'expand_reorder' | 'fix_margin' | 'overstocked' | 'slow_seller' | 'wait_for_data' | 'healthy';
  action_severity: string;
  action_reason: string;
  children: PortfolioSkuChild[];
}

export interface PortfolioMedians {
  portfolio: { x: number; y: number };
  finance: { x: number; y: number };
  moving: { x: number; y: number };
  gmroi: { x: number; y: number };
}

interface Props {
  bubbles: PortfolioBubble[];
  medians: PortfolioMedians;
  axisMode: AxisMode;
  selectedId: string | null;
  showLabels: boolean;
  isFullscreen?: boolean;
  onToggleFullscreen?: () => void;
  onSelect: (bubble: PortfolioBubble) => void;
}

const QUADRANT_FILL: Record<string, { fill: string; stroke: string }> = {
  hero: { fill: 'rgba(76, 175, 106, 0.56)', stroke: '#2F7A47' },
  revenue_driver: { fill: 'rgba(91, 155, 213, 0.54)', stroke: '#2B6299' },
  traffic_driver: { fill: 'rgba(230, 180, 76, 0.62)', stroke: '#A67213' },
  needs_review: { fill: 'rgba(224, 108, 108, 0.54)', stroke: '#B33B3B' },
};

const ACTION_BADGE_MAP: Record<string, { vi: string; en: string; cls: string }> = {
  expand_reorder: { vi: 'Mở rộng / Đặt thêm', en: 'Expand / Reorder', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  fix_margin: { vi: 'Chỉnh giá / Margin', en: 'Fix Margin', cls: 'bg-red-50 text-red-800 border-red-200' },
  overstocked: { vi: 'Tồn cao (>18T)', en: 'Overstocked (>18M)', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  slow_seller: { vi: 'Bán chậm (<20% ST)', en: 'Slow Seller', cls: 'bg-rose-50 text-rose-800 border-rose-200' },
  wait_for_data: { vi: 'Chờ dữ liệu (<6T)', en: 'Wait for Data (<6M)', cls: 'bg-sky-50 text-sky-800 border-sky-200' },
  healthy: { vi: 'Ổn định', en: 'Healthy', cls: 'bg-stone-100 text-stone-700 border-stone-200' },
};

interface ViewWindow {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

export default function ProductPortfolioBubbleChart({
  bubbles,
  medians,
  axisMode,
  selectedId,
  showLabels,
  isFullscreen = false,
  onToggleFullscreen,
  onSelect,
}: Props) {
  const { t } = useI18n();
  const plotContainerRef = useRef<HTMLDivElement | null>(null);
  const [viewWin, setViewWin] = useState<ViewWindow | null>(null);
  const [dragOrigin, setDragOrigin] = useState<{
    clientX: number;
    clientY: number;
    startWin: ViewWindow;
    moved: boolean;
  } | null>(null);

  const axisConfig = useMemo(() => {
    if (axisMode === 'finance') {
      return {
        xLabel: t('Sell-through (%)', 'Sell-through (%)'),
        yLabel: t('Biên LN gộp (%)', 'Gross Margin (%)'),
        zLabel: t('Vốn tồn kho (Tr đ)', 'Cash in Stock (M)'),
        medX: medians.finance.x,
        medY: medians.finance.y,
        qTL: t('Margin cao • Chậm ra hàng', 'High Margin • Slow Moving'),
        qTR: t('Ngôi sao (ST cao & Margin cao)', 'Star (High ST & Margin)'),
        qBL: t('Cần xử lý (ST thấp & Margin thấp)', 'Needs Review'),
        qBR: t('Chạy hàng • Margin mỏng', 'Fast Moving • Thin Margin'),
      };
    }
    if (axisMode === 'moving') {
      return {
        xLabel: t('Stock Cover (Tháng tồn, trần 36T)', 'Stock Cover (Months, cap 36M)'),
        yLabel: t('Lợi nhuận / tháng (Tr đ)', 'Profit / Month (M VND)'),
        zLabel: t('Vốn tồn kho (Tr đ)', 'Cash in Stock (M)'),
        medX: Math.min(36, medians.moving.x),
        medY: medians.moving.y,
        qTL: t('Lợi nhuận cao • Tồn gọn (Tối ưu)', 'High Profit • Lean Stock'),
        qTR: t('Lợi nhuận cao • Tồn dày (Chú ý vốn)', 'High Profit • Heavy Stock'),
        qBL: t('Lợi nhuận thấp • Tồn gọn', 'Low Profit • Lean Stock'),
        qBR: t('Cảnh báo: Chậm & Giam vốn', 'Warning: Slow & Cash-Heavy'),
      };
    }
    if (axisMode === 'gmroi') {
      return {
        xLabel: t('GMROI (Lãi năm / Vốn tồn)', 'GMROI (Annual Profit / Stock)'),
        yLabel: t('Lợi nhuận / tháng (Tr đ)', 'Profit / Month (M VND)'),
        zLabel: t('Doanh thu / tháng (Tr đ)', 'Revenue / Month (M)'),
        medX: medians.gmroi.x,
        medY: medians.gmroi.y,
        qTL: t('LN cao • Vòng quay vốn chậm', 'High Profit • Low GMROI'),
        qTR: t('Siêu hiệu quả vốn (Hero)', 'Capital Champion (Hero)'),
        qBL: t('Cần tối ưu / Xả tồn', 'Needs Review'),
        qBR: t('Quay vốn nhanh • Quy mô nhỏ', 'High GMROI • Small Scale'),
      };
    }
    return {
      xLabel: t('SL bán / tháng (pcs)', 'Units sold / month'),
      yLabel: t('Doanh thu / tháng (Tr đ)', 'Revenue / month (M VND)'),
      zLabel: t('Vốn tồn kho (Tr đ)', 'Cash in Stock (M)'),
      medX: medians.portfolio.x,
      medY: medians.portfolio.y,
      qTL: t('Revenue driver (Giá trị cao)', 'Revenue driver'),
      qTR: t('Hero (Bán chạy & DT cao)', 'Hero'),
      qBL: t('Needs review (Cần xem xét)', 'Needs review'),
      qBR: t('Traffic driver (Kéo khách)', 'Traffic driver'),
    };
  }, [axisMode, medians, t]);

  const points = useMemo(() => {
    return bubbles.map(b => {
      let x = b.units_per_month;
      let y = b.rev_per_month_m;
      let z = b.cash_in_stock_m;
      if (axisMode === 'finance') {
        x = b.sell_through_pct;
        y = b.margin_pct;
        z = b.cash_in_stock_m;
      } else if (axisMode === 'moving') {
        x = Math.min(36, b.stock_cover_months);
        y = b.profit_per_month_m;
        z = b.cash_in_stock_m;
      } else if (axisMode === 'gmroi') {
        x = Math.min(12, b.gmroi);
        y = b.profit_per_month_m;
        z = b.rev_per_month_m;
      }
      let dynamicQuad: PortfolioBubble['quadrant'] = b.quadrant;
      if (axisMode === 'moving') {
        const xGood = x <= axisConfig.medX;
        const yGood = y >= axisConfig.medY;
        dynamicQuad = xGood && yGood ? 'hero' : (!xGood && yGood ? 'revenue_driver' : (xGood && !yGood ? 'traffic_driver' : 'needs_review'));
      } else if (axisMode !== 'portfolio') {
        const xGood = x >= axisConfig.medX;
        const yGood = y >= axisConfig.medY;
        dynamicQuad = xGood && yGood ? 'hero' : (!xGood && yGood ? 'revenue_driver' : (xGood && !yGood ? 'traffic_driver' : 'needs_review'));
      }
      return {
        ...b,
        x: Number(x.toFixed(2)),
        y: Number(y.toFixed(2)),
        z: Math.max(0.1, Number(z.toFixed(2))),
        dynamicQuad,
      };
    });
  }, [bubbles, axisMode, axisConfig.medX, axisConfig.medY]);

  const maxZ = useMemo(() => Math.max(1, ...points.map(p => p.z)), [points]);

  // Base full domain (100% zoom)
  const baseWin = useMemo((): ViewWindow => {
    if (!points.length) return { x0: 0, x1: 10, y0: 0, y1: 10 };
    const minX = Math.min(0, ...points.map(p => p.x));
    const maxX = Math.max(axisConfig.medX * 1.2, ...points.map(p => p.x));
    const padX = Math.max(0.5, (maxX - minX) * 0.12);

    const minY = Math.min(0, ...points.map(p => p.y));
    const maxY = Math.max(axisConfig.medY * 1.2, ...points.map(p => p.y));
    const padY = Math.max(0.5, (maxY - minY) * 0.14);

    return {
      x0: minX < 0 ? Number((minX - padX).toFixed(1)) : 0,
      x1: Number((maxX + padX).toFixed(1)),
      y0: minY < 0 ? Number((minY - padY).toFixed(1)) : 0,
      y1: Number((maxY + padY).toFixed(1)),
    };
  }, [points, axisConfig.medX, axisConfig.medY]);

  // Reset zoom whenever axisMode or dataset changes
  useEffect(() => {
    setViewWin(null);
  }, [axisMode, bubbles]);

  const activeWin = viewWin || baseWin;
  const zoomPct = useMemo(() => {
    const baseSpan = Math.max(0.01, baseWin.x1 - baseWin.x0);
    const curSpan = Math.max(0.01, activeWin.x1 - activeWin.x0);
    return Math.round((baseSpan / curSpan) * 100);
  }, [baseWin, activeWin]);

  const applyZoom = (factor: number, normX = 0.5, normY = 0.5) => {
    setViewWin(prev => {
      const cur = prev || baseWin;
      const baseSpanX = Math.max(0.1, baseWin.x1 - baseWin.x0);
      const baseSpanY = Math.max(0.1, baseWin.y1 - baseWin.y0);

      const curSpanX = cur.x1 - cur.x0;
      const curSpanY = cur.y1 - cur.y0;
      const nextSpanX = Math.max(baseSpanX / 10, Math.min(baseSpanX, curSpanX * factor));
      const nextSpanY = Math.max(baseSpanY / 10, Math.min(baseSpanY, curSpanY * factor));

      // If back to 100%, reset cleanly to null
      if (nextSpanX >= baseSpanX * 0.99 && nextSpanY >= baseSpanY * 0.99) {
        return null;
      }

      const anchorX = cur.x0 + curSpanX * normX;
      const anchorY = cur.y0 + curSpanY * normY;

      let nx0 = anchorX - nextSpanX * normX;
      let nx1 = nx0 + nextSpanX;
      let ny0 = anchorY - nextSpanY * normY;
      let ny1 = ny0 + nextSpanY;

      // Clamp within base bounds
      if (nx0 < baseWin.x0) { nx1 += baseWin.x0 - nx0; nx0 = baseWin.x0; }
      if (nx1 > baseWin.x1) { nx0 -= nx1 - baseWin.x1; nx1 = baseWin.x1; }
      if (ny0 < baseWin.y0) { ny1 += baseWin.y0 - ny0; ny0 = baseWin.y0; }
      if (ny1 > baseWin.y1) { ny0 -= ny1 - baseWin.y1; ny1 = baseWin.y1; }

      return {
        x0: Number(Math.max(baseWin.x0, nx0).toFixed(2)),
        x1: Number(Math.min(baseWin.x1, nx1).toFixed(2)),
        y0: Number(Math.max(baseWin.y0, ny0).toFixed(2)),
        y1: Number(Math.min(baseWin.y1, ny1).toFixed(2)),
      };
    });
  };

  // Native non-passive wheel listener for smooth Ctrl + Mouse Wheel Zoom In / Out
  useEffect(() => {
    const el = plotContainerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      e.stopPropagation();
      const rect = el.getBoundingClientRect();
      // Approximate inner plot margins inside ScatterChart
      const plotLeft = rect.left + 64;
      const plotRight = rect.right - 24;
      const plotTop = rect.top + 10;
      const plotBottom = rect.bottom - 44;
      const normX = Math.max(0, Math.min(1, (e.clientX - plotLeft) / Math.max(1, plotRight - plotLeft)));
      // SVG Y increases downward, data Y increases upward
      const normY = Math.max(0, Math.min(1, 1 - (e.clientY - plotTop) / Math.max(1, plotBottom - plotTop)));
      const factor = e.deltaY < 0 ? 0.8 : 1.25;
      applyZoom(factor, normX, normY);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [baseWin]);

  // Filter points visible inside the current zoomed window (with slight margin) and sort by Z desc
  const visiblePoints = useMemo(() => {
    const padX = (activeWin.x1 - activeWin.x0) * 0.04;
    const padY = (activeWin.y1 - activeWin.y0) * 0.04;
    return points
      .filter(p =>
        p.x >= activeWin.x0 - padX &&
        p.x <= activeWin.x1 + padX &&
        p.y >= activeWin.y0 - padY &&
        p.y <= activeWin.y1 + padY
      )
      .sort((a, b) => b.z - a.z);
  }, [points, activeWin]);

  const handleMouseDown = (e: React.MouseEvent) => {
    if (!viewWin || e.button !== 0) return;
    setDragOrigin({ clientX: e.clientX, clientY: e.clientY, startWin: viewWin, moved: false });
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!dragOrigin || !plotContainerRef.current) return;
    const dxPx = e.clientX - dragOrigin.clientX;
    const dyPx = e.clientY - dragOrigin.clientY;
    if (!dragOrigin.moved && Math.hypot(dxPx, dyPx) < 4) return;
    const rect = plotContainerRef.current.getBoundingClientRect();
    const plotW = Math.max(100, rect.width - 88);
    const plotH = Math.max(100, rect.height - 54);
    const spanX = dragOrigin.startWin.x1 - dragOrigin.startWin.x0;
    const spanY = dragOrigin.startWin.y1 - dragOrigin.startWin.y0;
    const shiftX = -(dxPx / plotW) * spanX;
    const shiftY = (dyPx / plotH) * spanY;

    let nx0 = dragOrigin.startWin.x0 + shiftX;
    let nx1 = dragOrigin.startWin.x1 + shiftX;
    let ny0 = dragOrigin.startWin.y0 + shiftY;
    let ny1 = dragOrigin.startWin.y1 + shiftY;

    if (nx0 < baseWin.x0) { nx1 += baseWin.x0 - nx0; nx0 = baseWin.x0; }
    if (nx1 > baseWin.x1) { nx0 -= nx1 - baseWin.x1; nx1 = baseWin.x1; }
    if (ny0 < baseWin.y0) { ny1 += baseWin.y0 - ny0; ny0 = baseWin.y0; }
    if (ny1 > baseWin.y1) { ny0 -= ny1 - baseWin.y1; ny1 = baseWin.y1; }

    setDragOrigin(d => (d ? { ...d, moved: true } : null));
    setViewWin({
      x0: Number(nx0.toFixed(2)),
      x1: Number(nx1.toFixed(2)),
      y0: Number(ny0.toFixed(2)),
      y1: Number(ny1.toFixed(2)),
    });
  };

  const handleMouseUp = () => {
    if (dragOrigin) setDragOrigin(null);
  };

  const renderBubbleShape = (props: any) => {
    const { cx, cy, payload } = props;
    if (!Number.isFinite(cx) || !Number.isFinite(cy) || !payload) return null;
    const ratio = Math.sqrt(Math.max(0.05, payload.z) / maxZ);
    const radius = Math.max(7, Math.min(isFullscreen ? 42 : 34, 7 + ratio * (isFullscreen ? 34 : 27)));
    const style = QUADRANT_FILL[payload.dynamicQuad] || QUADRANT_FILL.needs_review;
    const isSelected = selectedId === payload.id;
    const isNegMargin = Boolean(payload.negative_margin);

    const shortLabel = String(payload.label || '').length > 22
      ? `${String(payload.label).slice(0, 20)}…`
      : String(payload.label || '');

    return (
      <g
        className="cursor-pointer transition-opacity hover:opacity-95"
        onClick={(ev) => {
          ev.stopPropagation();
          onSelect(payload);
        }}
      >
        {isSelected && (
          <circle
            cx={cx}
            cy={cy}
            r={radius + 4}
            fill="none"
            stroke="#3B281A"
            strokeWidth={2.5}
          />
        )}
        <circle
          cx={cx}
          cy={cy}
          r={radius}
          fill={style.fill}
          stroke={isNegMargin ? '#B91C1C' : style.stroke}
          strokeWidth={isNegMargin ? 2.5 : isSelected ? 2 : 1.1}
          strokeDasharray={isNegMargin ? '4 2' : undefined}
        />
        {showLabels && (
          <text
            x={cx}
            y={cy + 3}
            textAnchor="middle"
            fill="#2B1D13"
            fontSize={radius >= 18 ? 10.5 : 9.5}
            fontWeight={isSelected ? 700 : 500}
            style={{ pointerEvents: 'none', textShadow: '0 1px 2px rgba(255,255,255,0.85)' }}
          >
            {shortLabel}
          </text>
        )}
      </g>
    );
  };

  if (!points.length) {
    return (
      <div className="h-[440px] flex items-center justify-center text-sm text-[#6e5543] bg-[#FAF7F2] rounded-xl border border-[#E6DDD1]">
        {t('Không có dữ liệu sản phẩm khớp bộ lọc hiện tại.', 'No product data matching current filters.')}
      </div>
    );
  }

  const showMedX = axisConfig.medX >= activeWin.x0 && axisConfig.medX <= activeWin.x1;
  const showMedY = axisConfig.medY >= activeWin.y0 && axisConfig.medY <= activeWin.y1;

  return (
    <div className={`relative bg-[#FCFBF8] rounded-xl border border-[#E6DDD1] p-3 flex flex-col ${isFullscreen ? 'h-full' : ''}`}>
      {/* Top Toolbar inside Chart: Quadrant Labels + Zoom & Fullscreen Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-1.5">
        <div className="pointer-events-none flex items-center gap-4 text-[11px] font-semibold">
          <span className="text-[#2B6299]">{axisConfig.qTL}</span>
          <span className="text-[#2F7A47]">{axisConfig.qTR}</span>
        </div>

        <div className="flex items-center gap-1.5">
          <span className="hidden sm:inline text-[10.5px] text-[#8C7564] mr-1">
            {t('Giữ Ctrl + cuộn chuột để Zoom', 'Hold Ctrl + Scroll to Zoom')}
            {zoomPct > 100 ? t(' · Kéo chuột để di chuyển', ' · Drag to pan') : ''}
          </span>
          <div className="inline-flex items-center rounded-lg border border-[#D6BCA5] bg-white overflow-hidden">
            <button
              type="button"
              onClick={() => applyZoom(1.25)}
              disabled={zoomPct <= 100}
              className="p-1.5 hover:bg-[#FAF7F2] disabled:opacity-40 cursor-pointer"
              title={t('Thu nhỏ (Zoom out)', 'Zoom out')}
            >
              <ZoomOut className="w-3.5 h-3.5 text-[#3B281A]" />
            </button>
            <span className="px-2 text-[11px] font-bold text-[#3B281A] font-mono border-x border-[#EFE7DC] min-w-[46px] text-center">
              {zoomPct}%
            </span>
            <button
              type="button"
              onClick={() => applyZoom(0.8)}
              disabled={zoomPct >= 950}
              className="p-1.5 hover:bg-[#FAF7F2] disabled:opacity-40 cursor-pointer"
              title={t('Phóng to (Zoom in)', 'Zoom in')}
            >
              <ZoomIn className="w-3.5 h-3.5 text-[#3B281A]" />
            </button>
          </div>
          {zoomPct > 100 && (
            <button
              type="button"
              onClick={() => setViewWin(null)}
              className="px-2 py-1 rounded-lg border border-[#D6BCA5] bg-white hover:bg-[#FAF7F2] text-[11px] font-semibold text-[#3B281A] inline-flex items-center gap-1 cursor-pointer"
              title={t('Về 100%', 'Reset 100%')}
            >
              <RotateCcw className="w-3 h-3" />
              100%
            </button>
          )}
          {onToggleFullscreen && (
            <button
              type="button"
              onClick={onToggleFullscreen}
              className="px-2.5 py-1 rounded-lg border border-[#D6BCA5] bg-white hover:bg-[#FAF7F2] text-[11px] font-semibold text-[#3B281A] inline-flex items-center gap-1 cursor-pointer"
              title={isFullscreen ? t('Thu gọn (Esc)', 'Exit Fullscreen (Esc)') : t('Mở rộng toàn màn hình', 'Expand Fullscreen')}
            >
              {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
              {isFullscreen ? t('Thu gọn', 'Exit') : t('Toàn màn hình', 'Fullscreen')}
            </button>
          )}
        </div>
      </div>

      {/* Interactive Zoomable / Pannable Plot Area */}
      <div
        ref={plotContainerRef}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseUp}
        className={`w-full select-none ${isFullscreen ? 'flex-1 min-h-[480px]' : 'h-[430px]'} ${
          viewWin ? (dragOrigin ? 'cursor-grabbing' : 'cursor-grab') : ''
        }`}
      >
        <ResponsiveContainer width="100%" height="100%">
          <ScatterChart margin={{ top: 10, right: 24, bottom: 26, left: 12 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#EDE5D8" />
            <XAxis
              type="number"
              dataKey="x"
              domain={[activeWin.x0, activeWin.x1]}
              allowDataOverflow
              tick={{ fontSize: 11, fill: '#5C4636' }}
              stroke="#C9B9A6"
              label={{ value: axisConfig.xLabel, position: 'insideBottom', offset: -14, fontSize: 11, fill: '#5C4636', fontWeight: 600 }}
            />
            <YAxis
              type="number"
              dataKey="y"
              domain={[activeWin.y0, activeWin.y1]}
              allowDataOverflow
              tick={{ fontSize: 11, fill: '#5C4636' }}
              stroke="#C9B9A6"
              label={{ value: axisConfig.yLabel, angle: -90, position: 'insideLeft', offset: 2, fontSize: 11, fill: '#5C4636', fontWeight: 600 }}
            />
            <ZAxis type="number" dataKey="z" range={[80, 2600]} />
            {showMedX && <ReferenceLine x={axisConfig.medX} stroke="#7A6554" strokeDasharray="5 4" strokeWidth={1.2} />}
            {showMedY && <ReferenceLine y={axisConfig.medY} stroke="#7A6554" strokeDasharray="5 4" strokeWidth={1.2} />}
            <Tooltip
              cursor={{ strokeDasharray: '3 3', stroke: '#8C7564' }}
              content={({ active, payload }) => {
                if (!active || !payload?.length) return null;
                const b = payload[0]?.payload as PortfolioBubble | undefined;
                if (!b) return null;
                const act = ACTION_BADGE_MAP[b.action_code] || ACTION_BADGE_MAP.healthy;
                return (
                  <div className="bg-white/95 backdrop-blur-sm border border-[#D6BCA5] rounded-xl shadow-lg p-3 text-xs text-[#3B281A] max-w-[300px]">
                    <div className="flex items-start justify-between gap-2 mb-1.5">
                      <div>
                        <div className="font-bold text-sm text-[#2B1D13] leading-tight">{b.label}</div>
                        <div className="text-[11px] text-[#7A6351]">{b.sublabel} • {b.sku_count} SKU • {b.months_on_shelf}T</div>
                      </div>
                      <span className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold whitespace-nowrap ${act.cls}`}>
                        {t(act.vi, act.en)}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-x-3 gap-y-1 pt-1.5 border-t border-[#EFE7DC]">
                      <div className="flex justify-between">
                        <span className="text-[#7A6351]">{t('DT/tháng:', 'Rev/mo:')}</span>
                        <span className="font-semibold">{fmtVnd(b.rev_per_month)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-[#7A6351]">{t('SL/tháng:', 'Units/mo:')}</span>
                        <span className="font-semibold">{fmtNum(b.units_per_month)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-[#7A6351]">{t('LN/tháng:', 'Profit/mo:')}</span>
                        <span className={`font-semibold ${b.profit_per_month < 0 ? 'text-red-600' : 'text-emerald-700'}`}>
                          {fmtVnd(b.profit_per_month)}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-[#7A6351]">Margin:</span>
                        <span className={`font-semibold ${b.margin_pct < 0 ? 'text-red-600' : b.margin_pct < 22 ? 'text-amber-700' : 'text-emerald-700'}`}>
                          {b.margin_pct}%
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-[#7A6351]">{t('Vốn tồn:', 'Stock Cash:')}</span>
                        <span className="font-semibold">{fmtVnd(b.cash_in_stock)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-[#7A6351]">{t('Tồn 3001/9005:', 'Qty 3/9:')}</span>
                        <span className="font-semibold">{fmtNum(b.stock_qty_3001)} / {fmtNum(b.stock_qty_9005)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-[#7A6351]">Sell-through:</span>
                        <span className="font-semibold">{b.sell_through_pct}%</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-[#7A6351]">Stock Cover:</span>
                        <span className={`font-semibold ${b.stock_cover_months > 18 ? 'text-amber-700' : ''}`}>
                          {b.stock_cover_months >= 99 ? '99+ T' : `${b.stock_cover_months} T`}
                        </span>
                      </div>
                      <div className="flex justify-between col-span-2 pt-1 border-t border-[#F4EFE8]">
                        <span className="text-[#7A6351]">GMROI:</span>
                        <span className="font-bold text-[#3B281A]">{b.gmroi}x</span>
                      </div>
                    </div>
                    <div className="mt-1.5 text-[10.5px] text-[#6e5543] italic">
                      {b.action_reason} — {t('Click bong bóng để xem chi tiết SKU', 'Click bubble to inspect SKUs')}
                    </div>
                  </div>
                );
              }}
            />
            <Scatter
              data={visiblePoints}
              shape={renderBubbleShape}
              isAnimationActive={false}
            />
          </ScatterChart>
        </ResponsiveContainer>
      </div>

      {/* Bottom Quadrant Watermarks + Legend */}
      <div className="pointer-events-none flex items-center justify-between text-[11px] font-semibold px-10 -mt-1">
        <span className="text-[#B33B3B]">{axisConfig.qBL}</span>
        <span className="text-[#A67213]">{axisConfig.qBR}</span>
      </div>

      <div className="mt-2 pt-2 border-t border-[#EFE7DC] flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#6e5543]">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-[#4CAF6A]/70 border border-[#2F7A47]" />
            Hero
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-[#5B9BD5]/70 border border-[#2B6299]" />
            Revenue driver
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-[#E6B44C]/80 border border-[#A67213]" />
            Traffic driver
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-[#E06C6C]/70 border border-[#B33B3B]" />
            Needs review
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-white border-2 border-dashed border-[#B91C1C]" />
            {t('Viền đỏ đứt = Lỗ biên (<0%)', 'Dashed red = Negative Margin')}
          </span>
        </div>
        <div>
          {t('Kích thước bong bóng =', 'Bubble size =')} <strong>{axisConfig.zLabel}</strong> · {t('Đường đứt = Trung vị (Median)', 'Dashed = Group Median')}
        </div>
      </div>
    </div>
  );
}
