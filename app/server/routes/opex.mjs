import { Router } from 'express';
import * as XLSX from 'xlsx';
import { dbAll, dbGet, dbRun } from '../db.mjs';
import { requirePerm } from '../auth.mjs';
import { getOrComputeCache } from '../lib/cache.mjs';
import {
  clearServerCache,
  getVnDateTime,
  getVnIsoDate,
  getVnYearMonth,
  logAudit,
  num,
  wrap,
} from '../lib/helpers.mjs';

export const opexRouter = Router();

export const OPEX_DEPTS = [
  { code: 'OPS', labelVi: 'Vận hành & Logistics (Ops)', labelEn: 'Operations & Logistics' },
  { code: 'PRODUCT', labelVi: 'Sản phẩm & Thu mua (Product)', labelEn: 'Product & Merchandise' },
  { code: 'SALES', labelVi: 'Cửa hàng & Sales (Store 3001/1001)', labelEn: 'Sales & Retail Stores' },
  { code: 'MARKETING', labelVi: 'Branding & Marketing', labelEn: 'Branding & Marketing' },
  { code: 'MEMBERSHIP', labelVi: 'Membership & CSKH', labelEn: 'Membership & Loyalty' },
  { code: 'QC_CS', labelVi: 'QC & Hậu mãi', labelEn: 'QC & After-Sales' },
  { code: 'BRAND_ADMIN', labelVi: 'Brand Admin & Mặt bằng', labelEn: 'Brand Admin & Facility' },
];

export const OPEX_CATEGORIES = [
  'Mặt bằng & Tòa nhà',
  'Điện, Nước & Internet',
  'VPP & Hành chính',
  'Gửi xe & Di chuyển',
  'Vận chuyển 3PL & Lưu kho 9005',
  'Đặt cọc & Thanh toán NCC (PO)',
  'Chi phí Làm mẫu NPD & Thiết kế',
  'Ngân sách Marketing & Ads',
  'Voucher & Quà tặng Membership',
  'Thanh toán Ký gửi (Consignment)',
  'Phụ cấp & Thưởng Nhân viên',
  'Bảo trì, Bảo hành & Hậu mãi',
  'Hạ tầng IT, Phần mềm & Tên miền',
  'Khác',
];

const DEPT_SET = new Set(OPEX_DEPTS.map(d => d.code));

async function nextPaymentRequestNo(opexMonth) {
  const ym = String(opexMonth || getVnYearMonth()).replace('-', '');
  const prefix = `PR-${ym}-`;
  const row = await dbGet(
    `SELECT pr_no FROM payment_requests WHERE pr_no LIKE ? ORDER BY pr_no DESC LIMIT 1`,
    [`${prefix}%`]
  );
  let seq = 1;
  if (row?.pr_no) {
    const m = String(row.pr_no).match(/(\d+)$/);
    if (m) seq = Number(m[1]) + 1;
  }
  return `${prefix}${String(seq).padStart(3, '0')}`;
}

