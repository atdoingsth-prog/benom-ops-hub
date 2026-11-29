---
id: PHASE-05
category: evolution
phase: 05
date: 2026-11-28..2026-11-29
commits: [7aa50a6, a2f0b37, c595b3f, 6de100c, 468af41, 91a67f7]
modules: [delivery3pl, orders, warehouse, dashboard, po, i18n]
status: completed
---
# Giai đoạn 05 — Deep-Link Liên Phân Hệ, Báo Giá Cước v2.0, PO & Đa Ngôn Ngữ

## Những gì đã xây dựng
1. **Liên kết sâu giữa các phân hệ (`NavIntent`, `7aa50a6`):**
   - Click trực tiếp từ Báo cáo 3PL → Đơn điều phối / BM-01 / Phiếu Kho 9005 / BM-02/03/04 thông qua `navigateTo(tab, intent)` trong `App.tsx`.
   - Bổ sung `app.head('/api/health')` cho các công cụ ping dùng HTTP HEAD (`CS-009`).
2. **Công cụ Tính & Báo giá Cước Vận chuyển v2.0 (`a2f0b37`):**
   - Hỗ trợ 5 đối tác: Ahamove, Xanh SM, Sagawa (< 1 m³), Toàn Nhất (≥ 1 m³), 247 Express (`shippingCalculator.ts`, `ShippingQuotePanel.tsx`, `TariffSettingsModal.tsx`), lưu bảng cước tùy biến trong DB (`shipping_tariffs`), và đẩy thẳng sang tạo Đơn hàng mới.
3. **Kế hoạch Tồn kho An toàn & Phân hệ Đơn Đặt Hàng PO (`c595b3f`, `468af41`):**
   - Bảng `purchase_orders`, `purchase_order_items`; gợi ý đặt hàng dựa trên tồn gộp `Store 3001 + Kho 9005` và hệ số mùa vụ (`Normal`, `Black Friday ×1.45`, `Tết ×1.65 + 10 ngày`); thêm cột tồn 9005 vào bảng Chậm luân chuyển.
   - Đầy đủ quy trình PO: tạo/sửa `PurchaseOrderFormModal`, theo dõi thanh toán cọc/công nợ, in PO (`PrintModal`), copy email mẫu gửi NCC, và sinh phiếu Nhập Kho 9005 (`NK`).
4. **Trải nghiệm nhập liệu, VI/EN i18n & Keep-Alive bền vững (`6de100c`, `91a67f7`):**
   - Component `NumberInput.tsx` tự định dạng dấu phẩy hàng nghìn khi gõ; toàn bộ giao diện song ngữ VI/EN (`src/i18n.tsx`); chuyển keep-alive sang GitHub Actions (`.github/workflows/keep-alive.yml`) + Apps Script dự phòng (`04_apps_script/render_keep_alive.gs`).
