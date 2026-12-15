# Phase 18 — benom hub 2.1: PM/UX, BA Decision Metrics & Capacity Guardrails

- **Date:** 2026-12-16
- **Baseline:** Commit `892694a` (`benom hub 2.0`)
- **Scope:** Zero breaking schema or API contract changes; additive UI/UX refinements + BA statistical & decision metrics across Dashboard, Sales Analytics, Warehouse, Dispatch, and Permissions.

## 1. PM / UX Refinements
1. **Sales Customer Overview (`SalesCustomerOverviewPanel.tsx`) & Deep-Link (`SalesView.tsx`):**
   - Removed automatic `if (!p) setPeriod(res.period)` inside `load()` that caused double-fetching `/api/sales/overview` on mount, and added `cacheMs: 30000` (with `force: true` after CSV upload).
   - Updated `SalesView.tsx` `navIntent` consumer to handle `subTab: 'overview'` and `'insight'` alongside `'performance'` so Dashboard drill-through opens directly into the target view.
2. **Warehouse Launcher (`WarehouseErpView.tsx`):**
   - Fixed blank screen on `subTab === 'erp'` deep-link by routing initial/consumed `erp` intent to `wh9005` + `setShowErpModal(true)` and restoring the `Nạp ERP CSV (9005 & 3001)` launcher tile for authorized `warehouse.approve` users.
3. **KTV Fast-Entry (`App.tsx`, `OrdersDispatchView.tsx`):**
   - KTV role users without `dashboard` access auto-land directly on `orders` → `ktv_today` upon login/reload (1 click instead of 4), while preserving `#home` if clicked explicitly.
4. **Sticky Table Header & Matrix Usabilities (`SalesPerformancePanel.tsx`, `ShareUsersModal.tsx`):**
   - Made first column `SortTh` (`k === 'name'`) `sticky left-0 z-30` to stay aligned with sticky `td` cells on horizontal mobile scroll.
   - Added `Mở rộng tất cả / Thu gọn tất cả` quick toggle to the 28-submodule `PermissionMatrixEditor`.

## 2. BA Decision-Support Upgrades
1. **6-Pillar Executive Dashboard (`/api/dashboard/hub-summary`, `DashboardView.tsx`):**
   - **Operations:** Added current VN month completion stats (`month_orders`, `month_done`, `month_completion_pct`), overdue `BM-02` SLA count (`sla_resolve_at < getVnDateTime()`), and `Handovers` shortcut.
   - **Warehouse:** Added `negative_skus_3001` & `replenish_needed_count` (`getStore3001Alerts`), clickable alert bar (`store3001/alerts`), clickable Aging > 6M strip (`aging`), and `+ ERP CSV` shortcut.
   - **Logistics (3PL):** Clarified `% / DT giao (chưa VAT)`, added `fee_vs_store_sales_pct` (`fee_3pl / store pos_receipts net_sales_incl`), and `cust_recovery_pct` (`cust_paid / fee_3pl * 100`).
   - **Allowance:** Added active open-period tracking (`open_month`, `open_month_installs`, `open_month_unverified_bm01` lacking Completed BM-01).
   - **Products:** Surfaced `critical_reorder_count` & `need_order_count` from cached `computePurchaseDataset('NORMAL')` with drill-through to `merchandise / planning`.
2. **Sales Performance & Merchandising (`salesPerformance.mjs`, `SalesPerformancePanel.tsx`):**
   - **BCG Median Revenue Benchmark:** Switched BCG quadrant revenue split from outlier-skewed Arithmetic Mean (`avgSoldRev`) to **Median** (`median_sold_rev`) of active selling lines (while preserving `avg_sold_rev` in `bcg_thresholds`).
   - **Annualized GMROI & Weeks of Cover:** Added `annualized_gmroi_pct` (`gmroi_pct * annualMultiplier`) for cross-period comparison (Week ×52, Month ×12, 60D ×6, 90D ×4, Year ×1) and `weeks_of_cover` (`total_stock / weekly_velocity`) with `<2w` risk / `>26w` overstock color badges.
3. **POS Receipt AOV Clarity (`salesOverview.mjs`, `SalesCustomerOverviewPanel.tsx`):**
   - Clarified `Khách / Bill` as `Bill / GD (Slips)` (`pos_receipts` checkout slip count) and added `merch_aov` (excluding `<50k` micro-service slips) underneath headline AOV.
