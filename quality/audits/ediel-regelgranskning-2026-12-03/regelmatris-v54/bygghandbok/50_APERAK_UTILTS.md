Källa: regelmatris v52 (SHA-256 a65892201fd983d3…), flikar Meddelanden och undertyper (rad 63), Fält per meddelande (UTILTS-APERAK rad 2177–2193), APERAK fält (AP-UTILTS-A311…A505), Segmentstruktur (U-S-112-06…U-S-120-06), EDIFACT-kuvert (ENV-UNH-UTILTS-APERAK), Kvittenskoder UTILTS objekt (V33-AC-CODE-312/313/100/41/42), Fältkontroller UTILTS objekt (UTILTS-V33-B1-*), Svenska processer för UTILTS (UTILTS-REQUEST-ACK).

# 50 APERAK på UTILTS

Gemensamma regler står i 40. ERR står i 47.

## 1. Syfte och roll

| Egenskap | Värde |
|---|---|
| Innehåll | Kvittens på anvisningsnivå för ett mottaget UTILTS-meddelande (även ERR och Request) |
| Avsändare | Mottagaren av originalet |
| Mottagare | Originalets juridiska avsändare |
| Gridex roll | Sänder på varje mottaget UTILTS. Tar emot på egna S07, E73, E74 och ERR |
| UNH | `UNH+<n>+APERAK:D:04A:UN:E5SE5A'` |
| BPI | Originalets UNB/0026 (A311) |
| BGM | `BGM+312+<dok-id>+9'` positivt, `BGM+313+<dok-id>+9'` negativt. Ingen 4343 |
| ebIX-term | Positivt = Acknowledgement of acceptance; negativt = Model error report (U §3.4 s.29) |
| Giltighet | UTILTS 25-A-5 från 2026-10-01 |
| v52 | Meddelanden och undertyper rad 63; AP-UTILTS-* |

Positivt APERAK betyder att transaktionen tagits emot och lagrats i mottagarens applikation (U §5.2 s.107).

## 2. Regler

| Regel | Källa | v52 |
|---|---|---|
| Varje transaktion kvitteras. Fel i huvudet före första transaktionen ger ett negativt APERAK för hela meddelandet | U §5.2 s.106 | V33-AC-CODE-313 |
| Ett APERAK innehåller antingen bara godkända (312) eller bara avvisade (313) transaktioner | U §5.2 s.107 | AP-UTILTS-A202 |
| I positivt APERAK har alla transaktioner ERC 100; i negativt har alla en felkod | U §5.2 s.106 | V33-AC-CODE-100 |
| Ett APERAK får gälla alla, några eller en transaktion. Rekommendation: ett positivt och ett negativt APERAK per original | U §4 s.101, §5.2 s.106 | UTILTS-REQUEST-ACK |
| Inom 30 minuter från att originalet är mottagaren tillhanda | U §4 s.102; T §2 s.11 | UTILTS-REQUEST-ACK |
| APERAK sänds även om originalet har 4343 = NA eller saknar 4343; negativa alltid | U §4 s.102–103 | U-F-054-1-04 |
| APERAK besvaras inte med APERAK. CONTRL sänds på APERAK | U §4 s.103, §5.2 s.107 | – |
| APERAK sänds även på ERR | U §4 s.103 | – |
| Anvisningskontrollen görs först på huvudet, sedan per transaktion. Felaktiga transaktioner går inte vidare till funktionskontrollen | U §5.2 s.106, Bilaga 1 s.121 | UTILTS-V33-B1-41/42 |
| Transaktioner som kommer i fel ordning avvisas inte | U §5.2 s.107 | – |
| Rättelse i aviseringsfallet ger positivt APERAK även om aviseringen inte kommit | U §3.6.6 s.37, §5.2 s.107 | UTILTS-E66-CORRECTION-NOTICE |

## 3. Kvittensflöde

