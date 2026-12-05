# Oberoende granskning av regelmatris v54 och arkivet

Datum: 2026-12-05. Granskaren har inte byggt v54. Underlag: `Ediel_regelmatris_Gridex_OPS_v54.xlsx` (578 flikar), `Ediel_regelmatris_Gridex_OPS_v54_arkiv.xlsx` (444 flikar), `flyttlista_v54.tsv`, `KONTROLL_v54.md`, `bygghandbok/`, `Cheat_sheet_Ediel_Gridex_OPS_v54.md` och `../regelmatris-v53/Ediel_regelmatris_Gridex_OPS_v53.xlsx`. Mottagarroller kontrollerades mot UTILTS 25.A r5 §3.1.1–3.1.3 (sid. 15–19).

Radnummer avser Excel-rader. "Borttagna kolumner" avser arkivfliken med samma namn.

## Omfång och metod

| Del | Stickprov |
|---|---|
| Arkiverade flikar, lästa | 127: SLÅ IHOP 27 av 27, KOD-OBSERVATION 25 av 40, UTANFÖR 35 av 152, HISTORIK 40 av 223. Urvalet är jämnt fördelat i Arkivregistrets ordning. Dessutom lästes 20 flikar riktat, bland annat Källavvikelser, Källgranskning v4–v7, Källskillnader PRODAT-avslut, Öppna källfrågor för UTILTS/avräkning, Identitetstyper för avräkning och S01-värdeposter i katalogen. |
| De 60 raderna "DDQ/DGI bara i arkivet" | Alla 60 lästes i sina arkivflikar. |
| Rader som nämner S02/S03/S05/S07/E66 i arkivet | Rader med ID som saknas i v54 togs ut maskinellt (72 flikar) och sakgranskades. |
| BYGG-flikar i v54 | 65 lästa (början, mitten och slutet av varje flik). Alla 577 flikar skannades maskinellt efter kodlänkar, stödtjänster, NBS/eSett, S01/S04/S06/S08 och gas. |
| Kolumnborttagning | Alla 505 borttagna kolumner (49 204 värden) jämfördes mot texten i v54. Kolumner med regelord och värden som saknas i v54 granskades manuellt. |
| Länkar | Alla hyperlänkar i båda filerna kontrollerades med openpyxl. |
| Handbok och lathund | Alla arkivfliknamn söktes i `bygghandbok/*.md`, README och cheat sheet. |

## Sammanfattning

| Klass | Antal |
|---|---|
| FEL | 6 |
| SAKNAS I V54 | 5 |
| BÖR ARKIVERAS | 6 |
| NOT | 9 |

Det viktigaste fyndet är att kolumnborttagningen har tagit bort krav. Fyra byggflikar har förlorat själva utfalls-, status- eller beslutskolumnen: UTILTS U3 U5 fältceller, E74 typ- och produktvillkor, Kvittensskillnader för prognos/aggregat samt Frister Z01 och Z02. Texten finns nu bara i arkivets "Borttagna kolumner". Kontrollen i KONTROLL_v54 ("R/D/O-celler … 0 avvikelser") omfattade bara kvarvarande BYGG-celler och kunde därför inte upptäcka detta.

I de 127 arkivflikarna fanns ingen gällande DDQ/DGI-byggregel, kod, kvittens, frist eller något testfall som saknas i v54. De 60 raderna i KONTROLL_v54 är rätt klassade. Däremot ligger omkring 97 byggflikar kvar i v54 som till största delen är kodobservationer, och omkring 750 rader i v54 gäller bara S01, S04, S06, S08 eller stödtjänster.

---

## FEL

**FEL-1. Start här rad 2: fel version.**
Raden lyder "Ediel-regelmatris för Gridex OPS · version 53". Den ska ange v54.

