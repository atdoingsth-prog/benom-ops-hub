import { Router } from 'express';
import {
  dbAll, dbBatch, dbGet, isSofaProduct, SAFE_STACK_HEIGHT_CM, SOFA_MAX_STACK,
} from '../db.mjs';
import { requireAnyPerm, requirePerm } from '../auth.mjs';
import { getServerCache, setServerCache } from '../lib/cache.mjs';
import { batchQueryByIds, clearServerCache, logAudit, num, wrap } from '../lib/helpers.mjs';
import {
  calcStore3001Inventory,
  calcWarehouse9005Footprint,
  computePurchaseDataset,
  getStore3001Alerts,
  normSupKey,
  SEASON_PROFILES,
} from '../lib/erpAnalytics.mjs';

export const dashboardRouter = Router();

dashboardRouter.get('/api/dashboard', requirePerm('dashboard', 'view'), wrap(async (_req, res) => {
  const cached = getServerCache('dashboard:summary');
  if (cached) return res.json(cached);

  // Batch 1: all independent KPI & trend queries in parallel
  const [orderStats, tracking3plRaw, ticketStats, qcStats, csatStats, rawTrend, rawTrend9005, latestRows] = await Promise.all([
    dbGet(`
      SELECT COUNT(*) as total_orders,
             COALESCE(SUM(CASE WHEN require_install = 1 THEN 1 ELSE 0 END), 0) as install_orders,
             COALESCE(SUM(CASE WHEN status = 'Done' THEN 1 ELSE 0 END), 0) as done_orders,
             COALESCE(SUM(shipping_fee_3pl), 0) as total_3pl_cost,
             COALESCE(SUM(customer_paid_fee), 0) as total_cust_fee,
             COALESCE(SUM(CASE WHEN is_promo_free_ship = 1 THEN 1 ELSE 0 END), 0) as promo_free_orders
      FROM orders
      WHERE status != 'Merged' AND merged_into_order_id IS NULL
    `),
    dbGet(`
      SELECT
        COALESCE(SUM(CASE WHEN COALESCE(merged_into, '') = '' THEN 1 ELSE 0 END), 0) as slip_count,
        COALESCE(SUM(fee_3pl), 0) as total_3pl_cost,
        COALESCE(SUM(delivery_cust_pay), 0) as total_delivery_cust,
        COALESCE(SUM(install_cust_pay), 0) as total_install_cust,
        COALESCE(SUM(delivery_cust_pay + install_cust_pay), 0) as total_cust_fee,
        COALESCE(SUM(net_sales_excl_tax), 0) as total_net_sales,
        COALESCE(SUM(CASE WHEN COALESCE(merged_into, '') = '' AND delivery_cust_pay = 0 AND install_cust_pay = 0 THEN 1 ELSE 0 END), 0) as freeship_count
      FROM delivery_tracking
      WHERE COALESCE(merged_into, '') = ''
         OR merged_into IN (SELECT slip_no FROM delivery_tracking WHERE COALESCE(merged_into, '') = '')
    `),
    dbGet(`
      SELECT COUNT(*) as total,
             COALESCE(SUM(CASE WHEN status NOT IN ('Closed','Resolved') THEN 1 ELSE 0 END), 0) as open_count
      FROM warranty_tickets
    `),
    dbGet(`
      SELECT COUNT(*) as skus, COALESCE(SUM(defective_qty), 0) as units
      FROM qc_factory_returns WHERE status != 'Closed'
    `),
    dbGet(`
      SELECT COUNT(*) as count, ROUND(AVG(csat_rating), 2) as avg_rating
      FROM handovers WHERE csat_rating > 0
    `),
    dbAll(`
      SELECT target_month,
             COUNT(*) as active_skus,
             ROUND(SUM(sales_qty), 0) as sales_qty,
             ROUND(SUM(sales_amt), 0) as sales_amt,
             ROUND(SUM(cogs), 0) as cogs,
             ROUND(SUM(close_qty), 0) as close_qty,
             ROUND(SUM(close_cst), 0) as close_cst,
             SUM(CASE WHEN close_qty < 0 THEN 1 ELSE 0 END) as neg_skus
      FROM erp_snapshots
      WHERE store_code = '3001'
      GROUP BY target_month ORDER BY target_month ASC
    `),
    dbAll(`
      SELECT target_month,
             COUNT(*) as active_skus_9005,
             ROUND(SUM(close_qty), 0) as close_qty_9005,
             ROUND(SUM(close_cst), 0) as close_cst_9005
      FROM erp_snapshots
      WHERE store_code = '9005'
      GROUP BY target_month ORDER BY target_month ASC
    `),
    dbAll(`SELECT store_code, MAX(target_month) as m FROM erp_snapshots WHERE store_code IN ('9005','3001','1001') GROUP BY store_code`),
  ]);

  const wh9005TrendMap = new Map(rawTrend9005.map(r => [r.target_month, r]));
  const store3001Trend = rawTrend.map(r => {
    const t9 = wh9005TrendMap.get(r.target_month);
    return {
      ...r,
      close_qty_9005: num(t9?.close_qty_9005),
      close_cst_9005: num(t9?.close_cst_9005),
      gp_pct: r.sales_amt > 0 ? Number((((r.sales_amt - r.cogs) / r.sales_amt) * 100).toFixed(1)) : 0,
    };
  });

  const latestMap = new Map(latestRows.map(r => [r.store_code, r.m]));
  const latest3001 = store3001Trend.length ? store3001Trend[store3001Trend.length - 1].target_month : (latestMap.get('3001') || '202611');
  const latest9005 = latestMap.get('9005') || '202611';
  const last3Months = store3001Trend.slice(-3).map(x => x.target_month);
  const ph = last3Months.length ? last3Months.map(() => '?').join(',') : '?';
  const mArgs = last3Months.length ? last3Months : [latest3001];

  const [wh9005, wh3001, alerts, slowMoving, slowMovingTotal, bestSellers, bestSellersTotal] = await Promise.all([
    calcWarehouse9005Footprint(false, latestMap),
    calcStore3001Inventory(false, latestMap, last3Months),
    getStore3001Alerts(latestMap, last3Months),
    dbAll(`
      SELECT s3.barcode, s3.product_name, s3.close_qty,
             COALESCE(s9.close_qty, 0) as stock_9005,
             ROUND(s3.close_cst, 0) as close_cst,
             COALESCE(p.supplier_name, s3.supplier_code) as supplier
      FROM erp_snapshots s3
      LEFT JOIN erp_snapshots s9 ON s9.barcode = s3.barcode AND s9.store_code = '9005' AND s9.target_month = ?
      LEFT JOIN (
        SELECT barcode, SUM(sales_qty) as sold_3m
        FROM erp_snapshots WHERE store_code = '3001' AND target_month IN (${ph})
        GROUP BY barcode
      ) r3 ON r3.barcode = s3.barcode
      LEFT JOIN products p ON p.barcode = s3.barcode
      WHERE s3.store_code = '3001' AND s3.target_month = ?
        AND s3.close_qty > 0 AND COALESCE(r3.sold_3m, 0) <= 0
      ORDER BY s3.close_cst DESC LIMIT 6
    `, [latest9005, ...mArgs, latest3001]),
    dbGet(`
      SELECT COUNT(*) as count, ROUND(COALESCE(SUM(s3.close_cst), 0), 0) as total_cost
      FROM erp_snapshots s3
      LEFT JOIN (
        SELECT barcode, SUM(sales_qty) as sold_3m
        FROM erp_snapshots WHERE store_code = '3001' AND target_month IN (${ph})
        GROUP BY barcode
      ) r3 ON r3.barcode = s3.barcode
      WHERE s3.store_code = '3001' AND s3.target_month = ?
        AND s3.close_qty > 0 AND COALESCE(r3.sold_3m, 0) <= 0
    `, [...mArgs, latest3001]),
    dbAll(`
      SELECT r.barcode,
             COALESCE(NULLIF(p.name_vn,''), MAX(r.product_name)) as product_name,
             COALESCE(NULLIF(p.supplier_name,''), MAX(r.supplier_code), 'Khác') as supplier,
             ROUND(SUM(r.sales_qty), 0) as sold_qty,
             ROUND(SUM(r.sales_amt), 0) as sales_amt,
             ROUND(SUM(r.cogs), 0) as cogs,
             COALESCE(s3.close_qty, 0) as stock_3001,
             COALESCE(s9.close_qty, 0) as stock_9005,
             COALESCE(p.min_stock_3001, 2) as min_stock
      FROM erp_snapshots r
      LEFT JOIN products p ON p.barcode = r.barcode
      LEFT JOIN erp_snapshots s3 ON s3.barcode = r.barcode AND s3.store_code = '3001' AND s3.target_month = ?
      LEFT JOIN erp_snapshots s9 ON s9.barcode = r.barcode AND s9.store_code = '9005' AND s9.target_month = ?
      WHERE r.store_code = '3001' AND r.target_month IN (${ph})
        AND COALESCE(NULLIF(p.item_type,''), 'PRODUCT') = 'PRODUCT'
      GROUP BY r.barcode
      HAVING SUM(r.sales_qty) > 0
      ORDER BY SUM(r.sales_amt) DESC LIMIT 6
    `, [latest3001, latest9005, ...mArgs]),
    dbGet(`
      SELECT COUNT(*) as count,
             ROUND(COALESCE(SUM(sold_qty), 0), 0) as total_qty,
             ROUND(COALESCE(SUM(sales_amt), 0), 0) as total_sales_amt
      FROM (
        SELECT r.barcode, SUM(r.sales_qty) as sold_qty, SUM(r.sales_amt) as sales_amt
        FROM erp_snapshots r
        LEFT JOIN products p ON p.barcode = r.barcode
        WHERE r.store_code = '3001' AND r.target_month IN (${ph})
          AND COALESCE(NULLIF(p.item_type,''), 'PRODUCT') = 'PRODUCT'
        GROUP BY r.barcode
        HAVING SUM(r.sales_qty) > 0
      )
    `, mArgs),
  ]);

  const tracking3plStats = {
    slip_count: num(tracking3plRaw?.slip_count),
    total_3pl_cost: num(tracking3plRaw?.total_3pl_cost),
    total_delivery_cust: num(tracking3plRaw?.total_delivery_cust),
    total_install_cust: num(tracking3plRaw?.total_install_cust),
    total_cust_fee: num(tracking3plRaw?.total_cust_fee),
    total_net_sales: num(tracking3plRaw?.total_net_sales),
    freeship_count: num(tracking3plRaw?.freeship_count),
    fee_to_sales_pct: num(tracking3plRaw?.total_net_sales) > 0
      ? Number(((num(tracking3plRaw?.total_3pl_cost) / num(tracking3plRaw?.total_net_sales)) * 100).toFixed(2))
      : 0,
  };

  const payload = {
    orderStats, tracking3plStats, ticketStats, qcStats, csatStats,
    wh9005, wh3001, store3001Trend, latest3001,
    negativeStock: alerts.negativeStock,
    replenishAlerts: alerts.replenishAlerts,
    slowMoving, slowMovingTotal, slowMovingMonths: last3Months,
    bestSellers, bestSellersTotal, bestSellersMonths: last3Months,
  };
  res.json(setServerCache('dashboard:summary', payload, 45000));
}));

