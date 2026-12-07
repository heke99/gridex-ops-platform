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
| `varje_rad_har_kalla` | KÄLLA/HÄRLEDD utan dokument, sida och citat, eller rad utan både dokument och sakerhet_grund | 0 | OK |
| `giltig_till_ej_null` | giltig_fran eller giltig_till är null (ska vara tom sträng) | 0 | OK |
| `inga_utanfor_i_exporten` | rad med sakerhet UTANFÖR i regler_v55 | 0 | OK |
| `varje_andring_har_post` | rad med andringar_v55 men utan ändringspost | 0 | OK |
| `varje_post_har_kalla_och_fynd` | ändringspost utan källa, citat, motiv eller fynd-id | 0 | OK |
| `sistahand_fore_2027_07_01` | regelrad som kräver sistahandsavvisning (i någon text) och gäller före 2027-07-01 | 0 | OK |
| `s19_fore_2027_04_01` | regelrad som kräver S19 (i någon text) och gäller före 2027-04-01 | 0 | OK |
| `hanvisning_till_flyttad_rad` | rad hänvisar till en rad i UTANFÖR utan att hänvisningen är märkt, eller prov kopplat till en sådan rad | 0 | OK |
| `n07_en_period_per_rad` | en delad N07-rad beskriver den andra periodens utfall i något fält (källhänvisningar undantagna) | 0 | OK |
| `tackning_fran_2027_04_01` | regelrad ur 26.A (slutdatum 2027-03-31) utan 27.A-motsvarighet och utan täckningslucka L-V55-27A-* | 0 | OK |

Samlat utfall: **alla kontroller OK**.

### Källa per rad

| Säkerhet | Kategori | Rader |
|---|---|---|
| BESLUT | dokument och citat | 44 |
| BESLUT | dokument utan citat | 25 |
| BESLUT | endast sakerhet_grund | 2 |
| GRIDEX | dokument och citat | 25 |
| GRIDEX | dokument utan citat | 487 |
| GRIDEX | endast sakerhet_grund | 441 |
| HÄRLEDD | dokument, sida och citat | 7553 |
| INFO | dokument och citat | 8 |
| INFO | dokument utan citat | 3044 |
| INFO | endast sakerhet_grund | 1470 |
| KÄLLA | dokument, sida och citat | 31666 |
| LUCKA | dokument och citat | 10 |
| LUCKA | dokument utan citat | 2 |
| LUCKA | endast sakerhet_grund | 4 |
| PROV | dokument och citat | 39 |
| PROV | dokument utan citat | 4648 |
| PROV | endast sakerhet_grund | 444 |

