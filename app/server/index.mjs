import express from 'express';
import cors from 'cors';
import path from 'node:path';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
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
app.use(cors({ exposedHeaders: ['X-Total-Count', 'Content-Disposition'] }));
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
    zlib.gzip(raw, { level: 6 }, (err, gz) => {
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
app.use('/api', (req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.on('finish', () => {
      if (res.statusCode < 400) clearServerCache();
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
app.use(opexRouter);
app.use(adminSystemRouter);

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
  const sendGzippedFile = (req, res, filePath, isImmutable) => {
    const ext = path.extname(filePath).toLowerCase();
    const mime = MIME_BY_EXT[ext];
    if (!mime || !/\bgzip\b/i.test(req.headers['accept-encoding'] || '')) return false;
    try {
      const stat = fs.statSync(filePath);
      const cacheKey = `${filePath}:${stat.mtimeMs}`;
      let gz = gzStaticCache.get(cacheKey);
      if (!gz) {
        gz = zlib.gzipSync(fs.readFileSync(filePath), { level: 9 });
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

  app.get('/assets/*', (req, res, next) => {
    const rel = path.normalize(req.path).replace(/^([/\\])+/, '');
    const full = path.join(DIST_DIR, rel);
    if (full.startsWith(DIST_DIR) && fs.existsSync(full) && sendGzippedFile(req, res, full, true)) return;
    next();
  });

  app.use('/assets', express.static(path.join(DIST_DIR, 'assets'), { maxAge: '1y', immutable: true }));
  app.use(express.static(DIST_DIR, { index: false, maxAge: '1h' }));
  app.get('*', (req, res) => {
    if (!req.path.startsWith('/api')) {
      const indexPath = path.join(DIST_DIR, 'index.html');
      if (sendGzippedFile(req, res, indexPath, false)) return;
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(indexPath);
    }
  });
}

initDb().then(() => {
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`\n  benom Operations Hub (${isCloudDb() ? 'Turso Cloud' : 'Local SQLite'}) running at http://localhost:${PORT}\n`);
  });
}).catch(err => {
  console.error('Failed to initialize database:', err);
  process.exit(1);
});
