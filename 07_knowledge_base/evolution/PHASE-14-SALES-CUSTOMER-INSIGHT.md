---
id: PHASE-14
category: evolution
date: 2026-12-13
status: active
---
# Phase 14: Module Sales — Customer Insight (5W+1H) & Khung Thu Thập Tối Ưu Sau Giao Lắp

## 1. Mục tiêu & Phạm vi
1. **Database & RBAC (`app/shared/permissions.mjs`, `app/server/db.mjs`):**
   - Bổ sung phân hệ RBAC `'sales'` (`view`, `create`, `update`, `delete`, `export`) cho 6 vai trò (`ADMIN`, `SALES`, `OPS`, `KTV` ghi hiện trường, `PRODUCT` đọc, `VIEWER`).
   - Tạo bảng `customer_insights` + 3 index (`idx_ci_invoice`, `idx_ci_outcome`, `idx_ci_date`) nâng `SCHEMA_VERSION = '2026-12-13-v1'`, kèm auto-seed `customer_insights_seed_v1` từ gói nén `app/server/seeds/customer_insights_202612.json.gz` (37 đơn hàng thực tế: 25 đã ghi nhận 5W+1H, 12 đơn chờ bổ sung).
   - Cập nhật đồng bộ `customer_insights` trong `GET /api/admin/system-status`, `GET /api/admin/backup` và `AuditLogModal.tsx` (`CUSTOMER_INSIGHT`).
2. **Backend Sales Router (`app/server/routes/sales.mjs`):**
   - `GET /api/sales/insights`: join batch theo `invoice_no` với `orders`, `pos_slips`, `delivery_tracking`, `handovers` (trả về KPI phủ dữ liệu, chất lượng hành trình, Kênh mua, Không gian, Động lực chốt đơn, Phân khúc KH, Friction Pareto 5W -> Giải pháp chuẩn hóa, và Hàng đợi Sales Follow-up).
   - `GET /api/sales/insights/pending-orders`, `/by-invoice/:invoiceNo`, `POST/PUT/DELETE`, `POST /import-csv` (chuẩn hóa barcode Excel `.0` và suy luận tags), `GET /export` (Excel 2 sheet).
3. **Frontend Module Sales & Tích hợp Quy trình Sau Giao Lắp (VI + EN):**
   - `SalesView.tsx` (lazy) gồm 3 tab hỗ trợ đầy đủ song ngữ Việt–Anh (`useI18n`, `ciLabel`, `pSummary`, `fixEn` từ `sales.mjs` & `customerInsight.ts`): **Tổng hợp Insight & Pareto 5W+1H**, **Hồ sơ 5W+1H từng đơn**, và **Đề xuất Tối ưu Sau Giao Lắp**, kèm `CustomerInsightModal.tsx` (lazy).
   - Tích hợp **Quick 30s 5W+1H Capture** trực tiếp trong `HandoverModal.tsx` (`BM-01/05`) và nút nhảy `Insight` tại từng đơn hàng trong `OrdersDispatchView.tsx`.

## 2. Kiểm thử (`GEMINI.md`)
- `npx tsc --noEmit`: 0 lỗi.
- `npm run build`: 0 circular chunk warning (`SalesView` 9.72 kB gzip, `CustomerInsightModal` 4.50 kB gzip).
- `LEAK_COUNT=0` trong `dist/assets/*.js`.
- API CRUD + Export Excel + System Status/Backup parity + Browser UI tại `http://localhost:3005`.
