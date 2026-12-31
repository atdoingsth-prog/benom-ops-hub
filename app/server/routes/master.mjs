import { Router } from 'express';
import { dbAll, dbGet, dbRun, isSofaProduct, SOFA_MAX_STACK } from '../db.mjs';
import { requireAnyPerm, requirePerm } from '../auth.mjs';
import { getServerCache, setServerCache } from '../lib/cache.mjs';
import {
  clearServerCache,
  logAudit,
  num,
  parseJsonArraySafe,
  upload,
  upsertSupplier,
  wrap,
} from '../lib/helpers.mjs';
import { importMasterCsvRows } from '../scripts/import_master_data_csv.mjs';

export const masterRouter = Router();

const MASTER_DROPDOWN_TAXONOMY = {
  categories: [
    'FURNITURE - Nội thất',
    'LIGHTING - Đèn',
    'HOME ACCESSORIES - Phụ kiện nhà ở',
    'STATIONERY - Văn phòng phẩm',
    'HOME TEXTILES - Sản phẩm vải',
    'Khac',
  ],
  sub_families: [
    'Sofas - Sofa',
    'Armchairs - Ghế bành',
    'Ottomans - Đôn',
    'Sofa Tables - Bàn sofa',
    'Shelves - Kệ',
    'Cabinets - Tủ',
    'Tables - Bàn',
    'Chairs - Ghế',
    'Fabric baskets - Túi vải',
  ],
  product_families: [
    'LIVING ROOM FURNITURE - Nội thất phòng khách',
    'STORAGE FURNITURE - Nội thất lưu trữ',
    'TABLES & CHAIRS - Bàn & Ghế',
    'FLOOR LAMPS - Đèn sàn',
    'TABLE LAMPS - Đèn bàn',
    'DECORATIONS - Đồ trang trí',
    'MIRRORS - Gương',
    'UTILITIES - Đồ gia dụng',
    'ALTAR ITEMS - Đồ thờ cúng',
    'CARDS - Thiệp',
    'SEASONAL STATIONERY - Văn phòng phẩm theo mùa',
    'CUSHIONS - Gối & Vỏ gối',
    'STORAGE - Lưu trữ bằng vải',
    'FUROSHIKI - Khăn gói quà Furoshiki',
    'TABLEWARE - Gốm sứ & ly cốc',
    'FRAGRANCE - Hương thơm',
    'COFFEE - Cà phê',
    'PLANTS - Cây xanh',
    'WELLNESS - Chăm sóc & thư giãn',
    'UMBRELLAS & TOWELS - Ô & khăn',
    'FOOD - Thực phẩm',
  ],
  statuses: ['Active', 'Development', 'Accepted', 'Review', 'On Hold', 'Discontinued', 'Pending Approval'],
  barcode_owners: ['Benom', 'Chua xac dinh'],
  countries: ['Viet Nam', 'Trung Quoc', 'Thai Lan', 'Malaysia', 'An Do', 'Nhat Ban', 'Khac'],
  units: ['Cai', 'Bo', 'Hop', 'Chai', 'Tui', 'Cuon', 'Doi', 'Kg'],
  product_types: ['Hàng sản xuất', 'Traffic Builder'],
  pos_statuses: ['Đang bán', 'Ngưng kinh doanh', 'Chưa kích hoạt', 'Không có trên POS 3001'],
};

async function getGuideBarcodeMap() {
  const cached = getServerCache('guides:barcode-map');
  if (cached) return cached;
  const rows = await dbAll(`SELECT id, title, handle, barcodes_json, images_json FROM product_guides WHERE images_json IS NOT NULL AND images_json != '' AND images_json != '[]'`);
  const map = new Map();
  for (const r of rows) {
    let bcs = [];
    let imgs = [];
    try { bcs = JSON.parse(r.barcodes_json || '[]'); } catch { bcs = []; }
    try { imgs = JSON.parse(r.images_json || '[]'); } catch { imgs = []; }
    if (!Array.isArray(imgs) || imgs.length === 0) continue;
    for (const bc of (Array.isArray(bcs) ? bcs : [])) {
      const clean = String(bc || '').trim();
      if (clean && !map.has(clean)) {
        map.set(clean, { guide_id: r.id, guide_title: r.title, guide_handle: r.handle || '', guide_image_count: imgs.length });
      }
    }
  }
  return setServerCache('guides:barcode-map', map, 120000);
}

