import { dbAll } from '../db.mjs';
import { getServerCache, setServerCache } from './cache.mjs';
import { batchQueryByIds } from './helpers.mjs';
import {
  calcNetSalesExcl,
  DEFAULT_VAT_RATE,
  loadLayer1Monthly3001,
  loadPosReceiptsLean,
  loadPosSlipNetExclMap,
} from './posCache.mjs';

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

const VAT_RATE = DEFAULT_VAT_RATE;
const exclTax = (v) => Math.round(num(v) / VAT_RATE);

const pct = (part, total, digits = 1) =>
  total > 0 ? Number(((part / total) * 100).toFixed(digits)) : 0;

const deltaPct = (cur, prev) => {
  if (prev === 0 && cur === 0) return 0;
  if (prev === 0) return cur > 0 ? 100 : -100;
  return Number((((cur - prev) / Math.abs(prev)) * 100).toFixed(1));
};

function isoToWeekKey(isoDate) {
  const d = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return '0000-W00';
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil((((d - yearStart) / 86400000) + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

function isoToQuarterKey(isoDate) {
  const y = isoDate.slice(0, 4);
  const m = Number(isoDate.slice(5, 7)) || 1;
  const q = Math.ceil(m / 3);
  return `${y}-Q${q}`;
}

function isoToPeriodKey(isoDate, granularity) {
  if (!isoDate) return '';
  if (granularity === 'week') return isoToWeekKey(isoDate);
  if (granularity === 'quarter') return isoToQuarterKey(isoDate);
  if (granularity === 'year') return isoDate.slice(0, 4);
  return isoDate.slice(0, 7); // month: YYYY-MM
}

function monthToPeriodKey(ym, granularity) {
  if (!ym) return '';
  const y = ym.slice(0, 4);
  const m = Number(ym.slice(5, 7)) || 1;
  if (granularity === 'quarter') return `${y}-Q${Math.ceil(m / 3)}`;
  if (granularity === 'year') return y;
  return ym;
}

function getDayOfWeekIndex(isoDate) {
  // 0 = Mon, 1 = Tue, ..., 6 = Sun
  const d = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return 0;
  return (d.getUTCDay() + 6) % 7;
}

const DOW_LABELS = [
  { key: 'Mon', vi: 'Thứ 2', en: 'Mon' },
  { key: 'Tue', vi: 'Thứ 3', en: 'Tue' },
  { key: 'Wed', vi: 'Thứ 4', en: 'Wed' },
  { key: 'Thu', vi: 'Thứ 5', en: 'Thu' },
  { key: 'Fri', vi: 'Thứ 6', en: 'Fri' },
  { key: 'Sat', vi: 'Thứ 7', en: 'Sat' },
  { key: 'Sun', vi: 'CN', en: 'Sun' },
];

const REVENUE_TIERS = [
  { key: 't1', labelVi: '< 200k đ', labelEn: '< 200k VND', min: 0, max: 200000 },
  { key: 't2', labelVi: '200k – 500k đ', labelEn: '200k – 500k VND', min: 200000, max: 500000 },
  { key: 't3', labelVi: '500k – 1M đ', labelEn: '500k – 1M VND', min: 500000, max: 1000000 },
  { key: 't4', labelVi: '1M – 3M đ', labelEn: '1M – 3M VND', min: 1000000, max: 3000000 },
  { key: 't5', labelVi: '3M – 10M đ', labelEn: '3M – 10M VND', min: 3000000, max: 10000000 },
  { key: 't6', labelVi: '≥ 10M đ', labelEn: '≥ 10M VND', min: 10000000, max: Infinity },
];

const BASKET_TIERS = [
  { key: 'b1', labelVi: '1 SP / đơn', labelEn: '1 item / slip', min: 1, max: 1 },
  { key: 'b2', labelVi: '2–3 SP / đơn', labelEn: '2–3 items / slip', min: 2, max: 3 },
  { key: 'b3', labelVi: '4–5 SP / đơn', labelEn: '4–5 items / slip', min: 4, max: 5 },
  { key: 'b4', labelVi: '6+ SP / đơn', labelEn: '6+ items / slip', min: 6, max: Infinity },
];

const PAYMENT_KEYS = [
  { key: 'credit', labelVi: 'Thẻ tín dụng (Credit)', labelEn: 'Credit Card', color: '#224B85' },
  { key: 'bank', labelVi: 'Chuyển khoản (Bank)', labelEn: 'Bank Transfer', color: '#234E36' },
  { key: 'cash', labelVi: 'Tiền mặt (Cash)', labelEn: 'Cash', color: '#B57335' },
  { key: 'receivable', labelVi: 'Công nợ (Receivable)', labelEn: 'Receivable / B2B', color: '#6B4E71' },
  { key: 'momo', labelVi: 'Ví MoMo', labelEn: 'MoMo Wallet', color: '#A50064' },
  { key: 'vnpay', labelVi: 'VNPay QR', labelEn: 'VNPay QR', color: '#0066B3' },
];

const HOUR_SLOTS = [
  { key: 'morning', labelVi: 'Sáng (09–12h)', labelEn: 'Morning (09–12h)', min: 0, max: 11 },
  { key: 'midday', labelVi: 'Trưa (12–15h)', labelEn: 'Midday (12–15h)', min: 12, max: 14 },
  { key: 'afternoon', labelVi: 'Chiều (15–18h)', labelEn: 'Afternoon (15–18h)', min: 15, max: 17 },
  { key: 'evening', labelVi: 'Tối (18–21h)', labelEn: 'Evening (18–21h)', min: 18, max: 20 },
  { key: 'late', labelVi: 'Sau 21h', labelEn: 'Late (21h+)', min: 21, max: 23 },
];

function summarizeSlice(rows, slipExclMap = null) {
  let salesSlips = 0;
  let merchSalesSlips = 0;
  let merchGrossSales = 0;
  let returnSlips = 0;
  let deleteSlips = 0;
  let offsetSlips = 0;
  let netItems = 0;
  let salesItems = 0;
  let netSalesIncl = 0;
  let netSalesExcl = 0;
  let grossSalesOnly = 0;
  let grossSalesExcl = 0;
  let returnSalesIncl = 0;
  let deleteValueIncl = 0;
  let totalDiscOnTotal = 0;
  const activeDates = new Set();

  const payTotals = Object.fromEntries(PAYMENT_KEYS.map(p => [p.key, { amount: 0, slips: 0 }]));

  for (const r of rows) {
    const ty = r.div_type || 'Sales';
    const val = num(r.net_sales_incl);
    const qty = num(r.items);
    if (ty === 'Sales') {
      const valExcl = calcNetSalesExcl(r.slip_no, val, slipExclMap);
      salesSlips++;
      salesItems += qty;
      netItems += qty;
      grossSalesOnly += val;
      grossSalesExcl += valExcl;
      netSalesIncl += val;
      netSalesExcl += valExcl;
      if (val >= 50000) {
        merchSalesSlips++;
        merchGrossSales += val;
      }
      totalDiscOnTotal += Math.abs(num(r.disc_on_total));
      if (r.sales_date) activeDates.add(r.sales_date);
      for (const pk of PAYMENT_KEYS) {
        const pv = num(r[pk.key]);
        if (pv !== 0) {
          payTotals[pk.key].amount += pv;
          payTotals[pk.key].slips++;
        }
      }
    } else if (ty === 'Return') {
      const valExcl = calcNetSalesExcl(r.slip_no, val, slipExclMap);
      returnSlips++;
      netItems += qty; // usually negative in POS
      returnSalesIncl += Math.abs(val);
      netSalesIncl += val;
      netSalesExcl += valExcl;
      for (const pk of PAYMENT_KEYS) {
        const pv = num(r[pk.key]);
        if (pv !== 0) payTotals[pk.key].amount += pv;
      }
    } else if (ty === 'Delete') {
      deleteSlips++;
      deleteValueIncl += Math.abs(val);
    } else if (ty === 'Offset') {
      offsetSlips++;
    }
  }

  const totalSlipsAll = rows.length;
  const customerCount = salesSlips; // 1 Sales slip = 1 checkout customer transaction
  const activeDays = Math.max(1, activeDates.size);
  const aov = customerCount > 0 ? Math.round(grossSalesOnly / customerCount) : 0;
  const aovExcl = customerCount > 0 ? Math.round(netSalesExcl / customerCount) : 0;
  const merchAov = merchSalesSlips > 0 ? Math.round(merchGrossSales / merchSalesSlips) : aov;
  const arpc = customerCount > 0 ? Math.round(netSalesIncl / customerCount) : 0;
  const upt = customerCount > 0 ? Number((salesItems / customerCount).toFixed(2)) : 0;
  const avgOrdersPerDay = Number((customerCount / activeDays).toFixed(1));
  const avgRevPerDay = Math.round(netSalesIncl / activeDays);
  const avgRevPerDayExcl = Math.round(netSalesExcl / activeDays);
  const returnRateSlip = customerCount > 0 ? pct(returnSlips, customerCount, 2) : 0;
  const returnRateVal = grossSalesOnly > 0 ? pct(returnSalesIncl, grossSalesOnly, 2) : 0;
  const deleteRateSlip = totalSlipsAll > 0 ? pct(deleteSlips, salesSlips + deleteSlips, 2) : 0;
  const payNetSum = PAYMENT_KEYS.reduce((s, pk) => s + payTotals[pk.key].amount, 0);

  return {
    total_slips_all: totalSlipsAll,
    sales_slips: salesSlips,
    customers: customerCount,
    return_slips: returnSlips,
    delete_slips: deleteSlips,
    offset_slips: offsetSlips,
    active_days: activeDates.size,
    sales_items: Math.round(salesItems),
    net_items: Math.round(netItems),
    gross_sales_incl: Math.round(grossSalesOnly),
    gross_sales_excl: Math.round(grossSalesExcl),
    net_sales_incl: Math.round(netSalesIncl),
    net_sales_excl: Math.round(netSalesExcl),
    return_sales_incl: Math.round(returnSalesIncl),
    delete_value_incl: Math.round(deleteValueIncl),
    total_disc_on_total: Math.round(totalDiscOnTotal),
    aov,
    aov_excl: aovExcl,
    merch_aov: merchAov,
    merch_slips: merchSalesSlips,
    arpc,
    upt,
    avg_orders_per_day: avgOrdersPerDay,
    avg_rev_per_day: avgRevPerDay,
    avg_rev_per_day_excl: avgRevPerDayExcl,
    return_rate_slip_pct: returnRateSlip,
    return_rate_val_pct: returnRateVal,
    delete_rate_slip_pct: deleteRateSlip,
    payment_total: Math.round(payNetSum),
    payTotals,
  };
}

function normalizeStoreFilter(raw) {
  const s = String(raw || 'ALL').trim().toUpperCase();
  return s === '1001' || s === '3001' ? s : 'ALL';
}

function receiptMatchesStore(r, storeFilter) {
  if (storeFilter === 'ALL') return true;
  return String(r.store_code || '3001') === storeFilter;
}

export async function computeSalesOverview(params = {}) {
  const granularity = ['week', 'month', 'quarter', 'year'].includes(params.granularity)
    ? params.granularity
    : 'month';
  const compareMode = params.compare === 'none' ? 'none' : params.compare === 'yoy' ? 'yoy' : 'prev';
  const requestedPeriod = String(params.period || '').trim();
  const storeFilter = normalizeStoreFilter(params.store);
  const rawFromIn = String(params.from_date || '').trim();
  const rawToIn = String(params.to_date || '').trim();
  const rawFrom = /^\d{4}-\d{2}-\d{2}$/.test(rawFromIn) ? rawFromIn : (/^\d{4}-\d{2}-\d{2}$/.test(rawToIn) ? rawToIn : '');
  const rawTo = /^\d{4}-\d{2}-\d{2}$/.test(rawToIn) ? rawToIn : rawFrom;
  const hasCustomRange = Boolean(rawFrom && rawTo && rawFrom <= rawTo);

  const cacheKey = `sales:overview:${storeFilter}:${granularity}:${requestedPeriod || 'LATEST'}:${compareMode}:${hasCustomRange ? `${rawFrom}_${rawTo}` : 'NO_RANGE'}`;
  const cached = getServerCache(cacheKey);
  if (cached) return cached;

  const [rawReceipts, allLayer1, slipExclMap] = await Promise.all([
    loadPosReceiptsLean(),
    storeFilter === '1001'
      ? Promise.resolve([])
      : loadLayer1Monthly3001(),
    loadPosSlipNetExclMap(),
  ]);
  const allReceipts = storeFilter === 'ALL'
    ? rawReceipts
    : rawReceipts.filter(r => receiptMatchesStore(r, storeFilter));

  if (!allReceipts.length) {
    return {
      store: storeFilter,
      granularity,
      period: '',
      compare_period: '',
      available_periods: [],
      kpis: null,
      payments: [],
      revenue_tiers: [],
      basket_tiers: [],
      hour_slots: [],
      hourly: [],
      day_of_week: [],
      categories: [],
      staff: [],
      terminals: [],
      trend: [],
      monthly_reconciliation: [],
      insights: [],
    };
  }

  // Group receipts by period
  const periodMap = new Map();
  for (const r of allReceipts) {
    const pk = isoToPeriodKey(r.sales_date, granularity);
    if (!pk) continue;
    if (!periodMap.has(pk)) periodMap.set(pk, []);
    periodMap.get(pk).push(r);
  }
  const availablePeriods = [...periodMap.keys()].sort();
  let activePeriod = availablePeriods.includes(requestedPeriod)
    ? requestedPeriod
    : availablePeriods[availablePeriods.length - 1];
  let comparePeriod = '';
  let curRows = [];
  let prevRows = [];

  if (hasCustomRange) {
    activePeriod = `${rawFrom} → ${rawTo}`;
    curRows = allReceipts.filter(r => r.sales_date >= rawFrom && r.sales_date <= rawTo);
    if (compareMode !== 'none') {
      const tFrom = Date.parse(`${rawFrom}T00:00:00Z`);
      const tTo = Date.parse(`${rawTo}T00:00:00Z`);
      const spanDays = Math.max(1, Math.round((tTo - tFrom) / 86400000) + 1);
      const prevTo = new Date(tFrom - 86400000).toISOString().slice(0, 10);
      const prevFrom = new Date(tFrom - spanDays * 86400000).toISOString().slice(0, 10);
      comparePeriod = `${prevFrom} → ${prevTo}`;
      prevRows = allReceipts.filter(r => r.sales_date >= prevFrom && r.sales_date <= prevTo);
    }
  } else {
    const activeIdx = availablePeriods.indexOf(activePeriod);
    if (compareMode === 'prev' && activeIdx > 0) {
      comparePeriod = availablePeriods[activeIdx - 1];
    } else if (compareMode === 'yoy') {
      const [yStr, rest] = activePeriod.split('-');
      const cand = rest ? `${Number(yStr) - 1}-${rest}` : `${Number(yStr) - 1}`;
      if (availablePeriods.includes(cand)) comparePeriod = cand;
    }
    curRows = periodMap.get(activePeriod) || [];
    prevRows = comparePeriod ? (periodMap.get(comparePeriod) || []) : [];
  }
  const curSum = summarizeSlice(curRows, slipExclMap);
  const prevSum = comparePeriod ? summarizeSlice(prevRows, slipExclMap) : null;

  // Build KPI comparison object
  const kpis = {
    ...curSum,
    prev: prevSum
      ? {
          customers: prevSum.customers,
          sales_slips: prevSum.sales_slips,
          net_items: prevSum.net_items,
          net_sales_incl: prevSum.net_sales_incl,
          net_sales_excl: prevSum.net_sales_excl,
          aov: prevSum.aov,
          aov_excl: prevSum.aov_excl,
          arpc: prevSum.arpc,
          upt: prevSum.upt,
          return_rate_val_pct: prevSum.return_rate_val_pct,
          delete_rate_slip_pct: prevSum.delete_rate_slip_pct,
        }
      : null,
    delta: prevSum
      ? {
          customers_pct: deltaPct(curSum.customers, prevSum.customers),
          sales_slips_pct: deltaPct(curSum.sales_slips, prevSum.sales_slips),
          net_items_pct: deltaPct(curSum.net_items, prevSum.net_items),
          net_sales_incl_pct: deltaPct(curSum.net_sales_incl, prevSum.net_sales_incl),
          net_sales_excl_pct: deltaPct(curSum.net_sales_excl, prevSum.net_sales_excl),
          aov_pct: deltaPct(curSum.aov_excl, prevSum.aov_excl),
          arpc_pct: deltaPct(curSum.arpc, prevSum.arpc),
          upt_pct: deltaPct(curSum.upt, prevSum.upt),
          return_rate_pp: Number((curSum.return_rate_val_pct - prevSum.return_rate_val_pct).toFixed(2)),
          delete_rate_pp: Number((curSum.delete_rate_slip_pct - prevSum.delete_rate_slip_pct).toFixed(2)),
        }
      : null,
  };
  delete kpis.payTotals;

  // Payment method breakdown (with % share & delta vs prev)
  const payments = PAYMENT_KEYS.map(pk => {
    const curAmt = Math.round(curSum.payTotals[pk.key].amount);
    const curSlips = curSum.payTotals[pk.key].slips;
    const prevAmt = prevSum ? Math.round(prevSum.payTotals[pk.key].amount) : 0;
    const sharePct = pct(curAmt, curSum.payment_total, 1);
    const prevSharePct = prevSum ? pct(prevAmt, prevSum.payment_total, 1) : 0;
    return {
      key: pk.key,
      labelVi: pk.labelVi,
      labelEn: pk.labelEn,
      color: pk.color,
      amount: curAmt,
      slips: curSlips,
      avg_ticket: curSlips > 0 ? Math.round(curAmt / curSlips) : 0,
      share_pct: sharePct,
      slips_share_pct: pct(curSlips, curSum.sales_slips, 1),
      prev_amount: prevAmt,
      amount_delta_pct: prevSum ? deltaPct(curAmt, prevAmt) : null,
      share_delta_pp: prevSum ? Number((sharePct - prevSharePct).toFixed(1)) : null,
    };
  }).filter(p => p.amount !== 0 || p.prev_amount !== 0)
    .sort((a, b) => b.amount - a.amount);

  // Customer count & revenue by revenue tier (Sales slips only)
  const salesOnly = curRows.filter(r => r.div_type === 'Sales');
  const revTierBuckets = REVENUE_TIERS.map(t => ({ ...t, customers: 0, revenue: 0, items: 0 }));
  const basketBuckets = BASKET_TIERS.map(b => ({ ...b, customers: 0, revenue: 0, items: 0 }));
  const hourBuckets = Array.from({ length: 24 }, (_, h) => ({ hour: h, label: `${String(h).padStart(2, '0')}h`, slips: 0, revenue: 0, items: 0 }));
  const hourSlotBuckets = HOUR_SLOTS.map(s => ({ ...s, slips: 0, revenue: 0, items: 0 }));
  const dowBuckets = DOW_LABELS.map(d => ({ ...d, slips: 0, revenue: 0, items: 0 }));
  const staffMap = new Map();
  const termMap = new Map();

  for (const r of curRows) {
    const ty = r.div_type || 'Sales';
    const val = num(r.net_sales_incl);
    const qty = num(r.items);
    const staffName = (r.sales_staff || '').trim() || '(Chưa gán)';
    if (!staffMap.has(staffName)) {
      staffMap.set(staffName, { name: staffName, sales_slips: 0, return_slips: 0, delete_slips: 0, items: 0, revenue: 0 });
    }
    const st = staffMap.get(staffName);
    if (ty === 'Sales') {
      st.sales_slips++;
      st.items += qty;
      st.revenue += val;
    } else if (ty === 'Return') {
      st.return_slips++;
      st.items += qty;
      st.revenue += val;
    } else if (ty === 'Delete') {
      st.delete_slips++;
    }

    const pos = (r.pos_terminal || '').trim() || '??';
    if (!termMap.has(pos)) {
      termMap.set(pos, { terminal: `POS ${pos}`, code: pos, slips: 0, delete_slips: 0, return_slips: 0, items: 0, revenue: 0 });
    }
    const tm = termMap.get(pos);
    if (ty === 'Sales') {
      tm.slips++;
      tm.items += qty;
      tm.revenue += val;
    } else if (ty === 'Delete') tm.delete_slips++;
    else if (ty === 'Return') { tm.return_slips++; tm.revenue += val; tm.items += qty; }
  }

  for (const r of salesOnly) {
    const val = num(r.net_sales_incl);
    const qty = num(r.items);
    const hr = Math.max(0, Math.min(23, Math.floor(num(r.hour))));
    const dow = getDayOfWeekIndex(r.sales_date);

    const rt = revTierBuckets.find(t => val >= t.min && val < t.max) || revTierBuckets[revTierBuckets.length - 1];
    rt.customers++;
    rt.revenue += val;
    rt.items += qty;

    const bt = basketBuckets.find(b => qty >= b.min && qty <= b.max) || basketBuckets[basketBuckets.length - 1];
    bt.customers++;
    bt.revenue += val;
    bt.items += qty;

    hourBuckets[hr].slips++;
    hourBuckets[hr].revenue += val;
    hourBuckets[hr].items += qty;

    const hs = hourSlotBuckets.find(s => hr >= s.min && hr <= s.max) || hourSlotBuckets[hourSlotBuckets.length - 1];
    hs.slips++;
    hs.revenue += val;
    hs.items += qty;

    dowBuckets[dow].slips++;
    dowBuckets[dow].revenue += val;
    dowBuckets[dow].items += qty;
  }

  const revenue_tiers = revTierBuckets.map(t => ({
    key: t.key,
    labelVi: t.labelVi,
    labelEn: t.labelEn,
    customers: t.customers,
    customer_share_pct: pct(t.customers, curSum.customers, 1),
    revenue: Math.round(t.revenue),
    revenue_share_pct: pct(t.revenue, curSum.gross_sales_incl, 1),
    items: Math.round(t.items),
    avg_items: t.customers > 0 ? Number((t.items / t.customers).toFixed(2)) : 0,
    aov: t.customers > 0 ? Math.round(t.revenue / t.customers) : 0,
  }));

  const basket_tiers = basketBuckets.map(b => ({
    key: b.key,
    labelVi: b.labelVi,
    labelEn: b.labelEn,
    customers: b.customers,
    customer_share_pct: pct(b.customers, curSum.customers, 1),
    revenue: Math.round(b.revenue),
    revenue_share_pct: pct(b.revenue, curSum.gross_sales_incl, 1),
    aov: b.customers > 0 ? Math.round(b.revenue / b.customers) : 0,
  }));

  const hour_slots = hourSlotBuckets.map(s => ({
    key: s.key,
    labelVi: s.labelVi,
    labelEn: s.labelEn,
    slips: s.slips,
    slips_share_pct: pct(s.slips, curSum.customers, 1),
    revenue: Math.round(s.revenue),
    revenue_share_pct: pct(s.revenue, curSum.gross_sales_incl, 1),
    aov: s.slips > 0 ? Math.round(s.revenue / s.slips) : 0,
  }));

  const hourly = hourBuckets
    .filter(h => h.slips > 0 || (h.hour >= 9 && h.hour <= 22))
    .map(h => ({
      hour: h.hour,
      label: h.label,
      slips: h.slips,
      slips_share_pct: pct(h.slips, curSum.customers, 1),
      revenue: Math.round(h.revenue),
      revenue_share_pct: pct(h.revenue, curSum.gross_sales_incl, 1),
      aov: h.slips > 0 ? Math.round(h.revenue / h.slips) : 0,
    }));

  const day_of_week = dowBuckets.map(d => ({
    key: d.key,
    labelVi: d.vi,
    labelEn: d.en,
    slips: d.slips,
    slips_share_pct: pct(d.slips, curSum.customers, 1),
    revenue: Math.round(d.revenue),
    revenue_share_pct: pct(d.revenue, curSum.gross_sales_incl, 1),
    aov: d.slips > 0 ? Math.round(d.revenue / d.slips) : 0,
  }));

  const staff = [...staffMap.values()]
    .map(s => ({
      name: s.name,
      sales_slips: s.sales_slips,
      return_slips: s.return_slips,
      delete_slips: s.delete_slips,
      items: Math.round(s.items),
      revenue: Math.round(s.revenue),
      revenue_share_pct: pct(s.revenue, curSum.net_sales_incl, 1),
      slips_share_pct: pct(s.sales_slips, curSum.sales_slips, 1),
      aov: s.sales_slips > 0 ? Math.round(s.revenue / s.sales_slips) : 0,
      upt: s.sales_slips > 0 ? Number((s.items / s.sales_slips).toFixed(2)) : 0,
      delete_rate_pct: (s.sales_slips + s.delete_slips) > 0 ? pct(s.delete_slips, s.sales_slips + s.delete_slips, 1) : 0,
    }))
    .sort((a, b) => b.revenue - a.revenue);

  const terminals = [...termMap.values()]
    .map(tm => ({
      ...tm,
      revenue: Math.round(tm.revenue),
      items: Math.round(tm.items),
      slips_share_pct: pct(tm.slips, curSum.sales_slips, 1),
      revenue_share_pct: pct(tm.revenue, curSum.net_sales_incl, 1),
      aov: tm.slips > 0 ? Math.round(tm.revenue / tm.slips) : 0,
    }))
    .sort((a, b) => b.revenue - a.revenue);

  // Layer 1 category breakdown (monthly, quarterly, yearly — for weekly, fall back to active month)
  const l1TargetMonth = granularity === 'week'
    ? (curRows[Math.floor(curRows.length / 2)]?.sales_month || activePeriod.slice(0, 7))
    : activePeriod;
  const catAgg = new Map();
  let catTotalRev = 0;
  let catTotalCust = 0;
  let catTotalQty = 0;
  let catTotalDisc = 0;
  let catTotalGross = 0;

  for (const r of allLayer1) {
    const pk = granularity === 'week' ? r.sales_month : monthToPeriodKey(r.sales_month, granularity);
    if (pk !== l1TargetMonth) continue;
    const rev = num(r.net_incl);
    const cust = num(r.customer);
    const qty = num(r.qty);
    if (rev === 0 && cust === 0 && qty === 0) continue;
    if (!catAgg.has(r.layer1)) {
      catAgg.set(r.layer1, { layer1: r.layer1, customer: 0, qty: 0, gross_incl: 0, discount: 0, net_incl: 0, net_excl: 0, vat: 0 });
    }
    const c = catAgg.get(r.layer1);
    c.customer += cust;
    c.qty += qty;
    c.gross_incl += num(r.gross_incl);
    c.discount += Math.abs(num(r.discount));
    c.net_incl += rev;
    c.net_excl += num(r.net_excl);
    c.vat += num(r.vat);

    catTotalRev += rev;
    catTotalCust += cust;
    catTotalQty += qty;
    catTotalDisc += Math.abs(num(r.discount));
    catTotalGross += num(r.gross_incl);
  }

  const categories = [...catAgg.values()]
    .map(c => ({
      ...c,
      net_incl: Math.round(c.net_incl),
      net_excl: Math.round(c.net_excl),
      gross_incl: Math.round(c.gross_incl),
      discount: Math.round(c.discount),
      vat: Math.round(c.vat),
      revenue_share_pct: pct(c.net_incl, catTotalRev, 1),
      customer_share_pct: pct(c.customer, catTotalCust, 1),
      qty_share_pct: pct(c.qty, catTotalQty, 1),
      aov: c.customer > 0 ? Math.round(c.net_incl / c.customer) : 0,
      upt: c.customer > 0 ? Number((c.qty / c.customer).toFixed(2)) : 0,
      discount_rate_pct: c.gross_incl > 0 ? pct(c.discount, c.gross_incl, 1) : 0,
    }))
    .sort((a, b) => b.net_incl - a.net_incl);

  // Trend series across periods (latest 18 for week, all for month/quarter/year)
  const trendKeys = granularity === 'week' ? availablePeriods.slice(-16) : availablePeriods;
  const trend = trendKeys.map(pk => {
    const s = summarizeSlice(periodMap.get(pk) || [], slipExclMap);
    return {
      period: pk,
      customers: s.customers,
      net_sales_incl: s.net_sales_incl,
      net_sales_excl: s.net_sales_excl,
      net_items: s.net_items,
      aov: s.aov,
      aov_excl: s.aov_excl,
      upt: s.upt,
      delete_rate_slip_pct: s.delete_rate_slip_pct,
      delete_slips: s.delete_slips,
      return_slips: s.return_slips,
      credit_pct: pct(s.payTotals.credit.amount, s.payment_total, 1),
      bank_pct: pct(s.payTotals.bank.amount, s.payment_total, 1),
      cash_pct: pct(s.payTotals.cash.amount, s.payment_total, 1),
      digital_pct: pct(s.payTotals.momo.amount + s.payTotals.vnpay.amount, s.payment_total, 1),
    };
  });

  // Monthly reconciliation (POS Receipts vs Layer1 Monthly Sales)
  const rcptByMonth = new Map();
  for (const r of allReceipts) {
    if (!rcptByMonth.has(r.sales_month)) rcptByMonth.set(r.sales_month, []);
    rcptByMonth.get(r.sales_month).push(r);
  }
  const l1ByMonth = new Map();
  for (const r of allLayer1) {
    if (!l1ByMonth.has(r.sales_month)) l1ByMonth.set(r.sales_month, { cust: 0, qty: 0, excl: 0, incl: 0 });
    const m = l1ByMonth.get(r.sales_month);
    m.cust += num(r.customer);
    m.qty += num(r.qty);
    m.excl += num(r.net_excl);
    m.incl += num(r.net_incl);
  }
  const allMonths = [...new Set([...rcptByMonth.keys(), ...l1ByMonth.keys()])].sort();
  const monthly_reconciliation = allMonths.map((m, idx) => {
    const ps = summarizeSlice(rcptByMonth.get(m) || [], slipExclMap);
    const l1 = l1ByMonth.get(m) || { cust: 0, qty: 0, excl: 0, incl: 0 };
    const posExcl = ps.net_sales_excl;
    const posAovExcl = ps.aov_excl;
    const prevPs = idx > 0 ? summarizeSlice(rcptByMonth.get(allMonths[idx - 1]) || [], slipExclMap) : null;
    const prevExcl = prevPs ? prevPs.net_sales_excl : 0;
    const prevAovExcl = prevPs ? prevPs.aov_excl : 0;
    return {
      month: m,
      pos_slips: ps.customers,
      pos_items: ps.net_items,
      pos_incl: ps.net_sales_incl,
      pos_excl: posExcl,
      pos_aov: ps.aov,
      pos_aov_excl: posAovExcl,
      pos_upt: ps.upt,
      l1_category_cust: l1.cust,
      l1_qty: Math.round(l1.qty),
      l1_excl: Math.round(l1.excl),
      l1_incl: Math.round(l1.incl),
      diff_incl: Math.round(ps.net_sales_incl - l1.incl),
      delta_slips_pct: prevPs ? deltaPct(ps.customers, prevPs.customers) : null,
      delta_items_pct: prevPs ? deltaPct(ps.net_items, prevPs.net_items) : null,
      delta_excl_pct: prevPs ? deltaPct(posExcl, prevExcl) : null,
      delta_aov_pct: prevPs ? deltaPct(posAovExcl, prevAovExcl) : null,
      delta_upt_pct: prevPs ? deltaPct(ps.upt, prevPs.upt) : null,
    };
  });

  // Auto-generated Business Analyst Insights
  const insights = [];
  if (payments.length) {
    const topPay = payments[0];
    const cashless = payments.filter(p => p.key !== 'cash').reduce((s, p) => s + p.share_pct, 0);
    insights.push({
      role: 'BOD / Finance',
      tone: 'blue',
      titleVi: `Thanh toán không tiền mặt chiếm ${cashless.toFixed(1)}% doanh thu`,
      titleEn: `Cashless payments account for ${cashless.toFixed(1)}% of revenue`,
      detailVi: `${topPay.labelVi} dẫn đầu (${topPay.share_pct}% • AOV ${topPay.avg_ticket.toLocaleString('vi-VN')} đ). Tối ưu ưu đãi trả góp thẻ tín dụng / QR chuyển khoản cho nhóm đơn > 3M.`,
      detailEn: `${topPay.labelEn} leads (${topPay.share_pct}% • AOV ${topPay.avg_ticket.toLocaleString('en-US')} VND). Optimize card installments / bank QR promos for baskets > 3M.`,
    });
  }
  const bigTiers = revenue_tiers.filter(t => t.key === 't5' || t.key === 't6');
  if (bigTiers.length) {
    const bigCustPct = bigTiers.reduce((s, t) => s + t.customer_share_pct, 0);
    const bigRevPct = bigTiers.reduce((s, t) => s + t.revenue_share_pct, 0);
    insights.push({
      role: 'Sales / Marketing',
      tone: 'emerald',
      titleVi: `${bigCustPct.toFixed(1)}% khách hàng tạo ra ${bigRevPct.toFixed(1)}% doanh thu (đơn ≥ 3M)`,
      titleEn: `${bigCustPct.toFixed(1)}% of customers drive ${bigRevPct.toFixed(1)}% of revenue (≥ 3M VND)`,
      detailVi: `Nhóm đơn giá trị cao (≥ 3M) là đòn bẩy chính cho lợi nhuận; khách mua 1 SP chiếm ${basket_tiers[0]?.customer_share_pct || 0}% — cơ hội đẩy Cross-sell phụ kiện/đèn/cây tại quầy.`,
      detailEn: `High-ticket orders (≥ 3M) power revenue; single-item baskets are ${basket_tiers[0]?.customer_share_pct || 0}% — prime opportunity for checkout cross-sell bundles.`,
    });
  }
  const peakSlot = [...hour_slots].sort((a, b) => b.revenue - a.revenue)[0];
  const peakDow = [...day_of_week].sort((a, b) => b.revenue - a.revenue)[0];
  if (peakSlot && peakDow) {
    insights.push({
      role: 'Store Ops',
      tone: 'amber',
      titleVi: `Khung giờ vàng: ${peakSlot.labelVi} • Ngày mạnh nhất: ${peakDow.labelVi}`,
      titleEn: `Peak slot: ${peakSlot.labelEn} • Best day: ${peakDow.labelEn}`,
      detailVi: `${peakSlot.labelVi} đóng góp ${peakSlot.revenue_share_pct}% doanh thu (${peakSlot.slips} bill). Nên tập trung nhân sự tư vấn & chạy Flash Promo trước khung giờ này.`,
      detailEn: `${peakSlot.labelEn} contributes ${peakSlot.revenue_share_pct}% of revenue (${peakSlot.slips} slips). Concentrate staffing & flash promos ahead of this window.`,
    });
  }
  if (curSum.delete_slips > 0 || curSum.return_slips > 0) {
    insights.push({
      role: 'Risk / Audit',
      tone: curSum.delete_rate_slip_pct > 3 ? 'rose' : 'slate',
      titleVi: `Kiểm soát hủy bill: ${curSum.delete_slips} phiếu (${curSum.delete_rate_slip_pct}%) • Trả hàng: ${curSum.return_slips} phiếu`,
      titleEn: `Void control: ${curSum.delete_slips} deleted (${curSum.delete_rate_slip_pct}%) • Returns: ${curSum.return_slips} slips`,
      detailVi: `Tổng giá trị bill xóa (có đối ứng Offset 1-1): ${curSum.delete_value_incl.toLocaleString('vi-VN')} đ. Kiểm tra nguyên nhân thao tác POS ở nhóm thu ngân có tỷ lệ hủy cao.`,
      detailEn: `Gross deleted slip value (1-1 Offset paired): ${curSum.delete_value_incl.toLocaleString('en-US')} VND. Review POS handling for cashiers with elevated void rates.`,
    });
  }

  const payload = {
    granularity,
    period: activePeriod,
    compare_mode: compareMode,
    compare_period: comparePeriod,
    layer1_period: l1TargetMonth,
    layer1_is_fallback_month: granularity === 'week',
    available_periods: availablePeriods,
    kpis,
    payments,
    revenue_tiers,
    basket_tiers,
    hour_slots,
    hourly,
    day_of_week,
    categories,
    category_totals: {
      customer: catTotalCust,
      qty: Math.round(catTotalQty),
      gross_incl: Math.round(catTotalGross),
      discount: Math.round(catTotalDisc),
      net_incl: Math.round(catTotalRev),
    },
    staff,
    terminals,
    trend,
    monthly_reconciliation,
    insights,
  };

  return setServerCache(cacheKey, payload, 300000);
}

/**
 * Drill-down: return paginated POS Slips for any timeframe + segment filter
 * (payment, revenue_tier, basket_tier, hour_slot, dow, staff, terminal, void_return, all),
 * enriched with items_summary from pos_slips via batched IN query.
 */
export async function queryOverviewSlips(params = {}) {
  const granularity = ['week', 'month', 'quarter', 'year'].includes(params.granularity)
    ? params.granularity
    : 'month';
  const period = String(params.period || '').trim();
  const storeFilter = normalizeStoreFilter(params.store);
  const filterType = String(params.filter_type || 'all').trim();
  const filterValue = String(params.filter_value || '').trim();
  const limit = Math.min(200, Math.max(10, Number(params.limit) || 100));
  const offset = Math.max(0, Number(params.offset) || 0);

  // Use narrow SQL date filter when possible to avoid scanning all receipts
  const clauses = [];
  const args = [];
  if (granularity === 'month' && /^\d{4}-\d{2}$/.test(period)) {
    clauses.push('sales_month = ?');
    args.push(period);
  } else if (granularity === 'year' && /^\d{4}$/.test(period)) {
    clauses.push('sales_month LIKE ?');
    args.push(`${period}-%`);
  }
  if (storeFilter === '1001') {
    clauses.push(`pos_terminal IN ('20', '020')`);
  } else if (storeFilter === '3001') {
    clauses.push(`COALESCE(pos_terminal, '') NOT IN ('20', '020')`);
  }
  let sql = `SELECT * FROM pos_receipts${clauses.length ? ` WHERE ${clauses.join(' AND ')}` : ''} ORDER BY trading_dt DESC, slip_no DESC`;

  const candidates = await dbAll(sql, args);
  const inPeriod = period
    ? candidates.filter(r => isoToPeriodKey(r.sales_date, granularity) === period)
    : candidates;

  const matched = inPeriod.filter(r => {
    const ty = r.div_type || 'Sales';
    if (filterType === 'void_return') {
      return ty === 'Delete' || ty === 'Return' || ty === 'Offset';
    }
    if (filterType === 'all') {
      return ty === 'Sales' || ty === 'Return';
    }
    // Segment drill-downs operate on Sales slips (or matching payment/staff/terminal)
    if (filterType === 'payment') {
      if (ty !== 'Sales' && ty !== 'Return') return false;
      return num(r[filterValue]) !== 0;
    }
    if (filterType === 'revenue_tier') {
      if (ty !== 'Sales') return false;
      const tier = REVENUE_TIERS.find(t => t.key === filterValue);
      if (!tier) return true;
      const v = num(r.net_sales_incl);
      return v >= tier.min && v < tier.max;
    }
    if (filterType === 'basket_tier') {
      if (ty !== 'Sales') return false;
      const bt = BASKET_TIERS.find(b => b.key === filterValue);
      if (!bt) return true;
      const q = num(r.items);
      return q >= bt.min && q <= bt.max;
    }
    if (filterType === 'hour_slot') {
      if (ty !== 'Sales') return false;
      const hs = HOUR_SLOTS.find(s => s.key === filterValue);
      if (!hs) return true;
      const hr = Math.max(0, Math.min(23, Math.floor(num(r.hour))));
      return hr >= hs.min && hr <= hs.max;
    }
    if (filterType === 'dow') {
      if (ty !== 'Sales') return false;
      const idx = DOW_LABELS.findIndex(d => d.key === filterValue);
      if (idx < 0) return true;
      return getDayOfWeekIndex(r.sales_date) === idx;
    }
    if (filterType === 'staff') {
      const st = (r.sales_staff || '').trim() || '(Chưa gán)';
      return st === filterValue;
    }
    if (filterType === 'terminal') {
      return (r.pos_terminal || '').trim() === filterValue;
    }
    return true;
  });

  const totalCount = matched.length;
  let totalRevenue = 0;
  let totalItems = 0;
  for (const r of matched) {
    if (r.div_type === 'Sales' || r.div_type === 'Return') {
      totalRevenue += num(r.net_sales_incl);
      totalItems += num(r.items);
    }
  }

  const page = matched.slice(offset, offset + limit);
  const slipNos = page.map(r => r.slip_no);
  const [detailRows, ciRows] = await Promise.all([
    slipNos.length ? batchQueryByIds(`SELECT slip_no, items_summary, net_sales_excl_tax, delivery_cust_pay, install_cust_pay FROM pos_slips WHERE slip_no IN`, slipNos) : [],
    slipNos.length ? batchQueryByIds(`SELECT invoice_no, journey_outcome, customer_segment FROM customer_insights WHERE invoice_no IN`, slipNos) : [],
  ]);
  const detailMap = new Map(detailRows.map(d => [d.slip_no, d]));
  const ciMap = new Map(ciRows.map(c => [c.invoice_no, c]));

  const slips = page.map(r => {
    const det = detailMap.get(r.slip_no);
    const ci = ciMap.get(r.slip_no);
    const payMethods = [];
    for (const pk of PAYMENT_KEYS) {
      if (num(r[pk.key]) !== 0) payMethods.push({ key: pk.key, amount: Math.round(num(r[pk.key])) });
    }
    return {
      slip_no: r.slip_no,
      trading_dt: r.trading_dt,
      sales_date: r.sales_date,
      pos_terminal: r.pos_terminal,
      slip_div: r.slip_div,
      div_type: r.div_type,
      items: num(r.items),
      net_sales_incl: Math.round(num(r.net_sales_incl)),
      sales_staff: r.sales_staff,
      pay_methods: payMethods,
      items_summary: det?.items_summary || '',
      has_detail: Boolean(det),
      has_insight: Boolean(ci),
      insight_outcome: ci?.journey_outcome || '',
    };
  });

  return {
    granularity,
    period,
    filter_type: filterType,
    filter_value: filterValue,
    total_count: totalCount,
    total_revenue: Math.round(totalRevenue),
    total_items: Math.round(totalItems),
    aov: totalCount > 0 ? Math.round(totalRevenue / totalCount) : 0,
    limit,
    offset,
    slips,
  };
}

/**
 * Compact POS Receipt context for a given SalesPerformance timeframe (bridges Profit/Margin <-> Slips/Customers).
 */
export async function getSlipContextForPerformance(granularity, periodKey, periodMonths = []) {
  if (!periodKey) return null;
  const cacheKey = `sales:slip_ctx:${granularity}:${periodKey}:${periodMonths.join(',')}`;
  const cached = getServerCache(cacheKey);
  if (cached) return cached;

  let rows = [];
  const [allLean, slipExclMap] = await Promise.all([
    loadPosReceiptsLean(),
    loadPosSlipNetExclMap(),
  ]);
  if (granularity === 'week') {
    rows = allLean.filter(r => isoToWeekKey(r.sales_date) === periodKey);
  } else if (periodMonths.length) {
    const normSet = new Set(periodMonths.map(m => (m.length === 6 ? `${m.slice(0, 4)}-${m.slice(4, 6)}` : m)));
    rows = allLean.filter(r => normSet.has(r.sales_month));
  } else if (granularity === 'year' && /^\d{4}$/.test(periodKey)) {
    const prefix = `${periodKey}-`;
    rows = allLean.filter(r => String(r.sales_month || '').startsWith(prefix));
  }

  if (!rows.length) return null;
  const s = summarizeSlice(rows, slipExclMap);
  const cashlessAmt = s.payment_total - s.payTotals.cash.amount;
  const topPay = [...PAYMENT_KEYS].sort((a, b) => s.payTotals[b.key].amount - s.payTotals[a.key].amount)[0];

  // Determine matching Customer & Payment Overview period token
  let overviewGranularity = granularity;
  let overviewPeriod = periodKey;
  if (granularity === 'month') {
    if (/^\d{6}$/.test(periodKey)) {
      overviewPeriod = `${periodKey.slice(0, 4)}-${periodKey.slice(4, 6)}`;
    } else if (periodMonths.length) {
      const last = periodMonths[periodMonths.length - 1];
      overviewPeriod = last.length === 6 ? `${last.slice(0, 4)}-${last.slice(4, 6)}` : last;
    }
  }

  const ctx = {
    slips: s.customers,
    return_slips: s.return_slips,
    delete_slips: s.delete_slips,
    net_items: s.net_items,
    net_sales_incl: s.net_sales_incl,
    net_sales_excl: s.net_sales_excl,
    aov: s.aov_excl,
    aov_excl: s.aov_excl,
    aov_incl: s.aov,
    upt: s.upt,
    cashless_pct: pct(cashlessAmt, s.payment_total, 1),
    top_payment_key: topPay?.key || 'credit',
    top_payment_vi: topPay?.labelVi || '',
    top_payment_en: topPay?.labelEn || '',
    overview_granularity: overviewGranularity,
    overview_period: overviewPeriod,
  };
  return setServerCache(cacheKey, ctx, 300000);
}
