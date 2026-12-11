# Which e-invoice boxes do Belgian businesses use? (research, December 2026)

## Main points

- Belgium has the **largest Peppol network in the world**, with about 2.1 million registered participants since the 2026 mandate.
- **Hermes**, the government's free portal, was **shut down on 31 Dec 2025**. Access to its archive ended on 31 Mar 2026, so it is no longer an option.
- The market is concentrated. Roughly 3 providers out of about 179 hold two-thirds of the Belgian Peppol registrations.
- Most small businesses did not choose an access point directly. They got one **through their accounting or invoicing software**. That is why our app supports several connection modes per client.

## Market share in Belgium (share of Peppol participant registrations)

These figures come from third-party trackers. They count registrations, not invoice volumes, and the trackers disagree a little.

| # | Provider | Share | How clients usually reach it | API for our app |
|---|---|---|---|---|
| 1 | **Wolters Kluwer** | ~28–30 % | Through accounting software and accounting firms (Adsolut, the Kluwer e-invoice portal) | No public API → **manual** mode (download the UBL, upload it in their portal) |
| 2 | **Billit** | ~17–18 % | Its own invoicing app, and as an access point for other software | **Public REST API**: `POST /v1/peppol/sendxml`, JSON `{"XML": "<UBL>"}`, response `InboxItemID`, has a sandbox. **Preset included.** |
| 3 | **Storecove** | ~15–17 % | White-label access point behind many tools (e.g. Yuki) | REST API v2 with Bearer authentication. Its docs require an account, so the client configures it with their credentials. |
| 4–7 | **Horus, Unifiedpost/Banqup (Crossinx), Dokapi, Octopus** | ~3–6 % each | Accounting and invoicing software | Mostly through their own software → **manual** mode (or HTTP mode if the client has API access) |
| – | **Teamleader, Exact Online (via Tradeinterop), Yuki (via Storecove)** | – | A Peppol box built into the business software | **Manual** mode |
| – | **Peppol Box, e-invoice.be, EDICOM, Esker, B2Brouter…** | small | Dedicated access points | REST APIs. Peppol Box and e-invoice.be docs need an account; configure them in HTTP mode. |

## What this means for the app (now built)

Every client company configures **its own** e-invoice box in *Paramètres → Boîte de facturation électronique*:

1. **Choose your provider** from the list above. If a preset exists, the connection is pre-filled. Billit's is pre-filled from its public docs. Fields marked "?" must be confirmed with the client's provider account (for Billit: the auth header and the PartyID header, which appear only as screenshots in their docs).
2. **Pick a connection mode:**
   - **Manual**: the default for new clients and for boxes without an API. The app generates the compliant UBL. The client downloads it, uploads it into their box, then clicks "Marquer comme envoyée". Received invoices are downloaded from the box and imported here.
   - **REST API**: fully automatic sending and receiving, with the client's own credentials. Secrets can live in environment variables (`env:NAME`).
   - **Push**: the box POSTs received invoices to `/api/v1/inbound/push/<companyId>` with that client's secret.

## Next steps (recommended)

- **Billit: dedicated connector built** (`src/billit.js`). Next, run `npm run billit-check` with a Billit sandbox account to confirm the header names and the `sendxml` response, and request OAuth credentials from Billit for commercial use (API keys are for non-commercial integrations only).
- **Apply for API access with Storecove**, which sits behind many Belgian tools, and add a preset.
- For Wolters Kluwer and the software-bundled boxes, keep **manual** mode. Alternatively, ask each vendor whether they accept UBL import by e-mail or SFTP.
- For the long term, consider becoming a Peppol service provider yourself through a white-label access point (Storecove, Billit or e-invoice.be offer access-point-as-a-service). Your clients would then not need a separate box at all.

## Sources

- [Peppol access points in Belgium: 179 providers ranked (peppolstatus.com)](https://peppolstatus.com/countries/be/)
- [Peppol providers in BE (peppol-id.eu)](https://www.peppol-id.eu/en/stats/providers/country/be)
- [Belgium's Peppol network passes 2.1 million registrations (eu-einvoicing.com)](https://www.eu-einvoicing.com/news/belgium-peppol-registrations-pass-2-million-2026)
- [Peppol statistics 2026 (e-invoice.be)](https://e-invoice.be/blog/peppol-statistics)
- [Belgium retires the Hermes platform (Banqup)](https://www.banqup.com/fr-be/resources/blog/belgium-retires-the-hermes-platform-why-your-e-invoicing-strategy-must-change-before-2026)
- [Alternative à Hermes (B2Brouter)](https://www.b2brouter.net/be/alternative-a-hermes/)
- [Neuf sociétés sur dix connectées (VRT, Aug 2026)](https://www.vrt.be/vrtnws/fr/2026/08/03/neuf-societes-sur-dix-sont-maintenant-connectees-au-portail-de-f/)
- [Billit API — Send UBL to Peppol](https://docs.billit.be/docs/send-ubl-to-peppol-1), [Billit sandbox vs production](https://docs.billit.be/docs/sandbox-vs-production-1)
- [Storecove API docs](https://www.storecove.com/docs) (login required), [Storecove on efacture.belgium.be](https://efacture.belgium.be/en/partner/storecove)
- [Octopus on efacture.belgium.be](https://efacture.belgium.be/en/partner/octopus-accountancy-software)
- [BOSA Peppol providers (openbankingtracker)](https://www.openbankingtracker.com/peppol-providers/authorities/bosa)
- [e-invoice.be API docs](https://api.e-invoice.be/docs/introduction/)
- [Peppol Box API integration](https://www.peppol-box.be/en/peppol-api-integration/)
