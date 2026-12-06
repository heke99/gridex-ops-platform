# Område D – DGI/energitjänsteföretag och ombud (Z13/Z14/Z15/Z18, energidelning, syften B71–B76)

Granskat: origin/main 2137cb87 (WT). Indata: 5 750 rader i `omrade_D.jsonl.gz`. Utdata: `ut_D.tsv` (en rad per id, 5 750 rader, kontrollerat mot indata).

Metod i korthet: koden lästes (renderer, matris, undertypsregister, runtime-beslut, Z14-policy, tillståndsmaskin, DB-RPC för koordinering). Befintliga tester kördes (17 testfiler för ESCO/DGI, 516 tester, alla gröna). Utöver dem kördes egna sonder mot riktig kod: rendering av Z13V, Z13VH och Z18V med `buildServicePermissionDraft`, och omkring 90 mutationer av mottagna Z14V/VH/N och Z15V/VH/C genom `resolveCanonicalRuntimeDecision`. Sonderna ligger i JMF-katalogen under `D/probe/` och finns inte i repot. Fältrader jämfördes maskinellt med `PRODAT_26A_FIELD_MATRIX`: alla tryckta statusar för Z13/Z14/Z15/Z18 stämmer med kodens matris för huvudtypen, och Z14:s D-fält löses per undertyp i `prodatSubtypeRequirement.ts:19-30`.

## (a) Antal per utfall

| Utfall | Antal |
|---|---|
| OK | 2 308 |
| SAKNAS I KODEN | 3 291 |
| FEL | 88 |
| FEL MOT BESLUT | 0 |
| AVVIKELSE MOT GRIDEX-KRAV | 0 |
| LUCKA | 0 (området har inga LUCKA-rader) |
| EJ PRÖVAD | 63 |
| **Summa** | **5 750** |

Per säkerhetsnivå:

- KÄLLA: OK 1 714, SAKNAS 2 607, FEL 29, EJ PRÖVAD 15.
- HÄRLEDD: OK 396, SAKNAS 346, FEL 31, EJ PRÖVAD 32.
- PROV: OK 178, SAKNAS 322, FEL 28.
- GRIDEX: OK 19, SAKNAS 11, EJ PRÖVAD 16.
- BESLUT: OK 1, SAKNAS 5.

Varför SAKNAS är så många:

- 2 087 rader har `giltig_fran` 2027-04-01 eller hör till 27.A. Koden har bara PRODAT 26-A/E2SE6A, och E2SE7A finns inte (`lib/ediel/rulebook/guideRegistry.ts:128-135`, `effectiveTo: null`; `lib/ediel/rulebook/versionSelector.ts:61`).
- Omkring 1 060 rader gäller energidelning, som koden håller (`lib/ediel/rulebook/guideRegistry.ts:15-23`; `lib/ediel/core/futureCapabilityPolicy.ts:16-21`).
- Många 2027-rader beskriver samma fältregel som 26.A. Den regeln uppfylls i dag i 26.A-flödet och har då en egen OK-rad. Det som saknas är profilen 27.A.

## (b) Viktigaste FEL och SAKNAS, per sakfråga

### 1. Ingen spärr mot att upprepa en ej godkänd Z13 inom 21 dagar (SAKNAS I KODEN)
Rader: ES-15, TE-09, DGI-NEW-OBJECT, V30-TID-KÄLLA-10.

Källa (TE-09, Elmarknadshandboken s. 203): ”PRODAT Z13 som tidigare inte godkänts av elanvändaren kan först efter tidsfristen på 21 dagar begäras på nytt av berättigad part.”

Kod: `supabase/migrations/20260930184042_ediel_service_administration_commands_v1.sql:338-348` (anropas via `lib/ediel/services/commands.ts:4-15`). Ett befintligt tillstånd återanvänds bara om det har status draft, z13_ready, z13_sent, waiting_for_customer_approval, approved, partially_approved, z14_received eller active. Annars skapas direkt ett nytt `metering_permissions` och en ny Z13. Varken TS eller SQL räknar 21 dagar från den tidigare Z13. Senare omslag (20261001020640, 20261001043917) lägger bara till låsning och tidsbevis. **Den kända kandidaten bekräftas.**

V30-TID-KÄLLA-08 (blockera inte ny Z13 för tillkommande anläggning) blir OK, eftersom ingen spärr finns.