async function computeOpexSummary(monthParam, deptFilter = 'ALL', statusFilter = 'ALL') {
  const currentYm = getVnYearMonth();
  const [reqMonthRows, budMonthRows] = await Promise.all([
    dbAll(`SELECT DISTINCT opex_month FROM payment_requests WHERE opex_month != '' ORDER BY opex_month DESC`),
    dbAll(`SELECT DISTINCT opex_month FROM opex_budgets WHERE opex_month != '' ORDER BY opex_month DESC`),
  ]);
  const monthSet = new Set([currentYm, ...reqMonthRows.map(r => r.opex_month), ...budMonthRows.map(r => r.opex_month)].filter(Boolean));
  const available_months = Array.from(monthSet).sort().reverse();
  const activeMonth = monthParam === 'ALL'
    ? 'ALL'
    : (monthParam && /^\d{4}-\d{2}$/.test(monthParam) ? monthParam : (available_months[0] || currentYm));

  const [allRequests, allBudgets] = await Promise.all([
    activeMonth === 'ALL'
      ? dbAll(`SELECT * FROM payment_requests ORDER BY opex_month DESC, id DESC LIMIT 500`)
      : dbAll(`SELECT * FROM payment_requests WHERE opex_month = ? ORDER BY id DESC`, [activeMonth]),
    activeMonth === 'ALL'
      ? dbAll(`SELECT * FROM opex_budgets ORDER BY opex_month DESC, dept ASC`)
      : dbAll(`SELECT * FROM opex_budgets WHERE opex_month = ? ORDER BY dept ASC, category ASC`, [activeMonth]),
  ]);

  const today = getVnIsoDate();
  let totalRequested = 0;
  let totalCommitted = 0; // Submitted + BM_Approved + BOD_Approved + Paid
  let totalPaid = 0;
  let pendingBmCount = 0;
  let pendingBodCount = 0;
  let readyAccCount = 0;
  let overdueCount = 0;
  let missingVatCount = 0;

  const deptStatsMap = new Map(OPEX_DEPTS.map(d => [d.code, {
    dept: d.code,
    labelVi: d.labelVi,
    labelEn: d.labelEn,
    budget_vnd: 0,
    committed_vnd: 0,
    paid_vnd: 0,
    request_count: 0,
  }]));
  const catStatsMap = new Map();

  for (const b of allBudgets) {
    const dKey = DEPT_SET.has(b.dept) ? b.dept : 'BRAND_ADMIN';
    const dStat = deptStatsMap.get(dKey);
    if (dStat) dStat.budget_vnd += num(b.budget_vnd);
    if (b.category && b.category !== 'ALL') {
      const c = catStatsMap.get(b.category) || { category: b.category, budget_vnd: 0, committed_vnd: 0, paid_vnd: 0, count: 0 };
      c.budget_vnd += num(b.budget_vnd);
      catStatsMap.set(b.category, c);
    }
  }

  for (const r of allRequests) {
    const amt = num(r.amount_vnd);
    const st = r.status || 'Draft';
    if (st !== 'Rejected') totalRequested += amt;
    if (['Submitted', 'BM_Approved', 'BOD_Approved', 'Paid'].includes(st)) {
      totalCommitted += amt;
      const dStat = deptStatsMap.get(DEPT_SET.has(r.dept) ? r.dept : 'BRAND_ADMIN');
      if (dStat) {
        dStat.committed_vnd += amt;
        dStat.request_count += 1;
      }
      const cStat = catStatsMap.get(r.category) || { category: r.category, budget_vnd: 0, committed_vnd: 0, paid_vnd: 0, count: 0 };
      cStat.committed_vnd += amt;
      cStat.count += 1;
      catStatsMap.set(r.category, cStat);
    }
    if (st === 'Paid') {
      totalPaid += amt;
      const dStat = deptStatsMap.get(DEPT_SET.has(r.dept) ? r.dept : 'BRAND_ADMIN');
      if (dStat) dStat.paid_vnd += amt;
      const cStat = catStatsMap.get(r.category);
      if (cStat) cStat.paid_vnd += amt;
    }
    if (st === 'Submitted') pendingBmCount += 1;
    if (st === 'BM_Approved') pendingBodCount += 1;
    if (st === 'BOD_Approved') readyAccCount += 1;
    if (!['Paid', 'Rejected'].includes(st) && r.due_date && r.due_date < today) overdueCount += 1;
    if (!['Rejected', 'Draft'].includes(st) && !Number(r.has_vat_invoice)) missingVatCount += 1;
  }

  const by_dept = Array.from(deptStatsMap.values()).map(d => ({
    ...d,
    budget_vnd: Math.round(d.budget_vnd),
    committed_vnd: Math.round(d.committed_vnd),
    paid_vnd: Math.round(d.paid_vnd),
    remaining_vnd: Math.round(d.budget_vnd - d.committed_vnd),
    utilization_pct: d.budget_vnd > 0 ? Number(((d.committed_vnd / d.budget_vnd) * 100).toFixed(1)) : 0,
  }));

  const by_category = Array.from(catStatsMap.values())
    .map(c => ({
      ...c,
      budget_vnd: Math.round(c.budget_vnd),
      committed_vnd: Math.round(c.committed_vnd),
      paid_vnd: Math.round(c.paid_vnd),
      utilization_pct: c.budget_vnd > 0 ? Number(((c.committed_vnd / c.budget_vnd) * 100).toFixed(1)) : 0,
    }))
    .sort((a, b) => b.committed_vnd - a.committed_vnd || b.budget_vnd - a.budget_vnd);

  const totalBudget = by_dept.reduce((s, d) => s + d.budget_vnd, 0);
  const filteredRequests = allRequests.filter(r => {
    if (deptFilter !== 'ALL' && r.dept !== deptFilter) return false;
    if (statusFilter !== 'ALL' && r.status !== statusFilter) return false;
    return true;
  });

  return {
    month: activeMonth,
    available_months,
    depts: OPEX_DEPTS,
    categories: OPEX_CATEGORIES,
    summary: {
      total_budget_vnd: Math.round(totalBudget),
      total_requested_vnd: Math.round(totalRequested),
      total_committed_vnd: Math.round(totalCommitted),
      total_paid_vnd: Math.round(totalPaid),
      remaining_budget_vnd: Math.round(totalBudget - totalCommitted),
      utilization_pct: totalBudget > 0 ? Number(((totalCommitted / totalBudget) * 100).toFixed(1)) : 0,
      pending_bm_count: pendingBmCount,
      pending_bod_count: pendingBodCount,
      ready_acc_count: readyAccCount,
      overdue_count: overdueCount,
      missing_vat_count: missingVatCount,
      total_count: allRequests.length,
    },
    by_dept,
    by_category,
    budgets: allBudgets,
    requests: filteredRequests,
  };
}

