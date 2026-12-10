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
| `sistahand_fore_2027_07_01` | rad om sistahand (INFO undantagen) där någon mening kräver avvisning ("bör/ska avvisa", "avvisa", "avvisas", "avvisar") utan att avvisningen är negerad, daterad från 2027-07-01 eller gäller sekvensfel, och raden gäller före 2027-07-01 | 0 | OK |
| `s19_fore_2027_04_01` | regelrad som kräver S19 (i någon text) och gäller före 2027-04-01 | 0 | OK |
| `hanvisning_till_flyttad_rad` | rad hänvisar till en rad i UTANFÖR utan att hänvisningen är märkt, eller prov kopplat till en sådan rad | 0 | OK |
| `n07_en_period_per_rad` | en delad N07-rad, Svk5 eller en N14-rad från 2027-07-01 beskriver den andra perioden i något fält, eller utfallskolumnerna (ERC, guideutgåva) motsäger texten (källhänvisningar undantagna) | 0 | OK |
| `profil_e2se6a_efter_overgang` | rad som gäller efter 2027-04-14 men anger bara profilen E2SE6A (kolumnen Profil eller "Profil: E2SE6A") | 0 | OK |
| `p26_exempel_e2se6a_slutar` | regelrad (INFO undantagen) med Exempel-ID ur 26.A och E2SE6A i regeltexten som saknar slutdatum eller gäller efter 2027-04-14 | 0 | OK |
| `a904_260_enhetlig` | rad med det tillfälliga valet A904 223 för kontrollen av fält 260 (ska vara A904 260 enligt Svk5) | 0 | OK |
| `flytt_skydd` | rad flyttad i omgång 20 trots skyddad nivå (GRIDEX, BESLUT, LUCKA), skyddsterm (tillstånd, Z15, Z18, F327, DGI; inte i provfall som helt gäller nätägaren eller BRP) eller en behållen rad i samma familj (huvudrad och delrader, eller samma Prov-ID) | 0 | OK |
| `tackning_fran_2027_04_01` | regelrad ur 26.A (slutdatum 2027-03-31) utan 27.A-motsvarighet och utan täckningslucka L-V55-27A-* | 0 | OK |
| `s19_variant_fore_2027_04_01` | rad i fliken Marknadsfält energidelning (S19-varianten Z13S, Z14S, Z15S, Z18S), eller någon av ENERGI-Z14S, V48-B09 och V48-B09-SVAR, som saknar startdatum eller gäller före 2027-04-01 | 0 | OK |
| `s19_meddelande_fore_2027_04_01` | regelrad (INFO och PROV undantagna) vars meddelande är Z13S, Z14S, Z15S eller Z18S och som saknar startdatum eller gäller före 2027-04-01 | 0 | OK |
| `versionsval_26a_efter_overgang` | regelrad (INFO och PROV undantagna) som gäller efter 2027-04-14 och säger "Välj 26.A r4", "Gällande 26.A r4 för svensk el", eller har en versionssträng med E2SE6A i förväntat beteende utan att fältet nämner E2SE7A eller 2027 (granskare D, D-1, D-3 och D-8) | 0 | OK |
| `utgava_27a_fore_2027_04_01` | rad med utgava "27.A r1" som saknar startdatum eller gäller före 2027-04-01 | 0 | OK |
| `aktuell_profil_e2se6a_efter_overgang` | regelrad (INFO och PROV undantagna) som gäller efter 2027-04-14 och anger E2SE6A som aktuell profil ("Aktuell svensk elprofil E2SE6A", "E2SE6A i aktuell svensk elprofil", "Svensk elprofil E2SE6A" utan period) | 0 | OK |
| `m1_forbehall_i_alla_falt` | fält med 242-formatfelet (negativt CONTRL) och ett annat fältavsteg med ERC, utan förbehållet att syntaxfelet avvisar hela utbytet | 0 | OK |
| `utilts_226_utan_felkod` | UTILTS-rad för fält 226 som anger felkod för fältet (A904 226), trots att inga kontroller görs av fältet (U 25.A-5 Bilaga 1, §3.6.12) | 0 | OK |
| `z04a_260_tackt_fran_2027_04_01` | fliken PRODAT 27A per undertyp saknar rad för fält 260 i Z04A någon dag från 2027-04-01 (perioderna ska ansluta utan lucka eller överlapp) | 0 | OK |
| `ingen_kontroll_undantag_kanda` | rad med "ingen kontroll" där ERC 41/42 nämns negerat på annat sätt än de kända förbuden ("får inte ge ERC 41", "utan ERC 41") | 0 | OK |
| `bedomning_26a_fullstandig` | rad utan 26.A-ID som citerar 26.A och saknar slutdatum men saknar bedömning i BEDOMNING_26A_v55.tsv, eller bedömd rad som inte längre hör dit | 0 | OK |

