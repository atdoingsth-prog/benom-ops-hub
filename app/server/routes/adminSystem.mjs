import { Router } from 'express';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { dbAll, dbGet, dbRun, getDbPerfStats, isCloudDb } from '../db.mjs';
import { getCacheStats } from '../lib/cache.mjs';

const gzipAsync = promisify(zlib.gzip);
import { requirePerm } from '../auth.mjs';
import { clearServerCache, getVnDateTime, getVnIsoDate, logAudit, wrap } from '../lib/helpers.mjs';

export const adminSystemRouter = Router();

adminSystemRouter.get('/api/audit-logs', requirePerm('system', 'view'), wrap(async (req, res) => {
  const entityType = String(req.query.entity_type || '').trim();
  const q = String(req.query.q || '').trim();
  const limit = Math.min(200, Math.max(10, Number(req.query.limit) || 100));
  let sql = 'SELECT * FROM audit_logs WHERE 1=1';
  const params = [];
  if (entityType) {
    sql += ' AND entity_type = ?';
    params.push(entityType);
  }
  if (q) {
    sql += ' AND (summary LIKE ? OR entity_id LIKE ? OR user_name LIKE ? OR action LIKE ?)';
    params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
  }
  sql += ` ORDER BY id DESC LIMIT ${limit}`;
  res.json(await dbAll(sql, params));
}));

