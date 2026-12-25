import type { Lang } from '../i18n';

export const FRICTION_TAGS = [
  {
    code: 'cbm_vehicle_mismatch',
    labelVi: 'Không vừa CBM / Tách 2 xe',
    labelEn: 'CBM Mismatch / Split Trip',
    fixVi: 'Tính sẵn CBM & khối lượng từ Master Data trong Báo giá Vận chuyển để chọn đúng loại xe (Van / 500kg / 1T).',
    fixEn: 'Auto-calculate total CBM & weight from Master Data inside Shipping Quote to pick the right vehicle upfront.',
  },
  {
    code: 'narrow_stairs_heavy',
    labelVi: 'Cầu thang hẹp / Thang máy nhỏ',
    labelEn: 'Narrow Stairs / Small Lift',
    fixVi: 'Khảo sát lọt lòng thang máy & số tầng cho Sofa >= 1M8 / Bàn tròn Noma trước giao để cử đủ 3–4 nhân sự.',
    fixEn: 'Verify elevator dimensions & stair floors for Sofa >= 1.8m / Noma round table upfront to assign 3–4 staff.',
  },
  {
    code: 'driver_wait_traffic',
    labelVi: 'Chờ tài xế / Hủy chuyến / Kẹt xe',
    labelEn: 'Driver Delay / Traffic',
    fixVi: 'Luân chuyển trước hàng hẹn sáng từ Kho 9005 lên Office/Store 3001 từ hôm trước & mở rộng tài xế ngoài.',
    fixEn: 'Pre-move morning scheduled orders from DC 9005 to Store 3001 / Office the day prior & expand backup driver pool.',
  },
  {
    code: 'building_permit_missing',
    labelVi: 'Chưa ĐK tòa nhà / Khóa thang hàng',
    labelEn: 'Building Permit / Lift Hours',
    fixVi: 'Sales gửi nhắc nhở ĐK thang hàng & kiểm tra khung giờ khóa trưa (Q.2, Q.7, Vinhomes) trước 24h.',
    fixEn: 'Sales sends condo freight-lift permit reminder & checks midday lift-lock schedules 24h prior.',
  },
  {
    code: 'tools_power_shortage',
    labelVi: 'Thiếu đồ nghề / Khoan yếu / Xe kéo',
    labelEn: 'Weak Drill / Missing Tools',
    fixVi: 'Chuẩn hóa túi đồ nghề KTV: máy khoan búa bê tông, xe kéo gập 20L, kềm/tua vít/tắc kê trước khi xuất phát.',
    fixEn: 'Equip every KTV kit with a concrete hammer drill, compact 20L trolley, and full hand-tool checklist.',
  },
  {
    code: 'customer_absent_offhours',
    labelVi: 'Giao tối / Vắng nhà / Gửi sảnh',
    labelEn: 'Off-Hours / Lobby Drop',
    fixVi: 'Gọi xác nhận trước 1–2h cho đơn tối / khách nước ngoài; gửi kèm Video HDLR qua Zalo/WhatsApp nếu bàn giao tại sảnh.',
    fixEn: 'Call to confirm 1–2h prior for evening/expat deliveries; attach HDLR guide link on lobby drop-offs.',
  },
  {
    code: 'wrong_color_defect',
    labelVi: 'Sai màu / Vết dơ / Đổi trả',
    labelEn: 'Wrong Color / Stain / Return',
    fixVi: 'Đối chiếu barcode + ảnh tem màu thực tế trước khi xuất khỏi Kho 9005 để loại trừ giao nhầm biến thể.',
    fixEn: 'Verify SKU barcode & color label photo at DC 9005 dispatch staging before loading.',
  },
  {
    code: 'overstaffed_easy_install',
    labelVi: 'Dư nhân sự lắp đặt (dễ lắp)',
    labelEn: 'Overstaffed Simple Install',
    fixVi: 'Căn cứ Install Level trong Master Data để bố trí 1 KTV cho sản phẩm dễ lắp (bàn Cherish, ghế lẻ).',
    fixEn: 'Use Master Data Install Level to assign 1 technician instead of 2 for simple assemblies.',
  },
];

export const FRICTION_TAG_MAP = new Map(FRICTION_TAGS.map(f => [f.code, f]));

export const OUTCOME_META: Record<string, { labelVi: string; labelEn: string; cls: string }> = {
  smooth: { labelVi: 'Suôn sẻ', labelEn: 'Smooth', cls: 'bg-emerald-50 text-[#234E36] border-emerald-200' },
  minor_friction: { labelVi: 'Có trở ngại nhẹ', labelEn: 'Minor Friction', cls: 'bg-amber-50 text-amber-900 border-amber-200' },
  incident: { labelVi: 'Phát sinh sự cố', labelEn: 'Incident', cls: 'bg-red-50 text-[#9A2B26] border-red-200' },
  pending: { labelVi: 'Chờ bổ sung', labelEn: 'Pending Input', cls: 'bg-stone-100 text-[#6e5543] border-[#D6BCA5]' },
};