### 2. Mottagen Z14V/VH: innehåll och kodlistor kontrolleras inte (FEL)
Rader:

- fältraderna Z14V/Z14VH 217, 222, 513, 260 och 233 (SG8-1 och SG8-N);
- Z1314-K-AREA-WRONG, Z1314-K-IT-MISMATCH, SF-07, BP-04, Z1314-TGT-ESCO-34-FEL, F260-27B;
- 26 lokala prov (V30-Z14V/VH-030, 031, 036, 041, 042, 045, 046, 058, 059, 065, 082, 086 och 119).

Källa (P 26.A, fält 513): ”coded E17 Consu…”, alltså E17/E18/E19. Fält 260: ”Nätområdesid, 3ställig nätområdeskod, fält 260.” Z1314-K-IT-MISMATCH: ”när den då skickas ska fält 233 och 234 vara med” (Bilaga 4 kräver samma värde som 209).

Kod: `lib/ediel/rulebook/canonicalPolicyFieldValidator.ts:303-304` filtrerar bort alla Z14-beroende fält (`isZ14DependentField`) från undertypspolicyn vid mottagning. Kodlistorna i `lib/ediel/rulebook/prodatZ14Policy.ts:15-19` (217 Z01–Z04, 222 D/W/M/Q/Y, 506, 513 E17–E19), entydighetskontrollerna och kravet 233 = 209 körs därför bara på utgående meddelanden.

Sonden visar att en mottagen Z14V får positiv APERAK med ERC 100 för:

- 217=Z99 eller Z05, eller dubbel CCI Z04;
- 222 `:::Z`, eller dubbel CCI Z12;
- 513=E99, eller dubbel CCI Z22;
- RFF+Z05:SYLONG eller dubbel RFF+Z05;
- dubbel RFF+Z09, dubbel RFF+LI eller två NAD+UD;
- NAD+IT med annat id eller annan 3055 än LIN.

Proven förväntar 42/A904 för fältet. Saknade fält fungerar däremot: de ger 41/A904.

### 3. Saknad F316 (land för elanvändaren) ger negativ APERAK trots att fältet inte ska kontrolleras (FEL)
Rader:

- fältraderna 316 för Z14V, Z14VH, Z15V, Z15VH och Z15C (26.A, SG8-1 och SG8-N, 10 rader);
- Z1518-K-F316-MISSING.

Källa: radernas mottagarkontroll säger ”Ingen kontroll, varken om fältet finns eller saknas (Bil. 4 s. 121)”. Z1518-K-F316-MISSING citerar Bil. 4: ”Gråmarkerade fält behöver inte kontrolleras (oavsett om de finns med eller inte i mottaget meddelande).”

Kod: `lib/ediel/prodat/prodat26AFieldMatrix.ts:101` (316 R) via fältmatrisvalideringen och `lib/ediel/prodat/prodatDiagnosticProjection.ts:36-39`. Sonden visar att en mottagen Z14V och Z15V utan NAD+UD/3207 får negativ APERAK med ERC 41/A904 316.

### 4. Z18 kan byggas med E37 som avslutsorsak (FEL)
Rader: fältraderna Z18V-324 (SG8-1 och SG8-N), Z1518-K-F324-E37-Z18, Z18-F324-MODEL, V31-BESLUT-02, V31-BESLUT-10-SVAR och kombinationen V31-KOM-096 (Z18V, —, E37).

Källa: Z1518-K-F324-E37-Z18 säger ”E37 används inte i Z18. Bygg Z18 med B77–B80 enligt modellen.” Fältradens mottagarkontroll: ”Den egna Z18-modellen anger B77–B80.”

Kod:

- `lib/ediel/services/evidenceReview.ts:9` och `lib/ediel/services/administration.ts:12` tillåter `permission_termination_reason` B77–B80 och E37 utan att skilja Z15 från Z18;
- `lib/ediel/intent/renderers/servicePermission.ts:69` renderar värdet;
- `lib/ediel/prodat/prodatPermissionAckFields.ts:47` godtar E37 för 324 i båda typerna.

Sonden visar att en utgående Z18 med CAV+E37 bedöms som accepted.