adminSystemRouter.get('/api/admin/system-status', requirePerm('system', 'export'), wrap(async (_req, res) => {
  const mem = process.memoryUsage();
  const tableSpecs = [
    ['products', 'Master SKU', 'Master SKUs'],
    ['erp_snapshots', 'ERP Snapshots', 'ERP Snapshots'],
    ['orders', 'Đơn giao & lắp', 'Delivery & Install Orders'],
    ['order_items', 'Dòng SP trong đơn', 'Order Line Items'],
    ['handovers', 'Biên bản BM-01/05', 'Handovers (BM-01/05)'],
    ['warehouse_slips', 'Phiếu Kho 9005', 'Warehouse Slips (9005)'],
    ['pos_slips', 'Hóa đơn POS', 'POS Slips'],
    ['delivery_tracking', 'Theo dõi 3PL', '3PL Delivery Tracking'],
    ['warranty_tickets', 'Bảo hành BM-02', 'Warranty Tickets (BM-02)'],
    ['bm03_inspections', 'Kiểm định BM-03', 'Inspections (BM-03)'],
    ['bm04_incidents', 'Sự cố 3PL BM-04', '3PL Claims (BM-04)'],
    ['qc_factory_returns', 'QC Xưởng NCC', 'Factory QC Returns'],
    ['spare_parts', 'Kho Ngũ Kim KTV', 'Tech Spare Parts'],
    ['product_guides', 'Thư viện HDLR/HDBQ', 'Assembly & Care Guides'],
    ['purchase_orders', 'Đơn Đặt Hàng (PO)', 'Purchase Orders (PO)'],
    ['payment_terms', 'Mã Điều khoản Thanh toán', 'Payment Terms'],
    ['po_payments', 'Công nợ & Thanh toán NCC', 'Supplier AP Payments'],
    ['partner_contracts', 'Hợp đồng & NDA NCC', 'Supplier Contracts & NDA'],
    ['clearance_proposals', 'Đề xuất Clearance / Xả hàng', 'Clearance Proposals'],
    ['npd_projects', 'Dự án NPD & Duyệt Mẫu', 'NPD & Sample Projects'],
    ['qc_lot_inspections', 'QC Kiểm hàng Lô (AQL & CAPA)', 'QC Lot Inspections (AQL)'],
    ['partners', 'Hồ sơ Nhà cung cấp', 'Suppliers Directory'],
    ['supplier_evaluations', 'Đánh giá NCC (Định tính Quý)', 'Supplier Evaluations'],
    ['supplier_po_ledger', 'Lịch sử PO NCC 2025–2026', 'Supplier PO Ledger'],
    ['supplier_cloud_receipts', 'Phiếu nhập Cloud 3001/9005', 'Supplier Cloud Receipts'],
    ['supplier_sku_baseline', 'Dữ liệu SKU Bán & Tồn NCC', 'Supplier SKU Baseline'],
    ['members', 'Khách hàng Thành viên', 'Members (CRM)'],
    ['member_slips', 'Hóa đơn Liên kết Thành viên', 'Member Linked Slips'],
    ['vouchers', 'Chương trình E-Voucher', 'E-Voucher Programs'],
    ['member_vouchers', 'Ví Voucher đã cấp phát', 'Issued Member Vouchers'],
    ['member_care_logs', 'Chăm sóc Nội thất & Quà tặng', 'Home Care & Gift Logs'],
    ['monthly_gp_adjustments', 'Điều chỉnh GP% (Claimback)', 'GP% Adjustments (Claimback)'],
    ['stock_aging_snapshots', 'Aging Stock (Nhóm hàng)', 'Aging Stock (Category)'],
    ['stock_aging_items', 'Aging Stock (Barcode)', 'Aging Stock (Barcode)'],
    ['erp_purchase_receipts', 'Lịch sử Phiếu Nhập ERP (PO)', 'ERP Purchase Receipts'],
    ['shipping_tariffs', 'Bảng cước 3PL', '3PL Shipping Tariffs'],
    ['customer_insights', 'Customer Insight (5W+1H)', 'Customer Insights (5W+1H)'],
    ['pos_weekly_sales', 'Doanh số POS theo Tuần', 'POS Weekly Sales'],
    ['pos_receipts', 'Hóa đơn POS (Header)', 'POS Receipts (Header)'],
    ['layer1_monthly_sales', 'Ngành hàng Layer 1 (Tháng)', 'Layer 1 Monthly Sales'],
    ['store_1001_stock', 'Store 1001 (Pivot Scan)', 'Store 1001 Stock'],
    ['staff_sales_kpis', 'KPI Doanh thu Nhân viên', 'Staff Sales KPIs'],
    ['order_meta_overrides', 'Kênh bán & NV Sale (Đơn)', 'Order Channel & Sales Rep'],
    ['sales_channels', 'Danh mục Kênh Online', 'Online Sales Channels'],
    ['sales_bonus_periods', 'Kỳ thưởng Nhân viên', 'Sales Bonus Periods'],
    ['sales_bonus_staff', 'Danh sách & ĐK Thưởng NV', 'Sales Bonus Staff'],
    ['sales_bonus_transparency', 'Biên bản minh bạch Thưởng', 'Bonus Transparency Logs'],
    ['store_cycle_counts', 'Phiếu Kiểm kê Store 3001', 'Store 3001 Cycle Counts'],
    ['store_cycle_count_items', 'Chi tiết Kiểm kê Store 3001', 'Cycle Count Items'],
    ['payment_requests', 'Đề nghị Thanh toán / OPEX', 'Payment Requests (OPEX)'],
    ['opex_budgets', 'Dự chi Ngân sách OPEX', 'OPEX Monthly Budgets'],
    ['audit_logs', 'Nhật ký kiểm toán', 'Audit Logs'],
    ['users', 'Tài khoản người dùng', 'User Accounts'],
  ];
  const [counts, lastBackup] = await Promise.all([
    Promise.all(tableSpecs.map(async ([tbl, label, labelEn]) => {
      const r = await dbGet(`SELECT COUNT(*) as c FROM ${tbl}`);
      return { table: tbl, label, label_en: labelEn, rows: Number(r?.c || 0) };
    })),
    dbGet(`SELECT created_at, user_name, summary FROM audit_logs WHERE action = 'EXPORT_FULL_BACKUP' ORDER BY id DESC LIMIT 1`),
  ]);

  res.json({
    mode: isCloudDb() ? 'turso-cloud' : 'local-sqlite',
    vn_time: getVnDateTime(),
    uptime_s: Math.round(process.uptime()),
    memory: {
      rss_mb: Number((mem.rss / 1024 / 1024).toFixed(1)),
      heap_used_mb: Number((mem.heapUsed / 1024 / 1024).toFixed(1)),
      render_free_limit_mb: 512,
    },
    performance: {
      db: getDbPerfStats(),
      cache: getCacheStats(),
    },
    last_backup: lastBackup || null,
    tables: counts,
    total_rows: counts.reduce((s, x) => s + x.rows, 0),
  });
}));

