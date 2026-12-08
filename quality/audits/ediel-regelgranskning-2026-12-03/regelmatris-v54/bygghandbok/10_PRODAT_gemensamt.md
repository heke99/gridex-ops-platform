Källa: regelmatris v52 (SHA-256 a65892201fd983d3…), flikar Bygg varje meddelande, EDIFACT-kuvert, Segmentstruktur, Elementstruktur, PRODAT per undertyp, PRODAT register 2+, Kvittens och fel, APERAK fält, Flöden och byggregler, Arkiv: Källgranskning v4–v7, PRODAT 27A övergång, PRODAT 27A APERAK, Meddelanden och undertyper, EIFS krav per paragraf, Regler vid leverantörsbyte v46, Z03L LK regelmatris.

# PRODAT – gemensamma byggregler för elhandelsföretaget (DDQ)

Den här filen gäller alla PRODAT-typer som elhandelsföretaget sänder eller tar emot. Typfilerna 11–18 hänvisar hit för kuvert, segment, element, teckenregler och de gemensamma kontrollerna. APERAK-svaret beskrivs i `30_APERAK_PRODAT.md`.

**Källförkortningar.** P = Ediel-anvisning PRODAT och APERAK 26.A rev 4 (2026-11-04). P27 = samma anvisning 27.A rev 1. T = Ediel-anvisning generella tekniska regler 24.A rev 7. H = Elmarknadshandboken 26B. EIFS = EIFS 2025:1. Sidnummer är PDF-sidor så som v52 anger dem (exempel: UNH står på P s. 43).

**Statuskoder.** R = ska alltid sändas. D = ska sändas när villkoret är uppfyllt; saknas tillämpligt villkor eller är det inte uppfyllt gäller O (T §7.5, v52 ENV-LEX-EXTRA). O = frivillig. – eller X = sänds inte. M i segmenttabellerna = obligatorisk.

## 1. Vilka PRODAT-typer elhandelsföretaget hanterar

| Typ | Funktion | Riktning | Undertyper (fält 223) | Fil |
|---|---|---|---|---|
| Z01 | Förfrågan om kundidentitet/nätavtal | EH → N | L (Z22), LK (Z23) | 11 |
| Z02 | Svar på Z01 | N → EH | L (Z22), LK (Z23) | 11 |
| Z03 | Anmälan om leveransstart/övertagande, återtag | EH → N | L (Z22), LK (Z23), C (Z24) | 12 |
| Z04 | Bekräftelse till tillträdande, anvisad eller mottagningspliktig EH | N → EH | L, LK, C, A (Z26), D (Z70) | 13 |
| Z05 | Slutbesked till frånträdande EH | N → EH | L, LK, C | 14 |
| Z06 | Ändrade grunddata från nätet | N → EH | E (E34), F (E64), G (E32) | 15 |
| Z08 | Hävning eller bilateral uppsägning | EH → N | H (Z25), LK (Z23, bilateral) | 16 |
| Z09 | Ändrade grunddata från elhandlaren | EH → N | B (Z27), D (Z70), E (E34), F (E64), G (E32) | 17 |
| Z10 | Mätarbyte | N → EH | M (E58) | 18 |

Källa: P §2.1 s. 14–15, §2.6 s. 66–67; v52 Meddelanden och undertyper rad 7–44 (MSG-P-Z01L … MSG-P-Z10M). Översikten i P §2.1 trycker "Z34" för undertyp E; koden på tråden är `E34` (P §2.6 s. 67; v52 PR-08, MSG-P-Z06E). Bilaterala Z03/Z04/Z05 med `Z25` byggs inte som standardvariant (v52 MSG-P-Z03-Z25 … MSG-P-Z05-Z25, P-16).

## 2. Profil, version och giltighet

| Period | UNH/S009 (PRODAT) | UNH/S009 (APERAK) | UNB/0026 | Regel |
|---|---|---|---|---|
| 2026-04-01 – 2027-03-31 | `PRODAT:D:97A:UN:E2SE6A` | `APERAK:D:96A:UN:E2SE6A` | `23-DDQ-PRODAT` | P §2.6 s. 43, §3.5 s. 99; v52 MC-01, BD-01, ENV-UNH-PRODAT |
| från 2027-04-01 (27.A r1) | `PRODAT:D:97A:UN:E2SE7A` | `APERAK:D:96A:UN:E2SE7A` | `23-DDQ-PRODAT` | P27 §2.6 s. 42, §3.5 s. 99; v52 PV-001, P27-AP-UNH0057 |
| 2027-04-01 – 2027-04-14 | Mottagning: även närmast föregående `E2SE6A` ska tas emot och tolkas med sin egen kodlista. Utgående trafik använder alltid `E2SE7A`. | | | T §1.4 s. 4; v52 PV-002, REV4-FLOW-06, BD-01 |

- Bilaga 4 s. 122 trycker `E2SE5A` som giltig elkod. Det är en kvarvarande äldre version som inte är underhållen; kontrollera `E2SE6A` (v52 MC-01, P-K-122-1-03). `E2SE5A` och annan utgången version utanför fönstret är ogiltig: Beslut 2026-12-05 (Svk13, härlett): BGM 27 med ERC 42, A904 312 och A905 `Felaktigt Version <värde>`; `E2SE6A` godtas 2027-04-01–2027-04-14 (T §1.4 s. 4).
- Omsändning efter profilbytet använder version vid sändtid och ny 203 (v52 PV-003; Beslut 2026-12-05 (D9)).
- `23-DGI-PRODAT` gäller bara energitjänsteföretagets Z13/Z14/Z15/Z18 och hör inte till elhandelsföretagets flöden (P bilaga 4 s. 122; v52 BD-04).
- Affärsregler har egna datum, oberoende av filprofilen: Z04L inom 24 timmar från nätets mottagning av Z03L från 2027-01-01 (E23, Svk38), Z04A (`Z26`) är ordinarie anvisning till och med 2027-06-30 och används från 2027-07-01 bara när elhandlaren förlorat sitt balansansvar och det inte återställts (Svk5; v52 PV-008, VP-12).

## 3. Kuvert UNA … UNZ

Ett kuvert (UNB–UNZ) får bara innehålla PRODAT med samma BGM-funktion; Z03 och Z09 får inte blandas i samma utbyte (P §2.1 s. 15; v52 BYGG-P-01, Z03L-LK-R-LIN). Ett profilstridigt men syntaktiskt korrekt kuvert stoppas före affärseffekt (v52 TK-03).

| Pos | Element | Status | Format | Värde vid sändning | Mottagarens kontroll | v52-ID |
|---|---|---|---|---|---|---|
| UNA | 6 tecken | M | an1 ×6 | `UNA:+.? '` – komponent `:`, element `+`, decimal `.`, släpptecken `?`, reserverad blank, segmentslut `'` | Läs separatorer från UNA | ENV-UNA-1…6 |
| UNB 1.1 | S001/0001 | M | a4 | `UNOC` | Teckenuppsättning mot familj | ENV-UNB-S001-0001 |
| UNB 1.2 | S001/0002 | M | n1 | `3` | Paret UNOC:3 | ENV-UNB-S001-0002 |
| UNB 2.1 | S002/0004 | M | an..35 | Avsändarens Ediel-id (5 siffror) | Registrerad avsändarväg | ENV-UNB-S002-0004 |
| UNB 2.2 | S002/0007 | R | an..4 | `ZZ` för Ediel-id (14 = GLN, ZZZ = EIC när tillåtet) | Kvalificerare mot id-typ | ENV-UNB-S002-0007 |
| UNB 2.3 | S002/0008 | O | an..14 | Registrerad returadress/subadress, versaler, ej Å Ä Ö | – | ENV-UNB-S002-0008 |
| UNB 3.1 | S003/0010 | M | an..35 | Mottagarens Ediel-id | Mottagare och kanal | ENV-UNB-S003-0010 |
| UNB 3.2 | S003/0007 | R | an..4 | `ZZ` | – | ENV-UNB-S003-0007 |
| UNB 3.3 | S003/0014 | O | an..14 | Mottagarens subadress, versaler, ej Å Ä Ö | – | ENV-UNB-S003-0014 |
| UNB 4.1 | S004/0017 | M | n6 | ÅÅMMDD, avsändarens lokala tid | Format | ENV-UNB-S004-0017 |
| UNB 4.2 | S004/0019 | M | n4 | TTMM, lokal tid | Format | ENV-UNB-S004-0019 |
| UNB 5 | 0020 | M | an..14 | Unik kontrollreferens, ny vid varje nytt utbyte | Dubblett från samma avsändare → negativt CONTRL | ENV-UNB-0020 |
| UNB 6 | S005 | X | – | tom position | T §7.5 | ENV-UNB-S005-0022/0025 |
| UNB 7 | 0026 | D | an..14 | `23-DDQ-PRODAT` | BPI mot roll; fel → se §15 | ENV-UNB-0026 |
| UNB 8 | 0029 | X | – | tom position | – | ENV-UNB-0029 |
| UNB 9 | 0031 | D | n1 | `1` (kvittensbegäran) | CONTRL sänds även om 0031 saknas | ENV-UNB-0031, REV6-ENV-01 |
| UNB 10 | 0032 | X | – | tom position | – | ENV-UNB-0032 |
| UNB 11 | 0035 | D | n1 | `1` endast i test; utelämnas i drift | Trafikklass | ENV-UNB-0035 |
| UNZ 1 | 0036 | M | n..6 | Antal UNH–UNT i utbytet | Syntax | ENV-UNZ-0036 |
| UNZ 2 | 0020 | M | an..14 | Samma som UNB/0020 | Avvikelse = syntaxfel | ENV-UNZ-0020 |

