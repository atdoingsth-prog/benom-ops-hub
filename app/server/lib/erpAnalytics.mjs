import { dbAll, dbGet, isSofaProduct } from '../db.mjs';
import { getServerCache, getVnShiftedDate, setServerCache } from './cache.mjs';
import { num } from './helpers.mjs';

export const SEASON_PROFILES = {
  NORMAL: {
    id: 'NORMAL',
    label: 'Ngày thường (Chuẩn)',
    multipliers: { A: 1.0, B: 1.0, C: 1.0 },
    extraLeadDays: 0,
    description: 'Tối ưu vòng quay vốn ngày thường dựa trên sức bán thực tế 3–6 tháng.',
  },
  PEAK_BF: {
    id: 'PEAK_BF',
    label: 'Black Friday / Cuối năm',
    multipliers: { A: 1.45, B: 1.35, C: 1.15 },
    extraLeadDays: 3,
    description: 'Ưu tiên tăng +35% đến +45% tồn kho an toàn & +3 ngày đệm cho mùa sale cuối năm.',
  },
  PEAK_TET: {
    id: 'PEAK_TET',
    label: 'Cao điểm Tết Nguyên Đán',
    multipliers: { A: 1.65, B: 1.5, C: 1.25 },
    extraLeadDays: 10,
    description: 'Ưu tiên tăng +50% đến +65% tồn kho an toàn & +10 ngày đệm lịch nghỉ Tết của xưởng/NCC.',
  },
};