### 5. Mottagen PRODAT med framtida skapandedatum (F205) godkänns (FEL)
Rader: 205-MEDD för Z14V, Z14VH, Z14N, Z15V, Z15VH och Z15C.

Källa: mottagarkontrollen säger ”Giltigt normaltidsdatum. Datum framåt i tiden anges som fel på f205 i Bilaga 4.”

Sonden visar att Z14V med DTM+137 år 2099 får positiv APERAK (`lib/ediel/core/runtimeDecision.ts:453`). Felet gäller troligen all mottagen PRODAT och hör även till område B.

### 6. Mottagen Z15: F260 prövas bara för närvaro (FEL)
Rader: Z15V, Z15VH och Z15C 260 (SG8-1 och SG8-N), samt Z1518-K-F260-CONTENT.

Källa: ”3ställig nätområdeskod”. Mottagarkontrollen säger ”Bilaga 4 kräver att området är känt hos mottagaren.”

Sonden visar att Z15V med RFF+Z05:SYLONG godkänns.

### 7. Z15/Z14-korrelationsfel ger intern granskning i stället för APERAK 42 (FEL, HÄRLEDD)
Rader: Z1518-K-F226-A209, Z1518-K-F226-C-WRONG, Z1518-K-F325-UNKNOWN, Z1314-K-TRANS-SWAPPED.

Källa (Z1518-K-F226-A209, ägarens svar F-029): ”Om det korrekta originalet fastställer vilket av de mottagna värdena som är fel ger fältfelregeln 42/A904=226 respektive 42/A904=325.” För Z1314-K-TRANS-SWAPPED anger F-028 42/A904 223.

Kod:

- `lib/ediel/prodat/prodatPriorPermissionFlow.ts:63-101`: avvikande LI eller tillstånd ger `internal_review` och `PRODAT_PERMISSION_PRIOR_REVIEW_REQUIRED`;
- `lib/ediel/prodat/receivedZ14ReportingContext.ts:118-156`: ett scope som inte matchar, även på reason S17/S18, ger lokal hållning.

Ingen negativ APERAK med 42/226, 42/325 eller 42/223 skapas. Bedömningen bygger på kodläsning; DB-RPC-svaren har inte körts.

### 8. Extra C829 (registerrad) i mottagen Z15 ger negativ APERAK (FEL, HÄRLEDD)
Rad: Z1518-K-REG-EXTRA.

Källa: ”extra information som i anvisningen står som ’X’ eller ’D’ men där villkoret inte är uppfyllt inte ska avvisas”.

Sonden visar att Z15V med LIN-C829 ger 42/A904 258.

### 9. Ombudsmodellen: separata ECP-endpoints och EIC-V-koder saknas (SAKNAS I KODEN)
Rad: OM-06 (T 24.A r7 s. 22): ”Ombudet måste använda separata ECP-Endpoints och separata EIC-V-koder för var och en av de aktörer de är ombud för.”

Kod: `lib/ediel/transportReadiness.ts:39,101-105`. ECP/EDX är inte byggt (`ecpEnabled: false`). Att ombud bara anges i UNB, inte i NAD (V30-DGI-K01-LUCKA), följs däremot: UNB bär den tekniska avsändaren och NAD+FR den legala DGI:n.

### 10. Energidelning och 27.A (SAKNAS I KODEN, stor volym)
- Energidelning från 2027-01-01 (S17-gren jan–mar, kvart, E17/E18, delad el, registerkrav, storleksgränser) är hållen: `EDIEL_ENERGY_SHARING_CAPABILITY` har `activation: 'held'` och `assertEdielFutureCapabilityHeld` kastar alltid. Ett mottaget S17-meddelande inom energidelning kan inte skiljas från vanlig delning. **Kandidaten ”energidelning held” bekräftas.**
- S19, Z13S/Z14S/Z15S/Z18S och E2SE7A saknas. Sonden visar att Z14/Z15 med S19 avvisas med 42/A904 223, vilket är korrekt under 26.A. **Kandidaten ”S19/Z13S saknas” bekräftas.**
- Rader som ENERGI-JAN och V48-B07 säger att S18 inte används vid energidelning. `guideRegistry.ts:18` har listan `forbiddenTransactionReasons: ['S18']`, men den används inte eftersom flödet är hållet.

