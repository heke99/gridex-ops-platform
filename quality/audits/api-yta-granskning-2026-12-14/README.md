# Granskning av API-ytan: minska, säkra, göra kompakt (2026-12-14)

Granskning utan kodändringar, gjord på `main` vid `e4ffc985`. Underlaget är källkod, migrationer,
OpenAPI-specar och route-registret. I OPS-databasen har bara aggregerad statistik lästs (avsnitt 2b).
Inga tester har körts och appen har inte startats. Varje påstående nedan är verifierat i koden om det inte står
**Ej verifierat**.

Mål från produktägaren: färre API-rader, tydliga tillvalsmoduler (t.ex. ska en tenant inte behöva
koppla in support-API:t för att resten ska fungera), bättre säkerhet och ett API som hänger ihop
med databasen.

## 1. Sammanfattning

- **Mer än hälften av API-raderna är inte API.** 80 av 152 rader i
  `lib/api/publicRouteRegistry.ts` och 80 av 295 route-filer serverar bara OpenAPI-filer, en per
  dokumentationsrelease (30 releaser sedan 2 aug). Runtime stöder bara tre kontraktsprofiler per yta
  (`2026-10-02.3`, `2026-10-04.1`, `2026-10-09.1`, se `lib/integrations/apiContractCompatibility.ts`).
  - 18 releaser (36 route-filer) dokumenterar versioner som inte längre stöds.
  - 8 releaser efter `2026-10-09.1` ändrar bara texten, inte kontraktet.
- **Samma funktion finns på flera ställen:** event-POST ×2, offertflöde ×3, status ×2,
  förbrukning ×2, portal-bundle GET/POST och POA-lista ×2. Partner-API:t har fyra handlerlager och
  cirka 20 nåbara men odokumenterade vägar.
- **Modulerna är redan nästan frikopplade.** Support, Staff, POA-arkiv, förbrukning, notiser och
  Partner behövs inte för kärnflödena. OPS-UI:t och den hostade portalen anropar `lib/**` direkt,
  aldrig `/api/v1`. Problemet är att det inte finns någon modulbrytare. Avstängning sker bara via
  scopes på enskilda nycklar, och flaggorna som finns i databasen läses aldrig.
- **Två bekräftade säkerhetsbrister** (avsnitt 4): Partner-läsningar kringgår kundportalens
  kundbindning, och support-ärenden kan skapas via events utan support-scope.
- **Plumbing är dubblerad.** Idempotens finns i 6 mekanismer, loggning på 3 ställen, replay-skydd i
  2 tabeller och scope-regler på 4–5 ställen.

Föreslaget målläge: cirka 64 registerrader i stället för 152 (−58 %) och cirka 205 route-filer i
stället för 295. En webbplats-tenant behöver då bara cirka 13 endpoints, och allt annat blir tillval
som slås på per företag.

## 2. Nuläge i siffror

| Yta | Antal |
|---|---:|
| Route-filer `app/api/**/route.ts` | 295 |
| …OpenAPI-dokumentrouter `app/api/v1/openapi/**` | 80 |
| …publika affärsroutes v1 (`customer` 25, `staff` 19+2, `website` 12, övriga 6) | 64 |
| …Partner (en catch-all, fyra handlerlager, 3 819 rader i `lib/partner-api/{business,simple,canonical,core}.ts`) | 1 |
| …interna, cron, admin, ediel, webhooks | ~150 |
| Registerrader (`RAW_PUBLIC_API_ROUTES`) | 152 (72 affär + 80 dokument) |
| OpenAPI-specar för v1 | 7 (+ Partner, genererad i TS) |
| Releasekataloger `docs/openapi/releases` | 30 (29 MB) |
| Engångsskript för releaser `scripts/*openapi*` | 20 (~1 800 rader `release-openapi-*.cjs`) |
| Scopes som kan tilldelas | 42 (+ `*`, + 3 via expansion) |
| Migrationer totalt / API-relaterade (smal sökning) | 1 798 / ~182 |

Affärsraderna fördelade per modul (registret):

| Modul | Rader |
|---|---:|
| Delad: `integration/context` | 1 |
| Webbplats (checkout) | 12 |
| API-kanalens avtalsflöde (`/contracts`, `/public-contracts`, diagnostics) | 3 |
| Events | 2 |
| Mina sidor (kundportal) | 18 |
| Förbrukning (`/customer/consumption/*`) | 2 |
| POA-arkiv | 2 |
| Support (kund) | 8 |
| Staff | 22 |
| Staff-onboarding | 2 |

## 2b. Faktisk användning (läst 2026-12-14)

Läsningen gjordes i `public.integration_api_requests` i Supabase-projektet `piidsfebjqjmnepdpnas`
(`gridex-ops-dev`, som repodokumentationen anger som OPS-databasen). Bara aggregat är lästa, inga
personuppgifter. Tabellen har 21 012 rader från 2026-06-09 till 2026-12-14, fördelade på 2 företag
och 5 API-klienter. Just nu är 2 klienter aktiva, båda i 1 företag. Systemet är alltså i pilotskede:
"aldrig anropad" betyder inte att en funktion är onödig, men det visar var avveckling är riskfri.
Dokumentroutes (`/openapi/**`) loggar inte, så deras användning syns inte här.

