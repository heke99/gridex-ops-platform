# Område B2: PRODAT per undertyp, element- och segmentstruktur. Jämförelse mot v54

Kod: origin/main, commit 2137cb87. Indata: 4 253 rader i `omrade_B2.jsonl.gz`. Utdata: `ut_B2.tsv` med en rad per id. Antalet är kontrollerat: 4 253 rader och 4 253 unika id.

## Metod i korthet

- **PRODAT per undertyp (2 852 rader).** Varje rads tryckta status jämfördes maskinellt med `PRODAT_26A_FIELD_MATRIX` (13 funktioner × 77 fält). Alla 2 850 rader med en enskild BGM-kod stämmer. Väg, kvalificerare, CAV-komponent och NAD-elementposition jämfördes per fält och stämmer också.
  - Varje undertypskrav som avviker från huvudtypen (D→R/–/O, O→–, R→–) kopplades till den kodregel som avgör det: `prodatSubtypeRequirement.ts`, datumundantag, inaktiva föräldrar, IV-spärr för Z09, dödsfallsvillkor, registervillkor eller Z14-policy.
- **Mottagningsbeteendet** prövades i den riktiga beslutskedjan (`resolveCanonicalRuntimeDecision`) med syntetiska Z04L och Z14V. Proven byggdes med repots egna fixturer och kördes i scratch, utan att något ändrades i WT. Vid saknade fält, fel format, sekvensfel, 313, 204, 205, 206, 202 och 203 blev utfallet ERC 41/42 med A904, utom i de fall som anges nedan.
- Befintliga tester kördes: 8 filer, 719 tester, alla gröna (fältmatris, Z14 inkommande, D-undertyper, oanvända fält, datum, villkorsmotor).

## (a) Antal per utfall

| Utfall | Antal |
|---|---|
| OK | 3 418 |
| FEL | 115 (103 KÄLLA, 12 HÄRLEDD) |
| SAKNAS I KODEN | 99 |
| EJ PRÖVAD | 621 |
| FEL MOT BESLUT / AVVIKELSE MOT GRIDEX-KRAV / LUCKA | 0 |

Per flik:

| Flik | Fördelning |
|---|---|
| PRODAT per undertyp | OK 2 713, FEL 101, SAKNAS 38 |
| Elementstruktur | OK 533, FEL 6 |
| Segmentstruktur | OK 81, EJ PRÖVAD 6 |
| Flöden och byggregler | OK 33, FEL 6, SAKNAS 10, EJ PRÖVAD 390 |
| Övriga flikar | se TSV |

## (b) Viktigaste FEL och SAKNAS, per sakfråga

### 1. Saknad 313 avvisas med 41/313 (22 PF-rader samt KRAV-81D6053, VP-07 och V30-DGI-11)

- **Källa:** "En utelämnad begäran om APERAK ska inte behandlas som ett fel" (T 24.A r7 §2.2 s. 18; Svk4 i beslutstabellen). VP-07 säger: "Ingen 41/313 och ingen funktion 27 för detta."
- **Kod:** `lib/ediel/prodat/prodat26AFieldMatrix.ts:44` har 313=R för Z02–Z18. `lib/ediel/rulebook/fieldMatrix.ts:733` ger därför FIELD_MATRIX_REQUIRED_FIELD_MISSING.
- **Prov:** ett Z04L utan BGM/4343 fick negativ APERAK 41/313 "Kvittensbegäran saknas".
- Detta fungerar som det ska: NA accepteras och XX ger 42/313. Vid sändning sätts AB (`prodatDocumentFields.ts:76`).

### 2. Ingen kontroll av kontrollsiffra eller längd för kund-id (18 PF-rader för 227 i mottagna funktioner samt KRAV-03B9C54)

- **Källa:** Bilaga 4 s. 126 enligt raden: "Person- eller samordningsnummer: 12 tecken och korrekt checksiffra … Organisationsnummer: 10 tecken och korrekt checksiffra … Födelsedatum: CCYYMMDD".
- **Kod:** `lib/ediel/prodat/prodatPartyFields.ts:108-112` kontrollerar bara kodlistan 1/SE1/SE2 och 89/260. En kontrollsiffrekontroll finns inte i PRODAT (git grep gav inga träffar).
- **Prov:** följande accepterades med positiv APERAK:
  - 197001011235/SE2 (fel kontrollsiffra)
  - 5560000000/SE1 (fel kontrollsiffra)
  - 55600000001/SE1 (11 siffror)
  - 7001011234/SE2 (10 siffror)
  - 19701301/1 (ogiltigt datum)

### 3. Mottagna Z04 och Z14 kontrolleras inte mot kodlistan

Gäller 24 PF-rader för Z04 (217, 220, 222, 254, 242), 6 PF-rader för Z14V/VH (217, 222, 513) och 6 rader i Elementstruktur.

