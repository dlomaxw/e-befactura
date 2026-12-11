'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createServer } = require('../src/server');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'peppol-test-'));
const ADMIN = 'adm_test_token';
let base, server;

test.before(async () => {
  ({ server } = createServer({ dataDir, dbFile: ':memory:', adminToken: ADMIN }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
});
test.after(() => { server.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

async function call(method, p, { token = ADMIN, company, body, raw } = {}) {
  const headers = { Authorization: `Bearer ${token}`, 'Accept-Language': 'nl' };
  if (company) headers['X-Company-Id'] = String(company);
  if (body) headers['Content-Type'] = 'application/json';
  const res = await fetch(base + p, { method, headers, body: raw ?? (body ? JSON.stringify(body) : undefined) });
  const t = await res.text();
  let j; try { j = JSON.parse(t); } catch { j = t; }
  return { status: res.status, body: j };
}

test('full flow: company → API key → invoice → issue → send → credit note → inbound', async () => {
  assert.equal((await call('GET', '/companies', { token: 'wrong' })).status, 401);

  const co = await call('POST', '/companies', {
    body: { name: 'Atelier Demo SRL', enterprise_number: '0403.170.701', vat_number: 'BE0403170701', street: 'Rue de la Loi 16', city: 'Bruxelles', postal_code: '1000', country: 'BE', iban: 'BE68539007547034', language: 'fr' },
  });
  assert.equal(co.status, 201);
  assert.deepEqual(co.body.peppol, { scheme: '0208', id: '0403170701' });

  const key = await call('POST', '/company/api-keys', { company: co.body.id, body: { name: 'webshop' } });
  assert.match(key.body.key, /^pk_/);
  const K = { token: key.body.key };

  // Integration-style: inline customer + one-shot issue + send, idempotent by external_id
  const payload = {
    external_id: 'ORDER-1001', issue: true, send: true,
    customer: { external_id: 'CUST-9', name: 'Klant Demo BV', vat_number: 'BE 0202.239.951', street: 'Meir 1', city: 'Antwerpen', postal_code: '2000', country: 'BE', language: 'nl' },
    lines: [
      { description: 'Website onderhoud', quantity: 10, unit_code: 'HUR', unit_price: 85, vat_rate: 21 },
      { description: 'Boek', quantity: 2, unit_price: 25, vat_rate: 6 },
    ],
  };
  const inv = await call('POST', '/documents', { ...K, body: payload });
  assert.equal(inv.status, 201, JSON.stringify(inv.body));
  assert.equal(inv.body.status, 'sent');
  assert.match(inv.body.number, /^F\d{4}-000001$/);
  assert.equal(inv.body.total_incl, 850 * 1.21 + 50 * 1.06);
  assert.equal(inv.body.obligation, 'mandatory');
  const outbox = path.join(dataDir, 'outbox', `company-${co.body.id}`);
  assert.equal(fs.readdirSync(outbox).length, 1);

  const replay = await call('POST', '/documents', { ...K, body: payload });
  assert.equal(replay.body.id, inv.body.id);
  assert.equal(replay.body.idempotent_replay, true);

  const ubl = await call('GET', `/documents/${inv.body.id}/ubl`, K);
  assert.match(ubl.body, /Verlegging|<cbc:PaymentID>\+\+\+/);

  // Issued documents are immutable
  const upd = await call('PUT', `/documents/${inv.body.id}`, { ...K, body: { note: 'x' } });
  assert.equal(upd.status, 409);
  assert.match(upd.body.error.message, /creditnota/);

  // Validation errors are returned in the caller's language
  const bad = await call('POST', '/documents', { ...K, body: { customer_id: inv.body.customer_id, lines: [{ description: '', quantity: 1, unit_price: 5 }], issue: true } });
  assert.equal(bad.status, 422);
  assert.ok(bad.body.error.details.some((d) => d.rule === 'BR-25'));

  // Credit note
  const cn = await call('POST', `/documents/${inv.body.id}/credit-note`, K);
  assert.equal(cn.body.type, 'credit_note');
  const cnIssued = await call('POST', `/documents/${cn.body.id}/issue`, K);
  assert.equal(cnIssued.status, 200, JSON.stringify(cnIssued.body));
  assert.match(cnIssued.body.number, /^NC\d{4}-000001$/);
  assert.equal(cnIssued.body.document.preceding_invoice.number, inv.body.number);

  // Payment
  const paid = await call('POST', `/documents/${inv.body.id}/payments`, { ...K, body: {} });
  assert.equal(paid.body.payment_status, 'paid');

  // Inbound: feed our own UBL back in as if received from a supplier, for a second company
  const co2 = await call('POST', '/companies', { body: { name: 'Klant Demo BV', enterprise_number: '0202239951', vat_number: 'BE0202239951', street: 'Meir 1', city: 'Antwerpen', postal_code: '2000', language: 'nl' } });
  const imp = await call('POST', '/inbound/import', { company: co2.body.id, raw: ubl.body });
  assert.equal(imp.status, 201, JSON.stringify(imp.body));
  assert.equal(imp.body.direction, 'in');
  assert.equal(imp.body.validation.errors.length, 0);
  const dup = await call('POST', '/inbound/import', { company: co2.body.id, raw: ubl.body });
  assert.equal(dup.body.duplicate, true);

  // Folder adapter inbound + AP push endpoint
  const inbox = path.join(dataDir, 'inbox', `company-${co2.body.id}`);
  fs.mkdirSync(inbox, { recursive: true });
  fs.writeFileSync(path.join(inbox, 'x.xml'), ubl.body.replace(/F(\d{4})-000001/g, 'F$1-000099'));
  const fetched = await call('POST', '/inbound/fetch', { company: co2.body.id });
  assert.equal(fetched.body.fetched, 1);
  assert.equal(fs.readdirSync(inbox).length, 0);
  const secret = (await call('GET', '/company/inbound-secret', { company: co2.body.id })).body.secret;
  const push = await fetch(`${base}/inbound/push/${co2.body.id}`, { method: 'POST', headers: { 'X-Inbound-Secret': secret }, body: ubl.body.replace(/F(\d{4})-000001/g, 'F$1-000100') });
  assert.equal(push.status, 201);
  const badPush = await fetch(`${base}/inbound/push/${co2.body.id}`, { method: 'POST', headers: { 'X-Inbound-Secret': 'nope' }, body: ubl.body });
  assert.equal(badPush.status, 401);

  const list = await call('GET', '/documents?direction=in', { company: co2.body.id });
  assert.equal(list.body.length, 3);
  const appr = await call('POST', `/documents/${imp.body.id}/approve`, { company: co2.body.id, body: {} });
  assert.equal(appr.body.status, 'approved');

  // Tenant isolation: company 1's key cannot see company 2's documents
  const iso = await call('GET', `/documents/${imp.body.id}`, K);
  assert.equal(iso.status, 404);

  const csv = await call('GET', '/documents/export.csv', K);
  assert.match(csv.body, /number;issue_date/);
  const oa = await call('GET', '/openapi.json');
  assert.ok(oa.body.paths['/documents/{id}/issue']);
});

test('PDF attached to an invoice is embedded in the UBL; wrong files are refused', async () => {
  const co = await call('POST', '/companies', { body: { name: 'Pdf SRL', enterprise_number: '0403.170.701', vat_number: 'BE0403170701', street: 'Rue 1', city: 'Bruxelles', postal_code: '1000', country: 'BE', iban: 'BE68539007547034' } });
  const cid = co.body.id;
  const cust = await call('POST', '/customers', { company: cid, body: { name: 'Client SA', vat_number: 'BE0417497106', enterprise_number: '0417.497.106', street: 'Rue 2', city: 'Liège', postal_code: '4000', country: 'BE' } });
  const pdf = Buffer.from('%PDF-1.4\n%%EOF').toString('base64');
  const line = [{ description: 'Service', quantity: 1, unit_price: 100, vat_category: 'S', vat_rate: 21 }];
  const d = await call('POST', '/documents', { company: cid, body: { type: 'invoice', customer_id: cust.body.id, lines: line, attachments: [{ filename: 'facture.pdf', mime: 'application/pdf', base64: pdf }], issue: true } });
  assert.equal(d.status, 201, JSON.stringify(d.body));
  const ubl = await call('GET', `/documents/${d.body.id}/ubl`, { company: cid });
  assert.match(ubl.body, /<cbc:EmbeddedDocumentBinaryObject[^>]*mimeCode="application\/pdf"[^>]*filename="facture.pdf"/);
  const att = await fetch(`${base}/documents/${d.body.id}/attachments/0`, { headers: { Authorization: `Bearer ${ADMIN}`, 'X-Company-Id': String(cid) } });
  assert.equal(att.headers.get('content-type'), 'application/pdf');
  assert.equal(await att.text(), '%PDF-1.4\n%%EOF');

  const fake = await call('POST', '/documents', { company: cid, body: { type: 'invoice', customer_id: cust.body.id, lines: line, attachments: [{ filename: 'x.pdf', mime: 'application/pdf', base64: Buffer.from('hello').toString('base64') }] } });
  assert.equal(fake.body.error.code, 'attachment_invalid');
  const exe = await call('POST', '/documents', { company: cid, body: { type: 'invoice', customer_id: cust.body.id, lines: line, attachments: [{ filename: 'x.exe', mime: 'application/x-msdownload', base64: pdf }] } });
  assert.equal(exe.body.error.code, 'attachment_type');
  const big = await call('POST', '/documents', { company: cid, body: { type: 'invoice', customer_id: cust.body.id, lines: line, attachments: [{ filename: 'big.pdf', mime: 'application/pdf', base64: Buffer.concat([Buffer.from('%PDF-'), Buffer.alloc(800 * 1024)]).toString('base64') }] } });
  assert.equal(big.status, 413);
});

test('security: tenants cannot read server secrets, reach internal hosts, or serve HTML from our origin', async () => {
  const co = await call('POST', '/companies', { body: { name: 'Sec SRL', enterprise_number: '0403.170.701', vat_number: 'BE0403170701', street: 'Rue 1', city: 'Bruxelles', postal_code: '1000', country: 'BE' } });
  const cid = co.body.id;
  const key = (await call('POST', '/company/api-keys', { company: cid, body: { name: 'k' } })).body.key;
  const owner = { token: key, company: cid };
  // env: references are refused for tenants (would leak ADMIN_TOKEN etc. to an attacker URL)
  const env = await call('PUT', '/company', { ...owner, body: { ap_adapter: 'http', ap_config: { base_url: 'https://example.com', auth_header: 'X', auth_value: 'env:ADMIN_TOKEN' } } });
  assert.ok([403].includes(env.status), JSON.stringify(env.body));
  // internal / non-HTTPS connector and webhook targets are refused
  for (const url of ['http://127.0.0.1:9/x', 'https://169.254.169.254/latest', 'https://localhost/x', 'https://2130706433/']) {
    const w = await call('POST', '/webhooks', { company: cid, body: { url } });
    assert.equal(w.status, 400, url);
  }
  const ap = await call('PUT', '/company', { company: cid, body: { ap_adapter: 'http', ap_config: { base_url: 'https://10.0.0.5/api' } } });
  assert.equal(ap.body.error.code, 'unsafe_url');
  const ok = await call('POST', '/webhooks', { company: cid, body: { url: 'https://hooks.example.com/in' } });
  assert.equal(ok.status, 201);
  assert.equal(typeof ok.body.id, 'number');
  await call('DELETE', `/webhooks/${ok.body.id}`, { company: cid });
  // inbound attachment with an HTML type is downloaded, never rendered
  const cust = await call('POST', '/customers', { company: cid, body: { name: 'Client SA', vat_number: 'BE0417497106', enterprise_number: '0417.497.106', street: 'Rue 2', city: 'Liège', postal_code: '4000', country: 'BE' } });
  const inv = await call('POST', '/documents', { company: cid, body: { type: 'invoice', customer_id: cust.body.id, issue: true, lines: [{ description: 'X', quantity: 1, unit_price: 10, vat_category: 'S', vat_rate: 21 }] } });
  const ubl = (await call('GET', `/documents/${inv.body.id}/ubl`, { company: cid })).body.replace('</cbc:DocumentCurrencyCode>',
    '</cbc:DocumentCurrencyCode><cac:AdditionalDocumentReference><cbc:ID>a</cbc:ID><cac:Attachment><cbc:EmbeddedDocumentBinaryObject mimeCode="text/html" filename="x.html">' + Buffer.from('<script>alert(1)</script>').toString('base64') + '</cbc:EmbeddedDocumentBinaryObject></cac:Attachment></cac:AdditionalDocumentReference>');
  const imp = await call('POST', '/inbound/import', { company: cid, raw: ubl });
  assert.equal(imp.status, 201, JSON.stringify(imp.body));
  {
    const res = await fetch(`${base}/documents/${imp.body.id}/attachments/0`, { headers: { Authorization: `Bearer ${ADMIN}`, 'X-Company-Id': String(cid) } });
    assert.equal(res.headers.get('content-type'), 'application/octet-stream');
    assert.match(res.headers.get('content-disposition'), /^attachment/);
  }
});
