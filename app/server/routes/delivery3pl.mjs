import { Router } from 'express';
import fs from 'node:fs';
import readline from 'node:readline';
import * as XLSX from 'xlsx';
import { dbAll, dbBatch, dbBulkWrite, dbGet, dbRun } from '../db.mjs';
import { requireAnyPerm, requirePerm } from '../auth.mjs';
import { getServerCache, setServerCache } from '../lib/cache.mjs';
import {
  batchQueryByIds,
  clearServerCache,
  fastCsvLine,
  getVnDateTime,
  getVnIsoDate,
  getVnYearMonth,
  logAudit,
  num,
  uploadDisk,
  wrap,
} from '../lib/helpers.mjs';
import { mergeOrdersInDb } from './dispatch.mjs';
import { DEFAULT_VAT_RATE, loadProductNameLookup } from '../lib/posCache.mjs';

export const delivery3plRouter = Router();

function parseSalesDayToIso(rawDay) {
  const s = String(rawDay || '').trim();
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  return '';
}

async function buildDeliveryReport(monthFilter) {
  const monthsRows = await dbAll(`SELECT DISTINCT sales_month FROM delivery_tracking WHERE sales_month != '' ORDER BY sales_month DESC`);
  const available_months = monthsRows.map(r => r.sales_month);

  const effectiveMonth =
    !monthFilter || monthFilter === 'LATEST'
      ? (available_months[0] || getVnYearMonth())
      : monthFilter;

  const RANGE_COUNT = { '3M': 3, '6M': 6, '1Y': 12 };
  const rangeCount = RANGE_COUNT[effectiveMonth] || 0;
  const selected_months = rangeCount > 0
    ? available_months.slice(0, rangeCount)
    : effectiveMonth === 'ALL'
      ? [...available_months]
      : effectiveMonth ? [effectiveMonth] : [];

  let rawRows;
  if (rangeCount > 0) {
    if (selected_months.length > 0) {
      const ph = selected_months.map(() => '?').join(',');
      rawRows = await dbAll(
        `SELECT * FROM delivery_tracking WHERE sales_month IN (${ph}) ORDER BY sales_month DESC, sales_day DESC, slip_no DESC`,
        selected_months
      );
    } else {
      rawRows = [];
    }
  } else if (effectiveMonth && effectiveMonth !== 'ALL') {
    rawRows = await dbAll(`SELECT * FROM delivery_tracking WHERE sales_month = ? ORDER BY sales_day DESC, slip_no DESC`, [effectiveMonth]);
  } else {
    rawRows = await dbAll(`SELECT * FROM delivery_tracking ORDER BY sales_month DESC, sales_day DESC, slip_no DESC`);
  }

  const rawSlipSet = new Set(rawRows.map(r => r.slip_no));
  const masterCandidates = rawRows.filter(r => !r.merged_into).map(r => r.slip_no);
  const crossChildren = masterCandidates.length
    ? await batchQueryByIds(`SELECT * FROM delivery_tracking WHERE merged_into IN`, masterCandidates)
    : [];

  const childrenByMaster = new Map();
  const seenChild = new Set();
  for (const r of [...rawRows, ...crossChildren]) {
    const m = String(r.merged_into || '').trim();
    if (!m || seenChild.has(r.slip_no)) continue;
    seenChild.add(r.slip_no);
    const arr = childrenByMaster.get(m) || [];
    arr.push(r);
    childrenByMaster.set(m, arr);
  }

  const consolidatedRows = [];
  for (const r of rawRows) {
    const m = String(r.merged_into || '').trim();
    if (m && (rawSlipSet.has(m) || effectiveMonth === 'ALL')) continue;
    const kids = childrenByMaster.get(r.slip_no) || [];
    const sumDel = num(r.delivery_cust_pay) + kids.reduce((a, k) => a + num(k.delivery_cust_pay), 0);
    const sumInst = num(r.install_cust_pay) + kids.reduce((a, k) => a + num(k.install_cust_pay), 0);
    const sumFee = num(r.fee_3pl) + kids.reduce((a, k) => a + num(k.fee_3pl), 0);
    const sumSales = num(r.net_sales_excl_tax) + kids.reduce((a, k) => a + num(k.net_sales_excl_tax), 0);
    const combinedItems = [r.items_summary, ...kids.map(k => k.items_summary)].filter(Boolean).join(' + ');
    consolidatedRows.push({
      ...r,
      own_fee_3pl: num(r.fee_3pl),
      own_delivery_cust_pay: num(r.delivery_cust_pay),
      own_install_cust_pay: num(r.install_cust_pay),
      own_net_sales_excl_tax: num(r.net_sales_excl_tax),
      delivery_cust_pay: sumDel,
      install_cust_pay: sumInst,
      fee_3pl: sumFee,
      net_sales_excl_tax: sumSales,
      items_summary: combinedItems,
      merged_slips: kids.map(k => ({
        slip_no: k.slip_no,
        sales_day: k.sales_day,
        delivery_cust_pay: num(k.delivery_cust_pay),
        install_cust_pay: num(k.install_cust_pay),
        fee_3pl: num(k.fee_3pl),
        net_sales_excl_tax: num(k.net_sales_excl_tax),
        items_summary: k.items_summary || '',
        note: k.note || '',
      })),
    });
  }

  const pivotMap = new Map();
  let gCount = 0, gFee = 0, gDel = 0, gInst = 0, gSales = 0;

  for (const r of consolidatedRows) {
    const key = (r.carrier_3pl || '').trim() || 'Chưa phân bổ 3PL';
    const p = pivotMap.get(key) || {
      carrier_3pl: key,
      slip_count: 0,
      sum_fee: 0,
      sum_delivery_cust: 0,
      sum_install_cust: 0,
      sum_net_sales: 0,
    };
    p.slip_count += 1;
    p.sum_fee += num(r.fee_3pl);
    p.sum_delivery_cust += num(r.delivery_cust_pay);
    p.sum_install_cust += num(r.install_cust_pay);
    p.sum_net_sales += num(r.net_sales_excl_tax);
    pivotMap.set(key, p);

    gCount += 1;
    gFee += num(r.fee_3pl);
    gDel += num(r.delivery_cust_pay);
    gInst += num(r.install_cust_pay);
    gSales += num(r.net_sales_excl_tax);
  }

  const pivot = Array.from(pivotMap.values())
    .sort((a, b) => b.sum_fee - a.sum_fee || b.slip_count - a.slip_count)
    .map(p => ({
      ...p,
      fee_to_sales_pct: p.sum_net_sales > 0 ? Number(((p.sum_fee / p.sum_net_sales) * 100).toFixed(2)) : 0,
      net_ship_gap: p.sum_delivery_cust - p.sum_fee,
    }));

  const grand_total = {
    slip_count: gCount,
    sum_fee: gFee,
    sum_delivery_cust: gDel,
    sum_install_cust: gInst,
    sum_net_sales: gSales,
    fee_to_sales_pct: gSales > 0 ? Number(((gFee / gSales) * 100).toFixed(2)) : 0,
    net_ship_gap: gDel - gFee,
  };

  const slipNos = consolidatedRows.map(r => r.slip_no).filter(Boolean);
  const [linkedOrders, tariffRow] = await Promise.all([
    batchQueryByIds(
      `SELECT id, invoice_no, customer_name, customer_phone, tracking_no, status, require_install, merged_invoices, distance_km, region FROM orders WHERE invoice_no IN`,
      slipNos
    ),
    dbGet(`SELECT config_json FROM shipping_tariffs WHERE id = 'default'`),
  ]);
  const orderBySlip = new Map();
  for (const lo of linkedOrders) {
    if (!orderBySlip.has(lo.invoice_no) || lo.status !== 'Cancelled') orderBySlip.set(lo.invoice_no, lo);
  }

  // Build standard 3PL benchmark lookup from shipping_tariffs + carrier baselines (Variance > 15% alert)
  let tariffCfg = null;
  if (tariffRow?.config_json) {
    try { tariffCfg = JSON.parse(tariffRow.config_json); } catch { tariffCfg = null; }
  }
  const DEFAULT_CARRIER_CURVES = {
    'ahamove': { baseKm: 2, baseFee: 110000, perKm: 13000, label: 'Ahamove Van/Tải 500kg' },
    'xanh sm': { baseKm: 2, baseFee: 95000, perKm: 12500, label: 'Xanh SM Van' },
    'lalamove': { baseKm: 2, baseFee: 105000, perKm: 13000, label: 'Lalamove Van 500kg' },
    'toàn nhất': { baseKm: 0, baseFee: 350000, perKm: 0, label: 'Toàn Nhất chuyến chuẩn' },
    'sagawa': { baseKm: 0, baseFee: 280000, perKm: 0, label: 'Sagawa chuẩn' },
    '247 express': { baseKm: 0, baseFee: 180000, perKm: 0, label: '247 Express chuẩn' },
    'nhất tín': { baseKm: 0, baseFee: 220000, perKm: 0, label: 'Nhất Tín chuẩn' },
  };
  if (tariffCfg && Array.isArray(tariffCfg.vehicles)) {
    for (const v of tariffCfg.vehicles) {
      const ck = String(v.carrier || '').toLowerCase();
      if (!ck) continue;
      if (num(v.baseFee) > 0 && !DEFAULT_CARRIER_CURVES[`cfg:${ck}`]) {
        DEFAULT_CARRIER_CURVES[`cfg:${ck}`] = {
          baseKm: num(v.baseKm) || 2,
          baseFee: num(v.baseFee),
          perKm: num(v.extraPerKm || v.perKm) || 12000,
          label: `${v.carrier} (${v.name || 'Biểu cước'})`,
        };
      }
    }
  }
  // Carrier median fee across current window as fallback when distance_km is absent
  const carrierFeesMap = new Map();
  for (const r of consolidatedRows) {
    const f = num(r.fee_3pl);
    const ck = String(r.carrier_3pl || '').trim().toLowerCase();
    if (f > 0 && ck) {
      const arr = carrierFeesMap.get(ck) || [];
      arr.push(f);
      carrierFeesMap.set(ck, arr);
    }
  }
  const carrierMedianMap = new Map();
  for (const [ck, arr] of carrierFeesMap) {
    const s = [...arr].sort((a, b) => a - b);
    const mid = Math.floor(s.length / 2);
    carrierMedianMap.set(ck, s.length % 2 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2));
  }

  let tariffFlaggedCount = 0;
  let tariffOverrunTotal = 0;

  const enrichedRows = consolidatedRows.map(r => {
    const lo = orderBySlip.get(r.slip_no);
    const actualFee = num(r.fee_3pl);
    const carrierLower = String(r.carrier_3pl || '').trim().toLowerCase();
    const distKm = num(lo?.distance_km);

    let expectedFee = 0;
    let tariffBasis = '';
    const curveKey = Object.keys(DEFAULT_CARRIER_CURVES).find(k => k.startsWith('cfg:') && carrierLower.includes(k.slice(4)))
      || Object.keys(DEFAULT_CARRIER_CURVES).find(k => !k.startsWith('cfg:') && carrierLower.includes(k));
    const curve = curveKey ? DEFAULT_CARRIER_CURVES[curveKey] : null;

    if (actualFee > 0 && carrierLower && !carrierLower.includes('khách') && !carrierLower.includes('benom')) {
      if (curve && distKm > 0 && curve.perKm > 0) {
        expectedFee = Math.round(curve.baseFee + Math.max(0, distKm - curve.baseKm) * curve.perKm);
        tariffBasis = `${curve.label} (${distKm} km)`;
      } else if (carrierMedianMap.has(carrierLower) && (carrierFeesMap.get(carrierLower)?.length || 0) >= 3) {
        expectedFee = carrierMedianMap.get(carrierLower);
        tariffBasis = `Trung vị cước ${r.carrier_3pl}`;
      } else if (curve && curve.baseFee > 0) {
        expectedFee = Math.round(curve.baseFee + (curve.perKm > 0 ? 6 * curve.perKm : 0));
        tariffBasis = `${curve.label} (ước tính ~8 km)`;
      }
    }

    const varianceVnd = expectedFee > 0 ? Math.round(actualFee - expectedFee) : 0;
    const variancePct = expectedFee > 0 ? Number(((varianceVnd / expectedFee) * 100).toFixed(1)) : 0;
    let tariffFlag = 'none';
    if (expectedFee > 0) {
      if (variancePct > 15 && varianceVnd >= 25000) {
        tariffFlag = 'over_15';
        tariffFlaggedCount += 1;
        tariffOverrunTotal += varianceVnd;
      } else if (variancePct < -15 && Math.abs(varianceVnd) >= 25000) {
        tariffFlag = 'under_15';
      } else {
        tariffFlag = 'ok';
      }
    }

    return {
      ...r,
      linked_order_id: lo?.id || null,
      linked_order_status: lo?.status || '',
      linked_require_install: lo?.require_install || 0,
      linked_customer_name: lo?.customer_name || '',
      linked_tracking_no: lo?.tracking_no || '',
      linked_distance_km: distKm,
      expected_fee_3pl: expectedFee,
      tariff_variance_vnd: varianceVnd,
      tariff_variance_pct: variancePct,
      tariff_flag: tariffFlag,
      tariff_basis: tariffBasis,
    };
  });

  const visibleMap = new Map(enrichedRows.map(r => [r.slip_no, r]));
  const merge_suggestions = [];
  const suggestedPairs = new Set();

  for (const r of enrichedRows) {
    const mRef = String(r.note || '').match(/(3001\d{9})/);
    if (mRef && mRef[1] !== r.slip_no && visibleMap.has(mRef[1])) {
      const target = visibleMap.get(mRef[1]);
      const pairKey = `${target.slip_no}<-${r.slip_no}`;
      if (!suggestedPairs.has(pairKey)) {
        suggestedPairs.add(pairKey);
        merge_suggestions.push({
          master_slip_no: target.slip_no,
          child_slip_no: r.slip_no,
          reason: `Ghi chú bill ${r.slip_no} ghi nhận thu phí cho ĐH ${target.slip_no}${target.linked_customer_name ? ` (${target.linked_customer_name})` : ''}`,
        });
      }
    }
  }

  const byTracking = new Map();
  for (const r of enrichedRows) {
    const trk = String(r.linked_tracking_no || '').trim();
    if (!trk || trk.length < 5) continue;
    const arr = byTracking.get(trk) || [];
    arr.push(r);
    byTracking.set(trk, arr);
  }
  for (const [trk, arr] of byTracking) {
    if (arr.length < 2) continue;
    const sorted = [...arr].sort((a, b) => num(b.fee_3pl) - num(a.fee_3pl) || num(b.net_sales_excl_tax) - num(a.net_sales_excl_tax));
    const master = sorted[0];
    for (let i = 1; i < sorted.length; i++) {
      const ch = sorted[i];
      const pairKey = `${master.slip_no}<-${ch.slip_no}`;
      if (!suggestedPairs.has(pairKey)) {
        suggestedPairs.add(pairKey);
        merge_suggestions.push({
          master_slip_no: master.slip_no,
          child_slip_no: ch.slip_no,
          reason: `Chung mã vận đơn ${trk}${master.linked_customer_name ? ` — ${master.linked_customer_name}` : ''}`,
        });
      }
    }
  }

  return {
    month: effectiveMonth,
    available_months,
    selected_months: [...selected_months].sort(),
    pivot,
    grand_total,
    tariff_alerts_summary: {
      threshold_pct: 15,
      flagged_count: tariffFlaggedCount,
      total_overrun_vnd: Math.round(tariffOverrunTotal),
    },
    rows: enrichedRows,
    merge_suggestions,
  };
}

