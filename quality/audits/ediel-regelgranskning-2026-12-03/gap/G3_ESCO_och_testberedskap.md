# Gap-analys G3: energitjänsteföretagets flöde (ES), ACK-T26/T27 och testberedskap (TEST)

Granskad kod: `main` vid `4c48aab`. Inga ändringar i repot. Alla prov är körda lokalt med syntetiska data mot faktisk kod; inget är sänt och inga databasanrop är gjorda.

## Läs detta först

- **Levande väg ut (Z13, Z18):** `app/api/ediel/services/commands` → `lib/ediel/services/administration.ts:32–33` (och `services/manualPermission.ts:26`) → `lib/ediel/flows/prodatServicePermission.ts:17` (`prepare`) → databasfunktionen `ediel_service_permission_origin_v1` → `lib/ediel/intent/renderGateway.ts` (`renderAndQueueServicePermission`) → `lib/ediel/intent/renderers/servicePermission.ts:21` (`buildServicePermissionDraft`) → utkorg.
- **Levande väg in (Z14, Z15):** cron för inkommande post → `lib/ediel/flows/inboundProcessing.ts` (`processInboundEdielMessage`, kanoniskt beslut rad 365, tillståndsverkan rad 1323) → `lib/ediel/permissions/permissionMarketTransition.ts:76` (`applyPermissionMarketSource`) → databasfunktionerna `ediel_apply_permission_source_v1` (`supabase/schema.sql:46545`) och `gridex_received_sources.apply_permission_group_v1` (`supabase/schema.sql:25483`).
- **Inte levande:** `lib/ediel/permissions/z14HandleResponse.ts`, `z15HandleTermination.ts`, `permissionEngine.ts` och `permissionStateMachine.ts` importeras bara av varandra och av tester. De räknas inte.
- **Det som är kört** är TypeScript-delen: byggaren, tidskontrollen, det kanoniska beslutet om kvittens och kopplingen mot tidigare eget meddelande i adminvägen. **Det som bara är läst** är all logik i databasfunktioner (tillståndsobjektet, kopplingen Z14→Z13, behörigheten för DGI). Databasen går inte att starta lokalt (Postgres 16 mot schemats Postgres 17). Sådana rader är märkta "läst SQL".
- Egna prov ligger i katalogen `g3/` bredvid denna fil: `z13.test.ts`/`z13.out`, `prod.test.ts`/`prod.out`, `inb.test.ts`/`inb.out`, `prior.test.ts`/`prior.out`. Körkommando: `g3/run.sh <namn>` (vitest med konfigurationen från granskningsmappens `bevis/`, dummyvariabler för Supabase).
- Befintliga tester för Z13/Z14/Z15 (`__tests__/ediel-at-z13v-esco-profile.test.ts`, `ediel-at-z15v-esco-profile.test.ts` m.fl.) anropar koden, men alltid i miljön `test` och med databasen ersatt av en mock. Ingen av dem bygger ett Z13 för produktion.

## 1. Tabell per krav

### ES-01 – ES-17

