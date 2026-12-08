# Område G – version och giltighet, PRODAT 27A, versionsval, byggordning, beslut, provsteg och LUCKA

Granskad kod: origin/main, commit 2137cb87. Matris: v54, 3 827 rader i `omrade_G.jsonl.gz`. Radutfallen står i `ut_G.tsv` med en rad per id, 3 827 rader. Antalet och ordningen är kontrollerade mot indata.

Prövningen gjordes så här:

- **Kodläsning och sökning** med git grep i `lib/`, `__tests__/` och `supabase/migrations`.
- **Två egna prober** som kör koden utan att ändra worktreen. Probefilerna ligger utanför repot.
  - Versionsprob: `selectRulebookVersion`, `resolveEdielGuideAcceptance` och `resolveAuthoritativeEdielGuide` för PRODAT, APERAK och UTILTS på 2026-04-01, 2026-09-30, 2026-10-01, 2026-10-14, 2026-10-15, 2026-12-06, 2027-03-31, 2027-04-01, 2027-04-14, 2027-04-15 och 2027-07-01.
  - Registerprob: `getEdielTgtTestCases` och `EDIEL_AGT_SUPPLIER_2026A_CASES`. Varje provsteg jämfördes maskinellt med registrets steg för riktning, familj, kod och utfall.
- **Befintliga tester** som körts och passerar: ediel-accepted-guide-package, ediel-utilts-25a5-governance, ediel-guide-transition-selection, ediel-ack-01-contrl, ediel-ack-02-prodat-aperak, ediel-ack-04-05-utilts-ack, ediel-future-capability-held, ediel-inbound-ack-transport-guard, ediel-sc-039-partial-ack-timer-completion och ediel-tgt-unb-service-positions. Totalt 107 tester.

## (a) Antal per utfall

| Utfall | Antal |
|---|---:|
| SAKNAS I KODEN | 3 221 |
| EJ PRÖVAD | 421 |
| OK | 160 |
| FEL | 12 |
| FEL MOT BESLUT | 4 |
| AVVIKELSE MOT GRIDEX-KRAV | 2 |
| LUCKA | 7 |
| **Summa** | **3 827** |

Fördelning per säkerhet och utfall:

| Säkerhet | Fördelning |
|---|---|
| KÄLLA | SAKNAS 3 162 · OK 142 · FEL 8 · EJ PRÖVAD 234 |
| HÄRLEDD | SAKNAS 43 · OK 11 · FEL 4 · EJ PRÖVAD 96 |
| BESLUT | SAKNAS 8 · FEL MOT BESLUT 4 · OK 2 · EJ PRÖVAD 31 |
| GRIDEX | SAKNAS 8 · AVVIKELSE 2 · OK 5 · EJ PRÖVAD 59 |
| LUCKA | LUCKA 7 |
| PROV | EJ PRÖVAD 1 |

Fördelning per flik:

| Flik | Fördelning |
|---|---|
| PRODAT 27A per undertyp | SAKNAS 3 152 |
| PRODAT 27A APERAK | SAKNAS 16 |
| PRODAT 27A varianter | SAKNAS 4 |
| PRODAT 27A övergång | FEL 2 · SAKNAS 4 · EJ PRÖVAD 6 |
| Versionsval | OK 3 · FEL 1 · SAKNAS 6 · EJ PRÖVAD 7 |
| Versionsskifte energidelning | OK 3 · SAKNAS 3 |
| Beslut 2026-12-05 | OK 13 · FEL 3 · FEL MOT BESLUT 4 · SAKNAS 26 · AVVIKELSE 1 · EJ PRÖVAD 126 |
| Ediel provsteg | OK 135 · FEL 6 · SAKNAS 4 · EJ PRÖVAD 193 |

Av EJ PRÖVAD på fliken Ediel provsteg är 174 nätägar- eller BRP-roll och 19 manuella portalsteg.

## (b) De viktigaste felen och luckorna

### 1. PRODAT 27.A och E2SE7A finns inte, och 26-A har inget slutdatum

Detta gäller 3 172 rader: 3 152 i PRODAT 27A per undertyp, 16 i PRODAT 27A APERAK och 4 i PRODAT 27A varianter. Det gäller också V03, V12, V31-AV, PV-002, PV-011, Svk19, Q16, E21 och V29-ÖVERGÅNG-04–06.

