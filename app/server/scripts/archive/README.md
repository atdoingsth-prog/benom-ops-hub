# Historical One-Off Import Scripts (Archived)

Các script `import_*.mjs` trong thư mục này là công cụ nạp dữ liệu khởi tạo (one-off seed/migration) dùng một lần trong các giai đoạn Phase 08–16:

- `import_aging_202611.mjs`: Nạp bảng Aging Stock tháng 2026-11 ban đầu (đã thay bằng UI Upload CSV Aging Stock).
- `import_customer_insights.mjs`: Nạp CSV Customer Insight 5W+1H ban đầu (đã thay bằng `POST /api/sales/insights/import-csv`).
- `import_phase08_data.mjs`: Nạp dữ liệu khởi tạo Phase 08.
- `import_pos_weekly_sales.mjs`: Nạp dữ liệu POS hàng tuần cũ (đã thay bằng Quick CSV Upload Dock).
- `import_suppliers_202612.mjs`: Nạp danh bạ NCC tháng 2026-12 ban đầu (đã thay bằng Import NCC trên `MerchandiseView`).

> **Lưu ý:** File `../import_master_data_csv.mjs` vẫn được giữ lại ở `app/server/scripts/` vì `routes/master.mjs` gọi hàm `importMasterCsvRows()` trực tiếp trong luồng import Master Data CSV.

> Không cần chạy lại các file này trong vận hành hằng ngày. Giữ lại để tham chiếu cấu trúc mapping lịch sử nếu cần.
