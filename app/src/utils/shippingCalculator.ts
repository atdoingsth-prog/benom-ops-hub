import { getProductName } from '../i18n';

export type DeliveryZone = 'HCM' | 'INTRA_REGIONAL' | 'SUB_REGIONAL' | 'CROSS_REGIONAL';

export const DELIVERY_ZONE_META: Record<DeliveryZone, { label: string; labelEn: string; excelLabel: string; badgeClass: string }> = {
  HCM: {
    label: 'Nội thành HCM',
    labelEn: 'HCM Intra-city',
    excelLabel: 'Nội thành HCM/ HCM Intra-province',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  },
  INTRA_REGIONAL: {
    label: 'Nội vùng (Miền Đông / ĐBSCL)',
    labelEn: 'Intra-regional (Southeast / Mekong)',
    excelLabel: 'Nội vùng/ Intra-regional',
    badgeClass: 'bg-blue-50 text-blue-800 border-blue-200',
  },
  SUB_REGIONAL: {
    label: 'Cận vùng (Miền Trung / Tây Nguyên)',
    labelEn: 'Sub-regional (Central / Highlands)',
    excelLabel: 'Cận vùng/ Sub-regional',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  CROSS_REGIONAL: {
    label: 'Liên vùng (Bắc Trung Bộ / Miền Bắc)',
    labelEn: 'Cross-regional (North Central / North)',
    excelLabel: 'Liên vùng/ Cross-regional',
    badgeClass: 'bg-purple-50 text-purple-800 border-purple-200',
  },
};

export function getZoneLabel(zone: DeliveryZone, lang: 'vi' | 'en' = 'vi'): string {
  return lang === 'en' ? DELIVERY_ZONE_META[zone].labelEn : DELIVERY_ZONE_META[zone].label;
}

export interface ProvinceZoneEntry {
  province: string;
  zone: DeliveryZone;
}

export const PROVINCE_ZONES: ProvinceZoneEntry[] = [
  { province: 'HCM', zone: 'HCM' },
  // Nội vùng (18)
  { province: 'Bình Dương', zone: 'INTRA_REGIONAL' },
  { province: 'Đồng Nai', zone: 'INTRA_REGIONAL' },
  { province: 'Bà Rịa - Vũng Tàu', zone: 'INTRA_REGIONAL' },
  { province: 'Tây Ninh', zone: 'INTRA_REGIONAL' },
  { province: 'Bình Phước', zone: 'INTRA_REGIONAL' },
  { province: 'Long An', zone: 'INTRA_REGIONAL' },
  { province: 'Tiền Giang', zone: 'INTRA_REGIONAL' },
  { province: 'Bến Tre', zone: 'INTRA_REGIONAL' },
  { province: 'Vĩnh Long', zone: 'INTRA_REGIONAL' },
  { province: 'Trà Vinh', zone: 'INTRA_REGIONAL' },
  { province: 'Đồng Tháp', zone: 'INTRA_REGIONAL' },
  { province: 'Cần Thơ', zone: 'INTRA_REGIONAL' },
  { province: 'Hậu Giang', zone: 'INTRA_REGIONAL' },
  { province: 'Sóc Trăng', zone: 'INTRA_REGIONAL' },
  { province: 'An Giang', zone: 'INTRA_REGIONAL' },
  { province: 'Kiên Giang', zone: 'INTRA_REGIONAL' },
  { province: 'Bạc Liêu', zone: 'INTRA_REGIONAL' },
  { province: 'Cà Mau', zone: 'INTRA_REGIONAL' },
  // Cận vùng (13)
  { province: 'Đà Nẵng', zone: 'SUB_REGIONAL' },
  { province: 'Quảng Nam', zone: 'SUB_REGIONAL' },
  { province: 'Quảng Ngãi', zone: 'SUB_REGIONAL' },
  { province: 'Bình Định', zone: 'SUB_REGIONAL' },
  { province: 'Phú Yên', zone: 'SUB_REGIONAL' },
  { province: 'Khánh Hoà', zone: 'SUB_REGIONAL' },
  { province: 'Ninh Thuận', zone: 'SUB_REGIONAL' },
  { province: 'Bình Thuận', zone: 'SUB_REGIONAL' },
  { province: 'Kon Tum', zone: 'SUB_REGIONAL' },
  { province: 'Gia Lai', zone: 'SUB_REGIONAL' },
  { province: 'Đắk Lắk', zone: 'SUB_REGIONAL' },
  { province: 'Đắk Nông', zone: 'SUB_REGIONAL' },
  { province: 'Lâm Đồng', zone: 'SUB_REGIONAL' },
  // Liên vùng (31)
  { province: 'Huế', zone: 'CROSS_REGIONAL' },
  { province: 'Quảng Trị', zone: 'CROSS_REGIONAL' },
  { province: 'Quảng Bình', zone: 'CROSS_REGIONAL' },
  { province: 'Hà Tĩnh', zone: 'CROSS_REGIONAL' },
  { province: 'Nghệ An', zone: 'CROSS_REGIONAL' },
  { province: 'Thanh Hóa', zone: 'CROSS_REGIONAL' },
  { province: 'Ninh Bình', zone: 'CROSS_REGIONAL' },
  { province: 'Hà Nam', zone: 'CROSS_REGIONAL' },
  { province: 'Nam Định', zone: 'CROSS_REGIONAL' },
  { province: 'Thái Bình', zone: 'CROSS_REGIONAL' },
  { province: 'Hưng Yên', zone: 'CROSS_REGIONAL' },
  { province: 'Hải Dương', zone: 'CROSS_REGIONAL' },
  { province: 'Hải Phòng', zone: 'CROSS_REGIONAL' },
  { province: 'Hà Nội', zone: 'CROSS_REGIONAL' },
  { province: 'Bắc Ninh', zone: 'CROSS_REGIONAL' },
  { province: 'Bắc Giang', zone: 'CROSS_REGIONAL' },
  { province: 'Vĩnh Phúc', zone: 'CROSS_REGIONAL' },
  { province: 'Phú Thọ', zone: 'CROSS_REGIONAL' },
  { province: 'Thái Nguyên', zone: 'CROSS_REGIONAL' },
  { province: 'Tuyên Quang', zone: 'CROSS_REGIONAL' },
  { province: 'Hà Giang', zone: 'CROSS_REGIONAL' },
  { province: 'Cao Bằng', zone: 'CROSS_REGIONAL' },
  { province: 'Lạng Sơn', zone: 'CROSS_REGIONAL' },
  { province: 'Quảng Ninh', zone: 'CROSS_REGIONAL' },
  { province: 'Bắc Kạn', zone: 'CROSS_REGIONAL' },
  { province: 'Yên Bái', zone: 'CROSS_REGIONAL' },
  { province: 'Lào Cai', zone: 'CROSS_REGIONAL' },
  { province: 'Lai Châu', zone: 'CROSS_REGIONAL' },
  { province: 'Điện Biên', zone: 'CROSS_REGIONAL' },
  { province: 'Sơn La', zone: 'CROSS_REGIONAL' },
  { province: 'Hòa Bình', zone: 'CROSS_REGIONAL' },
];

export function getZoneForProvince(province: string): DeliveryZone {
  const norm = String(province || '').trim().toLowerCase();
  const found = PROVINCE_ZONES.find(p => p.province.toLowerCase() === norm);
  return found ? found.zone : 'HCM';
}

export interface PickupWarehouseInfo {
  code: '3001' | '9005' | '1001';
  shortName: string;
  fullName: string;
  address: string;
  mapsOrigin: string;
}

export const PICKUP_WAREHOUSES: PickupWarehouseInfo[] = [
  {
    code: '3001',
    shortName: '3001 • Lê Thánh Tôn',
    fullName: 'Store 3001 — Parkson Lê Thánh Tôn (Q.1)',
    address: '35-45 Lê Thánh Tôn, Phường Bến Nghé, Quận 1, TP.HCM',
    mapsOrigin: '35-45 Le Thanh Ton, Ben Nghe, District 1, Ho Chi Minh City',
  },
  {
    code: '9005',
    shortName: '9005 • Kho Toàn Nhất',
    fullName: 'DC 9005 — Kho Toàn Nhất Logistics (BD02)',
    address: 'Số 10 Đại lộ Độc Lập, KCN Sóng Thần 1, Dĩ An, Bình Dương',
    mapsOrigin: 'KCN Song Than 1, Di An, Binh Duong, Vietnam',
  },
  {
    code: '1001',
    shortName: '1001 • Aeon Bình Tân',
    fullName: 'Pop-up 1001 — Aeon Mall Bình Tân',
    address: 'Số 1 Đường Số 17A, Bình Trị Đông B, Bình Tân, TP.HCM',
    mapsOrigin: 'Aeon Mall Binh Tan, Ho Chi Minh City',
  },
];

export function buildGoogleMapsDirectionsUrl(warehouseCode: string, destinationAddress: string, province: string): string {
  const wh = PICKUP_WAREHOUSES.find(w => w.code === warehouseCode) || PICKUP_WAREHOUSES[0];
  const destParts = [destinationAddress.trim(), province === 'HCM' ? 'TP. Hồ Chí Minh' : province, 'Vietnam']
    .filter(Boolean)
    .join(', ');
  const params = new URLSearchParams({
    api: '1',
    origin: wh.mapsOrigin,
    destination: destParts,
    travelmode: 'driving',
  });
  return `https://www.google.com/maps/dir/?${params.toString()}`;
}

export type CustomerFeeScope = 'PER_ITEM' | 'PER_ORDER';

export interface CustomerProductFeeRule {
  id: string;
  category: string;
  label: string;
  matchPatterns: string[];
  excludePatterns?: string[];
  shipFee: number;
  installFee: number;
  scope: CustomerFeeScope;
  note?: string;
}

export interface OrderValueFeePolicy {
  hcmFreeMinVnd: number;
  hcmTier30To50FeeVnd: number;
  hcmTier20To30FeeVnd: number;
  updatedLabel: string;
}

export interface QuoteItemInput {
  id: string;
  barcode: string;
  product_name: string;
  unit?: string;
  qty: number;
  actual_weight_kg: number;
  w_cm: number;
  d_cm: number;
  h_cm: number;
  retail_price?: number;
  install_fee_unit?: number;
  customer_ship_fee_unit?: number;
  customer_ship_scope?: CustomerFeeScope;
  matched_fee_rule?: string;
  stock_3001?: number;
  stock_9005?: number;
  stock_1001?: number;
}

export function extractProductShippingDims(p: any): {
  actual_weight_kg: number;
  w_cm: number;
  d_cm: number;
  h_cm: number;
} {
  const boxW = Number(p.box_w_cm) || 0;
  const boxD = Number(p.box_d_cm) || 0;
  const boxH = Number(p.box_h_cm) || 0;
  const prodL = (Number(p.length_mm) || 0) / 10;
  const prodW = (Number(p.width_mm) || 0) / 10;
  const prodH = (Number(p.height_mm) || 0) / 10;

  return {
    actual_weight_kg: Math.round(((Number(p.net_weight_g) || 0) / 1000) * 10000) / 10000,
    w_cm: boxW > 0 ? boxW : prodL,
    d_cm: boxD > 0 ? boxD : prodW,
    h_cm: boxH > 0 ? boxH : prodH,
  };
}

export interface QuoteItemMetrics extends QuoteItemInput {
  volumetric_weight_unit_kg: number;
  chargeable_weight_unit_kg: number;
  line_actual_weight_kg: number;
  line_volumetric_weight_kg: number;
  line_chargeable_weight_kg: number;
  line_cbm: number;
  sum3DimsCm: number;
  maxDimCm: number;
  sortedDimsCm: [number, number, number];
}

export interface CartMetricsSummary {
  items: QuoteItemMetrics[];
  totalQty: number;
  totalActualWeightKg: number;
  totalVolumetricWeightKg: number;
  totalChargeableWeightKg: number;
  totalCbm: number;
  max1DimCm: number;
  max3DimsCm: number;
  largestItemDimsCm: [number, number, number];
  hasHeavySingleItem: boolean;
  requiresTwoKtv: boolean;
  totalGoodsValue: number;
  totalInstallFee: number;
  totalCustomerShipFee: number;
  hasPerOrderShipRule: boolean;
  highValueSagawaNotice: boolean;
}

export function computeCartMetrics(rawItems: QuoteItemInput[]): CartMetricsSummary {
  let totalQty = 0;
  let totalActualWeightKg = 0;
  let totalVolumetricWeightKg = 0;
  let totalChargeableWeightKg = 0;
  let totalCbm = 0;
  let max1DimCm = 0;
  let max3DimsCm = 0;
  let largestItemDimsCm: [number, number, number] = [0, 0, 0];
  let hasHeavySingleItem = false;
  let totalGoodsValue = 0;
  let totalInstallFee = 0;
  let perItemCustomerShipTotal = 0;
  let perOrderCustomerShipMax = 0;
  let hasPerOrderShipRule = false;

  const items: QuoteItemMetrics[] = rawItems.map(it => {
    const qty = Math.max(1, Number(it.qty) || 1);
    const actual = Math.max(0, Number(it.actual_weight_kg) || 0);
    const w = Math.max(0, Number(it.w_cm) || 0);
    const d = Math.max(0, Number(it.d_cm) || 0);
    const h = Math.max(0, Number(it.h_cm) || 0);
    const volUnit = (w * d * h) / 5000;
    const chargeUnit = Math.max(actual, volUnit);
    const lineActual = actual * qty;
    const lineVol = volUnit * qty;
    const lineCharge = chargeUnit * qty;
    const lineCbm = (w * d * h * qty) / 1_000_000;
    const sum3 = w + d + h;
    const sorted = ([w, d, h].sort((a, b) => b - a)) as [number, number, number];
    const maxDim = sorted[0];

    totalQty += qty;
    totalActualWeightKg += lineActual;
    totalVolumetricWeightKg += lineVol;
    totalChargeableWeightKg += lineCharge;
    totalCbm += lineCbm;
    if (maxDim > max1DimCm) max1DimCm = maxDim;
    if (sum3 > max3DimsCm) max3DimsCm = sum3;
    if (sorted[0] > largestItemDimsCm[0] || (sorted[0] === largestItemDimsCm[0] && sorted[1] > largestItemDimsCm[1])) {
      largestItemDimsCm = sorted;
    }
    if (actual >= 25) hasHeavySingleItem = true;
    totalGoodsValue += (Number(it.retail_price) || 0) * qty;
    totalInstallFee += (Number(it.install_fee_unit) || 0) * qty;
    const custShipUnit = Math.max(0, Number(it.customer_ship_fee_unit) || 0);
    if (custShipUnit > 0) {
      if (it.customer_ship_scope === 'PER_ORDER') {
        hasPerOrderShipRule = true;
        if (custShipUnit > perOrderCustomerShipMax) perOrderCustomerShipMax = custShipUnit;
      } else {
        perItemCustomerShipTotal += custShipUnit * qty;
      }
    }

    return {
      ...it,
      qty,
      actual_weight_kg: actual,
      w_cm: w,
      d_cm: d,
      h_cm: h,
      volumetric_weight_unit_kg: volUnit,
      chargeable_weight_unit_kg: chargeUnit,
      line_actual_weight_kg: lineActual,
      line_volumetric_weight_kg: lineVol,
      line_chargeable_weight_kg: lineCharge,
      line_cbm: lineCbm,
      sum3DimsCm: sum3,
      maxDimCm: maxDim,
      sortedDimsCm: sorted,
    };
  });

  return {
    items,
    totalQty,
    totalActualWeightKg,
    totalVolumetricWeightKg,
    totalChargeableWeightKg,
    totalCbm,
    max1DimCm,
    max3DimsCm,
    largestItemDimsCm,
    hasHeavySingleItem,
    requiresTwoKtv: hasHeavySingleItem || totalActualWeightKg >= 25,
    totalGoodsValue,
    totalInstallFee,
    totalCustomerShipFee: perItemCustomerShipTotal + perOrderCustomerShipMax,
    hasPerOrderShipRule,
    highValueSagawaNotice: totalGoodsValue > 20_000_000,
  };
}

export interface KmTier {
  upToKm: number | null; // null = infinity
  flat?: number; // base flat fee for first tier (e.g. 0..2km)
  perKm?: number; // rate per additional km inside this band
}

export type VehicleCategory = 'BIKE' | 'VAN' | 'TRUCK';
export type CarrierBrand = 'Ahamove' | 'Xanh SM' | 'Sagawa' | '247 Express' | 'Toàn Nhất Logistics';

export interface VehicleTariff {
  id: string;
  carrier: 'Ahamove' | 'Xanh SM';
  name: string;
  category: VehicleCategory;
  maxWeightKg: number;
  maxCbm: number;
  bayDimsCm: [number, number, number]; // [L, W, H] sorted descending
  maxEdgeCm?: number; // optional strict edge check (motorbikes)
  maxSum3EdgesCm?: number; // optional L+W+H limit (motorbikes)
  rushHourBanned: boolean;
  isExcelBaseline?: boolean;
  allowMultiVehicle?: boolean;
  loadingHelperFee: number;
  note: string;
  kmTiers: KmTier[];
  bulkyBikeSurchargeMode?: 'AHAMOVE_EXCEL' | 'XSM_FLAT';
}

export interface ExpressZoneTariff {
  upTo1_5: number;
  upTo3: number;
  step0_5: number;
}

export interface SagawaZoneTariff {
  upTo2Kg: number;
  perKg2To30: number;
  perKgOver30: number;
}

export interface FreightZoneTariff {
  perCbm: number;
  pickupFlat: number;
  minCbm: number;
}

export interface ShippingConfig {
  vehicles: VehicleTariff[];
  expressRates: Record<DeliveryZone, ExpressZoneTariff>;
  sagawaRates: Record<DeliveryZone, SagawaZoneTariff>;
  freightRates: {
    INTRA_REGIONAL: FreightZoneTariff;
    SUB_REGIONAL: FreightZoneTariff;
    CROSS_REGIONAL: FreightZoneTariff;
  };
  customerProductFees: CustomerProductFeeRule[];
  orderValuePolicy: OrderValueFeePolicy;
}

export const DEFAULT_CUSTOMER_PRODUCT_FEES: CustomerProductFeeRule[] = [
  // Chair
  { id: 'chair_raima', category: 'Chair', label: 'RAIMA CHAIR', matchPatterns: ['raima'], shipFee: 100000, installFee: 50000, scope: 'PER_ITEM' },
  { id: 'chair_sunim', category: 'Chair', label: 'SUNIM CHAIR', matchPatterns: ['sunim'], shipFee: 100000, installFee: 50000, scope: 'PER_ITEM' },
  { id: 'chair_welin', category: 'Chair', label: 'WELIN CHAIR', matchPatterns: ['welin chair', 'ghế welin'], shipFee: 100000, installFee: 50000, scope: 'PER_ITEM' },
  { id: 'chair_noma', category: 'Chair', label: 'NOMA CHAIR', matchPatterns: ['noma chair', 'ghế noma'], shipFee: 100000, installFee: 50000, scope: 'PER_ITEM', note: 'Update 5/8/2026' },
  // Dining table
  { id: 'table_stillie', category: 'Dining table', label: 'STILLIE TABLE', matchPatterns: ['stillie'], shipFee: 250000, installFee: 100000, scope: 'PER_ITEM' },
  { id: 'table_welin', category: 'Dining table', label: 'WELIN TABLE', matchPatterns: ['welin table', 'bàn welin'], shipFee: 250000, installFee: 100000, scope: 'PER_ITEM' },
  { id: 'table_noma_dining', category: 'Dining table', label: 'NOMA LAZY SUSAN DINING TABLE', matchPatterns: ['noma lazy susan', 'bàn ăn tròn xoay noma'], shipFee: 250000, installFee: 100000, scope: 'PER_ITEM', note: 'Update 5/8/2026' },
  // Desk
  { id: 'desk_jomo', category: 'Desk', label: 'JOMO DESK', matchPatterns: ['jomo'], shipFee: 150000, installFee: 100000, scope: 'PER_ITEM', note: 'Update 5/8/2026' },
  { id: 'desk_orini', category: 'Desk', label: 'ORINI DESK', matchPatterns: ['orini'], shipFee: 150000, installFee: 100000, scope: 'PER_ITEM', note: 'Update 5/8/2026' },
  // Shelves
  { id: 'shelf_keepsake_2', category: 'Shelves', label: 'KEEPSAKE SHELVE 2', matchPatterns: ['keepsake shelf 2', 'keepsake shelve 2', 'kệ keepsake 2'], shipFee: 150000, installFee: 100000, scope: 'PER_ITEM' },
  { id: 'shelf_keepsake_3', category: 'Shelves', label: 'KEEPSAKE SHELVE 3', matchPatterns: ['keepsake shelf 3', 'keepsake shelve 3', 'kệ keepsake 3'], shipFee: 150000, installFee: 100000, scope: 'PER_ITEM' },
  { id: 'shelf_keepsake_5', category: 'Shelves', label: 'KEEPSAKE SHELVE 5', matchPatterns: ['keepsake shelf 5', 'keepsake shelve 5', 'kệ keepsake 5'], shipFee: 200000, installFee: 100000, scope: 'PER_ITEM' },
  { id: 'shelf_welin_3', category: 'Shelves', label: 'WELIN SHELVE 3', matchPatterns: ['welin shelf 3', 'welin shelve 3', 'kệ welin 3'], shipFee: 150000, installFee: 100000, scope: 'PER_ITEM' },
  { id: 'shelf_welin_5', category: 'Shelves', label: 'WELIN SHELVE 5', matchPatterns: ['welin shelf 5', 'welin shelve 5', 'kệ welin 5'], shipFee: 200000, installFee: 100000, scope: 'PER_ITEM' },
  { id: 'shelf_claro', category: 'Shelves', label: 'CLARO SHELF', matchPatterns: ['claro'], shipFee: 150000, installFee: 100000, scope: 'PER_ITEM', note: 'Update 5/8/2026' },
  { id: 'shelf_stelo', category: 'Shelves', label: 'STELO SIDE TABLE / SHELF', matchPatterns: ['stelo'], shipFee: 150000, installFee: 100000, scope: 'PER_ITEM', note: 'Update 5/8/2026' },
  // Sofa seats
  { id: 'sofa_lilow', category: 'Sofa seats', label: 'LILOW SOFA', matchPatterns: ['lilow sofa', 'sofa lilow'], shipFee: 500000, installFee: 100000, scope: 'PER_ITEM' },
  { id: 'sofa_murest', category: 'Sofa seats', label: 'MUREST SOFA', matchPatterns: ['murest sofa', 'sofa murest'], shipFee: 500000, installFee: 100000, scope: 'PER_ITEM' },
  { id: 'sofa_nelia', category: 'Sofa seats', label: 'NELIA SOFA', matchPatterns: ['nelia sofa', 'sofa nelia', 'sofanelia'], shipFee: 500000, installFee: 100000, scope: 'PER_ITEM' },
  // Sofa table
  { id: 'table_cherish', category: 'Sofa table', label: 'CHERISH TABLE', matchPatterns: ['cherish'], shipFee: 150000, installFee: 100000, scope: 'PER_ITEM' },
  { id: 'table_pourin', category: 'Sofa table', label: 'POURIN TABLE', matchPatterns: ['pourin round table', 'pourin table', 'bàn tròn pourin'], shipFee: 150000, installFee: 100000, scope: 'PER_ITEM' },
  // Stool
  { id: 'stool_pourin', category: 'Stool', label: 'POURIN STOOL', matchPatterns: ['pourin stool', 'đôn pourin'], shipFee: 100000, installFee: 50000, scope: 'PER_ITEM' },
  // Wall shelf
  { id: 'wall_nolyn', category: 'Wall shelf', label: 'KỆ TREO NOLYN', matchPatterns: ['nolyn'], shipFee: 35000, installFee: 50000, scope: 'PER_ITEM' },
  { id: 'wall_keepsake_1', category: 'Wall shelf', label: 'KEEPSAKE SHELVE 1', matchPatterns: ['keepsake shelf 1', 'keepsake shelve 1', 'kệ keepsake 1'], shipFee: 100000, installFee: 50000, scope: 'PER_ITEM' },
  // Ottoman
  { id: 'ottoman_brezee', category: 'Ottoman', label: 'BREZEE OTTOMAN', matchPatterns: ['brezee'], shipFee: 100000, installFee: 0, scope: 'PER_ITEM' },
  { id: 'ottoman_lilow', category: 'Ottoman', label: 'LILOW OTTOMAN', matchPatterns: ['lilow ottoman', 'đôn lilow'], shipFee: 100000, installFee: 50000, scope: 'PER_ITEM' },
  { id: 'ottoman_murest', category: 'Ottoman', label: 'MUREST OTTOMAN', matchPatterns: ['murest ottoman', 'đôn murest'], shipFee: 100000, installFee: 50000, scope: 'PER_ITEM' },
  // Armchair
  { id: 'armchair_lilow', category: 'Armchair', label: 'LILOW ARMCHAIR', matchPatterns: ['lilow armchair', 'ghế bành lilow'], shipFee: 300000, installFee: 100000, scope: 'PER_ITEM' },
  { id: 'armchair_murest', category: 'Armchair', label: 'MUREST ARMCHAIR', matchPatterns: ['murest armchair', 'ghế bành murest'], shipFee: 300000, installFee: 100000, scope: 'PER_ITEM' },
  // Mirrors
  { id: 'mirror_bethere', category: 'Full Body Mirror', label: 'BE THERE MIRROR', matchPatterns: ['be-there', 'be there'], shipFee: 100000, installFee: 100000, scope: 'PER_ITEM' },
  { id: 'mirror_cherin', category: 'Half Body Mirror', label: 'CHERIN MIRROR', matchPatterns: ['cherin'], shipFee: 100000, installFee: 100000, scope: 'PER_ITEM' },
  { id: 'mirror_deary', category: 'Half Body Mirror', label: 'DEARY MIRROR', matchPatterns: ['deary mirror', 'gương deary'], excludePatterns: ['card', 'thiệp'], shipFee: 100000, installFee: 100000, scope: 'PER_ITEM' },
  { id: 'mirror_whassup', category: 'Half Body Mirror', label: 'WHASSUP MIRROR', matchPatterns: ['whassup'], shipFee: 100000, installFee: 100000, scope: 'PER_ITEM' },
  { id: 'mirror_wonder', category: 'Half Body Mirror', label: 'WONDER MIRROR', matchPatterns: ['wonder mirror', 'gương wonder'], shipFee: 100000, installFee: 100000, scope: 'PER_ITEM' },
  // Utility Items (Per Order)
  { id: 'util_always_on', category: 'Utility Items', label: 'ALWAYS-ON TISSUE BOX', matchPatterns: ['always-on', 'always on'], shipFee: 40000, installFee: 0, scope: 'PER_ORDER' },
  { id: 'util_five_day', category: 'Utility Items', label: 'FIVE-DAY WALL HOOK', matchPatterns: ['five-day'], shipFee: 40000, installFee: 0, scope: 'PER_ORDER' },
  { id: 'util_little_wish', category: 'Utility Items', label: 'HŨ TĂM LITTLE-WISH', matchPatterns: ['little-wish', 'hũ tăm'], shipFee: 40000, installFee: 0, scope: 'PER_ORDER' },
  { id: 'util_in_reach', category: 'Utility Items', label: 'IN-REACH TRAY', matchPatterns: ['in-reach'], shipFee: 40000, installFee: 0, scope: 'PER_ORDER' },
  { id: 'util_maybe_one', category: 'Utility Items', label: 'MAYBE-ONE WALL TRAY', matchPatterns: ['maybe-one'], shipFee: 40000, installFee: 0, scope: 'PER_ORDER' },
  { id: 'util_one_day', category: 'Utility Items', label: 'ONE-DAY WALL HOOK', matchPatterns: ['one-day'], shipFee: 40000, installFee: 0, scope: 'PER_ORDER' },
  // Home Textile (Per Order)
  { id: 'textile_cushion_inner', category: 'Home Textile', label: 'CUSHION INNER', matchPatterns: ['cushion inner', 'ruột gối'], shipFee: 40000, installFee: 0, scope: 'PER_ORDER' },
  { id: 'textile_dozy_cover', category: 'Home Textile', label: 'DOZY CUSHION COVER', matchPatterns: ['dozy cushion', 'vỏ gối trang trí dozy'], shipFee: 40000, installFee: 0, scope: 'PER_ORDER' },
  { id: 'textile_allin', category: 'Home Textile', label: 'ALLIN MULTI-PURPOSE BAG', matchPatterns: ['allin'], shipFee: 20000, installFee: 0, scope: 'PER_ORDER', note: 'Update 5/8/2026' },
  { id: 'textile_nuggi', category: 'Home Textile', label: 'NUGGI FLOOR CUSHION', matchPatterns: ['nuggi'], shipFee: 30000, installFee: 0, scope: 'PER_ORDER', note: 'Update 5/8/2026' },
  // Lighting
  { id: 'lamp_elia', category: 'Floor Lamp', label: 'ELIA LAMP', matchPatterns: ['elia lamp', 'đèn elia'], excludePatterns: ['empty box', 'hộp đèn', 'nelia'], shipFee: 200000, installFee: 0, scope: 'PER_ITEM' },
  { id: 'lamp_livia', category: 'Floor Lamp', label: 'LIVIA LAMP', matchPatterns: ['livia lamp', 'đèn livia'], excludePatterns: ['empty box', 'hộp đèn'], shipFee: 200000, installFee: 0, scope: 'PER_ITEM' },
  { id: 'lamp_solace', category: 'Floor Lamp', label: 'SOLACE LAMP', matchPatterns: ['solace lamp', 'đèn solace'], excludePatterns: ['empty box', 'hộp đèn'], shipFee: 200000, installFee: 0, scope: 'PER_ITEM' },
  { id: 'lamp_lumee', category: 'Table Lamp', label: 'LUMEE LAMP', matchPatterns: ['lumee lamp', 'đèn lumee'], excludePatterns: ['empty box', 'hộp đèn'], shipFee: 150000, installFee: 0, scope: 'PER_ITEM' },
];

export const DEFAULT_ORDER_VALUE_POLICY: OrderValueFeePolicy = {
  hcmFreeMinVnd: 50_000_000,
  hcmTier30To50FeeVnd: 800_000,
  hcmTier20To30FeeVnd: 500_000,
  updatedLabel: 'Update 5/8/2026',
};

export const DEFAULT_SHIPPING_CONFIG: ShippingConfig = {
  vehicles: [
    {
      id: 'xsm_bike_2h',
      carrier: 'Xanh SM',
      name: 'Xanh SM Express Giao 2H',
      category: 'BIKE',
      maxWeightKg: 30,
      maxCbm: 0.12,
      bayDimsCm: [50, 50, 40],
      maxEdgeCm: 50,
      maxSum3EdgesCm: 140,
      rushHourBanned: false,
      allowMultiVehicle: false,
      loadingHelperFee: 0,
      note: 'Xe máy điện giao trong 2 giờ — Tiết kiệm cho hàng nhỏ gọn nội thành.',
      kmTiers: [
        { upToKm: 4, flat: 20000 },
        { upToKm: null, perKm: 4300 },
      ],
    },
    {
      id: 'xsm_bike_1h',
      carrier: 'Xanh SM',
      name: 'Xanh SM Express Siêu Tốc 1H',
      category: 'BIKE',
      maxWeightKg: 30,
      maxCbm: 0.12,
      bayDimsCm: [50, 50, 40],
      maxEdgeCm: 50,
      maxSum3EdgesCm: 140,
      rushHourBanned: false,
      allowMultiVehicle: false,
      loadingHelperFee: 0,
      note: 'Xe máy điện giao nhanh hỏa tốc 1 giờ.',
      kmTiers: [
        { upToKm: 2, flat: 15000 },
        { upToKm: null, perKm: 5700 },
      ],
    },
    {
      id: 'xsm_bike_bulky',
      carrier: 'Xanh SM',
      name: 'Xanh SM Express Hàng Cồng Kềnh',
      category: 'BIKE',
      maxWeightKg: 50,
      maxCbm: 0.25,
      bayDimsCm: [70, 60, 60],
      maxEdgeCm: 70,
      maxSum3EdgesCm: 190,
      rushHourBanned: false,
      allowMultiVehicle: false,
      loadingHelperFee: 0,
      note: 'Xe máy điện chở hàng vừa (≤ 50 kg, ≤ 70×60×60 cm), đã gồm phụ phí cồng kềnh +15k.',
      kmTiers: [
        { upToKm: 2, flat: 30000 },
        { upToKm: null, perKm: 5700 },
      ],
      bulkyBikeSurchargeMode: 'XSM_FLAT',
    },
    {
      id: 'aha_bike_4h',
      carrier: 'Ahamove',
      name: 'Ahamove Xe Máy 4H Tiết Kiệm',
      category: 'BIKE',
      maxWeightKg: 30,
      maxCbm: 0.12,
      bayDimsCm: [50, 50, 40],
      maxEdgeCm: 50,
      maxSum3EdgesCm: 140,
      rushHourBanned: false,
      allowMultiVehicle: false,
      loadingHelperFee: 0,
      note: 'Gói giao ghép 4H giá rẻ (0–10 km đồng giá 24.000đ).',
      kmTiers: [
        { upToKm: 10, flat: 24000 },
        { upToKm: null, perKm: 4000 },
      ],
    },
    {
      id: 'aha_bike_express',
      carrier: 'Ahamove',
      name: 'Ahamove Xe Máy Siêu Tốc / Cồng Kềnh',
      category: 'BIKE',
      maxWeightKg: 80,
      maxCbm: 0.35,
      bayDimsCm: [90, 80, 60],
      maxEdgeCm: 90,
      maxSum3EdgesCm: 250,
      rushHourBanned: false,
      allowMultiVehicle: false,
      loadingHelperFee: 0,
      note: 'Hỗ trợ tới 80 kg / 1 cạnh ≤ 90 cm / tổng 3 cạnh ≤ 250 cm (tự động cộng phụ phí cồng kềnh +10k/+20k/+40k).',
      kmTiers: [
        { upToKm: 2, flat: 15700 },
        { upToKm: null, perKm: 5400 },
      ],
      bulkyBikeSurchargeMode: 'AHAMOVE_EXCEL',
    },
    {
      id: 'xsm_van',
      carrier: 'Xanh SM',
      name: 'Xanh SM Van (VinFast EC Van • 24/7)',
      category: 'VAN',
      maxWeightKg: 600,
      maxCbm: 2.4,
      bayDimsCm: [160, 130, 125],
      rushHourBanned: false,
      allowMultiVehicle: true,
      loadingHelperFee: 70000,
      note: 'Xe Van điện chạy nội đô 24/7 không cấm tải — tiết kiệm ~25–30% so với Van 1000kg cho hàng ≤ 160 cm.',
      kmTiers: [
        { upToKm: 2, flat: 110000 },
        { upToKm: 10, perKm: 11000 },
        { upToKm: null, perKm: 9000 },
      ],
    },
    {
      id: 'aha_van_500',
      carrier: 'Ahamove',
      name: 'Ahamove Xe Van 500kg (Chạy 24/7)',
      category: 'VAN',
      maxWeightKg: 500,
      maxCbm: 2.2,
      bayDimsCm: [170, 120, 120],
      rushHourBanned: false,
      allowMultiVehicle: true,
      loadingHelperFee: 70000,
      note: 'Vào nội đô TP.HCM 24/7 không cấm giờ cao điểm; phù hợp gương/đèn dài ≤ 170 cm.',
      kmTiers: [
        { upToKm: 2, flat: 118000 },
        { upToKm: 10, perKm: 10000 },
        { upToKm: 15, perKm: 9000 },
        { upToKm: null, perKm: 7500 },
      ],
    },
    {
      id: 'aha_truck_500',
      carrier: 'Ahamove',
      name: 'Ahamove Xe Tải 500kg',
      category: 'TRUCK',
      maxWeightKg: 500,
      maxCbm: 3.5,
      bayDimsCm: [200, 140, 140],
      rushHourBanned: true,
      allowMultiVehicle: true,
      loadingHelperFee: 80000,
      note: 'Thùng rộng 200 cm chở được bàn/sofa 1M8 nhưng CẤM TẢI TP.HCM 06h–09h & 16h–20h.',
      kmTiers: [
        { upToKm: 2, flat: 118000 },
        { upToKm: 10, perKm: 10500 },
        { upToKm: 15, perKm: 9000 },
        { upToKm: null, perKm: 7500 },
      ],
    },
    {
      id: 'aha_van_1000',
      carrier: 'Ahamove',
      name: 'Ahamove Xe Van 1000kg (Chạy 24/7)',
      category: 'VAN',
      maxWeightKg: 1000,
      maxCbm: 4.5,
      bayDimsCm: [230, 170, 150],
      rushHourBanned: false,
      isExcelBaseline: false,
      allowMultiVehicle: true,
      loadingHelperFee: 100000,
      note: 'Xe Van 1000kg (162k / 2km đầu) — Chạy 24/7, chứa được bàn/sofa ≤ 230 cm.',
      kmTiers: [
        { upToKm: 2, flat: 162000 },
        { upToKm: 10, perKm: 15218 },
        { upToKm: 15, perKm: 12764 },
        { upToKm: 30, perKm: 10800 },
        { upToKm: null, perKm: 8100 },
      ],
    },
    {
      id: 'aha_truck_1000',
      carrier: 'Ahamove',
      name: 'Ahamove Xe Tải 1000kg',
      category: 'TRUCK',
      maxWeightKg: 1000,
      maxCbm: 7.0,
      bayDimsCm: [300, 160, 170],
      rushHourBanned: true,
      allowMultiVehicle: true,
      loadingHelperFee: 120000,
      note: 'Thùng dài 300 cm (chở nhiều sofa/tủ lớn), CẤM TẢI TP.HCM 06h–09h & 16h–20h.',
      kmTiers: [
        { upToKm: 2, flat: 175000 },
        { upToKm: 10, perKm: 15500 },
        { upToKm: 15, perKm: 13000 },
        { upToKm: 30, perKm: 11000 },
        { upToKm: null, perKm: 8500 },
      ],
    },
    {
      id: 'aha_truck_1500',
      carrier: 'Ahamove',
      name: 'Ahamove Xe Tải 1500kg',
      category: 'TRUCK',
      maxWeightKg: 1500,
      maxCbm: 8.0,
      bayDimsCm: [320, 160, 170],
      rushHourBanned: true,
      allowMultiVehicle: true,
      loadingHelperFee: 150000,
      note: 'Đơn nhiều kiện lớn hoặc công trình, CẤM TẢI TP.HCM 06h–09h & 16h–20h.',
      kmTiers: [
        { upToKm: 2, flat: 215000 },
        { upToKm: 10, perKm: 17500 },
        { upToKm: 15, perKm: 15000 },
        { upToKm: 30, perKm: 12500 },
        { upToKm: null, perKm: 9500 },
      ],
    },
    {
      id: 'aha_truck_2000',
      carrier: 'Ahamove',
      name: 'Ahamove Xe Tải 2000kg',
      category: 'TRUCK',
      maxWeightKg: 2000,
      maxCbm: 10.5,
      bayDimsCm: [380, 175, 175],
      rushHourBanned: true,
      allowMultiVehicle: true,
      loadingHelperFee: 180000,
      note: 'Xe tải lớn chở trọn gói nội thất dự án, CẤM TẢI TP.HCM 06h–09h & 16h–20h.',
      kmTiers: [
        { upToKm: 2, flat: 245500 },
        { upToKm: 10, perKm: 19500 },
        { upToKm: 15, perKm: 16500 },
        { upToKm: 30, perKm: 14000 },
        { upToKm: null, perKm: 11000 },
      ],
    },
  ],
  expressRates: {
    HCM: { upTo1_5: 22000, upTo3: 30000, step0_5: 3600 },
    INTRA_REGIONAL: { upTo1_5: 30000, upTo3: 50000, step0_5: 6000 },
    SUB_REGIONAL: { upTo1_5: 40000, upTo3: 70000, step0_5: 9600 },
    CROSS_REGIONAL: { upTo1_5: 50000, upTo3: 80000, step0_5: 10800 },
  },
  sagawaRates: {
    HCM: { upTo2Kg: 35000, perKg2To30: 5500, perKgOver30: 4200 },
    INTRA_REGIONAL: { upTo2Kg: 48000, perKg2To30: 8500, perKgOver30: 6500 },
    SUB_REGIONAL: { upTo2Kg: 60000, perKg2To30: 11200, perKgOver30: 8200 },
    CROSS_REGIONAL: { upTo2Kg: 73000, perKg2To30: 13468, perKgOver30: 9800 },
  },
  freightRates: {
    INTRA_REGIONAL: { perCbm: 500000, pickupFlat: 500000, minCbm: 1.0 },
    SUB_REGIONAL: { perCbm: 650000, pickupFlat: 550000, minCbm: 1.0 },
    CROSS_REGIONAL: { perCbm: 800000, pickupFlat: 550000, minCbm: 1.0 },
  },
  customerProductFees: DEFAULT_CUSTOMER_PRODUCT_FEES,
  orderValuePolicy: DEFAULT_ORDER_VALUE_POLICY,
};

export function mergeShippingConfig(override?: Partial<ShippingConfig> | null): ShippingConfig {
  if (!override || typeof override !== 'object') return DEFAULT_SHIPPING_CONFIG;
  const overrideMap = new Map<string, Partial<VehicleTariff>>();
  if (Array.isArray(override.vehicles)) {
    for (const v of override.vehicles) {
      if (v && v.id) overrideMap.set(v.id, v);
    }
  }
  const feeOverrideMap = new Map<string, Partial<CustomerProductFeeRule>>();
  if (Array.isArray(override.customerProductFees)) {
    for (const r of override.customerProductFees) {
      if (r && r.id) feeOverrideMap.set(r.id, r);
    }
  }
  return {
    vehicles: DEFAULT_SHIPPING_CONFIG.vehicles.map(base => {
      const ov = overrideMap.get(base.id);
      if (!ov) return base;
      const cleanedName = typeof ov.name === 'string'
        ? ov.name.replace(/\s*\[Chuẩn Excel\s*•\s*24\/7\]/gi, ' (Chạy 24/7)').replace(/\s*\[Chuẩn Excel\]/gi, '')
        : base.name;
      return {
        ...base,
        ...ov,
        name: cleanedName || base.name,
        bayDimsCm: Array.isArray(ov.bayDimsCm) && ov.bayDimsCm.length === 3 ? ov.bayDimsCm : base.bayDimsCm,
        kmTiers: Array.isArray(ov.kmTiers) && ov.kmTiers.length > 0 ? ov.kmTiers : base.kmTiers,
      };
    }),
    expressRates: {
      HCM: { ...DEFAULT_SHIPPING_CONFIG.expressRates.HCM, ...(override.expressRates?.HCM || {}) },
      INTRA_REGIONAL: { ...DEFAULT_SHIPPING_CONFIG.expressRates.INTRA_REGIONAL, ...(override.expressRates?.INTRA_REGIONAL || {}) },
      SUB_REGIONAL: { ...DEFAULT_SHIPPING_CONFIG.expressRates.SUB_REGIONAL, ...(override.expressRates?.SUB_REGIONAL || {}) },
      CROSS_REGIONAL: { ...DEFAULT_SHIPPING_CONFIG.expressRates.CROSS_REGIONAL, ...(override.expressRates?.CROSS_REGIONAL || {}) },
    },
    sagawaRates: {
      HCM: { ...DEFAULT_SHIPPING_CONFIG.sagawaRates.HCM, ...(override.sagawaRates?.HCM || {}) },
      INTRA_REGIONAL: { ...DEFAULT_SHIPPING_CONFIG.sagawaRates.INTRA_REGIONAL, ...(override.sagawaRates?.INTRA_REGIONAL || {}) },
      SUB_REGIONAL: { ...DEFAULT_SHIPPING_CONFIG.sagawaRates.SUB_REGIONAL, ...(override.sagawaRates?.SUB_REGIONAL || {}) },
      CROSS_REGIONAL: { ...DEFAULT_SHIPPING_CONFIG.sagawaRates.CROSS_REGIONAL, ...(override.sagawaRates?.CROSS_REGIONAL || {}) },
    },
    freightRates: {
      INTRA_REGIONAL: { ...DEFAULT_SHIPPING_CONFIG.freightRates.INTRA_REGIONAL, ...(override.freightRates?.INTRA_REGIONAL || {}) },
      SUB_REGIONAL: { ...DEFAULT_SHIPPING_CONFIG.freightRates.SUB_REGIONAL, ...(override.freightRates?.SUB_REGIONAL || {}) },
      CROSS_REGIONAL: { ...DEFAULT_SHIPPING_CONFIG.freightRates.CROSS_REGIONAL, ...(override.freightRates?.CROSS_REGIONAL || {}) },
    },
    customerProductFees: DEFAULT_CUSTOMER_PRODUCT_FEES.map(base => {
      const ov = feeOverrideMap.get(base.id);
      if (!ov) return base;
      return {
        ...base,
        shipFee: ov.shipFee !== undefined ? Math.max(0, Number(ov.shipFee) || 0) : base.shipFee,
        installFee: ov.installFee !== undefined ? Math.max(0, Number(ov.installFee) || 0) : base.installFee,
        scope: ov.scope === 'PER_ORDER' || ov.scope === 'PER_ITEM' ? ov.scope : base.scope,
      };
    }),
    orderValuePolicy: {
      ...DEFAULT_ORDER_VALUE_POLICY,
      ...(override.orderValuePolicy || {}),
    },
  };
}

export function resolveCustomerProductFee(
  nameVn?: string,
  nameEn?: string,
  config: ShippingConfig = DEFAULT_SHIPPING_CONFIG
): CustomerProductFeeRule | null {
  const haystack = `${nameVn || ''} ${nameEn || ''}`.toLowerCase().replace(/\s+/g, ' ').trim();
  if (!haystack) return null;
  const rules = config.customerProductFees || DEFAULT_CUSTOMER_PRODUCT_FEES;
  for (const rule of rules) {
    if (rule.excludePatterns?.some(ex => haystack.includes(ex.toLowerCase()))) continue;
    if (rule.matchPatterns.some(pat => haystack.includes(pat.toLowerCase()))) {
      return rule;
    }
  }
  return null;
}

export interface OrderValuePolicyEvaluation {
  isHcm: boolean;
  tierLabel: string;
  shipPolicyText: string;
  installPolicyText: string;
  installSupported: boolean;
  recommendedCustomerShipFee: number | null;
}

export function evaluateOrderValuePolicy(
  zone: DeliveryZone,
  orderValueVnd: number,
  basicCustomerShipFee: number,
  totalInstallFee: number,
  policy: OrderValueFeePolicy = DEFAULT_ORDER_VALUE_POLICY,
  lang: 'vi' | 'en' = 'vi'
): OrderValuePolicyEvaluation {
  const isEn = lang === 'en';
  const val = Math.max(0, Number(orderValueVnd) || 0);
  if (zone !== 'HCM') {
    return {
      isHcm: false,
      tierLabel: isEn ? 'Other Regions (Outside HCMC)' : 'Khu vực khác',
      shipPolicyText: isEn ? 'Staff contacts customer to quote shipping fee' : 'Nhân viên liên hệ báo phí',
      installPolicyText: isEn ? 'Installation not supported' : 'Không hỗ trợ lắp đặt',
      installSupported: false,
      recommendedCustomerShipFee: null,
    };
  }
  const installText = totalInstallFee > 0
    ? (isEn
        ? `Per product rate: ${Math.round(totalInstallFee).toLocaleString('en-US')} VND (staff confirms)`
        : `Theo biểu phí cơ bản: ${Math.round(totalInstallFee).toLocaleString('vi-VN')} đ (NV liên hệ báo phí)`)
    : (isEn ? 'Per basic tariff, staff confirms fee' : 'Theo biểu phí cơ bản, nhân viên liên hệ báo phí');

  if (val >= policy.hcmFreeMinVnd) {
    return {
      isHcm: true,
      tierLabel: isEn ? 'HCMC (Old) · Order ≥ 50M' : 'Hồ Chí Minh (cũ) · Đơn từ 50 tr',
      shipPolicyText: isEn ? 'Free Shipping (0 VND)' : 'Miễn phí (0 đ)',
      installPolicyText: installText,
      installSupported: true,
      recommendedCustomerShipFee: 0,
    };
  }
  if (val >= 30_000_000) {
    return {
      isHcm: true,
      tierLabel: isEn ? 'HCMC (Old) · 30M – <50M' : 'Hồ Chí Minh (cũ) · Từ 30 tr – dưới 50 tr',
      shipPolicyText: isEn ? `${policy.hcmTier30To50FeeVnd.toLocaleString('en-US')} VND` : `${policy.hcmTier30To50FeeVnd.toLocaleString('vi-VN')} đ`,
      installPolicyText: installText,
      installSupported: true,
      recommendedCustomerShipFee: policy.hcmTier30To50FeeVnd,
    };
  }
  if (val >= 20_000_000) {
    return {
      isHcm: true,
      tierLabel: isEn ? 'HCMC (Old) · 20M – <30M' : 'Hồ Chí Minh (cũ) · Từ 20 tr – dưới 30 tr',
      shipPolicyText: isEn ? `${policy.hcmTier20To30FeeVnd.toLocaleString('en-US')} VND` : `${policy.hcmTier20To30FeeVnd.toLocaleString('vi-VN')} đ`,
      installPolicyText: installText,
      installSupported: true,
      recommendedCustomerShipFee: policy.hcmTier20To30FeeVnd,
    };
  }
  return {
    isHcm: true,
    tierLabel: isEn ? 'HCMC (Old) · Under 20M' : 'Hồ Chí Minh (cũ) · Dưới 20 tr',
    shipPolicyText: basicCustomerShipFee > 0
      ? (isEn
          ? `Per basic tariff: ${Math.round(basicCustomerShipFee).toLocaleString('en-US')} VND (staff confirms)`
          : `Theo biểu phí cơ bản: ${Math.round(basicCustomerShipFee).toLocaleString('vi-VN')} đ (NV liên hệ báo phí)`)
      : (isEn ? 'Per basic tariff, staff confirms fee' : 'Theo biểu phí cơ bản, nhân viên liên hệ báo phí'),
    installPolicyText: installText,
    installSupported: true,
    recommendedCustomerShipFee: basicCustomerShipFee > 0 ? basicCustomerShipFee : null,
  };
}

export function calcTieredKmCost(km: number, tiers: KmTier[]): number {
  if (km <= 0 || !tiers.length) return 0;
  let total = 0;
  let prevEdge = 0;
  for (const tier of tiers) {
    const edge = tier.upToKm === null ? Infinity : tier.upToKm;
    if (tier.flat !== undefined) {
      if (km > prevEdge) {
        total += tier.flat;
      }
      if (km <= edge) break;
      prevEdge = edge;
    } else if (tier.perKm !== undefined) {
      if (km <= prevEdge) break;
      const bandKm = Math.min(km, edge) - prevEdge;
      if (bandKm > 0) total += bandKm * tier.perKm;
      if (km <= edge) break;
      prevEdge = edge;
    }
  }
  return Math.round(total);
}

export function fitsCargoBay(itemSortedDims: [number, number, number], baySortedDims: [number, number, number]): boolean {
  const [iL, iW, iH] = [...itemSortedDims].sort((a, b) => b - a);
  const [bL, bW, bH] = [...baySortedDims].sort((a, b) => b - a);
  return iL <= bL && iW <= bW && iH <= bH;
}

export type RoundingMode = 'NONE' | 'ROUND_1000' | 'ROUND_10000';

export function applyRounding(amount: number, mode: RoundingMode): number {
  if (amount <= 0) return 0;
  if (mode === 'ROUND_1000') return Math.ceil(amount / 1000) * 1000;
  if (mode === 'ROUND_10000') return Math.ceil(amount / 10000) * 10000;
  return Math.round(amount);
}

export interface EvaluatedShippingOption {
  id: string;
  carrier: CarrierBrand;
  serviceType: 'BIKE' | 'VAN' | 'TRUCK' | 'SAGAWA' | 'EXPRESS' | 'FREIGHT';
  name: string;
  dispatchCarrierValue: string; // maps to benom Orders CARRIER_OPTIONS
  eligible: boolean;
  rejectionReason: string;
  warnings: string[];
  highlightBadge?: string;
  vehicleCount: number;
  maxWeightKg: number;
  maxCbm: number;
  bayLabel: string;
  rushHourBanned: boolean;
  isExcelBaseline: boolean;
  baseFreightCost: number;
  bulkySurcharge: number;
  loadingHelperFee: number;
  shippingCost: number;
  breakdownText: string;
  savingsVsBaseline: number;
  savingsPctVsBaseline: number;
  note: string;
  isRecommended?: boolean;
}

export interface EvaluateShippingInput {
  items: QuoteItemInput[];
  pickupWarehouse: string;
  province: string;
  distanceKm: number;
  rushHourRestricted: boolean;
  includeLoadingHelper: boolean;
  rounding: RoundingMode;
}

export interface ShippingEvaluationResult {
  zone: DeliveryZone;
  summary: CartMetricsSummary;
  baselineCost: number;
  baselineLabel: string;
  eligibleOptions: EvaluatedShippingOption[];
  ineligibleOptions: EvaluatedShippingOption[];
  recommendedOption: EvaluatedShippingOption | null;
}

export function evaluateShippingOptions(
  input: EvaluateShippingInput,
  config: ShippingConfig = DEFAULT_SHIPPING_CONFIG,
  lang: 'vi' | 'en' = 'vi'
): ShippingEvaluationResult {
  const isEn = lang === 'en';
  const summary = computeCartMetrics(input.items);
  const zone = getZoneForProvince(input.province);
  const zoneLabel = getZoneLabel(zone, lang);
  const km = Math.max(0, Number(input.distanceKm) || 0);

  // Baseline = Excel formula (Ahamove Van 1000kg when km > 0 in HCM/INTRA_REGIONAL, else Freight/Express)
  const van1000 = config.vehicles.find(v => v.id === 'aha_van_1000') || config.vehicles[config.vehicles.length - 1];
  const vanCountForBaseline = Math.max(
    1,
    Math.ceil((summary.totalChargeableWeightKg || 0.1) / van1000.maxWeightKg),
    Math.ceil((summary.totalCbm || 0.001) / van1000.maxCbm)
  );
  const van1000BaseSingle = calcTieredKmCost(km, van1000.kmTiers);
  const van1000Helper = input.includeLoadingHelper ? van1000.loadingHelperFee * vanCountForBaseline : 0;
  const van1000Cost = km > 0 ? applyRounding(van1000BaseSingle * vanCountForBaseline + van1000Helper, input.rounding) : 0;

  const options: EvaluatedShippingOption[] = [];

  if (summary.items.length > 0) {
    // 1. Evaluate distance-based Ahamove & Xanh SM fleet
    for (const v of config.vehicles) {
      const baySorted = [...v.bayDimsCm].sort((a, b) => b - a) as [number, number, number];
      const bayLabel = `${baySorted[0]}×${baySorted[1]}×${baySorted[2]} cm`;
      let eligible = true;
      let rejectionReason = '';
      const warnings: string[] = [];

      if (zone === 'SUB_REGIONAL' || zone === 'CROSS_REGIONAL') {
        eligible = false;
        rejectionReason = isEn
          ? 'Sub-regional / Cross-regional route — use Express or Line-haul Freight.'
          : 'Tuyến cận vùng / liên vùng — dùng Chuyển phát nhanh hoặc Chành xe.';
      } else if (km <= 0) {
        eligible = false;
        rejectionReason = isEn
          ? 'Enter distance (km > 0) to calculate Ahamove / Xanh SM fare.'
          : 'Nhập số km (> 0) để tính cước Ahamove / Xanh SM.';
      } else if (zone === 'INTRA_REGIONAL' && v.category === 'BIKE' && km > 35) {
        eligible = false;
        rejectionReason = isEn
          ? `Distance ${km} km is too far for intra-regional motorbike (use Express / Van).`
          : `Quãng đường ${km} km quá xa cho xe máy nội vùng (khuyên dùng CPN / Van).`;
      }

      // Check every item's single-package fit into cargo bay
      if (eligible) {
        const oversizedItem = summary.items.find(it => {
          if (v.maxEdgeCm && it.maxDimCm > v.maxEdgeCm) return true;
          if (v.maxSum3EdgesCm && it.sum3DimsCm > v.maxSum3EdgesCm) return true;
          return !fitsCargoBay(it.sortedDimsCm, baySorted);
        });
        if (oversizedItem) {
          eligible = false;
          const ovName = isEn ? getProductName(oversizedItem.barcode, oversizedItem.product_name) : oversizedItem.product_name;
          if (v.maxEdgeCm && oversizedItem.maxDimCm > v.maxEdgeCm) {
            rejectionReason = isEn
              ? `Parcel "${ovName}" edge ${oversizedItem.maxDimCm} cm exceeds ${v.maxEdgeCm} cm limit.`
              : `Kiện "${oversizedItem.product_name}" cạnh ${oversizedItem.maxDimCm} cm vượt giới hạn ${v.maxEdgeCm} cm.`;
          } else if (v.maxSum3EdgesCm && oversizedItem.sum3DimsCm > v.maxSum3EdgesCm) {
            rejectionReason = isEn
              ? `L+W+H "${ovName}" (${oversizedItem.sum3DimsCm} cm) exceeds ${v.maxSum3EdgesCm} cm.`
              : `Tổng 3 chiều "${oversizedItem.product_name}" (${oversizedItem.sum3DimsCm} cm) vượt ${v.maxSum3EdgesCm} cm.`;
          } else {
            rejectionReason = isEn
              ? `Dimensions "${ovName}" (${oversizedItem.sortedDimsCm.join('×')} cm) exceed bay (${bayLabel}).`
              : `Kích thước "${oversizedItem.product_name}" (${oversizedItem.sortedDimsCm.join('×')} cm) vượt thùng (${bayLabel}).`;
          }
        }
      }

      let vehicleCount = 1;
      if (eligible) {
        if (!v.allowMultiVehicle) {
          if (summary.totalChargeableWeightKg > v.maxWeightKg) {
            eligible = false;
            rejectionReason = isEn
              ? `Chargeable weight ${summary.totalChargeableWeightKg.toFixed(1)} kg exceeds ${v.maxWeightKg} kg limit.`
              : `Tổng trọng lượng tính cước ${summary.totalChargeableWeightKg.toFixed(1)} kg vượt mức ${v.maxWeightKg} kg.`;
          } else if (summary.totalCbm > v.maxCbm) {
            eligible = false;
            rejectionReason = isEn
              ? `Total volume ${summary.totalCbm.toFixed(3)} m³ exceeds cargo bay (${v.maxCbm} m³).`
              : `Tổng thể tích ${summary.totalCbm.toFixed(3)} m³ vượt thùng xe (${v.maxCbm} m³).`;
          }
        } else {
          vehicleCount = Math.max(
            1,
            Math.ceil((summary.totalChargeableWeightKg || 0.1) / v.maxWeightKg),
            Math.ceil((summary.totalCbm || 0.001) / v.maxCbm)
          );
          if (vehicleCount > 1) {
            warnings.push(
              isEn
                ? `Auto-split into ${vehicleCount} trips/vehicles due to load (${v.maxWeightKg} kg / ${v.maxCbm} m³).`
                : `Tự tách ${vehicleCount} chuyến/xe do vượt tải (${v.maxWeightKg} kg / ${v.maxCbm} m³).`
            );
          }
        }
      }

      if (eligible && input.rushHourRestricted && v.rushHourBanned) {
        eligible = false;
        rejectionReason = isEn
          ? 'HCMC rush-hour truck ban (06:00–09:00 & 16:00–20:00) — choose Van / Xanh SM Van.'
          : 'Khung giờ cấm tải TP.HCM (06h–09h & 16h–20h) — chọn Xe Van / Xanh SM Van.';
      } else if (v.rushHourBanned && zone === 'HCM') {
        warnings.push(isEn ? 'Note HCMC truck curfew: 06:00–09:00 & 16:00–20:00.' : 'Lưu ý giờ cấm tải TP.HCM: 06h–09h & 16h–20h.');
      }

      // Compute cost
      const singleKmCost = km > 0 ? calcTieredKmCost(km, v.kmTiers) : 0;
      let bulkySurcharge = 0;
      if (v.bulkyBikeSurchargeMode === 'AHAMOVE_EXCEL') {
        const w = summary.totalChargeableWeightKg;
        const s3 = summary.max3DimsCm;
        const tierW = w <= 5 ? 1 : w <= 30 ? 2 : w <= 40 ? 3 : w <= 60 ? 4 : 5;
        const tierS = s3 <= 69 ? 1 : s3 <= 140 ? 2 : s3 <= 170 ? 3 : s3 <= 200 ? 4 : 5;
        const tierFinal = Math.max(tierW, tierS);
        bulkySurcharge = tierFinal === 3 ? 10000 : tierFinal === 4 ? 20000 : tierFinal >= 5 ? 40000 : 0;
      }

      const baseFreightCost = singleKmCost * vehicleCount;
      const loadingHelperFee = input.includeLoadingHelper ? v.loadingHelperFee * vehicleCount : 0;
      const rawTotal = baseFreightCost + bulkySurcharge + loadingHelperFee;
      const shippingCost = km > 0 ? applyRounding(rawTotal, input.rounding) : 0;

      const breakdownParts = [
        isEn
          ? `${km} km × ${vehicleCount} veh = ${baseFreightCost.toLocaleString('en-US')} VND`
          : `${km} km × ${vehicleCount} xe = ${baseFreightCost.toLocaleString('vi-VN')}đ`,
      ];
      if (bulkySurcharge > 0) {
        breakdownParts.push(
          isEn ? `+ Bulky ${bulkySurcharge.toLocaleString('en-US')} VND` : `+ Cồng kềnh ${bulkySurcharge.toLocaleString('vi-VN')}đ`
        );
      }
      if (loadingHelperFee > 0) {
        breakdownParts.push(
          isEn ? `+ Loading ${loadingHelperFee.toLocaleString('en-US')} VND` : `+ Bốc xếp ${loadingHelperFee.toLocaleString('vi-VN')}đ`
        );
      }

      options.push({
        id: v.id,
        carrier: v.carrier,
        serviceType: v.category,
        name: v.name,
        dispatchCarrierValue: v.carrier === 'Xanh SM' ? 'Xanh SM' : 'Ahamove',
        eligible,
        rejectionReason,
        warnings,
        vehicleCount,
        maxWeightKg: v.maxWeightKg,
        maxCbm: v.maxCbm,
        bayLabel,
        rushHourBanned: v.rushHourBanned,
        isExcelBaseline: Boolean(v.isExcelBaseline),
        baseFreightCost,
        bulkySurcharge,
        loadingHelperFee,
        shippingCost,
        breakdownText: km > 0 ? breakdownParts.join(' ') : (isEn ? 'Distance missing' : 'Chưa nhập km'),
        savingsVsBaseline: 0,
        savingsPctVsBaseline: 0,
        note: v.note,
      });
    }

    // 2. Evaluate Sagawa (Ưu tiên hàng đi tỉnh < 1 m³, tính theo Chargeable Weight)
    const sagRate = config.sagawaRates[zone];
    const w = summary.totalChargeableWeightKg;
    let sagCost = 0;
    if (w > 0) {
      if (w <= 2) sagCost = sagRate.upTo2Kg;
      else if (w <= 30) sagCost = sagRate.upTo2Kg + (w - 2) * sagRate.perKg2To30;
      else sagCost = sagRate.upTo2Kg + 28 * sagRate.perKg2To30 + (w - 30) * sagRate.perKgOver30;
    }
    const sagEligible = w > 0 && summary.max1DimCm <= 220 && summary.totalCbm <= 2.5;
    const sagRejection = w <= 0
      ? (isEn ? 'Missing weight / dimension data.' : 'Chưa có thông tin cân nặng / kích thước.')
      : summary.max1DimCm > 220
        ? (isEn
            ? `Edge ${summary.max1DimCm} cm exceeds Sagawa limit (≤ 220 cm) — use Toàn Nhất Logistics.`
            : `Kiện dài ${summary.max1DimCm} cm vượt giới hạn Sagawa (≤ 220 cm) — dùng Toàn Nhất Logistics.`)
        : (isEn
            ? `Total volume ${summary.totalCbm.toFixed(2)} m³ exceeds 2.5 m³ — switch to Toàn Nhất Logistics.`
            : `Tổng thể tích ${summary.totalCbm.toFixed(2)} m³ vượt ngưỡng 2.5 m³ — chuyển sang Toàn Nhất Logistics.`);
    const sagWarnings: string[] = [];
    if (zone !== 'HCM' && summary.totalCbm >= 1) {
      sagWarnings.push(
        isEn
          ? 'Volume ≥ 1 m³ — Toàn Nhất Logistics (Freight) is usually cheaper.'
          : 'Tổng thể tích ≥ 1 m³ — Toàn Nhất Logistics (Chành xe) thường tiết kiệm hơn.'
      );
    }
    if (summary.highValueSagawaNotice) {
      sagWarnings.push(
        isEn
          ? 'Order > 20M VND: benom SOP prefers Sagawa / cargo insurance.'
          : 'Đơn > 20 triệu đ: SOP benom ưu tiên Sagawa / bảo hiểm hàng hóa.'
      );
    }
    const sagHighlight = zone !== 'HCM' && summary.totalCbm < 1 ? (isEn ? 'Best for < 1 m³' : 'Tối ưu < 1 m³') : undefined;

    options.push({
      id: 'sagawa_express',
      carrier: 'Sagawa',
      serviceType: 'SAGAWA',
      name: isEn ? `Sagawa Road / Express (${zoneLabel})` : `Sagawa Đường Bộ / Express (${zoneLabel})`,
      dispatchCarrierValue: 'Sagawa',
      eligible: sagEligible,
      rejectionReason: sagRejection,
      warnings: sagWarnings,
      highlightBadge: sagHighlight,
      vehicleCount: 1,
      maxWeightKg: 500,
      maxCbm: 2.5,
      bayLabel: isEn ? 'Max edge ≤ 220 cm • ≤ 2.5 m³' : '1 cạnh ≤ 220 cm • ≤ 2.5 m³',
      rushHourBanned: false,
      isExcelBaseline: false,
      baseFreightCost: Math.round(sagCost),
      bulkySurcharge: 0,
      loadingHelperFee: 0,
      shippingCost: applyRounding(sagCost, input.rounding),
      breakdownText: isEn
        ? `Chargeable ${w.toFixed(2)} kg • ${summary.totalCbm.toFixed(3)} m³ (${summary.totalCbm < 1 ? '< 1 m³' : '≥ 1 m³'})`
        : `Tính cước ${w.toFixed(2)} kg • ${summary.totalCbm.toFixed(3)} m³ (${summary.totalCbm < 1 ? '< 1 m³' : '≥ 1 m³'})`,
      savingsVsBaseline: 0,
      savingsPctVsBaseline: 0,
      note: isEn
        ? 'Calibrated against benom orders (e.g. 3001020005047 Claro Shelf 13kg Hanoi = 221k). Optimal for inter-province < 1 m³.'
        : 'Hiệu chuẩn theo đơn thực tế benom (VD: 3001020005047 Kệ Claro 13kg Hà Nội = 221k). Tối ưu cho hàng đi tỉnh < 1 m³.',
    });

    // 3. Evaluate 247 Express weight-tier (Chỉ nhận hàng nhỏ dưới cỡ 1 kệ Claro: ≤ 10 kg, 1 cạnh < 90 cm, tổng 3 chiều ≤ 140 cm)
    const expRate = config.expressRates[zone];
    let expCost = 0;
    if (w > 0) {
      if (w <= 1.5) expCost = expRate.upTo1_5;
      else if (w <= 3) expCost = expRate.upTo3;
      else expCost = expRate.upTo3 + Math.ceil((w - 3) / 0.5) * expRate.step0_5;
    }
    const claroWeightBlocked = w > 10;
    const claroEdgeBlocked = summary.max1DimCm >= 90;
    const claroSum3Blocked = summary.max3DimsCm > 140;
    const expEligible = w > 0 && !claroWeightBlocked && !claroEdgeBlocked && !claroSum3Blocked;
    const expRejection = w <= 0
      ? (isEn ? 'Missing weight / dimension data.' : 'Chưa có thông tin cân nặng / kích thước.')
      : claroWeightBlocked
        ? (isEn
            ? `Weight ${w.toFixed(1)} kg (from 1 Claro shelf size and up, > 10 kg) is not supported by 247 Express — use Sagawa (< 1 m³) or Toàn Nhất (≥ 1 m³).`
            : `Trọng lượng ${w.toFixed(1)} kg (từ cỡ 1 kệ Claro trở đi, > 10 kg) không gửi được 247 Express — chọn Sagawa (< 1 m³) hoặc Toàn Nhất (≥ 1 m³).`)
        : claroEdgeBlocked
          ? (isEn
              ? `Longest edge ${summary.max1DimCm} cm (≥ 90 cm, Claro shelf size and up) is not supported by 247 Express — use Sagawa (< 1 m³) or Toàn Nhất (≥ 1 m³).`
              : `Cạnh dài ${summary.max1DimCm} cm (≥ 90 cm, từ cỡ 1 kệ Claro trở đi) không gửi được 247 Express — chọn Sagawa (< 1 m³) hoặc Toàn Nhất (≥ 1 m³).`)
          : claroSum3Blocked
            ? (isEn
                ? `L+W+H (${summary.max3DimsCm} cm > 140 cm, Claro shelf size and up) is not supported by 247 Express — use Sagawa (< 1 m³) or Toàn Nhất (≥ 1 m³).`
                : `Tổng 3 chiều (${summary.max3DimsCm} cm > 140 cm, từ cỡ 1 kệ Claro trở đi) không gửi được 247 Express — chọn Sagawa (< 1 m³) hoặc Toàn Nhất (≥ 1 m³).`)
            : '';

    options.push({
      id: 'cpn_247_sagawa',
      carrier: '247 Express',
      serviceType: 'EXPRESS',
      name: isEn ? '247 Express (Small Parcels ≤ 10 kg, Edge < 90 cm)' : '247 Express (Hàng nhỏ ≤ 10 kg, cạnh < 90 cm)',
      dispatchCarrierValue: '247 Express',
      eligible: expEligible,
      rejectionReason: expRejection,
      warnings: [],
      highlightBadge: zone !== 'HCM' && expEligible ? (isEn ? 'Small Parcel' : 'Hàng nhỏ gọn') : undefined,
      vehicleCount: 1,
      maxWeightKg: 10,
      maxCbm: 0.05,
      bayLabel: isEn ? 'Under Claro shelf (< 90 cm • L+W+H ≤ 140 cm)' : 'Dưới cỡ kệ Claro (cạnh < 90 cm • 3 chiều ≤ 140 cm)',
      rushHourBanned: false,
      isExcelBaseline: false,
      baseFreightCost: expCost,
      bulkySurcharge: 0,
      loadingHelperFee: 0,
      shippingCost: applyRounding(expCost, input.rounding),
      breakdownText: isEn
        ? `Chargeable ${w.toFixed(2)} kg • Zone ${zoneLabel}`
        : `Tính cước ${w.toFixed(2)} kg • Vùng ${zoneLabel}`,
      savingsVsBaseline: 0,
      savingsPctVsBaseline: 0,
      note: isEn
        ? 'Weight-tier courier (≤1.5kg, ≤3kg, +0.5kg step). Only for small items under 1 Claro shelf size.'
        : 'Chuyển phát nhanh theo nấc cân nặng (≤1.5kg, ≤3kg, bước +0.5kg). Chỉ áp dụng hàng nhỏ dưới cỡ 1 kệ Claro.',
    });

    // 4. Evaluate Toàn Nhất Logistics / Chành xe (Chỉ nhận hàng đi tỉnh ≥ 1 m³; hàng < 1 m³ chi phí cao nên không gửi)
    if (zone !== 'HCM') {
      const fr = config.freightRates[zone];
      const minCbm = Number(fr.minCbm) > 0 ? Number(fr.minCbm) : 1;
      const meetsMinCbm = summary.totalCbm >= minCbm;
      const billableCbm = summary.totalCbm > 0 ? Math.max(minCbm, summary.totalCbm) : 0;
      const baseCbmCost = Math.round(billableCbm * fr.perCbm);
      const freightRaw = summary.totalCbm > 0 ? baseCbmCost + fr.pickupFlat : 0;
      const frWarnings: string[] = [];
      if (meetsMinCbm) {
        frWarnings.push(
          isEn
            ? 'Estimate includes feeder pickup & 8% VAT (hub/doorstep depending on route).'
            : 'Phí đã ước tính gồm trung chuyển & VAT 8% (giao chành/tận nơi tùy tuyến).'
        );
      }
      const tnlRejection = summary.totalCbm <= 0
        ? (isEn ? 'Missing carton dimensions to compute CBM.' : 'Chưa có kích thước thùng để tính CBM.')
        : !meetsMinCbm
          ? (isEn
              ? `Volume ${summary.totalCbm.toFixed(3)} m³ (< ${minCbm} m³) — Toàn Nhất Logistics is not cost-effective below ${minCbm} m³; use Sagawa instead (Toàn Nhất is for ≥ ${minCbm} m³).`
              : `Thể tích ${summary.totalCbm.toFixed(3)} m³ (< ${minCbm} m³) — không gửi Toàn Nhất Logistics vì chi phí cao dưới ${minCbm} m³; vui lòng chọn Sagawa (Toàn Nhất tối ưu từ ≥ ${minCbm} m³).`)
          : '';
      options.push({
        id: 'toan_nhat_logistics',
        carrier: 'Toàn Nhất Logistics',
        serviceType: 'FREIGHT',
        name: isEn ? `Toàn Nhất Logistics / Freight (${zoneLabel})` : `Toàn Nhất Logistics / Chành xe (${zoneLabel})`,
        dispatchCarrierValue: 'Toàn Nhất Logistics',
        eligible: summary.totalCbm > 0 && meetsMinCbm,
        rejectionReason: tnlRejection,
        warnings: frWarnings,
        highlightBadge: meetsMinCbm ? (isEn ? 'Best for ≥ 1 m³' : 'Tối ưu ≥ 1 m³') : undefined,
        vehicleCount: 1,
        maxWeightKg: 5000,
        maxCbm: 20,
        bayLabel: isEn ? `CBM Freight (Only ≥ ${minCbm} m³)` : `Hàng khối CBM (Chỉ gửi ≥ ${minCbm} m³)`,
        rushHourBanned: false,
        isExcelBaseline: false,
        baseFreightCost: baseCbmCost,
        bulkySurcharge: fr.pickupFlat,
        loadingHelperFee: 0,
        shippingCost: applyRounding(freightRaw, input.rounding),
        breakdownText: isEn
          ? `${billableCbm.toFixed(3)} m³ × ${fr.perCbm.toLocaleString('en-US')} + ${fr.pickupFlat.toLocaleString('en-US')} transfer`
          : `${billableCbm.toFixed(3)} m³ × ${fr.perCbm.toLocaleString('vi-VN')}đ + ${fr.pickupFlat.toLocaleString('vi-VN')}đ trung chuyển`,
        savingsVsBaseline: 0,
        savingsPctVsBaseline: 0,
        note: isEn
          ? 'Calibrated against benom orders (3001020004889 Murest Sofa Quang Ngai 1.24m³ = 1.36M). Optimal for ≥ 1 m³.'
          : 'Hiệu chuẩn theo đơn thực tế benom (3001020004889 Sofa Murest Quảng Ngãi 1.24m³ = 1.36tr). Giá nhẹ hơn hẳn cho hàng ≥ 1 m³.',
      });
    }
  }

  // Determine comparison baseline (Excel Van 1000kg for HCM/INTRA_REGIONAL with km > 0, else alternate inter-city carrier)
  const sagOptRaw = options.find(o => o.id === 'sagawa_express' && o.eligible);
  const tnlOptRaw = options.find(o => o.id === 'toan_nhat_logistics' && o.eligible);
  const intercityHigherCost = Math.max(sagOptRaw?.shippingCost || 0, tnlOptRaw?.shippingCost || 0);
  const baselineCost =
    van1000Cost > 0
      ? van1000Cost
      : intercityHigherCost;
  const baselineLabel =
    van1000Cost > 0
      ? (isEn ? 'Van 1000kg' : 'Xe Van 1000kg')
      : summary.totalCbm >= 1
        ? (isEn ? 'Alternative option (Sagawa)' : 'Phương án còn lại (Sagawa)')
        : (isEn ? 'Alternative option (Freight)' : 'Phương án còn lại (Chành xe)');

  for (const opt of options) {
    if (baselineCost > 0 && opt.shippingCost > 0) {
      opt.savingsVsBaseline = baselineCost - opt.shippingCost;
      opt.savingsPctVsBaseline = Math.round(((baselineCost - opt.shippingCost) / baselineCost) * 100);
    }
  }

  const eligibleOptions = options
    .filter(o => o.eligible)
    .sort((a, b) => {
      if (a.shippingCost !== b.shippingCost) return a.shippingCost - b.shippingCost;
      // Tie-breaker: prefer 24/7 no-ban & higher value options
      if (a.rushHourBanned !== b.rushHourBanned) return a.rushHourBanned ? 1 : -1;
      return 0;
    });

  const ineligibleOptions = options.filter(o => !o.eligible);

  // Pick #1 recommended option: cheapest eligible option (preferring Sagawa if > 20M inter-province & < 1m3)
  let recommendedOption: EvaluatedShippingOption | null = eligibleOptions[0] || null;
  if (zone !== 'HCM' && summary.highValueSagawaNotice && summary.totalCbm < 1) {
    const sagOpt = eligibleOptions.find(o => o.id === 'sagawa_express');
    if (sagOpt) recommendedOption = sagOpt;
  }
  if (recommendedOption) recommendedOption.isRecommended = true;

  return {
    zone,
    summary,
    baselineCost,
    baselineLabel,
    eligibleOptions,
    ineligibleOptions,
    recommendedOption,
  };
}

export function formatCustomerQuoteText(params: {
  warehouseCode: string;
  province: string;
  address: string;
  distanceKm: number;
  zone: DeliveryZone;
  summary: CartMetricsSummary;
  option: EvaluatedShippingOption;
  includeInstallFee: boolean;
  installFeeOverride: number;
  lang?: 'vi' | 'en';
}): string {
  const isEn = params.lang === 'en';
  const fmt = (n: number) =>
    isEn ? `${Math.round(n).toLocaleString('en-US')} VND` : `${Math.round(n).toLocaleString('vi-VN')} đ`;
  const zLabel = getZoneLabel(params.zone, params.lang || 'vi');
  const destination = `${params.address ? `${params.address}, ` : ''}${params.province} (${zLabel})${params.distanceKm > 0 ? ` — ${params.distanceKm} km` : ''}`;
  const vehSuffix = params.option.vehicleCount > 1 ? ` (${params.option.vehicleCount} ${isEn ? 'vehicles' : 'xe'})` : '';
  const lines: string[] = isEn
    ? [
        `Delivery destination: ${destination}`,
        `Recommended carrier: ${params.option.name}${vehSuffix}`,
        `Estimated shipping fee: ${fmt(params.option.shippingCost)}`,
      ]
    : [
        `Điểm giao: ${destination}`,
        `Phương án đề xuất: ${params.option.name}${vehSuffix}`,
        `Phí vận chuyển dự kiến: ${fmt(params.option.shippingCost)}`,
      ];

  const installCost = params.includeInstallFee ? Math.max(0, Number(params.installFeeOverride) || 0) : 0;
  if (installCost > 0) {
    lines.push(isEn ? `Product installation fee: ${fmt(installCost)}` : `Phí lắp đặt theo sản phẩm: ${fmt(installCost)}`);
    lines.push(isEn ? `Total: ${fmt(params.option.shippingCost + installCost)}` : `Tổng cộng: ${fmt(params.option.shippingCost + installCost)}`);
  }
  return lines.join('\n');
}
