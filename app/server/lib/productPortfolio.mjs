import { dbAll } from '../db.mjs';
import { getServerCache, setServerCache } from './cache.mjs';
import { resolveBusinessModel } from './posCache.mjs';

const RAW_TTL_MS = 15 * 60 * 1000;
const RES_TTL_MS = 3 * 60 * 1000;

const SERVICE_BARCODES = new Set([
  '2016253896008', '2016253902006', '2016253919004', '2016253926002', '2016253933000', '2016253940008',
  '8935273421196', '8935273421202', '8935273421219',
  '8935273452374', '8935273452381', '8935273452398', '8935273452404', '8935273452411',
  '8935273452428', '8935273452435', '8935273452442', '8935273452459', '8935273452466',
]);

const SEASONAL_RE = /lì xì|li xi|bao lì xì|thiệp|lucky[\s-]?money|greeting\s*card|envelope/i;
const FURNITURE_CAT_RE = /furniture|nội thất/i;

// Known Benom own-made design lines (order: multi-word / specific first)
const KNOWN_DESIGN_LINES = [
  { re: /\bmaybe[\s-]?one\b/i, label: 'Maybe-one' },
  { re: /\bfive[\s-]?day\b/i, label: 'Five-day' },
  { re: /\bone[\s-]?day\b/i, label: 'One-day' },
  { re: /\blittle[\s-]?wish\b/i, label: 'Little-wish' },
  { re: /\bbe[\s-]?there\b/i, label: 'Be-there' },
  { re: /\bfuroshiki\b|khăn gói quà/i, label: 'Furoshiki' },
  { re: /\bjade\b|ngọc bích|bộ đồ thờ|đồ thờ/i, label: 'Jade Altar' },
  { re: /\blilow\b/i, label: 'Lilow' },
  { re: /\bnelia\b/i, label: 'Nelia' },
  { re: /\bsunim\b/i, label: 'Sunim' },
  { re: /\bmurest\b/i, label: 'Murest' },
  { re: /\bpourin\b/i, label: 'Pourin' },
  { re: /\bkeepsake\b/i, label: 'Keepsake' },
  { re: /\blivia\b/i, label: 'Livia' },
  { re: /\bcherish\b/i, label: 'Cherish' },
  { re: /\bbrezee\b/i, label: 'Brezee' },
  { re: /\bstillie\b/i, label: 'Stillie' },
  { re: /\bnoma\b/i, label: 'Noma' },
  { re: /\bclaro\b/i, label: 'Claro' },
  { re: /\braima\b/i, label: 'Raima' },
  { re: /\bstelo\b/i, label: 'Stelo' },
  { re: /\brebon\b/i, label: 'Rebon' },
  { re: /\bnolyn\b/i, label: 'Nolyn' },
  { re: /\bgracey\b/i, label: 'Gracey' },
  { re: /\bmera\b/i, label: 'Mera' },
  { re: /\bmodi\b/i, label: 'Modi' },
  { re: /\bdozy\b/i, label: 'Dozy' },
  { re: /\ballin\b/i, label: 'Allin' },
  { re: /\baloha\b/i, label: 'Aloha' },
  { re: /\bhola\b/i, label: 'Hola' },
  { re: /\bnuggi\b/i, label: 'Nuggi' },
  { re: /\bfloraa\b/i, label: 'Floraa' },
  { re: /\bhuggo\b/i, label: 'Huggo' },
  { re: /\bharmin\b/i, label: 'Harmin' },
  { re: /\bmello\b/i, label: 'Mello' },
  { re: /\bwonder\b/i, label: 'Wonder' },
  { re: /\borini\b/i, label: 'Orini' },
  { re: /\bwhassup\b/i, label: 'Whassup' },
  { re: /\bcherin\b/i, label: 'Cherin' },
  { re: /\belia\b/i, label: 'Elia' },
  { re: /\blumee\b/i, label: 'Lumee' },
  { re: /\bjomo\b/i, label: 'Jomo' },
  { re: /\bsolace\b/i, label: 'Solace' },
  { re: /\bsunlin\b/i, label: 'Sunlin' },
  { re: /\bdeary\b/i, label: 'Deary' },
  { re: /\bdory\b/i, label: 'Dory' },
];

const VN_PREFIX_RE = /^(sofa|ghế ăn|ghế đẩu|ghế thư giãn|ghế đôn|ghế|bàn ăn|bàn trà|bàn làm việc|bàn đầu giường|bàn góc|bàn|tủ giày|tủ đầu giường|tủ quần áo|tủ tv|tủ kệ|tủ|kệ sách|kệ trang trí|kệ|giường ngủ|giường|gương đứng|gương treo|gương|đèn bàn|đèn sàn|đèn ngủ|đèn|gối tựa lưng|gối ôm|ruột gối|vỏ gối|gối|thảm trải sàn|thảm|khăn trải bàn|khăn gói quà|khăn|chăn|bộ đồ thờ|bộ|khay|hộp|lọ hoa|lọ|bình hoa|bình|cốc|ly|chén|đĩa|tô|nến thơm|nến|tinh dầu|tượng|tranh)\s+/i;

function round1(n) {
  return Number.isFinite(n) ? Number(n.toFixed(1)) : 0;
}
function round2(n) {
  return Number.isFinite(n) ? Number(n.toFixed(2)) : 0;
}

