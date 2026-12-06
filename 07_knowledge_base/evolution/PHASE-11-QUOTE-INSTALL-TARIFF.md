---
id: PHASE-11
category: evolution
date: 2026-12-05
status: active
---
# Phase 11: Báo giá Vận chuyển — Loại bỏ Xe Ba Gác & Áp dụng Biểu phí Lắp đặt / Vận chuyển Khách hàng (Update 5/8/2026)

## 1. Thay đổi nghiệp vụ & Giao diện
1. **Loại bỏ option `Ahamove Xe Ba Gác` (`aha_bagac` / `TRICYCLE`):**
   - Gỡ bỏ `aha_bagac` khỏi `DEFAULT_SHIPPING_CONFIG.vehicles` và bỏ `TRICYCLE` khỏi `VehicleCategory` trong `app/src/utils/shippingCalculator.ts`.
   - Khi merge cấu hình Cloud DB cũ (`mergeShippingConfig`) hoặc phục hồi draft `localStorage` cũ (`loadQuoteDraft`), `aha_bagac` tự động bị loại trừ khỏi danh sách Ahamove (cả phương án phù hợp lẫn danh sách loại trừ) và khỏi modal `TariffSettingsModal.tsx`.
2. **Thay thế mục Phí phụ cấp KTV bằng Biểu phí Lắp đặt & Vận chuyển Khách hàng theo Sản phẩm (`Update 5/8/2026`):**
   - Bổ sung `DEFAULT_CUSTOMER_PRODUCT_FEES` (48 nhóm SKU: Chair `100k/50k`, Dining Table `250k/100k`, Desk `150k/100k`, Shelves `150k–200k/100k`, Sofa `500k/100k`, Sofa Table `150k/100k`, Stool `100k/50k`, Wall Shelf `35k–100k/50k`, Ottoman `100k/0–50k`, Armchair `300k/100k`, Mirror `100k/100k`, Utility Items & Cushions/Textile `20k–40k/đơn`, Lamp `150k–200k/0`) và hàm `resolveCustomerProductFee()` trong `shippingCalculator.ts`.
   - Tuyệt đối **giữ nguyên `products.p_installation`** làm phụ cấp nội bộ KTV cho module Điều phối / Phụ cấp (`AllowanceView`, `HandoverModal`, `BM-03/04`); màn hình Báo giá (`ShippingQuotePanel.tsx`) dùng `install_fee_unit` và `customer_ship_fee_unit` từ biểu phí khách hàng.
   - Bổ sung `DEFAULT_ORDER_VALUE_POLICY` & `evaluateOrderValuePolicy()` theo khu vực và giá trị đơn hàng: TP.HCM (cũ) `≥50tr` miễn phí ship, `30–<50tr` `800k`, `20–<30tr` `500k`, `<20tr` theo biểu phí cơ bản; khu vực khác không hỗ trợ lắp đặt.
   - Cập nhật `TariffSettingsModal.tsx` (mục 5) cho phép Admin/Editor chỉnh sửa và lưu trực tiếp `customerProductFees` và `orderValuePolicy` lên Cloud DB (`/api/shipping/tariffs`).

## 2. Kiểm thử (`GEMINI.md`)
- `npx tsc --noEmit`: 0 lỗi.
- `npm run build`: 0 cảnh báo circular chunk (`ShippingQuotePanel` 79.70 kB / 22.26 kB gzip, `TariffSettingsModal` lazy 13.47 kB / 3.85 kB gzip).
- `LEAK_COUNT=0` trong `dist/assets/*.js`.
- Kiểm thử trình duyệt tại `http://localhost:3005/#orders`: xác nhận Be-There Mirror tính `Lắp đặt/SP = 100.000 đ` (thay thế `60.000 đ` phụ cấp KTV), bảng `Biểu phí Khách hàng` đổi đúng theo mốc `35.000.000 đ` (`800.000 đ`) và ngoài TP.HCM (`Không hỗ trợ lắp đặt`), tab `Ahamove` và modal `TariffSettingsModal` không còn `Xe Ba Gác`, 0 lỗi console/network.