async function parseTransactionDetailCsvStream(filePath) {
  const rl = readline.createInterface({
    input: fs.createReadStream(filePath, { encoding: 'utf8', highWaterMark: 128 * 1024 }),
    crlfDelay: Infinity,
  });
  let lineNo = 0;
  let iSlip = -1, iDay = -1, iStore = -1, iDiv = -1, iL1 = -1, iBarcode = -1, iName = -1, iQty = -1, iUnitPrice = -1, iDisc = -1, iExcl = -1, iIncl = -1;
  const slipMap = new Map();

  for await (const rawLine of rl) {
    lineNo++;
    if (lineNo === 1) {
      const headers = fastCsvLine(rawLine.replace(/^\uFEFF/, '')).map(h => h.trim());
      iSlip = headers.indexOf('Slip No.');
      iDay = headers.indexOf('Sales Day');
      iStore = headers.indexOf('Store');
      iDiv = headers.indexOf('Slip Div');
      iL1 = headers.indexOf('Layer1');
      iBarcode = headers.findIndex(h => /^(barcode|item code|jan|jan code|sku)$/i.test(h));
      iName = headers.indexOf('Item Name');
      iQty = headers.indexOf('QTY');
      iUnitPrice = headers.findIndex(h => /^(unit price|price|selling price|retail price)/i.test(h));
      iDisc = headers.findIndex(h => /^(discount|disc\.? ?amt|discount amount)/i.test(h));
      iExcl = headers.indexOf('Amount(Tax excl.)');
      iIncl = headers.indexOf('Amount(Tax incl.)');
      if (iSlip < 0 || iExcl < 0 || iIncl < 0) {
        rl.close();
        throw new Error('File không đúng chuẩn transaction_detail ERP Kohnan (thiếu Slip No. / Amount)');
      }
      continue;
    }
    if (!rawLine || !rawLine.trim()) continue;
    const cols = fastCsvLine(rawLine);
    const slipNo = (cols[iSlip] || '').trim();
    const div = (cols[iDiv] || '').trim();
    if (!slipNo || div === 'Delete') continue;

    let cur = slipMap.get(slipNo);
    if (!cur) {
      const isoDay = parseSalesDayToIso(cols[iDay]);
      cur = {
        slip_no: slipNo,
        sales_month: isoDay ? isoDay.slice(0, 7) : '',
        sales_day: isoDay,
        store_code: (cols[iStore] || '3001').trim(),
        delivery_cust_pay: 0,
        install_cust_pay: 0,
        net_sales_excl_tax: 0,
        gross_sales_incl_tax: 0,
        has_furniture: 0,
        items: [],
        detailItems: [],
        extraItems: 0,
      };
      slipMap.set(slipNo, cur);
    }

    const l1 = (cols[iL1] || '').trim();
    const barcode = iBarcode >= 0 ? (cols[iBarcode] || '').trim() : '';
    const name = (cols[iName] || '').trim();
    const qty = num(cols[iQty]);
    const amtExcl = num(cols[iExcl]);
    const amtIncl = num(cols[iIncl]);
    const discRaw = iDisc >= 0 ? Math.abs(num(cols[iDisc])) : 0;
    const discExcl = discRaw > 0 ? Math.round(discRaw / DEFAULT_VAT_RATE) : 0;
    const unitRaw = iUnitPrice >= 0 ? num(cols[iUnitPrice]) : 0;
    const unitExcl = unitRaw > 0
      ? Math.round(unitRaw / DEFAULT_VAT_RATE)
      : (qty !== 0 ? Math.round((Math.abs(amtExcl) + discExcl) / Math.abs(qty)) : 0);

    cur.net_sales_excl_tax += amtExcl;
    cur.gross_sales_incl_tax += amtIncl;
    if (l1 === 'FURNITURE/STORAGE') cur.has_furniture = 1;

    if (l1 === 'SERVICES') {
      if (/phí vận chuyển|vận chuyển|giao hàng/i.test(name)) {
        cur.delivery_cust_pay += amtIncl;
      } else if (/phí lắp đặt|lắp đặt/i.test(name)) {
        cur.install_cust_pay += amtIncl;
      }
    } else if (name && qty !== 0) {
      if (cur.items.length < 4) cur.items.push(`${name} (x${qty})`);
      else cur.extraItems++;
      cur.detailItems.push({
        barcode,
        product_name: name,
        qty,
        unit_price_excl: unitExcl,
        discount_excl: discExcl,
        total_excl: Math.round(amtExcl),
      });
    }
  }

  if (lineNo < 2) throw new Error('File transaction_detail CSV trống');
  return Array.from(slipMap.values()).map(s => ({
    ...s,
    items_summary: s.items.join(', ') + (s.extraItems > 0 ? ` (+${s.extraItems})` : ''),
    items_json: s.detailItems.length > 0 ? JSON.stringify(s.detailItems) : '',
  }));
}

