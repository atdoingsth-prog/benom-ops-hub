import { Router } from 'express';
import * as XLSX from 'xlsx';
import { dbAll, dbBatch, dbBulkWrite, dbRun } from '../db.mjs';
import { requirePerm } from '../auth.mjs';
import { getServerCache, setServerCache } from '../lib/cache.mjs';
import {
  batchQueryByIds,
  clearServerCache,
  getVnIsoDate,
  logAudit,
  parseFullCsvText,
  upload,
  wrap,
} from '../lib/helpers.mjs';
import { computeSalesPerformance } from '../lib/salesPerformance.mjs';
import { computeSalesOverview, queryOverviewSlips } from '../lib/salesOverview.mjs';
import { syncMemberTierAndVouchers } from './membership.mjs';
import {
  calcNetSalesExcl,
  DEFAULT_VAT_RATE,
  loadPosReceiptsLean,
  loadPosSlipNetExclMap,
  loadTerminalStoreMap,
  resolveBusinessModel,
  resolveStoreCode,
} from '../lib/posCache.mjs';
import {
  CI_FIELDS,
  FRICTION_CATALOG,
  inferInsightSignals,
  normalizeInvoiceBarcode,
  parseInsightCsvRows,
  salesInsightRouter,
} from './salesInsightRoutes.mjs';
import { salesBonusRouter } from './salesBonusRoutes.mjs';

export { CI_FIELDS, FRICTION_CATALOG, inferInsightSignals, normalizeInvoiceBarcode, parseInsightCsvRows };

export const salesRouter = Router();

// ─── COMMERCIAL SALES & MARGIN PERFORMANCE (WEEK / MONTH / QUARTER / YEAR) ───
salesRouter.get('/api/sales/performance', requirePerm('sales', 'view'), wrap(async (req, res) => {
  const result = await computeSalesPerformance({
    granularity: req.query.granularity,
    period: req.query.period,
    compare: req.query.compare,
    group_by: req.query.group_by,
    category: req.query.category,
    supplier: req.query.supplier,
    family: req.query.family,
    product_type: req.query.product_type,
    from_date: req.query.from_date,
    to_date: req.query.to_date,
  });
  res.json(result);
}));

