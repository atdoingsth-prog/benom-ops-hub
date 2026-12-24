import { Router } from 'express';
import * as XLSX from 'xlsx';
import { dbAll, dbBatch, dbGet, dbRun } from '../db.mjs';
import { requirePerm } from '../auth.mjs';
import { getServerCache, setServerCache } from '../lib/cache.mjs';
import {
  clearServerCache,
  fastCsvLine,
  getVnIsoDate,
  logAudit,
  upload,
  wrap,
} from '../lib/helpers.mjs';
import { loadPosReceiptsLean } from '../lib/posCache.mjs';

export const store1001Router = Router();

// ─── STORE 1001 (AEON MALL BÌNH TÂN POP-UP) ──────────────────
// Context: ERP is still shared under Store 3001; physical stock comes from
// Pivot scan CSV (`store_1001_stock`) and revenue is isolated via POS Terminal 20
// (cashier/sales staff "BÙI PHẠM THANH XUÂN").

async function buildStore1001Report() {
  const latestErpRow = await dbGet(`SELECT MAX(target_month) as m FROM erp_snapshots WHERE store_code = '3001'`);
  const latest3001 = latestErpRow?.m || '';

  const [scanRows, erp3001Rows, allPosReceipts, productRows] = await Promise.all([
    dbAll(`SELECT barcode, product_name, scan_qty, scan_date, note, updated_by, updated_at FROM store_1001_stock ORDER BY scan_qty DESC, barcode ASC`),
    latest3001
      ? dbAll(`SELECT barcode, product_name, supplier_code, layer1, close_qty, close_cst FROM erp_snapshots WHERE store_code = '3001' AND target_month = ?`, [latest3001])
      : Promise.resolve([]),
    loadPosReceiptsLean(),
    dbAll(`SELECT barcode, name_vn, name_en, supplier_name, supplier_code, category, retail_price, cost_price FROM products`),
  ]);

  const posReceipts = allPosReceipts
    .filter(r => String(r.store_code || '3001') === '1001')
    .sort((a, b) => String(b.sales_date || '').localeCompare(String(a.sales_date || '')) || String(b.slip_no || '').localeCompare(String(a.slip_no || '')));

  const erpMap = new Map(erp3001Rows.map(r => [String(r.barcode).trim(), r]));
  const prodMap = new Map(productRows.map(p => [String(p.barcode).trim(), p]));

  let totalScanQty = 0;
  let totalCostVal = 0;
  let totalRetailVal = 0;
  let overErpCount = 0;
  let missingInErpCount = 0;
  let latestScanDate = '';
  const bySupplier = new Map();
  const byCategory = new Map();

  const items = scanRows.map(r => {
    const bc = String(r.barcode || '').trim();
    const scanQty = Number(r.scan_qty) || 0;
    const erp = erpMap.get(bc);
    const prod = prodMap.get(bc);
    const erp3001Qty = erp ? Number(erp.close_qty) || 0 : 0;
    const erp3001Cst = erp ? Number(erp.close_cst) || 0 : 0;
    const unitCost = erp3001Qty > 0 && erp3001Cst > 0
      ? Math.round(erp3001Cst / erp3001Qty)
      : Math.round(Number(prod?.cost_price) || 0);
    const costVal = Math.round(unitCost * scanQty);
    const retailPrice = Number(prod?.retail_price) || 0;
    const retailVal = Math.round(retailPrice * scanQty);
    const parkson3001Est = erp3001Qty - scanQty;

    let reconStatus = 'ok';
    if (!erp) {
      reconStatus = 'missing_erp';
      missingInErpCount += 1;
    } else if (scanQty > erp3001Qty) {
      reconStatus = 'over_erp';
      overErpCount += 1;
    }

    const supplier = prod?.supplier_name || erp?.supplier_code || prod?.supplier_code || 'Khác';
    const layer1 = erp?.layer1 || prod?.category || 'Khác';

    totalScanQty += scanQty;
    totalCostVal += costVal;
    totalRetailVal += retailVal;
    if (r.scan_date && r.scan_date > latestScanDate) latestScanDate = r.scan_date;

    const sup = bySupplier.get(supplier) || { supplier, skus: 0, qty: 0, cost_val: 0 };
    sup.skus += 1; sup.qty += scanQty; sup.cost_val += costVal;
    bySupplier.set(supplier, sup);

    const cat = byCategory.get(layer1) || { layer1, skus: 0, qty: 0, cost_val: 0 };
    cat.skus += 1; cat.qty += scanQty; cat.cost_val += costVal;
    byCategory.set(layer1, cat);

    return {
      barcode: bc,
      product_name: prod?.name_vn || r.product_name || erp?.product_name || bc,
      name_en: prod?.name_en || '',
      supplier,
      layer1,
      scan_qty: scanQty,
      scan_date: r.scan_date || '',
      erp3001_qty: erp3001Qty,
      parkson3001_est_qty: parkson3001Est,
      unit_cost: unitCost,
      cost_val: costVal,
      retail_price: retailPrice,
      retail_val: retailVal,
      recon_status: reconStatus,
      note: r.note || '',
      updated_by: r.updated_by || '',
      updated_at: r.updated_at || '',
    };
  });

  // Aggregate POS 20 (Bùi Phạm Thanh Xuân)
  let posSlips = 0;
  let posReturns = 0;
  let posItems = 0;
  let posNetSalesIncl = 0;
  let posMinDate = '';
  let posMaxDate = '';
  const payTotals = { cash: 0, credit: 0, bank: 0, momo: 0, vnpay: 0, receivable: 0, voucher: 0 };
  const dailyMap = new Map();
  const monthlyMap = new Map();
  const staffSet = new Set();

  for (const p of posReceipts) {
    const isSale = p.div_type === 'Sales';
    const isReturn = p.div_type === 'Return';
    const isActive = isSale || isReturn;
    const rev = Number(p.net_sales_incl) || 0;
    const qty = Number(p.items) || 0;
    if (p.sales_staff) staffSet.add(p.sales_staff);

    if (isSale) posSlips += 1;
    if (isReturn) posReturns += 1;
    if (isActive) {
      posItems += qty;
      posNetSalesIncl += rev;
      if (p.sales_date && (!posMinDate || p.sales_date < posMinDate)) posMinDate = p.sales_date;
      if (p.sales_date && (!posMaxDate || p.sales_date > posMaxDate)) posMaxDate = p.sales_date;
      payTotals.cash += Number(p.cash) || 0;
      payTotals.credit += Number(p.credit) || 0;
      payTotals.bank += Number(p.bank) || 0;
      payTotals.momo += Number(p.momo) || 0;
      payTotals.vnpay += Number(p.vnpay) || 0;
      payTotals.receivable += Number(p.receivable) || 0;
      payTotals.voucher += (Number(p.change_voucher) || 0) + (Number(p.excess_voucher) || 0);

      if (p.sales_date) {
        const d = dailyMap.get(p.sales_date) || { date: p.sales_date, slips: 0, items: 0, revenue: 0 };
        if (isSale) d.slips += 1;
        d.items += qty;
        d.revenue += rev;
        dailyMap.set(p.sales_date, d);
      }
      if (p.sales_month) {
        const m = monthlyMap.get(p.sales_month) || { month: p.sales_month, slips: 0, items: 0, revenue: 0 };
        if (isSale) m.slips += 1;
        m.items += qty;
        m.revenue += rev;
        monthlyMap.set(p.sales_month, m);
      }
    }
  }

  return {
    summary: {
      sku_count: items.length,
      total_scan_qty: totalScanQty,
      total_cost_val: Math.round(totalCostVal),
      total_retail_val: Math.round(totalRetailVal),
      erp3001_latest_month: latest3001,
      over_erp_count: overErpCount,
      missing_in_erp_count: missingInErpCount,
      scan_date: latestScanDate,
      pos_slips: posSlips,
      pos_returns: posReturns,
      pos_items: posItems,
      pos_net_sales_incl: Math.round(posNetSalesIncl),
      pos_avg_slip_val: posSlips > 0 ? Math.round(posNetSalesIncl / posSlips) : 0,
      pos_min_date: posMinDate,
      pos_max_date: posMaxDate,
      pos_staff_names: Array.from(staffSet),
    },
    suppliers: Array.from(bySupplier.values()).sort((a, b) => b.cost_val - a.cost_val || b.qty - a.qty),
    categories: Array.from(byCategory.values()).sort((a, b) => b.cost_val - a.cost_val || b.qty - a.qty),
    items,
    pos: {
      payments: payTotals,
      daily: Array.from(dailyMap.values()).sort((a, b) => a.date.localeCompare(b.date)),
      monthly: Array.from(monthlyMap.values()).sort((a, b) => b.month.localeCompare(a.month)),
      receipts: posReceipts.slice(0, 200),
      total_receipts: posReceipts.length,
    },
  };
}

