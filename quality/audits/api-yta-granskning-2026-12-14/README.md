# Granskning av API-ytan: minska, säkra, göra kompakt (2026-12-14)

Granskning utan kodändringar, gjord på `main` vid `e4ffc985`. Underlaget är källkod, migrationer,
OpenAPI-specar och route-registret. Ingen produktionsdatabas har lästs, inga tester har körts och
appen har inte startats. Varje påstående nedan är verifierat i koden om det inte står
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

## 3. Moduler: vad är kärna och vad är tillval

Hur avstängning fungerar i dag:

- Den enda brytaren är scopes per API-nyckel (`lib/integrations/apiClientScopes.ts`).
- `company_capabilities` har flaggor som `partner_api_enabled` och `customer_portal_enabled`
  (`supabase/migrations/20260801143000_canonical_multitenant_platform_hardening.sql:119-135`), men
  ingen läser dem. Funktionen `canonical_company_capability_enabled` anropas ingenstans, varken i SQL
  eller i TS.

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

## 7. Plan i små PR:er

Ordningen styrs av risk och nytta. Varje steg ska följa AGENTS.md: test först, två oberoende
slutgranskningar och migrationer endast framåt.

| # | PR | Påverkar externa integratörer? | Förutsättning |
|---|---|---|---|
| 1 | **Säkerhet:** egna partner-läs-scopes (4.1) och kravet `customer_support.write` på support-grenen i events (4.2) | Ja, partnerklienter behöver nya scopes. Migrera befintliga automatiskt | Lista berörda klienter i `integration_api_clients` |
| 2 | Partner: ta bort kod som inte kan nås (beteende oförändrat) | Nej | – |
| 3 | Mät användningen: `integration_api_requests` per route och klient de senaste 90 dagarna | Nej | **Kräver läsbehörighet mot produktion** |
| 4 | Dynamisk OpenAPI-route; releaser tas ur specarnas `paths`; manifestet rättas | Nej (samma URL:er) | – |
| 5 | Avveckla med Deprecation/Sunset och poster i `legacyApiCompatibility.json` för raderna i 5.2 och Partners plural-vägar | Ja, med sunset-period | Underlag från steg 3 |
| 6 | Modulbrytare i DB, auth-funktionen och OPS-UI (avsnitt 6.1) | Nej för befintliga (sätt nuvarande moduler som på) | Produktbeslut om standardvärden |
| 7 | Gemensam route-pipeline och registret som enda scope-källa | Nej | – |
| 8 | Konsolidera idempotens, logg och replay-skydd; städmigration | Nej | Kontroll av levande databas |
| 9 | Ta bort raderna i 5.2 efter sunset; gravstenen; städa cron-namnen | Ja, efter sunset | – |
| 10 | Utvecklarportalen: modulsidor (Kärna, Mina sidor, Support, Staff, Partner, Webhooks), ett språk, länkar till alla specar | Nej | – |

## 8. Inte gjort eller ej verifierat

- Ingen läsning av produktionsdatabasen. Användning per route, oanvända objekt i den levande
  databasen och antal konfigurerade klienter per modul är okända.
- Inga tester har körts. Påståenden om beteende bygger på läsning av koden.
- Kedjan "event-referens leder till Partner-uppslag" (4.1) är inte verifierad.
- Ediel-routes och interna OPS-routes har bara inventerats, inte granskats.
- Siffrorna i målläget är räknade från registret. Partners radbesparing är en uppskattning.
