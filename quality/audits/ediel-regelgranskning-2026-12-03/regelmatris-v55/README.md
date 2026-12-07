# Regelmatris v55 (omgång 20)

Omgång 20 är steg 5 i rättningsplanen (`../rattningsplan-2026-12-07/RATTNINGSPLAN.md`). Den rättar matrisfynden M1–M11 (`../jamforelse-main-2137cb87/MATRIS_ANMARKNINGAR.md`) och N01–N22 (`../granskning-main-f7d0e58/GRANSKNING_EGNA_DOKUMENT.md`) i byggmatris v54, och avgör kvittensens version under övergången 2027-04-01–04-14 (D35). Allt är dokumentarbete: ingen produktionskod och ingen sändning.

Versions-id: `regelmatris-v55-omg20-330167fb0a0c`. Alla automatiska kontroller: **OK** (se `KONTROLL_v55.md`).

## Filer

| Fil | Innehåll |
|---|---|
| `regler_v55.jsonl.gz` | Matrisen, en post per rad (49780 rader). Samma fält som v54 plus `utgava`, `ansvar`, `gridex_del`, `hantering` och `andringar_v55`. |
| `regler_v55_utanfor.jsonl.gz` | Arkivet UTANFÖR (4005 rader, varav 527 flyttade i omgång 20). |
| `regler_v55_meta.json` | Metadata och fältbeskrivning. |
| `ANDRINGAR_v55.tsv` | En ändringspost per rad och fält: rad-id, fynd-id, fält, före, efter, motiv, källa och citat (25207 poster). |
| `KONTROLL_v55.md` | De automatiska kontrollerna och räknetalen. |
| `EXPORT_v55.json` | Låst export: versions-id, källa och sha256 per fil. Facit för generatorn i steg 6. |
| `bygg_v55.py` | Bygget. Samma indata ger samma utdata och sha256. |

Bygg om från repots rot: `python3 -I quality/audits/ediel-regelgranskning-2026-12-03/regelmatris-v55/bygg_v55.py`. Indata (v54, ID-listorna och jämförelsen) finns i commit `a8d401082` på grenen `claude/tender-hopper-zbpipx` och ännu inte på main; finns de inte i arbetskatalogen anges en utcheckning av den commiten med `--kalla <katalog>`. Skriptet stoppar om indatas sha256 avviker.

## Räknetal per status

| Säkerhet | v54 | v55 | Skillnad |
|---|---|---|---|
| BESLUT | 71 | 71 | +0 |
| GRIDEX | 960 | 948 | -12 |
| HÄRLEDD | 7673 | 7519 | -154 |
| INFO | 4522 | 4522 | +0 |
| KÄLLA | 31934 | 31582 | -352 |
| LUCKA | 7 | 7 | +0 |
| PROV | 5128 | 5131 | +3 |
| **Summa** | **50295** | **49780** | **-515** |
| UTANFÖR (arkivet) | 3478 | 4005 | +527 |

## Ändrade rader per fynd

