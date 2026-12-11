// EN 16931 calculation model: line net amounts, VAT breakdown, document totals.
// All money is computed in integer cents to avoid floating point drift.
'use strict';
const { VAT_CATEGORIES, EXEMPTION_REASONS, defaultReasonFor, mentionText } = require('./belgium');

/** Round half away from zero to 2 decimals, working through a decimal string to avoid 1.005 issues. */
function round2(x) {
  const n = Number(x);
  if (!Number.isFinite(n)) return 0;
  const sign = n < 0 ? -1 : 1;
  const cents = Math.round(Number((Math.abs(n) * 100).toPrecision(15)) + 1e-9);
  return (sign * cents) / 100;
}
const toCents = (x) => Math.round(round2(x) * 100);
const fromCents = (c) => c / 100;
const num = (x, d = 0) => (x === '' || x == null || !Number.isFinite(Number(x)) ? d : Number(x));

/**
 * @param {object} doc  { lines:[{quantity, unit_price, discount_percent, vat_category, vat_rate, exemption_reason}], prepaid_amount, language, buyer }
 * @param {object} opts { franchise:boolean }
 */
function calculate(doc, opts = {}) {
  const lang = doc.language || doc.buyer?.language || 'fr';
  const buyerCountry = doc.buyer?.country || 'BE';
  const lines = (doc.lines || []).map((l, i) => {
    const quantity = num(l.quantity, 0);
    const unitPrice = num(l.unit_price, 0);
    const discountPct = num(l.discount_percent, 0);
    let category = (l.vat_category || 'S').toUpperCase();
    if (opts.franchise) category = 'E';
    const rate = VAT_CATEGORIES[category]?.rateRequired ? num(l.vat_rate, 21) : 0;
    const grossC = toCents(quantity * unitPrice);
    const allowanceC = discountPct ? toCents((grossC / 100) * discountPct / 100) : 0;
    const netC = grossC - allowanceC;
    const reason = VAT_CATEGORIES[category]?.exemption
      ? (l.exemption_reason && EXEMPTION_REASONS[l.exemption_reason]?.category === category
        ? l.exemption_reason
        : defaultReasonFor(category, { franchise: !!opts.franchise, buyerCountry }))
      : null;
    return {
      ...l,
      line_no: i + 1,
      quantity, unit_price: unitPrice, discount_percent: discountPct,
      unit_code: l.unit_code || 'C62',
      vat_category: category, vat_rate: rate, exemption_reason: reason,
      gross_amount: fromCents(grossC), allowance_amount: fromCents(allowanceC), net_amount: fromCents(netC),
      _netC: netC,
    };
  });

  // VAT breakdown: one group per (category, rate)
  const groups = new Map();
  for (const l of lines) {
    const key = `${l.vat_category}|${l.vat_rate}`;
    if (!groups.has(key)) groups.set(key, { category: l.vat_category, rate: l.vat_rate, taxableC: 0, reason: l.exemption_reason });
    groups.get(key).taxableC += l._netC;
  }
  const breakdown = [...groups.values()].map((g) => {
    const taxC = toCents((g.taxableC / 100) * g.rate / 100);
    const r = g.reason ? EXEMPTION_REASONS[g.reason] : null;
    return {
      category: g.category, rate: g.rate,
      taxable_amount: fromCents(g.taxableC), tax_amount: fromCents(taxC), _taxC: taxC,
      exemption_reason: g.reason, exemption_code: r?.code || null, exemption_text: g.reason ? mentionText(g.reason, lang) : null,
    };
  }).sort((a, b) => b.rate - a.rate || a.category.localeCompare(b.category));

  const lineTotalC = lines.reduce((s, l) => s + l._netC, 0);
  const taxC = breakdown.reduce((s, b) => s + b._taxC, 0);
  const prepaidC = toCents(num(doc.prepaid_amount, 0));
  const inclC = lineTotalC + taxC;
  const totals = {
    line_total: fromCents(lineTotalC),
    tax_exclusive: fromCents(lineTotalC),
    tax_total: fromCents(taxC),
    tax_inclusive: fromCents(inclC),
    prepaid: fromCents(prepaidC),
    payable: fromCents(inclC - prepaidC),
  };
  for (const l of lines) delete l._netC;
  for (const b of breakdown) delete b._taxC;
  return { lines, breakdown, totals };
}

module.exports = { calculate, round2 };
