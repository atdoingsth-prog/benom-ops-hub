import { Router } from 'express';
import * as XLSX from 'xlsx';
import { dbAll, dbBulkWrite, dbGet, dbRun } from '../db.mjs';
import { requireAnyPerm, requirePerm } from '../auth.mjs';
import { normalizeRole } from '../../shared/permissions.mjs';
import { getServerCache, setServerCache } from '../lib/cache.mjs';
import { clearServerCache, getVnDateTime, getVnIsoDate, logAudit, wrap } from '../lib/helpers.mjs';

export const supplierEvalRouter = Router();

function parseCsvRows(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  const src = String(text || '').replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += ch;
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field); field = '';
    } else if (ch === '\r') {
      continue;
    } else if (ch === '\n') {
      row.push(field); rows.push(row); row = []; field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field); rows.push(row);
  }
  return rows;
}

function parseNum(v) {
  const s = String(v ?? '').trim();
  if (!s || s === '-' || s === '#VALUE!' || s === '#N/A') return 0;
  const n = Number(s.replace(/,/g, '').replace(/%/g, '').trim());
  return Number.isFinite(n) ? n : 0;
}

function parseYmd(raw) {
  const s = String(raw || '').trim();
  if (/^\d{8}$/.test(s)) return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) {
    let a = Number(m[1]), b = Number(m[2]), y = Number(m[3]);
    const month = a > 12 ? b : a;
    const day = a > 12 ? a : b;
    return `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }
  return '';
}

function daysBetweenIso(d1, d2) {
  if (!d1 || !d2 || !/^\d{4}-\d{2}-\d{2}$/.test(d1) || !/^\d{4}-\d{2}-\d{2}$/.test(d2)) return null;
  const t1 = Date.parse(`${d1}T00:00:00Z`);
  const t2 = Date.parse(`${d2}T00:00:00Z`);
  if (!Number.isFinite(t1) || !Number.isFinite(t2)) return null;
  const diff = Math.round((t2 - t1) / 86400000);
  return diff >= 0 && diff <= 365 ? diff : null;
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function shortSupplierLabel(code, name) {
  const upper = String(name || '').toUpperCase();
  if (code === '100806') return 'Hiểu Đức';
  if (code === '100809') return 'Savimex';
  if (code === '100807') return 'Elek';
  if (code === '100808') return 'Cabay';
  if (code === '100830') return 'Hằng Nga';
  if (code === '100815') return 'An Đô';
  if (code === '100831') return 'Á Đông';
  if (code === '100891') return 'Gốm Nghệ';
  if (code === '100821') return 'Người Làm Vườn';
  if (code === '100820') return 'Lý Gia Viên (KINTO)';
  if (code === '100523') return 'Lý Gia Viên (HARIO)';
  if (code === '100839') return 'Gốm Nắng';
  if (code === '100818') return 'Quinta';
  if (code === '100810') return 'Bees4Life';
  if (code === '100234') return 'Nippon Kodo';
  if (code === '100645') return 'VN Glass Creation';
  if (code === '100819') return 'Springhill';
  if (code === '100814') return 'Blue In Green';
  if (code === '100813') return 'Sơn Farm Pacamara';
  if (code === '100812') return 'SKG';
  if (code === '100773') return 'Family Sakura';
  if (code === '100843') return 'Tbros (Ca Cao)';
  if (code === '100855') return 'Hương Nhu';
  if (code === '100811') return 'Imacha';
  if (code === '100845') return 'Thu Thủy (Happier)';
  if (code === '100866') return "Maison's Nectar";
  if (code === '100900') return 'Inara Holding';
  return upper.replace(/^CONG TY (TNHH|CO PHAN|TNHH MTV|TNHH MOT THANH VIEN)\s+/i, '').slice(0, 26) || code;
}

async function buildSupplierEvaluationPayload(periodKey = '2026-Q4') {
  const cacheKey = `merch:sup_eval:${periodKey}`;
  const cached = getServerCache(cacheKey);
  if (cached) return cached;

  const [
    partners,
    contracts,
    poLedger,
    livePos,
    livePayments,
    cloudReceipts,
    skuRows,
    products,
    qcReturns,
    qcLots,
    evaluations,
  ] = await Promise.all([
    dbAll(`SELECT code, name, legal_name, category, payment_term_code, sales_pic, tel, sales_fax_email, contract_no FROM partners`),
    dbAll(`SELECT partner_code, partner_name, status, expiry_date, compliance_status, po_gate_required FROM partner_contracts ORDER BY id DESC`),
    dbAll(`SELECT * FROM supplier_po_ledger ORDER BY year DESC, order_date DESC, id DESC`),
    dbAll(`SELECT id, po_no, po_date, po_category, supplier_code, supplier_name, po_cloud_no, purchase_slip_no, subtotal, total_after_vat, is_sample, status FROM purchase_orders WHERE status != 'Cancelled'`),
    dbAll(`SELECT po_no, po_cloud_no, supplier_code, amount_vnd, status FROM po_payments`),
    dbAll(`SELECT * FROM supplier_cloud_receipts`),
    dbAll(`SELECT * FROM supplier_sku_baseline`),
    dbAll(`SELECT barcode, name_vn, cost_price, retail_price, supplier_code, supplier_name FROM products`),
    dbAll(`SELECT supplier_name, COUNT(*) as cnt FROM qc_factory_returns GROUP BY supplier_name`).catch(() => []),
    dbAll(`SELECT supplier_code, supplier_name, SUM(CASE WHEN result = 'Fail' OR defect_qty > 0 THEN 1 ELSE 0 END) as fail_cnt FROM qc_lot_inspections GROUP BY supplier_code, supplier_name`).catch(() => []),
    dbAll(`SELECT * FROM supplier_evaluations WHERE period_key = ?`, [periodKey]),
  ]);

  const partnerMap = new Map();
  for (const p of partners) {
    if (p.code) partnerMap.set(String(p.code).trim(), p);
  }

  const contractByCode = new Map();
  for (const c of contracts) {
    const code = String(c.partner_code || '').trim();
    if (code && !contractByCode.has(code)) contractByCode.set(code, c);
  }

  const prodByBarcode = new Map();
  for (const pr of products) {
    if (pr.barcode) prodByBarcode.set(String(pr.barcode).trim(), pr);
  }

  const evalByCode = new Map();
  for (const ev of evaluations) {
    evalByCode.set(String(ev.supplier_code || '').trim(), ev);
  }

  // Build supplier universe (all 27 baseline suppliers + any supplier with POs)
  const supMap = new Map();
  const ensureSup = (code, name, groupHint) => {
    const c = String(code || '').trim();
    if (!c) return null;
    if (!supMap.has(c)) {
      const p = partnerMap.get(c);
      const grpRaw = groupHint || p?.category || 'Trading / Wholeseller';
      const isFactory = /factory|manufactur|sản xuất/i.test(grpRaw);
      supMap.set(c, {
        supplier_code: c,
        supplier_name: name || p?.name || c,
        short_name: shortSupplierLabel(c, name || p?.name || c),
        supplier_group: isFactory ? 'Factory / Manufacturer' : 'Trading / Wholeseller',
        group_code: isFactory ? 'FACTORY' : 'TRADING',
        payment_term_code: p?.payment_term_code || '',
        contract_no: p?.contract_no || '',
        contact_name: p?.sales_pic || '',
        phone: p?.tel || '',
        email: p?.sales_fax_email || '',
        // PO 2025
        po_count_2025: 0,
        po_comm_2025: 0,
        po_sample_2025: 0,
        po_val_2025: 0,
        paid_2025: 0,
        // PO 2026
        po_count_2026: 0,
        po_comm_2026: 0,
        po_sample_2026: 0,
        po_val_2026: 0,
        paid_2026: 0,
        unpaid_2026: 0,
        po_monthly_2026: Array(12).fill(0),
        live_po_count: 0,
        // Sales & Inv 2026
        sales_monthly_2026: Array(12).fill(0),
        sales_qty_2026: 0,
        rev_excl_vat_2026: 0,
        inv_qty_3001: 0,
        inv_qty_9005: 0,
        inv_qty_total: 0,
        inv_cost_3001: 0,
        inv_cost_9005: 0,
        inv_cost_total: 0,
        sku_total: 0,
        sku_active: 0,
        dead_stock_skus: 0,
        dead_stock_cost: 0,
        est_cogs_2026: 0,
        margin_rev_base: 0,
        // Cloud receipts
        receipt_lines: 0,
        filled_lines: 0,
        lead_time_days: [],
        adjust_slips: new Set(),
        // QC
        qc_defect_count: 0,
      });
    }
    return supMap.get(c);
  };

  // Seed universe from SKU baseline first (guarantees all 27 suppliers incl. 100523 & 100820 separate)
  for (const s of skuRows) {
    const sup = ensureSup(s.supplier_code, s.supplier_name, s.supplier_group);
    if (!sup) continue;
    sup.sku_total += 1;
    const qty = Number(s.qty_total) || 0;
    const rev = Number(s.rev_excl_vat) || 0;
    const invQ = Number(s.inv_qty_total) || 0;
    const invC = Number(s.inv_cost_total) || 0;
    if (qty > 0) sup.sku_active += 1;
    if (qty <= 0 && invQ > 0) {
      sup.dead_stock_skus += 1;
      sup.dead_stock_cost += invC;
    }
    sup.sales_qty_2026 += qty;
    sup.rev_excl_vat_2026 += rev;
    sup.inv_qty_3001 += Number(s.inv_qty_3001) || 0;
    sup.inv_qty_9005 += Number(s.inv_qty_9005) || 0;
    sup.inv_qty_total += invQ;
    sup.inv_cost_3001 += Number(s.inv_cost_3001) || 0;
    sup.inv_cost_9005 += Number(s.inv_cost_9005) || 0;
    sup.inv_cost_total += invC;
    for (let m = 1; m <= 12; m++) {
      sup.sales_monthly_2026[m - 1] += Number(s[`qty_m${m}`]) || 0;
    }
    // Estimate COGS from inventory unit cost or Master product cost_price
    if (qty > 0) {
      const pr = prodByBarcode.get(String(s.barcode_n || '').trim());
      const unitCost = invQ > 0 && invC > 0 ? invC / invQ : (Number(pr?.cost_price) || 0);
      if (unitCost > 0) {
        sup.est_cogs_2026 += unitCost * qty;
        sup.margin_rev_base += rev;
      }
    }
  }

  // Ensure 100900 (Inara) is also included even with 0 SKU sales/POs
  if (partnerMap.has('100900')) {
    const p = partnerMap.get('100900');
    ensureSup('100900', p.name, p.category);
  } else {
    ensureSup('100900', 'CÔNG TY CỔ PHẦN INARA VIỆT NAM HOLDING', 'Trading / Wholeseller');
  }

  // Track existing ledger PO keys to prevent double-counting with live purchase_orders
  const seenLedgerCloudNos = new Set();
  const seenLedgerBnNos = new Set();

  for (const r of poLedger) {
    const sup = ensureSup(r.supplier_code, r.supplier_name, r.supplier_group);
    if (!sup) continue;
    if (r.po_cloud_no) seenLedgerCloudNos.add(String(r.po_cloud_no).trim());
    if (r.bn_po_no) seenLedgerBnNos.add(String(r.bn_po_no).trim().toUpperCase());
    const isSample = r.po_type === 'SAMPLE';
    const excl = Number(r.amount_excl_vat) || 0;
    const incl = Number(r.amount_incl_vat) || 0;
    const isUnpaid = /chưa/i.test(String(r.payment_status || ''));

    if (Number(r.year) === 2025) {
      sup.po_count_2025 += 1;
      if (isSample) sup.po_sample_2025 += 1;
      else sup.po_comm_2025 += 1;
      sup.po_val_2025 += excl;
      sup.paid_2025 += incl;
    } else {
      sup.po_count_2026 += 1;
      if (isSample) sup.po_sample_2026 += 1;
      else sup.po_comm_2026 += 1;
      sup.po_val_2026 += excl;
      if (isUnpaid) sup.unpaid_2026 += incl;
      else sup.paid_2026 += incl;
      const m = Number(r.order_month) || 0;
      if (m >= 1 && m <= 12) sup.po_monthly_2026[m - 1] += 1;
    }
  }

  // Overlay live POs from purchase_orders created in benom hub that are NOT yet in historical ledger
  const unpaidByPoNo = new Map();
  for (const pay of livePayments) {
    if (pay.status !== 'Paid') {
      const k = String(pay.po_no || '').trim().toUpperCase();
      unpaidByPoNo.set(k, (unpaidByPoNo.get(k) || 0) + (Number(pay.amount_vnd) || 0));
    }
  }
  for (const po of livePos) {
    const code = String(po.supplier_code || '').trim();
    if (!code) continue;
    const poNoKey = String(po.po_no || '').trim().toUpperCase();
    const cloudKey = String(po.po_cloud_no || '').trim();
    const sup = ensureSup(code, po.supplier_name, po.po_category === 'FACTORY' ? 'Factory / Manufacturer' : 'Trading / Wholeseller');
    if (!sup) continue;
    sup.live_po_count += 1;
    // Only add to 2026 KPI totals if this PO is genuinely new (not already in historical 2025-2026 ledger)
    if ((poNoKey && seenLedgerBnNos.has(poNoKey)) || (cloudKey && seenLedgerCloudNos.has(cloudKey))) continue;
    const yr = Number(String(po.po_date || '').slice(0, 4)) || 2026;
    if (yr >= 2026) {
      sup.po_count_2026 += 1;
      if (Number(po.is_sample)) sup.po_sample_2026 += 1;
      else sup.po_comm_2026 += 1;
      sup.po_val_2026 += Number(po.subtotal) || 0;
      const unpaid = unpaidByPoNo.get(poNoKey) || 0;
      const totalIncl = Number(po.total_after_vat) || 0;
      sup.unpaid_2026 += unpaid;
      sup.paid_2026 += Math.max(0, totalIncl - unpaid);
      const m = Number(String(po.po_date || '').slice(5, 7)) || 0;
      if (m >= 1 && m <= 12) sup.po_monthly_2026[m - 1] += 1;
    }
  }

  // Cloud Purchase Receipts (Lead time, Fill Rate, Adjust Slips)
  for (const cr of cloudReceipts) {
    const sup = supMap.get(String(cr.supplier_code || '').trim());
    if (!sup) continue;
    sup.receipt_lines += 1;
    if ((Number(cr.purchased_qty) || 0) > 0) sup.filled_lines += 1;
    if (cr.adjust_slip_no && String(cr.adjust_slip_no).trim()) {
      sup.adjust_slips.add(String(cr.adjust_slip_no).trim());
    }
    const lt = daysBetweenIso(cr.order_date, cr.purchased_date);
    if (lt !== null) sup.lead_time_days.push(lt);
  }

  // QC defects (match by supplier_code or supplier_name substring)
  for (const ql of qcLots) {
    const c = String(ql.supplier_code || '').trim();
    if (c && supMap.has(c)) {
      supMap.get(c).qc_defect_count += Number(ql.fail_cnt) || 0;
    }
  }
  for (const qr of qcReturns) {
    const nm = String(qr.supplier_name || '').trim().toLowerCase();
    if (!nm) continue;
    for (const sup of supMap.values()) {
      if (sup.supplier_name.toLowerCase().includes(nm) || sup.short_name.toLowerCase().includes(nm)) {
        sup.qc_defect_count += Number(qr.cnt) || 0;
        break;
      }
    }
  }

  // Peer-group max revenue for fair normalization (Factory vs Trading)
  const allSups = Array.from(supMap.values());
  const maxRevFactory = Math.max(1, ...allSups.filter(s => s.group_code === 'FACTORY').map(s => s.rev_excl_vat_2026));
  const maxRevTrading = Math.max(1, ...allSups.filter(s => s.group_code === 'TRADING').map(s => s.rev_excl_vat_2026));

  const todayIso = getVnIsoDate();
  const scorecard = allSups.map(s => {
    const has25 = s.po_count_2025 > 0;
    const has26 = s.po_count_2026 > 0;
    const cooperation_status =
      has25 && has26 ? 'Có giao dịch cả 2025 và 2026'
      : !has25 && has26 ? 'NCC mới phát sinh năm 2026'
      : has25 && !has26 ? 'Chỉ phát sinh 2025'
      : 'Chưa phát sinh PO 2025-2026';
    const cooperation_status_en =
      has25 && has26 ? 'Active in both 2025 & 2026'
      : !has25 && has26 ? 'New Supplier in 2026'
      : has25 && !has26 ? '2025 Only (Inactive 2026)'
      : 'No POs in 2025–2026';

    const po_yoy_pct = s.po_val_2025 > 0
      ? Number((((s.po_val_2026 - s.po_val_2025) / s.po_val_2025) * 100).toFixed(1))
      : null;

    const active_sku_ratio_pct = s.sku_total > 0
      ? Number(((s.sku_active / s.sku_total) * 100).toFixed(1))
      : 0;

    // Margin % and GMROI
    const avg_margin_pct = s.margin_rev_base > 0
      ? Number(clamp(((s.margin_rev_base - s.est_cogs_2026) / s.margin_rev_base) * 100, 0, 90).toFixed(1))
      : (s.group_code === 'FACTORY' ? 42.0 : 35.0);

    const est_gross_profit = Math.round(s.rev_excl_vat_2026 * (avg_margin_pct / 100));
    const gmroi = s.inv_cost_total > 0
      ? Number((est_gross_profit / s.inv_cost_total).toFixed(2))
      : (s.rev_excl_vat_2026 > 0 ? 3.0 : 0);

    // Stock Cover (months) based on monthly COGS or monthly sales qty
    const est_cogs_total = s.rev_excl_vat_2026 * (1 - avg_margin_pct / 100);
    const monthly_cogs = est_cogs_total / 12;
    const stock_cover_months = monthly_cogs > 0
      ? Number((s.inv_cost_total / monthly_cogs).toFixed(1))
      : (s.inv_cost_total > 0 ? 99 : 0);

    // Cloud Receipt metrics
    const avg_lead_time_days = s.lead_time_days.length > 0
      ? Number((s.lead_time_days.reduce((a, b) => a + b, 0) / s.lead_time_days.length).toFixed(1))
      : null;
    const fill_rate_pct = s.receipt_lines > 0
      ? Number(((s.filled_lines / s.receipt_lines) * 100).toFixed(1))
      : null;
    const adjust_slip_count = s.adjust_slips.size;

    // ─── 70% Quantitative Score ───
    const peerMaxRev = s.group_code === 'FACTORY' ? maxRevFactory : maxRevTrading;
    // 1) Revenue scale (20 pts, sqrt curve so strong mid-tier isn't crushed)
    const revScore = s.rev_excl_vat_2026 > 0
      ? Number((Math.sqrt(s.rev_excl_vat_2026 / peerMaxRev) * 20).toFixed(1))
      : 0;
    // 2) Capital efficiency: GMROI (12 pts) + Stock Cover (8 pts)
    const gmroiScore = Number((clamp(gmroi / 1.5, 0, 1) * 12).toFixed(1));
    const coverScore = s.inv_cost_total <= 0
      ? (s.rev_excl_vat_2026 > 0 ? 6 : 0)
      : stock_cover_months <= 4 ? 8
      : stock_cover_months <= 8 ? 6
      : stock_cover_months <= 12 ? 4
      : stock_cover_months <= 24 ? 2
      : 0.5;
    // 3) SKU Health: Active SKU Ratio (10 pts) + Low Dead Stock Cost Ratio (5 pts)
    const activeScore = Number(((active_sku_ratio_pct / 100) * 10).toFixed(1));
    const deadRatio = s.inv_cost_total > 0 ? s.dead_stock_cost / s.inv_cost_total : 0;
    const deadScore = s.sku_total > 0 ? Number((clamp(1 - deadRatio, 0, 1) * 5).toFixed(1)) : 0;
    // 4) Reliability: Fill Rate (7 pts) + Low Adjust/QC Defects (5 pts) + Lead Time (3 pts)
    const fillScore = fill_rate_pct !== null ? Number(((fill_rate_pct / 100) * 7).toFixed(1)) : (has26 ? 5.5 : 3.5);
    const defectPenalty = adjust_slip_count * 1.2 + s.qc_defect_count * 1.5;
    const qcScore = Number(clamp(5 - defectPenalty, 0, 5).toFixed(1));
    const ltScore = avg_lead_time_days === null ? (has26 ? 2.2 : 1.5)
      : avg_lead_time_days <= 7 ? 3
      : avg_lead_time_days <= 14 ? 2.5
      : avg_lead_time_days <= 30 ? 1.8
      : 1.0;

    const quantitative_score = Number(clamp(revScore + gmroiScore + coverScore + activeScore + deadScore + fillScore + qcScore + ltScore, 0, 70).toFixed(1));

    // ─── 30% Qualitative Score — 3 Departments (Product 12đ · Operations 8đ · Sales 10đ) ───
    const ev = evalByCode.get(s.supplier_code);
    const prod_price_moq = ev ? clamp(Number(ev.prod_price_moq ?? ev.q_moq_price ?? 4) || 4, 1, 5) : 4;
    const prod_policy_legal = ev ? clamp(Number(ev.prod_policy_legal ?? ev.q_return_policy ?? 4) || 4, 1, 5) : 4;
    const ops_quality_pack = ev ? clamp(Number(ev.ops_quality_pack ?? ev.q_quality ?? 4) || 4, 1, 5) : 4;
    const ops_delivery_qc = ev ? clamp(Number(ev.ops_delivery_qc ?? ev.q_comm ?? 4) || 4, 1, 5) : 4;
    const sales_cust_sat = ev ? clamp(Number(ev.sales_cust_sat ?? 4) || 4, 1, 5) : 4;
    const sales_support_display = ev ? clamp(Number(ev.sales_support_display ?? 4) || 4, 1, 5) : 4;

    const prod_score = Number((((prod_price_moq + prod_policy_legal) / 10) * 12).toFixed(1));
    const ops_score = Number((((ops_quality_pack + ops_delivery_qc) / 10) * 8).toFixed(1));
    const sales_score = Number((((sales_cust_sat + sales_support_display) / 10) * 10).toFixed(1));
    const qualitative_score = Number(clamp(prod_score + ops_score + sales_score, 0, 30).toFixed(1));

    const prod_rated = Boolean(ev?.prod_rated_by);
    const ops_rated = Boolean(ev?.ops_rated_by);
    const sales_rated = Boolean(ev?.sales_rated_by);
    const rated_depts_count = (prod_rated ? 1 : 0) + (ops_rated ? 1 : 0) + (sales_rated ? 1 : 0);

    const dept_scores = {
      product: {
        c1: prod_price_moq,
        c2: prod_policy_legal,
        score: prod_score,
        max: 12,
        notes: ev?.prod_notes || '',
        rated: prod_rated,
        rated_by: ev?.prod_rated_by || '',
        rated_at: ev?.prod_rated_at || '',
      },
      ops: {
        c1: ops_quality_pack,
        c2: ops_delivery_qc,
        score: ops_score,
        max: 8,
        notes: ev?.ops_notes || '',
        rated: ops_rated,
        rated_by: ev?.ops_rated_by || '',
        rated_at: ev?.ops_rated_at || '',
      },
      sales: {
        c1: sales_cust_sat,
        c2: sales_support_display,
        score: sales_score,
        max: 10,
        notes: ev?.sales_notes || '',
        rated: sales_rated,
        rated_by: ev?.sales_rated_by || '',
        rated_at: ev?.sales_rated_at || '',
      },
    };

    const total_score = Number(clamp(quantitative_score + qualitative_score, 0, 100).toFixed(1));
    const tier =
      total_score >= 80 ? 'A'
      : total_score >= 65 ? 'B'
      : total_score >= 50 ? 'C'
      : 'D';

    // Action recommendation (VI + EN)
    let action_rec = 'Duy trì hợp tác & theo dõi định kỳ';
    let action_rec_en = 'Maintain partnership & monitor periodically';
    if (s.sku_total === 0 && !has26 && !has25) {
      action_rec = 'NCC mới — Hoàn tất hồ sơ pháp lý & đặt PO thử nghiệm';
      action_rec_en = 'New Supplier — Complete legal compliance & place trial PO';
    } else if (tier === 'A' && stock_cover_months <= 6) {
      action_rec = 'NCC Chiến lược — Ưu tiên mở rộng SKU & đàm phán chiết khấu';
      action_rec_en = 'Strategic Supplier — Expand SKU assortment & negotiate volume rebates';
    } else if (stock_cover_months >= 18 && s.inv_cost_total > 100_000_000) {
      action_rec = 'Tồn kho cao (>18M) — Tạm dừng PO mới, đẩy Clearance / Promotion';
      action_rec_en = 'Overstock (>18M cover) — Pause new POs, run Clearance / Promotion';
    } else if (s.dead_stock_cost > 50_000_000) {
      action_rec = 'Dead Stock lớn — Lập đề xuất xả hàng (Clearance RACI #5)';
      action_rec_en = 'High Dead Stock — Submit Clearance proposal (RACI #5)';
    } else if (s.unpaid_2026 > 0) {
      action_rec = `Còn công nợ ${Math.round(s.unpaid_2026 / 1_000_000)}M chưa submit — Đối soát Payment`;
      action_rec_en = `Unpaid AP ${Math.round(s.unpaid_2026 / 1_000_000)}M not submitted — Reconcile Payment`;
    } else if (fill_rate_pct !== null && fill_rate_pct < 70) {
      action_rec = 'Fill Rate thấp — Làm việc lại về năng lực giao đủ hàng';
      action_rec_en = 'Low Fill Rate — Review fulfillment capacity with supplier';
    } else if (tier === 'D') {
      action_rec = 'Hiệu quả thấp — Rà soát thu gọn danh mục hoặc thay thế NCC';
      action_rec_en = 'Low Performance — Rationalize catalog or evaluate alternative suppliers';
    } else if (tier === 'B') {
      action_rec = 'Ổn định — Tối ưu vòng quay tồn kho & lead time';
      action_rec_en = 'Stable — Optimize inventory turnover & lead time';
    }

    const contract = contractByCode.get(s.supplier_code);
    const contract_expired = Boolean(contract?.expiry_date && contract.expiry_date < todayIso);

    return {
      supplier_code: s.supplier_code,
      supplier_name: s.supplier_name,
      short_name: s.short_name,
      supplier_group: s.supplier_group,
      group_code: s.group_code,
      cooperation_status,
      cooperation_status_en,
      payment_term_code: s.payment_term_code,
      contract_no: s.contract_no,
      contract_status: contract ? (contract_expired ? 'Expired' : contract.status) : 'Missing',
      compliance_status: contract?.compliance_status || 'N/A',
      po_count_2025: s.po_count_2025,
      po_comm_2025: s.po_comm_2025,
      po_sample_2025: s.po_sample_2025,
      po_val_2025: Math.round(s.po_val_2025),
      paid_2025: Math.round(s.paid_2025),
      po_count_2026: s.po_count_2026,
      po_comm_2026: s.po_comm_2026,
      po_sample_2026: s.po_sample_2026,
      po_val_2026: Math.round(s.po_val_2026),
      paid_2026: Math.round(s.paid_2026),
      unpaid_2026: Math.round(s.unpaid_2026),
      po_yoy_pct,
      po_monthly_2026: s.po_monthly_2026,
      live_po_count: s.live_po_count,
      sales_monthly_2026: s.sales_monthly_2026,
      sales_qty_2026: Math.round(s.sales_qty_2026),
      rev_excl_vat_2026: Math.round(s.rev_excl_vat_2026),
      inv_qty_3001: Math.round(s.inv_qty_3001),
      inv_qty_9005: Math.round(s.inv_qty_9005),
      inv_qty_total: Math.round(s.inv_qty_total),
      inv_cost_3001: Math.round(s.inv_cost_3001),
      inv_cost_9005: Math.round(s.inv_cost_9005),
      inv_cost_total: Math.round(s.inv_cost_total),
      sku_total: s.sku_total,
      sku_active: s.sku_active,
      active_sku_ratio_pct,
      dead_stock_skus: s.dead_stock_skus,
      dead_stock_cost: Math.round(s.dead_stock_cost),
      avg_margin_pct,
      est_gross_profit,
      gmroi,
      stock_cover_months,
      avg_lead_time_days,
      fill_rate_pct,
      adjust_slip_count,
      receipt_lines: s.receipt_lines,
      qc_defect_count: s.qc_defect_count,
      score_breakdown: { revScore, gmroiScore, coverScore, activeScore, deadScore, fillScore, qcScore, ltScore },
      quantitative_score,
      dept_scores,
      rated_depts_count,
      qualitative_score,
      qualitative_notes: ev?.notes || '',
      evaluated_by: ev?.evaluated_by || '',
      evaluated_at: ev?.updated_at || '',
      is_rated: rated_depts_count > 0 || Boolean(ev),
      total_score,
      tier,
      action_rec,
      action_rec_en,
    };
  });

  // Sort by total_score desc, then revenue desc
  scorecard.sort((a, b) => (b.total_score - a.total_score) || (b.rev_excl_vat_2026 - a.rev_excl_vat_2026));
  scorecard.forEach((s, idx) => { s.rank = idx + 1; });

  // KPI Aggregates
  const factories = scorecard.filter(s => s.group_code === 'FACTORY');
  const tradings = scorecard.filter(s => s.group_code === 'TRADING');
  const sum = (arr, fn) => arr.reduce((acc, x) => acc + (Number(fn(x)) || 0), 0);

  const kpis = {
    total_suppliers: scorecard.length,
    factory_count: factories.length,
    trading_count: tradings.length,
    active_po_sups_2025: scorecard.filter(s => s.po_count_2025 > 0).length,
    active_po_sups_2026: scorecard.filter(s => s.po_count_2026 > 0).length,
    po_count_2025: sum(scorecard, s => s.po_count_2025),
    po_comm_2025: sum(scorecard, s => s.po_comm_2025),
    po_sample_2025: sum(scorecard, s => s.po_sample_2025),
    po_count_2026: sum(scorecard, s => s.po_count_2026),
    po_comm_2026: sum(scorecard, s => s.po_comm_2026),
    po_sample_2026: sum(scorecard, s => s.po_sample_2026),
    po_val_2025: sum(scorecard, s => s.po_val_2025),
    po_val_2026: sum(scorecard, s => s.po_val_2026),
    paid_2025: sum(scorecard, s => s.paid_2025),
    paid_2026: sum(scorecard, s => s.paid_2026),
    unpaid_2026: sum(scorecard, s => s.unpaid_2026),
    rev_total_2026: sum(scorecard, s => s.rev_excl_vat_2026),
    rev_factory_2026: sum(factories, s => s.rev_excl_vat_2026),
    rev_trading_2026: sum(tradings, s => s.rev_excl_vat_2026),
    sales_qty_total_2026: sum(scorecard, s => s.sales_qty_2026),
    sales_qty_factory_2026: sum(factories, s => s.sales_qty_2026),
    sales_qty_trading_2026: sum(tradings, s => s.sales_qty_2026),
    inv_qty_total: sum(scorecard, s => s.inv_qty_total),
    inv_cost_total: sum(scorecard, s => s.inv_cost_total),
    inv_cost_factory: sum(factories, s => s.inv_cost_total),
    inv_cost_trading: sum(tradings, s => s.inv_cost_total),
    dead_stock_cost_total: sum(scorecard, s => s.dead_stock_cost),
    dead_stock_skus_total: sum(scorecard, s => s.dead_stock_skus),
    tier_counts: {
      A: scorecard.filter(s => s.tier === 'A').length,
      B: scorecard.filter(s => s.tier === 'B').length,
      C: scorecard.filter(s => s.tier === 'C').length,
      D: scorecard.filter(s => s.tier === 'D').length,
    },
    rated_count: scorecard.filter(s => s.is_rated).length,
  };

  // Top 5 + Others Chart Builder
  const buildTop5Chart = (list) => {
    const sorted = [...list].sort((a, b) => b.rev_excl_vat_2026 - a.rev_excl_vat_2026);
    const top5 = sorted.slice(0, 5).map(s => ({
      code: s.supplier_code,
      name: s.short_name,
      revenue: s.rev_excl_vat_2026,
      inv_cost: s.inv_cost_total,
      score: s.total_score,
      tier: s.tier,
    }));
    const rest = sorted.slice(5);
    if (rest.length > 0) {
      top5.push({
        code: 'OTHERS',
        name: `Khác (${rest.length} NCC)`,
        revenue: sum(rest, x => x.rev_excl_vat_2026),
        inv_cost: sum(rest, x => x.inv_cost_total),
        score: 0,
        tier: '-',
      });
    }
    return top5;
  };

  const monthlyTrend = Array.from({ length: 12 }, (_, idx) => {
    const m = idx + 1;
    const poCount = sum(scorecard, s => s.po_monthly_2026[idx]);
    const qtyFac = sum(factories, s => s.sales_monthly_2026[idx]);
    const qtyTrd = sum(tradings, s => s.sales_monthly_2026[idx]);
    return {
      month: `T${String(m).padStart(2, '0')}`,
      po_count: poCount,
      sales_qty_factory: qtyFac,
      sales_qty_trading: qtyTrd,
      sales_qty_total: qtyFac + qtyTrd,
    };
  });

  const payload = {
    period_key: periodKey,
    generated_at: getVnDateTime(),
    kpis,
    charts: {
      factory_top5: buildTop5Chart(factories),
      trading_top5: buildTop5Chart(tradings),
      monthly_trend: monthlyTrend,
    },
    scorecard,
  };

  setServerCache(cacheKey, payload, 60000);
  return payload;
}

// 1. Main Scorecard & Dashboard API
supplierEvalRouter.get('/api/merchandise/supplier-evaluation', requireAnyPerm(['merchandise.evaluation', 'view'], ['merchandise.suppliers', 'view'], ['merchandise', 'view']), wrap(async (req, res) => {
  const period = String(req.query.period || '2026-Q4').trim() || '2026-Q4';
  const payload = await buildSupplierEvaluationPayload(period);
  res.json(payload);
}));

// 2. Per-Supplier SKU Heatmap T1-T12 + PO & Cloud Receipt Drill-down
supplierEvalRouter.get('/api/merchandise/supplier-evaluation/:code/skus', requireAnyPerm(['merchandise.evaluation', 'view'], ['merchandise.suppliers', 'view'], ['merchandise', 'view']), wrap(async (req, res) => {
  const code = String(req.params.code || '').trim();
  const [skuRows, poRows, receiptRows, products, partner] = await Promise.all([
    dbAll(`SELECT * FROM supplier_sku_baseline WHERE supplier_code = ? ORDER BY rev_excl_vat DESC, inv_cost_total DESC`, [code]),
    dbAll(`SELECT * FROM supplier_po_ledger WHERE supplier_code = ? ORDER BY year DESC, order_date DESC, id DESC`, [code]),
    dbAll(`SELECT * FROM supplier_cloud_receipts WHERE supplier_code = ? ORDER BY purchased_date DESC, order_date DESC, id DESC LIMIT 300`, [code]),
    dbAll(`SELECT barcode, name_vn, name_en, cost_price, retail_price, unit FROM products WHERE supplier_code = ?`, [code]),
    dbGet(`SELECT * FROM partners WHERE code = ?`, [code]),
  ]);

  const prodMap = new Map(products.map(p => [String(p.barcode || '').trim(), p]));
  const skus = skuRows.map(r => {
    const pr = prodMap.get(String(r.barcode_n || '').trim());
    const qtyTotal = Number(r.qty_total) || 0;
    const rev = Number(r.rev_excl_vat) || 0;
    const invQty = Number(r.inv_qty_total) || 0;
    const invCost = Number(r.inv_cost_total) || 0;
    const unitCost = invQty > 0 && invCost > 0 ? Math.round(invCost / invQty) : Math.round(Number(pr?.cost_price) || 0);
    const retailPrice = Math.round(Number(pr?.retail_price) || (qtyTotal > 0 ? (rev / qtyTotal) * 1.08 : 0));
    const avgMonthlySales = qtyTotal / 12;
    const isDead = qtyTotal <= 0 && invQty > 0;
    const isLow = qtyTotal > 0 && invQty <= Math.ceil(avgMonthlySales * 1.5);
    return {
      ...r,
      product_name_full: pr?.name_vn || r.product_name,
      product_name_en: pr?.name_en || '',
      unit: pr?.unit || 'Cái',
      unit_cost: unitCost,
      retail_price: retailPrice,
      is_dead_stock: isDead,
      is_low_stock: isLow,
      monthly_qty: [
        r.qty_m1, r.qty_m2, r.qty_m3, r.qty_m4, r.qty_m5, r.qty_m6,
        r.qty_m7, r.qty_m8, r.qty_m9, r.qty_m10, r.qty_m11, r.qty_m12,
      ].map(v => Number(v) || 0),
    };
  });

  res.json({
    supplier_code: code,
    partner: partner || null,
    skus,
    po_ledger: poRows,
    cloud_receipts: receiptRows,
  });
}));

// 3. Full 2025-2026 PO Ledger & Cloud Receipts Tab
supplierEvalRouter.get('/api/merchandise/supplier-evaluation/ledger', requireAnyPerm(['merchandise.evaluation', 'view'], ['merchandise.suppliers', 'view'], ['merchandise', 'view']), wrap(async (req, res) => {
  const year = String(req.query.year || 'ALL').trim();
  const supCode = String(req.query.supplier_code || '').trim();
  const poType = String(req.query.po_type || 'ALL').trim();
  const storeCode = String(req.query.store_code || 'ALL').trim();
  const q = String(req.query.q || '').trim().toLowerCase();

  const poWhere = ['1=1'];
  const poArgs = [];
  if (year === '2025' || year === '2026') { poWhere.push('year = ?'); poArgs.push(Number(year)); }
  if (supCode) { poWhere.push('supplier_code = ?'); poArgs.push(supCode); }
  if (poType === 'COMMERCIAL' || poType === 'SAMPLE') { poWhere.push('po_type = ?'); poArgs.push(poType); }

  const rcWhere = ['1=1'];
  const rcArgs = [];
  if (supCode) { rcWhere.push('supplier_code = ?'); rcArgs.push(supCode); }
  if (storeCode === '3001' || storeCode === '9005') { rcWhere.push('store_code = ?'); rcArgs.push(storeCode); }

  const [poRowsRaw, rcRowsRaw] = await Promise.all([
    dbAll(`SELECT * FROM supplier_po_ledger WHERE ${poWhere.join(' AND ')} ORDER BY year DESC, order_date DESC, id DESC`, poArgs),
    dbAll(`SELECT * FROM supplier_cloud_receipts WHERE ${rcWhere.join(' AND ')} ORDER BY purchased_date DESC, order_date DESC, id DESC LIMIT 1000`, rcArgs),
  ]);

  const matchQ = (str) => !q || String(str || '').toLowerCase().includes(q);
  const poRows = q
    ? poRowsRaw.filter(r => matchQ(r.supplier_name) || matchQ(r.supplier_code) || matchQ(r.po_cloud_no) || matchQ(r.bn_po_no) || matchQ(r.purchase_slip_no) || matchQ(r.invoice_no))
    : poRowsRaw;
  const rcRows = q
    ? rcRowsRaw.filter(r => matchQ(r.supplier_name) || matchQ(r.supplier_code) || matchQ(r.po_no) || matchQ(r.purchase_slip_no) || matchQ(r.adjust_slip_no) || matchQ(r.barcode) || matchQ(r.item_name))
    : rcRowsRaw;

  res.json({
    po_ledger: poRows,
    cloud_receipts: rcRows,
  });
}));

// 4. Upsert Qualitative Rating (30% Weight — 3 Departments: Product 12đ · Operations 8đ · Sales 10đ, role-enforced)
supplierEvalRouter.put('/api/merchandise/supplier-evaluation/:code/qualitative', requireAnyPerm(['merchandise.evaluation', 'update'], ['merchandise', 'update']), wrap(async (req, res) => {
  const code = String(req.params.code || '').trim();
  if (!code) return res.status(400).json({ error: 'Thiếu mã nhà cung cấp.' });
  const periodKey = String(req.body?.period_key || '2026-Q4').trim() || '2026-Q4';
  const supplierName = String(req.body?.supplier_name || '').trim();
  const role = normalizeRole(req.user?.role);
  const actor = req.user?.full_name || req.user?.email || 'System';
  const now = getVnDateTime();

  const existing = await dbGet(`SELECT * FROM supplier_evaluations WHERE supplier_code = ? AND period_key = ?`, [code, periodKey]);

  // Enforce which departments this user role is allowed to modify
  const canProd = role === 'ADMIN' || role === 'PRODUCT';
  const canOps = role === 'ADMIN' || role === 'OPS';
  const canSales = role === 'ADMIN' || role === 'SALES';
  if (!canProd && !canOps && !canSales) {
    return res.status(403).json({ error: 'Vai trò hiện tại không có quyền chấm điểm định tính NCC.' });
  }

  const body = req.body || {};
  const prodTouched = canProd && body.product !== undefined;
  const opsTouched = canOps && body.ops !== undefined;
  const salesTouched = canSales && body.sales !== undefined;

  const prod_price_moq = prodTouched ? clamp(Number(body.product?.c1) || 4, 1, 5) : Number(existing?.prod_price_moq ?? 4);
  const prod_policy_legal = prodTouched ? clamp(Number(body.product?.c2) || 4, 1, 5) : Number(existing?.prod_policy_legal ?? 4);
  const prod_notes = prodTouched ? String(body.product?.notes || '').trim() : String(existing?.prod_notes || '');
  const prod_rated_by = prodTouched ? actor : String(existing?.prod_rated_by || '');
  const prod_rated_at = prodTouched ? now : String(existing?.prod_rated_at || '');

  const ops_quality_pack = opsTouched ? clamp(Number(body.ops?.c1) || 4, 1, 5) : Number(existing?.ops_quality_pack ?? 4);
  const ops_delivery_qc = opsTouched ? clamp(Number(body.ops?.c2) || 4, 1, 5) : Number(existing?.ops_delivery_qc ?? 4);
  const ops_notes = opsTouched ? String(body.ops?.notes || '').trim() : String(existing?.ops_notes || '');
  const ops_rated_by = opsTouched ? actor : String(existing?.ops_rated_by || '');
  const ops_rated_at = opsTouched ? now : String(existing?.ops_rated_at || '');

  const sales_cust_sat = salesTouched ? clamp(Number(body.sales?.c1) || 4, 1, 5) : Number(existing?.sales_cust_sat ?? 4);
  const sales_support_display = salesTouched ? clamp(Number(body.sales?.c2) || 4, 1, 5) : Number(existing?.sales_support_display ?? 4);
  const sales_notes = salesTouched ? String(body.sales?.notes || '').trim() : String(existing?.sales_notes || '');
  const sales_rated_by = salesTouched ? actor : String(existing?.sales_rated_by || '');
  const sales_rated_at = salesTouched ? now : String(existing?.sales_rated_at || '');

  const prodScore = Number((((prod_price_moq + prod_policy_legal) / 10) * 12).toFixed(1));
  const opsScore = Number((((ops_quality_pack + ops_delivery_qc) / 10) * 8).toFixed(1));
  const salesScore = Number((((sales_cust_sat + sales_support_display) / 10) * 10).toFixed(1));
  const qualScore = Number(clamp(prodScore + opsScore + salesScore, 0, 30).toFixed(1));

  await dbRun(
    `INSERT INTO supplier_evaluations (
       supplier_code, supplier_name, period_key,
       q_quality, q_comm, q_moq_price, q_return_policy,
       prod_price_moq, prod_policy_legal, prod_notes, prod_rated_by, prod_rated_at,
       ops_quality_pack, ops_delivery_qc, ops_notes, ops_rated_by, ops_rated_at,
       sales_cust_sat, sales_support_display, sales_notes, sales_rated_by, sales_rated_at,
       qualitative_score, notes, evaluated_by, updated_at
     )
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT(supplier_code, period_key) DO UPDATE SET
       supplier_name = CASE WHEN excluded.supplier_name != '' THEN excluded.supplier_name ELSE supplier_evaluations.supplier_name END,
       q_quality = excluded.q_quality,
       q_comm = excluded.q_comm,
       q_moq_price = excluded.q_moq_price,
       q_return_policy = excluded.q_return_policy,
       prod_price_moq = excluded.prod_price_moq,
       prod_policy_legal = excluded.prod_policy_legal,
       prod_notes = excluded.prod_notes,
       prod_rated_by = excluded.prod_rated_by,
       prod_rated_at = excluded.prod_rated_at,
       ops_quality_pack = excluded.ops_quality_pack,
       ops_delivery_qc = excluded.ops_delivery_qc,
       ops_notes = excluded.ops_notes,
       ops_rated_by = excluded.ops_rated_by,
       ops_rated_at = excluded.ops_rated_at,
       sales_cust_sat = excluded.sales_cust_sat,
       sales_support_display = excluded.sales_support_display,
       sales_notes = excluded.sales_notes,
       sales_rated_by = excluded.sales_rated_by,
       sales_rated_at = excluded.sales_rated_at,
       qualitative_score = excluded.qualitative_score,
       evaluated_by = excluded.evaluated_by,
       updated_at = excluded.updated_at`,
    [
      code, supplierName || existing?.supplier_name || '', periodKey,
      ops_quality_pack, ops_delivery_qc, prod_price_moq, prod_policy_legal,
      prod_price_moq, prod_policy_legal, prod_notes, prod_rated_by, prod_rated_at,
      ops_quality_pack, ops_delivery_qc, ops_notes, ops_rated_by, ops_rated_at,
      sales_cust_sat, sales_support_display, sales_notes, sales_rated_by, sales_rated_at,
      qualScore, [prod_notes, ops_notes, sales_notes].filter(Boolean).join(' | '), actor, now,
    ]
  );

  clearServerCache();
  const touchedLabels = [prodTouched && `Product ${prodScore}/12`, opsTouched && `Ops ${opsScore}/8`, salesTouched && `Sales ${salesScore}/10`].filter(Boolean).join(', ');
  await logAudit(
    req,
    'UPDATE_SUPPLIER_EVAL',
    'SUPPLIER_EVAL',
    `${code}@${periodKey}`,
    `Chấm điểm 3 phòng ban NCC ${code} (${periodKey}): ${qualScore}/30 điểm (${touchedLabels})`
  );

  res.json({
    ok: true,
    supplier_code: code,
    period_key: periodKey,
    prod_score: prodScore,
    ops_score: opsScore,
    sales_score: salesScore,
    qualitative_score: qualScore,
    updated_at: now,
  });
}));

// 5. Upload Cloud Purchase Receipts CSV (3001 / 9005 — deduplicated)
supplierEvalRouter.post('/api/merchandise/supplier-evaluation/upload-receipts', requireAnyPerm(['merchandise.evaluation', 'create'], ['merchandise', 'create']), wrap(async (req, res) => {
  const csvText = String(req.body?.csv_text || '').trim();
  if (!csvText) return res.status(400).json({ error: 'Vui lòng chọn file CSV Phiếu nhập Cloud (3001/9005).' });

  const rows = parseCsvRows(csvText);
  if (rows.length < 2) return res.status(400).json({ error: 'File CSV không có dữ liệu.' });

  const parsed = [];
  const seen = new Set();
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    const storeCode = String(r[0] || '').trim();
    const poNo = String(r[2] || '').trim();
    const supCode = String(r[4] || '').trim();
    if (!storeCode || !poNo || !supCode) continue;
    const purchaseSlipNo = String(r[8] || '').trim();
    const adjustSlipNo = String(r[9] || '').trim();
    const poLineNo = String(r[11] || '').trim();
    const barcode = String(r[12] || '').trim();
    const dedupKey = `${storeCode}|${poNo}|${purchaseSlipNo}|${adjustSlipNo}|${poLineNo}|${barcode}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);
    parsed.push([
      storeCode,
      String(r[1] || '').trim(),
      poNo,
      parseYmd(r[3]),
      supCode,
      String(r[5] || '').trim(),
      parseYmd(r[6]),
      parseYmd(r[7]),
      purchaseSlipNo,
      adjustSlipNo,
      String(r[10] || '').trim(),
      poLineNo,
      barcode,
      String(r[13] || '').trim(),
      String(r[14] || '').trim(),
      parseNum(r[15]),
      parseNum(r[16]),
      parseNum(r[17]),
      String(r[18] || '').trim(),
      parseNum(r[19]),
      parseNum(r[20]),
      parseNum(r[21]),
      dedupKey,
    ]);
  }

  if (!parsed.length) {
    return res.status(400).json({ error: 'Không nhận diện được dòng Phiếu nhập Cloud hợp lệ.' });
  }

  const before = Number((await dbGet(`SELECT COUNT(*) as c FROM supplier_cloud_receipts`))?.c || 0);
  await dbBulkWrite(
    'supplier_cloud_receipts',
    ['store_code', 'store_name', 'po_no', 'order_date', 'supplier_code', 'supplier_name', 'purchased_date', 'purchase_record_date', 'purchase_slip_no', 'adjust_slip_no', 'purchase_slip_line_no', 'po_line_no', 'barcode', 'item_code', 'item_name', 'purchased_qty', 'purchase_unit_price', 'purchased_amount', 'link_iv_no', 'invoice_qty', 'invoice_unit_price', 'invoice_amount', 'dedup_key'],
    parsed,
    { mode: 'INSERT OR IGNORE' }
  );
  const after = Number((await dbGet(`SELECT COUNT(*) as c FROM supplier_cloud_receipts`))?.c || 0);
  const inserted = Math.max(0, after - before);

  clearServerCache();
  await logAudit(
    req,
    'UPLOAD_CLOUD_RECEIPTS',
    'SUPPLIER_EVAL',
    `RECEIPTS_${getVnIsoDate()}`,
    `Nạp Cloud Purchase Receipts: ${parsed.length} dòng đọc, thêm mới ${inserted} dòng (bỏ qua ${parsed.length - inserted} dòng trùng)`
  );

  res.json({ ok: true, total_read: parsed.length, inserted, skipped: parsed.length - inserted });
}));

