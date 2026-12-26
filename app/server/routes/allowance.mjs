import { Router } from 'express';
import * as XLSX from 'xlsx';
import { dbAll, dbGet, dbRun } from '../db.mjs';
import { requirePerm } from '../auth.mjs';
import { getServerCache, setServerCache } from '../lib/cache.mjs';
import {
  calcDistanceAllowance,
  clearServerCache,
  getVnDateTime,
  getVnIsoDate,
  getVnYearMonth,
  logAudit,
  num,
  parseKtvs,
  wrap,
} from '../lib/helpers.mjs';
import { hasPermission } from '../../shared/permissions.mjs';

export const allowanceRouter = Router();

async function computeAllowance(monthInput, scopeInput = 'completed') {
  const scope = ['completed', 'bm01_only', 'all'].includes(scopeInput) ? scopeInput : 'completed';

  const [monthsRows, bm01Rows, allLocks] = await Promise.all([
    dbAll(`
      SELECT DISTINCT substr(COALESCE(NULLIF(delivery_date,''), order_date), 1, 7) as ym
      FROM orders
      WHERE require_install = 1
        AND status NOT IN ('Cancelled', 'Merged')
        AND (ktv1_name != '' OR ktv2_name != '' OR (ktvs_json IS NOT NULL AND ktvs_json != '' AND ktvs_json != '[]'))
        AND length(COALESCE(NULLIF(delivery_date,''), order_date)) >= 7
      ORDER BY ym DESC
    `),
    dbAll(`
      SELECT id, order_id, invoice_no, doc_no, doc_type, install_mode, status
      FROM handovers
      WHERE status != 'Cancelled'
        AND (doc_type = 'BM-01' OR (doc_type = 'BM-05' AND LOWER(COALESCE(install_mode,'')) LIKE '%benom lắp%'))
    `),
    dbAll('SELECT month_ym, locked_by, locked_at, grand_total, order_count, notes FROM allowance_locks ORDER BY month_ym DESC'),
  ]);
  const available_months = monthsRows.map(r => r.ym).filter(Boolean);
  const currentVnMonth = getVnYearMonth();
  if (!available_months.includes(currentVnMonth)) {
    available_months.unshift(currentVnMonth);
  }

  let effectiveMonth = monthInput;
  if (monthInput === 'LATEST') {
    effectiveMonth = available_months[0] || currentVnMonth;
  } else if (monthInput === 'ALL') {
    effectiveMonth = '';
  }

  const orders = await dbAll(`
    SELECT * FROM orders
    WHERE require_install = 1
      AND status NOT IN ('Cancelled', 'Merged')
      AND (ktv1_name != '' OR ktv2_name != '' OR (ktvs_json IS NOT NULL AND ktvs_json != '' AND ktvs_json != '[]'))
      AND (? = '' OR COALESCE(NULLIF(delivery_date,''), order_date) LIKE ?)
    ORDER BY COALESCE(NULLIF(delivery_date,''), order_date) ASC, id ASC
  `, [effectiveMonth, `${effectiveMonth}%`]);

  const bm01ByOrderId = new Map();
  const bm01ByInvoice = new Map();
  const isBetterHandover = (prev, next) => {
    if (!prev) return true;
    const score = (h) => (h.status === 'Completed' ? 4 : 0) + (h.doc_type === 'BM-01' ? 2 : 1);
    return score(next) >= score(prev);
  };
  for (const h of bm01Rows) {
    if (h.order_id && isBetterHandover(bm01ByOrderId.get(h.order_id), h)) {
      bm01ByOrderId.set(h.order_id, h);
    }
    const invKey = String(h.invoice_no || '').trim();
    if (invKey && isBetterHandover(bm01ByInvoice.get(invKey), h)) {
      bm01ByInvoice.set(invKey, h);
    }
  }

  let excludedPendingCount = 0;
  let unverifiedBm01Count = 0;
  const eligibleOrders = [];

  for (const o of orders) {
    if (o.status === 'Cancelled') continue;
    const invKey = String(o.invoice_no || '').trim();
    let bm01 = bm01ByOrderId.get(o.id) || (invKey ? bm01ByInvoice.get(invKey) : null) || null;
    if (!bm01 && o.merged_invoices) {
      for (const mInv of String(o.merged_invoices).split(',').map(s => s.trim()).filter(Boolean)) {
        if (bm01ByInvoice.has(mInv)) {
          bm01 = bm01ByInvoice.get(mInv);
          break;
        }
      }
    }
    const hasCompletedBm01 = bm01?.status === 'Completed';
    const isHistoricalInstallDone = /đã lắp|nghiệm thu/i.test(o.install_status || '');
    const isPendingOrder = ['New', 'In Transit'].includes(o.status) || /chờ lắp/i.test(o.install_status || '');
    const isVerified = hasCompletedBm01 || isHistoricalInstallDone;
    const isCompletedEligible = hasCompletedBm01 || isHistoricalInstallDone || !isPendingOrder;

    if (!isCompletedEligible) excludedPendingCount++;

    const include =
      scope === 'all' ? true :
      scope === 'bm01_only' ? isVerified :
      isCompletedEligible;

    if (!include) continue;
    if (!isVerified) unverifiedBm01Count++;

    eligibleOrders.push({
      order: o,
      bm01_id: bm01?.id || null,
      bm01_doc_no: bm01?.doc_no || '',
      bm01_status: hasCompletedBm01
        ? (bm01?.doc_type === 'BM-05' ? 'Đã ký BM-05 (Lắp đặt)' : 'Đã ký BM-01')
        : isHistoricalInstallDone
          ? 'Đã nghiệm thu (Lịch sử)'
          : bm01
            ? `${bm01.doc_type || 'BM-01'} ${bm01.status}`
            : 'Chưa có BM-01',
      is_verified_bm01: isVerified,
    });
  }

  const lockedMonthSet = new Set(allLocks.map(l => l.month_ym));
  const itemMap = new Map();
  if (eligibleOrders.length > 0) {
    const ids = eligibleOrders.map(e => e.order.id);
    for (let i = 0; i < ids.length; i += 200) {
      const slice = ids.slice(i, i + 200);
      const ph = slice.map(() => '?').join(',');
      const batchItems = await dbAll(
        `SELECT oi.*, p.p_handling AS live_p_handling, p.p_installation AS live_p_installation
         FROM order_items oi
         LEFT JOIN products p ON p.barcode = oi.barcode
         WHERE oi.order_id IN (${ph})
         ORDER BY oi.id ASC`,
        slice
      );
      for (const it of batchItems) {
        const arr = itemMap.get(it.order_id) || [];
        arr.push(it);
        itemMap.set(it.order_id, arr);
      }
    }
  }

  const lines = [];
  const ktvTotals = new Map();

  for (const entry of eligibleOrders) {
    const o = entry.order;
    const ktvs = parseKtvs(o);
    if (ktvs.length === 0) continue;
    const items = itemMap.get(o.id) || [];
    const kFloor = o.is_stairs ? 1.2 : 1.0;
    const pDistOrder = calcDistanceAllowance(o.distance_km);
    const dateStr = o.delivery_date || o.order_date;
    const orderYm = String(dateStr || '').slice(0, 7);
    const isOrderLocked = lockedMonthSet.has(orderYm);

    items.forEach((it, idx) => {
      const unitHand = !isOrderLocked && it.live_p_handling !== null && it.live_p_handling !== undefined
        ? Number(it.live_p_handling)
        : (Number(it.p_handling_unit) || 0);
      const unitInst = !isOrderLocked && it.live_p_installation !== null && it.live_p_installation !== undefined
        ? Number(it.live_p_installation)
        : (Number(it.p_installation_unit) || 0);
      const pHandling = unitHand * (it.qty || 1);
      const pInstall = unitInst * (it.qty || 1);
      const pDistLine = idx === 0 ? pDistOrder : 0;
      const totalLine = Math.round(pHandling * kFloor + pInstall + pDistLine);
      const sharePerKtv = totalLine / ktvs.length;

      lines.push({
        order_id: o.id, date: dateStr, invoice_no: o.invoice_no, customer_name: o.customer_name,
        order_status: o.status, bm01_id: entry.bm01_id, bm01_doc_no: entry.bm01_doc_no, bm01_status: entry.bm01_status,
        is_verified_bm01: entry.is_verified_bm01,
        barcode: it.barcode, product_name: it.product_name, qty: it.qty, distance_km: o.distance_km,
        is_stairs: o.is_stairs, k_floor: kFloor,
        ktv_count: ktvs.length,
        ktvs: ktvs.map(k => ({ ...k, pay: Math.round(sharePerKtv) })),
        ktv1: ktvs[0]?.name || '',
        ktv2: ktvs[1]?.name || '',
        p_handling: pHandling, p_installation: pInstall, p_distance: pDistLine,
        total: totalLine,
        share_per_ktv: Math.round(sharePerKtv),
        pay_ktv1: ktvs[0] ? Math.round(sharePerKtv) : 0,
        pay_ktv2: ktvs[1] ? Math.round(sharePerKtv) : 0,
      });

      for (const k of ktvs) {
        const key = k.name || k.code;
        const c = ktvTotals.get(key) || { code: k.code, name: k.name || k.code, orders: new Set(), total: 0 };
        if (k.code && !c.code) c.code = k.code;
        c.orders.add(o.invoice_no);
        c.total += sharePerKtv;
        ktvTotals.set(key, c);
      }
    });
  }

  const summary = Array.from(ktvTotals.values())
    .map(x => ({ ktv_code: x.code, ktv_name: x.name, order_count: x.orders.size, total_allowance: Math.round(x.total) }))
    .sort((a, b) => b.total_allowance - a.total_allowance);

  const lockInfo = effectiveMonth ? (allLocks.find(l => l.month_ym === effectiveMonth) || null) : null;

  // Cut-off mùng 02 tháng kế tiếp & danh sách đơn hoàn tất còn thiếu BM-01 đã ký
  const missingBm01Map = new Map();
  for (const l of lines) {
    if (l.is_verified_bm01) continue;
    const prev = missingBm01Map.get(l.order_id) || {
      order_id: l.order_id,
      invoice_no: l.invoice_no,
      customer_name: l.customer_name,
      delivery_date: l.date,
      bm01_id: l.bm01_id,
      bm01_doc_no: l.bm01_doc_no,
      bm01_status: l.bm01_status,
      ktvs: (l.ktvs || []).map(k => k.name || k.code).filter(Boolean),
      allowance_vnd: 0,
    };
    prev.allowance_vnd += num(l.total);
    missingBm01Map.set(l.order_id, prev);
  }
  const missingBm01Orders = Array.from(missingBm01Map.values()).sort((a, b) =>
    String(a.delivery_date || '').localeCompare(String(b.delivery_date || ''))
  );

  let cutoffAlert = null;
  if (effectiveMonth && /^\d{4}-\d{2}$/.test(effectiveMonth)) {
    const [yr, mo] = effectiveMonth.split('-').map(Number);
    const nextYr = mo === 12 ? yr + 1 : yr;
    const nextMo = mo === 12 ? 1 : mo + 1;
    const lockDeadline = `${nextYr}-${String(nextMo).padStart(2, '0')}-02`;
    const todayVn = getVnIsoDate();
    const diffDays = Math.round(
      (new Date(`${lockDeadline}T00:00:00Z`).getTime() - new Date(`${todayVn}T00:00:00Z`).getTime()) / 86400000
    );
    cutoffAlert = {
      period_month: effectiveMonth,
      lock_deadline: lockDeadline,
      today_vn: todayVn,
      days_left: diffDays,
      is_locked: Boolean(lockInfo),
      is_overdue: !lockInfo && diffDays < 0,
      is_due_soon: !lockInfo && diffDays >= 0 && diffDays <= 5,
      missing_bm01_count: missingBm01Orders.length,
      missing_bm01_total_vnd: Math.round(missingBm01Orders.reduce((s, x) => s + x.allowance_vnd, 0)),
      missing_bm01_orders: missingBm01Orders,
    };
  }

  return {
    month: effectiveMonth || 'ALL',
    scope,
    available_months,
    lock_info: lockInfo,
    locked_months: allLocks.map(l => l.month_ym),
    excluded_pending_count: excludedPendingCount,
    unverified_bm01_count: unverifiedBm01Count,
    cutoff_alert: cutoffAlert,
    grand_total: summary.reduce((s, x) => s + x.total_allowance, 0),
    summary,
    lines,
  };
}

