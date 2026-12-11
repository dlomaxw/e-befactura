// Billit connector (Belgian Peppol access point, ~17 % of Belgian registrations).
// Based on the public docs at https://docs.billit.be and the production Swagger (read Dec 2026).
//
// Auth (two modes):
//   apikey : headers  apiKey: <key>  +  partyID / contextPartyID: <PartyID>
//            Billit allows API keys ONLY for non-commercial integrations.
//   oauth  : Authorization: Bearer <access_token> (+ PartyID headers); refreshed via POST /OAuth2/token.
//            Required for a commercial multi-client platform (credentials requested from Billit).
// Send    : POST /v1/peppol/sendxml  {"XML": "<raw UBL>"}  (docs guide; confirm in sandbox)
// Status  : GET  /v1/orders/{id} → CurrentDocumentDeliveryDetails.DocumentDeliveryStatus (Pending|Delivered|Error)
// Inbound : GET  /v1/peppol/inbox → InboxItems[] (max 10 oldest) → GET /v1/files/{PeppolFileID} (FileContent base64,
//           SBDH-wrapped UBL) → POST /v1/peppol/inbox/{InboxItemID}/confirm
// Webhook : header Billit-Signature: t=<ts>,s=<hex>  with s = HMAC-SHA256(secret, `${t}.${rawBody}`)
'use strict';
const crypto = require('node:crypto');
const { assertSafeOutboundUrlAsync, resolveSecret } = require('./safe-url');

const BASE = { sandbox: 'https://api.sandbox.billit.be', production: 'https://api.billit.be' };
const secret = resolveSecret;

class BillitError extends Error {
  constructor(status, body) {
    let msg = `Billit HTTP ${status}`;
    const j = body && typeof body === 'object' ? body : null;
    // Billit documents {Code, Description}; the Swagger uses {ErrorEnum, ErrorMessage}; accept both, top-level or in a list.
    const first = j ? (Array.isArray(j) ? j[0] : Array.isArray(j.errors) ? j.errors[0] : Array.isArray(j.Errors) ? j.Errors[0] : j) : null;
    const code = first && (first.Code || first.ErrorEnum);
    const text = first && (first.Description || first.ErrorMessage || first.Message || first.message || first.DefaultText);
    const detail = j ? text || code : body ? String(body).slice(0, 300) : null;
    if (detail) msg += `: ${code && text ? `${code} – ` : ''}${detail}`;
    super(msg);
    this.status = status;
    this.body = body;
  }
}

/**
 * @param {object} cfg   company ap_config for Billit
 * @param {object} opts  { fetchImpl, saveConfig(patch) } — saveConfig persists refreshed OAuth tokens
 */
