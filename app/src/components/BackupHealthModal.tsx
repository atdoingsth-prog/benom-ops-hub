import React, { useEffect, useState } from 'react';
import {
  Activity, Check, Clock, Copy, Database, Download, HardDrive, ShieldCheck, Sparkles, X
} from 'lucide-react';
import { apiDownload, apiGet, apiSend, fmtNum } from '../api';
import { useI18n } from '../i18n';

interface Props {
  onClose: () => void;
  onToast: (msg: string, tone?: 'ok' | 'err') => void;
}

function formatUptime(sec: number, lang: 'vi' | 'en'): string {
  if (!sec || sec < 60) return `${sec || 0}s`;
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (lang === 'en') return h > 0 ? `${h}h ${m}m` : `${m}m`;
  if (h > 0) return `${h} giờ ${m} phút`;
  return `${m} phút`;
}

export default function BackupHealthModal({ onClose, onToast }: Props) {
  const { lang, t } = useI18n();
  const [status, setStatus] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [downloading, setDownloading] = useState<'full' | 'lite' | null>(null);
  const [optimizing, setOptimizing] = useState(false);
  const [optResult, setOptResult] = useState<any>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);

  const healthUrl = `${window.location.origin}/api/health`;

  const loadStatus = async () => {
    setLoading(true);
    try {
      setStatus(await apiGet('/api/admin/system-status', { force: true }));
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { loadStatus(); }, []);

  const handleBackup = async (includeMedia: boolean) => {
    const mode = includeMedia ? 'full' : 'lite';
    setDownloading(mode);
    try {
      const tag = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
      await apiDownload(
        `/api/admin/backup?include_media=${includeMedia ? '1' : '0'}`,
        `benom_ops_backup_${tag}_${mode}.json`
      );
      onToast(`Đã tải xuống bản sao lưu ${includeMedia ? 'đầy đủ (kèm ảnh/chữ ký)' : 'nhanh (nhẹ)'}!`);
      loadStatus();
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      setDownloading(null);
    }
  };

  const handleOptimizeDb = async () => {
    setOptimizing(true);
    setOptResult(null);
    try {
      const res = await apiSend('/api/admin/optimize-db', 'POST', { keep_days: 90 });
      setOptResult(res);
      onToast(
        t(
          `Đã tối ưu DB: dọn ${fmtNum(res.pruned_audit_logs || 0)} nhật ký cũ (>90 ngày)${res.vacuumed ? ' + thu hồi dung lượng VACUUM' : ''}!`,
          `Optimized DB: pruned ${fmtNum(res.pruned_audit_logs || 0)} old audit logs (>90d)${res.vacuumed ? ' + VACUUM reclaimed space' : ''}!`
        )
      );
      loadStatus();
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      setOptimizing(false);
    }
  };

  const copyHealthUrl = async () => {
    try {
      await navigator.clipboard.writeText(healthUrl);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 2000);
    } catch {
      onToast('Không thể sao chép tự động — hãy bôi đen URL bên dưới.', 'err');
    }
  };

  const ramPct = status?.memory
    ? Math.min(100, Math.round((status.memory.rss_mb / status.memory.render_free_limit_mb) * 100))
    : 0;

  return (
    <div className="fixed inset-0 z-50 bg-black/55 flex items-center justify-center p-3 overflow-y-auto" onClick={onClose}>
      <div
        className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[92vh] flex flex-col overflow-hidden border border-[#E6DDD1]"
        onClick={e => e.stopPropagation()}
      >
        <div className="px-5 py-4 bg-[#3B281A] text-[#F8F4EC] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Database className="w-5 h-5 text-[#D6BCA5]" />
            <div>
              <div className="font-bold text-sm">{t('Sao Lưu Dữ Liệu & Sức Khỏe Hệ Thống ($0 Cloud)', 'Database Backup & System Health ($0 Cloud)')}</div>
              <div className="text-[11px] text-[#D6BCA5]">{t('Chủ quyền dữ liệu 100% • Giám sát RAM Render Free (512 MB) • Chống Cold Start', '100% Data Ownership • Render Free RAM Monitor (512 MB) • Anti Cold-Start')}</div>
            </div>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-white/15 cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-5 text-xs">
          {loading || !status ? (
            <div className="py-8 text-center text-[#6e5543]">{t('Đang kiểm tra trạng thái hệ thống & cơ sở dữ liệu...', 'Checking system & database status...')}</div>
          ) : (
            <>
              {/* System Health KPIs */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="p-3.5 rounded-xl bg-[#FAF7F2] border border-[#E6DDD1]">
                  <div className="flex items-center justify-between text-[#6e5543]">
                    <span>{t('Cơ sở dữ liệu', 'Database')}</span>
                    <ShieldCheck className="w-4 h-4 text-[#234E36]" />
                  </div>
                  <div className="font-bold text-sm text-[#3B281A] mt-1">
                    {status.mode === 'turso-cloud' ? 'Turso Cloud ($0)' : 'Local SQLite'}
                  </div>
                  <div className="text-[11px] text-[#6e5543] mt-0.5">
                    {t('Tổng:', 'Total:')} <strong>{fmtNum(status.total_rows)}</strong> {t('bản ghi', 'rows')}
                  </div>
                </div>

                <div className="p-3.5 rounded-xl bg-[#FAF7F2] border border-[#E6DDD1]">
                  <div className="flex items-center justify-between text-[#6e5543]">
                    <span>{t('RAM máy chủ (RSS)', 'Server RAM (RSS)')}</span>
                    <HardDrive className={`w-4 h-4 ${ramPct > 80 ? 'text-[#9A2B26]' : 'text-[#224B85]'}`} />
                  </div>
                  <div className="font-bold text-sm text-[#3B281A] mt-1">
                    {status.memory.rss_mb} <span className="font-normal text-[#6e5543]">/ {status.memory.render_free_limit_mb} MB</span>
                  </div>
                  <div className="w-full h-1.5 bg-[#E6DDD1] rounded-full overflow-hidden mt-1.5">
                    <div
                      className={`h-full rounded-full ${ramPct > 80 ? 'bg-[#9A2B26]' : ramPct > 60 ? 'bg-amber-600' : 'bg-[#234E36]'}`}
                      style={{ width: `${ramPct}%` }}
                    />
                  </div>
                </div>

                <div className="p-3.5 rounded-xl bg-[#FAF7F2] border border-[#E6DDD1]">
                  <div className="flex items-center justify-between text-[#6e5543]">
                    <span>{t('Thời gian hoạt động', 'Uptime')}</span>
                    <Activity className="w-4 h-4 text-[#234E36]" />
                  </div>
                  <div className="font-bold text-sm text-[#3B281A] mt-1">{formatUptime(status.uptime_s, lang)}</div>
                  <div className="text-[11px] text-[#6e5543] mt-0.5">{t('Giờ VN:', 'VN Time:')} {status.vn_time}</div>
                </div>
              </div>

              {/* 1-Click Backup Actions */}
              <div className="p-4 rounded-xl bg-emerald-50/60 border border-[#234E36]/30 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-bold text-sm text-[#234E36]">{t('Sao Lưu Toàn Bộ Dữ Liệu Về Máy / Google Drive Nội Bộ', 'Export Full Database Snapshot')}</div>
                    <div className="text-[11px] text-[#4a392d] mt-0.5">
                      {t(
                        'Xuất 100% các bảng nghiệp vụ ra file JSON (đã nén Gzip khi tải, tự ẩn mã băm mật khẩu để đảm bảo an toàn). Khuyến nghị lưu 1 bản mỗi cuối tháng.',
                        'Exports 100% of operational tables as gzipped JSON (password hashes redacted). Recommended at month-end.'
                      )}
                    </div>
                  </div>
                </div>

                {status.last_backup && (
                  <div className="text-[11px] text-[#234E36] flex items-center gap-1.5 bg-white/80 px-2.5 py-1.5 rounded-lg border border-emerald-200">
                    <Clock className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {t('Sao lưu gần nhất:', 'Last backup:')} <strong>{status.last_backup.created_at}</strong> — <strong>{status.last_backup.user_name}</strong>
                    </span>
                  </div>
                )}

                <div className="flex flex-wrap gap-2">
                  <button
                    disabled={downloading !== null}
                    onClick={() => handleBackup(true)}
                    className="px-4 py-2 rounded-lg bg-[#234E36] text-white font-semibold flex items-center gap-1.5 hover:bg-[#1b3d2a] cursor-pointer disabled:opacity-60"
                  >
                    <Download className="w-4 h-4" />
                    {downloading === 'full' ? t('Đang đóng gói...', 'Packaging...') : t('Tải Backup Đầy Đủ (kèm ảnh & chữ ký)', 'Download Full Backup (incl. photos & signatures)')}
                  </button>
                  <button
                    disabled={downloading !== null}
                    onClick={() => handleBackup(false)}
                    className="px-3.5 py-2 rounded-lg bg-white border border-[#234E36] text-[#234E36] font-semibold flex items-center gap-1.5 hover:bg-emerald-50 cursor-pointer disabled:opacity-60"
                  >
                    <Download className="w-4 h-4" />
                    {downloading === 'lite' ? t('Đang đóng gói...', 'Packaging...') : t('Tải Backup Nhanh (không ảnh Base64)', 'Download Lite Backup (no Base64 media)')}
                  </button>
                </div>
              </div>

              {/* Optimize & Compact DB Storage */}
              <div className="p-4 rounded-xl bg-blue-50/50 border border-blue-200 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-bold text-sm text-[#224B85] flex items-center gap-1.5">
                      <Sparkles className="w-4 h-4" />
                      {t('Dọn Rác & Tối Ưu Không Gian Lưu Trữ (Optimize / Compact DB)', 'Storage Cleanup & DB Compact (Optimize / VACUUM)')}
                    </div>
                    <div className="text-[11px] text-[#4a392d] mt-0.5">
                      {t(
                        'Tự động dọn nhật ký Audit quá 90 ngày (luôn giữ tối thiểu 200 log gần nhất), chạy PRAGMA optimize & VACUUM thu hồi dung lượng trống, xóa bộ nhớ đệm RAM.',
                        'Prunes audit logs older than 90 days (keeps at least 200 recent entries), runs PRAGMA optimize & VACUUM to reclaim space, and clears RAM caches.'
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={optimizing}
                    onClick={handleOptimizeDb}
                    className="px-3.5 py-2 rounded-lg bg-[#224B85] text-white font-semibold flex items-center gap-1.5 hover:bg-[#193966] cursor-pointer disabled:opacity-60 shrink-0"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    {optimizing ? t('Đang tối ưu...', 'Optimizing...') : t('Tối ưu DB ngay', 'Optimize DB Now')}
                  </button>
                </div>
                {optResult && (
                  <div className="text-[11px] text-[#224B85] bg-white/90 px-3 py-1.5 rounded-lg border border-blue-200">
                    ✓ {t('Hoàn tất:', 'Done:')} {t('đã dọn', 'pruned')} <strong>{fmtNum(optResult.pruned_audit_logs || 0)}</strong> {t('nhật ký cũ', 'old logs')}
                    {optResult.optimized ? ' • PRAGMA optimize OK' : ''}
                    {optResult.vacuumed ? ' • VACUUM OK' : ''}
                  </div>
                )}
              </div>

              {/* Free Cold-Start Keep-Alive Setup Box */}
              <div className="p-4 rounded-xl bg-[#FAF7F2] border border-[#D6BCA5] space-y-2.5">
                <div className="font-bold text-sm text-[#3B281A]">{t('Khử Cold Start Render Free ($0) Trong Giờ Hoạt Động (07:00–23:00)', 'Keep-Alive for Render Free ($0, 07:00–23:00 GMT+7)')}</div>
                <p className="text-[11px] text-[#6e5543]">
                  {t(
                    'Hệ thống tự động giữ ấm bằng GitHub Actions (.github/workflows/keep-alive.yml, mỗi 10 phút với 4 lần retry) và script dự phòng Google Apps Script (04_apps_script/render_keep_alive.gs) gọi GET/HEAD /api/health — 0 lượt đọc Turso DB, $0/tháng:',
                    'Automated via GitHub Actions (.github/workflows/keep-alive.yml, every 10 min with 4x cold-start retries) + Google Apps Script backup (04_apps_script/render_keep_alive.gs) calling GET/HEAD /api/health — 0 Turso DB reads, $0/mo:'
                  )}
                </p>
                <div className="flex items-center gap-2">
                  <code className="flex-1 px-3 py-1.5 rounded-lg bg-white border border-[#E6DDD1] font-mono text-[11px] text-[#224B85] truncate">
                    {healthUrl}
                  </code>
                  <button
                    onClick={copyHealthUrl}
                    className="px-3 py-1.5 rounded-lg bg-[#3B281A] text-white font-semibold flex items-center gap-1 hover:bg-[#563C28] cursor-pointer shrink-0"
                  >
                    {copiedUrl ? <><Check className="w-3.5 h-3.5" /> {t('Đã copy', 'Copied')}</> : <><Copy className="w-3.5 h-3.5" /> Copy URL</>}
                  </button>
                </div>
              </div>

              {/* Row Counts Breakdown */}
              <div>
                <div className="font-bold text-[#3B281A] mb-2">{t('Chi Tiết Số Bản Ghi Theo Bảng Dữ Liệu', 'Row Count Breakdown by Table')}</div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {status.tables.map((tbl: any) => (
                    <div key={tbl.table} className="px-2.5 py-2 rounded-lg border border-[#EFE7DC] bg-white flex items-center justify-between gap-2">
                      <span className="text-[11px] text-[#6e5543] truncate" title={tbl.table}>{tbl.label}</span>
                      <span className="font-bold text-[#3B281A] shrink-0">{fmtNum(tbl.rows)}</span>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