Mönster: `UNB+UNOC:3+11111:ZZ+22222:ZZ+261207:1030+P261207001++23-DDQ-PRODAT++1'`

## 4. Teckenregler

| Regel | Innehåll | v52-ID / källa |
|---|---|---|
| Teckenuppsättning | UNOC:3 = ISO 8859-1. Å, Ä, Ö skickas okonverterade i textfält. | P §4.2 s. 110; ENV-UNB-S001-0001 |
| Förbjudna tecken | Å, Ä, Ö, å, ä, ö får inte förekomma i anläggnings-id (209/233/319), serie-id (240) och mätarnummer (224/225). Subadresser i UNB med versaler utan Å Ä Ö. | P §4.2 s. 110; ENV-LEX-ID |
| Släpptecken | `?` före `'`, `+`, `:` eller `?` gör tecknet till data. `?` räknas inte i fältlängden. Exempel: `Vädermyren 1?:22` = "Vädermyren 1:22". | ENV-UNA-4; P bilaga 3 s. 120 |
| Separatorer | `:` komponent, `+` element, `'` segmentslut. Tomma avslutande element/komponenter skickas inte; en tom mellanposition behålls med separator. | ENV-UNA-1…6; T §4.1 |
| Versaler | Koder och kvalificerare skrivs exakt som i kodlistan (versaler). Identifierare skrivs normalt med versaler utan blanktecken. | ENV-LEX-ID |
| Styrtecken | Inga styrtecken, inga radbrytningar, inga avslutande blanktecken. Filens radbrytningar i denna handbok är bara för läsbarhet. | ENV-LEX-TEXT; T §2.1.2 |
| Numeriska fält | Inga utfyllnadsnollor i variabla numeriska fält (`UNT+023` är fel). Alfanumeriska värden behåller avsiktliga inledande nollor (t.ex. UNH/0062 `0001`). | REV6-ENV-03; ENV-LEX-NUMBER |
| Decimaltecken | Punkt. Konstant `1.08` skrivs `CAV+:::1.08'`. | ENV-UNA-3; ENV-LEX-NUMBER |
| Datumformat | 203 = CCYYMMDDHHmm (12 siffror), 102 = CCYYMMDD, 805 = timmar (tidszon), 801/802/804/806 = antal år/månader/dygn/minuter. 719 och 806 som period används inte i PRODAT. | P §2.6 s. 45–54; P-24 |
| Extra data | Syntaktiskt giltig extra uppgift i X-, streck- eller ej uppfylld D-position ger varken negativt CONTRL eller negativt APERAK; den ignoreras och originalet sparas. | T §7.5; P bilaga 4 s. 121; SF-09, ENV-LEX-EXTRA |

## 5. Segmentdiagram

```
UNH  M1
BGM  M1
DTM  M2            (DTM+137, DTM+ZZZ)
FTX  O1            (FTX+AAI, fält 301 – används inte som standard)
SG4  R2  NAD       (NAD+FR, NAD+DO)
 └ SG6  O1  RFF    (RFF+XA, fält 315, endast under NAD+FR i Z03)
SG8  M999 LIN      (en per anläggning och register)
 ├ DTM  D5         (92, 93, 157, 51, 90, 91, 329, 354, 693, 164)
 ├ FTX  O1         (FTX+ACB, fält 303)
 ├ SG12 D1  QTY    (QTY+31, fält 213)
 ├ SG14 D18 CCI    (ett CCI per egenskap)
 │   └ CAV  R1     (värdet för CCI)
 ├ SG16 D10 RFF    (MG, Z02, VC, Z05, Z07, ANJ, LI, Z09 …)
 └ SG17 D4  NAD    (UD, IT, IV, Z02)
UNT  M1
```

Källa: P §2.5 s. 40; v52 Segmentstruktur rad 7–87 och 191–196 (P-S-040-SG4 … P-S-040-SG17), REV7-STR-01. SG6 ligger under SG4, och SG12/SG14/SG16/SG17 ligger under samma SG8 som sin LIN.

### Segmenttabell

| Ordning | Grupp | Segment | Status | Max | Innehåll | v52-ID | P s. |
|---|---|---|---|---|---|---|---|
| 1 | – | UNH | M | 1 | Meddelandehuvud | P-S-043-05 | 43 |
| 2 | – | BGM | M | 1 | Funktion 202, id 203, 204, 313 | P-S-044-05 | 44 |
| 3 | – | DTM | M | 2 | 137 meddelandedatum, ZZZ tidszon | P-S-045-07, P-S-045-18 | 45 |
| 4 | – | FTX | O | 1 | Fritext huvud (301) | P-S-046-05 | 46 |
| 5–6 | SG4 | NAD | R | 2 | FR avsändare, DO mottagare | P-S-047-08, P-S-048-18 | 47–48 |
| 7–8 | SG4/SG6 | RFF | O | 1 | XA avsändarens org.nr (315) | P-S-048-05 | 48 |
| 9–10 | SG8 | LIN | M | 999 | Sekvens 314, anläggning 209, register 258 | P-S-049-05 | 49 |
| 11 | SG8 | DTM | D | 5 | Datumfält | P-S-051-07 … P-S-054-18 | 51–54 |
| 12 | SG8 | FTX | O | 1 | Fritext anläggning (303) | P-S-055-05 | 55 |
| 13–14 | SG8/SG12 | QTY | D | 1 | Uppskattad årsenergi (213) | P-S-056-07 | 56 |
| 15–17 | SG8/SG14 | CCI + CAV | D | 18 | Egenskaper, ett par per egenskap | P-S-057-05 … P-S-077-21 | 57–77 |
| 18–19 | SG8/SG16 | RFF | D | 10 | Referenser | P-S-078-08 … P-S-080-43 | 78–80 |
| 20–21 | SG8/SG17 | NAD | D | 4 | Parter för anläggningen | P-S-081-07 … P-S-085-05 | 81–85 |
| 22 | – | UNT | M | 1 | Segmentantal och referens | P-S-086-05 | 86 |

Header-DTM har max 2 i v52 Segmentstruktur rad 9 (P s. 45), SG8-DTM max 5 (rad 19). Det första (eller enda) registret för varje anläggning innehåller alltid fält 223 i SG14; register 2 och senare hämtar 223 från register 1 (§8).

## 6. Element för element

Kolumnen "Fält" anger applikationsfältets nummer i P §2.2 s. 17–24; samma nummer används i APERAK:s A904. Alla icke nämnda element har svensk status X och sänds inte (P §2.6 s. 42; v52 Elementstruktur P-DE-*).

