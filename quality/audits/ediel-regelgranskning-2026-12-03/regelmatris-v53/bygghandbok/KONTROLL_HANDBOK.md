Källa: kontrollens fynd `hbkontroll/fynd.tsv` (111 rader) och `hbkontroll/rapport.md`; regelmatris v52 (v52d); P 26.A rev 4, P 27.A rev 1, U 25.A rev 5, EIFS 2025:1, Elmarknadshandboken 26B, tidsserieproduktlistan 2026-09-28. Läge 2026-12-05.

# Kontroll av bygghandboken efter rättelserna

## 1. Exempelkontroll (sista körningen)

Skript: `v52work/hbfix/check_hb.py` (läser alla `hb/*.md`). Det använder `order.py` för sändordningen. Kommando: `python3 check_hb.py ../hb`. Utfallet sparas i `hbfix/check_out.json`.

| Kontroll | Omfång | Utfall |
|---|---|---|
| UNT-räknare (UNH t.o.m. UNT) och UNT/0062 = UNH/0062 | 108 meddelanden | 0 fel |
| UNZ-räknare och UNZ/0020 = UNB/0020 | 108 utbyten | 0 fel |
| UNA = `UNA:+.? '` | 108 utbyten | 0 fel |
| UNOC:3: UNB/S001 = `UNOC:3`, inga tecken utanför ISO 8859-1, släpptecknet `?` bara före `: + ' ?` | 3 197 segment | 0 fel |
| Kontrollsiffror: GSRN (GS1 mod 10, syntetiskt prefix 735999), person- och organisationsnummer (Luhn), RFF+XA | 102 GSRN, 41 pnr/orgnr | 0 fel |
| Ediel-id finns i README-tabellen (11111, 22222, 33333, 44444, 55555, testmotparter 91100/91109/92xxx) | 470 förekomster | 0 fel |
| Rollkontroll: UNB-paret stämmer med BPI (DDQ = 11111+22222, DGI = 33333+22222, S05/S07 = 11111+44444); NAD+FR/DO, NAD+MS/MR och UCI ingår i UNB-paret; NAD+Z02/DDK = 44444/55555 | alla utbyten | 0 fel |
| Riktning: Z02, Z04, Z05, Z06, Z10, Z14, Z15, E66, S02, S03 och E31 sänds av nätet 22222. Z01, Z03, Z08, Z09, Z13, Z18, E73, E74 och S07 sänds av Gridex 11111/33333. S05 sänds av BRP 44444 | alla meddelanden | 0 fel |
| Sändordning i PRODAT SG8 enligt 10 §7 (SG14, SG16, SG17, gruppordning LIN-DTM-FTX-QTY-SG14-SG16-SG17) | alla PRODAT-exempel i 00, 01, 10–24, 30, 99 | 0 avvikelser |
| DTM+178 i PRODAT-APERAK som Gridex sänder | 12 APERAK (13, 14, 15, 18, 21 ×2, 22 ×2, 30 ×4) | alla har DTM+178 |
| Referenser mellan exempel (information) | RFF+ACW mot BGM, UCI mot UNB | 14 hänvisningar till originalmeddelanden som inte finns som eget exempel (16, 17, 18, 21 §7.6, 22 §7.6, 30 ×3, 99, 01 ×5). Avsiktligt; inget fel |

Kontroll av själva skriptet:
* Körd mot handboken före rättelserna (`hbfix/hb_orig_backup`) gav skriptet 86 träffar: 59 id-roll, 15 id-riktning (UTILTS och DGI), 8 sändordning och 4 DTM+178. Det är just de motsägelser som kontrollen rapporterade.
* Mutationstest på en kopia av 21_Z14: ändrad UNT-räknare, UNZ-räknare, GSRN-kontrollsiffra och UNOA i stället för UNOC. Alla fyra fångades.