| Steg | Tid | Kommentar |
|---|---|---|
| Mottagarens CONTRL på originalet | normalt 3 min, senast 30 min | |
| APERAK (och ERR) | inom 30 min | |
| Originalavsändarens CONTRL på APERAK | normalt 3 min | APERAK får ingen APERAK |

Gridex som mottagare av APERAK larmar när: CONTRL saknas efter 30 min; någon egen IDE saknar APERAK eller ERR efter 30 min; negativt APERAK kommer (fält och text visas för handläggare).

## 4. Uppbyggnad

Svensk tillämpning (U §5.4 s.110, §5.5 s.111–120; v52 Segmentstruktur rad 176–190):

| Nr | Segment | Grupp | Status | Max | Fält | Form |
|---|---|---|---|---|---|---|
| 1 | UNA | – | M | 1 | – | `UNA:+.? '` |
| 2 | UNB | – | M | 1 | A311 | `UNB+UNOC:3+<oss>:ZZ+<dem>:ZZ+YYMMDD:HHMM+<ref>++<originalets BPI>++1'` |
| 3 | UNH | – | M | 1 | A312 | `UNH+<n>+APERAK:D:04A:UN:E5SE5A'` |
| 4 | BGM | – | M | 1 | A202, A203, A204 | `BGM+312+<dok-id>+9'` / `BGM+313+<dok-id>+9'` |
| 5 | DTM | – | R | 1 | A205 | `DTM+137:CCYYMMDDHHMM:203'` |
| 6 | DTM | – | R | 1 | A206 | `DTM+735:?+0100:406'` |
| 7 | DOC | SG1 | D | 1 | A503, A504 | `DOC+<typ>:<SVK om S01–S07>:260+<originalets BGM/1004>'` |
| 8 | NAD | SG3 | R | 1 | A207 | `NAD+MS+<oss>:SVK:260'` |
| 9 | NAD | SG3 | R | 1 | A208 | `NAD+MR+<dem>:SVK:260'` |
| 10 | NAD | SG3 | D | 1 | A509 | `NAD+<originalets 509>'` |
| 11 | ERC | SG4 | M | 99999 (grupper) | A902 | `ERC+100::260'` / `ERC+41::260'` / `ERC+42::260'` |
| 12 | FTX | SG4 | R | 1 | A904, A905 | se avsnitt 5 |
| 13 | RFF | SG4/SG5 | M | 1 | A906 | `RFF+DM:<eget löpnr>'` |
| 14 | RFF | SG4/SG5 | D | 1 | A505 | `RFF+ACW:<originalets IDE>'` |
| 15 | UNT | – | M | 1 | – | `UNT+<antal>+<n>'` |
| 16 | UNZ | – | M | 1 | – | `UNZ+1+<ref>'` |

En SG4 (ERC, FTX, RFF+DM, RFF+ACW) per kvitterad transaktion i positivt APERAK och per fel i negativt APERAK. Två fel i samma transaktion ger två SG4 med samma ACW och olika DM (U §5.2 figur 28 s.107). Ingen MKS, CNT eller FTX på huvudnivå.

## 5. Element för element

