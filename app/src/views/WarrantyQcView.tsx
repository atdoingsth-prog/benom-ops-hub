import React, { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertOctagon, BarChart3, ClipboardCheck, ClipboardList, Clock, DollarSign, Edit3,
  Factory, FileOutput, Package, PackagePlus, Plus, Printer, Search, ShieldCheck, Wrench, X
} from 'lucide-react';
import { apiGet, apiSend, AuthUser, canDo, fmtVnd, NavIntent, PrintDoc } from '../api';
import { useI18n } from '../i18n';
import { readSavedTab, writeSavedTab } from '../utils/tabPersistence';
import NumberInput from '../components/NumberInput';
import SubModuleLauncher, { SubModuleHeaderBar } from '../components/SubModuleLauncher';

const WarrantyTicketCreateModal = lazy(() => import('../components/WarrantyTicketCreateModal'));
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

type GroupTab = 'warranty' | 'qc_supplier' | 'support';
type WarrantyInnerTab = 'bm02' | 'bm03' | 'bm04';
type QcInnerTab = 'qc' | 'qc_lot';
type DataKey = 'warranty' | 'bm03' | 'bm04' | 'qc' | 'support';

function resolveGroupAndInner(raw?: string | null): { group: GroupTab; wInner?: WarrantyInnerTab; qInner?: QcInnerTab } | null {
  if (!raw) return null;
  if (raw === 'warranty' || raw === 'bm02') return { group: 'warranty', wInner: 'bm02' };
  if (raw === 'bm03') return { group: 'warranty', wInner: 'bm03' };
  if (raw === 'bm04') return { group: 'warranty', wInner: 'bm04' };
  if (raw === 'qc_supplier' || raw === 'qc') return { group: 'qc_supplier', qInner: 'qc' };
  if (raw === 'qc_lot') return { group: 'qc_supplier', qInner: 'qc_lot' };
  if (raw === 'support') return { group: 'support' };
  return null;
}

