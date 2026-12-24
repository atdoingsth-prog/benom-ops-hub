# 99_archive — Tài liệu & Script Lịch sử (Đã thay thế)

Thư mục này lưu giữ các script thế hệ cũ đã được thay thế hoàn toàn bởi hệ thống **benom hub**, giữ lại để đối chiếu lịch sử khi cần:

- `04_apps_script/BM01_BienBan_v1_original.gs`: Mẫu Google Apps Script sinh Biên bản BM-01 bản v1 trước khi có `OrdersDispatchView` & `HandoverModal` trên benom hub.
- `04_apps_script/render_keep_alive.gs`: Script Apps Script cũ ping Render Free trước khi chuyển sang `cron-job.org` (10 phút/lần, khung 08:00–20:00 GMT+7) và GitHub Actions (xem `07_knowledge_base/incidents/CS-009-keepalive-head-and-cronjob-migration.md`).

> **Lưu ý về dữ liệu thô cục bộ (gitignored):** Các thư mục `03_data/` (~400 MB) và `05_imported_benom/` (~9 MB) nằm trong `.gitignore` (chỉ có trên máy cục bộ). Khi cần giải phóng dung lượng ổ cứng, có thể di chuyển 2 thư mục này sang Google Drive lưu trữ.
