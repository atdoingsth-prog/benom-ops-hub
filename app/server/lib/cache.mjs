import { dbRun } from '../db.mjs';

const _serverCache = new Map();
const _inFlight = new Map();
const MAX_CACHE_ENTRIES = 250;

const _cacheStats = {
  hits: 0,
  misses: 0,
  coalesced: 0, // Single-Flight stampede saves
  sets: 0,
  evictions: 0,
  invalidations: 0,
};

// Heavy 15-min raw analytical bases that only change on CSV imports / Master Product / Supplier updates
const RAW_ANALYTICS_KEYS = new Set([
  'raw:pos_receipts_lean',
  'raw:pos_slip_net_excl_map',
  'raw:pos_terminal_store_map',
  'raw:layer1_monthly_3001',
  'raw:product_name_lookup',
  'sales:perf:raw_base',
  'product:portfolio:raw_base',
]);

export function getServerCache(key) {
  const hit = _serverCache.get(key);
  if (hit && hit.exp > Date.now()) {
    _cacheStats.hits += 1;
    return hit.val;
  }
  if (hit) _serverCache.delete(key);
  _cacheStats.misses += 1;
  return undefined;
}

export function setServerCache(key, val, ttlMs = 45000) {
  if (_serverCache.has(key)) _serverCache.delete(key);
  _serverCache.set(key, { exp: Date.now() + ttlMs, val });
  _cacheStats.sets += 1;
  while (_serverCache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = _serverCache.keys().next().value;
    if (oldestKey === undefined) break;
    _serverCache.delete(oldestKey);
    _cacheStats.evictions += 1;
  }
  return val;
}

/**
 * Singleflight cache helper: coalesces concurrent uncached requests for the same key
 * so 15+ simultaneous users trigger only 1 DB/compute pass instead of a cache stampede.
 */
export async function getOrComputeCache(key, ttlMs, computeFn) {
  const hit = getServerCache(key);
  if (hit !== undefined) return hit;
  const pending = _inFlight.get(key);
  if (pending) {
    _cacheStats.coalesced += 1;
    return pending;
  }
  const promise = Promise.resolve()
    .then(computeFn)
    .then(val => {
      if (val !== undefined) setServerCache(key, val, ttlMs);
      return val;
    })
    .finally(() => {
      if (_inFlight.get(key) === promise) _inFlight.delete(key);
    });
  _inFlight.set(key, promise);
  return promise;
}

export function clearServerCache(opts) {
  _cacheStats.invalidations += 1;
  const keepRawAnalytics = Boolean(opts && typeof opts === 'object' && opts.keepRawAnalytics);
  if (!keepRawAnalytics) {
    _serverCache.clear();
    _inFlight.clear();
    return;
  }
  for (const k of Array.from(_serverCache.keys())) {
    if (!RAW_ANALYTICS_KEYS.has(k)) _serverCache.delete(k);
  }
  for (const k of Array.from(_inFlight.keys())) {
    if (!RAW_ANALYTICS_KEYS.has(k)) _inFlight.delete(k);
  }
}

export function getCacheStats() {
  const totalLookups = _cacheStats.hits + _cacheStats.misses;
  const hitRatioPct = totalLookups > 0 ? Number(((_cacheStats.hits / totalLookups) * 100).toFixed(1)) : 0;
  return {
    ..._cacheStats,
    total_lookups: totalLookups,
    hit_ratio_pct: hitRatioPct,
    active_keys: _serverCache.size,
    max_keys: MAX_CACHE_ENTRIES,
    inflight_keys: _inFlight.size,
  };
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