| Route | Anrop totalt | Anrop 90 dagar | Senast |
|---|---:|---:|---|
| GET `/website/public-contracts` | 13 786 | 7 183 | 2026-12-14 |
| GET `/integration/context` | 5 311 | 2 814 | 2026-12-14 |
| GET `/website/switch-status` | 394 | **0** | 2026-09-03 |
| POST `/website/quote` | 309 | 248 | 2026-12-06 |
| POST `/website/energy-area/resolve` | 303 | 232 | 2026-12-06 |
| POST `/website/quote/validate` | 236 | 202 | 2026-12-06 |
| POST `/website/customer-applications` | 93 | 3 | 2026-10-20 |
| GET `/website/legal-bundle` | 92 | 69 | 2026-10-20 |
| POST `/website/market-price/current` | 86 | 85 | 2026-10-20 |
| POST `/customer/portal-bundle` | 67 | 12 | 2026-12-09 |
| GET `/website/public-contracts/diagnostics` | 49 | **0** | 2026-08-01 |
| Mina sidor-läsningar (contracts, sites, invoices, me, documents, …) | 4–37 per route | | ≤ 2026-11-13 |
| Staff, support, onboarding (bara läsningar) | 1–18 per route | | ≤ 2026-12-09 |
| GET `/customer/portal-bundle` | 5 | **0** | 2026-07-11 |
| POST `/events` | 4 (0 lyckade) | **0** | 2026-06-17 |
| Partner `GET …/powerofattorney` | 3 | 3 | 2026-10-20 |

**Aldrig anropade (33 av 72 affärsrader):**

- API-kanalens avtalsflöde: `/contracts`, `/public-contracts` och `/public-contracts/diagnostics`
- `portfolio-prices`
- `website/customer-events` och `GET /events`
- `notifications/read`, `profile-update` och `move-out`
- 7 av 8 supportroutes (alla utom `GET /customer/support/cases`)
- 16 av 22 Staff-routes, bland annat alla Staff-skrivningar
- `staff-onboarding/invitations/accept`

Inga Partner-anrop utöver POA-läsningen ovan har gjorts, och inga anrop till Partners odokumenterade
plural-vägar.

Övriga data från samma databas:

- **API-klienter:** inga har `partner_*`-scopes. Partner-POA-läsningarna gjordes alltså med en
  kundportalnyckel, vilket är precis mönstret i 4.1. Att byta till egna partner-scopes bryter ingen
  konfigurerad partnerklient.
- **`customer_notifications`:** 0 rader. Ingen producent finns, vilket bekräftar avsnitt 3.
- **`customer_portal_api_access_logs`:** 0 rader, trots minst cirka 50 lyckade läsningar i Mina
  sidor. Antingen har testkundsgallringen 2026-12-07 tagit bort dem (**ej verifierat**), eller så
  misslyckas skrivningen tyst. `lib/customer-portal/apiData.ts:77-87` ignorerar felet med
  `.then(() => null)`. Det måste utredas, eftersom loggen är åtkomstspårning för personuppgifter.
- **Tabellerna i avsnitt 6 som ingen kod använder finns i databasen:**
  `integration_api_permission_groups` (13 rader), `integration_api_client_profiles` (2 rader),
  `company_capabilities` (73 rader), vyerna och de fem funktionerna. De innehåller data och ska
  därför inte tas bort förrän ägaren har bekräftat.
  - Rättelse 2026-12-14: `company_capabilities` används. `reconcileTenantWebsiteCapabilities`
    (`lib/integrations/tenantWebsiteReadiness.ts:519`) skriver sina egna koder där, och sedan
    PR 8 läser API-autentiseringen modulbrytarna därifrån.

## 3. Moduler: vad är kärna och vad är tillval

Hur avstängning fungerar i dag:

- Den enda brytaren är scopes per API-nyckel (`lib/integrations/apiClientScopes.ts`).
- `company_capabilities` har flaggor som `partner_api_enabled` och `customer_portal_enabled`
  (`supabase/migrations/20260801143000_canonical_multitenant_platform_hardening.sql:119-135`), men
  ingen läser dem. Funktionen `canonical_company_capability_enabled` anropas ingenstans, varken i SQL
  eller i TS.
  (Rättelse: tabellen skrivs av webbplatsens beredskapsavstämning, men flaggorna styr ingen
  åtkomst.)

| Modul | Behövs för kärnan? | Vem beror på den | Kan stängas av per tenant i dag | Förslag |
|---|---|---|---|---|
| Webbplats-checkout (context, avtal, elområde, pris, offert, juridik, ansökan, status) | **Ja** | webbplatsen | scope | Behåll som kärna; slå ihop `switch-status` in i `customer-applications/{n}` |
| Events (`POST`/`GET /events`) | Nej (men default) | webhooks läser samma `domain_events` | scope | Behåll `/events`; avveckla dubbletten `POST /website/customer-events` |
| Mina sidor | Nej | ingen intern kod (portalen använder `lib/**`) | scope | Tillvalsmodul; ta bort dubbletter (se 5.2) |
| **Support** (8 + 12 staff-ärenderoutes) | **Nej** | Inget. Biblioteken (`lib/customer-cases`, `lib/customer-service`) används av OPS men stannar kvar | scope (opt-in), **men events-vägen kringgår det** (4.2) | Tillvalsmodul, avstängd som standard |
| Staff + onboarding | Nej | OPS inbjudningsflöde importerar 4 moduler från `lib/staff-api` (`tenantAuth`, `identityAuthority`, `storageTarget`, `onboardingContract`) | scope (opt-in) | Tillvalsmodul; flytta de 4 delade modulerna till `lib/auth` före större förändringar |
| POA-arkiv | Nej | inget | scope | Tillvalsmodul; ersätt den gamla listan `/customer/powers-of-attorney` |
| Förbrukning v2 | Nej | delade formatterare | scope | Behåll v2 och avveckla `/customer/metering-values` och `/customer/sites` |
| Notiser | Nej | **inget producerar data**: inga inserts i kod eller migrationer | scope | Avveckla (eller bygg en producent först) |
| Flytt / profiländring | Nej | skapar ärenden i OPS-kön och automatik | scope | Behåll i Mina sidor |
| Partner | Nej | inget externt | scope (`partner_*`, men läser med `customer_*`) | Egen produkt; städa lagren och ge den egna läs-scopes |

