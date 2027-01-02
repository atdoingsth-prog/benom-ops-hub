import crypto from 'node:crypto';
import { Router } from 'express';
import { dbAll, dbGet, dbRun, isCloudDb } from '../db.mjs';
import {
  buildAuthUserPayload,
  hashPasswordAsync,
  invalidateAuthCache,
  requirePerm,
  signToken,
  verifyPasswordAsync,
} from '../auth.mjs';
import { isMailerConfigured, sendInviteEmail } from '../mailer.mjs';
import { getVnDateTime, logAudit, wrap } from '../lib/helpers.mjs';
import {
  computeOverrideDelta,
  countPermissionOverrides,
  normalizeRawRoleInput,
  parsePermissionsOverride,
  resolveUserPermissions,
} from '../../shared/permissions.mjs';

export const publicAuthRouter = Router();
export const usersRouter = Router();

// Zero-DB lightweight health probe for Render & free keep-alive pings (burns 0 Turso row reads!)
publicAuthRouter.head('/api/health', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.status(204).end();
});

publicAuthRouter.get('/api/health', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    ok: true,
    mode: isCloudDb() ? 'turso-cloud' : 'local-sqlite',
    vn_time: getVnDateTime(),
    uptime_s: Math.round(process.uptime()),
  });
});

// Deep Readiness Probe: verifies live DB connectivity (SELECT 1) & memory headroom
publicAuthRouter.get('/api/health/ready', async (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const t0 = Date.now();
  const mem = process.memoryUsage();
  const rssMb = Number((mem.rss / 1024 / 1024).toFixed(1));
  const heapMb = Number((mem.heapUsed / 1024 / 1024).toFixed(1));
  try {
    const row = await dbGet('SELECT 1 as ok');
    const dbOk = Number(row?.ok) === 1;
    const dbMs = Date.now() - t0;
    const status = dbOk ? 200 : 503;
    res.status(status).json({
      ok: dbOk,
      db_ok: dbOk,
      db_ms: dbMs,
      mode: isCloudDb() ? 'turso-cloud' : 'local-sqlite',
      rss_mb: rssMb,
      heap_used_mb: heapMb,
      vn_time: getVnDateTime(),
      uptime_s: Math.round(process.uptime()),
    });
  } catch (err) {
    res.status(503).json({
      ok: false,
      db_ok: false,
      db_ms: Date.now() - t0,
      error: String(err?.message || 'Database unreachable'),
      mode: isCloudDb() ? 'turso-cloud' : 'local-sqlite',
      rss_mb: rssMb,
      heap_used_mb: heapMb,
      vn_time: getVnDateTime(),
    });
  }
});

// Shield 3: Login Brute-Force Rate Limiter (10 failed attempts / 15 min per IP+email; 25 / 15 min per IP)
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_PER_KEY = 10;
const LOGIN_MAX_PER_IP = 25;
const loginFailures = new Map();

function pruneLoginFailures(now) {
  if (loginFailures.size < 200) return;
  for (const [k, v] of loginFailures.entries()) {
    if (now - v.firstAt > LOGIN_WINDOW_MS) loginFailures.delete(k);
  }
}

function getClientIp(req) {
  const xff = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return xff || req.ip || req.socket?.remoteAddress || 'unknown';
}

function checkLoginLimit(key, maxCount, now) {
  const rec = loginFailures.get(key);
  if (!rec) return { blocked: false, retryAfterSec: 0 };
  if (now - rec.firstAt > LOGIN_WINDOW_MS) {
    loginFailures.delete(key);
    return { blocked: false, retryAfterSec: 0 };
  }
  if (rec.count >= maxCount) {
    return { blocked: true, retryAfterSec: Math.max(1, Math.ceil((LOGIN_WINDOW_MS - (now - rec.firstAt)) / 1000)) };
  }
  return { blocked: false, retryAfterSec: 0 };
}

function recordLoginFailure(key, now) {
  const rec = loginFailures.get(key);
  if (!rec || now - rec.firstAt > LOGIN_WINDOW_MS) {
    loginFailures.set(key, { count: 1, firstAt: now });
  } else {
    rec.count += 1;
  }
}

