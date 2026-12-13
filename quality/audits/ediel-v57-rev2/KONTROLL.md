# Källprövning av granskningen Gridex Ediel v57 rev2

Underlag: extern granskning "Källprövning av Ediel v57, andra kontrollen" (13 december 2026, mot main 9b7230da).
Rapporten används som påståenden att pröva, inte som källa. Varje rad i
[kontroll.tsv](kontroll.tsv) jämför påståendet med originalkällan fält för fält:
undertyp, riktning, villkor, felkod och kvittens.

Ingen regel har ändrat läge. Ingen produktionsaktivering grundas på denna granskning.

## Källor och kontrollsummor

Kontrollsummorna jämfördes med `quality/audits/ediel-regelgranskning-2026-12-03/bevis/bifogade-filer.sha256`. Alla fyra stämmer.

| Kod | Dokument | SHA-256 |
|---|---|---|
| P26 | PRODAT-APERAK 26.A/16.B, 2026-11-04 | `121546dcfbd8189688ef62620439d4c12d927c50c3d6f007f747ccf28b7a9b1b` |
| P27 | PRODAT-APERAK 27.A/16.B, 2026-11-04 | `ef2e066f307bce0ece2190cade990ea19bacb2f58b56f0cf8071edceebd4376e` |
| U | UTILTS-APERAK 25.A-5 (E5SE5A), 2026-10-01 | `b76a61b9aa6f136771e5db4948296d1b632b8d775314eb6c93783595ae419db2` |
| H | Elmarknadshandboken 26B (NEMHB.pdf) | `36d6a92ac55adecf427d8af21278144c045458a7234ca6487c95a1f4df2a1876` |

Sidnummer är PDF-sidor. L 2026:1281, I 2026:1282, F 2026:1522 och propositionen
finns inte i repot eller bland de uppladdade filerna. Påståenden som bara vilar på dem är **OVERIFIERADE** och har inte lett till någon åtgärd (R25).

## Antal per klassning (28 rader)

| Klassning | Antal |
|---|---|
| DIREKT KÄLLSTÖD | 5 (R03, R04, R05, R12, R13) |
| REDAN KORREKT | 8 (R01, R06, R15, R16, R18, R19, R20, R21) |
| HÄRLEDD | 5 (R07, R09, R11, R26, R27) |
| ÖPPEN | 10 (R02, R08, R10, R14, R17, R22, R23, R24, R25, R28) |
| FEL I RAPPORTEN | 0 |

R03 till R05 bekräftar rapportens rättelser av användarens sammanställning. Räkningen gjordes ur `FALTKATALOG_LUCKOR_v57.json`:

- E66, S07, E72, S04 och S06: R/X/D/O = 84/56/13/3. De tre O är E72 260a, 260b och 260c.
- Alla 481 luckor: 240/154/75/12.
- E73 har 7 X och E74 har 6 X.

Dessa rättelser kräver ingen kodändring.

## Avvikelser i Gridex

### Åtgärdade, med direkt källstöd

**A1 (R12). Kod- och valutakontroll för belopp och pris i UTILTS S01/S05 saknades.**

U bilaga 1 s.127 kräver följande:

- MOA/C516/5025 = 9 (fält 522).
- MOA/C516/6345 = tre bokstäver A–Z (269a).
- PRI/C509/5125 = CAL (523).
- CUX/C504/6347 = 2 och CUX/C504/6345 = tre bokstäver A–Z (269b).

Enligt s.121 ger fel fördefinierad kod ERC 42 med fältnumret i A904. Enligt s.58 är fälten D endast i S01 och S05.

Före rättningen godtogs `MOA+7`, `PRI+AAA`, `CUX+2:sek`, `CUX+2:SE1`, `MOA+9:1.23:sek` och `MOA+9:1.23:S1K` utan fel.

Rättning: `lib/ediel/utilts/monetaryCodeGuide.ts`. Kontrollen är kopplad till körningen (`quantityPrecision.utiltsDecimalGuideIssues`) och till den kanoniska fältvalideraren på två ställen. Utfallet är en negativ APERAK med 42 och rätt fält. Ingen UTILTS-ERR skapas.

**A2 (R13). CUX med en annan 6347 än 2 gav 41/269b (saknas).**

Det ska vara 42/269b, eftersom det är fel kod. Rättning: `lib/ediel/utilts/fieldMatrixConditions.ts`. Kravet på saknad valuta ställs inte när fönstret innehåller en CUX med fel kvalificerare.

Commit: `3d73ef4a5`.

### Inte åtgärdade

| Rad | Avvikelse eller lucka | Skäl |
|---|---|---|
| R02 | Gridex behandlar UTILTS-X som förbjudet (42) via den publicerade matrisen. U s.121 ger ingen sådan allmän regel. | Kräver separat källprövning, se F1 |
| R14 | Okänd men formellt korrekt ISO-kod (XYZ) godtas | Inte uttryckligen en 42-kontroll; testet fastställer att den godtas |
| R07, R09, R11 | Z13 utan 209, 40/109 för 327, villkor för 302/321 | Härledda |
| R27 | Generatorns likhetsnyckel och parning | Filen är reserverad för en annan gren; följs upp separat |

## Härledda regler (genomförs inte)

