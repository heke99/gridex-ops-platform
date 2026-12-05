Källa: regelmatris v52 (SHA-256 a65892201fd983d3…), flikar Meddelanden och undertyper (rad 58), Fält per meddelande (ERR-rader, kolumn Villkor via tidsserieprodukt rad 2158–2163), UTILTS tillämpningsfall (U4-ERR-ORIGINAL, U4-ERR-STATUS, U4-ERR-AU-ORSAK), Kvittenskoder UTILTS objekt (V33-AC-CODE-41-sts, V33-AC-F531-*), Fältkontroller UTILTS objekt (UTILTS-V33-B2-*), Byggregler UTILTS aggregat (V34-REGEL-13).

# 47 UTILTS-ERR – funktionell avvisning

Gemensamma regler står i 40, APERAK i 50.

## 1. Syfte och roll

| Egenskap | Värde |
|---|---|
| Innehåll | Avvisning av en eller flera transaktioner i ett mottaget UTILTS-original som klarat anvisningskontrollen men inte funktionskontrollen (U Bilaga 2) |
| Avsändare | Mottagaren av originalet |
| Mottagare | Originalets avsändare |
| Gridex roll | Sänder ERR på E66, S02, S03, E31, S05. Tar emot ERR på egna S07, E73, E74 |
| BPI | Originalets BPI |
| UNH / BGM | `UTILTS:D:02B:UN:E5SE5A` / `BGM+ERR::260+<eget dok-id>+9+AB'` |
| Skede 502 | Originalets |
| 509 | Originalets 509 (t.ex. DDQ i ERR på E66 till DDQ) |
| ebIX-term | Processability error report (U §3.4 s.29) |
| v52 | Meddelanden och undertyper rad 58; U4-ERR-ORIGINAL |

Regler (U §3.4 s.29; v52 U4-ERR-ORIGINAL):
- Bara felaktiga transaktioner tas med; korrekta transaktioner kvitteras med positivt APERAK.
- Ett ERR avser ett original. Flera avvisade transaktioner ur samma original får ligga i samma ERR, alla med samma 504.
- Helst en ERR-transaktion per avvisad originaltransaktion.
- APERAK begärs alltid (BGM/4343 = AB).
- ERR besvaras aldrig med ERR. Ett ERR på ett ERR avvisas inte heller med ERR; fel i ett mottaget ERR kvitteras med negativt APERAK.
- ERR kan avvisa alla UTILTS-typer, även Request.

## 2. När det sänds

| Fall | Utlösare | Frist | v52 | Källa |
|---|---|---|---|---|
| Funktionsfel i transaktion | Bilaga 2-kontroll misslyckas för en transaktion som klarat Bilaga 1 | Inom 30 minuter från att originalet är mottagaren tillhanda | V33-AC-CODE-41-sts, UTILTS-REQUEST-ERROR | U §3.4 s.29, §4 s.102; T §2 s.11 |

Fristen räknas från att originalet kom Gridex tillhanda (E8). Internt eskaleringslarm går efter 25 minuter när ett original inte fått alla kvittenser, och deadline räknas från tillämplig faktisk startpunkt (Beslut 2026-12-05 (E44)); ERR sänds så snart som möjligt därefter. Ingen källa anger följd av sent ERR.

## 3. Kvittensflöde

| Steg | Från | Till | Tid |
|---|---|---|---|
| ERR | mottagare av originalet | originalets avsändare | inom 30 min |
| CONTRL på ERR | originalets avsändare | ERR-avsändaren | normalt 3 min, senast 30 min |
| APERAK på ERR | originalets avsändare | ERR-avsändaren | inom 30 min; DOC+ERR, ACW = ERR:s IDE |
| ERR på ERR | – | – | förbjudet |

Gridex larmar när CONTRL eller APERAK på eget ERR saknas efter 30 minuter, eller när APERAK på eget ERR är negativt.

