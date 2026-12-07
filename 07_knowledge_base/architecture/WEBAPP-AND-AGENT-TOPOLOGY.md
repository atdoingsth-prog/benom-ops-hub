---
id: ARCH-WEBAPP-AGENT-TOPOLOGY
category: architecture
date: 2026-12-07
modules: [architecture, performance, rbac, kb]
status: active
---
# Sơ Đồ Kiến Trúc Truy Xuất Dữ Liệu Web App & Định Tuyến Agent (`Phase 13`)

Tài liệu này là bản đồ trung tâm giúp:
1. **Giảm thời gian truy xuất & lưu lượng mạng 4G:** Loại bỏ gọi chéo endpoint nặng (`/api/dashboard` từ các panel con) và loại bỏ modal/panel trùng lặp giữa Dashboard và các phân hệ nghiệp vụ.
2. **Tiết kiệm Token & Quota cho AI Agents:** Thay vì đọc file monolith `7.688` dòng, Agent đi từ `INDEX.md` thẳng tới đúng file router `200–750` dòng theo miền nghiệp vụ.

---

## 1. Sơ đồ Truy xuất Dữ liệu 4 Tầng & Phân Quyền Chi Tiết (Runtime Web App)

```mermaid
flowchart TD
    UI["React Views & Lazy Panels (App.tsx -> Views)"] -->|"canDo(user, module, action)"| Cache0["Tier 0: Client apiGet Cache + Inflight Dedup (src/api.ts)"]
    Cache0 -->|"Gzip HTTP + Bearer HMAC Token"| Auth["Tier 1: requireAuth + buildAuthUserPayload (server/auth.mjs)"]
    Auth -->|"permissions_json + Role Defaults"| Gate["RBAC Middleware: requirePerm(module, action)"]
    Gate -->|"GET Hit (15s–45s TTL)"| Cache1["Tier 1b: Short-TTL Server Cache (server/lib/cache.mjs)"]
    Gate -->|"Mutation POST/PUT/DELETE"| Invalidate["Auto invalidateCache() + logAudit()"]
    Gate -->|"Cache Miss"| Routers["Tier 2: 10 Domain Routers (app/server/routes/*.mjs)"]

    Dashboard["DashboardView.tsx (Executive Summary)"] -->|"Deep Link NavIntent (wh9005Sub / store3001Sub)"| WarehouseView["WarehouseErpView.tsx"]
    WarehouseView -->|"/api/warehouse/summary?store=9005|3001"| R_WH["routes/warehouse.mjs"]
    R_Dash["routes/dashboard.mjs"] -->|"GET /api/dashboard"| SharedAnalytics["lib/erpAnalytics.mjs"]
    R_WH --> SharedAnalytics
    R_Master["routes/master.mjs"] -->|"upsertSupplier()"| SharedHelpers["lib/helpers.mjs"]
    R_Merch["routes/merchandise.mjs"] -->|"upsertSupplier()"| SharedHelpers

    Routers --> DB["Tier 3: SQLite / Turso Cloud + Batch/IN Queries + Indexes (server/db.mjs)"]
    DB --> UsersTbl["users.permissions_json (Delta Override)"]
```

### Quy tắc cắt trùng lặp đã áp dụng
- **Dashboard ↔ Kho vận:** `DashboardView.tsx` chỉ giữ KPI + biểu đồ tổng quan; khi click vào card/biểu đồ Tồn Âm 3001, Cảnh báo bổ sung hàng hay Mức chiếm m² Kho 9005 sẽ deep-link thẳng sang `WarehouseErpView` đúng tab (`stock` / `alerts`) thay vì nhúng bản sao `Wh9005DrilldownPanel` hoặc `Store3001DrilldownPanel`.
- **Warehouse Summary nhẹ:** `WarehouseErpView.tsx` và `Store3001WarehousePanel.tsx` gọi `/api/warehouse/summary?store=9005` hoặc `?store=3001` thay vì kéo toàn bộ `/api/dashboard` (16 queries).
- **Supplier Single Write Path:** Cả `PUT /api/master/partners/:code` và `PUT /api/merchandise/suppliers/:code` dùng chung `upsertSupplier()` trong `app/server/lib/helpers.mjs`.

---

## 2. Sơ đồ Định Tuyến Agent Tiết Kiệm Token & Quota

