import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowUpRight, CheckCircle2, Globe, Handshake, Megaphone, Palette, Sparkles, Users
} from 'lucide-react';
import { AuthUser, canDo, NavIntent } from '../api';
import { useI18n } from '../i18n';
import { readSavedTab, writeSavedTab } from '../utils/tabPersistence';
import SubModuleLauncher, { SubModuleHeaderBar, SubModuleTile } from '../components/SubModuleLauncher';

type MktSubTab = 'campaigns' | 'briefs' | 'consignment' | 'ecom';

interface Props {
  user: AuthUser;
  onToast: (msg: string, tone?: 'ok' | 'err') => void;
  onNavigate?: (tab: string, intent?: NavIntent) => void;
  navIntent?: NavIntent | null;
  onConsumeIntent?: () => void;
}

const PILLAR_SPECS: Record<MktSubTab, {
  raci: string;
  owners: string;
  titleVi: string;
  titleEn: string;
  summaryVi: string;
  summaryEn: string;
  capabilitiesVi: string[];
  capabilitiesEn: string[];
  kpisVi: string[];
  kpisEn: string[];
  quickLinks: Array<{ labelVi: string; labelEn: string; tab: string; intent?: NavIntent }>;
}> = {
  campaigns: {
    raci: 'RACI #3',
    owners: 'MKT AM (R) · Brand Manager (A) · Sales Store (C)',
    titleVi: 'Chiến dịch & Ngân sách Marketing',
    titleEn: 'Marketing Campaigns & Budget',
    summaryVi: 'Lập kế hoạch Ads/Social/Trade Marketing theo tháng, phê duyệt ngân sách và tự động đối chiếu doanh thu POS trong khung ngày chạy để đo ROAS / ROI.',
    summaryEn: 'Plan monthly Ads, Social & Trade Marketing campaigns, approve budgets, and cross-check POS revenue to measure ROAS & ROI.',
    capabilitiesVi: [
      'Lập kế hoạch & duyệt ngân sách chiến dịch theo kênh (Meta, TikTok, Google, Trade Store 3001)',
      'Ghi nhận Spend, Traffic, Leads, CPC và tự động đối chiếu doanh thu POS cùng khung ngày',
      'Liên thông trực tiếp Đề xuất Xả hàng (Clearance RACI #5) & Đề nghị thanh toán OPEX (RACI #6)',
    ],
    capabilitiesEn: [
      'Plan & approve campaign budgets by channel (Meta, TikTok, Google, Store 3001 Trade)',
      'Track Spend, Traffic, Leads, CPC and auto-match POS revenue across campaign dates',
      'Direct handoff from Clearance proposals (RACI #5) and OPEX Payment Requests (RACI #6)',
    ],
    kpisVi: ['ROAS / ROI thực tế', 'Tỷ lệ giải ngân vs Ngân sách', 'Tỷ trọng doanh thu từ chiến dịch'],
    kpisEn: ['Actual ROAS / ROI', 'Budget Burn Rate', 'Campaign-Attributed Revenue'],
    quickLinks: [
      { labelVi: 'Mở Customer Insight 5W+1H', labelEn: 'Open Customer Insight 5W+1H', tab: 'sales', intent: { subTab: 'insight' } },
      { labelVi: 'Mở Clearance / Xả hàng (RACI #5)', labelEn: 'Open Clearance (RACI #5)', tab: 'merchandise', intent: { subTab: 'clearance' } },
      { labelVi: 'Mở Brand Admin & OPEX', labelEn: 'Open Brand Admin & OPEX', tab: 'opex' },
    ],
  },
  briefs: {
    raci: 'Brand Consistency',
    owners: 'MKT AM / Partner AM (R) · Graphic Design Senior (R) · Brand Manager (A)',
    titleVi: 'Brief Thiết kế & Brand Assets',
    titleEn: 'Creative Briefs & Brand Assets',
    summaryVi: 'Luồng giao Brief chuẩn hóa giữa Marketing / Partnership và Graphic Design, quản lý thư viện Brand Guidelines & liên kết Google Drive / Canva / Figma.',
    summaryEn: 'Standardized creative brief workflow between Marketing/Partnership and Graphic Design, with Brand Guidelines & Drive/Canva/Figma asset links.',
    capabilitiesVi: [
      'Bảng Kanban 4 bước: Brief → Đang thiết kế → Duyệt Brand Consistency → Đã bàn giao',
      'Phân loại Social 2D, Video Reels/TikTok, Banner Web, Catalogue, Bao bì & POSM Store',
      'Lưu link Google Drive / Canva / Figma (không lưu file thô vào DB để giữ tốc độ & $0 Cloud)',
    ],
    capabilitiesEn: [
      '4-stage Kanban: Brief → In Progress → Brand Consistency Review → Delivered',
      'Categorized by Social 2D, Reels/TikTok, Web Banner, Catalogue, Packaging & Store POSM',
      'Link Google Drive / Canva / Figma assets cleanly without bloating Turso Cloud DB',
    ],
    kpisVi: ['% Brief hoàn thành đúng hạn tuần', 'Số vòng chỉnh sửa trung bình', 'Tỷ lệ tuân thủ Brand Guidelines'],
    kpisEn: ['Weekly On-Time Brief Rate', 'Avg. Revision Rounds', 'Brand Consistency Score'],
    quickLinks: [
      { labelVi: 'Mở NPD & Duyệt Mẫu (Bao bì)', labelEn: 'Open NPD & Packaging Pipeline', tab: 'merchandise', intent: { subTab: 'npd' } },
      { labelVi: 'Mở Thư viện HDLR & HDBQ', labelEn: 'Open Assembly & Care Guides', tab: 'master', intent: { subTab: 'guides' } },
    ],
  },
  consignment: {
    raci: 'RACI #2',
    owners: 'Brand & Partnership AM (R) · Sales Senior (C) · ACC (I)',
    titleVi: 'Đối tác Ký gửi & Co-Branding',
    titleEn: 'Consignment & Co-Branding Partners',
    summaryVi: 'Quản lý danh sách đối tác ký gửi (gốm sứ, decor, lifestyle), % chiết khấu, lịch đảo mẫu trưng bày tại Store 3001 và đối soát doanh số bán hàng tháng.',
    summaryEn: 'Manage consignment & co-branding partners (ceramics, decor, lifestyle), commission rates, Store 3001 display rotations & monthly sales reconciliation.',
    capabilitiesVi: [
      'Hồ sơ Partner ký gửi: % chiết khấu, chu kỳ đối soát, lịch training sản phẩm cho Sales',
      'Lịch đảo mẫu trưng bày định kỳ tại Store 3001 & Store 1001 Pop-up',
      'Tự động tổng hợp bảng kê đối soát doanh số bán & tồn ký gửi từ dữ liệu ERP/POS',
    ],
    capabilitiesEn: [
      'Partner profiles: commission %, settlement cycle & Sales product training schedule',
      'Periodic display rotation calendar for Store 3001 & Store 1001 Pop-up',
      'Auto-reconciled monthly consignment sales & stock statements from ERP/POS',
    ],
    kpisVi: ['Doanh số Ký gửi / tháng', 'Vòng quay hàng trưng bày', 'Đúng hạn đối soát thanh toán'],
    kpisEn: ['Monthly Consignment Revenue', 'Display Stock Turnover', 'On-Time Partner Settlement'],
    quickLinks: [
      { labelVi: 'Mở Kho Store 3001', labelEn: 'Open Store 3001 Stock', tab: 'warehouse', intent: { subTab: 'store3001' } },
      { labelVi: 'Mở Hồ sơ Nhà Cung Cấp', labelEn: 'Open Supplier Directory', tab: 'merchandise', intent: { subTab: 'suppliers' } },
    ],
  },
  ecom: {
    raci: 'RACI #4',
    owners: 'Brand & Partnership AM (R) · Sales Store (C) · OPT AM (R)',
    titleVi: 'Đơn E-Commerce & Website',
    titleEn: 'E-Commerce & Website Orders',
    summaryVi: 'Tiếp nhận đơn Online (Website Haravan, TikTok Shop, Shopee, Instagram/Zalo), duyệt tồn kho và chuyển 1 chạm sang Điều phối / Giao hàng 3PL.',
    summaryEn: 'Intake Online orders (Website, TikTok Shop, Shopee, Social), verify store stock, and push 1-click to Operations Dispatch & 3PL Delivery.',
    capabilitiesVi: [
      'Luồng 3 bên: Partner AM duyệt đơn → Sales Store kiểm tồn & đóng gói → Operations giao 3PL/KTV',
      'Theo dõi tỷ lệ hủy đơn, thời gian xử lý đơn Online (SLA) và lý do hoàn hàng',
      'Đồng bộ nguồn tiếp cận (Attribution) về Customer Insight 5W+1H',
    ],
    capabilitiesEn: [
      '3-team flow: Partner AM approval → Store stock check & pack → Operations 3PL/Tech dispatch',
      'Track cancellation rate, Online fulfillment SLA, and return reasons',
      'Sync acquisition channel attribution into Customer Insight 5W+1H',
    ],
    kpisVi: ['Doanh thu kênh Online', 'Thời gian xử lý đơn (SLA)', 'Tỷ lệ hủy / hoàn đơn'],
    kpisEn: ['Online Channel Revenue', 'Order Fulfillment SLA', 'Cancellation / Return Rate'],
    quickLinks: [
      { labelVi: 'Mở Đơn hàng & Báo cáo 3PL', labelEn: 'Open Orders & 3PL Report', tab: 'orders', intent: { subTab: 'orders' } },
      { labelVi: 'Mở Báo giá Ship & Lắp đặt', labelEn: 'Open Shipping & Install Quote', tab: 'quote' },
    ],
  },
};