function median(values) {
  const arr = values.filter(v => Number.isFinite(v)).sort((a, b) => a - b);
  if (!arr.length) return 0;
  const mid = Math.floor(arr.length / 2);
  return arr.length % 2 === 1 ? arr[mid] : (arr[mid - 1] + arr[mid]) / 2;
}

function ymToQuarter(ym) {
  const s = String(ym || '');
  if (s.length < 6) return '';
  return `${s.slice(0, 4)}-Q${Math.ceil(Number(s.slice(4, 6)) / 3)}`;
}

function extractDesignLine(prod, fallbackName, businessModel) {
  const nameVn = String(prod?.name_vn || fallbackName || '').trim();
  const nameEn = String(prod?.name_en || '').trim();
  const combined = `${nameEn} ${nameVn}`;

  for (const k of KNOWN_DESIGN_LINES) {
    if (k.re.test(combined)) {
      if (k.label === 'Dozy' && /ruột gối|pillow insert/i.test(combined)) {
        return 'Dozy (pillow insert)';
      }
      return k.label;
    }
  }

  // For Traffic Builder items, supplier name is usually the cleanest line grouping
  if (businessModel === 'Traffic Builder') {
    const sup = String(prod?.supplier_name || '').trim();
    if (sup) return sup;
  }

  // Strip common Vietnamese furniture/item prefix and extract first 1-2 meaningful tokens
  const stripped = nameVn.replace(VN_PREFIX_RE, '').trim();
  if (stripped) {
    const tokens = stripped.split(/\s+/).filter(Boolean);
    if (tokens.length > 0) {
      // Take first word if it looks like a proper brand/model name (e.g. "Pino", "Kira")
      const first = tokens[0].replace(/[(),]/g, '');
      if (first.length >= 3 && /^[A-Z]/.test(first) && !/^(Gỗ|Vải|Màu|Size|Chân|Mặt|Nâu|Trắng|Đen|Xám|Be|Xanh|Hồng|Vàng|Đỏ|\d)/i.test(first)) {
        return first;
      }
      return tokens.slice(0, 2).join(' ');
    }
  }

  return String(prod?.sub_family || prod?.product_family || prod?.category || nameVn || 'Khác').trim();
}

function normalizeColor(rawColor, nameVn = '', nameEn = '') {
  const raw = String(rawColor || '').trim();
  const text = `${raw} ${nameVn} ${nameEn}`.toLowerCase();
  if (!raw && !text) return 'Khác / Chưa gắn';
  if (/beige|kem|màu be|\bbe\b|cream|ivory/i.test(text)) return 'Be / Kem (Beige)';
  if (/xám|grey|gray|ghi/i.test(text)) return 'Xám (Grey)';
  if (/nâu|brown|walnut|óc chó|gỗ nâu/i.test(text)) return 'Nâu / Gỗ nâu (Brown)';
  if (/tự nhiên|natural|sồi|oak|gỗ sáng/i.test(text)) return 'Gỗ tự nhiên (Natural)';
  if (/trắng|white/i.test(text)) return 'Trắng (White)';
  if (/đen|black|charcoal/i.test(text)) return 'Đen (Black)';
  if (/xanh lá|green|olive|rêu|ngọc bích|jade/i.test(text)) return 'Xanh lá / Ngọc (Green)';
  if (/xanh dương|blue|navy/i.test(text)) return 'Xanh dương (Blue)';
  if (/hồng|pink|đỏ|red|terracotta|cam|orange/i.test(text)) return 'Đỏ / Cam / Hồng (Warm)';
  if (/vàng|yellow|gold|mustard/i.test(text)) return 'Vàng (Yellow)';
  return raw || 'Khác / Đa màu';
}

function normalizeMaterial(rawMaterial, nameVn = '', nameEn = '') {
  const raw = String(rawMaterial || '').trim();
  const text = `${raw} ${nameVn} ${nameEn}`.toLowerCase();
  if (!raw && !text) return 'Khác / Chưa gắn';
  if (/gốm|sứ|ceramic|porcelain|stoneware|đất nung/i.test(text)) return 'Gốm / Sứ (Ceramic)';
  if (/gỗ|wood|ash|oak|walnut|sồi|tần bì|cao su|mdf|plywood|tre|bamboo/i.test(text)) return 'Gỗ / Tre (Wood)';
  if (/vải|fabric|linen|cotton|canvas|nhung|velvet|dệt|polyester|lụa|silk/i.test(text)) return 'Vải / Dệt may (Fabric)';
  if (/thủy tinh|glass|pha lê|crystal/i.test(text)) return 'Thủy tinh (Glass)';
  if (/kim loại|sắt|thép|inox|nhôm|metal|steel|iron|brass|đồng/i.test(text)) return 'Kim loại (Metal)';
  if (/sáp|nến|wax|tinh dầu|essential|nhang|trầm|incense/i.test(text)) return 'Hương thơm / Nến (Fragrance)';
  if (/giấy|paper|carton/i.test(text)) return 'Giấy (Paper)';
  if (/nhựa|plastic|acrylic|resin|silicone/i.test(text)) return 'Nhựa / Resin';
  if (/đá|stone|marble|terrazzo/i.test(text)) return 'Đá (Stone)';
  return raw || 'Khác';
}

