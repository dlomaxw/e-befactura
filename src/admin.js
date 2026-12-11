// Platform administration: what the operator of the platform (not a client) can do.
//   - named admin access tokens (adt_…), revocable, optional expiry — for admins and back-office scripts
//   - client companies: overview, suspend / reactivate, API keys for integrations
//   - users: create, reset password (temporary password), disable, grant / remove platform admin
//   - requests from clients (password reset, e-invoice box connection, account, …): queue + status
//   - audit log of every admin action
'use strict';
const crypto = require('node:crypto');
const { AppError } = require('./service');
const { hashPassword } = require('./auth');

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const tempPassword = () => crypto.randomBytes(9).toString('base64url');
const REQUEST_TYPES = ['password_reset', 'access_point', 'account', 'invoice', 'other'];
const REQUEST_STATUSES = ['open', 'in_progress', 'done', 'rejected'];
const M = (fr, nl, en) => ({ fr, nl, en });

function createAdmin(db, svc) {
  const audit = async (actor, action, target, detail) => await db.prepare('INSERT INTO audit_log (actor, action, target, detail) VALUES (?, ?, ?, ?)')
    .run(actor || null, action, target == null ? null : String(target), detail == null ? null : (typeof detail === 'string' ? detail : JSON.stringify(detail)));
  const userRow = async (id) => {
    const u = await db.prepare('SELECT * FROM users WHERE id = ?').get(id);
    if (!u) throw new AppError(404, 'not_found', 'User not found');
    return u;
  };
  const companyRow = async (id) => {
    const c = await svc.companies.raw(id);
    if (!c) throw new AppError(404, 'not_found', 'Company not found');
    return c;
  };
  const adminCount = async () => (await db.prepare('SELECT COUNT(*) n FROM users WHERE is_platform_admin = 1 AND disabled = 0').get()).n;
  const recentFailures = new Map(); // ip -> [timestamps] (public password-reset requests)

  const tokens = {
    async create({ name, expires_days }, actor) {
      if (!name) throw new AppError(400, 'invalid', M('Nom du jeton requis.', 'Naam van het token vereist.', 'Token name required.'));
      const days = Number(expires_days) || null;
      if (days !== null && (days < 1 || days > 3650)) throw new AppError(400, 'invalid', 'expires_days must be 1–3650');
      const token = 'adt_' + crypto.randomBytes(32).toString('base64url');
      const r = await db.prepare(`INSERT INTO admin_tokens (name, prefix, token_hash, created_by, expires_at) VALUES (?, ?, ?, ?, ${days ? `datetime('now', '+${days} days')` : 'NULL'})`)
        .run(String(name).slice(0, 80), token.slice(0, 10), sha256(token), actor || null);
      const id = Number(r.lastInsertRowid);
      await audit(actor, 'admin_token.create', id, { name, expires_days: days });
      return { id, name, token, prefix: token.slice(0, 10), expires_at: (await db.prepare('SELECT expires_at FROM admin_tokens WHERE id = ?').get(id)).expires_at };
    },
    list: async () => await db.prepare('SELECT id, name, prefix, created_by, created_at, expires_at, last_used_at, revoked_at FROM admin_tokens ORDER BY id DESC').all(),
    async revoke(id, actor) {
      const r = await db.prepare("UPDATE admin_tokens SET revoked_at = datetime('now') WHERE id = ? AND revoked_at IS NULL").run(id);
      if (!r.changes) throw new AppError(404, 'not_found', 'Token not found or already revoked');
      await audit(actor, 'admin_token.revoke', id);
    },
    async authenticate(token) {
      const t = await db.prepare("SELECT * FROM admin_tokens WHERE token_hash = ? AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > datetime('now'))").get(sha256(token));
      if (!t) return null;
      await db.prepare("UPDATE admin_tokens SET last_used_at = datetime('now') WHERE id = ?").run(t.id);
      return t;
    },
  };

  const companies = {
    async list() {
      return (await db.prepare(`SELECT c.id, c.name, c.enterprise_number, c.vat_number, c.city, c.language, c.ap_adapter, c.ap_provider, c.disabled, c.created_at,
          (SELECT COUNT(*) FROM memberships m WHERE m.company_id = c.id) AS users,
          (SELECT COUNT(*) FROM documents d WHERE d.company_id = c.id AND d.direction = 'out' AND d.status != 'draft') AS sent_docs,
          (SELECT COUNT(*) FROM documents d WHERE d.company_id = c.id AND d.direction = 'in') AS received_docs,
          (SELECT COUNT(*) FROM documents d WHERE d.company_id = c.id AND d.status = 'failed') AS failed_docs,
          (SELECT MAX(u.last_login_at) FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.company_id = c.id) AS last_login_at,
          (SELECT COUNT(*) FROM api_keys k WHERE k.company_id = c.id AND k.revoked_at IS NULL) AS api_keys
        FROM companies c ORDER BY c.name`).all()).map((c) => ({ ...c, disabled: !!c.disabled }));
    },
    async detail(id) {
      await companyRow(id);
      return {
        company: await svc.companies.get(id),
        members: await db.prepare('SELECT u.id, u.email, u.name, m.role, u.disabled, u.last_login_at FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.company_id = ? ORDER BY u.email').all(id),
        api_keys: await svc.apiKeys.list(id),
        requests: await db.prepare('SELECT * FROM support_requests WHERE company_id = ? ORDER BY id DESC LIMIT 50').all(id),
      };
    },
    async setDisabled(id, disabled, actor) {
      await companyRow(id);
      await db.prepare('UPDATE companies SET disabled = ? WHERE id = ?').run(disabled ? 1 : 0, id);
      await audit(actor, disabled ? 'company.suspend' : 'company.reactivate', id);
      return (await this.list()).find((c) => c.id === id);
    },
    async createApiKey(id, name, actor) {
      await companyRow(id);
      const k = await svc.apiKeys.create(id, name || 'API key (admin)');
      await audit(actor, 'api_key.create', id, { key_id: k.id, name: k.name });
      return k;
    },
    async revokeApiKey(id, keyId, actor) {
      await svc.apiKeys.revoke(id, keyId);
      await audit(actor, 'api_key.revoke', id, { key_id: keyId });
    },
  };

  const users = {
    async list({ q } = {}) {
      const rows = q
        ? await db.prepare("SELECT * FROM users WHERE email LIKE ? OR name LIKE ? ORDER BY email LIMIT 500").all(`%${q}%`, `%${q}%`)
        : await db.prepare('SELECT * FROM users ORDER BY email LIMIT 500').all();
      const mem = db.prepare('SELECT m.company_id, m.role, c.name AS company_name FROM memberships m JOIN companies c ON c.id = m.company_id WHERE m.user_id = ?');
      return Promise.all(rows.map(async (u) => ({
        id: u.id, email: u.email, name: u.name, language: u.language, disabled: !!u.disabled, is_platform_admin: !!u.is_platform_admin,
        must_change_password: !!u.must_change_password, created_at: u.created_at, last_login_at: u.last_login_at, memberships: await mem.all(u.id),
      })));
    },
    /** Create a user (client user or platform admin) with a one-time temporary password. */
    async create({ email, name, language, is_platform_admin, company_id, role }, actor) {
      email = String(email || '').trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new AppError(400, 'invalid_email', M('Adresse e-mail invalide.', 'Ongeldig e-mailadres.', 'Invalid e-mail address.'));
      if (await db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) throw new AppError(409, 'email_taken', M('Cette adresse e-mail a déjà un compte.', 'Dit e-mailadres heeft al een account.', 'This e-mail already has an account.'));
      if (company_id) await companyRow(Number(company_id));
      if (role && !['owner', 'member', 'viewer'].includes(role)) throw new AppError(400, 'invalid_role', 'Invalid role');
      const pw = tempPassword();
      const r = await db.prepare('INSERT INTO users (email, name, language, password_hash, must_change_password, is_platform_admin) VALUES (?, ?, ?, ?, 1, ?)')
        .run(email, name || null, ['fr', 'nl', 'en', 'de'].includes(language) ? language : 'fr', hashPassword(pw), is_platform_admin ? 1 : 0);
      const id = Number(r.lastInsertRowid);
      if (company_id) await db.prepare('INSERT INTO memberships (user_id, company_id, role) VALUES (?, ?, ?)').run(id, Number(company_id), role || 'member');
      await audit(actor, 'user.create', id, { email, is_platform_admin: !!is_platform_admin, company_id: company_id || null, role: company_id ? role || 'member' : null });
      return { id, email, temporary_password: pw };
    },
    async update(id, { disabled, is_platform_admin, name }, actor, self) {
      const u = await userRow(id);
      if (self && self === id && (disabled === true || is_platform_admin === false)) {
        throw new AppError(409, 'self_lockout', M('Vous ne pouvez pas vous désactiver ou retirer vos propres droits.', 'U kunt uzelf niet uitschakelen of uw eigen rechten intrekken.', 'You cannot disable yourself or remove your own admin rights.'));
      }
      const losesAdmin = u.is_platform_admin && !u.disabled && (disabled === true || is_platform_admin === false);
      if (losesAdmin && await adminCount() <= 1) throw new AppError(409, 'last_admin', M('Il faut au moins un administrateur actif.', 'Er moet minstens één actieve beheerder zijn.', 'At least one active admin is required.'));
      const patch = {};
      if (typeof disabled === 'boolean') patch.disabled = disabled ? 1 : 0;
      if (typeof is_platform_admin === 'boolean') patch.is_platform_admin = is_platform_admin ? 1 : 0;
      if (typeof name === 'string') patch.name = name;
      const keys = Object.keys(patch);
      if (keys.length) await db.prepare(`UPDATE users SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...keys.map((k) => patch[k]), id);
      if (patch.disabled) await db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
      await audit(actor, 'user.update', id, patch);
      return (await this.list()).find((x) => x.id === id);
    },
    /** New temporary password, all sessions closed; the user must change it at next login. */
    async resetPassword(id, actor) {
      const u = await userRow(id);
      const pw = tempPassword();
      await db.prepare('UPDATE users SET password_hash = ?, must_change_password = 1 WHERE id = ?').run(hashPassword(pw), id);
      await db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
      await audit(actor, 'user.reset_password', id, { email: u.email });
      return { id, email: u.email, temporary_password: pw };
    },
    async revokeSessions(id, actor) {
      await userRow(id);
      const n = (await db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id)).changes;
      await audit(actor, 'user.revoke_sessions', id, { sessions: n });
      return { revoked: n };
    },
  };

  const requests = {
    TYPES: REQUEST_TYPES,
    /** From a signed-in client user (company context). */
    async create({ company_id, user_id, email, type, subject, message }) {
      if (!REQUEST_TYPES.includes(type)) type = 'other';
      if (!subject && !message) throw new AppError(400, 'invalid', M('Décrivez votre demande.', 'Beschrijf uw aanvraag.', 'Describe your request.'));
      const r = await db.prepare('INSERT INTO support_requests (company_id, user_id, email, type, subject, message) VALUES (?, ?, ?, ?, ?, ?)')
        .run(company_id || null, user_id || null, email || null, type, String(subject || '').slice(0, 200) || null, String(message || '').slice(0, 5000) || null);
      return await db.prepare('SELECT * FROM support_requests WHERE id = ?').get(Number(r.lastInsertRowid));
    },
    /** Public "forgot password": always the same answer (no account enumeration), rate-limited per IP. */
    async passwordReset({ email, message }, ip = '') {
      const now = Date.now();
      const list = (recentFailures.get(ip) || []).filter((t) => now - t < 3600e3);
      if (list.length >= 5) throw new AppError(429, 'too_many_attempts', M('Trop de demandes. Réessayez plus tard.', 'Te veel aanvragen. Probeer later opnieuw.', 'Too many requests. Try again later.'));
      list.push(now); recentFailures.set(ip, list);
      email = String(email || '').trim().toLowerCase();
      if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        const u = await db.prepare('SELECT id FROM users WHERE email = ?').get(email);
        const open = await db.prepare("SELECT 1 FROM support_requests WHERE email = ? AND type = 'password_reset' AND status IN ('open','in_progress')").get(email);
        if (!open) {
          const co = u && await db.prepare('SELECT company_id FROM memberships WHERE user_id = ? ORDER BY company_id LIMIT 1').get(u.id);
          await this.create({ email, user_id: u?.id, company_id: co?.company_id, type: 'password_reset', subject: u ? 'Password reset' : 'Password reset (unknown e-mail)', message: message || '-' });
        }
      }
      return { ok: true };
    },
    /** Public website contact form → request queue. Rate-limited per IP. */
    async contact({ name, email, company, phone, topic, message }, ip = '') {
      const now = Date.now();
      const key = 'contact|' + ip;
      const list = (recentFailures.get(key) || []).filter((t) => now - t < 3600e3);
      if (list.length >= 5) throw new AppError(429, 'too_many_attempts', M('Trop de demandes. Réessayez plus tard.', 'Te veel aanvragen. Probeer later opnieuw.', 'Too many requests. Try again later.'));
      email = String(email || '').trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new AppError(400, 'invalid_email', M('Adresse e-mail invalide.', 'Ongeldig e-mailadres.', 'Invalid e-mail address.'));
      if (!message || String(message).trim().length < 5) throw new AppError(400, 'invalid', M('Écrivez votre message.', 'Schrijf uw bericht.', 'Write your message.'));
      list.push(now); recentFailures.set(key, list);
      const subject = `Contact${topic ? ' – ' + String(topic).slice(0, 40) : ''}: ${String(name || '').slice(0, 80)}${company ? ' (' + String(company).slice(0, 80) + ')' : ''}`;
      const body = [message, phone ? `Tel: ${String(phone).slice(0, 40)}` : null].filter(Boolean).join('\n\n');
      await this.create({ email, type: topic === 'access_point' ? 'access_point' : 'other', subject, message: body });
      return { ok: true };
    },
    async list({ status, type } = {}) {
      const where = []; const args = [];
      if (status) { where.push('r.status = ?'); args.push(status); }
      if (type) { where.push('r.type = ?'); args.push(type); }
      return await db.prepare(`SELECT r.*, c.name AS company_name FROM support_requests r LEFT JOIN companies c ON c.id = r.company_id
        ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY CASE r.status WHEN 'open' THEN 0 WHEN 'in_progress' THEN 1 ELSE 2 END, r.id DESC LIMIT 500`).all(...args);
    },
    forCompany: async (cid) => await db.prepare('SELECT id, type, subject, message, status, admin_note, created_at, updated_at FROM support_requests WHERE company_id = ? ORDER BY id DESC LIMIT 100').all(cid),
    async update(id, { status, admin_note }, actor) {
      const r = await db.prepare('SELECT * FROM support_requests WHERE id = ?').get(id);
      if (!r) throw new AppError(404, 'not_found', 'Request not found');
      if (status && !REQUEST_STATUSES.includes(status)) throw new AppError(400, 'invalid', 'Invalid status');
      await db.prepare("UPDATE support_requests SET status = COALESCE(?, status), admin_note = COALESCE(?, admin_note), handled_by = ?, updated_at = datetime('now') WHERE id = ?")
        .run(status || null, admin_note ?? null, actor || null, id);
      await audit(actor, 'request.update', id, { status, admin_note });
      return await db.prepare('SELECT * FROM support_requests WHERE id = ?').get(id);
    },
  };

  async function overview() {
    const one = async (sql, ...a) => (await db.prepare(sql).get(...a)).n;
    return {
      companies: await one('SELECT COUNT(*) n FROM companies'),
      companies_suspended: await one('SELECT COUNT(*) n FROM companies WHERE disabled = 1'),
      users: await one('SELECT COUNT(*) n FROM users'),
      admins: await one('SELECT COUNT(*) n FROM users WHERE is_platform_admin = 1 AND disabled = 0'),
      active_sessions: await one("SELECT COUNT(*) n FROM sessions WHERE expires_at > datetime('now')"),
      docs_sent_30d: await one("SELECT COUNT(*) n FROM documents WHERE direction = 'out' AND sent_at >= datetime('now', '-30 days')"),
      docs_received_30d: await one("SELECT COUNT(*) n FROM documents WHERE direction = 'in' AND created_at >= datetime('now', '-30 days')"),
      docs_failed: await one("SELECT COUNT(*) n FROM documents WHERE status = 'failed'"),
      requests_open: await one("SELECT COUNT(*) n FROM support_requests WHERE status IN ('open','in_progress')"),
      admin_tokens_active: await one("SELECT COUNT(*) n FROM admin_tokens WHERE revoked_at IS NULL AND (expires_at IS NULL OR expires_at > datetime('now'))"),
      by_adapter: await db.prepare('SELECT ap_adapter AS adapter, COUNT(*) AS n FROM companies GROUP BY ap_adapter ORDER BY n DESC').all(),
    };
  }

  return {
    tokens, companies, users, requests, overview, audit,
    auditList: async ({ limit = 200 } = {}) => await db.prepare('SELECT * FROM audit_log ORDER BY id DESC LIMIT ?').all(Math.min(Number(limit) || 200, 1000)),
    isCompanyDisabled: async (id) => !!(await db.prepare('SELECT disabled FROM companies WHERE id = ?').get(id))?.disabled,
  };
}

module.exports = { createAdmin, REQUEST_TYPES, REQUEST_STATUSES };
