import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle, Check, CheckCircle2, Edit3, Layers, RotateCcw, Save, Search, Sparkles, Warehouse
} from 'lucide-react';
import { apiGet, apiSend, AuthUser, fmtMonth, fmtNum, fmtVnd } from '../api';
import { useI18n } from '../i18n';
import NumberInput from './NumberInput';

interface Props {
  user: AuthUser;
  onToast: (msg: string, tone?: 'ok' | 'err') => void;
}

interface Wh9005Item {
  barcode: string;
  product_name: string;
  supplier: string;
  supplier_code: string;
  category: string;
  product_family: string;
  unit: string;
  close_qty: number;
  stock_3001: number;
  stock_1001: number;
  close_cst: number;
  box_w_cm: number;
  box_d_cm: number;
  box_h_cm: number;
  qty_per_pcs: number;
  qty_per_box: number;
  max_stack: number;
  is_sofa: boolean;
  base_area_m2: number;
  positions: number;
  footprint_m2: number;
  est_monthly_cost: number;
}

const CAP_M2 = 300;
const RATE_PER_M2 = 109000;
const PAGE_STEP = 50;

export default function Wh9005MaxStackPanel({ user, onToast }: Props) {
  const { t, pName } = useI18n();
  const canEdit = user.role === 'ADMIN' || user.role === 'EDITOR';

  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [calibrating, setCalibrating] = useState(false);

  const [drafts, setDrafts] = useState<Record<string, number>>({});
  const [boxDrafts, setBoxDrafts] = useState<Record<string, { box_w_cm: number; box_d_cm: number; box_h_cm: number }>>({});
  const [editingBoxBc, setEditingBoxBc] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [filterMode, setFilterMode] = useState<'all' | 'sofa' | 'edited' | 'missing_dims'>('all');
  const [visibleLimit, setVisibleLimit] = useState(PAGE_STEP);

  const load = async (force = false) => {
    setLoading(true);
    try {
      const res = await apiGet('/api/warehouse/max-stack', { cacheMs: 25000, force });
      setData(res);
      setDrafts({});
      setBoxDrafts({});
      setEditingBoxBc(null);
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const items: Wh9005Item[] = data?.items || [];

  const getEffectiveStack = (it: Wh9005Item) => {
    const raw = drafts[it.barcode] !== undefined ? drafts[it.barcode] : it.max_stack;
    const cap = it.is_sofa ? 2 : 99;
    return Math.max(1, Math.min(cap, Math.round(Number(raw) || 1)));
  };

  const getEffectiveBox = (it: Wh9005Item) => {
    const ov = boxDrafts[it.barcode];
    if (!ov) return { box_w_cm: it.box_w_cm, box_d_cm: it.box_d_cm, box_h_cm: it.box_h_cm };
    return ov;
  };

  // Compute live footprint preview matching server calcWarehouse9005Footprint formula 1:1
  const preview = useMemo(() => {
    let totalArea = 0;
    let totalPositions = 0;
    let sofaCount = 0;
    let changedCount = 0;
    const rows = items.map(it => {
      if (it.is_sofa) sofaCount++;
      const effStack = getEffectiveStack(it);
      const effBox = getEffectiveBox(it);
      const isStackEdited = drafts[it.barcode] !== undefined && effStack !== it.max_stack;
      const isBoxEdited =
        boxDrafts[it.barcode] !== undefined &&
        (effBox.box_w_cm !== it.box_w_cm || effBox.box_d_cm !== it.box_d_cm || effBox.box_h_cm !== it.box_h_cm);
      const isEdited = isStackEdited || isBoxEdited;
      if (isEdited) changedCount++;

      const baseArea = (effBox.box_w_cm * effBox.box_d_cm) / 10000;
      const denom = (it.qty_per_pcs || 1) * (it.qty_per_box || 1);
      const positions = baseArea > 0 ? Math.ceil((it.close_qty / denom) / effStack) : 0;
      const footprint = positions * baseArea * 1.15;
      const estCost = Math.round(footprint * RATE_PER_M2);

      totalArea += footprint;
      totalPositions += positions;

      return {
        ...it,
        eff_stack: effStack,
        eff_box_w_cm: effBox.box_w_cm,
        eff_box_d_cm: effBox.box_d_cm,
        eff_box_h_cm: effBox.box_h_cm,
        eff_base_area_m2: baseArea,
        is_stack_edited: isStackEdited,
        is_box_edited: isBoxEdited,
        is_edited: isEdited,
        eff_positions: positions,
        eff_footprint_m2: Number(footprint.toFixed(2)),
        eff_est_cost: estCost,
      };
    });

    const roundedArea = Number(totalArea.toFixed(2));
    const savedArea = Number(data?.total_area_m2 || 0);
    return {
      rows,
      totalArea: roundedArea,
      savedArea,
      deltaArea: Number((roundedArea - savedArea).toFixed(2)),
      utilizationPct: Number(((roundedArea / CAP_M2) * 100).toFixed(1)),
      estMonthlyCost: Math.round(roundedArea * RATE_PER_M2),
      totalPositions,
      sofaCount,
      changedCount,
    };
  }, [items, drafts, boxDrafts, data?.total_area_m2]);

  const filteredRows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return preview.rows.filter(r => {
      if (filterMode === 'sofa' && !r.is_sofa) return false;
      if (filterMode === 'edited' && !r.is_edited) return false;
      if (filterMode === 'missing_dims' && r.eff_base_area_m2 > 0) return false;
      if (!needle) return true;
      return (
        r.barcode.toLowerCase().includes(needle) ||
        r.product_name.toLowerCase().includes(needle) ||
        pName(r.barcode, r.product_name).toLowerCase().includes(needle) ||
        r.supplier.toLowerCase().includes(needle)
      );
    });
  }, [preview.rows, q, filterMode, pName]);

  const displayedRows = useMemo(
    () => filteredRows.slice(0, visibleLimit),
    [filteredRows, visibleLimit]
  );

  const setStack = (it: Wh9005Item, val: number) => {
    const maxCap = it.is_sofa ? 2 : 99;
    const clamped = Math.max(1, Math.min(maxCap, Math.round(Number(val) || 1)));
    setDrafts(prev => {
      if (clamped === it.max_stack) {
        if (prev[it.barcode] === undefined) return prev;
        const next = { ...prev };
        delete next[it.barcode];
        return next;
      }
      return { ...prev, [it.barcode]: clamped };
    });
  };

  const setBoxDim = (it: Wh9005Item, field: 'box_w_cm' | 'box_d_cm' | 'box_h_cm', val: number) => {
    const clean = Math.max(0, Math.min(500, Math.round((Number(val) || 0) * 10) / 10));
    setBoxDrafts(prev => {
      const cur = prev[it.barcode] || { box_w_cm: it.box_w_cm, box_d_cm: it.box_d_cm, box_h_cm: it.box_h_cm };
      const nextBox = { ...cur, [field]: clean };
      if (
        nextBox.box_w_cm === it.box_w_cm &&
        nextBox.box_d_cm === it.box_d_cm &&
        nextBox.box_h_cm === it.box_h_cm
      ) {
        if (prev[it.barcode] === undefined) return prev;
        const copy = { ...prev };
        delete copy[it.barcode];
        return copy;
      }
      return { ...prev, [it.barcode]: nextBox };
    });
  };

  const handleSave = async () => {
    const changed = preview.rows.filter(r => r.is_edited);
    if (changed.length === 0) return;
    setSaving(true);
    try {
      const res = await apiSend('/api/warehouse/max-stack', 'PUT', {
        items: changed.map(c => ({
          barcode: c.barcode,
          max_stack: c.eff_stack,
          ...(c.is_box_edited
            ? {
                box_w_cm: c.eff_box_w_cm,
                box_d_cm: c.eff_box_d_cm,
                box_h_cm: c.eff_box_h_cm,
              }
            : {}),
        })),
      });
      if (res.warehouse) setData(res.warehouse);
      setDrafts({});
      setBoxDrafts({});
      setEditingBoxBc(null);
      onToast(
        t(
          `Đã lưu Max Stack cho ${res.updated || changed.length} SKU — Diện tích Kho 9005: ${res.warehouse?.total_area_m2 ?? preview.totalArea} m²!`,
          `Saved Max Stack for ${res.updated || changed.length} SKUs — DC 9005 area: ${res.warehouse?.total_area_m2 ?? preview.totalArea} m²!`
        )
      );
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleCalibrate = async () => {
    if (
      !confirm(
        t(
          'Tự động cân bằng lại Max Stack theo trần cao an toàn để tổng diện tích Kho 9005 xấp xỉ 300 m² (giữ nguyên toàn bộ Sofa ≤ 2 tầng)?',
          'Auto-calibrate Max Stack to fit ~300 m² DC 9005 cap while keeping all Sofa SKUs ≤ 2 layers?'
        )
      )
    ) {
      return;
    }
    setCalibrating(true);
    try {
      const res = await apiSend('/api/warehouse/max-stack/calibrate', 'POST', {});
      if (res.warehouse) setData(res.warehouse);
      setDrafts({});
      setBoxDrafts({});
      setEditingBoxBc(null);
      onToast(
        t(
          `Đã cân bằng ${res.updated || 0} SKU (trần ${res.target_height_cm} cm, Sofa ≤ 2) → ${res.warehouse?.total_area_m2} m²!`,
          `Calibrated ${res.updated || 0} SKUs (${res.target_height_cm} cm cap, Sofa ≤ 2) → ${res.warehouse?.total_area_m2} m²!`
        )
      );
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      setCalibrating(false);
    }
  };

  if (loading && !data) {
    return (
      <div className="bg-white rounded-xl p-8 border border-[#E6DDD1] text-center text-xs text-[#6e5543]">
        {t('Đang tải dữ liệu xếp chồng Kho 9005...', 'Loading DC 9005 Max Stack table...')}
      </div>
    );
  }

  const isOverCap = preview.totalArea > CAP_M2;
  const isNearCap = preview.utilizationPct >= 90 && !isOverCap;

  return (
    <div className="space-y-4">
      {/* KPI & Live Area Simulator Strip */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
        <div
          className={`md:col-span-2 bg-white rounded-xl p-4 border shadow-xs ${
            isOverCap ? 'border-[#9A2B26]' : isNearCap ? 'border-amber-400' : 'border-[#E6DDD1]'
          }`}
        >
          <div className="flex items-center justify-between text-xs text-[#6e5543] font-medium">
            <span className="flex items-center gap-1.5">
              <Warehouse className="w-4 h-4 text-[#224B85]" />
              {t('Diện tích Kho 9005 (Dự kiến theo Max Stack)', 'DC 9005 Footprint (Live Max Stack)')}
              {data?.target_month ? ` · ${fmtMonth(data.target_month)}` : ''}
            </span>
            {preview.changedCount > 0 && (
              <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[10px] font-bold">
                {t('Xem trước', 'Preview')}: {preview.deltaArea >= 0 ? `+${preview.deltaArea}` : preview.deltaArea} m²
              </span>
            )}
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className={`text-2xl font-bold ${isOverCap ? 'text-[#9A2B26]' : 'text-[#3B281A]'}`}>
              {preview.totalArea} m²
            </span>
            <span className="text-xs text-[#6e5543]">
              / {CAP_M2} m² ({preview.utilizationPct}%)
            </span>
          </div>
          <div className="w-full h-2 bg-[#F8F4EC] rounded-full overflow-hidden mt-2">
            <div
              className={`h-full rounded-full transition-all ${
                isOverCap ? 'bg-[#9A2B26]' : preview.utilizationPct >= 90 ? 'bg-amber-600' : 'bg-[#234E36]'
              }`}
              style={{ width: `${Math.min(100, preview.utilizationPct)}%` }}
            />
          </div>
          <div className="text-[11px] text-[#6e5543] mt-1.5">
            {t(
              'Công thức: Vị trí = ⌈Tồn 9005 / Max Stack⌉ · Diện tích = Vị trí × (Rộng×Sâu/10.000) × 1,15',
              'Formula: Floor Slots = ⌈Stock 9005 / Max Stack⌉ · Area = Slots × (W×D/10,000) × 1.15'
            )}
          </div>
        </div>

        <div className="bg-white rounded-xl p-4 border border-[#E6DDD1] shadow-xs">
          <div className="text-xs text-[#6e5543] font-medium">{t('Chi phí lưu kho ước tính / tháng', 'Est. Monthly Storage Cost')}</div>
          <div className="text-xl font-bold text-[#3B281A] mt-2">{fmtVnd(preview.estMonthlyCost)}</div>
          <div className="text-[11px] text-[#6e5543] mt-1">
            {fmtNum(preview.totalPositions)} {t('vị trí sàn', 'floor slots')} × 109.000 đ/m²
          </div>
        </div>

        <div className="bg-white rounded-xl p-4 border border-[#E6DDD1] shadow-xs">
          <div className="text-xs text-[#6e5543] font-medium flex items-center gap-1.5">
            <Layers className="w-4 h-4 text-[#3B281A]" />
            {t('Quy tắc xếp chồng 9005', '9005 Stacking Rules')}
          </div>
          <div className="text-xl font-bold text-[#3B281A] mt-2">
            {items.length} SKU <span className="text-xs font-normal text-[#6e5543]">({preview.sofaCount} Sofa)</span>
          </div>
          <div className="text-[11px] text-amber-800 font-semibold mt-1">
            {t('Sofa / Ghế bành khóa trần tối đa 2 tầng', 'Sofa / Armchair locked ≤ 2 layers')}
          </div>
        </div>
      </div>

      {/* Controls & Action Bar */}
      <div className="bg-white rounded-xl p-3.5 border border-[#E6DDD1] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 flex-1">
          <div className="relative flex-1 min-w-[220px] max-w-md">
            <Search className="w-4 h-4 text-[#6e5543] absolute left-3 top-2.5" />
            <input
              value={q}
              onChange={e => {
                setQ(e.target.value);
                setVisibleLimit(PAGE_STEP);
              }}
              placeholder={t('Tìm Barcode, Tên sản phẩm, Nhà cung cấp...', 'Search Barcode, Product Name, Supplier...')}
              className="w-full pl-9 pr-3 py-1.5 rounded-lg border border-[#D6BCA5] bg-white text-xs"
            />
          </div>
          <div className="flex flex-wrap gap-1 bg-[#F8F4EC] p-1 rounded-lg">
            {[
              ['all', t(`Tất cả (${items.length})`, `All (${items.length})`)],
              ['sofa', t(`Sofa ≤ 2 (${preview.sofaCount})`, `Sofa ≤ 2 (${preview.sofaCount})`)],
              ['edited', t(`Đã sửa (${preview.changedCount})`, `Edited (${preview.changedCount})`)],
              ['missing_dims', t('Chưa có KT hộp', 'Missing Dims')],
            ].map(([id, lbl]) => (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setFilterMode(id as any);
                  setVisibleLimit(PAGE_STEP);
                }}
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold cursor-pointer ${
                  filterMode === id ? 'bg-[#3B281A] text-white' : 'text-[#3B281A] hover:bg-white/70'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>

        {canEdit && (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleCalibrate}
              disabled={calibrating || saving}
              className="px-3 py-1.5 rounded-lg border border-amber-700 bg-amber-50 text-amber-900 text-xs font-semibold flex items-center gap-1.5 hover:bg-amber-100 cursor-pointer disabled:opacity-50"
              title={t('Tự động tính Max Stack theo chiều cao hộp để diện tích xấp xỉ 300 m² (Sofa ≤ 2)', 'Auto-balance Max Stack to ~300 m² (Sofa ≤ 2)')}
            >
              <Sparkles className="w-3.5 h-3.5" />
              {calibrating ? t('Đang cân bằng...', 'Calibrating...') : t('Tự cân bằng ~300 m²', 'Auto-Balance ~300 m²')}
            </button>

            {preview.changedCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  setDrafts({});
                  setBoxDrafts({});
                  setEditingBoxBc(null);
                }}
                disabled={saving}
                className="px-3 py-1.5 rounded-lg border border-[#D6BCA5] bg-white text-[#6e5543] text-xs font-semibold flex items-center gap-1 hover:bg-[#FAF7F2] cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" /> {t('Hủy sửa', 'Discard')}
              </button>
            )}

            <button
              type="button"
              onClick={handleSave}
              disabled={saving || preview.changedCount === 0}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-45 ${
                preview.changedCount > 0
                  ? 'bg-[#234E36] text-white hover:bg-[#1a3b29]'
                  : 'bg-[#3B281A] text-white'
              }`}
            >
              <Save className="w-3.5 h-3.5" />
              {saving
                ? t('Đang lưu...', 'Saving...')
                : preview.changedCount > 0
                  ? t(`Lưu Max Stack (${preview.changedCount} SKU)`, `Save Max Stack (${preview.changedCount})`)
                  : t('Đã đồng bộ', 'All Saved')}
            </button>
          </div>
        )}
      </div>

      {/* Main Editable Table */}
      <div className="bg-white rounded-xl border border-[#E6DDD1] overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="bg-[#FAF7F2] border-b border-[#E6DDD1] text-[#6e5543] text-left">
              <th className="py-2.5 px-3">{t('Barcode / Sản phẩm', 'Barcode / Product')}</th>
              <th className="py-2.5 px-2">{t('NCC', 'Supplier')}</th>
              <th className="py-2.5 px-2 text-right">{t('Tồn 9005', '9005 Stock')}</th>
              <th className="py-2.5 px-2 text-center">{t('KT thùng (W×D×H cm)', 'Box (W×D×H cm)')}</th>
              <th className="py-2.5 px-2 text-center">{t('Max Stack (Tầng)', 'Max Stack (Layers)')}</th>
              <th className="py-2.5 px-2 text-right">{t('Vị trí sàn', 'Floor Slots')}</th>
              <th className="py-2.5 px-2 text-right">{t('Diện tích (m²)', 'Area (m²)')}</th>
              <th className="py-2.5 px-3 text-right">{t('Phí ước tính/tháng', 'Est. Cost/mo')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#F0E8DE]">
            {displayedRows.length === 0 ? (
              <tr>
                <td colSpan={8} className="py-8 text-center text-[#6e5543]">
                  {t('Không có SKU phù hợp bộ lọc.', 'No SKUs match the current filter.')}
                </td>
              </tr>
            ) : (
              displayedRows.map(r => {
                const stackHeightCm = r.eff_box_h_cm > 0 ? Math.round(r.eff_box_h_cm * r.eff_stack) : 0;
                const isEditingBox = canEdit && editingBoxBc === r.barcode;
                return (
                  <tr
                    key={r.barcode}
                    className={`hover:bg-[#FAF7F2] ${r.is_edited ? 'bg-amber-50/60' : ''}`}
                  >
                    <td className="py-2 px-3">
                      <div className="font-semibold text-[#3B281A] flex flex-wrap items-center gap-1.5">
                        <span>{pName(r.barcode, r.product_name)}</span>
                        {r.is_sofa && (
                          <span
                            className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300 text-[10px] font-bold"
                            title={t('Sofa / Ghế bành chỉ xếp chồng tối đa 2 tầng', 'Sofa / Armchair capped at 2 layers')}
                          >
                            Sofa ≤ 2
                          </span>
                        )}
                        {r.is_stack_edited && (
                          <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-900 text-[10px] font-bold">
                            {r.max_stack} → {r.eff_stack}
                          </span>
                        )}
                        {r.is_box_edited && (
                          <span className="px-1.5 py-0.5 rounded bg-blue-100 text-[#224B85] text-[10px] font-bold">
                            {t('Sửa KT', 'Box edited')}
                          </span>
                        )}
                      </div>
                      <div className="font-mono text-[10px] text-[#6e5543]">{r.barcode}</div>
                    </td>
                    <td className="py-2 px-2 text-[#6e5543] max-w-[160px] truncate" title={r.supplier}>
                      {r.supplier}
                    </td>
                    <td className="py-2 px-2 text-right font-semibold text-[#3B281A]">
                      {fmtNum(r.close_qty)}
                    </td>
                    <td className="py-2 px-2 text-center font-mono text-[11px] text-[#6e5543]">
                      {isEditingBox ? (
                        <div className="inline-flex items-center gap-1">
                          <NumberInput
                            allowDecimal
                            min={0}
                            max={500}
                            format={false}
                            value={r.eff_box_w_cm}
                            onChange={v => setBoxDim(r, 'box_w_cm', v)}
                            className="w-11 px-1 py-0.5 rounded border border-blue-400 bg-white text-center text-[11px] font-bold text-[#3B281A]"
                          />
                          <span>×</span>
                          <NumberInput
                            allowDecimal
                            min={0}
                            max={500}
                            format={false}
                            value={r.eff_box_d_cm}
                            onChange={v => setBoxDim(r, 'box_d_cm', v)}
                            className="w-11 px-1 py-0.5 rounded border border-blue-400 bg-white text-center text-[11px] font-bold text-[#3B281A]"
                          />
                          <span>×</span>
                          <NumberInput
                            allowDecimal
                            min={0}
                            max={500}
                            format={false}
                            value={r.eff_box_h_cm}
                            onChange={v => setBoxDim(r, 'box_h_cm', v)}
                            className="w-11 px-1 py-0.5 rounded border border-blue-400 bg-white text-center text-[11px] font-bold text-[#3B281A]"
                          />
                          <button
                            type="button"
                            onClick={() => setEditingBoxBc(null)}
                            className="p-1 rounded bg-[#234E36] text-white hover:bg-[#1a3b29] cursor-pointer"
                            title={t('Xong', 'Done')}
                          >
                            <Check className="w-3 h-3" />
                          </button>
                        </div>
                      ) : r.eff_box_w_cm > 0 && r.eff_box_d_cm > 0 ? (
                        <div>
                          <div className="inline-flex items-center gap-1">
                            <span className={r.is_box_edited ? 'text-[#224B85] font-bold' : ''}>
                              {r.eff_box_w_cm}×{r.eff_box_d_cm}×{r.eff_box_h_cm}
                            </span>
                            {canEdit && (
                              <button
                                type="button"
                                onClick={() => setEditingBoxBc(r.barcode)}
                                className="p-0.5 rounded text-[#8B6F56] hover:text-[#3B281A] hover:bg-[#EFE7DC] cursor-pointer"
                                title={t('Sửa kích thước hộp W×D×H (cm)', 'Edit carton W×D×H (cm)')}
                              >
                                <Edit3 className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                          {stackHeightCm > 0 && (
                            <div className="text-[10px] text-[#8B6F56]">
                              {t('Cao chồng:', 'Height:')} {stackHeightCm} cm
                            </div>
                          )}
                        </div>
                      ) : (
                        <div className="inline-flex items-center gap-1">
                          <span className="text-amber-700 inline-flex items-center gap-0.5">
                            <AlertTriangle className="w-3 h-3" /> {t('Thiếu KT', 'No dims')}
                          </span>
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => setEditingBoxBc(r.barcode)}
                              className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 hover:bg-amber-200 text-[10px] font-semibold cursor-pointer"
                              title={t('Nhập kích thước hộp', 'Enter carton dims')}
                            >
                              + {t('Nhập KT', 'Add dims')}
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="py-2 px-2 text-center">
                      {canEdit ? (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setStack(r, r.eff_stack - 1)}
                            disabled={r.eff_stack <= 1}
                            className="w-6 h-6 rounded border border-[#D6BCA5] bg-white text-[#3B281A] font-bold hover:bg-[#EFE7DC] cursor-pointer disabled:opacity-35"
                          >
                            -
                          </button>
                          <NumberInput
                            min={1}
                            max={r.is_sofa ? 2 : 99}
                            format={false}
                            value={r.eff_stack}
                            onChange={v => setStack(r, v)}
                            className={`w-12 px-1 py-1 rounded border text-center font-bold ${
                              r.is_edited
                                ? 'border-amber-600 bg-white text-[#3B281A]'
                                : 'border-[#D6BCA5] bg-white text-[#3B281A]'
                            }`}
                          />
                          <button
                            type="button"
                            onClick={() => setStack(r, r.eff_stack + 1)}
                            disabled={r.eff_stack >= (r.is_sofa ? 2 : 99)}
                            className="w-6 h-6 rounded border border-[#D6BCA5] bg-white text-[#3B281A] font-bold hover:bg-[#EFE7DC] cursor-pointer disabled:opacity-35"
                          >
                            +
                          </button>
                        </div>
                      ) : (
                        <span className="px-2 py-0.5 rounded bg-[#F8F4EC] border border-[#E6DDD1] font-bold">
                          {r.eff_stack}
                        </span>
                      )}
                    </td>
                    <td className="py-2 px-2 text-right font-mono text-[#3B281A]">
                      {r.eff_positions > 0 ? fmtNum(r.eff_positions) : '—'}
                    </td>
                    <td className="py-2 px-2 text-right font-bold text-[#224B85]">
                      {r.eff_footprint_m2 > 0 ? r.eff_footprint_m2.toFixed(2) : '—'}
                    </td>
                    <td className="py-2 px-3 text-right font-medium text-[#3B281A]">
                      {r.eff_est_cost > 0 ? fmtVnd(r.eff_est_cost) : '—'}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>

        {filteredRows.length > displayedRows.length && (
          <div className="py-3 px-4 bg-[#FAF7F2] border-t border-[#E6DDD1] flex items-center justify-between text-xs text-[#6e5543]">
            <span>
              {t(`Đang hiện ${displayedRows.length}/${filteredRows.length} SKU`, `Showing ${displayedRows.length}/${filteredRows.length} SKUs`)}
            </span>
            <button
              type="button"
              onClick={() => setVisibleLimit(v => v + PAGE_STEP)}
              className="px-3 py-1.5 rounded-lg bg-[#3B281A] text-white font-semibold hover:bg-[#563C28] cursor-pointer"
            >
              {t(`Xem thêm ${Math.min(PAGE_STEP, filteredRows.length - displayedRows.length)} SKU`, `Show ${Math.min(PAGE_STEP, filteredRows.length - displayedRows.length)} more`)}
            </button>
          </div>
        )}
      </div>

      {!isOverCap && preview.changedCount === 0 && (
        <div className="text-[11px] text-[#234E36] flex items-center gap-1.5">
          <CheckCircle2 className="w-3.5 h-3.5" />
          {t(
            `Kho 9005 đang ở ${preview.totalArea} m² / 300 m² trần HĐ 019-2026 (${preview.sofaCount} mã Sofa đều khóa ≤ 2 tầng).`,
            `DC 9005 is at ${preview.totalArea} m² / 300 m² cap (${preview.sofaCount} Sofa SKUs capped ≤ 2 layers).`
          )}
        </div>
      )}
    </div>
  );
}
