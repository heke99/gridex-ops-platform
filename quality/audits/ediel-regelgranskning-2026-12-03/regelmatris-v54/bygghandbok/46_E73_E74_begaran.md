Källa: regelmatris v52 (SHA-256 a65892201fd983d3…), flikar Meddelanden och undertyper (rad 55–56), Fält per meddelande (E73/E74-rader, kolumn Villkor via tidsserieprodukt), UTILTS tillämpningsfall (U4-E73-E66, U4-E73-S02, U4-E74-E31, U4-E74-S03, U4-REQUEST-DATASVAR), Svenska processer för UTILTS (UTILTS-E73-*, UTILTS-REQUEST-*), Byggregler UTILTS aggregat (V34-REGEL-04–06), Byggregler prognos och bud (V36-REGEL-06), Fältkontroller UTILTS objekt (UTILTS-V33-CHK-E73-MIX, -X-REQUEST).

# 46 UTILTS E73 och E74 – begäran om saknade tidsserier

Gemensamma regler står i 40, kvittenser i 50, ERR i 47.

## 1. Syfte och roll

| Egenskap | E73 | E74 |
|---|---|---|
| Begär | E66 eller S02 (en av dem per meddelande) | E31 eller S03 (en av dem per meddelande) |
| Avsändare | Behörig mottagare av den begärda typen: DDQ eller DGI | Behörig mottagare: DDQ |
| Mottagare (ansvarig) | Nätföretaget som MDR | Nätföretaget som DEA |
| Förutsättning | Bilateral överenskommelse (U §3.3 s.27) | Bilateral överenskommelse |
| Gridex roll | Sänder; tar emot APERAK/ERR och sedan datasvaret | Sänder |
| BPI | Den begärda typens BPI: 23-DDQ-E66-S/T, 23-DGI-E66-S/T, 23-DDQ-S02-S | 23-DDQ-E31-S, 23-DDQ-S03-S |
| BGM | `BGM+E73::260+<dok-id>+9+AB'` | `BGM+E74::260+<dok-id>+9+AB'` |
| Skede 502 | Den begärda typens: E02 för E66, E04 för S02 | E02 för E31 (L917/L918), E04 för S03 |
| Orsak 223 | Den förväntade i svaret: E88 (DDQ), E23 (DGI), Z01 (S02) | E43 (slutliga andelstal), Z01 (S03) |
| 509 | Avsändarens roll: `NAD+DDQ'` eller `NAD+DGI'` | `NAD+DDQ'` |
| 503 | `RFF+E66'` eller `RFF+S02'` | `RFF+E31'` eller `RFF+S03'` |
| v52 | U4-E73-E66, U4-E73-S02 | U4-E74-E31, U4-E74-S03 |

Ett meddelande begär en typ och en upplösningsklass (TIM eller SCH). E66 och S02 får inte blandas, inte heller -S och -T (U §3.3 s.27; v52 UTILTS-V33-CHK-E73-MIX). Varje transaktion (IDE) begär en serie: en anläggning och en period (E73) eller en produktinstans och en period (E74).

Requesten ger ingen rätt i sig. Nätföretaget prövar behörigheten; för DGI tillståndet enligt Z13/Z14 (v52 UTILTS-E73-DGI). Ny tillgång för DGI begärs med PRODAT Z13, inte E73.

## 2. När det sänds

| Fall | Utlösare | Tidigast | Svarsfrist | v52 | Källa |
|---|---|---|---|---|---|
| E73 för saknad månads-E66 (DDQ) | Ingen E66 för anläggningen och leveransperioden | När senaste rapporteringstidpunkt passerat, dvs efter femte vardagen i månaden efter leveransperioden | Ingen numerisk frist för datasvaret | UTILTS-E73-MONTH-NO-REPORT | HB; EIFS 7 kap. 7 § s.13 |
| E73 när NULL redan mottagits | E66 med NULL mottagen | Efter nästa ordinarie rapporteringstillfälle | Nätet rapporterar inom en vardag från att värdet blivit tillgängligt | UTILTS-E73-MONTH-REPORTED-NULL | EIFS 7 kap. 5 § s.12 |
| E73 för saknad dygns-E66 (DDQ/DGI) | Ingen E66 för mätdygnet | Efter 09.00 dagen efter mätdygnet | – | UTILTS-E66-OFFTAKE-QUARTER | EIFS 7 kap. 4 § s.11 |
| E73 för saknad S02 | Ingen S02 vid sista sänddag (42 avsnitt 2) | Efter sista sänddag | – | OBJ-S02-E73 | EIFS 7 kap. 10 § s.14 |
| E74 för saknad S03 | Ingen S03 den 24:e i månaden före leveransmånaden | Den 25:e | – | V34-REGEL-04 | EIFS 9 kap. 2 § s.17 |
| E74 för saknad E31 (slutliga andelstal) | Ingen E31 vid sista dagen i andra månaden efter leveransmånaden | Dagen därpå | – | V34-REGEL-04 | EIFS 9 kap. 5 § s.17 |

