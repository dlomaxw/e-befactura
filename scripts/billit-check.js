// Billit sandbox check: verifies credentials and (optionally) sends one test invoice.
//
//   $env:BILLIT_API_KEY="..."; $env:BILLIT_PARTY_ID="..."; npm run billit-check
//   $env:BILLIT_SEND="1"  → also sends a small test invoice through the SANDBOX
//   $env:BILLIT_TO="0208:0123456789" → receiver for the test invoice (default: your own company)
//
// Always targets https://api.sandbox.billit.be unless BILLIT_BASE_URL is set. Never production by default.
'use strict';
const { billitAdapter } = require('../src/billit');
const { buildUbl } = require('../src/ubl');

(async () => {
  const cfg = {
    environment: 'sandbox',
    base_url: process.env.BILLIT_BASE_URL || 'https://api.sandbox.billit.be',
    api_key: process.env.BILLIT_API_KEY,
    party_id: process.env.BILLIT_PARTY_ID,
  };
  if (!cfg.api_key || !cfg.party_id) {
    console.error('Set BILLIT_API_KEY and BILLIT_PARTY_ID (from your Billit sandbox account: Profile → Integrations).');
    process.exit(2);
  }
  const ap = billitAdapter(cfg);
  console.log(`→ ${cfg.base_url}`);

  try {
    const t = await ap.test();
    console.log(`✔ Credentials OK. Peppol inbox items waiting: ${t.inbox_items}`);
  } catch (e) {
    console.error(`✖ Credential check failed: ${e.message}`);
    if (e.status === 401) console.error('  The API key, PartyID or header names may differ: check Billit docs / support.');
    process.exit(1);
  }

  if (process.env.BILLIT_SEND !== '1') { console.log('Set BILLIT_SEND=1 to also send a test invoice (sandbox).'); return; }

  const seller = {
    name: process.env.BILLIT_SELLER_NAME || 'Test Seller', enterprise_number: process.env.BILLIT_SELLER_KBO || '0403170701',
    vat_number: `BE${(process.env.BILLIT_SELLER_KBO || '0403170701').replace(/\D/g, '')}`, street: 'Teststraat 1', postal_code: '1000', city: 'Brussel', country: 'BE',
    iban: 'BE68539007547034',
  };
  const [scheme, id] = (process.env.BILLIT_TO || `0208:${seller.enterprise_number}`).split(':');
  const buyer = { name: 'Sandbox Buyer', enterprise_number: id, vat_number: `BE${id}`, peppol_scheme: scheme, peppol_id: id, street: 'Rue Test 2', postal_code: '1000', city: 'Bruxelles', country: 'BE', type: 'company' };
  const today = new Date().toISOString().slice(0, 10);
  const { xml } = buildUbl({
    type: 'invoice', number: `SANDBOX-${Date.now()}`, issue_date: today, due_date: today, seller, buyer, buyer_reference: 'SANDBOX',
    lines: [{ description: 'Sandbox test', quantity: 1, unit_price: 1, vat_category: 'S', vat_rate: 21 }],
  });
  try {
    const r = await ap.send({}, {}, xml);
    console.log(`✔ Sent. Billit ID: ${r.message_id}`);
    if (r.message_id) {
      const st = await ap.status({}, r.message_id).catch((e) => ({ info: `status not readable: ${e.message}` }));
      console.log(`  Delivery status: ${st.info}`);
    }
  } catch (e) {
    console.error(`✖ Send failed: ${e.message}`);
    if (e.body) console.error('  Response body:', JSON.stringify(e.body).slice(0, 800));
    process.exit(1);
  }
})();