salesRouter.get('/api/sales/performance/export', requirePerm('sales', 'export'), wrap(async (req, res) => {
  const result = await computeSalesPerformance({
    granularity: req.query.granularity,
    period: req.query.period,
    compare: req.query.compare,
    group_by: req.query.group_by,
    category: req.query.category,
    supplier: req.query.supplier,
    family: req.query.family,
    product_type: req.query.product_type,
    from_date: req.query.from_date,
    to_date: req.query.to_date,
  });
  const wb = XLSX.utils.book_new();
  const s1 = result.rows.map((r, i) => ({
    'STT': i + 1,
    'Mã / Nhóm': r.barcode || r.key,
    'Tên sản phẩm / Nhóm': r.name,
    'Ngành hàng': r.category,
    'Nhà cung cấp': r.supplier,
    'Phân loại BCG': r.bcg_quadrant,
    'SL Bán': r.qty,
    'SL Kỳ so sánh': r.prev_qty,
    'Tăng trưởng SL (%)': r.qty_delta_pct,
    'Tỷ trọng SL (%)': r.qty_share_pct,
    'Giá bán BQ': r.avg_price,
    'Giá bán Kỳ SS': r.prev_avg_price,
    'Biến động Giá (%)': r.price_delta_pct,
    'Chi phí (COGS)': r.cost,
    'Tỷ trọng CP (%)': r.cost_share_pct,
    'Doanh thu': r.rev,
    'Doanh thu Kỳ SS': r.prev_rev,
    'Tăng trưởng DT (%)': r.rev_delta_pct,
    'Tỷ trọng DT (%)': r.rev_share_pct,
    'Lợi nhuận gộp': r.profit,
    'Tỷ trọng LN (%)': r.profit_share_pct,
    'LN / Doanh thu (%)': r.margin_pct,
    'Biến động Margin (pp)': r.margin_delta_pp,
    'Doanh thu / Chi phí (%)': r.rev_to_cost_pct,
    'Doanh thu / Chi phí (x)': r.rev_to_cost_x,
    'Tồn Store 3001': r.stock_3001,
    'Tồn Kho 9005': r.stock_9005,
    'Vốn tồn 3001': r.inv_cost_3001,
    'GMROI (%)': r.gmroi_pct,
  }));
  const s2 = result.trend.map(t => ({
    'Kỳ': t.label,
    'SL Bán': t.qty,
    'Giá bán BQ': t.avg_price,
    'Chi phí (COGS)': t.cost,
    'Doanh thu': t.rev,
    'Lợi nhuận gộp': t.profit,
    'LN / Doanh thu (%)': t.margin_pct,
    'Doanh thu / Chi phí (%)': t.rev_to_cost_pct,
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(s1), 'Sales_Margin_Detail');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(s2), 'Period_Trend');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  res.setHeader('Content-Disposition', `attachment; filename="Benom_Sales_Margin_${result.granularity}_${result.period}_${getVnIsoDate()}.xlsx"`);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.send(buf);
}));


// ─── CUSTOMER, ORDERS, REVENUE & PAYMENT OVERVIEW (WEEK / MONTH / QUARTER / YEAR) ───
salesRouter.get('/api/sales/overview', requirePerm('sales', 'view'), wrap(async (req, res) => {
  const result = await computeSalesOverview({
    store: req.query.store,
    granularity: req.query.granularity,
    period: req.query.period,
    compare: req.query.compare,
    from_date: req.query.from_date,
    to_date: req.query.to_date,
  });
  res.json(result);
}));

salesRouter.get('/api/sales/overview/slips', requirePerm('sales', 'view'), wrap(async (req, res) => {
  const result = await queryOverviewSlips({
    store: req.query.store,
    granularity: req.query.granularity,
    period: req.query.period,
    filter_type: req.query.filter_type,
    filter_value: req.query.filter_value,
    limit: req.query.limit,
    offset: req.query.offset,
  });
  res.json(result);
}));

salesRouter.get('/api/sales/overview/export', requirePerm('sales', 'export'), wrap(async (req, res) => {
  const result = await computeSalesOverview({
    store: req.query.store,
    granularity: req.query.granularity,
    period: req.query.period,
    compare: req.query.compare,
    from_date: req.query.from_date,
    to_date: req.query.to_date,
  });
  const wb = XLSX.utils.book_new();
  const k = result.kpis || {};
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet([{
    'Kỳ báo cáo': result.period,
    'Chu kỳ': result.granularity,
    'Kỳ so sánh': result.compare_period || '—',
    'Khách hàng (Bill bán)': k.customers || 0,
    'Tổng SL items (net)': k.net_items || 0,
    'Doanh thu (incl. tax)': k.net_sales_incl || 0,
    'AOV (DT/đơn)': k.aov || 0,
    'ARPC (DT/khách)': k.arpc || 0,
    'UPT (SP/khách)': k.upt || 0,
    'Bill trả hàng': k.return_slips || 0,
    'Bill hủy (Delete)': k.delete_slips || 0,
    'Tỷ lệ hủy (%)': k.delete_rate_slip_pct || 0,
  }]), 'KPI_Summary');

  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(result.payments.map(p => ({
    'Phương thức': p.labelVi,
    'Doanh thu': p.amount,
    'Tỷ trọng DT (%)': p.share_pct,
    'Số bill': p.slips,
    'Tỷ trọng bill (%)': p.slips_share_pct,
    'TB/bill': p.avg_ticket,
  }))), 'Payment_Methods');

  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(result.revenue_tiers.map(t => ({
    'Phân khúc hóa đơn': t.labelVi,
    'Số khách hàng': t.customers,
    'Tỷ trọng KH (%)': t.customer_share_pct,
    'Doanh thu': t.revenue,
    'Tỷ trọng DT (%)': t.revenue_share_pct,
    'TB SP/khách': t.avg_items,
    'AOV': t.aov,
  }))), 'Revenue_Tiers');

  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(result.categories.map(c => ({
    'Ngành hàng (Layer 1)': c.layer1,
    'Số KH': c.customer,
    'Tỷ trọng KH (%)': c.customer_share_pct,
    'SL bán': c.qty,
    'Doanh thu (incl)': c.net_incl,
    'Tỷ trọng DT (%)': c.revenue_share_pct,
    'Doanh thu (excl)': c.net_excl,
    'Chiết khấu': c.discount,
    'Tỷ lệ CK (%)': c.discount_rate_pct,
    'AOV': c.aov,
    'UPT': c.upt,
  }))), 'Layer1_Categories');

  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(result.staff.map(s => ({
    'Nhân viên': s.name,
    'Bill bán': s.sales_slips,
    'Tỷ trọng bill (%)': s.slips_share_pct,
    'Items': s.items,
    'Doanh thu': s.revenue,
    'Tỷ trọng DT (%)': s.revenue_share_pct,
    'AOV': s.aov,
    'UPT': s.upt,
    'Bill hủy': s.delete_slips,
    'Tỷ lệ hủy (%)': s.delete_rate_pct,
  }))), 'Staff_Productivity');

  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(result.monthly_reconciliation.map(m => ({
    'Tháng': m.month,
    'POS Slips (Sales)': m.pos_slips,
    'POS Items': m.pos_items,
    'POS Doanh thu (incl)': m.pos_incl,
    'POS AOV': m.pos_aov,
    'POS UPT': m.pos_upt,
    'Layer1 KH (cộng dồn)': m.l1_category_cust,
    'Layer1 Items': m.l1_qty,
    'Layer1 DT (excl)': m.l1_excl,
    'Layer1 DT (incl)': m.l1_incl,
    'Chênh lệch (incl)': m.diff_incl,
  }))), 'Monthly_Reconcile');

  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  res.setHeader('Content-Disposition', `attachment; filename="Benom_Sales_Overview_${result.granularity}_${result.period || getVnIsoDate()}.xlsx"`);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.send(buf);
}));

