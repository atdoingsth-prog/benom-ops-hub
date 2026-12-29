import React, { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertOctagon, ClipboardCheck, ClipboardList, Clock, Factory, FileOutput, PackagePlus,
  Plus, Printer, Search, ShieldCheck, Wrench, X
} from 'lucide-react';
import { apiGet, apiSend, AuthUser, canDo, fmtVnd, NavIntent, PrintDoc } from '../api';
import { useI18n } from '../i18n';
import { readSavedTab, writeSavedTab } from '../utils/tabPersistence';
import NumberInput from '../components/NumberInput';
import SubModuleLauncher, { SubModuleHeaderBar } from '../components/SubModuleLauncher';

const Bm03Modal = lazy(() => import('../components/Bm03Modal'));
const Bm04Modal = lazy(() => import('../components/Bm04Modal'));
const QcSupplierChart = lazy(() => import('../components/QcSupplierChart'));
const QcLotInspectionsPanel = lazy(() => import('../components/QcLotInspectionsPanel'));

const WOOD_DEFECT_CATEGORIES = [
  'Cong vênh / Co ngót gỗ',
  'Bong keo / Nứt mối ghép / Veneer',
  'Lỗi sơn PU / Trầy xước / Lệch màu',
  'Lệch lỗ khoan / Lỗi ngũ kim',
  'Xẹp mút / Rách nỉ / Lỗi may sofa',
  'Vỡ kính / Đá / Đèn điện',
  'Lỗi đóng gói / Thiếu phụ kiện',
  'Khác',
];

interface Props {
  user: AuthUser;
  onToast: (msg: string, tone?: 'ok' | 'err') => void;
  onPrint: (doc: PrintDoc) => void;
  onNavigate?: (tab: string, intent?: NavIntent) => void;
  navIntent?: NavIntent | null;
  onConsumeIntent?: () => void;
}

type SubTab = 'warranty' | 'bm03' | 'bm04' | 'qc' | 'qc_lot' | 'support';

