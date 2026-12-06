# Område C1 – leverantörsbyte och flytt (Z01/Z02, Z03L/LK, Z04L/LK, Z05L/LK), återtag (Z03C, Z04C, Z05C) och frister

Granskad kod: origin/main 2137cb87. Indata: 6 566 rader. Utdata: `ut_C1.tsv` med exakt en rad per id (6 566 rader; inga dubbletter).
Kodställen anges relativt arbetskopian.

## (a) Antal per utfall

| Utfall | Antal |
|---|---|
| OK | 2 473 |
| SAKNAS I KODEN | 2 332 |
| EJ PRÖVAD | 1 750 |
| FEL MOT BESLUT | 7 |
| FEL | 4 |
| AVVIKELSE MOT GRIDEX-KRAV | 0 |
| LUCKA | 0 (inga LUCKA-rader i området) |

Per säkerhet: KÄLLA 2 221 OK / 2 078 SAKNAS / 793 EJ PRÖVAD / 1 FEL; HÄRLEDD 228 / 244 / 514 / 3 FEL; BESLUT 1 OK / 7 FEL MOT BESLUT / 1 EJ PRÖVAD; GRIDEX 2 OK / 3 SAKNAS / 304 EJ PRÖVAD; PROV 21 OK / 7 SAKNAS / 138 EJ PRÖVAD.

Av SAKNAS I KODEN gäller 2 285 rader med giltig_fran 2027-04-01 (27.A). Övriga 47 gäller 24-timmarsregeln, helgdagskalendern, byte till E2SE7A och kontrollen av SE2-kundidentitet.

Körda tester (alla gröna): `__tests__/ediel-prodat-26a-field-matrix.test.ts`, `ediel-canonical-deadline-policy`, `ediel-z03-dispatch-window`, `z01-parallel-sla-watchdog`, `ediel-z01-response-sla-watchdog-result`, `ediel-at-z01l-z01lk-supplier-profile`, `ediel-at-z02l-z02lk-supplier-profile`, `ediel-at-z03l-z03lk-supplier-profile`, `ediel-at-z03c-supplier-required-fields`, `ediel-at-z03c-supplier-queue`, `ediel-at-z03c-z05c-supplier-profile`, `ediel-at-z04c-supplier-profile`, `ediel-at-z04c-supplier-acceptance`, `ediel-at-z05l-z05lk-supplier-profile`, `ediel-at-p01-field-contract-b6d3`, `ediel-at-z04a-z04d-supplier-contract`, `ediel-sc-037-future-start`, `ediel-sc-036-late-ack-after-z04`, `ediel-sc039-waiting-ack-deadlines`, `ediel-switch-cancellation-source`, `ediel-switch-cancellation-customer-source`, `ediel-switch-cancellation-dispatch`, `supplier-switch-activation-sweep`, `ediel-supply-end-followup`, `ediel-z04-required-start-rejection`, `prodat-z01-field-presence-regression`, `switch-readiness`. Totalt 27 filer och 1 441 testfall.

Metod för fältraderna: 2 184 fältrader för 2026 jämfördes maskinellt med `PRODAT_26A_FIELD_MATRIX` i `lib/ediel/prodat/prodat26AFieldMatrix.ts` (status per huvudkod Z01–Z05). Det gav 0 verkliga statusavvikelser. De 9 skillnaderna är förenliga: 258 på register 2+ (R mot D) och 240 i Z05 (UTELÄMNA mot O, ingen mottagarkontroll i båda fallen). Mottagning ignorerar `-`-fält utan negativ APERAK (`lib/ediel/rulebook/fieldMatrix.ts:648-656`). Sändningen bygger fält efter policyn (`lib/ediel/prodat/builders/profileRenderer.ts:366-400`), och fält som är `-` blockeras (`fieldMatrix.ts:658-668`). Mottagarkontroller som kräver korrelation mot eget original (samma 209/260/226 som eget Z03, känt i mottagarens system o.d.) sattes till EJ PRÖVAD i stället för OK (235 rader).

