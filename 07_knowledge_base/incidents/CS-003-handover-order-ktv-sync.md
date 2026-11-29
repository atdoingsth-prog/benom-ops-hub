---
id: CS-003
category: incident
date: 2026-11-26
severity: high
modules: [handovers, orders, allowance]
tags: [bm-01, bm-05, ktv, delivery_date, sync, allowance]
commits: [9861879, 5eda2e0]
status: resolved
---
# CS-003 — Sửa KTV Hoặc Ngày Giao Trên Biên Bản BM-01/BM-05 Không Đồng Bộ Về Đơn Hàng & Bảng Phụ Cấp

## Triệu chứng
Nhân sự điều phối hoặc KTV cập nhật lại KTV1/KTV2 (hoặc KTV thứ 3, 4) và `delivery_date` trực tiếp trên Biên bản bàn giao BM-01/BM-05, nhưng khi đối soát ở Bảng Phụ cấp KTV theo tháng vẫn hiển thị người cũ hoặc sai kỳ ngày giao.

## Nguyên nhân gốc
1. API `PUT /api/handovers/:id` ban đầu chỉ lưu thay đổi lên bảng `handovers` mà không đẩy ngược `ktv1`, `ktv2`, `ktvs_json`, `delivery_date`, và trạng thái `install_status` về bảng `orders` (nguồn tính chính của Allowance Engine).
2. Ngoài ra ban đầu form chỉ lưu tối đa 2 cột `ktv1`/`ktv2` cố định, thiếu `ktvs_json` cho đội 3–4+ KTV khi khiêng hàng nặng/nhiều tầng.

## Commits & Files
- Commits: `9861879`, `5eda2e0`
- Files: [app/server/index.mjs](../../app/server/index.mjs), [app/src/views/OrdersDispatchView.tsx](../../app/src/views/OrdersDispatchView.tsx)

## Giải pháp đã áp dụng
1. Bổ sung đồng bộ hai chiều trong `PUT /api/handovers/:id`: cập nhật ngược `orders.ktvs_json`, `delivery_date`, và `install_status` (vẫn tôn trọng khóa kỳ `423 Locked`).
2. Hỗ trợ mảng động `ktvs_json` (1..N KTV) và chia đều tỷ trọng phụ cấp cho toàn bộ danh sách KTV thực tế.

## Quy tắc phòng ngừa cho Agent
- Mọi mutation thay đổi KTV, ngày giao hoặc trạng thái hoàn tất trên `handovers` hoặc `orders` phải kiểm tra trạng thái khóa kỳ `allowance_locks` và giữ đồng bộ hai bảng.
