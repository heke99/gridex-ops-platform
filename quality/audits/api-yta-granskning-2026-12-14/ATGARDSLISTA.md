# API och UI: allt som återstår att rätta

Överlämning till nästa agent, 2026-12-15. Underlaget finns i [README.md](README.md) i samma mapp
(granskning, plan och genomförande). Den här listan tar upp allt som **inte** är klart, punkt för
punkt, med filer och klart-kriterier.

## 0. Läs först: regler och vad som redan är gjort

### Regler som gäller varje punkt

- Följ `AGENTS.md`. Läs `.agent-memory/`-filerna som där anges innan du börjar.
- Rör inte Ediel: `docs/ediel/**`, `quality/audits/ediel-masterplan-v2/**`, `app/api/ediel/**`,
  `app/api/{admin,internal,cron}/ediel/**`, `lib/ediel/**`, `scripts/*ediel*`,
  `scripts/helpers/ediel*` och `__tests__/ediel*`.
- Rör inte `.github/workflows/**` eller `.agent-memory/masterplan-*`.
- Rör inte filer som ingår i öppna Codex-PR:er medan de är öppna. Kontrollera med
  `gh api repos/heke99/gridex-ops-platform/pulls/<n>/files` och läs senaste kommentarerna i #840.
  Ett känt exempel är `quality/assurance/two-tenant-fixtures.json`, som ingår i #1427.
- **En ny migration kräver DB-producenten.** En ny migrationsfil ändrar migrationssvansen. Då kräver
  `npm run db:types:check` en kanonisk typfångst från `staff-api-schema-capture.yml`, och den
  adoptionen skriver i Ediel DB01-filer. Varje punkt nedan som kräver migration är märkt
  **[DB-producent]**. Gör den punkten bara i samordning med den producenten, eller lägg SQL som
  körbok.
- Migrationer görs bara framåt. Applicerade migrationer skrivs aldrig om.
- Skriv test först. Varje effekt ska ha ett test som anropar koden, inte strängmatchar källfiler.
- En PR per punkt eller per liten grupp av punkter. Varje PR behöver två oberoende slutgranskare,
  och ingen mergar sin egen PR.
- **Bevisrader i tvåtenantsmatrisen.** `__tests__/two-tenant-matrix-manifest.test.ts` kräver att
  citerade rader (`fil:rad#kod`) ligger inom ±3 rader.
  - Om du lägger till kod ovanför en citerad rad i `lib/integrations/apiAuth.ts`,
    `lib/customer-portal/apiData.ts` eller någon annan citerad fil: lägg nya hjälpfunktioner sist
    i filen.
  - Alternativt uppdaterar du `quality/assurance/two-tenant-fixtures.json`, om ingen öppen PR rör
    den filen.
- **RBAC-granskningen.** `scripts/security-audit-rbac.mjs` kräver att varje fil under `app/admin/**`
  som använder `supabaseService` står i listan `reviewedServiceClientFiles`, med en kommentar om vad
  som har granskats.

### Redan gjort, i öppna PR:er (gör inte om)

| PR | Gren | Innehåll |
|---|---|---|
| #1468 | `claude/api-fas1-sakerhet` | Support via `/events` kräver `customer_support.write`. Partner-läsningar kräver sex `partner_*.read`. Fel vid skrivning till portalens åtkomstlogg loggas |
| #1469 | `claude/api-fas2-kontrakt` | `canonical.ts` minskad till tre vägar. Odokumenterade Partner-vägar svarar med `Deprecation`. `OPENAPI_RELEASED_AT` rättad. Utvecklarportalen visar Partners verkliga scopes |
| #1470 | `claude/api-fas3-moduler` | `lib/integrations/apiModules.ts` med 7 moduler. Kryssrutor per modul. Modulbrytare per företag via `company_capabilities` `api_module_<nyckel>` och `403 api_module_disabled`. Admin-panelen `CompanyApiModulesPanel` |
| #1471 | `claude/api-fas4-avveckling` | `Deprecation`, `Sunset` 2027-03-31 och länk till kompatibilitetsstatus på tio äldre funktioner |

PR:erna är staplade och mergas i ordningen #1468 → #1469 → #1470 → #1471.

## 1. Få de fyra PR:erna mergade

1. **Kör om CI som fallerat av miljöskäl.** `isolated (ediel-at-z05-supplier-native)`, `shard (3)`
   och `receipt` är röda på #1468, #1469 och #1470. Samma jobb är gröna på #1471, som innehåller
   all kod från de tre andra.
   - Klart när: alla obligatoriska kontroller är gröna på respektive PR-huvud.