| Fynd | Rader | Åtgärd |
|---|---|---|
| M1 | 70 | Formatfel i 7111 ger negativt CONTRL, inte APERAK 41/242. |
| M2 | 11 | Fält 316: kontroll frivillig, 41/316 tillåtet. |
| M3 | 1 | Kolumnerna Förväntat källutfall och ERC samma som regeln (41/225 tillåtet). |
| M4 | 123 | Flyttade till UTANFÖR. |
| M5 | 20 | Flyttade till UTANFÖR. |
| M6 | 579 | Märkta `hantering` = manuell (E74/S07, ägarbeslut). |
| M7 | 140 | Märkta `ansvar` = nätet; mottagarregeln står kvar. |
| M8 | 37 | Nätets frist skild från Gridex bevakning (`ansvar`, `gridex_del`). |
| M9 | 44 | Flyttade till UTANFÖR. |
| M10 | 0 | Ingen matrisändring (namnrymd `mp:` i registret, steg 6). |
| M11 | 306 | Flyttade till UTANFÖR. |
| N01 | 721 | Kontroll frivillig i fältkatalogen; båda utfallen tillåtna (inklusive samma mönster i sändrader). |
| N02 | 22 | Som M2. |
| N03 | 18 | Grå O-fält: saknat ger aldrig avvisning, felaktigt får ge 42. |
| N04 | 34 | Grå D-fält: villkoret delat. |
| N05 | 75 | Fält som inte används ger aldrig 42 eller negativt APERAK. |
| N06 | 4 | Avslutande blank ger negativt CONTRL; nytt prov för ledande blank. |
| N07 | 14 | Omöjliga intervall delade i två perioder (ny rad -FRAN-2027-07-01). |
| N08 | 4 | Slutdatum borttaget. |
| N09 | 8 | null blev tom sträng. |
| N10 | 38 | 2026-04-01–2027-03-31. |
| N11 | 30 | Slutdatum 2027-03-31 för E2SE6A. |
| N12 | 10667 | Alla 26.A-rader har slutdatum 2027-03-31; P26P27 märkta som båda utgåvorna. |
| N13 | 3 | S17 januari–mars, S19 från 2027-04-01. |
| N14 | 3 | Sistahand från 2027-07-01. |
| N15 | 9 | Lagdatum satta. |
| N16 | 45 | Lagdatum 2027-01-01 efter radvis kontroll (45 av 59). |
| N17 | 29 | Flyttade till UTANFÖR. |
| N18 | 80 | Märkta som nätets sändinnehåll med Gridex del. |
| N19 | 18 | Märkta som nätets krav med Gridex del. |
| N20 | 5 | Flyttade till UTANFÖR. |
| N21 | 3 | Regeltexten säger Z14N: – (utelämna). |
| N22 | 3 | giltig_fran 2027-01-01 (via N16). |
| D35 | 3 | Tre nya regler för kvittensens version under övergången. |

## D35: kvittensens version 2027-04-01–04-14

Avgjort ur källan (T 24.A r7 §1.4 s. 4: "alltid använda aktuell version av en Ediel-anvisning och ska dessutom under en övergångsperiod, två veckor från och med att en ny anvisning börjar gälla, även kunna hantera den närmast föregående giltiga anvisningen. Vid omsändningar gäller grundregeln, om inget annat överenskoms bilateralt, att den version som gäller då meddelandet skickas ska användas."):

- **CONTRL** har alltid `CONTRL:2:2:UN:EDIEL2` (T 24.A r7 s. 15) och påverkas inte av profilbytet (`V55-D35-KVITTENS-CONTRL`).
- **PRODAT-APERAK som sänds från 2027-04-01** har `E2SE7A`, också på original med `E2SE6A` och på original mottagna före 04-01. APERAK som sänds till och med 2027-03-31 har `E2SE6A` (`V55-D35-KVITTENS-APERAK-SAND`, HÄRLEDD).
- **Mottagning 2027-04-01–04-14**: `E2SE6A` hanteras i PRODAT och PRODAT-APERAK; från 2027-04-15 inte (`V55-D35-KVITTENS-MOTTAG`, HÄRLEDD).
- Källan säger inte uttryckligen vilken version en kvittens på ett `E2SE6A`-original ska ha. Slutsatsen vilar på att kvittensen är ett nytt meddelande som sänds i aktuell version. Den ska styrkas i motpartsprov VD-02.

## Inte rättat eller kräver ägarbeslut

