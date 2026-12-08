# Ediel i Gridex OPS mot gällande svenska regler — granskning 2026-12-03

Granskad kod: `main` vid `bf0689f`. Inga kodändringar är gjorda. Alla prov är körda lokalt med syntetiska data; inget har sänts till marknaden eller Svenska kraftnät och inga anrop har gjorts mot produktionsdatabas.

## Läs detta först: vad granskningen täcker och inte täcker

> Rapporten har två delar. Del 2 (sist i filen) fortsätter med PRODAT/APERAK-reglerna, utgående bygge, energitjänsteföretagets tillstånd, API-behörighet och UTILTS funktionskontroll, och innehåller den reviderade rättningsordningen. Texten nedan beskriver läget efter del 1.

Granskningen blev smalare än uppdraget. Fem parallella delgranskningar avbröts av kontots användningsgräns innan de hann rapportera, och arbetet gjordes därefter om i en enda genomgång. Följande gäller:

- **Fastställt och kontrollerat:** källregistret (mot Edielportalen och elmarknadshandboken.se i dag), kuvert- och syntaxkontrollen, CONTRL-bygget, den inkommande vägens parser, tenant-upplösningen, kvittensmatchningens bolagsavgränsning, unika index och RLS i schemat, PRODAT-fältmatrisen, tidsfristerna, UTILTS-valideringen av E66 och de två lagringsvägarna för mätvärden.
- **Inte granskat:** utgående filbygge för enskilda PRODAT-typer (Z03, Z13 m.fl.) mot segmentbeskrivningen, APERAK-reglerna för PRODAT på transaktionsnivå (Bilaga 4), energitjänsteföretagets tillståndskontroller (Z13–Z18) i kod, API- och adminrutternas behörighet, AI-listan, NBS/XML samt gasmarknaden.
- **Blockerat:** databasprov mot lokal Postgres. `supabase/schema.sql` använder privilegiet `MAINTAIN` (Postgres 17) och går inte att ladda i den lokala Postgres 16. Databasfynden nedan bygger därför på exakta definitioner i schemafilen, inte på körda frågor.
- **Bifogade filer är inte lästa i sin helhet.** Se täckningslistan (avsnitt 6) för vad som lästs i vilken fil. Slutsatser om regler som inte är citerade med sida ska behandlas som obekräftade.

Status i rapporten: **BEKRÄFTAT** = reproducerat med kört prov eller visat med exakt kod-/schemarad. **TROLIGT** = följer av läst kod men effekten är inte körd. **EJ VERIFIERAT** = inte kontrollerat.

---

## 1. Källregister

