---
id: ARCH-BACKEND-MODULARIZATION
category: architecture
date: 2026-11-29
modules: [server, backend]
status: archived
completed_date: 2026-12-07
superseded_by: AGENTS.md (Phase 13 + Phase 20 P3: 15 modular routers under app/server/routes/)
---
# Lộ Trình Tách Router Backend (`app/server/index.mjs`) *(Đã hoàn tất & Lưu trữ)*

> [!NOTE]
> **Tài liệu lịch sử (Archived):** Kế hoạch này đã hoàn tất 100% ở **Phase 13** (tách `index.mjs` thành 11 domain routers) và tiếp tục tinh gọn ở **Phase 20 (P3)** thành **15 file router** (`salesInsightRoutes.mjs`, `salesBonusRoutes.mjs`, `warehouseAgingRoutes.mjs`, `store1001Routes.mjs`). Để xem bản đồ router hiện hành, đọc [AGENTS.md](../../AGENTS.md).

## Hiện trạng
- File [app/server/index.mjs](../../app/server/index.mjs) hiện dài hơn **4.700 dòng**, chứa toàn bộ helper tính toán, middleware Gzip/Cache, và ~70 route API của cả 8 phân hệ trong cùng 1 file.
- Frontend đã được tách modular qua `views/` và `components/` kèm `React.lazy`, nhưng Backend vẫn là một monolith file duy nhất.

## Mục tiêu kiến trúc đề xuất (cho Sprint tái cấu trúc Backend tiếp theo)
Tách theo đúng ranh giới SOD mà **không làm thay đổi bất kỳ URL endpoint hay response JSON nào**:

```text
app/server/
├── index.mjs                  # Express bootstrap, Gzip/Cache middleware, mount routers, static DIST_DIR
├── db.mjs                     # Turso Cloud / Local SQLite + additive migrations + indexes
├── auth.mjs                   # HMAC token, RBAC requireAuth / requireRoles
├── mailer.mjs                 # Brevo / Apps Script / SMTP
├── lib/
│   ├── helpers.mjs            # num(), getVnIsoDate/DateTime/YearMonth, calcDistanceAllowance(), fastCsvLine()
│   ├── audit.mjs              # logAudit(), TTL cache helpers
│   └── upload.mjs             # upload (25MB RAM) + uploadDisk (150MB os.tmpdir stream)
└── routes/
    ├── authUsers.mjs          # /api/health, /api/auth/*, /api/users*
    ├── dashboard.mjs          # /api/dashboard*, /api/dashboard/purchase-suggestions, /api/dashboard/supplier-info
    ├── merchandise.mjs        # /api/purchase-orders* (Product Team - Merchandise)
    ├── master.mjs             # /api/master/*, /api/guides*
    ├── dispatch.mjs           # /api/orders*, /api/handovers*
    ├── allowance.mjs          # /api/allowance*
    ├── warehouse.mjs          # /api/slips*, /api/erp/upload, /api/toannhat/*, /api/spare-parts*
    ├── delivery3pl.mjs        # /api/delivery-tracking*, /api/shipping/tariffs*
    ├── warrantyQc.mjs         # /api/warranty*, /api/qc-returns*, /api/bm03*, /api/bm04*, /api/support-logs*
    └── adminSystem.mjs        # /api/audit-logs, /api/admin/system-status, /api/admin/backup
```

## Quy tắc khi thực hiện tách
1. **Không sửa path API** (`/api/purchase-orders`, `/api/dashboard/purchase-suggestions`, v.v.) để frontend & deep-links hoạt động không cần đổi URL.
2. **Dùng chung middleware TTL cache invalidation** đặt tại `app.use('/api', ...)` trong `index.mjs` trước khi mount các router.
3. Chạy đầy đủ `npx tsc --noEmit`, `npm run build`, `test_hardening.mjs`, và `bench_perf.mjs` sau khi tách từng nhóm router.