## (b) Viktigaste FEL och SAKNAS, per sakfråga

### 1. Z04L/LK inom 24 timmar från 2026-12-31 / 2027-01-01 saknas (SAKNAS I KODEN, 34 rader; FEL MOT BESLUT F-016, 7 rader)

- Källa (Z04L-SWEDISH-24H-2027-01-01): ”Från 2027-01-01 ska Z04L skickas inom 24 timmar” (Energiföretagen 2026-09-04: ”Det innebär att Z04L ska skickas inom 24 timmar från och med mottagen Z03L om leverantörsbytet godkänns.”). Ägarbeslut F-016: 24 timmar räknas som löpande tid från nätets verifierade mottagning av Z03L, utan uppehåll för helg.
- Kod: `lib/ediel/rulebook/deadlinePolicy.ts:101-103` har bara `within_after received_PRODAT_Z03_L 3 calendar_days` för Z04L, LK och C. Varje källa är låst till `edition '26A'` och `effectiveFrom '2026-04-01'` (`deadlinePolicy.ts:43-49`). Det finns ingen gren med giltighetsdatum. Samma sak gäller Z05L (`deadlinePolicy.ts:105-109`), som enligt raderna ska skickas samtidigt med Z04L.
- Rader: Z04L-SWEDISH-24H-2027-01-01(-SVAR), Z04L-EU-24H-2026-12-31, Z04L-Z04LK-CONFIRM-3D-SVAR, Z03-SWITCH-2027-24H, V46-B01, V46-SV-KALLSTATUS, TF-08, TF-10, V19-Z05L-K08, Z05-2027-SWEDISH-24H m.fl. FEL MOT BESLUT: VD01-CAL, TF-08-LUCKA, GT7-02, Z04L-Z04LK-CONFIRM-3D-LUCKA, Z04L-SWEDISH-24H-2027-01-01-LUCKA, Z05-2027-EU-24H-LUCKA, V46-B03-LUCKA.

### 2. Z04-bevakningen använder inline 24 h från APERAK-kvittens i stället för katalogens frist (FEL, 4 rader)

- Källa (Z04L-Z04LK-CONFIRM-3D, KÄLLA): ”Nätföretaget ska senast tredje dagen efter mottagande av fullständig anmälan om påbörjande eller övertagande av elleverans meddela elleverantören (Z04L/LK).” Enligt R-Z03L-X-004 och R-Z03C-X-003 (HÄRLEDD, Ei2/F-043) gäller lag (1930:173) 2 § för fristen i EIFS 11 kap. 6 och 8 §§. Gridex ska då godta svaret nästa vardag.
- Kod: `lib/inbound-mail/inboundOverdueMonitor.ts:42` sätter `z04Deadline = 24 * 60` inline. Frågan i `:82-89` räknar från `acknowledged_at` (när APERAK eller CONTRL kom in), inte från nätets mottagning, och gäller alla `message_code='Z03'`, alltså även Z03LK och Z03C. Den anropas med standardvärden (`lib/inbound-mail/edielMailboxPoller.part-3.ts:105`). Katalogens 3 dagar används inte. Bevakningen saknar helgflytt. Den har inte heller någon datumstyrning mot 2027-regeln. Någon affärsförväntan för Z03 finns inte heller: `lib/ediel/businessExpectations.ts:24-29` täcker bara Z01, Z13, Z18 och Z08H.
- Rader: Z04L-Z04LK-CONFIRM-3D, R-Z03L-X-004, R-Z03C-X-003, V46-SV-ATER-TIDIGT-SENT.

### 3. Ingen svensk helgdagskalender (SAKNAS I KODEN, 2 rader, och orsak till punkt 2)

