import React, { useEffect, useMemo, useState } from 'react';
import { ArrowUpRight, ExternalLink, Receipt, Search, TrendingUp, X } from 'lucide-react';
import { apiGet, fmtNum, fmtVnd } from '../api';
import { useI18n } from '../i18n';

export interface SlipDrillQuery {
  store?: 'ALL' | '3001' | '1001';
  granularity: 'week' | 'month' | 'quarter' | 'year';
  period: string;
  filterType: string;
  filterValue: string;
  title: string;
}

interface Props {
  query: SlipDrillQuery;
  onClose: () => void;
  onOpenSlipDetail?: (slipNo: string) => void;
  onJumpToMargin?: (granularity: 'week' | 'month' | 'quarter' | 'year', period: string) => void;
  onToast: (msg: string, tone?: 'ok' | 'err') => void;
}

const PAY_BADGE: Record<string, { label: string; cls: string }> = {
  credit: { label: 'Credit', cls: 'bg-blue-50 text-[#224B85] border-blue-200' },
  bank: { label: 'Bank', cls: 'bg-emerald-50 text-[#234E36] border-emerald-200' },
  cash: { label: 'Cash', cls: 'bg-amber-50 text-amber-900 border-amber-200' },
  receivable: { label: 'Receivable', cls: 'bg-purple-50 text-purple-900 border-purple-200' },
  momo: { label: 'MoMo', cls: 'bg-pink-50 text-pink-900 border-pink-200' },
  vnpay: { label: 'VNPay', cls: 'bg-sky-50 text-sky-900 border-sky-200' },
};