Samlat utfall: **alla kontroller OK**.

### Källa per rad

| Säkerhet | Kategori | Rader |
|---|---|---|
| BESLUT | beslut | 75 |
| GRIDEX | gridex | 963 |
| HÄRLEDD | extern | 7600 |
| INFO | extern | 8 |
| INFO | gridex | 4375 |
| KÄLLA | extern | 31727 |
| LUCKA | lucka | 8 |
| PROV | extern | 39 |
| PROV | gridex | 5117 |

Kategorin står i fältet `kallkategori` per rad. Regelrader (inte INFO eller PROV) med bara `sakerhet_grund` som källa ingår i kontrollen; de är 446 och har kategorin gridex, beslut eller lucka.

## Räknetal

| Säkerhet | v54 | v55 | Skillnad |
|---|---|---|---|
| BESLUT | 71 | 75 | +4 |
| GRIDEX | 960 | 963 | +3 |
| HÄRLEDD | 7673 | 7600 | -73 |
| INFO | 4522 | 4383 | -139 |
| KÄLLA | 31934 | 31727 | -207 |
| LUCKA | 7 | 8 | +1 |
| PROV | 5128 | 5156 | +28 |
| **Summa** | **50295** | **49912** | **-383** |
| UTANFÖR (arkivet) | 3478 | 3991 | +513 |

## Ändrade rader per fynd

En rad kan ändras av flera fynd. "Poster" är antalet ändringsposter (en per rad och fält).

| Fynd | Rader | Poster |
|---|---|---|
| M1 | 70 | 420 |
| M2 | 11 | 30 |
| M3 | 1 | 5 |
| M4 | 130 | 130 |
| M5 | 20 | 40 |
| M6 | 579 | 579 |
| M7 | 140 | 280 |
| M8 | 38 | 83 |
| M9 | 42 | 44 |
| M10 | 0 | 0 |
| M11 | 436 | 520 |
| N01 | 721 | 1420 |
| N02 | 22 | 72 |
| N03 | 18 | 36 |
| N04 | 34 | 48 |
| N05 | 75 | 77 |
| N06 | 4 | 44 |
| N07 | 15 | 48 |
| N08 | 4 | 4 |
| N09 | 8 | 8 |
| N10 | 38 | 76 |
| N11 | 35 | 66 |
| N12 | 10948 | 27871 |
| N13 | 10 | 13 |
| N14 | 17 | 37 |
| N15 | 9 | 9 |
| N16 | 39 | 39 |
| N17 | 29 | 57 |
| N18 | 79 | 158 |
| N19 | 17 | 34 |
| N20 | 4 | 6 |
| N21 | 3 | 9 |
| N22 | 3 | 3 |
| D35 | 4 | 5 |
| BESLUT-2026-12-07 | 6 | 8 |
| S5-01 | 44 | 44 |
| S5-02 | 14 | 79 |
| S5-03 | 5 | 14 |
| S5-04 | 18 | 46 |
| S5-05 | 2 | 6 |
| S5-06 | 1 | 1 |
| S5-07 | 1 | 1 |
| S5-08 | 13 | 13 |
| BESLUT-2026-12-10 | 3 | 5 |
| S5-09 | 1 | 2 |
| S5-10 | 9 | 9 |
| S5-11 | 33 | 66 |
| GRANSKNING-B | 1 | 2 |
| **Unika rader** | **13606** | **32564** |

## Granskningen av PR #1338

