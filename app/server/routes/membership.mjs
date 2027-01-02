import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { dbAll, dbBulkWrite, dbGet, dbRun } from '../db.mjs';
import { requirePerm } from '../auth.mjs';
import { getOrComputeCache } from '../lib/cache.mjs';
import { clearServerCache, getVnIsoDate, logAudit, num, wrap } from '../lib/helpers.mjs';
import { calcNetSalesExcl, loadPosReceiptsLean, loadPosSlipNetExclMap } from '../lib/posCache.mjs';

export const membershipRouter = Router();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SEED_PATH = path.resolve(__dirname, '../seeds/membership_seed_2026.json.gz');

// ─── BENOM MEMBERSHIP 2027 TIER CONFIGURATION ───
export const TIER_CONFIG = [
  {
    code: 'Diamond',
    minPoints: 2000,
    minSpendVnd: 20000000,
    orderDiscountPct: 5,
    birthdayDiscountPct: 15,
    birthdayMaxVnd: 500000,
    homeCarePerYear: 2,
    tetGift: true,
    welcomeVoucherCode: 'BN-DIAMOND-250K',
    welcomeVoucherQty: 2,
    color: '#1E3A5F',
  },
  {
    code: 'Gold',
    minPoints: 500,
    minSpendVnd: 5000000,
    orderDiscountPct: 3,
    birthdayDiscountPct: 10,
    birthdayMaxVnd: 200000,
    homeCarePerYear: 1,
    tetGift: true,
    welcomeVoucherCode: 'BN-GOLD-100K',
    welcomeVoucherQty: 1,
    color: '#B57335',
  },
  {
    code: 'Silver',
    minPoints: 200,
    minSpendVnd: 2000000,
    orderDiscountPct: 1,
    birthdayDiscountPct: 5,
    birthdayMaxVnd: 50000,
    homeCarePerYear: 0,
    tetGift: false,
    welcomeVoucherCode: 'BN-SILVER-50K',
    welcomeVoucherQty: 1,
    color: '#64748B',
  },
  {
    code: 'Bronze',
    minPoints: 0,
    minSpendVnd: 0,
    orderDiscountPct: 0,
    birthdayDiscountPct: 0,
    birthdayMaxVnd: 0,
    homeCarePerYear: 0,
    tetGift: false,
    welcomeVoucherCode: 'BN-WELCOME-20K',
    welcomeVoucherQty: 1,
    color: '#9A6343',
  },
];

const DEFAULT_2027_VOUCHERS = [
  {
    code: 'BN-WELCOME-20K',
    name: 'Voucher Đăng ký Thành viên Bronze 20.000đ',
    name_en: 'Bronze Welcome Voucher 20,000 VND',
    voucher_type: 'TIER_GIFT',
    discount_type: 'FIXED',
    discount_value: 20000,
    max_discount_vnd: 20000,
    min_order_vnd: 300000,
    target_tier: 'Bronze',
    validity_days: 60,
    usage_limit_total: 0,
    usage_limit_per_member: 1,
    stackable_with_tier: 1,
    stackable_with_voucher: 0,
    exclude_discount_30pct: 1,
    max_total_discount_pct: 20,
    description: 'Quà đăng ký hạng Bronze: giảm 20.000đ cho đơn sau từ 300.000đ, hạn 60 ngày. Không áp dụng SP giảm ≥ 30%.',
  },
  {
    code: 'BN-SILVER-50K',
    name: 'Voucher Lên hạng Silver 50.000đ',
    name_en: 'Silver Tier-Up Voucher 50,000 VND',
    voucher_type: 'TIER_GIFT',
    discount_type: 'FIXED',
    discount_value: 50000,
    max_discount_vnd: 50000,
    min_order_vnd: 500000,
    target_tier: 'Silver',
    validity_days: 60,
    usage_limit_total: 0,
    usage_limit_per_member: 1,
    stackable_with_tier: 1,
    stackable_with_voucher: 0,
    exclude_discount_30pct: 1,
    max_total_discount_pct: 20,
    description: 'Quà đạt hạng Silver (≥ 200 điểm): giảm 50.000đ cho đơn sau từ 500.000đ, hạn 60 ngày.',
  },
  {
    code: 'BN-GOLD-100K',
    name: 'Voucher Lên hạng Gold 100.000đ',
    name_en: 'Gold Tier-Up Voucher 100,000 VND',
    voucher_type: 'TIER_GIFT',
    discount_type: 'FIXED',
    discount_value: 100000,
    max_discount_vnd: 100000,
    min_order_vnd: 1000000,
    target_tier: 'Gold',
    validity_days: 180,
    usage_limit_total: 0,
    usage_limit_per_member: 1,
    stackable_with_tier: 1,
    stackable_with_voucher: 0,
    exclude_discount_30pct: 1,
    max_total_discount_pct: 20,
    description: 'Quà đạt hạng Gold (≥ 500 điểm): giảm 100.000đ cho đơn sau từ 1.000.000đ, hạn 6 tháng.',
  },
  {
    code: 'BN-DIAMOND-250K',
    name: 'Voucher Lên hạng Diamond 250.000đ (x2)',
    name_en: 'Diamond Tier-Up Voucher 250,000 VND (x2)',
    voucher_type: 'TIER_GIFT',
    discount_type: 'FIXED',
    discount_value: 250000,
    max_discount_vnd: 250000,
    min_order_vnd: 2000000,
    target_tier: 'Diamond',
    validity_days: 180,
    usage_limit_total: 0,
    usage_limit_per_member: 2,
    stackable_with_tier: 1,
    stackable_with_voucher: 0,
    exclude_discount_30pct: 1,
    max_total_discount_pct: 20,
    description: 'Quà đạt hạng Diamond (≥ 2.000 điểm): 2 voucher 250.000đ, mỗi voucher dùng cho 1 đơn từ 2.000.000đ, hạn 6 tháng.',
  },
  {
    code: 'BN-BDAY-SILVER',
    name: 'Ưu đãi Sinh nhật Silver (-5%, tối đa 50k)',
    name_en: 'Silver Birthday Offer (-5%, max 50k)',
    voucher_type: 'BIRTHDAY',
    discount_type: 'PERCENT',
    discount_value: 5,
    max_discount_vnd: 50000,
    min_order_vnd: 0,
    target_tier: 'Silver',
    validity_days: 30,
    usage_limit_total: 0,
    usage_limit_per_member: 1,
    stackable_with_tier: 1,
    stackable_with_voucher: 0,
    exclude_discount_30pct: 1,
    max_total_discount_pct: 20,
    description: 'Áp dụng cho 1 đơn trong tháng sinh nhật hạng Silver. Không cộng với voucher khác.',
  },
  {
    code: 'BN-BDAY-GOLD',
    name: 'Ưu đãi Sinh nhật Gold (-10%, tối đa 200k)',
    name_en: 'Gold Birthday Offer (-10%, max 200k)',
    voucher_type: 'BIRTHDAY',
    discount_type: 'PERCENT',
    discount_value: 10,
    max_discount_vnd: 200000,
    min_order_vnd: 0,
    target_tier: 'Gold',
    validity_days: 30,
    usage_limit_total: 0,
    usage_limit_per_member: 1,
    stackable_with_tier: 1,
    stackable_with_voucher: 0,
    exclude_discount_30pct: 1,
    max_total_discount_pct: 20,
    description: 'Áp dụng cho 1 đơn trong tháng sinh nhật hạng Gold. Không cộng với voucher khác.',
  },
  {
    code: 'BN-BDAY-DIAMOND',
    name: 'Ưu đãi Sinh nhật Diamond (-15%, tối đa 500k)',
    name_en: 'Diamond Birthday Offer (-15%, max 500k)',
    voucher_type: 'BIRTHDAY',
    discount_type: 'PERCENT',
    discount_value: 15,
    max_discount_vnd: 500000,
    min_order_vnd: 0,
    target_tier: 'Diamond',
    validity_days: 30,
    usage_limit_total: 0,
    usage_limit_per_member: 1,
    stackable_with_tier: 1,
    stackable_with_voucher: 0,
    exclude_discount_30pct: 1,
    max_total_discount_pct: 20,
    description: 'Áp dụng cho 1 đơn trong tháng sinh nhật hạng Diamond. Không cộng với voucher khác.',
  },
];

export const DEFAULT_MEMBERSHIP_POLICY = {
  title: 'Chương trình Thành viên Benom 2027',
  subtitle: 'Áp dụng từ ngày 01/01/2027 • Mọi số tiền xét hạng đều đã gồm VAT.',
  effective_date: '2027-01-01',
  vnd_per_point: 10000,
  rolling_months: 12,
  max_total_discount_pct: 20,
  exclude_discount_pct: 30,
  tiers: [
    {
      code: 'Bronze',
      min_spend_vnd: 0,
      min_points: 0,
      order_discount_pct: 0,
      gift_voucher_text: 'Đăng ký: voucher 20.000đ cho đơn sau từ 300.000đ, hạn 60 ngày',
      birthday_text: 'Không áp dụng',
      birthday_discount_pct: 0,
      birthday_max_vnd: 0,
      home_care_text: 'Không áp dụng',
      home_care_per_year: 0,
      tet_gift_text: 'Không áp dụng',
      color: '#9A6343',
    },
    {
      code: 'Silver',
      min_spend_vnd: 2000000,
      min_points: 200,
      order_discount_pct: 1,
      gift_voucher_text: 'Đạt Silver: voucher 50.000đ cho đơn sau từ 500.000đ, hạn 60 ngày',
      birthday_text: 'Giảm 5%, tối đa 50.000đ',
      birthday_discount_pct: 5,
      birthday_max_vnd: 50000,
      home_care_text: 'Không áp dụng',
      home_care_per_year: 0,
      tet_gift_text: 'Không áp dụng',
      color: '#64748B',
    },
    {
      code: 'Gold',
      min_spend_vnd: 5000000,
      min_points: 500,
      order_discount_pct: 3,
      gift_voucher_text: 'Đạt Gold: voucher 100.000đ cho đơn sau từ 1.000.000đ, hạn 6 tháng',
      birthday_text: 'Giảm 10%, tối đa 200.000đ',
      birthday_discount_pct: 10,
      birthday_max_vnd: 200000,
      home_care_text: '1 lần/năm tại TP.HCM: siết ốc, kiểm tra gỗ, xử lý vết xước nhẹ',
      home_care_per_year: 1,
      tet_gift_text: 'Quà đặc biệt từng năm',
      color: '#B57335',
    },
    {
      code: 'Diamond',
      min_spend_vnd: 20000000,
      min_points: 2000,
      order_discount_pct: 5,
      gift_voucher_text: 'Đạt Diamond: 2 voucher 250.000đ, mỗi voucher cho một đơn sau từ 2.000.000đ, hạn 6 tháng',
      birthday_text: 'Giảm 15%, tối đa 500.000đ',
      birthday_discount_pct: 15,
      birthday_max_vnd: 500000,
      home_care_text: '2 lần/năm tại TP.HCM: siết ốc, kiểm tra gỗ, xử lý vết xước nhẹ',
      home_care_per_year: 2,
      tet_gift_text: 'Quà đặc biệt từng năm',
      color: '#1E3A5F',
    },
  ],
  notes_voucher: 'Mỗi đơn dùng một voucher, không cộng với ưu đãi sinh nhật và không áp dụng cho sản phẩm đang giảm từ 30%. Voucher không đổi thành tiền mặt.',
  notes_order_discount: 'Áp dụng từ ngày hôm sau khi khách đạt hạng, được cộng với voucher hoặc ưu đãi sinh nhật, và không áp dụng cho sản phẩm đang giảm từ 30%.',
  rules: [
    { title: 'Đăng ký', body: 'Miễn phí, bằng họ tên và số điện thoại. Mỗi số điện thoại là một tài khoản. Ngày sinh và email là tùy chọn. Đăng ký xong, khách là thành viên Bronze và được tích điểm từ đơn đăng ký.' },
    { title: 'Phạm vi', body: 'Áp dụng khi mua hàng Benom tại cửa hàng, website và mạng xã hội chính thức.' },
    { title: 'Xét hạng', body: 'Dựa trên số điểm tích được trong 12 tháng gần nhất. Bronze từ khi đăng ký, Silver từ 200 điểm, Gold từ 500 điểm, Diamond từ 2.000 điểm. Hạng mới có hiệu lực từ ngày hôm sau và kéo dài 12 tháng, sau đó xét lại theo cùng các mốc trên.' },
    { title: 'Tích điểm', body: 'Mọi hạng đều tích 1 điểm cho mỗi 10.000đ thực trả, không gồm phí giao hàng và lắp đặt, phần lẻ của mỗi đơn được làm tròn xuống. Điểm chỉ dùng để xét hạng, không dùng để trừ tiền, và hết hạn sau 12 tháng kể từ ngày tích.' },
    { title: 'Giảm giá mỗi đơn', body: 'Silver giảm 1%, Gold giảm 3%, Diamond giảm 5%, theo hạng tại thời điểm mua. Không áp dụng cho sản phẩm đang giảm từ 30%, nhưng các sản phẩm này vẫn được tích điểm.' },
    { title: 'Voucher', body: 'Voucher Bronze và Silver có hạn 60 ngày, voucher Gold và Diamond có hạn 6 tháng. Voucher không áp dụng cho sản phẩm đang giảm từ 30%.' },
    { title: 'Kết hợp ưu đãi', body: 'Mỗi đơn dùng một voucher hoặc một ưu đãi sinh nhật, cộng với mức giảm theo hạng. Tổng ưu đãi thành viên không quá 20% giá trị đơn.' },
    { title: 'Đổi trả', body: 'Khi khách trả hàng, Benom thu hồi số điểm đã tích của phần hàng trả và xét lại hạng.' },
    { title: 'Không áp dụng', body: 'Đơn doanh nghiệp, đơn bán sỉ, hàng dùng nội bộ và đơn thanh lý. Điểm và voucher không đổi thành tiền mặt, không chuyển nhượng.' },
    { title: 'Dữ liệu cá nhân', body: 'Benom dùng thông tin để quản lý hạng, điểm và chăm sóc sau bán. Tin quảng cáo chỉ gửi khi khách đồng ý riêng, và khách có thể dừng nhận hoặc yêu cầu xóa dữ liệu bất cứ lúc nào.' },
    { title: 'Thay đổi thể lệ', body: 'Benom báo trước ít nhất 30 ngày. Điểm đã tích vẫn được tính để xét hạng đến khi hết hạn.' },
  ],
};

async function loadMembershipPolicy() {
  return getOrComputeCache('membership:policy:v1', 300000, async () => {
    try {
      const row = await dbGet(`SELECT value FROM schema_meta WHERE key = 'membership_policy_2027'`);
      if (row?.value) {
        const parsed = JSON.parse(row.value);
        if (parsed && Array.isArray(parsed.tiers) && parsed.tiers.length === 4) {
          return { ...DEFAULT_MEMBERSHIP_POLICY, ...parsed };
        }
      }
    } catch { /* fallback to defaults */ }
    return DEFAULT_MEMBERSHIP_POLICY;
  });
}

let _seededChecked = false;

