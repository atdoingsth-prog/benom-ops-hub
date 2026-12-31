import { Router } from 'express';
import { dbAll, dbBatch, dbGet, dbRun } from '../db.mjs';
import { requireAnyPerm, requirePerm } from '../auth.mjs';
import { getServerCache, setServerCache } from '../lib/cache.mjs';
import { calcNetSalesExcl, loadPosReceiptsLean, loadPosSlipNetExclMap } from '../lib/posCache.mjs';
import {
  batchQueryByIds,
  clearServerCache,
  evaluateToanNhatCutoff,
  getLockedAllowanceMonth,
  getVnIsoDate,
  isNoKtvInstallMode,
  logAudit,
  nextHandoverNo,
  nextSlipNo,
  normalizeKtvInput,
  num,
  parseKtvs,
  wrap,
} from '../lib/helpers.mjs';

export const dispatchRouter = Router();

async function hydrateOrderByRow(o) {
  if (!o) return null;
  const inv = String(o.invoice_no || '').trim();
  const [items, handovers, merged_children, warehouse_slips] = await Promise.all([
    dbAll(`SELECT id, order_id, barcode, product_name, unit, qty, net_weight_g, source_warehouse, moving_no, orig_order_id, orig_invoice FROM order_items WHERE order_id = ? ORDER BY id ASC`, [o.id]),
    inv ? dbAll(`SELECT id, doc_no, doc_type, invoice_no, status, csat_rating FROM handovers WHERE invoice_no = ? ORDER BY id DESC`, [inv]) : [],
    dbAll(`SELECT id, invoice_no, customer_name, customer_paid_fee, shipping_fee_3pl, merged_into_order_id FROM orders WHERE merged_into_order_id = ?`, [o.id]),
    inv ? dbAll(`SELECT id, slip_no, slip_type, ref_invoice, status FROM warehouse_slips WHERE ref_invoice = ? ORDER BY id DESC`, [inv]) : [],
  ]);
  const maxWeightG = items.reduce((m, it) => Math.max(m, it.net_weight_g || 0), 0);
  return {
    ...o,
    ktvs: parseKtvs(o),
    items,
    handovers,
    warehouse_slips,
    merged_children,
    requires_two_ktv: maxWeightG >= 25000,
  };
}

export async function mergeOrdersInDb(req, masterOrderId, childOrderIds, sync3pl = true) {
  const masterId = Number(masterOrderId);
  const childIds = Array.from(new Set((childOrderIds || []).map(Number).filter(id => id && id !== masterId)));
  if (!masterId || childIds.length === 0) {
    throw Object.assign(new Error('Vui lòng chọn 1 đơn chính và ít nhất 1 đơn phụ cần gộp!'), { statusCode: 400 });
  }
  const master = await dbGet('SELECT * FROM orders WHERE id = ?', [masterId]);
  if (!master) throw Object.assign(new Error('Không tìm thấy đơn hàng chính'), { statusCode: 404 });
  if (master.status === 'Merged' || master.merged_into_order_id) {
    throw Object.assign(new Error(`Đơn chính ${master.invoice_no} đã được gộp vào đơn khác — vui lòng chọn đơn gốc!`), { statusCode: 400 });
  }

  const children = await batchQueryByIds('SELECT * FROM orders WHERE id IN', childIds);
  if (children.length === 0) throw Object.assign(new Error('Không tìm thấy đơn phụ cần gộp'), { statusCode: 404 });

  const allAffected = [master, ...children];
  for (const o of allAffected) {
    if (o.require_install) {
      const locked = await getLockedAllowanceMonth(o.delivery_date || o.order_date);
      if (locked) {
        throw Object.assign(new Error(`Kỳ phụ cấp ${locked.month_ym} đã KHÓA — không thể gộp đơn ${o.invoice_no}.`), { statusCode: 423 });
      }
    }
  }

  const existingMerged = String(master.merged_invoices || '').split(',').map(s => s.trim()).filter(Boolean);
  const mergedSet = new Set(existingMerged);
  const movingSet = new Set(String(master.moving_no || '').split(',').map(s => s.trim()).filter(Boolean));

  let addCustFee = 0;
  let addFee3pl = 0;
  let nextReqInstall = master.require_install ? 1 : 0;

  for (const ch of children) {
    if (ch.status === 'Merged' || ch.merged_into_order_id) continue;
    mergedSet.add(ch.invoice_no);
    for (const mInv of String(ch.merged_invoices || '').split(',').map(s => s.trim()).filter(Boolean)) {
      mergedSet.add(mInv);
    }
    for (const mv of String(ch.moving_no || '').split(',').map(s => s.trim()).filter(Boolean)) {
      movingSet.add(mv);
    }
    addCustFee += num(ch.customer_paid_fee);
    addFee3pl += num(ch.shipping_fee_3pl);
    if (ch.require_install) nextReqInstall = 1;

    await dbRun(
      `UPDATE order_items SET order_id = ?, orig_order_id = COALESCE(orig_order_id, ?), orig_invoice = CASE WHEN orig_invoice = '' THEN ? ELSE orig_invoice END WHERE order_id = ?`,
      [masterId, ch.id, ch.invoice_no, ch.id]
    );
    await dbRun(
      `UPDATE orders SET merged_into_order_id = ?, status = 'Merged' WHERE id = ?`,
      [masterId, ch.id]
    );
    if (sync3pl && master.invoice_no && ch.invoice_no && master.invoice_no !== ch.invoice_no) {
      await dbRun(
        `UPDATE delivery_tracking SET merged_into = ?, updated_at = datetime('now', '+7 hours') WHERE slip_no = ?`,
        [master.invoice_no, ch.invoice_no]
      );
    }
  }

  const allMasterItems = await dbAll('SELECT source_warehouse FROM order_items WHERE order_id = ?', [masterId]);
  const whSet = new Set(allMasterItems.map(it => (it.source_warehouse || '').trim()).filter(Boolean));
  const nextWh = whSet.size > 0 ? Array.from(whSet).join(' + ') : (master.source_warehouse || '9005');
  const nextCustFee = num(master.customer_paid_fee) + addCustFee;
  const nextFee3pl = num(master.shipping_fee_3pl) > 0 ? num(master.shipping_fee_3pl) : addFee3pl;
  const mergedInvStr = Array.from(mergedSet).join(', ');
  const movingStr = Array.from(movingSet).join(', ');
  const mergeTag = `[Gộp từ: ${children.map(c => c.invoice_no).join(', ')}]`;
  const nextNotes = [master.notes, !String(master.notes || '').includes(mergeTag) ? mergeTag : ''].filter(Boolean).join(' | ');

  await dbRun(`
    UPDATE orders SET
      merged_invoices = ?,
      source_warehouse = ?,
      moving_no = ?,
      customer_paid_fee = ?,
      shipping_fee_3pl = ?,
      require_install = ?,
      notes = ?
    WHERE id = ?
  `, [mergedInvStr, nextWh, movingStr, nextCustFee, nextFee3pl, nextReqInstall, nextNotes, masterId]);

  await logAudit(
    req,
    'MERGE_ORDERS',
    'ORDER',
    master.invoice_no,
    `Gộp ${children.length} đơn (${children.map(c => c.invoice_no).join(', ')}) vào ĐH chính ${master.invoice_no} (${master.customer_name})`
  );

  return { ok: true, master_order_id: masterId, master_invoice_no: master.invoice_no, merged_invoices: mergedInvStr, merged_count: children.length };
}