| Segment/element | Fält | Format | Värde | Regel | v52 |
|---|---|---|---|---|---|
| UNB/0026 | A311 | an..14 | originalets BPI | Återge mottaget värde; gissa aldrig ett saknat | AP-UTILTS-A311 |
| UNH/S009 | A312 | | APERAK:D:04A:UN:E5SE5A | Vid fel version i originalet: negativt APERAK, 42/312 | AP-UTILTS-A312 |
| BGM/C002/1001 | A202 | an..3 | 312 eller 313 | 1131, 3055 och 1000 utelämnas | AP-UTILTS-A202 |
| BGM/C106/1004 | A203 | an..35 | eget id | Unikt över tid för alla Gridex APERAK-applikationer | AP-UTILTS-A203 |
| BGM/1225 | A204 | an..3 | 9 | | AP-UTILTS-A204 |
| BGM/4343 | – | – | – | Sänds inte | AP-UTILTS-A204 |
| DTM+137/2380 | A205 | 203 | skapandetid | | AP-UTILTS-A205 |
| DTM+735/2380 | A206 | 406 | `?+0100` | | AP-UTILTS-A206 |
| DOC/C002/1001 | A503 | an..3 | originalets BGM/1001 | Om det finns i originalet | AP-UTILTS-A503 |
| DOC/C002/1131 | – | an..17 | SVK | Bara för S01–S07 | U §5.5 s.115 |
| DOC/C002/3055 | – | an..3 | 260 | | |
| DOC/C503/1004 | A504 | an..35 | originalets BGM/1004 | Om det finns. DOC utelämnas om varken A503 eller A504 finns | AP-UTILTS-A504 |
| NAD+MS/C082 | A207 | an..35 | vårt Ediel-id, SVK, 260 | GLN (9) eller EIC (305) om originalet använde det | AP-UTILTS-A207 |
| NAD+MR/C082 | A208 | an..35 | originalets juridiska avsändare | Ombud bara i UNB | AP-UTILTS-A208 |
| NAD/3035 | A509 | an..3 | originalets 509 | Om fältet finns i originalet; ingen C082 | AP-UTILTS-A509 |
| ERC/C901/9321 | A902 | an..8 | 100, 41, 42 | 3055 = 260 | AP-UTILTS-A902 |
| FTX/4451 | – | an..3 | AAO | | |
| FTX/C107/4441 | A904 | an..17 | fältnummer | Obligatoriskt när A902 ≠ 100 | AP-UTILTS-A904 |
| FTX/C107/3055 | – | an..3 | 260 | Bara med 4441 | |
| FTX/C108/4440 | A905 | an..512 | fast text | Se nedan | AP-UTILTS-A905 |
| RFF+DM/1154 | A906 | an..70 | eget löpnummer | Unikt inom APERAK-meddelandet | AP-UTILTS-A906 |
| RFF+ACW/1154 | A505 | an..70 | originalets IDE/7402 | Alltid i positivt; inte vid huvudfel | AP-UTILTS-A505 |

Fasta texter i A905 (U §5.5 s.118):

| A902 | FTX | Text |
|---|---|---|
| 100 | `FTX+AAO+++OK'` | `OK` |
| 41 | `FTX+AAO++<fält>::260+MANDATORY FIELD MISSING'` | `MANDATORY FIELD MISSING` |
| 42 | `FTX+AAO++<fält>::260+INCORRECT DATA <innehåll>'` | `INCORRECT DATA ` följt av det felaktiga fältets innehåll, t.ex. `INCORRECT DATA BY` |

Tecken i det återgivna innehållet släpps med `?` (t.ex. `INCORRECT DATA ?+0200`).

Fältnummer i A904 (U Bilaga 1 s.121):
- Fältnumret ur U §3.7 (t.ex. 209, 245, 509, 511a). Kursiverade nummer i Bilaga 1 (kodlisteansvarig m.m.) pekas ut som felet på det fältnumret.
- "om möjligt": saknas fältnummer anges segment/dataelement, högst 17 tecken, utan sammansatta element, t.ex. `DTM/2005` eller `SG5/DTM+324/2005`.
- Enhet: `264` i FTX+AAO/C107/4441 (testsystemet förväntar 264 när enhet saknas i S02); `264a` finns bara i exempelsamlingarna. Gridex sänder 264 och tar emot båda (Enligt källa (Svk23); TGT 6.0.6 U1.2.1 s.83).

## 6. Huvudfel mot transaktionsfel

| | Huvudfel | Transaktionsfel |
|---|---|---|
| Fält | 311, 312, 202, 203, 204, 313, 205, 206, 501, 502, 207, 208, 509 | Allt från IDE (505) och nedåt |
| Utfall | Ett negativt APERAK för hela meddelandet, inga fler kontroller | Negativt APERAK för den transaktionen; övriga fortsätter |
| A505 (ACW) | Utelämnas | Originalets IDE |
| DOC | Om originalets BGM/1001 och 1004 kan läsas | Ja |
| Funktionskontroll | Görs inte | Görs för transaktioner utan anvisningsfel |
| v52 | V33-AC-CODE-313, AP-UTILTS-A505 | UTILTS-V33-B1-41/42 |