function billitAdapter(cfg, { fetchImpl = fetch, saveConfig, allowPrivate = false } = {}) {
  const environment = cfg.environment === 'production' ? 'production' : 'sandbox';
  const custom = String(cfg.base_url || '').replace(/\/$/, '');
  const base = (allowPrivate && custom && !Object.values(BASE).includes(custom)) ? custom : BASE[environment];
  const mode = cfg.auth_mode === 'oauth' ? 'oauth' : 'apikey';
  let accessToken = secret(cfg.access_token);

  function headers(extra = {}) {
    const h = { Accept: 'application/json', ...extra };
    const party = secret(cfg.party_id);
    if (party) { h[cfg.party_header || 'partyID'] = party; h.contextPartyID = party; }
    if (mode === 'oauth') { if (accessToken) h.Authorization = `Bearer ${accessToken}`; }
    else h[cfg.apikey_header || 'apiKey'] = secret(cfg.api_key);
    return h;
  }

  async function refresh() {
    const rt = secret(cfg.refresh_token);
    if (mode !== 'oauth' || !rt || !cfg.client_id) return false;
    await assertSafeOutboundUrlAsync(`${base}/OAuth2/token`, { allowPrivate });
    const body = new URLSearchParams({ grant_type: 'refresh_token', refresh_token: rt, client_id: secret(cfg.client_id), client_secret: secret(cfg.client_secret) });
    const res = await fetchImpl(`${base}/OAuth2/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, body, redirect: 'manual', signal: AbortSignal.timeout(30000) });
    const j = await res.json().catch(() => null);
    if (!res.ok || !j?.access_token) throw new BillitError(res.status, j);
    accessToken = j.access_token;
    // Only persist tokens that are stored in the database (not env: references).
    const patch = {};
    if (!String(cfg.access_token || '').startsWith('env:')) patch.access_token = j.access_token;
    if (j.refresh_token && !String(cfg.refresh_token || '').startsWith('env:')) patch.refresh_token = j.refresh_token;
    if (saveConfig && Object.keys(patch).length) await saveConfig(patch);
    return true;
  }

  async function call(method, path, { json, retried } = {}) {
    if (mode === 'apikey' && !secret(cfg.api_key)) throw new Error('Billit API key is not configured');
    if (!secret(cfg.party_id)) throw new Error('Billit PartyID is not configured');
    await assertSafeOutboundUrlAsync(base + path, { allowPrivate });
    const res = await fetchImpl(base + path, {
      method,
      headers: headers(json !== undefined ? { 'Content-Type': 'application/json' } : {}),
      body: json !== undefined ? JSON.stringify(json) : undefined,
      redirect: 'manual',
      signal: AbortSignal.timeout(60000),
    });
    const text = await res.text();
    let body = null;
    try { body = text ? JSON.parse(text) : null; } catch { body = text; }
    if (res.status === 401 && !retried && await refresh().catch(() => false)) return call(method, path, { json, retried: true });
    if (!res.ok) throw new BillitError(res.status, body);
    return body;
  }

  const idOf = (r) => (r == null ? null : typeof r === 'number' || typeof r === 'string' ? String(r) : String(r.OrderID ?? r.InboxItemID ?? r.ID ?? r.Id ?? ''));

  return {
    name: 'billit',
    base,

    /** Read-only credential check: lists the Peppol inbox. */
    async test() {
      const r = await call('GET', '/v1/peppol/inbox');
      return { ok: true, environment: environment, inbox_items: (r?.InboxItems || []).length };
    },

    async send(company, doc, xml) {
      const r = await call('POST', cfg.send_path || '/v1/peppol/sendxml', { json: { XML: xml } });
      const id = idOf(r);
      return { message_id: id || null, status: 'sent', detail: `Billit ${environment} accepted${id ? ` (ID ${id})` : ''}` };
    },

    /** Returns 'delivered' | 'failed' | 'pending' plus Billit's raw info. */
    async status(company, messageId) {
      if (!messageId) return null;
      const o = await call('GET', `/v1/orders/${encodeURIComponent(messageId)}`);
      const d = o?.CurrentDocumentDeliveryDetails || {};
      const s = String(d.DocumentDeliveryStatus || '').toLowerCase();
      const state = d.IsDocumentDelivered || s === 'delivered' ? 'delivered' : s === 'error' ? 'failed' : 'pending';
      const info = [d.DocumentDeliveryStatus, d.DocumentDeliveryInfo, d.DocumentRefusedReasonTC, d.DocumentRefusedInfo].filter(Boolean).join(' – ');
      return { state, info: info || state };
    },

    async fetchInbound() {
      const r = await call('GET', '/v1/peppol/inbox');
      const items = [];
      for (const it of r?.InboxItems || []) {
        if (!it.PeppolFileID) continue;
        const f = await call('GET', `/v1/files/${encodeURIComponent(it.PeppolFileID)}`);
        const xml = f?.FileContent ? Buffer.from(f.FileContent, 'base64').toString('utf8') : null;
        if (xml) items.push({ id: String(it.InboxItemID), xml, type: it.PeppolDocumentType || null, sender: it.SenderPeppolID || null });
      }
      return items;
    },

    async ack(company, inboxItemId) {
      await call('POST', `/v1/peppol/inbox/${encodeURIComponent(inboxItemId)}/confirm`);
    },

    async refuse(inboxItemId, reason = 'OTH') {
      await call('POST', `/v1/peppol/inbox/${encodeURIComponent(inboxItemId)}/refuse`, { json: { RefusalReason: reason } });
    },
  };
}

/** Verify a Billit webhook: header "Billit-Signature: t=..,s=..". Tolerance in seconds (default 5 min). */
function verifyBillitSignature(rawBody, header, webhookSecret, toleranceSec = 300, now = Date.now()) {
  if (!header || !webhookSecret) return false;
  const parts = Object.fromEntries(String(header).split(',').map((p) => p.split('=').map((x) => x.trim())));
  if (!parts.t || !parts.s) return false;
  const ts = Number(parts.t);
  if (!Number.isFinite(ts) || Math.abs(now / 1000 - ts) > toleranceSec) return false;
  const expected = crypto.createHmac('sha256', webhookSecret).update(`${parts.t}.${rawBody}`).digest('hex');
  const a = Buffer.from(expected); const b = Buffer.from(String(parts.s).toLowerCase());
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

module.exports = { billitAdapter, verifyBillitSignature, BillitError, BILLIT_BASE: BASE };