// Lean Warehouse Summary endpoint (replaces heavy 16-query /api/dashboard calls inside WarehouseErpView & Store3001WarehousePanel)
dashboardRouter.get('/api/warehouse/summary', requireAnyPerm(['warehouse', 'view'], ['dashboard', 'view']), wrap(async (req, res) => {
  const storeParam = String(req.query.store || 'ALL').trim().toUpperCase();
  const store = storeParam === '9005' || storeParam === '3001' ? storeParam : 'ALL';
  const cacheKey = `wh:summary:${store}`;
  const cached = getServerCache(cacheKey);
  if (cached) return res.json(cached);

  const [latestRows, monthRows3001] = await Promise.all([
    dbAll(`SELECT store_code, MAX(target_month) as m FROM erp_snapshots WHERE store_code IN ('9005','3001','1001') GROUP BY store_code`),
    store !== '9005'
      ? dbAll(`SELECT DISTINCT target_month FROM erp_snapshots WHERE store_code = '3001' ORDER BY target_month DESC LIMIT 3`)
      : Promise.resolve([]),
  ]);
  const latestMap = new Map(latestRows.map(r => [r.store_code, r.m]));
  const last3Months = monthRows3001.map(r => r.target_month).reverse();

  const [wh9005, wh3001, alerts] = await Promise.all([
    store !== '3001' ? calcWarehouse9005Footprint(false, latestMap) : Promise.resolve(null),
    store !== '9005' ? calcStore3001Inventory(false, latestMap, last3Months) : Promise.resolve(null),
    store !== '9005' ? getStore3001Alerts(latestMap, last3Months) : Promise.resolve(null),
  ]);

  const payload = {
    store,
    latest9005: latestMap.get('9005') || '202611',
    latest3001: latestMap.get('3001') || '202611',
    ...(wh9005 ? { wh9005 } : {}),
    ...(wh3001 ? { wh3001 } : {}),
    ...(alerts ? { negativeStock: alerts.negativeStock, replenishAlerts: alerts.replenishAlerts } : {}),
  };
  res.json(setServerCache(cacheKey, payload, 45000));
}));

