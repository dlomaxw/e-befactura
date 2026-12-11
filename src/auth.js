// User accounts: each client (company) has its own users. Roles per company:
//   owner  : everything, incl. company settings, e-invoice box, API keys, webhooks, team
//   member : invoices, purchases, customers, products
//   viewer : read-only
// Passwords: scrypt. Sessions: random token (stored hashed), 7 days sliding expiry.
'use strict';
const crypto = require('node:crypto');
const { AppError } = require('./service');
const { createLimiter } = require('./ratelimit');

const M = (fr, nl, en) => ({ fr, nl, en });
const ROLES = ['owner', 'member', 'viewer'];
const SESSION_DAYS = 7;
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(pw, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$16384$${salt.toString('base64')}$${hash.toString('base64')}`;
}
function verifyPassword(pw, stored) {
  const [alg, n, salt, hash] = String(stored).split('$');
  if (alg !== 'scrypt') return false;
  const expected = Buffer.from(hash, 'base64');
  const got = crypto.scryptSync(pw, Buffer.from(salt, 'base64'), expected.length, { N: Number(n), r: 8, p: 1 });
  return crypto.timingSafeEqual(got, expected);
}
// Dummy hash so unknown e-mails take as long as wrong passwords (no user enumeration by timing).
// Computed on first use: Workers forbid random values at load time.
let dummyHash = null;
const DUMMY = () => (dummyHash ??= hashPassword(crypto.randomBytes(16).toString('hex')));

function checkPassword(pw) {
  if (typeof pw !== 'string' || pw.length < 10) {
    throw new AppError(400, 'weak_password', M('Le mot de passe doit contenir au moins 10 caractères.', 'Het wachtwoord moet minstens 10 tekens bevatten.', 'Password must be at least 10 characters.'));
  }
}
const normEmail = (e) => String(e || '').trim().toLowerCase();
const isEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
const tempPassword = () => crypto.randomBytes(9).toString('base64url'); // 12 chars

function createAuth(db, svc) {
  // Failed logins counted in the database: per account (10 / 15 min) and per network address (100 / 15 min).
  const limiter = createLimiter(db);
  const LOCK = 15 * 60;
  const tooMany = () => new AppError(429, 'too_many_attempts', M('Trop de tentatives. Réessayez dans 15 minutes.', 'Te veel pogingen. Probeer opnieuw over 15 minuten.', 'Too many attempts. Try again in 15 minutes.'));
  async function throttle(email, ip) {
    const { edge } = limiter.splitIp(ip);
    if (await limiter.peek(`login:u:${email}`, LOCK) >= 10 || await limiter.peek(`login:e:${edge}`, LOCK) >= 100) throw tooMany();
  }
  async function fail(email, ip) {
    const { edge } = limiter.splitIp(ip);
    await limiter.hit(`login:u:${email}`, LOCK);
    await limiter.hit(`login:e:${edge}`, LOCK);
  }

  async function publicUser(u) {
    if (!u) return null;
    const memberships = await db.prepare('SELECT m.company_id, m.role, c.name AS company_name FROM memberships m JOIN companies c ON c.id = m.company_id WHERE m.user_id = ? ORDER BY c.name').all(u.id);
    return { id: u.id, email: u.email, name: u.name, language: u.language, must_change_password: !!u.must_change_password, is_platform_admin: !!u.is_platform_admin, memberships };
  }

  async function createUser({ email, name, language, password, must_change_password = 0, is_platform_admin = 0 }) {
    email = normEmail(email);
    if (!isEmail(email)) throw new AppError(400, 'invalid_email', M('Adresse e-mail invalide.', 'Ongeldig e-mailadres.', 'Invalid e-mail address.'));
    if (await db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) throw new AppError(409, 'email_taken', M('Cette adresse e-mail a déjà un compte.', 'Dit e-mailadres heeft al een account.', 'This e-mail already has an account.'));
    checkPassword(password);
    const r = await db.prepare('INSERT INTO users (email, name, language, password_hash, must_change_password, is_platform_admin) VALUES (?, ?, ?, ?, ?, ?)')
      .run(email, name || null, ['fr', 'nl', 'en', 'de'].includes(language) ? language : 'fr', hashPassword(password), must_change_password ? 1 : 0, is_platform_admin ? 1 : 0);
    return await db.prepare('SELECT * FROM users WHERE id = ?').get(Number(r.lastInsertRowid));
  }

  async function newSession(userId) {
    const token = 'ses_' + crypto.randomBytes(32).toString('base64url');
    await db.prepare(`INSERT INTO sessions (user_id, token_hash, expires_at) VALUES (?, ?, datetime('now', '+${SESSION_DAYS} days'))`).run(userId, sha256(token));
    await db.prepare("UPDATE users SET last_login_at = datetime('now') WHERE id = ?").run(userId);
    return token;
  }

  // D1 has no interactive transactions: validate first, then write, and undo on failure.
  async function undoCompany(id) {
    await db.prepare('DELETE FROM memberships WHERE company_id = ?').run(id);
    await db.prepare('DELETE FROM companies WHERE id = ?').run(id);
  }

  return {
    ROLES,

    /** Self-service registration: a new client creates its company + owner account. */
    async signup({ email, password, name, language, company }, ip = '') {
      await limiter.guard('signup', ip, { perClient: 5, perEdge: 40 });
      if (!company?.name) throw new AppError(400, 'invalid', M('Nom de l’entreprise requis.', 'Naam van de onderneming vereist.', 'Company name required.'));
      const e = normEmail(email);
      if (!isEmail(e)) throw new AppError(400, 'invalid_email', M('Adresse e-mail invalide.', 'Ongeldig e-mailadres.', 'Invalid e-mail address.'));
      checkPassword(password);
      if (await db.prepare('SELECT 1 FROM users WHERE email = ?').get(e)) throw new AppError(409, 'email_taken', M('Cette adresse e-mail a déjà un compte.', 'Dit e-mailadres heeft al een account.', 'This e-mail already has an account.'));
      const co = await svc.companies.create({ language, ap_adapter: 'manual', ...company });
      let user;
      try {
        user = await createUser({ email, password, name, language });
        await db.prepare("INSERT INTO memberships (user_id, company_id, role) VALUES (?, ?, 'owner')").run(user.id, co.id);
      } catch (err) {
        await undoCompany(co.id);
        if (user) await db.prepare('DELETE FROM users WHERE id = ?').run(user.id);
        throw err;
      }
      return { token: await newSession(user.id), user: await publicUser(user), company_id: co.id };
    },

    async login({ email, password }, ip = '') {
      email = normEmail(email);
      await throttle(email, ip);
      const u = await db.prepare('SELECT * FROM users WHERE email = ?').get(email);
      const ok = verifyPassword(String(password || ''), u ? u.password_hash : DUMMY());
      if (!u || !ok || u.disabled) {
        await fail(email, ip);
        throw new AppError(401, 'bad_credentials', M('E-mail ou mot de passe incorrect.', 'Onjuist e-mailadres of wachtwoord.', 'Wrong e-mail or password.'));
      }
      return { token: await newSession(u.id), user: await publicUser(u) };
    },

    /** Resolve a session token to its user (sliding expiry). */
    async fromToken(token) {
      const s = await db.prepare("SELECT * FROM sessions WHERE token_hash = ? AND expires_at > datetime('now')").get(sha256(token));
      if (!s) return null;
      const u = await db.prepare('SELECT * FROM users WHERE id = ? AND disabled = 0').get(s.user_id);
      if (!u) return null;
      await db.prepare(`UPDATE sessions SET last_seen_at = datetime('now'), expires_at = datetime('now', '+${SESSION_DAYS} days') WHERE id = ?`).run(s.id);
      return u;
    },
    async roleIn(userId, companyId) {
      return (await db.prepare('SELECT role FROM memberships WHERE user_id = ? AND company_id = ?').get(userId, companyId))?.role || null;
    },
    async firstCompany(userId) {
      return (await db.prepare('SELECT company_id FROM memberships WHERE user_id = ? ORDER BY company_id LIMIT 1').get(userId))?.company_id || null;
    },
    async logout(token) { await db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token)); },
    async me(userId) { return await publicUser(await db.prepare('SELECT * FROM users WHERE id = ?').get(userId)); },

    async changePassword(userId, { current_password, new_password }) {
      const u = await db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
      if (!verifyPassword(String(current_password || ''), u.password_hash)) throw new AppError(400, 'bad_credentials', M('Mot de passe actuel incorrect.', 'Huidig wachtwoord onjuist.', 'Current password is wrong.'));
      checkPassword(new_password);
      await db.prepare('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?').run(hashPassword(new_password), userId);
      await db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId); // log out everywhere
      return { token: await newSession(userId) };
    },
    async updateProfile(userId, { name, language }) {
      await db.prepare('UPDATE users SET name = COALESCE(?, name), language = COALESCE(?, language) WHERE id = ?')
        .run(name ?? null, ['fr', 'nl', 'en', 'de'].includes(language) ? language : null, userId);
      return await this.me(userId);
    },

    // ----- team (per company) -----
    async members(cid) {
      return await db.prepare('SELECT u.id, u.email, u.name, m.role, u.last_login_at, u.disabled FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.company_id = ? ORDER BY u.email').all(cid);
    },
    /** Add a user to the company. Unknown e-mail → account created with a one-time temporary password. */
    async addMember(cid, input) { return this._addMember(cid, input); },
    async _addMember(cid, { email, name, role = 'member', language }) {
      if (!ROLES.includes(role)) throw new AppError(400, 'invalid_role', 'Invalid role');
      {
        let u = await db.prepare('SELECT * FROM users WHERE email = ?').get(normEmail(email));
        let temporary_password = null;
        if (!u) {
          temporary_password = tempPassword();
          u = await createUser({ email, name, language, password: temporary_password, must_change_password: 1 });
        }
        if (await this.roleIn(u.id, cid)) throw new AppError(409, 'already_member', M('Déjà membre de cette entreprise.', 'Al lid van deze onderneming.', 'Already a member of this company.'));
        await db.prepare('INSERT INTO memberships (user_id, company_id, role) VALUES (?, ?, ?)').run(u.id, cid, role);
        return { id: u.id, email: u.email, role, temporary_password };
      }
    },
    async setRole(cid, userId, role) {
      if (!ROLES.includes(role)) throw new AppError(400, 'invalid_role', 'Invalid role');
      await this.guardLastOwner(cid, userId, role);
      await db.prepare('UPDATE memberships SET role = ? WHERE company_id = ? AND user_id = ?').run(role, cid, userId);
      return await this.members(cid);
    },
    async removeMember(cid, userId) {
      await this.guardLastOwner(cid, userId, null);
      await db.prepare('DELETE FROM memberships WHERE company_id = ? AND user_id = ?').run(cid, userId);
      if (!await db.prepare('SELECT 1 FROM memberships WHERE user_id = ?').get(userId)) await db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
    },
    async guardLastOwner(cid, userId, newRole) {
      if (newRole === 'owner') return;
      if (await this.roleIn(userId, cid) !== 'owner') return;
      const owners = (await db.prepare("SELECT COUNT(*) n FROM memberships WHERE company_id = ? AND role = 'owner'").get(cid)).n;
      if (owners <= 1) throw new AppError(409, 'last_owner', M('Il faut au moins un propriétaire.', 'Er moet minstens één eigenaar zijn.', 'A company needs at least one owner.'));
    },
    /** Platform operator: create a client company together with its owner account. */
    async createClient({ company, owner }) {
      const co = await svc.companies.create(company || {});
      let m = null;
      try {
        if (owner?.email) m = await this._addMember(co.id, { ...owner, role: 'owner' });
      } catch (err) { await undoCompany(co.id); throw err; }
      return { company: await svc.companies.get(co.id), owner: m };
    },
  };
}

module.exports = { createAuth, hashPassword, verifyPassword };
