import { Router } from 'express';
import {
  dbAll, dbBatch, dbGet, isSofaProduct, SAFE_STACK_HEIGHT_CM, SOFA_MAX_STACK,
} from '../db.mjs';
import { requireAnyPerm, requirePerm } from '../auth.mjs';
import { getOrComputeCache, getServerCache, setServerCache } from '../lib/cache.mjs';
import {
  batchQueryByIds, clearServerCache, getVnDateTime, getVnIsoDate, getVnYearMonth, logAudit, num, wrap,
} from '../lib/helpers.mjs';
import {
  calcStore3001Inventory,
  calcWarehouse9005Footprint,
  computePurchaseDataset,
  getStore3001Alerts,
  normSupKey,
  SEASON_PROFILES,
} from '../lib/erpAnalytics.mjs';
import {
  calcNetSalesExcl,
  loadPosReceiptsLean,
  loadPosSlipNetExclMap,
} from '../lib/posCache.mjs';
import { computeSalesPerformance } from '../lib/salesPerformance.mjs';

export const dashboardRouter = Router();

function pad2(n) { return String(n).padStart(2, '0'); }
function lastDayOfMonth(y, m) {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}
function shiftDaysIso(iso, deltaDays) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}
function shiftYearIso(iso, deltaYears) {
  const [y, m, d] = iso.split('-').map(Number);
  const ny = y + deltaYears;
  const maxD = lastDayOfMonth(ny, m);
  return `${ny}-${pad2(m)}-${pad2(Math.min(d, maxD))}`;
}
function shiftMonthYm(ym, deltaMonths) {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + deltaMonths, 1));
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}`;
}
function pctDelta(cur, prev) {
  if (!prev || prev === 0) return null;
  return Number((((cur - prev) / Math.abs(prev)) * 100).toFixed(1));
}

function resolveDashboardRange(query = {}) {
  const today = getVnIsoDate();
  const curYm = getVnYearMonth();
  const [curY, curM] = curYm.split('-').map(Number);
  const rawPreset = String(query.preset || 'this_month').trim();
  const compare = ['prev', 'yoy', 'none'].includes(String(query.compare || 'prev')) ? String(query.compare || 'prev') : 'prev';
  const rawFrom = String(query.from_date || '').trim();
  const rawTo = String(query.to_date || '').trim();
  const hasCustom = /^\d{4}-\d{2}-\d{2}$/.test(rawFrom) && /^\d{4}-\d{2}-\d{2}$/.test(rawTo) && rawFrom <= rawTo;

  let preset = hasCustom ? 'custom' : rawPreset;
  let fromDate = `${curYm}-01`;
  let toDate = `${curYm}-${pad2(lastDayOfMonth(curY, curM))}`;
  let label = `${pad2(curM)}/${curY}`;
  let isFullSingleMonth = true;
  let singleMonthYm = curYm;

  if (preset === 'custom' && hasCustom) {
    fromDate = rawFrom;
    toDate = rawTo;
    label = rawFrom === rawTo ? rawFrom : `${rawFrom} → ${rawTo}`;
    isFullSingleMonth = false;
    singleMonthYm = '';
  } else if (preset === 'last_month') {
    const lm = shiftMonthYm(curYm, -1);
    const [ly, lmo] = lm.split('-').map(Number);
    fromDate = `${lm}-01`;
    toDate = `${lm}-${pad2(lastDayOfMonth(ly, lmo))}`;
    label = `${pad2(lmo)}/${ly}`;
    isFullSingleMonth = true;
    singleMonthYm = lm;
  } else if (preset === 'today') {
    fromDate = today;
    toDate = today;
    label = today;
    isFullSingleMonth = false;
    singleMonthYm = '';
  } else if (preset === '7d') {
    fromDate = shiftDaysIso(today, -6);
    toDate = today;
    label = `${fromDate.slice(5)} → ${toDate.slice(5)}`;
    isFullSingleMonth = false;
    singleMonthYm = '';
  } else if (preset === 'quarter') {
    const q = Math.floor((curM - 1) / 3) + 1;
    const startM = (q - 1) * 3 + 1;
    const endM = startM + 2;
    fromDate = `${curY}-${pad2(startM)}-01`;
    toDate = `${curY}-${pad2(endM)}-${pad2(lastDayOfMonth(curY, endM))}`;
    label = `Q${q}/${curY}`;
    isFullSingleMonth = false;
    singleMonthYm = '';
  } else if (preset === 'ytd') {
    fromDate = `${curY}-01-01`;
    toDate = today;
    label = `YTD ${curY}`;
    isFullSingleMonth = false;
    singleMonthYm = '';
  } else {
    preset = 'this_month';
  }

  let prevFromDate = '';
  let prevToDate = '';
  let prevLabel = '';
  let prevSingleMonthYm = '';

  if (compare === 'yoy') {
    prevFromDate = shiftYearIso(fromDate, -1);
    prevToDate = shiftYearIso(toDate, -1);
    if (isFullSingleMonth && singleMonthYm) {
      prevSingleMonthYm = shiftMonthYm(singleMonthYm, -12);
      const [py, pm] = prevSingleMonthYm.split('-').map(Number);
      prevLabel = `${pad2(pm)}/${py}`;
    } else if (preset === 'quarter') {
      const q = Math.floor((curM - 1) / 3) + 1;
      prevLabel = `Q${q}/${curY - 1}`;
    } else if (preset === 'ytd') {
      prevLabel = `YTD ${curY - 1}`;
    } else {
      prevLabel = prevFromDate === prevToDate ? prevFromDate : `${prevFromDate} → ${prevToDate}`;
    }
  } else if (compare === 'prev') {
    if (isFullSingleMonth && singleMonthYm) {
      prevSingleMonthYm = shiftMonthYm(singleMonthYm, -1);
      const [py, pm] = prevSingleMonthYm.split('-').map(Number);
      prevFromDate = `${prevSingleMonthYm}-01`;
      prevToDate = `${prevSingleMonthYm}-${pad2(lastDayOfMonth(py, pm))}`;
      prevLabel = `${pad2(pm)}/${py}`;
    } else if (preset === 'quarter') {
      const q = Math.floor((curM - 1) / 3) + 1;
      const pq = q === 1 ? 4 : q - 1;
      const py = q === 1 ? curY - 1 : curY;
      const startM = (pq - 1) * 3 + 1;
      const endM = startM + 2;
      prevFromDate = `${py}-${pad2(startM)}-01`;
      prevToDate = `${py}-${pad2(endM)}-${pad2(lastDayOfMonth(py, endM))}`;
      prevLabel = `Q${pq}/${py}`;
    } else if (preset === 'ytd') {
      prevFromDate = shiftYearIso(fromDate, -1);
      prevToDate = shiftYearIso(toDate, -1);
      prevLabel = `YTD ${curY - 1}`;
    } else {
      const spanDays = Math.max(1, Math.round((new Date(`${toDate}T00:00:00Z`).getTime() - new Date(`${fromDate}T00:00:00Z`).getTime()) / 86400000) + 1);
      prevToDate = shiftDaysIso(fromDate, -1);
      prevFromDate = shiftDaysIso(prevToDate, -(spanDays - 1));
      prevLabel = prevFromDate === prevToDate ? prevFromDate : `${prevFromDate.slice(5)} → ${prevToDate.slice(5)}`;
    }
  }

  return {
    preset,
    compare,
    fromDate,
    toDate,
    label,
    prevFromDate,
    prevToDate,
    prevLabel,
    endYm: toDate.slice(0, 7),
    endYmCompact: toDate.slice(0, 7).replace('-', ''),
    prevEndYm: prevToDate ? prevToDate.slice(0, 7) : '',
    prevEndYmCompact: prevToDate ? prevToDate.slice(0, 7).replace('-', '') : '',
    isFullSingleMonth,
    singleMonthYm,
    prevSingleMonthYm,
  };
}

// ─── 6-PILLAR EXECUTIVE HUB SUMMARY (benom hub 3.0 Unified Timebar Dashboard) ───
dashboardRouter.get('/api/dashboard/hub-summary', requirePerm('dashboard', 'view'), wrap(async (req, res) => {
  const rng = resolveDashboardRange(req.query);
  const cacheKey = `dashboard:hub_summary:${rng.preset}:${rng.fromDate}:${rng.toDate}:${rng.compare}`;
  const payload = await getOrComputeCache(cacheKey, 45000, async () => {
    const vnYm = getVnYearMonth();
    const vnNowDt = getVnDateTime();
    const hasPrev = Boolean(rng.compare !== 'none' && rng.prevFromDate && rng.prevToDate);

    const [
      ciStats,
      orderPeriodStats,
      orderPrevStats,
      handoverPeriodStats,
      warrantyStats,
      qcStats,
      erp9005CurMRow,
      erp3001CurMRow,
      erp9005PrevMRow,
      erp3001PrevMRow,
      agingCurMRow,
      agingPrevMRow,
      allowanceLockRow,
      allowancePeriodStats,
      allowancePrevStats,
      staffKtvCount,
      productStats,
      poPeriodStats,
      poPrevStats,
      poOpenStats,
      partnerStats,
      guideStats,
    ] = await Promise.all([
      dbGet(`SELECT COUNT(*) as total, SUM(CASE WHEN COALESCE(w_why,'') != '' OR COALESCE(ci_demographics,'') != '' THEN 1 ELSE 0 END) as filled FROM customer_insights`),
      dbGet(`
        SELECT COUNT(*) as total,
               COALESCE(SUM(CASE WHEN status IN ('New','Scheduled','In Progress','In Transit') THEN 1 ELSE 0 END), 0) as open_count,
               COALESCE(SUM(CASE WHEN status = 'Done' THEN 1 ELSE 0 END), 0) as done_count,
               COALESCE(SUM(CASE WHEN require_install = 1 THEN 1 ELSE 0 END), 0) as install_count
        FROM orders
        WHERE status NOT IN ('Cancelled','Merged') AND merged_into_order_id IS NULL
          AND COALESCE(NULLIF(delivery_date,''), order_date) BETWEEN ? AND ?
      `, [rng.fromDate, rng.toDate]),
      hasPrev
        ? dbGet(`
            SELECT COUNT(*) as total,
                   COALESCE(SUM(CASE WHEN status = 'Done' THEN 1 ELSE 0 END), 0) as done_count
            FROM orders
            WHERE status NOT IN ('Cancelled','Merged') AND merged_into_order_id IS NULL
              AND COALESCE(NULLIF(delivery_date,''), order_date) BETWEEN ? AND ?
          `, [rng.prevFromDate, rng.prevToDate])
        : Promise.resolve(null),
      dbGet(`
        SELECT COUNT(*) as total,
               ROUND(AVG(CASE WHEN csat_rating > 0 THEN csat_rating END), 2) as avg_csat,
               SUM(CASE WHEN csat_rating > 0 THEN 1 ELSE 0 END) as csat_count
        FROM handovers
        WHERE status != 'Cancelled' AND COALESCE(NULLIF(handover_date,''), substr(created_at,1,10)) BETWEEN ? AND ?
      `, [rng.fromDate, rng.toDate]),
      dbGet(`
        SELECT COUNT(*) as total,
               COALESCE(SUM(CASE WHEN status NOT IN ('Closed','Resolved') THEN 1 ELSE 0 END), 0) as open_count,
               COALESCE(SUM(CASE WHEN status NOT IN ('Closed','Resolved') AND COALESCE(sla_resolve_at,'') != '' AND sla_resolve_at < ? THEN 1 ELSE 0 END), 0) as overdue_count
        FROM warranty_tickets
      `, [vnNowDt]),
      dbGet(`SELECT COUNT(*) as skus, COALESCE(SUM(defective_qty), 0) as units FROM qc_factory_returns WHERE status != 'Closed'`),
      dbGet(`SELECT MAX(target_month) as m FROM erp_snapshots WHERE store_code = '9005' AND target_month <= ?`, [rng.endYmCompact]),
      dbGet(`SELECT MAX(target_month) as m FROM erp_snapshots WHERE store_code = '3001' AND target_month <= ?`, [rng.endYmCompact]),
      hasPrev ? dbGet(`SELECT MAX(target_month) as m FROM erp_snapshots WHERE store_code = '9005' AND target_month <= ?`, [rng.prevEndYmCompact]) : Promise.resolve(null),
      hasPrev ? dbGet(`SELECT MAX(target_month) as m FROM erp_snapshots WHERE store_code = '3001' AND target_month <= ?`, [rng.prevEndYmCompact]) : Promise.resolve(null),
      dbGet(`SELECT MAX(report_month) as m FROM stock_aging_snapshots WHERE report_month <= ?`, [rng.endYmCompact]),
      hasPrev ? dbGet(`SELECT MAX(report_month) as m FROM stock_aging_snapshots WHERE report_month <= ?`, [rng.prevEndYmCompact]) : Promise.resolve(null),
      dbGet(`SELECT month_ym, locked_at, locked_by FROM allowance_locks ORDER BY month_ym DESC LIMIT 1`),
      dbGet(`
        SELECT COUNT(*) as eligible_orders,
               COALESCE(SUM(CASE WHEN o.status = 'Done' THEN 1 ELSE 0 END), 0) as completed_installs,
               COALESCE(SUM(CASE WHEN o.status = 'Done' AND COALESCE(h.completed_bm01, 0) = 0 THEN 1 ELSE 0 END), 0) as unverified_bm01
        FROM orders o
        LEFT JOIN (
          SELECT order_id, MAX(CASE WHEN doc_type = 'BM-01' AND status = 'Completed' THEN 1 ELSE 0 END) as completed_bm01
          FROM handovers GROUP BY order_id
        ) h ON h.order_id = o.id
        WHERE o.require_install = 1 AND o.status NOT IN ('Cancelled','Merged') AND o.merged_into_order_id IS NULL
          AND COALESCE(NULLIF(o.delivery_date,''), o.order_date) BETWEEN ? AND ?
      `, [rng.fromDate, rng.toDate]),
      hasPrev
        ? dbGet(`
            SELECT COUNT(*) as eligible_orders,
                   COALESCE(SUM(CASE WHEN status = 'Done' THEN 1 ELSE 0 END), 0) as completed_installs
            FROM orders
            WHERE require_install = 1 AND status NOT IN ('Cancelled','Merged') AND merged_into_order_id IS NULL
              AND COALESCE(NULLIF(delivery_date,''), order_date) BETWEEN ? AND ?
          `, [rng.prevFromDate, rng.prevToDate])
        : Promise.resolve(null),
      dbGet(`SELECT COUNT(*) as c FROM staff WHERE active = 1`),
      dbGet(`
        SELECT COUNT(*) as total_skus,
               COALESCE(SUM(CASE WHEN pos_status = 'Đang bán' THEN 1 ELSE 0 END), 0) as selling_pos,
               COALESCE(SUM(CASE WHEN product_type = 'Hàng sản xuất' THEN 1 ELSE 0 END), 0) as manufactured
        FROM products
      `),
      dbGet(`
        SELECT COUNT(*) as total_pos,
               COALESCE(SUM(total_after_vat), 0) as total_value
        FROM purchase_orders
        WHERE status != 'Cancelled' AND po_date BETWEEN ? AND ?
      `, [rng.fromDate, rng.toDate]),
      hasPrev
        ? dbGet(`
            SELECT COUNT(*) as total_pos,
                   COALESCE(SUM(total_after_vat), 0) as total_value
            FROM purchase_orders
            WHERE status != 'Cancelled' AND po_date BETWEEN ? AND ?
          `, [rng.prevFromDate, rng.prevToDate])
        : Promise.resolve(null),
      dbGet(`
        SELECT COUNT(*) as total_all,
               COALESCE(SUM(CASE WHEN status NOT IN ('Completed','Cancelled') THEN 1 ELSE 0 END), 0) as open_pos
        FROM purchase_orders
      `),
      dbGet(`SELECT COUNT(*) as c FROM partners`),
      dbGet(`SELECT COUNT(*) as c FROM product_guides`),
    ]);

    const m9005 = erp9005CurMRow?.m || '';
    const m3001 = erp3001CurMRow?.m || '';
    const prevM9005 = erp9005PrevMRow?.m || '';
    const prevM3001 = erp3001PrevMRow?.m || '';
    const agingMonth = agingCurMRow?.m || '';
    const prevAgingMonth = agingPrevMRow?.m || '';
    const lockedYm = allowanceLockRow?.month_ym || '';

    const erpMap = new Map();
    if (m9005) erpMap.set('9005', m9005);
    if (m3001) erpMap.set('3001', m3001);

    let perfParams;
    if (rng.isFullSingleMonth && rng.singleMonthYm) {
      perfParams = {
        granularity: 'month',
        period: rng.singleMonthYm.replace('-', ''),
        compare: rng.compare === 'none' ? 'none' : (rng.compare === 'yoy' ? 'yoy' : 'prev'),
      };
    } else if (rng.preset === 'quarter') {
      const q = Math.floor((Number(rng.endYm.slice(5, 7)) - 1) / 3) + 1;
      perfParams = {
        granularity: 'quarter',
        period: `${rng.endYm.slice(0, 4)}-Q${q}`,
        compare: rng.compare === 'none' ? 'none' : (rng.compare === 'yoy' ? 'yoy' : 'prev'),
      };
    } else if (rng.preset === 'ytd') {
      perfParams = {
        granularity: 'year',
        period: rng.endYm.slice(0, 4),
        compare: rng.compare === 'none' ? 'none' : 'prev',
      };
    } else {
      perfParams = {
        granularity: 'month',
        from_date: rng.fromDate,
        to_date: rng.toDate,
        compare: rng.compare === 'none' ? 'none' : 'prev',
      };
    }

    const [
      allReceipts,
      slipExclMap,
      perfReport,
      wh9005Agg,
      st3001Agg,
      prevWhAgg,
      recent3001Months,
      agingAgg,
      prevAgingAgg,
      logPeriodAgg,
      logPrevAgg,
      logAllAgg,
      wh9005Footprint,
      purchaseDataset,
    ] = await Promise.all([
      loadPosReceiptsLean(),
      loadPosSlipNetExclMap(),
      computeSalesPerformance(perfParams).catch(() => null),
      m9005
        ? dbGet(`SELECT COUNT(*) as skus, ROUND(SUM(close_qty)) as qty, ROUND(SUM(close_cst)) as cost FROM erp_snapshots WHERE store_code = '9005' AND target_month = ? AND close_qty > 0`, [m9005])
        : Promise.resolve(null),
      m3001
        ? dbGet(`
            SELECT
              SUM(CASE WHEN close_qty > 0 THEN 1 ELSE 0 END) as skus,
              ROUND(SUM(CASE WHEN close_qty > 0 THEN close_qty ELSE 0 END)) as qty,
              ROUND(SUM(CASE WHEN close_qty > 0 THEN close_cst ELSE 0 END)) as cost,
              SUM(CASE WHEN close_qty < 0 THEN 1 ELSE 0 END) as neg_skus
            FROM erp_snapshots WHERE store_code = '3001' AND target_month = ?
          `, [m3001])
        : Promise.resolve(null),
      hasPrev && (prevM9005 || prevM3001)
        ? dbGet(`
            SELECT ROUND(SUM(CASE WHEN close_qty > 0 THEN close_cst ELSE 0 END)) as total_cost
            FROM erp_snapshots
            WHERE (store_code = '9005' AND target_month = ?) OR (store_code = '3001' AND target_month = ?)
          `, [prevM9005 || '__NONE__', prevM3001 || '__NONE__'])
        : Promise.resolve(null),
      dbAll(`SELECT DISTINCT target_month FROM erp_snapshots WHERE store_code = '3001' ORDER BY target_month DESC LIMIT 3`),
      agingMonth
        ? dbGet(`
            SELECT ROUND(SUM(amt_7_12 + amt_13_24 + amt_25_36 + amt_gt36)) as over_6m_val,
                   ROUND(SUM(amt_13_24 + amt_25_36 + amt_gt36)) as over_12m_val,
                   ROUND(SUM(close_cst)) as total_val
            FROM stock_aging_snapshots WHERE report_month = ?
          `, [agingMonth])
        : Promise.resolve(null),
      hasPrev && prevAgingMonth
        ? dbGet(`
            SELECT ROUND(SUM(amt_7_12 + amt_13_24 + amt_25_36 + amt_gt36)) as over_6m_val,
                   ROUND(SUM(amt_13_24 + amt_25_36 + amt_gt36)) as over_12m_val,
                   ROUND(SUM(close_cst)) as total_val
            FROM stock_aging_snapshots WHERE report_month = ?
          `, [prevAgingMonth])
        : Promise.resolve(null),
      dbGet(`
        SELECT
          SUM(CASE WHEN COALESCE(merged_into,'') = '' THEN 1 ELSE 0 END) as slips,
          ROUND(SUM(fee_3pl)) as fee_3pl,
          ROUND(SUM(delivery_cust_pay + install_cust_pay)) as cust_paid,
          ROUND(SUM(net_sales_excl_tax)) as net_sales
        FROM delivery_tracking
        WHERE COALESCE(NULLIF(sales_day,''), sales_month || '-01') BETWEEN ? AND ?
      `, [rng.fromDate, rng.toDate]),
      hasPrev
        ? dbGet(`
            SELECT
              SUM(CASE WHEN COALESCE(merged_into,'') = '' THEN 1 ELSE 0 END) as slips,
              ROUND(SUM(fee_3pl)) as fee_3pl,
              ROUND(SUM(delivery_cust_pay + install_cust_pay)) as cust_paid,
              ROUND(SUM(net_sales_excl_tax)) as net_sales
            FROM delivery_tracking
            WHERE COALESCE(NULLIF(sales_day,''), sales_month || '-01') BETWEEN ? AND ?
          `, [rng.prevFromDate, rng.prevToDate])
        : Promise.resolve(null),
      dbGet(`
        SELECT
          SUM(CASE WHEN COALESCE(merged_into,'') = '' THEN 1 ELSE 0 END) as slips,
          ROUND(SUM(fee_3pl)) as fee_3pl
        FROM delivery_tracking
      `),
      calcWarehouse9005Footprint(false).catch(() => null),
      computePurchaseDataset('NORMAL').catch(() => null),
    ]);

    const storeAlerts = m3001
      ? await getStore3001Alerts(erpMap, recent3001Months.map(r => r.target_month)).catch(() => null)
      : null;

    // Compute exact Net Sale (excl. Tax) & AOV (excl. Tax) for selected period + comparison period in RAM
    const monthBuckets = new Map();
    let totalSlipsAll = 0;
    let totalRevExclAll = 0;
    let sSlips = 0, sRevIncl = 0, sRevExcl = 0, sItems = 0, sPayTotal = 0, sCashless = 0;
    let pSlips = 0, pRevExcl = 0;

    for (const r of allReceipts) {
      const ym = r.sales_month || '';
      const dt = r.sales_date || (ym ? `${ym}-01` : '');
      if (!ym) continue;
      let b = monthBuckets.get(ym);
      if (!b) {
        b = { sales_month: ym, slips: 0, net_sales_incl: 0, net_sales_excl: 0 };
        monthBuckets.set(ym, b);
      }
      const isSales = r.div_type === 'Sales';
      const isSalesOrReturn = isSales || r.div_type === 'Return';
      if (isSales) {
        b.slips += 1;
        totalSlipsAll += 1;
      }
      if (isSalesOrReturn) {
        const revIncl = num(r.net_sales_incl);
        const revExcl = calcNetSalesExcl(r.slip_no, revIncl, slipExclMap);
        b.net_sales_incl += revIncl;
        b.net_sales_excl += revExcl;
        totalRevExclAll += revExcl;

        if (dt >= rng.fromDate && dt <= rng.toDate) {
          if (isSales) sSlips += 1;
          sRevIncl += revIncl;
          sRevExcl += revExcl;
          sItems += num(r.items);
          const cl = num(r.credit) + num(r.bank) + num(r.momo) + num(r.vnpay) + num(r.receivable);
          sCashless += cl;
          sPayTotal += num(r.cash) + cl;
        }
        if (hasPrev && dt >= rng.prevFromDate && dt <= rng.prevToDate) {
          if (isSales) pSlips += 1;
          pRevExcl += revExcl;
        }
      }
    }

    sRevIncl = Math.round(sRevIncl);
    sRevExcl = Math.round(sRevExcl);
    pRevExcl = Math.round(pRevExcl);
    totalRevExclAll = Math.round(totalRevExclAll);
    const curAov = sSlips > 0 ? Math.round(sRevExcl / sSlips) : 0;
    const prevAov = pSlips > 0 ? Math.round(pRevExcl / pSlips) : 0;

    const recentSalesMonths = Array.from(monthBuckets.values())
      .filter(b => b.sales_month <= rng.endYm)
      .sort((a, b) => a.sales_month.localeCompare(b.sales_month))
      .slice(-6)
      .map(b => ({
        sales_month: b.sales_month,
        slips: b.slips,
        net_sales_incl: Math.round(b.net_sales_incl),
        net_sales_excl: Math.round(b.net_sales_excl),
      }));

    // Official Gross Profit % = (SALE - COGS - DISCARD/THEFT + CLAIMBACK) / SALE
    const gpPct = Number(perfReport?.totals?.margin_pct || 0);
    const gpCogsPct = Number(perfReport?.totals?.margin_cogs_pct || gpPct);
    const prevGpPct = hasPrev ? Number(perfReport?.totals?.prev_margin_pct || 0) : 0;
    const gpVnd = Math.round(Number(perfReport?.totals?.profit || 0));
    const gpLossCst = Math.round(Number(perfReport?.totals?.loss_cst || 0));
    const gpDiscardCst = Math.round(Number(perfReport?.totals?.discard_cst || 0));
    const gpTheftCst = Math.round(Number(perfReport?.totals?.theft_cst || 0));
    const gpClaimback = Math.round(Number(perfReport?.totals?.claimback_amt || 0));
    const gpDeltaPp = hasPrev && perfReport?.totals && prevGpPct > 0 ? Number((gpPct - prevGpPct).toFixed(1)) : null;

    const lFee = num(logPeriodAgg?.fee_3pl);
    const lPrevFee = num(logPrevAgg?.fee_3pl);
    const lCustPaid = num(logPeriodAgg?.cust_paid);
    const lNet = num(logPeriodAgg?.net_sales);
    const feeVsStorePct = sRevExcl > 0 ? Number(((lFee / sRevExcl) * 100).toFixed(1)) : 0;
    const prevFeeVsStorePct = hasPrev && pRevExcl > 0 ? Number(((lPrevFee / pRevExcl) * 100).toFixed(1)) : 0;
    const feeVsStoreDeltaPp = hasPrev && pRevExcl > 0 ? Number((feeVsStorePct - prevFeeVsStorePct).toFixed(1)) : null;

    const oTotal = num(orderPeriodStats?.total);
    const oDone = num(orderPeriodStats?.done_count);
    const oPrevTotal = num(orderPrevStats?.total);

    const totalStockCost = num(wh9005Agg?.cost) + num(st3001Agg?.cost);
    const prevTotalStockCost = num(prevWhAgg?.total_cost);
    const agingTotal = num(agingAgg?.total_val);
    const over6mVal = num(agingAgg?.over_6m_val);
    const over12mVal = num(agingAgg?.over_12m_val);
    const prevOver12mVal = num(prevAgingAgg?.over_12m_val);
    const over6mPct = agingTotal > 0 ? Number(((over6mVal / agingTotal) * 100).toFixed(1)) : 0;
    const over12mPct = agingTotal > 0 ? Number(((over12mVal / agingTotal) * 100).toFixed(1)) : 0;

    const alEligible = num(allowancePeriodStats?.eligible_orders);
    const alDone = num(allowancePeriodStats?.completed_installs);
    const alUnverified = num(allowancePeriodStats?.unverified_bm01);
    const alPrevDone = num(allowancePrevStats?.completed_installs);

    const poVal = num(poPeriodStats?.total_value);
    const prevPoVal = num(poPrevStats?.total_value);

    return {
      filter: {
        preset: rng.preset,
        compare: rng.compare,
        from_date: rng.fromDate,
        to_date: rng.toDate,
        label: rng.label,
        prev_from_date: rng.prevFromDate,
        prev_to_date: rng.prevToDate,
        prev_label: rng.prevLabel,
        end_ym: rng.endYm,
      },
      sales: {
        latest_month: rng.endYm,
        slips: sSlips,
        prev_slips: pSlips,
        slips_delta_pct: hasPrev ? pctDelta(sSlips, pSlips) : null,
        net_sales_incl: sRevIncl,
        net_sales_excl: sRevExcl,
        prev_net_sales_excl: pRevExcl,
        rev_delta_pct: hasPrev ? pctDelta(sRevExcl, pRevExcl) : null,
        gp_pct: gpPct,
        gp_cogs_pct: gpCogsPct,
        gp_vnd: gpVnd,
        gp_loss_cst: gpLossCst,
        gp_discard_cst: gpDiscardCst,
        gp_theft_cst: gpTheftCst,
        gp_claimback_amt: gpClaimback,
        prev_gp_pct: prevGpPct,
        gp_delta_pp: gpDeltaPp,
        aov: curAov,
        prev_aov: prevAov,
        aov_delta_pct: hasPrev ? pctDelta(curAov, prevAov) : null,
        upt: sSlips > 0 ? Number((sItems / sSlips).toFixed(2)) : 0,
        cashless_pct: sPayTotal > 0 ? Number(((sCashless / sPayTotal) * 100).toFixed(1)) : 0,
        total_months: monthBuckets.size,
        total_slips_all: totalSlipsAll,
        total_rev_all: totalRevExclAll,
        ci_total: num(ciStats?.total),
        ci_filled: num(ciStats?.filled),
        recent_months: recentSalesMonths,
      },
      operations: {
        total_orders: oTotal,
        prev_orders: oPrevTotal,
        orders_delta_pct: hasPrev ? pctDelta(oTotal, oPrevTotal) : null,
        open_orders: num(orderPeriodStats?.open_count),
        done_orders: oDone,
        install_orders: num(orderPeriodStats?.install_count),
        current_month: rng.label,
        month_orders: oTotal,
        month_done: oDone,
        month_completion_pct: oTotal > 0 ? Number(((oDone / oTotal) * 100).toFixed(1)) : 0,
        handovers_total: num(handoverPeriodStats?.total),
        avg_csat: Number(handoverPeriodStats?.avg_csat || 0),
        csat_count: num(handoverPeriodStats?.csat_count),
        warranty_open: num(warrantyStats?.open_count),
        warranty_overdue: num(warrantyStats?.overdue_count),
        warranty_total: num(warrantyStats?.total),
        qc_defective_units: num(qcStats?.units),
      },
      warehouse: {
        month_9005: m9005,
        skus_9005: num(wh9005Agg?.skus),
        qty_9005: num(wh9005Agg?.qty),
        cost_9005: num(wh9005Agg?.cost),
        footprint_m2: Number(wh9005Footprint?.total_area_m2 || 0),
        capacity_m2: 300,
        month_3001: m3001,
        skus_3001: num(st3001Agg?.skus),
        qty_3001: num(st3001Agg?.qty),
        cost_3001: num(st3001Agg?.cost),
        total_stock_cost: totalStockCost,
        stock_delta_pct: hasPrev ? pctDelta(totalStockCost, prevTotalStockCost) : null,
        negative_skus_3001: num(st3001Agg?.neg_skus),
        replenish_needed_count: Number(storeAlerts?.replenishAlerts?.length || 0),
        aging_month: agingMonth,
        aging_over_6m_val: over6mVal,
        aging_over_6m_pct: over6mPct,
        aging_over_12m_val: over12mVal,
        aging_over_12m_pct: over12mPct,
        aging_12m_delta_pct: hasPrev ? pctDelta(over12mVal, prevOver12mVal) : null,
        aging_total_val: agingTotal,
      },
      logistics: {
        latest_month: rng.label,
        month_slips: num(logPeriodAgg?.slips),
        month_fee_3pl: lFee,
        prev_fee_3pl: lPrevFee,
        fee_delta_pct: hasPrev ? pctDelta(lFee, lPrevFee) : null,
        month_cust_paid: lCustPaid,
        month_net_sales: lNet,
        fee_ratio_pct: lNet > 0 ? Number(((lFee / lNet) * 100).toFixed(1)) : 0,
        cust_recovery_pct: lFee > 0 ? Number(((lCustPaid / lFee) * 100).toFixed(1)) : 0,
        fee_vs_store_sales_pct: feeVsStorePct,
        fee_vs_store_delta_pp: feeVsStoreDeltaPp,
        total_slips_all: num(logAllAgg?.slips),
        total_fee_all: num(logAllAgg?.fee_3pl),
      },
      allowance: {
        latest_locked_month: lockedYm,
        locked_by: allowanceLockRow?.locked_by || '',
        eligible_orders: alEligible,
        completed_installs: alDone,
        installs_delta_pct: hasPrev ? pctDelta(alDone, alPrevDone) : null,
        open_month: rng.label,
        open_month_installs: alDone,
        open_month_unverified_bm01: alUnverified,
        active_staff: num(staffKtvCount?.c),
      },
      products: {
        total_skus: num(productStats?.total_skus),
        selling_pos: num(productStats?.selling_pos),
        manufactured: num(productStats?.manufactured),
        total_pos: num(poPeriodStats?.total_pos),
        total_pos_all: num(poOpenStats?.total_all),
        open_pos: num(poOpenStats?.open_pos),
        po_total_value: poVal,
        po_val_delta_pct: hasPrev ? pctDelta(poVal, prevPoVal) : null,
        critical_reorder_count: Number(purchaseDataset?.summary?.critical_count || 0),
        need_order_count: Number(purchaseDataset?.summary?.need_order_count || 0),
        suppliers_count: num(partnerStats?.c),
        guides_count: num(guideStats?.c),
      },
    };
  });
  res.json(payload);
}));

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