| Krav | Status | Kod (fil:rad, funktion) | Bevis | Not |
|---|---|---|---|---|
| ES-01 | DELVIS | `intent/renderers/servicePermission.ts:21`; `services/requestTiming.ts:11` | Eget prov `z13.out` (testmiljö) | Alla uppgifter i kravet finns i filen. I produktion kan filen inte byggas (A1). |
| ES-02 | AVVIKER | `services/reporting.ts:13` (`buildServiceReportingContext`); `supabase/schema.sql:33416` (`context_source_base_v1`, kräver `permission_purpose_code IS NOT NULL`) | Eget prov: "Z13V företag utan syfte" → `ediel_service_reporting_source_unqualified` | Syfte krävs alltid, även för juridisk person. Med syfte byggs filen och `CCI++Z24` sänds även för företag (A6). |
| ES-03 | DELVIS | `servicePermission.ts:38–41` (avtalsreferens krävs); `prodat/customerIdentity.ts:33`; `schema.sql:33524` (verifierat nätägaravtal krävs) | Eget prov: utan avtalsreferens → stopp; kund-id `19680502` → byggs med `SE2` | Inget anläggnings-id och avtalsreferens: uppfyllt. Ingen formatkontroll av kund-id; ett åttasiffrigt värde i fältet för personnummer sänds som det är (A7). |
| ES-04 | UPPFYLLT (testmiljö) | `services/requestTiming.ts:11` (`assertCapturedServiceRequestTiming`); `schema.sql:33558` (`evaluate_request_period_v1`) | Eget prov `z13.out`, 14 tidsfall | V: start i dag godkänns, i morgon nekas, tre år godkänns, tre år och en dag nekas, före nätavtalets start nekas, historiskt slut nekas. VH: utan slut nekas, framtida slut nekas, start i dag nekas. Slutdatum = dagens datum nekas för VH. |
| ES-05 | GÄLLER INTE | — | — | Nätföretagets prövning. Vår del (period och anläggning i tillståndet) står under ES-08 och beslutstabellen. |
| ES-06 | DELVIS | `rulebook/deadlinePolicy.ts:140–142` (21 dagar väntan på Z14); `schema.sql:25483` (A76 → `rejected_passive_timeout`) | Läst kod och SQL | Z14N A76 tas om hand. Ett Z14 som godkänts mer än tre veckor efter Z13 (`DTM+693`) stoppas inte (A9). |
| ES-07 | UPPFYLLT (läst SQL) | `schema.sql:25483`: en rad i `metering_permission_sites` per godkänd anläggning; saknade anläggningar ger `partially_approved` bara när Z13 namngav dem | Läst SQL; eget prov `inb.out` fall 12 (två anläggningar ger positivt beslut) | Inte kört mot databas. |
| ES-08 | DELVIS | `core/runtimeDecision.ts:450`; `schema.sql:28274` (`permission_partition_wire_v1`); `schema.sql:25483` | Eget prov `inb.out` fall 1–5, 13–14: saknat `DTM+90`, `RFF+Z09`, `NAD+IT`, energiprodukt ger negativt APERAK med rätt fältnummer | Lagras per anläggning: id, nätområde, start, slut, tillståndets id, typ, produkt. **Lagras inte som egna fält:** tidslängd (`DTM+354`), mätmetod, riktning, tidsstämpel `DTM+693`; de finns bara i den sparade kopian av meddelandets objekt (A10). |
| ES-09 | UPPFYLLT (beslut kört, verkan läst) | `prodat/prodatPermissionAckFields.ts:47`; `schema.sql:25483` | Eget prov `inb.out` fall 8–11: Z96 med A13/A76 godtas, A74 ger ERC 42 fält 322; anläggnings-id i Z14N ger inget fel | Kopplas på ärendereferensen ensam. |
| ES-10 | SAKNAS | — | Sökning | Ingen bevakning av att rapporteringen börjar inom en kalendervecka eller 40 dagar hittad. |
| ES-11 | DELVIS | `schema.sql:25483` (Z15: `permission_end_at` = `DTM+164`); `schema.sql:46116` (`ediel_advance_permission_deadlines_v1`, cron `api/internal/customer-operations/cron`) | Läst SQL | Slutet tas från Z15. Avslut på egen hand utan Z15 finns inte. |
| ES-12 | DELVIS | `prodatPermissionAckFields.ts:47` (E37 godtas); `schema.sql:46545` | Eget prov `inb.out` fall 23; läst SQL | Koden E37 godtas, men ett Z15 utan föregående eget Z18 kan inte knytas om ärendereferensen är ny (A3). |
| ES-13 | DELVIS | Z18: `servicePermission.ts:63`; Z15: `schema.sql:25483`; koder: `prodatPermissionAckFields.ts:47` | Eget prov `z13.out` (Z18 med B80 och B79), `inb.out` fall 20–29 | Mottagningen godtar B77–B80 och E37 och avvisar andra koder med ERC 42 fält 324: uppfyllt. Z15C känns igen på transaktionstyp `Z24`. Orsaken i eget Z18 tas ur underlaget utan spärr; B79 går att sända (A8). Logiken styrs inte på orsakskoden. |
| ES-14 | SAKNAS | — | Sökning i `lib/ediel` och `supabase/schema.sql` efter 21-dagarsspärr | Efter ett nekande går samma tillståndspost inte att begära om (`request_permission_state`), men en ny begäran spärras inte i 21 dagar. |
| ES-15 | UPPFYLLT | `inb.out` fall 27–28; byggaren ger `prodat_subtype_not_allowed:Z18:VH` | Eget prov | Ingen väg bygger Z13C eller Z14C. |
| ES-16 | GÄLLER INTE | — | — | Nätföretagets skyldighet. |
| ES-17 | EJ PRÖVAT | `schema.sql` `positive_service_scope_projection_v2` godtar `23-(DDQ\|DGI)-E66-(S\|T)` | Läst SQL | Rollkod och anledning E23 i E66 hör till UTILTS-granskningen. |

### ES-18 – ES-33