publicAuthRouter.post('/api/auth/login', wrap(async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  if (!email || !password) return res.status(400).json({ error: 'Vui lòng nhập Email và Mật khẩu.' });

  const now = Date.now();
  pruneLoginFailures(now);
  const ip = getClientIp(req);
  const pairKey = `${ip}|${email}`;
  const ipKey = `ip|${ip}`;

  const pairLim = checkLoginLimit(pairKey, LOGIN_MAX_PER_KEY, now);
  const ipLim = checkLoginLimit(ipKey, LOGIN_MAX_PER_IP, now);
  if (pairLim.blocked || ipLim.blocked) {
    const retrySec = Math.max(pairLim.retryAfterSec, ipLim.retryAfterSec);
    const mins = Math.max(1, Math.ceil(retrySec / 60));
    res.setHeader('Retry-After', String(retrySec));
    console.warn(`[Security] Blocked brute-force login attempt: ip=${ip} email=${email}`);
    return res.status(429).json({
      error: `Quá nhiều lần đăng nhập sai. Vui lòng thử lại sau ${mins} phút.`,
    });
  }

  const user = await dbGet('SELECT * FROM users WHERE LOWER(email) = ?', [email]);
  if (!user || !user.active || !(await verifyPasswordAsync(password, user.password_hash))) {
    recordLoginFailure(pairKey, now);
    recordLoginFailure(ipKey, now);
    return res.status(401).json({ error: 'Email hoặc mật khẩu không đúng (hoặc tài khoản đã bị khóa).' });
  }

  loginFailures.delete(pairKey);
  const token = signToken(user);
  res.json({
    token,
    user: buildAuthUserPayload(user),
  });
}));

// Authenticated auth/user endpoints
usersRouter.get('/api/auth/me', (req, res) => {
  res.json({ user: req.user, mode: isCloudDb() ? 'turso-cloud' : 'local-sqlite' });
});

usersRouter.post('/api/auth/change-password', wrap(async (req, res) => {
  const currentPwd = String(req.body.current_password || '');
  const newPwd = String(req.body.new_password || '').trim();
  if (!currentPwd || newPwd.length < 6) {
    return res.status(400).json({ error: 'Vui lòng nhập mật khẩu hiện tại và mật khẩu mới tối thiểu 6 ký tự.' });
  }
  const user = await dbGet('SELECT * FROM users WHERE id = ?', [req.user.id]);
  if (!user || !(await verifyPasswordAsync(currentPwd, user.password_hash))) {
    return res.status(400).json({ error: 'Mật khẩu hiện tại không chính xác.' });
  }
  const newHash = await hashPasswordAsync(newPwd);
  await dbRun('UPDATE users SET password_hash = ? WHERE id = ?', [newHash, req.user.id]);
  invalidateAuthCache(req.user.id);
  const freshToken = signToken({ ...user, password_hash: newHash });
  res.json({ ok: true, token: freshToken });
}));

function serializePermissionsOverride(role, rawOverrideOrFull) {
  if (rawOverrideOrFull === undefined) return undefined;
  const parsed = parsePermissionsOverride(rawOverrideOrFull);
  // Check if client passed a full matrix or a sparse override:
  // If any key has values differing from role defaults, computeOverrideDelta handles both sparse and full cleanly!
  // Wait: if someone sends a sparse override { merchandise: { view: true } }, computeOverrideDelta iterates only MODULES present in parsed, preserving sparse deltas!
  const delta = computeOverrideDelta(role, parsed);
  return Object.keys(delta).length > 0 ? JSON.stringify(delta) : '';
}

usersRouter.get('/api/users', requirePerm('system', 'update'), wrap(async (_req, res) => {
  const users = await dbAll(
    'SELECT id, email, full_name, role, department, permissions_json, active, created_at FROM users ORDER BY id ASC'
  );
  res.json(users.map(u => {
    const permissions_override = parsePermissionsOverride(u.permissions_json);
    return {
      ...u,
      permissions_json: u.permissions_json || '',
      permissions_override,
      permissions: resolveUserPermissions(u),
    };
  }));
}));

usersRouter.get('/api/users/mailer-status', requirePerm('system', 'update'), (_req, res) => {
  res.json({ configured: isMailerConfigured() });
});

