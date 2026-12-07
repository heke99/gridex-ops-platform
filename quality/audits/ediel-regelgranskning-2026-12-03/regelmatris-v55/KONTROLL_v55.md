# Kontroll av regelmatris v55 (omgång 20)

Rapporten skrivs av `bygg_v55.py`. Den ändras inte för hand.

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
| `ingen_kontroll_och_erc_41_42` | raden säger "ingen kontroll" och kräver samtidigt ERC 41/42 (inte negerat) | 0 | OK |
| `unika_id` | samma id förekommer mer än en gång i regler_v55 och arkivet tillsammans | 0 | OK |
| `varje_rad_har_kalla` | KÄLLA/HÄRLEDD utan dokument, sida och citat, eller annan nivå utan källa och grund | 0 | OK |
| `giltig_till_ej_null` | giltig_fran eller giltig_till är null (ska vara tom sträng) | 0 | OK |
| `inga_utanfor_i_exporten` | rad med sakerhet UTANFÖR i regler_v55 | 0 | OK |
| `varje_andring_har_post` | rad med andringar_v55 men utan ändringspost | 0 | OK |
| `varje_post_har_kalla_och_fynd` | ändringspost utan källa, citat, motiv eller fynd-id | 0 | OK |
| `sistahand_fore_2027_07_01` | rad med utgava 27.A r1 som avvisar för sistahand och gäller före 2027-07-01 | 0 | OK |
| `s19_fore_2027_04_01` | rad som kräver S19 och gäller före 2027-04-01 (S17 gäller januari–mars) | 0 | OK |

Samlat utfall: **alla kontroller OK**.

## Räknetal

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

En rad kan ändras av flera fynd. "Poster" är antalet ändringsposter (en per rad och fält).

| Fynd | Rader | Poster |
|---|---|---|
| M1 | 70 | 264 |
| M2 | 11 | 30 |
| M3 | 1 | 5 |
| M4 | 123 | 123 |
| M5 | 20 | 20 |
| M6 | 579 | 579 |
| M7 | 140 | 280 |
| M8 | 37 | 74 |
| M9 | 44 | 44 |
| M10 | 0 | 0 |
| M11 | 306 | 306 |
| N01 | 721 | 1420 |
| N02 | 22 | 72 |
| N03 | 18 | 36 |
| N04 | 34 | 48 |
| N05 | 75 | 75 |
| N06 | 4 | 34 |
| N07 | 14 | 21 |
| N08 | 4 | 4 |
| N09 | 8 | 8 |
| N10 | 38 | 76 |
| N11 | 30 | 58 |
| N12 | 10667 | 21321 |
| N13 | 3 | 5 |
| N14 | 3 | 8 |
| N15 | 9 | 9 |
| N16 | 45 | 45 |
| N17 | 29 | 29 |
| N18 | 80 | 160 |
| N19 | 18 | 36 |
| N20 | 5 | 5 |
| N21 | 3 | 9 |
| N22 | 3 | 3 |
| D35 | 3 | 3 |
| **Unika rader** | **13041** | **25207** |

## Diagnostik (inte krav)

- N01-mönstret i sändrader utanför N01:s lista, rättade med samma text: 264 rader.
- Samma motsägelse ("Ingen kontroll" och ERC 41/42 i samma rad) utanför listorna, rättad som variant av N01–N04: 20 rader (`PF-Z03L-251`, `PF-Z03LK-251`, `PF-Z03C-251`, `PF-Z04L-251`, `PF-Z04LK-251`, `PF-Z04C-251`, `PF-Z04A-251`, `PF-Z04D-251`, `PF-Z05L-251`, `PF-Z05LK-251`, `PF-Z05C-251`, `PF-Z06E-251`, `PF-Z06F-251`, `PF-Z06G-251`, `PF-Z08H-251`, `PF-Z08LK-251`, `PF-Z09E-251`, `PF-Z03-Z25-251`, `PF-Z04-Z25-251`, `PF-Z05-Z25-251`).
- 26.A-rader (ID) utan 27.A-motsvarighet med samma ID-mönster: 2400 rader. De får slutdatum 2027-03-31 som övriga; täckningen för 27.A prövas i steg 7.
- Rader utan 26.A-ID som bara citerar 26.A och saknar slutdatum (KÄLLA/HÄRLEDD/BESLUT/GRIDEX/LUCKA): 4568. De ingår inte i N12 och är inte ändrade; de kräver radvis bedömning om regeln också gäller i 27.A.
- PROV som pekade på en flyttad rad och blev okopplade: 0.

