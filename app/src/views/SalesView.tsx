import React, { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle, Award, BarChart3, CheckCircle2, ChevronDown, ChevronUp, ClipboardCheck, Compass, Download,
  Edit3, Lightbulb, Plus, Search, Sparkles, Star, Target, TrendingUp, UploadCloud, Users, X
} from 'lucide-react';
import { apiDownload, apiGet, apiSend, apiUpload, AuthUser, canDo, fmtNum, fmtVnd, NavIntent } from '../api';
import { useI18n } from '../i18n';
import { readSavedTab, writeSavedTab } from '../utils/tabPersistence';
import { ciLabel, FRICTION_TAG_MAP, OUTCOME_META } from '../constants/customerInsight';
import SubModuleLauncher, { SubModuleHeaderBar } from '../components/SubModuleLauncher';
import type { SalesPerfViewMode } from '../components/SalesPerformancePanel';
import type { SharedSalesTimeframe } from '../components/SalesCustomerOverviewPanel';

const CustomerInsightModal = lazy(() => import('../components/CustomerInsightModal'));
const SalesPerformancePanel = lazy(() => import('../components/SalesPerformancePanel'));
const SalesCustomerOverviewPanel = lazy(() => import('../components/SalesCustomerOverviewPanel'));
const StaffPerformancePanel = lazy(() => import('../components/StaffPerformancePanel'));
const SalesBonusPanel = lazy(() => import('../components/SalesBonusPanel'));

interface Props {
  user: AuthUser;
  onToast: (msg: string, tone?: 'ok' | 'err') => void;
  onNavigate?: (tab: string, intent?: NavIntent) => void;
  navIntent?: NavIntent | null;
  onConsumeIntent?: () => void;
}

const POST_JOURNEY_FRAMEWORK = [
  {
    stage: 'Tầng 1 — KTV / Điều phối tại hiện trường (30 giây ngay trên BM-01/05)',
    stageEn: 'Tier 1 — Field Technician / Dispatch (30s inside BM-01/05)',
    badge: 'Ops & KTV • Tại nhà khách',
    badgeEn: 'Ops & Tech • On-site',
    badgeCls: 'bg-amber-50 text-amber-900 border-amber-200',
    why: 'Dữ liệu thực tế cho thấy 12/37 đơn đang bị trống hoàn toàn và nhiều đơn thiếu ghi nhận vấn đề vì viết đoạn văn dài sau ca lắp mệt. Chuyển sang tick tag giúp tỷ lệ điền tăng lên ~100%.',
    whyEn: 'Field data shows 12/37 orders were left blank due to long free-text entry after tiring installs. Switching to structured tap-tags drives completion near 100%.',
    fields: [
      {
        name: 'Trạng thái hành trình (3 mức)',
        nameEn: '3-Level Journey Outcome',
        desc: 'Suôn sẻ / Có trở ngại nhẹ / Phát sinh sự cố — thay cho gõ "Ok, không có vấn đề phát sinh".',
        descEn: 'Smooth / Minor Friction / Incident — replaces typing repetitive "Ok, no issue" text.',
      },
      {
        name: 'Tag trở ngại chuẩn hóa (5W)',
        nameEn: 'Standardized 5W Friction Tags',
        desc: 'Chọn nhanh: Cầu thang hẹp, Không vừa CBM/tách xe, Chưa ĐK tòa nhà, Thiếu đồ nghề/khoan yếu, Giao tối vắng nhà, Sai màu.',
        descEn: '1-tap tags: Narrow Stairs, CBM Split Trip, Missing Condo Permit, Weak Drill/Tools, Off-Hours Absent, Wrong Color.',
      },
      {
        name: 'Thông số mặt bằng thực tế',
        nameEn: 'Site & Elevator Specs',
        desc: 'Có thang hàng/thang máy vừa kiện không? Tầng lầu đi bộ? Giờ cấm tải/khóa thang trưa → lưu vĩnh viễn làm dữ liệu cho đơn quay lại của tòa nhà đó.',
        descEn: 'Freight-lift fit, stair floors, midday lift-lock hours — saved as reusable building profiles for repeat condo deliveries.',
      },
      {
        name: 'Điểm đồ nghề / CBM cần phản hồi kho',
        nameEn: 'Tooling & Crew Sizing Signal',
        desc: 'Cờ báo ngay cho Dispatch nếu sản phẩm cần 4 người khiêng (Sofa 2M nhà phố) hoặc chỉ cần 1 KTV (Bàn Cherish).',
        descEn: 'Instant dispatch alert when items need 4 carriers (2m Sofa townhouse stairs) or only 1 tech (Cherish desk).',
      },
    ],
  },
  {
    stage: 'Tầng 2 — Sales chốt dữ liệu sau 24 giờ giao lắp (2 phút CSKH)',
    stageEn: 'Tier 2 — Sales 24h Post-Delivery Enrichment (2m Follow-up)',
    badge: 'Sales Team • Trong 24h sau giao',
    badgeEn: 'Sales Team • Within 24h',
    badgeCls: 'bg-blue-50 text-[#224B85] border-blue-200',
    why: 'Có 8 đơn trong danh sách ghi "Nhờ Sales hỏi thêm / Chưa giao tiếp được với khách". Nếu gắn hàng đợi Follow-up, Sales sẽ chốt trọn bức tranh hành vi và cơ hội bán tiếp.',
    whyEn: '8 delivered orders noted "Sales to check later / Could not communicate on-site". A dedicated follow-up queue closes attribution & upsell gaps.',
    fields: [
      {
        name: 'Nguồn tiếp cận chuẩn (Attribution)',
        nameEn: 'Standardized Acquisition Attribution',
        desc: 'Vãng lai Store / Instagram & Meta / Zalo OA / Giới thiệu (Referral) / B2B — thay vì chỉ ghi "không xác định".',
        descEn: 'Walk-in Store / Instagram & Meta / Zalo OA / Referral / B2B — replacing "unspecified" entries.',
      },
      {
        name: 'Mục đích & Không gian sử dụng',
        nameEn: 'Space & Commercial Purpose',
        desc: 'Nhà ở (Gia đình / Độc thân) hay Thương mại (Văn phòng / Tiệm / Airbnb) + Phong cách phối màu (Minimal, Nhật, Gỗ nâu...).',
        descEn: 'Residential (Family / Single) vs Commercial (Office / Salon / Airbnb) plus interior color/style fit.',
      },
      {
        name: 'Đối thủ khách đã cân nhắc',
        nameEn: 'Competitor Benchmark',
        desc: 'So sánh trực tiếp với Nitori, Muji, Moho, IKEA... Lý do thắng đơn (Chất liệu gỗ / Màu riêng / Khuyến mãi / Tư vấn).',
        descEn: 'Direct comparison vs Nitori, Muji, Moho, IKEA and winning drivers (wood grain, bespoke tones, promo, service).',
      },
      {
        name: 'Nhu cầu sản phẩm tiếp theo (Next-Best-Product)',
        nameEn: 'Next-Best-Product & Upsell Flag',
        desc: 'Khách vừa nhận Sofa/Bàn → gợi ý Đèn / Thảm / Đôn / Cây xanh để tạo cơ hội Repeat Order & đánh dấu Upsell High/Medium.',
        descEn: 'Sofa/Desk buyers → recommend Lamps, Poufs, Plants to spark repeat orders and tag Upsell High/Medium.',
      },
    ],
  },
  {
    stage: '6 Trường dữ liệu mới đề xuất thu thêm trên mỗi đơn hàng',
    stageEn: '6 Recommended New Data Points Per Delivery Journey',
    badge: 'Tối ưu ROI Marketing & Vận hành',
    badgeEn: 'Ops & Marketing ROI',
    badgeCls: 'bg-emerald-50 text-[#234E36] border-emerald-200',
    why: 'Kết nối thẳng Customer Insight với Báo giá Vận chuyển, Master Data (Install Level) và Marketing Lookalike:',
    whyEn: 'Connects post-delivery insights directly into Shipping Quotes, Master Data Install Levels & Marketing Lookalike campaigns:',
    fields: [
      {
        name: '1. Tổng CBM & Khối lượng kiện (Auto từ Master)',
        nameEn: '1. Auto Total CBM & Weight (from Master Data)',
        desc: 'Cảnh báo tự động nếu CBM vượt sức chứa Ahamove Van trước khi xuất Kho 9005 (loại bỏ lỗi tách 2 chuyến như đơn 3225).',
        descEn: 'Auto-alert when order CBM exceeds Ahamove Van capacity before DC 9005 dispatch (prevents split trips like order 3225).',
      },
      {
        name: '2. Khu dân cư / Tên tòa nhà chuẩn hóa',
        nameEn: '2. Normalized Condo / Building ID',
        desc: 'Gom nhóm khách ở Vinhomes, Empire City, Midtown, Sunwah Pearl để ghép tuyến giao 1 vòng nhiều đơn & xây hồ sơ quy định thang hàng từng chung cư.',
        descEn: 'Cluster Vinhomes, Empire City, Midtown, Sunwah Pearl orders for multi-drop milk-runs and reusable lift rules.',
      },
      {
        name: '3. Khung giờ giao mong muốn & Khung giờ thực tế hoàn tất',
        nameEn: '3. Promised vs Actual Completion Slot',
        desc: 'Đo độ lệch SLA (trễ do kẹt xe / tài xế hủy) để quyết định đơn nào cần Moving lên Store/Office từ hôm trước.',
        descEn: 'Measure SLA variance (traffic / driver cancels) to trigger next-morning pre-moving from DC 9005 to Store 3001.',
      },
      {
        name: '4. Ảnh không gian thực tế sau lắp (User-Generated Content)',
        nameEn: '4. Styled Post-Install Room Photo (UGC)',
        desc: 'Xin phép khách giữ lại 1 ảnh góc đẹp sau khi dọn dẹp để làm tư liệu phối cảnh thực tế cho khách sau (giải quyết tâm lý e ngại trước khi mua đèn Elia/Sofa lớn).',
        descEn: 'Capture 1 clean finished room photo (with consent) to build real-home lookbooks for hesitant lamp/sofa shoppers.',
      },
      {
        name: '5. Mức độ sẵn sàng giới thiệu / Đánh giá (NPS 1–5)',
        nameEn: '5. Referral Readiness & NPS (1–5)',
        desc: 'Phát hiện nhóm khách siêu hài lòng (Grey D, KOL @alissaho23, Phố Xinh, Vinhomes 2 căn, GreenSM) để gửi ưu đãi Referral hoặc seeding.',
        descEn: 'Spotlight delighted advocates (Grey D, @alissaho23, Phố Xinh, GreenSM) for referral perks and organic seeding.',
      },
      {
        name: '6. Trạng thái & Hạn Follow-up của Sales',
        nameEn: '6. Sales Follow-up SLA & Due Date',
        desc: 'Đảm bảo 100% đơn có yêu cầu hỗ trợ (khoan tường bù, đổi bóng đèn, hỏi feedback sau 7 ngày) không bị rơi vào quên lãng.',
        descEn: 'Ensure 100% of pending after-sales tasks (return wall-drilling, bulb adapters, 7-day check-ins) never slip through.',
      },
    ],
  },
];