function cleanCategoryLabel(rawCat) {
  const s = String(rawCat || '').trim();
  if (!s) return 'Chưa phân loại';
  return s;
}

async function loadPortfolioRawBase() {
  const cached = getServerCache('product:portfolio:raw_base');
  if (cached) return cached;

  const [products, erp3001, erp9005Latest, suppliers] = await Promise.all([
    dbAll(`
      SELECT barcode, sku, name_vn, name_en, version_vn, version_en,
             category, product_family, sub_family, product_type,
             supplier_code, supplier_name, material, color,
             retail_price, cost_price, pos_status, item_type, status
      FROM products
    `),
    dbAll(`
      SELECT target_month, barcode, product_name, supplier_code,
             sales_qty, sales_amt, cogs, close_qty, close_cst
      FROM erp_snapshots
      WHERE store_code = '3001'
    `),
    dbAll(`
      SELECT barcode, close_qty, close_cst, target_month
      FROM erp_snapshots
      WHERE store_code = '9005'
        AND target_month = (SELECT MAX(target_month) FROM erp_snapshots WHERE store_code = '9005')
    `),
    dbAll(`SELECT code, name FROM partners WHERE COALESCE(code,'') != ''`),
  ]);

  const prodMap = new Map();
  for (const p of products) {
    prodMap.set(String(p.barcode || '').trim(), p);
  }

  const partnerNameByCode = new Map();
  for (const s of suppliers) {
    partnerNameByCode.set(String(s.code || '').trim().toUpperCase(), String(s.name || '').trim());
  }

  const stock9005Map = new Map();
  let latestMonth9005 = '';
  for (const r of erp9005Latest) {
    const bc = String(r.barcode || '').trim();
    if (!latestMonth9005 && r.target_month) latestMonth9005 = String(r.target_month);
    const cur = stock9005Map.get(bc) || { qty: 0, cost: 0 };
    cur.qty += Number(r.close_qty) || 0;
    cur.cost += Number(r.close_cst) || 0;
    stock9005Map.set(bc, cur);
  }

  const monthsSet = new Set();
  const erpFallbackMeta = new Map();
  // Track first month each barcode appeared with sales or stock in Store 3001 (for accurate months_on_shelf)
  const firstActiveMonthByBc = new Map();

  for (const r of erp3001) {
    const ym = String(r.target_month || '').trim();
    const bc = String(r.barcode || '').trim();
    if (ym) monthsSet.add(ym);
    if (!erpFallbackMeta.has(bc)) {
      erpFallbackMeta.set(bc, { name: r.product_name || '', supplier: r.supplier_code || '' });
    }
    const active = (Number(r.sales_qty) || 0) > 0 || (Number(r.sales_amt) || 0) > 0 || (Number(r.close_qty) || 0) > 0;
    if (active && ym) {
      const prev = firstActiveMonthByBc.get(bc);
      if (!prev || ym < prev) firstActiveMonthByBc.set(bc, ym);
    }
  }

  const allMonths = Array.from(monthsSet).sort(); // ascending YYYYMM
  const latestMonth3001 = allMonths[allMonths.length - 1] || '';

  const stock3001Map = new Map();
  for (const r of erp3001) {
    if (String(r.target_month || '').trim() === latestMonth3001) {
      const bc = String(r.barcode || '').trim();
      const cur = stock3001Map.get(bc) || { qty: 0, cost: 0 };
      cur.qty += Number(r.close_qty) || 0;
      cur.cost += Number(r.close_cst) || 0;
      stock3001Map.set(bc, cur);
    }
  }

  const allQuarters = Array.from(new Set(allMonths.map(ymToQuarter).filter(Boolean))).sort();
  const allYears = Array.from(new Set(allMonths.map(m => m.slice(0, 4)).filter(Boolean))).sort();

  const base = {
    prodMap,
    partnerNameByCode,
    erpFallbackMeta,
    stock3001Map,
    stock9005Map,
    firstActiveMonthByBc,
    erp3001,
    allMonths,
    allQuarters,
    allYears,
    latestMonth3001,
    latestMonth9005,
  };
  return setServerCache('product:portfolio:raw_base', base, RAW_TTL_MS);
}

function resolveTargetMonths(allMonths, periodMode, period) {
  if (!allMonths.length) return [];
  const mode = String(periodMode || 'ytd').toLowerCase();
  const latest = allMonths[allMonths.length - 1];
  const latestYear = latest.slice(0, 4);

  if (mode === 'ytd') {
    const ytd = allMonths.filter(m => m.startsWith(latestYear));
    return ytd.length ? ytd : allMonths;
  }
  if (mode === '12m') return allMonths.slice(-12);
  if (mode === '6m') return allMonths.slice(-6);
  if (mode === '3m') return allMonths.slice(-3);
  if (mode === 'all') return allMonths;
  if (mode === 'year') {
    const y = period && /^\d{4}$/.test(period) ? period : latestYear;
    const list = allMonths.filter(m => m.startsWith(y));
    return list.length ? list : allMonths.slice(-12);
  }
  if (mode === 'quarter') {
    const q = period && /^\d{4}-Q[1-4]$/.test(period) ? period : ymToQuarter(latest);
    const list = allMonths.filter(m => ymToQuarter(m) === q);
    return list.length ? list : allMonths.slice(-3);
  }
  if (mode === 'month') {
    const m = period && /^\d{6}$/.test(period) ? period : latest;
    return allMonths.includes(m) ? [m] : [latest];
  }
  return allMonths.filter(m => m.startsWith(latestYear));
}