**FEL-2. Start här rad 40–72: navigeringen per meddelande pekar bara till arkivet.**
Alla ingångar per PRODAT-kluster (rad 40–55: Z04D/Z10M, Z04L/LK, Z05L/LK, Z05C, Z08, Z03C/Z04C, Z03L/LK, Z09D, Z09F/G, Z09B, Z09E/Z06E, Z01/Z02, energidelning, DGI Z13/Z14, avslut, Z04A/Z25) och UTILTS-ingångarna för DDQ (rad 56 E30/E66, 57 E31/S03, 59 S02/S07) är text "Arkiv: …" utan länk. Startsidan har ingen fungerande byggingång för dessa meddelanden. Endast "Öppna Flikregister" (rad 76) leder vidare.
Inkonsekvens: rad 58 länkar till byggfliken Byggfacit S01 S05 och S06, som huvudsakligen gäller S01/S06 och alltså ligger utanför rollerna. Byggfacit S02 S07 och S08 (DDQ:s S02/S07) och Byggfacit E31 S03 S04 och E74 (DDQ:s S03) är däremot arkiverade.
Åtgärd: ersätt rad 40–72 med länkar till respektive fält- och regelflik i v54, till exempel "Z04L LK fältmatris" och "Fält i S02 S07 och S08".

**FEL-3. bygghandbok/README.md rad 62 hänvisar till arkivet i stället för byggfliken.**
Byggordningen i avsnitt 2.1 ska följas enligt "flik Arkiv: Byggordning Ediel". Arkivregistret anger själv att fliken är en dubblett av byggfliken **Byggordning**, som finns i v54. Rad 1 i README har samma hänvisning. Hänvisningen ska gå till v54:s Byggordning.

**FEL-4. Arkivregistret, skäl för avräkningsflikarna: faktafel för S05.**
För Källor till UTILTS avräkning, Källankare UTILTS avräkning, S01-värdeposter i katalogen, Avräkningsprodukter S01, Utgångna avräkningsprodukter, S01 värdeslag per produkt, Modellbilder för avräkning, Tidslinje för avräkningsguider, Öppna källfrågor för avräkning, Avräkning i provkällor, UTILTS-avräkning i AGT, Provdataceller för avräkning, Tryckta avräkningsramar och Provankare för avräkning står "UTILTS S01/S05/S06 … Gridex tar inte emot".
Enligt UTILTS §3.1.3 (sid. 19) går S05 från balansansvarig till leverantör, alltså till DDQ. Klassningen håller ändå, eftersom S05-innehållet finns i v54 (Tryckta S05-korsprodukter, Byggregler för avräkning V35-REGEL-02, Marknadsprofiler för avräkning rad 14, Tidsserieprodukter TS-R002/TS-R058). Skälet bör skrivas om till "S01/S06; S05-innehållet finns i v54".

**FEL-5. Frister Z01 och Z02 rad 12–13: äldre källa kvar efter kolumnborttagningen.**
V28-FRIST-06/07 anger fortfarande Handbok 26A s. 197. Rättelsen till gällande 26B §10.2.1, tryckt s. 192, fanns bara i den borttagna kolumnen E "Bedömning" (v53 rad 12–13). Samma gäller Beslut Ei2 om att "dagar" är kalenderdagar. Se även SAKNAS-4.

**FEL-6. Kvittensregler UTILTS objekt, kolumn G "Bedömning": borttagen trots att den bär status.**
Kolumnen innehöll statusklass, till exempel "KÄLLBELAGT VILLKOR" på rad 28 i v53, inte kodbedömning. Kolumnnamnet "Bedömning" har tagits bort mekaniskt i 69 flikar. I regelflikarna (Kvittensregler UTILTS objekt/aggregat/avslut/Z04A och Z25/för prognos, kolumn G) är det källstatus som har gått förlorad.

## SAKNAS I V54

Alla fem fynd beror på kolumnborttagningen. Innehållet finns bara i arkivets "Borttagna kolumner".

**SAKNAS-1. UTILTS U3 U5 fältceller rad 7–629: tryckt fältstatus borttagen.**
Kolumn E "Status i U3" (623 värden) och kolumn F "Status i U5" (569 värden) är borttagna. Fliken anger i rad 2 att "Tryckta streck och villkorsstatus bevaras", men nu återstår bara "Lika i jämförda celler" utan värden. R/D-status för S02, S03, S05, S07 och E66 per fält i r3 och r5 kan därmed inte läsas på fliken.

**SAKNAS-2. E74 typ- och produktvillkor rad 7–582: utfallet borttaget.**
Kolumn H "Resultat" (576 värden) är borttagen. Raderna visar bara kombinationen av produkt, F503, F223 och bilateral grund, utan beslut. Exempel:
- rad 7 (V34-KOMB-001): "Måltyp och den valda produktens typ skiljer. Bygg om med matchande egen produkt."
- rad 40 (V34-KOMB-034): "E74 har inget stöd för S04 …"

