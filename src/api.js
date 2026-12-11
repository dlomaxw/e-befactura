// REST API /api/v1 — JSON. Auth: "Authorization: Bearer <token>".
//   - admin token  : full access; pick the company with header "X-Company-Id"
//   - company API key (pk_...) : access to that company only
'use strict';
const crypto = require('node:crypto');
const B = require('./belgium');
const { EVENTS } = require('./webhooks');
const { AppError } = require('./service');
const { PROVIDERS } = require('./peppol');
const { verifyBillitSignature } = require('./billit');
const { resolveSecret } = require('./safe-url');

// Downloads served from our origin: only harmless types, always as a file (no HTML/SVG executing on the site).
const SAFE_DOWNLOAD = ['application/pdf', 'image/png', 'image/jpeg', 'text/csv', 'application/xml', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.oasis.opendocument.spreadsheet'];

const MAX_BODY = 25 * 1024 * 1024;

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(new AppError(413, 'too_large', 'Body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function reply(status, body, headers = {}) {
  if (body instanceof Uint8Array || typeof body === 'string') return { status, headers: { 'Cache-Control': 'no-store', ...headers }, body };
  return { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers }, body: JSON.stringify(body) };
}

const safeEq = (a, b) => {
  const x = Buffer.from(String(a)); const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

function createApi(svc, { adminToken, auth, admin, allowSignup = true }) {
  const routes = [];
  const r = (method, pattern, opts, handler) => {
    if (typeof opts === 'function') { handler = opts; opts = {}; }
    const keys = [];
    const re = new RegExp('^/api/v1' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '/?$');
    routes.push({ method, re, keys, opts, handler });
  };

  // ---------- public ----------
  r('GET', '/meta', { public: true }, () => ({
    vat_rates: B.BE_VAT_RATES,
    vat_categories: B.VAT_CATEGORIES,
    exemption_reasons: Object.fromEntries(Object.entries(B.EXEMPTION_REASONS).map(([k, v]) => [k, { category: v.category, code: v.code, text: v.text }])),
    unit_codes: B.UNIT_CODES,
    countries: B.COUNTRIES,
    peppol_schemes: B.PEPPOL_SCHEMES,
    webhook_events: EVENTS,
    providers: Object.fromEntries(Object.entries(PROVIDERS).map(([k, v]) => [k, { name: v.name, adapter: v.adapter, api: v.api || null, docs: v.docs || null, preset: v.preset || null, confirm: v.confirm || [] }])),
    signup_enabled: allowSignup,
  }));

  // ---------- accounts ----------
  r('POST', '/auth/signup', { public: true }, ({ body, req }) => {
    if (!allowSignup) throw new AppError(403, 'signup_disabled', { fr: 'Inscription désactivée : contactez l’administrateur.', nl: 'Registratie uitgeschakeld: contacteer de beheerder.', en: 'Sign-up disabled: contact the administrator.' });
    return auth.signup(body, req.ip);
  });
  r('POST', '/auth/login', { public: true }, ({ body, req }) => auth.login(body, req.ip));
  r('POST', '/auth/logout', async ({ req }) => { await auth.logout(bearer(req)); return { ok: true }; });
  r('GET', '/auth/me', { user: true }, ({ auth: a }) => auth.me(a.userId));
  r('PUT', '/auth/me', { user: true }, ({ auth: a, body }) => auth.updateProfile(a.userId, body));
  r('POST', '/auth/password', { user: true }, ({ auth: a, body }) => auth.changePassword(a.userId, body));
  r('GET', '/openapi.json', { public: true }, () => openapi());
  r('POST', '/tools/check-identifier', { public: true }, ({ body }) => ({
    enterprise_number: body.enterprise_number ? { valid: B.isValidEnterpriseNumber(body.enterprise_number), formatted: B.formatEnterpriseNumber(body.enterprise_number), vat: B.toBelgianVat(body.enterprise_number) } : undefined,
    vat_number: body.vat_number ? { valid: B.isValidVat(body.vat_number), normalized: B.normalizeVat(body.vat_number) } : undefined,
    iban: body.iban ? { valid: B.isValidIban(body.iban), formatted: B.formatIban(body.iban) } : undefined,
    structured_communication: body.structured_communication ? { valid: B.isValidStructuredCommunication(body.structured_communication) } : undefined,
  }));

  // Access point push (inbound): authenticated by the company's inbound secret.
  r('POST', '/inbound/push/:companyId', { public: true, raw: true }, async ({ params, raw, req, url }) => {
    const company = await svc.companies.raw(Number(params.companyId));
    const given = req.headers['x-inbound-secret'] || '';
    if (!company || !company.inbound_secret || !safeEq(given, company.inbound_secret)) throw new AppError(401, 'unauthorized', 'Invalid inbound secret');
    const d = await svc.documents.importInbound(company.id, raw, { source: 'ap:push' });
    return { id: d.id, duplicate: !!d.duplicate, status: d.status };
  });

  // Billit webhook (per company): verified with the webhook secret Billit returned (ap_config.webhook_secret).
  r('POST', '/inbound/billit/:companyId', { public: true, raw: true }, async ({ params, raw, req }) => {
    const company = await svc.companies.raw(Number(params.companyId));
    const cfg = company ? JSON.parse(company.ap_config || '{}') : {};
    const whSecret = resolveSecret(cfg.webhook_secret);
    if (!company || company.ap_adapter !== 'billit' || !verifyBillitSignature(raw, req.headers['billit-signature'], whSecret)) throw new AppError(401, 'unauthorized', 'Invalid Billit signature');
    let payload = {};
    try { payload = JSON.parse(raw || '{}'); } catch { /* ignore */ }
    return svc.documents.onProviderEvent(company.id, payload);
  });

  // ---------- requests from clients ----------
  r('POST', '/requests/contact', { public: true }, ({ body, req }) => admin.requests.contact(body, req.ip));
  r('POST', '/requests/password-reset', { public: true }, ({ body, req }) => admin.requests.passwordReset(body, req.ip));
  r('GET', '/company/requests', { company: true }, ({ cid }) => admin.requests.forCompany(cid));
  r('POST', '/company/requests', { company: true }, async ({ cid, body, auth: a }) => admin.requests.create({ ...body, company_id: cid, user_id: a.userId || null, email: a.userId ? (await auth.me(a.userId)).email : null }));

  // ---------- platform admin panel ----------
  const A = { admin: true };
  r('GET', '/admin/overview', A, () => admin.overview());
  r('GET', '/admin/tokens', A, () => admin.tokens.list());
  r('POST', '/admin/tokens', A, ({ body, actor }) => admin.tokens.create(body, actor));
  r('DELETE', '/admin/tokens/:id', A, async ({ params, actor }) => { await admin.tokens.revoke(Number(params.id), actor); return { ok: true }; });
  r('GET', '/admin/companies', A, () => admin.companies.list());
  r('GET', '/admin/companies/:id', A, ({ params }) => admin.companies.detail(Number(params.id)));
  r('PUT', '/admin/companies/:id', A, ({ params, body, actor }) => admin.companies.setDisabled(Number(params.id), !!body.disabled, actor));
  r('POST', '/admin/companies/:id/api-keys', A, ({ params, body, actor }) => admin.companies.createApiKey(Number(params.id), body.name, actor));
  r('DELETE', '/admin/companies/:id/api-keys/:keyId', A, async ({ params, actor }) => { await admin.companies.revokeApiKey(Number(params.id), Number(params.keyId), actor); return { ok: true }; });
  r('GET', '/admin/users', A, ({ url }) => admin.users.list({ q: url.searchParams.get('q') || '' }));
  r('POST', '/admin/users', A, ({ body, actor }) => admin.users.create(body, actor));
  r('PUT', '/admin/users/:id', A, ({ params, body, actor, auth: a }) => admin.users.update(Number(params.id), body, actor, a.userId));
  r('POST', '/admin/users/:id/reset-password', A, ({ params, actor }) => admin.users.resetPassword(Number(params.id), actor));
  r('POST', '/admin/users/:id/revoke-sessions', A, ({ params, actor }) => admin.users.revokeSessions(Number(params.id), actor));
  r('GET', '/admin/requests', A, ({ url }) => admin.requests.list({ status: url.searchParams.get('status') || '', type: url.searchParams.get('type') || '' }));
  r('PUT', '/admin/requests/:id', A, ({ params, body, actor }) => admin.requests.update(Number(params.id), body, actor));
  r('GET', '/admin/audit', A, ({ url }) => admin.auditList({ limit: url.searchParams.get('limit') }));

  // ---------- session ----------
  r('GET', '/session', async ({ auth: a }) => {
    const me = a.userId ? await auth.me(a.userId) : null;
    return {
      role: a.role, company_id: a.companyId || null, platform_admin: a.platformAdmin,
      user: me,
      companies: a.platformAdmin ? (await svc.companies.list()).map((c) => ({ id: c.id, name: c.name, role: 'admin' }))
        : me ? me.memberships.map((m) => ({ id: m.company_id, name: m.company_name, role: m.role }))
          : [{ id: a.companyId, name: (await svc.companies.raw(a.companyId))?.name, role: a.role }],
    };
  });

  // ---------- companies ----------
  r('GET', '/companies', { admin: true }, () => svc.companies.list());
  // Platform operator onboards a client: { company:{...}, owner:{email,name,language} } → owner gets a temporary password.
  r('POST', '/companies', { admin: true }, ({ body }) => (body.company ? auth.createClient(body) : svc.companies.create(body)));
  r('GET', '/company', { company: true }, async ({ cid }) => ({ ...(await svc.companies.get(cid)), inbound_push_url: `/api/v1/inbound/push/${cid}` }));
  r('POST', '/company/ap/test', { company: true, owner: true }, ({ cid }) => svc.documents.testConnection(cid));
  r('GET', '/company/inbound-secret', { company: true, owner: true }, async ({ cid }) => ({ secret: (await svc.companies.raw(cid)).inbound_secret }));
  r('PUT', '/company', { company: true, owner: true }, ({ cid, body, auth: a }) => svc.companies.update(cid, body, { allowEnvRefs: a.role === 'admin' }));
  r('GET', '/company/api-keys', { company: true, owner: true }, ({ cid }) => svc.apiKeys.list(cid));
  r('POST', '/company/api-keys', { company: true, owner: true }, ({ cid, body }) => svc.apiKeys.create(cid, body.name));
  r('DELETE', '/company/api-keys/:id', { company: true, owner: true }, async ({ cid, params }) => { await svc.apiKeys.revoke(cid, Number(params.id)); return { ok: true }; });

  // ---------- team (users of this client) ----------
  r('GET', '/company/members', { company: true }, ({ cid }) => auth.members(cid));
  r('POST', '/company/members', { company: true, owner: true }, ({ cid, body }) => auth.addMember(cid, body));
  r('PUT', '/company/members/:userId', { company: true, owner: true }, ({ cid, params, body }) => auth.setRole(cid, Number(params.userId), body.role));
  r('DELETE', '/company/members/:userId', { company: true, owner: true }, async ({ cid, params }) => { await auth.removeMember(cid, Number(params.userId)); return { ok: true }; });

  // ---------- customers ----------
  r('GET', '/customers', { company: true }, ({ cid, url }) => svc.customers.list(cid, { q: url.searchParams.get('q'), archived: url.searchParams.get('archived') === '1' }));
  r('POST', '/customers', { company: true }, ({ cid, body }) => svc.customers.create(cid, body));
  r('POST', '/customers/upsert', { company: true }, ({ cid, body }) => svc.customers.upsertInline(cid, body));
  r('GET', '/customers/:id', { company: true }, ({ cid, params }) => svc.customers.get(cid, Number(params.id)));
  r('PUT', '/customers/:id', { company: true }, ({ cid, params, body }) => svc.customers.update(cid, Number(params.id), body));
  r('DELETE', '/customers/:id', { company: true }, async ({ cid, params }) => { await svc.customers.archive(cid, Number(params.id)); return { ok: true }; });
  r('POST', '/customers/:id/peppol-check', { company: true }, ({ cid, params }) => svc.customers.peppolCheck(cid, Number(params.id)));

  // ---------- products ----------
  r('GET', '/products', { company: true }, ({ cid }) => svc.products.list(cid));
  r('POST', '/products', { company: true }, ({ cid, body }) => svc.products.create(cid, body));
  r('PUT', '/products/:id', { company: true }, ({ cid, params, body }) => svc.products.update(cid, Number(params.id), body));
  r('DELETE', '/products/:id', { company: true }, async ({ cid, params }) => { await svc.products.archive(cid, Number(params.id)); return { ok: true }; });

  // ---------- documents ----------
  const q = (url) => Object.fromEntries(['direction', 'status', 'type', 'q', 'payment_status', 'from', 'to', 'limit', 'offset'].map((k) => [k, url.searchParams.get(k) || undefined]));
  r('GET', '/stats', { company: true }, ({ cid }) => svc.documents.stats(cid));
  r('GET', '/documents', { company: true }, ({ cid, url }) => svc.documents.list(cid, q(url)));
  r('GET', '/documents/export.csv', { company: true }, async ({ cid, url }) => ({ __raw: await svc.documents.exportCsv(cid, q(url)), type: 'text/csv; charset=utf-8', filename: 'documents.csv' }));
  r('POST', '/documents', { company: true }, async ({ cid, body, actor }) => {
    let d = await svc.documents.createDraft(cid, body, actor);
    if (d.idempotent_replay) return d;
    if (body.issue || body.send) d = await svc.documents.issue(cid, d.id, actor);
    if (body.send) d = await svc.documents.send(cid, d.id, actor);
    return d;
  });
  r('GET', '/documents/:id', { company: true }, ({ cid, params }) => svc.documents.get(cid, Number(params.id)));
  r('PUT', '/documents/:id', { company: true }, ({ cid, params, body, actor }) => svc.documents.updateDraft(cid, Number(params.id), body, actor));
  r('DELETE', '/documents/:id', { company: true }, async ({ cid, params }) => { await svc.documents.deleteDraft(cid, Number(params.id)); return { ok: true }; });
  r('POST', '/documents/:id/validate', { company: true }, ({ cid, params }) => svc.documents.validate(cid, Number(params.id)));
  r('POST', '/documents/:id/issue', { company: true }, ({ cid, params, actor }) => svc.documents.issue(cid, Number(params.id), actor));
  r('POST', '/documents/:id/send', { company: true }, ({ cid, params, actor }) => svc.documents.send(cid, Number(params.id), actor));
  r('POST', '/documents/:id/mark-sent', { company: true }, ({ cid, params, body, actor }) => svc.documents.markSent(cid, Number(params.id), body, actor));
  r('POST', '/documents/:id/refresh-status', { company: true }, ({ cid, params }) => svc.documents.refreshStatus(cid, Number(params.id)));
  r('POST', '/documents/:id/credit-note', { company: true }, ({ cid, params, actor }) => svc.documents.creditNoteFrom(cid, Number(params.id), actor));
  r('POST', '/documents/:id/payments', { company: true }, ({ cid, params, body, actor }) => svc.documents.markPaid(cid, Number(params.id), body, actor));
  r('POST', '/documents/:id/approve', { company: true }, ({ cid, params, body, actor }) => svc.documents.decide(cid, Number(params.id), 'approve', body.reason, actor));
  r('POST', '/documents/:id/reject', { company: true }, ({ cid, params, body, actor }) => svc.documents.decide(cid, Number(params.id), 'reject', body.reason, actor));
  r('GET', '/documents/:id/ubl', { company: true }, async ({ cid, params }) => {
    const u = await svc.documents.ubl(cid, Number(params.id));
    return { __raw: u.ubl, type: 'application/xml; charset=utf-8', filename: `${u.number || 'draft'}${u.preview ? '-PREVIEW' : ''}.xml` };
  });
  r('GET', '/documents/:id/attachments/:n', { company: true }, async ({ cid, params }) => {
    const a = await svc.documents.attachment(cid, Number(params.id), params.n);
    return { __raw: a.data, type: a.mime, filename: a.filename };
  });

  // ---------- inbound ----------
  r('POST', '/inbound/import', { company: true, raw: true }, ({ cid, raw, actor }) => svc.documents.importInbound(cid, raw, { source: 'upload', actor }));
  r('POST', '/inbound/fetch', { company: true }, ({ cid, actor }) => svc.documents.fetchInbound(cid, actor));

  // ---------- webhooks ----------
  r('GET', '/webhooks', { company: true, owner: true }, ({ cid }) => svc.hooks.list(cid));
  r('POST', '/webhooks', { company: true, owner: true }, ({ cid, body }) => svc.hooks.create(cid, body));
  r('DELETE', '/webhooks/:id', { company: true, owner: true }, async ({ cid, params }) => { await svc.hooks.remove(cid, Number(params.id)); return { ok: true }; });
  r('GET', '/webhooks/deliveries', { company: true, owner: true }, ({ cid }) => svc.hooks.deliveries(cid));

  function bearer(req) {
    const h = req.headers.authorization || '';
    return h.startsWith('Bearer ') ? h.slice(7).trim() : '';
  }
  /** Resolve the caller: platform admin token, user session, or company API key. */
  async function authenticate(req) {
    const token = bearer(req);
    if (!token) return null;
    const wanted = Number(req.headers['x-company-id']) || null;
    if (adminToken && safeEq(token, adminToken)) return { role: 'admin', platformAdmin: true, companyId: wanted, actor: 'admin' };
    if (token.startsWith('adt_') && admin) {
      const t = await admin.tokens.authenticate(token);
      return t ? { role: 'admin', platformAdmin: true, companyId: wanted, actor: `admin-token:${t.name}` } : null;
    }
    if (token.startsWith('ses_')) {
      const u = await auth.fromToken(token);
      if (!u) return null;
      if (u.is_platform_admin) return { role: 'admin', platformAdmin: true, userId: u.id, companyId: wanted, actor: u.email };
      const companyId = wanted || await auth.firstCompany(u.id);
      const role = companyId ? await auth.roleIn(u.id, companyId) : null;
      if (wanted && !role) throw new AppError(403, 'forbidden', { fr: 'Vous n’avez pas accès à cette entreprise.', nl: 'U hebt geen toegang tot deze onderneming.', en: 'You have no access to this company.' });
      return { role: role || 'none', userId: u.id, companyId, actor: u.email, mustChangePassword: !!u.must_change_password };
    }
    const k = await svc.apiKeys.authenticate(token);
    if (k) return { role: 'integration', companyId: k.company_id, actor: `api:${k.name}` };
    return null;
  }

  /**
   * Runtime-neutral core. req = { method, headers (lower-case keys), ip, readBody(): Promise<string> }
   * Returns { status, headers, body } with body = string | Uint8Array.
   */
  async function dispatch(req, url) {
    const lang = (req.headers['accept-language'] || 'fr').slice(0, 2);
    try {
      const route = routes.find((x) => x.method === req.method && x.re.test(url.pathname));
      if (!route) {
        const any = routes.some((x) => x.re.test(url.pathname));
        throw new AppError(any ? 405 : 404, any ? 'method_not_allowed' : 'not_found', any ? 'Method not allowed' : 'Not found');
      }
      const m = url.pathname.match(route.re);
      const params = Object.fromEntries(route.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
      let auth = null;
      if (!route.opts.public) {
        auth = await authenticate(req);
        if (!auth) throw new AppError(401, 'unauthorized', { fr: 'Authentification requise.', nl: 'Authenticatie vereist.', en: 'Authentication required.' });
        if (route.opts.admin && auth.role !== 'admin') throw new AppError(403, 'forbidden', 'Admin only');
        if (route.opts.user && !auth.userId) throw new AppError(403, 'forbidden', 'User session required');
        if (route.opts.owner && !['admin', 'owner'].includes(auth.role)) throw new AppError(403, 'forbidden', { fr: 'Réservé au propriétaire du compte.', nl: 'Enkel voor de eigenaar van het account.', en: 'Account owner only.' });
        if (route.opts.company && auth.role === 'viewer' && req.method !== 'GET') throw new AppError(403, 'forbidden', { fr: 'Accès en lecture seule.', nl: 'Alleen-lezen toegang.', en: 'Read-only access.' });
        if (route.opts.company && auth.mustChangePassword) throw new AppError(403, 'password_change_required', { fr: 'Changez d’abord votre mot de passe temporaire.', nl: 'Wijzig eerst uw tijdelijk wachtwoord.', en: 'Change your temporary password first.' });
        if (route.opts.company && !auth.companyId) throw new AppError(400, 'company_required', { fr: 'Choisissez une entreprise (en-tête X-Company-Id).', nl: 'Kies een onderneming (header X-Company-Id).', en: 'Select a company (X-Company-Id header).' });
        if (route.opts.company && auth.role === 'admin' && !(await svc.companies.raw(auth.companyId))) throw new AppError(404, 'not_found', 'Company not found');
        if (route.opts.company && auth.role !== 'admin' && await admin?.isCompanyDisabled(auth.companyId)) throw new AppError(403, 'company_suspended', { fr: 'Ce compte entreprise est suspendu. Contactez l’administrateur de la plateforme.', nl: 'Dit bedrijfsaccount is opgeschort. Neem contact op met de platformbeheerder.', en: 'This company account is suspended. Contact the platform administrator.' });
      }
      let raw = '';
      let body = {};
      if (['POST', 'PUT', 'PATCH'].includes(req.method)) {
        raw = await req.readBody();
        if (raw.length > MAX_BODY) throw new AppError(413, 'too_large', 'Body too large');
        if (!route.opts.raw && raw) {
          try { body = JSON.parse(raw); } catch { throw new AppError(400, 'invalid_json', 'Invalid JSON body'); }
        }
      }
      const out = await route.handler({ req, url, params, body, raw, auth, cid: auth?.companyId, actor: auth?.actor });
      if (out && out.__raw !== undefined) {
        const base = String(out.type || '').split(';')[0].trim().toLowerCase();
        const type = SAFE_DOWNLOAD.includes(base) ? out.type : 'application/octet-stream';
        return reply(200, out.__raw, { 'Content-Type': type, 'Content-Disposition': `attachment; filename="${String(out.filename).replace(/[^\w.\-]/g, '_')}"`, 'Content-Security-Policy': "default-src 'none'; sandbox", 'X-Content-Type-Options': 'nosniff' });
      }
      return reply(req.method === 'POST' && /\/(documents|customers|products|companies|webhooks|api-keys|import|signup|tokens|users|requests|push\/\d+)$/.test(url.pathname) ? 201 : 200, out ?? { ok: true });
    } catch (e) {
      const status = e.status || 500;
      if (status >= 500 && status !== 502) console.error(e);
      const msg = e.i18n ? (e.i18n[lang] || e.i18n.en) : (status >= 500 && status !== 502 ? 'Internal error' : e.message);
      return reply(status, { error: { code: e.code || 'internal', message: msg, messages: e.i18n || undefined, details: e.details } });
    }
  }

  function openapi() {
    const paths = {};
    for (const rt of routes) {
      const p = rt.re.source.replace(/^\^\\\/api\\\/v1/, '').replace(/\\\/\?\$$/, '').replace(/\\\//g, '/').replace(/\\\./g, '.');
      let i = 0;
      const path = p.replace(/\(\[\^\/\]\+\)/g, () => `{${rt.keys[i++]}}`);
      paths[path] = paths[path] || {};
      paths[path][rt.method.toLowerCase()] = {
        summary: `${rt.method} ${path}`,
        security: rt.opts.public ? [] : [{ bearer: [] }],
        parameters: rt.keys.map((k) => ({ name: k, in: 'path', required: true, schema: { type: 'string' } })),
        ...(rt.opts.raw ? { requestBody: { content: { 'application/xml': { schema: { type: 'string' } } } } } : {}),
        responses: { 200: { description: 'OK' } },
      };
    }
    return {
      openapi: '3.0.3',
      info: { title: 'Peppol e-invoicing API (Belgium)', version: '1.0.0', description: 'Peppol BIS Billing 3.0 / EN 16931. Auth: Bearer API key (pk_…) or admin token + X-Company-Id. See README for payload examples.' },
      servers: [{ url: '/api/v1' }],
      components: { securitySchemes: { bearer: { type: 'http', scheme: 'bearer' } } },
      paths,
    };
  }

  /** Node.js http adapter. */
  async function handle(req, res, url) {
    const out = await dispatch({ method: req.method, headers: req.headers, ip: req.socket.remoteAddress, readBody: () => readBody(req) }, url);
    res.writeHead(out.status, out.headers);
    res.end(out.body);
  }

  return { handle, dispatch };
}

module.exports = { createApi };