dashboardRouter.get('/api/dashboard/wh9005-items', requireAnyPerm(['dashboard', 'view'], ['warehouse', 'view']), wrap(async (_req, res) => {
  const cached = getServerCache('dashboard:wh9005-items');
  if (cached) return res.json(cached);
  const full = await calcWarehouse9005Footprint(true);
  const payload = { target_month: full.target_month, items: full.items || [] };
  res.json(setServerCache('dashboard:wh9005-items', payload, 45000));
}));

dashboardRouter.get('/api/warehouse/max-stack', requirePerm('warehouse', 'view'), wrap(async (_req, res) => {
  const cached = getServerCache('warehouse:max-stack');
  if (cached) return res.json(cached);
  const full = await calcWarehouse9005Footprint(true);
  const payload = {
    ...full,
    sofa_max_stack: SOFA_MAX_STACK,
    safe_stack_height_cm: SAFE_STACK_HEIGHT_CM,
  };
  res.json(setServerCache('warehouse:max-stack', payload, 30000));
}));

dashboardRouter.put('/api/warehouse/max-stack', requirePerm('warehouse', 'update'), wrap(async (req, res) => {
  const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];
  if (rawItems.length === 0) {
    return res.status(400).json({ error: 'Vui lòng gửi ít nhất 1 sản phẩm cần cập nhật Max Stack.' });
  }
  const normalized = [];
  const seen = new Set();
  for (const it of rawItems) {
    const bc = String(it?.barcode || '').trim();
    if (!bc || seen.has(bc)) continue;
    seen.add(bc);
    const ms = Math.round(Number(it?.max_stack));
    if (!Number.isFinite(ms) || ms < 1 || ms > 99) {
      return res.status(400).json({ error: `Max Stack không hợp lệ cho SKU ${bc} (chỉ cho phép 1–99 tầng).` });
    }
    const entry = { barcode: bc, max_stack: ms };
    for (const dimKey of ['box_w_cm', 'box_d_cm', 'box_h_cm']) {
      if (it?.[dimKey] !== undefined && it[dimKey] !== null && it[dimKey] !== '') {
        const v = Number(it[dimKey]);
        if (!Number.isFinite(v) || v < 0 || v > 500) {
          return res.status(400).json({ error: `Kích thước hộp (${dimKey}) không hợp lệ cho SKU ${bc} (0–500 cm).` });
        }
        entry[dimKey] = Number(v.toFixed(1));
      }
    }
    normalized.push(entry);
  }
  if (normalized.length === 0) {
    return res.status(400).json({ error: 'Không có barcode hợp lệ để cập nhật.' });
  }

  const existingRows = await batchQueryByIds(
    `SELECT barcode, name_vn, max_stack, box_w_cm, box_d_cm, box_h_cm FROM products WHERE barcode IN`,
    normalized.map(x => x.barcode)
  );
  const existingMap = new Map(existingRows.map(r => [r.barcode, r]));

  for (const item of normalized) {
    const cur = existingMap.get(item.barcode);
    if (!cur) continue;
    if (isSofaProduct(cur.name_vn) && item.max_stack > SOFA_MAX_STACK) {
      return res.status(400).json({
        error: `Sản phẩm Sofa "${cur.name_vn}" (${cur.barcode}) chỉ cho phép xếp chồng tối đa ${SOFA_MAX_STACK} tầng.`,
      });
    }
  }

  const stmts = [];
  const changes = [];
  for (const item of normalized) {
    const cur = existingMap.get(item.barcode);
    if (!cur) continue;
    const prevVal = Math.max(1, Number(cur.max_stack) || 1);
    const nextW = item.box_w_cm !== undefined ? item.box_w_cm : (Number(cur.box_w_cm) || 0);
    const nextD = item.box_d_cm !== undefined ? item.box_d_cm : (Number(cur.box_d_cm) || 0);
    const nextH = item.box_h_cm !== undefined ? item.box_h_cm : (Number(cur.box_h_cm) || 0);
    const dimChanged =
      nextW !== (Number(cur.box_w_cm) || 0) ||
      nextD !== (Number(cur.box_d_cm) || 0) ||
      nextH !== (Number(cur.box_h_cm) || 0);

    if (prevVal === item.max_stack && !dimChanged) continue;
    stmts.push({
      sql: `UPDATE products SET max_stack = ?, box_w_cm = ?, box_d_cm = ?, box_h_cm = ? WHERE barcode = ?`,
      args: [item.max_stack, nextW, nextD, nextH, item.barcode],
    });
    changes.push({
      barcode: item.barcode,
      name_vn: cur.name_vn,
      before: { max_stack: prevVal, box: `${cur.box_w_cm || 0}x${cur.box_d_cm || 0}x${cur.box_h_cm || 0}` },
      after: { max_stack: item.max_stack, box: `${nextW}x${nextD}x${nextH}` },
    });
  }

  if (stmts.length > 0) {
    await dbBatch(stmts);
    await logAudit(
      req,
      'UPDATE_MAX_STACK',
      'PRODUCT',
      changes.length === 1 ? changes[0].barcode : 'WH9005',
      `Cập nhật Max Stack / KT hộp Kho 9005 cho ${changes.length} SKU`,
      changes.map(c => ({ barcode: c.barcode, ...c.before })),
      changes.map(c => ({ barcode: c.barcode, ...c.after }))
    );
  }
  clearServerCache();
  const warehouse = await calcWarehouse9005Footprint(true);
  res.json({
    ok: true,
    updated: changes.length,
    warehouse: { ...warehouse, sofa_max_stack: SOFA_MAX_STACK, safe_stack_height_cm: SAFE_STACK_HEIGHT_CM },
  });
}));

