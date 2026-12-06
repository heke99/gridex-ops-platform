# Område B1 – PRODAT-fältkatalogen (fältrader, `PRODAT Zxx`) mot Gridex OPS main 2137cb87

Indata: 6 160 rader (6 022 KÄLLA, 138 HÄRLEDD), 77 fält × 38 undertyper i 26.A (2 926 rader) och 77 fält × 42 undertyper i 27.A (3 234 rader). Utdata: `ut_B1.tsv` (exakt en rad per id, kontrollerat mot indata).

## Metod (kort)

1. **Maskinell tabelljämförelse** (`JMF/b1/parse_code.py`, `model.py`, `klassa.py`, körs med `python3 -I`). TS-filerna läses som text:
   - `lib/ediel/prodat/prodat26AFieldMatrix.ts` (77 fält × 13 huvudtyper, väg, kvalificerare, komponent, längd, kodlistor),
   - `lib/ediel/rulebook/prodatSubtypeRegistry.ts` (undertyp ↔ fält 223),
   - undertypslagren `prodatSubtypeRequirement.ts`, `prodatDateFields.ts:20`, `prodatParentApplicability.ts`, `prodatGasApplicability.ts:61`, `prodatDeathStatus.ts:57`, `prodatInvoiceePolicy.ts:101`, `prodatZ14Policy.ts`, `prodatDependentConditionEngine.ts:194–238/402`.
   - Resultat: huvudtypens R/D/O/- stämmer för **alla** 6 160 rader. Kodens effektiva undertypsstatus stämmer för 2 863 av 2 926 26.A-rader; 63 avvikelser granskades manuellt (se nedan). Väg (segment/element/kvalificerare) och format stämmer per fält med matrisens kolumner (D97A-längder i `lib/ediel/core/unsmGrammar.generated.json`, svenska gränser i `prodatPartyFields.ts`, `prodatRegisterFields.ts:32`, `prodatDateFields.ts:53–59`).
2. **Körprov mot verklig kod** (vitest med egen konfiguration i `JMF/b1/probe/`, ingen fil i WT ändrad). För 22 mottagna och 16 sända undertyper byggdes ett accepterat basmeddelande, varefter varje fält togs bort (TF1), lades till (fält `-`) eller fick otillåtet värde (TF2):
   - mottagning via `resolveCanonicalRuntimeDecision` (lib/ediel/core/runtimeDecision.ts) – faktiskt CONTRL/APERAK-utfall med ERC/A904;
   - sändning via `validateCanonicalPolicyFields` (lib/ediel/rulebook/canonicalPolicyFieldValidator.ts), riktning outbound.
   - 3 696 + 2 900 probfall. Resultatfiler: `JMF/b1/inbound_probe.json`, `outbound_probe.json`, `extra_probe.json`.
3. **Manuell kontroll** av varje maskinell avvikelse mot radens källcitat, Kontroll vid mottagning, Felkod och koden innan FEL sattes. **Stickprov** på 110 maskinella OK (slumpade med fast frö, alla undertyper/riktningar/statusar): alla bekräftade (`JMF/b1/stickprov_B1.tsv`).
4. Befintliga WT-tester som anropar samma kod kördes och är gröna (12 filer, 585 test, bl.a. `__tests__/ediel-prodat-incoming-unused-fields.test.ts`, `ediel-assigned-prodat-header-rejection.test.ts`, `ediel-at-z15v-esco-profile.test.ts`, `ediel-at-z14n-esco-profile.test.ts`, `ediel-at-z13-esco-required-fields.test.ts`, `ediel-prodat-date-fields.test.ts`).

## (a) Antal per utfall

| Utfall | Antal |
|---|---|
| OK | 2 733 (2 646 KÄLLA, 87 HÄRLEDD) |
| FEL (KÄLLA) | 190 |
| SAKNAS I KODEN | 3 234 (alla 27.A-rader) |
| EJ PRÖVAD | 3 |
| **Summa** | **6 160** |

Inga BESLUT-, GRIDEX- eller LUCKA-rader finns i området.

## (b) Viktigaste FEL och SAKNAS, per sakfråga

