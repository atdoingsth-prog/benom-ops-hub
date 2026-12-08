---
id: PHASE-08
category: evolution
date: 2026-12-03
status: active
---
# Phase 08: Aging Stock (3001 & 9005), Warehouse & ERP Restructure, Stacked Inventory Chart, 3PL Multi-Period & Supplier Directory

## 1. Mục tiêu & Phạm vi
1. **Aging Stock (3001 & 9005) + Tái cấu trúc Warehouse & ERP:**
   - Đổi tên phân hệ `Kho 9005 & ERP` → `Kho vận & ERP` (`Warehouse & ERP`).
   - Phân luồng tách bạch: `Kho 9005 (DC)` (Phiếu NK/XK, Tồn kho 9005, Max Stack, Đối soát Toàn Nhất), `Store 3001` (`Store3001WarehousePanel.tsx` lazy), `Aging Stock (3001 & 9005)` (`AgingStockPanel.tsx` lazy), `Nạp ERP CSV`, và `Kho Ngũ Kim (KTV)`.
   - Tính năng **Aging Stock FIFO** chuẩn hóa **6 mốc** (`≤3M`, `4–6M`, `7–12M`, `13–24M`, `25–36M`, `>36M`) qua 4 cấp truy vấn (`Tổng hợp Store` → `Layer 1` → `Category Code` → `Chi tiết Barcode FIFO`), có thanh tab và thẻ KPI click lọc trực tiếp danh sách hàng tồn theo từng mốc tuổi (`≤ 3M`, `4–6M`, `7–12M`, `13–24M`, `25–36M`, `> 36M`), lọc theo nhóm `Tất cả SKU` / `Nội thất & Hàng lớn (DC 9005 / L18)`, hiển thị từng đợt nhập FIFO (`fifo_batches`) và truy vết ngày phiếu nhập / số PO từ `erp_purchase_receipts`, click vào từng dòng Barcode để mở modal chi tiết & lịch sử PO (`AgingPoHistoryModal.tsx` lazy, `GET /api/warehouse/aging-stock/barcode-history` tổng hợp `erp_purchase_receipts`, `purchase_orders`, `erp_snapshots` 16 tháng và `warehouse_slips`), hỗ trợ nạp CSV (`Stock_Age_*` & `PurchasSlipDetail_*`) và xuất Excel 4 sheet (`GET /api/warehouse/aging-stock`, `/import`, `/purchase-receipts/import`, `/export`).
2. **Biểu đồ Tổng Quan Tồn Kho Chồng 3001 + 9005:**
   - Bổ sung truy vấn `close_cst_9005` theo từng tháng vào `GET /api/dashboard` và dựng cột chồng `inv3001M` (`#D6BCA5`) + `inv9005M` (`#224B85`) kèm đường `salesM` (`#3B281A`) trong `DashboardView.tsx`.
3. **Báo cáo 3PL (POS) Đa Kỳ (`3M`, `6M`, `1Y`, `ALL`):**
   - Nâng cấp `buildDeliveryReport(monthFilter)` trong `app/server/index.mjs` và thanh chọn nhanh `3 Tháng / 6 Tháng / 1 Năm / Tất cả` trong `DeliveryTrackingView.tsx`.
   - Nạp thêm 3 tháng POS T10–T12/2025 nâng tổng dải dữ liệu 3PL lên 14 tháng (`2025-10` → `2026-11`).
4. **Hoàn thiện Việt–Anh (`EN`) trên Dashboard & Drilldown:**
   - Chuẩn hóa toàn bộ nhãn tiếng Anh còn sót (`Cost (M VND)`, `Qty (Stock)`, `Warehouse 9005 — Inventory Lookup & Charts`, `Store 3001 — Inventory Lookup & Charts`, `Open 9005 Details`, `Open 3001 Details`, `All`, tooltips, `Wh9005DrilldownPanel.tsx`, `Store3001DrilldownPanel.tsx`).
5. **Danh bạ Hồ sơ Nhà Cung Cấp trong Merchandise & PO:**
   - Bổ sung 33 cột hồ sơ chuẩn `Bảng Thông Tin CSV` vào bảng `partners` (5 nhóm: Company Profile, Sales Dept, Accounting Dept, Terms & Conditions, VND Bank Account).
   - Xây dựng `SupplierDirectoryPanel.tsx` (lazy) cùng CRUD API `/api/merchandise/suppliers*`, nạp CSV chuẩn RFC-4180 đa dòng (`import-csv`), xuất Excel và nút `Lập PO` điền sẵn sang `PurchaseOrdersPanel`.
   - **Chuẩn hóa 26 NCC & địa chỉ sau sáp nhập (`SCHEMA_VERSION = '2026-12-08-v1'`, 2026-12-08):** Bổ sung 6 cột mới trên `partners` (`sub_code`, `name_en`, `contract_signed_date`, `order_channel`, `shelf_life_req`, `notes`), đồng bộ 26 NCC chuẩn (`app/server/scripts/import_suppliers_202612.mjs` + gói `app/server/seeds/suppliers_202612.json.gz` tự seed vào Turso Cloud), giữ nguyên dữ liệu PIC KD/Kế toán cũ, dọn placeholder trùng `SUP-1`, hỗ trợ cả 2 định dạng CSV khi nạp từ UI.