dashboardRouter.post('/api/warehouse/max-stack/calibrate', requirePerm('warehouse', 'update'), wrap(async (req, res) => {
  const requestedHeight = Number(req.body?.target_height_cm);
  const full = await calcWarehouse9005Footprint(true);
  const items = full.items || [];

  const simulateArea = (heightCm) => {
    let total = 0;
    const updates = [];
    for (const it of items) {
      let next = it.max_stack;
      if (it.is_sofa) {
        next = SOFA_MAX_STACK;
      } else if (it.box_h_cm > 0) {
        next = Math.max(1, Math.min(40, Math.floor(heightCm / it.box_h_cm)));
      }
      const denom = (it.qty_per_pcs || 1) * (it.qty_per_box || 1);
      const baseArea = (it.box_w_cm * it.box_d_cm) / 10000;
      const pos = baseArea > 0 ? Math.ceil((it.close_qty / denom) / next) : 0;
      total += pos * baseArea * 1.15;
      if (next !== it.max_stack) {
        updates.push({ barcode: it.barcode, before: it.max_stack, after: next });
      }
    }
    return { total, updates };
  };

  let chosenHeight = Number.isFinite(requestedHeight) && requestedHeight >= 60 && requestedHeight <= 260
    ? Math.round(requestedHeight)
    : SAFE_STACK_HEIGHT_CM;

  if (!Number.isFinite(requestedHeight)) {
    let bestDiff = Infinity;
    for (let h = 240; h >= 60; h -= 5) {
      const { total } = simulateArea(h);
      const diff = Math.abs(300 - total);
      if (diff < bestDiff) {
        bestDiff = diff;
        chosenHeight = h;
      }
    }
  }

  const sim = simulateArea(chosenHeight);
  let updates = sim.updates;
  if (!Number.isFinite(requestedHeight) && sim.total > 300.5) {
    const curMap = new Map(items.map(it => {
      const s = it.is_sofa ? SOFA_MAX_STACK : (it.box_h_cm > 0 ? Math.max(1, Math.min(40, Math.floor(chosenHeight / it.box_h_cm))) : it.max_stack);
      return [it.barcode, { it, ms: s }];
    }));
    let tot = sim.total;
    const candidates = [...curMap.values()].filter(x => !x.it.is_sofa && x.it.box_w_cm > 0 && x.it.box_d_cm > 0 && x.it.box_h_cm > 0);
    while (tot > 300.5) {
      let bestPick = null;
      let bestSaved = 0;
      for (const c of candidates) {
        const nextMs = c.ms + 1;
        if (nextMs > 40 || nextMs * c.it.box_h_cm > 210) continue;
        const denom = (c.it.qty_per_pcs || 1) * (c.it.qty_per_box || 1);
        const baseArea = (c.it.box_w_cm * c.it.box_d_cm) / 10000;
        const curPos = Math.ceil((c.it.close_qty / denom) / c.ms);
        const nextPos = Math.ceil((c.it.close_qty / denom) / nextMs);
        const saved = (curPos - nextPos) * baseArea * 1.15;
        if (saved > bestSaved) {
          bestSaved = saved;
          bestPick = c;
        }
      }
      if (!bestPick || bestSaved <= 0) break;
      bestPick.ms += 1;
      tot -= bestSaved;
    }
    updates = [];
    for (const c of curMap.values()) {
      if (c.ms !== c.it.max_stack) {
        updates.push({ barcode: c.it.barcode, before: c.it.max_stack, after: c.ms });
      }
    }
  }
  if (updates.length > 0) {
    await dbBatch(updates.map(u => ({ sql: `UPDATE products SET max_stack = ? WHERE barcode = ?`, args: [u.after, u.barcode] })));
    await logAudit(
      req,
      'CALIBRATE_MAX_STACK',
      'PRODUCT',
      'WH9005',
      `Tự cân bằng Max Stack Kho 9005 (trần cao ${chosenHeight} cm, Sofa ≤ ${SOFA_MAX_STACK}): ${updates.length} SKU`,
      null,
      { target_height_cm: chosenHeight, updated_skus: updates.length }
    );
  }
  clearServerCache();
  const warehouse = await calcWarehouse9005Footprint(true);
  res.json({
    ok: true,
    target_height_cm: chosenHeight,
    updated: updates.length,
    warehouse: { ...warehouse, sofa_max_stack: SOFA_MAX_STACK, safe_stack_height_cm: SAFE_STACK_HEIGHT_CM },
  });
}));