dispatchRouter.get('/api/orders', requirePerm('orders', 'view'), wrap(async (req, res) => {
  const q = (req.query.q || '').trim();
  const status = (req.query.status || '').trim();
  const limit = Math.max(1, Math.min(200, Number(req.query.limit) || 60));
  const offset = Math.max(0, Number(req.query.offset) || 0);

  let where = ` WHERE 1=1`;
  const params = [];
  if (status) {
    where += ` AND status = ?`;
    params.push(status);
  } else {
    where += ` AND status != 'Merged' AND merged_into_order_id IS NULL`;
  }
  if (q) {
    where += ` AND (invoice_no LIKE ? OR merged_invoices LIKE ? OR customer_name LIKE ? OR customer_phone LIKE ? OR tracking_no LIKE ?)`;
    params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
  }
  const [countRow, orders] = await Promise.all([
    dbGet(`SELECT COUNT(*) as c FROM orders${where}`, params),
    dbAll(`SELECT * FROM orders${where} ORDER BY order_date DESC, id DESC LIMIT ? OFFSET ?`, [...params, limit, offset]),
  ]);
  res.setHeader('X-Total-Count', String(countRow?.c || orders.length));

  const orderIds = orders.map(o => o.id);
  const invoiceNos = Array.from(new Set(orders.map(o => o.invoice_no).filter(Boolean)));

  const [allItems, allHos, mergedChildren, allSlips, allWarranties] = await Promise.all([
    batchQueryByIds(`SELECT id, order_id, barcode, product_name, unit, qty, net_weight_g, source_warehouse, moving_no, orig_order_id, orig_invoice FROM order_items WHERE order_id IN`, orderIds),
    batchQueryByIds(`SELECT id, doc_no, doc_type, invoice_no, status, csat_rating FROM handovers WHERE invoice_no IN`, invoiceNos),
    batchQueryByIds(`SELECT id, invoice_no, customer_name, customer_paid_fee, shipping_fee_3pl, merged_into_order_id FROM orders WHERE merged_into_order_id IN`, orderIds),
    batchQueryByIds(`SELECT id, slip_no, slip_type, ref_invoice, status FROM warehouse_slips WHERE ref_invoice IN`, invoiceNos),
    batchQueryByIds(`SELECT id, ticket_no, invoice_no, barcode, product_name, service_level, status, is_in_warranty, fee_service, fee_parts, fee_ship, resolved_at, bm03_no, bm04_no FROM warranty_tickets WHERE invoice_no IN`, invoiceNos),
  ]);

  const itemMap = new Map();
  for (const it of allItems) {
    const arr = itemMap.get(it.order_id) || [];
    arr.push(it);
    itemMap.set(it.order_id, arr);
  }
  const hoMap = new Map();
  for (const h of allHos) {
    const arr = hoMap.get(h.invoice_no) || [];
    arr.push(h);
    hoMap.set(h.invoice_no, arr);
  }
  const mergedMap = new Map();
  for (const mc of mergedChildren) {
    const arr = mergedMap.get(mc.merged_into_order_id) || [];
    arr.push(mc);
    mergedMap.set(mc.merged_into_order_id, arr);
  }
  const slipMap = new Map();
  for (const ws of allSlips) {
    const arr = slipMap.get(ws.ref_invoice) || [];
    arr.push(ws);
    slipMap.set(ws.ref_invoice, arr);
  }
  const warrantyMap = new Map();
  for (const wt of allWarranties) {
    const arr = warrantyMap.get(wt.invoice_no) || [];
    arr.push(wt);
    warrantyMap.set(wt.invoice_no, arr);
  }

  const result = orders.map(o => {
    const items = itemMap.get(o.id) || [];
    const maxWeightG = items.reduce((m, it) => Math.max(m, it.net_weight_g || 0), 0);
    return {
      ...o,
      ktvs: parseKtvs(o),
      items,
      warranties: warrantyMap.get(o.invoice_no) || [],
      handovers: hoMap.get(o.invoice_no) || [],
      warehouse_slips: slipMap.get(o.invoice_no) || [],
      merged_children: mergedMap.get(o.id) || [],
      requires_two_ktv: maxWeightG >= 25000,
    };
  });
  res.json(result);
}));

// Static paths MUST stay before /:id (CS-005)
dispatchRouter.get('/api/orders/otif-summary', requirePerm('orders', 'view'), wrap(async (_req, res) => {
  const cached = getServerCache('orders:otif_summary');
  if (cached) return res.json(cached);

  const today = getVnIsoDate();
  const currentMonth = today.slice(0, 7);
  const next7Date = new Date(new Date(`${today}T00:00:00Z`).getTime() + 7 * 86400000).toISOString().slice(0, 10);
  const tomorrow = new Date(new Date(`${today}T00:00:00Z`).getTime() + 86400000).toISOString().slice(0, 10);

  const [rows, activeStaff] = await Promise.all([
    dbAll(`
      SELECT id, invoice_no, customer_name, order_date, delivery_date, promised_date, completed_at,
             status, require_install, carrier, ktv1_name, ktv1_code, ktv2_name, ktv2_code, ktvs_json
      FROM orders
      WHERE status NOT IN ('Cancelled', 'Merged') AND merged_into_order_id IS NULL
      ORDER BY COALESCE(NULLIF(promised_date,''), NULLIF(delivery_date,''), order_date) DESC
      LIMIT 1500
    `),
    dbAll(`SELECT emp_code, full_name FROM staff WHERE active = 1 ORDER BY full_name ASC`),
  ]);

  let evalTotal = 0;
  let onTimeCount = 0;
  let lateCount = 0;
  let monthEval = 0;
  let monthOnTime = 0;
  const overdueOrders = [];
  const dueSoonOrders = [];
  const ktvLoadMap = new Map();
  for (const s of activeStaff) {
    ktvLoadMap.set(s.full_name, { code: s.emp_code || '', name: s.full_name, today_jobs: 0, next7_jobs: 0, overdue_jobs: 0 });
  }

  for (const o of rows) {
    const promised = String(o.promised_date || o.delivery_date || '').trim();
    const completed = String(o.completed_at || (o.status === 'Done' ? (o.delivery_date || o.order_date) : '')).trim().slice(0, 10);
    const isDone = o.status === 'Done';
    const ktvs = parseKtvs(o);

    if (isDone && promised && completed) {
      evalTotal += 1;
      const isOnTime = completed <= promised;
      if (isOnTime) onTimeCount += 1;
      else lateCount += 1;
      if (promised.slice(0, 7) === currentMonth || completed.slice(0, 7) === currentMonth) {
        monthEval += 1;
        if (isOnTime) monthOnTime += 1;
      }
    } else if (!isDone && promised) {
      if (promised < today) {
        overdueOrders.push({
          id: o.id,
          invoice_no: o.invoice_no,
          customer_name: o.customer_name,
          promised_date: promised,
          status: o.status,
          carrier: o.carrier,
          ktvs: ktvs.map(k => k.name).filter(Boolean),
          days_late: Math.round((new Date(`${today}T00:00:00Z`).getTime() - new Date(`${promised}T00:00:00Z`).getTime()) / 86400000),
        });
      } else if (promised <= tomorrow) {
        dueSoonOrders.push({
          id: o.id,
          invoice_no: o.invoice_no,
          customer_name: o.customer_name,
          promised_date: promised,
          status: o.status,
          carrier: o.carrier,
          ktvs: ktvs.map(k => k.name).filter(Boolean),
          is_today: promised === today,
        });
      }
      // KTV workload balancing (upcoming 7 days + overdue active install jobs)
      if (o.require_install && ktvs.length > 0 && promised <= next7Date) {
        for (const k of ktvs) {
          const name = k.name || k.code;
          if (!name) continue;
          const entry = ktvLoadMap.get(name) || { code: k.code || '', name, today_jobs: 0, next7_jobs: 0, overdue_jobs: 0 };
          if (promised < today) entry.overdue_jobs += 1;
          else if (promised === today) {
            entry.today_jobs += 1;
            entry.next7_jobs += 1;
          } else {
            entry.next7_jobs += 1;
          }
          ktvLoadMap.set(name, entry);
        }
      }
    }
  }

  const ktv_workload = Array.from(ktvLoadMap.values())
    .filter(k => k.next7_jobs > 0 || k.overdue_jobs > 0 || activeStaff.length <= 12)
    .sort((a, b) => (b.overdue_jobs + b.next7_jobs) - (a.overdue_jobs + a.next7_jobs) || a.name.localeCompare(b.name));

  const payload = {
    today_vn: today,
    current_month: currentMonth,
    otif_pct: evalTotal > 0 ? Number(((onTimeCount / evalTotal) * 100).toFixed(1)) : 100,
    month_otif_pct: monthEval > 0 ? Number(((monthOnTime / monthEval) * 100).toFixed(1)) : 100,
    evaluated_total: evalTotal,
    on_time_count: onTimeCount,
    late_count: lateCount,
    month_evaluated: monthEval,
    month_on_time: monthOnTime,
    overdue_count: overdueOrders.length,
    due_soon_count: dueSoonOrders.length,
    overdue_orders: overdueOrders.slice(0, 20),
    due_soon_orders: dueSoonOrders.slice(0, 20),
    ktv_workload,
  };
  res.json(setServerCache('orders:otif_summary', payload, 60000));
}));

dispatchRouter.get('/api/orders/by-invoice/:invoiceNo', requirePerm('orders', 'view'), wrap(async (req, res) => {
  const inv = String(req.params.invoiceNo || '').trim();
  if (!inv) return res.status(400).json({ error: 'Thiếu mã hóa đơn' });
  let row = await dbGet(
    `SELECT * FROM orders WHERE invoice_no = ? ORDER BY CASE WHEN status IN ('Cancelled','Merged') THEN 1 ELSE 0 END, id DESC LIMIT 1`,
    [inv]
  );
  if (!row) {
    row = await dbGet(
      `SELECT * FROM orders WHERE merged_invoices LIKE ? ORDER BY CASE WHEN status IN ('Cancelled','Merged') THEN 1 ELSE 0 END, id DESC LIMIT 1`,
      [`%${inv}%`]
    );
  }
  if (!row) return res.status(404).json({ error: `Không tìm thấy đơn hàng ${inv} bên Điều phối` });
  res.json(await hydrateOrderByRow(row));
}));