export default function WarrantyQcView({ user, onToast, onPrint, onNavigate, navIntent, onConsumeIntent }: Props) {
  const { lang, t, tr, pName } = useI18n();
  const canCreateOrEditQc = canDo(user, 'warranty', 'create');
  const canUpdateTicketOrLog = canDo(user, 'warranty', 'update');

  const [subTab, setSubTabState] = useState<SubTab | null>(() => {
    if (navIntent?.subTab && ['warranty', 'bm03', 'bm04', 'qc', 'qc_lot', 'support'].includes(navIntent.subTab)) {
      return navIntent.subTab as SubTab;
    }
    if (navIntent?.openTicketNo) return 'warranty';
    return readSavedTab<SubTab>('warranty:subTab', ['warranty', 'bm03', 'bm04', 'qc', 'qc_lot', 'support']);
  });
  const setSubTab = (v: SubTab | null) => {
    setSubTabState(v);
    writeSavedTab('warranty:subTab', v);
  };

  const [tickets, setTickets] = useState<any[]>([]);
  const [bm03List, setBm03List] = useState<any[]>([]);
  const [bm04List, setBm04List] = useState<any[]>([]);
  const [qcList, setQcList] = useState<any[]>([]);
  const [logs, setLogs] = useState<any[]>([]);
  const [counts, setCounts] = useState({ warranty: 0, bm03: 0, bm04: 0, qc_units: 0, qc_lot: 0, open_capa: 0, support_hours: 0 });
  const loadedTabs = useRef<Set<SubTab>>(new Set());

  // Active modals & highlight
  const [activeBm03, setActiveBm03] = useState<any>(null);
  const [activeBm04, setActiveBm04] = useState<any>(null);
  const [highlightTicketNo, setHighlightTicketNo] = useState<string>('');
  const [showNewQc, setShowNewQc] = useState(false);
  const [qcSkuQuery, setQcSkuQuery] = useState('');
  const [qcSkuMatches, setQcSkuMatches] = useState<any[]>([]);
  const [newQc, setNewQc] = useState({
    supplier_name: '',
    barcode: '',
    product_name: '',
    defect_category: WOOD_DEFECT_CATEGORIES[2],
    issue: '',
    defective_qty: 1,
    sold_qty: 0,
    stock_qty: 0,
    action: 'Back to factory',
    est_out: 'TBU',
    est_in: 'TBU',
  });

  // Lookup
  const [lookupQ, setLookupQ] = useState('');
  const [lookupRes, setLookupRes] = useState<any[]>([]);

  // Create Ticket Modal
  const [showNewTicket, setShowNewTicket] = useState(false);
  const [newTicket, setNewTicket] = useState({
    invoice_no: '', customer_name: '', customer_phone: '', address: '',
    barcode: '', product_name: '', channel: 'Zalo OA', issue_desc: '',
    service_level: 'C1', is_in_warranty: true, ktv_assigned: 'Trần Anh Tuyến',
  });

  // New Support Log
  const [newLog, setNewLog] = useState({
    log_date: new Date().toISOString().slice(0, 10),
    staff_name: user.full_name || 'Trần Anh Tuyến',
    category: 'QC Xưởng NCC',
    location: 'Xưởng Bình Dương / Store 3001',
    hours: 4,
    notes: '',
  });

  const loadCounts = async () => {
    try {
      setCounts(await apiGet('/api/warranty/counts'));
    } catch { /* ignore */ }
  };

  const loadTab = async (tab: SubTab, force = false) => {
    if (!force && loadedTabs.current.has(tab)) return;
    try {
      if (tab === 'warranty') setTickets(await apiGet('/api/warranty'));
      else if (tab === 'bm03') setBm03List(await apiGet('/api/bm03'));
      else if (tab === 'bm04') setBm04List(await apiGet('/api/bm04'));
      else if (tab === 'qc') setQcList(await apiGet('/api/qc-returns'));
      else if (tab === 'support') setLogs(await apiGet('/api/support-logs'));
      loadedTabs.current.add(tab);
    } catch (e: any) {
      onToast(e.message, 'err');
    }
  };

  const refreshTabs = async (...tabs: SubTab[]) => {
    await Promise.all([loadCounts(), ...tabs.map(t => loadTab(t, true))]);
  };

  useEffect(() => { loadCounts(); }, []);
  useEffect(() => { if (subTab) loadTab(subTab); }, [subTab]);

  // Cross-module deep-link consumer (BM-02 Ticket / BM-03 / BM-04)
  useEffect(() => {
    if (!navIntent?.nonce) return;
    const intent = navIntent;
    onConsumeIntent?.();
    if (intent.subTab && ['warranty', 'bm03', 'bm04', 'qc', 'qc_lot', 'support'].includes(intent.subTab)) {
      setSubTab(intent.subTab as SubTab);
    }
    (async () => {
      try {
        if (intent.openTicketNo) {
          setSubTab('warranty');
          await loadTab('warranty', true);
          setHighlightTicketNo(intent.openTicketNo);
        } else if (intent.openBm03No) {
          setSubTab('bm03');
          const rows = await apiGet('/api/bm03');
          setBm03List(rows);
          loadedTabs.current.add('bm03');
          const found = rows.find((x: any) => x.doc_no === intent.openBm03No);
          if (found) setActiveBm03(found);
        } else if (intent.openBm04No) {
          setSubTab('bm04');
          const rows = await apiGet('/api/bm04');
          setBm04List(rows);
          loadedTabs.current.add('bm04');
          const found = rows.find((x: any) => x.doc_no === intent.openBm04No);
          if (found) setActiveBm04(found);
        }
      } catch (e: any) {
        onToast(e.message, 'err');
      }
    })();
  }, [navIntent?.nonce]);

  const doLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lookupQ.trim()) return;
    try {
      setLookupRes(await apiGet(`/api/warranty/lookup?q=${encodeURIComponent(lookupQ)}`));
    } catch (err: any) {
      onToast(err.message, 'err');
    }
  };

  const prefillTicketFromLookup = (r: any) => {
    setNewTicket({
      invoice_no: r.invoice_no,
      customer_name: r.customer_name,
      customer_phone: r.customer_phone,
      address: r.address,
      barcode: r.barcode,
      product_name: r.product_name,
      channel: 'Zalo OA',
      issue_desc: '',
      service_level: 'C1',
      is_in_warranty: r.warranty_status === 'Còn bảo hành',
      ktv_assigned: 'Trần Anh Tuyến',
    });
    setShowNewTicket(true);
  };

  const submitTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiSend('/api/warranty', 'POST', newTicket);
      onToast(t(`Đã tạo Ticket bảo hành ${res.ticket_no} (tự động tính mốc SLA 2h/24h/48h GMT+7)!`, `Created Warranty Ticket ${res.ticket_no} (auto-calculated 2h/24h/48h GMT+7 SLAs)!`));
      setShowNewTicket(false);
      refreshTabs('warranty');
    } catch (err: any) {
      onToast(err.message, 'err');
    }
  };

  const updateTicketStatus = async (item: any, status: string) => {
    try {
      await apiSend(`/api/warranty/${item.id}`, 'PUT', { ...item, status });
      onToast(t(`Cập nhật ${item.ticket_no} → ${status}`, `Updated ${item.ticket_no} → ${status}`));
      refreshTabs('warranty');
    } catch (err: any) {
      onToast(err.message, 'err');
    }
  };

  const searchQcSku = async (val: string) => {
    setQcSkuQuery(val);
    if (val.trim().length < 2) { setQcSkuMatches([]); return; }
    try {
      const res = await apiGet(`/api/master/products?q=${encodeURIComponent(val.trim())}&include_stock_9005=1`);
      setQcSkuMatches(res.slice(0, 6));
    } catch { /* ignore */ }
  };

  const pickQcSku = (p: any) => {
    setNewQc(prev => ({
      ...prev,
      barcode: p.barcode,
      product_name: p.name_vn,
      supplier_name: p.supplier_name || prev.supplier_name,
      stock_qty: Number(p.stock_9005 || 0),
    }));
    setQcSkuQuery(p.name_vn);
    setQcSkuMatches([]);
  };

  const submitNewQc = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiSend('/api/qc-returns', 'POST', newQc);
      onToast(t(`Đã ghi nhận lô hàng lỗi ${newQc.product_name} (Tỷ lệ lỗi: ${res.defect_rate}%)!`, `Logged defective lot ${newQc.product_name} (Rate: ${res.defect_rate}%)!`));
      setShowNewQc(false);
      setQcSkuQuery('');
      setNewQc({
        supplier_name: '', barcode: '', product_name: '', defect_category: WOOD_DEFECT_CATEGORIES[2],
        issue: '', defective_qty: 1, sold_qty: 0, stock_qty: 0, action: 'Back to factory', est_out: 'TBU', est_in: 'TBU',
      });
      refreshTabs('qc');
    } catch (err: any) {
      onToast(err.message, 'err');
    }
  };

  const updateQcStatus = async (q: any, status: string) => {
    try {
      await apiSend(`/api/qc-returns/${q.id}`, 'PUT', { ...q, status });
      onToast(t(`Đã cập nhật QC ${q.product_name} → ${status}`, `Updated QC ${q.product_name} → ${status}`));
      refreshTabs('qc');
    } catch (err: any) {
      onToast(err.message, 'err');
    }
  };

  const generateQcSlip = async (q: any, slipType: 'XK' | 'NK') => {
    try {
      const res = await apiSend(`/api/qc-returns/${q.id}/generate-slip`, 'POST', { slip_type: slipType });
      onToast(
        t(
          `Đã tạo phiếu ${res.slip_no} (${slipType === 'XK' ? 'Trả xưởng NCC' : 'Nhận lại từ xưởng'}) & tự gắn vào lô QC!`,
          `Created ${res.slip_no} (${slipType === 'XK' ? 'Factory Return' : 'Factory Restock'}) & linked to QC lot!`
        )
      );
      refreshTabs('qc');
      if (onNavigate && res.slip_id) {
        onNavigate('warehouse', { subTab: 'slips', openSlipId: res.slip_id });
      }
    } catch (err: any) {
      onToast(err.message, 'err');
    }
  };

  const openBm03ByNo = async (docNo: string) => {
    let found = bm03List.find(x => x.doc_no === docNo);
    if (!found) {
      try {
        const rows = await apiGet('/api/bm03');
        setBm03List(rows);
        loadedTabs.current.add('bm03');
        found = rows.find((x: any) => x.doc_no === docNo);
      } catch { /* ignore */ }
    }
    if (found) setActiveBm03(found);
    else setSubTab('bm03');
  };

  const openBm04ByNo = async (docNo: string) => {
    let found = bm04List.find(x => x.doc_no === docNo);
    if (!found) {
      try {
        const rows = await apiGet('/api/bm04');
        setBm04List(rows);
        loadedTabs.current.add('bm04');
        found = rows.find((x: any) => x.doc_no === docNo);
      } catch { /* ignore */ }
    }
    if (found) setActiveBm04(found);
    else setSubTab('bm04');
  };

  const printBm03 = async (item: any) => {
    try {
      const full = item.signature_data === undefined && item.id ? await apiGet(`/api/bm03/${item.id}`) : item;
      onPrint({ type: 'BM03', data: full });
    } catch (e: any) {
      onToast(e.message, 'err');
    }
  };

  const printBm04 = async (item: any) => {
    try {
      const full = item.driver_signature_data === undefined && item.id ? await apiGet(`/api/bm04/${item.id}`) : item;
      onPrint({ type: 'BM04', data: full });
    } catch (e: any) {
      onToast(e.message, 'err');
    }
  };

  const submitSupportLog = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiSend('/api/support-logs', 'POST', newLog);
      onToast('Đã ghi nhận giờ Support chéo phòng ban!');
      setNewLog({ ...newLog, notes: '' });
      refreshTabs('support');
    } catch (err: any) {
      onToast(err.message, 'err');
    }
  };

  const totalDefective = loadedTabs.current.has('qc')
    ? qcList.filter(x => x.status !== 'Closed').reduce((s, x) => s + (x.defective_qty || 0), 0)
    : counts.qc_units;
  const totalSupportHours = loadedTabs.current.has('support')
    ? logs.reduce((s, x) => s + Number(x.hours || 0), 0)
    : counts.support_hours;

  // QC Factory Analytics by Supplier (TASK-12, memoized)
  const qcBySupplier = useMemo(() => {
    const m = new Map<string, { supplier: string; units: number; skus: number }>();
    for (const q of qcList) {
      const key = q.supplier_name || 'Khác';
      const cur = m.get(key) || { supplier: key, units: 0, skus: 0 };
      cur.units += Number(q.defective_qty || 0);
      cur.skus += 1;
      m.set(key, cur);
    }
    return Array.from(m.values()).sort((a, b) => b.units - a.units);
  }, [qcList]);

  const warrantyTiles = [
    {
      id: 'warranty',
      labelVi: 'Bảo hành BM-02',
      labelEn: 'Warranty BM-02',
      descVi: 'Tra cứu bảo hành theo SĐT/Hóa đơn & xử lý ticket khách hàng',
      descEn: 'Instant warranty lookup & customer claim ticket tracking',
      badge: loadedTabs.current.has('warranty') ? tickets.length : counts.warranty,
      icon: ShieldCheck,
      gradient: 'bg-gradient-to-br from-[#2F6B4A] to-[#1C422D]',
    },
    {
      id: 'bm03',
      labelVi: 'Kiểm định BM-03',
      labelEn: 'Inspection BM-03',
      descVi: 'Thu hồi Cấp 3, biên bản kiểm định lỗi & xử lý kho',
      descEn: 'Tier-3 product return inspection & disposition',
      badge: loadedTabs.current.has('bm03') ? bm03List.length : counts.bm03,
      icon: ClipboardList,
      gradient: 'bg-gradient-to-br from-[#2C64B3] to-[#1A3B6E]',
    },
    {
      id: 'bm04',
      labelVi: 'Sự cố 3PL BM-04',
      labelEn: '3PL Claims BM-04',
      descVi: 'Biên bản hư hại vận chuyển & đòi bồi thường 3PL trong 48h',
      descEn: 'Transit damage reports & 48h 3PL carrier claims',
      badge: loadedTabs.current.has('bm04') ? bm04List.length : counts.bm04,
      icon: AlertOctagon,
      gradient: 'bg-gradient-to-br from-[#B83B35] to-[#7D201B]',
    },
    {
      id: 'qc',
      labelVi: 'QC Trả xưởng NCC',
      labelEn: 'Factory QC Returns',
      descVi: 'Theo dõi lỗi sản xuất theo NCC & hàng trả xưởng bảo hành',
      descEn: 'Supplier defect analytics & back-to-factory units',
      badge: `${totalDefective} ${t('sp', 'pcs')}`,
      icon: Factory,
      gradient: 'bg-gradient-to-br from-[#C97B35] to-[#8F4F1B]',
    },
    {
      id: 'qc_lot',
      labelVi: 'QC Kiểm hàng Lô (AQL & CAPA)',
      labelEn: 'QC Lot Inspection (AQL & CAPA)',
      descVi: 'Kiểm định mẫu/Inline/Final tại xưởng theo PO, tỷ lệ lỗi < 1% & đóng CAPA',
      descEn: 'Factory Sample/Inline/Final AQL inspection per PO & CAPA tracking',
      badge: counts.open_capa > 0 ? `${counts.qc_lot} • ${counts.open_capa} CAPA` : counts.qc_lot,
      icon: ClipboardCheck,
      gradient: 'bg-gradient-to-br from-[#2F6B4A] to-[#1C422D]',
    },
    {
      id: 'support',
      labelVi: 'Giờ Support chéo',
      labelEn: 'Cross-Team Support',
      descVi: 'Ghi nhận giờ KTV/Ops hỗ trợ xưởng, trưng bày & phòng ban khác',
      descEn: 'Log cross-department support hours & tasks',
      badge: `${totalSupportHours}h`,
      icon: Clock,
      gradient: 'bg-gradient-to-br from-[#5B4636] to-[#3B281A]',
    },
  ].filter(tile => canDo(user, `warranty.${tile.id}`, 'view'));

  if (!subTab) {
    return (
      <SubModuleLauncher
        title={t('Bảo hành & QC Hậu mãi', 'Warranty & After-Sales QC')}
        subtitle={t(
          'Chọn biểu mẫu BM-02, BM-03, BM-04, QC Xưởng NCC hoặc Nhật ký Support.',
          'Select BM-02 Warranty, BM-03 Inspection, BM-04 3PL Claims, Factory QC, or Support Logs.'
        )}
        tiles={warrantyTiles}
        onSelect={(id) => setSubTab(id as SubTab)}
      />
    );
  }

  return (
    <div className="space-y-4">
      <SubModuleHeaderBar
        moduleLabel={t('Bảo hành & QC', 'Warranty & QC')}
        currentLabel={warrantyTiles.find(x => x.id === subTab)?.[lang === 'en' ? 'labelEn' : 'labelVi'] || subTab}
        onBack={() => setSubTab(null)}
        siblings={warrantyTiles.map(x => ({ id: x.id, label: lang === 'en' ? x.labelEn : x.labelVi }))}
        activeId={subTab}
        onSelectSibling={(id) => setSubTab(id as SubTab)}
      />

      {/* TAB 1: WARRANTY BM-02 */}
      {subTab === 'warranty' && (
        <div className="space-y-4">
          <div className="bg-white rounded-xl p-4 border border-[#E6DDD1] space-y-3">
            <div className="flex items-center justify-between">
              <div className="font-bold text-sm text-[#3B281A] flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-[#234E36]" /> {t('Tra Cứu Bảo Hành Tức Thì (SĐT / Mã Hóa Đơn / Tên Khách)', 'Instant Warranty Lookup (Phone / Invoice / Customer)')}
              </div>
              {canCreateOrEditQc && (
                <button
                  onClick={() => setShowNewTicket(true)}
                  className="px-3 py-1.5 rounded-lg bg-[#3B281A] text-white text-xs font-semibold flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" /> {t('Tạo Ticket BM-02', 'New BM-02 Ticket')}
                </button>
              )}
            </div>
            <form onSubmit={doLookup} className="flex gap-2">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-[#6e5543] absolute left-3 top-2.5" />
                <input
                  value={lookupQ}
                  onChange={e => setLookupQ(e.target.value)}
                  placeholder={t('Nhập SĐT khách hàng (VD: 09...) hoặc mã hóa đơn POS...', 'Enter customer phone or POS invoice no....')}
                  className="w-full pl-9 pr-3 py-2 rounded-lg border border-[#D6BCA5] text-xs"
                />
              </div>
              <button type="submit" className="px-4 py-2 rounded-lg bg-[#224B85] text-white text-xs font-semibold cursor-pointer">{t('Tra cứu', 'Lookup')}</button>
            </form>

            {lookupRes.length > 0 && (
              <div className="divide-y divide-[#EFE7DC] border-t border-[#EFE7DC] pt-2 text-xs">
                {lookupRes.slice(0, 8).map((r, i) => (
                  <div key={i} className="py-2 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-bold text-[#3B281A]">{r.customer_name}</span> ({r.customer_phone}) — <strong>{pName(r.barcode, r.product_name)}</strong>
                      <div className="text-[11px] text-[#6e5543]">
                        {r.invoice_no ? (
                          <button
                            type="button"
                            onClick={() => onNavigate?.('orders', { subTab: 'orders', openOrderInvoice: r.invoice_no })}
                            className="font-mono font-semibold text-[#224B85] hover:underline cursor-pointer"
                            title={t('Mở đơn hàng bên Điều phối', 'Open order in Dispatch')}
                          >
                            {t('ĐH', 'Ord')} {r.invoice_no}
                          </button>
                        ) : t('ĐH —', 'Ord —')} • {t('Ngày giao:', 'Delivered:')} {r.handover_date || '—'} • {t('Chính sách:', 'Policy:')} {r.warranty_policy}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        r.warranty_status === 'Còn bảo hành' ? 'bg-emerald-50 text-[#234E36]' : 'bg-red-50 text-[#9A2B26]'
                      }`}>
                        {tr(r.warranty_status)} {r.days_left > 0 ? `(${t('còn', 'left')} ${r.days_left} ${t('ngày', 'days')})` : ''}
                      </span>
                      {canCreateOrEditQc && (
                        <button
                          onClick={() => prefillTicketFromLookup(r)}
                          className="px-2.5 py-1 rounded bg-[#3B281A] text-white text-[11px] font-semibold cursor-pointer"
                        >
                          {t('Mở Ticket', 'Open Ticket')}
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Ticket Cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {tickets.map(item => (
              <div key={item.id} className={`bg-white rounded-xl p-4 border space-y-2.5 ${highlightTicketNo === item.ticket_no ? 'border-[#9A2B26] ring-2 ring-[#9A2B26]/30' : 'border-[#E6DDD1]'}`}>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="px-2 py-0.5 rounded bg-[#3B281A] text-white text-[10px] font-bold">{item.ticket_no}</span>
                    <span className="px-2 py-0.5 rounded bg-[#F8F4EC] border border-[#D6BCA5] text-[10px] font-bold text-[#3B281A]">{t('Cấp', 'Tier')} {item.service_level}</span>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${item.is_in_warranty ? 'bg-emerald-50 text-[#234E36]' : 'bg-amber-50 text-amber-800'}`}>
                      {item.is_in_warranty ? t('Trong BH', 'In Warranty') : t('Ngoài BH', 'Out of Warranty')}
                    </span>
                  </div>
                  {canUpdateTicketOrLog ? (
                    <select
                      value={item.status}
                      onChange={e => updateTicketStatus(item, e.target.value)}
                      className="text-[11px] font-semibold px-2 py-1 rounded border border-[#D6BCA5] bg-white"
                    >
                      <option value="New">{t('New', 'New')}</option>
                      <option value="Assessing">{t('Đang chẩn đoán', 'Assessing')}</option>
                      <option value="In Progress">{t('Đang xử lý', 'In Progress')}</option>
                      <option value="Resolved">{t('Đã xong', 'Resolved')}</option>
                      <option value="Closed">{t('Đóng Ticket', 'Closed')}</option>
                    </select>
                  ) : (
                    <span className="px-2 py-0.5 rounded-full bg-[#F8F4EC] border border-[#D6BCA5] text-[10px] font-bold text-[#3B281A]">
                      {tr(item.status)}
                    </span>
                  )}
                </div>
                <div className="text-sm font-bold text-[#3B281A]">{pName(item.barcode, item.product_name)}</div>
                <div className="text-xs text-[#6e5543]">
                  {item.customer_name} • {item.customer_phone} •{' '}
                  {item.invoice_no ? (
                    <button
                      type="button"
                      onClick={() => onNavigate?.('orders', { subTab: 'orders', openOrderInvoice: item.invoice_no })}
                      className="font-mono font-semibold text-[#224B85] hover:underline cursor-pointer"
                      title={t('Mở đơn hàng bên Điều phối', 'Open order in Dispatch')}
                    >
                      {t('ĐH', 'Ord')} {item.invoice_no}
                    </button>
                  ) : t('ĐH —', 'Ord —')}
                </div>
                <div className="text-xs bg-[#FAF7F2] p-2.5 rounded-lg border border-[#EFE7DC]">{item.issue_desc}</div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#6e5543] pt-1">
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-1"><Clock className="w-3.5 h-3.5 text-[#9A2B26]" /> {t('SLA xử lý (GMT+7):', 'Resolution SLA (GMT+7):')} <strong>{item.sla_resolve_at || '—'}</strong></div>
                    {(item.responded_at || item.resolved_at) && (
                      <div className="text-[10px] text-[#234E36]">
                        {item.responded_at ? `${t('Phản hồi:', 'Responded:')} ${item.responded_at}` : ''}{item.responded_at && item.resolved_at ? ' • ' : ''}{item.resolved_at ? `${t('Hoàn tất:', 'Resolved:')} ${item.resolved_at}` : ''}
                      </div>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {item.bm03_no ? (
                      <button
                        onClick={() => openBm03ByNo(item.bm03_no)}
                        className="px-2 py-1 rounded bg-emerald-50 border border-[#234E36] text-[#234E36] text-[10px] font-bold cursor-pointer hover:bg-emerald-100"
                      >
                        ✓ {item.bm03_no}
                      </button>
                    ) : canUpdateTicketOrLog ? (
                      <button
                        onClick={() => setActiveBm03({
                          ticket_id: item.id, ticket_no: item.ticket_no, invoice_no: item.invoice_no,
                          customer_name: item.customer_name, customer_phone: item.customer_phone,
                          barcode: item.barcode, product_name: item.product_name, damage_other: item.issue_desc,
                        })}
                        className="px-2 py-1 rounded bg-[#F8F4EC] border border-[#D6BCA5] text-[#3B281A] hover:bg-[#EFE7DC] text-[10px] font-semibold cursor-pointer"
                      >
                        + BM-03
                      </button>
                    ) : null}

                    {item.bm04_no ? (
                      <button
                        onClick={() => openBm04ByNo(item.bm04_no)}
                        className="px-2 py-1 rounded bg-red-50 border border-[#9A2B26] text-[#9A2B26] text-[10px] font-bold cursor-pointer hover:bg-red-100"
                      >
                        ✓ {item.bm04_no}
                      </button>
                    ) : canUpdateTicketOrLog ? (
                      <button
                        onClick={() => setActiveBm04({
                          ticket_id: item.id, ticket_no: item.ticket_no, invoice_no: item.invoice_no,
                          barcode: item.barcode, product_name: item.product_name, issue_desc: item.issue_desc,
                        })}
                        className="px-2 py-1 rounded bg-red-50 border border-red-200 text-[#9A2B26] hover:bg-red-100 text-[10px] font-semibold cursor-pointer"
                      >
                        + BM-04
                      </button>
                    ) : null}

                    <button
                      onClick={() => onPrint({ type: 'WARRANTY', data: item })}
                      className="px-2 py-1 rounded border border-[#D6BCA5] text-[#3B281A] font-semibold hover:bg-[#F8F4EC] cursor-pointer flex items-center gap-1"
                    >
                      <Printer className="w-3 h-3" /> {t('In BM-02', 'Print BM-02')}
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 2: BM-03 KIỂM ĐỊNH & THU HỒI (TASK-11) */}
      {subTab === 'bm03' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between bg-white p-4 rounded-xl border border-[#E6DDD1]">
            <div>
              <div className="font-bold text-sm text-[#3B281A] flex items-center gap-1.5">
                <ClipboardList className="w-4 h-4 text-[#3B281A]" /> {t('Biên Bản Kiểm Định Kỹ Thuật & Thu Hồi Sản Phẩm (BM-03)', 'Technical Inspection & Product Return (BM-03)')}
              </div>
              <div className="text-[11px] text-[#6e5543]">{t('Áp dụng đổi mới 1-1 / thu hồi Cấp độ 3 về DC 9005 (Claim NCC hoặc gia công B-grade & Inventory Adjustment).', 'For 1-for-1 exchanges / Tier-3 returns to DC 9005 (Vendor claim or B-grade rework & Cloud Adjustment).')}</div>
            </div>
            {canUpdateTicketOrLog && (
              <button
                onClick={() => setActiveBm03({})}
                className="px-3.5 py-2 rounded-lg bg-[#3B281A] text-white text-xs font-semibold flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-4 h-4" /> {t('Lập BM-03 mới', 'New BM-03')}
              </button>
            )}
          </div>

          {bm03List.length === 0 ? (
            <div className="bg-white rounded-xl p-10 text-center text-xs text-[#6e5543] border border-[#E6DDD1]">
              {t('Chưa có biên bản BM-03 nào. Bấm "Lập BM-03 mới" hoặc tạo trực tiếp từ thẻ Ticket BM-02.', 'No BM-03 forms yet. Click "New BM-03" or generate directly from a BM-02 ticket.')}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {bm03List.map(item => (
                <div key={item.id} className="bg-white rounded-xl p-4 border border-[#E6DDD1] flex flex-col justify-between gap-3">
                  <div className="space-y-1.5 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="px-2 py-0.5 rounded bg-[#3B281A] text-white font-bold text-[10px]">{item.doc_no}</span>
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${item.status === 'Closed' ? 'bg-emerald-50 text-[#234E36]' : 'bg-amber-50 text-amber-800'}`}>{tr(item.status)}</span>
                    </div>
                    <div className="font-bold text-sm text-[#3B281A]">{pName(item.barcode, item.product_name)} (x{item.qty})</div>
                    <div className="text-[#6e5543]">
                      {item.customer_name} • {item.doc_date} • {item.location}
                      {item.invoice_no ? (
                        <>
                          {' • '}
                          <button
                            type="button"
                            onClick={() => onNavigate?.('orders', { subTab: 'orders', openOrderInvoice: item.invoice_no })}
                            className="font-mono font-semibold text-[#224B85] hover:underline cursor-pointer"
                            title={t('Mở đơn hàng bên Điều phối', 'Open order in Dispatch')}
                          >
                            {t('ĐH', 'Ord')} {item.invoice_no}
                          </button>
                        </>
                      ) : null}
                    </div>
                    <div className="text-[11px]"><strong>{t('Nguyên nhân:', 'Root cause:')}</strong> {item.root_cause}</div>
                    <div className="text-[11px] text-[#224B85]"><strong>{t('Xử lý:', 'Action:')}</strong> {item.customer_resolution} • {item.warehouse_disposition}</div>
                    {item.inv_adj_code && <div className="text-[10px] font-mono text-[#234E36]">Cloud Adj: {item.inv_adj_code}</div>}
                  </div>
                  <div className="flex items-center gap-2 pt-2 border-t border-[#EFE7DC]">
                    <button onClick={() => setActiveBm03(item)} className="flex-1 py-1.5 rounded-lg bg-[#3B281A] text-white text-xs font-semibold cursor-pointer">
                      {canUpdateTicketOrLog ? t('Mở / Cập nhật', 'Open / Edit') : t('Xem chi tiết', 'View Details')}
                    </button>
                    <button onClick={() => printBm03(item)} className="px-3 py-1.5 rounded-lg border border-[#D6BCA5] text-xs font-semibold cursor-pointer" title={t('In A4 PDF', 'Print A4 PDF')}>
                      <Printer className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: BM-04 SỰ CỐ GIAO NHẬN & CLAIM 3PL (TASK-11) */}
      {subTab === 'bm04' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between bg-white p-4 rounded-xl border border-[#E6DDD1]">
            <div>
              <div className="font-bold text-sm text-[#9A2B26] flex items-center gap-1.5">
                <AlertOctagon className="w-4 h-4" /> {t('Biên Bản Sự Cố Giao Nhận & Claim Đền Bù 3PL (BM-04 • SLA 48h)', 'Delivery Incident & 3PL Claim Report (BM-04 • 48h SLA)')}
              </div>
              <div className="text-[11px] text-[#6e5543]">{t('Ghi nhận hư hỏng vận chuyển, chụp ảnh AWB, lấy chữ ký tài xế tại hiện trường để claim Ahamove / Xanh SM / Sagawa / Nhất Tín.', 'Log transit damages, AWB photos & driver on-site signature to file claims against 3PL carriers.')}</div>
            </div>
            {canUpdateTicketOrLog && (
              <button
                onClick={() => setActiveBm04({})}
                className="px-3.5 py-2 rounded-lg bg-[#9A2B26] text-white text-xs font-semibold flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-4 h-4" /> {t('Lập BM-04 Sự cố 3PL', 'New BM-04 3PL Claim')}
              </button>
            )}
          </div>

          {bm04List.length === 0 ? (
            <div className="bg-white rounded-xl p-10 text-center text-xs text-[#6e5543] border border-[#E6DDD1]">
              {t('Chưa có biên bản sự cố giao nhận BM-04 nào.', 'No BM-04 incident reports yet.')}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {bm04List.map(item => (
                <div key={item.id} className="bg-white rounded-xl p-4 border border-[#E6DDD1] flex flex-col justify-between gap-3">
                  <div className="space-y-1.5 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="px-2 py-0.5 rounded bg-[#9A2B26] text-white font-bold text-[10px]">{item.doc_no}</span>
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${item.claim_status === 'Compensated' ? 'bg-emerald-50 text-[#234E36]' : 'bg-red-50 text-[#9A2B26]'}`}>
                        {tr(item.claim_status)}
                      </span>
                    </div>
                    <div className="font-bold text-sm text-[#3B281A]">
                      {item.carrier} •{' '}
                      {item.invoice_no ? (
                        <button
                          type="button"
                          onClick={() => onNavigate?.('orders', { subTab: 'orders', openOrderInvoice: item.invoice_no })}
                          className="font-mono text-[#224B85] hover:underline cursor-pointer"
                          title={t('Mở đơn hàng bên Điều phối', 'Open order in Dispatch')}
                        >
                          {t('ĐH', 'Ord')} {item.invoice_no}
                        </button>
                      ) : t('ĐH —', 'Ord —')}
                    </div>
                    <div className="text-[#6e5543]">{t('Tài xế:', 'Driver:')} {item.driver_name || '—'} • {t('Xe:', 'Plate:')} {item.vehicle_plate || '—'}</div>
                    <div className="text-[11px] font-bold text-[#9A2B26]">{t('Giá trị Claim:', 'Claim Amount:')} {fmtVnd(item.claim_amount)}</div>
                    <div className="text-[10px] text-[#6e5543] flex items-center gap-1">
                      <Clock className="w-3 h-3 text-[#9A2B26]" /> {t('Hạn đền bù 48h:', '48h Deadline:')} <strong>{item.claim_deadline_at || '—'}</strong>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 pt-2 border-t border-[#EFE7DC]">
                    <button onClick={() => setActiveBm04(item)} className="flex-1 py-1.5 rounded-lg bg-[#9A2B26] text-white text-xs font-semibold cursor-pointer">
                      {canUpdateTicketOrLog ? t('Mở / Cập nhật Claim', 'Open / Update Claim') : t('Xem chi tiết', 'View Details')}
                    </button>
                    <button onClick={() => printBm04(item)} className="px-3 py-1.5 rounded-lg border border-[#D6BCA5] text-xs font-semibold cursor-pointer" title={t('In A4 PDF', 'Print A4 PDF')}>
                      <Printer className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 4: QC XƯỞNG ĐỒ GỖ & NỘI THẤT (TASK-12) */}
      {subTab === 'qc' && (
        <div className="space-y-4">
          {/* Analytics Chart by Supplier */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="lg:col-span-2 bg-white rounded-xl p-4 border border-[#E6DDD1]">
              <div className="flex items-center justify-between mb-3">
                <div>
                  <h3 className="font-bold text-sm text-[#3B281A]">{t('Phân Tích Số Lượng Hàng Lỗi Theo Xưởng NCC', 'Defective Units Analysis by Supplier')}</h3>
                  <p className="text-[11px] text-[#6e5543]">{t('Cơ sở họp chất lượng với xưởng sản xuất đồ gỗ/nội thất & cấn trừ công nợ.', 'Baseline for supplier quality reviews & chargeback settlement.')}</p>
                </div>
                {canCreateOrEditQc && (
                  <button
                    onClick={() => setShowNewQc(true)}
                    className="px-3 py-1.5 rounded-lg bg-[#9A2B26] text-white text-xs font-semibold flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" /> {t('Ghi nhận hàng lỗi QC', 'Log QC Defect')}
                  </button>
                )}
              </div>
              <Suspense fallback={<div className="h-44 flex items-center justify-center text-xs text-[#6e5543]">{t('Đang tải biểu đồ...', 'Loading chart...')}</div>}>
                <QcSupplierChart data={qcBySupplier} />
              </Suspense>
            </div>
            <div className="bg-white rounded-xl p-4 border border-[#E6DDD1] flex flex-col justify-between">
              <div>
                <h3 className="font-bold text-sm text-[#3B281A] mb-2">{t('Tổng Quan QC Trả Xưởng', 'Factory Return QC Summary')}</h3>
                <div className="text-3xl font-bold text-[#9A2B26]">{totalDefective} <span className="text-sm font-normal text-[#6e5543]">{t('sp đang mở', 'open pcs')}</span></div>
                <div className="text-xs text-[#6e5543] mt-1">{t(`Tổng ${qcList.length} lô QC từ ${qcBySupplier.length} xưởng NCC`, `Total ${qcList.length} QC lots across ${qcBySupplier.length} suppliers`)}</div>
              </div>
              <div className="text-[11px] text-[#6e5543] bg-[#FAF7F2] p-3 rounded-lg border border-[#EFE7DC] mt-3">
                {t('Bấm + XK trả xưởng hoặc + NK xưởng trả ngay trên từng dòng để tự động tạo phiếu kho Toàn Nhất 9005 và gắn số chứng từ đối soát.', 'Click + Return XK or + Restock NK on any row to auto-generate a Toàn Nhất 9005 slip linked to the QC batch.')}
              </div>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-[#E6DDD1] overflow-hidden">
            <div className="p-4 bg-[#F8F4EC] border-b border-[#E6DDD1] flex items-center justify-between">
              <div className="font-bold text-sm text-[#3B281A] flex items-center gap-2">
                <Factory className="w-4 h-4 text-[#9A2B26]" /> {t('Danh Sách Lô Hàng Lỗi Trả Xưởng NCC', 'Supplier Factory Return QC Lots')}
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="bg-[#FAF7F2] border-b border-[#E6DDD1] text-[#6e5543]">
                    <th className="py-2.5 px-3">{t('NCC', 'Supplier')}</th>
                    <th className="py-2.5 px-3">{t('Sản phẩm & Nhóm lỗi gỗ/nội thất', 'Product & Defect Category')}</th>
                    <th className="py-2.5 px-2 text-center">{t('SL Lỗi', 'Defective')}</th>
                    <th className="py-2.5 px-2 text-center">{t('Tỷ lệ', 'Rate')}</th>
                    <th className="py-2.5 px-3">{t('Chứng từ Kho 9005', 'WH 9005 Slips')}</th>
                    <th className="py-2.5 px-3">{t('Trạng thái', 'Status')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F0E9DF]">
                  {qcList.map(q => (
                    <tr key={q.id} className="hover:bg-[#FAF7F2]">
                      <td className="py-2.5 px-3 font-semibold text-[#3B281A] whitespace-nowrap">{q.supplier_name}</td>
                      <td className="py-2.5 px-3">
                        <div className="font-semibold text-[#3B281A]">{pName(q.barcode, q.product_name)}</div>
                        <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                          {q.defect_category && q.defect_category !== 'Khác' && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-900 border border-amber-200 text-[10px] font-semibold">
                              {q.defect_category}
                            </span>
                          )}
                          <span className="text-[11px] text-[#9A2B26]">{q.issue}</span>
                        </div>
                      </td>
                      <td className="py-2.5 px-2 text-center font-bold text-[#9A2B26]">{q.defective_qty}</td>
                      <td className="py-2.5 px-2 text-center">{q.defect_rate ? `${q.defect_rate}%` : '—'}</td>
                      <td className="py-2.5 px-3 whitespace-nowrap space-y-1">
                        <div className="flex items-center gap-1">
                          {q.ref_xk_no ? (
                            <button
                              type="button"
                              onClick={() => onNavigate?.('warehouse', { subTab: 'slips', openSlipNo: q.ref_xk_no })}
                              className="px-1.5 py-0.5 rounded bg-blue-50 text-[#224B85] font-mono text-[10px] font-bold hover:bg-blue-100 cursor-pointer"
                              title={t(`Mở phiếu xuất kho ${q.ref_xk_no}`, `Open slip ${q.ref_xk_no}`)}
                            >
                              {q.ref_xk_no}
                            </button>
                          ) : canCreateOrEditQc ? (
                            <button onClick={() => generateQcSlip(q, 'XK')} className="px-2 py-0.5 rounded bg-[#F8F4EC] border border-[#D6BCA5] text-[#3B281A] hover:bg-[#EFE7DC] text-[10px] font-semibold cursor-pointer">
                              <FileOutput className="w-3 h-3 inline mr-0.5" /> {t('+ XK trả xưởng', '+ Return XK')}
                            </button>
                          ) : null}
                          {q.ref_nk_no ? (
                            <button
                              type="button"
                              onClick={() => onNavigate?.('warehouse', { subTab: 'slips', openSlipNo: q.ref_nk_no })}
                              className="px-1.5 py-0.5 rounded bg-emerald-50 text-[#234E36] font-mono text-[10px] font-bold hover:bg-emerald-100 cursor-pointer"
                              title={t(`Mở phiếu nhập kho ${q.ref_nk_no}`, `Open slip ${q.ref_nk_no}`)}
                            >
                              {q.ref_nk_no}
                            </button>
                          ) : canCreateOrEditQc ? (
                            <button onClick={() => generateQcSlip(q, 'NK')} className="px-2 py-0.5 rounded bg-emerald-50 border border-[#234E36]/40 text-[#234E36] hover:bg-emerald-100 text-[10px] font-semibold cursor-pointer">
                              <PackagePlus className="w-3 h-3 inline mr-0.5" /> {t('+ NK nhận lại', '+ Restock NK')}
                            </button>
                          ) : null}
                        </div>
                        <div className="text-[10px] text-[#6e5543]">Out: {q.est_out || 'TBU'} • In: {q.est_in || 'TBU'}</div>
                      </td>
                      <td className="py-2.5 px-3">
                        {canCreateOrEditQc ? (
                          <select
                            value={q.status}
                            onChange={e => updateQcStatus(q, e.target.value)}
                            className="px-2 py-1 rounded border border-[#D6BCA5] bg-white text-[11px] font-semibold"
                          >
                            <option value="Open">{t('Open (Chờ xuất trả)', 'Open (Pending Return)')}</option>
                            <option value="Sent to Factory">{t('Đã xuất về xưởng', 'Sent to Factory')}</option>
                            <option value="Returned">{t('Xưởng đã trả hàng', 'Returned from Factory')}</option>
                            <option value="Closed">{t('Hoàn tất (Closed)', 'Closed')}</option>
                          </select>
                        ) : (
                          <span className="px-2 py-0.5 rounded-full bg-[#F8F4EC] border border-[#D6BCA5] text-[10px] font-bold text-[#3B281A]">
                            {tr(q.status)}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: CROSS-DEPT SUPPORT LOG */}
      {subTab === 'support' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {canUpdateTicketOrLog && (
            <form onSubmit={submitSupportLog} className="bg-white rounded-xl p-5 border border-[#E6DDD1] space-y-3 text-xs h-fit">
              <div className="font-bold text-sm text-[#3B281A] flex items-center gap-1.5">
                <Wrench className="w-4 h-4 text-[#224B85]" /> {t('Ghi Nhận Giờ Support Chéo', 'Log Cross-Department Support Hours')}
              </div>
              <p className="text-[11px] text-[#6e5543]">{t('Dữ liệu minh bạch hóa khối lượng hỗ trợ QC Xưởng, Store 3001 & Pop-up 1001 cho báo cáo tuần với Sếp.', 'Tracks field/workshop QC, Store 3001 & Pop-up 1001 support hours for weekly management reporting.')}</p>
              <div>
                <label className="font-semibold text-[#6e5543]">{t('Ngày thực hiện', 'Date')}</label>
                <input type="date" value={newLog.log_date} onChange={e => setNewLog({ ...newLog, log_date: e.target.value })} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg" />
              </div>
              <div>
                <label className="font-semibold text-[#6e5543]">{t('Nhân sự', 'Staff Name')}</label>
                <input value={newLog.staff_name} onChange={e => setNewLog({ ...newLog, staff_name: e.target.value })} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg" />
              </div>
              <div>
                <label className="font-semibold text-[#6e5543]">{t('Hạng mục hỗ trợ', 'Support Category')}</label>
                <select value={newLog.category} onChange={e => setNewLog({ ...newLog, category: e.target.value })} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg bg-white">
                  <option value="QC Xưởng NCC">{t('QC tại Xưởng NCC', 'Supplier Factory QC')}</option>
                  <option value="Hỗ trợ Store 3001">{t('Hỗ trợ Store 3001 (Trưng bày/Lắp mẫu)', 'Store 3001 Support (Display/Assembly)')}</option>
                  <option value="Hỗ trợ Pop-up 1001">{t('Hỗ trợ Pop-up 1001 (Aeon Bình Tân)', 'Pop-up 1001 Support (Aeon Binh Tan)')}</option>
                  <option value="Phối hợp Marketing/Sales">{t('Phối hợp Marketing / Chụp ảnh', 'Marketing / Photoshoot Support')}</option>
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="font-semibold text-[#6e5543]">{t('Số giờ', 'Hours')}</label>
                  <NumberInput allowDecimal min={0.5} value={newLog.hours} onChange={v => setNewLog({ ...newLog, hours: v })} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg" />
                </div>
                <div>
                  <label className="font-semibold text-[#6e5543]">{t('Địa điểm', 'Location')}</label>
                  <input value={newLog.location} onChange={e => setNewLog({ ...newLog, location: e.target.value })} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg" />
                </div>
              </div>
              <div>
                <label className="font-semibold text-[#6e5543]">{t('Nội dung chi tiết', 'Details / Notes')}</label>
                <textarea rows={2} value={newLog.notes} onChange={e => setNewLog({ ...newLog, notes: e.target.value })} placeholder={t('VD: QC lô giường Kito trước khi nhập kho 9005...', 'e.g. QC Kito bed batch prior to WH 9005 inbound...')} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg" />
              </div>
              <button type="submit" className="w-full py-2 rounded-lg bg-[#3B281A] text-white font-semibold hover:bg-[#563C28] cursor-pointer">
                {t('Lưu nhật ký', 'Save Support Log')}
              </button>
            </form>
          )}

          <div className={`${canUpdateTicketOrLog ? 'lg:col-span-2' : 'lg:col-span-3'} bg-white rounded-xl border border-[#E6DDD1] overflow-hidden`}>
            <div className="p-4 bg-[#F8F4EC] border-b border-[#E6DDD1] font-bold text-sm text-[#3B281A]">
              {t('Lịch Sử Hỗ Trợ Chéo Phòng Ban', 'Cross-Department Support History')} ({t('Tổng:', 'Total:')} {totalSupportHours} {t('giờ', 'hrs')})
            </div>
            <div className="divide-y divide-[#F0E9DF] text-xs">
              {logs.map(l => (
                <div key={l.id} className="p-3.5 flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded bg-blue-50 text-[#224B85] font-bold text-[10px]">{l.category}</span>
                      <span className="font-semibold text-[#3B281A]">{l.staff_name}</span>
                      <span className="text-[#6e5543]">• {l.log_date}</span>
                    </div>
                    <div className="mt-1 text-[#3B281A]">{l.notes || l.location}</div>
                  </div>
                  <span className="shrink-0 px-2.5 py-1 rounded-lg bg-[#F8F4EC] border border-[#D6BCA5] font-bold text-[#3B281A]">
                    {l.hours}h
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* New Ticket Modal */}
      {showNewTicket && (
        <div className="fixed inset-0 z-40 bg-black/50 flex items-center justify-center p-3">
          <form onSubmit={submitTicket} className="bg-white rounded-2xl shadow-2xl w-full max-w-lg overflow-hidden">
            <div className="px-5 py-3.5 bg-[#3B281A] text-[#F8F4EC] flex items-center justify-between">
              <div className="font-bold">{t('Tạo Phiếu Tiếp Nhận Bảo Hành (BM-02)', 'Create Warranty Intake Ticket (BM-02)')}</div>
              <button type="button" onClick={() => setShowNewTicket(false)} className="cursor-pointer"><X className="w-5 h-5" /></button>
            </div>
            <div className="p-5 space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold text-[#6e5543]">{t('Khách hàng *', 'Customer Name *')}</label>
                  <input required value={newTicket.customer_name} onChange={e => setNewTicket({ ...newTicket, customer_name: e.target.value })} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg" />
                </div>
                <div>
                  <label className="font-semibold text-[#6e5543]">{t('Số điện thoại *', 'Phone *')}</label>
                  <input required value={newTicket.customer_phone} onChange={e => setNewTicket({ ...newTicket, customer_phone: e.target.value })} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg" />
                </div>
                <div>
                  <label className="font-semibold text-[#6e5543]">{t('Mã hóa đơn', 'Order / Invoice No.')}</label>
                  <input value={newTicket.invoice_no} onChange={e => setNewTicket({ ...newTicket, invoice_no: e.target.value })} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg" />
                </div>
                <div>
                  <label className="font-semibold text-[#6e5543]">{t('Mức độ xử lý (SLA)', 'Service Tier (SLA)')}</label>
                  <select value={newTicket.service_level} onChange={e => setNewTicket({ ...newTicket, service_level: e.target.value })} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg bg-white">
                    <option value="C1">{t('Cấp 1 — Tại nhà (SLA 48h)', 'Tier 1 — On-site (48h SLA)')}</option>
                    <option value="C2">{t('Cấp 2 — Thay linh kiện (SLA 48h)', 'Tier 2 — Parts Swap (48h SLA)')}</option>
                    <option value="C3">{t('Cấp 3 — Thu hồi về xưởng (SLA 7–10 ngày)', 'Tier 3 — Factory Return (7–10d SLA)')}</option>
                  </select>
                </div>
                <div className="col-span-2">
                  <label className="font-semibold text-[#6e5543]">{t('Sản phẩm *', 'Product *')}</label>
                  <input required value={newTicket.product_name} onChange={e => setNewTicket({ ...newTicket, product_name: e.target.value })} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg" />
                </div>
                <div className="col-span-2">
                  <label className="font-semibold text-[#6e5543]">{t('Mô tả sự cố *', 'Issue Description *')}</label>
                  <textarea required rows={3} value={newTicket.issue_desc} onChange={e => setNewTicket({ ...newTicket, issue_desc: e.target.value })} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg" />
                </div>
                <label className="col-span-2 flex items-center gap-2">
                  <input type="checkbox" checked={newTicket.is_in_warranty} onChange={e => setNewTicket({ ...newTicket, is_in_warranty: e.target.checked })} />
                  <span>{t('Còn trong thời hạn bảo hành (Miễn phí)', 'Still within warranty period (Free)')}</span>
                </label>
              </div>
            </div>
            <div className="px-5 py-3 bg-[#F8F4EC] border-t border-[#E6DDD1] flex justify-end gap-2">
              <button type="button" onClick={() => setShowNewTicket(false)} className="px-4 py-2 rounded-lg border border-[#D6BCA5] text-xs cursor-pointer">{t('Hủy', 'Cancel')}</button>
              <button type="submit" className="px-5 py-2 rounded-lg bg-[#3B281A] text-white text-xs font-semibold cursor-pointer">{t('Tạo Ticket', 'Create Ticket')}</button>
            </div>
          </form>
        </div>
      )}

      {/* New QC Factory Return Modal (TASK-12) */}
      {showNewQc && (
        <div className="fixed inset-0 z-40 bg-black/50 flex items-center justify-center p-3 overflow-y-auto">
          <form onSubmit={submitNewQc} className="bg-white rounded-2xl shadow-2xl w-full max-w-lg overflow-hidden">
            <div className="px-5 py-3.5 bg-[#9A2B26] text-white flex items-center justify-between">
              <div className="font-bold text-sm">{t('Ghi Nhận Lô Hàng Lỗi QC Xưởng NCC', 'Log Supplier Factory QC Defect Lot')}</div>
              <button type="button" onClick={() => setShowNewQc(false)} className="cursor-pointer"><X className="w-5 h-5" /></button>
            </div>
            <div className="p-5 space-y-3 text-xs">
              <div className="relative">
                <label className="font-semibold text-[#6e5543]">{t('Tìm nhanh sản phẩm từ Master Data (tự điền NCC & tồn 9005)', 'Quick search from Master Data (auto-fills supplier & 9005 stock)')}</label>
                <input
                  value={qcSkuQuery}
                  onChange={e => searchQcSku(e.target.value)}
                  placeholder={t('Gõ tên SP hoặc Barcode...', 'Type product name or Barcode...')}
                  className="w-full mt-1 px-3 py-2 border border-[#D6BCA5] rounded-lg"
                />
                {qcSkuMatches.length > 0 && (
                  <div className="absolute z-20 left-0 right-0 mt-1 bg-white border border-[#3B281A] rounded-lg shadow-lg max-h-40 overflow-y-auto">
                    {qcSkuMatches.map(p => (
                      <button type="button" key={p.barcode} onClick={() => pickQcSku(p)} className="w-full text-left px-3 py-2 hover:bg-[#F8F4EC] border-b border-[#F0E9DF] flex justify-between cursor-pointer">
                        <div>
                          <div className="font-semibold text-[#3B281A]">{pName(p.barcode, p.name_vn, p.name_en)}</div>
                          <div className="text-[10px] text-[#6e5543]">{p.barcode} • {p.supplier_name || '—'}</div>
                        </div>
                        <span className="text-[10px] font-bold text-[#234E36]">{t('Tồn 9005:', '9005 Stock:')} {p.stock_9005 || 0}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold text-[#6e5543]">{t('Xưởng / NCC *', 'Factory / Supplier *')}</label>
                  <input required value={newQc.supplier_name} onChange={e => setNewQc({ ...newQc, supplier_name: e.target.value })} placeholder="HIỂU ĐỨC, SAVIMEX..." className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg" />
                </div>
                <div>
                  <label className="font-semibold text-[#6e5543]">Barcode</label>
                  <input value={newQc.barcode} onChange={e => setNewQc({ ...newQc, barcode: e.target.value })} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg font-mono" />
                </div>
                <div className="col-span-2">
                  <label className="font-semibold text-[#6e5543]">{t('Tên sản phẩm *', 'Product Name *')}</label>
                  <input required value={newQc.product_name} onChange={e => setNewQc({ ...newQc, product_name: e.target.value })} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg" />
                </div>
                <div className="col-span-2">
                  <label className="font-semibold text-[#6e5543]">{t('Nhóm lỗi đặc thù đồ gỗ / nội thất', 'Furniture Defect Category')}</label>
                  <select value={newQc.defect_category} onChange={e => setNewQc({ ...newQc, defect_category: e.target.value })} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg bg-white font-semibold">
                    {WOOD_DEFECT_CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
                  </select>
                </div>
                <div className="col-span-2">
                  <label className="font-semibold text-[#6e5543]">{t('Mô tả lỗi chi tiết *', 'Detailed Defect Description *')}</label>
                  <input required value={newQc.issue} onChange={e => setNewQc({ ...newQc, issue: e.target.value })} placeholder={t('VD: Trầy cạnh mặt bàn sơn PU, lệch lỗ bắt vít...', 'e.g. Scratched PU table edge, misaligned screw holes...')} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg" />
                </div>
                <div>
                  <label className="font-semibold text-[#6e5543]">{t('SL Lỗi *', 'Defective Qty *')}</label>
                  <NumberInput min={1} required value={newQc.defective_qty} onChange={v => setNewQc({ ...newQc, defective_qty: Math.max(1, v || 1) })} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg font-bold text-[#9A2B26]" />
                </div>
                <div>
                  <label className="font-semibold text-[#6e5543]">{t('SL Tồn kho (tính % lỗi)', 'Stock Qty (for defect %)')}</label>
                  <NumberInput min={0} value={newQc.stock_qty} onChange={v => setNewQc({ ...newQc, stock_qty: v })} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg" />
                </div>
                <div>
                  <label className="font-semibold text-[#6e5543]">{t('Dự kiến xuất trả xưởng', 'Est. Return Dispatch')}</label>
                  <input value={newQc.est_out} onChange={e => setNewQc({ ...newQc, est_out: e.target.value })} placeholder="dd/mm or TBU" className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg" />
                </div>
                <div>
                  <label className="font-semibold text-[#6e5543]">{t('Dự kiến xưởng trả về', 'Est. Factory Restock')}</label>
                  <input value={newQc.est_in} onChange={e => setNewQc({ ...newQc, est_in: e.target.value })} placeholder="dd/mm or TBU" className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg" />
                </div>
              </div>
            </div>
            <div className="px-5 py-3 bg-[#F8F4EC] border-t border-[#E6DDD1] flex justify-end gap-2">
              <button type="button" onClick={() => setShowNewQc(false)} className="px-4 py-2 rounded-lg border border-[#D6BCA5] text-xs cursor-pointer">{t('Hủy', 'Cancel')}</button>
              <button type="submit" className="px-5 py-2 rounded-lg bg-[#9A2B26] text-white text-xs font-semibold cursor-pointer">{t('Lưu lô QC', 'Save QC Lot')}</button>
            </div>
          </form>
        </div>
      )}

      {/* TAB: QC LOT INSPECTIONS (AQL & CAPA — benom hub 2.2) */}
      {subTab === 'qc_lot' && (
        <Suspense fallback={<div className="bg-white rounded-xl p-6 border border-[#E6DDD1] text-center text-xs text-[#6e5543]">{t('Đang tải báo cáo QC kiểm hàng lô (AQL)...', 'Loading QC Lot Inspections...')}</div>}>
          <QcLotInspectionsPanel user={user} onToast={onToast} onChanged={loadCounts} />
        </Suspense>
      )}

      {/* BM-03 & BM-04 Modals (lazy-loaded on-demand) */}
      <Suspense fallback={null}>
        {activeBm03 && (
          <Bm03Modal
            initial={activeBm03}
            readOnly={!canUpdateTicketOrLog}
            onClose={() => setActiveBm03(null)}
            onSaved={() => { onToast(t('Đã lưu Biên bản kiểm định & thu hồi BM-03!', 'Saved Technical Inspection Form BM-03!')); refreshTabs('bm03', 'warranty'); }}
            onPrint={doc => onPrint({ type: 'BM03', data: doc })}
          />
        )}
        {activeBm04 && (
          <Bm04Modal
            initial={activeBm04}
            readOnly={!canUpdateTicketOrLog}
            onClose={() => setActiveBm04(null)}
            onSaved={() => { onToast('Đã lưu Biên bản sự cố giao nhận BM-04 (hạn Claim 48h)!'); refreshTabs('bm04', 'warranty'); }}
            onPrint={doc => onPrint({ type: 'BM04', data: doc })}
          />
        )}
      </Suspense>
    </div>
  );
}