dashboardRouter.get('/api/dashboard/store3001-items', requireAnyPerm(['dashboard', 'view'], ['warehouse', 'view']), wrap(async (_req, res) => {
  const cached = getServerCache('dashboard:store3001-items');
  if (cached) return res.json(cached);
  const full = await calcStore3001Inventory(true);
  const payload = { target_month: full.target_month, items: full.items || [] };
  res.json(setServerCache('dashboard:store3001-items', payload, 45000));
}));

dashboardRouter.get('/api/dashboard/slow-moving', requireAnyPerm(['dashboard', 'view'], ['warehouse', 'view'], ['merchandise', 'view']), wrap(async (req, res) => {
  const days = [30, 60, 90].includes(Number(req.query.days)) ? Number(req.query.days) : 90;
  const limit = Math.max(6, Math.min(100, Number(req.query.limit) || 50));
  const cacheKey = `dashboard:slow-moving:${days}:${limit}`;
  const cached = getServerCache(cacheKey);
  if (cached) return res.json(cached);

  const monthCount = days === 30 ? 1 : days === 60 ? 2 : 3;
  const [monthsRows, latest9005Row] = await Promise.all([
    dbAll(`SELECT DISTINCT target_month FROM erp_snapshots WHERE store_code = '3001' ORDER BY target_month DESC LIMIT ?`, [monthCount]),
    dbGet(`SELECT MAX(target_month) as m FROM erp_snapshots WHERE store_code = '9005'`),
  ]);
  const months = monthsRows.map(r => r.target_month);
  const latest3001 = months[0] || '202611';
  const latest9005 = latest9005Row?.m || '202611';
  const ph = months.length ? months.map(() => '?').join(',') : '?';
  const mArgs = months.length ? months : [latest3001];

  const [items, total] = await Promise.all([
    dbAll(`
      SELECT s3.barcode, s3.product_name, s3.close_qty,
             COALESCE(s9.close_qty, 0) as stock_9005,
             ROUND(s3.close_cst, 0) as close_cst,
             COALESCE(p.supplier_name, s3.supplier_code) as supplier
      FROM erp_snapshots s3
      LEFT JOIN erp_snapshots s9 ON s9.barcode = s3.barcode AND s9.store_code = '9005' AND s9.target_month = ?
      LEFT JOIN (
        SELECT barcode, SUM(sales_qty) as sold_w
        FROM erp_snapshots WHERE store_code = '3001' AND target_month IN (${ph})
        GROUP BY barcode
      ) r ON r.barcode = s3.barcode
      LEFT JOIN products p ON p.barcode = s3.barcode
      WHERE s3.store_code = '3001' AND s3.target_month = ?
        AND s3.close_qty > 0 AND COALESCE(r.sold_w, 0) <= 0
      ORDER BY s3.close_cst DESC LIMIT ?
    `, [latest9005, ...mArgs, latest3001, limit]),
    dbGet(`
      SELECT COUNT(*) as count, ROUND(COALESCE(SUM(s3.close_cst), 0), 0) as total_cost
      FROM erp_snapshots s3
      LEFT JOIN (
        SELECT barcode, SUM(sales_qty) as sold_w
        FROM erp_snapshots WHERE store_code = '3001' AND target_month IN (${ph})
        GROUP BY barcode
      ) r ON r.barcode = s3.barcode
      WHERE s3.store_code = '3001' AND s3.target_month = ?
        AND s3.close_qty > 0 AND COALESCE(r.sold_w, 0) <= 0
    `, [...mArgs, latest3001]),
  ]);

  res.json(setServerCache(cacheKey, { days, months: [...months].reverse(), total: total || { count: 0, total_cost: 0 }, items }, 45000));
}));

