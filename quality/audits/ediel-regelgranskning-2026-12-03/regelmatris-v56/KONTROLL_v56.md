# Kontroll av regelmatris v56 (omgång 21)

Rapporten skrivs av `bygg_v56.py`. Den ändras inte för hand. Bygget skriver ingenting om någon kontroll är FEL.

## Bas

Den låsta v55 (`regelmatris-v55-omg20-271b3b3921d6`). Bygget kör v55-bygget i minnet med v55:s skript (sha256 enligt den låsta exporten) och kräver att `regler_v55.jsonl.gz` och `regler_v55_utanfor.jsonl.gz` blir byte för byte de låsta, innan rättelserna i omgång 21 görs.

## Automatiska kontroller

Kontrollerna i v55 körs oförändrade utom `n07_en_period_per_rad` (godtar områdesprövningen för anvisad leverantör till och med 2027-06-30 enligt Ä12), `tackning_fran_2027_04_01` (27.A-motsvarighet för `FK-AP-PRODAT-UNH0057`, D-5) och `varje_andring_har_post` (också `andringar_v56`). Nya kontroller i omgång 21 är märkta med (v56).

| Kontroll | Villkor för fel | Antal fel | Utfall |
|---|---|---|---|
| `inga_omojliga_intervall` | giltig_fran och giltig_till är ifyllda och giltig_fran > giltig_till | 0 | OK |
| `inga_26A_utan_slutdatum` | utgava = "26.A r4" och giltig_till är inte 2027-03-31 eller tidigare | 0 | OK |
| `e2se6a_och_s17_utan_slutdatum` | regeltexten kräver E2SE6A, eller S17 vid energidelning, utan att nämna övergången, och giltig_till är inte 2027-04-14 eller tidigare | 0 | OK |
| `radens_eget_fonster` | radens gren eller situation anger 2027-01-01–2027-03-31 men datumfälten säger något annat | 0 | OK |
| `ingen_kontroll_och_erc_41_42` | raden säger "ingen kontroll" och kräver samtidigt ERC 41/42 (inte negerat) | 0 | OK |
| `kolumn_och_regel_samstammiga` | ett utfall som rättats i en kolumn står kvar i regel, förväntat beteende eller testfall | 0 | OK |
| `unika_id` | samma id förekommer mer än en gång i regler_v56 och arkivet tillsammans | 0 | OK |
| `varje_rad_har_kalla` | KÄLLA/HÄRLEDD utan dokument, sida och citat; rad utan kallkategori; eller rad utan både extern källa (dokument och citat) och sakerhet_grund. Rader med bara sakerhet_grund ingår och har kategorin gridex, beslut eller lucka | 0 | OK |
| `giltig_till_ej_null` | giltig_fran eller giltig_till är null (ska vara tom sträng) | 0 | OK |
| `inga_utanfor_i_exporten` | rad med sakerhet UTANFÖR i regler_v56 | 0 | OK |
| `varje_andring_har_post` | rad med andringar_v55 men utan ändringspost, eller rad vars andringar_v56 inte stämmer med ändringsposterna i ANDRINGAR_v56.tsv | 0 | OK |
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
| `z04a_alltid_emot_april_juni` (v56) | rad (INFO undantagen) som gäller någon dag 2027-04-01–2027-06-30, nämner Z04A och säger att det "tas alltid emot" eller att rollbristen i 260 inte ger avvisning (ägarbeslut Ä12: fält 260 prövas för anvisad leverantör även april–juni 2027) | 0 | OK |
| `z04a_260_anvisad_april_juni` (v56) | delad N07-rad eller Svk5 för perioden till och med 2027-06-30 som inte anger att fält 260 prövas mot områden där mottagaren är anvisad leverantör, med ERC 42 och A904 260 (Ä12) | 0 | OK |
| `b4_grund_enligt_a12` (v56) | sakerhet_grund säger "fält 260 från 2027-07-01" (beslut B4) utan att nämna ändringen 2026-12-10 (Ä12) | 0 | OK |
| `blandade_perioder_juli_2027` (v56) | regelrad (INFO undantagen) som gäller både 2027-06-30 och 2027-07-01 och beskriver perioden till och med 2027-06-30 och perioden från 2027-07-01 i samma rad (Ä4), utom de kända: FK-P27-PF-Z04A-260 (fältkatalogens rad anger båda rollerna med datum och prov per period (TF2)); E34-SUPPLIER-BANKRUPTCY-SEPARATE-SVAR (Ä3: delas mot lagtexten, som inte finns i repot) | 0 | OK |
| `z04a_bilat_clarification_delad` (v56) | Z04A-BILAT-CLARIFICATION ska vara två rader som ansluter: till och med 2027-06-30 och från 2027-07-01 (Ä4) | 0 | OK |
| `utilts_313_saknas_ej_fel` (v56) | fältkatalogens UTILTS-rad för fält 313 (BGM/4343) som säger att saknat fält ger negativt APERAK (T 24.A r7 §2.2 s. 18: en utelämnad begäran om APERAK är inget fel; 6B-01) | 0 | OK |
| `utilts_citat_avser_faltet` (v56) | fältkatalogens UTILTS-rad för fält 502 vars citat gäller fält 202, eller rad vars hela citat är det avhuggna utdraget med UNH/S009-element utan fältnummer och raden gäller fält 312 (6B-02, 6B-03) | 0 | OK |
| `utilts_kodlista_513_309` (v56) | fältkatalogens rad för fält 513 (FK-U-F-057-1-08/*) eller 309 (FK-U-F-059-2-08/*) som saknar kodlistan ur Bilaga 1 (E17–E20 s. 127, E26–E28 s. 128) i Tillåtna kodvärden och Kontroll vid mottagning, eller säger "Ingen kodkontroll" (6B-04, 6B-05) | 0 | OK |

Samlat utfall: **alla kontroller OK**.

## Räknetal

| Säkerhet | v55 | v56 | Skillnad |
|---|---|---|---|
| BESLUT | 75 | 76 | +1 |
| GRIDEX | 963 | 963 | +0 |
| HÄRLEDD | 7600 | 7600 | +0 |
| INFO | 4383 | 4383 | +0 |
| KÄLLA | 31727 | 31728 | +1 |
| LUCKA | 8 | 8 | +0 |
| PROV | 5156 | 5156 | +0 |
| **Summa** | **49912** | **49914** | **+2** |
| UTANFÖR (arkivet) | 3991 | 3991 | +0 |

## Ändrade rader per fynd

"Poster" är antalet ändringsposter (en per rad och fält; en ny rad har en post).

| Fynd | Rader | Poster | Åtgärd |
|---|---|---|---|
| Ä4 | 2 | 7 | Ägarbeslut 2026-12-10 (Ä4): Z04A-BILAT-CLARIFICATION delas i anvisning till och med 2027-06-30 och sistahand från 2027-07-01. |
| Ä12 | 13 | 27 | Ägarbeslut 2026-12-10 (Ä12): områdesprövningen av fält 260 för anvisad leverantör gäller även april–juni 2027; "tas alltid emot" och B4-grunden rättade. |
| 6B-01 | 9 | 23 | Saknat fält 313 (BGM/4343) i UTILTS är inget fel: ingen avvisning och ingen 41/313 (T 24.A r7 §2.2 s. 18; Svk4; V33-AK-HEAD-313-ABSENT). |
| 6B-02 | 6 | 6 | Citatet för fält 502 (MKS/C332/3496) avsåg fält 202; bytt mot citat för 502. |
| 6B-03 | 26 | 51 | Avhugget citat för fält 312 och UNH/S009-element utan fältnummer; citatet är fullständigt och gäller bara 0057/312. |
| 6B-04 | 4 | 19 | Fält 513: kodlistan E17–E20 står i U Bilaga 1 s. 127 (som i FK-U-F-057-1-06); "ingen kodkontroll" rättad. |
| 6B-05 | 2 | 10 | Fält 309: kodlistan E26, E27, E28 står i U Bilaga 1 s. 128; "ingen kodkontroll" rättad. |
| 6B-06 | 1 | 1 | V33-AK-HEAD-313-WRONG: citatet avsåg APERAK:s huvud; citat för 313 (AB, NA) och INCORRECT DATA tillagt. |
| 6B-07 | 1 | 1 | E14: citat ur U Bilaga 2 (E10 och E50) tillagt. |
| 6A-01 | 2 | 4 | BD-01 och Svk13: kalla_dokument och kalla_sida stämmer med citatet (T 24.A r7, P 26.A r4). |
| 6A-02 | 1 | 2 | R-Z13V-X-001: inaktuell text om kodens deadlineSource struken ur regeln. |
| C-1 | 2 | 11 | Mottagningsraderna för APERAK-versionen 2027-04-01–04-14 hade sändtext i kolumnerna. |
| C-4 | 2 | 10 | VE-02 delad: ellagen 6 kap. 3 och 3 a §§ till och med 2026-12-31, elmarknadslagen 10 kap. 3–4 §§ från 2027-01-01. |
| C-5 | 1 | 2 | DGI-PROFILE: avkortat förväntat beteende och testfall skrivna ut i sin helhet. |
| D-5 | 1 | 2 | FK-AP-PRODAT-UNH0057 slutar 2027-03-31 och har utgåvan 26.A r4; 27.A täcks av P27-AP-UNH0057. |
| D-9 | 1 | 1 | V48-U02: sakerhet_grund anger ägarbeslutet 2026-12-10 (Ä13), granskare E:s E-4. |
| **Unika rader** | **74** | **177** | |

Nya rader: `Z04A-BILAT-CLARIFICATION-FRAN-2027-07-01`, `VE-02-FRAN-2027-01-01`.

