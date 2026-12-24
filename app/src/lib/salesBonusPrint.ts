// Sales Staff Bonus (BEN-SAL-Bonus-v1.0) — Shared Constants & 5 A4 Print Form Builders

export type BonusFormId = 'form1' | 'form2' | 'form3' | 'form4' | 'form5';

export const STATUS_META: Record<string, { vi: string; en: string; cls: string }> = {
  Draft: { vi: 'Dự thảo', en: 'Draft', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  Submitted: { vi: 'Trình duyệt', en: 'Submitted', cls: 'bg-blue-50 text-[#224B85] border-blue-200' },
  Approved: { vi: 'Đã duyệt gửi ACC', en: 'Approved (Sent to ACC)', cls: 'bg-emerald-50 text-[#234E36] border-emerald-200' },
  Paid: { vi: 'Đã chi trả', en: 'Paid', cls: 'bg-[#3B281A] text-white border-[#3B281A]' },
};

export const SOP_STEPS = [
  { no: 1, titleVi: 'Thu thập dữ liệu', titleEn: 'Collect Data', pic: 'Sale Manager / ASM', descVi: 'HĐ chi tiết (+VAT), DT Cửa hàng (-VAT), DT BENOM (-VAT) & dữ liệu nhân sự.', descEn: 'Receipt values (+VAT), Store rev (-VAT), BENOM rev (-VAT) & HR data.' },
  { no: 2, titleVi: 'Kiểm tra trần DT', titleEn: 'Check Revenue Cap', pic: 'Sale Manager / ASM', descVi: 'Áp dụng quy chế khi doanh thu tháng dưới 1 tỷ VND (-VAT).', descEn: 'Policy applies when monthly revenue is under 1B VND (-VAT).' },
  { no: 3, titleVi: 'Xét 2 tiêu chí thưởng', titleEn: 'Evaluate 2 Criteria', pic: 'Sale Manager / ASM', descVi: 'TC1: Hóa đơn (+VAT) cho Store Team khi DT CH ≥110% MoM. TC2: Quỹ DT BENOM chia đều.', descEn: 'C1: Receipt (+VAT) for Store Team at ≥110% MoM. C2: BENOM pool shared equally.' },
  { no: 4, titleVi: 'Tổng hợp tiền thưởng', titleEn: 'Consolidate Bonus', pic: 'Sale Manager / ASM', descVi: 'Cộng thưởng cá nhân + phần chia đều tập thể + điều chỉnh Form 5.', descEn: 'Sum individual + equal team share + Form 5 adjustments.' },
  { no: 5, titleVi: 'Kiểm tra ĐK Nhân sự', titleEn: 'Verify HR Criteria', pic: 'Sale Manager & HR', descVi: 'NV chính thức · Không kỷ luật trong tháng · Còn làm việc tới ngày chi.', descEn: 'Official staff · No discipline in month · Still active on payout date.' },
  { no: 6, titleVi: 'Đề nghị thanh toán ACC', titleEn: 'Payment Request to ACC', pic: 'Sale Manager / ASM', descVi: 'Lập đề nghị gửi Kế toán. Đại diện nhận thưởng: Quản lý Thương hiệu.', descEn: 'Submit payment request to ACC. Recipient: Brand Manager.' },
  { no: 7, titleVi: 'Chi trả & Lưu hồ sơ', titleEn: 'Disburse & Archive', pic: 'Brand Manager & ACC', descVi: 'Chi trả theo danh sách, nhân viên ký nhận & lưu trữ 5 biểu mẫu.', descEn: 'Disburse per list, staff sign-off & archive all 5 SOP forms.' },
];

export const ISSUE_TYPES = [
  'Phân bổ lại hóa đơn',
  'Đồng tư vấn / Chia thưởng',
  'Đổi tên thu ngân POS',
  'Xử lý đơn đổi trả (Return)',
  'Ngoại lệ nhân sự',
  'Khác',
];

export function escHtml(v: any): string {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function fmtMoney(v: any): string {
  return `${Math.round(Number(v) || 0).toLocaleString('vi-VN')} đ`;
}

export function fmtShortMoney(v: any, lang: 'vi' | 'en'): string {
  const n = Number(v);
  if (!Number.isFinite(n) || n === 0) return '0';
  const sign = n < 0 ? '-' : '';
  const abs = Math.abs(n);
  const trimDec = (numVal: number, digits: number) =>
    numVal.toFixed(digits).replace(/(\.\d*?[1-9])0+$/, '$1').replace(/\.0+$/, '');
  if (abs >= 1e9) {
    const val = trimDec(abs / 1e9, 2);
    return lang === 'en' ? `${sign}${val}B` : `${sign}${val.replace('.', ',')} tỷ`;
  }
  if (abs >= 1e6) {
    const val = trimDec(abs / 1e6, 1);
    return lang === 'en' ? `${sign}${val}M` : `${sign}${val.replace('.', ',')} triệu`;
  }
  if (abs >= 1e3) {
    const val = trimDec(abs / 1e3, 1);
    return lang === 'en' ? `${sign}${val}K` : `${sign}${val.replace('.', ',')} nghìn`;
  }
  return `${sign}${Math.round(abs).toLocaleString('vi-VN')}`;
}

export function buildBonusPrintHtml(data: any, formId: BonusFormId): string {
  if (!data) return '';
  const { period, gates, summary, staff_rows: staffRows = [], transparency_records: form5 = [] } = data;
  const titleMap: Record<BonusFormId, string> = {
    form1: 'BIỂU MẪU 1: BẢNG DANH SÁCH TIỀN THƯỞNG THEO THÁNG',
    form2: 'BIỂU MẪU 2: ĐỀ NGHỊ THANH TOÁN TIỀN THƯỞNG (GỬI ACC)',
    form3: 'BIỂU MẪU 3: XÁC NHẬN KÝ NHẬN TIỀN THƯỞNG CỦA NHÂN VIÊN',
    form4: 'BIỂU MẪU 4: BÁO CÁO ĐỐI SOÁT TIỀN THƯỞNG THEO THÁNG',
    form5: 'BIỂU MẪU 5: BIÊN BẢN XỬ LÝ MINH BẠCH (NẾU CÓ)',
  };

  const sigBlock = `
      <table style="width:100%; border-collapse:collapse; margin-top:26px; font-size:11px;">
        <tr>
          <th style="border:1px solid #888; padding:6px; width:25%;">① Biên soạn<br/><span style="font-weight:normal;">Sale Manager / ASM</span></th>
          <th style="border:1px solid #888; padding:6px; width:25%;">② Kiểm tra &amp; Nhận đại diện<br/><span style="font-weight:normal;">Brand Manager</span></th>
          <th style="border:1px solid #888; padding:6px; width:25%;">③ Xác nhận<br/><span style="font-weight:normal;">Phòng Kế toán (ACC)</span></th>
          <th style="border:1px solid #888; padding:6px; width:25%;">④ Phê duyệt cuối<br/><span style="font-weight:normal;">Chairman &amp; GD</span></th>
        </tr>
        <tr>
          <td style="border:1px solid #888; height:64px; text-align:center; vertical-align:bottom; padding-bottom:6px;">${escHtml(period.prepared_by_name || '')}</td>
          <td style="border:1px solid #888; height:64px; text-align:center; vertical-align:bottom; padding-bottom:6px;">${escHtml(period.brand_manager_name || '')}</td>
          <td style="border:1px solid #888; height:64px; text-align:center; vertical-align:bottom; padding-bottom:6px;">Accountant Dept</td>
          <td style="border:1px solid #888; height:64px; text-align:center; vertical-align:bottom; padding-bottom:6px; font-weight:bold;">HAMA TAKESHI</td>
        </tr>
      </table>
    `;

  let body = '';
  if (formId === 'form1') {
    body = `
        <table style="width:100%; border-collapse:collapse; font-size:10px;">
          <thead>
            <tr style="background:#f3ece1;">
              <th style="border:1px solid #666; padding:5px;">STT</th>
              <th style="border:1px solid #666; padding:5px;">Mã NV</th>
              <th style="border:1px solid #666; padding:5px; text-align:left;">Họ tên</th>
              <th style="border:1px solid #666; padding:5px;">Nhóm</th>
              <th style="border:1px solid #666; padding:5px;">ĐK NS</th>
              <th style="border:1px solid #666; padding:5px; text-align:right;">SL HĐ ≥5M</th>
              <th style="border:1px solid #666; padding:5px; text-align:right;">Thưởng HĐ (+VAT)</th>
              <th style="border:1px solid #666; padding:5px; text-align:right;">Thưởng Tập thể</th>
              <th style="border:1px solid #666; padding:5px; text-align:right;">Điều chỉnh</th>
              <th style="border:1px solid #666; padding:5px; text-align:right;">Tổng thực nhận</th>
            </tr>
          </thead>
          <tbody>
            ${staffRows.map((s: any, i: number) => `
              <tr>
                <td style="border:1px solid #666; padding:4px; text-align:center;">${i + 1}</td>
                <td style="border:1px solid #666; padding:4px; text-align:center;">${escHtml(s.emp_code)}</td>
                <td style="border:1px solid #666; padding:4px;">${escHtml(s.full_name)}</td>
                <td style="border:1px solid #666; padding:4px; text-align:center;">${s.team_group === 'STORE' ? 'Store' : s.team_group === 'BENOM_ALL' ? 'BENOM' : 'Loại trừ'}</td>
                <td style="border:1px solid #666; padding:4px; text-align:center;">${s.hr_eligible ? 'Đạt' : escHtml(s.fail_reasons.join(', '))}</td>
                <td style="border:1px solid #666; padding:4px; text-align:right;">${s.qualifying_receipt_count}</td>
                <td style="border:1px solid #666; padding:4px; text-align:right;">${fmtMoney(s.qualified_receipt_bonus_vnd)}</td>
                <td style="border:1px solid #666; padding:4px; text-align:right;">${fmtMoney(s.team_share_vnd)}</td>
                <td style="border:1px solid #666; padding:4px; text-align:right;">${fmtMoney(s.total_adj_vnd)}</td>
                <td style="border:1px solid #666; padding:4px; text-align:right; font-weight:bold;">${fmtMoney(s.total_bonus_vnd)}</td>
              </tr>
            `).join('')}
            <tr style="background:#f3ece1; font-weight:bold;">
              <td colspan="5" style="border:1px solid #666; padding:5px;">TỔNG CỘNG (${summary.eligible_benom_count}/${summary.total_staff_count} NV đủ ĐK)</td>
              <td style="border:1px solid #666; padding:5px; text-align:right;">${summary.qualifying_receipts_count}</td>
              <td style="border:1px solid #666; padding:5px; text-align:right;">${fmtMoney(summary.qualified_receipt_total_vnd)}</td>
              <td style="border:1px solid #666; padding:5px; text-align:right;">${fmtMoney(summary.team_distributed_total_vnd)}</td>
              <td style="border:1px solid #666; padding:5px; text-align:right;">${fmtMoney(summary.adjustments_total_vnd)}</td>
              <td style="border:1px solid #666; padding:5px; text-align:right;">${fmtMoney(summary.final_payout_total_vnd)}</td>
            </tr>
          </tbody>
        </table>
      `;
  } else if (formId === 'form2') {
    body = `
        <div style="font-size:12px; line-height:1.7;">
          <p><strong>Kính gửi:</strong> Phòng Kế toán (Accountant Department — ACC)</p>
          <p><strong>Bộ phận đề nghị:</strong> Bộ phận BENOM — Công ty TNHH Kohnan Việt Nam</p>
          <p><strong>Căn cứ:</strong> Quy chế Thưởng Nhân viên mã <strong>BEN-SAL-Bonus-v1.0</strong> (hiệu lực 01/11/2026)</p>
          <p><strong>Người lập đề nghị:</strong> ${escHtml(period.prepared_by_name)}</p>
          <p><strong>Đại diện pháp nhân nhận tiền thưởng chi trả cho bộ phận:</strong> <strong>${escHtml(period.brand_manager_name)}</strong> (Quản lý Thương hiệu / Brand Manager)</p>
          <table style="width:100%; border-collapse:collapse; margin:14px 0; font-size:11.5px;">
            <tr style="background:#f3ece1;"><th style="border:1px solid #666; padding:6px; text-align:left;">Nội dung đề nghị thanh toán</th><th style="border:1px solid #666; padding:6px; text-align:right;">Số tiền (VND)</th></tr>
            <tr><td style="border:1px solid #666; padding:6px;">1. Thưởng hóa đơn cá nhân (+VAT) — áp dụng Store Team (${summary.eligible_store_count} NV đủ ĐK)</td><td style="border:1px solid #666; padding:6px; text-align:right;">${fmtMoney(summary.qualified_receipt_total_vnd)}</td></tr>
            <tr><td style="border:1px solid #666; padding:6px;">2. Quỹ thưởng tập thể BENOM (-VAT) chia đều (${summary.eligible_benom_count} NV × ${fmtMoney(summary.equal_team_share_vnd)})</td><td style="border:1px solid #666; padding:6px; text-align:right;">${fmtMoney(summary.team_distributed_total_vnd)}</td></tr>
            <tr><td style="border:1px solid #666; padding:6px;">3. Điều chỉnh / Biên bản minh bạch (Form 5: ${summary.transparency_count} biên bản)</td><td style="border:1px solid #666; padding:6px; text-align:right;">${fmtMoney(summary.adjustments_total_vnd)}</td></tr>
            <tr style="background:#f3ece1; font-weight:bold;"><td style="border:1px solid #666; padding:7px;">TỔNG CỘNG ĐỀ NGHỊ THANH TOÁN KỲ ${escHtml(data.month)}</td><td style="border:1px solid #666; padding:7px; text-align:right; font-size:13px;">${fmtMoney(summary.final_payout_total_vnd)}</td></tr>
          </table>
          <p><strong>Đính kèm:</strong> Biểu mẫu 1 (Bảng danh sách thưởng), Biểu mẫu 3 (Xác nhận ký nhận), Biểu mẫu 4 (Báo cáo đối soát), Biểu mẫu 5 (Biên bản minh bạch nếu có).</p>
        </div>
      `;
  } else if (formId === 'form3') {
    const list = staffRows.filter((s: any) => s.team_group !== 'EXCLUDED');
    body = `
        <table style="width:100%; border-collapse:collapse; font-size:10.5px;">
          <thead>
            <tr style="background:#f3ece1;">
              <th style="border:1px solid #666; padding:5px;">STT</th>
              <th style="border:1px solid #666; padding:5px;">Mã NV</th>
              <th style="border:1px solid #666; padding:5px; text-align:left;">Họ tên</th>
              <th style="border:1px solid #666; padding:5px;">Chức vụ</th>
              <th style="border:1px solid #666; padding:5px; text-align:right;">Số tiền thực nhận</th>
              <th style="border:1px solid #666; padding:5px; width:130px;">Ký nhận &amp; Họ tên</th>
              <th style="border:1px solid #666; padding:5px; width:90px;">Ngày nhận</th>
            </tr>
          </thead>
          <tbody>
            ${list.map((s: any, i: number) => `
              <tr>
                <td style="border:1px solid #666; padding:6px; text-align:center;">${i + 1}</td>
                <td style="border:1px solid #666; padding:6px; text-align:center;">${escHtml(s.emp_code)}</td>
                <td style="border:1px solid #666; padding:6px;">${escHtml(s.full_name)}</td>
                <td style="border:1px solid #666; padding:6px;">${escHtml(s.role_title)}</td>
                <td style="border:1px solid #666; padding:6px; text-align:right; font-weight:bold;">${fmtMoney(s.total_bonus_vnd)}</td>
                <td style="border:1px solid #666; padding:12px 6px; text-align:center; font-size:9px; color:#555;">${s.emp_signed ? `Đã xác nhận điện tử<br/>${escHtml(s.emp_signed_at)}` : ''}</td>
                <td style="border:1px solid #666; padding:6px;"></td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      `;
  } else if (formId === 'form4') {
    body = `
        <table style="width:100%; border-collapse:collapse; font-size:11px;">
          <tr style="background:#f3ece1;"><th style="border:1px solid #666; padding:6px; text-align:left;">Chỉ tiêu đối soát tháng ${escHtml(data.month)}</th><th style="border:1px solid #666; padding:6px; text-align:right;">Kết quả</th><th style="border:1px solid #666; padding:6px; text-align:left;">Đánh giá / Ghi chú</th></tr>
          <tr><td style="border:1px solid #666; padding:5px;">Doanh số BENOM (-VAT) tháng ${escHtml(data.month)}</td><td style="border:1px solid #666; padding:5px; text-align:right;">${fmtMoney(gates.benom_rev_this_excl)}</td><td style="border:1px solid #666; padding:5px;">So với ${escHtml(data.prev_month)}: ${gates.benom_growth_pct ?? 'N/A'}%</td></tr>
          <tr><td style="border:1px solid #666; padding:5px;">Điều kiện trần doanh thu (&lt; ${fmtMoney(gates.revenue_cap_excl)})</td><td style="border:1px solid #666; padding:5px; text-align:right;">${gates.revenue_cap_passed ? 'ĐẠT' : 'VƯỢT TRẦN'}</td><td style="border:1px solid #666; padding:5px;">Bước 2 Quy chế BEN-SAL-Bonus-v1.0</td></tr>
          <tr><td style="border:1px solid #666; padding:5px;">Doanh số Cửa hàng (-VAT) tháng này / tháng trước</td><td style="border:1px solid #666; padding:5px; text-align:right;">${fmtMoney(gates.store_rev_this_excl)} / ${fmtMoney(gates.store_rev_last_excl)}</td><td style="border:1px solid #666; padding:5px;">Tăng trưởng: ${gates.store_growth_pct ?? 'N/A'}% (${gates.store_growth_passed ? 'ĐẠT ≥110%' : 'CHƯA ĐẠT'})</td></tr>
          <tr><td style="border:1px solid #666; padding:5px;">Target BENOM (-VAT) &amp; % Hoàn thành</td><td style="border:1px solid #666; padding:5px; text-align:right;">${fmtMoney(gates.benom_target_excl)} (${gates.target_achievement_pct}%)</td><td style="border:1px solid #666; padding:5px;">Mốc đạt: ${escHtml(gates.team_pool_tier?.label)}</td></tr>
          <tr><td style="border:1px solid #666; padding:5px;">Quỹ thưởng Tập thể BENOM (-VAT)</td><td style="border:1px solid #666; padding:5px; text-align:right;">${fmtMoney(gates.team_pool_vnd)}</td><td style="border:1px solid #666; padding:5px;">Chia đều ${summary.eligible_benom_count} NV = ${fmtMoney(summary.equal_team_share_vnd)}/NV</td></tr>
          <tr><td style="border:1px solid #666; padding:5px;">Hóa đơn đạt mốc ≥ 5M (+VAT)</td><td style="border:1px solid #666; padding:5px; text-align:right;">${summary.qualifying_receipts_count} hóa đơn</td><td style="border:1px solid #666; padding:5px;">5M: ${summary.tier_counts.T1_5M} · 15M: ${summary.tier_counts.T2_15M} · 25M: ${summary.tier_counts.T3_25M} · 35M: ${summary.tier_counts.T4_35M}</td></tr>
          <tr><td style="border:1px solid #666; padding:5px;">Thưởng HĐ tạm tính / thực chi (+VAT)</td><td style="border:1px solid #666; padding:5px; text-align:right;">${fmtMoney(summary.provisional_receipt_total_vnd)} / ${fmtMoney(summary.qualified_receipt_total_vnd)}</td><td style="border:1px solid #666; padding:5px;">Mốc ≥35M: ${fmtMoney(period.tier_35m_reward)}</td></tr>
          <tr style="background:#f3ece1; font-weight:bold;"><td style="border:1px solid #666; padding:6px;">Tổng quỹ thưởng thực chi / % DT BENOM</td><td style="border:1px solid #666; padding:6px; text-align:right;">${fmtMoney(summary.final_payout_total_vnd)}</td><td style="border:1px solid #666; padding:6px;">${gates.benom_rev_this_excl > 0 ? ((summary.final_payout_total_vnd / gates.benom_rev_this_excl) * 100).toFixed(2) : 0}% DT BENOM (-VAT)</td></tr>
        </table>
      `;
  } else {
    body = form5.length
      ? `<table style="width:100%; border-collapse:collapse; font-size:10.5px;">
            <thead><tr style="background:#f3ece1;">
              <th style="border:1px solid #666; padding:5px;">Ngày</th>
              <th style="border:1px solid #666; padding:5px;">Số HĐ</th>
              <th style="border:1px solid #666; padding:5px;">Loại</th>
              <th style="border:1px solid #666; padding:5px; text-align:left;">Diễn giải</th>
              <th style="border:1px solid #666; padding:5px;">NV nhận lại</th>
              <th style="border:1px solid #666; padding:5px; text-align:right;">Điều chỉnh</th>
            </tr></thead>
            <tbody>
              ${form5.map((x: any) => `<tr>
                <td style="border:1px solid #666; padding:5px;">${escHtml(x.record_date)}</td>
                <td style="border:1px solid #666; padding:5px;">${escHtml(x.slip_no || '—')}</td>
                <td style="border:1px solid #666; padding:5px;">${escHtml(x.issue_type)}</td>
                <td style="border:1px solid #666; padding:5px;">${escHtml(x.description)}${x.resolution ? `<br/><em>XL: ${escHtml(x.resolution)}</em>` : ''}</td>
                <td style="border:1px solid #666; padding:5px; text-align:center;">${escHtml(x.override_earner_code || '—')}</td>
                <td style="border:1px solid #666; padding:5px; text-align:right;">${fmtMoney(x.adjustment_vnd)}</td>
              </tr>`).join('')}
            </tbody>
          </table>`
      : `<p style="font-size:12px; color:#555; padding:16px 0;">Không có phát sinh ngoại lệ hoặc biên bản xử lý minh bạch nào trong kỳ ${escHtml(data.month)}.</p>`;
  }

  return `<!doctype html><html lang="vi"><head><meta charset="utf-8"/><title>${escHtml(titleMap[formId])} - ${escHtml(data.month)}</title>
      <style>@page { size: A4 portrait; margin: 14mm; } body { font-family: Arial, sans-serif; color:#222; }</style>
      </head><body>
      <div style="display:flex; justify-content:space-between; border-bottom:2px solid #3B281A; padding-bottom:8px; margin-bottom:14px;">
        <div><div style="font-size:15px; font-weight:bold; color:#3B281A;">KOHNAN VIỆT NAM — BỘ PHẬN BENOM</div><div style="font-size:11px; color:#555;">Quy chế Thưởng Nhân viên • Mã: BEN-SAL-Bonus-v1.0 (HL: 01/11/2026)</div></div>
        <div style="text-align:right; font-size:11px;"><strong>Kỳ thưởng: ${escHtml(data.month)}</strong><br/>Trạng thái: ${escHtml(period.status)}</div>
      </div>
      <h2 style="font-size:14px; text-align:center; margin:10px 0 14px; color:#3B281A;">${escHtml(titleMap[formId])}</h2>
      ${body}
      ${sigBlock}
      </body></html>`;
}
