'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createServer } = require('../src/server');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'peppol-admin-'));
const BOOT = 'adm_boot';
let base, server;
test.before(async () => {
  ({ server } = createServer({ dataDir, dbFile: ':memory:', adminToken: BOOT }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
});
test.after(() => { server.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

async function call(method, p, { token, company, body } = {}) {
  const headers = { 'Accept-Language': 'fr' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (company) headers['X-Company-Id'] = String(company);
  if (body) headers['Content-Type'] = 'application/json';
  const res = await fetch(base + p, { method, headers, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: await res.json().catch(() => null) };
}
const co = { name: 'Client SRL', enterprise_number: '0403170701', vat_number: 'BE0403170701', street: 'Rue 1', postal_code: '1000', city: 'Bruxelles' };

test('admin panel: tokens, companies, users, requests, audit', async () => {
  // Client signs up
  const s = await call('POST', '/auth/signup', { body: { email: 'boss@client.be', password: 'motdepasse-123', company: co } });
  const client = { token: s.body.token };
  const cid = s.body.company_id;
  // Normal users (even a company owner) and integrations cannot reach any admin function
  const ADMIN_ROUTES = [['GET', '/admin/overview'], ['GET', '/admin/tokens'], ['POST', '/admin/tokens'], ['GET', '/admin/companies'], ['PUT', `/admin/companies/${cid}`],
    ['POST', `/admin/companies/${cid}/api-keys`], ['GET', '/admin/users'], ['POST', '/admin/users'], ['PUT', '/admin/users/1'], ['POST', '/admin/users/1/reset-password'],
    ['GET', '/admin/requests'], ['PUT', '/admin/requests/1'], ['GET', '/admin/audit'], ['GET', '/companies'], ['POST', '/companies']];
  const ownerKey = (await call('POST', '/company/api-keys', { ...client, body: { name: 'shop' } })).body.key;
  for (const [m, p] of ADMIN_ROUTES) {
    for (const who of [client, { token: ownerKey }]) {
      const r = await call(m, p, { ...who, body: m === 'GET' ? undefined : { name: 'x', email: 'x@x.be', disabled: true } });
      assert.equal(r.status, 403, `${m} ${p} must be refused for normal users`);
    }
  }
  assert.ok(!(await call('GET', '/session', client)).body.platform_admin, 'session does not grant admin');

  // Named admin token, usable instead of the bootstrap token
  const t = await call('POST', '/admin/tokens', { token: BOOT, body: { name: 'back-office', expires_days: 30 } });
  assert.equal(t.status, 201, JSON.stringify(t.body));
  assert.match(t.body.token, /^adt_/);
  assert.ok(t.body.expires_at);
  const ADT = t.body.token;
  const ov = await call('GET', '/admin/overview', { token: ADT });
  assert.equal(ov.status, 200);
  assert.equal(ov.body.companies, 1);
  assert.equal((await call('GET', '/admin/tokens', { token: ADT })).body[0].token, undefined, 'token value never listed');

  // Companies: API key for a client integration
  const list = await call('GET', '/admin/companies', { token: ADT });
  assert.equal(list.body[0].users, 1);
  const key = await call('POST', `/admin/companies/${cid}/api-keys`, { token: ADT, body: { name: 'ERP' } });
  assert.equal(key.status, 201);
  assert.equal((await call('GET', '/company', { token: key.body.key })).status, 200);

  // Suspend → client and its API key are refused; reactivate → allowed again
  await call('PUT', `/admin/companies/${cid}`, { token: ADT, body: { disabled: true } });
  const blocked = await call('GET', '/company', { token: key.body.key });
  assert.equal(blocked.status, 403);
  assert.equal(blocked.body.error.code, 'company_suspended');
  assert.equal((await call('GET', '/documents', client)).status, 403);
  await call('PUT', `/admin/companies/${cid}`, { token: ADT, body: { disabled: false } });
  assert.equal((await call('GET', '/documents', client)).status, 200);

  // Users: create a second platform admin with a temporary password
  const nu = await call('POST', '/admin/users', { token: ADT, body: { email: 'ops@platform.be', name: 'Ops', is_platform_admin: true } });
  assert.equal(nu.status, 201, JSON.stringify(nu.body));
  const login = await call('POST', '/auth/login', { body: { email: 'ops@platform.be', password: nu.body.temporary_password } });
  assert.equal(login.status, 200);
  const OPS = { token: login.body.token };
  assert.equal((await call('GET', '/admin/users', OPS)).status, 200);
  // An admin cannot lock themselves out
  assert.equal((await call('PUT', `/admin/users/${nu.body.id}`, { ...OPS, body: { disabled: true } })).status, 409);

  // Forgotten password: public request, same answer for unknown e-mails
  assert.deepEqual((await call('POST', '/requests/password-reset', { body: { email: 'boss@client.be' } })).body, { ok: true });
  assert.deepEqual((await call('POST', '/requests/password-reset', { body: { email: 'nobody@x.be' } })).body, { ok: true });
  // Client request from inside the app
  const cr = await call('POST', '/company/requests', { ...client, body: { type: 'access_point', subject: 'Connect Billit', message: 'Please help' } });
  assert.equal(cr.status, 201);

  const reqs = await call('GET', '/admin/requests?status=open', OPS);
  assert.equal(reqs.body.length, 3);
  const pr = reqs.body.find((r) => r.email === 'boss@client.be' && r.type === 'password_reset');
  assert.equal(pr.company_name, 'Client SRL');

  // Admin handles it: reset the password → temp password, old sessions closed
  const uid = (await call('GET', '/admin/users?q=boss', OPS)).body[0].id;
  const rp = await call('POST', `/admin/users/${uid}/reset-password`, OPS);
  assert.ok(rp.body.temporary_password);
  assert.equal((await call('GET', '/documents', client)).status, 401);
  await call('PUT', `/admin/requests/${pr.id}`, { ...OPS, body: { status: 'done', admin_note: 'Temp password sent by phone' } });
  const relog = await call('POST', '/auth/login', { body: { email: 'boss@client.be', password: rp.body.temporary_password } });
  assert.equal(relog.body.user.must_change_password, true);
  // Temporary password must be changed before using the company again
  assert.equal((await call('GET', '/company/requests', { token: relog.body.token })).body.error.code, 'password_change_required');
  const ch = await call('POST', '/auth/password', { token: relog.body.token, body: { current_password: rp.body.temporary_password, new_password: 'nouveau-mdp-456' } });
  const mine = await call('GET', '/company/requests', { token: ch.body.token });
  assert.equal(mine.status, 200);
  assert.deepEqual(mine.body.map((r) => r.type).sort(), ['access_point', 'password_reset'], 'client sees its own requests');

  // Revoke the admin token → refused; audit log records everything
  await call('DELETE', `/admin/tokens/${t.body.id}`, OPS);
  assert.equal((await call('GET', '/admin/overview', { token: ADT })).status, 401);
  const audit = (await call('GET', '/admin/audit', OPS)).body.map((a) => a.action);
  for (const a of ['admin_token.create', 'api_key.create', 'company.suspend', 'company.reactivate', 'user.create', 'user.reset_password', 'request.update', 'admin_token.revoke']) assert.ok(audit.includes(a), a);
});
