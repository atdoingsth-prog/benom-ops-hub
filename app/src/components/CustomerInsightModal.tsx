import React, { useMemo, useState } from 'react';
import {
  ClipboardCheck, Compass, Frown, Meh, Printer,
  Save, Smile, Sparkles, Star, Tag, ThumbsUp, User, X
} from 'lucide-react';
import { apiSend, fmtVnd } from '../api';
import { useI18n } from '../i18n';
import {
  AGE_GROUP_OPTIONS,
  BUDGET_OPTIONS,
  CHANNEL_OPTIONS,
  COMPETITOR_OPTIONS,
  DRIVER_OPTIONS,
  FREQUENCY_OPTIONS,
  FRICTION_TAGS,
  GENDER_OPTIONS,
  HOUSING_OPTIONS,
  NATIONALITY_OPTIONS,
  OUTCOME_META,
  POST_PURCHASE_QUESTIONS,
  SEGMENT_OPTIONS,
  STYLE_OPTIONS,
} from '../constants/customerInsight';

interface Props {
  record: any;
  canEdit: boolean;
  onClose: () => void;
  onSaved: (saved: any) => void;
  onToast: (msg: string, tone?: 'ok' | 'err') => void;
}

export default function CustomerInsightModal({ record, canEdit, onClose, onSaved, onToast }: Props) {
  const { lang, t, pSummary } = useI18n();
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    invoice_no: String(record.invoice_no || ''),
    journey_date: String(record.journey_date || ''),
    w_who: String(record.w_who || '• 9005 Partner\n• Sales Team\n• Internal Team'),
    w_what: String(record.w_what || '• Tạo phiếu xuất kho\n• Điều phối giao hàng\n• Giao, lắp đặt & nghiệm thu'),
    w_where: String(record.w_where || record.order_address || ''),
    w_why: String(record.w_why || ''),
    w_how: String(record.w_how || ''),
    ci_demographics: String(record.ci_demographics || ''),
    ci_occupation: String(record.ci_occupation || ''),
    ci_buying_behavior: String(record.ci_buying_behavior || ''),
    ci_space_function: String(record.ci_space_function || ''),
    ci_product_review: String(record.ci_product_review || ''),
    journey_outcome: String(record.journey_outcome || (record.has_content ? 'smooth' : 'smooth')),
    friction_tags: Array.isArray(record.friction_tags) ? record.friction_tags : [],
    acquisition_channel: String(record.acquisition_channel || 'Chưa rõ'),
    housing_type: String(record.housing_type || 'Chưa rõ'),
    customer_segment: String(record.customer_segment || 'Chưa rõ'),
    decision_driver: String(record.decision_driver || 'Chưa rõ'),
    customer_gender: String(record.customer_gender || 'Chưa rõ'),
    customer_age_group: String(record.customer_age_group || 'Chưa rõ'),
    customer_nationality: String(record.customer_nationality || 'Chưa rõ'),
    purchase_frequency: String(record.purchase_frequency || 'Chưa rõ'),
    budget_tier: String(record.budget_tier || 'Chưa rõ'),
    interior_style: String(record.interior_style || 'Chưa rõ'),
    competitor_considered: String(record.competitor_considered || 'Chưa rõ'),
    post_purchase_feedback: (record.post_purchase_feedback && typeof record.post_purchase_feedback === 'object')
      ? { ...record.post_purchase_feedback }
      : ({} as Record<string, string>),
    sentiment_score: Number(record.sentiment_score || 5) || 5,
    upsell_potential: String(record.upsell_potential || 'Normal'),
    sales_followup_status: String(record.sales_followup_status || 'none'),
    sales_followup_note: String(record.sales_followup_note || ''),
  });

  const setFeedbackVal = (key: string, val: string) => {
    if (!canEdit) return;
    setForm(prev => {
      const next = { ...(prev.post_purchase_feedback || {}) };
      if (next[key] === val) delete next[key];
      else next[key] = val;
      return { ...prev, post_purchase_feedback: next };
    });
  };

  const teamScoreStats = useMemo(() => {
    const fb = form.post_purchase_feedback || {};
    const calc = (team: 'product' | 'sales' | 'marketing') => {
      const qs = POST_PURCHASE_QUESTIONS.filter(q => q.team === team);
      let answered = 0;
      let sat = 0;
      for (const q of qs) {
        if (fb[q.key]) {
          answered += 1;
          if (fb[q.key] === 'satisfied') sat += 1;
        }
      }
      return { answered, total: qs.length, pct: answered > 0 ? Math.round((sat / answered) * 100) : null };
    };
    return { product: calc('product'), sales: calc('sales'), marketing: calc('marketing') };
  }, [form.post_purchase_feedback]);

  const handlePrintSurveyCard = () => {
    const win = window.open('', '_blank', 'width=760,height=900');
    if (!win) return;
    const esc = (s: string) => String(s || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] || c));
    const fb = form.post_purchase_feedback || {};
    const mark = (k: string, v: string) => fb[k] === v ? '☑' : '☐';
    const sections = [
      { id: 'product', title: lang === 'en' ? 'A. PRODUCT TEAM (Quality & Design)' : 'A. SẢN PHẨM (Product Team)' },
      { id: 'sales', title: lang === 'en' ? 'B. SALES TEAM (Consulting & Care)' : 'B. TƯ VẤN & CHĂM SÓC (Sales Team)' },
      { id: 'marketing', title: lang === 'en' ? 'C. STORE & DELIVERY EXPERIENCE (Marketing & Ops)' : 'C. TRẢI NGHIỆM CỬA HÀNG & GIAO LẮP (Marketing & Ops)' },
    ];
    const rowsHtml = sections.map(sec => {
      const qs = POST_PURCHASE_QUESTIONS.filter(q => q.team === sec.id);
      return `
        <tr style="background:#F8F4EC"><td colspan="4" style="font-weight:700;padding:7px 10px;color:#3B281A;font-size:12px;">${esc(sec.title)}</td></tr>
        ${qs.map((q, idx) => `
          <tr>
            <td style="padding:7px 10px;border-bottom:1px solid #E6DDD1;">
              <div style="font-weight:600;font-size:12px;color:#3B281A;">${idx + 1}. ${esc(lang === 'en' ? q.labelEn : q.labelVi)}</div>
              <div style="font-size:10px;color:#6e5543;">${esc(lang === 'en' ? q.hintEn : q.hintVi)}</div>
            </td>
            <td style="text-align:center;border-bottom:1px solid #E6DDD1;font-size:13px;">${mark(q.key, 'satisfied')} ${lang === 'en' ? 'Satisfied' : 'Hài lòng'}</td>
            <td style="text-align:center;border-bottom:1px solid #E6DDD1;font-size:13px;">${mark(q.key, 'neutral')} ${lang === 'en' ? 'Neutral' : 'Bình thường'}</td>
            <td style="text-align:center;border-bottom:1px solid #E6DDD1;font-size:13px;">${mark(q.key, 'unsatisfied')} ${lang === 'en' ? 'Unsatisfied' : 'Chưa hài lòng'}</td>
          </tr>
        `).join('')}
      `;
    }).join('');

    win.document.write(`<!doctype html><html><head><meta charset="utf-8"/><title>benom — Quick Feedback Card ${esc(form.invoice_no)}</title>
      <style>body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;padding:24px;color:#3B281A;max-width:720px;margin:0 auto;} table{width:100%;border-collapse:collapse;border:1px solid #D6BCA5;} th{background:#3B281A;color:#F8F4EC;padding:8px;font-size:11px;text-align:center;} @media print{.no-print{display:none;}}</style>
    </head><body>
      <div style="display:flex;justify-content:space-between;align-items:center;border-bottom:2px solid #3B281A;padding-bottom:10px;margin-bottom:14px;">
        <div>
          <div style="font-size:18px;font-weight:800;letter-spacing:0.5px;">benom — ${lang === 'en' ? '30-SECOND CUSTOMER FEEDBACK' : 'PHIẾU ĐÁNH GIÁ NHANH 30 GIÂY'}</div>
          <div style="font-size:11px;color:#6e5543;margin-top:2px;">${lang === 'en' ? 'Invoice:' : 'Hóa đơn:'} <b>${esc(form.invoice_no)}</b> • ${lang === 'en' ? 'Customer:' : 'Khách hàng:'} <b>${esc(record.customer_name || '—')}</b> • ${esc(form.journey_date || '')}</div>
        </div>
        <button class="no-print" onclick="window.print()" style="padding:6px 14px;background:#234E36;color:#fff;border:0;border-radius:6px;cursor:pointer;font-weight:600;">Print / PDF</button>
      </div>
      <table>
        <thead><tr><th style="text-align:left;padding-left:10px;">${lang === 'en' ? 'Criteria (Please tick 1 box per row)' : 'Tiêu chí đánh giá (Quý khách vui lòng tick ✓ 1 ô mỗi dòng)'}</th><th style="width:105px;">😊</th><th style="width:110px;">😐</th><th style="width:115px;">😞</th></tr></thead>
        <tbody>${rowsHtml}</tbody>
      </table>
      <div style="margin-top:14px;padding:10px 12px;border:1px solid #D6BCA5;border-radius:8px;background:#FAF7F2;font-size:12px;">
        <b>${lang === 'en' ? 'Would you recommend benom to friends/family?' : 'Quý khách có sẵn sàng giới thiệu benom cho bạn bè / người thân?'}</b>
        <div style="margin-top:6px;display:flex;gap:20px;">
          <span>${mark('willing_to_recommend', 'yes')} ${lang === 'en' ? 'Yes, definitely' : 'Có, chắc chắn'}</span>
          <span>${mark('willing_to_recommend', 'maybe')} ${lang === 'en' ? 'Maybe' : 'Cân nhắc'}</span>
          <span>${mark('willing_to_recommend', 'no')} ${lang === 'en' ? 'Not yet' : 'Chưa sẵn sàng'}</span>
        </div>
      </div>
      <div style="margin-top:12px;font-size:12px;">
        <b>${lang === 'en' ? 'Quick suggestion for benom (optional):' : 'Góp ý nhanh giúp benom phục vụ tốt hơn (không bắt buộc):'}</b>
        <div style="margin-top:6px;min-height:42px;border:1px dashed #D6BCA5;border-radius:6px;padding:8px;">${esc(fb.quick_note || '')}</div>
      </div>
    </body></html>`);
    win.document.close();
  };

  const toggleTag = (code: string) => {
    if (!canEdit) return;
    setForm(prev => {
      const has = prev.friction_tags.includes(code);
      const nextTags = has ? prev.friction_tags.filter((c: string) => c !== code) : [...prev.friction_tags, code];
      let nextOutcome = prev.journey_outcome;
      if (nextTags.length > 0 && (nextOutcome === 'smooth' || nextOutcome === 'pending')) {
        nextOutcome = 'minor_friction';
      }
      return { ...prev, friction_tags: nextTags, journey_outcome: nextOutcome };
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.invoice_no.trim()) {
      onToast(t('Thiếu số hóa đơn.', 'Missing invoice number.'), 'err');
      return;
    }
    setSaving(true);
    try {
      const res = await apiSend(`/api/sales/insights/${encodeURIComponent(form.invoice_no)}`, 'PUT', form);
      onToast(t(`Đã lưu Customer Insight đơn ${form.invoice_no}!`, `Saved Customer Insight for ${form.invoice_no}!`));
      onSaved(res.insight);
      onClose();
    } catch (err: any) {
      onToast(err.message, 'err');
    } finally {
      setSaving(false);
    }
  };

  const outMeta = OUTCOME_META[form.journey_outcome] || OUTCOME_META.smooth;

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-2 sm:p-4 overflow-y-auto">
      <form
        onSubmit={handleSave}
        className="bg-white rounded-2xl shadow-2xl w-full max-w-5xl max-h-[94vh] flex flex-col overflow-hidden border border-[#E6DDD1]"
      >
        {/* Header */}
        <div className="px-5 py-3.5 bg-[#3B281A] text-[#F8F4EC] flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Sparkles className="w-4 h-4 text-[#D6BCA5] shrink-0" />
              <span className="font-mono font-bold text-sm">{form.invoice_no}</span>
              {record.customer_name && <span className="text-sm font-semibold">— {record.customer_name}</span>}
              <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${outMeta.cls}`}>
                {lang === 'en' ? outMeta.labelEn : outMeta.labelVi}
              </span>
            </div>
            <div className="text-[11px] text-[#D6BCA5] truncate mt-0.5">
              {form.journey_date ? `${t('Ngày giao:', 'Delivered:')} ${form.journey_date} • ` : ''}
              {record.gross_sales_vnd > 0 ? `${fmtVnd(record.gross_sales_vnd)} • ` : ''}
              {record.items_summary ? pSummary(record.items_summary) : t('Chưa có tóm tắt SP POS', 'No POS item summary')}
            </div>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg hover:bg-white/15 cursor-pointer shrink-0">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-5 text-xs">
          {/* Quick Structured Classification Strip (Post-Journey Tags) */}
          <div className="p-4 rounded-xl bg-[#FAF7F2] border border-[#E6DDD1] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E6DDD1] pb-2">
              <div className="font-bold text-sm text-[#3B281A] flex items-center gap-1.5">
                <Tag className="w-4 h-4 text-[#224B85]" />
                {t('1. Phân loại nhanh sau hành trình (Chuẩn hóa dữ liệu)', '1. Post-Journey Structured Classification')}
              </div>
              <div className="flex items-center gap-1">
                {[1, 2, 3, 4, 5].map(st => (
                  <button
                    key={st}
                    type="button"
                    disabled={!canEdit}
                    onClick={() => setForm(p => ({ ...p, sentiment_score: st }))}
                    className="p-0.5 cursor-pointer"
                    title={`${st}/5`}
                  >
                    <Star className={`w-4 h-4 ${st <= form.sentiment_score ? 'fill-amber-500 text-amber-500' : 'text-stone-300'}`} />
                  </button>
                ))}
                <span className="ml-1 font-bold text-[#3B281A]">{form.sentiment_score}/5</span>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
              <div>
                <label className="text-[11px] font-semibold text-[#6e5543]">{t('Trạng thái hành trình', 'Journey Outcome')}</label>
                <select
                  disabled={!canEdit}
                  value={form.journey_outcome}
                  onChange={e => setForm(p => ({ ...p, journey_outcome: e.target.value }))}
                  className="w-full mt-1 px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white"
                >
                  <option value="smooth">{t('Suôn sẻ', 'Smooth')}</option>
                  <option value="minor_friction">{t('Có trở ngại nhẹ', 'Minor Friction')}</option>
                  <option value="incident">{t('Phát sinh sự cố', 'Incident')}</option>
                  <option value="pending">{t('Chờ bổ sung', 'Pending')}</option>
                </select>
              </div>
              <div>
                <label className="text-[11px] font-semibold text-[#6e5543]" title={t('Đồng bộ 2 chiều với Toàn bộ Đơn Transaction (Online / Offline)', '2-way synced with All Transaction Orders (Online / Offline)')}>
                  {t('Kênh mua hàng (Đồng bộ Online/Offline)', 'Acquisition Channel (Synced)')}
                </label>
                <select
                  disabled={!canEdit}
                  value={form.acquisition_channel}
                  onChange={e => setForm(p => ({ ...p, acquisition_channel: e.target.value }))}
                  className="w-full mt-1 px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white"
                >
                  {CHANNEL_OPTIONS.map(o => <option key={o.value} value={o.value}>{lang === 'en' ? o.labelEn : o.labelVi}</option>)}
                  {form.acquisition_channel && !CHANNEL_OPTIONS.some(o => o.value === form.acquisition_channel) && (
                    <option value={form.acquisition_channel}>{form.acquisition_channel}</option>
                  )}
                </select>
              </div>
              <div>
                <label className="text-[11px] font-semibold text-[#6e5543]">{t('Loại không gian sống', 'Housing / Space')}</label>
                <select
                  disabled={!canEdit}
                  value={form.housing_type}
                  onChange={e => setForm(p => ({ ...p, housing_type: e.target.value }))}
                  className="w-full mt-1 px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white"
                >
                  {HOUSING_OPTIONS.map(o => <option key={o.value} value={o.value}>{lang === 'en' ? o.labelEn : o.labelVi}</option>)}
                </select>
              </div>
              <div>
                <label className="text-[11px] font-semibold text-[#6e5543]">{t('Phân khúc KH', 'Segment')}</label>
                <select
                  disabled={!canEdit}
                  value={form.customer_segment}
                  onChange={e => setForm(p => ({ ...p, customer_segment: e.target.value }))}
                  className="w-full mt-1 px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white"
                >
                  {SEGMENT_OPTIONS.map(o => <option key={o.value} value={o.value}>{lang === 'en' ? o.labelEn : o.labelVi}</option>)}
                </select>
              </div>
              <div>
                <label className="text-[11px] font-semibold text-[#6e5543]">{t('Động lực chốt đơn', 'Decision Driver')}</label>
                <select
                  disabled={!canEdit}
                  value={form.decision_driver}
                  onChange={e => setForm(p => ({ ...p, decision_driver: e.target.value }))}
                  className="w-full mt-1 px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white"
                >
                  {DRIVER_OPTIONS.map(o => <option key={o.value} value={o.value}>{lang === 'en' ? o.labelEn : o.labelVi}</option>)}
                </select>
              </div>
            </div>

            {/* Friction Tag Chips */}
            <div>
              <div className="text-[11px] font-semibold text-[#6e5543] mb-1.5">
                {t('Tag trở ngại vận hành (Tick nhanh nếu gặp phải):', 'Operational Friction Tags (Click to toggle):')}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {FRICTION_TAGS.map(ft => {
                  const active = form.friction_tags.includes(ft.code);
                  return (
                    <button
                      key={ft.code}
                      type="button"
                      disabled={!canEdit}
                      onClick={() => toggleTag(ft.code)}
                      className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#9A2B26] text-white border-[#9A2B26]'
                          : 'bg-white text-[#3B281A] border-[#D6BCA5] hover:bg-[#F8F4EC]'
                      }`}
                    >
                      {active ? '✓ ' : '+ '}{lang === 'en' ? ft.labelEn : ft.labelVi}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Upsell & Sales Follow-up */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2 border-t border-[#E6DDD1]">
              <div>
                <label className="text-[11px] font-semibold text-[#6e5543]">{t('Tiềm năng Upsell / Repeat', 'Upsell Potential')}</label>
                <select
                  disabled={!canEdit}
                  value={form.upsell_potential}
                  onChange={e => setForm(p => ({ ...p, upsell_potential: e.target.value }))}
                  className="w-full mt-1 px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white"
                >
                  <option value="High">{t('High (Rất cao / KH trung thành / B2B)', 'High (Repeat / B2B)')}</option>
                  <option value="Medium">{t('Medium (Nhà mới / Có nhu cầu tiếp)', 'Medium (New Home)')}</option>
                  <option value="Normal">{t('Normal (Tiêu chuẩn)', 'Normal')}</option>
                </select>
              </div>
              <div>
                <label className="text-[11px] font-semibold text-[#6e5543]">{t('Trạng thái Sales Follow-up', 'Sales Follow-up Status')}</label>
                <select
                  disabled={!canEdit}
                  value={form.sales_followup_status}
                  onChange={e => setForm(p => ({ ...p, sales_followup_status: e.target.value }))}
                  className="w-full mt-1 px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white"
                >
                  <option value="none">{t('Không cần follow-up thêm', 'No Follow-up Needed')}</option>
                  <option value="pending">{t('Cần Sales liên hệ / bổ sung', 'Pending Sales Follow-up')}</option>
                  <option value="done">{t('Sales đã follow-up xong', 'Follow-up Completed')}</option>
                </select>
              </div>
              <div>
                <label className="text-[11px] font-semibold text-[#6e5543]">{t('Ghi chú hành động Sales', 'Sales Follow-up Note')}</label>
                <input
                  disabled={!canEdit}
                  value={form.sales_followup_note}
                  onChange={e => setForm(p => ({ ...p, sales_followup_note: e.target.value }))}
                  placeholder={t('VD: Gửi HD lắp đặt / Hẹn khoan tường / Hỏi feedback...', 'Next action for Sales...')}
                  className="w-full mt-1 px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white"
                />
              </div>
            </div>
          </div>

          {/* 5W + 1H Operational Journey & 5 Customer Insight Pillars */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Left: 5W+1H */}
            <div className="p-4 rounded-xl bg-[#F8F4EC] border border-[#E6DDD1] space-y-3">
              <h3 className="font-bold text-sm text-[#3B281A] flex items-center gap-1.5 border-b border-[#D6BCA5] pb-2">
                <Compass className="w-4 h-4 text-[#9A2B26]" />
                2. {t('Hành trình Giao lắp 5W+1H', '5W+1H Operational Journey')}
              </h3>
              <div>
                <label className="text-[11px] font-semibold text-[#6e5543]">{t('1. Who (Các bên tham gia)', '1. Who (Stakeholders)')}</label>
                <textarea rows={2} disabled={!canEdit} value={form.w_who} onChange={e => setForm(p => ({ ...p, w_who: e.target.value }))} className="w-full mt-1 px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white" />
              </div>
              <div>
                <label className="text-[11px] font-semibold text-[#6e5543]">{t('2. What (Quy trình thực hiện)', '2. What (Process Steps)')}</label>
                <textarea rows={2} disabled={!canEdit} value={form.w_what} onChange={e => setForm(p => ({ ...p, w_what: e.target.value }))} className="w-full mt-1 px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white" />
              </div>
              <div>
                <label className="text-[11px] font-semibold text-[#6e5543]">{t('3. Where (Các điểm chạm & Địa chỉ)', '3. Where (Touchpoints & Address)')}</label>
                <textarea rows={2} disabled={!canEdit} value={form.w_where} onChange={e => setForm(p => ({ ...p, w_where: e.target.value }))} className="w-full mt-1 px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white" />
              </div>
              <div>
                <label className="text-[11px] font-semibold text-[#6e5543]">{t('4. Why (Vấn đề phát sinh, Tâm lý KH & Bài học)', '4. Why (Issues, Sentiment & Lessons)')}</label>
                <textarea rows={3} disabled={!canEdit} value={form.w_why} onChange={e => setForm(p => ({ ...p, w_why: e.target.value }))} placeholder={t('Mô tả vấn đề phát sinh (nếu có), phản ứng tâm lý khách & kết quả xử lý...', 'Issues, customer attitude, resolution...')} className="w-full mt-1 px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white" />
              </div>
              <div>
                <label className="text-[11px] font-semibold text-[#6e5543]">{t('5. How (Giải pháp tối ưu / Next Steps)', '5. How (Operational Improvements)')}</label>
                <textarea rows={3} disabled={!canEdit} value={form.w_how} onChange={e => setForm(p => ({ ...p, w_how: e.target.value }))} placeholder={t('Đề xuất cải tiến vận hành cho các đơn tương tự...', 'Improvement actions for future deliveries...')} className="w-full mt-1 px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white" />
              </div>
            </div>

            {/* Right: 5 Customer Insight Pillars + Structured Demographics & BA/MKT Fields */}
            <div className="p-4 rounded-xl bg-white border border-[#E6DDD1] space-y-3">
              <h3 className="font-bold text-sm text-[#224B85] flex items-center gap-1.5 border-b border-[#E6DDD1] pb-2">
                <User className="w-4 h-4 text-[#224B85]" />
                3. {t('Chân dung Khách hàng (Customer Insight)', '5 Customer Insight Pillars')}
              </h3>

              {/* Structured Demographics & BA/Marketing Profiling Grid */}
              <div className="p-3 rounded-lg bg-[#FAF7F2] border border-[#E6DDD1] space-y-2">
                <div className="text-[10px] font-bold uppercase tracking-wider text-[#224B85]">
                  {t('Hồ sơ Nhân khẩu học & Marketing (BA Recommended)', 'Demographics & Marketing Profile (BA Recommended)')}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div>
                    <label className="text-[10px] font-semibold text-[#6e5543]">{t('Giới tính', 'Gender')}</label>
                    <select
                      disabled={!canEdit}
                      value={form.customer_gender}
                      onChange={e => setForm(p => ({ ...p, customer_gender: e.target.value }))}
                      className="w-full mt-0.5 px-2 py-1.5 rounded-lg border border-[#D6BCA5] bg-white text-xs"
                    >
                      {GENDER_OPTIONS.map(o => <option key={o.value} value={o.value}>{lang === 'en' ? o.labelEn : o.labelVi}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="text-[10px] font-semibold text-[#6e5543]">{t('Độ tuổi', 'Age Group')}</label>
                    <select
                      disabled={!canEdit}
                      value={form.customer_age_group}
                      onChange={e => setForm(p => ({ ...p, customer_age_group: e.target.value }))}
                      className="w-full mt-0.5 px-2 py-1.5 rounded-lg border border-[#D6BCA5] bg-white text-xs"
                    >
                      {AGE_GROUP_OPTIONS.map(o => <option key={o.value} value={o.value}>{lang === 'en' ? o.labelEn : o.labelVi}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="text-[10px] font-semibold text-[#6e5543]">{t('Quốc tịch / Ngôn ngữ', 'Nationality / Language')}</label>
                    <select
                      disabled={!canEdit}
                      value={form.customer_nationality}
                      onChange={e => setForm(p => ({ ...p, customer_nationality: e.target.value }))}
                      className="w-full mt-0.5 px-2 py-1.5 rounded-lg border border-[#D6BCA5] bg-white text-xs"
                    >
                      {NATIONALITY_OPTIONS.map(o => <option key={o.value} value={o.value}>{lang === 'en' ? o.labelEn : o.labelVi}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="text-[10px] font-semibold text-[#6e5543]">{t('Tần suất mua hàng', 'Purchase Frequency')}</label>
                    <select
                      disabled={!canEdit}
                      value={form.purchase_frequency}
                      onChange={e => setForm(p => ({ ...p, purchase_frequency: e.target.value }))}
                      className="w-full mt-0.5 px-2 py-1.5 rounded-lg border border-[#D6BCA5] bg-white text-xs"
                    >
                      {FREQUENCY_OPTIONS.map(o => <option key={o.value} value={o.value}>{lang === 'en' ? o.labelEn : o.labelVi}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="text-[10px] font-semibold text-[#6e5543]">{t('Phân khúc ngân sách', 'Budget Tier')}</label>
                    <select
                      disabled={!canEdit}
                      value={form.budget_tier}
                      onChange={e => setForm(p => ({ ...p, budget_tier: e.target.value }))}
                      className="w-full mt-0.5 px-2 py-1.5 rounded-lg border border-[#D6BCA5] bg-white text-xs"
                    >
                      {BUDGET_OPTIONS.map(o => <option key={o.value} value={o.value}>{lang === 'en' ? o.labelEn : o.labelVi}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="text-[10px] font-semibold text-[#6e5543]">{t('Phong cách nội thất', 'Interior Style')}</label>
                    <select
                      disabled={!canEdit}
                      value={form.interior_style}
                      onChange={e => setForm(p => ({ ...p, interior_style: e.target.value }))}
                      className="w-full mt-0.5 px-2 py-1.5 rounded-lg border border-[#D6BCA5] bg-white text-xs"
                    >
                      {STYLE_OPTIONS.map(o => <option key={o.value} value={o.value}>{lang === 'en' ? o.labelEn : o.labelVi}</option>)}
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="text-[10px] font-semibold text-[#6e5543]">{t('Thương hiệu đối thủ khách đã cân nhắc', 'Competitor Considered')}</label>
                    <select
                      disabled={!canEdit}
                      value={form.competitor_considered}
                      onChange={e => setForm(p => ({ ...p, competitor_considered: e.target.value }))}
                      className="w-full mt-0.5 px-2 py-1.5 rounded-lg border border-[#D6BCA5] bg-white text-xs"
                    >
                      {COMPETITOR_OPTIONS.map(o => <option key={o.value} value={o.value}>{lang === 'en' ? o.labelEn : o.labelVi}</option>)}
                    </select>
                  </div>
                </div>
              </div>

              <div>
                <label className="text-[11px] font-semibold text-[#6e5543]">{t('Nhân khẩu học & Gia đình (Ghi chú chi tiết)', 'Demographics & Family (Notes)')}</label>
                <textarea rows={2} disabled={!canEdit} value={form.ci_demographics} onChange={e => setForm(p => ({ ...p, ci_demographics: e.target.value }))} placeholder={t('VD: Chung cư 2PN / Nhà phố, gia đình trẻ hoặc độc thân, quốc tịch...', 'Housing, family size, age group...')} className="w-full mt-1 px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white" />
              </div>
              <div>
                <label className="text-[11px] font-semibold text-[#6e5543]">{t('Công việc & Ngành nghề', 'Occupation & Industry')}</label>
                <textarea rows={2} disabled={!canEdit} value={form.ci_occupation} onChange={e => setForm(p => ({ ...p, ci_occupation: e.target.value }))} placeholder={t('VD: Thiết kế đồ họa, KOL, Airbnb Host, IT, Doanh nghiệp Nhật...', 'Job title, business type...')} className="w-full mt-1 px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white" />
              </div>
              <div>
                <label className="text-[11px] font-semibold text-[#6e5543]">{t('Hành vi mua sắm & Nguồn biết tới benom', 'Buying Behavior & Attribution')}</label>
                <textarea rows={2} disabled={!canEdit} value={form.ci_buying_behavior} onChange={e => setForm(p => ({ ...p, ci_buying_behavior: e.target.value }))} placeholder={t('VD: So sánh Nitori/Muji, qua Instagram hay người quen giới thiệu, săn sale...', 'Comparison, channel, buying triggers...')} className="w-full mt-1 px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white" />
              </div>
              <div>
                <label className="text-[11px] font-semibold text-[#6e5543]">{t('Trải nghiệm Không gian & Công năng bài trí', 'Space & Functional Experience')}</label>
                <textarea rows={2} disabled={!canEdit} value={form.ci_space_function} onChange={e => setForm(p => ({ ...p, ci_space_function: e.target.value }))} placeholder={t('VD: Phối hợp tone gỗ nâu với tường trắng, phòng nhỏ cần bàn có kệ...', 'Space layout, color harmony, fit...')} className="w-full mt-1 px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white" />
              </div>
              <div>
                <label className="text-[11px] font-semibold text-[#6e5543]">{t('Đánh giá về Sản phẩm (Chất liệu, màu sắc, đóng gói)', 'Product Review')}</label>
                <textarea rows={2} disabled={!canEdit} value={form.ci_product_review} onChange={e => setForm(p => ({ ...p, ci_product_review: e.target.value }))} placeholder={t('VD: Khen gỗ chắc chắn, màu đẹp hoặc góp ý chi tiết kỹ thuật...', 'Product likes/dislikes...')} className="w-full mt-1 px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white" />
              </div>
            </div>
          </div>

          {/* Section 4: Post-Purchase Quick Feedback Checklist (Tick Hài lòng / Không hài lòng) */}
          <div className="p-4 rounded-xl bg-[#FAF7F2] border border-[#D6BCA5] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E6DDD1] pb-2.5">
              <div>
                <h3 className="font-bold text-sm text-[#3B281A] flex items-center gap-1.5">
                  <ClipboardCheck className="w-4 h-4 text-[#234E36]" />
                  4. {t('Bảng Đánh Giá Nhanh Sau Mua Hàng (Tick 30 Giây — Product / Sales / Marketing)', '4. Post-Purchase 30s Quick Feedback Checklist (Product / Sales / Marketing)')}
                </h3>
                <p className="text-[11px] text-[#6e5543] mt-0.5">
                  {t('Thiết kế đơn giản để khách hàng tick nhanh 1 chạm sau mua/nhận hàng — dữ liệu tự động tổng hợp điểm hài lòng cho 3 bộ phận.', 'Simple 1-tap checklist for customers post-purchase — auto-aggregates team satisfaction scores.')}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-[#234E36] border border-emerald-200">
                  Product: {teamScoreStats.product.pct !== null ? `${teamScoreStats.product.pct}%` : '—'}
                </span>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-50 text-[#224B85] border border-blue-200">
                  Sales: {teamScoreStats.sales.pct !== null ? `${teamScoreStats.sales.pct}%` : '—'}
                </span>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-900 border border-amber-200">
                  MKT & Ops: {teamScoreStats.marketing.pct !== null ? `${teamScoreStats.marketing.pct}%` : '—'}
                </span>
                <button
                  type="button"
                  onClick={handlePrintSurveyCard}
                  className="px-2.5 py-1 rounded-lg bg-white border border-[#D6BCA5] text-[#3B281A] hover:bg-[#F8F4EC] text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" /> {t('In Phiếu 30s (A5)', 'Print 30s Card')}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
              {(
                [
                  { id: 'product', titleVi: 'Product Team (Sản phẩm)', titleEn: 'Product Team', cls: 'border-emerald-200 bg-emerald-50/40 text-[#234E36]' },
                  { id: 'sales', titleVi: 'Sales Team (Tư vấn & CSKH)', titleEn: 'Sales Team', cls: 'border-blue-200 bg-blue-50/40 text-[#224B85]' },
                  { id: 'marketing', titleVi: 'Marketing & Ops (Trải nghiệm)', titleEn: 'Marketing & Ops', cls: 'border-amber-200 bg-amber-50/40 text-amber-900' },
                ] as const
              ).map(grp => (
                <div key={grp.id} className="bg-white rounded-xl border border-[#E6DDD1] overflow-hidden flex flex-col">
                  <div className={`px-3 py-2 text-[11px] font-bold border-b ${grp.cls}`}>
                    {lang === 'en' ? grp.titleEn : grp.titleVi}
                  </div>
                  <div className="divide-y divide-[#F0E9DF] flex-1">
                    {POST_PURCHASE_QUESTIONS.filter(q => q.team === grp.id).map(q => {
                      const val = form.post_purchase_feedback?.[q.key] || '';
                      return (
                        <div key={q.key} className="p-2.5 space-y-1.5">
                          <div>
                            <div className="font-semibold text-[11px] text-[#3B281A] leading-tight">
                              {lang === 'en' ? q.labelEn : q.labelVi}
                            </div>
                            <div className="text-[10px] text-[#8B735B] leading-tight mt-0.5">
                              {lang === 'en' ? q.hintEn : q.hintVi}
                            </div>
                          </div>
                          <div className="grid grid-cols-3 gap-1">
                            <button
                              type="button"
                              disabled={!canEdit}
                              onClick={() => setFeedbackVal(q.key, 'satisfied')}
                              className={`py-1 px-1.5 rounded-lg text-[10px] font-bold border inline-flex items-center justify-center gap-1 cursor-pointer transition ${
                                val === 'satisfied'
                                  ? 'bg-[#234E36] text-white border-[#234E36] shadow-xs'
                                  : 'bg-[#FAF7F2] text-[#234E36] border-[#E6DDD1] hover:bg-emerald-50'
                              }`}
                            >
                              <Smile className="w-3 h-3 shrink-0" /> {t('Hài lòng', 'Good')}
                            </button>
                            <button
                              type="button"
                              disabled={!canEdit}
                              onClick={() => setFeedbackVal(q.key, 'neutral')}
                              className={`py-1 px-1.5 rounded-lg text-[10px] font-bold border inline-flex items-center justify-center gap-1 cursor-pointer transition ${
                                val === 'neutral'
                                  ? 'bg-amber-600 text-white border-amber-600 shadow-xs'
                                  : 'bg-[#FAF7F2] text-amber-800 border-[#E6DDD1] hover:bg-amber-50'
                              }`}
                            >
                              <Meh className="w-3 h-3 shrink-0" /> {t('Ổn', 'OK')}
                            </button>
                            <button
                              type="button"
                              disabled={!canEdit}
                              onClick={() => setFeedbackVal(q.key, 'unsatisfied')}
                              className={`py-1 px-1.5 rounded-lg text-[10px] font-bold border inline-flex items-center justify-center gap-1 cursor-pointer transition ${
                                val === 'unsatisfied'
                                  ? 'bg-[#9A2B26] text-white border-[#9A2B26] shadow-xs'
                                  : 'bg-[#FAF7F2] text-[#9A2B26] border-[#E6DDD1] hover:bg-red-50'
                              }`}
                            >
                              <Frown className="w-3 h-3 shrink-0" /> {t('Chưa ổn', 'Poor')}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>

            {/* NPS Recommend + Quick Note */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <div className="bg-white rounded-xl border border-[#E6DDD1] p-3">
                <div className="text-[11px] font-bold text-[#3B281A] flex items-center gap-1.5 mb-2">
                  <ThumbsUp className="w-3.5 h-3.5 text-[#224B85]" />
                  {t('Khách sẵn sàng giới thiệu benom cho người thân? (NPS)', 'Willing to recommend benom to friends/family? (NPS)')}
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {[
                    { id: 'yes', vi: '✓ Có, chắc chắn', en: '✓ Yes', active: 'bg-[#234E36] text-white border-[#234E36]' },
                    { id: 'maybe', vi: '• Cân nhắc', en: '• Maybe', active: 'bg-amber-600 text-white border-amber-600' },
                    { id: 'no', vi: '✕ Chưa', en: '✕ Not yet', active: 'bg-[#9A2B26] text-white border-[#9A2B26]' },
                  ].map(opt => {
                    const active = form.post_purchase_feedback?.willing_to_recommend === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={!canEdit}
                        onClick={() => setFeedbackVal('willing_to_recommend', opt.id)}
                        className={`py-1.5 px-2 rounded-lg text-[11px] font-bold border cursor-pointer transition ${
                          active ? opt.active : 'bg-[#FAF7F2] text-[#3B281A] border-[#D6BCA5] hover:bg-[#F8F4EC]'
                        }`}
                      >
                        {lang === 'en' ? opt.en : opt.vi}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div className="bg-white rounded-xl border border-[#E6DDD1] p-3">
                <label className="text-[11px] font-bold text-[#3B281A]">
                  {t('Góp ý ngắn của khách hàng (1 câu)', 'Customer Quick Comment (1 line)')}
                </label>
                <input
                  disabled={!canEdit}
                  value={form.post_purchase_feedback?.quick_note || ''}
                  onChange={e => setForm(p => ({ ...p, post_purchase_feedback: { ...(p.post_purchase_feedback || {}), quick_note: e.target.value } }))}
                  placeholder={t('VD: Giao đúng giờ, gỗ đẹp hơn ảnh, nên có thêm màu sáng...', 'e.g. On-time delivery, wood looks even better in person...')}
                  className="w-full mt-1.5 px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white text-xs"
                />
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 bg-[#F8F4EC] border-t border-[#E6DDD1] flex justify-end gap-2">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-lg border border-[#D6BCA5] text-xs font-semibold cursor-pointer">
            {t('Đóng', 'Close')}
          </button>
          {canEdit && (
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2 rounded-lg bg-[#234E36] text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-[#1b3d2a] cursor-pointer disabled:opacity-60"
            >
              <Save className="w-3.5 h-3.5" />
              {saving ? t('Đang lưu...', 'Saving...') : t('Lưu Customer Insight', 'Save Insight')}
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
