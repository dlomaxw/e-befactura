// HTTP server: REST API + static FR/NL web UI. Zero external dependencies (Node.js >= 22.5).
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { openDb } = require('./db');
const { createService } = require('./service');
const { createWebhooks } = require('./webhooks');
const { createApi } = require('./api');
const { createAuth } = require('./auth');
const { createAdmin } = require('./admin');
const { housekeeping } = require('./ratelimit');

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.webp': 'image/webp' };

function loadAdminToken(dataDir) {
  if (process.env.ADMIN_TOKEN) return process.env.ADMIN_TOKEN;
  const f = path.join(dataDir, 'admin-token.txt');
  if (fs.existsSync(f)) return fs.readFileSync(f, 'utf8').trim();
  const t = 'adm_' + crypto.randomBytes(24).toString('base64url');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(f, t + '\n', { mode: 0o600 });
  console.log(`\n  New admin token generated and saved in ${f}\n  Use it to log in to the web UI.\n`);
  return t;
}

const argData = process.argv.find((a) => a.startsWith('--data='))?.slice(7);

// allowPrivateOutbound: let connectors/webhooks reach localhost or private networks (local testing only).
function createServer({ dataDir = path.resolve(argData || process.env.DATA_DIR || 'data'), dbFile, adminToken, allowSignup = process.env.ALLOW_SIGNUP !== '0', allowPrivateOutbound = process.env.ALLOW_PRIVATE_OUTBOUND === '1' } = {}) {
  const db = openDb(dbFile || path.join(dataDir, 'invoices.db'));
  const webhooks = createWebhooks(db, { allowPrivate: allowPrivateOutbound });
  const svc = createService(db, { dataDir, webhooks, allowPrivateOutbound });
  const auth = createAuth(db, svc);
  const admin = createAdmin(db, svc);
  const api = createApi(svc, { adminToken: adminToken ?? loadAdminToken(dataDir), auth, admin, allowSignup });
  const pub = path.resolve(__dirname, '..', 'public');
  const SITE_PAGES = ['fonctionnalites', 'tarifs', 'peppol-2026', 'contact'];

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    if (url.pathname.startsWith('/api/')) {
      if (process.env.CORS_ORIGIN) {
        res.setHeader('Access-Control-Allow-Origin', process.env.CORS_ORIGIN);
        res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Company-Id, Accept-Language');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
        if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
      }
      return api.handle(req, res, url);
    }
    // static files
    // Public website at /, the application at /app (hash routing inside).
    let rel = decodeURIComponent(url.pathname).replace(/\/+$/, '') || '/';
    if (rel === '/app') rel = '/app.html';
    else if (rel === '/') rel = '/site/index.html';
    else if (!path.extname(rel)) rel = SITE_PAGES.includes(rel.slice(1)) ? `/site/${rel.slice(1)}.html` : '/site/404.html';
    const file = path.resolve(pub, '.' + rel);
    if (!file.startsWith(pub + path.sep) || !fs.existsSync(file)) { res.writeHead(404); return res.end('Not found'); }
    res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'self'");
    res.writeHead(rel === '/site/404.html' ? 404 : 200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  webhooks.start();
  const hk = setInterval(() => housekeeping(db).catch(() => {}), 3600e3); hk.unref();
  server.on('close', () => { webhooks.stop(); clearInterval(hk); db.close(); });
  return { server, svc, db, auth, admin };
}

if (require.main === module) {
  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || '127.0.0.1';
  const { server } = createServer();
  server.listen(port, host, () => console.log(`Peppol invoices running on http://${host === '0.0.0.0' ? 'localhost' : host}:${port}`));
}

module.exports = { createServer };