delivery3plRouter.get('/api/delivery-tracking', requirePerm('delivery3pl', 'view'), wrap(async (req, res) => {
  const month = String(req.query.month || 'LATEST').trim();
  const cacheKey = `delivery:${month}`;
  const cached = getServerCache(cacheKey);
  if (cached) return res.json(cached);
  const report = await buildDeliveryReport(month);
  setServerCache(cacheKey, report, 300000);
  if (month === 'LATEST' && report?.month) {
    setServerCache(`delivery:${report.month}`, report, 300000);
  }
  res.json(report);
}));

// Static routes MUST stay before /:slipNo (CS-005)
delivery3plRouter.get('/api/delivery-tracking/lookup-pos', requirePerm('delivery3pl', 'view'), wrap(async (req, res) => {
  const q = String(req.query.q || '').trim();
  if (!q) return res.json([]);
  const rows = await dbAll(
    `SELECT * FROM pos_slips WHERE slip_no LIKE ? OR items_summary LIKE ? ORDER BY sales_day DESC LIMIT 20`,
    [`%${q}%`, `%${q}%`]
  );
  res.json(rows);
}));

delivery3plRouter.get('/api/delivery-tracking/export', requirePerm('delivery3pl', 'export'), wrap(async (req, res) => {
  const month = String(req.query.month || 'LATEST').trim();
  const report = await buildDeliveryReport(month);
  const wb = XLSX.utils.book_new();
  const wsPivot = XLSX.utils.json_to_sheet([
    ...report.pivot.map(p => ({
      '3PL': p.carrier_3pl,
      'COUNTA of No Slip.': p.slip_count,
      'SUM of Fee': p.sum_fee,
      'SUM of Delivery Customer Payment': p.sum_delivery_cust,
      'SUM of Installation Customer Payment': p.sum_install_cust,
      'SUM of Net Sales (Tax excl.)': p.sum_net_sales,
      'Fee / Net Sales (%)': p.fee_to_sales_pct,
    })),
    {
      '3PL': 'Grand Total',
      'COUNTA of No Slip.': report.grand_total.slip_count,
      'SUM of Fee': report.grand_total.sum_fee,
      'SUM of Delivery Customer Payment': report.grand_total.sum_delivery_cust,
      'SUM of Installation Customer Payment': report.grand_total.sum_install_cust,
      'SUM of Net Sales (Tax excl.)': report.grand_total.sum_net_sales,
      'Fee / Net Sales (%)': report.grand_total.fee_to_sales_pct,
    },
  ]);
  const wsDet = XLSX.utils.json_to_sheet(report.rows.map(r => ({
    'No Slip.': r.slip_no,
    'Merged Slips': (r.merged_slips || []).map(k => k.slip_no).join(', '),
    'Customer': r.linked_customer_name || '',
    'Sales Day': r.sales_day,
    'Delivery Customer Payment': r.delivery_cust_pay,
    'Installation Customer Payment': r.install_cust_pay,
    'Fee': r.fee_3pl,
    'Net Sales (Tax excl.)': r.net_sales_excl_tax,
    '3PL': r.carrier_3pl,
    'Area': r.area,
    'Note': r.note,
    'Items': r.items_summary,
  })));
  XLSX.utils.book_append_sheet(wb, wsPivot, 'Pivot_3PL');
  XLSX.utils.book_append_sheet(wb, wsDet, 'Chi_Tiet_Giao_Hang');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  res.setHeader('Content-Disposition', `attachment; filename="Benom_3PL_Delivery_Report_${month}.xlsx"`);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.send(buf);
}));

