import { Router } from 'express';
import * as XLSX from 'xlsx';
import { dbAll, dbBatch, dbGet, dbRun } from '../db.mjs';
import { requireAnyPerm, requirePerm } from '../auth.mjs';
import { getServerCache, setServerCache } from '../lib/cache.mjs';
import { computeProductPortfolio } from '../lib/productPortfolio.mjs';
import {
  clearServerCache,
  getVnDateTime,
  getVnIsoDate,
  logAudit,
  nextPoNo,
  nextSlipNo,
  num,
  parseFullCsvText,
  sanitizeSupplierPayload,
  SUPPLIER_EXT_FIELDS,
  upload,
  upsertSupplier,
  wrap,
} from '../lib/helpers.mjs';

export const merchandiseRouter = Router();

function computePoTotals(rawItems, rawVatRate, rawPayMode, rawDepPct) {
  const defaultVat = Math.max(0, Number(rawVatRate ?? 8) || 0);
  const items = (Array.isArray(rawItems) ? rawItems : []).map(it => {
    const qty = Math.max(1, Number(it.qty) || 1);
    const unitPrice = Math.max(0, Number(it.unit_price) || 0);
    const discPct = Math.max(0, Math.min(100, Number(it.discount_pct) || 0));
    const unitAfterDisc = it.unit_price_after_disc !== undefined && Number(it.unit_price_after_disc) > 0 && discPct === 0
      ? Math.round(Number(it.unit_price_after_disc))
      : Math.round(unitPrice * (1 - discPct / 100));
    const lineTotal = Math.round(qty * unitAfterDisc);
    const itemVatRate = it.vat_rate !== undefined && it.vat_rate !== '' ? Math.max(0, Number(it.vat_rate) || 0) : defaultVat;
    return {
      product_code: String(it.product_code || '').trim(),
      barcode: String(it.barcode || '').trim(),
      product_name: String(it.product_name || '').trim(),
      image_url: String(it.image_url || '').trim(),
      unit: String(it.unit || 'Cái').trim() || 'Cái',
      qty,
      received_qty: Math.max(0, Number(it.received_qty) || 0),
      unit_price: unitPrice,
      discount_pct: discPct,
      unit_price_after_disc: unitAfterDisc,
      vat_rate: itemVatRate,
      line_total: lineTotal,
      remark: String(it.remark || '').trim(),
    };
  });
  const subtotal = items.reduce((s, it) => s + it.line_total, 0);
  const vatRate = defaultVat;
  const vatAmount = Math.round(items.reduce((s, it) => s + (it.line_total * it.vat_rate) / 100, 0));
  const totalAfterVat = subtotal + vatAmount;
  const paymentMode = String(rawPayMode || '50_50').trim();
  const depPct = paymentMode === '50_50'
    ? Math.max(0, Math.min(100, Number(rawDepPct ?? 50) || 50))
    : paymentMode === 'CUSTOM'
      ? Math.max(0, Math.min(100, Number(rawDepPct) || 0))
      : 0;
  const depositAmount = depPct > 0 ? Math.round((totalAfterVat * depPct) / 100) : 0;
  const balanceAmount = totalAfterVat - depositAmount;
  return { items, subtotal, vatRate, vatAmount, totalAfterVat, paymentMode, depPct, depositAmount, balanceAmount };
}

function addWorkingDaysIso(isoDate, workingDays) {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return '';
  const d = new Date(`${isoDate}T00:00:00Z`);
  let left = Math.max(0, Number(workingDays) || 0);
  while (left > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    const dow = d.getUTCDay();
    if (dow !== 0 && dow !== 6) left--;
  }
  return d.toISOString().slice(0, 10);
}

function addDaysFromEndOfMonthIso(isoDate, days) {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return '';
  const [y, m] = isoDate.split('-').map(Number);
  const eom = new Date(Date.UTC(y, m, 0)); // last day of month
  eom.setUTCDate(eom.getUTCDate() + Math.max(0, Number(days) || 0));
  return eom.toISOString().slice(0, 10);
}

async function nextBnPoNo(dateIso) {
  const baseDate = /^\d{4}-\d{2}-\d{2}$/.test(String(dateIso || '')) ? String(dateIso) : getVnIsoDate();
  const yymmdd = `${baseDate.slice(2, 4)}${baseDate.slice(5, 7)}${baseDate.slice(8, 10)}`;
  const prefix = `BN${yymmdd}`;
  const existing = await dbAll(`SELECT po_no FROM purchase_orders WHERE po_no = ? OR po_no LIKE ?`, [prefix, `${prefix}_%`]);
  if (existing.length === 0) return prefix;
  let maxIdx = 0;
  for (const r of existing) {
    const m = String(r.po_no || '').match(/_(\d+)$/);
    if (m) maxIdx = Math.max(maxIdx, Number(m[1]));
    else maxIdx = Math.max(maxIdx, 1);
  }
  return `${prefix}_${maxIdx + 1}`;
}

