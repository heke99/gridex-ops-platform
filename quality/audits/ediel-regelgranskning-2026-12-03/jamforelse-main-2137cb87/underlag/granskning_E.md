# Område E – APERAK för PRODAT (och UTILTS-APERAK, AI/BI, kvittensregler): jämförelse mot regelmatris v54

Kod: origin/main 2137cb87 (WT). Indata: 1 154 rader i omrade_E.jsonl.gz. Utdata: `ut_E.tsv`, en rad per id (antalet är kontrollerat mot indata, inga dubbletter).

Metod: koden lästes och kördes. Befintliga tester kördes med `npx vitest run` (alla gröna: ediel-ack-02, ediel-ack-03-10, ediel-ack-04-05, ediel-prodat-aperak-text, -text-evidence, -common-header-rejection, -utilts-runtime-cutoff, -ai-bi-inbound-registration, -prodat-aperak-inbound-consumer, -acw-match, ack-*-latest-send-guard-sql m.fl., totalt cirka 200 tester). Där ett test saknades kördes egna sonder utanför repot genom huvudvägen `resolveCanonicalRuntimeDecision` → `buildAperakDraft` (PRODAT Z01/Z06/Z10/Z15 och UTILTS E66 byggda från repots egna fixturer) och genom `parseAiBiTechnicalFile`. I tsv-filen kallas de "granskningens sond". Inga filer i repot eller WT ändrades.

Viktigt om arkitekturen: det finns två beslutsmotorer. **Huvudvägen** (`lib/ediel/core/runtimeDecision.ts` → `projectProdatDiagnostics` → `aperakEngine.renderAperakEdiel`) bygger den APERAK som faktiskt skickas. **`lib/ediel/decisionEngine.ts`** körs bara som spår (`ediel_decision_traces`, `lib/ediel/flows/inboundProcessing.ts:503`, visas i `lib/ediel/operations/automationDashboard.ts:190`). De kända kandidaterna i decisionEngine (punkt 7 nedan) påverkar alltså inte det som skickas. De gör däremot spåret och dashboarden missvisande.

## (a) Antal per utfall

| Utfall | Antal | varav KÄLLA / HÄRLEDD / BESLUT / GRIDEX / PROV |
|---|---|---|
| OK | 697 | 526 / 166 / 0 / 5 / 0 |
| FEL | 24 | 20 / 4 / – / – / – |
| FEL MOT BESLUT | 1 | – / – / 1 / – / – |
| SAKNAS I KODEN | 183 | 81 / 100 / 1 / 1 / 0 |
| EJ PRÖVAD | 249 | 107 / 132 / 0 / 5 / 5 |
| **Summa** | **1 154** | |

115 av de 183 SAKNAS-raderna är A 05.B.5 (Allmän APERAK för DELFOR/MSCONS), se 2.9.

## (b) Viktigaste FEL och SAKNAS, per sakfråga

### 1. A903-koderna 100, 102, 104–108 och 110 genereras inte (SAKNAS, 17 rader)
- Rader: AP-PRODAT-A903, V31-AK-A903-100/102/104/105/106/107/108/110, V32-AK-APP-27-HEADER, V31-AK-Z15V/Z15VH/Z15C/Z18V-HEAD, V32-AK-APP-F202-NOSUPPORT, V32-AK-APP-REVISION, V32/V31-AC-A903-106, V31-AK-A-HEAD-207, P-K-123-1-02.
- Källa: P 26.A r4 s. 95, "100 Meddelandetyp/funktion är inte implementerad i applikationen 102 Meddelandehuvudet kunde inte läsas … 105 Anläggningen kan inte identifieras …". P 27.A r1 s. 108 har exemplet `ERC+40::260' FTX+AAO++105::260+Anläggningen kan inte identifieras` för en leverantör som tar emot Z10 utan att vara leverantör för anläggningen. Det är just Gridex fall.
- Kod: den typade diagnosen tillåter bara `applicationCode: '109'` (`lib/ediel/prodat/prodatFieldDiagnostic.ts:24,120`). 103 byggs i ett separat flöde (`lib/ediel/inbound/duplicateResponses.ts:69`). Texterna finns i `lib/ediel/prodat/prodatAperakText.ts:37-48` men används bara av guidevalideringen. Sond: ett mottaget Z08, Z03 eller Z13 gav `ERC 42/223` i stället för `40/100`. Ingen gren för 105, 107 eller 110 finns i huvudvägen.