delivery3plRouter.post('/api/delivery-tracking/merge', requirePerm('delivery3pl', 'update'), wrap(async (req, res) => {
  const masterSlip = String(req.body?.master_slip_no || '').trim();
  const childSlips = Array.from(new Set((req.body?.child_slip_nos || []).map(s => String(s || '').trim()).filter(s => s && s !== masterSlip)));
  const alsoMergeOrders = req.body?.also_merge_orders !== false;
  if (!masterSlip || childSlips.length === 0) {
    return res.status(400).json({ error: 'Vui lòng chọn 1 No Slip. chính và ít nhất 1 No Slip. phụ cần gộp!' });
  }
  const masterDt = await dbGet('SELECT * FROM delivery_tracking WHERE slip_no = ?', [masterSlip]);
  if (!masterDt) return res.status(404).json({ error: `Không tìm thấy hóa đơn ${masterSlip} trong Báo cáo 3PL` });
  if (masterDt.merged_into) {
    return res.status(400).json({ error: `Hóa đơn ${masterSlip} đang được gộp vào ${masterDt.merged_into} — vui lòng chọn đơn gốc!` });
  }

  for (const cs of childSlips) {
    await dbRun(`UPDATE delivery_tracking SET merged_into = ?, updated_at = datetime('now', '+7 hours') WHERE merged_into = ?`, [masterSlip, cs]);
    await dbRun(`UPDATE delivery_tracking SET merged_into = ?, updated_at = datetime('now', '+7 hours') WHERE slip_no = ?`, [masterSlip, cs]);
  }

  let ordersMerged = 0;
  if (alsoMergeOrders) {
    const masterOrd = await dbGet(`SELECT id FROM orders WHERE invoice_no = ? AND status NOT IN ('Cancelled','Merged') ORDER BY id DESC LIMIT 1`, [masterSlip]);
    if (masterOrd) {
      const childOrds = await batchQueryByIds(`SELECT id, invoice_no FROM orders WHERE status NOT IN ('Cancelled','Merged') AND invoice_no IN`, childSlips);
      const validChildIds = childOrds.map(o => o.id).filter(id => id !== masterOrd.id);
      if (validChildIds.length > 0) {
        try {
          await mergeOrdersInDb(req, masterOrd.id, validChildIds, false);
          ordersMerged = validChildIds.length;
        } catch (err) {
          console.warn('[Merge 3PL -> Orders sync warning]:', err.message);
        }
      } else {
        const childDtRows = await batchQueryByIds(`SELECT slip_no, delivery_cust_pay, install_cust_pay FROM delivery_tracking WHERE slip_no IN`, childSlips);
        const extraCustFee = childDtRows.reduce((a, r) => a + num(r.delivery_cust_pay) + num(r.install_cust_pay), 0);
        const curMasterOrd = await dbGet('SELECT customer_paid_fee, merged_invoices FROM orders WHERE id = ?', [masterOrd.id]);
        const invSet = new Set([...String(curMasterOrd?.merged_invoices || '').split(',').map(s => s.trim()).filter(Boolean), ...childSlips]);
        await dbRun(
          `UPDATE orders SET merged_invoices = ?, customer_paid_fee = ? WHERE id = ?`,
          [Array.from(invSet).join(', '), num(curMasterOrd?.customer_paid_fee) + extraCustFee, masterOrd.id]
        );
      }
    }
  }

  clearServerCache();
  await logAudit(req, 'MERGE_3PL_SLIPS', '3PL', masterSlip, `Gộp ${childSlips.length} bill (${childSlips.join(', ')}) vào No Slip. chính ${masterSlip}`);
  res.json({ ok: true, master_slip_no: masterSlip, merged_count: childSlips.length, orders_merged: ordersMerged });
}));

delivery3plRouter.post('/api/delivery-tracking/unmerge', requirePerm('delivery3pl', 'update'), wrap(async (req, res) => {
  const childSlip = String(req.body?.child_slip_no || '').trim();
  const masterSlip = String(req.body?.master_slip_no || '').trim();
  if (!childSlip && !masterSlip) return res.status(400).json({ error: 'Thiếu mã hóa đơn cần tách!' });

  let unmergedSlips = [];
  if (childSlip) {
    const ch = await dbGet('SELECT slip_no, merged_into, delivery_cust_pay, install_cust_pay FROM delivery_tracking WHERE slip_no = ?', [childSlip]);
    if (ch && ch.merged_into) {
      await dbRun(`UPDATE delivery_tracking SET merged_into = '', updated_at = datetime('now', '+7 hours') WHERE slip_no = ?`, [childSlip]);
      unmergedSlips = [childSlip];
      const masterOrd = await dbGet(`SELECT id, merged_invoices, customer_paid_fee FROM orders WHERE invoice_no = ? AND status != 'Cancelled' ORDER BY id DESC LIMIT 1`, [ch.merged_into]);
      if (masterOrd) {
        const chOrd = await dbGet(`SELECT id FROM orders WHERE invoice_no = ? AND merged_into_order_id = ?`, [childSlip, masterOrd.id]);
        if (chOrd) {
          await dbRun('UPDATE order_items SET order_id = ? WHERE order_id = ? AND orig_order_id = ?', [chOrd.id, masterOrd.id, chOrd.id]);
          await dbRun(`UPDATE orders SET merged_into_order_id = NULL, status = 'New' WHERE id = ?`, [chOrd.id]);
        }
        const nextInvs = String(masterOrd.merged_invoices || '').split(',').map(s => s.trim()).filter(s => s && s !== childSlip);
        const subFee = num(ch.delivery_cust_pay) + num(ch.install_cust_pay);
        await dbRun(`UPDATE orders SET merged_invoices = ?, customer_paid_fee = ? WHERE id = ?`, [nextInvs.join(', '), Math.max(0, num(masterOrd.customer_paid_fee) - subFee), masterOrd.id]);
      }
    }
  } else if (masterSlip) {
    const kids = await dbAll('SELECT slip_no FROM delivery_tracking WHERE merged_into = ?', [masterSlip]);
    unmergedSlips = kids.map(k => k.slip_no);
    await dbRun(`UPDATE delivery_tracking SET merged_into = '', updated_at = datetime('now', '+7 hours') WHERE merged_into = ?`, [masterSlip]);
  }

  clearServerCache();
  await logAudit(req, 'UNMERGE_3PL_SLIPS', '3PL', masterSlip || childSlip, `Tách bill ${unmergedSlips.join(', ')} khỏi đơn gộp`);
  res.json({ ok: true, unmerged: unmergedSlips });
}));