| Krav | Status | Kod | Bevis | Not |
|---|---|---|---|---|
| ES-18 | UPPFYLLT (testmiljö) | `servicePermission.ts:46–73`; `prodat/builders/profileRenderer.ts` | Eget prov `z13.out`: `LIN+1` utan id, ingen `RFF+Z05`, `NAD+UD` med id, namn och `SE` utan adress, ingen `NAD+IT`/`NAD+Z02`; `DTM+90`, `CCI++Z04`, `Z12`, `Z13`, `Z14`, `Z22`, `Z24`, `RFF+LI`, `RFF+ANJ` | Stämmer med kravet segment för segment. Produktion: se A1. |
| ES-19 | DELVIS | `servicePermission.ts:60` (`installationDirection: 'E19'` fast) | Eget prov | E19 alltid. E17/E18 går inte att välja. |
| ES-20 | UPPFYLLT | — | Eget prov: `CAV+::::8716867000030` | |
| ES-21 | UPPFYLLT (testmiljö) | `rulebook/prodatReportingPermissionPolicy.ts` (FUTURE_END); `requestTiming.ts` | Eget prov: Z13VH med `DTM+90` och `DTM+91`; framtida slut nekas | |
| ES-22 | UPPFYLLT | `core/runtimeDecision.ts:450` | Eget prov `inb.out` fall 3: utan `NAD+IT` → negativt APERAK ERC 41 fält 233 och 234 | Syftet jämförs mot eget Z13 i databasen (`permission_original_reporting_purpose_mismatch`), läst SQL. |
| ES-23 | UPPFYLLT | `prodatPermissionAckFields.ts:47` | Eget prov `inb.out` fall 6, 10, 21, 25 | Z14 V/VH: bara A74. Z14N: A13/A76. Z15: A74/A75. |
| ES-24 | DELVIS | `schema.sql:25483` | Läst SQL; eget prov `prior.out` | Tillståndets id måste finnas på anläggningen: uppfyllt. Z15C kräver exakt samma `DTM+164` som det Z15 som återtas (`z15c_original_ending_not_bound`); kravet säger att det inte ensamt får stoppa (A11). Eget Z18 bär samma ärendereferens som Z13 (A8). |
| ES-25 | DELVIS | `servicePermission.ts:46–73` | Eget prov `z13.out`: `LIN` med id, `DTM+164`, `CCI++Z13`/`S17`, `CCI++Z25`, `RFF+LI`, `RFF+Z05`, `RFF+Z09`, `NAD+UD` | Saknas tillståndets id i underlaget byggs Z18 ändå, utan `RFF+Z09` och utan fel (A8). VH stoppas. |
| ES-26 | UPPFYLLT (läst SQL) | `schema.sql:33524` (`current_request_timing_v1`: verifierat underlag av typen `dso_contract` krävs) | Läst SQL | Inte kört. |
| ES-27 | EJ PRÖVAT | — | — | Kräver granskning av kvittensmatchningen; hör till ACK. |
| ES-28 | SAKNAS | — | Sökning | Ingen energidelning. Gäller från 2027-01-01. |
| ES-29 | UPPFYLLT (läst SQL) | `services/commands.ts` (`ediel_coordinate_service_permission_v1`) | Läst kod | Ingen avvisning; pågående begäran återanvänds. |
| ES-30 | DELVIS | `flows/prodatServicePermission.ts:75`; `schema.sql:33416` (kräver avslutat uppdrag och granskat underlag med orsak och tidpunkt) | Läst kod | Z18 är en manuell åtgärd. Ingen automatik eller bevakning när tjänsten upphört. |
| ES-31 | EJ PRÖVAT | `app/api/ediel/*-retention` | — | Gallring hör till annan granskning. |
| ES-32 | SAKNAS | — | Sökning | Inga avgifter per nätföretag. |
| ES-33 | SAKNAS | — | — | Fallet är uttryckligen utanför specifikationen (Q20). |

### ES-H och ES-N

