// Browser-side pre-compaction for large Cloud (9005/3001) & POS (transaction_detail) CSVs.
// Strips unused columns and zero/deleted rows BEFORE network upload so 15-25 MB exports shrink to ~0.3-1.5 MB.

function splitCsvLine(line: string): string[] {
  if (!line.includes('"')) return line.split(',');
  const out: string[] = [];
  let cur = '';
  let inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQ && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQ = !inQ;
      }
    } else if (ch === ',' && !inQ) {
      out.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}

function escapeCsvCell(val: string | undefined): string {
  const s = val === undefined || val === null ? '' : String(val);
  if (!s.includes(',') && !s.includes('"') && !s.includes('\n') && !s.includes('\r')) return s;
  return `"${s.replace(/"/g, '""')}"`;
}

function fastNum(raw: string | undefined): number {
  if (!raw) return 0;
  const s = raw.replace(/VND|đ|,|\s/gi, '').trim();
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}

const ERP_KEEP_HEADERS = [
  'Target Month', 'Store Code', 'Barcode', 'Product Name', 'Supplier Code',
  'Open Qty', 'Income Qty', 'Sales Qty', 'Sales Amt', 'COGS', 'Movement Qty',
  'Return Qty', 'Adj Qty', 'Close Qty', 'Close Cst', 'Loss Qty',
  'Discard Cst', 'Theft Cst', 'Loss Cst', 'G.P.Amt(COGS/EXP/LOSS)',
  'Category Code', 'Layer1', 'Layer2', 'Layer3', 'Layer4',
];

export async function precompactErpCsv(file: File): Promise<{ file: File; rawLines: number; compacted: boolean }> {
  if (file.size < 120 * 1024) {
    return { file, rawLines: 0, compacted: false };
  }
  try {
    const text = await file.text();
    if (!text || text.includes('\uFFFD')) return { file, rawLines: 0, compacted: false };

    const lines = text.split(/\r?\n/);
    if (lines.length < 2) return { file, rawLines: 0, compacted: false };

    const hdrs = splitCsvLine(lines[0].replace(/^\uFEFF/, '')).map(h => h.trim());
    const idxByCol = new Map<string, number>();
    hdrs.forEach((h, i) => idxByCol.set(h, i));

    const iBarcode = idxByCol.get('Barcode');
    const iCloseQty = idxByCol.get('Close Qty');
    if (iBarcode === undefined || iCloseQty === undefined) {
      return { file, rawLines: 0, compacted: false };
    }

    const iOpen = idxByCol.get('Open Qty') ?? -1;
    const iInc = idxByCol.get('Income Qty') ?? -1;
    const iSalesQ = idxByCol.get('Sales Qty') ?? -1;
    const iSalesA = idxByCol.get('Sales Amt') ?? -1;
    const iMove = idxByCol.get('Movement Qty') ?? -1;
    const iLossC = idxByCol.get('Loss Cst') ?? -1;
    const iDiscC = idxByCol.get('Discard Cst') ?? -1;
    const iTheftC = idxByCol.get('Theft Cst') ?? -1;
    const colIndices = ERP_KEEP_HEADERS.map(h => idxByCol.get(h) ?? -1);
    const minCols = Math.max(iBarcode, iCloseQty) + 1;

    const outLines: string[] = [ERP_KEEP_HEADERS.join(',')];
    let rawLines = 0;

    for (let i = 1; i < lines.length; i++) {
      const rawLine = lines[i];
      if (!rawLine) continue;
      rawLines++;
      const cols = splitCsvLine(rawLine);
      if (cols.length < minCols) continue;
      const oq = iOpen >= 0 ? fastNum(cols[iOpen]) : 0;
      const iq = iInc >= 0 ? fastNum(cols[iInc]) : 0;
      const sq = iSalesQ >= 0 ? fastNum(cols[iSalesQ]) : 0;
      const sa = iSalesA >= 0 ? fastNum(cols[iSalesA]) : 0;
      const cq = fastNum(cols[iCloseQty]);
      const mq = iMove >= 0 ? fastNum(cols[iMove]) : 0;
      const lc = iLossC >= 0 ? fastNum(cols[iLossC]) : 0;
      const dc = iDiscC >= 0 ? fastNum(cols[iDiscC]) : 0;
      const tc = iTheftC >= 0 ? fastNum(cols[iTheftC]) : 0;
      if (oq === 0 && iq === 0 && sq === 0 && sa === 0 && cq === 0 && mq === 0 && lc === 0 && dc === 0 && tc === 0) continue;

      outLines.push(colIndices.map(ci => escapeCsvCell(ci >= 0 ? cols[ci] : '')).join(','));
    }

    const blob = new Blob([outLines.join('\n')], { type: 'text/csv;charset=utf-8' });
    if (blob.size >= file.size * 0.9) {
      return { file, rawLines, compacted: false };
    }
    return {
      file: new File([blob], file.name, { type: 'text/csv' }),
      rawLines,
      compacted: true,
    };
  } catch {
    return { file, rawLines: 0, compacted: false };
  }
}

const POS_KEEP_HEADERS = [
  'Slip No.', 'Sales Day', 'Store', 'Slip Div', 'Layer1',
  'Barcode', 'Item Code', 'JAN', 'Item Name', 'QTY',
  'Unit Price', 'Discount', 'Discount Amount',
  'Amount(Tax excl.)', 'Amount(Tax incl.)',
];

export async function precompactPosTransactionCsv(file: File): Promise<{ file: File; compacted: boolean }> {
  if (file.size < 120 * 1024) {
    return { file, compacted: false };
  }
  try {
    const text = await file.text();
    if (!text || text.includes('\uFFFD')) return { file, compacted: false };

    const lines = text.split(/\r?\n/);
    if (lines.length < 2) return { file, compacted: false };

    const hdrs = splitCsvLine(lines[0].replace(/^\uFEFF/, '')).map(h => h.trim());
    const idxByCol = new Map<string, number>();
    hdrs.forEach((h, i) => idxByCol.set(h, i));

    const iSlip = idxByCol.get('Slip No.');
    const iDiv = idxByCol.get('Slip Div') ?? -1;
    const iExcl = idxByCol.get('Amount(Tax excl.)');
    const iIncl = idxByCol.get('Amount(Tax incl.)');
    if (iSlip === undefined || iExcl === undefined || iIncl === undefined) {
      return { file, compacted: false };
    }

    const activeHeaders = POS_KEEP_HEADERS.filter(h => idxByCol.has(h));
    const colIndices = activeHeaders.map(h => idxByCol.get(h)!);
    const outLines: string[] = [activeHeaders.join(',')];

    for (let i = 1; i < lines.length; i++) {
      const rawLine = lines[i];
      if (!rawLine || !rawLine.trim()) continue;
      const cols = splitCsvLine(rawLine);
      const slipNo = (cols[iSlip] || '').trim();
      const div = iDiv >= 0 ? (cols[iDiv] || '').trim() : '';
      if (!slipNo || div === 'Delete') continue;

      outLines.push(colIndices.map(ci => escapeCsvCell(ci >= 0 ? cols[ci] : '')).join(','));
    }

    const blob = new Blob([outLines.join('\n')], { type: 'text/csv;charset=utf-8' });
    if (blob.size >= file.size * 0.9) {
      return { file, compacted: false };
    }
    return {
      file: new File([blob], file.name, { type: 'text/csv' }),
      compacted: true,
    };
  } catch {
    return { file, compacted: false };
  }
}
