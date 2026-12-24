---
id: ARCH-SOD-MATRIX
category: architecture
date: 2026-12-24
modules: [dashboard, sales, orders, warehouse, delivery3pl, allowance, merchandise, master, warranty]
sources:
  - 01_org_sod/SOD_Summary_13_Headcount_2026-2027.csv
  - 01_org_sod/SOD_RACI_Matrix.csv
  - 01_org_sod/SOD_Product_Team.csv
  - 01_org_sod/SOD_Ops_SC_Coordinator_Senior.csv
  - 01_org_sod/SOD_Ops_Admin_Senior.csv
  - 01_org_sod/SOD_Brand_Partnership_AM.csv
  - 01_org_sod/SOD_Sales_Senior.csv
  - 01_org_sod/SOD_Sales_Staff.csv
status: active
---
# Ma Trận Phân Bổ Module Theo Cấu Trúc SOD benom (13 Nhân Sự 2026–2027 — benom hub v2.3)

## 1. Nguyên tắc tổ chức App Launcher theo SOD & RACI
Đối chiếu bộ tài liệu `01_org_sod/` cho thấy cơ cấu tinh gọn 13 nhân sự của benom chia thành **4 khối phòng ban rõ rệt** dưới sự điều phối của `Brand Manager` & `Brand Director (BOD)`. Từ bản **benom hub 2.0–2.3**, giao diện **loại bỏ hoàn toàn Sidebar** và chuyển sang màn hình **Home App Launcher** phân tầng (Level 1 Home → Level 2 Sub-module Launcher → Level 3 Workspace), đồng thời **làm phẳng khối Product & Merchandise thành 7 biểu tượng trực tiếp** ngay trên Home (`7e652eb`) để truy cập 1 chạm.

---

## 2. Bản Đồ Các Phân Hệ App Launcher ↔ 4 Khối Phòng Ban SOD

