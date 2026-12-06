# Regelmatris v54

v54 är v53 rensad till byggflikar. Flikar med historik, kodobservationer och innehåll utanför scope ligger i en separat arkivfil, liksom sammanslagna navigeringsflikar, borttagna kolumner och borttagna rader. v53 är inte ändrad.

v54 är byggd i sexton omgångar. Omgång 2 rättar fynden i `kontroll/GRANSKNING_v54.md`: kolumner med krav är återställda, kodflikar och 681 rader utanför DDQ/DGI är arkiverade och Start här pekar på byggflikar i v54. Omgång 3 rättar fynden i `kontroll/GRANSKNING_v54_omg2.md`: Krav från kodflikar har ett krav per rad med utfall och utan masterplan och kodlänkar, ytterligare 448 rader för S01/S04/S06/S08 och 7 356 naturgasrader (senare etapp) är arkiverade, och 47 kolumner med kodutfall är flyttade till arkivet. Omgång 4 för in besluten och källkontrollerna 2026-12-05 (beslutstabellen v54), tar bort ÖPPEN FRÅGA för frågor om 2027 utan svar (daterad regel kvar, lucka L27-01–L27-04) och lägger till flikarna **Fältkatalog DDQ DGI** och **Lucklista**. Omgång 5 rättar fynden i `kontroll/GRANSKNING_v54_omg4.md` (bland annat 27.A-rader för alla PRODAT-undertyper, felkoder för 235/236, 313 och 508 och sidhänvisningar), för in de åtta reglerna i `../beslut/kontroll_samlade_svar.md`, ger varje regel- och fältrad kolumnerna Regel-ID v54, Säkerhet (KÄLLA, HÄRLEDD, BESLUT eller LUCKA), Säkerhetsgrund, Förväntat beteende och Testfall, och exporterar dem till `regler_v54.jsonl.gz` (en post per rad) och `regler_v54_meta.json` och `regler_v54.csv.gz`.