dashboardRouter.get('/api/dashboard/best-sellers', requireAnyPerm(['dashboard', 'view'], ['warehouse', 'view'], ['merchandise', 'view']), wrap(async (req, res) => {
  const days = [30, 60, 90].includes(Number(req.query.days)) ? Number(req.query.days) : 90;
  const sort = req.query.sort === 'sales_qty' ? 'sales_qty' : 'sales_amt';
  const limit = Math.max(6, Math.min(100, Number(req.query.limit) || 50));
  const cacheKey = `dashboard:best-sellers:${days}:${sort}:${limit}`;
  const cached = getServerCache(cacheKey);
  if (cached) return res.json(cached);

  const monthCount = days === 30 ? 1 : days === 60 ? 2 : 3;
  const [monthsRows, latest9005Row] = await Promise.all([
    dbAll(`SELECT DISTINCT target_month FROM erp_snapshots WHERE store_code = '3001' ORDER BY target_month DESC LIMIT ?`, [monthCount]),
    dbGet(`SELECT MAX(target_month) as m FROM erp_snapshots WHERE store_code = '9005'`),
  ]);
  const months = monthsRows.map(r => r.target_month);
  const latest3001 = months[0] || '202611';
  const latest9005 = latest9005Row?.m || '202611';
  const ph = months.length ? months.map(() => '?').join(',') : '?';
  const mArgs = months.length ? months : [latest3001];
  const orderCol = sort === 'sales_qty' ? 'SUM(r.sales_qty) DESC, SUM(r.sales_amt) DESC' : 'SUM(r.sales_amt) DESC, SUM(r.sales_qty) DESC';

  const [items, total] = await Promise.all([
    dbAll(`
      SELECT r.barcode,
             COALESCE(NULLIF(p.name_vn,''), MAX(r.product_name)) as product_name,
             COALESCE(NULLIF(p.supplier_name,''), MAX(r.supplier_code), 'Khác') as supplier,
             ROUND(SUM(r.sales_qty), 0) as sold_qty,
             ROUND(SUM(r.sales_amt), 0) as sales_amt,
             ROUND(SUM(r.cogs), 0) as cogs,
             COALESCE(s3.close_qty, 0) as stock_3001,
             COALESCE(s9.close_qty, 0) as stock_9005,
             COALESCE(p.min_stock_3001, 2) as min_stock
      FROM erp_snapshots r
      LEFT JOIN products p ON p.barcode = r.barcode
      LEFT JOIN erp_snapshots s3 ON s3.barcode = r.barcode AND s3.store_code = '3001' AND s3.target_month = ?
      LEFT JOIN erp_snapshots s9 ON s9.barcode = r.barcode AND s9.store_code = '9005' AND s9.target_month = ?
      WHERE r.store_code = '3001' AND r.target_month IN (${ph})
        AND COALESCE(NULLIF(p.item_type,''), 'PRODUCT') = 'PRODUCT'
      GROUP BY r.barcode
      HAVING SUM(r.sales_qty) > 0
      ORDER BY ${orderCol} LIMIT ?
    `, [latest3001, latest9005, ...mArgs, limit]),
    dbGet(`
      SELECT COUNT(*) as count,
             ROUND(COALESCE(SUM(sold_qty), 0), 0) as total_qty,
             ROUND(COALESCE(SUM(sales_amt), 0), 0) as total_sales_amt
      FROM (
        SELECT r.barcode, SUM(r.sales_qty) as sold_qty, SUM(r.sales_amt) as sales_amt
        FROM erp_snapshots r
        LEFT JOIN products p ON p.barcode = r.barcode
        WHERE r.store_code = '3001' AND r.target_month IN (${ph})
          AND COALESCE(NULLIF(p.item_type,''), 'PRODUCT') = 'PRODUCT'
        GROUP BY r.barcode
        HAVING SUM(r.sales_qty) > 0
      )
    `, mArgs),
  ]);

  res.json(setServerCache(cacheKey, { days, sort, months: [...months].reverse(), total: total || { count: 0, total_qty: 0, total_sales_amt: 0 }, items }, 45000));
}));

