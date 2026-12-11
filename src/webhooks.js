// Outgoing webhooks: HMAC-SHA256 signed JSON POSTs with retries (exponential backoff, 8 attempts).
// Header: X-Peppol-Signature: t=<unix>,v1=<hex hmac of "<t>.<body>">
'use strict';
const crypto = require('node:crypto');
const { assertSafeOutboundUrlAsync } = require('./safe-url');

const EVENTS = ['invoice.issued', 'invoice.sent', 'invoice.delivery_failed', 'invoice.paid', 'credit_note.issued', 'credit_note.sent', 'inbound.received', 'inbound.approved', 'inbound.rejected'];

function sign(secret, body, t = Math.floor(Date.now() / 1000)) {
  return `t=${t},v1=${crypto.createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')}`;
}

function createWebhooks(db, { kick, allowPrivate = false } = {}) {
  // kick(promiseFn): how to run delivery in the background (Node: setImmediate; Workers: ctx.waitUntil)
  let timer = null;

  async function emit(companyId, event, data) {
    const hooks = await db.prepare('SELECT * FROM webhooks WHERE company_id = ? AND active = 1').all(companyId);
    const payload = JSON.stringify({ id: crypto.randomUUID(), event, created_at: new Date().toISOString(), company_id: companyId, data });
    for (const h of hooks) {
      const evs = h.events === '*' ? null : h.events.split(',').map((s) => s.trim());
      if (evs && !evs.includes(event)) continue;
      await db.prepare("INSERT INTO webhook_deliveries (webhook_id, company_id, event, payload, next_attempt_at) VALUES (?, ?, ?, ?, datetime('now'))").run(h.id, companyId, event, payload);
    }
    if (hooks.length) (kick || ((fn) => setImmediate(fn)))(processQueue);
  }

  async function deliver(d) {
    const h = await db.prepare('SELECT * FROM webhooks WHERE id = ?').get(d.webhook_id);
    if (!h || !h.active) { await db.prepare("UPDATE webhook_deliveries SET status = 'cancelled' WHERE id = ?").run(d.id); return; }
    const attempts = d.attempts + 1;
    try {
      await assertSafeOutboundUrlAsync(h.url, { allowPrivate });
      const res = await fetch(h.url, {
        redirect: 'manual',
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Peppol-Event': d.event, 'X-Peppol-Signature': sign(h.secret, d.payload) },
        body: d.payload,
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      await db.prepare("UPDATE webhook_deliveries SET status = 'delivered', attempts = ?, last_error = NULL WHERE id = ?").run(attempts, d.id);
    } catch (e) {
      const failed = attempts >= 8;
      const delayMin = Math.min(2 ** attempts, 720);
      await db.prepare(`UPDATE webhook_deliveries SET status = ?, attempts = ?, last_error = ?, next_attempt_at = datetime('now', ?) WHERE id = ?`)
        .run(failed ? 'failed' : 'pending', attempts, String(e.message).slice(0, 300), `+${delayMin} minutes`, d.id);
    }
  }

  let running = false;
  let stopped = false;
  async function processQueue() {
    if (running || stopped) return;
    running = true;
    try {
      const due = await db.prepare("SELECT * FROM webhook_deliveries WHERE status = 'pending' AND next_attempt_at <= datetime('now') ORDER BY id LIMIT 50").all();
      for (const d of due) { if (stopped) break; await deliver(d); }
    } catch (e) {
      if (!stopped) console.error('webhooks:', e.message);
    } finally { running = false; }
  }

  function start() { if (!timer) { timer = setInterval(processQueue, 30000); timer.unref(); } }
  function stop() { stopped = true; clearInterval(timer); timer = null; }
  return { emit, processQueue, start, stop };
}

module.exports = { createWebhooks, sign, EVENTS };
