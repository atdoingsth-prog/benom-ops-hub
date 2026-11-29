---
id: CS-005
category: incident
date: 2026-11-27
severity: medium
modules: [guides, handovers, master]
tags: [express-routing, product_guides, hdlr, matching, scoring]
commits: [4f42f4e, 5d0bdef]
status: resolved
---
# CS-005 — Route `/api/guides/:id` Che Mất `/api/guides/match` & Dòng DB Rỗng `title` Không Khớp HDLR

## Triệu chứng
Khi mở Biên bản BM-01 để KTV xem nhanh tài liệu Hướng dẫn lắp ráp (`GET /api/guides/match?names=Noma`), API trả về lỗi 404 hoặc không tìm thấy sản phẩm dù trong `product_guides` có tài liệu.

## Nguyên nhân gốc
Hai lỗi xảy ra đồng thời:
1. **Thứ tự route Express:** `app.get('/api/guides/:id', ...)` được khai báo trước `app.get('/api/guides/match', ...)`, khiến Express bắt `"match"` làm `:id`.
2. **Dữ liệu thiếu `title`:** Một số bản ghi hướng dẫn (ví dụ `id=22` của bàn Noma) có cột `title` bị rỗng `""`, tên sản phẩm nằm trong `content_md` chứ không nằm trong `title`, nên tìm kiếm chỉ dựa vào `title` bị trượt.

## Commits & Files
- Commits: `4f42f4e`, `5d0bdef`
- Files: [app/server/index.mjs](../../app/server/index.mjs#L1648-L1741)

## Giải pháp đã áp dụng
1. Đặt các route tĩnh (`/api/guides/match`, `/api/orders/by-invoice/:invoiceNo`, `/api/orders/merge`, `/api/slips/by-no/:slipNo`, `/api/purchase-orders/next-no`) **lên trên** route tham số `/:id`.
2. Xây dựng bộ chấm điểm có trọng số trong `/api/guides/match`: ưu tiên khớp chính xác `barcodes_json` (+120), tiếp theo `product_line` (+25), `title`/`handle` (+5..10), `content_md` (+2..4), cộng điểm thưởng có ảnh `.webp` (+20), và tự sinh `title` dự phòng từ dòng đầu của `content_md` nếu `title` trống.

## Quy tắc phòng ngừa cho Agent
- Mọi route tĩnh hoặc sub-path trên Express **bắt buộc phải đặt trước** route `/:id` cùng prefix.
- Không giả định các trường text từ file Markdown import (`product_guides.title`) luôn đầy đủ; luôn có fallback trích xuất an toàn.
