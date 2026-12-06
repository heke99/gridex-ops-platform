# Område F – UTILTS, paketering, mätvärden, UTILTS-ERR och APERAK för UTILTS

Granskad kod: origin/main `2137cb87` (WT). Indata: `omrade_F.jsonl.gz`, 5 286 rader. Utdata: `ut_F.tsv`, en rad per id (kontrollerat: 5 286 rader, 6 kolumner).

## Metod och underlag

- Befintliga tester: 113 UTILTS-relaterade testfiler kördes (`__tests__/*utilts*`, `*e66*`, `*e73*`, `ediel-ack-04-05-*`, `ediel-sc-04x/05x*` m.fl.): 1 505 tester, alla gröna.
- Egna prov (körda med vitest mot WT utan att ändra WT): `F/probe/p1.probe.ts`, `p1b`, `p2`, `p3`, `p4`, `p5` med resultat i `F/probe/out*.txt`. De matar mottagna E66/S02/S03/E31/S05/S07/ERR med ett fel i taget genom `runUtiltsRuntimeForMessage` och bygger E73, UTILTS-ERR och UTILTS-APERAK med de riktiga byggarna. I kolumnen `test` står `prov pN "<fall>"` för dessa.
- Fältraderna (Fältkatalog, Fält per meddelande, Fält i E31/S03/E74, S02/S07, E66/E73, S05) och fältcellerna U3/U5 jämfördes maskinellt mot `lib/ediel/rulebook/utiltsFieldMatrix.ts`. R/D/O/– stämmer för alla 326 UTILTS-fältrader. Utfallet bestäms därför av hur koden *tillämpar* fältet. Det framgår av proven.
- Klassningen är gjord per sakfråga och kodställe (skript i `F/cls/`). Rader med samma kodställe har samma utfall. Bygg- och processrader som inte kunde knytas till ett prövat kodställe är EJ PRÖVAD.

## (a) Antal per utfall

| Utfall | Antal |
|---|---|
| OK | 2 092 |
| FEL | 851 |
| SAKNAS I KODEN | 1 043 |
| EJ PRÖVAD | 1 300 |
| FEL MOT BESLUT / AVVIKELSE MOT GRIDEX-KRAV / LUCKA | 0 |
| **Summa** | **5 286** |

Per säkerhet: KÄLLA 1 640 OK / 647 FEL / 533 SAKNAS / 700 EJ; HÄRLEDD 417 / 197 / 502 / 471; GRIDEX 7 OK, 2 SAKNAS, 125 EJ; PROV 28 OK, 7 FEL (kopplade), 6 SAKNAS, 3 EJ; BESLUT 1 EJ (V47-E-R-GROUP-EQUAL gäller nätets klassning av L654Q och har ingen motsvarighet i Gridex-koden).

## (b) De viktigaste FEL och SAKNAS, per sakfråga

### 1. Fält som inte används ger negativ APERAK 42 (strider mot T 24.A r7 §7.5)
- Källa: Felkod på t.ex. FK-U-F-051-1-13/S02: "Används inte i typen. Medskickat fält får inte ge negativ APERAK eller negativt CONTRL (T 24.A r7 §7.5 s. 37)." Samma regel står i K-17 (extra NAD+DDK/DDQ i E66).
- Kod: `lib/ediel/utilts/fieldMatrixProjection.ts:52-58,163`. Alla transaktionsfält med `X` i matrisen (209, 533, 260b/c, 262, 510, 524–526, 264, 226, 254, 507a, 513, 511, 512, 532 …) räknas som `forbidden` och ger ERC 42 med A904.
- Prov: p1 "E66 + NAD+DDK" → 42/262, "E66 + DTM368" → 42/532. p5 "S03 + LOC172" → 42/209, "E31 + DTM597" → 42/512, "S03 + RFF TN" → 42/226. Testet `ediel-utilts-field-projection.test.ts` kräver avvisningen.

