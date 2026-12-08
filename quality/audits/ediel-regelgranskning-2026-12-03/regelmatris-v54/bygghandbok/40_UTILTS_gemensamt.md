Källa: regelmatris v52 (SHA-256 a65892201fd983d3…), flikar Meddelanden och undertyper, Fält per meddelande, Segmentstruktur, EDIFACT-kuvert, UTILTS tillämpningsfall, Svenska processer för UTILTS, Kvittenskoder UTILTS objekt, Fältkontroller UTILTS objekt, Tidsserieprodukter, Tidsserieproduktens kolumner, Räkneverkskoder, Byggregler UTILTS aggregat, Datumprov UTILTS aggregat.

# 40 UTILTS – gemensamma regler

Den här filen gäller alla UTILTS-typer som Gridex OPS hanterar i rollerna elhandelsföretag (DDQ) och energitjänsteföretag (DGI). Typfilerna 41–47 och kvittensfilen 50 bygger på den och upprepar inte det som står här.

Förkortningar: U = Ediel-anvisning UTILTS–APERAK 25-A-5 (gäller från 2026-10-01). T = Generella tekniska regler 24.A rev 7. EIFS = EIFS 2025:1. HB = Elmarknadshandboken 26B. TS = Tidsserieprodukter_20260928 (flikarna Tidsserieprodukter och Tidsserieproduktens kolumner i v52). BPI = Application Reference i UNB/0026 (fält 311).

## 1. Vilka typer berör DDQ och DGI

| Typ | Innehåll | Avsändare → mottagare | DDQ | DGI | Fil | v52-rad |
|---|---|---|---|---|---|---|
| E66 | Validerade mätvärden per objekt | MDR (nätföretag) → DDQ, DGI m.fl. | Tar emot | Tar emot | 41 | Meddelanden och undertyper rad 49 |
| S02 | Förbrukningsprognos per objekt | MDR → ny DDQ | Tar emot | – | 42 | rad 45 |
| S03 | Preliminära andelstal | DEA (nätföretag) → DDQ, DDK, DDX | Tar emot | – | 43 | rad 46 |
| E31 | Aggregerade mätvärden, slutliga andelstal | DEA → DDQ, DDK, DDX, DEA | Tar emot (SCH) | – | 44 | rad 51 |
| S05 | Aggregerade avräkningsvärden | DDK → DDQ | Tar emot | – | 45 | rad 53 |
| S07 | Tidsserier per objekt (bilateral) | DDQ → DDQ, DEC, DDK | Sänder | – | 45 | rad 50 |
| E73 | Begäran om saknad E66 eller S02 (bilateral) | Behörig mottagare → MDR | Sänder | Sänder | 46 | rad 55 |
| E74 | Begäran om saknad E31 eller S03 (bilateral) | Behörig mottagare → DEA | Sänder | – | 46 | rad 56 |
| ERR | Funktionell avvisning | Mottagare av original → originalets avsändare | Sänder och tar emot | Sänder och tar emot | 47 | rad 58 |
| APERAK | Anvisningskvittens | Mottagare → originalets avsändare | Sänder och tar emot | Sänder och tar emot | 50 | rad 63 |

Typer som inte berör DDQ/DGI och inte byggs: E30 och E72 (DDE↔MDR), S01 (eSett/Svenska kraftnät → DDK/DEA), S04 (eSett → DDK), S06 (ej i bruk, U §3.3 fotnot 13–14 s.27–28, v52 U4-S06-AV). Ett mottaget meddelande av dessa typer till DDQ/DGI behandlas i kvittenskedjan (CONTRL, APERAK) men får ingen affärseffekt.

E31 TIM (dygnsavräkning) sänds inte till svenska DDQ/DDK sedan 2017-08-01 (U §3.1.3 fotnot 8 s.20; v52 V34-REGEL-09). DDQ tar bara emot E31 SCH med slutliga andelstal.

## 2. Roller, BPI och versioner

**Ansvarig och underordnad roll.** Den ansvariga rollen ges av meddelandetypen (U §3.5 s.32). I fält 509 (tredje NAD i huvudet) anges den *andra* partens roll. I rapporter är det mottagarens roll, i Request (E73/E74) avsändarens roll, i ERR originalets 509 (U §§3.7.1–3.7.4 s.51, 54, 62, 66). Exempel: E66 till elhandlare har `NAD+DDQ'`; E73 från elhandlare har också `NAD+DDQ'`.

**DEC eller DGI.** DEC används bara när mottagaren själv är elanvändare eller producent för egen anläggning. Ett ombud eller en berättigad part får mätvärden i rollen DGI (U §3.1.1 fotnot 4 s.16; v52 U4-E66-DEC). Vid energidelning får mottagaren mätvärden i rollen energitjänsteföretag (U §3.1.1 s.15).

**BPI (fält 311, UNB/0026).** Formatet är `23-<roll>-<typ>-<klass>` där 23 är el, roll är den underordnade rollen, typ är BGM/1001 och klass är `S` (månadsvärden/schablon) eller `T` (tim- eller kvartsvärden). Dygnsvärden använder `T` om inget annat avtalats (U §3.6.18 s.48). I S01 och S05 kan klassen ersättas av en processtyp ur TS kolumn C (U §3.5.2 s.33). En Request bär BPI för den *begärda* typen (U §3.7.3 s.62; v52 ENV-UNB-0026). Ett ERR och ett APERAK återger originalets BPI (U §3.7.4 s.66, §5.3 s.108).

**311 mot 509.** Rollen i Application Reference (311) ska stämma med rollkoden i NAD/3035 (509) enligt T §5.2.3 s. 27; vid Request avser båda den begärda rapportens roll. Felaktig 311 ensam ger 42/311, ogiltig 509 ensam 42/509, och saknad 509 ger negativt APERAK 313 med ERC 41 och A904 509 utan RFF+ACW (aggregatexempel 4 s. 37). A509 i APERAK hämtas från originalets NAD (U §5.3 s. 108–109). Två var för sig giltiga men oförenliga koder: Öppen fråga (Svk24, till Svenska kraftnät: vilket fält A904 anger; lucklistan L-Svk24). Tills vidare: ingen affärseffekt och negativt APERAK 313 med ERC 42 och A904 509 (härledd, ej uttrycklig).

Tillåtna BPI som berör Gridex (U §3.7.1 s.50, §3.7.2 s.53):

| Typ | BPI som DDQ/DGI kan möta |
|---|---|
| E66 | 23-DDQ-E66-S, 23-DDQ-E66-T, 23-DGI-E66-S, 23-DGI-E66-T |
| S02 | 23-DDQ-S02-S |
| S03 | 23-DDQ-S03-S |
| E31 | 23-DDQ-E31-S (23-DDQ-E31-T är tryckt men spärrad för svensk dygnsavräkning, se avsnitt 1) |
| S05 | 23-DDQ-S05-S eller 23-DDQ-S05-<processtyp> |
| S07 | 23-DDQ-S07-S/-T, 23-DEC-S07-S/-T, 23-DDK-S07-S/-T (Gridex sänder) |

En giltig BPI bevisar inte att mottagaren har rätt till uppgifterna (v52 V33-AC-23-DDQ-E66-S m.fl.).

**Versioner.** UTILTS: `UNH+<ref>+UTILTS:D:02B:UN:E5SE5A'`. APERAK på UTILTS: `UNH+<ref>+APERAK:D:04A:UN:E5SE5A'` (U §3.9 s.71, §5.5 s.112; v52 ENV-UNH-UTILTS, ENV-UNH-UTILTS-APERAK). UTILTS 25-A-5 gäller från 2026-10-01. Aktuell och närmast föregående anvisning tas emot under två veckor efter ny anvisnings start (T; v52 UTILTS-VERSION-INBOUND). UTILTS påverkas inte av PRODAT 26.A/27.A; E5SE5A gäller oförändrat efter 2027-04-01. Revisionerna 25-A-3 till 25-A-5 har samma UNH-kod (OPPNA_FRAGOR Q1).

