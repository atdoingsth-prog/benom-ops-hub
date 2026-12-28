# AGENTS.md — Fast Routing Map for **benom hub**

> Read this file FIRST to locate code, tables, and commands in 1 turn without scanning the whole workspace. Follow all engineering rules in `GEMINI.md`.

## 1. Tech Stack & Hosting ($0 Free Tier)
- **Frontend:** React 19 + TypeScript + Vite 6 + Tailwind v4 (`app/src/`), **benom hub 3.0** Compact Warmth UX (Floating Center Dock + Hover Top Icon Ribbon + `Ctrl+K` Command Palette).
- **Backend:** Express ESM (`app/server/index.mjs` mounts 13 domain routers + 8 sub-routers = 21 modular files in `app/server/routes/`).
- **Database:** Local SQLite (`app/data/benom_ops.db`, WAL mode) / Turso Cloud libSQL (`60` tables: `59` business + `schema_meta`).
- **Deploy:** Render Free (`512 MB` RAM) + GitHub auto-deploy on push to `main` + `cron-job.org` 10m keep-alive (`08:00–20:00` GMT+7).

## 2. Backend Domain Routers (`app/server/routes/`)
| Router | Ownership | Key Tables |
|---|---|---|
| `authUsers.mjs` | Auth JWT, 6 roles + 33-submodule per-user RBAC | `users` |
| `adminSystem.mjs` | Health, 59-table Backup (Gzip), System Status, Audit Logs | `audit_logs` + all 59 business tables |
| `dashboard.mjs` | 6-Pillar Hub Summary, Store 3001/9005 alerts, Purchase Suggestions | `pos_receipts`, `erp_snapshots`, `orders`, `delivery_tracking` |
| `sales.mjs` *(mounts `salesInsightRoutes.mjs`, `salesBonusRoutes.mjs`)* | Overview, Margin/BCG, Staff KPI (-VAT), 5W+1H Insight, Sales Bonus (`BEN-SAL-Bonus-v1.0`) | `pos_receipts`, `pos_slips`, `pos_weekly_sales`, `layer1_monthly_sales`, `customer_insights`, `staff_sales_kpis`, `sales_bonus_*` |
| `dispatch.mjs` | Orders (OTIF + KTV 7D Load), All Transactions, KTV Field, BM-01/05 Handovers, Merge | `orders`, `order_items`, `handovers`, `order_meta_overrides`, `sales_channels` |
| `delivery3pl.mjs` | 3PL Report (POS + >15% Tariff Variance Alert), Merge/Unmerge, Slip Detail, Shipping Tariffs | `delivery_tracking`, `pos_slips`, `shipping_tariffs` |
| `warehouse.mjs` *(mounts `warehouseAgingRoutes.mjs`, `store1001Routes.mjs`, `cycleCountRoutes.mjs`)* | WH 9005 (Slips/Stock/MaxStack/Reconcile), Store 3001 (+ Cycle Count), Store 1001 Pop-up, Aging FIFO, ERP CSV, Spare Parts | `warehouse_slips`, `warehouse_slip_items`, `erp_snapshots`, `stock_aging_*`, `erp_purchase_receipts`, `store_1001_stock`, `store_cycle_counts*`, `spare_parts*` |
| `allowance.mjs` | KTV Monthly Allowance, Mùng 02 Cut-off & Missing BM-01 Alerts, Lock/Unlock (`423`), Rate table | `orders`, `handovers`, `allowance_locks`, `staff` |
| `opex.mjs` | Brand Admin & Payment Requests (4-step RACI #6), OPEX Budget vs Actual, Cross-Module Pull (PO/3PL/Bonus) | `payment_requests`, `opex_budgets` |
| `merchandise.mjs` *(mounts `merchandiseApRoutes.mjs`, `merchandisePortfolioRoutes.mjs`, `supplierEvalRoutes.mjs`)* | POs & Calendar, Suppliers, Supplier Evaluation (70/30 & 12-8-10), AP/Contracts/Payment Terms, Clearance (RACI #5), NPD (RACI #1), Portfolio Matrix | `purchase_orders*`, `partners`, `po_payments`, `payment_terms`, `partner_contracts`, `clearance_proposals`, `npd_projects`, `supplier_*` |
| `membership.mjs` | Membership CRM, 2027 Loyalty Tiers, E-Vouchers, Care Logs & POS Slip Sync | `members`, `member_slips`, `vouchers`, `member_vouchers`, `member_care_logs` |
| `master.mjs` | Master Data 680+ SKUs, Naming Dict, HDLR/HDBQ Guides | `products`, `warehouses`, `product_guides` |
| `warrantyQc.mjs` | BM-02 Warranty, BM-03, BM-04, QC Returns, QC Lot AQL/CAPA, Support Logs | `warranty_tickets`, `bm03_*`, `bm04_*`, `qc_factory_returns`, `qc_lot_inspections`, `support_logs` |

## 3. Shared Libraries & Performance Critical Files
- `app/shared/permissions.mjs` — Single source of truth for 6 roles (`ADMIN`, `OPS`, `PRODUCT`, `SALES`, `KTV`, `VIEWER`) & 32 granular sub-modules.
- `app/server/lib/cache.mjs` — In-memory server cache (`getServerCache`, `setServerCache`, `clearServerCache`) & Vietnam GMT+7 helpers (`getVnIsoDate`, `getVnDateTime`, `getVnYearMonth`).
- `app/server/lib/posCache.mjs` — Shared 15-min Raw-Data Caches (`loadPosReceiptsLean`, `loadPosSlipNetExclMap`, `calcNetSalesExcl`, `DEFAULT_VAT_RATE`, `loadTerminalStoreMap`, `resolveStoreCode`, `loadLayer1Monthly3001`, `loadProductNameLookup`).
- `app/server/lib/salesOverview.mjs`, `salesPerformance.mjs`, `salesBonus.mjs`, `erpAnalytics.mjs` — Analytics engines.
- `app/src/lib/salesBonusPrint.ts` — 5 A4 print form builders & constants for `SalesBonusPanel.tsx`.
- `app/src/components/OrderFormModals.tsx` — Lazy-loaded Create/Edit Order modals extracted from `OrdersDispatchView.tsx`.

## 4. Standard Commands (Windows PowerShell 5.1 — use `;`, NOT `&&`)
```powershell
Set-Location "app"
npx tsc --noEmit
npm run build
@(Select-String -Path ".\dist\assets\*.js" -Pattern "benom2026" -SimpleMatch).Count
```

## 5. Workspace Skills & Knowledge Base Entrypoint
- **Workspace Skills (`.gemini/skills/`):**
  - `.gemini/skills/benom-release-gate/SKILL.md` — Pre-commit/deploy verification checklist (TS, Vite build, leak scan, RBAC/latency smoke).
  - `.gemini/skills/benom-turso-perf/SKILL.md` — Turso Cloud + Render Free 512 MB RAM performance & caching rules.
- **Knowledge Base:** Always start at `07_knowledge_base/INDEX.md` and read only 1–2 leaf files (`incidents/`, `evolution/`, `architecture/`).
- **Archives & Raw Data:** Obsolete Apps Script & historical one-off import scripts are archived in `99_archive/` and `app/server/scripts/archive/`. Ignore raw local archive folders `03_data/` (~400 MB) and `05_imported_benom/` (~9 MB) — both are gitignored.