E74 är begäran om S03/E31, som DDQ kan skicka (§3.1.3 "Flera olika parter").

**SAKNAS-3. Kvittensskillnader för prognos och Kvittensskillnader aggregat: beslutet borttaget.**
Kolumn C "Tidigare eller allmän källa" och E "Bedömning" är borttagna. Kvar finns bara den ena sidan av källskillnaden.
- Kvittensskillnader för prognos rad 8 (V36-AD-S02-FUTURE, DDQ S02): beslutet "Använd 42 när konkret guidefel styrks och E50 när guide passerats men egen funktionell period är fel" saknas.
- Kvittensskillnader för prognos rad 10 (V36-AD-S07-530A, S07): motsidan "U3 §3.7.2 PDF61 och U5 PDF59 anger D för S07 F530a när mätarställningar skickas" saknas.
- Kvittensskillnader aggregat rad 8 (V34-AD-BASSE-IN-MIX): beslutet "Använd helavvisning för det dokumenterade Basse-inflödet …" saknas.
- Kvittensskillnader aggregat rad 13 (V34-AD-DAY-LIMIT): "flera dygn får inte skickas i samma transaktion" (§3.6.18) saknas.

**SAKNAS-4. Frister Z01 och Z02 rad 7–13: fristerna i klartext borttagna.**
Kolumn E "Bedömning" innehöll fristerna i klartext, till exempel:
- rad 8/10: "Efter mottagen Z01L/Z01LK sänd egen Z02L/LK eller relevant negativ APERAK inom 30 minuter … gällande är H 26B §1.2.1 s. 32"
- rad 11: CONTRL 3/30 minuter
- rad 12–13: leverantörsbyte senast 14 kalenderdagar, högst 14 månader; inflytt senast inflyttningsdagen; Beslut Ei2

Kvar i v54 finns bara JSON från koden och kodlänkar. För rad 7 och 9 återstår bara en URL. Fristerna gäller DDQ:s bevakning av Z02 och egen Z03-sändning.

**SAKNAS-5. Kvittensflikar: regeltext i kolumnen "Bevisgräns" borttagen.**
Kolumnen "Bevisgräns" bar i flera kvittensflikar regeltext, inte bevisgränser. Följande saknas nu i v54:
- Kvittensfält avslut rad 18: "BGM/1004 är X i APERAK. Andra 1225-värden ska redas ut med avsändaren utan negativ CONTRL enbart av den anledningen."
- Kvittensfält UTILTS objekt rad 24: "En tillåten frånvaro i E72 ska inte ge 41/260."
- Kvittensregler UTILTS objekt rad 28: "Felaktigt ACW … Använd varken F203, F226 eller annan rads IDE som ersättning."
- Kvittensregler avslut rad 22 och Kvittensregler Z04A och Z25 rad 22: "APERAK:s frist på trettio minuter räknas från egen PRODAT-ankomst."

Rekommendation: gå igenom de 153 borttagna "Bevisgräns"- och 69 "Bedömning"-kolumnerna igen. Behåll dem i regelflikar (Kvittens\*, Frister\*, \*marknadsflöden, Svensk \*process) och ta bort dem bara i provflikar.

## BÖR ARKIVERAS

**ARK-1. Omkring 97 BYGG-flikar är främst kodobservationer.**
I dessa flikar har mer än hälften av raderna kodlänkar, JUnit- eller Git-uppgifter, PR-nummer eller masterplanstatus. Exempel (antal datarader):
- UNSM kodprov (1774), PRODAT fältprov (1169), Kanoniska beslut (80), Kvittensråd och spärrar (57), EDIFACT byteprov (256), Riktade byteprov (66), AI BI filprov (153), PRODAT 217 fältfacit (266), UTILTS kvittensprov (99), PRODAT/UTILTS beslutsprov, Kuvert före utskick (76), CONTRL sändgränser (158), Tidsprov Ediel (38)
- Gridex regler (121), Gridex acceptans (231), Gridex källpreciseringar (15), Byggansvar i Gridex (16), Interna krav Z01 och Z02 (40), DGI interna krav v30 (83), Interna krav energidelning (56)
- Alla "… lokala förloppsprov"/"… lokala förlopp" (Z08, C, Z03L LK, Z09D, Z09FG, Z09B, E, Z01/Z02, energidelning, Lokala DGI förlopp v30)
- "… kod och byggbeslut" (Z08, C, Z03L LK, Z09D, Z09FG, Z09B, E), "… intern kvalificering", "… kodgranskning"
- Ärendebevakning Z01 och Z02, Versionsuppslag energidelning, DGI avsändarens bevakning, DGI 21 dagar i katalogen, UTILTS daterade fältspärrar, Gridex jämförelse Z13 Z14

