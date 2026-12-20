# Djupgranskning av Codex arbete: Ediel och öppna PR:er (2026-12-20)

**Omfång:**
- Granskat intervall på main: `056040508d..048577ec46`.
- Det motsvarar PR #1567 och #1571 samt #1572–1578, #1580, #1581 och #1583. Det är 637+ filer.
- Dessutom de 112 öppna PR:erna.

**Metod:**
- Sju oberoende läsgranskare: UTILTS, OPS, INBOUND, DB, RULES, TRANSPORT och OPENPR.
- Ingen kod har ändrats och inga databaser har skrivits.
- Samordnaren har själv kontrollerat fynden med hög allvarsgrad och två av de medelallvarliga, med läsfrågor mot ops-dev och kodläsning.

**Status:** granskning klar. Inga rättningar är gjorda; pausen gäller.

## Sammanfattning

- **Ingen granskare hittade meddelanden som skickas till fel mottagare eller fel bolag i Ediel-koden.** De flesta ändringarna skärper kontroller så att systemet stoppar i stället för att skicka.
- **De allvarligaste problemen ligger utanför Ediel-logiken:**
  - main saknar grenskydd;
  - två brister i bolagsisolering, som redan har färdiga rättningar i öppna PR:er (#1468 och #1525) som ingen har granskat.
- **Ett schemafel på ops-dev** gör att en redan mergad migration kommer att stoppa när den körs där.
- **Ingen av de tio mergade PR:erna har en mänsklig granskning.** #1571 var 625 filer och drygt 54 000 rader.

## Fynd efter allvarsgrad

Förklaring av märkningen:
- **BEKRÄFTAT:** visat i kod eller data.
- **TROLIGT:** stark indikation, men någon länk är ej verifierad.
- **(S):** samordnaren har kontrollerat fyndet själv.

### Hög

| ID | Status | Fynd | Rättning |
|---|---|---|---|
| OPENPR-1 | BEKRÄFTAT (S) | main har inget grenskydd. `GET /branches/main` ger `protected:false`, och regel-API:t ger `[]`. Vilken PR som helst kan mergas med ett klick, även #1537 med 30 röda jobb. | Kräv pr-certificate, båda migrationsreplays, verify och en godkännande granskning. Det är ägarens beslut. |
| OPENPR-2 | Vägen BEKRÄFTAD (S), exponering TROLIG | En Mina sidor-nyckel (profilerna `customer_portal`/`tenant_website`) kan läsa vilken kund som helst inom bolaget via partner-API:t: profil, fakturor, PDF, mätvärden och fullmakt. Uppslaget sker bara på bolag + `customer_reference` (`lib/partner-api/core.ts:287-296`, `:845`). Läckan går inte mellan bolag. Referenserna är slumpade, men `events.read` kan exponera dem. | Öppen PR #1468: ren, grön (43/0), ogranskad. Kör dess scope-backfill och merga sedan. |
| OPENPR-3 | BEKRÄFTAT (S) | Manuell kundregistrering kan hamna under fel bolag. `guardNewManualIntake` returnerar innan formulärets bolag jämförs när `GRIDEX_MANUAL_INTAKE_*` inte är satt (`lib/customers/manualIntakeDestination.ts:45`). Byter man bolag i en annan flik skapas kunden under det nya bolaget. Massimport påverkas på samma sätt. | Öppen PR #1525: 42 gröna kontroller, en orelaterad röd, ogranskad. |

### Medel

| ID | Status | Fynd | Ägare för rättning |
|---|---|---|---|
| DB-1 + schemaavvikelse | BEKRÄFTAT (S) | På ops-dev är `customer_contracts.starts_at`, `ends_at` och `termination_notice_date` av typen `timestamptz`; i repots schema är de `date` (`schema.sql:6985`). Migration `20261219000200` gör `(ct.ends_at + 1)` i en `LANGUAGE sql`-funktion, så den stoppar på ops-dev och 000300–000600 körs inte. Ingen av dem är körd där än, och inget avtal på ops-dev har värden i fälten, så ingen data är skadad. PGlite-testerna bygger från migrationerna och ser `date`, så de kan inte fånga felet. | Codex (migrationen), och ett ägarbeslut om att rätta typerna på ops-dev med en framåtmigration. |
| TRANSPORT-5 | BEKRÄFTAT (S) | En Z03 (leverantörsbyte) stoppas inte vid sändning om fullmakten har gått ut efter köläggning. Kontrollen i `lib/ediel/production/z03StartAuthority.ts` läser byte, avtal och startdatum men aldrig fullmakten. Manuell arkivering stoppar bytet indirekt; utgångsdatum och ersättning via uppladdning gör det inte. Z01 stoppas korrekt. | Codex (Ediel). Rättning: anropa `gridex_supplier_switch_power_of_attorney_v1` i kontrollen. Berör planens §11. |
| TRANSPORT-1 | BEKRÄFTAT | Go-live-guiden skriver applikationsreferensen "PRODAT", men beslutsmotorn kräver nu `23-DDQ-PRODAT`/`23-DGI-PRODAT` och blockerar. Vägar som guiden skapar går därför inte att använda (`lib/routes/routeDecisionEngine.ts:652-674`). | Codex |
| TRANSPORT-2 | TROLIGT | Z01-rättelser via PRODAT-återställning hålls alltid i produktion, eftersom rättelsegren saknas (`lib/ediel/recovery/prodatRecovery.ts:166`). | Codex |
| UTILTS-1 | BEKRÄFTAT | E66-värden lagras alltid som `consumption`, så bevakningar av produktionsmätning stängs aldrig. Påverkar bara övervakning. | Codex |
| INBOUND-1 | BEKRÄFTAT | Ett hållet mejl som redan har bolag returneras som `manual_review` utan att något skrivs, och fastnar tyst (`lib/inbound-mail/edielInboundProcessor.ts:584-599`). | Codex |
| OPENPR-4 | BEKRÄFTAT | #1537:s migration är inte registrerad i manifestet. Typer och schema är inte genererade, numret ligger före tio nyare migrationer, och 30 jobb är röda. Samma problem med tidsstämpel finns i #1505, #1299, #1046 och #1030. | PR-författaren: numrera om, registrera och regenerera. |
| OPENPR-5 | TROLIGT | #1544 begränsar rabatter till 0 kr på fakturor men inte vid rättelsekörningar. En rättelse kan då kreditera mer rabatt än kunden fick. Författaren nämner det som känd begränsning. | Vår egen PR: ändra före merge. |
| OPENPR-6 | BEKRÄFTAT | 38 öppna PR:er finns redan helt på main, och 33 till är till största delen landade. Deras filer står kvar på Codex låslista och blockerar andra skribenter. | Ägaren/Codex: stäng a1/a2 och de flesta a3. |

### Låg

- **UTILTS-2–5:**
  - sista sommardagen bevakas inte;
  - Z04L-datum är hårdkodat;
  - en intagsväg är död kod;
  - det finns ingen ikappkörning om cron-jobbet 09:00 missas.
- **OPS-1–3:**
  - tolv moduler används bara av tester;
  - fel från S02 tystas (`utiltsInboundPolicyProcessor.ts:213`);
  - beslutslogg saknas vid fel (`operationalBridge.ts:188-202`).
- **INBOUND-2–5:**
  - ett uppslag med `.limit(2)` saknar ordning;
  - inga händelser skrivs för meddelanden utan bolag;
  - analyskostnad;
  - underhållbarhet.
- **DB-2–6:**
  - en bevakning fastnar vid NULL-täckning;
  - Z04L-datum;
  - `lock_timeout` saknas på en trigger i `ediel_outbox`;
  - `missing_peak_holds` saknar RLS, och FK:er saknar `company_id`;
  - SQL-kroppar för holds saknar tester.
- **RULES-1:** kod i `r443.ts`, `networkCosts.ts` och fem funktioner i `ackFollowUp.ts` nås aldrig av produktionen men testas som om den vore aktiv. Ingen godkänd regel bygger på den.
- **RULES-2:** avsändarprofilens giltighet jämförs mot UTC-datum, inte svenskt datum. Det ger fel profil i en till två timmar runt ett datumskifte. Databasvyn gör likadant.
- **TRANSPORT-3:** ett certifikat som publiceras före sitt startdatum fastnar som ogiltigt i inventeringen. Det påverkar inte vilka certifikat som används vid sändning.
- **TRANSPORT-4:** två samtidiga körningar av guiden kan skapa dubbla vägar. Sändningen blockeras då tills guiden körs om.
- **OPENPR-7:** staplade PR:er pekar på döda basgrenar: #1505, #1566, #1046, #1215 och #1260. #1593 innehåller hela #1579.
- **OPENPR-8:** alla dependabot-PR:er är röda. Troligen beror det på att hashen för `full-e2e.yml` är låst.

## Beteendeändringar som är avsiktliga men bör vara kända

- **Avtalsslutsnotiser** (`runContractEndNotices`) skapar nu bara manuella ärenden; inget mejl skickas automatiskt.
- **Avstängning av konsument blockeras alltid:** `socialServicesGaps` slutar alltid med `betalningsuppmaning_ej_styrkt`, så ingen begäran kan gå igenom.
- **Preliminär fakturareduktion** är nu bara en granskningssignal.
- **Juridiska kontroller som bara anropas från tester:**
  - `reviewDisconnection`
  - `reviewFinalInvoiceReceipt`
  - `preliminarySettlementReview`
  - `reviewFrequency`
  - `reviewOrigin`
  - `reviewAnnualOrigin`

## Process

- **Granskningar:** inga mänskliga granskningar av de tio mergade PR:erna.
- **CI efter merge:** körningarna på main är mest avbrutna eller köade. staging-quality-certificate föll efter #1578. PR-huvudena var gröna.
- **Migrationssäkerhet:** 24 migrationer klarade de strukturella kontrollerna: DEFINER med search_path, inga publika grants, RLS eller stängda scheman, och inga avstängda triggers.
- **Provmerge av main in i vår gren:** tre textkonflikter (två tester och manifestet). Inga krockar mellan migrationsversioner.
- **ui-paketets patchserie** måste byggas om mot nuvarande main från patch 04.

## Påverkan på vårt pausade arbete

- **Förnyelsenotiser (migration 790000):** `case when c.ends_at is null then … else c.ends_at end` blir `timestamptz` på ops-dev. Omvandlingen till datum sker då i UTC, och ett slutdatum kan hamna en dag fel. Vid återupptag ska slutdatumet räknas om till svenskt datum oberoende av typ, eller så rättas typerna först.
- **Planens §11:** fullmakten ska följa med till nätägaren. TRANSPORT-5 måste rättas i Ediel (Codex) för att en utgången fullmakt ska stoppa bytet vid sändning.
- **Avtalsslutsnotiser är nu manuella på main.** Vårt förnyelsespår ska bygga på de manuella ärendena, inte återinföra automatiska mejl, utan beslut från ägaren.

## Rekommenderad ordning

1. Ägaren slår på grenskydd för main (OPENPR-1).
2. Granska och merga #1468 och #1525, med två oberoende granskare (OPENPR-2/3).
3. Codex rättar DB-1. Ägaren beslutar om typrättning på ops-dev innan migrationerna körs där.
4. Codex rättar TRANSPORT-5, TRANSPORT-1, UTILTS-1 och INBOUND-1.
5. Stäng redan landade PR:er (OPENPR-6) så att låslistan krymper.
6. Därefter återupptas vårt arbete: push av lokala commits, merge av main, ombyggd patchserie och de tre pausade agenterna.

## Underlag

Granskarnas fullständiga rapporter finns i sessionens scratchpad: `ediel-review/{UTILTS,OPS,INBOUND,DB,RULES,TRANSPORT,OPENPR,COORDINATOR}.md`. Kontrollerna kördes mot main `048577ec46`.