**Vad källan säger:**
- P 27.A r1 s. 8: "Anvisningen tas i bruk 2027-04-01 för elbranschen. Då anges ny version i UNH-segmentet (E2SE7A)" (V03).
- Fält 312, P 27.A r1 s. 17: "312 Version R … Nationell version av Ediel-meddelandet" (P27-PF-Z01L-312).
- P 27.A r1 s. 99: APERAK ska ange APERAK:D:96A:UN:E2SE7A (P27-AP-UNH0057).

**Vad koden gör:**
- `lib/ediel/rulebook/guideRegistry.ts:128-141` (PRODAT) och `:142-155` (APERAK) har bara 26-A med `effectiveTo: null`.
- `git grep E2SE7A` i `lib` ger 0 träffar.
- Probe: 2027-04-01, 04-14, 04-15 och 07-01 ger alla `PRODAT:D:97A:UN:E2SE6A` och `APERAK:D:96A:UN:E2SE6A`.
- `resolveAuthoritativeEdielGuide({family:'PRODAT', associationAssignedCode:'E2SE7A', referenceDate:'2027-04-02'})` kastar `ediel_guide_resolution_missing`. Ett mottaget 27.A-meddelande kan alltså inte tolkas.

**Det här är fel**, inte bara en lucka. Efter 2027-04-01 fortsätter systemet att sända E2SE6A och godta E2SE6A utan tidsgräns. Det strider mot följande rader, som därför har utfallet FEL:

| Rad | Säkerhet | Vad raden kräver |
|---|---|---|
| N27-11 | KÄLLA | E2SE6A tas emot t.o.m. 2027-04-14 |
| Svk13 och R2-VERSION | HÄRLEDD | Versionsfönster |
| PV-001 och PV-003 | HÄRLEDD | Profil väljs per sändningstid |

Fältvillkoren för 26.A finns, så de 2 691 raderna med "Oförändrat fältvillkor" går att återanvända. De saknar ändå en datumstyrd 27.A-profil.

### 2. Tvåveckorsövergången finns bara för UTILTS

Raderna V04 och D9 (BESLUT) gäller detta, liksom E21, V29-ÖVERGÅNG-04/05 och N27-11.

- **Källa:** T 24.A r7 §1.4 s. 4, "två veckor från och med att en ny anvisning börjar gälla, även kunna hantera den närmast föregående giltiga anvisningen".
- **UTILTS fungerar.** `guideRegistry.ts:278-317` ger 25-A-5 och 25-A-3 2026-10-01–14 och bara 25-A-5 2026-10-15 (probe och ediel-accepted-guide-package.test.ts).
- **PRODAT saknar fönster.** Det finns ingen efterföljare, så `previousGuideGraceActive` blir aldrig sant för 1–14 april 2027.

### 3. Fel revision av 26.A (V02, KÄLLA, FEL)

- **Källa:** V02 kräver "26.A r4 för svensk el vid granskningstidpunkten (R4 reviderad 4 november 2026)".
- **Koden:** Koden är bunden till revision 3, dokument `260630_Ediel_PRODAT_APERAK_Anvisning_version_26-A_16-B` med 140 sidor. Se `guideRegistry.ts:132-134`, `prodatRulebook.ts:61-66` med `guideRevision: '3'` och `docs/ediel/masterplan-v2/registers/source_manifest.json` (P = 260630).
- Profilen på tråden (E2SE6A) är rätt, men ändringar i r4 är inte spårade.
- Teknikregeln är också registrerad som T 24-A-6 (`guideRegistry.ts:195-207`, manifest T), medan matrisen bygger på T 24.A r7.

### 4. Energidelning och S19

Raderna är V29-S19-K02, PV-004, PV-005, MSG-P27-Z13S–Z18S, Svk19, Svk20 (BESLUT), Q16, V12, ED-ANM-01–05, N27-05 och R-ALLM-X-007.

- **Källa:** P 27.A r1 §1.7 s. 8, "En ny transaktionstyp införs, S19 start eller slut av energidelning. Används i PRODAT Z13, Z14, Z15 och Z18". SFS 2026:1522 13 kap. 1 § gäller anmälan till elleverantören (ED-ANM-01).
- **Koden:** `git grep S19` ger 0 träffar. Energidelning är bara spärrad: `futureCapabilityPolicy.ts:16-21` kastar `EDIEL_ENERGY_SHARING_HELD` alltid. Det saknas:
  - mottagning och register av anmälningar,
  - avdragsberäkning per kvart,
  - märkning av energidelningsärenden under 2027-01-01–03-31 (N27-05),
  - Z13S–Z18S.
