// Create (or reset) a platform administrator with a generated one-time password.
//   npm run create-admin -- trey@ebefactura.be "Trey"
// The password is written to <DATA_DIR>/ADMIN-CREDENTIALS.txt (never committed) and must be changed at first login.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { openDb } = require('../src/db');
const { hashPassword } = require('../src/auth');

const [email, name] = process.argv.slice(2);
if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { console.error('Usage: npm run create-admin -- <email> [name]'); process.exit(2); }
const dataDir = path.resolve(process.env.DATA_DIR || 'data');
fs.mkdirSync(dataDir, { recursive: true });
const db = openDb(path.join(dataDir, 'invoices.db'));

// 16 chars, letters + digits + symbols, no ambiguous characters
const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!#%+=?';
const password = Array.from(crypto.randomBytes(16), (b) => alphabet[b % alphabet.length]).join('');
const e = email.trim().toLowerCase();
const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(e);
if (existing) {
  db.prepare('UPDATE users SET password_hash = ?, must_change_password = 1, is_platform_admin = 1, disabled = 0, name = COALESCE(?, name) WHERE id = ?').run(hashPassword(password), name || null, existing.id);
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(existing.id);
} else {
  db.prepare("INSERT INTO users (email, name, language, password_hash, must_change_password, is_platform_admin) VALUES (?, ?, 'fr', ?, 1, 1)").run(e, name || null, hashPassword(password));
}
db.prepare('INSERT INTO audit_log (actor, action, target, detail) VALUES (?, ?, ?, ?)').run('cli', existing ? 'user.reset_password' : 'user.create', e, JSON.stringify({ is_platform_admin: true }));
const file = path.join(dataDir, 'ADMIN-CREDENTIALS.txt');
fs.writeFileSync(file, `Platform admin (one-time password, change it at first login)\n${e}\n${password}\n`, { mode: 0o600 });
console.log(`${existing ? 'Reset' : 'Created'} platform admin ${e}. One-time password written to ${file}`);
db.close();
