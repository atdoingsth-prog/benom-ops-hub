---
id: CS-002
category: incident
date: 2026-11-25
severity: high
modules: [mailer, auth, render]
tags: [smtp, brevo, apps-script, render-free, email]
commits: [adf456e, 9737d00]
status: resolved
---
# CS-002 — Render Free Chặn Cổng SMTP Khiến Email Mời Tài Khoản Không Gửi Được

## Triệu chứng
Sau khi thêm tính năng gửi email mời người dùng mới (`adf456e`) dùng `nodemailer` SMTP truyền thống, môi trường Render Free bị treo hoặc lỗi kết nối ra các cổng SMTP (`25`, `465`, `587`).

## Nguyên nhân gốc
Gói miễn phí của Render chặn lưu lượng SMTP outbound (cổng `25/465/587`) để chống spam, nên `nodemailer` qua SMTP thông thường không thể kết nối từ container Render Free. Chỉ lưu lượng HTTPS (cổng `443`) được thông suốt.

## Commits & Files
- Commits: `adf456e`, `9737d00` (`feat: support Brevo and Google Apps Script HTTPS mailers for Render Free`)
- Files: [app/server/mailer.mjs](../../app/server/mailer.mjs)

## Giải pháp đã áp dụng
Bổ sung chuỗi ưu tiên gửi mail qua **HTTPS cổng 443** trước khi fallback về SMTP:
1. `BREVO_API_KEY` → gọi `https://api.brevo.com/v3/smtp/email` (300 email/ngày miễn phí).
2. `GAS_MAIL_WEBHOOK_URL` → gọi Google Apps Script Web App webhook (\$0 hoàn toàn).
3. `RESEND_API_KEY` → fallback HTTPS thứ ba trước SMTP cục bộ.

## Quy tắc phòng ngừa cho Agent
- Không viết thêm tích hợp outbound phụ thuộc cổng non-HTTPS trên Render Free.
- Khi kiểm tra trạng thái mailer, dùng `isMailerConfigured()` trong `app/server/mailer.mjs` thay vì giả định chỉ có `SMTP_USER`.
