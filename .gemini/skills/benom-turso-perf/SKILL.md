---
name: benom-turso-perf
description: Performance patterns for benom hub on Render Free (512 MB RAM) + Turso Cloud libSQL. Use when adding or optimizing Sales, Operations, Warehouse, or Dashboard reporting APIs, CSV uploads, DB indexes, or frontend filter switching.
---

# benom hub — Turso Cloud & Render Free Performance Guide

Target: **< 50 ms** filter/month switching in RAM (`0` Turso Cloud RTT on cached raw data) while staying comfortably under **512 MB RAM** on Render Free.

## 1. Reuse Shared 15-Min Raw-Data Caches (`app/server/lib/posCache.mjs`)
Never run `SELECT * FROM pos_receipts`, `SELECT ... FROM pos_slips`, or `GROUP BY` on `erp_snapshots` on every month/store/granularity switch. Reuse:
- `loadPosReceiptsLean()` — cached lean `pos_receipts` with normalized `store_code` via `loadTerminalStoreMap()`.
- `loadPosSlipNetExclMap()` + `calcNetSalesExcl(slipNo, netSalesIncl, slipExclMap)` — exact tax-excluded sales with centralized `DEFAULT_VAT_RATE = 1.08` fallback.
- `loadLayer1Monthly3001()` — cached Store 3001 monthly category rollup.
- `loadProductNameLookup()` — cached barcode → product name map.
- `sales:perf:raw_base` — shared raw sales/inventory base for `salesPerformance.mjs`.

Pair raw-data caches (15-min TTL) with per-filter computed result caches (`getServerCache`/`setServerCache`, 2–5 min TTL).

## 2. Mandatory Cache Invalidation
Every `POST`, `PUT`, `DELETE`, `merge`, `unmerge`, or CSV upload route in `app/server/routes/*.mjs` **MUST** call `clearServerCache()` before returning so raw & computed caches never drift.

## 3. Database & Bulk Write Patterns (`app/server/db.mjs`)
- **Batch reads:** Use `Promise.all()` for independent queries and `batchQueryByIds()` / `WHERE ... IN (...)` to eliminate N+1 loops.
- **Bulk writes:** Use `dbBulkWrite()` (multi-row `INSERT ... ON CONFLICT DO UPDATE`, chunked for SQLite parameter limits) or `dbBatch()` for CSV uploads instead of row-by-row `dbRun()`.
- **Large CSVs:** Stream >10 MB uploads with `uploadDisk` (`os.tmpdir()` + `readline`), never load 150 MB CSVs into RAM.
- **Indexes:** Add `CREATE INDEX IF NOT EXISTS ...` in `db.mjs` for new lookup/filter columns, avoiding duplicate leading-column prefixes (e.g., if `(store_code, target_month, barcode)` exists, do not add `(store_code, target_month)`).

## 4. Frontend Anti-Double-Fetch & Lazy Loading
- **Zero Double-Fetch:** Never call `setMonth(res.month)` or `setPeriod(res.period)` inside `load()` when `month`/`period` is in the `useEffect` dependency array. Bind dropdowns with `value={month || data?.month || ''}`.
- **Client Cache:** Pass `{ cacheMs: 120000 }` to `apiGet()` on read-only reporting endpoints (`apiSend`/`apiUpload` auto-invalidate).
- **Lazy Load Heavy UI:** Wrap modals (`*Modal.tsx`, `OrderFormModals.tsx`), Recharts views, and secondary sub-tabs in `React.lazy()` + `<Suspense>` and mount modals only when open.
