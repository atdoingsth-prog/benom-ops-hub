---
id: CS-011
category: incident
date: 2026-11-29
severity: Medium
modules:
  - app/server/index.mjs
  - app/src/views/DashboardView.tsx
  - app/src/views/DeliveryTrackingView.tsx
  - app/src/api.ts
---

# CS-011: KPI Tổng Quan Vận Hành (`DashboardView`) lệch với Báo Cáo Theo Dõi 3PL (`DeliveryTrackingView`)

## 1. Triệu chứng
Trên Production (2026-11-29), khi so sánh hai màn hình cùng theo dõi giao hàng & cước 3PL:
- **Báo Cáo Vận Hành → Theo dõi 3PL (Tất cả các tháng 2026):** `210 đơn`, Thực chi 3PL `17.716.769 đ`, Khách thanh toán `31.037.500 đ`.
- **Tổng Quan Vận Hành (`DashboardView`):** `Tổng Đơn Giao & Lắp: 185`, `Chi Phí Ship 3PL: 16.341.769 đ`, `Khách đóng: 33.819.000 đ` — dù thẻ `Chi Phí Ship 3PL` bấm vào sẽ mở thẳng sang màn hình Báo cáo 3PL.

## 2. Nguyên nhân gốc rễ
1. **Sai nguồn dữ liệu trên thẻ `Chi Phí Ship 3PL`:** `GET /api/dashboard` lấy cả hai thẻ KPI từ bảng `orders` (Điều phối & BM-01) thay vì lấy tổng hợp cước 3PL từ bảng `delivery_tracking` (nguồn chính thức từ POS `transaction_detail_*.csv`).
2. **Khác phạm vi nghiệp vụ giữa `orders` và `delivery_tracking`:**
   - `delivery_tracking` chứa toàn bộ hóa đơn POS năm 2026 có dòng phí giao/lắp hoặc Freeship (bao gồm ~45 hóa đơn POS nhỏ / phiếu hoàn điều chỉnh âm chưa đẩy sang `orders`).
   - `orders` chứa các đơn điều phối thực tế từ 2025–2026 (bao gồm 17 đơn lịch sử 2025 không có trong `delivery_tracking` 2026) và không bị trừ các phiếu hoàn âm POS trên cột `customer_paid_fee`.
   - Ngoài ra `orderStats` thiếu điều kiện `AND merged_into_order_id IS NULL` so với `GET /api/orders`.
3. **Lỗ hổng đồng bộ 2 chiều cước phí:** Cả `PUT /api/orders/:id` và `PUT /api/delivery-tracking/:slipNo` dùng điều kiện `CASE WHEN ? > 0`, nên khi sửa phí 3PL về `0` sẽ không đồng bộ sang bảng còn lại; đồng thời `PUT /api/delivery-tracking/:slipNo` chưa đồng bộ `customer_paid_fee` ngược sang `orders`.

## 3. Biện pháp khắc phục
- **Backend (`app/server/index.mjs`):**
  - Bổ sung truy vấn `tracking3plStats` trực tiếp từ `delivery_tracking` ngay trong Batch 1 `Promise.all` của `GET /api/dashboard` (**0 thêm Turso RTT**), dùng cùng quy tắc gộp master/child như `buildDeliveryReport('ALL')`.
  - Bổ sung `AND merged_into_order_id IS NULL` cho `orderStats` để khớp 100% với `X-Total-Count` của `GET /api/orders`.
  - Vá đồng bộ 2 chiều trong `PUT /api/orders/:id` và `PUT /api/delivery-tracking/:slipNo` để hỗ trợ đồng bộ cả giá trị `0` và đồng bộ `customer_paid_fee` khi chỉnh sửa phí khách đóng trên 3PL.
- **Frontend (`DashboardView.tsx`, `DeliveryTrackingView.tsx`, `api.ts`):**
  - Tách nhãn rõ ràng: Thẻ 1 là `Đơn Điều Phối & Lắp` (bảng `orders` / BM-01), Thẻ 2 là `Chi Phí Ship 3PL (POS)` đọc từ `tracking3plStats` (hiển thị khớp 100% Thực chi 3PL, Khách đóng & số đơn POS).
  - Thêm `NavIntent.delivery3plMonth` để khi bấm Thẻ 2 từ Tổng Quan sẽ mở thẳng Báo cáo 3PL ở chế độ `ALL` (`Tất cả các tháng (2026)`).

## 4. Bài học phòng ngừa
- Bất kỳ KPI card nào trên Dashboard có `onNavigate(...)` sang một module chuyên biệt phải truy vấn **cùng bảng nguồn (Single Source of Truth)** và mở đúng bộ lọc mặc định tương ứng với con số hiển thị trên thẻ.
