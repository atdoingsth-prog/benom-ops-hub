---
id: KB-INDEX
category: router
date: 2026-12-24
status: active
---
# benom Operations Hub — Atomic Knowledge Base (`07_knowledge_base`)

> [!IMPORTANT]
> **Nguyên tắc Truy xuất & Học tập của Agent (Zero-Monolith Policy):**
> 1. **Luôn đọc file `INDEX.md` này đầu tiên**, tìm đúng tag/triệu chứng/giai đoạn cần tra cứu, sau đó **chỉ mở 1–2 file lá liên quan** để tiết kiệm context window và thời gian suy luận.
> 2. **Tuyệt đối không gộp** nhiều case study hoặc lịch sử giai đoạn vào chung một file `.md`.
> 3. Khi phát sinh lỗi mới hoặc hoàn thành một giai đoạn nâng cấp mới, tạo **01 file `.md` mới độc lập** trong `incidents/` hoặc `evolution/` và cập nhật 1 dòng vào bảng chỉ mục bên dưới.

---

## 1. Case Studies Lịch Sử Lỗi & Biện Pháp Khắc Phục (`incidents/`)

| ID | Triệu chứng / Từ khóa | Mức độ | Module / File chính | Tài liệu chi tiết |
|---|---|---|---|---|
| `CS-001` | Render build fail: `vite` / `@tailwindcss/vite` missing khi `NODE_ENV=production` | Critical | `app/package.json`, `render.yaml` | [CS-001-render-vite-tailwind-build.md](./incidents/CS-001-render-vite-tailwind-build.md) |
| `CS-002` | Render Free chặn cổng SMTP (25/465/587), không gửi được email mời user | High | `app/server/mailer.mjs` | [CS-002-render-free-smtp-blocked.md](./incidents/CS-002-render-free-smtp-blocked.md) |
| `CS-003` | Sửa KTV1/KTV2 hoặc ngày giao ở BM-01/BM-05 nhưng Bảng Phụ cấp KTV không đổi | High | `app/server/index.mjs`, `OrdersDispatchView.tsx` | [CS-003-handover-order-ktv-sync.md](./incidents/CS-003-handover-order-ktv-sync.md) |
| `CS-004` | Import `shipments_tracking.csv` bị ghi đè Status & Kho xuất từng dòng hàng | Medium | `app/server/seed.mjs` | [CS-004-shipments-csv-positional-parse.md](./incidents/CS-004-shipments-csv-positional-parse.md) |
| `CS-005` | Route `/api/guides/match` bị `:id` che & DB row title rỗng không khớp HDLR | Medium | `app/server/index.mjs` | [CS-005-guide-matching-blank-title-and-route-shadow.md](./incidents/CS-005-guide-matching-blank-title-and-route-shadow.md) |
| `CS-006` | Rollup cảnh báo circular chunk `vendor-charts <-> vendor-misc` khi `vite build` | Medium | `app/vite.config.ts` | [CS-006-vite-circular-chunk-warning.md](./incidents/CS-006-vite-circular-chunk-warning.md) |
| `CS-007` | Đơn `Khách tự lắp` (`require_install=0`) vẫn giữ KTV & lọt vào bảng Phụ cấp | Critical | `app/server/index.mjs`, `OrdersDispatchView.tsx`, `HandoverModal.tsx`, `PrintModal.tsx` | [CS-007-self-install-ktv-allowance-leak.md](./incidents/CS-007-self-install-ktv-allowance-leak.md) |
| `CS-008` | Nạp CSV ERP/POS lớn tràn RAM 512 MB trên Render Free | High | `app/server/index.mjs` | [CS-008-render-512mb-csv-oom-risk.md](./incidents/CS-008-render-512mb-csv-oom-risk.md) |
| `CS-009` | Keep-alive gửi `HEAD /api/health` lỗi & `cron-job.org` không tự retry cold-start | Medium | `app/server/index.mjs`, `.github/workflows/keep-alive.yml`, `04_apps_script/render_keep_alive.gs` | [CS-009-keepalive-head-and-cronjob-migration.md](./incidents/CS-009-keepalive-head-and-cronjob-migration.md) |
| `CS-010` | Thêm bảng DB / Audit entity mới nhưng quên cập nhật Backup, System Status & Filter UI | High | `app/server/index.mjs`, `AuditLogModal.tsx`, `BackupHealthModal.tsx` | [CS-010-backup-and-audit-schema-drift.md](./incidents/CS-010-backup-and-audit-schema-drift.md) |
| `CS-011` | KPI Tổng Quan lệch Báo cáo 3PL POS do đọc từ bảng `orders` thay vì `delivery_tracking` & lỗi sync `fee = 0` | Medium | `app/server/index.mjs`, `DashboardView.tsx`, `DeliveryTrackingView.tsx` | [CS-011-dashboard-vs-3pl-report-kpi-drift.md](./incidents/CS-011-dashboard-vs-3pl-report-kpi-drift.md) |
| `CS-012` | Double-fetch mount ở Aging/3PL, trùng mã `SUP-*` khi import NCC & tải dư payload FIFO | High | `app/server/index.mjs`, `AgingStockPanel.tsx`, `SupplierDirectoryPanel.tsx`, `DeliveryTrackingView.tsx` | [CS-012-aging-double-fetch-and-supplier-import-collision.md](./incidents/CS-012-aging-double-fetch-and-supplier-import-collision.md) |
| `CS-013` | Upload CSV 9005/3001/POS chậm > 60s, thiếu `clearServerCache()` ở 3PL, double-fetch ở `SalesView`/`SalesPerformancePanel` | High | `db.mjs`, `warehouse.mjs`, `delivery3pl.mjs`, `sales.mjs`, `csvPrecompact.ts`, `SalesView.tsx` | [CS-013-csv-upload-bulk-and-sales-perf-audit.md](./incidents/CS-013-csv-upload-bulk-and-sales-perf-audit.md) |
| `CS-014` | Chuyển tháng/kỳ ở Sales & Operations mất 5–10s (full-table scan `pos_receipts`, 3 double-fetch mới, thiếu `clearServerCache()` ở 3PL/channels) | High | `posCache.mjs`, `salesOverview.mjs`, `salesPerformance.mjs`, `sales.mjs`, `dispatch.mjs`, `delivery3pl.mjs`, `StaffPerformancePanel.tsx`, `SalesBonusPanel.tsx`, `AllTransactionsOrdersPanel.tsx` | [CS-014-month-switch-latency-and-cache-parity.md](./incidents/CS-014-month-switch-latency-and-cache-parity.md) |

