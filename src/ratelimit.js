// Rate limits stored in the database (shared by all Worker instances, survives restarts).
// Fixed windows: key → { window_start (unix s), count }.
// "ip" strings are "edge|client" on Cloudflare (edge = address Cloudflare saw, cannot be forged;
// client = forwarded address from the website proxy, can be forged) and a plain address on Node.js.
'use strict';
const { AppError } = require('./service');

const M = (fr, nl, en) => ({ fr, nl, en });
const TOO_MANY = () => new AppError(429, 'too_many_attempts', M('Trop de demandes. Réessayez plus tard.', 'Te veel aanvragen. Probeer later opnieuw.', 'Too many requests. Try again later.'));

const splitIp = (ip) => {
  const [edge, client] = String(ip || '').split('|');
  return { edge: edge || 'none', client: `${edge || ''}|${client || ''}` };
};

function createLimiter(db) {
  /** Count one event; returns the count in the current window. */
  async function hit(key, windowSec) {
    const r = await db.prepare(`INSERT INTO rate_limits (key, window_start, count) VALUES (?, CAST(strftime('%s','now') AS INTEGER), 1)
      ON CONFLICT(key) DO UPDATE SET
        count = CASE WHEN window_start + ? <= CAST(strftime('%s','now') AS INTEGER) THEN 1 ELSE count + 1 END,
        window_start = CASE WHEN window_start + ? <= CAST(strftime('%s','now') AS INTEGER) THEN CAST(strftime('%s','now') AS INTEGER) ELSE window_start END
      RETURNING count`).get(key.slice(0, 200), windowSec, windowSec);
    return r.count;
  }
  /** Current count without counting. */
  async function peek(key, windowSec) {
    const r = await db.prepare("SELECT count FROM rate_limits WHERE key = ? AND window_start + ? > CAST(strftime('%s','now') AS INTEGER)").get(key.slice(0, 200), windowSec);
    return r?.count || 0;
  }
  /**
   * Count an action and refuse it past the limits: `perClient` per visitor, `perEdge` per real network address.
   */
  async function guard(name, ip, { perClient, perEdge, windowSec = 3600 }) {
    const { edge, client } = splitIp(ip);
    const [c, e] = [await hit(`${name}:c:${client}`, windowSec), await hit(`${name}:e:${edge}`, windowSec)];
    if (c > perClient || e > perEdge) throw TOO_MANY();
  }
  return { hit, peek, guard, splitIp };
}

/** Periodic clean-up (cron / timer): old rate-limit windows and expired sessions. */
async function housekeeping(db) {
  await db.prepare("DELETE FROM rate_limits WHERE window_start < CAST(strftime('%s','now') AS INTEGER) - 86400").run();
  await db.prepare("DELETE FROM sessions WHERE expires_at < datetime('now')").run();
}

module.exports = { createLimiter, housekeeping };
