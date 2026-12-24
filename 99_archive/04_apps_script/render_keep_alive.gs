/**
 * benom Operations Hub — Render Keep-Alive (Google Apps Script Backup Trigger)
 *
 * Hướng dẫn kích hoạt nhanh (1 phút) trên Google Apps Script:
 *   1. Mở https://script.google.com → bấm "New project" (Dự án mới) và đặt tên: "benom Render Keep-Alive".
 *   2. Xóa toàn bộ code mặc định, dán toàn bộ nội dung file này vào và nhấn Ctrl+S để lưu.
 *   3. Trên thanh công cụ, chọn hàm `setupKeepAliveTrigger` → bấm "Run" (Chạy) và cấp quyền (Allow).
 *      (Sau khi chạy 1 lần, script tự động ping mỗi 10 phút từ 07:00 đến 23:00 giờ VN, không bao giờ tự tắt khi gặp 502.)
 */

const HEALTH_URL = 'https://benom-operations-hub.onrender.com/api/health';
const START_HOUR_VN = 7;
const END_HOUR_VN = 23;
const MAX_RETRIES = 3;
const RETRY_DELAY_MS = 15000;

/**
 * Ping /api/health trong khung giờ 07:00–23:00 GMT+7 với cơ chế retry khi Render cold-start.
 * Không ném exception chưa bắt để Google Apps Script không tự vô hiệu hóa trigger.
 *
 * @return {boolean} true nếu nhận được HTTP 200 hoặc bỏ qua ngoài giờ hoạt động.
 */
function keepRenderAlive() {
  const now = new Date();
  const vnHour = Number(Utilities.formatDate(now, 'Asia/Ho_Chi_Minh', 'HH'));
  const vnTime = Utilities.formatDate(now, 'Asia/Ho_Chi_Minh', 'yyyy-MM-dd HH:mm:ss');

  if (vnHour < START_HOUR_VN || vnHour >= END_HOUR_VN) {
    Logger.log('[%s GMT+7] Outside active hours (%02d:00-%02d:00 VN) — skipping ping.', vnTime, START_HOUR_VN, END_HOUR_VN);
    return true;
  }

  for (var attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      const response = UrlFetchApp.fetch(HEALTH_URL, {
        method: 'get',
        muteHttpExceptions: true,
        followRedirects: true,
        headers: {
          'Cache-Control': 'no-cache',
          'User-Agent': 'benom-ops-keepalive-gas/1.0',
        },
      });
      const status = response.getResponseCode();
      const body = response.getContentText();
      Logger.log('[%s GMT+7] Attempt %s/%s -> HTTP %s | %s', vnTime, attempt, MAX_RETRIES, status, body);

      if (status === 200) {
        return true;
      }
    } catch (err) {
      Logger.log('[%s GMT+7] Attempt %s/%s error: %s', vnTime, attempt, MAX_RETRIES, err && err.message ? err.message : err);
    }

    if (attempt < MAX_RETRIES) {
      Utilities.sleep(RETRY_DELAY_MS);
    }
  }

  Logger.log('[%s GMT+7] WARNING: All %s attempts failed; waiting for next scheduled run.', vnTime, MAX_RETRIES);
  return false;
}

/**
 * Xóa trigger cũ (nếu có), tạo trigger mới mỗi 10 phút cho `keepRenderAlive`
 * và chạy thử 1 lần ngay lập tức để kiểm tra kết nối.
 */
function setupKeepAliveTrigger() {
  removeKeepAliveTrigger();
  ScriptApp.newTrigger('keepRenderAlive')
    .timeBased()
    .everyMinutes(10)
    .create();
  Logger.log('Created 10-minute keep-alive trigger for keepRenderAlive.');
  keepRenderAlive();
}

/**
 * Xóa toàn bộ trigger đang trỏ tới `keepRenderAlive`.
 */
function removeKeepAliveTrigger() {
  const triggers = ScriptApp.getProjectTriggers();
  let removed = 0;
  for (var i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === 'keepRenderAlive') {
      ScriptApp.deleteTrigger(triggers[i]);
      removed++;
    }
  }
  Logger.log('Removed %s existing keepRenderAlive trigger(s).', removed);
}
