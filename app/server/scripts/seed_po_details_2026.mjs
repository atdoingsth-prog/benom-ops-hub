import fs from 'node:fs';
import { dbAll, dbBatch, dbGet, dbRun } from '../db.mjs';

const CSV_PATH = 'C:/Users/Admin/.gemini/antigravity/brain/d060e592-8e6d-49fd-abb5-528bbee1827f/.user_uploaded/media_1798259667110_2954c41e.csv';

function parseCsvLine(line) {
  const out = [];
  let cur = '';
  let inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQ && line[i + 1] === '"') { cur += '"'; i++; }
      else inQ = !inQ;
    } else if (ch === ',' && !inQ) {
      out.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out.map(s => s.trim());
}

function parseVnNum(s) {
  const raw = String(s || '').replace(/%/g, '').trim();
  if (!raw) return 0;
  // Handle European/VN decimal comma like "28,57" or "430555,5556"
  if (raw.includes(',') && !raw.includes('.')) {
    return Number(raw.replace(',', '.')) || 0;
  }
  return Number(raw.replace(/,/g, '')) || 0;
}

async function main() {
  const text = fs.readFileSync(CSV_PATH, 'utf8').replace(/^\uFEFF/, '');
  const lines = text.split(/\r?\n/).filter(l => l.trim().length > 0);
  const header = parseCsvLine(lines[0]);
  console.log('Header:', header.join(' | '));

  const pos = await dbAll(`SELECT id, po_no FROM purchase_orders`);
  const poIdByNo = new Map(pos.map(p => [String(p.po_no || '').trim(), Number(p.id)]));

  const grouped = new Map();
  let skipped = 0;
  for (let i = 1; i < lines.length; i++) {
    const cols = parseCsvLine(lines[i]);
    const poNo = (cols[0] || '').trim();
    if (!poNo || !poIdByNo.has(poNo)) {
      skipped++;
      continue;
    }
    const productCode = cols[2] || '';
    const barcode = cols[3] || '';
    const productName = cols[4] || '';
    const unit = cols[5] || 'Cái';
    const unitPrice = Math.round(parseVnNum(cols[6]));
    const qty = Math.max(1, Math.round(parseVnNum(cols[7])));
    const discPct = Math.round(parseVnNum(cols[8]) * 100) / 100;
    const afterDisc = Math.round(parseVnNum(cols[9]) || unitPrice * (1 - discPct / 100));
    const lineTotal = Math.round(parseVnNum(cols[10]) || qty * afterDisc);
    const vatRate = Math.round(parseVnNum(cols[11]) * 100) / 100;

    if (!grouped.has(poNo)) grouped.set(poNo, []);
    grouped.get(poNo).push({
      po_id: poIdByNo.get(poNo),
      product_code: productCode,
      barcode,
      product_name: productName,
      unit,
      qty,
      unit_price: unitPrice,
      discount_pct: discPct,
      unit_price_after_disc: afterDisc,
      vat_rate: vatRate,
      line_total: lineTotal,
    });
  }

  let totalInserted = 0;
  let updatedPos = 0;
  for (const [poNo, items] of grouped.entries()) {
    const poId = poIdByNo.get(poNo);
    const stmts = [
      { sql: `DELETE FROM purchase_order_items WHERE po_id = ?`, args: [poId] },
      ...items.map(it => ({
        sql: `INSERT INTO purchase_order_items (
          po_id, product_code, barcode, product_name, image_url, unit, qty, received_qty,
          unit_price, discount_pct, unit_price_after_disc, vat_rate, line_total, remark
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        args: [
          it.po_id, it.product_code, it.barcode, it.product_name, '', it.unit,
          it.qty, 0, it.unit_price, it.discount_pct, it.unit_price_after_disc,
          it.vat_rate, it.line_total, '',
        ],
      })),
    ];
    await dbBatch(stmts);
    totalInserted += items.length;

    // Recalculate PO subtotal, vat_amount, total_after_vat cleanly from real line items
    const sub = items.reduce((s, it) => s + it.line_total, 0);
    const vat = items.reduce((s, it) => s + Math.round((it.line_total * it.vat_rate) / 100), 0);
    const grand = sub + vat;
    const avgVat = sub > 0 ? Math.round((vat / sub) * 100) : 0;
    const existing = await dbGet(`SELECT deposit_pct FROM purchase_orders WHERE id = ?`, [poId]);
    const depPct = Number(existing?.deposit_pct) || 0;
    const depAmt = depPct > 0 ? Math.round((grand * depPct) / 100) : 0;
    await dbRun(
      `UPDATE purchase_orders SET subtotal = ?, vat_rate = ?, vat_amount = ?, total_after_vat = ?, deposit_amount = ?, balance_amount = ? WHERE id = ?`,
      [sub, avgVat, vat, grand, depAmt, grand - depAmt, poId]
    );
    updatedPos++;
  }

  console.log(`Seeded PO Details: ${totalInserted} line items across ${updatedPos} POs (skipped ${skipped} lines).`);
  process.exit(0);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
