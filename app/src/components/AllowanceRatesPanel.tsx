import React, { useEffect, useState } from 'react';
import { ArrowUpRight, Check, Package, Save, Search, SlidersHorizontal, Wrench, X } from 'lucide-react';
import { apiGet, apiSend, AuthUser, canDo, fmtNum, NavIntent } from '../api';
import { useI18n } from '../i18n';
import NumberInput from './NumberInput';

interface Props {
  user: AuthUser;
  onToast: (msg: string, tone?: 'ok' | 'err') => void;
  onNavigate?: (tab: string, intent?: NavIntent) => void;
  onRateUpdated?: () => void;
}

const INSTALL_LEVELS = ['No', 'Low', 'Medium', 'High'];

export default function AllowanceRatesPanel({ user, onToast, onNavigate, onRateUpdated }: Props) {
  const { t, pName } = useI18n();
  const canEdit = canDo(user, 'allowance', 'update');

  const [q, setQ] = useState('');
  const [category, setCategory] = useState('');
  const [installLevel, setInstallLevel] = useState('');
  const [onlyInstall, setOnlyInstall] = useState(false);

  const [items, setItems] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [categories, setCategories] = useState<string[]>([]);
  const [summary, setSummary] = useState<{ total_skus: number; with_install: number; heavy_25kg: number }>({
    total_skus: 0,
    with_install: 0,
    heavy_25kg: 0,
  });
  const [loading, setLoading] = useState(true);
  const [savingBc, setSavingBc] = useState<string | null>(null);
  const [edits, setEdits] = useState<Record<string, { p_handling: number; install_level: string; p_installation: number }>>({});

  const loadRates = async (offset = 0, append = false) => {
    if (!append) setLoading(true);
    try {
      const params = new URLSearchParams({
        q: q.trim(),
        category,
        install_level: installLevel,
        only_install: onlyInstall ? '1' : '0',
        limit: '100',
        offset: String(offset),
      });
      const res = await apiGet<any>(`/api/allowance/rates?${params.toString()}`, { cacheMs: 45000 });
      setItems(prev => (append ? [...prev, ...(res.items || [])] : (res.items || [])));
      setTotal(res.total || 0);
      if (res.summary) setSummary(res.summary);
      if (Array.isArray(res.categories)) setCategories(res.categories);
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const timer = setTimeout(() => {
      loadRates(0, false);
    }, 180);
    return () => clearTimeout(timer);
  }, [q, category, installLevel, onlyInstall]);

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    loadRates(0, false);
  };

  const getRowValues = (r: any) => edits[r.barcode] || {
    p_handling: Number(r.p_handling) || 0,
    install_level: String(r.install_level || 'No'),
    p_installation: Number(r.p_installation) || 0,
  };

  const updateRowField = (r: any, patch: Partial<{ p_handling: number; install_level: string; p_installation: number }>) => {
    const cur = getRowValues(r);
    setEdits(prev => ({
      ...prev,
      [r.barcode]: { ...cur, ...patch },
    }));
  };

  const isDirty = (r: any) => {
    const ed = edits[r.barcode];
    if (!ed) return false;
    return (
      ed.p_handling !== (Number(r.p_handling) || 0) ||
      ed.install_level !== String(r.install_level || 'No') ||
      ed.p_installation !== (Number(r.p_installation) || 0)
    );
  };

  const saveRow = async (r: any) => {
    const vals = getRowValues(r);
    setSavingBc(r.barcode);
    try {
      const res = await apiSend<any>(`/api/allowance/rates/${encodeURIComponent(r.barcode)}`, 'PUT', vals);
      setItems(prev => prev.map(it => (it.barcode === r.barcode ? { ...it, ...vals } : it)));
      setEdits(prev => {
        const next = { ...prev };
        delete next[r.barcode];
        return next;
      });
      onRateUpdated?.();
      const synced = Number(res?.synced_order_items || 0);
      onToast(
        synced > 0
          ? t(`Đã lưu định mức ${r.barcode} & tự tính lại ${synced} dòng đơn hàng chưa khóa kỳ!`, `Saved ${r.barcode} & recalculated ${synced} unlocked order lines!`)
          : t(`Đã lưu định mức KTV cho SKU ${r.barcode}`, `Saved allowance rate for ${r.barcode}`)
      );
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      setSavingBc(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* KPI Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white rounded-xl p-4 border border-[#E6DDD1]">
          <div className="text-[11px] text-[#6e5543] font-semibold flex items-center gap-1.5">
            <Package className="w-3.5 h-3.5" /> {t('Tổng SKU áp dụng định mức', 'Total Product SKUs')}
          </div>
          <div className="text-2xl font-bold text-[#3B281A] mt-1">{fmtNum(summary.total_skus)}</div>
        </div>
        <div className="bg-white rounded-xl p-4 border border-[#E6DDD1]">
          <div className="text-[11px] text-[#6e5543] font-semibold flex items-center gap-1.5">
            <Wrench className="w-3.5 h-3.5 text-[#234E36]" /> {t('SKU có P_Install > 0', 'SKUs with P_Install > 0')}
          </div>
          <div className="text-2xl font-bold text-[#234E36] mt-1">{fmtNum(summary.with_install)}</div>
        </div>
        <div className="bg-white rounded-xl p-4 border border-[#E6DDD1]">
          <div className="text-[11px] text-[#6e5543] font-semibold flex items-center gap-1.5">
            <SlidersHorizontal className="w-3.5 h-3.5 text-[#9A2B26]" /> {t('Hàng nặng ≥ 25 kg (SOP 2 KTV)', 'Heavy Items ≥ 25 kg (2 Techs)')}
          </div>
          <div className="text-2xl font-bold text-[#9A2B26] mt-1">{fmtNum(summary.heavy_25kg)}</div>
        </div>
      </div>

      {/* Filters (Live auto-search like 3PL / All Transactions) */}
      <form onSubmit={handleSearch} className="bg-white rounded-xl p-4 border border-[#E6DDD1] flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-[240px]">
          <Search className="w-4 h-4 text-[#6e5543] absolute left-3 top-2.5" />
          <input
            value={q}
            onChange={e => setQ(e.target.value)}
            placeholder={t('Gõ Barcode, SKU, Tên SP (có/không dấu), NCC để tìm tự động...', 'Type Barcode, SKU, Product Name, Supplier to auto-search...')}
            className="w-full pl-9 pr-8 py-2 rounded-lg border border-[#D6BCA5] bg-white text-xs outline-none focus:border-[#3B281A]"
          />
          {q && (
            <button
              type="button"
              onClick={() => setQ('')}
              className="absolute right-2.5 top-2.5 text-[#8E7C6D] hover:text-[#3B281A] cursor-pointer"
              title={t('Xóa tìm kiếm', 'Clear search')}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
        <select
          value={category}
          onChange={e => setCategory(e.target.value)}
          className="px-3 py-2 rounded-lg border border-[#D6BCA5] bg-white text-xs font-medium text-[#3B281A]"
        >
          <option value="">{t('Tất cả Category', 'All Categories')}</option>
          {categories.map(c => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
        <select
          value={installLevel}
          onChange={e => setInstallLevel(e.target.value)}
          className="px-3 py-2 rounded-lg border border-[#D6BCA5] bg-white text-xs font-medium text-[#3B281A]"
        >
          <option value="">{t('Tất cả mức lắp đặt', 'All Install Levels')}</option>
          {INSTALL_LEVELS.map(lv => (
            <option key={lv} value={lv}>{lv}</option>
          ))}
        </select>
        <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#D6BCA5] bg-[#FAF7F2] text-xs font-medium text-[#3B281A] cursor-pointer">
          <input
            type="checkbox"
            checked={onlyInstall}
            onChange={e => setOnlyInstall(e.target.checked)}
            className="accent-[#3B281A]"
          />
          <span>{t('Chỉ SKU có P_Install > 0', 'Only P_Install > 0')}</span>
        </label>
      </form>

      {/* Table */}
      <div className="bg-white rounded-xl border border-[#E6DDD1] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead>
              <tr className="bg-[#F8F4EC] border-b border-[#E6DDD1] text-[#6e5543]">
                <th className="py-2.5 px-3">Barcode</th>
                <th className="py-2.5 px-3">{t('Sản phẩm & Category', 'Product & Category')}</th>
                <th className="py-2.5 px-2 text-right">{t('Nặng (kg)', 'Weight (kg)')}</th>
                <th className="py-2.5 px-3 text-right">P_Handling (đ)</th>
                <th className="py-2.5 px-3 text-center">{t('Mức lắp đặt', 'Install Level')}</th>
                <th className="py-2.5 px-3 text-right">P_Install (đ)</th>
                <th className="py-2.5 px-3 text-center">{t('Thao tác', 'Actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F0E9DF]">
              {loading && items.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-[#6e5543]">
                    {t('Đang tải định mức P_Handling & P_Install...', 'Loading P_Handling & P_Install rates...')}
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-[#6e5543]">
                    {t('Không có sản phẩm khớp bộ lọc.', 'No matching SKUs.')}
                  </td>
                </tr>
              ) : (
                items.map(r => {
                  const vals = getRowValues(r);
                  const dirty = isDirty(r);
                  return (
                    <tr key={r.barcode} className={dirty ? 'bg-amber-50/60' : 'hover:bg-[#FAF7F2]'}>
                      <td className="py-2 px-3 font-mono text-[11px] whitespace-nowrap">{r.barcode}</td>
                      <td className="py-2 px-3">
                        <div className="font-semibold text-[#3B281A]">
                          {pName(r.barcode, r.name_vn, r.name_en)}
                          {r.net_weight_g >= 25000 && (
                            <span className="ml-1.5 px-1.5 py-0.5 rounded bg-red-100 text-[#9A2B26] text-[10px] font-bold">
                              ≥25kg
                            </span>
                          )}
                        </div>
                        <div className="text-[10px] text-[#6e5543] mt-0.5">
                          {r.category || '—'}{r.product_family ? ` · ${r.product_family}` : ''}
                        </div>
                      </td>
                      <td className="py-2 px-2 text-right font-mono">
                        {r.net_weight_g ? (r.net_weight_g / 1000).toFixed(1) : '—'}
                      </td>
                      <td className="py-2 px-3 text-right">
                        {canEdit ? (
                          <NumberInput
                            min={0}
                            value={vals.p_handling}
                            onChange={v => updateRowField(r, { p_handling: Math.max(0, v) })}
                            className="w-28 px-2 py-1 rounded border border-[#D6BCA5] bg-white text-right font-semibold text-[#3B281A]"
                          />
                        ) : (
                          <span className="font-semibold">{fmtNum(vals.p_handling)} đ</span>
                        )}
                      </td>
                      <td className="py-2 px-3 text-center">
                        {canEdit ? (
                          <select
                            value={vals.install_level}
                            onChange={e => updateRowField(r, { install_level: e.target.value })}
                            className="px-2 py-1 rounded border border-[#D6BCA5] bg-white text-xs font-semibold text-[#3B281A]"
                          >
                            {INSTALL_LEVELS.map(lv => (
                              <option key={lv} value={lv}>{lv}</option>
                            ))}
                          </select>
                        ) : (
                          <span className="px-2 py-0.5 rounded bg-[#F8F4EC] text-[11px] font-semibold">{vals.install_level}</span>
                        )}
                      </td>
                      <td className="py-2 px-3 text-right">
                        {canEdit ? (
                          <NumberInput
                            min={0}
                            value={vals.p_installation}
                            onChange={v => updateRowField(r, { p_installation: Math.max(0, v) })}
                            className="w-28 px-2 py-1 rounded border border-[#D6BCA5] bg-white text-right font-bold text-[#234E36]"
                          />
                        ) : (
                          <span className="font-bold text-[#234E36]">{fmtNum(vals.p_installation)} đ</span>
                        )}
                      </td>
                      <td className="py-2 px-3 text-center whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {canEdit && (
                            <button
                              type="button"
                              disabled={!dirty || savingBc === r.barcode}
                              onClick={() => saveRow(r)}
                              className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 transition-colors ${
                                dirty
                                  ? 'bg-[#234E36] text-white hover:bg-[#1b3d2a] cursor-pointer'
                                  : 'bg-[#EFE7DC] text-[#a38f7e] cursor-default'
                              }`}
                            >
                              {savingBc === r.barcode ? '...' : dirty ? <><Save className="w-3 h-3" /> {t('Lưu', 'Save')}</> : <><Check className="w-3 h-3" /> {t('Đã lưu', 'Saved')}</>}
                            </button>
                          )}
                          {onNavigate && (
                            <button
                              type="button"
                              onClick={() => onNavigate('master', { masterSearch: r.barcode })}
                              className="px-2 py-1 rounded-lg border border-[#D6BCA5] text-[#3B281A] hover:bg-[#F8F4EC] text-[11px] font-medium inline-flex items-center gap-0.5 cursor-pointer"
                              title={t('Xem trong Master Data', 'Open in Master Data')}
                            >
                              Master <ArrowUpRight className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        {items.length < total && (
          <div className="p-3 bg-[#FAF7F2] border-t border-[#E6DDD1] flex items-center justify-between text-xs">
            <span className="text-[#6e5543]">
              {t('Đang hiển thị', 'Showing')} <strong>{items.length}</strong> / {total} SKU
            </span>
            <button
              type="button"
              onClick={() => loadRates(items.length, true)}
              className="px-4 py-1.5 rounded-lg bg-[#3B281A] text-white font-semibold hover:bg-[#563C28] cursor-pointer"
            >
              + {t('Tải thêm 100 SKU', 'Load 100 more')}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