### 2. Fel mottagare (fält 208, NAD+DO) ger ingen negativ APERAK (SAKNAS, 12 rader)
- Rader: WD-17, WD-17-SVAR, RW-08, RW-08-LUCKA, RW-08-SVAR, P-K-122-1-13, V32-AF-208, V31-AF-F208, V31-AK-A208-WRONG, V31-AK-A-HEAD-208, V32-AK-APP-WRONG-ACTOR.
- Källa: P s. 90: "Om PRODAT-meddelandet skickas till fel mottagare ska ett negativt APERAK sändas (applikationsfel)."
- Kod/sond: ett Z10 med `NAD+DO+99999:160:SVK` gav **positiv** APERAK via huvudvägen. Ingen kontroll av NAD+DO mot egen juridisk identitet och ingen gren för 42/208 hittades. Delen "inget negativt efter positivt" finns (`decisionEngine.ts:518-530`, `receivedProdatStructuralAcks.ts:33-36`). Tenant- och routinglagret prövades inte och kan hålla meddelandet. Ett negativt svar byggs ändå inte.

### 3. DTM+137 (A205) i PRODAT-APERAK använder sommartid (FEL, 5 rader)
- Rader: FK-AP-PRODAT-A205, AP-PRODAT-A205, PA-205, V32-AF-A03, V31-AF-A03.
- Källa: REV4-P-02 (matrisens normalisering till P-K-122-1-08, P 26.A r4 §2.6 s. 45): "Meddelandedatum i DTM+137 är applikationens tid, i svenskt fast UTC+01 och i format 203."
- Kod: `lib/ediel/aperakEngine.ts:121-134,318` (`swedishDateTime`, `Intl` med `Europe/Stockholm`). DTM+178 i samma APERAK använder fast UTC+01 (`:321-328`), och UTILTS-APERAK använder `standardTimeMinute` (`:304`). Sommartid blir A205 alltså en timme fel och inkonsekvent mot A901. Bedömningen är härledd (R-APERAK-X-001 anger att guideraderna inte nämner offset uttryckligen).

### 4. Mottaget 205 i framtiden godtas (FEL, 3 rader)
- Rader: P-K-122-1-08, V31-AF-F205, V31-AK-A-HEAD-205.
- Källa: Bilaga 4 s. 122, fält 205: "Korrekt datum/rätt format (CCYYMMDDHHmm), ej framåt i tiden".
- Kod/sond: ett Z10 med `DTM+137:209909171200:203` gav positiv APERAK. `lib/ediel/prodat/prodatHeaderDateRejection.ts:31-36` kontrollerar bara saknat eller felformaterat 205. För UTILTS finns framtidskontrollen (`lib/ediel/utilts/headerGuide.ts:212`), men den saknas för PRODAT.

### 5. DOC i UTILTS-APERAK får alltid 1131=SVK (FEL, 4 rader)
- Rader: AP-UTILTS-A503, U-F-108-1-09/APERAK, U-DE-115-29 (+ jfr MSG-U-APERAK).
- Källa: U 25.A-5 s. 114–115: "1131=SVK används om 1001 är S01–S07", med exemplet `DOC+E66::260+12345`.
- Kod: `lib/ediel/aperakEngine.ts:309` bygger `DOC+<kod>:SVK:260` för alla koder. Sond med ett E66-original gav `DOC+E66:SVK:260`. Testfixturerna för guiden använder `DOC+E66::260`, medan generatorn och några tester (ediel-ack-06, -source-correlation) använder `:SVK:`.