- Spärren i sig är **OK** mot N27-04 ("Energidelningsflöden spärras för ett bolag utan godkännande") och V29-S19-K02-LUCKA.
- De 7 LUCKA-raderna (L-V54-01, L-V54-15, L-V54-23) **följer det tillfälliga valet**, eftersom ingen regel är byggd.

### 5. Z04L inom 24 h från 2027-01-01 och EU 2026/855 från 2026-12-31

Raderna är E23, Svk38, E23-GRIDEX, Svk38-GRIDEX, V46-I02 och V46-I03 (BESLUT F-016), V46-I02-SVAR, V46-I03-SVAR och N27-01.

- **Källa:** Energiföretagen 2026-09-04, "Det innebär att Z04L ska skickas inom 24 timmar från och med mottagen Z03L om leverantörsbytet godkänns."
- **Koden:** `lib/ediel/rulebook/deadlinePolicy.ts:101` säger "Z04L ska skickas senast tre dagar efter mottagen Z03L". Hela fristtabellen bygger på Handbok 26A (`deadlinePolicy.ts:33-46`) och har varken giltighetsdatum eller efterföljare.
- `businessExpectations.ts:37-40` bevakar därför i kalenderdagar, inte i 24 löpande timmar från egen Z03L-sändning.
- Det finns ingen mappning mot steg 1.13–1.19.

### 6. Treveckorsregeln för Z13 och tillstånd

Raderna är D11 och E12 (BESLUT) samt Svk18.

- **Källa:** EIFS 2025:1 12 kap. 10 §, "Om en elanvändare inte godkänt något tillstånd … inom tre veckor … ska tillståndet betraktas som ogiltigt."
- **Koden:** Fält 326 tolkas (`parser.ts:175`, permissionTimestamp) men jämförs aldrig med tidpunkten då Z13 inkom. Det finns ingen spärr för ny Z13 inom fristen. `deadlinePolicy.ts:140-142` innehåller bara nätets 21 dagar för Z14.

### 7. Avvikelser från ägarens beslut (FEL MOT BESLUT)

**D9 – versionsstyrning med två veckors övergång.**
- Koden saknar den för PRODAT och APERAK.
- Profilsträngen är hårdkodad: `buildProdat.ts:194`, `ack.ts:876` och `ack.ts:926`.
- 26-A saknar slutdatum.
- UTILTS uppfyller beslutet.

**E7 (R-UTILTS-531-001) – fast ordning för funktionskontrollerna.**
- Beslutet kräver ordningen E55, E10, E49, E29, E50, E73, E61, E62, E51, E87, E98/E97/E90, E14 och ett fält 531 per transaktion.
- `lib/ediel/utilts/utiltsErrorReason.ts:21-30` har en annan prioritet med 8 orsaker och saknar E55, E73, E61, E51 och E14. Flera orsaker mappas till samma felnyckel.
- `receivedUtiltsFunctionalValidationV2.ts:7-8` tillåter flera felkoder per transaktion.

**E16 – E31-T och okänd BPI.**
- Beslutet: E31-T och UTILTS med okänd processtyp i BPI ska avvisas med 42/311.
- `lib/ediel/rulebook/utiltsApplicationReference.ts:22-27` godtar 23-DDQ-E31-T, 23-DDK-E31-T och 23-DDX-E31-T som giltig statisk BPI.
- `__tests__/ediel-u-06-request-application-reference.test.ts:10` använder 23-DDQ-E31-T som giltigt mål.

**E48 – egna MIME-filnamn.**
- Beslutet: egna filnamn ska bara ha A–Z, a–z, -, _ och punkt.
- `lib/ediel/classify.ts:165-168` bygger till exempel `outbound_PRODAT_Z03_20261206T120000.edi` med siffror.
- `transport/index.part-1.ts:224-226` (sanitizeMimeToken) tillåter 0–9.

### 8. Testregistret för AGT och TGT stämmer inte med provstegen (FEL och SAKNAS)