export default function SalesOverviewSlipsModal({ query, onClose, onOpenSlipDetail, onJumpToMargin, onToast }: Props) {
  const { t } = useI18n();
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [searchQ, setSearchQ] = useState('');
  const [limit, setLimit] = useState(100);

  useEffect(() => {
    let active = true;
    setLoading(true);
    const qs = new URLSearchParams({
      granularity: query.granularity,
      period: query.period,
      filter_type: query.filterType,
      filter_value: query.filterValue,
      limit: String(limit),
    });
    if (query.store && query.store !== 'ALL') qs.set('store', query.store);
    apiGet(`/api/sales/overview/slips?${qs.toString()}`)
      .then(res => { if (active) setData(res); })
      .catch((err: any) => onToast(err.message, 'err'))
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [query, limit, onToast]);

  const filteredSlips = useMemo(() => {
    const list = data?.slips || [];
    const q = searchQ.trim().toLowerCase();
    if (!q) return list;
    return list.filter((s: any) =>
      String(s.slip_no || '').toLowerCase().includes(q) ||
      String(s.sales_staff || '').toLowerCase().includes(q) ||
      String(s.items_summary || '').toLowerCase().includes(q) ||
      String(s.trading_dt || '').toLowerCase().includes(q)
    );
  }, [data?.slips, searchQ]);

  return (
    <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[1px] flex items-center justify-center p-3 sm:p-5">
      <div className="bg-[#FFFDF9] border border-[#DCCBB6] rounded-2xl shadow-2xl w-full max-w-5xl max-h-[88vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[#E6DAC8] bg-[#FBF7F0] flex items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Receipt className="w-4 h-4 text-[#224B85]" />
              <h3 className="text-sm sm:text-base font-extrabold text-[#3B281A]">
                {t('Danh sách Hóa đơn (POS Slips):', 'POS Slips Drill-Down:')} {query.title}
              </h3>
            </div>
            <p className="text-[11px] text-[#7A6656] mt-0.5">
              {t('Khung thời gian:', 'Timeframe:')} <b>{query.period}</b> ({query.granularity}) •{' '}
              {t('Click mã Slip có chi tiết để mở hóa đơn SKU/3PL', 'Click a linked Slip No. to inspect SKU/3PL items')}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {onJumpToMargin && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onJumpToMargin(query.granularity, query.period);
                }}
                className="px-3 py-1.5 rounded-lg bg-[#234E36] text-white text-xs font-semibold inline-flex items-center gap-1 hover:bg-[#1b3d2a] cursor-pointer"
              >
                <TrendingUp className="w-3.5 h-3.5" />
                {t('Phân tích Giá & Lợi nhuận kỳ này', 'Price & Margin for Period')}
                <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-[#6A5646] hover:bg-[#EFE6D8] cursor-pointer"
              aria-label="Close"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Summary + Search */}
        <div className="px-5 py-3 border-b border-[#EFE6D8] flex flex-wrap items-center justify-between gap-3 bg-white">
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <span className="px-2.5 py-1 rounded-lg bg-[#F4ECE0] text-[#3B281A] font-semibold">
              {t('Tổng:', 'Total:')} <b>{fmtNum(data?.total_count || 0)}</b> slips
            </span>
            <span className="px-2.5 py-1 rounded-lg bg-emerald-50 text-[#234E36] font-semibold">
              {t('Doanh thu:', 'Revenue:')} <b>{fmtVnd(data?.total_revenue || 0)}</b>
            </span>
            <span className="px-2.5 py-1 rounded-lg bg-blue-50 text-[#224B85] font-semibold">
              AOV: <b>{fmtVnd(data?.aov || 0)}</b>
            </span>
            <span className="px-2.5 py-1 rounded-lg bg-stone-100 text-[#563C28] font-semibold">
              Items: <b>{fmtNum(data?.total_items || 0)}</b>
            </span>
          </div>
          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-[#8C7A6B] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQ}
              onChange={(e) => setSearchQ(e.target.value)}
              placeholder={t('Tìm mã slip, thu ngân, sản phẩm...', 'Search slip no, staff, items...')}
              className="w-full pl-8 pr-3 py-1.5 text-xs border border-[#DCCBB6] rounded-lg bg-[#FFFDF9] focus:outline-none focus:border-[#224B85]"
            />
          </div>
        </div>

        {/* Table */}
        <div className="flex-1 overflow-auto px-5 py-2">
          {loading ? (
            <div className="py-12 text-center text-xs text-[#7A6656]">
              {t('Đang tải danh sách hóa đơn POS...', 'Loading POS slips...')}
            </div>
          ) : !filteredSlips.length ? (
            <div className="py-12 text-center text-xs text-[#7A6656]">
              {t('Không có hóa đơn phù hợp.', 'No matching slips found.')}
            </div>
          ) : (
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-[#FFFDF9] z-10">
                <tr className="border-b border-[#E6DAC8] text-[#7A6656] text-[10px] uppercase">
                  <th className="text-left py-2">{t('Mã Slip', 'Slip No.')}</th>
                  <th className="text-left py-2">{t('Thời gian', 'DateTime')}</th>
                  <th className="text-left py-2">{t('Thu ngân', 'Staff')}</th>
                  <th className="text-left py-2">{t('Thanh toán', 'Payment')}</th>
                  <th className="text-right py-2">Items</th>
                  <th className="text-right py-2">{t('Doanh thu (incl.)', 'Net (incl.)')}</th>
                  <th className="text-left py-2 pl-3">{t('Sản phẩm (nếu có detail)', 'Items Summary')}</th>
                </tr>
              </thead>
              <tbody>
                {filteredSlips.map((s: any) => {
                  const isNeg = s.div_type === 'Return' || s.div_type === 'Offset';
                  const isDel = s.div_type === 'Delete';
                  return (
                    <tr key={s.slip_no} className="border-b border-[#F3ECE0] hover:bg-[#FBF7F0]">
                      <td className="py-2 font-mono font-bold whitespace-nowrap">
                        {s.has_detail && onOpenSlipDetail ? (
                          <button
                            type="button"
                            onClick={() => onOpenSlipDetail(s.slip_no)}
                            className="text-[#224B85] hover:underline inline-flex items-center gap-1 cursor-pointer"
                            title={t('Mở chi tiết hóa đơn SKU & 3PL', 'Open SKU & 3PL slip detail')}
                          >
                            {s.slip_no} <ExternalLink className="w-3 h-3" />
                          </button>
                        ) : (
                          <span className="text-[#3B281A]">{s.slip_no}</span>
                        )}
                        {s.div_type !== 'Sales' && (
                          <span className={`ml-1.5 px-1.5 py-0.5 rounded text-[9px] font-bold ${isDel ? 'bg-rose-100 text-rose-800' : 'bg-amber-100 text-amber-900'}`}>
                            {s.div_type}
                          </span>
                        )}
                      </td>
                      <td className="py-2 font-mono text-[#563C28] whitespace-nowrap">{s.trading_dt}</td>
                      <td className="py-2 text-[#3B281A] font-medium whitespace-nowrap">{s.sales_staff || '—'}</td>
                      <td className="py-2">
                        <div className="flex flex-wrap gap-1">
                          {(s.pay_methods || []).map((pm: any) => {
                            const b = PAY_BADGE[pm.key] || { label: pm.key, cls: 'bg-stone-100 text-stone-700 border-stone-200' };
                            return (
                              <span key={pm.key} className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold ${b.cls}`}>
                                {b.label}
                              </span>
                            );
                          })}
                        </div>
                      </td>
                      <td className="py-2 text-right font-mono">{fmtNum(s.items)}</td>
                      <td className={`py-2 text-right font-mono font-bold whitespace-nowrap ${isNeg ? 'text-rose-700' : isDel ? 'text-stone-400 line-through' : 'text-[#234E36]'}`}>
                        {fmtVnd(s.net_sales_incl)}
                      </td>
                      <td className="py-2 pl-3 text-[11px] text-[#6A5646] max-w-[260px] truncate" title={s.items_summary || ''}>
                        {s.items_summary || <span className="italic text-[#A89888]">{t('Chưa nạp transaction_detail', 'No detail CSV')}</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {/* Footer */}
        {data && data.total_count > data.slips.length && (
          <div className="px-5 py-2.5 border-t border-[#E6DAC8] bg-[#FBF7F0] flex items-center justify-between text-xs">
            <span className="text-[#7A6656]">
              {t(`Đang hiển thị ${data.slips.length} / ${data.total_count} slips`, `Showing ${data.slips.length} / ${data.total_count} slips`)}
            </span>
            <button
              type="button"
              onClick={() => setLimit(l => Math.min(200, l + 100))}
              className="px-3 py-1 rounded-lg bg-[#3B281A] text-white font-semibold hover:bg-[#563C28] cursor-pointer"
            >
              {t('Tải thêm (+100)', 'Load more (+100)')}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
