import { Router } from 'express';
import * as XLSX from 'xlsx';
import { dbAll, dbGet, dbRun } from '../db.mjs';
import { requirePerm } from '../auth.mjs';
import { getServerCache, setServerCache } from '../lib/cache.mjs';
import {
  clearServerCache,
  getVnDateTime,
  getVnIsoDate,
  logAudit,
  wrap,
} from '../lib/helpers.mjs';
import { computeMonthlySalesBonus, syncMissingStaffForMonth } from '../lib/salesBonus.mjs';

export const salesBonusRouter = Router();

// ─── benom hub 2.5: Employee Bonus & Allowance (BEN-SAL-Bonus-v1.0) ───

async function assertBonusNotLocked(salesMonth, res) {
  const row = await dbGet('SELECT locked, status FROM sales_bonus_periods WHERE sales_month = ?', [salesMonth]);
  if (Number(row?.locked) === 1) {
    res.status(423).json({
      error: `Kỳ thưởng ${salesMonth} đã được duyệt/khóa (${row?.status || 'Approved'}). Vui lòng mở khóa trước khi chỉnh sửa.`,
    });
    return false;
  }
  return true;
}

salesBonusRouter.get('/api/sales/bonus', requirePerm('sales.bonus', 'view'), wrap(async (req, res) => {
  const month = String(req.query.month || '').trim();
  const cacheKey = `sales:bonus:${month || 'LATEST'}`;
  const cached = getServerCache(cacheKey);
  if (cached) return res.json(cached);
  const payload = await computeMonthlySalesBonus(month);
  setServerCache(cacheKey, payload, 180000);
  if (!month && payload?.month) setServerCache(`sales:bonus:${payload.month}`, payload, 180000);
  res.json(payload);
}));

salesBonusRouter.put('/api/sales/bonus/period', requirePerm('sales.bonus', 'update'), wrap(async (req, res) => {
  const salesMonth = String(req.body?.sales_month || '').trim();
  if (!/^\d{4}-\d{2}$/.test(salesMonth)) {
    return res.status(400).json({ error: 'Tháng kỳ thưởng không hợp lệ (định dạng YYYY-MM).' });
  }
  if (!(await assertBonusNotLocked(salesMonth, res))) return;

  const b = req.body || {};
  const existing = await dbGet('SELECT * FROM sales_bonus_periods WHERE sales_month = ?', [salesMonth]);
  const nextStatus = b.status === 'Submitted' ? 'Submitted' : 'Draft';
  const tier35m = 500000;
  const overrideVal =
    b.benom_rev_override_excl === '' || b.benom_rev_override_excl === null || b.benom_rev_override_excl === undefined
      ? null
      : Math.max(0, Math.round(Number(b.benom_rev_override_excl) || 0));
  const now = getVnDateTime();
  const actor = req.user.full_name || req.user.email;

  await dbRun(`
    INSERT INTO sales_bonus_periods (
      sales_month, revenue_cap_excl, store_growth_min_pct, store_rev_mode,
      store_rev_this_excl, store_rev_last_excl, benom_target_excl, benom_rev_override_excl,
      tier_35m_reward, brand_manager_name, prepared_by_name, status, notes, updated_by, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(sales_month) DO UPDATE SET
      revenue_cap_excl = excluded.revenue_cap_excl,
      store_growth_min_pct = excluded.store_growth_min_pct,
      store_rev_mode = excluded.store_rev_mode,
      store_rev_this_excl = excluded.store_rev_this_excl,
      store_rev_last_excl = excluded.store_rev_last_excl,
      benom_target_excl = excluded.benom_target_excl,
      benom_rev_override_excl = excluded.benom_rev_override_excl,
      tier_35m_reward = excluded.tier_35m_reward,
      brand_manager_name = excluded.brand_manager_name,
      prepared_by_name = excluded.prepared_by_name,
      status = excluded.status,
      notes = excluded.notes,
      updated_by = excluded.updated_by,
      updated_at = excluded.updated_at
  `, [
    salesMonth,
    Math.max(0, Math.round(Number(b.revenue_cap_excl ?? existing?.revenue_cap_excl ?? 1000000000) || 1000000000)),
    Math.max(0, Number(b.store_growth_min_pct ?? existing?.store_growth_min_pct ?? 110) || 110),
    b.store_rev_mode === 'manual' ? 'manual' : 'benom',
    Math.max(0, Math.round(Number(b.store_rev_this_excl ?? existing?.store_rev_this_excl ?? 0) || 0)),
    Math.max(0, Math.round(Number(b.store_rev_last_excl ?? existing?.store_rev_last_excl ?? 0) || 0)),
    Math.max(0, Math.round(Number(b.benom_target_excl ?? existing?.benom_target_excl ?? 400000000) || 0)),
    overrideVal,
    tier35m,
    String(b.brand_manager_name ?? existing?.brand_manager_name ?? 'Trần Thị Quỳnh Nhi').trim(),
    String(b.prepared_by_name ?? existing?.prepared_by_name ?? 'Bùi Phạm Thanh Xuân').trim(),
    nextStatus,
    String(b.notes ?? existing?.notes ?? '').trim(),
    actor,
    now,
  ]);

  clearServerCache();
  await logAudit(
    req,
    'UPDATE_BONUS_PERIOD',
    'SALES_BONUS',
    salesMonth,
    `Cập nhật cấu hình thưởng ${salesMonth}: Target=${Math.round(Number(b.benom_target_excl ?? existing?.benom_target_excl ?? 400000000)).toLocaleString('vi-VN')} đ, Mode=${b.store_rev_mode === 'manual' ? 'manual' : 'benom'}, Tier35M=${tier35m.toLocaleString('vi-VN')} đ, Trạng thái=${nextStatus}`
  );
  res.json(await computeMonthlySalesBonus(salesMonth));
}));