| Punkt | Utfall |
|---|---|
| 1 N07, delning per period i alla fält | 15 rader (7 delade par, 1 rad bara från 2027-07-01) |
| 2 M1, alla fält | 70 rader |
| 3 S17-fönstret 2027-01-01–2027-03-31 | 597 rader har radens eget fönster |
| 4 Rollfynd prövade radvis | flyttade 513; behållna med märkning 134; behållna som Gridex roll 23 |
| 5 E2SE6A och S17 utan 26.A-ID | 138 rader fick slutdatum |
| N27-11 | 1 rad |
| Täckning från 2027-04-01 | 1 luckrader, 564 26.A-rader märkta med lucka |
| Hänvisningar till flyttade rader | 16 rader märkta |
| Z04L helgflytt | 3 rader |
| Sistahand och S19 utanför listorna | 11 och 7 rader |
| Omgranskning 1: N07, utfallskolumner och Svk5 | ERC/guideutgåva delade per period; Svk5 delad; A904 260 enhetligt i 1 rader utanför N07 |
| Omgranskning 2: skydd mot flytt | flyttade 513; behållna 157 (nivå 23, skyddsterm eller familj 134) |
| Omgranskning 3: jämförelse mot P 27.A r1 | 1790 rader i oförändrade avsnitt har utgåvan 26.A r4 + 27.A r1 utan slutdatum; 1 luckrad kvar (energidelning) |
| Slutgranskning: sistahand före 2027-07-01 | 6 rader daterade från 2027-07-01 (med familj); meningen i FK-P27-PF-Z04A-260 tidsbestämd |
| Sista kontrollen: bredare sistahandskontroll | fristående "avvisa/avvisas/avvisar" och PROV ingår; Z04A-BILAT-CLARIFICATION, Z04A-F-223, V32-GRÄNS-15 tidsbestämda; FK-P27-PF-Z04A-260 TF2 och Felkod gäller okänt eller ogiltigt områdes-id från 2027-04-01 |
| Sista kontrollen: övergångsundantaget | "Direkt S19-exempel: False" ger inget undantag; syskonraderna behandlas lika |
| Sista kontrollen: V29-AGT-N9–N12 | flyttade som AT-N9–N12 (elnätsföretaget är aktör under test) |
| Slutgranskning: profil E2SE6A efter övergången | 181 rader anger båda utgåvorna |
| E2SE6A per riktning och period | 112 rader delade i sändning/mottagning t.o.m. 2027-03-31 och mottagning 2027-04-01–04-14 |

## Diagnostik (inte krav)

- N01-mönstret i sändrader utanför N01:s lista, rättade med samma text: 264 rader.
- Samma motsägelse ("Ingen kontroll" och ERC 41/42 i samma rad) utanför listorna, rättad som variant av N01–N04: 20 rader.
- 26.A-rader utan 27.A-motsvarighet med samma ID-mönster: 609 (alla nivåer); regelraderna bland dem, 564, fördelade på 1 täckningsluckor.
- Rader utan 26.A-ID som citerar 26.A och saknar slutdatum, men vars regeltext inte kräver E2SE6A eller S17: 4453. Var och en är bedömd i `BEDOMNING_26A_v55.tsv` (från 2027-04-01: 274; oförändrad i 27.A: 4086; nämner ändrad del, läst: 93); ingen ska ha slutdatum.
- Rader med "ingen kontroll" där ERC 41/42 bara nämns som förbud ("får inte ge ERC 41", "utan ERC 41"), och som negationsfiltret i `ingen_kontroll_och_erc_41_42` därför undantar: 25 (`PF-Z01L-237`, `PF-Z01LK-237`, `PF-Z02L-237`, `PF-Z02LK-237`, `PF-Z03L-237`, `PF-Z03LK-237`, `PF-Z03C-237`, `PF-Z04L-237`, `PF-Z04LK-237`, `PF-Z04C-237`, `PF-Z04A-237`, `PF-Z04D-237`, `PF-Z05L-237`, `PF-Z05LK-237`, `PF-Z05C-237`, `PF-Z06E-237`, `PF-Z06F-237`, `PF-Z06G-237`, `PF-Z08H-237`, `PF-Z08LK-237`, `PF-Z14V-237`, `PF-Z14VH-237`, `PF-Z03-Z25-237`, `PF-Z04-Z25-237`, `PF-Z05-Z25-237`). De kräver inte ERC 41/42 och är inte ändrade; kontrollen `ingen_kontroll_undantag_kanda` ger fel om ett annat slags undantag uppstår.