Detta gäller testorkestreringen, inte produktionsflödet. Fel facit gör ändå att ett korrekt systemsvar markeras som avvikelse.

| Provfall | Rader | Källan | Registret |
|---|---|---|---|
| AGT E5 (Z14V) och E6 (Z14N) | R-PRODAT-X-185 och -189, FEL | AGT PRODAT 5.0.2 s. 19: "Aktören skickar ett negativt APERAK eftersom Z14V-meddelandet från testsystemet innehåller uppgifter som testaktören inte har i sin produktionsapplikation." | `tgtRegistry.part-2.ts:30-48` med standardvärdet `aperakOutcome ?? "positive"` i `tgtRegistry.part-1.ts:875` förväntar positiv APERAK |
| TGT 2.1.1, 2.1.2 och 2.1.3 | R-PRODAT-X-255, -258 och -261, FEL | TGT 6.0.6 §5.2.1: leverantören ska "ta emot korrekta Z06". | `tgtRegistry.part-3.ts:1006`, `:1057` och `:1107` har steg 1 som outbound Gridex PRODAT Z06 och väntar på inkommande kvittenser |
| TGT 1.2.5 (Z04D) | R-PRODAT-X-215, FEL | Källan börjar med mottagning av Z04. | `tgtRegistry.part-3.ts:178` låter Gridex sända Z03 och sedan Z04 |
| AGT UE1 och UE2 | R-UTILTS-X-204 och -209, SAKNAS | Steg 5: testsystemet skickar APERAK. | Registret (`tgtRegistry.part-1.ts:892-930`) har bara 3 steg. UL1–UL6 har steget |
| TGT 1.1.1 | R-PRODAT-X-198 och -200, SAKNAS | Fallet är frivilligt enligt Svk40. | Fallet saknas i registret |

Alla TGT-fall anger källa "TGT 6.0.5". Matrisen bygger på TGT 6.0.6.

### 9. Bevakning och sistahandsleverantör

**Saknas (SAKNAS I KODEN):**
- D14, E39 och Ei3: påtal inom tre vardagar.
- E40: fem vardagar för E73/E74.
- E46: en kalenderdags intern marginal för Z03.
- E18 (BESLUT): larm om ingen Z15 kommit efter F327. Ingen sådan bevakning hittades. `createAckTimers.ts:25-37` har bara 30-minuterstimrar.

**OK:** E44 (larm efter 25 min) och E8 (R-ALLM-X-063).

**AVVIKELSE MOT GRIDEX-KRAV:** E45. Förlarmen är hårdkodade till −10 och −5 min (`createAckTimers.ts:35-36`) och kan inte konfigureras.

**Sistahandsleverantör saknas helt.** Det gäller Svk5, V14 och P27-PF-Z04A-260/-LUCKA (BESLUT F-011)/-SVAR. Z04A hanteras bara som anvisning (`deadlinePolicy.ts:107`). Det finns ingen kontroll av fält 260 mot sistahandsområdet och ingen datumgräns 2027-07-01.

### 10. Utfall OK med kodställe

| Rad | Kodställe och bevis |
|---|---|
| V07 | `guideRegistry.ts:113-127`; ediel-utilts-25a5-governance |
| V10 | `versionSelector.ts:43-48`; ediel-sc-042 |
| V29-ÖVERGÅNG-01–03 | Probe för 2026-12-31, 2027-01-01 och 2027-03-31 |
| V34-UTILTS | Se ut_G.tsv |
| D10, Svk3 och VF-14 | LIN/314 ger BGM 27, `prodatRegisterGroups.ts:48` och `prodatAckMessageFunction.ts:27-31` |
| E4 och R-ALLM-X-023 | DTM+178 från faktisk ankomst, `aperakEngine.ts:321-339` |
| Q13 och Q14 | Se ut_G.tsv |
| Ei1 | B71–B76, `prodatIncomingReportingPurpose.ts:32-34` |
| Svk32 | 0035, `edifactEnvelopeCodec.ts:146-147` |
| Svk33 | UNA alltid, `edifactEnvelopeCodec.ts:237` |
| Svk40 | Se ut_G.tsv |
| R-PRODAT-X-009 | 160/SVK, `ackGuidePolicy.ts:20` |
| ACK-M-02/03 och ACK-S-09 | Se ut_G.tsv |
| 135 provsteg | Riktning, familj och utfall stämmer med registret. ERC- och FTX-innehållet prövas i område E och F |