masterRouter.get('/api/master/products/summary', wrap(async (_req, res) => {
  const cached = getServerCache('master:products:summary');
  if (cached) return res.json(cached);

  const [totalsRow, byCatRows, byFamRows, byTypeFamRows] = await Promise.all([
    dbGet(`
      SELECT
        COUNT(*) AS total_skus,
        SUM(CASE WHEN item_type = 'PRODUCT' THEN 1 ELSE 0 END) AS product_skus,
        SUM(CASE WHEN product_type = 'Traffic Builder' THEN 1 ELSE 0 END) AS traffic_builder,
        SUM(CASE WHEN product_type = 'Hàng sản xuất' THEN 1 ELSE 0 END) AS manufactured,
        SUM(CASE WHEN pos_status = 'Đang bán' THEN 1 ELSE 0 END) AS active_pos,
        SUM(CASE WHEN pos_status = 'Ngưng kinh doanh' THEN 1 ELSE 0 END) AS discontinued_pos,
        SUM(CASE WHEN pos_status = 'Chưa kích hoạt' THEN 1 ELSE 0 END) AS inactive_pos,
        SUM(CASE WHEN pos_status = 'Không có trên POS 3001' THEN 1 ELSE 0 END) AS not_on_pos
      FROM products
    `),
    dbAll(`
      SELECT
        COALESCE(NULLIF(TRIM(category), ''), 'Chưa phân loại') AS category,
        COUNT(*) AS total,
        SUM(CASE WHEN pos_status = 'Đang bán' THEN 1 ELSE 0 END) AS selling
      FROM products
      WHERE item_type = 'PRODUCT'
      GROUP BY COALESCE(NULLIF(TRIM(category), ''), 'Chưa phân loại')
      ORDER BY total DESC
    `),
    dbAll(`
      SELECT
        COALESCE(NULLIF(TRIM(category), ''), 'Chưa phân loại') AS category,
        COALESCE(NULLIF(TRIM(product_family), ''), 'Chưa phân loại') AS product_family,
        COUNT(*) AS total,
        SUM(CASE WHEN pos_status = 'Đang bán' THEN 1 ELSE 0 END) AS selling
      FROM products
      WHERE item_type = 'PRODUCT'
      GROUP BY COALESCE(NULLIF(TRIM(category), ''), 'Chưa phân loại'), COALESCE(NULLIF(TRIM(product_family), ''), 'Chưa phân loại')
      ORDER BY total DESC
    `),
    dbAll(`
      SELECT
        COALESCE(NULLIF(TRIM(product_type), ''), 'Khác') AS product_type,
        COALESCE(NULLIF(TRIM(product_family), ''), 'Chưa phân loại') AS product_family,
        COUNT(*) AS total,
        SUM(CASE WHEN pos_status = 'Đang bán' THEN 1 ELSE 0 END) AS selling,
        SUM(CASE WHEN pos_status = 'Ngưng kinh doanh' THEN 1 ELSE 0 END) AS discontinued,
        SUM(CASE WHEN pos_status = 'Chưa kích hoạt' THEN 1 ELSE 0 END) AS inactive,
        SUM(CASE WHEN pos_status = 'Không có trên POS 3001' THEN 1 ELSE 0 END) AS not_on_pos
      FROM products
      WHERE product_type != ''
      GROUP BY COALESCE(NULLIF(TRIM(product_type), ''), 'Khác'), COALESCE(NULLIF(TRIM(product_family), ''), 'Chưa phân loại')
      ORDER BY product_type ASC, total DESC
    `),
  ]);

  res.json(setServerCache('master:products:summary', {
    totals: totalsRow || {},
    by_category: byCatRows || [],
    by_family: byFamRows || [],
    by_type_family: byTypeFamRows || [],
    dropdowns: MASTER_DROPDOWN_TAXONOMY,
  }, 60000));
}));

