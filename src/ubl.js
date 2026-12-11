// Peppol BIS Billing 3.0 (UBL 2.1, EN 16931) — Invoice & CreditNote generator and inbound parser.
'use strict';
const { el, toXml, parse, find, findAll, text, attr } = require('./xml');
const { calculate, round2 } = require('./calc');
const B = require('./belgium');

const CUSTOMIZATION_ID = 'urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0';
const PROFILE_ID = 'urn:fdc:peppol.eu:2017:poacc:billing:01:1.0';
const NS = {
  invoice: 'urn:oasis:names:specification:ubl:schema:xsd:Invoice-2',
  credit_note: 'urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2',
  cac: 'urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2',
  cbc: 'urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2',
};

const money = (name, v, cur) => el(name, { currencyID: cur }, round2(v).toFixed(2));
const qty = (v) => { const s = String(Number(v)); return s.includes('e') ? Number(v).toFixed(6) : s; };
const price = (v) => { const n = Number(v); return Number.isInteger(n * 100) ? n.toFixed(2) : String(Number(n.toFixed(6))); };

function party(p, { isSeller, omitVat }) {
  const pid = B.peppolIdFor(p);
  const ent = B.normalizeEnterpriseNumber(p.enterprise_number);
  const vat = B.normalizeVat(p.vat_number);
  const country = B.isoCountry(p.country || 'BE');
  return el('cac:Party',
    pid && el('cbc:EndpointID', { schemeID: pid.scheme }, pid.id),
    (ent && country === 'BE') && el('cac:PartyIdentification', el('cbc:ID', { schemeID: '0208' }, ent)),
    p.trade_name && el('cac:PartyName', el('cbc:Name', p.trade_name)),
    el('cac:PostalAddress',
      p.street && el('cbc:StreetName', p.street),
      p.street2 && el('cbc:AdditionalStreetName', p.street2),
      p.city && el('cbc:CityName', p.city),
      p.postal_code && el('cbc:PostalZone', p.postal_code),
      el('cac:Country', el('cbc:IdentificationCode', country))),
    (vat && !omitVat) && el('cac:PartyTaxScheme', el('cbc:CompanyID', vat), el('cac:TaxScheme', el('cbc:ID', 'VAT'))),
    el('cac:PartyLegalEntity',
      el('cbc:RegistrationName', p.name),
      (ent && country === 'BE') && el('cbc:CompanyID', { schemeID: '0208' }, ent),
      isSeller && p.legal_form_info && el('cbc:CompanyLegalForm', p.legal_form_info)),
    (p.contact_name || p.phone || p.email) && el('cac:Contact',
      p.contact_name && el('cbc:Name', p.contact_name),
      p.phone && el('cbc:Telephone', p.phone),
      p.email && el('cbc:ElectronicMail', p.email)));
}

function taxCategory(tag, category, rate, reasonCode, reasonText) {
  return el(tag,
    el('cbc:ID', category),
    category !== 'O' && el('cbc:Percent', String(Number(rate))),
    reasonCode && el('cbc:TaxExemptionReasonCode', reasonCode),
    reasonText && el('cbc:TaxExemptionReason', reasonText),
    el('cac:TaxScheme', el('cbc:ID', 'VAT')));
}

/**
 * Build Peppol UBL from an internal document.
 * @returns {{xml:string, calc:object}}
 */