// ─── UPLOAD POS TRANSACTION HEADER CSV (transaction_*.csv) ───
salesRouter.post('/api/sales/import-transactions', upload.single('file'), wrap(async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Chưa chọn file CSV transaction (POS Header).' });
  const rawText = req.file.buffer.toString('utf8').replace(/^\uFEFF/, '');
  const grid = parseFullCsvText(rawText);
  if (grid.length < 2) return res.status(400).json({ error: 'File CSV transaction trống.' });

  const hdrIdx = grid.findIndex(r => {
    const joined = r.map(x => String(x || '').trim().toLowerCase()).join('|');
    return joined.includes('trading datetime') && joined.includes('slip no.');
  });
  if (hdrIdx < 0) {
    return res.status(400).json({
      error: 'File không đúng chuẩn transaction CSV (thiếu cột Trading DateTime / Slip No.). Nếu là file chi tiết SKU hãy dùng nút Nạp transaction_detail CSV.',
    });
  }

  const hdr = grid[hdrIdx].map(c => String(c || '').trim().toLowerCase());
  const col = (name) => hdr.findIndex(h => h === name || h.includes(name));
  const iDt = col('trading datetime');
  const iDay = col('sales day');
  const iStore = col('store');
  const iPos = col('pos');
  const iSlip = col('slip no.');
  const iDiv = col('slip div');
  const iItem = col('item');
  const iNet = col('net sales(tax incl.)') >= 0 ? col('net sales(tax incl.)') : col('net sales');
  const iDisc = col('-disc on total');
  const iDiscPct = col('%disc on total');
  const iStaff = col('sales staff');
  const iApprover = col('approver');
  const iRVoid = col('reason for tran void');
  const iRDisc = col('reason for subtotal discount');
  const iRHold = col('reason for hold');
  const iRRet = col('reason for return');
  const iRDel = col('reason for delete slip');
  const iRound = col('rounding adjust');
  const iAdj = col('adjusted total');
  const iCash = col('cash');
  const iCredit = col('credit');
  const iRecv = col('receivable');
  const iVnpay = col('vnpay');
  const iBank = col('bank');
  const iMomo = col('momo');
  const iChangeV = col('change for voucher');
  const iExcessV = col('excess for voucher');
  const iEc = col('ec/btob order no.');

  const num = (v) => {
    const n = Number(String(v ?? '').replace(/,/g, '').trim());
    return Number.isFinite(n) ? n : 0;
  };
  const val = (row, idx) => (idx >= 0 ? String(row[idx] ?? '').trim() : '');

  const parsedMap = new Map();
  const termMap = await loadTerminalStoreMap();
  const months = new Set();
  for (let i = hdrIdx + 1; i < grid.length; i++) {
    const r = grid[i];
    const slipNo = val(r, iSlip);
    const salesDayRaw = val(r, iDay);
    if (!slipNo || !salesDayRaw) continue;
    const dm = salesDayRaw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    const isoDate = dm
      ? `${dm[3]}-${dm[2].padStart(2, '0')}-${dm[1].padStart(2, '0')}`
      : (/^\d{4}-\d{2}-\d{2}/.test(salesDayRaw) ? salesDayRaw.slice(0, 10) : '');
    if (!isoDate) continue;
    const ym = isoDate.slice(0, 7);
    months.add(ym);

    const dtRaw = val(r, iDt);
    const timeMatch = dtRaw.match(/(\d{1,2}):(\d{2})/);
    const hh = timeMatch ? Number(timeMatch[1]) : 0;
    const mm = timeMatch ? timeMatch[2] : '00';
    const tradingDt = `${isoDate} ${String(hh).padStart(2, '0')}:${mm}`;

    const slipDiv = val(r, iDiv) || 'Sales';
    const divType = slipDiv.startsWith('Offset')
      ? 'Offset'
      : (slipDiv === 'Sales' || slipDiv === 'Return' || slipDiv === 'Delete') ? slipDiv : 'Other';

    const rawPos = val(r, iPos);
    parsedMap.set(slipNo, [
      slipNo,
      resolveStoreCode(val(r, iStore), rawPos, termMap),
      rawPos,
      tradingDt,
      isoDate,
      ym,
      hh,
      slipDiv,
      divType,
      num(val(r, iItem)),
      num(val(r, iNet)),
      num(val(r, iDisc)),
      num(val(r, iDiscPct)),
      val(r, iStaff),
      val(r, iApprover),
      val(r, iRVoid),
      val(r, iRDisc),
      val(r, iRHold),
      val(r, iRRet),
      val(r, iRDel),
      num(val(r, iRound)),
      num(val(r, iAdj)),
      num(val(r, iCash)),
      num(val(r, iCredit)),
      num(val(r, iRecv)),
      num(val(r, iVnpay)),
      num(val(r, iBank)),
      num(val(r, iMomo)),
      num(val(r, iChangeV)),
      num(val(r, iExcessV)),
      val(r, iEc),
    ]);
  }

  const rows = [...parsedMap.values()];
  if (!rows.length) return res.status(400).json({ error: 'Không tìm thấy dòng hóa đơn hợp lệ trong file CSV transaction.' });

  const replaceMonth = req.query.replace_month === '1' || req.query.replace_month === 'true';
  const cols = [
    'slip_no', 'store_code', 'pos_terminal', 'trading_dt', 'sales_date', 'sales_month', 'hour',
    'slip_div', 'div_type', 'items', 'net_sales_incl', 'disc_on_total', 'disc_pct',
    'sales_staff', 'approver', 'reason_tran_void', 'reason_subtotal_disc', 'reason_hold', 'reason_return', 'reason_delete',
    'rounding_adjust', 'adjusted_total', 'cash', 'credit', 'receivable', 'vnpay', 'bank', 'momo',
    'change_voucher', 'excess_voucher', 'ec_order_no',
  ];
  await dbBulkWrite('pos_receipts', cols, rows, {
    conflictSuffix: `ON CONFLICT(slip_no) DO UPDATE SET ${cols.slice(1).map(c => `${c}=excluded.${c}`).join(', ')}, updated_at=datetime('now', '+7 hours')`,
  });

  const sortedMonths = [...months].sort();
  let removedStale = 0;
  if (replaceMonth && sortedMonths.length > 0) {
    const incomingByMonth = new Map();
    for (const r of rows) {
      const ym = r[5];
      if (!incomingByMonth.has(ym)) incomingByMonth.set(ym, new Set());
      incomingByMonth.get(ym).add(r[0]);
    }
    const existingRows = await dbAll(
      `SELECT slip_no, sales_month FROM pos_receipts WHERE sales_month IN (${sortedMonths.map(() => '?').join(',')})`,
      sortedMonths
    );
    const staleSlips = existingRows
      .filter(ex => !(incomingByMonth.get(ex.sales_month)?.has(ex.slip_no)))
      .map(ex => ex.slip_no);
    if (staleSlips.length > 0) {
      const stmts = [];
      for (let i = 0; i < staleSlips.length; i += 200) {
        const chunk = staleSlips.slice(i, i + 200);
        stmts.push({
          sql: `DELETE FROM pos_receipts WHERE slip_no IN (${chunk.map(() => '?').join(',')})`,
          args: chunk,
        });
      }
      await dbBatch(stmts);
      removedStale = staleSlips.length;
    }
  }

  clearServerCache();

  // Auto-resync any Membership accounts linked to newly uploaded Return slips (deduct points, adjust tier & revoke unused vouchers)
  try {
    const returnSlipNos = rows.filter(r => r[8] === 'Return' || Number(r[10]) < 0).map(r => r[0]);
    if (returnSlipNos.length > 0) {
      const affected = await dbAll(
        `SELECT DISTINCT member_id, slip_no FROM member_slips WHERE slip_no IN (${returnSlipNos.map(() => '?').join(',')})`,
        returnSlipNos
      );
      const seenMembers = new Set();
      for (const a of affected) {
        if (seenMembers.has(a.member_id)) continue;
        seenMembers.add(a.member_id);
        await syncMemberTierAndVouchers(a.member_id, `Thu hồi tự động do đơn trả hàng (Return) ${a.slip_no} khi nạp CSV`);
      }
      if (seenMembers.size > 0) clearServerCache({ keepRawAnalytics: true });
    }
  } catch { /* non-blocking */ }

  await logAudit(
    req,
    'IMPORT_POS_TRANSACTIONS',
    'POS_TRANSACTION',
    sortedMonths.join(',') || 'CSV',
    `Nạp transaction CSV (POS Header): ${rows.length} phiếu (${sortedMonths.join(', ')})${replaceMonth ? ` • Thay thế trọn tháng (đã dọn ${removedStale} phiếu cũ)` : ''}`
  );
  res.json({
    ok: true,
    total_slips: rows.length,
    months: sortedMonths,
    latest_month: sortedMonths[sortedMonths.length - 1] || '',
    replace_month: replaceMonth,
    removed_stale_slips: removedStale,
  });
}));