## 3. Kvittensflöde (gäller alla typer)

| Steg | Vem | Tid | Nivå | Källa | v52 |
|---|---|---|---|---|---|
| CONTRL | Mottagarens EDI-system | Normalt inom 3 minuter efter att filen nått konverteraren, senast 30 minuter efter avsändarens sändning | Hela utbytet UNB–UNZ, syntax | T §2.1 s.11–12 | UTILTS-REQUEST-ACK |
| Negativt APERAK, huvudfel | Mottagarens applikation | Inom 30 minuter från att originalet är mottagaren tillhanda | Hela meddelandet, inga fler kontroller | U §4 s.101–102, §5.2 s.106 | V33-AC-CODE-313 |
| Negativt APERAK, transaktionsfel | Mottagarens applikation | Inom 30 minuter | Per felaktig transaktion (anvisningskontroll) | U §4, Bilaga 1 s.121 | UTILTS-V33-B1-41/42 |
| UTILTS-ERR | Mottagarens applikation | Inom 30 minuter | Per felaktig transaktion (funktionskontroll) | U §3.4 s.29, Bilaga 2 s.130 | V33-AC-CODE-41-sts |
| Positivt APERAK | Mottagarens applikation | Inom 30 minuter | Per godkänd transaktion | U §5.2 s.106–107 | V33-AC-CODE-312 |
| Affärssvar på Request | Ansvarig roll | Ingen generell numerisk frist i källorna | Eget datameddelande | U §3.3 s.27 | UTILTS-REQUEST-RESPONSE |

Regler:
- Varje transaktion kvitteras exakt en gång: positivt APERAK, negativt APERAK eller ERR. Enda undantaget är huvudfel; då kvitteras hela meddelandet med ett negativt APERAK utan transaktionsreferenser (U §4 s.101).
- Rekommendationen är högst tre kvittensmeddelanden per original: ett positivt APERAK, ett negativt APERAK och ett ERR (U §4 s.101). Gridex sänder så.
- Ett APERAK får inte blanda godkända och avvisade transaktioner (U §5.2 s.107).
- Negativa kvittenser sänds även när originalet saknar kvittensbegäran. Positivt APERAK bör sändas även då (U §4 s.102–103; v52 U-F-054-1-04).
- CONTRL sänds även på APERAK och ERR. ERR besvaras med CONTRL och APERAK. APERAK besvaras inte med APERAK. ERR besvaras aldrig med ERR (U §4 s.103, §3.4 s.29, §5.2 s.107).
- Avsändaren kontrollerar att varje sänd transaktion kvitterats. Saknas CONTRL efter 30 minuter, eller saknas APERAK/ERR för någon transaktion efter 30 minuter, larmar Gridex (U §4 punkt 2 och 8 s.102–103).
- Ett positivt APERAK betyder att transaktionen tagits emot och lagrats. Det är inte ett levererat datasvar på en Request (U §5.2 s.107; v52 UTILTS-REQUEST-ACK).
- Transaktioner som kommer i fel ordning avvisas inte. Om inget annat fel finns sänds positivt APERAK och mottagaren avgör med fält 512/532 vilka värden som gäller (U §5.2 s.107).

Kontrollordning hos mottagaren (U §5.2 s.106–107): 1) syntax → CONTRL; 2) anvisningskontroll av huvudet → vid fel negativt APERAK för hela meddelandet; 3) anvisningskontroll per transaktion (Bilaga 1) → negativt APERAK; 4) funktionskontroll per återstående transaktion (Bilaga 2) → ERR; 5) återstående transaktioner → positivt APERAK. Detaljerna står i fil 50 (APERAK) och 47 (ERR).

## 4. Kuvert och teckenregler

En fil innehåller exakt ett utbyte UNA…UNZ. Filen sänds utan radbrytningar och utan inledande styrtecken (T bilaga A.1.1 s.40). I handboken står varje segment på egen rad bara för läsbarhet.

| Del | Värde i UTILTS och dess APERAK | Regel | v52 |
|---|---|---|---|
| UNA | `UNA:+.? '` | Komponent `:`, element `+`, decimal `.`, släpptecken `?`, reserverad blank, segmentslut `'` | ENV-UNA-1…6 |
| UNB/S001 | `UNOC:3` | ISO 8859-1. UNOB är inte tillåtet för UTILTS | ENV-UNB-S001-0001/0002 |
| UNB/S002 | `<avsändar-id>:ZZ` | ZZ för femsiffrigt Ediel-id, 14 för GLN, ZZZ för EIC. Ombudets id om ombud sänder | ENV-UNB-S002-0004/0007 |
| UNB/S002/0008 | utelämnas | Ingen subadress i UTILTS och dess APERAK | ENV-UNB-S002-0008 |
| UNB/S003 | `<mottagar-id>:ZZ` | Samma regler | ENV-UNB-S003-0010/0007/0014 |
| UNB/S004 | `YYMMDD:HHMM` | Lokal tid när kuvertet skapades | ENV-UNB-S004-0017/0019 |
| UNB/0020 | an..14 | Avsändarens unika kontrollreferens, nytt värde även vid omsändning | ENV-UNB-0020 |
| UNB/S005, 0029, 0032 | utelämnas, positionen behålls | | ENV-UNB-S005-0022 m.fl. |
| UNB/0026 | BPI | Se avsnitt 2 | ENV-UNB-0026 |
| UNB/0031 | `1` | Begär CONTRL. Utelämnas bara i CONTRL | ENV-UNB-0031 |
| UNB/0035 | `1` bara i test, annars utelämnas | | ENV-UNB-0035 |
| UNZ | `UNZ+1+<UNB/0020>'` | Alltid 1 meddelande | ENV-UNZ-0036/0020 |
| UNH/0062 | an..14 | Unikt i utbytet. UNT/0062 = samma | ENV-UNH-0062, ENV-UNT-0062 |
| UNH pos 3–4 | utelämnas | 0068 och S010 skickas inte | ENV-UNH-0068 |
| UNT/0074 | n..6 | Antal segment UNH t.o.m. UNT. Inga inledande nollor | ENV-UNT-0074, ENV-LEX-NUMBER |

Exempel på kuvert: `UNB+UNOC:3+22222:ZZ+11111:ZZ+261205:0715+UT2612050001++23-DDQ-E66-T++1'`.

Teckenregler (T kap. 6 s.34–36 och §7.5; v52 ENV-LEX-ID, ENV-LEX-NUMBER, ENV-LEX-TEXT):
- Tecknen `'`, `+`, `:` och `?` i ett värde föregås av `?`. Vanligast är tidzonen: `DTM+735:?+0100:406'`. Släpptecknet räknas inte i fältets längd.
- Decimaltecken är punkt: `QTY+136:12.345'`. Inga tusentalsavgränsare. Negativt tal skrivs med ledande minus: `QTY+135:-1250'`.
- Numeriska fält har inga meningslösa inledande nollor (UNT `003` är fel). Alfanumeriska identiteter behåller inledande nollor.
- Koder och identiteter skrivs med versaler utan blanktecken. Å, Ä, Ö används inte i identitetsfält. Styrtecken och avslutande blanktecken är förbjudna.
- Ett obligatoriskt dataelement som saknas enligt EDIFACT (M) ger negativt CONTRL. Ett som saknas enligt Ediel (R) ger negativt APERAK (U §3.9 s.70).
- Ett X-markerat eller extra element som är giltigt i UN/EDIFACT ger varken negativt CONTRL eller negativt APERAK. D utan uppfyllt villkor behandlas som O (T §7.5; v52 ENV-LEX-EXTRA).