function normPersonName(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .replace(/\([^)]*\)/g, ' ')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

allowanceRouter.get('/api/allowance', requirePerm('allowance', 'view'), wrap(async (req, res) => {
  const month = (req.query.month ?? 'LATEST').toString().trim();
  const scope = (req.query.scope ?? 'completed').toString().trim();
  const cacheKey = `allowance:${month}:${scope}`;
  let report = getServerCache(cacheKey);
  if (!report) {
    report = setServerCache(cacheKey, await computeAllowance(month, scope), 300000);
  }

  // KTV Self-Only Scope (unless Admin granted extra allowance.update or allowance.export override)
  if (
    req.user.role === 'KTV' &&
    !hasPermission(req.user, 'allowance', 'update') &&
    !hasPermission(req.user, 'allowance', 'export')
  ) {
    const matchedStaff = await dbGet(
      `SELECT emp_code, full_name FROM staff WHERE LOWER(email) = ? OR LOWER(full_name) = ? LIMIT 1`,
      [String(req.user.email || '').toLowerCase(), String(req.user.full_name || '').toLowerCase()]
    );
    const selfCode = String(matchedStaff?.emp_code || '').trim().toUpperCase();
    const selfNorm = normPersonName(matchedStaff?.full_name || req.user.full_name);

    const isSelfKtv = (k) => {
      const codeMatch = selfCode && String(k?.code || k?.ktv_code || '').trim().toUpperCase() === selfCode;
      const kName = normPersonName(k?.name || k?.ktv_name || '');
      const nameMatch = selfNorm && kName && (kName === selfNorm || selfNorm.includes(kName) || kName.includes(selfNorm));
      return Boolean(codeMatch || nameMatch);
    };

    const filteredSummary = (report.summary || []).filter(s => isSelfKtv(s));
    const filteredLines = (report.lines || []).filter(l => (l.ktvs || []).some(k => isSelfKtv(k)));
    return res.json({
      ...report,
      scoped_to_self: true,
      summary: filteredSummary,
      lines: filteredLines,
      grand_total: filteredSummary.reduce((sum, x) => sum + Number(x.total_allowance || 0), 0),
    });
  }

  res.json(report);
}));