Regelrader (inte INFO eller PROV) med endast `sakerhet_grund` som källa: 447. De bygger på ett beslut eller ett Gridex-val, inte på ett källcitat: `R-ALLM-X-001`, `R-ALLM-X-002`, `R-PRODAT-X-001`, `R-ALLM-X-003`, `R-Z01-X-001`, `R-Z13-X-001`, `R-ALLM-X-004`, `R-ALLM-X-005`, `R-ALLM-X-006`, `R-ALLM-X-007`, `VD01-PROV-LUCKA`, `UT-S01`, `UT-S02`, `UT-S03-LUCKA`, `UT-S04`, `UT-S07`, `BD-12`, `SF-02-LUCKA`, `SF-05-LUCKA`, `SF-18-LUCKA`, `SF-23-GRIDEX`, `PK31`, `PK41`, `PK43`, `PK72`, `PK81`, `PK91`, `PK92`, `OM-04`, `OM-05`, `KRAV-2477B7A`, `P-08-GRIDEX`, `P-29-LUCKA`, `P-42`, `PRODAT-206B538-GRIDEX`, `PRODAT-15346F0-LUCKA`, `KRAV-39D3445`, `KRAV-9257B42`, `KRAV-B74D9DB`, `KRAV-C4B695C`, `RP-03-LUCKA`, `GA7-02-LUCKA`, `PR-03-LUCKA`, `PR-04-GRIDEX`, `VS-0101`, `VS-0102`, `VS-0103`, `VS-0104`, `VS-0105`, `VS-0106`, `VS-0107`, `VS-0109`, `VS-1102`, `VS-1103`, `VS-1104`, `VS-1201`, `VS-1203`, `VS-1301`, `VS-1302`, `VS-1303-GRIDEX`, `VS-1402`, `VS-1403`, `VS-1404`, `VS-1406`, `VS-2101`, `VS-2103`, `VS-2104`, `VS-2105`, `VS-2106`, `VS-2107`, `VS-2201`, `VS-2202`, `VS-2301`, `VS-2401`, `VS-2402`, `VS-4101`, `VS-4105`, `VS-4107`, `VS-4109`, `VS-4111`, `VS-4112`, `VS-4201`, `VS-4202`, `VS-4203`, `VS-4204`, `VS-4302`, `VS-4303`, `VS-4304`, `VS-4307`, `VS-4401`, `VS-4404`, `VS-4405`, `VS-4406`, `VS-5102`, `VS-5103`, `VS-6101`, `VS-6102`, `VS-6103`, `VS-6104`, `VS-6203`, `VS-7101`, `VS-7102`, `VS-7110`, `VS-7202`, `VS-9101`, `VS-9102`, `VS-9103`, `VS-9104`, `VS-9106`, `VS-9201`, `VS-9202`, `VS-9203`, `VS-9204`, `VS-9205`, `KRAV-E389334-LUCKA`, `RS-03-LUCKA`, `RS-06-LUCKA`, `RS-09-GRIDEX`, `GS7-04-LUCKA`, `GS7-05-LUCKA`, `GS7-06`, `GS7-07-GRIDEX`, `ES-14-GRIDEX`, `ES-29`, `ES-31`, `ES-32-LUCKA`, `KRAV-FBCCA89`, `KRAV-CAF4B96`, `KRAV-33EBA0E`, `KRAV-23797FF`, `KRAV-44268AB`, `KRAV-81F1EE2-LUCKA`, `KRAV-0D6C2F9`, `KRAV-9EDA929`, `KRAV-84F4F91`, `VE-02-LUCKA`, `VE-03-GRIDEX`, `VE-04-LUCKA`, `VE-05`, `FE-04-GRIDEX`, `U-03-C40267A`, `U-03-7FCC239`, `U-03-BDC8538`, `U-06-S3-LUCKA`, `KRAV-99CD39B-GRIDEX`, `FU-09-GRIDEX`, `GU7-03-GRIDEX`, `GU7-09-LUCKA`, `T-35-LUCKA`, `TK-09-LUCKA`, `KRAV-1ECEBB0`, `KRAV-E4B9DEC`, `VW-13-GRIDEX`, `VW-15-LUCKA`, `RW-02-LUCKA`, `GW7-05-GRIDEX`, `SYS-01`, `SYS-02`, `SYS-03`, `SYS-04`, `SYS-05`, `SYS-06`, `SYS-07`, `SYS-08`, `SYS-09`, `SYS-10`, `SYS-11`, `SYS-12`, `SYS-15`, `KRAV-F08D019`, `KRAV-522764E`, `KRAV-FE590FF`, `KRAV-3F2ED1B`, `KRAV-F4CE9F1`, `KRAV-ADCA0BE`, `KRAV-091C99C`, `KRAV-A07D62D`, `KRAV-CB95DC3`, `KRAV-FBFAD59`, `KRAV-62EE846`, `KRAV-FCDCED6`, `KRAV-52A13F7`, `KRAV-2C35B9C`, `KRAV-F5AE5BE`, `SYS-16`, `SYS-17`, `SYS-18`, `SYS-19`, `SYS-20`, `SYS-21`, `SYS-22`, `SYS-23`, `SYS-24`, `SYS-26`, `SYS-27`, `SYS-28`, `SYS-29`, `SYS-31`, `SYS-32`, `SYS-33`, `SYS-34`, `KRAV-9F4977B`, `KRAV-EF60765`, `KRAV-8C4DEA0`, `KRAV-F9E3A9E`, `KRAV-38D7304`, `KRAV-9208DCD`, `KRAV-4B94F8F`, `KRAV-219455E`, `KRAV-5863AFA`, `KRAV-6CA4FD8`, `KRAV-43F3F4B`, `KRAV-75A7262`, `KRAV-728AA88`, `KRAV-E6877B2`, `KRAV-2A0B382`, `KRAV-521A6FA`, `KRAV-E787870`, `KRAV-E5D2078`, `KRAV-D5A3FE4`, `KRAV-27FBA14`, `KRAV-93E83AA`, `KRAV-709E4B2`, `KRAV-9EB6B47`, `KRAV-A248700`, `KRAV-2292B21`, `SYS-35`, `SYS-36`, `SYS-37`, `SYS-38`, `SYS-39`, `SYS-40`, `KRAV-C09ECC8`, `KRAV-3463B66`, `KRAV-328FB18`, `KRAV-2226BC1`, `KRAV-6F8451A`, `KRAV-13DB3C8`, `RA-03`, `RA-05`, `BG-03`, `BG-04-LUCKA`, `BG-05`, `KRAV-F7977E0`, `KRAV-BBFD71B`, `KRAV-E81A441`, `KRAV-41273BD`, `KRAV-D059AB7`, `KRAV-9E222B4`, `CT-03-GRIDEX`, `CT-04-GRIDEX`, `MC-12`, `KRAV-1605773-GRIDEX`, `TF-04-GRIDEX`, `TF-22-GRIDEX`, `R-ALLM-X-013-GRIDEX`, `FT-02-LUCKA`, `FT-05-GRIDEX`, `FT-07-LUCKA`, `FT-11-LUCKA`, `FT-16-GRIDEX`, `RT-14-GRIDEX`, `REV3-FLOW-06-GRIDEX`, `REV3-FLOW-09-LUCKA`, `REV4-FLOW-08-LUCKA`, `ACK-T-02`, `ACK-T-03`, `ACK-D-02`, `ACK-M-02`, `ACK-M-03`, `ACK-S-01`, `ACK-S-02`, `ACK-S-08`, `ACK-S-09`, `ACK-S-10`, `ACK-S-11`, `AIBI15-TYPE04-GRIDEX`, `R-Z06F-X-003-GRIDEX`, `R-Z06F-X-008-LUCKA`, `R-Z10M-242-001-LUCKA`, `V18-Z04L-K06-LUCKA`, `V18-Z04L-K07-LUCKA`, `V18-Z04L-K08-LUCKA`, `V18-Z04L-K09-LUCKA`, `V18-Z04L-K11-LUCKA`, `V18-K-Z04LK-260-LUCKA`, `V19-Z05L-K01-LUCKA`, `V19-Z05L-K04-LUCKA`, `V19-Z05L-K06-LUCKA`, `V19-Z05L-K07-LUCKA`, `V19-K-Z05LK-260-LUCKA`, `V20-Z05C-K01-LUCKA`, `V20-Z05C-K03-LUCKA`, `V20-Z05C-K05-LUCKA`, `V20-Z05C-K06-LUCKA`, `V20-Z05C-K08-LUCKA`, `V20-K-Z05C-EFFEKT`, `V21-Z08-K02-LUCKA`, `V21-Z08-K03-LUCKA`, `V21-Z08-K05-LUCKA`, `V21-Z08-R03`, `V22-C-K01-LUCKA`, `V22-C-K04-LUCKA`, `V22-C-K07-LUCKA`, `V22-C-K08-LUCKA`, `V22-C-K09-LUCKA`, `V22-C-K10-LUCKA`, `V22-C-R01`, `V22-C-R05`, `V22-C-R08`, `V22-C-R09`, `V22-C-R10`, `V23-Z03-06-GRIDEX`, `V23-Z03-11-LUCKA`, `V23-Z03-27`, `V23-Z03-28`, `V23-Z03-29`, `V23-Z03-K08-LUCKA`, `V23-Z03-K09-LUCKA`, `V23-Z03-R01`, `V23-Z03-R02`, `V23-Z03-R04`, `V23-Z03-R09`, `V24-Z09D-K04-GRIDEX`, `V24-Z09D-K06-LUCKA`, `V24-Z09D-K10-LUCKA`, `V24-Z09D-R02`, `V24-Z09D-R05`, `V24-Z09D-R06`, `V24-Z09D-R07`, `V24-Z09D-R08`, `V24-Z09D-R09`, `V25-Z09FG-K10-LUCKA`, `V25-Z09FG-R04`, `V25-Z09FG-R10`, `V26-Z09B-K01-LUCKA`, `V26-Z09B-K03-GRIDEX`, `V26-Z09B-K06-LUCKA`, `V26-Z09B-R04`, `V26-Z09B-R05`, `V26-Z09B-R07`, `R-Z04D-216-001-LUCKA`, `V26-LEVERANS-15-LUCKA`, `V27-E-K02-LUCKA`, `V27-E-K07-LUCKA`, `V27-E-K09-LUCKA`, `V27-E-K11-LUCKA`, `V27-E-R07`, `V28-UPPGIFT-K04-GRIDEX`, `V28-UPPGIFT-K10-LUCKA`, `V28-UPPGIFT-K11-LUCKA`, `V29-S19-K02-LUCKA`, `V29-S19-K08-LUCKA`, `V30-DGI-K09-LUCKA`, `V30-DGI-K11-LUCKA`, `R-ALLM-X-027-GRIDEX`, `R-PRODAT-209-001-GRIDEX`, `R-ALLM-X-035-LUCKA`, `R-Z09B-X-003-GRIDEX`, `V17-K-Z10M-508-GRIDEX`, `Z04L-Z04LK-CUSTOMER-NOTICE-GRIDEX`, `Z04L-EU-2027-07-01-REPORTING-GRIDEX`, `Z05C-R-TX-ACK-GRIDEX`, `Z05C-CONTINUING-CONTRACT-GRIDEX`, `C-OUT-ORIGIN-LUCKA`, `P27-E2SE7A-Z03L-250-SG8-N-GRIDEX`, `P27-E2SE7A-Z03LK-250-SG8-N-GRIDEX`, `Z03L-LK-K-Z04-ON-WRONG-Z03-LUCKA`, `Z09D-LAW-2026-MANDATORY-GRIDEX`, `Z09B-ACTOR-ASSIGNMENT-GRIDEX`, `Z09B-LOSS-NOTICE-CHAIN-GRIDEX`, `Z0102-R-CORRELATE-GRIDEX`, `Z0102-G-ram-GRIDEX`, `V43-M-F-INPUT-MW`, `V43-REQ-R10-LUCKA`, `V46-EU-R57-LUCKA`, `P27-AP-A208-LUCKA`, `V13-O01`, `V13-O02-LUCKA`, `V13-O04`, `V13-O05-LUCKA`, `V13-O07-GRIDEX`, `V13-O08`, `V34-AK-S03-F513-LUCKA`, `V34-KÄLLSKILLNAD-05`, `UTILTS-V36-N-B2-F207-LUCKA`, `V45-BATCH-R01-LUCKA`, `V47-PORTAL-R07`, `TS2026-06-298-GRIDEX`, `V16-O10`, `SENERGI-K-Z13-F209-OFF-GRIDEX`, `V48-AV-R04`, `V49-PRO-III3-01`, `V49-PRO-III3-02-LUCKA`, `V49-PRO-III4-12`, `V49-OBJ-F-I3-LUCKA`, `V49-SE-R-TARIFF-VERSION`, `V49-PRO-R-STOPP-TID-GRIDEX`, `E18`, `E23-GRIDEX`, `E37`, `E45`, `Svk38-GRIDEX`, `V15-GRIDEX`, `R-PRODAT-X-009-LUCKA`, `R-PRODAT-X-010`, `R-Z09F-X-001-GRIDEX`, `R-APERAK-X-006`, `R-ALLM-X-065`, `Ö-09`, `Ö-10`, `Z04A-FUTURE-ACTOR`, `UTILTS-OPEN-NODATA`, `R-E73-X-001`, `V37-S02-SAME-MONTH`, `V37-S02-REFERENCE-CORRECTION-GRIDEX`, `V37-S02-NEW-POINT-LUCKA`, `V37-S02-OPEN`, `V46-I06-LUCKA`, `V48-B13-GRIDEX`, `V48-U06`, `V48-U07-LUCKA`, `V48-U08`, `V49-U03`, `V49-U10`, `V33-WIRE-K01`, `V33-WIRE-K02`, `V33-WIRE-K03`, `V35-ÖV-02`, `V35-ÖV-03`, `V35-ÖV-04`, `V35-ÖV-07`, `V35-ÖV-08`, `V35-ÖV-09`, `V35-ÖV-11`, `V35-ÖV-13`, `V35-ÖV-14`, `V35-ÖV-20`, `V35-ÖV-21`, `V35-ÖV-22`, `V35-ÖV-35`, `V35-ÖV-38`, `V35-ÖV-43`, `V35-ÖV-51`, `V35-ÖV-52`, `V35-WIRE-K06`, `V36-WIRE-K02`.

