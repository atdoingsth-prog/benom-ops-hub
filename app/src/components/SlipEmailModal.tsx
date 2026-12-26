import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle, Check, Copy, ExternalLink, Mail, Printer, Send, X
} from 'lucide-react';
import { apiGet, apiSend, PrintDoc } from '../api';
import { useI18n } from '../i18n';

interface Props {
  slipId: number | null;
  onClose: () => void;
  onPrint: (doc: PrintDoc) => void;
  onToast: (msg: string, tone?: 'ok' | 'err') => void;
}

export default function SlipEmailModal({ slipId, onClose, onPrint, onToast }: Props) {
  const { t, pName } = useI18n();
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [copied, setCopied] = useState(false);
  const [draft, setDraft] = useState<any>(null);

  const [to, setTo] = useState('');
  const [cc, setCc] = useState('');
  const [subject, setSubject] = useState('');
  const [greeting, setGreeting] = useState('');
  const [includeActual, setIncludeActual] = useState(false);
  const [fallbackBanner, setFallbackBanner] = useState('');

  useEffect(() => {
    if (!slipId) return;
    let alive = true;
    setLoading(true);
    setFallbackBanner('');
    apiGet(`/api/slips/${slipId}/email-draft`)
      .then(res => {
        if (!alive) return;
        setDraft(res);
        setTo(res.default_to || '');
        setCc(res.default_cc || '');
        setSubject(res.default_subject || '');
        setGreeting(res.default_greeting || '');
        setIncludeActual(Boolean(res.include_actual_default));
      })
      .catch((e: any) => {
        onToast(e.message, 'err');
        onClose();
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => { alive = false; };
  }, [slipId]);

  useEffect(() => {
    if (!slipId) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [slipId, onClose]);

  const slip = draft?.slip;
  const items: any[] = draft?.items || [];

  const totals = useMemo(() => {
    let req = 0, cartons = 0, act = 0;
    for (const it of items) {
      const q = Number(it.qty) || 0;
      const bpu = Math.max(1, Number(it.boxes_per_unit) || 1);
      const upb = Math.max(1, Number(it.units_per_box) || 1);
      const c = Number(it.wh_cartons_req) || (bpu > 1 ? q * bpu : upb > 1 ? Number((q / upb).toFixed(2)) : q);
      req += q;
      cartons += c;
      if (it.actual_qty !== null && it.actual_qty !== undefined) act += Number(it.actual_qty) || 0;
    }
    return { req, cartons, act };
  }, [items]);

  if (!slipId) return null;

  const isNk = slip?.slip_type === 'NK';
  const semHex = isNk ? '#234E36' : '#224B85';
  const whCode = slip?.warehouse_code === '3001' ? '3001' : '9005';
  const whLabel = whCode === '3001' ? 'Store 3001 • Parkson Lê Thánh Tôn' : `Kho ${whCode} • Toàn Nhất BD02`;

  const applyPreset = (code: '9005' | '3001') => {
    const p = draft?.presets?.[code];
    if (!p) return;
    setTo(p.to || '');
    setCc(p.cc || '');
  };

  const appendPartnerEmail = () => {
    const pe = String(draft?.partner_email || '').trim();
    if (!pe) return;
    const cur = to.split(/[,;\n]+/).map(s => s.trim()).filter(Boolean);
    for (const em of pe.split(/[,;\n]+/).map(s => s.trim()).filter(Boolean)) {
      if (!cur.includes(em)) cur.unshift(em);
    }
    setTo(cur.join(', '));
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!to.trim()) {
      onToast(t('Vui lòng nhập ít nhất 1 email người nhận (To).', 'Please enter at least 1 recipient email.'), 'err');
      return;
    }
    setSending(true);
    setFallbackBanner('');
    try {
      const res = await apiSend(`/api/slips/${slipId}/send-email`, 'POST', {
        to, cc, subject, greeting, include_actual: includeActual,
      });
      if (res.ok) {
        onToast(t(
          `Đã gửi email phiếu ${slip.slip_no} tới ${res.to_count} người nhận (${res.provider})!`,
          `Sent ${slip.slip_no} to ${res.to_count} recipient(s) via ${res.provider}!`
        ));
        onClose();
      } else {
        setFallbackBanner(res.error || t('Môi trường hiện tại chưa cấu hình SMTP/Brevo.', 'Email service not configured on this server.'));
        onToast(res.error || 'Chưa cấu hình dịch vụ email', 'err');
      }
    } catch (err: any) {
      onToast(err.message, 'err');
    } finally {
      setSending(false);
    }
  };

  const copyPreviewHtml = async () => {
    try {
      const res = await apiSend(`/api/slips/${slipId}/send-email`, 'POST', {
        to: 'preview@benom.local', cc: '', subject, greeting, include_actual: includeActual,
      }).catch(() => null);
      const htmlStr = res?.html || draft?.preview_html || '';
      if (htmlStr && typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
        await navigator.clipboard.write([
          new ClipboardItem({
            'text/html': new Blob([htmlStr], { type: 'text/html' }),
            'text/plain': new Blob([`${subject}\n\n${greeting}`], { type: 'text/plain' }),
          }),
        ]);
      } else {
        await navigator.clipboard.writeText(`${subject}\nTo: ${to}\nCC: ${cc}\n\n${greeting}`);
      }
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
      onToast(t('Đã copy nội dung HTML email — bạn có thể Ctrl+V thẳng vào Gmail!', 'Copied rich email HTML — paste directly into Gmail!'));
    } catch {
      onToast(t('Không copy được clipboard — hãy thử trình duyệt HTTPS hoặc localhost.', 'Clipboard copy failed.'), 'err');
    }
  };

  const openMailto = () => {
    const cleanTo = to.split(/[,;\n]+/).map(s => s.trim()).filter(Boolean).join(',');
    const cleanCc = cc.split(/[,;\n]+/).map(s => s.trim()).filter(Boolean).join(',');
    const qs = new URLSearchParams();
    if (cleanCc) qs.set('cc', cleanCc);
    qs.set('subject', subject);
    qs.set('body', `${greeting}\n\n[${slip?.slip_no} — ${whLabel}]\n${items.map((it, i) => `${i + 1}. ${it.barcode} | ${it.product_name} | SL: ${it.qty} ${it.unit}${it.note ? ` (${it.note})` : ''}`).join('\n')}`);
    window.open(`mailto:${encodeURIComponent(cleanTo)}?${qs.toString()}`, '_blank');
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/55 flex items-center justify-center p-3 overflow-y-auto" onClick={onClose}>
      <form
        onSubmit={handleSend}
        onClick={e => e.stopPropagation()}
        className="bg-white rounded-2xl shadow-2xl w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden border border-[#E6DDD1]"
      >
        {/* Modal Header — benom Dark Wood Brown (#3B281A) */}
        <div className="px-5 py-3.5 bg-[#3B281A] text-[#F8F4EC] flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <Mail className="w-5 h-5 text-[#D6BCA5] shrink-0" />
            <div className="min-w-0">
              <div className="text-[11px] text-[#D6BCA5] uppercase tracking-wider">{whLabel}</div>
              <div className="font-bold text-sm truncate">
                {t('Xem trước & Chỉnh sửa Email Phiếu Kho:', 'Preview & Edit Warehouse Slip Email:')} {slip?.slip_no || '...'}
              </div>
            </div>
          </div>
          <button type="button" onClick={onClose} className="p-1 hover:bg-white/15 rounded-lg cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        {loading || !slip ? (
          <div className="p-10 text-center text-xs text-[#6e5543]">
            {t('Đang tạo bản nháp email & danh bạ liên quan...', 'Preparing email draft & recipient lists...')}
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto p-4 sm:p-5 grid grid-cols-1 lg:grid-cols-12 gap-4 text-xs">
            {/* Left: Editable Recipients, Subject & Greeting */}
            <div className="lg:col-span-5 space-y-3">
              {!draft?.mailer_configured && (
                <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 text-[11px] flex items-start gap-1.5">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    {t(
                      'Môi trường hiện tại chưa cấu hình BREVO_API_KEY / GAS_MAIL_WEBHOOK_URL (chỉ Render đã bật). Bạn vẫn có thể chỉnh sửa, Copy HTML dán vào Gmail hoặc bấm Mở Mailto.',
                      'No server mailer key set in this env. You can still edit, Copy rich HTML to Gmail, or open Mailto.'
                    )}
                  </span>
                </div>
              )}

              {fallbackBanner && (
                <div className="p-2.5 rounded-lg bg-red-50 border border-[#9A2B26] text-[#9A2B26] text-[11px]">
                  {fallbackBanner}
                </div>
              )}

              <div className="space-y-1">
                <span className="text-[11px] font-bold text-[#6e5543]">{t('Nạp nhanh danh bạ nhận:', 'Quick Recipient Presets:')}</span>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => applyPreset('9005')}
                    className="px-2.5 py-1 rounded-full bg-blue-50 border border-blue-200 text-[#224B85] text-[11px] font-semibold hover:bg-blue-100 cursor-pointer"
                  >
                    + Toàn Nhất (9005)
                  </button>
                  <button
                    type="button"
                    onClick={() => applyPreset('3001')}
                    className="px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-[#234E36] text-[11px] font-semibold hover:bg-emerald-100 cursor-pointer"
                  >
                    + Store 3001 ({t('Nội bộ', 'Internal')})
                  </button>
                  {draft?.partner_email && (
                    <button
                      type="button"
                      onClick={appendPartnerEmail}
                      className="px-2.5 py-1 rounded-full bg-amber-50 border border-amber-300 text-amber-900 text-[11px] font-semibold hover:bg-amber-100 cursor-pointer"
                    >
                      + {t('Email NCC', 'Supplier')}: {draft.partner_email}
                    </button>
                  )}
                </div>
              </div>

              <div>
                <label className="font-semibold text-[#6e5543]">{t('Người nhận (To — cách nhau bằng dấu phẩy)', 'To (comma-separated)')}</label>
                <textarea
                  rows={3}
                  value={to}
                  onChange={e => setTo(e.target.value)}
                  className="w-full mt-1 px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] font-mono text-[11px]"
                />
              </div>

              <div>
                <label className="font-semibold text-[#6e5543]">{t('Đồng gửi (CC — cách nhau bằng dấu phẩy)', 'CC (comma-separated)')}</label>
                <textarea
                  rows={2}
                  value={cc}
                  onChange={e => setCc(e.target.value)}
                  className="w-full mt-1 px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] font-mono text-[11px]"
                />
              </div>

              <div>
                <label className="font-semibold text-[#6e5543]">{t('Tiêu đề Email (Subject)', 'Email Subject')}</label>
                <input
                  value={subject}
                  onChange={e => setSubject(e.target.value)}
                  className="w-full mt-1 px-2.5 py-2 rounded-lg border border-[#D6BCA5] font-semibold text-[#3B281A]"
                />
              </div>

              <div>
                <label className="font-semibold text-[#6e5543]">{t('Lời chào & Nội dung mở đầu', 'Greeting / Intro Message')}</label>
                <textarea
                  rows={4}
                  value={greeting}
                  onChange={e => setGreeting(e.target.value)}
                  className="w-full mt-1 px-2.5 py-2 rounded-lg border border-[#D6BCA5] leading-relaxed"
                />
              </div>

              <label className="flex items-center gap-2 text-xs font-semibold text-[#3B281A] cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={includeActual}
                  onChange={e => setIncludeActual(e.target.checked)}
                  className="accent-[#234E36]"
                />
                {t('Hiển thị cột SL Thực tế (Công đoạn 2/3) trong email', 'Include Actual Qty column (Stage 2/3) in email')}
              </label>
            </div>

            {/* Right: Live benom Brand Email Preview */}
            <div className="lg:col-span-7 bg-[#F8F4EC] rounded-xl border border-[#D6BCA5] p-3.5 overflow-y-auto max-h-[65vh]">
              <div className="text-[10px] font-bold uppercase tracking-wider text-[#6e5543] mb-2">
                {t('Xem trước email chuẩn Brand benom (sẽ gửi tới người nhận)', 'Live benom Brand Email Preview')}
              </div>
              <div className="bg-white rounded-xl border border-[#E6DDD1] overflow-hidden shadow-sm text-[11px] text-[#2A1E15]">
                {/* benom Official Dark Wood Brand Header */}
                <div className="bg-[#3B281A] text-[#F8F4EC] px-5 py-4 flex items-start justify-between gap-3">
                  <div>
                    <div className="text-2xl font-bold tracking-tight leading-none">benom</div>
                    <div className="text-[10px] text-[#D6BCA5] uppercase tracking-widest mt-1">
                      beautifully normal • Operations Hub • Kohnan Việt Nam
                    </div>
                  </div>
                  <div className="text-right">
                    <span className={`inline-block px-2.5 py-0.5 rounded-full text-[10px] font-bold ${isNk ? 'bg-emerald-50 text-[#234E36]' : 'bg-blue-50 text-[#224B85]'}`}>
                      {isNk ? 'PHIẾU YÊU CẦU NHẬP KHO (NK)' : 'PHIẾU YÊU CẦU XUẤT KHO (XK)'}
                    </span>
                    <div className="text-[10px] text-[#D6BCA5] italic mt-1">
                      {isNk ? 'Warehouse Inbound Request' : 'Warehouse Outbound Request'}
                    </div>
                    <div className="font-mono font-bold text-xs text-white mt-0.5">{slip.slip_no}</div>
                  </div>
                </div>

                <div className="p-4 space-y-3.5">
                  <div className="pb-3 border-b border-[#E6DDD1] text-[12px] leading-relaxed whitespace-pre-line text-[#2A1E15]">
                    {greeting}
                  </div>

                  <div>
                    <div className="text-[10px] font-bold uppercase tracking-wider text-[#3B281A] mb-1.5">
                      Thông tin phiếu kho • {whLabel}
                    </div>
                    <table className="w-full border-collapse text-[11px]">
                      <tbody>
                        <tr>
                          <td className="bg-[#F8F4EC] text-[#6e5543] font-semibold p-1.5 border border-[#E6DDD1]">Số phiếu</td>
                          <td className="p-1.5 border border-[#E6DDD1] font-mono font-bold text-[#3B281A]">{slip.slip_no}</td>
                          <td className="bg-[#F8F4EC] text-[#6e5543] font-semibold p-1.5 border border-[#E6DDD1]">Ngày lập</td>
                          <td className="p-1.5 border border-[#E6DDD1]">{slip.slip_date || '—'}</td>
                        </tr>
                        <tr>
                          <td className="bg-[#F8F4EC] text-[#6e5543] font-semibold p-1.5 border border-[#E6DDD1]">Đối tác / NCC</td>
                          <td className="p-1.5 border border-[#E6DDD1] font-semibold" style={{ color: semHex }}>{slip.partner_name}{slip.carrier ? ` • ${slip.carrier}` : ''}</td>
                          <td className="bg-[#F8F4EC] text-[#6e5543] font-semibold p-1.5 border border-[#E6DDD1]">Người lập</td>
                          <td className="p-1.5 border border-[#E6DDD1]">{slip.created_by || '—'}</td>
                        </tr>
                        <tr>
                          <td className="bg-[#F3ECE0] text-[#3B281A] font-bold p-1.5 border border-[#D6BCA5]">Ngày / Giờ dự kiến</td>
                          <td className="p-1.5 border border-[#E6DDD1] font-bold text-[#3B281A]">{slip.expected_date || '—'} {slip.expected_time || ''}</td>
                          <td className="bg-[#F8F4EC] text-[#6e5543] font-semibold p-1.5 border border-[#E6DDD1]">Mục đích</td>
                          <td className="p-1.5 border border-[#E6DDD1]">{slip.purpose || '—'}</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>

                  <div>
                    <div className="text-[10px] font-bold uppercase tracking-wider text-[#3B281A] mb-1.5">
                      Chi tiết hàng hóa ({items.length} mã · Tổng {totals.req} SP / {totals.cartons} Kiện-Thùng)
                    </div>
                    <table className="w-full border-collapse text-[11px]">
                      <thead>
                        <tr className="bg-[#3B281A] text-[#F8F4EC]">
                          <th className="p-1.5 border border-[#3B281A] text-center">STT</th>
                          <th className="p-1.5 border border-[#3B281A] text-left">Barcode</th>
                          <th className="p-1.5 border border-[#3B281A] text-left">Tên sản phẩm</th>
                          <th className="p-1.5 border border-[#3B281A] text-center">SL Cloud</th>
                          <th className="p-1.5 border border-[#3B281A] text-center">Kho (Kiện/Thùng)</th>
                          {includeActual && <th className="p-1.5 border border-[#3B281A] text-center">Thực tế</th>}
                          <th className="p-1.5 border border-[#3B281A] text-left">Ghi chú dòng</th>
                        </tr>
                      </thead>
                      <tbody>
                        {items.map((it: any, idx: number) => {
                          const q = Number(it.qty) || 0;
                          const bpu = Math.max(1, Number(it.boxes_per_unit) || 1);
                          const upb = Math.max(1, Number(it.units_per_box) || 1);
                          const reqC = Number(it.wh_cartons_req) || (bpu > 1 ? q * bpu : upb > 1 ? Number((q / upb).toFixed(2)) : q);
                          return (
                            <tr key={it.id || idx} className={idx % 2 === 1 ? 'bg-[#FAF7F2]' : 'bg-white'}>
                              <td className="p-1.5 border border-[#E6DDD1] text-center text-[#6e5543]">{idx + 1}</td>
                              <td className="p-1.5 border border-[#E6DDD1] font-mono text-[10px]">{it.barcode}</td>
                              <td className="p-1.5 border border-[#E6DDD1] font-semibold text-[#3B281A]">{pName(it.barcode, it.product_name)}</td>
                              <td className="p-1.5 border border-[#E6DDD1] text-center font-bold text-[#3B281A]">{q} {it.unit}</td>
                              <td className="p-1.5 border border-[#E6DDD1] text-center font-semibold" style={{ color: semHex }}>
                                {reqC} {bpu > 1 ? 'Kiện' : 'Thùng'}
                                <span className="font-normal text-[#6e5543] text-[10px]">
                                  {upb > 1 ? ` (${upb} pcs/thùng)` : bpu > 1 ? ` (${bpu} kiện/bộ)` : ''}
                                </span>
                              </td>
                              {includeActual && (
                                <td className="p-1.5 border border-[#E6DDD1] text-center font-bold text-[#234E36]">
                                  {it.actual_qty ?? '—'}
                                </td>
                              )}
                              <td className="p-1.5 border border-[#E6DDD1] text-[10px] text-[#6e5543]">{it.note || ''}</td>
                            </tr>
                          );
                        })}
                        <tr className="bg-[#F8F4EC] font-bold text-[#3B281A]">
                          <td colSpan={3} className="p-1.5 border border-[#D6BCA5] text-right">TỔNG CỘNG / TOTAL</td>
                          <td className="p-1.5 border border-[#D6BCA5] text-center">{totals.req}</td>
                          <td className="p-1.5 border border-[#D6BCA5] text-center" style={{ color: semHex }}>{totals.cartons}</td>
                          {includeActual && <td className="p-1.5 border border-[#D6BCA5] text-center text-[#234E36]">{totals.act}</td>}
                          <td className="p-1.5 border border-[#D6BCA5] text-[#6e5543] font-normal">{items.length} mã</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>

                  <div className="pt-2.5 border-t border-[#E6DDD1] text-[10px] text-[#6e5543] leading-relaxed">
                    <strong>CÔNG TY TNHH KOHNAN VIỆT NAM — Thương hiệu benom</strong><br/>
                    Tầng 3, 35–45 Lê Thánh Tôn, P. Sài Gòn, TP.HCM | Hotline/Zalo: (+84) 964 052 051 | Email: service.benom@kohnanvn.com
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Modal Footer */}
        <div className="px-5 py-3 bg-[#F8F4EC] border-t border-[#E6DDD1] flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={copyPreviewHtml}
              className="px-3 py-1.5 rounded-lg border border-[#D6BCA5] bg-white text-[#3B281A] font-semibold hover:bg-[#FAF7F2] inline-flex items-center gap-1.5 cursor-pointer"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-[#234E36]" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? t('Đã copy HTML!', 'Copied HTML!') : t('Copy HTML dán Gmail', 'Copy HTML')}
            </button>
            {slip && (
              <button
                type="button"
                onClick={() => onPrint({ type: 'SLIP', data: slip })}
                className="px-3 py-1.5 rounded-lg border border-[#D6BCA5] bg-white text-[#3B281A] font-semibold hover:bg-[#FAF7F2] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" /> {t('Xuất PDF đính kèm', 'Print / Save PDF')}
              </button>
            )}
            <button
              type="button"
              onClick={openMailto}
              className="px-3 py-1.5 rounded-lg border border-[#D6BCA5] bg-white text-[#224B85] font-semibold hover:bg-[#FAF7F2] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <ExternalLink className="w-3.5 h-3.5" /> {t('Mở App Mail', 'Open Mail App')}
            </button>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" onClick={onClose} className="px-4 py-2 rounded-lg border border-[#D6BCA5] cursor-pointer">
              {t('Đóng', 'Close')}
            </button>
            <button
              type="submit"
              disabled={sending || loading}
              className="px-5 py-2 rounded-lg bg-[#3B281A] hover:bg-[#563C28] text-[#F8F4EC] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <Send className="w-3.5 h-3.5" />
              {sending ? t('Đang gửi...', 'Sending...') : t('Gửi Email ngay', 'Send Email Now')}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
