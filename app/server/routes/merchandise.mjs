import { Router } from 'express';
import { dbAll, dbBatch, dbGet, dbRun } from '../db.mjs';
import { requireAnyPerm, requirePerm } from '../auth.mjs';
import { getServerCache, setServerCache } from '../lib/cache.mjs';
import {
  clearServerCache,
  getVnDateTime,
  getVnIsoDate,
  logAudit,
  nextPoNo,
  nextSlipNo,
  num,
  wrap,
} from '../lib/helpers.mjs';
import { merchandiseApRouter } from './merchandiseApRoutes.mjs';
import { merchandisePortfolioRouter } from './merchandisePortfolioRoutes.mjs';
import { supplierEvalRouter } from './supplierEvalRoutes.mjs';

export const merchandiseRouter = Router();

function computePoTotals(rawItems, rawVatRate, rawPayMode, rawDepPct) {
  const defaultVat = Math.max(0, Number(rawVatRate ?? 8) || 0);
  const items = (Array.isArray(rawItems) ? rawItems : []).map(it => {
    const qty = Math.max(1, Number(it.qty) || 1);
    const unitPrice = Math.max(0, Number(it.unit_price) || 0);
    const discPct = Math.max(0, Math.min(100, Number(it.discount_pct) || 0));
    const rebatePct = Math.max(0, Math.min(100, Number(it.additional_rebate_pct) || 0));
    const unitAfterDisc = it.unit_price_after_disc !== undefined && Number(it.unit_price_after_disc) > 0 && discPct === 0 && rebatePct === 0
      ? Math.round(Number(it.unit_price_after_disc))
      : Math.round(unitPrice * (1 - discPct / 100) * (1 - rebatePct / 100));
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
      additional_rebate_pct: rebatePct,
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

  // If user switched payment term between 1-time and 2-times while NO tranche is Paid yet, rebuild unpaid schedule cleanly
  const anyPaid = existingPays.some(p => p.status === 'Paid');
  const wantsTwoTimes = Boolean(term && term.payment_type === '2 TIMES' && Number(term.p2_pct) > 0);
  const currentlyTwoTimes = existingPays.length >= 2;
  if (!anyPaid && existingPays.length > 0 && wantsTwoTimes !== currentlyTwoTimes) {
    await dbRun(`DELETE FROM po_payments WHERE (po_id = ? OR po_no = ?) AND status != 'Paid'`, [po.id, po.po_no]);
    const total = Number(po.total_after_vat) || 0;
    if (total > 0) {
      if (wantsTwoTimes) {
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
        const days = term ? (Number(term.p1_days) || 0) : 0;
        const due1 = actualDate ? (days > 0 ? addDaysFromEndOfMonthIso(actualDate, days) : actualDate) : '';
        await dbRun(
          `INSERT INTO po_payments (po_id, po_no, po_cloud_no, supplier_code, supplier_name, payment_stage, payment_term_code, payment_no, payment_pct, amount_vnd, trigger_date, due_date, status, created_by)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          [po.id, po.po_no, po.po_cloud_no || '', po.supplier_code || '', po.supplier_name, 'Thanh toán 100%', term?.code || termCode || '1 TIME', 1, 100, total, actualDate, due1, 'Pending', actorName]
        );
      }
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

// Static /next-no, /lookup-sku and /calendar MUST stay before /:id (CS-005)
merchandiseRouter.get('/api/purchase-orders/next-no', requirePerm('merchandise.orders', 'view'), wrap(async (req, res) => {
  res.json({ po_no: await nextBnPoNo(req.query.date) });
}));

// Smart multi-source SKU & purchase unit price lookup for PO Template (products -> PO history -> Cloud Receipts -> ERP Snapshots)
merchandiseRouter.get('/api/purchase-orders/lookup-sku', requireAnyPerm(['merchandise.orders', 'view'], ['merchandise', 'view']), wrap(async (req, res) => {
  const q = String(req.query.q || '').trim();
  const limit = Math.min(20, Math.max(1, Number(req.query.limit) || 10));
  if (q.length < 2) return res.json([]);
  const like = `%${q}%`;

  const [prodRows, receiptRows, snapRows] = await Promise.all([
    dbAll(
      `SELECT barcode, sku, name_vn, name_en, unit, cost_price, retail_price, moq, product_type, supplier_code, supplier_name,
              COALESCE(discount_included_pct, 0) as discount_included_pct,
              COALESCE(additional_rebate_pct, 0) as additional_rebate_pct
       FROM products
       WHERE barcode = ? OR barcode LIKE ? OR name_vn LIKE ? OR name_en LIKE ? OR sku LIKE ?
       ORDER BY CASE WHEN barcode = ? THEN 0 ELSE 1 END, name_vn ASC
       LIMIT ?`,
      [q, like, like, like, like, q, limit]
    ),
    dbAll(
      `SELECT barcode, item_name, purchase_unit_price, supplier_code, supplier_name, purchased_date
       FROM supplier_cloud_receipts
       WHERE barcode = ? OR barcode LIKE ? OR item_name LIKE ?
       ORDER BY CASE WHEN barcode = ? THEN 0 ELSE 1 END, purchased_date DESC, id DESC
       LIMIT ?`,
      [q, like, like, q, limit * 2]
    ),
    dbAll(
      `SELECT barcode, product_name, close_qty, close_cst, supplier_code, target_month
       FROM erp_snapshots
       WHERE barcode = ? OR barcode LIKE ? OR product_name LIKE ?
       ORDER BY CASE WHEN barcode = ? THEN 0 ELSE 1 END, target_month DESC, id DESC
       LIMIT ?`,
      [q, like, like, q, limit * 2]
    ),
  ]);

  const byBc = new Map();
  for (const p of prodRows) {
    const bc = String(p.barcode || '').trim();
    if (!bc) continue;
    byBc.set(bc, {
      barcode: bc,
      sku: p.sku || '',
      name_vn: p.name_vn || '',
      name_en: p.name_en || '',
      unit: p.unit || 'Cái',
      cost_price: Number(p.cost_price) || 0,
      discount_included_pct: Number(p.discount_included_pct) || 0,
      additional_rebate_pct: Number(p.additional_rebate_pct) || 0,
      retail_price: Number(p.retail_price) || 0,
      moq: Number(p.moq) || 0,
      product_type: p.product_type || '',
      supplier_code: p.supplier_code || '',
      supplier_name: p.supplier_name || '',
      price_source: Number(p.cost_price) > 0 ? 'master' : '',
    });
  }
  for (const r of receiptRows) {
    const bc = String(r.barcode || '').trim();
    if (!bc) continue;
    const price = Math.round(Number(r.purchase_unit_price) || 0);
    if (!byBc.has(bc)) {
      byBc.set(bc, {
        barcode: bc,
        sku: '',
        name_vn: r.item_name || bc,
        name_en: '',
        unit: 'Cái',
        cost_price: price,
        retail_price: 0,
        moq: 0,
        product_type: 'Cloud Receipt',
        supplier_code: r.supplier_code || '',
        supplier_name: r.supplier_name || '',
        price_source: price > 0 ? 'cloud_receipt' : '',
      });
    } else {
      const cur = byBc.get(bc);
      if (cur.cost_price <= 0 && price > 0) {
        cur.cost_price = price;
        cur.price_source = 'cloud_receipt';
      }
    }
  }
  for (const s of snapRows) {
    const bc = String(s.barcode || '').trim();
    if (!bc) continue;
    const unitCost = (Number(s.close_qty) > 0 && Number(s.close_cst) > 0)
      ? Math.round(Number(s.close_cst) / Number(s.close_qty))
      : 0;
    if (!byBc.has(bc)) {
      byBc.set(bc, {
        barcode: bc,
        sku: '',
        name_vn: s.product_name || bc,
        name_en: '',
        unit: 'Cái',
        cost_price: unitCost,
        retail_price: 0,
        moq: 0,
        product_type: 'Cloud Inventory',
        supplier_code: s.supplier_code || '',
        supplier_name: s.supplier_code || '',
        price_source: unitCost > 0 ? 'inventory' : '',
      });
    } else {
      const cur = byBc.get(bc);
      if (cur.cost_price <= 0 && unitCost > 0) {
        cur.cost_price = unitCost;
        cur.price_source = 'inventory';
      }
    }
  }

  // Also backfill cost_price from latest PO items / Cloud receipts for any matched barcode still at 0
  const zeroBcs = Array.from(byBc.values()).filter(x => x.cost_price <= 0).map(x => x.barcode);
  if (zeroBcs.length > 0) {
    const ph = zeroBcs.map(() => '?').join(',');
    const [poPrices, recPrices] = await Promise.all([
      dbAll(`SELECT barcode, unit_price, unit_price_after_disc FROM purchase_order_items WHERE barcode IN (${ph}) AND unit_price > 0 ORDER BY id DESC`, zeroBcs),
      dbAll(`SELECT barcode, purchase_unit_price FROM supplier_cloud_receipts WHERE barcode IN (${ph}) AND purchase_unit_price > 0 ORDER BY purchased_date DESC, id DESC`, zeroBcs),
    ]);
    for (const r of poPrices) {
      const cur = byBc.get(String(r.barcode || '').trim());
      if (cur && cur.cost_price <= 0) {
        cur.cost_price = Math.round(Number(r.unit_price_after_disc || r.unit_price) || 0);
        cur.price_source = 'po_history';
      }
    }
    for (const r of recPrices) {
      const cur = byBc.get(String(r.barcode || '').trim());
      if (cur && cur.cost_price <= 0) {
        cur.cost_price = Math.round(Number(r.purchase_unit_price) || 0);
        cur.price_source = 'cloud_receipt';
      }
    }
  }

  res.json(Array.from(byBc.values()).slice(0, limit));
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
  clearServerCache({ keepRawAnalytics: true });
  await logAudit(req, 'UPDATE_PO_SCHEDULE', 'PO', ex.po_no, `Cập nhật lịch giao ${ex.po_no}: xác nhận=${nextConf || '—'}, thực nhận=${nextAct || '—'}, PO Cloud=${nextCloud || '—'}`);
  res.json({ ok: true });
}));

merchandiseRouter.get('/api/purchase-orders', requirePerm('merchandise.orders', 'view'), wrap(async (req, res) => {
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

merchandiseRouter.get('/api/purchase-orders/:id', requirePerm('merchandise.orders', 'view'), wrap(async (req, res) => {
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
      sql: `INSERT INTO purchase_order_items (po_id, product_code, barcode, product_name, image_url, unit, qty, received_qty, unit_price, discount_pct, additional_rebate_pct, unit_price_after_disc, vat_rate, line_total, remark)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      args: [poId, it.product_code, it.barcode, it.product_name, it.image_url, it.unit, it.qty, it.received_qty, it.unit_price, it.discount_pct, it.additional_rebate_pct, it.unit_price_after_disc, it.vat_rate, it.line_total, it.remark],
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
      sql: `INSERT INTO purchase_order_items (po_id, product_code, barcode, product_name, image_url, unit, qty, received_qty, unit_price, discount_pct, additional_rebate_pct, unit_price_after_disc, vat_rate, line_total, remark)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      args: [poId, it.product_code, it.barcode, it.product_name, it.image_url, it.unit, it.qty, it.received_qty, it.unit_price, it.discount_pct, it.additional_rebate_pct, it.unit_price_after_disc, it.vat_rate, it.line_total, it.remark],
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

merchandiseRouter.put('/api/purchase-orders/:id/payment-status', requirePerm('merchandise', 'update'), wrap(async (req, res) => {
  const poId = Number(req.params.id);
  const nextStatus = String(req.body?.payment_status || '').trim();
  const ALLOWED = ['Pending', 'Partial', 'Paid', 'Overdue'];
  if (!ALLOWED.includes(nextStatus)) {
    return res.status(400).json({ error: `Trạng thái thanh toán không hợp lệ (${nextStatus}).` });
  }
  const po = await dbGet(`SELECT * FROM purchase_orders WHERE id = ?`, [poId]);
  if (!po) return res.status(404).json({ error: 'Không tìm thấy Đơn Đặt Hàng (PO).' });
  if (Number(po.is_sample)) {
    return res.status(400).json({ error: 'Đơn Hàng Mẫu (Sample PO) không theo dõi thanh toán.' });
  }
  const todayIso = getVnIsoDate();
  const now = getVnDateTime();
  const actor = req.user?.full_name || req.user?.email || 'System';
  const pays = await dbAll(`SELECT * FROM po_payments WHERE po_id = ? OR po_no = ? ORDER BY payment_no ASC, id ASC`, [poId, po.po_no]);

  if (pays.length === 0) {
    await dbRun(
      `INSERT INTO po_payments (po_id, po_no, po_cloud_no, supplier_code, supplier_name, payment_stage, payment_term_code, payment_no, payment_pct, amount_vnd, trigger_date, due_date, paid_date, status, created_by, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        po.id, po.po_no, po.po_cloud_no || '', po.supplier_code || '', po.supplier_name,
        'Thanh toán 100%', po.payment_term_code || '', 1, 100, Number(po.total_after_vat) || 0,
        po.po_date || todayIso, po.po_date || todayIso, nextStatus === 'Paid' ? todayIso : '',
        nextStatus === 'Partial' ? 'Approved' : nextStatus, actor, now,
      ]
    );
  } else if (nextStatus === 'Paid') {
    await dbRun(
      `UPDATE po_payments SET status = 'Paid', paid_date = COALESCE(NULLIF(paid_date, ''), ?), updated_at = ? WHERE po_id = ? OR po_no = ?`,
      [todayIso, now, poId, po.po_no]
    );
  } else if (nextStatus === 'Partial') {
    // Mark first tranche Paid, remaining Pending (or Approved if single tranche)
    if (pays.length >= 2) {
      await dbBatch([
        { sql: `UPDATE po_payments SET status = 'Paid', paid_date = COALESCE(NULLIF(paid_date, ''), ?), updated_at = ? WHERE id = ?`, args: [todayIso, now, pays[0].id] },
        ...pays.slice(1).map(p => ({ sql: `UPDATE po_payments SET status = 'Pending', paid_date = '', updated_at = ? WHERE id = ?`, args: [now, p.id] })),
      ]);
    } else {
      await dbRun(`UPDATE po_payments SET status = 'Approved', paid_date = '', updated_at = ? WHERE id = ?`, [now, pays[0].id]);
    }
  } else {
    await dbRun(
      `UPDATE po_payments SET status = ?, paid_date = '', updated_at = ? WHERE po_id = ? OR po_no = ?`,
      [nextStatus, now, poId, po.po_no]
    );
  }

  clearServerCache();
  await logAudit(req, 'UPDATE_PO_PAYMENT_STATUS', 'PO_PAYMENT', po.po_no, `Cập nhật trạng thái thanh toán ${po.po_no} → ${nextStatus}`);
  res.json({ ok: true, po_id: poId, payment_status: nextStatus });
}));

merchandiseRouter.post('/api/purchase-orders/:id/create-pr', requirePerm('merchandise', 'create'), wrap(async (req, res) => {
  const poId = Number(req.params.id);
  const po = await dbGet(`SELECT * FROM purchase_orders WHERE id = ?`, [poId]);
  if (!po) return res.status(404).json({ error: 'Không tìm thấy Đơn Đặt Hàng (PO).' });
  if (Number(po.is_sample)) {
    return res.status(400).json({ error: 'Đơn Hàng Mẫu (Sample PO) không tạo Payment Request.' });
  }
  const todayIso = getVnIsoDate();
  const now = getVnDateTime();
  const actor = req.user?.full_name || req.user?.email || 'System';
  let pays = await dbAll(`SELECT * FROM po_payments WHERE (po_id = ? OR po_no = ?) AND status != 'Paid' ORDER BY payment_no ASC, id ASC`, [poId, po.po_no]);
  if (pays.length === 0) {
    const allPays = await dbAll(`SELECT * FROM po_payments WHERE po_id = ? OR po_no = ? ORDER BY payment_no ASC, id ASC`, [poId, po.po_no]);
    if (allPays.length > 0) {
      pays = allPays;
    } else {
      const ins = await dbRun(
        `INSERT INTO po_payments (po_id, po_no, po_cloud_no, supplier_code, supplier_name, payment_stage, payment_term_code, payment_no, payment_pct, amount_vnd, trigger_date, due_date, status, created_by, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [po.id, po.po_no, po.po_cloud_no || '', po.supplier_code || '', po.supplier_name, 'Thanh toán 100%', po.payment_term_code || '', 1, 100, Number(po.total_after_vat) || 0, po.po_date || todayIso, po.po_date || todayIso, 'Pending', actor, now]
      );
      const created = await dbGet(`SELECT * FROM po_payments WHERE id = ?`, [Number(ins.lastInsertRowid)]);
      if (created) pays = [created];
    }
  }
  const ym = todayIso.slice(0, 7).replace('-', '');
  const cntRow = await dbGet(`SELECT COUNT(DISTINCT pr_no) as c FROM po_payments WHERE pr_no LIKE ?`, [`PR-${ym}-%`]);
  const prNo = `PR-${ym}-${String((Number(cntRow?.c) || 0) + 1).padStart(3, '0')}`;
  await dbBatch(
    pays.map(p => ({
      sql: `UPDATE po_payments SET pr_no = ?, pr_creation_date = ?, updated_at = ? WHERE id = ?`,
      args: [prNo, todayIso, now, p.id],
    }))
  );
  const partner = po.supplier_code
    ? await dbGet(`SELECT * FROM partners WHERE code = ?`, [po.supplier_code])
    : null;
  const totalAmount = pays.reduce((s, r) => s + (Number(r.amount_vnd) || 0), 0);
  clearServerCache();
  await logAudit(req, 'CREATE_PR_FROM_PO', 'PO_PAYMENT', prNo, `Tạo Payment Request ${prNo} từ PO ${po.po_no} (${totalAmount.toLocaleString('vi-VN')} đ)`);
  res.json({
    ok: true,
    pr: {
      pr_no: prNo,
      pr_date: todayIso,
      employee_name: actor,
      department: 'Benom',
      supplier_name: partner?.legal_name || po.vendor_legal_name || po.supplier_name,
      supplier_address: partner?.address || po.vendor_address || '',
      bank_account: partner?.bank_account || po.vendor_bank_account || '',
      bank_name: partner?.bank_name || po.vendor_bank_name || '',
      contract_no: partner?.contract_no || po.contract_no || '',
      po_nos: [po.po_no],
      cloud_nos: po.po_cloud_no ? [po.po_cloud_no] : [],
      deadline: pays[0]?.due_date || po.confirmed_delivery_date || todayIso,
      total_amount: totalAmount,
      rows: pays,
    },
  });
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


// Mount split Merchandise sub-routers (Suppliers/AP/Payment Terms + Clearance/NPD/Portfolio + Supplier Evaluation)
merchandiseRouter.use(merchandiseApRouter);
merchandiseRouter.use(merchandisePortfolioRouter);
merchandiseRouter.use(supplierEvalRouter);
