# Facture Peppol · Peppol-facturatie

**FR** — Facturation électronique belge conforme Peppol BIS Billing 3.0 / EN 16931 (obligation B2B depuis le 1er janvier 2026). Interface en français et en néerlandais, multi-entreprises, API REST pour l'intégrer dans n'importe quel logiciel.

**NL** — Belgische e-facturatie conform Peppol BIS Billing 3.0 / EN 16931 (B2B-verplichting sinds 1 januari 2026). Interface in het Frans en Nederlands, meerdere ondernemingen, REST-API om in elke software te integreren.

The full plan, regulatory mapping and roadmap are in [PLAN.md](PLAN.md).

## Quick start

Requirements: **Node.js 22.5 or newer** (it uses the built-in SQLite). There are no npm dependencies.

```powershell
npm start
```

- Open http://127.0.0.1:3000.
- **Each client has its own account.** A business clicks **Créer un compte / Account aanmaken**, registers its company and becomes its *owner*. Owners invite colleagues or their accountant with a role: *owner*, *member* or *viewer* (read-only). Invited users get a temporary password and must change it at first login. Users only ever see their own company's data.
- **Platform operator**: an admin token is generated in `data/admin-token.txt` on first start (login page → "Accès administrateur"). With it you can onboard a client (company + owner account) and see all companies. Set `ALLOW_SIGNUP=0` to disable self-registration and only onboard clients yourself.

```powershell
```

```powershell
npm test
```

Environment variables: `PORT` (3000), `HOST` (127.0.0.1; use `0.0.0.0` behind a reverse proxy), `DATA_DIR` (`./data`), `ADMIN_TOKEN` (overrides the generated token), `CORS_ORIGIN` (to call the API from a browser on another origin).

## What it does

| Area | Features |
|---|---|
| Sales | Drafts, live totals, validation against EN 16931, Peppol and Belgian rules (with FR/NL messages). On issue: an unbroken numbering sequence per year (`F2027-000001`, `NC2027-000001`), a structured communication `+++xxx/xxxx/xxxxx+++`, a frozen UBL with a SHA-256 hash, and an immutable document. Corrections are made with credit notes. |
| Belgian VAT | Rates 21/12/6/0, categories S/Z/E/AE/K/G/O, legal mentions in the customer's language (reverse charge art. 51 §2 / construction work art. 20 RD 1, intra-EU art. 39bis, export art. 39, franchise art. 56bis, art. 44), checksums for KBO/BCE, VAT, IBAN and OGM numbers. |
| Peppol | UBL Invoice and CreditNote (BIS 3.0), endpoint scheme `0208`, a lookup in the Peppol Directory, and an "obligation" indicator per customer (mandatory / recommended / not applicable). |
| Purchases | Receive invoices by file upload, an inbox folder, polling the AP, or a push from the AP. Then parse, sanity-check (totals, VAT, IBAN, addressee), detect duplicates, approve or reject, and mark as paid. Embedded PDFs can be downloaded. The original XML is kept unchanged. |
| Integration | Multi-company setup, API keys, idempotent `external_id`, inline customer upsert, signed webhooks, CSV export, OpenAPI at `/api/v1/openapi.json`. |
| Archive | The SQLite database plus the original UBL of every sent and received document (10-year retention: back up `data/`). |

## Each client's e-invoice box (Peppol access point)

Only a **certified Peppol access point** can exchange documents on the network. This app produces and reads the UBL, and the client's own e-invoice box transports it. Each client configures its box in **Paramètres → Boîte de facturation électronique**. Picking the provider pre-fills the connection where a preset exists. See [BOX-RESEARCH.md](BOX-RESEARCH.md) for which boxes Belgian businesses use: Wolters Kluwer, Billit and Storecove hold about two-thirds of registrations, and Hermes was closed at the end of 2025.

- **Manual** (default for new clients): the app prepares the UBL, the client uploads it into their box and clicks "Marquer comme envoyée". Use it for boxes built into accounting software that have no API.

