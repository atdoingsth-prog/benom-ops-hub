import { initDb, dbGet, dbRun } from '../db.mjs';

function parseDmy(raw) {
  const s = String(raw || '').trim();
  if (!s || /check/i.test(s)) return '';
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!m) return '';
  return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
}

const POS_2026 = [
  { po_date: '14/10/2026', po_no: 'BN261014', sc: '100821', sn: 'HỘ KINH DOANH TIỆM CÂY NGƯỜI LÀM VƯỜN', desc: 'Đơn hàng BN261014 PO Cloud 352970', req: '23/10/2026', conf: '23/10/2026', act: '23/10/2026', cloud: '352970', slip: '296071', inv: '624', vat: 0, tot: 14433325, appr: 'Approved', st: 'Delivered', term: '1T-30' },
  { po_date: '17/08/2026', po_no: 'BN260817', sc: '100891', sn: 'HỘ KINH DOANH GỐM NGHỆ', desc: 'Đơn hàng BN260817 PO Cloud 351613', req: '15/10/2026', conf: '13/10/2026', act: '13/10/2026', cloud: '351613', slip: '294851', inv: '19', vat: 0, tot: 26400000, appr: 'Approved', st: 'Delivered', term: '2T-10' },
  { po_date: '10/06/2026', po_no: 'BN261006', sc: '100891', sn: 'HỘ KINH DOANH GỐM NGHỆ', desc: 'Đơn hàng BN261006 PO Cloud 350539', req: '10/08/2026', conf: '10/08/2026', act: '10/12/2026', cloud: '350539', slip: '294306', inv: '17', vat: 0, tot: 12600000, appr: 'Approved', st: 'Delivered', term: '1 TIME' },
  { po_date: '07/07/2026', po_no: 'BN260707', sc: '100891', sn: 'HỘ KINH DOANH GỐM NGHỆ', desc: 'Đơn hàng BN260707 PO Cloud 350436', req: '10/08/2026', conf: '10/08/2026', act: '10/12/2026', cloud: '350436', slip: '294294', inv: '18', vat: 0, tot: 28880000, appr: 'Approved', st: 'Delivered', term: '2T-10' },
  { po_date: '18/09/2026', po_no: 'BN260918', sc: '100808', sn: 'CÔNG TY CỔ PHẦN CABAY', desc: 'Đơn hàng BN260918 PO Cloud 351612', req: '14/10/2026', conf: '15/10/2026', act: '22/10/2026', cloud: '351612', slip: '294957', inv: '167', vat: 3352000, tot: 45252000, appr: 'Approved', st: 'Delivered', term: '1T-30' },
  { po_date: '11/02/2026', po_no: 'BN261102', sc: '100807', sn: 'CÔNG TY TNHH ELEK', desc: 'Đơn hàng BN261102 PO Cloud 356795', req: '11/04/2026', conf: '11/04/2026', act: '11/04/2026', cloud: '356795', slip: '299759', inv: '584', vat: 21453174, tot: 289617849, appr: 'Approved', st: 'Completed', term: '1 TIME' },
  { po_date: '11/11/2026', po_no: 'BN261111_1', sc: '100806', sn: 'CÔNG TY TNHH CHẾ BIẾN LÂM SẢN VÀ THƯƠNG MẠI HIỂU ĐỨC', desc: 'Đơn hàng đặt cọc BN261111', req: '20/01/2027', conf: '25/01/2027', act: '', cloud: '', slip: '', inv: '', vat: 2700800, tot: 36460800, appr: 'Approved', st: 'Confirmed', term: '2T-10' },
  { po_date: '27/10/2026', po_no: 'BN261027_1', sc: '100808', sn: 'CÔNG TY CỔ PHẦN CABAY', desc: 'Đơn hàng BN261027 PO Cloud 357309', req: '11/02/2026', conf: '11/06/2026', act: '11/09/2026', cloud: '357309', slip: '299761', inv: '180', vat: 1336000, tot: 18036000, appr: 'Approved', st: 'Delivered', term: '1T-30' },
  { po_date: '27/10/2026', po_no: 'BN261027_2', sc: '100821', sn: 'HỘ KINH DOANH TIỆM CÂY NGƯỜI LÀM VƯỜN', desc: 'Đơn hàng BN261027 PO Cloud 357310', req: '11/07/2026', conf: '11/07/2026', act: '11/07/2026', cloud: '357310', slip: '299730', inv: '625', vat: 0, tot: 13474075, appr: 'Approved', st: 'Delivered', term: '1T-30' },
  { po_date: '04/11/2026', po_no: 'BN261104', sc: '100900', sn: 'CÔNG TY CỔ PHẦN INARA VIỆT NAM HOLDING', desc: 'Đơn hàng đặt cọc BN261104', req: '25/11/2026', conf: '25/11/2026', act: '', cloud: '', slip: '', inv: '', vat: 11623680, tot: 156919680, appr: 'Approved', st: 'Confirmed', term: '2T-15' },
  { po_date: '10/11/2026', po_no: 'BN261110', sc: '100821', sn: 'HỘ KINH DOANH TIỆM CÂY NGƯỜI LÀM VƯỜN', desc: 'Đơn hàng BN261110 PO CLOUD 358859', req: '16/11/2026', conf: '17/11/2026', act: '17/11/2026', cloud: '358859', slip: '301373', inv: '626', vat: 0, tot: 10525920, appr: 'Approved', st: 'Delivered', term: '1T-30' },
  { po_date: '21/10/2026', po_no: 'BN261021', sc: '100820', sn: 'CÔNG TY TNHH MỘT THÀNH VIÊN LÝ GIA VIÊN', desc: 'Đơn hàng BN261021 PO CLOUD 359770', req: '27/10/2026', conf: '23/11/2026', act: '23/11/2026', cloud: '359770', slip: '302443', inv: '25384', vat: 1827780, tot: 24675030, appr: 'Approved', st: 'Delivered', term: '1T-30' },
  { po_date: '25/11/2026', po_no: 'BN261125', sc: '100819', sn: 'CÔNG TY TNHH SPRINGHILL VIETNAM', desc: 'Đơn hàng BN261125 PO CLOUD 362367', req: '30/11/2026', conf: '30/11/2026', act: '30/11/2026', cloud: '362367', slip: '303897', inv: '400', vat: 552222, tot: 7455000, appr: 'Approved', st: 'Delivered', term: '2T-10' },
  { po_date: '26/11/2026', po_no: 'BN261126', sc: '100821', sn: 'HỘ KINH DOANH TIỆM CÂY NGƯỜI LÀM VƯỜN', desc: 'Đơn hàng BN261126 PO CLOUD 362281', req: '27/11/2026', conf: '27/11/2026', act: '27/11/2026', cloud: '362281', slip: '303460', inv: '627', vat: 0, tot: 3518515, appr: 'Approved', st: 'Delivered', term: '1T-30' },
  { po_date: '11/11/2026', po_no: 'BN261111_2', sc: '100810', sn: 'CÔNG TY TNHH BEES4LIFE', desc: 'Đơn hàng BN261111 PO CLOUD 362475', req: '01/12/2026', conf: '03/12/2026', act: '03/12/2026', cloud: '362475', slip: '304508', inv: '255', vat: 4566400, tot: 61646400, appr: 'Approved', st: 'Delivered', term: '2T-10-10' },
  { po_date: '17/11/2026', po_no: 'BN261117', sc: '100820', sn: 'CÔNG TY TNHH MỘT THÀNH VIÊN LÝ GIA VIÊN', desc: 'Đơn hàng BN261117 PO CLOUD 362476', req: '18/11/2026', conf: '02/12/2026', act: '02/12/2026', cloud: '362476', slip: '304504', inv: '26341', vat: 192480, tot: 2598480, appr: 'Approved', st: 'Delivered', term: '1T-30' },
  { po_date: '18/12/2026', po_no: 'BN261218', sc: '100814', sn: 'CÔNG TY TNHH THƯƠNG MẠI BLUE IN GREEN', desc: 'Cà phê hạt BIG 150gr (6 SKU)', req: '26/12/2026', conf: '26/12/2026', act: '', cloud: '', slip: '', inv: '', vat: 1516100, tot: 20467350, appr: 'Approved', st: 'Confirmed', term: '1T-30', file: 'https://drive.google.com/file/d/17hECGzu8EIErEno-HpHd4KikFzjyZ1JF/view?usp=drivesdk' },
  { po_date: '23/12/2026', po_no: 'BN261223', sc: '100821', sn: 'HỘ KINH DOANH TIỆM CÂY NGƯỜI LÀM VƯỜN', desc: 'Cây xanh, Kokedama, Terrarium & Khay lót chậu (11 SKU)', req: '30/12/2026', conf: '30/12/2026', act: '', cloud: '', slip: '', inv: '', vat: 0, tot: 11140730, appr: 'Approved', st: 'Draft', term: '1T-30', file: 'https://drive.google.com/file/d/1T2DKVYKT3ccjzC1asTJKpy_CtXJgP7MI/view?usp=drivesdk' },
];