// 6. Multi-sheet Excel Export
supplierEvalRouter.get('/api/merchandise/supplier-evaluation/export', requireAnyPerm(['merchandise.evaluation', 'export'], ['merchandise.suppliers', 'export'], ['merchandise', 'export']), wrap(async (req, res) => {
  const period = String(req.query.period || '2026-Q4').trim() || '2026-Q4';
  const [data, poLedger] = await Promise.all([
    buildSupplierEvaluationPayload(period),
    dbAll(`SELECT * FROM supplier_po_ledger ORDER BY year DESC, supplier_code ASC, order_date DESC`),
  ]);

  const wb = XLSX.utils.book_new();

  const summaryRows = [
    { 'Chỉ số': 'Kỳ đánh giá', 'Giá trị': period },
    { 'Chỉ số': 'Tổng số NCC đánh giá', 'Giá trị': data.kpis.total_suppliers },
    { 'Chỉ số': 'NCC Factory / Manufacturer', 'Giá trị': data.kpis.factory_count },
    { 'Chỉ số': 'NCC Trading / Wholeseller', 'Giá trị': data.kpis.trading_count },
    { 'Chỉ số': 'Số PO 2025 (Thương mại / Mẫu)', 'Giá trị': `${data.kpis.po_count_2025} (${data.kpis.po_comm_2025} / ${data.kpis.po_sample_2025})` },
    { 'Chỉ số': 'Số PO 2026 (Thương mại / Mẫu)', 'Giá trị': `${data.kpis.po_count_2026} (${data.kpis.po_comm_2026} / ${data.kpis.po_sample_2026})` },
    { 'Chỉ số': 'Giá trị PO 2025 (chưa thuế)', 'Giá trị': data.kpis.po_val_2025 },
    { 'Chỉ số': 'Giá trị PO 2026 (chưa thuế)', 'Giá trị': data.kpis.po_val_2026 },
    { 'Chỉ số': 'Đã thanh toán 2026 (sau thuế)', 'Giá trị': data.kpis.paid_2026 },
    { 'Chỉ số': 'Chưa thanh toán 2026 (sau thuế)', 'Giá trị': data.kpis.unpaid_2026 },
    { 'Chỉ số': 'Doanh thu 2026 (-VAT)', 'Giá trị': data.kpis.rev_total_2026 },
    { 'Chỉ số': 'Giá trị Tồn kho (3001 + 9005)', 'Giá trị': data.kpis.inv_cost_total },
    { 'Chỉ số': 'Phân hạng Tier A / B / C / D', 'Giá trị': `A: ${data.kpis.tier_counts.A} | B: ${data.kpis.tier_counts.B} | C: ${data.kpis.tier_counts.C} | D: ${data.kpis.tier_counts.D}` },
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summaryRows), '1_Dashboard_Summary');

  const scRows = data.scorecard.map(s => ({
    'Hạng': s.rank,
    'Tier': s.tier,
    'Tổng điểm (/100)': s.total_score,
    'Điểm Định lượng (/70)': s.quantitative_score,
    'Điểm Định tính (/30)': s.qualitative_score,
    'Product (/12)': s.dept_scores?.product?.score ?? 0,
    'Operations (/8)': s.dept_scores?.ops?.score ?? 0,
    'Sales (/10)': s.dept_scores?.sales?.score ?? 0,
    'Tiến độ chấm (3 phòng)': `${s.rated_depts_count || 0}/3`,
    'Mã NCC': s.supplier_code,
    'Tên NCC': s.supplier_name,
    'Nhóm NCC': s.supplier_group,
    'Tình trạng hợp tác': s.cooperation_status,
    'Số PO 2025': s.po_count_2025,
    'Số PO 2026': s.po_count_2026,
    'Giá trị PO 2025 (-VAT)': s.po_val_2025,
    'Giá trị PO 2026 (-VAT)': s.po_val_2026,
    'Chưa thanh toán 2026': s.unpaid_2026,
    'SL Bán 2026': s.sales_qty_2026,
    'Doanh thu 2026 (-VAT)': s.rev_excl_vat_2026,
    'Biên LN (%)': s.avg_margin_pct,
    'GMROI': s.gmroi,
    'Tồn 3001': s.inv_qty_3001,
    'Tồn 9005': s.inv_qty_9005,
    'Giá trị Tồn (3001+9005)': s.inv_cost_total,
    'Stock Cover (Tháng)': s.stock_cover_months,
    'Active SKU (%)': s.active_sku_ratio_pct,
    'Dead Stock (VND)': s.dead_stock_cost,
    'Lead Time TB (Ngày)': s.avg_lead_time_days ?? '',
    'Fill Rate (%)': s.fill_rate_pct ?? '',
    'Phiếu Điều chỉnh': s.adjust_slip_count,
    'Đề xuất Hành động': s.action_rec,
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(scRows), '2_Supplier_Scorecard');

  const poRows = poLedger.map(r => ({
    'Năm': r.year,
    'Mã NCC': r.supplier_code,
    'Tên NCC': r.supplier_name,
    'Nhóm NCC': r.supplier_group,
    'Ngày đặt hàng': r.order_date,
    'PO Cloud': r.po_cloud_no,
    'Purchase Slip No.': r.purchase_slip_no,
    'Mã PO Nội bộ (BN)': r.bn_po_no,
    'Loại PO': r.po_type === 'SAMPLE' ? 'PO Mẫu' : 'PO Thương mại',
    'Tổng SL': r.total_qty,
    'Giá trị chưa thuế': r.amount_excl_vat,
    'VAT': r.vat_rate,
    'Tổng sau thuế': r.amount_incl_vat,
    'Số HĐ (IV No.)': r.invoice_no,
    'Tình trạng thanh toán': r.payment_status,
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(poRows), '3_PO_Ledger_2025_2026');

  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  const fileName = `benom_Supplier_Evaluation_${period}_${getVnIsoDate()}.xlsx`;
  res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.send(buf);
}));