### 2. Huvudfält: 311, 312, 313, 202, 502, 509
- **311** (FK-U-F-053-1-04/E66 m.fl., U 25.A-5 s. 121): saknad eller otillåten BPI ger 41/42 A904 311. Koden kastar i stället `canonical_ediel_application_reference_required` eller `utilts_application_reference_not_allowed` (`lib/ediel/rulebook/utiltsApplicationReference.ts:152-159`), och undantaget kastas vidare i `lib/ediel/flows/inboundProcessing.ts:541`. Ingen APERAK byggs.
- **BPI-suffix -T/-S**: suffixet prövas aldrig mot upplösningen. En kvartsserie med `23-DDQ-E66-S` får positiv APERAK (p1). L-Svk30 har det tillfälliga valet ERC 42/A904 311.
- **312** (FK-U-F-053-1-05/E66: "E5SE5A Aktuell samt föregående version"): fel version kastar `ediel_guide_resolution_missing` (`lib/ediel/utiltsEngine.ts:1096-1100`) utom för S02. Den äldre kontrollen anger dessutom A904 `201` (`lib/ediel/utiltsEngine.part-1.ts:1076-1085`). V33-AK-HEAD-312-VERSION kräver negativ huvud-APERAK med förväntad A312.
- **313** (FK-U-F-054-1-04/E66, U §3.9 s. 72: "Koden ”NA” ska dock vara möjlig att ta emot …"; V33-AK-HEAD-313-ABSENT och T §2.2: en utelämnad begäran är inget fel): saknad BGM/4343 ger negativ APERAK 41/313 (`lib/ediel/utilts/headerGuide.ts:168-179`, p1 "E66 no 4343"). NA godtas (OK).
- **202**: okänd dokumentkod kastar `utilts_profile_not_found` (`lib/ediel/rulebook/utiltsRulebook.ts:291`) i stället för 42/202. Äldre kod anger A904 `201`.
- **502**: skedet prövas mot E02/E03/E04 men inte mot typen. E66 med E04 och S03 med E02 godtas (`lib/ediel/rulebook/fieldMatrix.ts:326`).
- **509** (FK-U-F-054-1-11/E66; V33-AK-E66-HEAD-509-41): saknad roll-NAD godtas positivt. Bara en NAD som finns kontrolleras (`lib/ediel/utilts/headerGuide.ts:26-37`).

### 3. Transaktionsfält som är R men inte kontrolleras eller kodkontrolleras
- **223** (FK-U-F-057-1-03/E66, källcitat: "Anledning till transaktionen E03, E20, E23, …, E88, Z01"): saknat fält ger 41. En otillåten kod (XX9) och Z03, som togs bort 2026-10-01, godtas. `assertUtiltsTransactionReasonAllowed` (`lib/ediel/rulebook/utilts25A4.ts:196-205`) anropas aldrig vid mottagning.
- **513** (FK-U-F-057-1-08/E66, R) och **254** (R i S03/E31): saknad CCI+++E12/E02 eller otillåten CAV-kod godtas (p1, p5).
- **506**: en otillåten produktkod godtas (p1 "E66 LIN bad"). **511**: en felaktig femdelad PIA-kombination godtas utanför S01 (p5 "S03 bad PIA"). Produktkatalogen (`lib/ediel/rulebook/utiltsTimeSeriesProductCatalogue.ts`) används bara för S01-villkor. De 39 raderna i "Aktuella aggregatprodukter" och de 20 i "Fem fysiska produktfält" och "Fem produktfält i avräkning" är därför FEL.
- **264**: en ogiltig enhetskod ger UTILTS-ERR E73 i stället för 42/264 (`lib/ediel/utilts/quantityUnitScope.ts:81`).
- **516 i E31/S05**: saknat värde ger 41 men med A904 `511a` eller `QTY/6060`. Ett negativt aggregerat värde ger APERAK 41/511a i stället för UTILTS-ERR E98 (K-07: E90/E98 gäller E30 och aggregat). Kodställe `lib/ediel/utiltsEngine.part-1.ts:1205-1246`, prov p5 "E31 neg".
- **E87 för aggregat**: antalskontrollen finns bara för E66 och S02. En E31 med två månader och en QTY godtas (p5 "E31 count").
- **S02 tolv månader** (V36-S02-KOMB-*, HÄRLEDD: "Mottagning av elva observationer: … UTILTS-ERR E87"): kravet prövas inte. E87 ges bara när antalet avviker från den angivna perioden.

