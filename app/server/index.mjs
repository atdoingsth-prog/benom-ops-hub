import express from 'express';
import cors from 'cors';
import path from 'node:path';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const gzipAsync = promisify(zlib.gzip);
import { initDb, dbGet, isCloudDb } from './db.mjs';
import { requireAuth, setAuthUserLoader } from './auth.mjs';
import { clearServerCache } from './lib/cache.mjs';
import { publicAuthRouter, usersRouter } from './routes/authUsers.mjs';
import { dashboardRouter } from './routes/dashboard.mjs';
import { masterRouter } from './routes/master.mjs';
import { dispatchRouter } from './routes/dispatch.mjs';
import { allowanceRouter } from './routes/allowance.mjs';
import { warehouseRouter } from './routes/warehouse.mjs';
import { delivery3plRouter } from './routes/delivery3pl.mjs';
import { merchandiseRouter } from './routes/merchandise.mjs';
import { warrantyQcRouter } from './routes/warrantyQc.mjs';
import { salesRouter } from './routes/sales.mjs';
import { membershipRouter } from './routes/membership.mjs';
import { opexRouter } from './routes/opex.mjs';
import { adminSystemRouter } from './routes/adminSystem.mjs';

setAuthUserLoader(id =>
  dbGet(
    'SELECT id, email, full_name, role, department, permissions_json, active, password_hash FROM users WHERE id = ?',
    [id]
  )
);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.resolve(__dirname, '../dist');
const GUIDE_MEDIA_DIR = path.resolve(__dirname, '../../03_data/product_guides_webp');
const PORT = process.env.PORT || 3005;

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

// Shield 1: Security headers + block search engine indexing (internal brand hub)
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  if (req.secure || req.headers['x-forwarded-proto'] === 'https') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
});

app.get('/robots.txt', (_req, res) => {
  res.type('text/plain').send('User-agent: *\nDisallow: /\n');
});

// Shield 2: Strict CORS origin allowlist (benom domains, Render, localhost, or ALLOWED_ORIGINS env)
const EXTRA_ALLOWED_ORIGINS = new Set(
  String(process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map(s => s.trim().toLowerCase())
    .filter(Boolean)
);
const ALLOWED_ORIGIN_RE = /^https?:\/\/(localhost(:\d+)?|127\.0\.0\.1(:\d+)?|[a-z0-9-]+\.onrender\.com|([a-z0-9-]+\.)?benom\.(vn|com\.vn))$/i;

app.use(cors({
  origin(origin, cb) {
    if (!origin) return cb(null, true); // Same-origin / server-to-server / health probes
    if (ALLOWED_ORIGIN_RE.test(origin) || EXTRA_ALLOWED_ORIGINS.has(origin.toLowerCase())) {
      return cb(null, true);
    }
    return cb(null, false);
  },
  exposedHeaders: ['X-Total-Count', 'Content-Disposition'],
}));
app.use(express.json({ limit: '15mb' }));
if (fs.existsSync(GUIDE_MEDIA_DIR)) {
  app.use('/guide-media', express.static(GUIDE_MEDIA_DIR, { maxAge: '7d', immutable: true }));
}

// Zero-dependency async Gzip compression for JSON API payloads >= 1 KB
app.use((req, res, next) => {
  const acceptsGzip = /\bgzip\b/i.test(req.headers['accept-encoding'] || '');
  if (!acceptsGzip) return next();
  res.json = (body) => {
    const raw = Buffer.from(JSON.stringify(body), 'utf8');
    if (raw.length < 1024) {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      return res.send(raw);
    }
    zlib.gzip(raw, { level: 4 }, (err, gz) => {
      if (err) {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        return res.send(raw);
      }
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Vary', 'Accept-Encoding');
      res.setHeader('Content-Length', String(gz.length));
      return res.end(gz);
    });
    return res;
  };
  next();
});

// Auto-clear short-TTL read cache on successful write mutations
// Preserve heavy 15-min raw POS/ERP/Portfolio caches unless the mutation touches POS, ERP, Master, or Admin DB
const RAW_INVALIDATING_PATH_RE = /^\/(sales\/import|erp\/|delivery-tracking\/upload-pos|master\/|admin\/|warehouse\/aging-stock\/import|warehouse\/purchase-receipts\/import|merchandise\/suppliers|merchandise\/npd\/\d+\/convert-sku)/i;
app.use('/api', (req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.on('finish', () => {
      if (res.statusCode < 400) {
        const fullWipe = RAW_INVALIDATING_PATH_RE.test(req.path || '');
        clearServerCache(fullWipe ? undefined : { keepRawAnalytics: true });
      }
    });
  }
  next();
});