store1001Router.get('/api/warehouse/store1001', requirePerm('warehouse', 'view'), wrap(async (_req, res) => {
  const cacheKey = 'wh:store1001';
  const cached = getServerCache(cacheKey);
  if (cached) return res.json(cached);
  const report = await buildStore1001Report();
  res.json(setServerCache(cacheKey, report, 30000));
}));

store1001Router.post('/api/warehouse/store1001/import', requirePerm('warehouse', 'export'), upload.single('file'), wrap(async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Vui lòng chọn file CSV Pivot Scan của Store 1001.' });
  const raw = req.file.buffer.toString('utf8').replace(/^\uFEFF/, '');
  const lines = raw.split(/\r?\n/).filter(l => l.trim().length > 0);
  if (lines.length < 2) return res.status(400).json({ error: 'File CSV trống hoặc không có dòng dữ liệu.' });

  const header = fastCsvLine(lines[0]).map(h => h.trim().toLowerCase());
  const bcIdx = header.findIndex(h => h.includes('barcode') || h.includes('mã vạch') || h === 'sku');
  const nameIdx = header.findIndex(h => h.includes('tên') || h.includes('product') || h.includes('name'));
  const qtyIdx = header.findIndex(h => h.includes('số lượng') || h.includes('qty') || h.includes('quantity') || h.includes('sum'));
  if (bcIdx < 0 || qtyIdx < 0) {
    return res.status(400).json({ error: 'Không tìm thấy cột Barcode hoặc Số lượng trong file CSV.' });
  }

  const scanDate = String(req.body?.scan_date || getVnIsoDate()).trim() || getVnIsoDate();
  const replaceAll = String(req.body?.replace ?? '1') !== '0';
  const aggregated = new Map();

  for (let i = 1; i < lines.length; i++) {
    const cols = fastCsvLine(lines[i]);
    const bc = String(cols[bcIdx] || '').trim();
    if (!bc || /grand\s*total|tổng\s*cộng|total/i.test(bc)) continue;
    const qtyRaw = String(cols[qtyIdx] || '0').replace(/,/g, '').trim();
    const qty = Math.round(Number(qtyRaw));
    if (!Number.isFinite(qty) || qty < 0) continue;
    const pName = nameIdx >= 0 ? String(cols[nameIdx] || '').trim() : '';
    const prev = aggregated.get(bc);
    aggregated.set(bc, {
      barcode: bc,
      product_name: pName || prev?.product_name || '',
      scan_qty: (prev?.scan_qty || 0) + qty,
    });
  }

  const rows = Array.from(aggregated.values());
  if (rows.length === 0) return res.status(400).json({ error: 'Không đọc được dòng Barcode hợp lệ nào từ CSV.' });

  if (replaceAll) {
    await dbRun(`DELETE FROM store_1001_stock`);
  }
  const sql = `
    INSERT INTO store_1001_stock (barcode, product_name, scan_qty, scan_date, note, updated_by, updated_at)
    VALUES (?, ?, ?, ?, 'Import Pivot Scan CSV', ?, datetime('now', '+7 hours'))
    ON CONFLICT(barcode) DO UPDATE SET
      product_name = CASE WHEN excluded.product_name != '' THEN excluded.product_name ELSE store_1001_stock.product_name END,
      scan_qty = excluded.scan_qty,
      scan_date = excluded.scan_date,
      note = excluded.note,
      updated_by = excluded.updated_by,
      updated_at = excluded.updated_at
  `;
  for (let i = 0; i < rows.length; i += 100) {
    await dbBatch(rows.slice(i, i + 100).map(r => ({
      sql,
      args: [r.barcode, r.product_name, r.scan_qty, scanDate, req.user.full_name || req.user.email],
    })));
  }

  const totalQty = rows.reduce((s, r) => s + r.scan_qty, 0);
  clearServerCache();
  await logAudit(req.user, 'IMPORT', 'STORE_1001', scanDate, `Nạp Pivot Scan Store 1001: ${rows.length} SKU, tổng ${totalQty} sp (${replaceAll ? 'thay thế toàn bộ' : 'cộng dồn/cập nhật'})`);
  res.json({ ok: true, imported_skus: rows.length, total_qty: totalQty, scan_date: scanDate, replaced: replaceAll });
}));