| Krav | Status | Kod | Bevis | Not |
|---|---|---|---|---|
| ES-H01 | UPPFYLLT (läst SQL) | som ES-26 | Läst SQL | |
| ES-H02 | DELVIS | som ES-04 | Eget prov | Datumreglerna uppfyllda. Regeln om överlapp mellan VH och löpande rapportering: `services/vhHistoryDelivery.ts` finns, inte prövad. |
| ES-H03 | UPPFYLLT (läst SQL) | `schema.sql:25483` | Läst SQL | Start tas från Z14, inte från Z13. |
| ES-H04 | UPPFYLLT (läst SQL) | `schema.sql:25483` (`rejected_active`, `rejected_passive_timeout`, `partially_approved`) | Läst SQL; `inb.out` fall 8–9 | |
| ES-H05 | DELVIS | — | — | Z14N A13 tas emot. Spärren för ny begäran saknas (ES-14). |
| ES-H06 | SAKNAS | — | Sökning | Ingen kontroll mot inflyttsdag; startgränsen är nätavtalets start enligt granskat underlag. |
| ES-H07 | GÄLLER INTE | — | — | Nätföretagets agerande. |
| ES-H08 | DELVIS | som ES-13, ES-30 | — | |
| ES-H09 | EJ PRÖVAT | — | — | UTILTS. |
| ES-H10 | EJ PRÖVAT | `lib/ediel/aiBi*` | — | Annan granskning. |
| ES-N27 | GÄLLER INTE | — | — | |
| ES-N28 | DELVIS | `servicePermission.ts:56` (frekvens ur underlaget) | Eget prov: `CAV+:::D` och `CAV+:::M` | Följden (byte av avräkningsmetod, 40 dagar) bevakas inte. |
| ES-N29 | DELVIS | `prodatReportingPermissionContext.ts:5` (B71–B76) | Eget prov | Sex syfteskoder. Riktning bara E19. |
| ES-N30 | EJ PRÖVAT | — | — | Bevakning av uteblivna värden hör till MV. |
| ES-N31 | SAKNAS | — | Sökning | Motpartsregistret bär inte frist, avgifter eller onboardinguppgifter. |
| ES-N32 | SAKNAS | — | — | Utanför specifikationen. |
| ES-N33 | UPPFYLLT | levande väg ut | — | Begäran går bara via Ediel. |

### Tillståndsobjektet och beslutstabellen (avsnitt 2.4)

| Krav | Status | Kod | Bevis | Not |
|---|---|---|---|---|
| Uppstår (Z14 A74) | DELVIS | `schema.sql:25483` | Läst SQL | Per anläggning med id, period och typ. Upplösning lagras inte som fält (A10). |
| Godkänt för sent | SAKNAS | — | `inb.out` fall 16; sökning efter `permissionTime` i `schema.sql` (läses ur filen, används inte) | A9. |
| Upphör av tid (B78) | DELVIS | `schema.sql:46116` | Läst SQL | Stängs bara om ett Z15 finns. Ett tillstånd vars slutdatum från Z14 passerat står kvar som aktivt; periodkontrollen hindrar ändå värden efter slut. |
| Återuppstår (Z15C) | DELVIS | `schema.sql:25483` | Läst SQL | Se A11. |
| Rad 4, 6, 7 | UPPFYLLT (läst SQL) | `schema.sql` `gridex_ediel_ack_replay.current_service_grant_set_v2` | Läst SQL | Positivt APERAK kräver en anläggningsrad med rätt typ (S17/S18) och produkt som täcker hela perioden. |
| Rad 5, 9 | AVVIKER | samma | Läst SQL | Saknas tillstånd kastas `ediel_ack_service_scope_current_grant_required`. Ingen UTILTS-ERR E50/E10 byggs av det skälet; meddelandet blir stående (A4). |
| Rad 8 | AVVIKER | samma | Läst SQL | Kräver tillstånd i läge `active/approved/partially_approved` och anläggning i läge `approved/active`. Efter avslut nekas även värden för tid inom perioden (A5). |
| Rad 10 | EJ PRÖVAT | — | — | Kräver körd databas. |
| Rad 1–3 (DDQ) | EJ PRÖVAT | — | — | Hör till elhandelsföretagets granskning. |
| Lagra (rad 5, 9) | EJ PRÖVAT | `gridex_utilts_binding` | — | Serien finns sparad innan kvittensens behörighetsprov; om lagringen själv prövar tillståndet är inte utrett. |

### ACK-T26, ACK-T27

| Krav | Status | Kod | Bevis | Not |
|---|---|---|---|---|
| ACK-T26 | AVVIKER | `flows/inboundProcessing.ts:1323–1340`; `schema.sql:46545`; adminvägen `app/admin/ediel/actions.part-3.ts:402–431` | Läst kod; eget prov `prior.out`: Z14 utan eget Z13 → `internal_review (unmatched)` | Inget negativt APERAK. Meddelandet hålls för granskning (A2). |
| ACK-T27 | UPPFYLLT (beslutet) | `prodat/prodatPermissionAckFields.ts:47`; `prodat/prodatAperakText.ts:18` | Eget prov `inb.out` fall 21–22: ERC 42 fält 322 "Felaktigt Tillståndets status A13"; ERC 42 fält 324 "Felaktigt Orsak till tillståndets upphörande B81" | Beslut och text kört. Själva APERAK-filen och förutsättningen "aktivt tillstånd" inte körda. |

### TEST

