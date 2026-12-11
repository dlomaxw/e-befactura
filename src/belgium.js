// Belgian-specific rules: identifiers, VAT rates & categories, legal mentions (FR/NL/EN/DE).
// Keep everything that may change with the law in THIS file.
'use strict';

// ---------- Identifiers ----------

const digits = (s) => String(s ?? '').replace(/\D/g, '');

/** Normalise a Belgian enterprise number (KBO/BCE) to 10 digits, or null. Accepts "BE0123.456.789", "0123456789", "123456789". */
function normalizeEnterpriseNumber(input) {
  if (input == null || input === '') return null;
  let d = digits(input);
  if (d.length === 9) d = '0' + d;
  return d.length === 10 ? d : null;
}

/** Mod-97 check used by both the KBO/BCE enterprise number and the BE VAT number. */
function isValidEnterpriseNumber(input) {
  const d = normalizeEnterpriseNumber(input);
  if (!d || !/^[01]/.test(d)) return false;
  const base = Number(d.slice(0, 8));
  const check = Number(d.slice(8));
  return 97 - (base % 97) === check;
}

function formatEnterpriseNumber(input) {
  const d = normalizeEnterpriseNumber(input);
  return d ? `${d.slice(0, 4)}.${d.slice(4, 7)}.${d.slice(7)}` : '';
}

/** "BE0123456789" from any BE enterprise / VAT notation. */
function toBelgianVat(input) {
  const d = normalizeEnterpriseNumber(input);
  return d ? 'BE' + d : null;
}

/** Light check for non-BE EU VAT numbers (format only). */
const EU_VAT_PATTERNS = {
  AT: /^ATU\d{8}$/, BE: /^BE[01]\d{9}$/, BG: /^BG\d{9,10}$/, CY: /^CY\d{8}[A-Z]$/, CZ: /^CZ\d{8,10}$/,
  DE: /^DE\d{9}$/, DK: /^DK\d{8}$/, EE: /^EE\d{9}$/, EL: /^EL\d{9}$/, ES: /^ES[A-Z0-9]\d{7}[A-Z0-9]$/,
  FI: /^FI\d{8}$/, FR: /^FR[A-HJ-NP-Z0-9]{2}\d{9}$/, HR: /^HR\d{11}$/, HU: /^HU\d{8}$/, IE: /^IE\d[A-Z0-9+*]\d{5}[A-Z]{1,2}$/,
  IT: /^IT\d{11}$/, LT: /^LT(\d{9}|\d{12})$/, LU: /^LU\d{8}$/, LV: /^LV\d{11}$/, MT: /^MT\d{8}$/,
  NL: /^NL\d{9}B\d{2}$/, PL: /^PL\d{10}$/, PT: /^PT\d{9}$/, RO: /^RO\d{2,10}$/, SE: /^SE\d{12}$/,
  SI: /^SI\d{8}$/, SK: /^SK\d{10}$/, XI: /^XI(\d{9}|\d{12})$/,
};
function normalizeVat(input) {
  if (!input) return null;
  const v = String(input).toUpperCase().replace(/[\s.\-]/g, '');
  if (/^BE/.test(v) || /^\d{9,10}$/.test(v)) return toBelgianVat(v);
  return v;
}
function isValidVat(input) {
  const v = normalizeVat(input);
  if (!v) return false;
  if (v.startsWith('BE')) return isValidEnterpriseNumber(v);
  const p = EU_VAT_PATTERNS[v.slice(0, 2)];
  return p ? p.test(v) : /^[A-Z]{2}[A-Z0-9]{2,13}$/.test(v);
}

/** IBAN mod-97 check. */
function normalizeIban(input) { return input ? String(input).toUpperCase().replace(/\s/g, '') : ''; }
function isValidIban(input) {
  const iban = normalizeIban(input);
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(iban)) return false;
  if (iban.startsWith('BE') && iban.length !== 16) return false;
  const re = (iban.slice(4) + iban.slice(0, 4)).replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
  let rem = 0;
  for (const ch of re) rem = (rem * 10 + Number(ch)) % 97;
  return rem === 1;
}
function formatIban(input) { return normalizeIban(input).replace(/(.{4})/g, '$1 ').trim(); }

// ---------- Structured communication (+++123/4567/89002+++) ----------

