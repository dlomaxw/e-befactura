// Business logic. All functions are scoped to one company (multi-tenant).
'use strict';
const crypto = require('node:crypto');
const B = require('./belgium');
const { calculate } = require('./calc');
const { buildUbl, parseUbl } = require('./ubl');
const { validateDocument, validateInbound } = require('./validate');
const { adapterFor, directoryLookup, PROVIDERS } = require('./peppol');
const { assertSafeOutboundUrl, isAllowedEnvRef } = require('./safe-url');

class AppError extends Error {
  constructor(status, code, message, details) { super(typeof message === 'string' ? message : message?.en || code); this.status = status; this.code = code; this.i18n = typeof message === 'object' ? message : null; this.details = details; }
}
const M = (fr, nl, en) => ({ fr, nl, en });
const notFound = () => new AppError(404, 'not_found', M('Introuvable.', 'Niet gevonden.', 'Not found.'));
const today = () => new Date().toISOString().slice(0, 10);
const addDays = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + Number(n)); return x.toISOString().slice(0, 10); };
const sha256 = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');
const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, o[k]]));

const COMPANY_FIELDS = ['name', 'trade_name', 'legal_form_info', 'enterprise_number', 'vat_number', 'street', 'street2', 'city', 'postal_code', 'country', 'email', 'phone', 'contact_name', 'iban', 'bic', 'language', 'franchise', 'invoice_prefix', 'credit_prefix', 'default_payment_days', 'ogm_prefix', 'ap_adapter', 'ap_provider', 'ap_config'];
const CUSTOMER_FIELDS = ['external_id', 'type', 'name', 'trade_name', 'enterprise_number', 'vat_number', 'vat_exempt_art44', 'peppol_scheme', 'peppol_id', 'street', 'street2', 'city', 'postal_code', 'country', 'email', 'phone', 'contact_name', 'language', 'payment_days', 'default_vat_category', 'default_exemption_reason', 'archived'];
const PRODUCT_FIELDS = ['sku', 'name', 'description', 'unit_code', 'unit_price', 'vat_category', 'vat_rate', 'archived'];
const LANGS = ['fr', 'nl', 'en', 'de'];
/** ap_config keys that hold credentials: never returned to the browser. */
const SECRET_KEYS = ['auth_value', 'api_key', 'client_secret', 'access_token', 'refresh_token', 'webhook_secret'];

function normalizeParty(p) {
  const o = { ...p };
  if ('country' in o) o.country = String(o.country || 'BE').toUpperCase();
  if (o.vat_number !== undefined) o.vat_number = o.vat_number ? B.normalizeVat(o.vat_number) : null;
  if (o.enterprise_number !== undefined) o.enterprise_number = o.enterprise_number ? (B.normalizeEnterpriseNumber(o.enterprise_number) || o.enterprise_number) : null;
  if ((o.country || 'BE') === 'BE' && !o.enterprise_number && o.vat_number?.startsWith('BE')) o.enterprise_number = B.normalizeEnterpriseNumber(o.vat_number);
  if (o.iban !== undefined) o.iban = o.iban ? B.normalizeIban(o.iban) : null;
  if (o.language !== undefined && !LANGS.includes(o.language)) o.language = 'fr';
  for (const k of ['franchise', 'vat_exempt_art44', 'archived']) if (k in o) o[k] = o[k] ? 1 : 0;
  return o;
}