- **Folder** (default): outgoing XML goes to `data/outbox/company-<id>/`, and incoming XML is read from `data/inbox/company-<id>/`. Use it for testing, or with AP software that syncs a folder.
- **REST API**: the base URL, auth header and value (`env:AP_TOKEN` keeps the secret out of the database), the send, inbox, ack and status paths, and a test-mode query parameter.
  - Example: *Peppol Box* offers a REST API (UBL 2.1, with a test-mode flag) on the Starter plan or higher. Its endpoint documentation is only available once you have an account, so fill in the paths from that documentation. Advanced field mappings (`message_id_field`, `inbox_list_field`, `inbox_xml_field`, `inbox_xml_base64`, `send_format: "json"`, …) can be set in `ap_config` via `PUT /api/v1/company`.
- **Push**: if the AP can POST received documents, give it `POST /api/v1/inbound/push/<companyId>` with the header `X-Inbound-Secret` (shown in the settings).

Before going live, send test documents in the AP's test mode and validate a sample of the generated XML with an official Peppol validator.

### Billit (dedicated connector)

Billit is the second-largest access point in Belgium and the only big one with public API docs, so it has its own connector (`src/billit.js`). It is built from Billit's public docs and Swagger and tested against a local mock of the API. **It has not yet run against a real Billit account.**

| What | Billit endpoint |
|---|---|
| Send | `POST /v1/peppol/sendxml` with `{"XML": "<UBL>"}` |
| Delivery status | `GET /v1/orders/{id}` → `CurrentDocumentDeliveryDetails.DocumentDeliveryStatus` (Pending / Delivered / Error) |
| Receive | `GET /v1/peppol/inbox` (oldest 10) → `GET /v1/files/{PeppolFileID}` (base64 UBL) → `POST /v1/peppol/inbox/{id}/confirm` |
| Buyer responses | Peppol Invoice Responses in the inbox (received, accepted, rejected, **paid**) update the invoice and its audit trail |
| Webhook | `POST /api/v1/inbound/billit/{companyId}`, verified with `Billit-Signature: t=…,s=…` (HMAC-SHA256, 5-minute window) |

Setup per client, in *Paramètres → Boîte de facturation électronique → Billit*: environment (sandbox by default), PartyID, and either an **API key** or **OAuth** credentials. Then click **Tester la connexion**.

- **Billit allows API keys only for non-commercial integrations.** A platform that serves paying clients needs OAuth credentials, which you request from Billit. The connector refreshes OAuth tokens and saves the new ones.
- The environment setting chooses the Billit host, so a sandbox setup can never reach production by mistake.
- Secrets are never sent back to the browser, and `env:NAME` keeps them out of the database.

To check your own Billit sandbox credentials from the command line (read-only unless `BILLIT_SEND=1`):

```powershell
$env:BILLIT_API_KEY="..."; $env:BILLIT_PARTY_ID="..."; npm run billit-check
```

Still to confirm against the real sandbox: the exact header names (the docs show `apiKey`, and `partyID` / `contextPartyID`; they appear partly only in screenshots), the response of `sendxml` (the ID it returns), and the error body format.

## Website, app and admin panel

| URL | What |
|---|---|
| `/`, `/fonctionnalites`, `/tarifs`, `/peppol-2026`, `/contact` | Public website (FR/NL), `public/site/`. Prices are set in `PRICES` at the top of `public/site/site.js`. |
| `/app` | The invoicing application (clients) |
| `/app#/admin` | **Admin panel** (platform admins only): overview, client requests (contact form, forgotten passwords, support), companies (suspend, API keys, onboarding), users (create, reset password, admin rights), **admin access tokens** (`adt_…`, expiring, revocable) and audit log |

Make someone a platform admin from *Administration → Utilisateurs*, or bootstrap with the token in `data/admin-token.txt`.

## API for integrators

Authentication is `Authorization: Bearer pk_…` with a company API key, created in Settings. The admin token also works, combined with `X-Company-Id`. Error messages follow `Accept-Language` (fr/nl/en).

Create, issue and send an invoice in one call from a webshop or ERP. It is idempotent on `external_id`, and the customer is created or updated automatically:

```http
POST /api/v1/documents
Content-Type: application/json

{
  "external_id": "ORDER-1001",
  "issue": true,
  "send": true,
  "customer": {
    "external_id": "CUST-9", "name": "Klant BV", "vat_number": "BE0202239951",
    "street": "Meir 1", "postal_code": "2000", "city": "Antwerpen", "country": "BE", "language": "nl"
  },
  "buyer_reference": "PO-778",
  "lines": [
    { "description": "Consultancy", "quantity": 8, "unit_code": "HUR", "unit_price": 95, "vat_rate": 21 },
    { "description": "Renovatie", "quantity": 1, "unit_price": 1500, "vat_category": "AE", "exemption_reason": "BE_REVERSE_CHARGE_CONSTRUCTION" }
  ]
}
```