opexRouter.get('/api/opex/summary', requirePerm('opex', 'view'), wrap(async (req, res) => {
  const month = String(req.query.month || '').trim();
  const dept = String(req.query.dept || 'ALL').trim().toUpperCase();
  const status = String(req.query.status || 'ALL').trim();
  const cacheKey = `opex:summary:${month || 'LATEST'}:${dept}:${status}`;
  const data = await getOrComputeCache(cacheKey, 60000, () => computeOpexSummary(month, dept, status));
  res.json(data);
}));

// Cross-module 1-click pull from PO Payments, 3PL Monthly Fees, and Approved Sales Bonus
opexRouter.get('/api/opex/pull-sources', requirePerm('opex', 'create'), wrap(async (req, res) => {
  const month = String(req.query.month || getVnYearMonth()).trim();
  const [poPayments, carrier3pl, bonusPeriod, existingRefs] = await Promise.all([
    dbAll(
      `SELECT id, po_no, supplier_name, payment_stage, amount_vnd, due_date, status, docs_complete
       FROM po_payments
       WHERE status != 'Paid'
       ORDER BY COALESCE(NULLIF(due_date,''), '9999-12-31') ASC LIMIT 30`
    ),
    dbAll(
      `SELECT COALESCE(NULLIF(carrier_3pl,''), 'Khác') as carrier, COUNT(*) as slips, SUM(fee_3pl) as total_fee
       FROM delivery_tracking
       WHERE sales_month = ? AND fee_3pl > 0 AND COALESCE(merged_into,'') = ''
       GROUP BY carrier
       ORDER BY total_fee DESC`,
      [month]
    ),
    dbGet(`SELECT sales_month, status, brand_manager_name FROM sales_bonus_periods WHERE sales_month = ?`, [month]),
    dbAll(`SELECT ref_type, ref_code FROM payment_requests WHERE status != 'Rejected' AND ref_code != ''`),
  ]);

  const usedRefs = new Set(existingRefs.map(x => `${x.ref_type}:${x.ref_code}`));
  const suggestions = [];

  for (const p of poPayments) {
    const refCode = p.po_no ? `${p.po_no}#${p.id}` : `PO_PAY-${p.id}`;
    suggestions.push({
      source: 'PO',
      ref_type: 'PO',
      ref_code: refCode,
      already_requested: usedRefs.has(`PO:${refCode}`),
      dept: 'PRODUCT',
      category: 'Đặt cọc & Thanh toán NCC (PO)',
      title: `${p.payment_stage || 'Thanh toán PO'} — ${p.po_no || ''} (${p.supplier_name})`,
      payee_name: p.supplier_name,
      amount_vnd: Math.round(num(p.amount_vnd)),
      due_date: p.due_date || '',
      has_vat_invoice: Number(p.docs_complete) === 1 ? 1 : 0,
    });
  }

  for (const c of carrier3pl) {
    const refCode = `3PL-${month}-${c.carrier}`;
    suggestions.push({
      source: '3PL',
      ref_type: '3PL',
      ref_code: refCode,
      already_requested: usedRefs.has(`3PL:${refCode}`),
      dept: 'OPS',
      category: 'Vận chuyển 3PL & Lưu kho 9005',
      title: `Đối soát cước 3PL ${c.carrier} tháng ${month} (${c.slips} bill)`,
      payee_name: c.carrier,
      amount_vnd: Math.round(num(c.total_fee)),
      due_date: '',
      has_vat_invoice: 1,
    });
  }

  if (bonusPeriod) {
    const refCode = `BONUS-${bonusPeriod.sales_month}`;
    suggestions.push({
      source: 'BONUS',
      ref_type: 'BONUS',
      ref_code: refCode,
      already_requested: usedRefs.has(`BONUS:${refCode}`),
      dept: 'SALES',
      category: 'Phụ cấp & Thưởng Nhân viên',
      title: `Đề nghị thanh toán Thưởng Nhân viên kỳ ${bonusPeriod.sales_month} (${bonusPeriod.status})`,
      payee_name: bonusPeriod.brand_manager_name || 'Brand Manager (Nhận đại diện)',
      amount_vnd: 0,
      due_date: '',
      has_vat_invoice: 0,
    });
  }

  res.json({ month, suggestions });
}));