function structuredCommunicationFromBase(base10) {
  const b = digits(base10).padStart(10, '0').slice(-10);
  let check = Number(BigInt(b) % 97n);
  if (check === 0) check = 97;
  const s = b + String(check).padStart(2, '0');
  return `+++${s.slice(0, 3)}/${s.slice(3, 7)}/${s.slice(7)}+++`;
}
function isValidStructuredCommunication(input) {
  const d = digits(input);
  if (d.length !== 12) return false;
  let check = Number(BigInt(d.slice(0, 10)) % 97n);
  if (check === 0) check = 97;
  return check === Number(d.slice(10));
}
/** Deterministic structured communication from year + sequence number (+ optional company prefix). */
function structuredCommunicationFor(year, seq, prefix = 0) {
  const base = String(prefix % 100).padStart(2, '0') + String(year % 100).padStart(2, '0') + String(seq % 1e6).padStart(6, '0');
  return structuredCommunicationFromBase(base);
}

// ---------- VAT ----------

/** Belgian VAT rates (%). Which goods/services fall under which rate changed in 2026; the rate set is unchanged. */
const BE_VAT_RATES = [21, 12, 6, 0];

/**
 * UNCL5305 VAT categories used in Peppol BIS 3.0 + Belgian meaning.
 * exemptionCode = VATEX code put in the UBL; mention = legal text required on the invoice.
 */
const VAT_CATEGORIES = {
  S: { rateRequired: true, exemption: false, label: { fr: 'Taux normal / réduit', nl: 'Normaal / verlaagd tarief', en: 'Standard / reduced rate', de: 'Normal- / ermäßigter Satz' } },
  Z: { rateRequired: false, exemption: false, label: { fr: 'Taux zéro (0 %)', nl: 'Nultarief (0 %)', en: 'Zero rated (0 %)', de: 'Nullsatz (0 %)' } },
  E: { rateRequired: false, exemption: true, label: { fr: 'Exonéré de TVA', nl: 'Vrijgesteld van btw', en: 'Exempt from VAT', de: 'Steuerbefreit' } },
  AE: { rateRequired: false, exemption: true, exemptionCode: 'VATEX-EU-AE', label: { fr: 'Autoliquidation (cocontractant)', nl: 'Verlegging van heffing (medecontractant)', en: 'Reverse charge', de: 'Umkehrung der Steuerschuldnerschaft' } },
  K: { rateRequired: false, exemption: true, exemptionCode: 'VATEX-EU-IC', label: { fr: 'Livraison intracommunautaire', nl: 'Intracommunautaire levering', en: 'Intra-community supply', de: 'Innergemeinschaftliche Lieferung' } },
  G: { rateRequired: false, exemption: true, exemptionCode: 'VATEX-EU-G', label: { fr: 'Exportation hors UE', nl: 'Uitvoer buiten de EU', en: 'Export outside the EU', de: 'Ausfuhr' } },
  O: { rateRequired: false, exemption: true, exemptionCode: 'VATEX-EU-O', label: { fr: 'Hors champ de la TVA', nl: 'Buiten het toepassingsgebied van de btw', en: 'Not subject to VAT', de: 'Nicht steuerbar' } },
};

/**
 * Legal mentions per exemption reason (key). Text is rendered in the CUSTOMER's language.
 * category = VAT category the reason belongs to; code = VATEX code (optional for E).
 */
