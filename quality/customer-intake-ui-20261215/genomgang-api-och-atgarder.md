# Genomgång: API-rutter och serveråtgärder (endast läsning)

Commit: `85bddf6a2`. Ingen fil i repot har ändrats.

**Omfång:** 64 icke-OpenAPI-rutter under `app/api/v1/**`. De ungefär 80 OpenAPI-rutterna är statiska dokument utan scope. Dessutom 6 rutter under `app/api/admin`, 4 under `platform`, 3 under `webhooks`, 1 under `partner`, 1 under `public`, 15 under `cron` och 33 under `internal` (utom Ediel). Slutligen 82 filer med `'use server'` under `app/admin` (utom `app/admin/ediel`) och `app/portal`.

**Metod:** Jag jämförde scope i rutterna mot `lib/api/publicRouteRegistry.ts`, med en heuristik plus manuell läsning. Sedan följde jag varje misstänkt fynd hela vägen: guard → val av bolag → fråga eller RPC → svar.

---

## Bekräftade fynd

### F1 – Hög: tenant-roll kan importera och låsa global spotprisavräkning
- **Belägg:** `app/api/internal/spot/import-month/route.ts:14,18,39` och `app/api/internal/spot/lock-month/route.ts:35,40,59`. Båda kräver bara `requireAdminApiAccess(['pricing.write'])` plus att användaren har *något* operativt bolag. Bolags-id används sedan inte alls.
- **Kontrast:** samma import via `app/api/platform/energy/import/spot-prices/route.ts:25` kräver `requirePlatformAdminActionAccess()`. Settlement-cron säger uttryckligen att spotpris är "global marknadsdata per elområde". Tabellen `spot_price_monthly_summaries` har ingen `company_id`. RPC:n `gridex_lock_spot_price_month` (`supabase/migrations/20260724120000_…sql:136–192`) låser raden för alla tenants och skriver `market_price.period.locked`.
- **Scenario:** En prisansvarig hos bolag A (`pricing.write` finns hos `company_admin`, `pricing_manager` m.fl., se `lib/admin/accessModel.ts`) anropar `POST /api/internal/spot/lock-month` med `{billing_month, price_area}`. Månaden blir oföränderligt faktureringsunderlag för alla bolag. Det sker före plattformens egen granskning och korrigeringsfönster. `import-month` låter samma roll starta globala hämtningar från leverantören. `provider` tas dessutom fritt från body (rad 46).
- **Ingen anropare i UI:** jag hittade inga referenser utanför `app/api`. Rutterna är alltså direkt-API.
- **Åtgärd:** byt till `requirePlatformAdminActionAccess()`, eller till `requireAdminApiAccess` plus kontroll av `guard.isPlatformAdmin`. Ta bort `provider` från body eller vitlista det. Lägg till ett test som visar att en tenant med `pricing.write` får 403.

### F2 – Hög: läsroller i kundportalen kan registrera ånger (legal händelse), och utan att aktören loggas
- **Belägg:** `app/portal/avtal/actions.ts:14–15` skickar `context.customerIds`, det vill säga alla kopplade kunder oavsett kontoroll. `lib/customer-legal/portalWithdrawal.ts:25` kontrollerar bara `customerIds.includes`, och rad 36 skickar `actorUserId: null`.
- **Kontrast:** `getCustomerPortalContext` (`lib/customer-portal/db.ts:207–210`) räknar fram `requestResponseCustomerIds`, som bara innehåller `role === 'owner'` och `status === 'active'`. Den mängden används för flytt (`app/portal/anlaggningar/moveOutAccess.ts:13`) och för riktade förfrågningar (`lib/customer-portal/targetedRequest.ts:10–20`). Kontorollerna är `owner | billing | viewer` (`lib/customer-portal/types.ts`). Knappen visas för alla (`app/portal/avtal/page.tsx:189–190`).
- **Scenario:** En person med `viewer`- eller `billing`-konto på en kund trycker "Ångra". Då skapas `customer_legal_records.kind='withdrawal_request'` med ett kvitto "inom fristen", och personalflödet startar. Revisionsloggen visar inte vilken inloggad användare som begärde ångern. Upprepade tryck skapar flera poster, eftersom det saknas idempotens/attempt-id (jämför `intent_id` i flytt och komplettering).
- **Åtgärd:** kräv `context.requestResponseCustomerIds.includes(contract.customer_id)`. Skicka `user.id` och session (som i `submitPortalMoveOutAction`) och spara det som aktör. Lägg till ett attempt-id för idempotens. Dölj knappen för roller som inte är ägare.