allowanceRouter.post('/api/allowance/lock', requirePerm('allowance', 'approve'), wrap(async (req, res) => {
  const monthYm = String(req.body.month || '').trim();
  const scope = String(req.body.scope || 'completed').trim();
  const notes = String(req.body.notes || '').trim();
  if (!/^\d{4}-\d{2}$/.test(monthYm)) {
    return res.status(400).json({ error: 'Vui lòng chọn 1 tháng cụ thể (YYYY-MM) để chốt & khóa kỳ.' });
  }
  const existing = await dbGet('SELECT * FROM allowance_locks WHERE month_ym = ?', [monthYm]);
  if (existing) {
    return res.status(409).json({ error: `Kỳ ${monthYm} đã được khóa trước đó bởi ${existing.locked_by}.` });
  }
  const report = await computeAllowance(monthYm, scope);
  const uniqueOrders = new Set(report.lines.map(l => l.invoice_no)).size;
  const lockedAt = getVnDateTime();
  await dbRun(
    `INSERT INTO allowance_locks (month_ym, locked_by, locked_at, grand_total, order_count, snapshot_json, notes) VALUES (?,?,?,?,?,?,?)`,
    [monthYm, req.user.full_name, lockedAt, report.grand_total, uniqueOrders, JSON.stringify({ scope, summary: report.summary }), notes]
  );
  await logAudit(req, 'LOCK_ALLOWANCE_PERIOD', 'ALLOWANCE', monthYm, `Chốt & khóa kỳ phụ cấp ${monthYm}: ${report.grand_total.toLocaleString('vi-VN')}đ (${uniqueOrders} đơn)`, null, {
    month_ym: monthYm, grand_total: report.grand_total, order_count: uniqueOrders, notes
  });
  res.json({ ok: true, month_ym: monthYm, locked_by: req.user.full_name, locked_at: lockedAt, grand_total: report.grand_total });
}));