masterRouter.get('/api/master/products', wrap(async (req, res) => {
  const q = (req.query.q || '').trim();
  const type = (req.query.type || '').trim();
  const category = (req.query.category || '').trim();
  const productFamily = (req.query.product_family || '').trim();
  const subFamily = (req.query.sub_family || '').trim();
  const productType = (req.query.product_type || '').trim();
  const posStatus = (req.query.pos_status || '').trim();
  const status = (req.query.status || '').trim();
  const includeStock = req.query.include_stock_9005 === '1';
  const includeStock3001 = req.query.include_stock_3001 === '1';
  const includeStock1001 = req.query.include_stock_1001 === '1';
  const includeAllStock = req.query.include_all_stock === '1';
  const includeDims = req.query.include_dims === '1';
  const defaultLimit = (includeStock || includeStock3001 || includeStock1001 || includeAllStock) ? 20 : 50;
  const maxLimit = (includeStock || includeStock3001 || includeStock1001 || includeAllStock) ? 300 : 2000;
  const limit = Math.max(1, Math.min(maxLimit, Number(req.query.limit) || defaultLimit));
  const offset = Math.max(0, Number(req.query.offset) || 0);

  let latestStockMonth = '';
  const targetStockWh = includeStock ? '9005' : includeStock3001 ? '3001' : '';
  if (targetStockWh) {
    latestStockMonth = (await dbGet(`SELECT MAX(target_month) as m FROM erp_snapshots WHERE store_code = ?`, [targetStockWh]))?.m || '202612';
  }

  let where = ` WHERE 1=1`;
  const filterParams = [];
  if (q) {
    where += ` AND (p.barcode LIKE ? OR p.sku LIKE ? OR p.name_vn LIKE ? OR p.name_en LIKE ? OR p.version_vn LIKE ? OR p.version_en LIKE ? OR p.supplier_name LIKE ? OR p.category LIKE ? OR p.product_family LIKE ?)`;
    filterParams.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
  }
  if (type) {
    where += ` AND p.item_type = ?`;
    filterParams.push(type);
  }
  if (category) {
    if (category === 'Chưa phân loại') where += ` AND COALESCE(TRIM(p.category), '') = ''`;
    else {
      where += ` AND p.category = ?`;
      filterParams.push(category);
    }
  }
  if (productFamily) {
    if (productFamily === 'Chưa phân loại') where += ` AND COALESCE(TRIM(p.product_family), '') = ''`;
    else {
      where += ` AND p.product_family = ?`;
      filterParams.push(productFamily);
    }
  }
  if (subFamily) {
    where += ` AND p.sub_family = ?`;
    filterParams.push(subFamily);
  }
  if (productType) {
    where += ` AND p.product_type = ?`;
    filterParams.push(productType);
  }
  if (posStatus) {
    where += ` AND p.pos_status = ?`;
    filterParams.push(posStatus);
  }
  if (status) {
    where += ` AND p.status = ?`;
    filterParams.push(status);
  }

  const dimCols = includeDims ? `, p.qty_per_box` : '';
  const cols = `p.barcode, p.sku, p.product_id, p.image_url, p.barcode_owner,
                p.name_vn, p.name_en, p.version_vn, p.version_en,
                p.category, p.product_family, p.sub_family, p.product_type, p.pos_status, p.status,
                p.launching_time, p.item_type, p.supplier_code, p.supplier_name, p.unit,
                p.retail_price, p.cost_price, COALESCE(p.discount_included_pct, 0) as discount_included_pct, COALESCE(p.additional_rebate_pct, 0) as additional_rebate_pct,
                p.material, p.color, p.volume_ml, p.description,
                p.length_mm, p.width_mm, p.height_mm, p.net_weight_g, p.gross_weight_g,
                p.box_w_cm, p.box_d_cm, p.box_h_cm, p.box_type, p.cbm_m3,
                p.moq, p.packing_qty, p.number_of_ctn, p.max_stack,
                p.p_handling, p.install_level, p.p_installation,
                p.warranty_policy, p.warranty_months, p.shelf_life, p.country,
                p.has_label, p.has_hdlr, p.has_hdbq, p.has_hangtag,
                p.carton_artwork, p.test_qc_report, p.compliance_notes,
                p.product_brief, p.product_photo_link, p.lifecycle_status, p.dev_progress_pct,
                p.min_stock_3001, p.is_top_50,
                COALESCE(p.boxes_per_unit, 1) as boxes_per_unit, COALESCE(p.units_per_box, 1) as units_per_box, COALESCE(p.box_components_json, '') as box_components_json${dimCols}`;
  const orderSql = q
    ? `ORDER BY CASE WHEN p.barcode = ? THEN 0 ELSE 1 END, p.is_top_50 DESC, p.net_weight_g DESC, p.name_vn ASC`
    : `ORDER BY p.is_top_50 DESC, CASE WHEN COALESCE(p.product_type, '') != '' THEN 0 ELSE 1 END, p.net_weight_g DESC, p.name_vn ASC`;
  const selectSql = targetStockWh
    ? `SELECT ${cols}, COALESCE(e.close_qty, 0) as stock_${targetStockWh}
       FROM products p
       LEFT JOIN erp_snapshots e ON e.barcode = p.barcode AND e.store_code = ? AND e.target_month = ?
       ${where} ${orderSql} LIMIT ? OFFSET ?`
    : `SELECT ${cols} FROM products p ${where} ${orderSql} LIMIT ? OFFSET ?`;
  const selectParams = [
    ...(targetStockWh ? [targetStockWh, latestStockMonth] : []),
    ...filterParams,
    ...(q ? [q] : []),
    limit,
    offset,
  ];

  const [countRow, prods, guideMap] = await Promise.all([
    dbGet(`SELECT COUNT(*) as c FROM products p ${where}`, filterParams),
    dbAll(selectSql, selectParams),
    getGuideBarcodeMap(),
  ]);
  res.setHeader('X-Total-Count', String(countRow?.c || prods.length));
  const attachGuide = (p) => {
    const g = guideMap.get(String(p.barcode || '').trim());
    return g ? { ...p, ...g } : p;
  };
  if (includeStock1001 && prods.length > 0 && !includeAllStock) {
    const bcs = prods.map(p => p.barcode);
    const s1001Rows = await dbAll(
      `SELECT barcode, scan_qty FROM store_1001_stock WHERE barcode IN (${bcs.map(() => '?').join(',')})`,
      bcs
    ).catch(() => []);
    const map1001 = new Map(s1001Rows.map(r => [String(r.barcode || '').trim(), Number(r.scan_qty) || 0]));
    return res.json(prods.map(p => ({ ...attachGuide(p), stock_1001: map1001.get(String(p.barcode || '').trim()) || 0 })));
  }
  if (!includeAllStock || prods.length === 0) return res.json(prods.map(attachGuide));

  const latestByStore = await dbAll(`SELECT store_code, MAX(target_month) as m FROM erp_snapshots WHERE store_code IN ('9005','3001','1001') GROUP BY store_code`);
  const stockMap = new Map();
  const barcodes = prods.map(p => p.barcode);
  const ph = barcodes.map(() => '?').join(',');
  const snapBatches = await Promise.all(
    latestByStore
      .filter(row => row.store_code && row.m)
      .map(async row => ({
        store: row.store_code,
        rows: await dbAll(
          `SELECT barcode, close_qty FROM erp_snapshots WHERE store_code = ? AND target_month = ? AND barcode IN (${ph})`,
          [row.store_code, row.m, ...barcodes]
        ),
      }))
  );
  for (const batch of snapBatches) {
    for (const s of batch.rows) {
      const cur = stockMap.get(s.barcode) || { s9005: 0, s3001: 0, s1001: 0 };
      if (batch.store === '9005') cur.s9005 = s.close_qty || 0;
      else if (batch.store === '3001') cur.s3001 = s.close_qty || 0;
      else if (batch.store === '1001') cur.s1001 = s.close_qty || 0;
      stockMap.set(s.barcode, cur);
    }
  }
  res.json(prods.map(p => {
    const st = stockMap.get(p.barcode) || { s9005: 0, s3001: 0, s1001: 0 };
    return attachGuide({ ...p, stock_9005: st.s9005, stock_3001: st.s3001, stock_1001: st.s1001 });
  }));
}));