- Källa (EIFS-D-01-02-004): ”Med vardag avses dag som inte är söndag, annan allmän helgdag, lördag, midsommarafton, julafton eller nyårsafton.” V46-SE-R-CALENDAR-SCOPE hänvisar till 1989:253.
- Kod: `lib/ediel/calendar/marketCalendar.ts:95-123` läser `ediel_market_calendar_entries` och faller annars tillbaka på enbart lördag och söndag. Tabellen skapas i `supabase/migrations/20260602152000_ediel_operations_completion_hardening.sql:216` men fylls inte av någon migration. Fristkatalogen räknar i kalenderdagar utan helgflytt, vilket är rätt för Gridex egna handboksfrister (VT-27, R-Z03L-X-004 för egen Z03L) men inte för motpartens föreskriftsfrister enligt 1930:173.

### 4. 27.A (E2SE7A) från 2027-04-01 saknas helt (SAKNAS I KODEN, 2 285 + 10 rader)

- Källa (Z05-2027-PROFILE, KÄLLA): ”Använd 26.A:s E2SE6A för svensk el från 2026-04-01 och 27.A:s E2SE7A från 2027-04-01.”
- Kod: PRODAT 26-A har `effectiveTo: null` (`lib/ediel/rulebook/guideRegistry.ts:129-135`). `git grep E2SE7A -- lib` ger inga träffar. E2SE6A är hårdkodat (se c). Efter 2027-04-01 bygger och validerar koden alltså fortfarande 26.A, och 14-dagarsfönstret för föregående version mot 27.A (T-01) kan aldrig aktiveras för PRODAT.
- Rader: alla P27-/27.A-rader, R-Z04LK-X-002-SVAR, Z04L-Z04LK-2027-04-01-EDITION, Z05C-2027-APRIL-JULY, C-2027-DATES, Z03C-F-312, Z04C-F-312, Z03-SWITCH-APRIL-PROFILE.

### 5. SE2-kundidentitet i mottagen Z02 prövas inte (SAKNAS I KODEN, 4 rader)

- Källa (P26-E2SE6A-Z02L-227-SG8-1 m.fl.): ”SE2/260: 12 tecken för person- eller samordningsnummer, kontrollsiffra på de sista tio”.
- Kod: `lib/ediel/prodat/prodatPartyFields.ts:112` prövar bara kombinationen 1131/3055. Längd och Luhn-kontroll finns bara vid kundregistrering (`lib/validation/customerFields.ts:47-51`), inte i PRODAT. För Z01-sändning (4 rader) och V23-Z03-K05 blev utfallet EJ PRÖVAD, eftersom kontrollsiffran prövas tidigare i kedjan men normaliseringen till 12 tecken inte har spårats.

### Bekräftat OK (urval)

- Z03L: senast 14 kalenderdagar och högst 14 kalendermånader före start. Z03LK: senast inflyttningsdagen. Z03C: 4 kalenderdagar för L och inflyttningsdagen för LK. Källa: `deadlinePolicy.ts:80-91`, `supplierSwitchScheduler.ts:140-149`, `switchStartDate.ts:137-144`.
- Z02 ska komma inom 30 minuter, vilket Z01-watchdog bevakar. Egen APERAK och CONTRL skickas inom 30 minuter från mottagning (`specRegistry.ts:49`, `createAckTimers.ts:28`).
- Z03C återger originalets LI (`prodatSwitchCancellation.ts:31`). Orsakskoderna 223 Z22/Z23/Z24 kommer från `prodatSubtypeRegistry.ts:52-54`. 206 byggs som `DTM+ZZZ:1:805` (`render/dateSegments.ts:77`).
- Ett Z04 som kommer före ett försenat positivt APERAK behandlas som normalfall (beslut F-026, `ediel-sc-036`).
- 26.A-fältstatus stämmer för alla 2 184 fältrader.

## (c) Hårdkodning och dubbletter (underlag för ”en regel i en fil”)

