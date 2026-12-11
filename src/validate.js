// Pre-issue validation: EN 16931 business rules (BR-*), Peppol BIS 3.0 rules and Belgian rules.
// Each finding: { rule, level: 'error'|'warning', field, message: {fr, nl, en} }.
'use strict';
const B = require('./belgium');
const { calculate, round2 } = require('./calc');

const M = (fr, nl, en) => ({ fr, nl, en });
const isDate = (s) => {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};

/**
 * Validate an outgoing document before it is issued.
 * @param {object} doc  internal document (with seller & buyer snapshots)
 * @param {object} ctx  { franchise, stage: 'draft'|'issue' }
 */
function validateDocument(doc, ctx = {}) {
  const out = [];
  const err = (rule, field, message) => out.push({ rule, level: 'error', field, message });
  const warn = (rule, field, message) => out.push({ rule, level: 'warning', field, message });
  const s = doc.seller || {};
  const b = doc.buyer || {};
  const issuing = ctx.stage === 'issue';

  // --- Header ---
  if (issuing && !doc.number) err('BR-02', 'number', M('Numéro de facture manquant.', 'Factuurnummer ontbreekt.', 'Invoice number missing.'));
  if (!isDate(doc.issue_date)) err('BR-03', 'issue_date', M('Date de facture invalide.', 'Ongeldige factuurdatum.', 'Invalid issue date.'));
  if ((doc.currency || 'EUR') !== 'EUR') err('BE-CUR', 'currency', M('Seul l’euro est supporté (la TVA belge doit être exprimée en EUR).', 'Alleen euro wordt ondersteund (Belgische btw moet in EUR).', 'Only EUR is supported (Belgian VAT must be expressed in EUR).'));
  if (doc.due_date && !isDate(doc.due_date)) err('BR-CO-25', 'due_date', M('Date d’échéance invalide.', 'Ongeldige vervaldatum.', 'Invalid due date.'));
  if (doc.due_date && isDate(doc.issue_date) && doc.due_date < doc.issue_date) err('PEPPOL-R061', 'due_date', M('L’échéance précède la date de facture.', 'Vervaldatum ligt vóór factuurdatum.', 'Due date is before issue date.'));
  if (doc.type === 'invoice' && !doc.due_date && !doc.payment_terms) err('BR-CO-25', 'due_date', M('Indiquez une date d’échéance ou des conditions de paiement.', 'Geef een vervaldatum of betalingsvoorwaarden op.', 'Provide a due date or payment terms.'));
  if (doc.type === 'credit_note' && !doc.preceding_invoice?.number) warn('BT-25', 'preceding_invoice', M('Référence à la facture d’origine recommandée sur une note de crédit.', 'Verwijzing naar de oorspronkelijke factuur aanbevolen op een creditnota.', 'Reference to the original invoice is recommended on a credit note.'));
  if (doc.structured_communication && !B.isValidStructuredCommunication(doc.structured_communication)) err('BE-OGM', 'structured_communication', M('Communication structurée invalide (contrôle modulo 97).', 'Ongeldige gestructureerde mededeling (modulo 97-controle).', 'Invalid structured communication (mod-97).'));

  // --- Seller ---
  if (!s.name) err('BR-06', 'seller.name', M('Nom du vendeur manquant.', 'Naam van de verkoper ontbreekt.', 'Seller name missing.'));
  if (!s.street || !s.city || !s.postal_code) err('BR-08', 'seller.address', M('Adresse complète du vendeur requise (mention légale).', 'Volledig adres van de verkoper vereist (wettelijke vermelding).', 'Full seller address required (legal mention).'));
  if (!s.country) err('BR-09', 'seller.country', M('Pays du vendeur manquant.', 'Land van de verkoper ontbreekt.', 'Seller country missing.'));
  if ((s.country || 'BE') === 'BE') {
    if (!B.isValidEnterpriseNumber(s.enterprise_number || s.vat_number)) err('BE-KBO', 'seller.enterprise_number', M('Numéro d’entreprise BCE du vendeur invalide.', 'Ondernemingsnummer (KBO) van de verkoper ongeldig.', 'Seller enterprise number (KBO/BCE) invalid.'));
  }
  if (s.vat_number && !B.isValidVat(s.vat_number)) err('BE-VAT', 'seller.vat_number', M('Numéro de TVA du vendeur invalide.', 'Btw-nummer van de verkoper ongeldig.', 'Seller VAT number invalid.'));
  if (!B.peppolIdFor(s)) err('PEPPOL-R020', 'seller.peppol_id', M('Identifiant Peppol du vendeur manquant.', 'Peppol-ID van de verkoper ontbreekt.', 'Seller Peppol endpoint missing.'));
  if (doc.type === 'invoice' && s.iban && !B.isValidIban(s.iban)) err('BE-IBAN', 'seller.iban', M('IBAN invalide.', 'Ongeldig IBAN.', 'Invalid IBAN.'));
  if (doc.type === 'invoice' && !s.iban) warn('BT-84', 'seller.iban', M('Aucun IBAN : le client ne saura pas où payer.', 'Geen IBAN: de klant weet niet waar te betalen.', 'No IBAN: the customer will not know where to pay.'));

  // --- Buyer ---
  if (!b.name) err('BR-07', 'buyer.name', M('Nom du client manquant.', 'Naam van de klant ontbreekt.', 'Buyer name missing.'));
  if (!b.country) err('BR-11', 'buyer.country', M('Pays du client manquant.', 'Land van de klant ontbreekt.', 'Buyer country missing.'));
  if (b.type !== 'consumer' && (!b.street || !b.city || !b.postal_code)) err('BE-ADDR', 'buyer.address', M('Adresse du client requise (mention légale).', 'Adres van de klant vereist (wettelijke vermelding).', 'Buyer address required (legal mention).'));
  if (b.vat_number && !B.isValidVat(b.vat_number)) err('BE-VAT', 'buyer.vat_number', M('Numéro de TVA du client invalide.', 'Btw-nummer van de klant ongeldig.', 'Buyer VAT number invalid.'));
  if (b.enterprise_number && (b.country || 'BE') === 'BE' && !B.isValidEnterpriseNumber(b.enterprise_number)) err('BE-KBO', 'buyer.enterprise_number', M('Numéro d’entreprise du client invalide.', 'Ondernemingsnummer van de klant ongeldig.', 'Buyer enterprise number invalid.'));
  const obligation = B.peppolObligation(b, s);
  if (!B.peppolIdFor(b)) {
    if (obligation === 'mandatory') err('PEPPOL-R010', 'buyer.peppol_id', M('Identifiant Peppol du client requis (facturation électronique obligatoire).', 'Peppol-ID van de klant vereist (e-facturatie verplicht).', 'Buyer Peppol endpoint required (e-invoicing mandatory).'));
    else warn('PEPPOL-R010', 'buyer.peppol_id', M('Pas d’identifiant Peppol : le document ne pourra pas être envoyé via Peppol.', 'Geen Peppol-ID: het document kan niet via Peppol verstuurd worden.', 'No Peppol endpoint: document cannot be sent over Peppol.'));
  }

  // --- Lines ---
  const lines = doc.lines || [];
  if (!lines.length) err('BR-16', 'lines', M('Au moins une ligne est requise.', 'Minstens één lijn vereist.', 'At least one line is required.'));
  lines.forEach((l, i) => {
    const f = `lines[${i}]`;
    if (!l.description || !String(l.description).trim()) err('BR-25', `${f}.description`, M(`Ligne ${i + 1} : description manquante.`, `Lijn ${i + 1}: omschrijving ontbreekt.`, `Line ${i + 1}: description missing.`));
    if (l.quantity === '' || l.quantity == null || !Number.isFinite(Number(l.quantity))) err('BR-22', `${f}.quantity`, M(`Ligne ${i + 1} : quantité invalide.`, `Lijn ${i + 1}: ongeldige hoeveelheid.`, `Line ${i + 1}: invalid quantity.`));
    if (!Number.isFinite(Number(l.unit_price)) || Number(l.unit_price) < 0) err('BR-27', `${f}.unit_price`, M(`Ligne ${i + 1} : prix unitaire invalide (≥ 0).`, `Lijn ${i + 1}: ongeldige eenheidsprijs (≥ 0).`, `Line ${i + 1}: invalid unit price (≥ 0).`));
    if (l.unit_code && !/^[A-Z0-9]{2,3}$/.test(l.unit_code)) err('BR-CL-23', `${f}.unit_code`, M(`Ligne ${i + 1} : code unité invalide.`, `Lijn ${i + 1}: ongeldige eenheidscode.`, `Line ${i + 1}: invalid unit code.`));
    const cat = ctx.franchise ? 'E' : (l.vat_category || 'S');
    if (!B.VAT_CATEGORIES[cat]) err('BR-CL-18', `${f}.vat_category`, M(`Ligne ${i + 1} : catégorie TVA inconnue.`, `Lijn ${i + 1}: onbekende btw-categorie.`, `Line ${i + 1}: unknown VAT category.`));
    if (cat === 'S') {
      const r = Number(l.vat_rate);
      if (!(r > 0)) err('BR-S-05', `${f}.vat_rate`, M(`Ligne ${i + 1} : le taux S doit être > 0.`, `Lijn ${i + 1}: tarief S moet > 0 zijn.`, `Line ${i + 1}: standard-rate VAT must be > 0.`));
      else if (!B.BE_VAT_RATES.includes(r)) warn('BE-RATE', `${f}.vat_rate`, M(`Ligne ${i + 1} : ${r} % n’est pas un taux belge (21/12/6).`, `Lijn ${i + 1}: ${r} % is geen Belgisch tarief (21/12/6).`, `Line ${i + 1}: ${r} % is not a Belgian rate (21/12/6).`));
    }
    if (Number(l.discount_percent) < 0 || Number(l.discount_percent) > 100) err('BE-DISC', `${f}.discount_percent`, M(`Ligne ${i + 1} : remise entre 0 et 100 %.`, `Lijn ${i + 1}: korting tussen 0 en 100 %.`, `Line ${i + 1}: discount must be 0–100 %.`));
  });

  // --- VAT category consistency ---
  const cats = new Set(lines.map((l) => (ctx.franchise ? 'E' : (l.vat_category || 'S'))));
  const sellerVat = B.normalizeVat(s.vat_number);
  const buyerVat = B.normalizeVat(b.vat_number);
  if (['S', 'Z', 'E', 'AE', 'K', 'G'].some((c) => cats.has(c)) && !sellerVat) err('BR-S-02', 'seller.vat_number', M('Numéro de TVA du vendeur requis.', 'Btw-nummer van de verkoper vereist.', 'Seller VAT number required.'));
  if (cats.has('AE') && !buyerVat) err('BR-AE-02', 'buyer.vat_number', M('Autoliquidation : numéro de TVA du client requis.', 'Verlegging: btw-nummer van de klant vereist.', 'Reverse charge: buyer VAT number required.'));
  if (cats.has('K')) {
    if (!buyerVat) err('BR-IC-02', 'buyer.vat_number', M('Livraison intracommunautaire : numéro de TVA du client requis.', 'Intracommunautaire levering: btw-nummer van de klant vereist.', 'Intra-community supply: buyer VAT number required.'));
    if ((b.country || 'BE') === 'BE') err('BE-IC', 'buyer.country', M('Livraison intracommunautaire impossible vers un client belge.', 'Intracommunautaire levering niet mogelijk naar een Belgische klant.', 'Intra-community supply cannot go to a Belgian customer.'));
    else if (!B.EU_COUNTRIES.has(b.country)) err('BE-IC', 'buyer.country', M('Livraison intracommunautaire : le client doit être dans l’UE.', 'Intracommunautaire levering: klant moet in de EU zijn.', 'Intra-community supply: buyer must be in the EU.'));
  }
  if (cats.has('G') && B.EU_COUNTRIES.has(b.country || 'BE')) warn('BE-EXP', 'buyer.country', M('Exportation vers un pays de l’UE : vérifiez la catégorie TVA.', 'Uitvoer naar een EU-land: controleer de btw-categorie.', 'Export to an EU country: check the VAT category.'));
  if (cats.has('O') && cats.size > 1) err('BR-O-11', 'lines', M('La catégorie « hors champ » (O) ne peut pas être combinée avec d’autres catégories.', 'Categorie “buiten toepassingsgebied” (O) kan niet met andere categorieën gecombineerd worden.', 'Category O cannot be combined with other categories.'));
  if (ctx.franchise && lines.some((l) => l.vat_category && l.vat_category !== 'E')) warn('BE-56BIS', 'lines', M('Régime de franchise : toutes les lignes sont facturées sans TVA (catégorie E).', 'Vrijstellingsregeling: alle lijnen zonder btw (categorie E).', 'Franchise scheme: all lines invoiced without VAT (category E).'));

  // --- Totals ---
  const c = calculate(doc, { franchise: ctx.franchise });
  if (doc.type === 'invoice' && c.totals.payable < 0) err('BE-NEG', 'lines', M('Montant négatif : utilisez une note de crédit.', 'Negatief bedrag: gebruik een creditnota.', 'Negative total: issue a credit note instead.'));
  if (doc.type === 'credit_note' && c.totals.payable < 0) err('BE-NEG', 'lines', M('Note de crédit : saisissez des montants positifs.', 'Creditnota: geef positieve bedragen in.', 'Credit note: enter positive amounts.'));
  if (round2(c.totals.prepaid) > round2(c.totals.tax_inclusive)) err('BR-CO-16', 'prepaid_amount', M('L’acompte dépasse le total.', 'Voorschot is hoger dan het totaal.', 'Prepaid amount exceeds total.'));

  return { ok: !out.some((x) => x.level === 'error'), errors: out.filter((x) => x.level === 'error'), warnings: out.filter((x) => x.level === 'warning'), obligation, calc: c };
}