### UNH (P s. 43)

| Element | Status | Format | Värde | Fält |
|---|---|---|---|---|
| 0062 | M | an..14 | Unik referens inom utbytet, samma i UNT | – |
| S009/0065 | M | an..6 | `PRODAT` | – |
| S009/0052 | M | an..3 | `D` | – |
| S009/0054 | M | an..3 | `97A` | – |
| S009/0051 | M | an..2 | `UN` | – |
| S009/0057 | R | an..6 | `E2SE6A` (från 2027-04-01 `E2SE7A`) | 312 |
| 0068, S010 | X | – | sänds inte | – |

Exempel: `UNH+1+PRODAT:D:97A:UN:E2SE6A'` (v52 P-DE-043-08 … P-DE-043-25, REV6-ENV-02).

### BGM (P s. 44)

| Element | Status | Format | Värde | Fält |
|---|---|---|---|---|
| C002/1001 | R | an..3 | Funktion `Z01`…`Z10` | 202 |
| C002/1131, 3055, 1000 | X | – | – | – |
| 1004 | R | an..35 | Meddelandets unika id, ej blankt | 203 |
| 1225 | O | an..3 | `9` original, `5` ersättning | 204 |
| 4343 | R | an..3 | `AB` begär APERAK; `NA` positiv APERAK ej nödvändig. Obligatoriskt `AB` i alla typer utom Z01. | 313 |

Exempel: `BGM+Z03+P20261207000001+9+AB'` (P-DE-044-10 … P-DE-044-21; P-21). Fält 203 får aldrig återanvändas för ett rättat meddelande efter negativt APERAK (P §3.2 s. 90; P-33).

### DTM i huvudet (P s. 45)

| Segment | 2005 | 2380 | 2379 | Fält |
|---|---|---|---|---|
| Meddelandedatum | `137` | CCYYMMDDHHmm, applikationens skapandetid i normaltid, ej framåt i tiden | `203` | 205 |
| Tidszon | `ZZZ` | `1` | `805` | 206 |

Exempel: `DTM+137:202612071030:203'` `DTM+ZZZ:1:805'` (REV4-P-02).

### FTX i huvudet (P s. 46)

`FTX+AAI+++<text>'` – 4451 `AAI`, C108/4440 an..70 (fält 301), upp till fem 4440. Sänds inte som standard; bara efter bilateral överenskommelse (REV6-FLOW-03).

### SG4/NAD avsändare och mottagare (P s. 47–48)

| Element | FR (avsändare) | DO (mottagare) |
|---|---|---|
| 3035 | `FR` | `DO` |
| C082/3039 | Ediel-id, fält 207 | Ediel-id, fält 208 |
| C082/1131 | `160` | `160` |
| C082/3055 | `SVK` | `SVK` |
| C058, C080, C059, 3164, 3229, 3251 | X | X |
| 3207 | `SE`, fält 207 | `SE`, fält 208 |

Exempel: `NAD+FR+11111:160:SVK+++++++SE'` `NAD+DO+22222:160:SVK+++++++SE'`. NAD+FR byggs före NAD+DO (BYGG-P-02). Sju plustecken mellan C082 och 3207 behåller de tomma positionerna.

### SG4/SG6/RFF avsändarens organisationsnummer (P s. 48)

`RFF+XA:5560000001'` – 1153 `XA`, 1154 an..35 fält 315. Används endast i Z03 och då direkt efter NAD+FR.

### SG8/LIN (P s. 49)

| Element | Status | Format | Värde | Fält |
|---|---|---|---|---|
| 1082 | R | n..6 | Löpnummer: 1 för första LIN, +1 för varje ny LIN i meddelandet | 314 |
| C212/7140 | R när C212 sänds | an..35, högst 25 tecken | Anläggnings-id | 209 |
| C212/3055 | R | an..3 | `9` = GS1 (GSRN), `89` = nätägarens id | 209 |
| C829/5495 | R när C829 sänds | an..3 | `1` | 258 |
| C829/1082 | R när C829 sänds | n..6 | Registernummer, börjar om på 1 för varje anläggning | 258 |

C212 är obligatorisk i alla PRODAT-typer utom Z13 (och Z14N). C829 sänds bara när mätaren har flera register och bara i Z04, Z06 och Z10 (P s. 49; P-DE-049-*; REG2-Z04-258).

Exempel: `LIN+1++735999000000000013:::9'`, register 2: `LIN+2++735999000000000013:::9+1:2'`.

### SG8/DTM (P s. 51–54)

| Kvalificerare 2005 | Betydelse | Format 2379 | Fält | Används i (elhandelns typer) |
|---|---|---|---|---|
| `51` | Datum för första mätaravläsning | 203 | 212 | Z04 (O) |
| `90` | Rapportstartdatum | 203 | 302 | Z04 (O; bara om tim-/kvartserier skickas och datumet avviker från avtalsstart) |
| `91` | Rapportslutdatum | 203 | 321 | används inte av DDQ |
| `92` | Avtal, startdatum | 203 | 210 | Z01, Z03, Z04 (R); Z06/Z10 (D: ändring före leveransstart); Z09D (D) |
| `93` | Avtal, slutdatum | 203 | 211 | Z05, Z08 (R); Z06 (O); Z09D (D) |
| `157` | Giltighetsdatum, giltig fr o m | 203 | 216 | Z06, Z10 (R); Z09 utom Z09D (R) |
| `329` | Födelsedatum | 102 | 249 | O i Z01–Z06E och Z08 |
| `354` | Tidslängd | 801/802/804/806 | 508 | Z04, Z06F, Z10 (R); Z06E/G (O) |
| `693`, `164` | Tillståndets tidstämpel, upphör | 203 | 326, 327 | används inte av DDQ |

Exempel: `DTM+92:202701010000:203'`, `DTM+354:15:806'` (kvart), `DTM+354:1:802'` (månad), `DTM+329:19121212:102'`. Elmarknaden ska kunna hantera kvarts- och månadsvärden; övriga varianter (t.ex. dygn 804) bara efter överenskommelse (P s. 53).

### SG8/FTX (P s. 55)

`FTX+ACB+++<text>'`, fält 303. Samma begränsning som huvudets fritext.

### SG12/QTY (P s. 56)

`QTY+31:<heltal>:KWH'` – 6063 `31`, 6060 n..15 heltal kWh utan decimaler, minst 0 (fält 213); 6411 `KWH` frivillig. Årsenergi 0 är giltig och skiljs från saknat värde (REV7-P-01).

### SG14/CCI + CAV (P s. 57–77)

Varje egenskap byggs som `CCI++<kod>'` följt av `CAV+<värde>'`. CCI: 7059 X, C502/6313 = kod. CAV: kodat värde i C889/7111 (första komponenten) eller fritt värde i C889/7110 (fjärde komponenten, `CAV+:::värde`).

| CCI 6313 | Egenskap | CAV-form | Tillåtna värden | Fält | P s. |
|---|---|---|---|---|---|
| `Z02` | Konstant | `CAV+:::<tal>` | numeriskt > 0, punkt som decimal | 214 | 57 |
| `Z03` | Gammal konstant | `CAV+:::<tal>` | numeriskt > 0 | 215 | 58 |
| `Z04` | Mätmetod | `CAV+<kod>` | `Z01` profil (månad/år), `Z02` tim/dygn, `Z03` nätägaren avgör, `Z04` kvart | 217 | 59 |
| `Z05` | Antal siffror | `CAV+:::<heltal>` | heltal > 0 | 218 | 60 |
| `Z06` | Antal siffror, gammal mätare | `CAV+:::<heltal>` | heltal > 0 | 219 | 61 |
| `Z07` | Installationsstatus | `CAV+<kod>` | `Z11` stängd, `Z12` aktiv | 306 | 62 |
| `Z08` | Tariffkod | `CAV+<kod>` | bilateralt avtalad kod an..3 | 307 | 63 |
| `Z09` | Prioritet | `CAV+<kod>` | `P` prioriterad, `A` avkopplingsbar kategori A | 220 | 64 |
| `Z12` | Rapporteringsfrekvens | `CAV+:::<kod>` | `D`, `W`, `M`, `Q`, `Y` | 222 | 65 |
| `Z13` | Transaktionstyp (undertyp) | `CAV+<kod>` | `Z22`, `Z23`, `Z24`, `Z25`, `Z26`, `Z27`, `Z70`, `E34`, `E58`, `E64`, `E32` (DDQ-flöden) | 223 | 66–67 |
| `Z16` | Räkneverkskod | `CAV+:::<kod>` | Svenska kraftnäts kodlista för räkneverkskoder | 259 | 68 |
| `Z15` | Avräkningsmetod | `CAV+<kod>` | `Z31` månadsavräkning, `Z32` dygnsavräkning | 254 | 69 |
| `Z14` | Produktkod | `CAV+:::<kod>` | L917 (Z01/Z04 med Z31), L633Q–L642Q, L651Q–L654Q (Z04 kvart med Z32) | 242 | 70–71 |
| `Z17` | Kundstatus | `CAV+Z41` | `Z41` dödsfall | 310 | 73 |
| `Z22`–`Z25` | Riktning, tillståndets status/syfte/orsak | – | används bara i Z13–Z18 (DGI) | 513, 322–324 | 74–77 |

