---
id: PHASE-21
category: evolution
date: 2026-12-24
modules: [orders, warehouse, delivery3pl, allowance, opex, admin]
status: active
---
# Phase 21: Nâng Cấp Operations (OTIF · Cycle Count 3001 · 3PL >15% · Cut-off Mùng 02) & Brand Admin / OPEX (RACI #6)

## 1. Phạm vi triển khai (benom hub 30-Day Roadmap — Tuần 3)
Hoàn thiện 2 khối trọng điểm theo ưu tiên của Brand Manager:

### A. Nâng cấp Operations, Kho 9005/3001, 3PL & Phụ cấp KTV
1. **Điều phối — OTIF thực tế & Cân tải KTV (`dispatch.mjs`, `OrdersDispatchView.tsx`, `OrderFormModals.tsx`):**
   - Bổ sung 2 cột additive `promised_date` & `completed_at` trên bảng `orders` (tự động ghi nhận `completed_at` khi chuyển trạng thái `Done` hoặc ký hoàn tất `BM-01`/`BM-05`, backfill dữ liệu lịch sử).
   - Endpoint `GET /api/orders/otif-summary` (cache 60s) tính **OTIF %** tổng & tháng hiện tại, gắn cảnh báo đơn quá hạn cam kết / sát hạn hôm nay–mai và bảng **Cân tải lịch KTV 7 ngày tới**.
2. **Kho Store 3001 — Phiếu Kiểm kê nhanh (`cycleCountRoutes.mjs`, `Store3001CycleCountPanel.tsx`):**
   - Thêm 2 bảng `store_cycle_counts` & `store_cycle_count_items` + tab **Kiểm kê nhanh (Cycle Count)** (lazy-loaded) ngay trong `Store3001WarehousePanel`.
   - Nút 1 chạm **"Tạo phiếu từ Tồn Âm ERP"** (hoặc tồn thấp ≤ 2 / chọn SKU tay), tự động nạp `erp_qty` & `unit_cost` từ `erp_snapshots` Store 3001 mới nhất, tính chênh lệch thực tế, khóa chốt phiếu và xuất Excel điều chỉnh ERP gửi ACC.
3. **3PL — Cảnh báo lệch cước > 15% (`delivery3pl.mjs`, `DeliveryTrackingView.tsx`):**
   - Tự động đối chiếu `fee_3pl` thực tế với `shipping_tariffs` (theo quãng đường `distance_km` từ đơn liên kết hoặc trung vị biểu cước từng hãng 3PL), tự gắn cờ `tariff_flag = 'over_15'` khi vượt `> 15%` (và chênh lệch `>= 25.000 đ`).
   - Thêm chip lọc nhanh **"⚠ Lệch cước >15%"** trên thanh công cụ & badge mức chuẩn ngay tại dòng bill lệch.
4. **Phụ cấp KTV — Cảnh báo Cut-off Mùng 02 & Thiếu chữ ký BM-01 (`allowance.mjs`, `AllowanceView.tsx`):**
   - Tính hạn chốt công ngày mùng 02 tháng kế tiếp theo giờ Việt Nam (`GMT+7`), hiển thị đếm ngược / cảnh báo quá hạn kèm danh sách chi tiết các đơn hoàn tất còn thiếu BM-01 đã ký và nút 1 chạm nhảy sang `orders` để ký nghiệm thu.
   - Đồng thời loại bỏ double-fetch `setMonthState(res.month)` trong `AllowanceView.tsx`.

### B. Brand Admin & Đề nghị Thanh toán / OPEX (RACI #6)
1. **Backend Router độc lập (`app/server/routes/opex.mjs`):**
   - Thêm 2 bảng `payment_requests` & `opex_budgets` (schema `2026-12-24-v30`).
   - Luồng duyệt 4 cấp chuẩn **RACI #6**: `Draft` → `Submitted` *(Bộ phận lập R)* → `BM_Approved` *(Brand Manager duyệt A)* → `BOD_Approved` *(BOD ký duyệt FA)* → `Paid` *(ACC xác nhận chi)* + `Rejected` (có lý do), lưu đầy đủ người duyệt & timestamp từng cấp.
   - API `GET /api/opex/pull-sources` kéo 1 chạm chứng từ chờ chi từ **Công nợ PO (`po_payments`)**, **Cước 3PL tháng (`delivery_tracking`)** và **Kỳ thưởng Nhân viên (`sales_bonus_periods`)**.
   - Báo cáo **OPEX Thực chi vs Dự chi** theo 5 khối phòng ban (`OPS`, `PRODUCT`, `SALES`, `MARKETING`, `BRAND_ADMIN`) & 11 hạng mục chi phí + xuất Excel 2 sheet gửi ACC.
2. **Frontend & RBAC (`PaymentOpexView.tsx`, `opexPrint.ts`, `permissions.mjs`, `App.tsx`):**
   - Thêm quyền `opex` (`view/create/update/delete/export/approve`) nâng tổng phân hệ RBAC chi tiết lên **33 sub-modules**, bổ sung hộp **Brand Admin & OPEX** trên Home App Launcher (`React.lazy`) và mẫu in A4 4 ô ký RACI #6.
   - Đồng bộ 100% 4 bảng mới (`50` bảng DB tổng cộng) vào `GET /api/admin/backup`, `GET /api/admin/system-status` và bộ lọc `AuditLogModal.tsx` (`CYCLE_COUNT`, `PAYMENT_REQUEST`, `OPEX_BUDGET`).