| Khối trên Home App Launcher | Phân hệ (`tab` / `subTab`) | View / Panel chính | Chủ trì theo SOD (R/A) | Phối hợp liên kết (C/I) |
|---|---|---|---|---|
| **Tổng quan & Kinh doanh** | `dashboard` | `DashboardView.tsx` | Brand Manager, OPT AM, PD AM, Sales AM | 6-Pillar Hub Summary, cảnh báo tồn 3001/9005/1001, Quick CSV Upload Dock (3 nguồn POS/ERP) & nhảy nhanh sang `merchandise` / `warehouse` / `orders` |
| **Tổng quan & Kinh doanh** | `sales` (`overview`, `performance`, `staff`, `bonus`, `insights`) | `SalesView.tsx` | **Sales AM/Senior**, **Sales Staff** | Tổng quan Khách/Đơn/Thanh toán (Store 3001 + Pop-up 1001), Phân tích Margin/GMROI/BCG 5 chiều, **KPI & Chiết khấu Thu ngân** (-VAT), **Thưởng Nhân viên `BEN-SAL-Bonus-v1.0`** (5 biểu mẫu A4 + ACC Lock) & **Customer Insight 5W+1H** |
| **Vận hành & Logistics** | `orders` (`orders` + 3PL hợp nhất, `all_transactions`, `handovers`, `ktv_today`, `schedule`, `quote`) | `OrdersDispatchView.tsx` | **OPT AM**, **SC Coordinator Senior**, KTV, Sales Senior | **Hợp nhất Đơn hàng + Báo cáo 3PL** với Auto-Search đồng bộ, Tất cả giao dịch POS 3 tầng SKU, KTV Field Mobile 4G, Biên bản **BM-01/BM-05** (tự match HDLR), Gộp/Tách đơn & Báo giá Cước v2.0 |
| **Vận hành & Logistics** | `warehouse` (`wh9005`, `store3001`, `store1001`, `aging`, `erp`, `spare_parts`) | `WarehouseErpView.tsx` | **SC Coordinator Senior**, **Ops Admin Senior** | Phiếu NK/XK 3 công đoạn Kho 9005 (+ Cut-off HĐ 019-2026), Max Stack ~300 m², Đối soát 3 chiều Toàn Nhất, **Store 1001 Pop-up Aeon Bình Tân** (Pivot Scan + POS 20), **Aging Stock FIFO** (3001 & 9005), stream **ERP CSV** 150 MB & Kho Ngũ Kim KTV |
| **Vận hành & Logistics** | `delivery3pl` | `DeliveryTrackingView.tsx` | **OPT AM**, **Ops Admin Senior**, **SC Coordinator Senior** | Báo cáo cước 3PL từ POS `transaction_detail`, 3PL Cost Recovery, gộp bill 3PL, Báo giá Cước & popup đối soát 5 phân hệ (`SlipDetailModal`) |
| **Vận hành & Logistics** | `allowance` | `AllowanceView.tsx` | **Ops Admin Senior** (R), **OPT AM** (A), ACC/HR (I) | Phụ cấp KTV 7 cột + chia tỷ trọng N KTV + bảng giá `P_Handling`/`P_Install`, khóa kỳ ACC (`423 Locked`), xuất Excel gửi HR |
| **Product & Merchandise** *(7 tile phẳng trực tiếp trên Home)* | `merchandise` (`po`, `safety`, `ap`, `clearance`, `npd`, `suppliers`) + `master` | `MerchandiseView.tsx`, `MasterDataView.tsx` | **Merchandise Senior**, **PD AM**, Product Design Senior | 6 phân hệ Product truy cập trực tiếp: **Đơn đặt hàng (PO)** (tạo NK 9005), **Tồn An toàn & Đề xuất**, **Công nợ NCC & Hợp đồng/NDA (AP Aging)**, **Clearance / Xả hàng (RACI #5)** nối từ Aging >6M & BCG, **NPD 6 cổng (RACI #1)**, **Hồ sơ NCC** + **Master Data 680+ SKU & Thư viện HDLR/HDBQ `.webp`** |
| **Chất lượng & Hậu mãi** | `warranty` (`bm02`, `bm03`, `bm04`, `qc_returns`, `qc_lots`, `support`) | `WarrantyQcView.tsx` | **QC Senior** (Product Team) + **SC Coordinator Senior** + **Sales** | Bảo hành **BM-02**, Kiểm định thu hồi Cấp 3 **BM-03**, Sự cố 3PL **BM-04**, Trả hàng lỗi xưởng **QC Factory Returns** (tạo NK/XK sang `warehouse`), **QC Kiểm hàng Lô (AQL & CAPA)** & Nhật ký hỗ trợ kỹ thuật |

---

## 3. Sơ Đồ Luồng Dữ Liệu Liên Module (`NavIntent` + Shared `posCache`)

```text
[Quick CSV Upload Dock] ──▶ [Shared 15m posCache (pos_receipts / pos_slips / erp_snapshots)]
                                      │
        ┌─────────────────────────────┼─────────────────────────────┐
        ▼                             ▼                             ▼
[Dashboard (6-Pillar)]       [Sales & Bonus/KPI/5W+1H]     [Warehouse 9005 / 3001 / 1001 / Aging]
        │                             │                             ▲         │
        ▼ (Cảnh báo hết hàng)         │ (BCG Slow-Moving)           │(NK/XK)  │(Aging >6M)
[Merchandise (PO / AP / NPD / Clearance RACI #5)] ──────────────────┘         │
        │                                                                     ▼
        ▼ (SKU / NCC)                                              [Clearance RACI #5]
[Master & HDLR] ──▶ [Unified Orders + 3PL (BM-01/05)] ──▶ [Tech Allowance (423 Lock)]
                                      │
                                      └──▶ [Warranty & QC (BM-02/03/04 + AQL/CAPA)]
```

---

## 4. Phân Quyền Hiện Hành (`app/shared/permissions.mjs`) & Hướng Mở Rộng Tiếp Theo
- **Đã triển khai hoàn chỉnh (Phase 13+):** Hệ thống **6 vai trò** (`ADMIN`, `OPS`, `PRODUCT`, `SALES`, `KTV`, `VIEWER`) kết hợp **32 phân hệ con chi tiết** (cấp/tước quyền `view/create/update/delete/export/approve` riêng cho từng user qua `permissions_json`), cùng nút quản trị hợp nhất (Chia sẻ & Phân quyền, Sao lưu & Hệ thống, Nhật ký kiểm toán, Đổi mật khẩu).
- **Mở rộng tiếp theo theo Roadmap (khi cần):**
  1. **Marketing & Brand Partnership (`Brand & Partnership AM` — RACI #2 & #4):** Theo dõi hàng ký gửi (Trading Consignment), lịch đảo mẫu và đối soát sản lượng Partner.
  2. **Sales Store Operations (`Sales Senior` / `Sales Staff`):** Bàn giao ca Store (Shift Handover) & hàng đợi đóng gói E-com (Website/TikTok/Shopee) trước khi đẩy sang `Orders + 3PL`.
  3. **Multi-Store mở rộng (Store #3+):** Chỉ cần thêm mapping vào `schema_meta.pos_terminal_store_map` (đã chuẩn hóa ở P2) mà không cần sửa code.