function createService(db, { dataDir, webhooks, allowPrivateOutbound = false }) {
  const emit = async (cid, ev, data) => webhooks?.emit(cid, ev, data);

  // ---------- generic helpers ----------
  async function insert(table, obj) {
    const keys = Object.keys(obj);
    const r = await db.prepare(`INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`).run(...keys.map((k) => obj[k] ?? null));
    return Number(r.lastInsertRowid);
  }
  async function update(table, id, obj, extraWhere = '', extraArgs = []) {
    const keys = Object.keys(obj);
    if (!keys.length) return;
    await db.prepare(`UPDATE ${table} SET ${keys.map((k) => `${k} = ?`).join(',')} WHERE id = ? ${extraWhere}`).run(...keys.map((k) => obj[k] ?? null), id, ...extraArgs);
  }
  async function logEvent(companyId, documentId, event, actor, detail) {
    await db.prepare('INSERT INTO document_events (company_id, document_id, event, actor, detail) VALUES (?, ?, ?, ?, ?)')
      .run(companyId, documentId, event, actor || null, detail == null ? null : (typeof detail === 'string' ? detail : JSON.stringify(detail)));
  }

  /** Adapter for a company; OAuth tokens refreshed by a connector are saved back into ap_config. */
  function adapter(company) {
    return adapterFor(company, dataDir, {
      allowPrivate: allowPrivateOutbound,
      saveConfig: async (patch) => {
        const cur = await db.prepare('SELECT ap_config FROM companies WHERE id = ?').get(company.id);
        await db.prepare('UPDATE companies SET ap_config = ? WHERE id = ?').run(JSON.stringify({ ...JSON.parse(cur?.ap_config || '{}'), ...patch }), company.id);
      },
    });
  }

  // ---------- companies ----------
  function decodeCompany(c) {
    if (!c) return c;
    const cfg = JSON.parse(c.ap_config || '{}');
    for (const k of SECRET_KEYS) if (cfg[k] && !String(cfg[k]).startsWith('env:')) cfg[k] = '••••••';
    return { ...c, franchise: !!c.franchise, ap_config: cfg, peppol: B.peppolIdFor(c) };
  }
  const companies = {
    list: async () => (await db.prepare('SELECT * FROM companies ORDER BY name').all()).map(decodeCompany),
    raw: async (id) => await db.prepare('SELECT * FROM companies WHERE id = ?').get(id),
    async get(id) { const c = await this.raw(id); if (!c) throw notFound(); return decodeCompany(c); },
    async create(input) {
      const o = normalizeParty(pick(input, COMPANY_FIELDS));
      if (!o.name) throw new AppError(400, 'invalid', M('Nom requis.', 'Naam vereist.', 'Name required.'));
      if (o.ap_config && typeof o.ap_config !== 'string') o.ap_config = JSON.stringify(o.ap_config);
      o.inbound_secret = crypto.randomBytes(24).toString('hex');
      return await this.get(await insert('companies', o));
    },
    async update(id, input, { allowEnvRefs = false } = {}) {
      const cur = await this.raw(id);
      if (!cur) throw notFound();
      if (input && input.ap_config && typeof input.ap_config === 'object') {
        for (const [k, v] of Object.entries(input.ap_config)) {
          if (typeof v === 'string' && v.trim().startsWith('env:') && !(allowEnvRefs && isAllowedEnvRef(v))) {
            throw new AppError(403, 'env_ref_forbidden', M(`Valeur non autorisée pour « ${k} ».`, `Waarde niet toegestaan voor "${k}".`, `Value not allowed for "${k}".`));
          }
        }
        for (const k of ['base_url']) {
          const v = input.ap_config[k];
          if (v && !allowPrivateOutbound) {
            try { assertSafeOutboundUrl(v); } catch (e) { throw new AppError(400, 'unsafe_url', M('Adresse du connecteur refusée (HTTPS public requis).', 'Adres van de connector geweigerd (publieke HTTPS vereist).', 'Connector address refused (public HTTPS required).')); }
          }
        }
      }
      const o = normalizeParty(pick(input, COMPANY_FIELDS));
      // Choosing a provider (e-invoice box) pre-fills the connector unless a config is supplied.
      if (o.ap_provider && o.ap_provider !== cur.ap_provider && PROVIDERS[o.ap_provider] && !o.ap_config) {
        const p = PROVIDERS[o.ap_provider];
        o.ap_adapter = o.ap_adapter || p.adapter;
        o.ap_config = { ...(p.preset || {}) };
      }
      if (o.ap_adapter && !['folder', 'http', 'manual', 'billit'].includes(o.ap_adapter)) throw new AppError(400, 'invalid', 'Invalid ap_adapter');
      if (o.ap_config && typeof o.ap_config === 'object') {
        const prev = JSON.parse(cur.ap_config || '{}');
        for (const k of SECRET_KEYS) if (o.ap_config[k] === '••••••') o.ap_config[k] = prev[k]; // keep stored secrets
        o.ap_config = JSON.stringify(o.ap_config);
      }
      await update('companies', id, o);
      return await this.get(id);
    },
  };

  /** Seller snapshot for a document (frozen at issue time). */
  function sellerSnapshot(c) {
    return pick(c, ['name', 'trade_name', 'legal_form_info', 'enterprise_number', 'vat_number', 'street', 'street2', 'city', 'postal_code', 'country', 'email', 'phone', 'contact_name', 'iban', 'bic']);
  }

  // ---------- API keys ----------
  const apiKeys = {
    async create(companyId, name) {
      const key = `pk_${crypto.randomBytes(24).toString('base64url')}`;
      const id = await insert('api_keys', { company_id: companyId, name: name || 'API key', prefix: key.slice(0, 10), key_hash: sha256(key) });
      return { id, name: name || 'API key', key, prefix: key.slice(0, 10) };
    },
    list: async (companyId) => await db.prepare('SELECT id, name, prefix, created_at, last_used_at, revoked_at FROM api_keys WHERE company_id = ? ORDER BY id DESC').all(companyId),
    revoke: async (companyId, id) => await db.prepare("UPDATE api_keys SET revoked_at = datetime('now') WHERE id = ? AND company_id = ?").run(id, companyId),
    async authenticate(key) {
      const k = await db.prepare('SELECT * FROM api_keys WHERE key_hash = ? AND revoked_at IS NULL').get(sha256(key));
      if (!k) return null;
      await db.prepare("UPDATE api_keys SET last_used_at = datetime('now') WHERE id = ?").run(k.id);
      return k;
    },
  };

  // ---------- customers ----------
  const customers = {
    async list(cid, { q, archived } = {}) {
      let sql = 'SELECT * FROM customers WHERE company_id = ? AND archived = ?';
      const args = [cid, archived ? 1 : 0];
      if (q) { sql += ' AND (name LIKE ? OR vat_number LIKE ? OR enterprise_number LIKE ? OR external_id = ?)'; args.push(`%${q}%`, `%${q}%`, `%${q}%`, q); }
      return await db.prepare(sql + ' ORDER BY name LIMIT 500').all(...args);
    },
    async get(cid, id) { const c = await db.prepare('SELECT * FROM customers WHERE id = ? AND company_id = ?').get(id, cid); if (!c) throw notFound(); return c; },
    check(o) {
      const errors = [];
      if (!o.name) errors.push({ field: 'name', message: M('Nom requis.', 'Naam vereist.', 'Name required.') });
      if (o.vat_number && !B.isValidVat(o.vat_number)) errors.push({ field: 'vat_number', message: M('Numéro de TVA invalide.', 'Ongeldig btw-nummer.', 'Invalid VAT number.') });
      if (o.enterprise_number && (o.country || 'BE') === 'BE' && !B.isValidEnterpriseNumber(o.enterprise_number)) errors.push({ field: 'enterprise_number', message: M('Numéro d’entreprise invalide.', 'Ongeldig ondernemingsnummer.', 'Invalid enterprise number.') });
      if (o.type && !['company', 'government', 'consumer'].includes(o.type)) errors.push({ field: 'type', message: M('Type invalide.', 'Ongeldig type.', 'Invalid type.') });
      if (errors.length) throw new AppError(400, 'invalid', M('Données client invalides.', 'Ongeldige klantgegevens.', 'Invalid customer data.'), errors);
    },
    async create(cid, input) {
      const o = normalizeParty(pick(input, CUSTOMER_FIELDS));
      this.check(o);
      return await this.get(cid, await insert('customers', { ...o, company_id: cid }));
    },
    async update(cid, id, input) {
      const cur = await this.get(cid, id);
      const o = normalizeParty(pick(input, CUSTOMER_FIELDS));
      this.check({ ...cur, ...o });
      await update('customers', id, { ...o, updated_at: new Date().toISOString() }, 'AND company_id = ?', [cid]);
      return await this.get(cid, id);
    },
    async archive(cid, id) { await this.get(cid, id); await update('customers', id, { archived: 1 }, 'AND company_id = ?', [cid]); },
    /** For integrations: find by external_id / VAT / enterprise number, else create. */
    async upsertInline(cid, input) {
      const o = normalizeParty(pick(input, CUSTOMER_FIELDS));
      let found = null;
      if (o.external_id) found = await db.prepare('SELECT * FROM customers WHERE company_id = ? AND external_id = ?').get(cid, o.external_id);
      if (!found && o.vat_number) found = await db.prepare('SELECT * FROM customers WHERE company_id = ? AND vat_number = ?').get(cid, o.vat_number);
      if (!found && o.enterprise_number) found = await db.prepare('SELECT * FROM customers WHERE company_id = ? AND enterprise_number = ?').get(cid, o.enterprise_number);
      return found ? await this.update(cid, found.id, o) : await this.create(cid, o);
    },
    async peppolCheck(cid, id) {
      const c = await this.get(cid, id);
      const pid = B.peppolIdFor(c);
      if (!pid) throw new AppError(400, 'no_identifier', M('Aucun identifiant pour la recherche Peppol.', 'Geen identificatie voor Peppol-opzoeking.', 'No identifier to look up on Peppol.'));
      const r = await directoryLookup(pid.scheme, pid.id);
      await update('customers', id, { peppol_registered: r.registered ? 1 : 0, peppol_checked_at: new Date().toISOString() });
      return { ...r, scheme: pid.scheme, id: pid.id };
    },
  };

  // ---------- products ----------
  const products = {
    list: async (cid) => await db.prepare('SELECT * FROM products WHERE company_id = ? AND archived = 0 ORDER BY name').all(cid),
    async get(cid, id) { const p = await db.prepare('SELECT * FROM products WHERE id = ? AND company_id = ?').get(id, cid); if (!p) throw notFound(); return p; },
    async create(cid, input) {
      const o = pick(input, PRODUCT_FIELDS);
      if (!o.name) throw new AppError(400, 'invalid', M('Nom requis.', 'Naam vereist.', 'Name required.'));
      return await this.get(cid, await insert('products', { ...o, company_id: cid }));
    },
    async update(cid, id, input) { await this.get(cid, id); await update('products', id, pick(input, PRODUCT_FIELDS), 'AND company_id = ?', [cid]); return await this.get(cid, id); },
    async archive(cid, id) { await this.get(cid, id); await update('products', id, { archived: 1 }, 'AND company_id = ?', [cid]); },
  };

  // ---------- documents ----------
  const LINE_FIELDS = ['description', 'item_description', 'quantity', 'unit_code', 'unit_price', 'discount_percent', 'vat_category', 'vat_rate', 'exemption_reason', 'seller_item_id', 'note', 'accounting_cost', 'period_start', 'period_end', 'order_line_ref', 'product_id'];
  // Attachments embedded in the UBL (Peppol BIS 3.0 allows PDF, images, CSV, spreadsheets).
  // Total kept under 700 KB: the attachment is stored twice (draft + UBL) and a D1 row is limited to 2 MB.
  const ATTACH_MIMES = ['application/pdf', 'image/png', 'image/jpeg', 'text/csv', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.oasis.opendocument.spreadsheet'];
  const ATTACH_MAX = 700 * 1024;
  function cleanAttachments(list) {
    if (list == null) return undefined;
    if (!Array.isArray(list)) throw new AppError(400, 'invalid', 'attachments must be an array');
    let total = 0;
    const out = list.slice(0, 5).map((a, i) => {
      const mime = String(a?.mime || 'application/pdf').toLowerCase();
      const base64 = String(a?.base64 || '').replace(/\s+/g, '');
      if (!ATTACH_MIMES.includes(mime)) throw new AppError(400, 'attachment_type', M('Type de fichier non accepté (PDF, PNG, JPEG, CSV, XLSX, ODS).', 'Bestandstype niet toegestaan (PDF, PNG, JPEG, CSV, XLSX, ODS).', 'File type not allowed (PDF, PNG, JPEG, CSV, XLSX, ODS).'));
      if (!base64 || !/^[A-Za-z0-9+/]+=*$/.test(base64)) throw new AppError(400, 'attachment_invalid', M('Pièce jointe illisible.', 'Bijlage onleesbaar.', 'Unreadable attachment.'));
      total += Math.floor(base64.length * 3 / 4);
      if (mime === 'application/pdf' && !Buffer.from(base64.slice(0, 8), 'base64').toString('latin1').startsWith('%PDF')) throw new AppError(400, 'attachment_invalid', M('Ce fichier n’est pas un PDF.', 'Dit bestand is geen PDF.', 'This file is not a PDF.'));
      const filename = String(a?.filename || `document-${i + 1}.pdf`).replace(/[^\w.\- ]/g, '_').slice(0, 100);
      return { filename, mime, description: a?.description ? String(a.description).slice(0, 100) : filename, base64 };
    });
    if (total > ATTACH_MAX) throw new AppError(413, 'attachment_too_large', M('Pièces jointes trop lourdes (700 Ko maximum au total).', 'Bijlagen te groot (maximaal 700 kB in totaal).', 'Attachments too large (700 KB total maximum).'));
    return out;
  }
  const DOC_FIELDS = ['issue_date', 'due_date', 'delivery_date', 'delivery_country', 'note', 'buyer_reference', 'order_reference', 'contract_reference', 'accounting_cost', 'payment_terms', 'period_start', 'period_end', 'prepaid_amount', 'structured_communication', 'language', 'refund_iban', 'preceding_invoice', 'attachments'];

  function rowToDoc(r) {
    if (!r) return r;
    return { ...r, payload: JSON.parse(r.payload), validation: r.validation ? JSON.parse(r.validation) : null };
  }
  async function getRow(cid, id) {
    const r = await db.prepare('SELECT * FROM documents WHERE id = ? AND company_id = ?').get(id, cid);
    if (!r) throw notFound();
    return rowToDoc(r);
  }

  /** Assemble the full document (payload + seller + buyer) used for calc/validation/UBL. */
  async function assemble(cid, row) {
    const p = row.payload;
    if (row.status !== 'draft') return p; // frozen snapshot
    const company = await companies.raw(cid);
    const customer = row.customer_id ? await db.prepare('SELECT * FROM customers WHERE id = ? AND company_id = ?').get(row.customer_id, cid) : null;
    return {
      ...p,
      type: row.type,
      currency: 'EUR',
      language: p.language || customer?.language || company.language,
      seller: sellerSnapshot(company),
      buyer: customer ? pick(customer, ['type', 'name', 'trade_name', 'enterprise_number', 'vat_number', 'vat_exempt_art44', 'peppol_scheme', 'peppol_id', 'street', 'street2', 'city', 'postal_code', 'country', 'email', 'phone', 'contact_name', 'language']) : {},
    };
  }

  async function cleanLines(lines, cid) {
    if (!Array.isArray(lines)) return [];
    return Promise.all(lines.map(async (l) => {
      let base = {};
      if (l.product_id) {
        const pr = await db.prepare('SELECT * FROM products WHERE id = ? AND company_id = ?').get(l.product_id, cid);
        if (pr) base = { description: pr.name, item_description: pr.description, unit_code: pr.unit_code, unit_price: pr.unit_price, vat_category: pr.vat_category, vat_rate: pr.vat_rate, seller_item_id: pr.sku };
      }
      const o = { ...base, ...pick(l, LINE_FIELDS) };
      for (const k of ['quantity', 'unit_price', 'discount_percent', 'vat_rate']) if (o[k] !== undefined && o[k] !== '' && o[k] !== null) o[k] = Number(o[k]);
      if (o.vat_category) o.vat_category = String(o.vat_category).toUpperCase();
      return o;
    }));
  }

  async function summaryFields(cid, row, full) {
    const company = await companies.raw(cid);
    const c = calculate(full, { franchise: !!company.franchise });
    return {
      total_excl: c.totals.tax_exclusive, total_vat: c.totals.tax_total, total_incl: c.totals.tax_inclusive, payable: c.totals.payable,
      counterparty_name: full.buyer?.name || null, counterparty_vat: full.buyer?.vat_number || null,
      issue_date: full.issue_date || null, due_date: full.due_date || null,
    };
  }

  async function resolveCustomer(cid, input) {
    if (input.customer && typeof input.customer === 'object') return (await customers.upsertInline(cid, input.customer)).id;
    if (input.customer_id != null) return (await customers.get(cid, Number(input.customer_id))).id;
    return undefined;
  }

  const documents = {
    async list(cid, { direction = 'out', status, type, q, payment_status, from, to, limit = 200, offset = 0 } = {}) {
      let sql = 'SELECT id, direction, type, status, payment_status, paid_amount, number, issue_date, due_date, counterparty_name, counterparty_vat, total_excl, total_vat, total_incl, payable, structured_communication, external_id, customer_id, created_at, issued_at, sent_at, related_document_id FROM documents WHERE company_id = ? AND direction = ?';
      const args = [cid, direction];
      if (status) { sql += ' AND status = ?'; args.push(status); }
      if (type) { sql += ' AND type = ?'; args.push(type); }
      if (payment_status) { sql += ' AND payment_status = ?'; args.push(payment_status); }
      if (from) { sql += ' AND issue_date >= ?'; args.push(from); }
      if (to) { sql += ' AND issue_date <= ?'; args.push(to); }
      if (q) { sql += ' AND (number LIKE ? OR counterparty_name LIKE ? OR counterparty_vat LIKE ? OR external_id = ?)'; args.push(`%${q}%`, `%${q}%`, `%${q}%`, q); }
      sql += ' ORDER BY COALESCE(issue_date, created_at) DESC, id DESC LIMIT ? OFFSET ?';
      args.push(Math.min(Number(limit) || 200, 1000), Number(offset) || 0);
      return await db.prepare(sql).all(...args);
    },

    async get(cid, id) {
      const row = await getRow(cid, id);
      const full = row.direction === 'out' ? await assemble(cid, row) : row.payload;
      const company = await companies.raw(cid);
      const calc = row.direction === 'out' ? calculate(full, { franchise: !!company.franchise }) : null;
      const events = await db.prepare('SELECT at, event, actor, detail FROM document_events WHERE document_id = ? ORDER BY id').all(id);
      const { ubl, payload, ...rest } = row;
      return { ...rest, has_ubl: !!ubl, draft_language: row.status === 'draft' ? (payload.language || null) : undefined, document: full, calc, events, obligation: row.direction === 'out' ? B.peppolObligation(full.buyer, full.seller) : null };
    },

    async ubl(cid, id) {
      const row = await db.prepare('SELECT ubl, number, type, direction FROM documents WHERE id = ? AND company_id = ?').get(id, cid);
      if (!row) throw notFound();
      if (row.ubl) return row;
      // Drafts: preview only (not legally issued)
      const d = await getRow(cid, id);
      const company = await companies.raw(cid);
      return { ...row, ubl: buildUbl({ ...(await assemble(cid, d)), number: d.number || 'DRAFT' }, { franchise: !!company.franchise }).xml, preview: true };
    },

    async createDraft(cid, input, actor) {
      const type = input.type === 'credit_note' ? 'credit_note' : 'invoice';
      if (input.external_id) {
        const ex = await db.prepare("SELECT id FROM documents WHERE company_id = ? AND direction = 'out' AND external_id = ?").get(cid, String(input.external_id));
        if (ex) return { ...(await this.get(cid, ex.id)), idempotent_replay: true };
      }
      const company = await companies.raw(cid);
      const customerId = await resolveCustomer(cid, input);
      const customer = customerId ? await customers.get(cid, customerId) : null;
      const payload = pick(input, DOC_FIELDS);
      if ('attachments' in payload) payload.attachments = cleanAttachments(payload.attachments);
      payload.issue_date = payload.issue_date || today();
      if (type === 'invoice' && !payload.due_date && !payload.payment_terms) payload.due_date = addDays(payload.issue_date, customer?.payment_days ?? company.default_payment_days ?? 30);
      payload.lines = await cleanLines(input.lines, cid);
      if (input.preceding_document_id) {
        const orig = await getRow(cid, Number(input.preceding_document_id));
        payload.preceding_invoice = { number: orig.number, issue_date: orig.issue_date };
      }
      const row = { status: 'draft', type, payload, customer_id: customerId ?? null };
      const full = await assemble(cid, row);
      const id = await insert('documents', {
        company_id: cid, direction: 'out', type, status: 'draft', external_id: input.external_id ? String(input.external_id) : null,
        customer_id: customerId ?? null, related_document_id: input.preceding_document_id ? Number(input.preceding_document_id) : null,
        payload: JSON.stringify(payload), ...await summaryFields(cid, row, full),
      });
      await logEvent(cid, id, 'created', actor);
      return await this.get(cid, id);
    },

    async updateDraft(cid, id, input, actor) {
      const row = await getRow(cid, id);
      if (row.status !== 'draft') throw new AppError(409, 'not_draft', M('Un document émis ne peut plus être modifié : créez une note de crédit.', 'Een uitgereikt document kan niet meer gewijzigd worden: maak een creditnota.', 'An issued document cannot be changed: create a credit note.'));
      const payload = { ...row.payload, ...pick(input, DOC_FIELDS) };
      if ('attachments' in input) payload.attachments = cleanAttachments(input.attachments);
      if (input.lines) payload.lines = await cleanLines(input.lines, cid);
      const customerId = await resolveCustomer(cid, input) ?? row.customer_id;
      const r2 = { ...row, payload, customer_id: customerId };
      const full = await assemble(cid, r2);
      await update('documents', id, { payload: JSON.stringify(payload), customer_id: customerId, updated_at: new Date().toISOString(), ...await summaryFields(cid, r2, full) });
      await logEvent(cid, id, 'updated', actor);
      return await this.get(cid, id);
    },

    async deleteDraft(cid, id) {
      const row = await getRow(cid, id);
      if (row.status !== 'draft') throw new AppError(409, 'not_draft', M('Seuls les brouillons peuvent être supprimés.', 'Enkel ontwerpen kunnen verwijderd worden.', 'Only drafts can be deleted.'));
      await db.prepare('DELETE FROM document_events WHERE document_id = ?').run(id);
      await db.prepare('DELETE FROM documents WHERE id = ?').run(id);
    },

    async validate(cid, id) {
      const row = await getRow(cid, id);
      const full = await assemble(cid, row);
      const company = await companies.raw(cid);
      const v = validateDocument({ ...full, number: row.number || 'PREVIEW' }, { franchise: !!company.franchise, stage: 'issue' });
      return { ok: v.ok, errors: v.errors, warnings: v.warnings, obligation: v.obligation };
    },

    /** Issue: assign the next number in the unbroken sequence, freeze data, generate UBL. */
    async issue(cid, id, actor) {
      const row = await getRow(cid, id);
      if (row.status !== 'draft') throw new AppError(409, 'not_draft', M('Déjà émis.', 'Reeds uitgereikt.', 'Already issued.'));
      // Claim the draft so two concurrent "issue" calls cannot both number it (D1 has no BEGIN/COMMIT).
      const claim = await db.prepare("UPDATE documents SET status = 'issuing' WHERE id = ? AND company_id = ? AND status = 'draft'").run(id, cid);
      if (!claim.changes) throw new AppError(409, 'not_draft', M('Déjà émis.', 'Reeds uitgereikt.', 'Already issued.'));
      let taken = null;
      try {
        const company = await companies.raw(cid);
        const full = await assemble(cid, row);
        const v = validateDocument({ ...full, number: 'PENDING' }, { franchise: !!company.franchise, stage: 'issue' });
        if (!v.ok) throw new AppError(422, 'validation_failed', M('Le document ne respecte pas les règles (voir détails).', 'Het document voldoet niet aan de regels (zie details).', 'Document fails validation (see details).'), v.errors);

        const series = row.type === 'credit_note' ? company.credit_prefix : company.invoice_prefix;
        const year = Number(full.issue_date.slice(0, 4));
        const last = await db.prepare("SELECT MAX(issue_date) AS d FROM documents WHERE company_id = ? AND direction = 'out' AND type = ? AND status NOT IN ('draft','issuing') AND substr(issue_date,1,4) = ?").get(cid, row.type, String(year));
        if (last?.d && full.issue_date < last.d) {
          throw new AppError(422, 'date_order', M(`La date (${full.issue_date}) précède la dernière pièce émise (${last.d}) : la numérotation doit rester chronologique.`, `De datum (${full.issue_date}) ligt vóór het laatst uitgereikte stuk (${last.d}): de nummering moet chronologisch blijven.`, `Date ${full.issue_date} is before last issued document (${last.d}); numbering must stay chronological.`));
        }
        await db.prepare('INSERT INTO sequences (company_id, series, year, last) VALUES (?, ?, ?, 0) ON CONFLICT DO NOTHING').run(cid, series, year);
        const seq = (await db.prepare('UPDATE sequences SET last = last + 1 WHERE company_id = ? AND series = ? AND year = ? RETURNING last').get(cid, series, year)).last;
        taken = { series, year, seq };
        const number = `${series}${year}-${String(seq).padStart(6, '0')}`;
        if (row.type === 'invoice' && !full.structured_communication) full.structured_communication = B.structuredCommunicationFor(year, seq, company.ogm_prefix);
        full.number = number;
        if (company.franchise) full.extra_notes = [B.mentionText('SMALL_ENTERPRISE_FRANCHISE', full.language)];
        const { xml, calc } = buildUbl(full, { franchise: !!company.franchise });
        await update('documents', id, {
          status: 'issued', number, seq, payload: JSON.stringify(full), ubl: xml, ubl_sha256: sha256(xml),
          structured_communication: full.structured_communication || null, validation: JSON.stringify({ warnings: v.warnings }),
          issued_at: new Date().toISOString(), updated_at: new Date().toISOString(),
          total_excl: calc.totals.tax_exclusive, total_vat: calc.totals.tax_total, total_incl: calc.totals.tax_inclusive, payable: calc.totals.payable,
          payment_status: calc.totals.payable === 0 ? 'paid' : 'unpaid',
        });
        await logEvent(cid, id, 'issued', actor, { number, sha256: sha256(xml) });
      } catch (e) {
        // No gap in the numbering: return the number if nobody took a later one meanwhile.
        if (taken) await db.prepare('UPDATE sequences SET last = last - 1 WHERE company_id = ? AND series = ? AND year = ? AND last = ?').run(cid, taken.series, taken.year, taken.seq);
        await db.prepare("UPDATE documents SET status = 'draft' WHERE id = ? AND status = 'issuing'").run(id);
        throw e;
      }
      const doc = await this.get(cid, id);
      await emit(cid, `${doc.type}.issued`, summary(doc));
      return doc;
    },

    async send(cid, id, actor) {
      const row = await getRow(cid, id);
      if (row.status === 'draft') throw new AppError(409, 'not_issued', M('Émettez le document avant de l’envoyer.', 'Reik het document uit vóór verzending.', 'Issue the document before sending.'));
      if (row.direction !== 'out') throw new AppError(409, 'wrong_direction', 'Inbound document');
      if (!B.peppolIdFor(row.payload.buyer || {})) throw new AppError(422, 'no_endpoint', M('Le client n’a pas d’identifiant Peppol.', 'De klant heeft geen Peppol-ID.', 'Customer has no Peppol identifier.'));
      const company = await companies.raw(cid);
      const ap = adapter(company);
      const ublRow = await db.prepare('SELECT ubl FROM documents WHERE id = ?').get(id);
      try {
        const r = await ap.send(company, row, ublRow.ubl);
        if (r.status === 'manual') {
          await update('documents', id, { ap_status_detail: r.detail });
          await logEvent(cid, id, 'ready_for_box', actor, { adapter: 'manual' });
          return { ...(await this.get(cid, id)), manual: true };
        }
        await update('documents', id, { status: 'sent', ap_message_id: r.message_id || null, ap_status_detail: r.detail || null, sent_at: new Date().toISOString() });
        await logEvent(cid, id, 'sent', actor, { adapter: ap.name, message_id: r.message_id });
        const doc = await this.get(cid, id);
        await emit(cid, `${doc.type}.sent`, summary(doc));
        return doc;
      } catch (e) {
        await update('documents', id, { status: 'failed', ap_status_detail: String(e.message).slice(0, 500) });
        await logEvent(cid, id, 'send_failed', actor, e.message);
        await emit(cid, 'invoice.delivery_failed', { ...summary(await this.get(cid, id)), error: e.message });
        throw new AppError(502, 'send_failed', M(`Envoi échoué : ${e.message}`, `Verzending mislukt: ${e.message}`, `Sending failed: ${e.message}`));
      }
    },

    /** Manual mode: the user uploaded the UBL into their e-invoice box themselves. */
    async markSent(cid, id, { reference } = {}, actor) {
      const row = await getRow(cid, id);
      if (row.direction !== 'out' || row.status === 'draft') throw new AppError(409, 'not_issued', M('Document non émis.', 'Document niet uitgereikt.', 'Document not issued.'));
      await update('documents', id, { status: 'sent', ap_message_id: reference || row.ap_message_id || null, sent_at: new Date().toISOString() });
      await logEvent(cid, id, 'sent', actor, { adapter: 'manual', reference: reference || null });
      const doc = await this.get(cid, id);
      await emit(cid, `${doc.type}.sent`, summary(doc));
      return doc;
    },

    async testConnection(cid) {
      const company = await companies.raw(cid);
      const ap = adapter(company);
      if (!ap.test) return { ok: true, adapter: ap.name, note: 'No live test for this connector.' };
      try { return { adapter: ap.name, ...(await ap.test()) }; } catch (e) { return { ok: false, adapter: ap.name, error: e.message }; }
    },

    /** Billit webhook: refresh the status of the referenced order and pull the Peppol inbox. */
    async onProviderEvent(cid, payload) {
      const out = {};
      const orderId = payload?.OrderID ?? payload?.EntityID;
      if (orderId != null) {
        const d = await db.prepare("SELECT id FROM documents WHERE company_id = ? AND direction = 'out' AND ap_message_id = ?").get(cid, String(orderId));
        if (d) { await this.refreshStatus(cid, d.id).catch((e) => { out.status_error = e.message; }); out.document_id = d.id; }
      }
      out.inbound = await this.fetchInbound(cid, 'billit-webhook').catch((e) => ({ error: e.message }));
      return out;
    },

    async refreshStatus(cid, id) {
      const row = await getRow(cid, id);
      const company = await companies.raw(cid);
      const st = await adapter(company).status(company, row.ap_message_id);
      if (st) {
        // Connectors return either a string or { state: 'delivered'|'failed'|'pending', info }.
        const s = String(typeof st === 'object' ? st.state : st).toLowerCase();
        const info = typeof st === 'object' ? st.info : String(st);
        const status = /deliver|success|accepted|^ok$/.test(s) ? 'delivered' : /fail|error|reject/.test(s) ? 'failed' : row.status;
        if (status !== row.status || info !== row.ap_status_detail) {
          await update('documents', id, { status, ap_status_detail: info });
          await logEvent(cid, id, 'status', 'access-point', info);
          if (status === 'failed' && row.status !== 'failed') await emit(cid, 'invoice.delivery_failed', { ...summary(await this.get(cid, id)), error: info });
        }
      }
      return await this.get(cid, id);
    },

    /** Buyer's Peppol Invoice Response (accepted / rejected / paid …) on one of our invoices. */
    async applyResponse(cid, resp, source) {
      const doc = resp.referenced_number && await db.prepare("SELECT id, status FROM documents WHERE company_id = ? AND direction = 'out' AND number = ?").get(cid, resp.referenced_number);
      if (!doc) return { response: resp.status, matched: false };
      const detail = `${resp.code} ${resp.status}${resp.note ? ' – ' + resp.note : ''}`;
      const patch = { ap_status_detail: detail };
      if (['received', 'accepted', 'conditionally_accepted', 'in_process'].includes(resp.status) && doc.status === 'sent') patch.status = 'delivered';
      if (resp.status === 'paid') { const r = await getRow(cid, doc.id); Object.assign(patch, { payment_status: 'paid', paid_amount: r.payable, paid_at: resp.issue_date || today() }); }
      await update('documents', doc.id, patch);
      await logEvent(cid, doc.id, 'buyer_response', source, detail);
      return { response: resp.status, matched: true, document_id: doc.id };
    },

    async creditNoteFrom(cid, id, actor) {
      const row = await getRow(cid, id);
      if (row.type !== 'invoice' || row.status === 'draft' || row.direction !== 'out') throw new AppError(409, 'invalid', M('Seule une facture émise peut être créditée.', 'Enkel een uitgereikte factuur kan gecrediteerd worden.', 'Only an issued invoice can be credited.'));
      const p = row.payload;
      return await this.createDraft(cid, {
        type: 'credit_note', customer_id: row.customer_id, preceding_document_id: id,
        buyer_reference: p.buyer_reference, order_reference: p.order_reference, language: p.language,
        lines: p.lines.map((l) => pick(l, LINE_FIELDS)),
      }, actor);
    },

    async markPaid(cid, id, { amount, date } = {}, actor) {
      const row = await getRow(cid, id);
      if (row.status === 'draft') throw new AppError(409, 'not_issued', M('Document non émis.', 'Document niet uitgereikt.', 'Document not issued.'));
      if (amount != null && (!Number.isFinite(Number(amount)) || Number(amount) <= 0)) throw new AppError(400, 'invalid_amount', M('Montant invalide.', 'Ongeldig bedrag.', 'Invalid amount.'));
      if (date != null && !/^\d{4}-\d{2}-\d{2}$/.test(String(date))) throw new AppError(400, 'invalid_date', M('Date invalide.', 'Ongeldige datum.', 'Invalid date.'));
      const paid = amount == null ? row.payable : Math.round((Number(row.paid_amount) + Number(amount)) * 100) / 100;
      if (paid > row.payable + 0.004) throw new AppError(400, 'overpayment', M('Le montant dépasse le solde dû.', 'Het bedrag overschrijdt het openstaande saldo.', 'Amount exceeds the balance due.'));
      const status = paid >= row.payable - 0.004 ? 'paid' : paid > 0 ? 'partial' : 'unpaid';
      await update('documents', id, { paid_amount: paid, payment_status: status, paid_at: date || today() });
      await logEvent(cid, id, 'payment', actor, { amount: amount ?? row.payable, total_paid: paid });
      const doc = await this.get(cid, id);
      if (status === 'paid') await emit(cid, row.type === 'credit_note' ? 'credit_note.paid' : 'invoice.paid', summary(doc));
      return doc;
    },

    // ----- inbound -----
    async importInbound(cid, xml, { source = 'import', actor } = {}) {
      let parsed;
      try { parsed = parseUbl(xml); } catch (e) {
        throw new AppError(400, 'invalid_xml', M(`XML illisible : ${e.message}`, `Onleesbare XML: ${e.message}`, `Unreadable XML: ${e.message}`));
      }
      const company = await companies.raw(cid);
      const v = validateInbound(parsed, company);
      const supplierKey = B.normalizeVat(parsed.seller.vat_number) || (parsed.seller.peppol_id ? `${parsed.seller.peppol_scheme || ''}:${parsed.seller.peppol_id}` : '') || parsed.seller.name;
      const externalId = `${supplierKey}|${parsed.type}|${parsed.number}`;
      const dup = await db.prepare("SELECT id FROM documents WHERE company_id = ? AND direction = 'in' AND external_id = ?").get(cid, externalId);
      if (dup) return { duplicate: true, ...(await this.get(cid, dup.id)) };
      const id = await insert('documents', {
        company_id: cid, direction: 'in', type: parsed.type, status: 'received', external_id: externalId,
        number: parsed.number, issue_date: parsed.issue_date, due_date: parsed.due_date,
        counterparty_name: parsed.seller.name, counterparty_vat: parsed.seller.vat_number, currency: parsed.currency,
        total_excl: parsed.totals.tax_exclusive, total_vat: parsed.totals.tax_total, total_incl: parsed.totals.tax_inclusive, payable: parsed.totals.payable,
        structured_communication: parsed.payment?.payment_id || null,
        payload: JSON.stringify(parsed), ubl: xml, ubl_sha256: sha256(xml), validation: JSON.stringify(v),
      });
      await logEvent(cid, id, 'received', actor || source, { source, sha256: sha256(xml) });
      const doc = await this.get(cid, id);
      await emit(cid, 'inbound.received', summary(doc));
      return doc;
    },

    async fetchInbound(cid, actor) {
      const company = await companies.raw(cid);
      const ap = adapter(company);
      const items = await ap.fetchInbound(company);
      const results = [];
      for (const it of items) {
        try {
          let parsed = null;
          try { parsed = parseUbl(it.xml); } catch { /* importInbound reports the error */ }
          if (parsed?.type === 'response') {
            const r = await this.applyResponse(cid, parsed, `ap:${ap.name}`);
            await ap.ack(company, it.id);
            results.push({ id: it.id, ...r });
            continue;
          }
          const d = await this.importInbound(cid, it.xml, { source: `ap:${ap.name}`, actor });
          await ap.ack(company, it.id);
          results.push({ id: it.id, document_id: d.id, duplicate: !!d.duplicate });
        } catch (e) {
          results.push({ id: it.id, error: e.message });
        }
      }
      return { fetched: items.length, results };
    },

    async decide(cid, id, decision, reason, actor) {
      const row = await getRow(cid, id);
      if (row.direction !== 'in') throw new AppError(409, 'wrong_direction', 'Not an inbound document');
      const status = decision === 'approve' ? 'approved' : 'rejected';
      await update('documents', id, { status });
      await logEvent(cid, id, status, actor, reason || null);
      const doc = await this.get(cid, id);
      await emit(cid, `inbound.${status}`, { ...summary(doc), reason: reason || null });
      return doc;
    },

    async attachment(cid, id, index) {
      const row = await getRow(cid, id);
      const list = row.payload.attachments;
      const a = (list || [])[Number(index)];
      if (!a?.base64) throw notFound();
      return { filename: a.filename || `attachment-${index}`, mime: a.mime || 'application/octet-stream', data: Buffer.from(a.base64, 'base64') };
    },

    async stats(cid) {
      const q = (sql, ...a) => db.prepare(sql).get(cid, ...a);
      const yr = String(new Date().getFullYear());
      return {
        drafts: (await q("SELECT COUNT(*) n FROM documents WHERE company_id = ? AND direction='out' AND status='draft'")).n,
        issued_this_year: await q("SELECT COUNT(*) n, COALESCE(SUM(CASE WHEN type='invoice' THEN total_excl ELSE -total_excl END),0) s FROM documents WHERE company_id = ? AND direction='out' AND status!='draft' AND substr(issue_date,1,4)=?", yr),
        receivable: await q("SELECT COUNT(*) n, COALESCE(SUM(payable - paid_amount),0) s FROM documents WHERE company_id = ? AND direction='out' AND type='invoice' AND status!='draft' AND payment_status!='paid'"),
        overdue: await q("SELECT COUNT(*) n, COALESCE(SUM(payable - paid_amount),0) s FROM documents WHERE company_id = ? AND direction='out' AND type='invoice' AND status!='draft' AND payment_status!='paid' AND due_date < date('now')"),
        failed: (await q("SELECT COUNT(*) n FROM documents WHERE company_id = ? AND direction='out' AND status='failed'")).n,
        inbound_to_review: await q("SELECT COUNT(*) n, COALESCE(SUM(payable),0) s FROM documents WHERE company_id = ? AND direction='in' AND status='received'"),
        payable: await q("SELECT COUNT(*) n, COALESCE(SUM(payable - paid_amount),0) s FROM documents WHERE company_id = ? AND direction='in' AND type='invoice' AND status!='rejected' AND payment_status!='paid'"),
      };
    },

    async exportCsv(cid, filters) {
      const rows = await this.list(cid, { ...filters, limit: 1000 });
      const head = ['direction', 'type', 'number', 'issue_date', 'due_date', 'counterparty_name', 'counterparty_vat', 'total_excl', 'total_vat', 'total_incl', 'payable', 'status', 'payment_status', 'structured_communication'];
      const esc = (v) => (v == null ? '' : /[";\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
      // Semicolon separator + BOM: opens correctly in Belgian (FR/NL) Excel.
      return '﻿' + [head.join(';'), ...rows.map((r) => head.map((h) => esc(typeof r[h] === 'number' ? String(r[h]).replace('.', ',') : r[h])).join(';'))].join('\r\n');
    },
  };

  function summary(doc) {
    return { id: doc.id, type: doc.type, direction: doc.direction, number: doc.number, status: doc.status, payment_status: doc.payment_status, issue_date: doc.issue_date, due_date: doc.due_date, counterparty_name: doc.counterparty_name, total_incl: doc.total_incl, payable: doc.payable, external_id: doc.external_id };
  }

  // ---------- webhooks config ----------
  const hooks = {
    list: async (cid) => db.prepare('SELECT id, url, events, active, created_at FROM webhooks WHERE company_id = ?').all(cid),
    async create(cid, { url, events }) {
      try { assertSafeOutboundUrl(url, { allowPrivate: allowPrivateOutbound }); } catch { throw new AppError(400, 'invalid', M('URL invalide (HTTPS public requis).', 'Ongeldige URL (publieke HTTPS vereist).', 'Invalid URL (public HTTPS required).')); }
      const secret = 'whsec_' + crypto.randomBytes(24).toString('hex');
      const id = await insert('webhooks', { company_id: cid, url, secret, events: Array.isArray(events) && events.length ? events.join(',') : '*' });
      return { id, url, events: events || '*', secret };
    },
    remove: async (cid, id) => db.prepare('DELETE FROM webhooks WHERE id = ? AND company_id = ?').run(id, cid),
    deliveries: async (cid) => db.prepare('SELECT id, webhook_id, event, status, attempts, last_error, created_at FROM webhook_deliveries WHERE company_id = ? ORDER BY id DESC LIMIT 100').all(cid),
  };

  return { companies, apiKeys, customers, products, documents, hooks, AppError };
}

module.exports = { createService, AppError };