Anvisningskontroller i huvudet (U Bilaga 1 s.121–123):

| Fält | Giltigt | Kod vid fel |
|---|---|---|
| 311 | BPI enligt U §3.7 för typ och roll | 42 |
| 312 | E5SE5A (aktuell och föregående i två veckor) | 42 |
| 202 | E30, E31, E66, E72, E73, E74, S01–S07, ERR; 1131 SVK om S01–S07; 3055 260 | 41/42 |
| 203 | Ej blankt; unikt över tid. Nytt kuvert med återanvänt dokument-id från samma avsändare: 42/203 för hela meddelandet utan transaktionskontroller (D12) | 41/42 |
| 204 | 5, 9 | 42 |
| 313 | AB, NA (saknat fält avvisas inte, T §2.2 s.18; Beslut 2026-12-05 (Svk4, UTILTS), U §3.9 s. 72) | 42 |
| 205 | 203-format, ej framtid; 2005 = 137 | 41/42 |
| 206 | +0100 (annan offset från utländsk avsändare tillåten); 2379 = 406 | 42 |
| 501 | 23, 27 | 42 |
| 502 | E02, E03, E04; 3055 260 | 42 |
| 207, 208 | Femsiffrigt Ediel-id med SVK/260, eller 9/305 med kontrollsiffra | 41/42 |
| 509 | DDK, DDQ, DDX, DEA, DEC, DER, DGG, DGI, EZ, MDR, PQ. Saknas: 41/509 utan RFF+ACW. Ogiltig kod: 42/509 med citat, A509 utelämnas (E38). Giltig men oförenlig med 311: se Svk24 | 41/42 |

Anvisningskontroller per transaktion: se Bilaga 1-tabellen i 41 avsnitt 6 och typfilerna 42–45. Sammanfattat (U Bilaga 1 s.123–129):

| Fält | Giltigt |
|---|---|
| 505 | IDE 7495 = 24; ej blankt; unikt över tid. Nytt kuvert och nytt dokument-id med återanvänt 505: 42/505 för den transaktionen (D12) |
| 209, 533 | LOC 172/175; ej blankt; 3055 9 eller 89; GS1-kontrollsiffra vid 9 |
| 260a/b/c | LOC 239/232/233; tre tecken; SVK; 260 |
| 262, 510, 524, 525, 526 | NAD DDK/DDQ/BY/SE/EZ; femsiffrigt Ediel-id; SVK; 260 |
| 506 | Bilaga 1:s produktlista; 3055 = 9 |
| 511a–e | PIA 4347 = 1; ej blanka; PC, PT, OT, LOD, BAP; SVK; 260 |
| 245 | 719; ej framtid utom S02, S03, S04 |
| 508 | 1 med 801/802/804; 15 eller 60 med 806 |
| 512, 532 | 203; ej framtid |
| 223 | E03, E20, E23, E24, E25, E43, E44, E64, E67, E77, E88, Z01; SVK om Z01; 260 |
| 528, 531 | E01/260; 41; Bilaga 1:s orsakslista |
| 264 | AAZ; enhetslistan |
| 503, 504, 529 | typlistan; ej blankt om ERR; TN |
| 226 | ingen kontroll |
| 254, 513, 507a | CCI E02/E12/Z01; CAV E01/E02, E17–E20, heltal ≥ 0 |
| 514 | ej blankt |
| 224, 527 | MG/SE (kontrollsiffra vid SE); AES ej blankt |
| 522, 269a, 523, 269b | numeriskt; tre bokstäver; CAL; 2 |
| 515, 516, 517, 521 | QTY 135/136/220/42 (194/195 i listan); numeriskt eller NULL |
| 530a, 530b | 597; 203; ej framtid |
| 520 | STS 8; 21, 46, 56, 113, 125 |
| 259, 309, 507b | CCI E07/E22/Z01; CAV E12, E26/E27/E28, heltal ≥ 0 |