| Krav | Status | Kod | Bevis | Not |
|---|---|---|---|---|
| TEST-01 | DELVIS | `lib/ediel/scopedCapabilityReadiness.ts:83`; tabellerna `ediel_agt_readiness`, `ediel_certification_evidence` | Läst kod | Spärr före produktionssändning finns. Ordningen TGT före AGT inte prövad. |
| TEST-02 | EJ PRÖVAT | — | — | Organisatoriskt; systemkombinationen registreras i portalen. |
| TEST-03 | DELVIS | `scopedCapabilityReadiness.ts:60–66` (version och regelpaketets kontrollsumma ingår i behörigheten) | Läst kod | |
| TEST-04 | UPPFYLLT | `lib/ediel/fileEngineConstants.ts:2` (`92825`) | Läst kod | Ett id för plattformen. |
| TEST-05 | GÄLLER INTE | — | — | |
| TEST-06 | EJ PRÖVAT | `core/referenceGenerator.ts` | — | Slumpade referenser; unikhet inte körd. 24-timmarsgränsen är portalens. |
| TEST-07 | DELVIS | cron var femte minut in och ut (`vercel.json`) | Läst | Automatiska kvittenser hinner. Meddelanden som hålls för granskning (A2, A3, A12) får ingen kvittens alls. |
| TEST-08, -09, -13, -15 | GÄLLER INTE | — | — | Portalens funktion. |
| TEST-10 | AVVIKER | `lib/ediel/actorTesting.ts:553`; `lib/ediel/productionReadiness.part-2.ts:731–740`; `lib/ediel/sources/sourceOwnerReads.ts:38` | Läst kod | Koden förbjuder 91100 som motpart i produktionsmiljön; kravet säger att AGT körs där (A13). |
| TEST-11 | DELVIS | `scopedCapabilityReadiness.ts` (bolag, juridisk aktör, roll, meddelandetyp, undertyp) | Läst kod | |
| TEST-12 | DELVIS | `lib/ediel/testing/retestInvalidation.ts:14`, anropad från `app/admin/ediel/routes/actions.ts` | Läst kod | Omtest markeras vid ändrad väg. Tvåveckorsfrist och övriga utlösare inte prövade. |
| TEST-14 | DELVIS | `ediel_agt_readiness` (bolag, roll, meddelandefamilj) | Läst kod | Intern status; ingen koppling till portalens status. |
| TEST-16 | EJ PRÖVAT | — | — | Kryptering hör till TR. |
| TEST-20 | AVVIKER (adminvägen) | `prodat/prodatPriorPermissionFlow.ts:45` (`priorPermissionScope`: `wire.testFlag!==(env==='test'?'1':'')`) | Eget prov `prior.out`: Z14 utan testflagga i testmiljön → `internal_review (scope_unavailable)` trots att eget Z13 finns | A12. |
| TEST-21 | AVVIKER | som TEST-10 och TEST-20; miljön tas från postlådan (F6) | Läst kod | Ingen hantering av 91100 som särskild avsändare vid mottagning (A13). |
| TEST-22 | GÄLLER INTE | — | — | |
| TEST-23 | UPPFYLLT | `servicePermission.ts:76–80`; `lib/ediel/portalTestCustomer.ts:610–627` | Eget prov: `UNB+UNOC:3+11111:ZZ:PRODAT+91100:ZZ:PRODAT` när vägen anger det | Subadressen kommer från vägen, inte från koden. |
| TEST-24 | EJ PRÖVAT | — | — | UTILTS. |
| TEST-25 | UPPFYLLT (ES-delen) | `intent/applicationReferencePolicy.ts` | Eget prov: `23-DGI-PRODAT` | |
| TEST-26, -28, -31, -40 | EJ PRÖVAT | — | — | Elhandelsföretagets flöde. |
| TEST-27 | UPPFYLLT | `core/edifactEnvelopeCodec.ts`; `BGM+…+9+AB` | Eget prov: `UNB…++1++1'` i test, `…++1'` i produktion (Z18) | CONTRL och APERAK begärs alltid. |
| TEST-30, -32 | EJ PRÖVAT | `app/api/ediel/bilateral-prodat-sources` | — | |
| TEST-41, -42, -43 | GÄLLER INTE | — | — | Information om testsystemet. |
| TEST-44 | DELVIS | — | `inb.out` fall 12, 23, 27 | Z15C, Z14 med flera anläggningar och Z15 med E37 är prövade här på beslutsnivå, inte mot databas. |
| TEST-45 | GÄLLER INTE | — | — | |
| TEST-46 | DELVIS | `lib/ediel/testing/tgtTestData.part-3.ts:186` | Läst kod | Testdata för 8.1.1–9.2.1 finns inlagda. 9.1.1 kan inte genomföras (A3). |
| TEST-47 | EJ PRÖVAT | — | — | UTILTS. |
| TEST-48 | AVVIKER (punkt 1) | `schema.sql:25483` (kräver eget sänt och förseglat Z13 och föregående Z14) | Läst SQL; `prior.out` | (1) Ett aktivt tillstånd med fast id kan inte läggas upp utan föregående meddelanden (A3). (2) Felaktiga Z03 finns i testregistret (`testing/tgtRegistry.part-3.ts:538`), inte kört. (3) Inte prövat. |
| TEST-49 | DELVIS | `schema.sql:25483` | `inb.out` fall 12; läst SQL | Två anläggningar med var sitt tillstånds-id lagras per anläggning; Z14N matchas på ärendereferensen. Registerkravet för E61/E62/E10/E49 inte prövat. |

