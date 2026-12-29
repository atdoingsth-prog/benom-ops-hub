import { dbAll } from '../db.mjs';
import { getOrComputeCache, getServerCache, setServerCache } from './cache.mjs';
import { resolveBusinessModel } from './posCache.mjs';
import { getSlipContextForPerformance } from './salesOverview.mjs';

function round1(n) {
  return Number.isFinite(n) ? Number(n.toFixed(1)) : 0;
}
function round2(n) {
  return Number.isFinite(n) ? Number(n.toFixed(2)) : 0;
}
function pctDelta(cur, prev) {
  if (!Number.isFinite(prev) || Math.abs(prev) < 0.0001) return cur > 0 ? 100 : 0;
  return round1(((cur - prev) / Math.abs(prev)) * 100);
}
function ymToQuarter(ym) {
  const s = String(ym || '');
  if (s.length < 6) return '';
  const y = s.slice(0, 4);
  const m = Number(s.slice(4, 6));
  const q = Math.ceil(m / 3);
  return `${y}-Q${q}`;
}
function formatPeriodLabel(granularity, key, weekStartMap) {
  if (key === 'LAST_30D') return '30 ngày gần nhất (1T)';
  if (key === 'LAST_60D') return '60 ngày gần nhất (2T)';
  if (key === 'LAST_90D') return '90 ngày gần nhất (3T)';
  if (granularity === 'week') {
    const ws = weekStartMap?.get(key) || '';
    return ws ? `${key} (${ws.slice(8, 10)}/${ws.slice(5, 7)})` : key;
  }
  if (granularity === 'month' && /^\d{6}$/.test(key)) {
    return `${key.slice(4, 6)}/${key.slice(0, 4)}`;
  }
  return key;
}

const SERVICE_BARCODES = new Set([
  '2016253896008', '2016253902006', '2016253919004', '2016253926002', '2016253933000', '2016253940008',
  '8935273421196', '8935273421202', '8935273421219',
  '8935273452374', '8935273452381', '8935273452398', '8935273452404', '8935273452411',
  '8935273452428', '8935273452435', '8935273452442', '8935273452459', '8935273452466',
]);

async function loadRawCommercialBase() {
  return getOrComputeCache('sales:perf:raw_base', 15 * 60 * 1000, async () => {
    const [products, erp3001, erp9005Latest, posWeekly, partnerRows, gpAdjRows] = await Promise.all([
    dbAll(`SELECT barcode, name_vn, name_en, category, product_family, product_type, supplier_code, supplier_name, retail_price, cost_price, item_type, min_stock_3001 FROM products`),
    dbAll(`SELECT target_month, barcode, product_name, supplier_code, sales_qty, sales_amt, cogs, close_qty, close_cst, COALESCE(discard_cst, 0) as discard_cst, COALESCE(theft_cst, 0) as theft_cst, COALESCE(loss_cst, 0) as loss_cst FROM erp_snapshots WHERE store_code = '3001'`),
    dbAll(`
      SELECT barcode, close_qty, close_cst
      FROM erp_snapshots
      WHERE store_code = '9005' AND target_month = (SELECT MAX(target_month) FROM erp_snapshots WHERE store_code = '9005')
    `),
    dbAll(`SELECT week_key, week_start, sales_month, barcode, qty, sales_amt, sales_incl, discount_amt, cogs FROM pos_weekly_sales WHERE store_code = '3001'`),
    dbAll(`SELECT code, name FROM partners`),
    dbAll(`SELECT month_ym, claimback_amt, note FROM monthly_gp_adjustments`).catch(() => []),
  ]);

  // Month (YYYYMM) -> Claimback amount map
  const claimbackByYm = new Map();
  const claimbackNoteByYm = new Map();
  for (const row of gpAdjRows || []) {
    const compact = String(row.month_ym || '').replace('-', '').trim();
    if (!compact) continue;
    claimbackByYm.set(compact, Number(row.claimback_amt) || 0);
    if (row.note) claimbackNoteByYm.set(compact, String(row.note));
  }

  // Canonical supplier code -> name map sourced directly from Merchandise Supplier Directory (partners)
  const partnerNameByCode = new Map([
    ['100173', 'KOHNAN (Dụng cụ)'],
    ['990001', 'BENOM NỘI BỘ (Bao bì / DV)'],
    ['100523', 'LÝ GIA VIÊN (HARIO)'],
    ['100820', 'LÝ GIA VIÊN (KINTO)'],
    ['100900', 'INARA'],
  ]);
  for (const pt of partnerRows) {
    const code = String(pt.code || '').trim();
    const name = String(pt.name || '').trim();
    if (!code || !name || partnerNameByCode.has(code)) continue;
    partnerNameByCode.set(code, name);
  }

  const prodMap = new Map();
  for (const p of products) prodMap.set(p.barcode, p);

  const stock9005Map = new Map();
  for (const r of erp9005Latest) {
    stock9005Map.set(r.barcode, { qty: Number(r.close_qty) || 0, cost: Number(r.close_cst) || 0 });
  }

  // Latest month in 3001 for current stock & tied capital
  const monthsSet = new Set();
  const monthRevTotals = new Map();
  for (const r of erp3001) {
    monthsSet.add(r.target_month);
    monthRevTotals.set(r.target_month, (monthRevTotals.get(r.target_month) || 0) + (Number(r.sales_amt) || 0));
  }
  const allMonths = Array.from(monthsSet).sort(); // ascending
  const latestMonth3001 = allMonths[allMonths.length - 1] || '';

  const stock3001Map = new Map();
  const erpFallbackMeta = new Map();
  for (const r of erp3001) {
    if (!erpFallbackMeta.has(r.barcode)) {
      erpFallbackMeta.set(r.barcode, { name: r.product_name || '', supplier: r.supplier_code || '' });
    }
    if (r.target_month === latestMonth3001) {
      stock3001Map.set(r.barcode, { qty: Number(r.close_qty) || 0, cost: Number(r.close_cst) || 0 });
    }
  }

  const weekStartMap = new Map();
  for (const w of posWeekly) {
    if (!weekStartMap.has(w.week_key)) weekStartMap.set(w.week_key, w.week_start || '');
  }
  const allWeeks = Array.from(weekStartMap.keys()).sort();
  const allQuarters = Array.from(new Set(allMonths.map(ymToQuarter).filter(Boolean))).sort();
  const allYears = Array.from(new Set(allMonths.map(m => m.slice(0, 4)).filter(Boolean))).sort();

  // Pick default full month (latest month with meaningful sales > 30M so 1-day partial Dec doesn't look like a crash)
  const fullMonths = allMonths.filter(m => (monthRevTotals.get(m) || 0) > 30000000);
  const defaultMonth = fullMonths[fullMonths.length - 1] || latestMonth3001;

  const base = {
    prodMap,
    partnerNameByCode,
    erpFallbackMeta,
    stock3001Map,
    stock9005Map,
    erp3001,
    posWeekly,
    allWeeks,
    weekStartMap,
    allMonths,
    defaultMonth,
    latestMonth3001,
    allQuarters,
    allYears,
    claimbackByYm,
    claimbackNoteByYm,
  };
  return base;
  });
}

