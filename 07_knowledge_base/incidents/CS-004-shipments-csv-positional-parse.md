---
id: CS-004
category: incident
date: 2026-11-27
severity: medium
modules: [seed, orders, warehouse]
tags: [csv-parse, duplicate-headers, seed, shipments_tracking]
commits: [4c7718a]
status: resolved
---
# CS-004 — Parse `shipments_tracking.csv` Theo Tên Cột Bị Ghi Đè Status & Kho Xuất Từng Dòng

## Triệu chứng
Khi seed dữ liệu lịch sử từ `03_data/shipments_tracking.csv`, cột trạng thái đơn (`Status`) và mã kho xuất từng mặt hàng (`9005` / `3001`) bị sai lệch hoặc ghi đè lẫn nhau.

## Nguyên nhân gốc
File `shipments_tracking.csv` xuất từ Google Sheet gốc có các tên cột bị lặp lại hoặc chứa ký tự đặc biệt. Khi dùng `csv-parse` với tùy chọn `columns: true` (map thành object theo tên header), các cột trùng tên sau ghi đè lên giá trị của cột trước đó.

## Commits & Files
- Commit: `4c7718a` (`fix: parse shipments_tracking.csv positionally to preserve status & per-item warehouse`)
- Files: [app/server/seed.mjs](../../app/server/seed.mjs)

## Giải pháp đã áp dụng
Chuyển parser trong `app/server/seed.mjs` sang đọc **theo chỉ số cột cố định (positional index)** kết hợp `relax_column_count: true`, giữ nguyên vẹn cột `Status` của đơn và `source_warehouse` / `moving_no` cho từng `order_item`.

## Quy tắc phòng ngừa cho Agent
- Với file CSV xuất từ Google Sheets hoặc ERP nhiều cột có khả năng trùng tên header, **ưu tiên parse theo index** (như `seed.mjs`) hoặc kiểm tra trùng tên cột trước khi map object.
- Khi làm ERP 69 cột (`InventoryPLU_*.csv`), dùng `fastCsvLine` và xác minh danh sách index duy nhất ở dòng header đầu tiên.