## 2. Avvikelser, viktigast först

Ingen av avvikelserna nedan ger korsning mellan bolag eller fel mätvärden. Alla faller åt det säkra hållet (stopp eller väntan), men flera gör att flödet inte går att köra.

**A1. Z13 kan inte byggas i produktion — BEKRÄFTAT (läst kod och kört).**
Krav: ES-01, ES-18, ES-21. Kod: `lib/ediel/rulebook/canonicalEdielPolicy.ts:303–305` (`assertProdatDependentConditionsDetermined`) tillsammans med `lib/ediel/prodat/prodatDependentConditionEngine.ts:297–306` och `prodat/prodatSubtypeRequirement.ts:18`.
Faktiskt: i produktionsläge kräver byggaren att de villkorade fälten 321 och 323 är avgjorda före rendering. För Z13 finns ingen källregel i tabellen, så de blir alltid obestämda och byggaren kastar `prodat_dependent_condition_undetermined:Z13:321,Z13:323`. Samma underlag bygger en korrekt fil i testmiljön. Z18 byggs i produktion.
Förväntat: Z13 V och VH byggs i produktion. Konsekvens: energitjänsteföretagets flöde kan inte starta i produktion. Verifierat: `g3/prod.out` (P1, P2 kastar, P3 byggs).
Rättning: låt fälten 321 och 323 i Z13 avgöras av rapporteringsunderlaget efter rendering, som redan sker för datumfälten.

**A1b. Produktionsspärren kräver en uppgift som originalmeddelandet saknar — TROLIGT (läst kod).**
Kod: `lib/ediel/scopedCapabilityReadiness.ts:60–62` kräver `parsed_payload.serviceAssignmentId` för rollen energitjänsteföretag; `servicePermission.ts:97` lägger inte dit den (bara återsändningsvägen `recovery/prodatRecovery.ts:164` gör det). Konsekvens: även ett byggt Z13 eller Z18 hålls vid sändning i produktion. Rättning: skriv uppdragets id i meddelandets tolkade innehåll när originalet skapas.

**A2. Z14 som inte kan knytas till eget Z13 får inget negativt APERAK — TROLIGT (läst kod; adminvägen körd).**
Krav: ACK-T26. Kod: `flows/inboundProcessing.ts:1323–1340`; `schema.sql:46545` (`permission_independent_source_unavailable` → "held").
Faktiskt: saknas träff på ärendereferensen blir anläggningen "held". Positivt APERAK skapas bara för verkställda anläggningar och negativt bara för egna fältfel, så inget APERAK sänds. I adminvägen ger samma läge `internal_review (unmatched)` och åtgärden avbryts.
Förväntat: negativt APERAK ERC 40 eller 42. Konsekvens: testfall 8.2.1 underkänns; i drift får nätföretaget ingen kvittens. Rättning: bygg negativt APERAK (40/105 eller 42 med fältnummer) när ett entydigt bundet Z14 saknar eget Z13.

**A3. Z15 utan föregående eget Z18 verkställs inte — TROLIGT (läst SQL; adminvägen körd).**
Krav: ES-12, ES-13, TEST-46, TEST-48 punkt 1. Kod: `schema.sql:46545` och `25483` (träff söks på `rff_li_reference` = ärendereferensen i eget Z13); `prodat/prodatPriorPermissionFlow.ts:91`.
Faktiskt: tillståndet hittas bara via ärendereferensen från eget Z13. Ett Z15 som nätföretaget sänder på eget initiativ (kunden återkallar, utflytt) med egen ärendereferens blir stående, och tillståndet förblir aktivt. I adminvägen: `internal_review (state_authority_unavailable)`. Ett tillstånd kan inte heller finnas utan eget sänt Z13 och mottaget Z14.
Förväntat: slut = `DTM+164`; tillståndets id (`RFF+Z09`) och anläggningen pekar ut tillståndet. Konsekvens: ett avslutat tillstånd visas som aktivt tills någon handlägger det; testfall 9.1.1 kan inte genomföras. Osäkerhet: vilken ärendereferens nätföretagen faktiskt sätter i ett Z15 utan Z18 är inte fastställt i specifikationen. Rättning: sök tillståndet på tillståndets id och anläggning inom bolaget och miljön när ärendereferensen inte ger träff, och gör det möjligt att lägga upp ett testtillstånd med fast id.

