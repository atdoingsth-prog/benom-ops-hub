import { Router } from 'express';
import * as XLSX from 'xlsx';
import { dbAll, dbBulkWrite, dbGet, dbRun } from '../db.mjs';
import { requirePerm } from '../auth.mjs';
import { getServerCache, setServerCache } from '../lib/cache.mjs';
import {
  batchQueryByIds,
  clearServerCache,
  getVnDateTime,
  getVnIsoDate,
  logAudit,
  parseFullCsvText,
  upload,
  wrap,
} from '../lib/helpers.mjs';
import { computeSalesPerformance } from '../lib/salesPerformance.mjs';
import { computeSalesOverview, queryOverviewSlips } from '../lib/salesOverview.mjs';
import { computeMonthlySalesBonus, syncMissingStaffForMonth } from '../lib/salesBonus.mjs';

export const salesRouter = Router();

export const FRICTION_CATALOG = [
  {
    code: 'cbm_vehicle_mismatch',
    labelVi: 'Không vừa CBM / Phải tách 2 chuyến xe',
    labelEn: 'CBM Vehicle Mismatch / Split Trip',
    fixVi: 'Tính tự động tổng CBM & khối lượng từ Master Data trong Báo giá Vận chuyển để chọn đúng xe tải 500kg/1T/Van ngay từ bước chốt đơn.',
    fixEn: 'Auto-calculate total CBM & weight from Master Data inside Shipping Quote to pick the right vehicle (Van / 500kg / 1T) upfront.',
  },
  {
    code: 'narrow_stairs_heavy',
    labelVi: 'Cầu thang hẹp / Không vừa thang máy',
    labelEn: 'Narrow Stairs / Elevator Size Limit',
    fixVi: 'Bắt buộc tick check lọt lòng thang máy & số tầng đi bộ đối với Sofa >= 1M8 và Bàn tròn Noma; tự động cảnh báo cần 3–4 nhân sự bốc xếp.',
    fixEn: 'Mandate elevator clearance & stair-carry checks for Sofa >= 1.8m / Noma round table; auto-alert for 3–4 handling staff.',
  },
  {
    code: 'driver_wait_traffic',
    labelVi: 'Chờ tài xế / Tài xế hủy / Kẹt xe',
    labelEn: 'Driver Delay / Rejection / Traffic',
    fixVi: 'Luân chuyển trước hàng hẹn giờ sáng từ Kho 9005 về Office/Store 3001 từ chiều hôm trước & mở rộng pool tài xế xe tải ngoài.',
    fixEn: 'Pre-move morning scheduled orders from DC 9005 to Store 3001 / Office the afternoon before & expand backup external drivers.',
  },
  {
    code: 'building_permit_missing',
    labelVi: 'Chưa đăng ký tòa nhà / Giờ khóa thang hàng',
    labelEn: 'Missing Building Permit / Freight Lift Hours',
    fixVi: 'Sales gửi mẫu xác nhận ĐK thang hàng & kiểm tra khung giờ cấm trưa (Quận 2, Quận 7, Vinhomes) trước ngày giao 24 giờ.',
    fixEn: 'Sales sends condo freight-lift permit reminder & checks midday lift-lock schedules (D2, D7, Vinhomes) 24h before delivery.',
  },
  {
    code: 'tools_power_shortage',
    labelVi: 'Thiếu đồ nghề / Máy khoan yếu / Thiếu xe kéo',
    labelEn: 'Weak Drill / Missing Hand Truck & Tools',
    fixVi: 'Trang bị cố định máy khoan búa bê tông, xe kéo gập loại 20L cho chung cư & checklist túi đồ nghề (tắc kê, kềm, tua vít) trước khi xuất phát.',
    fixEn: 'Standardize KTV kit with concrete hammer drill, compact 20L folding trolley for condos, and full screwdriver/pliers/anchor checklist.',
  },
  {
    code: 'customer_absent_offhours',
    labelVi: 'Giao tối ngoài giờ / Khách vắng nhà / Gửi sảnh',
    labelEn: 'After-Hours / Customer Absent / Lobby Drop',
    fixVi: 'Gọi xác nhận lại 1–2 giờ trước khi xuất phát với đơn ngoài giờ/khách nước ngoài; gửi kèm link Video HDLR qua Zalo/WhatsApp nếu gửi sảnh.',
    fixEn: 'Re-confirm 1–2h before departure for evening/expat deliveries; include HDLR assembly guide link via Zalo/WhatsApp on lobby drop.',
  },
  {
    code: 'wrong_color_defect',
    labelVi: 'Sai màu / Vết dơ / Đổi trả phát sinh',
    labelEn: 'Wrong Color / Stain / Return Issue',
    fixVi: 'Đối chiếu mã barcode + ảnh tem màu thực tế trước khi niêm phong xuất tại Kho 9005 để loại trừ giao nhầm biến thể màu.',
    fixEn: 'Double-verify SKU barcode & color label photo at DC 9005 dispatch staging to eliminate wrong-color shipments.',
  },
  {
    code: 'overstaffed_easy_install',
    labelVi: 'Dư nhân sự lắp đặt (SP dễ lắp)',
    labelEn: 'Overstaffed Simple Assembly',
    fixVi: 'Dựa vào định mức Install Level từ Master Data để cử 1 KTV đối với Bàn Cherish/Stillie/ghế lẻ thay vì 2 người.',
    fixEn: 'Use Master Data Install Level ratings to dispatch 1 technician instead of 2 for simple assemblies (Cherish desk / single chairs).',
  },
];

const FRICTION_MAP = new Map(FRICTION_CATALOG.map(f => [f.code, f]));

export const CI_FIELDS = [
  'journey_date', 'w_who', 'w_what', 'w_where', 'w_why', 'w_how',
  'ci_demographics', 'ci_occupation', 'ci_buying_behavior', 'ci_space_function', 'ci_product_review',
  'journey_outcome', 'friction_tags_json', 'acquisition_channel', 'housing_type',
  'customer_segment', 'decision_driver', 'sentiment_score', 'upsell_potential',
  'sales_followup_status', 'sales_followup_note',
  'customer_gender', 'customer_age_group', 'customer_nationality', 'purchase_frequency',
  'budget_tier', 'interior_style', 'competitor_considered', 'post_purchase_feedback_json',
  'recorded_by', 'source',
];

export function normalizeInvoiceBarcode(raw) {
  let s = String(raw ?? '').trim().replace(/^\uFEFF/, '');
  if (!s) return '';
  // Excel exports numeric 13-digit invoice IDs with ".0" suffix (e.g., 3001020003225.0)
  s = s.replace(/\.0+$/, '');
  if (/^\d+(\.\d+)?e\+\d+$/i.test(s)) {
    const n = Number(s);
    if (Number.isFinite(n)) s = String(Math.round(n));
  }
  return s.replace(/\s+/g, '');
}

function parseTagsJson(raw) {
  if (Array.isArray(raw)) return Array.from(new Set(raw.map(x => String(x || '').trim()).filter(Boolean)));
  try {
    const arr = JSON.parse(raw || '[]');
    return Array.isArray(arr) ? Array.from(new Set(arr.map(x => String(x || '').trim()).filter(Boolean))) : [];
  } catch {
    return [];
  }
}