Före efterlysning kontrollerar Gridex egen mottagning och egna kvittenser (v52 UTILTS-E73-MONTH-NO-REPORT). Svaret ska sändas även om exakt samma värden redan skickats (U §3.3 s.27). Det är en egen leverans med ny wire-identitet och oförändrad registreringstid (v52 U4-F-REQ-RETUR). Ingen generell numerisk frist för datasvaret finns i källorna; avtalad frist används där den finns (v52 UTILTS-REQUEST-RESPONSE).

Om svar uteblir: larm vid avtalad svarstid; saknas avtalad tid används fem vardagar som intern påminnelse, och fristen visas som intern (Beslut 2026-12-05 (E40)).

## 3. Kvittensflöde

| Steg | Från | Innehåll | Tid |
|---|---|---|---|
| CONTRL | Nätföretagets EDI | syntax | normalt 3 min, senast 30 min |
| APERAK/ERR | Nätföretaget | Positivt APERAK = begäran accepterad. Negativt APERAK = anvisningsfel. ERR = funktionsfel, t.ex. obehörig (E16 för leverantör, E18 för BRP, E10 okänd anläggning, E50 period) | inom 30 min |
| Datasvar | Nätföretaget | E66, S02, E31 eller S03 med egna BGM/IDE; begärd period och orsak | ingen generell frist |
| Gridex kvitterar datasvaret | Gridex | CONTRL, APERAK/ERR som för vanlig rapport | inom 30 min |

Gridex kopplar begäran och svar i intern journal på anläggning/produktinstans och period. Fält 226 i svaret är inte en referens till E73 (v52 U4-REQUEST-DATASVAR, V36-GRÄNS-07). Ett positivt APERAK på E73 är inte ett levererat datasvar (v52 UTILTS-REQUEST-ACK).

## 4. Uppbyggnad

E73:

| Nr | Segment | Grupp | Status | Max | Fält | Form |
|---|---|---|---|---|---|---|
| 1–3 | UNA, UNB, UNH | – | M | 1 | 311, 312 | `…++23-DDQ-E66-S++1'` |
| 4 | BGM | – | M | 1 | 202–204, 313 | `BGM+E73::260+<dok-id>+9+AB'` |
| 5–6 | DTM | – | M | 2 | 205, 206 | |
| 7 | MKS | – | R | 1 | 501, 502 | `MKS+23+E02::260'` (E66) / `MKS+23+E04::260'` (S02) |
| 8–10 | NAD | SG2 | R | 3 | 207, 208, 509 | `NAD+MS+<Gridex>…'`, `NAD+MR+<MDR>…'`, `NAD+DDQ'`/`NAD+DGI'` |
| 11 | IDE | SG5 | R | 999 | 505 | |
| 12 | LOC | SG5 | D | 1 | 209 / 533 | `LOC+172+<GSRN>::9'` |
| 13 | LOC | SG5 | D | 2 | 260a / 260b+260c | `LOC+239+<NA>:SVK:260'` |
| 14 | LIN | SG5 | R | 1 | 506 | `LIN+++8716867000030:::9'` |
| 15 | DTM | SG5 | R | 1 | 245 | begärd period |
| 16 | STS | SG5 | R | 1 | 223 | |
| 17 | RFF | SG6 | R | 1 | 503 | `RFF+E66'` / `RFF+S02'` |
| 18–19 | CCI, CAV | SG7 | R | 1 | 513 | `CCI+++E12::260'`, `CAV+E17::260'` |
| 20 | UNT, UNZ | – | M | 1 | – | |

E74:

| Nr | Segment | Grupp | Status | Max | Fält | Form |
|---|---|---|---|---|---|---|
| 1–10 | som E73 | | | | | BPI 23-DDQ-E31-S / 23-DDQ-S03-S, `BGM+E74::260+…'` |
| 11 | IDE | SG5 | R | 999 | 505 | |
| 12 | LOC | SG5 | D | 2 | 260a / 260b+260c | |
| 13 | NAD | SG5 | D | 2 | 262, 510 | |
| 14 | PIA | SG5 | R | 1 | 511a–e | |
| 15 | DTM | SG5 | R | 1 | 245 | |
| 16 | STS | SG5 | R | 1 | 223 | |
| 17 | RFF | SG6 | R | 1 | 503 | `RFF+E31'` / `RFF+S03'` |
| 18–21 | CCI, CAV | SG7 | R | 2 | 254, 513 | `CCI+++E02::260'` `CAV+E01::260'`, `CCI+++E12::260'` `CAV+E17::260'` |
| 22 | UNT, UNZ | – | M | 1 | – | |

