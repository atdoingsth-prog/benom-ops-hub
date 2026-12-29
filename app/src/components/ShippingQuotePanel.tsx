import React, { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle, ArrowUp, CheckCircle2, ChevronDown, ChevronUp, Copy, ExternalLink,
  MapPin, Package, Plus, RotateCcw, Search, Settings2, Sparkles, Trash2, Truck, Wrench, X
} from 'lucide-react';
import { apiGet, AuthUser, canDo, fmtVnd, NavIntent } from '../api';
import { useI18n } from '../i18n';
import NumberInput from './NumberInput';
import {
  applyRounding,
  buildGoogleMapsDirectionsUrl,
  DEFAULT_SHIPPING_CONFIG,
  DELIVERY_ZONE_META,
  EvaluatedShippingOption,
  evaluateOrderValuePolicy,
  evaluateShippingOptions,
  extractProductShippingDims,
  formatCustomerQuoteText,
  getZoneLabel,
  mergeShippingConfig,
  PICKUP_WAREHOUSES,
  PROVINCE_ZONES,
  QuoteItemInput,
  resolveCustomerProductFee,
  RoundingMode,
  ShippingConfig,
} from '../utils/shippingCalculator';

const TariffSettingsModal = lazy(() => import('./TariffSettingsModal'));

interface Props {
  user: AuthUser;
  onToast: (msg: string, tone?: 'ok' | 'err') => void;
  onNavigate?: (tab: string, intent?: NavIntent) => void;
}

const CARRIER_FILTER_TABS: Array<{ id: 'ALL' | 'Xanh SM' | 'Ahamove' | 'Sagawa' | '247 Express' | 'Toàn Nhất Logistics'; label: string; labelEn?: string }> = [
  { id: 'ALL', label: 'Tất cả', labelEn: 'All' },
  { id: 'Xanh SM', label: 'Xanh SM' },
  { id: 'Ahamove', label: 'Ahamove' },
  { id: 'Sagawa', label: 'Sagawa' },
  { id: '247 Express', label: '247 Express' },
  { id: 'Toàn Nhất Logistics', label: 'Toàn Nhất Logistics' },
];

const CARRIER_BADGE: Record<string, string> = {
  'Xanh SM': 'bg-teal-100 text-teal-900 border-teal-300',
  Ahamove: 'bg-orange-100 text-orange-900 border-orange-300',
  Sagawa: 'bg-indigo-100 text-indigo-900 border-indigo-300',
  '247 Express': 'bg-sky-100 text-sky-900 border-sky-300',
  'Toàn Nhất Logistics': 'bg-amber-100 text-amber-900 border-amber-300',
};

type CarrierFilterId = 'ALL' | 'Xanh SM' | 'Ahamove' | 'Sagawa' | '247 Express' | 'Toàn Nhất Logistics';

const VALID_WAREHOUSES = new Set(['3001', '9005', '1001']);
const VALID_ROUNDINGS = new Set<RoundingMode>(['NONE', 'ROUND_1000', 'ROUND_10000']);
const VALID_CARRIERS = new Set<CarrierFilterId>(['ALL', 'Xanh SM', 'Ahamove', 'Sagawa', '247 Express', 'Toàn Nhất Logistics']);

interface ShippingQuoteDraft {
  items: QuoteItemInput[];
  pickupWarehouse: '3001' | '9005' | '1001';
  province: string;
  address: string;
  distanceKm: number;
  rushHourRestricted: boolean;
  includeLoadingHelper: boolean;
  includeInstallFee: boolean;
  installFeeManual: number | null;
  orderValueManual: number | null;
  rounding: RoundingMode;
  carrierFilter: CarrierFilterId;
  selectedOptionId: string | null;
  showIneligible: boolean;
}

const DEFAULT_QUOTE_DRAFT: ShippingQuoteDraft = {
  items: [],
  pickupWarehouse: '3001',
  province: 'HCM',
  address: '',
  distanceKm: 8.5,
  rushHourRestricted: false,
  includeLoadingHelper: false,
  includeInstallFee: false,
  installFeeManual: null,
  orderValueManual: null,
  rounding: 'ROUND_1000',
  carrierFilter: 'ALL',
  selectedOptionId: null,
  showIneligible: false,
};

function loadQuoteDraft(storageKey: string): ShippingQuoteDraft {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return DEFAULT_QUOTE_DRAFT;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return DEFAULT_QUOTE_DRAFT;
    const items: QuoteItemInput[] = Array.isArray(parsed.items)
      ? parsed.items
          .filter((it: any) => it && typeof it === 'object')
          .map((it: any, idx: number) => {
            const name = String(it.product_name || '');
            const resolved = !it.matched_fee_rule && name ? resolveCustomerProductFee(name) : null;
            return {
              id: String(it.id || `restored-${idx}-${Date.now()}`),
              barcode: String(it.barcode || ''),
              product_name: name,
              unit: String(it.unit || 'Cái'),
              qty: Math.max(1, Number(it.qty) || 1),
              actual_weight_kg: Math.max(0, Number(it.actual_weight_kg) || 0),
              w_cm: Math.max(0, Number(it.w_cm) || 0),
              d_cm: Math.max(0, Number(it.d_cm) || 0),
              h_cm: Math.max(0, Number(it.h_cm) || 0),
              retail_price: Number(it.retail_price) || 0,
              install_fee_unit: resolved ? resolved.installFee : (Number(it.install_fee_unit) || 0),
              customer_ship_fee_unit: resolved ? resolved.shipFee : (Number(it.customer_ship_fee_unit) || 0),
              customer_ship_scope: resolved ? resolved.scope : (it.customer_ship_scope === 'PER_ORDER' ? 'PER_ORDER' : 'PER_ITEM'),
              matched_fee_rule: resolved ? resolved.label : String(it.matched_fee_rule || ''),
              stock_3001: it.stock_3001 !== undefined ? Number(it.stock_3001) || 0 : undefined,
              stock_9005: it.stock_9005 !== undefined ? Number(it.stock_9005) || 0 : undefined,
              stock_1001: it.stock_1001 !== undefined ? Number(it.stock_1001) || 0 : undefined,
            };
          })
      : [];
    const selOpt = typeof parsed.selectedOptionId === 'string' && parsed.selectedOptionId && parsed.selectedOptionId !== 'aha_bagac'
      ? parsed.selectedOptionId
      : null;
    return {
      items,
      pickupWarehouse: VALID_WAREHOUSES.has(parsed.pickupWarehouse) ? parsed.pickupWarehouse : '3001',
      province: typeof parsed.province === 'string' && parsed.province.trim() ? parsed.province : 'HCM',
      address: typeof parsed.address === 'string' ? parsed.address : '',
      distanceKm: Number.isFinite(Number(parsed.distanceKm)) && Number(parsed.distanceKm) >= 0 ? Number(parsed.distanceKm) : 8.5,
      rushHourRestricted: Boolean(parsed.rushHourRestricted),
      includeLoadingHelper: Boolean(parsed.includeLoadingHelper),
      includeInstallFee: Boolean(parsed.includeInstallFee),
      installFeeManual: parsed.installFeeManual === null || parsed.installFeeManual === undefined || !Number.isFinite(Number(parsed.installFeeManual))
        ? null
        : Number(parsed.installFeeManual),
      orderValueManual: parsed.orderValueManual === null || parsed.orderValueManual === undefined || !Number.isFinite(Number(parsed.orderValueManual))
        ? null
        : Number(parsed.orderValueManual),
      rounding: VALID_ROUNDINGS.has(parsed.rounding) ? parsed.rounding : 'ROUND_1000',
      carrierFilter: VALID_CARRIERS.has(parsed.carrierFilter) ? parsed.carrierFilter : 'ALL',
      selectedOptionId: selOpt,
      showIneligible: Boolean(parsed.showIneligible),
    };
  } catch {
    return DEFAULT_QUOTE_DRAFT;
  }
}

