'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const B = require('../src/belgium');
const { calculate } = require('../src/calc');
const { buildUbl, parseUbl } = require('../src/ubl');
const { validateDocument, validateInbound } = require('../src/validate');
const { parse } = require('../src/xml');

// 0403.170.701 is a real, valid KBO number (used here only as a checksum example).
const seller = {
  name: 'Atelier Demo SRL', enterprise_number: '0403170701', vat_number: 'BE0403170701', street: 'Rue de la Loi 16',
  city: 'Bruxelles', postal_code: '1000', country: 'BE', iban: 'BE68539007547034', bic: 'GKCCBEBB', email: 'facturation@example.be',
};
const buyer = {
  name: 'Klant Demo BV', enterprise_number: '0202239951', vat_number: 'BE0202239951', street: 'Meir 1', city: 'Antwerpen',
  postal_code: '2000', country: 'BE', language: 'nl', type: 'company',
};

test('enterprise / VAT / IBAN / OGM checks', () => {
  assert.ok(B.isValidEnterpriseNumber('0403.170.701'));
  assert.ok(B.isValidEnterpriseNumber('BE 0202.239.951'));
  assert.ok(!B.isValidEnterpriseNumber('0403170702'));
  assert.equal(B.toBelgianVat('403170701'), 'BE0403170701');
  assert.ok(B.isValidVat('NL123456789B01'));
  assert.ok(B.isValidIban('BE68 5390 0754 7034'));
  assert.ok(!B.isValidIban('BE68539007547035'));
  const ogm = B.structuredCommunicationFor(2027, 42, 1);
  assert.match(ogm, /^\+\+\+\d{3}\/\d{4}\/\d{5}\+\+\+$/);
  assert.ok(B.isValidStructuredCommunication(ogm));
  assert.ok(B.isValidStructuredCommunication('+++090/9337/55493+++'));
});

test('EN 16931 totals with mixed rates and discount', () => {
  const c = calculate({
    lines: [
      { quantity: 3, unit_price: 19.99, vat_category: 'S', vat_rate: 21 },
      { quantity: 1.5, unit_price: 80, discount_percent: 10, vat_category: 'S', vat_rate: 6 },
      { quantity: 2, unit_price: 0.335, vat_category: 'S', vat_rate: 21 },
    ],
  });
  assert.equal(c.lines[0].net_amount, 59.97);
  assert.equal(c.lines[1].net_amount, 108);
  assert.equal(c.lines[2].net_amount, 0.67);
  assert.equal(c.totals.line_total, 168.64);
  const b21 = c.breakdown.find((b) => b.rate === 21);
  assert.equal(b21.taxable_amount, 60.64);
  assert.equal(b21.tax_amount, 12.73);
  assert.equal(c.totals.tax_total, 12.73 + 6.48);
  assert.equal(c.totals.payable, 168.64 + 19.21);
});

test('UBL invoice round-trip + validation', () => {
  const doc = {
    type: 'invoice', number: 'F2027-000001', issue_date: '2027-01-15', due_date: '2027-02-14', currency: 'EUR', language: 'nl',
    structured_communication: B.structuredCommunicationFor(2027, 1), seller, buyer,
    lines: [{ description: 'Consultance', quantity: 8, unit_code: 'HUR', unit_price: 95, vat_category: 'S', vat_rate: 21 }],
  };
  const v = validateDocument(doc, { stage: 'issue' });
  assert.deepEqual(v.errors, []);
  assert.equal(v.obligation, 'mandatory');
  const { xml } = buildUbl(doc);
  assert.match(xml, /<cbc:EndpointID schemeID="0208">0202239951<\/cbc:EndpointID>/);
  assert.match(xml, /<cbc:PayableAmount currencyID="EUR">919.60<\/cbc:PayableAmount>/);
  const p = parseUbl(xml);
  assert.equal(p.number, 'F2027-000001');
  assert.equal(p.totals.payable, 919.6);
  assert.equal(p.seller.peppol_id, '0403170701');
  assert.equal(validateInbound(p).errors.length, 0);
});

test('reverse charge puts bilingual legal mention in UBL', () => {
  const doc = {
    type: 'invoice', number: 'F1', issue_date: '2027-03-01', due_date: '2027-03-31', seller, buyer: { ...buyer, language: 'fr' },
    lines: [{ description: 'Travaux de rénovation', quantity: 1, unit_price: 1000, vat_category: 'AE', exemption_reason: 'BE_REVERSE_CHARGE_CONSTRUCTION' }],
  };
  assert.equal(validateDocument(doc, { stage: 'issue' }).errors.length, 0);
  const { xml } = buildUbl(doc);
  assert.match(xml, /<cbc:TaxExemptionReasonCode>VATEX-EU-AE<\/cbc:TaxExemptionReasonCode>/);
  assert.match(xml, /Autoliquidation – travaux immobiliers/);
});

test('credit note uses CreditNote root and BillingReference', () => {
  const { xml } = buildUbl({
    type: 'credit_note', number: 'NC1', issue_date: '2027-03-02', seller, buyer,
    preceding_invoice: { number: 'F1', issue_date: '2027-03-01' },
    lines: [{ description: 'Retour', quantity: 1, unit_price: 50, vat_category: 'S', vat_rate: 21 }],
  });
  assert.match(xml, /<CreditNote xmlns="urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2"/);
  assert.match(xml, /<cbc:CreditedQuantity unitCode="C62">1<\/cbc:CreditedQuantity>/);
  assert.equal(parseUbl(xml).preceding_invoice.number, 'F1');
});

test('validation catches Belgian errors', () => {
  const v = validateDocument({
    type: 'invoice', issue_date: '2027-01-01', seller: { ...seller, enterprise_number: '0403170702', vat_number: '' },
    buyer: { ...buyer, enterprise_number: '', vat_number: 'BE0202239951' },
    lines: [{ description: '', quantity: 1, unit_price: 10, vat_category: 'S', vat_rate: 0 }],
  }, { stage: 'issue' });
  const rules = v.errors.map((e) => e.rule);
  for (const r of ['BR-02', 'BR-CO-25', 'BE-KBO', 'BR-25', 'BR-S-05', 'BR-S-02']) assert.ok(rules.includes(r), r);
});

test('XML parser rejects DOCTYPE (XXE protection)', () => {
  assert.throws(() => parse('<!DOCTYPE x [<!ENTITY a "b">]><x>&a;</x>'));
});