delivery3plRouter.post('/api/delivery-tracking/upload-pos', uploadDisk.single('file'), wrap(async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Chưa chọn file transaction_detail CSV' });
  const filePath = req.file.path;
  try {
    const replaceMonth = req.query.replace_month === '1' || req.query.replace_month === 'true';
    const slips = await parseTransactionDetailCsvStream(filePath);
    const monthsFound = new Set();
    const posCols = ['slip_no', 'sales_month', 'sales_day', 'store_code', 'delivery_cust_pay', 'install_cust_pay', 'net_sales_excl_tax', 'gross_sales_incl_tax', 'has_furniture', 'items_summary', 'items_json'];
    const posRows = slips.map(s => {
      if (s.sales_month) monthsFound.add(s.sales_month);
      return [s.slip_no, s.sales_month, s.sales_day, s.store_code, s.delivery_cust_pay, s.install_cust_pay, s.net_sales_excl_tax, s.gross_sales_incl_tax, s.has_furniture, s.items_summary, s.items_json];
    });
    await dbBulkWrite('pos_slips', posCols, posRows, { mode: 'INSERT OR REPLACE' });

    const deliverySlips = slips.filter(s => s.delivery_cust_pay !== 0 || s.install_cust_pay !== 0);
    const trackCols = ['slip_no', 'sales_month', 'sales_day', 'store_code', 'delivery_cust_pay', 'install_cust_pay', 'net_sales_excl_tax', 'items_summary'];
    await dbBulkWrite(
      'delivery_tracking',
      trackCols,
      deliverySlips.map(s => [s.slip_no, s.sales_month, s.sales_day, s.store_code, s.delivery_cust_pay, s.install_cust_pay, s.net_sales_excl_tax, s.items_summary]),
      {
        conflictSuffix: `ON CONFLICT(slip_no) DO UPDATE SET sales_month=excluded.sales_month, sales_day=excluded.sales_day, delivery_cust_pay=excluded.delivery_cust_pay, install_cust_pay=excluded.install_cust_pay, net_sales_excl_tax=excluded.net_sales_excl_tax, items_summary=excluded.items_summary, updated_at=datetime('now', '+7 hours')`,
      }
    );

    const sortedMonths = Array.from(monthsFound).sort();
    let removedStalePos = 0;
    let removedStaleTrack = 0;
    if (replaceMonth && sortedMonths.length > 0) {
      const incomingByMonth = new Map();
      for (const s of slips) {
        if (!s.sales_month) continue;
        if (!incomingByMonth.has(s.sales_month)) incomingByMonth.set(s.sales_month, new Set());
        incomingByMonth.get(s.sales_month).add(s.slip_no);
      }
      const placeholders = sortedMonths.map(() => '?').join(',');
      const [existingPos, existingTrack] = await Promise.all([
        dbAll(`SELECT slip_no, sales_month FROM pos_slips WHERE sales_month IN (${placeholders})`, sortedMonths),
        dbAll(
          `SELECT slip_no, sales_month FROM delivery_tracking
           WHERE sales_month IN (${placeholders})
             AND COALESCE(fee_3pl, 0) = 0
             AND COALESCE(TRIM(carrier_3pl), '') = ''
             AND COALESCE(TRIM(note), '') = ''
             AND COALESCE(TRIM(merged_into), '') = ''`,
          sortedMonths
        ),
      ]);
      const stalePos = existingPos
        .filter(ex => !(incomingByMonth.get(ex.sales_month)?.has(ex.slip_no)))
        .map(ex => ex.slip_no);
      const staleTrack = existingTrack
        .filter(ex => !(incomingByMonth.get(ex.sales_month)?.has(ex.slip_no)))
        .map(ex => ex.slip_no);

      const stmts = [];
      for (let i = 0; i < stalePos.length; i += 200) {
        const chunk = stalePos.slice(i, i + 200);
        stmts.push({ sql: `DELETE FROM pos_slips WHERE slip_no IN (${chunk.map(() => '?').join(',')})`, args: chunk });
      }
      for (let i = 0; i < staleTrack.length; i += 200) {
        const chunk = staleTrack.slice(i, i + 200);
        stmts.push({ sql: `DELETE FROM delivery_tracking WHERE slip_no IN (${chunk.map(() => '?').join(',')})`, args: chunk });
      }
      if (stmts.length > 0) await dbBatch(stmts);
      removedStalePos = stalePos.length;
      removedStaleTrack = staleTrack.length;
    }

    clearServerCache();
    await logAudit(
      req,
      'UPLOAD_POS_CSV',
      '3PL',
      sortedMonths.join(',') || 'POS',
      `Nạp POS CSV: ${slips.length} hóa đơn (${deliverySlips.length} đơn có giao/lắp)${replaceMonth ? ` • Thay thế trọn tháng (dọn ${removedStalePos} POS cũ, ${removedStaleTrack} 3PL trống)` : ''}`
    );
    res.json({
      ok: true,
      months: sortedMonths,
      total_pos_slips: slips.length,
      auto_tracked_delivery_slips: deliverySlips.length,
      replace_month: replaceMonth,
      removed_stale_slips: removedStalePos,
      removed_stale_tracking: removedStaleTrack,
    });
  } finally {
    fs.promises.unlink(filePath).catch(() => {});
  }
}));

