---
id: CS-012
category: incident
date: 2026-12-03
severity: high
modules: [warehouse, aging-stock, merchandise, suppliers, delivery3pl]
tags: [double-fetch, aging-stock, suppliers, import-csv, collision, streaming, cache]
commits: []
status: resolved
---
# CS-012 — Lỗi Double-Fetch Khi Mở Aging/3PL, Trùng Mã `SUP-*` Khi Import NCC & Tải Dư Payload FIFO

## Triệu chứng & Các Lỗi Phát Hiện Trong Đợt Review 2026-12-03
1. **Trùng mã `SUP-201+` & ghi vòng lặp tuần tự khi import CSV NCC (`POST /api/merchandise/suppliers/import-csv`):**
   - Biến `nextSupSeq` được khởi tạo cứng ở `200`. Nếu bảng `partners` đã từng tạo sẵn `SUP-201`, `SUP-202` qua form hoặc lần import trước, lần import tiếp theo tiếp tục sinh `SUP-201` và kích hoạt `ON CONFLICT(code) DO UPDATE` **ghi đè lên NCC khác**, đồng thời chạy `await dbRun` từng dòng gây chậm trên Turso.
2. **Mất `category_code` & `layer1` cho cửa hàng thứ hai khi import CSV Aging đa kho (`POST /api/warehouse/aging-stock/import`):**
   - Lookup `erp_snapshots` chỉ lọc `WHERE store_code = ? AND target_month = ?` cho 1 `storeDetected` đầu tiên, nên các dòng của Store còn lại trong cùng file không lấy được metadata `category_code`/`layer1`.
3. **Double-fetch & double-cache miss khi mở `AgingStockPanel` và `DeliveryTrackingView`:**
   - Khi mở lần đầu (`month = ''` ở Aging hoặc `month = 'LATEST'` ở 3PL), sau khi nhận response chứa `report_month`/`month` thực tế, component gọi `setMonth(...)` làm `useEffect([month])` kích hoạt gọi API **lần thứ hai liên tiếp** trên khóa cache khác nhau (`DEFAULT` vs `202612`).
4. **Tải thừa hàng trăm object FIFO & 40 trường pháp lý NCC ngay khi chưa mở chi tiết:**
   - Mở tab Aging mặc định ở `Theo Layer 1` vẫn tải toàn bộ mảng `items` (kèm `fifo_batches`, `recent_receipts`); mở Danh bạ NCC vẫn tải trọn 43 cột DB cho cả bảng.
   - `POST /api/warehouse/purchase-receipts/import` vẫn đọc file vào RAM qua `upload.single('file')` thay vì stream như ERP/POS CSV.

## Nguyên nhân gốc
- Các component đồng bộ state URL/filter từ response API mà không đánh dấu ref bỏ qua nhịp render kế tiếp.
- Khởi tạo sequence `SUP-*` không quét max ID hiện hữu trong DB.
- API danh sách và API chi tiết chưa tách `summary=1` / `include_items=0`.

## Giải pháp đã áp dụng
1. Quét toàn bộ `/^SUP-(\d+)$/i` trong `existingPartners` để đặt `nextSupSeq = Math.max(200, maxExisting)` và gom writes qua `dbBatch(100)`.
2. Truy vấn metadata `erp_snapshots` cho **toàn bộ** `storesSet` × `monthsSet` trong file Aging CSV và đánh key `${store_code}:${target_month}:${barcode}`.
3. Chuẩn hóa **Canonical Cache Key** (`getAgingAvailableMonths()` + `aging:full:${resolvedMonth}:${store}`, và dual-cache `delivery:LATEST` + `delivery:${report.month}`), kết hợp `lastFetchedKeyRef` / `resolvedMonthRef` ở Frontend để loại bỏ 100% double-fetch.
4. Tách `include_items=0|1` cho Aging Stock, `?summary=1` + `GET /api/merchandise/suppliers/:code` cho Danh bạ NCC, chuyển `purchase-receipts/import` sang `uploadDisk` + `readline`, và thu gọn mặc định các bảng chi tiết trên `DashboardView`.

## Quy tắc phòng ngừa cho Agent
- Tuân thủ nghiêm [DATA-RETRIEVAL-PIPELINE.md](../architecture/DATA-RETRIEVAL-PIPELINE.md) khi viết mới `useEffect` đồng bộ bộ lọc mặc định, endpoint danh sách, hoặc import CSV sinh mã tự động.