export function inferInsightSignals(row) {
  const wWhy = String(row.w_why || '');
  const wHow = String(row.w_how || '');
  const wWhat = String(row.w_what || '');
  const wWhere = String(row.w_where || '');
  const demo = String(row.ci_demographics || '');
  const occ = String(row.ci_occupation || '');
  const buy = String(row.ci_buying_behavior || '');
  const space = String(row.ci_space_function || '');
  const prod = String(row.ci_product_review || '');

  const hasContent = Boolean(wWhy || wHow || demo || occ || buy || space || prod);
  const fullOps = `${wWhy}\n${wHow}\n${wWhat}\n${wWhere}`.toLowerCase();
  const fullCi = `${demo}\n${occ}\n${buy}\n${space}\n${prod}\n${wWhere}`.toLowerCase();

  // Friction tags
  const frictions = new Set(parseTagsJson(row.friction_tags_json));
  if (/cbm|cmb|2 đợt|không thể giao cùng lúc|chia thành/i.test(fullOps)) frictions.add('cbm_vehicle_mismatch');
  if (/cầu thang|nhỏ hẹp|dốc|thang máy không|khiêng bộ|4 người/i.test(fullOps + ' ' + space.toLowerCase())) frictions.add('narrow_stairs_heavy');
  if (/từ chối nhận đơn|trễ 2 tiếng|đợi tài xế|kẹt xe|chờ đợi/i.test(fullOps)) frictions.add('driver_wait_traffic');
  if (/đăng ký.*tòa nhà|thang hàng|khóa trưa/i.test(fullOps)) frictions.add('building_permit_missing');
  if (/khoan|xe kéo|kềm|tua vít|đồ nghề/i.test(fullOps)) frictions.add('tools_power_shortage');
  if (/không có ở nhà|gửi.*sảnh|sau giờ hành chính|ngoài giờ làm việc/i.test(fullOps)) frictions.add('customer_absent_offhours');
  if (/sai màu|đổi trả|vết dơ/i.test(fullOps + ' ' + buy.toLowerCase())) frictions.add('wrong_color_defect');
  if (/dư thừa đội ngũ|1 nhân công/i.test(fullOps)) frictions.add('overstaffed_easy_install');

  // Outcome
  let outcome = String(row.journey_outcome || '').trim();
  if (!outcome) {
    if (!hasContent) outcome = 'pending';
    else if (/sai màu|đổi trả|từ chối nhận đơn|trễ 2 tiếng|không khoan được|chưa đăng ký|mất kiên nhẫn/i.test(fullOps)) outcome = 'incident';
    else if (frictions.size > 0 || /vất vả|chờ|lâu|vết dơ|yếu/i.test(fullOps)) outcome = 'minor_friction';
    else outcome = 'smooth';
  }

  // Acquisition channel
  let channel = String(row.acquisition_channel || '').trim();
  if (!channel && hasContent) {
    if (/instagram|meta|facebook|zalo oa/i.test(fullCi)) {
      channel = /zalo oa/i.test(fullCi) ? 'Zalo OA' : 'Instagram / Meta';
    } else if (/giới thiệu|người quen|bạn của|bác hama/i.test(fullCi)) {
      channel = 'Giới thiệu (Referral)';
    } else if (/vãng lai|ghé cửa hàng|xem cả 3 cửa hàng/i.test(fullCi)) {
      channel = 'Vãng lai Store';
    } else if (/airbnb|tiệm tóc|therapist|văn phòng|kinh doanh online/i.test(fullCi)) {
      channel = 'B2B / Thương mại';
    } else {
      channel = 'Chưa rõ';
    }
  }

  // Housing type
  let housing = String(row.housing_type || '').trim();
  if (!housing && hasContent) {
    if (/therapist|văn phòng|tiệm tóc|airbnb|nhóm 3 người/i.test(fullCi)) housing = 'Văn phòng / Tiệm / Airbnb';
    else if (/the peak|midtown|empire city|tilia|galleria|vinhomes|sunwah|palm heights|sky 89|lumiere|chung cư cao cấp|lux garden|saigon pearl|galaxy 9|privia/i.test(fullCi)) housing = 'Chung cư cao cấp';
    else if (/chung cư|căn hộ/i.test(fullCi)) housing = 'Chung cư / Căn hộ';
    else if (/nhà phố|nhà riêng/i.test(fullCi)) housing = 'Nhà phố';
    else housing = 'Chưa rõ';
  }

  // Customer segment
  let segment = String(row.customer_segment || '').trim();
  if (!segment && hasContent) {
    if (/airbnb|tiệm tóc|therapist|chủ công ty|director|sân pickleball|kinh doanh/i.test(fullCi)) segment = 'Chủ kinh doanh / B2B';
    else if (/hàn quốc|người nhật|việt kiều/i.test(fullCi)) segment = 'Khách nước ngoài / Việt kiều';
    else if (/vợ chồng|bé gái|em bé|đứa con|mẹ già|gia đình/i.test(fullCi)) segment = 'Gia đình';
    else if (/độc thân|một mình|lgbt|ca sĩ|kol|freelancer|designer/i.test(fullCi)) segment = 'Độc thân / Sáng tạo / KOL';
    else segment = 'Chưa rõ';
  }

  // Decision driver
  let driver = String(row.decision_driver || '').trim();
  if (!driver && hasContent) {
    if (/muji|nitori|moho/i.test(fullCi)) driver = 'So sánh Nitori / Muji / Moho';
    else if (/màu sắc|tone màu|hài hoà|hài hòa|tối giản|kiểu nhật|thẩm mỹ/i.test(fullCi)) driver = 'Thiết kế & Màu sắc đồng bộ';
    else if (/chất liệu|độ bền|gỗ tự nhiên|chắc chắn/i.test(fullCi)) driver = 'Chất liệu & Độ bền';
    else if (/kệ lưu trữ|kệ ở bên dưới|gọn/i.test(fullCi)) driver = 'Công năng & Lưu trữ';
    else if (/giảm giá|khuyến mãi|đặt cọc/i.test(fullCi)) driver = 'Giá & Khuyến mãi';
    else driver = 'Chưa rõ';
  }

  // Followup status
  let followup = String(row.sales_followup_status || '').trim();
  let followupNote = String(row.sales_followup_note || '').trim();
  if (!followup) {
    if (!hasContent) {
      followup = 'pending';
      followupNote = followupNote || 'Đơn chưa có dữ liệu 5W+1H & Customer Insight — chờ Sales/KTV bổ sung.';
    } else if (/nhờ.*sale|cần ghi nhận|hỏi thêm|chưa giao tiếp|không giao tiếp|nhờ sales/i.test(`${buy} ${prod} ${wWhy}`.toLowerCase())) {
      followup = 'pending';
      if (!followupNote) {
        if (/khoan tường.*chưa khoan/i.test(wWhy.toLowerCase())) followupNote = 'Hẹn lịch quay lại khoan tường cho khách ngoài giờ.';
        else if (/phích cắm|cường độ sáng/i.test(prod.toLowerCase())) followupNote = 'Hỗ trợ tư vấn phích cắm/đổi bóng cho Đèn Lumia.';
        else if (/sai màu/i.test(wWhy.toLowerCase())) followupNote = 'Theo dõi xử lý đơn đổi trả sai màu sofa tại Ima Hair.';
        else followupNote = 'Sales liên hệ thêm để ghi nhận phản hồi sản phẩm & chăm sóc sau bán.';
      }
    } else {
      followup = 'none';
    }
  }

  // Sentiment & Upsell
  let sentiment = Number(row.sentiment_score);
  if (!Number.isFinite(sentiment) || sentiment < 1 || sentiment > 5) {
    if (!hasContent) sentiment = 0;
    else if (/sai màu|đổi trả/i.test(fullOps)) sentiment = 3;
    else if (/mất kiên nhẫn|chưa khoan được/i.test(fullOps)) sentiment = 4;
    else sentiment = 5;
  }

  let upsell = String(row.upsell_potential || '').trim();
  if (!upsell && hasContent) {
    if (/quay lại mua thêm|trung thành|thứ 2|2 căn hộ|tiệm tóc|chi nhánh mới|airbnb|nhiều lần/i.test(fullCi)) {
      upsell = 'High';
    } else if (/b2b|thi công|dọn về nhà mới|mới thuê|therapist|kol/i.test(fullCi)) {
      upsell = 'Medium';
    } else {
      upsell = 'Normal';
    }
  }

  return {
    journey_outcome: outcome,
    friction_tags_json: JSON.stringify(Array.from(frictions)),
    acquisition_channel: channel,
    housing_type: housing,
    customer_segment: segment,
    decision_driver: driver,
    sentiment_score: sentiment,
    upsell_potential: upsell,
    sales_followup_status: followup,
    sales_followup_note: followupNote,
  };
}

export function parseInsightCsvRows(csvText) {
  const rows = parseFullCsvText(csvText);
  if (!rows.length) return [];

  // Detect CSV structure: User's 11-column sheet (header row starts with Barcode) OR flat export
  const hdrIdx = rows.findIndex(r =>
    r.some(c => /^barcode$|^invoice_no$/i.test(String(c || '').trim()))
  );
  const startIdx = hdrIdx >= 0 ? hdrIdx + 1 : 0;
  const hdrRow = hdrIdx >= 0 ? rows[hdrIdx].map(c => String(c || '').trim().toLowerCase()) : [];
  const isFlatExport = hdrRow.includes('invoice_no') && hdrRow.includes('w_who');

  const out = [];
  for (let i = startIdx; i < rows.length; i++) {
    const r = rows[i];
    if (!r || !r.length) continue;
    const rawBarcode = String(r[0] || '').trim();
    if (!rawBarcode || /^1\.\s*who|^các bên liên quan/i.test(rawBarcode) || /^1\.\s*who/i.test(String(r[1] || ''))) continue;
    const invoiceNo = normalizeInvoiceBarcode(rawBarcode);
    if (!/^\d{6,}$/.test(invoiceNo)) continue;

    if (isFlatExport) {
      const getCol = k => {
        const idx = hdrRow.indexOf(k);
        return idx >= 0 ? String(r[idx] || '').trim() : '';
      };
      const base = {
        invoice_no: invoiceNo,
        journey_date: getCol('journey_date'),
        w_who: getCol('w_who'),
        w_what: getCol('w_what'),
        w_where: getCol('w_where'),
        w_why: getCol('w_why'),
        w_how: getCol('w_how'),
        ci_demographics: getCol('ci_demographics'),
        ci_occupation: getCol('ci_occupation'),
        ci_buying_behavior: getCol('ci_buying_behavior'),
        ci_space_function: getCol('ci_space_function'),
        ci_product_review: getCol('ci_product_review'),
        journey_outcome: getCol('journey_outcome'),
        friction_tags_json: getCol('friction_tags_json') || '[]',
        acquisition_channel: getCol('acquisition_channel'),
        housing_type: getCol('housing_type'),
        customer_segment: getCol('customer_segment'),
        decision_driver: getCol('decision_driver'),
        sentiment_score: Number(getCol('sentiment_score')) || 0,
        upsell_potential: getCol('upsell_potential'),
        sales_followup_status: getCol('sales_followup_status'),
        sales_followup_note: getCol('sales_followup_note'),
        source: 'csv',
      };
      out.push({ ...base, ...inferInsightSignals(base) });
    } else {
      const base = {
        invoice_no: invoiceNo,
        journey_date: '',
        w_who: String(r[1] || '').trim(),
        w_what: String(r[2] || '').trim(),
        w_where: String(r[3] || '').trim(),
        w_why: String(r[4] || '').trim(),
        w_how: String(r[5] || '').trim(),
        ci_demographics: String(r[6] || '').trim(),
        ci_occupation: String(r[7] || '').trim(),
        ci_buying_behavior: String(r[8] || '').trim(),
        ci_space_function: String(r[9] || '').trim(),
        ci_product_review: String(r[10] || '').trim(),
        source: 'csv',
      };
      out.push({ ...base, ...inferInsightSignals(base) });
    }
  }
  return out;
}