Datum- och tidsformat i UTILTS (U §3.6.2 s.35, §3.9 s.73, 82, 96):

| Kod (2379) | Form | Används för |
|---|---|---|
| 203 | CCYYMMDDHHMM, 12 siffror | 205 meddelandedatum, 512 registreringstidpunkt, 532 senaste uppdateringstidpunkt, 530a tidpunkt för mätarställning, 530b tidpunkt för effektvärde |
| 719 | CCYYMMDDHHMMCCYYMMDDHHMM, 24 siffror | 245 leveransperiod, start ingår, slut ingår inte |
| 406 | ZHHMM | 206 tidzon, alltid `?+0100` |
| 801 / 802 / 804 / 806 | antal år / månader / dagar / minuter | 508 upplösning |

Format 102, 805 och andra koder används inte i UTILTS. Bilaga 1 godtar i 508 bara `1` med 801, 802, 804 och `15` eller `60` med 806 (U Bilaga 1 s.125; v52 UTILTS-V33-B1-508).

## 5. Segmentdiagram

Svensk tillämpning enligt U §3.8 s.69 och §3.9 s.70–100 (v52 Segmentstruktur rad 105–175). Status: M = EDIFACT-obligatoriskt, R = Ediel-obligatoriskt, D = villkorat. Max = svensk maxförekomst.

| Ordn. | Segment/grupp | Grupp | Status | Max | Fält | v52 Krav-ID |
|---|---|---|---|---|---|---|
| 0 | UNA | – | M | 1 | – | ENV-UNA-1…6 |
| 0 | UNB | – | M | 1 | 311 | ENV-UNB-* (fält 311 = ENV-UNB-0026) |
| 1 | UNH | – | M | 1 | 312 | U-S-071-06 |
| 2 | BGM | – | M | 1 | 202, 203, 204, 313 | U-S-072-06 |
| 3 | DTM | – | M | 2 | 205, 206 | U-S-073-06 |
| 4 | MKS | – | R | 1 | 501, 502 | U-S-074-06 |
| 5 | NAD | SG2 | R | 3 | 207 (MS), 208 (MR), 509 (rollkod) | U-S-075-06/08 |
| 6 | IDE | SG5 | R | 999 | 505 | U-S-077-06/10 |
| 7 | LOC | SG5 | D | 3 | 209, 533, 260a/b/c | U-S-078-10 |
| 8 | NAD | SG5 | D | 2 | 262, 510, 524, 525, 526 | U-S-079-10 |
| 9 | LIN | SG5 | D | 1 | 506 | U-S-080-10 |
| 10 | PIA | SG5 | D | 1 | 511a–e | U-S-081-10 |
| 11 | DTM | SG5 | D | 3 | 245, 508, 512 eller 532 | U-S-082-10 |
| 12 | STS | SG5 | D | 2 | 223 (STS+7), 528/531 (STS+E01, bara ERR) | U-S-083-10 |
| 13 | MEA | SG5 | D | 1 | 264 | U-S-085-10 |
| 14 | RFF | SG5/SG6 | D | 2 | 226, 503, 504, 529 | U-S-086-11/13 |
| 15 | CCI | SG5/SG7 | D | 3 (grupper) | 254 (E02), 513 (E12), 507a (Z01) | U-S-088-10/12 |
| 16 | CAV | SG5/SG7 | R | 1 per CCI | värdet | U-S-089-12 |
| 17 | SEQ | SG5/SG8 | D | 99999 | 514 | U-S-090-10/13 |
| 18 | RFF | SG8 | D | 2 | 224 (MG/SE), 527 (AES) | U-S-091-13 |
| 19 | MOA | SG8 | D | 9 | 522, 269a (bara S01/S05) | U-S-092-13 |
| 20 | PRI | SG8/SG10 | D | 9 (grupper) | 523 (bara S01/S05) | U-S-093-13/15 |
| 21 | CUX | SG10 | R | 1 | 269b | U-S-094-15 |
| 22 | QTY | SG8/SG11 | D | 99 (grupper) | 515, 516, 517, 521 | U-S-095-13/15 |
| 23 | DTM | SG11 | D | 1 | 530a, 530b | U-S-096-16 |
| 24 | STS | SG11 | D | 1 | 520 | U-S-097-15 |
| 25 | CCI | SG11/SG12 | D | 1 (grupp) | 259 (E07), 309 (E22), 507b (Z01) | U-S-098-15/17 |
| 26 | CAV | SG12 | R | 1 | värdet | U-S-099-17 |
| 27 | UNT | – | M | 1 | – | U-S-100-07 |
| – | UNZ | – | M | 1 | – | ENV-UNZ-0036, ENV-UNZ-0020 |

SG5 upprepas högst 999 gånger per meddelande (U §3.6.20 s.48; §3.9 s.77). SG8 har högst 99 999 förekomster per SG5 enligt den svenska profilen i U §3.9 s.90; figur 24 i U §3.8 s.69 visar EDIFACT-standardens repetitioner och inte den svenska profilen. Strömmande stöd byggs för gränserna, och gränsen för SG8 och paketeringen av SG5 kontrolleras var för sig. Gridex sänder i praktiken 96 eller färre SG8 per transaktion (Enligt källa (Svk26), Beslut 2026-12-05 (E42); testas med 999/1 000 och 99 999/100 000, se 96 GF-02). CNT, PRC, AGR, FTX, ALI och IMD används inte i svensk UTILTS.

Ordning inom SG5 vid sändning: IDE, LOC (172/175 före 239, eller 232 före 233), NAD, LIN, PIA, DTM (324, 597 eller 368, 354), STS (7 före E01), MEA, SG6 RFF, SG7 CCI/CAV, SG8. Ordning inom SG8: SEQ, RFF, MOA, SG10, SG11 (QTY, DTM, STS, SG12). Ordningen följer meddelandediagrammet; exempelsamlingen har DTM i ordningen 324, 597, 354 (U exempelsamling objekt ex. 1b s.10).

## 6. Element för element

Fältnummer i kolumnen Fält är U §3.7. Format an = alfanumeriskt, n = numeriskt.

### UNH (U §3.9 s.71)
| Element | Format | Värde | Fält | Regel |
|---|---|---|---|---|
| 0062 | an..14 | eget meddelandenummer | – | Tekniskt nummer, samma i UNT/0062 |
| S009/0065 | an..6 | `UTILTS` | – | |
| S009/0052 | an..3 | `D` | – | |
| S009/0054 | an..3 | `02B` | – | |
| S009/0051 | an..2 | `UN` | – | |
| S009/0057 | an..6 | `E5SE5A` | 312 | Fel version ger APERAK 42/312 med förväntad version i svaret |

### BGM (U §3.9 s.72)
| Element | Format | Värde | Fält | Regel |
|---|---|---|---|---|
| C002/1001 | an..3 | E66, S02, S03, E31, S05, S07, E73, E74, ERR … | 202 | En typ per meddelande |
| C002/1131 | an..17 | `SVK` för S01–S07, annars tomt | 202 | `BGM+S02:SVK:260+…`, `BGM+E66::260+…` |
| C002/3055 | an..3 | `260` | 202 | |
| C106/1004 | an..35 | eget dokument-id | 203 | Unikt över tid för avsändarens alla UTILTS-applikationer. Nytt kuvert med återanvänt dokument-id från samma avsändare ger negativt APERAK 313/42/203 för hela meddelandet utan transaktionskontroller (D12) |
| 1225 | an..3 | `9` | 204 | Sänd alltid 9. Kod 5 tas emot utan avvisning (U §3.9 s.72; Svk4) |
| 4343 | an..3 | `AB` | 313 | Sänd alltid AB. NA tas emot utan avvisning; saknat fält avvisas inte och kvittens sänds. Beslut 2026-12-05 (Svk4, UTILTS): U §3.9 s.72 och T §2.2 s. 18; brevfrågan Svk4 gäller bara PRODAT |