function buildUbl(doc, { franchise = false } = {}) {
  const isCN = doc.type === 'credit_note';
  const cur = doc.currency || 'EUR';
  const c = calculate(doc, { franchise });
  const onlyO = c.breakdown.length > 0 && c.breakdown.every((b) => b.category === 'O');
  const lang = doc.language || doc.buyer?.language || 'fr';
  const hasK = c.breakdown.some((b) => b.category === 'K');
  const P = isCN ? 'CreditNote' : 'Invoice';
  const notes = [doc.note, ...(doc.extra_notes || [])].filter(Boolean);

  const paymentMeans = (!isCN || doc.refund_iban) && (doc.seller.iban || doc.refund_iban) && el('cac:PaymentMeans',
    el('cbc:PaymentMeansCode', { name: 'Credit transfer' }, '30'),
    isCN && doc.due_date && el('cbc:PaymentDueDate', doc.due_date),
    doc.structured_communication && el('cbc:PaymentID', doc.structured_communication),
    el('cac:PayeeFinancialAccount',
      el('cbc:ID', B.normalizeIban(isCN && doc.refund_iban ? doc.refund_iban : doc.seller.iban)),
      el('cbc:Name', doc.seller.name),
      !isCN && doc.seller.bic && el('cac:FinancialInstitutionBranch', el('cbc:ID', doc.seller.bic))));

  const lineNodes = c.lines.map((l) => el(`cac:${P}Line`,
    el('cbc:ID', String(l.line_no)),
    l.note && el('cbc:Note', l.note),
    el(isCN ? 'cbc:CreditedQuantity' : 'cbc:InvoicedQuantity', { unitCode: l.unit_code }, qty(l.quantity)),
    money('cbc:LineExtensionAmount', l.net_amount, cur),
    l.accounting_cost && el('cbc:AccountingCost', l.accounting_cost),
    (l.period_start || l.period_end) && el('cac:InvoicePeriod', l.period_start && el('cbc:StartDate', l.period_start), l.period_end && el('cbc:EndDate', l.period_end)),
    l.order_line_ref && el('cac:OrderLineReference', el('cbc:LineID', l.order_line_ref)),
    l.allowance_amount ? el('cac:AllowanceCharge',
      el('cbc:ChargeIndicator', 'false'),
      el('cbc:AllowanceChargeReasonCode', '95'),
      el('cbc:AllowanceChargeReason', { fr: 'Remise', nl: 'Korting', en: 'Discount', de: 'Rabatt' }[lang] || 'Discount'),
      el('cbc:MultiplierFactorNumeric', String(l.discount_percent)),
      money('cbc:Amount', l.allowance_amount, cur),
      money('cbc:BaseAmount', l.gross_amount, cur)) : null,
    el('cac:Item',
      l.item_description && el('cbc:Description', l.item_description),
      el('cbc:Name', (l.description || '').slice(0, 200) || '-'),
      l.seller_item_id && el('cac:SellersItemIdentification', el('cbc:ID', l.seller_item_id)),
      taxCategory('cac:ClassifiedTaxCategory', l.vat_category, l.vat_rate)),
    el('cac:Price', el('cbc:PriceAmount', { currencyID: cur }, price(l.unit_price)))));

  const root = el(P, { xmlns: NS[doc.type] || NS.invoice, 'xmlns:cac': NS.cac, 'xmlns:cbc': NS.cbc },
    el('cbc:CustomizationID', CUSTOMIZATION_ID),
    el('cbc:ProfileID', PROFILE_ID),
    el('cbc:ID', doc.number),
    el('cbc:IssueDate', doc.issue_date),
    !isCN && doc.due_date && el('cbc:DueDate', doc.due_date),
    el(isCN ? 'cbc:CreditNoteTypeCode' : 'cbc:InvoiceTypeCode', isCN ? '381' : '380'),
    notes.map((n) => el('cbc:Note', n)),
    el('cbc:DocumentCurrencyCode', cur),
    doc.accounting_cost && el('cbc:AccountingCost', doc.accounting_cost),
    el('cbc:BuyerReference', doc.buyer_reference || doc.order_reference || doc.number),
    (doc.period_start || doc.period_end) && el('cac:InvoicePeriod', doc.period_start && el('cbc:StartDate', doc.period_start), doc.period_end && el('cbc:EndDate', doc.period_end)),
    doc.order_reference && el('cac:OrderReference', el('cbc:ID', doc.order_reference)),
    doc.preceding_invoice?.number && el('cac:BillingReference', el('cac:InvoiceDocumentReference',
      el('cbc:ID', doc.preceding_invoice.number),
      doc.preceding_invoice.issue_date && el('cbc:IssueDate', doc.preceding_invoice.issue_date))),
    doc.contract_reference && el('cac:ContractDocumentReference', el('cbc:ID', doc.contract_reference)),
    (doc.attachments || []).map((a, i) => el('cac:AdditionalDocumentReference',
      el('cbc:ID', a.id || `ATT-${i + 1}`),
      a.description && el('cbc:DocumentDescription', a.description),
      el('cac:Attachment', el('cbc:EmbeddedDocumentBinaryObject', { mimeCode: a.mime || 'application/pdf', filename: a.filename || `document-${i + 1}.pdf` }, a.base64)))),
    el('cac:AccountingSupplierParty', party(doc.seller, { isSeller: true, omitVat: onlyO })),
    el('cac:AccountingCustomerParty', party(doc.buyer, { isSeller: false, omitVat: onlyO })),
    el('cac:Delivery',
      el('cbc:ActualDeliveryDate', doc.delivery_date || doc.issue_date),
      (hasK || doc.delivery_country) && el('cac:DeliveryLocation', el('cac:Address', el('cac:Country', el('cbc:IdentificationCode', B.isoCountry(doc.delivery_country || doc.buyer.country || 'BE')))))),
    paymentMeans,
    el('cac:PaymentTerms', el('cbc:Note', doc.payment_terms || defaultTerms(doc, lang))),
    el('cac:TaxTotal',
      money('cbc:TaxAmount', c.totals.tax_total, cur),
      c.breakdown.map((b) => el('cac:TaxSubtotal',
        money('cbc:TaxableAmount', b.taxable_amount, cur),
        money('cbc:TaxAmount', b.tax_amount, cur),
        taxCategory('cac:TaxCategory', b.category, b.rate, b.exemption_code, b.exemption_text)))),
    el('cac:LegalMonetaryTotal',
      money('cbc:LineExtensionAmount', c.totals.line_total, cur),
      money('cbc:TaxExclusiveAmount', c.totals.tax_exclusive, cur),
      money('cbc:TaxInclusiveAmount', c.totals.tax_inclusive, cur),
      c.totals.prepaid ? money('cbc:PrepaidAmount', c.totals.prepaid, cur) : null,
      money('cbc:PayableAmount', c.totals.payable, cur)),
    lineNodes);

  return { xml: toXml(root), calc: c };
}