Request har ingen LIN i E74, ingen MEA, ingen 508, ingen 512/532 och ingen SG8 (U §3.7.3 s.62–65; v52 UTILTS-V33-CHK-X-REQUEST, V34-REGEL-05).

## 5. Fälttabell per undertyp

| Fält | Namn | E73→E66 (DDQ) | E73→E66 (DGI) | E73→S02 | E74→E31 | E74→S03 | Villkor |
|---|---|---|---|---|---|---|---|
| 311 | BPI | 23-DDQ-E66-S/T | 23-DGI-E66-S/T | 23-DDQ-S02-S | 23-DDQ-E31-S | 23-DDQ-S03-S | den begärda typens |
| 502 | Skede | E02 | E02 | E04 | E02 | E04 | den begärda typens |
| 509 | Roll | DDQ | DGI | DDQ | DDQ | DDQ | avsändarens |
| 505 | Transnr | R | R | R | R | R | |
| 209 | Anläggning | D | D | R | – | – | E73: alltid utom när E66 för reglerobjekt begärs |
| 533 | Reglerobjekt | – | – | – | – | – | bara när E66 för reglerobjekt begärs |
| 260a | Nätområde | D | D | R | D | R | E73/E66: när 513 ≠ E20. E74/E31: när TS Y = 260a (L917, L918) |
| 260b, 260c | Utbytesområden | D | D | – | D | – | när 513 = E20 (E73) eller TS Y/Z = 260b/260c (E74, K120Q/L120Q) |
| 262 | BRP | – | – | – | D | D | TS AA = 262 (L917, L915) |
| 510 | Leverantör | – | – | – | D | D | TS AA/AB = 510 (L917, L918, L915, L916) |
| 506 | Produkt | R | R | R | – | – | TS N för begärd produkt |
| 511 | Tidsserieprodukt | – | – | – | R | R | TS D–H |
| 245 | Period | R | R | R | R | R | begärd period, en serie per IDE |
| 223 | Orsak | E88 | E23 | Z01 | E43 | Z01 | förväntad i svaret |
| 503 | Begärd typ | E66 | E66 | S02 | E31 | S03 | samma i alla IDE |
| 254 | Avräkningsmetod | – | – | – | R | R | TS Q (E01 för andelstal) |
| 513 | Typ av anläggning | R | R | R | R | R | TS O eller anläggningens typ (E17/E18) |

Villkor via tidsserieprodukt (v52 Fält per meddelande rad 2072–2117): för E73 som begär E66 följer 209/533/260a–c TS-kolumnerna X/Y/Z för E66-produkterna; dessa gäller bara Svenska kraftnät-produkterna och berör inte DDQ/DGI. För E74 som begär E31 eller S03 följer 260a–c, 262, 510 och 511 TS-kolumnerna Y, Z, AA, AB och D–H för den begärda produkten.

## 6. Mottagarens kontroller och svar

Nätföretaget kontrollerar Gridex begäran. Gridex hanterar svaren:

| Svar | Orsak | Gridex gör |
|---|---|---|
| APERAK 100 | Begäran accepterad | Vänta på datasvaret; larm om det uteblir |
| APERAK 42/311 eller 42/509 för hela meddelandet | BPI eller roll fel | Rätta profilen och sänd ny begäran |
| APERAK 41/209, 41/245, 41/503, 41/513 | Obligatoriskt fält saknas | Rätta byggaren |
| ERR E16 | Gridex inte behörig leverantör för anläggningen/perioden | Kontrollera PRODAT; ingen ny begäran för perioden utan ändrad grund |
| ERR E10 | Anläggningen okänd hos nätföretaget | Kontrollera GSRN och nätföretag |
| ERR E49 | Fel nätområde | Kontrollera strukturdata |
| ERR E50 | Perioden ogiltig eller utanför behörighet | Begränsa perioden |
| ERR E29 | Produkt eller produktinstans fel (E74) | Kontrollera TS-instans |

