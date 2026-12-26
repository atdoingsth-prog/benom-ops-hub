import React, { useEffect, useState } from 'react';
import { Edit3, Plus, Save, Search, Trash2, X } from 'lucide-react';
import { apiGet, apiSend } from '../api';
import { useI18n } from '../i18n';
import NumberInput from './NumberInput';

interface PaymentTermRow {
  code: string;
  payment_type: string;
  p1_pct: number;
  p1_days: number;
  p1_condition: string;
  p1_vn: string;
  p1_en: string;
  p2_pct: number;
  p2_days: number;
  p2_condition: string;
  p2_vn: string;
  p2_en: string;
}

interface Props {
  canEdit: boolean;
  canDelete: boolean;
  onToast: (msg: string, tone?: 'ok' | 'err') => void;
}

const EMPTY_TERM: PaymentTermRow = {
  code: '',
  payment_type: '2 TIMES',
  p1_pct: 50,
  p1_days: 10,
  p1_condition: 'After PO Signed',
  p1_vn: 'Thanh toán 50% sau khi ký PO 10 ngày làm việc',
  p1_en: '50% within 10 working days after signing PO',
  p2_pct: 50,
  p2_days: 30,
  p2_condition: 'After Delivery & Invoice',
  p2_vn: 'Thanh toán 50% trong vòng 30 ngày sau giao hàng & hóa đơn VAT',
  p2_en: '50% within 30 days after delivery & VAT invoice',
};