| Fil | Innehåll |
|---|---|
| `Ediel_regelmatris_Gridex_OPS_v54.xlsx` | 482 byggflikar i byggordning, bland dem **Fältkatalog DDQ DGI** (alla fält som DDQ och DGI skickar eller tar emot, nio uppgifter per fält) och **Lucklista** (omgång 4) samt **Krav från kodflikar** med krav ur arkiverade kodflikar (ett krav per rad, med utfall, källa och länk till byggflik). Fliken **Ändringar v54** loggar varje ändring med omgång. Länkar till arkivet står som text: "Arkiv: <flik>". |
| `Ediel_regelmatris_Gridex_OPS_v54_arkiv.xlsx` | 539 flikar som inte är byggflikar. **Arkivregister** visar klass, omgång, skäl och var raderna hamnat. **Borttagna kolumner** innehåller kolumner utan krav (kodutfall, kodbevis, SHA-256, provgränser). **Borttagna rader** innehåller rader som bara gäller S01, S04, S06, S08, stödtjänster, nätägarens egna sändningar eller naturgas (senare etapp), samt de gamla raderna på Start här. **Utanför avgränsning** (omgång 11–14) innehåller 3 478 rader utanför DDQ/DGI med säkerheten UTANFÖR, en rad per regel med alla kolumner och omgången då raden flyttades. |
| `regler_v54.jsonl.gz` (en post per rad) och `regler_v54_meta.json` | En post per regel och fält (50 294 poster) med alla kolumner, säkerhet (KÄLLA, HÄRLEDD, BESLUT, GRIDEX, PROV, INFO, LUCKA), fullständig säkerhetsgrund, giltighet, roll, riktning, förväntat beteende, testfall, källdokument, källsida, källcitat, citattyp och prövad regel (omgång 16). Okomprimerat cirka 139 MB; filen lagras bara gzippad. |
| `regler_v54.csv.gz` | Samma poster utan kolumnen `kolumner` (omgång 16). |
| `regler_v54_utanfor.jsonl.gz` | De 3 478 rader som flyttades till arkivet i omgång 11–14 (säkerhet UTANFÖR), med nivån före flytten, omgången och skälet. |
| `FRAGOR_NU_v54.md` och `fragor_nu_v54.csv` | Obesvarade frågor som behövs nu. Efter omgång 15 är de 0: alla 26 (N-01–N-26) är besvarade av ägaren och införda; md-filen visar hur varje N-fråga är införd, och csv-filen (utf-8 med BOM och semikolon) har bara rubrikraden. |
| `PARKERAT_2027_v54.md` | 5 poster som fortfarande är parkerade (P-06, P-08, P-11, P-12, P-13; svaret säger att något saknas) och de 10 besvarade P-posterna med införd regel och giltighet (omgång 15). |
| `RATTELSER_TILL_EDIEL_v54.md` | 15 begäran om rättelser (R-01–R-15) som ett brev till Ediel kundtjänst. Omgång 15: "Så tillämpar vi det" följer ägarens svar, och underlaget för R-01 och R-10 är rättat. |
| `kontroll/AGARSVAR_INFORDA_omg15.tsv` | En rad per fråga F-001–F-069: kontrollens bedömning, status, införda rader och nivå, rader som står kvar, rättelse och regeln enligt kontrollen. |
| `kontroll/KONTROLL_AGARSVAR_omg15.tsv` | Kontrollen av ägarens svar (bedömning, regel att föra in, källa, citat och fel per fråga). |
| `kontroll/STICKPROV_omg15.tsv` | Eget stickprov av 40 införda rader i omgång 15 med bedömning per rad. |
| `kontroll/KLASSNING_FRAGOR_omg14.tsv` | Klassningen av alla 69 frågor från omgång 13: klass A–D, utgångspunkt, avvikelse, skäl, vart raderna gick och ny post. |
| `FRAGOR_ATT_BESVARA_v54.md`, `FRAGOR_KORT_v54.md`, `fragor_att_besvara_v54.csv` och `OPPNA_FRAGOR_OCH_LUCKOR_v54.md` | **Ersatta i omgång 14** av filerna ovan. De sparas som historik; md-filerna har en markering överst. `fragor_att_besvara_v54.csv` är oförändrad (69 frågor F-001–F-069 från omgång 13). |
| `luckor_v54.csv` | Alla rader med säkerhet LUCKA efter omgång 15 (bara parkerade P-poster), med postens nummer i kolumnen `post`. |
| `kontroll/ANDRINGAR_omg16.tsv.gz` | Varje cell som ändrats i omgång 16. |
| `kontroll/RATTADE_REGLER_omg16.tsv` | Regler vars lydelse ändrats i omgång 16. |
| `kontroll/RATTADE_RADER_omg16.tsv` | En rad per ändrad rad i omgång 16: skäl (S15-nn), fråga eller beslut, nivå före och efter, märkning och förklaring. |
| `kontroll/STICKPROV_omg16.tsv` | Eget stickprov av 40 rader som ändrats i omgång 16 med bedömning per rad. |
| `kontroll/ANDRINGAR_omg15.tsv.gz` | Varje cell som ändrats i omgång 15. |
| `kontroll/RATTADE_REGLER_omg15.tsv` | Regler vars lydelse ändrats i omgång 15 (besvarade luckrader, D-rader och raderna under K-12). |
| `kontroll/ANDRINGAR_omg14.tsv.gz` | Varje cell som ändrats och varje rad som arkiverats i omgång 14. |
| `kontroll/RATTADE_REGLER_omg14.tsv` | Regler vars lydelse ändrats i omgång 14 (luckrader till frågor i klass D som blivit Gridex val, och den delade luckraden för Z09F). |
| `kontroll/ANDRINGAR_omg13.tsv.gz` | Varje cell som ändrats och varje rad som arkiverats i omgång 13. |
| `kontroll/RATTADE_REGLER_omg13.tsv` | Regler vars lydelse ändrats i omgång 13 (rättelselistan i slutgranskningen av omgång 12). |
| `kontroll/STICKPROV_omg13.tsv` | Eget stickprov i omgång 13: 50 KÄLLA- och 30 HÄRLEDD-rader med bedömning per rad. |
| `kontroll/ANDRINGAR_omg12.tsv.gz` | Varje cell som ändrats och varje rad som arkiverats i omgång 12. |
| `kontroll/RATTADE_REGLER_omg12.tsv` | Regler vars lydelse ändrats i omgång 12 (omläsning, luckgenomgång, rättelselistan). |
| `kontroll/STICKPROV_omg12.tsv` | Eget stickprov i omgång 12: fyra urval med bedömning per rad. |
| `kontroll/ANDRINGAR_omg11.tsv.gz` | Varje cell som ändrats och varje rad som arkiverats i omgång 11. |
| `kontroll/RATTADE_REGLER_omg11.tsv` | Regler vars lydelse ändrats i omgång 11 (delning, svar, F-413, F-380, F-055, T1 grupp 125 och 155). |
| `kontroll/STICKPROV_omg11.tsv` | Eget stickprov i omgång 11: tre urval om 50 nya KÄLLA-rader med bedömning. |
| `kontroll/ANDRINGAR_omg10.tsv.gz` | Varje cell som ändrats i omgång 10. |
| `kontroll/RATTADE_REGLER_omg10.tsv` | Regler vars lydelse rättats i omgång 10 (instans i elementregler, delade rader). |
| `kontroll/STICKPROV_omg10.tsv` | Eget stickprov i omgång 10: 50 kvarvarande PROV-kopplingar med bedömning. |
| `kontroll/KONTROLL_omg9.md` | Den oberoende kontrollen av omgång 9. |
| `kontroll/ANDRINGAR_omg9.tsv.gz` | Varje cell som ändrats i omgång 9. |
| `kontroll/RATTADE_REGLER_omg9.tsv` | Regler vars lydelse rättats i omgång 9 (MC-05, BD-04, TM-11, VT-26). |
| `kontroll/STICKPROV_omg9.tsv` | Eget stickprov i omgång 9: 100 utdrag och 50 LUCKA-rader med bedömning. |
| `kontroll/ANDRINGAR_omg8.tsv.gz` | Varje cell som ändrats i omgång 8. |
| `kontroll/RATTADE_REGLER_omg8.tsv` | Regler som rättats i omgång 8, med gammal och ny lydelse och beslutet. |
| `kontroll/STICKPROV_omg7.tsv` | Stickprov på 300 rader som fick KÄLLA i omgång 7, lästa mot källan (3 fel). |
| `kontroll/ANDRINGAR_omg7.tsv.gz` | Varje cell som ändrats i omgång 7. |
| `kontroll/STICKPROV_omg6.tsv` | Stratifierat stickprov på 300 KÄLLA-rader lästa mot källan (omgång 6). |
| `kontroll/ANDRINGAR_omg6.tsv.gz` | Varje cell som ändrats i omgång 6. |
| `kontroll/SLUTGRANSKNING_v54.md` | Slutgranskningen av omgång 5. |
| `JAMFORELSE_INSTRUKTION.md` | Hur en agent jämför Gridex OPS mot reglerna, med kodställen som är kontrollerade i repot (omgång 5). |
| `LUCKLISTA.md` | Lucklistan: luckor som återstår, tillfälligt val, vem som kan svara och om luckan gäller 2027. Tas upp med ägaren sist. |
| `flyttlista_v54.tsv` | Varje arkiverad flik, flyttad eller arkiverad rad och borttagen eller återställd kolumn, med omgång. |
| `bygghandbok/` | Kopia av v53-handboken. Hänvisningar till arkiverade flikar har prefixet "Arkiv: ". |
| `Cheat_sheet_Ediel_Gridex_OPS_v54.md` | Lathunden, med samma rättning. |
| `KONTROLL_v54.md` | Antal flikar, rättningar per fynd, kontrollutfall och SHA-256. |
| `kontroll/GRANSKNING_v54.md` | Den oberoende granskningen av omgång 1. |
| `kontroll/GRANSKNING_v54_omg2.md` | Den oberoende granskningen av omgång 2. |
| `kontroll/GRANSKNING_v54_omg4.md` | Den oberoende granskningen av omgång 4. |