### Avfärdad kandidat: Z15VH stöds
Z15VH (S18) finns i registret (`lib/ediel/rulebook/prodatSubtypeRegistry.ts:70`). Mottagning godkänns med policy `subtype: 'VH'`, `historical: true` (`__tests__/ediel-at-z15vh-esco-profile.test.ts`, grönt). Saknade 327, 325, 226, 322, 324 och 209 ger 41/A904. Kombinationerna i V31-KOM för Z15VH ger rätt utfall, och raderna är OK.

### Övrigt som stämmer (urval)
- Z13V/Z13VH byggs med 23-DGI-PRODAT, E2SE6A, BGM+Z13+…+9+AB, DTM+ZZZ:1:805, LIN utan 209, DTM+90/91, CCI Z04/Z12/Z13/Z14/Z22/Z24, RFF+LI/ANJ och NAD+UD SE1/SE2:260. Följande utelämnas: 260, 325, 322, 326, 327, 249 och UD-adress.
- Datumregler: V har start ≤ idag och ≥ max(3 år, nätavtalsstart). VH har start och slut ≤ igår. Ett framtida slut i VH avvisas (`deadlinePolicy.ts:363-384`, `prodatReportingPermissionPolicy.ts`).
- Z14N med extra fält godkänns. A13/A76 hanteras och tillståndsövergångarna är rätt (`z14HandleResponse.ts`, `permissionStateMachine.ts`).
- Z15C korreleras mot exakt tidigare Z15 (TF-24-LUCKA, BESLUT: OK).
- Bruten LIN-sekvens ger BGM 27 med 42/314 (`prodatAckMessageFunction.ts:79`). Syftet kräver B71–B76.

### Iakttagelser som inte satts som FEL
- E2SE5A i mottagen Z14V går till manuell granskning (`CANONICAL_POLICY_RESOLUTION_FAILED`) i stället för BGM 27 och 42/312. Provet med E2SE5A är kopplat till en 2027-rad och därför satt som SAKNAS.
- Dubbel 323 i Z14V och dubbel 324 i Z15V går till manuell granskning.
- Dubbel 326 i Z14V avvisas utan APERAK-plan.
- Z15V med period i 327 avvisas utan APERAK, men 40/A903 109 förväntas.
- Saknad 311 i Z15 går till manuell granskning, medan regeln säger ”tekniskt möjligt APERAK med rätt kod”.

## (c) Hårdkodning och dubbletter (underlag för ”en regel i en fil”)

| Regelvärde | Förekomster |
|---|---|
| Syften B71–B76 | `lib/ediel/prodat/prodatReportingPermissionTypes.ts:4`, `lib/ediel/prodat/prodatReportingPermissionContext.ts:5` (`REPORTING_PURPOSES`), inline i `lib/ediel/prodat/prodatIncomingReportingPurpose.ts:32`, `lib/ediel/prodat/receivedZ14ReportingContext.ts:58` och `lib/ediel/services/reporting.ts:25` |
| Avslutsorsak B77–B80/E37 | `lib/ediel/prodat/prodatPermissionAckFields.ts:47`, `lib/ediel/services/evidenceReview.ts:9`, `lib/ediel/services/administration.ts:12`, `lib/ediel/permissions/z15HandleTermination.ts:8-15`. Ingen förekomst har en Z18-delmängd (B77–B80), vilket ger FEL 4. |
| Status A74/A75/A13/A76 | `lib/ediel/prodat/prodatPermissionAckFields.ts:47`, `lib/ediel/permissions/z14HandleResponse.ts:9-15`, `lib/ediel/prodat/compatAdapter.ts:198` |
| Mode→F223 (V→S17, VH→S18) | inline i `lib/ediel/intent/renderers/servicePermission.ts:58`, `lib/ediel/services/reporting.ts:22` och `lib/ediel/services/permissionOrigin.ts:82`, trots att `prodatSubtypeRegistry.ts:69-70` är angiven som enda källa |
| F513=E19 | hårdkodat i `lib/ediel/intent/renderers/servicePermission.ts:68` |
| Kodlistor 217/222/506/513 | bara i `lib/ediel/rulebook/prodatZ14Policy.ts:15-19` (används bara utgående); 506 också i `lib/ediel/prodat/prodatEnergyProduct.ts` |
| 23-DGI-PRODAT | `lib/ediel/rulebook/prodatApplicationReference.ts:20`, `lib/ediel/fileEngineConstants.ts:13`, `lib/ediel/ack/inboundAckOutcome.ts:40`, `lib/ediel/rulebook/prodatMeterChangePolicy.ts:51`, `lib/ediel/prodat/prodatRegisterReadings.ts:64`, `lib/ediel/prodat/prodatEnergyProduct.ts:30`, `lib/ediel/rulebook/prodatProductScope.ts:18`, `lib/ediel/systemTestPackages.ts:84` |
| E2SE6A | `lib/ediel/rulebook/versionSelector.ts:45` och `:61`, `lib/ediel/rulebook/guideRegistry.ts:131,145` |
| 21 dagar | `lib/ediel/rulebook/deadlinePolicy.ts:140-142` hänvisar till äldre källa ”11.3 s. 207” (R-Z13V-X-001 påpekar att gällande källa är H 26B §11.3.2 s. 202); tillståndet `awaiting_customer_approval_21d` i `lib/ediel/permissions/permissionStateMachine.ts:7`. Ingen kod använder 21 dagar för spärr mot upprepad begäran. |
| 3 års historik | `lib/ediel/rulebook/deadlinePolicy.ts:364,378` |
| Energidelningens datum 2027-01-01 och förbjuden S18 | `lib/ediel/rulebook/guideRegistry.ts:16-18` |