salesBonusRouter.put('/api/sales/bonus/staff', requirePerm('sales.bonus', 'update'), wrap(async (req, res) => {
  const b = req.body || {};
  const salesMonth = String(b.sales_month || '').trim();
  if (!/^\d{4}-\d{2}$/.test(salesMonth)) {
    return res.status(400).json({ error: 'Tháng kỳ thưởng không hợp lệ (định dạng YYYY-MM).' });
  }
  const actor = req.user.full_name || req.user.email;
  const now = getVnDateTime();

  // Sync missing active staff
  if (b.action === 'sync') {
    if (!(await assertBonusNotLocked(salesMonth, res))) return;
    const added = await syncMissingStaffForMonth(salesMonth, actor);
    clearServerCache();
    await logAudit(req, 'SYNC_BONUS_STAFF', 'SALES_BONUS', salesMonth, `Đồng bộ nhân sự kỳ ${salesMonth}: +${added} nhân viên mới`);
    return res.json({ ...(await computeMonthlySalesBonus(salesMonth)), sync_added: added });
  }

  // Add ad-hoc employee to period
  if (b.action === 'add') {
    if (!(await assertBonusNotLocked(salesMonth, res))) return;
    const empCode = String(b.emp_code || '').trim().toUpperCase();
    const fullName = String(b.full_name || '').trim();
    if (!empCode || !fullName) {
      return res.status(400).json({ error: 'Vui lòng nhập Mã nhân viên và Họ tên.' });
    }
    const teamGroup = ['STORE', 'BENOM_ALL', 'EXCLUDED'].includes(b.team_group) ? b.team_group : 'STORE';
    await dbRun(`
      INSERT INTO sales_bonus_staff (
        sales_month, emp_code, full_name, role_title, department, team_group, pos_alias, updated_by, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(sales_month, emp_code) DO UPDATE SET
        full_name = excluded.full_name,
        role_title = excluded.role_title,
        department = excluded.department,
        team_group = excluded.team_group,
        pos_alias = excluded.pos_alias,
        updated_by = excluded.updated_by,
        updated_at = excluded.updated_at
    `, [
      salesMonth,
      empCode,
      fullName,
      String(b.role_title || '').trim(),
      String(b.department || 'Sales').trim(),
      teamGroup,
      String(b.pos_alias || '').trim(),
      actor,
      now,
    ]);
    clearServerCache();
    await logAudit(req, 'ADD_BONUS_STAFF', 'SALES_BONUS', `${salesMonth}:${empCode}`, `Thêm nhân sự ${fullName} (${teamGroup}) vào kỳ thưởng ${salesMonth}`);
    return res.json(await computeMonthlySalesBonus(salesMonth));
  }

  // Employee sign-off toggle is ALLOWED even when period is Approved/Locked so staff can sign off after approval
  const empCode = String(b.emp_code || '').trim();
  if (!empCode) {
    return res.status(400).json({ error: 'Thiếu emp_code nhân viên.' });
  }
  const hasFinancialOrHrFields =
    'is_official' in b ||
    'no_discipline' in b ||
    'still_working' in b ||
    'team_group' in b ||
    'pos_alias' in b ||
    'manual_adj_vnd' in b ||
    'adj_reason' in b;

  if (hasFinancialOrHrFields) {
    if (!(await assertBonusNotLocked(salesMonth, res))) return;
  }

  let cur = await dbGet(
    'SELECT * FROM sales_bonus_staff WHERE sales_month = ? AND TRIM(emp_code) = ?',
    [salesMonth, empCode]
  );
  if (!cur) {
    // Auto-sync roster once if period staff rows have not been initialized yet
    await syncMissingStaffForMonth(salesMonth, actor);
    cur = await dbGet(
      'SELECT * FROM sales_bonus_staff WHERE sales_month = ? AND TRIM(emp_code) = ?',
      [salesMonth, empCode]
    );
  }
  if (!cur) {
    return res.status(404).json({ error: `Không tìm thấy nhân viên ${empCode} trong kỳ ${salesMonth}.` });
  }
  const actualEmpCode = cur.emp_code;

  const nextSigned = 'emp_signed' in b ? (b.emp_signed ? 1 : 0) : Number(cur.emp_signed) || 0;
  const nextSignedAt = 'emp_signed' in b ? (b.emp_signed ? now : '') : (cur.emp_signed_at || '');
  const nextTeam = ['STORE', 'BENOM_ALL', 'EXCLUDED'].includes(b.team_group) ? b.team_group : cur.team_group;

  await dbRun(`
    UPDATE sales_bonus_staff SET
      team_group = ?,
      pos_alias = ?,
      is_official = ?,
      no_discipline = ?,
      still_working = ?,
      manual_adj_vnd = ?,
      adj_reason = ?,
      emp_signed = ?,
      emp_signed_at = ?,
      updated_by = ?,
      updated_at = ?
    WHERE sales_month = ? AND emp_code = ?
  `, [
    nextTeam,
    'pos_alias' in b ? String(b.pos_alias || '').trim() : (cur.pos_alias || ''),
    'is_official' in b ? (b.is_official ? 1 : 0) : Number(cur.is_official),
    'no_discipline' in b ? (b.no_discipline ? 1 : 0) : Number(cur.no_discipline),
    'still_working' in b ? (b.still_working ? 1 : 0) : Number(cur.still_working),
    'manual_adj_vnd' in b ? Math.round(Number(b.manual_adj_vnd) || 0) : Math.round(Number(cur.manual_adj_vnd) || 0),
    'adj_reason' in b ? String(b.adj_reason || '').trim() : (cur.adj_reason || ''),
    nextSigned,
    nextSignedAt,
    actor,
    now,
    salesMonth,
    actualEmpCode,
  ]);

  clearServerCache();
  const auditDesc = hasFinancialOrHrFields
    ? `Cập nhật ĐK/thưởng ${cur.full_name} (${salesMonth})`
    : `${nextSigned ? 'Xác nhận ký nhận' : 'Bỏ ký nhận'} thưởng ${cur.full_name} (${salesMonth})`;
  await logAudit(req, 'UPDATE_BONUS_STAFF', 'SALES_BONUS', `${salesMonth}:${empCode}`, auditDesc);
  res.json(await computeMonthlySalesBonus(salesMonth));
}));