Kontroller Gridex gör innan begäran sänds (byggspärr):
- Dokumenterad överenskommelse om E73/E74 finns med nätföretaget för bolag, roll, motpart, flöde och period; utan den blockeras skarp sändning, men flödet byggs och testas (Beslut 2026-12-05 (1a5, D15)).
- Bolaget var leverantör (DDQ) eller hade godkänt tillstånd (DGI) under hela den begärda perioden.
- Tidigaste efterlysningstid har passerats (avsnitt 2).
- En typ, en klass och en orsak per meddelande.

Mottagare av E73/E74 är alltid nätägaren (MDR/DEA), så DDQ/DGI kan aldrig vara rätt mottagare. En inkommande E73/E74 till Gridex (DDQ eller DGI) hanteras alltid som fel mottagare enligt D1 och Svk1: inga data lämnas ut och ERR E14 används inte, eftersom E14 ska undvikas i möjligaste mån (Beslut 2026-12-05 (E36); U §3.1.3 s.18–19, Bilaga 2 s.133).

## 7. Exempel

Gridex elhandel 11111, Gridex energitjänst 33333, nätföretag 22222, BRP 44444, nätområde TST.

### Exempel A – E73 begär månads-E66 (DDQ)

E66 för november 2026 har inte kommit efter femte vardagen (2026-12-07).

```
UNA:+.? '
UNB+UNOC:3+11111:ZZ+22222:ZZ+261210:0900+GX2612100001++23-DDQ-E66-S++1'
UNH+1+UTILTS:D:02B:UN:E5SE5A'
BGM+E73::260+E73R2612100001+9+AB'
DTM+137:202612100900:203'
DTM+735:?+0100:406'
MKS+23+E02::260'
NAD+MS+11111:SVK:260'
NAD+MR+22222:SVK:260'
NAD+DDQ'
IDE+24+GXR2612100001'
LOC+172+735999000000000037::9'
LOC+239+TST:SVK:260'
LIN+++8716867000030:::9'
DTM+324:202611010000202612010000:719'
STS+7++E88::260'
RFF+E66'
CCI+++E12::260'
CAV+E17::260'
UNT+18+1'
UNZ+1+GX2612100001'
```

### Exempel B – E73 begär två dygn E66-T (DGI)

Två transaktioner, ett dygn var, samma typ och klass.

```
UNA:+.? '
UNB+UNOC:3+33333:ZZ+22222:ZZ+261210:0905+GX2612100002++23-DGI-E66-T++1'
UNH+1+UTILTS:D:02B:UN:E5SE5A'
BGM+E73::260+E73R2612100002+9+AB'
DTM+137:202612100905:203'
DTM+735:?+0100:406'
MKS+23+E02::260'
NAD+MS+33333:SVK:260'
NAD+MR+22222:SVK:260'
NAD+DGI'
IDE+24+GXR2612100002'
LOC+172+735999000000000020::9'
LOC+239+TST:SVK:260'
LIN+++8716867000030:::9'
DTM+324:202612020000202612030000:719'
STS+7++E23::260'
RFF+E66'
CCI+++E12::260'
CAV+E17::260'
IDE+24+GXR2612100003'
LOC+172+735999000000000020::9'
LOC+239+TST:SVK:260'
LIN+++8716867000030:::9'
DTM+324:202612030000202612040000:719'
STS+7++E23::260'
RFF+E66'
CCI+++E12::260'
CAV+E17::260'
UNT+27+1'
UNZ+1+GX2612100002'
```

### Exempel C – E73 begär S02

Ingen S02 kom före sista sänddag 2026-12-29 för övertagande 2027-01-01.

```
UNA:+.? '
UNB+UNOC:3+11111:ZZ+22222:ZZ+261230:0800+GX2612300001++23-DDQ-S02-S++1'
UNH+1+UTILTS:D:02B:UN:E5SE5A'
BGM+E73::260+E73R2612300001+9+AB'
DTM+137:202612300800:203'
DTM+735:?+0100:406'
MKS+23+E04::260'
NAD+MS+11111:SVK:260'
NAD+MR+22222:SVK:260'
NAD+DDQ'
IDE+24+GXR2612300001'
LOC+172+735999000000000013::9'
LOC+239+TST:SVK:260'
LIN+++8716867000030:::9'
DTM+324:202701010000202801010000:719'
STS+7++Z01:SVK:260'
RFF+S02'
CCI+++E12::260'
CAV+E17::260'
UNT+18+1'
UNZ+1+GX2612300001'
```

### Exempel D – E74 begär E31 L917

Slutliga andelstal för november 2026 saknas 2027-02-01.