- **N16, 14 rader utan datum.** De bygger på regler som redan gäller (ellagen 1997:857, EIFS 2025:1, handboken) eller blandar perioder. De behöver radvis kontroll mot gällande rätt: `MSG-U-E66`, `KRAV-1705209`, `GS7-04`, `ES-04`, `E-07-07`, `TM-18`, `FT-03`, `FT-11`, `R-ALLM-X-026-SVAR`, `Z04L-ORDINARY-14D-THREE-WEEKS`, `E34-SUPPLIER-BANKRUPTCY-SEPARATE-SVAR`, `N27-17`, `V32-BESLUT-15`, `Z04A-BILAT-CLARIFICATION`.
- **Gridex val för grå fält (N01–N04, M2, M3).** Källan gör kontrollen frivillig. Matrisen anger nu båda utfallen som tillåtna. Vilket utfall Gridex väljer per fält är ett designval (GRIDEX) som ägaren eller steg 6 bestämmer; tills dess behåller koden sitt nuvarande utfall.
- **N12, 2400 rader utan 27.A-motsvarighet med samma ID.** De har fått slutdatum 2027-03-31. Om regeln ska gälla även i 27.A prövas i steg 7 (Z06-kombinationer, Z04D/Z10M och fälten vid energidelning).
- **4568 rader utan 26.A-ID som bara citerar 26.A och saknar slutdatum.** De ingår inte i N12 och är inte ändrade. Många gäller oförändrat i 27.A; det behöver bedömas radvis.
- **N18 och N19 (TROLIG).** Märkta som nätets krav i stället för flyttade, eftersom de beskriver vad Gridex tar emot. Flytt till UTANFÖR kräver radvis bedömning.
- **N06 (TROLIG).** Provet för avslutande blank ger nu negativt CONTRL. Utfallet ska styrkas i motpartsprov.
- **M10.** Ingen ändring i matrisen; namnrymden `mp:` för masterplanens ID införs i registret i steg 6.
- **Två oberoende granskare** (en för regel och källa, en för format och kontroller) återstår innan exporten kan låsas på main.

## Ägarbeslut mot källan

Källan vinner. Ingen källrad är ändrad för att följa ett ägarbeslut; där en beslutsrad strider mot källan följer raden källan.

| Beslut | Bedömning |
|---|---|
| TR-09: kvittenser (CONTRL, APERAK, UTILTS-ERR) utan S/MIME men med TLS; PRODAT krypteras | Stämmer med T 24.A r7 §3.1 s. 20 ("krypteras samtliga typer av PRODAT-meddelanden. Däremot inte tillhörande kvittenser") och CONTRL-TRANSPORT. |
| TR-09: UTILTS-affärsmeddelanden behåller S/MIME | **Konflikt att flagga.** Enligt T §3.1 krypteras bara PRODAT; andra meddelanden krypteras bara efter bilateral överenskommelse (bygghandboken 00_kuvert_och_transport: "Andra meddelanden (t.ex. UTILTS) bara efter bilateral överenskommelse"). S/MIME för UTILTS kräver därför ett avtal per motpart; utan avtal ska UTILTS sändas utan S/MIME men med TLS. Matrisen är inte ändrad. |
| Z14: påminnelse efter 24 h är intern och stängs när Z14 kommer | Ingen konflikt. Gridex interna design (GRIDEX); ingen rad gör 24 h till avvisning. |
| Z04L: 24 h från 2026-12-31, bara för Z03L; 3 kalenderdagar för Z03L mottagen till och med 2026-12-30 | I sak förenligt (EIFS 11 kap. 6 §, EU 2026/855 art. 3). **Att bekräfta:** EIFS-fristen "senast tredje dagen" flyttas enligt lag (1930:173) 2 § när sista dagen är en helgdag, så en Z03L mottagen 2026-12-28–30 har frist 2027-01-04 (rättningsplanen steg 2). "3 kalenderdagar" utan helgflytt vore strängare än källan. Bevakningen är Gridex egen (M8). |
| Energidelning som elhandlare manuellt från 2027-01-01; avdrag enligt 14 kap. 6 § utom i undantagsfallen | Ingen konflikt. Raderna för avdrag (SF-24, V48-AV-*, ED-ANM-*) gäller nu från 2027-01-01; S17 gäller i PRODAT januari–mars (N13). |
| Beslutsraden `P27-PF-Z04A-260-LUCKA` (BESLUT): Z04A för sistahand avvisas med ERC 42/A904 260 från 2027-04-01 | **Konflikt, rättad efter källan.** Sistahandsrollen gäller först från 2027-07-01 (SFS 2026:1282 1 §: 11 kap. 26–33 §§). Raden gäller nu från 2027-07-01; ägarens val av felkod står kvar (N14). |
| DGI förbereds men startar först efter verifiering | Ingen konflikt (beslut 1a1). |
| E74 och S07 kräver manuellt beslut | Ingen konflikt; källan gör dem bilaterala. Märkta i M6. |