Rapporteringsfrekvens `Q` betyder kvartal, aldrig kvartsvärden; kvartsvärden anges i 508 och 217 (REV5-P-07). Fält 242 är första 7110; energiprodukten 506 (andra 7110, `CAV+::::8716867000030`) hör till ESCO-flödena och får inte ersätta 242 (REV5-P-01, REV5-P-05). Ren energilagring har två anläggnings-id med L652Q (inmatning) och L653Q (uttag) (REV7-FLOW-01).

Produktkoder enligt P s. 70–71 (v52 REV5-P-01, Tidsserieprodukter):

| Kod | Anläggning | Mätmetod 217 | Avräkning 254 |
|---|---|---|---|
| L917 | Månadsavräknad förbrukning | Z01 eller Z04 | Z31 |
| L639Q | Vanlig kvartsmätt förbrukning | Z04 | Z32 |
| L640Q | Avkopplingsbar last | Z04 | Z32 |
| L654Q | Industriförbrukning > 50 MW (exakt 50 MW: öppen fråga Svk16) | Z04 | Z32 |
| L633Q | Ospecificerad produktion | Z04 | Z32 |
| L634Q | Vattenkraft | Z04 | Z32 |
| L635Q | Landbaserad vindkraft | Z04 | Z32 |
| L636Q | Kärnkraft | Z04 | Z32 |
| L637Q | Övrig värmekraft | Z04 | Z32 |
| L638Q | Gasturbin/diesel (reservkraft) | Z04 | Z32 |
| L641Q | Solkraft | Z04 | Z32 |
| L642Q | Vågkraft | Z04 | Z32 |
| L651Q | Havsbaserad vindkraft | Z04 | Z32 |
| L652Q | Energilager, produktion | Z04 | Z32 |
| L653Q | Energilager, förbrukning | Z04 | Z32 |

### SG16/RFF (P s. 78–80)

Alla RFF byggs `RFF+<1153>:<1154>'`, 1154 an..35; 1156 och 4000 sänds inte.

| 1153 | Referens | Fält | Används i (DDQ-typer) | P s. |
|---|---|---|---|---|
| `MG` | Mätarnummer | 224 | Z04, Z10 (R); Z05, Z06, Z08 (O) | 78 |
| `Z02` | Gammalt mätarnummer | 225 | Z10 (R) | 78 |
| `VC` | Leverantörens avtalsnummer | 308 | Z03, Z05, Z06, Z08 (O) | 78 |
| `Z05` | Nätområdesid, tre tecken | 260 | alla DDQ-typer (R) | 79 |
| `Z08`, `Z06` | Värmevärdesområde, serie-id | 320, 240 | bara naturgas | 79 |
| `Z07` | Referens till anläggning (förbrukningsanläggning knuten till produktion), högst 25 tecken | 319 | Z04D (R) | 80 |
| `ANJ` | Referens till avtal/fullmakt | 261 | Z01, Z03 (R) | 80 |
| `LI` | Ärendereferens | 226 | alla (R) | 80 |
| `Z09` | Tillståndets id | 325 | bara Z14/Z15/Z18 | 80 |

Ärendereferensen LI är skild från 203 och UNH/0062 (REV5-P-09, P-26).

### SG17/NAD (P s. 81–85)

| Element | UD elanvändare | IT anläggning | IV fakturamottagare | Z02 balansansvarig |
|---|---|---|---|---|
| 3035 | `UD` | `IT` | `IV` | `Z02` |
| C082/3039 | Kund-id, fält 227 | Anläggnings-id, fält 233 (= 209), högst 25 tecken | Fakturamottagare-id, fält 250 | Ediel-id, fält 262 |
| C082/1131 | `SE2`, `SE1`, `1` eller utelämnas (se §10) | X (tom) | som UD | `160` |
| C082/3055 | `260` eller `89` | `9` eller `89` | som UD | `SVK` |
| C080/3036 ×2 | Namn 1 (M), namn 2 (O), fält 228 | X | Namn 1 (M), namn 2 (O), fält 251 | X |
| C059/3042 ×3 | Adress 1–3 (O), fält 229 | Adress 1 (M), 2–3 (O), fält 234 | Adress 1 (M), 2–3 (O), fält 252 | X |
| 3164 | Postort (fält 232) | Postort (fält 236) | Postort (fält 317) | X |
| 3251 | Postnr oredigerat (fält 231) | Postnr (fält 235) | Postnr (fält 253) | X |
| 3207 | Landkod ISO 3166 (fält 316), alltid när NAD+UD finns | Landkod (fält 237), frivillig | Landkod (fält 318) | X (sänds inte) |

Exempel:
`NAD+UD+191212121212:SE2:260++Andersson:Anna+Exempelgatan 1 LGH 1001+Exempelby++12345+SE'`
`NAD+IT+735999000000000013::9+++Exempelgatan 1+Exempelby++12345+SE'`
`NAD+IV+5560000001:SE1:260++Exempelbolaget AB+Box 1+Exempelby++12346+SE'`
`NAD+Z02+44444:160:SVK'`

NAD+Z02: utelämna 3207 och alla namn- och adresselement (REV5-P-08, REV7-STR-02). I Z05 avser fält 262 den tidigare balansansvarige; i Z09B den nya.

### UNT (P s. 86)

`UNT+<0074>+<0062>'` – 0074 n..6 antal segment från och med UNH till och med UNT; 0062 = UNH/0062 (REV7-STR-03, ENV-UNT-0074/0062).

## 7. Ordning inom grupper

| Regel | Innehåll | Källa |
|---|---|---|
| Segmentordning | UNH, BGM, DTM, FTX, SG4, SG8 …, UNT. Inom SG8: LIN, DTM, FTX, SG12, SG14, SG16, SG17. | P §2.5 s. 40; BYGG-P-02…06 |
| SG4 | NAD+FR före NAD+DO. SG6/RFF+XA direkt efter NAD+FR. | BYGG-P-02 |
| SG14 | Varje CCI följs direkt av sin CAV. Ordningen mellan egenskaperna är inte föreskriven; Bilaga 5 visar olika ordning. Gridex sänder i stigande kodordning: Z02, Z03, Z04, Z05, Z06, Z07, Z08, Z09, Z12, Z13, Z14, Z15, Z16, Z17, Z22, Z23, Z24, Z25 (alla 18 koder i v52 Elementstruktur SG14/CCI 6313; de som inte används i undertypen utelämnas). Gridex tar emot valfri ordning så länge EDIFACT-grammatiken för grupp, segment, position och upprepning följs. | P bilaga 5 s. 128–142; P27 Bilaga 5 s. 139–141; Beslut 2026-12-05 (E1) |
| SG16 | Ordningen mellan RFF är inte föreskriven. Gridex sänder MG, Z02, VC, Z05, Z06, Z07, Z08, ANJ, LI, Z09 (alla tio kvalificerare i v52 Elementstruktur SG16/RFF 1153). Gridex tar emot valfri ordning. | P §2.6 s. 78–80; Beslut 2026-12-05 (E1) |
| SG17 | Ordningen mellan NAD är inte föreskriven. Gridex sänder UD, IT, IV, Z02 (alla fyra roller i v52 Elementstruktur SG17/NAD 3035). Gridex tar emot valfri ordning. | P §2.6 s. 81–85; Beslut 2026-12-05 (E1) |
| Upprepning | Samma CCI, RFF-kvalificerare eller NAD-roll får bara förekomma en gång per SG8; DTM i SG8 högst 5 gånger. Överskriden UNSM-gräns ger negativt CONTRL. En upprepning som UNSM tillåter men anvisningen inte tillåter prövas i APERAK: Öppen fråga (Svk9, till Svenska kraftnät; lucklistan L-Svk9). Tills vidare: ERC 42 med A904 för fältet (härledd, ej uttrycklig). | T §2.1.2 s. 12–13; E25, Svk9 |
| Fel grupp | En placering som bryter UNSM-strukturen ger negativt CONTRL. Är filen syntaktiskt giltig men saknar ett fält som anvisningen kräver i gruppen ges negativt APERAK med ERC 41, A904 = fältnummer och A905 `<Fältnamn> saknas`. Om ett segmentexempel bryter UNSM avgörs av UNSM-diagrammet för PRODAT D.97A. Gridex sänder aldrig så. | Enligt källa (Svk11); T §2.1.2 s. 12–13; P §3.3 s. 95–96 |