| Värde | Ställen |
|---|---|
| E2SE6A / 26.A | `lib/ediel/prodat/buildProdat.ts:194`, `lib/ediel/rulebook/versionSelector.ts:46,64`, `lib/ediel/core/messageBuilder/segmentSchema.ts:58-59,99-100`, `lib/ediel/rulebook/prodatRulebook.ts:41,61`, `lib/ediel/rulebook/guideRegistry.ts:131`, `lib/ediel/rulebook/deadlinePolicy.ts:36-37,46-47,261` |
| Kvittensfrist 30 min | `lib/ediel/specRegistry.ts:49` (konstant), `lib/inbound-mail/inboundOverdueMonitor.ts:41` (inline), `lib/ediel/rulebook/deadlinePolicy.ts:77-78` (Z02), `supabase/migrations/20260904090000_z01_parallel_sla_watchdog.sql:37-66` (sex gånger `interval '30 minutes'`) |
| Z04-frist | `lib/ediel/rulebook/deadlinePolicy.ts:101-103` (3 dagar) mot `lib/inbound-mail/inboundOverdueMonitor.ts:42` (inline 24 h, en motstridig dubblett) |
| Z14-frist (utanför C1, samma mönster) | `deadlinePolicy.ts:140-142` (21 dagar) mot `inboundOverdueMonitor.ts:43` (inline 24 h) |
| 14 dagar för Z03L | `deadlinePolicy.ts:82` och reservvärdet `lib/operations/switchStartDate.ts:131` (`: 14`) |
| Kalenderaritmetik | `deadlinePolicy.ts:230-258`, `lib/operations/supplierSwitchScheduler.ts:57,77-90` och `lib/operations/switchStartDate.ts:83-99`: tre kopior av lägg-till-dag och lägg-till-månad samt Stockholmsdatum, plus `versionSelector.ts:18` |
| Helgdefinition | `lib/ediel/calendar/marketCalendar.ts:95-98` (bara lördag och söndag inline) |
| Orsakskoder Z22/Z23/Z24 | `lib/ediel/rulebook/prodatSubtypeRegistry.ts:52-54`, `lib/ediel/flows/prodatSwitch.ts:62-66`, `lib/ediel/codeLabels.ts:100-106`, `lib/ediel/core/prodatOwnSourceRegisterReadingDeclarations.ts:68` |
| 160:SVK och landskod SE | `lib/ediel/prodat/render/segments.ts:43,116` och `lib/ediel/prodat/buildProdat.ts:179-180` |
| Produktkoder L6xxQ/L917 | `lib/ediel/prodat/prodatMeterChangeFacts.ts:3`. Kombinationen 242/217/254 prövas bara för Z06 (`lib/ediel/rulebook/prodatProductScope.ts:79`), inte för Z04 |

## (d) EJ PRÖVAD och varför (1 750)

- 859 process- och tolkningsregler (främst ”Flöden och byggregler”, ”Krav från kodflikar”, ”EIFS krav per paragraf”, källbesluts- och marknadsflödesflikarna) där ingen entydig kodpunkt hittades inom tidsramen. Många är tvärgående (transport, certifikat, GDPR, mätvärden) och hör till andra områden.
- 304 GRIDEX-rader (designkrav som loggning, larm, handläggningsvyer och unika villkor). De har inte prövats en och en, så ingen AVVIKELSE har rapporterats.
- 205 rader som främst beskriver nätföretagets eller mätpunktsadministratörens skyldigheter (Z04C, Z05C, Z04A, bevakad Z03LK, Z05LK-grenar m.m.). Hur Gridex tar emot dessa i SQL-RPC:er för leveransperioder (`supplyMarketTransition`, `ediel_project_supply_end_followup_v1`) har inte spårats i detalj.
- 235 fältrader för mottagning där statusen stämmer men regeln kräver semantisk korrelation (209, 260 och 226 mot eget Z03/Z01, NAD FR/DO mot registrerad aktör, ”känd i mottagarens system”).
- 138 PROV-rader: 110 prövar regler utanför C1 (FK-PF-…, okopplade) och kördes inte. Övriga ärver målregelns utfall.
- Övrigt: kundbesked inom 24 h enligt EU-steg 1.16 (VD01-116, FT-01), produktkoder för Z04, Z25 och ospecificerad orsak, tester mot provportalen, och 2027-regeln för anmälan av uppsägning till systemansvarig samma dag (ingen publicerad svensk teknisk mappning).
