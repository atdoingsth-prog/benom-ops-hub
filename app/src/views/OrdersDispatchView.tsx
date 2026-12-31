import React, { lazy, Suspense, useEffect, useState } from 'react';
import {
  BarChart3, Calculator, Calendar, Check, CheckCircle2, ClipboardCheck, Edit3, FileOutput, GitMerge,
  Plus, Printer, Search, ShieldCheck, Smartphone, Star, Trash2, Truck, X
} from 'lucide-react';
import { apiGet, apiGetPage, apiSend, AuthUser, canDo, fmtVnd, NavIntent, normalizeRole, PrintDoc } from '../api';
import type { KtvEntry } from '../components/KtvListPicker';
import SubModuleLauncher, { SubModuleHeaderBar } from '../components/SubModuleLauncher';
import { useI18n } from '../i18n';
import { readSavedTab, writeSavedTab } from '../utils/tabPersistence';

const KtvFieldBoard = lazy(() => import('../components/KtvFieldBoard'));
const HandoverModal = lazy(() => import('../components/HandoverModal'));
const MergeModal = lazy(() => import('../components/MergeModal'));
const OrderFormModals = lazy(() => import('../components/OrderFormModals'));
const ShippingQuotePanel = lazy(() => import('../components/ShippingQuotePanel'));
const DeliveryTrackingView = lazy(() => import('./DeliveryTrackingView'));
const SlipDetailModal = lazy(() => import('../components/SlipDetailModal'));
const ORDER_PAGE_SIZE = 60;
const HANDOVER_PAGE_SIZE = 60;
const INLINE_CARRIER_OPTIONS = ['Ahamove', 'Xanh SM', 'Sagawa', 'Toàn Nhất Logistics', '247 Express', 'Xe Nội Bộ benom', 'Khác'];

function formatKtvList(row: any): string {
  const noInstallMode = row.install_mode === 'Sản phẩm không cần lắp đặt';
  const selfInstallMode = row.install_mode === 'Khách hàng tự lắp đặt';
  const isNoKtv = noInstallMode || selfInstallMode || (row.require_install !== undefined && !row.require_install);
  const arr: KtvEntry[] = Array.isArray(row.ktvs) && row.ktvs.length > 0
    ? row.ktvs
    : [
        ...(row.ktv1_name ? [{ code: row.ktv1_code || '', name: row.ktv1_name }] : []),
        ...(row.ktv2_name ? [{ code: row.ktv2_code || '', name: row.ktv2_name }] : []),
      ];
  if (arr.length === 0) {
    if (noInstallMode) return 'Không cần gán (SP không lắp đặt)';
    if (selfInstallMode) return 'Không cần gán (KH tự lắp)';
    return isNoKtv ? 'Không cần gán (Không lắp đặt)' : 'Chưa gán';
  }
  return arr.map(k => (k.code ? `[${k.code}] ${k.name}` : k.name)).join(', ');
}

const WAREHOUSE_BADGE: Record<string, string> = {
  '9005': 'bg-blue-50 text-[#224B85] border-blue-200',
  '3001': 'bg-[#F8F4EC] text-[#3B281A] border-[#D6BCA5]',
  '1001': 'bg-emerald-50 text-[#234E36] border-emerald-200',
};

interface Props {
  user: AuthUser;
  onToast: (msg: string, tone?: 'ok' | 'err') => void;
  onPrint: (doc: PrintDoc) => void;
  onNavigate?: (tab: string, intent?: NavIntent) => void;
  navIntent?: NavIntent | null;
  onConsumeIntent?: () => void;
}