allowanceRouter.delete('/api/allowance/lock/:monthYm', requirePerm('allowance', 'approve'), wrap(async (req, res) => {
  const monthYm = String(req.params.monthYm || '').trim();
  const reason = String(req.body?.reason || req.query?.reason || 'Admin mở khóa điều chỉnh').trim();
  const existing = await dbGet('SELECT * FROM allowance_locks WHERE month_ym = ?', [monthYm]);
  if (!existing) return res.status(404).json({ error: `Kỳ ${monthYm} chưa bị khóa.` });
  await dbRun('DELETE FROM allowance_locks WHERE month_ym = ?', [monthYm]);
  await logAudit(req, 'UNLOCK_ALLOWANCE_PERIOD', 'ALLOWANCE', monthYm, `Mở khóa kỳ phụ cấp ${monthYm} — Lý do: ${reason}`, {
    locked_by: existing.locked_by, locked_at: existing.locked_at, grand_total: existing.grand_total
  }, { unlocked: true, reason });
  res.json({ ok: true });
}));

allowanceRouter.get('/api/allowance/export', requirePerm('allowance', 'export'), wrap(async (req, res) => {
  const month = (req.query.month ?? 'LATEST').toString().trim();
  const scope = (req.query.scope ?? 'completed').toString().trim();
  const data = await computeAllowance(month, scope);
  const wb = XLSX.utils.book_new();
  const wsSum = XLSX.utils.json_to_sheet(data.summary.map(s => ({
    'Mã NV (ID)': s.ktv_code || '',
    'Kỹ Thuật Viên': s.ktv_name,
    'Số đơn hàng': s.order_count,
    'Tổng Phụ Cấp (VND)': s.total_allowance,
  })));
  const wsDet = XLSX.utils.json_to_sheet(data.lines.map(l => ({
    'Ngày': l.date, 'Mã hóa đơn': l.invoice_no, 'Khách hàng': l.customer_name,
    'Trạng thái ĐH': l.order_status, 'Mã BM-01': l.bm01_doc_no || '', 'Đối soát BM-01': l.bm01_status,
    'Barcode': l.barcode, 'Sản phẩm': l.product_name, 'SL': l.qty, 'Km': l.distance_km,
    'K_Floor': l.k_floor, 'P_Handling': l.p_handling, 'P_Installation': l.p_installation,
    'P_Distance': l.p_distance, 'Tổng Dòng': l.total,
    'Số KTV': l.ktv_count,
    'Thù lao mỗi KTV': l.share_per_ktv,
    'Danh sách KTV (ID - Tên)': (l.ktvs || []).map(k => k.code ? `${k.code} - ${k.name}` : k.name).join('; '),
  })));
  XLSX.utils.book_append_sheet(wb, wsSum, 'Tong_Hop_KTV');
  XLSX.utils.book_append_sheet(wb, wsDet, 'Chi_Tiet_Phu_Cap');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  res.setHeader('Content-Disposition', `attachment; filename="Benom_Phu_Cap_KTV_${data.month || 'ALL'}.xlsx"`);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.send(buf);
}));