### 1. 27.A (från 2027-04-01) saknas helt – 3 234 rader SAKNAS I KODEN
- Källa (t.ex. FK-P27-PF-Z13S-312): P 27.A r1 §2.6 s. 42 "Version, fält 312: … E2SE7A (elmarknaden)"; T 24.A r7 s. 19: E2SE7A för PRODAT från 1 april 2027.
- Kod: `lib/ediel/rulebook/guideRegistry.ts:129–140` har bara PRODAT 26-A med `effectiveTo: null`; `lib/ediel/rulebook/versionSelector.ts:61` ger alltid `E2SE6A`; `lib/ediel/prodat/buildProdat.ts:194` hårdkodar `PRODAT:D:97A:UN:E2SE6A`; ingen 27.A-matris. `git grep E2SE7A` och `S19` ger noll träffar i `lib/`.
- 2 926 av 27.A-raderna har samma status som motsvarande 26.A-rad (bara kodtext/version skiljer), men utan datumstyrd version blir även dessa fel efter 2027-04-01. 308 rader avser nya undertyper Z13S/Z14S/Z15S/Z18S (fält 223 = S19) som saknas i `prodatSubtypeRegistry.ts:51–71`.

### 2. Kodlistor kontrolleras inte vid mottagning (ERC 42 uteblir) – 90 rader
Körprov: otillåtet värde gav **positiv APERAK**. Raderna kräver ERC 42 med fältet i A904 (P 26.A r4 §3.3 s. 93–96; Bilaga 4).
| Fält | Undertyper | Källcitat (Tillåtna kodvärden) | Kod |
|---|---|---|---|
| 222 Rapporteringsfrekvens | Z04 (6), Z06 (3), Z10M, Z14V/VH | "Giltiga koder: D, W, M, Q, Y" | listan bara i `lib/ediel/rulebook/prodatZ14Policy.ts:17`, som enbart körs vid sändning (`canonicalPolicyFieldValidator.ts:304` filtrerar bort Z14-fälten inkommande) |
| 217 Mätmetod | Z02 (2), Z04 (6), Z10M, Z14V/VH | "Giltiga koder: Z01, Z02, Z03, Z04" / "Z01, Z03, Z04 (elmarknaden)" | ingen inkommande lista utanför Z06 (`prodat26AFieldMatrix.ts:68` saknar allowedValues) |
| 242 Produktkod, 254 Avräkningsmetod | Z04 (6+6) | "L633Q … L917", "Z31, Z32" | listor bara i Z06/Z10-policyer (`prodatProductScope.ts:59–60`, `prodatMeterChangePolicy.ts:124`) |
| 220 Prioritet | Z04 (6), Z06 (3) | "Giltiga koder: P, A" | ingen lista alls (`prodat26AFieldMatrix.ts:73`) |
| 259 Räkneverkskod | Z04 (6), Z06 (3), Z10M | "enligt Svenska kraftnäts kodlista för räkneverkskoder" | ingen lista (`prodat26AFieldMatrix.ts:76`); ZZZZ accepterades även med mätarställningar i UTILTS |
| 513 Riktning | Z14V, Z14VH | "E17, E18, E19" | bara `prodatZ14Policy.ts:18` (sändning) |
| 217/254 i Z06 | Z06E/F/G (6) | – | avvisas med ERC 42 men **A904 = 242** i stället för 217/254 (`prodatProductScope.ts:59`) |

### 3. Saknad 313 avvisas trots att källan säger att den inte ska avvisas – 22 rader
- Källa (FK-PF-Z04L-313 m.fl., Felkod): "Saknas: inget fel; meddelandet avvisas inte och kvittens sänds ändå (T 24.A r7 §2.2 s. 18 går före P Bilaga 4 s. 122; rättelsepost K-01)".
- Kod: `lib/ediel/prodat/prodatHeaderDateRejection.ts:35` ger `missing` för alla koder utom Z01; körprov: negativ APERAK 41/313, hela meddelandet avvisat.

### 4. Meddelandedatum i framtiden accepteras – 22 rader (alla mottagna undertyper, fält 205)
- Källa: "Korrekt datum och format CCYYMMDDHHmm (DTM+137, format 203), ej framåt i tiden (Bilaga 4 s. 122)".
- Kod: `lib/ediel/prodat/prodatDateFields.ts:55` prövar bara kalender och format; DTM+137 år 2099 gav positiv APERAK.

### 5. Nätområdes-id (260) kontrolleras inte till innehåll – 21 rader
- Saknat 260 ger korrekt 41/260, men `RFF+Z05:NETWORK` (inte treställigt, okänt område) gav positiv APERAK. Format "an..35 EDIFACT, treställigt nätområdes-ID"; Bilaga 4: samma omr.id som i avsänd Z01/Z03 resp. id som finns hos mottagaren. Treställighet kontrolleras bara vid sändning av Z14 (`prodatZ14Policy.ts:123–129`).

