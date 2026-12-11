// SQLite storage (Node built-in node:sqlite). Multi-company: every business table has company_id.
// One async interface, two backends:
//   - Node.js: built-in node:sqlite file (local / self-hosted)
//   - Cloudflare Workers: D1 binding
// db.prepare(sql).get|all|run(...args) → Promise ; run → { changes, lastInsertRowid }
'use strict';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS companies (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL, trade_name TEXT, legal_form_info TEXT,
  enterprise_number TEXT, vat_number TEXT,
  street TEXT, street2 TEXT, city TEXT, postal_code TEXT, country TEXT NOT NULL DEFAULT 'BE',
  email TEXT, phone TEXT, contact_name TEXT, iban TEXT, bic TEXT,
  language TEXT NOT NULL DEFAULT 'fr',
  franchise INTEGER NOT NULL DEFAULT 0,
  invoice_prefix TEXT NOT NULL DEFAULT 'F', credit_prefix TEXT NOT NULL DEFAULT 'NC',
  default_payment_days INTEGER NOT NULL DEFAULT 30,
  ogm_prefix INTEGER NOT NULL DEFAULT 0,
  ap_adapter TEXT NOT NULL DEFAULT 'folder',
  ap_config TEXT NOT NULL DEFAULT '{}',
  inbound_secret TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS api_keys (
  id INTEGER PRIMARY KEY, company_id INTEGER NOT NULL REFERENCES companies(id),
  name TEXT, prefix TEXT NOT NULL, key_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')), last_used_at TEXT, revoked_at TEXT
);
CREATE TABLE IF NOT EXISTS customers (
  id INTEGER PRIMARY KEY, company_id INTEGER NOT NULL REFERENCES companies(id),
  external_id TEXT,
  type TEXT NOT NULL DEFAULT 'company', -- company | government | consumer
  name TEXT NOT NULL, trade_name TEXT, enterprise_number TEXT, vat_number TEXT,
  vat_exempt_art44 INTEGER NOT NULL DEFAULT 0,
  peppol_scheme TEXT, peppol_id TEXT, peppol_registered INTEGER, peppol_checked_at TEXT,
  street TEXT, street2 TEXT, city TEXT, postal_code TEXT, country TEXT NOT NULL DEFAULT 'BE',
  email TEXT, phone TEXT, contact_name TEXT,
  language TEXT NOT NULL DEFAULT 'fr',
  payment_days INTEGER,
  default_vat_category TEXT, default_exemption_reason TEXT,
  archived INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT,
  UNIQUE (company_id, external_id)
);
CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY, company_id INTEGER NOT NULL REFERENCES companies(id),
  sku TEXT, name TEXT NOT NULL, description TEXT, unit_code TEXT NOT NULL DEFAULT 'C62',
  unit_price REAL NOT NULL DEFAULT 0, vat_category TEXT NOT NULL DEFAULT 'S', vat_rate REAL NOT NULL DEFAULT 21,
  archived INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS sequences (
  company_id INTEGER NOT NULL, series TEXT NOT NULL, year INTEGER NOT NULL, last INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (company_id, series, year)
);
CREATE TABLE IF NOT EXISTS documents (
  id INTEGER PRIMARY KEY, company_id INTEGER NOT NULL REFERENCES companies(id),
  direction TEXT NOT NULL,            -- out | in
  type TEXT NOT NULL,                 -- invoice | credit_note
  status TEXT NOT NULL,               -- out: draft|issued|sent|delivered|failed ; in: received|approved|rejected
  payment_status TEXT NOT NULL DEFAULT 'unpaid', -- unpaid | paid | partial
  paid_amount REAL NOT NULL DEFAULT 0, paid_at TEXT,
  external_id TEXT,
  number TEXT, seq INTEGER, issue_date TEXT, due_date TEXT,
  customer_id INTEGER, counterparty_name TEXT, counterparty_vat TEXT,
  currency TEXT NOT NULL DEFAULT 'EUR',
  total_excl REAL, total_vat REAL, total_incl REAL, payable REAL,
  structured_communication TEXT,
  related_document_id INTEGER,
  payload TEXT NOT NULL,              -- full JSON (with seller/buyer snapshots once issued)
  ubl TEXT, ubl_sha256 TEXT,
  validation TEXT,
  ap_message_id TEXT, ap_status_detail TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT, issued_at TEXT, sent_at TEXT,
  UNIQUE (company_id, direction, external_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_doc_number_out ON documents(company_id, type, number) WHERE direction = 'out' AND number IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_doc_company ON documents(company_id, direction, status);
CREATE TABLE IF NOT EXISTS document_events (
  id INTEGER PRIMARY KEY, document_id INTEGER NOT NULL, company_id INTEGER NOT NULL,
  at TEXT NOT NULL DEFAULT (datetime('now')), event TEXT NOT NULL, actor TEXT, detail TEXT
);
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name TEXT, language TEXT NOT NULL DEFAULT 'fr',
  password_hash TEXT NOT NULL,
  must_change_password INTEGER NOT NULL DEFAULT 0,
  is_platform_admin INTEGER NOT NULL DEFAULT 0,
  disabled INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')), last_login_at TEXT
);
CREATE TABLE IF NOT EXISTS memberships (
  user_id INTEGER NOT NULL REFERENCES users(id),
  company_id INTEGER NOT NULL REFERENCES companies(id),
  role TEXT NOT NULL DEFAULT 'member', -- owner | member | viewer
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, company_id)
);
CREATE TABLE IF NOT EXISTS sessions (
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id),
  token_hash TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL, last_seen_at TEXT
);
CREATE TABLE IF NOT EXISTS admin_tokens (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, prefix TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE,
  created_by TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')), expires_at TEXT, last_used_at TEXT, revoked_at TEXT
);
CREATE TABLE IF NOT EXISTS support_requests (
  id INTEGER PRIMARY KEY, company_id INTEGER, user_id INTEGER, email TEXT,
  type TEXT NOT NULL DEFAULT 'other',       -- password_reset | access_point | account | invoice | other
  subject TEXT, message TEXT,
  status TEXT NOT NULL DEFAULT 'open',      -- open | in_progress | done | rejected
  admin_note TEXT, handled_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT
);
CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT PRIMARY KEY, window_start INTEGER NOT NULL, count INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY, at TEXT NOT NULL DEFAULT (datetime('now')),
  actor TEXT, action TEXT NOT NULL, target TEXT, detail TEXT
);
CREATE TABLE IF NOT EXISTS webhooks (
  id INTEGER PRIMARY KEY, company_id INTEGER NOT NULL, url TEXT NOT NULL, secret TEXT NOT NULL,
  events TEXT NOT NULL DEFAULT '*', active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS webhook_deliveries (
  id INTEGER PRIMARY KEY, webhook_id INTEGER NOT NULL, company_id INTEGER NOT NULL, event TEXT NOT NULL, payload TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'pending', last_error TEXT, next_attempt_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`;

const MIGRATIONS = [
  ['companies', 'ap_provider', "ALTER TABLE companies ADD COLUMN ap_provider TEXT NOT NULL DEFAULT 'none'"],
  ['companies', 'disabled', 'ALTER TABLE companies ADD COLUMN disabled INTEGER NOT NULL DEFAULT 0'],
];

const clean = (args) => args.map((v) => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v));

/** Wrap a node:sqlite DatabaseSync. */
function wrapSqlite(raw) {
  const prepare = (sql) => {
    const st = raw.prepare(sql);
    return {
      get: async (...a) => st.get(...clean(a)),
      all: async (...a) => st.all(...clean(a)),
      run: async (...a) => { const r = st.run(...clean(a)); return { changes: Number(r.changes), lastInsertRowid: Number(r.lastInsertRowid) }; },
    };
  };
  return {
    kind: 'sqlite', raw, prepare,
    exec: async (sql) => raw.exec(sql),
    /** Several statements, all-or-nothing. */
    batch: async (stmts) => {
      raw.exec('BEGIN IMMEDIATE');
      try { const out = stmts.map(([sql, args = []]) => raw.prepare(sql).all(...clean(args))); raw.exec('COMMIT'); return out; } catch (e) { raw.exec('ROLLBACK'); throw e; }
    },
    close: () => raw.close(),
  };
}

/** Wrap a Cloudflare D1 binding. */
function wrapD1(d1) {
  const bind = (sql, a) => d1.prepare(sql).bind(...clean(a));
  return {
    kind: 'd1',
    prepare: (sql) => ({
      get: async (...a) => (await bind(sql, a).first()) ?? undefined,
      all: async (...a) => (await bind(sql, a).all()).results,
      run: async (...a) => { const r = await bind(sql, a).run(); return { changes: Number(r.meta?.changes || 0), lastInsertRowid: Number(r.meta?.last_row_id || 0) }; },
    }),
    exec: (sql) => d1.exec(sql),
    batch: async (stmts) => (await d1.batch(stmts.map(([sql, args = []]) => bind(sql, args)))).map((r) => r.results),
    close: () => {},
  };
}

/** Local SQLite file (Node.js only). */
function openDb(file) {
  const fs = require('node:fs');
  const path = require('node:path');
  const { DatabaseSync } = require('node:sqlite');
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const raw = new DatabaseSync(file);
  raw.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  raw.exec(SCHEMA);
  for (const [t, col, sql] of MIGRATIONS) if (!raw.prepare(`PRAGMA table_info(${t})`).all().some((c) => c.name === col)) raw.exec(sql);
  return wrapSqlite(raw);
}

/** Full schema as one SQL script (D1 migration). */
function schemaSql() {
  let sql = SCHEMA;
  for (const [t, col, alter] of MIGRATIONS) {
    // fold additive columns into the CREATE TABLE for a fresh database
    const re = new RegExp(`(CREATE TABLE IF NOT EXISTS ${t} \\([\\s\\S]*?)\\n\\);`);
    const def = alter.replace(/^ALTER TABLE \w+ ADD COLUMN /, '');
    sql = sql.replace(re, (m, body) => `${body},\n  ${def}\n);`);
  }
  return sql;
}

module.exports = { openDb, wrapSqlite, wrapD1, schemaSql, SCHEMA };
