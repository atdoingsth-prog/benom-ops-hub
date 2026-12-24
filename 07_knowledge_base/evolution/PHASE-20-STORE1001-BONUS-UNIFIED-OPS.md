---
id: PHASE-20
category: evolution
date: 2026-12-24
commits: d9eca8c..3d603f8 (+ v2.3 Latency & PM Audit P1-P7)
modules: [dashboard, sales, orders, delivery3pl, warehouse, merchandise, admin]
status: active
---
# Phase 20: Store 1001 Pop-up, Sales Staff Bonus, Unified Orders + 3PL & v2.3 Performance/PM Audit Hardening

## 1. Bối cảnh & Mục tiêu
Sau khi hoàn thiện bộ Product Develop v2.2 (`fe521bb`), hệ thống **benom hub** mở rộng liên tiếp qua 7 sprint nghiệp vụ lớn (`d9eca8c..3d603f8`) và hoàn tất đợt **PM + Technical Audit v2.3** để giải quyết triệt để độ trễ chuyển tháng/kỳ (5–10s → `< 50 ms`) cùng 7 hạng mục chuẩn hóa kiến trúc (`P1`–`P7`).

## 2. Các nâng cấp nghiệp vụ chính (`d9eca8c..3d603f8`)
1. **Quick CSV Upload Dock & Drag-and-Drop (`d9eca8c`, `1f8d841`, `2416489`):**
   - Nút nạp nhanh nổi (Floating CSV Dock) & Modal kéo-thả cho 3 nguồn POS/ERP cốt lõi (`Journal Transaction`, `Journal Transaction_Detail`, `Inventory 9005/3001`), bỏ bộ lọc định dạng cứng trên Windows Explorer.
2. **Store 1001 Pop-up — AEON Mall Bình Tân (`1f8d841`):**
   - Tách tồn kho vật lý Pivot Scan (`store_1001_stock`) và đối chiếu với ERP gộp Store 3001, đồng thời tách doanh thu POS Terminal 20 (nay cấu hình động qua `schema_meta.pos_terminal_store_map`).
3. **Net Sale excl. Tax, Staff KPI & All Transactions (`821fb9c`, `4347e31`):**
   - Bổ sung phân tích **Hiệu suất Nhân viên / Thu ngân** (Doanh thu chưa VAT, KPI Target, Chiết khấu, Drill-down theo hóa đơn/ngành hàng), bộ lọc 5 chiều (`Family`, `Product Type`, `Category`, `Supplier`, `Channel`), bảng **Tất cả giao dịch** 3 tầng SKU và checklist Feedback khách hàng.
4. **Quy chế Thưởng Nhân viên (`BEN-SAL-Bonus-v1.0`, `2a1378b`):**
   - Triển khai đầy đủ 7 bước quy chế: Trần doanh thu `< 1 tỷ` (-VAT), Tiêu chí 1 (Hóa đơn ≥ 5M/15M/25M/35M +VAT cho Store Team khi DT CH ≥ 110% MoM), Tiêu chí 2 (Quỹ tập thể BENOM -VAT chia đều), Khóa kỳ `423 Locked` (`sales_bonus_periods`), Biên bản minh bạch Form 5 & 5 biểu mẫu in A4 gửi ACC.
5. **Flattened Product Department UX (`7e652eb`):**
   - Đưa toàn bộ 6 phân hệ con của Product (`PO`, `Safety Stock`, `AP & Contracts`, `Clearance RACI #5`, `NPD RACI #1`, `Suppliers`) ra thẳng màn hình Home ngang hàng với `Master & HDLR` (7 tiles trực tiếp).
6. **Unified Orders + 3PL Operations (`3d603f8`):**
   - Gộp trải nghiệm Điều phối Đơn hàng & Báo cáo 3PL trong cùng 1 không gian làm việc với thanh Auto-Search đồng bộ, bộ lọc Giao hàng và chế độ hiển thị song song (`both` / `orders` / `3pl`).

## 3. Đợt tối ưu độ trễ & Chuẩn hóa kiến trúc v2.3 (`CS-014` + `P1`–`P7`)
- **Độ trễ chuyển tháng/kỳ (`CS-014`):** Xây dựng Shared 15-min Raw-Data Cache tại `app/server/lib/posCache.mjs` (`loadPosReceiptsLean`, `loadPosSlipNetExclMap`, `loadLayer1Monthly3001`, `loadProductNameLookup`, `sales:perf:raw_base`), sửa 3 lỗi double-fetch trên FE và vá 6 route thiếu `clearServerCache()` → thời gian chuyển tháng giảm từ **5–10s xuống 4–40 ms** (0 Turso RTT).
- **P1 — Chuẩn hóa Doanh thu chưa VAT:** Ưu tiên `pos_slips.net_sales_excl_tax` thực tế từ POS qua `calcNetSalesExcl()` và gom hằng dự phòng `DEFAULT_VAT_RATE = 1.08` tập trung tại `posCache.mjs` (đồng nhất cho Sales Bonus, Staff Performance, All Transactions, Sales Overview, Delivery 3PL).
- **P2 — Mapping Store 1001 động:** Thay thế toàn bộ điều kiện cứng `pos_terminal IN ('20','020')` bằng bảng ánh xạ `schema_meta('pos_terminal_store_map')`, chuẩn hóa `store_code` ngay khi import CSV và backfill dữ liệu cũ trong `initDb()`.
- **P3 — Tách 4 file monolith:**
  - `sales.mjs` (1.960 → 705 dòng) tách thêm `salesInsightRoutes.mjs` & `salesBonusRoutes.mjs`.
  - `warehouse.mjs` (2.433 → 905 dòng) tách thêm `warehouseAgingRoutes.mjs` & `store1001Routes.mjs`.
  - `SalesBonusPanel.tsx` tách 5 form in A4 sang `app/src/lib/salesBonusPrint.ts`.
  - `OrdersDispatchView.tsx` tách 2 modal tạo/sửa đơn sang `app/src/components/OrderFormModals.tsx` (lazy-loaded).
- **P4 — Lưu trữ an toàn script cũ:** Di chuyển `04_apps_script/*.gs` → `99_archive/04_apps_script/` và 5 script one-off `app/server/scripts/import_*.mjs` → `app/server/scripts/archive/` (giữ nguyên `import_master_data_csv.mjs` vì `master.mjs` gọi `importMasterCsvRows()` ở runtime).
- **P5 & P7 — Đồng bộ KB & Workspace Skills:** Cập nhật `SOD-MODULE-MATRIX.md`, lưu trữ `BACKEND-MODULARIZATION-ROADMAP.md`, tạo 2 skill chuyên biệt `.gemini/skills/benom-release-gate` & `.gemini/skills/benom-turso-perf`, và cập nhật `AGENTS.md`.
- **P6 — Dọn 3 index thừa:** Xóa an toàn `idx_warehouse_slips_ref_invoice`, `idx_delivery_tracking_month`, `idx_erp_store_month` (schema `2026-12-24-v29`).
