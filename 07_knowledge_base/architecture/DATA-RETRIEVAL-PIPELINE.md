---
id: ARCH-DATA-RETRIEVAL-PIPELINE
category: architecture
date: 2026-12-03
modules: [api, server, dashboard, warehouse, merchandise, delivery3pl, orders, warranty, master]
status: active
---
# Quy Trình & Sơ Đồ Tối Ưu Đọc / Trích Xuất Dữ Liệu (`benom Operations Hub`)

Tài liệu này chuẩn hóa **kiến trúc 4 tầng tối ưu truy xuất dữ liệu** và **nguyên tắc ẩn dữ liệu khi chưa truy xuất (Progressive Disclosure)** nhằm đảm bảo độ trễ thấp trên Mobile 4G, tiết kiệm lượt đọc Turso Cloud và tránh tràn RAM 512 MB trên Render Free.

---

## 1. Sơ đồ Quy trình 4 Tầng Đọc Dữ liệu & Tự Hủy Cache Khi Ghi

```mermaid
flowchart LR
  UI["UI Component<br/>(React Lazy View / Panel)"] -->|"1. apiGet / apiGetPage<br/>(Coalesce + Client TTL)"| CC["Browser Client Cache<br/>(_inflightGets & _clientCache)"]
  CC -->|"Cache Miss<br/>(HTTP + Accept-Encoding: gzip)"| GZ["Express Middleware<br/>(Gzip JSON >= 1KB • Immutable /assets)"]
  GZ -->|"2. Canonical Key Lookup"| SC["Server TTL Cache<br/>(_serverCache 30s–300s)"]
  SC -->|"Cache Miss"| DB["Turso Cloud / Local SQLite<br/>(Promise.all + Indexed Projections + dbBatch)"]
  UI -->|"POST / PUT / DELETE"| MUT["Write Mutation Handler"]
  MUT -->|"Status < 400"| INV["Auto Invalidate<br/>(clearServerCache + invalidateApiCache)"]
  INV -.->|"Xóa cache tức thì"| SC
  INV -.->|"Xóa cache tức thì"| CC
```

### Quy tắc cốt lõi ở từng tầng
1. **Tầng Trình duyệt (`app/src/api.ts`):**
   - `apiGet` & `apiGetPage` gộp các request trùng URL đang bay (`_inflightGets`) để không gửi 2 request song song cho cùng 1 endpoint.
   - `resolvedMonthRef` / `lastFetchedKeyRef` chặn lỗi **double-fetch khi mount** khi đồng bộ giá trị `LATEST` hoặc `''` sang tháng thực tế (`2026-11`, `202612`).
   - Mọi `apiSend` / `apiUpload` đều gọi `invalidateApiCache()` ngay khi ghi thành công.
2. **Tầng Đường truyền (`app/server/index.mjs`):**
   - Tự nén Gzip mức 6 cho mọi payload JSON `>= 1 KB` (giảm **75–85%** dung lượng qua 4G).
   - Tài nguyên `/assets/*` bật `Cache-Control: public, max-age=31536000, immutable` và bộ nhớ đệm Gzip mức 9.
3. **Tầng Cache Server (`_serverCache`):**
   - Dùng **Canonical Key** sau khi chuẩn hóa tham số mặc định (ví dụ `aging:full:202612:ALL` cho cả `month=''` và `month='202612'`; cache kép `delivery:LATEST` & `delivery:2026-11`).
   - Middleware `/api` tự động gọi `clearServerCache()` sau mỗi mutation `POST`/`PUT`/`DELETE` thành công (`status < 400`).
4. **Tầng CSDL (`app/server/db.mjs`):**
   - Gom truy vấn độc lập vào `Promise.all`, tra cứu theo lô `batchQueryByIds()`, ghi theo lô `dbBatch()` tối đa 100 lệnh/lần.
   - Đánh chỉ mục `CREATE INDEX IF NOT EXISTS` cho mọi cột join/filter (30+ indexes).

---

## 2. Sơ đồ Ẩn Dữ Liệu Khi Không Truy Xuất (Progressive Disclosure — 4 Tiers)