export default function WarrantyQcView({ user, onToast, onPrint, onNavigate, navIntent, onConsumeIntent }: Props) {
  const { lang, t, tr, pName } = useI18n();
  const canCreateOrEditQc = canDo(user, 'warranty', 'create');
  const canUpdateTicketOrLog = canDo(user, 'warranty', 'update');

  const canViewBm02 = canDo(user, 'warranty.warranty', 'view');
  const canViewBm03 = canDo(user, 'warranty.bm03', 'view');
  const canViewBm04 = canDo(user, 'warranty.bm04', 'view');
  const canViewQcReturn = canDo(user, 'warranty.qc', 'view');
  const canViewQcLot = canDo(user, 'warranty.qc_lot', 'view');
  const canViewSupport = canDo(user, 'warranty.support', 'view');

  const initialResolved = resolveGroupAndInner(navIntent?.subTab);

  const [groupTab, setGroupTabState] = useState<GroupTab | null>(() => {
    if (navIntent?.newForInvoice || navIntent?.openTicketNo) return 'warranty';
    if (navIntent?.openBm03No || navIntent?.openBm04No) return 'warranty';
    if (initialResolved) return initialResolved.group;
    const saved = readSavedTab<string>('warranty:subTab', ['warranty', 'qc_supplier', 'support', 'bm03', 'bm04', 'qc', 'qc_lot']);
    return resolveGroupAndInner(saved)?.group || null;
  });

  const [warrantyInner, setWarrantyInnerState] = useState<WarrantyInnerTab>(() => {
    if (navIntent?.openBm03No) return 'bm03';
    if (navIntent?.openBm04No) return 'bm04';
    if (initialResolved?.wInner) return initialResolved.wInner;
    return readSavedTab<WarrantyInnerTab>('warranty:wInner', ['bm02', 'bm03', 'bm04']) || (canViewBm02 ? 'bm02' : canViewBm03 ? 'bm03' : 'bm04');
  });

  const [qcInner, setQcInnerState] = useState<QcInnerTab>(() => {
    if (initialResolved?.qInner) return initialResolved.qInner;
    return readSavedTab<QcInnerTab>('warranty:qInner', ['qc', 'qc_lot']) || (canViewQcReturn ? 'qc' : 'qc_lot');
  });

  const setGroupTab = (v: GroupTab | null) => {
    setGroupTabState(v);
    writeSavedTab('warranty:subTab', v);
  };
  const setWarrantyInner = (v: WarrantyInnerTab) => {
    setWarrantyInnerState(v);
    writeSavedTab('warranty:wInner', v);
  };
  const setQcInner = (v: QcInnerTab) => {
    setQcInnerState(v);
    writeSavedTab('warranty:qInner', v);
  };

  const [tickets, setTickets] = useState<any[]>([]);
  const [bm03List, setBm03List] = useState<any[]>([]);
  const [bm04List, setBm04List] = useState<any[]>([]);
  const [qcList, setQcList] = useState<any[]>([]);
  const [logs, setLogs] = useState<any[]>([]);
  const [counts, setCounts] = useState({ warranty: 0, bm03: 0, bm04: 0, qc_units: 0, qc_lot: 0, open_capa: 0, support_hours: 0 });
  const loadedKeys = useRef<Set<DataKey>>(new Set());

  // BM-02 filters
  const [ticketStatusFilter, setTicketStatusFilter] = useState<string>('');
  const [ticketCatFilter, setTicketCatFilter] = useState<string>('');
  const [ticketSearch, setTicketSearch] = useState<string>('');

  // Active modals & highlight
  const [activeBm03, setActiveBm03] = useState<any>(null);
  const [activeBm04, setActiveBm04] = useState<any>(null);
  const [highlightTicketNo, setHighlightTicketNo] = useState<string>('');
  const [editingTicket, setEditingTicket] = useState<any>(null);
  const [savingEditTicket, setSavingEditTicket] = useState(false);

  // Create BM-02 Modal (2-step progressive)
  const [showNewTicket, setShowNewTicket] = useState(false);
  const [newTicketInvoiceNo, setNewTicketInvoiceNo] = useState<string>('');
  const [newTicketManualData, setNewTicketManualData] = useState<any>(null);

  // Create QC Factory Return Modal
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

  // Quick Lookup
  const [lookupQ, setLookupQ] = useState('');
  const [lookupRes, setLookupRes] = useState<any[]>([]);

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

  const loadDataKey = async (key: DataKey, force = false) => {
    if (!force && loadedKeys.current.has(key)) return;
    try {
      if (key === 'warranty') setTickets(await apiGet('/api/warranty'));
      else if (key === 'bm03') setBm03List(await apiGet('/api/bm03'));
      else if (key === 'bm04') setBm04List(await apiGet('/api/bm04'));
      else if (key === 'qc') setQcList(await apiGet('/api/qc-returns'));
      else if (key === 'support') setLogs(await apiGet('/api/support-logs'));
      loadedKeys.current.add(key);
    } catch (e: any) {
      onToast(e.message, 'err');
    }
  };

  const refreshData = async (...keys: DataKey[]) => {
    await Promise.all([loadCounts(), ...keys.map(k => loadDataKey(k, true))]);
  };

  useEffect(() => { loadCounts(); }, []);

  useEffect(() => {
    if (!groupTab) return;
    if (groupTab === 'warranty') {
      if (warrantyInner === 'bm02') loadDataKey('warranty');
      else if (warrantyInner === 'bm03') loadDataKey('bm03');
      else if (warrantyInner === 'bm04') loadDataKey('bm04');
    } else if (groupTab === 'qc_supplier') {
      if (qcInner === 'qc') loadDataKey('qc');
    } else if (groupTab === 'support') {
      loadDataKey('support');
    }
  }, [groupTab, warrantyInner, qcInner]);

  // Cross-module deep-link consumer (newForInvoice / openTicketNo / openBm03No / openBm04No / subTab)
  useEffect(() => {
    if (!navIntent?.nonce) return;
    const intent = navIntent;
    onConsumeIntent?.();

    const mapped = resolveGroupAndInner(intent.subTab);
    if (mapped) {
      setGroupTab(mapped.group);
      if (mapped.wInner) setWarrantyInner(mapped.wInner);
      if (mapped.qInner) setQcInner(mapped.qInner);
    }

    (async () => {
      try {
        if (intent.newForInvoice) {
          setGroupTab('warranty');
          setWarrantyInner('bm02');
          await loadDataKey('warranty', true);
          setNewTicketManualData(null);
          setNewTicketInvoiceNo(intent.newForInvoice);
          setShowNewTicket(true);
        } else if (intent.openTicketNo) {
          setGroupTab('warranty');
          setWarrantyInner('bm02');
          setTicketStatusFilter('');
          setTicketCatFilter('');
          setTicketSearch('');
          await loadDataKey('warranty', true);
          setHighlightTicketNo(intent.openTicketNo);
        } else if (intent.openBm03No) {
          setGroupTab('warranty');
          setWarrantyInner('bm03');
          const rows = await apiGet('/api/bm03');
          setBm03List(rows);
          loadedKeys.current.add('bm03');
          const found = rows.find((x: any) => x.doc_no === intent.openBm03No);
          if (found) setActiveBm03(found);
        } else if (intent.openBm04No) {
          setGroupTab('warranty');
          setWarrantyInner('bm04');
          const rows = await apiGet('/api/bm04');
          setBm04List(rows);
          loadedKeys.current.add('bm04');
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

  const openNewTicketFromLookup = (r: any) => {
    if (r.invoice_no) {
      setNewTicketManualData(null);
      setNewTicketInvoiceNo(r.invoice_no);
      setShowNewTicket(true);
    } else {
      setNewTicketInvoiceNo('');
      setNewTicketManualData({
        invoice_no: r.invoice_no || '',
        customer_name: r.customer_name || '',
        customer_phone: r.customer_phone || '',
        address: r.address || '',
        barcode: r.barcode || '',
        product_name: r.product_name || '',
        is_in_warranty: r.warranty_status === 'Còn bảo hành',
      });
      setShowNewTicket(true);
    }
  };

  const updateTicketStatus = async (item: any, status: string) => {
    try {
      await apiSend(`/api/warranty/${item.id}`, 'PUT', { ...item, status });
      onToast(t(`Cập nhật ${item.ticket_no} → ${status}`, `Updated ${item.ticket_no} → ${status}`));
      refreshData('warranty');
    } catch (err: any) {
      onToast(err.message, 'err');
    }
  };

  const saveEditingTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTicket) return;
    setSavingEditTicket(true);
    try {
      await apiSend(`/api/warranty/${editingTicket.id}`, 'PUT', {
        ...editingTicket,
        is_in_warranty: editingTicket.is_in_warranty ? 1 : 0,
        fee_service: Number(editingTicket.fee_service || 0),
        fee_parts: Number(editingTicket.fee_parts || 0),
        fee_ship: Number(editingTicket.fee_ship || 0),
      });
      onToast(t(`Đã cập nhật chi phí & xử lý cho ${editingTicket.ticket_no}!`, `Updated cost & resolution for ${editingTicket.ticket_no}!`));
      setEditingTicket(null);
      refreshData('warranty');
    } catch (err: any) {
      onToast(err.message, 'err');
    } finally {
      setSavingEditTicket(false);
    }
  };

  const escalateTicketToQcReturn = (item: any) => {
    setNewQc({
      supplier_name: item.supplier_name || '',
      barcode: item.barcode || '',
      product_name: item.product_name || '',
      defect_category: WOOD_DEFECT_CATEGORIES[2],
      issue: `[Từ ${item.ticket_no}${item.invoice_no ? ` • HĐ ${item.invoice_no}` : ''}] ${item.issue_desc || ''}`,
      defective_qty: 1,
      sold_qty: 0,
      stock_qty: 0,
      action: 'Back to factory',
      est_out: 'TBU',
      est_in: 'TBU',
    });
    setQcSkuQuery(item.product_name || '');
    setShowNewQc(true);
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
      refreshData('qc');
    } catch (err: any) {
      onToast(err.message, 'err');
    }
  };

  const updateQcStatus = async (q: any, status: string) => {
    try {
      await apiSend(`/api/qc-returns/${q.id}`, 'PUT', { ...q, status });
      onToast(t(`Đã cập nhật QC ${q.product_name} → ${status}`, `Updated QC ${q.product_name} → ${status}`));
      refreshData('qc');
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
      refreshData('qc');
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
        loadedKeys.current.add('bm03');
        found = rows.find((x: any) => x.doc_no === docNo);
      } catch { /* ignore */ }
    }
    if (found) setActiveBm03(found);
    else { setGroupTab('warranty'); setWarrantyInner('bm03'); }
  };

  const openBm04ByNo = async (docNo: string) => {
    let found = bm04List.find(x => x.doc_no === docNo);
    if (!found) {
      try {
        const rows = await apiGet('/api/bm04');
        setBm04List(rows);
        loadedKeys.current.add('bm04');
        found = rows.find((x: any) => x.doc_no === docNo);
      } catch { /* ignore */ }
    }
    if (found) setActiveBm04(found);
    else { setGroupTab('warranty'); setWarrantyInner('bm04'); }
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
      onToast(t('Đã ghi nhận giờ Support chéo phòng ban!', 'Logged cross-department support hours!'));
      setNewLog({ ...newLog, notes: '' });
      refreshData('support');
    } catch (err: any) {
      onToast(err.message, 'err');
    }
  };

  // 4-Way Warranty Analytics (BM-02: Count/SLA, Status, Cost, Product Group)
  const warrantyAnalytics = useMemo(() => {
    const nowStr = new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 16).replace('T', ' ');
    const statusMap: Record<string, number> = { New: 0, Assessing: 0, 'In Progress': 0, Resolved: 0, Closed: 0 };
    const catMap = new Map<string, { category: string; count: number; cost: number }>();
    let openCount = 0;
    let overdueCount = 0;
    let resolvedCount = 0;
    let totalCost = 0;
    let inWarrantyCost = 0;
    let outWarrantyCost = 0;

    for (const tk of tickets) {
      const st = String(tk.status || 'New');
      statusMap[st] = (statusMap[st] || 0) + 1;
      const isDone = st === 'Resolved' || st === 'Closed';
      if (isDone) resolvedCount += 1;
      else {
        openCount += 1;
        if (tk.sla_resolve_at && String(tk.sla_resolve_at) < nowStr) overdueCount += 1;
      }

      const cost = Number(tk.fee_service || 0) + Number(tk.fee_parts || 0) + Number(tk.fee_ship || 0);
      totalCost += cost;
      if (tk.is_in_warranty) inWarrantyCost += cost;
      else outWarrantyCost += cost;

      const cat = String(tk.product_category || tk.product_family || t('Chưa phân loại', 'Uncategorized')).trim();
      const cur = catMap.get(cat) || { category: cat, count: 0, cost: 0 };
      cur.count += 1;
      cur.cost += cost;
      catMap.set(cat, cur);
    }

    const byCategory = Array.from(catMap.values()).sort((a, b) => b.count - a.count || b.cost - a.cost);
    return { total: tickets.length, openCount, overdueCount, resolvedCount, statusMap, totalCost, inWarrantyCost, outWarrantyCost, byCategory };
  }, [tickets, lang]);

  const filteredTickets = useMemo(() => {
    const q = ticketSearch.trim().toLowerCase();
    return tickets.filter(tk => {
      if (ticketStatusFilter && tk.status !== ticketStatusFilter) return false;
      if (ticketCatFilter) {
        const cat = String(tk.product_category || tk.product_family || t('Chưa phân loại', 'Uncategorized')).trim();
        if (cat !== ticketCatFilter) return false;
      }
      if (q) {
        const hay = `${tk.ticket_no || ''} ${tk.invoice_no || ''} ${tk.customer_name || ''} ${tk.customer_phone || ''} ${tk.product_name || ''} ${tk.barcode || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [tickets, ticketStatusFilter, ticketCatFilter, ticketSearch, lang]);

  const totalDefective = loadedKeys.current.has('qc')
    ? qcList.filter(x => x.status !== 'Closed').reduce((s, x) => s + (x.defective_qty || 0), 0)
    : counts.qc_units;
  const totalSupportHours = loadedKeys.current.has('support')
    ? logs.reduce((s, x) => s + Number(x.hours || 0), 0)
    : counts.support_hours;

  // QC Factory Analytics by Supplier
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

  const bm02Total = loadedKeys.current.has('warranty') ? tickets.length : counts.warranty;
  const bm03Total = loadedKeys.current.has('bm03') ? bm03List.length : counts.bm03;
  const bm04Total = loadedKeys.current.has('bm04') ? bm04List.length : counts.bm04;

  // 3 Clean SOD-Aligned Top-Level Tiles
  const groupTiles = [
    ...(canViewBm02 || canViewBm03 || canViewBm04 ? [{
      id: 'warranty',
      labelVi: 'Bảo hành (BM-02 / BM-03 / BM-04)',
      labelEn: 'Warranty (BM-02 / BM-03 / BM-04)',
      descVi: 'Sales & Operations: Tiếp nhận bảo hành theo hóa đơn, Kiểm định thu hồi Cấp 3 & Claim sự cố 3PL',
      descEn: 'Sales & Operations: Invoice warranty intake, Tier-3 inspection returns & 48h 3PL claims',
      badge: `${bm02Total + bm03Total + bm04Total} ${t('hồ sơ', 'cases')}`,
      icon: ShieldCheck,
      gradient: 'bg-gradient-to-br from-[#2F6B4A] to-[#1C422D]',
    }] : []),
    ...(canViewQcReturn || canViewQcLot ? [{
      id: 'qc_supplier',
      labelVi: 'QC Nhà cung cấp (Trả xưởng & Kiểm hàng Lô)',
      labelEn: 'Supplier QC (Factory Returns & AQL Lots)',
      descVi: 'Product Team: Theo dõi lỗi sản xuất trả xưởng NCC & Kiểm định mẫu/Inline/Final AQL & CAPA',
      descEn: 'Product Team: Factory defect returns & Sample/Inline/Final AQL inspections with CAPA',
      badge: counts.open_capa > 0 ? `${totalDefective} ${t('sp', 'pcs')} • ${counts.open_capa} CAPA` : `${totalDefective} ${t('sp', 'pcs')} • ${counts.qc_lot} AQL`,
      icon: Factory,
      gradient: 'bg-gradient-to-br from-[#C97B35] to-[#8F4F1B]',
    }] : []),
    ...(canViewSupport ? [{
      id: 'support',
      labelVi: 'Giờ Support chéo',
      labelEn: 'Cross-Team Support',
      descVi: 'Ghi nhận giờ KTV/Ops hỗ trợ xưởng, trưng bày Store 3001 / Pop-up 1001 & phòng ban khác',
      descEn: 'Log cross-department support hours & field QC tasks',
      badge: `${totalSupportHours}h`,
      icon: Clock,
      gradient: 'bg-gradient-to-br from-[#5B4636] to-[#3B281A]',
    }] : []),
  ];

  if (!groupTab) {
    return (
      <SubModuleLauncher
        title={t('Bảo hành & QC Hậu mãi', 'Warranty & After-Sales QC')}
        subtitle={t(
          'Tách rõ luồng Bảo hành khách hàng (Sales & Operations) và QC Nhà cung cấp (Product Team).',
          'Structured into Customer Warranty (Sales & Operations), Supplier QC (Product Team), and Cross-Team Support.'
        )}
        tiles={groupTiles}
        onSelect={(id) => setGroupTab(id as GroupTab)}
      />
    );
  }

  return (
    <div className="space-y-4">
      <SubModuleHeaderBar
        moduleLabel={t('Bảo hành & QC', 'Warranty & QC')}
        currentLabel={groupTiles.find(x => x.id === groupTab)?.[lang === 'en' ? 'labelEn' : 'labelVi'] || groupTab}
        onBack={() => setGroupTab(null)}
        siblings={groupTiles.map(x => ({ id: x.id, label: lang === 'en' ? x.labelEn : x.labelVi }))}
        activeId={groupTab}
        onSelectSibling={(id) => setGroupTab(id as GroupTab)}
      />

      {/* =====================================================================
          TAB 1: BẢO HÀNH (WARRANTY — BM-02 / BM-03 / BM-04) — Sales & Operations
          ===================================================================== */}
      {groupTab === 'warranty' && (
        <div className="space-y-4">
          {/* Inner Sub-Pills: BM-02 | BM-03 | BM-04 */}
          <div className="bg-white rounded-xl border border-[#E6DDD1] p-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {canViewBm02 && (
                <button
                  type="button"
                  onClick={() => setWarrantyInner('bm02')}
                  className={`px-3.5 py-2 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                    warrantyInner === 'bm02' ? 'bg-[#234E36] text-white' : 'bg-[#FAF7F2] text-[#3B281A] hover:bg-[#EFE7DC]'
                  }`}
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  {t('Tiếp nhận Bảo hành (BM-02)', 'Warranty Intake (BM-02)')}
                  <span className={`px-1.5 py-0.2 rounded-full text-[10px] ${warrantyInner === 'bm02' ? 'bg-white/20 text-white' : 'bg-white border border-[#D6BCA5] text-[#3B281A]'}`}>
                    {bm02Total}
                  </span>
                </button>
              )}
              {canViewBm03 && (
                <button
                  type="button"
                  onClick={() => setWarrantyInner('bm03')}
                  className={`px-3.5 py-2 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                    warrantyInner === 'bm03' ? 'bg-[#224B85] text-white' : 'bg-[#FAF7F2] text-[#3B281A] hover:bg-[#EFE7DC]'
                  }`}
                >
                  <ClipboardList className="w-3.5 h-3.5" />
                  {t('Kiểm định & Thu hồi (BM-03)', 'Inspection & Return (BM-03)')}
                  <span className={`px-1.5 py-0.2 rounded-full text-[10px] ${warrantyInner === 'bm03' ? 'bg-white/20 text-white' : 'bg-white border border-[#D6BCA5] text-[#3B281A]'}`}>
                    {bm03Total}
                  </span>
                </button>
              )}
              {canViewBm04 && (
                <button
                  type="button"
                  onClick={() => setWarrantyInner('bm04')}
                  className={`px-3.5 py-2 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                    warrantyInner === 'bm04' ? 'bg-[#9A2B26] text-white' : 'bg-[#FAF7F2] text-[#3B281A] hover:bg-[#EFE7DC]'
                  }`}
                >
                  <AlertOctagon className="w-3.5 h-3.5" />
                  {t('Sự cố Giao nhận & 3PL (BM-04)', 'Delivery Incident & 3PL (BM-04)')}
                  <span className={`px-1.5 py-0.2 rounded-full text-[10px] ${warrantyInner === 'bm04' ? 'bg-white/20 text-white' : 'bg-white border border-[#D6BCA5] text-[#3B281A]'}`}>
                    {bm04Total}
                  </span>
                </button>
              )}
            </div>

            {warrantyInner === 'bm02' && canCreateOrEditQc && (
              <button
                type="button"
                onClick={() => { setNewTicketInvoiceNo(''); setNewTicketManualData(null); setShowNewTicket(true); }}
                className="px-3.5 py-2 rounded-lg bg-[#3B281A] hover:bg-[#563C28] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" /> {t('Tạo Ticket BM-02', 'New BM-02 Ticket')}
              </button>
            )}
          </div>

          {/* INNER TAB 1A: BM-02 WARRANTY TICKETS + 4-WAY ANALYTICS */}
          {warrantyInner === 'bm02' && (
            <div className="space-y-4">
              {/* 4-Way Warranty Analytics Strip */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {/* 1. Count & SLA */}
                <div className="bg-white rounded-xl p-3.5 border border-[#E6DDD1] space-y-1.5">
                  <div className="text-[11px] font-bold text-[#6e5543] flex items-center gap-1.5">
                    <BarChart3 className="w-3.5 h-3.5 text-[#234E36]" /> {t('Số lượng & SLA Bảo hành', 'Ticket Volume & SLA')}
                  </div>
                  <div className="flex items-baseline gap-2">
                    <span className="text-2xl font-extrabold text-[#3B281A]">{warrantyAnalytics.total}</span>
                    <span className="text-xs text-[#6e5543]">{t('tổng phiếu', 'total')}</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5 text-[10px] font-bold">
                    <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-900 border border-amber-200">
                      {t('Đang mở:', 'Open:')} {warrantyAnalytics.openCount}
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-[#234E36] border border-emerald-200">
                      {t('Hoàn tất:', 'Done:')} {warrantyAnalytics.resolvedCount}
                    </span>
                    {warrantyAnalytics.overdueCount > 0 && (
                      <span className="px-2 py-0.5 rounded-full bg-red-50 text-[#9A2B26] border border-red-200">
                        ⚠ {t('Quá SLA:', 'Overdue:')} {warrantyAnalytics.overdueCount}
                      </span>
                    )}
                  </div>
                </div>

                {/* 2. Status Breakdown (Clickable Filters) */}
                <div className="bg-white rounded-xl p-3.5 border border-[#E6DDD1] space-y-1.5">
                  <div className="text-[11px] font-bold text-[#6e5543] flex items-center justify-between">
                    <span className="flex items-center gap-1.5"><Clock className="w-3.5 h-3.5 text-[#224B85]" /> {t('Theo Trạng thái', 'By Status')}</span>
                    {ticketStatusFilter && (
                      <button type="button" onClick={() => setTicketStatusFilter('')} className="text-[10px] text-[#9A2B26] hover:underline cursor-pointer">
                        {t('Bỏ lọc', 'Clear')}
                      </button>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-1 pt-0.5">
                    {([
                      ['New', t('Mới', 'New')],
                      ['Assessing', t('Chẩn đoán', 'Assessing')],
                      ['In Progress', t('Đang xử lý', 'In Progress')],
                      ['Resolved', t('Đã xong', 'Resolved')],
                      ['Closed', t('Đóng', 'Closed')],
                    ] as const).map(([key, label]) => {
                      const active = ticketStatusFilter === key;
                      const cnt = warrantyAnalytics.statusMap[key] || 0;
                      return (
                        <button
                          type="button"
                          key={key}
                          onClick={() => setTicketStatusFilter(active ? '' : key)}
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold border cursor-pointer transition-colors ${
                            active
                              ? 'bg-[#3B281A] text-white border-[#3B281A]'
                              : 'bg-[#FAF7F2] text-[#3B281A] border-[#E6DDD1] hover:bg-[#EFE7DC]'
                          }`}
                        >
                          {label}: {cnt}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* 3. Warranty Cost */}
                <div className="bg-white rounded-xl p-3.5 border border-[#E6DDD1] space-y-1.5">
                  <div className="text-[11px] font-bold text-[#6e5543] flex items-center gap-1.5">
                    <DollarSign className="w-3.5 h-3.5 text-[#C97B35]" /> {t('Chi phí Bảo hành phát sinh', 'Warranty Cost Breakdown')}
                  </div>
                  <div className="text-xl font-extrabold font-mono text-[#3B281A]">
                    {fmtVnd(warrantyAnalytics.totalCost)}
                  </div>
                  <div className="text-[10px] text-[#6e5543] flex flex-wrap gap-x-3 gap-y-0.5">
                    <span>{t('Trong BH (benom):', 'In-Warranty:')} <strong className="text-[#9A2B26] font-mono">{fmtVnd(warrantyAnalytics.inWarrantyCost)}</strong></span>
                    <span>{t('Ngoài BH (KH):', 'Out-Warranty:')} <strong className="text-[#234E36] font-mono">{fmtVnd(warrantyAnalytics.outWarrantyCost)}</strong></span>
                  </div>
                </div>

                {/* 4. Product Group Breakdown (Clickable Filters) */}
                <div className="bg-white rounded-xl p-3.5 border border-[#E6DDD1] space-y-1.5">
                  <div className="text-[11px] font-bold text-[#6e5543] flex items-center justify-between">
                    <span className="flex items-center gap-1.5"><Package className="w-3.5 h-3.5 text-[#5D3573]" /> {t('Theo Nhóm sản phẩm', 'By Product Group')}</span>
                    {ticketCatFilter && (
                      <button type="button" onClick={() => setTicketCatFilter('')} className="text-[10px] text-[#9A2B26] hover:underline cursor-pointer">
                        {t('Bỏ lọc', 'Clear')}
                      </button>
                    )}
                  </div>
                  {warrantyAnalytics.byCategory.length === 0 ? (
                    <div className="text-[11px] text-[#6e5543]">{t('Chưa có dữ liệu', 'No data yet')}</div>
                  ) : (
                    <div className="flex flex-wrap gap-1 pt-0.5 max-h-16 overflow-y-auto">
                      {warrantyAnalytics.byCategory.slice(0, 6).map(cat => {
                        const active = ticketCatFilter === cat.category;
                        return (
                          <button
                            type="button"
                            key={cat.category}
                            onClick={() => setTicketCatFilter(active ? '' : cat.category)}
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold border cursor-pointer transition-colors ${
                              active
                                ? 'bg-[#5D3573] text-white border-[#5D3573]'
                                : 'bg-[#FAF7F2] text-[#3B281A] border-[#E6DDD1] hover:bg-[#EFE7DC]'
                            }`}
                            title={cat.cost > 0 ? `${cat.category}: ${cat.count} phiếu • ${fmtVnd(cat.cost)}` : `${cat.category}: ${cat.count} phiếu`}
                          >
                            {cat.category} ({cat.count})
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              {/* Instant Warranty Lookup Box */}
              <div className="bg-white rounded-xl p-4 border border-[#E6DDD1] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-bold text-sm text-[#3B281A] flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4 text-[#234E36]" /> {t('Tra Cứu Bảo Hành Tức Thì (SĐT / Mã Hóa Đơn / Tên Khách)', 'Instant Warranty Lookup (Phone / Invoice / Customer)')}
                  </div>
                  <div className="relative w-full sm:w-64">
                    <Search className="w-3.5 h-3.5 text-[#6e5543] absolute left-2.5 top-2" />
                    <input
                      value={ticketSearch}
                      onChange={e => setTicketSearch(e.target.value)}
                      placeholder={t('Lọc danh sách phiếu bên dưới...', 'Filter tickets below...')}
                      className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-[#E6DDD1] bg-[#FAF7F2] text-xs"
                    />
                  </div>
                </div>
                <form onSubmit={doLookup} className="flex gap-2">
                  <div className="relative flex-1">
                    <Search className="w-4 h-4 text-[#6e5543] absolute left-3 top-2.5" />
                    <input
                      value={lookupQ}
                      onChange={e => setLookupQ(e.target.value)}
                      placeholder={t('Nhập SĐT khách hàng (VD: 09...) hoặc mã hóa đơn POS để kiểm tra hạn bảo hành...', 'Enter customer phone or POS invoice no. to check warranty status...')}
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
                                title={t('Mở đơn hàng bên Shipments', 'Open order in Shipments')}
                              >
                                {t('HĐ', 'Inv')} {r.invoice_no}
                              </button>
                            ) : t('HĐ —', 'Inv —')} • {t('Ngày giao:', 'Delivered:')} {r.handover_date || '—'} • {t('Chính sách:', 'Policy:')} {r.warranty_policy}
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
                              type="button"
                              onClick={() => openNewTicketFromLookup(r)}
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
              {filteredTickets.length === 0 ? (
                <div className="bg-white rounded-xl p-10 text-center text-xs text-[#6e5543] border border-[#E6DDD1]">
                  {t('Không có phiếu bảo hành nào khớp bộ lọc hiện tại.', 'No warranty tickets match the current filters.')}
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {filteredTickets.map(item => {
                    const ticketCost = Number(item.fee_service || 0) + Number(item.fee_parts || 0) + Number(item.fee_ship || 0);
                    return (
                      <div key={item.id} className={`bg-white rounded-xl p-4 border space-y-2.5 ${highlightTicketNo === item.ticket_no ? 'border-[#9A2B26] ring-2 ring-[#9A2B26]/30' : 'border-[#E6DDD1]'}`}>
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="px-2 py-0.5 rounded bg-[#3B281A] text-white text-[10px] font-bold">{item.ticket_no}</span>
                            <span className="px-2 py-0.5 rounded bg-[#F8F4EC] border border-[#D6BCA5] text-[10px] font-bold text-[#3B281A]">{t('Cấp', 'Tier')} {item.service_level}</span>
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${item.is_in_warranty ? 'bg-emerald-50 text-[#234E36]' : 'bg-amber-50 text-amber-800'}`}>
                              {item.is_in_warranty ? t('Trong BH', 'In Warranty') : t('Ngoài BH', 'Out of Warranty')}
                            </span>
                            {(item.product_category || item.product_family) && (
                              <span className="px-1.5 py-0.5 rounded bg-[#F1EAF5] text-[#5D3573] text-[10px] font-semibold">
                                {item.product_category || item.product_family}
                              </span>
                            )}
                            {ticketCost > 0 && (
                              <span className="px-1.5 py-0.5 rounded bg-blue-50 text-[#224B85] font-mono text-[10px] font-bold">
                                {fmtVnd(ticketCost)}
                              </span>
                            )}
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
                              title={t('Mở đơn hàng bên Shipments', 'Open order in Shipments')}
                            >
                              {t('HĐ', 'Inv')} {item.invoice_no}
                            </button>
                          ) : t('HĐ —', 'Inv —')}
                        </div>
                        <div className="text-xs bg-[#FAF7F2] p-2.5 rounded-lg border border-[#EFE7DC] space-y-1">
                          <div>{item.issue_desc}</div>
                          {item.resolution_note && (
                            <div className="text-[11px] text-[#234E36] border-t border-[#EFE7DC] pt-1">
                              <strong>{t('Kết quả xử lý:', 'Resolution:')}</strong> {item.resolution_note}
                            </div>
                          )}
                        </div>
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
                            {canUpdateTicketOrLog && (
                              <button
                                type="button"
                                onClick={() => setEditingTicket({ ...item, is_in_warranty: Boolean(item.is_in_warranty) })}
                                className="px-2 py-1 rounded bg-white border border-[#D6BCA5] text-[#3B281A] hover:bg-[#F8F4EC] text-[10px] font-semibold cursor-pointer inline-flex items-center gap-1"
                                title={t('Cập nhật chi phí & kết quả xử lý', 'Update cost & resolution')}
                              >
                                <Edit3 className="w-3 h-3" /> {t('Chi phí / Xử lý', 'Cost / Notes')}
                              </button>
                            )}
                            {item.bm03_no ? (
                              <button
                                type="button"
                                onClick={() => openBm03ByNo(item.bm03_no)}
                                className="px-2 py-1 rounded bg-emerald-50 border border-[#234E36] text-[#234E36] text-[10px] font-bold cursor-pointer hover:bg-emerald-100"
                              >
                                ✓ {item.bm03_no}
                              </button>
                            ) : canUpdateTicketOrLog ? (
                              <button
                                type="button"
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
                                type="button"
                                onClick={() => openBm04ByNo(item.bm04_no)}
                                className="px-2 py-1 rounded bg-red-50 border border-[#9A2B26] text-[#9A2B26] text-[10px] font-bold cursor-pointer hover:bg-red-100"
                              >
                                ✓ {item.bm04_no}
                              </button>
                            ) : canUpdateTicketOrLog ? (
                              <button
                                type="button"
                                onClick={() => setActiveBm04({
                                  ticket_id: item.id, ticket_no: item.ticket_no, invoice_no: item.invoice_no,
                                  barcode: item.barcode, product_name: item.product_name, issue_desc: item.issue_desc,
                                })}
                                className="px-2 py-1 rounded bg-red-50 border border-red-200 text-[#9A2B26] hover:bg-red-100 text-[10px] font-semibold cursor-pointer"
                              >
                                + BM-04
                              </button>
                            ) : null}

                            {canCreateOrEditQc && (
                              <button
                                type="button"
                                onClick={() => escalateTicketToQcReturn(item)}
                                className="px-2 py-1 rounded bg-amber-50 border border-amber-300 text-amber-900 hover:bg-amber-100 text-[10px] font-semibold cursor-pointer"
                                title={t('Chuyển sang QC Trả xưởng NCC để tính vào đánh giá NCC', 'Escalate to Factory QC Return (feeds Supplier Evaluation)')}
                              >
                                → {t('QC Xưởng', 'Factory QC')}
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() => onPrint({ type: 'WARRANTY', data: item })}
                              className="px-2 py-1 rounded border border-[#D6BCA5] text-[#3B281A] font-semibold hover:bg-[#F8F4EC] cursor-pointer flex items-center gap-1"
                            >
                              <Printer className="w-3 h-3" /> {t('In BM-02', 'Print BM-02')}
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* INNER TAB 1B: BM-03 KIỂM ĐỊNH & THU HỒI */}
          {warrantyInner === 'bm03' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between bg-white p-4 rounded-xl border border-[#E6DDD1]">
                <div>
                  <div className="font-bold text-sm text-[#3B281A] flex items-center gap-1.5">
                    <ClipboardList className="w-4 h-4 text-[#224B85]" /> {t('Biên Bản Kiểm Định Kỹ Thuật & Thu Hồi Sản Phẩm (BM-03)', 'Technical Inspection & Product Return (BM-03)')}
                  </div>
                  <div className="text-[11px] text-[#6e5543]">{t('Áp dụng đổi mới 1-1 / thu hồi Cấp độ 3 về DC 9005 (Claim NCC hoặc gia công B-grade & Inventory Adjustment).', 'For 1-for-1 exchanges / Tier-3 returns to DC 9005 (Vendor claim or B-grade rework & Cloud Adjustment).')}</div>
                </div>
                {canUpdateTicketOrLog && (
                  <button
                    type="button"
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
                                title={t('Mở đơn hàng bên Shipments', 'Open order in Shipments')}
                              >
                                {t('HĐ', 'Inv')} {item.invoice_no}
                              </button>
                            </>
                          ) : null}
                        </div>
                        <div className="text-[11px]"><strong>{t('Nguyên nhân:', 'Root cause:')}</strong> {item.root_cause}</div>
                        <div className="text-[11px] text-[#224B85]"><strong>{t('Xử lý:', 'Action:')}</strong> {item.customer_resolution} • {item.warehouse_disposition}</div>
                        {item.inv_adj_code && <div className="text-[10px] font-mono text-[#234E36]">Cloud Adj: {item.inv_adj_code}</div>}
                      </div>
                      <div className="flex items-center gap-2 pt-2 border-t border-[#EFE7DC]">
                        <button type="button" onClick={() => setActiveBm03(item)} className="flex-1 py-1.5 rounded-lg bg-[#3B281A] text-white text-xs font-semibold cursor-pointer">
                          {canUpdateTicketOrLog ? t('Mở / Cập nhật', 'Open / Edit') : t('Xem chi tiết', 'View Details')}
                        </button>
                        <button type="button" onClick={() => printBm03(item)} className="px-3 py-1.5 rounded-lg border border-[#D6BCA5] text-xs font-semibold cursor-pointer" title={t('In A4 PDF', 'Print A4 PDF')}>
                          <Printer className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* INNER TAB 1C: BM-04 SỰ CỐ GIAO NHẬN & CLAIM 3PL */}
          {warrantyInner === 'bm04' && (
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
                    type="button"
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
                              title={t('Mở đơn hàng bên Shipments', 'Open order in Shipments')}
                            >
                              {t('HĐ', 'Inv')} {item.invoice_no}
                            </button>
                          ) : t('HĐ —', 'Inv —')}
                        </div>
                        <div className="text-[#6e5543]">{t('Tài xế:', 'Driver:')} {item.driver_name || '—'} • {t('Xe:', 'Plate:')} {item.vehicle_plate || '—'}</div>
                        <div className="text-[11px] font-bold text-[#9A2B26]">{t('Giá trị Claim:', 'Claim Amount:')} {fmtVnd(item.claim_amount)}</div>
                        <div className="text-[10px] text-[#6e5543] flex items-center gap-1">
                          <Clock className="w-3 h-3 text-[#9A2B26]" /> {t('Hạn đền bù 48h:', '48h Deadline:')} <strong>{item.claim_deadline_at || '—'}</strong>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 pt-2 border-t border-[#EFE7DC]">
                        <button type="button" onClick={() => setActiveBm04(item)} className="flex-1 py-1.5 rounded-lg bg-[#9A2B26] text-white text-xs font-semibold cursor-pointer">
                          {canUpdateTicketOrLog ? t('Mở / Cập nhật Claim', 'Open / Update Claim') : t('Xem chi tiết', 'View Details')}
                        </button>
                        <button type="button" onClick={() => printBm04(item)} className="px-3 py-1.5 rounded-lg border border-[#D6BCA5] text-xs font-semibold cursor-pointer" title={t('In A4 PDF', 'Print A4 PDF')}>
                          <Printer className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* =====================================================================
          TAB 2: QC NHÀ CUNG CẤP (TRẢ XƯỞNG & KIỂM HÀNG LÔ AQL) — Product Team
          ===================================================================== */}
      {groupTab === 'qc_supplier' && (
        <div className="space-y-4">
          {/* Inner Sub-Pills: QC Trả xưởng NCC | QC Kiểm hàng Lô (AQL & CAPA) */}
          <div className="bg-white rounded-xl border border-[#E6DDD1] p-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {canViewQcReturn && (
                <button
                  type="button"
                  onClick={() => setQcInner('qc')}
                  className={`px-3.5 py-2 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                    qcInner === 'qc' ? 'bg-[#9A2B26] text-white' : 'bg-[#FAF7F2] text-[#3B281A] hover:bg-[#EFE7DC]'
                  }`}
                >
                  <Factory className="w-3.5 h-3.5" />
                  {t('QC Trả xưởng NCC', 'Factory QC Returns')}
                  <span className={`px-1.5 py-0.2 rounded-full text-[10px] ${qcInner === 'qc' ? 'bg-white/20 text-white' : 'bg-white border border-[#D6BCA5] text-[#3B281A]'}`}>
                    {totalDefective} {t('sp', 'pcs')}
                  </span>
                </button>
              )}
              {canViewQcLot && (
                <button
                  type="button"
                  onClick={() => setQcInner('qc_lot')}
                  className={`px-3.5 py-2 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                    qcInner === 'qc_lot' ? 'bg-[#234E36] text-white' : 'bg-[#FAF7F2] text-[#3B281A] hover:bg-[#EFE7DC]'
                  }`}
                >
                  <ClipboardCheck className="w-3.5 h-3.5" />
                  {t('QC Kiểm hàng Lô (AQL & CAPA)', 'QC Lot Inspection (AQL & CAPA)')}
                  <span className={`px-1.5 py-0.2 rounded-full text-[10px] ${qcInner === 'qc_lot' ? 'bg-white/20 text-white' : 'bg-white border border-[#D6BCA5] text-[#3B281A]'}`}>
                    {counts.open_capa > 0 ? `${counts.qc_lot} • ${counts.open_capa} CAPA` : counts.qc_lot}
                  </span>
                </button>
              )}
            </div>

            {qcInner === 'qc' && canCreateOrEditQc && (
              <button
                type="button"
                onClick={() => setShowNewQc(true)}
                className="px-3.5 py-2 rounded-lg bg-[#9A2B26] hover:bg-[#7d201b] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" /> {t('Ghi nhận hàng lỗi QC', 'Log QC Defect')}
              </button>
            )}
          </div>

          {/* INNER TAB 2A: QC TRẢ XƯỞNG NCC */}
          {qcInner === 'qc' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                <div className="lg:col-span-2 bg-white rounded-xl p-4 border border-[#E6DDD1]">
                  <div className="flex items-center justify-between mb-3">
                    <div>
                      <h3 className="font-bold text-sm text-[#3B281A]">{t('Phân Tích Số Lượng Hàng Lỗi Theo Xưởng NCC', 'Defective Units Analysis by Supplier')}</h3>
                      <p className="text-[11px] text-[#6e5543]">{t('Cơ sở họp chất lượng với xưởng sản xuất đồ gỗ/nội thất & cấn trừ công nợ.', 'Baseline for supplier quality reviews & chargeback settlement.')}</p>
                    </div>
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
                        <th className="py-2.5 px-3">{t('Nhà cung cấp', 'Supplier')}</th>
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
                                <button type="button" onClick={() => generateQcSlip(q, 'XK')} className="px-2 py-0.5 rounded bg-[#F8F4EC] border border-[#D6BCA5] text-[#3B281A] hover:bg-[#EFE7DC] text-[10px] font-semibold cursor-pointer">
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
                                <button type="button" onClick={() => generateQcSlip(q, 'NK')} className="px-2 py-0.5 rounded bg-emerald-50 border border-[#234E36]/40 text-[#234E36] hover:bg-emerald-100 text-[10px] font-semibold cursor-pointer">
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

          {/* INNER TAB 2B: QC KIỂM HÀNG LÔ (AQL & CAPA) */}
          {qcInner === 'qc_lot' && (
            <Suspense fallback={<div className="bg-white rounded-xl p-6 border border-[#E6DDD1] text-center text-xs text-[#6e5543]">{t('Đang tải báo cáo QC kiểm hàng lô (AQL)...', 'Loading QC Lot Inspections...')}</div>}>
              <QcLotInspectionsPanel user={user} onToast={onToast} onChanged={loadCounts} />
            </Suspense>
          )}
        </div>
      )}

      {/* =====================================================================
          TAB 3: CROSS-DEPT SUPPORT LOG
          ===================================================================== */}
      {groupTab === 'support' && (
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

      {/* Lazy-Loaded 2-Step BM-02 Create Ticket Modal */}
      <Suspense fallback={null}>
        {showNewTicket && (
          <WarrantyTicketCreateModal
            initialInvoiceNo={newTicketInvoiceNo || undefined}
            initialManualData={newTicketManualData}
            onClose={() => { setShowNewTicket(false); setNewTicketInvoiceNo(''); setNewTicketManualData(null); }}
            onCreated={() => refreshData('warranty')}
            onToast={onToast}
          />
        )}
      </Suspense>

      {/* Inline Edit BM-02 Cost & Resolution Modal */}
      {editingTicket && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-3">
          <form onSubmit={saveEditingTicket} className="bg-white rounded-2xl shadow-2xl w-full max-w-lg overflow-hidden">
            <div className="px-5 py-3.5 bg-[#3B281A] text-[#F8F4EC] flex items-center justify-between">
              <div className="font-bold text-sm">
                {t(`Cập nhật Chi phí & Xử lý — ${editingTicket.ticket_no}`, `Update Cost & Resolution — ${editingTicket.ticket_no}`)}
              </div>
              <button type="button" onClick={() => setEditingTicket(null)} className="cursor-pointer"><X className="w-5 h-5" /></button>
            </div>
            <div className="p-5 space-y-3 text-xs">
              <div className="font-bold text-[#3B281A]">{pName(editingTicket.barcode, editingTicket.product_name)}</div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold text-[#6e5543]">{t('Mức độ xử lý (SLA)', 'Service Tier')}</label>
                  <select
                    value={editingTicket.service_level || 'C1'}
                    onChange={e => setEditingTicket({ ...editingTicket, service_level: e.target.value })}
                    className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg bg-white"
                  >
                    <option value="C1">{t('Cấp 1 — Tại nhà', 'Tier 1 — On-site')}</option>
                    <option value="C2">{t('Cấp 2 — Thay linh kiện', 'Tier 2 — Parts Swap')}</option>
                    <option value="C3">{t('Cấp 3 — Thu hồi về xưởng', 'Tier 3 — Factory Return')}</option>
                  </select>
                </div>
                <div>
                  <label className="font-semibold text-[#6e5543]">{t('KTV phụ trách', 'Assigned Tech')}</label>
                  <input
                    value={editingTicket.ktv_assigned || ''}
                    onChange={e => setEditingTicket({ ...editingTicket, ktv_assigned: e.target.value })}
                    className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg"
                  />
                </div>
              </div>
              <label className="flex items-center gap-2 font-semibold text-[#3B281A] cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(editingTicket.is_in_warranty)}
                  onChange={e => setEditingTicket({ ...editingTicket, is_in_warranty: e.target.checked })}
                />
                <span>{t('Trong thời hạn bảo hành (benom chịu chi phí)', 'In Warranty (benom absorbed)')}</span>
              </label>
              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label className="font-semibold text-[#6e5543]">{t('Phí dịch vụ / KTV', 'Service Fee')}</label>
                  <NumberInput
                    min={0}
                    value={Number(editingTicket.fee_service || 0)}
                    onChange={v => setEditingTicket({ ...editingTicket, fee_service: v })}
                    className="w-full mt-1 px-2.5 py-1.5 border border-[#D6BCA5] rounded-lg font-mono text-right"
                  />
                </div>
                <div>
                  <label className="font-semibold text-[#6e5543]">{t('Phí linh kiện', 'Parts Fee')}</label>
                  <NumberInput
                    min={0}
                    value={Number(editingTicket.fee_parts || 0)}
                    onChange={v => setEditingTicket({ ...editingTicket, fee_parts: v })}
                    className="w-full mt-1 px-2.5 py-1.5 border border-[#D6BCA5] rounded-lg font-mono text-right"
                  />
                </div>
                <div>
                  <label className="font-semibold text-[#6e5543]">{t('Phí vận chuyển', 'Shipping Fee')}</label>
                  <NumberInput
                    min={0}
                    value={Number(editingTicket.fee_ship || 0)}
                    onChange={v => setEditingTicket({ ...editingTicket, fee_ship: v })}
                    className="w-full mt-1 px-2.5 py-1.5 border border-[#D6BCA5] rounded-lg font-mono text-right"
                  />
                </div>
              </div>
              <div>
                <label className="font-semibold text-[#6e5543]">{t('Ghi chú kết quả xử lý / nghiệm thu', 'Resolution Notes')}</label>
                <textarea
                  rows={3}
                  value={editingTicket.resolution_note || ''}
                  onChange={e => setEditingTicket({ ...editingTicket, resolution_note: e.target.value })}
                  placeholder={t('Ghi rõ phương án đã xử lý, linh kiện đã thay, phản hồi khách hàng...', 'Document repair action, replaced parts, customer sign-off...')}
                  className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg"
                />
              </div>
            </div>
            <div className="px-5 py-3 bg-[#F8F4EC] border-t border-[#E6DDD1] flex justify-end gap-2">
              <button type="button" onClick={() => setEditingTicket(null)} className="px-4 py-2 rounded-lg border border-[#D6BCA5] text-xs cursor-pointer">{t('Hủy', 'Cancel')}</button>
              <button type="submit" disabled={savingEditTicket} className="px-5 py-2 rounded-lg bg-[#3B281A] text-white text-xs font-semibold cursor-pointer disabled:opacity-50">
                {savingEditTicket ? t('Đang lưu...', 'Saving...') : t('Lưu cập nhật', 'Save Changes')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* New QC Factory Return Modal */}
      {showNewQc && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-3 overflow-y-auto">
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

      {/* BM-03 & BM-04 Modals (lazy-loaded on-demand) */}
      <Suspense fallback={null}>
        {activeBm03 && (
          <Bm03Modal
            initial={activeBm03}
            readOnly={!canUpdateTicketOrLog}
            onClose={() => setActiveBm03(null)}
            onSaved={() => { onToast(t('Đã lưu Biên bản kiểm định & thu hồi BM-03!', 'Saved Technical Inspection Form BM-03!')); refreshData('bm03', 'warranty'); }}
            onPrint={doc => onPrint({ type: 'BM03', data: doc })}
          />
        )}
        {activeBm04 && (
          <Bm04Modal
            initial={activeBm04}
            readOnly={!canUpdateTicketOrLog}
            onClose={() => setActiveBm04(null)}
            onSaved={() => { onToast(t('Đã lưu Biên bản sự cố giao nhận BM-04 (hạn Claim 48h)!', 'Saved Delivery Incident Form BM-04 (48h Claim SLA)!')); refreshData('bm04', 'warranty'); }}
            onPrint={doc => onPrint({ type: 'BM04', data: doc })}
          />
        )}
      </Suspense>
    </div>
  );
}
