# Releasenoteringar: OPS integrerade uppföljningar (2026-12-02)

**Status:** utkast. Underlag: PR #1283 (draft), head `930f1bf72fdedc3023e73770049cb25b93c71d2e`, bas `codex/gridex-billing-followups-20261130`. Ändringar i `441366e5..HEAD`. Verifierat mot kod, migrationer och tester i samma head.

## Driftnoteringar

- 63 nya migrationsfiler ingår i intervallet. Migrationen `20261202030002_inbound_email_business_ref_unique_includes_sha.sql` skapar unika index **utan `CONCURRENTLY`**. Skrivningar mot `inbound_email_messages` blockeras under indexbygget.
- Nya behörighetsmigrationer: `20261202170100`, `20261202170200` och `20261202190000` (`customers.move_out.register`). Nordfin-nummer: `20261202170010`. SMTP-omtag: `20261202080010`.
- Beroenden: `ws` 8.23.1 och `node-forge` 1.4.4 (`package-lock.json`). Undantaget för GHSA-86w9 är borttaget ur `scripts/dependency-audit-exceptions.json`.

## Fakturering

- **Export-center, nedladdning:** kräver behörigheten `billing_underlay.export` och ett valt bolag, även för plattformsadministratörer. `billing_underlay.read` räcker inte längre. Saknad behörighet ger 403 `Saknar behörighet.`. Inget valt bolag ger 403 `Välj ett bolag.`. Ofullständig körning ger 409 utan fil. Valideringsfel på en exportrad ger 422 utan fil. Körning som tillhör ett annat bolag ger 404.
- **Avrundning av fakturabelopp** (`docs/billing/rounding-policy.md`):
  - Exakt decimalaritmetik. Radnettot avrundas en gång, halva bort från noll.
  - Moms beräknas per momssats på summan av de avrundade radnettona. Brutto = netto + moms.
  - Samma beräkning gäller förhandsvisning, fakturering och omdebitering. PDF, export och portal visar sparade belopp.
  - Hel kredit speglar originalfakturan exakt. Utfärdade fakturor räknas inte om.
  - Facit: 100,015 + 0,015 kr vid 25 % ger 100,04 + 25,01 = 125,05 kr (`__tests__/invoice-rounding-nordfin-e2e.test.ts`).
- **Nordfin, enkelfakturor:** får ett lagrat fakturanummer från bolagets kvalificerade interna nummerserie innan filen skapas (`gridex_issue_nordfin_invoice_numbers_v1`). Saknas kvalificerad serie stoppas filen med `nordfin_invoice_number_required`, och ingenting skrivs. Nummerserie skapas inte automatiskt.
- **OPS-1811-10, konkurrerande utkast:**
  - Ett oskickat utkast på annan fakturaväg (leverantör eller miljö) för samma underlag visas som konkurrerande utkast i granskningen. Det första (äkta) utkastet döljs inte.
  - Vid godkännande kontrolleras utkastet igen. Utkast med okänd väg (NULL i leverantör eller miljö) konkurrerar och utesluts från godkännandet.
  - Öppet: för NULL-väg-utkast i granskningslistan finns ingen bevisad konkurrenskontroll (se Kända begränsningar).
- **OPS-1811B-17, fast pris efter bindningstiden:** ett fast pris används inte efter bindningstidens slut. En senare prisversion gäller. Finns ingen, ger underlaget varningen `fixed_price_binding_ended` och handläggaren granskar.
- **0 kWh-intervall utan spotpris (OPS-1811C-02):** om ett 0 kWh-intervall saknar spotpris bredvid ett prissatt intervall misslyckas körningen med felet `Spotpris saknas för mätintervallet … (0 kWh).` Rena 0 kWh-underlag är oförändrade.

## Kund och utflytt (K23)

- Kunden anmäler utflytt själv i portalen (`/portal/anlaggningar`) eller via kund-API:t (`/api/v1/customer/move-out`).
- I OPS registrerar bara användare med både `masterdata.write` och `customers.move_out.register`. Behörigheten ges till `operations_manager`, `operations_agent`, `super_admin`, `company_admin` och `admin`. Övriga roller, till exempel `customer_service_agent`, får den inte.
- Om en aktiv utflyttsanmälan redan finns återanvänds den i stället för en ny försöksrad.

## Kommunikation

- **E01/K15, svarsadress:** plattformens kontaktadress används aldrig som kundens kontaktväg. Saknar bolaget egen kontaktadress sätts ingen svarsadress. Miljövariablerna `PLATFORM_FALLBACK_REPLY_TO` och `DEFAULT_REPLY_TO` används inte längre.

## Ediel

- **SMTP-utgående:**
  - SMTP 4xx är ett tillfälligt avslag. Meddelandet köas om med backoff (1 minut × 2^(n−1), högst 1 timme). Efter 5 avslag blir det `failed`.
  - SMTP 5xx blir `failed`.
  - Okänt utfall blir `delivery_uncertain`.
- **Verifierat transportutfall med misslyckad lokal uppföljning:** utfallet `transport_verified_local_followup_failed` skapar en avstämningsuppgift (`ediel_outbox_reconciliation`). Meddelandet skickas inte om automatiskt.
- **ACK-myndighet:** kvitton med status `accepted` räknas som besvarade.
- **Negativt kvitto och ACK-konflikter:** uppgiften kopplas till kunden när kunden är känd. Annars går den till bolagsnivå för granskning.
- **Felaktig MIME:** meddelanden med felaktig MIME-struktur hamnar i karantän (`mime_structure_quarantine`) utan affärseffekt.
- **Klientdeadline för skrivande RPC:er:** 10 sekunder (`SERVER_BOUNDED_WRITE_RPC_DEADLINE_MS`).

## API

- **Staff API, dokumentation 2026-12-01.2:** `https://app.gridex.se/api/v1/openapi/2026-12-01.2/staff-v1.json`.
- **Kundlista, `has_more`:** fältet finns i varje standardsida. Standardsidan behåller `total` och `total_pages`. Med `include_total=false` returneras `page`, `page_size` och `has_more`, utan `total` och `total_pages`.
- **Legacy-headern `x-api-key`:** stöds till och med 2027-03-31T23:59:59Z. Nya integrationer använder `Authorization: Bearer`.

## Kända begränsningar och öppna punkter

- Sju faktureringsfall är inte bevisade: TERM01.05, TERM03.05, OPS-1711-73, OPS-1811B-12, OPS-1811B-15, OPS-1811B-16 och OPS-1811C-13.
- Kreditflödet för enkelfakturor är inte aktiverat.
- NULL-väg-utkast i granskningslistan är inte bevisade som konkurrerande (inget test i granskningsvägen). Godkännandet utesluter dem.
- Tidsgränserna på 2 sekunder för de inspelade stegen är oförändrade.
- Produktionsobjekt som bara finns i produktion och inte i repot reproduceras inte av replay.