```mermaid
flowchart TD
  T0["Tier 0: First Paint<br/>(Dashboard & App Shell)"] -->|"Chỉ tải KPI, Chart Trend,<br/>& Card Tóm Tắt (< 15 KB wire)"| H0["Ẩn bảng Best-Sellers & Slow-Moving<br/>Cảnh báo chỉ hiện Top 5 SKU<br/>Không tải PurchaseOrderPanel"]
  H0 -->|"Click 'Mở bảng chi tiết' / '30-60-90N'<br/>hoặc chọn Tab chức năng"| T1["Tier 1: Lazy Module & Panel<br/>(React.lazy + Suspense)"]
  T1 -->|"Tải JS Chunk theo nhu cầu<br/>+ Summary Header (?summary=1 / include_items=0)"| T2["Tier 2: Lean Paginated List<br/>(limit=40..60 + X-Total-Count)"]
  T2 -->|"Click 'Chi tiết Barcode FIFO' /<br/>'Sửa NCC' / 'Xem BM-01/03/04'"| T3["Tier 3: On-Demand Hydration & Stream<br/>(/:id, /:code, include_items=1, Base64 ảnh)"]
  T3 -.->|"Upload CSV lớn (<= 150 MB)"| STR["Disk Stream (uploadDisk + readline)<br/>Peak RAM < 30 MB -> Auto Unlink"]
```

---

## 3. Ngân Sách Truy Xuất Theo Từng Phân Hệ

| Phân hệ / Endpoint | Cơ chế Cache & Projection | Dữ liệu được ẩn cho tới khi truy xuất |
|---|---|---|
| `GET /api/dashboard` | `dashboard:summary` (45s TTL), 2 batch `Promise.all` | Ẩn `wh9005.items`, `store3001.items`; UI thu gọn **Hàng bán chạy** & **Chậm luân chuyển**, giới hạn Top 5 cảnh báo |
| `GET /api/warehouse/aging-stock` | `aging:avail_months` (60s) + `aging:full:{m}:{store}` (45s) | `?include_items=0` ẩn toàn bộ mảng Barcode FIFO (`fifo_batches`, `recent_receipts`) cho tới khi mở tab `Barcode (FIFO)`; biểu đồ 6 mốc cho phép ẩn/hiện |
| `GET /api/merchandise/suppliers` | `suppliers:{type}:{sum\|full}` (60s TTL) | `?summary=1` chỉ trả 22 cột tóm tắt; đủ 40+ cột pháp lý/tài chính/ngân hàng tải on-demand qua `GET /api/merchandise/suppliers/:code` khi mở modal |
| `GET /api/delivery-tracking` | `delivery:{month}` + canonical `delivery:{resolvedMonth}` (45s TTL) | Bỏ Base64, chặn double-fetch `LATEST -> YYYY-MM`, bảng UI phân trang 50 dòng/lần |
| `GET /api/orders`, `slips`, `handovers` | Phân trang `limit=40..60` + header `X-Total-Count` | Ẩn ảnh/chữ ký Base64 khỏi danh sách BM-01/03/04; chỉ tải qua `/:id` |
| `GET /api/purchase-orders` | `po:{filters}:{limit}:{offset}` (45s TTL) + `X-Total-Count` | Gộp `purchase_order_items` bằng 1 truy vấn `WHERE po_id IN (...)` |
| `GET /api/warranty`, `qc-returns`, `bm03`, `bm04`, `support-logs`, `spare-parts` | Badge counts `warranty:counts` + cache danh sách 45s TTL | Chỉ tab con đang mở mới gọi API danh sách |
| `POST /api/erp/upload`, `upload-pos`, `purchase-receipts/import` | `uploadDisk` (`os.tmpdir()`) + `readline` 64 KB buffer + `dbBatch(100)` | Không giữ toàn bộ CSV trong V8 heap; `unlink()` trong `finally` |

---

## 4. Checklist Bắt Buộc Khi Thêm API / Giao Diện Mới
1. Danh sách > 20 bản ghi **bắt buộc phân trang** (`limit`/`offset` + `X-Total-Count`) hoặc `summary=1` / `include_items=0`.
2. Endpoint tổng hợp / đọc nhiều **phải gắn `_serverCache`** với Canonical Key và tôn trọng `clearServerCache()` khi ghi.
3. Tuyệt đối **không nhúng Base64 ảnh/chữ ký** hoặc danh sách lồng nhau nặng vào endpoint dashboard/list.
4. Kiểm tra hook `useEffect` khi đồng bộ state mặc định (`''` / `LATEST` → giá trị thật) để **không gọi API 2 lần** khi mở trang.
5. Các modal, biểu đồ, và sub-panel nặng phải dùng `React.lazy(() => import(...))` + `<Suspense>`.