// Asynchronous background email dispatcher (with 1 automatic retry) so SMTP latency never blocks user creation/reset
function dispatchInviteEmailAsync(payload) {
  if (!isMailerConfigured()) return { sent: false, queued: false, configured: false };
  setImmediate(async () => {
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        await sendInviteEmail(payload);
        return;
      } catch (err) {
        console.warn(`[Mailer Async] Invite email to ${payload.to} failed (attempt ${attempt}/2): ${err?.message || err}`);
        if (attempt < 2) await new Promise(r => setTimeout(r, 3000));
      }
    }
  });
  return { sent: true, queued: true, configured: true };
}

usersRouter.post('/api/users', requirePerm('system', 'update'), wrap(async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const fullName = String(req.body.full_name || '').trim();
  const role = normalizeRawRoleInput(req.body.role);
  const password = String(req.body.password || 'benom2026');
  const department = String(req.body.department || 'benom').trim();
  const permInput = req.body.permissions_override !== undefined
    ? req.body.permissions_override
    : req.body.permissions_json;
  const permissionsJson = permInput !== undefined ? serializePermissionsOverride(role, permInput) : '';
  if (!email || !fullName) return res.status(400).json({ error: 'Vui lòng nhập Email và Họ tên.' });

  const dup = await dbGet('SELECT id FROM users WHERE LOWER(email) = ?', [email]);
  if (dup) return res.status(409).json({ error: `Email ${email} đã tồn tại trong hệ thống.` });

  const pwdHash = await hashPasswordAsync(password);
  const r = await dbRun(
    `INSERT INTO users (email, full_name, password_hash, role, department, permissions_json, active) VALUES (?,?,?,?,?,?,1)`,
    [email, fullName, pwdHash, role, department, permissionsJson]
  );
  const ovStats = countPermissionOverrides(role, permissionsJson);
  const ovNote = ovStats.total > 0 ? ` [+${ovStats.added}/-${ovStats.removed} quyền tùy chỉnh]` : '';
  await logAudit(req, 'CREATE_USER', 'USER', email, `Tạo tài khoản ${email} (${role} - ${department})${ovNote}`);

  const origin = process.env.APP_URL || `${req.headers['x-forwarded-proto'] || req.protocol}://${req.get('host')}`;
  let emailResult = { sent: false, queued: false, configured: isMailerConfigured() };
  if (req.body.send_email !== false && isMailerConfigured()) {
    emailResult = dispatchInviteEmailAsync({
      to: email,
      fullName,
      password,
      role,
      appUrl: origin,
      invitedBy: req.user.full_name,
      isReset: false,
    });
  }

  res.json({ id: r.lastInsertRowid, ok: true, email_result: emailResult });
}));