## (d) EJ PRÖVAD (63) och skäl
- **Kvittenskorrelation och APERAK-funktion som hör till område E** (V30-DGI-10/13/23/24/28, Z1314-K-ACK-PARTIAL, Z1518-K-ACK-PARTIAL, Z15-Z18-APERAK-F-A204) och kvittensbevakning (EIFS-D-01-04-003).
- **Fel som kräver DB-korrelation** (40/105, 40/107, 40/109: Z1314-K-AREA-NOTFOUND, Z1518-K-F209-OBJECT, Z1518-K-PARTY-OBJECT, Z1518-K-F327-PERIOD), samt Z1314-K-LI-WRONG, FT-17-LUCKA och Z1518-K-DGI-ROUTE.
- **Nätets eller producentens skyldigheter som Gridex bara bevakar, där bevakningen inte är spårad**: rapportering inom en vecka eller 40 dagar, VH-överlapp, inflyttskorrigering, Z15-tidpunkter (KRAV-1DD76C7, DGI-DELIVERY-SLA, V30-TID-KÄLLA-03/11/12, DGI-VH-OVERLAP, DGI-END-CONTINUING-V, KRAV-C9E1716, REV5-FLOW-04, DGI-END-CHANGED-MOVE, V31-BESLUT-07, TF-23, R-Z15-X-001, FT-15, EIFS-D-07-*).
- **Frist och registrering för Z18** ”så snart kundavtalet upphört” (KRAV-78337AA, TF-25): Z18 skickas bara på uttryckligt kommando.
- **GRIDEX-design** som kräver granskning av DB-RPC (SF-08, KRAV-575BDDA, V30-DGI-R02–R09, V30-DGI-K11-LUCKA).
- **Kundinformation om Mina sidor** (KRAV-8248C6D) och avgiftsrader (KRAV-CBDE568): ingen kodväg hittades.
- **Avtalsfrågor för ombud** (OM-06-LUCKA, OM-06-SVAR): inget kodkrav.
- **Rader som hör till andra områden**: dödsfall Z17/Z41 (V27-E-*, P26/P27-F310-Z17-Z41) och leveransstart (E-10-01).
- **AGT-fall där nätet är testaktör** (V29-AGT-N9–N12), och AGT-fall E5–E7 som kräver korrelation mot verksamhetssystemet.
- **REV3-FLOW-05**: koden förbjuder framtida start i Z13V (`deadlinePolicy.ts:381`), vilket följer handboken. Om EIFS-grenen med senare avtalad start är ett krav går inte att avgöra.

Anmärkning om PROV: kopplade prov har fått målregelns utfall. Prov som misslyckas när de körs mot nuvarande 26.A-kod är satta som FEL även när målregeln är en 2027-rad. Prov vars meddelande är ett energidelningsmeddelande är SAKNAS, med två undantag: prov som säger att S19 är okänd i 26.A och att S18 inte används i Z18 är OK.