**A4. Mätvärden i rollen DGI utan tillstånd får ingen UTILTS-ERR — TROLIGT (läst SQL).**
Krav: beslutstabellen rad 5 och 9. Kod: `gridex_ediel_ack_replay.current_service_grant_set_v2` i `supabase/schema.sql`.
Faktiskt: positivt APERAK vägras med undantaget `ediel_ack_service_scope_current_grant_required`. Ingen kod bygger E50 eller E10 av det skälet. Förväntat: UTILTS-ERR E50 (E10 om anläggningen är okänd), inget lagrat. Konsekvens: meddelandet blir okvitterat. Om värdet då redan är lagrat är inte utrett. Rättning: låt saknat tillstånd ge ett funktionsfel E50 per transaktion före lagring.

**A5. Sen rapport eller rättelse efter avslutat tillstånd nekas — TROLIGT (läst SQL).**
Krav: beslutstabellen rad 8. Kod: samma funktion; kräver tillstånd i läge `active/approved/partially_approved` och anläggningsrad i läge `approved/active`.
Faktiskt: när Z15 passerat sätts anläggningen till `ended` och ingen period godtas längre. Förväntat: värden för tid inom tillståndsperioden tas emot och lagras. Konsekvens: rättelser för den sista perioden går förlorade. Rättning: pröva mätvärdets period mot tillståndets period även för avslutade tillstånd.

**A6. Syfte krävs och sänds även för juridisk person — BEKRÄFTAT (läst kod och kört).**
Krav: ES-02. Kod: `services/reporting.ts:13`; `schema.sql:33416`. Faktiskt: utan syfteskod stoppas Z13 för företag; med syfteskod sänds `CCI++Z24`. Konsekvens: företagskunder kräver en påhittad rättslig grund. Mottagaren får inte avvisa ett överflödigt villkorat fält, så risken för avvisning är låg. Rättning: tillåt "syfte saknas" när kunden är klassad som icke-privat.

**A7. Kund-id kontrolleras inte i Z13 — BEKRÄFTAT (kört).**
Krav: ES-03. Kod: `prodat/customerIdentity.ts:33`. Faktiskt: värdet `19680502` i fältet för personnummer byggs som `NAD+UD+19680502:SE2:260`. Förväntat: födelsedatum får inte sändas. Rättning: kräv tolv siffror med giltig kontrollsiffra (tio för organisationsnummer) före bygge.

**A8. Z18: orsak, tillståndets id och ärendereferens — BEKRÄFTAT i byggaren (kört), underlaget läst.**
Krav: ES-13, ES-24, ES-25. Kod: `servicePermission.ts:42, 61–63`; `flows/prodatServicePermission.ts:55`.
Faktiskt: (a) Z18 byggs med B79 om underlaget säger det; kravet anger B80 för eget Z18. (b) Saknas tillståndets id byggs filen utan `RFF+Z09` och utan fel. Databasen fyller normalt i värdet, men byggaren kontrollerar det inte. (c) Z18 bär samma ärendereferens som det ursprungliga Z13. Om det är rätt är inte fastställt i specifikationen; risken är avvisning som ärendedubblett.
Rättning: lås orsaken till B80, gör `RFF+Z09` obligatorisk i byggaren och bekräfta ärendereferensens form mot anvisningen.

**A9. Godkännande efter tre veckor stoppas inte — BEKRÄFTAT på beslutsnivå (kört), verkan läst.**
Krav: ES-06 och raden "Godkänt för sent". Kod: `schema.sql:28274` läser `DTM+693` som `permissionTime`; värdet används inte i `apply_permission_group_v1`. Verifierat: `inb.out` fall 16. Rättning: jämför `DTM+693` mot Z13:s sändtid och lägg meddelandet i handläggning när mer än 21 dagar gått.

**A10. Tillståndet saknar upplösning, mätmetod och riktning som egna fält — TROLIGT (läst SQL).**
Krav: ES-08. Kod: `schema.sql:28274` och `25483`. Konsekvens: mätvärden kan inte prövas mot tillståndets upplösning. Rättning: lagra `DTM+354`, mätmetod, riktning och `DTM+693` per anläggning.