// Public Health & Login routes
app.use(publicAuthRouter);

// Require JWT/HMAC authentication for all remaining /api/* routes
app.use('/api', requireAuth);

// Mount Domain Routers
app.use(usersRouter);
app.use(dashboardRouter);
app.use(masterRouter);
app.use(dispatchRouter);
app.use(allowanceRouter);
app.use(warehouseRouter);
app.use(delivery3plRouter);
app.use(merchandiseRouter);
app.use(warrantyQcRouter);
app.use(salesRouter);
app.use(membershipRouter);
app.use(opexRouter);
app.use(adminSystemRouter);

// Explicit 404 for unknown /api/* routes (prevents hanging HTTP sockets in production)
app.all('/api/*', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found' });
});

// Global API error handler
app.use((err, _req, res, _next) => {
  console.error('[API Error]', err);
  res.status(err.statusCode || 500).json({ error: err.message || 'Lỗi hệ thống nội bộ' });
});

// Serve built frontend in production with in-memory gzip & immutable long-term asset caching
if (fs.existsSync(DIST_DIR)) {
  const gzStaticCache = new Map();
  const MIME_BY_EXT = {
    '.js': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.html': 'text/html; charset=utf-8',
    '.svg': 'image/svg+xml',
  };
  const sendGzippedFile = async (req, res, filePath, isImmutable) => {
    const ext = path.extname(filePath).toLowerCase();
    const mime = MIME_BY_EXT[ext];
    if (!mime || !/\bgzip\b/i.test(req.headers['accept-encoding'] || '')) return false;
    try {
      const stat = await fs.promises.stat(filePath);
      const cacheKey = `${filePath}:${stat.mtimeMs}`;
      let gz = gzStaticCache.get(cacheKey);
      if (!gz) {
        const raw = await fs.promises.readFile(filePath);
        gz = await gzipAsync(raw, { level: 6 });
        gzStaticCache.set(cacheKey, gz);
      }
      res.setHeader('Content-Type', mime);
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Vary', 'Accept-Encoding');
      res.setHeader('Cache-Control', isImmutable ? 'public, max-age=31536000, immutable' : 'no-cache');
      res.setHeader('Content-Length', String(gz.length));
      res.end(gz);
      return true;
    } catch {
      return false;
    }
  };

  app.get('/assets/*', async (req, res, next) => {
    const rel = path.normalize(req.path).replace(/^([/\\])+/, '');
    const full = path.join(DIST_DIR, rel);
    if (full.startsWith(DIST_DIR) && (await sendGzippedFile(req, res, full, true))) return;
    next();
  });

  app.use('/assets', express.static(path.join(DIST_DIR, 'assets'), { maxAge: '1y', immutable: true }));
  app.use(express.static(DIST_DIR, { index: false, maxAge: '1h' }));
  app.get('*', async (req, res) => {
    if (req.path.startsWith('/api')) {
      return res.status(404).json({ error: 'API endpoint not found' });
    }
    const indexPath = path.join(DIST_DIR, 'index.html');
    if (await sendGzippedFile(req, res, indexPath, false)) return;
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(indexPath);
  });
}

// Process-level resilience: never silently drop unhandled rejections
process.on('unhandledRejection', (reason) => {
  console.error('[Process] Unhandled Promise Rejection:', reason);
});
process.on('uncaughtException', (err) => {
  console.error('[Process] Uncaught Exception:', err);
});

initDb().then(() => {
  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`\n  benom Operations Hub (${isCloudDb() ? 'Turso Cloud' : 'Local SQLite'}) running at http://localhost:${PORT}\n`);
  });

  // TCP / HTTP Keep-Alive & Timeout tuning for Render / Cloudflare Reverse Proxy (prevents 502 race & Slowloris)
  server.keepAliveTimeout = 65000; // > 60s reverse-proxy idle timeout
  server.headersTimeout = 66000;   // must exceed keepAliveTimeout
  server.requestTimeout = 45000;   // allows large CSV/Backup while capping stuck connections

  // Graceful shutdown on Render deploy / container restart (close idle keep-alives immediately, drain active writes)
  const shutdown = (sig) => {
    console.log(`[Process] Received ${sig}, draining active connections...`);
    server.close(() => {
      console.log('[Process] HTTP server closed cleanly.');
      process.exit(0);
    });
    if (typeof server.closeIdleConnections === 'function') {
      server.closeIdleConnections();
    }
    setTimeout(() => {
      console.warn('[Process] Forced exit after 8s drain timeout.');
      process.exit(1);
    }, 8000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}).catch(err => {
  console.error('Failed to initialize database:', err);
  process.exit(1);
});