### 6. Felaktig 311/312 hålls för manuell granskning i stället för ERC 42 – 44 rader
- Saknad 311 ger negativ APERAK 41/311 via den tilldelade huvudfelsvägen (test `__tests__/ediel-assigned-prodat-header-rejection.test.ts`, grönt) och saknad 312 ger 41/312 – men ett otillåtet värde (`99-XXX-PRODAT`, `E2SE9Z`) ger `manual_review` utan APERAK. Raderna kräver ERC 42 med A904 311/312 (och för 311 rättad kod i APERAK-svarets UNB, Bilaga 4 s. 122). Kod: `lib/ediel/prodat/prodatRegisterReadings.ts:64`, `prodatGasApplicability.ts:100`, `versionSelector.ts:61`.

### 7. Elanvändare i Z06E kontrolleras inte vid mottagning – 6 rader
- Källa (FK-PF-Z06E-NAD-UD): "Elanvändaren anges i Z06E, men inte i Z06F eller Z06G" (R i Z06E för NAD+UD, 227, 228, 316; P §2.2 s. 23).
- Kod: `prodatSubtypeRequirement.ts:31–35` säger E = required, men `canonicalPolicyFieldValidator.ts:304` undantar slutanvändarfälten från inkommande subtypskontroll och `fieldMatrix.ts:241–244` tillämpar bara förbud (utom Z14). Körprov: Z06E utan NAD+UD eller utan 227/228/316 gav positiv APERAK.
- 231/232 i Z06E (D enligt matrisen) får samma brist inkommande. I **Z09E** (sändning) är koden i stället strängare än källan: 231/232 är D i matrisen men R i `prodatSubtypeRequirement.ts:38–39`, så sändningen spärras (`FIELD_MATRIX_REQUIRED_FIELD_MISSING`) när postnummer/postort saknas.

### 8. Kodlistor vid sändning – 10 rader
- 217 i Z03L/LK/C/Z25 och Z09F/G: mätmetod tas som fri token ur portaldata (`lib/ediel/prodat/builders/profileRenderer.ts:139–140, 245–246`); sändningsvalideringen spärrar inte Z99.
- 222 i Z13V/VH: frekvensen är `z.string().max(35)` (`lib/ediel/services/evidenceReview.ts:9`); X spärras inte.
- 506 i Z13V/VH: energiprodukten är fri text (`lib/ediel/intent/renderers/servicePermission.ts:62`, `profileRenderer.ts:257`); 999 spärras inte.

### 9. Z14VH fält 321 – 1 rad
- Källa: R i Z14VH; saknat ger ERC 41/321. Kod: `lib/ediel/prodat/receivedZ14ReportingContext.ts:148` kräver 321 bara när en skyddad originalkontext med avgränsad period har lästs; utan kontext accepterades Z14VH utan 321.

### Manuellt prövade statusavvikelser som är OK
- 235/236 (D i matrisen, O i koden, 54 rader): vid mottagning avvisas saknat fält aldrig (likvärdigt); vid sändning skriver `lib/ediel/prodat/render/segments.ts:93–111` postnr/postort när värdena finns.
- Z05 240 (`-` i el, O i koden): medskickat RFF+Z06 ger ingen negativ APERAK; tabellen avviker (Z05 saknas i gaslistan `prodatGasApplicability.ts:61`) men utfallet stämmer.
- Z06F/G 249 (HÄRLEDD `-`, O i koden), Z06E/G 259 (D, O i register 1), Z13VH 321 (`render/validate.ts:80`): likvärdiga.

## (c) Hårdkodning och dubbletter

