---
id: PHASE-04
category: evolution
phase: 04
date: 2026-11-27
commits: [5d0bdef, 9d0463b, b3d84b5]
modules: [master, orders, handovers, warehouse, delivery3pl, admin]
status: completed
---
# Giai đoạn 04 — Thư viện HDLR `.webp`, Gộp Đơn & Gia cố Hạ tầng \$0

## Những gì đã xây dựng
1. **Thư viện Hướng dẫn Lắp ráp / Bảo quản trực quan (`5d0bdef`):**
   - Tích hợp ảnh `.webp` chính thức từ benom (`03_data/product_guides_webp` phục vụ qua `/guide-media`) và modal `GuideLightboxModal` phóng to khi KTV thao tác tại nhà khách.
2. **Sửa thông tin Khách & Gộp/Tách Đơn hai chiều (`9d0463b`):**
   - Cho phép chỉnh sửa thông tin khách hàng ngay trên Biên bản & Phiếu; hoàn thiện cơ chế **Gộp / Tách bill (`MergeModal.tsx`)** trên cả Điều phối Đơn hàng và Báo cáo 3PL (`merged_into`, `merged_into_order_id`, `merged_invoices`), chống tính trùng `fee_3pl` khi gộp nhiều hóa đơn cùng chuyến.
3. **Gia cố 3 trụ cột Hạ tầng \$0 (`b3d84b5`):**
   - **Cold-start:** `/api/health` không truy vấn DB (0 Turso read) + hướng dẫn ping giữ ấm.
   - **RAM 512 MB:** Nạp ERP CSV và POS CSV bằng `multer.diskStorage` (`os.tmpdir()`) + `readline` streaming, nâng trần file lên **150 MB**, xóa file tạm trong `finally` (`CS-008`).
   - **Chủ quyền dữ liệu:** Nâng cấp màn hình `BackupHealthModal.tsx` (Admin tải Backup Gzip Full/Lite 1-click, ẩn `password_hash`, theo dõi RAM RSS).
