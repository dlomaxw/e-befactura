// Creates a demo company (FR) + customers (NL/FR) + products, and prints an API key.
// Usage: npm run seed      (uses DATA_DIR or ./data)
'use strict';
const path = require('node:path');
const { openDb } = require('../src/db');
const { createService } = require('../src/service');
const { createAuth } = require('../src/auth');

const dataDir = path.resolve(process.env.DATA_DIR || 'data');
const db = openDb(path.join(dataDir, 'invoices.db'));
const svc = createService(db, { dataDir });

const co = svc.companies.create({
  name: 'Atelier Démo SRL', enterprise_number: '0403.170.701', vat_number: 'BE0403170701',
  street: 'Rue de la Loi 16', postal_code: '1000', city: 'Bruxelles', country: 'BE', language: 'fr',
  email: 'facturation@example.be', iban: 'BE68 5390 0754 7034', bic: 'GKCCBEBB',
});
svc.customers.create(co.id, { name: 'Klant Demo BV', vat_number: 'BE0202239951', street: 'Meir 1', postal_code: '2000', city: 'Antwerpen', language: 'nl', email: 'boekhouding@example.be' });
svc.customers.create(co.id, { name: 'Client Démo SA', vat_number: 'BE0207437468', street: 'Place Saint-Lambert 1', postal_code: '4000', city: 'Liège', language: 'fr' });
svc.customers.create(co.id, { name: 'Voorbeeld BV (NL)', vat_number: 'NL123456789B01', street: 'Damrak 1', postal_code: '1012 LG', city: 'Amsterdam', country: 'NL', language: 'nl', peppol_scheme: '9944', peppol_id: 'NL123456789B01' });
svc.customers.create(co.id, { type: 'consumer', name: 'Jean Dupont', street: 'Rue Haute 5', postal_code: '1000', city: 'Bruxelles', language: 'fr' });
svc.products.create(co.id, { sku: 'CONS-H', name: 'Consultance / Consultancy', unit_code: 'HUR', unit_price: 95, vat_category: 'S', vat_rate: 21 });
svc.products.create(co.id, { sku: 'BOOK', name: 'Livre / Boek', unit_code: 'C62', unit_price: 29.9, vat_category: 'S', vat_rate: 6 });
svc.products.create(co.id, { sku: 'RENO', name: 'Travaux de rénovation / Renovatiewerken', unit_code: 'LS', unit_price: 1500, vat_category: 'AE', vat_rate: 0 });
const key = svc.apiKeys.create(co.id, 'demo');
// Demo owner login for the web UI (test credentials for this local demo only).
const auth = createAuth(db, svc);
const demo = { email: 'demo@atelier-demo.be', password: 'Demo-Peppol-2027' };
auth._addMember(co.id, { email: demo.email, name: 'Démo', role: 'owner', language: 'fr' });
db.prepare("UPDATE users SET password_hash = ?, must_change_password = 0 WHERE email = ?").run(require('../src/auth').hashPassword(demo.password), demo.email);
console.log(`Demo company #${co.id} created.\n  Web login: ${demo.email} / ${demo.password}\n  API key (shown once): ${key.key}`);
db.close();