## 2. Dữ liệu & Schema Parity
- **SQLite / Turso Migration (`SCHEMA_VERSION = '2026-12-03-v6'`):**
  - Bảng mới: `stock_aging_snapshots`, `stock_aging_items` (kèm cột `qty_le3`, `qty_4_6`, `amt_le3`, `amt_4_6`), `erp_purchase_receipts` (+ 5 indexes).
  - Cột mới trên `erp_snapshots`: `category_code`, `layer1`, `layer2`, `layer3`, `layer4`.
  - Cột mới trên `partners`: 31 cột thông tin pháp lý, nhân sự Sales/Kế toán, điều khoản, ngân hàng VNĐ + seed 8 NCC chính từ `Bảng Thông Tin CSV` & 4 NCC mới từ `PurchasSlip`.
- **Backfill (`app/server/scripts/import_phase08_data.mjs`):**
  - Kho 9005 ERP `202509..202612` (`16` tháng / `1,660` dòng; `202612` đạt `109` SKU, `1,943` sp, `2,938.5M`), Store 3001 ERP `202509..202612` (`16` tháng / `7,164` dòng kèm `category_code` & `layer1..4`).
  - `erp_purchase_receipts`: nạp 208 dòng từ `PurchasSlipDetail_260135_20261203183215.csv` (`2026-09-11` → `2026-12-03`, `147` SKU).
  - Động cơ **Pure ERP FIFO** tính trực tiếp theo từng đợt nhập hàng tháng từ tháng khai trương (`202509`, `open_qty = 0`) theo đúng đẳng thức Kohnan `OB + Income - Sales + Adj = CB` với 6 mốc (`0..3M`, `4..6M`, `7..12M`, `13..24M`, `25..36M`, `>36M`, trong đó `≤3M + 4–6M = ≤6M` chuẩn Kohnan). Đối chiếu `202610` khớp chính xác 100% báo cáo Excel (`3001`: `1,707.5M` = `62.3% / 34.4% / 3.3%`; `9005`: `2,436 sp / 3,225.4M` = `29.4% / 52.4% / 18.2%`).
  - POS 3PL T10–T12/2025 (`14` tháng tổng cộng từ `2025-10` đến `2026-11`).
  - **Cập nhật nền Aging Stock `202611` (`app/server/scripts/import_aging_202611.mjs`, 2026-12-07):** Nạp báo cáo FIFO chuẩn Kohnan kỳ `202611` vào `stock_aging_items` & `stock_aging_snapshots` (Kho `9005`: `1,947` sp / `2,952.7M`; Store `3001`: `10,360` sp / `2,136.2M` kèm 4 SKU âm; Tổng hợp: `12,307` sp / `5,088.9M`), đồng bộ 7 SKU chênh lệch `-29` sp trên `erp_snapshots` `3001` `202611` khớp đầu kỳ `202612`, và nâng cấp `POST /api/warehouse/aging-stock/import` để tự động tái dựng `stock_aging_snapshots` 6 mốc (`≤3M`, `4–6M`, `7–12M`, `13–24M`, `25–36M`, `>36M`) mỗi khi nạp CSV Barcode FIFO.
- **Admin & Audit Parity:** Cập nhật `GET /api/admin/system-status`, `GET /api/admin/backup` (`erp_purchase_receipts`) và bộ lọc `AGING_STOCK` trong `AuditLogModal.tsx`.

## 3. Kiểm thử (`GEMINI.md`)
- `npx tsc --noEmit`: 0 lỗi.
- `npm run build`: 0 cảnh báo circular chunk; các panel mới tách lazy chunks (`Store3001WarehousePanel` 2.94 kB, `AgingStockPanel` 6.65 kB, `SupplierDirectoryPanel` 6.60 kB gzip).
- `LEAK_COUNT=0` trong `dist/assets/*.js`.
- API & Browser UI verify trên `http://localhost:3005` ở cả hai chế độ VI & EN.