delivery3plRouter.get('/api/delivery-tracking/:slipNo/detail', requireAnyPerm(['delivery3pl', 'view'], ['sales', 'view'], ['warranty', 'view'], ['membership', 'view']), wrap(async (req, res) => {
  const slipNo = String(req.params.slipNo || '').trim();
  if (!slipNo) return res.status(400).json({ error: 'Thiếu mã hóa đơn (Slip No.)' });

  const [tracking, pos, order, handovers, warehouseSlips, warrantyTickets, mergedSlips, linkedMember] = await Promise.all([
    dbGet(`SELECT * FROM delivery_tracking WHERE slip_no = ?`, [slipNo]),
    dbGet(`SELECT * FROM pos_slips WHERE slip_no = ?`, [slipNo]),
    dbGet(`SELECT * FROM orders WHERE invoice_no = ? ORDER BY CASE WHEN status = 'Cancelled' THEN 1 ELSE 0 END, id DESC LIMIT 1`, [slipNo]),
    dbAll(`SELECT id, doc_no, doc_type, handover_date, warehouse_code, customer_name, carrier, install_mode, ktv1_name, ktv1_code, ktv2_name, ktv2_code, ktvs_json, csat_rating, csat_comment, status FROM handovers WHERE invoice_no = ? ORDER BY id DESC`, [slipNo]),
    dbAll(`SELECT id, slip_no, slip_type, slip_date, expected_date, warehouse_code, carrier, purpose, status, notes FROM warehouse_slips WHERE ref_invoice = ? ORDER BY id DESC`, [slipNo]),
    dbAll(`SELECT id, ticket_no, created_at, product_name, service_level, issue_desc, status FROM warranty_tickets WHERE invoice_no = ? ORDER BY id DESC`, [slipNo]),
    dbAll(`SELECT * FROM delivery_tracking WHERE merged_into = ? ORDER BY sales_day ASC, slip_no ASC`, [slipNo]),
    dbGet(`SELECT m.id, m.member_code, m.full_name, m.phone, m.email, m.birthday, m.address, m.area, m.is_jcch, m.jcch_company, m.tags, m.notes, m.is_excluded, ms.channel as slip_channel FROM member_slips ms JOIN members m ON m.id = ms.member_id WHERE ms.slip_no = ? LIMIT 1`, [slipNo]).catch(() => null),
  ]);

  let orderItems = [];
  if (order) {
    orderItems = await dbAll(`SELECT * FROM order_items WHERE order_id = ? ORDER BY id ASC`, [order.id]);
  }

  // Build structured line_items (barcode, product_name, qty, unit_price, discount, total_after_discount)
  const [rcpt, lookup] = await Promise.all([
    dbGet(`SELECT slip_no, sales_date, div_type, net_sales_incl, disc_on_total, disc_pct, sales_staff FROM pos_receipts WHERE slip_no = ? LIMIT 1`, [slipNo]),
    loadProductNameLookup(),
  ]);
  const { pByBc, nameToBc, normCompact } = lookup;

  const billDiscExcl = Math.round(Math.abs(num(rcpt?.disc_on_total)) / DEFAULT_VAT_RATE);
  const netBillExcl = pos?.net_sales_excl_tax
    ? Math.round(num(pos.net_sales_excl_tax))
    : Math.round(num(rcpt?.net_sales_incl) / DEFAULT_VAT_RATE);

  const matchProductByName = (rawName) => {
    const k = normCompact(rawName);
    if (!k) return null;
    let bc = nameToBc.get(k) || null;
    if (!bc) {
      let bestDiff = Infinity;
      for (const [key, candBc] of nameToBc.entries()) {
        if (key.startsWith(k) || k.startsWith(key)) {
          const diff = Math.abs(key.length - k.length);
          if (diff < bestDiff) { bestDiff = diff; bc = candBc; }
        }
      }
    }
    if (!bc) return null;
    const prod = pByBc.get(bc);
    return { barcode: bc, retail_price: num(prod?.retail_price) };
  };

  let lineItems = [];
  let truncatedExtraCount = 0;

  // Priority 1: Exact structured items_json on pos_slips (when available)
  if (pos?.items_json) {
    try {
      const parsed = JSON.parse(pos.items_json);
      if (Array.isArray(parsed) && parsed.length > 0) {
        lineItems = parsed.map(it => {
          const qty = num(it.qty) || 1;
          const unitPrice = Math.round(num(it.unit_price_excl));
          const disc = Math.round(Math.abs(num(it.discount_excl)));
          const total = Math.round(num(it.total_excl));
          return {
            barcode: String(it.barcode || '').trim() || '—',
            product_name: it.product_name || it.barcode || '—',
            qty,
            unit_price: unitPrice,
            gross_line: unitPrice * qty,
            discount: disc,
            total_after_discount: total,
          };
        });
      }
    } catch { /* fallback below */ }
  }

  // Priority 2: Dispatch order_items (for Delivery Orders)
  if (lineItems.length === 0 && orderItems.length > 0) {
    lineItems = orderItems.map(it => {
      const bc = String(it.barcode || '').trim();
      const p = pByBc.get(bc) || matchProductByName(it.product_name);
      const qty = num(it.qty) || 1;
      const unitPrice = num(it.unit_price) > 0
        ? Math.round(num(it.unit_price) / DEFAULT_VAT_RATE)
        : Math.round(num(p?.retail_price) / DEFAULT_VAT_RATE);
      const grossLine = unitPrice * qty;
      return {
        barcode: bc || p?.barcode || '—',
        product_name: it.product_name || bc || '—',
        qty,
        unit_price: unitPrice,
        gross_line: grossLine,
        discount: 0,
        total_after_discount: grossLine,
      };
    });
  }

  // Priority 3: Parse pos_slips.items_summary cleanly (handles negative qty (x-1), commas in names, and trailing (+N))
  if (lineItems.length === 0 && (pos?.items_summary || tracking?.items_summary)) {
    let rawSum = String(pos?.items_summary || tracking?.items_summary || '').trim();
    const extraMatch = rawSum.match(/\s*\(\+(\d+)\)\s*$/);
    if (extraMatch) {
      truncatedExtraCount = Number(extraMatch[1]) || 0;
      rawSum = rawSum.replace(/\s*\(\+\d+\)\s*$/, '').trim();
    }
    const parts = rawSum.split(/(?<=\(x-?\d+(?:\.\d+)?\)),\s*/i).map(s => s.trim()).filter(Boolean);

    lineItems = parts.map(part => {
      const m = part.match(/^(.*?)\s*\(x(-?\d+(?:\.\d+)?)\)\s*$/i);
      const pName = m ? m[1].trim() : part;
      const qty = m ? Number(m[2]) : 1;
      const matched = matchProductByName(pName);
      const unitPrice = matched?.retail_price ? Math.round(matched.retail_price / DEFAULT_VAT_RATE) : 0;
      const grossLine = unitPrice * qty;
      return {
        barcode: matched?.barcode || '—',
        product_name: pName,
        qty,
        unit_price: unitPrice,
        gross_line: grossLine,
        discount: 0,
        total_after_discount: grossLine,
      };
    });

    // If only 1 line item and unit price couldn't be matched, align directly with netBillExcl
    if (lineItems.length === 1 && lineItems[0].unit_price === 0 && netBillExcl !== 0) {
      const absQty = Math.abs(lineItems[0].qty) || 1;
      const gross = Math.abs(netBillExcl) + billDiscExcl;
      lineItems[0].unit_price = Math.round(gross / absQty);
      lineItems[0].gross_line = lineItems[0].unit_price * lineItems[0].qty;
      lineItems[0].total_after_discount = lineItems[0].gross_line;
    }
  }

  // Allocate bill-level discount proportionally across lines when discount > 0
  const sumAbsGross = lineItems.reduce((a, x) => a + Math.abs(x.gross_line), 0);
  if (lineItems.length > 0 && billDiscExcl > 0 && sumAbsGross > 0 && lineItems.every(x => x.discount === 0)) {
    let left = billDiscExcl;
    lineItems.forEach((it, idx) => {
      const d = idx === lineItems.length - 1
        ? left
        : Math.round((Math.abs(it.gross_line) / sumAbsGross) * billDiscExcl);
      it.discount = Math.max(0, d);
      const sign = it.qty < 0 ? -1 : 1;
      it.total_after_discount = sign * Math.max(0, Math.abs(it.gross_line) - it.discount);
      left -= it.discount;
    });
  } else if (lineItems.length === 1 && truncatedExtraCount === 0 && lineItems[0].qty > 0 && sumAbsGross > netBillExcl && netBillExcl > 0) {
    const implicitDisc = sumAbsGross - netBillExcl;
    lineItems[0].discount = implicitDisc;
    lineItems[0].total_after_discount = netBillExcl;
  }

  const finalDiscTotal = lineItems.reduce((a, x) => a + x.discount, 0) || billDiscExcl;
  const finalSubtotal = lineItems.reduce((a, x) => a + x.gross_line, 0) || (netBillExcl + finalDiscTotal);
  const finalTotalAfter = lineItems.reduce((a, x) => a + x.total_after_discount, 0) || netBillExcl;

  if (!tracking && !pos && !order && !rcpt) {
    return res.status(404).json({ error: `Không tìm thấy thông tin cho hóa đơn ${slipNo}` });
  }

  const aggTracking = tracking
    ? {
        ...tracking,
        own_delivery_cust_pay: num(tracking.delivery_cust_pay),
        own_install_cust_pay: num(tracking.install_cust_pay),
        own_fee_3pl: num(tracking.fee_3pl),
        own_net_sales_excl_tax: num(tracking.net_sales_excl_tax),
        delivery_cust_pay: num(tracking.delivery_cust_pay) + mergedSlips.reduce((a, k) => a + num(k.delivery_cust_pay), 0),
        install_cust_pay: num(tracking.install_cust_pay) + mergedSlips.reduce((a, k) => a + num(k.install_cust_pay), 0),
        fee_3pl: num(tracking.fee_3pl) + mergedSlips.reduce((a, k) => a + num(k.fee_3pl), 0),
        net_sales_excl_tax: num(tracking.net_sales_excl_tax) + mergedSlips.reduce((a, k) => a + num(k.net_sales_excl_tax), 0),
      }
    : null;

  res.json({
    slip_no: slipNo,
    tracking: aggTracking,
    pos: pos || null,
    order: order || null,
    order_items: orderItems,
    line_items: lineItems,
    bill_summary: {
      subtotal: Math.round(finalSubtotal),
      discount_total: Math.round(finalDiscTotal),
      total_after_discount: Math.round(finalTotalAfter),
      net_bill_excl_tax: Math.round(netBillExcl || finalTotalAfter),
      truncated_extra_count: truncatedExtraCount,
    },
    handovers,
    warehouse_slips: warehouseSlips,
    warranty_tickets: warrantyTickets,
    merged_slips: mergedSlips,
    member: linkedMember || null,
    receipt: rcpt || null,
  });
}));

