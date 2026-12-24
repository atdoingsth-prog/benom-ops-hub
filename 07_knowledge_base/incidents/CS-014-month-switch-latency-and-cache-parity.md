# CS-014 — Độ trễ 5–10s khi chuyển tháng Sales/Operations & Thiếu `clearServerCache()` ở 3PL

- **Ngày:** 2026-12-24
- **Mức độ:** High (UX Latency & Stale Cache)
- **Phạm vi:** `posCache.mjs`, `salesOverview.mjs`, `salesPerformance.mjs`, `sales.mjs`, `dispatch.mjs`, `delivery3pl.mjs`, `allowance.mjs`, `StaffPerformancePanel.tsx`, `SalesBonusPanel.tsx`, `AllTransactionsOrdersPanel.tsx`, `DeliveryTrackingView.tsx`

## 1. Triệu chứng
- Chuyển đổi tháng hoặc khung thời gian (`Tuần / Tháng / Quý / Năm`, `3M / 6M / 1Y`) ở module Sales và Operations mất **5–10 giây** trên Render + Turso Cloud.
- Sửa/xóa/gộp bill 3PL ở `delivery3pl.mjs` đôi khi không phản ánh ngay khi đổi tháng quay lại trong 45s.

## 2. Nguyên nhân gốc (Root Causes)
1. **Cache Miss toàn bảng khi đổi kỳ:** `salesOverview.mjs` cache theo từng `(store, granularity, period, compare)` (45s) nhưng bên trong lại chạy `SELECT * FROM pos_receipts` (5,642 dòng × 32 cột) qua Turso HTTP mỗi lần đổi tháng; `getSlipContextForPerformance` cũng quét toàn bảng `pos_receipts` theo tuần.
2. **TTL ngắn & thiếu Server Cache ở 3 API mới:** `sales:perf:raw_base` chỉ giữ 60s; `/api/sales/staff-performance`, `/api/sales/bonus`, `/api/orders/all-transactions`, `/api/sales/performance` chưa có server result cache; `/api/delivery-tracking/:slipNo/detail` chạy `GROUP BY` toàn bộ `erp_snapshots` (8,832 dòng) mỗi lần mở 1 hóa đơn.
3. **3 lỗi Double-Fetch mới ở Frontend:** `StaffPerformancePanel.tsx`, `SalesBonusPanel.tsx` (kèm `{ force: true }` bỏ qua client cache), `AllTransactionsOrdersPanel.tsx` đều gọi `if (!month && res?.month) setMonth(res.month)` làm `useEffect` chạy 2 lần liên tiếp.
4. **Thiếu `clearServerCache()`:** 6 mutation routes trong `delivery3pl.mjs` (`merge`, `unmerge`, `push-to-order`, `POST/PUT/DELETE /api/delivery-tracking`) và `POST /api/orders/channels` trong `dispatch.mjs` chưa gọi `clearServerCache()`.

## 3. Khắc phục
- Tạo [posCache.mjs](../../app/server/lib/posCache.mjs) với **Shared Raw-Data Cache (TTL 15 phút)**: `loadPosReceiptsLean()` (chỉ 24 cột cần thiết), `loadLayer1Monthly3001()`, `loadProductNameLookup()` (thay `GROUP BY erp_snapshots` ở `/detail`).
- Bổ sung Server Result Cache (2–5 phút) cho `sales/performance`, `sales/overview`, `sales/staff-performance`, `sales/bonus`, `orders/all-transactions`, `delivery-tracking`, `allowance`; nâng `sales:perf:raw_base` lên 15 phút.
- Bổ sung đầy đủ `clearServerCache()` cho mọi mutation ở `delivery3pl.mjs` & `dispatch.mjs`.
- Xóa 3 lỗi double-fetch (`setMonth(res.month)`) và nâng client `cacheMs` lên `120000ms` (2 phút).
- Chuẩn hóa lại `GEMINI.md` (v2.3) và tạo bản đồ định tuyến nhanh `AGENTS.md` ở gốc dự án.
