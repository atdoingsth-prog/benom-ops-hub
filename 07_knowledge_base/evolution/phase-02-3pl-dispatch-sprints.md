---
id: PHASE-02
category: evolution
phase: 02
date: 2026-11-25..2026-11-26
commits: [54b12b9, 9861879, 5eda2e0, d6aca1e, 9c696c8, cc053fc, 4f42f4e]
modules: [delivery3pl, orders, handovers, allowance, warehouse, warranty, spare_parts]
status: completed
---
# Giai đoạn 02 — Báo cáo POS 3PL & Chuẩn hóa SOP Hiện trường (Sprint 1–4)

## Những gì đã xây dựng
1. **Phân hệ Báo cáo Giao nhận 3PL từ POS (`54b12b9`, `d6aca1e`):**
   - Nạp trực tiếp file `transaction_detail_*.csv` từ POS Kohnan vào `pos_slips` & `delivery_tracking`, tách phí giao hàng / phí lắp đặt khách trả, doanh thu Net Excl. Tax, Pivot theo đơn vị 3PL (Ahamove, Xanh SM, Sagawa, Toàn Nhất, 247 Express), và đẩy trực tiếp sang đơn Điều phối.
   - Ghi nhớ tab/sub-tab qua `localStorage` & URL hash khi F5 (`d6aca1e`).
2. **Điều phối Đơn hàng & KTV không giới hạn (`9861879`, `5eda2e0`, `9c696c8`):**
   - Hỗ trợ `ktvs_json` với số lượng KTV động (2–4+ KTV), chia đều tỷ trọng phụ cấp; đồng bộ 2 chiều KTV và `delivery_date` từ Biên bản BM-01/BM-05 về đơn hàng (`CS-003`).
   - Chống double-click trùng hóa đơn, chọn kho xuất từng dòng hàng (`9005` / `3001` / `1001`) kèm số `Moving No.`, hỗ trợ sửa/xóa đơn hàng an toàn.
3. **Sprint 3–4 Chuẩn hóa Hậu mãi & Kiểm toán (`4f42f4e`):**
   - Hoàn thiện quy trình **BM-03 (Kiểm định thu hồi Cấp 3)**, **BM-04 (Sự cố giao nhận / Claim 3PL)**, và **QC Trả xưởng NCC**.
   - **Khóa kỳ Phụ cấp KTV (`allowance_locks`)** + mã HTTP `423 Locked` bảo vệ dữ liệu đã chốt gửi Kế toán/HR.
   - **Nhật ký kiểm toán (`audit_logs` + `AuditLogModal.tsx`)**, bảng tác nghiệp **KTV Mobile 4G (`KtvFieldBoard.tsx`)**, và **Kho Ngũ Kim KTV (`spare_parts` + `spare_part_logs`)**.

## Bài học rút ra
- Biên bản hiện trường (BM-01/05) và Bảng Phụ cấp là hai mặt của cùng một dữ liệu — mọi cập nhật phải đồng bộ 2 chiều và tôn trọng khóa kỳ lương (`423 Locked`).