Övriga maskinella kontroller (kontrollens egna verktyg, oförändrade):
* `hbkontroll/tools/eifspg.py` (EIFS-sidor mot sidbrytningarna i EIFS 2025:1, 95 paragrafer): 0 avvikelser (före rättelsen 3, alla i 41_E66).
* `hbkontroll/tools/ids2.py` (v52-ID mot alla 1 018 flikar): ENV-UNA/UNB/UNZ och V34-DATUM är borta från listan. Inga nya saknade ID har tillkommit. Kvar finns bara prefixformer som fanns redan före rättelsen och som kontrollen inte rapporterade: `U-F-054-1-04` m.fl. utan `/meddelande`, `EIFS-D-11-05`, `S07-S`. Alla ENV-ID i handboken finns i v52, eller står som uttryckligt jokertecken (`ENV-UNB-*`, `ENV-UNB-S001-*`).

## 2. Hur varje fynd hanterades

### 2.1 FEL, MOTSÄGELSE och OSÄKER (21 rader)

| fynd.tsv-rad | Typ | Fynd | Hantering |
|---|---|---|---|
| 2 | FEL | 40: ENV-UNA/UNB/UNZ finns inte som ID | Rättat: `ENV-UNA-1…6`, `ENV-UNB-*` (fält 311 = `ENV-UNB-0026`), `ENV-UNZ-0036, ENV-UNZ-0020`. Dessutom `ENV-UNB-S004` på rad 277 → `ENV-UNB-S004-0017, ENV-UNB-S004-0019`. |
| 3 | OSÄKER | 43/44: V34-DATUM utan suffix | Rättat till `V34-DATUM-1…3` (flik Datumprov UTILTS aggregat, rad 7–9; varje rad är ett datumprov för alla frister). |
| 4 | MOTSÄGELSE | 21: D→R odefinierad | README §2.3 har fått en egen rad för `D→R`: tryckt D, villkoret alltid uppfyllt i undertypen, sänds alltid, saknat fält ger ERC 41. Raden stämmer med v52 PRODAT per undertyp ("R · Obligatoriskt") och med Fält för Z13 och Z14 ("D→R"). |
| 5 | OSÄKER | 21: Z14VH 321 D, v52 oenig | Avgjort mot P26 §2.2 och bilaga 4 (se 3). Handboken: VH = `D→R`, ny kontrollrad 41/321 (`PF-Z14VH-321`). v52 rättas i `andringar5/G6_01.tsv`; avvikelsen står i `avvikelser_H5.tsv` (H5-01). |
| 6 | MOTSÄGELSE | 12–18: 33333 som BRP | Rättat: NAD+Z02 och "balansansvarig" → 44444 i 10, 12–16 och 18. I 17: gällande BRP 44444, ny BRP 55555. |
| 7 | MOTSÄGELSE | 20 (och 21–23): DGI sänder från 11111 | Rättat: Gridex DGI = 33333 i UNB, NAD+FR/DO, UCI och prosa i 20–23. |
| 8 | FEL | 41: EIFS 12:8 s. 29 | Rättat till s. 30 (två rader). |
| 9 | FEL | 41: EIFS 12:10 s. 30 | Rättat till s. 31. |
| 10 | OSÄKER | 41: "upp till tre år" till EIFS 12:9 | Rättat. Golvet "minst de föregående tre åren, eller från avtalsstart om den perioden är kortare" anges med källa EIFS 12 kap. 9 § andra st. s. 31. Taket "högst tre år bakåt" anges med källa H §11.3 s. 201. |
| 11 | OSÄKER | 95 rad 38: 10 vardagar till E 3:4 | Rättat: fristen anges med källa H §10.2.1 s. 194. E 3 kap. 4 § s. 6 står kvar bara för avläsningen på bytesdagen. |
| 12 | OSÄKER | 95 rad 11 och 12 §2: 14 dagar/14 månader till E 10:1 | Rättat i båda filerna. Värdena anges med källa H §10.2.1 s. 192 och P bilaga 4 s. 123. E 10 kap. 1 § s. 18–19 står kvar bara för "omedelbart" och uttryckligen "anger ingen dagsfrist". |
| 13 | MOTSÄGELSE | 95: räkneregeln Minuter mot rad 2 | Räkneregeln skiljer nu två klockor. EIFS-kvittensen (rad 3) räknas från tillhandatid. CONTRL-gränsen enligt T (rad 2) räknas från avsändarens sändning. Båda bevakas, och den som går ut först styr larmet. |
| 14 | MOTSÄGELSE | 13/95: helg för Z04L 24 h | En helgregel i 12, 13, 95 och 99: löpande timmar, ingen helgflytt och ingen bryttid. Frågan är öppen i v52 (V46-SV-HELG-OCH-CUT-OFF), så larmet räknas bokstavligt tills besked finns. Se EGNA_BESLUT nr 23. |
| 105 | MOTSÄGELSE | UTILTS-filerna har omvända id | Rättat i 40–47 och 50: 11111 ↔ 22222 (Gridex DDQ = 11111, nät = 22222), i UNB, NAD+MS/MR, UCI och prosa. I 43 är "annat bolag" 55555 i stället för 33333. Räknarna påverkas inte. Exempelkontrollen visar 0 fel i id och riktning. |
| 106 | FEL | 10 §15: 223-listan ofullständig | Kompletterat med Z96: Z14; S17: Z13, Z14, Z15, Z18; S18: Z13, Z14, Z15; från 2027-04-01 i E2SE7A även S19: Z13, Z14, Z15, Z18 (P26 och P27 bilaga 4 s. 124). Listan stämmer nu med 90 §4.2. |
| 107 | MOTSÄGELSE | 10 §7 sändordning ofullständig och inte följd | 10 §7 har nu alla 18 SG14-koder, alla 10 SG16-kvalificerare och alla 4 SG17-roller i v52 Elementstruktur. Exemplen är omordnade: 00 (3 st.), 20 (4), 99 (1). Texten i 20 §7.1 om var Z24 läggs in är rättad. 0 avvikelser i alla exempel. |
| 108 | MOTSÄGELSE | 21/22: DTM+178 saknas i Gridex APERAK | DTM+178 (originalets tillhandatid) är tillagt i alla fyra exemplen. UNT är omräknad: 15 → 16, 11 → 12, 11 → 12 och 11 → 12. |
| 109 | MOTSÄGELSE | README: "åtta avsnitt" | README §2.2 beskriver nu faktisk indelning: 8 avsnitt i 20–23, 41–44, 46, 47, 60; 9 avsnitt i 11–18 och i 30/50; Del A/B i 45; egen indelning i de gemensamma filerna. |
| 110 | OSÄKER | 41: 533 "–" mot v52 D | 533 = D enligt v52 (U-F-054-1-16/E66), med villkoret D10: sänds bara för reglerobjekt, produkterna U1009Q/U1010Q/V1009Q/V1010Q (U4-F-E66-TS-533; U §3.7.2 s. 54). Verifierat mot tidsserieproduktlistan 2026-09-28 (TILL_SVK = J för just de fyra) och U §3.1 s. 32 (Svenska kraftnät tar emot reglerobjekt i rollen EZ). Villkoret uppfylls därför aldrig i E66 till DDQ/DGI. |
| 111 | MOTSÄGELSE | 99/13/95: ankare för Z04L 24 h | En startpunkt i 12, 13, 95 och 99: fristen löper från nätets mottagning, och Gridex bevakar från egen sändtid för Z03L. Samma årsskiftesregel i alla fyra. Se EGNA_BESLUT nr 23. |
| 112 | OSÄKER | 21 §6.1: 222 utan ID och källa | Kompletterat: "Positivt: finns", `PF-Z14V-222`, `P26-E2SE6A-Z14V-222-SG8-1`, P26 Bil. 4 s. 124. |

