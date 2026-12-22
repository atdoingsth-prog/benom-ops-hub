# Phase 19 — benom hub 2.2: Hoàn Thiện Toàn Diện Khối Product Develop (Tuần 1 Roadmap)

- **Date:** 2026-12-16
- **Baseline:** Commit `b93cac4` (`benom hub 2.1`)
- **Scope:** Phủ 100% SOD của 6 vị trí khối Product Develop (`PD AM`, `Design AM`, `Interior`, `Packaging`, `Merchandise Senior`, `QC Senior`), số hóa trọn vẹn **RACI #1 (NPD & Duyệt Mẫu)** và **RACI #5 (Clearance / Markdown)**, bổ sung **Công nợ NCC (AP) & Hợp đồng/NDA** và **QC Kiểm hàng Lô (AQL & CAPA)**.

## 1. Schema Additive & Schema Parity
- Thêm 5 bảng mới (additive `CREATE TABLE/INDEX IF NOT EXISTS` trong `app/server/db.mjs`, `SCHEMA_VERSION = '2026-12-16-v22'`):
  1. `po_payments` (`idx_po_payments_po`, `idx_po_payments_due`) — lịch cọc/tất toán theo PO, cờ `docs_complete` đủ bộ chứng từ ACC, link Google Drive.
  2. `partner_contracts` (`idx_partner_contracts_code`, `idx_partner_contracts_expiry`) — hợp đồng mua bán/NDA/ký gửi, cảnh báo hết hạn ≤ 30 ngày.
  3. `clearance_proposals` (`idx_clearance_status`, `idx_clearance_barcode`) — đề xuất xả tồn chậm `CLR-YYYYMM-NNN`, tự tính giá xả & biên LN dự kiến (ex-VAT), cổng duyệt `Brand Manager (A)`.
  4. `npd_projects` (`idx_npd_stage`) — 6 cổng phát triển SP mới `NPD-YYYYMM-NNN`, đếm số vòng mẫu (KPI ≤ 3), kích thước bao bì/max stack, link bản vẽ 2D/3D & Dieline Drive, nút chuyển đổi thẳng sang Master SKU (`products`) & Mass PO.
  5. `qc_lot_inspections` (`idx_qcl_po`, `idx_qcl_capa`) — biên bản QC lô `QCL-YYYYMM-NNN` (Sample/Inline/Final), tự tính `% lỗi` vs ngưỡng AQL (`1.0%`), tự khóa `Fail` & mở CAPA bắt buộc khi vượt ngưỡng.
- Đảm bảo **Schema Parity (`GEMINI.md`)**: cập nhật cả 5 bảng vào `GET /api/admin/system-status` và `GET /api/admin/backup` (`adminSystem.mjs`), bổ sung 5 thực thể kiểm toán (`PO_PAYMENT`, `PARTNER_CONTRACT`, `CLEARANCE`, `NPD`, `QC_LOT`) vào `AuditLogModal.tsx`.

## 2. Phân quyền Chi tiết (`app/shared/permissions.mjs`)
- Bổ sung 4 phân hệ con trong ma trận RBAC: `merchandise.ap`, `merchandise.clearance` (có quyền `approve` cho Brand Manager/Admin), `merchandise.npd` (có quyền `approve` để sinh Master SKU), `warranty.qc_lot`.
- Giữ nguyên nguyên tắc cách ly mặc định của `SALES` (`merchandise: {}`), Admin có thể cấp mở rộng từng user qua `ShareUsersModal`.

## 3. Frontend Lazy Modules & Cross-Links
- 4 panel mới đều `React.lazy` + `<Suspense>` để không làm phình initial entry chunk:
  - `ApContractsPanel.tsx` (kèm xuất Excel `GET /api/merchandise/ap-export`)
  - `ClearancePanel.tsx` (kèm cầu nối 1 chạm **Xả hàng** từ các dòng `SLOW_MOVING`/`DOG` trong `SalesPerformancePanel.tsx` qua `NavIntent.prefillClearance`)
  - `NpdPipelinePanel.tsx` (kèm nút **Chuyển Master SKU** & **Tạo Mass PO** trực tiếp vào `PurchaseOrdersPanel`)
  - `QcLotInspectionsPanel.tsx` (tích hợp vào `WarrantyQcView` kèm đồng bộ badge `counts.qc_lot` / `counts.open_capa`)