salesBonusRouter.post('/api/sales/bonus/lock', requirePerm('sales.bonus', 'approve'), wrap(async (req, res) => {
  const salesMonth = String(req.body?.sales_month || '').trim();
  const action = String(req.body?.action || 'approve').trim();
  if (!/^\d{4}-\d{2}$/.test(salesMonth)) {
    return res.status(400).json({ error: 'Tháng kỳ thưởng không hợp lệ (định dạng YYYY-MM).' });
  }
  const actor = req.user.full_name || req.user.email;
  const now = getVnDateTime();

  await dbRun(
    `INSERT OR IGNORE INTO sales_bonus_periods (sales_month, updated_at) VALUES (?, ?)`,
    [salesMonth, now]
  );

  if (action === 'approve') {
    await dbRun(`
      UPDATE sales_bonus_periods SET
        status = 'Approved', locked = 1, locked_by = ?, locked_at = ?,
        approved_by = ?, approved_at = ?, updated_by = ?, updated_at = ?
      WHERE sales_month = ?
    `, [actor, now, actor, now, actor, now, salesMonth]);
    await logAudit(req, 'APPROVE_LOCK_BONUS', 'SALES_BONUS', salesMonth, `Duyệt & khóa kỳ thưởng ${salesMonth} gửi Kế toán (ACC)`);
  } else if (action === 'mark_paid') {
    await dbRun(`
      UPDATE sales_bonus_periods SET
        status = 'Paid', locked = 1, paid_at = ?, updated_by = ?, updated_at = ?
      WHERE sales_month = ?
    `, [now, actor, now, salesMonth]);
    await logAudit(req, 'MARK_PAID_BONUS', 'SALES_BONUS', salesMonth, `Xác nhận đã chi trả thưởng nhân viên kỳ ${salesMonth}`);
  } else if (action === 'unlock') {
    await dbRun(`
      UPDATE sales_bonus_periods SET
        status = 'Draft', locked = 0, locked_by = '', locked_at = '', updated_by = ?, updated_at = ?
      WHERE sales_month = ?
    `, [actor, now, salesMonth]);
    await logAudit(req, 'UNLOCK_BONUS', 'SALES_BONUS', salesMonth, `Mở khóa kỳ thưởng ${salesMonth} về trạng thái Dự thảo`);
  } else {
    return res.status(400).json({ error: 'Action không hợp lệ (approve | mark_paid | unlock).' });
  }

  clearServerCache();
  res.json(await computeMonthlySalesBonus(salesMonth));
}));