Märkningarna i cellerna ("Beslut 2026-12-05 (ID)", "Enligt källa (ID)", "ÖPPEN FRÅGA …") är desamma som i v53. Från omgång 4 har varje ÖPPEN FRÅGA luckans ID ("…; lucklistan L-ID"). Från omgång 5 står stängda frågor som "Beslut 2026-12-05 (Svk10, stängd i omgång 5 …)" och avgränsningar som "Avgränsning (Q-D-03, omgång 5)", och frågor om 2027 utan svar står som "Daterad regel med källa (ID)". Se `../regelmatris-v53/README.md`.


Omgång 6 rättar `kontroll/SLUTGRANSKNING_v54.md`: säkerheten bygger på radens innehåll och kontrolleras maskinellt mot källtexten (ny nivå INFO), säkerhetsgrunden är hel, L-Svk9 gäller bara fält 223 och 226, UNA har samma nivå i CONTRL och kuvertet, lucklistan är omräknad och JAMFORELSE_INSTRUKTION har ett fungerande kodexempel. Se KONTROLL_v54.md.

Omgång 7 söker upp rätt plats i källorna för de 7 210 byggrader som i omgång 6 stod som LUCKA L-V54-04 (regeln återfanns inte på angiven plats), och för L-V54-02/03 där det gick. 2 525 rader har fått rättad eller kompletterad hänvisning och Säkerhet KÄLLA, 308 HÄRLEDD; 4 377 rader står kvar som LUCKA, nu grupperade efter ämne (L-V54-10, L-V54-12–L-V54-20) i stället för en samlingspost. L-V54-02 är delad i L-V54-02 och L-V54-21–L-V54-23. Stickprov 300 rader: 3 fel (1,0 %). Se KONTROLL_v54.md och LUCKLISTA.md.