function classifyActionTag(item) {
  const {
    months_on_shelf,
    margin_pct,
    rev_per_month,
    units_per_month,
    stock_cover_months,
    sell_through_pct,
    stock_qty_total,
    quadrant,
  } = item;

  if (rev_per_month > 0 && margin_pct < 0) {
    return { code: 'fix_margin', severity: 'critical', reason: 'Lỗ biên (Margin < 0%)' };
  }
  if (months_on_shelf < 6 && units_per_month < 2 && stock_qty_total > 0) {
    return { code: 'wait_for_data', severity: 'info', reason: `Mới lên kệ ${months_on_shelf}T — chờ đủ 6T` };
  }
  if (units_per_month > 0 && stock_cover_months !== null && stock_cover_months > 18) {
    return { code: 'overstocked', severity: 'warn', reason: `Tồn phủ ${stock_cover_months} tháng (> 18T)` };
  }
  if ((quadrant === 'hero' || quadrant === 'revenue_driver') && margin_pct >= 30 && stock_cover_months !== null && stock_cover_months < 3) {
    return { code: 'expand_reorder', severity: 'good', reason: `Hero/Margin ${margin_pct}% · Tồn chỉ còn ${stock_cover_months}T` };
  }
  if (rev_per_month > 0 && margin_pct < 22 && (quadrant === 'hero' || quadrant === 'revenue_driver' || rev_per_month >= 3000000)) {
    return { code: 'fix_margin', severity: 'warn', reason: `Margin thấp (${margin_pct}% < 22%) — cần đàm phán giá` };
  }
  if (months_on_shelf >= 6 && sell_through_pct < 20 && stock_qty_total > 0) {
    return { code: 'slow_seller', severity: 'danger', reason: `Sell-through ${sell_through_pct}% (< 20%) sau ${months_on_shelf}T` };
  }
  if (quadrant === 'hero' && margin_pct >= 30) {
    return { code: 'expand_reorder', severity: 'good', reason: `Hero biên tốt (${margin_pct}%) — nhân rộng` };
  }
  return { code: 'healthy', severity: 'ok', reason: 'Hiệu suất ổn định' };
}