---

## 2. Lịch Sử Phát Triển Từng Giai Đoạn (`evolution/`)

| Giai đoạn | Thời gian | Phạm vi chính | Commits | Tài liệu chi tiết |
|---|---|---|---|---|
| `Phase 01` | 2026-11-25 | Foundation MVP v1.0: Render + Turso Cloud, RBAC 4 vai trò, Invite Email | `fc37969`–`ad8ad41` | [phase-01-foundation-mvp.md](./evolution/phase-01-foundation-mvp.md) |
| `Phase 02` | 2026-11-25–26 | POS 3PL Tracking, N-KTV Picker, BM-03/04, QC Returns, ACC Lock & Audit, KTV 4G | `54b12b9`–`4f42f4e` | [phase-02-3pl-dispatch-sprints.md](./evolution/phase-02-3pl-dispatch-sprints.md) |
| `Phase 03` | 2026-11-27 | Tối ưu hiệu năng 4G, Drill-down Kho 9005/3001, Analytics 30/60/90N, `GEMINI.md` | `1c086c5`–`c420f9b` | [phase-03-performance-analytics.md](./evolution/phase-03-performance-analytics.md) |
| `Phase 04` | 2026-11-27 | HDLR `.webp` Visual Library, Gộp/Tách Đơn & 3PL, Gia cố \$0 (Streaming + Backup) | `5d0bdef`–`b3d84b5` | [phase-04-merge-visual-guides-hardening.md](./evolution/phase-04-merge-visual-guides-hardening.md) |
| `Phase 05` | 2026-11-28–29 | Cross-module Deep Links, Báo giá Cước v2.0, Safety Stock & PO, `NumberInput`, VI/EN i18n, GHA Keep-alive | `7aa50a6`–`91a67f7` | [phase-05-deep-links-quote-po-i18n.md](./evolution/phase-05-deep-links-quote-po-i18n.md) |
| `Phase 06` | 2026-11-29 | Tái cấu trúc Module theo SOD (tách `MerchandiseView`), chuẩn hóa KB & vá Schema Drift | `435a857` | [phase-06-sod-modularization.md](./evolution/phase-06-sod-modularization.md) |
| `Phase 07` | 2026-12-03 | Bổ sung 100% KT hộp Max Stack Kho 9005 (~300 m²), sửa KT inline & hiển thị `name_en` toàn app | `0284c01` | [phase-07-max-stack-dims-and-en-names.md](./evolution/phase-07-max-stack-dims-and-en-names.md) |
| `Phase 08` | 2026-12-03 | Aging Stock (3001 & 9005), Tái cấu trúc Kho Vận & ERP, Biểu đồ tồn chồng 3001+9005, 3PL 3M/6M/1Y, EN Dashboard & Hồ sơ NCC | `e8eb1d7` | [PHASE-08-AGING-WAREHOUSE-3PL-SUPPLIERS.md](./evolution/PHASE-08-AGING-WAREHOUSE-3PL-SUPPLIERS.md) |
| `Phase 09` | 2026-12-03 | Tối ưu Pipeline Đọc/Trích xuất, Ẩn dữ liệu khi chưa truy xuất (`include_items=0`, `summary=1`, Dashboard thu gọn), Sơ đồ KB & Vá 4 lỗi | `e8eb1d7` | [phase-09-data-retrieval-optimization-and-audit.md](./evolution/phase-09-data-retrieval-optimization-and-audit.md) |
| `Phase 10` | 2026-12-04 | Phiếu Kho 3 Công Đoạn (Tạo + ghi chú dòng → Kiểm đếm → Admin chốt khóa) & Quy cách đóng gói Stillie (2 kiện) / Raima (nguyên thùng CBM) | `e4a18e8` | [PHASE-10-SLIPS-3STAGE-PACKAGING-RECONCILE.md](./evolution/PHASE-10-SLIPS-3STAGE-PACKAGING-RECONCILE.md) |
| `Phase 11` | 2026-12-05 | Báo giá Vận chuyển: Bỏ Xe Ba Gác khỏi Ahamove & Thay phụ cấp KTV bằng Biểu phí Lắp đặt/Vận chuyển KH (SP & Giá trị ĐH) | `a1fbdf5` | [PHASE-11-QUOTE-INSTALL-TARIFF.md](./evolution/PHASE-11-QUOTE-INSTALL-TARIFF.md) |
| `Phase 12` | 2026-12-06 | Tái cấu trúc Master Data (648 SKU CSV + CRUD), Chuyển P_Handling & P_Install sang tab Allowance, Liên kết Aging Stock | Current Sprint | [PHASE-12-MASTER-DATA-REBUILD-ALLOWANCE-RATES-AGING-LINK.md](./evolution/PHASE-12-MASTER-DATA-REBUILD-ALLOWANCE-RATES-AGING-LINK.md) |
| `Phase 13` | 2026-12-07 | Tách `index.mjs` thành 10 Domain Routers, Cắt trùng lặp Dashboard/Warehouse/NCC, Phân quyền 6 vai trò + Ma trận từng User & Playbook tách riêng | `0fe5527` | [phase-13-modular-routers-dedup-and-granular-rbac.md](./evolution/phase-13-modular-routers-dedup-and-granular-rbac.md) |
| `Phase 14` | 2026-12-13 | Module Sales: Customer Insight 5W+1H, Friction Pareto, Hàng đợi Follow-up, Quick-Capture 30s trong BM-01/05 & Khung tối ưu sau giao lắp | Current Sprint | [PHASE-14-SALES-CUSTOMER-INSIGHT.md](./evolution/PHASE-14-SALES-CUSTOMER-INSIGHT.md) |
| `Phase 15` | 2026-12-13 | Tách Best-Sellers & Slow-Moving từ Dashboard sang Sales & Insight; Phân tích Giá bán, SL, Chi phí, Doanh thu, Lợi nhuận, LN/DT %, DT/CP, GMROI & BCG theo Tuần/Tháng/Quý/Năm × Barcode/Ngành hàng/NCC cho 5 cấp quản lý (VI/EN) | Current Sprint | [PHASE-15-SALES-MARGIN-INTELLIGENCE.md](./evolution/PHASE-15-SALES-MARGIN-INTELLIGENCE.md) |
| `Phase 16` | 2026-12-14 | Tổng quan Khách hàng, Đơn hàng (Slips), Doanh thu, Thanh toán, Khung giờ/Ngày, Ngành hàng Layer 1 & Hiệu suất Thu ngân (Tuần/Tháng/Quý/Năm) kèm biểu đồ quạt/bánh đổ bóng rê chuột nổi + Nạp `transaction_*.csv` (POS Header) & đối soát 15 tháng | Current Sprint | [PHASE-16-SALES-CUSTOMER-PAYMENT-OVERVIEW.md](./evolution/PHASE-16-SALES-CUSTOMER-PAYMENT-OVERVIEW.md) |
| `Phase 17` | 2026-12-16 | Tái cấu trúc UX/UI **benom hub**: Bỏ hẳn sidebar, màn hình Home dạng iPhone App Launcher chia theo phòng ban, điều hướng phân tầng (Level 1 → Level 2 → Level 3) cho toàn bộ 9 module & tinh gọn bộ lọc sang Dropdown | `892694a` | [PHASE-17-BENOM-HUB-APP-LAUNCHER-UX.md](./evolution/PHASE-17-BENOM-HUB-APP-LAUNCHER-UX.md) |
| `Phase 18` | 2026-12-16 | **benom hub 2.1**: Sửa double-fetch Sales Overview, blank `erp` deep-link, sticky header Performance, KTV fast-entry 1 chạm, nâng cấp BA metrics (BCG Median, Annualized GMROI, Weeks of Cover, `merch_aov`, 3PL Cost Recovery, Open Allowance BM-01, Stock Alerts & Safety Reorder) | `b93cac4` | [PHASE-18-V21-PM-BA-REFINEMENTS.md](./evolution/PHASE-18-V21-PM-BA-REFINEMENTS.md) |
| `Phase 19` | 2026-12-16 | **benom hub 2.2 (Tuần 1 — Product Develop):** Công nợ NCC (AP Aging) & Hợp đồng/NDA, Quy trình Clearance/Markdown (RACI #5) nối 1 chạm từ Aging > 6M & BCG Slow-Moving, NPD Pipeline 6 cổng (RACI #1) tạo SKU/PO & QC Kiểm hàng Lô (AQL & CAPA) | `fe521bb` | [PHASE-19-V22-PRODUCT-DEVELOP-COMPLETE.md](./evolution/PHASE-19-V22-PRODUCT-DEVELOP-COMPLETE.md) |
| `Phase 20` | 2026-12-24 | **benom hub 2.3:** Quick CSV Dock, Store 1001 Pop-up, Staff KPI & All Transactions, Quy chế Thưởng NV (`BEN-SAL-Bonus-v1.0`), Product 7-tile phẳng, Hợp nhất Orders+3PL, Tối ưu độ trễ `< 50ms` (`posCache`) & 7 hạng mục PM Audit (`P1`–`P7`) | `d9eca8c`–`3d603f8`+ | [PHASE-20-STORE1001-BONUS-UNIFIED-OPS.md](./evolution/PHASE-20-STORE1001-BONUS-UNIFIED-OPS.md) |
| `Phase 21` | 2026-12-24 | **benom hub 2.4:** Nâng cấp Operations (OTIF + Cân tải KTV, Cycle Count Store 3001, Cảnh báo lệch cước 3PL >15%, Nhắc chốt công mùng 02 & thiếu BM-01) & Module **Brand Admin / OPEX (RACI #6)** | Current Sprint | [PHASE-21-OPS-UPGRADE-AND-OPEX-RACI6.md](./evolution/PHASE-21-OPS-UPGRADE-AND-OPEX-RACI6.md) |

---

## 3. Kiến Trúc & Sắp Xếp Module Theo SOD (`architecture/`)

| Chủ đề | Mục đích tra cứu | Tài liệu chi tiết |
|---|---|---|
| Quy trình & Sơ đồ Tối ưu Đọc Dữ liệu | Sơ đồ 4 tầng Cache, Progressive Disclosure (ẩn dữ liệu tới khi truy xuất), ngân sách Wire KB & Checklist | [DATA-RETRIEVAL-PIPELINE.md](./architecture/DATA-RETRIEVAL-PIPELINE.md) |
| Ma trận SOD ↔ Module *(v2.3)* | Đối chiếu 13 vị trí `01_org_sod/` với App Launcher (Product 7-tile phẳng, Store 1001, Sales Bonus, Unified Orders+3PL), 6 roles + 32 submodules & luồng `NavIntent` | [SOD-MODULE-MATRIX.md](./architecture/SOD-MODULE-MATRIX.md) |
| Lộ trình tách Backend Router *(Archived)* | Tài liệu lịch sử kế hoạch chia nhỏ `app/server/index.mjs` (đã hoàn tất Phase 13 + Phase 20 P3; xem `AGENTS.md` cho bản đồ hiện tại) | [BACKEND-MODULARIZATION-ROADMAP.md](./architecture/BACKEND-MODULARIZATION-ROADMAP.md) |
| Sơ đồ Truy xuất Web App & Định tuyến Agent | Sơ đồ 4 tầng Cache + Granular RBAC, cắt trùng lặp và bản đồ định tuyến Agent tiết kiệm token | [WEBAPP-AND-AGENT-TOPOLOGY.md](./architecture/WEBAPP-AND-AGENT-TOPOLOGY.md) |
| Playbook Scale Database & Observability | Chuyển hóa 10 nguyên lý Scale DB (Indexing, Cache-Aside/Stampede, Pooling, Replication, Partitioning, Sharding, Metrics) vào lộ trình `benom hub` | [DATABASE-SCALING-PLAYBOOK.md](./architecture/DATABASE-SCALING-PLAYBOOK.md) |