dashboardRouter.get('/api/dashboard/purchase-suggestions', requireAnyPerm(['dashboard', 'view'], ['merchandise', 'view']), wrap(async (req, res) => {
  const dataset = await computePurchaseDataset(String(req.query.season || 'NORMAL'));
  const urgency = String(req.query.urgency || 'NEED_ORDER');
  const supplier = String(req.query.supplier || 'ALL').trim();
  const q = String(req.query.q || '').trim().toLowerCase();
  const limit = Math.max(1, Math.min(200, Number(req.query.limit) || 12));
  const offset = Math.max(0, Number(req.query.offset) || 0);

  const filtered = dataset.rows.filter(r => {
    if (urgency === 'NEED_ORDER' && r.urgency === 'SAFE') return false;
    if (urgency === 'CRITICAL' && r.urgency !== 'CRITICAL') return false;
    if (supplier && supplier !== 'ALL' && r.supplier_name !== supplier) return false;
    if (q) {
      return (
        String(r.barcode).toLowerCase().includes(q) ||
        String(r.product_name || '').toLowerCase().includes(q) ||
        String(r.supplier_name || '').toLowerCase().includes(q)
      );
    }
    return true;
  });

  res.setHeader('X-Total-Count', String(filtered.length));
  res.json({
    season: dataset.season,
    suggested_season: dataset.suggested_season,
    season_meta: dataset.season_meta,
    latest3001: dataset.latest3001,
    latest9005: dataset.latest9005,
    summary: {
      ...dataset.summary,
      filtered_count: filtered.length,
    },
    suppliers: dataset.suppliers,
    items: filtered.slice(offset, offset + limit),
  });
}));