salesBonusRouter.post('/api/sales/bonus/transparency', requirePerm('sales.bonus', 'create'), wrap(async (req, res) => {
  const b = req.body || {};
  const salesMonth = String(b.sales_month || '').trim();
  if (!/^\d{4}-\d{2}$/.test(salesMonth)) {
    return res.status(400).json({ error: 'Tháng kỳ thưởng không hợp lệ (định dạng YYYY-MM).' });
  }
  if (!(await assertBonusNotLocked(salesMonth, res))) return;

  const description = String(b.description || '').trim();
  if (!description) {
    return res.status(400).json({ error: 'Vui lòng nhập nội dung diễn giải xử lý minh bạch.' });
  }
  const actor = req.user.full_name || req.user.email;
  const now = getVnDateTime();
  const recordDate = String(b.record_date || getVnIsoDate()).trim();
  const slipNo = String(b.slip_no || '').trim();
  const empCode = String(b.emp_code || '').trim();
  const overrideCode = String(b.override_earner_code || '').trim();
  const adjVnd = Math.round(Number(b.adjustment_vnd) || 0);

  let staffName = String(b.staff_name || '').trim();
  if (!staffName && empCode) {
    const st = await dbGet('SELECT full_name FROM sales_bonus_staff WHERE sales_month = ? AND emp_code = ?', [salesMonth, empCode]);
    staffName = st?.full_name || empCode;
  }

  await dbRun(`
    INSERT INTO sales_bonus_transparency (
      sales_month, record_date, slip_no, emp_code, staff_name, issue_type,
      description, adjustment_vnd, override_earner_code, resolution, status, created_by, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Approved', ?, ?)
  `, [
    salesMonth,
    recordDate,
    slipNo,
    empCode,
    staffName,
    String(b.issue_type || 'Phân bổ lại hóa đơn').trim(),
    description,
    adjVnd,
    overrideCode,
    String(b.resolution || '').trim(),
    actor,
    now,
  ]);

  clearServerCache();
  await logAudit(
    req,
    'CREATE_BONUS_TRANSPARENCY',
    'SALES_BONUS',
    `${salesMonth}:${slipNo || empCode || 'GENERAL'}`,
    `Lập Biên bản minh bạch (Form 5) kỳ ${salesMonth}: ${description.slice(0, 100)}`
  );
  res.json(await computeMonthlySalesBonus(salesMonth));
}));