dispatchRouter.post('/api/orders/merge', requirePerm('orders', 'update'), wrap(async (req, res) => {
  const { master_order_id, child_order_ids, sync_3pl = true } = req.body || {};
  try {
    const out = await mergeOrdersInDb(req, master_order_id, child_order_ids, sync_3pl);
    clearServerCache({ keepRawAnalytics: true });
    res.json(out);
  } catch (err) {
    res.status(err.statusCode || 400).json({ error: err.message });
  }
}));

// ─── ALL TRANSACTION ORDERS (static path MUST stay before /:id — CS-005) ───
dispatchRouter.get('/api/orders/all-transactions', requireAnyPerm(['orders', 'view'], ['sales', 'view']), wrap(async (req, res) => {
  const orderKind = String(req.query.order_kind || 'ALL').trim().toUpperCase(); // ALL | DELIVERY | NON_DELIVERY
  const channelFilter = String(req.query.channel || 'ALL').trim(); // ALL | Online | Offline
  const platformFilter = String(req.query.platform || 'ALL').trim();
  const storeFilter = String(req.query.store || 'ALL').trim().toUpperCase();
  const reqMonth = String(req.query.month || '').trim();
  const q = String(req.query.q || '').trim().toLowerCase();
  const limit = Math.min(200, Math.max(20, Number(req.query.limit) || 60));
  const offset = Math.max(0, Number(req.query.offset) || 0);

  const resCacheKey = !q
    ? `orders:all_tx:${orderKind}:${channelFilter}:${platformFilter}:${storeFilter}:${reqMonth || 'LATEST'}:${limit}:${offset}`
    : '';
  if (resCacheKey) {
    const hit = getServerCache(resCacheKey);
    if (hit) return res.json(hit);
  }

  let baseLookups = getServerCache('orders:all_tx:base_lookups');
  if (!baseLookups) {
    const [allReceipts, channelRows, staffRows, dtRows, ordRows, metaRows] = await Promise.all([
      loadPosReceiptsLean(),
      dbAll(`SELECT name FROM sales_channels ORDER BY sort_order ASC, name ASC`),
      dbAll(`SELECT emp_code, full_name FROM staff WHERE active = 1 ORDER BY full_name ASC`),
      dbAll(`SELECT slip_no, carrier_3pl, fee_3pl, delivery_cust_pay, install_cust_pay, net_sales_excl_tax FROM delivery_tracking`),
      dbAll(`SELECT id, invoice_no, customer_name, status, delivery_date, carrier FROM orders WHERE COALESCE(invoice_no,'') != ''`),
      dbAll(`SELECT slip_no, channel, online_platform, sales_care_staff, order_type_override, note FROM order_meta_overrides`),
    ]);
    const monthSet = new Set();
    const posStaffSet = new Set();
    for (const r of allReceipts) {
      if (r.sales_month) monthSet.add(r.sales_month);
      if (r.sales_staff) posStaffSet.add(r.sales_staff);
    }
    const availableMonths = Array.from(monthSet).sort().reverse();
    const staffOptions = Array.from(new Set([
      ...staffRows.map(s => s.full_name).filter(Boolean),
      ...posStaffSet,
    ])).sort((a, b) => a.localeCompare(b));
    baseLookups = setServerCache('orders:all_tx:base_lookups', {
      availableMonths,
      onlinePlatforms: channelRows.map(c => c.name),
      staffOptions,
      dtMap: new Map(dtRows.map(d => [String(d.slip_no).trim(), d])),
      ordMap: new Map(ordRows.map(o => [String(o.invoice_no).trim(), o])),
      metaMap: new Map(metaRows.map(m => [String(m.slip_no).trim(), m])),
    }, 120000);
  }

  const [allReceipts, slipExclMap] = await Promise.all([
    loadPosReceiptsLean(),
    loadPosSlipNetExclMap(),
  ]);
  const { availableMonths, onlinePlatforms, staffOptions, dtMap, ordMap, metaMap } = baseLookups;
  const activeMonth = reqMonth === 'ALL' ? 'ALL' : (availableMonths.includes(reqMonth) ? reqMonth : (availableMonths[0] || ''));

  const receipts = [];
  for (let i = allReceipts.length - 1; i >= 0; i--) {
    const r = allReceipts[i];
    if (r.div_type !== 'Sales' && r.div_type !== 'Return') continue;
    if (activeMonth && activeMonth !== 'ALL' && r.sales_month !== activeMonth) continue;
    if (storeFilter !== 'ALL' && String(r.store_code || '3001') !== storeFilter) continue;
    receipts.push(r);
  }

  let deliveryCount = 0;
  let nonDeliveryCount = 0;
  let onlineCount = 0;
  let offlineCount = 0;
  let totalNetExcl = 0;

  const merged = receipts.map(r => {
    const slipNo = String(r.slip_no).trim();
    const dt = dtMap.get(slipNo);
    const ord = ordMap.get(slipNo);
    const meta = metaMap.get(slipNo);
    const autoIsDelivery = Boolean(dt || ord);
    const rawOverride = String(meta?.order_type_override || '').trim().toUpperCase();
    const orderTypeOverride = rawOverride === 'DELIVERY' || rawOverride === 'NON_DELIVERY' ? rawOverride : '';
    const isDelivery = orderTypeOverride === 'DELIVERY' ? true : orderTypeOverride === 'NON_DELIVERY' ? false : autoIsDelivery;
    const netExcl = calcNetSalesExcl(slipNo, r.net_sales_incl, slipExclMap);
    const channel = meta?.channel || 'Offline';
    const onlinePlatform = channel === 'Online' ? (meta?.online_platform || '') : '';
    const salesCareStaff = meta?.sales_care_staff || r.sales_staff || '';
    const term = String(r.pos_terminal || '').trim();
    const storeCode = String(r.store_code || '3001');

    if (isDelivery) deliveryCount += 1;
    else nonDeliveryCount += 1;
    if (channel === 'Online') onlineCount += 1;
    else offlineCount += 1;
    totalNetExcl += netExcl;

    return {
      slip_no: slipNo,
      store_code: storeCode,
      pos_terminal: term,
      sales_date: r.sales_date,
      sales_month: r.sales_month,
      hour: r.hour,
      div_type: r.div_type,
      items: Number(r.items) || 0,
      net_sales_excl: netExcl,
      net_sales_incl: Math.round(Number(r.net_sales_incl) || 0),
      disc_on_total: Math.abs(Number(r.disc_on_total) || 0),
      pos_cashier: r.sales_staff || '',
      is_delivery: isDelivery,
      auto_is_delivery: autoIsDelivery,
      order_type_override: orderTypeOverride,
      order_id: ord?.id || null,
      order_status: ord?.status || '',
      customer_name: ord?.customer_name || '',
      carrier: ord?.carrier || dt?.carrier_3pl || '',
      channel,
      online_platform: onlinePlatform,
      sales_care_staff: salesCareStaff,
      note: meta?.note || '',
    };
  });

  const filtered = merged.filter(row => {
    if (orderKind === 'DELIVERY' && !row.is_delivery) return false;
    if (orderKind === 'NON_DELIVERY' && row.is_delivery) return false;
    if (channelFilter !== 'ALL' && row.channel !== channelFilter) return false;
    if (channelFilter === 'Online' && platformFilter !== 'ALL' && row.online_platform !== platformFilter) return false;
    if (q) {
      const hay = `${row.slip_no} ${row.customer_name} ${row.pos_cashier} ${row.sales_care_staff} ${row.carrier} ${row.online_platform}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const payload = {
    month: activeMonth,
    available_months: availableMonths,
    online_platforms: onlinePlatforms,
    staff_options: staffOptions,
    summary: {
      total: merged.length,
      delivery_count: deliveryCount,
      non_delivery_count: nonDeliveryCount,
      online_count: onlineCount,
      offline_count: offlineCount,
      total_net_excl: Math.round(totalNetExcl),
      filtered_count: filtered.length,
      filtered_net_excl: Math.round(filtered.reduce((s, r) => s + r.net_sales_excl, 0)),
    },
    rows: filtered.slice(offset, offset + limit),
    total_filtered: filtered.length,
  };
  if (resCacheKey) setServerCache(resCacheKey, payload, 120000);
  res.json(payload);
}));

dispatchRouter.put('/api/orders/meta/:slipNo', requireAnyPerm(['orders', 'update'], ['sales', 'update']), wrap(async (req, res) => {
  const slipNo = String(req.params.slipNo || '').trim();
  if (!slipNo) return res.status(400).json({ error: 'Thiếu số phiếu (slip_no).' });
  const channel = req.body?.channel === 'Online' ? 'Online' : 'Offline';
  const onlinePlatform = channel === 'Online' ? String(req.body?.online_platform || '').trim() : '';
  const salesCareStaff = String(req.body?.sales_care_staff || '').trim();
  const note = String(req.body?.note || '').trim();
  const hasTypeOverride = Object.prototype.hasOwnProperty.call(req.body || {}, 'order_type_override');
  let orderTypeOverride = '';
  if (hasTypeOverride) {
    const rawType = String(req.body?.order_type_override || '').trim().toUpperCase();
    orderTypeOverride = rawType === 'DELIVERY' || rawType === 'NON_DELIVERY' ? rawType : '';
  } else {
    const existingMeta = await dbGet(`SELECT order_type_override FROM order_meta_overrides WHERE slip_no = ?`, [slipNo]);
    orderTypeOverride = String(existingMeta?.order_type_override || '').trim().toUpperCase();
  }

  await dbRun(`
    INSERT INTO order_meta_overrides (slip_no, channel, online_platform, sales_care_staff, order_type_override, note, updated_by, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now', '+7 hours'))
    ON CONFLICT(slip_no) DO UPDATE SET
      channel = excluded.channel,
      online_platform = excluded.online_platform,
      sales_care_staff = excluded.sales_care_staff,
      order_type_override = excluded.order_type_override,
      note = excluded.note,
      updated_by = excluded.updated_by,
      updated_at = excluded.updated_at
  `, [slipNo, channel, onlinePlatform, salesCareStaff, orderTypeOverride, note, req.user.full_name || req.user.email]);

  // 2-way sync: All Transactions (Online/Offline + platform) -> Customer Insight (acquisition_channel)
  const existingCi = await dbGet(`SELECT invoice_no, acquisition_channel FROM customer_insights WHERE invoice_no = ?`, [slipNo]);
  if (existingCi) {
    let syncedInsightCh = '';
    if (channel === 'Online') {
      if (/^instagram$/i.test(onlinePlatform)) syncedInsightCh = 'Instagram';
      else if (/^(meta|facebook)$/i.test(onlinePlatform)) syncedInsightCh = 'Meta';
      else if (/^(website\s*haravan|haravan|website)$/i.test(onlinePlatform)) syncedInsightCh = 'Website Haravan';
      else if (/^zalo\s*oa$/i.test(onlinePlatform)) syncedInsightCh = 'Zalo OA';
      else syncedInsightCh = onlinePlatform || 'Website Haravan';
    } else {
      const curCh = String(existingCi.acquisition_channel || '').trim();
      if (!curCh || curCh === 'Chưa rõ' || !/^(vãng lai store|giới thiệu|b2b)/i.test(curCh)) {
        syncedInsightCh = 'Vãng lai Store';
      }
    }
    if (syncedInsightCh && syncedInsightCh !== existingCi.acquisition_channel) {
      await dbRun(
        `UPDATE customer_insights SET acquisition_channel = ?, updated_at = datetime('now', '+7 hours') WHERE invoice_no = ?`,
        [syncedInsightCh, slipNo]
      );
    }
  }

  clearServerCache();
  await logAudit(
    req,
    'UPDATE_ORDER_META',
    'ORDER_CHANNEL',
    slipNo,
    `Cập nhật đơn ${slipNo}: ${channel}${onlinePlatform ? ` (${onlinePlatform})` : ''}${orderTypeOverride ? ` • Loại đơn: ${orderTypeOverride}` : ''}${salesCareStaff ? ` • NV Sale: ${salesCareStaff}` : ''}`
  );
  res.json({ ok: true, slip_no: slipNo, channel, online_platform: onlinePlatform, sales_care_staff: salesCareStaff, order_type_override: orderTypeOverride });
}));

dispatchRouter.post('/api/orders/channels', requireAnyPerm(['orders', 'update'], ['sales', 'update']), wrap(async (req, res) => {
  const name = String(req.body?.name || '').trim();
  if (!name) return res.status(400).json({ error: 'Vui lòng nhập tên kênh Online.' });
  await dbRun(
    `INSERT OR IGNORE INTO sales_channels (name, sort_order, created_by) VALUES (?, 50, ?)`,
    [name, req.user.full_name || req.user.email]
  );
  clearServerCache();
  const channels = await dbAll(`SELECT name FROM sales_channels ORDER BY sort_order ASC, name ASC`);
  await logAudit(req, 'ADD_ONLINE_CHANNEL', 'ORDER_CHANNEL', name, `Thêm kênh bán Online mới: ${name}`);
  res.json({ ok: true, name, online_platforms: channels.map(c => c.name) });
}));

dispatchRouter.get('/api/orders/:id', requirePerm('orders', 'view'), wrap(async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id) || id <= 0) return res.status(400).json({ error: 'Mã đơn hàng không hợp lệ' });
  const row = await dbGet('SELECT * FROM orders WHERE id = ?', [id]);
  if (!row) return res.status(404).json({ error: 'Không tìm thấy đơn hàng' });
  res.json(await hydrateOrderByRow(row));
}));

dispatchRouter.post('/api/orders', requirePerm('orders', 'create'), wrap(async (req, res) => {
  const b = req.body;
  const items = Array.isArray(b.items) ? b.items : [];
  const reqInstall = b.require_install ? 1 : 0;
  // SOP guardrail: customer self-install (require_install=0) must never carry KTV assignments
  const ktvNorm = reqInstall
    ? normalizeKtvInput(b)
    : { list: [], json: '[]', ktv1_code: '', ktv1_name: '', ktv2_code: '', ktv2_name: '' };

  const barcodes = Array.from(new Set(items.map(it => String(it.barcode || '').trim()).filter(Boolean)));
  const prodRows = await batchQueryByIds('SELECT * FROM products WHERE barcode IN', barcodes);
  const prodByBarcode = new Map(prodRows.map(p => [p.barcode, p]));

  const requiresTwo = items.some(it => {
    const prod = prodByBarcode.get(String(it.barcode || '').trim());
    return (prod?.net_weight_g || num(it.net_weight_g)) >= 25000;
  });
  if (reqInstall && requiresTwo && ktvNorm.list.length < 2) {
    return res.status(400).json({
      error: 'Quy tắc an toàn Benom: Đơn có sản phẩm ≥ 25 kg bắt buộc phân công tối thiểu 2 KTV!',
    });
  }

  const invoiceNo = String(b.invoice_no || '').trim();
  if (!invoiceNo) {
    return res.status(400).json({ error: 'Vui lòng nhập Mã hóa đơn POS!' });
  }
  if (!b.allow_duplicate) {
    const dupOrder = await dbGet(`SELECT id, customer_name FROM orders WHERE invoice_no = ? AND status != 'Cancelled' LIMIT 1`, [invoiceNo]);
    if (dupOrder) {
      return res.status(409).json({
        error: `Đơn hàng ${invoiceNo} (${dupOrder.customer_name}) đã tồn tại! Vui lòng mở nút Sửa nếu cần cập nhật.`,
      });
    }
  }

  const defaultWh = b.source_warehouse || '9005';
  const distinctWhs = Array.from(new Set(items.map(it => (it.source_warehouse || defaultWh).trim()).filter(Boolean)));
  const summaryWh = distinctWhs.length > 0 ? distinctWhs.join(' + ') : defaultWh;

  const nextStatusCreate = b.status || 'New';
  const promisedDateCreate = String(b.promised_date || b.delivery_date || '').trim();
  const completedAtCreate = String(b.completed_at || (nextStatusCreate === 'Done' ? getVnIsoDate() : '')).trim();
  const isDiffRec = b.is_different_recipient ? 1 : 0;
  const r = await dbRun(`
    INSERT INTO orders (
      invoice_no, order_date, delivery_date, promised_date, completed_at, customer_name, customer_phone, address, region,
      distance_km, carrier, tracking_no, source_warehouse, moving_no, pic_sales, channel,
      shipping_fee_3pl, customer_paid_fee, is_promo_free_ship, require_install, is_stairs,
      ktv1_name, ktv1_code, ktv2_name, ktv2_code, ktvs_json, status, install_status, notes,
      is_different_recipient, recipient_name, recipient_phone, recipient_address, recipient_type, gift_message, hide_price_on_handover
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
  `, [
    invoiceNo, b.order_date || getVnIsoDate(), b.delivery_date || '', promisedDateCreate, completedAtCreate,
    b.customer_name || '', String(b.customer_phone || '').trim(), b.address || '', b.region || 'HCM',
    num(b.distance_km), b.carrier || 'Ahamove', b.tracking_no || '', summaryWh,
    b.moving_no || '', b.pic_sales || '', b.channel || '',
    num(b.shipping_fee_3pl), num(b.customer_paid_fee), b.is_promo_free_ship ? 1 : 0,
    reqInstall, b.is_stairs ? 1 : 0,
    ktvNorm.ktv1_name, ktvNorm.ktv1_code, ktvNorm.ktv2_name, ktvNorm.ktv2_code, ktvNorm.json,
    nextStatusCreate, reqInstall ? 'Chờ lắp đặt' : 'Không yêu cầu', b.notes || '',
    isDiffRec,
    isDiffRec ? String(b.recipient_name || '').trim() : '',
    isDiffRec ? String(b.recipient_phone || '').trim() : '',
    isDiffRec ? String(b.recipient_address || '').trim() : '',
    isDiffRec ? String(b.recipient_type || 'PROXY').trim() : '',
    isDiffRec ? String(b.gift_message || '').trim() : '',
    isDiffRec && b.hide_price_on_handover ? 1 : 0
  ]);
  const oid = r.lastInsertRowid;

  if (items.length > 0) {
    await dbBatch(items.map(it => {
      const p = prodByBarcode.get(String(it.barcode || '').trim());
      return {
        sql: `INSERT INTO order_items (order_id, barcode, product_name, unit, qty, net_weight_g, warranty_months, warranty_policy, p_handling_unit, p_installation_unit, source_warehouse, moving_no) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
        args: [
          oid, it.barcode || '', it.product_name || p?.name_vn || '', it.unit || p?.unit || 'Cái',
          num(it.qty) || 1, p?.net_weight_g || num(it.net_weight_g),
          p?.warranty_months || 0, p?.warranty_policy || 'Không bảo hành',
          p ? p.p_handling : 15000, p ? p.p_installation : 0,
          (it.source_warehouse || defaultWh).trim(),
          String(it.moving_no || b.moving_no || '').trim(),
        ],
      };
    }));
  }

  if (invoiceNo && (b.carrier || num(b.shipping_fee_3pl) > 0)) {
    await dbRun(`
      UPDATE delivery_tracking
      SET carrier_3pl = CASE WHEN carrier_3pl = '' AND ? != '' THEN ? ELSE carrier_3pl END,
          fee_3pl = CASE WHEN fee_3pl = 0 AND ? > 0 THEN ? ELSE fee_3pl END,
          updated_at = datetime('now', '+7 hours')
      WHERE slip_no = ?
    `, [b.carrier || '', b.carrier || '', num(b.shipping_fee_3pl), num(b.shipping_fee_3pl), invoiceNo]);
  }
  clearServerCache({ keepRawAnalytics: true });
  res.json({ id: oid, ok: true });
}));