Flera av flikarna har även en kolumn med byggregel ("Krav", "Byggvillkor", till exempel Z08 kod och byggbeslut rad 7–26). Den kolumnen ska flyttas till regelflikarna innan fliken arkiveras.

**ARK-2. Start här rad 19–21: masterplanstatus.**
Raderna anger "121 regler VERIFIED och 231 kontrakt PASSED". Det är status för Gridex-koden, inte byggkrav. Samma gäller "Verifieringsläget på main".

**ARK-3. Kanaler och ECP rad 7–33: stödtjänster.**
27 rader gäller ECP-typer för mFRR EAM, aFRR, FCR och Nordic MMS, till exempel T7-ECP-TYP-01 och T7-ECP-TYP-25. Det är utanför DDQ/DGI.

**ARK-4. Omkring 750 rader i 103 BYGG-flikar gäller bara S01, S04, S06, S08 eller stödtjänster.**
Urvalet bygger på variantkolumnerna utan DDQ- eller DGI-typ. Exempel:
- E74 typ- och produktvillkor (192 S04-rader, till exempel rad 19–24 och 40)
- Svenska avräkningsprocesser rad 7–13 (S01 DDX→DEA/DDK/BSP)
- Marknadsprofiler för avräkning rad 7–12 (S01)
- Byggregler för avräkning rad 7 (V35-REGEL-01, S01) och rad 20 (V35-REGEL-14, FCR-N)
- Fältnoter prognos och bud rad 8–13, Samband för prognos och bud rad 17–22, Fältkontroller prognos och bud rad 18 (S08)
- Kvittensregler för avräkning rad 32–36
- Fem produktfält i avräkning rad 7–11
- UTILTS daterade fältspärrar rad 7–12
- Byggfacit S01 S05 och S06 (S01/S06-raderna)

S08-kolumnerna i Grupper för prognos och bud (kolumnerna "S08 r3"/"S08 r5") kan tas bort.

**ARK-5. Nätägarens egna sändningar.**
- Svenska processer för aggregat rad 7 och 35: E31 TIM från DEA till Svenska kraftnät/eSett. DDQ är inte mottagare i den grenen.
- Byggregler för UTILTS objekt rad 7 (V33-BESLUT-01): E30/E72 mellan DDE och MDR.

**ARK-6. Kolumner med kodlänkar i regelflikar.**
Exempel är kolumnen "Körd katalog" i Frister Z01 och Z02 (kolumn G), "Körd kod" i Ärendebevakning Z01 och Z02 och E ändring före leveransstart, och "Kod på main" i Tidsprov Ediel. Kolumnerna är samma slags kodobservation som de 51 borttagna "Gridex OPS"-kolumnerna och bör tas bort enligt samma princip.

## NOT

**NOT-1. Mottagarroller enligt UTILTS §3.1.3.**
Enligt §3.1.3 (sid. 18–19) tar leverantören också emot E66 och E31 (fotnot 8) och kan skicka E73 och E74. Uppdraget anger en snävare rollista. Att v54 behåller flikarna för E66, E31, E73 och E74 är därför riktigt, och de bör inte arkiveras.

**NOT-2. De 60 raderna "DDQ/DGI bara i arkivet" är rätt klassade.**
Alla 60 rader är lästa. Gasraderna (PG-01, GAS-Z05L-\*, Z05-B5-06, V11-O06), NBS-raderna och de historiska körraderna (V22-JUNIT-\*, V29-JUNIT-\*, V30-HCASE-\*) innehåller inga byggkrav. Två rader har en annan klass än skälet antyder: V11-O06 är klassad HISTORIK men skälet är gas, och Provankare för avräkning rad 22 (U5-SV-53-311) bär S05-BPI. Båda täcks i v54 (Fält som styr byggval v43 rad 59, Marknadsprofiler för avräkning rad 14).