export interface LocalizedOption {
  value: string;
  labelVi: string;
  labelEn: string;
}

export const CHANNEL_OPTIONS: LocalizedOption[] = [
  { value: 'Vãng lai Store', labelVi: 'Vãng lai Store (Offline)', labelEn: 'Walk-in Store (Offline)' },
  { value: 'Instagram', labelVi: 'Instagram (Online)', labelEn: 'Instagram (Online)' },
  { value: 'Meta', labelVi: 'Meta / Facebook (Online)', labelEn: 'Meta / Facebook (Online)' },
  { value: 'Website Haravan', labelVi: 'Website Haravan (Online)', labelEn: 'Website Haravan (Online)' },
  { value: 'Zalo OA', labelVi: 'Zalo OA (Online)', labelEn: 'Zalo OA (Online)' },
  { value: 'Giới thiệu (Referral)', labelVi: 'Giới thiệu (Referral)', labelEn: 'Customer Referral' },
  { value: 'B2B / Thương mại', labelVi: 'B2B / Thương mại', labelEn: 'B2B / Commercial' },
  { value: 'Chưa rõ', labelVi: 'Chưa rõ', labelEn: 'Unspecified' },
];

export const HOUSING_OPTIONS: LocalizedOption[] = [
  { value: 'Chung cư cao cấp', labelVi: 'Chung cư cao cấp', labelEn: 'Luxury Condo' },
  { value: 'Chung cư / Căn hộ', labelVi: 'Chung cư / Căn hộ', labelEn: 'Standard Apartment' },
  { value: 'Nhà phố', labelVi: 'Nhà phố', labelEn: 'Townhouse' },
  { value: 'Văn phòng / Tiệm / Airbnb', labelVi: 'Văn phòng / Tiệm / Airbnb', labelEn: 'Office / Shop / Airbnb' },
  { value: 'Chưa rõ', labelVi: 'Chưa rõ', labelEn: 'Unspecified' },
];

export const SEGMENT_OPTIONS: LocalizedOption[] = [
  { value: 'Gia đình', labelVi: 'Gia đình', labelEn: 'Family Household' },
  { value: 'Độc thân / Sáng tạo / KOL', labelVi: 'Độc thân / Sáng tạo / KOL', labelEn: 'Single / Creative / KOL' },
  { value: 'Chủ kinh doanh / B2B', labelVi: 'Chủ kinh doanh / B2B', labelEn: 'Business Owner / B2B' },
  { value: 'Khách nước ngoài / Việt kiều', labelVi: 'Khách nước ngoài / Việt kiều', labelEn: 'Expat / Overseas Vietnamese' },
  { value: 'Chưa rõ', labelVi: 'Chưa rõ', labelEn: 'Unspecified' },
];

export const DRIVER_OPTIONS: LocalizedOption[] = [
  { value: 'Thiết kế & Màu sắc đồng bộ', labelVi: 'Thiết kế & Màu sắc đồng bộ', labelEn: 'Design & Color Harmony' },
  { value: 'So sánh Nitori / Muji / Moho', labelVi: 'So sánh Nitori / Muji / Moho', labelEn: 'Compared Nitori / Muji / Moho' },
  { value: 'Chất liệu & Độ bền', labelVi: 'Chất liệu & Độ bền', labelEn: 'Material & Wood Durability' },
  { value: 'Công năng & Lưu trữ', labelVi: 'Công năng & Lưu trữ', labelEn: 'Storage & Functionality' },
  { value: 'Giá & Khuyến mãi', labelVi: 'Giá & Khuyến mãi', labelEn: 'Price & Promotion' },
  { value: 'Chưa rõ', labelVi: 'Chưa rõ', labelEn: 'Unspecified' },
];

export const GENDER_OPTIONS: LocalizedOption[] = [
  { value: 'Chưa rõ', labelVi: 'Chưa rõ', labelEn: 'Unspecified' },
  { value: 'Nữ', labelVi: 'Nữ', labelEn: 'Female' },
  { value: 'Nam', labelVi: 'Nam', labelEn: 'Male' },
  { value: 'Cặp đôi / Gia đình', labelVi: 'Cặp đôi / Gia đình', labelEn: 'Couple / Family' },
  { value: 'Doanh nghiệp B2B', labelVi: 'Doanh nghiệp B2B', labelEn: 'B2B / Corporate' },
];

