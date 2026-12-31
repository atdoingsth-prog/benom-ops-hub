/**
 * benom hub — Disaster Recovery Restore Script (59-Table Full Backup)
 *
 * Restores a JSON (or .json.gz) backup exported from `GET /api/admin/backup`
 * into the configured target database (Local SQLite or Turso Cloud via TURSO_DATABASE_URL).
 *
 * Safety:
 *   - Runs in DRY-RUN mode by default (prints table & row counts without modifying DB).
 *   - Requires explicit `--confirm` flag to write to the target database.
 *
 * Usage:
 *   node app/server/scripts/restore_from_backup.mjs <backup.json|backup.json.gz> [--confirm]
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { initDb, dbAll, dbBulkWrite, dbRun, isCloudDb } from '../db.mjs';
import { hashPassword } from '../auth.mjs';

const args = process.argv.slice(2);
const fileArg = args.find(a => !a.startsWith('--'));
const confirmed = args.includes('--confirm');

if (!fileArg) {
  console.error('Usage: node app/server/scripts/restore_from_backup.mjs <backup.json|backup.json.gz> [--confirm]');
  process.exit(1);
}

const fullPath = path.resolve(fileArg);
if (!fs.existsSync(fullPath)) {
  console.error(`Backup file not found: ${fullPath}`);
  process.exit(1);
}

const rawBuf = fs.readFileSync(fullPath);
const jsonText = fullPath.endsWith('.gz')
  ? zlib.gunzipSync(rawBuf).toString('utf8')
  : rawBuf.toString('utf8');
const payload = JSON.parse(jsonText);

if (!payload || typeof payload.tables !== 'object') {
  console.error('Invalid backup format: missing top-level `tables` object.');
  process.exit(1);
}

const tableEntries = Object.entries(payload.tables).filter(([, rows]) => Array.isArray(rows));
const totalBackupRows = tableEntries.reduce((s, [, rows]) => s + rows.length, 0);

console.log(`[DR Restore] File: ${path.basename(fullPath)}`);
console.log(`[DR Restore] Exported at: ${payload.exported_at_vn || 'unknown'} by ${payload.exported_by || 'unknown'}`);
console.log(`[DR Restore] Target DB: ${isCloudDb() ? 'Turso Cloud' : 'Local SQLite'}`);
console.log(`[DR Restore] Tables in backup: ${tableEntries.length}, Total rows: ${totalBackupRows}`);

if (!confirmed) {
  console.log('\n[DRY-RUN] No data was modified. Re-run with `--confirm` to execute the restore.');
  process.exit(0);
}

const t0 = Date.now();
await initDb();

// Disable FK checks during bulk restore if supported
await dbRun('PRAGMA foreign_keys = OFF').catch(() => {});

// Preserve existing user password hashes when restoring into an existing DB (backups omit password_hash for security)
const existingUserHashes = new Map();
try {
  const curUsers = await dbAll(`SELECT LOWER(email) as em, password_hash FROM users`);
  for (const u of curUsers) {
    if (u.em && u.password_hash) existingUserHashes.set(u.em, u.password_hash);
  }
} catch {}
const fallbackDrHash = hashPassword(process.env.DR_TEMP_PASSWORD || 'benom2026');

let restoredTables = 0;
let restoredRows = 0;

for (const [tableName, rows] of tableEntries) {
  if (!/^[a-z0-9_]+$/i.test(tableName)) continue;
  const info = await dbAll(`PRAGMA table_info("${tableName}")`).catch(() => []);
  if (!info.length) {
    console.warn(`[DR Restore] Skipping unknown table: ${tableName}`);
    continue;
  }
  const validCols = new Set(info.map(c => c.name));
  await dbRun(`DELETE FROM "${tableName}"`);
  if (rows.length > 0) {
    let normalizedRows = rows;
    if (tableName === 'users') {
      normalizedRows = rows.map(r => {
        if (r.password_hash) return r;
        const em = String(r.email || '').trim().toLowerCase();
        return { ...r, password_hash: existingUserHashes.get(em) || fallbackDrHash };
      });
    }
    const cols = Object.keys(normalizedRows[0]).filter(c => validCols.has(c));
    if (cols.length > 0) {
      const matrix = normalizedRows.map(r => cols.map(c => (r[c] === undefined ? null : r[c])));
      await dbBulkWrite(tableName, cols, matrix, { mode: 'INSERT OR REPLACE' });
      restoredRows += normalizedRows.length;
    }
  }
  restoredTables++;
}

await dbRun('PRAGMA foreign_keys = ON').catch(() => {});
const elapsedSec = ((Date.now() - t0) / 1000).toFixed(2);
console.log(`[DR Restore] DONE in ${elapsedSec}s — Restored ${restoredTables} tables, ${restoredRows} rows.`);
process.exit(0);