### 6. Ogiltig underordnad roll 509 kopieras till UTILTS-APERAK (FEL MOT BESLUT E38 + FEL, 2 rader)
- Rader: AP-UTILTS-A509 (BESLUT E38) och U-F-109-1-05/APERAK (KÄLLA, tillåtna koder DDK…PQ).
- Sond: ett original med `NAD+BY` gav en APERAK med `NAD+BY` och `ERC+42 / FTX+AAO++509::260+INCORRECT DATA BY`. Själva felkoden och texten är rätt (AP-UTILTS-A509-SVAR OK). Beslut E38 säger att en ogiltig roll inte ska stå i svarshuvudet. Kod: `lib/ediel/aperakEngine.ts:314,483-490` (`utiltsSubordinateRoles` kopierar varje NAD utan part-id).

### 7. A905 för 227: "Felaktigt Kund-id" i stället för "Felaktigt kund-id" (FEL, 4 rader)
- Rader: V31-AK-Z15V/Z15VH/Z15C/Z18V-227-42.
- Källa: raden hänvisar till TGT 6.0.6 s. 63: "Felaktigt kund-id <faktiskt felvärde> vid sändning; vid mottagning godtas båda".
- Kod: `lib/ediel/prodat/prodatAperakText.ts:73` med fältnamnet `'227':'Kund-id'` (`:21`). Testet ediel-prodat-aperak-text kräver till och med `'Felaktigt Kund-id BAD'`.

### 8. Utelämnat 313 avvisar hela PRODAT (FEL med källkonflikt, 2 rader)
- Rader: V31-AK-A-F313-MISSING, V32-AK-APP-F313.
- Källa: T 24.A r7 §2.2 s. 18: "En utelämnad begäran om APERAK ska inte behandlas som ett fel." Mot detta står P Bilaga 4 s. 122: "Meddelandet får endast avvisas om fältet saknas eller inte är AB eller NA".
- Sond: ett Z10 utan BGM/4343 gav `BGM+++27`, `ERC 41/313 Kvittensbegäran saknas`. Koden följer Bilaga 4 (P-K-122-1-06 bedöms därför OK). Raderna förväntar sig T7-tolkningen, så konflikten bör avgöras.

### 9. Z10: 224 = 225 godtas (FEL, 1 rad)
- P-K-125-1-05. Källa: Bilaga 4 s. 125: "Z10: fält 224 får ej ha samma värde som fält 225". Sond: ett Z10 med `RFF+MG:NEW` och `RFF+Z02:NEW` gav positiv APERAK.

### 10. Dubblettsvaret 40/103 bryter SG4-taket (FEL, 1 rad)
- P-S-097-SG4. Källa: P s. 97, "SG4 … D 2" (högst två per SG3).
- Kod: `lib/ediel/inbound/duplicateResponses.ts:60-69` lägger RFF+Z07 och RFF+LI för **alla** objekt under ett enda ERC. Två objekt ger alltså fyra RFF i samma SG3. 209 kopieras också utan att taket på 25 tecken kontrolleras.

### 11. AI/BI-listan (FEL 4, SAKNAS 19)
- **Huvud med avslutande semikolon avvisas (FEL)**: AB-H10-AI, AB-H10-BI, AB-D21-BI, AI14-REGEL-AVGRÄNSNING. Källa (REV4-P-12, AI 14.A.3 §§1.5, 3–4 s. 5, 8, 11): "Huvud kan fyllas med avslutande semikolon…; källillustrationerna visar också ett semikolon efter huvudets version". Kod: `lib/ediel/aiListFormat.ts:31` (`fields.length!==10`). Sond: `…;Ver20140401;` gav `ai_list_header_invalid`.
- **Nätföretagets AI-fält 12–17 kontrolleras inte vid mottagning (SAKNAS, 17 rader)**: AB-D12..17-AI, AI14-AI-N-D12/13/15/16/17, R-ALLM-X-095..098, R-Z01-X-005, R-PRODAT-X-506. Källa AI 14.A.3: "Mätarnummer Ska alltid anges"; Z31/Z32; D/W/M/Q/Y; Z01/Z02/Z04 (Z04 först från 2023-11-01). Kod: `aiListFormat.ts:47` kräver bara kolumn 11, 18 och 19. Sond: AI med tomt mätarnummer och Z99/X/Z77 godtogs, likaså Z04 med FrånDatum 2023-09-01. Elhandlarsidan (tomma fält vid sändning) är OK (`:64`).
- **BI-detalj 6 kontrolleras inte (SAKNAS)**: AB-D06-BI, AI14-BI-N-D06, AI14-REGEL-NÄTSTRUKTUR. Sond: BI med nytt anläggnings-id och kodlista `X` godtogs.

