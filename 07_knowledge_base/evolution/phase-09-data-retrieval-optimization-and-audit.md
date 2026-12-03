---
id: PHASE-09
category: evolution
phase: 09
date: 2026-12-03
commits: []
modules: [architecture, dashboard, warehouse, merchandise, delivery3pl, warranty, kb]
status: completed
---
# Giai đoạn 09 — Tối Ưu Pipeline Đọc/Trích Xuất Dữ Liệu, Ẩn Chi Tiết Theo Nhu Cầu & Lưu Sơ Đồ Quy Trình

## Những gì đã tối ưu & chuẩn hóa
1. **Thiết kế & lưu chuẩn quy trình + 2 sơ đồ Mermaid ([DATA-RETRIEVAL-PIPELINE.md](../architecture/DATA-RETRIEVAL-PIPELINE.md)):**
   - Sơ đồ luồng Cache 4 tầng (`Browser Coalescing` → `Gzip` → `Server Canonical TTL Cache` → `Indexed Turso SQLite`) & Auto-Invalidation khi ghi.
   - Sơ đồ Progressive Disclosure 4 cấp (**Tier 0 → Tier 3**) giúp ẩn dữ liệu nặng khi chưa truy xuất.
2. **Backend (`app/server/index.mjs`):**
   - Thêm `?include_items=0|1` + `getAgingAvailableMonths()` cho `/api/warehouse/aging-stock`.
   - Thêm `?summary=1` + endpoint chi tiết `GET /api/merchandise/suppliers/:code` (đặt sau `/export`) + cache 60s cho Danh bạ NCC.
   - Chuyển `POST /api/warehouse/purchase-receipts/import` sang disk streaming (`uploadDisk` + `readline` 64 KB + `finally` unlink).
   - Bổ sung TTL server cache (45s) cho `/api/purchase-orders`, `/api/warranty`, `/api/qc-returns`, `/api/bm03`, `/api/bm04`, `/api/support-logs`, `/api/spare-parts` và canonical dual-cache cho `/api/delivery-tracking`.
3. **Frontend — Ẩn dữ liệu khi không truy xuất & xóa Double-Fetch:**
   - `DashboardView.tsx`: Mặc định thu gọn bảng **Hàng Bán Chạy** và **Chậm Luân Chuyển 30/60/90N** thành thanh tóm tắt KPI; thu gọn cảnh báo Tồn âm / Châm hàng xuống Top 5 + nút mở rộng.
   - `AgingStockPanel.tsx`: Tải `include_items=0` ở màn Layer 1/Category/Summary, chỉ tải mảng Barcode FIFO khi user mở tab `Barcode (FIFO)`; thêm nút ẩn/hiện biểu đồ; chặn double-fetch lần đầu.
   - `SupplierDirectoryPanel.tsx`: Danh sách chỉ tải `?summary=1`; khi bấm `Chi tiết / Sửa` mới hydrate đủ 40+ trường từ `/:code`.
   - `DeliveryTrackingView.tsx`: Chặn double-fetch khi đồng bộ `LATEST` → tháng mới nhất.
4. **Sửa 4 lỗi logic (`CS-012`):** Chống trùng mã `SUP-*` + batch import NCC; lookup Aging metadata đa kho/đa tháng; chặn double-fetch mount trên Aging & 3PL.