export async function upsertCustomerInsight(invoiceNoRaw, body, actorName = '', defaultSource = 'manual') {
  const invoiceNo = normalizeInvoiceBarcode(invoiceNoRaw || body?.invoice_no);
  if (!invoiceNo) {
    throw Object.assign(new Error('Thiếu mã Hóa đơn / Barcode đơn hàng.'), { statusCode: 400 });
  }
  const existing = await dbGet(`SELECT * FROM customer_insights WHERE invoice_no = ?`, [invoiceNo]);
  const [ordRow, posRow] = await Promise.all([
    dbGet(`SELECT id, delivery_date, order_date, customer_name, customer_phone, address, carrier, ktv1_name, ktv2_name FROM orders WHERE invoice_no = ?`, [invoiceNo]),
    dbGet(`SELECT slip_no, sales_day, net_sales_excl_tax, gross_sales_incl_tax, items_summary FROM pos_slips WHERE slip_no = ?`, [invoiceNo]),
  ]);

  const merged = {
    journey_date: String(body.journey_date ?? existing?.journey_date ?? ordRow?.delivery_date ?? posRow?.sales_day ?? '').trim(),
    w_who: String(body.w_who ?? existing?.w_who ?? '').trim(),
    w_what: String(body.w_what ?? existing?.w_what ?? '').trim(),
    w_where: String(body.w_where ?? existing?.w_where ?? ordRow?.address ?? '').trim(),
    w_why: String(body.w_why ?? existing?.w_why ?? '').trim(),
    w_how: String(body.w_how ?? existing?.w_how ?? '').trim(),
    ci_demographics: String(body.ci_demographics ?? existing?.ci_demographics ?? '').trim(),
    ci_occupation: String(body.ci_occupation ?? existing?.ci_occupation ?? '').trim(),
    ci_buying_behavior: String(body.ci_buying_behavior ?? existing?.ci_buying_behavior ?? '').trim(),
    ci_space_function: String(body.ci_space_function ?? existing?.ci_space_function ?? '').trim(),
    ci_product_review: String(body.ci_product_review ?? existing?.ci_product_review ?? '').trim(),
    journey_outcome: body.journey_outcome ?? existing?.journey_outcome ?? '',
    friction_tags_json: Array.isArray(body.friction_tags)
      ? JSON.stringify(body.friction_tags)
      : (body.friction_tags_json ?? existing?.friction_tags_json ?? '[]'),
    acquisition_channel: body.acquisition_channel ?? existing?.acquisition_channel ?? '',
    housing_type: body.housing_type ?? existing?.housing_type ?? '',
    customer_segment: body.customer_segment ?? existing?.customer_segment ?? '',
    decision_driver: body.decision_driver ?? existing?.decision_driver ?? '',
    sentiment_score: body.sentiment_score ?? existing?.sentiment_score ?? 0,
    upsell_potential: body.upsell_potential ?? existing?.upsell_potential ?? '',
    sales_followup_status: body.sales_followup_status ?? existing?.sales_followup_status ?? '',
    sales_followup_note: body.sales_followup_note ?? existing?.sales_followup_note ?? '',
    customer_gender: String(body.customer_gender ?? existing?.customer_gender ?? '').trim(),
    customer_age_group: String(body.customer_age_group ?? existing?.customer_age_group ?? '').trim(),
    customer_nationality: String(body.customer_nationality ?? existing?.customer_nationality ?? '').trim(),
    purchase_frequency: String(body.purchase_frequency ?? existing?.purchase_frequency ?? '').trim(),
    budget_tier: String(body.budget_tier ?? existing?.budget_tier ?? '').trim(),
    interior_style: String(body.interior_style ?? existing?.interior_style ?? '').trim(),
    competitor_considered: String(body.competitor_considered ?? existing?.competitor_considered ?? '').trim(),
    post_purchase_feedback_json:
      body.post_purchase_feedback && typeof body.post_purchase_feedback === 'object'
        ? JSON.stringify(body.post_purchase_feedback)
        : String(body.post_purchase_feedback_json ?? existing?.post_purchase_feedback_json ?? ''),
    recorded_by: String(body.recorded_by || actorName || existing?.recorded_by || '').trim(),
    source: String(body.source || existing?.source || defaultSource || 'manual').trim(),
  };
  const signals = inferInsightSignals(merged);
  const finalRow = { invoice_no: invoiceNo, ...merged, ...signals };

  const sql = `
    INSERT INTO customer_insights (invoice_no, ${CI_FIELDS.join(',')}, updated_at)
    VALUES (?, ${CI_FIELDS.map(() => '?').join(',')}, datetime('now', '+7 hours'))
    ON CONFLICT(invoice_no) DO UPDATE SET
      ${CI_FIELDS.map(f => `${f}=excluded.${f}`).join(', ')},
      updated_at=datetime('now', '+7 hours')
  `;
  await dbRun(sql, [invoiceNo, ...CI_FIELDS.map(f => finalRow[f])]);
  clearServerCache();
  return { before: existing || null, insight: finalRow };
}

async function buildHydratedInsightsDataset() {
  const cached = getServerCache('sales:insights:dataset');
  if (cached) return cached;

  const ciRows = await dbAll(`SELECT * FROM customer_insights ORDER BY journey_date DESC, id DESC`);
  const invoices = Array.from(new Set(ciRows.map(r => r.invoice_no).filter(Boolean)));

  const orderMap = new Map();
  const posMap = new Map();
  const dtMap = new Map();
  const handoverMap = new Map();
  const orderItemsMap = new Map();

  if (invoices.length > 0) {
    const [orders, posSlips, dtRows, handovers] = await Promise.all([
      batchQueryByIds(`SELECT id, invoice_no, order_date, delivery_date, customer_name, customer_phone, address, carrier, source_warehouse, pic_sales, channel, status, require_install, ktv1_name, ktv2_name FROM orders WHERE invoice_no IN`, invoices),
      batchQueryByIds(`SELECT slip_no, sales_month, sales_day, net_sales_excl_tax, gross_sales_incl_tax, items_summary FROM pos_slips WHERE slip_no IN`, invoices),
      batchQueryByIds(`SELECT slip_no, fee_3pl, area, carrier_3pl, delivery_cust_pay, install_cust_pay FROM delivery_tracking WHERE slip_no IN`, invoices),
      batchQueryByIds(`SELECT id, doc_no, doc_type, invoice_no, handover_date, csat_rating, csat_comment, status FROM handovers WHERE invoice_no IN`, invoices),
    ]);
    handovers.sort((a, b) => Number(b.id) - Number(a.id));

    for (const o of orders) orderMap.set(o.invoice_no, o);
    for (const p of posSlips) posMap.set(p.slip_no, p);
    for (const d of dtRows) dtMap.set(d.slip_no, d);
    for (const h of handovers) {
      if (!handoverMap.has(h.invoice_no)) handoverMap.set(h.invoice_no, h);
    }

    const orderIds = orders.map(o => o.id).filter(Boolean);
    if (orderIds.length > 0) {
      const oItems = await batchQueryByIds(`SELECT order_id, barcode, product_name, qty FROM order_items WHERE order_id IN`, orderIds);
      for (const it of oItems) {
        const arr = orderItemsMap.get(it.order_id) || [];
        arr.push(it);
        orderItemsMap.set(it.order_id, arr);
      }
    }
  }

  const enriched = ciRows.map(r => {
    const ord = orderMap.get(r.invoice_no);
    const pos = posMap.get(r.invoice_no);
    const dt = dtMap.get(r.invoice_no);
    const ho = handoverMap.get(r.invoice_no);
    const items = ord ? (orderItemsMap.get(ord.id) || []) : [];
    const frictionTags = parseTagsJson(r.friction_tags_json);
    let postPurchaseFeedback = {};
    try {
      const parsed = JSON.parse(r.post_purchase_feedback_json || '{}');
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) postPurchaseFeedback = parsed;
    } catch { postPurchaseFeedback = {}; }
    const hasContent = Boolean(
      r.w_why || r.w_how || r.ci_demographics || r.ci_occupation || r.ci_buying_behavior || r.ci_space_function || r.ci_product_review || Object.keys(postPurchaseFeedback).length > 0
    );
    const effectiveDate = r.journey_date || ord?.delivery_date || ho?.handover_date || pos?.sales_day || '';
    const salesMonth = effectiveDate ? effectiveDate.slice(0, 7) : (pos?.sales_month || '');
    return {
      ...r,
      journey_date: effectiveDate,
      sales_month: salesMonth,
      has_content: hasContent,
      friction_tags: frictionTags,
      post_purchase_feedback: postPurchaseFeedback,
      customer_name: ord?.customer_name || '',
      customer_phone: ord?.customer_phone || '',
      order_address: ord?.address || r.w_where || '',
      carrier: ord?.carrier || dt?.carrier_3pl || '',
      source_warehouse: ord?.source_warehouse || '',
      order_status: ord?.status || '',
      order_id: ord?.id || null,
      handover_doc_no: ho?.doc_no || '',
      csat_rating: ho?.csat_rating || 0,
      net_sales_vnd: Number(pos?.net_sales_excl_tax || 0),
      gross_sales_vnd: Number(pos?.gross_sales_incl_tax || 0),
      fee_3pl_vnd: Number(dt?.fee_3pl || 0),
      items_summary: pos?.items_summary || items.map(it => `${it.product_name} (x${it.qty})`).join(', '),
      items,
    };
  });

  // Aggregate Analytics
  const filled = enriched.filter(x => x.has_content);
  const pendingRows = enriched.filter(x => !x.has_content);
  const smoothCount = filled.filter(x => x.journey_outcome === 'smooth').length;
  const minorCount = filled.filter(x => x.journey_outcome === 'minor_friction').length;
  const incidentCount = filled.filter(x => x.journey_outcome === 'incident').length;
  const followupQueue = enriched.filter(x => x.sales_followup_status === 'pending');
  const highUpsellCount = filled.filter(x => x.upsell_potential === 'High').length;
  const totalGrossVnd = enriched.reduce((s, x) => s + x.gross_sales_vnd, 0);
  const avgSentiment = filled.length
    ? Number((filled.reduce((s, x) => s + (Number(x.sentiment_score) || 5), 0) / filled.length).toFixed(2))
    : 0;

  const countBy = (arr, fieldFn) => {
    const m = new Map();
    for (const item of arr) {
      const k = fieldFn(item) || 'Chưa rõ';
      const cur = m.get(k) || { name: k, count: 0, revenue_vnd: 0 };
      cur.count += 1;
      cur.revenue_vnd += item.gross_sales_vnd || 0;
      m.set(k, cur);
    }
    return Array.from(m.values()).sort((a, b) => b.count - a.count || b.revenue_vnd - a.revenue_vnd);
  };

  const frictionCounts = new Map();
  for (const item of filled) {
    for (const code of item.friction_tags) {
      const cur = frictionCounts.get(code) || { code, count: 0, invoices: [] };
      cur.count += 1;
      if (cur.invoices.length < 5) cur.invoices.push(item.invoice_no);
      frictionCounts.set(code, cur);
    }
  }
  const friction_pareto = FRICTION_CATALOG.map(meta => {
    const hit = frictionCounts.get(meta.code);
    return {
      ...meta,
      count: hit?.count || 0,
      sample_invoices: hit?.invoices || [],
    };
  })
    .filter(x => x.count > 0)
    .sort((a, b) => b.count - a.count);

  // Post-purchase quick feedback scorecard by team (Product / Sales / Marketing)
  const FB_TEAMS = {
    product: ['product_quality', 'design_color_match', 'value_for_money', 'packaging_guide'],
    sales: ['sales_consulting', 'sales_attitude', 'delivery_communication'],
    marketing: ['store_visual_online', 'delivery_install_exp'],
  };
  const fbTeamStats = {
    responses: 0,
    recommend_yes: 0,
    recommend_total: 0,
    product: { satisfied: 0, neutral: 0, unsatisfied: 0 },
    sales: { satisfied: 0, neutral: 0, unsatisfied: 0 },
    marketing: { satisfied: 0, neutral: 0, unsatisfied: 0 },
  };
  for (const item of enriched) {
    const fb = item.post_purchase_feedback || {};
    const keys = Object.keys(fb).filter(k => fb[k]);
    if (keys.length === 0) continue;
    fbTeamStats.responses += 1;
    if (fb.willing_to_recommend) {
      fbTeamStats.recommend_total += 1;
      if (fb.willing_to_recommend === 'yes') fbTeamStats.recommend_yes += 1;
    }
    for (const [teamKey, qKeys] of Object.entries(FB_TEAMS)) {
      for (const qk of qKeys) {
        const v = fb[qk];
        if (v === 'satisfied') fbTeamStats[teamKey].satisfied += 1;
        else if (v === 'neutral') fbTeamStats[teamKey].neutral += 1;
        else if (v === 'unsatisfied') fbTeamStats[teamKey].unsatisfied += 1;
      }
    }
  }
  const calcSatPct = (bucket) => {
    const tot = bucket.satisfied + bucket.neutral + bucket.unsatisfied;
    return tot > 0 ? Math.round((bucket.satisfied / tot) * 100) : null;
  };
  const feedback_summary = {
    responses: fbTeamStats.responses,
    recommend_pct: fbTeamStats.recommend_total > 0 ? Math.round((fbTeamStats.recommend_yes / fbTeamStats.recommend_total) * 100) : null,
    product_pct: calcSatPct(fbTeamStats.product),
    sales_pct: calcSatPct(fbTeamStats.sales),
    marketing_pct: calcSatPct(fbTeamStats.marketing),
    counts: fbTeamStats,
  };

  const payload = {
    stats: {
      total_tracked: enriched.length,
      filled_count: filled.length,
      pending_fill_count: pendingRows.length,
      coverage_pct: enriched.length ? Math.round((filled.length / enriched.length) * 100) : 0,
      smooth_count: smoothCount,
      minor_friction_count: minorCount,
      incident_count: incidentCount,
      followup_pending_count: followupQueue.length,
      high_upsell_count: highUpsellCount,
      total_gross_vnd: totalGrossVnd,
      avg_sentiment: avgSentiment,
    },
    by_channel: countBy(filled, x => x.acquisition_channel),
    by_housing: countBy(filled, x => x.housing_type),
    by_driver: countBy(filled, x => x.decision_driver),
    by_segment: countBy(filled, x => x.customer_segment),
    by_gender: countBy(filled, x => x.customer_gender),
    by_age_group: countBy(filled, x => x.customer_age_group),
    feedback_summary,
    friction_pareto,
    friction_catalog: FRICTION_CATALOG,
    items: enriched,
  };
  return setServerCache('sales:insights:dataset', payload, 45000);
}