- **Källa (PF-Z04L-217):** "Giltiga koder: Z01, Z02, Z03, Z04 (Bilaga 4 s. 123) … Fel innehåll ger ERC 42 med A904=217". Motsvarande gäller 220 (P, A), 222 (D/W/M/Q/Y), 254 (Z31/Z32), 242 (produkttabellen s. 70–71) och 513 (E17–E19).
- **Prov:** följande värden gav positiv APERAK:
  - Z04L: 217=Z09, 220=X, 222=X, 254=Z99 och 242=L999
  - Z14V: 217=Z09, 222=X och 513=E99
- **Kontroll:** 223, 306, 506, 310 och 322/324 kontrolleras och gav 42.
- **Orsak:** värdelistorna ligger inte i `allowedValues` i matrisen.
  - Listan för 217/222/513 finns bara i den utgående Z14-policyn (`prodatZ14Policy.ts:17-19`).
  - 242/254 kontrolleras bara i Z06 och Z10 (`prodatProductScope.ts:60,109`, `prodatIncomingSelectedAck.ts`).
- **Samma brist:** V45-B07-SVAR (HÄRLEDD), där en utgången produkt (L403) ska ge negativ APERAK.

### 4. 205 framåt i tiden accepteras (22 PF-rader för 205 i mottagna funktioner)

- **Källa:** "Korrekt datum/rätt format (CCYYMMDDHHmm), ej framåt i tiden" (Bilaga 4 s. 122).
- **Prov:** `DTM+137:209909171200:203` gav positiv APERAK. Fel format gav korrekt 42/205.

### 5. 27.A/E2SE7A saknas helt (99 rader SAKNAS I KODEN)

- Raderna gäller:
  - PF-*-312 (38)
  - originalexempel 27.A (21)
  - valda exempel 27.A (19)
  - 27.A-motprov för struktur och APERAK (4)
  - MC-14, FT-09, BD-01, BP-01, FP-10, V46-B08, R-PRODAT-X-005
  - S19/Z13S/Z14S (MSG-P-DELNING-27, KRAV-ABD02E5, GP7-07, PD-23)
- **Kod:** `git grep E2SE7A -- lib/ediel` ger 0 träffar. Profilen är hårdkodad till `PRODAT:D:97A:UN:E2SE6A` (`lib/ediel/core/messageBuilder/segmentSchema.ts:59`, `lib/ediel/core/edifactReferenceConstraints.ts:18`).
  - Ingen datumstyrd växling 2027-04-01 och inget tvåveckorsfönster.
  - S19 saknas i `prodatSubtypeRegistry.ts:51-71`.
- **Prov:** fel 312 (E2SE5A) gav manual_review utan APERAK, inte 42/312 som Svk13 anger.

### 6. Övriga FEL

| Rader | Säkerhet | Avvikelse | Kod |
|---|---|---|---|
| PF-EL-240 | KÄLLA | 240 är bara för naturgas. Gasvillkoret täcker Z04/Z06/Z10, men Z05 (O) och Z09 (D) saknar undantag för el. | `prodatGasApplicability.ts:61` |
| PF-Z06F-249, PF-Z06G-249 | HÄRLEDD | 249 ska utelämnas i F/G. Koden har O för alla Z06-varianter och läser in födelsedatumet utan kundkoppling. | `parser.ts:179` |
| P-20 | HÄRLEDD | PRODAT ska ha UNOC:3, men UNB+UNOA:3 och UNOC:2 accepterades. | `edifactValidation.ts:76` |
| FP-04-SVAR | HÄRLEDD | TGT behandlar saknad BGM/1004 som syntaxfel med negativ CONTRL. Koden ger positiv CONTRL och APERAK 41/203. Det är ett medvetet val med eget test. | |
| FP-07-LUCKA | HÄRLEDD, Gridex tolkning | Blandade BGM-funktioner i samma UNB–UNZ ska ge negativ APERAK 27. Koden ger manual_review utan APERAK. FP-07, att blandningen hålls utanför affärsbehandlingen, är OK. | |

## (c) Hårdkodning och dubbletter

- **Profilsträngen `PRODAT:D:97A:UN:E2SE6A`** står inline på minst nio ställen:
  - `core/messageBuilder/segmentSchema.ts:59`
  - `core/edifactReferenceConstraints.ts:18`
  - `core/prodatOwnSourceRegisterReadingDeclarations.ts:53`
  - `core/prodatSourceRegisterReadingDeclarations.ts:30`
  - `core/prodatZ10OwnSourceRegisterReadingDeclarations.ts:100`
  - `core/receivedZ04HAddressAvailability.ts:74`
  - `core/unsmSourceConflicts.ts:51`
  - `lib/customer-cases/engine.ts:234`, med en egen 25A→E2SE5A-växel
  - `intent/renderers/customerMasterdataZ01.ts:133`

  En versionsväxling måste göras på alla dessa ställen.