allowanceRouter.get('/api/allowance/rates', requirePerm('allowance', 'view'), wrap(async (req, res) => {
  const q = String(req.query.q || '').trim();
  const category = String(req.query.category || '').trim();
  const installLevel = String(req.query.install_level || '').trim();
  const onlyInstall = req.query.only_install === '1';
  const limit = Math.max(1, Math.min(300, Number(req.query.limit) || 100));
  const offset = Math.max(0, Number(req.query.offset) || 0);

  let where = ` WHERE item_type = 'PRODUCT'`;
  const params = [];
  if (category) {
    where += ` AND category = ?`;
    params.push(category);
  }
  if (installLevel) {
    where += ` AND install_level = ?`;
    params.push(installLevel);
  }
  if (onlyInstall) {
    where += ` AND p_installation > 0`;
  }

  const [sumRow, allRows, catRows] = await Promise.all([
    dbGet(`SELECT COUNT(*) AS total_skus, SUM(CASE WHEN p_installation > 0 THEN 1 ELSE 0 END) AS with_install, SUM(CASE WHEN net_weight_g >= 25000 THEN 1 ELSE 0 END) AS heavy_25kg FROM products WHERE item_type = 'PRODUCT'`),
    dbAll(
      `SELECT barcode, sku, name_vn, name_en, category, product_family, supplier_name,
              net_weight_g, p_handling, install_level, p_installation, item_type, status
       FROM products ${where}
       ORDER BY CASE WHEN p_installation > 0 THEN 0 ELSE 1 END, p_installation DESC, net_weight_g DESC, name_vn ASC`,
      params
    ),
    dbAll(`SELECT DISTINCT category FROM products WHERE item_type = 'PRODUCT' AND TRIM(category) != '' ORDER BY category ASC`),
  ]);

  let filtered = allRows;
  if (q) {
    const qNorm = normPersonName(q);
    const qLower = q.toLowerCase();
    filtered = allRows.filter(r => {
      const hayRaw = `${r.barcode || ''} ${r.sku || ''} ${r.name_vn || ''} ${r.name_en || ''} ${r.category || ''} ${r.product_family || ''} ${r.supplier_name || ''}`;
      return hayRaw.toLowerCase().includes(qLower) || normPersonName(hayRaw).includes(qNorm);
    });
  }

  const total = filtered.length;
  const rows = filtered.slice(offset, offset + limit);

  res.setHeader('X-Total-Count', String(total));
  res.json({
    items: rows,
    total,
    summary: sumRow || { total_skus: 0, with_install: 0, heavy_25kg: 0 },
    categories: (catRows || []).map(r => r.category),
  });
}));