// ─── STAFF / CASHIER PERFORMANCE (NET SALE EXCL. TAX, KPI TARGETS & DISCOUNTS) ───
salesRouter.get('/api/sales/staff-performance', requirePerm('sales', 'view'), wrap(async (req, res) => {
  const reqMonth = String(req.query.month || '').trim();
  const storeFilter = String(req.query.store || 'ALL').trim().toUpperCase();
  const cacheKey = `sales:staff_perf:${reqMonth || 'LATEST'}:${storeFilter}`;
  const cached = getServerCache(cacheKey);
  if (cached) return res.json(cached);

  const [allReceipts, kpiRows, slipExclMap] = await Promise.all([
    loadPosReceiptsLean(),
    dbAll(`SELECT sales_month, staff_name, kpi_target_excl, note, updated_by, updated_at FROM staff_sales_kpis`),
    loadPosSlipNetExclMap(),
  ]);
  const monthSet = new Set();
  for (const r of allReceipts) if (r.sales_month) monthSet.add(r.sales_month);
  const availableMonths = Array.from(monthSet).sort().reverse();
  const activeMonth = reqMonth === 'ALL' ? 'ALL' : (availableMonths.includes(reqMonth) ? reqMonth : (availableMonths[0] || ''));

  const receipts = allReceipts.filter(r => {
    if (activeMonth && activeMonth !== 'ALL' && r.sales_month !== activeMonth) return false;
    if (storeFilter !== 'ALL' && String(r.store_code || '3001') !== storeFilter) return false;
    return true;
  }).reverse();

  const kpiMap = new Map();
  for (const k of kpiRows) {
    if (activeMonth === 'ALL') {
      kpiMap.set(k.staff_name, (kpiMap.get(k.staff_name) || 0) + (Number(k.kpi_target_excl) || 0));
    } else if (k.sales_month === activeMonth) {
      kpiMap.set(k.staff_name, Number(k.kpi_target_excl) || 0);
    }
  }

  const staffMap = new Map();
  let totalRevExcl = 0;
  let totalRevIncl = 0;
  let totalDiscountExcl = 0;
  let totalSlips = 0;
  let totalKpiTarget = 0;

  for (const r of receipts) {
    const name = String(r.sales_staff || '').trim() || 'Chưa rõ NV';
    const isSale = r.div_type === 'Sales';
    const isReturn = r.div_type === 'Return';
    const isDelete = r.div_type === 'Delete';
    const revIncl = Number(r.net_sales_incl) || 0;
    const revExcl = calcNetSalesExcl(r.slip_no, revIncl, slipExclMap);
    const discIncl = Math.abs(Number(r.disc_on_total) || 0);
    const discExcl = Math.round(discIncl / DEFAULT_VAT_RATE);

    if (!staffMap.has(name)) {
      staffMap.set(name, {
        name,
        sales_slips: 0,
        return_slips: 0,
        delete_slips: 0,
        items: 0,
        net_sales_incl: 0,
        net_sales_excl: 0,
        total_discount_incl: 0,
        total_discount_excl: 0,
        discount_slips: [],
      });
    }
    const st = staffMap.get(name);
    if (isSale) {
      st.sales_slips += 1;
      totalSlips += 1;
    }
    if (isReturn) st.return_slips += 1;
    if (isDelete) st.delete_slips += 1;
    if (isSale || isReturn) {
      st.items += Number(r.items) || 0;
      st.net_sales_incl += revIncl;
      st.net_sales_excl += revExcl;
      totalRevIncl += revIncl;
      totalRevExcl += revExcl;
      if (discIncl > 0) {
        st.total_discount_incl += discIncl;
        st.total_discount_excl += discExcl;
        totalDiscountExcl += discExcl;
        st.discount_slips.push({
          slip_no: r.slip_no,
          sales_date: r.sales_date,
          pos_terminal: r.pos_terminal,
          net_sales_excl: revExcl,
          disc_on_total_incl: Math.round(discIncl),
          disc_on_total_excl: discExcl,
          disc_pct: Number(r.disc_pct) || 0,
        });
      }
    }
  }

  const staff = Array.from(staffMap.values()).map(st => {
    const kpiTarget = Math.round(kpiMap.get(st.name) || 0);
    totalKpiTarget += kpiTarget;
    return {
      ...st,
      net_sales_incl: Math.round(st.net_sales_incl),
      net_sales_excl: Math.round(st.net_sales_excl),
      revenue_share_pct: totalRevExcl > 0 ? Number(((st.net_sales_excl / totalRevExcl) * 100).toFixed(1)) : 0,
      slips_share_pct: totalSlips > 0 ? Number(((st.sales_slips / totalSlips) * 100).toFixed(1)) : 0,
      aov_excl: st.sales_slips > 0 ? Math.round(st.net_sales_excl / st.sales_slips) : 0,
      upt: st.sales_slips > 0 ? Number((st.items / st.sales_slips).toFixed(2)) : 0,
      kpi_target_excl: kpiTarget,
      kpi_achievement_pct: kpiTarget > 0 ? Number(((st.net_sales_excl / kpiTarget) * 100).toFixed(1)) : null,
      discount_rate_pct: st.net_sales_excl > 0 ? Number(((st.total_discount_excl / st.net_sales_excl) * 100).toFixed(2)) : 0,
      discount_count: st.discount_slips.length,
    };
  }).sort((a, b) => b.net_sales_excl - a.net_sales_excl);

  const payload = {
    month: activeMonth,
    store: storeFilter,
    available_months: availableMonths,
    totals: {
      staff_count: staff.length,
      sales_slips: totalSlips,
      net_sales_excl: Math.round(totalRevExcl),
      net_sales_incl: Math.round(totalRevIncl),
      total_discount_excl: Math.round(totalDiscountExcl),
      overall_discount_rate_pct: totalRevExcl > 0 ? Number(((totalDiscountExcl / totalRevExcl) * 100).toFixed(2)) : 0,
      total_kpi_target_excl: Math.round(totalKpiTarget),
      overall_kpi_pct: totalKpiTarget > 0 ? Number(((totalRevExcl / totalKpiTarget) * 100).toFixed(1)) : null,
    },
    staff,
  };
  setServerCache(cacheKey, payload, 300000);
  if (!reqMonth && activeMonth) setServerCache(`sales:staff_perf:${activeMonth}:${storeFilter}`, payload, 300000);
  res.json(payload);
}));

