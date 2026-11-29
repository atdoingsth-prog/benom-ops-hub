---
id: CS-007
category: incident
date: 2026-11-27
severity: critical
modules: [orders, handovers, allowance, print]
tags: [self-install, ktv, require_install, allowance-leak, guardrails]
commits: [b89e60b, c420f9b, 9d0463b]
status: resolved
---
# CS-007 — Đơn "Khách Hàng Tự Lắp Đặt" Vẫn Lưu KTV & Rò Rỉ Vào Bảng Phụ Cấp

## Triệu chứng
Khi đơn hàng chọn hình thức `Khách hàng tự lắp đặt` (`require_install = 0` hoặc `install_mode = 'Khách hàng tự lắp đặt'`), nếu người dùng đã chọn KTV trước đó hoặc sửa qua API/biên bản, tên KTV vẫn tồn tại trong DB và bị tính vào bảng Phụ cấp KTV cuối tháng.

## Nguyên nhân gốc
1. Giao diện không khóa `KtvListPicker` và không xóa danh sách KTV đã chọn khi người dùng chuyển từ *KTV benom lắp đặt* sang *Khách hàng tự lắp đặt*.
2. Backend chưa ép xóa rỗng `ktvs_json = '[]'`, `ktv1_* = ''`, `ktv2_* = ''` một cách nhất quán trên cả 4 điểm chạm (`POST /api/orders`, `PUT /api/orders/:id`, `POST /api/orders/:id/generate-handover`, `PUT /api/handovers/:id`).

## Commits & Files
- Commits: `b89e60b`, `c420f9b`, `9d0463b`
- Files: [app/server/index.mjs](../../app/server/index.mjs), [app/src/views/OrdersDispatchView.tsx](../../app/src/views/OrdersDispatchView.tsx), [app/src/components/HandoverModal.tsx](../../app/src/components/HandoverModal.tsx), [app/src/components/PrintModal.tsx](../../app/src/components/PrintModal.tsx)

## Giải pháp đã áp dụng
Áp dụng nguyên tắc **Frontend ↔ Backend Parity**:
- **Frontend:** Khóa `KtvListPicker` và xóa trắng danh sách KTV khi `require_install = false` / `isNoKtvInstallMode`; ẩn chữ ký KTV thừa trên bản in `PrintModal` khi khách tự lắp hoặc 3PL tự giao.
- **Backend:** Dùng helper chuẩn hóa bắt buộc xóa `ktvs_json = '[]'` trên cả 4 endpoint Order & Handover bất cứ khi nào `require_install = 0` hoặc `install_mode` thuộc nhóm không dùng KTV.

## Quy tắc phòng ngừa cho Agent
- Mọi quy tắc tài chính / SOP (tự lắp đặt, hàng nặng >= 25 kg cần >= 2 KTV, khóa kỳ phụ cấp `423 Locked`) **phải được kiểm tra ở cả UI lẫn Backend API**, không bao giờ chỉ chặn ở Frontend.