// ─── COMMERCIAL SALES & MARGIN PERFORMANCE (WEEK / MONTH / QUARTER / YEAR) ───
salesRouter.get('/api/sales/performance', requirePerm('sales', 'view'), wrap(async (req, res) => {
  const result = await computeSalesPerformance({
    granularity: req.query.granularity,
    period: req.query.period,
    compare: req.query.compare,
    group_by: req.query.group_by,
    category: req.query.category,
    supplier: req.query.supplier,
    family: req.query.family,
    product_type: req.query.product_type,
  });
  res.json(result);
}));

salesRouter.get('/api/sales/performance/export', requirePerm('sales', 'export'), wrap(async (req, res) => {
  const result = await computeSalesPerformance({
    granularity: req.query.granularity,
    period: req.query.period,
    compare: req.query.compare,
    group_by: req.query.group_by,
    category: req.query.category,
    supplier: req.query.supplier,
    family: req.query.family,
    product_type: req.query.product_type,
  });
  const wb = XLSX.utils.book_new();
  const s1 = result.rows.map((r, i) => ({
    'STT': i + 1,
    'Mã / Nhóm': r.barcode || r.key,
    'Tên sản phẩm / Nhóm': r.name,
    'Ngành hàng': r.category,
    'Nhà cung cấp': r.supplier,
    'Phân loại BCG': r.bcg_quadrant,
    'SL Bán': r.qty,
    'SL Kỳ so sánh': r.prev_qty,
    'Tăng trưởng SL (%)': r.qty_delta_pct,
    'Tỷ trọng SL (%)': r.qty_share_pct,
    'Giá bán BQ': r.avg_price,
    'Giá bán Kỳ SS': r.prev_avg_price,
    'Biến động Giá (%)': r.price_delta_pct,
    'Chi phí (COGS)': r.cost,
    'Tỷ trọng CP (%)': r.cost_share_pct,
    'Doanh thu': r.rev,
    'Doanh thu Kỳ SS': r.prev_rev,
    'Tăng trưởng DT (%)': r.rev_delta_pct,
    'Tỷ trọng DT (%)': r.rev_share_pct,
    'Lợi nhuận gộp': r.profit,
    'Tỷ trọng LN (%)': r.profit_share_pct,
    'LN / Doanh thu (%)': r.margin_pct,
    'Biến động Margin (pp)': r.margin_delta_pp,
    'Doanh thu / Chi phí (%)': r.rev_to_cost_pct,
    'Doanh thu / Chi phí (x)': r.rev_to_cost_x,
    'Tồn Store 3001': r.stock_3001,
    'Tồn Kho 9005': r.stock_9005,
    'Vốn tồn 3001': r.inv_cost_3001,
    'GMROI (%)': r.gmroi_pct,
  }));
  const s2 = result.trend.map(t => ({
    'Kỳ': t.label,
    'SL Bán': t.qty,
    'Giá bán BQ': t.avg_price,
    'Chi phí (COGS)': t.cost,
    'Doanh thu': t.rev,
    'Lợi nhuận gộp': t.profit,
    'LN / Doanh thu (%)': t.margin_pct,
    'Doanh thu / Chi phí (%)': t.rev_to_cost_pct,
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(s1), 'Sales_Margin_Detail');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(s2), 'Period_Trend');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  res.setHeader('Content-Disposition', `attachment; filename="Benom_Sales_Margin_${result.granularity}_${result.period}_${getVnIsoDate()}.xlsx"`);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.send(buf);
}));

salesRouter.get('/api/sales/insights', requirePerm('sales', 'view'), wrap(async (req, res) => {
  const dataset = await buildHydratedInsightsDataset();
  const q = String(req.query.q || '').trim().toLowerCase();
  const outcome = String(req.query.outcome || 'ALL').trim();
  const channel = String(req.query.channel || 'ALL').trim();
  const housing = String(req.query.housing || 'ALL').trim();
  const followup = String(req.query.followup || 'ALL').trim();
  const friction = String(req.query.friction || 'ALL').trim();
  const contentFilter = String(req.query.content || 'ALL').trim();

  const filtered = dataset.items.filter(it => {
    if (outcome !== 'ALL' && it.journey_outcome !== outcome) return false;
    if (channel !== 'ALL' && it.acquisition_channel !== channel) return false;
    if (housing !== 'ALL' && it.housing_type !== housing) return false;
    if (followup !== 'ALL' && it.sales_followup_status !== followup) return false;
    if (friction !== 'ALL' && !it.friction_tags.includes(friction)) return false;
    if (contentFilter === 'FILLED' && !it.has_content) return false;
    if (contentFilter === 'PENDING' && it.has_content) return false;
    if (!q) return true;
    return (
      it.invoice_no.toLowerCase().includes(q) ||
      it.customer_name.toLowerCase().includes(q) ||
      it.order_address.toLowerCase().includes(q) ||
      it.items_summary.toLowerCase().includes(q) ||
      it.w_why.toLowerCase().includes(q) ||
      it.w_how.toLowerCase().includes(q) ||
      it.ci_demographics.toLowerCase().includes(q) ||
      it.ci_occupation.toLowerCase().includes(q) ||
      it.ci_buying_behavior.toLowerCase().includes(q) ||
      it.ci_space_function.toLowerCase().includes(q) ||
      it.ci_product_review.toLowerCase().includes(q)
    );
  });

  res.setHeader('X-Total-Count', String(filtered.length));
  res.json({
    ...dataset,
    items: filtered,
  });
}));

// Delivered orders backlog that do NOT yet have a populated Customer Insight
salesRouter.get('/api/sales/insights/pending-orders', requirePerm('sales', 'view'), wrap(async (req, res) => {
  const q = String(req.query.q || '').trim().toLowerCase();
  const limit = Math.min(100, Math.max(10, Number(req.query.limit) || 40));
  const [recentOrders, existingInsights] = await Promise.all([
    dbAll(
      `SELECT o.id, o.invoice_no, o.delivery_date, o.order_date, o.customer_name, o.customer_phone, o.address, o.carrier, o.status, p.gross_sales_incl_tax, p.items_summary
       FROM orders o
       LEFT JOIN pos_slips p ON p.slip_no = o.invoice_no
       WHERE o.status != 'Cancelled' AND o.status != 'Merged'
       ORDER BY COALESCE(NULLIF(o.delivery_date,''), o.order_date) DESC, o.id DESC
       LIMIT 250`
    ),
    dbAll(`SELECT invoice_no, w_why, ci_demographics, ci_product_review FROM customer_insights`),
  ]);

  const filledSet = new Set(
    existingInsights
      .filter(c => c.w_why || c.ci_demographics || c.ci_product_review)
      .map(c => c.invoice_no)
  );
  const trackedSet = new Set(existingInsights.map(c => c.invoice_no));

  const out = recentOrders
    .filter(o => !filledSet.has(o.invoice_no))
    .filter(o => {
      if (!q) return true;
      return (
        String(o.invoice_no || '').toLowerCase().includes(q) ||
        String(o.customer_name || '').toLowerCase().includes(q) ||
        String(o.address || '').toLowerCase().includes(q) ||
        String(o.items_summary || '').toLowerCase().includes(q)
      );
    })
    .slice(0, limit)
    .map(o => ({
      ...o,
      in_ci_backlog: trackedSet.has(o.invoice_no),
    }));

  res.json(out);
}));

// Static export BEFORE dynamic routes (CS-005)
salesRouter.get('/api/sales/insights/export', requirePerm('sales', 'export'), wrap(async (_req, res) => {
  const dataset = await buildHydratedInsightsDataset();
  const wb = XLSX.utils.book_new();

  const sheet1 = dataset.items.map((x, idx) => ({
    'STT': idx + 1,
    'Số Hóa Đơn (Barcode)': x.invoice_no,
    'Ngày giao': x.journey_date,
    'Khách hàng': x.customer_name,
    'Giá trị đơn (VAT)': x.gross_sales_vnd,
    'Sản phẩm': x.items_summary,
    'Trạng thái hành trình': x.journey_outcome,
    'Kênh mua': x.acquisition_channel,
    'Loại không gian': x.housing_type,
    'Phân khúc KH': x.customer_segment,
    'Yếu tố chốt đơn': x.decision_driver,
    'Điểm hài lòng (1-5)': x.sentiment_score,
    'Tiềm năng Upsell': x.upsell_potential,
    'Tags Trở ngại 5W': x.friction_tags.map(c => FRICTION_MAP.get(c)?.labelVi || c).join('; '),
    'Who (Các bên)': x.w_who,
    'What (Quy trình)': x.w_what,
    'Where (Điểm chạm/Địa chỉ)': x.w_where,
    'Why (Vấn đề & Tâm lý KH)': x.w_why,
    'How (Giải pháp tối ưu)': x.w_how,
    'Nhân khẩu học & Gia đình': x.ci_demographics,
    'Công việc & Ngành nghề': x.ci_occupation,
    'Hành vi mua sắm': x.ci_buying_behavior,
    'Trải nghiệm Không gian & Công năng': x.ci_space_function,
    'Đánh giá Sản phẩm': x.ci_product_review,
    'Sales Follow-up': x.sales_followup_status,
    'Ghi chú Follow-up': x.sales_followup_note,
  }));

  const sheet2 = dataset.friction_pareto.map((f, idx) => ({
    'STT': idx + 1,
    'Mã Tag': f.code,
    'Trở ngại Vận hành (5W)': f.labelVi,
    'Số đơn gặp phải': f.count,
    'Đơn mẫu': f.sample_invoices.join(', '),
    'Giải pháp chuẩn hóa đề xuất': f.fixVi,
  }));

  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(sheet1), 'Customer_Insight_5W1H');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(sheet2), 'Friction_Analytics');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  res.setHeader('Content-Disposition', `attachment; filename="Benom_Sales_Customer_Insight_${getVnIsoDate()}.xlsx"`);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.send(buf);
}));

