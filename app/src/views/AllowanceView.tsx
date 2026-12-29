import React, { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Calculator, CheckCircle2, Download, Lock, RefreshCw, Search, ShieldCheck, SlidersHorizontal, Unlock, Users, X } from 'lucide-react';
import { apiDownload, apiGet, apiSend, AuthUser, canDo, fmtMonth, fmtVnd, NavIntent, normalizeRole } from '../api';
import { useI18n } from '../i18n';
import { readSavedTab, writeSavedTab } from '../utils/tabPersistence';
import SubModuleLauncher, { SubModuleHeaderBar } from '../components/SubModuleLauncher';

const AllowanceRatesPanel = lazy(() => import('../components/AllowanceRatesPanel'));

function normSearch(s: string) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase();
}

interface Props {
  user: AuthUser;
  onToast: (msg: string, tone?: 'ok' | 'err') => void;
  onNavigate?: (tab: string, intent?: NavIntent) => void;
  navIntent?: NavIntent | null;
  onConsumeIntent?: () => void;
}

export default function AllowanceView({ user, onToast, onNavigate, navIntent, onConsumeIntent }: Props) {
  const { lang, t, tr, pName } = useI18n();
  const canExport = canDo(user, 'allowance', 'export');
  const canLockPeriod = canDo(user, 'allowance', 'approve');
  const canEditRates = canDo(user, 'allowance', 'update');
  const isKtvScoped = normalizeRole(user.role) === 'KTV' && !canEditRates;
  const [subTab, setSubTabState] = useState<'calc' | 'rates' | null>(() => {
    if (isKtvScoped) return 'calc';
    if (navIntent?.subTab === 'rates') return 'rates';
    if (navIntent?.subTab === 'calc') return 'calc';
    return readSavedTab<'calc' | 'rates'>('allowance:subTab', ['calc', 'rates']);
  });
  const setSubTab = (v: 'calc' | 'rates' | null) => {
    setSubTabState(v);
    writeSavedTab('allowance:subTab', v);
  };
  const [month, setMonthState] = useState(() => localStorage.getItem('benom_allow_month') || 'LATEST');
  const [scope, setScopeState] = useState<'completed' | 'bm01_only' | 'all'>(() => {
    const saved = localStorage.getItem('benom_allow_scope');
    return saved === 'bm01_only' || saved === 'all' ? saved : 'completed';
  });
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [locking, setLocking] = useState(false);
  const [showMissingBm01, setShowMissingBm01] = useState(false);
  const [lineQuery, setLineQuery] = useState('');

  const filteredLines = useMemo(() => {
    const all: any[] = data?.lines || [];
    const q = lineQuery.trim();
    if (!q) return all;
    const qNorm = normSearch(q);
    return all.filter(l => {
      const ktvNames = (l.ktvs || []).map((k: any) => `${k.code || ''} ${k.name || ''}`).join(' ');
      const hay = `${l.invoice_no || ''} ${l.date || ''} ${l.customer_name || ''} ${l.bm01_doc_no || ''} ${l.barcode || ''} ${l.product_name || ''} ${ktvNames}`;
      return normSearch(hay).includes(qNorm);
    });
  }, [data?.lines, lineQuery]);

  const setMonth = (m: string) => {
    setMonthState(m);
    localStorage.setItem('benom_allow_month', m);
  };

  const setScope = (s: 'completed' | 'bm01_only' | 'all') => {
    setScopeState(s);
    localStorage.setItem('benom_allow_scope', s);
  };

  const load = async (m: string, s: string, force = false, opts?: { silent?: boolean }) => {
    const silent = Boolean(opts?.silent);
    if (!silent) setLoading(true);
    try {
      const res = await apiGet(`/api/allowance?month=${encodeURIComponent(m)}&scope=${encodeURIComponent(s)}`, { cacheMs: 0, force: true });
      setData(res);
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    if (subTab === 'calc') load(month, scope);
  }, [month, scope, subTab]);

  useEffect(() => {
    if (subTab !== 'calc') return;
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        load(month, scope, true, { silent: true });
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [month, scope, subTab]);

  useEffect(() => {
    if (!navIntent?.nonce) return;
    if (navIntent.subTab === 'rates') {
      setSubTab('rates');
      onConsumeIntent?.();
    } else if (navIntent.subTab === 'calc') {
      setSubTab('calc');
      onConsumeIntent?.();
    }
  }, [navIntent?.nonce]);

  const handleExport = async () => {
    setExporting(true);
    try {
      const effectiveMonth = data?.month || month;
      await apiDownload(
        `/api/allowance/export?month=${encodeURIComponent(effectiveMonth)}&scope=${encodeURIComponent(scope)}`,
        `Benom_Phu_Cap_KTV_${effectiveMonth || 'ALL'}.xlsx`
      );
      onToast(`Đã xuất file Excel chốt phụ cấp kỳ ${effectiveMonth === 'ALL' ? 'Tất cả' : fmtMonth(effectiveMonth)}!`);
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      setExporting(false);
    }
  };

  const handleLockPeriod = async () => {
    const m = data?.month;
    if (!m || m === 'ALL') return;
    const notes = prompt(`Xác nhận CHỐT & KHÓA kỳ phụ cấp ${fmtMonth(m)} (${fmtVnd(data.grand_total)}) trình Kế toán (ACC)?\nNhập ghi chú chốt kỳ (tùy chọn):`, 'Đã đối soát BM-01, trình ACC & GM phê duyệt');
    if (notes === null) return;
    setLocking(true);
    try {
      await apiSend('/api/allowance/lock', 'POST', { month: m, scope, notes });
      onToast(`Đã KHÓA kỳ phụ cấp ${fmtMonth(m)}! Các đơn trong kỳ đã được bảo vệ chống sửa đổi.`);
      await load(m, scope, true, { silent: true });
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      setLocking(false);
    }
  };

  const handleUnlockPeriod = async () => {
    const m = data?.month;
    if (!m || m === 'ALL') return;
    const reason = prompt(`Nhập lý do MỞ KHÓA kỳ phụ cấp ${fmtMonth(m)} (sẽ ghi vào Nhật ký kiểm toán):`);
    if (!reason || !reason.trim()) return;
    setLocking(true);
    try {
      await apiSend(`/api/allowance/lock/${encodeURIComponent(m)}?reason=${encodeURIComponent(reason.trim())}`, 'DELETE');
      onToast(`Đã mở khóa kỳ ${fmtMonth(m)} (đã ghi Audit Trail).`);
      await load(m, scope, true, { silent: true });
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      setLocking(false);
    }
  };

  const availableMonths: string[] = data?.available_months || [];
  const lockedMonths: string[] = data?.locked_months || [];
  const selectedMonthValue = month === 'LATEST' ? (data?.month || '') : month;

  const allowTiles = [
    {
      id: 'calc',
      labelVi: 'Bảng tính Phụ cấp KTV',
      labelEn: 'Allowance Payout',
      descVi: 'Tính tự động theo công thức SOP, chia N KTV & khóa kỳ kế toán',
      descEn: 'Auto-calculated SOP payout, N-tech split & accounting lock',
      icon: Calculator,
      gradient: 'bg-gradient-to-br from-[#8C5B32] to-[#5C381A]',
    },
    ...(!isKtvScoped ? [{
      id: 'rates',
      labelVi: 'Định mức P_Handling & P_Install',
      labelEn: 'P_Handling & P_Install Rates',
      descVi: 'Quản lý đơn giá bốc xếp & lắp đặt chuẩn cho từng mã SKU',
      descEn: 'Manage per-SKU handling and installation rate standards',
      icon: SlidersHorizontal,
      gradient: 'bg-gradient-to-br from-[#2C64B3] to-[#1A3B6E]',
    }] : []),
  ].filter(tile => canDo(user, `allowance.${tile.id}`, 'view'));

  if (!subTab) {
    return (
      <SubModuleLauncher
        title={t('Phụ cấp Kỹ thuật viên', 'Technician Allowance')}
        subtitle={t(
          'Chọn bảng tính chốt công theo tháng hoặc quản lý định mức P_Handling & P_Install.',
          'Select monthly payout calculation or manage P_Handling & P_Install rates.'
        )}
        tiles={allowTiles}
        onSelect={(id) => setSubTab(id as 'calc' | 'rates')}
      />
    );
  }

  return (
    <div className="space-y-4">
      <SubModuleHeaderBar
        moduleLabel={t('Phụ cấp KTV', 'Tech Allowance')}
        currentLabel={allowTiles.find(x => x.id === subTab)?.[lang === 'en' ? 'labelEn' : 'labelVi'] || subTab}
        onBack={() => setSubTab(null)}
        siblings={allowTiles.map(x => ({ id: x.id, label: lang === 'en' ? x.labelEn : x.labelVi }))}
        activeId={subTab}
        onSelectSibling={(id) => setSubTab(id as 'calc' | 'rates')}
      />

      {subTab === 'calc' && (
        <div className="bg-white rounded-xl border border-[#E6DDD1] px-4 py-3 flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-[#6e5543]">
            {t('Công thức SOP:', 'SOP Formula:')} <code className="bg-[#EFE7DC] px-1.5 py-0.5 rounded">(P_Handling × SL × K_Floor) + (P_Install × SL) + P_Distance</code>
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <>
              <select
                value={selectedMonthValue}
                onChange={e => setMonth(e.target.value)}
                className="px-3 py-1.5 rounded-lg border border-[#D6BCA5] bg-white text-xs font-semibold text-[#3B281A]"
              >
                <option value="ALL">{t('Tất cả các tháng', 'All Months')}</option>
                {availableMonths.map(m => (
                  <option key={m} value={m}>
                    {fmtMonth(m)}{lockedMonths.includes(m) ? ` 🔒 (${t('Đã khóa', 'Locked')})` : ''}
                  </option>
                ))}
              </select>

              <select
                value={scope}
                onChange={e => setScope(e.target.value as any)}
                className="px-3 py-2 rounded-lg border border-[#D6BCA5] bg-white text-xs font-semibold text-[#3B281A]"
                title={t('Phạm vi đơn hàng tính phụ cấp theo SOP', 'SOP calculation scope')}
              >
                <option value="completed">{t('Đủ điều kiện thanh toán (Đã hoàn tất / BM-01)', 'Eligible for Payout (Completed / BM-01)')}</option>
                <option value="bm01_only">{t('Chặt theo SOP (Chỉ đơn đã ký BM-01 / Nghiệm thu)', 'Strict SOP (Signed BM-01 / Accepted Only)')}</option>
                <option value="all">{t('Xem dự kiến (Bao gồm đơn chưa xong)', 'Forecast (Incl. Pending Jobs)')}</option>
              </select>

              <button
                onClick={() => load(month, scope, true)}
                disabled={loading}
                title={t('Tải lại bảng phụ cấp mới nhất sau khi cập nhật biên bản', 'Reload latest allowance after handover updates')}
                className="px-3 py-2 rounded-lg border border-[#D6BCA5] bg-white text-xs font-semibold text-[#3B281A] flex items-center gap-1.5 hover:bg-[#FAF7F2] cursor-pointer disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                {t('Làm mới', 'Refresh')}
              </button>

              {canExport && (
                <button
                  onClick={handleExport}
                  disabled={exporting || loading}
                  className="px-3.5 py-2 rounded-lg bg-[#234E36] text-white text-xs font-semibold flex items-center gap-1.5 hover:bg-[#1b3d2a] cursor-pointer disabled:opacity-60"
                >
                  <Download className="w-4 h-4" /> {exporting ? t('Đang xuất...', 'Exporting...') : t('Xuất Excel chốt kỳ (HR/ACC)', 'Export Period Excel (HR/ACC)')}
                </button>
              )}
            </>
          </div>
        </div>
      )}

      {subTab === 'rates' && !isKtvScoped ? (
        <Suspense fallback={<div className="bg-white rounded-xl p-8 text-center text-xs text-[#6e5543] border border-[#E6DDD1]">{t('Đang tải bảng định mức...', 'Loading rate table...')}</div>}>
          <AllowanceRatesPanel
            user={user}
            onToast={onToast}
            onNavigate={onNavigate}
            onRateUpdated={() => load(month, scope, true, { silent: true })}
          />
        </Suspense>
      ) : loading || !data ? (
        <div className="p-8 text-center text-[#6e5543]">{t('Đang tính bảng phụ cấp...', 'Calculating allowance sheet...')}</div>
      ) : (
        <>
          {/* Period Lock Banner (TASK-13) */}
          {data.month && data.month !== 'ALL' && (
            <div className={`p-3.5 rounded-xl border text-xs flex flex-wrap items-center justify-between gap-3 ${
              data.lock_info
                ? 'bg-emerald-50 border-[#234E36] text-[#234E36]'
                : 'bg-[#FAF7F2] border-[#D6BCA5] text-[#3B281A]'
            }`}>
              <div className="flex items-center gap-2">
                {data.lock_info ? <Lock className="w-4 h-4 shrink-0" /> : <Unlock className="w-4 h-4 shrink-0 text-[#6e5543]" />}
                {data.lock_info ? (
                  <span>
                    <strong>{t(`Kỳ ${fmtMonth(data.month)} ĐÃ CHỐT & KHÓA`, `Period ${fmtMonth(data.month)} LOCKED`)}</strong> — <strong>{data.lock_info.locked_by}</strong> @ {data.lock_info.locked_at} ({fmtVnd(data.lock_info.grand_total)})
                    {data.lock_info.notes ? ` — "${data.lock_info.notes}"` : ''}
                  </span>
                ) : (
                  <span>
                    {t(`Kỳ ${fmtMonth(data.month)} đang mở (có thể cập nhật km, thang bộ, KTV). Admin chốt & khóa kỳ sau khi hoàn tất đối soát.`, `Period ${fmtMonth(data.month)} is OPEN. Admin can lock the period after reconciliation.`)}
                  </span>
                )}
              </div>
              {canLockPeriod && (
                data.lock_info ? (
                  <button
                    disabled={locking}
                    onClick={handleUnlockPeriod}
                    className="px-3 py-1.5 rounded-lg border border-[#9A2B26] text-[#9A2B26] bg-white font-semibold hover:bg-red-50 cursor-pointer flex items-center gap-1"
                  >
                    <Unlock className="w-3.5 h-3.5" /> {t('Mở khóa kỳ', 'Unlock Period')}
                  </button>
                ) : (
                  <button
                    disabled={locking}
                    onClick={handleLockPeriod}
                    className="px-3 py-1.5 rounded-lg bg-[#3B281A] text-white font-semibold hover:bg-[#563C28] cursor-pointer flex items-center gap-1"
                  >
                    <Lock className="w-3.5 h-3.5" /> {t('Chốt & Khóa kỳ (ACC)', 'Close & Lock (ACC)')}
                  </button>
                )
              )}
            </div>
          )}

          {/* Cut-off Mùng 02 & Missing BM-01 Alert Banner (benom hub 2.4) */}
          {data.cutoff_alert && !data.cutoff_alert.is_locked && (data.cutoff_alert.is_overdue || data.cutoff_alert.is_due_soon || data.cutoff_alert.missing_bm01_count > 0) && (
            <div className={`p-3.5 rounded-xl border text-xs space-y-2 ${
              data.cutoff_alert.is_overdue
                ? 'bg-red-50 border-[#9A2B26] text-[#9A2B26]'
                : data.cutoff_alert.is_due_soon || data.cutoff_alert.missing_bm01_count > 0
                  ? 'bg-amber-50 border-amber-400 text-amber-950'
                  : 'bg-blue-50 border-blue-200 text-[#224B85]'
            }`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>
                    <strong>
                      {data.cutoff_alert.is_overdue
                        ? t(`QUÁ HẠN CHỐT CÔNG MÙNG 02 (${data.cutoff_alert.lock_deadline}, trễ ${Math.abs(data.cutoff_alert.days_left)} ngày)!`, `PAST 2ND-OF-MONTH LOCK DEADLINE (${data.cutoff_alert.lock_deadline}, ${Math.abs(data.cutoff_alert.days_left)}d late)!`)
                        : data.cutoff_alert.is_due_soon
                          ? t(`Sắp tới hạn chốt công mùng 02 (${data.cutoff_alert.lock_deadline} — còn ${data.cutoff_alert.days_left} ngày)`, `Approaching 2nd-of-month lock deadline (${data.cutoff_alert.lock_deadline} — ${data.cutoff_alert.days_left}d left)`)
                          : t(`Hạn chốt công SOP: ${data.cutoff_alert.lock_deadline} (còn ${data.cutoff_alert.days_left} ngày)`, `SOP lock deadline: ${data.cutoff_alert.lock_deadline} (${data.cutoff_alert.days_left}d left)`)}
                    </strong>
                    {data.cutoff_alert.missing_bm01_count > 0 && (
                      <>
                        {' '}•{' '}
                        {t(
                          `Còn ${data.cutoff_alert.missing_bm01_count} đơn hoàn tất thiếu chữ ký BM-01 (${fmtVnd(data.cutoff_alert.missing_bm01_total_vnd)}).`,
                          `${data.cutoff_alert.missing_bm01_count} completed orders missing signed BM-01 (${fmtVnd(data.cutoff_alert.missing_bm01_total_vnd)}).`
                        )}
                      </>
                    )}
                  </span>
                </div>
                {data.cutoff_alert.missing_bm01_count > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowMissingBm01(v => !v)}
                    className="px-2.5 py-1 rounded-lg bg-white border border-current text-[11px] font-bold hover:opacity-80 cursor-pointer"
                  >
                    {showMissingBm01
                      ? t('Ẩn danh sách thiếu BM-01', 'Hide Missing BM-01')
                      : t(`Xem ${data.cutoff_alert.missing_bm01_count} đơn thiếu BM-01`, `View ${data.cutoff_alert.missing_bm01_count} Missing BM-01`)}
                  </button>
                )}
              </div>

              {showMissingBm01 && Array.isArray(data.cutoff_alert.missing_bm01_orders) && data.cutoff_alert.missing_bm01_orders.length > 0 && (
                <div className="bg-white/90 rounded-lg border border-amber-200 divide-y divide-[#F0E9DF] max-h-56 overflow-y-auto text-[#3B281A]">
                  {data.cutoff_alert.missing_bm01_orders.map((mo: any) => (
                    <div key={mo.order_id} className="px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-mono font-bold">{mo.invoice_no}</span>
                        <span className="mx-1.5 text-[#6e5543]">• {mo.customer_name}</span>
                        <span className="text-[11px] text-[#6e5543]">({mo.delivery_date})</span>
                        <div className="text-[11px] text-[#6e5543]">
                          KTV: <strong>{(mo.ktvs || []).join(', ') || '—'}</strong> • <span className="text-[#9A2B26] font-semibold">{mo.bm01_status}</span> • {fmtVnd(mo.allowance_vnd)}
                        </div>
                      </div>
                      {onNavigate && (
                        <button
                          type="button"
                          onClick={() => onNavigate('orders', { subTab: 'orders', searchInvoice: mo.invoice_no })}
                          className="px-2.5 py-1 rounded bg-[#3B281A] text-white text-[11px] font-semibold hover:bg-[#563C28] cursor-pointer"
                        >
                          {t('Mở ĐH / Ký BM-01 →', 'Open / Sign BM-01 →')}
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* KTV Self-Scope Notice */}
          {data.scoped_to_self && (
            <div className="p-3 rounded-xl bg-[#FAF7F2] border border-[#D6BCA5] text-[#3B281A] text-xs flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 shrink-0 text-[#234E36]" />
              <span>
                {t(
                  `Chế độ KTV cá nhân: Bạn chỉ xem được đơn hàng & phụ cấp của chính bạn (${data.scoped_staff_name || user.full_name}).`,
                  `KTV Self-Scope Mode: Showing only orders & allowance assigned to you (${data.scoped_staff_name || user.full_name}).`
                )}
              </span>
            </div>
          )}

          {/* SOP Compliance Banners */}
          {(data.excluded_pending_count > 0 || data.unverified_bm01_count > 0) && (
            <div className="flex flex-col sm:flex-row gap-2.5 text-xs">
              {data.excluded_pending_count > 0 && scope !== 'all' && (
                <div className="flex-1 p-3 rounded-xl bg-blue-50 border border-blue-200 text-[#224B85] flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 shrink-0" />
                  <span>
                    {t(`Đã tự động loại trừ ${data.excluded_pending_count} đơn đang Chờ lắp / Đang giao (chỉ tính khi hoàn tất theo SOP).`, `Excluded ${data.excluded_pending_count} pending/in-transit orders per SOP.`)}
                  </span>
                </div>
              )}
              {data.unverified_bm01_count > 0 && (
                <div className="flex-1 p-3 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
                  <span>
                    {t(`Có ${data.unverified_bm01_count} đơn chưa gắn BM-01 Completed — cần bổ sung chữ ký trước khi trình Kế toán.`, `${data.unverified_bm01_count} orders lack a completed BM-01 signature before Accounting sign-off.`)}
                  </span>
                </div>
              )}
            </div>
          )}

          {/* Summary Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-[#3B281A] text-[#F8F4EC] rounded-xl p-4 shadow-xs">
              <div className="flex items-center justify-between text-xs text-[#D6BCA5]">
                <span>{t('Tổng Chi Phụ Cấp Kỳ', 'Total Allowance')} ({data.month === 'ALL' ? t('Tất cả', 'All') : fmtMonth(data.month)})</span>
                <Calculator className="w-4 h-4" />
              </div>
              <div className="text-2xl font-bold mt-2">{fmtVnd(data.grand_total)}</div>
              <div className="text-[11px] text-[#D6BCA5] mt-1 flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" /> {data.lines.length} {t('dòng sản phẩm • 0 lỗi #REF!', 'lines • 0 #REF! errors')}
              </div>
            </div>

            {data.summary.map((s: any) => (
              <div key={s.ktv_name} className="bg-white rounded-xl p-4 border border-[#E6DDD1] shadow-xs">
                <div className="flex items-center justify-between text-xs text-[#6e5543]">
                  <span className="font-semibold text-[#3B281A]">
                    {s.ktv_code ? <span className="font-mono text-[10px] px-1.5 py-0.5 mr-1 rounded bg-[#F8F4EC] border border-[#D6BCA5]">{s.ktv_code}</span> : null}
                    {s.ktv_name}
                  </span>
                  <Users className="w-4 h-4 text-[#224B85]" />
                </div>
                <div className="text-2xl font-bold text-[#234E36] mt-2">{fmtVnd(s.total_allowance)}</div>
                <div className="text-[11px] text-[#6e5543] mt-1">{t('Tham gia', 'Completed')} {s.order_count} {t('đơn lắp đặt', 'orders')}</div>
              </div>
            ))}
          </div>

          {/* 7-Column Detail Table */}
          <div className="bg-white rounded-xl border border-[#E6DDD1] overflow-hidden">
            <div className="px-4 py-3 bg-[#F8F4EC] border-b border-[#E6DDD1] flex flex-wrap items-center justify-between gap-2.5">
              <div>
                <span className="font-bold text-sm text-[#3B281A]">{t('Bảng Chi Tiết Theo Từng Sản Phẩm & Trạng Thái BM-01', 'Item-Level Allowance & BM-01 Verification')}</span>
                <div className="text-[11px] text-[#6e5543]">{t('P_Distance chỉ cộng 1 lần/đơn • K_Floor = 1.2 khi đi thang bộ', 'P_Distance applied once per order • K_Floor = 1.2 for stairs')}</div>
              </div>
              <div className="relative min-w-[240px] flex-1 sm:flex-initial">
                <Search className="w-3.5 h-3.5 text-[#6e5543] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  value={lineQuery}
                  onChange={e => setLineQuery(e.target.value)}
                  placeholder={t('Gõ Mã HĐ, KH, Barcode, SP, KTV để lọc ngay...', 'Type Invoice, Customer, Barcode, SKU, KTV...')}
                  className="w-full pl-8 pr-7 py-1.5 rounded-lg border border-[#D6BCA5] bg-white text-xs outline-none focus:border-[#3B281A]"
                />
                {lineQuery && (
                  <button
                    type="button"
                    onClick={() => setLineQuery('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-[#8E7C6D] hover:text-[#3B281A] cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="bg-[#FAF7F2] border-b border-[#E6DDD1] text-[#6e5543]">
                    <th className="py-2.5 px-3">{t('Ngày / Hóa đơn', 'Date / Invoice')}</th>
                    <th className="py-2.5 px-2 text-center">{t('Đối soát BM-01', 'BM-01 Check')}</th>
                    <th className="py-2.5 px-3">{t('Sản phẩm', 'Product')}</th>
                    <th className="py-2.5 px-2 text-center">{t('SL', 'Qty')}</th>
                    <th className="py-2.5 px-2 text-center">K_Floor</th>
                    <th className="py-2.5 px-2 text-right">P_Handling</th>
                    <th className="py-2.5 px-2 text-right">P_Install</th>
                    <th className="py-2.5 px-2 text-right">P_Dist (km)</th>
                    <th className="py-2.5 px-3 text-right font-bold">{t('Tổng Dòng', 'Line Total')}</th>
                    <th className="py-2.5 px-3">{t('Danh sách KTV & Thù lao chia đều', 'Tech Split Payout')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F0E9DF]">
                  {filteredLines.length === 0 ? (
                    <tr><td colSpan={10} className="py-8 text-center text-[#6e5543]">{t('Không có đơn lắp đặt khớp bộ lọc.', 'No matching installation orders.')}</td></tr>
                  ) : filteredLines.map((l: any, idx: number) => (
                    <tr key={idx} className="hover:bg-[#FAF7F2]">
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => onNavigate?.('orders', { subTab: 'orders', openOrderId: l.order_id, openOrderInvoice: l.invoice_no })}
                          className="font-semibold font-mono text-[#224B85] hover:text-[#3B281A] hover:underline cursor-pointer text-left"
                          title="Mở chi tiết đơn hàng để xem km, thang bộ, KTV"
                        >
                          {l.invoice_no}
                        </button>
                        <div className="text-[11px] text-[#6e5543]">{l.date} • {l.customer_name}</div>
                      </td>
                      <td className="py-2.5 px-2 text-center whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() =>
                            onNavigate?.('orders', {
                              subTab: 'handovers',
                              openHandoverId: l.bm01_id || undefined,
                              openOrCreateHandoverForOrderId: l.bm01_id ? undefined : l.order_id,
                              preferredDocType: 'BM-01',
                            })
                          }
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold cursor-pointer hover:opacity-80 ${
                            l.is_verified_bm01 ? 'bg-emerald-50 text-[#234E36]' : 'bg-amber-50 text-amber-800'
                          }`}
                          title={l.bm01_id ? `Mở biên bản ${l.bm01_doc_no}` : 'Mở hoặc lập biên bản BM-01'}
                        >
                          {l.bm01_doc_no ? `${l.bm01_doc_no}` : tr(l.bm01_status)}
                        </button>
                      </td>
                      <td className="py-2.5 px-3 max-w-[210px]">
                        <div className="font-medium text-[#3B281A] truncate" title={pName(l.barcode, l.product_name)}>{pName(l.barcode, l.product_name)}</div>
                        <div className="font-mono text-[10px] text-[#6e5543]">{l.barcode}</div>
                      </td>
                      <td className="py-2.5 px-2 text-center font-semibold">{l.qty}</td>
                      <td className="py-2.5 px-2 text-center">
                        <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${l.k_floor > 1 ? 'bg-amber-100 text-amber-800' : 'bg-gray-100 text-gray-600'}`}>
                          {l.k_floor}x
                        </span>
                      </td>
                      <td className="py-2.5 px-2 text-right">{fmtVnd(l.p_handling)}</td>
                      <td className="py-2.5 px-2 text-right">{fmtVnd(l.p_installation)}</td>
                      <td className="py-2.5 px-2 text-right">
                        {l.p_distance > 0 ? (
                          <span className="text-[#224B85] font-medium">{fmtVnd(l.p_distance)} <span className="text-[10px]">({l.distance_km}km)</span></span>
                        ) : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-bold text-[#3B281A]">{fmtVnd(l.total)}</td>
                      <td className="py-2.5 px-3">
                        <div className="flex flex-wrap gap-1.5">
                          {(l.ktvs || []).map((k: any, ki: number) => (
                            <span key={ki} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#F8F4EC] border border-[#D6BCA5] text-[11px]">
                              {k.code ? <strong className="font-mono text-[#3B281A]">{k.code}</strong> : null}
                              <span>{k.name}</span>
                              <strong className="text-[#234E36]">({fmtVnd(k.pay)})</strong>
                            </span>
                          ))}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