salesBonusRouter.delete('/api/sales/bonus/transparency/:id', requirePerm('sales.bonus', 'delete'), wrap(async (req, res) => {
  const id = Number(req.params.id);
  const existing = await dbGet('SELECT * FROM sales_bonus_transparency WHERE id = ?', [id]);
  if (!existing) {
    return res.status(404).json({ error: 'Không tìm thấy biên bản xử lý minh bạch.' });
  }
  if (!(await assertBonusNotLocked(existing.sales_month, res))) return;

  await dbRun('DELETE FROM sales_bonus_transparency WHERE id = ?', [id]);
  clearServerCache();
  await logAudit(
    req,
    'DELETE_BONUS_TRANSPARENCY',
    'SALES_BONUS',
    `${existing.sales_month}:#${id}`,
    `Xóa Biên bản minh bạch #${id} kỳ ${existing.sales_month}`
  );
  res.json(await computeMonthlySalesBonus(existing.sales_month));
}));

salesBonusRouter.get('/api/sales/bonus/export', requirePerm('sales.bonus', 'export'), wrap(async (req, res) => {
  const month = String(req.query.month || '').trim();
  const data = await computeMonthlySalesBonus(month);
  const { period, gates, summary, staff_rows: staffRows, qualifying_receipts: receipts, transparency_records: form5 } = data;

  const wb = XLSX.utils.book_new();

  // Sheet 1: Bảng danh sách tiền thưởng theo tháng (Form 1)
  const s1Rows = staffRows.map((s, idx) => ({
    'STT': idx + 1,
    'Mã NV': s.emp_code,
    'Họ và tên': s.full_name,
    'Chức vụ': s.role_title,
    'Phòng ban': s.department,
    'Nhóm áp dụng': s.team_group === 'STORE' ? 'Store Team (TC1+TC2)' : s.team_group === 'BENOM_ALL' ? 'BENOM Khác (TC2)' : 'Loại trừ',
    'NV chính thức': s.is_official ? 'Đạt' : 'Chưa đạt',
    'Không kỷ luật': s.no_discipline ? 'Đạt' : 'Không đạt',
    'Còn làm việc': s.still_working ? 'Đạt' : 'Đã nghỉ',
    'Kết luận ĐK NS': s.hr_eligible ? 'Đủ ĐK' : `Không đủ (${s.fail_reasons.join(', ')})`,
    'SL HĐ >= 5M': s.qualifying_receipt_count,
    'Thưởng HĐ tạm tính (+VAT)': s.provisional_receipt_bonus_vnd,
    'Thưởng HĐ thực nhận (+VAT)': s.qualified_receipt_bonus_vnd,
    'Thưởng Tập thể chia đều (-VAT)': s.team_share_vnd,
    'Điều chỉnh / Form 5': s.total_adj_vnd,
    'TỔNG THỰC NHẬN (VND)': s.total_bonus_vnd,
    'Ký nhận NV': s.emp_signed ? `Đã ký (${s.emp_signed_at})` : 'Chưa ký',
  }));
  s1Rows.push({
    'STT': '',
    'Mã NV': 'TỔNG',
    'Họ và tên': `${summary.eligible_benom_count}/${summary.total_staff_count} NV đủ ĐK`,
    'Chức vụ': '',
    'Phòng ban': '',
    'Nhóm áp dụng': '',
    'NV chính thức': '',
    'Không kỷ luật': '',
    'Còn làm việc': '',
    'Kết luận ĐK NS': '',
    'SL HĐ >= 5M': summary.qualifying_receipts_count,
    'Thưởng HĐ tạm tính (+VAT)': summary.provisional_receipt_total_vnd,
    'Thưởng HĐ thực nhận (+VAT)': summary.qualified_receipt_total_vnd,
    'Thưởng Tập thể chia đều (-VAT)': summary.team_distributed_total_vnd,
    'Điều chỉnh / Form 5': summary.adjustments_total_vnd,
    'TỔNG THỰC NHẬN (VND)': summary.final_payout_total_vnd,
    'Ký nhận NV': `${summary.signed_count}/${summary.total_staff_count} đã ký`,
  });
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(s1Rows), '1_Bang_Thuong_Thang');

  // Sheet 2: Đề nghị thanh toán gửi Kế toán (Form 2)
  const s2Rows = [
    { 'Mục': 'MÃ VĂN BẢN QUY CHẾ', 'Nội dung': 'BEN-SAL-Bonus-v1.0 (Hiệu lực: 01/11/2026)' },
    { 'Mục': 'CHỨNG TỪ', 'Nội dung': `ĐỀ NGHỊ THANH TOÁN TIỀN THƯỞNG THÁNG ${data.month}` },
    { 'Mục': 'KÍNH GỬI', 'Nội dung': 'Phòng Kế toán (Accountant Department - ACC)' },
    { 'Mục': 'BỘ PHẬN ĐỀ NGHỊ', 'Nội dung': 'Bộ phận BENOM — Kohnan Việt Nam' },
    { 'Mục': 'NGƯỜI LẬP ĐỀ NGHỊ', 'Nội dung': period.prepared_by_name || 'Sale Manager / ASM' },
    { 'Mục': 'ĐẠI DIỆN NHẬN TIỀN THƯỞNG', 'Nội dung': `${period.brand_manager_name || 'Brand Manager'} (Quản lý Thương hiệu — Đại diện pháp nhân bộ phận)` },
    { 'Mục': 'TRẠNG THÁI PHÊ DUYỆT', 'Nội dung': period.status },
    { 'Mục': 'NGÀY DUYỆT / KHÓA', 'Nội dung': period.approved_at || 'Chưa duyệt' },
    { 'Mục': '', 'Nội dung': '' },
    { 'Mục': 'KHOẢN 1 — Thưởng Hóa đơn Cá nhân (+VAT, Store Team)', 'Nội dung': summary.qualified_receipt_total_vnd },
    { 'Mục': 'KHOẢN 2 — Quỹ Thưởng Tập thể BENOM (-VAT, chia đều)', 'Nội dung': summary.team_distributed_total_vnd },
    { 'Mục': 'KHOẢN 3 — Điều chỉnh / Biên bản minh bạch (Form 5)', 'Nội dung': summary.adjustments_total_vnd },
    { 'Mục': 'TỔNG SỐ TIỀN ĐỀ NGHỊ THANH TOÁN (VND)', 'Nội dung': summary.final_payout_total_vnd },
    { 'Mục': '', 'Nội dung': '' },
    { 'Mục': 'CẤP KÝ 1', 'Nội dung': 'Biên soạn: Phòng Kinh doanh (Sale Manager / ASM)' },
    { 'Mục': 'CẤP KÝ 2', 'Nội dung': 'Kiểm tra & Chấp thuận 1: Quản lý Thương hiệu (Brand Manager)' },
    { 'Mục': 'CẤP KÝ 3', 'Nội dung': 'Xác nhận: Phòng Kế toán (ACC)' },
    { 'Mục': 'CẤP KÝ 4', 'Nội dung': 'Chấp thuận cuối: HAMA TAKESHI — Chủ tịch Công ty kiêm Tổng Giám đốc' },
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(s2Rows), '2_De_Nghi_Thanh_Toan_ACC');

  // Sheet 3: Xác nhận ký nhận nhân viên (Form 3)
  const s3Rows = staffRows
    .filter(s => s.team_group !== 'EXCLUDED')
    .map((s, idx) => ({
      'STT': idx + 1,
      'Mã NV': s.emp_code,
      'Họ và tên': s.full_name,
      'Chức vụ': s.role_title,
      'Đủ ĐK Nhân sự': s.hr_eligible ? 'Có' : `Không (${s.fail_reasons.join(', ')})`,
      'Số tiền thực nhận (VND)': s.total_bonus_vnd,
      'Trạng thái ký nhận': s.emp_signed ? `Đã ký điện tử lúc ${s.emp_signed_at}` : 'Chờ ký nhận',
      'Chữ ký nhân viên': '',
      'Ngày nhận': '',
      'Ghi chú': s.adj_reason || '',
    }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(s3Rows), '3_Ky_Nhan_Nhan_Vien');

  // Sheet 4: Báo cáo tiền thưởng theo tháng (Form 4)
  const s4Rows = [
    { 'Chỉ tiêu': 'Kỳ báo cáo', 'Giá trị': data.month, 'Ghi chú': `So sánh với tháng trước ${data.prev_month}` },
    { 'Chỉ tiêu': 'Doanh thu BENOM tháng này (-VAT)', 'Giá trị': gates.benom_rev_this_excl, 'Ghi chú': `Tăng trưởng vs tháng trước: ${gates.benom_growth_pct ?? 'N/A'}%` },
    { 'Chỉ tiêu': 'Ngưỡng áp dụng quy chế (< 1 tỷ -VAT)', 'Giá trị': gates.revenue_cap_excl, 'Ghi chú': gates.revenue_cap_passed ? 'ĐẠT (< 1 tỷ)' : 'VƯỢT NGƯỠNG (>= 1 tỷ)' },
    { 'Chỉ tiêu': 'Doanh số Cửa hàng tháng này (-VAT)', 'Giá trị': gates.store_rev_this_excl, 'Ghi chú': `Nguồn: ${gates.store_rev_mode === 'manual' ? 'Nhập tay toàn cửa hàng' : 'Tự động từ DT BENOM'}` },
    { 'Chỉ tiêu': 'Doanh số Cửa hàng tháng trước (-VAT)', 'Giá trị': gates.store_rev_last_excl, 'Ghi chú': '' },
    { 'Chỉ tiêu': 'Tăng trưởng DT Cửa hàng MoM (%)', 'Giá trị': gates.store_growth_pct ?? 0, 'Ghi chú': `Cổng kích hoạt TC1 >= ${gates.store_growth_min_pct}%: ${gates.store_growth_passed ? 'ĐẠT' : 'CHƯA ĐẠT'}` },
    { 'Chỉ tiêu': 'Target BENOM tháng (-VAT)', 'Giá trị': gates.benom_target_excl, 'Ghi chú': '' },
    { 'Chỉ tiêu': '% Đạt Target BENOM', 'Giá trị': gates.target_achievement_pct, 'Ghi chú': `Mốc quỹ: ${gates.team_pool_tier.label}` },
    { 'Chỉ tiêu': 'Quỹ Thưởng Tập thể BENOM (-VAT)', 'Giá trị': gates.team_pool_vnd, 'Ghi chú': `Chia đều cho ${summary.eligible_benom_count} NV đủ ĐK = ${summary.equal_team_share_vnd.toLocaleString('vi-VN')} đ/người` },
    { 'Chỉ tiêu': 'Mốc thưởng Hóa đơn >= 35M (+VAT)', 'Giá trị': period.tier_35m_reward, 'Ghi chú': 'Thống nhất theo quy chế BEN-SAL-Bonus-v1.0 (500.000 đ — VI & EN)' },
    { 'Chỉ tiêu': 'Tổng SL hóa đơn >= 5M (+VAT)', 'Giá trị': summary.qualifying_receipts_count, 'Ghi chú': `5M: ${summary.tier_counts.T1_5M} | 15M: ${summary.tier_counts.T2_15M} | 25M: ${summary.tier_counts.T3_25M} | 35M: ${summary.tier_counts.T4_35M}` },
    { 'Chỉ tiêu': 'Tổng thưởng HĐ tạm tính (+VAT)', 'Giá trị': summary.provisional_receipt_total_vnd, 'Ghi chú': '' },
    { 'Chỉ tiêu': 'Tổng thưởng HĐ thực nhận (+VAT)', 'Giá trị': summary.qualified_receipt_total_vnd, 'Ghi chú': '' },
    { 'Chỉ tiêu': 'Tổng điều chỉnh / Minh bạch (Form 5)', 'Giá trị': summary.adjustments_total_vnd, 'Ghi chú': `${summary.transparency_count} biên bản` },
    { 'Chỉ tiêu': 'TỔNG QUỸ THỰC CHI TRẢ (VND)', 'Giá trị': summary.final_payout_total_vnd, 'Ghi chú': `Tỷ lệ chi/Doanh thu BENOM: ${gates.benom_rev_this_excl > 0 ? ((summary.final_payout_total_vnd / gates.benom_rev_this_excl) * 100).toFixed(2) : 0}%` },
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(s4Rows), '4_Bao_Cao_Thuong_Thang');

  // Sheet 5: Biên bản xử lý minh bạch (Form 5)
  const s5Rows = form5.length
    ? form5.map((t, idx) => ({
        'STT': idx + 1,
        'Ngày lập': t.record_date,
        'Số hóa đơn (Slip)': t.slip_no,
        'Mã NV liên quan': t.emp_code,
        'Tên NV': t.staff_name,
        'Loại vấn đề': t.issue_type,
        'Diễn giải': t.description,
        'Chuyển giao NV nhận (Override)': t.override_earner_code,
        'Điều chỉnh tiền (VND)': t.adjustment_vnd,
        'Hướng xử lý': t.resolution,
        'Người lập': t.created_by,
      }))
    : [{ 'Ghi chú': `Không có phát sinh ngoại lệ / khiếu nại trong tháng ${data.month}.` }];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(s5Rows), '5_Bien_Ban_Minh_Bach');

  // Sheet 6: Chi tiết hóa đơn đạt mốc >= 5M (+VAT)
  const s6Rows = receipts.map((r, idx) => ({
    'STT': idx + 1,
    'Số hóa đơn (Slip)': r.slip_no,
    'Ngày bán': r.sales_date,
    'Cửa hàng / POS': `${r.store_code} / POS ${r.pos_terminal}`,
    'Thu ngân POS (Raw)': r.sales_staff_raw,
    'NV Sale chăm sóc': r.sales_care_staff,
    'NV ghi nhận thưởng': r.matched_full_name ? `${r.matched_emp_code} — ${r.matched_full_name}` : 'Chưa khớp',
    'Nhóm NV': r.matched_team_group,
    'Nguồn khớp': r.attribution_source,
    'Giá trị HĐ (+VAT)': r.net_sales_incl,
    'Giá trị HĐ (-VAT)': r.net_sales_excl,
    'Mốc đạt': r.tier_label,
    'Mức thưởng (VND)': r.reward_vnd,
    'Cảnh báo': [r.non_store_warning ? 'Không thuộc Store Team' : '', r.return_warning ? 'Có phiếu Return cùng ngày/giá trị' : ''].filter(Boolean).join('; '),
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(s6Rows), 'Chi_Tiet_Hoa_Don_5M');

  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  res.setHeader('Content-Disposition', `attachment; filename="BEN_SAL_Bonus_${data.month}.xlsx"`);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.send(buf);
}));

