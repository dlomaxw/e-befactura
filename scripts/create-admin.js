// Create (or reset) a platform administrator with a generated one-time password.
//   npm run create-admin -- trey@ebefactura.be "Trey"            (local SQLite database)
//   npm run create-admin -- trey@ebefactura.be "Trey" --sql      (writes SQL for Cloudflare D1: wrangler d1 execute --file)
// The password is written to <DATA_DIR>/ADMIN-CREDENTIALS.txt (never committed) and must be changed at first login.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { openDb } = require('../src/db');
const { hashPassword } = require('../src/auth');

const args = process.argv.slice(2);
const toSql = args.includes('--sql');
const [email, name] = args.filter((a) => a !== '--sql');
if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { console.error('Usage: npm run create-admin -- <email> [name]'); process.exit(2); }
const dataDir = path.resolve(process.env.DATA_DIR || 'data');
fs.mkdirSync(dataDir, { recursive: true });

// 16 chars, letters + digits + symbols, no ambiguous characters
const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!#%+=?';
const password = Array.from(crypto.randomBytes(16), (b) => alphabet[b % alphabet.length]).join('');
const e = email.trim().toLowerCase();
const file = path.join(dataDir, 'ADMIN-CREDENTIALS.txt');
const note = `Platform admin (one-time password, change it at first login)\n${e}\n${password}\n`;
if (toSql) {
  // Upsert for D1: run with  npx wrangler d1 execute e-befactura-db --remote --file data/admin.sql  then delete the file.
  const q = (v) => (v == null ? 'NULL' : `'${String(v).replace(/'/g, "''")}'`);
  const hash = hashPassword(password);
  const sql = [
    `INSERT INTO users (email, name, language, password_hash, must_change_password, is_platform_admin) VALUES (${q(e)}, ${q(name || null)}, 'fr', ${q(hash)}, 1, 1)`,
    `  ON CONFLICT(email) DO UPDATE SET password_hash = excluded.password_hash, must_change_password = 1, is_platform_admin = 1, disabled = 0;`,
    `DELETE FROM sessions WHERE user_id = (SELECT id FROM users WHERE email = ${q(e)});`,
    `INSERT INTO audit_log (actor, action, target, detail) VALUES ('cli', 'user.reset_password', ${q(e)}, '{"is_platform_admin":true}');`,
  ].join('\n');
  fs.writeFileSync(path.join(dataDir, 'admin.sql'), sql + '\n', { mode: 0o600 });
  fs.writeFileSync(file, note, { mode: 0o600 });
  console.log(`SQL written to ${path.join(dataDir, 'admin.sql')}; one-time password in ${file}`);
  process.exit(0);
}
const db = openDb(path.join(dataDir, 'invoices.db')).raw;
const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(e);
if (existing) {
  db.prepare('UPDATE users SET password_hash = ?, must_change_password = 1, is_platform_admin = 1, disabled = 0, name = COALESCE(?, name) WHERE id = ?').run(hashPassword(password), name || null, existing.id);
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(existing.id);
} else {
  db.prepare("INSERT INTO users (email, name, language, password_hash, must_change_password, is_platform_admin) VALUES (?, ?, 'fr', ?, 1, 1)").run(e, name || null, hashPassword(password));
}
db.prepare('INSERT INTO audit_log (actor, action, target, detail) VALUES (?, ?, ?, ?)').run('cli', existing ? 'user.reset_password' : 'user.create', e, JSON.stringify({ is_platform_admin: true }));
fs.writeFileSync(file, note, { mode: 0o600 });
console.log(`${existing ? 'Reset' : 'Created'} platform admin ${e}. One-time password written to ${file}`);
db.close();