function normalizePhone(raw) {
  const s = String(raw || '').replace(/['"]/g, ' ').trim();
  const m = s.match(/\+?\d[\d\s.\-]{7,14}\d/);
  if (!m) return s.replace(/\D/g, '');
  let d = m[0].replace(/\D/g, '');
  if (d.startsWith('84') && d.length >= 11 && d.length <= 12) d = '0' + d.slice(2);
  if (d.length === 9 && /^[35789]/.test(d)) d = '0' + d;
  return d;
}

function addDaysIso(isoDate, days) {
  const base = isoDate && /^\d{4}-\d{2}-\d{2}$/.test(isoDate) ? isoDate : getVnIsoDate();
  const d = new Date(`${base}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + (Number(days) || 0));
  return d.toISOString().slice(0, 10);
}

const RESET_DATE_2027 = '2027-01-01';
const DIAMOND_150K_CODE = 'BN-DIAMOND-150K';
const DIAMOND_150K_EXPIRY = '2027-03-31';

const DIAMOND_150K_VOUCHER = {
  code: DIAMOND_150K_CODE,
  name: 'Voucher Tri ân Diamond 150.000đ',
  name_en: 'Diamond Appreciation Voucher 150,000 VND',
  voucher_type: 'TIER_GIFT',
  discount_type: 'FIXED',
  discount_value: 150000,
  max_discount_vnd: 150000,
  min_order_vnd: 1500000,
  target_tier: 'Diamond',
  valid_from: '2026-12-31',
  valid_to: DIAMOND_150K_EXPIRY,
  validity_days: 90,
  usage_limit_total: 13,
  usage_limit_per_member: 1,
  stackable_with_tier: 1,
  stackable_with_voucher: 0,
  exclude_discount_30pct: 0,
  max_total_discount_pct: 20,
  description: 'Voucher tri ân 13 khách hạng Diamond: trị giá 150.000đ/khách. Áp dụng cho đơn nguyên giá hoặc có sản phẩm giảm giá mà giá của sản phẩm đó từ 1.500.000đ. Hạn sử dụng đến 31/03/2027.',
};

function hasValidBirthday(birthday) {
  const s = String(birthday || '').trim();
  if (!s) return false;
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$|^(\d{2})\/(\d{2})(?:\/\d{4})?$/);
  if (!m) return false;
  const month = m[2] ? Number(m[2]) : Number(m[5]);
  const day = m[3] ? Number(m[3]) : Number(m[4]);
  return month >= 1 && month <= 12 && day >= 1 && day <= 31;
}

function classifyTier(points12m, _isInternal, policy = DEFAULT_MEMBERSHIP_POLICY) {
  // Both Customer and Internal accumulate points and classify into Bronze/Silver/Gold/Diamond.
  // Internal members are blocked ONLY from auto-issuing E-Vouchers (handled in syncMemberTierAndVouchers).
  const vndPerPt = Math.max(1000, Number(policy?.vnd_per_point) || 10000);
  const tiersDesc = [...(policy?.tiers || DEFAULT_MEMBERSHIP_POLICY.tiers)]
    .sort((a, b) => (Number(b.min_points) || 0) - (Number(a.min_points) || 0));
  const pts = Math.max(0, Math.floor(points12m));
  let cur = tiersDesc[tiersDesc.length - 1];
  let next = null;
  for (let i = 0; i < tiersDesc.length; i++) {
    if (pts >= (Number(tiersDesc[i].min_points) || 0)) {
      cur = tiersDesc[i];
      next = i > 0 ? tiersDesc[i - 1] : null;
      break;
    }
  }
  const curMin = Number(cur.min_points) || 0;
  const nextMin = next ? (Number(next.min_points) || 0) : 0;
  const pointsToNext = next ? Math.max(0, nextMin - pts) : 0;
  const spendToNext = pointsToNext * vndPerPt;
  const span = next ? Math.max(1, nextMin - curMin) : 1;
  const progressPct = next ? Math.min(99, Math.round(((pts - curMin) / span) * 100)) : 100;
  const nearUpgrade = Boolean(next && progressPct >= 70 && pointsToNext > 0);
  return {
    tier: cur.code,
    order_discount_pct: Number(cur.order_discount_pct) || 0,
    birthday_discount_pct: Number(cur.birthday_discount_pct) || 0,
    birthday_max_vnd: Number(cur.birthday_max_vnd) || 0,
    home_care_quota: Number(cur.home_care_per_year) || 0,
    next_tier: next?.code || null,
    points_to_next: pointsToNext,
    spend_to_next: spendToNext,
    progress_pct: progressPct,
    near_upgrade: nearUpgrade,
  };
}

async function ensureMembershipSeeded() {
  if (_seededChecked) return;
  const [mCount, vCount] = await Promise.all([
    dbGet('SELECT COUNT(*) as c FROM members'),
    dbGet('SELECT COUNT(*) as c FROM vouchers'),
  ]);

  if (Number(vCount?.c || 0) === 0) {
    const vCols = [
      'code', 'name', 'name_en', 'voucher_type', 'discount_type', 'discount_value',
      'max_discount_vnd', 'min_order_vnd', 'target_tier', 'validity_days',
      'usage_limit_total', 'usage_limit_per_member', 'stackable_with_tier',
      'stackable_with_voucher', 'exclude_discount_30pct', 'max_total_discount_pct',
      'active', 'description', 'created_by',
    ];
    await dbBulkWrite(
      'vouchers',
      vCols,
      DEFAULT_2027_VOUCHERS.map(v => [
        v.code, v.name, v.name_en, v.voucher_type, v.discount_type, v.discount_value,
        v.max_discount_vnd, v.min_order_vnd, v.target_tier, v.validity_days,
        v.usage_limit_total, v.usage_limit_per_member, v.stackable_with_tier,
        v.stackable_with_voucher, v.exclude_discount_30pct, v.max_total_discount_pct,
        1, v.description, 'system_seed_2027',
      ]),
      { mode: 'INSERT OR IGNORE' }
    );
  }

  if (Number(mCount?.c || 0) === 0 && fs.existsSync(SEED_PATH)) {
    const raw = JSON.parse(zlib.gunzipSync(fs.readFileSync(SEED_PATH)).toString('utf8'));
    const members = raw.members || [];
    const slips = raw.slips || [];
    if (members.length > 0) {
      await dbBulkWrite(
        'members',
        ['member_code', 'phone', 'alt_phones', 'full_name', 'address', 'area', 'source_channel', 'registered_date', 'is_excluded', 'exclusion_reason', 'tags', 'created_by'],
        members.map(m => [
          m.member_code, m.phone, m.alt_phones || '', m.full_name, m.address || '',
          m.area || 'HCM', m.source_channel || 'Store', m.registered_date || '',
          m.is_excluded ? 1 : 0, m.exclusion_reason || '', m.tags || '', 'seed_2026',
        ]),
        { mode: 'INSERT OR IGNORE' }
      );
      const inserted = await dbAll('SELECT id, phone FROM members');
      const idByPhone = new Map(inserted.map(r => [r.phone, r.id]));
      const slipRows = [];
      for (const s of slips) {
        const mid = idByPhone.get(s.phone);
        if (!mid) continue;
        slipRows.push([
          mid, s.slip_no, s.sales_date || '', s.channel || 'Store',
          Number(s.amount_incl_fallback) || 0, 0, 0,
          s.is_excluded ? 1 : 0, s.source || 'seed_2026', '',
        ]);
      }
      if (slipRows.length > 0) {
        await dbBulkWrite(
          'member_slips',
          ['member_id', 'slip_no', 'sales_date', 'channel', 'amount_incl_fallback', 'delivery_fee_incl', 'install_fee_incl', 'is_excluded', 'source', 'notes'],
          slipRows,
          { mode: 'INSERT OR IGNORE' }
        );
      }
    }
  }

  // One-time idempotent migration (2026-12-31):
  // 1) Cancel all existing unredeemed vouchers across all tiers.
  // 2) Create BN-DIAMOND-150K (150k, min 1.5M full-price or discounted item >= 1.5M, valid until 2027-03-31).
  // 3) Issue 1 BN-DIAMOND-150K voucher to each current Diamond member (13 members).
  const migKey = 'membership_v2027_diamond150k_v1';
  const migDone = await dbGet(`SELECT value FROM schema_meta WHERE key = ?`, [migKey]);
  if (!migDone) {
    // Cancel all existing unredeemed vouchers
    await dbRun(`DELETE FROM member_vouchers WHERE status != 'Redeemed'`);

    // Upsert BN-DIAMOND-150K voucher definition
    const dv = DIAMOND_150K_VOUCHER;
    await dbRun(`
      INSERT INTO vouchers (
        code, name, name_en, voucher_type, discount_type, discount_value,
        max_discount_vnd, min_order_vnd, target_tier, valid_from, valid_to, validity_days,
        usage_limit_total, usage_limit_per_member, stackable_with_tier,
        stackable_with_voucher, exclude_discount_30pct, max_total_discount_pct,
        active, description, created_by
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,?)
      ON CONFLICT(code) DO UPDATE SET
        name = excluded.name,
        name_en = excluded.name_en,
        discount_value = excluded.discount_value,
        max_discount_vnd = excluded.max_discount_vnd,
        min_order_vnd = excluded.min_order_vnd,
        valid_from = excluded.valid_from,
        valid_to = excluded.valid_to,
        validity_days = excluded.validity_days,
        usage_limit_total = excluded.usage_limit_total,
        usage_limit_per_member = excluded.usage_limit_per_member,
        exclude_discount_30pct = excluded.exclude_discount_30pct,
        active = 1,
        description = excluded.description
    `, [
      dv.code, dv.name, dv.name_en, dv.voucher_type, dv.discount_type, dv.discount_value,
      dv.max_discount_vnd, dv.min_order_vnd, dv.target_tier, dv.valid_from, dv.valid_to, dv.validity_days,
      dv.usage_limit_total, dv.usage_limit_per_member, dv.stackable_with_tier,
      dv.stackable_with_voucher, dv.exclude_discount_30pct, dv.max_total_discount_pct,
      dv.description, 'system_2026_diamond_gift',
    ]);

    const dVoucher = await dbGet('SELECT id FROM vouchers WHERE code = ?', [DIAMOND_150K_CODE]);
    if (dVoucher?.id) {
      // Compute 2026 Diamond members (rolling 12m as of 2026-12-31, >= 2,000 points, non-Internal)
      const [allMembers, allSlips, posReceipts, posSlips] = await Promise.all([
        dbAll('SELECT id, member_code, is_excluded FROM members WHERE COALESCE(is_excluded, 0) = 0 ORDER BY id ASC'),
        dbAll('SELECT member_id, slip_no, sales_date, amount_incl_fallback, delivery_fee_incl, install_fee_incl, is_excluded FROM member_slips'),
        loadPosReceiptsLean(),
        dbAll('SELECT slip_no, delivery_cust_pay, install_cust_pay FROM pos_slips'),
      ]);
      const rcptMap = new Map(posReceipts.filter(r => r.div_type === 'Sales' || r.div_type === 'Return').map(r => [String(r.slip_no).trim(), r]));
      const psMap = new Map(posSlips.map(s => [String(s.slip_no).trim(), s]));
      const win2026From = addDaysIso('2026-12-31', -365);
      const ptsByMember = new Map();
      for (const ms of allSlips) {
        const slipNo = String(ms.slip_no).trim();
        const rcpt = rcptMap.get(slipNo);
        const ps = psMap.get(slipNo);
        const salesDate = rcpt?.sales_date || ms.sales_date || '';
        if (!salesDate || salesDate < win2026From || salesDate > '2026-12-31') continue;
        const grossIncl = rcpt ? num(rcpt.net_sales_incl) : num(ms.amount_incl_fallback);
        const isB2b = rcpt && num(rcpt.receivable) > 0 && num(rcpt.receivable) >= Math.abs(grossIncl) * 0.9;
        if (ms.is_excluded || isB2b || grossIncl === 0) continue;
        const svcFee = (ps ? Math.abs(num(ps.delivery_cust_pay)) : Math.abs(num(ms.delivery_fee_incl)))
          + (ps ? Math.abs(num(ps.install_cust_pay)) : Math.abs(num(ms.install_fee_incl)));
        const pt = grossIncl > 0
          ? Math.floor(Math.max(0, grossIncl - svcFee) / 10000)
          : -Math.floor(Math.max(0, Math.abs(grossIncl) - svcFee) / 10000);
        ptsByMember.set(ms.member_id, (ptsByMember.get(ms.member_id) || 0) + pt);
      }
      const diamondMembers = allMembers.filter(m => (ptsByMember.get(m.id) || 0) >= 2000);
      const issueRows = diamondMembers.map((m, idx) => [
        m.id,
        dVoucher.id,
        DIAMOND_150K_CODE,
        `${DIAMOND_150K_CODE}-${m.member_code}-${String(idx + 1).padStart(2, '0')}`,
        'Available',
        '2026-12-31',
        DIAMOND_150K_EXPIRY,
        'DIAMOND_2026_GIFT',
        'Voucher Tri ân Diamond 150.000đ (đơn nguyên giá hoặc SP giảm giá từ 1.500.000đ, HSD 31/03/2027)',
      ]);
      if (issueRows.length > 0) {
        await dbBulkWrite(
          'member_vouchers',
          ['member_id', 'voucher_id', 'voucher_code', 'serial_code', 'status', 'issued_at', 'expires_at', 'issued_by', 'notes'],
          issueRows,
          { mode: 'INSERT OR IGNORE' }
        );
      }
    }
    await dbRun(`INSERT OR REPLACE INTO schema_meta (key, value) VALUES (?, ?)`, [migKey, getVnIsoDate()]);
  }

  // One-time idempotent audit cleanup migration (2027-01-02):
  // 1) Expire any non-Diamond-150k Available vouchers for pre-2027 members with no 2027 revenue.
  // 2) Delete accidental AUTO birthday vouchers for members without a valid birthday (e.g. BM-0272).
  // 3) Delete accidental AUTO vouchers for Internal members & unmask tx_assign slips so Internal earns points/tier.
  const auditFixKey = 'membership_v2027_audit_fix_v2';
  const auditFixDone = await dbGet(`SELECT value FROM schema_meta WHERE key = ?`, [auditFixKey]);
  if (!auditFixDone) {
    await dbRun(`UPDATE member_slips SET is_excluded = 0 WHERE source = 'tx_assign'`);
    const [availMvs, allSlips27, posReceipts27] = await Promise.all([
      dbAll(`
        SELECT mv.id, mv.member_id, mv.voucher_code, mv.issued_by, m.registered_date, m.created_at, m.birthday, m.is_excluded
        FROM member_vouchers mv
        JOIN members m ON m.id = mv.member_id
        WHERE mv.status = 'Available' AND mv.voucher_code != ?
      `, [DIAMOND_150K_CODE]),
      dbAll(`SELECT member_id, slip_no, sales_date, amount_incl_fallback, is_excluded FROM member_slips`),
      loadPosReceiptsLean(),
    ]);
    const rcpt27Map = new Map(posReceipts27.filter(r => r.div_type === 'Sales' || r.div_type === 'Return').map(r => [String(r.slip_no).trim(), r]));
    const membersWith2027Rev = new Set();
    for (const ms of allSlips27) {
      if (ms.is_excluded) continue;
      const rcpt = rcpt27Map.get(String(ms.slip_no).trim());
      const sd = rcpt?.sales_date || ms.sales_date || '';
      const amt = rcpt ? num(rcpt.net_sales_incl) : num(ms.amount_incl_fallback);
      if (sd >= RESET_DATE_2027 && amt > 0) membersWith2027Rev.add(ms.member_id);
    }
    for (const mv of availMvs) {
      const isAuto = String(mv.issued_by || '').startsWith('AUTO_');
      const isInternal = Boolean(mv.is_excluded);
      const isBday = String(mv.voucher_code || '').startsWith('BN-BDAY-');
      const regFrom2027 = String(mv.registered_date || '').slice(0, 10) >= RESET_DATE_2027
        || String(mv.created_at || '').slice(0, 10) >= RESET_DATE_2027;
      const hasRev2027 = membersWith2027Rev.has(mv.member_id);
      if (isInternal && isAuto) {
        await dbRun(`DELETE FROM member_vouchers WHERE id = ?`, [mv.id]);
      } else if (isBday && !hasValidBirthday(mv.birthday)) {
        await dbRun(`DELETE FROM member_vouchers WHERE id = ?`, [mv.id]);
      } else if (!regFrom2027 && !hasRev2027) {
        await dbRun(
          `UPDATE member_vouchers SET status = 'Expired', notes = ? WHERE id = ?`,
          ['Hết hạn theo mốc Reset 01/01/2027 (chưa phát sinh mới từ 01/01/2027)', mv.id]
        );
      }
    }
    await dbRun(`INSERT OR REPLACE INTO schema_meta (key, value) VALUES (?, ?)`, [auditFixKey, getVnIsoDate()]);
  }

  _seededChecked = true;
}

/**
 * Shared in-memory Membership Profile & Slip Ledger computation (2-min cache, wiped on any mutation).
 */
async function computeMembershipDataset() {
  await ensureMembershipSeeded();
  return getOrComputeCache('membership:dataset:v1', 120000, async () => {
    const policy = await loadMembershipPolicy();
    const vndPerPt = Math.max(1000, Number(policy?.vnd_per_point) || 10000);
    const rollingDays = Math.max(30, Math.round((Number(policy?.rolling_months) || 12) * 30.42));
    const today = getVnIsoDate();
    const rawRollingFrom = addDaysIso(today, -rollingDays);
    // 2027-01-01 Reset Rule: starting 2027-01-01, tier points only count orders from 2027-01-01 onward
    // (all members without 2027 orders reset to Bronze 0 pts; 2025-2026 history stays in lifetime totals).
    const rolling12mFrom = today >= RESET_DATE_2027 && rawRollingFrom < RESET_DATE_2027
      ? RESET_DATE_2027
      : rawRollingFrom;
    const currentYear = Number(today.slice(0, 4)) || 2027;

    const [
      members,
      memberSlips,
      posReceipts,
      slipExclMap,
      posSlips,
      insights,
      memberVouchers,
      careLogs,
      orders,
    ] = await Promise.all([
      dbAll('SELECT * FROM members ORDER BY id ASC'),
      dbAll('SELECT * FROM member_slips ORDER BY sales_date DESC, id DESC'),
      loadPosReceiptsLean(),
      loadPosSlipNetExclMap(),
      dbAll('SELECT slip_no, delivery_cust_pay, install_cust_pay, items_summary FROM pos_slips'),
      dbAll('SELECT invoice_no, customer_segment, journey_outcome, w_who, w_why, customer_gender, customer_age_group FROM customer_insights'),
      dbAll('SELECT id, member_id, voucher_id, voucher_code, serial_code, status, issued_at, expires_at, redeemed_at, redeemed_slip_no, discount_applied_vnd FROM member_vouchers'),
      dbAll('SELECT id, member_id, benefit_type, benefit_year, service_date, ktv_name, status, notes FROM member_care_logs'),
      dbAll(`SELECT id, invoice_no, merged_invoices, status, delivery_date, require_install, carrier, is_different_recipient, recipient_name, recipient_type, gift_message FROM orders WHERE status != 'Cancelled'`),
    ]);

    const receiptBySlip = new Map();
    for (const r of posReceipts) {
      if (r.div_type === 'Sales' || r.div_type === 'Return') {
        receiptBySlip.set(String(r.slip_no).trim(), r);
      }
    }
    const posSlipMap = new Map(posSlips.map(s => [String(s.slip_no).trim(), s]));
    const insightBySlip = new Map(insights.map(ci => [String(ci.invoice_no || '').trim(), ci]));
    const orderBySlip = new Map();
    for (const o of orders) {
      if (o.invoice_no) orderBySlip.set(String(o.invoice_no).trim(), o);
      for (const mi of String(o.merged_invoices || '').split(',').map(x => x.trim()).filter(Boolean)) {
        orderBySlip.set(mi, o);
      }
    }

    const slipsByMember = new Map();
    const allEnrichedSlips = [];

    for (const ms of memberSlips) {
      const slipNo = String(ms.slip_no).trim();
      const rcpt = receiptBySlip.get(slipNo);
      const ps = posSlipMap.get(slipNo);
      const ci = insightBySlip.get(slipNo);
      const ord = orderBySlip.get(slipNo);

      const salesDate = rcpt?.sales_date || ms.sales_date || '';
      const salesMonth = rcpt?.sales_month || (salesDate ? salesDate.slice(0, 7) : '');
      const divType = rcpt?.div_type || 'Sales';
      const grossIncl = rcpt ? num(rcpt.net_sales_incl) : num(ms.amount_incl_fallback);
      const revExcl = rcpt
        ? calcNetSalesExcl(slipNo, grossIncl, slipExclMap)
        : Math.round(grossIncl / 1.08);

      // Rule #4: Exclude delivery & install fees from point-eligible spend
      const deliveryFee = ps ? Math.abs(num(ps.delivery_cust_pay)) : Math.abs(num(ms.delivery_fee_incl));
      const installFee = ps ? Math.abs(num(ps.install_cust_pay)) : Math.abs(num(ms.install_fee_incl));
      const serviceFeeIncl = deliveryFee + installFee;

      // Rule #9: Exclude B2B Receivable slips or explicitly excluded slips
      const isB2bReceivable = rcpt && num(rcpt.receivable) > 0 && num(rcpt.receivable) >= Math.abs(grossIncl) * 0.9;
      const isExcludedSlip = Boolean(ms.is_excluded || isB2bReceivable);

      let eligibleIncl = 0;
      let points = 0;
      if (!isExcludedSlip && grossIncl !== 0) {
        if (grossIncl > 0) {
          eligibleIncl = Math.max(0, grossIncl - serviceFeeIncl);
          points = Math.floor(eligibleIncl / vndPerPt);
        } else {
          // Rule #8: Deduct points on return
          eligibleIncl = -Math.max(0, Math.abs(grossIncl) - serviceFeeIncl);
          points = -Math.floor(Math.abs(eligibleIncl) / vndPerPt);
        }
      }

      const in12m = Boolean(salesDate && salesDate >= rolling12mFrom);
      const enriched = {
        id: ms.id,
        member_id: ms.member_id,
        slip_no: slipNo,
        sales_date: salesDate,
        sales_month: salesMonth,
        div_type: divType,
        channel: ms.channel || 'Store',
        net_sales_incl: Math.round(grossIncl),
        net_sales_excl: Math.round(revExcl),
        service_fee_incl: Math.round(serviceFeeIncl),
        eligible_spend_incl: Math.round(eligibleIncl),
        points,
        in_12m: in12m,
        is_excluded: isExcludedSlip ? 1 : 0,
        items_count: rcpt ? num(rcpt.items) : 0,
        items_summary: ps?.items_summary || '',
        sales_staff: rcpt?.sales_staff || '',
        order_id: ord?.id || null,
        order_status: ord?.status || '',
        delivery_date: ord?.delivery_date || '',
        is_different_recipient: ord?.is_different_recipient ? 1 : 0,
        recipient_name: ord?.recipient_name || '',
        recipient_type: ord?.recipient_type || '',
        gift_message: ord?.gift_message || '',
        has_jcch: Boolean(ci),
        jcch_segment: ci?.customer_segment || '',
        jcch_outcome: ci?.journey_outcome || '',
        source: ms.source || 'manual',
      };

      if (!slipsByMember.has(ms.member_id)) slipsByMember.set(ms.member_id, []);
      slipsByMember.get(ms.member_id).push(enriched);
      allEnrichedSlips.push(enriched);
    }

    const vouchersByMember = new Map();
    for (const mv of memberVouchers) {
      const expiredByDate = Boolean(mv.expires_at && mv.expires_at < today);
      const expiredBy2027Reset = Boolean(
        today >= RESET_DATE_2027 &&
        mv.voucher_code !== DIAMOND_150K_CODE &&
        mv.issued_at &&
        mv.issued_at < RESET_DATE_2027
      );
      const effectiveStatus =
        mv.status === 'Available' && (expiredByDate || expiredBy2027Reset)
          ? 'Expired'
          : mv.status;
      if (!vouchersByMember.has(mv.member_id)) vouchersByMember.set(mv.member_id, []);
      vouchersByMember.get(mv.member_id).push({ ...mv, status: effectiveStatus });
    }

    const careByMember = new Map();
    for (const cl of careLogs) {
      if (!careByMember.has(cl.member_id)) careByMember.set(cl.member_id, []);
      careByMember.get(cl.member_id).push(cl);
    }

    const profiles = members.map(m => {
      const mSlips = (slipsByMember.get(m.id) || []).sort((a, b) => (b.sales_date || '').localeCompare(a.sales_date || ''));
      let spend12mIncl = 0;
      let spend12mExcl = 0;
      let eligible12mIncl = 0;
      let serviceFee12mIncl = 0;
      let points12m = 0;
      let spendLifetimeIncl = 0;
      let spendLifetimeExcl = 0;
      let eligibleLifetimeIncl = 0;
      let serviceFeeLifetimeIncl = 0;
      let pointsLifetime = 0;
      let ordersCount = 0;
      let orders12mCount = 0;
      let lastOrderDate = '';
      let firstOrderDate = '';
      let jcchCount = 0;

      for (const s of mSlips) {
        if (s.div_type === 'Sales') {
          ordersCount += 1;
          if (s.in_12m) orders12mCount += 1;
        }
        spendLifetimeIncl += s.net_sales_incl;
        spendLifetimeExcl += s.net_sales_excl;
        eligibleLifetimeIncl += s.eligible_spend_incl;
        serviceFeeLifetimeIncl += s.service_fee_incl;
        pointsLifetime += s.points;
        if (s.in_12m) {
          spend12mIncl += s.net_sales_incl;
          spend12mExcl += s.net_sales_excl;
          eligible12mIncl += s.eligible_spend_incl;
          serviceFee12mIncl += s.service_fee_incl;
          points12m += s.points;
        }
        if (s.sales_date) {
          if (!lastOrderDate || s.sales_date > lastOrderDate) lastOrderDate = s.sales_date;
          if (!firstOrderDate || s.sales_date < firstOrderDate) firstOrderDate = s.sales_date;
        }
        if (s.has_jcch) jcchCount += 1;
      }

      const tierInfo = classifyTier(points12m, Boolean(m.is_excluded), policy);
      const mVouchers = vouchersByMember.get(m.id) || [];
      const availVouchers = mVouchers.filter(v => v.status === 'Available').length;
      const redeemedVouchers = mVouchers.filter(v => v.status === 'Redeemed').length;

      const mCare = careByMember.get(m.id) || [];
      const careUsedThisYear = mCare.filter(c => c.benefit_type === 'HOME_CARE' && c.benefit_year === currentYear && c.status !== 'Cancelled').length;
      const tetGiftThisYear = mCare.some(c => (c.benefit_type === 'TET_GIFT' || c.benefit_type === 'GIFT') && c.benefit_year === currentYear && c.status !== 'Cancelled');
      const giftCountThisYear = mCare.filter(c => (c.benefit_type === 'TET_GIFT' || c.benefit_type === 'GIFT') && c.benefit_year === currentYear && c.status !== 'Cancelled').length;

      return {
        ...m,
        ...tierInfo,
        orders_count: ordersCount,
        orders_12m_count: orders12mCount,
        spend_12m_incl: Math.round(spend12mIncl),
        spend_12m_excl: Math.round(spend12mExcl),
        eligible_12m_incl: Math.round(eligible12mIncl),
        service_fee_12m_incl: Math.round(serviceFee12mIncl),
        points_12m: Math.max(0, points12m),
        spend_lifetime_incl: Math.round(spendLifetimeIncl),
        spend_lifetime_excl: Math.round(spendLifetimeExcl),
        eligible_lifetime_incl: Math.round(eligibleLifetimeIncl),
        service_fee_lifetime_incl: Math.round(serviceFeeLifetimeIncl),
        points_lifetime: Math.max(0, pointsLifetime),
        aov_excl: ordersCount > 0 ? Math.round(spendLifetimeExcl / ordersCount) : 0,
        aov_incl: ordersCount > 0 ? Math.round(spendLifetimeIncl / ordersCount) : 0,
        first_order_date: firstOrderDate || m.registered_date || '',
        last_order_date: lastOrderDate || '',
        jcch_count: jcchCount,
        vouchers_available: availVouchers,
        vouchers_redeemed: redeemedVouchers,
        home_care_used: careUsedThisYear,
        home_care_remaining: Math.max(0, tierInfo.home_care_quota - careUsedThisYear),
        tet_gift_sent: tetGiftThisYear,
        gift_count_year: giftCountThisYear,
        slip_nos: mSlips.map(s => s.slip_no).join(' '),
      };
    });

    return {
      today,
      rolling12mFrom,
      profiles,
      slipsByMember,
      allEnrichedSlips,
      vouchersByMember,
      careByMember,
      posReceipts,
      slipExclMap,
    };
  });
}

function isoToPeriodKey(isoDate, granularity) {
  if (!isoDate || isoDate.length < 7) return '';
  if (granularity === 'year') return isoDate.slice(0, 4);
  if (granularity === 'quarter') {
    const m = Number(isoDate.slice(5, 7)) || 1;
    return `${isoDate.slice(0, 4)}-Q${Math.ceil(m / 3)}`;
  }
  return isoDate.slice(0, 7);
}

function deltaPct(cur, prev) {
  if (prev === 0 && cur === 0) return 0;
  if (prev === 0) return cur > 0 ? 100 : -100;
  return Number((((cur - prev) / Math.abs(prev)) * 100).toFixed(1));
}

// ─── 1. EXECUTIVE CUSTOMER DASHBOARD ───
membershipRouter.get('/api/membership/dashboard', requirePerm('membership.dashboard', 'view'), wrap(async (req, res) => {
  const granularity = ['month', 'quarter', 'year'].includes(String(req.query.granularity || ''))
    ? String(req.query.granularity)
    : 'month';
  const compareMode = req.query.compare === 'none' ? 'none' : req.query.compare === 'yoy' ? 'yoy' : 'prev';
  const requestedPeriod = String(req.query.period || '').trim();
  const rawFromIn = String(req.query.from_date || '').trim();
  const rawToIn = String(req.query.to_date || '').trim();
  const rawFrom = /^\d{4}-\d{2}-\d{2}$/.test(rawFromIn) ? rawFromIn : (/^\d{4}-\d{2}-\d{2}$/.test(rawToIn) ? rawToIn : '');
  const rawTo = /^\d{4}-\d{2}-\d{2}$/.test(rawToIn) ? rawToIn : rawFrom;
  const hasCustomRange = Boolean(rawFrom && rawTo && rawFrom <= rawTo);

  const ds = await computeMembershipDataset();
  // Both Customer and Internal count toward tier distribution & revenue tracking per Sales feedback (2027-01-02).
  // excluded_members tracks how many of them are tagged Internal (no auto E-Voucher).
  const activeMembers = ds.profiles;
  const excludedCount = ds.profiles.filter(p => Boolean(p.is_excluded)).length;

  // Group member slips by period
  const periodMap = new Map();
  for (const s of ds.allEnrichedSlips) {
    if (!s.sales_date) continue;
    const pk = isoToPeriodKey(s.sales_date, granularity);
    if (!pk) continue;
    if (!periodMap.has(pk)) periodMap.set(pk, []);
    periodMap.get(pk).push(s);
  }
  const availablePeriods = Array.from(periodMap.keys()).sort();
  let activePeriod = availablePeriods.includes(requestedPeriod)
    ? requestedPeriod
    : (availablePeriods[availablePeriods.length - 1] || ds.today.slice(0, 7));
  let comparePeriod = '';
  let curSlips = [];
  let prevSlips = [];

  if (hasCustomRange) {
    activePeriod = `${rawFrom} → ${rawTo}`;
    curSlips = ds.allEnrichedSlips.filter(s => s.sales_date >= rawFrom && s.sales_date <= rawTo);
    if (compareMode !== 'none') {
      const tFrom = Date.parse(`${rawFrom}T00:00:00Z`);
      const tTo = Date.parse(`${rawTo}T00:00:00Z`);
      const spanDays = Math.max(1, Math.round((tTo - tFrom) / 86400000) + 1);
      const prevTo = new Date(tFrom - 86400000).toISOString().slice(0, 10);
      const prevFrom = new Date(tFrom - spanDays * 86400000).toISOString().slice(0, 10);
      comparePeriod = `${prevFrom} → ${prevTo}`;
      prevSlips = ds.allEnrichedSlips.filter(s => s.sales_date >= prevFrom && s.sales_date <= prevTo);
    }
  } else {
    const idx = availablePeriods.indexOf(activePeriod);
    if (compareMode === 'prev' && idx > 0) comparePeriod = availablePeriods[idx - 1];
    else if (compareMode === 'yoy') {
      const [yStr, rest] = activePeriod.split('-');
      const cand = rest ? `${Number(yStr) - 1}-${rest}` : `${Number(yStr) - 1}`;
      if (availablePeriods.includes(cand)) comparePeriod = cand;
    }
    curSlips = periodMap.get(activePeriod) || [];
    prevSlips = comparePeriod ? (periodMap.get(comparePeriod) || []) : [];
  }

  const summarizeSlips = (arr) => {
    let revExcl = 0;
    let revIncl = 0;
    let orders = 0;
    let points = 0;
    const buyers = new Set();
    for (const s of arr) {
      if (s.div_type === 'Sales') orders += 1;
      revExcl += s.net_sales_excl;
      revIncl += s.net_sales_incl;
      points += s.points;
      buyers.add(s.member_id);
    }
    return {
      orders,
      active_buyers: buyers.size,
      rev_excl: Math.round(revExcl),
      rev_incl: Math.round(revIncl),
      points: Math.max(0, points),
      aov_excl: orders > 0 ? Math.round(revExcl / orders) : 0,
    };
  };

  const curSum = summarizeSlips(curSlips);
  const prevSum = comparePeriod ? summarizeSlips(prevSlips) : null;

  // Total Store POS Net Sale (excl. Tax) for the same period to compute Member Revenue Penetration %
  let storePosRevExcl = 0;
  for (const r of ds.posReceipts) {
    if (r.div_type !== 'Sales' && r.div_type !== 'Return') continue;
    const inWin = hasCustomRange
      ? (r.sales_date >= rawFrom && r.sales_date <= rawTo)
      : (isoToPeriodKey(r.sales_date, granularity) === activePeriod);
    if (inWin) storePosRevExcl += calcNetSalesExcl(r.slip_no, r.net_sales_incl, ds.slipExclMap);
  }
  const memberRevSharePct = storePosRevExcl > 0 ? Number(((curSum.rev_excl / storePosRevExcl) * 100).toFixed(1)) : 0;

  // New members acquired in active period
  const newMembersInPeriod = activeMembers.filter(m => {
    const d = m.first_order_date || m.registered_date || '';
    if (!d) return false;
    return hasCustomRange ? (d >= rawFrom && d <= rawTo) : (isoToPeriodKey(d, granularity) === activePeriod);
  }).length;

  // Tier Distribution (Circle / Donut Chart)
  const tierOrder = ['Diamond', 'Gold', 'Silver', 'Bronze'];
  const tierColorMap = Object.fromEntries(TIER_CONFIG.map(t => [t.code, t.color]));
  const totalActive = Math.max(1, activeMembers.length);
  const tierDistribution = tierOrder.map(code => {
    const list = activeMembers.filter(m => m.tier === code);
    const spend12mExcl = list.reduce((s, x) => s + x.spend_12m_excl, 0);
    const spendLifeExcl = list.reduce((s, x) => s + x.spend_lifetime_excl, 0);
    const orders = list.reduce((s, x) => s + x.orders_count, 0);
    return {
      tier: code,
      color: tierColorMap[code],
      count: list.length,
      share_pct: Number(((list.length / totalActive) * 100).toFixed(1)),
      spend_12m_excl: Math.round(spend12mExcl),
      spend_lifetime_excl: Math.round(spendLifeExcl),
      orders,
      avg_spend_excl: list.length > 0 ? Math.round(spendLifeExcl / list.length) : 0,
    };
  });

  const repeatMembers = activeMembers.filter(m => m.orders_count >= 2).length;
  const repeatRatePct = activeMembers.length > 0 ? Number(((repeatMembers / activeMembers.length) * 100).toFixed(1)) : 0;

  // Multi-period Trend (for Revenue & Orders comparison chart)
  const trend = availablePeriods.map(pk => {
    const s = summarizeSlips(periodMap.get(pk) || []);
    return {
      period: pk,
      orders: s.orders,
      active_buyers: s.active_buyers,
      rev_excl: s.rev_excl,
      aov_excl: s.aov_excl,
    };
  });

  // Channel breakdown
  const chMap = new Map();
  for (const m of activeMembers) {
    const ch = m.source_channel || 'Store';
    const cur = chMap.get(ch) || { channel: ch, members: 0, rev_excl: 0, orders: 0 };
    cur.members += 1;
    cur.rev_excl += m.spend_lifetime_excl;
    cur.orders += m.orders_count;
    chMap.set(ch, cur);
  }
  const channelBreakdown = Array.from(chMap.values())
    .map(c => ({ ...c, rev_excl: Math.round(c.rev_excl), share_pct: Number(((c.members / totalActive) * 100).toFixed(1)) }))
    .sort((a, b) => b.rev_excl - a.rev_excl);

  // Action Radars for Sales & Marketing
  const nearUpgrade = activeMembers
    .filter(m => m.near_upgrade && m.next_tier)
    .sort((a, b) => b.progress_pct - a.progress_pct || a.spend_to_next - b.spend_to_next)
    .slice(0, 12)
    .map(m => ({
      id: m.id,
      member_code: m.member_code,
      full_name: m.full_name,
      phone: m.phone,
      tier: m.tier,
      next_tier: m.next_tier,
      points_12m: m.points_12m,
      points_to_next: m.points_to_next,
      spend_to_next: m.spend_to_next,
      progress_pct: m.progress_pct,
      last_order_date: m.last_order_date,
    }));

  const curMonthMm = ds.today.slice(5, 7);
  const birthdaysThisMonth = activeMembers
    .filter(m => {
      if (!m.birthday) return false;
      const mm = m.birthday.length === 10 ? m.birthday.slice(5, 7) : m.birthday.slice(0, 2);
      return mm === curMonthMm;
    })
    .map(m => ({
      id: m.id,
      member_code: m.member_code,
      full_name: m.full_name,
      phone: m.phone,
      tier: m.tier,
      birthday: m.birthday,
      birthday_discount_pct: m.birthday_discount_pct,
      birthday_max_vnd: m.birthday_max_vnd,
    }));

  const homeCareEligible = activeMembers
    .filter(m => m.home_care_remaining > 0 && /hcm|hồ chí minh|tp\.?\s*hcm/i.test(m.area || 'HCM'))
    .sort((a, b) => b.spend_12m_excl - a.spend_12m_excl)
    .slice(0, 12)
    .map(m => ({
      id: m.id,
      member_code: m.member_code,
      full_name: m.full_name,
      phone: m.phone,
      tier: m.tier,
      area: m.area,
      home_care_remaining: m.home_care_remaining,
      home_care_quota: m.home_care_quota,
      last_order_date: m.last_order_date,
    }));

  const [voucherStats] = await Promise.all([
    dbGet(`
      SELECT
        COUNT(*) as total_issued,
        SUM(CASE WHEN status = 'Available'
          AND (expires_at = '' OR expires_at >= ?)
          AND NOT (? >= ? AND voucher_code != ? AND issued_at != '' AND issued_at < ?)
        THEN 1 ELSE 0 END) as available,
        SUM(CASE WHEN status = 'Redeemed' THEN 1 ELSE 0 END) as redeemed
      FROM member_vouchers
    `, [ds.today, ds.today, RESET_DATE_2027, DIAMOND_150K_CODE, RESET_DATE_2027]),
  ]);

  res.json({
    granularity,
    period: activePeriod,
    compare_mode: compareMode,
    compare_period: comparePeriod,
    available_periods: availablePeriods,
    rolling_12m_from: ds.rolling12mFrom,
    kpis: {
      total_members: activeMembers.length,
      excluded_members: excludedCount,
      jcch_members: activeMembers.filter(m => Boolean(m.is_jcch)).length,
      repeat_members: repeatMembers,
      repeat_rate_pct: repeatRatePct,
      new_members_in_period: newMembersInPeriod,
      period_orders: curSum.orders,
      period_active_buyers: curSum.active_buyers,
      period_rev_excl: curSum.rev_excl,
      period_rev_incl: curSum.rev_incl,
      period_aov_excl: curSum.aov_excl,
      store_pos_rev_excl: Math.round(storePosRevExcl),
      member_rev_share_pct: memberRevSharePct,
      lifetime_rev_excl: Math.round(activeMembers.reduce((s, m) => s + m.spend_lifetime_excl, 0)),
      vouchers_issued: Number(voucherStats?.total_issued || 0),
      vouchers_available: Number(voucherStats?.available || 0),
      vouchers_redeemed: Number(voucherStats?.redeemed || 0),
      prev: prevSum,
      delta: prevSum ? {
        orders_pct: deltaPct(curSum.orders, prevSum.orders),
        active_buyers_pct: deltaPct(curSum.active_buyers, prevSum.active_buyers),
        rev_excl_pct: deltaPct(curSum.rev_excl, prevSum.rev_excl),
        aov_excl_pct: deltaPct(curSum.aov_excl, prevSum.aov_excl),
      } : null,
    },
    tier_distribution: tierDistribution,
    trend,
    channel_breakdown: channelBreakdown,
    radars: {
      near_upgrade: nearUpgrade,
      birthdays_this_month: birthdaysThisMonth,
      home_care_eligible: homeCareEligible,
    },
  });
}));

// ─── 2. CUSTOMER DIRECTORY LIST ───
membershipRouter.get('/api/membership/customers', requirePerm('membership.customers', 'view'), wrap(async (req, res) => {
  const q = String(req.query.q || '').trim().toLowerCase();
  const tier = String(req.query.tier || 'ALL').trim();
  const channel = String(req.query.channel || 'ALL').trim();
  const nearOnly = req.query.near_upgrade === '1';
  const jcchOnly = req.query.jcch_only === '1';

  const ds = await computeMembershipDataset();
  let rows = ds.profiles;

  if (tier && tier !== 'ALL') {
    if (tier === 'Internal' || tier === 'Excluded') {
      rows = rows.filter(m => Boolean(m.is_excluded));
    } else {
      rows = rows.filter(m => m.tier === tier);
    }
  }
  if (channel && channel !== 'ALL') rows = rows.filter(m => (m.source_channel || 'Store') === channel);
  if (nearOnly) rows = rows.filter(m => m.near_upgrade);
  if (jcchOnly) rows = rows.filter(m => Boolean(m.is_jcch));
  if (q) {
    rows = rows.filter(m =>
      String(m.full_name || '').toLowerCase().includes(q) ||
      String(m.phone || '').toLowerCase().includes(q) ||
      String(m.member_code || '').toLowerCase().includes(q) ||
      String(m.address || '').toLowerCase().includes(q) ||
      String(m.tags || '').toLowerCase().includes(q) ||
      String(m.slip_nos || '').toLowerCase().includes(q)
    );
  }

  rows = [...rows].sort((a, b) => b.points_12m - a.points_12m || b.spend_lifetime_excl - a.spend_lifetime_excl);

  res.json({
    total: rows.length,
    customers: rows,
    channels: Array.from(new Set(ds.profiles.map(p => p.source_channel || 'Store'))).sort(),
  });
}));

// Quick phone lookup for Transaction Detail Customer auto-fill
membershipRouter.get('/api/membership/lookup-phone', wrap(async (req, res) => {
  await ensureMembershipSeeded();
  const phone = normalizePhone(req.query.phone);
  if (!phone || phone.length < 8) return res.json({ member: null });
  const m = await dbGet('SELECT * FROM members WHERE phone = ?', [phone]);
  res.json({ member: m || null });
}));

const TIER_RANK = { Internal: -1, Excluded: -1, Bronze: 0, Silver: 1, Gold: 2, Diamond: 3 };
const TIER_WELCOME_MAP = {
  Bronze: { code: 'BN-WELCOME-20K', qty: 1 },
  Silver: { code: 'BN-SILVER-50K', qty: 1 },
  Gold: { code: 'BN-GOLD-100K', qty: 1 },
  Diamond: { code: 'BN-DIAMOND-250K', qty: 2 },
};
const TIER_BDAY_MAP = {
  Silver: 'BN-BDAY-SILVER',
  Gold: 'BN-BDAY-GOLD',
  Diamond: 'BN-BDAY-DIAMOND',
};

function computeBirthdayExpiry(birthday, year) {
  const m = String(birthday || '').match(/(\d{4})-(\d{2})-(\d{2})|(\d{2})\/(\d{2})/);
  let month = 0;
  if (m) {
    month = m[2] ? Number(m[2]) : Number(m[5]);
  }
  if (month >= 1 && month <= 12) {
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    return `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
  }
  return `${year}-12-31`;
}

// Auto-sync a member's tier, auto-issue eligible E-Vouchers (Tier + Birthday) per 2027 Policy,
// and auto-revoke unused higher-tier E-Vouchers when points/tier drop (e.g. Return slips).
export async function syncMemberTierAndVouchers(memberId, reasonNote = '') {
  await ensureMembershipSeeded();
  const id = Number(memberId);
  if (!id) return { tier: 'Bronze', points_12m: 0, issued: 0, revoked: 0 };

  const member = await dbGet('SELECT * FROM members WHERE id = ?', [id]);
  if (!member) return { tier: 'Bronze', points_12m: 0, issued: 0, revoked: 0 };

  const [policy, memberSlips, posReceipts, deliveryRows, posSlipsRows, voucherDefs, existingMvs] = await Promise.all([
    loadMembershipPolicy(),
    dbAll('SELECT * FROM member_slips WHERE member_id = ?', [id]),
    loadPosReceiptsLean(),
    dbAll('SELECT slip_no, delivery_cust_pay, install_cust_pay FROM delivery_tracking'),
    dbAll('SELECT slip_no, delivery_cust_pay, install_cust_pay FROM pos_slips'),
    dbAll('SELECT * FROM vouchers'),
    dbAll('SELECT * FROM member_vouchers WHERE member_id = ?', [id]),
  ]);

  const today = getVnIsoDate();
  const currentYear = Number(today.slice(0, 4)) || 2027;
  const rollingDays = Math.max(30, (Number(policy?.rolling_months) || 12) * 30 + 5);
  const rawRollingFrom = addDaysIso(today, -rollingDays);
  const rolling12mFrom = today >= RESET_DATE_2027 && rawRollingFrom < RESET_DATE_2027
    ? RESET_DATE_2027
    : rawRollingFrom;
  const vndPerPt = Math.max(1000, Number(policy?.vnd_per_point) || 10000);

  const rcptBySlip = new Map(posReceipts.map(r => [r.slip_no, r]));
  const dtBySlip = new Map(deliveryRows.map(r => [r.slip_no, r]));
  const psBySlip = new Map(posSlipsRows.map(r => [r.slip_no, r]));

  let points12m = 0;
  let has2027Revenue = false;
  for (const ms of memberSlips) {
    const rcpt = rcptBySlip.get(ms.slip_no);
    const dt = dtBySlip.get(ms.slip_no);
    const ps = psBySlip.get(ms.slip_no);
    const salesDate = rcpt?.sales_date || ms.sales_date || '';
    if (!salesDate || salesDate < rolling12mFrom) continue;
    const isB2b = rcpt && num(rcpt.receivable) > 0 && num(rcpt.cash) === 0 && num(rcpt.credit) === 0 && num(rcpt.bank) === 0;
    if (ms.is_excluded || isB2b) continue;
    const grossIncl = rcpt ? num(rcpt.net_sales_incl) : num(ms.amount_incl_fallback);
    const svcFee = num(dt?.delivery_cust_pay ?? ps?.delivery_cust_pay) + num(dt?.install_cust_pay ?? ps?.install_cust_pay);
    if (grossIncl > 0) {
      points12m += Math.floor(Math.max(0, grossIncl - svcFee) / vndPerPt);
      if (salesDate >= RESET_DATE_2027) has2027Revenue = true;
    } else if (grossIncl < 0) {
      points12m -= Math.floor(Math.max(0, Math.abs(grossIncl) - svcFee) / vndPerPt);
    }
  }
  points12m = Math.max(0, points12m);

  const isInternal = Boolean(member.is_excluded);
  const tierInfo = classifyTier(points12m, isInternal, policy);
  const newTier = tierInfo.tier;
  const newRank = TIER_RANK[newTier] ?? 0;
  const vByCode = new Map(voucherDefs.map(v => [v.code, v]));
  const vById = new Map(voucherDefs.map(v => [v.id, v]));
  const existingSerials = new Set(existingMvs.map(mv => mv.serial_code));
  const birthdayOk = hasValidBirthday(member.birthday);
  const isRegisteredFrom2027 =
    String(member.registered_date || '').slice(0, 10) >= RESET_DATE_2027 ||
    String(member.created_at || '').slice(0, 10) >= RESET_DATE_2027;
  const eligibleFor2027Voucher = today >= RESET_DATE_2027 && !isInternal && (isRegisteredFrom2027 || has2027Revenue);

  let issued = 0;
  let revoked = 0;

  // 1) Auto-revoke unused AUTO vouchers when downgraded (e.g. Return), marked Internal, or missing birthday
  for (const mv of existingMvs) {
    if (mv.status !== 'Available') continue;
    if (!String(mv.issued_by || '').startsWith('AUTO_')) continue;
    const def = vById.get(mv.voucher_id);
    const vTier = def?.target_tier || '';
    const vRank = TIER_RANK[vTier];
    if (vRank === undefined) continue;
    const shouldRevoke =
      isInternal ||
      vRank > newRank ||
      (def?.voucher_type === 'BIRTHDAY' && (vTier !== newTier || !birthdayOk));
    if (shouldRevoke) {
      const note = reasonNote || (isInternal
        ? 'Thu hồi tự động do chuyển sang nhóm Internal (không áp dụng E-Voucher)'
        : !birthdayOk && def?.voucher_type === 'BIRTHDAY'
          ? 'Thu hồi do hồ sơ chưa có ngày sinh nhật'
          : `Thu hồi tự động do điều chỉnh hạng (${vTier} → ${newTier})`);
      await dbRun(`UPDATE member_vouchers SET status = 'Revoked', notes = ? WHERE id = ?`, [note, mv.id]);
      revoked += 1;
    }
  }

  // 2) Auto-issue eligible Tier Welcome/Upgrade E-Voucher + Birthday E-Voucher ONLY when:
  //    - Date >= 2027-01-01
  //    - Member is Customer (NOT Internal)
  //    - Member was registered from 2027-01-01 OR has actual 2027 revenue
  //    - Birthday voucher requires a valid birthday on file!
  if (eligibleFor2027Voucher) {
    const tierCfg = TIER_WELCOME_MAP[newTier];
    if (tierCfg) {
      const def = vByCode.get(tierCfg.code);
      if (def && def.active !== 0) {
        const exp = def.valid_to || addDaysIso(today, def.validity_days || 60);
        for (let i = 1; i <= tierCfg.qty; i++) {
          const serial = `AUTO-${def.code}-${member.member_code}-${currentYear}-${i}`;
          if (existingSerials.has(serial)) continue;
          await dbRun(
            `INSERT OR IGNORE INTO member_vouchers (member_id, voucher_id, voucher_code, serial_code, status, issued_at, expires_at, issued_by, notes)
             VALUES (?, ?, ?, ?, 'Available', ?, ?, 'AUTO_TIER_2027', ?)`,
            [id, def.id, def.code, serial, today, exp, `Tự động cấp theo hạng ${newTier} (Thể lệ 2027)`]
          );
          existingSerials.add(serial);
          issued += 1;
        }
      }
    }

    const bdayCode = TIER_BDAY_MAP[newTier];
    if (bdayCode && birthdayOk) {
      const bDef = vByCode.get(bdayCode);
      if (bDef && bDef.active !== 0) {
        const bSerial = `AUTO-${bDef.code}-${member.member_code}-${currentYear}`;
        if (!existingSerials.has(bSerial)) {
          const bExp = computeBirthdayExpiry(member.birthday, currentYear);
          const bNote = `Ưu đãi tháng sinh nhật (${member.birthday}) — hạng ${newTier}`;
          await dbRun(
            `INSERT OR IGNORE INTO member_vouchers (member_id, voucher_id, voucher_code, serial_code, status, issued_at, expires_at, issued_by, notes)
             VALUES (?, ?, ?, ?, 'Available', ?, ?, 'AUTO_BDAY_2027', ?)`,
            [id, bDef.id, bDef.code, bSerial, today, bExp, bNote]
          );
          existingSerials.add(bSerial);
          issued += 1;
        }
      }
    }
  }

  return { tier: newTier, points_12m: points12m, issued, revoked };
}

// ─── 3. CUSTOMER DETAIL (PROFILE + ORDERS + VOUCHERS + JCCH + CARE LOGS + WARRANTY) ───
membershipRouter.get('/api/membership/customers/:id', requirePerm('membership.customers', 'view'), wrap(async (req, res) => {
  const id = Number(req.params.id);
  let ds = await computeMembershipDataset();
  let profile = ds.profiles.find(p => p.id === id);
  if (!profile) return res.status(404).json({ error: 'Không tìm thấy khách hàng.' });

  // Lazy auto-sync entitled E-Vouchers ONLY for Customer (not Internal) registered >= 2027-01-01 OR with 2027 revenue
  const curVouchers = ds.vouchersByMember.get(id) || [];
  const regFrom2027 =
    String(profile.registered_date || '').slice(0, 10) >= RESET_DATE_2027 ||
    String(profile.created_at || '').slice(0, 10) >= RESET_DATE_2027;
  const has2027Rev = (ds.slipsByMember.get(id) || []).some(
    s => !s.is_excluded && s.sales_date >= RESET_DATE_2027 && s.net_sales_incl > 0
  );
  if (
    ds.today >= RESET_DATE_2027 &&
    !profile.is_excluded &&
    (regFrom2027 || has2027Rev) &&
    !curVouchers.some(v => String(v.issued_by || '').startsWith('AUTO_'))
  ) {
    const syncRes = await syncMemberTierAndVouchers(id);
    if (syncRes.issued > 0 || syncRes.revoked > 0) {
      clearServerCache({ keepRawAnalytics: true });
      ds = await computeMembershipDataset();
      profile = ds.profiles.find(p => p.id === id) || profile;
    }
  }

  const slips = ds.slipsByMember.get(id) || [];
  const slipNos = slips.map(s => s.slip_no);
  const vouchers = ds.vouchersByMember.get(id) || [];
  const careLogs = ds.careByMember.get(id) || [];

  let jcchRecords = [];
  if (slipNos.length > 0) {
    const ph = slipNos.map(() => '?').join(',');
    jcchRecords = await dbAll(`SELECT * FROM customer_insights WHERE invoice_no IN (${ph}) ORDER BY id DESC`, slipNos);
  }

  // Link Warranty & QC tickets by EITHER invoice_no OR customer_phone
  const cleanPhone = normalizePhone(profile.phone);
  const wConds = [];
  const wArgs = [];
  if (slipNos.length > 0) {
    wConds.push(`invoice_no IN (${slipNos.map(() => '?').join(',')})`);
    wArgs.push(...slipNos);
  }
  if (cleanPhone && cleanPhone.length >= 8) {
    wConds.push(`REPLACE(REPLACE(REPLACE(COALESCE(customer_phone,''),' ',''),'-',''),'.','') LIKE ?`);
    wArgs.push(`%${cleanPhone.slice(-9)}%`);
  }
  const warrantyRecords = wConds.length > 0
    ? await dbAll(
        `SELECT id, ticket_no, invoice_no, customer_name, customer_phone, product_name, issue_desc, service_level, status, sla_resolve_at, created_at
         FROM warranty_tickets WHERE ${wConds.join(' OR ')} ORDER BY id DESC`,
        wArgs
      )
    : [];

  // Enrich full voucher metadata (validity, conditions, stackability, description)
  const voucherDefs = await dbAll('SELECT id, code, name, name_en, voucher_type, discount_type, discount_value, max_discount_vnd, min_order_vnd, stackable_with_tier, stackable_with_voucher, exclude_discount_30pct, max_total_discount_pct, description FROM vouchers');
  const vDefMap = new Map(voucherDefs.map(v => [v.id, v]));
  const enrichedVouchers = vouchers.map(mv => {
    const def = vDefMap.get(mv.voucher_id);
    return {
      ...mv,
      voucher_name: def?.name || mv.voucher_code,
      voucher_name_en: def?.name_en || mv.voucher_code,
      voucher_type: def?.voucher_type || 'CAMPAIGN',
      discount_type: def?.discount_type || 'FIXED',
      discount_value: def?.discount_value || 0,
      max_discount_vnd: def?.max_discount_vnd || 0,
      min_order_vnd: def?.min_order_vnd || 0,
      stackable_with_tier: def?.stackable_with_tier ?? 1,
      stackable_with_voucher: def?.stackable_with_voucher ?? 0,
      exclude_discount_30pct: def?.exclude_discount_30pct ?? 1,
      max_total_discount_pct: def?.max_total_discount_pct ?? 20,
      description: def?.description || '',
    };
  });

  res.json({
    customer: profile,
    orders: slips,
    vouchers: enrichedVouchers,
    jcch: jcchRecords,
    warranties: warrantyRecords,
    care_logs: careLogs,
  });
}));

// ─── 4. CREATE / UPDATE / DELETE CUSTOMER ───
membershipRouter.post('/api/membership/customers', requirePerm('membership.customers', 'create'), wrap(async (req, res) => {
  const fullName = String(req.body?.full_name || '').trim();
  const phone = normalizePhone(req.body?.phone);
  if (!fullName || !phone || phone.length < 8) {
    return res.status(400).json({ error: 'Vui lòng nhập Họ tên và Số điện thoại hợp lệ (mỗi SĐT là 1 tài khoản).' });
  }
  const existing = await dbGet('SELECT id, member_code, full_name FROM members WHERE phone = ?', [phone]);
  if (existing) {
    return res.status(409).json({ error: `SĐT ${phone} đã tồn tại (${existing.member_code} — ${existing.full_name}).` });
  }
  const lastRow = await dbGet('SELECT MAX(id) as max_id FROM members');
  const memberCode = `BM-${String((Number(lastRow?.max_id || 0) + 1)).padStart(4, '0')}`;
  const regDate = String(req.body?.registered_date || '').trim() || getVnIsoDate();

  const ins = await dbRun(
    `INSERT INTO members (member_code, phone, alt_phones, full_name, email, birthday, gender, address, area, source_channel, registered_date, is_excluded, exclusion_reason, is_jcch, jcch_company, marketing_opt_in, tags, notes, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      memberCode,
      phone,
      String(req.body?.alt_phones || '').trim(),
      fullName,
      String(req.body?.email || '').trim(),
      String(req.body?.birthday || '').trim(),
      String(req.body?.gender || '').trim(),
      String(req.body?.address || '').trim(),
      String(req.body?.area || 'HCM').trim(),
      String(req.body?.source_channel || 'Store').trim(),
      regDate,
      req.body?.is_excluded ? 1 : 0,
      String(req.body?.exclusion_reason || '').trim(),
      req.body?.is_jcch ? 1 : 0,
      String(req.body?.jcch_company || '').trim(),
      req.body?.marketing_opt_in === false ? 0 : 1,
      String(req.body?.tags || '').trim(),
      String(req.body?.notes || '').trim(),
      req.user.full_name || req.user.email,
    ]
  );

  const newMemberId = Number(ins.lastInsertRowid);
  const initSlip = String(req.body?.initial_slip_no || '').trim();
  if (initSlip) {
    await dbRun(
      `INSERT OR IGNORE INTO member_slips (member_id, slip_no, sales_date, channel, source) VALUES (?, ?, ?, ?, 'manual')`,
      [newMemberId, initSlip, regDate, String(req.body?.source_channel || 'Store').trim()]
    );
  }

  // Auto-assign eligible E-Vouchers per 2027 Policy on creation
  const syncRes = await syncMemberTierAndVouchers(newMemberId);

  clearServerCache({ keepRawAnalytics: true });
  await logAudit(req, 'CREATE_MEMBER', 'MEMBERSHIP', memberCode, `Tạo thành viên ${memberCode} — ${fullName} (${phone}) • Hạng ${syncRes.tier}, cấp tự động ${syncRes.issued} voucher`);
  res.status(201).json({ ok: true, id: newMemberId, member_code: memberCode, tier: syncRes.tier, vouchers_issued: syncRes.issued });
}));

membershipRouter.put('/api/membership/customers/:id', requirePerm('membership.customers', 'update'), wrap(async (req, res) => {
  const id = Number(req.params.id);
  const cur = await dbGet('SELECT * FROM members WHERE id = ?', [id]);
  if (!cur) return res.status(404).json({ error: 'Không tìm thấy khách hàng.' });

  const fullName = String(req.body?.full_name ?? cur.full_name).trim();
  const phone = req.body?.phone !== undefined ? normalizePhone(req.body.phone) : cur.phone;
  if (!fullName || !phone || phone.length < 8) {
    return res.status(400).json({ error: 'Họ tên và SĐT không hợp lệ.' });
  }
  if (phone !== cur.phone) {
    const dup = await dbGet('SELECT id, member_code FROM members WHERE phone = ? AND id != ?', [phone, id]);
    if (dup) return res.status(409).json({ error: `SĐT ${phone} đã thuộc về ${dup.member_code}.` });
  }

  await dbRun(
    `UPDATE members SET
      phone = ?, alt_phones = ?, full_name = ?, email = ?, birthday = ?, gender = ?,
      address = ?, area = ?, source_channel = ?, is_excluded = ?, exclusion_reason = ?,
      is_jcch = ?, jcch_company = ?,
      marketing_opt_in = ?, tags = ?, notes = ?, updated_at = datetime('now', '+7 hours')
     WHERE id = ?`,
    [
      phone,
      String(req.body?.alt_phones ?? cur.alt_phones ?? '').trim(),
      fullName,
      String(req.body?.email ?? cur.email ?? '').trim(),
      String(req.body?.birthday ?? cur.birthday ?? '').trim(),
      String(req.body?.gender ?? cur.gender ?? '').trim(),
      String(req.body?.address ?? cur.address ?? '').trim(),
      String(req.body?.area ?? cur.area ?? 'HCM').trim(),
      String(req.body?.source_channel ?? cur.source_channel ?? 'Store').trim(),
      req.body?.is_excluded !== undefined ? (req.body.is_excluded ? 1 : 0) : cur.is_excluded,
      String(req.body?.exclusion_reason ?? cur.exclusion_reason ?? '').trim(),
      req.body?.is_jcch !== undefined ? (req.body.is_jcch ? 1 : 0) : (cur.is_jcch || 0),
      String(req.body?.jcch_company ?? cur.jcch_company ?? '').trim(),
      req.body?.marketing_opt_in !== undefined ? (req.body.marketing_opt_in ? 1 : 0) : cur.marketing_opt_in,
      String(req.body?.tags ?? cur.tags ?? '').trim(),
      String(req.body?.notes ?? cur.notes ?? '').trim(),
      id,
    ]
  );

  const syncRes = await syncMemberTierAndVouchers(id);
  clearServerCache({ keepRawAnalytics: true });
  await logAudit(req, 'UPDATE_MEMBER', 'MEMBERSHIP', cur.member_code, `Cập nhật hồ sơ ${cur.member_code} — ${fullName}`);
  res.json({ ok: true, tier: syncRes.tier, vouchers_issued: syncRes.issued, vouchers_revoked: syncRes.revoked });
}));

membershipRouter.delete('/api/membership/customers/:id', requirePerm('membership.customers', 'delete'), wrap(async (req, res) => {
  const id = Number(req.params.id);
  const cur = await dbGet('SELECT member_code, full_name FROM members WHERE id = ?', [id]);
  if (!cur) return res.status(404).json({ error: 'Không tìm thấy khách hàng.' });
  await dbRun('DELETE FROM members WHERE id = ?', [id]);
  clearServerCache({ keepRawAnalytics: true });
  await logAudit(req, 'DELETE_MEMBER', 'MEMBERSHIP', cur.member_code, `Xóa hồ sơ thành viên ${cur.member_code} — ${cur.full_name}`);
  res.json({ ok: true });
}));

// ─── 5. LINK / UNLINK SLIP & SYNC FROM OPERATIONS ORDERS ───
membershipRouter.post('/api/membership/customers/:id/link-slip', requirePerm('membership.customers', 'update'), wrap(async (req, res) => {
  const id = Number(req.params.id);
  const slipNo = String(req.body?.slip_no || '').trim();
  if (!slipNo) return res.status(400).json({ error: 'Vui lòng nhập mã hóa đơn (No Slip).' });
  const member = await dbGet('SELECT id, member_code, full_name FROM members WHERE id = ?', [id]);
  if (!member) return res.status(404).json({ error: 'Không tìm thấy khách hàng.' });

  const existing = await dbGet(
    'SELECT ms.member_id, m.member_code, m.full_name FROM member_slips ms JOIN members m ON m.id = ms.member_id WHERE ms.slip_no = ?',
    [slipNo]
  );
  if (existing && existing.member_id !== id) {
    return res.status(409).json({ error: `Hóa đơn ${slipNo} đã được gắn cho ${existing.member_code} (${existing.full_name}).` });
  }

  const rcpt = await dbGet('SELECT sales_date, div_type, net_sales_incl FROM pos_receipts WHERE slip_no = ?', [slipNo]);
  const salesDate = rcpt?.sales_date || String(req.body?.sales_date || '').trim() || getVnIsoDate();
  const fallbackAmt = rcpt ? Math.round(num(rcpt.net_sales_incl)) : Math.round(num(req.body?.amount_incl));
  const isReturn = rcpt?.div_type === 'Return' || fallbackAmt < 0;

  await dbRun(
    `INSERT OR REPLACE INTO member_slips (member_id, slip_no, sales_date, channel, amount_incl_fallback, is_excluded, source, notes)
     VALUES (?, ?, ?, ?, ?, ?, 'manual', ?)`,
    [
      id,
      slipNo,
      salesDate,
      String(req.body?.channel || 'Store').trim(),
      fallbackAmt,
      req.body?.is_excluded ? 1 : 0,
      String(req.body?.notes || '').trim(),
    ]
  );

  const syncRes = await syncMemberTierAndVouchers(
    id,
    isReturn ? `Thu hồi tự động do đơn trả hàng (Return) ${slipNo}` : ''
  );

  clearServerCache({ keepRawAnalytics: true });
  await logAudit(
    req,
    'LINK_MEMBER_SLIP',
    'MEMBERSHIP',
    member.member_code,
    `Gắn hóa đơn ${slipNo}${isReturn ? ' [RETURN]' : ''} vào ${member.member_code} • Hạng ${syncRes.tier} (+${syncRes.issued}/-${syncRes.revoked} voucher)`
  );
  res.json({
    ok: true,
    slip_no: slipNo,
    matched_pos: Boolean(rcpt),
    is_return: isReturn,
    tier: syncRes.tier,
    points_12m: syncRes.points_12m,
    vouchers_issued: syncRes.issued,
    vouchers_revoked: syncRes.revoked,
  });
}));

// Quick-assign customer to any POS Transaction slip (syncs Membership + Auto-Voucher + Operations order)
membershipRouter.post('/api/membership/assign-slip-customer', wrap(async (req, res) => {
  await ensureMembershipSeeded();
  const slipNo = String(req.body?.slip_no || '').trim();
  if (!slipNo) return res.status(400).json({ error: 'Thiếu mã hóa đơn (Slip No.).' });

  const phone = normalizePhone(req.body?.phone);
  const fullName = String(req.body?.full_name || '').trim();
  const email = req.body?.email !== undefined ? String(req.body.email || '').trim() : undefined;
  const birthday = req.body?.birthday !== undefined ? String(req.body.birthday || '').trim() : undefined;
  const address = String(req.body?.address || '').trim();
  const area = String(req.body?.area || 'HCM').trim();
  const channel = String(req.body?.channel || 'Store').trim();
  const tags = req.body?.tags !== undefined ? String(req.body.tags || '').trim() : undefined;
  const memberNotes = req.body?.notes !== undefined ? String(req.body.notes || '').trim() : undefined;
  const isJcch = req.body?.is_jcch !== undefined ? (req.body.is_jcch ? 1 : 0) : undefined;
  const jcchCompany = req.body?.jcch_company !== undefined ? String(req.body.jcch_company || '').trim() : undefined;
  const isExcluded = req.body?.is_excluded !== undefined ? (req.body.is_excluded ? 1 : 0) : undefined;
  let memberId = Number(req.body?.member_id) || 0;

  let member = memberId ? await dbGet('SELECT * FROM members WHERE id = ?', [memberId]) : null;
  if (!member && phone && phone.length >= 8) {
    member = await dbGet('SELECT * FROM members WHERE phone = ?', [phone]);
  }

  let createdNewMember = false;
  if (!member) {
    if (!fullName || !phone || phone.length < 8) {
      return res.status(400).json({ error: 'Vui lòng nhập Họ tên và Số điện thoại hợp lệ (tối thiểu 8 chữ số).' });
    }
    const lastRow = await dbGet('SELECT MAX(id) as max_id FROM members');
    const memberCode = `BM-${String((Number(lastRow?.max_id || 0) + 1)).padStart(4, '0')}`;
    const regDate = getVnIsoDate();
    const ins = await dbRun(
      `INSERT INTO members (
        member_code, phone, full_name, email, birthday, address, area, source_channel,
        registered_date, is_excluded, exclusion_reason, is_jcch, jcch_company, tags, notes, created_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        memberCode,
        phone,
        fullName,
        email || '',
        birthday || '',
        address,
        area,
        channel,
        regDate,
        isExcluded ? 1 : 0,
        isExcluded ? 'Internal' : '',
        isJcch ? 1 : 0,
        jcchCompany || '',
        tags || '',
        memberNotes || '',
        req.user?.full_name || req.user?.email || 'sales',
      ]
    );
    member = await dbGet('SELECT * FROM members WHERE id = ?', [Number(ins.lastInsertRowid)]);
    createdNewMember = true;
  } else {
    const nextIsExcluded = isExcluded !== undefined ? isExcluded : (member.is_excluded || 0);
    await dbRun(
      `UPDATE members SET
        full_name = CASE WHEN ? != '' THEN ? ELSE full_name END,
        email = ?,
        birthday = ?,
        address = CASE WHEN ? != '' THEN ? ELSE address END,
        area = CASE WHEN ? != '' THEN ? ELSE area END,
        source_channel = CASE WHEN ? != '' THEN ? ELSE source_channel END,
        is_excluded = ?,
        exclusion_reason = CASE WHEN ? = 1 AND COALESCE(exclusion_reason,'') = '' THEN 'Internal' WHEN ? = 0 THEN '' ELSE exclusion_reason END,
        is_jcch = ?,
        jcch_company = ?,
        tags = ?,
        notes = ?,
        updated_at = datetime('now', '+7 hours')
       WHERE id = ?`,
      [
        fullName, fullName,
        email !== undefined ? email : (member.email || ''),
        birthday !== undefined ? birthday : (member.birthday || ''),
        address, address,
        area, area,
        channel, channel,
        nextIsExcluded,
        nextIsExcluded, nextIsExcluded,
        isJcch !== undefined ? isJcch : (member.is_jcch || 0),
        jcchCompany !== undefined ? jcchCompany : (member.jcch_company || ''),
        tags !== undefined ? tags : (member.tags || ''),
        memberNotes !== undefined ? memberNotes : (member.notes || ''),
        member.id,
      ]
    );
    member = await dbGet('SELECT * FROM members WHERE id = ?', [member.id]);
  }

  const rcpt = await dbGet('SELECT sales_date, div_type, net_sales_incl FROM pos_receipts WHERE slip_no = ?', [slipNo]);
  const salesDate = rcpt?.sales_date || getVnIsoDate();
  const fallbackAmt = rcpt ? Math.round(num(rcpt.net_sales_incl)) : 0;
  const isReturn = rcpt?.div_type === 'Return' || fallbackAmt < 0;

  // Check if slip was previously linked to another member so we can re-sync the previous member too
  const prevLink = await dbGet('SELECT member_id FROM member_slips WHERE slip_no = ?', [slipNo]);
  // Internal members still earn points & tiering for revenue tracking; only E-Voucher auto-issuance is blocked.
  await dbRun(
    `INSERT OR REPLACE INTO member_slips (member_id, slip_no, sales_date, channel, amount_incl_fallback, is_excluded, source, notes)
     VALUES (?, ?, ?, ?, ?, 0, 'tx_assign', '')`,
    [member.id, slipNo, salesDate, channel, fallbackAmt]
  );

  // Also sync customer info to Operations order (update if exists; auto-create if Delivery Order!)
  let syncedOrder = false;
  let createdOrder = false;
  const ord = await dbGet(`SELECT id, customer_name, customer_phone, address FROM orders WHERE invoice_no = ? AND status NOT IN ('Cancelled','Merged') ORDER BY id DESC LIMIT 1`, [slipNo]);
  const dt = await dbGet(`SELECT * FROM delivery_tracking WHERE slip_no = ?`, [slipNo]);
  const posSlip = await dbGet(`SELECT * FROM pos_slips WHERE slip_no = ?`, [slipNo]);
  const isDeliveryReq = Boolean(req.body?.is_delivery) || Boolean(dt);

  if (ord) {
    await dbRun(
      `UPDATE orders SET
        customer_name = ?,
        customer_phone = ?,
        address = CASE WHEN ? != '' THEN ? ELSE address END
       WHERE id = ?`,
      [fullName || member.full_name, phone || member.phone, address || member.address || '', address || member.address || '', ord.id]
    );
    syncedOrder = true;
  } else if (isDeliveryReq && !isReturn) {
    const src = dt || posSlip || {};
    const custPayTotal = num(src.delivery_cust_pay) + num(src.install_cust_pay);
    const reqInstall = num(src.install_cust_pay) > 0 ? 1 : 0;
    const isFree = num(src.delivery_cust_pay) === 0 ? 1 : 0;
    const insOrd = await dbRun(`
      INSERT INTO orders (
        invoice_no, order_date, delivery_date, customer_name, customer_phone, address, region,
        distance_km, carrier, tracking_no, source_warehouse, shipping_fee_3pl, customer_paid_fee,
        is_promo_free_ship, require_install, is_stairs, ktvs_json, status, install_status, notes
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    `, [
      slipNo,
      src.sales_day || salesDate || getVnIsoDate(),
      '',
      fullName || member.full_name,
      phone || member.phone,
      address || member.address || '',
      dt?.area || area || member.area || 'HCM',
      0,
      dt?.carrier_3pl || 'Ahamove',
      '',
      '9005',
      num(dt?.fee_3pl),
      custPayTotal,
      isFree,
      reqInstall,
      0,
      '[]',
      'New',
      reqInstall ? 'Chờ lắp đặt' : '',
      [dt?.note, src.items_summary ? `POS: ${src.items_summary}` : ''].filter(Boolean).join(' | '),
    ]);
    const newOid = Number(insOrd.lastInsertRowid);
    if (newOid > 0 && posSlip?.items_json) {
      try {
        const parsedItems = JSON.parse(posSlip.items_json);
        if (Array.isArray(parsedItems)) {
          for (const it of parsedItems) {
            const qty = Math.abs(num(it.qty));
            if (qty <= 0) continue;
            await dbRun(
              `INSERT INTO order_items (order_id, barcode, product_name, qty, source_warehouse) VALUES (?,?,?,?,?)`,
              [newOid, String(it.barcode || '').trim(), String(it.name || it.product_name || '').trim(), qty, '3001']
            );
          }
        }
      } catch { /* non-blocking */ }
    }
    syncedOrder = true;
    createdOrder = true;
  }

  const syncRes = await syncMemberTierAndVouchers(
    member.id,
    isReturn ? `Thu hồi tự động do đơn trả hàng (Return) ${slipNo}` : ''
  );
  if (prevLink && prevLink.member_id !== member.id) {
    await syncMemberTierAndVouchers(prevLink.member_id, `Chuyển hóa đơn ${slipNo} sang khách khác`);
  }

  clearServerCache({ keepRawAnalytics: true });
  await logAudit(
    req,
    'ASSIGN_SLIP_CUSTOMER',
    'MEMBERSHIP',
    member.member_code,
    `Gắn khách ${member.member_code} (${member.full_name} - ${member.phone}) cho hóa đơn ${slipNo}${isReturn ? ' [RETURN]' : ''}${syncedOrder ? ' + đồng bộ Ops' : ''}`
  );

  res.json({
    ok: true,
    created_new_member: createdNewMember,
    member_id: member.id,
    member_code: member.member_code,
    full_name: fullName || member.full_name,
    phone: phone || member.phone,
    is_return: isReturn,
    tier: syncRes.tier,
    points_12m: syncRes.points_12m,
    vouchers_issued: syncRes.issued,
    vouchers_revoked: syncRes.revoked,
    synced_order: syncedOrder,
    created_order: createdOrder,
  });
}));

membershipRouter.delete('/api/membership/customers/:id/slips/:slipNo', requirePerm('membership.customers', 'update'), wrap(async (req, res) => {
  const id = Number(req.params.id);
  const slipNo = String(req.params.slipNo || '').trim();
  await dbRun('DELETE FROM member_slips WHERE member_id = ? AND slip_no = ?', [id, slipNo]);
  const syncRes = await syncMemberTierAndVouchers(id, `Thu hồi tự động do gỡ hóa đơn ${slipNo}`);
  clearServerCache({ keepRawAnalytics: true });
  await logAudit(req, 'UNLINK_MEMBER_SLIP', 'MEMBERSHIP', String(id), `Gỡ hóa đơn ${slipNo} khỏi khách hàng #${id}`);
  res.json({ ok: true, tier: syncRes.tier, vouchers_revoked: syncRes.revoked });
}));

membershipRouter.post('/api/membership/sync-orders', requirePerm('membership.customers', 'update'), wrap(async (req, res) => {
  await ensureMembershipSeeded();
  const [orders, existingMembers, existingSlips] = await Promise.all([
    dbAll(`SELECT customer_name, customer_phone, address, region, channel, invoice_no, merged_invoices, order_date FROM orders WHERE status != 'Cancelled'`),
    dbAll('SELECT id, phone FROM members'),
    dbAll('SELECT slip_no FROM member_slips'),
  ]);
  const idByPhone = new Map(existingMembers.map(m => [m.phone, m.id]));
  const slipSet = new Set(existingSlips.map(s => s.slip_no));
  let maxIdRow = await dbGet('SELECT MAX(id) as max_id FROM members');
  let nextSeq = Number(maxIdRow?.max_id || 0) + 1;

  let addedMembers = 0;
  let addedSlips = 0;
  const touchedMemberIds = new Set();
  for (const o of orders) {
    const phone = normalizePhone(o.customer_phone);
    if (!phone || phone.length < 8) continue;
    let memberId = idByPhone.get(phone);
    if (!memberId) {
      const code = `BM-${String(nextSeq++).padStart(4, '0')}`;
      const ins = await dbRun(
        `INSERT OR IGNORE INTO members (member_code, phone, full_name, address, area, source_channel, registered_date, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'sync_orders')`,
        [code, phone, String(o.customer_name || `KH ${phone}`).trim(), String(o.address || '').trim(), String(o.region || 'HCM').trim(), String(o.channel || 'Store').trim(), String(o.order_date || getVnIsoDate()).slice(0, 10)]
      );
      if (ins.lastInsertRowid) {
        memberId = Number(ins.lastInsertRowid);
        idByPhone.set(phone, memberId);
        addedMembers += 1;
        touchedMemberIds.add(memberId);
      }
    }
    if (!memberId) continue;
    const rawSlips = `${o.invoice_no || ''} ${o.merged_invoices || ''}`.match(/3001\d{9,10}/g) || [];
    for (const sl of [...new Set(rawSlips)]) {
      if (slipSet.has(sl)) continue;
      await dbRun(
        `INSERT OR IGNORE INTO member_slips (member_id, slip_no, sales_date, channel, source) VALUES (?, ?, ?, 'Store', 'orders_sync')`,
        [memberId, sl, String(o.order_date || '').slice(0, 10)]
      );
      slipSet.add(sl);
      addedSlips += 1;
      touchedMemberIds.add(memberId);
    }
  }

  for (const mid of touchedMemberIds) {
    await syncMemberTierAndVouchers(mid);
  }

  clearServerCache({ keepRawAnalytics: true });
  await logAudit(req, 'SYNC_MEMBERSHIP_ORDERS', 'MEMBERSHIP', 'SYNC', `Đồng bộ từ Đơn hàng Operations: +${addedMembers} KH mới, +${addedSlips} hóa đơn mới`);
  res.json({ ok: true, added_members: addedMembers, added_slips: addedSlips });
}));

// ─── 6. HOME FURNITURE CARE & GIFT LOGS ───
membershipRouter.post('/api/membership/customers/:id/care-logs', requirePerm('membership.customers', 'update'), wrap(async (req, res) => {
  const id = Number(req.params.id);
  const rawType = String(req.body?.benefit_type || '').toUpperCase();
  const benefitType = (rawType === 'TET_GIFT' || rawType === 'GIFT') ? 'GIFT' : 'HOME_CARE';
  const benefitYear = Number(req.body?.benefit_year) || Number(getVnIsoDate().slice(0, 4));
  const serviceDate = String(req.body?.service_date || '').trim() || getVnIsoDate();
  await dbRun(
    `INSERT INTO member_care_logs (member_id, benefit_type, benefit_year, service_date, ktv_name, status, notes, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      benefitType,
      benefitYear,
      serviceDate,
      String(req.body?.ktv_name || '').trim(),
      String(req.body?.status || 'Completed').trim(),
      String(req.body?.notes || '').trim(),
      req.user.full_name || req.user.email,
    ]
  );
  clearServerCache({ keepRawAnalytics: true });
  await logAudit(req, 'LOG_MEMBER_BENEFIT', 'MEMBERSHIP', String(id), `Ghi nhận ${benefitType} (${benefitYear}) cho KH #${id}`);
  res.status(201).json({ ok: true });
}));

// ─── 6B. SELECTIVE ENRICHMENT FROM CUSTOMER INSIGHT (4 PERSISTENT ATTRIBUTES ONLY) ───
membershipRouter.post('/api/membership/customers/:id/enrich-from-insight', requirePerm('membership.customers', 'update'), wrap(async (req, res) => {
  const id = Number(req.params.id);
  const member = await dbGet('SELECT * FROM members WHERE id = ?', [id]);
  if (!member) return res.status(404).json({ error: 'Không tìm thấy khách hàng.' });

  const slips = await dbAll('SELECT slip_no FROM member_slips WHERE member_id = ?', [id]);
  const slipNos = slips.map(s => String(s.slip_no).trim()).filter(Boolean);
  if (!slipNos.length) {
    return res.json({ ok: true, matched_insights: 0, message: 'Khách hàng chưa có hóa đơn liên kết để đối chiếu Insight.' });
  }

  const ph = slipNos.map(() => '?').join(',');
  const insights = await dbAll(
    `SELECT customer_gender, customer_age_group, customer_segment, w_why, journey_outcome, sentiment_score, housing_type, interior_style, post_purchase_feedback_json
     FROM customer_insights WHERE invoice_no IN (${ph}) ORDER BY id DESC`,
    slipNos
  );
  if (!insights.length) {
    return res.json({ ok: true, matched_insights: 0, message: 'Chưa có dữ liệu Customer Insight khớp với hóa đơn của khách này.' });
  }

  let nextGender = member.gender || '';
  const tagSet = new Set(String(member.tags || '').split(',').map(x => x.trim()).filter(Boolean));
  const applied = [];

  for (const ci of insights) {
    if (!nextGender && ci.customer_gender) {
      nextGender = String(ci.customer_gender).trim();
      applied.push(`Giới tính: ${nextGender}`);
    }
    if (ci.customer_age_group) {
      const ageTag = String(ci.customer_age_group).trim();
      if (ageTag && !tagSet.has(ageTag)) { tagSet.add(ageTag); applied.push(`Độ tuổi: ${ageTag}`); }
    }
    if (ci.customer_segment) {
      const seg = String(ci.customer_segment).trim();
      if (seg && !tagSet.has(seg)) { tagSet.add(seg); applied.push(`Nhóm: ${seg}`); }
    }
    if (ci.housing_type) {
      const ht = String(ci.housing_type).trim();
      if (ht && !tagSet.has(ht)) { tagSet.add(ht); applied.push(ht); }
    }
    if (ci.interior_style) {
      const st = String(ci.interior_style).trim();
      if (st && !tagSet.has(st)) { tagSet.add(st); applied.push(st); }
    }
    const why = String(ci.w_why || '').toLowerCase();
    if (/nhà mới|tân gia|chuyển nhà/i.test(why)) tagSet.add('Tân gia / Nhà mới');
    else if (/quà tặng|tặng/i.test(why)) tagSet.add('Quà tặng');
    else if (/cải tạo|decor|trang trí/i.test(why)) tagSet.add('Decor / Cải tạo');

    // Post-purchase satisfaction summary (from post_purchase_feedback_json or sentiment_score)
    let fbStatus = '';
    if (ci.post_purchase_feedback_json) {
      try {
        const fb = JSON.parse(ci.post_purchase_feedback_json);
        const vals = Object.values(fb || {});
        if (vals.some(v => v === 'dissatisfied' || v === false || v === 'unhappy')) fbStatus = 'Cần CSKH ⚠';
        else if (vals.some(v => v === 'satisfied' || v === true || v === 'happy')) fbStatus = 'Hài lòng ✓';
      } catch { /* ignore */ }
    }
    if (!fbStatus) {
      const score = Number(ci.sentiment_score) || 0;
      if (score >= 4) fbStatus = 'Hài lòng ✓';
      else if (score > 0 && score <= 2) fbStatus = 'Cần CSKH ⚠';
    }
    if (fbStatus && !tagSet.has(fbStatus)) { tagSet.add(fbStatus); applied.push(fbStatus); }
  }

  const nextTags = Array.from(tagSet).join(', ');
  await dbRun(
    `UPDATE members SET gender = ?, tags = ?, updated_at = datetime('now', '+7 hours') WHERE id = ?`,
    [nextGender, nextTags, id]
  );

  clearServerCache({ keepRawAnalytics: true });
  await logAudit(req, 'ENRICH_MEMBER_INSIGHT', 'MEMBERSHIP', member.member_code, `Làm giàu hồ sơ ${member.member_code} từ ${insights.length} phiếu Insight (${applied.join(', ') || 'đã đầy đủ'})`);
  res.json({ ok: true, matched_insights: insights.length, gender: nextGender, tags: nextTags, applied });
}));

// ─── 7. VOUCHER CAMPAIGNS, ISSUANCE / REDEMPTION & ROI EFFECTIVENESS ANALYTICS ───
membershipRouter.get('/api/membership/vouchers', requirePerm('membership.vouchers', 'view'), wrap(async (_req, res) => {
  await ensureMembershipSeeded();
  const today = getVnIsoDate();
  const [vouchers, issuances, posReceipts, slipExclMap] = await Promise.all([
    dbAll('SELECT * FROM vouchers ORDER BY active DESC, id ASC'),
    dbAll(`
      SELECT mv.*, m.member_code, m.full_name, m.phone, v.name as voucher_name, v.discount_type, v.discount_value, v.min_order_vnd
      FROM member_vouchers mv
      JOIN members m ON m.id = mv.member_id
      JOIN vouchers v ON v.id = mv.voucher_id
      ORDER BY mv.id DESC
      LIMIT 500
    `),
    loadPosReceiptsLean(),
    loadPosSlipNetExclMap(),
  ]);

  const receiptRevExclBySlip = new Map();
  let storeTotalRevExcl = 0;
  let storeSalesSlips = 0;
  for (const r of posReceipts) {
    if (r.div_type === 'Sales' || r.div_type === 'Return') {
      const excl = calcNetSalesExcl(r.slip_no, r.net_sales_incl, slipExclMap);
      receiptRevExclBySlip.set(String(r.slip_no).trim(), excl);
      storeTotalRevExcl += excl;
      if (r.div_type === 'Sales') storeSalesSlips += 1;
    }
  }
  const storeAvgAovExcl = storeSalesSlips > 0 ? Math.round(storeTotalRevExcl / storeSalesSlips) : 0;

  const statsByVoucher = new Map();
  let totalIssued = 0;
  let totalAvailable = 0;
  let totalRedeemed = 0;
  let totalExpired = 0;
  let totalDiscountVnd = 0;
  const redeemedSlipRevMap = new Map();

  for (const mv of issuances) {
    const effStatus = mv.status === 'Available' && mv.expires_at && mv.expires_at < today ? 'Expired' : mv.status;
    mv.status = effStatus;
    const slipNo = String(mv.redeemed_slip_no || '').trim();
    const slipRevExcl = slipNo ? (receiptRevExclBySlip.get(slipNo) || 0) : 0;
    mv.redeemed_order_rev_excl = Math.round(slipRevExcl);

    const st = statsByVoucher.get(mv.voucher_id) || {
      issued: 0, available: 0, redeemed: 0, expired: 0, discount_vnd: 0, driven_rev_excl: 0,
    };
    st.issued += 1;
    totalIssued += 1;

    if (effStatus === 'Available') {
      st.available += 1;
      totalAvailable += 1;
    } else if (effStatus === 'Redeemed') {
      st.redeemed += 1;
      totalRedeemed += 1;
      const disc = Math.max(0, num(mv.discount_applied_vnd));
      st.discount_vnd += disc;
      totalDiscountVnd += disc;
      if (slipRevExcl > 0) {
        st.driven_rev_excl += slipRevExcl;
        if (slipNo && !redeemedSlipRevMap.has(slipNo)) redeemedSlipRevMap.set(slipNo, slipRevExcl);
      }
    } else if (effStatus === 'Expired') {
      st.expired += 1;
      totalExpired += 1;
    }
    statsByVoucher.set(mv.voucher_id, st);
  }

  let voucherDrivenRevExcl = 0;
  for (const v of redeemedSlipRevMap.values()) voucherDrivenRevExcl += v;
  voucherDrivenRevExcl = Math.round(voucherDrivenRevExcl);
  totalDiscountVnd = Math.round(totalDiscountVnd);

  const redemptionRatePct = totalIssued > 0 ? Number(((totalRedeemed / totalIssued) * 100).toFixed(1)) : 0;
  const wasteRatePct = totalIssued > 0 ? Number(((totalExpired / totalIssued) * 100).toFixed(1)) : 0;
  const roiX = totalDiscountVnd > 0 ? Number((voucherDrivenRevExcl / totalDiscountVnd).toFixed(1)) : 0;
  const costToRevPct = voucherDrivenRevExcl > 0 ? Number(((totalDiscountVnd / voucherDrivenRevExcl) * 100).toFixed(1)) : 0;
  const voucherAovExcl = redeemedSlipRevMap.size > 0 ? Math.round(voucherDrivenRevExcl / redeemedSlipRevMap.size) : 0;
  const aovUpliftPct = storeAvgAovExcl > 0 && voucherAovExcl > 0
    ? Number((((voucherAovExcl - storeAvgAovExcl) / storeAvgAovExcl) * 100).toFixed(1))
    : null;

  res.json({
    vouchers: vouchers.map(v => {
      const st = statsByVoucher.get(v.id) || {
        issued: 0, available: 0, redeemed: 0, expired: 0, discount_vnd: 0, driven_rev_excl: 0,
      };
      return {
        ...v,
        stats: {
          ...st,
          discount_vnd: Math.round(st.discount_vnd),
          driven_rev_excl: Math.round(st.driven_rev_excl),
          redemption_rate_pct: st.issued > 0 ? Number(((st.redeemed / st.issued) * 100).toFixed(1)) : 0,
          roi_x: st.discount_vnd > 0 ? Number((st.driven_rev_excl / st.discount_vnd).toFixed(1)) : 0,
        },
      };
    }),
    issuances,
    analytics: {
      total_issued: totalIssued,
      total_available: totalAvailable,
      total_redeemed: totalRedeemed,
      total_expired: totalExpired,
      redemption_rate_pct: redemptionRatePct,
      waste_rate_pct: wasteRatePct,
      total_discount_vnd: totalDiscountVnd,
      voucher_driven_rev_excl: voucherDrivenRevExcl,
      roi_x: roiX,
      cost_to_rev_pct: costToRevPct,
      voucher_aov_excl: voucherAovExcl,
      store_avg_aov_excl: storeAvgAovExcl,
      aov_uplift_pct: aovUpliftPct,
    },
  });
}));

membershipRouter.post('/api/membership/vouchers', requirePerm('membership.vouchers', 'create'), wrap(async (req, res) => {
  const code = String(req.body?.code || '').trim().toUpperCase().replace(/\s+/g, '-');
  const name = String(req.body?.name || '').trim();
  if (!code || !name) return res.status(400).json({ error: 'Vui lòng nhập Mã Voucher và Tên chương trình.' });

  const ins = await dbRun(
    `INSERT INTO vouchers (
      code, name, name_en, voucher_type, discount_type, discount_value, max_discount_vnd,
      min_order_vnd, target_tier, validity_days, valid_from, valid_to,
      usage_limit_total, usage_limit_per_member, stackable_with_tier, stackable_with_voucher,
      exclude_discount_30pct, max_total_discount_pct, active, description, created_by
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      code,
      name,
      String(req.body?.name_en || '').trim(),
      String(req.body?.voucher_type || 'CAMPAIGN').trim(),
      req.body?.discount_type === 'PERCENT' ? 'PERCENT' : 'FIXED',
      Math.max(0, num(req.body?.discount_value)),
      Math.max(0, num(req.body?.max_discount_vnd)),
      Math.max(0, num(req.body?.min_order_vnd)),
      String(req.body?.target_tier || 'ALL').trim(),
      Math.max(1, Math.round(num(req.body?.validity_days) || 60)),
      String(req.body?.valid_from || '').trim(),
      String(req.body?.valid_to || '').trim(),
      Math.max(0, Math.round(num(req.body?.usage_limit_total))),
      Math.max(1, Math.round(num(req.body?.usage_limit_per_member) || 1)),
      req.body?.stackable_with_tier === false ? 0 : 1,
      req.body?.stackable_with_voucher ? 1 : 0,
      req.body?.exclude_discount_30pct === false ? 0 : 1,
      Math.min(100, Math.max(1, num(req.body?.max_total_discount_pct) || 20)),
      req.body?.active === false ? 0 : 1,
      String(req.body?.description || '').trim(),
      req.user.full_name || req.user.email,
    ]
  );

  clearServerCache({ keepRawAnalytics: true });
  await logAudit(req, 'CREATE_VOUCHER', 'VOUCHER', code, `Tạo Voucher ${code} — ${name}`);
  res.status(201).json({ ok: true, id: Number(ins.lastInsertRowid), code });
}));

membershipRouter.put('/api/membership/vouchers/:id', requirePerm('membership.vouchers', 'update'), wrap(async (req, res) => {
  const id = Number(req.params.id);
  const cur = await dbGet('SELECT * FROM vouchers WHERE id = ?', [id]);
  if (!cur) return res.status(404).json({ error: 'Không tìm thấy Voucher.' });

  await dbRun(
    `UPDATE vouchers SET
      name = ?, name_en = ?, voucher_type = ?, discount_type = ?, discount_value = ?,
      max_discount_vnd = ?, min_order_vnd = ?, target_tier = ?, validity_days = ?,
      valid_from = ?, valid_to = ?, usage_limit_total = ?, usage_limit_per_member = ?,
      stackable_with_tier = ?, stackable_with_voucher = ?, exclude_discount_30pct = ?,
      max_total_discount_pct = ?, active = ?, description = ?, updated_at = datetime('now', '+7 hours')
     WHERE id = ?`,
    [
      String(req.body?.name ?? cur.name).trim(),
      String(req.body?.name_en ?? cur.name_en ?? '').trim(),
      String(req.body?.voucher_type ?? cur.voucher_type).trim(),
      req.body?.discount_type !== undefined ? (req.body.discount_type === 'PERCENT' ? 'PERCENT' : 'FIXED') : cur.discount_type,
      req.body?.discount_value !== undefined ? Math.max(0, num(req.body.discount_value)) : cur.discount_value,
      req.body?.max_discount_vnd !== undefined ? Math.max(0, num(req.body.max_discount_vnd)) : cur.max_discount_vnd,
      req.body?.min_order_vnd !== undefined ? Math.max(0, num(req.body.min_order_vnd)) : cur.min_order_vnd,
      String(req.body?.target_tier ?? cur.target_tier).trim(),
      req.body?.validity_days !== undefined ? Math.max(1, Math.round(num(req.body.validity_days))) : cur.validity_days,
      String(req.body?.valid_from ?? cur.valid_from ?? '').trim(),
      String(req.body?.valid_to ?? cur.valid_to ?? '').trim(),
      req.body?.usage_limit_total !== undefined ? Math.max(0, Math.round(num(req.body.usage_limit_total))) : cur.usage_limit_total,
      req.body?.usage_limit_per_member !== undefined ? Math.max(1, Math.round(num(req.body.usage_limit_per_member))) : cur.usage_limit_per_member,
      req.body?.stackable_with_tier !== undefined ? (req.body.stackable_with_tier ? 1 : 0) : cur.stackable_with_tier,
      req.body?.stackable_with_voucher !== undefined ? (req.body.stackable_with_voucher ? 1 : 0) : cur.stackable_with_voucher,
      req.body?.exclude_discount_30pct !== undefined ? (req.body.exclude_discount_30pct ? 1 : 0) : cur.exclude_discount_30pct,
      req.body?.max_total_discount_pct !== undefined ? num(req.body.max_total_discount_pct) : cur.max_total_discount_pct,
      req.body?.active !== undefined ? (req.body.active ? 1 : 0) : cur.active,
      String(req.body?.description ?? cur.description ?? '').trim(),
      id,
    ]
  );

  clearServerCache({ keepRawAnalytics: true });
  await logAudit(req, 'UPDATE_VOUCHER', 'VOUCHER', cur.code, `Cập nhật Voucher ${cur.code}`);
  res.json({ ok: true });
}));

membershipRouter.delete('/api/membership/vouchers/:id', requirePerm('membership.vouchers', 'delete'), wrap(async (req, res) => {
  const id = Number(req.params.id);
  const cur = await dbGet('SELECT code, name FROM vouchers WHERE id = ?', [id]);
  if (!cur) return res.status(404).json({ error: 'Không tìm thấy Voucher.' });
  await dbRun('DELETE FROM vouchers WHERE id = ?', [id]);
  clearServerCache({ keepRawAnalytics: true });
  await logAudit(req, 'DELETE_VOUCHER', 'VOUCHER', cur.code, `Xóa Voucher ${cur.code} — ${cur.name}`);
  res.json({ ok: true });
}));

// Assign voucher to a Tier Group OR specific member IDs (enforcing usage_limit_total & usage_limit_per_member)
membershipRouter.post('/api/membership/vouchers/:id/assign', requirePerm('membership.vouchers', 'update'), wrap(async (req, res) => {
  const voucherId = Number(req.params.id);
  const voucher = await dbGet('SELECT * FROM vouchers WHERE id = ?', [voucherId]);
  if (!voucher) return res.status(404).json({ error: 'Không tìm thấy Voucher.' });
  if (!voucher.active) return res.status(400).json({ error: 'Voucher đang tạm ngưng kích hoạt.' });

  const ds = await computeMembershipDataset();
  const mode = String(req.body?.mode || 'tier').trim(); // 'tier' | 'members'
  const targetTier = String(req.body?.target_tier || voucher.target_tier || 'ALL').trim();
  const memberIds = Array.isArray(req.body?.member_ids) ? req.body.member_ids.map(Number).filter(Boolean) : [];
  const qtyPerMember = Math.max(1, Math.min(5, Math.round(num(req.body?.qty_per_member) || 1)));

  let recipients = [];
  if (mode === 'members') {
    const idSet = new Set(memberIds);
    recipients = ds.profiles.filter(p => idSet.has(p.id) && !p.is_excluded);
  } else {
    recipients = ds.profiles.filter(p => !p.is_excluded && (targetTier === 'ALL' || p.tier === targetTier));
  }
  if (!recipients.length) {
    return res.status(400).json({ error: 'Không có khách hàng hợp lệ nào trong nhóm được chọn.' });
  }

  const existingRows = await dbAll('SELECT member_id FROM member_vouchers WHERE voucher_id = ?', [voucherId]);
  let totalAlready = existingRows.length;
  const countByMember = new Map();
  for (const r of existingRows) {
    countByMember.set(r.member_id, (countByMember.get(r.member_id) || 0) + 1);
  }

  const today = getVnIsoDate();
  const expiresAt = voucher.valid_to && voucher.valid_to >= today
    ? voucher.valid_to
    : addDaysIso(today, voucher.validity_days || 60);

  const toInsert = [];
  let seq = totalAlready + 1;
  const maxPerMember = Math.max(1, Number(voucher.usage_limit_per_member) || 1);
  const maxTotal = Number(voucher.usage_limit_total) || 0;

  for (const m of recipients) {
    const curCnt = countByMember.get(m.id) || 0;
    const canAdd = Math.min(qtyPerMember, Math.max(0, maxPerMember - curCnt));
    for (let k = 0; k < canAdd; k++) {
      if (maxTotal > 0 && totalAlready >= maxTotal) break;
      const serial = `${voucher.code}-${m.member_code}-${String(seq++).padStart(3, '0')}`;
      toInsert.push([
        m.id, voucher.id, voucher.code, serial, 'Available', today, expiresAt,
        req.user.full_name || req.user.email, String(req.body?.notes || '').trim(),
      ]);
      totalAlready += 1;
    }
    if (maxTotal > 0 && totalAlready >= maxTotal) break;
  }

  if (toInsert.length > 0) {
    await dbBulkWrite(
      'member_vouchers',
      ['member_id', 'voucher_id', 'voucher_code', 'serial_code', 'status', 'issued_at', 'expires_at', 'issued_by', 'notes'],
      toInsert,
      { mode: 'INSERT OR IGNORE' }
    );
  }

  clearServerCache({ keepRawAnalytics: true });
  await logAudit(req, 'ASSIGN_VOUCHER', 'VOUCHER', voucher.code, `Cấp phát ${toInsert.length} voucher ${voucher.code} (chế độ: ${mode === 'members' ? 'Cá nhân' : `Nhóm ${targetTier}`})`);
  res.json({ ok: true, issued_count: toInsert.length, skipped_count: recipients.length * qtyPerMember - toInsert.length });
}));

// Redeem a member voucher against a POS slip
membershipRouter.post('/api/membership/member-vouchers/:id/redeem', requirePerm('membership.vouchers', 'update'), wrap(async (req, res) => {
  const mvId = Number(req.params.id);
  const slipNo = String(req.body?.slip_no || '').trim();
  const discountApplied = Math.max(0, Math.round(num(req.body?.discount_applied_vnd)));
  const mv = await dbGet(`
    SELECT mv.*, v.stackable_with_voucher, v.min_order_vnd
    FROM member_vouchers mv JOIN vouchers v ON v.id = mv.voucher_id
    WHERE mv.id = ?
  `, [mvId]);
  if (!mv) return res.status(404).json({ error: 'Không tìm thấy voucher đã cấp.' });
  if (mv.status !== 'Available') return res.status(400).json({ error: `Voucher không ở trạng thái khả dụng (${mv.status}).` });
  const today = getVnIsoDate();
  if (mv.expires_at && mv.expires_at < today) return res.status(400).json({ error: `Voucher đã hết hạn (${mv.expires_at}).` });

  // Rule #7: Enforce non-stacking voucher rule on same slip_no
  if (slipNo && !mv.stackable_with_voucher) {
    const otherOnSlip = await dbGet(
      `SELECT serial_code FROM member_vouchers WHERE redeemed_slip_no = ? AND status = 'Redeemed' AND id != ?`,
      [slipNo, mvId]
    );
    if (otherOnSlip) {
      return res.status(400).json({
        error: `Hóa đơn ${slipNo} đã áp dụng voucher ${otherOnSlip.serial_code}. Theo thể lệ Benom 2027, mỗi đơn chỉ dùng 1 voucher (không cộng dồn).`,
      });
    }
  }

  await dbRun(
    `UPDATE member_vouchers SET status = 'Redeemed', redeemed_at = ?, redeemed_slip_no = ?, discount_applied_vnd = ? WHERE id = ?`,
    [today, slipNo, discountApplied, mvId]
  );

  clearServerCache({ keepRawAnalytics: true });
  await logAudit(req, 'REDEEM_VOUCHER', 'VOUCHER', mv.serial_code, `Sử dụng voucher ${mv.serial_code} trên đơn ${slipNo || '(tại quầy)'} (-${discountApplied.toLocaleString('vi-VN')} đ)`);
  res.json({ ok: true });
}));

membershipRouter.delete('/api/membership/member-vouchers/:id', requirePerm('membership.vouchers', 'update'), wrap(async (req, res) => {
  const mvId = Number(req.params.id);
  const mv = await dbGet('SELECT serial_code FROM member_vouchers WHERE id = ?', [mvId]);
  if (!mv) return res.status(404).json({ error: 'Không tìm thấy voucher.' });
  await dbRun('DELETE FROM member_vouchers WHERE id = ?', [mvId]);
  clearServerCache({ keepRawAnalytics: true });
  await logAudit(req, 'REVOKE_VOUCHER', 'VOUCHER', mv.serial_code, `Thu hồi voucher ${mv.serial_code}`);
  res.json({ ok: true });
}));

// ─── 8. EDITABLE TIER SCHEMA & 2027 PROGRAM POLICY ───
membershipRouter.get('/api/membership/policy', requirePerm('membership.policy', 'view'), wrap(async (_req, res) => {
  res.json(await loadMembershipPolicy());
}));

membershipRouter.put('/api/membership/policy', requirePerm('membership.vouchers', 'update'), wrap(async (req, res) => {
  const body = req.body || {};
  if (!Array.isArray(body.tiers) || body.tiers.length !== 4) {
    return res.status(400).json({ error: 'Bảng hạng thành viên phải gồm đủ 4 hạng (Bronze, Silver, Gold, Diamond).' });
  }
  const cleanPolicy = {
    title: String(body.title || DEFAULT_MEMBERSHIP_POLICY.title).trim(),
    subtitle: String(body.subtitle || DEFAULT_MEMBERSHIP_POLICY.subtitle).trim(),
    effective_date: String(body.effective_date || DEFAULT_MEMBERSHIP_POLICY.effective_date).trim(),
    vnd_per_point: Math.max(1000, Math.round(num(body.vnd_per_point) || 10000)),
    rolling_months: Math.max(1, Math.min(36, Math.round(num(body.rolling_months) || 12))),
    max_total_discount_pct: Math.min(100, Math.max(1, num(body.max_total_discount_pct) || 20)),
    exclude_discount_pct: Math.min(100, Math.max(0, num(body.exclude_discount_pct) || 30)),
    tiers: body.tiers.map((t, idx) => {
      const def = DEFAULT_MEMBERSHIP_POLICY.tiers[idx];
      const minSpend = Math.max(0, Math.round(num(t.min_spend_vnd)));
      const minPts = Math.max(0, Math.round(num(t.min_points)));
      return {
        code: String(t.code || def.code).trim(),
        min_spend_vnd: minSpend,
        min_points: minPts,
        order_discount_pct: Math.min(50, Math.max(0, num(t.order_discount_pct))),
        gift_voucher_text: String(t.gift_voucher_text ?? def.gift_voucher_text).trim(),
        birthday_text: String(t.birthday_text ?? def.birthday_text).trim(),
        birthday_discount_pct: Math.min(50, Math.max(0, num(t.birthday_discount_pct))),
        birthday_max_vnd: Math.max(0, Math.round(num(t.birthday_max_vnd))),
        home_care_text: String(t.home_care_text ?? def.home_care_text).trim(),
        home_care_per_year: Math.max(0, Math.round(num(t.home_care_per_year))),
        tet_gift_text: String(t.tet_gift_text ?? def.tet_gift_text).trim(),
        color: String(t.color || def.color).trim(),
      };
    }),
    notes_voucher: String(body.notes_voucher ?? DEFAULT_MEMBERSHIP_POLICY.notes_voucher).trim(),
    notes_order_discount: String(body.notes_order_discount ?? DEFAULT_MEMBERSHIP_POLICY.notes_order_discount).trim(),
    rules: Array.isArray(body.rules)
      ? body.rules
          .map(r => ({ title: String(r?.title || '').trim(), body: String(r?.body || '').trim() }))
          .filter(r => r.title || r.body)
      : DEFAULT_MEMBERSHIP_POLICY.rules,
  };

  await dbRun(
    `INSERT INTO schema_meta (key, value) VALUES ('membership_policy_2027', ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    [JSON.stringify(cleanPolicy)]
  );
  clearServerCache({ keepRawAnalytics: true });
  await logAudit(req, 'UPDATE_MEMBERSHIP_POLICY', 'MEMBERSHIP', 'POLICY_2027', `Cập nhật Hạng & Thể lệ Membership (${cleanPolicy.vnd_per_point.toLocaleString('vi-VN')}đ/điểm, ${cleanPolicy.rolling_months}T, ${cleanPolicy.rules.length} điều khoản)`);
  res.json({ ok: true, policy: cleanPolicy });
}));

membershipRouter.post('/api/membership/policy/reset', requirePerm('membership.vouchers', 'update'), wrap(async (req, res) => {
  await dbRun(`DELETE FROM schema_meta WHERE key = 'membership_policy_2027'`);
  clearServerCache({ keepRawAnalytics: true });
  await logAudit(req, 'RESET_MEMBERSHIP_POLICY', 'MEMBERSHIP', 'POLICY_2027', 'Khôi phục Hạng & Thể lệ Membership 2027 mặc định');
  res.json({ ok: true, policy: DEFAULT_MEMBERSHIP_POLICY });
}));
