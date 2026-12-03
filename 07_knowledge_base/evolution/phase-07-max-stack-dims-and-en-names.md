---
id: PHASE-07
category: evolution
date: 2026-12-03
status: completed
---
# Phase 07 — Hoàn Thiện Kích Thước Hộp Max Stack Kho 9005 & Tên Sản Phẩm Tiếng Anh (`EN`)

## 1. Phạm vi & Thay đổi chính
1. **Bổ sung 100% kích thước hộp (`box_w_cm`, `box_d_cm`, `box_h_cm`) cho Kho 9005 & Calibrate ~300 m² (`app/server/db.mjs`, `app/server/index.mjs`):**
   - Bumped `SCHEMA_VERSION` lên `'2026-12-03-v4'` với migration `dims_en_calib_v2` (additive, idempotent trên cả Local SQLite và Turso Cloud).
   - Bổ sung kích thước sản phẩm/thùng từ Master CSV cho `16` SKU còn thiếu hoặc placeholder `1×1×1` trong DC 9005 (Lumee lamps `34×34×47 cm`, Kinto `74×74×197 mm`, Mello tissue box, Dozy cushion/cover, Aloha/Hola bags, Nuggi cushions, Modi tissue boxes) + backfill tự động từ `length_mm/width_mm/height_mm`.
   - Áp dụng cân bằng greedy cho các SKU non-sofa (tối đa `210 cm` chiều cao chồng) để tổng diện tích Kho 9005 đạt **`300.03 m²`** với toàn bộ `20/20` mã Sofa khóa ở `max_stack <= 2`.
   - Nâng cấp `POST /api/warehouse/max-stack/calibrate` và `PUT /api/warehouse/max-stack` cho phép cập nhật cả `max_stack` lẫn `box_w_cm / box_d_cm / box_h_cm` và từ chối (`400`) nếu Sofa `> 2`.
2. **Chỉnh sửa trực tiếp kích thước hộp trong bảng Max Stack (`app/src/components/Wh9005MaxStackPanel.tsx`, `app/src/views/MasterDataView.tsx`, `GET /api/master/products`):**
   - Cho phép ADMIN/EDITOR bật sửa inline `W × D × H (cm)` ngay trên từng dòng bảng `Max Stack (9005)` với preview diện tích live, đồng thời bổ sung `p.name_en, p.box_w_cm, p.box_d_cm, p.box_h_cm, p.max_stack` vào projection của `GET /api/master/products`.
3. **Chuẩn hóa & Hiển thị `name_en` trên toàn bộ UI khi chuyển sang tiếng Anh (`app/src/i18n.tsx`, `app/server/index.mjs`, toàn bộ Views & Modals):**
   - Điền đủ `32` dòng còn thiếu `name_en` (đạt **`682/682`** SKU có `name_en` hợp lệ, chuẩn Title-Case, khử từ khóa tiếng Việt sót) và thêm endpoint cached `GET /api/master/product-names-en`.
   - Nạp lazy từ điển `{ byBarcode, byVi }` trong `app/src/i18n.tsx` (`pName`, `pSummary`) và áp dụng cho các bảng, biểu đồ, drill-down, báo giá ship, phiếu in (`PrintModal.tsx`), KTV Field Board, QC/Bảo hành, và PO.

## 2. Kết quả kiểm thử
- `npx tsc --noEmit`: 0 lỗi.
- `npm run build`: thành công, 0 cảnh báo circular chunk, `LEAK_COUNT=0`.
- Kiểm tra runtime (`http://localhost:3005`): `WH9005` đạt `109/109` SKU đủ kích thước (`missing_dims: 0`), diện tích `300.03 m²`, `20/20` Sofa `≤ 2`, `682/682` SKU có `name_en`, giao diện **EN** hiển thị đúng tên tiếng Anh trên Dashboard, Master Data, Điều phối, Kho 9005 Max Stack với `0` lỗi console.
