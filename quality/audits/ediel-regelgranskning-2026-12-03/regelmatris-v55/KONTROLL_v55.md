# Kontroll av regelmatris v55 (omgång 20)

Rapporten skrivs av `bygg_v55.py`. Den ändras inte för hand. Bygget skriver ingenting om någon kontroll är FEL.

## Indata

| Fil | sha256 |
|---|---|
| `regelmatris-v54/regler_v54.jsonl.gz` | `5056e908fa4f549d7490986941d09c31bbc6746329ee37dc0cb96cf7105bb9aa` |
| `regelmatris-v54/regler_v54_utanfor.jsonl.gz` | `9b3e30f0552de30c4506e3683c4deaa5f442e42f19e1ea15d591c184f78afad6` |
| `granskning-main-f7d0e58/underlag/matris_id_listor.tsv` | `05a04f4862d188daf6d5d0cdec72924bc4becb0bbb239ac489f1bbdba38e5821` |
| `jamforelse-main-2137cb87/JAMFORELSE_v54_mot_main.jsonl.gz` | `a9ea4a78dc0b02889178d07a66637635d0e114fd84ea31fccd2b15b83180dfcc` |

Indata är incheckade i commit `a8d40108269f51f084ebc171194bb00995527540`. Skriptet stoppar om någon sha256 avviker.

## Automatiska kontroller

| Kontroll | Villkor för fel | Antal fel | Utfall |
|---|---|---|---|
| `inga_omojliga_intervall` | giltig_fran och giltig_till är ifyllda och giltig_fran > giltig_till | 0 | OK |
| `inga_26A_utan_slutdatum` | utgava = "26.A r4" och giltig_till är inte 2027-03-31 eller tidigare | 0 | OK |
| `e2se6a_och_s17_utan_slutdatum` | regeltexten kräver E2SE6A, eller S17 vid energidelning, utan att nämna övergången, och giltig_till är inte 2027-04-14 eller tidigare | 0 | OK |
| `radens_eget_fonster` | radens gren eller situation anger 2027-01-01–2027-03-31 men datumfälten säger något annat | 0 | OK |
| `ingen_kontroll_och_erc_41_42` | raden säger "ingen kontroll" och kräver samtidigt ERC 41/42 (inte negerat) | 0 | OK |
| `kolumn_och_regel_samstammiga` | ett utfall som rättats i en kolumn står kvar i regel, förväntat beteende eller testfall | 0 | OK |
| `unika_id` | samma id förekommer mer än en gång i regler_v55 och arkivet tillsammans | 0 | OK |
| `varje_rad_har_kalla` | KÄLLA/HÄRLEDD utan dokument, sida och citat; rad utan kallkategori; eller rad utan både extern källa (dokument och citat) och sakerhet_grund. Rader med bara sakerhet_grund ingår och har kategorin gridex, beslut eller lucka | 0 | OK |
| `giltig_till_ej_null` | giltig_fran eller giltig_till är null (ska vara tom sträng) | 0 | OK |
| `inga_utanfor_i_exporten` | rad med sakerhet UTANFÖR i regler_v55 | 0 | OK |
| `varje_andring_har_post` | rad med andringar_v55 men utan ändringspost | 0 | OK |
| `varje_post_har_kalla_och_fynd` | ändringspost utan källa, citat, motiv eller fynd-id | 0 | OK |
| `sistahand_fore_2027_07_01` | regelrad som kräver sistahandsavvisning (i någon text) och gäller före 2027-07-01 | 0 | OK |
| `s19_fore_2027_04_01` | regelrad som kräver S19 (i någon text) och gäller före 2027-04-01 | 0 | OK |
| `hanvisning_till_flyttad_rad` | rad hänvisar till en rad i UTANFÖR utan att hänvisningen är märkt, eller prov kopplat till en sådan rad | 0 | OK |
| `n07_en_period_per_rad` | en delad N07-rad, Svk5 eller en N14-rad från 2027-07-01 beskriver den andra perioden i något fält, eller utfallskolumnerna (ERC, guideutgåva) motsäger texten (källhänvisningar undantagna) | 0 | OK |
| `a904_260_enhetlig` | rad med det tillfälliga valet A904 223 för kontrollen av fält 260 (ska vara A904 260 enligt Svk5) | 0 | OK |
| `flytt_skydd` | rad flyttad i omgång 20 trots skyddad nivå (GRIDEX, BESLUT, LUCKA), skyddsterm (tillstånd, Z15, Z18, F327, DGI) eller en behållen rad i samma familj (huvudrad och delrader) | 0 | OK |
| `tackning_fran_2027_04_01` | regelrad ur 26.A (slutdatum 2027-03-31) utan 27.A-motsvarighet och utan täckningslucka L-V55-27A-* | 0 | OK |

Samlat utfall: **alla kontroller OK**.

### Källa per rad