### 4. Paketering
- **SG5 ≤ 999** (U-S-077-06 m.fl., U §3.9 s. 77: "Svensk tryckt max 999"; E42): ett mottaget UTILTS med 1 000 IDE får positiv APERAK utan diagnos (p3). UNSM-grammatiken har max 99 999 (`lib/ediel/core/unsmGrammar.generated.json`). Mottagningens preflight ger bara en varning (`lib/ediel/core/messageBuilder/payloadPreflight.ts:458-465`). `buildReceivedUtiltsTransactionValidation` och `bindReceived…` returnerar tyst `null` vid >999 (`lib/ediel/core/receivedUtiltsTransactionValidation.ts:17,26`). Utgående stoppas i preflight (OK).
- SG8 ≤ 99 999 (OK, grammatiken). Blandad kvart/månad ger 42/508 och blandad anledning 42/223 (`lib/ediel/utilts/packagingGuide.ts`, p3) (OK).

### 5. Gridex E73 (FK-U-F-062…065/E73)
Bygget i `lib/ediel/utilts.ts:399-516`, prov p2:
- 223 byggs som `STS+7++E73::260` (rad 497). E73 finns inte bland de tillåtna koderna, och 223 ska vara anledningen i det begärda meddelandet.
- 509 saknas (roll-NAD byggs bara för periodisk DGI-E66, rad 455). Nätet svarar då med 313/41/509 (V33-AK-E73-HEAD-509-41).
- 513 saknas (ingen CCI+++E12/CAV). I stället skickas `FTX+ZZZ+++Consumption`.
- 502 är hårdkodat `E02` (rad 451). Det ska vara E04 när S02 begärs.
- Utöver fältlistan byggs `RFF+TN` i huvudet, `DTM+597` och `FTX+AAO` (V33-AK-E73-NO-512).

### 6. UTILTS-ERR (fält 528/531) och mottagen ERR
- Sändningen följer U §3.7.4 (BGM+ERR::260, omvända parter, kopierad MKS/roll/SG5, `STS+E01::260+41+<kod>::260`, RFF+TN, RFF+<typ>:<BGM>). Avvisningsorsaken (531) väljs dock bara bland E10, E49, E50, E51, E61, E62, E73, E87, E90, E98 och E14. E29, E16, E18, E47 och E55 genereras aldrig (SAKNAS). E87 skrivs om till E10 när objektkontext saknas (`lib/ediel/ack.ts:608-628`).
- **Mottagen ERR**: `decideUtiltsRuntimeAckPlan` ger alltid positiv APERAK (`lib/ediel/utiltsEngine.part-1.ts:1473-1485`), även när STS+E01 saknas och även när klassningen är `application_rejected` (p3 "ERR no 4343"). Därför är ERR-fältraderna "skickar och tar emot" FEL.

### 7. APERAK för UTILTS
- A503: `DOC+<typ>:SVK:260` skrivs alltid (`lib/ediel/aperakEngine.ts:309`). Källan (FK-U-F-108-1-09, UA-503) anger 1131=SVK bara för S01–S07, med exemplet `DOC+E66::260+12345`. Övriga A-fält, BGM 312/313, ERC 100/41/42, FTX+AAO och RFF+DM/ACW är OK (p2).

### 8. SAKNAS I KODEN (urval)
- **E74**: ingen byggare och inget flöde (E74 är `manual_review`, `lib/ediel/rulebook/utiltsMarketSemantics.ts:52`). Det gäller 492 rader, bland dem 384 typ- och produktkombinationer. **S07-sändning**: ingen byggare.
- **Räkneverkskoder** (140 rader): ingen kodlista, ingen tariffperiod och ingen helgtabell. RFF+AES läses bara som text (`lib/ediel/utilts/meteringObservationParser.ts:101`).
- **530a** i E66: ingen kontroll av DTM+597 per mätarställning (41/42/E50). Villkorade D-fält (262/510/507a/b i aggregat, observationsfälten 520/527/224/309/521/259 m.fl.) utvärderas inte (`fieldMatrixProjection.ts:129-130`: `dependent_condition` eller `branch_condition`).

## (c) Hårdkodning och dubbletter