delivery3plRouter.post('/api/delivery-tracking/:slipNo/push-to-order', requireAnyPerm(['delivery3pl', 'update'], ['orders', 'create']), wrap(async (req, res) => {
  const slipNo = String(req.params.slipNo || '').trim();
  const existingOrder = await dbGet(`SELECT id, status, require_install FROM orders WHERE invoice_no = ? ORDER BY CASE WHEN status IN ('Cancelled','Merged') THEN 1 ELSE 0 END, id DESC LIMIT 1`, [slipNo]);
  if (existingOrder) {
    const existingHandover = await dbGet(
      `SELECT id, doc_type FROM handovers WHERE order_id = ? OR invoice_no = ? ORDER BY id DESC LIMIT 1`,
      [existingOrder.id, slipNo]
    );
    return res.json({
      ok: true,
      existed: true,
      order_id: existingOrder.id,
      status: existingOrder.status,
      require_install: existingOrder.require_install || 0,
      existing_handover_id: existingHandover?.id || null,
    });
  }
  const [dt, pos, rcpt, linkedMember] = await Promise.all([
    dbGet(`SELECT * FROM delivery_tracking WHERE slip_no = ?`, [slipNo]),
    dbGet(`SELECT * FROM pos_slips WHERE slip_no = ?`, [slipNo]),
    dbGet(`SELECT slip_no, sales_date, net_sales_incl FROM pos_receipts WHERE slip_no = ?`, [slipNo]),
    dbGet(`SELECT m.full_name, m.phone, m.address, m.area FROM member_slips ms JOIN members m ON m.id = ms.member_id WHERE ms.slip_no = ? LIMIT 1`, [slipNo]).catch(() => null),
  ]);
  const src = dt || pos || (rcpt ? { sales_day: rcpt.sales_date, delivery_cust_pay: 0, install_cust_pay: 0, items_summary: '' } : null);
  if (!src) return res.status(404).json({ error: `Không tìm thấy hóa đơn POS ${slipNo}` });

  const custPayTotal = num(src.delivery_cust_pay) + num(src.install_cust_pay);
  const reqInstall = num(src.install_cust_pay) > 0 ? 1 : 0;
  const isFree = num(src.delivery_cust_pay) === 0 ? 1 : 0;
  const r = await dbRun(`
    INSERT INTO orders (
      invoice_no, order_date, delivery_date, customer_name, customer_phone, address, region,
      distance_km, carrier, tracking_no, source_warehouse, shipping_fee_3pl, customer_paid_fee,
      is_promo_free_ship, require_install, is_stairs, ktvs_json, status, install_status, notes
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
  `, [
    slipNo,
    src.sales_day || getVnIsoDate(),
    '',
    req.body?.customer_name || linkedMember?.full_name || `Khách POS ${slipNo}`,
    req.body?.customer_phone || linkedMember?.phone || '',
    req.body?.address || linkedMember?.address || '',
    dt?.area || linkedMember?.area || 'HCM',
    0,
    dt?.carrier_3pl || 'Ahamove',
    '',
    '9005',
    num(dt?.fee_3pl),
    custPayTotal,
    isFree,
    reqInstall,
    0,
    '[]',
    'New',
    reqInstall ? 'Chờ lắp đặt' : '',
    [dt?.note, src.items_summary ? `POS: ${src.items_summary}` : ''].filter(Boolean).join(' | '),
  ]);
  const oid = r.lastInsertRowid;

  const rawSummary = String(src.items_summary || '').replace(/\s*\(\+\d+\)$/, '').trim();
  const parsedEntries = rawSummary
    ? rawSummary.split(/,\s*/).map(chunk => {
        const m = chunk.match(/^(.+?)\s*\(x([\d.]+)\)$/i);
        return { name: (m ? m[1] : chunk).trim(), qty: m ? num(m[2]) || 1 : 1 };
      }).filter(x => x.name)
    : [];

  for (const it of parsedEntries) {
    const prod = await dbGet(`SELECT * FROM products WHERE LOWER(name_vn) = LOWER(?) OR name_vn LIKE ? LIMIT 1`, [it.name, `%${it.name}%`]);
    await dbRun(`
      INSERT INTO order_items (order_id, barcode, product_name, unit, qty, net_weight_g, warranty_months, warranty_policy, p_handling_unit, p_installation_unit)
      VALUES (?,?,?,?,?,?,?,?,?,?)
    `, [
      oid, prod?.barcode || '', prod?.name_vn || it.name, prod?.unit || 'Cái', it.qty,
      prod?.net_weight_g || 0, prod?.warranty_months || 0, prod?.warranty_policy || 'Không bảo hành',
      prod ? prod.p_handling : 15000, prod ? prod.p_installation : 0,
    ]);
  }

  clearServerCache();
  res.json({
    ok: true,
    existed: false,
    order_id: oid,
    require_install: reqInstall,
    existing_handover_id: null,
    items_created: parsedEntries.length,
  });
}));