export default function BrandingMarketingView({ user, onNavigate, navIntent, onConsumeIntent }: Props) {
  const { lang, t } = useI18n();
  const [subTab, setSubTabState] = useState<MktSubTab | null>(() => {
    const s = navIntent?.subTab as MktSubTab | undefined;
    if (s && s in PILLAR_SPECS) return s;
    return readSavedTab<MktSubTab>('marketing:subTab', ['campaigns', 'briefs', 'consignment', 'ecom']);
  });
  const setSubTab = (v: MktSubTab | null) => {
    setSubTabState(v);
    writeSavedTab('marketing:subTab', v);
  };

  useEffect(() => {
    if (!navIntent?.nonce) return;
    const s = navIntent.subTab as MktSubTab | undefined;
    if (s && s in PILLAR_SPECS) {
      setSubTab(s);
      onConsumeIntent?.();
    }
  }, [navIntent?.nonce]);

  const tiles: SubModuleTile[] = useMemo(() => {
    const all: SubModuleTile[] = [
      {
        id: 'campaigns',
        labelVi: 'Chiến dịch & Ngân sách',
        labelEn: 'Campaigns & Budget',
        descVi: 'Lập kế hoạch Ads/Social/Trade MKT, duyệt ngân sách & đo ROAS đối chiếu POS (RACI #3)',
        descEn: 'Ads/Social/Trade MKT planning, budget approval & POS-matched ROAS (RACI #3)',
        icon: Megaphone,
        gradient: 'bg-gradient-to-br from-[#B55D3C] to-[#7D381F]',
        toneClass: 'bg-[#F5E8E2] text-[#8F3F24]',
      },
      {
        id: 'briefs',
        labelVi: 'Brief & Brand Assets',
        labelEn: 'Briefs & Brand Assets',
        descVi: 'Kanban giao Brief thiết kế, duyệt Brand Consistency & thư viện Drive/Canva/Figma',
        descEn: 'Creative brief Kanban, Brand Consistency review & Drive/Canva/Figma asset links',
        icon: Palette,
        gradient: 'bg-gradient-to-br from-[#7B4B94] to-[#4E2C61]',
        toneClass: 'bg-[#F1EAF5] text-[#5D3573]',
      },
      {
        id: 'consignment',
        labelVi: 'Ký gửi & Co-Branding',
        labelEn: 'Consignment Partners',
        descVi: 'Quản lý Partner ký gửi, lịch đảo mẫu trưng bày Store 3001 & đối soát doanh số (RACI #2)',
        descEn: 'Consignment partners, Store 3001 display rotations & monthly reconciliation (RACI #2)',
        icon: Handshake,
        gradient: 'bg-gradient-to-br from-[#2F6B4A] to-[#1C422D]',
        toneClass: 'bg-[#E8F1EC] text-[#234E36]',
      },
      {
        id: 'ecom',
        labelVi: 'Đơn E-Com & Website',
        labelEn: 'E-Com & Website',
        descVi: 'Tiếp nhận đơn Website/TikTok/Shopee, kiểm tồn Store & chuyển giao 3PL/KTV (RACI #4)',
        descEn: 'Website/TikTok/Shopee order intake, Store stock check & 3PL/Tech handoff (RACI #4)',
        icon: Globe,
        gradient: 'bg-gradient-to-br from-[#2C64B3] to-[#1A3B6E]',
        toneClass: 'bg-[#E8EFF8] text-[#224B85]',
      },
    ];
    return all.filter(tile => canDo(user, `marketing.${tile.id}`, 'view'));
  }, [user]);

  if (!subTab) {
    return (
      <SubModuleLauncher
        title="Branding & Marketing"
        subtitle={t(
          'Khối Thương hiệu, Marketing & Đối tác (Roadmap 30 ngày — RACI #2, #3, #4).',
          'Branding, Marketing & Partnerships (30-Day Roadmap — RACI #2, #3, #4).'
        )}
        tiles={tiles}
        onSelect={id => setSubTab(id as MktSubTab)}
      />
    );
  }

  const spec = PILLAR_SPECS[subTab];
  const currentTile = tiles.find(x => x.id === subTab);

  return (
    <div className="space-y-4">
      <SubModuleHeaderBar
        moduleLabel="Branding & Marketing"
        currentLabel={currentTile ? (lang === 'en' ? currentTile.labelEn : currentTile.labelVi) : subTab}
        onBack={() => setSubTab(null)}
        siblings={tiles.map(x => ({ id: x.id, label: lang === 'en' ? x.labelEn : x.labelVi }))}
        activeId={subTab}
        onSelectSibling={id => setSubTab(id as MktSubTab)}
      />

      <div className="bg-[#FFFDF9] border border-[#E6DDD1] rounded-[24px] p-6 sm:p-8 shadow-[0_10px_26px_-14px_rgba(59,40,26,0.14)] space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#EFE6D8] pb-5">
          <div className="space-y-1.5 max-w-2xl">
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-2.5 py-0.5 rounded-full bg-[#F3ECE1] border border-[#E6DDD1] text-[10px] font-extrabold text-[#563C28]">
                {spec.raci}
              </span>
              <span className="px-2.5 py-0.5 rounded-full bg-[#E8F1EC] text-[10px] font-bold text-[#234E36] inline-flex items-center gap-1">
                <Sparkles className="w-3 h-3" />
                {t('Roadmap 30 ngày • Sẵn sàng kích hoạt dữ liệu', '30-Day Roadmap • Ready for Data Activation')}
              </span>
            </div>
            <h2 className="text-xl sm:text-2xl font-extrabold text-[#3B281A]">
              {lang === 'en' ? spec.titleEn : spec.titleVi}
            </h2>
            <p className="text-xs sm:text-sm text-[#6E5543] leading-relaxed">
              {lang === 'en' ? spec.summaryEn : spec.summaryVi}
            </p>
          </div>

          <div className="px-3.5 py-2.5 rounded-2xl bg-[#F8F4EC] border border-[#E6DDD1] text-xs space-y-0.5">
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#8C7A6B] flex items-center gap-1">
              <Users className="w-3 h-3" /> {t('Phụ trách theo SOD', 'SOD Ownership')}
            </div>
            <div className="font-bold text-[#3B281A]">{spec.owners}</div>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <div className="bg-[#F8F4EC]/70 border border-[#EFE6D8] rounded-2xl p-4 space-y-2.5">
            <div className="text-xs font-extrabold text-[#3B281A] uppercase tracking-wide">
              {t('Nghiệp vụ & Luồng dữ liệu', 'Workflow & Data Scope')}
            </div>
            <ul className="space-y-2 text-xs text-[#4A3728]">
              {(lang === 'en' ? spec.capabilitiesEn : spec.capabilitiesVi).map((line, i) => (
                <li key={i} className="flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 text-[#234E36] shrink-0 mt-0.5" />
                  <span>{line}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="bg-[#F8F4EC]/70 border border-[#EFE6D8] rounded-2xl p-4 space-y-3 flex flex-col justify-between">
            <div className="space-y-2.5">
              <div className="text-xs font-extrabold text-[#3B281A] uppercase tracking-wide">
                {t('Chỉ số KPI cốt lõi', 'Core KPIs')}
              </div>
              <div className="flex flex-wrap gap-2">
                {(lang === 'en' ? spec.kpisEn : spec.kpisVi).map((kpi, i) => (
                  <span
                    key={i}
                    className="px-3 py-1.5 rounded-xl bg-[#FFFDF9] border border-[#E6DDD1] text-xs font-bold text-[#3B281A]"
                  >
                    {kpi}
                  </span>
                ))}
              </div>
            </div>

            {onNavigate && spec.quickLinks.length > 0 && (
              <div className="pt-3 border-t border-[#E6DDD1] space-y-2">
                <div className="text-[11px] font-bold text-[#8C7A6B]">
                  {t('Liên kết nhanh phân hệ đang hoạt động:', 'Quick jump to live connected modules:')}
                </div>
                <div className="flex flex-wrap gap-2">
                  {spec.quickLinks.map((lnk, i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() => onNavigate(lnk.tab, lnk.intent)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-[#FFFDF9] hover:bg-[#3B281A] text-[#3B281A] hover:text-[#FFFDF9] border border-[#D6BCA5] text-xs font-bold transition-colors cursor-pointer"
                    >
                      <span>{lang === 'en' ? lnk.labelEn : lnk.labelVi}</span>
                      <ArrowUpRight className="w-3.5 h-3.5" />
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