### DTM i huvudet (U §3.9 s.73)
`DTM+137:<CCYYMMDDHHMM>:203'` (fält 205, skapandetid, aldrig i framtiden) och `DTM+735:?+0100:406'` (fält 206).

### MKS (U §3.9 s.74)
`MKS+23+<skede>::260'`. 7293 = 23 (el), fält 501. C332/3496 = skede, fält 502: E02 mätvärdesrapportering, E03 avräkning, E04 planering. C332/1131 tomt, 3055 = 260. Skede per typ: E66 E02 eller E03 enligt produktens användning (normalt E02 till DDQ/DGI); E31 E02 eller E03; S02, S03, S04 E04; S05, S07 E03; E73/E74 det begärda meddelandets skede; ERR originalets skede. Skedet anger när serien används, inte när den skapades. Olika skeden får inte blandas i ett meddelande (U §3.6.19 s.48).

### NAD i huvudet, SG2 (U §3.9 s.75–76)
Tre förekomster, i ordningen MS, MR, roll:
- `NAD+MS+<Ediel-id>:SVK:260'` – fält 207, juridisk avsändare.
- `NAD+MR+<Ediel-id>:SVK:260'` – fält 208, juridisk mottagare. Bara en MR per utbyte.
- `NAD+<rollkod>'` – fält 509. Koder: DDK, DDQ, DDX, DEA, DEC, DER, DGG, DGI, EZ, MDR, PQ. Ingen C082.
C082/3055: 260 med 1131 = SVK för Ediel-id; 9 (GLN) eller 305 (EIC) bara efter bilateral överenskommelse. Ombud anges aldrig i NAD, bara i UNB.

### IDE (U §3.9 s.77)
`IDE+24+<transaktionsnr>'`. 7495 = 24. C206/7402 an..35, fält 505, ej blankt, unikt över tid för avsändaren oavsett applikation. En ny sändning av en UTILTS-transaktion får alltid nytt 505. Nytt kuvert och nytt dokument-id med återanvänt 505 ger APERAK 313/42/505 för den transaktionen (U Bilaga 1 s.123; v52 UTILTS-V33-B1-505, REV7-WIRE-03; D12).

### LOC (U §3.9 s.78)
| Kvalificerare 3227 | Fält | C517/3225 | 1131 | 3055 |
|---|---|---|---|---|
| 172 | 209 anläggningsid | GSRN 18 siffror utan AI 8018, eller nätägarens id | tom | 9 (GSRN) eller 89 (nätägarens id) |
| 175 | 533 reglerobjektsid | GSRN eller nätägarens/Svenska kraftnäts id | tom | 9 eller 89 |
| 239 | 260a nätområde | treställig kod | SVK | 260 |
| 232 | 260b utmatning (source) | treställig kod | SVK | 260 |
| 233 | 260c inmatning (sink) | treställig kod | SVK | 260 |
Exempel: `LOC+172+735999000000000013::9'`, `LOC+239+TST:SVK:260'`. Samma 3055 som i PRODAT Z04. 232 och 233 sänds alltid tillsammans och då utelämnas 239. GSRN-kontrollsiffran räknas enligt GS1 (U Bilaga 1 s.129).

### NAD i transaktionen (U §3.9 s.79)
`NAD+DDK+<id>:SVK:260'` (262), `NAD+DDQ+<id>:SVK:260'` (510), `NAD+BY+…` (524), `NAD+SE+…` (525), `NAD+EZ+…` (526). Bara i aggregerade serier och bara när produktens OT kräver dimensionen. Aldrig i E66, S02, S07, E73.

### LIN (U §3.9 s.80)
`LIN+++<GS1-produkt>:::9'`, fält 506. Giltiga koder: 8716867000016 aktiv effekt, …023 reaktiv effekt, …030 aktiv energi, …047 reaktiv energi, …054, …061, …078, …085, …139, …146, 5410000100016 naturgas, 7331507000013 tid, 7331507000020 belopp, 7331507000051 frekvens (7331507000105 värmevärde står i §3.9 men inte i Bilaga 1). Används inte i E30, E72, E74, S06 och ERR. Kvantitetens produkt anges när en serie har kvantitet och pris/belopp; beloppsprodukten bara när enbart belopp skickas (U §3.5.1 s.33; v52 REV7-WIRE-04).

### PIA (U §3.9 s.81)
`PIA+1+<PC>:PC:SVK:260+<PT>:PT:SVK:260+<OT>:OT:SVK:260+<LOD>:LOD:SVK:260+<BAP>:BAP:SVK:260'`, fält 511a–e. Värdena ur TS kolumn D–H. Bara i aggregerade serier (E31, S01, S03, S04, S05) och i E74, S06 samt ERR på sådana. Aldrig i E66, S02, S07, E73.

### DTM i transaktionen (U §3.9 s.82)
| Kvalificerare | Fält | Format | Exempel |
|---|---|---|---|
| 324 | 245 leveransperiod | 719 | `DTM+324:202611010000202612010000:719'` |
| 597 | 512 registreringstidpunkt (E30, E66, S07) | 203 | `DTM+597:202612010000:203'` |
| 368 | 532 senaste uppdateringstidpunkt (övriga rapporter) | 203 | `DTM+368:202611240800:203'` |
| 354 | 508 upplösning | 802, 806 m.fl. | `DTM+354:1:802'`, `DTM+354:15:806'` |
512/532 sänds inte i Request och ERR. 508 sänds inte i Request och ERR.

### STS i transaktionen (U §3.9 s.83–84)
`STS+7++<orsak>::260'` (fält 223). För Z01: `STS+7++Z01:SVK:260'`. I ERR dessutom `STS+E01::260+41+<avvisningsorsak>::260'` (fält 528 = 41, fält 531). Orsakskoder i Bilaga 1: E03, E20, E23, E24, E25, E43, E44, E64, E67, E77, E88, Z01.

### MEA (U §3.9 s.85)
`MEA+AAZ++<enhet>'`, fält 264. Enheter i Bilaga 1: KWH, KVR, KVA, KWT, MAW, 3B, GWH, K3, MWH, E08, MQH, MTQ, E46, D90, P1, HTZ. Används inte i E30, Request, ERR och inte i S01/S05 när bara belopp skickas.

### RFF i SG6 (U §3.9 s.86–87)
`RFF+TN:<ärendereferens eller P>'` (226, PRODAT-referens i E66/S02), `RFF+<begärd typ>'` (503 i Request), `RFF+<originaltyp>:<original-BGM/1004>'` (503/504 i ERR), `RFF+TN:<original-IDE>'` (529 i ERR).

### CCI/CAV i SG7 (U §3.9 s.88–89)
| CCI | CAV | Fält | Koder |
|---|---|---|---|
| `CCI+++E02::260'` | `CAV+E01::260'` eller `CAV+E02::260'` | 254 avräkningsmetod | E01 profiled (månad), E02 non-profiled (dygn) |
| `CCI+++E12::260'` | `CAV+E17::260'` … | 513 typ av anläggning | E17 uttag, E18 inmatning, E19 kombinerad (bara efter överenskommelse), E20 gränspunkt |
| `CCI+++Z01:SVK:260'` | `CAV+:::<antal>'` | 507a antal mätpunkter | heltal ≥ 0 i 7110, ingen 7111 eller 3055 |

