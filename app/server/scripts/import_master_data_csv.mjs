import fs from 'fs';
import { initDb, dbAll, dbBatch, dbRun } from '../db.mjs';

const DEFAULT_CSV_PATH =
  'C:/Users/Admin/.gemini/antigravity/brain/d060e592-8e6d-49fd-abb5-528bbee1827f/.user_uploaded/media_1796561425529_68c281f2.csv';

export function parseRfc4180Csv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let inQ = false;
  const clean = String(text || '').replace(/^\uFEFF/, '');
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQ) {
      if (ch === '"' && clean[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQ = false;
      } else {
        cell += ch;
      }
    } else {
      if (ch === '"') inQ = true;
      else if (ch === ',') {
        row.push(cell);
        cell = '';
      } else if (ch === '\r') {
        /* skip */
      } else if (ch === '\n') {
        row.push(cell);
        rows.push(row);
        row = [];
        cell = '';
      } else {
        cell += ch;
      }
    }
  }
  if (cell.length || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

function numVal(v) {
  const s = String(v ?? '').replace(/,/g, '').trim();
  if (!s || s === '-') return 0;
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}

function boolInt(v) {
  return String(v ?? '').trim().toUpperCase() === 'TRUE' ? 1 : 0;
}

function parseWarrantyMonths(policy) {
  const s = String(policy || '').trim();
  if (!s || /không bảo hành/i.test(s)) return 0;
  const m = s.match(/(\d+)/);
  return m ? Number(m[1]) || 0 : 0;
}

function normalizeBusinessModel(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (/hàng sản xuất|hang san xuat|manufacture/i.test(s)) return 'Hàng sản xuất';
  if (/traffic/i.test(s)) return 'Traffic Builder';
  return s;
}

export async function importMasterCsvRows(csvText) {
  const rows = parseRfc4180Csv(csvText);
  if (rows.length < 2) {
    throw new Error('File CSV Master Data không hợp lệ hoặc không có dữ liệu.');
  }
  const existingRows = await dbAll(
    `SELECT barcode, name_vn, name_en, cost_price, box_w_cm, box_d_cm, box_h_cm, has_label, has_hdlr, has_hdbq, has_hangtag FROM products`
  );
  const existingMap = new Map(existingRows.map(r => [String(r.barcode || '').trim(), r]));

  const headerRow = rows[0].map(c => String(c || '').trim().toLowerCase());
  const isSuperMasterV2 = headerRow.includes('business model') && headerRow.includes('barcode');

  const stmts = [];
  let inserted = 0;
  let updated = 0;

  if (isSuperMasterV2) {
    const colIdx = (name) => headerRow.findIndex(h => h === name.toLowerCase());
    const iSku = colIdx('sku');
    const iBc = colIdx('barcode');
    const iVCode = colIdx('vendor code');
    const iVName = colIdx('vendor name');
    const iBrand = colIdx('brand / xưởng');
    const iBiz = colIdx('business model');
    const iNameVn = colIdx('product name vn');
    const iNameEn = colIdx('product name en');
    const iVerVn = colIdx('version name vn');
    const iVerEn = colIdx('version name en');
    const iCat = colIdx('category');
    const iFam = colIdx('product family');
    const iSubFam = colIdx('sub family');
    const iMat = colIdx('material');
    const iColor = colIdx('color');
    const iLen = colIdx('length (mm)');
    const iWid = colIdx('width (mm)');
    const iHei = colIdx('height (mm)');
    const iWeight = colIdx('net weight (g)');
    const iVol = colIdx('volume (ml)');
    const iPrice = colIdx('retail price (vnd)');
    const iLife = colIdx('lifecycle status');
    const iPos = colIdx('pos status');
    const iLaunch = colIdx('launch date');
    const iProj = colIdx('project id');
    const iUnit = colIdx('unit');
    const iCountry = colIdx('country');
    const iShelf = colIdx('shelf life');
    const iWarr = colIdx('warranty');
    const iBoxType = colIdx('box type');
    const iBoxL = colIdx('box l (mm)');
    const iBoxW = colIdx('box w (mm)');
    const iBoxH = colIdx('box h (mm)');
    const iCbm = colIdx('cbm (m3)');
    const iImg = colIdx('image (link)');
    const iNote = colIdx('note');
    const g = (r, idx) => (idx >= 0 ? String(r[idx] ?? '').trim() : '');

    for (let i = 1; i < rows.length; i++) {
      const r = rows[i];
      const barcode = g(r, iBc);
      if (!barcode || !/^\d{6,}$/.test(barcode)) continue;
      const prev = existingMap.get(barcode);

      const sku = g(r, iSku);
      const supplier_code = g(r, iVCode);
      const vendorName = g(r, iVName);
      const brandName = g(r, iBrand);
      const supplier_name = brandName && vendorName && brandName.toLowerCase() !== vendorName.toLowerCase()
        ? `${vendorName} (${brandName})`
        : (vendorName || brandName);
      const product_type = normalizeBusinessModel(g(r, iBiz));
      const baseNameVn = g(r, iNameVn);
      const baseNameEn = g(r, iNameEn);
      const version_vn = g(r, iVerVn);
      const version_en = g(r, iVerEn);
      const name_vn = version_vn || baseNameVn || (prev?.name_vn || barcode);
      const name_en = version_en || baseNameEn || (prev?.name_en || '');
      const category = g(r, iCat);
      const product_family = g(r, iFam);
      const sub_family = g(r, iSubFam);
      const material = g(r, iMat);
      const color = g(r, iColor);
      const length_mm = numVal(g(r, iLen));
      const width_mm = numVal(g(r, iWid));
      const height_mm = numVal(g(r, iHei));
      const net_weight_g = numVal(g(r, iWeight));
      const volume_ml = numVal(g(r, iVol));
      const retail_price = numVal(g(r, iPrice));
      const lifecycle_status = g(r, iLife) || 'Active';
      const status = lifecycle_status;
      const pos_status = g(r, iPos);
      const launching_time = g(r, iLaunch);
      const product_id = g(r, iProj);
      const unit = g(r, iUnit) || 'Cai';
      const country = g(r, iCountry) || 'Viet Nam';
      const shelf_life = g(r, iShelf);
      const warranty_policy = g(r, iWarr) || 'Không bảo hành';
      const warranty_months = parseWarrantyMonths(warranty_policy);
      const box_type = g(r, iBoxType);
      const boxLmm = numVal(g(r, iBoxL));
      const boxWmm = numVal(g(r, iBoxW));
      const boxHmm = numVal(g(r, iBoxH));
      const csvBoxW = boxLmm > 0 ? Math.round((boxLmm / 10) * 100) / 100 : 0;
      const csvBoxD = boxWmm > 0 ? Math.round((boxWmm / 10) * 100) / 100 : 0;
      const csvBoxH = boxHmm > 0 ? Math.round((boxHmm / 10) * 100) / 100 : 0;
      const box_w_cm = prev && Number(prev.box_w_cm) > 0 ? Number(prev.box_w_cm) : csvBoxW;
      const box_d_cm = prev && Number(prev.box_d_cm) > 0 ? Number(prev.box_d_cm) : csvBoxD;
      const box_h_cm = prev && Number(prev.box_h_cm) > 0 ? Number(prev.box_h_cm) : csvBoxH;
      const cbm_m3 = numVal(g(r, iCbm));
      const image_url = g(r, iImg);
      const description = g(r, iNote);

      if (prev) updated++;
      else inserted++;

      stmts.push({
        sql: `
          INSERT INTO products (
            barcode, sku, product_id, image_url, name_vn, name_en, version_vn, version_en,
            category, product_family, sub_family, product_type, pos_status, status, lifecycle_status,
            launching_time, item_type, supplier_code, supplier_name, retail_price, unit,
            material, color, length_mm, width_mm, height_mm, net_weight_g, volume_ml,
            box_w_cm, box_d_cm, box_h_cm, box_type, cbm_m3,
            warranty_policy, warranty_months, shelf_life, country, description
          ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
          ON CONFLICT(barcode) DO UPDATE SET
            sku = CASE WHEN excluded.sku != '' THEN excluded.sku ELSE products.sku END,
            product_id = CASE WHEN excluded.product_id != '' THEN excluded.product_id ELSE products.product_id END,
            image_url = CASE WHEN excluded.image_url != '' THEN excluded.image_url ELSE products.image_url END,
            name_vn = CASE WHEN excluded.name_vn != '' THEN excluded.name_vn ELSE products.name_vn END,
            name_en = CASE WHEN excluded.name_en != '' THEN excluded.name_en ELSE products.name_en END,
            version_vn = excluded.version_vn,
            version_en = excluded.version_en,
            category = excluded.category,
            product_family = excluded.product_family,
            sub_family = excluded.sub_family,
            product_type = excluded.product_type,
            pos_status = excluded.pos_status,
            status = excluded.status,
            lifecycle_status = excluded.lifecycle_status,
            launching_time = CASE WHEN excluded.launching_time != '' THEN excluded.launching_time ELSE products.launching_time END,
            supplier_code = CASE WHEN excluded.supplier_code != '' THEN excluded.supplier_code ELSE products.supplier_code END,
            supplier_name = CASE WHEN excluded.supplier_name != '' THEN excluded.supplier_name ELSE products.supplier_name END,
            retail_price = CASE WHEN excluded.retail_price > 0 THEN excluded.retail_price ELSE products.retail_price END,
            unit = CASE WHEN excluded.unit != '' THEN excluded.unit ELSE products.unit END,
            material = CASE WHEN excluded.material != '' THEN excluded.material ELSE products.material END,
            color = CASE WHEN excluded.color != '' THEN excluded.color ELSE products.color END,
            length_mm = CASE WHEN excluded.length_mm > 0 THEN excluded.length_mm ELSE products.length_mm END,
            width_mm = CASE WHEN excluded.width_mm > 0 THEN excluded.width_mm ELSE products.width_mm END,
            height_mm = CASE WHEN excluded.height_mm > 0 THEN excluded.height_mm ELSE products.height_mm END,
            net_weight_g = CASE WHEN excluded.net_weight_g > 0 THEN excluded.net_weight_g ELSE products.net_weight_g END,
            volume_ml = CASE WHEN excluded.volume_ml > 0 THEN excluded.volume_ml ELSE products.volume_ml END,
            box_w_cm = CASE WHEN products.box_w_cm > 0 THEN products.box_w_cm ELSE excluded.box_w_cm END,
            box_d_cm = CASE WHEN products.box_d_cm > 0 THEN products.box_d_cm ELSE excluded.box_d_cm END,
            box_h_cm = CASE WHEN products.box_h_cm > 0 THEN products.box_h_cm ELSE excluded.box_h_cm END,
            box_type = CASE WHEN excluded.box_type != '' THEN excluded.box_type ELSE products.box_type END,
            cbm_m3 = CASE WHEN excluded.cbm_m3 > 0 THEN excluded.cbm_m3 ELSE products.cbm_m3 END,
            warranty_policy = excluded.warranty_policy,
            warranty_months = excluded.warranty_months,
            shelf_life = excluded.shelf_life,
            country = excluded.country,
            description = CASE WHEN excluded.description != '' THEN excluded.description ELSE products.description END
        `,
        args: [
          barcode, sku, product_id, image_url, name_vn, name_en, version_vn, version_en,
          category, product_family, sub_family, product_type, pos_status, status, lifecycle_status,
          launching_time, 'PRODUCT', supplier_code, supplier_name, retail_price, unit,
          material, color, length_mm, width_mm, height_mm, net_weight_g, volume_ml,
          box_w_cm, box_d_cm, box_h_cm, box_type, cbm_m3,
          warranty_policy, warranty_months, shelf_life, country, description,
        ],
      });
    }
  } else {
  const dataRows = rows.slice(1).filter(r => {
    const bc = String(r[2] || '').trim();
    const first = String(r[0] || '').trim().toLowerCase();
    return bc && bc.toLowerCase() !== 'manual input' && first !== 'manual input';
  });

  for (const r of dataRows) {
    const barcode = String(r[2] || '').trim();
    if (!barcode) continue;
    const prev = existingMap.get(barcode);

    const product_id = String(r[0] || '').trim();
    const sku = String(r[1] || '').trim();
    const image_url = String(r[3] || '').trim();
    const barcode_owner = String(r[4] || '').trim();
    const supplier_code = String(r[5] || '').trim();
    const supplier_name = String(r[6] || '').trim();
    const nameEnRaw = String(r[7] || '').trim();
    const nameVnRaw = String(r[8] || '').trim();
    const version_en = String(r[9] || '').trim();
    const version_vn = String(r[10] || '').trim();
    const status = String(r[11] || 'Active').trim() || 'Active';
    const launching_time = String(r[12] || '').trim();
    const retail_price = numVal(r[13]);
    const category = String(r[14] || '').trim();
    const product_family = String(r[15] || '').trim();
    const sub_family = String(r[16] || '').trim();
    const material = String(r[17] || '').trim();
    const color = String(r[18] || '').trim();
    const length_mm = numVal(r[19]);
    const width_mm = numVal(r[20]);
    const height_mm = numVal(r[21]);
    const net_weight_g = numVal(r[22]);
    const volume_ml = numVal(r[23]);
    const description = String(r[24] || '').trim();
    const moq = numVal(r[25]);
    const packing_qty = numVal(r[26]);
    const number_of_ctn = numVal(r[27]);
    const boxLmm = numVal(r[28]);
    const boxWmm = numVal(r[29]);
    const boxHmm = numVal(r[30]);
    const gross_weight_g = numVal(r[31]);
    const box_type = String(r[32] || '').trim();
    const carton_artwork = String(r[33] || '').trim();
    const has_label = boolInt(r[34]);
    const has_hdlr = boolInt(r[35]);
    const has_hdbq = boolInt(r[36]);
    const has_hangtag = boolInt(r[37]);
    const test_qc_report = String(r[38] || '').trim();
    const complianceParts = [r[39], r[40], r[41], r[42], r[43]]
      .map(x => String(x || '').trim())
      .filter(Boolean);
    const compliance_notes = complianceParts.join(' | ');
    const product_brief = String(r[44] || '').trim();
    const product_photo_link = String(r[45] || '').trim();
    const cogsRef = numVal(r[46]);
    const lifecycle_status = String(r[49] || '').trim();
    const dev_progress_pct = numVal(r[50]);
    const shelf_life = String(r[53] || '').trim();
    const country = String(r[54] || '').trim();
    const unit = String(r[55] || 'Cai').trim() || 'Cai';
    const warranty_policy = String(r[56] || 'Không bảo hành').trim() || 'Không bảo hành';
    const warranty_months = parseWarrantyMonths(warranty_policy);
    const cbm_m3 = numVal(r[58]);
    const product_type = String(r[59] || '').trim();
    const pos_status = String(r[60] || '').trim();

    // Preserve existing calibrated box_w_cm / box_d_cm / box_h_cm unless zero
    const csvBoxW = boxLmm > 0 ? Math.round((boxLmm / 10) * 100) / 100 : 0;
    const csvBoxD = boxWmm > 0 ? Math.round((boxWmm / 10) * 100) / 100 : 0;
    const csvBoxH = boxHmm > 0 ? Math.round((boxHmm / 10) * 100) / 100 : 0;
    const box_w_cm = prev && Number(prev.box_w_cm) > 0 ? Number(prev.box_w_cm) : csvBoxW;
    const box_d_cm = prev && Number(prev.box_d_cm) > 0 ? Number(prev.box_d_cm) : csvBoxD;
    const box_h_cm = prev && Number(prev.box_h_cm) > 0 ? Number(prev.box_h_cm) : csvBoxH;

    // Preserve existing name_vn if populated; use version_vn || nameVnRaw for new SKUs
    const name_vn = (prev?.name_vn && String(prev.name_vn).trim())
      ? String(prev.name_vn).trim()
      : (version_vn || nameVnRaw || barcode);
    const name_en = (prev?.name_en && String(prev.name_en).trim())
      ? String(prev.name_en).trim()
      : (version_en || nameEnRaw || '');
    const cost_price = cogsRef > 0 ? cogsRef : (Number(prev?.cost_price) || 0);

    if (prev) updated++;
    else inserted++;

    stmts.push({
      sql: `
        INSERT INTO products (
          barcode, sku, name_vn, name_en, category, product_family, item_type,
          supplier_code, supplier_name, retail_price, cost_price, unit,
          length_mm, width_mm, height_mm, net_weight_g, box_w_cm, box_d_cm, box_h_cm,
          qty_per_box, warranty_policy, warranty_months, has_hdlr, has_hdbq, status,
          product_id, image_url, barcode_owner, version_en, version_vn, launching_time,
          sub_family, material, color, volume_ml, description, moq, packing_qty,
          number_of_ctn, gross_weight_g, box_type, carton_artwork, has_label, has_hangtag,
          test_qc_report, compliance_notes, product_brief, product_photo_link,
          lifecycle_status, dev_progress_pct, shelf_life, country, cbm_m3,
          product_type, pos_status
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(barcode) DO UPDATE SET
          sku = CASE WHEN excluded.sku != '' THEN excluded.sku ELSE products.sku END,
          name_vn = CASE WHEN COALESCE(TRIM(products.name_vn), '') != '' THEN products.name_vn ELSE excluded.name_vn END,
          name_en = CASE WHEN COALESCE(TRIM(products.name_en), '') != '' THEN products.name_en ELSE excluded.name_en END,
          category = excluded.category,
          product_family = excluded.product_family,
          supplier_code = CASE WHEN excluded.supplier_code != '' THEN excluded.supplier_code ELSE products.supplier_code END,
          supplier_name = CASE WHEN excluded.supplier_name != '' THEN excluded.supplier_name ELSE products.supplier_name END,
          retail_price = CASE WHEN excluded.retail_price > 0 THEN excluded.retail_price ELSE products.retail_price END,
          cost_price = CASE WHEN excluded.cost_price > 0 THEN excluded.cost_price ELSE products.cost_price END,
          unit = CASE WHEN excluded.unit != '' THEN excluded.unit ELSE products.unit END,
          length_mm = CASE WHEN excluded.length_mm > 0 THEN excluded.length_mm ELSE products.length_mm END,
          width_mm = CASE WHEN excluded.width_mm > 0 THEN excluded.width_mm ELSE products.width_mm END,
          height_mm = CASE WHEN excluded.height_mm > 0 THEN excluded.height_mm ELSE products.height_mm END,
          net_weight_g = CASE WHEN excluded.net_weight_g > 0 THEN excluded.net_weight_g ELSE products.net_weight_g END,
          box_w_cm = CASE WHEN products.box_w_cm > 0 THEN products.box_w_cm ELSE excluded.box_w_cm END,
          box_d_cm = CASE WHEN products.box_d_cm > 0 THEN products.box_d_cm ELSE excluded.box_d_cm END,
          box_h_cm = CASE WHEN products.box_h_cm > 0 THEN products.box_h_cm ELSE excluded.box_h_cm END,
          qty_per_box = CASE WHEN excluded.qty_per_box > 0 THEN excluded.qty_per_box ELSE products.qty_per_box END,
          warranty_policy = excluded.warranty_policy,
          warranty_months = excluded.warranty_months,
          has_hdlr = excluded.has_hdlr,
          has_hdbq = excluded.has_hdbq,
          status = excluded.status,
          product_id = excluded.product_id,
          image_url = excluded.image_url,
          barcode_owner = excluded.barcode_owner,
          version_en = excluded.version_en,
          version_vn = excluded.version_vn,
          launching_time = excluded.launching_time,
          sub_family = excluded.sub_family,
          material = excluded.material,
          color = excluded.color,
          volume_ml = excluded.volume_ml,
          description = excluded.description,
          moq = excluded.moq,
          packing_qty = excluded.packing_qty,
          number_of_ctn = excluded.number_of_ctn,
          gross_weight_g = excluded.gross_weight_g,
          box_type = excluded.box_type,
          carton_artwork = excluded.carton_artwork,
          has_label = excluded.has_label,
          has_hangtag = excluded.has_hangtag,
          test_qc_report = excluded.test_qc_report,
          compliance_notes = excluded.compliance_notes,
          product_brief = excluded.product_brief,
          product_photo_link = excluded.product_photo_link,
          lifecycle_status = excluded.lifecycle_status,
          dev_progress_pct = excluded.dev_progress_pct,
          shelf_life = excluded.shelf_life,
          country = excluded.country,
          cbm_m3 = excluded.cbm_m3,
          product_type = excluded.product_type,
          pos_status = excluded.pos_status
      `,
      args: [
        barcode, sku, name_vn, name_en, category, product_family, 'PRODUCT',
        supplier_code, supplier_name, retail_price, cost_price, unit,
        length_mm, width_mm, height_mm, net_weight_g, box_w_cm, box_d_cm, box_h_cm,
        packing_qty > 0 ? packing_qty : 1, warranty_policy, warranty_months, has_hdlr, has_hdbq, status,
        product_id, image_url, barcode_owner, version_en, version_vn, launching_time,
        sub_family, material, color, volume_ml, description, moq, packing_qty,
        number_of_ctn, gross_weight_g, box_type, carton_artwork, has_label, has_hangtag,
        test_qc_report, compliance_notes, product_brief, product_photo_link,
        lifecycle_status, dev_progress_pct, shelf_life, country, cbm_m3,
        product_type, pos_status,
      ],
    });
  }
  }

  for (let i = 0; i < stmts.length; i += 80) {
    await dbBatch(stmts.slice(i, i + 80));
  }

  return { total_processed: stmts.length, inserted, updated };
}

const isDirectRun = process.argv[1] && process.argv[1].replace(/\\/g, '/').endsWith('import_master_data_csv.mjs');
if (isDirectRun) {
  (async () => {
    await initDb();
    const csvPath = process.argv[2] || DEFAULT_CSV_PATH;
    const raw = fs.readFileSync(csvPath, 'utf8');
    const result = await importMasterCsvRows(raw);
    const stats = await dbAll(`SELECT product_type, COUNT(*) as c FROM products WHERE product_type != '' GROUP BY product_type`);
    const instCount = await dbAll(`SELECT COUNT(*) as c FROM products WHERE p_installation > 0`);
    console.log('MASTER CSV IMPORT RESULT:', JSON.stringify(result));
    console.log('PRODUCT TYPE COUNTS:', JSON.stringify(stats));
    console.log('KTV P_INSTALLATION PRESERVED (>0):', JSON.stringify(instCount));
    // Ensure schema_meta is up to date even if script ran standalone
    await dbRun(`INSERT OR REPLACE INTO schema_meta (key, value) VALUES ('master_csv_imported_at', datetime('now','+7 hours'))`).catch(() => {});
  })().catch(err => {
    console.error(err);
    process.exit(1);
  });
}