export function normSupKey(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

export function getSuggestedSeason() {
  const m = getVnShiftedDate().getUTCMonth() + 1;
  if (m === 11) return 'PEAK_BF';
  if (m === 12 || m === 1) return 'PEAK_TET';
  return 'NORMAL';
}

function resolvePartnerForProduct(p, partnerByCode, partnerByNorm, partnersList) {
  const code = String(p.supplier_code || '').trim();
  if (code && partnerByCode.has(code)) return partnerByCode.get(code);
  const supNorm = normSupKey(p.supplier_name);
  if (supNorm && partnerByNorm.has(supNorm)) return partnerByNorm.get(supNorm);
  if (supNorm.length >= 4) {
    for (const pt of partnersList) {
      const pNorm = normSupKey(pt.name);
      if (pNorm && (pNorm.includes(supNorm) || supNorm.includes(pNorm))) return pt;
    }
  }
  return null;
}

export async function calcWarehouse9005Footprint(includeItems = false, latestByStoreMap = null) {
  let latestMap = latestByStoreMap;
  if (!latestMap) {
    const rowsM = await dbAll(`SELECT store_code, MAX(target_month) as m FROM erp_snapshots WHERE store_code IN ('9005','3001','1001') GROUP BY store_code`);
    latestMap = new Map(rowsM.map(r => [r.store_code, r.m]));
  }
  const latest = latestMap.get('9005') || '202611';
  const latest3001 = latestMap.get('3001') || '202611';
  const latest1001 = latestMap.get('1001') || '';

  const rows = await dbAll(includeItems ? `
    SELECT e.barcode, e.product_name, e.supplier_code, e.close_qty, e.close_cst,
           p.supplier_name, p.category, p.product_family, p.unit,
           p.box_w_cm, p.box_d_cm, p.box_h_cm, p.qty_per_pcs, p.qty_per_box, p.max_stack,
           COALESCE(s3.close_qty, 0) as stock_3001,
           COALESCE(s1.close_qty, 0) as stock_1001
    FROM erp_snapshots e
    LEFT JOIN products p ON p.barcode = e.barcode
    LEFT JOIN erp_snapshots s3 ON s3.barcode = e.barcode AND s3.store_code = '3001' AND s3.target_month = ?
    LEFT JOIN erp_snapshots s1 ON s1.barcode = e.barcode AND s1.store_code = '1001' AND s1.target_month = ?
    WHERE e.store_code = '9005' AND e.target_month = ? AND e.close_qty > 0
  ` : `
    SELECT e.barcode, e.supplier_code, e.close_qty, e.close_cst,
           p.supplier_name, p.box_w_cm, p.box_d_cm, p.qty_per_pcs, p.qty_per_box, p.max_stack
    FROM erp_snapshots e
    LEFT JOIN products p ON p.barcode = e.barcode
    WHERE e.store_code = '9005' AND e.target_month = ? AND e.close_qty > 0
  `, includeItems ? [latest3001, latest1001, latest] : [latest]);

  let totalArea = 0;
  let totalQty = 0;
  let totalCost = 0;
  const bySupplier = new Map();
  const items = [];

  for (const r of rows) {
    const w = r.box_w_cm || 0;
    const d = r.box_d_cm || 0;
    const h = r.box_h_cm || 0;
    const baseArea = (w * d) / 10000;
    const denom = (r.qty_per_pcs || 1) * (r.qty_per_box || 1);
    const maxStack = Math.max(1, r.max_stack || 1);
    const positions = baseArea > 0 ? Math.ceil((r.close_qty / denom) / maxStack) : 0;
    const footprint = positions * baseArea * 1.15;
    const supName = r.supplier_name || r.supplier_code || 'Khác';

    totalArea += footprint;
    totalQty += r.close_qty;
    totalCost += r.close_cst || 0;

    const cur = bySupplier.get(supName) || { supplier: supName, supplier_code: r.supplier_code || '', sku_count: 0, qty: 0, area_m2: 0, cost: 0 };
    cur.sku_count += 1;
    cur.qty += r.close_qty;
    cur.area_m2 += footprint;
    cur.cost += r.close_cst || 0;
    bySupplier.set(supName, cur);

    if (includeItems) {
      items.push({
        barcode: r.barcode,
        product_name: r.product_name,
        supplier: supName,
        supplier_code: r.supplier_code || '',
        category: r.category || '',
        product_family: r.product_family || '',
        unit: r.unit || 'Cái',
        close_qty: Math.round(r.close_qty),
        stock_3001: Math.round(r.stock_3001 || 0),
        stock_1001: Math.round(r.stock_1001 || 0),
        close_cst: Math.round(r.close_cst || 0),
        box_w_cm: w,
        box_d_cm: d,
        box_h_cm: h,
        qty_per_pcs: r.qty_per_pcs || 1,
        qty_per_box: r.qty_per_box || 1,
        max_stack: maxStack,
        is_sofa: isSofaProduct(r.product_name),
        base_area_m2: Number(baseArea.toFixed(4)),
        positions,
        footprint_m2: Number(footprint.toFixed(2)),
        est_monthly_cost: Math.round(footprint * 109000),
      });
    }
  }

  const suppliers = Array.from(bySupplier.values())
    .sort((a, b) => b.area_m2 - a.area_m2)
    .map(s => ({
      ...s,
      qty: Math.round(s.qty),
      cost: Math.round(s.cost),
      area_m2: Number(s.area_m2.toFixed(2)),
      share_pct: totalArea > 0 ? Number(((s.area_m2 / totalArea) * 100).toFixed(1)) : 0,
      est_monthly_cost: Math.round(s.area_m2 * 109000),
    }));

  return {
    target_month: latest,
    cap_m2: 300,
    sku_count: rows.length,
    total_area_m2: Number(totalArea.toFixed(2)),
    utilization_pct: Number(((totalArea / 300) * 100).toFixed(1)),
    overflow_blocks_50m2: totalArea > 300 ? Math.ceil((totalArea - 300) / 50) : 0,
    total_qty: Math.round(totalQty),
    total_cost: Math.round(totalCost),
    suppliers,
    ...(includeItems ? { items: items.sort((a, b) => b.footprint_m2 - a.footprint_m2) } : {}),
  };
}

export async function calcStore3001Inventory(includeItems = false, latestByStoreMap = null, last3Months = null) {
  let latestMap = latestByStoreMap;
  if (!latestMap) {
    const rowsM = await dbAll(`SELECT store_code, MAX(target_month) as m FROM erp_snapshots WHERE store_code IN ('9005','3001','1001') GROUP BY store_code`);
    latestMap = new Map(rowsM.map(r => [r.store_code, r.m]));
  }
  const latest3001 = latestMap.get('3001') || '202611';
  const latest9005 = latestMap.get('9005') || '202611';
  const latest1001 = latestMap.get('1001') || '';

  let m3 = last3Months;
  if (includeItems && (!m3 || !m3.length)) {
    const months = await dbAll(`SELECT DISTINCT target_month FROM erp_snapshots WHERE store_code = '3001' ORDER BY target_month DESC LIMIT 3`);
    m3 = months.map(r => r.target_month);
  }
  const ph3 = m3 && m3.length ? m3.map(() => '?').join(',') : '?';
  const mArgs3 = m3 && m3.length ? m3 : [latest3001];

  const rows = await dbAll(includeItems ? `
    SELECT e.barcode, e.product_name, e.supplier_code, e.close_qty, e.close_cst, e.sales_qty, e.sales_amt,
           p.supplier_name, p.category, p.product_family, p.unit, p.retail_price,
           COALESCE(s9.close_qty, 0) as stock_9005,
           COALESCE(s1.close_qty, 0) as stock_1001,
           COALESCE(r3.sold_3m, 0) as sold_3m
    FROM erp_snapshots e
    LEFT JOIN products p ON p.barcode = e.barcode
    LEFT JOIN erp_snapshots s9 ON s9.barcode = e.barcode AND s9.store_code = '9005' AND s9.target_month = ?
    LEFT JOIN erp_snapshots s1 ON s1.barcode = e.barcode AND s1.store_code = '1001' AND s1.target_month = ?
    LEFT JOIN (
      SELECT barcode, SUM(sales_qty) as sold_3m
      FROM erp_snapshots WHERE store_code = '3001' AND target_month IN (${ph3})
      GROUP BY barcode
    ) r3 ON r3.barcode = e.barcode
    WHERE e.store_code = '3001' AND e.target_month = ? AND e.close_qty > 0
  ` : `
    SELECT e.barcode, e.supplier_code, e.close_qty, e.close_cst, e.sales_qty, e.sales_amt,
           p.supplier_name
    FROM erp_snapshots e
    LEFT JOIN products p ON p.barcode = e.barcode
    WHERE e.store_code = '3001' AND e.target_month = ? AND e.close_qty > 0
  `, includeItems ? [latest9005, latest1001, ...mArgs3, latest3001] : [latest3001]);

  let totalQty = 0;
  let totalCost = 0;
  let totalSalesAmt = 0;
  let totalSalesQty = 0;
  const bySupplier = new Map();
  const items = [];

  for (const r of rows) {
    const qty = Number(r.close_qty || 0);
    const cost = Number(r.close_cst || 0);
    const salesAmt = Number(r.sales_amt || 0);
    const salesQty = Number(r.sales_qty || 0);
    const supName = r.supplier_name || r.supplier_code || 'Khác';

    totalQty += qty;
    totalCost += cost;
    totalSalesAmt += salesAmt;
    totalSalesQty += salesQty;

    const cur = bySupplier.get(supName) || {
      supplier: supName,
      supplier_code: r.supplier_code || '',
      sku_count: 0,
      qty: 0,
      cost: 0,
      sales_amt: 0,
      sales_qty: 0,
    };
    cur.sku_count += 1;
    cur.qty += qty;
    cur.cost += cost;
    cur.sales_amt += salesAmt;
    cur.sales_qty += salesQty;
    bySupplier.set(supName, cur);

    if (includeItems) {
      items.push({
        barcode: r.barcode,
        product_name: r.product_name,
        supplier: supName,
        supplier_code: r.supplier_code || '',
        category: r.category || '',
        product_family: r.product_family || '',
        unit: r.unit || 'Cái',
        close_qty: Math.round(qty),
        stock_9005: Math.round(r.stock_9005 || 0),
        stock_1001: Math.round(r.stock_1001 || 0),
        close_cst: Math.round(cost),
        sales_qty: Math.round(salesQty),
        sales_amt: Math.round(salesAmt),
        sold_3m: Math.round(r.sold_3m || 0),
        retail_price: Math.round(r.retail_price || 0),
      });
    }
  }

  const suppliers = Array.from(bySupplier.values())
    .sort((a, b) => b.cost - a.cost)
    .map(s => ({
      ...s,
      qty: Math.round(s.qty),
      cost: Math.round(s.cost),
      cost_m: Number((s.cost / 1e6).toFixed(1)),
      sales_amt: Math.round(s.sales_amt),
      sales_qty: Math.round(s.sales_qty),
      share_pct: totalCost > 0 ? Number(((s.cost / totalCost) * 100).toFixed(1)) : 0,
    }));

  return {
    target_month: latest3001,
    sku_count: rows.length,
    total_qty: Math.round(totalQty),
    total_cost: Math.round(totalCost),
    total_sales_amt: Math.round(totalSalesAmt),
    total_sales_qty: Math.round(totalSalesQty),
    suppliers,
    ...(includeItems ? { items: items.sort((a, b) => b.close_cst - a.close_cst) } : {}),
  };
}

export async function getStore3001Alerts(latestMap, last3Months) {
  const latest3001 = latestMap.get('3001') || '202611';
  const latest9005 = latestMap.get('9005') || '202611';
  const mArgs = last3Months && last3Months.length ? last3Months : [latest3001];
  const ph = mArgs.map(() => '?').join(',');

  const [negativeStock, replenishAlerts] = await Promise.all([
    dbAll(`
      SELECT barcode, product_name, close_qty, store_code
      FROM erp_snapshots
      WHERE store_code = '3001' AND target_month = ? AND close_qty < 0
      ORDER BY close_qty ASC
    `, [latest3001]),
    dbAll(`
      SELECT s3.barcode, s3.product_name, s3.close_qty as stock_3001,
             COALESCE(s9.close_qty, 0) as stock_9005,
             COALESCE(r3.sold_3m, 0) as sold_3m,
             COALESCE(p.is_top_50, 0) as is_top_50,
             COALESCE(p.min_stock_3001, 2) as min_stock
      FROM erp_snapshots s3
      LEFT JOIN erp_snapshots s9 ON s9.barcode = s3.barcode AND s9.store_code = '9005' AND s9.target_month = ?
      LEFT JOIN (
        SELECT barcode, SUM(sales_qty) as sold_3m
        FROM erp_snapshots WHERE store_code = '3001' AND target_month IN (${ph})
        GROUP BY barcode
      ) r3 ON r3.barcode = s3.barcode
      LEFT JOIN products p ON p.barcode = s3.barcode
      WHERE s3.store_code = '3001' AND s3.target_month = ?
        AND COALESCE(r3.sold_3m, 0) >= 2 AND s3.close_qty <= 1 AND COALESCE(s9.close_qty, 0) > 0
      ORDER BY r3.sold_3m DESC
    `, [latest9005, ...mArgs, latest3001]),
  ]);

  return { negativeStock, replenishAlerts };
}

export async function computePurchaseDataset(seasonInput) {
  const season = SEASON_PROFILES[seasonInput] ? seasonInput : 'NORMAL';
  const cacheKey = `dashboard:purchase-dataset:${season}`;
  const cached = getServerCache(cacheKey);
  if (cached) return cached;

  const seasonCfg = SEASON_PROFILES[season];
  const [latestRows, monthRows3001, products, partners] = await Promise.all([
    dbAll(`SELECT store_code, MAX(target_month) as m FROM erp_snapshots WHERE store_code IN ('3001','9005') GROUP BY store_code`),
    dbAll(`SELECT DISTINCT target_month FROM erp_snapshots WHERE store_code = '3001' ORDER BY target_month DESC LIMIT 6`),
    dbAll(`
      SELECT barcode, name_vn, supplier_code, supplier_name, product_family,
             cost_price, retail_price, min_stock_3001, is_top_50, unit, status
      FROM products
      WHERE COALESCE(NULLIF(item_type,''), 'PRODUCT') = 'PRODUCT'
        AND LOWER(COALESCE(status,'')) NOT LIKE '%discontinue%'
    `),
    dbAll(`SELECT * FROM partners ORDER BY name ASC`),
  ]);

  const latestMap = new Map(latestRows.map(r => [r.store_code, r.m]));
  const latest3001 = latestMap.get('3001') || '202611';
  const latest9005 = latestMap.get('9005') || '202611';
  const months6 = monthRows3001.map(r => r.target_month);
  if (months6.length === 0) months6.push(latest3001);
  const months3 = months6.slice(0, 3);
  const m6Set = new Set(months6);
  const m3Set = new Set(months3);
  const ph6 = months6.map(() => '?').join(',');

  const [salesRows, stock3001Rows, stock9005Rows] = await Promise.all([
    dbAll(
      `SELECT barcode, target_month, SUM(sales_qty) as qty FROM erp_snapshots WHERE store_code = '3001' AND target_month IN (${ph6}) GROUP BY barcode, target_month`,
      months6
    ),
    dbAll(`SELECT barcode, close_qty FROM erp_snapshots WHERE store_code = '3001' AND target_month = ?`, [latest3001]),
    dbAll(`SELECT barcode, close_qty FROM erp_snapshots WHERE store_code = '9005' AND target_month = ?`, [latest9005]),
  ]);

  const s3Map = new Map(stock3001Rows.map(r => [r.barcode, Number(r.close_qty) || 0]));
  const s9Map = new Map(stock9005Rows.map(r => [r.barcode, Number(r.close_qty) || 0]));
  const salesMap = new Map();
  for (const r of salesRows) {
    if (!salesMap.has(r.barcode)) salesMap.set(r.barcode, new Map());
    salesMap.get(r.barcode).set(r.target_month, Math.max(0, Number(r.qty) || 0));
  }

  const partnerByCode = new Map(partners.map(pt => [String(pt.code || '').trim(), pt]));
  const partnerByNorm = new Map(partners.map(pt => [normSupKey(pt.name), pt]));

  const skuCountBySupplier = new Map();
  const rows = [];

  for (const p of products) {
    const partner = resolvePartnerForProduct(p, partnerByCode, partnerByNorm, partners);
    if (partner && String(partner.partner_type || '').toUpperCase() === 'DISCONTINUE') continue;

    const supName = partner?.name || p.supplier_name || 'Chưa phân loại NCC';
    const supCode = partner?.code || p.supplier_code || '';
    const partnerType = partner?.partner_type || 'TRADING';
    skuCountBySupplier.set(supName, (skuCountBySupplier.get(supName) || 0) + 1);

    const stock3001 = s3Map.get(p.barcode) || 0;
    const stock9005 = s9Map.get(p.barcode) || 0;
    const totalStock = stock3001 + stock9005;
    const effectiveStock = Math.max(0, totalStock);

    const mSales = salesMap.get(p.barcode);
    let sold3m = 0;
    let sold6m = 0;
    let peakMonthly = 0;
    const series6 = [];
    if (mSales) {
      for (const m of months6) {
        if (!m6Set.has(m)) continue;
        const v = mSales.get(m) || 0;
        series6.push(v);
        sold6m += v;
        if (m3Set.has(m)) sold3m += v;
        if (v > peakMonthly) peakMonthly = v;
      }
    }

    const avg3m = months3.length > 0 ? sold3m / months3.length : 0;
    const avg6m = months6.length > 0 ? sold6m / months6.length : 0;
    const baseMonthlyVel = months6.length >= 4 ? (0.7 * avg3m + 0.3 * avg6m) : avg3m;

    let stdMonthly = 0;
    if (series6.length > 1 && avg6m > 0) {
      const variance = series6.reduce((acc, v) => acc + Math.pow(v - avg6m, 2), 0) / series6.length;
      stdMonthly = Math.sqrt(variance);
    }

    const isTop50 = Number(p.is_top_50) === 1;
    const abcTier = (isTop50 || baseMonthlyVel >= 8) ? 'A' : (baseMonthlyVel >= 2 ? 'B' : 'C');
    const zVal = abcTier === 'A' ? 1.65 : abcTier === 'B' ? 1.28 : 1.04;

    const isFactory = String(partnerType).toUpperCase() === 'FACTORY';
    const baseLeadDays = isFactory ? 30 : partner?.partner_type === 'TRADING' ? 14 : 21;
    const reviewDays = isFactory ? 45 : 30;
    const floorBufferDays = isFactory ? 10 : 7;
    const leadTimeDays = baseLeadDays + seasonCfg.extraLeadDays;

    const seasonFactor = seasonCfg.multipliers[abcTier];
    const adjMonthlyVel = baseMonthlyVel * seasonFactor;
    const adjDailyVel = adjMonthlyVel / 30;

    const statSs = zVal * (stdMonthly / 30) * Math.sqrt(leadTimeDays) * seasonFactor;
    const floorSs = adjDailyVel * floorBufferDays;
    const displayFloor = Math.max(Number(p.min_stock_3001) || 0, abcTier === 'A' ? 2 : (baseMonthlyVel > 0 ? 1 : 0));
    const safetyStock = (baseMonthlyVel > 0 || isTop50)
      ? Math.max(displayFloor, Math.ceil(Math.max(statSs, floorSs)))
      : displayFloor;

    const reorderPoint = (baseMonthlyVel > 0 || isTop50)
      ? Math.ceil(adjDailyVel * leadTimeDays) + safetyStock
      : displayFloor;
    const targetStock = (baseMonthlyVel > 0 || isTop50)
      ? Math.ceil(adjDailyVel * (leadTimeDays + reviewDays)) + safetyStock
      : displayFloor;
    const suggestedOrderQty = (totalStock <= reorderPoint && (baseMonthlyVel > 0 || isTop50 || totalStock < 0))
      ? Math.max(1, targetStock - effectiveStock)
      : 0;
    const docDays = adjDailyVel > 0 ? Math.round(effectiveStock / adjDailyVel) : 999;

    let urgency = 'SAFE';
    if (baseMonthlyVel > 0 || isTop50 || totalStock < 0) {
      if (totalStock < 0 || (totalStock === 0 && baseMonthlyVel > 0) || totalStock < safetyStock) urgency = 'CRITICAL';
      else if (totalStock <= reorderPoint) urgency = 'WARNING';
    }

    rows.push({
      barcode: p.barcode,
      product_name: p.name_vn,
      unit: p.unit || 'Cái',
      supplier_code: supCode,
      supplier_name: supName,
      partner_type: partnerType,
      partner_category: partner?.category || p.product_family || '',
      partner_contact: partner?.contact_info || '',
      abc_tier: abcTier,
      stock_3001: stock3001,
      stock_9005: stock9005,
      total_stock: totalStock,
      sold_3m: Math.round(sold3m),
      sold_6m: Math.round(sold6m),
      peak_monthly: Math.round(peakMonthly),
      base_monthly_vel: Number(baseMonthlyVel.toFixed(1)),
      adj_monthly_vel: Number(adjMonthlyVel.toFixed(1)),
      season_factor: seasonFactor,
      lead_time_days: leadTimeDays,
      safety_stock: safetyStock,
      reorder_point: reorderPoint,
      target_stock: targetStock,
      suggested_order_qty: suggestedOrderQty,
      doc_days: docDays,
      urgency,
      cost_price: Number(p.cost_price) || 0,
    });
  }

  const urgRank = { CRITICAL: 0, WARNING: 1, SAFE: 2 };
  rows.sort((a, b) => {
    const ur = urgRank[a.urgency] - urgRank[b.urgency];
    if (ur !== 0) return ur;
    if (a.doc_days !== b.doc_days) return a.doc_days - b.doc_days;
    return b.adj_monthly_vel - a.adj_monthly_vel;
  });

  const supAgg = new Map();
  let criticalCount = 0;
  let warningCount = 0;
  for (const r of rows) {
    if (r.urgency === 'CRITICAL') criticalCount++;
    else if (r.urgency === 'WARNING') warningCount++;
    const cur = supAgg.get(r.supplier_name) || { name: r.supplier_name, count: 0, need_count: 0 };
    cur.count++;
    if (r.urgency !== 'SAFE') cur.need_count++;
    supAgg.set(r.supplier_name, cur);
  }
  const suppliers = [...supAgg.values()].sort((a, b) => b.need_count - a.need_count || b.count - a.count || a.name.localeCompare(b.name));

  const dataset = {
    season,
    suggested_season: getSuggestedSeason(),
    season_meta: seasonCfg,
    latest3001,
    latest9005,
    skuCountBySupplier,
    summary: {
      total_active: rows.length,
      critical_count: criticalCount,
      warning_count: warningCount,
      need_order_count: criticalCount + warningCount,
    },
    suppliers,
    rows,
  };
  return setServerCache(cacheKey, dataset, 60000);
}
