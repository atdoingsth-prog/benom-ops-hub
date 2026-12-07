import { dbRun } from '../db.mjs';

const _serverCache = new Map();

export function getServerCache(key) {
  const hit = _serverCache.get(key);
  if (hit && hit.exp > Date.now()) return hit.val;
  if (hit) _serverCache.delete(key);
  return undefined;
}

export function setServerCache(key, val, ttlMs = 45000) {
  _serverCache.set(key, { exp: Date.now() + ttlMs, val });
  return val;
}

export function clearServerCache() {
  _serverCache.clear();
}

const VN_OFFSET_MS = 7 * 60 * 60 * 1000;

export function getVnShiftedDate(baseMs = Date.now()) {
  return new Date(baseMs + VN_OFFSET_MS);
}

export function getVnIsoDate(offsetDays = 0) {
  const d = getVnShiftedDate(Date.now() + offsetDays * 86400000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function getVnYearMonth() {
  return getVnIsoDate().slice(0, 7);
}

export function getVnDateTime(offsetHours = 0) {
  const d = getVnShiftedDate(Date.now() + offsetHours * 3600000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${y}-${m}-${day} ${hh}:${mm}`;
}

export async function logAudit(req, action, entityType, entityId, summary, beforeObj = null, afterObj = null) {
  try {
    const u = req?.user || {};
    await dbRun(
      `INSERT INTO audit_logs (created_at, user_id, user_email, user_name, user_role, action, entity_type, entity_id, summary, before_json, after_json)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      [
        getVnDateTime(),
        u.id || null,
        u.email || '',
        u.full_name || 'System',
        u.role || '',
        action,
        entityType,
        String(entityId || ''),
        String(summary || ''),
        beforeObj ? JSON.stringify(beforeObj).slice(0, 2000) : '',
        afterObj ? JSON.stringify(afterObj).slice(0, 2000) : '',
      ]
    );
  } catch (err) {
    console.warn('[Audit] Failed to write audit log:', err.message);
  }
}