usersRouter.put('/api/users/:id', requirePerm('system', 'update'), wrap(async (req, res) => {
  const { id } = req.params;
  const b = req.body || {};
  const existing = await dbGet('SELECT * FROM users WHERE id = ?', [id]);
  if (!existing) return res.status(404).json({ error: 'Không tìm thấy tài khoản.' });

  const role = b.role !== undefined ? normalizeRawRoleInput(b.role) : existing.role;
  const nextFullName = b.full_name !== undefined ? String(b.full_name).trim() : existing.full_name;
  const nextDept = b.department !== undefined ? String(b.department || 'benom').trim() : (existing.department || 'benom');
  const nextActive = b.active !== undefined ? (b.active ? 1 : 0) : existing.active;

  let nextPermJson = existing.permissions_json || '';
  const permInput = b.permissions_override !== undefined ? b.permissions_override : b.permissions_json;
  if (permInput !== undefined) {
    nextPermJson = serializePermissionsOverride(role, permInput);
  } else if (b.role !== undefined && b.role !== existing.role) {
    // Re-normalize any prior overrides against the new role defaults
    nextPermJson = serializePermissionsOverride(role, existing.permissions_json || '{}');
  }

  let emailResult = null;
  if (b.new_password && String(b.new_password).trim().length >= 4) {
    const newPwd = String(b.new_password).trim();
    const newPwdHash = await hashPasswordAsync(newPwd);
    await dbRun(
      `UPDATE users SET full_name=?, role=?, department=?, permissions_json=?, active=?, password_hash=? WHERE id=?`,
      [nextFullName, role, nextDept, nextPermJson, nextActive, newPwdHash, id]
    );
    if (isMailerConfigured()) {
      const origin = process.env.APP_URL || `${req.headers['x-forwarded-proto'] || req.protocol}://${req.get('host')}`;
      emailResult = dispatchInviteEmailAsync({
        to: existing.email,
        fullName: nextFullName,
        password: newPwd,
        role,
        appUrl: origin,
        invitedBy: req.user.full_name,
        isReset: true,
      });
    }
  } else {
    await dbRun(
      `UPDATE users SET full_name=?, role=?, department=?, permissions_json=?, active=? WHERE id=?`,
      [nextFullName, role, nextDept, nextPermJson, nextActive, id]
    );
  }

  invalidateAuthCache(id);
  const ovStats = countPermissionOverrides(role, nextPermJson);
  const ovNote = ovStats.total > 0 ? `, quyền tùy chỉnh (+${ovStats.added}/-${ovStats.removed})` : '';
  await logAudit(
    req,
    'UPDATE_USER',
    'USER',
    existing.email || id,
    `Cập nhật user #${id} (${nextFullName}): role=${role}, active=${nextActive}${ovNote}${b.new_password ? ', reset mật khẩu' : ''}`,
    { role: existing.role, active: existing.active, permissions_json: existing.permissions_json || '' },
    { role, active: nextActive, permissions_json: nextPermJson }
  );
  res.json({ ok: true, email_result: emailResult });
}));

function generateServerTempPassword() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const bytes = crypto.randomBytes(8);
  let out = 'Bn';
  for (let i = 0; i < bytes.length; i++) out += chars[bytes[i] % chars.length];
  return out;
}

usersRouter.post('/api/users/:id/resend-password', requirePerm('system', 'update'), wrap(async (req, res) => {
  const { id } = req.params;
  const existing = await dbGet('SELECT * FROM users WHERE id = ?', [id]);
  if (!existing) return res.status(404).json({ error: 'Không tìm thấy tài khoản.' });

  const customPwd = String(req.body?.new_password || '').trim();
  const tempPassword = customPwd.length >= 4 ? customPwd : generateServerTempPassword();
  await dbRun('UPDATE users SET password_hash = ? WHERE id = ?', [hashPassword(tempPassword), id]);
  invalidateAuthCache(id);

  const origin = process.env.APP_URL || `${req.headers['x-forwarded-proto'] || req.protocol}://${req.get('host')}`;
  let emailResult = { sent: false, configured: isMailerConfigured() };
  if (isMailerConfigured()) {
    try {
      emailResult = await sendInviteEmail({
        to: existing.email,
        fullName: existing.full_name,
        password: tempPassword,
        role: existing.role,
        appUrl: origin,
        invitedBy: req.user.full_name,
        isReset: true,
      });
    } catch (err) {
      emailResult = { sent: false, configured: true, error: err.message };
    }
  }

  await logAudit(
    req,
    'RESEND_PASSWORD',
    'USER',
    existing.email || id,
    `Cấp & gửi lại mật khẩu mới cho ${existing.email} (${existing.full_name}) — email=${emailResult.sent ? 'SENT' : 'MANUAL'}`
  );

  res.json({
    ok: true,
    email: existing.email,
    full_name: existing.full_name,
    role: existing.role,
    password: tempPassword,
    email_result: emailResult,
  });
}));

usersRouter.delete('/api/users/:id', requirePerm('system', 'update'), wrap(async (req, res) => {
  const targetId = Number(req.params.id);
  if (targetId === Number(req.user.id)) {
    return res.status(400).json({ error: 'Không thể tự xóa tài khoản Admin đang đăng nhập!' });
  }
  const targetUser = await dbGet('SELECT email, full_name, role FROM users WHERE id = ?', [targetId]);
  await dbRun('DELETE FROM users WHERE id = ?', [targetId]);
  invalidateAuthCache(targetId);
  await logAudit(req, 'DELETE_USER', 'USER', targetUser?.email || targetId, `Xóa tài khoản ${targetUser?.email || targetId}`, targetUser, null);
  res.json({ ok: true });
}));