export const AGE_GROUP_OPTIONS: LocalizedOption[] = [
  { value: 'Chưa rõ', labelVi: 'Chưa rõ', labelEn: 'Unspecified' },
  { value: '< 25', labelVi: 'Dưới 25 tuổi (Gen Z)', labelEn: 'Under 25 (Gen Z)' },
  { value: '25–34', labelVi: '25 – 34 tuổi (Trẻ / Lập gia đình)', labelEn: '25 – 34 (Young Adults)' },
  { value: '35–44', labelVi: '35 – 44 tuổi (Gia đình / Sự nghiệp)', labelEn: '35 – 44 (Family / Career)' },
  { value: '45–54', labelVi: '45 – 54 tuổi (Trung niên)', labelEn: '45 – 54 (Mid-life)' },
  { value: '55+', labelVi: 'Từ 55 tuổi trở lên', labelEn: '55+ (Senior)' },
];

export const NATIONALITY_OPTIONS: LocalizedOption[] = [
  { value: 'Chưa rõ', labelVi: 'Chưa rõ', labelEn: 'Unspecified' },
  { value: 'Việt Nam', labelVi: 'Việt Nam', labelEn: 'Vietnamese' },
  { value: 'Hàn Quốc', labelVi: 'Hàn Quốc', labelEn: 'Korean' },
  { value: 'Nhật Bản', labelVi: 'Nhật Bản', labelEn: 'Japanese' },
  { value: 'Âu / Mỹ / Úc', labelVi: 'Âu / Mỹ / Úc', labelEn: 'Western / Expat' },
  { value: 'Việt kiều / Khác', labelVi: 'Việt kiều / Khác', labelEn: 'Overseas VN / Other' },
];

export const FREQUENCY_OPTIONS: LocalizedOption[] = [
  { value: 'Chưa rõ', labelVi: 'Chưa rõ', labelEn: 'Unspecified' },
  { value: 'Khách mới (Lần 1)', labelVi: 'Khách mới (Lần 1)', labelEn: 'First-time Buyer' },
  { value: 'Khách quay lại (2–3 lần)', labelVi: 'Khách quay lại (2–3 lần)', labelEn: 'Repeat (2–3 orders)' },
  { value: 'Khách VIP (4+ lần)', labelVi: 'Khách VIP (4+ lần)', labelEn: 'VIP / Loyal (4+ orders)' },
];

export const BUDGET_OPTIONS: LocalizedOption[] = [
  { value: 'Chưa rõ', labelVi: 'Chưa rõ', labelEn: 'Unspecified' },
  { value: '< 2 triệu', labelVi: 'Dưới 2 triệu (Decor / Nhỏ)', labelEn: '< 2M VND (Decor)' },
  { value: '2 – 5 triệu', labelVi: '2 – 5 triệu (Đơn lẻ)', labelEn: '2M – 5M VND' },
  { value: '5 – 15 triệu', labelVi: '5 – 15 triệu (Combo phòng)', labelEn: '5M – 15M VND (Room Set)' },
  { value: '15 – 35 triệu', labelVi: '15 – 35 triệu (Nội thất chính)', labelEn: '15M – 35M VND (Main Furniture)' },
  { value: '> 35 triệu', labelVi: 'Trên 35 triệu (Full căn hộ / B2B)', labelEn: '> 35M VND (Full Home / B2B)' },
];

export const STYLE_OPTIONS: LocalizedOption[] = [
  { value: 'Chưa rõ', labelVi: 'Chưa rõ', labelEn: 'Unspecified' },
  { value: 'Japandi / Nhật tối giản', labelVi: 'Japandi / Nhật tối giản', labelEn: 'Japandi / Minimalist' },
  { value: 'Warm Wood / Gỗ ấm', labelVi: 'Warm Wood / Gỗ ấm', labelEn: 'Warm Wood' },
  { value: 'Modern / Hiện đại', labelVi: 'Modern / Hiện đại', labelEn: 'Modern Contemporary' },
  { value: 'Scandinavian / Bắc Âu', labelVi: 'Scandinavian / Bắc Âu', labelEn: 'Scandinavian' },
  { value: 'Commercial / Văn phòng / Cafe', labelVi: 'Commercial / Văn phòng / Cafe', labelEn: 'Commercial / Office / Cafe' },
];

export const COMPETITOR_OPTIONS: LocalizedOption[] = [
  { value: 'Chưa rõ', labelVi: 'Chưa so sánh / Chưa rõ', labelEn: 'Not compared / Unspecified' },
  { value: 'Nitori', labelVi: 'Nitori', labelEn: 'Nitori' },
  { value: 'Muji', labelVi: 'Muji', labelEn: 'Muji' },
  { value: 'Moho', labelVi: 'Moho', labelEn: 'Moho' },
  { value: 'JYSK', labelVi: 'JYSK', labelEn: 'JYSK' },
  { value: 'IKEA / Xách tay', labelVi: 'IKEA / Xách tay', labelEn: 'IKEA / Imported' },
  { value: 'Nội thất xưởng / Khác', labelVi: 'Nội thất xưởng / Khác', labelEn: 'Local Workshop / Other' },
];

