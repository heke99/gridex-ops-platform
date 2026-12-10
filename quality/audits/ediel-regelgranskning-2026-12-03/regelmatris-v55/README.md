# Regelmatris v55 (omgång 20)

Omgång 20 är steg 5 i rättningsplanen (`../rattningsplan-2026-12-07/RATTNINGSPLAN.md`). Den rättar matrisfynden M1–M11 (`../jamforelse-main-2137cb87/MATRIS_ANMARKNINGAR.md`) och N01–N22 (`../granskning-main-f7d0e58/GRANSKNING_EGNA_DOKUMENT.md`) i byggmatris v54, och avgör kvittensens version under övergången 2027-04-01–04-14 (D35). Rättelserna efter granskningen av PR #1338 och efter slutgranskningen i steg 5 (`GRANSKNING_v55.md`, fynd-id S5-nn) är införda. Öppna punkter för ägaren står i `AGARBESLUT_v55.md`. Allt är dokumentarbete: ingen produktionskod och ingen sändning.

Versions-id: `regelmatris-v55-omg20-271b3b3921d6`. Status: **låst** (`last: true` i `EXPORT_v55.json`). Alla automatiska kontroller: **OK** (se `KONTROLL_v55.md`).

## Filer

| Fil | Innehåll |
|---|---|
| `regler_v55.jsonl.gz` | Matrisen, en post per rad (49912 rader). Samma fält som v54 plus `utgava`, `ansvar`, `gridex_del`, `hantering` och `andringar_v55`. |
| `regler_v55_utanfor.jsonl.gz` | Arkivet UTANFÖR (3991 rader, varav 513 flyttade i omgång 20). |
| `regler_v55_meta.json` | Metadata och fältbeskrivning. |
| `ANDRINGAR_v55.tsv` | En ändringspost per rad och fält: rad-id, fynd-id, fält, före, efter, motiv, källa och citat (32564 poster). `null` betyder att värdet saknades (null i v54 eller ny rad). Listor skrivs som JSON. |
| `BEDOMNING_26A_v55.tsv` | Bedömning per rad av de 4453 rader som citerar 26.A utan 26.A-ID och slutdatum: klass, träffade termer och skäl. |
| `GRANSKNING_v55.md` | Slutgranskningen i steg 5: de två oberoende granskarna, utfall per ID och vad som rättades. Skrivs för hand. |
| `AGARBESLUT_v55.md` | Öppna punkter som kräver ägarbeslut, med rekommendation, och ägarbesluten 2026-12-08. Skrivs för hand. |
| `KONTROLL_v55.md` | De automatiska kontrollerna och räknetalen. |
| `EXPORT_v55.json` | Export med versions-id, källa och sha256 per fil. Facit för generatorn i steg 6. |
| `bygg_v55.py` | Bygget: läser indata, anropar modulerna och skriver utdata. Samma indata ger samma utdata och sha256. |
| `v55_gemensamt.py`, `v55_rattelser.py`, `v55_granskning.py`, `v55_kontroller.py` | Källcitat och hjälpfunktioner, rättelserna, rättelserna efter slutgranskningen i steg 5 och de automatiska kontrollerna. |

Den låsta exporten ligger också under `quality/sources/ediel-regelmatris-v55/` och prövas i CI av `__tests__/ediel-regelmatris-v55-export.test.ts`.

Bygg om från repots rot: `python3 -I quality/audits/ediel-regelgranskning-2026-12-03/regelmatris-v55/bygg_v55.py`. Indata (v54, ID-listorna och jämförelsen) finns i commit `a8d401082`; finns de inte i arbetskatalogen anges `--kalla <utcheckning>/quality/audits/ediel-regelgranskning-2026-12-03`, där `<utcheckning>` är en utcheckning av den commiten. Skriptet stoppar om indatas sha256 avviker. Utdata skrivs till en temporär katalog och flyttas in först när alla kontroller är OK; vid FEL skrivs ingenting. Exporten är låst efter godkänd granskning i steg 5 (`GRANSKNING_v55.md`).

## Exportens schema (`EXPORT_v55.json`)

| Fält | Typ | Innehåll |
|---|---|---|
| `versions_id` | sträng | `regelmatris-v55-omg20-` följt av de 12 första tecknen i sha256 för `regler_v55.jsonl.gz`. |
| `version`, `skapad` | sträng | Version och datum. |
| `last` | bool | `true` bara när alla kontroller är OK och bygget körts med `--last` efter godkänd granskning. |
| `status` | sträng | `låst` eller `väntar på granskning`. |
| `kalla` | objekt | `bas`, `kallcommit`, `fynd` och `indata` (fil och sha256 per indatafil) samt kommandot för `bygge`. |
| `filer` | objekt | Per fil: `sha256`, `byte` och för datafilerna `rader`. Omfattar data, meta, ändringar, kontroll, README och skriptet. |
| (per rad) `kallkategori` | sträng | I `regler_v55.jsonl.gz`: `extern`, `gridex`, `beslut` eller `lucka`. |
| `kontroller` | objekt | Antal fel per kontroll. `kontroller_ok` är `true` när alla är 0. |
| `facit` | objekt | `fil`, `ta_med` och `ta_inte_med` (listor med värden i fältet `sakerhet`), `ta_inte_med_skal` och `regel`. |

## Räknetal per status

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