adminSystemRouter.get('/api/admin/backup', requirePerm('system', 'export'), wrap(async (req, res) => {
  const includeMedia = req.query.include_media !== '0';
  const [
    users, products, staff, warehouses, partners,
    orders, order_items, warehouse_slips, warehouse_slip_items,
    handovers, warranty_tickets, qc_factory_returns,
    bm03_inspections, bm04_incidents, allowance_locks,
    spare_parts, spare_part_logs, support_logs,
    product_guides, pos_slips, delivery_tracking,
    erp_snapshots, shipping_tariffs, purchase_orders,
    purchase_order_items, payment_terms, po_payments, partner_contracts, clearance_proposals, npd_projects, qc_lot_inspections,
    stock_aging_snapshots, stock_aging_items, erp_purchase_receipts, customer_insights, pos_weekly_sales, pos_receipts, layer1_monthly_sales, monthly_gp_adjustments, store_1001_stock, staff_sales_kpis, order_meta_overrides, sales_channels, sales_bonus_periods, sales_bonus_staff, sales_bonus_transparency, store_cycle_counts, store_cycle_count_items, payment_requests, opex_budgets, supplier_evaluations, supplier_po_ledger, supplier_cloud_receipts, supplier_sku_baseline, members, member_slips, vouchers, member_vouchers, member_care_logs, audit_logs,
  ] = await Promise.all([
    dbAll('SELECT id, email, full_name, role, department, permissions_json, active, created_at FROM users ORDER BY id ASC'),
    dbAll('SELECT * FROM products ORDER BY barcode ASC'),
    dbAll('SELECT * FROM staff ORDER BY emp_code ASC'),
    dbAll('SELECT * FROM warehouses ORDER BY code ASC'),
    dbAll('SELECT * FROM partners ORDER BY code ASC'),
    dbAll('SELECT * FROM orders ORDER BY id ASC'),
    dbAll('SELECT * FROM order_items ORDER BY id ASC'),
    dbAll('SELECT * FROM warehouse_slips ORDER BY id ASC'),
    dbAll('SELECT * FROM warehouse_slip_items ORDER BY id ASC'),
    includeMedia
      ? dbAll('SELECT * FROM handovers ORDER BY id ASC')
      : dbAll(`SELECT id, doc_no, doc_type, order_id, invoice_no, handover_date, warehouse_code, customer_name, customer_phone, address, carrier, driver_name, driver_phone, vehicle_plate, install_mode, ktv1_name, ktv1_code, ktv2_name, ktv2_code, ktvs_json, check_1, check_2, check_3, check_4, issue_note, due_date, csat_rating, csat_comment, status, created_at FROM handovers ORDER BY id ASC`),
    dbAll('SELECT * FROM warranty_tickets ORDER BY id ASC'),
    dbAll('SELECT * FROM qc_factory_returns ORDER BY id ASC'),
    includeMedia
      ? dbAll('SELECT * FROM bm03_inspections ORDER BY id ASC')
      : dbAll(`SELECT id, doc_no, doc_date, ticket_id, ticket_no, invoice_no, handover_no, location, tech_name, wh_rep, customer_name, customer_phone, barcode, product_name, qty, receive_date, packaging_state, damage_types_json, damage_other, root_cause, customer_resolution, replacement_code, appointment_date, refund_amount, warehouse_disposition, inv_adj_code, status, created_at FROM bm03_inspections ORDER BY id ASC`),
    includeMedia
      ? dbAll('SELECT * FROM bm04_incidents ORDER BY id ASC')
      : dbAll(`SELECT id, doc_no, doc_date, location, ticket_id, ticket_no, invoice_no, carrier, awb_no, route, vehicle_plate, driver_name, driver_phone, driver_cccd, packaging_checks_json, evidence_checks_json, cause_assessment, items_json, goods_disposition, claim_amount, claim_deadline_at, claim_status, notes, created_at FROM bm04_incidents ORDER BY id ASC`),
    dbAll('SELECT * FROM allowance_locks ORDER BY month_ym ASC'),
    dbAll('SELECT * FROM spare_parts ORDER BY id ASC'),
    dbAll('SELECT * FROM spare_part_logs ORDER BY id ASC'),
    dbAll('SELECT * FROM support_logs ORDER BY id ASC'),
    dbAll('SELECT * FROM product_guides ORDER BY id ASC'),
    dbAll('SELECT * FROM pos_slips ORDER BY slip_no ASC'),
    dbAll('SELECT * FROM delivery_tracking ORDER BY slip_no ASC'),
    dbAll('SELECT * FROM erp_snapshots ORDER BY id ASC'),
    dbAll('SELECT * FROM shipping_tariffs ORDER BY id ASC'),
    dbAll('SELECT * FROM purchase_orders ORDER BY id ASC'),
    dbAll('SELECT * FROM purchase_order_items ORDER BY id ASC'),
    dbAll('SELECT * FROM payment_terms ORDER BY code ASC'),
    dbAll('SELECT * FROM po_payments ORDER BY id ASC'),
    dbAll('SELECT * FROM partner_contracts ORDER BY id ASC'),
    dbAll('SELECT * FROM clearance_proposals ORDER BY id ASC'),
    dbAll('SELECT * FROM npd_projects ORDER BY id ASC'),
    dbAll('SELECT * FROM qc_lot_inspections ORDER BY id ASC'),
    dbAll('SELECT * FROM stock_aging_snapshots ORDER BY report_month DESC, store_code, category_code'),
    dbAll('SELECT * FROM stock_aging_items ORDER BY report_month DESC, store_code, barcode'),
    dbAll('SELECT * FROM erp_purchase_receipts ORDER BY purchased_date DESC, id DESC'),
    dbAll('SELECT * FROM customer_insights ORDER BY id ASC'),
    dbAll('SELECT * FROM pos_weekly_sales ORDER BY week_key DESC, barcode ASC'),
    dbAll('SELECT * FROM pos_receipts ORDER BY sales_date DESC, slip_no DESC'),
    dbAll('SELECT * FROM layer1_monthly_sales ORDER BY sales_month DESC, layer1 ASC'),
    dbAll('SELECT * FROM monthly_gp_adjustments ORDER BY month_ym DESC'),
    dbAll('SELECT * FROM store_1001_stock ORDER BY barcode ASC'),
    dbAll('SELECT * FROM staff_sales_kpis ORDER BY sales_month DESC, staff_name ASC'),
    dbAll('SELECT * FROM order_meta_overrides ORDER BY slip_no DESC'),
    dbAll('SELECT * FROM sales_channels ORDER BY sort_order ASC, name ASC'),
    dbAll('SELECT * FROM sales_bonus_periods ORDER BY sales_month DESC'),
    dbAll('SELECT * FROM sales_bonus_staff ORDER BY sales_month DESC, emp_code ASC'),
    dbAll('SELECT * FROM sales_bonus_transparency ORDER BY sales_month DESC, id DESC'),
    dbAll('SELECT * FROM store_cycle_counts ORDER BY count_date DESC, id DESC'),
    dbAll('SELECT * FROM store_cycle_count_items ORDER BY cycle_count_id DESC, id ASC'),
    dbAll('SELECT * FROM payment_requests ORDER BY opex_month DESC, id DESC'),
    dbAll('SELECT * FROM opex_budgets ORDER BY opex_month DESC, dept ASC'),
    dbAll('SELECT * FROM supplier_evaluations ORDER BY period_key DESC, supplier_code ASC'),
    dbAll('SELECT * FROM supplier_po_ledger ORDER BY year DESC, order_date DESC, id DESC'),
    dbAll('SELECT * FROM supplier_cloud_receipts ORDER BY purchased_date DESC, id DESC'),
    dbAll('SELECT * FROM supplier_sku_baseline ORDER BY supplier_code ASC, barcode_n ASC'),
    dbAll('SELECT * FROM members ORDER BY id ASC'),
    dbAll('SELECT * FROM member_slips ORDER BY id ASC'),
    dbAll('SELECT * FROM vouchers ORDER BY id ASC'),
    dbAll('SELECT * FROM member_vouchers ORDER BY id ASC'),
    dbAll('SELECT * FROM member_care_logs ORDER BY id ASC'),
    dbAll('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 1000'),
  ]);

  const tables = {
    users, products, staff, warehouses, partners,
    orders, order_items, warehouse_slips, warehouse_slip_items,
    handovers, warranty_tickets, qc_factory_returns,
    bm03_inspections, bm04_incidents, allowance_locks,
    spare_parts, spare_part_logs, support_logs,
    product_guides, pos_slips, delivery_tracking,
    erp_snapshots, shipping_tariffs, purchase_orders,
    purchase_order_items, payment_terms, po_payments, partner_contracts, clearance_proposals, npd_projects, qc_lot_inspections,
    stock_aging_snapshots, stock_aging_items, erp_purchase_receipts, customer_insights, pos_weekly_sales, pos_receipts, layer1_monthly_sales, monthly_gp_adjustments, store_1001_stock, staff_sales_kpis, order_meta_overrides, sales_channels, sales_bonus_periods, sales_bonus_staff, sales_bonus_transparency, store_cycle_counts, store_cycle_count_items, payment_requests, opex_budgets, supplier_evaluations, supplier_po_ledger, supplier_cloud_receipts, supplier_sku_baseline, members, member_slips, vouchers, member_vouchers, member_care_logs, audit_logs,
  };
  const rowCounts = Object.fromEntries(Object.entries(tables).map(([k, v]) => [k, v.length]));
  const totalRows = Object.values(rowCounts).reduce((a, b) => a + b, 0);
  const dateTag = getVnIsoDate();
  const fileName = `benom_ops_backup_${dateTag}${includeMedia ? '_full' : '_lite'}.json`;

  const payload = {
    schema_version: '1.0',
    app: 'benom Operations Hub',
    exported_at_vn: getVnDateTime(),
    exported_by: req.user.email,
    db_mode: isCloudDb() ? 'turso-cloud' : 'local-sqlite',
    include_media: includeMedia,
    total_rows: totalRows,
    row_counts: rowCounts,
    tables,
  };

  await logAudit(req, 'EXPORT_FULL_BACKUP', 'SYSTEM', fileName, `Xuất sao lưu ${includeMedia ? 'đầy đủ (kèm ảnh/chữ ký)' : 'nhanh (không gồm ảnh Base64)'}: ${totalRows.toLocaleString('vi-VN')} dòng dữ liệu`);

  const rawBuf = Buffer.from(JSON.stringify(payload), 'utf8');
  res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  if (/\bgzip\b/i.test(req.headers['accept-encoding'] || '')) {
    const gz = await gzipAsync(rawBuf, { level: 5 });
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Vary', 'Accept-Encoding');
    res.setHeader('Content-Length', String(gz.length));
    return res.end(gz);
  }
  res.setHeader('Content-Length', String(rawBuf.length));
  res.end(rawBuf);
}));