## Räknetal

| Säkerhet | v54 | v55 | Skillnad |
|---|---|---|---|
| BESLUT | 71 | 71 | +0 |
| GRIDEX | 960 | 953 | -7 |
| HÄRLEDD | 7673 | 7553 | -120 |
| INFO | 4522 | 4522 | +0 |
| KÄLLA | 31934 | 31666 | -268 |
| LUCKA | 7 | 16 | +9 |
| PROV | 5128 | 5131 | +3 |
| **Summa** | **50295** | **49912** | **-383** |
| UTANFÖR (arkivet) | 3478 | 3881 | +403 |

## Ändrade rader per fynd

En rad kan ändras av flera fynd. "Poster" är antalet ändringsposter (en per rad och fält).

| Fynd | Rader | Poster |
|---|---|---|
| M1 | 70 | 420 |
| M2 | 11 | 30 |
| M3 | 1 | 5 |
| M4 | 129 | 129 |
| M5 | 20 | 40 |
| M6 | 579 | 579 |
| M7 | 140 | 280 |
| M8 | 38 | 83 |
| M9 | 44 | 44 |
| M10 | 0 | 0 |
| M11 | 301 | 367 |
| N01 | 721 | 1420 |
| N02 | 22 | 72 |
| N03 | 18 | 36 |
| N04 | 34 | 48 |
| N05 | 75 | 75 |
| N06 | 4 | 34 |
| N07 | 13 | 37 |
| N08 | 4 | 4 |
| N09 | 8 | 8 |
| N10 | 38 | 76 |
| N11 | 30 | 58 |
| N12 | 10812 | 23953 |
| N13 | 10 | 13 |
| N14 | 6 | 17 |
| N15 | 9 | 9 |
| N16 | 45 | 45 |
| N17 | 29 | 57 |
| N18 | 80 | 160 |
| N19 | 18 | 36 |
| N20 | 8 | 10 |
| N21 | 3 | 9 |
| N22 | 3 | 3 |
| D35 | 4 | 5 |
| **Unika rader** | **13199** | **28159** |