- **Versionskod E2SE6A inline** på många ställen: `lib/ediel/prodat/buildProdat.ts:194`, `lib/ediel/rulebook/versionSelector.ts:45,61`, `lib/ediel/rulebook/prodatRulebook.ts:41,61`, `lib/ediel/rulebook/prodatRuntimeProfileRegistry.ts:31`, `lib/ediel/rulebook/guideRegistry.ts:131,145`, `lib/ediel/prodat/prodatGasApplicability.ts:100`, `lib/ediel/core/receivedZ04HAddressAvailability.ts:78,229`, `lib/ediel/core/prodatZ10OwnSourceRegisterReadingDeclarations.ts:35`, `lib/ediel/core/edifactReferenceConstraints.ts:18–19`, `lib/ediel/ack.ts:926`. Ett versionsbyte till E2SE7A kräver ändringar i alla dessa.
- **PRODAT-huvudtyper i tre listor**: `prodat26AFieldMatrix.ts:3`, `fieldMatrix.ts:279` (`PRODAT_CODES`), `prodatSubtypeRegistry.ts:3` (typ).
- **Parallell PRODAT-fältlista**: `fieldMatrix.ts:282–314` (`PRODAT_COMMON`, `PRODAT_CODE_SPECIFIC`) med andra krav än den kanoniska matrisen (t.ex. Z18 fält 324 `dependent` på rad 313, kanoniskt R). Används via `fieldRulesForMessage` (`fieldMatrix.ts:426, 593`, `validatorLegacy.ts:186`, `fieldRuleRegistry.ts:82`).
- **Kodlistor spridda och dubblerade**: 217 i `prodatZ14Policy.ts:17`, `prodatProductScope.ts:59`, `services/evidenceReview.ts:9`; 254 i `prodatProductScope.ts:60`, `prodatMeterChangePolicy.ts:124`; 242 i `prodatMeterChangeFacts.ts:3` och `utiltsTimeSeriesProductCatalogue.ts:49`; 323 (B71–B76) i `prodatIncomingReportingPurpose.ts:32`, `prodatReportingPermissionContext.ts:5`, `prodatReportingPermissionTypes.ts:4`, `receivedZ14ReportingContext.ts:58`, `evidenceReview.ts:9`; 322/324 i `prodatPermissionAckFields.ts:47`; 506 `8716867000030` i `prodatZ14Policy.ts:18`, `prodatEnergyProduct.ts:58,60`, `utilts.ts:429`; 513 i `prodatZ14Policy.ts:18` och fast `E19` i `servicePermission.ts:68`; 310 `Z41` i `prodatDeathStatusPolicy.ts:67`; 306 i `prodat26AFieldMatrix.ts:71`. Bara 202, 204, 306 och 313 ligger i den kanoniska matrisen – därav bristerna i (b)2.
- **Undertypsregler i minst nio filer**: `prodatSubtypeRequirement.ts:18–49`, `prodatDateFields.ts:20–25`, `prodatParentApplicability.ts:6–16`, `prodatGasApplicability.ts:61`, `prodatDeathStatus.ts:57`, `prodatInvoiceePolicy.ts:101`, `prodatOptionalInstallationPolicy.ts:9–10`, `prodatDependentConditionEngine.ts:194–238, 402`, `prodatZ14Policy.ts:16–26`.
- **Längd 25 (fält 209/233)** inline i `prodatRegisterFields.ts:32`, `prodatOptionalInstallationPolicy.ts:72`, `render/segments.ts:102`, `ackGuidePolicy.ts:229`, `prodatDependentReferenceScope.ts:46` m.fl.; treställigt 260 bara i `prodatZ14Policy.ts:129`.
- **Application Reference** `23-DDQ-PRODAT`/`23-DGI-PRODAT` inline i `prodatRegisterReadings.ts:64`, `prodatRejectedIdentityScope.ts:73`, `loadPriorPermissionFlow.ts:36`, `receivedZ02EndUserAddressContext.ts:40`.
- **Fel vägtext**: fält 311 har `segmentPath:'UNB/S005/0026'` (`prodat26AFieldMatrix.ts:39`); 0026 är UNB-element 7, inte del av S005. Läsningen använder rätt element (`prodatRegisterReadings.ts`, `gasWireMessages` element 7), så bara diagnostiktexten blir fel.

## (d) EJ PRÖVAD

- FK-PF-Z06E-210, FK-PF-Z06F-210, FK-PF-Z06G-210 (D): villkoret "giltigt startdatum enligt Handboken" modelleras som explicit faktum (`prodatDependentConditionEngine.ts:197`). Ett felaktigt datum accepterades i körprovet, men det går inte att avgöra om villkoret gällde eller om T-09 (inget avvisande vid ej uppfyllt villkor) ska tillämpas.

## Begränsningar
- Bilaterala undertyper (Z04A, Z04-Z25, Z05-Z25) hålls som `manual_review` utan verifierad bilateral förmåga; deras körprov togs från Z04L/Z05L (samma kodväg). Det anges i motiveringen.
- D-rader bedömdes på status och villkorsmotor (`prodatDependentConditionEngine.ts`), inte på varje villkor i sak.
- Relationskontroller i Bilaga 4 (t.ex. 209/260 ska finnas hos mottagaren) prövades inte utöver att körprovet saknade databas.