## 8. Flera register (räkneverk)

Källa: P bilaga 2 s. 116–118; v52 PRODAT register 2+ (REG2-*), P-28.

1. Flera register rapporteras bara i Z04, Z06 och Z10. Z01–Z03, Z05, Z08 och Z09 har ett LIN per anläggning utan C829 (REG2-SCOPE).
2. Varje register får ett eget LIN. LIN/1082 (fält 314) fortsätter obrutet över hela meddelandet. C829/1082 (fält 258) börjar på 1 för varje anläggning (REG2-Z04-258).
3. En mätare med ett register har inget C829 alls.
4. Flera mätare på samma anläggning rapporteras under var sitt (fiktivt) anläggnings-id; mottagaren använder nätets id och skapar inget eget (REG2-METER).
5. Alla register rapporteras, även när värdena är identiska.

| Fält | Z04 | Z06 | Z10 | Regel för register 2+ |
|---|---|---|---|---|
| 209 | R | R | R | Samma anläggnings-id som register 1 |
| 258 | R | R | R | 2, 3 … |
| 213 | R | D | D | Z06/Z10: sänds om det fanns i register 1 |
| 214 | D | D | D | Z04/Z06F/Z10: när mätarställningar skickas i UTILTS. Z06E/Z06G: om det fanns i register 1 |
| 218 | D | D | D | som 214 |
| 259 | D | D | D | som 214; koden skiljer registren |

Övriga icke-obligatoriska uppgifter behöver inte upprepas. Mottagaren använder register 1:s värden och ignorerar senare kopior men sparar originalet (REG2-COMMON).

Övriga uppgifter, även R-fält som 210, 217, 222, 223, 226, 242, 254, 508 och 319, hämtas från register 1. Mottagaren ignorerar kopior under register 2 och senare men sparar originalet (P bilaga 2 s. 117; v52 P26-R4-REG-OMFANG, Z04L-TGT-REGISTER2-L917, REG2-COMMON). Ett register 2 som bara innehåller fälten i tabellen ovan är därmed komplett.

Exempel (två register, dubbeltariff med räkneverkskoderna 201 höglast och 202 låglast enligt v52 Räkneverkskoder REG17-01-027/028):
```
LIN+1++735999000000000013:::9+1:1'
DTM+92:202701010000:203'
QTY+31:7000:KWH'
CCI++Z02'
CAV+:::1'
CCI++Z05'
CAV+:::6'
CCI++Z13'
CAV+Z22'
CCI++Z16'
CAV+:::201'
… övriga fält för anläggningen, RFF+LI, NAD …
LIN+2++735999000000000013:::9+1:2'
QTY+31:5000:KWH'
CCI++Z02'
CAV+:::1'
CCI++Z05'
CAV+:::6'
CCI++Z16'
CAV+:::202'
```

## 9. Namn och adress

Källa: P bilaga 3 s. 119–120; v52 REV6-P-01, REV6-P-04, PV-010.

**Namn (C080/3036, högst två komponenter à 35 tecken).**
- Privatperson: både förnamn och efternamn. Kan de delas: efternamn i första, förnamn i andra komponenten. Kan de inte delas: hela namnet i första. Omvänd ordning ska inte ge avvisning.
- Näringsidkare: företagsnamnet i första komponenten; andra används om namnet är längre än 35 tecken. Vid sammanfogning rekommenderas ett blanksteg om första delen är exakt 34 tecken och den andra är ifylld (visningsregel, inget valideringsfel).
- Saknat obligatoriskt namn ger ERC 41 med A904 228 (elanvändare) eller 251 (fakturamottagare).

**Adress (C059/3042, högst tre komponenter à 35 tecken).**

| Avsändaren kan skilja ut | Komponent 1 | Komponent 2 | Komponent 3 |
|---|---|---|---|
| gata, box och c/o | gata (med nummer, bokstav och lägenhetsnummer eller våning) | box | c/o |
| bara c/o | gata + box | tom | c/o |
| bara box | gata + c/o | box | – |
| bara gata | gata | box + c/o | – |
| ingenting | adressen i brevordning från första komponenten | fortsättning | fortsättning |

- Första komponenten får aldrig vara tom om andra eller tredje har innehåll; sätt då `.` i första.
- Gatuadress exempel: `Hundvägen 7A LGH 1234` eller `Hundvägen 7A 5tr`.
- Postnummer skrivs oredigerat utan blanksteg i 3251, ort i 3164. För NAD+IT ska postnummer och ort anges om möjligt (v52: 235/236 "D – om det är möjligt").
- När fakturamottagarens gatuadress skickas ska postadress (postnummer, ort, land) alltid skickas.
- Elanvändarens adress (229) ska fyllas i om den finns (D).

**Fakturamottagare (NAD+IV).** Skickas när fakturamottagarens adress skiljer sig från elanvändarens. I Z06E skickas NAD+IV även när en tidigare avvikande fakturaadress ändrats till att bli lika; då har NAD+UD och NAD+IV samma adress (REV7-P-02). När NAD+IV skickas är 250, 251, 253, 317 och 318 obligatoriska och 252 anges om möjligt. Mottagande elhandlare bedömer en ny fakturaadress innan den förs in (P bilaga 3 s. 120).

**Anläggning (NAD+IT).** Alltid i Z02, Z04, Z05, Z06; får skickas i Z01, Z03, Z08. När NAD+IT skickas: 233 = samma värde som 209 och samma 3055, 234 ifyllt (P s. 83; BD-04).

## 10. Kund-id (fält 227 och 250)

Källa: P §2.6 s. 81–82, 84, bilaga 4 s. 126; H §4.1.4 s. 77; v52 REV4-P-04, REV7-P-03, REV7-FLOW-02.

| Prioritet | Identitet | 3039 | 1131 | 3055 | Kontroll vid mottagning |
|---|---|---|---|---|---|
| 1 | Personnummer eller samordningsnummer (endast efter överenskommelse med elanvändaren) | 12 siffror, t.ex. `191212121212` | `SE2` | `260` | 12 tecken, kontrollsiffra över de 10 sista |
| 1 | Organisationsnummer | 10 siffror, t.ex. `5560000001` | `SE1` | `260` | 10 tecken, kontrollsiffra |
| 2 | Födelsedatum | 8 siffror CCYYMMDD | `1` | `260` | Verkligt datum CCYYMMDD |
| 3 | Nätägarens kundidentitet | nätets id | utelämnas | `89` | Tolkas i rätt nätföretags kontext |