export default function OrdersDispatchView({ user, onToast, onPrint, onNavigate, navIntent, onConsumeIntent }: Props) {
  const { lang, t, tr, pName, pSummary } = useI18n();
  const isKtvRole = normalizeRole(user.role) === 'KTV';
  const canCreateOrders = canDo(user, 'orders', 'create');
  const canDeleteOrders = canDo(user, 'orders', 'delete');
  const canManageOrders = canCreateOrders || (canDo(user, 'orders', 'update') && !isKtvRole);
  const canHandover = canCreateOrders || canDo(user, 'orders', 'update');
  const isKtvOnlyOrders = isKtvRole && !canCreateOrders;

  type OrdersSubTab = 'ktv_today' | 'schedule' | 'orders' | 'handovers' | 'quote';
  const [subTab, setSubTabState] = useState<OrdersSubTab | null>(() => {
    if (navIntent?.subTab && ['ktv_today', 'schedule', 'orders', 'handovers', 'quote'].includes(navIntent.subTab)) {
      return navIntent.subTab as OrdersSubTab;
    }
    if (navIntent?.openOrderId || navIntent?.openOrderInvoice || navIntent?.searchInvoice || navIntent?.open3plSlipNo || navIntent?.openHandoverId) {
      return navIntent.openHandoverId ? 'handovers' : 'orders';
    }
    if (isKtvOnlyOrders && canDo(user, 'orders.ktv_today', 'view')) {
      return 'ktv_today';
    }
    return readSavedTab<OrdersSubTab>('orders:subTab', ['ktv_today', 'schedule', 'orders', 'handovers', 'quote']);
  });
  const canView3pl = canDo(user, 'delivery3pl', 'view');
  const [unifiedMode, setUnifiedModeState] = useState<'orders' | '3pl'>(() => {
    const saved = localStorage.getItem('benom_ops_unified_mode');
    return saved === '3pl' ? '3pl' : 'orders';
  });
  const setUnifiedMode = (m: 'orders' | '3pl') => {
    setUnifiedModeState(m);
    localStorage.setItem('benom_ops_unified_mode', m);
  };
  const [embeddedOpenSlipNo, setEmbeddedOpenSlipNo] = useState<string | null>(null);
  const [inline3pl, setInline3pl] = useState<{ id: number; carrier: string; tracking_no: string; shipping_fee_3pl: string; customer_paid_fee: string; saving: boolean } | null>(null);

  const saveInline3pl = async () => {
    if (!inline3pl) return;
    setInline3pl(prev => (prev ? { ...prev, saving: true } : null));
    try {
      const fee3pl = Math.max(0, Number(String(inline3pl.shipping_fee_3pl).replace(/[^\d]/g, '')) || 0);
      const custFee = Math.max(0, Number(String(inline3pl.customer_paid_fee).replace(/[^\d]/g, '')) || 0);
      const awb = String(inline3pl.tracking_no || '').trim();
      await apiSend(`/api/orders/${inline3pl.id}`, 'PUT', {
        carrier: inline3pl.carrier,
        tracking_no: awb,
        shipping_fee_3pl: fee3pl,
        customer_paid_fee: custFee,
      });
      setOrders(prev => prev.map(row => row.id === inline3pl.id ? { ...row, carrier: inline3pl.carrier, tracking_no: awb, shipping_fee_3pl: fee3pl, customer_paid_fee: custFee } : row));
      setInline3pl(null);
      onToast(t('Đã cập nhật & đồng bộ thông tin 3PL!', 'Updated & synced 3PL info!'));
    } catch (e: any) {
      onToast(e.message, 'err');
      setInline3pl(prev => (prev ? { ...prev, saving: false } : null));
    }
  };
  const setSubTab = (v: OrdersSubTab | null) => {
    setSubTabState(v);
    writeSavedTab('orders:subTab', v);
  };
  const [orders, setOrders] = useState<any[]>([]);
  const [otif, setOtif] = useState<any>(null);
  const [showKtvLoad, setShowKtvLoad] = useState(false);
  const [totalOrders, setTotalOrders] = useState(0);
  const [loadingMoreOrders, setLoadingMoreOrders] = useState(false);
  const [handovers, setHandovers] = useState<any[]>([]);
  const [totalHandovers, setTotalHandovers] = useState(0);
  const [loadingMoreHandovers, setLoadingMoreHandovers] = useState(false);
  const [handoversLoaded, setHandoversLoaded] = useState(false);
  const [hoQ, setHoQ] = useState('');
  const [hoDocType, setHoDocType] = useState('');
  const [hoStatus, setHoStatus] = useState('');
  const [staff, setStaff] = useState<any[]>([]);
  const [q, setQ] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [activeHandover, setActiveHandover] = useState<any>(null);
  const [deletingHandoverId, setDeletingHandoverId] = useState<number | null>(null);
  const [showMergeOrders, setShowMergeOrders] = useState(false);
  const [unmergingOrderId, setUnmergingOrderId] = useState<number | null>(null);
  const [showNewOrder, setShowNewOrder] = useState(false);
  const [savingNew, setSavingNew] = useState(false);
  const [editingOrder, setEditingOrder] = useState<any>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [editSkuSearch, setEditSkuSearch] = useState('');
  const [editSkuResults, setEditSkuResults] = useState<any[]>([]);

  // New Order Form + POS Auto-fill (TASK-08)
  const [posMatches, setPosMatches] = useState<any[]>([]);
  const [posHintSummary, setPosHintSummary] = useState('');
  const [newOrder, setNewOrder] = useState<any>({
    invoice_no: '',
    order_date: new Date().toISOString().slice(0, 10),
    delivery_date: new Date(Date.now() + 86400000).toISOString().slice(0, 10),
    customer_name: '',
    customer_phone: '',
    address: '',
    region: 'HCM',
    distance_km: 5,
    carrier: 'Ahamove',
    tracking_no: '',
    source_warehouse: '9005',
    shipping_fee_3pl: 0,
    customer_paid_fee: 0,
    is_promo_free_ship: false,
    require_install: true,
    is_stairs: false,
    ktvs: [{ code: '260135', name: 'Trần Anh Tuyến' }] as KtvEntry[],
    notes: '',
    items: [] as any[],
  });
  const [skuSearch, setSkuSearch] = useState('');
  const [skuResults, setSkuResults] = useState<any[]>([]);

  const ensureStaffLoaded = async () => {
    if (staff.length > 0) return;
    try {
      const l = await apiGet('/api/master/lookups', { cacheMs: 300000 });
      setStaff(l.staff || []);
    } catch { /* ignore */ }
  };

  const loadOrders = async (offset = 0, append = false) => {
    if (append) setLoadingMoreOrders(true);
    try {
      const lim = subTab === 'orders' ? ORDER_PAGE_SIZE : 100;
      const { data, total } = await apiGetPage(
        `/api/orders?q=${encodeURIComponent(q)}&status=${encodeURIComponent(statusFilter)}&limit=${lim}&offset=${offset}`,
        { cacheMs: 25000 }
      );
      setOrders(prev => (append ? [...prev, ...data] : data));
      setTotalOrders(total);
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      if (append) setLoadingMoreOrders(false);
    }
  };

  const loadHandovers = async (offset = 0, append = false) => {
    if (append) setLoadingMoreHandovers(true);
    try {
      const { data, total } = await apiGetPage(
        `/api/handovers?q=${encodeURIComponent(hoQ)}&doc_type=${encodeURIComponent(hoDocType)}&status=${encodeURIComponent(hoStatus)}&limit=${HANDOVER_PAGE_SIZE}&offset=${offset}`,
        { cacheMs: 20000 }
      );
      setHandovers(prev => (append ? [...prev, ...data] : data));
      setTotalHandovers(total);
      setHandoversLoaded(true);
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      if (append) setLoadingMoreHandovers(false);
    }
  };

  const loadOtifSummary = async (force = false) => {
    try {
      setOtif(await apiGet('/api/orders/otif-summary', { cacheMs: 60000, force }));
    } catch { /* non-blocking */ }
  };

  const loadData = async () => {
    if (subTab === 'handovers') {
      await loadHandovers(0, false);
    } else {
      await Promise.all([loadOrders(0, false), loadOtifSummary(true)]);
      if (handoversLoaded) loadHandovers(0, false);
    }
  };

  useEffect(() => {
    if (!subTab || subTab === 'quote') return;
    const timer = setTimeout(() => {
      if (subTab === 'handovers') {
        loadHandovers(0, false);
      } else {
        loadOrders(0, false);
        loadOtifSummary();
      }
    }, (q || hoQ) ? 250 : 0);
    return () => clearTimeout(timer);
  }, [subTab, statusFilter, hoDocType, hoStatus, q, hoQ]);

  // Cross-module deep-link consumer: immediately opens HandoverModal or EditOrderModal
  useEffect(() => {
    if (!navIntent?.nonce) return;
    const intent = navIntent;
    onConsumeIntent?.();

    if (intent.subTab === 'ktv_today' || intent.subTab === 'schedule' || intent.subTab === 'orders' || intent.subTab === 'handovers' || intent.subTab === 'quote') {
      setSubTab(intent.subTab);
    }
    if (intent.searchInvoice) {
      setSubTab('orders');
      setQ(intent.searchInvoice);
    }
    if (intent.open3plSlipNo) {
      setSubTab('orders');
      setQ(intent.open3plSlipNo);
      setEmbeddedOpenSlipNo(intent.open3plSlipNo);
    }

    (async () => {
      try {
        if (intent.openHandoverId) {
          ensureStaffLoaded();
          const full = await apiGet(`/api/handovers/${intent.openHandoverId}`);
          setActiveHandover(full);
          return;
        }
        if (intent.openOrCreateHandoverForOrderId || intent.openOrCreateHandoverForInvoice) {
          ensureStaffLoaded();
          const ord = intent.openOrCreateHandoverForOrderId
            ? await apiGet(`/api/orders/${intent.openOrCreateHandoverForOrderId}`)
            : await apiGet(`/api/orders/by-invoice/${encodeURIComponent(intent.openOrCreateHandoverForInvoice || '')}`);
          await openOrCreateHandoverForOrder(ord, intent.preferredDocType);
          return;
        }
        if (intent.openOrderId || intent.openOrderInvoice) {
          const ord = intent.openOrderId
            ? await apiGet(`/api/orders/${intent.openOrderId}`)
            : await apiGet(`/api/orders/by-invoice/${encodeURIComponent(intent.openOrderInvoice || '')}`);
          if (canManageOrders) {
            openEditOrder(ord);
          } else {
            await openOrCreateHandoverForOrder(ord);
          }
          return;
        }
        if (intent.prefillNewOrder && canManageOrders) {
          ensureStaffLoaded();
          const pf = intent.prefillNewOrder;
          const reqInstall = pf.require_install !== undefined ? pf.require_install : true;
          setNewOrder((prev: any) => ({
            ...prev,
            invoice_no: '',
            order_date: new Date().toISOString().slice(0, 10),
            delivery_date: new Date(Date.now() + 86400000).toISOString().slice(0, 10),
            customer_name: '',
            customer_phone: '',
            address: pf.address ?? prev.address,
            region: pf.region ?? prev.region,
            distance_km: pf.distance_km ?? prev.distance_km,
            carrier: pf.carrier ?? prev.carrier,
            tracking_no: '',
            source_warehouse: pf.source_warehouse ?? prev.source_warehouse,
            shipping_fee_3pl: pf.shipping_fee_3pl ?? 0,
            customer_paid_fee: pf.customer_paid_fee ?? 0,
            is_promo_free_ship: (pf.customer_paid_fee ?? 0) === 0,
            require_install: reqInstall,
            ktvs: reqInstall ? [{ code: '260135', name: 'Trần Anh Tuyến' }] : [],
            notes: pf.notes ?? '',
            items: Array.isArray(pf.items) && pf.items.length > 0
              ? pf.items.map(it => ({
                  barcode: it.barcode,
                  product_name: it.product_name,
                  unit: it.unit || 'Cái',
                  qty: Number(it.qty) || 1,
                  net_weight_g: Number(it.net_weight_g) || 0,
                  source_warehouse: it.source_warehouse || pf.source_warehouse || '9005',
                  moving_no: '',
                }))
              : [],
          }));
          setPosHintSummary('');
          setSubTab('orders');
          setShowNewOrder(true);
          onToast('Đã nạp dữ liệu báo giá vận chuyển vào form tạo đơn hàng mới!');
        }
      } catch (e: any) {
        onToast(e.message, 'err');
      }
    })();
  }, [navIntent?.nonce]);

  const searchPosForOrder = async (val: string) => {
    setNewOrder((prev: any) => ({ ...prev, invoice_no: val }));
    if (val.trim().length < 3) { setPosMatches([]); return; }
    try {
      const res = await apiGet(`/api/delivery-tracking/lookup-pos?q=${encodeURIComponent(val.trim())}`);
      setPosMatches(res.slice(0, 6));
    } catch { /* ignore */ }
  };

  const applyPosSlipToNewOrder = (p: any) => {
    const custPaid = Number(p.delivery_cust_pay || 0) + Number(p.install_cust_pay || 0);
    setNewOrder((prev: any) => ({
      ...prev,
      invoice_no: p.slip_no,
      order_date: p.sales_day || prev.order_date,
      customer_paid_fee: custPaid,
      require_install: Number(p.install_cust_pay || 0) > 0 ? true : prev.require_install,
      is_promo_free_ship: Number(p.delivery_cust_pay || 0) === 0,
    }));
    setPosHintSummary(p.items_summary || '');
    setPosMatches([]);
    onToast(`Đã tự điền thông tin từ hóa đơn POS ${p.slip_no}!`);
  };

  const pickDefaultWarehouseForProduct = (p: any, fallback: string) => {
    if ((p.stock_9005 || 0) > 0) return '9005';
    if ((p.stock_3001 || 0) > 0) return '3001';
    if ((p.stock_1001 || 0) > 0) return '1001';
    return fallback || '9005';
  };

  const searchSku = async (val: string) => {
    setSkuSearch(val);
    if (val.trim().length < 2) { setSkuResults([]); return; }
    try {
      const res = await apiGet(`/api/master/products?q=${encodeURIComponent(val)}&type=PRODUCT&include_all_stock=1`);
      setSkuResults(res.slice(0, 8));
    } catch { /* ignore */ }
  };

  const addSkuToOrder = (p: any) => {
    const wh = pickDefaultWarehouseForProduct(p, newOrder.source_warehouse);
    setNewOrder((prev: any) => ({
      ...prev,
      items: [
        ...prev.items,
        {
          barcode: p.barcode,
          product_name: p.name_vn,
          unit: p.unit || 'Cái',
          qty: 1,
          net_weight_g: p.net_weight_g || 0,
          source_warehouse: wh,
          moving_no: wh === '9005' ? (prev.moving_no || '') : '',
        },
      ],
    }));
    setSkuSearch('');
    setSkuResults([]);
  };

  const searchEditSku = async (val: string) => {
    setEditSkuSearch(val);
    if (val.trim().length < 2) { setEditSkuResults([]); return; }
    try {
      const res = await apiGet(`/api/master/products?q=${encodeURIComponent(val)}&type=PRODUCT&include_all_stock=1`);
      setEditSkuResults(res.slice(0, 8));
    } catch { /* ignore */ }
  };

  const addSkuToEditOrder = (p: any) => {
    if (!editingOrder) return;
    const wh = pickDefaultWarehouseForProduct(p, '9005');
    setEditingOrder((prev: any) => ({
      ...prev,
      items: [
        ...(prev.items || []),
        {
          barcode: p.barcode,
          product_name: p.name_vn,
          unit: p.unit || 'Cái',
          qty: 1,
          net_weight_g: p.net_weight_g || 0,
          source_warehouse: wh,
          moving_no: '',
        },
      ],
    }));
    setEditSkuSearch('');
    setEditSkuResults([]);
  };

  const requiresTwoKtv = newOrder.items.some((it: any) => (it.net_weight_g || 0) >= 25000);

  const submitNewOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingNew) return;
    if (!newOrder.invoice_no || !newOrder.customer_name || newOrder.items.length === 0) {
      onToast('Vui lòng nhập Mã hóa đơn, Tên khách và ít nhất 1 sản phẩm!', 'err');
      return;
    }
    setSavingNew(true);
    try {
      await apiSend('/api/orders', 'POST', newOrder);
      onToast(`Đã tạo đơn hàng ${newOrder.invoice_no}!`);
      setShowNewOrder(false);
      setPosHintSummary('');
      setNewOrder({ ...newOrder, invoice_no: '', customer_name: '', customer_phone: '', address: '', tracking_no: '', shipping_fee_3pl: 0, customer_paid_fee: 0, notes: '', items: [] });
      loadData();
    } catch (err: any) {
      onToast(err.message, 'err');
    } finally {
      setSavingNew(false);
    }
  };

  const openEditOrder = (o: any) => {
    ensureStaffLoaded();
    setEditSkuSearch('');
    setEditSkuResults([]);
    setEditingOrder({
      ...o,
      is_stairs: Boolean(o.is_stairs),
      require_install: Boolean(o.require_install),
      is_promo_free_ship: Boolean(o.is_promo_free_ship),
      ktvs: Array.isArray(o.ktvs) ? o.ktvs : [],
      items: (o.items || []).map((it: any) => ({
        ...it,
        source_warehouse: it.source_warehouse || (['9005', '3001', '1001'].includes(o.source_warehouse) ? o.source_warehouse : '9005'),
        moving_no: it.moving_no || '',
      })),
    });
  };

  const submitEditOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingOrder || savingEdit) return;
    setSavingEdit(true);
    try {
      await apiSend(`/api/orders/${editingOrder.id}`, 'PUT', editingOrder);
      onToast(`Đã cập nhật đơn hàng ${editingOrder.invoice_no}!`);
      setEditingOrder(null);
      loadData();
    } catch (err: any) {
      onToast(err.message, 'err');
    } finally {
      setSavingEdit(false);
    }
  };

  const deleteOrder = async (o: any) => {
    if (!confirm(`Bạn chắc chắn muốn XÓA đơn hàng ${o.invoice_no} (${o.customer_name})?`)) return;
    try {
      await apiSend(`/api/orders/${o.id}`, 'DELETE');
      onToast(`Đã xóa đơn hàng ${o.invoice_no}!`);
      loadData();
    } catch (err: any) {
      onToast(err.message, 'err');
    }
  };

  const unmergeChildOrder = async (childId: number, childInvoice: string) => {
    if (!confirm(`Tách đơn phụ ${childInvoice} trở lại thành đơn riêng biệt?`)) return;
    setUnmergingOrderId(childId);
    try {
      await apiSend(`/api/orders/${childId}/unmerge`, 'POST', {});
      onToast(`Đã tách đơn ${childInvoice} thành công!`);
      setEditingOrder(null);
      await loadData();
    } catch (err: any) {
      onToast(err.message, 'err');
    } finally {
      setUnmergingOrderId(null);
    }
  };

  const genXk = async (o: any) => {
    try {
      const res = await apiSend(`/api/orders/${o.id}/generate-xk`, 'POST', {});
      const partNote = res.items_count && res.total_order_items && res.items_count < res.total_order_items
        ? ` (${res.items_count}/${res.total_order_items} SP lấy từ 9005)`
        : '';
      onToast(`Đã tạo phiếu xuất kho ${res.slip_no}${partNote}${res.cutoff_warning ? ' — Lưu ý Cut-off!' : ''}`);
      if (onNavigate && res.id) {
        onNavigate('warehouse', { subTab: 'slips', openSlipId: res.id });
      } else {
        await loadData();
      }
    } catch (e: any) {
      onToast(e.message, 'err');
    }
  };

  const genHandover = async (o: any, docType: 'BM-01' | 'BM-05') => {
    ensureStaffLoaded();
    try {
      const res = await apiSend(`/api/orders/${o.id}/generate-handover`, 'POST', { doc_type: docType });
      onToast(`Đã tạo ${res.doc_type} số ${res.doc_no}!`);
      const full = await apiGet(`/api/handovers/${res.id}`);
      await loadData();
      setSubTab('handovers');
      setActiveHandover(full);
    } catch (e: any) {
      onToast(e.message, 'err');
    }
  };

  // Lazy-fetch full handover (signature + photos) before printing from card list
  const printHandover = async (h: any) => {
    try {
      const full = h.signature_data === undefined && h.id
        ? await apiGet(`/api/handovers/${h.id}`)
        : h;
      onPrint({ type: 'HANDOVER', data: full });
    } catch (e: any) {
      onToast(e.message, 'err');
    }
  };

  const deleteHandover = async (h: any) => {
    const ok = confirm(
      t(
        `Xóa vĩnh viễn biên bản ${h.doc_type} ${h.doc_no} (HĐ ${h.invoice_no || '—'} - ${h.customer_name || '—'})?\nLưu ý: Đơn hàng gốc bên tab Đơn hàng vẫn được giữ nguyên.`,
        `Permanently delete ${h.doc_type} ${h.doc_no} (Invoice ${h.invoice_no || '—'} - ${h.customer_name || '—'})?\nNote: The linked order will NOT be deleted.`
      )
    );
    if (!ok) return;
    setDeletingHandoverId(h.id);
    try {
      await apiSend(`/api/handovers/${h.id}`, 'DELETE');
      if (activeHandover?.id === h.id) {
        setActiveHandover(null);
      }
      onToast(t(`Đã xóa biên bản ${h.doc_no}!`, `Deleted handover ${h.doc_no}!`));
      await Promise.all([loadHandovers(0, false), loadOrders(0, false)]);
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      setDeletingHandoverId(null);
    }
  };

  // 1-tap open or auto-create BM-01/BM-05 (from KtvFieldBoard, 3PL Push, Allowance, etc.)
  const openOrCreateHandoverForOrder = async (o: any, preferredDocType?: 'BM-01' | 'BM-05') => {
    ensureStaffLoaded();
    try {
      const existingId = o.handovers?.[0]?.id;
      if (existingId) {
        const full = await apiGet(`/api/handovers/${existingId}`);
        setActiveHandover(full);
        return;
      }
      if (!canHandover) {
        onToast(t('Đơn hàng này chưa có biên bản bàn giao.', 'This order has no handover sheet yet.'), 'err');
        return;
      }
      const docType = preferredDocType || (o.require_install ? 'BM-01' : 'BM-05');
      const res = await apiSend(`/api/orders/${o.id}/generate-handover`, 'POST', { doc_type: docType });
      onToast(t(`Đã tạo ${res.doc_type} số ${res.doc_no}!`, `Created ${res.doc_type} #${res.doc_no}!`));
      const full = await apiGet(`/api/handovers/${res.id}`);
      await loadData();
      setActiveHandover(full);
    } catch (e: any) {
      onToast(e.message, 'err');
    }
  };

  const orderTiles = [
    {
      id: 'ktv_today',
      labelVi: 'KTV Hiện trường',
      labelEn: 'Field Tech (4G)',
      descVi: 'Lịch giao lắp hôm nay & ký biên bản trực tiếp trên điện thoại',
      descEn: 'Today field schedule & mobile e-sign handovers',
      icon: Smartphone,
      gradient: 'bg-gradient-to-br from-[#2F6B4A] to-[#1C422D]',
    },
    ...(!isKtvOnlyOrders ? [
      {
        id: 'schedule',
        labelVi: 'Lịch Điều phối',
        labelEn: 'Dispatch Schedule',
        descVi: 'Gom tuyến theo quận & phân công đội KTV theo ngày',
        descEn: 'District route clustering & daily KTV scheduling',
        icon: Calendar,
        gradient: 'bg-gradient-to-br from-[#2C64B3] to-[#1A3B6E]',
      },
      {
        id: 'orders',
        labelVi: 'Shipments Tracking & 3PL',
        labelEn: 'Shipments Tracking & 3PL',
        descVi: 'Theo dõi giao hàng (Shipments Tracking) & Báo cáo 3PL (POS), tìm mã hóa đơn tự động',
        descEn: 'Unified Shipments Tracking & 3PL (POS) report with instant invoice auto-search',
        badge: totalOrders > 0 ? totalOrders : undefined,
        icon: Truck,
        gradient: 'bg-gradient-to-br from-[#C97B35] to-[#8F4F1B]',
      },
    ] : []),
    {
      id: 'handovers',
      labelVi: 'Biên bản BM-01 / 05',
      labelEn: 'Handovers BM-01/05',
      descVi: 'Biên bản bàn giao, chữ ký điện tử & đánh giá CSAT',
      descEn: 'Delivery handovers, e-signatures & CSAT ratings',
      badge: handoversLoaded ? (totalHandovers || handovers.length) : undefined,
      icon: ClipboardCheck,
      gradient: 'bg-gradient-to-br from-[#5B4636] to-[#3B281A]',
    },
  ].filter(tile => canDo(user, `orders.${tile.id}`, 'view'));

  if (!subTab) {
    return (
      <SubModuleLauncher
        title={t('Điều phối & Bàn giao', 'Orders & Dispatch')}
        subtitle={t(
          'Chọn phân hệ con để xem lịch KTV, danh sách đơn, biên bản hoặc báo giá vận chuyển.',
          'Select a workspace for field tech mode, dispatch schedule, orders, handovers, or shipping quotes.'
        )}
        tiles={orderTiles}
        onSelect={(id) => setSubTab(id as OrdersSubTab)}
      />
    );
  }

  return (
    <div className="space-y-4">
      <SubModuleHeaderBar
        moduleLabel={t('Điều phối', 'Dispatch')}
        currentLabel={orderTiles.find(x => x.id === subTab)?.[lang === 'en' ? 'labelEn' : 'labelVi'] || subTab}
        onBack={() => setSubTab(null)}
        siblings={orderTiles.map(x => ({ id: x.id, label: lang === 'en' ? x.labelEn : x.labelVi }))}
        activeId={subTab}
        onSelectSibling={(id) => setSubTab(id as OrdersSubTab)}
        rightSlot={canCreateOrders ? (
          <>
            <button
              type="button"
              onClick={() => setShowMergeOrders(true)}
              className="px-3 py-1.5 rounded-lg border border-purple-700 text-purple-900 bg-purple-50 text-xs font-semibold flex items-center gap-1.5 hover:bg-purple-100 cursor-pointer"
              title={t('Gộp nhiều bill của cùng 1 khách giao chung chuyến', 'Merge multiple customer invoices into 1 trip')}
            >
              <GitMerge className="w-3.5 h-3.5" /> {t('Gộp đơn', 'Merge Orders')}
            </button>
            <button
              type="button"
              onClick={() => { ensureStaffLoaded(); setShowNewOrder(true); }}
              className="px-3 py-1.5 rounded-lg bg-[#3B281A] text-white text-xs font-semibold flex items-center gap-1.5 hover:bg-[#563C28] cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" /> {t('Tạo đơn mới', 'New Order')}
            </button>
          </>
        ) : undefined}
      />

      {subTab === 'quote' ? (
        <Suspense
          fallback={
            <div className="p-10 text-center text-xs text-[#6e5543] bg-white rounded-2xl border border-[#E6DDD1]">
              {t('Đang tải công cụ tính phí & báo giá vận chuyển...', 'Loading shipping quote calculator...')}
            </div>
          }
        >
          <ShippingQuotePanel user={user} onToast={onToast} onNavigate={onNavigate} />
        </Suspense>
      ) : (subTab === 'ktv_today' || subTab === 'schedule') ? (
        <Suspense fallback={<div className="p-8 text-center text-xs text-[#6e5543]">{t('Đang tải lịch điều phối KTV...', 'Loading tech dispatch board...')}</div>}>
          <KtvFieldBoard
            mode={subTab}
            user={user}
            orders={orders}
            handovers={handovers}
            canManageOrders={canManageOrders}
            canHandover={canHandover}
            onEditOrder={openEditOrder}
            onOpenHandover={openOrCreateHandoverForOrder}
          />
        </Suspense>
      ) : subTab === 'orders' ? (
        <>
          {/* Unified Auto-Search & Layout Mode Bar */}
          <div className="bg-white rounded-xl border border-[#E6DDD1] p-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
              <div className="relative flex-1 min-w-[220px] max-w-md">
                <Search className="w-4 h-4 text-[#6e5543] absolute left-3 top-2.5" />
                <input
                  value={q}
                  onChange={e => setQ(e.target.value)}
                  placeholder={t('Nhập mã hóa đơn, khách hàng, SĐT, 3PL (tự động tìm)...', 'Type Invoice No., Customer, Phone, 3PL (auto-search)...')}
                  className="w-full pl-9 pr-8 py-2 rounded-lg border border-[#D6BCA5] bg-[#FAF7F2] focus:bg-white text-xs font-medium"
                />
                {q && (
                  <button
                    type="button"
                    onClick={() => setQ('')}
                    className="absolute right-2.5 top-2 text-[#6e5543] hover:text-[#3B281A] cursor-pointer"
                    title={t('Xóa từ khóa', 'Clear search')}
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
              {unifiedMode !== '3pl' && (
                <select
                  value={statusFilter}
                  onChange={e => setStatusFilter(e.target.value)}
                  className="px-3 py-2 rounded-lg border border-[#D6BCA5] bg-white text-xs font-medium cursor-pointer"
                >
                  <option value="">{t('Tất cả trạng thái', 'All Statuses')}</option>
                  <option value="New">{t('Mới tạo (New)', 'New')}</option>
                  <option value="In Transit">{t('Đang giao (In Transit)', 'In Transit')}</option>
                  <option value="Done">{t('Hoàn tất (Done)', 'Done')}</option>
                  <option value="Cancelled">{t('Đã hủy (Cancelled)', 'Cancelled')}</option>
                  <option value="Merged">{t('Đã gộp vào đơn khác (Merged)', 'Merged')}</option>
                </select>
              )}
            </div>

            {canView3pl && (
              <div className="inline-flex rounded-lg border border-[#D6BCA5] bg-[#FAF7F2] p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setUnifiedMode('orders')}
                  className={`px-3 py-1.5 rounded-md font-bold cursor-pointer transition-colors inline-flex items-center gap-1.5 ${
                    unifiedMode === 'orders' ? 'bg-[#3B281A] text-white' : 'text-[#3B281A] hover:bg-[#EFE7DC]'
                  }`}
                >
                  <Truck className="w-3.5 h-3.5" />
                  {t('Shipments Tracking & 3PL', 'Shipments Tracking & 3PL')}
                </button>
                <button
                  type="button"
                  onClick={() => setUnifiedMode('3pl')}
                  className={`px-3 py-1.5 rounded-md font-bold cursor-pointer transition-colors inline-flex items-center gap-1.5 ${
                    unifiedMode === '3pl' ? 'bg-[#3B281A] text-white' : 'text-[#3B281A] hover:bg-[#EFE7DC]'
                  }`}
                >
                  <BarChart3 className="w-3.5 h-3.5" />
                  {t('Tổng hợp 3PL & Đơn chưa đẩy', '3PL Summary & Unpushed')}
                </button>
              </div>
            )}
          </div>

          {/* OTIF KPI, SLA Overdue Alerts & 7-Day KTV Load Balance Strip */}
          {otif && (unifiedMode !== '3pl' || !canView3pl) && (
            <div className="bg-white rounded-xl border border-[#E6DDD1] p-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`px-2.5 py-1 rounded-lg font-bold border ${
                    otif.otif_pct >= 90
                      ? 'bg-emerald-50 text-[#234E36] border-emerald-200'
                      : otif.otif_pct >= 80
                        ? 'bg-amber-50 text-amber-900 border-amber-200'
                        : 'bg-red-50 text-[#9A2B26] border-red-200'
                  }`}>
                    OTIF: {otif.otif_pct}% ({otif.on_time_count}/{otif.evaluated_total})
                  </span>
                  <span className="px-2 py-1 rounded-lg bg-[#FAF7F2] border border-[#E6DDD1] text-[#3B281A] font-semibold">
                    {t('Tháng này:', 'This month:')} {otif.month_otif_pct}% ({otif.month_on_time}/{otif.month_evaluated})
                  </span>
                  {otif.overdue_count > 0 && (
                    <button
                      type="button"
                      onClick={() => setQ(otif.overdue_orders?.[0]?.invoice_no || '')}
                      className="px-2.5 py-1 rounded-lg bg-red-50 border border-[#9A2B26] text-[#9A2B26] font-bold hover:bg-red-100 cursor-pointer"
                      title={t('Nhấn để lọc nhanh đơn trễ hạn đầu tiên', 'Click to jump to first overdue order')}
                    >
                      ⚠ {otif.overdue_count} {t('đơn quá hạn cam kết', 'overdue orders')}
                    </button>
                  )}
                  {otif.due_soon_count > 0 && (
                    <button
                      type="button"
                      onClick={() => setQ(otif.due_soon_orders?.[0]?.invoice_no || '')}
                      className="px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 font-bold hover:bg-amber-100 cursor-pointer"
                    >
                      ⏱ {otif.due_soon_count} {t('đơn sát hạn (hôm nay/mai)', 'due today/tomorrow')}
                    </button>
                  )}
                </div>
                {Array.isArray(otif.ktv_workload) && otif.ktv_workload.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowKtvLoad(v => !v)}
                    className="px-2.5 py-1 rounded-lg border border-[#D6BCA5] bg-[#FAF7F2] text-[#3B281A] font-semibold hover:bg-[#EFE7DC] cursor-pointer"
                  >
                    {showKtvLoad ? t('Ẩn cân tải KTV (7N)', 'Hide KTV 7D Load') : t(`Cân tải lịch KTV 7N (${otif.ktv_workload.length} NV)`, `KTV 7D Workload (${otif.ktv_workload.length})`)}
                  </button>
                )}
              </div>

              {showKtvLoad && Array.isArray(otif.ktv_workload) && otif.ktv_workload.length > 0 && (
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 pt-1 border-t border-[#F0E9DF]">
                  {otif.ktv_workload.map((k: any) => {
                    const totalLoad = (k.next7_jobs || 0) + (k.overdue_jobs || 0);
                    return (
                      <div key={k.name} className={`p-2 rounded-lg border text-[11px] ${totalLoad >= 6 || k.overdue_jobs > 0 ? 'bg-red-50/60 border-red-200' : totalLoad >= 3 ? 'bg-amber-50/60 border-amber-200' : 'bg-[#FAF7F2] border-[#E6DDD1]'}`}>
                        <div className="font-bold text-[#3B281A] truncate" title={k.name}>{k.name}</div>
                        <div className="text-[#6e5543] mt-0.5 flex items-center justify-between">
                          <span>{t('Hôm nay:', 'Today:')} <strong>{k.today_jobs}</strong></span>
                          <span>7N: <strong className={totalLoad >= 6 ? 'text-[#9A2B26]' : 'text-[#234E36]'}>{k.next7_jobs}</strong></span>
                        </div>
                        {k.overdue_jobs > 0 && (
                          <div className="text-[10px] font-bold text-[#9A2B26] mt-0.5">{t(`Quá hạn: ${k.overdue_jobs} ca`, `Overdue: ${k.overdue_jobs}`)}</div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Orders Table */}
          {(unifiedMode !== '3pl' || !canView3pl) && (
          <div className="bg-white rounded-xl border border-[#E6DDD1] overflow-hidden">
            <div className="px-4 py-2.5 bg-[#FAF7F2] border-b border-[#E6DDD1] flex items-center justify-between gap-2">
              <div className="font-bold text-xs text-[#3B281A] flex items-center gap-1.5">
                <Truck className="w-4 h-4 text-[#C97B35]" />
                {t('Danh sách Đơn Giao / Lắp đặt (Điều phối)', 'Delivery & Installation Orders (Dispatch)')}
                <span className="px-2 py-0.5 rounded-full bg-white border border-[#D6BCA5] text-[11px] text-[#3B281A]">
                  {orders.length}/{totalOrders}
                </span>
              </div>
              {q.trim() && (
                <span className="text-[11px] text-[#224B85] font-semibold">
                  {t('Đang lọc tự động theo:', 'Auto-filtering:')} <span className="font-mono">{q.trim()}</span>
                </span>
              )}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="bg-[#F8F4EC] border-b border-[#E6DDD1] text-[#6e5543]">
                    <th className="py-2.5 px-3">{t('Hóa đơn / Ngày', 'Invoice / Date')}</th>
                    <th className="py-2.5 px-3">{t('Khách hàng', 'Customer')}</th>
                    <th className="py-2.5 px-3">{t('Sản phẩm', 'Products')}</th>
                    <th className="py-2.5 px-3">{t('Vận chuyển & KTV', 'Carrier & Techs')}</th>
                    <th className="py-2.5 px-2 text-center">{t('Trạng thái', 'Status')}</th>
                    <th className="py-2.5 px-3 text-right">{t('Thao tác nhanh', 'Quick Actions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F0E9DF]">
                  {orders.map(o => (
                    <tr key={o.id} className={`hover:bg-[#FAF7F2] ${o.status === 'Cancelled' ? 'opacity-60' : ''}`}>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <div className="font-bold text-[#3B281A] flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => canView3pl ? setEmbeddedOpenSlipNo(o.invoice_no) : onNavigate?.('delivery3pl', { open3plSlipNo: o.invoice_no })}
                            className="font-mono hover:text-[#224B85] hover:underline cursor-pointer text-left"
                            title={t('Mở pop-up Chi tiết POS & 3PL', 'Open POS & 3PL Detail Modal')}
                          >
                            {o.invoice_no}
                          </button>
                          {o.merged_invoices && (
                            <span
                              className="px-1.5 py-0.5 rounded-full bg-purple-100 text-purple-900 text-[10px] font-bold inline-flex items-center gap-0.5"
                              title={`${t('Đã gộp bill:', 'Merged invoices:')} ${o.merged_invoices}`}
                            >
                              <GitMerge className="w-2.5 h-2.5" /> +{o.merged_invoices.split(',').filter(Boolean).length}
                            </span>
                          )}
                        </div>
                        {o.merged_invoices && (
                          <div className="text-[10px] font-mono text-purple-800 truncate max-w-[175px]" title={o.merged_invoices}>
                            {t('Gộp:', 'Merged:')} {o.merged_invoices}
                          </div>
                        )}
                        <div className="text-[11px] text-[#6e5543]">
                          {o.delivery_date || o.order_date} {o.distance_km ? `• ${o.distance_km}km` : ''}
                        </div>
                        {Array.isArray(o.warehouse_slips) && o.warehouse_slips.length > 0 && (
                          <div className="flex flex-wrap gap-1 mt-1">
                            {o.warehouse_slips.map((ws: any) => (
                              <button
                                type="button"
                                key={ws.id}
                                onClick={() => onNavigate?.('warehouse', { subTab: 'slips', openSlipId: ws.id })}
                                className={`px-1.5 py-0.5 rounded border text-[9px] font-mono font-bold cursor-pointer hover:opacity-80 ${
                                  ws.slip_type === 'NK'
                                    ? 'bg-emerald-50 text-[#234E36] border-emerald-200'
                                    : 'bg-blue-50 text-[#224B85] border-blue-200'
                                }`}
                                title={t(`Mở phiếu kho ${ws.slip_no} (${ws.status})`, `Open slip ${ws.slip_no} (${ws.status})`)}
                              >
                                {ws.slip_no}
                              </button>
                            ))}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 max-w-[220px]">
                        <div className="font-semibold text-[#3B281A] truncate flex items-center gap-1">
                          <span className="truncate">{o.customer_name}</span>
                          {Boolean(o.is_different_recipient) && (
                            <span className={`shrink-0 px-1.5 py-0 rounded text-[9px] font-bold ${
                              o.recipient_type === 'GIFT'
                                ? 'bg-rose-100 text-rose-900 border border-rose-200'
                                : 'bg-indigo-100 text-indigo-900 border border-indigo-200'
                            }`}>
                              {o.recipient_type === 'GIFT' ? t('Quà tặng', 'Gift') : t('Nhận hộ', 'Proxy')}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-[#6e5543]">
                          {o.customer_phone} • {o.region} {o.is_stairs ? t('• Thang bộ (1.2x)', '• Stairs (1.2x)') : ''}
                        </div>
                        {Boolean(o.is_different_recipient) && (o.recipient_name || o.recipient_phone) && (
                          <div className="text-[10px] text-rose-800 font-medium truncate mt-0.5" title={o.recipient_address || o.gift_message || ''}>
                            → {t('Nhận:', 'To:')} {o.recipient_name || '—'}{o.recipient_phone ? ` (${o.recipient_phone})` : ''}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 max-w-[270px]">
                        {o.items?.slice(0, 3).map((it: any, i: number) => {
                          const wh = it.source_warehouse || (['9005', '3001', '1001'].includes(o.source_warehouse) ? o.source_warehouse : '');
                          return (
                            <div key={i} className="truncate text-[#3B281A] flex items-center gap-1">
                              {wh && (
                                <span className={`shrink-0 px-1 py-0 rounded border text-[9px] font-mono font-bold ${WAREHOUSE_BADGE[wh] || 'bg-gray-100 text-gray-700 border-gray-200'}`}>
                                  {wh}
                                </span>
                              )}
                              <span className="truncate">{pName(it.barcode, it.product_name)} (x{it.qty})</span>
                            </div>
                          );
                        })}
                        {o.items?.length > 3 && <div className="text-[10px] text-[#6e5543]">+{o.items.length - 3} {t('sản phẩm khác', 'more items')}</div>}
                        {o.requires_two_ktv && (
                          <span className="inline-block mt-1 px-1.5 py-0.5 rounded bg-red-50 text-[#9A2B26] text-[10px] font-bold">
                            {t('≥ 25 kg • Cần 2 KTV', '≥ 25 kg • 2 Techs Req.')}
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 max-w-[260px]">
                        {inline3pl?.id === o.id ? (
                          <div className="space-y-1.5 bg-[#FAF7F2] p-2 rounded-lg border border-[#D6BCA5]">
                            <select
                              value={inline3pl.carrier}
                              onChange={e => setInline3pl({ ...inline3pl, carrier: e.target.value })}
                              className="w-full px-1.5 py-1 rounded border border-[#D6BCA5] bg-white text-[11px] font-semibold"
                            >
                              <option value="">{t('— Hãng 3PL —', '— Carrier —')}</option>
                              {INLINE_CARRIER_OPTIONS.map(c => <option key={c} value={c}>{c}</option>)}
                            </select>
                            <input
                              type="text"
                              value={inline3pl.tracking_no}
                              onChange={e => setInline3pl({ ...inline3pl, tracking_no: e.target.value })}
                              placeholder={t('Mã vận đơn (AWB)...', 'Tracking / AWB...')}
                              className="w-full px-1.5 py-1 rounded border border-[#D6BCA5] bg-white text-[11px] font-mono placeholder:text-[#A89A8D] focus:placeholder:text-transparent"
                            />
                            <div className="grid grid-cols-2 gap-1">
                              <input
                                type="number"
                                min={0}
                                value={inline3pl.shipping_fee_3pl}
                                onFocus={e => { if (e.target.value === '0') setInline3pl({ ...inline3pl, shipping_fee_3pl: '' }); }}
                                onChange={e => setInline3pl({ ...inline3pl, shipping_fee_3pl: e.target.value })}
                                placeholder={t('Phí 3PL (đ)', '3PL Fee')}
                                className="w-full px-1.5 py-1 rounded border border-[#D6BCA5] bg-white text-[11px] font-mono text-right placeholder:text-[#A89A8D] focus:placeholder:text-transparent"
                                title={t('Phí 3PL thực chi (đ)', 'Actual 3PL Fee (VND)')}
                              />
                              <input
                                type="number"
                                min={0}
                                value={inline3pl.customer_paid_fee}
                                onFocus={e => { if (e.target.value === '0') setInline3pl({ ...inline3pl, customer_paid_fee: '' }); }}
                                onChange={e => setInline3pl({ ...inline3pl, customer_paid_fee: e.target.value })}
                                placeholder={t('KH trả (đ)', 'Cust. Fee')}
                                className="w-full px-1.5 py-1 rounded border border-[#D6BCA5] bg-white text-[11px] font-mono text-right placeholder:text-[#A89A8D] focus:placeholder:text-transparent"
                                title={t('Phí khách hàng trả (đ)', 'Customer Paid Fee (VND)')}
                              />
                            </div>
                            <div className="flex items-center justify-end gap-1">
                              <button
                                type="button"
                                disabled={inline3pl.saving}
                                onClick={saveInline3pl}
                                className="px-2 py-0.5 rounded bg-[#234E36] text-white text-[10px] font-bold inline-flex items-center gap-0.5 hover:bg-emerald-900 cursor-pointer disabled:opacity-50"
                              >
                                <Check className="w-3 h-3" /> {t('Lưu', 'Save')}
                              </button>
                              <button
                                type="button"
                                onClick={() => setInline3pl(null)}
                                className="px-2 py-0.5 rounded border border-[#D6BCA5] bg-white text-[#6e5543] text-[10px] font-semibold hover:bg-[#EFE7DC] cursor-pointer"
                              >
                                {t('Hủy', 'Cancel')}
                              </button>
                            </div>
                          </div>
                        ) : (
                          <>
                            <div className="font-medium text-[#224B85] flex items-center gap-1.5 flex-wrap">
                              <span>{o.carrier || '—'}</span>
                              {Number(o.shipping_fee_3pl) > 0 && (
                                <span className="font-mono font-bold text-[#3B281A]">({fmtVnd(o.shipping_fee_3pl)})</span>
                              )}
                              {Number(o.customer_paid_fee) > 0 && (
                                <span className="text-[10px] px-1.5 py-0 rounded bg-emerald-50 border border-emerald-200 text-[#234E36] font-mono" title={t('Phí vận chuyển khách trả', 'Customer paid shipping')}>
                                  {t('KH:', 'Cust:')} {fmtVnd(o.customer_paid_fee)}
                                </span>
                              )}
                              {(canManageOrders || canDo(user, 'delivery3pl', 'update')) && (
                                <button
                                  type="button"
                                  onClick={() => setInline3pl({
                                    id: o.id,
                                    carrier: o.carrier || '',
                                    tracking_no: o.tracking_no || '',
                                    shipping_fee_3pl: Number(o.shipping_fee_3pl) > 0 ? String(Number(o.shipping_fee_3pl)) : '',
                                    customer_paid_fee: Number(o.customer_paid_fee) > 0 ? String(Number(o.customer_paid_fee)) : '',
                                    saving: false,
                                  })}
                                  className="px-1.5 py-0.5 rounded border border-blue-200 bg-blue-50/70 text-[#224B85] hover:bg-blue-100 text-[9px] font-bold cursor-pointer"
                                  title={t('Sửa nhanh Hãng 3PL, AWB & Phí ship ngay trên dòng (đồng bộ cả Báo cáo 3PL)', 'Quick inline edit 3PL carrier, AWB & fee (auto-syncs 3PL report)')}
                                >
                                  3PL ✎
                                </button>
                              )}
                            </div>
                            {o.tracking_no && (
                              <div className="text-[10px] font-mono text-[#224B85]/80 truncate" title={o.tracking_no}>
                                AWB: {o.tracking_no}
                              </div>
                            )}
                            <div className="text-[11px] text-[#6e5543] leading-snug">
                              {o.require_install || (o.ktvs?.length > 0)
                                ? `KTV (${o.ktvs?.length || 0}): ${tr(formatKtvList(o))}`
                                : t('Giao không lắp', 'Delivery only')}
                            </div>
                          </>
                        )}
                      </td>
                      <td className="py-2.5 px-2 text-center">
                        <div className="flex flex-col items-center gap-1">
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            o.status === 'Merged' ? 'bg-purple-100 text-purple-900' :
                            o.status === 'Cancelled' ? 'bg-red-50 text-[#9A2B26]' :
                            o.status === 'Done' ? 'bg-emerald-50 text-[#234E36]' :
                            o.status === 'In Transit' ? 'bg-blue-50 text-[#224B85]' : 'bg-amber-50 text-amber-800'
                          }`}>
                            {tr(o.status)}
                          </span>
                          {Array.isArray(o.warranties) && o.warranties.length > 0 && (
                            <div className="flex flex-wrap justify-center gap-1">
                              {o.warranties.map((w: any) => {
                                const done = w.status === 'Resolved' || w.status === 'Closed';
                                return (
                                  <button
                                    type="button"
                                    key={w.id || w.ticket_no}
                                    onClick={() => window.open(`/#warranty?sub=warranty&ticket=${encodeURIComponent(w.ticket_no)}`, '_blank', 'noopener')}
                                    className={`px-1.5 py-0.5 rounded border text-[9px] font-bold inline-flex items-center gap-0.5 cursor-pointer hover:opacity-85 ${
                                      done
                                        ? 'bg-emerald-50 text-[#234E36] border-emerald-200'
                                        : 'bg-rose-50 text-[#9A2B26] border-rose-200'
                                    }`}
                                    title={`${w.ticket_no} • ${w.product_name || ''} • ${w.status} (Cấp ${w.service_level || 'C1'})`}
                                  >
                                    <ShieldCheck className="w-2.5 h-2.5 shrink-0" />
                                    {done ? t('Đã BH', 'Warr. Done') : t('Đang BH', 'In Warr.')} {w.ticket_no}
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap space-x-1">
                        {canManageOrders && (
                          <button
                            onClick={() => openEditOrder(o)}
                            className="p-1.5 rounded bg-white border border-[#D6BCA5] text-[#3B281A] hover:bg-[#F8F4EC] cursor-pointer align-middle"
                            title={t('Sửa đơn hàng (điểm lấy hàng, sản phẩm, km, 3PL, KTV)', 'Edit order (pickup WH, items, km, 3PL, techs)')}
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {canDeleteOrders && (
                          <button
                            onClick={() => deleteOrder(o)}
                            className="p-1.5 rounded bg-red-50 border border-red-200 text-[#9A2B26] hover:bg-red-100 cursor-pointer align-middle"
                            title={t('Xóa đơn hàng', 'Delete order')}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {canManageOrders && (
                          <button
                            onClick={() => genXk(o)}
                            className="px-2 py-1 rounded bg-[#F8F4EC] border border-[#D6BCA5] text-[#3B281A] hover:bg-[#efe6d8] text-[11px] font-semibold cursor-pointer align-middle"
                            title={t('Tạo phiếu xuất kho Toàn Nhất 9005', 'Generate Toàn Nhất 9005 Outbound Slip')}
                          >
                            <FileOutput className="w-3 h-3 inline mr-0.5" /> XK 9005
                          </button>
                        )}
                        {o.handovers?.length > 0 ? (
                          <button
                            onClick={() => openOrCreateHandoverForOrder(o)}
                            className={`px-2 py-1 rounded text-[11px] font-semibold cursor-pointer align-middle ${
                              o.handovers[0].status === 'Completed'
                                ? 'bg-emerald-50 border border-[#234E36] text-[#234E36] hover:bg-emerald-100'
                                : 'bg-amber-50 border border-amber-400 text-amber-900 hover:bg-amber-100'
                            }`}
                            title={t('Mở biên bản đã tạo', 'Open existing handover')}
                          >
                            {o.handovers[0].status === 'Completed' ? '✓ ' : ''}{o.handovers[0].doc_no}
                          </button>
                        ) : canHandover ? (
                          <button
                            onClick={() => genHandover(o, o.require_install ? 'BM-01' : 'BM-05')}
                            className="px-2 py-1 rounded bg-[#234E36] text-white hover:bg-[#1b3d2a] text-[11px] font-semibold cursor-pointer align-middle"
                          >
                            + {o.require_install ? 'BM-01' : 'BM-05'}
                          </button>
                        ) : (
                          <span className="text-[10px] text-[#6e5543]">{t('Chưa có BB', 'No doc')}</span>
                        )}
                        {canDo(user, 'warranty', 'view') && o.invoice_no && (
                          <button
                            type="button"
                            onClick={() => window.open(`/#warranty?sub=warranty&newForInvoice=${encodeURIComponent(o.invoice_no)}`, '_blank', 'noopener')}
                            className="ml-1 px-2 py-1 rounded bg-emerald-50 border border-emerald-200 text-[#234E36] hover:bg-emerald-100 text-[10px] font-semibold cursor-pointer align-middle inline-flex items-center gap-0.5"
                            title={t('Tạo phiếu Bảo hành BM-02 tự động điền hóa đơn & sản phẩm', 'Create BM-02 Warranty Ticket prefilled with this invoice')}
                          >
                            <ShieldCheck className="w-3 h-3" /> {t('Bảo hành', 'Warranty')}
                          </button>
                        )}
                        {onNavigate && canDo(user, 'sales', 'view') && (
                          <button
                            onClick={() => onNavigate('sales', { openInvoice: o.invoice_no })}
                            className="ml-1 px-2 py-1 rounded bg-blue-50 border border-blue-200 text-[#224B85] hover:bg-blue-100 text-[10px] font-semibold cursor-pointer align-middle"
                            title={t('Xem / Ghi Customer Insight 5W+1H', 'Open 5W+1H Customer Insight')}
                          >
                            Insight
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {orders.length === 0 && (
              <div className="py-6 text-center text-xs text-[#6e5543]">
                {q.trim()
                  ? t(`Chưa có đơn điều phối khớp "${q.trim()}" (kiểm tra bảng Báo cáo 3PL bên dưới để đẩy sang Điều phối).`, `No dispatch order matching "${q.trim()}" (check 3PL Report below to push to Dispatch).`)
                  : t('Không có đơn hàng nào.', 'No orders found.')}
              </div>
            )}
            {orders.length < totalOrders && (
              <div className="p-3 bg-[#FAF7F2] border-t border-[#E6DDD1] flex items-center justify-between text-xs">
                <span className="text-[#6e5543]">{t('Đang hiển thị', 'Showing')} <strong>{orders.length}</strong> / {totalOrders} {t('đơn hàng', 'orders')}</span>
                <button
                  disabled={loadingMoreOrders}
                  onClick={() => loadOrders(orders.length, true)}
                  className="px-4 py-1.5 rounded-lg bg-[#3B281A] text-white font-semibold hover:bg-[#563C28] cursor-pointer disabled:opacity-60"
                >
                  {loadingMoreOrders ? t('Đang tải...', 'Loading...') : `${t('Tải thêm', 'Load')} ${Math.min(ORDER_PAGE_SIZE, totalOrders - orders.length)} ${t('đơn cũ', 'more orders')}`}
                </button>
              </div>
            )}
          </div>
          )}

          {/* Direct SlipDetailModal so clicking any invoice_no ALWAYS pops up even in "Chỉ Đơn hàng" mode */}
          {embeddedOpenSlipNo && (
            <Suspense fallback={null}>
              <SlipDetailModal
                slipNo={embeddedOpenSlipNo}
                canEdit={canManageOrders || canDo(user, 'delivery3pl', 'update')}
                onClose={() => setEmbeddedOpenSlipNo(null)}
                onPushToDispatch={async (slipNo) => {
                  try {
                    const res = await apiSend(`/api/delivery-tracking/${encodeURIComponent(slipNo)}/push-to-dispatch`, 'POST', {});
                    onToast(res?.already_existed ? t(`Đơn ${slipNo} đã có trong Điều phối.`, `Order ${slipNo} is already in Dispatch.`) : t(`Đã đẩy đơn ${slipNo} sang Điều phối!`, `Pushed ${slipNo} to Dispatch!`));
                    loadOrders(0, false);
                  } catch (e: any) {
                    onToast(e.message, 'err');
                  }
                }}
                onChanged={() => loadOrders(0, false)}
                onNavigate={onNavigate}
                onToast={onToast}
              />
            </Suspense>
          )}

          {/* Embedded 3PL Delivery Tracking Report (synced live with unified search) */}
          {canView3pl && unifiedMode !== 'orders' && (
            <Suspense fallback={<div className="bg-white rounded-xl border border-[#E6DDD1] p-6 text-center text-xs text-[#6e5543]">{t('Đang tải Báo cáo 3PL...', 'Loading 3PL Report...')}</div>}>
              <DeliveryTrackingView
                user={user}
                onToast={onToast}
                onNavigate={onNavigate}
                embedded
                externalSearchQ={q}
                onOrderSynced={() => loadOrders(0, false)}
              />
            </Suspense>
          )}
        </>
      ) : (
        /* HANDOVERS (BM-01 / BM-05 Vertical List Table matching Orders) */
        <>
          <form onSubmit={e => { e.preventDefault(); loadHandovers(0, false); }} className="flex flex-wrap gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-4 h-4 text-[#6e5543] absolute left-3 top-2.5" />
              <input
                value={hoQ}
                onChange={e => setHoQ(e.target.value)}
                placeholder={t('Tìm Số biên bản, Mã ĐH, Khách hàng, SĐT, Địa chỉ...', 'Search Doc No., Invoice, Customer, Phone, Address...')}
                className="w-full pl-9 pr-3 py-2 rounded-lg border border-[#D6BCA5] bg-white text-xs"
              />
            </div>
            <select
              value={hoDocType}
              onChange={e => setHoDocType(e.target.value)}
              className="px-3 py-2 rounded-lg border border-[#D6BCA5] bg-white text-xs font-medium"
            >
              <option value="">{t('Tất cả loại biểu mẫu', 'All Doc Types')}</option>
              <option value="BM-01">BM-01 ({t('Bàn giao & Lắp đặt', 'Delivery & Install')})</option>
              <option value="BM-05">BM-05 ({t('Phiếu giao hàng', 'Delivery Note')})</option>
            </select>
            <select
              value={hoStatus}
              onChange={e => setHoStatus(e.target.value)}
              className="px-3 py-2 rounded-lg border border-[#D6BCA5] bg-white text-xs font-medium"
            >
              <option value="">{t('Tất cả trạng thái', 'All Statuses')}</option>
              <option value="Pending">{t('Chờ ký hiện trường (Pending)', 'Pending Sign-off')}</option>
              <option value="Completed">{t('Đã nghiệm thu (Completed)', 'Completed')}</option>
            </select>
            <button type="submit" className="px-4 py-2 rounded-lg bg-[#3B281A] text-white text-xs font-semibold cursor-pointer">
              {t('Lọc', 'Filter')}
            </button>
          </form>

          <div className="bg-white rounded-xl border border-[#E6DDD1] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="bg-[#F8F4EC] border-b border-[#E6DDD1] text-[#6e5543]">
                    <th className="py-2.5 px-3">{t('Biên bản / Ngày', 'Handover / Date')}</th>
                    <th className="py-2.5 px-3">{t('Hóa đơn & Khách hàng', 'Invoice & Customer')}</th>
                    <th className="py-2.5 px-3">{t('Địa chỉ & Sản phẩm', 'Address & Items')}</th>
                    <th className="py-2.5 px-3">{t('KTV & Nghiệm thu', 'Techs & Sign-off')}</th>
                    <th className="py-2.5 px-2 text-center">{t('Trạng thái', 'Status')}</th>
                    <th className="py-2.5 px-3 text-right">{t('Thao tác', 'Actions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F0E9DF]">
                  {handovers.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-10 text-center text-[#6e5543]">
                        {t('Chưa có biên bản bàn giao nào khớp bộ lọc.', 'No handover records match the current filters.')}
                      </td>
                    </tr>
                  ) : (() => {
                    const dupCounts = new Map<string, number>();
                    for (const row of handovers) {
                      if (!row.invoice_no) continue;
                      const k = `${row.invoice_no}::${row.doc_type}`;
                      dupCounts.set(k, (dupCounts.get(k) || 0) + 1);
                    }
                    return handovers.map(h => {
                      const isDup = Boolean(h.invoice_no && (dupCounts.get(`${h.invoice_no}::${h.doc_type}`) || 0) >= 2);
                      return (
                      <tr key={h.id} className="hover:bg-[#FAF7F2]">
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${h.doc_type === 'BM-01' ? 'bg-[#3B281A] text-white' : 'bg-[#224B85] text-white'}`}>
                              {h.doc_type}
                            </span>
                            <span className="font-mono font-bold text-[#3B281A]">{h.doc_no}</span>
                            {isDup && (
                              <span
                                className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300 text-[9px] font-bold"
                                title={t('Biên bản có cùng hóa đơn & loại biểu mẫu — có thể xóa bản trùng', 'Duplicate handover for the same invoice & form type')}
                              >
                                {t('Trùng', 'Dup')}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-[#6e5543] mt-0.5 flex items-center gap-1.5">
                            <span>{h.handover_date || (h.created_at || '').slice(0, 10) || '—'}</span>
                            {h.warehouse_code && (
                              <span className={`px-1 rounded border text-[9px] font-mono font-bold ${WAREHOUSE_BADGE[h.warehouse_code] || 'bg-gray-100 text-gray-700 border-gray-200'}`}>
                                {h.warehouse_code}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 max-w-[220px]">
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => onNavigate?.('delivery3pl', { open3plSlipNo: h.invoice_no })}
                              className="font-mono font-bold text-[#224B85] hover:underline cursor-pointer text-left"
                              title={t('Xem chi tiết POS & 3PL', 'View POS & 3PL details')}
                            >
                              {h.invoice_no || '—'}
                            </button>
                            {h.merged_invoices && (
                              <span className="px-1.5 py-0.5 rounded-full bg-purple-100 text-purple-900 text-[9px] font-bold">
                                +{h.merged_invoices.split(',').filter(Boolean).length}
                              </span>
                            )}
                          </div>
                          <div className="font-semibold text-[#3B281A] truncate">{h.customer_name || '—'}</div>
                          {h.customer_phone && <div className="text-[11px] text-[#6e5543] font-mono">{h.customer_phone}</div>}
                        </td>
                        <td className="py-2.5 px-3 max-w-[270px]">
                          <div className="text-[#3B281A] truncate" title={h.address}>{h.address || '—'}</div>
                          <div className="text-[11px] text-[#6e5543] mt-0.5 truncate">
                            <span className="font-medium text-[#3B281A]">{tr(h.install_mode || '')}</span>
                            {h.items_count > 0 && ` • ${h.items_count} ${t('món', 'items')}`}
                          </div>
                          {h.items_summary && (
                            <div className="text-[10px] text-[#6e5543] truncate" title={pSummary(h.items_summary)}>
                              {pSummary(h.items_summary)}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 max-w-[220px]">
                          <div className="text-[11px] text-[#3B281A] leading-snug">
                            <strong>KTV ({h.ktvs?.length || 0}):</strong> {tr(formatKtvList(h))}
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px]">
                            {h.has_signature ? <span className="text-[#234E36] font-semibold">✓ {t('Đã ký', 'Signed')}</span> : null}
                            {h.has_photos ? <span className="text-[#224B85] font-semibold">📷 {t('Có ảnh', 'Photos')}</span> : null}
                            {h.csat_rating > 0 && (
                              <span className="inline-flex items-center gap-0.5 text-amber-600 font-semibold">
                                <Star className="w-3 h-3 fill-amber-500" /> {h.csat_rating}/5
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-2.5 px-2 text-center whitespace-nowrap">
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${h.status === 'Completed' ? 'bg-emerald-50 text-[#234E36]' : 'bg-amber-50 text-amber-800'}`}>
                            {h.status === 'Completed' ? t('Đã nghiệm thu', 'Completed') : t('Chờ ký hiện trường', 'Pending Sign-off')}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-right whitespace-nowrap space-x-1.5">
                          <button
                            onClick={() => { ensureStaffLoaded(); setActiveHandover(h); }}
                            className="px-2.5 py-1.5 rounded-lg bg-[#234E36] text-white text-[11px] font-semibold inline-flex items-center gap-1 hover:bg-[#1b3d2a] cursor-pointer align-middle"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            {!canHandover ? t('Xem', 'View') : h.status === 'Completed' ? t('Xem / Sửa', 'View / Edit') : t('Ký BB', 'Sign')}
                          </button>
                          <button
                            onClick={() => printHandover(h)}
                            className="p-1.5 rounded-lg border border-[#D6BCA5] text-[#3B281A] hover:bg-[#F8F4EC] cursor-pointer align-middle"
                            title={t('In bản A4 PDF', 'Print A4 PDF')}
                          >
                            <Printer className="w-3.5 h-3.5" />
                          </button>
                          {canDeleteOrders && (
                            <button
                              type="button"
                              disabled={deletingHandoverId === h.id}
                              onClick={() => deleteHandover(h)}
                              className="p-1.5 rounded-lg border border-red-200 text-red-700 hover:bg-red-50 cursor-pointer align-middle disabled:opacity-45"
                              title={t('Xóa biên bản (nếu bị trùng)', 'Delete handover (duplicate cleanup)')}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </td>
                      </tr>
                      );
                    });
                  })()}
                </tbody>
              </table>
            </div>
            {handovers.length < totalHandovers && (
              <div className="p-3 bg-[#FAF7F2] border-t border-[#E6DDD1] flex items-center justify-between text-xs">
                <span className="text-[#6e5543]">{t('Đang hiển thị', 'Showing')} <strong>{handovers.length}</strong> / {totalHandovers} {t('biên bản', 'handovers')}</span>
                <button
                  disabled={loadingMoreHandovers}
                  onClick={() => loadHandovers(handovers.length, true)}
                  className="px-4 py-1.5 rounded-lg bg-[#3B281A] text-white font-semibold hover:bg-[#563C28] cursor-pointer disabled:opacity-60"
                >
                  {loadingMoreHandovers ? t('Đang tải...', 'Loading...') : `${t('Tải thêm', 'Load')} ${Math.min(HANDOVER_PAGE_SIZE, totalHandovers - handovers.length)} ${t('biên bản cũ', 'more')}`}
                </button>
              </div>
            )}
          </div>
        </>
      )}

      {/* Handover Mobile Modal (lazy-loaded on-demand) */}
      {activeHandover && (
        <Suspense fallback={null}>
          <HandoverModal
            handover={activeHandover}
            staffList={staff}
            readOnly={!canHandover}
            onStaffAdded={s => setStaff(prev => [...prev.filter(x => x.emp_code !== s.emp_code), s])}
            onClose={() => setActiveHandover(null)}
            onSaved={() => { onToast(t('Đã lưu biên bản & tự động đồng bộ KTV + trạng thái đơn hàng!', 'Saved handover & synced techs + order status!')); loadData(); }}
            onPrint={h => onPrint({ type: 'HANDOVER', data: h })}
            onDelete={canDeleteOrders ? deleteHandover : undefined}
          />
        </Suspense>
      )}

      {/* Merge Orders Modal (lazy-loaded on-demand) */}
      {showMergeOrders && (
        <Suspense fallback={null}>
          <MergeModal
            mode="orders"
            rows={orders}
            onClose={() => setShowMergeOrders(false)}
            onMerged={() => loadData()}
            onToast={onToast}
          />
        </Suspense>
      )}

      {/* Edit & Create Order Modals (lazy-loaded on-demand) */}
      {(editingOrder || showNewOrder) && (
        <Suspense fallback={null}>
          <OrderFormModals
            editProps={{
              editingOrder,
              setEditingOrder,
              savingEdit,
              submitEditOrder,
              unmergingOrderId,
              unmergeChildOrder,
              editSkuSearch,
              searchEditSku,
              editSkuResults,
              addSkuToEditOrder,
              staff,
              setStaff,
            }}
            newProps={{
              open: showNewOrder,
              onClose: () => setShowNewOrder(false),
              newOrder,
              setNewOrder,
              savingNew,
              submitNewOrder,
              posMatches,
              posHintSummary,
              searchPosForOrder,
              applyPosSlipToNewOrder,
              skuSearch,
              searchSku,
              skuResults,
              addSkuToOrder,
              requiresTwoKtv,
              staff,
              setStaff,
            }}
          />
        </Suspense>
      )}
    </div>
  );
}