export interface PostPurchaseQuestion {
  key: string;
  team: 'product' | 'sales' | 'marketing';
  labelVi: string;
  labelEn: string;
  hintVi: string;
  hintEn: string;
}

export const POST_PURCHASE_QUESTIONS: PostPurchaseQuestion[] = [
  // Product Team
  {
    key: 'product_quality',
    team: 'product',
    labelVi: 'Chất lượng vật liệu & độ hoàn thiện',
    labelEn: 'Material quality & craftsmanship',
    hintVi: 'Độ chắc chắn, bề mặt gỗ/vải, không lỗi trầy xước',
    hintEn: 'Sturdiness, wood/fabric finish, defect-free',
  },
  {
    key: 'design_color_match',
    team: 'product',
    labelVi: 'Thiết kế & màu sắc giống thực tế',
    labelEn: 'Design & color match expectation',
    hintVi: 'Màu sắc, kích thước thực tế hợp không gian nhà',
    hintEn: 'Color & dimensions fit the room as expected',
  },
  {
    key: 'value_for_money',
    team: 'product',
    labelVi: 'Giá trị xứng đáng với tầm giá',
    labelEn: 'Value for money',
    hintVi: 'Cảm nhận mức giá hợp lý so với chất lượng & đối thủ',
    hintEn: 'Perceived value vs price & alternatives',
  },
  {
    key: 'packaging_guide',
    team: 'product',
    labelVi: 'Đóng gói an toàn & Hướng dẫn lắp đặt',
    labelEn: 'Safe packaging & assembly guide',
    hintVi: 'Thùng chắc chắn, đủ phụ kiện/ốc vít, dễ hiểu',
    hintEn: 'Sturdy box, complete hardware, clear manual',
  },
  // Sales Team
  {
    key: 'sales_consulting',
    team: 'sales',
    labelVi: 'Tư vấn sản phẩm & kích thước chính xác',
    labelEn: 'Accurate product & sizing advice',
    hintVi: 'Sales hiểu rõ công năng, gợi ý đúng nhu cầu',
    hintEn: 'Staff understood needs & recommended right fit',
  },
  {
    key: 'sales_attitude',
    team: 'sales',
    labelVi: 'Thái độ phục vụ & tốc độ phản hồi',
    labelEn: 'Service attitude & responsiveness',
    hintVi: 'Thân thiện, chuyên nghiệp tại Store / Zalo / IG',
    hintEn: 'Friendly & prompt at Store / Zalo / IG',
  },
  {
    key: 'delivery_communication',
    team: 'sales',
    labelVi: 'Thông báo lịch giao & phí rõ ràng',
    labelEn: 'Clear delivery schedule & fee notice',
    hintVi: 'Hẹn giờ minh bạch, không phát sinh bất ngờ',
    hintEn: 'Transparent slot & fees, no surprises',
  },
  // Marketing & Operations Experience
  {
    key: 'store_visual_online',
    team: 'marketing',
    labelVi: 'Trưng bày cửa hàng / Hình ảnh truyền thông',
    labelEn: 'Store display / Online visual content',
    hintVi: 'Không gian trưng bày đẹp, ảnh/bài đăng trung thực',
    hintEn: 'Inspiring store display & truthful online visuals',
  },
  {
    key: 'delivery_install_exp',
    team: 'marketing',
    labelVi: 'Trải nghiệm giao hàng, lắp đặt & dọn dẹp',
    labelEn: 'Delivery, installation & clean-up',
    hintVi: 'Đúng giờ, lắp gọn gàng, sạch sẽ sau bàn giao',
    hintEn: 'On-time, neat assembly & tidy handover',
  },
];

const CI_EN_LOOKUP = new Map<string, string>(
  [
    ...CHANNEL_OPTIONS,
    ...HOUSING_OPTIONS,
    ...SEGMENT_OPTIONS,
    ...DRIVER_OPTIONS,
    ...GENDER_OPTIONS,
    ...AGE_GROUP_OPTIONS,
    ...NATIONALITY_OPTIONS,
    ...FREQUENCY_OPTIONS,
    ...BUDGET_OPTIONS,
    ...STYLE_OPTIONS,
    ...COMPETITOR_OPTIONS,
  ].map(o => [o.value, o.labelEn])
);

export function ciLabel(val: string | undefined | null, lang: Lang): string {
  const s = String(val || '').trim();
  if (!s) return lang === 'en' ? 'Unspecified' : 'Chưa rõ';
  if (lang === 'en') return CI_EN_LOOKUP.get(s) || s;
  return s;
}