| Fynd | Rader | Åtgärd |
|---|---|---|
| M1 | 70 | Formatfel i 7111 ger negativt CONTRL, inte APERAK 41/242, i alla fält. Övriga avsteg i raden står kvar. |
| M2 | 11 | Fält 316: kontroll frivillig, 41/316 tillåtet. |
| M3 | 1 | Kolumnerna Förväntat källutfall och ERC samma som regeln (41/225 tillåtet). |
| M4 | 130 | Prövade radvis med skydden; rader utan skydd flyttade till UTANFÖR. |
| M5 | 20 | Behållna och märkta: AI- och BI-listan läses och kontrolleras av Gridex. |
| M6 | 579 | Märkta `hantering` = manuell (E74/S07). |
| M7 | 140 | Märkta `ansvar` = nätet; mottagarregeln står kvar. |
| M8 | 38 | Nätets frist skild från Gridex bevakning; helgflytt i tredagarsfristerna. |
| M9 | 42 | Prövade radvis med skydden; rader utan skydd flyttade till UTANFÖR. |
| M10 | 0 | Ingen matrisändring (namnrymd `mp:` i registret, steg 6). |
| M11 | 436 | Prövade radvis: rader utan Gridex del flyttade, övriga behållna. Elva mätvärdesrader som Gridex tar emot behållna efter granskare B. |
| N01 | 721 | Kontroll frivillig i fältkatalogen; båda utfallen tillåtna (inklusive samma mönster i sändrader). |
| N02 | 22 | Som M2. |
| N03 | 18 | Grå O-fält: saknat ger aldrig avvisning, felaktigt får ge 42. |
| N04 | 34 | Grå D-fält: villkoret delat. |
| N05 | 75 | Fält som inte används ger aldrig 42 eller negativt APERAK. |
| N06 | 4 | Avslutande blank ger negativt CONTRL; nytt prov för ledande blank. |
| N07 | 15 | Omöjliga intervall delade per period i alla fält och utfallskolumner (ny rad -FRAN-2027-07-01); Svk5 delad; A904 260 enhetligt. |
| N08 | 4 | Slutdatum borttaget. |
| N09 | 8 | null blev tom sträng. |
| N10 | 38 | 2026-04-01–2027-03-31. |
| N11 | 35 | Slutdatum 2027-03-31 för E2SE6A (radens eget fönster för S17); APERAK-versionens rader delade eller angivna för båda utgåvorna (granskare B). |
| N12 | 10948 | 26.A-rader och rader som kräver E2SE6A/S17 har slutdatum; oförändrade avsnitt gäller i båda utgåvorna, med 27.A-fältkatalogens citat per fält; lucka för energidelning. Granskare B: E2SE6A i kolumner anges för båda utgåvorna; T-02, BYGG-P-02 och P-21 får en rad från 2027-04-01. |
| N13 | 10 | S17 januari–mars, S19 från 2027-04-01. |
| N14 | 17 | Sistahand från 2027-07-01; felkoden för fält 260 enhetlig (ERC 42, A904 260). |
| N15 | 9 | Lagdatum satta. |
| N16 | 39 | Lagdatum 2027-01-01 efter radvis kontroll (39 av 59). |
| N17 | 29 | Prövade radvis: nätets mottagningsrelevanta skyldigheter behållna och märkta. |
| N18 | 79 | Märkta som nätets sändinnehåll med Gridex del; EIFS-D-11-18-009 (anvisad elleverantör) undantagen (granskare B). |
| N19 | 17 | Märkta som nätets krav med Gridex del. |
| N20 | 4 | OM-01, Z09B-ESETT-DAILY-14-HANDBOOK och ST-10 behållna (ST-10 efter granskare B); övriga flyttade. |
| N21 | 3 | Regeltexten säger Z14N: – (utelämna). |
| N22 | 3 | giltig_fran 2027-01-01 (via N16). |
| D35 | 4 | Tre nya regler för kvittensens version; N27-11 gäller från 2027-04-01. APERAK-versionen för ett E2SE6A-original under övergången är obestyrkt tills motpartsprov VD-02 är kört (granskare B). |
| BESLUT-2026-12-07 | 6 | Ägarbeslut 2026-12-07: fält 260 från 2027-07-01 (5 rader BESLUT) och S/MIME för UTILTS (ny BESLUT-rad). |
| S5-01 | 44 | S19-varianten (fliken Marknadsfält energidelning samt ENERGI-Z14S, V48-B09 och V48-B09-SVAR): rader utan startdatum gäller från 2027-04-01. |
| S5-02 | 14 | Fält 312 per huvudtyp (P-F-003/*): gällde från 2027-04-01 men angav E2SE6A; anger nu båda utgåvorna och gäller från 2026-04-01. Samma text i P-K-122-1-03. |
| S5-03 | 5 | M1: förbehållet att syntaxfelet avvisar hela utbytet står nu i alla fält som har ett annat fältavsteg med ERC. |
| S5-04 | 18 | M2 utanför listan: fält 316 (R) i Z14 och Z15, kontroll frivillig, också i 27.A-raderna. |
| S5-05 | 2 | UTILTS fält 226: inga kontroller görs av fältet; felkoderna 41/226 och 42/226 borttagna. |
| S5-06 | 1 | Ny rad för fält 260 i Z04A 2027-04-01–06-30, så att fliken PRODAT 27A per undertyp täcker perioden. Efter ägarbeslut 2026-12-10 prövas området för anvisad leverantör i perioden. |
| S5-07 | 1 | FK-P27-PF-Z04A-260: "tas alltid emot" preciserat; fältfel gäller från 2027-04-01. Efter ägarbeslut 2026-12-10 gäller undantaget bara sistahandsrollen. |
| S5-08 | 13 | 27.A-rader utan startdatum gäller från 2027-04-01; kolumnen Giltig från i Z04A-BILATERAL-FRAN-2027-07-01 rättad. |
| BESLUT-2026-12-10 | 3 | Ägarbeslut 2026-12-10: områdesprövningen av fält 260 för anvisad leverantör i Z04A gäller även april–juni 2027 (Ä12, P27-PF-Z04A-260-TOM-2027-06-30 och FK-P27-PF-Z04A-260); V48-U02 från 2027-04-01 (Ä13). |
| S5-09 | 1 | V02 (välj 26.A r4 och E2SE6A) gäller 2026-04-01–2027-03-31; V03 tar över från 2027-04-01. |
| S5-10 | 9 | Nio rader om S19-varianterna (Z13S, Z14S, Z15S, Z18S) utanför fliken gäller från 2027-04-01. |
| S5-11 | 33 | Meddelandebeskrivningarna MSG-P-* utan slutdatum anger båda utgåvorna i stället för "Gällande 26.A r4". |
| GRANSKNING-B | 1 | Granskare B av v55 (B-9): V33-AK-E73-OK citerar BGM 312 och ERC 100 ur U 25.A-5. |

## Rader som flyttas till UTANFÖR

Varje rad i rollfynden (M4, M5, M9, M11, N17, N20) är prövad för sig, i denna ordning:

1. Nivåerna GRIDEX, BESLUT och LUCKA flyttas aldrig.
2. Termerna tillstånd, Z15, Z18, F327 och DGI skyddar mot flytt, eftersom Gridex tar emot eller själv sänder sådana meddelanden (till exempel fält 327 i Z18 som DGI).
3. En huvudrad och dess delrader (-SVAR, -LUCKA, -GRIDEX …) delar utfall, och provsteg med samma Prov-ID delar utfall: behålls en rad i familjen, behålls alla. Ett provfall där alla steg gäller rollen nätägare eller balansansvarig flyttas som helhet (också steg utanför fyndlistan), om inget steg har skyddad nivå; skyddstermerna gäller inte där, eftersom provet prövar den andra rollen.
4. Därefter: M4 och M9 flyttas med fyndets skäl; M5 behålls; N20 enligt granskningen; M11 och N17 flyttas bara när raden är ett provsteg för nätägare eller BRP, eller saknar elhandelsföretag, leverantör, berättigad part, energitjänsteföretag, ombud, DDQ, DGI, APERAK och mottagare.

Rader där Gridex är aktör eller som har skyddad nivå behålls utan märkning; övriga behållna rader märks med `ansvar` och `gridex_del`. Kontrollen `flytt_skydd` fångar en flyttad rad som någon av regel 1–3 skulle ha behållit.

| Fynd | Skäl | Rader |
|---|---|---|
| M4 | Allmän APERAK 05.B för DELFOR/MSCONS ligger utanför rollerna DDQ och DGI; prövad: ingen skyddad nivå eller skyddsterm | 122 |
| M9 | Energidelning: överlåtarens, organisatörens och nätets skyldigheter (Gridex är inte organisatör); prövad: ingen skyddad nivå eller skyddsterm | 40 |
| M11 | ingen Gridex del: nätets, BRP:s eller annan rolls egen skyldighet eller beskrivning | 31 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet AT-N1 flyttas | 4 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet AT-N2 flyttas | 4 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet AT-N3 flyttas | 4 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet AT-N4 flyttas | 4 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet AT-N5 flyttas | 4 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet AT-N7 flyttas | 4 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet AT-N8 flyttas | 4 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet AT-N9 flyttas | 4 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet AT-N10 flyttas | 4 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet AT-N11 flyttas | 4 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet AT-N12 flyttas | 4 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet UT-UN1 flyttas | 5 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet UT-UN2 flyttas | 5 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet UT-UN3 flyttas | 5 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet UT-UN4 flyttas | 5 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet UT-UN5 flyttas | 5 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet UT-UN6 flyttas | 5 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet UT-UN7 flyttas | 5 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet UT-UN8 flyttas | 4 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet UT-UN9 flyttas | 5 |
| M11 | provsteg för rollen balansansvarig part (testaktör); hela provfallet UT-UB1 flyttas | 5 |
| M11 | provsteg för rollen balansansvarig part (testaktör); hela provfallet UT-UB6 flyttas | 5 |
| M11 | provsteg för rollen balansansvarig part (testaktör); hela provfallet UT-UB7 flyttas | 4 |
| M11 | provsteg för rollen balansansvarig part (testaktör); hela provfallet UT-UB8 flyttas | 3 |
| M11 | provsteg för rollen balansansvarig part (testaktör); hela provfallet UT-UB9 flyttas | 4 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet GT-4.1.1 flyttas | 5 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet GT-4.2.1 flyttas | 6 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet GT-4.2.2 flyttas | 6 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet GT-4.2.5 flyttas | 3 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet GT-4.3.1 flyttas | 3 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet GT-4.3.2 flyttas | 3 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet GT-4.3.3 flyttas | 3 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet GT-4.3.4 flyttas | 3 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet GT-4.3.4b flyttas | 3 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet GT-4.3.5 flyttas | 3 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet GT-4.4.1 flyttas | 6 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet GT-4.4.1b flyttas | 6 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet GT-4.5.1 flyttas | 4 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet GT-4.6.1 flyttas | 6 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet GT-4.6.2 flyttas | 6 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet GT-4.6.3 flyttas | 6 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet GT-4.7.1 flyttas | 3 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet GT-5.1.1 flyttas | 3 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet GT-5.1.2 flyttas | 3 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet GT-5.1.3 flyttas | 3 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet GT-5.2.1 flyttas | 3 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet GT-5.2.2 flyttas | 3 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet GT-5.3.1 flyttas | 3 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet GT-5.3.2 flyttas | 3 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet GT-5.3.3 flyttas | 3 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet GT-5.4.1 flyttas | 3 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet GT-6.1.1 flyttas | 3 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet GT-6.1.2 flyttas | 3 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet GT-6.2.1 flyttas | 3 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet GT-6.2.2 flyttas | 6 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet GT-6.3.1 flyttas | 3 |
| M11 | provsteg för rollen balansansvarig part (testaktör); hela provfallet GT-U1.3.2BA flyttas | 3 |
| M11 | provsteg för rollen balansansvarig part (testaktör); hela provfallet GT-U2.1.7BA flyttas | 3 |
| M11 | provsteg för rollen balansansvarig part (testaktör); hela provfallet GT-U2.3.2BA flyttas | 3 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet GT-U4.1.1 flyttas | 3 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet GT-U4.2.1 flyttas | 3 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet GT-U4.2.2 flyttas | 3 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet GT-U5.1.1 flyttas | 3 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet GT-U5.1.3 flyttas | 3 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet GT-U5.1.4 flyttas | 3 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet GT-U5.1.5 flyttas | 3 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet GT-U5.1.5b flyttas | 3 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet GT-U5.1.6 flyttas | 3 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet GT-U5.1.7 flyttas | 3 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet GT-U5.1.10 flyttas | 3 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet GT-U5.1.11 flyttas | 3 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet GT-U5.1.12 flyttas | 3 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet GT-U5.2.2 flyttas | 3 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet GT-U5.2.3 flyttas | 3 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet GT-U5.2.4 flyttas | 3 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet GT-U5.3.1 flyttas | 3 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet GT-U5.3.1b flyttas | 1 |
| N17 | ingen Gridex del: nätets, BRP:s eller annan rolls egen skyldighet eller beskrivning | 1 |
| N20 | eSetts och BRP:s registrering utan Gridex del | 1 |
| N20 | Gasmarknaden ligger utanför första etappen | 1 |
| M11 | provsteg för rollen balansansvarig part (testaktör); hela provfallet GT-U1.5.1BA flyttas | 2 |
| M11 | provsteg för rollen balansansvarig part (testaktör); hela provfallet GT-U1.6.1BA flyttas | 2 |
| M11 | provsteg för rollen balansansvarig part (testaktör); hela provfallet GT-U1.6.2BA flyttas | 3 |
| M11 | provsteg för rollen balansansvarig part (testaktör); hela provfallet GT-U2.5.1BA flyttas | 2 |
| M11 | provsteg för rollen balansansvarig part (testaktör); hela provfallet GT-U2.5.2BA flyttas | 2 |
| M11 | provsteg för rollen balansansvarig part (testaktör); hela provfallet GT-U2.6.1BA flyttas | 2 |
| M11 | provsteg för rollen balansansvarig part (testaktör); hela provfallet GT-U2.6.2BA flyttas | 2 |
| M11 | provsteg för rollen balansansvarig part (testaktör); hela provfallet GT-U2.6.3BA flyttas | 3 |
| M11 | provsteg för rollen balansansvarig part (testaktör); hela provfallet GT-U2.6.4BA flyttas | 3 |
| M11 | provsteg för rollen nätägare (testaktör); hela provfallet GT-U5.4.1 flyttas | 2 |
| M11 | AGT-fall där elnätsföretaget är aktör under test; alla steg gäller testaktören, som i AT-fallen N9–N12 (R-PRODAT-X-090–093) som redan ligger i UTANFÖR | 4 |

<details><summary>M4: Allmän APERAK 05.B för DELFOR/MSCONS ligger utanför rollerna DDQ och DGI; prövad: ingen skyddad nivå eller skyddsterm (122)</summary>

`T-33`, `WD-10`, `WD-11`, `WD-12`, `WD-13`, `WD-14`, `WD-16`, `A05-KONTROLL-DELFOR-201`, `A05-KONTROLL-MSCONS-201`, `A05-KONTROLL-DELFOR-202`, `A05-KONTROLL-MSCONS-202`, `A05-KONTROLL-DELFOR-203`, `A05-KONTROLL-MSCONS-203`, `A05-KONTROLL-DELFOR-204`, `A05-KONTROLL-MSCONS-204`, `A05-KONTROLL-DELFOR-205`, `A05-KONTROLL-MSCONS-205`, `A05-KONTROLL-DELFOR-206`, `A05-KONTROLL-MSCONS-206`, `A05-KONTROLL-DELFOR-207`, `A05-KONTROLL-MSCONS-207`, `A05-KONTROLL-DELFOR-256`, `A05-KONTROLL-MSCONS-256`, `A05-KONTROLL-DELFOR-208`, `A05-KONTROLL-MSCONS-208`, `A05-KONTROLL-DELFOR-257`, `A05-KONTROLL-MSCONS-257`, `A05-KONTROLL-DELFOR-238`, `A05-KONTROLL-MSCONS-238`, `A05-KONTROLL-DELFOR-239`, `A05-KONTROLL-MSCONS-239`, `A05-KONTROLL-DELFOR-240`, `A05-KONTROLL-MSCONS-240`, `A05-KONTROLL-DELFOR-241`, `A05-KONTROLL-MSCONS-241`, `A05-KONTROLL-DELFOR-265`, `A05-KONTROLL-MSCONS-265`, `A05-KONTROLL-DELFOR-266`, `A05-KONTROLL-MSCONS-266`, `A05-KONTROLL-DELFOR-267`, `A05-KONTROLL-MSCONS-267`, `A05-KONTROLL-DELFOR-268`, `A05-KONTROLL-MSCONS-268`, `A05-KONTROLL-DELFOR-224`, `A05-KONTROLL-MSCONS-224`, `A05-KONTROLL-DELFOR-226`, `A05-KONTROLL-MSCONS-226`, `A05-KONTROLL-DELFOR-242`, `A05-KONTROLL-MSCONS-242`, `A05-KONTROLL-DELFOR-264`, `A05-KONTROLL-MSCONS-264`, `A05-KONTROLL-DELFOR-269`, `A05-KONTROLL-MSCONS-269`, `A05-KONTROLL-DELFOR-243`, `A05-KONTROLL-MSCONS-243`, `A05-KONTROLL-DELFOR-244`, `A05-KONTROLL-MSCONS-244`, `A05-KONTROLL-DELFOR-245`, `A05-KONTROLL-MSCONS-245`, `A05-KONTROLL-DELFOR-214`, `A05-KONTROLL-MSCONS-214`, `A05-KONTROLL-DELFOR-218`, `A05-KONTROLL-MSCONS-218`, `A05-KONTROLL-DELFOR-259`, `A05-KONTROLL-MSCONS-259`, `A05-KONTROLL-DELFOR-248`, `A05-KONTROLL-MSCONS-248`, `A05-KONTROLL-DELFOR-309`, `A05-KONTROLL-MSCONS-309`, `A05-KONTROLL-DELFOR-246`, `A05-KONTROLL-MSCONS-246`, `A05-FÄLT-UNH`, `A05-FÄLT-UNH-0057`, `A05-FÄLT-BGM`, `A05-FÄLT-DTM137`, `A05-FÄLT-DTM178`, `A05-FÄLT-SG1`, `A05-FÄLT-ACW-1153`, `A05-FÄLT-ACW-1154`, `A05-FÄLT-SG2`, `A05-FÄLT-NAD-FR`, `A05-FÄLT-NAD-DO`, `A05-FÄLT-CTA`, `A05-FÄLT-COM`, `A05-FÄLT-SG3`, `A05-FÄLT-ERC-9321`, `A05-FÄLT-ERC-3055`, `A05-FÄLT-FTX-AAO`, `A05-FÄLT-FTX-4441`, `A05-FÄLT-FTX-3055`, `A05-FÄLT-FTX-4440`, `A05-FÄLT-SG4`, `A05-FÄLT-AES-1153`, `A05-FÄLT-AES-1154`, `A05-FÄLT-UNT`, `A05-FÄLT-BGM-4343`, `A05-ERC-40`, `A05-ERC-41`, `A05-ERC-42`, `A05-ERC-50`, `A05-ERC-51`, `A05-ERC-52`, `A05-ERC-100`, `A05-ERC-101`, `A05-ERC-999`, `A05-FTX-40-100`, `A05-FTX-40-102`, `A05-FTX-40-103`, `A05-FTX-40-104`, `A05-FTX-40-105`, `A05-FTX-40-106`, `A05-FTX-40-107`, `A05-FTX-40-108`, `A05-FTX-50-400`, `A05-FTX-50-401`, `A05-FTX-51-450`, `A05-FTX-52-550`, `A05-FTX-Tillämplig-ERC-999`, `A05-REGEL-BEGÄRAN-DELFOR`, `A05-REGEL-DELFOR-DOKUMENT`, `A05-REGEL-DELFOR-SERIE`, `A05-REGEL-MSCONS-DOKUMENT`

</details>

<details><summary>M9: Energidelning: överlåtarens, organisatörens och nätets skyldigheter (Gridex är inte organisatör); prövad: ingen skyddad nivå eller skyddsterm (40)</summary>

`ENERGI-LEGAL-LIMITS`, `V48-SE-F-CONTRACT-IDENTITY`, `V48-SE-F-CONTRACT-CONTACT`, `V48-SE-F-CONTRACT-START`, `V48-SE-F-CONTRACT-TERM`, `V48-SE-F-CONTRACT-SERVICES`, `V48-SE-F-CONTRACT-OBLIGATIONS`, `V48-SE-F-CONTRACT-BILLING`, `V48-SE-F-CONTRACT-RENEWAL`, `V48-SE-F-CONTRACT-TERMINATION`, `V48-SE-F-CONTRACT-EARLY`, `V48-SE-F-CONTRACT-NON-PERFORMANCE`, `V48-SE-F-CONTRACT-PRICE-INFO`, `V48-SE-F-CONTRACT-CONSUMER`, `V48-SE-F-SUMMARY-1`, `V48-SE-F-SUMMARY-2`, `V48-SE-F-SUMMARY-3`, `V48-SE-F-INVOICE-01`, `V48-SE-F-INVOICE-02`, `V48-SE-F-INVOICE-03`, `V48-SE-F-INVOICE-04`, `V48-SE-F-INVOICE-05`, `V48-SE-F-INVOICE-06`, `V48-SE-F-INVOICE-07`, `V48-SE-F-INVOICE-08`, `V48-SE-F-INVOICE-09`, `V48-SE-F-INVOICE-10`, `V48-SE-F-INVOICE-11`, `V48-SE-R-MAIN-ACTIVITY`, `V48-SE-R-TRANSPORT`, `V48-SE-R-PAID-SCOPE`, `V48-SE-R-CONTRACT-DOCS`, `V48-SE-R-CHANGE`, `V48-SE-R-BILLING`, `V48-SE-R-PAYMENT`, `V48-SE-R-FINAL`, `V48-SE-R-COMPLAINT`, `V48-SE-R-ARRANGEMENT-SWITCH`, `V48-SE-R-PUBLIC-10`, `V48-B05`

</details>

<details><summary>M11: ingen Gridex del: nätets, BRP:s eller annan rolls egen skyldighet eller beskrivning (31)</summary>

`V44-VD08-F01`, `V44-VD08-F02`, `V44-VD08-F04`, `V44-VD08-R01`, `V44-VD08-R02`, `V44-VD08-R03`, `V44-VD08-R07`, `V44-VD08-R08`, `V44-VD08-R10`, `V44-VD08-R14`, `V44-VD08-R18`, `V44-VD08-R19`, `V44-VD08-R21`, `V44-VD08-R22`, `V44-VD08-R25`, `V44-M-DUAL-AXES`, `V44-M-PROFILE-ARITHMETIC`, `V44-M-FINAL-FIRST-LAST`, `V45-VD08-F02`, `V45-VD08-R02`, `V45-VD08-R04`, `V45-VD08-R05`, `V45-VD08-R06-SVAR`, `V45-D-R-LINEAGE-QH`, `V45-D-R-ETG-SEARCH`, `V49-SE-R-SOURCE-SCOPE`, `V44-B02`, `V44-B04`, `V44-B05`, `V44-B06`, `V49-B02`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet AT-N1 flyttas (4)</summary>

`R-PRODAT-X-106`, `R-PRODAT-X-107`, `R-PRODAT-X-108`, `R-PRODAT-X-109`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet AT-N2 flyttas (4)</summary>

`R-PRODAT-X-110`, `R-PRODAT-X-111`, `R-PRODAT-X-112`, `R-PRODAT-X-113`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet AT-N3 flyttas (4)</summary>

`R-PRODAT-X-114`, `R-PRODAT-X-115`, `R-PRODAT-X-116`, `R-PRODAT-X-117`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet AT-N4 flyttas (4)</summary>

`R-PRODAT-X-118`, `R-PRODAT-X-119`, `R-PRODAT-X-120`, `R-PRODAT-X-121`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet AT-N5 flyttas (4)</summary>

`R-PRODAT-X-122`, `R-PRODAT-X-123`, `R-PRODAT-X-124`, `R-PRODAT-X-125`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet AT-N7 flyttas (4)</summary>

`R-PRODAT-X-126`, `R-PRODAT-X-127`, `R-PRODAT-X-128`, `R-PRODAT-X-129`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet AT-N8 flyttas (4)</summary>

`R-PRODAT-X-130`, `R-PRODAT-X-131`, `R-PRODAT-X-132`, `R-PRODAT-X-133`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet AT-N9 flyttas (4)</summary>

`R-PRODAT-X-134`, `R-PRODAT-X-135`, `R-PRODAT-X-136`, `R-PRODAT-X-137`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet AT-N10 flyttas (4)</summary>

`R-PRODAT-X-138`, `R-PRODAT-X-139`, `R-PRODAT-X-140`, `R-PRODAT-X-141`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet AT-N11 flyttas (4)</summary>

`R-PRODAT-X-142`, `R-PRODAT-X-143`, `R-PRODAT-X-144`, `R-PRODAT-X-145`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet AT-N12 flyttas (4)</summary>

`R-PRODAT-X-146`, `R-PRODAT-X-147`, `R-PRODAT-X-148`, `R-PRODAT-X-149`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet UT-UN1 flyttas (5)</summary>

`R-UTILTS-X-105`, `R-UTILTS-X-106`, `R-UTILTS-X-107`, `R-UTILTS-X-108`, `R-UTILTS-X-109`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet UT-UN2 flyttas (5)</summary>

`R-UTILTS-X-110`, `R-UTILTS-X-111`, `R-UTILTS-X-112`, `R-UTILTS-X-113`, `R-UTILTS-X-114`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet UT-UN3 flyttas (5)</summary>

`R-UTILTS-X-115`, `R-UTILTS-X-116`, `R-UTILTS-X-117`, `R-UTILTS-X-118`, `R-UTILTS-X-119`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet UT-UN4 flyttas (5)</summary>

`R-UTILTS-X-120`, `R-UTILTS-X-121`, `R-UTILTS-X-122`, `R-UTILTS-X-123`, `R-UTILTS-X-124`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet UT-UN5 flyttas (5)</summary>

`R-UTILTS-X-125`, `R-UTILTS-X-126`, `R-UTILTS-X-127`, `R-UTILTS-X-128`, `R-UTILTS-X-129`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet UT-UN6 flyttas (5)</summary>

`R-UTILTS-X-130`, `R-UTILTS-X-131`, `R-UTILTS-X-132`, `R-UTILTS-X-133`, `R-UTILTS-X-134`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet UT-UN7 flyttas (5)</summary>

`R-UTILTS-X-135`, `R-UTILTS-X-136`, `R-UTILTS-X-137`, `R-UTILTS-X-138`, `R-UTILTS-X-139`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet UT-UN8 flyttas (4)</summary>

`R-UTILTS-X-140`, `R-UTILTS-X-142`, `R-UTILTS-X-143`, `R-UTILTS-X-144`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet UT-UN9 flyttas (5)</summary>

`R-UTILTS-X-145`, `R-UTILTS-X-146`, `R-UTILTS-X-147`, `R-UTILTS-X-148`, `R-UTILTS-X-149`

</details>

<details><summary>M11: provsteg för rollen balansansvarig part (testaktör); hela provfallet UT-UB1 flyttas (5)</summary>

`R-UTILTS-X-175`, `R-UTILTS-X-176`, `R-UTILTS-X-177`, `R-UTILTS-X-178`, `R-UTILTS-X-179`

</details>

<details><summary>M11: provsteg för rollen balansansvarig part (testaktör); hela provfallet UT-UB6 flyttas (5)</summary>

`R-UTILTS-X-180`, `R-UTILTS-X-181`, `R-UTILTS-X-182`, `R-UTILTS-X-183`, `R-UTILTS-X-184`

</details>

<details><summary>M11: provsteg för rollen balansansvarig part (testaktör); hela provfallet UT-UB7 flyttas (4)</summary>

`R-UTILTS-X-185`, `R-UTILTS-X-187`, `R-UTILTS-X-188`, `R-UTILTS-X-189`

</details>

<details><summary>M11: provsteg för rollen balansansvarig part (testaktör); hela provfallet UT-UB8 flyttas (3)</summary>

`R-UTILTS-X-190`, `R-UTILTS-X-192`, `R-UTILTS-X-194`

</details>

<details><summary>M11: provsteg för rollen balansansvarig part (testaktör); hela provfallet UT-UB9 flyttas (4)</summary>

`R-UTILTS-X-195`, `R-UTILTS-X-197`, `R-UTILTS-X-198`, `R-UTILTS-X-199`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet GT-4.1.1 flyttas (5)</summary>

`R-PRODAT-X-300`, `R-PRODAT-X-302`, `R-PRODAT-X-301`, `R-PRODAT-X-303`, `R-PRODAT-X-304`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet GT-4.2.1 flyttas (6)</summary>

`R-PRODAT-X-305`, `R-PRODAT-X-308`, `R-PRODAT-X-306`, `R-PRODAT-X-307`, `R-PRODAT-X-309`, `R-PRODAT-X-310`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet GT-4.2.2 flyttas (6)</summary>

`R-PRODAT-X-311`, `R-PRODAT-X-314`, `R-PRODAT-X-312`, `R-PRODAT-X-313`, `R-PRODAT-X-315`, `R-PRODAT-X-316`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet GT-4.2.5 flyttas (3)</summary>

`R-PRODAT-X-317`, `R-PRODAT-X-318`, `R-PRODAT-X-319`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet GT-4.3.1 flyttas (3)</summary>

`R-PRODAT-X-320`, `R-PRODAT-X-321`, `R-PRODAT-X-322`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet GT-4.3.2 flyttas (3)</summary>

`R-PRODAT-X-323`, `R-PRODAT-X-324`, `R-PRODAT-X-325`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet GT-4.3.3 flyttas (3)</summary>

`R-PRODAT-X-326`, `R-PRODAT-X-327`, `R-PRODAT-X-328`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet GT-4.3.4 flyttas (3)</summary>

`R-PRODAT-X-329`, `R-PRODAT-X-330`, `R-PRODAT-X-331`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet GT-4.3.4b flyttas (3)</summary>

`R-PRODAT-X-332`, `R-PRODAT-X-333`, `R-PRODAT-X-334`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet GT-4.3.5 flyttas (3)</summary>

`R-PRODAT-X-335`, `R-PRODAT-X-336`, `R-PRODAT-X-337`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet GT-4.4.1 flyttas (6)</summary>

`R-PRODAT-X-338`, `R-PRODAT-X-341`, `R-PRODAT-X-339`, `R-PRODAT-X-340`, `R-PRODAT-X-342`, `R-PRODAT-X-343`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet GT-4.4.1b flyttas (6)</summary>

`R-PRODAT-X-344`, `R-PRODAT-X-347`, `R-PRODAT-X-345`, `R-PRODAT-X-346`, `R-PRODAT-X-348`, `R-PRODAT-X-349`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet GT-4.5.1 flyttas (4)</summary>

`R-PRODAT-X-350`, `R-PRODAT-X-352`, `R-PRODAT-X-351`, `R-PRODAT-X-353`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet GT-4.6.1 flyttas (6)</summary>

`R-PRODAT-X-354`, `R-PRODAT-X-357`, `R-PRODAT-X-355`, `R-PRODAT-X-356`, `R-PRODAT-X-358`, `R-PRODAT-X-359`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet GT-4.6.2 flyttas (6)</summary>

`R-PRODAT-X-360`, `R-PRODAT-X-363`, `R-PRODAT-X-361`, `R-PRODAT-X-362`, `R-PRODAT-X-364`, `R-PRODAT-X-365`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet GT-4.6.3 flyttas (6)</summary>

`R-PRODAT-X-366`, `R-PRODAT-X-369`, `R-PRODAT-X-367`, `R-PRODAT-X-368`, `R-PRODAT-X-370`, `R-PRODAT-X-371`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet GT-4.7.1 flyttas (3)</summary>

`R-PRODAT-X-372`, `R-PRODAT-X-373`, `R-PRODAT-X-374`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet GT-5.1.1 flyttas (3)</summary>

`R-PRODAT-X-375`, `R-PRODAT-X-376`, `R-PRODAT-X-377`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet GT-5.1.2 flyttas (3)</summary>

`R-PRODAT-X-378`, `R-PRODAT-X-379`, `R-PRODAT-X-380`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet GT-5.1.3 flyttas (3)</summary>

`R-PRODAT-X-381`, `R-PRODAT-X-382`, `R-PRODAT-X-383`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet GT-5.2.1 flyttas (3)</summary>

`R-PRODAT-X-384`, `R-PRODAT-X-385`, `R-PRODAT-X-386`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet GT-5.2.2 flyttas (3)</summary>

`R-PRODAT-X-387`, `R-PRODAT-X-388`, `R-PRODAT-X-389`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet GT-5.3.1 flyttas (3)</summary>

`R-PRODAT-X-390`, `R-PRODAT-X-391`, `R-PRODAT-X-392`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet GT-5.3.2 flyttas (3)</summary>

`R-PRODAT-X-393`, `R-PRODAT-X-394`, `R-PRODAT-X-395`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet GT-5.3.3 flyttas (3)</summary>

`R-PRODAT-X-396`, `R-PRODAT-X-397`, `R-PRODAT-X-398`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet GT-5.4.1 flyttas (3)</summary>

`R-PRODAT-X-399`, `R-PRODAT-X-400`, `R-PRODAT-X-401`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet GT-6.1.1 flyttas (3)</summary>

`R-PRODAT-X-402`, `R-PRODAT-X-403`, `R-PRODAT-X-404`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet GT-6.1.2 flyttas (3)</summary>

`R-PRODAT-X-405`, `R-PRODAT-X-406`, `R-PRODAT-X-407`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet GT-6.2.1 flyttas (3)</summary>

`R-PRODAT-X-408`, `R-PRODAT-X-409`, `R-PRODAT-X-410`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet GT-6.2.2 flyttas (6)</summary>

`R-PRODAT-X-411`, `R-PRODAT-X-414`, `R-PRODAT-X-412`, `R-PRODAT-X-413`, `R-PRODAT-X-415`, `R-PRODAT-X-416`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet GT-6.3.1 flyttas (3)</summary>

`R-PRODAT-X-417`, `R-PRODAT-X-418`, `R-PRODAT-X-419`

</details>

<details><summary>M11: provsteg för rollen balansansvarig part (testaktör); hela provfallet GT-U1.3.2BA flyttas (3)</summary>

`R-UTILTS-X-226`, `R-UTILTS-X-227`, `R-UTILTS-X-228`

</details>

<details><summary>M11: provsteg för rollen balansansvarig part (testaktör); hela provfallet GT-U2.1.7BA flyttas (3)</summary>

`R-UTILTS-X-265`, `R-UTILTS-X-266`, `R-UTILTS-X-267`

</details>

<details><summary>M11: provsteg för rollen balansansvarig part (testaktör); hela provfallet GT-U2.3.2BA flyttas (3)</summary>

`R-UTILTS-X-291`, `R-UTILTS-X-292`, `R-UTILTS-X-293`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet GT-U4.1.1 flyttas (3)</summary>

`R-UTILTS-X-332`, `R-UTILTS-X-333`, `R-UTILTS-X-334`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet GT-U4.2.1 flyttas (3)</summary>

`R-UTILTS-X-335`, `R-UTILTS-X-336`, `R-UTILTS-X-337`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet GT-U4.2.2 flyttas (3)</summary>

`R-UTILTS-X-338`, `R-UTILTS-X-339`, `R-UTILTS-X-340`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet GT-U5.1.1 flyttas (3)</summary>

`R-UTILTS-X-341`, `R-UTILTS-X-342`, `R-UTILTS-X-343`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet GT-U5.1.3 flyttas (3)</summary>

`R-UTILTS-X-344`, `R-UTILTS-X-346`, `R-UTILTS-X-345`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet GT-U5.1.4 flyttas (3)</summary>

`R-UTILTS-X-347`, `R-UTILTS-X-348`, `R-UTILTS-X-349`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet GT-U5.1.5 flyttas (3)</summary>

`R-UTILTS-X-350`, `R-UTILTS-X-351`, `R-UTILTS-X-352`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet GT-U5.1.5b flyttas (3)</summary>

`R-UTILTS-X-353`, `R-UTILTS-X-354`, `R-UTILTS-X-355`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet GT-U5.1.6 flyttas (3)</summary>

`R-UTILTS-X-356`, `R-UTILTS-X-357`, `R-UTILTS-X-358`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet GT-U5.1.7 flyttas (3)</summary>

`R-UTILTS-X-359`, `R-UTILTS-X-361`, `R-UTILTS-X-360`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet GT-U5.1.10 flyttas (3)</summary>

`R-UTILTS-X-362`, `R-UTILTS-X-363`, `R-UTILTS-X-364`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet GT-U5.1.11 flyttas (3)</summary>

`R-UTILTS-X-365`, `R-UTILTS-X-366`, `R-UTILTS-X-367`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet GT-U5.1.12 flyttas (3)</summary>

`R-UTILTS-X-368`, `R-UTILTS-X-369`, `R-UTILTS-X-370`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet GT-U5.2.2 flyttas (3)</summary>

`R-UTILTS-X-371`, `R-UTILTS-X-372`, `R-UTILTS-X-373`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet GT-U5.2.3 flyttas (3)</summary>

`R-UTILTS-X-374`, `R-UTILTS-X-375`, `R-UTILTS-X-376`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet GT-U5.2.4 flyttas (3)</summary>

`R-UTILTS-X-377`, `R-UTILTS-X-378`, `R-UTILTS-X-379`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet GT-U5.3.1 flyttas (3)</summary>

`R-UTILTS-X-380`, `R-UTILTS-X-382`, `R-UTILTS-X-381`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet GT-U5.3.1b flyttas (1)</summary>

`R-UTILTS-X-383`

</details>

<details><summary>N17: ingen Gridex del: nätets, BRP:s eller annan rolls egen skyldighet eller beskrivning (1)</summary>

`EIFS-D-07-09-002`

</details>

<details><summary>N20: eSetts och BRP:s registrering utan Gridex del (1)</summary>

`Z09B-ESETT-RE-REGISTRATION`

</details>

<details><summary>N20: Gasmarknaden ligger utanför första etappen (1)</summary>

`V32-BESLUT-13`

</details>

<details><summary>M11: provsteg för rollen balansansvarig part (testaktör); hela provfallet GT-U1.5.1BA flyttas (2)</summary>

`R-UTILTS-X-237`, `R-UTILTS-X-238`

</details>

<details><summary>M11: provsteg för rollen balansansvarig part (testaktör); hela provfallet GT-U1.6.1BA flyttas (2)</summary>

`R-UTILTS-X-240`, `R-UTILTS-X-241`

</details>

<details><summary>M11: provsteg för rollen balansansvarig part (testaktör); hela provfallet GT-U1.6.2BA flyttas (3)</summary>

`R-UTILTS-X-243`, `R-UTILTS-X-244`, `R-UTILTS-X-245`

</details>

<details><summary>M11: provsteg för rollen balansansvarig part (testaktör); hela provfallet GT-U2.5.1BA flyttas (2)</summary>

`R-UTILTS-X-301`, `R-UTILTS-X-302`

</details>

<details><summary>M11: provsteg för rollen balansansvarig part (testaktör); hela provfallet GT-U2.5.2BA flyttas (2)</summary>

`R-UTILTS-X-304`, `R-UTILTS-X-305`

</details>

<details><summary>M11: provsteg för rollen balansansvarig part (testaktör); hela provfallet GT-U2.6.1BA flyttas (2)</summary>

`R-UTILTS-X-307`, `R-UTILTS-X-308`

</details>

<details><summary>M11: provsteg för rollen balansansvarig part (testaktör); hela provfallet GT-U2.6.2BA flyttas (2)</summary>

`R-UTILTS-X-310`, `R-UTILTS-X-311`

</details>

<details><summary>M11: provsteg för rollen balansansvarig part (testaktör); hela provfallet GT-U2.6.3BA flyttas (3)</summary>

`R-UTILTS-X-313`, `R-UTILTS-X-314`, `R-UTILTS-X-315`

</details>

<details><summary>M11: provsteg för rollen balansansvarig part (testaktör); hela provfallet GT-U2.6.4BA flyttas (3)</summary>

`R-UTILTS-X-317`, `R-UTILTS-516-001`, `R-UTILTS-X-318`

</details>

<details><summary>M11: provsteg för rollen nätägare (testaktör); hela provfallet GT-U5.4.1 flyttas (2)</summary>

`R-UTILTS-X-385`, `R-UTILTS-X-386`

</details>

<details><summary>M11: AGT-fall där elnätsföretaget är aktör under test; alla steg gäller testaktören, som i AT-fallen N9–N12 (R-PRODAT-X-090–093) som redan ligger i UTANFÖR (4)</summary>

`V29-AGT-N9`, `V29-AGT-N10`, `V29-AGT-N11`, `V29-AGT-N12`

</details>

Behållna rader ur rollfynden:

<details><summary>M4, Gridex roll (1)</summary>

`Ö-05`

</details>

<details><summary>M5, märkt (20)</summary>

`AB-D12-AI`, `AB-D13-AI`, `AB-D14-AI`, `AB-D15-AI`, `AB-D16-AI`, `AB-D17-AI`, `AI14-AI-N-D12`, `AI14-AI-N-D13`, `AI14-AI-N-D15`, `AI14-AI-N-D16`, `AI14-AI-N-D17`, `R-ALLM-X-095`, `R-ALLM-X-096`, `R-ALLM-X-097`, `R-ALLM-X-098`, `R-Z01-X-005`, `R-PRODAT-X-506`, `AB-D06-BI`, `AI14-BI-N-D06`, `AI14-REGEL-NÄTSTRUKTUR`

</details>

<details><summary>M9, Gridex roll (2)</summary>

`V48-AV-F06`, `V48-AV-R07`

</details>

<details><summary>M9, märkt (2)</summary>

`V48-AV-F06-SVAR`, `V48-SE-R-MEASUREMENT-LEGAL`

</details>

<details><summary>M11, märkt (82)</summary>

`EIFS-D-11-05-001`, `EIFS-D-11-05-002`, `EIFS-D-11-05-003`, `EIFS-D-11-05-004`, `EIFS-D-07-01-002`, `EIFS-D-07-03-001`, `EIFS-D-07-04-001`, `EIFS-D-07-07-001`, `EIFS-D-07-07-004`, `EIFS-D-07-08-001`, `EIFS-D-07-09-001`, `EIFS-D-07-10-001`, `EIFS-D-07-12-001`, `EIFS-D-08-05-001`, `EIFS-D-09-01-001`, `EIFS-D-09-02-001`, `EIFS-D-09-03-001`, `EIFS-D-09-04-001`, `EIFS-D-09-05-001`, `EIFS-D-09-06-001`, `EIFS-D-09-07-001`, `EIFS-D-12-09-001`, `V33-GRÄNS-11`, `V33-GRÄNS-12`, `V44-VD08-F03`, `V44-VD08-F05`, `V44-VD08-F06`, `V44-VD08-F07`, `V44-VD08-F08`, `V44-VD08-F09`, `V44-M-F-QUALITY-21`, `V44-VD08-R04`, `V44-VD08-R05`, `V44-VD08-R12`, `V44-VD08-R15`, `V44-VD08-R16`, `V44-VD08-R17`, `V44-VD08-R20`, `V44-VD08-R20-LUCKA`, `V44-VD08-R24`, `V44-KAL-R02`, `V44-KAL-R04`, `V45-VD08-F01`, `V45-VD08-R01`, `V45-VD08-R08`, `V45-PORTAL-R04-SVAR`, `V45-D-R-LINEAGE-TIM-SVAR`, `V45-D-R-LAW-NOW-NEXT`, `V49-PRO-III2-08`, `V49-PRO-III2-16`, `V49-PRO-III4-10`, `V49-OBJ-F-D`, `V49-OBJ-F-G1`, `V49-OBJ-F-G3`, `V49-OBJ-F-G5`, `V49-OBJ-F-H1`, `V49-OBJ-F-H2`, `V49-OBJ-F-H3`, `V49-OBJ-F-H5`, `V49-OBJ-F-H5-SVAR`, `V49-OBJ-F-I3`, `V49-OBJ-F-K3`, `V49-OBJ-F-L1`, `V49-OBJ-F-L2`, `V49-SE-R-SVK-TEST`, `V49-SE-R-ELIGIBLE`, `V49-SE-R-AGENT`, `V49-SE-R-AGENT-SVAR`, `V49-SE-R-AUTHORIZATION`, `V49-SE-R-PERMISSION-STATES`, `V49-SE-R-TARIFF-VERSION-SVAR`, `V49-SE-R-SHARING-BOUNDARY`, `V49-OBJ-R-PROC2`, `V44-B09`, `V44-B10`, `V44-B11`, `V44-I02`, `V44-I02-SVAR`, `V49-B09`, `V49-B09-SVAR`, `V49-U06`, `V49-U06-SVAR`

</details>

<details><summary>M11, Gridex roll (19)</summary>

`H-7.4.3-03`, `H-7.4.3-04`, `H-7.5.4-04`, `V44-VD08-R06`, `V44-VD08-R09`, `V44-VD08-R13`, `V49-PRO-III3-01`, `V49-PRO-III4-12`, `V49-OBJ-F-D-LUCKA`, `V49-OBJ-F-I3-LUCKA`, `V49-OBJ-F-L1-GRIDEX`, `V49-SE-R-SVK-TEST-SVAR`, `V49-SE-R-COST`, `V49-SE-R-TARIFF-VERSION`, `V44-B01`, `V44-I04`, `V44-I08`, `V49-U06-LUCKA`, `V49-U10`

</details>

<details><summary>N17, märkt (28)</summary>

`EIFS-D-07-01-004`, `EIFS-D-07-01-005`, `EIFS-D-07-05-002`, `EIFS-D-07-05-003`, `EIFS-D-07-05-004`, `EIFS-D-07-05-005`, `EIFS-D-07-09-003`, `EIFS-D-07-12-002`, `EIFS-D-07-12-003`, `EIFS-D-07-12-004`, `EIFS-D-11-01-001`, `EIFS-D-11-02-001`, `EIFS-D-11-03-001`, `EIFS-D-11-04-001`, `EIFS-D-11-06-001`, `EIFS-D-11-07-001`, `EIFS-D-11-08-001`, `EIFS-D-11-08-002`, `EIFS-D-11-09-001`, `EIFS-D-11-10-001`, `EIFS-D-11-11-001`, `EIFS-D-11-12-001`, `EIFS-D-11-13-001`, `EIFS-D-12-06-001`, `VE-04`, `FE-04`, `Ei4`, `DGI-VH-OVERLAP`

</details>

<details><summary>N20, Gridex roll (1)</summary>

`OM-01`

</details>

<details><summary>N20, märkt (2)</summary>

`ST-10`, `Z09B-ESETT-DAILY-14-HANDBOOK`

</details>

## Jämförelse av P 26.A r4 och P 27.A r1

Källtexterna (P 26.A r4 och P 27.A r1, båda daterade 2026-11-04) jämfördes rad för rad efter normalisering av versionskod, datum i exemplen, sidnummer och dokumentnamn i sidhuvudet. Skillnaderna finns bara i:

- §2.1 s. 14–15: Z26 omfattar också sistahandsleverantör, transaktionstypen S19 ("S Start eller slut av energidelning S19") och meningen "Ett PRODAT Z04A gällande sistahandsleverantör bör avvisas om inte förutsättningarna att ta emot PRODAT Z04A är uppfyllda.";
- §2.3 s. 36–43: energidelning med S19 i stället för S17, och versionen E2SE7A;
- §2.6 s. 66: koderna Z26 ("Change to default supplier or to supplier of last resort") och S19;
- s. 88–99: hänvisningsnummer och versionsförklaringen ("7A betyder år 2027");
- Bilaga 4 s. 124–125: S19 och fält 260 i Z04A ("anvisad leverantör / sistahandsleverantör");
- exemplen s. 128–143.

Statustabellerna i §2.2 (s. 16–24), produktkodstabellen i §2.6 (s. 71–72, bara radbrytning och fotnotsnummer skiljer) och kontrollerna för Z04D och Z10M i Bilaga 4 är oförändrade. Citat ur P 27.A r1: s. 21 "Obligatorisk i Z06F 242 Product code Produktkod - - - R - D - - D - - - - (transaktionstyp=E64) och Z06G (transaktionstyp=E32)."; s. 66 "E58 Update of masterdata, meter (Z10M)"; s. 122 "Z04A, Z04D - ej blankt". Detta stämmer med `v54/bygghandbok/99_andringar_2027.md` §4 (PV-012): "Övriga fält och APERAK-koder: Oförändrade".

Därför har 1790 rader i Z06-kombinationerna, Z04D/Z10M-avsnitten och fälten 240 och 320 utgåvan "26.A r4 + 27.A r1" utan slutdatum, med citatet i `kalla_citat`. Fält 312 (versionen) byter till E2SE7A och behåller slutdatumet; det täcks av 27.A:s fältkatalog. Z04A-profilen täcks av `P27-E2SE7A-Z04A-el-ANVISAD` och `-SISTAHAND`. Produktkoderna (`P26-R4-Z06-F242-*`) har samma kodtabell i P 27.A r1 s. 71–72 och gäller också i båda utgåvorna. Rader som gäller efter 2027-04-14 och angav profilen E2SE6A anger nu båda utgåvorna (E2SE6A till och med 2027-03-31, E2SE7A därefter). En lucka står kvar bara för energidelningen (S19-raderna har andra ID).

## D35: kvittensens version 2027-04-01–04-14

Avgjort ur källan (T 24.A r7 §1.4 s. 4: "alltid använda aktuell version av en Ediel-anvisning och ska dessutom under en övergångsperiod, två veckor från och med att en ny anvisning börjar gälla, även kunna hantera den närmast föregående giltiga anvisningen. Vid omsändningar gäller grundregeln, om inget annat överenskoms bilateralt, att den version som gäller då meddelandet skickas ska användas."):

- **CONTRL** har alltid `CONTRL:2:2:UN:EDIEL2` (T 24.A r7 s. 15) och påverkas inte av profilbytet (`V55-D35-KVITTENS-CONTRL`).
- **PRODAT-APERAK som sänds från 2027-04-01** har `E2SE7A`, också på original med `E2SE6A` och på original mottagna före 04-01. APERAK som sänds till och med 2027-03-31 har `E2SE6A` (`V55-D35-KVITTENS-APERAK-SAND`, HÄRLEDD). N27-11 gäller nu från 2027-04-01.
- **Mottagning 2027-04-01–04-14**: `E2SE6A` hanteras i PRODAT och PRODAT-APERAK; från 2027-04-15 inte (`V55-D35-KVITTENS-MOTTAG`, HÄRLEDD).
- Källan säger inte uttryckligen vilken version en kvittens på ett `E2SE6A`-original ska ha. Slutsatsen vilar på att kvittensen är ett nytt meddelande som sänds i aktuell version. Den ska styrkas i motpartsprov VD-02.

## Inte rättat, eller kräver ägarbeslut

Rekommendation per punkt står i `AGARBESLUT_v55.md`. Ingen av punkterna är rättad på gissning.

- **N16, 20 rader utan datum.** De bygger på regler som redan gäller (ellagen 1997:857, EIFS 2025:1, handboken) eller blandar perioder: `GS7-09`, `VE-02`, `R-PRODAT-X-002`, `VT-24`, `GT7-03-LUCKA`, `V49-SE-R-COST`, `MSG-U-E66`, `KRAV-1705209`, `GS7-04`, `ES-04`, `E-07-07`, `TM-18`, `FT-03`, `FT-11`, `R-ALLM-X-026-SVAR`, `Z04L-ORDINARY-14D-THREE-WEEKS`, `E34-SUPPLIER-BANKRUPTCY-SEPARATE-SVAR`, `N27-17`, `V32-BESLUT-15`, `Z04A-BILAT-CLARIFICATION`.
- **Gridex val för grå fält (N01–N04, M2, M3).** Källan gör kontrollen frivillig. Matrisen anger båda utfallen som tillåtna. Vilket utfall Gridex väljer per fält är ett designval (GRIDEX); tills det är bestämt behåller koden sitt nuvarande utfall.
- **Täckning från 2027-04-01.** Efter jämförelsen mot P 27.A r1 (se nedan) saknar 564 regelrader ur 26.A en 27.A-rad. De har luckan i kolumnen `lucka` och en LUCKA-rad utan tillfälligt val, eftersom källan inte stöder något: Fält vid energidelning (564).
- **Öppen fråga: tidsserieproduktlistan.** Produktkoderna i P 27.A r1 §2.6 är desamma som i 26.A, men listan "Tidsserieprodukter" (2026-09-28) är en egen källa som kan ändras oberoende av anvisningen. Kopplingen mellan anvisningens koder och listan är inte prövad och tas upp i steg 6–7.
- **N18 och N19 (TROLIG).** Märkta som nätets krav i stället för flyttade, eftersom de beskriver vad Gridex tar emot.
- **N06 (TROLIG).** Provet för avslutande blank ger negativt CONTRL. Utfallet ska styrkas i motpartsprov.
- **M10.** Ingen ändring i matrisen; namnrymden `mp:` för masterplanens ID införs i registret i steg 6.

## Bedömt i steg 5 utan ändring

- **4453 rader utan 26.A-ID som citerar 26.A och saknar slutdatum**, men vars regeltext inte kräver E2SE6A eller S17. Var och en har klass och skäl i `BEDOMNING_26A_v55.tsv` (från 2027-04-01: 274; oförändrad i 27.A: 4086; nämner ändrad del, läst: 93). Ingen ska ha slutdatum. Bedömningen bygger på textjämförelsen nedan och på radens egen text, inte på en ny läsning av P 27.A r1 rad för rad.
- **25 rader med "ingen kontroll" och ERC 41/42 som negationsfiltret undantar** (fält 237 per undertyp: `PF-Z01L-237`, `PF-Z01LK-237`, `PF-Z02L-237`, `PF-Z02LK-237`, `PF-Z03L-237`, `PF-Z03LK-237`, `PF-Z03C-237`, `PF-Z04L-237`, `PF-Z04LK-237`, `PF-Z04C-237`, `PF-Z04A-237`, `PF-Z04D-237`, `PF-Z05L-237`, `PF-Z05LK-237`, `PF-Z05C-237`, `PF-Z06E-237`, `PF-Z06F-237`, `PF-Z06G-237`, `PF-Z08H-237`, `PF-Z08LK-237`, `PF-Z14V-237`, `PF-Z14VH-237`, `PF-Z03-Z25-237`, `PF-Z04-Z25-237`, `PF-Z05-Z25-237`). ERC 41 nämns där bara som förbud ("Frånvaro av 237 får inte ge ERC 41", "Acceptera saknad 237 utan ERC 41"), vilket är samma sak som ingen kontroll (Bilaga 4 s. 121). De är inte ändrade.

## Ägarbeslut 2026-12-07

Båda besluten har ändringsposter med fynd-id `BESLUT-2026-12-07` och källan "Ägarbeslut 2026-12-07".

1. **Fält 260 i Z04A följer lagen.** Kontrollen för anvisad leverantör och sistahandsleverantör gäller från 2027-07-01, inte från 2027-04-01 (SFS 2026:1282 1 §). Det är vad matrisen redan gör. Raderna `P27-PF-Z04A-260`, `P27-PF-Z04A-260-SVAR`, `P27-PF-Z04A-260-LUCKA`, `V32-S-01-LUCKA` och `Z04A-P27-ACK` har nivån BESLUT med beslutet i `sakerhet_grund`. `P27-PF-Z04A-260` och `-SVAR` var HÄRLEDD i v54 och är nu BESLUT; de tre övriga var redan BESLUT.
2. **S/MIME för UTILTS-affärsmeddelanden.** UTILTS-affärsmeddelanden behåller S/MIME, och Gridex kräver inte att en bilateral överenskommelse är registrerad innan de krypteras. Källan (T 24.A r7 §3.1 s. 20) tillåter kryptering av andra meddelanden än PRODAT efter bilateral överenskommelse: "krypteras samtliga typer av PRODAT-meddelanden. Däremot inte tillhörande kvittenser. Aktörer kan överenskomma bilateralt …". Ägaren tar ansvar för att överenskommelserna finns, utan att systemet kontrollerar det. Beslutet står i den nya BESLUT-raden `V55-BESLUT-UTILTS-SMIME`.

## Ägarbeslut mot källan

Källan vinner. Ingen källrad är ändrad för att följa ett ägarbeslut; där en beslutsrad strider mot källan följer raden källan.

| Beslut | Bedömning |
|---|---|
| TR-09: kvittenser (CONTRL, APERAK, UTILTS-ERR) utan S/MIME men med TLS; PRODAT krypteras | Stämmer med T 24.A r7 §3.1 s. 20 ("krypteras samtliga typer av PRODAT-meddelanden. Däremot inte tillhörande kvittenser") och CONTRL-TRANSPORT. |
| TR-09: UTILTS-affärsmeddelanden behåller S/MIME | Ingen konflikt. Källan tillåter kryptering efter bilateral överenskommelse (T 24.A r7 §3.1 s. 20). Enligt ägarbeslut 2026-12-07 kontrollerar systemet inte att överenskommelsen finns; ägaren ansvarar för den (`V55-BESLUT-UTILTS-SMIME`). TLS gäller alltid. |
| Z14: påminnelse efter 24 h är intern och stängs när Z14 kommer | Ingen konflikt. Gridex interna design (GRIDEX); ingen rad gör 24 h till avvisning. |
| Z04L: 24 h från 2026-12-31, bara för Z03L; 3 kalenderdagar för Z03L mottagen till och med 2026-12-30 | Förenligt (EIFS 11 kap. 6 §, EU 2026/855 art. 3). Tredagarsfristen flyttas enligt lag (1930:173) 2 § när sista dagen är en helgdag; det står nu i TF-10, GT7-02-SVAR och Z04L-Z04LK-CONFIRM-3D. En Z03L mottagen 2026-12-28–30 har frist 2027-01-04. Bevakningen är Gridex egen (M8). |
| Energidelning som elhandlare manuellt från 2027-01-01; avdrag enligt 14 kap. 6 § utom i undantagsfallen | Ingen konflikt. Raderna för avdrag (SF-24, V48-AV-*, ED-ANM-*) gäller från 2027-01-01; S17 gäller i PRODAT januari–mars (N13). |
| Beslutsraderna för Z04A och fält 260 (`P27-PF-Z04A-260-LUCKA`, `V32-S-01-LUCKA`, `Z04A-P27-ACK`): sistahandsavvisning från 2027-04-01 | **Konflikt, rättad efter källan och bekräftad av ägaren 2026-12-07.** Kontrollen gäller från 2027-07-01 (SFS 2026:1282 1 §). Ägarens felkod (ERC 42, A904 260) står kvar. |
| DGI förbereds men startar först efter verifiering | Ingen konflikt (beslut 1a1). |
| E74 och S07 avgörs manuellt | Ingen konflikt; källan gör dem bilaterala. Märkta i M6. |

