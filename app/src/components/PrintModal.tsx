import React, { useEffect, useState } from 'react';
import { Printer, X } from 'lucide-react';
import { apiGet, PrintDoc, fmtVnd } from '../api';
import { useI18n } from '../i18n';

interface Props {
  doc: PrintDoc | null;
  onClose: () => void;
}

function fmtIsoToDmy(iso?: string): string {
  const s = String(iso || '').trim();
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : s || '—';
}

export default function PrintModal({ doc, onClose }: Props) {
  const { t, tr, pName } = useI18n();
  const [poTermMap, setPoTermMap] = useState<Record<string, any>>({});

  useEffect(() => {
    if (doc?.type !== 'PO') return;
    apiGet<{ terms: any[] }>('/api/merchandise/payment-terms', { cacheMs: 120000 })
      .then(res => {
        const m: Record<string, any> = {};
        for (const item of res?.terms || []) {
          if (item.code) m[String(item.code)] = item;
        }
        setPoTermMap(m);
      })
      .catch(() => {});
  }, [doc?.type]);

  if (!doc) return null;

  const isPoDoc = doc.type === 'PO';

  const benomFooter = t(
    'CÔNG TY TNHH KOHNAN VIỆT NAM — Thương hiệu benom | Tầng 3, 35–45 Lê Thánh Tôn, P. Sài Gòn, TP.HCM | Hotline/Zalo: (+84) 964 052 051 | Email: service.benom@kohnanvn.com',
    'KOHNAN VIETNAM CO., LTD — benom Brand | Level 3, 35–45 Le Thanh Ton, Saigon Ward, HCMC | Hotline/Zalo: (+84) 964 052 051 | Email: service.benom@kohnanvn.com'
  );

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-start justify-center overflow-y-auto p-4 print:p-0 print:bg-white print:static">
      <div className="w-full max-w-[210mm] bg-white rounded-xl shadow-2xl overflow-hidden print:shadow-none print:rounded-none">
        {/* Toolbar (hidden on print) */}
        <div className="no-print flex items-center justify-between px-5 py-3 bg-[#3B281A] text-[#F8F4EC]">
          <div className="font-semibold text-sm">
            {t('Xem trước bản in A4', 'A4 Print Preview')} — {doc.type === 'HANDOVER' || doc.type === 'BM03' || doc.type === 'BM04' ? doc.data.doc_no : doc.type === 'SLIP' ? doc.data.slip_no : doc.type === 'PO' ? doc.data.po_no : doc.data.ticket_no}
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => window.print()}
              className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#D6BCA5] text-[#3B281A] font-semibold text-xs hover:bg-[#e4d0bc] cursor-pointer"
            >
              <Printer className="w-4 h-4" /> {t('In / Xuất PDF', 'Print / Export PDF')}
            </button>
            <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-white/15 cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Printable A4 Body */}
        <div
          id="print-root"
          className={isPoDoc ? 'p-6 sm:p-8 text-[11px] text-[#111] leading-snug' : 'p-8 text-[13px] text-[#1f1610] leading-relaxed'}
          style={{ WebkitPrintColorAdjust: 'exact', printColorAdjust: 'exact' }}
        >
          {/* Brand Header (standard docs — PO uses its own Kohnan 1:1 header below) */}
          {!isPoDoc && (
          <div className="flex items-start justify-between border-b-2 border-[#3B281A] pb-4 mb-5">
            <div>
              <div className="text-3xl font-bold tracking-tight text-[#3B281A]">benom</div>
              <div className="text-[11px] tracking-wider text-[#6e5543] mt-0.5">
                beautifully normal • <span className="uppercase">{t('Công ty TNHH Kohnan Việt Nam', 'Kohnan Vietnam Co., Ltd')}</span>
              </div>
            </div>
            <div className="text-right text-xs">
              {doc.type === 'HANDOVER' && (
                <>
                  <div className="font-bold text-[#3B281A] text-sm">
                    {doc.data.doc_type === 'BM-05'
                      ? t('PHIẾU GIAO HÀNG (BM-05)', 'DELIVERY SLIP (BM-05)')
                      : t('BIÊN BẢN GIAO NHẬN & LẮP ĐẶT (BM-01)', 'DELIVERY & INSTALLATION HANDOVER (BM-01)')}
                  </div>
                  <div>{t('Số phiếu:', 'Document No.:')} <strong>{doc.data.doc_no}</strong></div>
                  <div>{t('Ngày:', 'Date:')} <strong>{doc.data.handover_date || '____/____/2026'}</strong></div>
                </>
              )}
              {doc.type === 'SLIP' && (() => {
                const isTransfer = Boolean(doc.data.target_warehouse);
                const whName = (code: string) =>
                  code === '3001' ? 'Store 3001 (Parkson Lê Thánh Tôn)'
                    : code === '1001' ? 'Store 1001 (Aeon Mall Bình Tân)'
                      : `${code || '9005'} (Toàn Nhất BD02)`;
                const fromWh = doc.data.slip_type === 'XK' ? (doc.data.warehouse_code || '9005') : doc.data.target_warehouse;
                const toWh = doc.data.slip_type === 'XK' ? doc.data.target_warehouse : (doc.data.warehouse_code || '9005');
                return (
                  <>
                    <div className="font-bold text-[#3B281A] text-sm">
                      {isTransfer
                        ? (doc.data.slip_type === 'NK'
                            ? t('PHIẾU NHẬP CHUYỂN KHO NỘI BỘ (NK)', 'INTERNAL TRANSFER INBOUND SLIP (NK)')
                            : t('PHIẾU XUẤT CHUYỂN KHO NỘI BỘ (XK)', 'INTERNAL TRANSFER OUTBOUND SLIP (XK)'))
                        : (doc.data.slip_type === 'NK'
                            ? t('PHIẾU YÊU CẦU NHẬP KHO (NK)', 'WAREHOUSE INBOUND REQUEST (NK)')
                            : t('PHIẾU YÊU CẦU XUẤT KHO (XK)', 'WAREHOUSE OUTBOUND REQUEST (XK)'))}
                    </div>
                    <div>
                      {t('Số phiếu:', 'Slip No.:')} <strong>{doc.data.slip_no}</strong>
                      {doc.data.linked_slip_no ? <> • {t('Đối ứng:', 'Linked:')} <strong>{doc.data.linked_slip_no}</strong></> : null}
                    </div>
                    {isTransfer ? (
                      <div>{t('Tuyến chuyển:', 'Route:')} <strong>{whName(fromWh)} → {whName(toWh)}</strong></div>
                    ) : (
                      <div>{t('Kho:', 'Warehouse:')} <strong>{whName(doc.data.warehouse_code || '9005')}</strong></div>
                    )}
                  </>
                );
              })()}
              {doc.type === 'WARRANTY' && (
                <>
                  <div className="font-bold text-[#3B281A] text-sm">{t('PHIẾU TIẾP NHẬN BẢO HÀNH (BM-02)', 'WARRANTY INTAKE FORM (BM-02)')}</div>
                  <div>{t('Mã Ticket:', 'Ticket No.:')} <strong>{doc.data.ticket_no}</strong></div>
                  <div>{t('Mức độ:', 'Service Level:')} <strong>{doc.data.service_level}</strong></div>
                </>
              )}
              {doc.type === 'BM03' && (
                <>
                  <div className="font-bold text-[#3B281A] text-sm">{t('BIÊN BẢN KIỂM ĐỊNH & THU HỒI (BM-03)', 'TECHNICAL INSPECTION & RETURN FORM (BM-03)')}</div>
                  <div>{t('Số biên bản:', 'Document No.:')} <strong>{doc.data.doc_no}</strong></div>
                  <div>{t('Ngày lập:', 'Date:')} <strong>{doc.data.doc_date || '—'}</strong></div>
                </>
              )}
              {doc.type === 'BM04' && (
                <>
                  <div className="font-bold text-[#9A2B26] text-sm">{t('BIÊN BẢN SỰ CỐ GIAO NHẬN (BM-04)', 'DELIVERY INCIDENT REPORT (BM-04)')}</div>
                  <div>{t('Số biên bản:', 'Document No.:')} <strong>{doc.data.doc_no}</strong></div>
                  <div>{t('Ngày lập:', 'Date:')} <strong>{doc.data.doc_date || '—'}</strong></div>
                </>
              )}
            </div>
          </div>
          )}

          {/* HANDOVER (BM-01 / BM-05) */}
          {doc.type === 'HANDOVER' && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3 bg-[#F8F4EC] p-3.5 rounded-lg border border-[#E6DDD1]">
                {Boolean(doc.data.is_different_recipient) ? (
                  <>
                    <div>
                      <strong>{doc.data.recipient_type === 'GIFT' ? t('Người nhận quà:', 'Gift Recipient:') : t('Người nhận hàng:', 'Recipient:')}</strong>{' '}
                      {doc.data.recipient_name || doc.data.customer_name}
                    </div>
                    <div><strong>{t('SĐT người nhận:', 'Recipient Phone:')}</strong> {doc.data.recipient_phone || doc.data.customer_phone}</div>
                    <div className="col-span-2">
                      <strong>{t('Địa chỉ giao hàng:', 'Delivery Address:')}</strong> {doc.data.recipient_address || doc.data.address}
                    </div>
                    <div className="col-span-2 text-[11px] text-[#6e5543]">
                      <strong>{t('Người đặt mua (Buyer):', 'Purchased by (Buyer):')}</strong> {doc.data.customer_name}
                      {doc.data.customer_phone ? ` • ${doc.data.customer_phone}` : ''}
                      {Boolean(doc.data.hide_price_on_handover) ? ` • ${t('(Quà tặng — không hiển thị giá)', '(Gift — price hidden)')}` : ''}
                    </div>
                  </>
                ) : (
                  <>
                    <div><strong>{t('Khách hàng:', 'Customer:')}</strong> {doc.data.customer_name}</div>
                    <div><strong>{t('Số điện thoại:', 'Phone:')}</strong> {doc.data.customer_phone}</div>
                    <div className="col-span-2"><strong>{t('Địa chỉ giao hàng:', 'Delivery Address:')}</strong> {doc.data.address}</div>
                  </>
                )}
                <div>
                  <strong>{t('Mã hóa đơn (POS):', 'POS Invoice No.:')}</strong> {doc.data.invoice_no}
                  {doc.data.merged_invoices ? <span className="text-[11px] text-[#6e5543]"> (+ {doc.data.merged_invoices})</span> : null}
                </div>
                <div><strong>{t('Hình thức:', 'Install Mode:')}</strong> {tr(doc.data.install_mode)}</div>
                <div>
                  <strong>{t('KTV / Tài xế:', 'Technician / Driver:')}</strong>{' '}
                  {doc.data.install_mode === 'Khách hàng tự lắp đặt' || doc.data.install_mode === 'Sản phẩm không cần lắp đặt'
                    ? (doc.data.driver_name || t('Không yêu cầu KTV', 'No technician required'))
                    : Array.isArray(doc.data.ktvs) && doc.data.ktvs.length > 0
                      ? doc.data.ktvs.map((k: any) => (k.code ? `[${k.code}] ${k.name}` : k.name)).join(', ')
                      : ([doc.data.ktv1_name, doc.data.ktv2_name, doc.data.driver_name].filter(Boolean).join(', ') || '—')}
                </div>
                <div><strong>{t('Đơn vị vận chuyển:', 'Carrier:')}</strong> {doc.data.carrier || 'benom'}</div>
              </div>

              {Boolean(doc.data.is_different_recipient) && doc.data.gift_message && (
                <div className="p-3 rounded-lg border border-dashed border-[#A67C52] bg-[#FFFBF5] text-xs">
                  <div className="font-bold text-[#7A3E00] text-[11px] uppercase tracking-wide mb-1">
                    {t('Lời thiệp tặng / Gift Card Message', 'Gift Card Message')}
                  </div>
                  <div className="italic text-[#3B281A] whitespace-pre-line">“{doc.data.gift_message}”</div>
                </div>
              )}

              <table className="w-full border-collapse border border-[#cbb7a2] text-xs">
                <thead>
                  <tr className="bg-[#3B281A] text-[#F8F4EC]">
                    <th className="border border-[#cbb7a2] p-2 text-center w-10">{t('STT', 'No.')}</th>
                    <th className="border border-[#cbb7a2] p-2 text-left w-32">Barcode</th>
                    <th className="border border-[#cbb7a2] p-2 text-left">{t('Tên sản phẩm', 'Product Name')}</th>
                    <th className="border border-[#cbb7a2] p-2 text-center w-16">{t('Điểm lấy', 'Pickup WH')}</th>
                    <th className="border border-[#cbb7a2] p-2 text-center w-14">{t('ĐVT', 'Unit')}</th>
                    <th className="border border-[#cbb7a2] p-2 text-center w-14">{t('SL', 'Qty')}</th>
                    <th className="border border-[#cbb7a2] p-2 text-left w-28">{t('Bảo hành', 'Warranty')}</th>
                  </tr>
                </thead>
                <tbody>
                  {(doc.data.items || []).map((it: any, i: number) => (
                    <tr key={i}>
                      <td className="border border-[#cbb7a2] p-2 text-center">{i + 1}</td>
                      <td className="border border-[#cbb7a2] p-2 font-mono">{it.barcode}</td>
                      <td className="border border-[#cbb7a2] p-2">
                        {pName(it.barcode, it.product_name)}
                        {it.orig_invoice && it.orig_invoice !== doc.data.invoice_no ? (
                          <span className="text-[10px] text-gray-500 ml-1">[Bill {it.orig_invoice}]</span>
                        ) : null}
                        {it.moving_no ? <span className="text-[10px] text-gray-500 ml-1">(Moving: {it.moving_no})</span> : null}
                      </td>
                      <td className="border border-[#cbb7a2] p-2 text-center font-mono font-semibold">{it.source_warehouse || doc.data.warehouse_code || '9005'}</td>
                      <td className="border border-[#cbb7a2] p-2 text-center">{it.unit || 'Cái'}</td>
                      <td className="border border-[#cbb7a2] p-2 text-center font-semibold">{it.qty}</td>
                      <td className="border border-[#cbb7a2] p-2">{it.warranty_policy || t('Theo quy định', 'Standard policy')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <div className="border border-[#E6DDD1] rounded-lg p-3.5 space-y-1.5">
                <div className="font-bold text-[#3B281A] mb-1">{t('Kiểm tra nghiệm thu 4 điểm:', '4-Point Acceptance Checklist:')}</div>
                <div>[{doc.data.check_1 ? '✓' : ' '}] 1. {t('Đúng mẫu mã, kích thước, màu sắc và đủ số lượng theo đơn hàng.', 'Correct model, dimensions, color, and full quantity per order.')}</div>
                <div>[{doc.data.check_2 ? '✓' : ' '}] 2. {t('Ngoại quan nguyên vẹn, không trầy xước, móp méo hay nứt vỡ.', 'Intact exterior, free from scratches, dents, or cracks.')}</div>
                <div>[{doc.data.check_3 ? '✓' : ' '}] 3. {t('Lắp đặt chắc chắn, cân bằng, vận hành trơn tru (cửa/ngăn kéo/khớp nối).', 'Sturdy & level installation, smooth operation (doors/drawers/joints).')}</div>
                <div>[{doc.data.check_4 ? '✓' : ' '}] 4. {t('Đã vệ sinh khu vực lắp đặt và hướng dẫn sử dụng / bảo quản (HDBQ).', 'Cleaned installation area and provided care/usage instructions.')}</div>
                {doc.data.issue_note && (
                  <div className="mt-2 text-[#9A2B26]"><strong>{t('Ghi chú tồn đọng:', 'Outstanding Issue Note:')}</strong> {doc.data.issue_note}</div>
                )}
              </div>

              {doc.data.csat_rating > 0 && (
                <div className="bg-[#F8F4EC] border border-[#D6BCA5] rounded-lg p-3 flex items-center justify-between">
                  <div>
                    <strong>{t('Đánh giá hài lòng khách hàng (CSAT):', 'Customer Satisfaction (CSAT):')}</strong> {'★'.repeat(doc.data.csat_rating)}{'☆'.repeat(5 - doc.data.csat_rating)} ({doc.data.csat_rating}/5)
                  </div>
                  {doc.data.csat_comment && <div className="italic text-xs">"{doc.data.csat_comment}"</div>}
                </div>
              )}

              <div className="grid grid-cols-2 gap-8 pt-4 text-center">
                <div>
                  <div className="font-bold text-[#3B281A]">{t('ĐẠI DIỆN BENOM (GIAO / LẮP)', 'BENOM REPRESENTATIVE (DELIVERY / INSTALL)')}</div>
                  <div className="text-[11px] text-gray-500 mb-14">{t('(Ký và ghi rõ họ tên)', '(Signature & Full Name)')}</div>
                  <div className="font-semibold">
                    {Array.isArray(doc.data.ktvs) && doc.data.ktvs.length > 0
                      ? doc.data.ktvs.map((k: any) => (k.code ? `${k.name} (${k.code})` : k.name)).join(' & ')
                      : ([doc.data.ktv1_name, doc.data.ktv2_name].filter(Boolean).join(' & ') || doc.data.driver_name || '___________________')}
                  </div>
                </div>
                <div>
                  <div className="font-bold text-[#3B281A]">{t('KHÁCH HÀNG XÁC NHẬN NGHIỆM THU', 'CUSTOMER ACCEPTANCE SIGNATURE')}</div>
                  <div className="text-[11px] text-gray-500 mb-2">{t('(Ký và ghi rõ họ tên)', '(Signature & Full Name)')}</div>
                  {doc.data.signature_data ? (
                    <img src={doc.data.signature_data} alt={t('Chữ ký khách hàng', 'Customer signature')} className="h-20 mx-auto object-contain mb-1" />
                  ) : (
                    <div className="h-14" />
                  )}
                  <div className="font-semibold">{doc.data.customer_name}</div>
                </div>
              </div>
            </div>
          )}

          {/* WAREHOUSE SLIP (NK / XK / INTERNAL TRANSFER) */}
          {doc.type === 'SLIP' && (() => {
            const isTransfer = Boolean(doc.data.target_warehouse);
            const whShort = (code: string) =>
              code === '3001' ? 'Store 3001 (Showroom)'
                : code === '1001' ? 'Store 1001 (Aeon Bình Tân)'
                  : 'Kho 9005 (Toàn Nhất BD02)';
            const fromWh = doc.data.slip_type === 'XK' ? (doc.data.warehouse_code || '9005') : doc.data.target_warehouse;
            const toWh = doc.data.slip_type === 'XK' ? doc.data.target_warehouse : (doc.data.warehouse_code || '9005');
            return (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3 bg-[#F8F4EC] p-3.5 rounded-lg border border-[#E6DDD1]">
                <div><strong>{t('Ngày lập phiếu:', 'Slip Date:')}</strong> {doc.data.slip_date}</div>
                <div><strong>{t('Ngày/Giờ hẹn kho:', 'Scheduled WH Slot:')}</strong> {doc.data.expected_date || '—'} {doc.data.expected_time || ''}</div>
                {isTransfer ? (
                  <>
                    <div><strong>{t('Kho Xuất (Bên giao):', 'Source Warehouse:')}</strong> {whShort(fromWh)}</div>
                    <div><strong>{t('Kho Nhận (Bên nhận):', 'Destination Warehouse:')}</strong> {whShort(toWh)}</div>
                    <div><strong>{t('Đơn vị vận chuyển:', 'Carrier:')}</strong> {doc.data.carrier || '—'}</div>
                    <div><strong>{t('Phiếu đối ứng (XK ↔ NK):', 'Linked Transfer Slip:')}</strong> <span className="font-mono font-bold">{doc.data.linked_slip_no || '—'}</span></div>
                  </>
                ) : (
                  <>
                    <div><strong>{t('Đối tác / Kho:', 'Partner / Warehouse:')}</strong> {doc.data.partner_name}</div>
                    <div><strong>{t('Đơn vị vận chuyển:', 'Carrier:')}</strong> {doc.data.carrier || '—'}</div>
                    <div><strong>{t('Mục đích:', 'Purpose:')}</strong> {doc.data.purpose}</div>
                    <div><strong>{t('Chứng từ tham chiếu:', 'Reference Doc:')}</strong> {doc.data.ref_invoice || doc.data.ref_po || '—'}</div>
                  </>
                )}
                <div className="col-span-2"><strong>{t('Ghi chú:', 'Notes:')}</strong> {doc.data.notes || '—'}</div>
              </div>

              {doc.data.cutoff_warning && (
                <div className="p-3 rounded-lg border border-[#9A2B26] bg-red-50 text-[#9A2B26] text-xs">
                  <strong>{t('Cảnh báo Hợp đồng 019-2026 (Toàn Nhất):', 'Contract 019-2026 Warning (Toàn Nhất):')}</strong> {doc.data.cutoff_warning}
                </div>
              )}

              <table className="w-full border-collapse border border-[#cbb7a2] text-xs">
                <thead>
                  <tr className="bg-[#3B281A] text-[#F8F4EC]">
                    <th className="border border-[#cbb7a2] p-2 text-center w-8">{t('STT', 'No.')}</th>
                    <th className="border border-[#cbb7a2] p-2 text-left w-32">{t('Mã hàng (Cloud)', 'Barcode / SKU')}</th>
                    <th className="border border-[#cbb7a2] p-2 text-left">{t('Tên sản phẩm & Ghi chú dòng', 'Product Name & Line Note')}</th>
                    <th className="border border-[#cbb7a2] p-2 text-center w-16">{t('SL Cloud (pcs)', 'Cloud Qty')}</th>
                    <th className="border border-[#cbb7a2] p-2 text-center w-24">{t('Kiện / Thùng', 'Cartons')}</th>
                    <th className="border border-[#cbb7a2] p-2 text-center w-16">{t('Thực tế', 'Actual')}</th>
                  </tr>
                </thead>
                <tbody>
                  {(doc.data.items || []).map((it: any, i: number) => {
                    const bpu = Math.max(1, Number(it.boxes_per_unit) || 1);
                    const upb = Math.max(1, Number(it.units_per_box) || 1);
                    const reqCartons = Number(it.wh_cartons_req) || (bpu > 1 ? Number(it.qty) * bpu : upb > 1 ? Number(it.qty) / upb : Number(it.qty));
                    return (
                      <tr key={i}>
                        <td className="border border-[#cbb7a2] p-2 text-center">{i + 1}</td>
                        <td className="border border-[#cbb7a2] p-2 font-mono text-[11px]">{it.barcode}</td>
                        <td className="border border-[#cbb7a2] p-2">
                          <div className="font-semibold">{pName(it.barcode, it.product_name)}</div>
                          {it.note && <div className="text-[10px] text-[#6e5543] mt-0.5 italic">{it.note}</div>}
                        </td>
                        <td className="border border-[#cbb7a2] p-2 text-center font-semibold">{it.qty} {it.unit || ''}</td>
                        <td className="border border-[#cbb7a2] p-2 text-center font-semibold">
                          {reqCartons} {bpu > 1 ? t('Kiện', 'Boxes') : t('Thùng', 'Cartons')}
                          {bpu > 1 && <div className="text-[9px] text-gray-600 font-normal">({bpu} kiện/bộ)</div>}
                          {upb > 1 && <div className="text-[9px] text-gray-600 font-normal">({upb} pcs/thùng CBM)</div>}
                        </td>
                        <td className="border border-[#cbb7a2] p-2 text-center font-semibold">{it.actual_qty ?? ''}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>

              {isTransfer ? (
                <div className="grid grid-cols-4 gap-4 pt-6 text-center text-xs">
                  <div>
                    <div className="font-bold">{t('NGƯỜI LẬP PHIẾU', 'PREPARED BY')}</div>
                    <div className="text-gray-500 mb-14">{t('(Ký, ghi rõ họ tên)', '(Signature)')}</div>
                    <div className="font-semibold">{doc.data.created_by || 'Trần Anh Tuyến'}</div>
                  </div>
                  <div>
                    <div className="font-bold">{t(`BÊN GIAO (${fromWh})`, `SENDER (${fromWh})`)}</div>
                    <div className="text-gray-500 mb-14">{t('(Ký, ghi rõ họ tên)', '(Signature)')}</div>
                    <div>___________________</div>
                  </div>
                  <div>
                    <div className="font-bold">{t('NGƯỜI VẬN CHUYỂN', 'CARRIER / DRIVER')}</div>
                    <div className="text-gray-500 mb-14">{t('(Ký, ghi rõ họ tên)', '(Signature)')}</div>
                    <div>___________________</div>
                  </div>
                  <div>
                    <div className="font-bold">{t(`BÊN NHẬN (${toWh})`, `RECEIVER (${toWh})`)}</div>
                    <div className="text-gray-500 mb-14">{t('(Ký, xác nhận đủ SL)', '(Signature & Verify)')}</div>
                    <div>___________________</div>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-4 gap-4 pt-6 text-center text-xs">
                  <div>
                    <div className="font-bold">{t('CĐ 1: NGƯỜI LẬP PHIẾU', 'S1: PREPARED BY')}</div>
                    <div className="text-gray-500 mb-14">{t('(Ký, ghi rõ họ tên)', '(Signature)')}</div>
                    <div className="font-semibold">{doc.data.created_by || 'Trần Anh Tuyến'}</div>
                  </div>
                  <div>
                    <div className="font-bold">{t('CĐ 2: KIỂM ĐẾM THỰC TẾ', 'S2: COUNTED BY')}</div>
                    <div className="text-gray-500 mb-14">{doc.data.counted_at || t('(Ký, ghi rõ họ tên)', '(Signature)')}</div>
                    <div className="font-semibold">{doc.data.counted_by || '___________________'}</div>
                  </div>
                  <div>
                    <div className="font-bold">{t('CĐ 3: XÁC NHẬN CUỐI', 'S3: APPROVED BY')}</div>
                    <div className="text-gray-500 mb-14">{doc.data.approved_at || t('(Người có quyết định)', '(Decision-Maker)')}</div>
                    <div className="font-semibold">{doc.data.approved_by || '___________________'}</div>
                  </div>
                  <div>
                    <div className="font-bold">
                      {doc.data.warehouse_code === '3001'
                        ? t('CỬA HÀNG 3001 / NCC GIAO HÀNG', 'STORE 3001 / SUPPLIER')
                        : doc.data.warehouse_code === '1001'
                          ? t('CỬA HÀNG 1001 (AEON BÌNH TÂN)', 'STORE 1001 (AEON BINH TAN)')
                          : t('THỦ KHO TOÀN NHẤT (BD02)', 'TOÀN NHẤT WH (BD02)')}
                    </div>
                    <div className="text-gray-500 mb-14">{t('(Ký, đóng dấu)', '(Signature & Stamp)')}</div>
                    <div>___________________</div>
                  </div>
                </div>
              )}
            </div>
            );
          })()}

          {/* WARRANTY (BM-02) */}
          {doc.type === 'WARRANTY' && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3 bg-[#F8F4EC] p-3.5 rounded-lg border border-[#E6DDD1]">
                <div><strong>{t('Khách hàng:', 'Customer:')}</strong> {doc.data.customer_name}</div>
                <div><strong>{t('Số điện thoại:', 'Phone:')}</strong> {doc.data.customer_phone}</div>
                <div className="col-span-2"><strong>{t('Địa chỉ:', 'Address:')}</strong> {doc.data.address}</div>
                <div><strong>{t('Mã hóa đơn:', 'Invoice No.:')}</strong> {doc.data.invoice_no || '—'}</div>
                <div><strong>{t('Kênh tiếp nhận:', 'Intake Channel:')}</strong> {doc.data.channel}</div>
                <div><strong>{t('Sản phẩm:', 'Product:')}</strong> {pName(doc.data.barcode, doc.data.product_name)}</div>
                <div><strong>Barcode:</strong> {doc.data.barcode || '—'}</div>
                <div><strong>{t('Chế độ:', 'Coverage:')}</strong> {doc.data.is_in_warranty ? t('Trong bảo hành (Miễn phí)', 'In Warranty (Free)') : t('Ngoài bảo hành (Có phí)', 'Out of Warranty (Paid)')}</div>
                <div><strong>{t('KTV phụ trách:', 'Assigned Tech:')}</strong> {doc.data.ktv_assigned}</div>
              </div>

              <div className="border border-[#E6DDD1] rounded-lg p-3.5">
                <div className="font-bold text-[#3B281A] mb-1">{t('Mô tả sự cố / Yêu cầu khách hàng:', 'Issue Description / Customer Request:')}</div>
                <div>{doc.data.issue_desc}</div>
              </div>

              {!doc.data.is_in_warranty && (
                <div className="border border-[#D6BCA5] rounded-lg p-3.5 bg-[#F8F4EC] text-xs">
                  <div className="font-bold text-[#3B281A] mb-1">{t('Dự toán chi phí ngoài bảo hành:', 'Out-of-Warranty Fee Estimate:')}</div>
                  <div>{t('Phí kiểm tra/dịch vụ:', 'Inspection/Service fee:')} {fmtVnd(doc.data.fee_service)} | {t('Linh kiện:', 'Parts:')} {fmtVnd(doc.data.fee_parts)} | {t('Vận chuyển:', 'Shipping:')} {fmtVnd(doc.data.fee_ship)}</div>
                </div>
              )}

              <div className="text-xs text-gray-600">
                <strong>{t('Cam kết SLA benom:', 'benom SLA Commitment:')}</strong> {t('Phản hồi trong 2 giờ', 'Respond within 2h')} ({doc.data.sla_respond_at}) • {t('Chẩn đoán trong 24 giờ', 'Assess within 24h')} ({doc.data.sla_assess_at}) • {t('Xử lý hoàn tất', 'Target resolution')} ({doc.data.sla_resolve_at}).
              </div>

              <div className="grid grid-cols-2 gap-8 pt-6 text-center text-xs">
                <div>
                  <div className="font-bold">{t('ĐẠI DIỆN CSKH / KỸ THUẬT BENOM', 'BENOM CS / TECHNICIAN')}</div>
                  <div className="text-gray-500 mb-14">{t('(Ký, ghi rõ họ tên)', '(Signature & Full Name)')}</div>
                  <div className="font-semibold">{doc.data.ktv_assigned}</div>
                </div>
                <div>
                  <div className="font-bold">{t('KHÁCH HÀNG XÁC NHẬN', 'CUSTOMER CONFIRMATION')}</div>
                  <div className="text-gray-500 mb-14">{t('(Ký, ghi rõ họ tên)', '(Signature & Full Name)')}</div>
                  <div className="font-semibold">{doc.data.customer_name}</div>
                </div>
              </div>
            </div>
          )}

          {/* BM-03 (KIỂM ĐỊNH KỸ THUẬT & THU HỒI CẤP 3) */}
          {doc.type === 'BM03' && (() => {
            const damages: string[] = (() => { try { return JSON.parse(doc.data.damage_types_json || '[]'); } catch { return []; } })();
            return (
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-3 bg-[#F8F4EC] p-3.5 rounded-lg border border-[#E6DDD1]">
                  <div><strong>{t('Căn cứ Ticket BM-02:', 'Ref BM-02 Ticket:')}</strong> {doc.data.ticket_no || '—'}</div>
                  <div><strong>{t('Mã đơn hàng gốc:', 'Original Order ID:')}</strong> {doc.data.invoice_no || '—'}</div>
                  <div><strong>{t('Địa điểm kiểm định:', 'Location:')}</strong> {doc.data.location}</div>
                  <div><strong>{t('Kỹ thuật kiểm định:', 'Inspector:')}</strong> {doc.data.tech_name || '—'}</div>
                  <div><strong>{t('Khách hàng / ĐVVC:', 'Customer / 3PL:')}</strong> {doc.data.customer_name} ({doc.data.customer_phone || '—'})</div>
                  <div><strong>{t('Đóng gói thu hồi:', 'Packaging:')}</strong> {doc.data.packaging_state}</div>
                </div>

                <div className="border border-[#cbb7a2] rounded-lg p-3.5 space-y-1.5 text-xs">
                  <div className="font-bold text-[#3B281A]">{t('II. THÔNG TIN SẢN PHẨM THU HỒI', 'II. RETURNED PRODUCT DETAILS')}</div>
                  <div><strong>{t('Sản phẩm:', 'Product:')}</strong> {pName(doc.data.barcode, doc.data.product_name)} | <strong>Barcode:</strong> <span className="font-mono">{doc.data.barcode || '—'}</span> | <strong>{t('SL:', 'Qty:')}</strong> {doc.data.qty}</div>
                </div>

                <div className="border border-[#cbb7a2] rounded-lg p-3.5 space-y-1.5 text-xs">
                  <div className="font-bold text-[#3B281A]">{t('III. KẾT QUẢ KIỂM ĐỊNH KỸ THUẬT', 'III. TECHNICAL INSPECTION RESULTS')}</div>
                  <div><strong>{t('Hiện trạng hư hỏng:', 'Damage Observed:')}</strong> {damages.join('; ') || '—'}{doc.data.damage_other ? ` (${doc.data.damage_other})` : ''}</div>
                  <div><strong>{t('Xác định nguyên nhân:', 'Root Cause:')}</strong> <strong>{doc.data.root_cause}</strong></div>
                </div>

                <div className="border border-[#cbb7a2] rounded-lg p-3.5 space-y-1.5 text-xs bg-[#FAF7F2]">
                  <div className="font-bold text-[#3B281A]">{t('IV. PHƯƠNG ÁN QUYẾT ĐỊNH XỬ LÝ', 'IV. DISPOSITION DECISION')}</div>
                  <div><strong>{t('Với Khách hàng:', 'Customer Resolution:')}</strong> {doc.data.customer_resolution} {doc.data.replacement_code ? `(${t('Mã/Hẹn:', 'Ref/Date:')} ${doc.data.replacement_code})` : ''} {doc.data.refund_amount > 0 ? `(${t('Hoàn:', 'Refund:')} ${fmtVnd(doc.data.refund_amount)})` : ''}</div>
                  <div><strong>{t('Quản trị kho DC 9005:', 'DC 9005 Disposition:')}</strong> {doc.data.warehouse_disposition} | <strong>{t('Mã Inventory Adjustment (Cloud):', 'Inventory Adjustment (Cloud):')}</strong> <span className="font-mono">{doc.data.inv_adj_code || '____________'}</span></div>
                </div>

                <div className="grid grid-cols-4 gap-4 pt-6 text-center text-[11px]">
                  <div>
                    <div className="font-bold">{t('KỸ THUẬT KIỂM ĐỊNH', 'INSPECTOR')}</div>
                    <div className="text-gray-500 mb-14">{t('(Ký, ghi rõ họ tên)', '(Signature)')}</div>
                    <div className="font-semibold">{doc.data.tech_name || '___________'}</div>
                  </div>
                  <div>
                    <div className="font-bold">{t('KHO 9005 / STORE', 'DC 9005 / STORE')}</div>
                    <div className="text-gray-500 mb-14">{t('(Ký, ghi rõ họ tên)', '(Signature)')}</div>
                    <div>{doc.data.wh_rep || '___________'}</div>
                  </div>
                  <div>
                    <div className="font-bold">{t('PHÊ DUYỆT SCM', 'SCM APPROVAL')}</div>
                    <div className="text-gray-500 mb-14">{t('(Ký, ghi rõ họ tên)', '(Signature)')}</div>
                    <div>___________</div>
                  </div>
                  <div>
                    <div className="font-bold">{t('KHÁCH HÀNG', 'CUSTOMER')}</div>
                    <div className="text-gray-500 mb-2">{t('(Ký xác nhận)', '(Signature)')}</div>
                    {doc.data.signature_data ? <img src={doc.data.signature_data} alt="Sig" className="h-14 mx-auto object-contain mb-1" /> : <div className="h-12" />}
                    <div className="font-semibold">{doc.data.customer_name}</div>
                  </div>
                </div>
              </div>
            );
          })()}

          {/* BM-04 (BIÊN BẢN SỰ CỐ GIAO NHẬN & CLAIM 3PL) */}
          {doc.type === 'BM04' && (() => {
            const pkg: string[] = (() => { try { return JSON.parse(doc.data.packaging_checks_json || '[]'); } catch { return []; } })();
            const evd: string[] = (() => { try { return JSON.parse(doc.data.evidence_checks_json || '[]'); } catch { return []; } })();
            const items: any[] = (() => { try { return JSON.parse(doc.data.items_json || '[]'); } catch { return []; } })();
            return (
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-2.5 bg-[#F8F4EC] p-3.5 rounded-lg border border-[#E6DDD1] text-xs">
                  <div><strong>{t('Đơn vị vận chuyển:', '3PL Carrier:')}</strong> {doc.data.carrier}</div>
                  <div><strong>{t('Mã AWB / Chuyến:', 'AWB / Trip No.:')}</strong> <span className="font-mono">{doc.data.awb_no || '—'}</span></div>
                  <div><strong>{t('Mã đơn Benom:', 'benom Order ID:')}</strong> <span className="font-mono">{doc.data.invoice_no || '—'}</span></div>
                  <div><strong>{t('Địa điểm lập:', 'Location:')}</strong> {doc.data.location}</div>
                  <div><strong>{t('Tài xế:', 'Driver:')}</strong> {doc.data.driver_name || '—'} ({t('SĐT:', 'Tel:')} {doc.data.driver_phone || '—'})</div>
                  <div><strong>{t('Biển số xe / CCCD:', 'Plate / ID:')}</strong> {doc.data.vehicle_plate || '—'} / {doc.data.driver_cccd || '—'}</div>
                </div>

                <div className="text-xs space-y-1">
                  <div><strong>{t('Bao bì ngoại quan:', 'Outer Packaging:')}</strong> {pkg.join('; ') || '—'}</div>
                  <div><strong>{t('Bằng chứng thu thập:', 'Evidence Collected:')}</strong> {evd.join('; ') || '—'}</div>
                  <div><strong>{t('Đánh giá nguyên nhân:', 'Cause Assessment:')}</strong> {doc.data.cause_assessment}</div>
                </div>

                <table className="w-full border-collapse border border-[#cbb7a2] text-xs">
                  <thead>
                    <tr className="bg-[#9A2B26] text-white">
                      <th className="border border-[#cbb7a2] p-2 text-center w-10">{t('STT', 'No.')}</th>
                      <th className="border border-[#cbb7a2] p-2 text-left">{t('Tên sản phẩm', 'Product Name')}</th>
                      <th className="border border-[#cbb7a2] p-2 text-center w-16">{t('SL hỏng', 'Damaged')}</th>
                      <th className="border border-[#cbb7a2] p-2 text-left">{t('Mô tả tổn thất', 'Damage Description')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((it, i) => (
                      <tr key={i}>
                        <td className="border border-[#cbb7a2] p-2 text-center">{i + 1}</td>
                        <td className="border border-[#cbb7a2] p-2 font-medium">{pName(it.barcode, it.product_name)}</td>
                        <td className="border border-[#cbb7a2] p-2 text-center font-bold text-[#9A2B26]">{it.qty_damaged}</td>
                        <td className="border border-[#cbb7a2] p-2">{it.damage_desc}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                <div className="p-3 rounded-lg border border-[#9A2B26]/50 bg-red-50 text-xs space-y-1">
                  <div><strong>{t('Tình trạng hàng:', 'Disposition:')}</strong> {doc.data.goods_disposition} | <strong>{t('Giá trị yêu cầu đền bù:', 'Claimed Amount:')}</strong> <strong className="text-[#9A2B26]">{fmtVnd(doc.data.claim_amount)}</strong></div>
                  <div><strong>{t('Cam kết SLA bồi thường (SOP-BENOM-SCM-03):', 'Compensation SLA (SOP-BENOM-SCM-03):')}</strong> {t('Đơn vị vận chuyển phản hồi đền bù trong vòng 48 giờ', 'Carrier must respond to claim within 48 hours')} ({doc.data.claim_deadline_at || '—'}) {t('theo giá trị xuất kho/hóa đơn Công ty TNHH Kohnan Việt Nam.', 'per Kohnan Vietnam Co., Ltd invoice / stock-out value.')}</div>
                </div>

                <div className="grid grid-cols-3 gap-6 pt-5 text-center text-xs">
                  <div>
                    <div className="font-bold">{t('TÀI XẾ / ĐẠI DIỆN 3PL', 'DRIVER / 3PL REP')}</div>
                    <div className="text-gray-500 mb-2">{t('(Ký, ghi rõ họ tên)', '(Signature & Full Name)')}</div>
                    {doc.data.driver_signature_data ? <img src={doc.data.driver_signature_data} alt="Sig" className="h-16 mx-auto object-contain mb-1" /> : <div className="h-14" />}
                    <div className="font-semibold">{doc.data.driver_name || '___________________'}</div>
                  </div>
                  <div>
                    <div className="font-bold">{t('KHO 9005 / STORE 3001', 'DC 9005 / STORE 3001')}</div>
                    <div className="text-gray-500 mb-16">{t('(Ký, ghi rõ họ tên)', '(Signature & Full Name)')}</div>
                    <div>___________________</div>
                  </div>
                  <div>
                    <div className="font-bold">{t('PHÊ DUYỆT SCM', 'SCM APPROVAL')}</div>
                    <div className="text-gray-500 mb-16">{t('(Ký, ghi rõ họ tên)', '(Signature & Full Name)')}</div>
                    <div>___________________</div>
                  </div>
                </div>
              </div>
            );
          })()}

          {/* PURCHASE ORDER (PO — 1:1 OFFICIAL KOHNAN VIETNAM / BENOM A4 TEMPLATE) */}
          {doc.type === 'PO' && (() => {
            const po = doc.data;
            const items: any[] = Array.isArray(po.items) ? po.items : [];
            const fmtVnDot = (n: number) => Math.round(Number(n || 0)).toLocaleString('vi-VN');
            const termObj = po.payment_term_code ? poTermMap[String(po.payment_term_code)] : null;
            const is2Tranche = termObj ? Number(termObj.p2_pct) > 0 : (po.payment_mode === '50_50' || Number(po.deposit_pct || 0) > 0);
            const p1Pct = termObj ? Number(termObj.p1_pct || 100) : Number(po.deposit_pct || 50);
            const p2Pct = termObj ? Number(termObj.p2_pct || 0) : Math.max(0, 100 - p1Pct);
            const grandTotal = Math.round(Number(po.total_after_vat || 0));
            const p1Amt = is2Tranche ? Math.round((grandTotal * p1Pct) / 100) : grandTotal;
            const p2Amt = is2Tranche ? grandTotal - p1Amt : 0;
            const vatAmt = Math.round(Number(po.vat_amount || 0));
            const deliveryDisplay = fmtIsoToDmy(po.confirmed_delivery_date || po.requested_delivery_date || po.delivery_schedule);
            const shipAddressDefault =
              po.ship_to_warehouse === '9005'
                ? 'Kho Toàn Nhất Logistics (BD02), Số 10 Đại lộ Độc Lập, KCN Sóng Thần 1, Dĩ An, Bình Dương'
                : po.ship_to_warehouse === '1001'
                  ? 'Lô G64-G65, Tầng trệt, Aeon Mall Bình Tân, Thành phố Hồ Chí Minh, Việt Nam'
                  : 'Tầng 3, Lô Anchor Tenant#2, TTTM Parkson Lê Thánh Tôn, số 35-45 Bis, Phường Bến Nghé, Quận 1, Thành phố Hồ Chí Minh, Việt Nam';

            return (
              <div className="space-y-4 text-[10.5px] text-[#111] font-sans">
                {/* Top Header: Brown benom logo box + Centered Bilingual Title */}
                <div className="grid grid-cols-12 items-center pb-2">
                  <div className="col-span-3">
                    <div className="inline-block bg-[#4A3525] text-white px-5 py-1.5 text-xl tracking-wide font-normal leading-none">
                      benom
                    </div>
                  </div>
                  <div className="col-span-6 text-center">
                    <h1 className="text-[16px] font-bold tracking-wide text-[#111]">
                      ĐƠN ĐẶT HÀNG / PURCHASE ORDER
                    </h1>
                    {Number(po.is_sample) === 1 && (
                      <div className="text-[10px] font-bold text-fuchsia-800 uppercase mt-0.5">
                        (ĐƠN ĐẶT HÀNG MẪU / SAMPLE ORDER)
                      </div>
                    )}
                  </div>
                  <div className="col-span-3" />
                </div>

                {/* Party A / Party B + Contract / PO No / Ship To / Delivery Date */}
                <div className="grid grid-cols-12 gap-x-4 gap-y-3 text-[10px] leading-[1.45]">
                  {/* Row 1 Left: Party A */}
                  <div className="col-span-8 grid grid-cols-12 gap-1">
                    <div className="col-span-3 font-bold text-right pr-2">Bên A/ INVOICE TO</div>
                    <div className="col-span-9 space-y-0.5">
                      <div className="font-bold">CÔNG TY TNHH KOHNAN VIỆT NAM/KOHNAN VIETNAM COMPANY LIMITED</div>
                      <div>Người mua hàng: <strong>KOHNAN JAPAN - BENOM</strong></div>
                      <div>Tax code: <strong>0313666077</strong></div>
                      <div>Địa chỉ: Phòng 5F-05, Tầng 5, Lotte Mart Phú Thọ, 968 Đường 3 Tháng 2, Phường Phú Thọ, Thành phố Hồ Chí Minh, Việt Nam</div>
                      <div className="break-all">email: KOHNANVN@fast.com.vn, ACC@kohnanvn.com, Nhi.tran@kohnanvn.com, uyennhi.tran@kohnanvn.com, xuan.bui@kohnanvn.com, thao.pham@kohnanvn.com</div>
                    </div>
                  </div>

                  {/* Row 1 Right: Contract / PO No / Date */}
                  <div className="col-span-4 space-y-0.5">
                    <div className="grid grid-cols-12">
                      <span className="col-span-6 text-right pr-2">HĐ/ CONTRACT NO.</span>
                      <span className="col-span-6 font-bold">{po.contract_no || '—'}</span>
                    </div>
                    <div className="grid grid-cols-12 items-center">
                      <span className="col-span-6 text-right pr-2">Mã ĐH / PO NO.</span>
                      <span className="col-span-6 font-bold bg-[#FFFF00] px-1.5 py-0.5">
                        {po.po_no}{Number(po.revision_no || 1) > 1 ? ` (v${po.revision_no})` : ''}
                      </span>
                    </div>
                    <div className="grid grid-cols-12">
                      <span className="col-span-6 text-right pr-2">Ngày / DATE</span>
                      <span className="col-span-6">{fmtIsoToDmy(po.po_date)}</span>
                    </div>
                  </div>

                  {/* Row 2 Left: Party B (Vendor) */}
                  <div className="col-span-8 grid grid-cols-12 gap-1 pt-1">
                    <div className="col-span-3 font-bold text-right pr-2">Bên B / VENDOR</div>
                    <div className="col-span-9 space-y-0.5">
                      <div className="font-bold uppercase">{po.vendor_legal_name || po.supplier_name}</div>
                      {po.vendor_address && <div>Địa chỉ: {po.vendor_address}</div>}
                      <div>MST: {po.vendor_tax_code || '—'}</div>
                      <div>Số tài khoản: {po.vendor_bank_account ? `${po.vendor_bank_account} (VND)` : '—'}</div>
                      {po.vendor_bank_name && <div>Ngân hàng: {po.vendor_bank_name}</div>}
                    </div>
                  </div>

                  {/* Row 2 Right: Ship To / Delivery Date */}
                  <div className="col-span-4 space-y-1.5 pt-1">
                    <div className="grid grid-cols-12">
                      <span className="col-span-5 text-right pr-2">Giao đến / SHIP TO</span>
                      <span className="col-span-7">{po.ship_to_address || shipAddressDefault}</span>
                    </div>
                    <div className="grid grid-cols-12 items-center">
                      <span className="col-span-5 text-right pr-2">Ngày giao / DELIVERY DATE</span>
                      <span className="col-span-7 font-bold bg-[#FFFF00] px-1.5 py-0.5">
                        {deliveryDisplay}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Official Bilingual PO Table (auto-hides Discount Included / Additional Rebate columns when unused) */}
                {(() => {
                  const hasAnyDiscount = items.some(it => Number(it.discount_pct || 0) > 0);
                  const hasAnyRebate = items.some(it => Number(it.additional_rebate_pct || 0) > 0);
                  const hasAnyPriceReduction = hasAnyDiscount || hasAnyRebate;
                  const totalLabelColSpan = 8 + (hasAnyDiscount ? 1 : 0) + (hasAnyRebate ? 1 : 0) + (hasAnyPriceReduction ? 1 : 0);
                  return (
                <table className="w-full border-collapse border border-black text-[9.5px]">
                  <thead style={{ display: 'table-row-group' }}>
                    <tr className="bg-[#F8CB8B] text-[#7A3E00] text-center font-bold">
                      <th className="border border-black px-1 py-1 w-7">NO.</th>
                      <th className="border border-black px-1 py-1 w-14">PRODUCT CODE</th>
                      <th className="border border-black px-1 py-1 w-24">BARCODE</th>
                      <th className="border border-black px-1 py-1 w-10">IMAGE</th>
                      <th className="border border-black px-1.5 py-1 min-w-[140px]">NAME (VN)</th>
                      <th className="border border-black px-1 py-1 w-9">Unit</th>
                      <th className="border border-black px-1 py-1 w-16">UNIT PRICE<br />(vnd)</th>
                      <th className="border border-black px-1 py-1 w-9">QTY</th>
                      {hasAnyDiscount && <th className="border border-black px-1 py-1 w-11">Discount<br />Included (%)</th>}
                      {hasAnyRebate && <th className="border border-black px-1 py-1 w-11">Additional<br />Rebate (%)</th>}
                      {hasAnyPriceReduction && <th className="border border-black px-1 py-1 w-16">UNIT PRICE AFTER<br />DISCOUNT (vnd)</th>}
                      <th className="border border-black px-1 py-1 w-20">TOTAL<br />(vnd)</th>
                      <th className="border border-black px-1 py-1 w-14">REMARK</th>
                    </tr>
                    <tr className="bg-[#FCE4A6] text-[#7A3E00] text-center font-bold">
                      <th className="border border-black px-1 py-1">STT.</th>
                      <th className="border border-black px-1 py-1">Mã SP</th>
                      <th className="border border-black px-1 py-1">Mã Barcode</th>
                      <th className="border border-black px-1 py-1">Hình ảnh</th>
                      <th className="border border-black px-1.5 py-1">Tên SP</th>
                      <th className="border border-black px-1 py-1">Đơn vị</th>
                      <th className="border border-black px-1 py-1">Đơn giá<br />(vnd)</th>
                      <th className="border border-black px-1 py-1">Số lượng</th>
                      {hasAnyDiscount && <th className="border border-black px-1 py-1">Chiết khấu (%)</th>}
                      {hasAnyRebate && <th className="border border-black px-1 py-1">Chiết khấu<br />bổ sung (%)</th>}
                      {hasAnyPriceReduction && <th className="border border-black px-1 py-1">Đơn giá sau chiết khấu<br />(vnd)</th>}
                      <th className="border border-black px-1 py-1">Thành tiền<br />(vnd)</th>
                      <th className="border border-black px-1 py-1">Ghi chú</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((it, idx) => {
                      const discPct = Number(it.discount_pct || 0);
                      const rebatePct = Number(it.additional_rebate_pct || 0);
                      const netPrice = Number(it.unit_price_after_disc || 0) || Math.round(Number(it.unit_price || 0) * (1 - discPct / 100) * (1 - rebatePct / 100));
                      const lineTotal = Number(it.line_total || 0) || Math.round(Number(it.qty || 0) * netPrice);
                      return (
                        <tr key={idx} style={{ breakInside: 'avoid' }}>
                          <td className="border border-black px-1 py-1 text-center">{idx + 1}</td>
                          <td className="border border-black px-1 py-1 text-center font-mono text-[9px]">{it.product_code || ''}</td>
                          <td className="border border-black px-1 py-1 text-center font-mono text-[9px]">{it.barcode || ''}</td>
                          <td className="border border-black p-0.5 text-center">
                            {it.image_url ? (
                              <img src={it.image_url} alt={it.product_name} className="w-8 h-8 object-cover mx-auto" />
                            ) : ''}
                          </td>
                          <td className="border border-black px-1.5 py-1 text-center">{it.product_name}</td>
                          <td className="border border-black px-1 py-1 text-center">{it.unit || ''}</td>
                          <td className="border border-black px-1.5 py-1 text-right font-mono">{fmtVnDot(it.unit_price)}</td>
                          <td className="border border-black px-1 py-1 text-center">{it.qty}</td>
                          {hasAnyDiscount && <td className="border border-black px-1 py-1 text-center">{discPct > 0 ? `${discPct}%` : ''}</td>}
                          {hasAnyRebate && <td className="border border-black px-1 py-1 text-center">{rebatePct > 0 ? `${rebatePct}%` : ''}</td>}
                          {hasAnyPriceReduction && <td className="border border-black px-1.5 py-1 text-right font-mono">{fmtVnDot(netPrice)}</td>}
                          <td className="border border-black px-1.5 py-1 text-right font-mono">{fmtVnDot(lineTotal)}</td>
                          <td className="border border-black px-1 py-1">{it.remark || ''}</td>
                        </tr>
                      );
                    })}

                    {/* Totals */}
                    <tr>
                      <td colSpan={totalLabelColSpan} className="border border-black px-2 py-1 text-right font-bold">
                        TỔNG TIỀN TRƯỚC THUẾ / TOTAL AMOUNT
                      </td>
                      <td className="border border-black px-1.5 py-1 text-right font-mono font-bold">
                        {fmtVnDot(po.subtotal)}
                      </td>
                      <td className="border border-black"></td>
                    </tr>
                    <tr>
                      <td colSpan={totalLabelColSpan} className="border border-black px-2 py-1 text-right font-bold">
                        THUẾ / VAT {Number(po.vat_rate || 0) > 0 ? `(${po.vat_rate}%)` : ''}
                      </td>
                      <td className="border border-black px-1.5 py-1 text-right font-mono font-bold">
                        {vatAmt > 0 ? fmtVnDot(vatAmt) : '-'}
                      </td>
                      <td className="border border-black"></td>
                    </tr>
                    <tr className="bg-[#FFF2CC]">
                      <td colSpan={totalLabelColSpan} className="border border-black px-2 py-1 text-right font-bold">
                        TỔNG TIỀN SAU THUẾ / TOTAL AFTER VAT
                      </td>
                      <td className="border border-black px-1.5 py-1 text-right font-mono font-bold">
                        {fmtVnDot(grandTotal)}
                      </td>
                      <td className="border border-black"></td>
                    </tr>

                    {/* Payment Schedule Rows (from Payment Terms master) */}
                    {Number(po.is_sample) === 1 ? (
                      <tr>
                        <td colSpan={totalLabelColSpan} className="border border-black px-2 py-1.5 text-right italic">
                          Đơn hàng mẫu trưng bày / mẫu thử (Sample Order — không phát sinh công nợ thanh toán)
                        </td>
                        <td className="border border-black px-1.5 py-1.5 text-right font-mono">-</td>
                        <td className="border border-black"></td>
                      </tr>
                    ) : is2Tranche ? (
                      <>
                        <tr>
                          <td colSpan={totalLabelColSpan} className="border border-black px-2 py-1.5 text-right">
                            <div>{termObj?.p1_vn || `Thanh toán đợt 1 – ${p1Pct}% (trong vòng 10 ngày làm việc kể từ ngày ký PO)`}</div>
                            <div className="text-[9px]">{termObj?.p1_en || `1st Payment - ${p1Pct}% (within 10 working days from signing PO)`}</div>
                          </td>
                          <td className="border border-black px-1.5 py-1.5 text-right font-mono">{fmtVnDot(p1Amt)}</td>
                          <td className="border border-black"></td>
                        </tr>
                        <tr>
                          <td colSpan={totalLabelColSpan} className="border border-black px-2 py-1.5 text-right">
                            <div>{termObj?.p2_vn || `Thanh toán đợt 2 – ${p2Pct}% (trong vòng 30 ngày kể từ ngày nhận đủ hàng và hóa đơn VAT)`}</div>
                            <div className="text-[9px]">{termObj?.p2_en || `2nd Payment - ${p2Pct}% (within 30 days after receiving goods & valid VAT invoice)`}</div>
                          </td>
                          <td className="border border-black px-1.5 py-1.5 text-right font-mono">{fmtVnDot(p2Amt)}</td>
                          <td className="border border-black"></td>
                        </tr>
                      </>
                    ) : (
                      <tr>
                        <td colSpan={totalLabelColSpan} className="border border-black px-2 py-1.5 text-right">
                          <div>{termObj?.p1_vn || po.payment_terms_note || 'Thanh toán – 100% (trong vòng 30 ngày kể từ cuối tháng có ngày nhận hàng).'}</div>
                          <div className="text-[9px]">{termObj?.p1_en || 'Payment - 100% (within 30 days after the end of the month in which goods are received)'}</div>
                        </td>
                        <td className="border border-black px-1.5 py-1.5 text-right font-mono">{fmtVnDot(grandTotal)}</td>
                        <td className="border border-black"></td>
                      </tr>
                    )}
                  </tbody>
                </table>
                  );
                })()}

                {po.notes && (
                  <div className="text-[10px] pt-1">
                    <strong>Ghi chú / Notes:</strong> {po.notes}
                  </div>
                )}

                {/* Signatures */}
                <div className="grid grid-cols-2 gap-12 pt-5 text-center text-[11px]">
                  <div>
                    <div className="font-bold">Bên A/ INVOICE</div>
                    <div className="h-20" />
                    <div className="font-bold tracking-wide">HAMA TAKESHI</div>
                  </div>
                  <div>
                    <div className="font-bold">Bên B / VENDOR</div>
                    <div className="h-20" />
                  </div>
                </div>
              </div>
            );
          })()}

          {/* Official Footer (non-PO documents) */}
          {!isPoDoc && (
            <div className="mt-10 pt-3 border-t border-[#D6BCA5] text-[10px] text-center text-[#6e5543]">
              {benomFooter}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