```
UNA:+.? '
UNB+UNOC:3+11111:ZZ+22222:ZZ+270202:0800+GX2702020001++23-DDQ-E31-S++1'
UNH+1+UTILTS:D:02B:UN:E5SE5A'
BGM+E74::260+E74R2702020001+9+AB'
DTM+137:202702020800:203'
DTM+735:?+0100:406'
MKS+23+E02::260'
NAD+MS+11111:SVK:260'
NAD+MR+22222:SVK:260'
NAD+DDQ'
IDE+24+GXR2702020001'
LOC+239+TST:SVK:260'
NAD+DDK+44444:SVK:260'
NAD+DDQ+11111:SVK:260'
PIA+1+Z04:PC:SVK:260+U85:PT:SVK:260+Z06:OT:SVK:260+Z58:LOD:SVK:260+Z04:BAP:SVK:260'
DTM+324:202611010000202612010000:719'
STS+7++E43::260'
RFF+E31'
CCI+++E02::260'
CAV+E01::260'
CCI+++E12::260'
CAV+E17::260'
UNT+21+1'
UNZ+1+GX2702020001'
```

### Exempel E – E74 begär S03 L915

Preliminära andelstal för januari 2027 saknas den 25 december.

```
UNA:+.? '
UNB+UNOC:3+11111:ZZ+22222:ZZ+261228:0800+GX2612280001++23-DDQ-S03-S++1'
UNH+1+UTILTS:D:02B:UN:E5SE5A'
BGM+E74::260+E74R2612280001+9+AB'
DTM+137:202612280800:203'
DTM+735:?+0100:406'
MKS+23+E04::260'
NAD+MS+11111:SVK:260'
NAD+MR+22222:SVK:260'
NAD+DDQ'
IDE+24+GXR2612280001'
LOC+239+TST:SVK:260'
NAD+DDK+44444:SVK:260'
NAD+DDQ+11111:SVK:260'
PIA+1+Z04:PC:SVK:260+U82:PT:SVK:260+Z06:OT:SVK:260+Z58:LOD:SVK:260+Z01:BAP:SVK:260'
DTM+324:202701010000202702010000:719'
STS+7++Z01:SVK:260'
RFF+S03'
CCI+++E02::260'
CAV+E01::260'
CCI+++E12::260'
CAV+E17::260'
UNT+21+1'
UNZ+1+GX2612280001'
```

### Negativt exempel – ERR E16 på exempel A (mottaget från nätföretaget)

Nätföretaget anser att Gridex inte var leverantör för anläggningen i november. ERR återger BPI, skede, 509 (DDQ), anläggning, nätområde, period och orsak från begäran.

```
UNA:+.? '
UNB+UNOC:3+22222:ZZ+11111:ZZ+261210:0915+UT2612100901++23-DDQ-E66-S++1'
UNH+1+UTILTS:D:02B:UN:E5SE5A'
BGM+ERR::260+ERR2612100001+9+AB'
DTM+137:202612100915:203'
DTM+735:?+0100:406'
MKS+23+E02::260'
NAD+MS+22222:SVK:260'
NAD+MR+11111:SVK:260'
NAD+DDQ'
IDE+24+T2612100901'
LOC+172+735999000000000037::9'
LOC+239+TST:SVK:260'
DTM+324:202611010000202612010000:719'
STS+7++E88::260'
STS+E01::260+41+E16::260'
RFF+TN:GXR2612100001'
RFF+E73:E73R2612100001'
UNT+17+1'
UNZ+1+UT2612100901'
```

## 8. Öppna frågor och beslut

Status följer [BESLUT.md](BESLUT.md).

| Fråga | Regel / tills vidare | ID |
|---|---|---|
| Vilka nätföretag har överenskommelse om E73/E74 | Beslut 2026-12-05 (1a5): stöd byggs och testas; skarp sändning bara där överenskommelsen med nätägaren är dokumenterad per bolag, roll, motpart, flöde och giltighet. Öppen fråga till ägaren: dokumentera befintliga överenskommelser | 1a5, D15 |
| Svarsform när begärd serie helt saknas hos nätet | Ingen gissad kod. Gridex väntar på datasvar eller kontakt; ingen automatisk ny begäran | v52 UTILTS-REQUEST-WHOLE-MISSING |
| Gridex tar emot E73/E74 | Beslut 2026-12-05 (E36): alltid fel mottagare (D1, Svk1); inga data, ingen E14. DDQ/DGI sänder E73/E74 men är aldrig mottagare av dem | E36, 1a5 |
| Svarsfrist för datasvar | Beslut 2026-12-05 (E40): larm vid avtalad tid; annars intern påminnelse efter fem vardagar | E40 |
| ERR på egen E73/E74 | Beslut 2026-12-05 (E41): handläggning, ingen automatisk omsändning | E41 |