### F3 – Medel: åtgärder med `requireCompanyScopedActionAccess` stänger ute operativa roller som har rätt behörighet
- **Belägg:** `lib/admin/guards.ts:320–343` kräver att medlemsrollen finns i `COMPANY_ADMIN_MEMBERSHIP_ROLES` (`owner/admin/company_admin/company_owner/tenant_admin/bolagsansvarig`, rad 60–67). Det gäller även när RBAC-behörigheten finns. Medlemsrollerna `operations`, `support` och `member` finns i `lib/tenant/companyUserRoles.ts:18–20`.
- **Påverkade åtgärder (sidorna visas för dessa roller):**
  - `app/admin/controltower/actions.ts:69`: `CONTROL_TOWER_ROW_ACCESS` = `cases.write`/`metering.write`/…
  - `app/admin/website-applications/actions.ts:201,1175`: `customers.write`/`switching.write`/…. Sidan släpper in användare med `customers.read`.
  - `app/admin/billing/import/actions.ts:34`, `lib/billing/consolidatedInvoiceAdmin.ts:129`, `lib/billing/consolidatedInvoiceFileAdmin.ts:19`: `billing_underlay.export`
  - `app/admin/customers/duplicates/actions.ts:56`: `customers.write`
- **Scenario:** En handläggare med medlemsrollen `operations` och RBAC-rollen `operations_agent` (`cases.write`) öppnar Control Tower och trycker "markera hanterad". Hon får felet "Du saknar aktiv ändringsbehörighet för valt bolag." Samma sak gäller för webbansökningar, konsoliderad faktura och dubblettsammanslagning.
- **Redan känt men obeslutat:** `quality/audits/ediel-masterplan-v2/e035-source-ledger/ediel-case-view-preflight-20260923.md:18` ("decide deliberately if that would exclude legitimate cases.write operations agents").
- **Åtgärd:** ge guarden ett läge som bara kräver aktivt skrivbart medlemskap (`COMPANY_READ_MEMBERSHIP_ROLES` exklusive `viewer`) plus RBAC-kravet, och reservera admin-medlemskap för admin-åtgärder.

### F4 – Medel: Partner-API:t räknas alltid som "expensive", så kunden får en tiondel av sin konfigurerade gräns
- **Belägg:** `lib/integrations/apiAuth.ts:408` anropar `publicRouteCost(method, pathname)`. `lib/api/publicRouteRegistry.ts:242–245` ger `expensive` (10) för varje sökväg som inte finns i registret, och där finns inga `/api/partner/v1/**`-sökvägar. SQL:en (`supabase/migrations/20260809182318_…sql:13`) sätter gränsen till `floor(rate_limit_per_minute / cost)`.
- **Scenario:** En partnerklient konfigurerad för 120 anrop per minut får 429 redan efter 12 läsningar per minut på varje partnerväg. `POST /api/partner/v1/webhooks/subscriptions` autentiseras dessutom två gånger med olika scopekrav: först i preflight (`app/api/partner/v1/[[...path]]/route.ts:31`), sedan i handlern. Cachen är nyckelad per scope (`apiAuth.ts:520–530`), så samma anrop debiteras två gånger.
- **Åtgärd:** lägg in partnerrutterna i registret med rätt `rateLimitClass`, eller ett eget kostnadsregister för partner. Låt preflight återanvända handlerns scopekrav.

### F5 – Låg: rå databastext läcker i 403-svar från admin-API:t
- **Belägg:** `lib/tenant/entityGuards.ts:65` kastar PostgrestError (som ärver `Error`). `lib/admin/apiGuards.ts:107–115` (`apiErrorResponse`) returnerar `error.message` oförändrat. Anropas från `app/api/admin/customer-documents/relations/route.ts:31` och `app/api/admin/customer-switch-form-options/route.ts:44`.
- **Scenario:** `GET /api/admin/customer-documents/relations?customerId=abc` ger 403 `{"error":"invalid input syntax for type uuid: \"abc\""}`.
- **Åtgärd:** validera uuid före uppslaget. Låt `apiErrorResponse` bara släppa igenom kända svenska meddelanden och skicka allt annat via `internalApiError`.

### F6 – Låg: rå text från leverantören läcker i providerstatus
- **Belägg:** `app/api/internal/invoices/[id]/provider-status/route.ts:14–17,58`. `plainSettled` returnerar `reason.message`, och `lib/integrations/billing/capway/client.ts:89–97,110` bygger meddelandet av Capways `detail`/`title` eller hela svarstexten.
- **Scenario:** När `getPurchase`/`getRecourse` misslyckas får en användare med `billing_underlay.read` se Capways råa felsvar, eventuellt med interna id:n eller URL:er, i ett 200-svar.
- **Åtgärd:** returnera bara `{status:'rejected', code}` (`httpStatus`/`kind`) och logga detaljerna på servern.