opexRouter.post('/api/opex/requests', requirePerm('opex', 'create'), wrap(async (req, res) => {
  const b = req.body || {};
  const title = String(b.title || '').trim();
  const amount = Math.round(num(b.amount_vnd));
  const opexMonth = /^\d{4}-\d{2}$/.test(String(b.opex_month || '').trim())
    ? String(b.opex_month).trim()
    : getVnYearMonth();
  const dept = DEPT_SET.has(String(b.dept || '').toUpperCase()) ? String(b.dept).toUpperCase() : 'OPS';
  if (!title) return res.status(400).json({ error: 'Vui lòng nhập nội dung đề nghị thanh toán.' });
  if (amount <= 0) return res.status(400).json({ error: 'Số tiền đề nghị thanh toán phải lớn hơn 0.' });

  const prNo = await nextPaymentRequestNo(opexMonth);
  const initialStatus = b.submit_now ? 'Submitted' : 'Draft';
  const actor = req.user.full_name || req.user.email || '';

  const r = await dbRun(`
    INSERT INTO payment_requests (
      pr_no, opex_month, request_date, dept, category, title, payee_name, payee_bank,
      ref_type, ref_code, amount_vnd, has_vat_invoice, invoice_no, doc_url, due_date,
      status, requested_by, notes
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
  `, [
    prNo, opexMonth, String(b.request_date || getVnIsoDate()).trim(),
    dept, String(b.category || 'Khác').trim(), title,
    String(b.payee_name || '').trim(), String(b.payee_bank || '').trim(),
    String(b.ref_type || 'OTHER').trim().toUpperCase(), String(b.ref_code || '').trim(),
    amount, b.has_vat_invoice ? 1 : 0, String(b.invoice_no || '').trim(),
    String(b.doc_url || '').trim(), String(b.due_date || '').trim(),
    initialStatus, actor, String(b.notes || '').trim(),
  ]);

  clearServerCache({ keepRawAnalytics: true });
  await logAudit(req, 'CREATE_PAYMENT_REQUEST', 'PAYMENT_REQUEST', prNo, `Lập đề nghị thanh toán ${prNo} (${dept}): ${title} — ${amount.toLocaleString('vi-VN')} đ`);
  res.json({ ok: true, id: Number(r.lastInsertRowid), pr_no: prNo, status: initialStatus });
}));

