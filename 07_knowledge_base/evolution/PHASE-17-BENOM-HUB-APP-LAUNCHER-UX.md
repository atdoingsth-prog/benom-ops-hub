# Phase 17 — benom hub 2.0 Rebrand, 6-Pillar Dashboard, Department App Launcher & Dropdown Filter UX

- **Date:** 2026-12-16
- **Rebrand:** Renamed web application to **`benom hub 2.0`** (`app/index.html`, `LoginScreen.tsx`, `App.tsx`).
- **Layout Overhaul (`app/src/App.tsx`):**
  - Removed fixed left sidebar and mobile bottom tab bar completely; replaced with a slim sticky top header (`benom hub 2.0` logo + Home/Dept breadcrumb + quick module `<select>` switcher + `VI/EN` toggle + Account/Admin dropdown).
  - Default post-login landing screen is **`#home` (`AppLauncherHome.tsx`)**: horizontal box layout featuring **#1 Standalone `Dashboard`** separated cleanly from **4 Department Boxes** (`Sales`, `Operations`, `Product`, `QC & Hậu mãi`), strictly honoring RBAC.
  - Promoted **`Báo giá Ship & Lắp đặt` (`quote`)** out of `OrdersDispatchView` as a standalone module right next to **`Điều phối`** directly under **`Operations`**.
- **6-Pillar Executive Dashboard (`GET /api/dashboard/hub-summary` + `DashboardView.tsx`):**
  - Rebuilt Dashboard around all 6 operational pillars (**Sales**, **Operations**, **Warehouse**, **Logistics**, **Allowance**, **Products**) with live aggregated KPIs and 1-click deep-links into every module.
- **Progressive Drill-Down (`SubModuleLauncher.tsx` + `SubModuleHeaderBar`):**
  - Every multi-workspace module now opens at **Level 2** (squircle sub-module tiles) before drilling into **Level 3** detail views, while preserving all cross-module `NavIntent` deep-links:
    - `SalesView.tsx` (3 tiles), `OrdersDispatchView.tsx` (up to 5 tiles), `WarehouseErpView.tsx` (up to 5 tiles), `AllowanceView.tsx` (2 tiles), `MerchandiseView.tsx` (3 tiles), `MasterDataView.tsx` (3 tiles), `WarrantyQcView.tsx` (5 tiles).
  - Inside Level 3, `SubModuleHeaderBar` provides 1-click back-to-module plus a compact sibling `<select>` dropdown.
- **Dropdown Filter Streamlining:**
  - Replaced multi-button pill filter bars with clean `<select>` dropdowns in `SalesCustomerOverviewPanel.tsx`, `SalesPerformancePanel.tsx` (Granularity, Group By, Quick View, BCG Matrix, Category, Supplier), and `WarehouseErpView.tsx` (WH 9005 sub-modes).
