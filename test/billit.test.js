'use strict';
// Billit connector against a local mock of the Billit API (shapes from docs.billit.be).
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createServer } = require('../src/server');
const { buildUbl } = require('../src/ubl');
const { verifyBillitSignature } = require('../src/billit');

const API_KEY = 'test-api-key-123';
const PARTY = '777';
const WH_SECRET = 'whsec_test';

// ---- mock Billit ----
const mock = { seen: [], sent: [], inbox: [], files: {}, confirmed: [], delivery: {} };
const billit = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    mock.seen.push({ method: req.method, url: req.url, headers: req.headers, body });
    const json = (status, o) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (req.headers.apikey !== API_KEY || req.headers.partyid !== PARTY) return json(401, { Message: 'Unauthorized' });
    const u = new URL(req.url, 'http://x');
    if (req.method === 'POST' && u.pathname === '/v1/peppol/sendxml') {
      const xml = JSON.parse(body).XML;
      if (!xml.includes('<Invoice') && !xml.includes('<CreditNote')) return json(400, { errors: [{ Code: 'GenericError', Description: 'Invalid UBL' }] });
      const id = 5000 + mock.sent.length;
      mock.sent.push({ id, xml });
      mock.delivery[id] = { IsDocumentDelivered: false, DocumentDeliveryStatus: 'Pending' };
      return json(200, id);
    }
    let m;
    if (req.method === 'GET' && (m = u.pathname.match(/^\/v1\/orders\/(\d+)$/))) {
      return json(200, { OrderID: Number(m[1]), CurrentDocumentDeliveryDetails: mock.delivery[m[1]] || {} });
    }
    if (req.method === 'GET' && u.pathname === '/v1/peppol/inbox') return json(200, { InboxItems: mock.inbox.filter((i) => !mock.confirmed.includes(i.InboxItemID)) });
    if (req.method === 'GET' && (m = u.pathname.match(/^\/v1\/files\/(.+)$/))) {
      const f = mock.files[m[1]];
      return f ? json(200, { FileID: m[1], FileName: 'ubl.xml', MimeType: 'application/xml', FileContent: Buffer.from(f).toString('base64') }) : json(404, {});
    }
    if (req.method === 'POST' && (m = u.pathname.match(/^\/v1\/peppol\/inbox\/(\d+)\/confirm$/))) { mock.confirmed.push(Number(m[1])); return json(200, {}); }
    json(404, { Message: 'not found' });
  });
});

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'peppol-billit-'));
let base, server, billitUrl;
test.before(async () => {
  await new Promise((r) => billit.listen(0, '127.0.0.1', r));
  billitUrl = `http://127.0.0.1:${billit.address().port}`;
  ({ server } = createServer({ dataDir, dbFile: ':memory:', adminToken: 'adm_b', allowPrivateOutbound: true }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
});
test.after(() => { server.close(); billit.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

async function call(method, p, { token, company, body, headers = {}, raw } = {}) {
  const h = { 'Accept-Language': 'fr', ...headers };
  if (token) h.Authorization = `Bearer ${token}`;
  if (company) h['X-Company-Id'] = String(company);
  if (body) h['Content-Type'] = 'application/json';
  const res = await fetch(base + p, { method, headers: h, body: raw ?? (body ? JSON.stringify(body) : undefined) });
  return { status: res.status, body: await res.json().catch(() => null) };
}

const us = { name: 'Atelier Billit SRL', enterprise_number: '0403170701', vat_number: 'BE0403170701', street: 'Rue 1', postal_code: '1000', city: 'Bruxelles', iban: 'BE68539007547034' };
const supplier = { name: 'Fournisseur SA', enterprise_number: '0202239951', vat_number: 'BE0202239951', street: 'Meir 1', postal_code: '2000', city: 'Antwerpen', country: 'BE', iban: 'BE68539007547034' };

test('Billit: configure, test, send, status, inbox, buyer response, webhook', async () => {
  const s = await call('POST', '/auth/signup', { body: { email: 'o@billit-test.be', password: 'motdepasse-123', company: us } });
  assert.equal(s.status, 201, JSON.stringify(s.body));
  const T = { token: s.body.token };

  // Choosing Billit applies the dedicated connector preset (sandbox, API key).
  const pre = await call('PUT', '/company', { ...T, body: { ap_provider: 'billit' } });
  assert.equal(pre.body.ap_adapter, 'billit');
  assert.equal(pre.body.ap_config.environment, 'sandbox');

  // Missing credentials → clear error, no crash
  const t0 = await call('POST', '/company/ap/test', T);
  assert.equal(t0.body.ok, false);

  const cfg = { environment: 'sandbox', auth_mode: 'apikey', base_url: billitUrl, api_key: API_KEY, party_id: PARTY, webhook_secret: WH_SECRET };
  const put = await call('PUT', '/company', { ...T, body: { ap_adapter: 'billit', ap_provider: 'billit', ap_config: cfg } });
  assert.equal(put.status, 200, JSON.stringify(put.body));
  assert.equal(put.body.ap_config.api_key, '••••••', 'secrets are masked');
  assert.equal(put.body.ap_config.webhook_secret, '••••••');
  // Saving the masked form again keeps the stored secret
  await call('PUT', '/company', { ...T, body: { ap_adapter: 'billit', ap_config: put.body.ap_config } });

  const t1 = await call('POST', '/company/ap/test', T);
  assert.equal(t1.body.ok, true, JSON.stringify(t1.body));
  assert.equal(t1.body.environment, 'sandbox');
  const hdr = mock.seen.at(-1).headers;
  assert.equal(hdr.apikey, API_KEY);
  assert.equal(hdr.partyid, PARTY);
  assert.equal(hdr.contextpartyid, PARTY);

  // Send an invoice → Billit receives raw UBL in {"XML": ...}
  const inv = await call('POST', '/documents', { ...T, body: {
    issue: true, send: true,
    customer: { name: 'Klant BV', vat_number: 'BE0207437468', street: 'Straat 1', postal_code: '9000', city: 'Gent', language: 'nl' },
    lines: [{ description: 'Brood', quantity: 10, unit_price: 3, vat_rate: 6 }],
  } });
  assert.equal(inv.status, 201, JSON.stringify(inv.body));
  assert.equal(inv.body.status, 'sent');
  assert.equal(inv.body.ap_message_id, '5000');
  assert.match(mock.sent[0].xml, /^<\?xml[\s\S]*<Invoice/);

  // Delivery status: Pending → Delivered
  let st = await call('POST', `/documents/${inv.body.id}/refresh-status`, T);
  assert.equal(st.body.status, 'sent');
  mock.delivery[5000] = { IsDocumentDelivered: true, DocumentDeliveryStatus: 'Delivered', DocumentDeliveryInfo: 'Received' };
  st = await call('POST', `/documents/${inv.body.id}/refresh-status`, T);
  assert.equal(st.body.status, 'delivered');
  assert.match(st.body.ap_status_detail, /Delivered/);

  // Inbound: a supplier invoice + a buyer "paid" response on our invoice, both via the Peppol inbox
  const { xml: supplierXml } = buildUbl({
    type: 'invoice', number: 'SUP-42', issue_date: '2027-01-10', due_date: '2027-02-10', seller: supplier,
    buyer: { ...us, country: 'BE', type: 'company' }, lines: [{ description: 'Farine', quantity: 5, unit_price: 20, vat_category: 'S', vat_rate: 6 }],
  });
  mock.files['f-1'] = `<StandardBusinessDocument xmlns="http://www.unece.org/cefact/namespaces/StandardBusinessDocumentHeader"><StandardBusinessDocumentHeader/>${supplierXml.replace(/^<\?xml[^>]*>/, '')}</StandardBusinessDocument>`;
  mock.files['f-2'] = `<?xml version="1.0" encoding="UTF-8"?>
<ApplicationResponse xmlns="urn:oasis:names:specification:ubl:schema:xsd:ApplicationResponse-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:CustomizationID>urn:fdc:peppol.eu:poacc:trns:invoice_response:3</cbc:CustomizationID>
  <cbc:ID>IR-1</cbc:ID><cbc:IssueDate>2027-01-20</cbc:IssueDate>
  <cac:SenderParty><cbc:EndpointID schemeID="0208">0207437468</cbc:EndpointID><cac:PartyLegalEntity><cbc:RegistrationName>Klant BV</cbc:RegistrationName></cac:PartyLegalEntity></cac:SenderParty>
  <cac:ReceiverParty><cbc:EndpointID schemeID="0208">0403170701</cbc:EndpointID><cac:PartyLegalEntity><cbc:RegistrationName>Atelier</cbc:RegistrationName></cac:PartyLegalEntity></cac:ReceiverParty>
  <cac:DocumentResponse><cac:Response><cbc:ResponseCode>PD</cbc:ResponseCode></cac:Response>
    <cac:DocumentReference><cbc:ID>${inv.body.number}</cbc:ID><cbc:DocumentTypeCode>380</cbc:DocumentTypeCode></cac:DocumentReference></cac:DocumentResponse>
</ApplicationResponse>`;
  mock.inbox.push({ InboxItemID: 11, PeppolFileID: 'f-1', PeppolDocumentType: 'Invoice', SenderPeppolID: '0208:0202239951' });
  mock.inbox.push({ InboxItemID: 12, PeppolFileID: 'f-2', PeppolDocumentType: 'IMR', SenderPeppolID: '0208:0207437468' });

  const f = await call('POST', '/inbound/fetch', T);
  assert.equal(f.status, 200, JSON.stringify(f.body));
  const results = f.body.results || f.body;
  assert.ok(results.some((r) => r.document_id && !r.error), JSON.stringify(results));
  assert.ok(results.some((r) => r.response === 'paid' && r.matched), JSON.stringify(results));
  assert.deepEqual(mock.confirmed.sort(), [11, 12]);

  const paid = await call('GET', `/documents/${inv.body.id}`, T);
  assert.equal(paid.body.payment_status, 'paid');
  assert.ok(paid.body.events.some((e) => e.event === 'buyer_response'));

  const purchases = await call('GET', '/documents?direction=in', T);
  const items = purchases.body.items || purchases.body;
  assert.ok(items.some((d) => d.number === 'SUP-42'));

  // Webhook: bad signature rejected, valid one triggers a status refresh
  const cid = s.body.company_id;
  const payload = JSON.stringify({ OrderID: 5000, EntityType: 'Order', UpdatedEntityType: 'Order' });
  assert.equal((await call('POST', `/inbound/billit/${cid}`, { raw: payload, headers: { 'Billit-Signature': 't=1,s=00' } })).status, 401);
  const ts = Math.floor(Date.now() / 1000);
  const sig = crypto.createHmac('sha256', WH_SECRET).update(`${ts}.${payload}`).digest('hex');
  const wh = await call('POST', `/inbound/billit/${cid}`, { raw: payload, headers: { 'Billit-Signature': `t=${ts},s=${sig}` } });
  assert.equal(wh.status, 200, JSON.stringify(wh.body));
  assert.equal(wh.body.document_id, inv.body.id);
});

test('Billit: signature helper rejects stale timestamps', () => {
  const body = '{"a":1}';
  const old = Math.floor(Date.now() / 1000) - 3600;
  const sig = crypto.createHmac('sha256', 'k').update(`${old}.${body}`).digest('hex');
  assert.equal(verifyBillitSignature(body, `t=${old},s=${sig}`, 'k'), false);
  assert.equal(verifyBillitSignature(body, `t=${old},s=${sig}`, 'k', 7200), true);
});

test('Billit: API errors are surfaced with Billit code', async () => {
  const { billitAdapter } = require('../src/billit');
  const a = billitAdapter({ base_url: billitUrl, api_key: API_KEY, party_id: PARTY }, { allowPrivate: true });
  await assert.rejects(a.send({}, {}, '<Nope/>'), /Billit HTTP 400: GenericError – Invalid UBL/);
  const bad = billitAdapter({ base_url: billitUrl, api_key: 'wrong', party_id: PARTY }, { allowPrivate: true });
  await assert.rejects(bad.test(), /Billit HTTP 401/);
});

test('Billit: environment decides the official host (no accidental production)', () => {
  const { billitAdapter } = require('../src/billit');
  assert.equal(billitAdapter({ environment: 'sandbox', base_url: 'https://api.billit.be' }).base, 'https://api.sandbox.billit.be');
  assert.equal(billitAdapter({}).base, 'https://api.sandbox.billit.be');
  assert.equal(billitAdapter({ environment: 'production' }).base, 'https://api.billit.be');
});