## (c) Hårdkodning och dubbletter

Detta är underlag för arkitekturen där en regel står i en fil som all kod anropar.

### PRODAT-profilen E2SE6A står inline på cirka 45 ställen

Den finns i stället för att hämtas från `selectRulebookVersion`.

- **Byggande och kvittens:**
  - `lib/ediel/prodat/buildProdat.ts:194`
  - `lib/ediel/ack.ts:876` och `:926`
  - `lib/ediel/inbound/duplicateResponses.ts:66` och `:72`
  - `lib/ediel/testing/agtEngine.ts:479`
  - `lib/ediel/testing/tgtAutopilot.ts:158`
  - `lib/ediel/testing/tgtEdifact.part-2.ts:738`
  - `lib/ediel/verification/rulePackVerification.ts:53`. Raden anger också `UTILTS:D:96A`, medan versionSelector ger `D:02B`.
- **Valet självt är hårdkodat:**
  - `lib/ediel/rulebook/versionSelector.ts:45` och `:61` (`'26A' ? 'E2SE6A'`)
  - `lib/ediel/rulebook/validator.ts:280`, `:286`, `:321` och `:336`
- **Mottagning och födelseprofiler** kräver exakt `PRODAT:D:97A:UN:E2SE6A`:
  - `lib/inbound-mail/cancellationBirthProfile.ts:18` och `:26`
  - `lib/inbound-mail/meterChangeSourceBirthProfile.ts:38`
  - `lib/inbound-mail/inboundMatcher.ts:211`
  - `lib/ediel/prodat/prodatRejectedIdentityScope.ts:74`
  - `lib/ediel/prodat/receivedZ02EndUserAddressContext.ts:41`
  - `lib/ediel/prodat/receivedZ04HStructuralFieldRejection.ts:146`
  - `lib/ediel/core/receivedZ04HAddressAvailability.ts:74`, `:78` och `:229`
  - `lib/ediel/core/prodatSourceRegisterReadingDeclarations.ts:23` och `:30`
  - `lib/ediel/core/prodatOwnSourceRegisterReadingDeclarations.ts:53`, `:71` och `:157`
  - `lib/ediel/core/prodatZ10OwnSourceRegisterReadingDeclarations.ts:35`, `:100` och `:274`
  - `lib/ediel/production/switchCancellationSource.ts:60`
  - `lib/ediel/core/unsmSourceConflicts.ts:50-51`
  - `lib/ediel/core/unsmGrammar.ts:173`
  - `lib/ediel/core/messageBuilder/segmentSchema.ts:58-59` och `:99-100`
  - `lib/ediel/core/edifactReferenceConstraints.ts:18-23`
  - `lib/ediel/rulebook/ackGuidePolicy.ts:20`
- **Typerna låser versionen**, så att 27.A inte går att lägga till utan typändring:
  - `lib/ediel/rulebook/prodatRulebook.ts:41-45` och `:61-66` (literaltyperna `'E2SE6A'`, `'26.A'`, `guideRevision: '3'`, `effectiveFrom: '2026-04-01'`)
  - `lib/ediel/rulebook/prodatRuntimeProfileRegistry.ts:30-31`
  - `lib/ediel/rulebook/deadlinePolicy.ts:33-37` (edition `'26A'`)
- **Reservvärden:**
  - `lib/ediel/transport/index.part-2.ts:90` och `:233`
  - `lib/customer-cases/engine.ts:234` och `:557`. Rad 234 kan dessutom ge `E2SE5A`.
- **UTILTS- och APERAK-tokens** står inline i `ack.ts:876-879` och `:922-926` och i `versionSelector.ts:65` och `:69`.

### Parallella versionsregister som inte stämmer med varandra

- `lib/ediel/specRegistry.ts:110-150` anger:
  - APERAK `E2SE3B` från "05B revision 4, 2011-11-16",
  - CONTRL `D96A` från "24.A revision 6",
  - UTILTS_ERR med `previousVersion: 'E5SE6B'`.

  Det motsäger `guideRegistry.ts` och ack-byggarna. Registret används i UI (`app/admin/ediel/anvisningar`), i `ackPolicy.ts` och i `createAckTimers.ts`.