**NOT-3. Regel-ID som saknas i v54 men vars innehåll finns där.**
- PV3-F01–F08 (Källavvikelser rad 21–28) finns i sak i PRODAT per undertyp, till exempel PF-Z13V-321 rad 1975, PF-Z14V-321 rad 2125 och Regler för Z13 och Z14 rad 16.
- V31-SKILLNAD-01–06 (Källskillnader PRODAT-avslut rad 7–12) finns i Flöden och byggregler VP-07 rad 160 och Beslut 2026-12-05 (E30, D1).
- WIRE3-11 finns i APERAK fält.
- De 988 P26P27-källcellerna saknar ID i v54, men statusen finns per undertyp.

**NOT-4. Öppna källfrågor som bara finns i arkivet täcks av v54.**
V36-ÖPPEN-02/03/06 (Öppna källfrågor för UTILTS rad 8, 9, 12) och AVR-OPEN-S05 (Öppna källfrågor för avräkning rad 9) täcks av v54 Källfrågor efter v36 rad 8, 9, 12 och 13.

**NOT-5. Treårsregeln för DGI finns kvar.**
Svensk mätvärdesåtkomst DGI rad 11 har förlorat sin "Bevisgräns"-text om att tillstånd ska omfatta tre år bakåt. Regeln finns kvar i EIFS krav per paragraf och Fält för mätdata v49.

**NOT-6. Länkar.**
v54 har 14 793 interna länkar, varav 0 är trasiga och 0 pekar till arkivet. Arkivet har 555 interna länkar, varav 0 är trasiga. I arkiverade SLÅ IHOP-flikar är "Öppna flik" och "v54: …" ren text utan länk, till exempel UTILTS E30 E66 E72 och E73 rad 7. Det är godtagbart men bör anges i arkivets rubrik.

**NOT-7. Lathunden hänvisar till arkivet som underlag.**
Cheat sheet rad 24 anger "Arkiv: Bevis per driftfall" som underlag för prov och drift. Hänvisningen är rätt märkt, men v54 har motsvarigheterna Öppna driftbevis och Kvalificering per driftfall, som bör anges i stället. Rad 22 ("Arkiv: Källavvikelser") är korrekt märkt.

**NOT-8. Handboken refererar arkiverad kodobservation.**
bygghandbok/99_andringar_2027.md rad 238 återger "Gridex nuläge enligt v52" (E2SE7A saknas i koden), alltså innehåll från den arkiverade kodfliken. Det är en kodobservation i handboken, inte en byggregel.

**NOT-9. Historikrad i Flöden och byggregler.**
Rad 1242 (Z18-F324-MODEL) är flyttad från HISTORIK och inleds med "Flyttad från … (HISTORIK)". Enligt Beslut 2026-12-05 (E30) tar Gridex inte emot Z18 som berättigad part. Raden är en källnot och bör märkas som sådan eller flyttas till Källskillnader.

Dessutom bör det beslutas om gasraderna i BYGG. Omkring hälften av raderna i fältmatriserna gäller gas, till exempel Fält Z01 och Z02 (1 224 av 2 272 rader) och Fält för Z04A och Z25 (1 368 av 2 272 rader). Enligt uppdraget kommer gas i en senare etapp, så raderna kan ligga kvar men bör filtreras bort i bygget nu.

## Kontrollerade påståenden i KONTROLL_v54

| Påstående | Utfall |
|---|---|
| 0 trasiga interna länkar | Bekräftat |
| 0 ID som saknas i både v54 och arkivet | Bekräftat i stickproven. Ett ID kan dock finnas kvar medan dess utfallskolumn är borttagen (SAKNAS-1–5). |
| R/D/O-celler 0 avvikelser | Gäller bara kvarvarande celler. R/D-status i borttagna kolumner (SAKNAS-1) omfattas inte. |
| 0 DDQ/DGI-byggregler bara i arkivet | Bekräftat för arkivflikarna. Gäller inte för "Borttagna kolumner" (SAKNAS-2–5). |
| 11 + 2 hänvisningar i handbok och lathund har prefixet "Arkiv:" | Bekräftat. README rad 62 är dock en byggorder till en arkivdubblett (FEL-3). |
