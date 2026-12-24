# benom hub — Engineering & Post-Feature System Audit Standard (v2.3)

## Mandatory Rule: Full-System Review & Optimization After Every New Feature
Whenever any new feature, endpoint, modal, chart, or workflow is added to `benom hub` (`app/`), you **MUST** perform a full-system review and optimization pass before considering the task complete:

### 1. Frontend Bundle, Lazy Loading & Zero Double-Fetch
- **Never eagerly import** modals (`*Modal.tsx`), heavy drill-down panels (`*DrilldownPanel.tsx`), secondary sub-tab boards (`KtvFieldBoard`, `SparePartsPanel`, `SalesBonusPanel`, `ApContractsPanel`, `ClearancePanel`, `NpdPipelinePanel`, `QcLotInspectionsPanel`), or Recharts components into views that do not always render them on first paint. Use `React.lazy(() => import(...))` + `<Suspense>` and conditionally render modals only when active.
- **Anti-Double-Fetch Rule:** Never call `setMonth(res.month)` or `setPeriod(res.period)` inside `load()` when `month`/`period` is in the `useEffect` dependency array. Always render dropdowns with `value={month || data?.month || ''}` and keep `cacheMs: 120000` (2 min) on read-only reporting endpoints (`apiSend`/`apiUpload` automatically invalidate client cache).
- Keep `vite.config.ts` `manualChunks` free of Rollup circular chunk warnings (`vendor-react`, `vendor-icons`, `vendor-charts`).
- Reuse shared formatters (`fmtVnd`, `fmtNum` in `src/api.ts`) and memoize expensive table/chart derivations with `useMemo`.
- Keep secondary lists paginated or expandable (`Top 6 → Top 50`, or `limit`/`offset` with `X-Total-Count`) so initial page paint stays minimal on mobile 4G.

### 2. Backend Query Efficiency, Raw-Data Caching & Turso Cloud RTT
- **Use Shared Raw-Data Caches (`app/server/lib/posCache.mjs`) for POS/ERP/Catalog:** Never run unfiltered `SELECT * FROM pos_receipts` or `GROUP BY` on `erp_snapshots` per filter switch. Reuse `loadPosReceiptsLean()`, `loadLayer1Monthly3001()`, `loadProductNameLookup()`, and `sales:perf:raw_base` (15-min TTL) + computed result caches (3–5 min TTL) so switching months/timeframes executes in RAM (`< 50ms`, 0 Turso RTT).
- **Mandatory Cache Invalidation:** Every `POST`, `PUT`, `DELETE`, `merge`, `unmerge`, or CSV upload route across all 11 routers (`app/server/routes/*.mjs`) MUST call `clearServerCache()` before returning so cached summaries never go stale.
- **Avoid N+1 and sequential DB round-trips:** Batch multi-row lookups with `batchQueryByIds()` / `WHERE ... IN (...)`, run independent queries in `Promise.all()`, and group multi-row writes with `dbBatch()` or `dbBulkWrite()`.
- **Index every new lookup/filter column:** Whenever a new query filters or joins on a column, add `CREATE INDEX IF NOT EXISTS ...` in `app/server/db.mjs` without duplicating existing index prefixes.
- **Zero-data-loss additive migrations only:** Never drop or recreate existing tables; all schema updates in `db.mjs` must be safe on live Local SQLite and Turso Cloud (`CREATE TABLE/INDEX IF NOT EXISTS`, `try/catch ALTER TABLE`).

### 3. SOP, Finance & Security Parity (Frontend ↔ Backend)
- Enforce every business guardrail on **both** UI and backend API:
  - **Self-install (`require_install = 0` / `Khách hàng tự lắp đặt`):** Always lock UI picker AND clear KTV fields (`[]`) on `POST/PUT /api/orders`, `POST /api/orders/:id/generate-handover`, `PUT /api/handovers/:id`, and PDF print payloads so technician allowance never leaks.
  - **Heavy goods (`>= 25 kg`):** Require `>= 2 KTV` whenever `require_install = 1` and `status != 'Cancelled'`.
  - **Locked periods (`423 Locked`):** Respect lock checks on Allowance periods (`allowance_locks`) and Sales Bonus periods (`sales_bonus_periods.locked = 1`).
  - **Timezone:** Always use Vietnam GMT+7 helpers (`getVnIsoDate`, `getVnDateTime`, `getVnYearMonth` from `app/server/lib/cache.mjs`) for cut-off rules, document numbering, and SLA timestamps.
  - **Security & Granular RBAC:** Never leak default passwords or quick-login helpers into production bundles (`LEAK_COUNT=0` in `dist/assets/*.js`); enforce 6-role + 32-submodule granular RBAC (`ADMIN`, `OPS`, `PRODUCT`, `SALES`, `KTV`, `VIEWER` + per-user `permissions_json` in `app/shared/permissions.mjs`) and write `audit_logs` on sensitive mutations.

### 4. Mandatory Pre-Completion Verification
Before reporting done (and before any commit/deploy), run and pass (PowerShell 5.1 syntax: use `;` and `$LASTEXITCODE`, no `&&`/`||`):
1. `npx tsc --noEmit` (0 errors)
2. `npm run build` (0 circular chunk warnings; check entry chunk `< 20 kB` gzip)
3. Production bundle secret-leak check (`LEAK_COUNT=0` for `benom2026` in `dist/assets/*.js`)
4. Targeted API/functional verification for the new feature and impacted flows (cleaning up any temporary test rows afterward).

### 5. Atomic Knowledge Base & Schema Parity
- **Query `AGENTS.md` + `07_knowledge_base/INDEX.md` first:** Open only the 1–2 relevant leaf `.md` files (`incidents/`, `evolution/`, `architecture/`) — never bloat context with unrelated docs, and never merge case studies into a single monolithic `.md` file.
- **Record incidents & phases atomically:** After fixing a non-trivial bug or shipping a feature phase, add a new standalone file in `07_knowledge_base/incidents/CS-XXX-*.md` or `07_knowledge_base/evolution/` and register it in `07_knowledge_base/INDEX.md`.
- **Schema & Audit Parity:** Whenever adding a new DB table in `app/server/db.mjs` or a new `logAudit(..., entityType)` in any router (`app/server/routes/*.mjs`), immediately update `GET /api/admin/backup` and `GET /api/admin/system-status` in `app/server/routes/adminSystem.mjs` AND `app/src/components/AuditLogModal.tsx` in the same change.
- **SOD Alignment:** Align module ownership and cross-module `NavIntent` links with `07_knowledge_base/architecture/SOD-MODULE-MATRIX.md` & `01_org_sod/` (13 headcount, 6 RACI workflows).
