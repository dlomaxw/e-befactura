// Cloudflare Workers entry: same API and business logic as the Node.js server, data in D1.
//   /api/*  → this Worker (REST API)
//   others  → static assets (website at /, application at /app), see wrangler.jsonc
//   cron    → webhook retries
'use strict';
const { wrapD1 } = require('./db');
const { createService } = require('./service');
const { createWebhooks } = require('./webhooks');
const { createApi } = require('./api');
const { createAuth } = require('./auth');
const { createAdmin } = require('./admin');
const { housekeeping } = require('./ratelimit');

let app = null; // reused across requests in the same isolate (keeps login throttling in memory)
function getApp(env) {
  if (app && app.d1 === env.DB) return app;
  const db = wrapD1(env.DB);
  let pending = [];
  const webhooks = createWebhooks(db, { kick: (fn) => pending.push(fn()) });
  const svc = createService(db, { dataDir: null, webhooks, allowPrivateOutbound: false });
  const auth = createAuth(db, svc);
  const admin = createAdmin(db, svc);
  const api = createApi(svc, { adminToken: env.ADMIN_TOKEN || null, auth, admin, allowSignup: env.ALLOW_SIGNUP !== '0' });
  app = { d1: env.DB, db, api, webhooks, takePending: () => { const p = pending; pending = []; return p; } };
  return app;
}

const SECURITY = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
};

function cors(env, request) {
  const allowed = String(env.CORS_ORIGIN || '').split(',').map((s) => s.trim()).filter(Boolean);
  const origin = request.headers.get('Origin');
  if (!origin || !allowed.includes(origin)) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Company-Id, Accept-Language',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    Vary: 'Origin',
  };
}

module.exports = {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    const extra = { ...SECURITY, ...cors(env, request) };
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: extra });
    if (Number(request.headers.get('Content-Length') || 0) > 25 * 1024 * 1024) return new Response('{"error":{"code":"too_large"}}', { status: 413, headers: extra });
    const a = getApp(env);
    const headers = Object.fromEntries([...request.headers].map(([k, v]) => [k.toLowerCase(), v]));
    const out = await a.api.dispatch({
      method: request.method,
      headers,
      // "edge|client": edge = address Cloudflare saw (cannot be forged); client = forwarded address (Vercel proxy, can be forged).
      // Limits apply to both: per client, and a wider cap per edge address so a forged header cannot bypass them.
      ip: `${request.headers.get('CF-Connecting-IP') || ''}|${(request.headers.get('X-Forwarded-For') || '').split(',')[0].trim().slice(0, 64)}`,
      readBody: () => request.text(),
    }, url);
    for (const p of a.takePending()) ctx.waitUntil(p);
    return new Response(out.body, { status: out.status, headers: { ...out.headers, ...extra } });
  },

  async scheduled(event, env, ctx) {
    const a = getApp(env);
    ctx.waitUntil(a.webhooks.processQueue());
    if (new Date(event.scheduledTime).getUTCMinutes() < 5) ctx.waitUntil(housekeeping(a.db)); // once an hour
  },
};