- Enskild firma: den fysiska personens tolvsiffriga personnummer med `SE2`, även om kunden är registrerad som juridisk person hos elhandlaren. Ett i övrigt giltigt Z03 får inte avvisas för att nätet bara har tio siffror för firman (REV7-FLOW-02).
- I Z03L/LK gäller handbokens ordning när person-, samordnings- och organisationsnummer inte kan användas: först nätets registrerade kund-id för uttagspunkten, därefter födelsedatum (H §4.1.4 s. 77; Z03L-LK-R-F227).
- När avsändaren känner födelsedatumet men använder ett annat kund-id bör DTM+329 (fält 249) sändas.
- NAD+IV använder samma kodregler (P s. 84).
- Fel kvalificerare eller kodlisteansvarig rapporteras på fält 227 respektive 250 (P bilaga 4 s. 121; REV6-P-02).
- Z04 som godkänner Z03 återger samma kundidentitet som Z03 (REV7-FLOW-02).

## 11. Tid

| Regel | Innehåll | Källa |
|---|---|---|
| Normaltid | Alla tider i PRODAT anges i svensk normaltid UTC+1 året runt; `DTM+ZZZ:1:805`. Tid lagras normaliserad till UTC med originalvärde, tidskodning och originalreferens; lokala datum behålls som datum och sluttidpunkt vid midnatt anges `0000` (D3). | P §2.6 s. 45; FT-14; Beslut 2026-12-05 (D3) |
| Kuverttid | UNB/S004 är avsändarens lokala tid (sommartid på sommaren). Jämför aldrig UNB-tid och DTM+137 utan omräkning. | T §4.2 s. 25; RP-09, FT-14 |
| Meddelandedatum | DTM+137 = när applikationen skapade meddelandet, ej framåt i tiden. | REV4-P-02 |
| Bytesögonblick | Leverans byts kl. 00.00 normaltid på bytesdagen: `DTM+92:CCYYMMDD0000:203`. Under sommartid motsvarar det kl. 01.00 lokal tid. Frånträdande debiterar strikt före brytpunkten, tillträdande från och med. | H §4.1 s. 69; P-06, RS-07 |
| Giltighetsdatum | Mätarbyte och strukturändring anges kl. 00.00 den aktuella dagen (DTM+157). | P bilaga 1 s. 112; KRAV-43CC6AC |
| Kvittensklocka | 30 minuter räknas från att filen kom mottagarens EDI-system tillhanda, inte från avsändarens DTM. | P §3.2 s. 89; EIFS 1 kap. 4 §; FT-14 |
| Frister i dagar | Kalenderdagar från dagen efter den utlösande händelsen (utlösande dag är dag 0; Z03L som inkommer den 1:a ger tidigast leveransstart den 15:e). Beslut 2026-12-05 (Ei2, härlett): lag 1930:173 gäller fristerna i EIFS 2025:1; infaller sista dagen för en åtgärd på lördag, söndag, annan allmän helgdag, midsommarafton, julafton eller nyårsafton får åtgärden vidtas nästa vardag (2 §), och motpartens åtgärd godtas då nästa vardag; Gridex planerar egna sändningar till den oflyttade dagen. | H §4.1 s. 68; Ei2 |

## 12. Referenser, ärende och kancellering

**Tre skilda identiteter (v52 P-26, REV5-P-09).**
- UNB/0020: utbytets kontrollreferens, ny för varje nytt utbyte.
- UNH/0062: meddelandets referens inom utbytet.
- BGM/1004 (203): meddelandets id, unikt över tid för avsändaren. APERAK svarar på 203 i A255.
- RFF+LI (226): ärendereferens per anläggning, unik över tid för den som initierar ärendet; följer ärendet genom svar och återtag.

**Ärendereferensens regler (P bilaga 4 s. 125; REV5-P-09; P-K-125-1-13).**

| Meddelande | 226 ska vara |
|---|---|
| Z01, Z03, Z08, Z09 (initierande) | Ny, egen referens |
| Z02 | Samma som motsvarande Z01 |
| Z04L, Z04LK | Samma som motsvarande Z03 |
| Z05L efter Z08H | Samma som Z08H |
| Z05L/LK i övrigt, Z04A, Z04D, Z06, Z10 | Nätföretagets egen referens |
| Z0xC | Samma som det meddelande som återtas |

**Kancellering (återtag) – grundregler.**
1. Ett återtag är ett eget meddelande med samma huvudtyp och undertyp C (`CAV+Z24`), samma anläggning och exakt samma ärendereferens som originalet (P §2.6 s. 67, bilaga 4 s. 125; P-07).
2. Ändrad start- eller sluttid meddelas alltid som återtag plus nytt meddelande, aldrig som ersättning (BGM/1225 = 5 används inte för detta):
   - Z03C + nytt Z03 med **ny** ärendereferens.
   - Z04C + nytt Z04 med **samma** ärendereferens som det kvarstående Z03.
   - Z05C + nytt Z05 med **ny** ärendereferens.
   (H §4.1 s. 69–71, §4.1.7, §4.1.11; v52 REV5-P-09; öppen fråga Q4, besvarad.)
3. Ett Z03C som kommer innan nätet skickat Z04L/LK ska alltid ha positivt APERAK (P §3.2 s. 90).
4. Avsändare och mottagare ska ha rutiner så att återtag inte behandlas före originalet (P §2.1 s. 15). För annulleringar (Z0xC, Z1xC) och för Z02, Z04L/LK, Z05L, Z14 och Z15 ska 226 vara samma som i originalet (P Bilaga 4 s. 125). Ett återtag som kommer före sitt original hålls i en kort, tidsbegränsad korrelationskö så att kvittensfristen hålls. Saknas giltigt original när kön löper ut sänds negativt APERAK med ERC 42 och A904 226, och återtaget får ingen affärseffekt (Beslut 2026-12-05 (E9)).
5. Hävning (Z08H) kan inte annulleras (H; v52 PR-09).

## 13. Dubbletter och omsändning

| Situation | Hantering | Källa |
|---|---|---|
| Samma UNB/0020 från samma avsändare medan originalet är aktivt | Negativt CONTRL | T §2.1.2; ENV-UNB-0020 |
| Samma 203 (BGM/1004) från samma verifierade avsändare | ERC 40, A903 103 "Dubblett av meddelandet". Samma BGM-id från annan avsändare är inte 103. | P §3.3 s. 94; REV6-P-05, SF-05 |
| Samma ärende (samma 226, typ, anläggning, kund och leverantör) redan mottaget | ERC 40, A903 104. Samma LI i en tillåten respons, uppföljning eller kancellering är inte 104. | P §3.3 s. 94; REV6-P-05 |
| Samma anläggning och bytestidpunkt i flera PRODAT | Bara första korrekta meddelandet beaktas; senare avvisas som applikationsfel. Rättelser av tidigare avvisade meddelanden behandlas. | P §3.2 s. 90; P-33 |
| Liknande meddelande från annan aktör | ERC 40, A903 106, bara när affärsdubbletten kan styrkas. | P §3.3 s. 94; REV6-P-05 |
| Rättat meddelande efter negativt APERAK | Ny affärstransaktion med nytt UNB-id och nytt BGM-id (203). RFF+LI följer profilens regel för process och rättelsetyp; där profilen inte anger annat får Z03 och Z18 nytt LI. Intern ärendekoppling till den avvisade versionen behålls. | P §3.2 s. 89–90; P-33, PV-003; Beslut 2026-12-05 (E10) |
| Negativt CONTRL | Rätta och sänd hela meddelandet i nytt utbyte med ny UNB-referens som är unik över tid; BGM följer flödets profil. | P §4.1 s. 110; P-33; Beslut 2026-12-05 (E11) |
| Transportfel | Omsändning endast när meddelandet inte kom fram (fel i överföringen). Samma UNB-id återanvänds aldrig för en fil som kan ha kommit fram, eftersom återanvänt interchange-id ger negativt CONTRL. Vid okänd leveransstatus stäms kvittenser och utväxlingslogg av före omsändning. | P §4.1 s. 110; T §2.1.2 s. 13; Beslut 2026-12-05 (D12) |

## 14. Kvittensflöde (gemensamt)

