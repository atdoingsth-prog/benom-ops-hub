---
id: ARCH-DB-SCALING
category: architecture
date: 2026-12-31
source: "Obsidian — Ichigo Ichie/Scale Database như thế nào. Từ Indexing, Caching đến Replication và Sharding.md"
status: active
---
# benom hub — Database Scaling & Performance Playbook

> **Nguyên tắc cốt lõi:** *"Optimize trước, Scale sau. Chỉ tăng độ phức tạp hạ tầng khi đã đo đạc chính xác bottleneck."*

Tài liệu này chuyển hóa 10 nguyên lý Scale Database chuẩn hệ thống (từ Indexing, Caching, Connection Pooling, Read Replication, Partitioning đến Sharding & Observability) thành **tiêu chuẩn kỹ thuật và lộ trình thực thi cho `benom hub`** (Local SQLite WAL + Turso Cloud libSQL + Render Free 512 MB RAM).

---

## 1. Bản đồ Áp dụng 10 Kỹ thuật vào `benom hub`

| # | Kỹ thuật | Trạng thái tại `benom hub` | Áp dụng thực tế & Hành động ưu tiên |
|---|---|---|---|
| **1** | **Vertical Scaling** | Render Free (`512 MB` RAM, 0.1 CPU) | Không tăng cấu hình khi chưa tối ưu query/cache. Chỉ nâng cấp gói Render Starter nếu RAM thường xuyên > 80% sau khi đã tối ưu. |
| **2** | **Query Optimization & Composite Indexing** | **Đang áp dụng** (`db.mjs`) | • Tránh `SELECT *` ở bảng lớn (`pos_receipts`, `erp_snapshots`, `orders`).<br>• Tạo composite index khớp đúng `WHERE + ORDER BY` (không tạo dư thừa prefix gây chậm `INSERT/UPDATE`).<br>• Diệt N+1 bằng `batchQueryByIds()` / `WHERE ... IN (...)` và `Promise.all()`.<br>• Dùng `EXPLAIN QUERY PLAN` khi thêm query báo cáo mới. |
| **3** | **Caching (Cache-Aside Pattern)** | **Đang áp dụng** (`cache.mjs`, `posCache.mjs`) | • Raw-data cache 15 phút (`loadPosReceiptsLean`, `loadPosSlipNetExclMap`, `loadProductNameLookup`) + Computed cache 2–5 phút → chuyển tháng/lọc `< 50 ms`, `0` Turso RTT.<br>• **Bắt buộc invalidation:** mọi `POST/PUT/DELETE/CSV` phải gọi `clearServerCache()`.<br>• **Cần bổ sung:** **Single-Flight (In-Flight Coalescing)** ở server `getOrComputeCache()` để chống *Cache Stampede* khi nhiều user mở Dashboard/Sales cùng lúc sau cold-start hoặc nạp CSV. |
| **4** | **Connection Pooling** | Turso HTTP/libSQL client (`db.mjs`) | • SQLite local dùng 1 connection WAL; Turso libSQL dùng HTTP pooled client (`@libsql/client`).<br>• Hạn chế giữ transaction mở lâu; gom ghi nhiều dòng bằng `dbBulkWrite()` / `dbBatch()` thay vì vòng lặp `dbRun()`. |
| **5** | **Read Replication** | Chưa cần ở quy mô hiện tại | • Khi mở rộng chuỗi (5–20 cửa hàng / > 100k hóa đơn), bật **Turso Embedded Replica** (file SQLite đọc cục bộ < 1 ms, ghi lên Turso Primary).<br>• Xử lý *read-after-write consistency* bằng cách đọc từ Primary (hoặc đồng bộ sync ngay) sau các thao tác ghi quan trọng (tạo đơn, chốt phụ cấp, duyệt thanh toán). |
| **6** | **Partitioning / Archiving** | Chưa cần ở quy mô hiện tại | • Khi `pos_receipts`, `erp_snapshots`, `audit_logs` vượt ngưỡng hàng trăm nghìn / triệu dòng: tách lưu trữ lạnh (cold archive) theo năm (`2025`, `2026`, `2027`) để giữ working set nhỏ gọn trên RAM 512 MB. |
| **7** | **Sharding** | Không dùng sớm | • Không áp dụng sharding bảng đơn lẻ. Nếu mở rộng đa thương hiệu / đa quốc gia (multi-brand), ưu tiên **Database-per-Tenant** của Turso để tránh cross-shard join & transaction phức tạp. |
| **8** | **Denormalization & Materialized Rollups** | **Đang áp dụng** | • `pos_slips`, `layer1_monthly_sales`, `pos_weekly_sales`, `erp_snapshots`, `stock_aging_*` đóng vai trò **Materialized View** giúp Dashboard & Sales đọc tức thì thay vì `JOIN` + `GROUP BY` hàng triệu dòng mỗi lần mở trang. |
| **9** | **Scale theo từng giai đoạn** | **Đang ở Giai đoạn 1–3** | Xem lộ trình 4 bước bên dưới — không nhảy cóc sang kiến trúc phức tạp khi Single DB + Index + Cache vẫn đạt `< 50 ms`. |
| **10** | **Observability (Đo trước khi Scale)** | **Ưu tiên bổ sung** | • Bổ sung bộ đếm **Slow Query (`> 200 ms`)**, **Query Latency (P50 / P95)**, **Cache Hit Ratio (%)**, và **RAM Utilization** vào `db.mjs` + `cache.mjs`, hiển thị trực tiếp trong modal **Sao lưu & Hệ thống (`GET /api/admin/system-status`)**. |