// ─── CUSTOMER, ORDERS, REVENUE & PAYMENT OVERVIEW (WEEK / MONTH / QUARTER / YEAR) ───
salesRouter.get('/api/sales/overview', requirePerm('sales', 'view'), wrap(async (req, res) => {
  const result = await computeSalesOverview({
    store: req.query.store,
    granularity: req.query.granularity,
    period: req.query.period,
    compare: req.query.compare,
  });
  res.json(result);
}));

salesRouter.get('/api/sales/overview/slips', requirePerm('sales', 'view'), wrap(async (req, res) => {
  const result = await queryOverviewSlips({
    store: req.query.store,
    granularity: req.query.granularity,
    period: req.query.period,
    filter_type: req.query.filter_type,
    filter_value: req.query.filter_value,
    limit: req.query.limit,
    offset: req.query.offset,
  });
  res.json(result);
}));

salesRouter.get('/api/sales/overview/export', requirePerm('sales', 'export'), wrap(async (req, res) => {
  const result = await computeSalesOverview({
    store: req.query.store,
    granularity: req.query.granularity,
    period: req.query.period,
    compare: req.query.compare,
  });
  const wb = XLSX.utils.book_new();
  const k = result.kpis || {};
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet([{
    'Kỳ báo cáo': result.period,
    'Chu kỳ': result.granularity,
    'Kỳ so sánh': result.compare_period || '—',
    'Khách hàng (Bill bán)': k.customers || 0,
    'Tổng SL items (net)': k.net_items || 0,
    'Doanh thu (incl. tax)': k.net_sales_incl || 0,
    'AOV (DT/đơn)': k.aov || 0,
    'ARPC (DT/khách)': k.arpc || 0,
    'UPT (SP/khách)': k.upt || 0,
    'Bill trả hàng': k.return_slips || 0,
    'Bill hủy (Delete)': k.delete_slips || 0,
    'Tỷ lệ hủy (%)': k.delete_rate_slip_pct || 0,
  }]), 'KPI_Summary');

  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(result.payments.map(p => ({
    'Phương thức': p.labelVi,
    'Doanh thu': p.amount,
    'Tỷ trọng DT (%)': p.share_pct,
    'Số bill': p.slips,
    'Tỷ trọng bill (%)': p.slips_share_pct,
    'TB/bill': p.avg_ticket,
  }))), 'Payment_Methods');

  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(result.revenue_tiers.map(t => ({
    'Phân khúc hóa đơn': t.labelVi,
    'Số khách hàng': t.customers,
    'Tỷ trọng KH (%)': t.customer_share_pct,
    'Doanh thu': t.revenue,
    'Tỷ trọng DT (%)': t.revenue_share_pct,
    'TB SP/khách': t.avg_items,
    'AOV': t.aov,
  }))), 'Revenue_Tiers');

  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(result.categories.map(c => ({
    'Ngành hàng (Layer 1)': c.layer1,
    'Số KH': c.customer,
    'Tỷ trọng KH (%)': c.customer_share_pct,
    'SL bán': c.qty,
    'Doanh thu (incl)': c.net_incl,
    'Tỷ trọng DT (%)': c.revenue_share_pct,
    'Doanh thu (excl)': c.net_excl,
    'Chiết khấu': c.discount,
    'Tỷ lệ CK (%)': c.discount_rate_pct,
    'AOV': c.aov,
    'UPT': c.upt,
  }))), 'Layer1_Categories');

  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(result.staff.map(s => ({
    'Nhân viên': s.name,
    'Bill bán': s.sales_slips,
    'Tỷ trọng bill (%)': s.slips_share_pct,
    'Items': s.items,
    'Doanh thu': s.revenue,
    'Tỷ trọng DT (%)': s.revenue_share_pct,
    'AOV': s.aov,
    'UPT': s.upt,
    'Bill hủy': s.delete_slips,
    'Tỷ lệ hủy (%)': s.delete_rate_pct,
  }))), 'Staff_Productivity');

  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(result.monthly_reconciliation.map(m => ({
    'Tháng': m.month,
    'POS Slips (Sales)': m.pos_slips,
    'POS Items': m.pos_items,
    'POS Doanh thu (incl)': m.pos_incl,
    'POS AOV': m.pos_aov,
    'POS UPT': m.pos_upt,
    'Layer1 KH (cộng dồn)': m.l1_category_cust,
    'Layer1 Items': m.l1_qty,
    'Layer1 DT (excl)': m.l1_excl,
    'Layer1 DT (incl)': m.l1_incl,
    'Chênh lệch (incl)': m.diff_incl,
  }))), 'Monthly_Reconcile');

  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  res.setHeader('Content-Disposition', `attachment; filename="Benom_Sales_Overview_${result.granularity}_${result.period || getVnIsoDate()}.xlsx"`);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.send(buf);
}));