dashboardRouter.get('/api/dashboard/supplier-info', requireAnyPerm(['dashboard', 'view'], ['merchandise', 'view'], ['master', 'view']), wrap(async (req, res) => {
  const season = String(req.query.season || 'NORMAL');
  const supplierQuery = String(req.query.supplier || '').trim();
  const supplierNameFallback = String(req.query.supplier_name || supplierQuery).trim();
  const focusBarcode = String(req.query.barcode || '').trim();

  const [dataset, partners] = await Promise.all([
    computePurchaseDataset(season),
    dbAll(`SELECT * FROM partners ORDER BY name ASC`),
  ]);

  const qNorm = normSupKey(supplierQuery);
  const nameNorm = normSupKey(supplierNameFallback);
  const partner = partners.find(pt =>
    (supplierQuery && String(pt.code || '').trim() === supplierQuery) ||
    (qNorm && normSupKey(pt.name) === qNorm) ||
    (nameNorm && normSupKey(pt.name) === nameNorm) ||
    (nameNorm.length >= 4 && (normSupKey(pt.name).includes(nameNorm) || nameNorm.includes(normSupKey(pt.name))))
  );

  let focusItem = focusBarcode ? dataset.rows.find(r => r.barcode === focusBarcode) || null : null;
  if (!focusItem && focusBarcode) {
    const prod = await dbGet(`SELECT barcode, name_vn, supplier_code, supplier_name, unit, min_stock_3001 FROM products WHERE barcode = ?`, [focusBarcode]);
    if (prod) {
      focusItem = {
        barcode: prod.barcode,
        product_name: prod.name_vn,
        unit: prod.unit || 'Cái',
        supplier_code: partner?.code || prod.supplier_code || '',
        supplier_name: partner?.name || prod.supplier_name || supplierNameFallback,
        stock_3001: 0,
        stock_9005: 0,
        total_stock: 0,
        adj_monthly_vel: 0,
        safety_stock: Number(prod.min_stock_3001) || 2,
        reorder_point: Number(prod.min_stock_3001) || 2,
        suggested_order_qty: Number(prod.min_stock_3001) || 2,
      };
    }
  }

  const matchSupName = partner?.name || focusItem?.supplier_name || supplierNameFallback;
  const matchNorm = normSupKey(matchSupName);
  const supItems = dataset.rows.filter(r =>
    r.barcode !== focusBarcode &&
    ((partner?.code && r.supplier_code === partner.code) || normSupKey(r.supplier_name) === matchNorm || normSupKey(r.supplier_name) === nameNorm)
  );
  const otherLowStock = supItems.filter(r => r.urgency !== 'SAFE').slice(0, 20);
  const isFactory = String(partner?.partner_type || focusItem?.partner_type || '').toUpperCase() === 'FACTORY';
  const seasonCfg = SEASON_PROFILES[season] || SEASON_PROFILES.NORMAL;

  res.json({
    supplier: {
      code: partner?.code || focusItem?.supplier_code || supplierQuery || '',
      name: partner?.name || matchSupName || 'Nhà cung cấp benom',
      partner_type: partner?.partner_type || (isFactory ? 'FACTORY' : 'TRADING'),
      category: partner?.category || focusItem?.partner_category || '',
      contact_info: partner?.contact_info || '',
      legal_name: partner?.legal_name || '',
      tax_code: partner?.tax_code || '',
      address: partner?.address || '',
      bank_account: partner?.bank_account || '',
      bank_name: partner?.bank_name || '',
      contract_no: partner?.contract_no || '',
      payment_terms: partner?.payment_terms || (isFactory ? '50_50' : '100_NET30'),
      lead_time_days: (isFactory ? 30 : 14) + seasonCfg.extraLeadDays,
      sku_count: dataset.skuCountBySupplier.get(partner?.name || matchSupName) || supItems.length + (focusItem ? 1 : 0),
    },
    focus_item: focusItem,
    other_low_stock_items: otherLowStock,
  });
}));