Det dokumenterade läget 2026-10-14 (`quality/audits/2026-10-12-ops-api-contracts/staff-configuration-counts-latest.json`)
hade noll konfigurerade Staff-klienter. **Ej verifierat i dag**, men om det stämmer är brytande
förenklingar av Staff-API:t billiga nu.

## 4. Säkerhet

### 4.1 Medel: Partner-läsningar kringgår kundportalens kundbindning (bekräftad)

- **Vad koden gör:** `GET /api/partner/v1/customer/{ref}` kräver bara `customer_profile.read`
  (`lib/partner-api/simple.ts:931`). Det scopet ingår i standardgruppen "Mina sidor"
  (`apiClientScopes.ts:160-167`, `recommendedDefault: true`) via `customer_portal.read`
  (`apiAuth.ts:105-114`).
- **Vad som saknas:** uppslaget görs på `company_id` + `customer_reference` (`simple.ts:376-386`)
  utan krav på länkad portalanvändare eller signerad kundassertion. Kundportalens routes kräver
  båda (`lib/customer-portal/externalApi.ts:199-246`).
- **Vad som läcker:** svaret innehåller personnummer eller organisationsnummer, e-post och telefon
  (`simple.ts:561-577`). Samma mönster gäller POA-, faktura- och mätvärdesläsningar (`simple.ts:943-1130`)
  och de motsvarande vägarna i `core.ts`.
- **Påverkan:** en kundportalnyckel kan läsa vilken kund som helst i den egna organisationen när
  referensen är känd. Det kringgår tenanter som har slagit på assertion-krav. Ingen åtkomst över
  organisationsgränser.
- **Begränsning:** `customer_reference` innehåller 128 bitar slump och går inte att gissa. Om en
  ren portalnyckel kan få fram andras referenser är **Ej verifierat**. Event-payloads innehåller en
  kundreferens (`lib/integrations/webhooks.ts:213-250`), men det är inte visat att den matchar
  kolumnen.
- **Rättning:** egna scopes `partner_customers.read`, `partner_invoices.read`,
  `partner_metering.read` och så vidare. Befintliga partnerklienter migreras till dem. Ta sedan
  bort `customer_*` från partnervägarna.

### 4.2 Medel/låg: support-ärenden kan skapas utan support-modulen (bekräftad)

- `POST /api/v1/events` och `POST /api/v1/website/customer-events` skapar ett support-ärende när
  `event_type` matchar `^customer\.(support|case)` (`app/api/v1/events/route.ts:165-178`,
  `lib/customer-portal/customerEvents.ts:68-70`).
- Det kräver bara `website_events.write`, som ingår i standardgruppen.
- Support-modulen är opt-in (`customer_support`, `recommendedDefault: false`), men den här vägen
  kringgår det.
- **Rättning:** grenen ska kräva `customer_support.write` (och senare modulflaggan).

### 4.3 Låg: odokumenterad nåbar yta i Partner-API:t (bekräftad)

- Dispatchern faller igenom till `core.ts` (`app/api/partner/v1/[[...path]]/route.ts:96-104`).
- Det gör följande vägar nåbara: `/contracts`, `/customers`, `/sites`, `/powers-of-attorney`,
  `/invoices` och `/webhooks/subscriptions` i plural (`core.ts:1200-1221`), samt `GET /contract/{id}`,
  `GET /webhook/subscription` och `DELETE /webhook/subscription/{id}` via `canonical.ts`.
- Plural-POST hoppar över business-lagrets efterbearbetning med lokalisering och upplösning.
- Stora delar av `canonical.ts` kan inte nås eftersom `simple.ts` svarar först.

### 4.4 Designrisk: portalens GET litar på tenantens backend