// ─── UPLOAD POS TRANSACTION HEADER CSV (transaction_*.csv) ───
salesRouter.post('/api/sales/import-transactions', requirePerm('sales', 'export'), upload.single('file'), wrap(async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Chưa chọn file CSV transaction (POS Header).' });
  const rawText = req.file.buffer.toString('utf8').replace(/^\uFEFF/, '');
  const grid = parseFullCsvText(rawText);
  if (grid.length < 2) return res.status(400).json({ error: 'File CSV transaction trống.' });

  const hdrIdx = grid.findIndex(r => {
    const joined = r.map(x => String(x || '').trim().toLowerCase()).join('|');
    return joined.includes('trading datetime') && joined.includes('slip no.');
  });
  if (hdrIdx < 0) {
    return res.status(400).json({
      error: 'File không đúng chuẩn transaction CSV (thiếu cột Trading DateTime / Slip No.). Nếu là file chi tiết SKU hãy dùng nút Nạp transaction_detail CSV.',
    });
  }

  const hdr = grid[hdrIdx].map(c => String(c || '').trim().toLowerCase());
  const col = (name) => hdr.findIndex(h => h === name || h.includes(name));
  const iDt = col('trading datetime');
  const iDay = col('sales day');
  const iStore = col('store');
  const iPos = col('pos');
  const iSlip = col('slip no.');
  const iDiv = col('slip div');
  const iItem = col('item');
  const iNet = col('net sales(tax incl.)') >= 0 ? col('net sales(tax incl.)') : col('net sales');
  const iDisc = col('-disc on total');
  const iDiscPct = col('%disc on total');
  const iStaff = col('sales staff');
  const iApprover = col('approver');
  const iRVoid = col('reason for tran void');
  const iRDisc = col('reason for subtotal discount');
  const iRHold = col('reason for hold');
  const iRRet = col('reason for return');
  const iRDel = col('reason for delete slip');
  const iRound = col('rounding adjust');
  const iAdj = col('adjusted total');
  const iCash = col('cash');
  const iCredit = col('credit');
  const iRecv = col('receivable');
  const iVnpay = col('vnpay');
  const iBank = col('bank');
  const iMomo = col('momo');
  const iChangeV = col('change for voucher');
  const iExcessV = col('excess for voucher');
  const iEc = col('ec/btob order no.');

  const num = (v) => {
    const n = Number(String(v ?? '').replace(/,/g, '').trim());
    return Number.isFinite(n) ? n : 0;
  };
  const val = (row, idx) => (idx >= 0 ? String(row[idx] ?? '').trim() : '');

  const parsedMap = new Map();
  const months = new Set();
  for (let i = hdrIdx + 1; i < grid.length; i++) {
    const r = grid[i];
    const slipNo = val(r, iSlip);
    const salesDayRaw = val(r, iDay);
    if (!slipNo || !salesDayRaw) continue;
    const dm = salesDayRaw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    const isoDate = dm
      ? `${dm[3]}-${dm[2].padStart(2, '0')}-${dm[1].padStart(2, '0')}`
      : (/^\d{4}-\d{2}-\d{2}/.test(salesDayRaw) ? salesDayRaw.slice(0, 10) : '');
    if (!isoDate) continue;
    const ym = isoDate.slice(0, 7);
    months.add(ym);

    const dtRaw = val(r, iDt);
    const timeMatch = dtRaw.match(/(\d{1,2}):(\d{2})/);
    const hh = timeMatch ? Number(timeMatch[1]) : 0;
    const mm = timeMatch ? timeMatch[2] : '00';
    const tradingDt = `${isoDate} ${String(hh).padStart(2, '0')}:${mm}`;

    const slipDiv = val(r, iDiv) || 'Sales';
    const divType = slipDiv.startsWith('Offset')
      ? 'Offset'
      : (slipDiv === 'Sales' || slipDiv === 'Return' || slipDiv === 'Delete') ? slipDiv : 'Other';

    parsedMap.set(slipNo, [
      slipNo,
      val(r, iStore) || '3001',
      val(r, iPos),
      tradingDt,
      isoDate,
      ym,
      hh,
      slipDiv,
      divType,
      num(val(r, iItem)),
      num(val(r, iNet)),
      num(val(r, iDisc)),
      num(val(r, iDiscPct)),
      val(r, iStaff),
      val(r, iApprover),
      val(r, iRVoid),
      val(r, iRDisc),
      val(r, iRHold),
      val(r, iRRet),
      val(r, iRDel),
      num(val(r, iRound)),
      num(val(r, iAdj)),
      num(val(r, iCash)),
      num(val(r, iCredit)),
      num(val(r, iRecv)),
      num(val(r, iVnpay)),
      num(val(r, iBank)),
      num(val(r, iMomo)),
      num(val(r, iChangeV)),
      num(val(r, iExcessV)),
      val(r, iEc),
    ]);
  }

  const rows = [...parsedMap.values()];
  if (!rows.length) return res.status(400).json({ error: 'Không tìm thấy dòng hóa đơn hợp lệ trong file CSV transaction.' });

  const cols = [
    'slip_no', 'store_code', 'pos_terminal', 'trading_dt', 'sales_date', 'sales_month', 'hour',
    'slip_div', 'div_type', 'items', 'net_sales_incl', 'disc_on_total', 'disc_pct',
    'sales_staff', 'approver', 'reason_tran_void', 'reason_subtotal_disc', 'reason_hold', 'reason_return', 'reason_delete',
    'rounding_adjust', 'adjusted_total', 'cash', 'credit', 'receivable', 'vnpay', 'bank', 'momo',
    'change_voucher', 'excess_voucher', 'ec_order_no',
  ];
  await dbBulkWrite('pos_receipts', cols, rows, {
    conflictSuffix: `ON CONFLICT(slip_no) DO UPDATE SET ${cols.slice(1).map(c => `${c}=excluded.${c}`).join(', ')}, updated_at=datetime('now', '+7 hours')`,
  });

  clearServerCache();
  const sortedMonths = [...months].sort();
  await logAudit(
    req,
    'IMPORT_POS_TRANSACTIONS',
    'POS_TRANSACTION',
    sortedMonths.join(',') || 'CSV',
    `Nạp transaction CSV (POS Header): ${rows.length} phiếu (${sortedMonths.join(', ')})`
  );
  res.json({
    ok: true,
    total_slips: rows.length,
    months: sortedMonths,
    latest_month: sortedMonths[sortedMonths.length - 1] || '',
  });
}));

salesRouter.get('/api/sales/insights/by-invoice/:invoiceNo', requirePerm('sales', 'view'), wrap(async (req, res) => {
  const invoiceNo = normalizeInvoiceBarcode(req.params.invoiceNo);
  const [insight, ord, pos, ho] = await Promise.all([
    dbGet(`SELECT * FROM customer_insights WHERE invoice_no = ?`, [invoiceNo]),
    dbGet(`SELECT id, invoice_no, delivery_date, order_date, customer_name, customer_phone, address, carrier, status FROM orders WHERE invoice_no = ?`, [invoiceNo]),
    dbGet(`SELECT slip_no, sales_day, net_sales_excl_tax, gross_sales_incl_tax, items_summary FROM pos_slips WHERE slip_no = ?`, [invoiceNo]),
    dbGet(`SELECT doc_no, handover_date, csat_rating, csat_comment, status FROM handovers WHERE invoice_no = ? ORDER BY id DESC LIMIT 1`, [invoiceNo]),
  ]);
  res.json({
    invoice_no: invoiceNo,
    insight: insight ? { ...insight, friction_tags: parseTagsJson(insight.friction_tags_json) } : null,
    order: ord || null,
    pos_slip: pos || null,
    handover: ho || null,
  });
}));

salesRouter.post('/api/sales/insights', requirePerm('sales', 'create'), wrap(async (req, res) => {
  const actor = req.user?.full_name || req.user?.email || '';
  const { before, insight } = await upsertCustomerInsight(req.body?.invoice_no, req.body || {}, actor, 'manual');
  await logAudit(req, before ? 'UPDATE_CUSTOMER_INSIGHT' : 'CREATE_CUSTOMER_INSIGHT', 'CUSTOMER_INSIGHT', insight.invoice_no, `Cập nhật Customer Insight 5W+1H đơn ${insight.invoice_no}`, before, insight);
  res.json({ ok: true, insight });
}));

salesRouter.put('/api/sales/insights/:invoiceNo', requirePerm('sales', 'update'), wrap(async (req, res) => {
  const actor = req.user?.full_name || req.user?.email || '';
  const { before, insight } = await upsertCustomerInsight(req.params.invoiceNo, req.body || {}, actor, 'manual');
  await logAudit(req, 'UPDATE_CUSTOMER_INSIGHT', 'CUSTOMER_INSIGHT', insight.invoice_no, `Cập nhật Customer Insight 5W+1H đơn ${insight.invoice_no}`, before, insight);
  res.json({ ok: true, insight });
}));

salesRouter.delete('/api/sales/insights/:invoiceNo', requirePerm('sales', 'delete'), wrap(async (req, res) => {
  const invoiceNo = normalizeInvoiceBarcode(req.params.invoiceNo);
  const before = await dbGet(`SELECT * FROM customer_insights WHERE invoice_no = ?`, [invoiceNo]);
  if (!before) return res.status(404).json({ error: 'Không tìm thấy hồ sơ Customer Insight.' });
  await dbRun(`DELETE FROM customer_insights WHERE invoice_no = ?`, [invoiceNo]);
  clearServerCache();
  await logAudit(req, 'DELETE_CUSTOMER_INSIGHT', 'CUSTOMER_INSIGHT', invoiceNo, `Xóa hồ sơ Customer Insight đơn ${invoiceNo}`, before, null);
  res.json({ ok: true });
}));

