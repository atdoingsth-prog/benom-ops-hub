---
id: CS-008
category: incident
date: 2026-11-27
severity: high
modules: [warehouse, delivery3pl, erp, render]
tags: [oom, 512mb, multer, diskStorage, readline, streaming, csv]
commits: [b3d84b5]
status: resolved
---
# CS-008 — Nguy Cơ Tràn RAM 512 MB Trên Render Free Khi Nạp File CSV ERP/POS Lớn

## Triệu chứng
Mỗi lần Admin nạp file `InventoryPLU_*.csv` (69 cột, hàng chục nghìn dòng, 11–50+ MB) hoặc `transaction_detail_*.csv` trên gói Render Free (giới hạn cứng **512 MB RAM**), dung lượng RAM có thể tăng vọt gây restart container (`OOMKilled`).

## Nguyên nhân gốc
Endpoint `POST /api/erp/upload` và `POST /api/delivery-tracking/upload-pos` dùng `multer.memoryStorage()`, sau đó gọi `req.file.buffer.toString('utf8').split(/\r?\n/)` khiến toàn bộ chuỗi CSV thô + mảng hàng chục nghìn chuỗi + câu lệnh SQL cùng nằm trong heap V8 một lúc.

## Commits & Files
- Commit: `b3d84b5` (`feat(ops): $0 hardening`)
- Files: [app/server/index.mjs](../../app/server/index.mjs#L80-L92), [app/src/views/WarehouseErpView.tsx](../../app/src/views/WarehouseErpView.tsx)

## Giải pháp đã áp dụng
1. Tách cấu hình `uploadDisk` dùng `multer.diskStorage` lưu file tạm tại `os.tmpdir()/benom-ops-uploads`, hỗ trợ tối đa **150 MB** (trong khi `upload` RAM chỉ giữ 25 MB cho Excel đối soát Toàn Nhất).
2. Đọc file theo dòng bằng `readline.createInterface({ input: fs.createReadStream(..., { highWaterMark: 64 * 1024 }) })`, flush xuống DB theo từng lô `100` dòng (`dbBatch`).
3. Luôn xóa file tạm trong khối `finally` (`fs.promises.unlink(filePath).catch(() => {})`) kể cả khi file sai định dạng `400`.
4. Xóa hàm cũ `parseTransactionDetailCsv(rawText)` tránh dùng nhầm.

## Quy tắc phòng ngừa cho Agent
- Mọi endpoint upload file văn bản / CSV > 5 MB **bắt buộc dùng `uploadDisk` + stream**, không được dùng `memoryStorage().toString().split('\n')`.
- Đảm bảo `fs.mkdirSync(UPLOAD_TMP_DIR, { recursive: true })` hoặc callback trong `diskStorage.destination` để thư mục tạm không bị OS xóa mất giữa chừng.