opexRouter.put('/api/opex/requests/:id', requirePerm('opex', 'update'), wrap(async (req, res) => {
  const existing = await dbGet(`SELECT * FROM payment_requests WHERE id = ?`, [req.params.id]);
  if (!existing) return res.status(404).json({ error: 'Không tìm thấy đề nghị thanh toán.' });
  if (['BOD_Approved', 'Paid'].includes(existing.status)) {
    return res.status(423).json({ error: `Phiếu ${existing.pr_no} đang ở trạng thái ${existing.status}, không thể sửa nội dung.` });
  }
  const b = req.body || {};
  const title = b.title !== undefined ? String(b.title).trim() : existing.title;
  const amount = b.amount_vnd !== undefined ? Math.round(num(b.amount_vnd)) : existing.amount_vnd;
  const dept = b.dept && DEPT_SET.has(String(b.dept).toUpperCase()) ? String(b.dept).toUpperCase() : existing.dept;
  const opexMonth = b.opex_month && /^\d{4}-\d{2}$/.test(String(b.opex_month).trim()) ? String(b.opex_month).trim() : existing.opex_month;
  if (!title || amount <= 0) return res.status(400).json({ error: 'Nội dung & số tiền (> 0) không hợp lệ.' });

  await dbRun(`
    UPDATE payment_requests SET
      opex_month=?, request_date=?, dept=?, category=?, title=?, payee_name=?, payee_bank=?,
      ref_type=?, ref_code=?, amount_vnd=?, has_vat_invoice=?, invoice_no=?, doc_url=?,
      due_date=?, notes=?, updated_at=datetime('now', '+7 hours')
    WHERE id=?
  `, [
    opexMonth, b.request_date ?? existing.request_date, dept, b.category ?? existing.category,
    title, b.payee_name ?? existing.payee_name, b.payee_bank ?? existing.payee_bank,
    b.ref_type ?? existing.ref_type, b.ref_code ?? existing.ref_code, amount,
    b.has_vat_invoice !== undefined ? (b.has_vat_invoice ? 1 : 0) : existing.has_vat_invoice,
    b.invoice_no ?? existing.invoice_no, b.doc_url ?? existing.doc_url,
    b.due_date ?? existing.due_date, b.notes ?? existing.notes, existing.id,
  ]);
  clearServerCache({ keepRawAnalytics: true });
  await logAudit(req, 'UPDATE_PAYMENT_REQUEST', 'PAYMENT_REQUEST', existing.pr_no, `Cập nhật phiếu ${existing.pr_no}: ${amount.toLocaleString('vi-VN')} đ`);
  res.json({ ok: true });
}));