2. **Uppdatera grenarna från `main`** innan merge. `main` har gått vidare, men det finns inga
   konflikter i dag.
3. **Två oberoende granskare per PR.** Ingen PR har granskning i dag.
4. **Kör backfillen för partner-scopes efter merge av #1468.** Körboken är
   `quality/audits/api-yta-granskning-2026-12-14/partner-read-scopes-backfill.sql`. DB-ägaren kör
   den en gång per miljö.
   - Fram till dess får befintliga nycklar med `customer_*`-scopes `403` på Partner-läsningar.
   - Klart när: körboken är körd i dev, staging och prod, och Partner-POA-läsningen fungerar igen.

## 2. Säkerhet

5. **RLS på `company_capabilities` (medel, bekräftad).** **[DB-producent]**
   - Policyn `gridex_perf_authenticated_select_v1` har `USING (true)` för `authenticated`. Alla
     inloggade kan läsa alla företags flaggor och `configuration`, bland annat `api_client_id`.
   - Rättning: en framåtmigration som begränsar policyn till
     `gridex_user_is_platform_admin() or gridex_can_read_company(company_id)`.
   - Klart när: ett native-test visar att en användare i företag A inte kan läsa rader för
     företag B, och att plattformsadmin kan läsa alla.
6. **Assertion som standard för nya tenanter (designrisk 4.4).**
   - Utan assertion-krav räcker kundnummer eller e-post för portalens GET-routes. En läckt nyckel
     ger då åtkomst till alla kunder i organisationen.
   - Filer: `lib/customer-portal/externalApi.ts`, `lib/customer-portal/customerAssertion.ts`, och
     flödet där nya företag skapas.
   - UI: visa assertion-kravet som förvalt och tydligt markerat i företagets API-inställningar
     (`app/admin/companies/[id]/TenantPlatformControls.tsx`).
   - Klart när: nya företag får assertion-krav, befintliga påverkas inte, och testerna täcker båda
     fallen.
7. **Lint-regel mot direkt service-klient i publika API:er (4.5).**
   - `app/api/v1/**` och `lib/partner-api/**` ska inte importera `supabaseService` direkt, utan gå
     via `tenantDb(companyId)` (`lib/supabase/tenantDb.ts`).
   - Inför regeln som en ratchet med dagens undantag listade, så att listan bara kan krympa.
   - Klart när: `npm run lint` fallerar på en ny direktimport.