## 4. Uppbyggnad

| Nr | Segment | Grupp | Status | Max | Fält | Form |
|---|---|---|---|---|---|---|
| 1–2 | UNA, UNB | – | M | 1 | 311 | originalets BPI |
| 3 | UNH | – | M | 1 | 312 | `UNH+<n>+UTILTS:D:02B:UN:E5SE5A'` |
| 4 | BGM | – | M | 1 | 202–204, 313 | `BGM+ERR::260+<eget dok-id>+9+AB'` |
| 5–6 | DTM | – | M | 2 | 205, 206 | |
| 7 | MKS | – | R | 1 | 501, 502 | originalets värden |
| 8–10 | NAD | SG2 | R | 3 | 207, 208, 509 | MS = ERR-avsändaren, MR = originalets avsändare, roll = originalets 509 |
| 11 | IDE | SG5 | R | 999 | 505 | eget nytt transaktionsnr |
| 12 | LOC | SG5 | D | 3 | 209 / 533 / 260a / 260b+260c | kopierat från originaltransaktionen |
| 13 | NAD | SG5 | D | 2 | 262, 510, 524, 525, 526 | kopierat |
| 14 | PIA | SG5 | D | 1 | 511a–e | kopierat |
| 15 | DTM | SG5 | D | 1 | 245 | kopierat, `DTM+324:…:719'` |
| 16 | STS | SG5 | D | 1 | 223 | `STS+7++<originalets orsak>::260'` |
| 17 | STS | SG5 | R | 1 | 528, 531 | `STS+E01::260+41+<orsak>::260'` |
| 18 | RFF | SG6 | R | 1 | 529 | `RFF+TN:<originalets IDE>'` |
| 19 | RFF | SG6 | R | 1 | 503, 504 | `RFF+<originalets BGM/1001>:<originalets BGM/1004>'` |
| 20 | UNT, UNZ | – | M | 1 | – | |

ERR har ingen LIN, MEA, 508, 512/532, 226, SG7 eller SG8 (U §3.7.4 s.66–68; v52 REV7-WIRE-04, U4-ERR-STATUS). Ordningen RFF+TN före RFF+<typ> följer exempelsamlingen (U exempelsamling objekt bilaga 4).

Element:
| Segment/element | Fält | Format | Värde |
|---|---|---|---|
| STS+E01/C601/9015 | – | an..3 | `E01` |
| STS+E01/C601/3055 | – | an..3 | `260` |
| STS+E01/C555/4405 | 528 | an..3 | `41` |
| STS+E01/C556/9013 | 531 | an..3 | avvisningsorsak (tabell avsnitt 6) |
| STS+E01/C556/3055 | 531 | an..3 | `260` |
| RFF/C506/1153 | 529 | an..3 | `TN` |
| RFF/C506/1154 | 529 | an..70 | originalets IDE/C206/7402 |
| RFF/C506/1153 | 503 | an..3 | originalets BGM/1001 (E66, S02, S03, E31, S05, S07, E73, E74 …) |
| RFF/C506/1154 | 504 | an..70 | originalets BGM/C106/1004 |

## 5. Fälttabell

R = alltid, D = villkor, – = sänds inte. Villkor via tidsserieprodukt (v52 rad 2158–2163): ERR återger fältet ur den avvisade transaktionen; produktkolumnerna gäller originalets typ.

