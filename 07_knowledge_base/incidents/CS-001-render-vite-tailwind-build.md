---
id: CS-001
category: incident
date: 2026-11-25
severity: critical
modules: [deploy, build, render]
tags: [render, vite, tailwindcss, devDependencies, NODE_ENV]
commits: [16b253c]
status: resolved
---
# CS-001 — Lỗi Build Production Trên Render Do `NODE_ENV=production` Bỏ Qua `devDependencies`

## Triệu chứng
Khi đẩy code lên GitHub để Render chạy `npm install && npm run build`, quá trình build frontend bị lỗi không tìm thấy `vite` hoặc `@tailwindcss/vite` / `tailwindcss`.

## Nguyên nhân gốc
Trên cấu hình `render.yaml`, biến môi trường `NODE_ENV=production` được đặt mặc định từ đầu. Khi `npm install` chạy trong môi trường `NODE_ENV=production`, npm tự động bỏ qua toàn bộ `devDependencies` — nơi ban đầu đặt `vite`, `@vitejs/plugin-react`, `tailwindcss`, và `@tailwindcss/vite`.

## Commits & Files
- Commit: `16b253c` (`fix: include vite and tailwind in production build for Render`)
- Files: [app/package.json](../../app/package.json), [render.yaml](../../render.yaml)

## Giải pháp đã áp dụng
1. Chuyển `vite`, `@vitejs/plugin-react`, `tailwindcss`, và `@tailwindcss/vite` từ `devDependencies` sang `dependencies` trong `app/package.json`.
2. Cập nhật `buildCommand` trong `render.yaml` thành `npm install --include=dev && npm run build`.

## Quy tắc phòng ngừa cho Agent
- Mọi thư viện cần thiết cho bước `vite build` (plugins Vite, Tailwind) trên Render phải nằm trong `dependencies` hoặc đi kèm `--include=dev` trong `render.yaml`.
- Trước khi push, kiểm tra đồng bộ `render.yaml` (`rootDir: app`, `buildCommand`, `startCommand`).