// Staff drill-down: all orders + revenue breakdown by Category & Traffic/Manufacture for 1 or multiple staff
salesRouter.get('/api/sales/staff-performance/details', requirePerm('sales', 'view'), wrap(async (req, res) => {
  const reqMonth = String(req.query.month || '').trim();
  const storeFilter = String(req.query.store || 'ALL').trim().toUpperCase();
  const staffParam = String(req.query.staff || '').trim();
  const staffList = staffParam ? staffParam.split('||').map(s => s.trim()).filter(Boolean) : [];

  const [allLeanReceipts, products, slipExclMap] = await Promise.all([
    loadPosReceiptsLean(),
    dbAll(`SELECT barcode, name_vn, name_en, category, product_type, supplier_code, supplier_name, retail_price FROM products`),
    loadPosSlipNetExclMap(),
  ]);
  const allReceipts = [];
  for (let i = allLeanReceipts.length - 1; i >= 0; i--) {
    const r = allLeanReceipts[i];
    if (r.div_type !== 'Sales' && r.div_type !== 'Return') continue;
    if (reqMonth && reqMonth !== 'ALL' && r.sales_month !== reqMonth) continue;
    if (storeFilter !== 'ALL' && String(r.store_code || '3001') !== storeFilter) continue;
    allReceipts.push(r);
  }

  const staffSet = new Set(staffList);
  const matchedReceipts = staffSet.size > 0
    ? allReceipts.filter(r => staffSet.has(String(r.sales_staff || '').trim() || 'Chưa rõ NV'))
    : allReceipts;

  const slipNos = matchedReceipts.map(r => r.slip_no);
  const [posSlips, metaRows] = slipNos.length > 0
    ? await Promise.all([
        batchQueryByIds(`SELECT slip_no, items_json, items_summary, net_sales_excl_tax FROM pos_slips WHERE slip_no IN`, slipNos),
        batchQueryByIds(`SELECT slip_no, channel, online_platform, sales_care_staff, note FROM order_meta_overrides WHERE slip_no IN`, slipNos),
      ])
    : [[], []];

  const posSlipMap = new Map(posSlips.map(p => [String(p.slip_no).trim(), p]));
  const metaMap = new Map(metaRows.map(m => [String(m.slip_no).trim(), m]));

  // Product lookup maps (barcode + normalized name prefix)
  const normKey = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const prodByBc = new Map();
  const prodByName = [];
  for (const p of products) {
    prodByBc.set(String(p.barcode || '').trim(), p);
    const nv = normKey(p.name_vn);
    const ne = normKey(p.name_en);
    if (nv) prodByName.push({ key: nv, prod: p });
    if (ne && ne !== nv) prodByName.push({ key: ne, prod: p });
  }
  const resolveProd = (bc, rawName) => {
    const cBc = String(bc || '').trim();
    if (cBc && prodByBc.has(cBc)) return prodByBc.get(cBc);
    const nk = normKey(rawName);
    if (!nk || nk.length < 4) return null;
    const hit = prodByName.find(e => e.key === nk || e.key.startsWith(nk) || nk.startsWith(e.key));
    return hit ? hit.prod : null;
  };

  const catAgg = new Map();
  const typeAgg = new Map();
  const addAgg = (map, key, revExcl, qty) => {
    const k = String(key || '').trim() || 'Chưa phân loại';
    const cur = map.get(k) || { name: k, rev_excl: 0, qty: 0 };
    cur.rev_excl += revExcl;
    cur.qty += qty;
    map.set(k, cur);
  };

  const slips = matchedReceipts.map(r => {
    const slipNo = String(r.slip_no).trim();
    const revIncl = Number(r.net_sales_incl) || 0;
    const ps = posSlipMap.get(slipNo);
    const revExcl = calcNetSalesExcl(slipNo, revIncl, slipExclMap);
    const discIncl = Math.abs(Number(r.disc_on_total) || 0);
    const discExcl = Math.round(discIncl / DEFAULT_VAT_RATE);
    const meta = metaMap.get(slipNo);

    // Attribute slip revenue across its SKU items
    let parsedItems = [];
    if (ps?.items_json) {
      try {
        const arr = JSON.parse(ps.items_json);
        if (Array.isArray(arr)) parsedItems = arr;
      } catch { parsedItems = []; }
    }
    if (parsedItems.length === 0 && ps?.items_summary) {
      const parts = String(ps.items_summary).split(/(?<=\(x-?\d+(?:\.\d+)?\)),\s*/);
      for (const part of parts) {
        const m = /^(.*?)\s*\(x(-?\d+(?:\.\d+)?)\)\s*$/i.exec(part.trim());
        if (m) {
          parsedItems.push({ product_name: m[1].trim(), qty: Number(m[2]) || 1, net_sales: 0 });
        }
      }
    }

    if (parsedItems.length > 0 && revExcl !== 0) {
      const weighted = parsedItems.map(it => {
        const prod = resolveProd(it.barcode, it.product_name || it.name);
        const qty = Number(it.qty) || 1;
        const rawAmt = Number(it.net_sales ?? it.net_amt ?? it.amount ?? 0) || (Math.abs(qty) * (Number(prod?.retail_price) || 1));
        const cat = prod?.category || 'Chưa phân loại';
        const resolvedType = resolveBusinessModel(prod?.product_type, prod?.supplier_code, prod?.supplier_name);
        const ptype = resolvedType || 'Chưa phân loại';
        return { cat, ptype, qty, weight: Math.max(0.01, Math.abs(rawAmt)) };
      });
      const sumW = weighted.reduce((s, x) => s + x.weight, 0) || 1;
      for (const w of weighted) {
        const shareRev = (revExcl * w.weight) / sumW;
        addAgg(catAgg, w.cat, shareRev, w.qty);
        addAgg(typeAgg, w.ptype, shareRev, w.qty);
      }
    } else if (revExcl !== 0) {
      addAgg(catAgg, 'Chưa có SKU detail', revExcl, Number(r.items) || 0);
      addAgg(typeAgg, 'Chưa phân loại', revExcl, Number(r.items) || 0);
    }

    return {
      slip_no: slipNo,
      store_code: String(r.store_code || '3001'),
      pos_terminal: r.pos_terminal,
      sales_date: r.sales_date,
      hour: r.hour,
      div_type: r.div_type,
      sales_staff: String(r.sales_staff || '').trim() || 'Chưa rõ NV',
      items: Number(r.items) || 0,
      net_sales_excl: revExcl,
      net_sales_incl: Math.round(revIncl),
      disc_on_total_excl: discExcl,
      disc_pct: revExcl > 0 && discExcl > 0 ? Number(((discExcl / revExcl) * 100).toFixed(2)) : (Number(r.disc_pct) || 0),
      channel: meta?.channel || 'Offline',
      online_platform: meta?.online_platform || '',
      items_summary: ps?.items_summary || '',
    };
  });

  const finalize = (map) => {
    const arr = Array.from(map.values())
      .map(x => ({ name: x.name, rev_excl: Math.round(x.rev_excl), qty: Math.round(x.qty) }))
      .filter(x => x.rev_excl > 0)
      .sort((a, b) => b.rev_excl - a.rev_excl);
    const total = arr.reduce((s, x) => s + x.rev_excl, 0);
    return arr.map(x => ({
      ...x,
      share_pct: total > 0 ? Number(((x.rev_excl / total) * 100).toFixed(1)) : 0,
    }));
  };

  const totalRevExcl = slips.reduce((s, r) => s + r.net_sales_excl, 0);
  const totalDiscExcl = slips.reduce((s, r) => s + r.disc_on_total_excl, 0);

  res.json({
    staff: staffList,
    month: reqMonth || 'ALL',
    store: storeFilter,
    totals: {
      slips: slips.filter(s => s.div_type === 'Sales').length,
      net_sales_excl: Math.round(totalRevExcl),
      total_discount_excl: Math.round(totalDiscExcl),
      discount_rate_pct: totalRevExcl > 0 ? Number(((totalDiscExcl / totalRevExcl) * 100).toFixed(2)) : 0,
    },
    by_category: finalize(catAgg),
    by_product_type: finalize(typeAgg),
    slips,
  });
}));