allowanceRouter.put('/api/allowance/rates/:barcode', requirePerm('allowance', 'update'), wrap(async (req, res) => {
  const { barcode } = req.params;
  const b = req.body || {};
  const before = await dbGet(`SELECT barcode, name_vn, p_handling, install_level, p_installation FROM products WHERE barcode = ?`, [barcode]);
  if (!before) return res.status(404).json({ error: 'Không tìm thấy SKU.' });

  const pHandling = b.p_handling !== undefined ? Math.max(0, num(b.p_handling)) : (Number(before.p_handling) || 0);
  const pInstallation = b.p_installation !== undefined ? Math.max(0, num(b.p_installation)) : (Number(before.p_installation) || 0);
  const installLevel = b.install_level !== undefined ? String(b.install_level || 'No').trim() : (before.install_level || 'No');

  await dbRun(
    `UPDATE products SET p_handling = ?, install_level = ?, p_installation = ? WHERE barcode = ?`,
    [pHandling, installLevel, pInstallation, barcode]
  );

  // Propagate updated rates to all order_items in UNLOCKED allowance periods so Allowance recalculates immediately
  const syncRes = await dbRun(
    `UPDATE order_items
     SET p_handling_unit = ?, p_installation_unit = ?
     WHERE barcode = ?
       AND order_id IN (
         SELECT id FROM orders
         WHERE substr(COALESCE(NULLIF(delivery_date,''), order_date), 1, 7) NOT IN (SELECT month_ym FROM allowance_locks)
       )`,
    [pHandling, pInstallation, barcode]
  );
  const syncedOrderItems = Number(syncRes?.changes || 0);

  clearServerCache();
  await logAudit(req, 'UPDATE_ALLOWANCE_RATE', 'ALLOWANCE', barcode, `Cập nhật định mức KTV SKU ${barcode} (${before.name_vn}) — đồng bộ ${syncedOrderItems} dòng đơn hàng chưa khóa kỳ`, before, {
    p_handling: pHandling, install_level: installLevel, p_installation: pInstallation, synced_order_items: syncedOrderItems,
  });
  res.json({ ok: true, barcode, p_handling: pHandling, install_level: installLevel, p_installation: pInstallation, synced_order_items: syncedOrderItems });
}));
