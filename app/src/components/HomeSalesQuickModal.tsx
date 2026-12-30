import React, { lazy, Suspense, useState } from 'react';
import { Receipt, UserPlus, Users, X } from 'lucide-react';
import { apiSend, AuthUser, NavIntent } from '../api';
import { useI18n } from '../i18n';

const AllTransactionsOrdersPanel = lazy(() => import('./AllTransactionsOrdersPanel'));

interface Props {
  user: AuthUser;
  initialTab?: 'transactions' | 'add_member';
  onClose: () => void;
  onToast: (msg: string, tone?: 'ok' | 'err') => void;
  onNavigate?: (tab: string, intent?: NavIntent) => void;
}

export default function HomeSalesQuickModal({
  user,
  initialTab = 'transactions',
  onClose,
  onToast,
  onNavigate,
}: Props) {
  const { t } = useI18n();
  const [activeTab, setActiveTab] = useState<'transactions' | 'add_member'>(initialTab);
  const [savingMember, setSavingMember] = useState(false);
  const [memberForm, setMemberForm] = useState({
    full_name: '',
    phone: '',
    email: '',
    birthday: '',
    gender: '',
    address: '',
    area: 'HCM',
    source_channel: 'Store',
    initial_slip_no: '',
    is_jcch: false,
    jcch_company: '',
    tags: '',
    notes: '',
  });

  const handleCreateMember = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingMember(true);
    try {
      const res = await apiSend('/api/membership/customers', 'POST', memberForm);
      const voucherNote = res.vouchers_issued > 0
        ? t(` • Tự động cấp ${res.vouchers_issued} E-Voucher (${res.tier})`, ` • Auto-issued ${res.vouchers_issued} E-Voucher(s) (${res.tier})`)
        : '';
      onToast(
        t(
          `Đã đăng ký khách hàng ${res.member_code} — ${memberForm.full_name}${voucherNote}!`,
          `Registered member ${res.member_code} — ${memberForm.full_name}${voucherNote}!`
        )
      );
      setMemberForm({
        full_name: '',
        phone: '',
        email: '',
        birthday: '',
        gender: '',
        address: '',
        area: 'HCM',
        source_channel: 'Store',
        initial_slip_no: '',
        is_jcch: false,
        jcch_company: '',
        tags: '',
        notes: '',
      });
    } catch (err: any) {
      onToast(err.message, 'err');
    } finally {
      setSavingMember(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[1px] flex items-center justify-center p-2.5 sm:p-4"
      onClick={onClose}
    >
      <div
        className="bg-[#FAF7F2] border border-[#DCCBB6] rounded-2xl shadow-2xl w-full max-w-6xl max-h-[92vh] flex flex-col overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="px-5 py-3.5 bg-[#3B281A] text-white flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
              <Users className="w-5 h-5 text-[#F4D9B6]" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-extrabold truncate">
                {t('Thao tác Nhanh — Khách hàng & Đơn Transaction', 'Quick Actions — Customers & Transactions')}
              </h2>
              <p className="text-[11px] text-[#E6D5C3] truncate">
                {t(
                  'Gắn thông tin khách hàng vào đơn POS (đồng bộ Membership + Operations) hoặc đăng ký thành viên mới',
                  'Assign customer info to POS orders (syncs Membership + Operations) or register a new member'
                )}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-white/15 cursor-pointer shrink-0"
            aria-label="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* 2-Tab Switcher */}
        <div className="px-5 pt-3 bg-[#FFFDF9] border-b border-[#E6DAC8] flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('transactions')}
            className={`px-4 py-2 rounded-t-xl text-xs font-extrabold inline-flex items-center gap-1.5 border-b-2 cursor-pointer transition ${
              activeTab === 'transactions'
                ? 'bg-[#FAF7F2] border-[#3B281A] text-[#3B281A]'
                : 'border-transparent text-[#7A6656] hover:text-[#3B281A]'
            }`}
          >
            <Receipt className="w-3.5 h-3.5" />
            {t('1. Toàn bộ Đơn Transaction (Gắn Khách hàng)', '1. All Transaction Orders (Assign Customer)')}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('add_member')}
            className={`px-4 py-2 rounded-t-xl text-xs font-extrabold inline-flex items-center gap-1.5 border-b-2 cursor-pointer transition ${
              activeTab === 'add_member'
                ? 'bg-[#FAF7F2] border-[#234E36] text-[#234E36]'
                : 'border-transparent text-[#7A6656] hover:text-[#3B281A]'
            }`}
          >
            <UserPlus className="w-3.5 h-3.5" />
            {t('2. Thêm Khách hàng Mới', '2. Register New Member')}
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5">
          {activeTab === 'transactions' ? (
            <Suspense fallback={<div className="py-12 text-center text-xs text-[#7A6656]">{t('Đang tải danh sách đơn Transaction...', 'Loading Transaction Orders...')}</div>}>
              <AllTransactionsOrdersPanel
                user={user}
                onToast={onToast}
                onNavigate={(tab, intent) => {
                  onClose();
                  onNavigate?.(tab, intent);
                }}
              />
            </Suspense>
          ) : (
            <form onSubmit={handleCreateMember} className="max-w-2xl mx-auto bg-white rounded-2xl border border-[#E6DDD1] p-5 space-y-3.5 text-xs shadow-xs">
              <div className="pb-2 border-b border-[#EFE6D8]">
                <h3 className="text-sm font-extrabold text-[#3B281A]">
                  {t('Đăng ký Khách hàng Thành viên Mới', 'Register New Member')}
                </h3>
                <p className="text-[11px] text-[#7A6656] mt-0.5">
                  {t(
                    'Mỗi Số điện thoại là 1 tài khoản thành viên. Hệ thống tự động cấp E-Voucher theo Hạng & Thể lệ 2027 ngay khi tạo.',
                    'Each phone number is one member account. Eligible 2027 E-Vouchers are issued automatically upon registration.'
                  )}
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10.5px] font-bold text-[#6e5543] mb-1">
                    {t('Họ và tên *', 'Full Name *')}
                  </label>
                  <input
                    required
                    value={memberForm.full_name}
                    onChange={e => setMemberForm({ ...memberForm, full_name: e.target.value })}
                    placeholder={t('VD: Chị Minh Anh', 'e.g. Ms. Minh Anh')}
                    className="w-full px-3 py-2 rounded-lg border border-[#D6BCA5] bg-white"
                  />
                </div>
                <div>
                  <label className="block text-[10.5px] font-bold text-[#6e5543] mb-1">
                    {t('Số điện thoại * (Định danh)', 'Phone Number * (Account ID)')}
                  </label>
                  <input
                    required
                    value={memberForm.phone}
                    onChange={e => setMemberForm({ ...memberForm, phone: e.target.value })}
                    placeholder="09xxxxxxxx"
                    className="w-full px-3 py-2 rounded-lg border border-[#D6BCA5] bg-white font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[10.5px] font-bold text-[#6e5543] mb-1">Email</label>
                  <input
                    type="email"
                    value={memberForm.email}
                    onChange={e => setMemberForm({ ...memberForm, email: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-[#D6BCA5] bg-white"
                  />
                </div>
                <div>
                  <label className="block text-[10.5px] font-bold text-[#6e5543] mb-1">
                    {t('Ngày sinh (Nhận Voucher Sinh nhật)', 'Birthday (For Birthday Voucher)')}
                  </label>
                  <input
                    type="date"
                    value={memberForm.birthday}
                    onChange={e => setMemberForm({ ...memberForm, birthday: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-[#D6BCA5] bg-white"
                  />
                </div>
                <div>
                  <label className="block text-[10.5px] font-bold text-[#6e5543] mb-1">
                    {t('Kênh đăng ký', 'Source Channel')}
                  </label>
                  <select
                    value={memberForm.source_channel}
                    onChange={e => setMemberForm({ ...memberForm, source_channel: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-[#D6BCA5] bg-white"
                  >
                    {['Store', 'Website', 'Facebook', 'Instagram', 'Zalo OA', 'Referral'].map(ch => (
                      <option key={ch} value={ch}>{ch}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[10.5px] font-bold text-[#6e5543] mb-1">
                    {t('Khu vực', 'Area')}
                  </label>
                  <input
                    value={memberForm.area}
                    onChange={e => setMemberForm({ ...memberForm, area: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-[#D6BCA5] bg-white"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-[10.5px] font-bold text-[#6e5543] mb-1">
                    {t('Địa chỉ giao hàng', 'Delivery Address')}
                  </label>
                  <input
                    value={memberForm.address}
                    onChange={e => setMemberForm({ ...memberForm, address: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-[#D6BCA5] bg-white"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-[10.5px] font-bold text-[#6e5543] mb-1">
                    {t('Mã hóa đơn POS đầu tiên (nếu có — tự tích điểm & nâng hạng)', 'Initial POS Slip No. (optional — auto points & tier)')}
                  </label>
                  <input
                    value={memberForm.initial_slip_no}
                    onChange={e => setMemberForm({ ...memberForm, initial_slip_no: e.target.value })}
                    placeholder="300102000xxxx"
                    className="w-full px-3 py-2 rounded-lg border border-[#D6BCA5] bg-white font-mono"
                  />
                </div>
                <div className="sm:col-span-2 rounded-xl bg-rose-50/60 border border-rose-200 p-3 space-y-2">
                  <label className="flex items-center gap-2 font-bold text-rose-900 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={memberForm.is_jcch}
                      onChange={e => setMemberForm({ ...memberForm, is_jcch: e.target.checked })}
                      className="accent-rose-600"
                    />
                    {t('Khách có Thẻ Hội viên JCCH (-5% hóa đơn)', 'Has JCCH Member Card (-5% discount)')}
                  </label>
                  {memberForm.is_jcch && (
                    <input
                      value={memberForm.jcch_company}
                      onChange={e => setMemberForm({ ...memberForm, jcch_company: e.target.value })}
                      placeholder={t('Tên doanh nghiệp hội viên JCCH (nếu có)...', 'JCCH member company name (optional)...')}
                      className="w-full px-3 py-1.5 rounded-lg border border-rose-200 bg-white"
                    />
                  )}
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-[10.5px] font-bold text-[#6e5543] mb-1">
                    {t('Ghi chú', 'Notes')}
                  </label>
                  <textarea
                    rows={2}
                    value={memberForm.notes}
                    onChange={e => setMemberForm({ ...memberForm, notes: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-[#D6BCA5] bg-white"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#EFE6D8]">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 rounded-xl border border-[#D6BCA5] bg-white font-bold text-[#3B281A] hover:bg-[#FAF7F2] cursor-pointer"
                >
                  {t('Đóng', 'Close')}
                </button>
                <button
                  type="submit"
                  disabled={savingMember}
                  className="px-5 py-2 rounded-xl bg-[#234E36] text-white font-bold hover:bg-[#1b3d2a] cursor-pointer disabled:opacity-55 inline-flex items-center gap-1.5"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  {savingMember ? t('Đang lưu...', 'Saving...') : t('Đăng ký Thành viên', 'Register Member')}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