### 12. Versionsprofil 27.A och datumstyrda regler saknas (SAKNAS, 6 rader)
- V22-C-K10-SVAR, P-DE-099-16, V31-AF-F312, V32-S-01-LUCKA (BESLUT, 2027-04-01): `git grep E2SE7A -- lib` ger inga träffar. E2SE6A är hårdkodad (se c).
- BD-03-LUCKA (2027-01-01): ingen bevakning av Z04L inom 24 h från egen Z03L. Källa: "Z04L ska skickas inom 24 timmar från och med mottagen Z03L … Aperak ska fortsatt skickas inom 30 minuter".
- V46-SV-ANKOMST-APERAK: ingen avisering "inom tre vardagar" vid utebliven kvittens (EIFS 2025:1). Det finns bara 30-minutersfristen.

### 13. UTILTS Bilaga 1: kodlistor saknas (SAKNAS, 3 rader)
- U-K-124-1-08 (506: bara `8716867000030` finns i lib), U-K-126-1-15 (264: KVR, KVA, 3B, K3, E08, E46, D90 och HTZ saknas), U-K-128-1-21 (309: E26/E28 saknas). Detta ligger i område F, men raderna hör till mitt område.

### 14. A 05.B.5 (DELFOR/MSCONS) saknas helt (SAKNAS, 115 + T-33, WD-10–WD-16, Ö-05)
- Det finns ingen APERAK-profil för DELFOR/MSCONS, bara familjeigenkänning (`lib/ediel/core/canonicalMessage.ts:101-103`). Om DELFOR/MSCONS ligger utanför Gridex roll bör raderna flyttas till UTANFÖR. Annars är detta en stor lucka. Jfr även A05-ERC-3055: ERC ska ha ZZZ i A 05, medan PRODAT/UTILTS använder 260. Det senare är rätt i koden.

### Det som är OK (urval, med tester)
- **BGM 27/34**: `prodatAckMessageFunction.ts:24-83`. Sond: LIN som börjar på 2 och lucka 1,3 gav `BGM+++27`, `ERC+42`, `FTX+AAO++314::260+Felaktigt Sekvensnummer <v>` (Svk3). Huvudfel i 202, 204, 206, 313 och 311 ger 27. Godkänd anläggning ger 34 med `ERC+100::260`, `FTX+AAO+++OK`, `RFF+Z07`, `RFF+LI`.
- **ERC 41/42 med A904 och A905 i huvudvägen**: `prodatDiagnosticProjection.ts:30-35` och `prodatAperakText.ts:51-77`. Sonder gav `41/209 Anläggnings-id saknas`, `41/226 Ärendereferens saknas, kundid=OWN-A`, `41/260 Nätområdesid saknas`, `41/223`, `42/223 …E99`, `42/216`, `42/508`, `42/322 …A99`, `41/227 Kund-id saknas`. Varje fel får eget ERC (nio saknade fält gav nio ERC). Guiden blockerar 41/42 utan A904 och 40 utan föreskriven text (`ackGuidePolicy.ts:205-230`).
- **30 minuter**: `EDIEL_ACK_DEADLINE_MINUTES = 30` (`lib/ediel/specRegistry.ts:49`), timer från `message_received_at` (`sla/createAckTimers.ts:25-40`).
- **Regeln om först sänd APERAK**: final kvittens med motsatt utfall blockeras (`decisionEngine.ts:518-530` `blocked_final_ack_exists`, `receivedProdatStructuralAcks.ts:35`). Det finns också SQL-skydd (ack-negative-latest-send-guard-sql-testet).
- **Kvittensfält vid avslut (Z15V/VH/C, Z18V)**: OK för 209, 226, 223, 322, 324, 325, 327 och 227 (Z15V-testet och sond), med undantag för versalen i 227-42.
- **UTILTS-APERAK**: 312/313, 1225=9, DTM 137/735, NAD MS/MR, DM/ACW och texterna MANDATORY FIELD MISSING / INCORRECT DATA <v> är OK (undantag DOC och A509 ovan).