const EXEMPTION_REASONS = {
  BE_REVERSE_CHARGE: {
    category: 'AE', code: 'VATEX-EU-AE',
    text: {
      fr: 'Autoliquidation – taxe à acquitter par le cocontractant (art. 51, § 2, du Code de la TVA).',
      nl: 'Verlegging van heffing – btw te voldoen door de medecontractant (art. 51, § 2, van het Btw-Wetboek).',
      en: 'Reverse charge – VAT to be paid by the recipient (art. 51, § 2, Belgian VAT Code).',
      de: 'Steuerschuldnerschaft des Leistungsempfängers (Art. 51 § 2 MwSt-Gesetzbuch).',
    },
  },
  BE_REVERSE_CHARGE_CONSTRUCTION: {
    category: 'AE', code: 'VATEX-EU-AE',
    text: {
      fr: 'Autoliquidation – travaux immobiliers, taxe à acquitter par le cocontractant (art. 20 AR n° 1 ; art. 51, § 2, 5°, du Code de la TVA).',
      nl: 'Verlegging van heffing – werk in onroerende staat, btw te voldoen door de medecontractant (art. 20 KB nr. 1; art. 51, § 2, 5°, Btw-Wetboek).',
      en: 'Reverse charge – construction works, VAT due by the recipient (art. 20 RD no. 1; art. 51 § 2, 5°, Belgian VAT Code).',
      de: 'Steuerschuldnerschaft des Leistungsempfängers – Bauleistungen (Art. 20 KE Nr. 1; Art. 51 § 2 Nr. 5 MwSt-GB).',
    },
  },
  EU_REVERSE_CHARGE_SERVICES: {
    category: 'AE', code: 'VATEX-EU-AE',
    text: {
      fr: 'Autoliquidation – article 196 de la directive 2006/112/CE.',
      nl: 'Btw verlegd – artikel 196 van Richtlijn 2006/112/EG.',
      en: 'Reverse charge – Article 196 of Directive 2006/112/EC.',
      de: 'Steuerschuldnerschaft des Leistungsempfängers – Art. 196 Richtlinie 2006/112/EG.',
    },
  },
  EU_INTRA_COMMUNITY_SUPPLY: {
    category: 'K', code: 'VATEX-EU-IC',
    text: {
      fr: 'Livraison intracommunautaire exemptée – article 39bis du Code de la TVA (art. 138 directive 2006/112/CE).',
      nl: 'Vrijgestelde intracommunautaire levering – artikel 39bis van het Btw-Wetboek (art. 138 Richtlijn 2006/112/EG).',
      en: 'Exempt intra-community supply – art. 39bis Belgian VAT Code (art. 138 Directive 2006/112/EC).',
      de: 'Steuerfreie innergemeinschaftliche Lieferung – Art. 39bis MwSt-GB (Art. 138 RL 2006/112/EG).',
    },
  },
  EXPORT: {
    category: 'G', code: 'VATEX-EU-G',
    text: {
      fr: 'Exportation exemptée – article 39 du Code de la TVA.',
      nl: 'Vrijgestelde uitvoer – artikel 39 van het Btw-Wetboek.',
      en: 'Exempt export – art. 39 Belgian VAT Code.',
      de: 'Steuerfreie Ausfuhr – Art. 39 MwSt-GB.',
    },
  },
  SMALL_ENTERPRISE_FRANCHISE: {
    category: 'E', code: null,
    text: {
      fr: 'Petite entreprise soumise au régime de la franchise de la taxe – TVA non applicable (art. 56bis du Code de la TVA).',
      nl: 'Kleine onderneming onderworpen aan de vrijstellingsregeling van belasting – btw niet van toepassing (art. 56bis van het Btw-Wetboek).',
      en: 'Small enterprise under the VAT franchise scheme – VAT not applicable (art. 56bis Belgian VAT Code).',
      de: 'Kleinunternehmen – Steuerbefreiungsregelung, MwSt nicht anwendbar (Art. 56bis MwSt-GB).',
    },
  },
  ART44_EXEMPT: {
    category: 'E', code: null,
    text: {
      fr: 'Exemption de TVA – article 44 du Code de la TVA.',
      nl: 'Vrijstelling van btw – artikel 44 van het Btw-Wetboek.',
      en: 'VAT exempt – art. 44 Belgian VAT Code.',
      de: 'Steuerbefreit – Art. 44 MwSt-GB.',
    },
  },
  OUT_OF_SCOPE: {
    category: 'O', code: 'VATEX-EU-O',
    text: {
      fr: 'Hors du champ d’application de la TVA.',
      nl: 'Buiten het toepassingsgebied van de btw.',
      en: 'Outside the scope of VAT.',
      de: 'Nicht steuerbarer Umsatz.',
    },
  },
};

function defaultReasonFor(category, { franchise = false, buyerCountry = 'BE' } = {}) {
  switch (category) {
    case 'AE': return buyerCountry === 'BE' ? 'BE_REVERSE_CHARGE' : 'EU_REVERSE_CHARGE_SERVICES';
    case 'K': return 'EU_INTRA_COMMUNITY_SUPPLY';
    case 'G': return 'EXPORT';
    case 'E': return franchise ? 'SMALL_ENTERPRISE_FRANCHISE' : 'ART44_EXEMPT';
    case 'O': return 'OUT_OF_SCOPE';
    default: return null;
  }
}

function mentionText(reasonKey, lang) {
  const r = EXEMPTION_REASONS[reasonKey];
  if (!r) return null;
  return r.text[lang] || r.text.fr;
}

// ---------- Peppol identifiers ----------