Omgång 8 för in läs- och kontrollbesluten 2026-12-05: kontrollrundan V1–V6 (3 741 rader, har företräde) och läsningen A, B och C1–C4 (1 719 rader). Två nya nivåer: GRIDEX (420 rader, Gridex eget design- eller implementationskrav) och PROV (5 043 rader, testfall i flikar för prov, gränsfall, acceptans och kvittenser, kopplade till regeln de prövar i kolumnen Prövar regel; 1 655 är "okopplad"). Varje rad har kolumnerna Källdokument, Källsida, Källcitat och Prövar regel; alla KÄLLA- och HÄRLEDD-rader har citat och sida. 87 regler är rättade (gammal lydelse i `kontroll/RATTADE_REGLER_omg8.tsv`). LUCKA: 2 210 rader under 43 poster. Se KONTROLL_v54.md och LUCKLISTA.md.

Omgång 9 rättar fynden i `kontroll/SLUTGRANSKNING_v54_omg8.md`: MC-05 har åter 23-DDQ-PRODAT och BD-04 sin DGI-avgränsning; 24 rader med uttryckligt designval har GRIDEX och 2 rader med innehåll utanför underlaget har LUCKA; 145 BESLUT-rader med ordagrann EIFS-text utan frist har KÄLLA; INFO-rader som är regler har fått nivå; PROV pekar aldrig på INFO och förväntat utfall är hämtat ur rätt kolumn; LUCKA-raderna är prövade mot källan (2 210 → 1 509); fältregler för PRODAT har §2.2-raden som citat. Fältet `citat_typ` anger citatets slag. Se KONTROLL_v54.md och LUCKLISTA.md.

