// e-befactura website: shared header/footer, FR/NL texts, pricing toggle, contact form.
// Texts marked data-t (plain text) or data-th (trusted markup from this file only).
(() => {
  'use strict';

  // ---- Prices: edit here (EUR excl. VAT). Yearly = monthly price when paid yearly. ----
  const PRICES = { starter: { m: 9, y: 7 }, pro: { m: 24, y: 19 } };

  const T = {
    fr: {
      nav_home: 'Accueil', nav_features: 'Fonctionnalités', nav_pricing: 'Tarifs', nav_law: 'Obligation 2026', nav_contact: 'Contact',
      login: 'Se connecter', start: 'Commencer', menu: 'Menu',
      foot_tag: 'La facturation électronique Peppol, simple et conforme, pour les entreprises belges.',
      foot_product: 'Produit', foot_company: 'Ressources', foot_legal: 'Légal', api_docs: 'API pour développeurs', privacy: 'Confidentialité', terms: 'Conditions', made: 'Fait en Belgique · FR / NL',

      hero_eyebrow: 'Facturation électronique obligatoire en Belgique',
      hero_title: 'La facturation électronique, en toute simplicité.',
      hero_lead: 'Créez, envoyez et suivez vos factures depuis un seul espace.',
      hero_sub: 'Factures Peppol conformes aux règles belges, en français ou en néerlandais.',
      hero_cta1: 'Commencer', hero_cta2: 'Voir la démo', nav_how: 'Comment ça marche',
      trio_title: 'Gérez vos factures en trois étapes',
      who_eyebrow: 'Pour qui ?', who_title: 'Pensé pour les commerçants, indépendants et PME', who_lead: 'Boulangerie, salon, atelier ou bureau : vous facturez entre deux clients, depuis une tablette, un téléphone ou un ordinateur.',
      who_1: 'Une facture conforme en quelques minutes, sans connaître Peppol', who_2: 'Vos factures fournisseurs arrivent toutes au même endroit', who_3: 'Votre comptable y accède directement',
      who_alt: 'Les ventes du mois dans e-befactura, à côté des tickets de caisse',
      dash_eyebrow: 'Tableau de bord', dash_title: 'Tout votre suivi sur un seul écran', dash_lead: 'Chiffre d’affaires, factures à encaisser, retards et factures reçues : vous voyez en un coup d’œil ce qui demande votre attention.',
      dash_1: 'Statut Peppol de chaque facture : émise, envoyée, livrée', dash_2: 'Paiements suivis et relances au bon moment', dash_3: 'Export CSV pour votre comptable', dash_alt: 'Le tableau de bord e-befactura sur un ordinateur portable',
      tab_title: 'Sur ordinateur, tablette ou téléphone', tab_lead: 'e-befactura fonctionne dans le navigateur, sans installation. Facturez depuis le comptoir, l’atelier ou la maison.', tab_alt: 'Une commerçante prépare une facture sur sa tablette', alt_office: 'Un entrepreneur vérifie ses chiffres au bureau', alt_shop: 'Des employés encodent les ventes à la caisse d’un magasin', alt_home: 'Une indépendante suit ses finances depuis chez elle', alt_cafe: 'Deux gérants de café vérifient leurs tickets et leurs factures',
      c_call_t: 'Appelez-nous ou écrivez sur WhatsApp', c_call_d: 'Du lundi au vendredi, en français, en néerlandais ou en anglais.', wa_btn: 'Discuter sur WhatsApp', wa_label: 'Contactez-nous sur WhatsApp', c_wa_ok: 'WhatsApp s’ouvre avec votre message : appuyez sur Envoyer pour nous le transmettre.', wa_msg: 'Bonjour, j’ai une question sur e-befactura.',
      t1t: 'Créer une facture', t1d: 'Client, produits, TVA belge : tout se calcule et se vérifie avant l’envoi.',
      t2t: 'Envoyer à vos clients', t2d: 'Via le réseau Peppol, directement dans la boîte e-facture de votre client.',
      t3t: 'Suivre vos factures', t3d: 'Livraison, réponse du client et paiement : vous savez où en est chaque facture.',
      mock_doc: 'Facture', preview_note: 'L’espace client ouvre bientôt. Laissez-nous vos coordonnées pour un accès prioritaire ou une démo.', preview_form: 'Le formulaire en ligne arrive bientôt. En attendant, contactez-nous via votre interlocuteur e-befactura.',
      tick1: 'Peppol BIS 3.0 · EN 16931', tick2: 'Factures en FR, NL, EN, DE', tick3: 'Sans installation',
      mock_title: 'Facture F2026-000124', mock_sent: 'Livrée via Peppol', mock_l1: 'Développement site web — 12 h', mock_l2: 'Hébergement annuel', mock_vat: 'TVA 21 %', mock_total: 'Total à payer',
      mock_f1a: 'Contrôle conformité', mock_f1b: '0 erreur · 26 règles vérifiées', mock_f2a: 'Reçue de Fournisseur SA',

      why_eyebrow: 'Pourquoi maintenant', why_title: 'Le PDF par e-mail ne suffit plus.',
      why_lead: 'Depuis le 1er janvier 2026, les entreprises belges assujetties à la TVA doivent échanger des factures électroniques structurées entre elles. La période de tolérance s’est terminée le 31 mars 2026.',
      why_s1: '1 500 €', why_s1t: 'Amende dès la 1re infraction constatée', why_s2: '3 000 €', why_s2t: 'À la 2e infraction', why_s3: '5 000 €', why_s3t: 'À partir de la 3e infraction',
      why_more: 'Comprendre l’obligation →',

      feat_eyebrow: 'Tout ce qu’il faut', feat_title: 'Une facturation complète, pensée pour la Belgique.',
      f1t: 'Validation avant envoi', f1d: 'Chaque facture est contrôlée selon EN 16931, Peppol et les règles belges : TVA, n° BCE, IBAN, mentions légales.',
      f2t: 'Bilingue FR / NL', f2d: 'L’application et vos factures en français ou en néerlandais, selon la langue de votre client. Allemand et anglais aussi.',
      f3t: 'Votre boîte e-facture', f3d: 'Connectez la boîte que vous utilisez déjà (Billit, Storecove…) ou travaillez en mode manuel avec n’importe quel fournisseur.',
      f4t: 'Communication structurée', f4d: 'Numérotation chronologique, communication +++000/0000/00000+++ et rapprochement des paiements.',
      f5t: 'Factures reçues', f5d: 'Vos factures d’achat arrivent automatiquement, sont vérifiées puis approuvées ou refusées.',
      f6t: 'API et webhooks', f6d: 'Branchez votre ERP, webshop ou caisse : API REST, webhooks signés et clés API par entreprise.',

      how_eyebrow: 'Comment ça marche', how_title: 'En ligne en quatre étapes.',
      s1t: 'Créez votre compte', s1d: 'Votre entreprise, votre n° BCE, votre langue. Deux minutes.',
      s2t: 'Choisissez votre boîte', s2d: 'Indiquez la boîte e-facture que vous utilisez ; nous préremplissons la connexion.',
      s3t: 'Facturez', s3d: 'Clients, produits, taux de TVA belges : la facture se calcule et se vérifie toute seule.',
      s4t: 'Envoyez et suivez', s4d: 'Envoi Peppol, statut de livraison, réponse de l’acheteur, paiement.',

      boxes_eyebrow: 'Compatible', boxes_title: 'Fonctionne avec la boîte de votre choix.',
      boxes_lead: 'Chaque client choisit son propre point d’accès Peppol. Connexion directe par API quand elle existe, sinon téléchargement UBL en un clic.',
      box_other: '+ tout point d’accès Peppol certifié',

      team_eyebrow: 'Pour les équipes et les comptables', team_title: 'Un compte par entreprise, des rôles pour chacun.',
      team_lead: 'Invitez vos collègues ou votre comptable comme propriétaire, collaborateur ou lecteur. Les cabinets gèrent plusieurs entreprises depuis un seul accès.',
      team_b1: 'Rôles propriétaire, collaborateur, lecteur', team_b2: 'Piste d’audit de chaque document', team_b3: 'Documents émis non modifiables, conservés 10 ans', team_b4: 'Export CSV pour votre comptabilité',

      faq_title: 'Questions fréquentes',
      q1: 'Suis-je concerné par l’obligation ?', a1: 'Si votre entreprise est établie en Belgique, assujettie à la TVA, et facture d’autres entreprises belges assujetties, oui. Les factures aux particuliers ne sont pas concernées.',
      q2: 'Dois-je déjà avoir une boîte e-facture ?', a2: 'Non. Si vous en avez une, vous la connectez. Sinon, nous vous aidons à en choisir une ; en attendant, le mode manuel vous permet de produire des factures conformes.',
      q3: 'Mes factures sont-elles valables légalement ?', a3: 'Les factures sont produites au format Peppol BIS Billing 3.0 (UBL), conforme à la norme européenne EN 16931, avec les mentions belges requises (autoliquidation, exemptions, franchise…).',
      q4: 'Puis-je l’intégrer à mon logiciel ?', a4: 'Oui : API REST documentée (OpenAPI), clés API par entreprise, webhooks signés et import d’identifiants externes pour éviter les doublons.',
      q5: 'Où sont stockées mes données ?', a5: 'Vos données sont séparées par entreprise ; seuls les utilisateurs que vous invitez y ont accès. Chaque action importante est consignée.',

      cta_title: 'Prêt pour la facturation électronique ?', cta_lead: 'Créez votre compte et préparez votre première facture Peppol aujourd’hui.', cta_btn: 'Commencer maintenant', cta_btn2: 'Parler à un conseiller',

      // features page
      fp_title: 'Fonctionnalités', fp_lead: 'De la première facture au rapprochement du paiement : tout ce dont une entreprise belge a besoin pour facturer via Peppol.',
      fp_sales: 'Ventes', fp_sales1: 'Factures et notes de crédit Peppol BIS 3.0', fp_sales2: 'Taux de TVA belges 21 %, 12 %, 6 %, 0 % et catégories d’exemption', fp_sales3: 'Mentions légales automatiques en FR, NL, EN, DE', fp_sales4: 'Numérotation chronologique sans trou', fp_sales5: 'Communication structurée et suivi des paiements', fp_sales6: 'Pièces jointes (bon de commande, PDF)',
      fp_purch: 'Achats', fp_purch1: 'Réception automatique depuis votre boîte', fp_purch2: 'Contrôle des totaux, de la TVA et du destinataire', fp_purch3: 'Approbation ou refus en un clic', fp_purch4: 'Réponses Peppol de vos clients : reçue, acceptée, payée',
      fp_conn: 'Connexion', fp_conn1: 'Connecteur dédié Billit', fp_conn2: 'Connecteur REST configurable pour les autres points d’accès', fp_conn3: 'Mode manuel : UBL prêt à charger', fp_conn4: 'Vérification de l’identifiant Peppol de vos clients',
      fp_int: 'Intégration', fp_int1: 'API REST + documentation OpenAPI', fp_int2: 'Webhooks signés (HMAC)', fp_int3: 'Clés API par entreprise', fp_int4: 'Export CSV',
      fp_sec: 'Sécurité et contrôle', fp_sec1: 'Comptes séparés par entreprise', fp_sec2: 'Rôles et invitations', fp_sec3: 'Documents émis immuables, empreinte SHA-256', fp_sec4: 'Journal d’audit',

      // pricing
      pp_title: 'Des tarifs simples', pp_lead: 'Sans engagement. Prix hors TVA.', pp_month: 'Mensuel', pp_year: 'Annuel (−20 %)', pp_per: '/ mois', pp_popular: 'Le plus choisi',
      plan_s: 'Starter', plan_s_d: 'Indépendants et petites entreprises.', plan_s1: 'Jusqu’à 30 factures / mois', plan_s2: 'Factures reçues illimitées', plan_s3: '1 utilisateur', plan_s4: 'Mode manuel ou connecteur',
      plan_p: 'Pro', plan_p_d: 'PME qui facturent tous les jours.', plan_p1: 'Factures illimitées', plan_p2: 'Jusqu’à 5 utilisateurs et rôles', plan_p3: 'API, webhooks, clés API', plan_p4: 'Support prioritaire',
      plan_c: 'Cabinet', plan_c_d: 'Comptables et fiduciaires multi-clients.', plan_c_price: 'Sur devis', plan_c1: 'Toutes vos entreprises clientes', plan_c2: 'Accès centralisé et rôles', plan_c3: 'Onboarding de vos clients', plan_c4: 'Interlocuteur dédié',
      plan_choose: 'Choisir', plan_contact: 'Nous contacter',
      pp_note: 'L’abonnement à votre point d’accès Peppol (boîte e-facture) est facturé séparément par votre fournisseur.',

      // law page
      lp_title: 'L’obligation de facturation électronique en Belgique', lp_lead: 'Ce qui a changé en 2026, qui est concerné et ce qui arrive ensuite.',
      lp_tl_title: 'Calendrier', tl1w: '1er janvier 2026', tl1d: 'Factures électroniques structurées obligatoires entre entreprises belges assujetties à la TVA.', tl2w: '31 mars 2026', tl2d: 'Fin de la période de tolérance : les sanctions s’appliquent.', tl3w: '2028', tl3d: 'E-reporting envisagé : transmission des données de facturation à l’administration.', tl4w: '2030', tl4d: 'ViDA : déclaration numérique harmonisée au niveau européen pour les opérations intracommunautaires.',
      lp_who: 'Qui est concerné ?', lp_who1: 'Les entreprises établies en Belgique et assujetties à la TVA', lp_who2: 'Pour les factures adressées à d’autres entreprises belges assujetties', lp_who3: 'Factures et notes de crédit',
      lp_not: 'Pas concerné', lp_not1: 'Les factures aux particuliers (B2C)', lp_not2: 'Certaines entreprises exemptées (vérifiez votre situation avec votre comptable)', lp_not3: 'Un PDF, même envoyé par e-mail, n’est pas une facture électronique structurée',
      lp_fmt: 'Le bon format', lp_fmt_d: 'La norme retenue est Peppol BIS Billing 3.0 (UBL 2.1), conforme à la norme européenne EN 16931. Les factures circulent entre points d’accès Peppol certifiés, identifiés par votre numéro d’entreprise (schéma 0208).',
      lp_fines: 'Sanctions', lp_fines_d: 'Amendes administratives progressives en cas de non-respect : 1 500 €, puis 3 000 €, puis 5 000 € par infraction répétée.',
      lp_disclaimer: 'Information générale, non juridique. Vérifiez votre situation avec votre comptable ou le SPF Finances.',

      // contact
      cp_title: 'Parlons de votre facturation', cp_lead: 'Une question, une démo, l’accompagnement d’un cabinet ? Écrivez-nous, nous répondons en français ou en néerlandais.',
      c_name: 'Nom', c_company: 'Entreprise', c_email: 'E-mail', c_phone: 'Téléphone (facultatif)', c_topic: 'Sujet', c_msg: 'Message', c_send: 'Envoyer',
      c_t_demo: 'Demande de démo', c_t_pricing: 'Tarifs', c_t_ap: 'Connexion à ma boîte e-facture', c_t_firm: 'Cabinet comptable', c_t_other: 'Autre',
      c_ok: 'Merci ! Votre message a bien été envoyé. Nous revenons vers vous rapidement.', c_side_t: 'Déjà client ?', c_side_d: 'Connectez-vous et utilisez l’onglet Support dans les paramètres pour suivre vos demandes.',
      nf_title: 'Page introuvable', nf_lead: 'Cette page n’existe pas ou a été déplacée.', nf_back: 'Retour à l’accueil',
    },
    nl: {
      nav_home: 'Home', nav_features: 'Functies', nav_pricing: 'Prijzen', nav_law: 'Verplichting 2026', nav_contact: 'Contact',
      login: 'Aanmelden', start: 'Starten', menu: 'Menu',
      foot_tag: 'Eenvoudige en conforme Peppol e-facturatie voor Belgische ondernemingen.',
      foot_product: 'Product', foot_company: 'Hulpmiddelen', foot_legal: 'Juridisch', api_docs: 'API voor ontwikkelaars', privacy: 'Privacy', terms: 'Voorwaarden', made: 'Gemaakt in België · FR / NL',

      hero_eyebrow: 'Verplichte e-facturatie in België',
      hero_title: 'E-facturatie, eenvoudig gemaakt.',
      hero_lead: 'Maak, verzend en volg uw facturen vanuit één plek.',
      hero_sub: 'Peppol-facturen volgens de Belgische regels, in het Nederlands of het Frans.',
      hero_cta1: 'Starten', hero_cta2: 'Bekijk de demo', nav_how: 'Hoe het werkt',
      trio_title: 'Beheer uw facturen in drie stappen',
      who_eyebrow: 'Voor wie?', who_title: 'Gemaakt voor handelaars, zelfstandigen en kmo’s', who_lead: 'Bakkerij, salon, atelier of kantoor: u factureert tussen twee klanten door, vanaf een tablet, gsm of computer.',
      who_1: 'Een conforme factuur in enkele minuten, zonder Peppol te kennen', who_2: 'Al uw aankoopfacturen komen op één plek binnen', who_3: 'Uw boekhouder heeft er rechtstreeks toegang toe',
      who_alt: 'De verkopen van de maand in e-befactura, naast de kassabonnetjes',
      dash_eyebrow: 'Dashboard', dash_title: 'Al uw opvolging op één scherm', dash_lead: 'Omzet, te innen facturen, achterstallen en ontvangen facturen: u ziet in één oogopslag wat uw aandacht vraagt.',
      dash_1: 'Peppol-status van elke factuur: uitgegeven, verzonden, geleverd', dash_2: 'Betalingen opgevolgd en herinneringen op het juiste moment', dash_3: 'CSV-export voor uw boekhouder', dash_alt: 'Het e-befactura-dashboard op een laptop',
      tab_title: 'Op computer, tablet of gsm', tab_lead: 'e-befactura werkt in de browser, zonder installatie. Factureer vanaf de toonbank, het atelier of thuis.', tab_alt: 'Een handelaarster maakt een factuur op haar tablet', alt_office: 'Een ondernemer controleert zijn cijfers op kantoor', alt_shop: 'Medewerkers registreren verkopen aan de kassa van een winkel', alt_home: 'Een zelfstandige volgt haar financiën van thuis uit', alt_cafe: 'Twee cafébazen controleren hun kassabonnetjes en facturen',
      c_call_t: 'Bel ons of stuur een WhatsApp', c_call_d: 'Van maandag tot vrijdag, in het Nederlands, Frans of Engels.', wa_btn: 'Chatten via WhatsApp', wa_label: 'Contacteer ons via WhatsApp', c_wa_ok: 'WhatsApp opent met uw bericht: druk op Verzenden om het ons te bezorgen.', wa_msg: 'Hallo, ik heb een vraag over e-befactura.',
      t1t: 'Factuur maken', t1d: 'Klant, producten, Belgische btw: alles wordt berekend en gecontroleerd vóór verzending.',
      t2t: 'Naar uw klanten verzenden', t2d: 'Via het Peppol-netwerk, rechtstreeks in de e-factuurbox van uw klant.',
      t3t: 'Uw facturen opvolgen', t3d: 'Levering, antwoord van de klant en betaling: u weet hoe elke factuur ervoor staat.',
      mock_doc: 'Factuur', preview_note: 'De klantenomgeving opent binnenkort. Laat uw gegevens achter voor voorrangstoegang of een demo.', preview_form: 'Het online formulier komt binnenkort. Neem ondertussen contact op via uw e-befactura-contactpersoon.',
      tick1: 'Peppol BIS 3.0 · EN 16931', tick2: 'Facturen in NL, FR, EN, DE', tick3: 'Geen installatie',
      mock_title: 'Factuur F2026-000124', mock_sent: 'Geleverd via Peppol', mock_l1: 'Websiteontwikkeling — 12 u', mock_l2: 'Jaarlijkse hosting', mock_vat: 'Btw 21 %', mock_total: 'Te betalen',
      mock_f1a: 'Conformiteitscontrole', mock_f1b: '0 fouten · 26 regels gecontroleerd', mock_f2a: 'Ontvangen van Leverancier NV',

      why_eyebrow: 'Waarom nu', why_title: 'Een pdf per e-mail volstaat niet meer.',
      why_lead: 'Sinds 1 januari 2026 moeten btw-plichtige Belgische ondernemingen onderling gestructureerde elektronische facturen uitwisselen. De tolerantieperiode liep af op 31 maart 2026.',
      why_s1: '€ 1.500', why_s1t: 'Boete vanaf de 1e vastgestelde inbreuk', why_s2: '€ 3.000', why_s2t: 'Bij de 2e inbreuk', why_s3: '€ 5.000', why_s3t: 'Vanaf de 3e inbreuk',
      why_more: 'De verplichting begrijpen →',

      feat_eyebrow: 'Alles wat u nodig hebt', feat_title: 'Volledige facturatie, ontworpen voor België.',
      f1t: 'Validatie vóór verzending', f1d: 'Elke factuur wordt gecontroleerd volgens EN 16931, Peppol en de Belgische regels: btw, KBO-nummer, IBAN, wettelijke vermeldingen.',
      f2t: 'Tweetalig NL / FR', f2d: 'De toepassing en uw facturen in het Nederlands of het Frans, volgens de taal van uw klant. Ook Duits en Engels.',
      f3t: 'Uw e-factuurbox', f3d: 'Koppel de box die u al gebruikt (Billit, Storecove…) of werk manueel met eender welke leverancier.',
      f4t: 'Gestructureerde mededeling', f4d: 'Chronologische nummering, mededeling +++000/0000/00000+++ en opvolging van betalingen.',
      f5t: 'Ontvangen facturen', f5d: 'Uw aankoopfacturen komen automatisch binnen, worden gecontroleerd en goedgekeurd of geweigerd.',
      f6t: 'API en webhooks', f6d: 'Koppel uw ERP, webshop of kassa: REST-API, ondertekende webhooks en API-sleutels per onderneming.',

      how_eyebrow: 'Hoe het werkt', how_title: 'Online in vier stappen.',
      s1t: 'Maak uw account', s1d: 'Uw onderneming, uw KBO-nummer, uw taal. Twee minuten.',
      s2t: 'Kies uw box', s2d: 'Geef aan welke e-factuurbox u gebruikt; wij vullen de koppeling vooraf in.',
      s3t: 'Factureer', s3d: 'Klanten, producten, Belgische btw-tarieven: de factuur berekent en controleert zichzelf.',
      s4t: 'Verzend en volg op', s4d: 'Peppol-verzending, leveringsstatus, antwoord van de koper, betaling.',

      boxes_eyebrow: 'Compatibel', boxes_title: 'Werkt met de box van uw keuze.',
      boxes_lead: 'Elke klant kiest zijn eigen Peppol-toegangspunt. Rechtstreekse API-koppeling als die bestaat, anders UBL-download met één klik.',
      box_other: '+ elk gecertificeerd Peppol-toegangspunt',

      team_eyebrow: 'Voor teams en boekhouders', team_title: 'Eén account per onderneming, rollen voor iedereen.',
      team_lead: 'Nodig collega’s of uw boekhouder uit als eigenaar, medewerker of lezer. Kantoren beheren meerdere ondernemingen met één toegang.',
      team_b1: 'Rollen eigenaar, medewerker, lezer', team_b2: 'Audittrail van elk document', team_b3: 'Uitgegeven documenten onwijzigbaar, 10 jaar bewaard', team_b4: 'CSV-export voor uw boekhouding',

      faq_title: 'Veelgestelde vragen',
      q1: 'Ben ik betrokken bij de verplichting?', a1: 'Als uw onderneming in België gevestigd en btw-plichtig is en andere btw-plichtige Belgische ondernemingen factureert: ja. Facturen aan particulieren vallen er niet onder.',
      q2: 'Moet ik al een e-factuurbox hebben?', a2: 'Nee. Hebt u er een, dan koppelt u die. Anders helpen we u kiezen; ondertussen maakt u in manuele modus al conforme facturen.',
      q3: 'Zijn mijn facturen wettelijk geldig?', a3: 'De facturen worden opgemaakt in Peppol BIS Billing 3.0 (UBL), conform de Europese norm EN 16931, met de vereiste Belgische vermeldingen (verlegging, vrijstellingen, vrijstellingsregeling…).',
      q4: 'Kan ik het koppelen aan mijn software?', a4: 'Ja: gedocumenteerde REST-API (OpenAPI), API-sleutels per onderneming, ondertekende webhooks en externe referenties om dubbels te vermijden.',
      q5: 'Waar worden mijn gegevens bewaard?', a5: 'Uw gegevens zijn per onderneming gescheiden; enkel de gebruikers die u uitnodigt hebben toegang. Elke belangrijke actie wordt gelogd.',

      cta_title: 'Klaar voor e-facturatie?', cta_lead: 'Maak uw account en bereid vandaag nog uw eerste Peppol-factuur voor.', cta_btn: 'Nu starten', cta_btn2: 'Praat met een adviseur',

      fp_title: 'Functies', fp_lead: 'Van de eerste factuur tot de betaling: alles wat een Belgische onderneming nodig heeft om via Peppol te factureren.',
      fp_sales: 'Verkoop', fp_sales1: 'Facturen en creditnota’s Peppol BIS 3.0', fp_sales2: 'Belgische btw-tarieven 21 %, 12 %, 6 %, 0 % en vrijstellingscategorieën', fp_sales3: 'Automatische wettelijke vermeldingen in NL, FR, EN, DE', fp_sales4: 'Chronologische nummering zonder gaten', fp_sales5: 'Gestructureerde mededeling en opvolging van betalingen', fp_sales6: 'Bijlagen (bestelbon, pdf)',
      fp_purch: 'Aankoop', fp_purch1: 'Automatische ontvangst uit uw box', fp_purch2: 'Controle van totalen, btw en bestemmeling', fp_purch3: 'Goedkeuren of weigeren met één klik', fp_purch4: 'Peppol-antwoorden van uw klanten: ontvangen, aanvaard, betaald',
      fp_conn: 'Koppeling', fp_conn1: 'Eigen Billit-connector', fp_conn2: 'Instelbare REST-connector voor andere toegangspunten', fp_conn3: 'Manuele modus: UBL klaar om op te laden', fp_conn4: 'Controle van de Peppol-ID van uw klanten',
      fp_int: 'Integratie', fp_int1: 'REST-API + OpenAPI-documentatie', fp_int2: 'Ondertekende webhooks (HMAC)', fp_int3: 'API-sleutels per onderneming', fp_int4: 'CSV-export',
      fp_sec: 'Beveiliging en controle', fp_sec1: 'Gescheiden accounts per onderneming', fp_sec2: 'Rollen en uitnodigingen', fp_sec3: 'Onwijzigbare uitgegeven documenten, SHA-256-vingerafdruk', fp_sec4: 'Auditlogboek',

      pp_title: 'Eenvoudige prijzen', pp_lead: 'Zonder verbintenis. Prijzen exclusief btw.', pp_month: 'Maandelijks', pp_year: 'Jaarlijks (−20 %)', pp_per: '/ maand', pp_popular: 'Meest gekozen',
      plan_s: 'Starter', plan_s_d: 'Zelfstandigen en kleine ondernemingen.', plan_s1: 'Tot 30 facturen / maand', plan_s2: 'Onbeperkt ontvangen facturen', plan_s3: '1 gebruiker', plan_s4: 'Manuele modus of connector',
      plan_p: 'Pro', plan_p_d: 'Kmo’s die dagelijks factureren.', plan_p1: 'Onbeperkt facturen', plan_p2: 'Tot 5 gebruikers en rollen', plan_p3: 'API, webhooks, API-sleutels', plan_p4: 'Voorrangssupport',
      plan_c: 'Kantoor', plan_c_d: 'Boekhouders en fiduciaires met meerdere klanten.', plan_c_price: 'Op aanvraag', plan_c1: 'Al uw klantondernemingen', plan_c2: 'Centrale toegang en rollen', plan_c3: 'Onboarding van uw klanten', plan_c4: 'Vaste contactpersoon',
      plan_choose: 'Kiezen', plan_contact: 'Contacteer ons',
      pp_note: 'Het abonnement op uw Peppol-toegangspunt (e-factuurbox) wordt apart door uw leverancier gefactureerd.',

      lp_title: 'De e-facturatieverplichting in België', lp_lead: 'Wat er in 2026 veranderde, wie betrokken is en wat er nog komt.',
      lp_tl_title: 'Tijdlijn', tl1w: '1 januari 2026', tl1d: 'Gestructureerde elektronische facturen verplicht tussen btw-plichtige Belgische ondernemingen.', tl2w: '31 maart 2026', tl2d: 'Einde van de tolerantieperiode: sancties zijn van toepassing.', tl3w: '2028', tl3d: 'E-reporting gepland: doorsturen van factuurgegevens naar de administratie.', tl4w: '2030', tl4d: 'ViDA: Europees geharmoniseerde digitale rapportering voor intracommunautaire handelingen.',
      lp_who: 'Wie is betrokken?', lp_who1: 'Ondernemingen gevestigd in België en btw-plichtig', lp_who2: 'Voor facturen aan andere btw-plichtige Belgische ondernemingen', lp_who3: 'Facturen en creditnota’s',
      lp_not: 'Niet betrokken', lp_not1: 'Facturen aan particulieren (B2C)', lp_not2: 'Bepaalde vrijgestelde ondernemingen (controleer uw situatie met uw boekhouder)', lp_not3: 'Een pdf, ook per e-mail, is geen gestructureerde elektronische factuur',
      lp_fmt: 'Het juiste formaat', lp_fmt_d: 'De gekozen standaard is Peppol BIS Billing 3.0 (UBL 2.1), conform de Europese norm EN 16931. Facturen gaan tussen gecertificeerde Peppol-toegangspunten, geïdentificeerd met uw ondernemingsnummer (schema 0208).',
      lp_fines: 'Sancties', lp_fines_d: 'Progressieve administratieve boetes bij niet-naleving: € 1.500, daarna € 3.000, daarna € 5.000 per herhaalde inbreuk.',
      lp_disclaimer: 'Algemene informatie, geen juridisch advies. Controleer uw situatie met uw boekhouder of de FOD Financiën.',

      cp_title: 'Laten we het over uw facturatie hebben', cp_lead: 'Een vraag, een demo, begeleiding voor een kantoor? Schrijf ons, we antwoorden in het Nederlands of het Frans.',
      c_name: 'Naam', c_company: 'Onderneming', c_email: 'E-mail', c_phone: 'Telefoon (optioneel)', c_topic: 'Onderwerp', c_msg: 'Bericht', c_send: 'Verzenden',
      c_t_demo: 'Demo aanvragen', c_t_pricing: 'Prijzen', c_t_ap: 'Koppeling met mijn e-factuurbox', c_t_firm: 'Boekhoudkantoor', c_t_other: 'Andere',
      c_ok: 'Bedankt! Uw bericht is verzonden. We nemen snel contact met u op.', c_side_t: 'Al klant?', c_side_d: 'Meld u aan en gebruik het tabblad Support in de instellingen om uw aanvragen op te volgen.',
      nf_title: 'Pagina niet gevonden', nf_lead: 'Deze pagina bestaat niet of werd verplaatst.', nf_back: 'Terug naar home',
    },
  };

  let lang = localStorage.getItem('lang') || ((navigator.language || 'fr').toLowerCase().startsWith('nl') ? 'nl' : 'fr');
  if (!T[lang]) lang = 'fr';
  const t = (k) => T[lang][k] ?? T.fr[k] ?? k;
  const page = document.body.dataset.page || 'home';

  const LOGO = '<svg class="logo-mark" viewBox="0 0 48 48" aria-hidden="true"><defs><linearGradient id="lg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2f6bff"/><stop offset="1" stop-color="#0d2fa8"/></linearGradient></defs><path d="M10 3h22l13 13v21a8 8 0 0 1-8 8H10a8 8 0 0 1-8-8V11a8 8 0 0 1 8-8z" fill="url(#lg)"/><path d="M32 3v8a5 5 0 0 0 5 5h8z" fill="#3fe3f7"/><rect x="10" y="14" width="15" height="3.6" rx="1.8" fill="#fff"/><rect x="10" y="21" width="12" height="3.6" rx="1.8" fill="#fff"/><path d="M15 32l6 6 12-13" fill="none" stroke="#3fe3f7" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/></svg><span>e-befactura</span>';
  const NAV = [['home', '/', 'nav_home'], ['features', '/fonctionnalites', 'nav_features'], ['how', '/#etapes', 'nav_how'], ['pricing', '/tarifs', 'nav_pricing'], ['law', '/peppol-2026', 'nav_law'], ['contact', '/contact', 'nav_contact']];

  function layout() {
    const head = document.createElement('header');
    head.className = 'site-head';
    head.innerHTML = `<div class="wrap"><a class="logo" href="/">${LOGO}</a>
      <nav class="site-nav" id="siteNav">${NAV.map(([k, h, l]) => `<a href="${h}" class="${k === page ? 'on' : ''}" data-t="${l}"></a>`).join('')}</nav>
      <div class="head-actions"><div class="lang-switch"><button data-l="fr">FR</button><button data-l="nl">NL</button></div>
        <a class="btn btn-ghost btn-sm" href="/app" data-t="login"></a><a class="btn btn-primary btn-sm" href="/app#/signup" data-t="start"></a>
        <button class="menu-btn" id="menuBtn" aria-label="Menu">☰</button></div></div>`;
    document.body.prepend(head);
    const foot = document.createElement('footer');
    foot.className = 'site-foot';
    foot.innerHTML = `<div class="wrap"><div class="cols">
      <div><a class="logo" href="/">${LOGO}</a><p data-t="foot_tag"></p></div>
      <div><h4 data-t="foot_product"></h4><a href="/fonctionnalites" data-t="nav_features"></a><a href="/tarifs" data-t="nav_pricing"></a><a href="/app" data-t="login"></a></div>
      <div><h4 data-t="foot_company"></h4><a href="/peppol-2026" data-t="nav_law"></a><a href="/api/v1/openapi.json" data-t="api_docs"></a><a href="/contact" data-t="nav_contact"></a></div>
      <div><h4 data-t="foot_legal"></h4><a href="/contact" data-t="privacy"></a><a href="/contact" data-t="terms"></a></div>
      </div><div class="legal"><span>© ${new Date().getFullYear()} e-befactura</span><span data-t="made"></span></div></div>`;
    document.body.append(foot);
    document.getElementById('menuBtn').addEventListener('click', () => document.getElementById('siteNav').classList.toggle('open'));
    document.querySelectorAll('[data-l]').forEach((b) => b.addEventListener('click', () => { lang = b.dataset.l; localStorage.setItem('lang', lang); apply(); }));
  }

  function apply() {
    document.querySelectorAll('[data-ta]').forEach((el) => { el.alt = t(el.dataset.ta); });
    document.querySelectorAll('[data-ta-label]').forEach((el) => { el.setAttribute('aria-label', t(el.dataset.taLabel)); });
    document.documentElement.lang = lang;
    document.querySelectorAll('[data-t]').forEach((el) => { el.textContent = t(el.dataset.t); });
    document.querySelectorAll('[data-th]').forEach((el) => { el.innerHTML = t(el.dataset.th); }); // trusted strings from this file
    document.querySelectorAll('.plan.pop').forEach((el) => { el.dataset.badge = t('pp_popular'); });
    document.querySelectorAll('[data-tp]').forEach((el) => { el.placeholder = t(el.dataset.tp); });
    document.querySelectorAll('[data-l]').forEach((b) => b.classList.toggle('on', b.dataset.l === lang));
    const title = document.querySelector('[data-title]');
    document.title = `${title ? t(title.dataset.title) + ' · ' : ''}e-befactura`;
    prices();
  }

  // pricing toggle
  let yearly = false;
  function prices() {
    document.querySelectorAll('[data-price]').forEach((el) => {
      const p = PRICES[el.dataset.price];
      el.innerHTML = `€${yearly ? p.y : p.m} <small>${t('pp_per')}</small>`;
    });
    document.querySelectorAll('[data-period]').forEach((b) => b.classList.toggle('on', (b.dataset.period === 'y') === yearly));
  }
  document.querySelectorAll('[data-period]').forEach((b) => b.addEventListener('click', () => { yearly = b.dataset.period === 'y'; prices(); }));

  // contact form → platform request queue (admin panel)
  const form = document.getElementById('contactForm');
  if (form) {
    const topic = new URLSearchParams(location.search).get('sujet');
    if (topic && form.elements.topic.querySelector(`option[value="${CSS.escape(topic)}"]`)) form.elements.topic.value = topic;
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const out = document.getElementById('contactOut');
      const f = form.elements;
      const btn = form.querySelector('button');
      if (document.body.classList.contains('preview')) {
        // App not hosted yet: hand the enquiry to the admin WhatsApp line, pre-filled
        const sel = f.topic.options[f.topic.selectedIndex];
        const text = [t('wa_msg'), '', `${f.name.value} — ${f.company.value}`, f.email.value, f.phone.value, `[${sel ? sel.textContent : f.topic.value}]`, '', f.message.value].filter((x, i) => x || i === 1 || i === 6).join('\n');
        window.open('https://wa.me/32465846607?text=' + encodeURIComponent(text), '_blank', 'noopener');
        out.className = 'notice ok'; out.textContent = t('c_wa_ok');
        return;
      }
      btn.disabled = true;
      try {
        const r = await fetch('/api/v1/requests/contact', {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'Accept-Language': lang },
          body: JSON.stringify({ name: f.name.value, company: f.company.value, email: f.email.value, phone: f.phone.value, topic: f.topic.value, message: f.message.value }),
        });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error?.message || `HTTP ${r.status}`);
        form.reset();
        out.className = 'notice ok'; out.textContent = t('c_ok');
      } catch (err) {
        out.className = 'notice err'; out.textContent = err.message;
      } finally { btn.disabled = false; }
    });
  }

  // play step animations only while visible
  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver((es) => es.forEach((e) => e.target.classList.toggle('play', e.isIntersecting)), { threshold: 0.3 });
    document.querySelectorAll('.step-anim, .anim-float').forEach((el) => io.observe(el));
  } else document.querySelectorAll('.step-anim, .anim-float').forEach((el) => el.classList.add('play'));

  layout();
  const wa = document.createElement('a');
  wa.className = 'wa-float'; wa.target = '_blank'; wa.rel = 'noopener';
  wa.innerHTML = '<svg viewBox="0 0 32 32" width="30" height="30" aria-hidden="true"><path fill="#fff" d="M16 3a13 13 0 0 0-11.2 19.6L3 29l6.6-1.7A13 13 0 1 0 16 3zm0 23.6c-2 0-4-.5-5.7-1.6l-.4-.2-3.9 1 1-3.8-.3-.4A10.6 10.6 0 1 1 16 26.6zm5.8-7.9c-.3-.2-1.9-.9-2.2-1s-.5-.2-.7.2-.8 1-1 1.2-.4.2-.7 0a8.7 8.7 0 0 1-4.3-3.8c-.3-.6.3-.5.9-1.7.1-.2 0-.4 0-.6l-1-2.4c-.3-.6-.5-.5-.7-.5h-.6a1.2 1.2 0 0 0-.9.4 3.7 3.7 0 0 0-1.1 2.7 6.4 6.4 0 0 0 1.3 3.4 14.6 14.6 0 0 0 5.6 5c2.1.9 2.9 1 4 .8a3.4 3.4 0 0 0 2.2-1.6 2.8 2.8 0 0 0 .2-1.6c-.1-.2-.3-.3-.6-.4z"/></svg><span class="wa-tip"></span>';
  document.body.appendChild(wa);
  const waSync = () => { wa.href = 'https://wa.me/32465846607?text=' + encodeURIComponent(t('wa_msg')); wa.setAttribute('aria-label', t('wa_label')); wa.querySelector('.wa-tip').textContent = t('wa_label'); };
  document.addEventListener('click', (e) => { if (e.target.closest('[data-l]')) setTimeout(waSync, 0); });
  waSync();
  apply();
  fetch('/api/v1/meta', { headers: { Accept: 'application/json' } }).then((r) => { if (!r.ok) throw new Error(); return r.json(); }).catch(() => {
    document.body.classList.add('preview');
    document.querySelectorAll('a[href^="/app"]').forEach((a) => { a.href = '/contact?sujet=demo'; });
    document.querySelectorAll('a[href^="/api/"]').forEach((a) => { a.remove(); });
    const f = document.getElementById('contactForm');
  });
})();