masterRouter.get('/api/master/product-names-en', wrap(async (_req, res) => {
  const cached = getServerCache('master:names-en');
  if (cached) return res.json(cached);
  const rows = await dbAll(`
    SELECT barcode, name_vn, name_en
    FROM products
    WHERE COALESCE(TRIM(name_en), '') != ''
  `);
  const byBarcode = {};
  const byVi = {};
  for (const r of rows) {
    const en = String(r.name_en || '').trim();
    if (!en) continue;
    if (r.barcode) byBarcode[r.barcode] = en;
    const vnKey = String(r.name_vn || '').trim().toLowerCase();
    if (vnKey && !byVi[vnKey]) byVi[vnKey] = en;
  }
  res.json(setServerCache('master:names-en', { byBarcode, byVi }, 300000));
}));

masterRouter.post('/api/master/products', requireAnyPerm(['master', 'create'], ['merchandise', 'create'], ['merchandise.orders', 'create']), wrap(async (req, res) => {
  const b = req.body || {};
  const barcode = String(b.barcode || '').trim();
  const nameVn = String(b.name_vn || b.version_vn || '').trim();
  if (!barcode || !nameVn) {
    return res.status(400).json({ error: 'Vui lòng nhập đầy đủ Barcode và Tên sản phẩm (VI).' });
  }
  const existing = await dbGet(`SELECT barcode FROM products WHERE barcode = ?`, [barcode]);
  if (existing) {
    return res.status(409).json({ error: `Barcode "${barcode}" đã tồn tại trong Master Data.` });
  }
  const maxStack = Math.max(1, Math.round(num(b.max_stack) || 1));
  if (isSofaProduct(nameVn) && maxStack > SOFA_MAX_STACK) {
    return res.status(400).json({ error: `Sản phẩm Sofa "${nameVn}" chỉ cho phép xếp chồng tối đa ${SOFA_MAX_STACK} tầng.` });
  }

  await dbRun(`
    INSERT INTO products (
      barcode, sku, product_id, image_url, barcode_owner,
      name_vn, name_en, version_vn, version_en,
      category, product_family, sub_family, product_type, pos_status, status, launching_time,
      item_type, supplier_code, supplier_name, unit,
      retail_price, cost_price, discount_included_pct, additional_rebate_pct, material, color, volume_ml, description,
      length_mm, width_mm, height_mm, net_weight_g, gross_weight_g,
      box_w_cm, box_d_cm, box_h_cm, box_type, cbm_m3,
      moq, packing_qty, number_of_ctn, max_stack,
      p_handling, install_level, p_installation,
      warranty_policy, warranty_months, shelf_life, country,
      has_label, has_hdlr, has_hdbq, has_hangtag,
      carton_artwork, test_qc_report, compliance_notes,
      product_brief, product_photo_link, lifecycle_status, dev_progress_pct,
      min_stock_3001, is_top_50
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
  `, [
    barcode, String(b.sku || '').trim(), String(b.product_id || '').trim(), String(b.image_url || '').trim(), String(b.barcode_owner || 'Benom').trim(),
    nameVn, String(b.name_en || b.version_en || '').trim(), String(b.version_vn || '').trim(), String(b.version_en || '').trim(),
    String(b.category || '').trim(), String(b.product_family || '').trim(), String(b.sub_family || '').trim(),
    String(b.product_type || 'Hàng sản xuất').trim(), String(b.pos_status || 'Chưa kích hoạt').trim(), String(b.status || 'Active').trim(), String(b.launching_time || '').trim(),
    String(b.item_type || 'PRODUCT').trim(), String(b.supplier_code || '').trim(), String(b.supplier_name || '').trim(), String(b.unit || 'Cai').trim(),
    num(b.retail_price), num(b.cost_price), num(b.discount_included_pct), num(b.additional_rebate_pct), String(b.material || '').trim(), String(b.color || '').trim(), num(b.volume_ml), String(b.description || '').trim(),
    num(b.length_mm), num(b.width_mm), num(b.height_mm), num(b.net_weight_g), num(b.gross_weight_g),
    num(b.box_w_cm), num(b.box_d_cm), num(b.box_h_cm), String(b.box_type || '').trim(), num(b.cbm_m3),
    num(b.moq), num(b.packing_qty), num(b.number_of_ctn), maxStack,
    b.p_handling !== undefined ? num(b.p_handling) : 15000, b.install_level || 'No', b.p_installation !== undefined ? num(b.p_installation) : 0,
    String(b.warranty_policy || 'Không bảo hành').trim(), num(b.warranty_months), String(b.shelf_life || '').trim(), String(b.country || 'Viet Nam').trim(),
    b.has_label ? 1 : 0, b.has_hdlr ? 1 : 0, b.has_hdbq ? 1 : 0, b.has_hangtag ? 1 : 0,
    String(b.carton_artwork || '').trim(), String(b.test_qc_report || '').trim(), String(b.compliance_notes || '').trim(),
    String(b.product_brief || '').trim(), String(b.product_photo_link || '').trim(), String(b.lifecycle_status || '').trim(), num(b.dev_progress_pct),
    num(b.min_stock_3001), b.is_top_50 ? 1 : 0,
  ]);
  clearServerCache();
  await logAudit(req, 'CREATE_SKU_MASTER', 'PRODUCT', barcode, `Thêm mới SKU ${barcode} (${nameVn})`, null, { barcode, name_vn: nameVn, category: b.category || '', product_type: b.product_type || '' });
  res.status(201).json({ ok: true, barcode });
}));