8. **Ta reda på varför portalens åtkomstlogg är tom.**
   - Fel syns nu i loggen som `[portal-access-log] write failed {route, action, code}` (#1468).
   - Läs serverloggen efter deploy, rätta orsaken och lägg ett test för den.
   - Klart när: `customer_portal_api_access_logs` får rader vid läsningar i Mina sidor.
9. **Verifiera kedjan från event-referens till Partner-uppslag (4.1, ej verifierad).**
   - Undersök om `customer_reference` i event-payloads (`lib/integrations/webhooks.ts:213-250`)
     är samma värde som kolumnen som Partner-uppslaget använder.
   - Om ja: dokumentera att Partner-läsning bara är skyddad av scopes, vilket #1468 nu kräver.

## 3. Moduler: backend och UI

10. **Fältet `module` på varje rad i `lib/api/publicRouteRegistry.ts`.** Det finns inte i dag.
    - Modulspärren slår i dag upp modulen via scopes (`lib/integrations/apiModuleGate.ts`).
      Låt registret ange modulen direkt och testa att varje affärsrad har exakt en modul.
    - Klart när: ett test fallerar om en ny registerrad saknar modul.
11. **Visa företagets avstängda moduler i formuläret för API-nycklar.**
    - Fil: `app/admin/platform/api-clients/CreateApiClientForm.tsx`, och även
      `app/admin/companies/[id]/TenantPlatformControls.tsx`.
    - När en modul är avstängd för företaget: grå ut den eller visa "avstängd för företaget",
      eftersom nyckeln ändå skulle få `403`.
12. **Förval av moduler när ett företag skapas.** **Beslut A (2026-12-16):** nya företag får
    `website`, `customer_portal` och `events` påslagna. `customer_support`, `staff`, `partner` och
    `diagnostics` är avstängda tills företaget ber om dem. Befintliga företag påverkas inte.
    - Genomförande: när ett företag skapas skrivs rader med `enabled=false` för de fyra
      tillvalsmodulerna. Ingen rad betyder fortfarande att modulen är på, så befintliga företag
      ändras inte.
13. **Visa modulstatus på företagsöversikten.** Ett märke per modul (på/av) på
    `app/admin/companies/[id]`, så att support ser varför en tenant får `api_module_disabled`.
14. **Felsidan för `api_module_disabled` i utvecklarportalen.**
    - Lägg till felkoden i dokumentationen (`app/developers/**`).
    - Visa vilken modul som ska slås på och var det görs.
15. **Modulbrytaren i databasen (om tabellen inte räcker).** **[DB-producent]**
    - I dag lagras brytaren i `company_capabilities`. Om ni vill ha en egen tabell
      `company_api_modules(company_id, module, enabled)` med RLS, eller låta
      `authenticate_integration_request_v1` kontrollera modulen i SQL, krävs en migration.
    - Punkt 5 (RLS) måste vara klar först.

## 4. Utvecklarportal och OpenAPI (UI)

16. **Ett språk i utvecklarportalen.** **Beslut A (2026-12-16):** svenska, utom tekniska namn som
    skrivs i kod. Filer: `app/developers/**` och `components/developers/**`.
17. **En sida per modul.** Varje modul i `lib/integrations/apiModules.ts` får en egen sida med
    routes, scopes, förval eller tillval, och felkoder.
18. **Länka alla specar från utvecklarportalen.** Det gäller POA-arkiv, staff-onboarding,
    förbrukning och Partner. Staff-kortet finns redan (#1469).
19. **Visa avvecklingar i utvecklarportalen.** Lista innehållet i
    `/api/v1/openapi/legacy-compatibility.json`: funktion, ersättare och sunset 2027-03-31.
20. **Ny OpenAPI-release (release-producentens uppgift).** Gör inte detta utan release-producenten.
    - Ta bort dokumentnedladdningarna ur specarnas `paths` (cirka 32 % av Website-specen).
    - Lägg till de specar som saknas i manifestet (POA-arkiv, staff-onboarding, förbrukning,
      Partner).
    - Lägg till taggar per modul i specarna.
    - Manifestets schema har `additionalProperties: false` och `const`-versioner, så detta kräver
      en ny release.
21. **En dynamisk OpenAPI-route i stället för 80 filer.** Blockerad i dag.
    - `scripts/gridex-website-quote-integrity-regression.mjs` kräver en `route.ts` per release, och
      skriptet är hashbundet i Ediel-workflowen `staff-api-schema-capture.yml`.
    - Kräver samordning med Ediel-ägaren.
22. **410 för releaser äldre än `2026-10-02.3`** (18 releaser, 36 filer), med hänvisning till
    manifestet. Det är en beteendeändring och hör hemma i en release.

## 5. Avveckling efter sunset 2027-03-31

23. **Kontakta de som fortfarande anropar avvecklade routes.**
    - Under de senaste 90 dagarna: `GET /customer/sites` 12 anrop, `GET /customer/metering-values`
      2, gamla POA-listan 3 och `notifications` 2.
    - Ersättarna är `/customer/consumption/*` och `/customer/powers-of-attorney/evidence`.
24. **Ta bort de avvecklade routes efter sunset.**
    - Gäller `/contracts`, `website/switch-status`, `website/customer-events`, GET
      `customer/portal-bundle`, `metering-values`, `sites`, gamla POA-listan, `notifications` med
      `notifications/read`, och Partners plural-vägar.
    - Ta också bort deras poster i `lib/integrations/legacyApiCompatibility.json`.
25. **Gravstenen `app/api/public/energy-area` (svarar 410).** Den refereras av Ediel-bevis och
    regressionsskript. Ta bort den bara i samordning med Ediel-ägaren.
26. **Kundnotiser.** **Beslut A (2026-12-16): ta bort.**
    - Gäller notislistan via API:t: `/api/v1/customer/notifications`, `/notifications/read` och
      notisdelen i `portal-bundle`. Vägarna tas bort efter sunset (punkt 24).
    - Tabellen `customer_notifications` tas bort i databaskön.
    - Berörs inte: e-post- och lagkravsnotiser i `lib/customer-notifications/**`, bland annat
      information vid anvisat avtal. De ska finnas kvar.

## 6. Intern förenkling

27. **Gemensam route-pipeline `defineIntegrationRoute(operationId, handler)`.**
    - Registret blir enda källan för scopes, idempotens, rate-klass och modul.
    - Börja med webbplatsens 12 routes (2 670 rader). Gör en route per PR.
28. **En enda källa för scopes.**
    - Scopes står i dag på 4–5 ställen:
      - registret
      - varje route
      - OpenAPI `x-required-scopes`
      - SQL-regexen för Staff i
        `supabase/migrations/20261005101527_staff_independent_onboarding_authority.sql:151-168`
      - expansionen i både TS och SQL
    - Lägg till ett CI-test som jämför registret, specarna, route-filerna och SQL.
    - En ändring av SQL-regexen kräver migration: **[DB-producent]**.
29. **En idempotenstabell för API-skrivningar.** **[DB-producent]**
    - Generalisera `customer_portal_write_idempotency` till `api_write_idempotency` och flytta
      `website/quote` dit.
30. **En helper för replay-skydd (jti)** för kund- och staff-tabellerna. Staff-tabellen skrivs från
    4 ställen.
31. **Städmigration av DB-objekt som ingen kod använder.** **[DB-producent]** **Beslut A
    (2026-12-16):** objekten får tas bort, men först efter kontroll i alla miljöer (punkt 36), och
    datan sparas undan först. Punkten ligger sist i databaskön.
    - Tabeller: `integration_api_permission_groups` och `integration_api_client_profiles`.
    - Vyer: `gridex_api_client_permission_summary_v` och `integration_legacy_api_key_sunset_v`.
    - Funktioner: `gridex_consume_api_rate_limit`, `authenticate_provisioning_smoke_request_v1`,
      `gridex_list_webhook_delivery_business_v1`, `gridex_list_webhook_subscription_business_v1` och
      `canonical_company_capability_enabled`.
    - Kontrollera mot den levande databasen och `pg_depend` innan något tas bort.
32. **Ett Partner-lager i stället för fyra** (`lib/partner-api/{business,simple,canonical,core}.ts`,
    3 819 rader). Gör det efter #1471, när plural-vägarna har tagits bort.
33. **Flytta fyra moduler från `lib/staff-api` till `lib/auth`**: `tenantAuth`,
    `identityAuthority`, `storageTarget` och `onboardingContract`. Blockerad: Ediel-källfångster
    binder deras sökvägar.
34. **Enhetliga cron-namn under `/api/cron/*`** för jobb som inte hör till Ediel. `vercel.json`
    delas med Ediel-jobb.
35. **Valfritt, om Staff-API:t saknar kunder:**
    - slå ihop `messages`, `notes` och `phone-interactions` till
      `POST /staff/cases/{ref}/entries`
    - slå ihop `status` och `assignee` till `PATCH /staff/cases/{ref}`

## 7. Ej verifierat, att kontrollera

36. Användningsdata kommer bara från `gridex-ops-dev`. Läs staging och pilotprojekten innan något
    tas bort.
37. Antalet konfigurerade Staff-klienter i dag (det dokumenterade läget 2026-10-14 var 0).
38. Ediel-routes och interna OPS-routes är bara inventerade, inte granskade.

## Ägarbeslut och samordning (2026-12-16)

Besluten nedan kom via UI- och rollsessionen (`session_01UHTg8MSscuPNfKUsM4rnB5`). Inget arbete
startas förrän ägaren säger start.

- Punkt 12, 16, 26 och 31: beslut A, se respektive punkt.
- Nycklar med partner-scopes och påslag av partnermodulen stannar hos plattformsadmin. Inget byggs
  för rollerna `partner_manager` eller `partner_api_user`.
- **Databaskö** hos DB-producenten, efter Codex DB176 (`20261216000709`–`722`), en migration i
  taget och med tidsnummer efter den senaste i main:
  1. punkt 5 (RLS på `company_capabilities`)
  2. UI-spårets revisionslogg (`20261216500000`)
  3. UI-spårets rollrättigheter
  4. punkt 15, 28, 29 och 31
- Kontrollsummelistorna (`scripts/migration-history-manifest*.additions.json`) får nya rader först
  efter DB176.
- **Röd zon för både API- och UI-spåret:** Ediel-listan i avsnitt 0, plus:
  - `lib/inbound-mail/**` och `lib/time/**`
  - `lib/customer-legal/obligations.ts`
  - `lib/billing/invoiceApprovedDispatch.ts` och `lib/billing/underlayIntervals.ts`
  - `app/admin/companies/actions.ts`
  - `__tests__/helpers/**`
  - `vercel.json`
  - databasbilden
- UI-spårets gemensamma plan finns i `quality/customer-intake-ui-20261215/plan-ui-och-api.md` på
  grenen `claude/happy-albattani-uq13mu`.

## Föreslagen ordning

1. Punkt 1–4 (merge och backfill).
2. Punkt 7, 8, 10, 11, 13, 14, 17, 18 och 19. Dessa är bara kod eller UI och kräver ingen
   migration eller release.
3. Punkt 12, 16 och 26 enligt ägarens beslut A (2026-12-16).
4. Punkt 5, 15, 28, 29 och 31 tillsammans med DB-producenten.
5. Punkt 20–22 tillsammans med release-producenten, och punkt 25 och 33 med Ediel-ägaren.
6. Punkt 23–24 och 32 efter 2027-03-31.