async function syncPoPaymentsOnPoMutation(po, actorName) {
  if (!po || !po.id) return;
  if (Number(po.is_sample)) return; // Sample POs are NEVER tracked in Payment Tracking
  const existingPays = await dbAll(`SELECT * FROM po_payments WHERE po_id = ? OR po_no = ? ORDER BY payment_no ASC, id ASC`, [po.id, po.po_no]);
  const termCode = String(po.payment_term_code || '').trim();
  const term = termCode ? await dbGet(`SELECT * FROM payment_terms WHERE code = ?`, [termCode]) : null;
  const actualDate = String(po.actual_delivery_date || '').trim();

  if (existingPays.length === 0) {
    const total = Number(po.total_after_vat) || 0;
    if (total <= 0) return;
    if (term && term.payment_type === '2 TIMES' && Number(term.p2_pct) > 0) {
      const amt1 = Math.round((total * Number(term.p1_pct)) / 100);
      const amt2 = total - amt1;
      const due1 = addWorkingDaysIso(po.po_date, term.p1_days);
      const due2 = actualDate ? addDaysFromEndOfMonthIso(actualDate, term.p2_days) : '';
      await dbBatch([
        {
          sql: `INSERT INTO po_payments (po_id, po_no, po_cloud_no, supplier_code, supplier_name, payment_stage, payment_term_code, payment_no, payment_pct, amount_vnd, trigger_date, due_date, status, created_by)
                VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          args: [po.id, po.po_no, po.po_cloud_no || '', po.supplier_code || '', po.supplier_name, `Đợt 1 (${term.p1_pct}%)`, term.code, 1, term.p1_pct, amt1, po.po_date || '', due1, 'Pending', actorName],
        },
        {
          sql: `INSERT INTO po_payments (po_id, po_no, po_cloud_no, supplier_code, supplier_name, payment_stage, payment_term_code, payment_no, payment_pct, amount_vnd, trigger_date, due_date, status, created_by)
                VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          args: [po.id, po.po_no, po.po_cloud_no || '', po.supplier_code || '', po.supplier_name, `Đợt 2 (${term.p2_pct}%)`, term.code, 2, term.p2_pct, amt2, actualDate, due2, 'Pending', actorName],
        },
      ]);
    } else {
      const days = term ? Number(term.p1_days) || 30 : 30;
      const due1 = actualDate ? addDaysFromEndOfMonthIso(actualDate, days) : '';
      await dbRun(
        `INSERT INTO po_payments (po_id, po_no, po_cloud_no, supplier_code, supplier_name, payment_stage, payment_term_code, payment_no, payment_pct, amount_vnd, trigger_date, due_date, status, created_by)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [po.id, po.po_no, po.po_cloud_no || '', po.supplier_code || '', po.supplier_name, 'Thanh toán 100%', term?.code || termCode || '1T-30', 1, 100, total, actualDate, due1, 'Pending', actorName]
      );
    }
    return;
  }

  // Sync PO Cloud No. & recalculate due_date when actual_delivery_date is filled
  for (const pay of existingPays) {
    let nextTrigger = pay.trigger_date || '';
    let nextDue = pay.due_date || '';
    if (actualDate && pay.status !== 'Paid') {
      const isDeliveryTriggered = (term?.payment_type === '2 TIMES' && Number(pay.payment_no) === 2)
        || (term?.payment_type !== '2 TIMES' && Number(pay.payment_no) === 1);
      if (isDeliveryTriggered) {
        nextTrigger = actualDate;
        const dDays = term ? (Number(pay.payment_no) === 2 ? Number(term.p2_days) : Number(term.p1_days)) : 30;
        if (!nextDue || pay.trigger_date !== actualDate) {
          nextDue = addDaysFromEndOfMonthIso(actualDate, dDays);
        }
      }
    }
    await dbRun(
      `UPDATE po_payments SET po_id = ?, po_cloud_no = ?, trigger_date = ?, due_date = ?, updated_at = ? WHERE id = ?`,
      [po.id, po.po_cloud_no || pay.po_cloud_no || '', nextTrigger, nextDue, getVnDateTime(), pay.id]
    );
  }
}

async function fetchPoWithItems(id) {
  const po = await dbGet(`SELECT * FROM purchase_orders WHERE id = ?`, [id]);
  if (!po) return null;
  const items = await dbAll(`SELECT * FROM purchase_order_items WHERE po_id = ? ORDER BY id ASC`, [id]);
  return { ...po, items };
}

// Static /next-no and /calendar MUST stay before /:id (CS-005)
merchandiseRouter.get('/api/purchase-orders/next-no', requirePerm('merchandise', 'view'), wrap(async (req, res) => {
  res.json({ po_no: await nextBnPoNo(req.query.date) });
}));

function extractIsoDateFromText(val) {
  const s = String(val || '').trim();
  if (!s) return '';
  const iso = s.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (iso) return `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`;
  const dmy = s.match(/(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
  if (dmy) return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  return '';
}

merchandiseRouter.get('/api/purchase-orders/calendar', requireAnyPerm(['merchandise.orders', 'view'], ['merchandise', 'view']), wrap(async (req, res) => {
  const month = String(req.query.month || '').trim(); // YYYY-MM or empty for current VN month
  const today = getVnIsoDate();
  const targetMonth = /^\d{4}-\d{2}$/.test(month) ? month : today.slice(0, 7);
  const cacheKey = `po:calendar:${targetMonth}`;
  const cached = getServerCache(cacheKey);
  if (cached) return res.json(cached);

  const pos = await dbAll(`
    SELECT id, po_no, revision_no, po_date, po_category, supplier_code, supplier_name,
           ship_to_warehouse, delivery_schedule, requested_delivery_date, confirmed_delivery_date,
           actual_delivery_date, final_inspection_date, po_cloud_no, purchase_slip_no,
           is_sample, total_after_vat, deposit_paid, balance_paid, status, description, notes
    FROM purchase_orders
    WHERE status != 'Cancelled'
    ORDER BY po_date DESC, id DESC
    LIMIT 300
  `);

  const events = [];
  let deliveringThisMonth = 0;
  let inspectingThisMonth = 0;
  let overdueCount = 0;
  let unscheduledCount = 0;

  const enrichedPos = pos.map(po => {
    const reqDate = extractIsoDateFromText(po.requested_delivery_date);
    const confDate = extractIsoDateFromText(po.confirmed_delivery_date);
    const actDate = extractIsoDateFromText(po.actual_delivery_date);
    const deliveryDate = actDate || confDate || reqDate || extractIsoDateFromText(po.delivery_schedule);
    const inspectionDate = extractIsoDateFromText(po.final_inspection_date);
    const poDate = extractIsoDateFromText(po.po_date);
    const isDone = Boolean(actDate) || ['Delivered', 'Completed'].includes(po.status);
    const isOverdue = !isDone && Boolean(deliveryDate) && deliveryDate < today;
    if (isOverdue) overdueCount++;
    if (!isDone && !deliveryDate) unscheduledCount++;

    if (deliveryDate) {
      if (deliveryDate.startsWith(targetMonth)) deliveringThisMonth++;
      events.push({
        event_id: `del-${po.id}`,
        po_id: po.id,
        po_no: po.po_no,
        po_cloud_no: po.po_cloud_no || '',
        is_sample: Number(po.is_sample) ? 1 : 0,
        event_type: actDate ? 'delivered' : 'delivery',
        date: deliveryDate,
        supplier_name: po.supplier_name,
        po_category: po.po_category,
        ship_to_warehouse: po.ship_to_warehouse,
        total_after_vat: po.total_after_vat,
        status: po.status,
        is_overdue: isOverdue,
        label: actDate ? `Đã nhận thực tế (${actDate})` : confDate ? `NCC xác nhận giao` : `Dự kiến giao`,
      });
    }
    if (inspectionDate) {
      if (inspectionDate.startsWith(targetMonth)) inspectingThisMonth++;
      events.push({
        event_id: `qc-${po.id}`,
        po_id: po.id,
        po_no: po.po_no,
        event_type: 'inspection',
        date: inspectionDate,
        supplier_name: po.supplier_name,
        po_category: po.po_category,
        ship_to_warehouse: po.ship_to_warehouse,
        total_after_vat: po.total_after_vat,
        status: po.status,
        is_overdue: !isDone && inspectionDate < today,
        label: 'QC Final Inspection',
      });
    }
    if (!deliveryDate && !inspectionDate && poDate) {
      events.push({
        event_id: `po-${po.id}`,
        po_id: po.id,
        po_no: po.po_no,
        event_type: 'po_created',
        date: poDate,
        supplier_name: po.supplier_name,
        po_category: po.po_category,
        ship_to_warehouse: po.ship_to_warehouse,
        total_after_vat: po.total_after_vat,
        status: po.status,
        is_overdue: false,
        label: 'Chưa hẹn ngày giao',
      });
    }

    return {
      ...po,
      parsed_delivery_date: deliveryDate,
      parsed_inspection_date: inspectionDate,
      is_overdue: isOverdue,
    };
  });

  const monthEvents = events
    .filter(ev => ev.date.startsWith(targetMonth))
    .sort((a, b) => a.date.localeCompare(b.date) || a.po_no.localeCompare(b.po_no));

  const payload = {
    today,
    month: targetMonth,
    summary: {
      total_active_pos: enrichedPos.filter(p => !['Completed'].includes(p.status)).length,
      delivering_this_month: deliveringThisMonth,
      inspecting_this_month: inspectingThisMonth,
      overdue_count: overdueCount,
      unscheduled_count: unscheduledCount,
    },
    all_events: events.sort((a, b) => a.date.localeCompare(b.date) || a.po_no.localeCompare(b.po_no)),
    month_events: monthEvents,
    all_pos: enrichedPos,
  };
  res.json(setServerCache(cacheKey, payload, 30000));
}));

merchandiseRouter.put('/api/purchase-orders/:id/schedule', requireAnyPerm(['merchandise.orders', 'update'], ['merchandise', 'update']), wrap(async (req, res) => {
  const ex = await dbGet(`SELECT * FROM purchase_orders WHERE id = ?`, [req.params.id]);
  if (!ex) return res.status(404).json({ error: 'Không tìm thấy đơn PO' });
  const b = req.body || {};
  const nextDel = b.delivery_schedule !== undefined ? String(b.delivery_schedule).trim() : (ex.delivery_schedule || '');
  const nextConf = b.confirmed_delivery_date !== undefined ? String(b.confirmed_delivery_date).trim() : (nextDel || ex.confirmed_delivery_date || '');
  const nextAct = b.actual_delivery_date !== undefined ? String(b.actual_delivery_date).trim() : (ex.actual_delivery_date || '');
  const nextInsp = b.final_inspection_date !== undefined ? String(b.final_inspection_date).trim() : (ex.final_inspection_date || '');
  const nextWh = b.ship_to_warehouse !== undefined ? String(b.ship_to_warehouse).trim() : (ex.ship_to_warehouse || '3001');
  const nextCloud = b.po_cloud_no !== undefined ? String(b.po_cloud_no).trim() : (ex.po_cloud_no || '');
  const nextSlip = b.purchase_slip_no !== undefined ? String(b.purchase_slip_no).trim() : (ex.purchase_slip_no || '');
  const nextStatus = nextAct && !['Delivered', 'Completed'].includes(ex.status) ? 'Delivered' : ex.status;
  await dbRun(
    `UPDATE purchase_orders SET delivery_schedule = ?, confirmed_delivery_date = ?, actual_delivery_date = ?, final_inspection_date = ?, ship_to_warehouse = ?, po_cloud_no = ?, purchase_slip_no = ?, status = ?, updated_at = ? WHERE id = ?`,
    [nextDel, nextConf, nextAct, nextInsp, nextWh, nextCloud, nextSlip, nextStatus, getVnDateTime(), req.params.id]
  );
  const updatedPo = await dbGet(`SELECT * FROM purchase_orders WHERE id = ?`, [req.params.id]);
  await syncPoPaymentsOnPoMutation(updatedPo, req.user?.full_name || req.user?.email || 'Admin');
  clearServerCache();
  await logAudit(req, 'UPDATE_PO_SCHEDULE', 'PURCHASE_ORDER', ex.po_no, `Cập nhật lịch giao ${ex.po_no}: xác nhận=${nextConf || '—'}, thực nhận=${nextAct || '—'}, PO Cloud=${nextCloud || '—'}`);
  res.json({ ok: true });
}));

merchandiseRouter.get('/api/purchase-orders', requirePerm('merchandise', 'view'), wrap(async (req, res) => {
  const status = String(req.query.status || '').trim();
  const category = String(req.query.po_category || '').trim();
  const sampleFilter = String(req.query.is_sample || '').trim();
  const supplier = String(req.query.supplier || '').trim();
  const q = String(req.query.q || '').trim();
  const limit = Math.max(1, Math.min(200, Number(req.query.limit) || 60));
  const offset = Math.max(0, Number(req.query.offset) || 0);
  const cacheKey = `po:${status}:${category}:${sampleFilter}:${supplier}:${q}:${limit}:${offset}`;
  const cached = getServerCache(cacheKey);
  if (cached) {
    res.setHeader('X-Total-Count', String(cached.total));
    return res.json(cached);
  }

  let where = ` WHERE 1=1`;
  const params = [];
  if (status) { where += ` AND status = ?`; params.push(status); }
  if (category) { where += ` AND po_category = ?`; params.push(category); }
  if (sampleFilter === '1') { where += ` AND COALESCE(is_sample, 0) = 1`; }
  else if (sampleFilter === '0') { where += ` AND COALESCE(is_sample, 0) = 0`; }
  if (supplier && supplier !== 'ALL') { where += ` AND supplier_name = ?`; params.push(supplier); }
  if (q) {
    where += ` AND (po_no LIKE ? OR po_cloud_no LIKE ? OR purchase_slip_no LIKE ? OR supplier_name LIKE ? OR vendor_legal_name LIKE ? OR contract_no LIKE ?)`;
    params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
  }

  const today = getVnIsoDate();
  const [countRow, pos, summaryRow, allPays] = await Promise.all([
    dbGet(`SELECT COUNT(*) as c FROM purchase_orders ${where}`, params),
    dbAll(`SELECT * FROM purchase_orders ${where} ORDER BY po_date DESC, id DESC LIMIT ? OFFSET ?`, [...params, limit, offset]),
    dbGet(`
      SELECT COUNT(*) as total_pos,
             SUM(CASE WHEN status NOT IN ('Completed','Cancelled') THEN 1 ELSE 0 END) as active_pos,
             SUM(CASE WHEN COALESCE(is_sample,0) = 1 AND status != 'Cancelled' THEN 1 ELSE 0 END) as sample_pos,
             SUM(CASE WHEN COALESCE(po_cloud_no,'') = '' AND COALESCE(is_sample,0) = 0 AND status != 'Cancelled' THEN 1 ELSE 0 END) as missing_cloud_pos,
             SUM(CASE WHEN COALESCE(final_inspection_date,'') != '' AND status IN ('Confirmed','Inspecting') THEN 1 ELSE 0 END) as inspecting_pos,
             COALESCE(SUM(CASE WHEN status != 'Cancelled' AND COALESCE(is_sample,0) = 0 THEN total_after_vat ELSE 0 END), 0) as total_value_vnd
      FROM purchase_orders
    `),
    dbAll(`SELECT po_id, po_no, amount_vnd, due_date, status FROM po_payments`),
  ]);

  const paysByPoNo = new Map();
  for (const pay of allPays) {
    const key = String(pay.po_no || '').trim();
    if (!key) continue;
    const arr = paysByPoNo.get(key) || [];
    arr.push(pay);
    paysByPoNo.set(key, arr);
  }

  if (pos.length > 0) {
    const ids = pos.map(p => p.id);
    const ph = ids.map(() => '?').join(',');
    const allItems = await dbAll(`SELECT * FROM purchase_order_items WHERE po_id IN (${ph}) ORDER BY id ASC`, ids);
    const byPo = new Map();
    for (const it of allItems) {
      if (!byPo.has(it.po_id)) byPo.set(it.po_id, []);
      byPo.get(it.po_id).push(it);
    }
    for (const p of pos) {
      p.items = byPo.get(p.id) || [];
      const linkedPays = paysByPoNo.get(String(p.po_no || '').trim()) || [];
      const paidAmt = linkedPays.filter(x => x.status === 'Paid').reduce((s, x) => s + num(x.amount_vnd), 0);
      const unpaidAmt = linkedPays.filter(x => x.status !== 'Paid').reduce((s, x) => s + num(x.amount_vnd), 0);
      const hasOverdue = linkedPays.some(x => x.status !== 'Paid' && x.due_date && x.due_date < today);
      if (Number(p.is_sample)) {
        p.payment_status_agg = 'Sample';
      } else if (linkedPays.length === 0) {
        p.payment_status_agg = 'Unscheduled';
      } else if (unpaidAmt <= 0) {
        p.payment_status_agg = 'Paid';
      } else if (hasOverdue) {
        p.payment_status_agg = 'Overdue';
      } else if (paidAmt > 0) {
        p.payment_status_agg = 'Partial';
      } else {
        p.payment_status_agg = 'Pending';
      }
      p.paid_amount = Math.round(paidAmt);
      p.unpaid_amount = Math.round(unpaidAmt);
    }
  }

  const total = Number(countRow?.c || pos.length);
  res.setHeader('X-Total-Count', String(total));
  const payload = {
    summary: summaryRow || { total_pos: 0, active_pos: 0, inspecting_pos: 0, total_value_vnd: 0 },
    items: pos,
    total,
  };
  res.json(setServerCache(cacheKey, payload, 45000));
}));

merchandiseRouter.get('/api/purchase-orders/:id', requirePerm('merchandise', 'view'), wrap(async (req, res) => {
  const po = await fetchPoWithItems(Number(req.params.id));
  if (!po) return res.status(404).json({ error: 'Không tìm thấy Đơn Đặt Hàng (PO).' });
  res.json(po);
}));

merchandiseRouter.post('/api/purchase-orders', requirePerm('merchandise', 'create'), wrap(async (req, res) => {
  const b = req.body || {};
  const supplierName = String(b.supplier_name || '').trim();
  if (!supplierName) return res.status(400).json({ error: 'Vui lòng nhập Tên Nhà Cung Cấp.' });
  const calc = computePoTotals(b.items, b.vat_rate, b.payment_mode, b.deposit_pct);
  if (calc.items.length === 0) return res.status(400).json({ error: 'Đơn PO phải có ít nhất 1 dòng sản phẩm.' });

  const poDate = String(b.po_date || getVnIsoDate()).trim();
  const poNo = String(b.po_no || '').trim() || (await nextBnPoNo(poDate));
  const isSample = b.is_sample ? 1 : 0;
  const reqDel = String(b.requested_delivery_date || b.delivery_schedule || '').trim();
  const confDel = String(b.confirmed_delivery_date || reqDel || '').trim();
  const actDel = String(b.actual_delivery_date || '').trim();
  const payTermCode = String(b.payment_term_code || '').trim();
  const createdBy = req.user?.full_name || req.user?.email || 'Admin';
  const nowStr = getVnDateTime();

  const ins = await dbRun(
    `INSERT INTO purchase_orders (
      po_no, revision_no, po_date, po_category, contract_no,
      supplier_code, supplier_name, vendor_legal_name, vendor_tax_code,
      vendor_address, vendor_bank_account, vendor_bank_name, vendor_contact,
      ship_to_warehouse, ship_to_address, delivery_schedule, requested_delivery_date,
      confirmed_delivery_date, actual_delivery_date, final_inspection_date,
      po_cloud_no, purchase_slip_no, invoice_no,
      vat_rate, subtotal, vat_amount, total_after_vat,
      payment_mode, payment_term_code, deposit_pct, deposit_amount, balance_amount, payment_terms_note,
      approval_status, status, is_sample, description, approval_file_url, notes, created_by, created_at, updated_at
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      poNo, 1, poDate, String(b.po_category || 'FACTORY').trim(), String(b.contract_no || '').trim(),
      String(b.supplier_code || '').trim(), supplierName,
      String(b.vendor_legal_name || supplierName).trim(), String(b.vendor_tax_code || '').trim(),
      String(b.vendor_address || '').trim(), String(b.vendor_bank_account || '').trim(),
      String(b.vendor_bank_name || '').trim(), String(b.vendor_contact || '').trim(),
      String(b.ship_to_warehouse || '3001').trim(), String(b.ship_to_address || '').trim(),
      confDel || reqDel, reqDel, confDel, actDel, String(b.final_inspection_date || '').trim(),
      String(b.po_cloud_no || '').trim(), String(b.purchase_slip_no || '').trim(), String(b.invoice_no || '').trim(),
      calc.vatRate, calc.subtotal, calc.vatAmount, calc.totalAfterVat,
      calc.paymentMode, payTermCode, calc.depPct, calc.depositAmount, calc.balanceAmount, String(b.payment_terms_note || '').trim(),
      String(b.approval_status || 'Pending').trim(), String(b.status || 'Draft').trim(), isSample,
      String(b.description || '').trim(), String(b.approval_file_url || '').trim(),
      String(b.notes || '').trim(), createdBy, nowStr, nowStr,
    ]
  );
  const poId = Number(ins.lastInsertRowid);
  await dbBatch(
    calc.items.map(it => ({
      sql: `INSERT INTO purchase_order_items (po_id, product_code, barcode, product_name, image_url, unit, qty, received_qty, unit_price, discount_pct, unit_price_after_disc, vat_rate, line_total, remark)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      args: [poId, it.product_code, it.barcode, it.product_name, it.image_url, it.unit, it.qty, it.received_qty, it.unit_price, it.discount_pct, it.unit_price_after_disc, it.vat_rate, it.line_total, it.remark],
    }))
  );
  const createdPo = await fetchPoWithItems(poId);
  await syncPoPaymentsOnPoMutation(createdPo, createdBy);
  clearServerCache();
  await logAudit(req, 'CREATE_PO', 'PO', poNo, `Tạo ${isSample ? 'Đơn Hàng Mẫu' : 'Đơn Đặt Hàng'} ${poNo} (${supplierName}) — ${calc.totalAfterVat.toLocaleString('vi-VN')} đ`, null, { po_no: poNo, is_sample: isSample, total_after_vat: calc.totalAfterVat });
  res.json({ ok: true, po: createdPo });
}));

merchandiseRouter.put('/api/purchase-orders/:id', requirePerm('merchandise', 'update'), wrap(async (req, res) => {
  const poId = Number(req.params.id);
  const existing = await fetchPoWithItems(poId);
  if (!existing) return res.status(404).json({ error: 'Không tìm thấy Đơn Đặt Hàng (PO).' });

  const b = req.body || {};
  const supplierName = String(b.supplier_name || existing.supplier_name).trim();
  const calc = computePoTotals(b.items, b.vat_rate ?? existing.vat_rate, b.payment_mode ?? existing.payment_mode, b.deposit_pct ?? existing.deposit_pct);
  if (calc.items.length === 0) return res.status(400).json({ error: 'Đơn PO phải có ít nhất 1 dòng sản phẩm.' });

  const nextRev = b.bump_revision ? (Number(existing.revision_no) || 1) + 1 : (Number(existing.revision_no) || 1);
  const nowStr = getVnDateTime();
  const nextIsSample = b.is_sample !== undefined ? (b.is_sample ? 1 : 0) : (Number(existing.is_sample) ? 1 : 0);
  const nextReqDel = b.requested_delivery_date !== undefined ? String(b.requested_delivery_date).trim() : (existing.requested_delivery_date || '');
  const nextConfDel = b.confirmed_delivery_date !== undefined ? String(b.confirmed_delivery_date).trim() : (existing.confirmed_delivery_date || b.delivery_schedule || existing.delivery_schedule || '');
  const nextActDel = b.actual_delivery_date !== undefined ? String(b.actual_delivery_date).trim() : (existing.actual_delivery_date || '');
  const nextStatus = b.status !== undefined
    ? String(b.status).trim()
    : (nextActDel && !['Delivered', 'Completed'].includes(existing.status) ? 'Delivered' : existing.status);

  await dbRun(
    `UPDATE purchase_orders SET
      po_no=?, revision_no=?, po_date=?, po_category=?, contract_no=?,
      supplier_code=?, supplier_name=?, vendor_legal_name=?, vendor_tax_code=?,
      vendor_address=?, vendor_bank_account=?, vendor_bank_name=?, vendor_contact=?,
      ship_to_warehouse=?, ship_to_address=?, delivery_schedule=?, requested_delivery_date=?,
      confirmed_delivery_date=?, actual_delivery_date=?, final_inspection_date=?,
      po_cloud_no=?, purchase_slip_no=?, invoice_no=?,
      vat_rate=?, subtotal=?, vat_amount=?, total_after_vat=?,
      payment_mode=?, payment_term_code=?, deposit_pct=?, deposit_amount=?, balance_amount=?, payment_terms_note=?,
      approval_status=?, status=?, is_sample=?, description=?, approval_file_url=?, notes=?, updated_at=?
     WHERE id=?`,
    [
      String(b.po_no || existing.po_no).trim(), nextRev,
      String(b.po_date ?? existing.po_date).trim(), String(b.po_category ?? existing.po_category).trim(),
      String(b.contract_no ?? existing.contract_no).trim(), String(b.supplier_code ?? existing.supplier_code).trim(),
      supplierName, String(b.vendor_legal_name ?? existing.vendor_legal_name).trim(),
      String(b.vendor_tax_code ?? existing.vendor_tax_code).trim(), String(b.vendor_address ?? existing.vendor_address).trim(),
      String(b.vendor_bank_account ?? existing.vendor_bank_account).trim(), String(b.vendor_bank_name ?? existing.vendor_bank_name).trim(),
      String(b.vendor_contact ?? existing.vendor_contact).trim(), String(b.ship_to_warehouse ?? existing.ship_to_warehouse).trim(),
      String(b.ship_to_address ?? existing.ship_to_address).trim(), nextConfDel || nextReqDel || String(b.delivery_schedule ?? existing.delivery_schedule).trim(),
      nextReqDel, nextConfDel, nextActDel, String(b.final_inspection_date ?? existing.final_inspection_date).trim(),
      String(b.po_cloud_no ?? existing.po_cloud_no ?? '').trim(),
      String(b.purchase_slip_no ?? existing.purchase_slip_no ?? '').trim(),
      String(b.invoice_no ?? existing.invoice_no ?? '').trim(),
      calc.vatRate, calc.subtotal, calc.vatAmount, calc.totalAfterVat,
      calc.paymentMode, String(b.payment_term_code ?? existing.payment_term_code ?? '').trim(),
      calc.depPct, calc.depositAmount, calc.balanceAmount,
      String(b.payment_terms_note ?? existing.payment_terms_note).trim(),
      String(b.approval_status ?? existing.approval_status ?? 'Pending').trim(),
      nextStatus, nextIsSample,
      String(b.description ?? existing.description ?? '').trim(),
      String(b.approval_file_url ?? existing.approval_file_url ?? '').trim(),
      String(b.notes ?? existing.notes).trim(),
      nowStr, poId,
    ]
  );
  await dbBatch([
    { sql: `DELETE FROM purchase_order_items WHERE po_id = ?`, args: [poId] },
    ...calc.items.map(it => ({
      sql: `INSERT INTO purchase_order_items (po_id, product_code, barcode, product_name, image_url, unit, qty, received_qty, unit_price, discount_pct, unit_price_after_disc, vat_rate, line_total, remark)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      args: [poId, it.product_code, it.barcode, it.product_name, it.image_url, it.unit, it.qty, it.received_qty, it.unit_price, it.discount_pct, it.unit_price_after_disc, it.vat_rate, it.line_total, it.remark],
    })),
  ]);
  const updatedPo = await fetchPoWithItems(poId);
  await syncPoPaymentsOnPoMutation(updatedPo, req.user?.full_name || req.user?.email || 'Admin');
  clearServerCache();
  await logAudit(req, 'UPDATE_PO', 'PO', existing.po_no, `Cập nhật ${existing.po_no} (Rev v${nextRev})`, { revision_no: existing.revision_no, total_after_vat: existing.total_after_vat }, { revision_no: nextRev, total_after_vat: calc.totalAfterVat });
  res.json({ ok: true, po: updatedPo });
}));