### F7 – Låg: rått felmeddelande visas i flash-meddelanden efter serveråtgärder
- **Belägg:** `app/admin/controltower/actions.ts:46,59,77` (`done('error', error.message)`) och `app/admin/contracts/villkorsandring/actions.ts:37–38`. Postgres- och RPC-text från `resolveBatch2CQueueItem` och `registerTermsChangeNotice` hamnar i URL:en och på sidan.
- **Åtgärd:** visa bara meddelanden från egna feltyper. Använd en generisk text och logga resten.

---

## Misstänkta men obekräftade
- **S1:** `/api/admin/customer-switch-form-options` returnerar okodat `personal_number`/`org_number` till den som har `customers.read` **eller** `switching.read`. Staff-API:t maskerar identitetsnummer. Jag har inte verifierat om formuläret kräver hela numret.
- **S2:** `/api/admin/customer-documents/relations` kräver `customers.read` ELLER `poa.read` (en array tolkas som anyOf, `apiGuards.ts` `normalizeRequirement`). Den returnerar `audit_logs select('*')` och bytesärenden. En användare med bara `poa.read` kan alltså se mer än fullmakter.
- **S3:** Portalens komplettering (`app/portal/komplettera/actions.ts:48`) och RPC:n `gridex_submit_portal_completion_v1` (`supabase/migrations/20261123222100_…sql:96–100`) tillåter alla kontoroller, även `viewer`, att skicka `contact_update`/`metering_point_update`. Jag har inte kunnat avgöra om det är avsiktligt (jämför F2).
- **S4:** `GET /api/internal/billing/period-locks` (rad 22–31) kräver ett *skrivbart* bolag för tenant-användare. Pausade bolag kan alltså inte läsa sin låsstatus. Det kan vara avsiktligt.
- **S5:** `POST /api/internal/billing/period-locks` med `action: unlock|reopen` kräver samma behörighet som låsning (`billing_underlay.export`). Det innebär att även `exported`/`closed` kan öppnas igen utan förhöjd behörighet.

## Falska positiva som jag har uteslutit
- Alla rutter under `cron` och `internal/*cron*` har tidskonstant kontroll av hemligheten och fail-closed när den saknas (`lib/automation/scheduledAuth.ts` och lokala `authorized()`). `force` i spot-cron kräver hemlighet först.
- `app/api/internal/z01-repair`: `company_id` tas från body men rutten kräver plattformsadmin. Det är acceptabelt.
- Scope i v1-rutterna stämmer mot registret för alla direkta rutter och för de delegerade staff-, support-, POA- och consumption-handlers. `legal-bundle` och `profile-update` använder anyOf enligt `scopeMode`. Idempotens finns där registret kräver den (`executeIdempotentPortalWrite`, `processWebsiteCustomerApplication`, events-POST, staff-handlers).
- `app/admin/customer-login/actions.ts`: behörigheten `users.write`/`tenants.invite` finns bara hos adminroller, och åtgärden har ett staket mot förväntat bolag.
- `lib/auth/externalStaffEnrollmentAdmin.ts:132–150` kräver explicit `users.write` även för plattformsadmin. Det är avsiktligt och testat i `__tests__/external-staff-enrollment-admin.test.ts:192–209`.
- Med form-bolag i `webhooks`, `gdpr`, `customer-cases`, `operations/retryOutbound` och `platform/go-live/edielGateActions.requeueEdielOutboundAction` matchas bolaget mot guardens valda bolag eller medlemskap. Variant av det kända fyndet i pricing-kanalen: `requireCompanyScopedActionAccess` kontrollerar behörigheten mot cookie-bolaget men kräver admin-medlemskap i målbolaget. Det rapporteras inte som nytt.
- `/api/public/energy-area` svarar 410 och är borttagen.
- Webhooks för billing, resend och manual-inbound har signaturverifiering. Manual-inbound löser bolaget från mailboxregistret, inte från body.
- Admin-mail-review-bilagor kräver plattformsadmin.

## Verifiering
Bara statisk läsning. Jag har inte kört några tester eller skrivit till databasen. Hjälpskriptet `(hjälpskript i sessionens tillfälliga mapp, inte sparat)` hittar serveråtgärder utan direkt guard och form-bolag. Varje träff följdes upp manuellt; de flesta "NOGUARD"-träffar delegerar till lokala guard-hjälpare.