adminSystemRouter.post('/api/admin/optimize-db', requirePerm('system', 'update'), wrap(async (req, res) => {
  const keepDays = Math.min(365, Math.max(30, Number(req.body?.keep_days) || 90));
  const cutoffRow = await dbGet(
    `SELECT id FROM audit_logs ORDER BY id DESC LIMIT 1 OFFSET 200`
  );
  let prunedAuditLogs = 0;
  if (cutoffRow?.id) {
    const delRes = await dbRun(
      `DELETE FROM audit_logs WHERE id < ? AND created_at < datetime('now', '+7 hours', ?)`,
      [cutoffRow.id, `-${keepDays} days`]
    );
    prunedAuditLogs = Number(delRes?.changes || 0);
  }

  let vacuumed = false;
  let optimized = false;
  try {
    await dbRun('PRAGMA optimize');
    optimized = true;
  } catch { /* ignore on remote drivers if unsupported */ }

  if (!isCloudDb()) {
    try {
      await dbRun('VACUUM');
      vacuumed = true;
    } catch { /* ignore if busy */ }
  }

  clearServerCache();
  await logAudit(
    req,
    'OPTIMIZE_DB',
    'SYSTEM',
    isCloudDb() ? 'turso-cloud' : 'local-sqlite',
    `Tối ưu & dọn rác DB: đã dọn ${prunedAuditLogs} nhật ký cũ (>${keepDays} ngày)${vacuumed ? ' + VACUUM thu hồi dung lượng' : ''}`
  );
  res.json({
    ok: true,
    mode: isCloudDb() ? 'turso-cloud' : 'local-sqlite',
    keep_days: keepDays,
    pruned_audit_logs: prunedAuditLogs,
    optimized,
    vacuumed,
  });
}));