### Gränsfall och observationer (ingen egen rad)
- LIN med tom 209-komponent (`LIN+1++:::9`) ger `42/209 "Felaktigt Anläggnings-id ?:?:?:9"` i stället för `41/209 … saknas`. Text för 42 innehåller hela kompositen i stället för bara felvärdet (även `42/216 "…157?:20261301?:102"`).
- Fallback i `lib/ediel/aperakEngine.ts:184-194`: en negativ PRODAT-APERAK utan applicationErrors får `ERC 40` med A903 `'40'` och texten "Applikationen kunde inte bearbeta meddelandet". 40 är ingen giltig A903-kod och texten är inte föreskriven. Guiden stoppar svaret (`ackGuidePolicy.ts:216`), men fallbacken bör bort. Samma kod finns som död kod i `lib/ediel/ack.ts:136-161` (`normalizeAperakErrors` anropas inte).
- **Kandidaterna från uppdraget (decisionEngine, bara spår)**:
  - `decisionEngine.ts:210-216` och `prodat/prodatAperak.ts:14` väljer 41/42 med strängmatchning (`'MISSING'` respektive `'missing'`) och sätter `fieldCode: null`. Bekräftat med sond: saknat 209 gav i spåret `41`, ingen A904 och texten "LIN-rad saknar anläggnings-id/mätpunkt." Huvudvägen ger rätt `41/209 Anläggnings-id saknas`.
  - `decisionEngine.ts:232-239,266-275` ger engelsk text för 105 ("The object could not be identified"), 41/`512` (ett UTILTS-fält) med "MANDATORY FIELD MISSING" för PRODAT, och 42 utan A904. Dessa används i testlägen och när portalfeedback finns (även i produktionsspåret).
  - `prodatAperak.ts:76-80` sätter 40/105 med fri text vid manuell granskning.
  - Fallbacken `fieldCode '40'` i `ack.ts:150-155` är död kod. Den levande motsvarigheten finns i `aperakEngine.ts:186-189`, se föregående punkt.

## (c) Hårdkodning och dubbletter (underlag för "en regel i en fil")