merchandiseRouter.put('/api/purchase-orders/:id/status', requirePerm('merchandise', 'update'), wrap(async (req, res) => {
  const poId = Number(req.params.id);
  const existing = await dbGet(`SELECT * FROM purchase_orders WHERE id = ?`, [poId]);
  if (!existing) return res.status(404).json({ error: 'Không tìm thấy Đơn Đặt Hàng (PO).' });

  const b = req.body || {};
  const nextStatus = b.status !== undefined ? String(b.status).trim() : existing.status;
  const depPaid = b.deposit_paid !== undefined ? (b.deposit_paid ? 1 : 0) : existing.deposit_paid;
  const depDate = b.deposit_paid_date !== undefined ? String(b.deposit_paid_date || '') : (depPaid && !existing.deposit_paid_date ? getVnIsoDate() : existing.deposit_paid_date);
  const balPaid = b.balance_paid !== undefined ? (b.balance_paid ? 1 : 0) : existing.balance_paid;
  const balDate = b.balance_paid_date !== undefined ? String(b.balance_paid_date || '') : (balPaid && !existing.balance_paid_date ? getVnIsoDate() : existing.balance_paid_date);

  await dbRun(
    `UPDATE purchase_orders SET
      status=?, final_inspection_date=?, delivery_schedule=?,
      deposit_paid=?, deposit_paid_date=?, balance_paid=?, balance_paid_date=?, updated_at=?
     WHERE id=?`,
    [
      nextStatus,
      b.final_inspection_date !== undefined ? String(b.final_inspection_date || '') : existing.final_inspection_date,
      b.delivery_schedule !== undefined ? String(b.delivery_schedule || '') : existing.delivery_schedule,
      depPaid, depDate, balPaid, balDate, getVnDateTime(), poId,
    ]
  );

  if (Array.isArray(b.items) && b.items.length > 0) {
    await dbBatch(
      b.items
        .filter(it => it && it.id)
        .map(it => ({
          sql: `UPDATE purchase_order_items SET received_qty = ? WHERE id = ? AND po_id = ?`,
          args: [Math.max(0, Number(it.received_qty) || 0), Number(it.id), poId],
        }))
    );
  }
  clearServerCache();
  await logAudit(req, 'UPDATE_PO_STATUS', 'PO', existing.po_no, `Cập nhật trạng thái ${existing.po_no}: ${nextStatus}`, { status: existing.status }, { status: nextStatus, deposit_paid: depPaid, balance_paid: balPaid });
  res.json({ ok: true, po: await fetchPoWithItems(poId) });
}));