- **`23-DDQ-PRODAT` och `23-DGI-PRODAT`** står i `rulebook/prodatApplicationReference.ts:20-21` och på nytt i:
  - `rulebook/prodatProductScope.ts:18`
  - `core/prodatZ10OwnSourceRegisterReadingDeclarations.ts:35`
  - `core/receivedZ04HAddressAvailability.ts:78,229`
- **Listan med BGM-funktioner** finns i fyra kopior:
  - `prodat26AFieldMatrix.ts:3`
  - `fieldMatrix.ts:279`
  - `segmentSchema.ts:57` och `:60`
- **Undertypskrav (D-celler)** är spridda över minst sju filer:
  - `prodatSubtypeRequirement.ts:18-49`
  - `prodatDateFields.ts:20-25` (datumundantag, bland annat 216/Z09D, som också står i `prodatSubtypeRequirement.ts:47`)
  - `prodatParentApplicability.ts:6-9` (Z14N-föräldrar)
  - `prodatInvoiceePolicy.ts:101` (Z09 utom E)
  - `prodatDeathStatus.ts:57` (tillåtna undertyper för 310)
  - `prodatDependentConditionEngine.ts:195-237`, där `z14_except_n` för 209/326/325 återupprepar källregeln
  - `prodatDependentConditionEngine.ts:402` (Z06E/G för register)
- **Kodlistor i CAV** står inline och ofullständigt:
  - 217/222/506/513 i `prodatZ14Policy.ts:17-19`
  - 322/324 i `prodatPermissionAckFields.ts:47`
  - B71–B76 på minst fyra ställen: `prodatReportingPermissionContext.ts:5`, `prodatIncomingReportingPurpose.ts:32`, `receivedZ14ReportingContext.ts:58`, `services/administration.ts:12`
  - Z31/Z32 i `prodatMeterChangePolicy.ts:124`, `prodatMeterChangeFacts.ts:76,124` och `prodatProductScope.ts:60`
  - Z41 i `prodatDeathStatusPolicy.ts:67`
  - Bara 306 ligger i matrisens `allowedValues` (`prodat26AFieldMatrix.ts:71`)
  - Det saknas en central kodlista per fält som både mottagning och sändning läser. Det är orsaken till sakfråga 3.
- **Etiketten för fält 311** är `UNB/S005/0026` (`prodat26AFieldMatrix.ts:39`, `fieldMatrix.ts:283,762`). Rätt väg är UNB/0026, och läsningen använder rätt position (element 7).

## (d) EJ PRÖVAD och varför

| Rader | Skäl |
|---|---|
| Flöden och byggregler, 390 | Process-, frist-, AI/BI-, faktura- och kvittensflöden (P-01–P-17, PR-*, VS-*, RS-*, GS7-*, T-* m.fl.) hör till områdena C/D/E/F. Bland dem 147 GRIDEX-rader om tillstånd och bevakning. |
| Godkännandefall, 51 | Kräver körning mot Svk:s TGT/AGT. |
| EIFS, 36 | Kräver körning mot Svk:s TGT/AGT. |
| Datumprov v17, 19 | Fristberäkning. |
| PRODAT originalexempel, 26.A-delen, 19 | Exemplens råtext finns inte i underlaget. Motsvarande strukturmotprov (CTRL-*) är prövade och OK. |
| Valda exempelfält, 18 | Bara Z04L prövat (OK). Övriga beror på kodlistekontroller som saknas (sakfråga 3). |
| P-35 och P-35-SVAR | Främmande NAD+DO gav positiv APERAK i den kanoniska kedjan. Routningsskiktet före kedjan prövades inte, så inget slutligt utfall. |
| V31-TYP-03/04/07/09/12/13 | S17, S18 och Z24 är alla giltiga i Z15. Avvisning mot förväntad variant kräver korrelation med Z13/Z18, som inte prövades. |
| Segmentstruktur, 6 (FTX max 1, SG4 max 2, SG6 max 1) | Nationell maxförekomst kontrolleras inte i FTX (`prodatFreeText.ts:52-63`). För SG4/SG6 är den inte verifierad. Katalogens högre gräns gäller. |
| PROV-rader, 19 | Kopplade prov som kräver flödes- eller tidsdata (FS-*, V31-TIDPROV-*, V46-PRODAT-G*, PD-08, V12-O05). |

**Anmärkning om OK-raderna.** För PF-rader och Elementstruktur avser OK tryckt status, väg, format och undertypsupplösning enligt KÄLLA-grunden. Mottagningsbeteendet är provat för Z04L och Z14V och för de mottagningsregler som nämns i motiveringen. Kodlistor för Z06 och Z10 utöver 242/254 är inte provade.