| Regelvärde | Var det står |
|---|---|
| A903-texter (100–110) | `lib/ediel/prodat/prodatAperakText.ts:37-48` (huvudkälla). Dubbletter: `inbound/duplicateResponses.ts:69,74` ("Dubblett av meddelandet" inline), engelska varianter i `rulebook/mapEdielError.ts:22-30`, `decisionEngine.ts:236,270`, `prodat/prodatAperak.ts:79`, `app/admin/ediel/system-tests/actions.part-2.ts:485`, `testing/aperakErrorRuleRegistry.ts:69,84,684,770,967`, `testing/prodatPermissionEngine.ts:359` och i DB: `supabase/migrations/20260605183000_batch4_canonical_edifact_rulebook.sql:165-172`, `20260530123000_…aibi_imports.sql:355`, `20260611123000_…tenant_automation.sql:415` |
| Fel ERC för 322/324 | `rulebook/mapEdielError.ts:25-26` (ERC 41 + "INCORRECT DATA - permission status") och samma i SQL-migreringen `20260605183000…:167-168`. Huvudvägen ger rätt 42 |
| ERC 41/42-val | Typat i `prodatDiagnosticProjection.ts:33` och strängbaserat i `decisionEngine.ts:212` och `prodat/prodatAperak.ts:14` |
| 30 minuter | `lib/ediel/specRegistry.ts:49` (konstant); dubblett `supabase/migrations/20260904090000_z01_parallel_sla_watchdog.sql:53` (`interval '30 minutes'`) |
| E2SE6A / APERAK:D:96A | 62 träffar i lib (utom testing), bl.a. `ack.ts:876,926`, `inbound/duplicateResponses.ts:66`, `core/messageBuilder/segmentSchema.ts:99-100`, `core/edifactReferenceConstraints.ts:19`, `ack/inboundAckOutcome.ts:38`, `rulebook/ackGuidePolicy.ts:20`. Ingen datumstyrning till E2SE7A |
| E5SE5A | 70 träffar i lib, bl.a. `ack.ts:875,877,925,927`, `rulebook/ackGuidePolicy.ts:21,28` |
| BGM 27/34 | Beslut i `prodat/prodatAckMessageFunction.ts:83`. Dubblett `inbound/duplicateResponses.ts:67` (`BGM+++27` inline), tillåtna värden `ackGuidePolicy.ts:20` |
| Kodlistansvarig 260 och DOC-format | Inline i `aperakEngine.ts:309,405,408` och i `ackGuidePolicy.ts:20-21` |
| Svensk tid | Två funktioner med olika semantik: `aperakEngine.ts:121` (`swedishDateTime`, sommartid) och `prodat/render/dates` (`prodatNowDate203`, fast +01) |
| Fältnamn A905 | En källa `prodatAperakText.ts:5-27`, som guiden använder (bra). Undantaget versal "Kund-id" mot TGT |
| AI-format | `aiListFormat.ts:31,44` (10 respektive 22 kolumner hårdkodat) och version via `rulebook/guideRegistry.ts:346` |
| Felnormalisering | Två kopior av `normalizeAperakErrors`: `ack.ts:136-161` (död) och `aperakEngine.ts:156-195` |

## (d) EJ PRÖVAD (249) och varför
- **85 UTILTS Bilaga 1-rader** (U-K-123…128): mottagningskontroll av UTILTS-transaktionsfält. Den hör till område F. Att fälten ska finnas styrs av `rulebook/utiltsFieldMatrix.ts`, men värdekontrollerna prövades inte fält för fält. Ett stickprov visade att tre kodlistor saknas (13 ovan).
- **32 PRODAT Bilaga 4-rader med fältkontroll** och **28 rader utan kontrolltext** (bara fältnamn). Fältvalideringen hör till område B1/C/D. Kvittensformen är generisk och prövad, men inte detekteringen per fält.
- **Processrader** för Z04A/Z04C, sistahand 27.A, bilateral Z25 och LI-kedjor Z15/Z18 (cirka 45 rader): de hör till område C/D eller kräver avtals- och historikdata.
- **Nätföretagets skyldigheter** (EIFS 11 kap. 5 §, VD01-115, V22-EU-02, BD-03-SVAR, TD-07).
- **7 rubrikrader** ur källtabellerna och 5 UTILTS-UNH-rader (område A/F).
- **5 PROV-rader**: kopplade till regler i andra områden (FK-PF-Z04-Z25-202) eller kräver tidsserier som saknar körbart test (BP-03, V31-AK-A-Z18-E37).
- **Unikhet över tid** för mottaget UTILTS-dokument-id och transaktionsnummer (kräver historik), samt A05-REGEL-RÄCKVIDD (vad som byggs om APERAK begärs för ett MSCONS-original prövades inte).
- P-K-122-1-11 och V31-AF-F207: kontrollen mot Ediel-registret ("godkänd aktör") hittades inte i tid. A903 110 saknas oavsett (punkt 1).
