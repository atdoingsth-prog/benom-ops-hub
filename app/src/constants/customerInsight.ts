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
  { value: 'Vãng lai Store', labelVi: 'Vãng lai Store', labelEn: 'Walk-in Store' },
  { value: 'Instagram / Meta', labelVi: 'Instagram / Meta', labelEn: 'Instagram / Meta' },
  { value: 'Zalo OA', labelVi: 'Zalo OA', labelEn: 'Zalo OA' },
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

const CI_EN_LOOKUP = new Map<string, string>(
  [...CHANNEL_OPTIONS, ...HOUSING_OPTIONS, ...SEGMENT_OPTIONS, ...DRIVER_OPTIONS].map(o => [o.value, o.labelEn])
);

export function ciLabel(val: string | undefined | null, lang: Lang): string {
  const s = String(val || '').trim();
  if (!s) return lang === 'en' ? 'Unspecified' : 'Chưa rõ';
  if (lang === 'en') return CI_EN_LOOKUP.get(s) || s;
  return s;
}
