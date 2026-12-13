---
id: CS-013
category: incident
date: 2026-12-13
severity: High
modules: [warehouse, delivery3pl, sales, dashboard, db]
status: resolved
---
# CS-013: Upload CSV 9005/3001/transaction_detail > 60s, Mất Invalidate Cache & Double-Fetch Module Sales

## 1. Triệu chứng
1. Nạp file CSV ERP (`9005`, `3001`) hoặc `transaction_detail` (`upload-pos`) qua Turso Cloud mất > 60 giây (trong khi import vào Google Sheets < 10 giây).
2. Sau khi nạp `transaction_detail` ở Báo cáo 3PL, dữ liệu `/api/delivery-tracking` và KPI Dashboard bị trễ tới 45 giây mới cập nhật; nạp CSV ERP không xóa sạch dữ liệu cũ nếu file chứa nhiều hơn 1 cặp `(Store, Month)`, và chọn lại cùng file bị trình duyệt bỏ qua sự kiện `onChange`.
3. Mở phân hệ `Sales & Insight` (Phase 14–15) kích hoạt 3 request cùng lúc (`/api/sales/insights` dù đang đứng ở tab `performance`, cộng thêm 2 lần gọi `/api/sales/performance` do `setPeriod(res.period)` kích hoạt lại `useEffect`).
4. Trong `DashboardView`, nút `+ Nạp file ERP CSV` không trỏ thẳng vào tab `erp`, và nút `Đặt hàng NCC` chưa kiểm tra `canDo(user, 'merchandise', 'view')`.

## 2. Nguyên nhân gốc rễ
- **Backend Turso RTT:** Các route CSV cũ chạy `await dbBatch(100 câu INSERT đơn lẻ)` nối tiếp từng 100 dòng → file 5.000–10.000 dòng phát sinh 50–100+ HTTPS round-trip tuần tự lên Turso Cloud.
- **Payload CSV gốc cồng kềnh:** File ERP 69 cột (70% dòng tồn = 0) và `transaction_detail` nặng 15–25 MB phải đẩy toàn bộ qua mạng trước khi lọc.
- **Cache & SQL bounds:** `upload-pos` quên gọi `clearServerCache()`; `sales.mjs` dùng `WHERE invoice_no IN (${ph})` không chia lô (`batchQueryByIds`) dễ đụng giới hạn `999/32766` bind params khi dữ liệu lớn.

## 3. Khắc phục đã áp dụng
- [app/server/db.mjs](../../app/server/db.mjs): Bổ sung `dbBulkWrite()` gom đa dòng `INSERT ... VALUES (...),(...)` (tối đa ~400 dòng/câu lệnh × 4 câu lệnh = ~1.600 dòng mỗi round-trip) và bổ sung index `idx_pos_slips_month`, `idx_erp_store_month`.
- [app/src/lib/csvPrecompact.ts](../../app/src/lib/csvPrecompact.ts): Lazy-load tiền xử lý CSV ngay trên trình duyệt cho `9005`/`3001` (lọc giữ đúng 21 cột và bỏ dòng 0 phát sinh) & `transaction_detail` (giữ đúng 9 cột và bỏ dòng `Delete`) giúp giảm dung lượng upload 10x–30x.
- [app/server/routes/warehouse.mjs](../../app/server/routes/warehouse.mjs), [app/server/routes/delivery3pl.mjs](../../app/server/routes/delivery3pl.mjs), [app/server/routes/sales.mjs](../../app/server/routes/sales.mjs): Chuyển toàn bộ 5 luồng import CSV sang `dbBulkWrite()`, xóa đủ mọi cặp `(target_month, store_code)` trong `erp/upload`, bổ sung `clearServerCache()` ở `upload-pos`, dùng `batchQueryByIds()` ở `sales.mjs`.
- [app/src/views/SalesView.tsx](../../app/src/views/SalesView.tsx), [app/src/components/SalesPerformancePanel.tsx](../../app/src/components/SalesPerformancePanel.tsx), [app/src/views/DashboardView.tsx](../../app/src/views/DashboardView.tsx), [app/src/views/WarehouseErpView.tsx](../../app/src/views/WarehouseErpView.tsx), [app/src/views/DeliveryTrackingView.tsx](../../app/src/views/DeliveryTrackingView.tsx): Gỡ double-fetch, lazy-load tab `insight`, deep-link thẳng `subTab: 'erp'` / `wh9005Sub: 'stock'`, reset file input và force-reload sau upload.

## 4. Kiểm chứng
- `npx tsc --noEmit` (0 errors), `npm run build` (0 circular chunk warnings), `LEAK_COUNT=0`.
- `test_hardening.mjs`, `test_rbac_and_dedup.mjs`, `bench_perf.mjs`, và benchmark upload 5.000 dòng ERP + 10.000 dòng `transaction_detail` đều pass.