```mermaid
flowchart LR
    Task["Yêu cầu người dùng"] --> KB["Bước 1: Đọc 07_knowledge_base/INDEX.md (~65 dòng)"]
    KB --> Leaf["Bước 2: Mở tối đa 1–2 file lá (incidents/ hoặc architecture/)"]
    Leaf --> Pick{"Xác định miền cần sửa"}

    Pick -->|"RBAC / Phân quyền FE+BE"| Perm["app/shared/permissions.mjs + auth.mjs + ShareUsersModal.tsx"]
    Pick -->|"Dashboard & KPI"| R1["routes/dashboard.mjs + DashboardView.tsx"]
    Pick -->|"Đơn hàng / KTV / BM-01/05"| R2["routes/dispatch.mjs + OrdersDispatchView.tsx"]
    Pick -->|"Giao hàng 3PL / Báo giá"| R3["routes/delivery3pl.mjs + DeliveryTrackingView.tsx"]
    Pick -->|"Phụ cấp & Định mức"| R4["routes/allowance.mjs + AllowanceView.tsx"]
    Pick -->|"Kho 9005 / Store 3001 / Aging / Slips"| R5["routes/warehouse.mjs + WarehouseErpView.tsx"]
    Pick -->|"PO & NCC (Product Team)"| R6["routes/merchandise.mjs + MerchandiseView.tsx"]
    Pick -->|"Master SKU / Guides / Dict"| R7["routes/master.mjs + MasterDataView.tsx"]
    Pick -->|"Bảo hành / BM-03/04 / QC"| R8["routes/warrantyQc.mjs + WarrantyQcView.tsx"]
    Pick -->|"Auth / Users / Backup / Audit"| R9["routes/authUsers.mjs + routes/adminSystem.mjs"]

    Perm --> Verify["Bước 3: tsc --noEmit + npm run build + LEAK_COUNT=0 + API tests"]
    R1 --> Verify
    R2 --> Verify
    R5 --> Verify
```

---

## 3. Bản Đồ Router Backend & Quyền Module Tương Ứng

| File | Số dòng | Module Key (`permissions.mjs`) | Endpoints / Nhiệm vụ chính |
|---|---:|---|---|
| `app/shared/permissions.mjs` | 361 | *(Single Source of Truth)* | 6 vai trò chuẩn (`ADMIN`, `OPS`, `PRODUCT`, `SALES`, `KTV`, `VIEWER`) + `EDITOR` alias, 9 modules × 6 actions |
| `app/server/index.mjs` | 147 | *(Orchestrator)* | Express setup, Gzip, static dist serving, mount 10 routers |
| `app/server/auth.mjs` | 174 | *(Auth & Guard)* | HMAC token, `buildAuthUserPayload()`, `requirePerm()`, `requireAnyPerm()` |
| `app/server/lib/cache.mjs` | 62 | *(Cache Layer)* | Short-TTL in-memory cache + pattern invalidation |
| `app/server/lib/helpers.mjs` | 315 | *(Shared Domain Utils)* | VN GMT+7 helpers, `logAudit()`, `upsertSupplier()`, Multer disk stream, generators |
| `app/server/lib/erpAnalytics.mjs` | 477 | *(Analytics Engine)* | Footprint 9005/3001, `getStore3001Alerts()`, `computePurchaseDataset()` |
| `app/server/routes/authUsers.mjs` | 205 | `system` | `/api/health`, `/api/auth/*`, `/api/users*` (`permissions_json` delta) |
| `app/server/routes/dashboard.mjs` | 631 | `dashboard` | `/api/dashboard*`, analytics 30/60/90 ngày, safety-stock insights |
| `app/server/routes/dispatch.mjs` | 769 | `orders` | `/api/orders*`, `/api/handovers*`, route schedule, merge orders |
| `app/server/routes/delivery3pl.mjs` | 739 | `delivery3pl` / `orders` | `/api/delivery-tracking*`, POS upload, `/api/shipping/tariffs*` |
| `app/server/routes/allowance.mjs` | 339 | `allowance` | `/api/allowance*`, rates CRUD, ACC period lock, KTV self-scope filter |
| `app/server/routes/warehouse.mjs` | 1966 | `warehouse` | `/api/warehouse/summary`, `/api/slips*`, ERP upload, Aging FIFO, 9005 Max Stack, Spare parts |
| `app/server/routes/merchandise.mjs` | 598 | `merchandise` | `/api/purchase-orders*`, `/api/merchandise/suppliers*` |
| `app/server/routes/master.mjs` | 591 | `master` | `/api/master/*`, `/api/guides*`, `/api/staff` |
| `app/server/routes/warrantyQc.mjs` | 350 | `warranty` | `/api/warranty*`, `/api/bm03*`, `/api/bm04*`, `/api/qc-returns*`, `/api/support-logs*` |
| `app/server/routes/adminSystem.mjs` | 158 | `system` | `/api/admin/backup`, `/api/admin/system-status`, `/api/admin/audit-logs`, `/api/admin/verify-password` |
