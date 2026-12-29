import React, { useEffect, useState } from 'react';
import {
  Award, CheckCircle2, Gift, Link2, Plus, Receipt, Save, ShieldCheck, Sparkles, Ticket, Trash2, User, Wrench, X,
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

  // Quick assign voucher
  const [assignVoucherId, setAssignVoucherId] = useState('');

  // Redeem inline
  const [redeemMvId, setRedeemMvId] = useState<number | null>(null);
  const [redeemSlip, setRedeemSlip] = useState('');
  const [redeemAmt, setRedeemAmt] = useState('');

  // Home care log
  const [careType, setCareType] = useState<'HOME_CARE' | 'TET_GIFT'>('HOME_CARE');
  const [careKtv, setCareKtv] = useState('');
  const [careNote, setCareNote] = useState('');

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

  const handleAddCareLog = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiSend(`/api/membership/customers/${memberId}/care-logs`, 'POST', {
        benefit_type: careType,
        ktv_name: careKtv,
        notes: careNote,
      });
      onToast(t('Đã ghi nhận quyền lợi chăm sóc.', 'Care benefit logged.'));
      setCareKtv('');
      setCareNote('');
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
                <div className="p-2.5 rounded-xl bg-[#FAF7F2] border border-[#E6DDD1]">
                  <div className="text-[10.5px] text-[#7A6656]">{t('Điểm 12 tháng', '12M Points')}</div>
                  <div className="text-base font-extrabold text-[#3B281A] font-mono">{fmtNum(c.points_12m)} đ</div>
                  <div className="text-[10px] text-[#7A6656]">10k = 1 {t('điểm', 'pt')}</div>
                </div>
                <div className="p-2.5 rounded-xl bg-[#FAF7F2] border border-[#E6DDD1]">
                  <div className="text-[10.5px] text-[#7A6656]">{t('Chi tiêu 12T (incl.)', '12M Spend (incl.)')}</div>
                  <div className="text-base font-extrabold text-[#234E36] font-mono">{fmtVnd(c.spend_12m_incl)}</div>
                  <div className="text-[10px] text-[#7A6656]">{t('Excl. VAT:', 'Excl. VAT:')} {fmtVnd(c.spend_12m_excl)}</div>
                </div>
                <div className="p-2.5 rounded-xl bg-[#FAF7F2] border border-[#E6DDD1]">
                  <div className="text-[10.5px] text-[#7A6656]">{t('Tổng đơn & DT trọn đời', 'Orders & Lifetime')}</div>
                  <div className="text-base font-extrabold text-[#224B85] font-mono">{fmtNum(c.orders_count)} {t('đơn', 'ord')}</div>
                  <div className="text-[10px] text-[#7A6656]">{fmtVnd(c.spend_lifetime_excl)} (-VAT)</div>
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

              {c.next_tier && !c.is_excluded && (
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
                { id: 'care', label: `${t('Chăm sóc Nội thất & Bảo hành', 'Home Care & Warranty')} (${detail.care_logs.length + detail.warranties.length})`, icon: Award },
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
                              {o.slip_no}
                              {!o.in_12m && (
                                <span className="ml-1.5 text-[9.5px] px-1.5 py-0.5 rounded bg-stone-100 text-stone-500 font-sans">
                                  &gt;12M
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-2 whitespace-nowrap">{o.channel}</td>
                            <td className="px-3 py-2 max-w-[240px] text-[#563C28]" title={o.items_summary}>
                              <div className="truncate">{o.items_summary || (o.items_count ? `${o.items_count} SP` : '—')}</div>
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
                            <td className="px-3 py-2 text-right font-mono font-extrabold text-[#B57335]">
                              {o.is_excluded ? '0 (Loại trừ)' : `+${fmtNum(o.points)}`}
                            </td>
                            <td className="px-3 py-2 text-center whitespace-nowrap">
                              <div className="inline-flex items-center gap-1">
                                {o.order_id && onNavigate && (
                                  <button
                                    type="button"
                                    onClick={() => { onClose(); onNavigate('orders', { subTab: 'orders', openOrderId: o.order_id }); }}
                                    className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-bold cursor-pointer"
                                  >
                                    Ops ↗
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

                  <div className="space-y-2">
                    {detail.vouchers.length === 0 ? (
                      <div className="bg-white rounded-xl border border-[#E6DDD1] p-6 text-center text-xs text-[#7A6656]">
                        {t('Khách hàng chưa có Voucher nào trong ví.', 'No vouchers in customer wallet yet.')}
                      </div>
                    ) : detail.vouchers.map((mv: any) => (
                      <div key={mv.id} className="bg-white rounded-xl border border-[#E6DDD1] p-3 flex flex-wrap items-center justify-between gap-3">
                        <div className="space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-xs font-extrabold text-[#3B281A]">{mv.serial_code}</span>
                            <span className={`text-[10.5px] px-2 py-0.5 rounded-full font-bold ${
                              mv.status === 'Available' ? 'bg-emerald-50 text-[#234E36] border border-emerald-200'
                                : mv.status === 'Redeemed' ? 'bg-blue-50 text-[#224B85] border border-blue-200'
                                  : 'bg-stone-100 text-stone-500'
                            }`}>
                              {mv.status}
                            </span>
                          </div>
                          <div className="text-xs font-semibold text-[#563C28]">{mv.voucher_name}</div>
                          <div className="text-[11px] text-[#7A6656]">
                            {t('Đơn tối thiểu:', 'Min order:')} <b>{fmtVnd(mv.min_order_vnd)}</b> • {t('HSD:', 'Expires:')} <b className="font-mono">{mv.expires_at || '—'}</b>
                            {mv.redeemed_slip_no ? <> • {t('Đã dùng đơn:', 'Used on:')} <b className="font-mono text-[#224B85]">{mv.redeemed_slip_no}</b></> : null}
                          </div>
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
                              className="px-3 py-1.5 rounded-lg bg-[#234E36] text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" /> {t('Đánh dấu đã dùng', 'Redeem')}
                            </button>
                          )
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* TAB 3: HOME FURNITURE CARE & WARRANTY (No raw 5W+1H dump) */}
              {innerTab === 'care' && (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  {/* Home Furniture Care & Tet Gift */}
                  <div className="space-y-3">
                    <h4 className="text-xs font-extrabold text-[#3B281A] uppercase tracking-wide flex items-center gap-1.5">
                      <Wrench className="w-3.5 h-3.5 text-[#5D3573]" /> {t('Chăm sóc Nội thất tại nhà (Gold/Diamond) & Quà Tết', 'Home Furniture Care & Tet Gift Log')}
                    </h4>
                    {canUpdate && (
                      <form onSubmit={handleAddCareLog} className="bg-white rounded-xl border border-[#E6DDD1] p-3 space-y-2 text-xs">
                        <div className="grid grid-cols-2 gap-2">
                          <select value={careType} onChange={e => setCareType(e.target.value as any)} className="px-2 py-1.5 rounded-lg border border-[#E6DDD1] bg-[#FAF7F2]">
                            <option value="HOME_CARE">{t('Chăm sóc nội thất miễn phí', 'Free Home Furniture Care')}</option>
                            <option value="TET_GIFT">{t('Quà Tết Thành viên', 'Member Tet Gift')}</option>
                          </select>
                          <input value={careKtv} onChange={e => setCareKtv(e.target.value)} placeholder={t('KTV / NV thực hiện', 'Staff / Technician')} className="px-2 py-1.5 rounded-lg border border-[#E6DDD1]" />
                        </div>
                        <div className="flex gap-2">
                          <input value={careNote} onChange={e => setCareNote(e.target.value)} placeholder={t('Ghi chú (siết ốc, xử lý xước, giao quà...)', 'Notes...')} className="flex-1 px-2 py-1.5 rounded-lg border border-[#E6DDD1]" />
                          <button type="submit" className="px-3 py-1.5 rounded-lg bg-[#5D3573] text-white font-bold cursor-pointer">
                            {t('Ghi nhận', 'Log')}
                          </button>
                        </div>
                      </form>
                    )}
                    <div className="space-y-2">
                      {detail.care_logs.length === 0 ? (
                        <div className="bg-white rounded-xl border border-[#E6DDD1] p-4 text-xs text-[#7A6656]">
                          {t('Chưa có lượt chăm sóc nội thất hoặc quà Tết nào được ghi nhận.', 'No care visits or Tet gifts logged yet.')}
                        </div>
                      ) : detail.care_logs.map((cl: any) => (
                        <div key={cl.id} className="bg-white rounded-xl border border-[#E6DDD1] p-2.5 text-xs flex items-center justify-between">
                          <div>
                            <div className="font-bold text-[#3B281A]">
                              {cl.benefit_type === 'TET_GIFT' ? t('🎁 Quà Tết', '🎁 Tet Gift') : t('🛠️ Chăm sóc nội thất', '🛠️ Home Furniture Care')} ({cl.benefit_year})
                            </div>
                            <div className="text-[11px] text-[#7A6656]">{cl.service_date} {cl.ktv_name ? `• ${cl.ktv_name}` : ''} {cl.notes ? `• ${cl.notes}` : ''}</div>
                          </div>
                          <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-[#234E36] text-[10px] font-bold">{cl.status}</span>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Warranty BM-02 History */}
                  <div className="space-y-3">
                    <h4 className="text-xs font-extrabold text-[#9A2B26] uppercase tracking-wide flex items-center gap-1.5">
                      <ShieldCheck className="w-3.5 h-3.5" /> {t('Lịch sử Bảo hành BM-02', 'BM-02 Warranty History')}
                    </h4>
                    {detail.warranties.length === 0 ? (
                      <div className="bg-white rounded-xl border border-[#E6DDD1] p-4 text-xs text-[#7A6656]">
                        {t('Khách hàng chưa có phiếu bảo hành BM-02 nào.', 'No BM-02 warranty tickets for this customer.')}
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {detail.warranties.map((w: any) => (
                          <div key={w.id} className="bg-white rounded-xl border border-rose-200 p-2.5 text-xs">
                            <div className="flex items-center justify-between font-bold">
                              <span className="font-mono text-rose-700">{w.ticket_no}</span>
                              <span>{w.status}</span>
                            </div>
                            <div className="text-[#563C28] mt-0.5">{w.product_name} — {w.issue_desc}</div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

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
                      <span>{t('Loại trừ xét hạng (B2B / Sỉ / Nội bộ — Điều 9)', 'Exclude from Tiering (B2B / Staff — Rule #9)')}</span>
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