masterRouter.put('/api/master/products/:barcode', requireAnyPerm(['master', 'update'], ['merchandise', 'update'], ['merchandise.orders', 'update']), wrap(async (req, res) => {
  const { barcode } = req.params;
  const b = req.body || {};
  const before = await dbGet(`SELECT * FROM products WHERE barcode = ?`, [barcode]);
  if (!before) return res.status(404).json({ error: 'Không tìm thấy SKU' });

  const pickStr = (k, def = '') => (b[k] !== undefined ? String(b[k] ?? '').trim() : (before[k] ?? def));
  const pickNum = (k, def = 0) => (b[k] !== undefined ? num(b[k]) : (Number(before[k]) || def));
  const pickBool = (k) => (b[k] !== undefined ? (b[k] ? 1 : 0) : (before[k] ? 1 : 0));

  const nextNameVn = pickStr('name_vn', before.name_vn);
  const nextMaxStack = b.max_stack !== undefined ? Math.max(1, Math.round(num(b.max_stack))) : Math.max(1, Number(before.max_stack) || 1);

  if (isSofaProduct(nextNameVn) && nextMaxStack > SOFA_MAX_STACK) {
    return res.status(400).json({ error: `Sản phẩm Sofa "${nextNameVn}" chỉ cho phép xếp chồng tối đa ${SOFA_MAX_STACK} tầng.` });
  }

  await dbRun(`
    UPDATE products SET
      sku=?, product_id=?, image_url=?, barcode_owner=?,
      name_vn=?, name_en=?, version_vn=?, version_en=?,
      category=?, product_family=?, sub_family=?, product_type=?, pos_status=?, status=?, launching_time=?,
      item_type=?, supplier_code=?, supplier_name=?, unit=?,
      retail_price=?, cost_price=?, discount_included_pct=?, additional_rebate_pct=?, material=?, color=?, volume_ml=?, description=?,
      length_mm=?, width_mm=?, height_mm=?, net_weight_g=?, gross_weight_g=?,
      box_w_cm=?, box_d_cm=?, box_h_cm=?, box_type=?, cbm_m3=?,
      moq=?, packing_qty=?, number_of_ctn=?, max_stack=?,
      p_handling=?, install_level=?, p_installation=?,
      warranty_policy=?, warranty_months=?, shelf_life=?, country=?,
      has_label=?, has_hdlr=?, has_hdbq=?, has_hangtag=?,
      carton_artwork=?, test_qc_report=?, compliance_notes=?,
      product_brief=?, product_photo_link=?, lifecycle_status=?, dev_progress_pct=?,
      min_stock_3001=?, is_top_50=?
    WHERE barcode=?
  `, [
    pickStr('sku'), pickStr('product_id'), pickStr('image_url'), pickStr('barcode_owner'),
    nextNameVn, pickStr('name_en'), pickStr('version_vn'), pickStr('version_en'),
    pickStr('category'), pickStr('product_family'), pickStr('sub_family'), pickStr('product_type'), pickStr('pos_status'), pickStr('status', 'Active'), pickStr('launching_time'),
    pickStr('item_type', 'PRODUCT'), pickStr('supplier_code'), pickStr('supplier_name'), pickStr('unit', 'Cai'),
    pickNum('retail_price'), pickNum('cost_price'), pickNum('discount_included_pct'), pickNum('additional_rebate_pct'), pickStr('material'), pickStr('color'), pickNum('volume_ml'), pickStr('description'),
    pickNum('length_mm'), pickNum('width_mm'), pickNum('height_mm'), pickNum('net_weight_g'), pickNum('gross_weight_g'),
    pickNum('box_w_cm'), pickNum('box_d_cm'), pickNum('box_h_cm'), pickStr('box_type'), pickNum('cbm_m3'),
    pickNum('moq'), pickNum('packing_qty'), pickNum('number_of_ctn'), nextMaxStack,
    b.p_handling !== undefined ? num(b.p_handling) : (Number(before.p_handling) ?? 15000),
    b.install_level !== undefined ? String(b.install_level || 'No') : (before.install_level || 'No'),
    b.p_installation !== undefined ? num(b.p_installation) : (Number(before.p_installation) || 0),
    pickStr('warranty_policy', 'Không bảo hành'), pickNum('warranty_months'), pickStr('shelf_life'), pickStr('country'),
    pickBool('has_label'), pickBool('has_hdlr'), pickBool('has_hdbq'), pickBool('has_hangtag'),
    pickStr('carton_artwork'), pickStr('test_qc_report'), pickStr('compliance_notes'),
    pickStr('product_brief'), pickStr('product_photo_link'), pickStr('lifecycle_status'), pickNum('dev_progress_pct'),
    pickNum('min_stock_3001'), pickBool('is_top_50'), barcode,
  ]);
  clearServerCache();
  await logAudit(req, 'UPDATE_SKU_MASTER', 'PRODUCT', barcode, `Cập nhật Master Data SKU ${barcode} (${nextNameVn})`, {
    name_vn: before.name_vn, category: before.category, product_family: before.product_family, retail_price: before.retail_price, pos_status: before.pos_status,
  }, {
    name_vn: nextNameVn, category: pickStr('category'), product_family: pickStr('product_family'), retail_price: pickNum('retail_price'), pos_status: pickStr('pos_status'),
  });
  res.json({ ok: true });
}));