dispatchRouter.put('/api/orders/:id', requirePerm('orders', 'update'), wrap(async (req, res) => {
  const { id } = req.params;
  const b = req.body;
  const existing = await dbGet('SELECT * FROM orders WHERE id = ?', [id]);
  if (!existing) return res.status(404).json({ error: 'Không tìm thấy đơn hàng' });

  const nextRequireInstall = b.require_install !== undefined ? (b.require_install ? 1 : 0) : existing.require_install;
  const ktvNorm = nextRequireInstall
    ? normalizeKtvInput(b, existing)
    : { list: [], json: '[]', ktv1_code: '', ktv1_name: '', ktv2_code: '', ktv2_name: '' };
  const nextStatus = b.status ?? existing.status;

  const existingPeriodDate = existing.delivery_date || existing.order_date;
  const lockedInfo = existing.require_install ? await getLockedAllowanceMonth(existingPeriodDate) : null;
  if (lockedInfo) {
    const allowanceChanged =
      (b.distance_km !== undefined && num(b.distance_km) !== num(existing.distance_km)) ||
      (b.is_stairs !== undefined && (b.is_stairs ? 1 : 0) !== existing.is_stairs) ||
      (b.require_install !== undefined && nextRequireInstall !== existing.require_install) ||
      (b.delivery_date !== undefined && String(b.delivery_date) !== String(existing.delivery_date || '')) ||
      (ktvNorm.json !== JSON.stringify(parseKtvs(existing)));
    if (allowanceChanged) {
      return res.status(423).json({
        error: `Kỳ phụ cấp ${lockedInfo.month_ym} đã được KHÓA bởi ${lockedInfo.locked_by} (${lockedInfo.locked_at}). Admin cần Mở khóa kỳ trước khi sửa km/thang bộ/KTV/ngày giao.`,
      });
    }
  }

  const hasItemsUpdate = Array.isArray(b.items);
  const prodByBarcode = new Map();
  if (hasItemsUpdate && b.items.length > 0) {
    const bcs = Array.from(new Set(b.items.map(it => String(it.barcode || '').trim()).filter(Boolean)));
    const prodRows = await batchQueryByIds('SELECT * FROM products WHERE barcode IN', bcs);
    for (const p of prodRows) prodByBarcode.set(p.barcode, p);
  }

  if (nextRequireInstall && nextStatus !== 'Cancelled') {
    let maxWeight = 0;
    if (hasItemsUpdate) {
      for (const it of b.items) {
        const prod = prodByBarcode.get(String(it.barcode || '').trim());
        maxWeight = Math.max(maxWeight, prod?.net_weight_g || num(it.net_weight_g));
      }
    } else {
      const wRow = await dbGet('SELECT MAX(net_weight_g) as max_w FROM order_items WHERE order_id = ?', [id]);
      maxWeight = wRow?.max_w || 0;
    }
    if (maxWeight >= 25000 && ktvNorm.list.length < 2) {
      return res.status(400).json({
        error: 'Quy tắc an toàn Benom: Đơn có sản phẩm ≥ 25 kg bắt buộc phân công tối thiểu 2 KTV!',
      });
    }
  }

  const nextCarrier = b.carrier ?? existing.carrier;
  const nextFee3pl = b.shipping_fee_3pl !== undefined ? num(b.shipping_fee_3pl) : existing.shipping_fee_3pl;
  const defaultWh = b.source_warehouse ?? existing.source_warehouse ?? '9005';
  const distinctWhs = hasItemsUpdate
    ? Array.from(new Set(b.items.map(it => (it.source_warehouse || '9005').trim()).filter(Boolean)))
    : [];
  const nextSourceWh = distinctWhs.length > 0 ? distinctWhs.join(' + ') : defaultWh;
  const nextInstallStatus = !nextRequireInstall
    ? 'Không yêu cầu'
    : (b.install_status ?? existing.install_status);

  const nextPromisedDate = b.promised_date !== undefined ? String(b.promised_date || '').trim() : (existing.promised_date || '');
  const nextCompletedAt = b.completed_at !== undefined
    ? String(b.completed_at || '').trim()
    : (nextStatus === 'Done' && !existing.completed_at ? getVnIsoDate() : (existing.completed_at || ''));

  const nextIsDiffRec = b.is_different_recipient !== undefined ? (b.is_different_recipient ? 1 : 0) : (existing.is_different_recipient ? 1 : 0);
  await dbRun(`
    UPDATE orders SET
      invoice_no=?, customer_name=?, customer_phone=?, address=?, region=?, source_warehouse=?,
      status=?, carrier=?, tracking_no=?, distance_km=?, shipping_fee_3pl=?,
      customer_paid_fee=?, is_promo_free_ship=?, is_stairs=?, require_install=?,
      ktv1_name=?, ktv1_code=?, ktv2_name=?, ktv2_code=?, ktvs_json=?,
      install_status=?, delivery_date=?, promised_date=?, completed_at=?, notes=?,
      is_different_recipient=?, recipient_name=?, recipient_phone=?, recipient_address=?, recipient_type=?, gift_message=?, hide_price_on_handover=?
    WHERE id=?
  `, [
    b.invoice_no !== undefined ? String(b.invoice_no).trim() : existing.invoice_no,
    b.customer_name ?? existing.customer_name,
    b.customer_phone !== undefined ? String(b.customer_phone).trim() : existing.customer_phone,
    b.address ?? existing.address,
    b.region ?? existing.region,
    nextSourceWh,
    nextStatus,
    nextCarrier,
    b.tracking_no ?? existing.tracking_no,
    b.distance_km !== undefined ? num(b.distance_km) : existing.distance_km,
    nextFee3pl,
    b.customer_paid_fee !== undefined ? num(b.customer_paid_fee) : existing.customer_paid_fee,
    b.is_promo_free_ship !== undefined ? (b.is_promo_free_ship ? 1 : 0) : existing.is_promo_free_ship,
    b.is_stairs !== undefined ? (b.is_stairs ? 1 : 0) : existing.is_stairs,
    nextRequireInstall,
    ktvNorm.ktv1_name, ktvNorm.ktv1_code, ktvNorm.ktv2_name, ktvNorm.ktv2_code, ktvNorm.json,
    nextInstallStatus,
    b.delivery_date ?? existing.delivery_date,
    nextPromisedDate,
    nextCompletedAt,
    b.notes ?? existing.notes,
    nextIsDiffRec,
    nextIsDiffRec ? (b.recipient_name !== undefined ? String(b.recipient_name).trim() : (existing.recipient_name || '')) : '',
    nextIsDiffRec ? (b.recipient_phone !== undefined ? String(b.recipient_phone).trim() : (existing.recipient_phone || '')) : '',
    nextIsDiffRec ? (b.recipient_address !== undefined ? String(b.recipient_address).trim() : (existing.recipient_address || '')) : '',
    nextIsDiffRec ? (b.recipient_type !== undefined ? String(b.recipient_type).trim() : (existing.recipient_type || 'PROXY')) : '',
    nextIsDiffRec ? (b.gift_message !== undefined ? String(b.gift_message).trim() : (existing.gift_message || '')) : '',
    nextIsDiffRec ? (b.hide_price_on_handover !== undefined ? (b.hide_price_on_handover ? 1 : 0) : (existing.hide_price_on_handover ? 1 : 0)) : 0,
    id
  ]);

  if (hasItemsUpdate) {
    const itemStmts = [
      { sql: 'DELETE FROM order_items WHERE order_id = ?', args: [id] },
      ...b.items.map(it => {
        const p = prodByBarcode.get(String(it.barcode || '').trim());
        return {
          sql: `INSERT INTO order_items (order_id, barcode, product_name, unit, qty, net_weight_g, warranty_months, warranty_policy, p_handling_unit, p_installation_unit, source_warehouse, moving_no, orig_order_id, orig_invoice) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          args: [
            id, it.barcode || '', it.product_name || p?.name_vn || '', it.unit || p?.unit || 'Cái',
            num(it.qty) || 1, p?.net_weight_g || num(it.net_weight_g),
            p?.warranty_months || 0, p?.warranty_policy || 'Không bảo hành',
            p ? p.p_handling : num(it.p_handling_unit) || 15000,
            p ? p.p_installation : num(it.p_installation_unit) || 0,
            (it.source_warehouse || '9005').trim(),
            String(it.moving_no || '').trim(),
            it.orig_order_id ?? null,
            String(it.orig_invoice || '').trim(),
          ],
        };
      }),
    ];
    await dbBatch(itemStmts);
  }

  const nextCustName = b.customer_name ?? existing.customer_name;
  const nextCustPhone = b.customer_phone !== undefined ? String(b.customer_phone).trim() : existing.customer_phone;
  const nextAddr = b.address ?? existing.address;
  await dbRun(
    `UPDATE handovers SET customer_name=?, customer_phone=?, address=?, warehouse_code=? WHERE order_id=? OR invoice_no=?`,
    [nextCustName, nextCustPhone, nextAddr, nextSourceWh, id, existing.invoice_no]
  );

  if (existing.invoice_no) {
    const syncFee = b.shipping_fee_3pl !== undefined ? 1 : 0;
    await dbRun(`
      UPDATE delivery_tracking
      SET carrier_3pl = CASE WHEN ? != '' THEN ? ELSE carrier_3pl END,
          fee_3pl = CASE WHEN ? = 1 THEN ? ELSE fee_3pl END,
          area = CASE WHEN ? != '' THEN ? ELSE area END,
          updated_at = datetime('now', '+7 hours')
      WHERE slip_no = ?
    `, [nextCarrier || '', nextCarrier || '', syncFee, nextFee3pl, b.region || '', b.region || '', existing.invoice_no]);
  }
  await logAudit(req, 'UPDATE_ORDER', 'ORDER', existing.invoice_no || id, `Cập nhật ĐH ${existing.invoice_no}: ${existing.status}→${nextStatus}, Kho ${nextSourceWh}, 3PL ${nextCarrier} (${nextFee3pl}đ)`, {
    status: existing.status, carrier: existing.carrier, shipping_fee_3pl: existing.shipping_fee_3pl, distance_km: existing.distance_km, is_stairs: existing.is_stairs
  }, {
    status: nextStatus, carrier: nextCarrier, shipping_fee_3pl: nextFee3pl, distance_km: b.distance_km !== undefined ? num(b.distance_km) : existing.distance_km, is_stairs: b.is_stairs !== undefined ? (b.is_stairs ? 1 : 0) : existing.is_stairs
  });
  clearServerCache({ keepRawAnalytics: true });
  res.json({ ok: true });
}));

dispatchRouter.delete('/api/orders/:id', requirePerm('orders', 'delete'), wrap(async (req, res) => {
  const { id } = req.params;
  const existing = await dbGet('SELECT * FROM orders WHERE id = ?', [id]);
  if (!existing) return res.status(404).json({ error: 'Không tìm thấy đơn hàng' });
  const periodDate = existing.delivery_date || existing.order_date;
  const lockedInfo = existing.require_install ? await getLockedAllowanceMonth(periodDate) : null;
  if (lockedInfo) {
    return res.status(423).json({ error: `Kỳ phụ cấp ${lockedInfo.month_ym} đã bị KHÓA — không thể xóa đơn trong kỳ đã chốt.` });
  }
  await dbRun('DELETE FROM order_items WHERE order_id = ?', [id]);
  await dbRun('DELETE FROM orders WHERE id = ?', [id]);
  await logAudit(req, 'DELETE_ORDER', 'ORDER', existing.invoice_no || id, `Xóa đơn hàng ${existing.invoice_no} (${existing.customer_name})`, { invoice_no: existing.invoice_no, customer_name: existing.customer_name }, null);
  clearServerCache({ keepRawAnalytics: true });
  res.json({ ok: true });
}));

dispatchRouter.post('/api/orders/:id/generate-xk', requireAnyPerm(['orders', 'update'], ['warehouse', 'create']), wrap(async (req, res) => {
  const o = await dbGet('SELECT * FROM orders WHERE id = ?', [req.params.id]);
  if (!o) return res.status(404).json({ error: 'Không tìm thấy đơn hàng' });
  const allItems = await dbAll('SELECT * FROM order_items WHERE order_id = ?', [o.id]);
  const items9005 = allItems.filter(it => {
    const wh = (it.source_warehouse || o.source_warehouse || '9005').trim();
    return wh === '9005' || wh.includes('9005');
  });
  if (items9005.length === 0) {
    return res.status(400).json({ error: `Đơn ${o.invoice_no} không có sản phẩm nào lấy tại Kho 9005 Toàn Nhất (tất cả lấy ở 3001/1001)!` });
  }
  const slipNo = await nextSlipNo('XK');
  const today = getVnIsoDate();
  const expDate = req.body.expected_date || o.delivery_date || today;
  const expTime = req.body.expected_time || '09:00';
  const warning = evaluateToanNhatCutoff(expDate, expTime);
  const movingNos = Array.from(new Set(items9005.map(it => it.moving_no).filter(Boolean))).join(', ');

  const r = await dbRun(`
    INSERT INTO warehouse_slips (slip_no, slip_type, slip_date, expected_date, expected_time, created_by, partner_name, carrier, warehouse_code, purpose, ref_invoice, status, cutoff_warning, notes)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
  `, [
    slipNo, 'XK', today, expDate, expTime, req.user.full_name, 'Toàn Nhất Logistics', o.carrier || 'Ahamove', '9005',
    'Giao khách', o.invoice_no, 'Draft', warning,
    `Xuất kho 9005 giao ĐH ${o.invoice_no} - ${o.customer_name}${movingNos ? ` (Moving: ${movingNos})` : ''}${items9005.length < allItems.length ? ` [Chỉ gồm ${items9005.length}/${allItems.length} SP lấy từ 9005]` : ''}`
  ]);
  const sid = r.lastInsertRowid;
  await dbBatch(items9005.map(it => ({
    sql: `INSERT INTO warehouse_slip_items (slip_id, barcode, product_name, unit, qty, note) VALUES (?,?,?,?,?,?)`,
    args: [sid, it.barcode, it.product_name, it.unit, it.qty, it.moving_no ? `Moving ${it.moving_no}` : ''],
  })));
  res.json({ id: sid, slip_no: slipNo, items_count: items9005.length, total_order_items: allItems.length, cutoff_warning: warning });
}));

dispatchRouter.post('/api/orders/:id/unmerge', requirePerm('orders', 'update'), wrap(async (req, res) => {
  const paramId = Number(req.params.id);
  const target = await dbGet('SELECT * FROM orders WHERE id = ?', [paramId]);
  if (!target) return res.status(404).json({ error: 'Không tìm thấy đơn hàng cần tách' });

  const isChildCall = Boolean(target.merged_into_order_id);
  const masterId = isChildCall ? Number(target.merged_into_order_id) : paramId;
  const childIdFilter = isChildCall ? paramId : (req.body?.child_order_id ? Number(req.body.child_order_id) : null);
  const master = isChildCall ? await dbGet('SELECT * FROM orders WHERE id = ?', [masterId]) : target;
  if (!master) return res.status(404).json({ error: 'Không tìm thấy đơn hàng chính' });

  const children = childIdFilter
    ? await dbAll('SELECT * FROM orders WHERE id = ? AND merged_into_order_id = ?', [childIdFilter, masterId])
    : await dbAll('SELECT * FROM orders WHERE merged_into_order_id = ?', [masterId]);
  if (children.length === 0) return res.status(400).json({ error: 'Không có đơn phụ nào để tách!' });

  let subCustFee = 0;
  for (const ch of children) {
    await dbRun('UPDATE order_items SET order_id = ? WHERE order_id = ? AND orig_order_id = ?', [ch.id, masterId, ch.id]);
    await dbRun(`UPDATE orders SET merged_into_order_id = NULL, status = 'New' WHERE id = ?`, [ch.id]);
    await dbRun(`UPDATE delivery_tracking SET merged_into = '', updated_at = datetime('now', '+7 hours') WHERE slip_no = ? AND merged_into = ?`, [ch.invoice_no, master.invoice_no]);
    subCustFee += num(ch.customer_paid_fee);
  }

  const remainingChildren = await dbAll('SELECT invoice_no FROM orders WHERE merged_into_order_id = ?', [masterId]);
  const remainingItems = await dbAll('SELECT source_warehouse FROM order_items WHERE order_id = ?', [masterId]);
  const whSet = new Set(remainingItems.map(it => (it.source_warehouse || '').trim()).filter(Boolean));
  const nextWh = whSet.size > 0 ? Array.from(whSet).join(' + ') : (master.source_warehouse || '9005');
  const nextCustFee = Math.max(0, num(master.customer_paid_fee) - subCustFee);

  await dbRun(
    `UPDATE orders SET merged_invoices = ?, source_warehouse = ?, customer_paid_fee = ? WHERE id = ?`,
    [remainingChildren.map(c => c.invoice_no).join(', '), nextWh, nextCustFee, masterId]
  );

  await logAudit(req, 'UNMERGE_ORDERS', 'ORDER', master.invoice_no, `Tách ${children.map(c => c.invoice_no).join(', ')} khỏi ĐH chính ${master.invoice_no}`);
  clearServerCache({ keepRawAnalytics: true });
  res.json({ ok: true, unmerged: children.map(c => c.invoice_no) });
}));

dispatchRouter.post('/api/orders/:id/generate-handover', requirePerm('orders', 'update'), wrap(async (req, res) => {
  const o = await dbGet('SELECT * FROM orders WHERE id = ?', [req.params.id]);
  if (!o) return res.status(404).json({ error: 'Không tìm thấy đơn hàng' });
  const docType = req.body.doc_type || (o.require_install ? 'BM-01' : 'BM-05');
  const existing = await dbGet(`SELECT doc_no FROM handovers WHERE invoice_no = ? AND doc_type = ? AND status != 'Cancelled'`, [o.invoice_no, docType]);
  if (existing && !req.body.allow_duplicate) {
    return res.status(409).json({ error: `Đơn ${o.invoice_no} đã có phiếu ${existing.doc_no}!` });
  }
  const docNo = await nextHandoverNo(docType);
  const installMode = req.body.install_mode || (docType === 'BM-01' ? 'Kỹ thuật Benom lắp đặt' : 'Sản phẩm không cần lắp đặt');
  const noKtv = isNoKtvInstallMode(installMode);
  const ktvsJson = noKtv ? '[]' : JSON.stringify(parseKtvs(o));
  const r = await dbRun(`
    INSERT INTO handovers (doc_no, doc_type, order_id, invoice_no, handover_date, warehouse_code, customer_name, customer_phone, address, carrier, install_mode, ktv1_name, ktv1_code, ktv2_name, ktv2_code, ktvs_json, status)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
  `, [
    docNo, docType, o.id, o.invoice_no, o.delivery_date || getVnIsoDate(),
    o.source_warehouse || '9005', o.customer_name, o.customer_phone, o.address, o.carrier,
    installMode,
    noKtv ? '' : o.ktv1_name,
    noKtv ? '' : o.ktv1_code,
    noKtv ? '' : o.ktv2_name,
    noKtv ? '' : o.ktv2_code,
    ktvsJson, 'Pending'
  ]);
  clearServerCache({ keepRawAnalytics: true });
  res.json({ id: r.lastInsertRowid, doc_no: docNo, doc_type: docType });
}));

// Handovers (BM-01 / BM-05)
dispatchRouter.get('/api/handovers', requirePerm('orders', 'view'), wrap(async (req, res) => {
  const q = String(req.query.q || '').trim();
  const docType = String(req.query.doc_type || '').trim();
  const status = String(req.query.status || '').trim();
  const limit = Math.max(1, Math.min(200, Number(req.query.limit) || 60));
  const offset = Math.max(0, Number(req.query.offset) || 0);

  let where = ` WHERE 1=1`;
  const params = [];
  if (docType) {
    where += ` AND doc_type = ?`;
    params.push(docType);
  }
  if (status) {
    where += ` AND status = ?`;
    params.push(status);
  }
  if (q) {
    where += ` AND (doc_no LIKE ? OR invoice_no LIKE ? OR customer_name LIKE ? OR customer_phone LIKE ? OR address LIKE ?)`;
    params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
  }

  const [countRow, list] = await Promise.all([
    dbGet(`SELECT COUNT(*) as c FROM handovers${where}`, params),
    dbAll(`
      SELECT id, doc_no, doc_type, order_id, invoice_no, handover_date, warehouse_code,
             customer_name, customer_phone, address, carrier, driver_name, driver_phone, vehicle_plate,
             install_mode, ktv1_name, ktv1_code, ktv2_name, ktv2_code, ktvs_json,
             check_1, check_2, check_3, check_4, issue_note, due_date,
             csat_rating, csat_comment, status, created_at,
             CASE WHEN signature_data IS NOT NULL AND signature_data != '' THEN 1 ELSE 0 END as has_signature,
             CASE WHEN photos_json IS NOT NULL AND photos_json != '' AND photos_json != '[]' THEN 1 ELSE 0 END as has_photos
      FROM handovers
      ${where}
      ORDER BY id DESC LIMIT ? OFFSET ?
    `, [...params, limit, offset]),
  ]);
  res.setHeader('X-Total-Count', String(countRow?.c || list.length));

  const orderIds = Array.from(new Set(list.map(h => h.order_id).filter(Boolean)));
  const itemSummaryMap = new Map();
  let linkedOrders = [];
  if (orderIds.length > 0) {
    const summaryPromise = (async () => {
      const rows = [];
      for (let i = 0; i < orderIds.length; i += 200) {
        const slice = orderIds.slice(i, i + 200);
        const ph = slice.map(() => '?').join(',');
        rows.push(...await dbAll(
          `SELECT order_id, COUNT(*) as cnt, GROUP_CONCAT(product_name, ' | ') as summary FROM order_items WHERE order_id IN (${ph}) GROUP BY order_id`,
          slice
        ));
      }
      return rows;
    })();
    const [sumRows, ordRows] = await Promise.all([
      summaryPromise,
      batchQueryByIds(`SELECT id, merged_invoices, is_different_recipient, recipient_name, recipient_phone, recipient_address, recipient_type, gift_message, hide_price_on_handover FROM orders WHERE id IN`, orderIds),
    ]);
    for (const r of sumRows) itemSummaryMap.set(r.order_id, r);
    linkedOrders = ordRows;
  }

  const ordMetaMap = new Map(linkedOrders.map(o => [o.id, o]));
  res.json(list.map(h => {
    const sum = h.order_id ? itemSummaryMap.get(h.order_id) : null;
    const om = h.order_id ? ordMetaMap.get(h.order_id) : null;
    return {
      ...h,
      ktvs: parseKtvs(h),
      merged_invoices: om?.merged_invoices || '',
      is_different_recipient: om?.is_different_recipient ? 1 : 0,
      recipient_name: om?.recipient_name || '',
      recipient_phone: om?.recipient_phone || '',
      recipient_address: om?.recipient_address || '',
      recipient_type: om?.recipient_type || '',
      gift_message: om?.gift_message || '',
      hide_price_on_handover: om?.hide_price_on_handover ? 1 : 0,
      items_count: Number(sum?.cnt || 0),
      items_summary: sum?.summary || '',
    };
  }));
}));

dispatchRouter.get('/api/handovers/:id', requirePerm('orders', 'view'), wrap(async (req, res) => {
  const h = await dbGet('SELECT * FROM handovers WHERE id = ?', [req.params.id]);
  if (!h) return res.status(404).json({ error: 'Không tìm thấy biên bản' });
  const [items, linkedOrder] = h.order_id
    ? await Promise.all([
        dbAll('SELECT * FROM order_items WHERE order_id = ? ORDER BY id ASC', [h.order_id]),
        dbGet('SELECT merged_invoices, is_different_recipient, recipient_name, recipient_phone, recipient_address, recipient_type, gift_message, hide_price_on_handover FROM orders WHERE id = ?', [h.order_id]),
      ])
    : [[], null];
  res.json({
    ...h,
    ktvs: parseKtvs(h),
    merged_invoices: linkedOrder?.merged_invoices || '',
    is_different_recipient: linkedOrder?.is_different_recipient ? 1 : 0,
    recipient_name: linkedOrder?.recipient_name || '',
    recipient_phone: linkedOrder?.recipient_phone || '',
    recipient_address: linkedOrder?.recipient_address || '',
    recipient_type: linkedOrder?.recipient_type || '',
    gift_message: linkedOrder?.gift_message || '',
    hide_price_on_handover: linkedOrder?.hide_price_on_handover ? 1 : 0,
    items,
  });
}));

dispatchRouter.put('/api/handovers/:id', requirePerm('orders', 'update'), wrap(async (req, res) => {
  const { id } = req.params;
  const b = req.body;
  const h = await dbGet('SELECT * FROM handovers WHERE id = ?', [id]);
  if (!h) return res.status(404).json({ error: 'Không tìm thấy biên bản' });

  const newDate = b.handover_date || h.handover_date || '';
  const newInstallMode = b.install_mode ?? h.install_mode ?? '';
  const isSelfInstall = isNoKtvInstallMode(newInstallMode);
  const ktvNorm = isSelfInstall
    ? { ktv1_name: '', ktv1_code: '', ktv2_name: '', ktv2_code: '', json: '[]' }
    : normalizeKtvInput(b, h);
  const newStatus = b.status || h.status;
  const nextCustName = b.customer_name !== undefined ? String(b.customer_name).trim() : h.customer_name;
  const nextCustPhone = b.customer_phone !== undefined ? String(b.customer_phone).trim() : h.customer_phone;
  const nextAddress = b.address !== undefined ? String(b.address).trim() : h.address;

  await dbRun(`
    UPDATE handovers SET
      handover_date=?, customer_name=?, customer_phone=?, address=?,
      ktv1_name=?, ktv1_code=?, ktv2_name=?, ktv2_code=?, ktvs_json=?,
      driver_name=?, driver_phone=?, vehicle_plate=?,
      install_mode=?, check_1=?, check_2=?, check_3=?, check_4=?, issue_note=?, due_date=?,
      signature_data=?, photos_json=?, csat_rating=?, csat_comment=?, status=?
    WHERE id=?
  `, [
    newDate, nextCustName, nextCustPhone, nextAddress,
    ktvNorm.ktv1_name, ktvNorm.ktv1_code, ktvNorm.ktv2_name, ktvNorm.ktv2_code, ktvNorm.json,
    b.driver_name ?? h.driver_name, b.driver_phone ?? h.driver_phone, b.vehicle_plate ?? h.vehicle_plate,
    newInstallMode,
    b.check_1 ? 1 : 0, b.check_2 ? 1 : 0, b.check_3 ? 1 : 0, b.check_4 ? 1 : 0,
    b.issue_note ?? h.issue_note, b.due_date ?? h.due_date,
    b.signature_data ?? h.signature_data, b.photos_json ?? h.photos_json,
    num(b.csat_rating), b.csat_comment ?? h.csat_comment, newStatus, id
  ]);

  let targetOrderId = h.order_id;
  if (!targetOrderId && h.invoice_no) {
    const matchedOrder = await dbGet('SELECT id FROM orders WHERE invoice_no = ? ORDER BY id DESC LIMIT 1', [h.invoice_no]);
    if (matchedOrder) {
      targetOrderId = matchedOrder.id;
      await dbRun('UPDATE handovers SET order_id = ? WHERE id = ?', [targetOrderId, id]);
    }
  }

  if (targetOrderId) {
    const isBenomInstall = !isSelfInstall && (h.doc_type === 'BM-01' || /benom lắp/i.test(newInstallMode));
    const shouldSyncKtv = isSelfInstall || ktvNorm.list.length > 0;
    await dbRun(`
      UPDATE orders SET
        customer_name = CASE WHEN ? != '' THEN ? ELSE customer_name END,
        customer_phone = CASE WHEN ? != '' THEN ? ELSE customer_phone END,
        address = CASE WHEN ? != '' THEN ? ELSE address END,
        ktv1_name = CASE WHEN ? = 1 THEN ? ELSE ktv1_name END,
        ktv1_code = CASE WHEN ? = 1 THEN ? ELSE ktv1_code END,
        ktv2_name = CASE WHEN ? = 1 THEN ? ELSE ktv2_name END,
        ktv2_code = CASE WHEN ? = 1 THEN ? ELSE ktv2_code END,
        ktvs_json = CASE WHEN ? = 1 THEN ? ELSE ktvs_json END,
        delivery_date = CASE WHEN ? != '' THEN ? ELSE delivery_date END,
        require_install = CASE WHEN ? = 1 THEN 0 WHEN ? = 1 THEN 1 ELSE require_install END,
        install_status = CASE WHEN ? = 1 THEN 'Không yêu cầu' ELSE install_status END
      WHERE id = ?
    `, [
      nextCustName, nextCustName, nextCustPhone, nextCustPhone, nextAddress, nextAddress,
      shouldSyncKtv ? 1 : 0, ktvNorm.ktv1_name,
      shouldSyncKtv ? 1 : 0, ktvNorm.ktv1_code,
      shouldSyncKtv ? 1 : 0, ktvNorm.ktv2_name,
      shouldSyncKtv ? 1 : 0, ktvNorm.ktv2_code,
      shouldSyncKtv ? 1 : 0, ktvNorm.json,
      newDate, newDate, isSelfInstall ? 1 : 0, isBenomInstall ? 1 : 0, isSelfInstall ? 1 : 0, targetOrderId
    ]);

    if (newStatus === 'Completed') {
      if (h.doc_type === 'BM-01') {
        await dbRun(
          `UPDATE orders SET status='Done', install_status=?, delivery_date=COALESCE(NULLIF(?,''), NULLIF(delivery_date,''), ?), completed_at=COALESCE(NULLIF(completed_at,''), COALESCE(NULLIF(?,''), ?)) WHERE id=?`,
          [isSelfInstall ? 'Không yêu cầu' : 'Đã lắp & Nghiệm thu', newDate, getVnIsoDate(), newDate, getVnIsoDate(), targetOrderId]
        );
      } else if (h.doc_type === 'BM-05') {
        if (newInstallMode === 'Hẹn kỹ thuật Benom lắp sau') {
          const dup = await dbGet(`SELECT id FROM handovers WHERE invoice_no=? AND doc_type='BM-01'`, [h.invoice_no]);
          if (!dup) {
            const bm01No = await nextHandoverNo('BM-01');
            await dbRun(`
              INSERT INTO handovers (doc_no, doc_type, order_id, invoice_no, handover_date, warehouse_code, customer_name, customer_phone, address, carrier, install_mode, status)
              VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
            `, [bm01No, 'BM-01', targetOrderId, h.invoice_no, '', h.warehouse_code, nextCustName, nextCustPhone, nextAddress, h.carrier, 'Kỹ thuật Benom lắp đặt (tách từ BM-05)', 'Pending']);
          }
        } else {
          await dbRun(
            `UPDATE orders SET status='Done', install_status=CASE WHEN ? = 1 THEN 'Đã lắp & Nghiệm thu' WHEN ? = 1 THEN 'Không yêu cầu' ELSE install_status END, delivery_date=COALESCE(NULLIF(?,''), NULLIF(delivery_date,''), ?), completed_at=COALESCE(NULLIF(completed_at,''), COALESCE(NULLIF(?,''), ?)) WHERE id=?`,
            [isBenomInstall ? 1 : 0, isSelfInstall ? 1 : 0, newDate, getVnIsoDate(), newDate, getVnIsoDate(), targetOrderId]
          );
        }
      }
    }
  }
  clearServerCache({ keepRawAnalytics: true });
  res.json({ ok: true });
}));

dispatchRouter.delete('/api/handovers/:id', requirePerm('orders', 'delete'), wrap(async (req, res) => {
  const { id } = req.params;
  const h = await dbGet(`
    SELECT id, doc_no, doc_type, order_id, invoice_no, handover_date, customer_name,
           ktv1_name, ktv1_code, ktv2_name, ktv2_code, ktvs_json, csat_rating, status, created_at
    FROM handovers WHERE id = ?
  `, [id]);
  if (!h) return res.status(404).json({ error: 'Không tìm thấy biên bản' });

  if (h.doc_type === 'BM-01') {
    const periodDate = h.handover_date || (h.created_at || '').slice(0, 10);
    const lockedInfo = await getLockedAllowanceMonth(periodDate);
    if (lockedInfo) {
      const other = h.invoice_no
        ? await dbGet(
            `SELECT COUNT(*) as c FROM handovers WHERE invoice_no = ? AND doc_type = 'BM-01' AND id != ?`,
            [h.invoice_no, id]
          )
        : null;
      if (Number(other?.c || 0) === 0) {
        return res.status(423).json({
          error: `Kỳ phụ cấp ${lockedInfo.month_ym} đã bị KHÓA — không thể xóa biên bản BM-01 duy nhất của đơn trong kỳ đã chốt.`,
        });
      }
    }
  }

  await dbRun('DELETE FROM handovers WHERE id = ?', [id]);
  const beforeMeta = {
    id: h.id,
    doc_no: h.doc_no,
    doc_type: h.doc_type,
    order_id: h.order_id,
    invoice_no: h.invoice_no,
    handover_date: h.handover_date,
    customer_name: h.customer_name,
    status: h.status,
    ktvs: parseKtvs(h),
    csat_rating: h.csat_rating,
  };
  await logAudit(
    req,
    'DELETE_HANDOVER',
    'HANDOVER',
    h.doc_no || String(id),
    `Xóa biên bản ${h.doc_type} ${h.doc_no} (HĐ ${h.invoice_no || '—'} - ${h.customer_name || '—'})`,
    beforeMeta,
    null
  );
  clearServerCache();
  res.json({ ok: true, id: h.id, doc_no: h.doc_no });
}));
