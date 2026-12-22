import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle, Award, CheckCircle2, Edit3, FileCheck2,
  FileSpreadsheet, FileText, Info, Lock, Plus, Printer, Receipt, RefreshCw,
  Search, ShieldCheck, SlidersHorizontal, Trash2, Unlock, UserCheck, Users, X,
} from 'lucide-react';
import { apiDownload, apiGet, apiSend, AuthUser, canDo, fmtNum, fmtVnd } from '../api';
import { useI18n } from '../i18n';
import NumberInput from './NumberInput';

interface Props {
  user: AuthUser;
  onToast: (msg: string, tone?: 'ok' | 'err') => void;
}

type InnerTab = 'roster' | 'receipts' | 'config' | 'acc';
type FormId = 'form1' | 'form2' | 'form3' | 'form4' | 'form5';

const STATUS_META: Record<string, { vi: string; en: string; cls: string }> = {
  Draft: { vi: 'Dự thảo', en: 'Draft', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  Submitted: { vi: 'Trình duyệt', en: 'Submitted', cls: 'bg-blue-50 text-[#224B85] border-blue-200' },
  Approved: { vi: 'Đã duyệt gửi ACC', en: 'Approved (Sent to ACC)', cls: 'bg-emerald-50 text-[#234E36] border-emerald-200' },
  Paid: { vi: 'Đã chi trả', en: 'Paid', cls: 'bg-[#3B281A] text-white border-[#3B281A]' },
};

const SOP_STEPS = [
  { no: 1, titleVi: 'Thu thập dữ liệu', titleEn: 'Collect Data', pic: 'Sale Manager / ASM', descVi: 'HĐ chi tiết (+VAT), DT Cửa hàng (-VAT), DT BENOM (-VAT) & dữ liệu nhân sự.', descEn: 'Receipt values (+VAT), Store rev (-VAT), BENOM rev (-VAT) & HR data.' },
  { no: 2, titleVi: 'Kiểm tra trần DT', titleEn: 'Check Revenue Cap', pic: 'Sale Manager / ASM', descVi: 'Áp dụng quy chế khi doanh thu tháng dưới 1 tỷ VND (-VAT).', descEn: 'Policy applies when monthly revenue is under 1B VND (-VAT).' },
  { no: 3, titleVi: 'Xét 2 tiêu chí thưởng', titleEn: 'Evaluate 2 Criteria', pic: 'Sale Manager / ASM', descVi: 'TC1: Hóa đơn (+VAT) cho Store Team khi DT CH ≥110% MoM. TC2: Quỹ DT BENOM chia đều.', descEn: 'C1: Receipt (+VAT) for Store Team at ≥110% MoM. C2: BENOM pool shared equally.' },
  { no: 4, titleVi: 'Tổng hợp tiền thưởng', titleEn: 'Consolidate Bonus', pic: 'Sale Manager / ASM', descVi: 'Cộng thưởng cá nhân + phần chia đều tập thể + điều chỉnh Form 5.', descEn: 'Sum individual + equal team share + Form 5 adjustments.' },
  { no: 5, titleVi: 'Kiểm tra ĐK Nhân sự', titleEn: 'Verify HR Criteria', pic: 'Sale Manager & HR', descVi: 'NV chính thức · Không kỷ luật trong tháng · Còn làm việc tới ngày chi.', descEn: 'Official staff · No discipline in month · Still active on payout date.' },
  { no: 6, titleVi: 'Đề nghị thanh toán ACC', titleEn: 'Payment Request to ACC', pic: 'Sale Manager / ASM', descVi: 'Lập đề nghị gửi Kế toán. Đại diện nhận thưởng: Quản lý Thương hiệu.', descEn: 'Submit payment request to ACC. Recipient: Brand Manager.' },
  { no: 7, titleVi: 'Chi trả & Lưu hồ sơ', titleEn: 'Disburse & Archive', pic: 'Brand Manager & ACC', descVi: 'Chi trả theo danh sách, nhân viên ký nhận & lưu trữ 5 biểu mẫu.', descEn: 'Disburse per list, staff sign-off & archive all 5 SOP forms.' },
];

const ISSUE_TYPES = [
  'Phân bổ lại hóa đơn',
  'Đồng tư vấn / Chia thưởng',
  'Đổi tên thu ngân POS',
  'Xử lý đơn đổi trả (Return)',
  'Ngoại lệ nhân sự',
  'Khác',
];

function escHtml(v: any): string {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtMoney(v: any): string {
  return `${Math.round(Number(v) || 0).toLocaleString('vi-VN')} đ`;
}

function fmtShortMoney(v: any, lang: 'vi' | 'en'): string {
  const n = Number(v);
  if (!Number.isFinite(n) || n === 0) return '0';
  const sign = n < 0 ? '-' : '';
  const abs = Math.abs(n);
  const trimDec = (numVal: number, digits: number) =>
    numVal.toFixed(digits).replace(/(\.\d*?[1-9])0+$/, '$1').replace(/\.0+$/, '');
  if (abs >= 1e9) {
    const val = trimDec(abs / 1e9, 2);
    return lang === 'en' ? `${sign}${val}B` : `${sign}${val.replace('.', ',')} tỷ`;
  }
  if (abs >= 1e6) {
    const val = trimDec(abs / 1e6, 1);
    return lang === 'en' ? `${sign}${val}M` : `${sign}${val.replace('.', ',')} triệu`;
  }
  if (abs >= 1e3) {
    const val = trimDec(abs / 1e3, 1);
    return lang === 'en' ? `${sign}${val}K` : `${sign}${val.replace('.', ',')} nghìn`;
  }
  return `${sign}${fmtNum(abs)}`;
}

export default function SalesBonusPanel({ user, onToast }: Props) {
  const { lang, t } = useI18n();
  const canCreate = canDo(user, 'sales.bonus', 'create');
  const canUpdate = canDo(user, 'sales.bonus', 'update');
  const canDelete = canDo(user, 'sales.bonus', 'delete');
  const canExport = canDo(user, 'sales.bonus', 'export');
  const canApprove = canDo(user, 'sales.bonus', 'approve');

  const [month, setMonth] = useState<string>('');
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [saving, setSaving] = useState<boolean>(false);
  const [exporting, setExporting] = useState<boolean>(false);
  const [innerTab, setInnerTab] = useState<InnerTab>('roster');

  // Roster filters
  const [teamFilter, setTeamFilter] = useState<'ALL' | 'STORE' | 'BENOM_ALL' | 'EXCLUDED'>('ALL');
  const [rosterSearch, setRosterSearch] = useState('');

  // Receipt filters
  const [receiptEmpFilter, setReceiptEmpFilter] = useState('');
  const [receiptTierFilter, setReceiptTierFilter] = useState('ALL');
  const [receiptSearch, setReceiptSearch] = useState('');

  // Config form draft
  const [cfg, setCfg] = useState<any>(null);

  // Modals
  const [editingStaff, setEditingStaff] = useState<any>(null);
  const [showAddStaff, setShowAddStaff] = useState(false);
  const [newStaff, setNewStaff] = useState({ emp_code: '', full_name: '', role_title: '', department: 'Sales', team_group: 'STORE', pos_alias: '' });
  const [showForm5Modal, setShowForm5Modal] = useState(false);
  const [form5Draft, setForm5Draft] = useState({
    record_date: '',
    slip_no: '',
    emp_code: '',
    issue_type: ISSUE_TYPES[0],
    description: '',
    adjustment_vnd: 0,
    override_earner_code: '',
    resolution: '',
  });
  const [printForm, setPrintForm] = useState<FormId | null>(null);

  const syncCfgFromData = useCallback((res: any) => {
    const p = res?.period || {};
    setCfg({
      revenue_cap_excl: Number(p.revenue_cap_excl ?? 1000000000),
      store_growth_min_pct: Number(p.store_growth_min_pct ?? 110),
      store_rev_mode: p.store_rev_mode === 'manual' ? 'manual' : 'benom',
      store_rev_this_excl: Number(p.store_rev_this_excl ?? 0),
      store_rev_last_excl: Number(p.store_rev_last_excl ?? 0),
      benom_target_excl: Number(p.benom_target_excl ?? 400000000),
      benom_rev_override_excl:
        p.benom_rev_override_excl === null || p.benom_rev_override_excl === undefined
          ? ''
          : String(p.benom_rev_override_excl),
      tier_35m_reward: 500000,
      brand_manager_name: p.brand_manager_name || 'Trần Thị Quỳnh Nhi',
      prepared_by_name: p.prepared_by_name || 'Bùi Phạm Thanh Xuân',
      status: p.status === 'Submitted' ? 'Submitted' : 'Draft',
      notes: p.notes || '',
    });
  }, []);

  const load = useCallback(async (targetMonth?: string, opts?: { silent?: boolean }) => {
    if (!opts?.silent) setLoading(true);
    try {
      const m = targetMonth ?? month;
      const qs = m ? `?month=${encodeURIComponent(m)}` : '';
      const res = await apiGet(`/api/sales/bonus${qs}`, { force: true });
      setData(res);
      if (!m && res?.month) setMonth(res.month);
      syncCfgFromData(res);
    } catch (e: any) {
      onToast(e.message || 'Không tải được dữ liệu thưởng nhân viên.', 'err');
    } finally {
      if (!opts?.silent) setLoading(false);
    }
  }, [month, onToast, syncCfgFromData]);

  useEffect(() => {
    load(month || undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [month]);

  const isLocked = Number(data?.period?.locked) === 1;
  const statusMeta = STATUS_META[data?.period?.status || 'Draft'] || STATUS_META.Draft;

  const filteredRoster = useMemo(() => {
    const rows: any[] = data?.staff_rows || [];
    const q = rosterSearch.trim().toLowerCase();
    return rows.filter(r => {
      if (teamFilter !== 'ALL' && r.team_group !== teamFilter) return false;
      if (q) {
        const hay = `${r.emp_code} ${r.full_name} ${r.role_title} ${r.department} ${r.pos_alias}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [data?.staff_rows, teamFilter, rosterSearch]);

  const filteredReceipts = useMemo(() => {
    const rows: any[] = data?.qualifying_receipts || [];
    const q = receiptSearch.trim().toLowerCase();
    return rows.filter(r => {
      if (receiptEmpFilter && r.matched_emp_code !== receiptEmpFilter) return false;
      if (receiptTierFilter !== 'ALL' && r.tier_code !== receiptTierFilter) return false;
      if (q) {
        const hay = `${r.slip_no} ${r.sales_staff_raw} ${r.matched_full_name} ${r.sales_care_staff}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [data?.qualifying_receipts, receiptEmpFilter, receiptTierFilter, receiptSearch]);

  const updateStaffField = async (empCode: string, patch: Record<string, any>, successMsg?: string) => {
    if (!data?.month) return;
    setSaving(true);
    try {
      const res = await apiSend('/api/sales/bonus/staff', 'PUT', {
        sales_month: data.month,
        emp_code: empCode,
        ...patch,
      });
      setData(res);
      if (successMsg) onToast(successMsg, 'ok');
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleSyncStaff = async () => {
    if (!data?.month) return;
    setSaving(true);
    try {
      const res = await apiSend('/api/sales/bonus/staff', 'PUT', {
        sales_month: data.month,
        action: 'sync',
      });
      setData(res);
      onToast(
        res.sync_added > 0
          ? t(`Đã đồng bộ +${res.sync_added} nhân sự mới.`, `Synced +${res.sync_added} new staff.`)
          : t('Danh sách nhân sự đã đầy đủ.', 'Staff roster is already up to date.'),
        'ok'
      );
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleAddStaff = async () => {
    if (!data?.month) return;
    if (!newStaff.emp_code.trim() || !newStaff.full_name.trim()) {
      onToast(t('Vui lòng nhập Mã NV và Họ tên.', 'Please enter Employee Code and Name.'), 'err');
      return;
    }
    setSaving(true);
    try {
      const res = await apiSend('/api/sales/bonus/staff', 'PUT', {
        sales_month: data.month,
        action: 'add',
        ...newStaff,
      });
      setData(res);
      setShowAddStaff(false);
      setNewStaff({ emp_code: '', full_name: '', role_title: '', department: 'Sales', team_group: 'STORE', pos_alias: '' });
      onToast(t('Đã thêm nhân sự vào kỳ thưởng.', 'Added staff to bonus period.'), 'ok');
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveConfig = async () => {
    if (!data?.month || !cfg) return;
    setSaving(true);
    try {
      const res = await apiSend('/api/sales/bonus/period', 'PUT', {
        sales_month: data.month,
        ...cfg,
        benom_rev_override_excl: cfg.benom_rev_override_excl === '' ? null : Number(cfg.benom_rev_override_excl),
      });
      setData(res);
      syncCfgFromData(res);
      onToast(t('Đã lưu cấu hình quy chế thưởng.', 'Saved bonus policy configuration.'), 'ok');
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleLockAction = async (action: 'approve' | 'mark_paid' | 'unlock') => {
    if (!data?.month) return;
    const msg =
      action === 'approve'
        ? t(`Xác nhận DUYỆT & KHÓA kỳ thưởng ${data.month} để gửi Phòng Kế toán (ACC)?`, `Approve & LOCK ${data.month} bonus period for ACC?`)
        : action === 'mark_paid'
          ? t(`Xác nhận đã chi trả thưởng cho nhân viên kỳ ${data.month}?`, `Mark ${data.month} bonus period as PAID?`)
          : t(`Mở khóa kỳ thưởng ${data.month} về trạng thái Dự thảo?`, `Unlock ${data.month} bonus period back to Draft?`);
    if (!window.confirm(msg)) return;
    setSaving(true);
    try {
      const res = await apiSend('/api/sales/bonus/lock', 'POST', {
        sales_month: data.month,
        action,
      });
      setData(res);
      syncCfgFromData(res);
      onToast(
        action === 'approve'
          ? t('Đã duyệt & khóa kỳ thưởng gửi ACC.', 'Approved & locked for ACC.')
          : action === 'mark_paid'
            ? t('Đã cập nhật trạng thái Đã chi trả.', 'Marked as Paid.')
            : t('Đã mở khóa kỳ thưởng.', 'Unlocked period.'),
        'ok'
      );
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      setSaving(false);
    }
  };

  const openForm5ForReceipt = (r: any) => {
    setForm5Draft({
      record_date: String(r.sales_date || '').slice(0, 10),
      slip_no: r.slip_no,
      emp_code: r.matched_emp_code || '',
      issue_type: r.non_store_warning ? 'Phân bổ lại hóa đơn' : 'Đồng tư vấn / Chia thưởng',
      description: r.non_store_warning
        ? `HĐ ${r.slip_no} (${fmtMoney(r.net_sales_incl)}) do ${r.sales_staff_raw} (ngoài Store Team) bấm POS. Chuyển giao / ghi nhận lại cho nhân viên bán trực tiếp.`
        : `Xem xét phân bổ lại / điều chỉnh HĐ ${r.slip_no} (${fmtMoney(r.net_sales_incl)}) — Thu ngân POS: ${r.sales_staff_raw}.`,
      adjustment_vnd: 0,
      override_earner_code: '',
      resolution: '',
    });
    setShowForm5Modal(true);
  };

  const handleSaveForm5 = async () => {
    if (!data?.month) return;
    if (!form5Draft.description.trim()) {
      onToast(t('Vui lòng nhập diễn giải biên bản.', 'Please enter description.'), 'err');
      return;
    }
    setSaving(true);
    try {
      const res = await apiSend('/api/sales/bonus/transparency', 'POST', {
        sales_month: data.month,
        ...form5Draft,
        adjustment_vnd: Number(form5Draft.adjustment_vnd) || 0,
      });
      setData(res);
      setShowForm5Modal(false);
      setForm5Draft({
        record_date: '', slip_no: '', emp_code: '', issue_type: ISSUE_TYPES[0],
        description: '', adjustment_vnd: 0, override_earner_code: '', resolution: '',
      });
      onToast(t('Đã lưu Biên bản minh bạch (Form 5).', 'Saved Transparency Record (Form 5).'), 'ok');
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteForm5 = async (id: number) => {
    if (!window.confirm(t('Xóa biên bản xử lý minh bạch này?', 'Delete this transparency record?'))) return;
    setSaving(true);
    try {
      const res = await apiSend(`/api/sales/bonus/transparency/${id}`, 'DELETE');
      setData(res);
      onToast(t('Đã xóa biên bản minh bạch.', 'Deleted transparency record.'), 'ok');
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleExport = async () => {
    if (!data?.month) return;
    setExporting(true);
    try {
      await apiDownload(
        `/api/sales/bonus/export?month=${encodeURIComponent(data.month)}`,
        `BEN_SAL_Bonus_${data.month}.xlsx`
      );
      onToast(t('Đã xuất file Excel 6 sheets (5 biểu mẫu + chi tiết HĐ).', 'Exported 6-sheet Excel workbook.'), 'ok');
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      setExporting(false);
    }
  };

  const buildPrintHtml = (formId: FormId) => {
    if (!data) return '';
    const { period, gates, summary, staff_rows: staffRows = [], transparency_records: form5 = [] } = data;
    const titleMap: Record<FormId, string> = {
      form1: 'BIỂU MẪU 1: BẢNG DANH SÁCH TIỀN THƯỞNG THEO THÁNG',
      form2: 'BIỂU MẪU 2: ĐỀ NGHỊ THANH TOÁN TIỀN THƯỞNG (GỬI ACC)',
      form3: 'BIỂU MẪU 3: XÁC NHẬN KÝ NHẬN TIỀN THƯỞNG CỦA NHÂN VIÊN',
      form4: 'BIỂU MẪU 4: BÁO CÁO ĐỐI SOÁT TIỀN THƯỞNG THEO THÁNG',
      form5: 'BIỂU MẪU 5: BIÊN BẢN XỬ LÝ MINH BẠCH (NẾU CÓ)',
    };

    const sigBlock = `
      <table style="width:100%; border-collapse:collapse; margin-top:26px; font-size:11px;">
        <tr>
          <th style="border:1px solid #888; padding:6px; width:25%;">① Biên soạn<br/><span style="font-weight:normal;">Sale Manager / ASM</span></th>
          <th style="border:1px solid #888; padding:6px; width:25%;">② Kiểm tra &amp; Nhận đại diện<br/><span style="font-weight:normal;">Brand Manager</span></th>
          <th style="border:1px solid #888; padding:6px; width:25%;">③ Xác nhận<br/><span style="font-weight:normal;">Phòng Kế toán (ACC)</span></th>
          <th style="border:1px solid #888; padding:6px; width:25%;">④ Phê duyệt cuối<br/><span style="font-weight:normal;">Chairman &amp; GD</span></th>
        </tr>
        <tr>
          <td style="border:1px solid #888; height:64px; text-align:center; vertical-align:bottom; padding-bottom:6px;">${escHtml(period.prepared_by_name || '')}</td>
          <td style="border:1px solid #888; height:64px; text-align:center; vertical-align:bottom; padding-bottom:6px;">${escHtml(period.brand_manager_name || '')}</td>
          <td style="border:1px solid #888; height:64px; text-align:center; vertical-align:bottom; padding-bottom:6px;">Accountant Dept</td>
          <td style="border:1px solid #888; height:64px; text-align:center; vertical-align:bottom; padding-bottom:6px; font-weight:bold;">HAMA TAKESHI</td>
        </tr>
      </table>
    `;

    let body = '';
    if (formId === 'form1') {
      body = `
        <table style="width:100%; border-collapse:collapse; font-size:10px;">
          <thead>
            <tr style="background:#f3ece1;">
              <th style="border:1px solid #666; padding:5px;">STT</th>
              <th style="border:1px solid #666; padding:5px;">Mã NV</th>
              <th style="border:1px solid #666; padding:5px; text-align:left;">Họ tên</th>
              <th style="border:1px solid #666; padding:5px;">Nhóm</th>
              <th style="border:1px solid #666; padding:5px;">ĐK NS</th>
              <th style="border:1px solid #666; padding:5px; text-align:right;">SL HĐ ≥5M</th>
              <th style="border:1px solid #666; padding:5px; text-align:right;">Thưởng HĐ (+VAT)</th>
              <th style="border:1px solid #666; padding:5px; text-align:right;">Thưởng Tập thể</th>
              <th style="border:1px solid #666; padding:5px; text-align:right;">Điều chỉnh</th>
              <th style="border:1px solid #666; padding:5px; text-align:right;">Tổng thực nhận</th>
            </tr>
          </thead>
          <tbody>
            ${staffRows.map((s: any, i: number) => `
              <tr>
                <td style="border:1px solid #666; padding:4px; text-align:center;">${i + 1}</td>
                <td style="border:1px solid #666; padding:4px; text-align:center;">${escHtml(s.emp_code)}</td>
                <td style="border:1px solid #666; padding:4px;">${escHtml(s.full_name)}</td>
                <td style="border:1px solid #666; padding:4px; text-align:center;">${s.team_group === 'STORE' ? 'Store' : s.team_group === 'BENOM_ALL' ? 'BENOM' : 'Loại trừ'}</td>
                <td style="border:1px solid #666; padding:4px; text-align:center;">${s.hr_eligible ? 'Đạt' : escHtml(s.fail_reasons.join(', '))}</td>
                <td style="border:1px solid #666; padding:4px; text-align:right;">${s.qualifying_receipt_count}</td>
                <td style="border:1px solid #666; padding:4px; text-align:right;">${fmtMoney(s.qualified_receipt_bonus_vnd)}</td>
                <td style="border:1px solid #666; padding:4px; text-align:right;">${fmtMoney(s.team_share_vnd)}</td>
                <td style="border:1px solid #666; padding:4px; text-align:right;">${fmtMoney(s.total_adj_vnd)}</td>
                <td style="border:1px solid #666; padding:4px; text-align:right; font-weight:bold;">${fmtMoney(s.total_bonus_vnd)}</td>
              </tr>
            `).join('')}
            <tr style="background:#f3ece1; font-weight:bold;">
              <td colspan="5" style="border:1px solid #666; padding:5px;">TỔNG CỘNG (${summary.eligible_benom_count}/${summary.total_staff_count} NV đủ ĐK)</td>
              <td style="border:1px solid #666; padding:5px; text-align:right;">${summary.qualifying_receipts_count}</td>
              <td style="border:1px solid #666; padding:5px; text-align:right;">${fmtMoney(summary.qualified_receipt_total_vnd)}</td>
              <td style="border:1px solid #666; padding:5px; text-align:right;">${fmtMoney(summary.team_distributed_total_vnd)}</td>
              <td style="border:1px solid #666; padding:5px; text-align:right;">${fmtMoney(summary.adjustments_total_vnd)}</td>
              <td style="border:1px solid #666; padding:5px; text-align:right;">${fmtMoney(summary.final_payout_total_vnd)}</td>
            </tr>
          </tbody>
        </table>
      `;
    } else if (formId === 'form2') {
      body = `
        <div style="font-size:12px; line-height:1.7;">
          <p><strong>Kính gửi:</strong> Phòng Kế toán (Accountant Department — ACC)</p>
          <p><strong>Bộ phận đề nghị:</strong> Bộ phận BENOM — Công ty TNHH Kohnan Việt Nam</p>
          <p><strong>Căn cứ:</strong> Quy chế Thưởng Nhân viên mã <strong>BEN-SAL-Bonus-v1.0</strong> (hiệu lực 01/11/2026)</p>
          <p><strong>Người lập đề nghị:</strong> ${escHtml(period.prepared_by_name)}</p>
          <p><strong>Đại diện pháp nhân nhận tiền thưởng chi trả cho bộ phận:</strong> <strong>${escHtml(period.brand_manager_name)}</strong> (Quản lý Thương hiệu / Brand Manager)</p>
          <table style="width:100%; border-collapse:collapse; margin:14px 0; font-size:11.5px;">
            <tr style="background:#f3ece1;"><th style="border:1px solid #666; padding:6px; text-align:left;">Nội dung đề nghị thanh toán</th><th style="border:1px solid #666; padding:6px; text-align:right;">Số tiền (VND)</th></tr>
            <tr><td style="border:1px solid #666; padding:6px;">1. Thưởng hóa đơn cá nhân (+VAT) — áp dụng Store Team (${summary.eligible_store_count} NV đủ ĐK)</td><td style="border:1px solid #666; padding:6px; text-align:right;">${fmtMoney(summary.qualified_receipt_total_vnd)}</td></tr>
            <tr><td style="border:1px solid #666; padding:6px;">2. Quỹ thưởng tập thể BENOM (-VAT) chia đều (${summary.eligible_benom_count} NV × ${fmtMoney(summary.equal_team_share_vnd)})</td><td style="border:1px solid #666; padding:6px; text-align:right;">${fmtMoney(summary.team_distributed_total_vnd)}</td></tr>
            <tr><td style="border:1px solid #666; padding:6px;">3. Điều chỉnh / Biên bản minh bạch (Form 5: ${summary.transparency_count} biên bản)</td><td style="border:1px solid #666; padding:6px; text-align:right;">${fmtMoney(summary.adjustments_total_vnd)}</td></tr>
            <tr style="background:#f3ece1; font-weight:bold;"><td style="border:1px solid #666; padding:7px;">TỔNG CỘNG ĐỀ NGHỊ THANH TOÁN KỲ ${escHtml(data.month)}</td><td style="border:1px solid #666; padding:7px; text-align:right; font-size:13px;">${fmtMoney(summary.final_payout_total_vnd)}</td></tr>
          </table>
          <p><strong>Đính kèm:</strong> Biểu mẫu 1 (Bảng danh sách thưởng), Biểu mẫu 3 (Xác nhận ký nhận), Biểu mẫu 4 (Báo cáo đối soát), Biểu mẫu 5 (Biên bản minh bạch nếu có).</p>
        </div>
      `;
    } else if (formId === 'form3') {
      const list = staffRows.filter((s: any) => s.team_group !== 'EXCLUDED');
      body = `
        <table style="width:100%; border-collapse:collapse; font-size:10.5px;">
          <thead>
            <tr style="background:#f3ece1;">
              <th style="border:1px solid #666; padding:5px;">STT</th>
              <th style="border:1px solid #666; padding:5px;">Mã NV</th>
              <th style="border:1px solid #666; padding:5px; text-align:left;">Họ tên</th>
              <th style="border:1px solid #666; padding:5px;">Chức vụ</th>
              <th style="border:1px solid #666; padding:5px; text-align:right;">Số tiền thực nhận</th>
              <th style="border:1px solid #666; padding:5px; width:130px;">Ký nhận &amp; Họ tên</th>
              <th style="border:1px solid #666; padding:5px; width:90px;">Ngày nhận</th>
            </tr>
          </thead>
          <tbody>
            ${list.map((s: any, i: number) => `
              <tr>
                <td style="border:1px solid #666; padding:6px; text-align:center;">${i + 1}</td>
                <td style="border:1px solid #666; padding:6px; text-align:center;">${escHtml(s.emp_code)}</td>
                <td style="border:1px solid #666; padding:6px;">${escHtml(s.full_name)}</td>
                <td style="border:1px solid #666; padding:6px;">${escHtml(s.role_title)}</td>
                <td style="border:1px solid #666; padding:6px; text-align:right; font-weight:bold;">${fmtMoney(s.total_bonus_vnd)}</td>
                <td style="border:1px solid #666; padding:12px 6px; text-align:center; font-size:9px; color:#555;">${s.emp_signed ? `Đã xác nhận điện tử<br/>${escHtml(s.emp_signed_at)}` : ''}</td>
                <td style="border:1px solid #666; padding:6px;"></td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      `;
    } else if (formId === 'form4') {
      body = `
        <table style="width:100%; border-collapse:collapse; font-size:11px;">
          <tr style="background:#f3ece1;"><th style="border:1px solid #666; padding:6px; text-align:left;">Chỉ tiêu đối soát tháng ${escHtml(data.month)}</th><th style="border:1px solid #666; padding:6px; text-align:right;">Kết quả</th><th style="border:1px solid #666; padding:6px; text-align:left;">Đánh giá / Ghi chú</th></tr>
          <tr><td style="border:1px solid #666; padding:5px;">Doanh số BENOM (-VAT) tháng ${escHtml(data.month)}</td><td style="border:1px solid #666; padding:5px; text-align:right;">${fmtMoney(gates.benom_rev_this_excl)}</td><td style="border:1px solid #666; padding:5px;">So với ${escHtml(data.prev_month)}: ${gates.benom_growth_pct ?? 'N/A'}%</td></tr>
          <tr><td style="border:1px solid #666; padding:5px;">Điều kiện trần doanh thu (&lt; ${fmtMoney(gates.revenue_cap_excl)})</td><td style="border:1px solid #666; padding:5px; text-align:right;">${gates.revenue_cap_passed ? 'ĐẠT' : 'VƯỢT TRẦN'}</td><td style="border:1px solid #666; padding:5px;">Bước 2 Quy chế BEN-SAL-Bonus-v1.0</td></tr>
          <tr><td style="border:1px solid #666; padding:5px;">Doanh số Cửa hàng (-VAT) tháng này / tháng trước</td><td style="border:1px solid #666; padding:5px; text-align:right;">${fmtMoney(gates.store_rev_this_excl)} / ${fmtMoney(gates.store_rev_last_excl)}</td><td style="border:1px solid #666; padding:5px;">Tăng trưởng: ${gates.store_growth_pct ?? 'N/A'}% (${gates.store_growth_passed ? 'ĐẠT ≥110%' : 'CHƯA ĐẠT'})</td></tr>
          <tr><td style="border:1px solid #666; padding:5px;">Target BENOM (-VAT) &amp; % Hoàn thành</td><td style="border:1px solid #666; padding:5px; text-align:right;">${fmtMoney(gates.benom_target_excl)} (${gates.target_achievement_pct}%)</td><td style="border:1px solid #666; padding:5px;">Mốc đạt: ${escHtml(gates.team_pool_tier?.label)}</td></tr>
          <tr><td style="border:1px solid #666; padding:5px;">Quỹ thưởng Tập thể BENOM (-VAT)</td><td style="border:1px solid #666; padding:5px; text-align:right;">${fmtMoney(gates.team_pool_vnd)}</td><td style="border:1px solid #666; padding:5px;">Chia đều ${summary.eligible_benom_count} NV = ${fmtMoney(summary.equal_team_share_vnd)}/NV</td></tr>
          <tr><td style="border:1px solid #666; padding:5px;">Hóa đơn đạt mốc ≥ 5M (+VAT)</td><td style="border:1px solid #666; padding:5px; text-align:right;">${summary.qualifying_receipts_count} hóa đơn</td><td style="border:1px solid #666; padding:5px;">5M: ${summary.tier_counts.T1_5M} · 15M: ${summary.tier_counts.T2_15M} · 25M: ${summary.tier_counts.T3_25M} · 35M: ${summary.tier_counts.T4_35M}</td></tr>
          <tr><td style="border:1px solid #666; padding:5px;">Thưởng HĐ tạm tính / thực chi (+VAT)</td><td style="border:1px solid #666; padding:5px; text-align:right;">${fmtMoney(summary.provisional_receipt_total_vnd)} / ${fmtMoney(summary.qualified_receipt_total_vnd)}</td><td style="border:1px solid #666; padding:5px;">Mốc ≥35M: ${fmtMoney(period.tier_35m_reward)}</td></tr>
          <tr style="background:#f3ece1; font-weight:bold;"><td style="border:1px solid #666; padding:6px;">Tổng quỹ thưởng thực chi / % DT BENOM</td><td style="border:1px solid #666; padding:6px; text-align:right;">${fmtMoney(summary.final_payout_total_vnd)}</td><td style="border:1px solid #666; padding:6px;">${gates.benom_rev_this_excl > 0 ? ((summary.final_payout_total_vnd / gates.benom_rev_this_excl) * 100).toFixed(2) : 0}% DT BENOM (-VAT)</td></tr>
        </table>
      `;
    } else {
      body = form5.length
        ? `<table style="width:100%; border-collapse:collapse; font-size:10.5px;">
            <thead><tr style="background:#f3ece1;">
              <th style="border:1px solid #666; padding:5px;">Ngày</th>
              <th style="border:1px solid #666; padding:5px;">Số HĐ</th>
              <th style="border:1px solid #666; padding:5px;">Loại</th>
              <th style="border:1px solid #666; padding:5px; text-align:left;">Diễn giải</th>
              <th style="border:1px solid #666; padding:5px;">NV nhận lại</th>
              <th style="border:1px solid #666; padding:5px; text-align:right;">Điều chỉnh</th>
            </tr></thead>
            <tbody>
              ${form5.map((x: any) => `<tr>
                <td style="border:1px solid #666; padding:5px;">${escHtml(x.record_date)}</td>
                <td style="border:1px solid #666; padding:5px;">${escHtml(x.slip_no || '—')}</td>
                <td style="border:1px solid #666; padding:5px;">${escHtml(x.issue_type)}</td>
                <td style="border:1px solid #666; padding:5px;">${escHtml(x.description)}${x.resolution ? `<br/><em>XL: ${escHtml(x.resolution)}</em>` : ''}</td>
                <td style="border:1px solid #666; padding:5px; text-align:center;">${escHtml(x.override_earner_code || '—')}</td>
                <td style="border:1px solid #666; padding:5px; text-align:right;">${fmtMoney(x.adjustment_vnd)}</td>
              </tr>`).join('')}
            </tbody>
          </table>`
        : `<p style="font-size:12px; color:#555; padding:16px 0;">Không có phát sinh ngoại lệ hoặc biên bản xử lý minh bạch nào trong kỳ ${escHtml(data.month)}.</p>`;
    }

    return `<!doctype html><html lang="vi"><head><meta charset="utf-8"/><title>${escHtml(titleMap[formId])} - ${escHtml(data.month)}</title>
      <style>@page { size: A4 portrait; margin: 14mm; } body { font-family: Arial, sans-serif; color:#222; }</style>
      </head><body>
      <div style="display:flex; justify-content:space-between; border-bottom:2px solid #3B281A; padding-bottom:8px; margin-bottom:14px;">
        <div><div style="font-size:15px; font-weight:bold; color:#3B281A;">KOHNAN VIỆT NAM — BỘ PHẬN BENOM</div><div style="font-size:11px; color:#555;">Quy chế Thưởng Nhân viên • Mã: BEN-SAL-Bonus-v1.0 (HL: 01/11/2026)</div></div>
        <div style="text-align:right; font-size:11px;"><strong>Kỳ thưởng: ${escHtml(data.month)}</strong><br/>Trạng thái: ${escHtml(period.status)}</div>
      </div>
      <h2 style="font-size:14px; text-align:center; margin:10px 0 14px; color:#3B281A;">${escHtml(titleMap[formId])}</h2>
      ${body}
      ${sigBlock}
      </body></html>`;
  };

  const handlePrintNow = (formId: FormId) => {
    const html = buildPrintHtml(formId);
    const w = window.open('', '_blank', 'width=900,height=720');
    if (!w) {
      onToast(t('Trình duyệt đang chặn cửa sổ in popup.', 'Browser blocked print popup window.'), 'err');
      return;
    }
    w.document.open();
    w.document.write(html);
    w.document.close();
    w.focus();
    setTimeout(() => w.print(), 250);
  };

  if (loading && !data) {
    return (
      <div className="bg-white rounded-xl border border-[#E6DDD1] p-10 text-center text-xs text-[#6e5543]">
        {t('Đang tính toán dữ liệu Phụ cấp & Thưởng nhân viên...', 'Calculating employee bonus data...')}
      </div>
    );
  }

  const gates = data?.gates || {};
  const summary = data?.summary || {};
  const period = data?.period || {};
  const revSrc = data?.revenue_sources || {};

  return (
    <div className="space-y-4">
      {/* Top Toolbar */}
      <div className="bg-white rounded-xl border border-[#E6DDD1] p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#F8F4EC] border border-[#E6DDD1] text-[11px] font-bold text-[#3B281A]">
            <Award className="w-3.5 h-3.5 text-[#8B4513]" />
            <span>BEN-SAL-Bonus-v1.0</span>
            <span className="font-normal text-[#6e5543]">• HL 01/11/2026</span>
          </div>

          <select
            value={month}
            onChange={(e) => setMonth(e.target.value)}
            className="px-3 py-1.5 rounded-lg border border-[#D8CBB8] bg-white text-xs font-bold text-[#3B281A] cursor-pointer"
          >
            {(data?.available_months || []).map((m: string) => (
              <option key={m} value={m}>
                {t(`Kỳ tháng ${m}`, `Month ${m}`)}
              </option>
            ))}
          </select>

          <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold border ${statusMeta.cls}`}>
            {isLocked && <Lock className="w-3 h-3" />}
            {lang === 'en' ? statusMeta.en : statusMeta.vi}
          </span>

          <button
            type="button"
            onClick={() => load(month)}
            disabled={loading || saving}
            className="p-1.5 rounded-lg border border-[#E6DDD1] hover:bg-[#F8F4EC] text-[#6e5543] cursor-pointer disabled:opacity-50"
            title={t('Tải lại số liệu', 'Refresh')}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setPrintForm('form1')}
            className="px-3 py-1.5 rounded-lg border border-[#D8CBB8] bg-[#F8F4EC] hover:bg-[#efe6d8] text-[#3B281A] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            {t('In 5 Biểu Mẫu (A4)', 'Print 5 Forms (A4)')}
          </button>

          {canExport && (
            <button
              type="button"
              onClick={handleExport}
              disabled={exporting}
              className="px-3 py-1.5 rounded-lg bg-[#234E36] hover:bg-[#1a3b28] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              {exporting ? t('Đang xuất...', 'Exporting...') : t('Xuất Excel (6 Sheets)', 'Export Excel (6 Sheets)')}
            </button>
          )}

          {canApprove && !isLocked && (
            <button
              type="button"
              onClick={() => handleLockAction('approve')}
              disabled={saving}
              className="px-3 py-1.5 rounded-lg bg-[#224B85] hover:bg-[#193864] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <Lock className="w-3.5 h-3.5" />
              {t('Duyệt & Khóa kỳ gửi ACC', 'Approve & Lock for ACC')}
            </button>
          )}

          {canApprove && isLocked && period.status === 'Approved' && (
            <button
              type="button"
              onClick={() => handleLockAction('mark_paid')}
              disabled={saving}
              className="px-3 py-1.5 rounded-lg bg-[#3B281A] hover:bg-[#563C28] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              {t('Xác nhận Đã chi trả', 'Mark as Paid')}
            </button>
          )}

          {canApprove && isLocked && (
            <button
              type="button"
              onClick={() => handleLockAction('unlock')}
              disabled={saving}
              className="px-3 py-1.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <Unlock className="w-3.5 h-3.5" />
              {t('Mở khóa', 'Unlock')}
            </button>
          )}
        </div>
      </div>

      {/* 5 Executive KPI & Gate Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-3">
        {/* Card 1: BENOM Rev (-VAT) vs < 1B Cap */}
        <div className="bg-white rounded-xl border border-[#E6DDD1] p-3.5">
          <div className="flex items-center justify-between gap-1 text-[11px] font-semibold text-[#6e5543]">
            <span>{t('DT BENOM (-VAT) • Mốc < 1 Tỷ', 'BENOM Rev (-VAT) • < 1B Cap')}</span>
            <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${gates.revenue_cap_passed ? 'bg-emerald-50 text-[#234E36]' : 'bg-rose-50 text-rose-700'}`}>
              {gates.revenue_cap_passed ? t('Đạt (<1 tỷ)', 'Pass') : t('Vượt ngưỡng', 'Over Cap')}
            </span>
          </div>
          <div className="text-xl font-bold text-[#3B281A] mt-1 font-mono tabular-nums tracking-tight">{fmtVnd(gates.benom_rev_this_excl)}</div>
          <div className="mt-1.5">
            <div className="flex justify-between text-[10px] text-[#6e5543] mb-0.5 tabular-nums">
              <span>Target: {fmtShortMoney(gates.benom_target_excl || 0, lang)}</span>
              <span className="font-bold text-[#224B85]">{gates.target_achievement_pct}%</span>
            </div>
            <div className="h-1.5 rounded-full bg-[#F8F4EC] overflow-hidden">
              <div
                className={`h-full rounded-full ${gates.target_achievement_pct >= 100 ? 'bg-[#234E36]' : gates.target_achievement_pct >= 80 ? 'bg-[#224B85]' : 'bg-amber-500'}`}
                style={{ width: `${Math.min(100, Math.max(2, Number(gates.target_achievement_pct) || 0))}%` }}
              />
            </div>
          </div>
        </div>

        {/* Card 2: Store Revenue MoM >= 110% Gate */}
        <div className="bg-white rounded-xl border border-[#E6DDD1] p-3.5">
          <div className="flex items-center justify-between gap-1 text-[11px] font-semibold text-[#6e5543]">
            <span>{t('Tăng trưởng CH (-VAT) MoM', 'Store Rev (-VAT) MoM')}</span>
            <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${gates.store_growth_passed ? 'bg-emerald-50 text-[#234E36]' : 'bg-amber-50 text-amber-800'}`}>
              {gates.store_growth_passed ? t(`Đạt ≥${gates.store_growth_min_pct}%`, `Pass ≥${gates.store_growth_min_pct}%`) : t('Chưa đạt', 'Below')}
            </span>
          </div>
          <div className="text-xl font-bold text-[#3B281A] mt-1 font-mono tabular-nums tracking-tight">
            {gates.store_growth_pct !== null && gates.store_growth_pct !== undefined ? `${gates.store_growth_pct}%` : '—'}
          </div>
          <div className="text-[10.5px] text-[#6e5543] mt-1 tabular-nums">
            {fmtShortMoney(gates.store_rev_this_excl || 0, lang)} vs {fmtShortMoney(gates.store_rev_last_excl || 0, lang)} ({data?.prev_month})
          </div>
        </div>

        {/* Card 3: Criterion 1 Receipt Bonus (+VAT) */}
        <div className="bg-white rounded-xl border border-[#E6DDD1] p-3.5">
          <div className="text-[11px] font-semibold text-[#6e5543]">
            {t('TC1: Thưởng Hóa đơn (+VAT)', 'C1: Receipt Bonus (+VAT)')}
          </div>
          <div className="text-xl font-bold text-[#224B85] mt-1 font-mono tabular-nums tracking-tight">
            {fmtVnd(summary.qualified_receipt_total_vnd)}
          </div>
          <div className="text-[10.5px] text-[#6e5543] mt-1 tabular-nums">
            {summary.qualifying_receipts_count} {t('HĐ ≥5M', 'slips ≥5M')} • {t('Tạm tính:', 'Prov:')} {fmtVnd(summary.provisional_receipt_total_vnd)}
          </div>
        </div>

        {/* Card 4: Criterion 2 Team Pool (-VAT) */}
        <div className="bg-white rounded-xl border border-[#E6DDD1] p-3.5">
          <div className="text-[11px] font-semibold text-[#6e5543]">
            {t('TC2: Quỹ Tập thể BENOM (-VAT)', 'C2: Team Pool BENOM (-VAT)')}
          </div>
          <div className="text-xl font-bold text-[#234E36] mt-1 font-mono tabular-nums tracking-tight">
            {fmtVnd(gates.team_pool_vnd)}
          </div>
          <div className="text-[10.5px] text-[#6e5543] mt-1 tabular-nums">
            {fmtVnd(summary.equal_team_share_vnd)} / NV × {summary.eligible_benom_count} {t('NV đủ ĐK', 'eligible')}
          </div>
        </div>

        {/* Card 5: Final Payout & Sign-off */}
        <div className="bg-gradient-to-br from-[#3B281A] to-[#5B3D28] text-white rounded-xl p-3.5">
          <div className="text-[11px] font-semibold text-amber-100/90">
            {t('Tổng Thực Chi Trả (Gửi ACC)', 'Total Payout (to ACC)')}
          </div>
          <div className="text-xl font-bold mt-1 font-mono tabular-nums tracking-tight">
            {fmtVnd(summary.final_payout_total_vnd)}
          </div>
          <div className="text-[10.5px] text-amber-100/80 mt-1 flex items-center justify-between">
            <span>{t('Đã ký nhận:', 'Signed:')} {summary.signed_count}/{summary.total_staff_count}</span>
            <span>{summary.transparency_count} {t('BB Form 5', 'Form 5')}</span>
          </div>
        </div>
      </div>

      {/* Warning Banners if any */}
      {(summary.non_store_receipt_count > 0 || summary.unmatched_pos_count > 0 || summary.return_warning_count > 0 || !gates.store_growth_passed) && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-[11.5px] text-amber-900">
          <div className="font-bold inline-flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4 text-amber-600" />
            {t('Lưu ý kiểm tra trước khi duyệt gửi ACC:', 'Audit notes before ACC approval:')}
          </div>
          {!gates.store_growth_passed && (
            <span>• {t(`DT Cửa hàng MoM (${gates.store_growth_pct ?? 'N/A'}%) chưa đạt mốc ≥ ${gates.store_growth_min_pct}% nên TC1 (Thưởng HĐ) đang là 0 đ thực chi.`, `Store MoM (${gates.store_growth_pct ?? 'N/A'}%) is below ${gates.store_growth_min_pct}%, so C1 payout is 0.`)}</span>
          )}
          {summary.non_store_receipt_count > 0 && (
            <span>• {t(`${summary.non_store_receipt_count} hóa đơn ≥5M đứng tên NV ngoài Store Team (vào tab Hóa đơn để chuyển giao Form 5).`, `${summary.non_store_receipt_count} receipt(s) ≥5M belong to non-Store staff.`)}</span>
          )}
          {summary.unmatched_pos_count > 0 && (
            <span>• {t(`${summary.unmatched_pos_count} tên thu ngân POS chưa khớp mã NV: ${(data?.unmatched_pos_names || []).join(', ')}.`, `Unmatched POS names: ${(data?.unmatched_pos_names || []).join(', ')}.`)}</span>
          )}
          {summary.return_warning_count > 0 && (
            <span>• {t(`${summary.return_warning_count} hóa đơn có phiếu Return cùng ngày/tương đương giá trị.`, `${summary.return_warning_count} receipt(s) have matching same-day Returns.`)}</span>
          )}
        </div>
      )}

      {/* Sub-Tabs Navigation */}
      <div className="flex flex-wrap items-center gap-1.5 bg-white rounded-xl border border-[#E6DDD1] p-1.5">
        {([
          { id: 'roster', labelVi: `Bảng Thưởng & ĐK Nhân Sự (Form 1 & 3)`, labelEn: `Bonus Roster & HR (Forms 1 & 3)`, icon: Users, badge: summary.total_staff_count },
          { id: 'receipts', labelVi: `Hóa Đơn Đạt Mốc ≥ 5M (+VAT)`, labelEn: `Qualifying Receipts ≥ 5M (+VAT)`, icon: Receipt, badge: summary.qualifying_receipts_count },
          { id: 'config', labelVi: `Cấu Hình Target, Quy Chế & Lưu Đồ`, labelEn: `Targets, Policy & SOP Flow`, icon: SlidersHorizontal },
          { id: 'acc', labelVi: `Đề Nghị Thanh Toán ACC & Form 5`, labelEn: `ACC Request & Form 5 Log`, icon: FileCheck2, badge: summary.transparency_count || undefined },
        ] as Array<{ id: InnerTab; labelVi: string; labelEn: string; icon: any; badge?: number }>).map(tab => {
          const Icon = tab.icon;
          const active = innerTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setInnerTab(tab.id)}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                active ? 'bg-[#3B281A] text-white' : 'text-[#6e5543] hover:bg-[#F8F4EC]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{lang === 'en' ? tab.labelEn : tab.labelVi}</span>
              {tab.badge !== undefined && (
                <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${active ? 'bg-white/20 text-white' : 'bg-[#F8F4EC] text-[#3B281A]'}`}>
                  {tab.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* TAB 1: Bonus Roster & HR Checks (Form 1 & 3) */}
      {innerTab === 'roster' && (
        <div className="bg-white rounded-xl border border-[#E6DDD1] overflow-hidden">
          <div className="p-3 border-b border-[#E6DDD1] flex flex-wrap items-center justify-between gap-2 bg-[#FCF9F4]">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#9c8675] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  value={rosterSearch}
                  onChange={(e) => setRosterSearch(e.target.value)}
                  placeholder={t('Tìm mã NV, họ tên, chức vụ...', 'Search code, name, role...')}
                  className="pl-8 pr-3 py-1.5 rounded-lg border border-[#D8CBB8] text-xs w-56 bg-white"
                />
              </div>
              <select
                value={teamFilter}
                onChange={(e) => setTeamFilter(e.target.value as any)}
                className="px-2.5 py-1.5 rounded-lg border border-[#D8CBB8] text-xs bg-white font-medium text-[#3B281A]"
              >
                <option value="ALL">{t('Tất cả nhóm', 'All Groups')} ({summary.total_staff_count})</option>
                <option value="STORE">{t('Store Team (TC1+TC2)', 'Store Team (C1+C2)')} ({summary.store_team_count})</option>
                <option value="BENOM_ALL">{t('BENOM Khác (TC2)', 'Other BENOM (C2)')}</option>
                <option value="EXCLUDED">{t('Loại trừ', 'Excluded')}</option>
              </select>
            </div>
            {canUpdate && !isLocked && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleSyncStaff}
                  disabled={saving}
                  className="px-2.5 py-1.5 rounded-lg border border-[#D8CBB8] bg-white hover:bg-[#F8F4EC] text-[#3B281A] text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" /> {t('Đồng bộ DS Nhân sự', 'Sync Staff')}
                </button>
                <button
                  type="button"
                  onClick={() => setShowAddStaff(true)}
                  className="px-2.5 py-1.5 rounded-lg bg-[#3B281A] hover:bg-[#563C28] text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" /> {t('Thêm nhân sự', 'Add Staff')}
                </button>
              </div>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-[#F8F4EC] text-[#6e5543] border-b border-[#E6DDD1]">
                <tr>
                  <th className="py-2.5 px-3 text-left font-semibold">{t('Nhân viên', 'Employee')}</th>
                  <th className="py-2.5 px-2 text-left font-semibold">{t('Nhóm áp dụng', 'Team Group')}</th>
                  <th className="py-2.5 px-2 text-center font-semibold">{t('ĐK Nhân sự (Bước 5)', 'HR Checks (Step 5)')}</th>
                  <th className="py-2.5 px-2 text-right font-semibold">{t('HĐ ≥5M', 'Slips ≥5M')}</th>
                  <th className="py-2.5 px-2 text-right font-semibold">{t('TC1: Thưởng HĐ', 'C1: Receipt')}</th>
                  <th className="py-2.5 px-2 text-right font-semibold">{t('TC2: Tập thể', 'C2: Team')}</th>
                  <th className="py-2.5 px-2 text-right font-semibold">{t('ĐC / Form 5', 'Adj / F5')}</th>
                  <th className="py-2.5 px-3 text-right font-semibold">{t('Tổng thực nhận', 'Final Bonus')}</th>
                  <th className="py-2.5 px-3 text-center font-semibold">{t('Ký nhận (F3)', 'Sign-off (F3)')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0E8DC]">
                {filteredRoster.map((s: any) => (
                  <tr key={s.emp_code} className={`hover:bg-[#FCF9F4] ${!s.hr_eligible ? 'bg-rose-50/30' : ''}`}>
                    <td className="py-2.5 px-3">
                      <div className="font-bold text-[#3B281A] flex items-center gap-1.5">
                        <span>{s.full_name}</span>
                        {canUpdate && !isLocked && (
                          <button
                            type="button"
                            onClick={() => setEditingStaff({ ...s })}
                            className="text-[#9c8675] hover:text-[#3B281A] cursor-pointer"
                            title={t('Sửa alias POS / điều chỉnh tay', 'Edit POS alias / adjustment')}
                          >
                            <Edit3 className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                      <div className="text-[10.5px] text-[#6e5543]">
                        <span className="font-mono font-semibold">{s.emp_code}</span> • {s.role_title || s.department}
                        {s.pos_alias && <span className="ml-1 text-[#224B85]">• POS: {s.pos_alias}</span>}
                      </div>
                    </td>
                    <td className="py-2.5 px-2">
                      <select
                        value={s.team_group}
                        disabled={!canUpdate || isLocked || saving}
                        onChange={(e) => updateStaffField(s.emp_code, { team_group: e.target.value })}
                        className={`px-2 py-1 rounded-md border text-[11px] font-semibold ${
                          s.team_group === 'STORE'
                            ? 'bg-blue-50 text-[#224B85] border-blue-200'
                            : s.team_group === 'BENOM_ALL'
                              ? 'bg-emerald-50 text-[#234E36] border-emerald-200'
                              : 'bg-gray-100 text-gray-500 border-gray-200'
                        } disabled:opacity-70`}
                      >
                        <option value="STORE">Store Team (TC1+2)</option>
                        <option value="BENOM_ALL">BENOM Khác (TC2)</option>
                        <option value="EXCLUDED">{t('Loại trừ', 'Excluded')}</option>
                      </select>
                    </td>
                    <td className="py-2.5 px-2">
                      <div className="flex items-center justify-center gap-1 flex-wrap">
                        {([
                          ['is_official', 'Chính thức', 'Official'],
                          ['no_discipline', 'Không KL', 'No Disc.'],
                          ['still_working', 'Còn làm', 'Active'],
                        ] as const).map(([field, viLbl, enLbl]) => {
                          const on = Number(s[field]) === 1;
                          return (
                            <button
                              key={field}
                              type="button"
                              disabled={!canUpdate || isLocked || saving}
                              onClick={() => updateStaffField(s.emp_code, { [field]: on ? 0 : 1 })}
                              className={`px-1.5 py-0.5 rounded text-[10px] font-bold border cursor-pointer disabled:cursor-not-allowed transition-colors ${
                                on
                                  ? 'bg-emerald-50 text-[#234E36] border-emerald-200'
                                  : 'bg-rose-50 text-rose-700 border-rose-200 line-through'
                              }`}
                            >
                              {lang === 'en' ? enLbl : viLbl}
                            </button>
                          );
                        })}
                      </div>
                    </td>
                    <td className="py-2.5 px-2 text-right">
                      {s.qualifying_receipt_count > 0 ? (
                        <button
                          type="button"
                          onClick={() => { setReceiptEmpFilter(s.emp_code); setInnerTab('receipts'); }}
                          className="font-mono font-bold text-[#224B85] hover:underline cursor-pointer"
                          title={t('Xem chi tiết các hóa đơn ≥5M', 'View qualifying receipts')}
                        >
                          {s.qualifying_receipt_count} {t('HĐ', 'slips')}
                        </button>
                      ) : (
                        <span className="text-[#b5a392]">—</span>
                      )}
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono">
                      <div className={s.qualified_receipt_bonus_vnd > 0 ? 'font-bold text-[#224B85]' : 'text-[#9c8675]'}>
                        {fmtNum(s.qualified_receipt_bonus_vnd)}
                      </div>
                      {s.provisional_receipt_bonus_vnd > 0 && s.qualified_receipt_bonus_vnd === 0 && (
                        <div className="text-[10px] text-amber-700" title={t('Tạm tính khi chưa đạt cổng 110% hoặc chưa đủ ĐK NS', 'Provisional before 110% gate / HR check')}>
                          ({t('tạm:', 'prov:')} {fmtNum(s.provisional_receipt_bonus_vnd)})
                        </div>
                      )}
                      {s.non_store_receipt_bonus_vnd > 0 && (
                        <div className="text-[10px] text-rose-600" title={t('Không thuộc Store Team', 'Non-Store team')}>
                          ({t('ngoài Store:', 'non-Store:')} {fmtNum(s.non_store_receipt_bonus_vnd)})
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono">
                      <span className={s.team_share_vnd > 0 ? 'font-semibold text-[#234E36]' : 'text-[#9c8675]'}>
                        {fmtNum(s.team_share_vnd)}
                      </span>
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono">
                      <span className={s.total_adj_vnd !== 0 ? (s.total_adj_vnd > 0 ? 'text-emerald-700 font-semibold' : 'text-rose-700 font-semibold') : 'text-[#b5a392]'}>
                        {s.total_adj_vnd > 0 ? `+${fmtNum(s.total_adj_vnd)}` : s.total_adj_vnd < 0 ? fmtNum(s.total_adj_vnd) : '—'}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono font-bold text-[#3B281A]">
                      {fmtVnd(s.total_bonus_vnd)}
                    </td>
                    <td className="py-2.5 px-3 text-center">
                      <button
                        type="button"
                        disabled={!canUpdate || saving}
                        onClick={() => updateStaffField(s.emp_code, { emp_signed: s.emp_signed ? 0 : 1 })}
                        className={`px-2 py-1 rounded-lg text-[10.5px] font-bold inline-flex items-center gap-1 border cursor-pointer disabled:opacity-60 ${
                          s.emp_signed
                            ? 'bg-[#234E36] text-white border-[#234E36]'
                            : 'bg-white text-[#6e5543] border-[#D8CBB8] hover:bg-[#F8F4EC]'
                        }`}
                        title={s.emp_signed_at ? `${t('Ký lúc:', 'Signed at:')} ${s.emp_signed_at}` : t('Bấm để xác nhận ký nhận', 'Click to confirm sign-off')}
                      >
                        <UserCheck className="w-3 h-3" />
                        {s.emp_signed ? t('Đã ký', 'Signed') : t('Ký nhận', 'Sign')}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="bg-[#F8F4EC] border-t-2 border-[#D8CBB8] font-bold text-[#3B281A]">
                <tr>
                  <td colSpan={4} className="py-2.5 px-3">
                    {t(`TỔNG KỲ ${data?.month} (${summary.eligible_benom_count}/${summary.total_staff_count} NV đủ ĐK)`, `TOTAL ${data?.month} (${summary.eligible_benom_count}/${summary.total_staff_count} eligible)`)}
                  </td>
                  <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[#224B85]">{fmtNum(summary.qualified_receipt_total_vnd)}</td>
                  <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[#234E36]">{fmtNum(summary.team_distributed_total_vnd)}</td>
                  <td className="py-2.5 px-2 text-right font-mono tabular-nums">{fmtNum(summary.adjustments_total_vnd)}</td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-sm">{fmtVnd(summary.final_payout_total_vnd)}</td>
                  <td className="py-2.5 px-3 text-center text-[11px]">{summary.signed_count}/{summary.total_staff_count}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}

      {/* TAB 2: Qualifying Receipts >= 5M (+VAT) */}
      {innerTab === 'receipts' && (
        <div className="bg-white rounded-xl border border-[#E6DDD1] overflow-hidden">
          <div className="p-3 border-b border-[#E6DDD1] flex flex-wrap items-center justify-between gap-2 bg-[#FCF9F4]">
            <div className="flex flex-wrap items-center gap-1.5">
              {([
                ['ALL', `${t('Tất cả', 'All')} (${summary.qualifying_receipts_count})`],
                ['T1_5M', `5–15M → ${fmtNum(50000)} (${summary.tier_counts?.T1_5M || 0})`],
                ['T2_15M', `15–25M → ${fmtNum(100000)} (${summary.tier_counts?.T2_15M || 0})`],
                ['T3_25M', `25–35M → ${fmtNum(200000)} (${summary.tier_counts?.T3_25M || 0})`],
                ['T4_35M', `≥35M → ${fmtNum(period.tier_35m_reward || 500000)} (${summary.tier_counts?.T4_35M || 0})`],
              ]).map(([code, lbl]) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => setReceiptTierFilter(code)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer ${
                    receiptTierFilter === code ? 'bg-[#224B85] text-white border-[#224B85]' : 'bg-white text-[#6e5543] border-[#D8CBB8] hover:bg-[#F8F4EC]'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {receiptEmpFilter && (
                <button
                  type="button"
                  onClick={() => setReceiptEmpFilter('')}
                  className="px-2 py-1 rounded-lg bg-blue-50 text-[#224B85] text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  NV: {receiptEmpFilter} <X className="w-3 h-3" />
                </button>
              )}
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#9c8675] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  value={receiptSearch}
                  onChange={(e) => setReceiptSearch(e.target.value)}
                  placeholder={t('Tìm số slip, thu ngân...', 'Search slip, cashier...')}
                  className="pl-8 pr-3 py-1.5 rounded-lg border border-[#D8CBB8] text-xs w-48 bg-white"
                />
              </div>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-[#F8F4EC] text-[#6e5543] border-b border-[#E6DDD1]">
                <tr>
                  <th className="py-2.5 px-3 text-left font-semibold">{t('Số hóa đơn / Ngày', 'Slip / Date')}</th>
                  <th className="py-2.5 px-2 text-center font-semibold">POS</th>
                  <th className="py-2.5 px-2 text-left font-semibold">{t('Thu ngân POS (Raw)', 'Raw POS Cashier')}</th>
                  <th className="py-2.5 px-2 text-left font-semibold">{t('NV ghi nhận thưởng', 'Attributed Staff')}</th>
                  <th className="py-2.5 px-2 text-right font-semibold">{t('Giá trị (+VAT)', 'Value (+VAT)')}</th>
                  <th className="py-2.5 px-2 text-center font-semibold">{t('Mốc đạt', 'Tier')}</th>
                  <th className="py-2.5 px-2 text-right font-semibold">{t('Thưởng HĐ', 'Reward')}</th>
                  <th className="py-2.5 px-3 text-center font-semibold">{t('Xử lý', 'Action')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0E8DC]">
                {filteredReceipts.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-[#9c8675]">
                      {t('Không có hóa đơn ≥ 5.000.000 đ (+VAT) nào khớp bộ lọc.', 'No qualifying receipts ≥ 5,000,000 VND match the filter.')}
                    </td>
                  </tr>
                ) : filteredReceipts.map((r: any) => (
                  <tr key={r.slip_no} className={`hover:bg-[#FCF9F4] ${r.non_store_warning ? 'bg-amber-50/40' : ''}`}>
                    <td className="py-2.5 px-3">
                      <div className="font-mono font-bold text-[#3B281A]">{r.slip_no}</div>
                      <div className="text-[10.5px] text-[#6e5543]">{r.sales_date} • {r.items} SP {r.channel === 'Online' ? `• Online (${r.online_platform || '—'})` : ''}</div>
                    </td>
                    <td className="py-2.5 px-2 text-center font-mono text-[11px]">{r.store_code}/{r.pos_terminal}</td>
                    <td className="py-2.5 px-2 text-[11px] text-[#6e5543]">
                      <div>{r.sales_staff_raw || '—'}</div>
                      {r.sales_care_staff && <div className="text-[10px] text-[#224B85]">Sale Care: {r.sales_care_staff}</div>}
                    </td>
                    <td className="py-2.5 px-2">
                      {r.matched_full_name ? (
                        <div>
                          <span className="font-semibold text-[#3B281A]">{r.matched_full_name}</span>
                          <span className="ml-1 text-[10px] font-mono text-[#6e5543]">({r.matched_emp_code})</span>
                          <div className="flex flex-wrap gap-1 mt-0.5">
                            {r.attribution_source === 'form5_override' && (
                              <span className="px-1.5 py-0.5 rounded text-[9.5px] font-bold bg-purple-50 text-purple-700 border border-purple-200">Form 5 Override</span>
                            )}
                            {r.attribution_source === 'sales_care' && (
                              <span className="px-1.5 py-0.5 rounded text-[9.5px] font-bold bg-blue-50 text-[#224B85] border border-blue-200">Sales Care</span>
                            )}
                            {r.non_store_warning && (
                              <span className="px-1.5 py-0.5 rounded text-[9.5px] font-bold bg-amber-100 text-amber-800">{t('Ngoài Store Team', 'Non-Store')}</span>
                            )}
                            {r.return_warning && (
                              <span className="px-1.5 py-0.5 rounded text-[9.5px] font-bold bg-rose-100 text-rose-700">{t('Cảnh báo Return', 'Return Check')}</span>
                            )}
                          </div>
                        </div>
                      ) : (
                        <span className="text-rose-600 font-semibold">{t('Chưa khớp NV', 'Unmatched')}</span>
                      )}
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono font-bold text-[#3B281A]">{fmtVnd(r.net_sales_incl)}</td>
                    <td className="py-2.5 px-2 text-center">
                      <span className="px-2 py-0.5 rounded-full text-[10.5px] font-bold bg-[#F8F4EC] text-[#8B4513] border border-[#E6DDD1]">
                        {r.tier_label}
                      </span>
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono font-bold text-[#224B85]">{fmtVnd(r.reward_vnd)}</td>
                    <td className="py-2.5 px-3 text-center">
                      {canCreate && !isLocked && (
                        <button
                          type="button"
                          onClick={() => openForm5ForReceipt(r)}
                          className="px-2 py-1 rounded-lg border border-[#D8CBB8] bg-white hover:bg-[#F8F4EC] text-[#3B281A] text-[10.5px] font-semibold cursor-pointer"
                        >
                          {t('Minh bạch (F5)', 'Form 5')}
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

      {/* TAB 3: Config, Targets & SOP Flowchart */}
      {innerTab === 'config' && cfg && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-6 bg-white rounded-xl border border-[#E6DDD1] p-4 space-y-3.5">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-sm text-[#3B281A] flex items-center gap-1.5">
                <SlidersHorizontal className="w-4 h-4 text-[#8B4513]" />
                {t(`Cấu hình Kỳ thưởng ${data?.month}`, `Bonus Policy Settings (${data?.month})`)}
              </h3>
              {isLocked && (
                <span className="text-[11px] font-semibold text-rose-700 inline-flex items-center gap-1">
                  <Lock className="w-3.5 h-3.5" /> {t('Đang khóa (423)', 'Locked')}
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-xs">
              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="text-[11px] font-semibold text-[#6e5543]">
                    {t('Target BENOM tháng (-VAT)', 'Monthly BENOM Target (-VAT)')}
                  </label>
                  <span className="text-[10.5px] font-bold text-[#224B85] tabular-nums">
                    ≈ {fmtShortMoney(cfg.benom_target_excl, lang)}
                  </span>
                </div>
                <div className="relative">
                  <NumberInput
                    disabled={!canUpdate || isLocked}
                    value={cfg.benom_target_excl}
                    min={0}
                    onChange={(val) => setCfg({ ...cfg, benom_target_excl: val })}
                    className="w-full pl-3 pr-12 py-2 rounded-lg border border-[#D8CBB8] font-mono font-semibold text-sm text-[#3B281A] tabular-nums tracking-tight bg-white focus:outline-none focus:ring-2 focus:ring-[#3B281A]/20 focus:border-[#3B281A] disabled:bg-gray-50 disabled:text-gray-500"
                  />
                  <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] font-bold text-[#9c8675] pointer-events-none select-none">
                    {lang === 'en' ? 'VND' : 'đ'}
                  </span>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="text-[11px] font-semibold text-[#6e5543]">
                    {t('Trần doanh thu áp dụng (-VAT)', 'Revenue Cap (-VAT)')}
                  </label>
                  <span className="text-[10.5px] font-bold text-[#8B4513] tabular-nums">
                    ≈ {fmtShortMoney(cfg.revenue_cap_excl, lang)}
                  </span>
                </div>
                <div className="relative">
                  <NumberInput
                    disabled={!canUpdate || isLocked}
                    value={cfg.revenue_cap_excl}
                    min={0}
                    onChange={(val) => setCfg({ ...cfg, revenue_cap_excl: val })}
                    className="w-full pl-3 pr-12 py-2 rounded-lg border border-[#D8CBB8] font-mono font-semibold text-sm text-[#3B281A] tabular-nums tracking-tight bg-white focus:outline-none focus:ring-2 focus:ring-[#3B281A]/20 focus:border-[#3B281A] disabled:bg-gray-50 disabled:text-gray-500"
                  />
                  <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] font-bold text-[#9c8675] pointer-events-none select-none">
                    {lang === 'en' ? 'VND' : 'đ'}
                  </span>
                </div>
              </div>

              <div className="sm:col-span-2">
                <label className="block text-[11px] font-semibold text-[#6e5543] mb-1">
                  {t('Nguồn Doanh số Cửa hàng (-VAT) cho cổng ≥ 110% MoM', 'Store Revenue (-VAT) Source for ≥110% Gate')}
                </label>
                <select
                  disabled={!canUpdate || isLocked}
                  value={cfg.store_rev_mode}
                  onChange={(e) => setCfg({ ...cfg, store_rev_mode: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-[#D8CBB8] bg-white text-xs font-medium text-[#3B281A] focus:outline-none focus:ring-2 focus:ring-[#3B281A]/20 focus:border-[#3B281A] disabled:bg-gray-50"
                >
                  <option value="benom">{t('Tự động dùng DT BENOM (-VAT) từ hệ thống POS', 'Auto from system BENOM Net Sale (-VAT)')}</option>
                  <option value="manual">{t('Nhập tay DT toàn cửa hàng Kohnan (-VAT)', 'Manual Kohnan whole-store revenue (-VAT)')}</option>
                </select>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 mt-2">
                  <div className="px-2.5 py-1.5 rounded-lg bg-[#FCF9F4] border border-[#E6DDD1]">
                    <div className="text-[10px] font-medium text-[#6e5543]">POS {data?.month} (-VAT)</div>
                    <div className="font-mono font-bold text-[11.5px] text-[#3B281A] tabular-nums">{fmtVnd(revSrc.auto_benom_rev_this_excl)}</div>
                  </div>
                  <div className="px-2.5 py-1.5 rounded-lg bg-[#FCF9F4] border border-[#E6DDD1]">
                    <div className="text-[10px] font-medium text-[#6e5543]">POS {data?.prev_month} (-VAT)</div>
                    <div className="font-mono font-bold text-[11.5px] text-[#3B281A] tabular-nums">{fmtVnd(revSrc.auto_benom_rev_last_excl)}</div>
                  </div>
                  <div className="px-2.5 py-1.5 rounded-lg bg-[#FCF9F4] border border-[#E6DDD1]">
                    <div className="text-[10px] font-medium text-[#6e5543]">Layer 1 ({data?.month})</div>
                    <div className="font-mono font-bold text-[11.5px] text-[#224B85] tabular-nums">{fmtVnd(revSrc.layer1_this_excl)}</div>
                  </div>
                </div>
              </div>

              {cfg.store_rev_mode === 'manual' && (
                <>
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <label className="text-[11px] font-semibold text-[#6e5543]">
                        {t(`DT Cửa hàng ${data?.month} (-VAT)`, `Store Rev ${data?.month} (-VAT)`)}
                      </label>
                      <span className="text-[10.5px] font-bold text-[#224B85] tabular-nums">
                        ≈ {fmtShortMoney(cfg.store_rev_this_excl, lang)}
                      </span>
                    </div>
                    <div className="relative">
                      <NumberInput
                        disabled={!canUpdate || isLocked}
                        value={cfg.store_rev_this_excl}
                        min={0}
                        onChange={(val) => setCfg({ ...cfg, store_rev_this_excl: val })}
                        className="w-full pl-3 pr-12 py-2 rounded-lg border border-[#D8CBB8] font-mono font-semibold text-sm text-[#3B281A] tabular-nums bg-white focus:outline-none focus:ring-2 focus:ring-[#3B281A]/20 focus:border-[#3B281A] disabled:bg-gray-50"
                      />
                      <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] font-bold text-[#9c8675] pointer-events-none select-none">
                        {lang === 'en' ? 'VND' : 'đ'}
                      </span>
                    </div>
                  </div>
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <label className="text-[11px] font-semibold text-[#6e5543]">
                        {t(`DT Cửa hàng ${data?.prev_month} (-VAT)`, `Store Rev ${data?.prev_month} (-VAT)`)}
                      </label>
                      <span className="text-[10.5px] font-bold text-[#6e5543] tabular-nums">
                        ≈ {fmtShortMoney(cfg.store_rev_last_excl, lang)}
                      </span>
                    </div>
                    <div className="relative">
                      <NumberInput
                        disabled={!canUpdate || isLocked}
                        value={cfg.store_rev_last_excl}
                        min={0}
                        onChange={(val) => setCfg({ ...cfg, store_rev_last_excl: val })}
                        className="w-full pl-3 pr-12 py-2 rounded-lg border border-[#D8CBB8] font-mono font-semibold text-sm text-[#3B281A] tabular-nums bg-white focus:outline-none focus:ring-2 focus:ring-[#3B281A]/20 focus:border-[#3B281A] disabled:bg-gray-50"
                      />
                      <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] font-bold text-[#9c8675] pointer-events-none select-none">
                        {lang === 'en' ? 'VND' : 'đ'}
                      </span>
                    </div>
                  </div>
                </>
              )}

              <div>
                <label className="block text-[11px] font-semibold text-[#6e5543] mb-1">
                  {t('Ngưỡng tăng trưởng CH tối thiểu (%)', 'Min Store MoM Growth (%)')}
                </label>
                <div className="relative">
                  <NumberInput
                    disabled={!canUpdate || isLocked}
                    value={cfg.store_growth_min_pct}
                    min={0}
                    allowDecimal
                    onChange={(val) => setCfg({ ...cfg, store_growth_min_pct: val })}
                    className="w-full pl-3 pr-9 py-2 rounded-lg border border-[#D8CBB8] font-mono font-semibold text-sm text-[#3B281A] tabular-nums bg-white focus:outline-none focus:ring-2 focus:ring-[#3B281A]/20 focus:border-[#3B281A] disabled:bg-gray-50"
                  />
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[11px] font-bold text-[#9c8675] pointer-events-none select-none">
                    %
                  </span>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="text-[11px] font-semibold text-[#6e5543]">
                    {t('Ghi đè DT BENOM (-VAT)', 'Override BENOM Rev (-VAT)')}
                  </label>
                  {cfg.benom_rev_override_excl !== '' ? (
                    <button
                      type="button"
                      disabled={!canUpdate || isLocked}
                      onClick={() => setCfg({ ...cfg, benom_rev_override_excl: '' })}
                      className="text-[10px] font-bold text-[#224B85] hover:underline cursor-pointer disabled:opacity-50"
                    >
                      {t('Dùng Auto', 'Reset Auto')} ({fmtShortMoney(cfg.benom_rev_override_excl, lang)})
                    </button>
                  ) : (
                    <span className="text-[10px] font-semibold text-emerald-700">
                      {t('Đang dùng Auto', 'Auto active')}
                    </span>
                  )}
                </div>
                <div className="relative">
                  <NumberInput
                    disabled={!canUpdate || isLocked}
                    allowEmpty
                    min={0}
                    placeholder={fmtNum(revSrc.auto_benom_rev_this_excl || 0)}
                    value={cfg.benom_rev_override_excl}
                    onChange={(val) => setCfg({ ...cfg, benom_rev_override_excl: String(val) })}
                    onEmpty={() => setCfg({ ...cfg, benom_rev_override_excl: '' })}
                    className="w-full pl-3 pr-12 py-2 rounded-lg border border-[#D8CBB8] font-mono font-semibold text-sm text-[#3B281A] placeholder:text-[#b5a392] placeholder:font-normal tabular-nums tracking-tight bg-white focus:outline-none focus:ring-2 focus:ring-[#3B281A]/20 focus:border-[#3B281A] disabled:bg-gray-50 disabled:text-gray-500"
                  />
                  <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] font-bold text-[#9c8675] pointer-events-none select-none">
                    {lang === 'en' ? 'VND' : 'đ'}
                  </span>
                </div>
              </div>

              <div className="sm:col-span-2">
                <label className="block text-[11px] font-semibold text-[#6e5543] mb-1">
                  {t(`Mức thưởng hóa đơn ≥ ${fmtVnd(35000000)} (+VAT)`, `Reward for Receipts ≥ ${fmtVnd(35000000)} (+VAT)`)}
                </label>
                <div className="w-full px-3 py-2 rounded-lg border border-emerald-200 bg-emerald-50/70 flex items-center justify-between gap-2 text-xs">
                  <span className="font-mono font-bold text-[#234E36] tabular-nums">{fmtVnd(500000)}</span>
                  <span className="text-[11px] font-medium text-[#234E36]">
                    {t('Thống nhất bản Tiếng Việt & Tiếng Anh (BEN-SAL-Bonus-v1.0)', 'Unified VI & EN policy (BEN-SAL-Bonus-v1.0)')}
                  </span>
                </div>
                <div className="text-[10.5px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 mt-1.5 flex items-start gap-1.5">
                  <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>{t('Lưu ý TC2 (Quỹ tập thể): Hệ thống áp dụng thống nhất các mốc bản chính Tiếng Việt 80% / 90% / 100% / >110% Target.', 'C2 Note (Team Pool): System applies the primary Vietnamese tier thresholds 80% / 90% / 100% / >110% of Target.')}</span>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-[#6e5543] mb-1">{t('Người lập (Sale Manager / ASM)', 'Prepared By')}</label>
                <input
                  disabled={!canUpdate || isLocked}
                  value={cfg.prepared_by_name}
                  onChange={(e) => setCfg({ ...cfg, prepared_by_name: e.target.value })}
                  className="w-full px-3 py-1.5 rounded-lg border border-[#D8CBB8]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#6e5543] mb-1">{t('Đại diện nhận thưởng (Brand Manager)', 'Recipient (Brand Manager)')}</label>
                <input
                  disabled={!canUpdate || isLocked}
                  value={cfg.brand_manager_name}
                  onChange={(e) => setCfg({ ...cfg, brand_manager_name: e.target.value })}
                  className="w-full px-3 py-1.5 rounded-lg border border-[#D8CBB8]"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-[11px] font-semibold text-[#6e5543] mb-1">{t('Ghi chú kỳ thưởng', 'Period Notes')}</label>
                <textarea
                  rows={2}
                  disabled={!canUpdate || isLocked}
                  value={cfg.notes}
                  onChange={(e) => setCfg({ ...cfg, notes: e.target.value })}
                  className="w-full px-3 py-1.5 rounded-lg border border-[#D8CBB8]"
                />
              </div>
            </div>

            {canUpdate && !isLocked && (
              <div className="flex justify-end pt-1">
                <button
                  type="button"
                  onClick={handleSaveConfig}
                  disabled={saving}
                  className="px-4 py-2 rounded-lg bg-[#3B281A] hover:bg-[#563C28] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                >
                  {saving ? t('Đang lưu...', 'Saving...') : t('Lưu cấu hình & Tính lại', 'Save & Recalculate')}
                </button>
              </div>
            )}
          </div>

          <div className="lg:col-span-6 space-y-4">
            {/* Tier Lookup Tables */}
            <div className="bg-white rounded-xl border border-[#E6DDD1] p-4 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <div className="font-bold text-[#224B85] mb-2">{t('Bảng bậc TC1: Hóa đơn (+VAT) • Store Team', 'C1 Tiers: Receipt (+VAT) • Store Team')}</div>
                <table className="w-full border border-[#E6DDD1] rounded overflow-hidden tabular-nums">
                  <tbody className="divide-y divide-[#F0E8DC]">
                    <tr><td className="px-2.5 py-1.5">≥ {fmtVnd(5000000)}</td><td className="px-2.5 py-1.5 text-right font-mono font-bold">{fmtVnd(50000)}</td></tr>
                    <tr><td className="px-2.5 py-1.5">≥ {fmtVnd(15000000)}</td><td className="px-2.5 py-1.5 text-right font-mono font-bold">{fmtVnd(100000)}</td></tr>
                    <tr><td className="px-2.5 py-1.5">≥ {fmtVnd(25000000)}</td><td className="px-2.5 py-1.5 text-right font-mono font-bold">{fmtVnd(200000)}</td></tr>
                    <tr className="bg-blue-50/60"><td className="px-2.5 py-1.5 font-semibold">≥ {fmtVnd(35000000)}</td><td className="px-2.5 py-1.5 text-right font-mono font-bold text-[#224B85]">{fmtVnd(cfg.tier_35m_reward)}</td></tr>
                  </tbody>
                </table>
              </div>
              <div>
                <div className="font-bold text-[#234E36] mb-2">{t('Bảng bậc TC2: DT BENOM (-VAT) • Chia đều', 'C2 Tiers: BENOM Rev (-VAT) • Shared')}</div>
                <table className="w-full border border-[#E6DDD1] rounded overflow-hidden tabular-nums">
                  <tbody className="divide-y divide-[#F0E8DC]">
                    <tr><td className="px-2.5 py-1.5">≥ 80% Target</td><td className="px-2.5 py-1.5 text-right font-mono font-bold">{fmtVnd(1000000)}</td></tr>
                    <tr><td className="px-2.5 py-1.5">≥ 90% Target</td><td className="px-2.5 py-1.5 text-right font-mono font-bold">{fmtVnd(2000000)}</td></tr>
                    <tr><td className="px-2.5 py-1.5">≥ 100% Target</td><td className="px-2.5 py-1.5 text-right font-mono font-bold">{fmtVnd(3000000)}</td></tr>
                    <tr className="bg-emerald-50/60"><td className="px-2.5 py-1.5 font-semibold">&gt; 110% Target</td><td className="px-2.5 py-1.5 text-right font-mono font-bold text-[#234E36]">{fmtVnd(4000000)}</td></tr>
                  </tbody>
                </table>
              </div>
            </div>

            {/* 7-Step SOP Flow */}
            <div className="bg-white rounded-xl border border-[#E6DDD1] p-4">
              <div className="font-bold text-sm text-[#3B281A] mb-3 flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-[#234E36]" />
                {t('Lưu đồ Quy trình 7 Bước (BEN-SAL-Bonus-v1.0)', '7-Step SOP Flow (BEN-SAL-Bonus-v1.0)')}
              </div>
              <div className="space-y-2">
                {SOP_STEPS.map(st => (
                  <div key={st.no} className="flex items-start gap-2.5 p-2 rounded-lg bg-[#FCF9F4] border border-[#F0E8DC]">
                    <span className="w-6 h-6 rounded-full bg-[#3B281A] text-white text-[11px] font-bold flex items-center justify-center shrink-0">
                      {st.no}
                    </span>
                    <div className="text-[11.5px] leading-snug">
                      <div className="font-bold text-[#3B281A]">
                        {lang === 'en' ? st.titleEn : st.titleVi}
                        <span className="ml-2 text-[10px] font-normal text-[#8B4513]">• {st.pic}</span>
                      </div>
                      <div className="text-[#6e5543] mt-0.5">{lang === 'en' ? st.descEn : st.descVi}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: ACC Payment Request (Form 2 & 4) & Transparency Log (Form 5) */}
      {innerTab === 'acc' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* ACC Payment Request Preview */}
          <div className="lg:col-span-5 bg-white rounded-xl border border-[#E6DDD1] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-sm text-[#3B281A] flex items-center gap-1.5">
                <FileText className="w-4 h-4 text-[#224B85]" />
                {t('Đề nghị Thanh toán gửi ACC (Form 2)', 'Payment Request to ACC (Form 2)')}
              </h3>
              <button
                type="button"
                onClick={() => handlePrintNow('form2')}
                className="px-2.5 py-1 rounded-lg bg-[#F8F4EC] border border-[#D8CBB8] text-[11px] font-semibold text-[#3B281A] inline-flex items-center gap-1 cursor-pointer"
              >
                <Printer className="w-3 h-3" /> {t('In Form 2', 'Print')}
              </button>
            </div>
            <div className="rounded-lg bg-[#FCF9F4] border border-[#E6DDD1] p-3 text-xs space-y-1.5">
              <div><span className="text-[#6e5543]">{t('Kính gửi:', 'To:')}</span> <strong>Phòng Kế toán (ACC)</strong></div>
              <div><span className="text-[#6e5543]">{t('Người lập:', 'Prepared by:')}</span> <strong>{period.prepared_by_name}</strong></div>
              <div><span className="text-[#6e5543]">{t('Đại diện nhận tiền:', 'Recipient:')}</span> <strong>{period.brand_manager_name}</strong> (Brand Manager)</div>
              <div className="border-t border-[#E6DDD1] pt-2 mt-2 space-y-1">
                <div className="flex justify-between"><span>TC1 — Thưởng HĐ (+VAT):</span><strong className="font-mono">{fmtVnd(summary.qualified_receipt_total_vnd)}</strong></div>
                <div className="flex justify-between"><span>TC2 — Quỹ Tập thể (-VAT):</span><strong className="font-mono">{fmtVnd(summary.team_distributed_total_vnd)}</strong></div>
                <div className="flex justify-between"><span>Form 5 &amp; Điều chỉnh:</span><strong className="font-mono">{fmtVnd(summary.adjustments_total_vnd)}</strong></div>
                <div className="flex justify-between text-sm font-bold text-[#3B281A] border-t border-[#D8CBB8] pt-1.5">
                  <span>{t('TỔNG ĐỀ NGHỊ CHI:', 'TOTAL REQUEST:')}</span>
                  <span className="font-mono text-[#224B85]">{fmtVnd(summary.final_payout_total_vnd)}</span>
                </div>
              </div>
              {period.approved_at && (
                <div className="text-[11px] text-[#234E36] pt-1">
                  ✓ {t('Đã duyệt bởi', 'Approved by')} <strong>{period.approved_by}</strong> • {period.approved_at}
                </div>
              )}
              {period.paid_at && (
                <div className="text-[11px] text-[#3B281A]">
                  ✓ {t('Đã chi trả lúc', 'Paid at')} {period.paid_at}
                </div>
              )}
            </div>
            <div className="text-[11px] text-[#6e5543] leading-relaxed">
              {t(
                'Chuỗi phê duyệt trên bản in: ① Sale Manager → ② Brand Manager (đại diện nhận thưởng) → ③ Accounting (ACC lưu trữ) → ④ Chủ tịch & TGĐ HAMA TAKESHI.',
                'Approval chain on printed form: ① Sale Manager → ② Brand Manager (recipient) → ③ ACC → ④ Chairman & GD HAMA TAKESHI.'
              )}
            </div>
          </div>

          {/* Form 5 Transparency Records */}
          <div className="lg:col-span-7 bg-white rounded-xl border border-[#E6DDD1] overflow-hidden">
            <div className="p-3 border-b border-[#E6DDD1] flex items-center justify-between bg-[#FCF9F4]">
              <h3 className="font-bold text-sm text-[#3B281A]">
                {t('Biên bản Xử lý Minh bạch (Form 5)', 'Transparency Records (Form 5)')}
              </h3>
              {canCreate && !isLocked && (
                <button
                  type="button"
                  onClick={() => {
                    setForm5Draft({
                      record_date: '', slip_no: '', emp_code: '', issue_type: ISSUE_TYPES[0],
                      description: '', adjustment_vnd: 0, override_earner_code: '', resolution: '',
                    });
                    setShowForm5Modal(true);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-[#3B281A] hover:bg-[#563C28] text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" /> {t('Lập biên bản Form 5', 'New Form 5')}
                </button>
              )}
            </div>
            {(data?.transparency_records || []).length === 0 ? (
              <div className="p-8 text-center text-xs text-[#9c8675]">
                {t('Chưa có phát sinh ngoại lệ hoặc khiếu nại nào trong kỳ này.', 'No transparency / exception records for this period.')}
              </div>
            ) : (
              <div className="divide-y divide-[#F0E8DC]">
                {(data?.transparency_records || []).map((tr: any) => (
                  <div key={tr.id} className="p-3.5 text-xs flex items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="px-2 py-0.5 rounded bg-purple-50 text-purple-800 border border-purple-200 font-bold text-[10.5px]">{tr.issue_type}</span>
                        {tr.slip_no && <span className="font-mono font-bold text-[#224B85]">Slip: {tr.slip_no}</span>}
                        {tr.override_earner_code && (
                          <span className="px-1.5 py-0.5 rounded bg-blue-50 text-[#224B85] font-semibold text-[10.5px]">→ {tr.override_earner_code}</span>
                        )}
                        {Number(tr.adjustment_vnd) !== 0 && (
                          <span className={`font-mono font-bold ${tr.adjustment_vnd > 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                            {tr.adjustment_vnd > 0 ? '+' : ''}{fmtVnd(tr.adjustment_vnd)}
                          </span>
                        )}
                      </div>
                      <div className="text-[#3B281A]">{tr.description}</div>
                      {tr.resolution && <div className="text-[#6e5543]"><strong>{t('Hướng xử lý:', 'Resolution:')}</strong> {tr.resolution}</div>}
                      <div className="text-[10.5px] text-[#9c8675]">
                        {tr.record_date} • {tr.staff_name || tr.emp_code || 'Chung'} • {t('Lập bởi:', 'By:')} {tr.created_by}
                      </div>
                    </div>
                    {canDelete && !isLocked && (
                      <button
                        type="button"
                        onClick={() => handleDeleteForm5(tr.id)}
                        className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 cursor-pointer shrink-0"
                        title={t('Xóa', 'Delete')}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Modal: Edit Staff Alias & Manual Adjustment */}
      {editingStaff && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-[#E6DDD1] w-full max-w-md p-5 space-y-3 shadow-xl">
            <div className="flex items-center justify-between">
              <h4 className="font-bold text-sm text-[#3B281A]">{editingStaff.full_name} ({editingStaff.emp_code})</h4>
              <button type="button" onClick={() => setEditingStaff(null)} className="text-[#6e5543] cursor-pointer"><X className="w-4 h-4" /></button>
            </div>
            <div className="space-y-2.5 text-xs">
              <div>
                <label className="block text-[11px] font-semibold text-[#6e5543] mb-1">{t('Alias tên trên máy POS (cách nhau bằng dấu phẩy)', 'POS Cashier Alias (comma-separated)')}</label>
                <input
                  value={editingStaff.pos_alias || ''}
                  onChange={(e) => setEditingStaff({ ...editingStaff, pos_alias: e.target.value })}
                  placeholder="VD: THAI KHANG TRAN, KHANG TRAN"
                  className="w-full px-3 py-1.5 rounded-lg border border-[#D8CBB8]"
                />
              </div>
              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="text-[11px] font-semibold text-[#6e5543]">
                    {t('Điều chỉnh thưởng thủ công (âm hoặc dương)', 'Manual Adjustment (+/-)')}
                  </label>
                  {Number(editingStaff.manual_adj_vnd) !== 0 && (
                    <span className={`text-[10.5px] font-bold tabular-nums ${editingStaff.manual_adj_vnd > 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                      {editingStaff.manual_adj_vnd > 0 ? '+' : ''}{fmtShortMoney(editingStaff.manual_adj_vnd, lang)}
                    </span>
                  )}
                </div>
                <div className="relative">
                  <NumberInput
                    allowNegative
                    value={editingStaff.manual_adj_vnd || 0}
                    onChange={(val) => setEditingStaff({ ...editingStaff, manual_adj_vnd: val })}
                    className="w-full pl-3 pr-12 py-2 rounded-lg border border-[#D8CBB8] font-mono font-semibold text-sm text-[#3B281A] tabular-nums bg-white focus:outline-none focus:ring-2 focus:ring-[#3B281A]/20 focus:border-[#3B281A]"
                  />
                  <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] font-bold text-[#9c8675] pointer-events-none select-none">
                    {lang === 'en' ? 'VND' : 'đ'}
                  </span>
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#6e5543] mb-1">{t('Lý do điều chỉnh', 'Reason')}</label>
                <input
                  value={editingStaff.adj_reason || ''}
                  onChange={(e) => setEditingStaff({ ...editingStaff, adj_reason: e.target.value })}
                  className="w-full px-3 py-1.5 rounded-lg border border-[#D8CBB8]"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setEditingStaff(null)} className="px-3 py-1.5 rounded-lg border border-[#D8CBB8] text-xs cursor-pointer">{t('Hủy', 'Cancel')}</button>
              <button
                type="button"
                disabled={saving}
                onClick={async () => {
                  await updateStaffField(editingStaff.emp_code, {
                    pos_alias: editingStaff.pos_alias,
                    manual_adj_vnd: editingStaff.manual_adj_vnd,
                    adj_reason: editingStaff.adj_reason,
                  }, t('Đã cập nhật thông tin nhân viên.', 'Updated staff bonus settings.'));
                  setEditingStaff(null);
                }}
                className="px-4 py-1.5 rounded-lg bg-[#3B281A] text-white text-xs font-semibold cursor-pointer"
              >
                {t('Lưu thay đổi', 'Save')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Add Staff */}
      {showAddStaff && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-[#E6DDD1] w-full max-w-md p-5 space-y-3 shadow-xl">
            <div className="flex items-center justify-between">
              <h4 className="font-bold text-sm text-[#3B281A]">{t('Thêm nhân sự vào kỳ thưởng', 'Add Staff to Period')}</h4>
              <button type="button" onClick={() => setShowAddStaff(false)} className="text-[#6e5543] cursor-pointer"><X className="w-4 h-4" /></button>
            </div>
            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <div>
                <label className="block text-[11px] font-semibold text-[#6e5543] mb-1">{t('Mã NV *', 'Code *')}</label>
                <input value={newStaff.emp_code} onChange={(e) => setNewStaff({ ...newStaff, emp_code: e.target.value })} className="w-full px-3 py-1.5 rounded-lg border border-[#D8CBB8]" />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#6e5543] mb-1">{t('Nhóm áp dụng', 'Team Group')}</label>
                <select value={newStaff.team_group} onChange={(e) => setNewStaff({ ...newStaff, team_group: e.target.value })} className="w-full px-2 py-1.5 rounded-lg border border-[#D8CBB8] bg-white">
                  <option value="STORE">Store Team (TC1+2)</option>
                  <option value="BENOM_ALL">BENOM Khác (TC2)</option>
                  <option value="EXCLUDED">{t('Loại trừ', 'Excluded')}</option>
                </select>
              </div>
              <div className="col-span-2">
                <label className="block text-[11px] font-semibold text-[#6e5543] mb-1">{t('Họ tên *', 'Full Name *')}</label>
                <input value={newStaff.full_name} onChange={(e) => setNewStaff({ ...newStaff, full_name: e.target.value })} className="w-full px-3 py-1.5 rounded-lg border border-[#D8CBB8]" />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#6e5543] mb-1">{t('Chức vụ', 'Role')}</label>
                <input value={newStaff.role_title} onChange={(e) => setNewStaff({ ...newStaff, role_title: e.target.value })} className="w-full px-3 py-1.5 rounded-lg border border-[#D8CBB8]" />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#6e5543] mb-1">{t('Alias tên POS', 'POS Alias')}</label>
                <input value={newStaff.pos_alias} onChange={(e) => setNewStaff({ ...newStaff, pos_alias: e.target.value })} className="w-full px-3 py-1.5 rounded-lg border border-[#D8CBB8]" />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowAddStaff(false)} className="px-3 py-1.5 rounded-lg border border-[#D8CBB8] text-xs cursor-pointer">{t('Hủy', 'Cancel')}</button>
              <button type="button" onClick={handleAddStaff} disabled={saving} className="px-4 py-1.5 rounded-lg bg-[#3B281A] text-white text-xs font-semibold cursor-pointer">{t('Thêm', 'Add')}</button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Form 5 Transparency Record */}
      {showForm5Modal && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-[#E6DDD1] w-full max-w-lg p-5 space-y-3 shadow-xl">
            <div className="flex items-center justify-between">
              <h4 className="font-bold text-sm text-[#3B281A]">{t('Lập Biên bản Xử lý Minh bạch (Form 5)', 'New Transparency Record (Form 5)')}</h4>
              <button type="button" onClick={() => setShowForm5Modal(false)} className="text-[#6e5543] cursor-pointer"><X className="w-4 h-4" /></button>
            </div>
            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <div>
                <label className="block text-[11px] font-semibold text-[#6e5543] mb-1">{t('Loại vấn đề', 'Issue Type')}</label>
                <select value={form5Draft.issue_type} onChange={(e) => setForm5Draft({ ...form5Draft, issue_type: e.target.value })} className="w-full px-2 py-1.5 rounded-lg border border-[#D8CBB8] bg-white">
                  {ISSUE_TYPES.map(it => <option key={it} value={it}>{it}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#6e5543] mb-1">{t('Số hóa đơn (Slip)', 'Receipt Slip No.')}</label>
                <input value={form5Draft.slip_no} onChange={(e) => setForm5Draft({ ...form5Draft, slip_no: e.target.value })} className="w-full px-3 py-1.5 rounded-lg border border-[#D8CBB8] font-mono" />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#6e5543] mb-1">{t('NV liên quan (áp tiền ĐC)', 'Staff (Adjustment)')}</label>
                <select value={form5Draft.emp_code} onChange={(e) => setForm5Draft({ ...form5Draft, emp_code: e.target.value })} className="w-full px-2 py-1.5 rounded-lg border border-[#D8CBB8] bg-white">
                  <option value="">{t('— Chung / Không chọn —', '— General —')}</option>
                  {(data?.staff_rows || []).map((s: any) => <option key={s.emp_code} value={s.emp_code}>{s.emp_code} — {s.full_name}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#6e5543] mb-1">{t('Chuyển giao hóa đơn cho NV', 'Reassign Receipt To')}</label>
                <select value={form5Draft.override_earner_code} onChange={(e) => setForm5Draft({ ...form5Draft, override_earner_code: e.target.value })} className="w-full px-2 py-1.5 rounded-lg border border-[#D8CBB8] bg-white">
                  <option value="">{t('— Không chuyển giao —', '— Keep original —')}</option>
                  {(data?.staff_rows || []).map((s: any) => <option key={s.emp_code} value={s.emp_code}>{s.emp_code} — {s.full_name} ({s.team_group})</option>)}
                </select>
              </div>
              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="text-[11px] font-semibold text-[#6e5543]">
                    {t('Điều chỉnh tiền (+/-)', 'Adjustment (+/-)')}
                  </label>
                  {Number(form5Draft.adjustment_vnd) !== 0 && (
                    <span className={`text-[10.5px] font-bold tabular-nums ${form5Draft.adjustment_vnd > 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                      {form5Draft.adjustment_vnd > 0 ? '+' : ''}{fmtShortMoney(form5Draft.adjustment_vnd, lang)}
                    </span>
                  )}
                </div>
                <div className="relative">
                  <NumberInput
                    allowNegative
                    value={form5Draft.adjustment_vnd}
                    onChange={(val) => setForm5Draft({ ...form5Draft, adjustment_vnd: val })}
                    className="w-full pl-3 pr-12 py-2 rounded-lg border border-[#D8CBB8] font-mono font-semibold text-sm text-[#3B281A] tabular-nums bg-white focus:outline-none focus:ring-2 focus:ring-[#3B281A]/20 focus:border-[#3B281A]"
                  />
                  <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] font-bold text-[#9c8675] pointer-events-none select-none">
                    {lang === 'en' ? 'VND' : 'đ'}
                  </span>
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#6e5543] mb-1">{t('Ngày ghi nhận', 'Record Date')}</label>
                <input type="date" value={form5Draft.record_date} onChange={(e) => setForm5Draft({ ...form5Draft, record_date: e.target.value })} className="w-full px-3 py-1.5 rounded-lg border border-[#D8CBB8]" />
              </div>
              <div className="col-span-2">
                <label className="block text-[11px] font-semibold text-[#6e5543] mb-1">{t('Diễn giải chi tiết *', 'Description *')}</label>
                <textarea rows={3} value={form5Draft.description} onChange={(e) => setForm5Draft({ ...form5Draft, description: e.target.value })} className="w-full px-3 py-1.5 rounded-lg border border-[#D8CBB8]" />
              </div>
              <div className="col-span-2">
                <label className="block text-[11px] font-semibold text-[#6e5543] mb-1">{t('Hướng xử lý / Kết luận', 'Resolution')}</label>
                <input value={form5Draft.resolution} onChange={(e) => setForm5Draft({ ...form5Draft, resolution: e.target.value })} className="w-full px-3 py-1.5 rounded-lg border border-[#D8CBB8]" />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowForm5Modal(false)} className="px-3 py-1.5 rounded-lg border border-[#D8CBB8] text-xs cursor-pointer">{t('Hủy', 'Cancel')}</button>
              <button type="button" onClick={handleSaveForm5} disabled={saving} className="px-4 py-1.5 rounded-lg bg-[#3B281A] text-white text-xs font-semibold cursor-pointer">{t('Lưu Form 5', 'Save Form 5')}</button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Print Preview for all 5 SOP Forms (A4) */}
      {printForm && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-[#E6DDD1] w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="p-3.5 border-b border-[#E6DDD1] flex flex-wrap items-center justify-between gap-2 bg-[#FCF9F4]">
              <div className="flex flex-wrap items-center gap-1.5">
                {([
                  ['form1', 'F1: Bảng thưởng'],
                  ['form2', 'F2: Đề nghị TT ACC'],
                  ['form3', 'F3: Ký nhận NV'],
                  ['form4', 'F4: Báo cáo tháng'],
                  ['form5', 'F5: BB Minh bạch'],
                ] as Array<[FormId, string]>).map(([fid, lbl]) => (
                  <button
                    key={fid}
                    type="button"
                    onClick={() => setPrintForm(fid)}
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold cursor-pointer ${
                      printForm === fid ? 'bg-[#3B281A] text-white' : 'bg-white text-[#6e5543] border border-[#D8CBB8]'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handlePrintNow(printForm)}
                  className="px-3 py-1.5 rounded-lg bg-[#224B85] hover:bg-[#193864] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" /> {t('In / Lưu PDF', 'Print / Save PDF')}
                </button>
                <button type="button" onClick={() => setPrintForm(null)} className="p-1.5 rounded-lg hover:bg-[#E6DDD1] text-[#3B281A] cursor-pointer">
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-auto bg-[#e9e4dc] p-4">
              <iframe
                title="SOP Form Preview"
                srcDoc={buildPrintHtml(printForm)}
                className="w-full h-[640px] bg-white rounded-lg shadow border border-[#d6cfc4]"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