| Säkerhet | Kategori | Rader |
|---|---|---|
| BESLUT | beslut | 27 |
| BESLUT | extern | 47 |
| GRIDEX | extern | 53 |
| GRIDEX | gridex | 909 |
| HÄRLEDD | extern | 7594 |
| INFO | extern | 8 |
| INFO | gridex | 4514 |
| KÄLLA | extern | 31723 |
| LUCKA | extern | 3 |
| LUCKA | lucka | 6 |
| PROV | extern | 39 |
| PROV | gridex | 5117 |

Kategorin står i fältet `kallkategori` per rad. Regelrader (inte INFO eller PROV) med bara `sakerhet_grund` som källa ingår i kontrollen; de är 446 och har kategorin gridex, beslut eller lucka.

## Räknetal

| Säkerhet | v54 | v55 | Skillnad |
|---|---|---|---|
| BESLUT | 71 | 74 | +3 |
| GRIDEX | 960 | 962 | +2 |
| HÄRLEDD | 7673 | 7594 | -79 |
| INFO | 4522 | 4522 | +0 |
| KÄLLA | 31934 | 31723 | -211 |
| LUCKA | 7 | 9 | +2 |
| PROV | 5128 | 5156 | +28 |
| **Summa** | **50295** | **50040** | **-255** |
| UTANFÖR (arkivet) | 3478 | 3854 | +376 |

## Ändrade rader per fynd

En rad kan ändras av flera fynd. "Poster" är antalet ändringsposter (en per rad och fält).

| Fynd | Rader | Poster |
|---|---|---|
| M1 | 70 | 420 |
| M2 | 11 | 30 |
| M3 | 1 | 5 |
| M4 | 128 | 128 |
| M5 | 20 | 40 |
| M6 | 579 | 579 |
| M7 | 140 | 280 |
| M8 | 38 | 83 |
| M9 | 42 | 44 |
| M10 | 0 | 0 |
| M11 | 293 | 372 |
| N01 | 721 | 1420 |
| N02 | 22 | 72 |
| N03 | 18 | 36 |
| N04 | 34 | 48 |
| N05 | 75 | 75 |
| N06 | 4 | 34 |
| N07 | 15 | 48 |
| N08 | 4 | 4 |
| N09 | 8 | 8 |
| N10 | 38 | 76 |
| N11 | 30 | 58 |
| N12 | 10907 | 27597 |
| N13 | 10 | 13 |
| N14 | 8 | 22 |
| N15 | 9 | 9 |
| N16 | 45 | 45 |
| N17 | 29 | 57 |
| N18 | 80 | 160 |
| N19 | 18 | 36 |
| N20 | 7 | 8 |
| N21 | 3 | 9 |
| N22 | 3 | 3 |
| D35 | 4 | 5 |
| BESLUT-2026-12-07 | 6 | 8 |
| **Unika rader** | **13290** | **31829** |

## Granskningen av PR #1338

| Punkt | Utfall |
|---|---|
| 1 N07, delning per period i alla fält | 15 rader (7 delade par, 1 rad bara från 2027-07-01) |
| 2 M1, alla fält | 70 rader |
| 3 S17-fönstret 2027-01-01–2027-03-31 | 597 rader har radens eget fönster |
| 4 Rollfynd prövade radvis | flyttade 376; behållna med märkning 128; behållna som Gridex roll 23 |
| 5 E2SE6A och S17 utan 26.A-ID | 132 rader fick slutdatum |
| N27-11 | 1 rad |
| Täckning från 2027-04-01 | 2 luckrader, 579 26.A-rader märkta med lucka |
| Hänvisningar till flyttade rader | 17 rader märkta |
| Z04L helgflytt | 3 rader |
| Sistahand och S19 utanför listorna | 4 och 7 rader |
| Omgranskning 1: N07, utfallskolumner och Svk5 | ERC/guideutgåva delade per period; Svk5 delad; A904 260 enhetligt i 1 rader utanför N07 |
| Omgranskning 2: skydd mot flytt | flyttade 376; behållna 151 (nivå 23, skyddsterm eller familj 128) |
| Omgranskning 3: jämförelse mot P 27.A r1 | 1775 rader i oförändrade avsnitt har utgåvan 26.A r4 + 27.A r1 utan slutdatum; 2 luckrader kvar (produktkoder och energidelning) |
| E2SE6A per riktning och period | 106 rader delade i sändning/mottagning t.o.m. 2027-03-31 och mottagning 2027-04-01–04-14 |

## Diagnostik (inte krav)

- N01-mönstret i sändrader utanför N01:s lista, rättade med samma text: 264 rader.
- Samma motsägelse ("Ingen kontroll" och ERC 41/42 i samma rad) utanför listorna, rättad som variant av N01–N04: 20 rader.
- 26.A-rader utan 27.A-motsvarighet med samma ID-mönster: 624 (alla nivåer); regelraderna bland dem, 579, fördelade på 2 täckningsluckor.
- Rader utan 26.A-ID som citerar 26.A och saknar slutdatum, men vars regeltext inte kräver E2SE6A eller S17: 4491. De är inte ändrade; de behöver bedömas radvis.