Omgång 10 rättar fynden i `kontroll/KONTROLL_omg9.md`: elementregler med fast värde anger vilken segmentinstans de gäller (P-DE-045-22: DTM Tidzon, fält 206, 2005=ZZZ; 82 rader); P26-R4-E2SE6A-Z10M-F224-FÖRSTA citerar Bilaga 4 om 224 och 225; MC-05 har HÄRLEDD; PROV är kopplade bara när provraden anger regelns ID, fältnummer eller kod och regeln har samma variant (1 022 kopplade, 4 093 okopplade); INFO-rader som är regler har nivå eller hänvisning; BESLUT som inte gäller radens fält är rättade; LUCKA-rader som följer av §3.3, segmenttabellerna, Bilaga 2 eller §2.2 har KÄLLA eller HÄRLEDD, och 11 rader med delvis stöd är delade (ID med `-LUCKA`). Se KONTROLL_v54.md och LUCKLISTA.md.

Omgång 11 avgränsar matrisen till DDQ/DGI och för in den manuella genomgången av luckorna: 3 156 rader utanför avgränsningen är flyttade till arkivet med säkerheten UTANFÖR (fliken Objekt per förfarande v49 tömdes och finns bara i arkivet); alla 1 511 tidigare luckrader är triagerade manuellt; svaren i svarssyntesen är införda (besvarade luckor stängda, delvis besvarade delade i svarsdel `-SVAR` och lucka, motsägelser med rättelsepost K-07–K-19); F-413, F-380 och F-055 är rättade. LUCKA: 1 511 → 303. Se KONTROLL_v54.md, LUCKLISTA.md och FRAGOR_ATT_BESVARA_v54.md.

Omgång 12 för in omläsningen av omgång 11:s KÄLLA- och HÄRLEDD-rader, genomgången av alla 303 luckrader och alla 280 frågor och rättelselistan i slutgranskningen av omgång 11: testcellerna för Z09D (och Z03L och Z09F/G) har cellens eget värde, raderna följer K-12, K-16 och K-19, naturgasraderna med 242 är rättade och flyttade till arkivet, och 32 rader är flyttade till arkivet. LUCKA: 303 → 110; varje LUCKA-rad pekar på en av 67 frågor. Se KONTROLL_v54.md, LUCKLISTA.md och FRAGOR_ATT_BESVARA_v54.md.

Omgång 13 (sista rättelseomgången) för in rättelselistan i slutgranskningen av omgång 12: villkoret om 6 MW i V48-U05-LUCKA, samma startdatum 2026-12-31 för alla rader med 24-timmarsregeln för Z04L och giltig till 2026-12-30 för tredagarsregeln (K-19), källregler för Z03C-Z04C-K-NAD-Z03-O och VS-1303, Ediel-delen av de delvisa GRIDEX-raderna som egna rader (-EDIEL), och 278 rader till arkivet (provfall för nätägaren ur nätägarens TGT-blad, S01/S04/S06/S08, naturgas och nätföretagets egna processer). Frågefilen har 69 frågor. Se KONTROLL_v54.md, LUCKLISTA.md och FRAGOR_ATT_BESVARA_v54.md.

Omgång 14 rensar frågelistan. De 69 frågorna i omgång 13 är klassade: A (behövs nu) 26, B (2027) 14, C (rättelse) 15 och D (hör inte hit) 14. Avvikelse från utgångspunkten: F-028 är A, inte B (S17 och S18 är transaktionstyperna för datadelning, Z1xV och Z1xVH, som gäller i dag). Delfrågor som flyttats: delfrågan om S19 i Z15C (F-014) är parkerad som P-03, och delfrågan om passerat Z09F i F-020 hör till F-025 (N-15). Frågelistan har 26 frågor som behövs nu (N-01–N-26), 15 parkerade 2027-poster (P-01–P-15) och 15 rättelser (R-01–R-15). Luckrader till D-frågor: 7 är GRIDEX (Gridex val: F-020, F-023, F-038, F-042, F-047; en av dem är en ny rad för AI- och BI-listor) och 12 är flyttade till arkivet som UTANFÖR (F-013, F-033, F-035, F-040, F-048, F-050, F-052, F-053); F-024 hade inga luckrader. Se FRAGOR_NU_v54.md, PARKERAT_2027_v54.md, RATTELSER_TILL_EDIEL_v54.md, LUCKLISTA.md och KONTROLL_v54.md.