delivery3plRouter.post('/api/delivery-tracking', requirePerm('delivery3pl', 'create'), wrap(async (req, res) => {
  const b = req.body;
  const slipNo = String(b.slip_no || '').trim();
  if (!slipNo) return res.status(400).json({ error: 'Vui lòng nhập Số hóa đơn (No Slip.)' });

  const pos = await dbGet(`SELECT * FROM pos_slips WHERE slip_no = ?`, [slipNo]);
  const salesMonth = b.sales_month || pos?.sales_month || getVnYearMonth();
  const salesDay = b.sales_day || pos?.sales_day || getVnIsoDate();

  await dbRun(`
    INSERT INTO delivery_tracking (slip_no,sales_month,sales_day,store_code,delivery_cust_pay,install_cust_pay,fee_3pl,net_sales_excl_tax,carrier_3pl,area,note,items_summary)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(slip_no) DO UPDATE SET
      carrier_3pl=excluded.carrier_3pl,
      fee_3pl=excluded.fee_3pl,
      area=excluded.area,
      note=excluded.note,
      updated_at=datetime('now', '+7 hours')
  `, [
    slipNo,
    salesMonth,
    salesDay,
    b.store_code || pos?.store_code || '3001',
    b.delivery_cust_pay !== undefined ? num(b.delivery_cust_pay) : (pos?.delivery_cust_pay || 0),
    b.install_cust_pay !== undefined ? num(b.install_cust_pay) : (pos?.install_cust_pay || 0),
    num(b.fee_3pl),
    b.net_sales_excl_tax !== undefined ? num(b.net_sales_excl_tax) : (pos?.net_sales_excl_tax || 0),
    b.carrier_3pl || '',
    b.area || 'HCM',
    b.note || '',
    pos?.items_summary || b.items_summary || '',
  ]);
  clearServerCache();
  res.json({ ok: true, matched_pos: Boolean(pos) });
}));

delivery3plRouter.put('/api/delivery-tracking/:slipNo', requirePerm('delivery3pl', 'update'), wrap(async (req, res) => {
  const slipNo = req.params.slipNo;
  const b = req.body;
  const before = await dbGet('SELECT carrier_3pl, fee_3pl, area, note FROM delivery_tracking WHERE slip_no = ?', [slipNo]);
  await dbRun(`
    UPDATE delivery_tracking SET
      carrier_3pl=?, fee_3pl=?, area=?, note=?,
      delivery_cust_pay=COALESCE(?, delivery_cust_pay),
      install_cust_pay=COALESCE(?, install_cust_pay),
      net_sales_excl_tax=COALESCE(?, net_sales_excl_tax),
      updated_at=datetime('now', '+7 hours')
    WHERE slip_no=?
  `, [
    b.carrier_3pl ?? '',
    num(b.fee_3pl),
    b.area ?? 'HCM',
    b.note ?? '',
    b.delivery_cust_pay !== undefined ? num(b.delivery_cust_pay) : null,
    b.install_cust_pay !== undefined ? num(b.install_cust_pay) : null,
    b.net_sales_excl_tax !== undefined ? num(b.net_sales_excl_tax) : null,
    slipNo,
  ]);
  if (b.fee_3pl !== undefined) {
    await dbRun(`UPDATE delivery_tracking SET fee_3pl = 0 WHERE merged_into = ?`, [slipNo]);
  }
  const syncFee = b.fee_3pl !== undefined ? 1 : 0;
  let syncCust = 0;
  let consolidatedCustFee = 0;
  if (b.delivery_cust_pay !== undefined || b.install_cust_pay !== undefined) {
    const aggCust = await dbGet(
      `SELECT COALESCE(SUM(delivery_cust_pay + install_cust_pay), 0) as total_cust
       FROM delivery_tracking WHERE slip_no = ? OR merged_into = ?`,
      [slipNo, slipNo]
    );
    syncCust = 1;
    consolidatedCustFee = num(aggCust?.total_cust);
  }
  await dbRun(`
    UPDATE orders
    SET carrier = CASE WHEN ? != '' THEN ? ELSE carrier END,
        shipping_fee_3pl = CASE WHEN ? = 1 THEN ? ELSE shipping_fee_3pl END,
        customer_paid_fee = CASE WHEN ? = 1 THEN ? ELSE customer_paid_fee END,
        region = CASE WHEN ? != '' THEN ? ELSE region END
    WHERE invoice_no = ?
  `, [b.carrier_3pl ?? '', b.carrier_3pl ?? '', syncFee, num(b.fee_3pl), syncCust, consolidatedCustFee, b.area ?? '', b.area ?? '', slipNo]);
  clearServerCache();
  await logAudit(req, 'UPDATE_3PL_FEE', 'DELIVERY_3PL', slipNo, `Sửa 3PL ${slipNo}: ${b.carrier_3pl || '—'} (${num(b.fee_3pl).toLocaleString('vi-VN')}đ)`, before, {
    carrier_3pl: b.carrier_3pl ?? '', fee_3pl: num(b.fee_3pl), area: b.area ?? 'HCM'
  });
  res.json({ ok: true });
}));

delivery3plRouter.delete('/api/delivery-tracking/:slipNo', requirePerm('delivery3pl', 'delete'), wrap(async (req, res) => {
  const before = await dbGet('SELECT slip_no, carrier_3pl, fee_3pl, net_sales_excl_tax FROM delivery_tracking WHERE slip_no = ?', [req.params.slipNo]);
  await dbRun(`DELETE FROM delivery_tracking WHERE slip_no = ?`, [req.params.slipNo]);
  clearServerCache();
  await logAudit(req, 'DELETE_3PL_ROW', 'DELIVERY_3PL', req.params.slipNo, `Xóa hóa đơn ${req.params.slipNo} khỏi báo cáo 3PL`, before, null);
  res.json({ ok: true });
}));

// Shipping quote tariffs (shared between Orders Dispatch Quote tab and 3PL)
delivery3plRouter.get('/api/shipping/tariffs', requireAnyPerm(['orders', 'view'], ['delivery3pl', 'view']), wrap(async (_req, res) => {
  const cached = getServerCache('shipping:tariffs');
  if (cached) return res.json(cached);
  const row = await dbGet(`SELECT config_json, updated_by, updated_at FROM shipping_tariffs WHERE id = 'default'`);
  let parsed = null;
  if (row?.config_json) {
    try { parsed = JSON.parse(row.config_json); } catch { parsed = null; }
  }
  res.json(setServerCache('shipping:tariffs', {
    config: parsed,
    updated_by: row?.updated_by || null,
    updated_at: row?.updated_at || null,
  }, 300000));
}));

delivery3plRouter.put('/api/shipping/tariffs', requireAnyPerm(['orders', 'update'], ['delivery3pl', 'update']), wrap(async (req, res) => {
  const before = await dbGet(`SELECT config_json, updated_by, updated_at FROM shipping_tariffs WHERE id = 'default'`);
  if (req.body?.reset === true) {
    await dbRun(`DELETE FROM shipping_tariffs WHERE id = 'default'`);
    clearServerCache();
    await logAudit(req, 'RESET_SHIPPING_TARIFFS', 'shipping_tariffs', 'default', 'Khôi phục bảng cước vận chuyển mặc định', before || null, { reset: true });
    return res.json({ ok: true, reset: true });
  }
  const cfg = req.body?.config;
  if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) {
    return res.status(400).json({ error: 'Cấu hình bảng giá không hợp lệ.' });
  }
  const updatedBy = req.user?.full_name || req.user?.email || 'Admin';
  const updatedAt = getVnDateTime();
  const serialized = JSON.stringify(cfg);
  await dbRun(
    `INSERT INTO shipping_tariffs (id, config_json, updated_by, updated_at)
     VALUES ('default', ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       config_json = excluded.config_json,
       updated_by = excluded.updated_by,
       updated_at = excluded.updated_at`,
    [serialized, updatedBy, updatedAt]
  );
  clearServerCache();
  await logAudit(req, 'UPDATE_SHIPPING_TARIFFS', 'shipping_tariffs', 'default', `Cập nhật bảng cước báo giá vận chuyển`, before ? { updated_by: before.updated_by, updated_at: before.updated_at } : null, { updated_by: updatedBy, updated_at: updatedAt });
  res.json({ ok: true, updated_by: updatedBy, updated_at: updatedAt });
}));