| Steg | Vem | Frist | Innehåll | Källa |
|---|---|---|---|---|
| CONTRL | Mottagaren av varje EDIFACT-utbyte, även APERAK | Normalt inom 3 minuter, senast 30 minuter | `UCI/0083=1` godkänt, `4` avvisat. Aldrig CONTRL på CONTRL. | T §2.1 s. 12; EIFS-D-01-04-002 |
| APERAK | Mottagaren av PRODAT | Inom 30 minuter från att filen kom mottagarens EDI-system tillhanda | Positivt eller negativt per anläggning, se fil 30 | P §3.2 s. 89; EIFS 1 kap. 4 § 2 st.; EIFS-D-11-05 |
| Larm | Avsändaren | Direkt vid negativt CONTRL eller negativt APERAK; efter 30 minuter utan kvittens | Automatiskt larm; påtala för mottagaren senast inom tre vardagar räknat från att kvittensen uteblev (Gridex sändtid + 30 minuter). Öppen fråga (Ei3, till Ei; lucklistan L-Ei3) om startpunkten | T §2.1 s. 12; EIFS 1 kap. 4 § 3 st.; H §10.1.10; D14, Ei3 |
| Affärssvar | Se respektive typfil | Typberoende | Z02, Z04, Z05 … | typfilerna |

Z04 kan komma före det positiva APERAK som besvarar Z03; Z04 räknas då som kvittens och det sena APERAK ska inte ge fel (P §3.2 s. 90; SF-03, P-34).

## 15. Mottagarens fältkontroller (alla typer)

Kontrollerna gäller när fältet finns och ska finnas för den mottagna undertypen (kontrollera först P §2.2). Grå fält i bilaga 4 kontrolleras inte, men alla datum kontrolleras för format. Extra innehåll i fält som inte ska finnas får inte ge negativt APERAK (P bilaga 4 s. 121). Saknat obligatoriskt fält ger ERC 41 med A904 = fältnummer och A905 `<Fältnamn> saknas`. Felaktigt innehåll ger ERC 42 med A905 `Felaktigt <fältnamn> <värde>`. Nivå: "M" = hela meddelandet (BGM 27), "A" = anläggningen (BGM 34).

| Fält | Fältnamn (A905) | Kontroll | Fel → svar | Nivå | v52-ID |
|---|---|---|---|---|---|
| 311 | Application Reference | `23-DDQ-PRODAT` för elhandelns typer | Svar med förväntad BPI i APERAK:s UNB; ingen egen ERC-kod i källan | M | P-K-122-1-02, MC-05, AP-PRODAT-UNB0026 |
| 312 | Version | `E2SE6A` (`E2SE7A` från 2027-04-01; `E2SE6A` tas emot t.o.m. 2027-04-14) | Saknas: 41/312. Utanför giltigt fönster (t.ex. `E2SE5A`): BGM 27 med ERC 42/A904 312 (Beslut 2026-12-05 (Svk13, härlett)) | M | P-K-122-1-03, MC-01; Svk13 |
| 202 | Meddelandenamn | Z01–Z06, Z08–Z10, Z13–Z15, Z18; typen implementerad hos mottagaren | Ogiltig kod: ERC 42/202. Giltig men ej implementerad typ: ERC 40/A903 100 | M | P-K-122-1-04 |
| 203 | Meddelandeidentifikation | Ej blankt; inte tidigare mottaget från samma avsändare | Dubblett: ERC 40/A903 103. Saknas: ingen APERAK kan byggas (SF-02) | M | P-K-122-1-05, SF-02 |
| 204 | Meddelandefunktion | grå | ingen kontroll | – | P-K-122-1-07 |
| 313 | Kvittensbegäran | `AB` eller `NA` | Saknas: avvisas inte, APERAK sänds (T §2.2 s. 18); för Z01 beslutat, eftersom tabellen i P §2.2 går före Bilaga 4 (P s. 16), och för Z02–Z18 Beslut 2026-12-05 (Svk4, stängd i omgång 4; se BESLUT.md).. Annan kod: tills vidare ERC 42/A904 313 (härledd) | M | P-K-122-1-06, VP-07; Svk4 |
| 205 | Meddelandedatum | Format 203, verkligt datum, ej framåt i tiden | 41/42 | M | P-K-122-1-08, REV4-P-02 |
| 206 | Tidszon | `1` med 805 | 41/42 | M | P-K-122-1-09 |
| 301 | Fritext (huvud) | grå | ingen kontroll | – | P-K-122-1-10 |
| 207 | Avsändare (Ediel-ID) | Giltigt Ediel-id för godkänd aktör | Ogiltig eller okänd avsändare i NAD+FR: BGM 27 med ERC 40/A903 110 | M | P-K-122-1-11; Svk14 |
| 315 | Avsändarens org.nr | grå | ingen kontroll | – | P-K-122-1-12 |
| 208 | Mottagare (Ediel-ID) | Mottagarens eget Ediel-id | Fel mottagare: negativt APERAK (applikationsfel), aldrig negativt CONTRL. Härlett för PRODAT (Svk1): BGM 27, ERC 42/A904 208 `Felaktigt Mottagare (Ediel-ID) <värde>` (P s. 122 och s. 100); 40/107 och 40/110 används inte. Öppen fråga (Svk1, till Svenska kraftnät; lucklistan L-Svk1) gäller bara UTILTS | M | P-K-122-1-13; Svk1, D1 |
| 314 | Sekvensnummer | Börjar på 1, +1 per LIN, ingen lucka, rätt ordning | Hela meddelandet avvisas med BGM 27. Beslut 2026-12-05 (Svk3, härlett): ERC 42/314 `Felaktigt Sekvensnummer <värde>` vid lucka, fel ordning eller annat startvärde än 1, eller ERC 41/314 `Sekvensnummer saknas`, utan A903 (P s. 122, 95–96, 100, 105; VF-14) | M | P-K-122-1-14, REV4-P-08; D10, Svk3 |
| 209 | Anläggnings-id | Typberoende, se typfilerna; kodlisteansvarig stämmer med id | Okänd: ERC 40/A903 105; 41/42 | A | P-K-122-1-15 |
| 258 | Sekvensnummer | grå | ingen kontroll | – | P-K-123-1-03 |
| 210 | Avtal, startdatum | Giltigt datum; Z01/Z03 högst 14 månader framåt | 41/42 | A | P-K-123-1-04, REV4-P-03 |
| 211 | Avtal, slutdatum | Giltigt datum; Z09D inte samtidigt med 210 | Båda i Z09D: ERC 40/A903 109 | A | P-K-123-1-05 |
| 216 | Giltighetsdatum – giltig fr o m | Giltigt datum | 41/42 | A | P-K-123-1-08 |
| 212 | Datum för första mätaravläsning | format | 42 vid fel format | A | P-K-123-1-09 |
| 249 | Födelsedatum | format 102 | 42 vid fel format | A | P-K-123-1-10 |
| 508 | Tidslängd (tidsperiod) | Numeriskt ≥ 1, format 801/802/804/806 | 41/42 | A | P-K-123-1-11, REV4-P-06 |
| 303 | Fritext (per anläggning) | grå | ingen kontroll | – | P-K-123-1-14 |
| 213 | Uppskattad årsenergi | Numeriskt heltal ≥ 0 | 41/42 | A | P-K-123-1-15, REV7-P-01 |
| 214 | Konstant för mätare | Numeriskt > 0 | 41/42 | A | P-K-123-1-16 |
| 215 | Konstant, gammal mätare | grå | ingen kontroll | – | P-K-123-1-17 |
| 217 | Mätmetod | `Z01`–`Z04` (typberoende) | 41/42 | A | P-K-123-1-18 |
| 218 | Antal siffror, mätare | Heltal > 0 | 41/42 | A | P-K-123-1-19 |
| 219 | Antal siffror, gammal mätare | grå | ingen kontroll | – | P-K-123-1-20 |
| 306 | Installationsstatus | `Z11`, `Z12` | 41/42 | A | P-K-124-1-02 |
| 307 | Tariffkod | bilateral kod | 42 | A | P-K-124-1-03 |
| 220 | Prioritet | `P`, `A` | 42 | A | P-K-124-1-04 |
| 222 | Rapporteringsfrekvens | `D`, `W`, `M`, `Q`, `Y` | 41/42 | A | P-K-124-1-05 |
| 223 | Transaktionstyp (undertyp) | Kod tillåten för huvudtypen (Z22: Z01–Z05; Z23: Z01–Z05, Z08; Z24: Z03–Z05, Z15; Z25: Z03–Z05, Z08; Z26: Z04; Z70: Z04, Z09; Z27: Z09; E34/E32/E64: Z06, Z09; E58: Z10; Z96: Z14; S17: Z13, Z14, Z15, Z18; S18: Z13, Z14, Z15; från 2027-04-01 i E2SE7A även S19: Z13, Z14, Z15, Z18) | 41/42 | A | P-K-124-1-06 (P26 Bil. 4 s. 124; P27 Bil. 4 s. 124) |
| 259 | Mätare, tidsintervall (räkneverkskod) | Svenska kraftnäts kodlista | 41/42 | A | P-K-124-1-07 |
| 254 | Avräkningsmetod | `Z31`, `Z32` | 41/42 | A | P-K-124-1-08 |
| 242 | Produktkod | Kod i P:s tabell, förenlig med 217/254 | 41/42. Giltiga men oförenliga 217/242/254: Beslut 2026-12-05 (Svk8, härlett): 42/242 `Felaktigt Produktkod <värde>` och handläggning | A | P-K-124-1-09, REV5-P-01; E27, Svk8 |
| 310 | Kundstatus | `Z41` | 41/42 | A | P-K-124-1-11 |
| 224 | Mätarnummer | Ej blankt; Z10: ≠ 225 | 41/42 | A | P-K-125-1-05, REV4-P-07 |
| 225 | Gammalt mätarnummer | grå | ingen kontroll | – | P-K-125-1-06 |
| 308 | Leverantörens avtalsnr | grå | ingen kontroll | – | P-K-125-1-07 |
| 260 | Nätområdesid | Typberoende, se typfilerna | 41/42 | A | P-K-125-1-08, REV5-P-10 |
| 319 | Referens till anläggning | Anläggnings-id finns hos mottagaren | 41/42 | A | P-K-125-1-11 |
| 261 | Referens till avtal/fullmakt | Ej blankt | 41/42 | A | P-K-125-1-12 |
| 226 | Ärendereferens | Se §12; övriga: ej blankt | 41/42; dubblett 40/104 | A | P-K-125-1-13 |
| UD | Elanvändare (grupp) | Ska finnas i Z01–Z05, Z06E, Z08, Z09E | 41 på fält 227 | A | P-K-125-1-15 |
| 227 | Kund-id | Ej blankt; format och kontrollsiffra enligt §10; knuten till anläggningen i förekommande fall | 41/42. Korrekt men inte knuten till anläggningen: Beslut 2026-12-05 (Svk7, härlett): 42/227 `Felaktigt kund-id <värde>` i samma form som TGT 4.3.5 s. 63; 10 mot 12 siffror ger aldrig avvisning; Z03LK vid inflytt bevakas av nätet i stället för att avvisas | A | P-K-126-1-02; E28, Svk7 |
| 228 | Namn-elanvändare | Ej blankt (namn 1) | 41/42 | A | P-K-126-1-03 |
| 229 | Adress-elanvändare | grå | ingen kontroll | – | P-K-126-1-04 |
| 231 | Postnr-elanvändare | Ej blankt | 41/42 | A | P-K-126-1-06 |
| 232 | Postort-elanvändare | Ej blankt | 41/42 | A | P-K-126-1-07 |
| 316 | Land-elanvändare | grå (men R vid sändning) | ingen kontroll | – | P-K-126-1-08 |
| IT | Anläggning (grupp) | Ska finnas i Z02, Z04, Z05, Z06 | 41 på fält 233 | A | P-K-126-1-10 |
| 233 | Anläggnings-id | Om med: samma värde som 209 | 42 | A | P-K-126-1-11 |
| 234 | Adress-anläggning | Ej blankt (adress 1) | 41/42 | A | P-K-126-1-12 |
| 235–237 | Postnr, Postort, Land-anläggning | grå. Gridex sänder 235 och 236 när uppgiften finns ("om det är möjligt", P Bilaga 3 s. 120); saknade 235/236 ger ingen avvisning (E52) | ingen kontroll | – | P-K-126-1-13…15; E52 |
| 250–253, 317–318 | Fakturamottagare | grå | ingen kontroll | – | P-K-126-1-16…P-K-127-1-02 |
| 262 | Balansansvarig | Giltigt Ediel-id för balansansvarig | 41/42 | A | P-K-127-1-03 |