- **TGT-testdata i produktionsvägen**: `lib/ediel/ack.ts:584-596` (`shouldUseS02FunctionalTgtFallback`: `23-DDQ-S02`, E87+E10) och `lib/ediel/ack.ts:630-673` (mätpunkterna `735999888000003018` och `…3025`, nätområdet `TES`, `STS+7++Z01:SVK:260`). Eftersom `buildUtiltsErrSegments` kräver exakt en källtransaktion (rad 700) och tar SG5-kopian från rådata är grenen i praktiken död. Den styr ändå om E87 behålls eller skrivs om till E10.
- **E87→E10/E49-omskrivning** i ACK-byggaren (`lib/ediel/ack.ts:608-628`). Det är en andra regelägare för valet av 531 utöver runtime (`lib/ediel/utiltsEngine.part-1.ts`).
- **`lib/ediel/utilts/utiltsErrorReason.ts:32-41`**: anledningarna mappas till APERAK-nycklar med ERC 41/42 (`mapEdielError.ts:27-30`, t.ex. 41 med text "INCORRECT DATA" och A904 511a/512/260). Filen anropas bara från `__tests__/ediel-canonical-ack.test.ts` och är död men vilseledande parallellkod till 531.
- **Inaktuell guide**: `CURRENT_UTILTS_GUIDE` = 25-A-3, giltig till 2026-09-30 (`lib/ediel/rulebook/utiltsRulebook.ts:71-77`). Den sprids in i alla `UTILTS_CANONICAL_PROFILES` och i noten i `utiltsMessageSupportRegistry.ts:59`. Det normativa valet går via `resolveCanonicalUtiltsProfile` och är datumstyrt (OK). `utiltsFieldMatrix.ts` har `sourceGuide: '25-A-3'` och återanvänds för 25-A-5.
- **Versioner på flera ställen**: `E5SE5A` och föregående `E5SE1B`/`E5SE9B` i `utiltsEngine.part-1.ts:173-174`, `fieldMatrix.ts:318`, `utilts.ts:541-546` och `ack.ts`. Felkoden pekar på fält 201 (`utiltsEngine.part-1.ts:1072,1084`).
- **Hårdkodade E73-värden**: `MKS+23+E02::260` (`utilts.ts:451`), `STS+7++E73::260` (`utilts.ts:497`), produkten `8716867000030` (`utilts.ts:429`) och `FTX+ZZZ+++Consumption`.
- **Två fältmatriser för UTILTS**: `lib/ediel/rulebook/fieldMatrix.ts:316-404` (UTILTS_COMMON, UTILTS_PLANNING_REQUIREMENTS, UTILTS_CODE_SPECIFIC) och `lib/ediel/rulebook/utiltsFieldMatrix.ts`. Dessutom finns R/D-krav i `utiltsRulebook.ts:130-152` (OPERATIONAL_REQUIREMENTS) och i `profiles.ts:150-170`.
- **Paketeringsgränser**: 999 finns som magiskt tal i `receivedUtiltsTransactionValidation.ts:17,26`, `receivedUtiltsFunctionalValidation.ts:37` och `receivedUtiltsFunctionalValidationV2.ts:40`. Gränsen saknas i den fysiska valideringen, där bara `payloadPreflight.ts` har en konstant.
- **Upplösningen för S02** (`1:802`) är hårdkodad i `utiltsEngine.part-1.ts:1141-1157`. Listor med kvartsvärden finns i `packagingGuide.ts:30-31` och `utiltsMarketEngine.ts:31-37`.

## (d) EJ PRÖVAD (1 300) och varför

- **Element- och segmentstatus R/D/X i "Segmentfält …" och "Elementstruktur"** (cirka 300 kvar efter att element med fältnummer mappats mot fältbedömningen): format och M-status kontrolleras generellt av UNSM-grammatiken (status M = OK). Den svenska R/D/X-statusen per element utan fältnummer jämfördes inte en och en.
- **Nätföretagets skyldigheter** (128, ALLM/EIFS/handboken): de gäller nätets mätning och rapportering, och Gridex har ingen motsvarande kontroll att pröva.
- **Gridex designkrav** (125 GRIDEX): interna flöden, lagring och bevakning prövades inte mot kod.
- **PRODAT-, Z13- och Z18-rader** (48) i området: de prövas i PRODAT-områdena. **S01/S04/S06/E30/E72** (cirka 40): de typerna förekommer inte i rollen DDQ/DGI.
- **Bygg- och processrader** i "Flöden och byggregler", "Regler för mätvärden/mätdata", "Svenska processer", "UTILTS fältbeslut" m.fl. som inte kunde knytas till ett prövat kodställe: de prövades inte individuellt på grund av tidsbrist. Berörda fält och kvittenser är prövade i fältraderna.
- **CONTRL-detaljer** (UCI-längd, UNB-dubbletter) och **SLA-frister** (3 eller 30 minuter): de hör till CONTRL- och SLA-områdena.
- **TGT b-varianter och AGT-fall**: de beror på svarsformen eller på portaldata och kördes inte.
