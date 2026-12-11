// Peppol transport: pluggable Access Point adapters + Peppol Directory lookup.
// A certified Access Point (AP) is required to actually exchange documents on the Peppol network.
// Adapters:
//   folder : writes outgoing UBL to data/outbox/<company>/, reads incoming UBL from data/inbox/<company>/
//            (testing, or bridging with AP software that syncs a folder)
//   http   : generic REST access point (POST UBL, poll inbox, ack). Paths/fields configurable per AP.
'use strict';
const { billitAdapter } = require('./billit');

const { assertSafeOutboundUrlAsync, resolveSecret } = require('./safe-url');
const secret = resolveSecret; // env: only for AP_* / BILLIT_* variables
const safe = (s) => String(s).replace(/[^A-Za-z0-9._-]/g, '_');

// Node.js only (needs a file system): not available on Cloudflare Workers.
function folderAdapter(dataDir) {
  if (!dataDir) throw new Error('The folder adapter needs a local data folder (not available on this hosting).');
  const fs = require('node:fs');
  const path = require('node:path');
  const dir = (kind, companyId) => {
    const d = path.join(dataDir, kind, `company-${companyId}`);
    fs.mkdirSync(d, { recursive: true });
    return d;
  };
  return {
    name: 'folder',
    async send(company, doc, xml) {
      const file = `${safe(doc.type)}-${safe(doc.number)}.xml`;
      fs.writeFileSync(path.join(dir('outbox', company.id), file), xml, 'utf8');
      return { message_id: file, status: 'sent', detail: `Written to outbox/company-${company.id}/${file}` };
    },
    async fetchInbound(company) {
      const d = dir('inbox', company.id);
      return fs.readdirSync(d).filter((f) => f.toLowerCase().endsWith('.xml')).map((f) => ({
        id: f, xml: fs.readFileSync(path.join(d, f), 'utf8'),
      }));
    },
    async ack(company, id) {
      const from = path.join(dir('inbox', company.id), safe(id));
      const to = path.join(dir('inbox-processed', company.id), `${Date.now()}-${safe(id)}`);
      if (fs.existsSync(from)) fs.renameSync(from, to);
    },
    async status() { return null; },
  };
}

function get(obj, dotted) { return String(dotted || '').split('.').filter(Boolean).reduce((o, k) => (o == null ? o : o[k]), obj); }

function httpAdapter(cfg, { allowPrivate = false } = {}) {
  const base = String(cfg.base_url || '').replace(/\/$/, '');
  const headers = (extra = {}) => {
    const h = { Accept: 'application/json', ...extra };
    if (cfg.auth_header && cfg.auth_value) h[cfg.auth_header] = secret(cfg.auth_value);
    // Additional headers, e.g. Billit "PartyID". Values may use env:NAME.
    for (const [k, v] of Object.entries(cfg.extra_headers || {})) if (k && v) h[k] = secret(v);
    return h;
  };
  const url = (p, id) => base + String(p || '').replace('{id}', encodeURIComponent(id ?? ''));
  async function call(method, p, { body, contentType, id } = {}) {
    if (!base) throw new Error('Access point base_url is not configured');
    await assertSafeOutboundUrlAsync(url(p, id), { allowPrivate }); // no internal / private targets (SSRF)
    const res = await fetch(url(p, id), {
      method, body, redirect: 'manual',
      headers: headers(contentType ? { 'Content-Type': contentType } : {}),
      signal: AbortSignal.timeout(30000),
    });
    const textBody = await res.text();
    let json = null;
    try { json = textBody ? JSON.parse(textBody) : null; } catch { /* not json */ }
    if (res.status >= 300 && res.status < 400) throw new Error(`Access point HTTP ${res.status}: redirects are not followed`);
    if (!res.ok) throw new Error(`Access point HTTP ${res.status}: ${textBody.slice(0, 200)}`);
    return { json, text: textBody };
  }
  return {
    name: 'http',
    async send(company, doc, xml) {
      let p = cfg.send_path || '/documents';
      if (cfg.test_mode && cfg.test_query) p += (p.includes('?') ? '&' : '?') + cfg.test_query;
      const asJson = cfg.send_format === 'json';
      const r = await call('POST', p, asJson
        ? {
          body: JSON.stringify({
            [cfg.send_json_field || 'xml']: cfg.send_json_encoding === 'raw' ? xml : Buffer.from(xml).toString('base64'),
            ...(cfg.send_json_extra ? { filename: `${doc.number}.xml`, test: !!cfg.test_mode } : {}),
          }),
          contentType: 'application/json',
        }
        : { body: xml, contentType: cfg.send_content_type || 'application/xml' });
      return {
        message_id: String(get(r.json, cfg.message_id_field || 'id') ?? ''),
        status: 'sent',
        detail: r.text.slice(0, 500),
      };
    },
    async fetchInbound() {
      if (!cfg.inbox_path) return [];
      const r = await call('GET', cfg.inbox_path);
      const list = get(r.json, cfg.inbox_list_field || '') ?? r.json;
      if (!Array.isArray(list)) return [];
      const items = [];
      for (const it of list) {
        const id = String(get(it, cfg.inbox_id_field || 'id'));
        let xml = get(it, cfg.inbox_xml_field || 'xml');
        if (xml && cfg.inbox_xml_base64) xml = Buffer.from(xml, 'base64').toString('utf8');
        if (!xml && cfg.inbox_download_path) xml = (await call('GET', cfg.inbox_download_path, { id })).text;
        if (xml) items.push({ id, xml });
      }
      return items;
    },
    async ack(company, id) {
      if (cfg.ack_path) await call(cfg.ack_method || 'POST', cfg.ack_path, { id });
    },
    async status(company, messageId) {
      if (!cfg.status_path || !messageId) return null;
      const r = await call('GET', cfg.status_path, { id: messageId });
      return get(r.json, cfg.status_field || 'status') ?? null;
    },
  };
}

