import React from 'react';
import { AlertTriangle, GitMerge, Unlink, X } from 'lucide-react';
import { fmtVnd } from '../api';
import KtvListPicker from './KtvListPicker';
import NumberInput from './NumberInput';
import { useI18n } from '../i18n';

export const CARRIER_OPTIONS = [
  'Ahamove', 'Xanh SM', '247 Express', 'Sagawa', 'Nhất Tín Logistics',
  'Lalamove', 'Viettel Post', 'Toàn Nhất Logistics', 'Kỹ thuật Benom', 'Khách tự nhận',
];

interface EditOrderModalProps {
  editingOrder: any;
  setEditingOrder: (v: any) => void;
  savingEdit: boolean;
  submitEditOrder: (e: React.FormEvent) => void;
  unmergingOrderId: number | null;
  unmergeChildOrder: (id: number, invoiceNo: string) => void;
  editSkuSearch: string;
  searchEditSku: (q: string) => void;
  editSkuResults: any[];
  addSkuToEditOrder: (p: any) => void;
  staff: any[];
  setStaff: React.Dispatch<React.SetStateAction<any[]>>;
}

export function EditOrderModal({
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
}: EditOrderModalProps) {
  const { t, pName } = useI18n();
  if (!editingOrder) return null;

  return (
    <div className="fixed inset-0 z-40 bg-black/50 flex items-center justify-center p-3 overflow-y-auto">
      <form onSubmit={submitEditOrder} className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[92vh] flex flex-col overflow-hidden">
        <div className="px-5 py-3.5 bg-[#3B281A] text-[#F8F4EC] flex items-center justify-between">
          <div className="font-bold text-sm">{t('Cập Nhật Đơn Hàng', 'Update Order')} • {editingOrder.invoice_no}</div>
          <button type="button" onClick={() => setEditingOrder(null)} className="cursor-pointer"><X className="w-5 h-5" /></button>
        </div>
        <div className="p-5 overflow-y-auto space-y-4 text-xs">
          {/* Merged child orders banner + 1-click Unmerge */}
          {Array.isArray(editingOrder.merged_children) && editingOrder.merged_children.length > 0 && (
            <div className="bg-purple-50/70 p-3 rounded-xl border border-purple-200 space-y-2">
              <div className="font-bold text-purple-950 flex items-center gap-1.5">
                <GitMerge className="w-3.5 h-3.5 text-purple-700" />
                {t(`Các đơn phụ đã gộp vào ĐH ${editingOrder.invoice_no} (${editingOrder.merged_children.length} đơn)`, `Merged Child Orders in ${editingOrder.invoice_no} (${editingOrder.merged_children.length})`)}
              </div>
              <div className="space-y-1.5">
                {editingOrder.merged_children.map((ch: any) => (
                  <div key={ch.id} className="flex items-center justify-between gap-2 bg-white px-2.5 py-1.5 rounded-lg border border-purple-200/80">
                    <div>
                      <span className="font-mono font-bold text-purple-950">{ch.invoice_no}</span>
                      <span className="ml-2 text-[#6e5543]">
                        {ch.customer_name} • {t('Phí KH:', 'Cust. Fee:')} {fmtVnd(ch.customer_paid_fee)}
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={unmergingOrderId === ch.id}
                      onClick={() => unmergeChildOrder(ch.id, ch.invoice_no)}
                      className="px-2 py-1 rounded bg-purple-100 text-purple-900 font-semibold text-[11px] hover:bg-purple-200 cursor-pointer inline-flex items-center gap-1 disabled:opacity-50"
                    >
                      <Unlink className="w-3 h-3" /> {unmergingOrderId === ch.id ? t('Đang tách...', 'Unmerging...') : t('Tách đơn', 'Unmerge')}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Editable Products + Per-Item Pickup Warehouse (9005 / 3001 / 1001) + Moving No */}
          <div className="bg-[#FAF7F2] p-3.5 rounded-xl border border-[#D6BCA5] space-y-2">
            <div className="font-bold text-[#3B281A]">{t('Sản phẩm & Điểm lấy hàng theo từng món', 'Items & Pickup Warehouse per Item')} ({editingOrder.items?.length || 0} {t('dòng', 'items')})</div>
            <div className="relative">
              <input
                value={editSkuSearch}
                onChange={e => searchEditSku(e.target.value)}
                placeholder={t('+ Gõ tên hoặc Barcode để thêm sản phẩm vào đơn...', '+ Type product name or Barcode to add...')}
                className="w-full px-3 py-1.5 border border-[#D6BCA5] rounded-lg bg-white"
              />
              {editSkuResults.length > 0 && (
                <div className="absolute z-20 left-0 right-0 mt-1 bg-white border border-[#D6BCA5] rounded-lg shadow-lg max-h-44 overflow-y-auto">
                  {editSkuResults.map(p => (
                    <button
                      type="button"
                      key={p.barcode}
                      onClick={() => addSkuToEditOrder(p)}
                      className="w-full text-left px-3 py-2 hover:bg-[#F8F4EC] flex justify-between items-center border-b border-[#F0E9DF] cursor-pointer"
                    >
                      <div>
                        <div className="font-semibold text-[#3B281A]">{pName(p.barcode, p.name_vn, p.name_en)}</div>
                        <div className="font-mono text-[10px] text-[#6e5543]">
                          {p.barcode} • {t('Tồn:', 'Stock:')} <strong className="text-[#224B85]">9005:{p.stock_9005 ?? 0}</strong> | <strong className="text-[#3B281A]">3001:{p.stock_3001 ?? 0}</strong> | <strong className="text-[#234E36]">1001:{p.stock_1001 ?? 0}</strong>
                        </div>
                      </div>
                      <span className="text-[11px] font-bold text-[#234E36]">+ {t('Thêm', 'Add')}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {(editingOrder.items || []).map((it: any, idx: number) => (
              <div key={idx} className="flex flex-wrap items-center justify-between gap-2 bg-white px-2.5 py-2 rounded-lg border border-[#E6DDD1]">
                <div className="min-w-[160px] flex-1">
                  <span className="font-semibold text-[#3B281A]">{pName(it.barcode, it.product_name)}</span>
                  {it.orig_invoice && it.orig_invoice !== editingOrder.invoice_no && (
                    <span className="ml-1.5 px-1.5 py-0.5 rounded bg-purple-50 border border-purple-200 text-purple-800 font-mono text-[9px] font-bold">
                      Bill {it.orig_invoice}
                    </span>
                  )}
                  {it.net_weight_g >= 25000 && <span className="ml-1 px-1 py-0.5 rounded bg-red-100 text-[#9A2B26] text-[9px] font-bold">≥25kg</span>}
                </div>
                <div className="flex items-center gap-1.5">
                  <select
                    value={it.source_warehouse || '9005'}
                    onChange={e => {
                      const arr = [...editingOrder.items];
                      arr[idx] = { ...arr[idx], source_warehouse: e.target.value };
                      setEditingOrder({ ...editingOrder, items: arr });
                    }}
                    title={t('Điểm lấy hàng cho sản phẩm này', 'Pickup warehouse for this item')}
                    className="px-2 py-1 border border-[#D6BCA5] rounded bg-[#FAF7F2] font-mono text-[11px] font-bold text-[#3B281A]"
                  >
                    <option value="9005">{t('Kho 9005', 'WH 9005')}</option>
                    <option value="3001">Store 3001</option>
                    <option value="1001">Pop-up 1001</option>
                  </select>
                  <input
                    value={it.moving_no || ''}
                    onChange={e => {
                      const arr = [...editingOrder.items];
                      arr[idx] = { ...arr[idx], moving_no: e.target.value };
                      setEditingOrder({ ...editingOrder, items: arr });
                    }}
                    placeholder={t('Mã moving', 'Moving No.')}
                    className="w-20 px-2 py-1 border border-[#D6BCA5] rounded font-mono text-[11px]"
                  />
                  <NumberInput
                    min={1}
                    format={false}
                    value={it.qty}
                    onChange={v => {
                      const arr = [...editingOrder.items];
                      arr[idx] = { ...arr[idx], qty: Math.max(1, v || 1) };
                      setEditingOrder({ ...editingOrder, items: arr });
                    }}
                    className="w-12 px-1.5 py-1 border border-[#D6BCA5] rounded text-center"
                  />
                  <button
                    type="button"
                    onClick={() => setEditingOrder({ ...editingOrder, items: editingOrder.items.filter((_: any, i: number) => i !== idx) })}
                    className="text-[#9A2B26] hover:bg-red-50 p-1 rounded cursor-pointer"
                    title={t('Bỏ sản phẩm', 'Remove item')}
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>

          {editingOrder.require_install && editingOrder.requires_two_ktv && editingOrder.status !== 'Cancelled' && (
            <div className="p-3 rounded-lg bg-red-50 border border-[#9A2B26] text-[#9A2B26] flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span><strong>{t('Khóa an toàn benom (≥ 25 kg):', 'benom Safety Lock (≥ 25 kg):')}</strong> {t('Bắt buộc chọn tối thiểu 2 KTV khi đơn có lắp đặt!', 'At least 2 Technicians are required for installation!')}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="font-semibold text-[#6e5543]">{t('Trạng thái đơn', 'Order Status')}</label>
              <select value={editingOrder.status} onChange={e => setEditingOrder({ ...editingOrder, status: e.target.value })} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg bg-white font-semibold">
                <option value="New">{t('New (Mới tạo)', 'New')}</option>
                <option value="In Transit">{t('In Transit (Đang giao)', 'In Transit')}</option>
                <option value="Done">{t('Done (Hoàn tất)', 'Done')}</option>
                <option value="Cancelled">{t('Cancelled (Hủy đơn)', 'Cancelled')}</option>
              </select>
            </div>
            <div>
              <label className="font-semibold text-[#6e5543]">{t('Ngày giao thực tế / dự kiến', 'Scheduled / Delivery Date')}</label>
              <input type="date" value={editingOrder.delivery_date || ''} onChange={e => setEditingOrder({ ...editingOrder, delivery_date: e.target.value })} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg" />
            </div>
            <div>
              <label className="font-semibold text-[#6e5543]">{t('Ngày cam kết KH (OTIF)', 'Promised Date (OTIF)')}</label>
              <input type="date" value={editingOrder.promised_date || editingOrder.delivery_date || ''} onChange={e => setEditingOrder({ ...editingOrder, promised_date: e.target.value })} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg" />
            </div>
            <div>
              <label className="font-semibold text-[#6e5543]">{t('Ngày hoàn tất thực tế', 'Actual Completed Date')}</label>
              <input type="date" value={(editingOrder.completed_at || '').slice(0, 10)} onChange={e => setEditingOrder({ ...editingOrder, completed_at: e.target.value })} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg" />
            </div>
            <div>
              <label className="font-semibold text-[#6e5543]">{t('Kho xuất', 'Pickup Warehouse')}</label>
              <select value={editingOrder.source_warehouse || '9005'} onChange={e => setEditingOrder({ ...editingOrder, source_warehouse: e.target.value })} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg bg-white">
                <option value="9005">{t('9005 — Kho Toàn Nhất', '9005 — Toàn Nhất WH')}</option>
                <option value="3001">{t('3001 — Store Lê Thánh Tôn', '3001 — Lê Thánh Tôn Store')}</option>
                <option value="1001">{t('1001 — Pop-up Aeon Bình Tân', '1001 — Aeon Bình Tân Pop-up')}</option>
              </select>
            </div>
            <div>
              <label className="font-semibold text-[#6e5543]">{t('Khách hàng', 'Customer Name')}</label>
              <input value={editingOrder.customer_name || ''} onChange={e => setEditingOrder({ ...editingOrder, customer_name: e.target.value })} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg" />
            </div>
            <div>
              <label className="font-semibold text-[#6e5543]">{t('Số điện thoại', 'Phone')}</label>
              <input value={editingOrder.customer_phone || ''} onChange={e => setEditingOrder({ ...editingOrder, customer_phone: e.target.value })} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg" />
            </div>
            <div>
              <label className="font-semibold text-[#6e5543]">{t('Khu vực', 'Region')}</label>
              <input value={editingOrder.region || 'HCM'} onChange={e => setEditingOrder({ ...editingOrder, region: e.target.value })} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg" />
            </div>
            <div className="sm:col-span-3">
              <label className="font-semibold text-[#6e5543]">{t('Địa chỉ khách hàng / Giao hàng mặc định', 'Customer / Default Delivery Address')}</label>
              <input value={editingOrder.address || ''} onChange={e => setEditingOrder({ ...editingOrder, address: e.target.value })} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg" />
            </div>

            {/* Different Recipient / Gift Block */}
            <div className="sm:col-span-3 rounded-xl border border-rose-200 bg-rose-50/40 p-3 space-y-2.5">
              <label className="flex items-center gap-2 cursor-pointer font-bold text-[#3B281A]">
                <input
                  type="checkbox"
                  checked={Boolean(editingOrder.is_different_recipient)}
                  onChange={e => setEditingOrder({
                    ...editingOrder,
                    is_different_recipient: e.target.checked ? 1 : 0,
                    recipient_type: e.target.checked ? (editingOrder.recipient_type || 'PROXY') : '',
                  })}
                  className="accent-rose-700"
                />
                <span>{t('Giao cho người nhận khác / Gửi quà tặng', 'Deliver to different recipient / Gift order')}</span>
              </label>
              {Boolean(editingOrder.is_different_recipient) && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
                  <div>
                    <label className="font-semibold text-[#6e5543]">{t('Hình thức nhận', 'Recipient Type')}</label>
                    <select
                      value={editingOrder.recipient_type || 'PROXY'}
                      onChange={e => {
                        const val = e.target.value;
                        setEditingOrder({
                          ...editingOrder,
                          recipient_type: val,
                          hide_price_on_handover: val === 'GIFT' ? 1 : editingOrder.hide_price_on_handover,
                        });
                      }}
                      className="w-full mt-1 px-2.5 py-2 border border-rose-300 rounded-lg bg-white font-semibold"
                    >
                      <option value="PROXY">{t('Nhận hộ (Proxy)', 'Proxy / Authorized Recipient')}</option>
                      <option value="GIFT">{t('Quà tặng (Gift)', 'Gift Order')}</option>
                    </select>
                  </div>
                  <div>
                    <label className="font-semibold text-[#6e5543]">{t('Tên người nhận thực tế *', 'Recipient Name *')}</label>
                    <input
                      value={editingOrder.recipient_name || ''}
                      onChange={e => setEditingOrder({ ...editingOrder, recipient_name: e.target.value })}
                      placeholder={t('VD: Anh Minh / Chị Lan', 'e.g. Recipient name')}
                      className="w-full mt-1 px-2.5 py-2 border border-rose-300 rounded-lg bg-white"
                    />
                  </div>
                  <div>
                    <label className="font-semibold text-[#6e5543]">{t('SĐT người nhận', 'Recipient Phone')}</label>
                    <input
                      value={editingOrder.recipient_phone || ''}
                      onChange={e => setEditingOrder({ ...editingOrder, recipient_phone: e.target.value })}
                      placeholder="09..."
                      className="w-full mt-1 px-2.5 py-2 border border-rose-300 rounded-lg bg-white"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label className="font-semibold text-[#6e5543]">{t('Địa chỉ giao cho người nhận (nếu khác địa chỉ người mua)', 'Alternate Recipient Address (if different from buyer)')}</label>
                    <input
                      value={editingOrder.recipient_address || ''}
                      onChange={e => setEditingOrder({ ...editingOrder, recipient_address: e.target.value })}
                      placeholder={t('Nhập địa chỉ giao quà / nhận hộ...', 'Enter recipient delivery address...')}
                      className="w-full mt-1 px-2.5 py-2 border border-rose-300 rounded-lg bg-white"
                    />
                  </div>
                  {(editingOrder.recipient_type || 'PROXY') === 'GIFT' && (
                    <>
                      <div className="sm:col-span-3">
                        <label className="font-semibold text-rose-900">{t('Lời thiệp tặng (Gift Card Message)', 'Gift Card Message')}</label>
                        <textarea
                          rows={2}
                          value={editingOrder.gift_message || ''}
                          onChange={e => setEditingOrder({ ...editingOrder, gift_message: e.target.value })}
                          placeholder={t('VD: Chúc mừng tân gia! Chúc gia đình luôn ấm áp và hạnh phúc...', 'e.g. Congratulations on your new home!...')}
                          className="w-full mt-1 px-2.5 py-2 border border-rose-300 rounded-lg bg-white"
                        />
                      </div>
                      <label className="sm:col-span-3 flex items-center gap-2 text-xs font-semibold text-rose-900 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(editingOrder.hide_price_on_handover)}
                          onChange={e => setEditingOrder({ ...editingOrder, hide_price_on_handover: e.target.checked ? 1 : 0 })}
                          className="accent-rose-700"
                        />
                        <span>{t('Ẩn thông tin giá / phí trên phiếu giao quà (BM-01 / BM-05)', 'Hide price / fee info on gift delivery slip (BM-01 / BM-05)')}</span>
                      </label>
                    </>
                  )}
                </div>
              )}
            </div>
            <div>
              <label className="font-semibold text-[#6e5543]">{t('Đơn vị 3PL', '3PL Carrier')}</label>
              <select value={editingOrder.carrier || ''} onChange={e => setEditingOrder({ ...editingOrder, carrier: e.target.value })} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg bg-white">
                <option value="">{t('— Chọn 3PL —', '— Select 3PL —')}</option>
                {CARRIER_OPTIONS.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <div>
              <label className="font-semibold text-[#6e5543]">{t('Mã vận đơn (AWB)', 'Tracking / AWB')}</label>
              <input value={editingOrder.tracking_no || ''} onChange={e => setEditingOrder({ ...editingOrder, tracking_no: e.target.value })} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg font-mono" />
            </div>
            <div>
              <label className="font-semibold text-[#6e5543]">{t('Quãng đường thực tế (km)', 'Actual Distance (km)')}</label>
              <NumberInput allowDecimal min={0} value={editingOrder.distance_km || 0} onChange={v => setEditingOrder({ ...editingOrder, distance_km: v })} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg" />
            </div>
            <div>
              <label className="font-semibold text-[#6e5543]">{t('Phí 3PL thực chi (đ)', 'Actual 3PL Fee (VND)')}</label>
              <NumberInput min={0} value={editingOrder.shipping_fee_3pl || 0} onChange={v => setEditingOrder({ ...editingOrder, shipping_fee_3pl: v })} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg text-right font-semibold" />
            </div>
            <div>
              <label className="font-semibold text-[#6e5543]">{t('Phí khách thanh toán (đ)', 'Customer Paid Fee (VND)')}</label>
              <NumberInput min={0} value={editingOrder.customer_paid_fee || 0} onChange={v => setEditingOrder({ ...editingOrder, customer_paid_fee: v })} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg text-right font-semibold" />
            </div>
            <div>
              <label className="font-semibold text-[#6e5543]">{t('Trạng thái lắp đặt', 'Install Status')}</label>
              <input value={editingOrder.install_status || ''} onChange={e => setEditingOrder({ ...editingOrder, install_status: e.target.value })} placeholder={t('VD: Đã lắp & Nghiệm thu', 'e.g. Installed & Signed off')} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg" />
            </div>
          </div>

          <div className="flex flex-wrap gap-4">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={editingOrder.require_install}
                onChange={e => {
                  const checked = e.target.checked;
                  setEditingOrder({ ...editingOrder, require_install: checked, ktvs: checked ? (editingOrder.ktvs || []) : [] });
                }}
                className="accent-[#3B281A]"
              />
              <span>{t('Cần KTV benom lắp đặt', 'Requires benom Technician Install')}</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={editingOrder.is_stairs} onChange={e => setEditingOrder({ ...editingOrder, is_stairs: e.target.checked })} className="accent-[#3B281A]" />
              <span>{t('Khiêng thang bộ (K_Floor = 1.2)', 'Stair Carry (K_Floor = 1.2)')}</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={editingOrder.is_promo_free_ship} onChange={e => setEditingOrder({ ...editingOrder, is_promo_free_ship: e.target.checked })} className="accent-[#3B281A]" />
              <span>{t('Đơn Freeship khuyến mãi', 'Promo Free-ship Order')}</span>
            </label>
          </div>

          <KtvListPicker
            staff={staff}
            value={editingOrder.require_install ? (editingOrder.ktvs || []) : []}
            disabled={!editingOrder.require_install}
            disabledReason={t("Sản phẩm không cần lắp đặt / KH tự lắp đặt (không tích 'Cần KTV benom lắp đặt') — Không cần gán Kỹ thuật viên.", "No technician assignment needed when 'Requires benom Technician Install' is unchecked.")}
            onChange={ktvs => setEditingOrder({ ...editingOrder, ktvs })}
            onStaffAdded={s => setStaff(prev => [...prev.filter(x => x.emp_code !== s.emp_code), s])}
            label={`${t('Phân công Kỹ thuật viên', 'Assign Technicians')} ${editingOrder.requires_two_ktv ? t('(Tối thiểu 2 KTV)', '(Min 2 Techs)') : ''}`}
          />

          <div>
            <label className="font-semibold text-[#6e5543]">{t('Ghi chú vận hành', 'Operations Notes')}</label>
            <input value={editingOrder.notes || ''} onChange={e => setEditingOrder({ ...editingOrder, notes: e.target.value })} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg" />
          </div>
        </div>
        <div className="px-5 py-3 bg-[#F8F4EC] border-t border-[#E6DDD1] flex justify-end gap-2">
          <button type="button" onClick={() => setEditingOrder(null)} className="px-4 py-2 rounded-lg border border-[#D6BCA5] text-xs cursor-pointer">{t('Hủy', 'Cancel')}</button>
          <button disabled={savingEdit} type="submit" className="px-5 py-2 rounded-lg bg-[#234E36] text-white text-xs font-semibold hover:bg-[#1b3d2a] cursor-pointer disabled:opacity-60">
            {savingEdit ? t('Đang lưu...', 'Saving...') : t('Lưu cập nhật', 'Save Changes')}
          </button>
        </div>
      </form>
    </div>
  );
}

interface NewOrderModalProps {
  open: boolean;
  onClose: () => void;
  newOrder: any;
  setNewOrder: (v: any) => void;
  savingNew: boolean;
  submitNewOrder: (e: React.FormEvent) => void;
  posMatches: any[];
  posHintSummary: string;
  searchPosForOrder: (q: string) => void;
  applyPosSlipToNewOrder: (p: any) => void;
  skuSearch: string;
  searchSku: (q: string) => void;
  skuResults: any[];
  addSkuToOrder: (p: any) => void;
  requiresTwoKtv: boolean;
  staff: any[];
  setStaff: React.Dispatch<React.SetStateAction<any[]>>;
}

export function NewOrderModal({
  open,
  onClose,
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
}: NewOrderModalProps) {
  const { t, pName, pSummary } = useI18n();
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-40 bg-black/50 flex items-center justify-center p-3 overflow-y-auto">
      <form onSubmit={submitNewOrder} className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[92vh] flex flex-col overflow-hidden">
        <div className="px-5 py-3.5 bg-[#3B281A] text-[#F8F4EC] flex items-center justify-between">
          <div className="font-bold">{t('Tạo Đơn Giao & Lắp Đặt Mới', 'Create Delivery & Installation Order')}</div>
          <button type="button" onClick={onClose} className="cursor-pointer"><X className="w-5 h-5" /></button>
        </div>
        <div className="p-5 overflow-y-auto space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="relative">
              <label className="font-semibold text-[#6e5543]">{t('Mã hóa đơn POS (Auto-fill) *', 'POS Invoice No. (Auto-fill) *')}</label>
              <input
                required
                value={newOrder.invoice_no}
                onChange={e => searchPosForOrder(e.target.value)}
                placeholder={t('Gõ No Slip. POS (3001...)', 'Type POS Slip No. (3001...)')}
                className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg font-mono"
              />
              {posMatches.length > 0 && (
                <div className="absolute z-30 left-0 right-0 sm:w-80 mt-1 bg-white border border-[#3B281A] rounded-lg shadow-xl max-h-48 overflow-y-auto">
                  {posMatches.map(p => (
                    <button
                      type="button"
                      key={p.slip_no}
                      onClick={() => applyPosSlipToNewOrder(p)}
                      className="w-full text-left px-3 py-2 hover:bg-[#F8F4EC] border-b border-[#F0E9DF] cursor-pointer"
                    >
                      <div className="flex justify-between">
                        <span className="font-mono font-bold text-[#3B281A]">{p.slip_no}</span>
                        <span className="text-[10px] text-[#224B85] font-semibold">{p.sales_day}</span>
                      </div>
                      <div className="text-[10px] text-[#6e5543] truncate">{pSummary(p.items_summary) || t('Hóa đơn POS', 'POS Invoice')}</div>
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div>
              <label className="font-semibold text-[#6e5543]">{t('Ngày giao dự kiến', 'Estimated Delivery Date')}</label>
              <input type="date" value={newOrder.delivery_date} onChange={e => setNewOrder({ ...newOrder, delivery_date: e.target.value, promised_date: newOrder.promised_date || e.target.value })} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg" />
            </div>
            <div>
              <label className="font-semibold text-[#6e5543]">{t('Ngày cam kết KH (OTIF)', 'Promised Date (OTIF)')}</label>
              <input type="date" value={newOrder.promised_date || newOrder.delivery_date || ''} onChange={e => setNewOrder({ ...newOrder, promised_date: e.target.value })} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg" />
            </div>
            <div>
              <label className="font-semibold text-[#6e5543]">{t('Kho xuất', 'Pickup Warehouse')}</label>
              <select value={newOrder.source_warehouse} onChange={e => setNewOrder({ ...newOrder, source_warehouse: e.target.value })} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg bg-white">
                <option value="9005">{t('9005 — Kho Toàn Nhất', '9005 — Toàn Nhất WH')}</option>
                <option value="3001">{t('3001 — Store Lê Thánh Tôn', '3001 — Lê Thánh Tôn Store')}</option>
                <option value="1001">{t('1001 — Pop-up Aeon Bình Tân', '1001 — Aeon Bình Tân Pop-up')}</option>
              </select>
            </div>
            <div>
              <label className="font-semibold text-[#6e5543]">{t('Tên khách hàng *', 'Customer Name *')}</label>
              <input required value={newOrder.customer_name} onChange={e => setNewOrder({ ...newOrder, customer_name: e.target.value })} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg" />
            </div>
            <div>
              <label className="font-semibold text-[#6e5543]">{t('Số điện thoại', 'Phone')}</label>
              <input value={newOrder.customer_phone} onChange={e => setNewOrder({ ...newOrder, customer_phone: e.target.value })} placeholder="09..." className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg" />
            </div>
            <div>
              <label className="font-semibold text-[#6e5543]">{t('Quãng đường (km)', 'Distance (km)')}</label>
              <NumberInput allowDecimal min={0} value={newOrder.distance_km} onChange={v => setNewOrder({ ...newOrder, distance_km: v })} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg" />
            </div>
            <div className="sm:col-span-3">
              <label className="font-semibold text-[#6e5543]">{t('Địa chỉ khách hàng / Giao hàng mặc định', 'Customer / Default Delivery Address')}</label>
              <input value={newOrder.address} onChange={e => setNewOrder({ ...newOrder, address: e.target.value })} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg" />
            </div>

            {/* Different Recipient / Gift Block */}
            <div className="sm:col-span-3 rounded-xl border border-rose-200 bg-rose-50/40 p-3 space-y-2.5">
              <label className="flex items-center gap-2 cursor-pointer font-bold text-[#3B281A]">
                <input
                  type="checkbox"
                  checked={Boolean(newOrder.is_different_recipient)}
                  onChange={e => setNewOrder({
                    ...newOrder,
                    is_different_recipient: e.target.checked ? 1 : 0,
                    recipient_type: e.target.checked ? (newOrder.recipient_type || 'PROXY') : '',
                  })}
                  className="accent-rose-700"
                />
                <span>{t('Giao cho người nhận khác / Gửi quà tặng', 'Deliver to different recipient / Gift order')}</span>
              </label>
              {Boolean(newOrder.is_different_recipient) && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
                  <div>
                    <label className="font-semibold text-[#6e5543]">{t('Hình thức nhận', 'Recipient Type')}</label>
                    <select
                      value={newOrder.recipient_type || 'PROXY'}
                      onChange={e => {
                        const val = e.target.value;
                        setNewOrder({
                          ...newOrder,
                          recipient_type: val,
                          hide_price_on_handover: val === 'GIFT' ? 1 : (newOrder.hide_price_on_handover || 0),
                        });
                      }}
                      className="w-full mt-1 px-2.5 py-2 border border-rose-300 rounded-lg bg-white font-semibold"
                    >
                      <option value="PROXY">{t('Nhận hộ (Proxy)', 'Proxy / Authorized Recipient')}</option>
                      <option value="GIFT">{t('Quà tặng (Gift)', 'Gift Order')}</option>
                    </select>
                  </div>
                  <div>
                    <label className="font-semibold text-[#6e5543]">{t('Tên người nhận thực tế *', 'Recipient Name *')}</label>
                    <input
                      value={newOrder.recipient_name || ''}
                      onChange={e => setNewOrder({ ...newOrder, recipient_name: e.target.value })}
                      placeholder={t('VD: Anh Minh / Chị Lan', 'e.g. Recipient name')}
                      className="w-full mt-1 px-2.5 py-2 border border-rose-300 rounded-lg bg-white"
                    />
                  </div>
                  <div>
                    <label className="font-semibold text-[#6e5543]">{t('SĐT người nhận', 'Recipient Phone')}</label>
                    <input
                      value={newOrder.recipient_phone || ''}
                      onChange={e => setNewOrder({ ...newOrder, recipient_phone: e.target.value })}
                      placeholder="09..."
                      className="w-full mt-1 px-2.5 py-2 border border-rose-300 rounded-lg bg-white"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label className="font-semibold text-[#6e5543]">{t('Địa chỉ giao cho người nhận (nếu khác địa chỉ người mua)', 'Alternate Recipient Address (if different from buyer)')}</label>
                    <input
                      value={newOrder.recipient_address || ''}
                      onChange={e => setNewOrder({ ...newOrder, recipient_address: e.target.value })}
                      placeholder={t('Nhập địa chỉ giao quà / nhận hộ...', 'Enter recipient delivery address...')}
                      className="w-full mt-1 px-2.5 py-2 border border-rose-300 rounded-lg bg-white"
                    />
                  </div>
                  {(newOrder.recipient_type || 'PROXY') === 'GIFT' && (
                    <>
                      <div className="sm:col-span-3">
                        <label className="font-semibold text-rose-900">{t('Lời thiệp tặng (Gift Card Message)', 'Gift Card Message')}</label>
                        <textarea
                          rows={2}
                          value={newOrder.gift_message || ''}
                          onChange={e => setNewOrder({ ...newOrder, gift_message: e.target.value })}
                          placeholder={t('VD: Chúc mừng tân gia! Chúc gia đình luôn ấm áp và hạnh phúc...', 'e.g. Congratulations on your new home!...')}
                          className="w-full mt-1 px-2.5 py-2 border border-rose-300 rounded-lg bg-white"
                        />
                      </div>
                      <label className="sm:col-span-3 flex items-center gap-2 text-xs font-semibold text-rose-900 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(newOrder.hide_price_on_handover)}
                          onChange={e => setNewOrder({ ...newOrder, hide_price_on_handover: e.target.checked ? 1 : 0 })}
                          className="accent-rose-700"
                        />
                        <span>{t('Ẩn thông tin giá / phí trên phiếu giao quà (BM-01 / BM-05)', 'Hide price / fee info on gift delivery slip (BM-01 / BM-05)')}</span>
                      </label>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>

          {posHintSummary && (
            <div className="px-3 py-2 rounded-lg bg-blue-50 border border-blue-200 text-[#224B85] text-[11px]">
              <strong>{t('Gợi ý từ hóa đơn POS:', 'From POS Invoice:')}</strong> {pSummary(posHintSummary)}
            </div>
          )}

          {/* SKU Search Picker */}
          <div className="bg-[#F8F4EC] p-3.5 rounded-xl border border-[#D6BCA5] space-y-2">
            <label className="font-bold text-[#3B281A]">{t('Thêm sản phẩm từ Master Data *', 'Add Items from Master Data *')}</label>
            <div className="relative">
              <input
                value={skuSearch}
                onChange={e => searchSku(e.target.value)}
                placeholder={t('Gõ tên hoặc Barcode sản phẩm (VD: Kito, Cheri, 893...)', 'Type product name or Barcode (e.g. Kito, Cheri, 893...)')}
                className="w-full px-3 py-2 border border-[#D6BCA5] rounded-lg bg-white"
              />
              {skuResults.length > 0 && (
                <div className="absolute z-20 left-0 right-0 mt-1 bg-white border border-[#D6BCA5] rounded-lg shadow-lg max-h-48 overflow-y-auto">
                  {skuResults.map(p => (
                    <button
                      type="button"
                      key={p.barcode}
                      onClick={() => addSkuToOrder(p)}
                      className="w-full text-left px-3 py-2 hover:bg-[#F8F4EC] flex justify-between items-center border-b border-[#F0E9DF] cursor-pointer"
                    >
                      <div>
                        <div className="font-semibold text-[#3B281A]">{pName(p.barcode, p.name_vn, p.name_en)}</div>
                        <div className="font-mono text-[10px] text-[#6e5543]">
                          {p.barcode} • {(p.net_weight_g / 1000).toFixed(1)}kg • {t('Tồn:', 'Stock:')} <strong className="text-[#224B85]">9005:{p.stock_9005 ?? 0}</strong> | <strong className="text-[#3B281A]">3001:{p.stock_3001 ?? 0}</strong> | <strong className="text-[#234E36]">1001:{p.stock_1001 ?? 0}</strong>
                        </div>
                      </div>
                      <span className="text-[11px] font-bold text-[#234E36] shrink-0 ml-2">+ {t('Thêm', 'Add')}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
            {newOrder.items.length > 0 && (
              <div className="space-y-1.5 pt-1">
                {newOrder.items.map((it: any, i: number) => (
                  <div key={i} className="flex flex-wrap items-center justify-between gap-2 bg-white px-2.5 py-2 rounded-lg border border-[#E6DDD1]">
                    <div className="min-w-[160px] flex-1">
                      <span className="font-semibold text-[#3B281A]">{pName(it.barcode, it.product_name)}</span>
                      {it.net_weight_g >= 25000 && <span className="ml-1.5 px-1.5 py-0.5 rounded bg-red-100 text-[#9A2B26] text-[10px] font-bold">≥ 25kg</span>}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <select
                        value={it.source_warehouse || newOrder.source_warehouse || '9005'}
                        onChange={e => {
                          const arr = [...newOrder.items];
                          arr[i] = { ...arr[i], source_warehouse: e.target.value };
                          setNewOrder({ ...newOrder, items: arr });
                        }}
                        title={t('Điểm lấy hàng cho sản phẩm này', 'Pickup warehouse for this item')}
                        className="px-2 py-1 border border-[#D6BCA5] rounded bg-[#FAF7F2] font-mono text-[11px] font-bold text-[#3B281A]"
                      >
                        <option value="9005">{t('Kho 9005', 'WH 9005')}</option>
                        <option value="3001">Store 3001</option>
                        <option value="1001">Pop-up 1001</option>
                      </select>
                      <input
                        value={it.moving_no || ''}
                        onChange={e => {
                          const arr = [...newOrder.items];
                          arr[i] = { ...arr[i], moving_no: e.target.value };
                          setNewOrder({ ...newOrder, items: arr });
                        }}
                        placeholder={t('Mã moving', 'Moving No.')}
                        className="w-20 px-2 py-1 border border-[#D6BCA5] rounded font-mono text-[11px]"
                      />
                      <NumberInput
                        min={1} format={false} value={it.qty}
                        onChange={v => {
                          const arr = [...newOrder.items];
                          arr[i] = { ...arr[i], qty: Math.max(1, v || 1) };
                          setNewOrder({ ...newOrder, items: arr });
                        }}
                        className="w-12 px-1.5 py-1 border border-[#D6BCA5] rounded text-center"
                      />
                      <button type="button" onClick={() => setNewOrder({ ...newOrder, items: newOrder.items.filter((_: any, idx: number) => idx !== i) })} className="text-[#9A2B26] p-1 hover:bg-red-50 rounded cursor-pointer">
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* 25kg Safety Lock Banner */}
          {newOrder.require_install && requiresTwoKtv && (
            <div className="p-3 rounded-lg bg-red-50 border border-[#9A2B26] text-[#9A2B26] flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                <strong>{t('Khóa an toàn benom (≥ 25 kg):', 'benom Safety Lock (≥ 25 kg):')}</strong> {t('Đơn có sản phẩm nặng từ 25 kg trở lên — hệ thống bắt buộc chọn đủ KTV 1 và KTV 2!', 'Contains ≥ 25 kg items — at least 2 Technicians are required!')}
              </div>
            </div>
          )}

          {/* Dispatch & KTV */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="font-semibold text-[#6e5543]">{t('Đơn vị vận chuyển', '3PL Carrier')}</label>
              <select value={newOrder.carrier} onChange={e => setNewOrder({ ...newOrder, carrier: e.target.value })} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg bg-white">
                {CARRIER_OPTIONS.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <div>
              <label className="font-semibold text-[#6e5543]">{t('Phí 3PL thực chi (đ)', 'Actual 3PL Fee (VND)')}</label>
              <NumberInput min={0} value={newOrder.shipping_fee_3pl} onChange={v => setNewOrder({ ...newOrder, shipping_fee_3pl: v })} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg text-right font-semibold" />
            </div>
            <div>
              <label className="font-semibold text-[#6e5543]">{t('Phí khách thanh toán (đ)', 'Customer Paid Fee (VND)')}</label>
              <NumberInput min={0} value={newOrder.customer_paid_fee} onChange={v => setNewOrder({ ...newOrder, customer_paid_fee: v })} className="w-full mt-1 px-2.5 py-2 border border-[#D6BCA5] rounded-lg text-right font-semibold" />
            </div>
          </div>

          <div className="flex flex-wrap gap-4 pt-1">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={newOrder.require_install}
                onChange={e => {
                  const checked = e.target.checked;
                  setNewOrder({ ...newOrder, require_install: checked, ktvs: checked ? (newOrder.ktvs || []) : [] });
                }}
                className="accent-[#3B281A]"
              />
              <span>{t('Cần KTV benom lắp đặt', 'Requires benom Technician Install')}</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={newOrder.is_stairs} onChange={e => setNewOrder({ ...newOrder, is_stairs: e.target.checked })} className="accent-[#3B281A]" />
              <span>{t('Khiêng thang bộ (K_Floor = 1.2)', 'Stair Carry (K_Floor = 1.2)')}</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={newOrder.is_promo_free_ship} onChange={e => setNewOrder({ ...newOrder, is_promo_free_ship: e.target.checked })} className="accent-[#3B281A]" />
              <span>{t('Đơn Freeship khuyến mãi', 'Promo Free-ship Order')}</span>
            </label>
          </div>

          <KtvListPicker
            staff={staff}
            value={newOrder.require_install ? (newOrder.ktvs || []) : []}
            disabled={!newOrder.require_install}
            disabledReason={t("Sản phẩm không cần lắp đặt / KH tự lắp đặt (không tích 'Cần KTV benom lắp đặt') — Không cần gán Kỹ thuật viên.", "No technician assignment needed when 'Requires benom Technician Install' is unchecked.")}
            onChange={ktvs => setNewOrder({ ...newOrder, ktvs })}
            onStaffAdded={s => setStaff(prev => [...prev.filter(x => x.emp_code !== s.emp_code), s])}
            label={`${t('Phân công Kỹ thuật viên', 'Assign Technicians')} ${requiresTwoKtv ? t('(Tối thiểu 2 KTV)', '(Min 2 Techs)') : ''}`}
          />
        </div>

        <div className="px-5 py-3 bg-[#F8F4EC] border-t border-[#E6DDD1] flex justify-end gap-2">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-lg border border-[#D6BCA5] text-xs cursor-pointer">{t('Hủy', 'Cancel')}</button>
          <button disabled={savingNew} type="submit" className="px-5 py-2 rounded-lg bg-[#3B281A] text-white text-xs font-semibold hover:bg-[#563C28] cursor-pointer disabled:opacity-60">
            {savingNew ? t('Đang lưu...', 'Saving...') : t('Lưu đơn hàng', 'Save Order')}
          </button>
        </div>
      </form>
    </div>
  );
}

export default function OrderFormModals(props: {
  editProps: EditOrderModalProps;
  newProps: NewOrderModalProps;
}) {
  return (
    <>
      <EditOrderModal {...props.editProps} />
      <NewOrderModal {...props.newProps} />
    </>
  );
}