Kontrollerat 2026-12-03 mot [Edielportalens anvisningssida](https://www.ediel.se/Info/edielanvisningar), [systemtest](https://www.ediel.se/Info/systemtest), [aktörtest](https://www.ediel.se/Info/aktortest) och [elmarknadshandboken.se](https://www.elmarknadshandboken.se/handbok.html). Fullständiga hashar finns i `bevis/bifogade-filer.sha256`.

| Källa | Version, datum | Giltig | Officiell länk | Styr | Bindande? |
|---|---|---|---|---|---|
| Generella tekniska regler | 24.A rev 6, 2026-02-20 | fr o m 2024-04-01 / 2024-10-01 | [Document/3314](https://www.ediel.se/Portal/Document/3314) (hash lika med bilagan) | Kuvert, CONTRL, adressering, teckenuppsättning — alla roller | Ja |
| PRODAT och APERAK | **26.A/16.B rev 4, 2026-11-04** | fr o m 2026-04-01, UNH-kod E2SE6A | [Document/3338](https://www.ediel.se/Portal/Document/3338) | Leverantörsbyte, flytt, strukturdata (elhandelsföretag); tillstånd Z13–Z18 (energitjänsteföretag) | Ja |
| Uppgifter i PRODAT 26-A (Excel) | april 2026 | med 26.A | [Document/3361](https://www.ediel.se/Portal/Document/3361) | Fältmatris R/D/O per PRODAT-typ | Ja (utdrag ur anvisningen) |
| PRODAT och APERAK 27.A | rev 1, 2026-11-04 | **först fr o m 2027-04-01**, E2SE7A | [Document/3378](https://www.ediel.se/Portal/Document/3378) | Energidelning (Z13S–Z18S) | Inte i dag |
| UTILTS och APERAK (svensk) | 25-A-5 (E5SE5A rev 5), 2026-10-01 | fr o m 2026-10-01 | [Document/3364](https://www.ediel.se/Portal/Document/3364) | Mätvärden, UTILTS-ERR — alla roller | Ja |
| UTILTS User Guide (engelsk) | 25-A-5, 2026-10-01 | som ovan | [Document/3365](https://www.ediel.se/Portal/Document/3365) | Översättning | Nej, svenska gäller |
| UTILTS 25-A-3 | 2025-10-01 | föregående version | [Document/3333](https://www.ediel.se/Portal/Document/3333) | Listas fortfarande som aktuell på portalen; 25-A-4 är borttagen | Se not 1 |
| APERAK (ej PRODAT/UTILTS) | 05.B rev 5, 2026-08-07 | fr o m 2005-10-03 | [Document/3375](https://www.ediel.se/Portal/Document/3375) | Kvittens på övriga meddelanden | Ja, men berör inte de granskade flödena |
| AI-listan | 14-A-3, 2025-04-01 | fr o m 2025-10-01 | [Document/3344](https://www.ediel.se/Portal/Document/3344) (hash lika) | Avstämning av grunduppgifter | Ja; inte granskad mot kod |
| Exempelsamling objekt el | E5SE5A rev 1, 2025-04-30 | — | [Document/3336](https://www.ediel.se/Portal/Document/3336) | UTILTS-exempel | Exempel |
| Exempelsamling aggregerade serier | E5SE5A rev 2, 2025-10-01 | — | [Document/3335](https://www.ediel.se/Portal/Document/3335) | UTILTS-exempel | Exempel |
| Tidsserieprodukter | 2026-09-28 | — | [Document/2702](https://www.ediel.se/Portal/Document/2702) | Produktkoder, processtyper | Kodlista |
| Föreskrifterna och tidsserieprodukter | 2013-01-24 | — | [Document/2706](https://www.ediel.se/Portal/Document/2706) | Äldre mappning | Stöd |
| Räkneverkskoder | v1.7, 2023-02-20 | — | [Document/2882](https://www.ediel.se/Portal/Document/2882) | Registerkoder | Kodlista |
| Svensk Elmarknadshandbok | **26B, version 2026-10-01** | aktuell utgåva | [NEMHB.pdf](https://www.elmarknadshandboken.se/Dokumentation/Texter/NEMHB.pdf) (hash lika) | Processer och tidsfrister (kap. 10.2.1, 11.3) | Branschöverenskommelse; skiljer själv krav från rekommendation (§0.1.1) |
| Processkartor PK11–PK14, PK21, PK23, PK24, PK42, PK61, PK62, PK71, PK82 | filer daterade 2015 resp. 2023, aktuella på webbplatsen | — | [pdf_kartor](https://www.elmarknadshandboken.se/pdf_kartor.html) | Visuell innehållsförteckning till handboken | Stöd |
| TGT-testhandledning PRODAT/UTILTS (sv + en) | 6.0.6, 2026-08-27 | — | systemtestsidan | Systemleverantörstest | Certifieringskrav, inte marknadsregel |
| AGT PRODAT 5.0.2, AGT UTILTS 5.0.0 | 2025-05-22, 2025-04-25 | — | aktörtestsidan | Aktörstest | Certifieringskrav |
| TGT NBS 1.4.2, AGT NBS 1.4.1 | 2026-04-30 | — | test-sidorna | XML mot eSett | Certifieringskrav; inte granskat |
| TGT PRODAT Bilaga 1, gas 2-2 | — | — | systemtestsidan | Testdata gas | Testdata |

Not 1. UTILTS 25-A-5 Bilaga 1 (s. 121) säger att "aktuell samt föregående version (under en övergångstid på två veckor)" är tillåten i UNH/0057. Koden E5SE5A är densamma i 25-A-3 och 25-A-5, så övergången syns inte i filen.

**Saknas bland bilagorna:** `TGT_PRODAT_Bilaga_1-Testdata_per_testkund_version_el_4-0-5.xlsx`, `TGT_UTILTS_Bilaga_1-Testdata_per_testanl_version_el_3-1-0-v2026.xlsx` och processkarta PK41 (förändringar i elleveransåtagandet, alltså leverantörsbyte). Tre uppladdningar var dubbletter (PRODAT 26-A, Excel-matrisen, "Föreskrifterna…").

**Obekräftat:** mätföreskriften (EIFS 2025:1 enligt portalens länk) och ellagens regler om berättigad part har inte lästs i original. Kravet på kvittens inom 30 minuter citeras här ur tekniska regler §2 (s. 11), som hänvisar till föreskriften. Handbok 26B nämner kommande ändringar genom EIFS 2026:8 (kap. 13); dess ikraftträdande är inte kontrollerat.

### Vad koden pekar på i dag

| Källa | Koden anger | Gäller | Kod |
|---|---|---|---|
| PRODAT 26.A | rev 3 (260630), med filens hash som villkor | rev 4 (261104) | `lib/ediel/rulebook/guideRegistry.ts:20`, `prodat/prodat26AFieldMatrix.ts:33`, `ack/prodatCommonHeaderRejectionAuthority.ts:39`, `prodat/prodatInterchangeBatch.ts:8` |
| APERAK övriga | 05B rev 4, 2011-11-16 | 05.B rev 5 | `lib/ediel/specRegistry.ts:121` |
| Elmarknadshandboken | 26A | 26B | `lib/ediel/rulebook/deadlinePolicy.ts:36, 261, 409` |
| UTILTS | 25-A-5 från 2026-10-01 | 25-A-5 | stämmer (prov E, `bevis/utilts-prov.out`) |
| Tekniska regler | 24.A rev 6 | 24.A rev 6 | stämmer (`specRegistry.ts:135`) |

---

## 2. Reglerna i praktiken

### 2.1 Roller och vem som får sända vad

En aktör har ett enda Ediel-id oavsett hur många roller den har. Rollen framgår av Application Reference i UNB (tekniska regler §5.1 och §5.2.3, s. 28–31): `23-DDQ-PRODAT` för elleverantör, `23-DGI-PRODAT` för energitjänsteföretag. I UTILTS har fältet fyra delar (marknad, underordnad roll, meddelandetyp, informations- eller processtyp), t.ex. `23-DDQ-E66-T`, och rolldelen ska vara samma kod som i NAD/3035. CONTRL och APERAK återger originalets Application Reference oförändrad.

PRODAT enligt handbok 26B kap. 10.2.1 (s. 192–193):

| Typ | Från → till | Roll | Tidsfrist |
|---|---|---|---|
| Z01 L/LK | nytt elhandelsföretag → elnätsföretag | elhandel | före Z03 |
| Z02 L/LK | elnät → elhandel | elhandel tar emot | inom 30 min från Z01 |
| Z03 L | elhandel → elnät | elhandel | senast 14 dagar före leveransstart, tidigast 14 månader före |
| Z03 LK | elhandel → elnät | elhandel | senast inflyttsdagen, tidigast 14 månader före |
| Z03 C | elhandel → elnät | elhandel | Z03L: senast 4 dagar före start; Z03LK: senast inflyttsdagen |
| Z04 L/LK/C | elnät → elhandel | elhandel tar emot | senast 3 dagar efter Z03 |
| Z04 A / Z04 D | elnät → anvisat resp. mottagningspliktigt elhandelsföretag | elhandel tar emot | A: dag 1–3 efter inflytt; D: ±3 dagar |
| Z05 L/LK/C | elnät → nuvarande elhandelsföretag | elhandel tar emot | L: 3 dagar; LK: så fort känt |
| Z06 E/F/G | elnät → elhandel | elhandel tar emot | E: så fort känt; F/G: 10 dagar (mätmetodbyte 40 dagar) |
| Z08 H | elhandel → elnät | elhandel | senast hävningsdagen |
| Z09 B/D/E/F/G | elhandel → elnät | elhandel | B: senast 1 månad före; D/F/G: senast avtalsdagen; E: så fort känt |
| Z10 M | elnät → elhandel | elhandel tar emot | 10 vardagar efter mätarbyte |
| Z13 V / VH | berättigad part → elnät | **energitjänsteföretag** | V: senast dagens datum; VH: senast gårdagens |
| Z14 V / VH / N | elnät → berättigad part | energitjänsteföretag tar emot | inom 21 dagar |
| Z15, Z18 | avslut av rapportering resp. tillstånd | energitjänsteföretag | snarast |

Skillnaden mellan rollerna: elhandelsföretagets rätt till en anläggning följer av leveransåtagandet (Z03→Z04, slut genom Z05). Energitjänsteföretagets rätt följer av ett tillstånd som elnätsföretaget bekräftar i Z14 och som har id, status, syfte och period. PRODAT rev 4 §1.7 anger dessutom att avsändaren av Z13 förutsätts ha avtal med nätägaren, och att okänd avsändare avvisas med APERAK-kod 110. Energidelning (PRODAT rev 4 §2.3) kan användas från 2027-01-01 och ger mottagaren rollen energitjänsteföretag; de nya typerna Z13S–Z18S kommer först med 27.A.

### 2.2 Kuvert

| Del | Regel | Källa |
|---|---|---|
| UNA | Ska alltid sändas. `UNA:+.? '`. Punkt som decimaltecken. `?` släpper `' + : ?`. | Tekn. regler §4.1 |
| UNB syntax | `UNOC:3` är obligatoriskt för PRODAT, UTILTS och deras APERAK (ISO 8859-1). | §4.2, §6.1 |
| UNB parter | Ediel-id med kvalificerare `ZZ` (femsiffrigt), `14` (GLN) eller `ZZZ` (EIC). Subadress får inte användas i UTILTS. | §4.2 |
| UNB datum/tid | Lokal tid när överföringen skapades, `YYMMDD:HHmm`. | §4.2, §5.2.5 |
| UNB 0020 | Högst 14 tecken, unik över tid för avsändaren. Mottagaren ska avvisa en dubblett med negativt CONTRL. | §4.2 |
| UNB 0026 | Application Reference, alltid i PRODAT/UTILTS och deras kvittenser. | §4.2, §5.2.3 |
| UNB 0031 | `1` begär CONTRL. Ska utelämnas i CONTRL. | §4.2 |
| UNB 0035 | `1` endast för testmeddelanden, utelämnas annars. | §4.2 |
| UNZ | Antal meddelanden och samma referens som UNB. | §4.3 |
| Tecken | Styrtecken är inte tillåtna och ger negativt CONTRL. Å, Ä, Ö får inte finnas i identitetsfält. Identiteter i versaler utan blanktecken. | §6 |
| Tid i meddelandet | Sluttid vid midnatt anges `0000` (inte `2400`) i alla versioner efter EDIEL2. | §7.9 |
| Flera meddelanden | UTILTS: **inte tillåtet** med flera UNH–UNT i samma kuvert, inte heller flera juridiska mottagare. | UTILTS 25-A-5 §3.6.19 |

### 2.3 Kvittenser och felutfall

| Nivå | Regel | Källa |
|---|---|---|
| CONTRL, när | Alltid, på alla meddelanden utom CONTRL — även på APERAK. Normalt inom 3 minuter, senast 30 minuter efter att avsändaren sänt. | Tekn. regler §2.1 |
| CONTRL, vad | Endast grov EDIFACT-syntax mot UNSM: obligatoriska segment/element, format, repetitioner, UNT- och UNZ-räknare, separatorer, referenser UNB/UNZ och UNH/UNT, dubblett av interchange-id. Inga kontroller mot Ediel-anvisningen. | §2.1.2 |
| CONTRL, särskilt | Avslutande blanktecken i dataelement är inte tillåtet. Inledande nollor godkänns i alfanumeriska fält men ger negativt CONTRL i numeriska. | §2.1.1, §2.1.2 |
| CONTRL, form | `UNH+1+CONTRL:2:2:UN:EDIEL2'`, ett UCI med originalets referens (första 14 tecken), avsändare och mottagare samt kod `1` (godkänt) eller `4` (avvisat). Utfallet gäller hela överföringen. | §2.1.3–2.1.4 |
| APERAK, när | Obligatoriskt för alla EDIFACT-meddelanden utom PRODAT Z01. Inom 30 minuter. Negativ kvittens ska sändas även om kvittens inte begärts. | §2.2 |
| APERAK, nivå | Meddelandenivå eller detaljnivå (per transaktion/anläggning). | §2.2 |
| APERAK, en gång | Efter negativt APERAK får inget positivt sändas, och omvänt. Senare upptäckta fel hanteras manuellt. | §2.2 |
| UTILTS, tre steg | Anvisningskontroll (Bilaga 1): saknat obligatoriskt fält ger kod 41, fel kod/innehåll ger kod 42, med fältnummer i FTX. Felaktiga transaktioner rapporteras i APERAK och går inte vidare. Korrekta transaktioner går till funktionskontroll (Bilaga 2), där fel ger UTILTS-ERR i stället för APERAK. | UTILTS 25-A-5 Bilaga 1 s. 120; tekn. regler §2.2 |
| R/D/O/X | Ett villkorat fält (D) vars villkor inte är uppfyllt, eller ett fält som inte används (X), ska accepteras. Mottagaren får bortse från innehållet, och fel i det får inte ge negativt APERAK. Segment som varken finns i UN/EDIFACT eller anvisningen ska avvisas. | Tekn. regler §7.5 |
| Loggning | Utväxlingslogg ska sparas i minst 30 dagar. | §7.7 |

### 2.4 UTILTS: tid, period och värden

| Regel | Källa |
|---|---|
| Tidzon anges alltid. I Sverige används svensk normaltid, UTC+1, hela året: `DTM+735:?+0100:406'`. Ett dygn har därför alltid 96 kvartar, även vid omställning till och från sommartid. | 25-A-5 §3.6.1, s. 122 |
| En period gäller från och med start till men inte med slut. | §3.6.2 |
| Leveransperiod (DTM 324, format 719) får inte ligga i framtiden för E30, E31, E66, S01, S05, S07. Samma gäller meddelandedatum (137), registreringstidpunkt (597) och senaste uppdateringstidpunkt (368). | Bilaga 1, s. 121–123 |
| Upplösning: `15` eller `60` med format 806; `60` endast efter överenskommelse för värden efter 2023-11-01. | Bilaga 1, s. 123 |
| Dokument-id ska vara unikt över tid; annars kod 42. | Bilaga 1, s. 121 |
| All energi rapporteras, även kända nollor. | §3.6.13 (enligt §1.8) |
| Från 25-A-4: ingen kontroll mellan mätarställning och energi; E19 och Z03 har utgått. | §1.8 |

---

## 3. Flödet i Gridex OPS

### Inkommande

1. Cron `/api/internal/inbound-mail/cron` → `runInboundEdielMailEngine` (`lib/inbound-mail/edielMailboxPoller.part-3.ts:13`) hämtar post och lagrar råmail och bilagor innan något tolkas.
2. `processInboundEmailMessage` (`lib/inbound-mail/edielInboundProcessor.ts:100`) slår ihop mailets EDIFACT-källor till en text (rad 217–222) och anropar `parseInboundEmailContent` → `parseEdifactPayload` (`edielEmailParser.ts:91`).
3. `resolveTenantForInboundEdiel` → `resolveInboundTenantFromIdentifiers` (`lib/ediel/tenant/resolveInboundTenant.ts:442`) avgör bolag. Miljön tas från postlådan.
4. Matchning mot utgående (`inboundMatcher.ts`) och mätpunkt, alltid med `company_id`.
5. Kvittenser (CONTRL/APERAK in) går till `applyCanonicalInboundAckStatusUpdate` efter `verifyInboundAckTransportCorrelation`. Övrigt lagras som en rad i `ediel_messages` (`inboundStatusUpdater.ts:314`).
6. `processInboundEdielMessage` (`lib/ediel/flows/inboundProcessing.ts:933`) kör `validateEdifactSyntax`, skapar CONTRL, löser tenant igen, kör kanoniskt regelbeslut och skapar APERAK/UTILTS-ERR via `autoAckOrchestrator` och outbox.

### Utgående

`intent`/`orchestrator` → byggare → `EdifactEnvelopeCodec.encode` (`lib/ediel/core/edifactEnvelopeCodec.ts:136–147`) → `createOutboxItem` → cron `/api/ediel/outbox/process` → `claimOutboxItems`, som för varje rad kräver bolagets beslut för `ediel.production.send` eller `ediel.test.process` (`lib/ediel/outbox/claimOutboxItems.ts:75, 139`). Den allmänna cron-rutten ignorerar uttryckligen ett medskickat `companyId`.

---

## 4. Regelmatris

| # | Krav | Källa | Kod | Bevis | Status |
|---|---|---|---|---|---|
| K1 | UNA valfria separatorer och släpptecken tolkas | Tekn. §4.1 | `core/una.ts`, `core/edifactTokenizer.ts` | `bevis/env.out` fall 5 | Verifierat |
| K2 | UNB/UNZ-referens och UNZ-antal kontrolleras | §2.1.2 | `core/edifactValidation.ts:82–93` | fall 7a, 7b | Verifierat |
| K3 | UNT-räknare och UNH/UNT-referens kontrolleras | §2.1.2 | `edifactValidation.ts:119–135` | fall 2 | Verifierat |
| K4 | UNB/0035 får bara vara `1` eller utelämnas | §4.2 | `edifactValidation.ts:71–77` | `bevis/ti.out` | Verifierat |
| K5 | Styrtecken ger negativt CONTRL | §6 | `core/syntaxValidator.ts` | fall 7e: godkänns | **Fel** (F4) |
| K6 | Avslutande blanktecken i dataelement avvisas | §2.1.1 | samma | fall 7f: godkänns | **Fel** (F4) |
| K7 | Inledande nollor i numeriskt fält ger negativt CONTRL | §2.1.2 | samma | fall 7g: godkänns | **Fel** (F4) |
| K8 | CONTRL: ett UCI, kod 1/4, originalets parter och referens | §2.1.3 | `contrlEngine.ts:61–76` | fall 1: `UCI+ICH1+11111:ZZ+22222:ZZ+1` | Verifierat |
| K9 | UTILTS: högst ett meddelande per kuvert | UTILTS §3.6.19 | `edifactValidation.ts:139` (endast varning) | fall 1 | **Fel** (F2) |
| K10 | Varje meddelande i en överföring behandlas för sig | §2.1.2 | `edielEmailParser.ts:91–262` | fall 1: plattas till ett | **Fel** (F2) |
| K11 | Ett mail med flera överföringar hanteras | — | `edielInboundProcessor.ts:217` | fall 3, 3b | **Fel** (F3) |
| K12 | ISO 8859-1 med åäö avkodas rätt | §6.1 | `inbound-mail/mimeCharset.ts:85` | fall 8 | Verifierat |
| K13 | Testflagga stämmer med miljö vid mottagning | §4.2 | endast `meterChangeSourceBirthProfile.ts:56` (Z10) | sökning, se F6 | **Fel** (F6) |
| K14 | Utgående UNB: `UNOC:3`, lokal tid, testflagga efter miljö, referens ≤ 14 tecken | §4.2 | `edifactEnvelopeCodec.ts:136–147`, `referenceRegistry.ts:92–100` | kodläsning | Delvis (ej kört) |
| K15 | Dubblett av interchange-id per avsändare upptäcks, avgränsat per bolag | §2.1.2 | index `ux_ediel_inbound_interchange` (`schema.sql:152524`) | schemarad | Delvis — miljö saknas i nyckeln (F7) |
| T1 | Mottagande bolag avgörs entydigt, annars hålls filen | — | `resolveInboundTenant.ts:442–507` | kodläsning | Delvis (ej kört) |
| T2 | Bolaget måste ha rätt roll för meddelandetypen | Tekn. §5.2.3 | `resolveInboundTenant.ts:481–490` | kodläsning | Delvis |
| T3 | Kvittens matchas bara mot samma bolags utskick, med omvända parter | — | `inboundTenantResolver.ts:61–75`, `inboundMatcher.ts` | kodläsning | Delvis |
| T4 | Unika nycklar bär `company_id` | — | `schema.sql:152482–152584` | schemarader | Verifierat (statiskt) |
| T5 | RLS påslagen med bolagspolicy | — | `ediel_messages`, `ediel_outbox`, `metering_values` m.fl. | schemasökning | Verifierat (statiskt), policyinnehåll ej provat |
| T6 | Produktionssändning kräver bolagets aktivering | — | `outbox/claimOutboxItems.ts:75, 139` | kodläsning | Delvis |
| P1 | Fältmatris R/D/O/– per PRODAT-typ | Excel 26-A | `prodat/prodat26AFieldMatrix.ts` | `bevis/prodat-matris-jamforelse.out`: 962 celler, 0 avvikelser | Verifierat |
| P2 | Tidsfrister per typ | Handbok 26B s. 192–193 | `rulebook/deadlinePolicy.ts:77–146` | rad-för-rad-jämförelse | Verifierat i sak; utgåvan anges som 26A |
| P3 | PRODAT 27.A (E2SE7A) tillämpas inte i dag | 27.A omslag | syntaxnivån godkänner koden (fall 7d); policy­nivån ej provad | — | Ej verifierat |
| P4 | Rev 4: sammanslagning av långa företagsnamn | PRODAT Bilaga 3, s. 119 | `prodat/customerIdentity.ts:92` | kodläsning | Delvis (F8) |
| P5 | Rev 4: fält 513 vid energidelning; Z06E efter Z09E | §2.3; Bilaga 1 | — | — | Ej verifierat |
| U1 | Normaltid: 96 kvartar även på omställningsdygn | UTILTS §3.6.1 | `utiltsEngine.ts` | prov A1–A4 | Verifierat |
| U2 | Fel antal observationer avvisas per transaktion | Bilaga 2 | samma | prov B2, B3, D3 | Verifierat |
| U3 | Giltig transaktion påverkas inte av felaktigt syskon | Bilaga 1 s. 120 | samma | prov D1, D3 | Verifierat |
| U4 | Leveransperiod får inte vara framtida | Bilaga 1 s. 123 | endast DTM 137 kontrolleras (`utilts/headerGuide.ts:207`) | prov B9 | **Fel** (F5) |
| U5 | Period med slut före start avvisas | §3.6.2 | — | prov B8 | **Fel** (F5) |
| U6 | Enhet kontrolleras | Bilaga 1 | samma | prov C13, C14 | Verifierat |
| U7 | Decimalformat (punkt, inget tecken, ingen exponent) | Tekn. §4.1 | samma | prov C3, C15–C17 | Verifierat |
| U8 | Rätt anvisningsversion väljs efter datum | 25-A-5 omslag | `core/messagePolicy.ts` | prov E | Verifierat |
| U9 | Ogiltig version i UNH/0057 ger APERAK kod 42 | Bilaga 1 s. 121 | kastar `ediel_guide_resolution_missing` | prov E6, E7 | **Fel** (F9) |
| U10 | Rollkod i Application Reference stämmer med NAD | Tekn. §5.2.3 | — | prov F3 | **Fel** (F10) |
| U11 | Varje observation lagras med rätt tid, enhet och period | — | `inboundStatusUpdater.ts:809–911` | kodläsning | **Fel** (F1) |
| U12 | Rättelse ersätter tidigare värde, en gång | — | `normalized_metering_values_current_canonical_uidx`; `gridex_consume_utilts_metering_v1` | schemarad | Delvis (ej kört); äldre vägen saknar ersättning (F1) |
| E1 | Energitjänsteföretag: tillståndets status, period och syfte kontrolleras före datautbyte | PRODAT §2.2, handbok 11.3 | `lib/ediel/permissions` | — | Ej verifierat |

---

## 5. Fynd, viktigast först

### F1. Äldre importväg lagrar ett enda, feltolkat mätvärde per UTILTS-meddelande — BEKRÄFTAT i kod, effekten inte körd

- **Regel:** UTILTS 25-A-5 §3.6.1–3.6.2 (normaltid, periodens gränser) och §3.6.13 (alla värden rapporteras).
- **Kod:** `importUtiltsMeteringValue`, `lib/inbound-mail/inboundStatusUpdater.ts:809–911`, anropad från `updateBusinessStatusFromInbound` (rad 932, 1013) när ett inkommande UTILTS matchar ett utgående ärende.
- **Faktiskt:** funktionen tar första QTY i hela meddelandet (rad 834) och skriver en rad i `metering_values`. Tider tolkas som UTC (`parseEdielDate`, rad 221–234) fast källan är UTC+1, så varje tidpunkt hamnar en timme fel. Periodslut söks bland kvalificerare som inte innehåller 324, så slut blir lika med start (rad 852). Saknas datum används aktuell tid (rad 851). Enheten läses inte; värdet skrivs till `value_kwh` oavsett. Raden märks `is_current: true` utan att tidigare värde ersätts. Dedupnyckeln innehåller råvärdet, så en rättelse med nytt värde ger en ny rad.
- **Förväntat:** en observation per kvart med rätt tid, enhet och period, och en rättelse som ersätter föregående.
- **Berörd roll:** elhandelsföretag och energitjänsteföretag som begärt mätvärden.
- **Konsekvens:** fakturaunderlaget läser `normalized_metering_values` (`lib/billing/underlayEngine.ts:220`) och påverkas inte direkt. Däremot läser kundportalen och CIS `metering_values` direkt (`lib/customer-portal/db.ts:332`, `lib/cis/db-data.ts:111`), så felaktiga värden kan visas för kund och handläggare. Om databasen avvisar raden (t.ex. genom en kontroll på period) skapas i stället en granskningsuppgift; det är inte provat.
- **Rättning:** ta bort funktionen och låt all UTILTS-lagring gå genom `normalizeAndStoreMeteringValue` (`lib/metering/normalizeMeteringValues.ts:180`) med bunden observation.
- **Verifiering:** integrationstest med ett E66 på 96 kvartar som matchar ett utgående ärende; kontrollera 96 normaliserade rader, tider i UTC = lokal tid − 1 h, och att en omsändning med ändrat värde ger en ny revision och en enda aktuell rad.

### F2. Flera meddelanden i en överföring plattas ihop till ett — BEKRÄFTAT (parsern), fortsatt effekt delvis verifierad

- **Regel:** tekniska regler §2.1.2 (kontroll per meddelande); UTILTS §3.6.19 (flera meddelanden per kuvert är inte tillåtet).
- **Kod:** `parseEdifactPayload`, `lib/inbound-mail/edielEmailParser.ts:91–262`; `validateEdifactEnvelope`, `lib/ediel/core/edifactValidation.ts:139`.
- **Faktiskt:** parsern går igenom alla segment i hela överföringen och låter sista UNH och BGM vinna, medan anläggningsraderna tas från första meddelandet (`ast.messages[0]`, rad 228). En överföring med Z04 för anläggning A och Z05 för anläggning B blir en post med typ Z05, dokument-id från meddelande 2 och anläggning A (`bevis/env.out` fall 1). Kuvertkontrollen ger bara en varning. En enda rad skapas i `ediel_messages`. Tabellen `ediel_message_splits` finns i schemat men används inte av någon kod.
- **Förväntat:** UTILTS med flera meddelanden avvisas. PRODAT med flera meddelanden delas och behandlas vart för sig, eller hålls uttryckligen.
- **Konsekvens:** bolagsval, rollkontroll och matchning görs på en blandad post. Meddelande 1 får aldrig egen behandling eller eget APERAK. Senare led (`prodat/prodatInterchangeBatch.ts`) har en spärr för blandade funktioner, men om den alltid stoppar före affärseffekt är inte provat.
- **Rättning:** dela på UNH–UNT före tenant-upplösning och lagra en rad per meddelande; avvisa UTILTS med mer än ett meddelande.
- **Verifiering:** prov med två PRODAT-meddelanden för två anläggningar hos samma bolag: två rader, två APERAK, rätt anläggning på vardera.

### F3. Ett mail med två EDIFACT-bilagor ger ingen kvittens, eller en sammanblandad post — BEKRÄFTAT

- **Regel:** tekniska regler §2.1 (CONTRL ska alltid sändas inom 30 minuter).
- **Kod:** `processInboundEmailMessage`, `lib/inbound-mail/edielInboundProcessor.ts:217–228`.
- **Faktiskt:** bilagorna fogas ihop med blankrader och tolkas som en text. Med UNA i båda kastar tokeniseraren `edifact_dangling_release_character` (fall 3), så jobbet faller utan CONTRL; `contrlSourceEnvelope` vägrar också bygga kvittens. Utan UNA i den andra tolkas texten som en överföring där den **andra** filens mottagare (33333) och referens gäller tillsammans med den **första** filens anläggning (fall 3b).
- **Konsekvens:** utebliven kvittens för två giltiga filer. I en delad postlåda kan två filer till olika bolag blandas i en post. Tenant-upplösningen kräver därefter juridisk mottagare i NAD och håller troligen filen, men det är inte provat.
- **Rättning:** behandla varje bilaga som en egen överföring med eget jobb och egen kvittens.
- **Verifiering:** mail med två bilagor till bolag A resp. B: två poster, rätt bolag, två CONTRL.

### F4. CONTRL godkänner tre syntaxfel som ska ge negativ kvittens — BEKRÄFTAT

- **Regel:** tekniska regler §6 (styrtecken), §2.1.1 (avslutande blanktecken), §2.1.2 (inledande nollor i numeriska fält).
- **Kod:** `validateEdifactSyntax`, `lib/ediel/core/syntaxValidator.ts:69`, som `processInboundEdielMessage` använder för CONTRL-beslutet (`inboundProcessing.ts:983, 1027`).
- **Faktiskt:** BEL-tecken i dokument-id, `RFF+LI:TXA ` och `UNT+09+1` ger alla `ok=true` (fall 7e–7g).
- **Konsekvens:** positivt CONTRL på filer avsändaren borde få tillbaka; felet upptäcks senare eller inte alls.
- **Rättning:** lägg de tre kontrollerna i kuvert-/grammatiksteget.
- **Verifiering:** tre negativa prov och ett positivt (inledande nollor i alfanumeriskt fält ska godkännas).

### F5. UTILTS med framtida eller bakvänd leveransperiod godkänns — BEKRÄFTAT

- **Regel:** UTILTS 25-A-5 Bilaga 1, s. 123: leveransperioden får inte vara framtida för E66 m.fl.; fel ger APERAK kod 42 med fält 245. Samma för registreringstidpunkt (fält 512).
- **Kod:** `runUtiltsRuntimeForMessage`, `lib/ediel/utiltsEngine.ts:1052`. Framtidskontroll finns bara för meddelandedatum (`lib/ediel/utilts/headerGuide.ts:207`).
- **Faktiskt:** period 2026-12-29–30 mottagen 2026-11-30 ger positivt APERAK (prov B9). Period med slut före start ger också positivt APERAK (prov B8).
- **Förbehåll:** provet anropar valideringen direkt, utan de policyobjekt produktionsvägen skickar med (`flows/utiltsDataRequest.part-2.ts:400`). En sökning efter framtidskontroller i UTILTS-koden gav ingen annan träff.
- **Konsekvens:** mätvärden för fel period kvitteras som godkända och kan nå lagring.
- **Rättning:** kontrollera DTM 324, 597 och 368 mot mottagningstid och att start < slut; negativt APERAK per transaktion.
- **Verifiering:** fyra prov (framtida period, framtida 597, bakvänd period, giltig).

### F6. Testflaggan i UNB jämförs inte med miljön vid mottagning — BEKRÄFTAT genom sökning

- **Regel:** tekniska regler §4.2: 0035 = `1` endast för testmeddelanden.
- **Kod:** miljön tas från postlådan (`edielInboundProcessor.ts:263–266`). Enda jämförelsen mot 0035 finns för Z10 (`inbound-mail/meterChangeSourceBirthProfile.ts:56`).
- **Konsekvens:** ett testmärkt meddelande i produktionspostlådan behandlas som produktion, och omvänt.
- **Rättning:** håll filen när 0035 och miljö inte stämmer, före affärsbehandling.
- **Verifiering:** två nekade och två tillåtna fall.

### F7. Dubblettnyckeln för inkommande överföringar saknar miljö — BEKRÄFTAT i schema, effekten trolig

- **Kod:** `ux_ediel_inbound_interchange` (`supabase/schema.sql:152524`) är unik på bolag, riktning, avsändare, mottagare och referens. Motsvarande index på `inbound_email_messages` har miljö med (rad 152536).
- **Konsekvens:** en testöverföring och en produktionsöverföring med samma referens från samma avsändare kolliderar inom bolaget. Kodens sökning efter befintlig rad filtrerar på miljö (`inboundStatusUpdater.ts:64`), hittar inget och returnerar `null`, varpå jobbet faller med `ediel_inbound_original_persistence_required`.
- **Rättning:** lägg `environment` i indexet genom en framåtmigration.
- **Verifiering:** databasprov med samma referens i test och produktion för ett bolag och samma referens för två bolag.

### F8. Koden är låst mot PRODAT revision 3; revision 4 gäller — BEKRÄFTAT (versionen), sakinnehållet delvis kontrollerat

- **Faktiskt:** se tabellen i avsnitt 1. Fältmatrisen är identisk med gällande Excel (962 celler) och tidsfristerna stämmer med handbok 26B, så de delarna är i sak aktuella.
- **Rev 4-ändringar:** (a) Bilaga 3 rekommenderar blanktecken vid sammanslagning av två namnfält bara när det första är 34 tecken. `prodat/customerIdentity.ts:92` fogar alltid ihop med blanktecken, vilket ger ett falskt mellanslag när ett företagsnamn delats mitt i ett ord vid 35 tecken. Det är en rekommendation. (b) Fält 513 vid energidelning och (c) Z06E efter Z09E är inte kontrollerade mot kod.
- **Konsekvens:** hashvillkoren betyder att koden fortsätter att intyga en källa som inte längre är den publicerade.
- **Rättning:** kvalificera rev 4 som ny källutgåva, uppdatera hänvisningarna till APERAK 05.B.5 och handbok 26B, och gå igenom (b) och (c).

### F9. Ogiltig UTILTS-version ger undantag i stället för negativt APERAK — BEKRÄFTAT i prov

- **Regel:** UTILTS Bilaga 1, s. 121: fel kod i UNH/0057 är fel innehåll, kod 42, fält 312.
- **Faktiskt:** `E5SE1B` och `E5SE4A` ger `ediel_guide_resolution_missing` (prov E6, E7).
- **Konsekvens:** avsändaren får troligen ingen applikationskvittens inom 30 minuter. Hur produktionsvägen fångar undantaget är inte provat.
- **Rättning:** avvisa med APERAK 42/312.

### F10. Rollkoden i Application Reference jämförs inte med NAD — BEKRÄFTAT i prov

- **Regel:** tekniska regler §5.2.3: rolldelen ska vara samma kod som i NAD/3035.
- **Faktiskt:** E66 med `NAD+DGI` och `23-DDQ-E66-T` godkänns (prov F3).
- **Konsekvens:** för ett bolag med båda rollerna går det inte att lita på att mätvärdena hänförs till rätt roll. Hur rollen väljs i senare led är inte spårat.
- **Rättning:** avvisa när koderna skiljer sig, och bind lagrad roll till den kontrollerade koden.

### F11. Oskyddade referenser i databasfilter — TROLIGT (läst, inte kört)

- **Kod:** `matchOutboundRequestForInbound`, `lib/inbound-mail/inboundMatcher.ts`: referenser ur inkommande fil sätts in i `.or()`-uttryck. Vägen för PRODAT-APERAK är redan skyddad enligt kodkommentaren; övriga är det inte.
- **Konsekvens:** filtret `company_id` ligger utanför uttrycket, så andra bolags rader nås inte. Inom bolaget kan en referens med komma och punkt vidga matchningen till fel utgående ärende.
- **Rättning:** använd `.in()` eller separata `.eq()`-frågor.

### F12. Isoleringsskripten bevisar inte beteende, och ett av dem faller — BEKRÄFTAT

- `ediel:two-tenant-route-isolation-regression`, `ediel:inbound-tenant-resolution-regression` och `ediel:production-send-guard-regression` läser källfiler och letar efter textsträngar; inget av dem anropar koden.
- `ediel:inbound-tenant-resolution-regression` slutar med tre `FAIL`.
- **Rättning:** ersätt med beteendetester för två bolag.

---

## 6. Täckningslista

### Bifogade filer

| Fil | Läst |
|---|---|
| Generella tekniska regler 24-A-6 | Kap. 2, 4, 5, 6, 7 i sin helhet. Kap. 3 och bilagorna A–C (SMTP, ECP) inte lästa. |
| PRODAT 26-A rev 4 | Omslag, §1.7, §2.3, delar av Bilaga 3. Kap. 2.2, 2.5–2.6, kap. 3, Bilaga 1, 2, 4, 5 inte lästa. |
| Uppgifter i PRODAT 26-A (Excel) | Hela, maskinellt jämförd. |
| PRODAT 27-A | Omslag och versionskod. |
| UTILTS 25-A-5 (svensk) | Omslag, §1.8, §3.6.1–3.6.2, §3.6.19, delar av Bilaga 1. Kap. 3.7–3.9, kap. 5, Bilaga 2 inte lästa. |
| UTILTS User Guide 25-A-5 (engelsk) | Omslag. |
| APERAK 05.B.5, AI-listan 14-A-3 | Omslag. |
| Exempelsamlingarna (två) | Omslag. |
| Elmarknadshandboken 26B | Innehåll, kap. 10.2.1, kap. 13. Kap. 4, 6, 7 och 11.3 inte lästa. |
| Processkartor (tolv) | Rubrik och datum. |
| TGT/AGT-handledningar (sex) | Omslag. |
| Tidsserieprodukter, Föreskrifterna…, räkneverkskoder, TGT gas-testdata | Bladinventering. |

### Körda prov

| Prov | Kommando | Utfall |
|---|---|---|
| Kuvert och CONTRL, 25 utfallsrader | `npx vitest run --config vitest.config.mts env.test.ts` | `bevis/env.out` |
| Testflagga, 5 fall | samma, `ti.test.ts` | `bevis/ti.out` |
| UTILTS E66, 50 fall | `npx tsx utilts-prov.ts` (två körningar med identiskt utfall) | `bevis/utilts-prov.out` |
| PRODAT-matris | `python3 -I prodat-matris-jamforelse.py` | 962 celler, 0 avvikelser |
| Befintliga regressionsskript | `npm run ediel:…` (fyra) | tre gröna, ett med tre FAIL; alla strängmatchar |

Provfilerna ligger med ändelsen `.txt` så att de inte dras in i repots typkontroll.

### Kräver officiellt underlag eller motpartstest

- Om PRODAT med flera meddelanden per kuvert är tillåtet och hur det ska kvitteras (PRODAT kap. 2.1 och 4 är inte lästa).
- Om UTILTS-kvantiteter med fler än tre decimaler ska avvisas med E51 (prov C2 och C19 visar att koden gör det; regeln är inte kontrollerad).
- Giltiga statuskoder för kvantitetskvalitet. Proven C8–C11 och D2 använde troligen fel segmentform och bevisar ingenting.
- EIFS-texten om 30 minuter och ikraftträdandet av EIFS 2026:8.
- All samverkan med motpart: att portalen och nätägare godtar Gridex CONTRL, APERAK och UTILTS-ERR.

---

## 7. Rättningsordning

1. **F1** — stäng den äldre mätvärdesimporten. Minst arbete, och den enda vägen som skriver fel värden.
2. **F2 och F3** — dela inkommande post per bilaga och per meddelande före bolagsval. Samma ändring löser båda.
3. **F4** — de tre saknade CONTRL-kontrollerna.
4. **F5, F9, F10** — UTILTS-kontrollerna för period, version och roll.
5. **F6 och F7** — testflagga mot miljö, och miljö i dubblettindexet (migration).
6. **F12** — beteendetester för två bolag, så att 2–5 kan verifieras och hållas.
7. **F8** — kvalificera PRODAT rev 4 och uppdatera källhänvisningarna.
8. **F11** — byt ut `.or()`-filtren.

Därefter bör de ogranskade delarna tas i en egen omgång: utgående PRODAT-bygge, APERAK-reglerna i PRODAT Bilaga 4, energitjänsteföretagets tillståndskontroller och API-behörigheten, samt databasprov i en Postgres 17-miljö.

---

# Del 2 — fortsatt granskning (samma dag)

Del 2 täcker det som del 1 lämnade: PRODAT-anvisningens regler för innehåll och APERAK, utgående filbygge, energitjänsteföretagets tillståndsflöde, API-behörigheten och UTILTS funktionskontroll. Där del 2 ändrar en slutsats i del 1 står det uttryckligen.

## D2.1 Vad som nu är läst, och vad som fortfarande inte är det

Alla bifogade filer är fortfarande inte lästa ord för ord. Tillsammans är de omkring 2,6 miljoner tecken, vilket inte ryms i en granskningsomgång. Följande gäller efter del 2:

| Fil | Läst i del 2 | Kvar |
|---|---|---|
| PRODAT 26-A rev 4 | §2.1, §2.2 (hela fälttabellen med noteringar), §2.5, §2.6 t.o.m. mätmetod, kap. 3.1–3.4 och 3.6 (alla APERAK-regler och felkoder), kap. 4, Bilaga 1, Bilaga 4 (hela), exemplen Z03L, Z13, Z14, Z14N, positivt och negativt APERAK i Bilaga 5 | Resten av segmentbeskrivningen i §2.6 och 3.5, §2.4 (gas), Bilaga 2, övriga exempel |
| PRODAT 27-A | Maskinell jämförelse mot 26-A: 373 avvikande rader, alla om S19/energidelning, sistahandsleverantör och versionskoden | — |
| UTILTS 25-A-5 (svensk) | Kap. 4 och 5.1–5.2 (kvittensflödet), Bilaga 2 (hela funktionskontrollen) | Kap. 3.1–3.5, 3.7–3.9, resten av Bilaga 1 |
| Elmarknadshandboken 26B | Kap. 11.3–11.7 (berättigad part), §0.1 | Kap. 1–9 utom det som lästes i del 1 |
| UTILTS User Guide (engelsk), TGT-instruktioner (engelsk) | Inte lästa; de är översättningar av de svenska dokumenten | — |
| Testhandledningar, exempelsamlingar, AI-listan, APERAK 05.B.5, kodlistor, processkartor | Oförändrat från del 1 | I huvudsak olästa |

## D2.2 Regler som tillkommer

**PRODAT, flera meddelanden.** "Det är inte tillåtet att blanda olika PRODAT-funktioner i samma EDIFACT-överföring" (rev 4 §2.1, s. 15). Flera meddelanden med samma funktion i en överföring är alltså tillåtet för PRODAT, till skillnad från UTILTS. Det besvarar den öppna frågan i del 1 och skärper F2: mottagaren måste behandla varje meddelande.

**APERAK på PRODAT** (rev 4 kap. 3.2–3.3):

| Regel | Innebörd |
|---|---|
| Per anläggning | Är en anläggning fel avvisas den; övriga godkänns. Hela meddelandet avvisas inte. |
| Hela meddelandet | BGM-funktion 27 används bara i undantagsfall. Fel i sekvensnummer (fält 314: börjar inte på 1, lucka eller fel ordning) ger kod 27 och hela meddelandet avvisas (Bilaga 4). Normalfallet är funktion 34, "bearbetat". |
| Felkoder | ERC 100 = godkänd, 41 = obligatorisk uppgift saknas, 42 = fel innehåll, 40 = applikationsfel med särskild FTX-kod 100–110. Vid 41/42 anges PRODAT-fältnumret. |
| FTX-koder vid 40 | 103 meddelandedubblett (samma BGM-id), 104 ärendedubblett (samma ärendereferens), 105 anläggningen kan inte identifieras, 106 samma ärende från annan aktör, 107 aktören inte knuten till anläggningen, 108 redan knuten, 109 period där bara en tidpunkt väntas, 110 okänd eller ogiltig avsändare. |
| Koppling till original | `RFF+ACW` bär originalets BGM-id; per anläggning `RFF+LI` (ärendereferens) och `RFF+Z07` (anläggnings-id). Båda är obligatoriska i positivt APERAK, utom anläggnings-id i svar på Z13. |
| Beskrivning | Fast text: "<Fältnamn> saknas", "Felaktigt <fältnamn> XXXX", "OK". Saknas anläggnings-id eller ärendereferens ska kund-id anges i texten. |
| Omsändning | Ett rättat PRODAT efter negativt APERAK får inte ha samma meddelande-id. Omsändning av samma fil får bara ske om den inte kom fram. |
| Första gäller | Kommer samma anläggning med samma bytestidpunkt i flera meddelanden gäller det första korrekta; senare avvisas. |
| Ordning | Z04 får inte sändas på en anläggning som avvisats i APERAK. Ett Z04 som kommer före det positiva APERAK:et ska inte ge fel. |
| Extra uppgifter | Fält märkta X, eller D där villkoret inte är uppfyllt, får inte leda till negativt APERAK (Bilaga 4). |
| Fel mottagare | Negativt APERAK (applikationsfel). Når filen ingen applikation får negativt CONTRL sändas. |

**Kontroller per fält** (Bilaga 4, urval): meddelandedatum får inte ligga framåt i tiden; tidzon alltid `1`; avtalsstart i Z01/Z03 högst 14 månader fram; rapportstart och rapportslut i Z13VH får inte vara framtida; kund-id kontrolleras med checksiffra (organisationsnummer 10 tecken, personnummer 12); födelsedatum får inte användas som kund-id i Z13; anläggningens id i NAD+IT ska vara samma som i LIN; tillståndets id i Z15/Z18 ska vara känt.

Bilaga 4 anger `E2SE5A` som giltig version för elmarknaden. Det strider mot §2.6 och tekniska regler §2.2, som båda anger `E2SE6A` från 2026-04-01. Det är ett fel i källan; `E2SE6A` gäller.

**Energitjänsteföretag** (handbok 26B kap. 11.3–11.5; PRODAT rev 4):

| Steg | Regel |
|---|---|
| Z13V | Start senast dagens datum. Kräver avtal med nätägaren. Kund-id får inte vara födelsedatum. Syfte (fält 323) ska anges för privatkunder. |
| Z13VH | Start högst tre år tillbaka och senast gårdagen; slutdatum obligatoriskt och historiskt. Används inte vid energidelning. |
| Z14 V/VH | Inom 21 dagar. Innehåller bara de anläggningar kunden godkänt. Startdatum kan vara senare än i Z13. Bär tillståndets id (`RFF+Z09`), status A74, tidsstämpel (`DTM+693`), rapportstart (`DTM+90`), ev. rapportslut (`DTM+91`). Transaktionstyp S17 (V) eller S18 (VH). |
| Z14N | Transaktionstyp Z96 med status A13 (aktivt nekad) eller A76 (inte godkänd inom 21 dagar). Inget anläggnings-id. |
| Ny begäran | En Z13 som inte godkänts får begäras på nytt först efter 21 dagar. Tillkommande anläggningar kräver ny Z13. |
| Avslut | Energitjänsteföretaget sänder Z18; nätägaren bekräftar med Z15 B80. Nätägaren kan själv sända Z15 med B79 (kunden återkallar) eller E37 (nätavtalet upphör). Z15C återtar ett felaktigt avslut. |
| Rapportering | Sker som till elhandelsföretag och enligt uppgifterna i Z14. |

**UTILTS, funktionskontroll** (25-A-5 Bilaga 2, s. 130–132) ger UTILTS-ERR per transaktion: E10 okänd anläggning, E49 nätområde, E29 produkt, E50 ogiltig period, E47 inget pågående byte, E73 enhet, E61 mätare, E62 register, E51 decimaler, E87 antal observationer, E14 annat. För E50 gäller bland annat: slut får inte ligga före start; med kvarts- eller timupplösning får perioden vara högst ett dygn (utom när både period och avräkningsmetod är månad); periodens slut får inte vara senare än registreringstidpunkten; uppmätta värden får inte ligga i framtiden. För E51: kvartsvärden 0–3 decimaler, månadsavräknade värden hela kWh.

Kvittensordningen (kap. 4): fel i huvudet ger negativt APERAK för hela meddelandet. Annars kvitteras varje transaktion — negativt APERAK vid anvisningsfel, UTILTS-ERR vid funktionsfel, positivt APERAK annars. Ett APERAK får inte blanda godkända och avvisade transaktioner. Positivt APERAK betyder att transaktionen "kommit in och lagrats".

## D2.3 Nya rader i regelmatrisen

| # | Krav | Källa | Kod | Bevis | Status |
|---|---|---|---|---|---|
| P6 | Z03L byggs med rätt segment i rätt ordning | PRODAT Bilaga 5, s. 128 | `prodat/engine.ts:186`, `builders/profileRenderer.ts` | `bevis/live.out` fall 1: samma segment som exemplet, inklusive `NAD+Z02` | Verifierat |
| P7 | Application Reference följer rollen | Tekn. §5.2.3 | `core/applicationReferenceResolver.ts` | `live.out`: `23-DDQ-PRODAT` för Z03 | Verifierat för Z03; Z13 ej byggt |
| P8 | Balansansvarig (fält 262) obligatorisk i Z03 | PRODAT §2.2 | `profileRenderer.ts:377–379` | `live.out` fall 2: byggs utan, inga fel | **Fel** (N2) |
| P9 | Z03 sänds bara inom tillåtet fönster | Handbok 10.2.1 | `operations/supplierSwitchScheduler.ts` | `bevis/win.out`: 14 dagar, 14 månader, LK samma dag, svensk tid | Verifierat (fönstret); att det inte går att kringgå vid sändning ej verifierat |
| P10 | Tecken utanför ISO 8859-1 konverteras | Tekn. §6.1.1 (rekommendation) | — | `live.out` fall 6, `out.out` fall 6 | Delvis (N3) |
| P11 | Företagsnamn över 35 tecken delas på två fält | PRODAT Bilaga 3 | `prodat/render/segments.ts` | `live.out` fall 5: undantag | **Fel** (N3) |
| P12 | Z13 byggs inte utan bedömt syfte och avgränsad begäran | PRODAT §2.2 fält 323 | `prodat/prodatDependentConditionEngine.ts` | `live.out` fall 7: stoppas | Verifierat |
| P13 | 27.A tillämpas inte i dag | 27.A omslag | ingen förekomst av `E2SE7A` eller `S19` i `lib/ediel` | sökning | Verifierat; ersätter P3 i del 1 |
| A1 | APERAK per anläggning, felkoder 40/41/42/100, ACW/LI/Z07 | PRODAT kap. 3 | `ack.ts`, `flows/receivedProdatStructuralAcks.ts` | — | Ej verifierat |
| A2 | Dubblett av meddelande-id ger 40/103 | PRODAT §3.3 | `inbound/duplicateResponses.ts` | — | Ej verifierat (koden finns, inte körd) |
| E2 | Godkänt Z14 aktiverar tillståndet med id, start och status | PRODAT Bilaga 5; handbok 11.3.3 | äldre: `inboundStatusUpdater.ts:742–806`; kanonisk: RPC `ediel_apply_permission_source_v1` | `bevis/z14.out` | **Fel** i äldre vägen (N1); kanonisk väg ej körd |
| E3 | Z14 med delmängd av anläggningar hanteras per anläggning | Handbok 11.3.2 | `permissions/permissionMarketTransition.ts:35–72` | kodläsning | Delvis (ej kört) |
| U13 | Period över ett dygn med kvartsupplösning avvisas (E50) | UTILTS Bilaga 2 | `utiltsEngine.ts` | `utilts-prov.out` B4: godkänns | **Fel** (N4), se förbehåll |
| U14 | Periodslut efter registreringstidpunkt avvisas (E50) | UTILTS Bilaga 2 | samma | prov B10: godkänns | **Fel** (N4) |
| U15 | Decimalregler E51 | UTILTS Bilaga 2 | samma | prov C2, C19 | Verifierat; besvarar öppen fråga i del 1 |
| S1 | API-rutter kräver inloggad användare med rätt bolag | — | `lib/admin/apiGuards.ts`, `production/requestedChangeHttp.ts:41`, `retention/retentionHttp.ts:33` | genomgång av alla rutter under `app/api/ediel` | Delvis (statiskt) |

## D2.4 Nya fynd

### N1. Äldre Z14-hantering markerar godkända tillstånd som nekade — BEKRÄFTAT

- **Regel:** PRODAT rev 4 §2.1 och Bilaga 5: nekad begäran är Z14N, transaktionstyp `Z96`, status A13 eller A76. `S18` är transaktionstypen för ett **godkänt** Z14VH. `E18` är koden för produktionsanläggning i fält 513.
- **Kod:** `isRejectedZ14`, `lib/inbound-mail/inboundStatusUpdater.ts:104–110`, använd av `updateMeteringPermissionFromZ14` (rad 742–806, anropad rad 989).
- **Faktiskt:** funktionen söker efter textsträngarna `Z14N`, `S18` och `E18` var som helst i filen. Ett godkänt Z14VH, ett godkänt Z14 för en produktionsanläggning och ett godkänt Z14 där anläggnings-id råkar innehålla `E18` klassas alla som nekade, och tillståndet sätts till `rejected_active` (`bevis/z14.out`). Den kanoniska klassningen i `productionInboundDecisionEngine` ger rätt svar (godkänd) för samma filer. Strängen `Z14N` förekommer aldrig i en verklig fil.
- **Dessutom:** godkänd start och slut läses ur DTM 157/194 och 36/206, men Z14 bär dem i DTM 90 och 91, så datumen sätts aldrig. Tillståndsreferensen tas ur RFF Z12/Z13/ACW eller BGM-id, men tillståndets id ligger i `RFF+Z09`; i provet sparas meddelandets id i stället för tillståndets.
- **Berörd roll:** energitjänsteföretag.
- **Konsekvens:** ett giltigt tillstånd visas som nekat, utan period och med fel id. Parallellt finns den kanoniska vägen (`applyPermissionMarketSource`), som arbetar per anläggning i databasen; de två kan ge olika besked om samma meddelande. Den kanoniska vägen är inte körd.
- **Rättning:** ta bort den äldre uppdateringen och låt endast den kanoniska vägen ändra tillstånd.
- **Verifiering:** de fyra filerna i `z14.test.ts.txt` plus ett Z14N (Z96/A76) och ett Z14 med två anläggningar varav en godkänd.

### N2. Z03 byggs utan balansansvarig utan att något fel rapporteras — BEKRÄFTAT i byggaren

- **Regel:** PRODAT rev 4 §2.2: fält 262 är R i Z03.
- **Kod:** `lib/ediel/prodat/builders/profileRenderer.ts:377–379` lägger bara till `NAD+Z02` om ett id finns. `renderProdat` (`prodat/engine.ts:127`) ger tom fellista.
- **Konsekvens:** om inget senare steg stoppar filen avvisar nätägaren den med APERAK 41/262. Om förkontrollen i `core/messageBuilder/payloadPreflight.ts` fångar det är inte provat.
- **Rättning:** låt obligatoriska fält som saknas ge fel i byggaren.

### N3. Namn som inte ryms eller inte kan kodas stoppar eller förvanskar utskicket — BEKRÄFTAT

- **Regel:** PRODAT Bilaga 3: ett företagsnamn över 35 tecken får fortsätta i det andra namnfältet. Tekniska regler §6.1.1 rekommenderar att tecken utanför ISO 8859-1 konverteras (ć→c, ł→l).
- **Faktiskt:** ett företagsnamn på 54 tecken ger undantaget `prodat_party_field_invalid`; ingen uppdelning görs. Namnet "Petrović Lesław" skrivs ut okonverterat av den levande byggaren, och den äldre byggaren kastar `edifact_character_not_iso8859_1`. Ingen konverteringsfunktion finns i Ediel-koden.
- **Konsekvens:** kunder med långa företagsnamn eller sådana namn kan inte hanteras automatiskt; i värsta fall sänds tecken som mottagaren avvisar med negativt CONTRL.
- **Rättning:** dela namn på två fält enligt Bilaga 3 och konvertera enligt tabellen i §6.1.1.
- Samma avsnitt gäller mottagning (del 1, F8a): sammanslagning ska ske med blanktecken bara när första fältet är 34 tecken.

### N4. UTILTS: två periodkontroller till saknas — BEKRÄFTAT i prov, med förbehåll

- **Regel:** UTILTS 25-A-5 Bilaga 2, avvisningsorsak E50.
- **Faktiskt:** två dygn kvartsvärden i en transaktion godkänns (prov B4), liksom en transaktion vars registreringstidpunkt ligger före periodens slut (B10).
- **Förbehåll:** endygnsregeln gäller när anledningen till transaktionen är periodisk avläsning, avräkning m.fl.; provet använde `E88` utan att koden är kontrollerad mot kodlistan.
- **Rättelse av F5 i del 1:** förväntat utfall för bakvänd och framtida period är i första hand UTILTS-ERR E50 enligt Bilaga 2. Bilaga 1 anger också "ej framtida datum" för fält 245, vilket ger APERAK 42. Båda innebär avvisning.

### N5. Testbyggaren `buildProdatMessage` hoppar över balansansvarig — BEKRÄFTAT, låg vikt

`lib/ediel/prodat/buildProdat.ts:104` tar emot `brp` men använder det aldrig och intygar `validation.ok` för ett Z03 utan fält 262 (`bevis/out.out`). Funktionen anropas bara från tester. Den bör tas bort eller rättas så att ingen bygger vidare på den.

### N6. Koden är inte förberedd för PRODAT 27.A — iakttagelse

Från 2027-04-01 gäller versionskoden `E2SE7A` och transaktionstypen `S19` för energidelning, och från 2027-07-01 ersätts anvisad elleverantör av sistahandsleverantör på elmarknaden. Inget av detta finns i koden. Det är rätt i dag, men arbetet behöver planeras.

## D2.5 Det som håller

- Z03L från den levande byggaren stämmer segment för segment med anvisningens exempel, med rätt Application Reference, testflagga efter miljö och svensk normaltid (`DTM+ZZZ:1:805`).
- Sändfönstret för Z03 räknas i svensk tid och följer handboken exakt: sista dag 14 dagar före start, första dag 14 månader före, LK till och med inflyttsdagen.
- Z13 byggs inte utan underlag för syfte och avgränsad begäran.
- Varje rutt under `app/api/ediel` går genom en behörighetskontroll som tar bolaget från användarens session. Ingen rutt tar bolags-id från klienten utom cron-rutterna, som kräver systemhemlighet. Kontrollernas innehåll och databasens omprövning är inte provade.

## D2.6 Reviderad rättningsordning

1. **F1 och N1** — stäng de äldre statusuppdaterarna i `lib/inbound-mail/inboundStatusUpdater.ts` (mätvärden och Z14). De skriver fel värden parallellt med den kanoniska vägen.
2. **F2 och F3** — en post per bilaga och per meddelande före bolagsval. PRODAT får ha flera meddelanden av samma funktion; UTILTS får det inte.
3. **F4** — de tre CONTRL-kontrollerna.
4. **F5, N4, F9, F10** — UTILTS-kontrollerna för period (E50), version och roll.
5. **N2 och N3** — obligatoriska fält och namnhantering i utgående PRODAT.
6. **F6 och F7** — testflagga mot miljö; miljö i dubblettindexet.
7. **F12** — beteendetester för två bolag.
8. **F8 och N6** — kvalificera PRODAT rev 4; planera 27.A.
9. **F11 och N5** — filter och död byggare.

## D2.7 Fortfarande inte gjort

- APERAK-bygget för PRODAT är inte kört: felkoder, fältreferens, texter, ACW/LI/Z07 och utfall per anläggning (A1, A2).
- Den kanoniska tillståndsvägen och all annan logik som ligger i databasfunktioner kräver Postgres 17.
- Övriga PRODAT-typer än Z03 är inte byggda och jämförda mot exemplen.
- Tenant-isoleringen är fortfarande inte bevisad med körda prov för två bolag.
- AI-listan, NBS/XML och gas är inte granskade.
- Motpartstest mot Edielportalen är inte gjort.