export default function PaymentTermsPanel({ canEdit, canDelete, onToast }: Props) {
  const { t } = useI18n();
  const [terms, setTerms] = useState<PaymentTermRow[]>([]);
  const [suppliers, setSuppliers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [supQ, setSupQ] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState<PaymentTermRow>(EMPTY_TERM);
  const [saving, setSaving] = useState(false);

  const load = async (force = false) => {
    setLoading(true);
    try {
      const res = await apiGet<{ terms: PaymentTermRow[]; suppliers: any[] }>('/api/merchandise/payment-terms', { cacheMs: 30000, force });
      setTerms(res.terms || []);
      setSuppliers(res.suppliers || []);
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const saveTerm = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiSend('/api/merchandise/payment-terms', 'POST', form);
      onToast(t(`Đã lưu mã Payment Term ${form.code.toUpperCase()}!`, `Saved Payment Term ${form.code.toUpperCase()}!`));
      setModalOpen(false);
      await load(true);
    } catch (err: any) {
      onToast(err.message, 'err');
    } finally {
      setSaving(false);
    }
  };

  const deleteTerm = async (code: string) => {
    if (!window.confirm(t(`Xóa mã Payment Term ${code}?`, `Delete Payment Term ${code}?`))) return;
    try {
      await apiSend(`/api/merchandise/payment-terms/${encodeURIComponent(code)}`, 'DELETE');
      onToast(t(`Đã xóa mã ${code}!`, `Deleted ${code}!`));
      await load(true);
    } catch (err: any) {
      onToast(err.message, 'err');
    }
  };

  const assignSupplierTerm = async (supCode: string, termCode: string) => {
    try {
      await apiSend(`/api/merchandise/suppliers/${encodeURIComponent(supCode)}/payment-term`, 'PUT', { payment_term_code: termCode });
      setSuppliers(prev => prev.map(s => (s.code === supCode ? { ...s, payment_term_code: termCode } : s)));
      onToast(t(`Đã gán Payment Term ${termCode || '—'} cho NCC ${supCode}!`, `Assigned ${termCode || '—'} to ${supCode}!`));
    } catch (err: any) {
      onToast(err.message, 'err');
    }
  };

  const filteredSuppliers = suppliers.filter(s => {
    const lq = supQ.trim().toLowerCase();
    if (!lq) return true;
    return `${s.code} ${s.name} ${s.legal_name} ${s.contract_no} ${s.payment_term_code}`.toLowerCase().includes(lq);
  });

  return (
    <div className="space-y-4">
      {/* Payment Terms Table */}
      <div className="bg-white border border-[#E6DDD1] rounded-xl overflow-hidden shadow-xs">
        <div className="p-3.5 border-b border-[#E6DDD1] flex flex-wrap items-center justify-between gap-2 bg-[#FAF7F2]">
          <div>
            <h3 className="text-sm font-bold text-[#3B281A]">
              {t('1. Danh mục Mã Điều khoản Thanh toán (Payment Terms)', '1. Standard Payment Term Codes')}
            </h3>
            <p className="text-[11px] text-[#6e5543]">
              {t('Tự động áp dụng khi chọn NCC trên PO Template và tính toán hạn thanh toán trên Payment Tracking.', 'Auto-applied on PO Template when selecting a Supplier and used to calculate Payment Tracking due dates.')}
            </p>
          </div>
          {canEdit && (
            <button
              type="button"
              onClick={() => { setForm(EMPTY_TERM); setModalOpen(true); }}
              className="px-3 py-1.5 rounded-lg bg-[#3B281A] text-white text-xs font-bold inline-flex items-center gap-1 hover:bg-[#563C28] cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" /> {t('Thêm Payment Term', 'Add Term')}
            </button>
          )}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-[#F6EFE4] text-[#6e5543] border-b border-[#E6DDD1]">
              <tr>
                <th className="py-2 px-3 text-left">{t('Mã Term', 'Code')}</th>
                <th className="py-2 px-3 text-left">{t('Loại', 'Type')}</th>
                <th className="py-2 px-3 text-left">{t('Đợt 1 (% / Ngày / Mô tả)', '1st Payment')}</th>
                <th className="py-2 px-3 text-left">{t('Đợt 2 (% / Ngày / Mô tả)', '2nd Payment')}</th>
                <th className="py-2 px-3 text-right">{t('Thao tác', 'Actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EFE7DC]">
              {loading ? (
                <tr><td colSpan={5} className="py-6 text-center text-[#6e5543]">{t('Đang tải...', 'Loading...')}</td></tr>
              ) : terms.map(pt => (
                <tr key={pt.code} className="hover:bg-[#FAF7F2]">
                  <td className="py-2.5 px-3 font-mono font-extrabold text-[#224B85] whitespace-nowrap">{pt.code}</td>
                  <td className="py-2.5 px-3 whitespace-nowrap">
                    <span className="px-2 py-0.5 rounded bg-[#EFE7DC] text-[#3B281A] text-[10px] font-bold">{pt.payment_type}</span>
                  </td>
                  <td className="py-2.5 px-3">
                    <div className="font-semibold text-[#3B281A]">{pt.p1_pct}% · {pt.p1_days}d ({pt.p1_condition || '—'})</div>
                    <div className="text-[11px] text-[#6e5543]">{pt.p1_vn}</div>
                  </td>
                  <td className="py-2.5 px-3">
                    {Number(pt.p2_pct) > 0 ? (
                      <>
                        <div className="font-semibold text-[#3B281A]">{pt.p2_pct}% · {pt.p2_days}d ({pt.p2_condition || '—'})</div>
                        <div className="text-[11px] text-[#6e5543]">{pt.p2_vn}</div>
                      </>
                    ) : <span className="text-[#A08F80]">—</span>}
                  </td>
                  <td className="py-2.5 px-3 text-right whitespace-nowrap space-x-1">
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => { setForm(pt); setModalOpen(true); }}
                        className="px-2 py-1 rounded border border-[#D6BCA5] text-[#3B281A] hover:bg-[#FAF7F2] text-[10px] font-semibold cursor-pointer"
                      >
                        <Edit3 className="w-3 h-3 inline" />
                      </button>
                    )}
                    {canDelete && (
                      <button
                        type="button"
                        onClick={() => deleteTerm(pt.code)}
                        className="p-1 rounded text-rose-700 hover:bg-rose-50 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5 inline" />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Supplier -> Payment Term Assignment Table */}
      <div className="bg-white border border-[#E6DDD1] rounded-xl overflow-hidden shadow-xs">
        <div className="p-3.5 border-b border-[#E6DDD1] flex flex-wrap items-center justify-between gap-2 bg-[#FAF7F2]">
          <div>
            <h3 className="text-sm font-bold text-[#3B281A]">
              {t('2. Gán Payment Term theo Nhà Cung Cấp (Supplier Mapping)', '2. Supplier Payment Term Assignment')}
            </h3>
            <p className="text-[11px] text-[#6e5543]">
              {t('Chọn mã Payment Term tương ứng với Hợp đồng của từng NCC — tự lưu ngay lập tức.', 'Map each Supplier to their contractual Payment Term code — saves immediately.')}
            </p>
          </div>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#8E7C6D] absolute left-2.5 top-2" />
            <input
              value={supQ}
              onChange={e => setSupQ(e.target.value)}
              placeholder={t('Tìm mã / tên NCC...', 'Search supplier...')}
              className="pl-8 pr-2.5 py-1.5 rounded-lg border border-[#D6BCA5] text-xs w-52 bg-white"
            />
          </div>
        </div>
        <div className="overflow-x-auto max-h-[380px]">
          <table className="w-full text-xs">
            <thead className="bg-[#F6EFE4] text-[#6e5543] border-b border-[#E6DDD1] sticky top-0">
              <tr>
                <th className="py-2 px-3 text-left">{t('Mã NCC', 'Code')}</th>
                <th className="py-2 px-3 text-left">{t('Nhà Cung Cấp', 'Supplier')}</th>
                <th className="py-2 px-3 text-left">{t('Số Hợp Đồng', 'Contract No.')}</th>
                <th className="py-2 px-3 text-left">{t('Payment Term gán', 'Assigned Term')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EFE7DC]">
              {filteredSuppliers.map(s => (
                <tr key={s.code} className="hover:bg-[#FAF7F2]">
                  <td className="py-2 px-3 font-mono font-bold text-[#3B281A]">{s.code}</td>
                  <td className="py-2 px-3">
                    <div className="font-bold text-[#3B281A]">{s.name}</div>
                    {s.legal_name && s.legal_name !== s.name && <div className="text-[10px] text-[#6e5543] truncate max-w-xs">{s.legal_name}</div>}
                  </td>
                  <td className="py-2 px-3 font-mono text-[11px] text-[#6e5543]">{s.contract_no || '—'}</td>
                  <td className="py-2 px-3">
                    <select
                      disabled={!canEdit}
                      value={s.payment_term_code || ''}
                      onChange={e => assignSupplierTerm(s.code, e.target.value)}
                      className="px-2.5 py-1 rounded-lg border border-[#D6BCA5] bg-white font-mono font-bold text-[#224B85] text-xs cursor-pointer disabled:opacity-60"
                    >
                      <option value="">{t('-- Chưa gán --', '-- Unassigned --')}</option>
                      {terms.map(pt => (
                        <option key={pt.code} value={pt.code}>{pt.code} ({pt.payment_type})</option>
                      ))}
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add/Edit Term Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-3">
          <form onSubmit={saveTerm} className="bg-white rounded-2xl border border-[#D6BCA5] shadow-xl max-w-lg w-full p-5 space-y-3">
            <div className="flex items-center justify-between border-b border-[#EFE7DC] pb-2">
              <h3 className="font-bold text-sm text-[#3B281A]">{t('Cấu hình Mã Payment Term', 'Configure Payment Term')}</h3>
              <button type="button" onClick={() => setModalOpen(false)} className="p-1 text-[#6e5543] cursor-pointer"><X className="w-4 h-4" /></button>
            </div>
            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <label>
                <span className="font-semibold text-[#6e5543]">{t('Mã Term *', 'Term Code *')}</span>
                <input required value={form.code} onChange={e => setForm({ ...form, code: e.target.value })} placeholder="VD: 2T-10, 1T-30" className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] font-mono font-bold" />
              </label>
              <label>
                <span className="font-semibold text-[#6e5543]">{t('Số đợt TT', 'Payment Type')}</span>
                <select value={form.payment_type} onChange={e => setForm({ ...form, payment_type: e.target.value })} className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white">
                  <option value="2 TIMES">2 TIMES (2 Đợt)</option>
                  <option value="1 TIME">1 TIME (1 Đợt)</option>
                </select>
              </label>
              <label>
                <span className="font-semibold text-[#6e5543]">% Đợt 1</span>
                <NumberInput format={false} value={form.p1_pct} onChange={v => setForm({ ...form, p1_pct: v })} className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5]" />
              </label>
              <label>
                <span className="font-semibold text-[#6e5543]">{t('Số ngày hạn Đợt 1', '1st Term Days')}</span>
                <NumberInput format={false} value={form.p1_days} onChange={v => setForm({ ...form, p1_days: v })} className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5]" />
              </label>
              <label className="col-span-2">
                <span className="font-semibold text-[#6e5543]">{t('Mô tả Đợt 1 (VN)', '1st Payment Description (VN)')}</span>
                <input value={form.p1_vn} onChange={e => setForm({ ...form, p1_vn: e.target.value })} className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5]" />
              </label>
              <label>
                <span className="font-semibold text-[#6e5543]">% Đợt 2</span>
                <NumberInput format={false} value={form.p2_pct} onChange={v => setForm({ ...form, p2_pct: v })} className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5]" />
              </label>
              <label>
                <span className="font-semibold text-[#6e5543]">{t('Số ngày hạn Đợt 2', '2nd Term Days')}</span>
                <NumberInput format={false} value={form.p2_days} onChange={v => setForm({ ...form, p2_days: v })} className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5]" />
              </label>
              <label className="col-span-2">
                <span className="font-semibold text-[#6e5543]">{t('Mô tả Đợt 2 (VN)', '2nd Payment Description (VN)')}</span>
                <input value={form.p2_vn} onChange={e => setForm({ ...form, p2_vn: e.target.value })} className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5]" />
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-[#EFE7DC]">
              <button type="button" onClick={() => setModalOpen(false)} className="px-3 py-1.5 rounded-lg border border-[#D6BCA5] text-xs font-semibold cursor-pointer">{t('Hủy', 'Cancel')}</button>
              <button type="submit" disabled={saving} className="px-4 py-1.5 rounded-lg bg-[#3B281A] text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer">
                <Save className="w-3.5 h-3.5" /> {saving ? t('Đang lưu...', 'Saving...') : t('Lưu Term', 'Save Term')}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
