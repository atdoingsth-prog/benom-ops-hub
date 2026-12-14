# Phase 16 — Sales Customer, Orders, Revenue & Payment Overview + POS Transaction Import

- **Date:** 2026-12-14
- **Owner:** Sales / Marketing / BOD (`SalesView.tsx`) + Operations CSV Intake (`DeliveryTrackingView.tsx`)
- **Database Tables Added (additive zero-data-loss):**
  - `pos_receipts` (5,516 slips, `2025-10-08` → `2026-12-14`, indexed on `sales_month`, `sales_date`, `sales_staff`, `pos_terminal`, seeded via `app/server/seeds/pos_receipts_202612.json.gz` — `111.9 KB`)
  - `layer1_monthly_sales` (420 rows = 15 months × 28 Layer 1 categories, `2025-10` → `2026-12 MTD`, indexed on `(store_code, sales_month)`, seeded via `app/server/seeds/layer1_monthly_sales_202612.json.gz` — `13.6 KB`)
- **Backend Additions:**
  - `app/server/lib/salesOverview.mjs` — computes multi-period (`week` | `month` | `quarter` | `year`) KPIs (`customers`, `net_sales_incl`, `AOV`, `ARPC`, `UPT`, void/return risk), payment method breakdown, revenue tier distribution, basket size tiers, peak hour slots & hourly bars, day-of-week mix, Layer 1 category mix, staff productivity, POS terminal share, 15-month POS vs Layer 1 reconciliation, and auto-generated BA strategic insights.
  - `GET /api/sales/overview`, `GET /api/sales/overview/export`
  - `POST /api/sales/import-transactions` — imports `transaction_*.csv` POS Header files with upsert by `slip_no`, cache invalidation, and `POS_TRANSACTION` audit logging.
  - `adminSystem.mjs` updated (`system-status` + `backup`) to include `pos_receipts` and `layer1_monthly_sales`.
- **Frontend Additions (lazy-loaded):**
  - `app/src/components/SalesOverviewPieChart.tsx` — Recharts Pie/Donut with SVG `<filter>` drop shadow, radial hover pop-out (`activeShape`), synced interactive legend, and dynamic center KPI.
  - `app/src/components/SalesCustomerOverviewPanel.tsx` — full VI/EN dashboard with 8 shadowed Pie/Donut charts, KPI cards, BA insights, Excel export, `Import transaction CSV` button, and collapsible 15-month reconciliation table.
  - `DeliveryTrackingView.tsx` — added `Nạp transaction CSV` button alongside `Nạp transaction_detail CSV`.
  - `AuditLogModal.tsx` — registered `POS_TRANSACTION` filter option (VI/EN).
- **Data Integrity Notes:**
  - Explicit `BLOCK_MONTH_MAP` applied during Layer 1 seeding so all 15 months map monotonically by `Kitchen` `Yearly Customer` and match `pos_receipts` item counts exactly.
  - `pos_receipts` preserves `Delete` (89) & `Offset` (89) 1-1 pairs for void-risk auditing while keeping `Sales` (5,296) & `Return` (42) as net revenue/items basis.
