---
id: PHASE-10
category: evolution
date: 2026-12-04
status: active
---
# Phase 10: Quy Trình Phiếu Kho 3 Công Đoạn & Quy Cách Đóng Gói Stillie / Raima (CBM Toàn Nhất)

## 1. Bối cảnh & Yêu cầu vận hành
1. **Phân tách quy trình Phiếu Nhập / Xuất kho (NK / XK) thành 3 công đoạn kiểm soát:**
   - **Công đoạn 1 (Tạo phiếu — `Draft`/`Sent`):** Đầy đủ thông tin phiếu + **ghi chú riêng từng dòng barcode** (`warehouse_slip_items.note`) ngay từ lúc khởi tạo.
   - **Công đoạn 2 (Kiểm đếm thực tế — `Counted`):** Nhập SL thực tế + ghi chú chênh lệch từng dòng (tách kiểm đếm Kiện 1 & Kiện 2 cho hàng đa kiện), chuyển trạng thái `Counted` (Chờ xác nhận cuối), lưu `counted_by` & `counted_at` (GMT+7).
   - **Công đoạn 3 (Xác nhận cuối — `Completed` & Khóa):** Chỉ tài khoản **`ADMIN` (Người có quyết định)** mới được duyệt chốt (`PUT /api/slips/:id/approve`), lưu `approved_by`, `approved_at`, `approval_note`, ghi `audit_logs`, và khóa phiếu (`423 Locked` nếu sửa trái phép; có nút trả về kiểm đếm hoặc Admin mở khóa).
2. **Xử lý quy cách đóng gói đặc thù tại Kho 9005 (Toàn Nhất BD02):**
   - **Bàn Stillie (4 barcode: `8935273401266/273/280/297` — `boxes_per_unit = 2`):** 1 bộ gồm 2 kiện (**Kiện 1/2: Mặt bàn + Chân bàn** và **Kiện 2/2: Ngăn lưu trữ**, Toàn Nhất đang gọi nhầm là `...CHÂN`). Hệ thống tự quy đổi `1 bộ = 2 kiện`, tách kiểm đếm từng kiện ở Công đoạn 2, và đối soát Excel Toàn Nhất theo `min(Kiện 1, Kiện 2)` + cảnh báo lệch cặp kiện (khắc phục lỗi cộng dồn `14 + 14 = 28`).
   - **Ghế Raima (2 barcode: `8935273401327/334` — `units_per_box = 2`):** Toàn Nhất quản lý **nguyên thùng (`2 pcs/thùng`)** để tính **CBM & phí Inbound/Outbound** hàng tháng, không khui thùng lẻ. Hệ thống chặn xuất/nhập lẻ tại Kho `9005` ở cả UI và API (kèm nút làm tròn nguyên thùng chuyển chiếc dư về Store 3001), in rõ `SL Thùng (CBM)` trên PDF, và đối soát tự nhân `Thùng Toàn Nhất × 2 = pcs` + cảnh báo nếu tồn ERP 9005 bị lẻ.

## 2. Schema & API (`SCHEMA_VERSION = '2026-12-04-v1'`)
- `products`: thêm `boxes_per_unit`, `units_per_box`, `box_components_json` (+ seed Stillie & Raima).
- `warehouse_slips`: thêm `counted_by`, `counted_at`, `approved_by`, `approved_at`, `approval_note` (+ index `idx_slips_status`).
- `warehouse_slip_items`: thêm `boxes_per_unit`, `units_per_box`, `wh_cartons_req`, `wh_cartons_actual`, `part_counts_json`.
- API mới/nâng cấp: `GET /api/slips?warehouse_code=9005|3001`, `GET /api/master/products?include_stock_3001=1`, `POST /api/slips`, `PUT /api/slips/:id/count`, `PUT /api/slips/:id/approve` (`ADMIN` only), `GET /api/slips/:id/email-draft`, `POST /api/slips/:id/send-email`, `POST /api/toannhat/reconcile` & `/export`.
- Frontend tách component dùng chung lazy-loaded `WarehouseSlipsPanel.tsx` cho cả **Kho 9005 (Toàn Nhất)** lẫn **Store 3001 (Hàng Traffic / Cửa hàng)** (`Store3001WarehousePanel.tsx`), kèm `SlipEmailModal.tsx` (lazy) cho phép xem trước trực tiếp HTML email chuẩn **benom Brand Guidelines** (`#3B281A` Nâu gỗ đậm, `#F8F4EC` Kem ấm, `#D6BCA5` Cát, font `Be Vietnam Pro`, wordmark `benom` + `beautifully normal`, footer chính thức Kohnan Việt Nam), chọn nhanh danh bạ `To`/`CC` (`Toàn Nhất 9005`, `Store 3001 Nội bộ`, `+ Email NCC`), chỉnh sửa tiêu đề, lời chào, bật/tắt cột SL thực tế, Copy HTML dán Gmail, Mở Mailto và Gửi Email qua `mailer.mjs` (`BREVO_API_KEY` / `GAS_MAIL_WEBHOOK_URL` / `SMTP`).

## 3. Kiểm thử (`GEMINI.md`)
- `npx tsc --noEmit`: 0 lỗi; `npm run build`: 0 cảnh báo circular chunk; `LEAK_COUNT=0`.
- Kiểm thử API 3 công đoạn (Stage 1 Raima guardrail `400`, Stage 2 Stillie split count, Stage 3 RBAC `403`/`423`) và đối soát thực tế trên file `BÁO CÁO TỒN KHO CÔNG TY KOHNAN THÁNG 10.2026.xlsx`.