function defaultTerms(doc, lang) {
  if (doc.type === 'credit_note') {
    return { fr: 'Note de crédit', nl: 'Creditnota', en: 'Credit note', de: 'Gutschrift' }[lang] || 'Credit note';
  }
  const d = doc.due_date || '';
  return {
    fr: `Payable au plus tard le ${d}`,
    nl: `Te betalen uiterlijk op ${d}`,
    en: `Payable by ${d}`,
    de: `Zahlbar bis ${d}`,
  }[lang] || `Payable by ${d}`;
}

// ---------- Inbound parsing ----------

function parseParty(p) {
  if (!p) return {};
  const endpoint = find(p, 'EndpointID');
  const vat = findAll(p, 'PartyTaxScheme').find((t) => text(t, 'TaxScheme/ID') === 'VAT');
  const legalId = find(p, 'PartyLegalEntity/CompanyID');
  return {
    name: text(p, 'PartyLegalEntity/RegistrationName') || text(p, 'PartyName/Name'),
    trade_name: text(p, 'PartyName/Name'),
    vat_number: vat ? text(vat, 'CompanyID') : null,
    enterprise_number: legalId && (legalId.attrs.schemeID === '0208' || !legalId.attrs.schemeID) ? text(legalId) : null,
    peppol_scheme: endpoint?.attrs?.schemeID || null,
    peppol_id: endpoint ? text(endpoint) : null,
    street: text(p, 'PostalAddress/StreetName'),
    city: text(p, 'PostalAddress/CityName'),
    postal_code: text(p, 'PostalAddress/PostalZone'),
    country: text(p, 'PostalAddress/Country/IdentificationCode'),
    email: text(p, 'Contact/ElectronicMail'),
    phone: text(p, 'Contact/Telephone'),
  };
}

const n = (v) => (v == null ? null : Number(v));