export default function ShippingQuotePanel({ user, onToast, onNavigate }: Props) {
  const { lang, t, pName } = useI18n();
  const canEditTariffs = canDo(user, 'orders', 'update') || canDo(user, 'delivery3pl', 'update');
  const draftKey = `benom_shipping_quote_draft_v1_${user.id || user.email || 'default'}`;
  const [initialDraft] = useState<ShippingQuoteDraft>(() => loadQuoteDraft(draftKey));

  // Tariff config (loaded once from server, merged with defaults)
  const [tariffConfig, setTariffConfig] = useState<ShippingConfig>(DEFAULT_SHIPPING_CONFIG);
  const [tariffMeta, setTariffMeta] = useState<{ updated_by?: string | null; updated_at?: string | null }>({});
  const [showTariffsModal, setShowTariffsModal] = useState(false);

  // SKU / Barcode Search
  const [skuQuery, setSkuQuery] = useState('');
  const [skuResults, setSkuResults] = useState<any[]>([]);
  const [searchingSku, setSearchingSku] = useState(false);

  // Cart items (auto-persisted draft)
  const [items, setItems] = useState<QuoteItemInput[]>(initialDraft.items);

  // Route & Quote options (auto-persisted draft)
  const [pickupWarehouse, setPickupWarehouse] = useState<'3001' | '9005' | '1001'>(initialDraft.pickupWarehouse);
  const [province, setProvince] = useState(initialDraft.province);
  const [provinceSearch, setProvinceSearch] = useState('');
  const [address, setAddress] = useState(initialDraft.address);
  const [distanceKm, setDistanceKm] = useState<number>(initialDraft.distanceKm);
  const [rushHourRestricted, setRushHourRestricted] = useState(initialDraft.rushHourRestricted);
  const [includeLoadingHelper, setIncludeLoadingHelper] = useState(initialDraft.includeLoadingHelper);
  const [includeInstallFee, setIncludeInstallFee] = useState(initialDraft.includeInstallFee);
  const [installFeeManual, setInstallFeeManual] = useState<number | null>(initialDraft.installFeeManual);
  const [orderValueManual, setOrderValueManual] = useState<number | null>(initialDraft.orderValueManual);
  const [rounding, setRounding] = useState<RoundingMode>(initialDraft.rounding);
  const [carrierFilter, setCarrierFilter] = useState<CarrierFilterId>(initialDraft.carrierFilter);
  const [selectedOptionId, setSelectedOptionId] = useState<string | null>(initialDraft.selectedOptionId);
  const [showIneligible, setShowIneligible] = useState(initialDraft.showIneligible);
  const [heroOutOfView, setHeroOutOfView] = useState(false);
  const [showMiniCompare, setShowMiniCompare] = useState(false);
  const [miniDismissed, setMiniDismissed] = useState(false);
  const heroCardRef = useRef<HTMLDivElement | null>(null);

  // Observe whether the main Hero Quote Card is visible; float Mini-Card in bottom-right only when scrolled past it
  useEffect(() => {
    const el = heroCardRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        const out = !entry.isIntersecting;
        setHeroOutOfView(out);
        if (!out) {
          setShowMiniCompare(false);
        }
      },
      { threshold: 0.15 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Auto-save every draft mutation to localStorage so switching tabs/modules or refreshing never loses progress
  useEffect(() => {
    try {
      const payload: ShippingQuoteDraft = {
        items,
        pickupWarehouse,
        province,
        address,
        distanceKm,
        rushHourRestricted,
        includeLoadingHelper,
        includeInstallFee,
        installFeeManual,
        orderValueManual,
        rounding,
        carrierFilter,
        selectedOptionId,
        showIneligible,
      };
      localStorage.setItem(draftKey, JSON.stringify(payload));
    } catch {
      /* ignore quota / private-mode storage errors */
    }
  }, [
    draftKey, items, pickupWarehouse, province, address, distanceKm,
    rushHourRestricted, includeLoadingHelper, includeInstallFee,
    installFeeManual, orderValueManual, rounding, carrierFilter, selectedOptionId, showIneligible,
  ]);

  const hasDraft = useMemo(
    () =>
      items.length > 0 ||
      address.trim() !== '' ||
      province !== 'HCM' ||
      pickupWarehouse !== '3001' ||
      distanceKm !== 8.5 ||
      rushHourRestricted ||
      includeLoadingHelper ||
      includeInstallFee ||
      installFeeManual !== null ||
      orderValueManual !== null ||
      rounding !== 'ROUND_1000' ||
      carrierFilter !== 'ALL' ||
      selectedOptionId !== null,
    [
      items.length, address, province, pickupWarehouse, distanceKm,
      rushHourRestricted, includeLoadingHelper, includeInstallFee,
      installFeeManual, orderValueManual, rounding, carrierFilter, selectedOptionId,
    ]
  );

  const resetQuoteDraft = () => {
    setItems([]);
    setPickupWarehouse('3001');
    setProvince('HCM');
    setProvinceSearch('');
    setAddress('');
    setDistanceKm(8.5);
    setRushHourRestricted(false);
    setIncludeLoadingHelper(false);
    setIncludeInstallFee(false);
    setInstallFeeManual(null);
    setOrderValueManual(null);
    setRounding('ROUND_1000');
    setCarrierFilter('ALL');
    setSelectedOptionId(null);
    setShowIneligible(false);
    setSkuQuery('');
    setSkuResults([]);
    try { localStorage.removeItem(draftKey); } catch { /* ignore */ }
    onToast(t('Đã xóa bảng tính phí tạm — sẵn sàng nhập đơn mới!', 'Cleared shipping quote draft — ready for a new quote!'));
  };

  useEffect(() => {
    apiGet<{ config: Partial<ShippingConfig> | null; updated_by?: string | null; updated_at?: string | null }>(
      '/api/shipping/tariffs',
      { cacheMs: 120000 }
    )
      .then(res => {
        if (res?.config) {
          setTariffConfig(mergeShippingConfig(res.config));
        }
        setTariffMeta({ updated_by: res?.updated_by, updated_at: res?.updated_at });
      })
      .catch(() => { /* fallback cleanly to DEFAULT_SHIPPING_CONFIG */ });
  }, []);

  const searchProducts = async (val: string, autoPickExact = false) => {
    setSkuQuery(val);
    const trimmed = val.trim();
    if (trimmed.length < 2) {
      setSkuResults([]);
      return;
    }
    setSearchingSku(true);
    try {
      const res = await apiGet<any[]>(
        `/api/master/products?q=${encodeURIComponent(trimmed)}&type=PRODUCT&include_all_stock=1&include_dims=1&limit=12`
      );
      if (autoPickExact) {
        const exact = res.find(p => String(p.barcode).trim() === trimmed);
        if (exact) {
          addProductToQuote(exact);
          return;
        }
      }
      setSkuResults(res);
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      setSearchingSku(false);
    }
  };

  const addProductToQuote = (p: any) => {
    const dims = extractProductShippingDims(p);
    const feeRule = resolveCustomerProductFee(p.name_vn, p.name_en, tariffConfig);
    setItems(prev => {
      const idx = prev.findIndex(it => it.barcode && it.barcode === p.barcode);
      if (idx >= 0) {
        return prev.map((it, i) => (i === idx ? { ...it, qty: it.qty + 1 } : it));
      }
      return [
        ...prev,
        {
          id: `${p.barcode || 'custom'}-${Date.now()}-${Math.random()}`,
          barcode: String(p.barcode || ''),
          product_name: p.name_vn || '',
          unit: p.unit || 'Cái',
          qty: 1,
          actual_weight_kg: dims.actual_weight_kg,
          w_cm: dims.w_cm,
          d_cm: dims.d_cm,
          h_cm: dims.h_cm,
          retail_price: Number(p.retail_price) || 0,
          install_fee_unit: feeRule ? feeRule.installFee : 0,
          customer_ship_fee_unit: feeRule ? feeRule.shipFee : 0,
          customer_ship_scope: feeRule ? feeRule.scope : 'PER_ITEM',
          matched_fee_rule: feeRule ? feeRule.label : '',
          stock_3001: Number(p.stock_3001) || 0,
          stock_9005: Number(p.stock_9005) || 0,
          stock_1001: Number(p.stock_1001) || 0,
        },
      ];
    });
    setSkuQuery('');
    setSkuResults([]);
    setSelectedOptionId(null);

    // Smart hint if chosen pickup warehouse is out of stock while another has stock
    const chosenStock = Number(p[`stock_${pickupWarehouse}`] || 0);
    if (chosenStock <= 0) {
      const alt = (['3001', '9005', '1001'] as const).find(w => Number(p[`stock_${w}`] || 0) > 0);
      if (alt) {
        const disp = pName(p.barcode, p.name_vn, p.name_en);
        onToast(
          t(
            `Lưu ý: Kho ${pickupWarehouse} hết "${disp}" (Kho ${alt} đang còn ${p[`stock_${alt}`]}).`,
            `Note: WH ${pickupWarehouse} is out of stock for "${disp}" (WH ${alt} has ${p[`stock_${alt}`]}).`
          ),
          'ok'
        );
      }
    }
  };

  const addCustomLine = () => {
    setItems(prev => [
      ...prev,
      {
        id: `custom-${Date.now()}-${Math.random()}`,
        barcode: '',
        product_name: t('Sản phẩm / Kiện hàng tùy chỉnh', 'Custom Product / Package'),
        unit: 'Cái',
        qty: 1,
        actual_weight_kg: 5,
        w_cm: 50,
        d_cm: 40,
        h_cm: 30,
        retail_price: 0,
        install_fee_unit: 0,
      },
    ]);
    setSelectedOptionId(null);
  };

  const updateItem = (id: string, patch: Partial<QuoteItemInput>) => {
    setItems(prev => prev.map(it => (it.id === id ? { ...it, ...patch } : it)));
    setSelectedOptionId(null);
  };

  const removeItem = (id: string) => {
    setItems(prev => prev.filter(it => it.id !== id));
    setSelectedOptionId(null);
  };

  const evaluation = useMemo(
    () =>
      evaluateShippingOptions(
        {
          items,
          pickupWarehouse,
          province,
          distanceKm,
          rushHourRestricted,
          includeLoadingHelper,
          rounding,
        },
        tariffConfig,
        lang
      ),
    [items, pickupWarehouse, province, distanceKm, rushHourRestricted, includeLoadingHelper, rounding, tariffConfig, lang]
  );

  const effectiveInstallFee =
    installFeeManual !== null ? installFeeManual : evaluation.summary.totalInstallFee;

  const effectiveOrderValue =
    orderValueManual !== null ? orderValueManual : evaluation.summary.totalGoodsValue;

  const orderValuePolicyEval = useMemo(
    () =>
      evaluateOrderValuePolicy(
        evaluation.zone,
        effectiveOrderValue,
        evaluation.summary.totalCustomerShipFee,
        effectiveInstallFee,
        tariffConfig.orderValuePolicy,
        lang
      ),
    [evaluation.zone, effectiveOrderValue, evaluation.summary.totalCustomerShipFee, effectiveInstallFee, tariffConfig.orderValuePolicy, lang]
  );

  const activeOption: EvaluatedShippingOption | null = useMemo(() => {
    if (selectedOptionId) {
      const found = evaluation.eligibleOptions.find(o => o.id === selectedOptionId);
      if (found) return found;
    }
    return evaluation.recommendedOption;
  }, [evaluation, selectedOptionId]);

  const filteredEligible = useMemo(() => {
    if (carrierFilter === 'ALL') return evaluation.eligibleOptions;
    return evaluation.eligibleOptions.filter(o => o.carrier === carrierFilter);
  }, [evaluation.eligibleOptions, carrierFilter]);

  const filteredProvinces = useMemo(() => {
    const q = provinceSearch.trim().toLowerCase();
    if (!q) return PROVINCE_ZONES;
    return PROVINCE_ZONES.filter(p => p.province.toLowerCase().includes(q));
  }, [provinceSearch]);

  const handleCopyQuote = async () => {
    if (!activeOption || evaluation.summary.items.length === 0) return;
    const text = formatCustomerQuoteText({
      warehouseCode: pickupWarehouse,
      province,
      address,
      distanceKm,
      zone: evaluation.zone,
      summary: evaluation.summary,
      option: activeOption,
      includeInstallFee,
      installFeeOverride: effectiveInstallFee,
      lang,
    });
    try {
      await navigator.clipboard.writeText(text);
      onToast(t('Đã copy tin nhắn báo giá vào clipboard — dán trực tiếp gửi Zalo/Facebook cho khách!', 'Copied customer quote to clipboard — ready to paste into Zalo/Messenger!'));
    } catch {
      onToast(t('Không thể truy cập clipboard trình duyệt.', 'Unable to access browser clipboard.'), 'err');
    }
  };

  const handleCreateOrder = () => {
    if (!onNavigate || !activeOption || evaluation.summary.items.length === 0) return;
    const installCost = includeInstallFee ? effectiveInstallFee : 0;
    const regionValue = evaluation.zone === 'HCM' ? 'HCM' : `${province} (${DELIVERY_ZONE_META[evaluation.zone].label})`;
    onNavigate('orders', {
      subTab: 'orders',
      prefillNewOrder: {
        source_warehouse: pickupWarehouse,
        region: regionValue,
        address: address || province,
        distance_km: distanceKm,
        carrier: activeOption.dispatchCarrierValue,
        shipping_fee_3pl: activeOption.shippingCost,
        customer_paid_fee: activeOption.shippingCost + installCost,
        require_install: includeInstallFee,
        notes: `${t('Từ Báo giá nhanh', 'From Quick Quote')}: ${activeOption.name} (${evaluation.summary.totalChargeableWeightKg.toFixed(2)} kg / ${evaluation.summary.totalCbm.toFixed(3)} m³)`,
        items: evaluation.summary.items
          .filter(it => it.barcode.trim() || it.product_name.trim())
          .map(it => ({
            barcode: it.barcode || 'CUSTOM',
            product_name: it.product_name,
            unit: it.unit || 'Cái',
            qty: it.qty,
            net_weight_g: Math.round(it.actual_weight_kg * 1000),
            source_warehouse: pickupWarehouse,
          })),
      },
    });
  };

  const zoneMeta = DELIVERY_ZONE_META[evaluation.zone];

  // Determine which inter-province matrix tier matches current cart
  const activeProvincialTier: '247' | 'SAGAWA' | 'TOAN_NHAT' | null = useMemo(() => {
    if (evaluation.summary.items.length === 0) return null;
    const { totalChargeableWeightKg: w, max1DimCm, max3DimsCm, totalCbm } = evaluation.summary;
    if (totalCbm >= 1) return 'TOAN_NHAT';
    if (w > 10 || max1DimCm >= 90 || max3DimsCm > 140) return 'SAGAWA';
    return '247';
  }, [evaluation.summary]);

  const totalQuoteAmount = activeOption
    ? activeOption.shippingCost + (includeInstallFee ? effectiveInstallFee : 0)
    : 0;

  // Reusable option card renderer (used both in inline section 3 and in the floating Compare Drawer)
  const renderOptionCard = (opt: EvaluatedShippingOption, compact = false) => {
    const selected = activeOption?.id === opt.id;
    return (
      <button
        key={opt.id}
        type="button"
        onClick={() => setSelectedOptionId(opt.id)}
        className={`w-full text-left ${compact ? 'p-2.5' : 'p-3'} rounded-xl border transition cursor-pointer ${
          selected
            ? 'border-[#3B281A] bg-[#FAF7F2] ring-2 ring-[#3B281A]/15'
            : 'border-[#E6DDD1] bg-white hover:border-[#D6BCA5]'
        }`}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1">
              <span className={`px-1.5 py-0.5 rounded border text-[10px] font-bold ${CARRIER_BADGE[opt.carrier] || 'bg-gray-100'}`}>
                {opt.carrier}
              </span>
              {opt.isRecommended && (
                <span className="px-1.5 py-0.5 rounded bg-emerald-600 text-white text-[10px] font-bold">
                  {t('Rẻ & Phù hợp nhất', 'Best Value')}
                </span>
              )}
              {opt.highlightBadge && (
                <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-900 border border-indigo-200 text-[10px] font-bold">
                  {opt.highlightBadge}
                </span>
              )}
              {!opt.rushHourBanned && (opt.serviceType === 'VAN' || opt.serviceType === 'BIKE') && (
                <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 text-[10px] font-medium">
                  24/7
                </span>
              )}
            </div>
            <div className="text-xs font-bold text-[#3B281A] mt-1 flex items-center gap-1">
              {selected && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />}
              <span className="truncate">{opt.name}</span>
              {opt.vehicleCount > 1 && (
                <span className="text-amber-800 shrink-0">× {opt.vehicleCount} {t('xe', 'veh')}</span>
              )}
            </div>
            <div className="text-[10px] text-[#6e5543] mt-0.5">
              {opt.bayLabel} • {t('Tải ≤', 'Max ≤')} {opt.maxWeightKg} kg
            </div>
          </div>

          <div className="text-right shrink-0">
            <div className="text-sm font-extrabold text-[#3B281A]">
              {fmtVnd(applyRounding(opt.shippingCost, 'NONE'))}
            </div>
          </div>
        </div>

        <div className="text-[10px] text-[#6e5543] mt-1 pt-1 border-t border-[#F0E8DE]">
          {opt.breakdownText}
        </div>
        {opt.warnings.map((w, idx) => (
          <div key={idx} className="text-[10px] text-amber-800 mt-1 flex items-center gap-1 font-medium">
            <AlertTriangle className="w-3 h-3 shrink-0" /> {w}
          </div>
        ))}
      </button>
    );
  };

  return (
    <div className="space-y-4 pb-6">
      {/* Compact Top Bar */}
      <div className="bg-white rounded-2xl border border-[#E6DDD1] px-4 py-3 flex flex-col md:flex-row md:items-center justify-between gap-2.5">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-amber-600 shrink-0" />
            <h2 className="text-sm sm:text-base font-bold text-[#3B281A] truncate">
              {t('Tính Phí & Báo Giá Vận Chuyển Nhanh — Ahamove • Xanh SM • Sagawa • Toàn Nhất • 247', 'Quick Shipping Calculator & Quote — Ahamove • Xanh SM • Sagawa • Toàn Nhất • 247')}
            </h2>
          </div>
          <p className="text-[11px] text-[#6e5543] mt-0.5">
            {t(
              'Tự động tra cân nặng & kích thước thùng từ Barcode, tính Chargeable Weight, kiểm tra lọt thùng 3D và đối chiếu ma trận điều tuyến đi tỉnh.',
              'Auto-fetches weight & carton dimensions from Barcode, computes Chargeable Weight, runs 3D cargo-bay checks, and applies the inter-province routing matrix.'
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {hasDraft && (
            <>
              <span
                className="px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-medium flex items-center gap-1"
                title={t('Mọi thay đổi được tự động lưu tạm trên trình duyệt khi chuyển tab hoặc tải lại trang', 'All changes are auto-saved locally when switching modules or refreshing')}
              >
                <CheckCircle2 className="w-3.5 h-3.5" /> {t('Đã tự lưu tạm', 'Draft auto-saved')}
              </span>
              <button
                type="button"
                onClick={resetQuoteDraft}
                className="px-2.5 py-1.5 rounded-lg border border-red-200 bg-red-50/70 text-xs font-semibold text-red-800 flex items-center gap-1.5 hover:bg-red-100 cursor-pointer"
                title={t('Xóa toàn bộ bảng tính phí tạm để nhập đơn mới', 'Clear saved draft to start a fresh quote')}
              >
                <RotateCcw className="w-3.5 h-3.5" /> {t('Xóa bảng tạm', 'Clear draft')}
              </button>
            </>
          )}
          {tariffMeta.updated_at && (
            <span className="text-[11px] text-[#6e5543] hidden lg:inline">
              {t('Cập nhật:', 'Updated:')} {tariffMeta.updated_at}
            </span>
          )}
          {canEditTariffs && (
            <button
              onClick={() => setShowTariffsModal(true)}
              className="px-3 py-1.5 rounded-lg border border-[#D6BCA5] bg-[#FAF7F2] text-xs font-semibold text-[#3B281A] flex items-center gap-1.5 hover:bg-[#EFE7DC] cursor-pointer"
            >
              <Settings2 className="w-3.5 h-3.5" /> {t('Chỉnh bảng giá cước', 'Edit tariff table')}
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        {/* LEFT COLUMN (7/12): Card 1 (Products) + Card 2 (Route) + Provincial Routing Matrix */}
        <div className="xl:col-span-7 space-y-4">
          {/* Card 1: Barcode Lookup & Items Table */}
          <div className="bg-white rounded-2xl border border-[#E6DDD1] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Package className="w-4 h-4 text-[#3B281A]" />
                <h3 className="text-sm font-bold text-[#3B281A]">{t('1. Sản phẩm cần báo giá (Barcode / Tên sản phẩm)', '1. Items to Quote (Barcode / Product Name)')}</h3>
              </div>
              <button
                type="button"
                onClick={addCustomLine}
                className="px-2.5 py-1 rounded-lg border border-[#D6BCA5] text-[11px] font-semibold text-[#3B281A] hover:bg-[#F8F4EC] flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" /> {t('Thêm dòng tự nhập', 'Add custom row')}
              </button>
            </div>

            {/* Search Input */}
            <div className="relative">
              <Search className="w-4 h-4 text-[#6e5543] absolute left-3 top-2.5" />
              <input
                value={skuQuery}
                onChange={e => searchProducts(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter' && skuQuery.trim().length >= 2) {
                    e.preventDefault();
                    searchProducts(skuQuery, true);
                  }
                }}
                placeholder={t('Quét hoặc nhập Barcode (VD: 8935273400955) hoặc tên sản phẩm (Gương Be-There, Sofa Lilow...)', 'Scan or type Barcode (e.g. 8935273400955) or Product Name...')}
                className="w-full pl-9 pr-24 py-2 rounded-xl border border-[#D6BCA5] text-xs focus:ring-2 focus:ring-[#3B281A]/20 outline-none"
              />
              {searchingSku && (
                <span className="absolute right-3 top-2.5 text-[11px] text-[#6e5543]">{t('Đang tìm...', 'Searching...')}</span>
              )}
              {skuResults.length > 0 && (
                <div className="absolute left-0 right-0 mt-1 bg-white border border-[#D6BCA5] rounded-xl shadow-xl z-30 max-h-72 overflow-y-auto divide-y divide-[#F0E8DE]">
                  {skuResults.map(p => {
                    const dims = extractProductShippingDims(p);
                    const feeRule = resolveCustomerProductFee(p.name_vn, p.name_en, tariffConfig);
                    return (
                      <button
                        key={p.barcode}
                        type="button"
                        onClick={() => addProductToQuote(p)}
                        className="w-full text-left px-3 py-2.5 hover:bg-[#FAF7F2] flex items-center justify-between gap-3 cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-[#3B281A] truncate">
                            <span className="font-mono text-[11px] text-[#6e5543] mr-1.5">{p.barcode}</span>
                            {pName(p.barcode, p.name_vn, p.name_en)}
                          </div>
                          <div className="text-[11px] text-[#6e5543] mt-0.5 flex flex-wrap gap-2">
                            <span>{t('Nặng:', 'Weight:')} <strong>{dims.actual_weight_kg} kg</strong></span>
                            <span>{t('Hộp:', 'Box:')} <strong>{dims.w_cm}×{dims.d_cm}×{dims.h_cm} cm</strong></span>
                            {feeRule && feeRule.shipFee > 0 && (
                              <span className="text-[#224B85]">
                                {t('Ship biểu phí:', 'Std Ship:')} {fmtVnd(feeRule.shipFee)}{feeRule.scope === 'PER_ORDER' ? t('/đơn', '/order') : '/SP'}
                              </span>
                            )}
                            {feeRule && feeRule.installFee > 0 && (
                              <span className="text-purple-700 font-medium">{t('Lắp đặt SP:', 'Install/ea:')} {fmtVnd(feeRule.installFee)}</span>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0 text-[10px] font-semibold">
                          <span className={`px-1.5 py-0.5 rounded border ${(p.stock_3001 || 0) > 0 ? 'bg-[#F8F4EC] text-[#3B281A] border-[#D6BCA5]' : 'bg-gray-50 text-gray-400 border-gray-200'}`}>
                            3001: {p.stock_3001 || 0}
                          </span>
                          <span className={`px-1.5 py-0.5 rounded border ${(p.stock_9005 || 0) > 0 ? 'bg-blue-50 text-[#224B85] border-blue-200' : 'bg-gray-50 text-gray-400 border-gray-200'}`}>
                            9005: {p.stock_9005 || 0}
                          </span>
                          <span className={`px-1.5 py-0.5 rounded border ${(p.stock_1001 || 0) > 0 ? 'bg-emerald-50 text-[#234E36] border-emerald-200' : 'bg-gray-50 text-gray-400 border-gray-200'}`}>
                            1001: {p.stock_1001 || 0}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Cart Table */}
            {evaluation.summary.items.length === 0 ? (
              <div className="border-2 border-dashed border-[#E6DDD1] rounded-xl py-8 text-center text-xs text-[#6e5543] space-y-2">
                <div>{t('Chưa có sản phẩm nào. Hãy tìm Barcode hoặc nhấn Thêm dòng tự nhập.', 'No items added yet. Search a Barcode or click Add custom row.')}</div>
                <div className="flex flex-wrap justify-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => searchProducts('8935273400955', true)}
                    className="px-2.5 py-1 rounded-md bg-[#FAF7F2] border border-[#D6BCA5] text-[11px] font-medium hover:bg-[#EFE7DC] cursor-pointer"
                  >
                    + Be-There Mirror (HCM Van)
                  </button>
                  <button
                    type="button"
                    onClick={() => searchProducts('8935382601243', true)}
                    className="px-2.5 py-1 rounded-md bg-indigo-50 border border-indigo-200 text-indigo-900 text-[11px] font-medium hover:bg-indigo-100 cursor-pointer"
                  >
                    + Claro Shelf (&lt;1 m³ Sagawa)
                  </button>
                  <button
                    type="button"
                    onClick={() => searchProducts('8935273401488', true)}
                    className="px-2.5 py-1 rounded-md bg-amber-50 border border-amber-200 text-amber-900 text-[11px] font-medium hover:bg-amber-100 cursor-pointer"
                  >
                    + Murest Sofa (≥1 m³ Toàn Nhất)
                  </button>
                </div>
              </div>
            ) : (
              <div className="overflow-x-auto border border-[#E6DDD1] rounded-xl">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#FAF7F2] text-[11px] text-[#6e5543] border-b border-[#E6DDD1]">
                    <tr>
                      <th className="p-2.5">{t('Sản phẩm / Barcode', 'Product / Barcode')}</th>
                      <th className="p-2 w-16 text-center">{t('SL', 'Qty')}</th>
                      <th className="p-2 w-20 text-right">{t('Nặng (kg)', 'Weight (kg)')}</th>
                      <th className="p-2 text-center">{t('Kích thước hộp W×D×H (cm)', 'Carton W×D×H (cm)')}</th>
                      <th className="p-2 w-24 text-right">{t('Lắp đặt/SP', 'Install/ea')}</th>
                      <th className="p-2 text-right">{t('Tính cước (kg)', 'Chargeable (kg)')}</th>
                      <th className="p-2 w-9"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F0E8DE]">
                    {evaluation.summary.items.map(it => (
                      <tr key={it.id} className="hover:bg-[#FAF7F2]/60">
                        <td className="p-2.5 min-w-[180px]">
                          <input
                            value={it.product_name}
                            onChange={e => updateItem(it.id, { product_name: e.target.value })}
                            className="w-full font-semibold text-[#3B281A] bg-transparent border-b border-transparent focus:border-[#D6BCA5] outline-none"
                          />
                          {lang === 'en' && it.barcode && pName(it.barcode, it.product_name) !== it.product_name && (
                            <div className="text-[10px] font-semibold text-[#224B85] truncate">{pName(it.barcode, it.product_name)}</div>
                          )}
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5 text-[10px] text-[#6e5543]">
                            <span className="font-mono">{it.barcode || t('Tùy chỉnh', 'Custom')}</span>
                            {it.barcode && (
                              <span>
                                • {t('Tồn', 'Stock')} {pickupWarehouse}:{' '}
                                <strong className={Number((it as any)[`stock_${pickupWarehouse}`] || 0) > 0 ? 'text-emerald-700' : 'text-red-700'}>
                                  {Number((it as any)[`stock_${pickupWarehouse}`] || 0)}
                                </strong>
                              </span>
                            )}
                            {Number(it.customer_ship_fee_unit || 0) > 0 && (
                              <span className="text-[#224B85] font-medium">
                                • {t('Ship chuẩn:', 'Std Ship:')} {fmtVnd(it.customer_ship_fee_unit || 0)}{it.customer_ship_scope === 'PER_ORDER' ? t('/đơn', '/order') : '/SP'}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="p-2 text-center">
                          <NumberInput
                            min={1}
                            format={false}
                            value={it.qty}
                            onChange={v => updateItem(it.id, { qty: Math.max(1, v || 1) })}
                            className="w-14 px-1.5 py-1 rounded border border-[#D6BCA5] text-center font-bold"
                          />
                        </td>
                        <td className="p-2 text-right">
                          <NumberInput
                            allowDecimal
                            min={0}
                            value={it.actual_weight_kg}
                            onChange={v => updateItem(it.id, { actual_weight_kg: Math.max(0, v) })}
                            className="w-16 px-1.5 py-1 rounded border border-[#D6BCA5] text-right font-semibold"
                          />
                        </td>
                        <td className="p-2">
                          <div className="flex items-center justify-center gap-1">
                            <NumberInput
                              allowDecimal
                              min={0}
                              value={it.w_cm}
                              onChange={v => updateItem(it.id, { w_cm: Math.max(0, v) })}
                              className="w-14 px-1 py-1 rounded border border-[#D6BCA5] text-center"
                              title={t('Dài / Rộng (cm)', 'L / W (cm)')}
                            />
                            <span className="text-[#6e5543]">×</span>
                            <NumberInput
                              allowDecimal
                              min={0}
                              value={it.d_cm}
                              onChange={v => updateItem(it.id, { d_cm: Math.max(0, v) })}
                              className="w-14 px-1 py-1 rounded border border-[#D6BCA5] text-center"
                              title={t('Rộng / Sâu (cm)', 'D (cm)')}
                            />
                            <span className="text-[#6e5543]">×</span>
                            <NumberInput
                              allowDecimal
                              min={0}
                              value={it.h_cm}
                              onChange={v => updateItem(it.id, { h_cm: Math.max(0, v) })}
                              className="w-14 px-1 py-1 rounded border border-[#D6BCA5] text-center"
                              title={t('Cao (cm)', 'H (cm)')}
                            />
                          </div>
                          {(it.w_cm === 0 || it.d_cm === 0 || it.h_cm === 0) && (
                            <div className="text-[10px] text-amber-700 text-center mt-0.5">{t('Chưa đủ 3 chiều — hãy nhập cm', 'Incomplete dimensions — enter cm')}</div>
                          )}
                        </td>
                        <td className="p-2 text-right">
                          <NumberInput
                            min={0}
                            value={it.install_fee_unit || 0}
                            onChange={v => {
                              setInstallFeeManual(null);
                              updateItem(it.id, { install_fee_unit: Math.max(0, v) });
                            }}
                            className="w-24 px-1.5 py-1 rounded border border-[#D6BCA5] text-right font-semibold text-purple-800"
                            title={t('Chi phí lắp đặt theo sản phẩm (VNĐ)', 'Customer installation fee per unit (VND)')}
                          />
                          {(it.install_fee_unit || 0) > 0 && it.qty > 1 && (
                            <div className="text-[10px] text-purple-700 mt-0.5">
                              = {fmtVnd((it.install_fee_unit || 0) * it.qty)}
                            </div>
                          )}
                        </td>
                        <td className="p-2 text-right">
                          <div className="font-bold text-[#3B281A]">{it.line_chargeable_weight_kg.toFixed(2)} kg</div>
                          <div className="text-[10px] text-[#6e5543]">
                            {t('QĐ:', 'Vol:')} {it.volumetric_weight_unit_kg.toFixed(2)} kg/{t('SP', 'ea')}
                          </div>
                        </td>
                        <td className="p-2 text-center">
                          <button
                            type="button"
                            onClick={() => removeItem(it.id)}
                            className="p-1 text-red-700 hover:bg-red-50 rounded cursor-pointer"
                            title={t('Xóa dòng', 'Remove row')}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* Summary KPI Strip (Compact 1-row) */}
            {evaluation.summary.items.length > 0 && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <div className="bg-[#FAF7F2] rounded-xl px-2.5 py-1.5 border border-[#E6DDD1] flex items-center justify-between gap-1">
                  <span className="text-[10px] text-[#6e5543]">{t('Cân nặng thực', 'Actual Weight')}</span>
                  <span className="text-xs font-bold text-[#3B281A]">{evaluation.summary.totalActualWeightKg.toFixed(2)} kg</span>
                </div>
                <div className="bg-[#FAF7F2] rounded-xl px-2.5 py-1.5 border border-[#E6DDD1] flex items-center justify-between gap-1">
                  <span className="text-[10px] text-[#6e5543]">{t('Tính cước', 'Chargeable')}</span>
                  <span className="text-xs font-bold text-[#224B85]">{evaluation.summary.totalChargeableWeightKg.toFixed(2)} kg</span>
                </div>
                <div className="bg-[#FAF7F2] rounded-xl px-2.5 py-1.5 border border-[#E6DDD1] flex items-center justify-between gap-1">
                  <span className="text-[10px] text-[#6e5543]">{t('Thể tích', 'Volume')}</span>
                  <span className="text-xs font-bold text-[#3B281A]">{evaluation.summary.totalCbm.toFixed(3)} m³</span>
                </div>
                <div className="bg-[#FAF7F2] rounded-xl px-2.5 py-1.5 border border-[#E6DDD1] flex items-center justify-between gap-1">
                  <span className="text-[10px] text-[#6e5543]">{t('Kiện lớn nhất', 'Largest Box')}</span>
                  <span className="text-xs font-bold text-[#3B281A]">{evaluation.summary.largestItemDimsCm.join('×')} cm</span>
                </div>
              </div>
            )}

            {/* SOP Badges & Inter-province Rule */}
            {(evaluation.zone !== 'HCM' || evaluation.summary.requiresTwoKtv || evaluation.summary.highValueSagawaNotice) && evaluation.summary.items.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {evaluation.zone !== 'HCM' && (
                  <span className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold flex items-center gap-1 ${
                    activeProvincialTier === '247'
                      ? 'bg-sky-50 border-sky-300 text-sky-900'
                      : activeProvincialTier === 'SAGAWA'
                        ? 'bg-indigo-50 border-indigo-300 text-indigo-900'
                        : 'bg-amber-50 border-amber-300 text-amber-900'
                  }`}>
                    {activeProvincialTier === '247'
                      ? t(`Hàng nhỏ dưới cỡ kệ Claro (${evaluation.summary.totalChargeableWeightKg.toFixed(1)} kg • ${evaluation.summary.totalCbm.toFixed(3)} m³) → Gửi được 247 Express hoặc Sagawa`, `Small parcel under Claro shelf (${evaluation.summary.totalChargeableWeightKg.toFixed(1)} kg • ${evaluation.summary.totalCbm.toFixed(3)} m³) → 247 Express or Sagawa`)
                      : activeProvincialTier === 'SAGAWA'
                        ? t(`Từ cỡ 1 kệ Claro trở đi & < 1 m³ (${evaluation.summary.totalCbm.toFixed(3)} m³) → Không gửi 247 Express / Toàn Nhất • Chọn Sagawa`, `Claro shelf size & up, < 1 m³ (${evaluation.summary.totalCbm.toFixed(3)} m³) → Excluded from 247 & Toàn Nhất • Use Sagawa`)
                        : t(`Hàng khối ≥ 1 m³ (${evaluation.summary.totalCbm.toFixed(3)} m³) → Ưu tiên Toàn Nhất Logistics (giá nhẹ hơn)`, `Freight ≥ 1 m³ (${evaluation.summary.totalCbm.toFixed(3)} m³) → Toàn Nhất Logistics preferred (lower rate)`)}
                  </span>
                )}
                {evaluation.summary.requiresTwoKtv && (
                  <span className="px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 text-[11px] font-semibold flex items-center gap-1">
                    <AlertTriangle className="w-3.5 h-3.5" /> {t('Hàng ≥ 25 kg: Yêu cầu bố trí ≥ 2 Kỹ thuật viên nếu lắp đặt', 'Heavy ≥ 25 kg: Requires ≥ 2 Technicians if installed')}
                  </span>
                )}
                {evaluation.summary.highValueSagawaNotice && (
                  <span className="px-2.5 py-1 rounded-lg bg-blue-50 border border-blue-300 text-blue-900 text-[11px] font-semibold flex items-center gap-1">
                    <AlertTriangle className="w-3.5 h-3.5" /> {t('Đơn > 20 triệu đ: Ưu tiên Sagawa / bảo hiểm hàng hóa', 'Order > 20M VND: Prefer Sagawa / cargo insurance')}
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Card 2: Pickup Warehouse, Province, Distance & Toggles */}
          <div className="bg-white rounded-2xl border border-[#E6DDD1] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <MapPin className="w-4 h-4 text-[#3B281A]" />
                <h3 className="text-sm font-bold text-[#3B281A]">{t('2. Điểm lấy hàng, Khu vực giao & Tuyến đường', '2. Pickup Origin, Delivery Zone & Route')}</h3>
              </div>
              <span className={`px-2.5 py-0.5 rounded-full border text-[11px] font-bold ${zoneMeta.badgeClass}`}>
                {getZoneLabel(evaluation.zone, lang)}
              </span>
            </div>

            {/* Pickup Warehouse */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {PICKUP_WAREHOUSES.map(w => {
                const active = pickupWarehouse === w.code;
                return (
                  <button
                    key={w.code}
                    type="button"
                    onClick={() => setPickupWarehouse(w.code)}
                    className={`px-3 py-2 rounded-xl border text-left transition cursor-pointer ${
                      active
                        ? 'bg-[#3B281A] text-[#F8F4EC] border-[#3B281A] shadow-sm'
                        : 'bg-[#FAF7F2] text-[#3B281A] border-[#D6BCA5] hover:bg-[#EFE7DC]'
                    }`}
                  >
                    <div className="text-xs font-bold">{w.shortName}</div>
                    <div className={`text-[10px] mt-0.5 line-clamp-1 ${active ? 'text-[#D6BCA5]' : 'text-[#6e5543]'}`}>
                      {w.address}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Province + Distance */}
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
              <div className="sm:col-span-6">
                <label className="text-[11px] font-semibold text-[#6e5543] block mb-1">{t('Tỉnh / Thành phố nhận hàng', 'Destination Province / City')}</label>
                <div className="grid grid-cols-12 gap-1.5">
                  <input
                    value={provinceSearch}
                    onChange={e => {
                      const val = e.target.value;
                      setProvinceSearch(val);
                      const exact = PROVINCE_ZONES.find(p => p.province.toLowerCase() === val.trim().toLowerCase());
                      if (exact) setProvince(exact.province);
                    }}
                    placeholder={t('Lọc tỉnh...', 'Filter...')}
                    className="col-span-5 px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] text-xs outline-none"
                  />
                  <select
                    value={province}
                    onChange={e => setProvince(e.target.value)}
                    className="col-span-7 px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white text-xs font-bold text-[#3B281A]"
                  >
                    {filteredProvinces.map(p => (
                      <option key={p.province} value={p.province}>
                        {p.province} — {getZoneLabel(p.zone, lang)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="sm:col-span-6">
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[11px] font-semibold text-[#6e5543]">{t('Khoảng cách (Km)', 'Distance (Km)')}</label>
                  <div className="flex gap-1">
                    {[3, 5, 8.5, 12, 20].map(preset => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setDistanceKm(preset)}
                        className={`px-1.5 py-0.5 rounded text-[10px] cursor-pointer ${
                          distanceKm === preset ? 'bg-[#3B281A] text-white font-bold' : 'bg-[#EFE7DC] text-[#3B281A]'
                        }`}
                      >
                        {preset}km
                      </button>
                    ))}
                  </div>
                </div>
                <NumberInput
                  allowDecimal
                  min={0}
                  value={distanceKm}
                  onChange={v => setDistanceKm(Math.max(0, v))}
                  className="w-full px-3 py-1.5 rounded-lg border border-[#D6BCA5] text-xs font-bold text-[#3B281A]"
                />
              </div>
            </div>

            {/* Customer address + Google Maps helper */}
            <div className="flex flex-col sm:flex-row gap-2 items-stretch sm:items-center">
              <input
                value={address}
                onChange={e => setAddress(e.target.value)}
                placeholder={t('Địa chỉ khách hàng (tùy chọn để đo km & xuất báo giá)...', 'Customer address (optional for distance & quote)...')}
                className="flex-1 px-3 py-1.5 rounded-lg border border-[#D6BCA5] text-xs"
              />
              <a
                href={buildGoogleMapsDirectionsUrl(pickupWarehouse, address, province)}
                target="_blank"
                rel="noopener noreferrer"
                className="px-3 py-1.5 rounded-lg border border-blue-700 bg-blue-50 text-blue-900 text-xs font-semibold flex items-center justify-center gap-1.5 hover:bg-blue-100 shrink-0"
              >
                <ExternalLink className="w-3.5 h-3.5" /> {t('Đo km Google Maps', 'Google Maps')}
              </a>
            </div>

            {/* Surcharge & Policy Toggles */}
            <div className="pt-2 border-t border-[#EFE7DC] grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
              <label className="flex items-center gap-2 px-2.5 py-2 rounded-xl bg-[#FAF7F2] border border-[#E6DDD1] cursor-pointer">
                <input
                  type="checkbox"
                  checked={rushHourRestricted}
                  onChange={e => setRushHourRestricted(e.target.checked)}
                  className="accent-[#3B281A]"
                />
                <div className="min-w-0">
                  <div className="font-semibold text-[#3B281A] truncate">{t('Giờ cấm tải TP.HCM (06h–09h / 16h–20h)', 'HCMC Truck Curfew (06–09 / 16–20)')}</div>
                  <div className="text-[10px] text-[#6e5543] truncate">{t('Loại Xe Tải, ưu tiên Xe Van / Xanh SM Van', 'Excludes Trucks, prioritizes Van')}</div>
                </div>
              </label>

              <label className="flex items-center gap-2 px-2.5 py-2 rounded-xl bg-[#FAF7F2] border border-[#E6DDD1] cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeLoadingHelper}
                  onChange={e => setIncludeLoadingHelper(e.target.checked)}
                  className="accent-[#3B281A]"
                />
                <div className="min-w-0">
                  <div className="font-semibold text-[#3B281A] truncate">{t('Thêm dịch vụ bốc xếp tận nơi', 'Add door-to-door loading helper')}</div>
                  <div className="text-[10px] text-[#6e5543] truncate">{t('Tài xế hỗ trợ bốc dỡ hàng nặng', 'Driver assists loading/unloading')}</div>
                </div>
              </label>

              <div className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl bg-[#FAF7F2] border border-[#E6DDD1]">
                <label className="flex items-center gap-2 cursor-pointer min-w-0">
                  <input
                    type="checkbox"
                    checked={includeInstallFee}
                    onChange={e => setIncludeInstallFee(e.target.checked)}
                    className="accent-[#3B281A]"
                  />
                  <span className="font-semibold text-[#3B281A] flex items-center gap-1 truncate">
                    <Wrench className="w-3.5 h-3.5 text-purple-700 shrink-0" /> {t('Kèm phí lắp đặt', 'Include Install Fee')}
                  </span>
                </label>
                {includeInstallFee && (
                  <NumberInput
                    min={0}
                    value={effectiveInstallFee}
                    onChange={v => setInstallFeeManual(Math.max(0, v))}
                    className="w-24 px-2 py-0.5 rounded border border-[#D6BCA5] bg-white text-right font-bold text-[#3B281A]"
                  />
                )}
              </div>

              <div className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl bg-[#FAF7F2] border border-[#E6DDD1]">
                <span className="font-semibold text-[#3B281A] shrink-0">{t('Giá trị đơn:', 'Order Value:')}</span>
                <NumberInput
                  min={0}
                  value={effectiveOrderValue}
                  onChange={v => setOrderValueManual(Math.max(0, v))}
                  className="w-28 px-2 py-0.5 rounded border border-[#D6BCA5] bg-white text-right font-bold text-[#3B281A]"
                />
              </div>

              <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-[#FAF7F2] border border-[#E6DDD1] sm:col-span-2">
                <span className="font-semibold text-[#3B281A]">{t('Làm tròn báo giá:', 'Quote Rounding:')}</span>
                <select
                  value={rounding}
                  onChange={e => setRounding(e.target.value as RoundingMode)}
                  className="px-2 py-0.5 rounded border border-[#D6BCA5] bg-white font-semibold text-[#3B281A]"
                >
                  <option value="ROUND_1000">{t('Làm tròn lên 1.000đ', 'Round up to 1,000 VND')}</option>
                  <option value="ROUND_10000">{t('Làm tròn lên 10.000đ', 'Round up to 10,000 VND')}</option>
                  <option value="NONE">{t('Giữ chính xác từng đồng', 'Exact amount')}</option>
                </select>
              </div>
            </div>
          </div>

          {/* Inter-province Shipping Routing Matrix */}
          <div className="bg-white rounded-2xl border border-[#E6DDD1] p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Truck className="w-4 h-4 text-[#3B281A]" />
                <h3 className="text-xs sm:text-sm font-bold text-[#3B281A]">
                  {t('Ma trận Điều tuyến Gửi hàng Đi Tỉnh', 'Inter-Province Carrier Routing Matrix')}
                </h3>
              </div>
              <span className="text-[10px] text-[#6e5543]">
                {t('Tự động áp dụng ngoài TP.HCM', 'Auto-applied outside HCMC')}
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px]">
              {/* Tier 1: 247 Express */}
              <div className={`rounded-xl border p-2.5 transition ${
                evaluation.zone !== 'HCM' && activeProvincialTier === '247'
                  ? 'bg-sky-50 border-sky-400 ring-2 ring-sky-200'
                  : 'bg-[#FAF7F2] border-[#E6DDD1]'
              }`}>
                <div className="flex items-center justify-between gap-1">
                  <span className="px-1.5 py-0.5 rounded bg-sky-100 text-sky-900 border border-sky-300 text-[10px] font-bold">247 Express</span>
                  {evaluation.zone !== 'HCM' && activeProvincialTier === '247' && (
                    <span className="px-1.5 py-0.5 rounded bg-sky-600 text-white text-[10px] font-bold">{t('Đang khớp', 'Matched')}</span>
                  )}
                </div>
                <div className="font-bold text-[#3B281A] mt-1.5">
                  {t('Hàng nhỏ dưới cỡ 1 kệ Claro', 'Under 1 Claro shelf')}
                </div>
                <div className="text-[10px] text-[#6e5543] mt-0.5 leading-relaxed">
                  {t('≤ 10 kg • cạnh dài < 90 cm • tổng 3 chiều ≤ 140 cm. Từ cỡ 1 kệ Claro trở đi không gửi được.', '≤ 10 kg • max edge < 90 cm • L+W+H ≤ 140 cm. Claro shelf size & up not supported.')}
                </div>
              </div>

              {/* Tier 2: Sagawa */}
              <div className={`rounded-xl border p-2.5 transition ${
                evaluation.zone !== 'HCM' && activeProvincialTier === 'SAGAWA'
                  ? 'bg-indigo-50 border-indigo-400 ring-2 ring-indigo-200'
                  : 'bg-[#FAF7F2] border-[#E6DDD1]'
              }`}>
                <div className="flex items-center justify-between gap-1">
                  <span className="px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-900 border border-indigo-300 text-[10px] font-bold">Sagawa</span>
                  {evaluation.zone !== 'HCM' && activeProvincialTier === 'SAGAWA' && (
                    <span className="px-1.5 py-0.5 rounded bg-indigo-600 text-white text-[10px] font-bold">{t('Đang khớp', 'Matched')}</span>
                  )}
                </div>
                <div className="font-bold text-[#3B281A] mt-1.5">
                  {t('Từ cỡ 1 kệ Claro đến < 1 m³', 'From 1 Claro shelf to < 1 m³')}
                </div>
                <div className="text-[10px] text-[#6e5543] mt-0.5 leading-relaxed">
                  {t('Nhận kiện dài ≤ 220 cm, tối ưu chi phí cho hàng đi tỉnh dưới 1 m³ (Toàn Nhất không gửi < 1 m³).', 'Accepts edge ≤ 220 cm; best rate for inter-province < 1 m³ (Toàn Nhất excluded < 1 m³).')}
                </div>
              </div>

              {/* Tier 3: Toàn Nhất Logistics */}
              <div className={`rounded-xl border p-2.5 transition ${
                evaluation.zone !== 'HCM' && activeProvincialTier === 'TOAN_NHAT'
                  ? 'bg-amber-50 border-amber-400 ring-2 ring-amber-200'
                  : 'bg-[#FAF7F2] border-[#E6DDD1]'
              }`}>
                <div className="flex items-center justify-between gap-1">
                  <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300 text-[10px] font-bold">Toàn Nhất Logistics</span>
                  {evaluation.zone !== 'HCM' && activeProvincialTier === 'TOAN_NHAT' && (
                    <span className="px-1.5 py-0.5 rounded bg-amber-600 text-white text-[10px] font-bold">{t('Đang khớp', 'Matched')}</span>
                  )}
                </div>
                <div className="font-bold text-[#3B281A] mt-1.5">
                  {t('Hàng khối lớn từ ≥ 1 m³', 'Large freight ≥ 1 m³')}
                </div>
                <div className="text-[10px] text-[#6e5543] mt-0.5 leading-relaxed">
                  {t('Từ 1 m³ trở lên giá nhẹ hơn hẳn. Hàng nhỏ < 1 m³ không gửi Toàn Nhất do chi phí cao.', 'More economical from 1 m³ upward. Parcels < 1 m³ are excluded due to high minimum cost.')}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* RIGHT COLUMN (5/12): Hero Quote + Section 3 Compare + Customer Tariff */}
        <div className="xl:col-span-5 space-y-4">
          {/* Main Hero Quote Card (Observed for Picture-in-Picture floating fallback) */}
          <div ref={heroCardRef} className="bg-[#3B281A] text-[#F8F4EC] rounded-2xl p-4 sm:p-5 shadow-lg space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] uppercase tracking-wider text-[#D6BCA5] font-semibold">
                {t('Phương án báo giá đang chọn', 'Selected Quote Option')}
              </span>
              {activeOption?.isRecommended && (
                <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-200 border border-emerald-400/40 text-[10px] font-bold">
                  {t('Đề xuất tối ưu nhất', 'Best Recommended Option')}
                </span>
              )}
            </div>

            {!activeOption || evaluation.summary.items.length === 0 ? (
              <div className="py-3 text-xs text-[#D6BCA5]">
                {t('Thêm ít nhất 1 sản phẩm và chọn khu vực / số km để xem báo giá đề xuất.', 'Add at least 1 product and select zone / distance to view recommended quotes.')}
              </div>
            ) : (
              <>
                <div>
                  <div className="text-base font-bold leading-snug">
                    {activeOption.name}
                    {activeOption.vehicleCount > 1 && ` (${activeOption.vehicleCount} ${t('xe', 'veh')})`}
                  </div>
                  <div className="text-3xl font-extrabold text-amber-300 mt-1">
                    {fmtVnd(totalQuoteAmount)}
                  </div>
                  <div className="text-[11px] text-[#D6BCA5] mt-1">
                    {t('Phí vận chuyển 3PL:', '3PL Shipping:')} <strong>{fmtVnd(activeOption.shippingCost)}</strong>
                    {includeInstallFee && effectiveInstallFee > 0 && (
                      <> + {t('Lắp đặt:', 'Install:')} <strong>{fmtVnd(effectiveInstallFee)}</strong></>
                    )}
                    {' • '}
                    {activeOption.breakdownText}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                  <button
                    type="button"
                    onClick={handleCopyQuote}
                    className="px-3.5 py-2.5 rounded-xl bg-amber-400 text-[#2A1E15] text-xs font-bold flex items-center justify-center gap-1.5 hover:bg-amber-300 cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" /> {t('Copy báo giá', 'Copy Quote')}
                  </button>
                  {onNavigate && canDo(user, 'orders', 'create') && (
                    <button
                      type="button"
                      onClick={handleCreateOrder}
                      className="px-3.5 py-2.5 rounded-xl bg-white/15 hover:bg-white/25 text-white border border-white/25 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Truck className="w-3.5 h-3.5" /> {t('Tạo đơn Điều phối', 'Create Order')}
                    </button>
                  )}
                </div>
              </>
            )}
          </div>

          {/* Section 3: Compare Shipping Options */}
          <div className="bg-white rounded-2xl border border-[#E6DDD1] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-[#3B281A]">
                {t(`3. So sánh giá vận chuyển (${filteredEligible.length} phương án phù hợp)`, `3. Compare Shipping Options (${filteredEligible.length} eligible)`)}
              </h3>
              <div className="flex flex-wrap gap-1">
                {CARRIER_FILTER_TABS.map(tab => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setCarrierFilter(tab.id)}
                    className={`px-2 py-0.5 rounded-md text-[10px] font-semibold cursor-pointer ${
                      carrierFilter === tab.id
                        ? 'bg-[#3B281A] text-white'
                        : 'bg-[#FAF7F2] text-[#6e5543] hover:bg-[#EFE7DC]'
                    }`}
                  >
                    {tab.labelEn ? t(tab.label, tab.labelEn) : tab.label}
                  </button>
                ))}
              </div>
            </div>

            {filteredEligible.length === 0 ? (
              <div className="py-5 text-center text-xs text-[#6e5543]">
                {t('Không có phương án phù hợp trong bộ lọc này. Hãy kiểm tra lại kích thước kiện hoặc bỏ lọc hãng.', 'No eligible options for this filter. Check item dimensions or clear carrier filter.')}
              </div>
            ) : (
              <div className="space-y-2 max-h-[460px] overflow-y-auto pr-0.5">
                {filteredEligible.map(opt => renderOptionCard(opt, true))}
              </div>
            )}

            {/* Ineligible options explanation */}
            {evaluation.ineligibleOptions.length > 0 && (
              <div className="pt-2 border-t border-[#EFE7DC]">
                <button
                  type="button"
                  onClick={() => setShowIneligible(s => !s)}
                  className="w-full flex items-center justify-between text-[11px] font-semibold text-[#6e5543] hover:text-[#3B281A] cursor-pointer"
                >
                  <span>{t(`Loại trừ ${evaluation.ineligibleOptions.length} phương án không phù hợp (xem lý do)`, `Excluded ${evaluation.ineligibleOptions.length} ineligible options (view reasons)`)}</span>
                  {showIneligible ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                </button>
                {showIneligible && (
                  <div className="mt-2 space-y-1.5 max-h-52 overflow-y-auto">
                    {evaluation.ineligibleOptions.map(opt => (
                      <div key={opt.id} className="p-2 rounded-lg bg-gray-50 border border-gray-200 text-[11px]">
                        <div className="font-semibold text-gray-700">
                          [{opt.carrier}] {opt.name} <span className="text-gray-400">({opt.bayLabel})</span>
                        </div>
                        <div className="text-red-700 mt-0.5">{opt.rejectionReason}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Compact Customer Tariff Reference */}
          {evaluation.summary.items.length > 0 && (
            <div className="bg-white rounded-2xl border border-[#E6DDD1] p-3.5 space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-[#3B281A] flex items-center gap-1.5 text-[11px]">
                  <Wrench className="w-3.5 h-3.5 text-purple-700" />
                  {t('Biểu phí Khách hàng & Chính sách Giá trị đơn', 'Customer Product & Order-Value Policy')}
                </span>
                <span className="text-[10px] font-semibold text-[#224B85]">{orderValuePolicyEval.tierLabel}</span>
              </div>
              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <div className="px-2.5 py-1.5 rounded-lg bg-[#FAF7F2] border border-[#E6DDD1]">
                  <div className="text-[10px] text-[#6e5543]">{t('Ship theo Biểu phí cơ bản', 'Basic Tariff Ship')}</div>
                  <div className="font-bold text-[#224B85]">
                    {evaluation.summary.totalCustomerShipFee > 0 ? fmtVnd(evaluation.summary.totalCustomerShipFee) : t('Chưa định giá', 'Not mapped')}
                  </div>
                </div>
                <div className="px-2.5 py-1.5 rounded-lg bg-[#FAF7F2] border border-[#E6DDD1]">
                  <div className="text-[10px] text-[#6e5543]">{t('Phí lắp đặt theo sản phẩm', 'Product Install Fee')}</div>
                  <div className={`font-bold ${evaluation.zone !== 'HCM' ? 'text-amber-800' : 'text-purple-800'}`}>
                    {evaluation.zone !== 'HCM' ? t('Không hỗ trợ', 'Not supported') : fmtVnd(effectiveInstallFee)}
                  </div>
                </div>
              </div>
              <div className="text-[10px] text-[#6e5543] bg-blue-50/70 border border-blue-200 rounded-lg px-2.5 py-1.5">
                <span>{t('Chính sách vận chuyển:', 'Shipping policy:')} <strong className="text-[#3B281A]">{orderValuePolicyEval.shipPolicyText}</strong></span>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* OPTION 2: AUTO-FLOATING MINI-CARD (Bottom-Right Picture-in-Picture — only appears when main Hero Card scrolls out of view) */}
      {heroOutOfView && activeOption && evaluation.summary.items.length > 0 && (
        <div className="fixed bottom-4 right-4 z-40 flex flex-col items-end gap-2 max-w-[calc(100vw-2rem)]">
          {miniDismissed ? (
            <button
              type="button"
              onClick={() => setMiniDismissed(false)}
              className="flex items-center gap-2 px-3.5 py-2 rounded-full bg-[#3B281A] text-[#F8F4EC] shadow-2xl border border-amber-400/40 hover:bg-[#4e3624] cursor-pointer text-xs font-bold"
            >
              <Sparkles className="w-3.5 h-3.5 text-amber-300" />
              <span>{t('Đề xuất:', 'Quote:')} <span className="text-amber-300">{fmtVnd(totalQuoteAmount)}</span></span>
              <ChevronUp className="w-3.5 h-3.5 text-[#D6BCA5]" />
            </button>
          ) : (
            <>
              {/* Optional compact quick-switch popover above the mini-card */}
              {showMiniCompare && (
                <div className="w-[360px] max-w-[calc(100vw-2rem)] bg-white rounded-2xl border border-[#D6BCA5] shadow-2xl overflow-hidden">
                  <div className="px-3 py-2 bg-[#FAF7F2] border-b border-[#E6DDD1] flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-[#3B281A]">
                      {t(`Đổi nhanh phương án (${evaluation.eligibleOptions.length})`, `Quick Switch (${evaluation.eligibleOptions.length})`)}
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowMiniCompare(false)}
                      className="p-1 rounded hover:bg-[#EFE7DC] text-[#6e5543] cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="p-2 max-h-64 overflow-y-auto space-y-1.5">
                    {evaluation.eligibleOptions.map(opt => {
                      const sel = activeOption.id === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => {
                            setSelectedOptionId(opt.id);
                            setShowMiniCompare(false);
                          }}
                          className={`w-full text-left px-2.5 py-2 rounded-xl border text-xs flex items-center justify-between gap-2 cursor-pointer transition ${
                            sel
                              ? 'border-[#3B281A] bg-[#FAF7F2] font-bold'
                              : 'border-[#E6DDD1] hover:border-[#D6BCA5] bg-white'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1">
                              <span className={`px-1.5 py-0.5 rounded border text-[9px] font-bold ${CARRIER_BADGE[opt.carrier] || 'bg-gray-100'}`}>
                                {opt.carrier}
                              </span>
                              {opt.isRecommended && (
                                <span className="px-1 py-0.5 rounded bg-emerald-600 text-white text-[9px] font-bold">
                                  {t('Tối ưu', 'Best')}
                                </span>
                              )}
                            </div>
                            <div className="truncate text-[11px] text-[#3B281A] mt-0.5">{opt.name}</div>
                          </div>
                          <div className="font-extrabold text-[#3B281A] shrink-0">
                            {fmtVnd(applyRounding(opt.shippingCost, 'NONE'))}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Compact Bottom-Right Floating Mini-Card */}
              <div className="w-[350px] max-w-[calc(100vw-2rem)] bg-[#3B281A]/95 backdrop-blur-md text-[#F8F4EC] rounded-2xl p-3.5 shadow-2xl border border-amber-400/35 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                    <span className="px-2 py-0.5 rounded-full bg-emerald-500/25 text-emerald-200 border border-emerald-400/40 text-[10px] font-bold">
                      {activeOption.isRecommended ? t('Đề xuất tối ưu nhất', 'Best Recommended') : t('Phương án đang chọn', 'Selected Option')}
                    </span>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => heroCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
                      className="p-1 rounded-lg hover:bg-white/15 text-[#D6BCA5] hover:text-white cursor-pointer"
                      title={t('Cuộn lên xem đầy đủ', 'Scroll to full quote')}
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => { setShowMiniCompare(false); setMiniDismissed(true); }}
                      className="p-1 rounded-lg hover:bg-white/15 text-[#D6BCA5] hover:text-white cursor-pointer"
                      title={t('Thu gọn thẻ nổi', 'Minimize mini-card')}
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div className="flex items-baseline justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-white truncate">
                      {activeOption.name}
                      {activeOption.vehicleCount > 1 && ` (${activeOption.vehicleCount} ${t('xe', 'veh')})`}
                    </div>
                    <div className="text-[10px] text-[#D6BCA5] mt-0.5 truncate">
                      {province} • {evaluation.summary.totalChargeableWeightKg.toFixed(1)} kg • {evaluation.summary.totalCbm.toFixed(3)} m³
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-xl font-extrabold text-amber-300 leading-none">
                      {fmtVnd(totalQuoteAmount)}
                    </div>
                    {includeInstallFee && effectiveInstallFee > 0 && (
                      <div className="text-[9px] text-[#D6BCA5] mt-0.5">
                        {t('Gồm lắp đặt', 'Incl. install')} {fmtVnd(effectiveInstallFee)}
                      </div>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-1.5 pt-0.5">
                  <button
                    type="button"
                    onClick={() => setShowMiniCompare(s => !s)}
                    className={`px-2 py-1.5 rounded-lg text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer border transition ${
                      showMiniCompare
                        ? 'bg-white text-[#3B281A] border-white'
                        : 'bg-white/12 hover:bg-white/20 text-white border-white/20'
                    }`}
                  >
                    <span>{t('Đổi', 'Switch')} ({evaluation.eligibleOptions.length})</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleCopyQuote}
                    className="px-2 py-1.5 rounded-lg bg-amber-400 text-[#2A1E15] text-[11px] font-bold flex items-center justify-center gap-1 hover:bg-amber-300 cursor-pointer"
                  >
                    <Copy className="w-3 h-3" /> {t('Copy', 'Copy')}
                  </button>
                  {onNavigate && canDo(user, 'orders', 'create') ? (
                    <button
                      type="button"
                      onClick={handleCreateOrder}
                      className="px-2 py-1.5 rounded-lg bg-emerald-500/90 hover:bg-emerald-500 text-white text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <Truck className="w-3 h-3" /> {t('Tạo đơn', 'Order')}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => heroCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
                      className="px-2 py-1.5 rounded-lg bg-white/12 hover:bg-white/20 text-white text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <ArrowUp className="w-3 h-3" /> {t('Chi tiết', 'Top')}
                    </button>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* Lazy Admin Tariff Editor Modal */}
      {showTariffsModal && (
        <Suspense fallback={null}>
          <TariffSettingsModal
            config={tariffConfig}
            onSaved={(nextCfg, meta) => {
              setTariffConfig(mergeShippingConfig(nextCfg));
              if (meta) setTariffMeta(meta);
            }}
            onClose={() => setShowTariffsModal(false)}
            onToast={onToast}
          />
        </Suspense>
      )}
    </div>
  );
}
