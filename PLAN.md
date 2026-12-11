# Factuur / Facture Peppol — Plan

Belgian e-invoicing system, bilingual **FR / NL** (EN fallback for developers), compliant with the
regime in force in **2027**, designed to be **integrated into any business** (any size, any sector,
any existing ERP / webshop / accounting tool).

---

## 1. Regulatory scope (Belgium, situation 2027)

| Topic | Rule | How the app handles it |
|---|---|---|
| B2B e-invoicing mandate | Since 1 Jan 2026, structured e-invoices mandatory for domestic B2B between Belgian VAT-registered businesses. Tolerance ended 31 Mar 2026. | Every B2B invoice/credit note to a Belgian VAT customer is produced as Peppol BIS Billing 3.0 UBL and sent over Peppol. PDF is only a human-readable copy. |
| Standard | EN 16931 + Peppol BIS Billing 3.0 (UBL 2.1) | UBL generator + rule validator (EN 16931 core rules, Peppol rules, Belgian specifics). |
| Reception | Every VAT-registered business (incl. B2C-only, franchise regime) must be able to **receive**. | Inbox: receive via Access Point (API/polling/webhook) or import XML; parse, validate, approve/reject, mark paid. |
| Who / exclusions | B2C, art. 44 exempt-only businesses, cross-border: outside the mandate. | Customer "type" (BE B2B / EU B2B / non-EU / consumer / government). The app tells the user per invoice whether Peppol is **mandatory**, **recommended** or **not applicable**. Peppol still allowed for EU customers if they are registered. |
| B2G | Mandatory since 1 Mar 2024 (Mercurius). | Customer type "government" → Peppol mandatory, buyer reference (BT-10) / order ref required. |
| Peppol identifiers | Belgian endpoint: scheme **0208** (KBO/BCE enterprise number). 9925 (BE VAT) still accepted. | Enterprise number + mod-97 validation, endpoint scheme auto-derived. Peppol Directory lookup to check customer registration. |
| VAT rates | 0 / 6 / 12 / 21 % (category-to-product mapping changed in 2026; rates stay configurable). | Rates table per company, editable; no hard-coding in invoice logic. |
| VAT categories | S, Z, E, AE (reverse charge / autoliquidation), K (intra-EU), G (export), O (outside scope) | Each category forces the right exemption reason code (VATEX) and **bilingual legal mention** (FR/NL). |
| Small enterprise franchise (art. 56bis) | No VAT charged, mention required, still must issue e-invoices. | Company setting "franchise regime" → category E + legal mention automatically. |
| Mandatory invoice mentions (AR n°1 art. 5) | Sequential number, dates, parties + VAT numbers, description, quantities, unit price, base per rate, VAT per rate, exemption mentions | Enforced by validator before an invoice can be issued. |
| Numbering | Unbroken sequence per series | Numbers assigned **only at issue time**, inside a DB transaction, per company/series/year. Drafts have no number. Issued documents are immutable; corrections only via credit note. |
| Retention | 10 years (VAT records) | Original UBL (sent and received) stored unchanged with SHA-256 hash; never deleted; export archive. |
| Sanctions | €1,500 / €3,000 / €5,000 | Pre-issue validation blocks non-compliant documents. |
| Next steps | ~2028 planned: e-reporting to FPS Finance (near real-time); 2030 ViDA cross-border | Data model keeps full structured data + status timeline per document, so an e-reporting adapter can be added without migration. |

> Rates, legal mentions and dates are kept in one file (`src/belgium.js`) so they can be updated when the law changes.

## 2. Languages (FR / NL)

- **UI**: full French and Dutch translations (`public/i18n.js`), language switch persisted per user/browser; English fallback.
- **Documents**: each customer has a language (fr / nl / de / en). Legal mentions (reverse charge, intra-EU, franchise, exemption) and the printable invoice are rendered in the **customer's** language. Belgian law requires the language of the region; the app warns if the company's region (Flanders → NL, Wallonia → FR, Brussels → FR or NL) does not match.
- API error messages: code + FR/NL/EN message.

## 3. "Integrate into any business"