### SEQ (U §3.9 s.90)
`SEQ++<n>'`, fält 514. Börjar på 1 och ökar med 1 per SG8 i transaktionen. 1229 tomt. Inte i Request och ERR.

### RFF i SG8 (U §3.9 s.91)
`RFF+AES:<registerid>'` (527) och `RFF+MG:<mätarnr>'` eller `RFF+SE:<GIAI>'` (224). Mätarnummer en gång per register, i första observationen med mätarställning.

### MOA, PRI, CUX (U §3.9 s.92–94)
Bara S01/S05: `MOA+9:<belopp>:<valuta>'` (522/269a), `PRI+CAL:<pris>'` följt av `CUX+2:<valuta>'` (523/269b).

### QTY (U §3.9 s.95)
`QTY+<kvalificerare>:<värde>'`. 135 planerad kvantitet (515), 136 uppnådd kvantitet (516), 220 mätarställning (517), 42 maxeffekt (521). 194 och 195 står kvar i listan men används inte (v52 REV7-WIRE-01). Värdet är numeriskt eller `NULL`.

### DTM i SG11 (U §3.9 s.96)
`DTM+597:<CCYYMMDDHHMM>:203'` – 530a (tidpunkt för mätarställning) eller 530b (tidpunkt för effektvärde). 530a anges med varje mätarställning (517) i E30, E66 och S07, och vid mottagning förväntas och valideras 530a när mätarställning finns; noteringen i U §3.9 som bara nämner E66 är snävare än fälttabellen. 530b gäller bara E66 med maxeffekt och bara efter bilateral överenskommelse (Enligt källa (Svk28); U §3.7.2 fälttabell s.59; v52 U-F-059-2-06).

### STS i SG11 (U §3.9 s.97)
`STS+8+<kod>'`, fält 520. Koder 21, 46, 56, 113, 125. Bara när värdet inte är prima. Inte för mätarställningar i E66 och S07.

### CCI/CAV i SG12 (U §3.9 s.98–99)
| CCI | CAV | Fält |
|---|---|---|
| `CCI+++E22::260'` | `CAV+E26::260'`, `CAV+E27::260'`, `CAV+E28::260'` | 309 mätaravläsare |
| `CCI+++E07::260'` | `CAV+E12::260'` | 259 tidsintervall (maxeffekt) |
| `CCI+++Z01:SVK:260'` | `CAV+:::<antal>'` | 507b avvikande antal mätpunkter |

### UNT (U §3.9 s.100)
`UNT+<antal segment UNH–UNT>+<UNH/0062>'`.

## 7. Tid och period

- All tid i meddelandet är svensk normaltid, UTC+1, året om. Tidzonen anges alltid som `DTM+735:?+0100:406'` (U §3.6.1 s.35; v52 U-F-054-1-06).
- Ett Ediel-dygn går 00:00–24:00 i UTC+1. Under sommartid är det 01:00–01:00 lokal tid. Ett dygn har därför alltid 96 kvartar och 24 timmar, även på omställningsdagarna (v52 Klockor för UTILTS objekt, V34-REGEL-14).
- En period omfattar starttiden och inte sluttiden. Start och slut får aldrig vara lika (U §3.6.2 s.35).
- Fält 245 omfattar tidigaste till senaste förekommande tid i transaktionens observationer (U §3.9 s.82). Ingen mätarställning får ligga utanför leveransperioden (U §3.6.15 s.46).
- Exempel: ett dygn `DTM+324:202612040000202612050000:719'`, en månad `DTM+324:202611010000202612010000:719'`.
- UNB/S004 är lokal tid och ingår inte i applikationens tidsbas (v52 ENV-UNB-S004-0017, ENV-UNB-S004-0019).
- Frister i föreskrifter är klocktider i svensk lokal tid. v52 V34-DATUM-4 visar att 09.00 dagen efter mätdygnet 2026-03-28 är 2026-03-29T09:00+02:00 = 08:00+01:00. Gridex räknar frister i lokal tid och lagrar tidpunkter i UTC.
- Framtida datum: 205, 512, 532, 530a och 530b får aldrig vara framtida. Leveransperiod får vara framtida bara i S02, S03 och S04 (U Bilaga 1 s.124–126).

## 8. Upplösning och antal observationer

Regler (U §3.6.18 s.47–48; Bilaga 2 s.131; v52 U-F-056-1-11):
- Upplösning (508) sänds när energivolym sänds. Den sänds inte när bara mätarställningar sänds (gäller E30).
- Leveransperiod (245) sänds när transaktionen har mer än en observation. I E66 med energivolym sänds 245 och 508 alltid, även för en enda månadsobservation.
- En upplösning per transaktion. Kvarts- och månadsupplösning får inte blandas i samma meddelande (U §3.6.19 s.48).
- Avräkningsmetod månad och period en månad: upplösning får vara månad, dygn, timme eller kortare (t.ex. månadsavräknad kvartsserie som sänds månadsvis, BPI -T).
- Annan avräkningsmetod: upplösning timme eller kortare → högst ett dygn per transaktion. Upplösningen styrs av avräkningsmetoden: dygnsavräknad ger en transaktion per dygn; med mätarställningar omfattar transaktionen tiden mellan dem; Bilaga 2:s "högst en kalendermånad" gäller som ytterram. Gridex sänder ett dygn per transaktion vid dygnsupplösning när inget undantag gäller. Mottagen dygnsavräknad transaktion utan mätarställningar med längre period än ett dygn: Beslut 2026-12-05 (Svk25, stängd i omgång 4; se BESLUT.md). Ersatt driftval: isoleras för klarläggande (Svk25).
- Upplösning månad → högst en kalendermånad. Kortare än en månad bara vid flytt, leverantörsbyte, mätarbyte, avläsning efter Z06F eller annan avläsning mitt i månaden.
- Upplösning år → valfritt antal dagar. Bara efter överenskommelse.
- 60:806 (timme) efter 2023-11-01 bara efter överenskommelse. 801 och 804 bara efter överenskommelse (U Bilaga 1 s.125); 804 utan registrerad överenskommelse sänds inte (Svk25).

Antal observationer (U §3.6.18 s.48; Bilaga 2 E87 s.131):

| Fall | Antal energiobservationer |
|---|---|
| Kvart, ett helt dygn, utan mätarställningar | 96 |
| Timme, ett helt dygn | 24 |
| Kvart/timme med mätarställningar | så många intervall som ryms mellan första och sista ställningen |
| Månad, hel månad | 1 |
| Mätare uppsatt eller nedtagen mitt i dygnet | intervallen i den kortare perioden |
| Prognos S02 | 12 (tolv framtida kalendermånader) |
| Andelstal S03/E31 SCH | 1 per kalendermånad |

Perioden valideras först: ogiltig period (t.ex. registrerings- eller uppdateringstidpunkt före periodens slut) ger ERR E50. Vid giltig period men fel antal observationer sänder Gridex E87; testsystemet godtar både E87 och E50 för fel antal, så båda godtas i mottagna ERR (Enligt källa (Svk29); TGT 6.0.6 U2.2.4 s.96). Ett normaltidsdygn har 96 kvartar även vid övergång till sommar- och vintertid och ger inte E87 (D3). SEQ-numret räknas skilt från tiden; en avvikande men läsbar sekvens har ingen egen felkod (v52 REV7-WIRE-02).

## 9. Decimaler