## Granskningen av PR #1338

| Punkt | Utfall |
|---|---|
| 1 N07, delning per period i alla fält | 13 rader (6 delade par, 1 rad bara från 2027-07-01) |
| 2 M1, alla fält | 70 rader |
| 3 S17-fönstret 2027-01-01–2027-03-31 | 597 rader har radens eget fönster |
| 4 Rollfynd prövade radvis | flyttade 403; behållna med märkning 114; behållna som Gridex roll 10 |
| 5 E2SE6A och S17 utan 26.A-ID | 132 rader fick slutdatum |
| N27-11 | 1 rad |
| Täckning från 2027-04-01 | 9 luckrader, 2359 26.A-rader märkta med lucka |
| Hänvisningar till flyttade rader | 16 rader märkta |
| Z04L helgflytt | 3 rader |
| Sistahand och S19 utanför listorna | 4 och 7 rader |

## Diagnostik (inte krav)

- N01-mönstret i sändrader utanför N01:s lista, rättade med samma text: 264 rader.
- Samma motsägelse ("Ingen kontroll" och ERC 41/42 i samma rad) utanför listorna, rättad som variant av N01–N04: 20 rader.
- 26.A-rader utan 27.A-motsvarighet med samma ID-mönster: 2406 (alla nivåer); regelraderna bland dem, 2359, fördelade på 9 täckningsluckor.
- Rader utan 26.A-ID som citerar 26.A och saknar slutdatum, men vars regeltext inte kräver E2SE6A eller S17: 4489. De är inte ändrade; de behöver bedömas radvis.

