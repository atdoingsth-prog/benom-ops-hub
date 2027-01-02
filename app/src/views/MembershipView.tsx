import React, { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import {
  ArrowDownRight, ArrowUpDown, ArrowUpRight, Award, BookOpen, Cake, Crown, Download, Edit3, Gift,
  LayoutDashboard, Plus, Printer, RefreshCw, RotateCcw, Save, Search, Send, Sparkles, Ticket, Trash2, Users, Wrench, X,
} from 'lucide-react';
import { apiGet, apiSend, AuthUser, canDo, fmtNum, fmtVnd, NavIntent } from '../api';
import { useI18n } from '../i18n';
import { readSavedTab, writeSavedTab } from '../utils/tabPersistence';
import SubModuleLauncher, { SubModuleHeaderBar, SubModuleTile } from '../components/SubModuleLauncher';
import DateRangePicker from '../components/DateRangePicker';

const MembershipCharts = lazy(() => import('../components/MembershipCharts'));
const MembershipCustomerModal = lazy(() => import('../components/MembershipCustomerModal'));

interface Props {
  user: AuthUser;
  onToast: (msg: string, tone?: 'ok' | 'err') => void;
  onNavigate?: (tab: string, intent?: NavIntent) => void;
  navIntent?: NavIntent | null;
  onConsumeIntent?: () => void;
}

type SubTab = 'dashboard' | 'customers' | 'vouchers' | 'policy';

const TIER_STYLES: Record<string, { badge: string; dot: string }> = {
  Diamond: { badge: 'bg-[#1E3A5F] text-white', dot: '#1E3A5F' },
  Gold: { badge: 'bg-[#B57335] text-white', dot: '#B57335' },
  Silver: { badge: 'bg-[#64748B] text-white', dot: '#64748B' },
  Bronze: { badge: 'bg-[#9A6343] text-white', dot: '#9A6343' },
  Internal: { badge: 'bg-stone-200 text-stone-700', dot: '#9CA3AF' },
  Excluded: { badge: 'bg-stone-200 text-stone-700', dot: '#9CA3AF' },
};

const fmtCompactVnd = (v: number) => {
  const n = Number(v) || 0;
  if (Math.abs(n) >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (Math.abs(n) >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (Math.abs(n) >= 1e3) return `${Math.round(n / 1e3)}k`;
  return fmtNum(Math.round(n));
};

function DeltaBadge({ val }: { val?: number | null }) {
  if (val === undefined || val === null || Number.isNaN(val)) return null;
  const pos = val >= 0;
  return (
    <span className={`inline-flex items-center gap-0.5 text-[10.5px] font-bold px-1.5 py-0.5 rounded-full ${pos ? 'bg-emerald-50 text-[#234E36]' : 'bg-rose-50 text-rose-700'}`}>
      {pos ? <ArrowUpRight className="w-3 h-3" /> : <ArrowDownRight className="w-3 h-3" />}
      {pos ? '+' : ''}{val}%
    </span>
  );
}

export default function MembershipView({ user, onToast, onNavigate, navIntent, onConsumeIntent }: Props) {
  const { lang, t } = useI18n();
  const canCreateCust = canDo(user, 'membership.customers', 'create');
  const canUpdateCust = canDo(user, 'membership.customers', 'update');
  const canCreateVoucher = canDo(user, 'membership.vouchers', 'create');
  const canUpdateVoucher = canDo(user, 'membership.vouchers', 'update');
  const canDeleteVoucher = canDo(user, 'membership.vouchers', 'delete');

  const [subTab, setSubTabState] = useState<SubTab | null>(() => {
    const req = navIntent?.subTab;
    if (req && ['dashboard', 'customers', 'vouchers', 'policy'].includes(req)) return req as SubTab;
    return readSavedTab<SubTab>('membership:subTab', ['dashboard', 'customers', 'vouchers', 'policy']);
  });
  const setSubTab = (v: SubTab | null) => {
    setSubTabState(v);
    writeSavedTab('membership:subTab', v);
  };

  useEffect(() => {
    if (!navIntent?.nonce) return;
    const req = navIntent.subTab;
    onConsumeIntent?.();
    if (req && ['dashboard', 'customers', 'vouchers', 'policy'].includes(req)) {
      setSubTab(req as SubTab);
    }
  }, [navIntent?.nonce]);

  // Dashboard state (zero double-fetch pattern)
  const [granularity, setGranularity] = useState<'month' | 'quarter' | 'year'>('month');
  const [period, setPeriod] = useState('');
  const [compare, setCompare] = useState<'prev' | 'yoy' | 'none'>('prev');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [dash, setDash] = useState<any>(null);
  const [dashLoading, setDashLoading] = useState(false);

  // Customers state
  const [custData, setCustData] = useState<{ total: number; customers: any[]; channels: string[] }>({ total: 0, customers: [], channels: [] });
  const [custLoading, setCustLoading] = useState(false);
  const [searchQ, setSearchQ] = useState('');
  const [tierFilter, setTierFilter] = useState('ALL');
  const [channelFilter, setChannelFilter] = useState('ALL');
  const [nearOnly, setNearOnly] = useState(false);
  const [jcchOnly, setJcchOnly] = useState(false);
  const [sortCol, setSortCol] = useState<'points_12m' | 'eligible_12m_incl' | 'eligible_lifetime_incl' | 'orders_count' | 'last_order_date' | 'full_name'>('points_12m');
  const [sortDir, setSortDir] = useState<'desc' | 'asc'>('desc');
  const [activeMemberId, setActiveMemberId] = useState<number | null>(null);
  const [showNewMember, setShowNewMember] = useState(false);
  const [newMember, setNewMember] = useState({
    full_name: '', phone: '', email: '', birthday: '', gender: '', address: '', area: 'HCM', source_channel: 'Store', initial_slip_no: '', tags: '', notes: '', is_jcch: false, jcch_company: '',
  });
  const [syncing, setSyncing] = useState(false);

  // Vouchers state
  const [voucherData, setVoucherData] = useState<{ vouchers: any[]; issuances: any[]; analytics?: any }>({ vouchers: [], issuances: [] });
  const [vouchersLoading, setVouchersLoading] = useState(false);
  const [showNewVoucher, setShowNewVoucher] = useState(false);
  const [newVoucher, setNewVoucher] = useState({
    code: '', name: '', name_en: '', voucher_type: 'CAMPAIGN', discount_type: 'FIXED',
    discount_value: 100000, max_discount_vnd: 100000, min_order_vnd: 1000000,
    target_tier: 'ALL', validity_days: 60, valid_from: '', valid_to: '',
    usage_limit_total: 0, usage_limit_per_member: 1,
    stackable_with_tier: true, stackable_with_voucher: false, exclude_discount_30pct: true,
    max_total_discount_pct: 20, description: '',
  });
  const [assignModalVoucher, setAssignModalVoucher] = useState<any>(null);
  const [assignMode, setAssignMode] = useState<'tier' | 'members'>('tier');
  const [assignTier, setAssignTier] = useState('Gold');
  const [assignQty, setAssignQty] = useState(1);
  const [assignMemberSearch, setAssignMemberSearch] = useState('');
  const [assignSelectedIds, setAssignSelectedIds] = useState<number[]>([]);

  // Policy state (editable Tier Schema & 2027 Program Terms)
  const [policy, setPolicy] = useState<any>(null);
  const [editingPolicy, setEditingPolicy] = useState(false);
  const [policyDraft, setPolicyDraft] = useState<any>(null);
  const [savingPolicy, setSavingPolicy] = useState(false);

  const loadPolicy = async (force = false) => {
    try {
      const res = await apiGet<any>('/api/membership/policy', { cacheMs: 120000, force });
      setPolicy(res);
    } catch (e: any) {
      onToast(e.message, 'err');
    }
  };

  const loadDashboard = async (force = false) => {
    setDashLoading(true);
    try {
      const qs = new URLSearchParams({ granularity, compare });
      if (period) qs.set('period', period);
      if (fromDate) qs.set('from_date', fromDate);
      if (toDate) qs.set('to_date', toDate);
      const res = await apiGet<any>(`/api/membership/dashboard?${qs.toString()}`, { cacheMs: 120000, force });
      setDash(res);
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      setDashLoading(false);
    }
  };

  const loadCustomers = async (force = false) => {
    setCustLoading(true);
    try {
      const res = await apiGet<any>('/api/membership/customers', { cacheMs: 120000, force });
      setCustData(res);
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      setCustLoading(false);
    }
  };

  const loadVouchers = async (force = false) => {
    setVouchersLoading(true);
    try {
      const res = await apiGet<any>('/api/membership/vouchers', { cacheMs: 120000, force });
      setVoucherData(res);
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      setVouchersLoading(false);
    }
  };

  useEffect(() => {
    if (subTab === 'dashboard') loadDashboard();
    else if (subTab === 'customers') {
      loadCustomers();
      if (voucherData.vouchers.length === 0) loadVouchers();
    } else if (subTab === 'vouchers') {
      loadVouchers();
      if (custData.customers.length === 0) loadCustomers();
    } else if (subTab === 'policy') {
      loadPolicy();
    }
  }, [subTab, granularity, period, compare, fromDate, toDate]);

  const filteredCustomers = useMemo(() => {
    const q = searchQ.trim().toLowerCase();
    let arr = custData.customers.filter(m => {
      if (tierFilter === 'Internal') {
        if (!m.is_excluded) return false;
      } else if (tierFilter !== 'ALL' && m.tier !== tierFilter) {
        return false;
      }
      if (channelFilter !== 'ALL' && (m.source_channel || 'Store') !== channelFilter) return false;
      if (nearOnly && !m.near_upgrade) return false;
      if (jcchOnly && !m.is_jcch) return false;
      if (q) {
        const hay = `${m.full_name} ${m.phone} ${m.member_code} ${m.address} ${m.area} ${m.tags} ${m.jcch_company || ''} ${m.slip_nos || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    arr = [...arr].sort((a, b) => {
      const va = a[sortCol] ?? '';
      const vb = b[sortCol] ?? '';
      const cmp = typeof va === 'number' && typeof vb === 'number'
        ? va - vb
        : String(va).localeCompare(String(vb), 'vi');
      return sortDir === 'desc' ? -cmp : cmp;
    });
    return arr;
  }, [custData.customers, searchQ, tierFilter, channelFilter, nearOnly, jcchOnly, sortCol, sortDir]);

  const toggleSort = (col: typeof sortCol) => {
    if (sortCol === col) setSortDir(d => (d === 'desc' ? 'asc' : 'desc'));
    else { setSortCol(col); setSortDir('desc'); }
  };

  const handleSyncOrders = async () => {
    setSyncing(true);
    try {
      const res = await apiSend('/api/membership/sync-orders', 'POST', {});
      onToast(t(`Đã đồng bộ: +${res.added_members} KH mới, +${res.added_slips} hóa đơn mới.`, `Synced: +${res.added_members} members, +${res.added_slips} slips.`));
      await Promise.all([loadCustomers(true), dash ? loadDashboard(true) : Promise.resolve()]);
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      setSyncing(false);
    }
  };

  const handleCreateMember = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiSend('/api/membership/customers', 'POST', newMember);
      onToast(t(`Đã tạo thành viên ${res.member_code}.`, `Created member ${res.member_code}.`));
      setShowNewMember(false);
      setNewMember({ full_name: '', phone: '', email: '', birthday: '', gender: '', address: '', area: 'HCM', source_channel: 'Store', initial_slip_no: '', tags: '', notes: '', is_jcch: false, jcch_company: '' });
      await loadCustomers(true);
    } catch (err: any) {
      onToast(err.message, 'err');
    }
  };

  const handleCreateVoucher = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiSend('/api/membership/vouchers', 'POST', newVoucher);
      onToast(t(`Đã tạo Voucher ${res.code}.`, `Created Voucher ${res.code}.`));
      setShowNewVoucher(false);
      setNewVoucher({
        code: '', name: '', name_en: '', voucher_type: 'CAMPAIGN', discount_type: 'FIXED',
        discount_value: 100000, max_discount_vnd: 100000, min_order_vnd: 1000000,
        target_tier: 'ALL', validity_days: 60, valid_from: '', valid_to: '',
        usage_limit_total: 0, usage_limit_per_member: 1,
        stackable_with_tier: true, stackable_with_voucher: false, exclude_discount_30pct: true,
        max_total_discount_pct: 20, description: '',
      });
      await loadVouchers(true);
    } catch (err: any) {
      onToast(err.message, 'err');
    }
  };

  const handleAssignVoucher = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assignModalVoucher) return;
    try {
      const res = await apiSend(`/api/membership/vouchers/${assignModalVoucher.id}/assign`, 'POST', {
        mode: assignMode,
        target_tier: assignTier,
        member_ids: assignSelectedIds,
        qty_per_member: assignQty,
      });
      onToast(t(`Đã cấp ${res.issued_count} voucher (${res.skipped_count} bỏ qua do đã đạt giới hạn).`, `Issued ${res.issued_count} vouchers (${res.skipped_count} skipped).`));
      setAssignModalVoucher(null);
      setAssignSelectedIds([]);
      await loadVouchers(true);
    } catch (err: any) {
      onToast(err.message, 'err');
    }
  };

  const handleDeleteVoucher = async (v: any) => {
    if (!window.confirm(t(`Xóa chương trình Voucher ${v.code}?`, `Delete Voucher ${v.code}?`))) return;
    try {
      await apiSend(`/api/membership/vouchers/${v.id}`, 'DELETE');
      onToast(t(`Đã xóa Voucher ${v.code}.`, `Deleted Voucher ${v.code}.`));
      await loadVouchers(true);
    } catch (err: any) {
      onToast(err.message, 'err');
    }
  };

  const handleRevokeIssuance = async (mvId: number) => {
    if (!window.confirm(t('Thu hồi voucher đã cấp này?', 'Revoke this issued voucher?'))) return;
    try {
      await apiSend(`/api/membership/member-vouchers/${mvId}`, 'DELETE');
      onToast(t('Đã thu hồi voucher.', 'Voucher revoked.'));
      await loadVouchers(true);
    } catch (err: any) {
      onToast(err.message, 'err');
    }
  };

  const handleExportCsv = () => {
    const hdr = ['Mã Khách hàng', 'Họ tên', 'Số điện thoại', 'Hạng', 'Thẻ JCCH (-5%)', 'Doanh nghiệp Hội viên JCCH', 'Điểm 12 tháng', 'Doanh thu tính điểm 12 tháng (+VAT)', 'Phí giao/lắp 12 tháng', 'Trọn đời tính điểm (+VAT)', 'Số đơn', 'Kênh', 'Khu vực', 'Đơn gần nhất', 'Voucher khả dụng'];
    const rows = filteredCustomers.map(m => [
      m.member_code, m.full_name, m.phone, m.tier, m.is_jcch ? 'Có' : '', m.jcch_company || '', m.points_12m, m.eligible_12m_incl ?? m.spend_12m_incl, m.service_fee_12m_incl || 0, m.eligible_lifetime_incl ?? m.spend_lifetime_incl, m.orders_count, m.source_channel, m.area, m.last_order_date, m.vouchers_available,
    ]);
    const csv = '\uFEFF' + [hdr, ...rows].map(r => r.map(x => `"${String(x ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `Benom_Membership_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const handleSavePolicy = async () => {
    if (!policyDraft) return;
    setSavingPolicy(true);
    try {
      const res = await apiSend('/api/membership/policy', 'PUT', policyDraft);
      setPolicy(res.policy);
      setEditingPolicy(false);
      setPolicyDraft(null);
      onToast(t('Đã lưu Hạng & Thể lệ thành viên (hệ thống đã tự tính lại hạng).', 'Saved Membership Policy & recalculated tiers.'));
    } catch (err: any) {
      onToast(err.message, 'err');
    } finally {
      setSavingPolicy(false);
    }
  };

  const handleResetPolicy = async () => {
    if (!window.confirm(t('Khôi phục toàn bộ bảng Hạng & Thể lệ về bản chuẩn Benom 2027 mặc định?', 'Reset policy to default Benom 2027 terms?'))) return;
    try {
      const res = await apiSend('/api/membership/policy/reset', 'POST', {});
      setPolicy(res.policy);
      setPolicyDraft(JSON.parse(JSON.stringify(res.policy)));
      onToast(t('Đã khôi phục Thể lệ mặc định 2027.', 'Reset to default 2027 policy.'));
    } catch (err: any) {
      onToast(err.message, 'err');
    }
  };

  const handlePrintPolicy = () => {
    const p = policy;
    if (!p) return;
    const esc = (s: any) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const win = window.open('', '_blank', 'width=900,height=1000');
    if (!win) return;
    win.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(p.title)}</title>
    <style>
      body{font-family:system-ui,-apple-system,sans-serif;color:#2b1e14;padding:28px 36px;line-height:1.5;font-size:12.5px}
      h1{font-size:20px;margin:0 0 4px} .sub{color:#7a6656;margin-bottom:16px}
      table{width:100%;border-collapse:collapse;margin:14px 0 18px}
      th,td{border:1px solid #dccbb6;padding:7px 9px;text-align:left;vertical-align:top}
      th{background:#faf7f2;font-weight:700}
      ol{padding-left:20px} li{margin-bottom:6px}
      .note{background:#faf7f2;border:1px solid #e6ddd1;padding:10px 12px;border-radius:8px;margin-bottom:14px;font-size:12px}
      @media print{body{padding:12px 18px}}
    </style></head><body>
      <h1>${esc(p.title).toUpperCase()}</h1>
      <div class="sub">${esc(p.subtitle)} • ${fmtNum(p.vnd_per_point)}đ = 1 điểm • Xét hạng ${p.rolling_months} tháng gần nhất</div>
      <table>
        <thead><tr><th>Quyền lợi</th>${p.tiers.map((tr: any) => `<th>${esc(tr.code)}</th>`).join('')}</tr></thead>
        <tbody>
          <tr><td><b>Chi tiêu ${p.rolling_months} tháng</b></td>${p.tiers.map((tr: any) => `<td>${tr.min_spend_vnd > 0 ? `Từ ${fmtVnd(tr.min_spend_vnd)} (${fmtNum(tr.min_points)} điểm)` : 'Từ 0đ (đơn đầu tiên)'}</td>`).join('')}</tr>
          <tr><td><b>Tích điểm xét hạng</b></td>${p.tiers.map(() => `<td>${fmtNum(p.vnd_per_point)}đ = 1 điểm</td>`).join('')}</tr>
          <tr><td><b>Giảm giá mỗi đơn</b></td>${p.tiers.map((tr: any) => `<td>${tr.order_discount_pct > 0 ? `Giảm ${tr.order_discount_pct}%` : 'Không áp dụng'}</td>`).join('')}</tr>
          <tr><td><b>Quà khi vào hạng</b></td>${p.tiers.map((tr: any) => `<td>${esc(tr.gift_voucher_text)}</td>`).join('')}</tr>
          <tr><td><b>Tháng sinh nhật (1 đơn)</b></td>${p.tiers.map((tr: any) => `<td>${esc(tr.birthday_text)}</td>`).join('')}</tr>
          <tr><td><b>Chăm sóc nội thất tại nhà</b></td>${p.tiers.map((tr: any) => `<td>${esc(tr.home_care_text)}</td>`).join('')}</tr>
          <tr><td><b>Quà Tặng</b></td>${p.tiers.map((tr: any) => `<td>${esc(tr.tet_gift_text)}</td>`).join('')}</tr>
        </tbody>
      </table>
      <div class="note">
        <div><b>Điều kiện dùng voucher:</b> ${esc(p.notes_voucher)}</div>
        <div style="margin-top:4px"><b>Điều kiện giảm giá mỗi đơn:</b> ${esc(p.notes_order_discount)}</div>
      </div>
      <h3>Thể lệ chương trình (${p.rules.length} điều khoản)</h3>
      <ol>${p.rules.map((r: any) => `<li><b>${esc(r.title)}:</b> ${esc(r.body)}</li>`).join('')}</ol>
      <script>window.onload=()=>window.print();</script>
    </body></html>`);
    win.document.close();
  };

  const tiles: SubModuleTile[] = useMemo(() => {
    const list: SubModuleTile[] = [];
    if (canDo(user, 'membership.dashboard', 'view')) {
      list.push({
        id: 'dashboard',
        labelVi: 'Dashboard Khách hàng',
        labelEn: 'Executive Customer Dashboard',
        descVi: 'Phân loại Bronze/Silver/Gold/Diamond (Circle Chart), so sánh kỳ & Radar chốt sale',
        descEn: 'Bronze/Silver/Gold/Diamond Donut Chart, period comparison & Sales upgrade radar',
        icon: LayoutDashboard,
        gradient: 'bg-gradient-to-br from-[#234E36] to-[#132E20]',
      });
    }
    if (canDo(user, 'membership.customers', 'view')) {
      list.push({
        id: 'customers',
        labelVi: 'Danh bạ & Hồ sơ Khách hàng',
        labelEn: 'Customer Directory & Detail',
        descVi: 'CRM trung tâm: liên kết No Slips (Sales/Ops), điểm 12T, lịch sử đơn, Voucher & Thẻ JCCH (-5%)',
        descEn: 'Central CRM: POS No Slips, 12M points, order history, vouchers & JCCH Card (-5%)',
        icon: Users,
        gradient: 'bg-gradient-to-br from-[#224B85] to-[#132C52]',
      });
    }
    if (canDo(user, 'membership.vouchers', 'view')) {
      list.push({
        id: 'vouchers',
        labelVi: 'Quản lý E-Voucher',
        labelEn: 'E-Voucher Management',
        descVi: 'Tạo E-Voucher, hạn mức, HSD, điều kiện cộng dồn & cấp cho Nhóm hạng hoặc Cá nhân',
        descEn: 'Manage E-Vouchers, limits, stacking rules & assign to Tier Groups or Individuals',
        icon: Ticket,
        gradient: 'bg-gradient-to-br from-[#B57335] to-[#7D4B1B]',
      });
    }
    if (canDo(user, 'membership.policy', 'view')) {
      list.push({
        id: 'policy',
        labelVi: 'Hạng & Thể lệ 2027',
        labelEn: 'Tier Schema & 2027 Terms',
        descVi: 'Bảng điều kiện xét hạng 4 cấp (Bronze → Diamond) & 11 điều khoản in tại quầy',
        descEn: '4-tier classification matrix & printable 11-article 2027 Program Terms',
        icon: BookOpen,
        gradient: 'bg-gradient-to-br from-[#5D3573] to-[#371D46]',
      });
    }
    return list;
  }, [user]);

  if (!subTab) {
    return (
      <SubModuleLauncher
        title={t('Membership — Quản lý Khách hàng Thành viên', 'Membership — Customer Loyalty & CRM')}
        subtitle={t(
          'Trung tâm dữ liệu khách hàng Benom 2027: phân hạng tự động, E-Voucher ưu đãi & liên kết trực tiếp hóa đơn Sales / Operations.',
          'Centralized Benom 2027 Loyalty Hub: automatic tiering, E-Vouchers & direct POS / Operations slip linking.'
        )}
        tiles={tiles}
        onSelect={(id) => setSubTab(id as SubTab)}
      />
    );
  }

  const k = dash?.kpis;

  return (
    <div className="space-y-4">
      <SubModuleHeaderBar
        moduleLabel={t('Membership', 'Membership')}
        currentLabel={tiles.find(x => x.id === subTab)?.[lang === 'en' ? 'labelEn' : 'labelVi'] || subTab}
        onBack={() => setSubTab(null)}
        siblings={tiles.map(x => ({ id: x.id, label: lang === 'en' ? x.labelEn : x.labelVi }))}
        activeId={subTab}
        onSelectSibling={(id) => setSubTab(id as SubTab)}
      />

      {/* ═══ TAB 1: EXECUTIVE CUSTOMER DASHBOARD ═══ */}
      {subTab === 'dashboard' && (
        <div className="space-y-4">
          {/* Period & Comparison Control Bar (matches Sales & Insight UX) */}
          <div className="bg-white rounded-xl border border-[#E6DDD1] p-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={granularity}
                onChange={e => { setGranularity(e.target.value as any); setPeriod(''); setFromDate(''); setToDate(''); }}
                className="px-2.5 py-1.5 rounded-lg bg-[#3B281A] text-white text-xs font-bold cursor-pointer"
              >
                <option value="month">{t('Chu kỳ: Tháng', 'Period: Month')}</option>
                <option value="quarter">{t('Chu kỳ: Quý', 'Period: Quarter')}</option>
                <option value="year">{t('Chu kỳ: Năm', 'Period: Year')}</option>
              </select>

              <select
                value={period || dash?.period || ''}
                onChange={e => { setPeriod(e.target.value); setFromDate(''); setToDate(''); }}
                className="px-2.5 py-1.5 rounded-lg border border-[#E6DDD1] bg-[#FAF7F2] text-xs font-semibold text-[#3B281A] cursor-pointer"
              >
                {(dash?.available_periods || []).slice().reverse().map((p: string) => (
                  <option key={p} value={p}>{p}</option>
                ))}
              </select>

              <select
                value={compare}
                onChange={e => setCompare(e.target.value as any)}
                className="px-2.5 py-1.5 rounded-lg border border-[#E6DDD1] bg-[#FAF7F2] text-xs font-semibold text-[#224B85] cursor-pointer"
              >
                <option value="prev">{t('So với Kỳ liền trước', 'vs Previous Period')}</option>
                <option value="yoy">{t('So với Cùng kỳ năm trước (YoY)', 'vs Same Period Last Year')}</option>
                <option value="none">{t('Không so sánh', 'No Comparison')}</option>
              </select>

              <DateRangePicker
                fromDate={fromDate}
                toDate={toDate}
                onChange={(f, to) => { setFromDate(f); setToDate(to); }}
              />
            </div>

            <div className="flex items-center gap-2">
              {canUpdateCust && (
                <button
                  type="button"
                  disabled={syncing}
                  onClick={handleSyncOrders}
                  className="px-3 py-1.5 rounded-lg border border-[#DCCBB6] bg-[#FAF7F2] hover:bg-[#EFE6DA] text-xs font-bold text-[#3B281A] inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
                  {t('Đồng bộ Đơn Ops', 'Sync Ops Orders')}
                </button>
              )}
              <button
                type="button"
                onClick={() => loadDashboard(true)}
                className="p-1.5 rounded-lg border border-[#E6DDD1] hover:bg-[#FAF7F2] text-[#6e5543] cursor-pointer"
                title={t('Làm mới', 'Refresh')}
              >
                <RefreshCw className={`w-4 h-4 ${dashLoading ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>

          {/* 5 Executive KPI Cards */}
          {k && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <div className="bg-[#FFFDF9] border border-[#E6DAC8] rounded-xl p-3.5 shadow-sm">
                <div className="flex items-center justify-between text-[11px] font-semibold text-[#7A6656]">
                  <span>{t('Tổng Thành viên', 'Total Members')}</span>
                  <Users className="w-3.5 h-3.5 text-[#224B85]" />
                </div>
                <div className="text-xl font-extrabold text-[#3B281A] mt-1 font-mono">{fmtNum(k.total_members)}</div>
                <div className="text-[10.5px] text-[#7A6656] mt-1 flex items-center justify-between">
                  <span>{t('Mua lại ≥2 đơn:', 'Repeat ≥2:')} <b className="text-[#234E36]">{k.repeat_rate_pct}%</b></span>
                  <span>{k.jcch_members > 0 ? <b className="text-rose-700">JCCH: {k.jcch_members}</b> : `+${k.new_members_in_period} ${t('mới', 'new')}`}</span>
                </div>
              </div>

              <div className="bg-[#FFFDF9] border border-[#E6DAC8] rounded-xl p-3.5 shadow-sm">
                <div className="flex items-center justify-between text-[11px] font-semibold text-[#7A6656]">
                  <span>{t('DT Thành viên (-VAT)', 'Member Net Sale (-VAT)')}</span>
                  <Crown className="w-3.5 h-3.5 text-[#234E36]" />
                </div>
                <div className="text-xl font-extrabold text-[#234E36] mt-1 font-mono">{fmtCompactVnd(k.period_rev_excl)}</div>
                <div className="flex items-center justify-between gap-1 mt-1">
                  <span className="text-[10.5px] text-[#7A6656]">
                    {k.member_rev_share_pct}% {t('tổng POS', 'of POS')}
                  </span>
                  <DeltaBadge val={k.delta?.rev_excl_pct} />
                </div>
              </div>

              <div className="bg-[#FFFDF9] border border-[#E6DAC8] rounded-xl p-3.5 shadow-sm">
                <div className="flex items-center justify-between text-[11px] font-semibold text-[#7A6656]">
                  <span>{t('Đơn hàng Thành viên', 'Member Orders')}</span>
                  <Award className="w-3.5 h-3.5 text-[#B57335]" />
                </div>
                <div className="text-xl font-extrabold text-[#3B281A] mt-1 font-mono">{fmtNum(k.period_orders)}</div>
                <div className="flex items-center justify-between gap-1 mt-1">
                  <span className="text-[10.5px] text-[#7A6656]">{fmtNum(k.period_active_buyers)} {t('KH mua kỳ này', 'active buyers')}</span>
                  <DeltaBadge val={k.delta?.orders_pct} />
                </div>
              </div>

              <div className="bg-[#FFFDF9] border border-[#E6DAC8] rounded-xl p-3.5 shadow-sm">
                <div className="flex items-center justify-between text-[11px] font-semibold text-[#7A6656]">
                  <span>{t('AOV Thành viên (-VAT)', 'Member AOV (-VAT)')}</span>
                  <Sparkles className="w-3.5 h-3.5 text-[#224B85]" />
                </div>
                <div className="text-xl font-extrabold text-[#224B85] mt-1 font-mono">{fmtCompactVnd(k.period_aov_excl)}</div>
                <div className="flex items-center justify-between gap-1 mt-1">
                  <span className="text-[10px] text-[#7A6656] font-mono">{fmtVnd(k.period_aov_excl)}</span>
                  <DeltaBadge val={k.delta?.aov_excl_pct} />
                </div>
              </div>

              <div className="bg-[#FFFDF9] border border-[#E6DAC8] rounded-xl p-3.5 shadow-sm">
                <div className="flex items-center justify-between text-[11px] font-semibold text-[#7A6656]">
                  <span>{t('E-Voucher Ví KH', 'E-Voucher Wallet')}</span>
                  <Ticket className="w-3.5 h-3.5 text-[#9E5619]" />
                </div>
                <div className="text-xl font-extrabold text-[#9E5619] mt-1 font-mono">{fmtNum(k.vouchers_available)}</div>
                <div className="text-[10.5px] text-[#7A6656] mt-1">
                  {t('Đã cấp:', 'Issued:')} <b>{fmtNum(k.vouchers_issued)}</b> • {t('Đã dùng:', 'Used:')} <b>{fmtNum(k.vouchers_redeemed)}</b>
                </div>
              </div>
            </div>
          )}

          {/* Circle Chart + Period Trend Chart */}
          {dash && (
            <Suspense fallback={<div className="p-8 text-center text-xs text-[#7A6656]">Đang tải biểu đồ...</div>}>
              <MembershipCharts
                tierDistribution={dash.tier_distribution || []}
                trend={dash.trend || []}
                activePeriod={dash.period || ''}
                comparePeriod={dash.compare_period || ''}
                onSelectTier={(tier) => { setTierFilter(tier); setSubTab('customers'); }}
              />
            </Suspense>
          )}

          {/* 3 Sales & Marketing Action Radars */}
          {dash?.radars && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              {/* Radar 1: Near-Upgrade Sales Closing List */}
              <div className="bg-white rounded-xl border border-[#E6DDD1] p-4 shadow-sm space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-extrabold text-[#3B281A] flex items-center gap-1.5">
                    <Sparkles className="w-4 h-4 text-[#B57335]" />
                    {t('Radar Chốt Sale: Sắp lên hạng (≥70%)', 'Near-Upgrade Sales Radar (≥70%)')}
                  </h3>
                  <span className="text-[10.5px] font-bold px-2 py-0.5 rounded-full bg-amber-50 text-amber-800">
                    {dash.radars.near_upgrade.length} KH
                  </span>
                </div>
                <div className="space-y-1.5 max-h-64 overflow-y-auto pr-1">
                  {dash.radars.near_upgrade.length === 0 ? (
                    <div className="text-xs text-[#7A6656] py-4 text-center">{t('Chưa có KH sắp đạt mốc lên hạng.', 'No near-upgrade members yet.')}</div>
                  ) : dash.radars.near_upgrade.map((m: any) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => { setActiveMemberId(m.id); if (voucherData.vouchers.length === 0) loadVouchers(); }}
                      className="w-full text-left p-2 rounded-lg border border-[#EFE6DA] hover:border-[#B57335] hover:bg-[#FAF7F2] text-xs cursor-pointer"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-[#3B281A] truncate">{m.full_name}</span>
                        <span className="text-[10px] font-bold text-[#B57335] shrink-0">{m.tier} → {m.next_tier} ({m.progress_pct}%)</span>
                      </div>
                      <div className="flex items-center justify-between text-[10.5px] text-[#7A6656] mt-0.5">
                        <span className="font-mono">{m.phone}</span>
                        <span>{t('Thiếu', 'Needs')} <b className="font-mono text-[#234E36]">{fmtCompactVnd(m.spend_to_next)}</b></span>
                      </div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Radar 2: Free Home Furniture Care (Gold/Diamond HCMC) */}
              <div className="bg-white rounded-xl border border-[#E6DDD1] p-4 shadow-sm space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-extrabold text-[#3B281A] flex items-center gap-1.5">
                    <Wrench className="w-4 h-4 text-[#5D3573]" />
                    {t('Chăm sóc Nội thất miễn phí (Gold/Diamond)', 'Free Home Care Eligible (HCMC)')}
                  </h3>
                  <span className="text-[10.5px] font-bold px-2 py-0.5 rounded-full bg-purple-50 text-[#5D3573]">
                    {dash.radars.home_care_eligible.length} KH
                  </span>
                </div>
                <div className="space-y-1.5 max-h-64 overflow-y-auto pr-1">
                  {dash.radars.home_care_eligible.length === 0 ? (
                    <div className="text-xs text-[#7A6656] py-4 text-center">{t('Không có KH chờ chăm sóc.', 'No pending home care.')}</div>
                  ) : dash.radars.home_care_eligible.map((m: any) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => { setActiveMemberId(m.id); if (voucherData.vouchers.length === 0) loadVouchers(); }}
                      className="w-full text-left p-2 rounded-lg border border-[#EFE6DA] hover:border-[#5D3573] hover:bg-[#FAF7F2] text-xs cursor-pointer"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-[#3B281A] truncate">{m.full_name}</span>
                        <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${TIER_STYLES[m.tier]?.badge || ''}`}>
                          {m.tier} • {m.home_care_remaining}/{m.home_care_quota}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-[10.5px] text-[#7A6656] mt-0.5">
                        <span className="font-mono">{m.phone}</span>
                        <span>{t('Đơn cuối:', 'Last:')} {m.last_order_date || '—'}</span>
                      </div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Radar 3: Birthdays This Month & Channel Mix */}
              <div className="bg-white rounded-xl border border-[#E6DDD1] p-4 shadow-sm space-y-3">
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <h3 className="text-xs font-extrabold text-[#3B281A] flex items-center gap-1.5">
                      <Cake className="w-4 h-4 text-rose-600" />
                      {t('Sinh nhật tháng này', 'Birthdays This Month')}
                    </h3>
                    <span className="text-[10.5px] font-bold px-2 py-0.5 rounded-full bg-rose-50 text-rose-700">
                      {dash.radars.birthdays_this_month.length} KH
                    </span>
                  </div>
                  {dash.radars.birthdays_this_month.length === 0 ? (
                    <div className="text-[11px] text-[#7A6656] bg-[#FAF7F2] rounded-lg p-2.5">
                      {t('Chưa có KH cập nhật ngày sinh trong tháng này — Sales nên thu thập thêm ngày sinh khi chốt đơn để chạy ưu đãi sinh nhật 5%–15%.', 'No birthdays recorded this month — collect birthdays at checkout to trigger 5%–15% birthday offers.')}
                    </div>
                  ) : (
                    <div className="space-y-1 max-h-28 overflow-y-auto">
                      {dash.radars.birthdays_this_month.map((m: any) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => setActiveMemberId(m.id)}
                          className="w-full text-left px-2 py-1.5 rounded-lg border border-rose-100 hover:bg-rose-50/50 text-xs flex items-center justify-between cursor-pointer"
                        >
                          <span className="font-bold text-[#3B281A]">{m.full_name} ({m.birthday})</span>
                          <span className="text-[10.5px] font-bold text-rose-700">-{m.birthday_discount_pct}%</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="pt-2 border-t border-[#EFE6DA]">
                  <h4 className="text-[11px] font-extrabold text-[#6e5543] uppercase mb-1.5">
                    {t('Nguồn khách hàng (Kênh)', 'Members by Channel')}
                  </h4>
                  <div className="space-y-1">
                    {(dash.channel_breakdown || []).slice(0, 6).map((ch: any) => (
                      <div key={ch.channel} className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-[#3B281A]">{ch.channel}</span>
                        <span className="font-mono text-[11px] text-[#7A6656]">
                          <b className="text-[#3B281A]">{ch.members}</b> KH ({ch.share_pct}%) • <b className="text-[#234E36]">{fmtCompactVnd(ch.rev_excl)}</b>
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ═══ TAB 2: CUSTOMER DIRECTORY ═══ */}
      {subTab === 'customers' && (
        <div className="space-y-3">
          <div className="bg-white rounded-xl border border-[#E6DDD1] p-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[260px]">
              <div className="relative flex-1 min-w-[200px] max-w-sm">
                <Search className="w-3.5 h-3.5 text-[#8E7C6D] absolute left-2.5 top-2.5" />
                <input
                  value={searchQ}
                  onChange={e => setSearchQ(e.target.value)}
                  placeholder={t('Tìm tên, SĐT, mã BM-..., mã hóa đơn (Slip No.), địa chỉ...', 'Search name, phone, code, Slip No., address...')}
                  className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-[#E6DDD1] bg-[#FAF7F2] text-xs"
                />
              </div>

              <div className="flex flex-wrap items-center gap-1">
                {['ALL', 'Diamond', 'Gold', 'Silver', 'Bronze', 'Internal'].map(tr => (
                  <button
                    key={tr}
                    type="button"
                    onClick={() => setTierFilter(tr)}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-bold cursor-pointer border transition-colors ${
                      tierFilter === tr
                        ? 'bg-[#3B281A] text-white border-[#3B281A]'
                        : 'bg-[#FAF7F2] text-[#563C28] border-[#E6DDD1] hover:border-[#3B281A]'
                    }`}
                  >
                    {tr === 'ALL' ? t('Tất cả', 'All') : tr}
                  </button>
                ))}
              </div>

              <select
                value={channelFilter}
                onChange={e => setChannelFilter(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-[#E6DDD1] bg-[#FAF7F2] text-xs"
              >
                <option value="ALL">{t('Tất cả kênh', 'All Channels')}</option>
                {custData.channels.map(ch => <option key={ch} value={ch}>{ch}</option>)}
              </select>

              <label className="inline-flex items-center gap-1 text-xs font-semibold text-[#B57335] cursor-pointer px-2 py-1 rounded-lg bg-amber-50 border border-amber-200">
                <input type="checkbox" checked={nearOnly} onChange={e => setNearOnly(e.target.checked)} />
                {t('Sắp lên hạng', 'Near Upgrade')}
              </label>

              <label
                className="inline-flex items-center gap-1 text-xs font-semibold text-rose-700 cursor-pointer px-2 py-1 rounded-lg bg-rose-50 border border-rose-200"
                title={t('Lọc khách có Thẻ hội viên JCCH (Hiệp hội DN Nhật Bản tại TP.HCM — giảm 5%)', 'Filter JCCH Member Card holders (-5%)')}
              >
                <input type="checkbox" checked={jcchOnly} onChange={e => setJcchOnly(e.target.checked)} />
                {t('Thẻ JCCH (-5%)', 'JCCH Card (-5%)')}
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {canUpdateCust && (
                <button
                  type="button"
                  disabled={syncing}
                  onClick={handleSyncOrders}
                  className="px-2.5 py-1.5 rounded-lg border border-[#DCCBB6] bg-[#FAF7F2] text-xs font-bold text-[#3B281A] inline-flex items-center gap-1 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} /> {t('Đồng bộ Ops', 'Sync Ops')}
                </button>
              )}
              <button
                type="button"
                onClick={handleExportCsv}
                className="px-2.5 py-1.5 rounded-lg bg-[#234E36] text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" /> CSV
              </button>
              {canCreateCust && (
                <button
                  type="button"
                  onClick={() => setShowNewMember(true)}
                  className="px-3 py-1.5 rounded-lg bg-[#3B281A] text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" /> {t('Thêm Khách hàng', 'Add Member')}
                </button>
              )}
            </div>
          </div>

          <div className="bg-white rounded-xl border border-[#E6DDD1] overflow-x-auto shadow-sm">
            <table className="w-full text-xs">
              <thead className="bg-[#FAF7F2] text-[#6e5543] border-b border-[#E6DDD1]">
                <tr>
                  <th className="px-3 py-2.5 text-left">
                    <button type="button" onClick={() => toggleSort('full_name')} className="inline-flex items-center gap-1 font-bold cursor-pointer">
                      {t('Khách hàng', 'Customer')} <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="px-3 py-2.5 text-left">{t('Hạng 2027', '2027 Tier')}</th>
                  <th className="px-3 py-2.5 text-right">
                    <button type="button" onClick={() => toggleSort('points_12m')} className="inline-flex items-center gap-1 font-bold cursor-pointer">
                      {t('Điểm 12 tháng', '12M Points')} <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="px-3 py-2.5 text-right" title={t('Doanh thu hàng hóa (+VAT) đã trừ phí giao hàng & lắp đặt — khớp trực tiếp với Điểm (10.000đ = 1 điểm)', 'Eligible merchandise revenue (+VAT) excluding delivery/install fees — matches Points directly (10,000 VND = 1 pt)')}>
                    <button type="button" onClick={() => toggleSort('eligible_12m_incl')} className="inline-flex items-center gap-1 font-bold cursor-pointer">
                      {t('Doanh thu 12 tháng (+VAT)', '12M Revenue (+VAT)')} <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="px-3 py-2.5 text-right" title={t('Tổng doanh thu hàng hóa tính điểm trọn đời (+VAT, đã trừ phí giao/lắp)', 'Lifetime eligible merchandise revenue (+VAT, excl. delivery/install fees)')}>
                    <button type="button" onClick={() => toggleSort('eligible_lifetime_incl')} className="inline-flex items-center gap-1 font-bold cursor-pointer">
                      {t('Trọn đời (+VAT)', 'Lifetime (+VAT)')} <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="px-3 py-2.5 text-center">
                    <button type="button" onClick={() => toggleSort('orders_count')} className="inline-flex items-center gap-1 font-bold cursor-pointer">
                      {t('Đơn', 'Ord')} <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="px-3 py-2.5 text-center">{t('Voucher / Thẻ JCCH', 'Voucher / JCCH Card')}</th>
                  <th className="px-3 py-2.5 text-left">
                    <button type="button" onClick={() => toggleSort('last_order_date')} className="inline-flex items-center gap-1 font-bold cursor-pointer">
                      {t('Đơn cuối / Kênh', 'Last / Channel')} <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0E8DC]">
                {custLoading ? (
                  <tr><td colSpan={8} className="p-8 text-center text-[#7A6656]">{t('Đang tải danh bạ khách hàng...', 'Loading customers...')}</td></tr>
                ) : filteredCustomers.length === 0 ? (
                  <tr><td colSpan={8} className="p-8 text-center text-[#7A6656]">{t('Không tìm thấy khách hàng phù hợp.', 'No matching customers.')}</td></tr>
                ) : filteredCustomers.map(m => (
                  <tr
                    key={m.id}
                    onClick={() => setActiveMemberId(m.id)}
                    className="hover:bg-[#FAF7F2] cursor-pointer transition-colors"
                  >
                    <td className="px-3 py-2.5">
                      <div className="font-bold text-[#3B281A] flex items-center gap-1.5">
                        <span className="font-mono text-[10.5px] text-[#8E7C6D]">{m.member_code}</span>
                        <span>{m.full_name}</span>
                      </div>
                      <div className="text-[11px] text-[#7A6656] font-mono">
                        {m.phone} {m.area ? <span className="font-sans">• {m.area}</span> : null}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <div className="flex flex-wrap items-center gap-1">
                        <span className={`text-[10.5px] font-bold px-2 py-0.5 rounded-full ${TIER_STYLES[m.tier]?.badge || TIER_STYLES.Bronze.badge}`}>
                          {m.tier} {m.order_discount_pct > 0 ? `-${m.order_discount_pct}%` : ''}
                        </span>
                        {Boolean(m.is_excluded) && (
                          <span
                            className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-stone-200 text-stone-700 border border-stone-300"
                            title={t('Nhóm Internal: vẫn tích điểm & phân hạng, không tự cấp E-Voucher', 'Internal: earns points & tiering, no auto E-Vouchers')}
                          >
                            Internal
                          </span>
                        )}
                      </div>
                      {m.near_upgrade && m.next_tier && (
                        <div className="text-[10px] text-[#B57335] font-semibold mt-0.5">
                          → {m.next_tier} ({m.progress_pct}%)
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono font-extrabold text-[#B57335]">
                      <span className="relative inline-flex items-center justify-end group/pts cursor-help border-b border-dashed border-[#B57335]/50">
                        {fmtNum(m.points_12m)}
                        <div className="pointer-events-none opacity-0 group-hover/pts:opacity-100 transition-opacity duration-150 absolute right-0 bottom-full mb-2 z-50 w-72 rounded-xl bg-[#2B1D13] text-[#FAF7F2] p-3 text-left font-sans text-[11px] font-normal shadow-xl border border-[#563C28]">
                          <div className="font-bold text-[#F4D9B6] mb-1.5 border-b border-white/15 pb-1">
                            {t('Cách tính Điểm 12 tháng (Thể lệ 2027)', '12M Points Formula (2027 Policy)')}
                          </div>
                          <div className="space-y-1 font-mono text-[10.5px]">
                            <div className="flex justify-between gap-2">
                              <span className="text-[#D6C4B0] font-sans">{t('Tổng bill 12 tháng (+VAT):', 'Total 12M bill (+VAT):')}</span>
                              <span>{fmtVnd(m.spend_12m_incl || 0)}</span>
                            </div>
                            {Number(m.service_fee_12m_incl || 0) > 0 && (
                              <div className="flex justify-between gap-2 text-amber-300">
                                <span className="font-sans">{t('Trừ phí giao & lắp đặt:', 'Less delivery/install:')}</span>
                                <span>-{fmtVnd(m.service_fee_12m_incl)}</span>
                              </div>
                            )}
                            <div className="flex justify-between gap-2 border-t border-white/15 pt-1 text-emerald-300 font-bold">
                              <span className="font-sans">{t('Doanh thu tính điểm:', 'Eligible spend:')}</span>
                              <span>{fmtVnd(m.eligible_12m_incl ?? m.spend_12m_incl ?? 0)}</span>
                            </div>
                          </div>
                          <div className="mt-1.5 pt-1.5 border-t border-white/15 text-[10px] text-[#E6D5C3]">
                            {t('Công thức:', 'Formula:')} <b className="font-mono text-white">{fmtVnd(m.eligible_12m_incl ?? m.spend_12m_incl ?? 0)} ÷ 10.000</b> ({t('làm tròn xuống theo từng đơn', 'rounded down per order')}) = <b className="text-[#F4D9B6] font-mono">{fmtNum(m.points_12m)} {t('điểm', 'pts')}</b>
                          </div>
                        </div>
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono font-semibold text-[#234E36]">
                      <div>{fmtVnd(m.eligible_12m_incl ?? m.spend_12m_incl ?? 0)}</div>
                      {Number(m.service_fee_12m_incl || 0) > 0 && (
                        <div className="text-[9.5px] font-normal text-[#7A6656]" title={t(`Tổng bill gồm phí giao/lắp: ${fmtVnd(m.spend_12m_incl)}`, `Gross bill incl. fees: ${fmtVnd(m.spend_12m_incl)}`)}>
                          +{fmtVnd(m.service_fee_12m_incl)} {t('ship/lắp', 'fees')}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono text-[#563C28]">
                      <div>{fmtVnd(m.eligible_lifetime_incl ?? m.spend_lifetime_incl ?? 0)}</div>
                      {Number(m.service_fee_lifetime_incl || 0) > 0 && (
                        <div className="text-[9.5px] font-normal text-[#7A6656]" title={t(`Tổng bill trọn đời gồm phí giao/lắp: ${fmtVnd(m.spend_lifetime_incl)}`, `Lifetime gross incl. fees: ${fmtVnd(m.spend_lifetime_incl)}`)}>
                          +{fmtVnd(m.service_fee_lifetime_incl)} {t('ship/lắp', 'fees')}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-center font-mono font-bold text-[#224B85]">{m.orders_count}</td>
                    <td className="px-3 py-2.5 text-center whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        {Boolean(m.is_jcch) && (
                          <span
                            className="px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-bold"
                            title={m.jcch_company ? `JCCH: ${m.jcch_company}` : 'Thẻ hội viên JCCH (-5%)'}
                          >
                            JCCH -5%
                          </span>
                        )}
                        {m.vouchers_available > 0 && (
                          <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-bold">
                            🎟 {m.vouchers_available}
                          </span>
                        )}
                        {!m.is_jcch && m.vouchers_available === 0 && <span className="text-[#B8A89A]">—</span>}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <div className="font-mono text-[11px] text-[#3B281A]">{m.last_order_date || '—'}</div>
                      <div className="text-[10.5px] text-[#7A6656]">{m.source_channel}</div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="text-[11px] text-[#7A6656] text-right">
            {t(`Hiển thị ${filteredCustomers.length} / ${custData.total} khách hàng • Click vào bất kỳ dòng nào để mở Hồ sơ chi tiết, Lịch sử đơn & Ví Voucher.`, `Showing ${filteredCustomers.length} / ${custData.total} members • Click any row to open Customer Detail, Order History & Vouchers.`)}
          </div>
        </div>
      )}

      {/* ═══ TAB 3: E-VOUCHER MANAGEMENT ═══ */}
      {subTab === 'vouchers' && (
        <div className="space-y-4">
          {/* Branding & Strategy Callout + Action Bar */}
          <div className="bg-gradient-to-r from-[#FBF7F0] to-[#FFFDF9] rounded-xl border border-[#DCCBB6] p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-[#563C28] max-w-3xl">
              <div className="font-extrabold text-[#3B281A] flex items-center gap-1.5">
                <Gift className="w-4 h-4 text-[#B57335]" />
                {t('Chuẩn thương hiệu Benom: Sử dụng E-Voucher Thành viên (không dùng thuật ngữ Coupon)', 'Benom Brand Standard: Member E-Vouchers (Store-Credit Positioning)')}
              </div>
              <p className="mt-0.5 text-[11.5px] text-[#7A6656]">
                {t(
                  'Với showroom nội thất & lifestyle trung-cao cấp, "E-Voucher" tạo cảm giác quà tặng giá trị thực (20k / 50k / 100k / 250k) thay vì mã giảm giá đại trà. Hỗ trợ cả giảm tiền mặt & giảm % (có trần tối đa), giới hạn tổng / mỗi KH, hạn sử dụng, kiểm soát cộng dồn theo Điều 7 (tối đa 20% tổng đơn, không áp dụng SP giảm ≥30%).',
                  'For a curated furniture & lifestyle brand, "E-Voucher" conveys gift/store-credit value rather than mass discounting. Supports fixed VND & capped %, total/per-member limits, expiry & Rule #7 stacking guardrails.'
                )}
              </p>
            </div>
            {canCreateVoucher && (
              <button
                type="button"
                onClick={() => setShowNewVoucher(true)}
                className="px-3.5 py-2 rounded-xl bg-[#3B281A] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
              >
                <Plus className="w-4 h-4" /> {t('Tạo E-Voucher mới', 'Create E-Voucher')}
              </button>
            )}
          </div>

          {/* E-Voucher Effectiveness & ROI Analytics Strip */}
          {voucherData.analytics && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                <div className="bg-[#FFFDF9] border border-[#E6DAC8] rounded-xl p-3 shadow-sm">
                  <div className="text-[11px] font-semibold text-[#7A6656]">{t('Tỷ lệ sử dụng (Redemption)', 'Redemption Rate')}</div>
                  <div className="text-xl font-extrabold text-[#224B85] font-mono mt-0.5">{voucherData.analytics.redemption_rate_pct}%</div>
                  <div className="text-[10.5px] text-[#7A6656] mt-0.5">
                    {fmtNum(voucherData.analytics.total_redeemed)} / {fmtNum(voucherData.analytics.total_issued)} {t('đã dùng', 'used')}
                  </div>
                </div>
                <div className="bg-[#FFFDF9] border border-[#E6DAC8] rounded-xl p-3 shadow-sm">
                  <div className="text-[11px] font-semibold text-[#7A6656]">{t('DT kéo về từ Voucher (-VAT)', 'Voucher-Driven Rev (-VAT)')}</div>
                  <div className="text-xl font-extrabold text-[#234E36] font-mono mt-0.5">{fmtCompactVnd(voucherData.analytics.voucher_driven_rev_excl)}</div>
                  <div className="text-[10.5px] text-[#7A6656] mt-0.5 font-mono">{fmtVnd(voucherData.analytics.voucher_driven_rev_excl)}</div>
                </div>
                <div className="bg-[#FFFDF9] border border-[#E6DAC8] rounded-xl p-3 shadow-sm">
                  <div className="text-[11px] font-semibold text-[#7A6656]">{t('Chi phí ưu đãi & ROI', 'Discount Cost & ROI')}</div>
                  <div className="text-xl font-extrabold text-[#B57335] font-mono mt-0.5">
                    {voucherData.analytics.roi_x > 0 ? `${voucherData.analytics.roi_x}x` : '—'}
                  </div>
                  <div className="text-[10.5px] text-[#7A6656] mt-0.5">
                    {t('Chi:', 'Cost:')} <b className="font-mono">{fmtCompactVnd(voucherData.analytics.total_discount_vnd)}</b>
                    {voucherData.analytics.cost_to_rev_pct > 0 ? ` (${voucherData.analytics.cost_to_rev_pct}% DT)` : ''}
                  </div>
                </div>
                <div className="bg-[#FFFDF9] border border-[#E6DAC8] rounded-xl p-3 shadow-sm">
                  <div className="text-[11px] font-semibold text-[#7A6656]">{t('Nâng giỏ hàng (AOV Uplift)', 'AOV Uplift vs Store')}</div>
                  <div className="text-xl font-extrabold text-[#3B281A] font-mono mt-0.5">
                    {voucherData.analytics.voucher_aov_excl > 0 ? fmtCompactVnd(voucherData.analytics.voucher_aov_excl) : '—'}
                  </div>
                  <div className="text-[10.5px] text-[#7A6656] mt-0.5 flex items-center justify-between">
                    <span>{t('TB Store:', 'Store:')} {fmtCompactVnd(voucherData.analytics.store_avg_aov_excl)}</span>
                    <DeltaBadge val={voucherData.analytics.aov_uplift_pct} />
                  </div>
                </div>
                <div className="bg-[#FFFDF9] border border-[#E6DAC8] rounded-xl p-3 shadow-sm">
                  <div className="text-[11px] font-semibold text-[#7A6656]">{t('Hết hạn / Chưa dùng', 'Expired / Available')}</div>
                  <div className="text-xl font-extrabold text-rose-700 font-mono mt-0.5">{voucherData.analytics.waste_rate_pct}%</div>
                  <div className="text-[10.5px] text-[#7A6656] mt-0.5">
                    {t('Hết hạn:', 'Exp:')} <b>{fmtNum(voucherData.analytics.total_expired)}</b> • {t('Khả dụng:', 'Avail:')} <b>{fmtNum(voucherData.analytics.total_available)}</b>
                  </div>
                </div>
              </div>

              {/* Per-Campaign Effectiveness Table */}
              <div className="bg-white rounded-xl border border-[#E6DDD1] overflow-x-auto shadow-sm">
                <div className="px-4 py-2 border-b border-[#E6DDD1] bg-[#FAF7F2] font-extrabold text-xs text-[#3B281A] flex items-center justify-between">
                  <span>{t('Bảng Đánh giá Hiệu quả theo từng Mã E-Voucher', 'E-Voucher Campaign Effectiveness & ROI')}</span>
                  <span className="text-[10.5px] font-normal text-[#7A6656]">{t('Benchmark ngành nội thất: Redemption 15–30% • Chi phí ưu đãi < 10% DT', 'Retail benchmark: 15–30% redemption • Discount cost < 10% rev')}</span>
                </div>
                <table className="w-full text-xs">
                  <thead className="bg-[#FFFDF9] text-[#6e5543] border-b border-[#EFE6DA]">
                    <tr>
                      <th className="px-3 py-2 text-left">{t('Mã Voucher', 'Code')}</th>
                      <th className="px-3 py-2 text-left">{t('Hạng', 'Tier')}</th>
                      <th className="px-3 py-2 text-right">{t('Đã cấp', 'Issued')}</th>
                      <th className="px-3 py-2 text-right">{t('Đã dùng', 'Used')}</th>
                      <th className="px-3 py-2 text-right">{t('% Sử dụng', 'Redemp. %')}</th>
                      <th className="px-3 py-2 text-right">{t('Hết hạn', 'Expired')}</th>
                      <th className="px-3 py-2 text-right">{t('Tiền giảm', 'Discount')}</th>
                      <th className="px-3 py-2 text-right">{t('DT kéo về (-VAT)', 'Driven Rev (-VAT)')}</th>
                      <th className="px-3 py-2 text-right">ROI</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F0E8DC]">
                    {voucherData.vouchers.map(v => (
                      <tr key={v.id} className="hover:bg-[#FAF7F2]">
                        <td className="px-3 py-2 font-mono font-bold text-[#3B281A]">{v.code}</td>
                        <td className="px-3 py-2">{v.target_tier}</td>
                        <td className="px-3 py-2 text-right font-mono">{fmtNum(v.stats?.issued || 0)}</td>
                        <td className="px-3 py-2 text-right font-mono font-bold text-[#224B85]">{fmtNum(v.stats?.redeemed || 0)}</td>
                        <td className="px-3 py-2 text-right font-mono font-bold">
                          <span className={(v.stats?.redemption_rate_pct || 0) >= 15 ? 'text-[#234E36]' : 'text-[#6e5543]'}>
                            {v.stats?.redemption_rate_pct || 0}%
                          </span>
                        </td>
                        <td className="px-3 py-2 text-right font-mono text-rose-700">{fmtNum(v.stats?.expired || 0)}</td>
                        <td className="px-3 py-2 text-right font-mono text-[#B57335]">{fmtVnd(v.stats?.discount_vnd || 0)}</td>
                        <td className="px-3 py-2 text-right font-mono font-semibold text-[#234E36]">{fmtVnd(v.stats?.driven_rev_excl || 0)}</td>
                        <td className="px-3 py-2 text-right font-mono font-extrabold text-[#3B281A]">
                          {(v.stats?.roi_x || 0) > 0 ? `${v.stats.roi_x}x` : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Voucher Campaigns Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {vouchersLoading ? (
              <div className="col-span-full p-8 text-center text-xs text-[#7A6656]">{t('Đang tải danh sách Voucher...', 'Loading vouchers...')}</div>
            ) : voucherData.vouchers.map(v => (
              <div key={v.id} className="bg-white rounded-xl border border-[#E6DDD1] p-4 shadow-sm flex flex-col justify-between space-y-3">
                <div className="space-y-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-mono text-xs font-extrabold px-2 py-0.5 rounded bg-[#FAF7F2] border border-[#DCCBB6] text-[#3B281A]">
                      {v.code}
                    </span>
                    <div className="flex items-center gap-1">
                      <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${TIER_STYLES[v.target_tier]?.badge || 'bg-stone-100 text-[#3B281A]'}`}>
                        {v.target_tier === 'ALL' ? t('Mọi hạng', 'All Tiers') : v.target_tier}
                      </span>
                      {canDeleteVoucher && (
                        <button type="button" onClick={() => handleDeleteVoucher(v)} className="p-1 rounded text-rose-600 hover:bg-rose-50 cursor-pointer">
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="text-sm font-extrabold text-[#3B281A]">{lang === 'en' && v.name_en ? v.name_en : v.name}</div>
                  <div className="text-xs font-bold text-[#234E36] font-mono">
                    {v.discount_type === 'PERCENT'
                      ? `${t('Giảm', 'Off')} ${v.discount_value}% (${t('tối đa', 'max')} ${fmtVnd(v.max_discount_vnd)})`
                      : `${t('Giảm', 'Off')} ${fmtVnd(v.discount_value)}`}
                    {v.min_order_vnd > 0 ? ` • ${t('Đơn từ', 'Min')} ${fmtCompactVnd(v.min_order_vnd)}` : ''}
                  </div>
                  <div className="flex flex-wrap gap-1 pt-1">
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#FAF7F2] border border-[#E6DDD1] text-[#6e5543]">
                      ⏱ {v.valid_to ? `HSD ${v.valid_to}` : `${v.validity_days} ${t('ngày', 'days')}`}
                    </span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#FAF7F2] border border-[#E6DDD1] text-[#6e5543]">
                      {v.stackable_with_voucher ? t('✓ Chồng voucher', '✓ Stackable') : t('✕ 1 voucher/đơn', '✕ 1/order')}
                    </span>
                    {v.stackable_with_tier ? (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-50 text-[#234E36]">
                        {t('+ Giảm hạng (≤20%)', '+ Tier % (≤20%)')}
                      </span>
                    ) : null}
                    {v.exclude_discount_30pct ? (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-rose-50 text-rose-700">
                        {t('Trừ SP ≥30%', 'Excl. ≥30% off')}
                      </span>
                    ) : null}
                  </div>
                  {v.description && <p className="text-[11px] text-[#7A6656] line-clamp-2">{v.description}</p>}
                </div>

                <div className="pt-2.5 border-t border-[#EFE6DA] flex items-center justify-between gap-2">
                  <div className="text-[11px] text-[#7A6656]">
                    {t('Đã cấp:', 'Issued:')} <b className="text-[#3B281A]">{v.stats?.issued || 0}</b>
                    {v.usage_limit_total > 0 ? `/${v.usage_limit_total}` : ''} •{' '}
                    {t('Đã dùng:', 'Used:')} <b className="text-[#234E36]">{v.stats?.redeemed || 0}</b>
                  </div>
                  {canUpdateVoucher && (
                    <button
                      type="button"
                      onClick={() => {
                        setAssignModalVoucher(v);
                        setAssignMode('tier');
                        setAssignTier(v.target_tier || 'ALL');
                        setAssignQty(v.usage_limit_per_member || 1);
                        setAssignSelectedIds([]);
                      }}
                      className="px-3 py-1.5 rounded-lg bg-[#224B85] text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Send className="w-3 h-3" /> {t('Cấp phát', 'Assign')}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          {/* Issued Vouchers History Table */}
          <div className="bg-white rounded-xl border border-[#E6DDD1] overflow-x-auto shadow-sm">
            <div className="px-4 py-2.5 border-b border-[#E6DDD1] bg-[#FAF7F2] font-extrabold text-xs text-[#3B281A]">
              {t(`Danh sách E-Voucher đã cấp phát gần nhất (${voucherData.issuances.length})`, `Recent Issued E-Vouchers (${voucherData.issuances.length})`)}
            </div>
            <table className="w-full text-xs">
              <thead className="bg-[#FFFDF9] text-[#6e5543] border-b border-[#EFE6DA]">
                <tr>
                  <th className="px-3 py-2 text-left">Serial Code</th>
                  <th className="px-3 py-2 text-left">{t('Khách hàng', 'Customer')}</th>
                  <th className="px-3 py-2 text-left">{t('Chương trình', 'Voucher')}</th>
                  <th className="px-3 py-2 text-left">{t('Ngày cấp / HSD', 'Issued / Expires')}</th>
                  <th className="px-3 py-2 text-center">{t('Trạng thái', 'Status')}</th>
                  <th className="px-3 py-2 text-left">{t('Đơn áp dụng', 'Redeemed Slip')}</th>
                  <th className="px-3 py-2 text-center">{t('Thao tác', 'Action')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0E8DC]">
                {voucherData.issuances.length === 0 ? (
                  <tr><td colSpan={7} className="p-6 text-center text-[#7A6656]">{t('Chưa có voucher nào được cấp phát. Nhấn nút "Cấp phát" trên thẻ Voucher ở trên để phát cho Nhóm hạng hoặc Cá nhân.', 'No vouchers issued yet. Click "Assign" on any Voucher card above.')}</td></tr>
                ) : voucherData.issuances.map((mv: any) => (
                  <tr key={mv.id} className="hover:bg-[#FAF7F2]">
                    <td className="px-3 py-2 font-mono font-bold text-[#3B281A]">{mv.serial_code}</td>
                    <td className="px-3 py-2">
                      <button type="button" onClick={() => setActiveMemberId(mv.member_id)} className="text-left hover:underline cursor-pointer">
                        <span className="font-bold text-[#224B85]">{mv.full_name}</span>{' '}
                        <span className="font-mono text-[10.5px] text-[#7A6656]">({mv.phone})</span>
                      </button>
                    </td>
                    <td className="px-3 py-2">{mv.voucher_name}</td>
                    <td className="px-3 py-2 font-mono text-[11px]">{mv.issued_at} → {mv.expires_at || '—'}</td>
                    <td className="px-3 py-2 text-center">
                      <span className={`text-[10.5px] font-bold px-2 py-0.5 rounded-full ${
                        mv.status === 'Available' ? 'bg-emerald-50 text-[#234E36]'
                          : mv.status === 'Redeemed' ? 'bg-blue-50 text-[#224B85]'
                            : 'bg-stone-100 text-stone-500'
                      }`}>
                        {mv.status}
                      </span>
                    </td>
                    <td className="px-3 py-2 font-mono text-[11px]">
                      {mv.redeemed_slip_no ? `${mv.redeemed_slip_no} (-${fmtVnd(mv.discount_applied_vnd)})` : '—'}
                    </td>
                    <td className="px-3 py-2 text-center">
                      {canUpdateVoucher && mv.status === 'Available' && (
                        <button type="button" onClick={() => handleRevokeIssuance(mv.id)} className="text-[11px] text-rose-600 hover:underline font-bold cursor-pointer">
                          {t('Thu hồi', 'Revoke')}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ═══ TAB 4: TIER SCHEMA & 2027 PROGRAM TERMS (EDITABLE) ═══ */}
      {subTab === 'policy' && (
        <div className="space-y-4">
          {!policy ? (
            <div className="bg-white rounded-xl border border-[#E6DDD1] p-8 text-center text-xs text-[#7A6656]">{t('Đang tải Thể lệ chương trình...', 'Loading policy...')}</div>
          ) : !editingPolicy ? (
            <div className="bg-white rounded-xl border border-[#E6DDD1] p-5 shadow-sm space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-extrabold text-[#3B281A]">{policy.title}</h2>
                  <p className="text-xs text-[#7A6656] mt-0.5">
                    {policy.subtitle} • <b>{fmtNum(policy.vnd_per_point)}đ = 1 {t('điểm', 'pt')}</b> • {t('Xét hạng', 'Rolling')} <b>{policy.rolling_months} {t('tháng', 'months')}</b>
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {canUpdateVoucher && (
                    <button
                      type="button"
                      onClick={() => { setPolicyDraft(JSON.parse(JSON.stringify(policy))); setEditingPolicy(true); }}
                      className="px-3.5 py-2 rounded-xl border border-[#DCCBB6] bg-[#FAF7F2] hover:bg-[#EFE6DA] text-[#3B281A] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Edit3 className="w-3.5 h-3.5" /> {t('Chỉnh sửa Hạng & Thể lệ', 'Edit Tiers & Policy')}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handlePrintPolicy}
                    className="px-3.5 py-2 rounded-xl bg-[#3B281A] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Printer className="w-4 h-4" /> {t('In bản A4 tại quầy', 'Print Counter A4')}
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-xs border border-[#E6DDD1] rounded-xl overflow-hidden">
                  <thead className="bg-[#FAF7F2] text-[#3B281A]">
                    <tr>
                      <th className="p-3 text-left border-b border-r border-[#E6DDD1] w-48">{t('Quyền lợi / Điều kiện', 'Benefit / Condition')}</th>
                      {policy.tiers.map((tr: any) => (
                        <th key={tr.code} className="p-3 text-left border-b border-r last:border-r-0 border-[#E6DDD1]">
                          <span className="px-2.5 py-0.5 rounded-full text-white font-bold" style={{ backgroundColor: tr.color || '#3B281A' }}>
                            {tr.code}
                          </span>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EFE6DA]">
                    <tr>
                      <td className="p-3 font-bold bg-[#FFFDF9] border-r border-[#E6DDD1]">{t(`Chi tiêu trong ${policy.rolling_months} tháng`, `${policy.rolling_months}-Month Spend`)}</td>
                      {policy.tiers.map((tr: any) => (
                        <td key={tr.code} className="p-3 border-r last:border-r-0 border-[#E6DDD1] font-semibold">
                          {tr.min_spend_vnd > 0 ? `Từ ${fmtVnd(tr.min_spend_vnd)} (${fmtNum(tr.min_points)} điểm)` : 'Từ 0đ (đăng ký đơn đầu tiên)'}
                        </td>
                      ))}
                    </tr>
                    <tr>
                      <td className="p-3 font-bold bg-[#FFFDF9] border-r border-[#E6DDD1]">{t('Tích điểm xét hạng', 'Points Earning')}</td>
                      {policy.tiers.map((tr: any) => (
                        <td key={tr.code} className="p-3 border-r last:border-r-0 border-[#E6DDD1]">{fmtNum(policy.vnd_per_point)}đ = 1 điểm</td>
                      ))}
                    </tr>
                    <tr>
                      <td className="p-3 font-bold bg-[#FFFDF9] border-r border-[#E6DDD1]">{t('Giảm giá mỗi đơn hàng', 'Per-Order Discount')}</td>
                      {policy.tiers.map((tr: any) => (
                        <td key={tr.code} className="p-3 border-r last:border-r-0 border-[#E6DDD1]">
                          {tr.order_discount_pct > 0 ? <b className="text-[#234E36]">Giảm {tr.order_discount_pct}%</b> : <span className="text-[#8E7C6D]">Không áp dụng</span>}
                        </td>
                      ))}
                    </tr>
                    <tr>
                      <td className="p-3 font-bold bg-[#FFFDF9] border-r border-[#E6DDD1]">{t('Quà khi vào hạng', 'Tier-Up Gift Voucher')}</td>
                      {policy.tiers.map((tr: any) => (
                        <td key={tr.code} className="p-3 border-r last:border-r-0 border-[#E6DDD1]">{tr.gift_voucher_text}</td>
                      ))}
                    </tr>
                    <tr>
                      <td className="p-3 font-bold bg-[#FFFDF9] border-r border-[#E6DDD1]">{t('Tháng sinh nhật (1 đơn)', 'Birthday Month (1 Order)')}</td>
                      {policy.tiers.map((tr: any) => (
                        <td key={tr.code} className="p-3 border-r last:border-r-0 border-[#E6DDD1]">{tr.birthday_text}</td>
                      ))}
                    </tr>
                    <tr>
                      <td className="p-3 font-bold bg-[#FFFDF9] border-r border-[#E6DDD1]">{t('Chăm sóc nội thất tại nhà', 'Free Home Furniture Care')}</td>
                      {policy.tiers.map((tr: any) => (
                        <td key={tr.code} className="p-3 border-r last:border-r-0 border-[#E6DDD1]">{tr.home_care_text}</td>
                      ))}
                    </tr>
                    <tr>
                      <td className="p-3 font-bold bg-[#FFFDF9] border-r border-[#E6DDD1]">{t('Quà Tặng', 'Member Gifts')}</td>
                      {policy.tiers.map((tr: any) => (
                        <td key={tr.code} className="p-3 border-r last:border-r-0 border-[#E6DDD1]">{tr.tet_gift_text}</td>
                      ))}
                    </tr>
                  </tbody>
                </table>
              </div>

              <div className="bg-amber-50/60 rounded-xl border border-amber-200/80 p-3.5 space-y-1 text-xs text-[#563C28]">
                <div><b>{t('Điều kiện dùng voucher:', 'Voucher terms:')}</b> {policy.notes_voucher}</div>
                <div><b>{t('Điều kiện giảm giá mỗi đơn:', 'Per-order discount terms:')}</b> {policy.notes_order_discount}</div>
              </div>

              <div className="bg-[#FAF7F2] rounded-xl border border-[#E6DDD1] p-4 space-y-2 text-xs text-[#3B281A]">
                <h3 className="font-extrabold text-sm">{t(`Thể lệ chương trình (${policy.rules.length} điều khoản)`, `Official Program Terms (${policy.rules.length} Articles)`)}</h3>
                <ol className="list-decimal pl-5 space-y-1.5 text-[#563C28]">
                  {policy.rules.map((r: any, idx: number) => (
                    <li key={idx}><b>{r.title}:</b> {r.body}</li>
                  ))}
                </ol>
              </div>
            </div>
          ) : policyDraft && (
            /* EDIT MODE FOR TIER SCHEMA & POLICY */
            <div className="bg-white rounded-xl border-2 border-[#3B281A] p-5 shadow-md space-y-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#EFE6DA]">
                <div>
                  <h2 className="text-base font-extrabold text-[#3B281A]">{t('Chỉnh sửa Điều kiện Hạng & Thể lệ Chương trình', 'Edit Tier Schema & Program Terms')}</h2>
                  <p className="text-[11px] text-[#7A6656]">{t('Lưu thay đổi sẽ tự động tính lại phân hạng toàn bộ khách hàng theo mốc điểm mới.', 'Saving automatically recalculates member tiers using updated thresholds.')}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button type="button" onClick={handleResetPolicy} className="px-3 py-1.5 rounded-lg border border-rose-200 bg-rose-50 text-rose-700 font-bold inline-flex items-center gap-1 cursor-pointer">
                    <RotateCcw className="w-3.5 h-3.5" /> {t('Mặc định 2027', 'Reset 2027')}
                  </button>
                  <button type="button" onClick={() => { setEditingPolicy(false); setPolicyDraft(null); }} className="px-3 py-1.5 rounded-lg bg-stone-100 font-bold cursor-pointer">
                    {t('Hủy', 'Cancel')}
                  </button>
                  <button type="button" disabled={savingPolicy} onClick={handleSavePolicy} className="px-4 py-1.5 rounded-lg bg-[#234E36] text-white font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50">
                    <Save className="w-3.5 h-3.5" /> {savingPolicy ? t('Đang lưu...', 'Saving...') : t('Lưu thay đổi', 'Save Policy')}
                  </button>
                </div>
              </div>

              {/* General Parameters */}
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 bg-[#FAF7F2] p-3 rounded-xl border border-[#E6DDD1]">
                <div className="sm:col-span-2">
                  <label className="block font-bold text-[#6e5543] mb-1">{t('Tên chương trình', 'Program Title')}</label>
                  <input value={policyDraft.title} onChange={e => setPolicyDraft({ ...policyDraft, title: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg border border-[#E6DDD1] bg-white" />
                </div>
                <div>
                  <label className="block font-bold text-[#6e5543] mb-1">{t('Tỷ lệ quy đổi (VNĐ = 1 điểm)', 'VND per 1 Point')}</label>
                  <input type="number" min={1000} step={1000} value={policyDraft.vnd_per_point} onChange={e => setPolicyDraft({ ...policyDraft, vnd_per_point: Number(e.target.value) })} className="w-full px-2.5 py-1.5 rounded-lg border border-[#E6DDD1] bg-white font-mono" />
                </div>
                <div>
                  <label className="block font-bold text-[#6e5543] mb-1">{t('Chu kỳ xét hạng (tháng)', 'Rolling Window (months)')}</label>
                  <input type="number" min={1} max={36} value={policyDraft.rolling_months} onChange={e => setPolicyDraft({ ...policyDraft, rolling_months: Number(e.target.value) })} className="w-full px-2.5 py-1.5 rounded-lg border border-[#E6DDD1] bg-white font-mono" />
                </div>
                <div className="sm:col-span-4">
                  <label className="block font-bold text-[#6e5543] mb-1">{t('Mô tả phụ / Ngày hiệu lực', 'Subtitle / Effective Date')}</label>
                  <input value={policyDraft.subtitle} onChange={e => setPolicyDraft({ ...policyDraft, subtitle: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg border border-[#E6DDD1] bg-white" />
                </div>
              </div>

              {/* 4-Tier Matrix Editor */}
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
                {policyDraft.tiers.map((tr: any, idx: number) => {
                  const updateTier = (patch: any) => {
                    const next = [...policyDraft.tiers];
                    next[idx] = { ...next[idx], ...patch };
                    setPolicyDraft({ ...policyDraft, tiers: next });
                  };
                  return (
                    <div key={tr.code} className="rounded-xl border border-[#DCCBB6] bg-[#FFFDF9] p-3 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="px-2.5 py-0.5 rounded-full text-white font-bold" style={{ backgroundColor: tr.color }}>{tr.code}</span>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[10.5px] font-semibold text-[#6e5543]">{t('Chi tiêu tối thiểu (đ)', 'Min Spend (VND)')}</label>
                          <input
                            type="number"
                            value={tr.min_spend_vnd}
                            onChange={e => {
                              const sp = Math.max(0, Number(e.target.value) || 0);
                              const pts = Math.floor(sp / Math.max(1000, policyDraft.vnd_per_point || 10000));
                              updateTier({ min_spend_vnd: sp, min_points: pts });
                            }}
                            className="w-full px-2 py-1 rounded border border-[#E6DDD1] font-mono bg-white"
                          />
                        </div>
                        <div>
                          <label className="block text-[10.5px] font-semibold text-[#6e5543]">{t('Điểm tối thiểu', 'Min Points')}</label>
                          <input type="number" value={tr.min_points} onChange={e => updateTier({ min_points: Number(e.target.value) })} className="w-full px-2 py-1 rounded border border-[#E6DDD1] font-mono bg-white" />
                        </div>
                        <div>
                          <label className="block text-[10.5px] font-semibold text-[#6e5543]">{t('Giảm mỗi đơn (%)', 'Order Disc (%)')}</label>
                          <input type="number" step={0.5} value={tr.order_discount_pct} onChange={e => updateTier({ order_discount_pct: Number(e.target.value) })} className="w-full px-2 py-1 rounded border border-[#E6DDD1] font-mono bg-white" />
                        </div>
                        <div>
                          <label className="block text-[10.5px] font-semibold text-[#6e5543]">{t('Chăm sóc/năm', 'Home Care/yr')}</label>
                          <input type="number" min={0} value={tr.home_care_per_year} onChange={e => updateTier({ home_care_per_year: Number(e.target.value) })} className="w-full px-2 py-1 rounded border border-[#E6DDD1] font-mono bg-white" />
                        </div>
                      </div>
                      <div>
                        <label className="block text-[10.5px] font-semibold text-[#6e5543]">{t('Quà vào hạng', 'Tier-Up Voucher')}</label>
                        <textarea rows={2} value={tr.gift_voucher_text} onChange={e => updateTier({ gift_voucher_text: e.target.value })} className="w-full px-2 py-1 rounded border border-[#E6DDD1] bg-white" />
                      </div>
                      <div>
                        <label className="block text-[10.5px] font-semibold text-[#6e5543]">{t('Ưu đãi sinh nhật', 'Birthday Offer')}</label>
                        <input value={tr.birthday_text} onChange={e => updateTier({ birthday_text: e.target.value })} className="w-full px-2 py-1 rounded border border-[#E6DDD1] bg-white" />
                      </div>
                      <div>
                        <label className="block text-[10.5px] font-semibold text-[#6e5543]">{t('Chăm sóc nội thất', 'Home Care')}</label>
                        <input value={tr.home_care_text} onChange={e => updateTier({ home_care_text: e.target.value })} className="w-full px-2 py-1 rounded border border-[#E6DDD1] bg-white" />
                      </div>
                      <div>
                        <label className="block text-[10.5px] font-semibold text-[#6e5543]">{t('Quà Tặng', 'Member Gifts')}</label>
                        <input value={tr.tet_gift_text} onChange={e => updateTier({ tet_gift_text: e.target.value })} className="w-full px-2 py-1 rounded border border-[#E6DDD1] bg-white" />
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Voucher & Discount Conditions */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-[#6e5543] mb-1">{t('Điều kiện dùng voucher', 'Voucher Terms')}</label>
                  <textarea rows={2} value={policyDraft.notes_voucher} onChange={e => setPolicyDraft({ ...policyDraft, notes_voucher: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg border border-[#E6DDD1]" />
                </div>
                <div>
                  <label className="block font-bold text-[#6e5543] mb-1">{t('Điều kiện giảm giá mỗi đơn', 'Per-Order Discount Terms')}</label>
                  <textarea rows={2} value={policyDraft.notes_order_discount} onChange={e => setPolicyDraft({ ...policyDraft, notes_order_discount: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg border border-[#E6DDD1]" />
                </div>
              </div>

              {/* Editable Program Articles */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="font-extrabold text-sm text-[#3B281A]">{t('Các điều khoản Thể lệ chương trình', 'Program Articles')}</h3>
                  <button
                    type="button"
                    onClick={() => setPolicyDraft({ ...policyDraft, rules: [...policyDraft.rules, { title: t('Điều khoản mới', 'New Article'), body: '' }] })}
                    className="px-2.5 py-1 rounded-lg bg-[#FAF7F2] border border-[#DCCBB6] text-[#3B281A] font-bold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" /> {t('Thêm điều khoản', 'Add Article')}
                  </button>
                </div>
                <div className="space-y-2">
                  {policyDraft.rules.map((r: any, idx: number) => (
                    <div key={idx} className="flex items-start gap-2 bg-[#FAF7F2] p-2.5 rounded-xl border border-[#E6DDD1]">
                      <span className="font-mono font-bold text-[#6e5543] pt-1.5 w-6 text-center">{idx + 1}.</span>
                      <input
                        value={r.title}
                        onChange={e => {
                          const next = [...policyDraft.rules];
                          next[idx] = { ...next[idx], title: e.target.value };
                          setPolicyDraft({ ...policyDraft, rules: next });
                        }}
                        placeholder={t('Tiêu đề mục', 'Title')}
                        className="w-40 shrink-0 px-2 py-1.5 rounded-lg border border-[#E6DDD1] bg-white font-bold"
                      />
                      <textarea
                        rows={2}
                        value={r.body}
                        onChange={e => {
                          const next = [...policyDraft.rules];
                          next[idx] = { ...next[idx], body: e.target.value };
                          setPolicyDraft({ ...policyDraft, rules: next });
                        }}
                        placeholder={t('Nội dung điều khoản...', 'Article content...')}
                        className="flex-1 px-2.5 py-1.5 rounded-lg border border-[#E6DDD1] bg-white"
                      />
                      <button
                        type="button"
                        onClick={() => setPolicyDraft({ ...policyDraft, rules: policyDraft.rules.filter((_: any, i: number) => i !== idx) })}
                        className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 cursor-pointer"
                        title={t('Xóa điều khoản', 'Remove article')}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ═══ MODAL: CUSTOMER DETAIL ═══ */}
      {activeMemberId !== null && (
        <Suspense fallback={null}>
          <MembershipCustomerModal
            memberId={activeMemberId}
            user={user}
            vouchersCatalog={voucherData.vouchers}
            onClose={() => setActiveMemberId(null)}
            onChanged={() => {
              if (subTab === 'customers') loadCustomers(true);
              if (subTab === 'dashboard') loadDashboard(true);
              if (subTab === 'vouchers') loadVouchers(true);
            }}
            onToast={onToast}
            onNavigate={onNavigate}
          />
        </Suspense>
      )}

      {/* ═══ MODAL: ADD NEW MEMBER ═══ */}
      {showNewMember && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form onSubmit={handleCreateMember} className="bg-white rounded-2xl border border-[#DCCBB6] shadow-2xl w-full max-w-xl p-5 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-extrabold text-[#3B281A]">{t('Đăng ký Khách hàng Thành viên mới', 'Register New Member')}</h3>
              <button type="button" onClick={() => setShowNewMember(false)} className="p-1 cursor-pointer"><X className="w-4 h-4" /></button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-[#6e5543] mb-1">{t('Họ và tên *', 'Full Name *')}</label>
                <input required value={newMember.full_name} onChange={e => setNewMember({ ...newMember, full_name: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg border border-[#E6DDD1]" />
              </div>
              <div>
                <label className="block font-semibold text-[#6e5543] mb-1">{t('Số điện thoại (ID) *', 'Phone Number *')}</label>
                <input required value={newMember.phone} onChange={e => setNewMember({ ...newMember, phone: e.target.value })} placeholder="09xxxxxxxx" className="w-full px-2.5 py-1.5 rounded-lg border border-[#E6DDD1] font-mono" />
              </div>
              <div>
                <label className="block font-semibold text-[#6e5543] mb-1">{t('Ngày sinh (tùy chọn)', 'Birthday (optional)')}</label>
                <input type="date" value={newMember.birthday} onChange={e => setNewMember({ ...newMember, birthday: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg border border-[#E6DDD1]" />
              </div>
              <div>
                <label className="block font-semibold text-[#6e5543] mb-1">Email</label>
                <input type="email" value={newMember.email} onChange={e => setNewMember({ ...newMember, email: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg border border-[#E6DDD1]" />
              </div>
              <div>
                <label className="block font-semibold text-[#6e5543] mb-1">{t('Kênh mua hàng', 'Channel')}</label>
                <select value={newMember.source_channel} onChange={e => setNewMember({ ...newMember, source_channel: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg border border-[#E6DDD1] bg-white">
                  {['Store', 'Website', 'Facebook', 'Instagram', 'Zalo OA', 'Referral'].map(ch => <option key={ch} value={ch}>{ch}</option>)}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-[#6e5543] mb-1">{t('Mã hóa đơn đầu tiên (No Slip)', 'Initial POS Slip No.')}</label>
                <input value={newMember.initial_slip_no} onChange={e => setNewMember({ ...newMember, initial_slip_no: e.target.value })} placeholder="300102..." className="w-full px-2.5 py-1.5 rounded-lg border border-[#E6DDD1] font-mono" />
              </div>
            </div>
            <div>
              <label className="block font-semibold text-[#6e5543] mb-1">{t('Địa chỉ', 'Address')}</label>
              <input value={newMember.address} onChange={e => setNewMember({ ...newMember, address: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg border border-[#E6DDD1]" />
            </div>
            <div className="p-2.5 rounded-xl bg-rose-50/60 border border-rose-200/80 space-y-2">
              <label className="inline-flex items-center gap-2 font-bold text-rose-900 cursor-pointer">
                <input type="checkbox" checked={newMember.is_jcch} onChange={e => setNewMember({ ...newMember, is_jcch: e.target.checked })} />
                <span>{t('Khách có Thẻ hội viên JCCH (Hiệp hội DN Nhật Bản tại TP.HCM — ưu đãi 5%)', 'Holds JCCH Member Card (-5%)')}</span>
              </label>
              {newMember.is_jcch && (
                <input
                  value={newMember.jcch_company}
                  onChange={e => setNewMember({ ...newMember, jcch_company: e.target.value })}
                  placeholder={t('Tên doanh nghiệp hội viên JCCH / Ghi chú thẻ (tùy chọn)...', 'JCCH Member Company (optional)...')}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-rose-200 bg-white text-xs"
                />
              )}
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowNewMember(false)} className="px-3 py-1.5 rounded-lg bg-stone-100 font-bold cursor-pointer">{t('Hủy', 'Cancel')}</button>
              <button type="submit" className="px-4 py-1.5 rounded-lg bg-[#3B281A] text-white font-bold cursor-pointer">{t('Tạo Thành viên', 'Create Member')}</button>
            </div>
          </form>
        </div>
      )}

      {/* ═══ MODAL: CREATE NEW VOUCHER ═══ */}
      {showNewVoucher && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form onSubmit={handleCreateVoucher} className="bg-white rounded-2xl border border-[#DCCBB6] shadow-2xl w-full max-w-2xl p-5 space-y-3 text-xs max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-extrabold text-[#3B281A]">{t('Tạo chương trình E-Voucher mới', 'Create New E-Voucher Campaign')}</h3>
              <button type="button" onClick={() => setShowNewVoucher(false)} className="p-1 cursor-pointer"><X className="w-4 h-4" /></button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-[#6e5543] mb-1">{t('Mã Voucher *', 'Voucher Code *')}</label>
                <input required value={newVoucher.code} onChange={e => setNewVoucher({ ...newVoucher, code: e.target.value.toUpperCase() })} placeholder="VD: BN-VIP-TET2027" className="w-full px-2.5 py-1.5 rounded-lg border border-[#E6DDD1] font-mono" />
              </div>
              <div>
                <label className="block font-semibold text-[#6e5543] mb-1">{t('Hạng mục tiêu', 'Target Tier')}</label>
                <select value={newVoucher.target_tier} onChange={e => setNewVoucher({ ...newVoucher, target_tier: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg border border-[#E6DDD1] bg-white">
                  <option value="ALL">{t('Tất cả hạng (ALL)', 'All Tiers')}</option>
                  <option value="Bronze">Bronze</option>
                  <option value="Silver">Silver</option>
                  <option value="Gold">Gold</option>
                  <option value="Diamond">Diamond</option>
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="block font-semibold text-[#6e5543] mb-1">{t('Tên chương trình Voucher *', 'Voucher Name *')}</label>
                <input required value={newVoucher.name} onChange={e => setNewVoucher({ ...newVoucher, name: e.target.value })} placeholder="VD: E-Voucher Tri ân Khách hàng Gold 200.000đ" className="w-full px-2.5 py-1.5 rounded-lg border border-[#E6DDD1]" />
              </div>
              <div>
                <label className="block font-semibold text-[#6e5543] mb-1">{t('Hình thức giảm', 'Discount Type')}</label>
                <select value={newVoucher.discount_type} onChange={e => setNewVoucher({ ...newVoucher, discount_type: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg border border-[#E6DDD1] bg-white">
                  <option value="FIXED">{t('Giảm tiền mặt (VNĐ)', 'Fixed Amount (VND)')}</option>
                  <option value="PERCENT">{t('Giảm theo % (có trần tối đa)', 'Percentage (with max cap)')}</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-[#6e5543] mb-1">{newVoucher.discount_type === 'PERCENT' ? t('Mức giảm (%)', 'Discount (%)') : t('Giá trị giảm (VNĐ)', 'Discount (VND)')}</label>
                <input type="number" required value={newVoucher.discount_value} onChange={e => setNewVoucher({ ...newVoucher, discount_value: Number(e.target.value) })} className="w-full px-2.5 py-1.5 rounded-lg border border-[#E6DDD1] font-mono" />
              </div>
              <div>
                <label className="block font-semibold text-[#6e5543] mb-1">{t('Đơn tối thiểu (VNĐ)', 'Min Order (VND)')}</label>
                <input type="number" value={newVoucher.min_order_vnd} onChange={e => setNewVoucher({ ...newVoucher, min_order_vnd: Number(e.target.value) })} className="w-full px-2.5 py-1.5 rounded-lg border border-[#E6DDD1] font-mono" />
              </div>
              <div>
                <label className="block font-semibold text-[#6e5543] mb-1">{t('Giảm tối đa (VNĐ)', 'Max Cap (VND)')}</label>
                <input type="number" value={newVoucher.max_discount_vnd} onChange={e => setNewVoucher({ ...newVoucher, max_discount_vnd: Number(e.target.value) })} className="w-full px-2.5 py-1.5 rounded-lg border border-[#E6DDD1] font-mono" />
              </div>
              <div>
                <label className="block font-semibold text-[#6e5543] mb-1">{t('Hiệu lực (số ngày từ lúc cấp)', 'Validity (days)')}</label>
                <input type="number" value={newVoucher.validity_days} onChange={e => setNewVoucher({ ...newVoucher, validity_days: Number(e.target.value) })} className="w-full px-2.5 py-1.5 rounded-lg border border-[#E6DDD1] font-mono" />
              </div>
              <div>
                <label className="block font-semibold text-[#6e5543] mb-1">{t('Hạn chót cố định (tùy chọn)', 'Fixed Expiry Date (opt.)')}</label>
                <input type="date" value={newVoucher.valid_to} onChange={e => setNewVoucher({ ...newVoucher, valid_to: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg border border-[#E6DDD1]" />
              </div>
              <div>
                <label className="block font-semibold text-[#6e5543] mb-1">{t('Hạn mức tổng lượt cấp (0 = không giới hạn)', 'Total Quota (0 = unlimited)')}</label>
                <input type="number" value={newVoucher.usage_limit_total} onChange={e => setNewVoucher({ ...newVoucher, usage_limit_total: Number(e.target.value) })} className="w-full px-2.5 py-1.5 rounded-lg border border-[#E6DDD1] font-mono" />
              </div>
              <div>
                <label className="block font-semibold text-[#6e5543] mb-1">{t('Tối đa / khách hàng', 'Max per Member')}</label>
                <input type="number" min={1} value={newVoucher.usage_limit_per_member} onChange={e => setNewVoucher({ ...newVoucher, usage_limit_per_member: Number(e.target.value) })} className="w-full px-2.5 py-1.5 rounded-lg border border-[#E6DDD1] font-mono" />
              </div>
            </div>
            <div className="flex flex-wrap gap-4 pt-1">
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={newVoucher.stackable_with_tier} onChange={e => setNewVoucher({ ...newVoucher, stackable_with_tier: e.target.checked })} />
                <span>{t('Cộng dồn giảm theo hạng (≤20%)', 'Stack with Tier % (≤20%)')}</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={newVoucher.stackable_with_voucher} onChange={e => setNewVoucher({ ...newVoucher, stackable_with_voucher: e.target.checked })} />
                <span>{t('Cho phép áp dụng chồng nhiều voucher', 'Allow stacking multiple vouchers')}</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={newVoucher.exclude_discount_30pct} onChange={e => setNewVoucher({ ...newVoucher, exclude_discount_30pct: e.target.checked })} />
                <span>{t('Không áp dụng SP giảm ≥30%', 'Exclude ≥30% discounted items')}</span>
              </label>
            </div>
            <div>
              <label className="block font-semibold text-[#6e5543] mb-1">{t('Mô tả / Điều kiện', 'Description / Terms')}</label>
              <textarea rows={2} value={newVoucher.description} onChange={e => setNewVoucher({ ...newVoucher, description: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg border border-[#E6DDD1]" />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowNewVoucher(false)} className="px-3 py-1.5 rounded-lg bg-stone-100 font-bold cursor-pointer">{t('Hủy', 'Cancel')}</button>
              <button type="submit" className="px-4 py-1.5 rounded-lg bg-[#3B281A] text-white font-bold cursor-pointer">{t('Lưu Voucher', 'Save Voucher')}</button>
            </div>
          </form>
        </div>
      )}

      {/* ═══ MODAL: ASSIGN VOUCHER TO TIER GROUP OR SPECIFIC MEMBERS ═══ */}
      {assignModalVoucher && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form onSubmit={handleAssignVoucher} className="bg-white rounded-2xl border border-[#DCCBB6] shadow-2xl w-full max-w-xl p-5 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-extrabold text-[#3B281A]">
                {t('Cấp phát E-Voucher:', 'Assign E-Voucher:')} <span className="font-mono text-[#224B85]">{assignModalVoucher.code}</span>
              </h3>
              <button type="button" onClick={() => setAssignModalVoucher(null)} className="p-1 cursor-pointer"><X className="w-4 h-4" /></button>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setAssignMode('tier')}
                className={`flex-1 py-2 rounded-xl font-bold border cursor-pointer ${assignMode === 'tier' ? 'bg-[#3B281A] text-white border-[#3B281A]' : 'bg-[#FAF7F2] text-[#563C28] border-[#E6DDD1]'}`}
              >
                {t('Gán theo Nhóm Hạng', 'Assign by Tier Group')}
              </button>
              <button
                type="button"
                onClick={() => setAssignMode('members')}
                className={`flex-1 py-2 rounded-xl font-bold border cursor-pointer ${assignMode === 'members' ? 'bg-[#3B281A] text-white border-[#3B281A]' : 'bg-[#FAF7F2] text-[#563C28] border-[#E6DDD1]'}`}
              >
                {t(`Chọn từng Khách hàng (${assignSelectedIds.length})`, `Select Specific Members (${assignSelectedIds.length})`)}
              </button>
            </div>

            {assignMode === 'tier' ? (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-[#6e5543] mb-1">{t('Nhóm hạng nhận', 'Target Tier')}</label>
                  <select value={assignTier} onChange={e => setAssignTier(e.target.value)} className="w-full px-2.5 py-1.5 rounded-lg border border-[#E6DDD1] bg-white">
                    <option value="ALL">{t('Toàn bộ Thành viên', 'All Active Members')}</option>
                    <option value="Diamond">Diamond</option>
                    <option value="Gold">Gold</option>
                    <option value="Silver">Silver</option>
                    <option value="Bronze">Bronze</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-[#6e5543] mb-1">{t('Số lượng / KH', 'Qty / Member')}</label>
                  <input type="number" min={1} max={5} value={assignQty} onChange={e => setAssignQty(Number(e.target.value))} className="w-full px-2.5 py-1.5 rounded-lg border border-[#E6DDD1] font-mono" />
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <input
                  value={assignMemberSearch}
                  onChange={e => setAssignMemberSearch(e.target.value)}
                  placeholder={t('Tìm tên / SĐT khách hàng...', 'Search customer name / phone...')}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-[#E6DDD1]"
                />
                <div className="max-h-52 overflow-y-auto border border-[#E6DDD1] rounded-xl divide-y divide-[#F0E8DC]">
                  {custData.customers
                    .filter(m => !m.is_excluded && (!assignMemberSearch.trim() || `${m.full_name} ${m.phone} ${m.member_code}`.toLowerCase().includes(assignMemberSearch.toLowerCase())))
                    .slice(0, 60)
                    .map(m => {
                      const checked = assignSelectedIds.includes(m.id);
                      return (
                        <label key={m.id} className="flex items-center justify-between px-3 py-1.5 hover:bg-[#FAF7F2] cursor-pointer">
                          <span className="inline-flex items-center gap-2">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={e => setAssignSelectedIds(prev => e.target.checked ? [...prev, m.id] : prev.filter(id => id !== m.id))}
                            />
                            <span className="font-bold text-[#3B281A]">{m.full_name}</span>
                            <span className="font-mono text-[#7A6656]">{m.phone}</span>
                          </span>
                          <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${TIER_STYLES[m.tier]?.badge || ''}`}>{m.tier}</span>
                        </label>
                      );
                    })}
                </div>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setAssignModalVoucher(null)} className="px-3 py-1.5 rounded-lg bg-stone-100 font-bold cursor-pointer">{t('Hủy', 'Cancel')}</button>
              <button
                type="submit"
                disabled={assignMode === 'members' && assignSelectedIds.length === 0}
                className="px-4 py-1.5 rounded-lg bg-[#224B85] text-white font-bold cursor-pointer disabled:opacity-40"
              >
                {t('Xác nhận Cấp phát', 'Confirm Issuance')}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