| Id | Härledning | Beslut eller test som behövs |
|---|---|---|
| H1 (R09) | Kod 109 är i P27 uttryckligen knuten till Z09D, när både 210 och 211 skickas (ändringslogg och s.123). Att använda den för ett intervall i 327 (DTM+164) är en analogi. | Ägar- eller Svk-beslut om 40/109 eller 42/327. Test: `DTM+164:202704010000:203` jämfört med ett intervall. |
| R07 | P27 s.107 och s.80: Z07 krävs om anläggnings-id finns, och LI krävs i Z13. Z13 saknar 209. | Byggtest för positiv APERAK på Z13 utan Z07 |
| R11 | P27 s.18 och s.123: 302 och 321 per variant. Den treåriga gränsen gäller VH. | Svk-besked om framtida eller utelämnat slut i Z14VH. Ingen generell 42/302 eller 42/321. |
| H2 (R20) | U s.101 och s.103: varje IDE får ett utfall, och kvittenserna grupperas. | Regressionstest med ett original som har fyra IDE: två godkända, en med anvisningsfel och en med funktionsfel. Väntat utfall är tre grupper och fyra utfall. |
| H3 (R26) | Mätningsförslaget (28 dagar, nämnare och liknande) | Ägarbeslut. Det finns inget källkrav. |

## Öppna frågor (till ägaren eller Svk/Ediel)

- **F1.** Ska ett UTILTS-fält med `-` (X) som ändå skickas avvisas med 42, eller ignoreras? U s.121 innehåller ingen motsvarighet till PRODAT s.121.
- **F2.** Finns en tvingande ordning för Z07 och LI i SG4 i en PRODAT-APERAK? P27 s.131 visar båda ordningarna, och s.128 varnar för fel i exemplen.
- **F3.** Hur ska två RFF+LI i samma LIN hanteras, både när värdena är lika och när de är olika? Vilken felkod och kvittens gäller?
- **F4.** Ska 310/Z41 utelämnas i en Z06E vid bilateral uppdatering som inte gäller dödsfall? Det finns en konflikt mellan P27 s.21–22, s.73 och s.111. Avgör också om 40/110 är rätt mappning när behörighet saknas.
- **F5.** Gäller något för framtida eller utelämnat slutdatum, eller för ett avvikande men giltigt startdatum, i Z14VH?
- **F6.** Ska en formellt korrekt men okänd ISO 4217-kod avvisas automatiskt med 42/269a eller 42/269b?
- **F7.** S02 för en dygnsavräknad anläggning utan överenskommelse: vilken svarstyp, nivå och referens gäller?
- **F8.** E47: vilka typer, orsaker och periodgränser omfattas av byteskontrollen?
- **F9.** Prioriteten för kund-id i skyddade fall: H s.33–34 jämfört med P27 s.82.
- **F10.** Vilket är tidigaste tillåtna 302 för Z13S? Finns någon avvisningskod vid en retroaktiv start?
- **F11.** Ska inkommande Z13S med mätmetod Z03 godtas? P27 s.139–140 jämfört med §2.3.
- **F12.** P26 och P27 s.122 listar E2SE5A, medan UNH-beskrivningen anger E2SE6A och E2SE7A. Vilken gäller?
- **F13.** Hur ska syftet "Giltigt tillstånd saknas" representeras? Det finns sju alternativ i E 12 kap. 8 §, medan P27 s.76 anger B71–B76.
- **F14.** Författningsfrågorna i "Åtta övriga luckor". Författningstexten behövs innan någon prövning kan göras.

## Testbevis

`__tests__/ediel-utilts-monetary-code-guide.test.ts` innehåller 13 tester, och alla passerar. Varje fall körs genom den publika `validateRulebookMessage` och genom `runUtiltsRuntimeForMessage`, både i läget guideOnly och fullt.

- Godtas: PRI+CAL med CUX+2:SEK, MOA+9 med SEK och CUX+2:XYZ (den öppna frågan).
- Avvisas med 42 och rätt fält:
  - `CUX+2:sek` och `CUX+2:SE1` ger 269b.
  - `CUX+1:SEK` ger 269b, inte 41.
  - `PRI+AAA` ger 523.
  - `MOA+9:…:sek` och `MOA+9:…:S1K` ger 269a.
  - `MOA+7` ger 522.
- `CUX+2:SEKK` stoppas redan av syntaxkontrollen, med `UNSM_ELEMENT_LENGTH_INVALID`.
- PRI+CAL utan CUX ger fortfarande 41/269b.
- Den negativa APERAK:en innehåller ERC 42, A904 = 269b och texten `INCORRECT DATA sek`.

Regressionstesterna passerade: 10 befintliga UTILTS-filer med 282 tester (field-conditions, negative-ack-own-content, field-matrix, quantity-precision, profile-own-scope, field-projection, aperak-source-text, runtime-cutoff, s01-area-aggregate-sql och persistence-processor).

## Verifiering

| Kommando | Utfall |
|---|---|
| `tsc --noEmit -p tsconfig.app.json` | 0 |
| `tsc --noEmit -p tsconfig.tests.json` | 0 |
| `eslint` på de 5 ändrade filerna | 0 |
| `node scripts/check-large-source-file-budget.cjs` | godkänd |
| `node scripts/generate-ediel-rules.cjs --check` | aktuell (35 399 regler) |
| `node scripts/check-ediel-rule-registry.cjs` | giltig |
| `node scripts/ediel-rule-regression.cjs` | 0 |

Ingen regelfil ändrades och regelutgåvans hash är oförändrad. Ingen migrering behövs.