Regler för 515, 516 och 517 (U §3.6.4 s.36; v52 REV7-WIRE-05):
- Energi för kvartsmätta anläggningar: kWh med 0–3 decimaler.
- Energi med upplösning år eller månad (månadsavräknade värden, andelstal, prognos): hela kWh utan decimaler.
- Aggregerad energi per timme eller kvart: kWh med 0–3 decimaler.
- Mätarställning för månadsmätt anläggning: som mätaren visar, utan decimaler, i hela kWh om konstanten är 1.
- Mätarställning för kvartsmätt anläggning: mätarens upplösning.
- Procent: tre decimaler. Pris: upp till sex decimaler (kr/kWh). Belopp: upp till två decimaler.
- Bilaterala avtal, branschavtal, föreskrift eller HB kan ge annat.

Fel antal decimaler ger ERR E51 i funktionskontrollen (U Bilaga 2 s.132).

Division av timvärden till kvartsvärden (U §3.6.5 s.36–37): dela med fyra, behåll timvärdets kvalitetskod, högst tre decimaler och summan av fyra kvartar ska vara timvärdet. Rekommendation: avkorta och lägg resten på nästa kvart.

## 10. Tecken

U §3.6.3 s.35–36:
- **Enskilda mätvärden (E66, S02, S07):** energi är alltid positiv, dvs utan tecken. Förbrukning: nätet är källa, 260a avser source. Produktion: generatorn är källa, 260a avser sink. Gränspunkt: 260b (utmatande nät) och 260c (mottagande nät), en serie per riktning.
- **Aggregerade värden (E31, S03, S04):** in till nätet positivt (inget tecken), ut från nätet negativt (minus). Produktion alltid utan tecken. Förbrukning, andelstal och förluster alltid med minus. Utbyte: positivt vid inmatning, negativt vid utmatning.
- **Avräkningsvärden (S01, S05):** som aggregat; köpt volym positiv, såld negativ; utgift negativ, intäkt positiv. Uppreglering positiv, nedreglering negativ. Undantag per produkt i TS kolumn AL (ValueNo-SignConv): `+` = utan tecken, `-` = minustecken.
Fel tecken i E30 och aggregat ger ERR E98. Ingen teckenkontroll för enskild E66 i 25-A-5 (v52 V33-AC-F531-E98).

## 11. Kvalitetskoder

Prima (godkänt) värde har ingen STS. Annars `STS+8+<kod>'` direkt efter QTY i samma SG11 (U §3.6.9 s.37–39, §3.9 s.97; v52 REV5-WIRE-02).

Enskilda värden:

| Ordning | Kod | Betydelse | Var |
|---|---|---|---|
| 1 | – | Godkänt (prima) | alla |
| 2 | 125 | Manuellt korrigerat | bara E30 |
| 3 | 56 | Beräknat | E66, S07, S02 (ny anläggning utan historik), E30 |
| 4 | 21 | Temporärt | bara högupplösta värden i dygnsavräkningen, dag 1–12 efter mätdygnet |
| 5 | 46 | Saknat, värdet är `NULL` | energi i E66/S07/E30, mätarställning bara i E30 |

Aggregerade värden: – prima, 56 beräknat, 21 temporärt (bara dygnsavräkning), 113 saknat underliggande värde, 46 alla underliggande saknas. Inga koder för andelstal, pris eller belopp.

Regler:
- Om en energimängd är kvalitetsmärkt för att slutställningen var beräknad eller saknad, märks nästa periods energimängd på samma sätt (U §3.6.9 s.37).
- Ett beräknat (56) värde är likvärdigt med prima och får användas för debitering. 56 används aldrig för preliminära högupplösta värden som ska ersättas; där används 21 (U §3.6.9 s.38).
- Ett 21-värde som inte ersatts före dag 12 får inte automatiskt bli 56 (U §3.6.9 s.38).
- Mätarställning i E66 och S07 har ingen STS. Ursprung anges i fält 309: E26 läst av kund/producent, E27 läst av nätägaren (även vid `NULL`), E28 beräknat av nätägaren (U §3.9 s.97–99).
- En uppmätt eller fastställd nolla skickas som `0` och får aldrig status 46 (v52 REV7-WIRE-05, UTILTS-VALUE-NULL).
- Under dag 1–12 får en aggregerad högupplöst serie få sämre status utan att avvisas; senaste uppdateringstid gäller (U §3.6.9 s.38).

## 12. Mätarställningar och register

U §§3.6.7–3.6.8 s.37; v52 U-F-057-1-11, U-F-058-1-04:
- Mätarställningar sänds i tidsordning per register. Alla register sänds. Först alla ställningar för register 1 i tidsordning, sedan register 2 osv.
- Mätarnummer (224) en gång per register, i första observationen med ställning. SE för GIAI (GS1-kontrollsiffra kontrolleras), MG för annat nummer. Sänds inte i E66 med maxeffekt.
- RegisterId (527): för månadsmätta anläggningar i E66 och S07 Svenska kraftnäts räkneverkskod. För kvartsmätta anläggningar bara när ställningar sänds, normalt 901. Samma registerid som i PRODAT Z04 (och Z06, Z10).
- Vanliga räkneverkskoder (v52 Räkneverkskoder): 101 ett räkneverk (enkeltariff), 201/202 höglast/låglast (tidstariff lista 0), 203/204 (lista 1), 800-serien särskilda räkneverkstyper (800 totalenergi, 801 höglastenergi, 802 låglastenergi i exempel 1d), 901 kvartsmätt. Fiktivt räkneverk (t.ex. 402) rapporteras alltid 0.
- Om registret varvat påverkas inte volymen: 999500 → 000250 ger 750 (U §3.6.7). En slutställning lägre än startställningen är inget fel i sig.
- Total energivolym behöver inte vara summan av registerdifferenserna eftersom registren kan överlappa.
- Saknas ställning och kan den inte beräknas sänds `QTY+220:NULL'` med `CAV+E27::260'`. Om ett av två register saknas sänds NULL för båda (U §3.6.14 s.45).
- I samma SG11 som QTY+220 ligger DTM+597 (530a) och SG12 E22 (309). Energimängden ligger i egen SG8 med QTY+136 och ingen 309.
- Mätarställningar och energivolymer hålls var för sig i sammanhängande block. Samma ställning med samma tid får inte sändas två gånger i en transaktion (U §3.6.18 s.47).

## 13. Rättelser och registreringstidpunkt

U §3.6.14 s.43–46; v52 REV6-WIRE-01, UTILTS-V33-CHK-CORRECTION, UTILTS-E66-REVISION:
- Fel mätvärden rättas genom att de rättade värdena skickas. Strukturfel rättas i PRODAT.
- Alla meddelanden har BGM/1225 = 9. Kod 5 tas emot utan avvisning.
- Varje transaktion har registreringstidpunkt (512, E30/E66/S07) eller senaste uppdateringstidpunkt (532, övriga). Fälten har samma funktion.
- Mottagaren avgör med 512/532 om värdena är nya. Ett rättat värde har strikt senare 512/532 än tidigare sänt värde för samma tidpunkt. Samma eller tidigare tidpunkt räknas inte som en nyare revision.
- Uppmätt värde: mätsystemets registreringstid (ställning 11.54 får 12.00). Saknat eller beräknat värde: tidpunkten då värdet registrerades i MDR:s databas.
- Aggregat: i första hand senaste registreringstid bland ingående uppmätta värden; för prognos och preliminära andelstal tidpunkten då aggregatet skapades. Varje ändrat aggregat får senare 532.
- Vid vidarebefordran behålls ursprunglig tid om möjligt.
- För ny anläggning eller ny leverantör där start-, slutställning och volym sänds i samma transaktion skapas ingen egen registreringstid för startställningen (U §3.6.14 fotnot 16 s.44).
- Kvalitetssäkring före sändning: 512/532 ≥ periodens sluttid, utom S02, S03 och S04.
- En rättelse har samma orsakskod (223) som originalet.
- Skapas en rättelse innan originalet sänts bör originalet utgå. Sänds båda i samma meddelande ska originalet komma före rättelsen.
- Daglig rapportering: hela dygnet sänds om i en egen transaktion med ny 512. Flera dygn får sändas i samma meddelande, ett dygn per transaktion.
- Månadsrapportering: bara berörda månader sänds om, varje månad i egen transaktion. Ändras en ställning vid ett månadsskifte rättas båda angränsande månader.
- Föreskriftens frist: rättade värden inom skälig tid, normalt inom 14 kalenderdagar; korrigerade värden inom en vardag från att ett saknat värde blivit tillgängligt (EIFS 7 kap. 5 § s.12, 9 § s.14; v52 UTILTS-E66-REVISION, UTILTS-E66-MISSING-STATUTE).

