---
id: PHASE-12
category: evolution
date: 2026-12-06
status: active
---
# Phase 12: Tái cấu trúc Master Data (648 SKU CSV + CRUD), Chuyển P_Handling & P_Install sang Allowance, & Liên kết Kho vận / Aging Stock

## 1. Phạm vi & Thay đổi chính
1. **Schema & Import 648 SKU Master Data (`app/server/db.mjs`, `app/server/scripts/import_master_data_csv.mjs`):**
   - Nâng cấp `SCHEMA_VERSION = '2026-12-06-v1'` với 30 cột bổ sung trên `products` (`product_id`, `image_url`, `barcode_owner`, `version_vn/en`, `launching_time`, `sub_family`, `material`, `color`, `volume_ml`, `description`, `moq`, `packing_qty`, `number_of_ctn`, `gross_weight_g`, `box_type`, `carton_artwork`, `has_label`, `has_hangtag`, `test_qc_report`, `compliance_notes`, `product_brief`, `product_photo_link`, `lifecycle_status`, `dev_progress_pct`, `shelf_life`, `country`, `cbm_m3`, `product_type`, `pos_status`) + 4 index (`category`, `product_family`, `product_type`, `pos_status`).
   - Nạp toàn bộ 648 SKU từ CSV Master Data (`199 Hàng sản xuất` + `449 Traffic Builder`), tuyệt đối **giữ nguyên** `p_handling`, `p_installation`, `install_level`, `max_stack` và kích thước thùng `box_w/d/h_cm` đã hiệu chuẩn.
2. **Tách `P_Handling` & `P_Install` sang Tab mới trong Allowance:**
   - Thêm API `GET /api/allowance/rates` & `PUT /api/allowance/rates/:barcode` (chỉ sửa `p_handling`, `install_level`, `p_installation`, ghi Audit Log `ALLOWANCE`).
   - Xây dựng `AllowanceRatesPanel.tsx` (lazy) và tích hợp tab `Định mức P_Handling & P_Install` trong `AllowanceView.tsx`.
3. **Master Data UI đầy đủ CRUD + Từ điển Tên SP:**
   - Bổ sung `GET /api/master/products/summary`, `POST /api/master/products`, `PUT /api/master/products/:barcode` (ADMIN/EDITOR), `DELETE /api/master/products/:barcode`, `POST /api/master/products/import-csv`.
   - Xây dựng `ProductMasterFormModal.tsx` (lazy, 4 tab, Thêm/Sửa đầy đủ 60+ trường, không chứa `P_Handling`/`P_Install`) và `ProductNamingDictPanel.tsx` (lazy, từ điển collection benom).
4. **Liên kết hai chiều Master Data ↔ Kho vận / Aging Stock:**
   - `buildAgingReport` tự động gắn `master_category`, `product_family`, `sub_family`, `product_type`, `pos_status` từ Master Data và trả về tổng hợp `by_master_category`, `by_product_family`.
   - `AgingStockPanel.tsx` có thêm chế độ `Theo Master Category`, bộ lọc cascading `Master Category` / `Product Family` / `Product Type`, nút chuyển nhanh `Master Data →` và trong `AgingPoHistoryModal` có nút `Mở Master Data →`. Ngược lại `MasterDataView.tsx` có nút `Aging →` và `Xem Aging Stock theo Category →`.

## 2. Kiểm thử (`GEMINI.md`)
- `npx tsc --noEmit`: 0 lỗi.
- `npm run build`: 0 cảnh báo circular chunk (`AllowanceRatesPanel`, `ProductMasterFormModal`, `ProductNamingDictPanel` tách chunk lazy).
- `LEAK_COUNT=0` trong `dist/assets/*.js`.
- Kiểm thử API CRUD (`POST/PUT/DELETE` SKU test + cleanup) & Browser UI tại `http://localhost:3005`.