salesRouter.post('/api/sales/insights/import-csv', requirePerm('sales', 'export'), upload.single('file'), wrap(async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Chưa chọn file CSV Customer Insight 5W+1H.' });
  const parsed = parseInsightCsvRows(req.file.buffer.toString('utf8'));
  if (!parsed.length) {
    return res.status(400).json({ error: 'Không tìm thấy dòng Hóa đơn / Barcode hợp lệ trong file CSV.' });
  }
  const actor = req.user?.full_name || req.user?.email || '';
  const invs = parsed.map(p => p.invoice_no);
  const [ordDates, posDates, existingRows] = await Promise.all([
    batchQueryByIds(`SELECT invoice_no, delivery_date, order_date, address FROM orders WHERE invoice_no IN`, invs),
    batchQueryByIds(`SELECT slip_no, sales_day FROM pos_slips WHERE slip_no IN`, invs),
    batchQueryByIds(`SELECT invoice_no FROM customer_insights WHERE invoice_no IN`, invs),
  ]);
  const ordMap = new Map(ordDates.map(o => [o.invoice_no, o]));
  const posMap = new Map(posDates.map(p => [p.slip_no, p]));
  const existingSet = new Set(existingRows.map(e => e.invoice_no));

  let inserted = 0, updated = 0;
  const rows = parsed.map(p => {
    const o = ordMap.get(p.invoice_no);
    const ps = posMap.get(p.invoice_no);
    const row = {
      ...p,
      journey_date: p.journey_date || o?.delivery_date || o?.order_date || ps?.sales_day || '',
      w_where: p.w_where || o?.address || '',
      recorded_by: actor,
    };
    if (existingSet.has(p.invoice_no)) updated++;
    else inserted++;
    return [p.invoice_no, ...CI_FIELDS.map(f => row[f] ?? '')];
  });

  await dbBulkWrite('customer_insights', ['invoice_no', ...CI_FIELDS], rows, {
    conflictSuffix: `ON CONFLICT(invoice_no) DO UPDATE SET ${CI_FIELDS.map(f => `${f}=excluded.${f}`).join(', ')}, updated_at=datetime('now', '+7 hours')`,
  });
  clearServerCache();
  await logAudit(req, 'IMPORT_CUSTOMER_INSIGHTS_CSV', 'CUSTOMER_INSIGHT', 'CSV', `Nạp CSV Customer Insight 5W+1H: thêm ${inserted}, cập nhật ${updated} đơn`);
  res.json({ ok: true, total: parsed.length, inserted, updated });
}));

// ─── STAFF / CASHIER PERFORMANCE (NET SALE EXCL. TAX, KPI TARGETS & DISCOUNTS) ───
salesRouter.get('/api/sales/staff-performance', requirePerm('sales', 'view'), wrap(async (req, res) => {
  const reqMonth = String(req.query.month || '').trim();
  const storeFilter = String(req.query.store || 'ALL').trim().toUpperCase();

  const [monthRows, kpiRows] = await Promise.all([
    dbAll(`SELECT DISTINCT sales_month FROM pos_receipts ORDER BY sales_month DESC`),
    dbAll(`SELECT sales_month, staff_name, kpi_target_excl, note, updated_by, updated_at FROM staff_sales_kpis`),
  ]);
  const availableMonths = monthRows.map(r => r.sales_month).filter(Boolean);
  const activeMonth = reqMonth === 'ALL' ? 'ALL' : (availableMonths.includes(reqMonth) ? reqMonth : (availableMonths[0] || ''));

  const clauses = [];
  const args = [];
  if (activeMonth && activeMonth !== 'ALL') {
    clauses.push('sales_month = ?');
    args.push(activeMonth);
  }
  if (storeFilter === '1001') clauses.push(`pos_terminal IN ('20', '020')`);
  else if (storeFilter === '3001') clauses.push(`COALESCE(pos_terminal, '') NOT IN ('20', '020')`);

  const receipts = await dbAll(`
    SELECT slip_no, sales_month, sales_date, pos_terminal, div_type, items,
           net_sales_incl, disc_on_total, disc_pct, sales_staff
    FROM pos_receipts
    ${clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''}
    ORDER BY sales_date DESC, slip_no DESC
  `, args);

  const kpiMap = new Map();
  for (const k of kpiRows) {
    if (activeMonth === 'ALL') {
      kpiMap.set(k.staff_name, (kpiMap.get(k.staff_name) || 0) + (Number(k.kpi_target_excl) || 0));
    } else if (k.sales_month === activeMonth) {
      kpiMap.set(k.staff_name, Number(k.kpi_target_excl) || 0);
    }
  }

  const VAT = 1.08;
  const staffMap = new Map();
  let totalRevExcl = 0;
  let totalRevIncl = 0;
  let totalDiscountExcl = 0;
  let totalSlips = 0;
  let totalKpiTarget = 0;

  for (const r of receipts) {
    const name = String(r.sales_staff || '').trim() || 'Chưa rõ NV';
    const isSale = r.div_type === 'Sales';
    const isReturn = r.div_type === 'Return';
    const isDelete = r.div_type === 'Delete';
    const revIncl = Number(r.net_sales_incl) || 0;
    const revExcl = Math.round(revIncl / VAT);
    const discIncl = Math.abs(Number(r.disc_on_total) || 0);
    const discExcl = Math.round(discIncl / VAT);

    if (!staffMap.has(name)) {
      staffMap.set(name, {
        name,
        sales_slips: 0,
        return_slips: 0,
        delete_slips: 0,
        items: 0,
        net_sales_incl: 0,
        net_sales_excl: 0,
        total_discount_incl: 0,
        total_discount_excl: 0,
        discount_slips: [],
      });
    }
    const st = staffMap.get(name);
    if (isSale) {
      st.sales_slips += 1;
      totalSlips += 1;
    }
    if (isReturn) st.return_slips += 1;
    if (isDelete) st.delete_slips += 1;
    if (isSale || isReturn) {
      st.items += Number(r.items) || 0;
      st.net_sales_incl += revIncl;
      st.net_sales_excl += revExcl;
      totalRevIncl += revIncl;
      totalRevExcl += revExcl;
      if (discIncl > 0) {
        st.total_discount_incl += discIncl;
        st.total_discount_excl += discExcl;
        totalDiscountExcl += discExcl;
        st.discount_slips.push({
          slip_no: r.slip_no,
          sales_date: r.sales_date,
          pos_terminal: r.pos_terminal,
          net_sales_excl: revExcl,
          disc_on_total_incl: Math.round(discIncl),
          disc_on_total_excl: discExcl,
          disc_pct: Number(r.disc_pct) || 0,
        });
      }
    }
  }

  const staff = Array.from(staffMap.values()).map(st => {
    const kpiTarget = Math.round(kpiMap.get(st.name) || 0);
    totalKpiTarget += kpiTarget;
    return {
      ...st,
      net_sales_incl: Math.round(st.net_sales_incl),
      net_sales_excl: Math.round(st.net_sales_excl),
      revenue_share_pct: totalRevExcl > 0 ? Number(((st.net_sales_excl / totalRevExcl) * 100).toFixed(1)) : 0,
      slips_share_pct: totalSlips > 0 ? Number(((st.sales_slips / totalSlips) * 100).toFixed(1)) : 0,
      aov_excl: st.sales_slips > 0 ? Math.round(st.net_sales_excl / st.sales_slips) : 0,
      upt: st.sales_slips > 0 ? Number((st.items / st.sales_slips).toFixed(2)) : 0,
      kpi_target_excl: kpiTarget,
      kpi_achievement_pct: kpiTarget > 0 ? Number(((st.net_sales_excl / kpiTarget) * 100).toFixed(1)) : null,
      discount_rate_pct: st.net_sales_excl > 0 ? Number(((st.total_discount_excl / st.net_sales_excl) * 100).toFixed(2)) : 0,
      discount_count: st.discount_slips.length,
    };
  }).sort((a, b) => b.net_sales_excl - a.net_sales_excl);

  res.json({
    month: activeMonth,
    store: storeFilter,
    available_months: availableMonths,
    totals: {
      staff_count: staff.length,
      sales_slips: totalSlips,
      net_sales_excl: Math.round(totalRevExcl),
      net_sales_incl: Math.round(totalRevIncl),
      total_discount_excl: Math.round(totalDiscountExcl),
      overall_discount_rate_pct: totalRevExcl > 0 ? Number(((totalDiscountExcl / totalRevExcl) * 100).toFixed(2)) : 0,
      total_kpi_target_excl: Math.round(totalKpiTarget),
      overall_kpi_pct: totalKpiTarget > 0 ? Number(((totalRevExcl / totalKpiTarget) * 100).toFixed(1)) : null,
    },
    staff,
  });
}));

