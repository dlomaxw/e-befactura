'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createServer } = require('../src/server');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'peppol-acc-'));
let base, server;
test.before(async () => {
  ({ server } = createServer({ dataDir, dbFile: ':memory:', adminToken: 'adm_x' }));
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
const companyA = { name: 'Boulangerie A SRL', enterprise_number: '0403170701', vat_number: 'BE0403170701', street: 'Rue 1', postal_code: '1000', city: 'Bruxelles' };
const companyB = { name: 'Bakkerij B BV', enterprise_number: '0202239951', vat_number: 'BE0202239951', street: 'Straat 2', postal_code: '2000', city: 'Antwerpen' };

test('each client has its own account and sees only its own data', async () => {
  const a = await call('POST', '/auth/signup', { body: { email: 'owner@a.be', password: 'motdepasse-A1', name: 'Alice', language: 'fr', company: companyA } });
  assert.equal(a.status, 201, JSON.stringify(a.body));
  const b = await call('POST', '/auth/signup', { body: { email: 'eigenaar@b.be', password: 'wachtwoord-B1', language: 'nl', company: companyB } });
  assert.equal(b.status, 201);
  assert.equal((await call('POST', '/auth/signup', { body: { email: 'OWNER@a.be', password: 'xxxxxxxxxxxx', company: companyA } })).status, 409);
  assert.equal((await call('POST', '/auth/signup', { body: { email: 'c@c.be', password: 'short', company: companyA } })).status, 400);

  const A = a.body.token; const B = b.body.token;
  const sess = await call('GET', '/session', { token: A });
  assert.deepEqual(sess.body.companies.map((c) => c.role), ['owner']);

  const cust = await call('POST', '/customers', { token: A, body: { name: 'Client X', vat_number: 'BE0202239951', street: 'R', postal_code: '1000', city: 'Bxl' } });
  assert.equal(cust.status, 201);
  assert.equal((await call('GET', '/customers', { token: B })).body.length, 0);
  assert.equal((await call('GET', `/customers/${cust.body.id}`, { token: B })).status, 404);
  // B cannot select A's company
  assert.equal((await call('GET', '/customers', { token: B, company: a.body.company_id })).status, 403);

  // login / wrong password / logout
  assert.equal((await call('POST', '/auth/login', { body: { email: 'owner@a.be', password: 'wrong-password' } })).status, 401);
  const login = await call('POST', '/auth/login', { body: { email: 'Owner@A.be', password: 'motdepasse-A1' } });
  assert.equal(login.status, 200);
  await call('POST', '/auth/logout', { token: login.body.token });
  assert.equal((await call('GET', '/session', { token: login.body.token })).status, 401);
});

test('team members, roles and temporary passwords', async () => {
  const owner = (await call('POST', '/auth/login', { body: { email: 'owner@a.be', password: 'motdepasse-A1' } })).body.token;
  const add = await call('POST', '/company/members', { token: owner, body: { email: 'compta@a.be', role: 'viewer' } });
  assert.equal(add.status, 200, JSON.stringify(add.body));
  assert.ok(add.body.temporary_password);

  let v = (await call('POST', '/auth/login', { body: { email: 'compta@a.be', password: add.body.temporary_password } })).body.token;
  assert.equal((await call('GET', '/customers', { token: v })).body.error.code, 'password_change_required');
  const ch = await call('POST', '/auth/password', { token: v, body: { current_password: add.body.temporary_password, new_password: 'nouveau-mdp-123' } });
  assert.equal(ch.status, 200);
  v = ch.body.token;
  assert.equal((await call('GET', '/customers', { token: v })).status, 200);
  assert.equal((await call('POST', '/customers', { token: v, body: { name: 'X' } })).status, 403); // viewer: read-only
  assert.equal((await call('PUT', '/company', { token: v, body: { name: 'hack' } })).status, 403); // owner only

  const members = (await call('GET', '/company/members', { token: owner })).body;
  const me = members.find((m) => m.email === 'owner@a.be');
  assert.equal((await call('DELETE', `/company/members/${me.id}`, { token: owner })).status, 409); // last owner protected
});

test('per-client e-invoice box: provider preset and manual mode', async () => {
  const owner = (await call('POST', '/auth/login', { body: { email: 'owner@a.be', password: 'motdepasse-A1' } })).body.token;
  const billit = await call('PUT', '/company', { token: owner, body: { ap_provider: 'billit' } });
  assert.equal(billit.body.ap_adapter, 'billit'); // dedicated connector (src/billit.js)
  assert.equal(billit.body.ap_config.environment, 'sandbox');

  const man = await call('PUT', '/company', { token: owner, body: { ap_provider: 'wolters_kluwer' } });
  assert.equal(man.body.ap_adapter, 'manual');
  const inv = await call('POST', '/documents', { token: owner, body: {
    customer: { name: 'Klant', vat_number: 'BE0202239951', street: 'S', postal_code: '2000', city: 'Antwerpen' }, issue: true, send: true,
    lines: [{ description: 'Pain', quantity: 10, unit_price: 3, vat_rate: 6 }],
  } });
  assert.equal(inv.status, 201, JSON.stringify(inv.body));
  assert.equal(inv.body.status, 'issued');
  assert.equal(inv.body.manual, true);
  const sent = await call('POST', `/documents/${inv.body.id}/mark-sent`, { token: owner, body: { reference: 'KLUWER-123' } });
  assert.equal(sent.body.status, 'sent');

  // Platform operator onboards a client with an owner account
  const onboard = await call('POST', '/companies', { token: 'adm_x', body: { company: { name: 'Client C' }, owner: { email: 'c@client-c.be', language: 'nl' } } });
  assert.equal(onboard.status, 201);
  assert.ok(onboard.body.owner.temporary_password);
  const meta = await call('GET', '/meta');
  assert.ok(meta.body.providers.billit && meta.body.providers.storecove);
});