Ett giltigt men otillämpligt värde (t.ex. 125 i E66) ger inte APERAK; det prövas i funktionskontrollen där en sådan finns, annars ingen avvisning (v52 UTILTS-V33-B1-QUALITY).

## 7. Gridex som mottagare av APERAK

| Kontroll | Åtgärd |
|---|---|
| DOC/1004 = eget BGM/1004 för ett sänt original | Annars larm "okänd kvittens", ingen statusändring |
| Varje ACW = egen IDE i det originalet | Okänd ACW larmas |
| 312 | Markera transaktionerna levererade |
| 313 med ACW | Markera transaktionen avvisad med A904/A905 |
| 313 utan ACW | Hela originalet avvisat |
| Alla egna IDE kvitterade inom 30 min (APERAK eller ERR) | Annars larm |

Ett mottaget APERAK som självt är felaktigt besvaras bara med CONTRL, aldrig med APERAK.

## 8. Exempel

Gridex elhandel 11111 kvitterar E66 från nätföretag 22222.

### Positivt APERAK – en godkänd transaktion

```
UNA:+.? '
UNB+UNOC:3+11111:ZZ+22222:ZZ+261207:0815+GX2612070815++23-DDQ-E66-S++1'
UNH+1+APERAK:D:04A:UN:E5SE5A'
BGM+312+GXA2612070001+9'
DTM+137:202612070815:203'
DTM+735:?+0100:406'
DOC+E66::260+E66S2612070001'
NAD+MS+11111:SVK:260'
NAD+MR+22222:SVK:260'
NAD+DDQ'
ERC+100::260'
FTX+AAO+++OK'
RFF+DM:1'
RFF+ACW:T2612070001'
UNT+13+1'
UNZ+1+GX2612070815'
```

### Negativt APERAK – transaktionsfel

Transaktion T2612070011 saknar anläggningsid (41/209) och har upplösning 30:806 (42/508). Transaktion T2612070012 har kvalitetskod 99 (42/520). Tre SG4, två med samma ACW. UNH-referensen 7 visar att UNH/0062 är fritt så länge UNT bär samma.

```
UNA:+.? '
UNB+UNOC:3+11111:ZZ+22222:ZZ+261207:0816+GX2612070816++23-DDQ-E66-S++1'
UNH+7+APERAK:D:04A:UN:E5SE5A'
BGM+313+GXA2612070002+9'
DTM+137:202612070816:203'
DTM+735:?+0100:406'
DOC+E66::260+E66S2612070002'
NAD+MS+11111:SVK:260'
NAD+MR+22222:SVK:260'
NAD+DDQ'
ERC+41::260'
FTX+AAO++209::260+MANDATORY FIELD MISSING'
RFF+DM:1'
RFF+ACW:T2612070011'
ERC+42::260'
FTX+AAO++508::260+INCORRECT DATA 30'
RFF+DM:2'
RFF+ACW:T2612070011'
ERC+42::260'
FTX+AAO++520::260+INCORRECT DATA 99'
RFF+DM:3'
RFF+ACW:T2612070012'
UNT+21+7'
UNZ+1+GX2612070816'
```

### Negativt APERAK – huvudfel, roll stämmer inte med BPI

E66 har BPI 23-DDQ-E66-T men `NAD+DGI'`. Korskontrollen 311 mot 509 är uttrycklig i T §5.2.3; vilket fält som ska anges är Öppen fråga (Svk24, till Svenska kraftnät; lucklistan L-Svk24). Tills vidare: ingen affärseffekt, hela meddelandet avvisas med 42/509 (härledd); ingen ACW. A509 återger originalets roll, eftersom koden är giltig.