## 14. Omsändning

U §3.6.14 s.46:
- Omsändning av EDIFACT-filer görs bara efter överenskommelse; utan registrerad överenskommelse blockeras UTILTS-omsändning (Beslut 2026-12-05 (D12)). Omsändning av tidsserier följer rättelsereglerna.
- Varje transaktion i omsändningen omfattar samma period som den ursprungliga transaktionen.
- Transaktionsnummer (505) är alltid nytt. Dokument-id (203) och UNB/0020 är nya. Återanvänt UNB/0020 från samma avsändare ger negativt CONTRL; återanvänt 203 ger 313/42/203; återanvänt 505 ger 313/42/505 (D12; se 96 VF-10).
- Registreringstidpunkten (512/532) från den tidigare sändningen upprepas oförändrad.
- Svar på Request är en omsändning i den meningen: ny wire-identitet, oförändrad revisionstid, ingen dubbel affärseffekt hos mottagaren (v52 U4-F-REQ-RETUR).

Mottagaren känner igen en omsändning på att 512/532 är samma som redan lagrat. Den lagras inte som ny revision, kvitteras positivt och får ingen affärseffekt (U §5.2 s.107).

## 15. Aviseringsfallet

U §3.6.6 s.37; v52 UTILTS-E66-CORRECTION-NOTICE:
- Nätföretaget ska avisera uppdatering av mätvärden efter föreskriven rapporteringstidpunkt (tolv dagar) och alltid avisera ändring av prima-värden för enskilda anläggningar (HB).
- Inom de tolv dagarna ska rättelser alltid tas emot, oavsett om kvaliteten blir bättre eller sämre.
- När aviseringsplikt finns och 512/532 är senare än tidigare registrerad tid och inget annat fel finns, sänder mottagaren positivt APERAK även om aviseringen ännu inte kommit.
- Mottagaren får vänta med att lagra värdena tills aviseringen kommer. Ingen ny kvittens sänds då, varken positiv eller negativ. Ett senare upptäckt fel meddelas på annat sätt än med Edielkvittens.

Gridex som DDQ: lägg värdet i karantän med status "väntar på avisering", kvittera positivt, och frisläpp när aviseringen är mottagen.

## 16. UTILTS efter Z06F

U §3.6.13 s.41–43; v52 UTILTS-E66-STRUCTURE:
UTILTS sänds efter PRODAT Z06F när något av följande ändrats: 1) mätmetod, 2) tidslängd på mätvärden, 3) avräkningsmetod, 4) mätarkonstant, 5) antal siffror om mätaren varvat, 6) installationsstatus, 7) produktkod, 8) räkneverkskod. UTILTS sänds bara till aktuell leverantör.

| Ändring | Vad DDQ ska få |
|---|---|
| Mätmetod (E66-S ↔ E66-T) | Två meddelanden med olika BPI. Månaden delas vid bytet. E66-S-transaktionen efter bytet har PRODAT-referens |
| Tidslängd | Som mätmetod |
| Avräkningsmetod | Syns inte i E66. Två avräkningsmetoder får inte blandas i en transaktion men får finnas i samma meddelande. Dygnsavräkning: ett dygn per transaktion; månad: resten av månaden i en transaktion. Ingen PRODAT-referens om högupplösta värden sänds före och efter |
| Mätarkonstant, antal siffror | En transaktion snarast efter ändringen (månadsstart → ändringen) och en efter månadsskiftet (ändringen → månadsskiftet). Båda med PRODAT-referens för icke dygnsavräknade |
| Installationsstatus | En transaktion per avläsning. Frånkopplingsdygnets ställning registreras 00.00 kommande dygn, tillkopplingsdygnets 00.00 aktuellt dygn. Känd noll sänds som 0, inte NULL. Inom fem vardagar |
| Produktkod | Två transaktioner, före och efter. Kvartsmätt: närmaste kvartsskifte |
| Räkneverkskod | Två transaktioner om ändringen sker mitt i månaden. Den första snarast, den andra efter månadsskiftet. Båda med PRODAT-referens |

All energi rapporteras, även när den är noll. Transaktionerna sänds i kronologisk ordning.

## 17. Mätarbyte

U §3.6.10 s.40:
- Från lågupplöst mätare: föregående ställning, slutställning och volymen däremellan i en transaktion med 223 = E88.
- Till lågupplöst mätare: startställning, ställning vid påföljande månadsskifte och volymen däremellan i en transaktion med 223 = E88.
- Båda transaktionerna har PRODAT-referens (226).
- Mellan två högupplösta mätare: samma transaktion får användas om upplösningen är oförändrad och varken ställningar eller mätarnummer anges. Annars en transaktion före och en efter bytet, båda med normal orsak (E88).
- Mellan låg- och högupplöst mätare: transaktionerna sänds i olika meddelanden (olika BPI).
- Kommer PRODAT efter UTILTS gäller HB.

## 18. Referens till PRODAT (fält 226)

U §3.6.12 s.41; v52 UTILTS-E66-REF, UTILTS-V33-B1-226:
- PRODAT sänds före UTILTS.
- I E66 för icke dygnsavräknade anläggningar fylls `RFF+TN:<ärendereferens>'` när transaktionen hör till ett PRODAT-ärende: start- eller sluttid i 245 (eller tidpunkten för en ensam ställning) sammanfaller med avtalsstart, avtalsslut eller giltighetsdatum i PRODAT i samma process.
- Ärendereferensen är PRODAT-ärendets RFF+LI. Är den okänd, eller hör transaktionen till två samtidiga ärenden, anges `RFF+TN:P'`.
- En transaktion som inte hör till ett PRODAT-ärende har ingen 226.
- I S02 får 226 användas men är inte obligatoriskt.
- Mottagaren kontrollerar inte fältet: saknad 226 ger inget negativt APERAK och fel referens ger inget ERR.

## 19. Anledning till transaktionen (fält 223)

U §3.6.11 s.40–41; v52 UTILTS-E66-REASONS, REV6-WIRE-04:
- En orsak per meddelande. Orsaken sänds i varje transaktion.
- E66 till DDQ, producent och elanvändare (DEC): E88 Billing Energy, om inget annat överenskommits.
- E66 till DGI, DDK, PQ och EZ: E23 Periodic Meter Reading.
- E66 till annat nätföretag (gränspunkt): E44 Settlement.
- E66 sänds på elmarknaden aldrig utan energivolym; en transaktion med bara ställningar kan inte ha E88.
- E31, S05: E44 dygnsavräkning, E43 slutavräkning (andelstal).
- S02, S03, S04: Z01 Planning (`STS+7++Z01:SVK:260'`).
- S07: E23 om inget annat avtalats.
- E73: samma kod som förväntas i svaret (Z01 för S02, E88/E23 för E66). E74: E44 eller E43 för E31, Z01 för S03.
- ERR: samma kod som i originalet.
- E89 (Billing Grid Cost) används inte mellan svenska företag.
- Händelsekoderna E20, E24, E25, E64, E77 hör bara till E30.