// RACI #6 4-Step Approval Workflow: Draft -> Submitted (R) -> BM_Approved (A) -> BOD_Approved (FA) -> Paid (ACC)
opexRouter.put('/api/opex/requests/:id/transition', requirePerm('opex', 'update'), wrap(async (req, res) => {
  const existing = await dbGet(`SELECT * FROM payment_requests WHERE id = ?`, [req.params.id]);
  if (!existing) return res.status(404).json({ error: 'Không tìm thấy đề nghị thanh toán.' });
  const action = String(req.body?.action || '').trim().toLowerCase();
  const actor = req.user.full_name || req.user.email || '';
  const nowVn = getVnDateTime();

  const needsApprove = ['bm_approve', 'bod_approve', 'acc_pay', 'reject'].includes(action);
  if (needsApprove && !req.user?.permissions?.opex?.approve && req.user?.role !== 'ADMIN') {
    return res.status(403).json({ error: 'Bạn cần quyền Duyệt (opex:approve — Brand Manager / BOD / ACC) để thực hiện bước phê duyệt này.' });
  }

  let nextStatus = existing.status;
  let updates = '';
  let args = [];
  let auditSummary = '';

  if (action === 'submit') {
    if (!['Draft', 'Rejected'].includes(existing.status)) {
      return res.status(400).json({ error: `Chỉ có thể trình duyệt phiếu ở trạng thái Nháp/Từ chối (hiện tại: ${existing.status}).` });
    }
    nextStatus = 'Submitted';
    updates = `status='Submitted', reject_reason='', updated_at=datetime('now', '+7 hours')`;
    auditSummary = `Trình Brand Manager duyệt phiếu ${existing.pr_no}`;
  } else if (action === 'bm_approve') {
    if (existing.status !== 'Submitted') {
      return res.status(400).json({ error: 'Phiếu cần ở trạng thái Chờ Brand Manager duyệt (Submitted).' });
    }
    nextStatus = 'BM_Approved';
    updates = `status='BM_Approved', bm_approved_by=?, bm_approved_at=?, reject_reason='', updated_at=datetime('now', '+7 hours')`;
    args = [actor, nowVn];
    auditSummary = `Brand Manager (A) duyệt phiếu ${existing.pr_no} → chuyển BOD (FA)`;
  } else if (action === 'bod_approve') {
    if (existing.status !== 'BM_Approved') {
      return res.status(400).json({ error: 'Phiếu cần được Brand Manager duyệt (BM_Approved) trước khi BOD ký duyệt (FA).' });
    }
    nextStatus = 'BOD_Approved';
    updates = `status='BOD_Approved', bod_approved_by=?, bod_approved_at=?, reject_reason='', updated_at=datetime('now', '+7 hours')`;
    args = [actor, nowVn];
    auditSummary = `BOD (FA) phê duyệt cuối phiếu ${existing.pr_no} → chuyển ACC chi trả`;
  } else if (action === 'acc_pay') {
    if (existing.status !== 'BOD_Approved') {
      return res.status(400).json({ error: 'Phiếu cần được BOD phê duyệt cuối (BOD_Approved) trước khi ACC xác nhận chi.' });
    }
    const paidDate = String(req.body?.paid_date || getVnIsoDate()).trim();
    nextStatus = 'Paid';
    updates = `status='Paid', acc_paid_by=?, acc_paid_at=?, paid_date=?, updated_at=datetime('now', '+7 hours')`;
    args = [actor, nowVn, paidDate];
    auditSummary = `ACC xác nhận đã chi trả phiếu ${existing.pr_no} ngày ${paidDate}`;
  } else if (action === 'reject') {
    const reason = String(req.body?.reason || '').trim();
    if (!reason) return res.status(400).json({ error: 'Vui lòng nhập lý do từ chối / yêu cầu bổ sung chứng từ.' });
    if (existing.status === 'Paid') return res.status(423).json({ error: 'Phiếu đã chi trả, không thể từ chối.' });
    nextStatus = 'Rejected';
    updates = `status='Rejected', reject_reason=?, updated_at=datetime('now', '+7 hours')`;
    args = [reason];
    auditSummary = `Từ chối phiếu ${existing.pr_no}: ${reason}`;
  } else if (action === 'reopen') {
    if (existing.status === 'Paid') return res.status(423).json({ error: 'Phiếu đã chi trả, không thể mở lại thành Nháp.' });
    nextStatus = 'Draft';
    updates = `status='Draft', reject_reason='', updated_at=datetime('now', '+7 hours')`;
    auditSummary = `Đưa phiếu ${existing.pr_no} về Nháp (Draft)`;
  } else {
    return res.status(400).json({ error: 'Hành động chuyển trạng thái không hợp lệ.' });
  }

  await dbRun(`UPDATE payment_requests SET ${updates} WHERE id = ?`, [...args, existing.id]);
  clearServerCache({ keepRawAnalytics: true });
  await logAudit(req, `OPEX_${action.toUpperCase()}`, 'PAYMENT_REQUEST', existing.pr_no, auditSummary, { status: existing.status }, { status: nextStatus });
  res.json({ ok: true, status: nextStatus });
}));

opexRouter.delete('/api/opex/requests/:id', requirePerm('opex', 'delete'), wrap(async (req, res) => {
  const existing = await dbGet(`SELECT * FROM payment_requests WHERE id = ?`, [req.params.id]);
  if (!existing) return res.status(404).json({ error: 'Không tìm thấy phiếu.' });
  if (!['Draft', 'Rejected'].includes(existing.status)) {
    return res.status(423).json({ error: `Chỉ có thể xóa phiếu ở trạng thái Nháp hoặc Bị từ chối (hiện tại: ${existing.status}).` });
  }
  await dbRun(`DELETE FROM payment_requests WHERE id = ?`, [existing.id]);
  clearServerCache({ keepRawAnalytics: true });
  await logAudit(req, 'DELETE_PAYMENT_REQUEST', 'PAYMENT_REQUEST', existing.pr_no, `Xóa phiếu đề nghị thanh toán ${existing.pr_no}`);
  res.json({ ok: true });
}));