/**
 * Manual mode: for e-invoice boxes without an API (or a client who prefers their portal).
 * The UBL is prepared; the user downloads it and uploads it into their box, then marks it as sent.
 * Received invoices are downloaded from the box and imported via upload.
 */
function manualAdapter() {
  return {
    name: 'manual',
    async send() { return { message_id: null, status: 'manual', detail: 'UBL ready: download it and upload it into your e-invoice box.' }; },
    async fetchInbound() { return []; },
    async ack() {},
    async status() { return null; },
  };
}

function adapterFor(company, dataDir, opts = {}) {
  const cfg = typeof company.ap_config === 'string' ? JSON.parse(company.ap_config || '{}') : company.ap_config || {};
  if (company.ap_adapter === 'billit') return billitAdapter(cfg, opts);
  if (company.ap_adapter === 'http') return httpAdapter(cfg, opts);
  if (company.ap_adapter === 'manual') return manualAdapter();
  return folderAdapter(dataDir);
}

/**
 * E-invoice boxes / Peppol access points used in Belgium (research Dec 2026, Peppol participant counts:
 * Wolters Kluwer ~28-30 %, Billit ~17-18 %, Storecove ~15-17 %, then Horus, Unifiedpost/Banqup, Dokapi, Octopus).
 * The government's free Hermes portal was shut down on 31 Dec 2025.
 * `preset` pre-fills the http adapter; fields marked `confirm` must be checked against the provider's docs/account.
 */
const PROVIDERS = {
  none: { name: '—', adapter: 'folder' },
  billit: {
    name: 'Billit', api: 'public', docs: 'https://docs.billit.be',
    adapter: 'billit', // dedicated connector (src/billit.js)
    preset: { environment: 'sandbox', auth_mode: 'apikey' },
  },
  storecove: { name: 'Storecove', api: 'account', docs: 'https://www.storecove.com/docs', adapter: 'http', preset: { auth_header: 'Authorization' }, confirm: ['*'] },
  wolters_kluwer: { name: 'Wolters Kluwer (Adsolut / Kluwer e-invoice portal)', api: 'via-software', adapter: 'manual' },
  unifiedpost: { name: 'Unifiedpost / Banqup (Crossinx)', api: 'account', adapter: 'manual' },
  horus: { name: 'Horus Software', api: 'via-software', adapter: 'manual' },
  dokapi: { name: 'Dokapi', api: 'account', adapter: 'manual' },
  octopus: { name: 'Octopus', api: 'via-software', adapter: 'manual' },
  teamleader: { name: 'Teamleader', api: 'via-software', adapter: 'manual' },
  exact: { name: 'Exact Online (Tradeinterop)', api: 'via-software', adapter: 'manual' },
  yuki: { name: 'Yuki (Storecove)', api: 'via-software', adapter: 'manual' },
  peppol_box: { name: 'Peppol Box (Flexina)', api: 'account', docs: 'https://www.peppol-box.be/en/peppol-api-integration/', adapter: 'http', preset: { auth_header: 'Authorization' }, confirm: ['*'] },
  e_invoice_be: { name: 'e-invoice.be', api: 'public', docs: 'https://api.e-invoice.be/docs/introduction/', adapter: 'http', preset: { base_url: 'https://api.e-invoice.be/api', auth_header: 'Authorization' }, confirm: ['*'] },
  other: { name: 'Other / Autre / Andere', adapter: 'http' },
};

/**
 * Check a participant in the public Peppol Directory (directory.peppol.eu).
 * Only called on explicit user action. Returns { registered, name, raw_count } or throws.
 */
async function directoryLookup(scheme, id) {
  const participant = `iso6523-actorid-upis::${scheme}:${id}`;
  const u = `https://directory.peppol.eu/search/1.0/json?participant=${encodeURIComponent(participant)}`;
  const res = await fetch(u, { headers: { Accept: 'application/json', 'User-Agent': 'peppol-invoices/1.0' }, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`Peppol Directory HTTP ${res.status}`);
  const j = await res.json();
  const m = j.matches?.[0];
  return {
    registered: (j['total-result-count'] || 0) > 0,
    name: m?.entities?.[0]?.name?.[0]?.name || null,
    document_types: (m?.docTypes || []).length,
  };
}

module.exports = { adapterFor, directoryLookup, folderAdapter, httpAdapter, manualAdapter, PROVIDERS };