**A11. Z15C kräver identiskt slutdatum — TROLIGT (läst SQL).**
Krav: ES-24. Kod: `schema.sql:25483` (`x->>'permissionEnd'=a->>'permissionEnd'`, annars `z15c_original_ending_not_bound`). Konsekvens: ett Z15C med avvikande `DTM+164` blir stående; avslutet ligger kvar. Rättning: knyt Z15C på ärendereferens, tillståndets id och anläggning.

**A12. Adminvägens koppling kräver testflagga i testmiljön — BEKRÄFTAT (kört).**
Krav: TEST-20, TEST-21. Kod: `prodat/prodatPriorPermissionFlow.ts:45`. Faktiskt: portalen sänder aldrig testflagga; ett Z14 eller Z15 därifrån ger `scope_unavailable` och kvittensåtgärden avbryts. Verifierat: `prior.out`. Om den automatiska vägen har samma krav är inte utrett. Rättning: ta bort kravet på testflagga för mottagna meddelanden; miljön avgörs av postlådan.

**A13. Aktörstest i produktionsmiljön är spärrat — TROLIGT (läst kod).**
Krav: TEST-10, TEST-21. Kod: `actorTesting.ts:553`, `productionReadiness.part-2.ts:731–740`, `sources/sourceOwnerReads.ts:38`. Faktiskt: 91100 får inte vara motpart i produktion, och inget vid mottagning skiljer ut 91100 så att omärkta testmeddelanden på produktionsadressen blir utan produktionsverkan. Kodens modell är att aktörstest körs i miljön `test`. Rättning: inför en uttrycklig testmotpart 91100 i produktionsmiljön vars meddelanden kvitteras men aldrig ger affärsverkan.

**A14. Saknade funktioner:** 21-dagarsspärr för ny begäran (ES-14), bevakning av rapporteringsstart (ES-10), inflyttskontroll (ES-H06), avgifter och frister per nätföretag (ES-32, ES-N31), energidelning (ES-28).

## 3. Tidigare fynd

| Fynd | Krav här | Stämmer det fortfarande? |
|---|---|---|
| N1 (äldre Z14-hantering) | ES-08, ES-09 | Koden är oförändrad (`lib/inbound-mail/inboundStatusUpdater.ts:104–110, 742–806, 989`). Den slår bara till när det utgående ärendet har källtypen `metering_permission` eller `grid_owner_data_request`. Den levande Z13-vägen skapar ärenden med källtypen `manual`, och ingen annan kod som skapar källtypen `metering_permission` hittades. Risken gäller därför äldre poster. Koden bör ändå tas bort. |
| F6 (testflagga jämförs inte med miljö) | TEST-20, TEST-21 | Stämmer. Därtill kräver adminvägen tvärtom testflagga i testmiljön (A12). |
| F7 (dubblettindex utan miljö) | TEST-10 | Inte omprövat. Blir skarpt om aktörstest ska gå i produktionsmiljön. |
| N6 (27.A) | ES-28 | Stämmer. |
| P12 i del 2 ("Z13 byggs inte utan bedömt syfte") | ES-01, ES-02 | Stämmer, men är för snävt: i produktion byggs Z13 aldrig (A1), och företag kan inte sakna syfte (A6). |
| E2 i del 2 ("kanonisk väg ej körd") | ES-08 | Fortfarande inte körd; nu läst i sin helhet. |
| E3 i del 2 (delmängd av anläggningar) | ES-07 | Läst SQL bekräftar hantering per anläggning. |
| A1 i del 2 (APERAK på PRODAT, ej verifierat) | ACK-T27 | Beslut, felkod, fältnummer och text är nu körda för Z14 och Z15. |
| F1–F5, F8–F12, N2–N5 | — | Rör inte detta område. |

## 4. Summering

Rader i tabellerna: 100 (grupperade TEST-rader räknade per krav-ID; beslutstabellens rader räknade som de står).

| Status | Antal |
|---|---|
| UPPFYLLT (varav 7 enbart läst SQL och 3 bara i testmiljö) | 21 |
| DELVIS | 28 |
| AVVIKER | 8 |
| SAKNAS | 9 |
| GÄLLER INTE | 14 |
| EJ PRÖVAT | 20 |

Avvikande rader: ES-02, beslutstabellen rad 5/9 och rad 8, ACK-T26, TEST-10, TEST-20, TEST-21, TEST-48. A1 (Z13 i produktion) ligger som DELVIS på ES-01 och som förbehåll "testmiljö" på ES-04, ES-18 och ES-21.
