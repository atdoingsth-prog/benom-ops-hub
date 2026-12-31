import React, { useEffect, useState } from 'react';
import {
  ArrowUpRight, Globe, Plus, RefreshCw, Save, Search, ShoppingBag, Store, Truck, X,
} from 'lucide-react';
import { apiGet, apiSend, AuthUser, canDo, fmtNum, fmtVnd, NavIntent } from '../api';
import { useI18n } from '../i18n';

interface Props {
  user: AuthUser;
  onToast: (msg: string, tone?: 'ok' | 'err') => void;
  onNavigate?: (tab: string, intent?: NavIntent) => void;
}

export default function AllTransactionsOrdersPanel({ user, onToast, onNavigate }: Props) {
  const { t } = useI18n();
  const canEdit = canDo(user, 'orders', 'update') || canDo(user, 'sales', 'update') || canDo(user, 'orders', 'create');

  const [orderKind, setOrderKind] = useState<'ALL' | 'DELIVERY' | 'NON_DELIVERY'>('ALL');
  const [channelFilter, setChannelFilter] = useState<'ALL' | 'Online' | 'Offline'>('ALL');
  const [platformFilter, setPlatformFilter] = useState<string>('ALL');
  const [storeFilter, setStoreFilter] = useState<'ALL' | '3001' | '1001'>('ALL');
  const [month, setMonth] = useState<string>('');
  const [q, setQ] = useState<string>('');
  const [limit, setLimit] = useState<number>(60);

  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [newChannelName, setNewChannelName] = useState('');
  const [showAddChannel, setShowAddChannel] = useState(false);

  // Detail / Edit Modal State
  const [selectedRow, setSelectedRow] = useState<any | null>(null);
  const [modalDraft, setModalDraft] = useState({ channel: 'Offline', online_platform: '', sales_care_staff: '', order_type_override: '', is_delivery: false, note: '' });
  const [custDraft, setCustDraft] = useState({
    phone: '',
    full_name: '',
    email: '',
    birthday: '',
    address: '',
    area: 'HCM',
    tags: '',
    notes: '',
    is_jcch: false,
    jcch_company: '',
    is_excluded: false, // false = Customer, true = Internal
  });
  const [matchedMemberCode, setMatchedMemberCode] = useState<string>('');
  const [savingModal, setSavingModal] = useState(false);
  const [slipDetail, setSlipDetail] = useState<any | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const load = async (force = false) => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        order_kind: orderKind,
        channel: channelFilter,
        platform: platformFilter,
        store: storeFilter,
        q,
        limit: String(limit),
      });
      if (month) qs.set('month', month);
      const res = await apiGet(`/api/orders/all-transactions?${qs.toString()}`, { cacheMs: 120000, force });
      setData(res);
    } catch (err: any) {
      onToast(err.message, 'err');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const timer = setTimeout(() => { load(); }, q ? 250 : 0);
    return () => clearTimeout(timer);
  }, [orderKind, channelFilter, platformFilter, storeFilter, month, q, limit]); // eslint-disable-line react-hooks/exhaustive-deps

  const openOrderModal = (row: any) => {
    setSelectedRow(row);
    setModalDraft({
      channel: row.channel || 'Offline',
      online_platform: row.online_platform || '',
      sales_care_staff: row.sales_care_staff || '',
      order_type_override: row.order_type_override || '',
      is_delivery: Boolean(row.is_delivery),
      note: row.note || '',
    });
    setSlipDetail(null);
    setMatchedMemberCode('');
    setCustDraft({
      phone: '',
      full_name: '',
      email: '',
      birthday: '',
      address: '',
      area: 'HCM',
      tags: '',
      notes: '',
      is_jcch: false,
      jcch_company: '',
      is_excluded: false,
    });
    setLoadingDetail(true);
    apiGet(`/api/delivery-tracking/${encodeURIComponent(row.slip_no)}/detail`, { cacheMs: 20000 })
      .then((res: any) => {
        setSlipDetail(res);
        setMatchedMemberCode(res?.member?.member_code || '');
        setCustDraft({
          phone: res?.member?.phone || res?.order?.customer_phone || '',
          full_name: res?.member?.full_name || res?.order?.customer_name || '',
          email: res?.member?.email || '',
          birthday: res?.member?.birthday || '',
          address: res?.member?.address || res?.order?.address || '',
          area: res?.member?.area || res?.order?.region || 'HCM',
          tags: res?.member?.tags || '',
          notes: res?.member?.notes || '',
          is_jcch: Boolean(res?.member?.is_jcch),
          jcch_company: res?.member?.jcch_company || '',
          is_excluded: Boolean(res?.member?.is_excluded),
        });
      })
      .catch(() => setSlipDetail(null))
      .finally(() => setLoadingDetail(false));
  };

  const lookupExistingMemberByPhone = async (rawPhone: string) => {
    const clean = rawPhone.replace(/\D/g, '');
    if (clean.length < 8) return;
    try {
      const res = await apiGet(`/api/membership/lookup-phone?phone=${encodeURIComponent(rawPhone.trim())}`);
      if (res?.member) {
        const m = res.member;
        setMatchedMemberCode(m.member_code || '');
        setCustDraft(prev => ({
          ...prev,
          full_name: m.full_name || prev.full_name,
          email: m.email || prev.email,
          birthday: m.birthday || prev.birthday,
          address: m.address || prev.address,
          area: m.area || prev.area || 'HCM',
          tags: m.tags || prev.tags,
          notes: m.notes || prev.notes,
          is_jcch: Boolean(m.is_jcch),
          jcch_company: m.jcch_company || prev.jcch_company,
          is_excluded: Boolean(m.is_excluded),
        }));
      }
    } catch { /* ignore */ }
  };

  const jumpToOperations = async (row: any) => {
    let targetOrderId = row.order_id;
    // Auto-create order in Operations if this Delivery Order has not been pushed yet
    if (!targetOrderId && row.slip_no) {
      try {
        const res = await apiSend(`/api/delivery-tracking/${encodeURIComponent(row.slip_no)}/push-to-order`, 'POST', {
          customer_name: selectedRow?.slip_no === row.slip_no ? (custDraft.full_name.trim() || undefined) : undefined,
          customer_phone: selectedRow?.slip_no === row.slip_no ? (custDraft.phone.trim() || undefined) : undefined,
          address: selectedRow?.slip_no === row.slip_no ? (custDraft.address.trim() || undefined) : undefined,
        });
        if (res?.order_id) {
          targetOrderId = res.order_id;
          setData((prev: any) => prev ? ({
            ...prev,
            rows: (prev.rows || []).map((r: any) => r.slip_no === row.slip_no ? { ...r, order_id: res.order_id } : r),
          }) : prev);
        }
      } catch { /* fallback to open Operations directly */ }
    }
    const params = new URLSearchParams();
    params.set('sub', 'orders');
    params.set('invoice', String(row.slip_no || ''));
    if (targetOrderId) params.set('orderId', String(targetOrderId));
    const url = `${window.location.origin}${window.location.pathname}#orders?${params.toString()}`;
    window.open(url, '_blank', 'noopener');
  };

  const updateMeta = async (
    row: any,
    patch: { channel?: string; online_platform?: string; sales_care_staff?: string; order_type_override?: string; is_delivery?: boolean; note?: string },
    closeAfter = false
  ) => {
    const nextChannel = patch.channel ?? row.channel ?? 'Offline';
    const nextPlatform = nextChannel === 'Online'
      ? (patch.online_platform ?? row.online_platform ?? '')
      : '';
    const nextStaff = patch.sales_care_staff ?? row.sales_care_staff ?? '';
    const nextNote = patch.note ?? row.note ?? '';
    const autoDel = Boolean(row.auto_is_delivery);
    let nextOverride = row.order_type_override || '';
    let nextIsDelivery = Boolean(row.is_delivery);
    if (patch.order_type_override !== undefined) {
      nextOverride = patch.order_type_override;
      nextIsDelivery = nextOverride === 'DELIVERY' ? true : nextOverride === 'NON_DELIVERY' ? false : autoDel;
    } else if (patch.is_delivery !== undefined) {
      nextIsDelivery = Boolean(patch.is_delivery);
      nextOverride = nextIsDelivery === autoDel ? '' : (nextIsDelivery ? 'DELIVERY' : 'NON_DELIVERY');
    }
    const prevIsDelivery = Boolean(row.is_delivery);
    const prevChannel = row.channel || 'Offline';
    try {
      await apiSend(`/api/orders/meta/${encodeURIComponent(row.slip_no)}`, 'PUT', {
        channel: nextChannel,
        online_platform: nextPlatform,
        sales_care_staff: nextStaff,
        order_type_override: nextOverride,
        note: nextNote,
      });
      setData((prev: any) => {
        if (!prev) return prev;
        const nextRows = (prev.rows || []).map((r: any) => r.slip_no === row.slip_no
          ? {
              ...r,
              channel: nextChannel,
              online_platform: nextPlatform,
              sales_care_staff: nextStaff,
              order_type_override: nextOverride,
              is_delivery: nextIsDelivery,
              note: nextNote,
            }
          : r);
        const delDelta = (nextIsDelivery ? 1 : 0) - (prevIsDelivery ? 1 : 0);
        const onDelta = (nextChannel === 'Online' ? 1 : 0) - (prevChannel === 'Online' ? 1 : 0);
        const curSum = prev.summary || {};
        return {
          ...prev,
          rows: nextRows,
          summary: {
            ...curSum,
            delivery_count: Math.max(0, (curSum.delivery_count || 0) + delDelta),
            non_delivery_count: Math.max(0, (curSum.non_delivery_count || 0) - delDelta),
            online_count: Math.max(0, (curSum.online_count || 0) + onDelta),
            offline_count: Math.max(0, (curSum.offline_count || 0) - onDelta),
          },
        };
      });
      if (selectedRow?.slip_no === row.slip_no) {
        setSelectedRow((prev: any) => prev ? ({
          ...prev,
          channel: nextChannel,
          online_platform: nextPlatform,
          sales_care_staff: nextStaff,
          order_type_override: nextOverride,
          is_delivery: nextIsDelivery,
          note: nextNote,
        }) : prev);
      }
      onToast(
        delDeltaMsg(prevIsDelivery, nextIsDelivery, row.slip_no, t),
        'ok'
      );
      if (closeAfter) setSelectedRow(null);
    } catch (err: any) {
      onToast(err.message, 'err');
    }
  };

  const delDeltaMsg = (prevDel: boolean, nextDel: boolean, slipNo: string, tr: typeof t) => {
    if (prevDel !== nextDel) {
      return nextDel
        ? tr(`Đã chuyển đơn ${slipNo} sang Delivery (Thao tác → Shipments)`, `Switched ${slipNo} to Delivery (Action → Shipments)`)
        : tr(`Đã chuyển đơn ${slipNo} sang Non-Delivery`, `Switched ${slipNo} to Non-Delivery`);
    }
    return tr(`Đã lưu cập nhật đơn ${slipNo}`, `Saved updates for ${slipNo}`);
  };

  const handleSaveModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRow) return;
    setSavingModal(true);
    try {
      await updateMeta(selectedRow, modalDraft, false);
      const cleanPhone = custDraft.phone.replace(/\D/g, '');
      if (cleanPhone.length >= 8) {
        const res = await apiSend('/api/membership/assign-slip-customer', 'POST', {
          slip_no: selectedRow.slip_no,
          phone: custDraft.phone.trim(),
          full_name: custDraft.full_name.trim(),
          email: custDraft.email.trim(),
          birthday: custDraft.birthday.trim(),
          address: custDraft.address.trim(),
          area: custDraft.area.trim() || 'HCM',
          tags: custDraft.tags.trim(),
          notes: custDraft.notes.trim(),
          is_jcch: Boolean(custDraft.is_jcch),
          jcch_company: custDraft.is_jcch ? custDraft.jcch_company.trim() : '',
          is_excluded: Boolean(custDraft.is_excluded),
          channel: modalDraft.channel === 'Online' ? (modalDraft.online_platform || 'Website') : 'Store',
          is_delivery: Boolean(modalDraft.is_delivery),
        });
        const vNote = res.vouchers_issued > 0
          ? ` (+${res.vouchers_issued} E-Voucher)`
          : res.vouchers_revoked > 0
            ? ` (Thu hồi ${res.vouchers_revoked} E-Voucher)`
            : '';
        onToast(
          t(
            `Đã đồng bộ ${res.member_code} (${res.full_name}) • Nhóm ${res.tier}${vNote}${res.created_order ? ' • Đã tạo đơn bên Shipments' : res.synced_order ? ' • Đã cập nhật Shipments' : ''}`,
            `Synced ${res.member_code} (${res.full_name}) • Tier ${res.tier}${vNote}${res.created_order ? ' • Created Shipments order' : res.synced_order ? ' • Synced Shipments' : ''}`
          )
        );
      }
      setSelectedRow(null);
    } catch (err: any) {
      onToast(err.message, 'err');
    } finally {
      setSavingModal(false);
    }
  };

  const addCustomChannel = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newChannelName.trim();
    if (!name) return;
    try {
      const res = await apiSend('/api/orders/channels', 'POST', { name });
      setData((prev: any) => prev ? ({ ...prev, online_platforms: res.online_platforms }) : prev);
      setNewChannelName('');
      setShowAddChannel(false);
      onToast(t(`Đã thêm kênh Online "${name}"!`, `Added online channel "${name}"!`));
    } catch (err: any) {
      onToast(err.message, 'err');
    }
  };

  const s = data?.summary || {};
  const platforms: string[] = data?.online_platforms || ['Website', 'Instagram', 'Facebook', 'Zalo OA'];
  const staffOptions: string[] = data?.staff_options || [];

  return (
    <div className="space-y-4">
      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <button type="button" onClick={() => setOrderKind('ALL')} className={`text-left rounded-xl p-3 border cursor-pointer ${orderKind === 'ALL' ? 'bg-[#3B281A] text-white border-[#3B281A]' : 'bg-white border-[#E6DDD1] text-[#3B281A]'}`}>
          <div className="text-[10px] opacity-80 font-semibold">{t('Tổng đơn Transaction', 'All Transactions')}</div>
          <div className="text-lg font-extrabold mt-0.5">{fmtNum(s.total || 0)}</div>
          <div className="text-[10px] opacity-80">{fmtVnd(s.total_net_excl || 0)} (excl.)</div>
        </button>
        <button type="button" onClick={() => setOrderKind('DELIVERY')} className={`text-left rounded-xl p-3 border cursor-pointer ${orderKind === 'DELIVERY' ? 'bg-[#224B85] text-white border-[#224B85]' : 'bg-white border-[#E6DDD1] text-[#3B281A]'}`}>
          <div className="text-[10px] opacity-80 font-semibold inline-flex items-center gap-1"><Truck className="w-3 h-3" /> Delivery Orders</div>
          <div className="text-lg font-extrabold mt-0.5">{fmtNum(s.delivery_count || 0)}</div>
        </button>
        <button type="button" onClick={() => setOrderKind('NON_DELIVERY')} className={`text-left rounded-xl p-3 border cursor-pointer ${orderKind === 'NON_DELIVERY' ? 'bg-[#234E36] text-white border-[#234E36]' : 'bg-white border-[#E6DDD1] text-[#3B281A]'}`}>
          <div className="text-[10px] opacity-80 font-semibold inline-flex items-center gap-1"><ShoppingBag className="w-3 h-3" /> Non-Delivery Orders</div>
          <div className="text-lg font-extrabold mt-0.5">{fmtNum(s.non_delivery_count || 0)}</div>
        </button>
        <button type="button" onClick={() => setChannelFilter(channelFilter === 'Online' ? 'ALL' : 'Online')} className={`text-left rounded-xl p-3 border cursor-pointer ${channelFilter === 'Online' ? 'bg-indigo-700 text-white border-indigo-700' : 'bg-white border-[#E6DDD1] text-[#3B281A]'}`}>
          <div className="text-[10px] opacity-80 font-semibold inline-flex items-center gap-1"><Globe className="w-3 h-3" /> {t('Kênh Online', 'Online')}</div>
          <div className="text-lg font-extrabold mt-0.5">{fmtNum(s.online_count || 0)}</div>
        </button>
        <button type="button" onClick={() => setChannelFilter(channelFilter === 'Offline' ? 'ALL' : 'Offline')} className={`text-left rounded-xl p-3 border cursor-pointer ${channelFilter === 'Offline' ? 'bg-[#8F4F1B] text-white border-[#8F4F1B]' : 'bg-white border-[#E6DDD1] text-[#3B281A]'}`}>
          <div className="text-[10px] opacity-80 font-semibold inline-flex items-center gap-1"><Store className="w-3 h-3" /> {t('Kênh Offline', 'Offline')}</div>
          <div className="text-lg font-extrabold mt-0.5">{fmtNum(s.offline_count || 0)}</div>
        </button>
      </div>

      {/* Filters Toolbar */}
      <div className="bg-white border border-[#E6DDD1] rounded-xl p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <select value={month || data?.month || ''} onChange={e => setMonth(e.target.value)} className="px-2.5 py-1.5 rounded-lg bg-[#3B281A] text-white font-bold cursor-pointer">
            <option value="ALL">{t('Tất cả tháng', 'All Months')}</option>
            {(data?.available_months || []).map((m: string) => <option key={m} value={m}>{m}</option>)}
          </select>
          <select value={storeFilter} onChange={e => setStoreFilter(e.target.value as any)} className="px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white font-semibold cursor-pointer">
            <option value="ALL">{t('Mọi cửa hàng', 'All Stores')}</option>
            <option value="3001">Store 3001 (Parkson)</option>
            <option value="1001">Store 1001 (Aeon BT)</option>
          </select>
          <select value={channelFilter} onChange={e => { setChannelFilter(e.target.value as any); setPlatformFilter('ALL'); }} className="px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white font-semibold cursor-pointer">
            <option value="ALL">{t('Toàn bộ đơn hàng (Online + Offline)', 'All Channels')}</option>
            <option value="Online">Online</option>
            <option value="Offline">Offline</option>
          </select>
          <select value={orderKind} onChange={e => setOrderKind(e.target.value as any)} className="px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white font-semibold cursor-pointer">
            <option value="ALL">{t('Tất cả (Delivery + Non-Delivery)', 'All Types (Delivery + Non-Delivery)')}</option>
            <option value="DELIVERY">Delivery Orders</option>
            <option value="NON_DELIVERY">Non-Delivery Orders</option>
          </select>
          {channelFilter === 'Online' && (
            <select value={platformFilter} onChange={e => setPlatformFilter(e.target.value)} className="px-2.5 py-1.5 rounded-lg border border-indigo-300 bg-indigo-50 text-indigo-900 font-semibold cursor-pointer">
              <option value="ALL">{t('Mọi kênh Online', 'All Platforms')}</option>
              {platforms.map(p => <option key={p} value={p}>{p}</option>)}
            </select>
          )}
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#7A6656] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input value={q} onChange={e => setQ(e.target.value)} placeholder={t('Tìm số bill, khách, NV...', 'Search slip, customer, staff...')} className="pl-8 pr-3 py-1.5 rounded-lg border border-[#D6BCA5] bg-[#FAF7F2] w-48" />
          </div>
        </div>
        <div className="flex items-center gap-2">
          {canEdit && (
            <button type="button" onClick={() => setShowAddChannel(v => !v)} className="px-2.5 py-1.5 rounded-lg bg-indigo-50 border border-indigo-200 text-indigo-900 font-semibold inline-flex items-center gap-1 cursor-pointer">
              <Plus className="w-3.5 h-3.5" /> {t('Thêm kênh Online', 'Add Platform')}
            </button>
          )}
          <button type="button" onClick={() => load(true)} className="p-1.5 rounded-lg border border-[#D6BCA5] bg-white cursor-pointer">
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {showAddChannel && (
        <form onSubmit={addCustomChannel} className="bg-indigo-50/70 border border-indigo-200 rounded-xl p-3 flex flex-wrap items-center gap-2 text-xs">
          <input
            required
            value={newChannelName}
            onChange={e => setNewChannelName(e.target.value)}
            placeholder={t('Nhập tên kênh mới (vd: TikTok Shop, Shopee, Hotline...)', 'New channel name (e.g. TikTok Shop, Shopee...)')}
            className="px-3 py-1.5 rounded-lg border border-indigo-300 bg-white w-72"
          />
          <button type="submit" className="px-3 py-1.5 rounded-lg bg-indigo-700 text-white font-bold cursor-pointer">{t('Lưu kênh', 'Save')}</button>
          <button type="button" onClick={() => setShowAddChannel(false)} className="px-2.5 py-1.5 rounded-lg bg-white border border-indigo-200 cursor-pointer">{t('Đóng', 'Close')}</button>
        </form>
      )}

      {/* Table */}
      <div className="bg-white rounded-xl border border-[#E6DDD1] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead>
              <tr className="bg-[#FAF7F2] border-b border-[#E6DDD1] text-[#6e5543] text-[10px] uppercase">
                <th className="py-2.5 px-3">Slip No. / Store</th>
                <th className="py-2.5 px-3">{t('Ngày / Giờ', 'Date')}</th>
                <th className="py-2.5 px-3 text-center">{t('Phân loại', 'Order Type')}</th>
                <th className="py-2.5 px-3 text-right">{t('SL SP', 'Items')}</th>
                <th className="py-2.5 px-3 text-right">{t('Net Sale (excl. Tax)', 'Net Sale (excl. Tax)')}</th>
                <th className="py-2.5 px-3">{t('Kênh bán (Channel)', 'Channel')}</th>
                <th className="py-2.5 px-3">{t('Nền tảng Online', 'Online Platform')}</th>
                <th className="py-2.5 px-3">{t('NV Sale chăm sóc', 'Sales Rep')}</th>
                <th className="py-2.5 px-3 text-center">{t('Thao tác', 'Action')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F0E9DF]">
              {(data?.rows || []).map((row: any) => (
                <tr key={row.slip_no} className="hover:bg-[#FAF7F2]">
                  <td className="py-2 px-3">
                    <button
                      type="button"
                      onClick={() => openOrderModal(row)}
                      className="font-mono font-bold text-[#224B85] hover:underline cursor-pointer inline-flex items-center gap-1"
                      title={t('Bấm để xem & chỉnh sửa chi tiết đơn hàng', 'Click to view & edit order details')}
                    >
                      {row.slip_no}
                    </button>
                    <div className="text-[10px] text-[#7A6656]">Store {row.store_code} • POS {row.pos_terminal}</div>
                  </td>
                  <td className="py-2 px-3 whitespace-nowrap">{row.sales_date} <span className="text-[#8C7A6B]">({row.hour}h)</span></td>
                  <td className="py-2 px-3 text-center whitespace-nowrap">
                    <select
                      disabled={!canEdit}
                      value={row.is_delivery ? 'DELIVERY' : 'NON_DELIVERY'}
                      onChange={e => updateMeta(row, { is_delivery: e.target.value === 'DELIVERY' })}
                      title={row.order_type_override
                        ? t('Đã điều chỉnh tay (khác tự động theo phí ship)', 'Manually overridden (differs from shipping-fee detection)')
                        : t('Tự động nhận diện theo phí ship — bấm để đổi thuộc tính', 'Auto-detected from shipping fee — click to change')}
                      className={`px-2 py-1 rounded-full text-[10px] font-bold border cursor-pointer disabled:cursor-not-allowed ${
                        row.is_delivery
                          ? 'bg-blue-50 text-[#224B85] border-blue-200'
                          : 'bg-emerald-50 text-[#234E36] border-emerald-200'
                      }`}
                    >
                      <option value="NON_DELIVERY">Non-Delivery</option>
                      <option value="DELIVERY">Delivery</option>
                    </select>
                  </td>
                  <td className="py-2 px-3 text-right font-mono">{fmtNum(row.items)}</td>
                  <td className="py-2 px-3 text-right font-mono font-bold text-[#3B281A]">{fmtVnd(row.net_sales_excl)}</td>
                  <td className="py-2 px-3">
                    <select
                      disabled={!canEdit}
                      value={row.channel || 'Offline'}
                      onChange={e => updateMeta(row, { channel: e.target.value })}
                      className={`px-2 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer ${row.channel === 'Online' ? 'bg-indigo-50 border-indigo-300 text-indigo-900' : 'bg-white border-[#D6BCA5] text-[#3B281A]'}`}
                    >
                      <option value="Offline">Offline</option>
                      <option value="Online">Online</option>
                    </select>
                  </td>
                  <td className="py-2 px-3">
                    {row.channel === 'Online' ? (
                      <select
                        disabled={!canEdit}
                        value={row.online_platform || ''}
                        onChange={e => {
                          if (e.target.value === '__ADD_NEW__') {
                            setShowAddChannel(true);
                            return;
                          }
                          updateMeta(row, { online_platform: e.target.value });
                        }}
                        className="px-2 py-1 rounded-lg border border-indigo-200 bg-white text-[11px] cursor-pointer"
                      >
                        <option value="">{t('-- Chọn kênh --', '-- Select --')}</option>
                        {platforms.map(p => <option key={p} value={p}>{p}</option>)}
                        <option value="__ADD_NEW__">{t('+ Thêm kênh khác...', '+ Add new...')}</option>
                      </select>
                    ) : <span className="text-[11px] text-[#A89888]">—</span>}
                  </td>
                  <td className="py-2 px-3">
                    <select
                      disabled={!canEdit}
                      value={row.sales_care_staff || ''}
                      onChange={e => updateMeta(row, { sales_care_staff: e.target.value })}
                      className="px-2 py-1 rounded-lg border border-[#D6BCA5] bg-white text-[11px] max-w-[170px] cursor-pointer"
                    >
                      <option value="">{t('-- Chọn NV Sale --', '-- Assign Staff --')}</option>
                      {staffOptions.map(n => <option key={n} value={n}>{n}</option>)}
                    </select>
                  </td>
                  <td className="py-2 px-3 text-center whitespace-nowrap">
                    <div className="inline-flex items-center justify-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => openOrderModal(row)}
                        className="px-2 py-1 rounded-lg bg-[#FAF7F2] border border-[#D6BCA5] text-[#3B281A] text-[10px] font-semibold hover:bg-[#EFE6D8] cursor-pointer"
                      >
                        {t('Chi tiết', 'Details')}
                      </button>
                      {row.is_delivery && (
                        <button
                          type="button"
                          onClick={() => jumpToOperations(row)}
                          className="px-2 py-1 rounded-lg bg-blue-50 border border-blue-200 text-[#224B85] text-[10px] font-bold hover:bg-blue-100 inline-flex items-center gap-0.5 cursor-pointer"
                          title={t('Mở thông tin giao hàng & lắp đặt bên Shipments Tracking & 3PL ở tab mới', 'Open Delivery & Install in Shipments Tracking & 3PL (new tab)')}
                        >
                          Shipments <ArrowUpRight className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {(data?.total_filtered || 0) > (data?.rows?.length || 0) && (
          <div className="p-3 bg-[#FAF7F2] border-t border-[#E6DDD1] text-center">
            <button type="button" onClick={() => setLimit(l => l + 60)} className="px-4 py-1.5 rounded-lg border border-[#D6BCA5] bg-white text-xs font-bold text-[#3B281A] hover:bg-[#F3ECE0] cursor-pointer">
              {t(`Tải thêm (${data.rows.length} / ${data.total_filtered})`, `Load more (${data.rows.length} / ${data.total_filtered})`)}
            </button>
          </div>
        )}
      </div>

      {/* Editable Order Detail Popup Modal */}
      {selectedRow && (
        <div
          className="fixed inset-0 z-[60] bg-black/55 backdrop-blur-[1px] flex items-center justify-center p-3 sm:p-5"
          onClick={() => setSelectedRow(null)}
        >
          <div
            className="bg-[#FFFDF9] border border-[#DCCBB6] rounded-2xl shadow-2xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden"
            onClick={e => e.stopPropagation()}
          >
            {/* Header */}
            <div className="px-5 py-3.5 bg-[#FBF7F0] border-b border-[#E6DAC8] flex items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-base font-extrabold text-[#224B85]">{selectedRow.slip_no}</span>
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${selectedRow.is_delivery ? 'bg-blue-50 text-[#224B85] border border-blue-200' : 'bg-emerald-50 text-[#234E36] border border-emerald-200'}`}>
                    {selectedRow.is_delivery ? 'Delivery Order' : 'Non-Delivery Order'}
                  </span>
                </div>
                <div className="text-[11px] text-[#7A6656] mt-0.5">
                  Store {selectedRow.store_code} • POS {selectedRow.pos_terminal} • {selectedRow.sales_date} ({selectedRow.hour}h) • {t('Thu ngân:', 'Cashier:')} {selectedRow.pos_cashier || '—'}
                </div>
              </div>
              <button type="button" onClick={() => setSelectedRow(null)} className="p-1.5 rounded-lg hover:bg-[#EFE6D8] cursor-pointer">
                <X className="w-4 h-4 text-[#6A5646]" />
              </button>
            </div>

            {/* Body */}
            <form onSubmit={handleSaveModal} className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
              {/* Summary Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="bg-[#FBF7F0] border border-[#EFE6D8] rounded-xl p-2.5">
                  <div className="text-[10px] text-[#7A6656]">Net Sale (excl. Tax)</div>
                  <div className="text-sm font-extrabold text-[#234E36] mt-0.5">{fmtVnd(selectedRow.net_sales_excl)}</div>
                </div>
                <div className="bg-[#FBF7F0] border border-[#EFE6D8] rounded-xl p-2.5">
                  <div className="text-[10px] text-[#7A6656]">{t('Giá gồm VAT', 'Gross (incl.)')}</div>
                  <div className="text-sm font-extrabold text-[#3B281A] mt-0.5">{fmtVnd(selectedRow.net_sales_incl)}</div>
                </div>
                <div className="bg-[#FBF7F0] border border-[#EFE6D8] rounded-xl p-2.5">
                  <div className="text-[10px] text-[#7A6656]">{t('SL sản phẩm', 'Items')}</div>
                  <div className="text-sm font-extrabold text-[#3B281A] mt-0.5">{fmtNum(selectedRow.items)}</div>
                </div>
                <div className="bg-[#FBF7F0] border border-[#EFE6D8] rounded-xl p-2.5">
                  <div className="text-[10px] text-[#7A6656]">{t('Giảm giá / CK', 'Discount')}</div>
                  <div className="text-sm font-extrabold text-amber-800 mt-0.5">{selectedRow.disc_on_total > 0 ? fmtVnd(selectedRow.disc_on_total) : '—'}</div>
                </div>
              </div>

              {/* Delivery Order Link Banner */}
              {selectedRow.is_delivery && (
                <div className="bg-blue-50/85 border border-blue-200 rounded-xl p-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="space-y-0.5 text-blue-950">
                    <div className="font-bold flex items-center gap-1.5">
                      <Truck className="w-4 h-4 text-[#224B85]" />
                      {t('Đơn hàng có Giao hàng & Lắp đặt', 'Delivery & Installation Order')}
                    </div>
                    <div className="text-[11px] opacity-90">
                      {selectedRow.customer_name && <><b>{selectedRow.customer_name}</b> • </>}
                      {selectedRow.carrier && <>{t('ĐVVC:', 'Carrier:')} <b>{selectedRow.carrier}</b> • </>}
                      {selectedRow.order_status && <>{t('Trạng thái:', 'Status:')} <b>{selectedRow.order_status}</b></>}
                    </div>
                  </div>
                  {onNavigate && (
                    <button
                      type="button"
                      onClick={() => jumpToOperations(selectedRow)}
                      className="px-3 py-1.5 rounded-lg bg-[#224B85] text-white font-bold hover:bg-[#1a3a68] inline-flex items-center gap-1 cursor-pointer"
                    >
                      {t('Xem bên Shipments', 'Open in Shipments')} <ArrowUpRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              )}

              {/* Editable Fields */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <div className="sm:col-span-2">
                  <label className="block text-[10px] font-bold text-[#6e5543] uppercase mb-1">
                    {t('Phân loại đơn hàng (Order Type)', 'Order Type')}
                  </label>
                  <select
                    disabled={!canEdit}
                    value={modalDraft.is_delivery ? 'DELIVERY' : 'NON_DELIVERY'}
                    onChange={e => {
                      const nextDel = e.target.value === 'DELIVERY';
                      const autoDel = Boolean(selectedRow.auto_is_delivery);
                      setModalDraft(d => ({
                        ...d,
                        is_delivery: nextDel,
                        order_type_override: nextDel === autoDel ? '' : (nextDel ? 'DELIVERY' : 'NON_DELIVERY'),
                      }));
                    }}
                    className={`w-full px-3 py-2 rounded-lg border font-bold ${modalDraft.is_delivery ? 'bg-blue-50 border-blue-300 text-[#224B85]' : 'bg-emerald-50 border-emerald-300 text-[#234E36]'}`}
                  >
                    <option value="NON_DELIVERY">Non-Delivery Order</option>
                    <option value="DELIVERY">Delivery Order</option>
                  </select>
                  <div className="text-[10.5px] text-[#7A6656] mt-1">
                    {t(
                      'Mẹo: Đơn không freeship hoặc không có dòng phí ship trong hóa đơn có thể chỉnh tay sang Delivery — cột Thao tác sẽ tự hiện nút Shipments.',
                      'Tip: Orders without a shipping fee line can be switched manually to Delivery — the Action column switches to Shipments automatically.'
                    )}
                  </div>
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-[#6e5543] uppercase mb-1">{t('Kênh bán (Channel)', 'Channel')}</label>
                  <select
                    disabled={!canEdit}
                    value={modalDraft.channel}
                    onChange={e => setModalDraft(d => ({ ...d, channel: e.target.value, online_platform: e.target.value === 'Online' ? d.online_platform : '' }))}
                    className="w-full px-3 py-2 rounded-lg border border-[#D6BCA5] bg-white font-semibold"
                  >
                    <option value="Offline">Offline</option>
                    <option value="Online">Online</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-[#6e5543] uppercase mb-1">{t('Nền tảng Online', 'Online Platform')}</label>
                  <select
                    disabled={!canEdit || modalDraft.channel !== 'Online'}
                    value={modalDraft.online_platform}
                    onChange={e => {
                      if (e.target.value === '__ADD_NEW__') { setShowAddChannel(true); return; }
                      setModalDraft(d => ({ ...d, online_platform: e.target.value }));
                    }}
                    className="w-full px-3 py-2 rounded-lg border border-[#D6BCA5] bg-white font-semibold disabled:opacity-50"
                  >
                    <option value="">{modalDraft.channel === 'Online' ? t('-- Chọn kênh Online --', '-- Select Platform --') : '—'}</option>
                    {platforms.map(p => <option key={p} value={p}>{p}</option>)}
                    <option value="__ADD_NEW__">{t('+ Thêm kênh khác...', '+ Add new...')}</option>
                  </select>
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-[10px] font-bold text-[#6e5543] uppercase mb-1">{t('Nhân viên Sale chăm sóc', 'Assigned Sales Rep')}</label>
                  <select
                    disabled={!canEdit}
                    value={modalDraft.sales_care_staff}
                    onChange={e => setModalDraft(d => ({ ...d, sales_care_staff: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-[#D6BCA5] bg-white font-semibold"
                  >
                    <option value="">{t('-- Chọn NV Sale --', '-- Assign Staff --')}</option>
                    {staffOptions.map(n => <option key={n} value={n}>{n}</option>)}
                  </select>
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-[10px] font-bold text-[#6e5543] uppercase mb-1">{t('Ghi chú đơn hàng', 'Order Note')}</label>
                  <textarea
                    rows={2}
                    disabled={!canEdit}
                    value={modalDraft.note}
                    onChange={e => setModalDraft(d => ({ ...d, note: e.target.value }))}
                    placeholder={t('Nhập ghi chú chăm sóc khách hàng, mã vận đơn hoặc yêu cầu đặc biệt...', 'Add customer follow-up notes, tracking info, or special requests...')}
                    className="w-full px-3 py-2 rounded-lg border border-[#D6BCA5] bg-white"
                  />
                </div>
              </div>

              {/* Customer Info Block — Full CRM Profile (Syncs Membership Customer Directory & Operations Shipments) */}
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="text-[11px] font-extrabold text-[#234E36] uppercase">
                      {t('Thông tin Khách hàng (Đồng bộ Membership & Shipments)', 'Customer Profile (Syncs Membership & Shipments)')}
                    </div>
                    {(matchedMemberCode || slipDetail?.member?.member_code) && (
                      <span className="px-2 py-0.5 rounded-full bg-[#234E36] text-white text-[10px] font-bold font-mono">
                        ✓ {matchedMemberCode || slipDetail?.member?.member_code}
                      </span>
                    )}
                  </div>
                  {/* 2 Toggle Checkboxes: Customer vs Internal */}
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={!canEdit}
                      onClick={() => setCustDraft(c => ({ ...c, is_excluded: false }))}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer inline-flex items-center gap-1.5 ${
                        !custDraft.is_excluded
                          ? 'bg-[#234E36] text-white border-[#234E36]'
                          : 'bg-white text-[#563C28] border-[#D6BCA5] hover:bg-[#FAF7F2]'
                      }`}
                    >
                      <span className={`w-3 h-3 rounded-sm border flex items-center justify-center text-[9px] ${!custDraft.is_excluded ? 'bg-white text-[#234E36] border-white' : 'border-[#9C8877]'}`}>
                        {!custDraft.is_excluded ? '✓' : ''}
                      </span>
                      Customer
                    </button>
                    <button
                      type="button"
                      disabled={!canEdit}
                      onClick={() => setCustDraft(c => ({ ...c, is_excluded: true }))}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer inline-flex items-center gap-1.5 ${
                        custDraft.is_excluded
                          ? 'bg-[#3B281A] text-white border-[#3B281A]'
                          : 'bg-white text-[#563C28] border-[#D6BCA5] hover:bg-[#FAF7F2]'
                      }`}
                    >
                      <span className={`w-3 h-3 rounded-sm border flex items-center justify-center text-[9px] ${custDraft.is_excluded ? 'bg-white text-[#3B281A] border-white' : 'border-[#9C8877]'}`}>
                        {custDraft.is_excluded ? '✓' : ''}
                      </span>
                      Internal
                    </button>
                  </div>
                </div>

                {/* Row 1: Phone, Full Name, Area */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[10px] font-bold text-[#6e5543] mb-0.5">
                      {t('Số điện thoại * (Định danh)', 'Phone Number * (ID)')}
                    </label>
                    <input
                      disabled={!canEdit}
                      value={custDraft.phone}
                      onChange={e => setCustDraft(c => ({ ...c, phone: e.target.value }))}
                      onBlur={e => lookupExistingMemberByPhone(e.target.value)}
                      placeholder="09xxxxxxxx"
                      className="w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white font-mono text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-[#6e5543] mb-0.5">
                      {t('Họ và tên *', 'Full Name *')}
                    </label>
                    <input
                      disabled={!canEdit}
                      value={custDraft.full_name}
                      onChange={e => setCustDraft(c => ({ ...c, full_name: e.target.value }))}
                      placeholder={t('VD: Anh Minh / Chị Lan...', 'e.g. Mr. Minh / Ms. Lan...')}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-[#6e5543] mb-0.5">
                      {t('Khu vực', 'Area')}
                    </label>
                    <input
                      disabled={!canEdit}
                      value={custDraft.area}
                      onChange={e => setCustDraft(c => ({ ...c, area: e.target.value }))}
                      placeholder="HCM, Bình Dương, Hà Nội..."
                      className="w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white text-xs"
                    />
                  </div>
                </div>

                {/* Row 2: Email, Birthday, Delivery Address */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[10px] font-bold text-[#6e5543] mb-0.5">Email</label>
                    <input
                      type="email"
                      disabled={!canEdit}
                      value={custDraft.email}
                      onChange={e => setCustDraft(c => ({ ...c, email: e.target.value }))}
                      placeholder="name@email.com"
                      className="w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-[#6e5543] mb-0.5">
                      {t('Ngày sinh', 'Birthday')}
                    </label>
                    <input
                      type="date"
                      disabled={!canEdit}
                      value={custDraft.birthday}
                      onChange={e => setCustDraft(c => ({ ...c, birthday: e.target.value }))}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-[#6e5543] mb-0.5">
                      {t('Địa chỉ giao hàng', 'Delivery Address')}
                    </label>
                    <input
                      disabled={!canEdit}
                      value={custDraft.address}
                      onChange={e => setCustDraft(c => ({ ...c, address: e.target.value }))}
                      placeholder={t('Số nhà, đường, quận/huyện...', 'Street, ward, district...')}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white text-xs"
                    />
                  </div>
                </div>

                {/* Row 3: Tags + JCCH Card */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 items-end">
                  <div>
                    <label className="block text-[10px] font-bold text-[#6e5543] mb-0.5">
                      {t('Nhãn phân nhóm (Tags)', 'Customer Tags')}
                    </label>
                    <input
                      disabled={!canEdit}
                      value={custDraft.tags}
                      onChange={e => setCustDraft(c => ({ ...c, tags: e.target.value }))}
                      placeholder={t('VD: VIP, Kiến trúc sư, Chung cư, Quà tặng...', 'e.g. VIP, Architect, Condo, Gift...')}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white text-xs"
                    />
                  </div>
                  <div className="rounded-lg border border-rose-200 bg-rose-50/60 px-2.5 py-1.5 space-y-1">
                    <label className="flex items-center gap-1.5 text-[11px] font-bold text-rose-900 cursor-pointer">
                      <input
                        type="checkbox"
                        disabled={!canEdit}
                        checked={custDraft.is_jcch}
                        onChange={e => setCustDraft(c => ({ ...c, is_jcch: e.target.checked }))}
                      />
                      <span>{t('Thẻ Hội viên JCCH (-5%)', 'JCCH Member Card (-5%)')}</span>
                    </label>
                    {custDraft.is_jcch && (
                      <input
                        disabled={!canEdit}
                        value={custDraft.jcch_company}
                        onChange={e => setCustDraft(c => ({ ...c, jcch_company: e.target.value }))}
                        placeholder={t('Tên doanh nghiệp hội viên JCCH...', 'JCCH member company name...')}
                        className="w-full px-2 py-1 rounded border border-rose-200 bg-white text-[11px]"
                      />
                    )}
                  </div>
                </div>

                {/* Row 4: Customer Tracking Notes */}
                <div>
                  <label className="block text-[10px] font-bold text-[#6e5543] mb-0.5">
                    {t('Ghi chú theo dõi khách hàng (Membership)', 'Customer Follow-up Notes (Membership)')}
                  </label>
                  <input
                    disabled={!canEdit}
                    value={custDraft.notes}
                    onChange={e => setCustDraft(c => ({ ...c, notes: e.target.value }))}
                    placeholder={t('Sở thích nội thất, lưu ý chăm sóc, lịch hẹn liên hệ lại...', 'Furniture preferences, care notes, follow-up reminders...')}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white text-xs"
                  />
                </div>

                <div className="text-[10.5px] text-[#563C28]">
                  {custDraft.is_excluded
                    ? t('Đang chọn Internal: lưu vào nhóm Internal (không tích điểm, không cấp voucher) và đồng bộ sang Membership & Shipments.', 'Internal selected: saves to Internal group (no points/vouchers) and syncs to Membership & Shipments.')
                    : t('Kênh bán hàng phía trên tự động lưu vào hồ sơ khách. Bấm Lưu để đồng bộ ngay sang Membership (Customer Directory) và Operations (Shipments).', 'Sales channel above is saved automatically. Click Save to sync immediately to Membership (Customer Directory) and Operations (Shipments).')}
                </div>
              </div>

              {/* Line Items Table (barcode, name, price, discount, total after discount, bill total) */}
              <div className="pt-2 border-t border-[#EFE6D8] space-y-2">
                <div className="text-[10px] font-bold text-[#6e5543] uppercase">
                  {t('Chi tiết sản phẩm (Net excl. Tax)', 'Product Line Items (Net excl. Tax)')}
                </div>
                {loadingDetail ? (
                  <div className="text-[#8C7A6B] italic">{t('Đang tải chi tiết SKU...', 'Loading SKU items...')}</div>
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
                        {(slipDetail.bill_summary?.truncated_extra_count || 0) > 0 && (
                          <tr className="bg-amber-50/60">
                            <td colSpan={6} className="py-1.5 px-2.5 text-[10px] text-amber-900 italic">
                              {t(
                                `+ ${slipDetail.bill_summary.truncated_extra_count} dòng sản phẩm khác (bản tóm tắt cũ chỉ lưu 4 dòng đầu — nạp lại Journal Transaction_Detail để lưu đầy đủ 100%).`,
                                `+ ${slipDetail.bill_summary.truncated_extra_count} additional items (older summary capped at 4 items — re-import Journal Transaction_Detail for full breakdown).`
                              )}
                            </td>
                          </tr>
                        )}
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
                            {fmtVnd(slipDetail.bill_summary?.net_bill_excl_tax ?? selectedRow.net_sales_excl)}
                          </td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                ) : (
                  <div className="text-[#8C7A6B] italic text-[11px]">
                    {t('Chưa có dữ liệu SKU chi tiết cho hóa đơn này (cần nạp Journal Transaction_Detail).', 'No SKU detail loaded yet for this slip.')}
                  </div>
                )}
              </div>

              {/* Footer Buttons */}
              <div className="pt-3 border-t border-[#E6DAC8] flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedRow(null)}
                  className="px-4 py-2 rounded-lg border border-[#D6BCA5] bg-white font-semibold text-[#3B281A] hover:bg-[#FAF7F2] cursor-pointer"
                >
                  {t('Đóng', 'Close')}
                </button>
                {canEdit && (
                  <button
                    type="submit"
                    disabled={savingModal}
                    className="px-4 py-2 rounded-lg bg-[#234E36] text-white font-bold hover:bg-[#1b3d2a] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                  >
                    <Save className="w-3.5 h-3.5" />
                    {savingModal ? t('Đang lưu...', 'Saving...') : t('Lưu cập nhật', 'Save Changes')}
                  </button>
                )}
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