## 20. Paketering

U §§3.6.19–3.6.20 s.48:

Tillåtet:
- Flera transaktioner i ett meddelande.
- Olika avräkningsmetoder i ett meddelande, en per transaktion.
- Flera anläggningar i samma meddelande, en per transaktion.

Inte tillåtet:
- Olika BGM/1001 i ett meddelande.
- Olika skeden (MKS/3496) i ett meddelande.
- Kvarts- och månadsupplösning i ett meddelande (motsvarar -T/-S i BPI).
- Olika orsaker (223) i ett meddelande.
- Flera anläggningar i en transaktion.
- Flera meddelanden (UNH–UNT) i ett utbyte.
- Flera juridiska mottagare (NAD+MR) i ett utbyte.

Från 2012-10-01: alla transaktioner som vid en viss tidpunkt ska till en viss juridisk mottagare paketeras i ett meddelande, inom storleksgränserna.

Storleksgräns (rekommendation): högst 1 Mb per utbyte och högst 999 transaktioner (SG5) per meddelande. Gridex delar större leveranser på flera utbyten.

Mottagning av ett utbyte med flera UNH eller flera NAD+MR: CONTRL: 0083=1 när UNZ-räknaren stämmer och 0083=4 när den inte stämmer (beslutat, T §2.1.2 s. 13). Öppen fråga (Svk22, till Svenska kraftnät: applikationsutfallet; lucklistan L-Svk22). Tills vidare: ingen import, larm och handläggning; ett ERR refererar högst ett original (U §3.4 s. 29).

Tre paketeringsfel (blandade intervall, BPI-suffix mot upplösning, blandade anledningar): Öppen fråga (Svk30, till Svenska kraftnät: referens, kvittensnivå och fält; lucklistan L-Svk30). Tills vidare: blandade intervall kontrolleras på meddelandenivå, BPI-suffix mot upplösning på profil- och transaktionsnivå och blandade anledningar enligt paketeringsregeln; hela meddelandet avgränsas när paketet är fel, och egna meddelanden delas enligt U §3.6.

## 21. Tidsserieprodukter

U §3.5.1 s.32–33; v52 Tidsserieproduktens kolumner (TS2026-KOL-A…AR).

En tidsserieprodukt har fem nycklar som sänds i PIA (511a–e): PC (TS kolumn D), PT (E), OT (F), LOD (G), BAP (H). Det är produkten plus de identiteter som OT kräver som bildar tidsserien.

Så används TS-kolumnerna när Gridex bygger eller kontrollerar en transaktion:

| TS-kolumn | Styr fält | Byggregel |
|---|---|---|
| J ProductMessName | 202 | Produkten får bara sändas i den typen (undantag i AR, t.ex. 5031 även i S05) |
| L, M | 508 | `DTM+354:<L>:<M>'`, t.ex. 1:802 eller 15:806 |
| N | 506 | `LIN+++<N>:::9'` |
| O | 513 | `CAV+<O>::260'` under `CCI+++E12::260'` |
| P | 223 | `STS+7++<P>::260'` (Z01 med SVK) |
| Q | 254 | `CAV+<Q>::260'` under `CCI+++E02::260'`, bara där typen har 254 |
| R | 502 | `MKS+23+<R>::260'` |
| X | 209 eller 533 | LOC+172 eller LOC+175 krävs; annars utelämnas |
| Y, Z | 260a/260b/260c | LOC+239 eller paret LOC+232/233 krävs; annars utelämnas |
| AA, AB | 262, 510, 524, 525, 526 | Motsvarande NAD krävs; annars utelämnas |
| AE | 515, 516, 517, 507a, 507b, 522, 523 | Vilka värdeslag som finns, en rad per värdeslag |
| AI, AJ | 269a/269b, 264 | Valuta och MEA krävs när kolumnen anger fältet |
| AL | tecken | `+` utan tecken, `-` minustecken |

Ett fält som TS kräver för produkten är obligatoriskt i transaktionen. Ett dimensionsfält som produkten inte har får inte sändas; det ändrar serien och ger ERR E29 (U Bilaga 2 s.130; v52 kolumnen Villkor via tidsserieprodukt, U4-S03-U915).

Typer som saknas i TS: S02, S05, S07 och E30 har inga produkter med J = typen (TS 20260928). Deras villkor styrs inte av produktlistan utan av U §3.7. För E66 finns elva produkter (U1009Q, U1010Q, U1011Q, U108Q, UT304Q–UT308Q, V1009Q, V1010Q), alla till Svenska kraftnät/eSett eller nätföretag. Ingen av dem är riktad till DDQ eller DGI. E66 till DDQ/DGI byggs därför utan PIA, med `LIN+++8716867000030:::9'` (aktiv energi), `MEA+AAZ++KWH'` och fält enligt U §3.7.2 (v52 U4-E66-DDQ-S).

## 22. Öppna frågor och beslut (gemensamma)

Status följer [BESLUT.md](BESLUT.md).

| Fråga | Regel / tills vidare | ID |
|---|---|---|
| Kvittens på utbyte med flera UNH eller flera NAD+MR | CONTRL: 0083=1 när UNZ-räknaren stämmer och 0083=4 när den inte stämmer (beslutat, T §2.1.2 s. 13). Öppen fråga (Svk22, till Svenska kraftnät: applikationsutfallet; lucklistan L-Svk22). Tills vidare: ingen import, larm och handläggning; ett ERR refererar högst ett original (U §3.4 s. 29) | Svk22 |
| Tre paketeringsfel | Öppen fråga (Svk30, till Svenska kraftnät; lucklistan L-Svk30). Tills vidare: se §20 | Svk30 |
| UTILTS som kommit till fel aktör (fel NAD+MR) | Öppen fråga (Svk1, till Svenska kraftnät; lucklistan L-Svk1). Tills vidare: hålls för handläggning utan affärskvittens | Svk1 |
| BPI-roll (311) och 509 stämmer inte överens | Öppen fråga (Svk24, till Svenska kraftnät; lucklistan L-Svk24). Tills vidare: negativt APERAK 313, 42/509, ingen affärseffekt | Svk24 |
| Upplösning dygn: ett dygn eller upp till en månad | Beslut 2026-12-05 (Svk25, stängd i omgång 4; se BESLUT.md). Ersatt driftval: se §8 | Svk25 |
| SG8 max 999 eller 99 999 | Enligt källa (Svk26), Beslut 2026-12-05 (E42): 99 999 SG8 per SG5, 999 SG5 per meddelande | Svk26, E42 |
| Fältnummer för enhet i APERAK: 264 eller 264a | Enligt källa (Svk23): sänd 264, ta emot båda | Svk23 |
| E50 eller E87 vid fel antal observationer | Enligt källa (Svk29): period först (E50), därefter antal (E87); båda godtas vid mottagning | Svk29 |
| 530a i E30, E66 och S07 | Enligt källa (Svk28): 530a med varje mätarställning | Svk28 |
| Svarsform när en giltig Request avser en helt saknad serie | Ingen gissad kod; handläggning | v52 UTILTS-REQUEST-WHOLE-MISSING |
| 30-minutersfristen för kvittens | Beslut 2026-12-05 (E8): kvittens inom 30 minuter från att meddelandet kom Gridex tillhanda; både tillhanda och motpartens uppföljning från sändning mäts; kvittenser grupperas bara där profil och originalreferenser medger det och fristen hålls | E8 |
| Internt larm | Beslut 2026-12-05 (E44): eskaleringslarm efter 25 minuter när ett original inte fått alla kvittenser | E44 |
| Omsändning och återanvända referenser | Beslut 2026-12-05 (D12): se §14 | D12 |
