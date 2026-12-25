import { Router } from 'express';
import * as XLSX from 'xlsx';
import { dbAll, dbBulkWrite, dbGet, dbRun } from '../db.mjs';
import { requirePerm } from '../auth.mjs';
import { getServerCache, setServerCache } from '../lib/cache.mjs';
import {
  batchQueryByIds,
  clearServerCache,
  getVnIsoDate,
  logAudit,
  parseFullCsvText,
  upload,
  wrap,
} from '../lib/helpers.mjs';

export const salesInsightRouter = Router();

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
    if (/haravan|website|web\b/i.test(fullCi)) {
      channel = 'Website Haravan';
    } else if (/zalo oa/i.test(fullCi)) {
      channel = 'Zalo OA';
    } else if (/instagram|\big\b/i.test(fullCi)) {
      channel = 'Instagram';
    } else if (/meta|facebook|\bfb\b/i.test(fullCi)) {
      channel = 'Meta';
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

export function mapInsightChannelToOrderMeta(rawChannel) {
  const ch = String(rawChannel || '').trim();
  if (!ch || ch === 'Chưa rõ') return null;
  if (/^instagram$/i.test(ch)) return { channel: 'Online', online_platform: 'Instagram' };
  if (/^(meta|meta\s*\(facebook\)|facebook)$/i.test(ch)) return { channel: 'Online', online_platform: 'Meta' };
  if (/^(website\s*haravan|haravan|website)$/i.test(ch)) return { channel: 'Online', online_platform: 'Website Haravan' };
  if (/^zalo\s*oa$/i.test(ch)) return { channel: 'Online', online_platform: 'Zalo OA' };
  if (/^(vãng lai store|giới thiệu|b2b)/i.test(ch)) return { channel: 'Offline', online_platform: '' };
  if (/^instagram\s*\/\s*meta$/i.test(ch)) return { channel: 'Online', online_platform: 'Instagram' };
  // Custom online platform name
  return { channel: 'Online', online_platform: ch };
}

export function mapOrderMetaToInsightChannel(meta) {
  if (!meta) return '';
  const ch = String(meta.channel || '').trim();
  const pf = String(meta.online_platform || '').trim();
  if (ch === 'Online') {
    if (/^instagram$/i.test(pf)) return 'Instagram';
    if (/^(meta|facebook)$/i.test(pf)) return 'Meta';
    if (/^(website\s*haravan|haravan|website)$/i.test(pf)) return 'Website Haravan';
    if (/^zalo\s*oa$/i.test(pf)) return 'Zalo OA';
    return pf || 'Website Haravan';
  }
  if (ch === 'Offline') return 'Vãng lai Store';
  return '';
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

  // 2-way sync: Customer Insight acquisition_channel -> All Transactions (order_meta_overrides)
  const mappedMeta = mapInsightChannelToOrderMeta(finalRow.acquisition_channel);
  if (mappedMeta) {
    if (mappedMeta.channel === 'Online' && mappedMeta.online_platform) {
      await dbRun(
        `INSERT OR IGNORE INTO sales_channels (name, sort_order, created_by) VALUES (?, 20, ?)`,
        [mappedMeta.online_platform, actorName || 'InsightSync']
      ).catch(() => {});
    }
    await dbRun(`
      INSERT INTO order_meta_overrides (slip_no, channel, online_platform, updated_by, updated_at)
      VALUES (?, ?, ?, ?, datetime('now', '+7 hours'))
      ON CONFLICT(slip_no) DO UPDATE SET
        channel = excluded.channel,
        online_platform = excluded.online_platform,
        updated_by = excluded.updated_by,
        updated_at = excluded.updated_at
    `, [invoiceNo, mappedMeta.channel, mappedMeta.online_platform, actorName || 'InsightSync']);
  }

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
  const metaMap = new Map();

  if (invoices.length > 0) {
    const [orders, posSlips, dtRows, handovers, metaRows] = await Promise.all([
      batchQueryByIds(`SELECT id, invoice_no, order_date, delivery_date, customer_name, customer_phone, address, carrier, source_warehouse, pic_sales, channel, status, require_install, ktv1_name, ktv2_name FROM orders WHERE invoice_no IN`, invoices),
      batchQueryByIds(`SELECT slip_no, sales_month, sales_day, net_sales_excl_tax, gross_sales_incl_tax, items_summary FROM pos_slips WHERE slip_no IN`, invoices),
      batchQueryByIds(`SELECT slip_no, fee_3pl, area, carrier_3pl, delivery_cust_pay, install_cust_pay FROM delivery_tracking WHERE slip_no IN`, invoices),
      batchQueryByIds(`SELECT id, doc_no, doc_type, invoice_no, handover_date, csat_rating, csat_comment, status FROM handovers WHERE invoice_no IN`, invoices),
      batchQueryByIds(`SELECT slip_no, channel, online_platform FROM order_meta_overrides WHERE slip_no IN`, invoices),
    ]);
    handovers.sort((a, b) => Number(b.id) - Number(a.id));

    for (const o of orders) orderMap.set(o.invoice_no, o);
    for (const p of posSlips) posMap.set(p.slip_no, p);
    for (const d of dtRows) dtMap.set(d.slip_no, d);
    for (const m of metaRows) metaMap.set(m.slip_no, m);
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
    const syncedCh = mapOrderMetaToInsightChannel(metaMap.get(r.invoice_no));
    const effectiveChannel = (!r.acquisition_channel || r.acquisition_channel === 'Chưa rõ') && syncedCh
      ? syncedCh
      : (r.acquisition_channel || 'Chưa rõ');
    return {
      ...r,
      acquisition_channel: effectiveChannel,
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


salesInsightRouter.get('/api/sales/insights', requirePerm('sales', 'view'), wrap(async (req, res) => {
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
salesInsightRouter.get('/api/sales/insights/pending-orders', requirePerm('sales', 'view'), wrap(async (req, res) => {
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
salesInsightRouter.get('/api/sales/insights/export', requirePerm('sales', 'export'), wrap(async (_req, res) => {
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


salesInsightRouter.get('/api/sales/insights/by-invoice/:invoiceNo', requirePerm('sales', 'view'), wrap(async (req, res) => {
  const invoiceNo = normalizeInvoiceBarcode(req.params.invoiceNo);
  const [insight, ord, pos, ho, meta] = await Promise.all([
    dbGet(`SELECT * FROM customer_insights WHERE invoice_no = ?`, [invoiceNo]),
    dbGet(`SELECT id, invoice_no, delivery_date, order_date, customer_name, customer_phone, address, carrier, status FROM orders WHERE invoice_no = ?`, [invoiceNo]),
    dbGet(`SELECT slip_no, sales_day, net_sales_excl_tax, gross_sales_incl_tax, items_summary FROM pos_slips WHERE slip_no = ?`, [invoiceNo]),
    dbGet(`SELECT doc_no, handover_date, csat_rating, csat_comment, status FROM handovers WHERE invoice_no = ? ORDER BY id DESC LIMIT 1`, [invoiceNo]),
    dbGet(`SELECT channel, online_platform FROM order_meta_overrides WHERE slip_no = ?`, [invoiceNo]),
  ]);
  const syncedChannel = mapOrderMetaToInsightChannel(meta);
  const hydratedInsight = insight
    ? {
        ...insight,
        acquisition_channel: (!insight.acquisition_channel || insight.acquisition_channel === 'Chưa rõ') && syncedChannel
          ? syncedChannel
          : (insight.acquisition_channel || syncedChannel || 'Chưa rõ'),
        friction_tags: parseTagsJson(insight.friction_tags_json),
      }
    : null;
  res.json({
    invoice_no: invoiceNo,
    synced_channel: syncedChannel || '',
    insight: hydratedInsight,
    order: ord || null,
    pos_slip: pos || null,
    handover: ho || null,
  });
}));

salesInsightRouter.post('/api/sales/insights', requirePerm('sales', 'create'), wrap(async (req, res) => {
  const actor = req.user?.full_name || req.user?.email || '';
  const { before, insight } = await upsertCustomerInsight(req.body?.invoice_no, req.body || {}, actor, 'manual');
  await logAudit(req, before ? 'UPDATE_CUSTOMER_INSIGHT' : 'CREATE_CUSTOMER_INSIGHT', 'CUSTOMER_INSIGHT', insight.invoice_no, `Cập nhật Customer Insight 5W+1H đơn ${insight.invoice_no}`, before, insight);
  res.json({ ok: true, insight });
}));

salesInsightRouter.put('/api/sales/insights/:invoiceNo', requirePerm('sales', 'update'), wrap(async (req, res) => {
  const actor = req.user?.full_name || req.user?.email || '';
  const { before, insight } = await upsertCustomerInsight(req.params.invoiceNo, req.body || {}, actor, 'manual');
  await logAudit(req, 'UPDATE_CUSTOMER_INSIGHT', 'CUSTOMER_INSIGHT', insight.invoice_no, `Cập nhật Customer Insight 5W+1H đơn ${insight.invoice_no}`, before, insight);
  res.json({ ok: true, insight });
}));

salesInsightRouter.delete('/api/sales/insights/:invoiceNo', requirePerm('sales', 'delete'), wrap(async (req, res) => {
  const invoiceNo = normalizeInvoiceBarcode(req.params.invoiceNo);
  const before = await dbGet(`SELECT * FROM customer_insights WHERE invoice_no = ?`, [invoiceNo]);
  if (!before) return res.status(404).json({ error: 'Không tìm thấy hồ sơ Customer Insight.' });
  await dbRun(`DELETE FROM customer_insights WHERE invoice_no = ?`, [invoiceNo]);
  clearServerCache();
  await logAudit(req, 'DELETE_CUSTOMER_INSIGHT', 'CUSTOMER_INSIGHT', invoiceNo, `Xóa hồ sơ Customer Insight đơn ${invoiceNo}`, before, null);
  res.json({ ok: true });
}));

salesInsightRouter.post('/api/sales/insights/import-csv', requirePerm('sales', 'export'), upload.single('file'), wrap(async (req, res) => {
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