```
UNA:+.? '
UNB+UNOC:3+11111:ZZ+22222:ZZ+261207:0817+GX2612070817++23-DDQ-E66-T++1'
UNH+1+APERAK:D:04A:UN:E5SE5A'
BGM+313+GXA2612070003+9'
DTM+137:202612070817:203'
DTM+735:?+0100:406'
DOC+E66::260+E66T2612070003'
NAD+MS+11111:SVK:260'
NAD+MR+22222:SVK:260'
NAD+DGI'
ERC+42::260'
FTX+AAO++509::260+INCORRECT DATA DGI'
RFF+DM:1'
UNT+12+1'
UNZ+1+GX2612070817'
```

### Negativt APERAK – huvudfel, fel version

Originalet har `UTILTS:D:02B:UN:E5SE4B`. Hela meddelandet avvisas med 42/312. APERAK:ets egen UNH bär förväntad version E5SE5A.

```
UNA:+.? '
UNB+UNOC:3+11111:ZZ+22222:ZZ+261207:0818+GX2612070818++23-DDQ-E66-S++1'
UNH+1+APERAK:D:04A:UN:E5SE5A'
BGM+313+GXA2612070004+9'
DTM+137:202612070818:203'
DTM+735:?+0100:406'
DOC+E66::260+E66S2612070004'
NAD+MS+11111:SVK:260'
NAD+MR+22222:SVK:260'
NAD+DDQ'
ERC+42::260'
FTX+AAO++312::260+INCORRECT DATA E5SE4B'
RFF+DM:1'
UNT+12+1'
UNZ+1+GX2612070818'
```

## 9. Öppna frågor och beslut

Status följer [BESLUT.md](BESLUT.md).

| Fråga | Regel / tills vidare | ID |
|---|---|---|
| Fältnummer för enhet | Enligt källa (Svk23): sänd 264; ta emot 264 och 264a | Svk23 |
| BPI (311) och 509 motsäger varandra | Öppen fråga (Svk24, till Svenska kraftnät; lucklistan L-Svk24). Tills vidare: 313/42/509 för hela meddelandet, ingen affärseffekt | Svk24 |
| Saknad 509 | 313/41/509 utan RFF+ACW (aggregatexempel 4 s. 37) | Svk24 |
| A311 när UNB/0026 saknas | Inget gissat värde; svaret obestämt, handläggning | v52 AP-UTILTS-A311 |
| Negativt huvudfel när juridisk avsändare inte kan fastställas | Ingen affärskvittens; avvisning dokumenteras, CONTRL hålls separat | v52 AP-UTILTS-A207/A208 |
| Otillåten rollkod (t.ex. BY) i 509 | Beslut 2026-12-05 (E38): 313/42/509 `INCORRECT DATA BY`; felvärdet återges bara som tillåtet citat, A509 utelämnas så att ett ogiltigt kodvärde aldrig står i svarshuvudet | E38 |
| Utbyte med flera UNH eller flera NAD+MR | CONTRL: 0083=1 när UNZ-räknaren stämmer och 0083=4 när den inte stämmer (beslutat, T §2.1.2 s. 13). Öppen fråga (Svk22, till Svenska kraftnät: applikationsutfallet; lucklistan L-Svk22). Tills vidare: ingen import, larm och handläggning; ett ERR refererar högst ett original (U §3.4 s. 29) | Svk22 |
| Återanvänt 203 eller 505 | Beslut 2026-12-05 (D12): 313/42/203 för hela meddelandet respektive 313/42/505 för transaktionen (se 96, VF-10) | D12 |
| Kvittensbegäran i UTILTS | Beslut 2026-12-05 (Svk4, UTILTS), U §3.9 s.72: Gridex sänder 1225 = 9 och 4343 = AB i UTILTS och tar emot 5 respektive NA utan avvisning; saknad 4343 avvisas inte och kvittens sänds (T §2.2 s. 18). Brevfrågan Svk4 gäller bara PRODAT | Svk4 |