### 2.2 EGET_BESLUT (90 rader)

Alla 90 rader står i `EGNA_BESLUT.md`, sammanslagna till 51 beslut, plus ett nytt (nr 23, Z04L 24 h). Två omärkta beslut har märkts "eget beslut" i texten: 10 §15 (BGM 27 för 207/208/312) och 12 §9 (en dags marginal).

| fynd.tsv-rad → beslut nr |
|---|
| 15→48, 16→43, 17→48, 18→11, 19→47, 20→11, 21→1, 22→1, 23→1, 24→9, 25→25, 26→1, 27→9, 28→26, 29→26, 30→26, 31→10, 32→28, 33→10, 34→27, 35→9, 36→9, 37→9, 38→49, 39→52, 40→49, 41→39, 42→3, 43→3, 44→39, 45→21, 46→22, 47→22, 48→12, 49→29, 50→21, 51→18, 52→20, 53→18, 54→20, 55→19, 56→39, 57→18, 58→50, 59→10, 60→18, 61→10, 62→12, 63→12, 64→12, 65→6, 66→24, 67→2, 68→2, 69→6, 70→4, 71→5, 72→42, 73→8, 74→51, 75→14, 76→13, 77→35, 78→31, 79→32, 80→33, 81→17, 82→16, 83→16, 84→37, 85→15, 86→15, 87→16, 88→34, 89→40, 90→36, 91→36, 92→40, 93→44, 94→15, 95→7, 96→7, 97→15, 98→14, 99→41, 100→38, 101→30, 102→45, 103→46, 104→2 |