Other main endpoints:

- `GET /documents?direction=out|in&status=…`
- `GET /documents/{id}`
- `GET /documents/{id}/ubl`
- `POST /documents/{id}/validate|issue|send|credit-note|payments|approve|reject`
- `POST /inbound/import` (raw XML)
- `POST /inbound/fetch`
- `GET|POST /customers`
- `POST /customers/{id}/peppol-check`
- `GET|POST /products`
- `GET|POST /webhooks`
- `POST /auth/signup|login|logout|password`, `GET /auth/me`
- `GET|POST /company/members`, `PUT|DELETE /company/members/{userId}`
- `POST /documents/{id}/mark-sent` (manual mode)
- `GET /meta` (rates, categories, legal mentions, units, providers)
- `POST /tools/check-identifier`

**Webhooks**: the events are `invoice.issued`, `invoice.sent`, `invoice.delivery_failed`, `invoice.paid`, `credit_note.*`, `inbound.received|approved|rejected`. Each delivery carries the header `X-Peppol-Signature: t=<unix>,v1=<hex>`, where `v1` = HMAC-SHA256(secret, `"<t>.<body>"`). Failed deliveries are retried 8 times with backoff.

## Project layout

```
src/belgium.js    Belgian rules (identifiers, rates, legal mentions FR/NL/EN/DE). Update this file when the law changes.
src/calc.js       EN 16931 totals (integer cents)
src/ubl.js        Peppol BIS 3.0 UBL generator + inbound parser (SBDH tolerant)
src/validate.js   Rule engine (BR-*, PEPPOL-*, BE-*) with FR/NL/EN messages
src/xml.js        XML writer/parser (refuses DOCTYPE: no XXE)
src/service.js    Business logic, numbering, multi-company
src/auth.js       Client accounts: users, roles, sessions (scrypt), team management
src/billit.js     Billit connector (send, status, inbox, OAuth refresh, webhook signature)
src/peppol.js     Access point adapters + Peppol Directory lookup
src/webhooks.js   Signed webhooks with retries
src/api.js        REST API + auth + OpenAPI
public/           FR/NL web UI (no build step)
test/             node:test unit + end-to-end API tests
```

## Limits (see the roadmap in PLAN.md)

- The validator covers the main EN 16931, Peppol and Belgian rules. It is **not** the official Schematron, so validate samples with an official validator before going live.
- Accounts have no e-mail sending yet: password resets and invitations are done by the owner or operator, who hands over the temporary password. Two-factor login is not implemented. Always run the app behind HTTPS.
- Only EUR is supported. Document-level allowances and charges, CSV import and Peppol Invoice Response messages are planned.
- The rates and legal texts reflect Belgian law as of December 2026. Have them reviewed by your accountant.

## Cloudflare (Workers + D1)

The same code runs on Cloudflare: the API and business logic in a Worker, data in D1, the website and app as static assets.

```
npm install                    # wrangler (dev dependency)
npm run cf:build               # static assets → dist-cf/
npx wrangler d1 migrations apply e-befactura-db --remote   # schema (migrations/)
npx wrangler deploy
```

- `src/worker.mjs` → `src/worker.js`: `/api/*` goes to the API, the rest to the static files; a cron (every 5 min) retries webhooks.
- `src/db.js` has one async interface with two backends: `node:sqlite` locally, D1 on Cloudflare. D1 has no BEGIN/COMMIT, so invoice numbering uses an atomic `UPDATE … RETURNING` counter.
- Platform admin on D1: `npm run create-admin -- you@example.com "Name" --sql`, run the SQL file with `npx wrangler d1 execute e-befactura-db --remote --file …`, then delete it.
- The Vercel website proxies `/api/*`, `/app` and the app files to the Worker (see `vercel.json`), so the contact form goes straight to the admin requests queue.

## Mobile

The app works on phones like an app: bottom tab bar (Home, Sales, +, Purchases, More), lists shown as cards, and it can be added to the home screen (web app manifest + service worker; it then stays signed in). Invoices print or save as PDF from the invoice page (A4 layout), and PDFs can be attached to an invoice; they travel inside the Peppol UBL (700 KB total).
