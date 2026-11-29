---
id: PHASE-06
category: evolution
phase: 06
date: 2026-11-29
commits: []
modules: [merchandise, dashboard, warehouse, admin, kb]
status: completed
---
# Giai đoạn 06 — Tái Cấu Trúc Module Theo SOD & Kho Tri Thức Nguyên Tử

## Vấn đề trước khi tái cấu trúc
1. Sau `c595b3f`, phân hệ **Đặt hàng & Thu mua (PO / Safety Stock)** đang bị đặt chia đôi: phần *Đề xuất tồn an toàn* nhúng trong `DashboardView`, còn phần *Quản lý Đơn Đặt Hàng PO* lại nằm làm tab phụ trong `WarehouseErpView` (vốn thuộc Khối Operations / SC Coordinator). Điều này lệch với cấu trúc **SOD (`SOD_Product_Team.csv` & `SOD_RACI_Matrix.csv`)**, nơi **Merchandise Senior** trực thuộc **Product Develop AM** chứ không thuộc Operations.
2. Toàn bộ lịch sử lỗi và phát triển chưa được tách thành từng case study độc lập để Agent tra cứu tức thời.
3. Phát hiện 3 độ lệch đồng bộ sau Giai đoạn 05 (`CS-010`): `purchase_orders`, `purchase_order_items`, `shipping_tariffs` chưa có trong `/api/admin/backup` & `system-status`, và `AuditLogModal` thiếu filter `PO`, `PARTNER`, `shipping_tariffs`.

## Những thay đổi đã thực hiện
1. **Kho Tri Thức Nguyên Tử (`07_knowledge_base/`):** tách toàn bộ thành 19 file `.md` chuyên biệt (`INDEX.md`, `evolution/*`, `incidents/CS-001..CS-010`, `architecture/*`).
2. **Tách `MerchandiseView.tsx` thành module độc lập trực thuộc Product Team:**
   - Tập trung **Tồn an toàn & Đề xuất đặt hàng**, **Danh sách PO (Factory / Trading)** và **Hồ sơ Nhà cung cấp (`SupplierOrderModal`)** vào một phân hệ riêng, giữ liên kết 2 chiều với `Dashboard` (nút mở nhanh), `Kho 9005` (tạo phiếu NK từ PO), và `Master & HDLR` (định mức SKU/NCC).
   - Nhóm thanh điều hướng bên trái `App.tsx` theo 4 khối SOD rõ ràng; giữ redirect tương thích ngược nếu link cũ trỏ `warehouse?subTab=po`.
3. **Vá đồng bộ hệ thống:** cập nhật Backup đầy đủ 26/26 bảng, System Status 18 bảng, Audit filter `PO`/`PARTNER`/`shipping_tariffs`, và cập nhật nội dung GitHub Actions keep-alive trong `BackupHealthModal.tsx` + quy tắc `GEMINI.md`.
