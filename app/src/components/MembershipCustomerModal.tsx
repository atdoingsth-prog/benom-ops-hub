import React, { useEffect, useState } from 'react';
import {
  ArrowLeft, Award, CheckCircle2, Gift, Link2, Plus, Receipt, Save, ShieldCheck, Sparkles, Ticket, Trash2, User, Wrench, X,
} from 'lucide-react';
import { apiGet, apiSend, AuthUser, canDo, fmtNum, fmtVnd, NavIntent } from '../api';
import { useI18n } from '../i18n';

interface Props {
  memberId: number;
  user: AuthUser;
  vouchersCatalog: any[];
  onClose: () => void;
  onChanged: () => void;
  onToast: (msg: string, tone?: 'ok' | 'err') => void;
  onNavigate?: (tab: string, intent?: NavIntent) => void;
}

const TIER_BADGE: Record<string, string> = {
  Diamond: 'bg-[#1E3A5F] text-white',
  Gold: 'bg-[#B57335] text-white',
  Silver: 'bg-[#64748B] text-white',
  Bronze: 'bg-[#9A6343] text-white',
  Internal: 'bg-stone-200 text-stone-700',
  Excluded: 'bg-stone-200 text-stone-700',
};

export default function MembershipCustomerModal({
  memberId,
  user,
  vouchersCatalog,
  onClose,
  onChanged,
  onToast,
  onNavigate,
}: Props) {
  const { t } = useI18n();
  const canUpdate = canDo(user, 'membership.customers', 'update');
  const canDelete = canDo(user, 'membership.customers', 'delete');
  const canVoucher = canDo(user, 'membership.vouchers', 'update');

  const [loading, setLoading] = useState(true);
  const [detail, setDetail] = useState<any>(null);
  const [innerTab, setInnerTab] = useState<'orders' | 'vouchers' | 'care' | 'profile'>('orders');
  const [saving, setSaving] = useState(false);
  const [enriching, setEnriching] = useState(false);

  // Profile form state
  const [form, setForm] = useState<any>({});

  // Link slip form
  const [newSlipNo, setNewSlipNo] = useState('');
  const [newSlipChannel, setNewSlipChannel] = useState('Store');

  // In-modal Invoice Detail drill-down (stays inside Customer Detail modal)
  const [activeSlipOrder, setActiveSlipOrder] = useState<any>(null);
  const [slipDetail, setSlipDetail] = useState<any>(null);
  const [loadingSlipDetail, setLoadingSlipDetail] = useState(false);

  const openSlipDetail = async (ordRow: any) => {
    setActiveSlipOrder(ordRow);
    setSlipDetail(null);
    setLoadingSlipDetail(true);
    try {
      const res = await apiGet(`/api/delivery-tracking/${encodeURIComponent(ordRow.slip_no)}/detail`, { cacheMs: 30000 });
      setSlipDetail(res);
    } catch (e: any) {
      onToast(e?.message || t('Không tải được chi tiết hóa đơn', 'Failed to load invoice details'), 'err');
    } finally {
      setLoadingSlipDetail(false);
    }
  };

  // Quick assign voucher
  const [assignVoucherId, setAssignVoucherId] = useState('');

  // Redeem inline
  const [redeemMvId, setRedeemMvId] = useState<number | null>(null);
  const [redeemSlip, setRedeemSlip] = useState('');
  const [redeemAmt, setRedeemAmt] = useState('');

  // Home care & Gift logs (split cleanly into 2 separate sub-sections)
  const [careSubTab, setCareSubTab] = useState<'HOME_CARE' | 'GIFT'>('HOME_CARE');
  const [careKtv, setCareKtv] = useState('');
  const [careNote, setCareNote] = useState('');
  const [giftStaff, setGiftStaff] = useState('');
  const [giftNote, setGiftNote] = useState('');
  const [voucherFilter, setVoucherFilter] = useState<'ALL' | 'Available' | 'Redeemed' | 'Other'>('ALL');

  const load = async () => {
    setLoading(true);
    try {
      const res = await apiGet<any>(`/api/membership/customers/${memberId}`, { force: true });
      setDetail(res);
      setForm({
        full_name: res.customer.full_name || '',
        phone: res.customer.phone || '',
        alt_phones: res.customer.alt_phones || '',
        email: res.customer.email || '',
        birthday: res.customer.birthday || '',
        gender: res.customer.gender || '',
        address: res.customer.address || '',
        area: res.customer.area || 'HCM',
        source_channel: res.customer.source_channel || 'Store',
        tags: res.customer.tags || '',
        is_jcch: Boolean(res.customer.is_jcch),
        jcch_company: res.customer.jcch_company || '',
        marketing_opt_in: Boolean(res.customer.marketing_opt_in),
        is_excluded: Boolean(res.customer.is_excluded),
        exclusion_reason: res.customer.exclusion_reason || '',
        notes: res.customer.notes || '',
      });
    } catch (e: any) {
      onToast(e.message || 'Lỗi tải chi tiết khách hàng', 'err');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, [memberId]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiSend(`/api/membership/customers/${memberId}`, 'PUT', form);
      onToast(t('Đã cập nhật hồ sơ khách hàng.', 'Customer profile updated.'));
      await load();
      onChanged();
    } catch (err: any) {
      onToast(err.message, 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteCustomer = async () => {
    if (!window.confirm(t('Xác nhận xóa hồ sơ khách hàng này?', 'Delete this member profile?'))) return;
    try {
      await apiSend(`/api/membership/customers/${memberId}`, 'DELETE');
      onToast(t('Đã xóa hồ sơ khách hàng.', 'Member deleted.'));
      onChanged();
      onClose();
    } catch (err: any) {
      onToast(err.message, 'err');
    }
  };

  const handleLinkSlip = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSlipNo.trim()) return;
    try {
      const res = await apiSend(`/api/membership/customers/${memberId}/link-slip`, 'POST', {
        slip_no: newSlipNo.trim(),
        channel: newSlipChannel,
      });
      onToast(
        res.matched_pos
          ? t(`Đã liên kết hóa đơn ${newSlipNo} (khớp POS tự động).`, `Linked slip ${newSlipNo} (matched POS).`)
          : t(`Đã gắn hóa đơn ${newSlipNo} vào hồ sơ.`, `Linked slip ${newSlipNo}.`)
      );
      setNewSlipNo('');
      await load();
      onChanged();
    } catch (err: any) {
      onToast(err.message, 'err');
    }
  };

  const handleUnlinkSlip = async (slipNo: string) => {
    if (!window.confirm(t(`Gỡ hóa đơn ${slipNo} khỏi khách hàng này?`, `Unlink slip ${slipNo}?`))) return;
    try {
      await apiSend(`/api/membership/customers/${memberId}/slips/${encodeURIComponent(slipNo)}`, 'DELETE');
      onToast(t('Đã gỡ hóa đơn.', 'Slip unlinked.'));
      await load();
      onChanged();
    } catch (err: any) {
      onToast(err.message, 'err');
    }
  };

  const handleQuickAssignVoucher = async () => {
    if (!assignVoucherId) return;
    try {
      const res = await apiSend(`/api/membership/vouchers/${assignVoucherId}/assign`, 'POST', {
        mode: 'members',
        member_ids: [memberId],
        qty_per_member: 1,
      });
      if (res.issued_count > 0) {
        onToast(t('Đã cấp Voucher vào ví khách hàng.', 'Voucher issued to customer wallet.'));
        setAssignVoucherId('');
        await load();
        onChanged();
      } else {
        onToast(t('Khách đã đạt giới hạn nhận Voucher này.', 'Customer already reached voucher limit.'), 'err');
      }
    } catch (err: any) {
      onToast(err.message, 'err');
    }
  };

  const handleRedeem = async (mvId: number) => {
    try {
      await apiSend(`/api/membership/member-vouchers/${mvId}/redeem`, 'POST', {
        slip_no: redeemSlip.trim(),
        discount_applied_vnd: Number(redeemAmt) || 0,
      });
      onToast(t('Đã ghi nhận sử dụng Voucher.', 'Voucher marked as redeemed.'));
      setRedeemMvId(null);
      setRedeemSlip('');
      setRedeemAmt('');
      await load();
      onChanged();
    } catch (err: any) {
      onToast(err.message, 'err');
    }
  };

  const handleEnrichFromInsight = async () => {
    setEnriching(true);
    try {
      const res = await apiSend(`/api/membership/customers/${memberId}/enrich-from-insight`, 'POST', {});
      if (res.matched_insights > 0) {
        onToast(
          t(
            `Đã trích lọc từ ${res.matched_insights} phiếu Insight (${res.applied?.length ? res.applied.join(', ') : 'hồ sơ đã đủ thông tin'}).`,
            `Enriched selectively from ${res.matched_insights} Insight(s).`
          )
        );
        await load();
        onChanged();
      } else {
        onToast(res.message || t('Chưa có phiếu Insight khớp với hóa đơn của khách này.', 'No matching Customer Insight found.'), 'err');
      }
    } catch (err: any) {
      onToast(err.message, 'err');
    } finally {
      setEnriching(false);
    }
  };

  const handleAddCareLog = async (e: React.FormEvent, type: 'HOME_CARE' | 'GIFT') => {
    e.preventDefault();
    try {
      await apiSend(`/api/membership/customers/${memberId}/care-logs`, 'POST', {
        benefit_type: type,
        ktv_name: type === 'HOME_CARE' ? careKtv : giftStaff,
        notes: type === 'HOME_CARE' ? careNote : giftNote,
      });
      onToast(
        type === 'HOME_CARE'
          ? t('Đã ghi nhận lượt Chăm sóc nội thất.', 'Home furniture care visit logged.')
          : t('Đã ghi nhận Quà Tặng cho khách hàng.', 'Customer gift logged.')
      );
      if (type === 'HOME_CARE') {
        setCareKtv('');
        setCareNote('');
      } else {
        setGiftStaff('');
        setGiftNote('');
      }
      await load();
      onChanged();
    } catch (err: any) {
      onToast(err.message, 'err');
    }
  };

  const c = detail?.customer;

  return (
    <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[1px] flex items-center justify-center p-3 sm:p-5">
      <div className="bg-[#FAF7F2] rounded-2xl border border-[#DCCBB6] shadow-2xl w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="bg-[#3B281A] text-white px-5 py-3.5 flex items-center justify-between gap-3">
          <div className="min-w-0">
            {c ? (
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-xs px-2 py-0.5 rounded bg-white/15">{c.member_code}</span>
                <h2 className="text-base font-extrabold truncate">{c.full_name}</h2>
                <span className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full ${TIER_BADGE[c.tier] || TIER_BADGE.Bronze}`}>
                  {c.tier} {c.order_discount_pct > 0 ? `• -${c.order_discount_pct}%` : ''}
                </span>
                {Boolean(c.is_excluded) && (
                  <span
                    className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-stone-200 text-stone-800"
                    title={t('Nhóm Internal: vẫn tích điểm & phân hạng, không tự cấp E-Voucher', 'Internal group: earns points & tiering, no auto E-Vouchers')}
                  >
                    Internal • {t('Không cấp E-Voucher', 'No E-Voucher')}
                  </span>
                )}
                {Boolean(c.is_jcch) && (
                  <span
                    className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-rose-600 text-white"
                    title={t('Thẻ hội viên Hiệp hội Doanh nghiệp Nhật Bản tại TP.HCM (JCCH — ưu đãi 5%)', 'JCCH Member Card (Japanese Chamber of Commerce HCMC — 5% off)')}
                  >
                    JCCH -5%{c.jcch_company ? ` • ${c.jcch_company}` : ''}
                  </span>
                )}
                <span className="text-xs text-[#E8D8C3] font-mono">{c.phone}</span>
              </div>
            ) : (
              <div className="text-sm font-bold">{t('Đang tải hồ sơ khách hàng...', 'Loading customer profile...')}</div>
            )}
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg hover:bg-white/15 cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        {loading || !c ? (
          <div className="p-10 text-center text-xs text-[#7A6656]">{t('Đang tải dữ liệu...', 'Loading...')}</div>
        ) : (
          <>
            {/* Top Summary Metrics + Progress Bar */}
            <div className="px-5 py-3 bg-[#FFFDF9] border-b border-[#E6DDD1] space-y-2.5">
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs">
                <div
                  className="p-2.5 rounded-xl bg-[#FAF7F2] border border-[#E6DDD1] cursor-help"
                  title={t(
                    `Tổng bill 12 tháng (+VAT): ${fmtVnd(c.spend_12m_incl || 0)}\nTrừ phí giao & lắp đặt: -${fmtVnd(c.service_fee_12m_incl || 0)}\nDoanh thu tính điểm: ${fmtVnd(c.eligible_12m_incl ?? c.spend_12m_incl ?? 0)}\nĐiểm = Làm tròn xuống(Doanh thu tính điểm ÷ 10.000) = ${fmtNum(c.points_12m)} điểm`,
                    `Total 12M bill (+VAT): ${fmtVnd(c.spend_12m_incl || 0)}\nLess delivery/install: -${fmtVnd(c.service_fee_12m_incl || 0)}\nEligible spend: ${fmtVnd(c.eligible_12m_incl ?? c.spend_12m_incl ?? 0)}\nPoints = floor(Eligible ÷ 10,000) = ${fmtNum(c.points_12m)} pts`
                  )}
                >
                  <div className="text-[10.5px] text-[#7A6656]">{t('Điểm 12 tháng', '12M Points')}</div>
                  <div className="text-base font-extrabold text-[#3B281A] font-mono">{fmtNum(c.points_12m)} {t('điểm', 'pts')}</div>
                  <div className="text-[10px] text-[#7A6656]">10.000đ hàng hóa = 1 {t('điểm', 'pt')}</div>
                </div>
                <div className="p-2.5 rounded-xl bg-[#FAF7F2] border border-[#E6DDD1]">
                  <div className="text-[10.5px] text-[#7A6656]">{t('Doanh thu tính điểm 12 tháng (+VAT)', '12M Eligible Rev (+VAT)')}</div>
                  <div className="text-base font-extrabold text-[#234E36] font-mono">{fmtVnd(c.eligible_12m_incl ?? c.spend_12m_incl)}</div>
                  <div className="text-[10px] text-[#7A6656]">
                    {Number(c.service_fee_12m_incl || 0) > 0
                      ? t(`Tổng bill: ${fmtVnd(c.spend_12m_incl)} (-${fmtVnd(c.service_fee_12m_incl)} ship/lắp)`, `Gross: ${fmtVnd(c.spend_12m_incl)} (-${fmtVnd(c.service_fee_12m_incl)} fees)`)
                      : `${t('Chưa VAT:', 'Excl. VAT:')} ${fmtVnd(c.spend_12m_excl)}`}
                  </div>
                </div>
                <div className="p-2.5 rounded-xl bg-[#FAF7F2] border border-[#E6DDD1]">
                  <div className="text-[10.5px] text-[#7A6656]">{t('Tổng đơn & Trọn đời (+VAT)', 'Orders & Lifetime (+VAT)')}</div>
                  <div className="text-base font-extrabold text-[#224B85] font-mono">{fmtNum(c.orders_count)} {t('đơn', 'orders')}</div>
                  <div className="text-[10px] text-[#7A6656]">{fmtVnd(c.eligible_lifetime_incl ?? c.spend_lifetime_incl)} (+VAT)</div>
                </div>
                <div className="p-2.5 rounded-xl bg-[#FAF7F2] border border-[#E6DDD1]">
                  <div className="text-[10.5px] text-[#7A6656]">{t('Ví Voucher', 'Vouchers Wallet')}</div>
                  <div className="text-base font-extrabold text-[#9E5619] font-mono">
                    {c.vouchers_available} {t('khả dụng', 'avail')}
                  </div>
                  <div className="text-[10px] text-[#7A6656]">{c.vouchers_redeemed} {t('đã dùng', 'redeemed')}</div>
                </div>
                <div className="p-2.5 rounded-xl bg-[#FAF7F2] border border-[#E6DDD1]">
                  <div className="text-[10.5px] text-[#7A6656]">{t('Chăm sóc tại nhà', 'Home Care Quota')}</div>
                  <div className="text-base font-extrabold text-[#5D3573] font-mono">
                    {c.home_care_used}/{c.home_care_quota} {t('lần', 'visits')}
                  </div>
                  <div className="text-[10px] text-[#7A6656]">
                    {c.home_care_quota > 0 ? t(`Còn ${c.home_care_remaining} lượt miễn phí`, `${c.home_care_remaining} free left`) : t('Từ hạng Gold', 'Gold & above')}
                  </div>
                </div>
              </div>

              {c.next_tier && (
                <div className="flex flex-wrap items-center gap-3 text-xs">
                  <span className="font-semibold text-[#563C28] inline-flex items-center gap-1">
                    <Sparkles className="w-3.5 h-3.5 text-[#B57335]" />
                    {t(`Tiến độ lên ${c.next_tier}:`, `Progress to ${c.next_tier}:`)} <b>{c.progress_pct}%</b>
                  </span>
                  <div className="flex-1 min-w-[140px] h-2 rounded-full bg-[#EFE6DA] overflow-hidden">
                    <div className="h-full rounded-full bg-[#B57335]" style={{ width: `${c.progress_pct}%` }} />
                  </div>
                  <span className="text-[11px] text-[#7A6656]">
                    {t('Cần thêm', 'Needs')} <b className="font-mono text-[#3B281A]">{fmtNum(c.points_to_next)} {t('điểm', 'pts')}</b> (~{fmtVnd(c.spend_to_next)})
                  </span>
                </div>
              )}
            </div>

            {/* Inner Sub-Tabs */}
            <div className="px-5 pt-2.5 bg-[#FAF7F2] border-b border-[#E6DDD1] flex flex-wrap gap-1.5">
              {[
                { id: 'orders', label: `${t('Lịch sử Đơn hàng (No Slips)', 'Order History')} (${detail.orders.length})`, icon: Receipt },
                { id: 'vouchers', label: `${t('Ví Voucher & Ưu đãi', 'Vouchers')} (${detail.vouchers.length})`, icon: Ticket },
                { id: 'care', label: `${t('Chăm sóc, Quà Tặng & Bảo hành', 'Care, Gifts & Warranty')} (${detail.care_logs.length + detail.warranties.length})`, icon: Award },
                { id: 'profile', label: t('Thông tin Hồ sơ', 'Profile Info'), icon: User },
              ].map(tb => {
                const Icon = tb.icon;
                const active = innerTab === tb.id;
                return (
                  <button
                    key={tb.id}
                    type="button"
                    onClick={() => setInnerTab(tb.id as any)}
                    className={`px-3 py-2 rounded-t-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer border-b-2 transition-colors ${
                      active ? 'bg-white border-[#3B281A] text-[#3B281A]' : 'border-transparent text-[#7A6656] hover:text-[#3B281A]'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    {tb.label}
                  </button>
                );
              })}
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {/* TAB 1: ORDERS */}
              {innerTab === 'orders' && (
                <div className="space-y-3">
                  {canUpdate && (
                    <form onSubmit={handleLinkSlip} className="bg-white rounded-xl border border-[#E6DDD1] p-3 flex flex-wrap items-center gap-2">
                      <Link2 className="w-4 h-4 text-[#224B85] shrink-0" />
                      <input
                        value={newSlipNo}
                        onChange={e => setNewSlipNo(e.target.value)}
                        placeholder={t('Nhập mã hóa đơn POS (VD: 3001020005675) để liên kết...', 'Enter POS Slip No. to link...')}
                        className="flex-1 min-w-[200px] px-2.5 py-1.5 rounded-lg border border-[#E6DDD1] text-xs font-mono"
                      />
                      <select
                        value={newSlipChannel}
                        onChange={e => setNewSlipChannel(e.target.value)}
                        className="px-2.5 py-1.5 rounded-lg border border-[#E6DDD1] text-xs bg-[#FAF7F2]"
                      >
                        {['Store', 'Website', 'Facebook', 'Instagram', 'Zalo OA', 'Referral'].map(ch => (
                          <option key={ch} value={ch}>{ch}</option>
                        ))}
                      </select>
                      <button type="submit" className="px-3 py-1.5 rounded-lg bg-[#224B85] text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer">
                        <Plus className="w-3.5 h-3.5" /> {t('Gắn hóa đơn', 'Link Slip')}
                      </button>
                    </form>
                  )}

                  <div className="bg-white rounded-xl border border-[#E6DDD1] overflow-x-auto">
                    {activeSlipOrder ? (
                      <div className="p-4 space-y-3.5 text-xs">
                        {/* Drill-down Back Header */}
                        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#EFE6D8]">
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => { setActiveSlipOrder(null); setSlipDetail(null); }}
                              className="px-3 py-1.5 rounded-lg bg-[#FAF7F2] hover:bg-[#EFE7DC] border border-[#D6BCA5] text-[#3B281A] font-bold inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              <ArrowLeft className="w-3.5 h-3.5" />
                              {t(`Quay lại Lịch sử Đơn hàng (${detail.orders.length})`, `Back to Order History (${detail.orders.length})`)}
                            </button>
                            <span className="font-mono font-extrabold text-sm text-[#224B85]">
                              {activeSlipOrder.slip_no}
                            </span>
                            {(activeSlipOrder.div_type === 'Return' || activeSlipOrder.net_sales_incl < 0) && (
                              <span className="text-[10px] px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 border border-rose-200 font-bold">
                                Return
                              </span>
                            )}
                            <span className="text-[11px] text-[#7A6656]">
                              {activeSlipOrder.sales_date || '—'} • {activeSlipOrder.channel || 'Store'}
                              {slipDetail?.receipt?.sales_staff ? ` • ${t('Thu ngân:', 'Cashier:')} ${slipDetail.receipt.sales_staff}` : ''}
                            </span>
                          </div>
                          {activeSlipOrder.order_id && (
                            <button
                              type="button"
                              onClick={() => {
                                const url = `${window.location.origin}/#orders?sub=orders&invoice=${encodeURIComponent(activeSlipOrder.slip_no)}`;
                                window.open(url, '_blank', 'noopener');
                              }}
                              className="px-2.5 py-1 rounded-lg bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100 text-[11px] font-bold cursor-pointer"
                            >
                              Shipments ↗
                            </button>
                          )}
                        </div>

                        {/* 4-KPI Invoice Summary Strip */}
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                          <div className="p-2.5 rounded-xl bg-[#FAF7F2] border border-[#E6DDD1]">
                            <div className="text-[10px] text-[#7A6656] font-semibold">Net Sale (excl. Tax)</div>
                            <div className="text-sm font-extrabold font-mono text-[#234E36] mt-0.5">
                              {fmtVnd(slipDetail?.bill_summary?.net_bill_excl_tax ?? activeSlipOrder.net_sales_excl)}
                            </div>
                          </div>
                          <div className="p-2.5 rounded-xl bg-[#FAF7F2] border border-[#E6DDD1]">
                            <div className="text-[10px] text-[#7A6656] font-semibold">{t('Thực trả (+VAT)', 'Total Paid (+VAT)')}</div>
                            <div className="text-sm font-extrabold font-mono text-[#3B281A] mt-0.5">
                              {fmtVnd(slipDetail?.bill_summary?.gross_sales_incl ?? activeSlipOrder.net_sales_incl)}
                            </div>
                            {activeSlipOrder.service_fee_incl > 0 && (
                              <div className="text-[10px] text-[#7A6656]">-{fmtVnd(activeSlipOrder.service_fee_incl)} ship/lắp</div>
                            )}
                          </div>
                          <div className="p-2.5 rounded-xl bg-[#FAF7F2] border border-[#E6DDD1]">
                            <div className="text-[10px] text-[#7A6656] font-semibold">{t('SL sản phẩm', 'Items Qty')}</div>
                            <div className="text-sm font-extrabold font-mono text-[#3B281A] mt-0.5">
                              {fmtNum(slipDetail?.line_items?.reduce((s: number, it: any) => s + Number(it.qty || 0), 0) || activeSlipOrder.items_count || 0)}
                            </div>
                          </div>
                          <div className="p-2.5 rounded-xl bg-[#FAF7F2] border border-[#E6DDD1]">
                            <div className="text-[10px] text-[#7A6656] font-semibold">{t('Giảm giá / Điểm 2027', 'Discount / 2027 Pts')}</div>
                            <div className="text-sm font-extrabold font-mono text-[#B57335] mt-0.5">
                              {activeSlipOrder.is_excluded ? '0 (Internal)' : `${activeSlipOrder.points >= 0 ? '+' : ''}${fmtNum(activeSlipOrder.points)} đ`}
                            </div>
                            {(slipDetail?.bill_summary?.discount_total || 0) > 0 && (
                              <div className="text-[10px] text-amber-800 font-mono">CK: -{fmtVnd(slipDetail.bill_summary.discount_total)}</div>
                            )}
                          </div>
                        </div>

                        {/* Product Line Items Table (same data source as All Transactions) */}
                        <div className="space-y-1.5">
                          <div className="text-[10.5px] font-bold text-[#6e5543] uppercase">
                            {t('Chi tiết sản phẩm hóa đơn (All Transactions • Net excl. Tax)', 'Invoice Product Line Items (All Transactions • Net excl. Tax)')}
                          </div>
                          {loadingSlipDetail ? (
                            <div className="py-8 text-center text-[#7A6656] italic">
                              {t('Đang tải chi tiết sản phẩm hóa đơn...', 'Loading invoice product details...')}
                            </div>
                          ) : slipDetail?.line_items?.length > 0 ? (
                            <div className="overflow-x-auto rounded-xl border border-[#E6DDD1] bg-white">
                              <table className="w-full text-[11px] text-left">
                                <thead>
                                  <tr className="bg-[#FAF7F2] border-b border-[#E6DDD1] text-[#6e5543] text-[10px] uppercase">
                                    <th className="py-2 px-2.5">Barcode</th>
                                    <th className="py-2 px-2.5">{t('Tên sản phẩm', 'Product Name')}</th>
                                    <th className="py-2 px-2.5 text-center">SL</th>
                                    <th className="py-2 px-2.5 text-right">{t('Giá bán', 'Price')}</th>
                                    <th className="py-2 px-2.5 text-right">{t('Giảm giá', 'Discount')}</th>
                                    <th className="py-2 px-2.5 text-right">{t('Sau giảm giá', 'After Disc.')}</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-[#F0E9DF]">
                                  {slipDetail.line_items.map((it: any, idx: number) => (
                                    <tr key={`${it.barcode}-${idx}`} className="hover:bg-[#FAF7F2]">
                                      <td className="py-1.5 px-2.5 font-mono text-[10px] text-[#563C28] whitespace-nowrap">{it.barcode || '—'}</td>
                                      <td className="py-1.5 px-2.5 font-medium text-[#3B281A]">{it.product_name}</td>
                                      <td className="py-1.5 px-2.5 text-center font-mono">{fmtNum(it.qty)}</td>
                                      <td className="py-1.5 px-2.5 text-right font-mono">{it.unit_price > 0 ? fmtVnd(it.unit_price) : '—'}</td>
                                      <td className="py-1.5 px-2.5 text-right font-mono text-amber-800">{it.discount > 0 ? `-${fmtVnd(it.discount)}` : '—'}</td>
                                      <td className={`py-1.5 px-2.5 text-right font-mono font-bold ${it.total_after_discount < 0 ? 'text-rose-700' : 'text-[#234E36]'}`}>
                                        {it.total_after_discount !== 0 ? fmtVnd(it.total_after_discount) : '—'}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                                <tfoot className="bg-[#FBF7F0] border-t-2 border-[#DCCBB6]">
                                  <tr>
                                    <td colSpan={4} className="py-2 px-2.5 font-bold text-[#3B281A] uppercase text-[10px]">
                                      {t('Tổng Bill (Net Sale excl. Tax)', 'Total Bill (Net Sale excl. Tax)')}
                                    </td>
                                    <td className="py-2 px-2.5 text-right font-mono font-bold text-amber-800">
                                      {(slipDetail.bill_summary?.discount_total || 0) > 0 ? `-${fmtVnd(slipDetail.bill_summary.discount_total)}` : '—'}
                                    </td>
                                    <td className="py-2 px-2.5 text-right font-mono text-sm font-extrabold text-[#234E36]">
                                      {fmtVnd(slipDetail.bill_summary?.net_bill_excl_tax ?? activeSlipOrder.net_sales_excl)}
                                    </td>
                                  </tr>
                                </tfoot>
                              </table>
                            </div>
                          ) : slipDetail?.order_items?.length > 0 ? (
                            <div className="overflow-x-auto rounded-xl border border-[#E6DDD1] bg-white">
                              <table className="w-full text-[11px] text-left">
                                <thead>
                                  <tr className="bg-[#FAF7F2] border-b border-[#E6DDD1] text-[#6e5543] text-[10px] uppercase">
                                    <th className="py-2 px-2.5">Barcode</th>
                                    <th className="py-2 px-2.5">{t('Tên sản phẩm', 'Product Name')}</th>
                                    <th className="py-2 px-2.5 text-center">SL</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-[#F0E9DF]">
                                  {slipDetail.order_items.map((it: any, idx: number) => (
                                    <tr key={`${it.barcode}-${idx}`}>
                                      <td className="py-1.5 px-2.5 font-mono text-[10px] text-[#563C28]">{it.barcode || '—'}</td>
                                      <td className="py-1.5 px-2.5 font-medium text-[#3B281A]">{it.product_name}</td>
                                      <td className="py-1.5 px-2.5 text-center font-mono">{fmtNum(it.qty)}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          ) : (
                            <div className="p-4 rounded-xl bg-[#FAF7F2] border border-[#E6DDD1] text-[#7A6656] italic">
                              {activeSlipOrder.items_summary
                                ? `${t('Tóm tắt SP:', 'Items summary:')} ${activeSlipOrder.items_summary}`
                                : t('Chưa có dữ liệu SKU chi tiết từ Journal Transaction_Detail cho hóa đơn này.', 'No detailed SKU rows from Journal Transaction_Detail for this slip yet.')}
                            </div>
                          )}
                        </div>
                      </div>
                    ) : (
                    <table className="w-full text-xs">
                      <thead className="bg-[#FAF7F2] text-[#6e5543] border-b border-[#E6DDD1]">
                        <tr>
                          <th className="px-3 py-2 text-left">{t('Ngày bán', 'Date')}</th>
                          <th className="px-3 py-2 text-left">{t('Mã hóa đơn (Slip)', 'Slip No.')}</th>
                          <th className="px-3 py-2 text-left">{t('Kênh', 'Channel')}</th>
                          <th className="px-3 py-2 text-left">{t('Sản phẩm', 'Items')}</th>
                          <th className="px-3 py-2 text-right">{t('Net Sale (-VAT)', 'Net Sale (-VAT)')}</th>
                          <th className="px-3 py-2 text-right">{t('Thực trả (+VAT)', 'Paid (+VAT)')}</th>
                          <th className="px-3 py-2 text-right">{t('Điểm 2027', '2027 Pts')}</th>
                          <th className="px-3 py-2 text-center">{t('Liên kết', 'Links')}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#F0E8DC]">
                        {detail.orders.length === 0 ? (
                          <tr><td colSpan={8} className="p-6 text-center text-[#7A6656]">{t('Chưa có hóa đơn liên kết.', 'No linked slips yet.')}</td></tr>
                        ) : detail.orders.map((o: any) => (
                          <tr key={o.slip_no} className="hover:bg-[#FAF7F2]">
                            <td className="px-3 py-2 font-mono whitespace-nowrap">{o.sales_date || '—'}</td>
                            <td className="px-3 py-2 font-mono font-bold text-[#224B85] whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => openSlipDetail(o)}
                                className="hover:underline cursor-pointer text-left font-mono font-bold text-[#224B85]"
                                title={t('Bấm để xem chi tiết sản phẩm trong hóa đơn', 'Click to view invoice product details')}
                              >
                                {o.slip_no}
                              </button>
                              {(o.div_type === 'Return' || o.net_sales_incl < 0) && (
                                <span className="ml-1.5 text-[9.5px] px-1.5 py-0.5 rounded bg-rose-100 text-rose-800 border border-rose-200 font-sans font-bold">
                                  Return
                                </span>
                              )}
                              {!o.in_12m && (
                                <span className="ml-1.5 text-[9.5px] px-1.5 py-0.5 rounded bg-stone-100 text-stone-500 font-sans">
                                  &gt;12M
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-2 whitespace-nowrap">{o.channel}</td>
                            <td className="px-3 py-2 max-w-[240px] text-[#563C28]" title={o.items_summary}>
                              <button
                                type="button"
                                onClick={() => openSlipDetail(o)}
                                className="truncate block max-w-full text-left hover:text-[#224B85] hover:underline cursor-pointer"
                              >
                                {o.items_summary || (o.items_count ? `${o.items_count} SP` : '—')}
                              </button>
                              {Boolean(o.is_different_recipient) && o.recipient_name && (
                                <span
                                  className={`inline-block mt-0.5 px-1.5 py-0 rounded text-[10px] font-semibold ${
                                    o.recipient_type === 'GIFT'
                                      ? 'bg-rose-50 text-rose-800 border border-rose-200'
                                      : 'bg-indigo-50 text-indigo-800 border border-indigo-200'
                                  }`}
                                  title={o.gift_message || ''}
                                >
                                  {o.recipient_type === 'GIFT' ? t('Quà tặng:', 'Gift:') : t('Nhận hộ:', 'Proxy:')} {o.recipient_name}
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-2 text-right font-mono font-semibold text-[#234E36]">{fmtVnd(o.net_sales_excl)}</td>
                            <td className="px-3 py-2 text-right font-mono text-[#563C28]">
                              {fmtVnd(o.net_sales_incl)}
                              {o.service_fee_incl > 0 && (
                                <div className="text-[9.5px] text-[#7A6656]">-{fmtVnd(o.service_fee_incl)} ship/lắp</div>
                              )}
                            </td>
                            <td className={`px-3 py-2 text-right font-mono font-extrabold ${o.points < 0 ? 'text-rose-700' : 'text-[#B57335]'}`}>
                              {o.is_excluded ? '0 (Internal)' : `${o.points >= 0 ? '+' : ''}${fmtNum(o.points)}`}
                            </td>
                            <td className="px-3 py-2 text-center whitespace-nowrap">
                              <div className="inline-flex items-center gap-1">
                                {o.order_id && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const url = `${window.location.origin}/#orders?sub=orders&invoice=${encodeURIComponent(o.slip_no)}`;
                                      window.open(url, '_blank', 'noopener');
                                    }}
                                    title={t('Mở đơn hàng trong Shipments Tracking & 3PL ở tab mới', 'Open order in Shipments Tracking & 3PL in a new tab')}
                                    className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100 text-[10px] font-bold cursor-pointer"
                                  >
                                    Shipments ↗
                                  </button>
                                )}
                                {canUpdate && (
                                  <button
                                    type="button"
                                    onClick={() => handleUnlinkSlip(o.slip_no)}
                                    className="p-1 rounded text-rose-600 hover:bg-rose-50 cursor-pointer"
                                    title={t('Gỡ hóa đơn', 'Unlink slip')}
                                  >
                                    <Trash2 className="w-3 h-3" />
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    )}
                  </div>
                </div>
              )}

              {/* TAB 2: VOUCHERS WALLET */}
              {innerTab === 'vouchers' && (
                <div className="space-y-3">
                  {canVoucher && (
                    <div className="bg-white rounded-xl border border-[#E6DDD1] p-3 flex flex-wrap items-center gap-2">
                      <Gift className="w-4 h-4 text-[#B57335]" />
                      <select
                        value={assignVoucherId}
                        onChange={e => setAssignVoucherId(e.target.value)}
                        className="flex-1 min-w-[240px] px-2.5 py-1.5 rounded-lg border border-[#E6DDD1] text-xs bg-[#FAF7F2]"
                      >
                        <option value="">{t('-- Chọn Voucher để cấp riêng cho khách này --', '-- Select Voucher to issue --')}</option>
                        {vouchersCatalog.filter(v => v.active).map(v => (
                          <option key={v.id} value={v.id}>
                            [{v.code}] {v.name} ({v.discount_type === 'PERCENT' ? `-${v.discount_value}%` : `-${fmtVnd(v.discount_value)}`})
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={!assignVoucherId}
                        onClick={handleQuickAssignVoucher}
                        className="px-3 py-1.5 rounded-lg bg-[#3B281A] text-white text-xs font-bold disabled:opacity-40 cursor-pointer"
                      >
                        {t('Cấp Voucher', 'Issue Voucher')}
                      </button>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-1.5">
                    {[
                      { id: 'ALL', label: `${t('Tất cả', 'All')} (${detail.vouchers.length})` },
                      { id: 'Available', label: `${t('Chưa sử dụng', 'Available')} (${detail.vouchers.filter((v: any) => v.status === 'Available').length})` },
                      { id: 'Redeemed', label: `${t('Đã sử dụng', 'Used')} (${detail.vouchers.filter((v: any) => v.status === 'Redeemed').length})` },
                      { id: 'Other', label: `${t('Hết hạn / Thu hồi', 'Expired / Revoked')} (${detail.vouchers.filter((v: any) => v.status !== 'Available' && v.status !== 'Redeemed').length})` },
                    ].map(f => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setVoucherFilter(f.id as any)}
                        className={`px-2.5 py-1 rounded-full text-[11px] font-bold border cursor-pointer transition ${
                          voucherFilter === f.id
                            ? 'bg-[#3B281A] text-white border-[#3B281A]'
                            : 'bg-white text-[#563C28] border-[#E6DDD1] hover:bg-[#FAF7F2]'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>

                  <div className="space-y-2">
                    {(() => {
                      const shownVouchers = detail.vouchers.filter((mv: any) => {
                        if (voucherFilter === 'ALL') return true;
                        if (voucherFilter === 'Available') return mv.status === 'Available';
                        if (voucherFilter === 'Redeemed') return mv.status === 'Redeemed';
                        return mv.status !== 'Available' && mv.status !== 'Redeemed';
                      });
                      if (shownVouchers.length === 0) {
                        return (
                          <div className="bg-white rounded-xl border border-[#E6DDD1] p-6 text-center text-xs text-[#7A6656]">
                            {t('Không có E-Voucher nào phù hợp bộ lọc.', 'No E-Vouchers matching this filter.')}
                          </div>
                        );
                      }
                      return shownVouchers.map((mv: any) => {
                        const isBirthday = mv.voucher_type === 'BIRTHDAY';
                        const statusLabel =
                          mv.status === 'Available' ? t('Chưa sử dụng', 'Available')
                            : mv.status === 'Redeemed' ? t('Đã sử dụng', 'Used')
                              : mv.status === 'Revoked' ? t('Đã thu hồi (Trả hàng)', 'Revoked')
                                : t('Hết hạn', 'Expired');
                        const statusCls =
                          mv.status === 'Available' ? 'bg-emerald-50 text-[#234E36] border border-emerald-200'
                            : mv.status === 'Redeemed' ? 'bg-blue-50 text-[#224B85] border border-blue-200'
                              : mv.status === 'Revoked' ? 'bg-rose-50 text-rose-800 border border-rose-200'
                                : 'bg-stone-100 text-stone-500 border border-stone-200';
                        const conds: string[] = [];
                        if (Number(mv.min_order_vnd) > 0) conds.push(`${t('Đơn từ', 'Min')} ${fmtVnd(mv.min_order_vnd)}`);
                        if (mv.discount_type === 'PERCENT' && Number(mv.max_discount_vnd) > 0) conds.push(`${t('Giảm tối đa', 'Max')} ${fmtVnd(mv.max_discount_vnd)}`);
                        if (mv.exclude_discount_30pct) conds.push(t('Không áp dụng SP giảm ≥ 30%', 'Excl. ≥30% off items'));
                        if (mv.stackable_with_tier) conds.push(t('Cộng dồn ưu đãi hạng', 'Stackable w/ tier'));
                        if (!mv.stackable_with_voucher) conds.push(t('Không chồng voucher khác', 'Non-stackable'));
                        return (
                          <div key={mv.id} className={`bg-white rounded-xl border p-3.5 flex flex-wrap items-center justify-between gap-3 ${isBirthday ? 'border-pink-200 bg-pink-50/20' : 'border-[#E6DDD1]'}`}>
                            <div className="space-y-1 min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-mono text-xs font-extrabold text-[#3B281A]">{mv.serial_code}</span>
                                <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${isBirthday ? 'bg-pink-100 text-pink-800 border border-pink-200' : 'bg-amber-50 text-amber-900 border border-amber-200'}`}>
                                  {isBirthday ? t('🎂 Voucher Sinh nhật', '🎂 Birthday Voucher') : mv.voucher_type === 'TIER_GIFT' ? t('⭐ Quà Hạng 2027', '⭐ Tier Gift') : t('🎟️ Chiến dịch', '🎟️ Campaign')}
                                </span>
                                <span className={`text-[10.5px] px-2 py-0.5 rounded-full font-bold ${statusCls}`}>
                                  {statusLabel}
                                </span>
                              </div>
                              <div className="text-xs font-bold text-[#3B281A]">{mv.voucher_name}</div>
                              <div className="text-[11px] text-[#563C28] flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                                <span>{t('Hạn sử dụng:', 'Valid until:')} <b className="font-mono text-[#3B281A]">{mv.expires_at || '—'}</b></span>
                                <span>• {t('Ngày cấp:', 'Issued:')} <span className="font-mono">{mv.issued_at || '—'}</span></span>
                                {mv.redeemed_slip_no ? <span>• {t('Đã dùng hóa đơn:', 'Redeemed on:')} <b className="font-mono text-[#224B85]">{mv.redeemed_slip_no}</b> ({mv.redeemed_at || ''})</span> : null}
                              </div>
                              {conds.length > 0 && (
                                <div className="text-[10.5px] text-[#7A6656] flex flex-wrap gap-1 pt-0.5">
                                  <span className="font-semibold text-[#563C28]">{t('Điều kiện:', 'Conditions:')}</span>
                                  {conds.map((cd, i) => (
                                    <span key={i} className="px-1.5 py-0.5 rounded bg-[#FAF7F2] border border-[#E6DDD1]">{cd}</span>
                                  ))}
                                </div>
                              )}
                              {(mv.notes || mv.description) && (
                                <div className="text-[10.5px] text-[#7A6656] italic">{mv.notes || mv.description}</div>
                              )}
                            </div>
                            {canVoucher && mv.status === 'Available' && (
                              redeemMvId === mv.id ? (
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <input
                                    value={redeemSlip}
                                    onChange={e => setRedeemSlip(e.target.value)}
                                    placeholder="Slip No."
                                    className="w-36 px-2 py-1 rounded border border-[#E6DDD1] text-xs font-mono"
                                  />
                                  <input
                                    type="number"
                                    value={redeemAmt}
                                    onChange={e => setRedeemAmt(e.target.value)}
                                    placeholder={t('Tiền giảm', 'Discount')}
                                    className="w-28 px-2 py-1 rounded border border-[#E6DDD1] text-xs font-mono"
                                  />
                                  <button type="button" onClick={() => handleRedeem(mv.id)} className="px-2.5 py-1 rounded bg-[#234E36] text-white text-xs font-bold cursor-pointer">
                                    {t('Xác nhận', 'Confirm')}
                                  </button>
                                  <button type="button" onClick={() => setRedeemMvId(null)} className="px-2 py-1 rounded bg-stone-100 text-xs cursor-pointer">
                                    {t('Hủy', 'Cancel')}
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => { setRedeemMvId(mv.id); setRedeemAmt(String(mv.discount_type === 'FIXED' ? mv.discount_value : '')); }}
                                  className="px-3 py-1.5 rounded-lg bg-[#234E36] text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer shrink-0"
                                >
                                  <CheckCircle2 className="w-3.5 h-3.5" /> {t('Đánh dấu đã dùng', 'Redeem')}
                                </button>
                              )
                            )}
                          </div>
                        );
                      });
                    })()}
                  </div>
                </div>
              )}

              {/* TAB 3: HOME FURNITURE CARE, CUSTOMER GIFTS (2 SEPARATE SECTIONS) & WARRANTY LINK */}
              {innerTab === 'care' && (() => {
                const homeCareLogs = detail.care_logs.filter((cl: any) => cl.benefit_type === 'HOME_CARE');
                const giftLogs = detail.care_logs.filter((cl: any) => cl.benefit_type === 'GIFT' || cl.benefit_type === 'TET_GIFT');
                return (
                  <div className="space-y-4">
                    {/* Sub-switcher splitting Chăm sóc Nội thất vs Quà Tặng */}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="inline-flex rounded-xl border border-[#D6BCA5] bg-white p-0.5 text-xs">
                        <button
                          type="button"
                          onClick={() => setCareSubTab('HOME_CARE')}
                          className={`px-3 py-1.5 rounded-lg font-bold inline-flex items-center gap-1.5 cursor-pointer transition ${
                            careSubTab === 'HOME_CARE' ? 'bg-[#5D3573] text-white' : 'text-[#563C28] hover:bg-[#FAF7F2]'
                          }`}
                        >
                          <Wrench className="w-3.5 h-3.5" />
                          {t('Chăm sóc Nội thất', 'Home Furniture Care')} ({homeCareLogs.length})
                        </button>
                        <button
                          type="button"
                          onClick={() => setCareSubTab('GIFT')}
                          className={`px-3 py-1.5 rounded-lg font-bold inline-flex items-center gap-1.5 cursor-pointer transition ${
                            careSubTab === 'GIFT' ? 'bg-[#B57335] text-white' : 'text-[#563C28] hover:bg-[#FAF7F2]'
                          }`}
                        >
                          <Gift className="w-3.5 h-3.5" />
                          {t('Quà Tặng Khách hàng', 'Customer Gifts')} ({giftLogs.length})
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          const url = `${window.location.origin}/#warranty?sub=warranty`;
                          window.open(url, '_blank', 'noopener');
                        }}
                        className="px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-200 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <ShieldCheck className="w-3.5 h-3.5" />
                        {t('Quản lý chi tiết tại Warranty & QC ↗', 'Open Warranty & QC Module ↗')}
                      </button>
                    </div>

                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                      {/* Left Column: Active Section (Chăm sóc Nội thất OR Quà Tặng) */}
                      {careSubTab === 'HOME_CARE' ? (
                        <div className="space-y-3">
                          <div className="flex items-center justify-between">
                            <h4 className="text-xs font-extrabold text-[#5D3573] uppercase tracking-wide flex items-center gap-1.5">
                              <Wrench className="w-3.5 h-3.5" /> {t('Chăm sóc Nội thất tại nhà', 'Home Furniture Care')}
                            </h4>
                            <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-purple-50 text-[#5D3573] border border-purple-200">
                              {t('Định mức năm:', 'Yearly quota:')} {c.home_care_used}/{c.home_care_quota}
                            </span>
                          </div>
                          {canUpdate && (
                            <form onSubmit={e => handleAddCareLog(e, 'HOME_CARE')} className="bg-white rounded-xl border border-[#E6DDD1] p-3 space-y-2 text-xs">
                              <input value={careKtv} onChange={e => setCareKtv(e.target.value)} placeholder={t('Kỹ thuật viên thực hiện...', 'Technician name...')} className="w-full px-2.5 py-1.5 rounded-lg border border-[#E6DDD1]" />
                              <div className="flex gap-2">
                                <input value={careNote} onChange={e => setCareNote(e.target.value)} placeholder={t('Nội dung (siết ốc, kiểm tra gỗ, xử lý vết xước...)', 'Work done (tighten screws, wood polish...)')} className="flex-1 px-2.5 py-1.5 rounded-lg border border-[#E6DDD1]" />
                                <button type="submit" className="px-3 py-1.5 rounded-lg bg-[#5D3573] text-white font-bold cursor-pointer shrink-0">
                                  {t('Ghi nhận', 'Log')}
                                </button>
                              </div>
                            </form>
                          )}
                          <div className="space-y-2">
                            {homeCareLogs.length === 0 ? (
                              <div className="bg-white rounded-xl border border-[#E6DDD1] p-4 text-xs text-[#7A6656]">
                                {t('Chưa có lượt chăm sóc nội thất nào được ghi nhận.', 'No home furniture care visits logged yet.')}
                              </div>
                            ) : homeCareLogs.map((cl: any) => (
                              <div key={cl.id} className="bg-white rounded-xl border border-[#E6DDD1] p-2.5 text-xs flex items-center justify-between">
                                <div>
                                  <div className="font-bold text-[#3B281A]">🛠️ {t('Chăm sóc Nội thất', 'Home Furniture Care')} ({cl.benefit_year})</div>
                                  <div className="text-[11px] text-[#7A6656]">{cl.service_date} {cl.ktv_name ? `• ${cl.ktv_name}` : ''} {cl.notes ? `• ${cl.notes}` : ''}</div>
                                </div>
                                <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-[#234E36] text-[10px] font-bold">{cl.status}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      ) : (
                        <div className="space-y-3">
                          <div className="flex items-center justify-between">
                            <h4 className="text-xs font-extrabold text-[#B57335] uppercase tracking-wide flex items-center gap-1.5">
                              <Gift className="w-3.5 h-3.5" /> {t('Quà Tặng Khách hàng (Tết, Sinh nhật, Tri ân...)', 'Customer Gifts (Tet, Birthday, Appreciation...)')}
                            </h4>
                            <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-amber-50 text-amber-900 border border-amber-200">
                              {giftLogs.length} {t('lần tặng', 'gifts')}
                            </span>
                          </div>
                          {canUpdate && (
                            <form onSubmit={e => handleAddCareLog(e, 'GIFT')} className="bg-white rounded-xl border border-[#E6DDD1] p-3 space-y-2 text-xs">
                              <input value={giftStaff} onChange={e => setGiftStaff(e.target.value)} placeholder={t('Nhân viên phụ trách trao quà...', 'Staff delivering gift...')} className="w-full px-2.5 py-1.5 rounded-lg border border-[#E6DDD1]" />
                              <div className="flex gap-2">
                                <input value={giftNote} onChange={e => setGiftNote(e.target.value)} placeholder={t('Dịp & tên quà (VD: Quà Tết 2027, Quà sinh nhật, Tri ân...)', 'Occasion & gift item...')} className="flex-1 px-2.5 py-1.5 rounded-lg border border-[#E6DDD1]" />
                                <button type="submit" className="px-3 py-1.5 rounded-lg bg-[#B57335] text-white font-bold cursor-pointer shrink-0">
                                  {t('Ghi nhận', 'Log')}
                                </button>
                              </div>
                            </form>
                          )}
                          <div className="space-y-2">
                            {giftLogs.length === 0 ? (
                              <div className="bg-white rounded-xl border border-[#E6DDD1] p-4 text-xs text-[#7A6656]">
                                {t('Chưa có lịch sử Quà Tặng nào cho khách hàng này.', 'No customer gifts logged yet.')}
                              </div>
                            ) : giftLogs.map((cl: any) => (
                              <div key={cl.id} className="bg-white rounded-xl border border-[#E6DDD1] p-2.5 text-xs flex items-center justify-between">
                                <div>
                                  <div className="font-bold text-[#3B281A]">🎁 {t('Quà Tặng', 'Customer Gift')} ({cl.benefit_year})</div>
                                  <div className="text-[11px] text-[#7A6656]">{cl.service_date} {cl.ktv_name ? `• ${cl.ktv_name}` : ''} {cl.notes ? `• ${cl.notes}` : ''}</div>
                                </div>
                                <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-[#234E36] text-[10px] font-bold">{cl.status}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Right Column: Linked Warranty & QC (BM-02) */}
                      <div className="space-y-3">
                        <div className="flex items-center justify-between">
                          <h4 className="text-xs font-extrabold text-[#9A2B26] uppercase tracking-wide flex items-center gap-1.5">
                            <ShieldCheck className="w-3.5 h-3.5" /> {t('Lịch sử Bảo hành (Liên kết Warranty & QC)', 'Warranty History (Linked to Warranty & QC)')}
                          </h4>
                          <span className="text-[10.5px] font-bold text-rose-700">{detail.warranties.length} {t('phiếu', 'tickets')}</span>
                        </div>
                        {detail.warranties.length === 0 ? (
                          <div className="bg-white rounded-xl border border-[#E6DDD1] p-4 text-xs text-[#7A6656] space-y-2">
                            <div>{t('Khách hàng chưa có phiếu bảo hành BM-02 nào.', 'No BM-02 warranty tickets for this customer.')}</div>
                            <button
                              type="button"
                              onClick={() => {
                                const url = `${window.location.origin}/#warranty?sub=warranty`;
                                window.open(url, '_blank', 'noopener');
                              }}
                              className="px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-200 text-[11px] font-bold cursor-pointer"
                            >
                              + {t('Tạo phiếu tại Warranty & QC ↗', 'Create ticket in Warranty & QC ↗')}
                            </button>
                          </div>
                        ) : (
                          <div className="space-y-2">
                            {detail.warranties.map((w: any) => (
                              <div key={w.id} className="bg-white rounded-xl border border-rose-200 p-2.5 text-xs space-y-1">
                                <div className="flex items-center justify-between font-bold gap-2">
                                  <span className="font-mono text-rose-700">{w.ticket_no} {w.invoice_no ? `• ${w.invoice_no}` : ''}</span>
                                  <div className="flex items-center gap-1.5">
                                    <span className="px-1.5 py-0.5 rounded bg-rose-50 text-rose-800 text-[10px]">{w.status}</span>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const url = `${window.location.origin}/#warranty?sub=warranty`;
                                        window.open(url, '_blank', 'noopener');
                                      }}
                                      className="px-1.5 py-0.5 rounded bg-[#3B281A] text-white text-[10px] font-bold cursor-pointer"
                                    >
                                      Warranty ↗
                                    </button>
                                  </div>
                                </div>
                                <div className="text-[#563C28]">{w.product_name} — {w.issue_desc}</div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* TAB 4: EDITABLE PROFILE */}
              {innerTab === 'profile' && (
                <form onSubmit={handleSaveProfile} className="bg-white rounded-xl border border-[#E6DDD1] p-4 space-y-3 text-xs">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block font-semibold text-[#6e5543] mb-1">{t('Họ và tên *', 'Full Name *')}</label>
                      <input value={form.full_name} onChange={e => setForm({ ...form, full_name: e.target.value })} required className="w-full px-2.5 py-1.5 rounded-lg border border-[#E6DDD1]" />
                    </div>
                    <div>
                      <label className="block font-semibold text-[#6e5543] mb-1">{t('SĐT chính (ID Tài khoản) *', 'Primary Phone *')}</label>
                      <input value={form.phone} onChange={e => setForm({ ...form, phone: e.target.value })} required className="w-full px-2.5 py-1.5 rounded-lg border border-[#E6DDD1] font-mono" />
                    </div>
                    <div>
                      <label className="block font-semibold text-[#6e5543] mb-1">{t('SĐT phụ', 'Alt Phone(s)')}</label>
                      <input value={form.alt_phones} onChange={e => setForm({ ...form, alt_phones: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg border border-[#E6DDD1] font-mono" />
                    </div>
                    <div>
                      <label className="block font-semibold text-[#6e5543] mb-1">{t('Ngày sinh (YYYY-MM-DD)', 'Birthday')}</label>
                      <input type="date" value={form.birthday} onChange={e => setForm({ ...form, birthday: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg border border-[#E6DDD1]" />
                    </div>
                    <div>
                      <label className="block font-semibold text-[#6e5543] mb-1">Email</label>
                      <input type="email" value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg border border-[#E6DDD1]" />
                    </div>
                    <div>
                      <label className="block font-semibold text-[#6e5543] mb-1">{t('Giới tính', 'Gender')}</label>
                      <select value={form.gender} onChange={e => setForm({ ...form, gender: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg border border-[#E6DDD1] bg-white">
                        <option value="">—</option>
                        <option value="Nữ">{t('Nữ', 'Female')}</option>
                        <option value="Nam">{t('Nam', 'Male')}</option>
                        <option value="Khác">{t('Khác', 'Other')}</option>
                      </select>
                    </div>
                    <div>
                      <label className="block font-semibold text-[#6e5543] mb-1">{t('Khu vực / Tỉnh thành', 'Area / City')}</label>
                      <input value={form.area} onChange={e => setForm({ ...form, area: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg border border-[#E6DDD1]" />
                    </div>
                    <div>
                      <label className="block font-semibold text-[#6e5543] mb-1">{t('Kênh nguồn', 'Source Channel')}</label>
                      <select value={form.source_channel} onChange={e => setForm({ ...form, source_channel: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg border border-[#E6DDD1] bg-white">
                        {['Store', 'Website', 'Facebook', 'Instagram', 'Zalo OA', 'Referral', 'Internal'].map(ch => (
                          <option key={ch} value={ch}>{ch}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block font-semibold text-[#6e5543] mb-1">{t('Nhãn phân nhóm (Tags)', 'Tags')}</label>
                      <input value={form.tags} onChange={e => setForm({ ...form, tags: e.target.value })} placeholder="VIP, Nội thất lớn, Khách kỹ tính..." className="w-full px-2.5 py-1.5 rounded-lg border border-[#E6DDD1]" />
                    </div>
                  </div>
                  <div>
                    <label className="block font-semibold text-[#6e5543] mb-1">{t('Địa chỉ giao hàng', 'Address')}</label>
                    <input value={form.address} onChange={e => setForm({ ...form, address: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg border border-[#E6DDD1]" />
                  </div>
                  <div>
                    <label className="block font-semibold text-[#6e5543] mb-1">{t('Ghi chú chăm sóc', 'Care Notes')}</label>
                    <textarea rows={2} value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg border border-[#E6DDD1]" />
                  </div>
                  {/* JCCH Card Section (Japanese Chamber of Commerce HCMC - 5% Partner Discount) */}
                  <div className="p-3 rounded-xl bg-rose-50/60 border border-rose-200/80 space-y-2">
                    <label className="inline-flex items-center gap-2 font-bold text-rose-900 cursor-pointer">
                      <input type="checkbox" checked={Boolean(form.is_jcch)} onChange={e => setForm({ ...form, is_jcch: e.target.checked })} />
                      <span>{t('Khách có Thẻ hội viên JCCH (Hiệp hội DN Nhật Bản tại TP.HCM — ưu đãi 5%)', 'Holds JCCH Member Card (Japanese Chamber of Commerce HCMC — 5% off)')}</span>
                    </label>
                    {form.is_jcch && (
                      <div>
                        <label className="block text-[11px] font-semibold text-rose-800 mb-1">
                          {t('Doanh nghiệp hội viên JCCH / Ghi chú thẻ (tùy chọn)', 'JCCH Member Company / Card Note (optional)')}
                        </label>
                        <input
                          value={form.jcch_company || ''}
                          onChange={e => setForm({ ...form, jcch_company: e.target.value })}
                          placeholder={t('VD: Kohnan Vietnam, Aeon, nhân viên / gia đình hội viên JCCH...', 'e.g., Kohnan Vietnam, JCCH member staff/family...')}
                          className="w-full px-2.5 py-1.5 rounded-lg border border-rose-200 bg-white text-xs"
                        />
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-4 pt-1">
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input type="checkbox" checked={form.marketing_opt_in} onChange={e => setForm({ ...form, marketing_opt_in: e.target.checked })} />
                      <span>{t('Đồng ý nhận tin ưu đãi Marketing (Điều 10)', 'Marketing Opt-in (Rule #10)')}</span>
                    </label>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer text-rose-700">
                      <input type="checkbox" checked={form.is_excluded} onChange={e => setForm({ ...form, is_excluded: e.target.checked })} />
                      <span>{t('Nhóm Internal (Vẫn tích điểm & phân hạng, không tự cấp E-Voucher)', 'Internal Group (Earns points & tiering, no auto E-Vouchers)')}</span>
                    </label>
                  </div>
                  <div className="flex items-center justify-between pt-2 border-t border-[#EFE6DA]">
                    {canDelete ? (
                      <button type="button" onClick={handleDeleteCustomer} className="px-3 py-1.5 rounded-lg bg-rose-50 text-rose-700 border border-rose-200 font-bold cursor-pointer">
                        {t('Xóa hồ sơ', 'Delete Member')}
                      </button>
                    ) : <div />}
                    {canUpdate && (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={enriching}
                          onClick={handleEnrichFromInsight}
                          className="px-3 py-1.5 rounded-lg border border-blue-200 bg-blue-50 text-[#224B85] font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                          title={t('Chỉ trích lọc chọn lọc Giới tính, Độ tuổi, Tag dịp mua & Mức độ hài lòng từ Customer Insight (khớp qua No Slip)', 'Selectively extract Gender, Age, Occasion Tags & CSAT from Customer Insight')}
                        >
                          <Sparkles className="w-3.5 h-3.5" /> {enriching ? t('Đang trích lọc...', 'Enriching...') : t('Làm giàu chọn lọc từ Insight', 'Enrich from Insight')}
                        </button>
                        <button type="submit" disabled={saving} className="px-4 py-1.5 rounded-lg bg-[#3B281A] text-white font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50">
                          <Save className="w-3.5 h-3.5" /> {saving ? t('Đang lưu...', 'Saving...') : t('Lưu thay đổi', 'Save Changes')}
                        </button>
                      </div>
                    )}
                  </div>
                </form>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