| Fält | Namn | ERR | Villkor för programkod |
|---|---|---|---|
| 311 | BPI | R | = originalets UNB/0026 |
| 312 | Version | R | = originalets UNH/0057 |
| 202 | Typ | R | ERR |
| 203 | Dok-id | R | eget, unikt över tid |
| 204, 313 | | R | 9, AB |
| 205, 206 | | R | |
| 501, 502 | | R | = originalets |
| 207, 208 | | R | MS = vi, MR = originalets MS |
| 509 | Roll | R | = originalets 509 |
| 505 | Transnr | R | eget, unikt över tid |
| 209 | Anläggning | D | om originaltransaktionen har 209 och den kan läsas |
| 533 | Reglerobjekt | D | om originaltransaktionen har 533 |
| 260a, 260b, 260c | Områden | D | om originalet har fältet och felet inte hindrade att det kan anges |
| 262, 510, 524, 525, 526 | Aktörer | D | samma villkor |
| 511 | Tidsserieprodukt | D | samma villkor |
| 245 | Period | D | samma villkor |
| 223 | Orsak | D | samma villkor; originalets kod även för E30/E72 |
| 528 | Svarskod | R | 41 |
| 531 | Avvisningsorsak | R | se avsnitt 6 |
| 503 | Originalets typ | R | |
| 504 | Originalets dok-id | R | |
| 529 | Originalets transnr | R | |

Gissa aldrig ett värde som inte kan läsas ur originalet (v52 U4-ERR-STATUS).

## 6. Mottagarens kontroller och svar

### 6.1 Funktionskontroller som ger ERR (Gridex som mottagare)

U Bilaga 2 s.130–132. Tillämpning per typ (E66 = 41, S02 = 42, S03 = 43, E31 = 44, S05 = 45).

| 531 | Engelsk text | Kontroll | E66 | S02 | S03 | E31 | S05 | v52 |
|---|---|---|---|---|---|---|---|---|
| E55 | Unauthorised metered data responsible | Avsändaren är inte nätföretag för anläggningen/området enligt strukturdata | ja | ja | ja | ja | – | V33-AC-F531-E55 |
| E16 | Unauthorised balance supplier | Avsändaren (leverantör) saknar behörighet; främst svar på Request | – | – | – | – | – | V33-AC-F531-E16 |
| E18 | Unauthorised balance responsible party | Felaktig eller obehörig balansansvarig enligt avsändarkontrollen; avsaknad av avtal ensam ger inte E18 | – | – | – | – | ja (E15) | V33-AC-F531-E18 |
| E10 | Metering point not identifiable | Anläggningen okänd eller inte giltig mot nätområdet | ja | ja | – | – | – | V33-AC-F531-E10 |
| E49 | Metering grid area not identifiable | Nätområdet stämmer inte med strukturdata | ja | ja | ja | ja | ja | V33-AC-F531-E49 |
| E29 | Product code unknown or not related to metering point | Produkt eller tidsserieproduktens instans stämmer inte (fel eller extra dimension) | ja | ja | ja | ja | ja | V33-AC-F531-E29 |
| E50 | Invalid period | Period negativ; stämmer inte med upplösning; ställningar utanför; framtid; utanför leverans/tillstånd; för sen inrapportering | ja | ja | ja | ja | ja | V33-AC-F531-E50 |
| E47 | No ongoing switch for metering point | Bara där en verifierad process kräver ett leverantörsbyte på datumet | (nej i praktiken) | – | – | – | – | V33-AC-F531-E47 |
| E73 | Incorrect measure unit | Enheten stämmer inte med strukturdata | ja | ja | ja | ja | ja | V33-AC-F531-E73 |
| E61 | Meter not identifiable | Mätarnumret stämmer inte med PRODAT | ja | – | – | – | – | V33-AC-F531-E61 |
| E62 | Register not identifiable | RegisterId okänt, eller fel antal register | ja | – | – | – | – | V33-AC-F531-E62 |
| E51 | Invalid number of decimals | Decimalregler (40 avsnitt 9) | ja | ja | ja | ja | ja | V33-AC-F531-E51 |
| E87 | Number of observations does not fit | Giltig period men fel antal observationer mot period/upplösning; fel antal månader i S02. Perioden prövas först (E50). Mottaget ERR med E50 eller E87 för fel antal godtas båda (Svk29) | ja | ja | ja | ja | ja | V33-AC-F531-E87 |
| E97 | Measurement should not be zero | Noll där noll inte får förekomma (E30 och aggregat) | – | – | ja | ja | ja | V33-AC-F531-E97 |
| E98 | Measurement has a wrong sign | Fel tecken (E30 och aggregat) | – | – | ja | ja | ja | V33-AC-F531-E98 |
| E90 | Measurement beyond plausible limits | Orimlig storlek (E30 och aggregat) | – | – | ja | ja | ja | V33-AC-F531-E90 |
| E14 | Other reason | Annat som hindrar lagring; undviks | sista utväg | sista utväg | sista utväg | sista utväg | sista utväg | V33-AC-F531-E14 |
| E19 | (utgått) | Ställning mot volym | aldrig i 25-A-5 | | | | | V33-AC-F531-E19 |