masterRouter.delete('/api/master/products/:barcode', requirePerm('master', 'delete'), wrap(async (req, res) => {
  const { barcode } = req.params;
  const before = await dbGet(`SELECT barcode, name_vn, category, product_family FROM products WHERE barcode = ?`, [barcode]);
  if (!before) return res.status(404).json({ error: 'Không tìm thấy SKU để xóa.' });
  await dbRun(`DELETE FROM products WHERE barcode = ?`, [barcode]);
  clearServerCache();
  await logAudit(req, 'DELETE_SKU_MASTER', 'PRODUCT', barcode, `Xóa SKU ${barcode} (${before.name_vn}) khỏi Master Data`, before, null);
  res.json({ ok: true, deleted: barcode });
}));

masterRouter.post('/api/master/products/import-csv', requirePerm('master', 'export'), upload.single('file'), wrap(async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Chưa chọn file CSV Master Data.' });
  const text = req.file.buffer.toString('utf8');
  const result = await importMasterCsvRows(text);
  clearServerCache();
  await logAudit(req, 'IMPORT_MASTER_CSV', 'PRODUCT', 'batch', `Nạp Master Data CSV (${result.total_processed} SKU: +${result.inserted} mới, ${result.updated} cập nhật)`, null, result);
  res.json({ ok: true, ...result });
}));

