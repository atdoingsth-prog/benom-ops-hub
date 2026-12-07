---
id: PHASE-13
category: evolution
date: 2026-12-07
modules: [server, shared, rbac, dashboard, warehouse, merchandise, kb]
status: completed
---
# Phase 13: Tách Modular Router Backend, Cắt Trùng Lặp & Phân Quyền Chi Tiết 6 Vai Trò + Theo Từng User

## 1. Mục tiêu
1. **Chấm dứt monolith `app/server/index.mjs` (7.688 dòng):** Tách thành 10 Express routers theo miền SOD + 3 helper modules trong `app/server/lib/`, giữ nguyên 100% đường dẫn API và hợp đồng JSON.
2. **Loại bỏ dữ liệu & endpoint trùng lặp:**
   - Xóa `Wh9005DrilldownPanel` và `Store3001DrilldownPanel` khỏi `DashboardView.tsx`, thay bằng deep-link trực tiếp sang `Kho vận & ERP` (`wh9005Sub` / `store3001Sub`).
   - Thêm endpoint nhẹ `GET /api/warehouse/summary?store=9005|3001` để `WarehouseErpView` và `Store3001WarehousePanel` không còn phải gọi `/api/dashboard` (16 queries).
   - Hợp nhất logic cập nhật Nhà cung cấp giữa `PUT /api/master/partners/:code` và `PUT /api/merchandise/suppliers/:code` qua helper dùng chung `upsertSupplier()`.
   - Bổ sung `cacheMs` cho `HandoverModal.tsx` (`/api/master/lookups`, 300s) và `AllowanceRatesPanel.tsx` (`/api/allowance/rates`, 45s).
3. **Phân quyền 6 Vai trò + Tùy chỉnh từng Module cho từng User (FE ↔ BE Parity):**
   - Single Source of Truth tại `app/shared/permissions.mjs` (+ `permissions.d.ts`) dùng chung cho cả Express backend và React frontend:
     - 6 vai trò chuẩn SOD (`ADMIN`, `OPS`, `PRODUCT`, `SALES`, `KTV`, `VIEWER`) + legacy alias `EDITOR -> OPS`.
     - 9 phân hệ (`dashboard`, `orders`, `delivery3pl`, `allowance`, `warehouse`, `merchandise`, `master`, `warranty`, `system`) × 6 thao tác (`view`, `create`, `update`, `delete`, `export`, `approve`).
   - Cột DB additive `users.permissions_json TEXT DEFAULT ''` lưu phần chênh lệch (delta override) so với mặc định vai trò.
   - Middleware `requirePerm(module, action)` & `requireAnyPerm(...)` ở toàn bộ 10 routers; `GET /api/allowance` tự động lọc theo `ktv_list` của chính user khi vai trò chuẩn hóa là `KTV` và không có `allowance.approve/update`.
   - Giao diện `ShareUsersModal.tsx` tích hợp bảng ma trận quyền `V/C/U/D/X/A` ngay khi **Thêm user**, **Phân quyền / Sửa user** (có đánh dấu ô khác mặc định vai trò & nút khôi phục mặc định) và cảnh báo rõ khi **Xóa user**.
4. **Sơ đồ truy xuất & Playbook tái sử dụng:**
   - Xuất bản [WEBAPP-AND-AGENT-TOPOLOGY.md](../architecture/WEBAPP-AND-AGENT-TOPOLOGY.md).
   - Đóng gói kinh nghiệm, quy chuẩn và template sạch bảo mật sang dự án độc lập `d:\Projects\agent-engineering-playbook`.

## 2. File chính thay đổi
- `app/shared/permissions.mjs`, `app/shared/permissions.d.ts`
- `app/server/db.mjs`, `app/server/auth.mjs`, `app/server/index.mjs`
- `app/server/lib/{cache,helpers,erpAnalytics}.mjs`
- `app/server/routes/{authUsers,dashboard,master,dispatch,allowance,warehouse,delivery3pl,merchandise,warrantyQc,adminSystem}.mjs`
- `app/src/api.ts`, `app/src/App.tsx`, `app/src/components/ShareUsersModal.tsx`
- Toàn bộ Views & Panels dùng `canDo(user, module, action)` + deep-link `DashboardView -> WarehouseErpView`.
