import { Router } from 'express';
import * as XLSX from 'xlsx';
import { dbAll, dbGet, dbRun } from '../db.mjs';
import { requireAnyPerm, requirePerm } from '../auth.mjs';
import { getServerCache, setServerCache } from '../lib/cache.mjs';
import { computeProductPortfolio } from '../lib/productPortfolio.mjs';
import {
  clearServerCache,
  getVnDateTime,
  getVnIsoDate,
  logAudit,
  num,
  wrap,
} from '../lib/helpers.mjs';
import { nextSeqDocNo } from './merchandiseApRoutes.mjs';

export const merchandisePortfolioRouter = Router();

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

merchandisePortfolioRouter.get('/api/merchandise/clearance', requirePerm('merchandise.clearance', 'view'), wrap(async (req, res) => {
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

merchandisePortfolioRouter.post('/api/merchandise/clearance', requirePerm('merchandise.clearance', 'create'), wrap(async (req, res) => {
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

merchandisePortfolioRouter.put('/api/merchandise/clearance/:id', requirePerm('merchandise.clearance', 'update'), wrap(async (req, res) => {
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

merchandisePortfolioRouter.post('/api/merchandise/clearance/:id/decision', requirePerm('merchandise.clearance', 'approve'), wrap(async (req, res) => {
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

merchandisePortfolioRouter.delete('/api/merchandise/clearance/:id', requirePerm('merchandise.clearance', 'delete'), wrap(async (req, res) => {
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

merchandisePortfolioRouter.get('/api/merchandise/npd', requirePerm('merchandise.npd', 'view'), wrap(async (req, res) => {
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

merchandisePortfolioRouter.post('/api/merchandise/npd', requirePerm('merchandise.npd', 'create'), wrap(async (req, res) => {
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
  clearServerCache({ keepRawAnalytics: true });
  await logAudit(req, 'CREATE_NPD', 'NPD', projectCode, `Khởi tạo dự án NPD ${projectCode}: ${productName} (${stage})`);
  res.json({ id: r.lastInsertRowid, project_code: projectCode, ok: true });
}));

merchandisePortfolioRouter.get('/api/merchandise/npd/export', requirePerm('merchandise.npd', 'view'), wrap(async (req, res) => {
  const rows = await dbAll(`SELECT * FROM npd_projects ORDER BY id DESC`);
  const detailRows = rows.map(r => {
    const cbm = (Number(r.box_w_cm) > 0 && Number(r.box_d_cm) > 0 && Number(r.box_h_cm) > 0)
      ? Number(((Number(r.box_w_cm) * Number(r.box_d_cm) * Number(r.box_h_cm)) / 1000000).toFixed(4))
      : 0;
    const stackH = Number(r.box_h_cm || 0) * Math.max(1, Number(r.max_stack || 1));
    return {
      'Mã NPD': r.project_code,
      'Tên sản phẩm (VI)': r.product_name,
      'Tên (EN)': r.product_name_en || '',
      'Bộ sưu tập': r.collection_name || '',
      'Ngành hàng': r.category || '',
      'Loại SP': r.product_type || '',
      'Xưởng / NCC': r.supplier_name || '',
      'Cổng hiện tại': r.stage,
      'Số vòng mẫu': Number(r.sample_rounds || 0),
      'QC Mẫu': r.qc_sample_status || 'Pending',
      'COGS mục tiêu (VND)': Number(r.target_cogs || 0),
      'Giá bán VAT (VND)': Number(r.target_retail || 0),
      'Margin ex-VAT (%)': Number(r.target_margin_pct || 0),
      'Box W×D×H (cm)': r.box_w_cm ? `${r.box_w_cm}×${r.box_d_cm}×${r.box_h_cm}` : '',
      'CBM (m³)': cbm,
      'Nặng (g)': Number(r.net_weight_g || 0),
      'Max Stack': Number(r.max_stack || 1),
      'Chiều cao chồng (cm)': stackH,
      'Lịch ra mắt': r.target_launch_date || '',
      'PD AM': r.owner_pd || '',
      'Packaging/QC': r.owner_packaging || '',
      'Master SKU': r.converted_barcode || '',
      'Link 2D/3D': r.drawing_url || '',
      'Link Dieline': r.dieline_url || '',
      'Ghi chú CMF': r.cmf_notes || '',
    };
  });
  const stageRows = NPD_STAGES.map(st => ({
    'Cổng (Stage)': st,
    'Số dự án': rows.filter(r => r.stage === st).length,
  }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(detailRows.length ? detailRows : [{ 'Thông báo': 'Chưa có dự án NPD' }]), 'NPD_Pipeline');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(stageRows), 'Stage_Summary');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="Benom_NPD_Pipeline_${getVnIsoDate()}.xlsx"`);
  res.send(buf);
}));

merchandisePortfolioRouter.post('/api/merchandise/npd/:id/advance', requirePerm('merchandise.npd', 'update'), wrap(async (req, res) => {
  const ex = await dbGet(`SELECT * FROM npd_projects WHERE id = ?`, [req.params.id]);
  if (!ex) return res.status(404).json({ error: 'Không tìm thấy dự án NPD' });
  const b = req.body || {};
  const gateOrder = ['CONCEPT', 'DESIGN_2D3D', 'SAMPLING', 'COGS_MARGIN', 'QC_SAMPLE', 'READY_PO', 'LAUNCHED'];
  let nextStage = ex.stage;
  let nextRounds = Number(ex.sample_rounds || 0);
  if (b.increment_sample) {
    nextRounds += 1;
    if (ex.stage === 'CONCEPT' || ex.stage === 'DESIGN_2D3D') nextStage = 'SAMPLING';
  } else {
    const idx = gateOrder.indexOf(ex.stage);
    if (idx >= 0 && idx < gateOrder.length - 1) nextStage = gateOrder[idx + 1];
  }
  await dbRun(
    `UPDATE npd_projects SET stage = ?, sample_rounds = ?, updated_at = ? WHERE id = ?`,
    [nextStage, nextRounds, getVnDateTime(), req.params.id]
  );
  clearServerCache({ keepRawAnalytics: true });
  await logAudit(req, 'UPDATE_NPD', 'NPD', ex.project_code, b.increment_sample ? `Ghi nhận vòng mẫu #${nextRounds} cho ${ex.project_code}` : `Chuyển cổng NPD ${ex.project_code}: ${ex.stage} -> ${nextStage}`);
  res.json({ ok: true, stage: nextStage, sample_rounds: nextRounds });
}));

merchandisePortfolioRouter.put('/api/merchandise/npd/:id', requirePerm('merchandise.npd', 'update'), wrap(async (req, res) => {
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
  clearServerCache({ keepRawAnalytics: true });
  await logAudit(req, 'UPDATE_NPD', 'NPD', ex.project_code, `Cập nhật NPD ${ex.project_code}: cổng ${stage}, vòng mẫu ${b.sample_rounds ?? ex.sample_rounds}`);
  res.json({ ok: true });
}));

merchandisePortfolioRouter.post('/api/merchandise/npd/:id/convert-sku', requirePerm('merchandise.npd', 'approve'), wrap(async (req, res) => {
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

merchandisePortfolioRouter.delete('/api/merchandise/npd/:id', requirePerm('merchandise.npd', 'delete'), wrap(async (req, res) => {
  const ex = await dbGet(`SELECT * FROM npd_projects WHERE id = ?`, [req.params.id]);
  if (!ex) return res.status(404).json({ error: 'Không tìm thấy dự án NPD' });
  await dbRun(`DELETE FROM npd_projects WHERE id = ?`, [req.params.id]);
  clearServerCache({ keepRawAnalytics: true });
  await logAudit(req, 'DELETE_NPD', 'NPD', ex.project_code, `Xóa dự án NPD ${ex.project_code}`);
  res.json({ ok: true });
}));

// ── Product Portfolio Bubble Matrix (BA + PM + Finance) ─────────────────────
merchandisePortfolioRouter.get(
  '/api/merchandise/portfolio-matrix',
  requireAnyPerm(['merchandise.portfolio', 'view'], ['merchandise', 'view']),
  wrap(async (req, res) => {
    const data = await computeProductPortfolio(req.query);
    res.json(data);
  })
);

merchandisePortfolioRouter.get(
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