merchandiseRouter.post('/api/purchase-orders/:id/create-nk-slip', requireAnyPerm(['merchandise', 'update'], ['warehouse', 'create']), wrap(async (req, res) => {
  const poId = Number(req.params.id);
  const po = await fetchPoWithItems(poId);
  if (!po) return res.status(404).json({ error: 'Không tìm thấy Đơn Đặt Hàng (PO).' });
  if (po.ref_nk_slip_no) {
    const existSlip = await dbGet(`SELECT id, slip_no FROM warehouse_slips WHERE slip_no = ?`, [po.ref_nk_slip_no]);
    if (existSlip) return res.json({ ok: true, existed: true, slip_id: existSlip.id, slip_no: existSlip.slip_no });
  }

  const slipNo = await nextSlipNo('NK');
  const todayIso = getVnIsoDate();
  const whCode = po.ship_to_warehouse === '9005' ? '9005' : (po.ship_to_warehouse || '3001');
  const ins = await dbRun(
    `INSERT INTO warehouse_slips (slip_no, slip_type, slip_date, expected_date, expected_time, warehouse_code, partner_name, carrier, purpose, ref_invoice, notes, cutoff_warning, status)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      slipNo, 'NK', todayIso, todayIso, '09:00', whCode,
      po.supplier_name, 'NCC Giao trực tiếp', `Nhập hàng NCC theo ${po.po_no}`, po.po_no,
      `Tạo tự động từ ${po.po_no} (${po.vendor_legal_name || po.supplier_name})`, '', 'Draft',
    ]
  );
  const slipId = Number(ins.lastInsertRowid);
  await dbBatch(
    (po.items || []).map(it => ({
      sql: `INSERT INTO warehouse_slip_items (slip_id, barcode, product_name, unit, qty) VALUES (?,?,?,?,?)`,
      args: [slipId, it.barcode || 'CUSTOM', it.product_name, it.unit || 'Cái', Math.max(1, Number(it.qty) || 1)],
    }))
  );
  await dbRun(`UPDATE purchase_orders SET ref_nk_slip_no = ?, updated_at = ? WHERE id = ?`, [slipNo, getVnDateTime(), poId]);
  clearServerCache();
  await logAudit(req, 'CREATE_NK_FROM_PO', 'PO', po.po_no, `Tạo phiếu Nhập Kho ${slipNo} từ ${po.po_no}`, null, { slip_no: slipNo, warehouse_code: whCode });
  res.json({ ok: true, slip_id: slipId, slip_no: slipNo });
}));

merchandiseRouter.delete('/api/purchase-orders/:id', requirePerm('merchandise', 'delete'), wrap(async (req, res) => {
  const poId = Number(req.params.id);
  const existing = await dbGet(`SELECT * FROM purchase_orders WHERE id = ?`, [poId]);
  if (!existing) return res.status(404).json({ error: 'Không tìm thấy Đơn Đặt Hàng (PO).' });
  if (existing.status !== 'Draft' && existing.status !== 'Cancelled') {
    return res.status(400).json({ error: 'Chỉ được xóa PO đang ở trạng thái Draft hoặc Cancelled.' });
  }
  await dbBatch([
    { sql: `DELETE FROM purchase_order_items WHERE po_id = ?`, args: [poId] },
    { sql: `DELETE FROM purchase_orders WHERE id = ?`, args: [poId] },
  ]);
  clearServerCache();
  await logAudit(req, 'DELETE_PO', 'PO', existing.po_no, `Xóa PO ${existing.po_no}`, existing, null);
  res.json({ ok: true });
}));

// ─── MERCHANDISE SUPPLIER DIRECTORY ────────────────────────────
const SUPPLIER_SUMMARY_COLS = `code, name, partner_type, category, legal_name, name_en, sub_code, representative_name, tax_code, address, sales_pic, sales_tel, sales_fax_email, acc_pic, acc_tel, acc_fax_email, receipt_of_order, payment_terms, payment_mode, contract_no, contract_signed_date, order_channel, shelf_life_req, bank_name, bank_branch, bank_account, bank_account_holder, contact_info, notes`;

merchandiseRouter.get('/api/merchandise/suppliers', requirePerm('merchandise', 'view'), wrap(async (req, res) => {
  const includeLogistics = req.query.include_logistics === '1';
  const summary = req.query.summary === '1';
  const cacheKey = `suppliers:${includeLogistics ? 'all' : 'trade'}:${summary ? 'sum' : 'full'}`;
  const cached = getServerCache(cacheKey);
  if (cached) return res.json(cached);

  const selectCols = summary ? SUPPLIER_SUMMARY_COLS : '*';
  const [partners, skuStats, poStats] = await Promise.all([
    dbAll(
      includeLogistics
        ? `SELECT ${selectCols} FROM partners ORDER BY partner_type, name ASC`
        : `SELECT ${selectCols} FROM partners WHERE UPPER(COALESCE(partner_type, 'TRADING')) NOT IN ('CARRIER', '3PL') ORDER BY name ASC`
    ),
    dbAll(`SELECT COALESCE(NULLIF(TRIM(supplier_code), ''), '') as supplier_code, supplier_name, COUNT(*) as sku_count FROM products WHERE item_type = 'PRODUCT' GROUP BY supplier_code, supplier_name`),
    dbAll(`SELECT supplier_code, supplier_name, COUNT(*) as po_count, ROUND(COALESCE(SUM(total_after_vat), 0), 0) as total_po_vnd FROM purchase_orders WHERE status != 'Cancelled' GROUP BY supplier_code, supplier_name`),
  ]);

  const skuByCode = new Map();
  const skuByName = new Map();
  for (const s of skuStats) {
    if (s.supplier_code) skuByCode.set(String(s.supplier_code).trim(), (skuByCode.get(String(s.supplier_code).trim()) || 0) + Number(s.sku_count || 0));
    const nk = String(s.supplier_name || '').trim().toLowerCase();
    if (nk) skuByName.set(nk, (skuByName.get(nk) || 0) + Number(s.sku_count || 0));
  }

  const poByCode = new Map();
  const poByName = new Map();
  for (const p of poStats) {
    if (p.supplier_code) {
      const cur = poByCode.get(String(p.supplier_code).trim()) || { po_count: 0, total_po_vnd: 0 };
      cur.po_count += Number(p.po_count || 0);
      cur.total_po_vnd += Number(p.total_po_vnd || 0);
      poByCode.set(String(p.supplier_code).trim(), cur);
    }
    const nk = String(p.supplier_name || '').trim().toLowerCase();
    if (nk) {
      const cur = poByName.get(nk) || { po_count: 0, total_po_vnd: 0 };
      cur.po_count += Number(p.po_count || 0);
      cur.total_po_vnd += Number(p.total_po_vnd || 0);
      poByName.set(nk, cur);
    }
  }

  const rows = partners.map(pt => {
    const c = String(pt.code || '').trim();
    const nk = String(pt.name || '').trim().toLowerCase();
    const skuCount = skuByCode.get(c) || skuByName.get(nk) || 0;
    const poInfo = poByCode.get(c) || poByName.get(nk) || { po_count: 0, total_po_vnd: 0 };
    const profileFieldsFilled = [pt.legal_name, pt.tax_code, pt.address, pt.sales_pic || pt.acc_pic || pt.receipt_of_order, pt.contract_no || pt.representative_name, pt.bank_account].filter(x => String(x || '').trim()).length;
    return {
      ...pt,
      sku_count: skuCount,
      po_count: poInfo.po_count,
      total_po_vnd: poInfo.total_po_vnd,
      profile_completeness: Math.round((profileFieldsFilled / 6) * 100),
    };
  });

  res.json(setServerCache(cacheKey, rows, 60000));
}));

// Static /export MUST stay before /:code (CS-005)
merchandiseRouter.get('/api/merchandise/suppliers/export', requirePerm('merchandise', 'export'), wrap(async (_req, res) => {
  const rows = await dbAll(`SELECT * FROM partners WHERE UPPER(COALESCE(partner_type, 'TRADING')) NOT IN ('CARRIER', '3PL') ORDER BY name ASC`);
  const sheetRows = rows.map((p, i) => ({
    'No.': i + 1,
    'Code': p.code,
    'Sub Code': p.sub_code,
    'Brand Name': p.name,
    'Type': p.partner_type,
    'Category': p.category,
    'COMPANY PROFILE (Legal Name VN)': p.legal_name,
    'Legal Name (EN)': p.name_en,
    'NAME OF REPRESENTATIVE': p.representative_name,
    'POSTAL CODE': p.postal_code,
    'ADDRESS (Head Office)': p.address,
    'TEL': p.tel,
    'FAX': p.fax,
    'DATE OF ESTABLISHMENT': p.establishment_date,
    'TOTAL EMPLOYEES': p.total_employees,
    'CAPITAL': p.capital,
    'ANNUAL SALES': p.annual_sales,
    'NET INCOME': p.net_income,
    'MAIN PRODUCT LINE': p.main_product_line,
    'MAIN BANK': p.main_bank,
    'TAX CODE': p.tax_code,
    'IPO': p.ipo_info,
    'SALES POSTAL CODE': p.sales_postal_code,
    'SALES ADDRESS': p.sales_address,
    'SALES DEPT': p.sales_dept_name,
    'SALES PIC': p.sales_pic,
    'SALES TEL': p.sales_tel,
    'SALES FAX/EMAIL': p.sales_fax_email,
    'ACC POSTAL CODE': p.acc_postal_code,
    'ACC ADDRESS': p.acc_address,
    'ACC DEPT': p.acc_dept_name,
    'ACC PIC': p.acc_pic,
    'ACC TEL': p.acc_tel,
    'ACC FAX/EMAIL': p.acc_fax_email,
    'RECEIPT OF ORDER (Email)': p.receipt_of_order,
    'ORDER CHANNEL': p.order_channel,
    'DELIVERY': p.delivery_terms,
    'PRODUCT EXPIRATION DATE': p.shelf_life_req,
    'PAYMENT TERM': p.payment_terms,
    'PAYMENT MODE': p.payment_mode,
    'CONTRACT NO': p.contract_no,
    'CONTRACT SIGNED DATE': p.contract_signed_date,
    'SWIFT CODE': p.swift_code,
    'BANK NAME': p.bank_name,
    'BRANCH NAME': p.bank_branch,
    'ACCOUNT No.': p.bank_account,
    'BRANCH ADDRESS': p.bank_branch_address,
    'NAME OF ACCOUNT HOLDER': p.bank_account_holder,
    'NOTES': p.notes,
  }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(sheetRows), 'Suppliers_Master');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  res.setHeader('Content-Disposition', `attachment; filename="Benom_Suppliers_Directory_${getVnIsoDate()}.xlsx"`);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.send(buf);
}));

merchandiseRouter.get('/api/merchandise/suppliers/:code', requirePerm('merchandise', 'view'), wrap(async (req, res) => {
  const code = String(req.params.code || '').trim();
  const row = await dbGet(`SELECT * FROM partners WHERE code = ?`, [code]);
  if (!row) return res.status(404).json({ error: 'Không tìm thấy Nhà Cung Cấp.' });
  res.json(row);
}));

merchandiseRouter.post('/api/merchandise/suppliers', requirePerm('merchandise', 'create'), wrap(async (req, res) => {
  const name = String(req.body?.name || req.body?.legal_name || '').trim();
  let code = String(req.body?.code || '').trim();
  if (!name) return res.status(400).json({ error: 'Vui lòng nhập Tên Nhà Cung Cấp.' });
  if (!code) {
    const existingAll = await dbAll(`SELECT code FROM partners WHERE code LIKE 'SUP-%'`);
    let maxN = 100;
    for (const r of existingAll) {
      const m = String(r.code || '').match(/^SUP-(\d+)$/);
      if (m) maxN = Math.max(maxN, Number(m[1]));
    }
    code = `SUP-${maxN + 1}`;
  }
  const existing = await dbGet(`SELECT * FROM partners WHERE code = ?`, [code]);
  if (existing) return res.status(400).json({ error: `Mã Nhà Cung Cấp ${code} đã tồn tại.` });

  const data = sanitizeSupplierPayload({ ...req.body, name });
  const cols = ['code', ...SUPPLIER_EXT_FIELDS];
  await dbRun(
    `INSERT INTO partners (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`,
    [code, ...SUPPLIER_EXT_FIELDS.map(f => data[f])]
  );
  clearServerCache();
  await logAudit(req, 'CREATE_SUPPLIER', 'PARTNER', code, `Thêm Nhà Cung Cấp ${data.name} (${code})`, null, { code, ...data });
  res.json({ ok: true, supplier: { code, ...data } });
}));

merchandiseRouter.put('/api/merchandise/suppliers/:code', requirePerm('merchandise', 'update'), wrap(async (req, res) => {
  const code = String(req.params.code || '').trim();
  try {
    const { before, supplier } = await upsertSupplier(code, req.body);
    await logAudit(req, 'UPDATE_SUPPLIER', 'PARTNER', code, `Cập nhật hồ sơ NCC ${supplier.name} (${code})`, before, supplier);
    res.json({ ok: true, supplier });
  } catch (err) {
    res.status(err.statusCode || 400).json({ error: err.message });
  }
}));

merchandiseRouter.delete('/api/merchandise/suppliers/:code', requirePerm('merchandise', 'delete'), wrap(async (req, res) => {
  const code = String(req.params.code || '').trim();
  const existing = await dbGet(`SELECT * FROM partners WHERE code = ?`, [code]);
  if (!existing) return res.status(404).json({ error: 'Không tìm thấy Nhà Cung Cấp.' });
  const linkedPo = await dbGet(`SELECT COUNT(*) as c FROM purchase_orders WHERE supplier_code = ? OR LOWER(supplier_name) = LOWER(?)`, [code, existing.name]);
  if (Number(linkedPo?.c || 0) > 0) {
    return res.status(400).json({ error: `Nhà Cung Cấp ${existing.name} đang gắn với ${linkedPo.c} Đơn PO — vui lòng chuyển Loại sang DISCONTINUE thay vì xóa.` });
  }
  await dbRun(`DELETE FROM partners WHERE code = ?`, [code]);
  clearServerCache();
  await logAudit(req, 'DELETE_SUPPLIER', 'PARTNER', code, `Xóa Nhà Cung Cấp ${existing.name} (${code})`, existing, null);
  res.json({ ok: true });
}));

merchandiseRouter.post('/api/merchandise/suppliers/import-csv', requirePerm('merchandise', 'export'), upload.single('file'), wrap(async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Chưa chọn file CSV Bảng Thông Tin NCC.' });
  const rows = parseFullCsvText(req.file.buffer.toString('utf8'));
  const legacyHdrIdx = rows.findIndex(r =>
    r.some(c => /COMPANY PROFILE/i.test(c)) && r.some(c => /TAX CODE/i.test(c))
  );
  const stdHdrIdx = rows.findIndex(r =>
    r.some(c => /SHORT NAME|SUPPLIER CODE/i.test(c)) && r.some(c => /NAME \(VN\)|TAX CODE/i.test(c))
  );
  const hdrIdx = legacyHdrIdx >= 0 ? legacyHdrIdx : stdHdrIdx;
  if (hdrIdx < 0) {
    return res.status(400).json({ error: 'File CSV không khớp mẫu NCC (cần COMPANY PROFILE + TAX CODE hoặc SUPPLIER CODE / SHORT NAME / NAME (VN) + TAX CODE).' });
  }
  const isStandardSheet = legacyHdrIdx < 0;
  const hdr = rows[hdrIdx].map(c => String(c || '').replace(/\s+/g, ' ').trim().toUpperCase());
  const findCol = (needle, from = 0) => hdr.findIndex((h, i) => i >= from && h.includes(needle));
  const pick = (r, i) => (i >= 0 && i < r.length ? String(r[i] || '').replace(/\s*\n\s*/g, '; ').trim() : '');
  const cleanTax = v => (/^\d{9}$/.test(v) ? `0${v}` : v);
  const cleanBankNo = v => String(v || '').replace(/\s*\(VND\)\s*$/i, '').trim();
  const dedupeEmailList = v => Array.from(new Set(String(v || '').split(';').map(s => s.trim()).filter(Boolean))).join('; ');

  const existingPartners = await dbAll(`SELECT * FROM partners`);
  const byCode = new Map(existingPartners.map(p => [String(p.code || '').trim(), p]));
  const byTax = new Map(existingPartners.filter(p => p.tax_code).map(p => [String(p.tax_code).trim(), p]));
  const byLegal = new Map(existingPartners.filter(p => p.legal_name).map(p => [String(p.legal_name).trim().toLowerCase(), p]));
  const byName = new Map(existingPartners.map(p => [String(p.name || '').trim().toLowerCase(), p]));

  let inserted = 0, updated = 0, skipped = 0;
  let nextSupSeq = 100;
  for (const p of existingPartners) {
    const m = String(p.code || '').match(/^SUP-(\d+)$/i);
    if (m) nextSupSeq = Math.max(nextSupSeq, Number(m[1]));
  }

  const cols = ['code', ...SUPPLIER_EXT_FIELDS];
  const updates = SUPPLIER_EXT_FIELDS.map(f => `${f} = excluded.${f}`).join(', ');
  const upsertSql = `INSERT INTO partners (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')}) ON CONFLICT(code) DO UPDATE SET ${updates}`;
  const batchStmts = [];

  if (isStandardSheet) {
    const cCode = findCol('SUPPLIER CODE');
    const cSub = findCol('SUB CODE');
    const cShort = findCol('SHORT NAME');
    const cNameVn = findCol('NAME (VN)');
    const cNameEn = findCol('NAME (EN)');
    const cAddr = findCol('ADRESS') >= 0 ? findCol('ADRESS') : findCol('ADDRESS');
    const cClass = findCol('CLASSSIFY') >= 0 ? findCol('CLASSSIFY') : findCol('CLASSIFY');
    const cLine = findCol('PRODUCT LINE');
    const cTax = findCol('TAX CODE');
    const cContract = findCol('CONTRACT CODE');
    const cSigned = findCol('SIGNED DATE');
    const cOrder = findCol('ĐẶT HÀNG');
    const cExp = findCol('EXPIRATION DATE');
    const cStk = findCol('STK');
    const cBank = findCol('NGÂN HÀNG');
    const cEmail = findCol('EMAIL');
    const cNote = findCol('GHI CHÚ');

    for (let i = hdrIdx + 1; i < rows.length; i++) {
      const r = rows[i];
      const rawCode = pick(r, cCode);
      const shortName = pick(r, cShort);
      const legalName = pick(r, cNameVn);
      const tax = cleanTax(pick(r, cTax));
      if (!shortName && !legalName) { skipped++; continue; }

      let matched = (rawCode && byCode.get(rawCode))
        || (tax && byTax.get(tax))
        || (legalName && byLegal.get(legalName.toLowerCase()))
        || (shortName && byName.get(shortName.toLowerCase()));
      if (!matched && legalName.includes('GỐM NGHỆ')) matched = byCode.get('100891');
      if (!matched && shortName.toUpperCase().includes('MAISON')) matched = byCode.get('100866');

      const code = rawCode || matched?.code || `SUP-${++nextSupSeq}`;
      const clsRaw = pick(r, cClass).toLowerCase();
      const partnerType = clsRaw.includes('manufactur') || clsRaw.includes('factory') ? 'FACTORY' : 'TRADING';
      const emails = dedupeEmailList(pick(r, cEmail));
      const stk = cleanBankNo(pick(r, cStk));
      const bank = pick(r, cBank);
      const pLine = pick(r, cLine);

      const payload = sanitizeSupplierPayload({
        name: shortName || matched?.name || legalName,
        sub_code: pick(r, cSub) || matched?.sub_code || '',
        partner_type: partnerType,
        category: matched?.category || pLine || '',
        legal_name: legalName || matched?.legal_name || '',
        name_en: pick(r, cNameEn) || matched?.name_en || '',
        address: pick(r, cAddr) || matched?.address || '',
        main_product_line: pLine || matched?.main_product_line || '',
        tax_code: tax || matched?.tax_code || '',
        contract_no: pick(r, cContract) || matched?.contract_no || '',
        contract_signed_date: pick(r, cSigned) || matched?.contract_signed_date || '',
        order_channel: pick(r, cOrder) || matched?.order_channel || '',
        shelf_life_req: pick(r, cExp) || matched?.shelf_life_req || '',
        bank_account: stk || matched?.bank_account || '',
        bank_name: bank || matched?.bank_name || '',
        main_bank: (stk || bank) ? [stk, bank].filter(Boolean).join(' - ') : (matched?.main_bank || ''),
        receipt_of_order: emails || matched?.receipt_of_order || '',
        sales_fax_email: matched?.sales_fax_email || emails || '',
        notes: pick(r, cNote) || matched?.notes || '',
      }, matched);

      batchStmts.push({ sql: upsertSql, args: [code, ...SUPPLIER_EXT_FIELDS.map(f => payload[f])] });
      if (matched) updated++;
      else inserted++;
    }
  } else {
    const cCompany = findCol('COMPANY PROFILE');
    const cRep = findCol('NAME OF REPRESENTATIVE');
    const cPostal = findCol('POSTAL CODE', cCompany);
    const cAddr = findCol('ADDRESS', cCompany);
    const cTel = findCol('TEL', cCompany);
    const cFax = findCol('FAX', cCompany);
    const cEst = findCol('DATE OF THE ESTABLISHMENT');
    const cEmp = findCol('TOTAL EMPLOYEES');
    const cCap = findCol('CAPITAL');
    const cSales = findCol('ANNUAL SALES');
    const cNet = findCol('NET INCOME');
    const cProd = findCol('MAIN PRODUCT LINE');
    const cMainBank = findCol('MAIN BANK');
    const cTax = findCol('TAX CODE');
    const cIpo = findCol('IPO');

    const cSalesPostal = cIpo >= 0 ? findCol('POSTAL CODE', cIpo) : -1;
    const cSalesAddr = cSalesPostal >= 0 ? findCol('ADDRESS', cSalesPostal) : -1;
    const cSalesDept = cSalesPostal >= 0 ? findCol('NAME OF DEPT', cSalesPostal) : -1;
    const cSalesPic = cSalesPostal >= 0 ? findCol('PERSON IN CHARGE', cSalesPostal) : -1;
    const cSalesTel = cSalesPostal >= 0 ? findCol('TEL', cSalesPostal) : -1;
    const cSalesFax = cSalesPostal >= 0 ? findCol('FAX', cSalesPostal) : -1;

    const cAccPostal = cSalesFax >= 0 ? findCol('POSTAL CODE', cSalesFax) : -1;
    const cAccAddr = cAccPostal >= 0 ? findCol('ADDRESS', cAccPostal) : -1;
    const cAccDept = cAccPostal >= 0 ? findCol('NAME OF DEPT', cAccPostal) : -1;
    const cAccPic = cAccPostal >= 0 ? findCol('PERSON IN CHARGE', cAccPostal) : -1;
    const cAccTel = cAccPostal >= 0 ? findCol('TEL', cAccPostal) : -1;
    const cAccFax = cAccPostal >= 0 ? findCol('FAX', cAccPostal) : -1;

    const cReceipt = findCol('RECEIPT OF ORDER');
    const cDelivery = findCol('DELIVERY');
    const cPayTerm = findCol('PAYMENT TERM');
    const cPayMode = findCol('PAYMENT MODE');
    const cSwift = findCol('SWIFT CODE');
    const cBankName = findCol('BANK NAME');
    const cBranch = findCol('BRANCH NAME');
    const cAccNo = findCol('ACCOUNT NO');
    const cBranchAddr = findCol('BRANCH ADDRESS');
    const cAccHolder = findCol('ACCOUNT HOLDER');

    for (let i = hdrIdx + 1; i < rows.length; i++) {
      const r = rows[i];
      const company = pick(r, cCompany);
      const tax = cleanTax(pick(r, cTax));
      if (!company || /^(mẫu|không tìm thấy)/i.test(company) || (tax === '14' && company === 'Mẫu 1')) {
        skipped++;
        continue;
      }

      let matched = (tax && byTax.get(tax)) || byLegal.get(company.toLowerCase()) || byName.get(company.toLowerCase());
      if (!matched) {
        const compNorm = company.toLowerCase();
        matched = existingPartners.find(p => {
          const pn = String(p.name || '').toLowerCase();
          return pn.length >= 4 && (compNorm.includes(pn) || (pn.includes('gaia') && compNorm.includes('an do')) || (pn.includes('bee') && compNorm.includes('bees4life')));
        });
      }

      const code = matched?.code || `SUP-${++nextSupSeq}`;
      const shortName = matched?.name || company.replace(/\s+(COMPANY LIMITED|CO\.,?\s*LTD|CORPORATION|JOINT STOCK COMPANY|BUSINESS HOUSEHOLD)$/i, '').trim();
      const payload = sanitizeSupplierPayload({
        name: shortName,
        partner_type: matched?.partner_type || 'TRADING',
        category: matched?.category || '',
        legal_name: company,
        representative_name: pick(r, cRep),
        postal_code: pick(r, cPostal),
        address: pick(r, cAddr),
        tel: pick(r, cTel),
        fax: pick(r, cFax),
        establishment_date: pick(r, cEst),
        total_employees: pick(r, cEmp),
        capital: pick(r, cCap),
        annual_sales: pick(r, cSales),
        net_income: pick(r, cNet),
        main_product_line: pick(r, cProd),
        main_bank: pick(r, cMainBank),
        tax_code: tax,
        ipo_info: pick(r, cIpo),
        sales_postal_code: pick(r, cSalesPostal),
        sales_address: pick(r, cSalesAddr),
        sales_dept_name: pick(r, cSalesDept),
        sales_pic: pick(r, cSalesPic),
        sales_tel: pick(r, cSalesTel),
        sales_fax_email: pick(r, cSalesFax),
        acc_postal_code: pick(r, cAccPostal),
        acc_address: pick(r, cAccAddr),
        acc_dept_name: pick(r, cAccDept),
        acc_pic: pick(r, cAccPic),
        acc_tel: pick(r, cAccTel),
        acc_fax_email: pick(r, cAccFax),
        receipt_of_order: pick(r, cReceipt),
        delivery_terms: pick(r, cDelivery),
        payment_terms: pick(r, cPayTerm) || matched?.payment_terms || '',
        payment_mode: pick(r, cPayMode),
        swift_code: pick(r, cSwift),
        bank_name: pick(r, cBankName),
        bank_branch: pick(r, cBranch),
        bank_account: cleanBankNo(pick(r, cAccNo)),
        bank_branch_address: pick(r, cBranchAddr),
        bank_account_holder: pick(r, cAccHolder),
      }, matched);

      batchStmts.push({ sql: upsertSql, args: [code, ...SUPPLIER_EXT_FIELDS.map(f => payload[f])] });
      if (matched) updated++;
      else inserted++;
    }
  }

  for (let i = 0; i < batchStmts.length; i += 100) {
    await dbBatch(batchStmts.slice(i, i + 100));
  }

  clearServerCache();
  await logAudit(req, 'IMPORT_SUPPLIERS_CSV', 'PARTNER', 'CSV', `Nạp CSV Bảng Thông Tin NCC: thêm ${inserted}, cập nhật ${updated}, bỏ qua ${skipped}`);
  res.json({ ok: true, inserted, updated, skipped });
}));

// ═════════════════════════════════════════════════════════════════════════════
// benom hub 2.2 — PRODUCT DEVELOP COMPLETE (AP/Contracts, Clearance, NPD)
// ═════════════════════════════════════════════════════════════════════════════

async function nextSeqDocNo(table, col, prefix) {
  const ym = getVnIsoDate().slice(0, 7).replace('-', '');
  const fullPrefix = `${prefix}-${ym}-`;
  const row = await dbGet(`SELECT ${col} as code FROM ${table} WHERE ${col} LIKE ? ORDER BY ${col} DESC LIMIT 1`, [`${fullPrefix}%`]);
  const lastSeq = row?.code ? Number(String(row.code).slice(fullPrefix.length)) || 0 : 0;
  return `${fullPrefix}${String(lastSeq + 1).padStart(3, '0')}`;
}

function addDaysIso(isoDate, days) {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// ─── 1. SUPPLIER AP AGING & CONTRACTS / NDA / COMPLIANCE DOCS ───
merchandiseRouter.get('/api/merchandise/ap-overview', requireAnyPerm(['merchandise.ap', 'view'], ['merchandise.suppliers', 'view'], ['merchandise', 'view']), wrap(async (_req, res) => {
  const cached = getServerCache('merch:ap-overview');
  if (cached) return res.json(cached);

  const today = getVnIsoDate();
  const in7d = addDaysIso(today, 7);
  const in30d = addDaysIso(today, 30);

  const [paymentsRaw, contractsRaw, posBrief, partnersBrief] = await Promise.all([
    dbAll(`SELECT * FROM po_payments ORDER BY CASE WHEN status = 'Paid' THEN 1 ELSE 0 END ASC, CASE WHEN due_date = '' THEN '9999-12-31' ELSE due_date END ASC, id DESC`),
    dbAll(`SELECT * FROM partner_contracts ORDER BY CASE WHEN expiry_date = '' THEN '9999-12-31' ELSE expiry_date END ASC, id DESC`),
    dbAll(`SELECT id, po_no, supplier_code, supplier_name, total_after_vat, deposit_amount, balance_amount, status, delivery_schedule, final_inspection_date FROM purchase_orders WHERE status != 'Cancelled' ORDER BY id DESC LIMIT 150`),
    dbAll(`SELECT code, name, legal_name, payment_terms, contract_no FROM partners ORDER BY name ASC`),
  ]);

  let totalUnpaidVnd = 0;
  let overdueCount = 0;
  let overdueVnd = 0;
  let due7dCount = 0;
  let docsMissingCount = 0;

  const payments = paymentsRaw.map(p => {
    const isPaid = p.status === 'Paid';
    const isOverdue = !isPaid && Boolean(p.due_date) && p.due_date < today;
    const isDue7d = !isPaid && !isOverdue && Boolean(p.due_date) && p.due_date <= in7d;
    const effectiveStatus = isOverdue ? 'Overdue' : p.status;
    if (!isPaid) {
      totalUnpaidVnd += num(p.amount_vnd);
      if (isOverdue) { overdueCount++; overdueVnd += num(p.amount_vnd); }
      if (isDue7d) due7dCount++;
      if (!Number(p.docs_complete)) docsMissingCount++;
    }
    return { ...p, effective_status: effectiveStatus, is_overdue: isOverdue, is_due_7d: isDue7d };
  });

  let activeContracts = 0;
  let expiring30dCount = 0;
  let expiredContractsCount = 0;
  let complianceVerifiedCount = 0;
  let complianceMissingCount = 0;

  const contracts = contractsRaw.map(c => {
    const isTerm = c.status === 'Terminated';
    const isExpired = !isTerm && Boolean(c.expiry_date) && c.expiry_date < today;
    const isExpiring = !isTerm && !isExpired && Boolean(c.expiry_date) && c.expiry_date <= in30d;
    const effectiveStatus = isTerm ? 'Terminated' : isExpired ? 'Expired' : isExpiring ? 'Expiring Soon' : 'Active';
    if (effectiveStatus === 'Active') activeContracts++;
    else if (effectiveStatus === 'Expiring Soon') expiring30dCount++;
    else if (effectiveStatus === 'Expired') expiredContractsCount++;

    const compStatus = String(c.compliance_status || 'Pending').trim();
    if (compStatus === 'Verified') complianceVerifiedCount++;
    else if (Number(c.po_gate_required) && (compStatus === 'Missing' || compStatus === 'Pending')) complianceMissingCount++;

    return {
      ...c,
      product_category: c.product_category || '',
      compliance_docs: c.compliance_docs || '',
      compliance_status: compStatus,
      po_gate_required: Number(c.po_gate_required) ? 1 : 0,
      effective_status: effectiveStatus,
      is_expiring_30d: isExpiring,
      is_expired: isExpired,
    };
  });

  const payload = {
    today,
    summary: {
      total_payments: payments.length,
      total_unpaid_vnd: Math.round(totalUnpaidVnd),
      overdue_count: overdueCount,
      overdue_vnd: Math.round(overdueVnd),
      due_7d_count: due7dCount,
      docs_missing_count: docsMissingCount,
      total_contracts: contracts.length,
      active_contracts: activeContracts,
      expiring_30d_count: expiring30dCount,
      expired_contracts_count: expiredContractsCount,
      compliance_verified_count: complianceVerifiedCount,
      compliance_missing_count: complianceMissingCount,
    },
    payments,
    contracts,
    pos_brief: posBrief,
    partners_brief: partnersBrief,
  };
  res.json(setServerCache('merch:ap-overview', payload, 30000));
}));

merchandiseRouter.post('/api/merchandise/ap-payments', requirePerm('merchandise.ap', 'create'), wrap(async (req, res) => {
  const b = req.body || {};
  const supplierName = String(b.supplier_name || '').trim();
  if (!supplierName) return res.status(400).json({ error: 'Vui lòng chọn Nhà cung cấp' });
  const r = await dbRun(`
    INSERT INTO po_payments (
      po_id, po_no, po_cloud_no, supplier_code, supplier_name, payment_stage,
      payment_term_code, payment_no, payment_pct, amount_vnd,
      trigger_date, due_date, paid_date, status, docs_complete, invoice_ref,
      submit_portal_date, pr_no, pr_creation_date, drive_url, notes, created_by
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
  `, [
    b.po_id ? Number(b.po_id) : null,
    String(b.po_no || '').trim(),
    String(b.po_cloud_no || '').trim(),
    String(b.supplier_code || '').trim(),
    supplierName,
    String(b.payment_stage || 'Đặt cọc (Deposit)').trim(),
    String(b.payment_term_code || '').trim(),
    Math.max(1, Number(b.payment_no) || 1),
    Math.max(0, Math.min(100, num(b.payment_pct ?? 100))),
    Math.max(0, num(b.amount_vnd)),
    String(b.trigger_date || '').trim(),
    String(b.due_date || '').trim(),
    String(b.paid_date || '').trim(),
    String(b.status || 'Pending').trim(),
    b.docs_complete ? 1 : 0,
    String(b.invoice_ref || '').trim(),
    String(b.submit_portal_date || '').trim(),
    String(b.pr_no || '').trim(),
    String(b.pr_creation_date || '').trim(),
    String(b.drive_url || '').trim(),
    String(b.notes || '').trim(),
    req.user.full_name || req.user.email,
  ]);
  clearServerCache();
  await logAudit(req, 'CREATE_PO_PAYMENT', 'PO_PAYMENT', String(r.lastInsertRowid), `Tạo đợt thanh toán ${b.po_no || supplierName}: ${Math.round(num(b.amount_vnd)).toLocaleString('vi-VN')}đ (hạn ${b.due_date || '—'})`);
  res.json({ id: r.lastInsertRowid, ok: true });
}));

merchandiseRouter.put('/api/merchandise/ap-payments/:id', requirePerm('merchandise.ap', 'update'), wrap(async (req, res) => {
  const ex = await dbGet(`SELECT * FROM po_payments WHERE id = ?`, [req.params.id]);
  if (!ex) return res.status(404).json({ error: 'Không tìm thấy khoản thanh toán' });
  const b = req.body || {};
  const nextStatus = b.status !== undefined ? String(b.status).trim() : ex.status;
  const nextPaidDate = b.paid_date !== undefined ? String(b.paid_date).trim() : (nextStatus === 'Paid' && !ex.paid_date ? getVnIsoDate() : ex.paid_date);
  await dbRun(`
    UPDATE po_payments SET
      po_id=?, po_no=?, po_cloud_no=?, supplier_code=?, supplier_name=?, payment_stage=?,
      payment_term_code=?, payment_no=?, payment_pct=?, amount_vnd=?,
      trigger_date=?, due_date=?, paid_date=?, status=?, docs_complete=?, invoice_ref=?,
      submit_portal_date=?, pr_no=?, pr_creation_date=?, drive_url=?, notes=?, updated_at=?
    WHERE id = ?
  `, [
    b.po_id !== undefined ? (b.po_id ? Number(b.po_id) : null) : ex.po_id,
    b.po_no !== undefined ? String(b.po_no).trim() : ex.po_no,
    b.po_cloud_no !== undefined ? String(b.po_cloud_no).trim() : (ex.po_cloud_no || ''),
    b.supplier_code !== undefined ? String(b.supplier_code).trim() : ex.supplier_code,
    b.supplier_name !== undefined ? String(b.supplier_name).trim() : ex.supplier_name,
    b.payment_stage !== undefined ? String(b.payment_stage).trim() : ex.payment_stage,
    b.payment_term_code !== undefined ? String(b.payment_term_code).trim() : (ex.payment_term_code || ''),
    b.payment_no !== undefined ? Math.max(1, Number(b.payment_no) || 1) : (ex.payment_no || 1),
    b.payment_pct !== undefined ? Math.max(0, Math.min(100, num(b.payment_pct))) : (ex.payment_pct ?? 100),
    b.amount_vnd !== undefined ? Math.max(0, num(b.amount_vnd)) : ex.amount_vnd,
    b.trigger_date !== undefined ? String(b.trigger_date).trim() : (ex.trigger_date || ''),
    b.due_date !== undefined ? String(b.due_date).trim() : ex.due_date,
    nextPaidDate,
    nextStatus,
    b.docs_complete !== undefined ? (b.docs_complete ? 1 : 0) : ex.docs_complete,
    b.invoice_ref !== undefined ? String(b.invoice_ref).trim() : ex.invoice_ref,
    b.submit_portal_date !== undefined ? String(b.submit_portal_date).trim() : (ex.submit_portal_date || ''),
    b.pr_no !== undefined ? String(b.pr_no).trim() : (ex.pr_no || ''),
    b.pr_creation_date !== undefined ? String(b.pr_creation_date).trim() : (ex.pr_creation_date || ''),
    b.drive_url !== undefined ? String(b.drive_url).trim() : ex.drive_url,
    b.notes !== undefined ? String(b.notes).trim() : ex.notes,
    getVnDateTime(),
    req.params.id,
  ]);
  clearServerCache();
  await logAudit(req, 'UPDATE_PO_PAYMENT', 'PO_PAYMENT', String(req.params.id), `Cập nhật thanh toán ${ex.po_no || ex.supplier_name}: ${nextStatus}`);
  res.json({ ok: true });
}));

merchandiseRouter.delete('/api/merchandise/ap-payments/:id', requirePerm('merchandise.ap', 'delete'), wrap(async (req, res) => {
  const ex = await dbGet(`SELECT * FROM po_payments WHERE id = ?`, [req.params.id]);
  if (!ex) return res.status(404).json({ error: 'Không tìm thấy khoản thanh toán' });
  await dbRun(`DELETE FROM po_payments WHERE id = ?`, [req.params.id]);
  clearServerCache();
  await logAudit(req, 'DELETE_PO_PAYMENT', 'PO_PAYMENT', String(req.params.id), `Xóa khoản thanh toán ${ex.po_no || ex.supplier_name}`);
  res.json({ ok: true });
}));

merchandiseRouter.post('/api/merchandise/contracts', requireAnyPerm(['merchandise.suppliers', 'create'], ['merchandise.ap', 'create'], ['merchandise', 'create']), wrap(async (req, res) => {
  const b = req.body || {};
  const partnerName = String(b.partner_name || '').trim();
  if (!partnerName) return res.status(400).json({ error: 'Vui lòng chọn Nhà cung cấp / Đối tác' });
  const r = await dbRun(`
    INSERT INTO partner_contracts (
      partner_code, partner_name, contract_no, contract_type, signed_date,
      effective_date, expiry_date, status, payment_terms, drive_url,
      product_category, compliance_docs, compliance_status, po_gate_required,
      notes, created_by
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
  `, [
    String(b.partner_code || '').trim(),
    partnerName,
    String(b.contract_no || '').trim(),
    String(b.contract_type || 'Hợp đồng mua bán').trim(),
    String(b.signed_date || '').trim(),
    String(b.effective_date || '').trim(),
    String(b.expiry_date || '').trim(),
    String(b.status || 'Active').trim(),
    String(b.payment_terms || '').trim(),
    String(b.drive_url || '').trim(),
    String(b.product_category || '').trim(),
    String(b.compliance_docs || '').trim(),
    String(b.compliance_status || 'Pending').trim(),
    b.po_gate_required ? 1 : 0,
    String(b.notes || '').trim(),
    req.user.full_name || req.user.email,
  ]);
  clearServerCache();
  await logAudit(req, 'CREATE_CONTRACT', 'PARTNER_CONTRACT', String(r.lastInsertRowid), `Thêm ${b.contract_type || 'Hợp đồng'} ${b.contract_no || ''} — ${partnerName} (Pháp lý SP: ${b.compliance_status || 'Pending'})`);
  res.json({ id: r.lastInsertRowid, ok: true });
}));

merchandiseRouter.put('/api/merchandise/contracts/:id', requireAnyPerm(['merchandise.suppliers', 'update'], ['merchandise.ap', 'update'], ['merchandise', 'update']), wrap(async (req, res) => {
  const ex = await dbGet(`SELECT * FROM partner_contracts WHERE id = ?`, [req.params.id]);
  if (!ex) return res.status(404).json({ error: 'Không tìm thấy hợp đồng' });
  const b = req.body || {};
  await dbRun(`
    UPDATE partner_contracts SET
      partner_code=?, partner_name=?, contract_no=?, contract_type=?, signed_date=?,
      effective_date=?, expiry_date=?, status=?, payment_terms=?, drive_url=?,
      product_category=?, compliance_docs=?, compliance_status=?, po_gate_required=?,
      notes=?, updated_at=?
    WHERE id = ?
  `, [
    b.partner_code !== undefined ? String(b.partner_code).trim() : ex.partner_code,
    b.partner_name !== undefined ? String(b.partner_name).trim() : ex.partner_name,
    b.contract_no !== undefined ? String(b.contract_no).trim() : ex.contract_no,
    b.contract_type !== undefined ? String(b.contract_type).trim() : ex.contract_type,
    b.signed_date !== undefined ? String(b.signed_date).trim() : ex.signed_date,
    b.effective_date !== undefined ? String(b.effective_date).trim() : ex.effective_date,
    b.expiry_date !== undefined ? String(b.expiry_date).trim() : ex.expiry_date,
    b.status !== undefined ? String(b.status).trim() : ex.status,
    b.payment_terms !== undefined ? String(b.payment_terms).trim() : ex.payment_terms,
    b.drive_url !== undefined ? String(b.drive_url).trim() : ex.drive_url,
    b.product_category !== undefined ? String(b.product_category).trim() : (ex.product_category || ''),
    b.compliance_docs !== undefined ? String(b.compliance_docs).trim() : (ex.compliance_docs || ''),
    b.compliance_status !== undefined ? String(b.compliance_status).trim() : (ex.compliance_status || 'Pending'),
    b.po_gate_required !== undefined ? (b.po_gate_required ? 1 : 0) : (Number(ex.po_gate_required) ? 1 : 0),
    b.notes !== undefined ? String(b.notes).trim() : ex.notes,
    getVnDateTime(),
    req.params.id,
  ]);
  clearServerCache();
  await logAudit(req, 'UPDATE_CONTRACT', 'PARTNER_CONTRACT', String(req.params.id), `Cập nhật hợp đồng ${b.contract_no ?? ex.contract_no} (${ex.partner_name})`);
  res.json({ ok: true });
}));

merchandiseRouter.delete('/api/merchandise/contracts/:id', requireAnyPerm(['merchandise.suppliers', 'delete'], ['merchandise.ap', 'delete'], ['merchandise', 'delete']), wrap(async (req, res) => {
  const ex = await dbGet(`SELECT * FROM partner_contracts WHERE id = ?`, [req.params.id]);
  if (!ex) return res.status(404).json({ error: 'Không tìm thấy hợp đồng' });
  await dbRun(`DELETE FROM partner_contracts WHERE id = ?`, [req.params.id]);
  clearServerCache();
  await logAudit(req, 'DELETE_CONTRACT', 'PARTNER_CONTRACT', String(req.params.id), `Xóa hợp đồng ${ex.contract_no || ex.partner_name}`);
  res.json({ ok: true });
}));

merchandiseRouter.get('/api/merchandise/ap-export', requirePerm('merchandise.ap', 'export'), wrap(async (_req, res) => {
  const [payments, contracts] = await Promise.all([
    dbAll(`SELECT po_no, supplier_name, payment_stage, amount_vnd, due_date, paid_date, status, docs_complete, invoice_ref, notes FROM po_payments ORDER BY due_date ASC, id DESC`),
    dbAll(`SELECT partner_code, partner_name, contract_no, contract_type, signed_date, effective_date, expiry_date, status, payment_terms, drive_url, notes FROM partner_contracts ORDER BY expiry_date ASC, id DESC`),
  ]);
  const wb = XLSX.utils.book_new();
  const wsPay = XLSX.utils.json_to_sheet(payments.map(p => ({
    'Số PO': p.po_no,
    'Nhà cung cấp': p.supplier_name,
    'Đợt thanh toán': p.payment_stage,
    'Số tiền (VND)': p.amount_vnd,
    'Hạn thanh toán': p.due_date,
    'Ngày đã trả': p.paid_date,
    'Trạng thái': p.status,
    'Đủ chứng từ': p.docs_complete ? 'Đủ' : 'Thiếu',
    'Số HĐ GTGT': p.invoice_ref,
    'Ghi chú': p.notes,
  })));
  const wsCon = XLSX.utils.json_to_sheet(contracts.map(c => ({
    'Mã NCC': c.partner_code,
    'Nhà cung cấp': c.partner_name,
    'Số hợp đồng': c.contract_no,
    'Loại': c.contract_type,
    'Ngày ký': c.signed_date,
    'Hiệu lực': c.effective_date,
    'Hết hạn': c.expiry_date,
    'Trạng thái': c.status,
    'Điều khoản TT': c.payment_terms,
    'Link Drive': c.drive_url,
    'Ghi chú': c.notes,
  })));
  XLSX.utils.book_append_sheet(wb, wsPay, 'AP_Payments');
  XLSX.utils.book_append_sheet(wb, wsCon, 'Contracts_NDA');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="Benom_AP_Contracts_${getVnIsoDate()}.xlsx"`);
  res.send(buf);
}));

// ─── 2. CLEARANCE / MARKDOWN PROPOSALS (RACI #5) ───
function calcClearanceMetrics(retail, cost, discountPct, stockTotal) {
  const r = Math.max(0, num(retail));
  const c = Math.max(0, num(cost));
  const disc = Math.max(0, Math.min(95, num(discountPct)));
  const proposedPrice = r > 0 ? Math.round(r * (1 - disc / 100)) : 0;
  // Compare net ex-VAT (~1.08) against COGS for conservative margin estimate
  const netProposed = proposedPrice / 1.08;
  const projectedMarginPct = netProposed > 0 ? Number((((netProposed - c) / netProposed) * 100).toFixed(1)) : 0;
  const tiedCapital = Math.round(Math.max(0, stockTotal) * c);
  return { proposedPrice, projectedMarginPct, tiedCapital };
}

merchandiseRouter.get('/api/merchandise/clearance', requirePerm('merchandise.clearance', 'view'), wrap(async (req, res) => {
  const status = String(req.query.status || '').trim();
  const q = String(req.query.q || '').trim();
  const cacheKey = `merch:clearance:${status}:${q}`;
  const cached = getServerCache(cacheKey);
  if (cached) return res.json(cached);

  let sql = `SELECT * FROM clearance_proposals WHERE 1=1`;
  const args = [];
  if (status && status !== 'ALL') { sql += ` AND status = ?`; args.push(status); }
  if (q) {
    sql += ` AND (proposal_no LIKE ? OR barcode LIKE ? OR product_name LIKE ? OR supplier_name LIKE ? OR title LIKE ?)`;
    args.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
  }
  sql += ` ORDER BY CASE WHEN status = 'Pending Approval' THEN 0 WHEN status = 'Approved' THEN 1 WHEN status = 'In Execution' THEN 2 ELSE 3 END, id DESC`;
  const rows = await dbAll(sql, args);

  const summary = {
    total: rows.length,
    pending: rows.filter(r => r.status === 'Pending Approval').length,
    approved: rows.filter(r => r.status === 'Approved').length,
    in_execution: rows.filter(r => r.status === 'In Execution').length,
    completed: rows.filter(r => r.status === 'Completed').length,
    tied_capital_vnd: Math.round(rows.filter(r => !['Completed', 'Rejected'].includes(r.status)).reduce((s, r) => s + num(r.tied_capital_vnd), 0)),
    est_recovery_vnd: Math.round(rows.filter(r => !['Completed', 'Rejected'].includes(r.status)).reduce((s, r) => s + num(r.proposed_price) * (num(r.stock_3001) + num(r.stock_9005)), 0)),
  };
  res.json(setServerCache(cacheKey, { summary, items: rows }, 30000));
}));

merchandiseRouter.post('/api/merchandise/clearance', requirePerm('merchandise.clearance', 'create'), wrap(async (req, res) => {
  const b = req.body || {};
  const productName = String(b.product_name || '').trim();
  if (!productName) return res.status(400).json({ error: 'Vui lòng nhập tên sản phẩm cần xả hàng' });
  const proposalNo = await nextSeqDocNo('clearance_proposals', 'proposal_no', 'CLR');
  const s3 = Math.max(0, num(b.stock_3001));
  const s9 = Math.max(0, num(b.stock_9005));
  const cost = Math.max(0, num(b.cost_price));
  const retail = Math.max(0, num(b.retail_price));
  const discPct = Math.max(0, Math.min(95, num(b.proposed_discount_pct ?? 20)));
  const calc = calcClearanceMetrics(retail, cost, discPct, s3 + s9);
  const tiedCap = num(b.tied_capital_vnd) > 0 ? Math.round(num(b.tied_capital_vnd)) : calc.tiedCapital;

  const r = await dbRun(`
    INSERT INTO clearance_proposals (
      proposal_no, title, barcode, product_name, supplier_name,
      stock_3001, stock_9005, cost_price, retail_price,
      proposed_discount_pct, proposed_price, projected_margin_pct, tied_capital_vnd,
      source_reason, mkt_action, store_action, status, proposed_by, start_date, end_date
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
  `, [
    proposalNo,
    String(b.title || `Clearance - ${productName}`).trim(),
    String(b.barcode || '').trim(),
    productName,
    String(b.supplier_name || '').trim(),
    s3, s9, cost, retail,
    discPct,
    num(b.proposed_price) > 0 ? Math.round(num(b.proposed_price)) : calc.proposedPrice,
    calc.projectedMarginPct,
    tiedCap,
    String(b.source_reason || 'Aging > 6M').trim(),
    String(b.mkt_action || '').trim(),
    String(b.store_action || '').trim(),
    String(b.status || 'Pending Approval').trim(),
    req.user.full_name || req.user.email,
    String(b.start_date || '').trim(),
    String(b.end_date || '').trim(),
  ]);
  clearServerCache();
  await logAudit(req, 'CREATE_CLEARANCE', 'CLEARANCE', proposalNo, `Đề xuất xả hàng ${proposalNo} (${productName}, giảm ${discPct}%)`);
  res.json({ id: r.lastInsertRowid, proposal_no: proposalNo, ok: true });
}));

merchandiseRouter.put('/api/merchandise/clearance/:id', requirePerm('merchandise.clearance', 'update'), wrap(async (req, res) => {
  const ex = await dbGet(`SELECT * FROM clearance_proposals WHERE id = ?`, [req.params.id]);
  if (!ex) return res.status(404).json({ error: 'Không tìm thấy đề xuất xả hàng' });
  const b = req.body || {};
  const s3 = b.stock_3001 !== undefined ? Math.max(0, num(b.stock_3001)) : ex.stock_3001;
  const s9 = b.stock_9005 !== undefined ? Math.max(0, num(b.stock_9005)) : ex.stock_9005;
  const cost = b.cost_price !== undefined ? Math.max(0, num(b.cost_price)) : ex.cost_price;
  const retail = b.retail_price !== undefined ? Math.max(0, num(b.retail_price)) : ex.retail_price;
  const discPct = b.proposed_discount_pct !== undefined ? Math.max(0, Math.min(95, num(b.proposed_discount_pct))) : ex.proposed_discount_pct;
  const calc = calcClearanceMetrics(retail, cost, discPct, s3 + s9);

  await dbRun(`
    UPDATE clearance_proposals SET
      title=?, barcode=?, product_name=?, supplier_name=?,
      stock_3001=?, stock_9005=?, cost_price=?, retail_price=?,
      proposed_discount_pct=?, proposed_price=?, projected_margin_pct=?, tied_capital_vnd=?,
      source_reason=?, mkt_action=?, store_action=?, status=?, start_date=?, end_date=?, updated_at=?
    WHERE id = ?
  `, [
    b.title !== undefined ? String(b.title).trim() : ex.title,
    b.barcode !== undefined ? String(b.barcode).trim() : ex.barcode,
    b.product_name !== undefined ? String(b.product_name).trim() : ex.product_name,
    b.supplier_name !== undefined ? String(b.supplier_name).trim() : ex.supplier_name,
    s3, s9, cost, retail,
    discPct,
    b.proposed_price !== undefined ? Math.round(num(b.proposed_price)) : calc.proposedPrice,
    calc.projectedMarginPct,
    b.tied_capital_vnd !== undefined ? Math.round(num(b.tied_capital_vnd)) : calc.tiedCapital,
    b.source_reason !== undefined ? String(b.source_reason).trim() : ex.source_reason,
    b.mkt_action !== undefined ? String(b.mkt_action).trim() : ex.mkt_action,
    b.store_action !== undefined ? String(b.store_action).trim() : ex.store_action,
    b.status !== undefined ? String(b.status).trim() : ex.status,
    b.start_date !== undefined ? String(b.start_date).trim() : ex.start_date,
    b.end_date !== undefined ? String(b.end_date).trim() : ex.end_date,
    getVnDateTime(),
    req.params.id,
  ]);
  clearServerCache();
  await logAudit(req, 'UPDATE_CLEARANCE', 'CLEARANCE', ex.proposal_no, `Cập nhật đề xuất ${ex.proposal_no}: giảm ${discPct}%, trạng thái ${b.status ?? ex.status}`);
  res.json({ ok: true });
}));

merchandiseRouter.post('/api/merchandise/clearance/:id/decision', requirePerm('merchandise.clearance', 'approve'), wrap(async (req, res) => {
  const ex = await dbGet(`SELECT * FROM clearance_proposals WHERE id = ?`, [req.params.id]);
  if (!ex) return res.status(404).json({ error: 'Không tìm thấy đề xuất xả hàng' });
  const decision = String(req.body?.decision || '').trim();
  if (!['Approved', 'Rejected'].includes(decision)) {
    return res.status(400).json({ error: 'Quyết định không hợp lệ (Approved / Rejected)' });
  }
  const note = String(req.body?.approval_note || '').trim();
  const nowVn = getVnDateTime();
  await dbRun(`
    UPDATE clearance_proposals
    SET status = ?, approved_by = ?, approved_at = ?, approval_note = ?, updated_at = ?
    WHERE id = ?
  `, [decision, req.user.full_name || req.user.email, nowVn, note, nowVn, req.params.id]);
  clearServerCache();
  await logAudit(req, decision === 'Approved' ? 'APPROVE_CLEARANCE' : 'REJECT_CLEARANCE', 'CLEARANCE', ex.proposal_no, `${decision === 'Approved' ? 'Duyệt' : 'Từ chối'} Clearance ${ex.proposal_no} (${ex.product_name}): ${note || 'OK'}`);
  res.json({ ok: true, status: decision });
}));

merchandiseRouter.delete('/api/merchandise/clearance/:id', requirePerm('merchandise.clearance', 'delete'), wrap(async (req, res) => {
  const ex = await dbGet(`SELECT * FROM clearance_proposals WHERE id = ?`, [req.params.id]);
  if (!ex) return res.status(404).json({ error: 'Không tìm thấy đề xuất xả hàng' });
  await dbRun(`DELETE FROM clearance_proposals WHERE id = ?`, [req.params.id]);
  clearServerCache();
  await logAudit(req, 'DELETE_CLEARANCE', 'CLEARANCE', ex.proposal_no, `Xóa đề xuất Clearance ${ex.proposal_no}`);
  res.json({ ok: true });
}));

// ─── 3. NPD PIPELINE & SAMPLE APPROVAL (RACI #1) ───
const NPD_STAGES = ['CONCEPT', 'DESIGN_2D3D', 'SAMPLING', 'COGS_MARGIN', 'QC_SAMPLE', 'READY_PO', 'LAUNCHED', 'ON_HOLD'];

function calcTargetMargin(retail, cogs) {
  const r = Math.max(0, num(retail));
  const c = Math.max(0, num(cogs));
  const netR = r / 1.08;
  return netR > 0 ? Number((((netR - c) / netR) * 100).toFixed(1)) : 0;
}

merchandiseRouter.get('/api/merchandise/npd', requirePerm('merchandise.npd', 'view'), wrap(async (req, res) => {
  const stage = String(req.query.stage || '').trim();
  const q = String(req.query.q || '').trim();
  const cacheKey = `merch:npd:${stage}:${q}`;
  const cached = getServerCache(cacheKey);
  if (cached) return res.json(cached);

  let sql = `SELECT * FROM npd_projects WHERE 1=1`;
  const args = [];
  if (stage && stage !== 'ALL') { sql += ` AND stage = ?`; args.push(stage); }
  if (q) {
    sql += ` AND (project_code LIKE ? OR product_name LIKE ? OR collection_name LIKE ? OR supplier_name LIKE ? OR category LIKE ?)`;
    args.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
  }
  sql += ` ORDER BY id DESC`;
  const rows = await dbAll(sql, args);
  const today = getVnIsoDate();

  const stageCounts = Object.fromEntries(NPD_STAGES.map(st => [st, 0]));
  let over3Rounds = 0;
  let overdueLaunch = 0;
  for (const r of rows) {
    if (stageCounts[r.stage] !== undefined) stageCounts[r.stage]++;
    if (Number(r.sample_rounds) > 3) over3Rounds++;
    if (r.target_launch_date && r.target_launch_date < today && !['LAUNCHED', 'ON_HOLD'].includes(r.stage)) overdueLaunch++;
  }
  const withRounds = rows.filter(r => Number(r.sample_rounds) > 0);
  const avgRounds = withRounds.length ? Number((withRounds.reduce((s, r) => s + Number(r.sample_rounds), 0) / withRounds.length).toFixed(1)) : 0;

  res.json(setServerCache(cacheKey, {
    today,
    summary: {
      total: rows.length,
      stage_counts: stageCounts,
      ready_po: stageCounts.READY_PO,
      launched: stageCounts.LAUNCHED,
      avg_sample_rounds: avgRounds,
      over_3_rounds: over3Rounds,
      overdue_launch: overdueLaunch,
    },
    items: rows,
  }, 30000));
}));

merchandiseRouter.post('/api/merchandise/npd', requirePerm('merchandise.npd', 'create'), wrap(async (req, res) => {
  const b = req.body || {};
  const productName = String(b.product_name || '').trim();
  if (!productName) return res.status(400).json({ error: 'Vui lòng nhập tên sản phẩm NPD' });
  const projectCode = await nextSeqDocNo('npd_projects', 'project_code', 'NPD');
  const stage = NPD_STAGES.includes(b.stage) ? b.stage : 'CONCEPT';
  const targetCogs = Math.max(0, num(b.target_cogs));
  const targetRetail = Math.max(0, num(b.target_retail));
  const targetMargin = calcTargetMargin(targetRetail, targetCogs);

  const r = await dbRun(`
    INSERT INTO npd_projects (
      project_code, product_name, product_name_en, collection_name, category, product_type,
      supplier_code, supplier_name, stage, sample_rounds, target_cogs, target_retail, target_margin_pct,
      target_launch_date, owner_pd, owner_design, owner_packaging, owner_qc,
      cmf_notes, drawing_url, dieline_url, box_w_cm, box_d_cm, box_h_cm, net_weight_g, max_stack,
      qc_sample_status, notes, created_by
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
  `, [
    projectCode,
    productName,
    String(b.product_name_en || '').trim(),
    String(b.collection_name || '').trim(),
    String(b.category || '').trim(),
    String(b.product_type || 'Hàng sản xuất').trim(),
    String(b.supplier_code || '').trim(),
    String(b.supplier_name || '').trim(),
    stage,
    Math.max(0, Math.round(num(b.sample_rounds))),
    targetCogs, targetRetail, targetMargin,
    String(b.target_launch_date || '').trim(),
    String(b.owner_pd || req.user.full_name || '').trim(),
    String(b.owner_design || '').trim(),
    String(b.owner_packaging || '').trim(),
    String(b.owner_qc || '').trim(),
    String(b.cmf_notes || '').trim(),
    String(b.drawing_url || '').trim(),
    String(b.dieline_url || '').trim(),
    Math.max(0, num(b.box_w_cm)),
    Math.max(0, num(b.box_d_cm)),
    Math.max(0, num(b.box_h_cm)),
    Math.max(0, num(b.net_weight_g)),
    Math.max(1, num(b.max_stack ?? 1)),
    String(b.qc_sample_status || 'Pending').trim(),
    String(b.notes || '').trim(),
    req.user.full_name || req.user.email,
  ]);
  clearServerCache();
  await logAudit(req, 'CREATE_NPD', 'NPD', projectCode, `Khởi tạo dự án NPD ${projectCode}: ${productName} (${stage})`);
  res.json({ id: r.lastInsertRowid, project_code: projectCode, ok: true });
}));

merchandiseRouter.put('/api/merchandise/npd/:id', requirePerm('merchandise.npd', 'update'), wrap(async (req, res) => {
  const ex = await dbGet(`SELECT * FROM npd_projects WHERE id = ?`, [req.params.id]);
  if (!ex) return res.status(404).json({ error: 'Không tìm thấy dự án NPD' });
  const b = req.body || {};
  const stage = b.stage && NPD_STAGES.includes(b.stage) ? b.stage : ex.stage;
  const targetCogs = b.target_cogs !== undefined ? Math.max(0, num(b.target_cogs)) : ex.target_cogs;
  const targetRetail = b.target_retail !== undefined ? Math.max(0, num(b.target_retail)) : ex.target_retail;
  const targetMargin = calcTargetMargin(targetRetail, targetCogs);

  await dbRun(`
    UPDATE npd_projects SET
      product_name=?, product_name_en=?, collection_name=?, category=?, product_type=?,
      supplier_code=?, supplier_name=?, stage=?, sample_rounds=?, target_cogs=?, target_retail=?, target_margin_pct=?,
      target_launch_date=?, owner_pd=?, owner_design=?, owner_packaging=?, owner_qc=?,
      cmf_notes=?, drawing_url=?, dieline_url=?, box_w_cm=?, box_d_cm=?, box_h_cm=?, net_weight_g=?, max_stack=?,
      qc_sample_status=?, converted_po_no=?, notes=?, updated_at=?
    WHERE id = ?
  `, [
    b.product_name !== undefined ? String(b.product_name).trim() : ex.product_name,
    b.product_name_en !== undefined ? String(b.product_name_en).trim() : ex.product_name_en,
    b.collection_name !== undefined ? String(b.collection_name).trim() : ex.collection_name,
    b.category !== undefined ? String(b.category).trim() : ex.category,
    b.product_type !== undefined ? String(b.product_type).trim() : ex.product_type,
    b.supplier_code !== undefined ? String(b.supplier_code).trim() : ex.supplier_code,
    b.supplier_name !== undefined ? String(b.supplier_name).trim() : ex.supplier_name,
    stage,
    b.sample_rounds !== undefined ? Math.max(0, Math.round(num(b.sample_rounds))) : ex.sample_rounds,
    targetCogs, targetRetail, targetMargin,
    b.target_launch_date !== undefined ? String(b.target_launch_date).trim() : ex.target_launch_date,
    b.owner_pd !== undefined ? String(b.owner_pd).trim() : ex.owner_pd,
    b.owner_design !== undefined ? String(b.owner_design).trim() : ex.owner_design,
    b.owner_packaging !== undefined ? String(b.owner_packaging).trim() : ex.owner_packaging,
    b.owner_qc !== undefined ? String(b.owner_qc).trim() : ex.owner_qc,
    b.cmf_notes !== undefined ? String(b.cmf_notes).trim() : ex.cmf_notes,
    b.drawing_url !== undefined ? String(b.drawing_url).trim() : ex.drawing_url,
    b.dieline_url !== undefined ? String(b.dieline_url).trim() : ex.dieline_url,
    b.box_w_cm !== undefined ? Math.max(0, num(b.box_w_cm)) : ex.box_w_cm,
    b.box_d_cm !== undefined ? Math.max(0, num(b.box_d_cm)) : ex.box_d_cm,
    b.box_h_cm !== undefined ? Math.max(0, num(b.box_h_cm)) : ex.box_h_cm,
    b.net_weight_g !== undefined ? Math.max(0, num(b.net_weight_g)) : ex.net_weight_g,
    b.max_stack !== undefined ? Math.max(1, num(b.max_stack)) : ex.max_stack,
    b.qc_sample_status !== undefined ? String(b.qc_sample_status).trim() : ex.qc_sample_status,
    b.converted_po_no !== undefined ? String(b.converted_po_no).trim() : ex.converted_po_no,
    b.notes !== undefined ? String(b.notes).trim() : ex.notes,
    getVnDateTime(),
    req.params.id,
  ]);
  clearServerCache();
  await logAudit(req, 'UPDATE_NPD', 'NPD', ex.project_code, `Cập nhật NPD ${ex.project_code}: cổng ${stage}, vòng mẫu ${b.sample_rounds ?? ex.sample_rounds}`);
  res.json({ ok: true });
}));

merchandiseRouter.post('/api/merchandise/npd/:id/convert-sku', requirePerm('merchandise.npd', 'approve'), wrap(async (req, res) => {
  const ex = await dbGet(`SELECT * FROM npd_projects WHERE id = ?`, [req.params.id]);
  if (!ex) return res.status(404).json({ error: 'Không tìm thấy dự án NPD' });
  const barcode = String(req.body?.barcode || ex.converted_barcode || `NPD${String(ex.id).padStart(6, '0')}`).trim();
  const existsProd = await dbGet(`SELECT barcode FROM products WHERE barcode = ?`, [barcode]);
  if (!existsProd) {
    await dbRun(`
      INSERT INTO products (
        barcode, name_vn, name_en, category, product_type, supplier_code, supplier_name,
        cost_price, retail_price, box_w_cm, box_d_cm, box_h_cm, net_weight_g, max_stack,
        pos_status, status
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    `, [
      barcode, ex.product_name, ex.product_name_en || '', ex.category || '',
      ex.product_type || 'Hàng sản xuất', ex.supplier_code || '', ex.supplier_name || '',
      ex.target_cogs || 0, ex.target_retail || 0,
      ex.box_w_cm || 0, ex.box_d_cm || 0, ex.box_h_cm || 0,
      ex.net_weight_g || 0, Math.max(1, Number(ex.max_stack) || 1),
      'Chờ mở bán', 'Active',
    ]);
  }
  const nextStage = ['CONCEPT', 'DESIGN_2D3D', 'SAMPLING', 'COGS_MARGIN', 'QC_SAMPLE'].includes(ex.stage) ? 'READY_PO' : ex.stage;
  await dbRun(`UPDATE npd_projects SET converted_barcode = ?, stage = ?, updated_at = ? WHERE id = ?`, [barcode, nextStage, getVnDateTime(), req.params.id]);
  clearServerCache();
  await logAudit(req, 'CONVERT_NPD_SKU', 'NPD', ex.project_code, `Chuyển NPD ${ex.project_code} sang Master SKU ${barcode} (${ex.product_name})`);
  res.json({ ok: true, barcode, stage: nextStage });
}));

merchandiseRouter.delete('/api/merchandise/npd/:id', requirePerm('merchandise.npd', 'delete'), wrap(async (req, res) => {
  const ex = await dbGet(`SELECT * FROM npd_projects WHERE id = ?`, [req.params.id]);
  if (!ex) return res.status(404).json({ error: 'Không tìm thấy dự án NPD' });
  await dbRun(`DELETE FROM npd_projects WHERE id = ?`, [req.params.id]);
  clearServerCache();
  await logAudit(req, 'DELETE_NPD', 'NPD', ex.project_code, `Xóa dự án NPD ${ex.project_code}`);
  res.json({ ok: true });
}));

// ── Product Portfolio Bubble Matrix (BA + PM + Finance) ─────────────────────
merchandiseRouter.get(
  '/api/merchandise/portfolio-matrix',
  requireAnyPerm(['merchandise.portfolio', 'view'], ['merchandise', 'view']),
  wrap(async (req, res) => {
    const data = await computeProductPortfolio(req.query);
    res.json(data);
  })
);

merchandiseRouter.get(
  '/api/merchandise/portfolio-matrix/export',
  requireAnyPerm(['merchandise.portfolio', 'export'], ['merchandise.portfolio', 'view'], ['merchandise', 'view']),
  wrap(async (req, res) => {
    const data = await computeProductPortfolio(req.query);
    const wb = XLSX.utils.book_new();

    const bubbleRows = data.bubbles.map(b => ({
      'Nhóm / Dòng SP': b.label,
      'Phân loại': b.business_model,
      'Ngành hàng': b.category,
      'NCC': b.supplier,
      'Số SKU': b.sku_count,
      'Tháng lên kệ': b.months_on_shelf,
      'SL bán / tháng': b.units_per_month,
      'Doanh thu / tháng (-VAT)': b.rev_per_month,
      'Lợi nhuận / tháng': b.profit_per_month,
      'Margin (%)': b.margin_pct,
      'Tổng tồn (3001+9005)': b.stock_qty_total,
      'Tồn 3001': b.stock_qty_3001,
      'Tồn 9005': b.stock_qty_9005,
      'Vốn tồn kho (VND)': b.cash_in_stock,
      'Sell-through (%)': b.sell_through_pct,
      'Stock Cover (Tháng)': b.stock_cover_months >= 99 ? '99+' : b.stock_cover_months,
      'GMROI (x)': b.gmroi,
      'Góc phần tư': b.quadrant,
      'Khuyến nghị hành động': b.action_code,
      'Lý do': b.action_reason,
    }));
    const ws1 = XLSX.utils.json_to_sheet(bubbleRows);
    XLSX.utils.book_append_sheet(wb, ws1, 'Bubble Matrix');

    const roleRows = data.category_roles.map(c => ({
      'Mô hình': c.bm,
      'Ngành hàng': c.category,
      'Số SKU': c.sku_count,
      '% Doanh thu': c.rev_share_pct,
      '% Số lượng': c.unit_share_pct,
      'Gross Margin (%)': c.margin_pct,
      'Doanh thu (-VAT)': c.revenue,
      'Vốn tồn kho (VND)': c.cash_in_stock,
      'Vai trò (Role)': c.role,
    }));
    const ws2 = XLSX.utils.json_to_sheet(roleRows);
    XLSX.utils.book_append_sheet(wb, ws2, 'Category Roles');

    const skuRows = [];
    for (const b of data.bubbles) {
      for (const c of b.children) {
        skuRows.push({
          'Nhóm': b.label,
          'Barcode': c.barcode,
          'SKU': c.sku,
          'Tên sản phẩm': c.name_vn,
          'Dòng SP': c.design_line,
          'Ngành hàng': c.category,
          'Family': c.family,
          'Sub Family': c.sub_family,
          'NCC': c.supplier_name,
          'Màu sắc': c.color_group,
          'Chất liệu': c.material_group,
          'Tháng lên kệ': c.months_on_shelf,
          'SL bán': c.units_sold,
          'SL/tháng': c.units_per_month,
          'Doanh thu (-VAT)': c.revenue,
          'DT/tháng': c.rev_per_month,
          'Lợi nhuận': c.profit,
          'Margin (%)': c.margin_pct,
          'Tồn 3001': c.stock_qty_3001,
          'Tồn 9005': c.stock_qty_9005,
          'Vốn tồn kho': c.cash_in_stock,
          'Sell-through (%)': c.sell_through_pct,
          'Stock Cover (T)': c.stock_cover_months >= 99 ? '99+' : c.stock_cover_months,
          'GMROI (x)': c.gmroi,
        });
      }
    }
    const ws3 = XLSX.utils.json_to_sheet(skuRows);
    XLSX.utils.book_append_sheet(wb, ws3, 'SKU Detail');

    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
    const fname = `Benom_Product_Portfolio_${data.meta.preset}_${data.meta.group_by}_${getVnIsoDate()}.xlsx`;
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${fname}"`);
    res.send(buf);
  })
);

// ── Payment Terms Master & Supplier Mapping ─────────────────────────────────
merchandiseRouter.get('/api/merchandise/payment-terms', requireAnyPerm(['merchandise.ap', 'view'], ['merchandise.orders', 'view'], ['merchandise.suppliers', 'view'], ['merchandise', 'view']), wrap(async (_req, res) => {
  const [terms, suppliers] = await Promise.all([
    dbAll(`SELECT * FROM payment_terms ORDER BY code ASC`),
    dbAll(`SELECT code, sub_code, name, legal_name, contract_no, payment_term_code, payment_terms, tax_code, bank_account, bank_name, address FROM partners WHERE partner_type IN ('FACTORY', 'TRADING') OR COALESCE(code,'') != '' ORDER BY name ASC`),
  ]);
  res.json({ terms, suppliers });
}));

merchandiseRouter.post('/api/merchandise/payment-terms', requireAnyPerm(['merchandise.ap', 'create'], ['merchandise.ap', 'update'], ['merchandise', 'update']), wrap(async (req, res) => {
  const b = req.body || {};
  const code = String(b.code || '').trim().toUpperCase();
  if (!code) return res.status(400).json({ error: 'Vui lòng nhập Mã Payment Term (VD: 2T-10, 1T-30).' });
  await dbRun(`
    INSERT INTO payment_terms (code, payment_type, p1_pct, p1_days, p1_condition, p1_vn, p1_en, p2_pct, p2_days, p2_condition, p2_vn, p2_en, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(code) DO UPDATE SET
      payment_type=excluded.payment_type, p1_pct=excluded.p1_pct, p1_days=excluded.p1_days, p1_condition=excluded.p1_condition,
      p1_vn=excluded.p1_vn, p1_en=excluded.p1_en, p2_pct=excluded.p2_pct, p2_days=excluded.p2_days, p2_condition=excluded.p2_condition,
      p2_vn=excluded.p2_vn, p2_en=excluded.p2_en, updated_at=excluded.updated_at
  `, [
    code,
    String(b.payment_type || '1 TIME').trim(),
    num(b.p1_pct ?? 100), Math.max(0, Math.round(num(b.p1_days))), String(b.p1_condition || '').trim(),
    String(b.p1_vn || '').trim(), String(b.p1_en || '').trim(),
    num(b.p2_pct ?? 0), Math.max(0, Math.round(num(b.p2_days))), String(b.p2_condition || '').trim(),
    String(b.p2_vn || '').trim(), String(b.p2_en || '').trim(),
    getVnDateTime(),
  ]);
  clearServerCache();
  await logAudit(req, 'UPSERT_PAYMENT_TERM', 'PAYMENT_TERM', code, `Lưu mã điều khoản thanh toán ${code}`);
  res.json({ ok: true, code });
}));

merchandiseRouter.delete('/api/merchandise/payment-terms/:code', requireAnyPerm(['merchandise.ap', 'delete'], ['merchandise', 'delete']), wrap(async (req, res) => {
  const code = String(req.params.code || '').trim();
  await dbRun(`DELETE FROM payment_terms WHERE code = ?`, [code]);
  clearServerCache();
  res.json({ ok: true });
}));

merchandiseRouter.put('/api/merchandise/suppliers/:code/payment-term', requireAnyPerm(['merchandise.ap', 'update'], ['merchandise.suppliers', 'update'], ['merchandise', 'update']), wrap(async (req, res) => {
  const supCode = String(req.params.code || '').trim();
  const termCode = String(req.body?.payment_term_code || '').trim();
  await dbRun(`UPDATE partners SET payment_term_code = ? WHERE code = ?`, [termCode, supCode]);
  clearServerCache();
  await logAudit(req, 'ASSIGN_SUPPLIER_PAYMENT_TERM', 'PARTNER', supCode, `Gán Payment Term ${termCode || '—'} cho NCC ${supCode}`);
  res.json({ ok: true });
}));

merchandiseRouter.post('/api/merchandise/ap-payments/create-pr', requireAnyPerm(['merchandise.ap', 'create'], ['merchandise.ap', 'update']), wrap(async (req, res) => {
  const ids = (Array.isArray(req.body?.payment_ids) ? req.body.payment_ids : []).map(Number).filter(Boolean);
  if (!ids.length) return res.status(400).json({ error: 'Vui lòng tick chọn ít nhất 1 đợt thanh toán để tạo Payment Request.' });
  const ph = ids.map(() => '?').join(',');
  const rows = await dbAll(`SELECT * FROM po_payments WHERE id IN (${ph}) ORDER BY id ASC`, ids);
  if (!rows.length) return res.status(404).json({ error: 'Không tìm thấy đợt thanh toán.' });

  const today = getVnIsoDate();
  const prNo = String(req.body?.pr_no || '').trim() || (await nextSeqDocNo('po_payments', 'pr_no', 'PR'));
  const submitDate = String(req.body?.submit_portal_date || today).trim();

  await dbBatch(rows.map(r => ({
    sql: `UPDATE po_payments SET pr_no = ?, pr_creation_date = ?, submit_portal_date = CASE WHEN COALESCE(submit_portal_date,'') = '' THEN ? ELSE submit_portal_date END, updated_at = ? WHERE id = ?`,
    args: [prNo, today, submitDate, getVnDateTime(), r.id],
  })));

  const first = rows[0];
  const partner = first.supplier_code
    ? await dbGet(`SELECT * FROM partners WHERE code = ?`, [first.supplier_code])
    : await dbGet(`SELECT * FROM partners WHERE legal_name = ? OR name = ? LIMIT 1`, [first.supplier_name, first.supplier_name]);
  const poNos = Array.from(new Set(rows.map(r => r.po_no).filter(Boolean)));
  const cloudNos = Array.from(new Set(rows.map(r => r.po_cloud_no).filter(Boolean)));
  const invNos = Array.from(new Set(rows.map(r => r.invoice_ref).filter(Boolean)));
  const totalAmount = Math.round(rows.reduce((s, r) => s + num(r.amount_vnd), 0));

  clearServerCache();
  await logAudit(req, 'CREATE_PO_PR', 'PO_PAYMENT', prNo, `Tạo Payment Request ${prNo} cho ${poNos.join(', ')} (${totalAmount.toLocaleString('vi-VN')} đ)`);

  res.json({
    ok: true,
    pr: {
      pr_no: prNo,
      pr_date: today,
      employee_name: req.user?.full_name || 'Phạm Thị Thảo',
      department: 'Benom',
      supplier_name: partner?.legal_name || first.supplier_name,
      supplier_address: partner?.address || '',
      bank_account: partner?.bank_account || '',
      bank_name: partner?.bank_name || '',
      contract_no: partner?.contract_no || '',
      deadline: rows.map(r => r.due_date).filter(Boolean).sort()[0] || '',
      po_nos: poNos,
      cloud_nos: cloudNos,
      invoice_nos: invNos,
      total_amount: totalAmount,
      rows,
    },
  });
}));