salesRouter.put('/api/sales/staff-kpi', requirePerm('sales', 'update'), wrap(async (req, res) => {
  const salesMonth = String(req.body?.sales_month || '').trim();
  const staffName = String(req.body?.staff_name || '').trim();
  const kpiTarget = Math.max(0, Math.round(Number(req.body?.kpi_target_excl) || 0));
  const note = String(req.body?.note || '').trim();
  if (!salesMonth || !staffName || salesMonth === 'ALL') {
    return res.status(400).json({ error: 'Vui lòng chọn tháng cụ thể và nhân viên để cập nhật KPI.' });
  }
  await dbRun(`
    INSERT INTO staff_sales_kpis (sales_month, staff_name, kpi_target_excl, note, updated_by, updated_at)
    VALUES (?, ?, ?, ?, ?, datetime('now', '+7 hours'))
    ON CONFLICT(sales_month, staff_name) DO UPDATE SET
      kpi_target_excl = excluded.kpi_target_excl,
      note = excluded.note,
      updated_by = excluded.updated_by,
      updated_at = excluded.updated_at
  `, [salesMonth, staffName, kpiTarget, note, req.user.full_name || req.user.email]);
  clearServerCache();
  await logAudit(req, 'UPDATE_STAFF_KPI', 'STAFF_KPI', `${salesMonth}:${staffName}`, `Cập nhật KPI ${staffName} (${salesMonth}): ${kpiTarget.toLocaleString('vi-VN')} đ`);
  res.json({ ok: true, sales_month: salesMonth, staff_name: staffName, kpi_target_excl: kpiTarget });
}));


