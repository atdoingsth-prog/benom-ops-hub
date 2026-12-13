---
id: ARCH-SOD-MATRIX
category: architecture
date: 2026-11-29
modules: [dashboard, merchandise, master, orders, warehouse, delivery3pl, allowance, warranty]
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
# Ma Trận Phân Bổ Module Theo Cấu Trúc SOD benom (13 Nhân Sự 2026–2027)

## 1. Nguyên tắc sắp xếp lại hệ thống theo SOD & RACI
Đối chiếu bộ tài liệu `01_org_sod/` cho thấy cơ cấu tinh gọn 13 nhân sự của benom chia thành **4 khối chức năng rõ rệt** dưới sự điều phối của `Brand Manager` & `Brand Director (BOD)`:
1. **Tổng quan Điều hành (Executive / Brand Manager & AMs)**
2. **Product Develop (PD AM, Product Design AM/Senior, Merchandise Senior, QC Senior)**
3. **Operations (OPT AM, Supply Chain Coordinator Senior, Ops Admin Senior, Đội KTV)**
4. **Sales & Brand Partnership (Sales AM/Senior/Staff, MKT AM, Brand & Partnership AM)** — cộng tác qua quy trình Đơn hàng, E-com, Ký gửi, Clearance & Bảo hành.

Trước Giai đoạn 06, chức năng **Đặt hàng & Thu mua (`PurchaseOrderPanel` & `PurchaseOrdersPanel`)** bị tách làm hai nửa: phần Đề xuất đặt hàng nằm trong `DashboardView`, còn phần Danh sách PO lại nằm làm tab con của `WarehouseErpView` (Khối Operations). Việc tách `MerchandiseView` thành **module độc lập trực thuộc Product Team** giải quyết triệt để ranh giới SOD và mở đường cho các tính năng Công nợ NCC, Hợp đồng NDA, Assortment/NPD và Xả hàng Clearance (RACI #1, #5, #6).

---

## 2. Bản Đồ 8 Phân Hệ Hiện Tại ↔ 4 Nhóm SOD

| Nhóm trên Sidebar | Phân hệ (`tab` ID) | File View chính | Chủ trì theo SOD (R/A) | Phối hợp liên kết (C/I) |
|---|---|---|---|---|
| **Tổng quan (Overview)** | `dashboard` | `DashboardView.tsx` | Brand Manager, OPT AM, PD AM, Sales AM | Nhìn xuyên suốt tồn 3001/9005, Hàng bán chạy / Chậm luân chuyển 30/60/90N, cảnh báo tồn âm & nút nhảy nhanh sang `merchandise` / `warehouse` |
| **Sales & Khách hàng** | `sales` *(Phase 14)* | `SalesView.tsx` | **Sales AM/Senior**, **Sales Staff** | Phân tích **Customer Insight & 5W+1H** sau giao lắp, Friction Pareto, Hàng đợi Follow-up 24h & nhận quick-capture 30s từ `orders` (`BM-01/05`) |
| **Product & Merchandise** | `merchandise` *(Mới tách độc lập)* | `MerchandiseView.tsx` | **Merchandise Senior**, **Product Develop AM** | Liên kết `warehouse` (`Tạo phiếu NK nhập kho 9005` từ PO), liên kết `master` (đồng bộ SKU & đối tác NCC `partners`), liên kết `dashboard` (từ Hàng bán chạy / Chậm luân chuyển) |
| **Product & Merchandise** | `master` | `MasterDataView.tsx` | PD AM, Product Design Senior (Interior/Packaging), Merchandise | Quản lý Master SKU (trọng lượng, định mức xếp dỡ/lắp đặt, chính sách bảo hành), Danh mục Kho & Đối tác NCC, Thư viện HDLR/HDBQ `.webp` |
| **Vận hành & Logistics** | `orders` | `OrdersDispatchView.tsx` | **OPT AM**, **SC Coordinator Senior**, KTV, Sales Senior (E-com) | Nhận đơn từ `delivery3pl` / Sales Store, phân bổ KTV (`ktvs_json`), gộp đơn, lập **BM-01/BM-05** (tự match HDLR từ `master`), đồng bộ sang `allowance` & tạo phiếu XK sang `warehouse` |
| **Vận hành & Logistics** | `warehouse` | `WarehouseErpView.tsx` | **SC Coordinator Senior**, **Ops Admin Senior** | Tập trung thuần vận hành **Kho 9005 Toàn Nhất** (Phiếu NK/XK + Cut-off HĐ 019-2026), nhận NK từ `merchandise` PO & `warranty` QC, nạp **ERP CSV** (stream 150 MB), Đối soát 3 chiều Toàn Nhất & **Kho Ngũ Kim KTV** |
| **Vận hành & Logistics** | `delivery3pl` | `DeliveryTrackingView.tsx` | **OPT AM**, **Ops Admin Senior**, **SC Coordinator Senior** | Nạp POS `transaction_detail` CSV, Pivot cước 3PL thực tế (Ahamove, Xanh SM, Sagawa, Toàn Nhất, 247 Express), gộp bill 3PL, **Báo giá Cước v2.0** (`ShippingQuotePanel`), đẩy sang `orders` & mở popup đối soát 5 phân hệ (`SlipDetailModal`) |
| **Vận hành & Logistics** | `allowance` | `AllowanceView.tsx` | **Ops Admin Senior** (R), **OPT AM** (A), ACC/HR (I) | Tổng hợp 7 cột phụ cấp KTV + chia tỷ trọng N KTV từ `orders`/`handovers`, chốt & khóa kỳ trước ngày 02 (`423 Locked`), xuất Excel gửi HR trước ngày 05 |
| **Chất lượng & Hậu mãi** | `warranty` | `WarrantyQcView.tsx` | **QC Senior** (Product Team) + **SC Coordinator Senior** + **Sales** | Ticket **BM-02**, Kiểm định thu hồi Cấp 3 **BM-03**, Sự cố 3PL **BM-04**, Trả hàng lỗi xưởng **QC Factory Returns** (sinh phiếu NK/XK sang `warehouse`), và nhật ký hỗ trợ kỹ thuật |

---

## 3. Sơ Đồ Luồng Dữ Liệu Liên Module (`NavIntent` + API Bridges)

```text
[Dashboard (3001/9005)] ──(Cảnh báo hết hàng)──▶ [Merchandise (Product Team)]
        │                                                │          │
        ▼ (Châm hàng nội bộ)                  (Tạo NK từ PO)│          │ (Hồ sơ NCC / SKU)
[Warehouse 9005 (NK/XK & ERP)] ◀─────────────────────────┘          ▼
        ▲                                                   [Master & HDLR]
        │ (Sinh XK từ ĐH / NK từ QC)                                │
[Orders & Dispatch (BM-01/05)] ◀──(Đẩy đơn / Báo giá)── [Delivery 3PL & Quote]
        │                                                           │
        ├──▶ [Tech Allowance (ACC Lock)]                            │
        └──▶ [Warranty & QC (BM-02/03/04)] ◀────(Deep-link Popup)───┘
```

---

## 4. Lộ Trình Mở Rộng Theo Các Vị Trí SOD Chưa Số Hóa Sâu
1. **Product Team — `MerchandiseView` (Ưu tiên cao):**
   - Bổ sung tab **Công nợ & Lịch thanh toán NCC (`AP Aging`)** theo KPI *Merchandise Senior + Admin task* (không trễ hạn, theo dõi cọc/thanh toán từng đợt).
   - Bổ sung tab **Hồ sơ Pháp lý, Hợp đồng & NDA NCC** (cảnh báo hết hạn hiệu lực hợp đồng).
   - Bổ sung quy trình **Đề xuất Clearance / Markdown (RACI #5):** kết nối trực tiếp bảng *Chậm luân chuyển 30/60/90N* → PD AM & Mer đề xuất % giảm giá → Brand Manager duyệt (`A`) → Sales/MKT thực thi.
   - Bổ sung theo dõi **NPD & Mẫu thử (RACI #1):** checklist mẫu, duyệt CMF, AQL Inline/Final trước khi chuyển sang Mass PO.
2. **Marketing & Brand Partnership (`Brand & Partnership AM` — RACI #2 & #4):**
   - Module/Sub-tab **Ký gửi (Trading Consignment):** theo dõi tồn ký gửi tại Store 3001, tỷ lệ chiết khấu, lịch đảo mẫu định kỳ và bảng kê đối soát sản lượng bán tháng với Partner.
3. **Sales Store (`Sales Senior` & `Sales Staff` — RACI #4):**
   - Module/Form **Bàn giao ca Store (Shift Handover) & Đóng gói đơn E-com:** kiểm kê két/mẫu trưng bày cuối ca và hàng đợi đóng gói Website/TikTok/Shopee tại Store trước khi chuyển qua `Orders & Dispatch` / `Delivery 3PL`.
4. **Phân quyền mở rộng (`auth.mjs` / `ShareUsersModal.tsx`):**
   - Bổ sung thuộc tính `department` (`Product`, `Operations`, `Sales`, `Marketing`, `ACC`) kết hợp với 4 role (`ADMIN`, `EDITOR`, `KTV`, `VIEWER`) để sau này siết quyền ghi theo từng phân hệ (ví dụ `Product` sửa `merchandise`/`master`/`warranty-qc`, `Operations` sửa `orders`/`warehouse`/`delivery3pl`/`allowance`).