masterRouter.get('/api/master/lookups', wrap(async (_req, res) => {
  const cached = getServerCache('master:lookups');
  if (cached) return res.json(cached);
  const [staff, warehouses, partners] = await Promise.all([
    dbAll('SELECT * FROM staff WHERE active = 1 ORDER BY emp_code, full_name'),
    dbAll('SELECT * FROM warehouses ORDER BY code'),
    dbAll('SELECT * FROM partners ORDER BY partner_type, name'),
  ]);
  res.json(setServerCache('master:lookups', { staff, warehouses, partners }, 120000));
}));

// Unified Partner/Supplier upsert shared with Merchandise module
masterRouter.put('/api/master/partners/:code', requireAnyPerm(['master', 'update'], ['merchandise', 'update']), wrap(async (req, res) => {
  const code = String(req.params.code || '').trim();
  try {
    const { before, supplier } = await upsertSupplier(code, req.body);
    await logAudit(req, 'UPDATE_PARTNER', 'PARTNER', code, `Cập nhật thông tin NCC ${supplier.name} (${code})`, before, {
      code,
      name: supplier.name,
      partner_type: supplier.partner_type,
      category: supplier.category,
      contact_info: supplier.contact_info,
      tax_code: supplier.tax_code,
      contract_no: supplier.contract_no,
    });
    res.json({ ok: true, partner: supplier });
  } catch (err) {
    res.status(err.statusCode || 400).json({ error: err.message });
  }
}));

masterRouter.post('/api/master/staff', requireAnyPerm(['master', 'create'], ['orders', 'update']), wrap(async (req, res) => {
  const empCode = String(req.body.emp_code || '').trim();
  const fullName = String(req.body.full_name || '').trim();
  const role = String(req.body.role || 'Hỗ trợ lắp đặt').trim();
  const department = String(req.body.department || 'Operations').trim();
  if (!empCode || !fullName) {
    return res.status(400).json({ error: 'Vui lòng nhập đầy đủ Mã NV (ID) và Họ tên Kỹ thuật viên.' });
  }
  await dbRun(
    `INSERT OR REPLACE INTO staff (emp_code, full_name, role, department, active) VALUES (?,?,?,?,1)`,
    [empCode, fullName, role, department]
  );
  clearServerCache();
  res.json({ ok: true, staff: { emp_code: empCode, full_name: fullName, role, department, active: 1 } });
}));

