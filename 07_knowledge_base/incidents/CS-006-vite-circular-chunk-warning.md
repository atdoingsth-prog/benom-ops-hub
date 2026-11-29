---
id: CS-006
category: incident
date: 2026-11-27
severity: medium
modules: [build, vite, charts]
tags: [rollup, vite, manualChunks, circular-dependency, bundle]
commits: [48d5915]
status: resolved
---
# CS-006 — Cảnh Báo Circular Chunk `vendor-charts <-> vendor-misc` Khi Build Production

## Triệu chứng
Khi chạy `npm run build`, Rollup cảnh báo:
`Circular chunk: vendor-charts -> vendor-misc -> vendor-charts`.

## Nguyên nhân gốc
Cấu hình `manualChunks(id)` trong `vite.config.ts` ban đầu tách `recharts` vào `vendor-charts` nhưng lại có nhánh catch-all `else return 'vendor-misc'`. Các thư viện bắc cầu của Recharts (`d3-*`, `victory-vendor`, `lodash`, `decimal.js-light`, `eventemitter3`, `fast-equals`, `tiny-invariant`, `recharts-scale`, `react-smooth`) bị rơi vào `vendor-misc`, tạo vòng phụ thuộc chéo giữa `vendor-charts` và `vendor-misc`.

## Commits & Files
- Commit: `48d5915`
- Files: [app/vite.config.ts](../../app/vite.config.ts#L24-L47), [GEMINI.md](../../GEMINI.md#L8)

## Giải pháp đã áp dụng
1. Xóa bỏ chunk catch-all `vendor-misc` để Rollup tự gắn các module nhỏ vào đúng lazy view dùng chúng.
2. Gom trọn vẹn `recharts` cùng toàn bộ gói phụ thuộc trực tiếp (`d3-`, `victory-vendor`, `recharts-scale`, `react-smooth`, `decimal.js-light`, `lodash`, `eventemitter3`, `fast-equals`, `tiny-invariant`) vào chung `vendor-charts`.

## Quy tắc phòng ngừa cho Agent
- Sau mỗi lần thêm thư viện biểu đồ hoặc dependency npm mới, chạy `npm run build` và xác minh **0 cảnh báo circular chunk** (bắt buộc theo `GEMINI.md` mục 1 & 4).
- Không tạo bucket catch-all `vendor-misc` trong `vite.config.ts`.