const PAYMENTS_2026 = [
  ['BN261014', '352970', 'HỘ KINH DOANH TIỆM CÂY NGƯỜI LÀM VƯỜN', '1T-30', 1, 100, 14433325, '23/10/2026', '30/11/2026', '', 'Pending'],
  ['BN260817', '351613', 'HỘ KINH DOANH GỐM NGHỆ', '2T-10', 1, 50, 13200000, '17/08/2026', '31/08/2026', '', 'Paid'],
  ['BN260817', '351613', 'HỘ KINH DOANH GỐM NGHỆ', '2T-10', 2, 50, 13200000, '13/10/2026', '30/11/2026', '', 'Pending'],
  ['BN261006', '350539', 'HỘ KINH DOANH GỐM NGHỆ', '1 TIME', 1, 100, 12600000, '10/12/2026', '', '', 'Pending'],
  ['BN260707', '350436', 'HỘ KINH DOANH GỐM NGHỆ', '2T-10', 1, 74.45, 21500000, '07/07/2026', '21/07/2026', '', 'Paid'],
  ['BN260707', '350436', 'HỘ KINH DOANH GỐM NGHỆ', '2T-10', 2, 25.55, 7380000, '10/12/2026', '30/01/2027', '', 'Pending'],
  ['BN260918', '351612', 'CÔNG TY CỔ PHẦN CABAY', '1T-30', 1, 100, 45252000, '22/10/2026', '30/11/2026', '', 'Pending'],
  ['BN261102', '356795', 'CÔNG TY TNHH ELEK', '1 TIME', 1, 100, 289617849, '04/11/2026', '', '02/11/2026', 'Paid'],
  ['BN261111_1', '', 'CÔNG TY TNHH CHẾ BIẾN LÂM SẢN VÀ THƯƠNG MẠI HIỂU ĐỨC', '2T-10', 1, 50, 18230400, '11/11/2026', '25/11/2026', '', 'Pending'],
  ['BN261111_1', '', 'CÔNG TY TNHH CHẾ BIẾN LÂM SẢN VÀ THƯƠNG MẠI HIỂU ĐỨC', '2T-10', 2, 50, 18230400, '', '', '', 'Pending'],
  ['BN261027_1', '357309', 'CÔNG TY CỔ PHẦN CABAY', '1T-30', 1, 100, 18036000, '09/11/2026', '30/12/2026', '', 'Pending'],
  ['BN261027_2', '357310', 'HỘ KINH DOANH TIỆM CÂY NGƯỜI LÀM VƯỜN', '1T-30', 1, 100, 13474075, '07/11/2026', '30/12/2026', '', 'Pending'],
  ['BN261104', '', 'CÔNG TY CỔ PHẦN INARA VIỆT NAM HOLDING', '2T-15', 1, 50, 78459840, '04/11/2026', '25/11/2026', '', 'Pending'],
  ['BN261104', '', 'CÔNG TY CỔ PHẦN INARA VIỆT NAM HOLDING', '2T-15', 2, 50, 78459840, '', '', '', 'Pending'],
  ['BN261110', '358859', 'HỘ KINH DOANH TIỆM CÂY NGƯỜI LÀM VƯỜN', '1T-30', 1, 100, 10525920, '17/11/2026', '30/12/2026', '', 'Pending'],
  ['BN261021', '359770', 'CÔNG TY TNHH MỘT THÀNH VIÊN LÝ GIA VIÊN', '1T-30', 1, 100, 24675030, '23/11/2026', '30/12/2026', '', 'Pending'],
  ['BN261125', '362367', 'CÔNG TY TNHH SPRINGHILL VIETNAM', '2T-10', 1, 100, 7455000, '25/11/2026', '09/12/2026', '', 'Pending'],
  ['BN261126', '362281', 'HỘ KINH DOANH TIỆM CÂY NGƯỜI LÀM VƯỜN', '1T-30', 1, 100, 3518515, '27/11/2026', '30/12/2026', '', 'Pending'],
  ['BN261111_2', '362475', 'CÔNG TY TNHH BEES4LIFE', '2T-10-10', 1, 50, 30823200, '11/11/2026', '25/11/2026', '', 'Pending'],
  ['BN261111_2', '362475', 'CÔNG TY TNHH BEES4LIFE', '2T-10-10', 2, 50, 30823200, '03/12/2026', '10/01/2027', '', 'Pending'],
  ['BN261117', '362476', 'CÔNG TY TNHH MỘT THÀNH VIÊN LÝ GIA VIÊN', '1T-30', 1, 100, 2598480, '02/12/2026', '30/01/2027', '', 'Pending'],
  ['BN261218', '', 'CÔNG TY TNHH THƯƠNG MẠI BLUE IN GREEN', '1T-30', 1, 100, 20467350, '', '', '', 'Pending'],
  ['BN261223', '', 'HỘ KINH DOANH TIỆM CÂY NGƯỜI LÀM VƯỜN', '1T-30', 1, 100, 11140730, '', '', '', 'Pending'],
];