1. **Multi-company (multi-tenant) with one account per client**: each business signs up (or is onboarded by the operator) and gets its own owner account. It invites users with the roles owner, member or viewer, and only ever sees its own data. Every table carries `company_id`, and every request is checked against the user's membership.
2. **REST API** (`/api/v1/...`), JSON, with **API keys** per company (hashed in DB, scoped). OpenAPI 3 spec served at `/api/v1/openapi.json`.
3. **Webhooks**: per company, HMAC-SHA256-signed POSTs on events (`invoice.issued`, `invoice.sent`, `invoice.delivery_failed`, `inbound.received`, `invoice.paid`), with retries.
4. **Import / export**: create invoices from JSON (API, idempotent via `external_id`, inline customer upsert); import received UBL XML (upload, folder, AP poll or AP push); export UBL and CSV (Belgian Excel format).
5. **Each client's own e-invoice box** (see BOX-RESEARCH.md). Provider list with presets (Billit pre-filled), plus adapters chosen per company:
   - `manual` — download the UBL and upload it into the box (for boxes without an API, e.g. those bundled in accounting software)
   - `folder` — writes UBL to `outbox/`, reads `inbox/` (testing, or bridging with any AP software)
   - `http` — generic REST AP: POST UBL, poll for received documents; URL / auth header / paths configurable (fits Peppol Box, and most Belgian APs that expose a UBL REST API)
   - new adapters = one file implementing `send()` / `fetchInbound()` / `status()`.
6. **Zero dependencies**: Node.js ≥ 22 only (built-in HTTP + SQLite). Runs on Windows, Linux, Docker, any VPS.

## 4. Architecture

```
src/
  belgium.js     VAT/KBO validation, structured communication (+++xxx/xxxx/xxxxx+++), IBAN, rates, VATEX codes, legal mentions FR/NL
  calc.js        EN 16931 totals (line, allowances/charges, VAT breakdown, rounding)
  ubl.js         Peppol BIS 3.0 Invoice & CreditNote generator + parser for inbound UBL
  validate.js    Rule engine (EN 16931 BR-*, Peppol, Belgian) → errors/warnings with FR/NL messages
  db.js          SQLite schema + migrations
  service.js     Business logic: customers, drafts, issue (numbering), credit notes, inbound, payments
  peppol/        Access point adapters (folder, http) + Peppol Directory lookup
  webhooks.js    Signed event delivery with retries
  api.js         REST routes + API-key auth + OpenAPI spec
  server.js      HTTP server, static UI
public/          Single-page UI (FR/NL), printable invoice view
test/            node:test unit + end-to-end tests
```

### Data model
- `companies` (legal name, enterprise no., VAT no., address, IBAN/BIC, language, franchise flag, invoice series, AP adapter config)
- `api_keys`, `webhooks`, `webhook_deliveries`
- `customers` (type, name, enterprise/VAT no., Peppol id, address, language, payment terms)
- `products` (optional catalogue: name, unit code, price, VAT category/rate)
- `documents` (invoice | credit_note; direction out | in; status draft → issued → sent → delivered | failed; paid/approved/rejected; number, dates, totals, structured comm, JSON payload, UBL xml, sha256)
- `document_lines`, `document_events` (audit timeline)
- `sequences` (company, series, year, last number)

## 5. Document lifecycle

Outgoing: **draft** (editable, no number) → **validate** → **issue** (number assigned, UBL frozen, hash) → **send** via AP → **delivered / failed** → **paid**. Correction = credit note referencing original (BT-25).

Incoming: **received** (from AP or XML import) → validated (warnings shown) → **approved / rejected** → **paid**. Original XML kept as-is.

## 6. Delivery phases

1. Core: Belgian rules, calc, UBL out/in, validator, tests. ✅ this iteration
2. Storage, multi-company, API + keys, webhooks, AP adapters. ✅ this iteration
3. FR/NL UI: dashboard, customers, products, invoice editor, inbox, settings, print view. ✅ this iteration
4. Next (not in this iteration): e-mail invitations & password reset, 2FA, confirmed Billit/Storecove connectors (sandbox), CSV import of invoices, Peppol Invoice Response (accept/reject messages back to the supplier), PDF embedding in UBL (AdditionalDocumentReference), official Schematron validation via an external validator in CI, e-reporting adapter (2028), Mercurius/B2G specific fields, accounting connectors (Exact, Octopus, Yuki, …), Docker image.

## 7. Production checklist (for the business going live)
- Choose a certified Peppol Access Point (e.g. Peppol Box, or any other) and configure the `http` adapter; send test documents in the AP's test mode first.
- Register the company's 0208 identifier on Peppol (done by the AP).
- Validate a sample of generated UBL with an official validator (e.g. the Peppol/ecosio validator) before going live.
- Back up the SQLite database + `data/` folder (10-year retention).
- Put the server behind HTTPS (reverse proxy). Users log in with e-mail + password (per-client accounts); the admin token is for the platform operator only.