export async function computeSalesPerformance(params = {}) {
  const granularity = ['week', 'month', 'quarter', 'year'].includes(params.granularity) ? params.granularity : 'month';
  const groupBy = ['barcode', 'category', 'supplier', 'family', 'product_type'].includes(params.group_by) ? params.group_by : 'barcode';
  const rawFromIn = String(params.from_date || '').trim();
  const rawToIn = String(params.to_date || '').trim();
  const rawFrom = /^\d{4}-\d{2}-\d{2}$/.test(rawFromIn) ? rawFromIn : (/^\d{4}-\d{2}-\d{2}$/.test(rawToIn) ? rawToIn : '');
  const rawTo = /^\d{4}-\d{2}-\d{2}$/.test(rawToIn) ? rawToIn : rawFrom;
  const hasCustomRange = Boolean(rawFrom && rawTo && rawFrom <= rawTo);
  const perfCacheKey = `sales:perf:res:${granularity}:${params.period || 'DEF'}:${params.compare || 'prev'}:${groupBy}:${params.category || 'ALL'}:${params.supplier || 'ALL'}:${params.family || 'ALL'}:${params.product_type || 'ALL'}:${hasCustomRange ? `${rawFrom}_${rawTo}` : 'NO_RANGE'}`;
  const cachedRes = getServerCache(perfCacheKey);
  if (cachedRes) return cachedRes;
  const categoryFilter = String(params.category || 'ALL').trim();
  const supplierFilter = String(params.supplier || 'ALL').trim();
  const familyFilter = String(params.family || 'ALL').trim();
  const productTypeFilter = String(params.product_type || 'ALL').trim();

  const base = await loadRawCommercialBase();
  const {
    prodMap, partnerNameByCode, erpFallbackMeta, stock3001Map, stock9005Map,
    erp3001, posWeekly, allWeeks, weekStartMap, allMonths,
    defaultMonth, latestMonth3001, allQuarters, allYears,
    claimbackByYm, claimbackNoteByYm,
  } = base;

  const isServiceSku = (bc) => {
    if (SERVICE_BARCODES.has(bc)) return true;
    const p = prodMap.get(bc);
    if (p && p.item_type && p.item_type !== 'PRODUCT') return true;
    return false;
  };

  // Build available periods list (newest first for UI dropdowns)
  const basePeriodsAsc =
    granularity === 'week' ? allWeeks :
    granularity === 'quarter' ? allQuarters :
    granularity === 'year' ? allYears :
    allMonths;

  const available_periods = [
    ...(granularity === 'month'
      ? [
          { key: 'LAST_90D', label: '90 ngày (3 tháng gần nhất)', labelEn: 'Last 90 Days (3M)' },
          { key: 'LAST_60D', label: '60 ngày (2 tháng gần nhất)', labelEn: 'Last 60 Days (2M)' },
          { key: 'LAST_30D', label: '30 ngày (Tháng mới nhất)', labelEn: 'Last 30 Days (1M)' },
        ]
      : []),
    ...[...basePeriodsAsc].reverse().map(k => ({
      key: k,
      label: formatPeriodLabel(granularity, k, weekStartMap),
      labelEn: formatPeriodLabel(granularity, k, weekStartMap),
    })),
  ];

  // Resolve primary period
  let period = String(params.period || '').trim();
  const validKeys = new Set(available_periods.map(p => p.key));
  if (!period || !validKeys.has(period)) {
    if (granularity === 'month') period = defaultMonth;
    else period = basePeriodsAsc[basePeriodsAsc.length - 1] || '';
  }

  // Helper to resolve which raw keys belong to a period token
  const resolveMonthsForToken = (token) => {
    const activeMonths = allMonths.filter(m => m <= latestMonth3001);
    if (token === 'LAST_30D') return activeMonths.slice(-1);
    if (token === 'LAST_60D') return activeMonths.slice(-2);
    if (token === 'LAST_90D') return activeMonths.slice(-3);
    if (granularity === 'month') return [token];
    if (granularity === 'quarter') return activeMonths.filter(m => ymToQuarter(m) === token);
    if (granularity === 'year') return activeMonths.filter(m => m.startsWith(token));
    return [];
  };

  // Resolve comparison period
  let compare = String(params.compare || 'prev').trim();
  if (!compare || compare === 'prev') {
    if (period === 'LAST_30D') {
      compare = allMonths.length >= 2 ? allMonths[allMonths.length - 2] : '';
    } else if (period === 'LAST_60D' || period === 'LAST_90D') {
      compare = 'PREV_WINDOW';
    } else {
      const idx = basePeriodsAsc.indexOf(period);
      compare = idx > 0 ? basePeriodsAsc[idx - 1] : '';
    }
  } else if (compare === 'yoy') {
    if (granularity === 'month' && /^\d{6}$/.test(period)) {
      const target = `${Number(period.slice(0, 4)) - 1}${period.slice(4, 6)}`;
      compare = basePeriodsAsc.includes(target) ? target : '';
    } else if (granularity === 'quarter' && /^\d{4}-Q\d$/.test(period)) {
      const target = `${Number(period.slice(0, 4)) - 1}${period.slice(4)}`;
      compare = basePeriodsAsc.includes(target) ? target : '';
    } else if (granularity === 'week' && /^\d{4}-W\d{2}$/.test(period)) {
      const target = `${Number(period.slice(0, 4)) - 1}${period.slice(4)}`;
      compare = basePeriodsAsc.includes(target) ? target : '';
    } else {
      compare = '';
    }
  } else if (compare === 'none') {
    compare = '';
  }

  const getSkuMeta = (bc) => {
    const p = prodMap.get(bc);
    const fb = erpFallbackMeta.get(bc);
    const supCode = String(p?.supplier_code || fb?.supplier || '').trim();
    const canonicalPartner = supCode ? partnerNameByCode.get(supCode) : '';
    const rawProdSup = String(p?.supplier_name || '').trim();
    const supName =
      canonicalPartner ||
      (rawProdSup && !/^\d{5,7}$/.test(rawProdSup) ? rawProdSup : '') ||
      (supCode ? (partnerNameByCode.get(supCode) || supCode) : 'Khác');
    const resolvedPt = resolveBusinessModel(p?.product_type, supCode, supName);
    return {
      barcode: bc,
      name_vn: p?.name_vn || fb?.name || bc,
      name_en: p?.name_en || '',
      category: p?.category || 'Chưa phân loại',
      product_family: p?.product_family || '',
      product_type: resolvedPt,
      supplier_code: supCode,
      supplier_name: supName,
      retail_price: Number(p?.retail_price) || 0,
      cost_price: Number(p?.cost_price) || 0,
      min_stock_3001: Number(p?.min_stock_3001) || 2,
    };
  };

  // Distinct dropdown filter lists
  const categoriesSet = new Set();
  const suppliersSet = new Set();
  const familiesSet = new Set();
  const productTypesSet = new Set();
  for (const bc of new Set([...prodMap.keys(), ...stock3001Map.keys()])) {
    if (isServiceSku(bc)) continue;
    const m = getSkuMeta(bc);
    if (m.category) categoriesSet.add(m.category);
    if (m.supplier_name) suppliersSet.add(m.supplier_name);
    if (m.product_family) familiesSet.add(m.product_family);
    if (m.product_type) productTypesSet.add(m.product_type);
  }
  const matchesFilters = (meta) => {
    if (categoryFilter !== 'ALL' && (meta.category || 'Chưa phân loại') !== categoryFilter) return false;
    if (supplierFilter !== 'ALL' && (meta.supplier_name || 'Khác') !== supplierFilter) return false;
    if (familyFilter !== 'ALL' && (meta.product_family || 'Chưa gắn Family') !== familyFilter) return false;
    if (productTypeFilter !== 'ALL') {
      const normalizedMetaType = meta.product_type === 'Hàng sản xuất' ? 'Manufacture (benom)' : (meta.product_type || 'Chưa phân loại');
      const normalizedFilter = productTypeFilter === 'Hàng sản xuất' ? 'Manufacture (benom)' : productTypeFilter;
      if (normalizedMetaType !== normalizedFilter) return false;
    }
    return true;
  };

  // Group key helper
  const getGroupKey = (meta) => {
    if (groupBy === 'category') return meta.category || 'Chưa phân loại';
    if (groupBy === 'supplier') return meta.supplier_name || 'Khác';
    if (groupBy === 'family') return meta.product_family || 'Chưa gắn Family';
    if (groupBy === 'product_type') {
      return meta.product_type === 'Hàng sản xuất'
        ? 'Manufacture (benom)'
        : (meta.product_type || 'Chưa phân loại');
    }
    return meta.barcode;
  };

  // Build maps for Current period, Compare period, and Multi-period Trend
  const curAgg = new Map();
  const prevAgg = new Map();
  const trendAgg = new Map(); // periodKey -> { qty, cost, rev, discount }

  const addRecord = (targetMap, key, meta, qty, rev, cost, discount = 0) => {
    let cur = targetMap.get(key);
    if (!cur) {
      cur = {
        key,
        barcode: groupBy === 'barcode' ? meta.barcode : '',
        name: groupBy === 'barcode' ? meta.name_vn : key,
        name_en: groupBy === 'barcode' ? meta.name_en : '',
        category: groupBy === 'category' ? key : meta.category,
        product_family: groupBy === 'barcode' ? meta.product_family : '',
        supplier_code: groupBy !== 'category' ? meta.supplier_code : '',
        supplier: groupBy === 'supplier' ? key : meta.supplier_name,
        retail_price: groupBy === 'barcode' ? meta.retail_price : 0,
        qty: 0,
        rev: 0,
        cost: 0,
        discount: 0,
        sku_set: new Set(),
      };
      targetMap.set(key, cur);
    }
    cur.qty += qty;
    cur.rev += rev;
    cur.cost += cost;
    cur.discount += discount;
    if (qty > 0) cur.sku_set.add(meta.barcode);
  };

  const addTrend = (pKey, qty, rev, cost, lossCst = 0) => {
    let t = trendAgg.get(pKey);
    if (!t) {
      t = { period: pKey, label: formatPeriodLabel(granularity, pKey, weekStartMap), qty: 0, rev: 0, cost: 0, loss_cst: 0, claimback: 0 };
      trendAgg.set(pKey, t);
    }
    t.qty += qty;
    t.rev += rev;
    t.cost += cost;
    t.loss_cst += lossCst;
  };

  // Track Discard/Theft (Loss Cst from Kohnan Cloud) and Claimback for official GP% = (SALE - COGS - DISCARD/THEFT + CLAIMBACK) / SALE
  const isUnfilteredStore = categoryFilter === 'ALL' && supplierFilter === 'ALL' && familyFilter === 'ALL' && productTypeFilter === 'ALL';
  let totLossCst = 0, totDiscardCst = 0, totTheftCst = 0, prevLossCst = 0;
  let totClaimback = 0, prevClaimback = 0;
  let activeClaimbackYm = '';
  let activeClaimbackNote = '';

  // Dimension breakdowns for charts (Category, Family Product, Traffic Builder vs Manufacture, Supplier)
  const bdCategory = new Map();
  const bdFamily = new Map();
  const bdProductType = new Map();
  const bdSupplier = new Map();
  const addBreakdown = (map, rawKey, fallback, isPrev, qty, rev, cost) => {
    const key = String(rawKey || '').trim() || fallback;
    let b = map.get(key);
    if (!b) {
      b = { key, name: key, qty: 0, rev: 0, cost: 0, prev_qty: 0, prev_rev: 0, prev_cost: 0 };
      map.set(key, b);
    }
    if (isPrev) {
      b.prev_qty += qty;
      b.prev_rev += rev;
      b.prev_cost += cost;
    } else {
      b.qty += qty;
      b.rev += rev;
      b.cost += cost;
    }
  };
  const addAllBreakdowns = (meta, isPrev, qty, rev, cost) => {
    addBreakdown(bdCategory, meta.category, 'Chưa phân loại', isPrev, qty, rev, cost);
    addBreakdown(bdFamily, meta.product_family, 'Chưa gắn Family', isPrev, qty, rev, cost);
    const pt = meta.product_type === 'Hàng sản xuất'
      ? 'Manufacture (benom)'
      : (meta.product_type || 'Chưa phân loại');
    addBreakdown(bdProductType, pt, 'Chưa phân loại', isPrev, qty, rev, cost);
    addBreakdown(bdSupplier, meta.supplier_name, 'Khác', isPrev, qty, rev, cost);
  };

  if (hasCustomRange) {
    period = `${rawFrom} → ${rawTo}`;
    const tFrom = Date.parse(`${rawFrom}T00:00:00Z`);
    const tTo = Date.parse(`${rawTo}T00:00:00Z`);
    const spanDays = Math.max(1, Math.round((tTo - tFrom) / 86400000) + 1);
    const prevTo = new Date(tFrom - 86400000).toISOString().slice(0, 10);
    const prevFrom = new Date(tFrom - spanDays * 86400000).toISOString().slice(0, 10);
    compare = params.compare === 'none' ? '' : `${prevFrom} → ${prevTo}`;

    const slipRows = await dbAll(
      `SELECT sales_day, net_sales_excl_tax, items_json, items_summary FROM pos_slips WHERE sales_day >= ? AND sales_day <= ?`,
      [compare ? prevFrom : rawFrom, rawTo]
    );

    // Build normalized product name -> barcode lookup so items_summary ("Name (xQty), ...") resolves cleanly
    const normName = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
    const nameToBarcode = new Map();
    for (const [bc, p] of prodMap.entries()) {
      if (p.name_vn) nameToBarcode.set(normName(p.name_vn), bc);
      if (p.name_en) nameToBarcode.set(normName(p.name_en), bc);
    }
    for (const [bc, fb] of erpFallbackMeta.entries()) {
      if (fb.name && !nameToBarcode.has(normName(fb.name))) nameToBarcode.set(normName(fb.name), bc);
    }

    let usedSlips = false;
    for (const sr of slipRows) {
      const inCur = sr.sales_day >= rawFrom && sr.sales_day <= rawTo;
      const inPrev = compare && sr.sales_day >= prevFrom && sr.sales_day <= prevTo;
      if (!inCur && !inPrev) continue;

      let items = [];
      if (sr.items_json) {
        try { items = JSON.parse(sr.items_json); } catch { items = []; }
      }

      if (Array.isArray(items) && items.length > 0) {
        usedSlips = true;
        for (const it of items) {
          const bc = String(it.barcode || '').trim();
          if (!bc || isServiceSku(bc)) continue;
          const meta = getSkuMeta(bc);
          if (!matchesFilters(meta)) continue;
          const qty = Number(it.qty) || 0;
          if (qty === 0) continue;
          const rev = Number(it.net_excl) || Math.round((Number(it.net_incl || it.amount || 0)) / 1.08);
          const cost = Math.round(qty * (meta.cost_price || 0));
          const disc = Number(it.discount || 0);
          const gk = getGroupKey(meta);
          if (inCur) {
            addRecord(curAgg, gk, meta, qty, rev, cost, disc);
            addAllBreakdowns(meta, false, qty, rev, cost);
            addTrend(sr.sales_day, qty, rev, cost);
          }
          if (inPrev) {
            addRecord(prevAgg, gk, meta, qty, rev, cost, disc);
            addAllBreakdowns(meta, true, qty, rev, cost);
          }
        }
      } else if (sr.items_summary && String(sr.items_summary).trim()) {
        // Parse "Product A (x2), Product B (x1)" and allocate slip net_sales_excl_tax proportionally by retail_price * qty
        const parts = String(sr.items_summary).split(/,\s*(?=[^,]*?\(x-?\d+)/i);
        const parsedLines = [];
        for (const rawPart of parts) {
          const m = rawPart.trim().match(/^(.+?)\s*\(x(-?\d+)\)\s*$/i);
          if (!m) continue;
          const pNameStr = m[1].trim();
          const qty = Number(m[2]) || 0;
          if (qty === 0) continue;
          const bc = nameToBarcode.get(normName(pNameStr));
          if (!bc || isServiceSku(bc)) continue;
          const meta = getSkuMeta(bc);
          const weight = Math.max(1, (meta.retail_price || meta.cost_price || 100000) * Math.abs(qty));
          parsedLines.push({ meta, qty, weight });
        }
        if (parsedLines.length > 0) {
          usedSlips = true;
          const totalWeight = parsedLines.reduce((s, l) => s + l.weight, 0) || 1;
          const slipNet = Number(sr.net_sales_excl_tax) || 0;
          for (const ln of parsedLines) {
            if (!matchesFilters(ln.meta)) continue;
            const rev = Math.round(slipNet * (ln.weight / totalWeight));
            const cost = Math.round(ln.qty * (ln.meta.cost_price || 0));
            const gk = getGroupKey(ln.meta);
            if (inCur) {
              addRecord(curAgg, gk, ln.meta, ln.qty, rev, cost, 0);
              addAllBreakdowns(ln.meta, false, ln.qty, rev, cost);
              addTrend(sr.sales_day, ln.qty, rev, cost);
            }
            if (inPrev) {
              addRecord(prevAgg, gk, ln.meta, ln.qty, rev, cost, 0);
              addAllBreakdowns(ln.meta, true, ln.qty, rev, cost);
            }
          }
        }
      }
    }

    if (!usedSlips) {
      for (const r of posWeekly) {
        if (isServiceSku(r.barcode)) continue;
        const ws = String(r.week_start || '');
        if (!ws) continue;
        const meta = getSkuMeta(r.barcode);
        if (!matchesFilters(meta)) continue;
        const qty = Number(r.qty) || 0;
        const rev = Number(r.sales_amt) || 0;
        const cost = Number(r.cogs) || 0;
        const disc = Number(r.discount_amt) || 0;
        const gk = getGroupKey(meta);
        if (ws >= rawFrom && ws <= rawTo) {
          addRecord(curAgg, gk, meta, qty, rev, cost, disc);
          addAllBreakdowns(meta, false, qty, rev, cost);
          addTrend(r.week_key, qty, rev, cost);
        } else if (compare && ws >= prevFrom && ws <= prevTo) {
          addRecord(prevAgg, gk, meta, qty, rev, cost, disc);
          addAllBreakdowns(meta, true, qty, rev, cost);
        }
      }
    }
  } else if (granularity === 'week') {
    for (const r of posWeekly) {
      if (isServiceSku(r.barcode)) continue;
      const meta = getSkuMeta(r.barcode);
      if (!matchesFilters(meta)) continue;

      const qty = Number(r.qty) || 0;
      const rev = Number(r.sales_amt) || 0;
      const cost = Number(r.cogs) || 0;
      const disc = Number(r.discount_amt) || 0;

      addTrend(r.week_key, qty, rev, cost);
      const gk = getGroupKey(meta);
      if (r.week_key === period) {
        addRecord(curAgg, gk, meta, qty, rev, cost, disc);
        addAllBreakdowns(meta, false, qty, rev, cost);
      }
      if (compare && r.week_key === compare) {
        addRecord(prevAgg, gk, meta, qty, rev, cost, disc);
        addAllBreakdowns(meta, true, qty, rev, cost);
      }
    }
  } else {
    const curMonthsSet = new Set(resolveMonthsForToken(period));
    let prevMonthsSet = new Set();
    if (compare === 'PREV_WINDOW') {
      const span = period === 'LAST_90D' ? 3 : 2;
      const idxEnd = allMonths.length - span;
      prevMonthsSet = new Set(allMonths.slice(Math.max(0, idxEnd - span), Math.max(0, idxEnd)));
    } else if (compare) {
      prevMonthsSet = new Set(resolveMonthsForToken(compare));
    }

    for (const r of erp3001) {
      if (isServiceSku(r.barcode)) continue;
      const meta = getSkuMeta(r.barcode);
      if (!matchesFilters(meta)) continue;

      const qty = Number(r.sales_qty) || 0;
      const rev = Number(r.sales_amt) || 0;
      const cost = Number(r.cogs) || 0;
      const lossCst = Number(r.loss_cst) || 0;
      const discardCst = Number(r.discard_cst) || 0;
      const theftCst = Number(r.theft_cst) || 0;

      const tKey =
        granularity === 'quarter' ? ymToQuarter(r.target_month) :
        granularity === 'year' ? r.target_month.slice(0, 4) :
        r.target_month;
      addTrend(tKey, qty, rev, cost, lossCst);

      const gk = getGroupKey(meta);
      if (curMonthsSet.has(r.target_month)) {
        addRecord(curAgg, gk, meta, qty, rev, cost, 0);
        addAllBreakdowns(meta, false, qty, rev, cost);
        totLossCst += lossCst;
        totDiscardCst += discardCst;
        totTheftCst += theftCst;
      }
      if (prevMonthsSet.has(r.target_month)) {
        addRecord(prevAgg, gk, meta, qty, rev, cost, 0);
        addAllBreakdowns(meta, true, qty, rev, cost);
        prevLossCst += lossCst;
      }
    }

    if (isUnfilteredStore && claimbackByYm) {
      for (const m of curMonthsSet) totClaimback += Number(claimbackByYm.get(m) || 0);
      for (const m of prevMonthsSet) prevClaimback += Number(claimbackByYm.get(m) || 0);
      if (curMonthsSet.size === 1) {
        const onlyM = Array.from(curMonthsSet)[0];
        activeClaimbackYm = `${onlyM.slice(0, 4)}-${onlyM.slice(4, 6)}`;
        activeClaimbackNote = claimbackNoteByYm?.get(onlyM) || '';
      }
      // Attach monthly claimback to trend buckets
      for (const [m, amt] of claimbackByYm.entries()) {
        if (!amt) continue;
        const tk = granularity === 'quarter' ? ymToQuarter(m) : granularity === 'year' ? m.slice(0, 4) : m;
        const tb = trendAgg.get(tk);
        if (tb) tb.claimback += amt;
      }
    }
  }

  // Aggregate current stock (Store 3001 & DC 9005) per group key so slow-moving SKUs (0 sales, stock > 0) are ALWAYS included!
  const invByGroup = new Map();
  const allStockBarcodes = new Set([...stock3001Map.keys(), ...stock9005Map.keys()]);
  for (const bc of allStockBarcodes) {
    if (isServiceSku(bc)) continue;
    const meta = getSkuMeta(bc);
    if (!matchesFilters(meta)) continue;

    const s3 = stock3001Map.get(bc) || { qty: 0, cost: 0 };
    const s9 = stock9005Map.get(bc) || { qty: 0, cost: 0 };
    if (s3.qty <= 0 && s9.qty <= 0 && !curAgg.has(getGroupKey(meta)) && !prevAgg.has(getGroupKey(meta))) continue;

    const gk = getGroupKey(meta);
    let inv = invByGroup.get(gk);
    if (!inv) {
      inv = {
        meta,
        stock_3001: 0,
        stock_9005: 0,
        inv_cost_3001: 0,
        inv_cost_9005: 0,
        total_skus: 0,
        slow_skus: 0,
      };
      invByGroup.set(gk, inv);
    }
    inv.stock_3001 += Math.max(0, s3.qty);
    inv.stock_9005 += Math.max(0, s9.qty);
    inv.inv_cost_3001 += Math.max(0, s3.cost);
    inv.inv_cost_9005 += Math.max(0, s9.cost);
    if (s3.qty > 0 || s9.qty > 0) inv.total_skus += 1;
  }

  // Track slow SKU count per category/supplier (in stock at 3001, 0 sales in current period)
  const soldBarcodesInPeriod = new Set();
  if (hasCustomRange) {
    for (const agg of curAgg.values()) {
      for (const bc of agg.sku_set || []) soldBarcodesInPeriod.add(bc);
    }
  } else if (granularity === 'week') {
    for (const r of posWeekly) {
      if (r.week_key === period && Number(r.qty) > 0) soldBarcodesInPeriod.add(r.barcode);
    }
  } else {
    const curMonthsSet = new Set(resolveMonthsForToken(period));
    for (const r of erp3001) {
      if (curMonthsSet.has(r.target_month) && Number(r.sales_qty) > 0) soldBarcodesInPeriod.add(r.barcode);
    }
  }
  for (const [bc, s3] of stock3001Map.entries()) {
    if (s3.qty <= 0 || isServiceSku(bc) || soldBarcodesInPeriod.has(bc)) continue;
    const meta = getSkuMeta(bc);
    if (!matchesFilters(meta)) continue;
    const inv = invByGroup.get(getGroupKey(meta));
    if (inv) inv.slow_skus += 1;
  }

  // Merge all keys from curAgg, prevAgg, and invByGroup
  const allKeys = new Set([...curAgg.keys(), ...prevAgg.keys(), ...invByGroup.keys()]);

  // First pass: calculate grand totals for % share denominators
  let totQty = 0, totCost = 0, totRev = 0, totProfit = 0, totDisc = 0;
  let prevTotQty = 0, prevTotCost = 0, prevTotRev = 0, prevTotProfit = 0;
  let totInv3001 = 0, totInv9005 = 0, totStock3001 = 0, totStock9005 = 0;

  const rawRows = [];
  for (const gk of allKeys) {
    const c = curAgg.get(gk);
    const p = prevAgg.get(gk);
    const inv = invByGroup.get(gk);
    const meta = inv?.meta || (c ? {
      barcode: c.barcode, name_vn: c.name, name_en: c.name_en,
      category: c.category, product_family: c.product_family,
      supplier_code: c.supplier_code, supplier_name: c.supplier, retail_price: c.retail_price,
    } : {
      barcode: p?.barcode || '', name_vn: p?.name || gk, name_en: p?.name_en || '',
      category: p?.category || '', product_family: p?.product_family || '',
      supplier_code: p?.supplier_code || '', supplier_name: p?.supplier || '', retail_price: p?.retail_price || 0,
    });

    const qty = Number(c?.qty || 0);
    const rev = Number(c?.rev || 0);
    const cost = Number(c?.cost || 0);
    const profit = rev - cost;
    const discount = Number(c?.discount || 0);

    const prev_qty = Number(p?.qty || 0);
    const prev_rev = Number(p?.rev || 0);
    const prev_cost = Number(p?.cost || 0);
    const prev_profit = prev_rev - prev_cost;

    const s3q = Number(inv?.stock_3001 || 0);
    const s9q = Number(inv?.stock_9005 || 0);
    const inv3 = Number(inv?.inv_cost_3001 || 0);
    const inv9 = Number(inv?.inv_cost_9005 || 0);

    // Keep rows that have either current sales, compare sales, or active inventory
    if (qty === 0 && rev === 0 && prev_qty === 0 && prev_rev === 0 && s3q <= 0 && s9q <= 0) continue;

    totQty += qty;
    totRev += rev;
    totCost += cost;
    totProfit += profit;
    totDisc += discount;

    prevTotQty += prev_qty;
    prevTotRev += prev_rev;
    prevTotCost += prev_cost;
    prevTotProfit += prev_profit;

    totInv3001 += inv3;
    totInv9005 += inv9;
    totStock3001 += s3q;
    totStock9005 += s9q;

    rawRows.push({
      key: gk,
      barcode: groupBy === 'barcode' ? meta.barcode : '',
      name: groupBy === 'barcode' ? meta.name_vn : gk,
      name_en: groupBy === 'barcode' ? meta.name_en : '',
      category: groupBy === 'category' ? gk : meta.category,
      product_family: groupBy === 'barcode' ? meta.product_family : '',
      supplier_code: groupBy !== 'category' ? meta.supplier_code : '',
      supplier: groupBy === 'supplier' ? gk : meta.supplier_name,
      retail_price: groupBy === 'barcode' ? meta.retail_price : 0,
      qty: Math.round(qty),
      prev_qty: Math.round(prev_qty),
      rev: Math.round(rev),
      prev_rev: Math.round(prev_rev),
      cost: Math.round(cost),
      prev_cost: Math.round(prev_cost),
      profit: Math.round(profit),
      prev_profit: Math.round(prev_profit),
      discount: Math.round(discount),
      stock_3001: Math.round(s3q),
      stock_9005: Math.round(s9q),
      total_stock: Math.round(s3q + s9q),
      inv_cost_3001: Math.round(inv3),
      inv_cost_9005: Math.round(inv9),
      total_inv_cost: Math.round(inv3 + inv9),
      sku_count: inv?.total_skus || (groupBy === 'barcode' ? 1 : c?.sku_set?.size || 0),
      active_sold_skus: c?.sku_set?.size || (qty > 0 ? 1 : 0),
      slow_skus: inv?.slow_skus || (qty <= 0 && s3q > 0 ? 1 : 0),
    });
  }

  // Benchmarks for BCG quadrant classification (Median avoids outlier skew from luxury sofas)
  const soldRows = rawRows.filter(r => r.qty > 0 && r.rev > 0);
  const avgSoldRev = soldRows.length ? soldRows.reduce((s, r) => s + r.rev, 0) / soldRows.length : 0;
  const sortedRevs = soldRows.map(r => r.rev).sort((a, b) => a - b);
  const midIdx = Math.floor(sortedRevs.length / 2);
  const medianSoldRev = sortedRevs.length === 0
    ? 0
    : (sortedRevs.length % 2 === 1 ? sortedRevs[midIdx] : (sortedRevs[midIdx - 1] + sortedRevs[midIdx]) / 2);
  const bcgRevBench = medianSoldRev > 0 ? medianSoldRev : avgSoldRev;
  const overallMarginPct = totRev > 0 ? (totProfit / totRev) * 100 : 0;

  // Time span multiplier for annualized GMROI & inventory Weeks-of-Cover
  const curMonthsCount = granularity === 'week' ? 0 : Math.max(1, resolveMonthsForToken(period).length);
  const periodWeeks = granularity === 'week' ? 1 : (curMonthsCount * (52 / 12));
  const annualMultiplier = granularity === 'week' ? 52 : (12 / curMonthsCount);

  const rows = rawRows.map(r => {
    const avg_price = r.qty > 0 ? Math.round(r.rev / r.qty) : 0;
    const prev_avg_price = r.prev_qty > 0 ? Math.round(r.prev_rev / r.prev_qty) : 0;
    const margin_pct = r.rev > 0 ? round1((r.profit / r.rev) * 100) : 0;
    const prev_margin_pct = r.prev_rev > 0 ? round1((r.prev_profit / r.prev_rev) * 100) : 0;
    const rev_to_cost_x = r.cost > 0 ? round2(r.rev / r.cost) : 0;
    const rev_to_cost_pct = r.cost > 0 ? round1((r.rev / r.cost) * 100) : 0;
    const prev_rev_to_cost_pct = r.prev_cost > 0 ? round1((r.prev_rev / r.prev_cost) * 100) : 0;
    const gmroi_pct = r.total_inv_cost > 0 ? round1((r.profit / r.total_inv_cost) * 100) : 0;
    const annualized_gmroi_pct = r.total_inv_cost > 0 ? round1(gmroi_pct * annualMultiplier) : 0;
    const totalStockUnits = (r.stock_3001 || 0) + (r.stock_9005 || 0);
    const weeklyVel = r.qty > 0 && periodWeeks > 0 ? (r.qty / periodWeeks) : 0;
    const weeks_of_cover = weeklyVel > 0 ? round1(totalStockUnits / weeklyVel) : null;

    // Promo / Realized discount vs Retail Price (or POS discount)
    let promo_gap_pct = 0;
    if (r.discount > 0 && (r.rev + r.discount) > 0) {
      promo_gap_pct = round1((r.discount / (r.rev + r.discount)) * 100);
    } else if (r.retail_price > 0 && avg_price > 0) {
      // retail_price is VAT-incl (~1.08x), compare gently against retail_price / 1.08
      const retailExcl = r.retail_price / 1.08;
      if (retailExcl > avg_price) promo_gap_pct = round1(((retailExcl - avg_price) / retailExcl) * 100);
    }

    let bcg_quadrant = 'DOG';
    if (r.qty <= 0 && r.stock_3001 > 0) bcg_quadrant = 'SLOW_MOVING';
    else if (r.qty <= 0) bcg_quadrant = 'INACTIVE';
    else if (r.rev >= bcgRevBench && margin_pct >= overallMarginPct) bcg_quadrant = 'STAR';
    else if (r.rev >= bcgRevBench && margin_pct < overallMarginPct) bcg_quadrant = 'CASH_COW';
    else if (r.rev < bcgRevBench && margin_pct >= overallMarginPct) bcg_quadrant = 'QUESTION';
    else bcg_quadrant = 'DOG';

    return {
      ...r,
      avg_price,
      prev_avg_price,
      price_delta_pct: pctDelta(avg_price, prev_avg_price),
      promo_gap_pct,
      qty_delta_pct: pctDelta(r.qty, r.prev_qty),
      rev_delta_pct: pctDelta(r.rev, r.prev_rev),
      cost_delta_pct: pctDelta(r.cost, r.prev_cost),
      profit_delta_pct: pctDelta(r.profit, r.prev_profit),
      qty_share_pct: totQty > 0 ? round2((r.qty / totQty) * 100) : 0,
      rev_share_pct: totRev > 0 ? round2((r.rev / totRev) * 100) : 0,
      cost_share_pct: totCost > 0 ? round2((r.cost / totCost) * 100) : 0,
      profit_share_pct: totProfit > 0 ? round2((r.profit / totProfit) * 100) : 0,
      margin_pct,
      prev_margin_pct,
      margin_delta_pp: round1(margin_pct - prev_margin_pct),
      rev_to_cost_x,
      rev_to_cost_pct,
      prev_rev_to_cost_pct,
      rev_to_cost_delta_pp: round1(rev_to_cost_pct - prev_rev_to_cost_pct),
      gmroi_pct,
      annualized_gmroi_pct,
      weeks_of_cover,
      bcg_quadrant,
    };
  });

  // Totals & Averages — Official GP% = (SALE - COGS - DISCARD/THEFT + CLAIMBACK) / SALE
  const totInvAll = totInv3001 + totInv9005;
  const weightedAvgPrice = totQty > 0 ? Math.round(totRev / totQty) : 0;
  const prevWeightedAvgPrice = prevTotQty > 0 ? Math.round(prevTotRev / prevTotQty) : 0;
  const totNetGp = totProfit - totLossCst + totClaimback;
  const prevNetGp = prevTotProfit - prevLossCst + prevClaimback;
  const overallNetMarginPct = totRev > 0 ? (totNetGp / totRev) * 100 : 0;
  const prevOverallMargin = prevTotRev > 0 ? round1((prevNetGp / prevTotRev) * 100) : 0;
  const overallRevToCostPct = totCost > 0 ? round1((totRev / totCost) * 100) : 0;
  const prevRevToCostPct = prevTotCost > 0 ? round1((prevTotRev / prevTotCost) * 100) : 0;

  const totals = {
    row_count: rows.length,
    sold_row_count: soldRows.length,
    slow_row_count: rows.filter(r => r.bcg_quadrant === 'SLOW_MOVING').length,
    slow_tied_capital: Math.round(rows.filter(r => r.bcg_quadrant === 'SLOW_MOVING').reduce((s, r) => s + r.inv_cost_3001, 0)),
    qty: Math.round(totQty),
    prev_qty: Math.round(prevTotQty),
    qty_delta_pct: pctDelta(totQty, prevTotQty),
    avg_price: weightedAvgPrice,
    prev_avg_price: prevWeightedAvgPrice,
    price_delta_pct: pctDelta(weightedAvgPrice, prevWeightedAvgPrice),
    cost: Math.round(totCost),
    prev_cost: Math.round(prevTotCost),
    cost_delta_pct: pctDelta(totCost, prevTotCost),
    rev: Math.round(totRev),
    prev_rev: Math.round(prevTotRev),
    rev_delta_pct: pctDelta(totRev, prevTotRev),
    gp_cogs: Math.round(totProfit),
    margin_cogs_pct: round1(overallMarginPct),
    loss_cst: Math.round(totLossCst),
    discard_cst: Math.round(totDiscardCst),
    theft_cst: Math.round(totTheftCst),
    claimback_amt: Math.round(totClaimback),
    claimback_ym: activeClaimbackYm,
    claimback_note: activeClaimbackNote,
    profit: Math.round(totNetGp),
    prev_profit: Math.round(prevNetGp),
    profit_delta_pct: pctDelta(totNetGp, prevNetGp),
    discount: Math.round(totDisc),
    margin_pct: round1(overallNetMarginPct),
    prev_margin_pct: prevOverallMargin,
    margin_delta_pp: round1(overallNetMarginPct - prevOverallMargin),
    rev_to_cost_x: totCost > 0 ? round2(totRev / totCost) : 0,
    rev_to_cost_pct: overallRevToCostPct,
    prev_rev_to_cost_pct: prevRevToCostPct,
    rev_to_cost_delta_pp: round1(overallRevToCostPct - prevRevToCostPct),
    stock_3001: Math.round(totStock3001),
    stock_9005: Math.round(totStock9005),
    inv_cost_3001: Math.round(totInv3001),
    inv_cost_9005: Math.round(totInv9005),
    total_inv_cost: Math.round(totInvAll),
    gmroi_pct: totInvAll > 0 ? round1((totNetGp / totInvAll) * 100) : 0,
    annualized_gmroi_pct: totInvAll > 0 ? round1(((totNetGp / totInvAll) * 100) * annualMultiplier) : 0,
    annual_multiplier: Number(annualMultiplier.toFixed(2)),
    period_weeks: round1(periodWeeks),
  };

  const activeForAvg = rows.filter(r => r.qty > 0);
  const nAvg = activeForAvg.length || 1;
  const averages = {
    active_count: activeForAvg.length,
    qty: round1(activeForAvg.reduce((s, r) => s + r.qty, 0) / nAvg),
    avg_price: Math.round(activeForAvg.reduce((s, r) => s + r.avg_price, 0) / nAvg),
    cost: Math.round(activeForAvg.reduce((s, r) => s + r.cost, 0) / nAvg),
    rev: Math.round(activeForAvg.reduce((s, r) => s + r.rev, 0) / nAvg),
    profit: Math.round(activeForAvg.reduce((s, r) => s + r.profit, 0) / nAvg),
    margin_pct: round1(activeForAvg.reduce((s, r) => s + r.margin_pct, 0) / nAvg),
    rev_to_cost_pct: round1(activeForAvg.reduce((s, r) => s + r.rev_to_cost_pct, 0) / nAvg),
    rev_to_cost_x: round2(activeForAvg.reduce((s, r) => s + r.rev_to_cost_x, 0) / nAvg),
  };

  // BCG Summary counts
  const bcg_counts = {
    STAR: rows.filter(r => r.bcg_quadrant === 'STAR').length,
    CASH_COW: rows.filter(r => r.bcg_quadrant === 'CASH_COW').length,
    QUESTION: rows.filter(r => r.bcg_quadrant === 'QUESTION').length,
    DOG: rows.filter(r => r.bcg_quadrant === 'DOG').length,
    SLOW_MOVING: rows.filter(r => r.bcg_quadrant === 'SLOW_MOVING').length,
  };

  // Multi-period Trend (chronological)
  const trend = Array.from(trendAgg.values())
    .sort((a, b) => a.period.localeCompare(b.period))
    .map(t => {
      const prof = t.rev - t.cost - (t.loss_cst || 0) + (t.claimback || 0);
      return {
        period: t.period,
        label: t.label,
        qty: Math.round(t.qty),
        cost: Math.round(t.cost),
        rev: Math.round(t.rev),
        loss_cst: Math.round(t.loss_cst || 0),
        claimback_amt: Math.round(t.claimback || 0),
        profit: Math.round(prof),
        rev_m: round1(t.rev / 1e6),
        cost_m: round1(t.cost / 1e6),
        profit_m: round1(prof / 1e6),
        avg_price: t.qty > 0 ? Math.round(t.rev / t.qty) : 0,
        margin_pct: t.rev > 0 ? round1((prof / t.rev) * 100) : 0,
        rev_to_cost_pct: t.cost > 0 ? round1((t.rev / t.cost) * 100) : 0,
      };
    });

  // Sort default: Rev desc, then Slow tied capital desc
  rows.sort((a, b) => b.rev - a.rev || b.inv_cost_3001 - a.inv_cost_3001);

  // Cross-module bridge: POS Slips & Customers context for the active timeframe
  const periodMonthsForSlips = granularity === 'week' ? [] : resolveMonthsForToken(period);
  const rawSlipCtx = await getSlipContextForPerformance(granularity, period, periodMonthsForSlips).catch(() => null);
  const slip_context = rawSlipCtx
    ? {
        ...rawSlipCtx,
        profit_per_slip: rawSlipCtx.slips > 0 ? Math.round((totals.profit || 0) / rawSlipCtx.slips) : 0,
        rev_excl_per_slip: rawSlipCtx.slips > 0 ? Math.round((totals.rev || 0) / rawSlipCtx.slips) : 0,
      }
    : null;

  const finalizeBreakdown = (map) =>
    Array.from(map.values())
      .map(b => {
        const profit = b.rev - b.cost;
        const prevProfit = b.prev_rev - b.prev_cost;
        return {
          key: b.key,
          name: b.name,
          qty: Math.round(b.qty),
          prev_qty: Math.round(b.prev_qty),
          rev: Math.round(b.rev),
          prev_rev: Math.round(b.prev_rev),
          cost: Math.round(b.cost),
          prev_cost: Math.round(b.prev_cost),
          profit: Math.round(profit),
          prev_profit: Math.round(prevProfit),
          avg_price: b.qty > 0 ? Math.round(b.rev / b.qty) : 0,
          prev_avg_price: b.prev_qty > 0 ? Math.round(b.prev_rev / b.prev_qty) : 0,
          margin_pct: b.rev > 0 ? round1((profit / b.rev) * 100) : 0,
          prev_margin_pct: b.prev_rev > 0 ? round1((prevProfit / b.prev_rev) * 100) : 0,
        };
      })
      .filter(b => b.rev > 0 || b.prev_rev > 0 || b.qty > 0 || b.prev_qty > 0)
      .sort((a, b) => b.rev - a.rev);

  const chart_breakdowns = {
    category: finalizeBreakdown(bdCategory),
    family: finalizeBreakdown(bdFamily),
    product_type: finalizeBreakdown(bdProductType),
    supplier: finalizeBreakdown(bdSupplier),
  };

  return setServerCache(perfCacheKey, {
    granularity,
    period,
    period_label: formatPeriodLabel(granularity, period, weekStartMap),
    compare,
    compare_label: compare === 'PREV_WINDOW'
      ? 'Kỳ liền trước (cùng độ dài)'
      : (compare ? formatPeriodLabel(granularity, compare, weekStartMap) : ''),
    group_by: groupBy,
    filters: {
      categories: Array.from(categoriesSet).sort(),
      suppliers: Array.from(suppliersSet).sort(),
      families: Array.from(familiesSet).sort(),
      product_types: Array.from(productTypesSet).sort(),
    },
    available_periods,
    totals,
    averages,
    bcg_counts,
    bcg_thresholds: {
      avg_sold_rev: Math.round(avgSoldRev),
      median_sold_rev: Math.round(medianSoldRev),
      overall_margin_pct: round1(overallMarginPct),
      sold_count: soldRows.length,
    },
    annual_multiplier: Number(annualMultiplier.toFixed(2)),
    period_weeks: round1(periodWeeks),
    slip_context,
    chart_breakdowns,
    trend,
    rows,
  }, 300000);
}