async function run() {
  await initDb();
  let poInserted = 0;
  const poIdByNo = new Map();

  for (const p of POS_2026) {
    const existing = await dbGet(`SELECT id FROM purchase_orders WHERE po_no = ?`, [p.po_no]);
    if (existing) {
      poIdByNo.set(p.po_no, existing.id);
      continue;
    }
    const partner = await dbGet(`SELECT * FROM partners WHERE code = ?`, [p.sc]);
    const subtotal = Math.max(0, p.tot - p.vat);
    const vatRate = p.vat > 0 ? 8 : 0;
    const isFactory = ['100806', '100807', '100808', '100809', '100891', '100815', '100830', '100831'].includes(p.sc);
    const r = await dbRun(`
      INSERT INTO purchase_orders (
        po_no, revision_no, po_date, po_category, contract_no,
        supplier_code, supplier_name, vendor_legal_name, vendor_tax_code,
        vendor_address, vendor_bank_account, vendor_bank_name,
        ship_to_warehouse, delivery_schedule, requested_delivery_date,
        confirmed_delivery_date, actual_delivery_date,
        po_cloud_no, purchase_slip_no, invoice_no,
        subtotal, vat_rate, vat_amount, total_after_vat,
        payment_mode, payment_term_code, approval_status, status,
        description, approval_file_url, is_sample, created_by
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    `, [
      p.po_no, 1, parseDmy(p.po_date), isFactory ? 'FACTORY' : 'TRADING', partner?.contract_no || '',
      p.sc, p.sn, partner?.legal_name || p.sn, partner?.tax_code || '',
      partner?.address || '', partner?.bank_account || '', partner?.bank_name || '',
      '3001', parseDmy(p.conf || p.req), parseDmy(p.req),
      parseDmy(p.conf), parseDmy(p.act),
      p.cloud, p.slip, p.inv,
      subtotal, vatRate, p.vat, p.tot,
      p.term.startsWith('2T') ? '50_50' : '100_NET30', p.term, p.appr, p.st,
      p.desc, p.file || '', 0, 'Phạm Thị Thảo',
    ]);
    poIdByNo.set(p.po_no, r.lastInsertRowid);
    poInserted++;
  }

  let payInserted = 0;
  for (const row of PAYMENTS_2026) {
    const [poNo, cloudNo, supName, term, pNo, pct, amt, trig, due, paid, st] = row;
    const dup = await dbGet(`SELECT id FROM po_payments WHERE po_no = ? AND payment_no = ?`, [poNo, pNo]);
    if (dup) continue;
    const poId = poIdByNo.get(poNo) || null;
    const stage = pNo === 1 && term.startsWith('2T')
      ? `Đợt 1 (${pct}%)`
      : pNo === 2
        ? `Đợt 2 (${pct}%)`
        : `Thanh toán 100%`;
    await dbRun(`
      INSERT INTO po_payments (
        po_id, po_no, po_cloud_no, supplier_name, payment_stage,
        payment_term_code, payment_no, payment_pct, amount_vnd,
        trigger_date, due_date, paid_date, status, created_by
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    `, [
      poId, poNo, cloudNo, supName, stage,
      term, pNo, pct, amt,
      parseDmy(trig), parseDmy(due), parseDmy(paid), st, 'Phạm Thị Thảo',
    ]);
    payInserted++;
  }

  console.log(`Seeded POs: ${poInserted} inserted (${POS_2026.length} total), Payments: ${payInserted} inserted (${PAYMENTS_2026.length} total).`);
  process.exit(0);
}

run().catch(e => { console.error(e); process.exit(1); });