opexRouter.put('/api/opex/budgets', requirePerm('opex', 'update'), wrap(async (req, res) => {
  const b = req.body || {};
  const opexMonth = String(b.opex_month || '').trim();
  const dept = String(b.dept || '').trim().toUpperCase();
  const category = String(b.category || 'ALL').trim() || 'ALL';
  const budgetVnd = Math.max(0, Math.round(num(b.budget_vnd)));
  if (!/^\d{4}-\d{2}$/.test(opexMonth)) return res.status(400).json({ error: 'Tháng dự chi không hợp lệ (YYYY-MM).' });
  if (!DEPT_SET.has(dept)) return res.status(400).json({ error: 'Bộ phận dự chi không hợp lệ.' });

  const actor = req.user.full_name || req.user.email || '';
  await dbRun(`
    INSERT INTO opex_budgets (opex_month, dept, category, budget_vnd, note, updated_by, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, datetime('now', '+7 hours'))
    ON CONFLICT(opex_month, dept, category) DO UPDATE SET
      budget_vnd = excluded.budget_vnd,
      note = excluded.note,
      updated_by = excluded.updated_by,
      updated_at = excluded.updated_at
  `, [opexMonth, dept, category, budgetVnd, String(b.note || '').trim(), actor]);

  clearServerCache({ keepRawAnalytics: true });
  await logAudit(req, 'UPDATE_OPEX_BUDGET', 'OPEX_BUDGET', `${opexMonth}:${dept}`, `Cập nhật dự chi OPEX ${dept} (${opexMonth}): ${budgetVnd.toLocaleString('vi-VN')} đ`);
  res.json({ ok: true, opex_month: opexMonth, dept, category, budget_vnd: budgetVnd });
}));

opexRouter.get('/api/opex/export', requirePerm('opex', 'export'), wrap(async (req, res) => {
  const month = String(req.query.month || '').trim();
  const data = await computeOpexSummary(month, 'ALL', 'ALL');
  const wb = XLSX.utils.book_new();

  const sheetReqs = data.requests.map((r, i) => ({
    'STT': i + 1,
    'Số Phiếu': r.pr_no,
    'Tháng OPEX': r.opex_month,
    'Ngày lập': r.request_date,
    'Bộ phận': r.dept,
    'Hạng mục chi phí': r.category,
    'Nội dung chi': r.title,
    'Đơn vị thụ hưởng': r.payee_name,
    'Tham chiếu': r.ref_code ? `${r.ref_type}: ${r.ref_code}` : '',
    'Số tiền (VND)': Math.round(num(r.amount_vnd)),
    'HĐ VAT': r.has_vat_invoice ? (r.invoice_no || 'Có') : 'Chưa có',
    'Hạn thanh toán': r.due_date,
    'Trạng thái RACI #6': r.status,
    'Người lập (R)': r.requested_by,
    'Brand Manager (A)': r.bm_approved_by ? `${r.bm_approved_by} (${r.bm_approved_at})` : '',
    'BOD (FA)': r.bod_approved_by ? `${r.bod_approved_by} (${r.bod_approved_at})` : '',
    'ACC Đã chi': r.acc_paid_by ? `${r.acc_paid_by} (${r.paid_date})` : '',
    'Link chứng từ': r.doc_url,
    'Ghi chú': r.notes,
  }));

  const sheetDepts = data.by_dept.map(d => ({
    'Bộ phận': d.labelVi,
    'Dự chi tháng (VND)': d.budget_vnd,
    'Đã cam kết / Trình duyệt (VND)': d.committed_vnd,
    'ACC Đã chi (VND)': d.paid_vnd,
    'Còn lại (VND)': d.remaining_vnd,
    '% Sử dụng ngân sách': `${d.utilization_pct}%`,
    'Số phiếu': d.request_count,
  }));

  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(sheetReqs), 'Payment_Requests_RACI6');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(sheetDepts), 'OPEX_Budget_vs_Actual');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  res.setHeader('Content-Disposition', `attachment; filename="Benom_OPEX_RACI6_${data.month}_${getVnIsoDate()}.xlsx"`);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.send(buf);
}));