Bilaga 2 listar avsändarkontrollen under "SG2/NAD+MR"; det är fält 207 (avsändare) som kontrolleras (v52 V33-AC-F531-E55).

Ordning i Gridex funktionskontroll per transaktion: E55 → E10 → E49 → E29 → E50 → E73 → E61 → E62 → E51 → E87 → E98/E97/E90 → E14. Första träffen ger ett deterministiskt 531 per avvisad transaktion; övriga träffar sparas internt. Syntax, nationell paketering och funktionell ERR-validering hålls isär (Beslut 2026-12-05 (E7); U Bilaga 2 s.130).

Kontroller som aldrig ger ERR: fel eller saknad PRODAT-referens 226 (U §3.6.12 s.41); utebliven avisering (positivt APERAK, 40 avsnitt 15); sämre kvalitet inom dag 1–12 för aggregat (U §3.6.9 s.38); transaktioner i fel ordning (U §5.2 s.107).

### 6.2 Kontroll av mottaget ERR (Gridex som avsändare av originalet)

Gridex kontrollerar ett mottaget ERR med Bilaga 1 (anvisning) och kvitterar med APERAK. ERR får aldrig ERR.

| Fält | Kontroll | Vid fel |
|---|---|---|
| 311, 312, 202, 203, 204, 313, 205, 206, 501, 502, 207, 208, 509 | som för annat UTILTS | negativt APERAK för hela meddelandet |
| 505 | ej blankt, unikt | 41/505, 42/505 |
| 528 | 41 | 41/528, 42/528 |
| 531 | E10, E14, E16, E18, E29, E47, E49, E50, E51, E55, E61, E62, E73, E87, E90, E97, E98 | 41/531, 42/531 |
| 503 | giltig UTILTS-typ | 41/503, 42/503 |
| 504 | ej blankt | 41/504 |
| 529 | TN, ej blankt | 41/529 |

När ERR är godkänt: positivt APERAK som refererar till ERR-meddelandets dokument- och transaktions-id (DOC+ERR, ACW = ERR:s IDE), matcha ERR till exakt original, markera Gridex originaltransaktion (529) som avvisad med orsak 531, och lägg den i handläggning med larm. Ingen automatisk omsändning, utom dokumenterat transportomförsök enligt D12 (Beslut 2026-12-05 (E41); se 96, VF-11).

## 7. Exempel

Nätföretag 22222, Gridex elhandel 11111, nätområde TST.

### Exempel A – ERR med två avvisade transaktioner ur samma E66

Originalet E66S2612070001 hade tre transaktioner. T2612070001 godkändes (positivt APERAK sänds separat). T2612070002 hade två register men PRODAT anger ett (E62). T2612070003 gäller en anläggning som bolaget inte har (E10).