// Staff drill-down: all orders + revenue breakdown by Category & Traffic/Manufacture for 1 or multiple staff
salesRouter.get('/api/sales/staff-performance/details', requirePerm('sales', 'view'), wrap(async (req, res) => {
  const reqMonth = String(req.query.month || '').trim();
  const storeFilter = String(req.query.store || 'ALL').trim().toUpperCase();
  const staffParam = String(req.query.staff || '').trim();
  const staffList = staffParam ? staffParam.split('||').map(s => s.trim()).filter(Boolean) : [];

  const clauses = [`div_type IN ('Sales', 'Return')`];
  const args = [];
  if (reqMonth && reqMonth !== 'ALL') {
    clauses.push('sales_month = ?');
    args.push(reqMonth);
  }
  if (storeFilter === '1001') clauses.push(`pos_terminal IN ('20', '020')`);
  else if (storeFilter === '3001') clauses.push(`COALESCE(pos_terminal, '') NOT IN ('20', '020')`);

  const [allReceipts, products] = await Promise.all([
    dbAll(`
      SELECT slip_no, store_code, pos_terminal, sales_month, sales_date, hour,
             div_type, items, net_sales_incl, disc_on_total, disc_pct, sales_staff
      FROM pos_receipts
      WHERE ${clauses.join(' AND ')}
      ORDER BY sales_date DESC, slip_no DESC
    `, args),
    dbAll(`SELECT barcode, name_vn, name_en, category, product_type, retail_price FROM products`),
  ]);

  const staffSet = new Set(staffList);
  const matchedReceipts = staffSet.size > 0
    ? allReceipts.filter(r => staffSet.has(String(r.sales_staff || '').trim() || 'Chưa rõ NV'))
    : allReceipts;

  const slipNos = matchedReceipts.map(r => r.slip_no);
  const [posSlips, metaRows] = slipNos.length > 0
    ? await Promise.all([
        batchQueryByIds(`SELECT slip_no, items_json, items_summary, net_sales_excl_tax FROM pos_slips WHERE slip_no IN`, slipNos),
        batchQueryByIds(`SELECT slip_no, channel, online_platform, sales_care_staff, note FROM order_meta_overrides WHERE slip_no IN`, slipNos),
      ])
    : [[], []];

  const posSlipMap = new Map(posSlips.map(p => [String(p.slip_no).trim(), p]));
  const metaMap = new Map(metaRows.map(m => [String(m.slip_no).trim(), m]));

  // Product lookup maps (barcode + normalized name prefix)
  const normKey = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const prodByBc = new Map();
  const prodByName = [];
  for (const p of products) {
    prodByBc.set(String(p.barcode || '').trim(), p);
    const nv = normKey(p.name_vn);
    const ne = normKey(p.name_en);
    if (nv) prodByName.push({ key: nv, prod: p });
    if (ne && ne !== nv) prodByName.push({ key: ne, prod: p });
  }
  const resolveProd = (bc, rawName) => {
    const cBc = String(bc || '').trim();
    if (cBc && prodByBc.has(cBc)) return prodByBc.get(cBc);
    const nk = normKey(rawName);
    if (!nk || nk.length < 4) return null;
    const hit = prodByName.find(e => e.key === nk || e.key.startsWith(nk) || nk.startsWith(e.key));
    return hit ? hit.prod : null;
  };

  const VAT = 1.08;
  const catAgg = new Map();
  const typeAgg = new Map();
  const addAgg = (map, key, revExcl, qty) => {
    const k = String(key || '').trim() || 'Chưa phân loại';
    const cur = map.get(k) || { name: k, rev_excl: 0, qty: 0 };
    cur.rev_excl += revExcl;
    cur.qty += qty;
    map.set(k, cur);
  };

  const slips = matchedReceipts.map(r => {
    const slipNo = String(r.slip_no).trim();
    const revIncl = Number(r.net_sales_incl) || 0;
    const revExcl = Math.round(revIncl / VAT);
    const discIncl = Math.abs(Number(r.disc_on_total) || 0);
    const discExcl = Math.round(discIncl / VAT);
    const ps = posSlipMap.get(slipNo);
    const meta = metaMap.get(slipNo);

    // Attribute slip revenue across its SKU items
    let parsedItems = [];
    if (ps?.items_json) {
      try {
        const arr = JSON.parse(ps.items_json);
        if (Array.isArray(arr)) parsedItems = arr;
      } catch { parsedItems = []; }
    }
    if (parsedItems.length === 0 && ps?.items_summary) {
      const parts = String(ps.items_summary).split(/(?<=\(x-?\d+(?:\.\d+)?\)),\s*/);
      for (const part of parts) {
        const m = /^(.*?)\s*\(x(-?\d+(?:\.\d+)?)\)\s*$/i.exec(part.trim());
        if (m) {
          parsedItems.push({ product_name: m[1].trim(), qty: Number(m[2]) || 1, net_sales: 0 });
        }
      }
    }

    if (parsedItems.length > 0 && revExcl !== 0) {
      const weighted = parsedItems.map(it => {
        const prod = resolveProd(it.barcode, it.product_name || it.name);
        const qty = Number(it.qty) || 1;
        const rawAmt = Number(it.net_sales ?? it.net_amt ?? it.amount ?? 0) || (Math.abs(qty) * (Number(prod?.retail_price) || 1));
        const cat = prod?.category || 'Chưa phân loại';
        const ptRaw = prod?.product_type || '';
        const ptype = ptRaw === 'Hàng sản xuất' ? 'Manufacture (benom)' : (ptRaw || 'Chưa phân loại');
        return { cat, ptype, qty, weight: Math.max(0.01, Math.abs(rawAmt)) };
      });
      const sumW = weighted.reduce((s, x) => s + x.weight, 0) || 1;
      for (const w of weighted) {
        const shareRev = (revExcl * w.weight) / sumW;
        addAgg(catAgg, w.cat, shareRev, w.qty);
        addAgg(typeAgg, w.ptype, shareRev, w.qty);
      }
    } else if (revExcl !== 0) {
      addAgg(catAgg, 'Chưa có SKU detail', revExcl, Number(r.items) || 0);
      addAgg(typeAgg, 'Chưa phân loại', revExcl, Number(r.items) || 0);
    }

    return {
      slip_no: slipNo,
      store_code: (String(r.pos_terminal || '').trim() === '20' || String(r.pos_terminal || '').trim() === '020') ? '1001' : (r.store_code || '3001'),
      pos_terminal: r.pos_terminal,
      sales_date: r.sales_date,
      hour: r.hour,
      div_type: r.div_type,
      sales_staff: String(r.sales_staff || '').trim() || 'Chưa rõ NV',
      items: Number(r.items) || 0,
      net_sales_excl: revExcl,
      net_sales_incl: Math.round(revIncl),
      disc_on_total_excl: discExcl,
      disc_pct: revExcl > 0 && discExcl > 0 ? Number(((discExcl / revExcl) * 100).toFixed(2)) : (Number(r.disc_pct) || 0),
      channel: meta?.channel || 'Offline',
      online_platform: meta?.online_platform || '',
      items_summary: ps?.items_summary || '',
    };
  });

  const finalize = (map) => {
    const arr = Array.from(map.values())
      .map(x => ({ name: x.name, rev_excl: Math.round(x.rev_excl), qty: Math.round(x.qty) }))
      .filter(x => x.rev_excl > 0)
      .sort((a, b) => b.rev_excl - a.rev_excl);
    const total = arr.reduce((s, x) => s + x.rev_excl, 0);
    return arr.map(x => ({
      ...x,
      share_pct: total > 0 ? Number(((x.rev_excl / total) * 100).toFixed(1)) : 0,
    }));
  };

  const totalRevExcl = slips.reduce((s, r) => s + r.net_sales_excl, 0);
  const totalDiscExcl = slips.reduce((s, r) => s + r.disc_on_total_excl, 0);

  res.json({
    staff: staffList,
    month: reqMonth || 'ALL',
    store: storeFilter,
    totals: {
      slips: slips.filter(s => s.div_type === 'Sales').length,
      net_sales_excl: Math.round(totalRevExcl),
      total_discount_excl: Math.round(totalDiscExcl),
      discount_rate_pct: totalRevExcl > 0 ? Number(((totalDiscExcl / totalRevExcl) * 100).toFixed(2)) : 0,
    },
    by_category: finalize(catAgg),
    by_product_type: finalize(typeAgg),
    slips,
  });
}));

salesRouter.put('/api/sales/staff-kpi', requirePerm('sales', 'update'), wrap(async (req, res) => {
  const salesMonth = String(req.body?.sales_month || '').trim();
  const staffName = String(req.body?.staff_name || '').trim();
  const kpiTarget = Math.max(0, Math.round(Number(req.body?.kpi_target_excl) || 0));
  const note = String(req.body?.note || '').trim();
  if (!salesMonth || !staffName || salesMonth === 'ALL') {
    return res.status(400).json({ error: 'Vui lòng chọn tháng cụ thể và nhân viên để cập nhật KPI.' });
  }
  await dbRun(`
    INSERT INTO staff_sales_kpis (sales_month, staff_name, kpi_target_excl, note, updated_by, updated_at)
    VALUES (?, ?, ?, ?, ?, datetime('now', '+7 hours'))
    ON CONFLICT(sales_month, staff_name) DO UPDATE SET
      kpi_target_excl = excluded.kpi_target_excl,
      note = excluded.note,
      updated_by = excluded.updated_by,
      updated_at = excluded.updated_at
  `, [salesMonth, staffName, kpiTarget, note, req.user.full_name || req.user.email]);
  clearServerCache();
  await logAudit(req, 'UPDATE_STAFF_KPI', 'STAFF_KPI', `${salesMonth}:${staffName}`, `Cập nhật KPI ${staffName} (${salesMonth}): ${kpiTarget.toLocaleString('vi-VN')} đ`);
  res.json({ ok: true, sales_month: salesMonth, staff_name: staffName, kpi_target_excl: kpiTarget });
}));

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

salesRouter.get('/api/sales/bonus', requirePerm('sales.bonus', 'view'), wrap(async (req, res) => {
  const month = String(req.query.month || '').trim();
  const payload = await computeMonthlySalesBonus(month);
  res.json(payload);
}));

salesRouter.put('/api/sales/bonus/period', requirePerm('sales.bonus', 'update'), wrap(async (req, res) => {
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

salesRouter.put('/api/sales/bonus/staff', requirePerm('sales.bonus', 'update'), wrap(async (req, res) => {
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

  const cur = await dbGet(
    'SELECT * FROM sales_bonus_staff WHERE sales_month = ? AND emp_code = ?',
    [salesMonth, empCode]
  );
  if (!cur) {
    return res.status(404).json({ error: `Không tìm thấy nhân viên ${empCode} trong kỳ ${salesMonth}.` });
  }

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
    empCode,
  ]);

  clearServerCache();
  const auditDesc = hasFinancialOrHrFields
    ? `Cập nhật ĐK/thưởng ${cur.full_name} (${salesMonth})`
    : `${nextSigned ? 'Xác nhận ký nhận' : 'Bỏ ký nhận'} thưởng ${cur.full_name} (${salesMonth})`;
  await logAudit(req, 'UPDATE_BONUS_STAFF', 'SALES_BONUS', `${salesMonth}:${empCode}`, auditDesc);
  res.json(await computeMonthlySalesBonus(salesMonth));
}));

salesRouter.post('/api/sales/bonus/lock', requirePerm('sales.bonus', 'approve'), wrap(async (req, res) => {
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

salesRouter.post('/api/sales/bonus/transparency', requirePerm('sales.bonus', 'create'), wrap(async (req, res) => {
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

salesRouter.delete('/api/sales/bonus/transparency/:id', requirePerm('sales.bonus', 'delete'), wrap(async (req, res) => {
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

salesRouter.get('/api/sales/bonus/export', requirePerm('sales.bonus', 'export'), wrap(async (req, res) => {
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