/** Parse an inbound UBL Invoice/CreditNote (Peppol BIS 3.0, also tolerant to other EN 16931 UBL CIUS). */
function parseUbl(xmlString) {
  let root = parse(xmlString);
  // Unwrap SBDH (StandardBusinessDocument) envelopes if present.
  if (root.name === 'StandardBusinessDocument') {
    root = root.children.find((c) => ['Invoice', 'CreditNote', 'ApplicationResponse'].includes(c.name));
    if (!root) throw new Error('No Invoice/CreditNote/ApplicationResponse inside StandardBusinessDocument');
  }
  if (root.name === 'ApplicationResponse') return parseApplicationResponse(root);
  if (root.name !== 'Invoice' && root.name !== 'CreditNote') throw new Error(`Unsupported document type: ${root.name}`);
  const isCN = root.name === 'CreditNote';
  const lineTag = isCN ? 'CreditNoteLine' : 'InvoiceLine';
  const cur = text(root, 'DocumentCurrencyCode') || 'EUR';
  const taxTotal = findAll(root, 'TaxTotal').find((t) => attr(t, 'TaxAmount', 'currencyID') === cur) || find(root, 'TaxTotal');
  const pm = find(root, 'PaymentMeans');
  const attachments = findAll(root, 'AdditionalDocumentReference').map((r) => {
    const bin = find(r, 'Attachment/EmbeddedDocumentBinaryObject');
    return {
      id: text(r, 'ID'),
      description: text(r, 'DocumentDescription'),
      filename: bin?.attrs?.filename || null,
      mime: bin?.attrs?.mimeCode || null,
      base64: bin ? (bin.text || '').replace(/\s/g, '') : null,
      url: text(r, 'Attachment/ExternalReference/URI'),
    };
  }).filter((a) => a.base64 || a.url);

  return {
    type: isCN ? 'credit_note' : 'invoice',
    customization_id: text(root, 'CustomizationID'),
    profile_id: text(root, 'ProfileID'),
    number: text(root, 'ID'),
    issue_date: text(root, 'IssueDate'),
    due_date: text(root, 'DueDate') || text(root, 'PaymentMeans/PaymentDueDate'),
    type_code: text(root, isCN ? 'CreditNoteTypeCode' : 'InvoiceTypeCode'),
    note: findAll(root, 'Note').map((x) => text(x)).filter(Boolean).join('\n') || null,
    currency: cur,
    buyer_reference: text(root, 'BuyerReference'),
    order_reference: text(root, 'OrderReference/ID'),
    preceding_invoice: text(root, 'BillingReference/InvoiceDocumentReference/ID')
      ? { number: text(root, 'BillingReference/InvoiceDocumentReference/ID'), issue_date: text(root, 'BillingReference/InvoiceDocumentReference/IssueDate') }
      : null,
    seller: parseParty(find(root, 'AccountingSupplierParty/Party')),
    buyer: parseParty(find(root, 'AccountingCustomerParty/Party')),
    delivery_date: text(root, 'Delivery/ActualDeliveryDate'),
    payment: pm ? {
      means_code: text(pm, 'PaymentMeansCode'),
      payment_id: text(pm, 'PaymentID'),
      iban: text(pm, 'PayeeFinancialAccount/ID'),
      bic: text(pm, 'PayeeFinancialAccount/FinancialInstitutionBranch/ID'),
    } : null,
    payment_terms: text(root, 'PaymentTerms/Note'),
    breakdown: taxTotal ? findAll(taxTotal, 'TaxSubtotal').map((s) => ({
      category: text(s, 'TaxCategory/ID'),
      rate: n(text(s, 'TaxCategory/Percent')) ?? 0,
      taxable_amount: n(text(s, 'TaxableAmount')),
      tax_amount: n(text(s, 'TaxAmount')),
      exemption_code: text(s, 'TaxCategory/TaxExemptionReasonCode'),
      exemption_text: text(s, 'TaxCategory/TaxExemptionReason'),
    })) : [],
    totals: {
      line_total: n(text(root, 'LegalMonetaryTotal/LineExtensionAmount')),
      tax_exclusive: n(text(root, 'LegalMonetaryTotal/TaxExclusiveAmount')),
      tax_total: taxTotal ? n(text(taxTotal, 'TaxAmount')) : 0,
      tax_inclusive: n(text(root, 'LegalMonetaryTotal/TaxInclusiveAmount')),
      prepaid: n(text(root, 'LegalMonetaryTotal/PrepaidAmount')) || 0,
      payable: n(text(root, 'LegalMonetaryTotal/PayableAmount')),
    },
    lines: findAll(root, lineTag).map((l, i) => ({
      line_no: Number(text(l, 'ID')) || i + 1,
      description: text(l, 'Item/Name'),
      item_description: text(l, 'Item/Description'),
      quantity: n(text(l, isCN ? 'CreditedQuantity' : 'InvoicedQuantity')),
      unit_code: attr(l, isCN ? 'CreditedQuantity' : 'InvoicedQuantity', 'unitCode'),
      unit_price: n(text(l, 'Price/PriceAmount')),
      net_amount: n(text(l, 'LineExtensionAmount')),
      vat_category: text(l, 'Item/ClassifiedTaxCategory/ID'),
      vat_rate: n(text(l, 'Item/ClassifiedTaxCategory/Percent')) ?? 0,
    })),
    attachments,
  };
}

/**
 * Peppol Invoice Response (BIS 63, "IMR"): the buyer's status on an invoice we sent.
 * Codes (UNCL4343 subset): AB received, IP in process, UQ under query, CA conditionally accepted, RE rejected, AP accepted, PD paid.
 */
const RESPONSE_CODES = { AB: 'received', IP: 'in_process', UQ: 'under_query', CA: 'conditionally_accepted', RE: 'rejected', AP: 'accepted', PD: 'paid' };
function parseApplicationResponse(root) {
  const dr = find(root, 'DocumentResponse');
  const code = text(dr, 'Response/ResponseCode');
  return {
    type: 'response',
    id: text(root, 'ID'),
    issue_date: text(root, 'IssueDate'),
    referenced_number: text(dr, 'DocumentReference/ID'),
    code, status: RESPONSE_CODES[code] || code,
    note: findAll(dr, 'Response/Status').map((s) => [text(s, 'StatusReasonCode'), text(s, 'StatusReason')].filter(Boolean).join(' ')).filter(Boolean).join('; ') || text(dr, 'Response/Description') || null,
    sender: parseParty(find(root, 'SenderParty')),
  };
}

module.exports = { buildUbl, parseUbl, CUSTOMIZATION_ID, PROFILE_ID, RESPONSE_CODES };