// Monthly GP% Claimback Adjustments: GP% = (SALE - COGS - DISCARD/THEFT + CLAIMBACK) / SALE
salesRouter.get('/api/sales/gp-adjustments', requirePerm('sales', 'view'), wrap(async (_req, res) => {
  const rows = await dbAll(`SELECT month_ym, claimback_amt, note, updated_by, updated_at FROM monthly_gp_adjustments ORDER BY month_ym DESC`);
  res.json(rows);
}));

salesRouter.put('/api/sales/gp-adjustments/:ym', requirePerm('sales', 'update'), wrap(async (req, res) => {
  const rawYm = String(req.params.ym || '').trim();
  const ym = /^\d{6}$/.test(rawYm) ? `${rawYm.slice(0, 4)}-${rawYm.slice(4, 6)}` : rawYm;
  if (!/^\d{4}-\d{2}$/.test(ym)) {
    return res.status(400).json({ error: 'Tháng không hợp lệ (định dạng YYYY-MM).' });
  }
  const claimbackAmt = Math.round(Number(req.body?.claimback_amt) || 0);
  const note = String(req.body?.note || '').trim();
  await dbRun(`
    INSERT INTO monthly_gp_adjustments (month_ym, claimback_amt, note, updated_by, updated_at)
    VALUES (?, ?, ?, ?, datetime('now', '+7 hours'))
    ON CONFLICT(month_ym) DO UPDATE SET
      claimback_amt = excluded.claimback_amt,
      note = excluded.note,
      updated_by = excluded.updated_by,
      updated_at = excluded.updated_at
  `, [ym, claimbackAmt, note, req.user.full_name || req.user.email]);
  clearServerCache();
  await logAudit(req, 'UPSERT_GP_CLAIMBACK', 'GP_ADJUSTMENT', ym, `Cập nhật Claimback tháng ${ym}: ${claimbackAmt.toLocaleString('vi-VN')} đ${note ? ` (${note})` : ''}`);
  res.json({ ok: true, month_ym: ym, claimback_amt: claimbackAmt, note });
}));

// Mount modular sub-routers (Customer Insights 5W+1H & Sales Bonus)
salesRouter.use(salesInsightRouter);
salesRouter.use(salesBonusRouter);