Nivå M följer P §3.5 s. 100 (Enligt källa (Svk2), Beslut 2026-12-05 (E2)): BGM/1225 = 27 används endast när mottagaren inte kan läsa in en enda anläggning, t.ex. vid fel i meddelandehuvudet som stoppar inläsningen före första LIN eller vid saknad eller felordnad sekvens (314); då sänds minst ett ERC per upptäckt fel. Kan minst en anläggning läsas in används 34 enligt objektregeln. 27 används bara i undantagsfall. Syntax- och routningskontroll görs först. ERC 40 med A903 102 används bara när meddelandehuvudet faktiskt inte kan läsas, inte för varje felaktigt värde i 207, 208 eller 312.

Fält 216, 211 och 210 kontrolleras också mot "giltigt datum enligt Handboken" (processens datumregler) i respektive typfil.

## 16. Öppna frågor och beslut

Status följer [BESLUT.md](BESLUT.md). Öppna frågor står i `../oppna_fragor_v53.csv`.

| ID | Fråga | Regel / tills vidare |
|---|---|---|
| Ei2 | Räknas "tredje dagen" i kalenderdagar, flyttas den vid helg? | Beslut 2026-12-05 (Ei2, härlett): kalenderdagar från dagen efter händelsen; sista dag på lördag, söndag eller helgdag flyttas till nästa vardag (lag 1930:173 2 §) |
| Svk1 (D1) | Fel mottagare trots korrekt NAD+DO | PRODAT härlett: BGM 27, ERC 42/208 från den adresserade identiteten. Öppen fråga (Svk1, till Svenska kraftnät; lucklistan L-Svk1) gäller bara UTILTS (fel NAD+MR). Tills vidare för UTILTS: handläggning utan affärskvittens; oklar bindning läggs i handläggningskö utan affärseffekt |
| Svk2 (E2) | BGM 27 eller 34 vid huvudfel | Enligt källa (Svk2): 27 bara när ingen anläggning kan läsas in, annars 34 |
| Svk3 (D10) | Felkod vid sekvensfel 314 | Beslut 2026-12-05 (Svk3, härlett): BGM 27, ERC 42/314 eller 41/314, utan A903 |
| Svk4 | Saknad eller ogiltig kvittensbegäran 313 | Z01 utan 313 avvisas inte (beslutat, P s. 16). Beslut 2026-12-05 (Svk4, stängd i omgång 4; se BESLUT.md). för Z02–Z18. Tills vidare: saknad 313 avvisas inte; ogiltigt värde 42/313 |
| Svk9 (E25) | Samma CCI/RFF/NAD två gånger i en SG8 | Öppen fråga (Svk9, till Svenska kraftnät; lucklistan L-Svk9). Tills vidare: ERC 42 för fältet |
| Svk11 | Segment i fel grupp | Enligt källa (Svk11): UNSM-brott ger CONTRL, saknat anvisningsfält ger ERC 41 |
| Svk13 | Version utanför fönstret | Beslut 2026-12-05 (Svk13, härlett): BGM 27, ERC 42/312; `E2SE6A` godtas 2027-04-01–2027-04-14 |
| E1 | Ordning SG14/SG16/SG17 | Beslut 2026-12-05 (E1): fast sändordning enligt §7, valfri ordning vid mottagning |
| E9 | Återtag före original | Beslut 2026-12-05 (E9): tidsbegränsad korrelationskö; utan original 42/226 |
| E10, E11, D12 | Rättelse och omsändning | Beslut 2026-12-05 (E10, E11, D12), se §13 |
| E52 | Postnummer och postort för anläggning | Beslut 2026-12-05 (E52): sänds när uppgiften finns; saknade ger ingen avvisning |
