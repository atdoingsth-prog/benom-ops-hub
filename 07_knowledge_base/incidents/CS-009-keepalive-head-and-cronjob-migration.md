---
id: CS-009
category: incident
date: 2026-11-28..2026-11-29
severity: medium
modules: [health, keep-alive, infra, render]
tags: [health, HEAD, cron-job.org, github-actions, apps-script, cold-start]
commits: [7aa50a6, 91a67f7]
status: resolved
---
# CS-009 — Xử Lý HTTP `HEAD /api/health` & Chuyển Keep-Alive Từ `cron-job.org` Sang GitHub Actions + Apps Script

## Triệu chứng
1. Một số dịch vụ giám sát uptime mặc định gửi `HEAD /api/health` thay vì `GET`, dễ gặp phản hồi không đồng nhất nếu chỉ đăng ký `app.get('/api/health')`.
2. Trên gói miễn phí `cron-job.org`, lần ping đầu tiên sau khi Render Free ngủ đông (cold start ~50 giây) dễ vượt timeout mặc định 30 giây và bị đánh dấu fail nếu không retry.

## Nguyên nhân gốc
- Chỉ khai báo `app.get('/api/health')` và chưa có `app.head('/api/health')` tường minh trả `Cache-Control: no-store`.
- Một nguồn ping đơn lẻ không retry không đủ bền khi Render mất > 30 giây khởi động lại container.

## Commits & Files
- Commits: `7aa50a6`, `91a67f7` (`ops: replace cron-job.org with GitHub Actions and Apps Script keep-alive`)
- Files: [app/server/index.mjs](../../app/server/index.mjs#L534-L547), [.github/workflows/keep-alive.yml](../../.github/workflows/keep-alive.yml), [04_apps_script/render_keep_alive.gs](../../04_apps_script/render_keep_alive.gs)

## Giải pháp đã áp dụng
1. Thêm `app.head('/api/health')` siêu nhẹ, không chạm DB (`0` lượt đọc Turso), trả `200` + `Cache-Control: no-store`.
2. Triển khai `.github/workflows/keep-alive.yml` chạy mỗi 10 phút khung `07:00–23:00` GMT+7 (`00:00–15:50 UTC`) với **4 lần thử × `--max-time 60` giây, nghỉ 15 giây giữa các lần** để chờ qua pha cold-start mà không báo lỗi giả.
3. Kèm `04_apps_script/render_keep_alive.gs` làm phương án dự phòng miễn phí trên Google Apps Script.

## Quy tắc phòng ngừa cho Agent
- Giữ `/api/health` (`GET` & `HEAD`) **tuyệt đối không truy vấn Turso DB** để giữ `0` row reads ngoài giờ hành chính.
- Cập nhật đúng tên kênh keep-alive trong `BackupHealthModal.tsx` và `DEPLOY_GUIDE.md` khi đổi cơ chế vận hành (`CS-010`).