export async function computeProductPortfolio(params = {}) {
  const periodMode = ['ytd', '12m', '6m', '3m', 'all', 'year', 'quarter', 'month'].includes(String(params.period_mode || '').toLowerCase())
    ? String(params.period_mode).toLowerCase()
    : 'ytd';
  const period = String(params.period || '').trim();
  const preset = ['all', 'furniture_mfg', 'small_mfg', 'tb_supplier'].includes(String(params.preset || '').toLowerCase())
    ? String(params.preset).toLowerCase()
    : 'all';
  const defaultGroupBy = preset === 'tb_supplier' ? 'supplier' : 'design_line';
  const groupBy = ['design_line', 'barcode', 'category', 'family', 'sub_family', 'supplier'].includes(String(params.group_by || '').toLowerCase())
    ? String(params.group_by).toLowerCase()
    : defaultGroupBy;

  const businessModelFilter = String(params.business_model || 'ALL').trim();
  const categoryFilter = String(params.category || 'ALL').trim();
  const familyFilter = String(params.family || 'ALL').trim();
  const supplierFilter = String(params.supplier || 'ALL').trim();
  const hideSeasonal = params.hide_seasonal === '1' || params.hide_seasonal === 'true' || (preset === 'small_mfg' && params.hide_seasonal !== '0');
  const minMonths = Math.max(0, Math.min(24, Number(params.min_months) || 0));

  const cacheKey = `product:portfolio:res:${periodMode}:${period}:${preset}:${groupBy}:${businessModelFilter}:${categoryFilter}:${familyFilter}:${supplierFilter}:${hideSeasonal ? 1 : 0}:${minMonths}`;
  const cached = getServerCache(cacheKey);
  if (cached) return cached;

  const base = await loadPortfolioRawBase();
  const {
    prodMap, partnerNameByCode, erpFallbackMeta,
    stock3001Map, stock9005Map, firstActiveMonthByBc,
    erp3001, allMonths, allQuarters, allYears, latestMonth3001, latestMonth9005,
  } = base;

  const targetMonths = resolveTargetMonths(allMonths, periodMode, period);
  const targetMonthSet = new Set(targetMonths);
  const windowMonthsCount = Math.max(1, targetMonths.length);
  const firstWindowMonth = targetMonths[0] || '';
  const lastWindowMonth = targetMonths[targetMonths.length - 1] || '';

  const isServiceSku = (bc) => {
    if (SERVICE_BARCODES.has(bc)) return true;
    const p = prodMap.get(bc);
    if (p && p.item_type && p.item_type !== 'PRODUCT') return true;
    const nm = String(p?.name_vn || erpFallbackMeta.get(bc)?.name || '').toLowerCase();
    return /^(phí |phi |dịch vụ |dich vu |service )/i.test(nm);
  };

  // 1. Aggregate Store 3001 ERP sales over targetMonths by barcode
  const salesByBc = new Map();
  const activeMonthsInWindowByBc = new Map();
  for (const r of erp3001) {
    const ym = String(r.target_month || '').trim();
    if (!targetMonthSet.has(ym)) continue;
    const bc = String(r.barcode || '').trim();
    if (!bc || isServiceSku(bc)) continue;
    const cur = salesByBc.get(bc) || { qty: 0, rev: 0, cogs: 0 };
    cur.qty += Number(r.sales_qty) || 0;
    cur.rev += Number(r.sales_amt) || 0;
    cur.cogs += Number(r.cogs) || 0;
    salesByBc.set(bc, cur);

    if ((Number(r.sales_qty) || 0) > 0 || (Number(r.sales_amt) || 0) > 0 || (Number(r.close_qty) || 0) > 0) {
      if (!activeMonthsInWindowByBc.has(bc)) activeMonthsInWindowByBc.set(bc, new Set());
      activeMonthsInWindowByBc.get(bc).add(ym);
    }
  }

  // Union of all barcodes with sales in window OR current stock in 3001/9005
  const allBarcodes = new Set([
    ...salesByBc.keys(),
    ...stock3001Map.keys(),
    ...stock9005Map.keys(),
  ]);

  // Filter options collected across all valid SKUs (before secondary filters)
  const categoriesSet = new Set();
  const familiesSet = new Set();
  const suppliersSet = new Set();

  // Compute per-SKU enriched records
  const allSkuRecords = [];
  for (const bc of allBarcodes) {
    if (!bc || isServiceSku(bc)) continue;
    const p = prodMap.get(bc);
    const fb = erpFallbackMeta.get(bc);
    const s = salesByBc.get(bc) || { qty: 0, rev: 0, cogs: 0 };
    const st3001 = stock3001Map.get(bc) || { qty: 0, cost: 0 };
    const st9005 = stock9005Map.get(bc) || { qty: 0, cost: 0 };
    const stockQtyTotal = Math.max(0, st3001.qty) + Math.max(0, st9005.qty);
    const cashInStock = Math.max(0, st3001.cost) + Math.max(0, st9005.cost);

    // Skip completely dead records with 0 sales and 0 stock
    if (s.qty <= 0 && s.rev <= 0 && stockQtyTotal <= 0 && cashInStock <= 0) continue;

    const supCode = String(p?.supplier_code || fb?.supplier || '').trim();
    const supNameRaw = String(p?.supplier_name || partnerNameByCode.get(supCode.toUpperCase()) || supCode || 'Chưa gắn NCC').trim();
    const businessModel = resolveBusinessModel(p?.product_type || '', supCode, supNameRaw) || 'Chưa phân loại';
    const category = cleanCategoryLabel(p?.category);
    const family = String(p?.product_family || 'Chưa phân loại').trim();
    const subFamily = String(p?.sub_family || 'Chưa phân loại').trim();
    const nameVn = String(p?.name_vn || fb?.name || bc).trim();
    const nameEn = String(p?.name_en || '').trim();
    const designLine = extractDesignLine(p, nameVn, businessModel);
    const colorGroup = normalizeColor(p?.color, nameVn, nameEn);
    const materialGroup = normalizeMaterial(p?.material, nameVn, nameEn);
    const isSeasonal = SEASONAL_RE.test(`${nameVn} ${nameEn} ${category} ${family} ${subFamily}`);
    const isFurniture = FURNITURE_CAT_RE.test(category);

    categoriesSet.add(category);
    familiesSet.add(family);
    suppliersSet.add(supNameRaw);

    // Months on shelf within the selected window (from first active month in ERP)
    const firstActive = firstActiveMonthByBc.get(bc) || firstWindowMonth;
    let monthsOnShelf = windowMonthsCount;
    if (firstActive && firstActive > firstWindowMonth && targetMonths.length > 1) {
      const idx = targetMonths.findIndex(m => m >= firstActive);
      monthsOnShelf = idx >= 0 ? Math.max(1, targetMonths.length - idx) : 1;
    } else if (activeMonthsInWindowByBc.has(bc) && targetMonths.length > 1) {
      // If never had stock/sales before, at least 1 month
      monthsOnShelf = Math.max(1, monthsOnShelf);
    }

    const profit = s.rev - s.cogs;
    const revPerMonth = s.rev / monthsOnShelf;
    const unitsPerMonth = s.qty / monthsOnShelf;
    const profitPerMonth = profit / monthsOnShelf;
    const marginPct = s.rev > 0 ? round1((profit / s.rev) * 100) : 0;
    const sellThroughPct = (s.qty + stockQtyTotal) > 0 ? round1((s.qty / (s.qty + stockQtyTotal)) * 100) : 0;
    const stockCoverMonths = unitsPerMonth > 0 ? round1(stockQtyTotal / unitsPerMonth) : (stockQtyTotal > 0 ? 99.9 : 0);
    const gmroi = cashInStock > 0 ? round2((profitPerMonth * 12) / cashInStock) : 0;

    allSkuRecords.push({
      barcode: bc,
      sku: String(p?.sku || '').trim(),
      name_vn: nameVn,
      name_en: nameEn,
      design_line: designLine,
      business_model: businessModel,
      category,
      family,
      sub_family: subFamily,
      supplier_code: supCode,
      supplier_name: supNameRaw,
      color_group: colorGroup,
      material_group: materialGroup,
      pos_status: String(p?.pos_status || '').trim(),
      retail_price: Number(p?.retail_price) || 0,
      cost_price: Number(p?.cost_price) || 0,
      is_seasonal: isSeasonal,
      is_furniture: isFurniture,
      months_on_shelf: monthsOnShelf,
      units_sold: Math.round(s.qty),
      revenue: Math.round(s.rev),
      cogs: Math.round(s.cogs),
      profit: Math.round(profit),
      rev_per_month: Math.round(revPerMonth),
      units_per_month: round2(unitsPerMonth),
      profit_per_month: Math.round(profitPerMonth),
      margin_pct: marginPct,
      stock_qty_3001: Math.round(Math.max(0, st3001.qty)),
      stock_qty_9005: Math.round(Math.max(0, st9005.qty)),
      stock_qty_total: Math.round(stockQtyTotal),
      cash_in_stock: Math.round(cashInStock),
      sell_through_pct: sellThroughPct,
      stock_cover_months: stockCoverMonths,
      gmroi,
    });
  }

  // 2. Category Role Matrix (Slide 18) — computed across ALL non-seasonal SKUs in the active timeframe
  const catRoleMap = new Map();
  let totalAllRev = 0;
  let totalAllUnits = 0;
  for (const r of allSkuRecords) {
    if (hideSeasonal && r.is_seasonal) continue;
    totalAllRev += r.revenue;
    totalAllUnits += r.units_sold;
    const bmShort = r.business_model === 'Manufacture (benom)' ? 'MFG' : r.business_model === 'Traffic Builder' ? 'TB' : 'OTHER';
    const key = `${bmShort}||${r.category}`;
    const cur = catRoleMap.get(key) || {
      bm: bmShort,
      business_model: r.business_model,
      category: r.category,
      revenue: 0,
      cogs: 0,
      profit: 0,
      units_sold: 0,
      cash_in_stock: 0,
      stock_qty_total: 0,
      sku_count: 0,
    };
    cur.revenue += r.revenue;
    cur.cogs += r.cogs;
    cur.profit += r.profit;
    cur.units_sold += r.units_sold;
    cur.cash_in_stock += r.cash_in_stock;
    cur.stock_qty_total += r.stock_qty_total;
    cur.sku_count += 1;
    catRoleMap.set(key, cur);
  }
  const categoryRoles = Array.from(catRoleMap.values())
    .filter(c => c.revenue > 0 || c.cash_in_stock > 0)
    .map(c => {
      const revShare = totalAllRev > 0 ? round1((c.revenue / totalAllRev) * 100) : 0;
      const unitShare = totalAllUnits > 0 ? round1((c.units_sold / totalAllUnits) * 100) : 0;
      const marginPct = c.revenue > 0 ? round1((c.profit / c.revenue) * 100) : 0;
      let role = 'Balanced';
      if (revShare >= unitShare * 1.5 && revShare > 0) role = 'Revenue driver';
      else if (unitShare >= revShare * 1.5 && unitShare > 0) role = 'Traffic driver';
      return {
        ...c,
        rev_share_pct: revShare,
        unit_share_pct: unitShare,
        margin_pct: marginPct,
        role,
      };
    })
    .sort((a, b) => (a.bm === b.bm ? b.revenue - a.revenue : a.bm === 'MFG' ? -1 : 1));

  // 3. Apply Preset + Secondary Filters for Bubble Matrix & Design View
  const filteredSkus = allSkuRecords.filter(r => {
    if (hideSeasonal && r.is_seasonal) return false;
    if (minMonths > 0 && r.months_on_shelf < minMonths) return false;
    if (preset === 'furniture_mfg') {
      if (r.business_model !== 'Manufacture (benom)' || !r.is_furniture) return false;
    } else if (preset === 'small_mfg') {
      if (r.business_model !== 'Manufacture (benom)' || r.is_furniture) return false;
    } else if (preset === 'tb_supplier') {
      if (r.business_model !== 'Traffic Builder') return false;
    }
    if (businessModelFilter !== 'ALL' && r.business_model !== businessModelFilter) return false;
    if (categoryFilter !== 'ALL' && r.category !== categoryFilter) return false;
    if (familyFilter !== 'ALL' && r.family !== familyFilter) return false;
    if (supplierFilter !== 'ALL' && r.supplier_name !== supplierFilter) return false;
    return true;
  });

  // 4. Design View Breakdown (Slide 12–13): Color & Material within filtered scope
  const aggregateDesignDim = (field) => {
    const m = new Map();
    for (const r of filteredSkus) {
      const key = r[field] || 'Khác';
      const cur = m.get(key) || {
        label: key,
        sku_count: 0,
        units_sold: 0,
        revenue: 0,
        profit: 0,
        stock_qty_total: 0,
        cash_in_stock: 0,
      };
      cur.sku_count += 1;
      cur.units_sold += r.units_sold;
      cur.revenue += r.revenue;
      cur.profit += r.profit;
      cur.stock_qty_total += r.stock_qty_total;
      cur.cash_in_stock += r.cash_in_stock;
      m.set(key, cur);
    }
    return Array.from(m.values())
      .map(d => ({
        ...d,
        margin_pct: d.revenue > 0 ? round1((d.profit / d.revenue) * 100) : 0,
        sell_through_pct: (d.units_sold + d.stock_qty_total) > 0
          ? round1((d.units_sold / (d.units_sold + d.stock_qty_total)) * 100)
          : 0,
      }))
      .sort((a, b) => b.revenue - a.revenue);
  };
  const designView = {
    by_color: aggregateDesignDim('color_group'),
    by_material: aggregateDesignDim('material_group'),
  };

  // 5. Group SKUs into Bubbles by groupBy
  const groupKeyAndLabel = (r) => {
    switch (groupBy) {
      case 'barcode':
        return { key: r.barcode, label: r.name_vn, sublabel: r.barcode };
      case 'category':
        return { key: r.category, label: r.category, sublabel: r.business_model };
      case 'family':
        return { key: r.family, label: r.family, sublabel: r.category };
      case 'sub_family':
        return { key: r.sub_family, label: r.sub_family, sublabel: r.family };
      case 'supplier':
        return { key: r.supplier_name, label: r.supplier_name, sublabel: r.supplier_code || r.business_model };
      case 'design_line':
      default:
        return { key: r.design_line, label: r.design_line, sublabel: r.category };
    }
  };

  const bubbleMap = new Map();
  for (const r of filteredSkus) {
    const { key, label, sublabel } = groupKeyAndLabel(r);
    const cur = bubbleMap.get(key) || {
      id: key,
      label,
      sublabel,
      business_models: new Set(),
      categories: new Set(),
      suppliers: new Set(),
      sku_count: 0,
      max_months_on_shelf: 0,
      units_sold: 0,
      revenue: 0,
      cogs: 0,
      profit: 0,
      stock_qty_3001: 0,
      stock_qty_9005: 0,
      stock_qty_total: 0,
      cash_in_stock: 0,
      children: [],
    };
    cur.business_models.add(r.business_model);
    cur.categories.add(r.category);
    cur.suppliers.add(r.supplier_name);
    cur.sku_count += 1;
    cur.max_months_on_shelf = Math.max(cur.max_months_on_shelf, r.months_on_shelf);
    cur.units_sold += r.units_sold;
    cur.revenue += r.revenue;
    cur.cogs += r.cogs;
    cur.profit += r.profit;
    cur.stock_qty_3001 += r.stock_qty_3001;
    cur.stock_qty_9005 += r.stock_qty_9005;
    cur.stock_qty_total += r.stock_qty_total;
    cur.cash_in_stock += r.cash_in_stock;
    cur.children.push(r);
    bubbleMap.set(key, cur);
  }

  let rawBubbles = Array.from(bubbleMap.values()).map(b => {
    const mos = Math.max(1, b.max_months_on_shelf);
    const revPerMonth = b.revenue / mos;
    const unitsPerMonth = b.units_sold / mos;
    const profitPerMonth = b.profit / mos;
    const marginPct = b.revenue > 0 ? round1((b.profit / b.revenue) * 100) : 0;
    const sellThroughPct = (b.units_sold + b.stock_qty_total) > 0
      ? round1((b.units_sold / (b.units_sold + b.stock_qty_total)) * 100)
      : 0;
    const stockCoverMonths = unitsPerMonth > 0
      ? round1(b.stock_qty_total / unitsPerMonth)
      : (b.stock_qty_total > 0 ? 99.9 : 0);
    const gmroi = b.cash_in_stock > 0 ? round2((profitPerMonth * 12) / b.cash_in_stock) : 0;

    // Sort children by revenue desc, then cash_in_stock desc
    const sortedChildren = b.children
      .sort((x, y) => (y.revenue - x.revenue) || (y.cash_in_stock - x.cash_in_stock))
      .slice(0, 80);

    return {
      id: b.id,
      label: b.label,
      sublabel: b.sublabel,
      business_model: b.business_models.size === 1 ? Array.from(b.business_models)[0] : 'Hỗn hợp',
      category: b.categories.size === 1 ? Array.from(b.categories)[0] : `${b.categories.size} ngành hàng`,
      supplier: b.suppliers.size === 1 ? Array.from(b.suppliers)[0] : `${b.suppliers.size} NCC`,
      sku_count: b.sku_count,
      months_on_shelf: mos,
      units_sold: b.units_sold,
      revenue: b.revenue,
      cogs: b.cogs,
      profit: b.profit,
      rev_per_month: Math.round(revPerMonth),
      rev_per_month_m: round2(revPerMonth / 1_000_000),
      units_per_month: round2(unitsPerMonth),
      profit_per_month: Math.round(profitPerMonth),
      profit_per_month_m: round2(profitPerMonth / 1_000_000),
      margin_pct: marginPct,
      stock_qty_3001: b.stock_qty_3001,
      stock_qty_9005: b.stock_qty_9005,
      stock_qty_total: b.stock_qty_total,
      cash_in_stock: b.cash_in_stock,
      cash_in_stock_m: round2(b.cash_in_stock / 1_000_000),
      sell_through_pct: sellThroughPct,
      stock_cover_months: stockCoverMonths,
      gmroi,
      negative_margin: b.revenue > 0 && marginPct < 0,
      children: sortedChildren,
    };
  });

  // Sort by revenue desc then cash_in_stock desc; cap barcode view at top 120 bubbles for clean SVG rendering
  rawBubbles.sort((a, b) => (b.rev_per_month - a.rev_per_month) || (b.cash_in_stock - a.cash_in_stock));
  const totalGroupsBeforeCap = rawBubbles.length;
  if (groupBy === 'barcode' && rawBubbles.length > 120) {
    rawBubbles = rawBubbles.slice(0, 120);
  }

  // 6. Compute group medians across active bubbles (excluding pure-zero sales when computing sales medians if enough active)
  const activeForMedian = rawBubbles.filter(b => b.rev_per_month > 0 || b.units_per_month > 0);
  const medSource = activeForMedian.length >= 3 ? activeForMedian : rawBubbles;

  const medians = {
    portfolio: {
      x: round2(median(medSource.map(b => b.units_per_month))),
      y: round2(median(medSource.map(b => b.rev_per_month_m))),
    },
    finance: {
      x: round1(median(medSource.map(b => b.sell_through_pct))),
      y: round1(median(medSource.map(b => b.margin_pct))),
    },
    moving: {
      x: round1(median(medSource.filter(b => b.stock_cover_months < 99).map(b => b.stock_cover_months))),
      y: round2(median(medSource.map(b => b.profit_per_month_m))),
    },
    gmroi: {
      x: round2(median(medSource.map(b => b.gmroi))),
      y: round2(median(medSource.map(b => b.profit_per_month_m))),
    },
  };

  const bubbles = rawBubbles.map(b => {
    let quadrant = 'needs_review';
    const xHi = b.units_per_month >= medians.portfolio.x;
    const yHi = b.rev_per_month_m >= medians.portfolio.y;
    if (xHi && yHi) quadrant = 'hero';
    else if (!xHi && yHi) quadrant = 'revenue_driver';
    else if (xHi && !yHi) quadrant = 'traffic_driver';
    else quadrant = 'needs_review';

    const action = classifyActionTag({ ...b, quadrant });
    return {
      ...b,
      quadrant,
      action_code: action.code,
      action_severity: action.severity,
      action_reason: action.reason,
    };
  });

  // 7. KPI Summary
  const sumRev = filteredSkus.reduce((s, r) => s + r.revenue, 0);
  const sumCogs = filteredSkus.reduce((s, r) => s + r.cogs, 0);
  const sumProfit = sumRev - sumCogs;
  const sumUnits = filteredSkus.reduce((s, r) => s + r.units_sold, 0);
  const sumCash = filteredSkus.reduce((s, r) => s + r.cash_in_stock, 0);
  const sumStockQty = filteredSkus.reduce((s, r) => s + r.stock_qty_total, 0);
  const sumRevPerMo = Math.round(sumRev / windowMonthsCount);
  const sumProfitPerMo = Math.round(sumProfit / windowMonthsCount);
  const avgMargin = sumRev > 0 ? round1((sumProfit / sumRev) * 100) : 0;
  const avgSellThrough = (sumUnits + sumStockQty) > 0 ? round1((sumUnits / (sumUnits + sumStockQty)) * 100) : 0;
  const portfolioGmroi = sumCash > 0 ? round2((sumProfitPerMo * 12) / sumCash) : 0;

  const actionCounts = {
    expand_reorder: 0,
    fix_margin: 0,
    overstocked: 0,
    slow_seller: 0,
    wait_for_data: 0,
    healthy: 0,
  };
  for (const b of bubbles) {
    if (actionCounts[b.action_code] !== undefined) actionCounts[b.action_code] += 1;
  }

  const result = {
    meta: {
      period_mode: periodMode,
      period: period || lastWindowMonth,
      months_included: targetMonths,
      window_months: windowMonthsCount,
      period_label: targetMonths.length === 1
        ? `${targetMonths[0].slice(4, 6)}/${targetMonths[0].slice(0, 4)}`
        : `${firstWindowMonth.slice(4, 6)}/${firstWindowMonth.slice(0, 4)} – ${lastWindowMonth.slice(4, 6)}/${lastWindowMonth.slice(0, 4)} (${windowMonthsCount}T)`,
      latest_month_3001: latestMonth3001,
      latest_month_9005: latestMonth9005,
      preset,
      group_by: groupBy,
      hide_seasonal: hideSeasonal,
      min_months: minMonths,
      total_skus: filteredSkus.length,
      total_groups: totalGroupsBeforeCap,
      capped_groups: bubbles.length,
    },
    kpis: {
      revenue_total: sumRev,
      profit_total: sumProfit,
      units_total: sumUnits,
      rev_per_month: sumRevPerMo,
      profit_per_month: sumProfitPerMo,
      margin_pct: avgMargin,
      cash_in_stock: sumCash,
      stock_qty_total: sumStockQty,
      sell_through_pct: avgSellThrough,
      gmroi: portfolioGmroi,
      action_counts: actionCounts,
    },
    medians,
    bubbles,
    category_roles: categoryRoles,
    design_view: designView,
    filters: {
      months: [...allMonths].reverse(),
      quarters: [...allQuarters].reverse(),
      years: [...allYears].reverse(),
      categories: Array.from(categoriesSet).sort(),
      families: Array.from(familiesSet).sort(),
      suppliers: Array.from(suppliersSet).sort(),
    },
  };

  return setServerCache(cacheKey, result, RES_TTL_MS);
}