/** Belgian Peppol participant scheme: 0208 = KBO/BCE enterprise number (preferred), 9925 = BE VAT number (legacy). */
const PEPPOL_SCHEMES = {
  '0208': 'BE – KBO/BCE enterprise number',
  '9925': 'BE – VAT number',
  '0106': 'NL – KvK number',
  '0190': 'NL – OIN',
  '9944': 'NL – VAT number',
  '0009': 'FR – SIRET',
  '9957': 'FR – VAT number',
  '9930': 'DE – VAT number',
  '0088': 'GLN',
  '0060': 'DUNS',
  '9938': 'LU – VAT number',
};

/** Derive the best Peppol participant id for a party. */
function peppolIdFor(party) {
  if (party.peppol_scheme && party.peppol_id) return { scheme: party.peppol_scheme, id: party.peppol_id };
  if ((party.country || 'BE') === 'BE') {
    const ent = normalizeEnterpriseNumber(party.enterprise_number || party.vat_number);
    if (ent) return { scheme: '0208', id: ent };
  }
  return null;
}

// ---------- Mandate ----------

/**
 * Is a structured Peppol e-invoice mandatory for this document? (Belgium, from 1 Jan 2026)
 * Returns 'mandatory' | 'recommended' | 'not_applicable'.
 */
function peppolObligation(customer, company) {
  if (!customer) return 'not_applicable';
  if (customer.type === 'government') return 'mandatory'; // B2G since 1 March 2024
  if (customer.type === 'consumer') return 'not_applicable';
  const domestic = (customer.country || 'BE') === 'BE' && (company?.country || 'BE') === 'BE';
  if (domestic && customer.vat_number && !customer.vat_exempt_art44) return 'mandatory';
  return customer.peppol_id || customer.vat_number ? 'recommended' : 'not_applicable';
}

// ---------- Reference lists ----------

/** UN/ECE Rec. 20 unit codes commonly used in Belgium. */
const UNIT_CODES = {
  C62: { fr: 'pièce', nl: 'stuk', en: 'unit' },
  HUR: { fr: 'heure', nl: 'uur', en: 'hour' },
  DAY: { fr: 'jour', nl: 'dag', en: 'day' },
  MON: { fr: 'mois', nl: 'maand', en: 'month' },
  ANN: { fr: 'an', nl: 'jaar', en: 'year' },
  KGM: { fr: 'kg', nl: 'kg', en: 'kg' },
  MTR: { fr: 'm', nl: 'm', en: 'm' },
  MTK: { fr: 'm²', nl: 'm²', en: 'm²' },
  MTQ: { fr: 'm³', nl: 'm³', en: 'm³' },
  LTR: { fr: 'litre', nl: 'liter', en: 'litre' },
  KMT: { fr: 'km', nl: 'km', en: 'km' },
  KWH: { fr: 'kWh', nl: 'kWh', en: 'kWh' },
  SET: { fr: 'lot', nl: 'set', en: 'set' },
  LS: { fr: 'forfait', nl: 'forfait', en: 'lump sum' },
};

const COUNTRIES = ['BE', 'NL', 'FR', 'DE', 'LU', 'AT', 'BG', 'CY', 'CZ', 'DK', 'EE', 'EL', 'ES', 'FI', 'HR', 'HU', 'IE', 'IT', 'LT', 'LV', 'MT', 'PL', 'PT', 'RO', 'SE', 'SI', 'SK', 'GB', 'CH', 'NO', 'US'];
const EU_COUNTRIES = new Set(['BE', 'NL', 'FR', 'DE', 'LU', 'AT', 'BG', 'CY', 'CZ', 'DK', 'EE', 'EL', 'GR', 'ES', 'FI', 'HR', 'HU', 'IE', 'IT', 'LT', 'LV', 'MT', 'PL', 'PT', 'RO', 'SE', 'SI', 'SK']);
/** UBL uses ISO 3166 (GR) while VAT numbers use EL for Greece. */
const isoCountry = (c) => (c === 'EL' ? 'GR' : c);

module.exports = {
  normalizeEnterpriseNumber, isValidEnterpriseNumber, formatEnterpriseNumber, toBelgianVat,
  normalizeVat, isValidVat, normalizeIban, isValidIban, formatIban,
  structuredCommunicationFromBase, structuredCommunicationFor, isValidStructuredCommunication,
  BE_VAT_RATES, VAT_CATEGORIES, EXEMPTION_REASONS, defaultReasonFor, mentionText,
  PEPPOL_SCHEMES, peppolIdFor, peppolObligation, UNIT_CODES, COUNTRIES, EU_COUNTRIES, isoCountry,
};