export default function SalesView({ user, onToast, onNavigate, navIntent, onConsumeIntent }: Props) {
  const { lang, t, pSummary } = useI18n();
  const canCreate = canDo(user, 'sales', 'create');
  const canEdit = canDo(user, 'sales', 'update');
  const canExport = canDo(user, 'sales', 'export');

  const [subTab, setSubTabState] = useState<'overview' | 'performance' | 'staff' | 'insight' | 'bonus' | null>(() => {
    const req = navIntent?.subTab;
    if (req && ['overview', 'performance', 'staff', 'insight', 'bonus'].includes(req)) {
      return req as 'overview' | 'performance' | 'staff' | 'insight' | 'bonus';
    }
    return readSavedTab<'overview' | 'performance' | 'staff' | 'insight' | 'bonus'>('sales:subTab', ['overview', 'performance', 'staff', 'insight', 'bonus']);
  });
  const setSubTab = (v: 'overview' | 'performance' | 'staff' | 'insight' | 'bonus' | null) => {
    setSubTabState(v);
    writeSavedTab('sales:subTab', v);
  };
  const [sharedTf, setSharedTf] = useState<SharedSalesTimeframe | null>(null);
  const [showFramework, setShowFramework] = useState(false);
  const [perfInitialView, setPerfInitialView] = useState<SalesPerfViewMode | undefined>(undefined);
  const [perfIntentNonce, setPerfIntentNonce] = useState(0);
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [searchQ, setSearchQ] = useState('');
  const [outcomeFilter, setOutcomeFilter] = useState('ALL');
  const [followupFilter, setFollowupFilter] = useState('ALL');
  const [contentFilter, setContentFilter] = useState<'ALL' | 'FILLED' | 'PENDING'>('ALL');
  const [frictionFilter, setFrictionFilter] = useState('ALL');
  const [visibleLimit, setVisibleLimit] = useState(25);
  const [editingRecord, setEditingRecord] = useState<any>(null);
  const [showOrderPicker, setShowOrderPicker] = useState(false);
  const [pendingOrders, setPendingOrders] = useState<any[]>([]);
  const [orderSearchQ, setOrderSearchQ] = useState('');
  const [loadingPending, setLoadingPending] = useState(false);
  const [importing, setImporting] = useState(false);
  const [exporting, setExporting] = useState(false);

  const load = async (force = false, opts?: { silent?: boolean }) => {
    const silent = Boolean(opts?.silent);
    if (!silent) setLoading(true);
    try {
      const res = await apiGet('/api/sales/insights', { cacheMs: 30000, force });
      setData(res);
      return res;
    } catch (e: any) {
      onToast(e.message, 'err');
      return null;
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    if (subTab === 'insight' && !data) {
      load();
    }
  }, [subTab]);

  // Handle cross-module deep-links from Dashboard (`overview` / `performance`) or Dispatch (`openInvoice`)
  useEffect(() => {
    if (!navIntent) return;
    if (navIntent.subTab === 'overview') {
      setSubTab('overview');
      if (onConsumeIntent) onConsumeIntent();
      return;
    }
    if (navIntent.subTab === 'insight' && !navIntent.openInvoice) {
      setSubTab('insight');
      if (onConsumeIntent) onConsumeIntent();
      return;
    }
    if (navIntent.subTab === 'staff') {
      setSubTab('staff');
      if (onConsumeIntent) onConsumeIntent();
      return;
    }
    if (navIntent.subTab === 'bonus') {
      setSubTab('bonus');
      if (onConsumeIntent) onConsumeIntent();
      return;
    }
    if (navIntent.subTab === 'performance') {
      setSubTab('performance');
      if (navIntent.salesPerfView) {
        setPerfInitialView(navIntent.salesPerfView);
        setPerfIntentNonce(n => n + 1);
      }
      if (onConsumeIntent) onConsumeIntent();
      return;
    }
    if (!navIntent.openInvoice) return;
    const inv = String(navIntent.openInvoice).trim();
    if (onConsumeIntent) onConsumeIntent();
    setSubTab('insight');
    apiGet(`/api/sales/insights/by-invoice/${encodeURIComponent(inv)}`)
      .then((res: any) => {
        if (res?.insight) {
          setEditingRecord({
            ...res.insight,
            customer_name: res.order?.customer_name || '',
            order_address: res.order?.address || res.insight.w_where || '',
            gross_sales_vnd: res.pos_slip?.gross_sales_incl_tax || 0,
            items_summary: res.pos_slip?.items_summary || '',
          });
        } else {
          setEditingRecord({
            invoice_no: inv,
            journey_date: res?.order?.delivery_date || res?.pos_slip?.sales_day || '',
            customer_name: res?.order?.customer_name || '',
            order_address: res?.order?.address || '',
            w_where: res?.order?.address || '',
            acquisition_channel: res?.synced_channel || 'Chưa rõ',
            gross_sales_vnd: res?.pos_slip?.gross_sales_incl_tax || 0,
            items_summary: res?.pos_slip?.items_summary || '',
            friction_tags: [],
          });
        }
      })
      .catch((e: any) => onToast(e.message, 'err'));
  }, [navIntent?.nonce]);

  const openOrderPicker = async () => {
    setShowOrderPicker(true);
    setLoadingPending(true);
    try {
      setPendingOrders(await apiGet(`/api/sales/insights/pending-orders?q=${encodeURIComponent(orderSearchQ)}&limit=40`, { force: true }));
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      setLoadingPending(false);
    }
  };

  const handleMarkFollowupDone = async (item: any) => {
    try {
      await apiSend(`/api/sales/insights/${encodeURIComponent(item.invoice_no)}`, 'PUT', {
        ...item,
        sales_followup_status: 'done',
      });
      onToast(t(`Đã đánh dấu hoàn tất Follow-up đơn ${item.invoice_no}!`, `Marked follow-up done for ${item.invoice_no}!`));
      await load(true, { silent: true });
    } catch (e: any) {
      onToast(e.message, 'err');
    }
  };

  const handleImportCsv = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImporting(true);
    try {
      const res = await apiUpload('/api/sales/insights/import-csv', file);
      onToast(t(`Đã nạp CSV Customer Insight: thêm ${res.inserted}, cập nhật ${res.updated} đơn!`, `Imported Customer Insights: ${res.inserted} added, ${res.updated} updated!`));
      await load(true, { silent: true });
    } catch (err: any) {
      onToast(err.message, 'err');
    } finally {
      setImporting(false);
    }
  };

  const handleExport = async () => {
    setExporting(true);
    try {
      await apiDownload('/api/sales/insights/export', 'Benom_Sales_Customer_Insight.xlsx');
      onToast(t('Đã xuất báo cáo Excel Customer Insight!', 'Exported Customer Insight Excel!'));
    } catch (err: any) {
      onToast(err.message, 'err');
    } finally {
      setExporting(false);
    }
  };

  const filteredItems = useMemo(() => {
    const items: any[] = data?.items || [];
    const q = searchQ.trim().toLowerCase();
    return items.filter(it => {
      if (outcomeFilter !== 'ALL' && it.journey_outcome !== outcomeFilter) return false;
      if (followupFilter !== 'ALL' && it.sales_followup_status !== followupFilter) return false;
      if (contentFilter === 'FILLED' && !it.has_content) return false;
      if (contentFilter === 'PENDING' && it.has_content) return false;
      if (frictionFilter !== 'ALL' && !(it.friction_tags || []).includes(frictionFilter)) return false;
      if (!q) return true;
      return (
        String(it.invoice_no || '').toLowerCase().includes(q) ||
        String(it.customer_name || '').toLowerCase().includes(q) ||
        String(it.order_address || '').toLowerCase().includes(q) ||
        String(it.items_summary || '').toLowerCase().includes(q) ||
        String(it.w_why || '').toLowerCase().includes(q) ||
        String(it.w_how || '').toLowerCase().includes(q) ||
        String(it.ci_demographics || '').toLowerCase().includes(q) ||
        String(it.ci_occupation || '').toLowerCase().includes(q) ||
        String(it.ci_buying_behavior || '').toLowerCase().includes(q) ||
        String(it.ci_space_function || '').toLowerCase().includes(q) ||
        String(it.ci_product_review || '').toLowerCase().includes(q)
      );
    });
  }, [data?.items, searchQ, outcomeFilter, followupFilter, contentFilter, frictionFilter]);

  const stats = data?.stats || {
    total_tracked: 0, filled_count: 0, pending_fill_count: 0, coverage_pct: 0,
    smooth_count: 0, minor_friction_count: 0, incident_count: 0,
    followup_pending_count: 0, high_upsell_count: 0, total_gross_vnd: 0, avg_sentiment: 0,
  };

  const followupItems = useMemo(
    () => (data?.items || []).filter((x: any) => x.sales_followup_status === 'pending'),
    [data?.items]
  );

  const renderBarList = (title: string, rows: any[], colorCls: string) => {
    const maxC = Math.max(1, ...(rows || []).map((r: any) => r.count || 0));
    return (
      <div className="bg-white rounded-xl border border-[#E6DDD1] p-4 space-y-2.5">
        <div className="font-bold text-xs text-[#3B281A]">{title}</div>
        {(!rows || rows.length === 0) ? (
          <div className="text-[11px] text-[#6e5543] italic py-3">{t('Chưa có dữ liệu', 'No data')}</div>
        ) : (
          <div className="space-y-2">
            {rows.map((r: any) => (
              <div key={r.name} className="space-y-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-medium text-[#3B281A] truncate pr-2">{ciLabel(r.name, lang)}</span>
                  <span className="font-mono font-bold text-[#3B281A] shrink-0">
                    {r.count} {t('đơn', 'ord')}{r.revenue_vnd > 0 ? ` • ${fmtNum(Math.round(r.revenue_vnd / 1e6))}M` : ''}
                  </span>
                </div>
                <div className="h-2 rounded-full bg-[#F8F4EC] overflow-hidden">
                  <div className={`h-full rounded-full ${colorCls}`} style={{ width: `${Math.max(6, Math.round((r.count / maxC) * 100))}%` }} />
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  };

  const salesTiles = useMemo(() => [
    {
      id: 'overview',
      labelVi: 'Tổng quan Khách hàng & Thanh toán',
      labelEn: 'Customer & Payment Overview',
      descVi: 'Khách hàng, Slips, AOV, UPT, hình thức thanh toán & khung giờ vàng',
      descEn: 'Customers, Slips, AOV, UPT, payment mix & peak hours',
      icon: BarChart3,
      gradient: 'bg-gradient-to-br from-[#2C64B3] to-[#1A3B6E]',
    },
    {
      id: 'performance',
      labelVi: 'Phân tích Bán hàng, Giá & Lợi nhuận',
      labelEn: 'Sales, Price & Margin Analytics',
      descVi: 'So sánh giá bán, COGS, biên lợi nhuận, GMROI & Ma trận BCG đa kỳ (Net excl. Tax)',
      descEn: 'Price, COGS, profit margin, GMROI & BCG Matrix across periods (Net excl. Tax)',
      icon: TrendingUp,
      gradient: 'bg-gradient-to-br from-[#2F6B4A] to-[#1C422D]',
    },
    {
      id: 'staff',
      labelVi: 'Hiệu suất Thu ngân / Nhân viên',
      labelEn: 'Staff / Cashier Performance',
      descVi: 'Net Sale excl. Tax theo NV, % doanh thu, KPI mục tiêu & chi tiết đơn giảm giá',
      descEn: 'Net Sale excl. Tax by staff, revenue share %, KPI targets & discount slips',
      icon: Target,
      gradient: 'bg-gradient-to-br from-[#5B4636] to-[#3B281A]',
    },
    {
      id: 'insight',
      labelVi: 'Customer Insight 5W+1H',
      labelEn: 'Customer Insight 5W+1H',
      descVi: 'Hành trình giao lắp, Pareto trở ngại & hàng đợi chăm sóc sau bán',
      descEn: 'Post-delivery 5W+1H journey, friction Pareto & follow-up queue',
      badge: data ? stats.total_tracked : undefined,
      icon: Users,
      gradient: 'bg-gradient-to-br from-[#C97B35] to-[#8F4F1B]',
    },
    {
      id: 'bonus',
      labelVi: 'Phụ cấp & Thưởng Nhân viên',
      labelEn: 'Staff Bonus & Allowance',
      descVi: 'Quy chế BEN-SAL-Bonus-v1.0: Thưởng hóa đơn (+VAT), quỹ doanh số (-VAT) & 5 biểu mẫu ACC',
      descEn: 'BEN-SAL-Bonus-v1.0: Receipt bonus (+VAT), team revenue pool (-VAT) & 5 ACC forms',
      icon: Award,
      gradient: 'bg-gradient-to-br from-[#8B4513] to-[#4A2511]',
    },
  ].filter(tile => canDo(user, `sales.${tile.id}`, 'view')), [user, data, stats.total_tracked]);

  if (!subTab) {
    return (
      <SubModuleLauncher
        title={t('Sales & Insight', 'Sales & Insight')}
        subtitle={t(
          'Chọn phân hệ con để xem phân tích khách hàng, lợi nhuận hoặc hồ sơ 5W+1H.',
          'Choose a sub-module for customer analytics, margin intelligence, or 5W+1H insights.'
        )}
        tiles={salesTiles}
        onSelect={(id) => setSubTab(id as any)}
      />
    );
  }

  return (
    <div className="space-y-4">
      <SubModuleHeaderBar
        moduleLabel={t('Sales & Insight', 'Sales & Insight')}
        currentLabel={
          subTab === 'overview'
            ? t('Tổng quan Khách hàng & Thanh toán', 'Customer & Payment Overview')
            : subTab === 'performance'
              ? t('Phân tích Bán hàng, Giá & Lợi nhuận', 'Sales, Price & Margin Analytics')
              : subTab === 'staff'
                ? t('Hiệu suất Thu ngân / Nhân viên', 'Staff / Cashier Performance')
                : subTab === 'bonus'
                  ? t('Phụ cấp & Thưởng Nhân viên', 'Staff Bonus & Allowance')
                  : 'Customer Insight 5W+1H'
        }
        onBack={() => setSubTab(null)}
        siblings={salesTiles.map(x => ({ id: x.id, label: lang === 'en' ? x.labelEn : x.labelVi }))}
        activeId={subTab}
        onSelectSibling={(id) => setSubTab(id as any)}
        rightSlot={subTab === 'insight' ? (
          <>
            {canCreate && (
              <button
                type="button"
                onClick={openOrderPicker}
                className="px-3 py-1.5 rounded-lg bg-[#3B281A] text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-[#563C28] cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" /> {t('Ghi nhận đơn đã giao', 'Log From Orders')}
              </button>
            )}
            {canExport && (
              <>
                <label className="px-3 py-1.5 rounded-lg bg-[#224B85] text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-[#1a3a68] cursor-pointer">
                  <UploadCloud className="w-3.5 h-3.5" />
                  {importing ? t('Đang nạp...', 'Importing...') : t('Nạp CSV 5W+1H', 'Import 5W+1H CSV')}
                  <input type="file" accept=".csv" className="hidden" onChange={handleImportCsv} />
                </label>
                <button
                  type="button"
                  disabled={exporting}
                  onClick={handleExport}
                  className="px-3 py-1.5 rounded-lg bg-[#234E36] text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-[#1b3d2a] cursor-pointer disabled:opacity-60"
                >
                  <Download className="w-3.5 h-3.5" />
                  {exporting ? t('Đang xuất...', 'Exporting...') : t('Xuất Excel', 'Export Excel')}
                </button>
              </>
            )}
          </>
        ) : undefined}
      />

      {/* Tab 0: Customer, Orders, Revenue, Payment & Category Overview */}
      {subTab === 'overview' && (
        <Suspense fallback={<div className="bg-white rounded-xl border border-[#E6DDD1] p-8 text-center text-xs text-[#6e5543]">{t('Đang tải Tổng quan Khách hàng & Thanh toán...', 'Loading Customer & Payment Overview...')}</div>}>
          <SalesCustomerOverviewPanel
            user={user}
            onToast={onToast}
            onNavigate={onNavigate}
            syncTimeframe={sharedTf}
            onTimeframeChange={(granularity, period, fromDate, toDate) => {
              setSharedTf(prev => (prev?.granularity === granularity && prev?.period === period && prev?.fromDate === fromDate && prev?.toDate === toDate ? prev : { granularity, period, fromDate, toDate, nonce: prev?.nonce || 0 }));
            }}
            onJumpToMargin={(granularity, period, fromDate, toDate) => {
              setSharedTf({ granularity, period, fromDate: fromDate || '', toDate: toDate || '', nonce: Date.now() });
              setSubTab('performance');
            }}
          />
        </Suspense>
      )}

      {/* Tab 1: Multi-Period Sales, Price & Margin Intelligence */}
      {subTab === 'performance' && (
        <Suspense fallback={<div className="bg-white rounded-xl border border-[#E6DDD1] p-8 text-center text-xs text-[#6e5543]">{t('Đang tải Phân tích Bán hàng & Lợi nhuận...', 'Loading Sales & Margin Analytics...')}</div>}>
          <SalesPerformancePanel
            user={user}
            onToast={onToast}
            onNavigate={onNavigate}
            initialView={perfInitialView}
            initialNonce={perfIntentNonce}
            syncTimeframe={sharedTf}
            onTimeframeChange={(granularity, period, fromDate, toDate) => {
              setSharedTf(prev => (prev?.granularity === granularity && prev?.period === period && prev?.fromDate === fromDate && prev?.toDate === toDate ? prev : { granularity, period, fromDate, toDate, nonce: prev?.nonce || 0 }));
            }}
            onJumpToOverview={(granularity, period, fromDate, toDate) => {
              setSharedTf({ granularity, period, fromDate: fromDate || '', toDate: toDate || '', nonce: Date.now() });
              setSubTab('overview');
            }}
          />
        </Suspense>
      )}

      {/* Tab 2: Standalone Staff / Cashier Performance (KPI & Discounts) */}
      {subTab === 'staff' && (
        <Suspense fallback={<div className="bg-white rounded-xl border border-[#E6DDD1] p-8 text-center text-xs text-[#6e5543]">{t('Đang tải Hiệu suất Thu ngân / Nhân viên...', 'Loading Staff Performance...')}</div>}>
          <StaffPerformancePanel user={user} onToast={onToast} />
        </Suspense>
      )}

      {/* Tab 4: Employee Bonus & Allowance (BEN-SAL-Bonus-v1.0) */}
      {subTab === 'bonus' && (
        <Suspense fallback={<div className="bg-white rounded-xl border border-[#E6DDD1] p-8 text-center text-xs text-[#6e5543]">{t('Đang tải Phụ cấp & Thưởng Nhân viên...', 'Loading Staff Bonus & Allowance...')}</div>}>
          <SalesBonusPanel user={user} onToast={onToast} />
        </Suspense>
      )}

      {/* KPI Strip + Unified Workspace (Customer Insight tab only) */}
      {subTab === 'insight' && loading && !data && (
        <div className="bg-white rounded-xl border border-[#E6DDD1] p-8 text-center text-xs text-[#6e5543]">
          {t('Đang tải dữ liệu Customer Insight 5W+1H...', 'Loading 5W+1H Customer Insight...')}
        </div>
      )}
      {subTab === 'insight' && !(loading && !data) && (
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white rounded-xl p-4 border border-[#E6DDD1]">
          <div className="text-[11px] font-medium text-[#6e5543]">{t('Độ phủ Insight Hành trình', 'Insight Coverage')}</div>
          <div className="text-2xl font-bold text-[#3B281A] mt-1">
            {stats.filled_count} / {stats.total_tracked}
            <span className="text-xs font-semibold text-[#224B85] ml-1.5">({stats.coverage_pct}%)</span>
          </div>
          <div className="text-[11px] text-[#6e5543] mt-0.5">
            {stats.pending_fill_count} {t('đơn chờ bổ sung', 'pending input')} • {t('Doanh thu', 'Sales')} {fmtVnd(stats.total_gross_vnd)}
          </div>
        </div>

        <div className="bg-white rounded-xl p-4 border border-[#E6DDD1]">
          <div className="text-[11px] font-medium text-[#6e5543] flex items-center gap-1">
            <CheckCircle2 className="w-3.5 h-3.5 text-[#234E36]" /> {t('Chất lượng Hành trình Giao lắp', 'Delivery Execution Quality')}
          </div>
          <div className="text-2xl font-bold text-[#234E36] mt-1">
            {stats.smooth_count} {t('Suôn sẻ', 'Smooth')}
          </div>
          <div className="text-[11px] text-[#6e5543] mt-0.5">
            <span className="text-amber-800 font-semibold">{stats.minor_friction_count} {t('trở ngại nhẹ', 'friction')}</span> •{' '}
            <span className="text-[#9A2B26] font-semibold">{stats.incident_count} {t('sự cố', 'incident')}</span> • ⭐ {stats.avg_sentiment}/5
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            setFollowupFilter('pending');
            setContentFilter('ALL');
            setOutcomeFilter('ALL');
            document.getElementById('ci-journeys-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }}
          className="text-left bg-white rounded-xl p-4 border border-[#E6DDD1] hover:border-[#9A2B26] transition-colors cursor-pointer"
        >
          <div className="text-[11px] font-medium text-[#6e5543] flex items-center gap-1">
            <AlertTriangle className="w-3.5 h-3.5 text-[#9A2B26]" /> {t('Hàng đợi Sales Follow-up', 'Sales Follow-up Queue')}
          </div>
          <div className="text-2xl font-bold text-[#9A2B26] mt-1">{stats.followup_pending_count} {t('đơn', 'orders')}</div>
          <div className="text-[11px] text-[#6e5543] mt-0.5">{t('Click để lọc các đơn cần hỏi thêm / hỗ trợ →', 'Click to filter follow-ups →')}</div>
        </button>

        <div className="bg-white rounded-xl p-4 border border-[#E6DDD1]">
          <div className="text-[11px] font-medium text-[#6e5543] flex items-center gap-1">
            <Target className="w-3.5 h-3.5 text-[#224B85]" /> {t('Tiềm năng Upsell / Repeat Cao', 'High Upsell & Repeat')}
          </div>
          <div className="text-2xl font-bold text-[#224B85] mt-1">{stats.high_upsell_count} {t('khách', 'accounts')}</div>
          <div className="text-[11px] text-[#6e5543] mt-0.5">{t('B2B, Airbnb, KOL & Khách quay lại nhiều lần', 'B2B, Airbnb, KOL & Loyal repeat buyers')}</div>
        </div>
      </div>
      )}

      {/* UNIFIED TAB: CUSTOMER INSIGHT 5W+1H (Analytics + Journey Log + Optimization Guide in 1 workspace) */}
      {subTab === 'insight' && (
        <div className="space-y-5">
          {/* Quick Section Jump Bar */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-[11px] font-semibold text-[#6e5543]">{t('Chuyển nhanh:', 'Jump to:')}</span>
            <button
              type="button"
              onClick={() => document.getElementById('ci-analytics-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
              className="px-2.5 py-1 rounded-lg bg-white border border-[#E6DDD1] text-[#3B281A] font-semibold hover:bg-[#F8F4EC] inline-flex items-center gap-1 cursor-pointer"
            >
              <BarChart3 className="w-3.5 h-3.5 text-[#224B85]" /> {t('1. Tổng hợp & Pareto 5W+1H', '1. Analytics & Pareto')}
            </button>
            <button
              type="button"
              onClick={() => document.getElementById('ci-journeys-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
              className="px-2.5 py-1 rounded-lg bg-white border border-[#E6DDD1] text-[#3B281A] font-semibold hover:bg-[#F8F4EC] inline-flex items-center gap-1 cursor-pointer"
            >
              <ClipboardCheck className="w-3.5 h-3.5 text-[#234E36]" /> {t(`2. Hồ sơ 5W+1H từng đơn (${stats.total_tracked})`, `2. Journey Log (${stats.total_tracked})`)}
            </button>
            <button
              type="button"
              onClick={() => {
                setShowFramework(true);
                setTimeout(() => document.getElementById('ci-framework-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 40);
              }}
              className="px-2.5 py-1 rounded-lg bg-white border border-[#E6DDD1] text-[#3B281A] font-semibold hover:bg-[#F8F4EC] inline-flex items-center gap-1 cursor-pointer"
            >
              <Lightbulb className="w-3.5 h-3.5 text-amber-600" /> {t('3. Đề xuất Tối ưu Sau Giao Lắp', '3. Optimization Guide')}
            </button>
          </div>

          {/* SECTION 1: ANALYTICS & PARETO */}
          <div id="ci-analytics-section" className="space-y-4">
          {loading && !data ? (
            <div className="p-8 text-center text-xs text-[#6e5543] bg-white rounded-xl border border-[#E6DDD1]">{t('Đang tổng hợp dữ liệu Customer Insight...', 'Loading Customer Insight analytics...')}</div>
          ) : (
            <>
              {/* Post-Purchase Quick Feedback Scorecard (Product / Sales / Marketing) */}
              <div className="bg-white rounded-xl border border-[#E6DDD1] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-bold text-sm text-[#3B281A] flex items-center gap-1.5">
                    <ClipboardCheck className="w-4 h-4 text-[#234E36]" />
                    {t('Tổng hợp Phiếu Đánh Giá Nhanh Sau Mua Hàng (Product / Sales / Marketing)', 'Post-Purchase Quick Feedback Scorecard (Product / Sales / Marketing)')}
                  </div>
                  <span className="text-[11px] text-[#6e5543]">
                    {t('Mở từng đơn bên dưới để tick phiếu khảo sát 30 giây hoặc in phiếu A5', 'Open any order below to record or print the 30s feedback card')}
                  </span>
                </div>
                <div className="grid grid-cols-2 md:grid-cols-5 gap-2.5 text-xs">
                  <div className="p-3 rounded-xl bg-[#FAF7F2] border border-[#E6DDD1]">
                    <div className="text-[10px] font-semibold text-[#6e5543]">{t('Số phiếu phản hồi', 'Feedback Responses')}</div>
                    <div className="text-xl font-extrabold text-[#3B281A] mt-0.5">{fmtNum(data?.feedback_summary?.responses || 0)}</div>
                    <div className="text-[10px] text-[#6e5543]">{t('đơn đã thu thập', 'orders surveyed')}</div>
                  </div>
                  <div className="p-3 rounded-xl bg-emerald-50/50 border border-emerald-200">
                    <div className="text-[10px] font-semibold text-[#234E36]">{t('Product Team (% Hài lòng)', 'Product Team (% Satisfied)')}</div>
                    <div className="text-xl font-extrabold text-[#234E36] mt-0.5">
                      {data?.feedback_summary?.product_pct != null ? `${data.feedback_summary.product_pct}%` : '—'}
                    </div>
                    <div className="text-[10px] text-[#6e5543]">{t('Chất lượng, màu sắc, giá trị', 'Quality, design, value')}</div>
                  </div>
                  <div className="p-3 rounded-xl bg-blue-50/50 border border-blue-200">
                    <div className="text-[10px] font-semibold text-[#224B85]">{t('Sales Team (% Hài lòng)', 'Sales Team (% Satisfied)')}</div>
                    <div className="text-xl font-extrabold text-[#224B85] mt-0.5">
                      {data?.feedback_summary?.sales_pct != null ? `${data.feedback_summary.sales_pct}%` : '—'}
                    </div>
                    <div className="text-[10px] text-[#6e5543]">{t('Tư vấn, thái độ, hẹn giao', 'Advice, attitude, comms')}</div>
                  </div>
                  <div className="p-3 rounded-xl bg-amber-50/50 border border-amber-200">
                    <div className="text-[10px] font-semibold text-amber-900">{t('Marketing & Ops (% Hài lòng)', 'Marketing & Ops (% Satisfied)')}</div>
                    <div className="text-xl font-extrabold text-amber-900 mt-0.5">
                      {data?.feedback_summary?.marketing_pct != null ? `${data.feedback_summary.marketing_pct}%` : '—'}
                    </div>
                    <div className="text-[10px] text-[#6e5543]">{t('Trưng bày, hình ảnh, giao lắp', 'Visuals, store, delivery')}</div>
                  </div>
                  <div className="p-3 rounded-xl bg-indigo-50/50 border border-indigo-200">
                    <div className="text-[10px] font-semibold text-indigo-900">{t('Sẵn sàng giới thiệu (NPS)', 'Willing to Recommend')}</div>
                    <div className="text-xl font-extrabold text-indigo-900 mt-0.5">
                      {data?.feedback_summary?.recommend_pct != null ? `${data.feedback_summary.recommend_pct}%` : '—'}
                    </div>
                    <div className="text-[10px] text-[#6e5543]">{t('Khách chọn "Có, chắc chắn"', 'Rated "Yes, definitely"')}</div>
                  </div>
                </div>
              </div>

              {/* 6 Breakdown Charts (4 existing + Gender & Age Group) */}
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                {renderBarList(t('1. Kênh Khách Hàng Tiếp Cận', '1. Acquisition Channels'), data?.by_channel, 'bg-[#224B85]')}
                {renderBarList(t('2. Không Gian Sống & Bố Trí', '2. Living & Commercial Spaces'), data?.by_housing, 'bg-[#234E36]')}
                {renderBarList(t('3. Động Lực Chốt Đơn / So Sánh', '3. Decision Drivers'), data?.by_driver, 'bg-[#3B281A]')}
                {renderBarList(t('4. Phân Khúc Khách Hàng', '4. Customer Segments'), data?.by_segment, 'bg-amber-700')}
                {renderBarList(t('5. Giới Tính Khách Hàng', '5. Customer Gender'), data?.by_gender, 'bg-[#9A2B26]')}
                {renderBarList(t('6. Nhóm Độ Tuổi Khách Hàng', '6. Customer Age Group'), data?.by_age_group, 'bg-indigo-700')}
              </div>

              {/* 5W+1H Operational Friction Pareto + Standard Fix */}
              <div className="bg-white rounded-xl border border-[#E6DDD1] overflow-hidden">
                <div className="px-4 py-3 bg-[#F8F4EC] border-b border-[#E6DDD1] flex items-center justify-between">
                  <div className="font-bold text-sm text-[#3B281A] flex items-center gap-1.5">
                    <Compass className="w-4 h-4 text-[#9A2B26]" />
                    {t('Phân Tích Trở Ngại Vận Hành (5W) & Giải Pháp Chuẩn Hóa (1H)', '5W Operational Friction Pareto & Standardized SOP Fixes')}
                  </div>
                  <span className="text-[11px] text-[#6e5543]">{t('Click thẻ để lọc các đơn gặp phải', 'Click to filter matching orders')}</span>
                </div>
                <div className="divide-y divide-[#F0E9DF]">
                  {(data?.friction_pareto || []).map((f: any) => (
                    <div key={f.code} className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 hover:bg-[#FAF7F2]">
                      <div className="space-y-1 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-red-50 text-[#9A2B26] border border-red-200">
                            {f.count} {t('đơn', 'orders')}
                          </span>
                          <span className="font-bold text-xs text-[#3B281A]">{lang === 'en' ? (f.labelEn || f.labelVi) : f.labelVi}</span>
                        </div>
                        <div className="text-xs text-[#234E36]">
                          <strong>{t('Giải pháp chuẩn hóa:', 'Standardized Fix:')}</strong> {lang === 'en' ? (f.fixEn || FRICTION_TAG_MAP.get(f.code)?.fixEn || f.fixVi) : f.fixVi}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        {(f.sample_invoices || []).map((inv: string) => (
                          <button
                            key={inv}
                            type="button"
                            onClick={() => {
                              const found = (data?.items || []).find((x: any) => x.invoice_no === inv);
                              if (found) setEditingRecord(found);
                            }}
                            className="px-2 py-1 rounded bg-[#F8F4EC] border border-[#D6BCA5] font-mono text-[11px] text-[#224B85] hover:bg-[#EFE7DC] cursor-pointer"
                          >
                            {inv}
                          </button>
                        ))}
                        <button
                          type="button"
                          onClick={() => {
                            setFrictionFilter(f.code);
                            document.getElementById('ci-journeys-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                          }}
                          className="px-2.5 py-1 rounded bg-[#3B281A] text-white text-[11px] font-semibold cursor-pointer"
                        >
                          {t('Lọc', 'Filter')} →
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Sales Follow-up Action Queue */}
              <div className="bg-white rounded-xl border border-[#E6DDD1] overflow-hidden">
                <div className="px-4 py-3 bg-[#F8F4EC] border-b border-[#E6DDD1] flex items-center justify-between">
                  <div className="font-bold text-sm text-[#3B281A] flex items-center gap-1.5">
                    <Sparkles className="w-4 h-4 text-[#224B85]" />
                    {t(`Hàng đợi Sales cần Follow-up / Bổ sung (${followupItems.length})`, `Sales Follow-up & Pending Enrichment Queue (${followupItems.length})`)}
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead>
                      <tr className="bg-[#FAF7F2] border-b border-[#E6DDD1] text-[#6e5543]">
                        <th className="py-2 px-3">{t('Hóa đơn / Khách hàng', 'Invoice / Customer')}</th>
                        <th className="py-2 px-3">{t('Sản phẩm & Giá trị', 'Items & Value')}</th>
                        <th className="py-2 px-3">{t('Hành động cần Sales xử lý', 'Follow-up Action Required')}</th>
                        <th className="py-2 px-3 text-right">{t('Thao tác', 'Actions')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F0E9DF]">
                      {followupItems.slice(0, 12).map((item: any) => (
                        <tr key={item.invoice_no} className="hover:bg-[#FAF7F2]">
                          <td className="py-2 px-3 align-top">
                            <div className="font-mono font-bold text-[#224B85]">{item.invoice_no}</div>
                            <div className="font-semibold text-[#3B281A]">{item.customer_name || '—'}</div>
                            <div className="text-[10px] text-[#6e5543]">{item.journey_date}</div>
                          </td>
                          <td className="py-2 px-3 align-top max-w-[260px]">
                            <div className="line-clamp-2 text-[#3B281A]">{item.items_summary ? pSummary(item.items_summary) : '—'}</div>
                            {item.gross_sales_vnd > 0 && <div className="text-[10px] font-semibold text-[#234E36]">{fmtVnd(item.gross_sales_vnd)}</div>}
                          </td>
                          <td className="py-2 px-3 align-top max-w-[300px]">
                            <div className="text-[#9A2B26] font-medium">{item.sales_followup_note || t('Chờ bổ sung 5W+1H & Insight', 'Pending 5W+1H')}</div>
                          </td>
                          <td className="py-2 px-3 text-right align-top whitespace-nowrap space-x-1">
                            <button
                              type="button"
                              onClick={() => setEditingRecord(item)}
                              className="px-2.5 py-1 rounded-lg bg-[#F8F4EC] border border-[#D6BCA5] text-[11px] font-semibold cursor-pointer hover:bg-[#EFE7DC]"
                            >
                              {t('Cập nhật', 'Edit')}
                            </button>
                            {canEdit && (
                              <button
                                type="button"
                                onClick={() => handleMarkFollowupDone(item)}
                                className="px-2.5 py-1 rounded-lg bg-[#234E36] text-white text-[11px] font-semibold cursor-pointer hover:bg-[#1b3d2a]"
                              >
                                ✓ {t('Xong', 'Done')}
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
          </div>

          {/* SECTION 2: JOURNEY LOG TABLE */}
          <div id="ci-journeys-section" className="space-y-3 pt-2 border-t border-[#E6DDD1]">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-bold text-sm text-[#3B281A] flex items-center gap-1.5">
                <ClipboardCheck className="w-4 h-4 text-[#234E36]" />
                {t(`Hồ sơ 5W+1H & Customer Insight từng đơn (${filteredItems.length}/${stats.total_tracked})`, `Per-Order 5W+1H & Customer Insight Log (${filteredItems.length}/${stats.total_tracked})`)}
              </h2>
            </div>
          {/* Filters Toolbar */}
          <div className="bg-white rounded-xl p-3.5 border border-[#E6DDD1] flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#6e5543] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                value={searchQ}
                onChange={e => setSearchQ(e.target.value)}
                placeholder={t('Tìm hóa đơn, khách, địa chỉ, sản phẩm, 5W...', 'Search invoice, customer, product, notes...')}
                className="pl-8 pr-7 py-1.5 rounded-lg border border-[#D6BCA5] text-xs w-64"
              />
              {searchQ && (
                <button type="button" onClick={() => setSearchQ('')} className="absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer text-[#6e5543]">
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <select value={contentFilter} onChange={e => setContentFilter(e.target.value as any)} className="px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] text-xs bg-white">
              <option value="ALL">{t('Tất cả (Đã ghi + Chờ điền)', 'All (Filled + Pending)')}</option>
              <option value="FILLED">{t('Đã có Insight 5W+1H', 'Has 5W+1H Insight')}</option>
              <option value="PENDING">{t('Trống / Chờ bổ sung', 'Blank / Pending')}</option>
            </select>

            <select value={outcomeFilter} onChange={e => setOutcomeFilter(e.target.value)} className="px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] text-xs bg-white">
              <option value="ALL">{t('Mọi trạng thái hành trình', 'All Outcomes')}</option>
              <option value="smooth">{t('Suôn sẻ', 'Smooth')}</option>
              <option value="minor_friction">{t('Có trở ngại nhẹ', 'Minor Friction')}</option>
              <option value="incident">{t('Phát sinh sự cố', 'Incident')}</option>
            </select>

            <select value={followupFilter} onChange={e => setFollowupFilter(e.target.value)} className="px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] text-xs bg-white">
              <option value="ALL">{t('Mọi Follow-up', 'All Follow-ups')}</option>
              <option value="pending">{t('Cần Sales Follow-up', 'Pending Follow-up')}</option>
              <option value="done">{t('Đã Follow-up xong', 'Completed')}</option>
            </select>

            {frictionFilter !== 'ALL' && (
              <button
                type="button"
                onClick={() => setFrictionFilter('ALL')}
                className="px-2.5 py-1 rounded-full bg-[#9A2B26] text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
              >
                {lang === 'en' ? (FRICTION_TAG_MAP.get(frictionFilter)?.labelEn || frictionFilter) : (FRICTION_TAG_MAP.get(frictionFilter)?.labelVi || frictionFilter)} <X className="w-3 h-3" />
              </button>
            )}
          </div>

          <div className="bg-white rounded-xl border border-[#E6DDD1] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="bg-[#F8F4EC] border-b border-[#E6DDD1] text-[#6e5543]">
                    <th className="py-2.5 px-3">{t('Hóa đơn & Khách hàng', 'Invoice & Customer')}</th>
                    <th className="py-2.5 px-3">{t('Hành trình 5W+1H & Sự cố', '5W+1H Journey & Friction')}</th>
                    <th className="py-2.5 px-3">{t('Chân dung Khách hàng (Insight)', 'Customer Persona & Space')}</th>
                    <th className="py-2.5 px-3">{t('Đánh giá SP & Follow-up', 'Product Review & Action')}</th>
                    <th className="py-2.5 px-3 text-right">{t('Thao tác', 'Action')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F0E9DF]">
                  {filteredItems.length === 0 ? (
                    <tr><td colSpan={5} className="py-8 text-center text-[#6e5543]">{t('Không có đơn hàng khớp bộ lọc.', 'No matching insight records.')}</td></tr>
                  ) : filteredItems.slice(0, visibleLimit).map((r: any) => {
                    const meta = OUTCOME_META[r.journey_outcome] || OUTCOME_META.pending;
                    return (
                      <tr key={r.invoice_no} className="hover:bg-[#FAF7F2]">
                        <td className="py-2.5 px-3 align-top min-w-[180px]">
                          <div className="font-mono font-bold text-[#224B85]">{r.invoice_no}</div>
                          <div className="font-bold text-[#3B281A]">{r.customer_name || '—'}</div>
                          <div className="text-[10px] text-[#6e5543]">{r.journey_date}{r.gross_sales_vnd > 0 ? ` • ${fmtVnd(r.gross_sales_vnd)}` : ''}</div>
                          <div className="text-[10px] text-[#6e5543] line-clamp-2 mt-0.5">{r.items_summary ? pSummary(r.items_summary) : r.order_address}</div>
                          <div className="mt-1 flex flex-wrap gap-1">
                            <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${meta.cls}`}>{lang === 'en' ? meta.labelEn : meta.labelVi}</span>
                            {r.upsell_potential === 'High' && (
                              <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-indigo-50 text-indigo-800 border border-indigo-200">{t('Upsell Cao', 'Upsell High')}</span>
                            )}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 align-top max-w-[290px]">
                          {r.has_content ? (
                            <div className="space-y-1">
                              <div className="text-[#3B281A] line-clamp-3 whitespace-pre-line">{r.w_why || 'Ok'}</div>
                              {r.w_how && <div className="text-[11px] text-[#234E36] line-clamp-2"><strong>How:</strong> {r.w_how}</div>}
                              {(r.friction_tags || []).length > 0 && (
                                <div className="flex flex-wrap gap-1 pt-0.5">
                                  {r.friction_tags.map((fc: string) => {
                                    const ft = FRICTION_TAG_MAP.get(fc);
                                    return (
                                      <span key={fc} className="px-1.5 py-0.5 rounded bg-red-50 text-[#9A2B26] text-[10px] font-semibold">
                                        {ft ? (lang === 'en' ? ft.labelEn : ft.labelVi) : fc}
                                      </span>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          ) : (
                            <span className="italic text-[#a38f7e]">{t('Chưa ghi nhận 5W+1H', 'Pending 5W+1H')}</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 align-top max-w-[260px]">
                          {r.has_content ? (
                            <div className="space-y-1">
                              <div className="flex flex-wrap gap-1">
                                {r.customer_gender && r.customer_gender !== 'Chưa rõ' && (
                                  <span className="px-1.5 py-0.5 rounded bg-rose-50 text-[#9A2B26] border border-rose-200 text-[10px] font-semibold">{ciLabel(r.customer_gender, lang)}</span>
                                )}
                                {r.customer_age_group && r.customer_age_group !== 'Chưa rõ' && (
                                  <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-800 border border-indigo-200 text-[10px] font-semibold">{ciLabel(r.customer_age_group, lang)}</span>
                                )}
                                {r.housing_type && r.housing_type !== 'Chưa rõ' && (
                                  <span className="px-1.5 py-0.5 rounded bg-[#F8F4EC] border border-[#E6DDD1] text-[10px] font-semibold">{ciLabel(r.housing_type, lang)}</span>
                                )}
                                {r.acquisition_channel && r.acquisition_channel !== 'Chưa rõ' && (
                                  <span className="px-1.5 py-0.5 rounded bg-blue-50 text-[#224B85] text-[10px] font-semibold">{ciLabel(r.acquisition_channel, lang)}</span>
                                )}
                              </div>
                              {r.ci_occupation && <div className="text-[11px] font-semibold text-[#3B281A] line-clamp-2">{r.ci_occupation}</div>}
                              {r.ci_space_function && <div className="text-[11px] text-[#6e5543] line-clamp-2">{r.ci_space_function}</div>}
                            </div>
                          ) : (
                            <span className="italic text-[#a38f7e]">—</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 align-top max-w-[230px]">
                          {r.ci_product_review && <div className="text-[11px] text-[#3B281A] line-clamp-2">{r.ci_product_review}</div>}
                          {r.sales_followup_status === 'pending' && (
                            <div className="mt-1 px-2 py-1 rounded bg-amber-50 border border-amber-200 text-[10px] text-amber-900">
                              <strong>Follow-up:</strong> {r.sales_followup_note}
                            </div>
                          )}
                          {r.sales_followup_status === 'done' && (
                            <div className="mt-1 text-[10px] font-semibold text-[#234E36]">✓ {t('Đã Follow-up xong', 'Follow-up Completed')}</div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right align-top whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => setEditingRecord(r)}
                            className="px-2.5 py-1 rounded-lg bg-[#F8F4EC] border border-[#D6BCA5] text-[#3B281A] text-[11px] font-semibold hover:bg-[#EFE7DC] inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Edit3 className="w-3 h-3" /> {canEdit ? t('Xem / Sửa', 'Edit') : t('Xem', 'View')}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {filteredItems.length > visibleLimit && (
              <div className="p-3 bg-[#FAF7F2] border-t border-[#E6DDD1] flex items-center justify-between text-xs">
                <span className="text-[#6e5543]">{t('Hiển thị', 'Showing')} <strong>{visibleLimit}</strong> / {filteredItems.length}</span>
                <button
                  type="button"
                  onClick={() => setVisibleLimit(v => v + 50)}
                  className="px-3 py-1 rounded-lg bg-[#3B281A] text-white font-semibold cursor-pointer"
                >
                  {t('Xem thêm', 'Load more')}
                </button>
              </div>
            )}
          </div>
          </div>

          {/* SECTION 3: POST-JOURNEY OPTIMIZATION BLUEPRINT (Collapsible inside unified tab) */}
          <div id="ci-framework-section" className="bg-white rounded-xl border border-[#E6DDD1] overflow-hidden">
            <button
              type="button"
              onClick={() => setShowFramework(s => !s)}
              className="w-full px-5 py-4 flex items-center justify-between gap-3 text-left hover:bg-[#FAF7F2] transition cursor-pointer"
            >
              <div>
                <h2 className="font-bold text-sm sm:text-base text-[#3B281A] flex items-center gap-2">
                  <Lightbulb className="w-4 h-4 text-amber-600 shrink-0" />
                  {t('Nghiên cứu & Đề xuất Tối ưu Dữ liệu Sau Mỗi Hành trình Giao Hàng & Lắp Đặt', 'Post-Delivery & Installation Insight Optimization Framework')}
                </h2>
                <p className="text-xs text-[#6e5543] mt-0.5">
                  {t(
                    'Quy trình thu thập 2 tầng (30 giây trên BM-01/05 + 2 phút từ Sales) & 6 trường dữ liệu đề xuất tối ưu ROI Marketing & Vận hành.',
                    '2-tier capture workflow (30s on BM-01/05 + 2m Sales follow-up) & 6 recommended fields to boost Marketing & Ops ROI.'
                  )}
                </p>
              </div>
              <span className="px-2.5 py-1 rounded-lg bg-[#F8F4EC] border border-[#E6DDD1] text-xs font-semibold text-[#3B281A] inline-flex items-center gap-1 shrink-0">
                {showFramework ? <><ChevronUp className="w-3.5 h-3.5" /> {t('Thu gọn', 'Collapse')}</> : <><ChevronDown className="w-3.5 h-3.5" /> {t('Mở hướng dẫn', 'Expand Guide')}</>}
              </span>
            </button>
            {showFramework && (
              <div className="px-5 pb-5 space-y-4 border-t border-[#EFE7DC] pt-4">
                <p className="text-xs text-[#6e5543] leading-relaxed">
                  {t(
                    'Phân tích trực tiếp trên 37 đơn hàng benom cho thấy 68% đã có dữ liệu nhưng phụ thuộc lớn vào nhập tay đoạn văn tự do (32% bị bỏ trống, nhiều ô phải ghi "Chưa giao tiếp / Không xác định"). Quy trình chuẩn hóa bên dưới biến mỗi chuyến giao lắp thành điểm chạm thu thập dữ liệu nhanh (30 giây ngay trên BM-01/05 + 2 phút từ Sales).',
                    'Based on benom’s 37 delivery records, decoupling fast on-site structured ticks inside BM-01/05 (30s) from 24h Sales follow-up (2m) eliminates blank entries and feeds Dispatch CBM & Master Data directly.'
                  )}
                </p>
                {POST_JOURNEY_FRAMEWORK.map((sec, idx) => (
                  <div key={idx} className="bg-[#FAF7F2] rounded-xl border border-[#E6DDD1] p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E6DDD1] pb-2">
                      <h3 className="font-bold text-sm text-[#3B281A]">{lang === 'en' ? sec.stageEn : sec.stage}</h3>
                      <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${sec.badgeCls}`}>{lang === 'en' ? sec.badgeEn : sec.badge}</span>
                    </div>
                    <div className="text-xs text-[#6e5543] italic">{lang === 'en' ? sec.whyEn : sec.why}</div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {sec.fields.map((fld, fIdx) => (
                        <div key={fIdx} className="p-3 rounded-lg bg-white border border-[#E6DDD1]">
                          <div className="font-bold text-xs text-[#224B85]">{lang === 'en' ? fld.nameEn : fld.name}</div>
                          <div className="text-xs text-[#3B281A] mt-1 leading-relaxed">{lang === 'en' ? fld.descEn : fld.desc}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Pending Orders Picker Modal (select any delivered order to log Insight) */}
      {showOrderPicker && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-3">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[85vh] flex flex-col overflow-hidden border border-[#E6DDD1]">
            <div className="px-5 py-3.5 bg-[#3B281A] text-[#F8F4EC] flex items-center justify-between">
              <div className="font-bold text-sm">{t('Chọn đơn hàng để ghi nhận Customer Insight 5W+1H', 'Pick Delivered Order to Log Customer Insight')}</div>
              <button type="button" onClick={() => setShowOrderPicker(false)} className="p-1 rounded hover:bg-white/15 cursor-pointer"><X className="w-5 h-5" /></button>
            </div>
            <div className="p-3 bg-[#F8F4EC] border-b border-[#E6DDD1] flex gap-2">
              <input
                value={orderSearchQ}
                onChange={e => setOrderSearchQ(e.target.value)}
                placeholder={t('Tìm số hóa đơn, tên khách, địa chỉ...', 'Search invoice, customer, address...')}
                className="flex-1 px-3 py-1.5 rounded-lg border border-[#D6BCA5] text-xs bg-white"
              />
              <button type="button" onClick={openOrderPicker} className="px-3 py-1.5 rounded-lg bg-[#3B281A] text-white text-xs font-semibold cursor-pointer">
                {t('Tìm', 'Search')}
              </button>
            </div>
            <div className="p-3 overflow-y-auto divide-y divide-[#F0E9DF] text-xs">
              {loadingPending ? (
                <div className="py-8 text-center text-[#6e5543]">{t('Đang tải danh sách đơn...', 'Loading orders...')}</div>
              ) : pendingOrders.length === 0 ? (
                <div className="py-8 text-center text-[#6e5543]">{t('Không tìm thấy đơn chưa có Insight.', 'No pending orders found.')}</div>
              ) : pendingOrders.map(o => (
                <div key={o.id} className="py-2.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-bold text-[#224B85]">{o.invoice_no}</span>
                      <span className="font-bold text-[#3B281A]">{o.customer_name}</span>
                      <span className="text-[10px] text-[#6e5543]">{o.delivery_date || o.order_date}</span>
                    </div>
                    <div className="text-[11px] text-[#6e5543] truncate">{o.items_summary || o.address}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setShowOrderPicker(false);
                      setEditingRecord({
                        invoice_no: o.invoice_no,
                        journey_date: o.delivery_date || o.order_date || '',
                        customer_name: o.customer_name || '',
                        order_address: o.address || '',
                        w_where: o.address || '',
                        gross_sales_vnd: o.gross_sales_incl_tax || 0,
                        items_summary: o.items_summary || '',
                        friction_tags: [],
                      });
                    }}
                    className="px-3 py-1.5 rounded-lg bg-[#234E36] text-white font-semibold shrink-0 cursor-pointer"
                  >
                    + {t('Ghi nhận', 'Log Insight')}
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Lazy Modal for full 5W+1H & Customer Insight Editor */}
      <Suspense fallback={null}>
        {editingRecord && (
          <CustomerInsightModal
            record={editingRecord}
            canEdit={canEdit}
            onClose={() => setEditingRecord(null)}
            onSaved={() => load(true, { silent: true })}
            onToast={onToast}
          />
        )}
      </Suspense>
    </div>
  );
}