Omgång 15 för in ägarens svar. Ägaren har besvarat alla 69 frågor (2026-12-06). Kontrollen av svaren gav 46 STÄMMER med uttrycklig källa, 17 STÄMMER som Gridex tolkning, 6 DELVIS och 0 STÄMMER INTE. 81 luckrader är stängda: KÄLLA 6, HÄRLEDD 18 och BESLUT 57 ("Ägarens beslut 2026-12-06 (F-nnn)"). 34 av BESLUT-raderna hör till frågor med uttrycklig källa men gäller just den punkt som kontrollen anger som Gridex beslut (oftast kodvalet). LUCKA före och efter: 91 → 10; kvar är bara raderna i de parkerade 2027-posterna P-06, P-08, P-11, P-12, P-13, där svaret säger att något fortfarande saknas. Tre GRIDEX-rader till D-frågor (OM-06-LUCKA, VS-4306, V49-SE-R-AGENT) har fått källregel (HÄRLEDD), och 12 rader under K-12 följer ägarens beslut F-063 (R-09; två av dem är BESLUT). DELVIS-svaren är rättade enligt kontrollen (F-006, F-037, F-039, F-040, F-055, F-064), och hänvisningarna §3.5 → §3.3 och H §4.2.2 (F-035) är rättade (rättat i omgång 16: F-035 är rättad bara i `kontroll/AGARSVAR_INFORDA_omg15.tsv`, eftersom frågans rader ligger i arkivet). Rättelseposterna R-01–R-15 står kvar som brev till Ediel; matrisen följer den källa svaret anger (rättat i omgång 16: gäller inte R-08 och R-11, där svaret inte anger vilken källa som har företräde). Inga frågor som behövs nu är obesvarade. Se FRAGOR_NU_v54.md, PARKERAT_2027_v54.md, RATTELSER_TILL_EDIEL_v54.md, LUCKLISTA.md, kontroll/AGARSVAR_INFORDA_omg15.tsv och KONTROLL_v54.md.

Omgång 16 är den sista rättelseomgången. Omgång 16 rättar slutgranskningen av omgång 15 (`kontroll/SLUTGRANSKNING_v54_omg15.md`, R1–R6). 1076 rader är ändrade; 1052 av dem har fått ny nivå, ny märkning eller ny regeltext, och 24 har bara fått ägarens svar F-018 i grunden. Nivåbyten: BESLUT → HÄRLEDD 212, BESLUT → KÄLLA 802, HÄRLEDD → BESLUT 7, KÄLLA → BESLUT 2, KÄLLA → HÄRLEDD 1. BESLUT används nu bara där ägaren själv har gjort valet: Beslut 2026-12-05 eller "Ägarens beslut 2026-12-06 (F-nnn)" (29 rader). Där ägarens svar inte innehåller valet är raden HÄRLEDD och grunden börjar med "Gridex tolkning 2026-12-06 (F-nnn)" (216 rader). Raderna om spärrlistan följer ägarens tillfälliga driftval Svk34 (BESLUT), det svenska kravet på Z04L inom 24 timmar gäller från 2027-01-01 (ägarens svar F-018), och S07-delen av fält 530a är Gridex tolkning (T §7.5). Se INTYG_v54.md, KONTROLL_v54.md och kontroll/RATTADE_RADER_omg16.tsv.
