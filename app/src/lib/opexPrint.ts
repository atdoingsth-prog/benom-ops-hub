// Printable A4 Payment Request Form (RACI #6 — Brand Admin & OPEX)

function esc(v: any): string {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtMoney(v: any): string {
  return `${Math.round(Number(v) || 0).toLocaleString('vi-VN')} đ`;
}

const STATUS_LABEL: Record<string, string> = {
  Draft: 'Dự thảo (Nháp)',
  Submitted: 'Đã trình duyệt — Chờ Brand Manager (A)',
  BM_Approved: 'Brand Manager đã duyệt — Chờ BOD (FA)',
  BOD_Approved: 'BOD đã ký duyệt — Chuyển ACC thanh toán',
  Paid: 'ACC đã xác nhận chi trả',
  Rejected: 'Từ chối / Yêu cầu bổ sung',
};

export function buildPaymentRequestPrintHtml(req: any): string {
  return `<!doctype html><html lang="vi"><head><meta charset="utf-8"/>
    <title>Đề Nghị Thanh Toán ${esc(req.pr_no)}</title>
    <style>
      @page { size: A4 portrait; margin: 15mm; }
      body { font-family: Arial, sans-serif; color: #222; font-size: 12px; line-height: 1.55; }
      table { width: 100%; border-collapse: collapse; }
      th, td { border: 1px solid #666; padding: 7px 9px; }
      th { background: #f3ece1; text-align: left; }
    </style>
  </head><body>
    <div style="display:flex; justify-content:space-between; border-bottom:2px solid #3B281A; padding-bottom:8px; margin-bottom:14px;">
      <div>
        <div style="font-size:15px; font-weight:bold; color:#3B281A;">KOHNAN VIỆT NAM — BỘ PHẬN BENOM</div>
        <div style="font-size:11px; color:#555;">Quy trình Đề nghị Thanh toán &amp; Kiểm soát OPEX (RACI #6)</div>
      </div>
      <div style="text-align:right; font-size:11px;">
        <strong>Số phiếu: ${esc(req.pr_no)}</strong><br/>
        Kỳ OPEX: ${esc(req.opex_month)} • Ngày lập: ${esc(req.request_date)}
      </div>
    </div>

    <h2 style="text-align:center; font-size:16px; color:#3B281A; margin:12px 0 16px;">PHIẾU ĐỀ NGHỊ THANH TOÁN (PAYMENT REQUEST)</h2>

    <table style="margin-bottom:16px;">
      <tr><th style="width:28%;">Bộ phận đề nghị (R)</th><td><strong>${esc(req.dept)}</strong> — Người lập: ${esc(req.requested_by || '—')}</td></tr>
      <tr><th>Hạng mục chi phí OPEX</th><td>${esc(req.category)}</td></tr>
      <tr><th>Nội dung thanh toán</th><td><strong>${esc(req.title)}</strong></td></tr>
      <tr><th>Đơn vị thụ hưởng</th><td>${esc(req.payee_name || '—')}${req.payee_bank ? `<br/><span style="color:#555;font-size:11px;">TK Ngân hàng: ${esc(req.payee_bank)}</span>` : ''}</td></tr>
      <tr><th>Số tiền đề nghị thanh toán</th><td style="font-size:15px; font-weight:bold; color:#9A2B26;">${fmtMoney(req.amount_vnd)}</td></tr>
      <tr><th>Mã chứng từ tham chiếu</th><td>${req.ref_code ? `${esc(req.ref_type)}: ${esc(req.ref_code)}` : '—'}</td></tr>
      <tr><th>Hóa đơn VAT &amp; Hạn chi</th><td>${req.has_vat_invoice ? `Có HĐ VAT (${esc(req.invoice_no || 'đính kèm')})` : 'Chưa có HĐ VAT'} • Hạn thanh toán: <strong>${esc(req.due_date || 'Theo lịch ACC')}</strong></td></tr>
      <tr><th>Trạng thái RACI #6</th><td><strong>${esc(STATUS_LABEL[req.status] || req.status)}</strong>${req.paid_date ? ` (Ngày chi: ${esc(req.paid_date)})` : ''}</td></tr>
      ${req.notes ? `<tr><th>Ghi chú &amp; Link hồ sơ</th><td>${esc(req.notes)}${req.doc_url ? `<br/>Link: ${esc(req.doc_url)}` : ''}</td></tr>` : ''}
    </table>

    <table style="margin-top:24px; font-size:11px;">
      <tr>
        <th style="width:25%; text-align:center;">① Bộ phận lập (R)<br/><span style="font-weight:normal;">PIC / Ops / Mer / Sales</span></th>
        <th style="width:25%; text-align:center;">② Kiểm tra &amp; Duyệt (A)<br/><span style="font-weight:normal;">Brand Manager</span></th>
        <th style="width:25%; text-align:center;">③ Phê duyệt cuối (FA)<br/><span style="font-weight:normal;">Ban Giám đốc (BOD)</span></th>
        <th style="width:25%; text-align:center;">④ Xác nhận chi trả<br/><span style="font-weight:normal;">Phòng Kế toán (ACC)</span></th>
      </tr>
      <tr>
        <td style="height:74px; text-align:center; vertical-align:bottom;">${esc(req.requested_by || '')}<br/><span style="font-size:9px;color:#555;">${esc(req.request_date || '')}</span></td>
        <td style="height:74px; text-align:center; vertical-align:bottom;">${req.bm_approved_by ? `<strong>${esc(req.bm_approved_by)}</strong><br/><span style="font-size:9px;color:#234E36;">Đã duyệt: ${esc(req.bm_approved_at)}</span>` : ''}</td>
        <td style="height:74px; text-align:center; vertical-align:bottom;">${req.bod_approved_by ? `<strong>${esc(req.bod_approved_by)}</strong><br/><span style="font-size:9px;color:#234E36;">Đã duyệt: ${esc(req.bod_approved_at)}</span>` : ''}</td>
        <td style="height:74px; text-align:center; vertical-align:bottom;">${req.acc_paid_by ? `<strong>${esc(req.acc_paid_by)}</strong><br/><span style="font-size:9px;color:#234E36;">Đã chi: ${esc(req.paid_date || req.acc_paid_at)}</span>` : ''}</td>
      </tr>
    </table>
  </body></html>`;
}