- `guideRegistry.ts:195-207` anger CONTRL och T 24-A-6, inte r7.
- `utiltsApplicationReference.ts:15` heter `UTILTS_25_A_3_STATIC_APPLICATION_REFERENCES` men används även under 25-A-5.

### Frister

- 30 min centralt i `specRegistry.ts:49`, men också inline `30 * 60 * 1000` i `lib/ediel/fileEngine.ts:614`.
- Förlarmen −10 och −5 min inline i `createAckTimers.ts:35-36`.
- Z04L 3 dagar i `deadlinePolicy.ts:101` utan datumstyrning.

### Dubbletter

- `swedishDateTimeFromEdifactUnb` finns i både `ack.ts:84-101` (död kod som inte anropas) och `aperakEngine.ts:136`.
- APERAK-huvudet byggs i två motorer: `ack.ts` och `aperakEngine.ts`.

### Testregistret

- Källa och version (`TGT_PRODAT_UTILTS_6_0_5`, "TGT 6.0.5 / Edielportalen 4.1") upprepas per fall i `tgtRegistry.part-1.ts` och `part-3.ts`.
- AGT-fall för leverantör finns i `agtRegistry.ts`, medan AGT-fall för DGI ligger i `tgtRegistry.part-2.ts`. Det är två register för samma provkatalog.

### Energidelning

Startdatumet 2027-01-01 och spärren står centralt i `guideRegistry.ts:15-23`. Det är bra och följer principen om en regel i en fil.

## (d) EJ PRÖVAD och varför (421)

| Antal | Skäl |
|---:|---|
| 174 | **Ediel provsteg för rollen nätägare eller balansansvarig part** (AT-N*, GT-4–6, UT-UN*, UT-UB*, GT-U4/U5, BA). Utanför Gridex roller DDQ/DGI. |
| 19 | **Manuella portalsteg** ("Starta testfall …"). Inget kodbeteende. |
| 139 | **Tvärgående beslut och källrader vars fältnivå hör till andra områden:** A 26, C 17, D 16, E 17, F 57, B 1 och B–E 5 (PV-006/007/009/010/012). Exempel är D2, D3, D12, D13, E1–E3, E5, E6, E9–E15, E17, E19–E22, E24–E38, E41–E43, E47, E49–E54, Svk1–Svk12, Svk14, Svk17, Svk22–Svk31, Svk33-LUCKA/SVAR, Svk34–Svk36, VF-01–13, V15, V15-GRIDEX, Ei2 och R-Z09F-X-001-GRIDEX. De prövades bara när de rör version eller datum. |
| 27 | **Krav från kodflikar** (ACK-T, ACK-D, AIBI15, V27-E, V29-S19-R). Transport-, AI/BI- och fält 227/310-krav som hör till område A/B/C. |
| 18 | **Lag-, föreskrifts- eller avtalskrav** utanför Ediel-meddelandena: Ei4–Ei6, EDI-D-075, BFNAR-53, EIFS26-8-05, N27-07/08 och N27-14–17, Svk37, Svk39, V13, V46-I04/-LUCKA och V46-I06. |
| 15 | **Gridex bevis- och verifieringskrav** (driftbevis, intyg, Ö-09/10, V43-B11, V45-I01/I05 m.fl.). Inte kodbeteende. |
| 8 | Övergripande byggordning (Gridex design). |
| 8 | Organisations-, test- eller dataskyddskrav (1a3, 1a6, D1, D4–D6, J1, J2). |
| 6 | Verksamhetsbeslut om roller, ombud, BRP och bilaterala alternativ (1a1, 1a2, 1a4, 1a5, D7, D15). Delar finns, till exempel 23-DDQ/23-DGI per processgrupp och spärren av 92825 som AGT-aktör, men helheten är inte prövad. |
| 7 | **Enstaka rader** som räknas upp i stycket nedan. |

De enstaka raderna:
- **V06** – gas ligger utanför avgränsningen.
- **V05** – det finns ingen separat omsändningsväg och bara en PRODAT-version.
- **V16** – AI/BI.
- **Svk15** – delvis.
- **Svk16** – tröskeln > 50 MW.
- **PV-008** – det finns ingen sistahandsroll att aktivera.
- **A7-06** – provet hör till område F.

Summa: 174 + 19 + 139 + 27 + 18 + 15 + 8 + 8 + 6 + 7 = 421.
