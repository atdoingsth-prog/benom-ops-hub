---
id: PHASE-01
category: evolution
phase: 01
date: 2026-11-25
commits: [fc37969, 16b253c, a099fec, adf456e, 9737d00, ad8ad41]
modules: [auth, mailer, dashboard, orders, handovers, allowance, warehouse, warranty, master]
status: completed
---
# Giai đoạn 01 — Nền tảng MVP v1.0 (Turso Cloud + Render Free + RBAC)

## Mục tiêu & Bối cảnh
Chuyển đổi hệ thống vận hành rời rạc của benom (Google Sheets `BIEN_BAN`, `PHIEU_DATA`, `PHIEU_DATA_NK`, `Allowance_Calc`, Markdown SOP) sang ứng dụng web tập trung, chi phí hạ tầng \$0 cho đội ngũ nội bộ 5–7 người.

## Những gì đã xây dựng
1. **Kiến trúc Fullstack gọn nhẹ (`fc37969`):**
   - Backend Node.js + Express (`app/server/index.mjs`), lớp trừu tượng DB kép (`app/server/db.mjs`) tự chuyển đổi giữa Local SQLite và Turso Cloud (`@libsql/client`).
   - Frontend React 19 + TypeScript + Vite + Tailwind CSS v4 với 6 màn hình lõi ban đầu: Dashboard, Điều phối & BM-01/BM-05, Phụ cấp KTV, Kho 9005 & ERP, Bảo hành (BM-02) & QC, Master & HDLR.
2. **Xác thực & Phân quyền 4 vai trò (`app/server/auth.mjs`, `ShareUsersModal.tsx`, `ad8ad41`):**
   - Token ký HMAC-SHA256 không phụ thuộc thư viện nặng; 4 vai trò: `ADMIN`, `EDITOR`, `KTV`, `VIEWER`.
   - Giao diện chia sẻ kiểu Google Sheets: tạo/sửa/xóa tài khoản nội bộ, toggle hiện/ẩn mật khẩu (`a099fec`).
3. **Khắc phục triển khai & Email mời thành viên (`16b253c`, `adf456e`, `9737d00`):**
   - Sửa cấu hình build Render khi `NODE_ENV=production` (`CS-001`).
   - Hỗ trợ gửi email mời có thương hiệu benom qua Brevo HTTPS API và Google Apps Script Webhook thay cho SMTP bị chặn trên Render Free (`CS-002`).

## Bài học rút ra
- Giữ schema SQLite/Turso sạch với migration cộng thêm (`CREATE TABLE IF NOT EXISTS` + `ALTER TABLE` trong `try/catch`) giúp deploy không mất dữ liệu.
- Trên Render Free, luôn ưu tiên dịch vụ HTTPS (cổng 443) cho tích hợp bên thứ ba.
