import React, { useId, useState } from 'react';
import { Cell, Pie, PieChart, ResponsiveContainer, Sector, Tooltip } from 'recharts';

export interface PieDatum {
  key: string;
  name: string;
  value: number;
  sharePct?: number;
  subText?: string;
  color: string;
}

interface Props {
  data: PieDatum[];
  centerLabel?: string;
  centerValue?: string;
  formatValue?: (v: number) => string;
  height?: number;
  innerRadius?: number;
  outerRadius?: number;
  onSliceClick?: (datum: PieDatum) => void;
}

const DEFAULT_COLORS = [
  '#224B85', '#234E36', '#B57335', '#6B4E71', '#A50064',
  '#0066B3', '#C98A2C', '#4E6E58', '#8B4A3A', '#5D6D7E',
];

export default function SalesOverviewPieChart({
  data,
  centerLabel,
  centerValue,
  formatValue = (v) => v.toLocaleString('vi-VN'),
  height = 240,
  innerRadius = 54,
  outerRadius = 86,
  onSliceClick,
}: Props) {
  const uid = useId().replace(/:/g, '');
  const shadowId = `pieShadow_${uid}`;
  const activeShadowId = `pieActiveShadow_${uid}`;
  const [activeIndex, setActiveIndex] = useState<number>(-1);

  const safeData = data.filter(d => d.value > 0);
  const total = safeData.reduce((s, d) => s + d.value, 0);

  if (!safeData.length) {
    return (
      <div className="flex items-center justify-center text-xs text-[#8C7A6B]" style={{ height }}>
        Chưa có dữ liệu
      </div>
    );
  }

  const renderActiveShape = (props: any) => {
    const { cx, cy, innerRadius: ir, outerRadius: or, startAngle, endAngle, fill } = props;
    return (
      <g filter={`url(#${activeShadowId})`} style={{ cursor: 'pointer', transition: 'transform 160ms ease' }}>
        <Sector
          cx={cx}
          cy={cy}
          innerRadius={Math.max(0, ir - 2)}
          outerRadius={or + 9}
          startAngle={startAngle}
          endAngle={endAngle}
          fill={fill}
          stroke="#FFFDF9"
          strokeWidth={2}
        />
        <Sector
          cx={cx}
          cy={cy}
          innerRadius={or + 12}
          outerRadius={or + 15}
          startAngle={startAngle}
          endAngle={endAngle}
          fill={fill}
          opacity={0.45}
        />
      </g>
    );
  };

  const activeDatum = activeIndex >= 0 && activeIndex < safeData.length ? safeData[activeIndex] : null;
  const displayCenterLabel = activeDatum ? activeDatum.name : centerLabel;
  const displayCenterValue = activeDatum
    ? `${(activeDatum.sharePct ?? (total > 0 ? (activeDatum.value / total) * 100 : 0)).toFixed(1)}%`
    : centerValue;

  return (
    <div className="flex flex-col sm:flex-row items-center gap-3 w-full">
      <div className="relative shrink-0 w-full sm:w-[235px]" style={{ height }}>
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <defs>
              <filter id={shadowId} x="-25%" y="-25%" width="150%" height="150%">
                <feDropShadow dx="0" dy="5" stdDeviation="6" floodColor="#3B281A" floodOpacity="0.22" />
              </filter>
              <filter id={activeShadowId} x="-35%" y="-35%" width="170%" height="170%">
                <feDropShadow dx="0" dy="8" stdDeviation="8" floodColor="#1E140C" floodOpacity="0.34" />
              </filter>
            </defs>
            <Pie
              data={safeData}
              dataKey="value"
              nameKey="name"
              cx="50%"
              cy="50%"
              innerRadius={innerRadius}
              outerRadius={outerRadius}
              paddingAngle={safeData.length > 1 ? 2 : 0}
              stroke="#FFFDF9"
              strokeWidth={1.5}
              activeIndex={activeIndex >= 0 ? activeIndex : undefined}
              activeShape={renderActiveShape}
              onMouseEnter={(_, idx) => setActiveIndex(idx)}
              onMouseLeave={() => setActiveIndex(-1)}
              onClick={(_, idx) => {
                if (onSliceClick && safeData[idx]) onSliceClick(safeData[idx]);
              }}
              isAnimationActive={true}
              animationDuration={450}
              style={{ filter: `url(#${shadowId})`, outline: 'none' }}
            >
              {safeData.map((entry, idx) => (
                <Cell
                  key={entry.key}
                  fill={entry.color || DEFAULT_COLORS[idx % DEFAULT_COLORS.length]}
                  style={{
                    cursor: 'pointer',
                    opacity: activeIndex >= 0 && activeIndex !== idx ? 0.55 : 1,
                    transition: 'opacity 180ms ease',
                  }}
                />
              ))}
            </Pie>
            <Tooltip
              position={{ x: 0, y: -6 }}
              allowEscapeViewBox={{ x: true, y: true }}
              wrapperStyle={{
                zIndex: 40,
                pointerEvents: 'none',
                width: '100%',
                display: 'flex',
                justifyContent: 'center',
                transform: 'translateY(-100%)',
              }}
              content={({ active, payload }) => {
                if (!active || !payload?.length) return null;
                const d = payload[0].payload as PieDatum;
                const pctVal = d.sharePct ?? (total > 0 ? (d.value / total) * 100 : 0);
                return (
                  <div className="bg-[#231810]/95 text-[#FBF7F0] px-3 py-1.5 rounded-lg shadow-xl border border-[#563C28] text-xs pointer-events-none whitespace-nowrap">
                    <div className="flex items-center gap-1.5 font-semibold">
                      <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: d.color }} />
                      <span>{d.name}</span>
                      <span className="font-mono font-bold text-[#F5D6A1] ml-1">
                        {formatValue(d.value)} ({pctVal.toFixed(1)}%)
                      </span>
                    </div>
                    {d.subText && <div className="text-[10px] text-[#D7C8B6] mt-0.5 text-center">{d.subText}</div>}
                  </div>
                );
              }}
            />
          </PieChart>
        </ResponsiveContainer>
        {(displayCenterLabel || displayCenterValue) && (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center px-6">
            {displayCenterValue && (
              <div className="text-sm font-extrabold text-[#3B281A] leading-tight truncate max-w-[96px]">
                {displayCenterValue}
              </div>
            )}
            {displayCenterLabel && (
              <div className="text-[10px] font-medium text-[#7A6656] leading-tight mt-0.5 line-clamp-2 max-w-[96px]">
                {displayCenterLabel}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Interactive synced legend */}
      <div className="flex-1 w-full min-w-0 space-y-1.5 max-h-[240px] overflow-y-auto pr-1">
        {safeData.map((d, idx) => {
          const isAct = activeIndex === idx;
          const pctVal = d.sharePct ?? (total > 0 ? (d.value / total) * 100 : 0);
          return (
            <button
              key={d.key}
              type="button"
              onMouseEnter={() => setActiveIndex(idx)}
              onMouseLeave={() => setActiveIndex(-1)}
              onClick={() => onSliceClick?.(d)}
              className={`w-full text-left px-2.5 py-1.5 rounded-lg border transition-all flex items-center justify-between gap-2 cursor-pointer ${
                isAct
                  ? 'bg-[#FBF5EA] border-[#B57335] shadow-sm -translate-y-[1px]'
                  : 'bg-[#FFFDF9] border-[#EFE6D8] hover:border-[#D7C4AE]'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className={`w-2.5 h-2.5 rounded-full shrink-0 transition-transform ${isAct ? 'scale-125' : ''}`}
                  style={{ background: d.color || DEFAULT_COLORS[idx % DEFAULT_COLORS.length] }}
                />
                <span className="text-[11px] font-semibold text-[#3B281A] truncate">{d.name}</span>
              </div>
              <div className="text-right shrink-0">
                <span className="text-[11px] font-bold text-[#3B281A] font-mono">{pctVal.toFixed(1)}%</span>
                <div className="text-[10px] text-[#7A6656] font-mono leading-tight">{formatValue(d.value)}</div>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