## 3. Z14VH fält 321 – avgörande (uppdrag 2)

* **P 26.A rev 4 §2.2:** tabellraden för fält 321 står på **s. 18** (sidfoten "Sida 18 av 142"). Sidan 19 börjar med fält 508. Uppdraget nämner s. 19, men raden och dess notering står på s. 18, och v52 hänvisar också till s. 18. Raden har Z14 = **D**, med noteringen "Anges i Z13 och Z14 såvida inte rapporteringen avses ske tills vidare. Skickas ej heller i Z14N." §2.6 s. 51 säger detsamma. P 27.A rev 1 är likalydande (§2.2 s. 18, §2.6 s. 50).
* **Bilaga 4 s. 123:** har inget villkor för Z14VH, bara "Får i PRODAT Z13VH ej vara framtida datum".
* **Slutsats:** tryckt D. Villkoret ("inte tills vidare") är alltid uppfyllt för en historikleverans (S18), eftersom perioden alltid är avgränsad. Fältet ska därför alltid sändas: `D→R`. v52 PRODAT per undertyp (PF-Z14VH-321, R) har rätt. v52 Fält för Z13 och Z14 (Tillämpad status D på rad 457, 458, 1167 och 1168) har fel och strider mot flikens egen notation för Z13VH 321 och Z14VH 209/302/508 (D→R).
* **Ändringsfil:** `andringar5/G6_01.tsv`, 4 SET i kolumnen Tillämpad status till `D→R`. Excel-raderna är kontrollerade i `v52d/base.xlsx`. Inga celler överlappar `G5_01–G5_03`.

## 4. Rättelser utöver fynden

* **90 §11 nr 6 och 99 §6 nr 3:** "eget Z18 med den kod tillståndet skapades med" motsade 22, 23 och 24 (Z18S med `S19` och samma F325 från 2027-04-01). Ändrat till den linje som de flesta filerna har.
* **README §1:** EGNA_BESLUT.md, KONTROLL_HANDBOK.md och avvikelser H1–H5 är införda. I §2.5 står nu tabellen med testidentiteter (inklusive 55555 för en andra BRP och ett annat elhandelsföretag) och var varje id används.
* **Kvar att avgöra (ingen ändring gjord):** prefixformerna `U-F-…` utan `/meddelande`, `EIFS-D-11-05` och `S07-S` (se §1). De fanns före rättelsen och omfattas inte av fynden.

## 5. Ändrade och nya filer

Ändrade: README, 00, 10, 12–18, 20–23, 40–47, 50, 90, 95, 99. Nya: `EGNA_BESLUT.md`, `KONTROLL_HANDBOK.md`, `avvikelser_H5.tsv`, `../andringar5/G6_01.tsv`. Kopian före rättelserna finns i `../hbfix/hb_orig_backup/`. Repot är inte ändrat.