masterRouter.get('/api/guides', requirePerm('master', 'view'), wrap(async (req, res) => {
  const q = (req.query.q || '').trim();
  const summary = req.query.summary === '1';
  const cacheKey = `guides:list:${summary ? '1' : '0'}:${q.toLowerCase()}`;
  const cached = getServerCache(cacheKey);
  if (cached) return res.json(cached);

  const selectCols = summary
    ? `id, title, product_line, guide_type, handle, source_url, barcodes_json, images_json, substr(content_md, 1, 220) as content_md`
    : `id, title, product_line, guide_type, handle, source_url, barcodes_json, images_json, content_md`;
  const orderSql = `ORDER BY CASE WHEN images_json IS NOT NULL AND images_json != '' AND images_json != '[]' THEN 0 ELSE 1 END, product_line ASC, title ASC, id ASC`;

  const rows = q
    ? await dbAll(
        `SELECT ${selectCols} FROM product_guides WHERE title LIKE ? OR product_line LIKE ? OR handle LIKE ? OR barcodes_json LIKE ? OR content_md LIKE ? ${orderSql}`,
        [`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`]
      )
    : await dbAll(`SELECT ${selectCols} FROM product_guides ${orderSql}`);

  const formatted = rows.map(g => {
    const images = parseJsonArraySafe(g.images_json);
    const barcodes = parseJsonArraySafe(g.barcodes_json);
    const cleanText = String(g.content_md || '').replace(/[#*_\\!]|\[.*?\]/g, ' ').replace(/\s+/g, ' ').trim();
    const title = String(g.title || '').trim() || cleanText.slice(0, 80) || `Tài liệu ${g.guide_type || 'HDLR'} #${g.id}`;
    if (!summary) {
      return { ...g, title, images, barcodes, image_count: images.length };
    }
    return {
      id: g.id,
      title,
      product_line: g.product_line || 'Chung',
      guide_type: g.guide_type || 'HDLR',
      handle: g.handle || '',
      source_url: g.source_url || '',
      barcodes,
      images,
      image_count: images.length,
      preview: cleanText.slice(0, 160),
    };
  });
  res.json(setServerCache(cacheKey, formatted, 60000));
}));

// Static /match MUST stay before /:id (CS-005)
masterRouter.get('/api/guides/match', wrap(async (req, res) => {
  const names = String(req.query.names || '').trim().toLowerCase();
  const barcodesParam = String(req.query.barcodes || '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
  const barcodeSet = new Set(barcodesParam);

  const all = await dbAll(`
    SELECT id, title, product_line, guide_type, handle, source_url, barcodes_json, images_json, content_md
    FROM product_guides
    ORDER BY CASE WHEN images_json IS NOT NULL AND images_json != '' AND images_json != '[]' THEN 0 ELSE 1 END, product_line, id
  `);

  const normalized = all.map(g => {
    let title = String(g.title || '').trim();
    if (!title) {
      const firstLine = String(g.content_md || '')
        .split(/\r?\n/)
        .map(l => l.replace(/[#*_\\!]|\[.*?\]/g, '').trim())
        .find(l => l.length > 2);
      title = firstLine ? firstLine.slice(0, 90) : `Tài liệu ${g.guide_type || 'HDLR'} #${g.id}`;
    }
    const images = parseJsonArraySafe(g.images_json);
    const barcodes = parseJsonArraySafe(g.barcodes_json);
    return {
      id: g.id,
      title,
      product_line: g.product_line || 'Chung',
      guide_type: g.guide_type || 'HDLR',
      handle: g.handle || '',
      source_url: g.source_url || '',
      barcodes,
      images,
      image_count: images.length,
      content_md: g.content_md || '',
    };
  });

  if (!names && barcodeSet.size === 0) return res.json(normalized.slice(0, 6));

  const stopWords = new Set(['benom', 'màu', 'trắng', 'nâu', 'đen', 'xám', 'nhiên', 'kích', 'thước', 'loại', 'chiếc', 'thùng', 'chân', 'vải', 'xanh', 'cam', 'tầng']);
  const tokens = Array.from(
    new Set(
      names
        .split(/[\s\-_/(),.+]+/)
        .map(w => w.trim())
        .filter(w => w.length >= 3 && !stopWords.has(w) && !/^\d/.test(w))
    )
  );

  const scored = normalized
    .map(g => {
      let score = 0;
      if (barcodeSet.size > 0 && g.barcodes.some(bc => barcodeSet.has(String(bc).trim()))) {
        score += 120;
      }
      const line = String(g.product_line || '').toLowerCase();
      const titleLow = String(g.title || '').toLowerCase();
      const handleLow = String(g.handle || '').toLowerCase();
      const contentLow = String(g.content_md || '').toLowerCase();

      if (line && line !== 'chung' && names.includes(line)) score += 25;
      for (const tok of tokens) {
        if (titleLow.includes(tok) || handleLow.includes(tok)) score += tok.length >= 4 ? 10 : 5;
        if (contentLow.includes(tok)) score += tok.length >= 4 ? 4 : 2;
      }
      if (score > 0 && g.image_count > 0) score += 20;
      return { guide: g, score };
    })
    .filter(x => x.score > 0)
    .sort((a, b) => b.score - a.score);

  const seen = new Set();
  const deduped = [];
  for (const x of scored) {
    const key = x.guide.handle || String(x.guide.content_md || '').trim().slice(0, 120);
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(x.guide);
    if (deduped.length >= 6) break;
  }

  res.json(deduped.length > 0 ? deduped : normalized.slice(0, 4));
}));

masterRouter.get('/api/guides/:id', requirePerm('master', 'view'), wrap(async (req, res) => {
  const row = await dbGet('SELECT id, title, product_line, guide_type, handle, source_url, barcodes_json, images_json, content_md FROM product_guides WHERE id = ?', [req.params.id]);
  if (!row) return res.status(404).json({ error: 'Không tìm thấy tài liệu hướng dẫn' });
  const images = parseJsonArraySafe(row.images_json);
  const barcodes = parseJsonArraySafe(row.barcodes_json);
  res.json({ ...row, images, barcodes, image_count: images.length });
}));