store1001Router.put('/api/warehouse/store1001/item', requirePerm('warehouse', 'update'), wrap(async (req, res) => {
  const barcode = String(req.body?.barcode || '').trim();
  const productName = String(req.body?.product_name || '').trim();
  const scanQty = Math.round(Number(req.body?.scan_qty));
  const note = String(req.body?.note || '').trim();
  const scanDate = String(req.body?.scan_date || getVnIsoDate()).trim() || getVnIsoDate();
  if (!barcode) return res.status(400).json({ error: 'Thiếu Barcode sản phẩm.' });
  if (!Number.isFinite(scanQty) || scanQty < 0) return res.status(400).json({ error: 'Số lượng tồn không hợp lệ (>= 0).' });

  await dbRun(`
    INSERT INTO store_1001_stock (barcode, product_name, scan_qty, scan_date, note, updated_by, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, datetime('now', '+7 hours'))
    ON CONFLICT(barcode) DO UPDATE SET
      product_name = CASE WHEN excluded.product_name != '' THEN excluded.product_name ELSE store_1001_stock.product_name END,
      scan_qty = excluded.scan_qty,
      scan_date = excluded.scan_date,
      note = excluded.note,
      updated_by = excluded.updated_by,
      updated_at = excluded.updated_at
  `, [barcode, productName, scanQty, scanDate, note, req.user.full_name || req.user.email]);

  clearServerCache();
  await logAudit(req.user, 'UPDATE', 'STORE_1001', barcode, `Cập nhật tồn Store 1001 SKU ${barcode}: ${scanQty} sp${note ? ` (${note})` : ''}`);
  res.json({ ok: true, barcode, scan_qty: scanQty });
}));