---

## 2. Lộ trình Scale thực tế cho `benom hub`

1. **Giai đoạn hiện tại (1–3 cửa hàng, 13–50 nhân sự — $0 Free Tier):**
   - Duy trì Single Turso Cloud libSQL + Local SQLite WAL.
   - Tối đa hóa hiệu năng qua **Composite Index**, **Cache-Aside + Single-Flight chống Stampede**, **Denormalized Rollup tables**, và **Observability Metrics** (P95 latency, slow queries, cache hit ratio).
2. **Giai đoạn tăng trưởng (5–20 cửa hàng, > 100k hóa đơn POS):**
   - Bật **Turso Embedded Replica** cho luồng đọc báo cáo siêu tốc (0 RTT) + ghi lên Primary có kiểm soát read-after-write.
   - Nâng cấp Render Starter nếu RAM vượt ngưỡng 512 MB.
3. **Giai đoạn dữ liệu lớn (> 1 triệu dòng POS / ERP / Audit):**
   - Áp dụng **Time-based Archiving / Partitioning** theo năm cho `pos_receipts`, `erp_snapshots`, `audit_logs`.
4. **Giai đoạn đa thương hiệu / chuỗi lớn:**
   - Tách **Database-per-Tenant** trên Turso (mỗi thương hiệu/thị trường 1 DB độc lập) thay vì sharding phức tạp.

---

## 3. Hạng mục Kỹ thuật Đề xuất Triển khai Tiếp theo cho `benom hub`

1. **Single-Flight Coalescing trong `app/server/lib/cache.mjs`:** Đảm bảo nhiều request đồng thời cùng cache-miss 1 key chỉ chạy 1 query DB duy nhất (chống *Cache Stampede*).
2. **Lightweight DB & Cache Observability (`db.mjs` + `cache.mjs` + `adminSystem.mjs`):** Ghi nhận `cache_hit_ratio`, `slow_queries (> 200 ms)`, `p50_ms / p95_ms`, và hiển thị trong **Sao lưu & Hệ thống** (`BackupHealthModal.tsx`) để luôn biết chính xác bottleneck nằm ở đâu.
3. **Định kỳ kiểm tra `EXPLAIN QUERY PLAN`** trên các bảng tăng trưởng nhanh nhất (`pos_receipts`, `erp_snapshots`, `orders`, `member_slips`, `warranty_tickets`, `audit_logs`).
