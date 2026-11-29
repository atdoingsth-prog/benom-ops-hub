---
id: CS-010
category: incident
date: 2026-11-29
severity: high
modules: [admin, backup, audit, schema]
tags: [schema-drift, backup, system-status, audit_logs, purchase_orders, shipping_tariffs]
commits: [a2f0b37, c595b3f, 91a67f7]
status: resolved
---
# CS-010 — Độ Lệch Schema Giữa Bảng Mới (`purchase_orders`, `shipping_tariffs`) Với Backup & Audit Filter

## Triệu chứng
Khi rà soát toàn bộ dự án sau Giai đoạn 05 (`a2f0b37`, `c595b3f`, `91a67f7`), phát hiện 3 điểm lệch đồng bộ:
1. Các bảng mới (`purchase_orders`, `purchase_order_items`, `shipping_tariffs`) đã ghi dữ liệu vận hành nhưng **chưa có mặt** trong `GET /api/admin/backup` (chỉ xuất 23 bảng cũ) và `GET /api/admin/system-status` (chỉ đếm 16 bảng cũ).
2. Backend ghi `audit_logs` với `entity_type` mới (`'PO'`, `'PARTNER'`, `'shipping_tariffs'`) nhưng dropdown bộ lọc trong `AuditLogModal.tsx` chưa có 3 tùy chọn này.
3. `BackupHealthModal.tsx` vẫn hiển thị hướng dẫn dùng `cron-job.org` trong khi hệ thống đã chuyển sang GitHub Actions + Apps Script ở commit `91a67f7`.

## Nguyên nhân gốc
Các tính năng mới thêm bảng DB và `logAudit()` nhưng chưa có checklist kiểm tra **Schema Parity** với phân hệ Admin Backup / System Status / Audit Log UI trong `GEMINI.md`.

## Commits & Files
- Commits liên quan: `a2f0b37`, `c595b3f`, `91a67f7`, sửa dứt điểm ở Giai đoạn 06.
- Files: [app/server/index.mjs](../../app/server/index.mjs), [app/src/components/AuditLogModal.tsx](../../app/src/components/AuditLogModal.tsx), [app/src/components/BackupHealthModal.tsx](../../app/src/components/BackupHealthModal.tsx), [GEMINI.md](../../GEMINI.md)

## Giải pháp đã áp dụng
1. Cập nhật `GET /api/admin/backup` xuất đủ **26/26 bảng** (`purchase_orders`, `purchase_order_items`, `shipping_tariffs`), và `GET /api/admin/system-status` theo dõi đủ **18 bảng** lõi.
2. Bổ sung `PO`, `PARTNER`, `shipping_tariffs` vào `AuditLogModal.tsx` (cả VI và EN).
3. Cập nhật thẻ Keep-Alive trong `BackupHealthModal.tsx` phản ánh đúng `.github/workflows/keep-alive.yml` và `render_keep_alive.gs`.
4. Đưa quy tắc kiểm tra đồng bộ Backup/Audit vào Mục 5 của `GEMINI.md`.

## Quy tắc phòng ngừa cho Agent
- Mỗi khi thêm `CREATE TABLE IF NOT EXISTS` trong `app/server/db.mjs` hoặc `logAudit(..., '<NEW_ENTITY>')` trong `app/server/index.mjs`, **bắt buộc phải cập nhật đồng thời** `/api/admin/backup`, `/api/admin/system-status`, và `AuditLogModal.tsx` trong cùng PR/sprint.