/** Sanity checks on a received (parsed) document. Never blocks reception; produces findings for the user. */
function validateInbound(p, company) {
  const out = [];
  const add = (level, rule, message) => out.push({ rule, level, message });
  if (!p.customization_id?.includes('urn:cen.eu:en16931:2017')) add('warning', 'BT-24', M('Document non déclaré conforme EN 16931.', 'Document niet als EN 16931-conform aangegeven.', 'Document not declared EN 16931 compliant.'));
  if (!p.number) add('error', 'BR-02', M('Numéro de facture manquant.', 'Factuurnummer ontbreekt.', 'Invoice number missing.'));
  if (!p.issue_date) add('error', 'BR-03', M('Date de facture manquante.', 'Factuurdatum ontbreekt.', 'Issue date missing.'));
  if (!p.seller?.name) add('error', 'BR-06', M('Nom du fournisseur manquant.', 'Naam van de leverancier ontbreekt.', 'Supplier name missing.'));
  if (p.seller?.vat_number && !B.isValidVat(p.seller.vat_number)) add('warning', 'BE-VAT', M('Numéro de TVA du fournisseur invalide.', 'Btw-nummer van de leverancier ongeldig.', 'Supplier VAT number invalid.'));
  const lineSum = round2(p.lines.reduce((s, l) => s + (l.net_amount || 0), 0));
  if (p.totals.line_total != null && Math.abs(lineSum - p.totals.line_total) > 0.01) add('error', 'BR-CO-10', M('La somme des lignes ne correspond pas au total.', 'Som van de lijnen komt niet overeen met het totaal.', 'Sum of lines does not match total.'));
  const taxSum = round2(p.breakdown.reduce((s, x) => s + (x.tax_amount || 0), 0));
  if (Math.abs(taxSum - (p.totals.tax_total || 0)) > 0.01) add('error', 'BR-CO-14', M('Le total TVA ne correspond pas au détail.', 'Btw-totaal komt niet overeen met de uitsplitsing.', 'VAT total does not match breakdown.'));
  if (p.totals.tax_exclusive != null && p.totals.tax_inclusive != null && Math.abs(round2(p.totals.tax_exclusive + (p.totals.tax_total || 0)) - p.totals.tax_inclusive) > 0.01) add('error', 'BR-CO-15', M('Total TVAC incohérent.', 'Totaal incl. btw klopt niet.', 'Tax-inclusive total inconsistent.'));
  if (company) {
    const mine = B.normalizeEnterpriseNumber(company.enterprise_number);
    const theirs = B.normalizeEnterpriseNumber(p.buyer?.enterprise_number || p.buyer?.vat_number || (p.buyer?.peppol_scheme === '0208' ? p.buyer.peppol_id : null));
    if (mine && theirs && mine !== theirs) add('warning', 'BE-BUYER', M('Cette facture n’est pas adressée à votre entreprise.', 'Deze factuur is niet aan uw onderneming gericht.', 'This invoice is not addressed to your company.'));
  }
  if (p.payment?.payment_id && /^\+\+\+|\*\*\*/.test(p.payment.payment_id) && !B.isValidStructuredCommunication(p.payment.payment_id)) add('warning', 'BE-OGM', M('Communication structurée invalide.', 'Ongeldige gestructureerde mededeling.', 'Invalid structured communication.'));
  if (p.payment?.iban && !B.isValidIban(p.payment.iban)) add('warning', 'BE-IBAN', M('IBAN du fournisseur invalide — vérifiez avant de payer.', 'IBAN van de leverancier ongeldig — controleer vóór betaling.', 'Supplier IBAN invalid — check before paying.'));
  return { ok: !out.some((x) => x.level === 'error'), errors: out.filter((x) => x.level === 'error'), warnings: out.filter((x) => x.level === 'warning') };
}

module.exports = { validateDocument, validateInbound };