```
UNA:+.? '
UNB+UNOC:3+11111:ZZ+22222:ZZ+261207:0820+GX2612070001++23-DDQ-E66-S++1'
UNH+1+UTILTS:D:02B:UN:E5SE5A'
BGM+ERR::260+ERR2612070001+9+AB'
DTM+137:202612070820:203'
DTM+735:?+0100:406'
MKS+23+E02::260'
NAD+MS+11111:SVK:260'
NAD+MR+22222:SVK:260'
NAD+DDQ'
IDE+24+GXE2612070001'
LOC+172+735999000000000013::9'
LOC+239+TST:SVK:260'
DTM+324:202611010000202612010000:719'
STS+7++E88::260'
STS+E01::260+41+E62::260'
RFF+TN:T2612070002'
RFF+E66:E66S2612070001'
IDE+24+GXE2612070002'
LOC+172+735999000000000044::9'
LOC+239+TST:SVK:260'
DTM+324:202611010000202612010000:719'
STS+7++E88::260'
STS+E01::260+41+E10::260'
RFF+TN:T2612070003'
RFF+E66:E66S2612070001'
UNT+25+1'
UNZ+1+GX2612070001'
```

### Svar – positivt APERAK från nätföretaget på exempel A

```
UNA:+.? '
UNB+UNOC:3+22222:ZZ+11111:ZZ+261207:0826+UT2612070826++23-DDQ-E66-S++1'
UNH+1+APERAK:D:04A:UN:E5SE5A'
BGM+312+APE2612070001+9'
DTM+137:202612070826:203'
DTM+735:?+0100:406'
DOC+ERR::260+ERR2612070001'
NAD+MS+22222:SVK:260'
NAD+MR+11111:SVK:260'
NAD+DDQ'
ERC+100::260'
FTX+AAO+++OK'
RFF+DM:A1'
RFF+ACW:GXE2612070001'
ERC+100::260'
FTX+AAO+++OK'
RFF+DM:A2'
RFF+ACW:GXE2612070002'
UNT+17+1'
UNZ+1+UT2612070826'
```

### Negativt exempel – APERAK 42/531 på ett ERR

Ett ERR med `STS+E01::260+41+E99::260'` har en kod som inte finns i Bilaga 1. Mottagaren svarar med negativt APERAK för transaktionen.

```
UNA:+.? '
UNB+UNOC:3+22222:ZZ+11111:ZZ+261207:0827+UT2612070827++23-DDQ-E66-S++1'
UNH+1+APERAK:D:04A:UN:E5SE5A'
BGM+313+APE2612070002+9'
DTM+137:202612070827:203'
DTM+735:?+0100:406'
DOC+ERR::260+ERR2612070009'
NAD+MS+22222:SVK:260'
NAD+MR+11111:SVK:260'
NAD+DDQ'
ERC+42::260'
FTX+AAO++531::260+INCORRECT DATA E99'
RFF+DM:B1'
RFF+ACW:GXE2612070009'
UNT+13+1'
UNZ+1+UT2612070827'
```

## 8. Öppna frågor och beslut

Status följer [BESLUT.md](BESLUT.md).

| Fråga | Regel | ID |
|---|---|---|
| Ordning mellan funktionskontroller | Beslut 2026-12-05 (E7): fast ordning enligt 6.1; första träffen ger 531; övriga träffar sparas internt | E7 |
| E18 för S05 | Beslut 2026-12-05 (E15): E18 bara för felaktig eller obehörig BRP enligt avsändarkontrollen; avsaknad av avtal ensam ger inte E18 | E15 |
| E10 eller E50 när anläggningen är känd men bolaget inte levererar | Beslut 2026-12-05 (E14): E10 när anläggningen är okänd för bolaget, E50 när den är känd men perioden ligger utanför leveransen; en annan tenants innehav avslöjas aldrig | E14 |
| Hantering när ERR kommer på eget S07, E73 eller E74 | Beslut 2026-12-05 (E41): handläggning, ingen automatisk omsändning | E41 |
| E50 eller E87 | Enligt källa (Svk29): period först, fel antal ger E87; båda godtas vid mottagning | Svk29 |
| Internt larm | Beslut 2026-12-05 (E44): 25 minuter | E44 |