store1001Router.delete('/api/warehouse/store1001/item/:barcode', requirePerm('warehouse', 'delete'), wrap(async (req, res) => {
  const barcode = String(req.params.barcode || '').trim();
  if (!barcode) return res.status(400).json({ error: 'Thiếu Barcode sản phẩm.' });
  await dbRun(`DELETE FROM store_1001_stock WHERE barcode = ?`, [barcode]);
  clearServerCache();
  await logAudit(req.user, 'DELETE', 'STORE_1001', barcode, `Xóa SKU ${barcode} khỏi danh sách tồn Store 1001`);
  res.json({ ok: true, deleted: barcode });
}));

store1001Router.get('/api/warehouse/store1001/export', requirePerm('warehouse', 'export'), wrap(async (_req, res) => {
  const report = await buildStore1001Report();
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(
    report.items.map(it => ({
      Barcode: it.barcode,
      'Tên sản phẩm': it.product_name,
      NCC: it.supplier,
      'Ngành hàng': it.layer1,
      'Tồn Pivot Scan 1001': it.scan_qty,
      'ERP 3001 (Gộp)': it.erp3001_qty,
      'Ước tính thực tại 3001 (Parkson)': it.parkson3001_est_qty,
      'Đơn giá vốn': it.unit_cost,
      'Giá trị vốn 1001': it.cost_val,
      'Giá bán lẻ': it.retail_price,
      'Trạng thái đối chiếu': it.recon_status === 'over_erp' ? 'Vượt tồn ERP 3001' : it.recon_status === 'missing_erp' ? 'Chưa có trên ERP 3001' : 'Khớp / Hợp lệ',
      'Ngày scan': it.scan_date,
      'Ghi chú': it.note,
    }))
  ), 'Stock_1001_vs_3001');

  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(
    report.pos.receipts.map(r => ({
      'Số phiếu (Slip)': r.slip_no,
      'Ngày bán': r.sales_date,
      'POS Terminal': r.pos_terminal,
      'Nhân viên': r.sales_staff,
      'Loại': r.div_type,
      'Số SP': r.items,
      'Doanh thu (Gồm VAT)': r.net_sales_incl,
      'Tiền mặt': r.cash,
      'Thẻ': r.credit,
      'Chuyển khoản': r.bank,
      'MoMo': r.momo,
      'VNPay': r.vnpay,
    }))
  ), 'POS20_Revenue_1001');

  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  res.setHeader('Content-Disposition', `attachment; filename="Benom_Store1001_AeonBinhTan_${getVnIsoDate()}.xlsx"`);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.send(buf);
}));