Utan påslaget assertion-krav räcker kundnummer eller e-post för att läsa via portalrouterna
(`externalApi.ts:199-207`, `customerAssertion.ts:320-335`). Det följer designen ("API-nyckeln finns
bara på tenantens server"), men en läckt nyckel ger då åtkomst till hela organisationens kunder.
**Förslag:** assertion som standard för nya tenanter, och v2-routes som redan kräver länkad
portalanvändare (förbrukning och POA-arkiv) som enda läsväg.

### 4.5 Djupförsvar

- All API-trafik går med service role, och RLS gör ingen nytta för applikationstrafik
  (`lib/supabase/tenantDb.ts:6-11`).
- Tenant-isoleringen vilar på filter i TS och RPC:er som tar `p_company_id`.
- Ingen läcka mellan tenanter hittades. De tre frågorna utan direkt företagsfilter är indirekt
  avgränsade:
  - `app/api/v1/customer/legal-acceptances/route.ts:28`
  - `lib/pricing/websiteQuotes.ts:634`
  - `lib/staff-api/context.ts:102`
- **Förslag:** en lint-regel om att `app/api/v1/**` och `lib/partner-api/**` inte får importera
  `supabaseService` direkt utan måste gå via `tenantDb(companyId)`.

## 5. Kompakthet: konkreta minskningar

### 5.1 OpenAPI-dokument: 80 route-filer blir 2

- Ersätt de 80 statiska filerna med en dynamisk route `app/api/v1/openapi/[...document]/route.ts`
  som slår upp tillåtna (release, dokument) i release-manifestet.
- Tillåtna värden ska vara en sluten lista, inte filsystemsuppslag på användarindata.
- Ta bort de 56 + 30 + 11 operationerna för dokumentnedladdning ur specarnas `paths`. Manifestet är
  katalogen. Website-specen består i dag till cirka 32 % av sådana paths, och den listar även alla
  Customer-releaser.
- Skapa nya oföränderliga releaser bara när runtime-kontraktet ändras. Textändringar uppdaterar
  bara den aktuella specen.
- Avveckla releaserna före `2026-10-02.3` (18 releaser, 36 filer) med 410 och hänvisning till
  manifestet, eller ta bort dem.
- Rätta manifestet: det saknar specarna för POA-arkiv, staff-onboarding, förbrukning och Partner,
  och `OPENAPI_RELEASED_AT` är `2026-12-01` trots release `2026-12-10.1`
  (`lib/integrations/openApiReleaseManifest.ts:21`).

### 5.2 Affärsendpoints: 72 blir cirka 63

| Ta bort eller avveckla | Ersätts av | Underlag |
|---|---|---|
| `GET /api/v1/contracts` | `GET /api/v1/public-contracts` | Identisk handler. Den kanoniska routen importerar från aliaset (`public-contracts/route.ts:4`), och aliaset saknar Deprecation/Sunset-header |
| `GET /website/switch-status` | `GET /website/customer-applications/{n}` + valfritt `switch`-objekt | Samma scope, nyckel och `loadLinkedWebsiteSwitch` |
| `POST /website/customer-events` | `POST /events` | Samma `recordWebsiteCustomerEvent` och samma sidoeffekt |
| `GET /customer/portal-bundle` | `POST /customer/portal-bundle` | POST är en supermängd och håller personuppgifter borta från URL:en |
| `GET /customer/metering-values`, `GET /customer/sites` | `/customer/consumption/*` | v2 kräver länkad användare och har tydligare intervall |
| `GET /customer/powers-of-attorney` | `/customer/powers-of-attorney/evidence` | Arkivet kräver verifierad assertion |
| `GET /customer/notifications`, `POST …/read` | (ingen) | Ingen producent av `customer_notifications` |
| `?diagnostics=true` på webbplatsflödet | `/website/public-contracts/diagnostics` | Redan avvecklad med headers |
| `app/api/public/energy-area` (gravsten, svarar bara 410) | (ingen) | Sunset 2026-07-22 har passerat |

Valfritt, om Staff-API:t saknar kunder:
- slå ihop `messages`, `notes` och `phone-interactions` till `POST /staff/cases/{ref}/entries` med `type`
- slå ihop `status` och `assignee` till `PATCH /staff/cases/{ref}`

Det sparar 3 rader till.

### 5.3 Målbild per tenanttyp

| Tenant | Endpoints de behöver |
|---|---:|
| Bara webbplats (kärna) | context + 10 webbplats + 2 events = **13** |
| + Mina sidor | + 12 portal + 2 förbrukning = 27 |
| + tillval | Support 8, POA 2, Staff 19–22 + 2 onboarding, Partner ~17 |

### 5.4 Kod

- **Gemensam route-pipeline:**
  - Webbplatsens 12 routes (2 670 rader) gör var för sig autentisering, loggning, versionsmärkning
    och felhantering. Staff-routerna är redan tunna re-exporter.
  - Inför `defineIntegrationRoute(operationId, handler)` som läser scopes, idempotens,
    rate-limit-klass och modul från registret.
  - Scopes står i dag på 4–5 ställen: registret (bara dokumentation och rate-kostnad,
    `apiAuth.ts:408`), varje route, OpenAPI `x-required-scopes`, regex för Staff i SQL
    (`20261005101527_staff_independent_onboarding_authority.sql:151-168`) och expansionen i både TS
    och SQL. Låt registret vara den enda källan och generera resten.
- **Partner:**
  - Ta bort kod i `canonical.ts`/`core.ts` som inte kan nås.
  - Bestäm vad som ska hända med plural-API:t (dokumentera eller stäng).
  - Ett lager räcker. Uppskattning: 3 819 rader blir cirka 2 000 (**ej mätt**).
- **Schemalagda jobb:** 32 jobb i `vercel.json` följer tre namnmönster (`/api/cron/*`,
  `/api/internal/*/cron`, `/api/ediel/outbox/process`). Samla dem under `/api/cron/*` med en
  gemensam auth-vakt.
- **Utanför denna granskning:** cirka 66 tunna Ediel-routes (`/api/ediel/*-sources`, `*-retention`)
  följer samma mönster och kan bli dynamiska. De ligger i Ediel-masterplanens ägda scope och kräver
  claim enligt `.agent-memory/masterplan-reservations.md`.

## 6. API och databas: hur det ska hänga ihop

Nuläget, verifierat:

- **Nyckel → tenant:** `integration_api_clients` (prefix + sha256) kontrolleras i SQL av
  SECURITY DEFINER-funktionen `authenticate_integration_request_v1`. Den kontrollerar status, utgång,
  företag, scopes, IP, origin och rate limit, och kräver dessutom `launch_ready`, kvitto för
  webbplatsinstallation och capability `api_sales`. `company_id` kommer alltid från nyckeln, aldrig
  från anropet.
- **Idempotens, 6 mekanismer:**
  1. `customer_portal_write_idempotency` (delas av customer, support, staff och partner)
  2. `integration_api_write_idempotency` (bara `website/quote`)
  3. kolumner på domäntabeller (`website_customer_applications`, `external_contract_intakes`)
  4. nycklar som skickas in i RPC:er (flytt, profiländring)
  5. `canonical_command_results` (staff-onboarding)
  6. `customer_application_intakes` (admin)
- **Loggning, 3 ställen:** `integration_api_requests`, `customer_portal_api_access_logs` och `platform_usage_events`.
- **Replay-skydd (jti), 2 tabeller:** kund och staff. Staff-tabellen skrivs från 4 ställen.
- **Webhooks, 1 mekanism:** `webhook_subscriptions` och `webhook_deliveries`.
- **DB-objekt som ingen kod använder** (kontrollerat mot `app/`, `lib/`, `components/`; **ej
  kontrollerat mot den levande databasen**):
  - tabellerna `integration_api_permission_groups` och `integration_api_client_profiles`
  - vyerna `gridex_api_client_permission_summary_v` och `integration_legacy_api_key_sunset_v`
  - funktionerna `gridex_consume_api_rate_limit`, `authenticate_provisioning_smoke_request_v1`,
    `gridex_list_webhook_delivery_business_v1`, `gridex_list_webhook_subscription_business_v1` och
    `canonical_company_capability_enabled`

Målbild:

1. **Modulbrytare i databasen.**
   - Lägg till `api_module` på varje registerrad: `core`, `events`, `customer_portal`,
     `consumption`, `poa_archive`, `support`, `staff`, `partner`.
   - `authenticate_integration_request_v1` slår upp modulen för routen och kräver att den är på
     för företaget. Det kan ske i den befintliga oanvända `company_capabilities`, eller i en ny
     smal tabell `company_api_modules(company_id, module, enabled)` med RLS och grants enligt
     `supabase-postgres-best-practices`.
   - Nytt felsvar: `403 api_module_disabled`.
   - En brytare i OPS under företagsinställningar.
   - Standard: kärnan och events är på. Mina sidor är på om portalen används. Övriga moduler är av.
   - Då behöver en tenant inte koppla in support för att resten ska fungera.
2. **Route- och scope-tabellen genereras från registret.** Gör det till en seed-migration eller en
   kontrollerad SQL-funktion, så att SQL-regexarna för Staff och TS-listorna inte kan glida isär.
   Ett CI-test jämför registret, specarna, route-filerna och SQL.
3. **En idempotenstabell för API-skrivningar.**
   - Generalisera `customer_portal_write_idempotency` till `api_write_idempotency (company_id, client_id, operation, key, request_hash, response, status)`.
   - Flytta `website/quote` dit.
   - Domänens naturliga unikhet, som ansökningsnummer, behålls.
4. **En logg för förfrågningar** (`integration_api_requests`). Portalens åtkomstlogg behålls om den
   krävs för GDPR-spårbarhet, men skrivs av samma pipeline.
5. **En helper för replay-skydd** för båda tabellerna.
6. **Städmigration.** Ta bort de oanvända objekten ovan via en framåtriktad migration, efter
   kontroll mot den levande databasen och `pg_depend`. Applicerade migrationer skrivs aldrig om.

## 7. Moduler och standardval (beslut 2026-12-14)

Produktägarens beslut: det viktiga är förvalt, allt annat kan bockas i, och systemet ska fungera
även när en tenant saknar API-moduler.

**Systemet fungerar utan externa API:er.** OPS, fakturering, Ediel, kundportalen som Gridex hostar
och schemalagda jobb anropar `lib/**` direkt, aldrig `/api/v1` (avsnitt 3). En tenant utan någon
API-nyckel kan alltså drivas helt från OPS. API-modulerna är integrationsytor för tenantens egna
system, inte förutsättningar för kärnan.

I dag finns 20 kryssrutor för behörighetsgrupper per API-nyckel
(`lib/integrations/apiClientScopes.ts`, som används i `app/admin/platform/api-clients/CreateApiClientForm.tsx`
och `app/admin/companies/[id]/TenantPlatformControls.tsx`). Förslaget samlar dem i 8 moduler. Läget
"Avancerat" behåller de enskilda scopes.

| Modul | Ingår (dagens grupper) | Förvald |
|---|---|---|
| **Webbplats** (kärna) | integration_context, website_contracts, website_energy_area, website_market_prices, website_quotes, website_legal, website_applications, website_switch_status | **Ja** |
| **Mina sidor** | customer_portal, documents_notifications, facility_power_of_attorney (inkl. förbrukning v2) | **Ja** |
| **Händelser och webhooks** | customer_events | **Ja** |
| Fullmaktsarkiv (POA-PDF) | läsdelen av customer_power_of_attorney + verifierad assertion | Nej, bockas i |
| Kundsupport | customer_support | Nej, bockas i |
| Personal (Staff) | staff_users, staff_customers, staff_cases (+ onboarding) | Nej, bockas i |
| Partner-API | partner_api (+ nya `partner_*.read`) | Nej, bockas i |
| Diagnostik och API-kanal | api_contracts, api_contract_diagnostics, website_contract_diagnostics | Nej, bockas i |

Modulerna gäller på två nivåer:

1. **Företag:** vad tenanten har tillgång till. Inställningen görs i OPS.
2. **API-nyckel:** vad varje nyckel får göra, inom företagets moduler.

En avbockad modul ger `403 api_module_disabled` på sina routes och påverkar ingenting annat. Den
tidigare avvikelsen att support-ärenden kunde skapas via events stängs i fas 1.

## 8. Plan för att åtgärda allt

Varje PR följer AGENTS.md: test först, egna tester per effekt, obligatoriska kontroller, två
oberoende slutgranskningar och normal merge av befintlig leveransägare. Migrationer görs bara
framåt. Siffrorna i 2b visar vilka ändringar som är riskfria.

### Fas 1: säkerhet (bara kod, ingen migration)

| PR | Innehåll | Filer | Risk enligt data |
|---|---|---|---|
| 1 | Partner-läsningar kräver nya `partner_customers.read`, `partner_sites.read`, `partner_power_of_attorney.read`, `partner_invoices.read` och `partner_metering.read` i stället för `customer_*` (4.1). Scopes läggs i gruppen `partner_api`. Kontrollera först att SQL-funktionen inte har en egen vitlista över scope-namn | `lib/partner-api/{simple,core,canonical,business}.ts`, `lib/partner-api/openApi.ts`, `lib/integrations/apiClientScopes.ts`, nya tester | 0 klienter har partner-scopes; bara testanrop med portalnyckel påverkas |
| 2 | Support-grenen i `POST /events` och `/website/customer-events` kräver `customer_support.write` (4.2) | `app/api/v1/events/route.ts`, `app/api/v1/website/customer-events/route.ts`, test | `customer-events` har 0 anrop; `/events` har 0 lyckade |
| 3 | Utred varför portalens åtkomstlogg är tom. Låt skrivfel synas, med logg eller larm, i stället för att svälja dem | `lib/customer-portal/apiData.ts`, test | Ingen ändring av API-beteendet |

### Fas 2: städning utan beteendeändring

| PR | Innehåll | Filer |
|---|---|---|
| 4 | Partner: ta bort kod i `canonical.ts` som inte kan nås, och märk plural-vägarna i `core.ts` som deprecated med header (0 anrop) | `lib/partner-api/canonical.ts`, `core.ts`, `app/api/partner/v1/[[...path]]/route.ts` |
| 5 | OpenAPI: en dynamisk route i stället för 80 filer; releaser tas ur specarnas `paths`; releaser före `2026-10-02.3` ger 410 med hänvisning; manifestet rättas (alla specar, `released_at`) | `app/api/v1/openapi/**`, `lib/api/publicRouteRegistry.ts`, `lib/integrations/openApiReleaseManifest.ts`, `docs/openapi/*.json`, OpenAPI-tester |
| 6 | Utvecklarportalen: modulsidor, ett språk, rätt Partner-scopes, alla specar och Staff länkade, taggar i specarna | `app/developers/**`, `components/developers/**` |

### Fas 3: moduler, standard plus kryssrutor

| PR | Innehåll | Filer | Beroende |
|---|---|---|---|
| 7 | Modulkatalog i TS (avsnitt 7) med fältet `module` på varje registerrad. Kryssrutor per modul med förval och läget "Avancerat". Ingen DB-ändring | `lib/integrations/apiModules.ts` (ny), `apiClientScopes.ts`, `publicRouteRegistry.ts`, `app/admin/platform/api-clients/**`, `app/admin/companies/[id]/TenantPlatformControls.tsx` | Starta när PR #1430 är klar (rör `app/admin/companies/page.tsx`) |
| 8 | Modulbrytare per företag i DB. Auth-funktionen kontrollerar modulen och svarar annars `403 api_module_disabled`. Backfill ger befintliga företag de moduler som deras nuvarande scopes motsvarar, så ingenting slutar fungera | ny migration, `supabase/schema.sql`, `supabase/database.types.ts`, manifest och fingerprint, `lib/integrations/apiAuth.ts` | **Efter att PR #1466 är mergad**: den ändrar samma genererade DB-filer |

### Fas 4: avveckling med sunset

| PR | Innehåll | Data |
|---|---|---|
| 9 | Deprecation- och Sunset-headers samt poster i `lib/integrations/legacyApiCompatibility.json`. Föreslagen sunset `2027-03-31`, samma som för `x-api-key`. Gäller `/contracts`, `switch-status`, `website/customer-events`, GET `portal-bundle`, gamla `metering-values`/`sites`, `notifications` (2 rader), gammal POA-lista, `?diagnostics=true` och Partners plural-vägar | Alla har 0 anrop de senaste 90 dagarna utom `metering-values` (2), `sites` (12), POA-lista (3) och notifications (2), som alla har v2-ersättare |
| 10 | Efter sunset: ta bort routes och den 410-svarande `public/energy-area` | – |

### Fas 5: intern förenkling

| PR | Innehåll | Beroende |
|---|---|---|
| 11 | Gemensam route-pipeline `defineIntegrationRoute`, med registret som enda källa för scopes, idempotens och rate-klass. Webbplats-routerna först | Inget |
| 12 | DB: en idempotenstabell, en helper för replay-skydd, städmigration av objekt som ingen kod använder (efter ägarbekräftelse, se 2b) | Efter #1466 och fas 3 |
| 13 | Flytta 4 delade moduler från `lib/staff-api` till `lib/auth` | Efter #1466 (rör inbjudningsflödet) |
| 14 | Enhetliga cron-namn, men bara för jobb som inte hör till Ediel | Ediel-jobben lämnas orörda |

Förväntat resultat: cirka 64 registerrader i stället för 152 och cirka 205 route-filer i stället
för 295. En webbplats-tenant behöver 13 endpoints, och övriga moduler är kryssrutor.

## 9. Skydd för pågående Codex- och Ediel-arbete

Den aktuella samordningen sker i [#840](https://github.com/heke99/gridex-ops-platform/issues/840),
eftersom #766 är full. Vid granskningen (2026-12-14) arbetade Codex i PR #1466 med avgränsade
skrivturer i Ediel-CI- och DB01-filer, samt i PR #1465, #1430 och #1427.

Ingen PR i denna plan får röra:

- **Ediel-matrisen och Ediel-koden:** `docs/ediel/**`, `quality/audits/ediel-masterplan-v2/**`
  (bland annat `coverage.json`), `app/api/ediel/**`, `app/api/{admin,internal,cron}/ediel/**`,
  `lib/ediel/**`, `scripts/*ediel*`, `scripts/helpers/ediel*` och `__tests__/ediel*`.
- **CI och samordningsminne:** `.github/workflows/**` och `.agent-memory/masterplan-*`.
- **Filer i öppna Codex-PR:er, medan de är öppna:** `supabase/schema.sql`,
  `supabase/database.types.ts`, `supabase/schema.fingerprint.json`,
  `scripts/migration-history-manifest*.json`, `scripts/supabase-types-manifest.json`,
  `app/admin/companies/{actions.ts,page.tsx,CompanyCreateForm.tsx}`,
  `app/admin/platform/companies/**`, `lib/tenant/governance.ts`, `app/admin/whitelabel/**` och
  `lib/analytics/customerPortfolio.ts`.

Före varje PR:

1. Läs om filistorna för de öppna PR:erna och de senaste kommentarerna i #840.
2. Om någon fil överlappar: vänta, eller avgränsa PR:en så att filen undviks. Tvinga aldrig igenom
   en ändring.

Fas 1, 2, PR 6, 9 och 11 berör ingen av filerna ovan och kan göras nu. PR 8, 12 och 13 väntar tills
#1466 är mergad.

## 10. Inte gjort eller ej verifierat

- Inga tester kördes under själva granskningen. Påståendena om beteende byggde på läsning av
  koden. Testerna för åtgärderna finns i avsnitt 11.
- Användningsdata kommer bara från `gridex-ops-dev`. Staging och pilotprojekten är inte lästa, och
  dokumentroutes loggar inte.
- Kedjan "event-referens leder till Partner-uppslag" (4.1) är inte verifierad.
- Orsaken till den tomma åtkomstloggen (2b) är inte fastställd. Skrivfel syns nu i loggen (PR 3),
  så orsaken kan läsas ut i nästa körning.
- Ediel-routes och interna OPS-routes har bara inventerats, inte granskats.
- Siffrorna i målläget är räknade från registret. Partners radbesparing är en uppskattning.

## 11. Genomförande 2026-12-14

Fyra staplade grenar, öppnade som PR #1468 (fas 1, mot main), #1469, #1470 och #1471 (var och en
mot föregående gren). Ingen är mergad; varje PR kräver två oberoende slutgranskare. Ingen gren rör Ediel-filer, CI-filer, samordningsminnet eller filerna i öppna
Codex-PR:er.

| Gren | Commit | Innehåll |
|---|---|---|
| `claude/api-fas1-sakerhet` | `7f8fd7f6` | PR 2: support via `/events` och `/website/customer-events` kräver `customer_support.write` |
| | `c34d166d` | PR 1: Partner-läsningar kräver sex nya `partner_*.read`. Ingen migration (se nedan) |
| | `c024cd11` | PR 1: migrationen ersatt av körbok `partner-read-scopes-backfill.sql` i denna mapp |
| | `7430a877` | PR 3: misslyckade skrivningar till portalens åtkomstlogg rapporteras med route, action och felkod (inga kunduppgifter) |
| `claude/api-fas2-kontrakt` | `954c08cf` | PR 4: `canonical.ts` minskar från 428 till 29 rader. Odokumenterade Partner-vägar svarar med `Deprecation` |
| | `5532aacb` | PR 5 (del): `released_at` i manifestet följer release 2026-12-10.1 |
| | `e44292ca` | PR 6: utvecklarportalen visar Partners verkliga scopes (testat mot handlarna), POA-länken följer aktuell release, `/developers` länkar Staff |
| `claude/api-fas3-moduler` | `c1e1e10f` | PR 7: sju moduler i `lib/integrations/apiModules.ts`, kryssrutor per modul i båda adminformulären |
| | `1e1dc842` | PR 8: modulbrytare per företag på företagssidan. `company_capabilities` `api_module_<nyckel>` med `enabled = false` ger `403 api_module_disabled`. Utan rad är modulen på, så inget företag påverkas. Ingen schemaändring |
| `claude/api-fas4-avveckling` | `f346961e`, `d16a55fc` | PR 9: `Deprecation`, `Sunset` 2027-03-31 och länk till kompatibilitetsstatus på tio äldre funktioner, med poster i `legacyApiCompatibility.json` |

### Verifiering

- Typkontroll (`tsc -p tsconfig.app.json`) gick igenom efter varje commit.
- ESLint ger inga fel i ändrade filer. De tre varningarna i `lib/integrations/apiAuth.ts` fanns sedan tidigare.
- Tester per steg:
  - PR 1: 815 tester i 50 Partner- och scopefiler. Det nya testet fallerar (32 av 32) mot den gamla koden.
  - PR 2: 79 tester.
  - PR 3: 469 tester. Det nya testet fallerar mot den gamla koden.
  - PR 4: 775 tester i 47 Partnerfiler.
  - PR 5: 322 tester.
  - PR 6: 363 tester.
  - PR 7: 96 tester.
  - PR 8: 1 812 tester i 165 filer med autentisering och admin.
  - PR 9: 1 789 tester i 121 filer.
- `node scripts/verify-openapi-release.cjs` gick igenom lokalt för 2026-12-10.1.
- `node scripts/check-public-api-contract.cjs` gick igenom, liksom `node scripts/check-api-compatibility.cjs` mot 2026-12-07.1.
- `npm run db:migrations:check` går igenom på alla fyra grenar.
- `npm run api:docs` går igenom. `scripts/check-api-documentation-version.cjs` krävde tidigare att
  `canonical.ts` avvisar path/body-skillnad. Kontrollen kräver nu i stället att kompatibilitetsvägarna
  inte läser eller skriver om request-kroppar, eftersom alla skrivande vägar är borttagna där.
- Lint: 0 fel. `typecheck:scripts` och `quality/mechanical/verify.sh` går igenom.

### Migrationen blev en körbok

En ny migrationsfil ändrar migrationssvansen. Då kräver `db:types:check` en ny kanonisk typfångst från
`staff-api-schema-capture.yml`, och den adoptionen skriver i Ediel DB01-profilfiler som ägs av
DB-producenten. Därför finns backfillen som körbok:
`quality/audits/api-yta-granskning-2026-12-14/partner-read-scopes-backfill.sql`. DB-ägaren kör den en
gång per miljö efter merge av PR #1468. Fram till dess saknar befintliga partnernycklar de nya
läsrättigheterna och får `403` på läsningar. Alternativt sparar en admin om nyckelns behörigheter.
- Hela testsviten (2 279 filer) har inte körts i en följd.

### Inte genomfört, med orsak

| Del | Orsak |
|---|---|
| PR 5: 80 OpenAPI-routefiler blir en dynamisk route | `scripts/gridex-website-quote-integrity-regression.mjs` kräver en `route.ts` per aktuell release, och skriptet är hashbundet i Ediel-workflowen `staff-api-schema-capture.yml` |
| PR 5: ta bort releaser ur specarnas `paths`, saknade specar i manifestet, 410 för gamla releaser | Kräver en ny specrelease. Manifestets schema har `additionalProperties: false` och `const`-versioner. Det är release-producentens uppgift. 410 är en beteendeändring och hör hemma i fas 4 |
| PR 6: ett språk, taggar i specarna | Språkvalet är ett produktbeslut. Taggar kräver en ny specrelease |
| PR 10: borttag efter sunset | Väntar till efter 2027-03-31. Gravstenen `public/energy-area` refereras av Ediel-bevis och regressionsskript |
| PR 11: gemensam route-pipeline | Strukturell refaktor utan verifierat fel. Bör göras separat, route för route |
| PR 12: DB-konsolidering | Kräver ägarens bekräftelse (avsnitt 2b) |
| PR 13: flytta fyra moduler till `lib/auth` | Ediel-källfångster i `quality/audits/ediel-masterplan-v2/**` binder deras sökvägar |
| PR 14: cron-namn | `vercel.json` innehåller även Ediel-jobb och är en delad fil |

### Nya fynd under genomförandet

- **RLS (medel, bekräftad i `supabase/schema.sql`):** policyn `gridex_perf_authenticated_select_v1`
  på `company_capabilities` har `USING (true)` för `authenticated`. Varje inloggad användare kan
  läsa alla företags flaggor och `configuration` (bland annat `api_client_id`). Rättning: begränsa
  policyn till `gridex_user_is_platform_admin() or gridex_can_read_company(company_id)`, som i den
  ursprungliga policyn. Ingen ändring är gjord, eftersom den rör den delade schemafilen.
- `__tests__/poa-validity-boundary.test.ts` testade fullmaktsgränsen genom `canonical.ts`, som inte
  kan nås. Testet går nu genom den publika `simple`-handlaren.
