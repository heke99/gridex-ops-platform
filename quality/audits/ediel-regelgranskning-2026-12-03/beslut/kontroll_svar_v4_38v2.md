# Kontroll av reviderade svar: 38-svar v2 och helhetssvar v4 (2026-12-05)

Granskat är bara de rader som ändrats, framtagna med `diff` mellan `svar_38_fragor_2026-12-05.md` och `_v2.md` och mellan `svar_2026-12-05_v3.md` och `_v4.md`. I 38-svaren ändrades 24 rader och i helhetssvaren 9. Den ändrade inledningen i 38-svaren innehåller ingen sakuppgift och ingår inte i tabellen. Sidnummer avser tryckt sida.

Källor: P 26.A rev 4, P27 27.A rev 1, U 25-A-5, T 24.A rev 7 (daterad 2026-12-03), H 26B, TGT 6.0.6, TGT PRODAT Bilaga 1 el 4-0-5, Tidsserieprodukter 2026-09-28, EIFS 2025:1, SFS 2026:1281 och EU 2026/855.

Hämtat 2026-12-05:
- Ei:s föreskriftsregister för el.
- ETG:s minnesanteckningar från 27 oktober 2026 (Portal/Document/3380).
- ISO 9735:1988/Amd.1:1992, förhandsvisning.
- Prop. 2025/26:240.
- eSett NBS Handbook 5.6.

## Ändrade påståenden

| Svar | Ändring | Utfall | Källa | Konsekvens för vår bedömning |
|---|---|---|---|---|
| 38v2 Svk 2 | P §3.5 ger funktion 27 när sekvensfelet hindrar fullständighetskontroll. TGT 1.3.4b visar 34 vid ett avgränsat anläggningsfel. Saknad DE1082 som hindrar kontrollen ger 27/41/314. | STÄMMER | P s. 100 (”inte kan konstatera att alla anläggningar fanns med”), s. 105–106 (ERC och FTX krävs). TGT s. 42: BGM 34, ERC 42, 210. | Oförändrad, stängd. Svaret stämmer nu med vår härledning. |
| 38v2 Svk 3 | T kräver CONTRL även när 0031 saknas. Positivt CONTRL har 0083=1. CONTRL kvitteras inte. Svenska fält kontrolleras i APERAK. | STÄMMER | T §2.1 s. 12 (”mottagaren alltid ska svara med CONTRL”, ”INTE … kvittens på ett mottaget CONTRL”). T §2.1.1 s. 12, kod 1. T §2.1.2 s. 12. | Oförändrad, öppen. Tillägget gäller CONTRL, men frågan gäller 313 i APERAK. |
| 38v2 Svk 9 | T §1.4 beskrivs som ett mottagningsfönster 1–14 april för E2SE6A och bilateral omsändning. | STÄMMER DELVIS | T §1.4 s. 4 (”två veckor från och med”, ”Såvida inte föreskrifter eller andra regler hindrar”, omsändning bilateralt) stämmer. Sidfelet finns kvar: ”P/P27 §2.6 s. 41 och §3.5 s. 98”. Rätt är P s. 43, P27 s. 42 och s. 99. | Oförändrad, stängd med härledning. Fel 1 är inte rättat. |
| 38v2 Svk 10 | `UCI/S002` och `UCI/S003` återger originalets UNB-parter i originalordning. | STÄMMER | T §2.1.3 s. 16 (”shall be the same as the corresponding elements in the UNB segment of the received message”). | Oförändrad, öppen. |
| 38v2 Svk 11 | Förväntad BPI ska stå i PRODAT:s APERAK när 311 är fel. Den allmänna regeln om att spegla BPI behöver stämmas av mot det. | STÄMMER | P och P27 Bilaga 4 s. 122, fält 311 (”anges i APERAK-svarets UNB-segment den kod det borde ha varit”). T §5.2.3 s. 29. | Oförändrad, öppen. |
| 38v2 Svk 13 | A13 kan också användas för en ny Z13V/VH utan nya anläggningar. TGT 4.6.2 och 8.1.2 visar 34/100 på Z14N/A13. Z14N ska komma inom 21 dagar. | STÄMMER | H §11.3.6 s. 202. H s. 194 (Z14 N inom 21 dagar). TGT s. 68 och s. 77. Testdata el 4-0-5, blad nätägare D592 och ESCO D12, cellen Z14N = A13. | Oförändrad, stängd med härledning. |
| 38v2 Svk 14 | ETG bekräftar att det saknas energidelningskod januari–mars. 325 är `RFF+Z09` och 226 i Z15 matchar Z18. Exemplet på s. 142–143 och TGT 9.1.2 gäller vanlig S17. | STÄMMER | ETG 2026-10-27 s. 2 (”inte finnas något i PRODAT-meddelanden som anger att det handlar om energidelning, detta införs först 2027-04-01”). P27 Bilaga 4 s. 125 (226: ”Z15 – samma som i motsvarande eventuell Z18”, 325: ”id ska vara känt”). P27 s. 142 (tillståndet skapat 2027-06-15, S17). TGT s. 78–79. | Oförändrad, öppen. |
| 38v2 Svk 15 | Sidhänvisningen är ändrad till P27 §2.6 s. 58. §2.2 s. 19–20 är tillagd. | STÄMMER | P27 s. 58 (Z03 och Z04 i fält 217) och s. 20 (Z13: ”nätägaren får avgöra mätmetoden”). | Oförändrad, stängd. Fel 2 är rättat. |
| 38v2 Svk 17 | CONTRL-nivån är nu angiven. Med rätt UNZ-räknare blir 0083=1, med fel räknare 0083=4. UTILTS-ERR får referera högst ett originalmeddelande. | STÄMMER | T §2.1.2 s. 13 (”antal meddelanden i en interchange stämmer med räknare i UNZ”). T §2.1.3 s. 16. U §3.4 s. 29 (”Endast ett UTILTS-meddelande får avvisas i ett och samma UTILTS-ERR”). U §3.6.19 s. 48. | Öppen, men smalare. CONTRL-delen är stängd. Applikationsutfallet återstår. |
| 38v2 Svk 18 | A509 hämtas från originalets NAD enligt U §5.3. Båda rollkoderna är tillåtna i A509 enligt ”§5.4 s. 116”. | STÄMMER DELVIS | U §5.3 s. 108–109 (A311 ”Samma som i mottaget meddelande”, A509 ”hämtas från mottaget meddelande, om fältet finns med”) stämmer. Sidan 116 ligger i §5.5, inte §5.4. Den gamla meningen ”§5.4 beskriver den negativa APERAK-grenen” står kvar. | Öppen, men smalare. Hanteringen av A509 är klar. Valet av A904 mellan 311 och 509 återstår. Fel 3 är inte rättat. |
| 38v2 Svk 20 | U108Q gäller CA och BR. UT304Q och UT305Q gäller MP och NA. Äldre U108 hade S01 och 60:806 (rad 531). E66 utesluter SG5/NAD och SG5/PIA. Processkod används för vissa S01/S05, och E66 har suffix -T/-S. | STÄMMER | Tidsserieprodukter, blad Tidsserieprodukter, rad 114 (T=CA, V=BR, J=E66, 15:806) och rad 123–126 (S=MP, T=NA, AA=262, AB=510, AO FRAN_SVK=J). Bladet Borttagna Tidsserieprodukter, rad 531 (U108, S01, 60, 806). Bladet Områdestyper (CA = Snittområde, CO = Kontrollområde). U s. 34, 53, 79 och 81. | Oförändrad, öppen. En ny delfråga tillkommer: är bytet från S01 till E66 avsiktligt? |
| 38v2 Svk 23 | 0035 utelämnas annars. 0031 utelämnas i CONTRL. | STÄMMER DELVIS | T §4.2.1 s. 25 (0031 ”Ska utelämnas i ett CONTRL”, 0035 ”utelämnas annars”) stämmer. Det oförändrade påståendet att TGT §2.17 säger att portalen utelämnar flaggan står kvar. Det säger bara AGT §2.7. | Oförändrad, öppen. Fel 5 är inte rättat. |
| 38v2 Svk 24 | UNOC:3 utan UNA, men med Ediels tryckbara separatorer, räknas som syntaxfel och ger 0083=4 enligt ISO 9735. | STÄMMER DELVIS | T §4.1.1 s. 23 och §4.2.1 s. 24 (UNOC och version 3 för PRODAT, UTILTS och APERAK). T §2.1.2 s. 13 (”korrekta separatorer används (enligt vad som anges i UNA)”). ISO 9735 Amd.1 bilaga D, s. 2, not 1: ”In UNOC … the same information separators as in UNOB will be used unless other separators … are specified in segment UNA”. Sakinnehållet stämmer, men hänvisningen ”klausul 5, not 1” är fel. Noten står i bilaga D (normativ). | Stängs delvis. Saknad UNA med Ediels tecken ger 0083=4. Avvikande men läsbar UNA, och saknad UNA med syntaxversionens egna standardavgränsare, är fortfarande öppna. |
| 38v2 Svk 25 | Reservvägen gäller när mottagarcertifikat saknas. S/MIME krävs för PRODAT men inte för kvittenserna. | STÄMMER | T A.3.2.1 s. 44 och A.4.5 s. 53 (”skickas i klartext … larm”). T A.1 s. 39 (TLS krävs för automatiskt sända meddelanden). T §3.1 s. 20 (”samtliga typer av PRODAT … Däremot inte tillhörande kvittenser”). | Oförändrad, öppen. |
| 38v2 Svk 26 | PRODAT-certifikat utfärdade från 2027-01-07 gäller två år, enligt ”T §1.6 och Bilaga A.3.2.2”. | STÄMMER DELVIS | T §1.6 s. 6 stämmer. Regeln står i A.3.3 s. 45 med fotnot 4 och i A.4.8 s. 54, inte i A.3.2.2. | Oförändrad, stängd med härledning. Ny livscykelregel: förnya certifikatet vartannat år. |
| 38v2 Svk 28 | Prop. 2025/26:240: plikten är ny och gäller från uppsägningsdagen. 10 och 11 §§ samt undantaget för fastkraftsavtal har lagts till. | STÄMMER | Prop. 2025/26:240 s. 256 (”som inte har någon tidigare motsvarighet … Övervägandena finns i avsnitt 7.2. Elleverantören ska samma dag som den säger upp leveransavtalet informera”). SFS 2026:1281 12 kap. 10–12 §§. | Oförändrad, öppen. Kanal och format saknas fortfarande. |
| 38v2 Svk 29 | H §4.1.8 har rättats. EIFS 11 kap. 9 § har formulerats om. Ei-registret säger att föreskrifterna gäller oförändrade. EU 2026/855 art. 2.14 och steg 1.17 har lagts till. | STÄMMER | H s. 88 (§4.1.8). EIFS 2025:1 11 kap. 9 §. Ei:s föreskriftsregister (”gäller oförändrat”, ”uppdateras successivt”, EIFS 2025:1 listad). EU 2026/855 art. 2.14 (berörd part ”får eller förlorar ansvaret”) och tabell III.1 steg 1.17. | Öppen. Fel 6 är rättat. Det är fortfarande obekräftat att steg 1.17 motsvarar Z05L, och helg- och årsskiftesfallet är oavgjort. |
| 38v2 Svk 30 | Exakt APERAK: `BGM+313+…+9'`, `ERC+42::260'`, `FTX+AAO++502::260+INCORRECT DATA E02'`, `DOC+S03:SVK:260+…'`, A509 från originalet och `RFF+DM`. 4343 och ACW utelämnas. | STÄMMER | U §5.5 s. 113 (`BGM+313+1234+9'`, 4343 = N). U s. 115 (`DOC+S01:SVK:260+…`). U s. 117–118 (ERC 42, ”INCORRECT DATA XXX”). U §5.3 s. 109 (A509 från originalet, A505 anges inte vid huvudfel). | Stängs. Svaret anger nu kvittensen exakt och kan byggas direkt. |
| 38v2 Svk 31 | Online Service är belagt för preliminär schablonstruktur och för nytillkomna slutliga andelstal. | STÄMMER | H §7.2.3–7.2.4 s. 152 (strukturanmälan i Online Service senast den 22:a, tillkomna slutliga andelstal i Online Service). eSett NBS Handbook 5.6 kap. 3 och §3.5.5. EIFS 11 kap. 17 §. | Öppen, men smalare. Kanalen för §17 är styrkt. Formatsambandet med 1 kap. 4 § och §§14–16 återstår. |
| 38v2 EIFS 14 och 15 § | Uppgifterna och fristen ”efter mottagen fullständig anmälan om …” har formulerats om. | STÄMMER | EIFS 2025:1 11 kap. 14 och 15 §§. | Oförändrad, öppen. Ingår i Svk 31. |
| 38v2 Ei 2 | Ny formulering: ”anger senast tredje dagen …”. | STÄMMER | EIFS 2025:1 11 kap. 6 §. | Oförändrad, stängd med härledning. |
| 38v2 Ei 3 | Mottaget CONTRL visar att originalet kommit tillhanda, men fastställer inte ankomstögonblicket. | STÄMMER | T §2.1 s. 12 (”innebär även att … meddelandet är ’mottagaren tillhanda’”). T kap. 2 s. 11. | Oförändrad, öppen. |
| 38v2 Ei 4 | Ei bekräftar föreskrift, Svenska kraftnät bekräftar format och den systemansvariga bekräftar mottagningsväg. | STÄMMER | Ei:s föreskriftsregister. Ingen ny föreskrift om anmälan är listad. | Oförändrad, öppen. |
| 38v2 J 3 | Samordningsnummer likställs med personnummer. Fältet har tolv tecken och kontrollsiffra. | STÄMMER | P och P27 §2.6 s. 82. Bilaga 4 s. 126, fält 227. | Oförändrad, öppen. |
| v4 Svk 19 | Tillägg om 325 och 226 enligt Bilaga 4 s. 125, exemplet på s. 142–143 och TGT 9.1.2. Ett eget övergångsprov behövs. | STÄMMER | Samma som 38v2 Svk 14. | Oförändrad, öppen. |
| v4 Svk 20 | Sidhänvisningen är ändrad till P27 s. 58. §2.2 s. 19–20 är tillagd. | STÄMMER | P27 s. 58 och s. 20. | Oförändrad, stängd. Fel 2 är rättat. v4 har fortfarande inte återinfört regeln att sända Z04 i Z13S. |
| v4 Svk 22 | Rätt UNZ-räknare ger 0083=1 och fel räknare ger 0083=4. UCI refererar till 0020 och originalets UNB-parter. | STÄMMER | T §2.1.2 s. 13. T §2.1.3 s. 16. | Öppen, men smalare. Samma bedömning som 38v2 Svk 17. |
| v4 Svk 24 | A509 enligt U §5.3. En otillåten kod är ett eget fall. | STÄMMER DELVIS | U §5.3 s. 108–109 stämmer. ”U §5.4 visar BGM 313/ERC 42” står kvar, men det står i §5.2 s. 107 och §5.5. | Öppen, men smalare. Fel 3 är inte rättat. |
| v4 Svk 27 | Katalogens CA (snittområde) ersätter ”kontrollområde”, och CO anges. Äldre U108 hade S01. NAD och PIA utesluts i E66. | STÄMMER | Som 38v2 Svk 20. Bladet Områdestyper. | Oförändrad, öppen. |
| v4 Svk 33 | UNOC:3 utan UNA, men med Ediels separatorer, räknas som syntaxfel enligt ISO 9735. | STÄMMER DELVIS | Som 38v2 Svk 24. Hänvisningen ”klausul 5, not 1” ska vara bilaga D, not 1. | Stängs delvis. Samma bedömning som 38v2 Svk 24. |
| v4 Svk 37 | Prop. 2025/26:240 bekräftar att anmälningsdagen är uppsägningsdagen. | STÄMMER | Prop. 2025/26:240 s. 256. | Oförändrad, öppen. Formatet är inte styrkt. |
| v4 Svk 38 | H §4.1.8 har rättats. EU art. 2.14 och steg 1.17 har lagts till. Kopplingen till Z05L är obekräftad. | STÄMMER | H s. 88. EU 2026/855 art. 2.14 och tabell III.1 steg 1.17. | Öppen. Fel 6 är rättat. |
| v4 Ei 6 | Ei-registret anger att redan meddelade föreskrifter gäller oförändrade efter 2027-01-01. Föreskrifterna ska uppdateras successivt. | STÄMMER | Ei:s föreskriftsregister för el (”Ei:s föreskrifter, som är meddelande med stöd av bemyndiganden i dem, gäller oförändrat”, ”Föreskrifterna kommer att uppdateras successivt”). | Stängs. EIFS 2025:1 fortsätter gälla från 2027-01-01. Att gamla hänvisningar förs över automatiskt är fortfarande inte belagt. |

**Antal per utfall:** 26 STÄMMER, 7 STÄMMER DELVIS, 0 STÄMMER INTE, 0 KAN INTE PRÖVAS. Alla externa källor kunde hämtas.

## De 7 felaktiga påståendena från förra kontrollen

| Nr i `kontroll_svar_38.tsv` | Fel | Status |
|---|---|---|
| Svk 9.a | P/P27 §2.6 s. 41 och §3.5 s. 98 | Ej rättat |
| Svk 15.b | P27 §2.6 s. 59 | Rättat till s. 58, även i v4 Svk 20 |
| Svk 18.a | U §5.4 som negativ APERAK-gren | Ej rättat. Den nya hänvisningen ”§5.4 s. 116” är också fel, eftersom sidan ligger i §5.5 |
| Svk 19.a | U §3.9 s. 82 som krav på överenskommelse för 1:804 | Ej rättat, raden är oförändrad |
| Svk 23.a | TGT §2.17 som säger att flaggan utelämnas | Ej rättat |
| Svk 27.a | U §5.4 | Ej rättat. Svar 27 är oförändrat och v4 Svk 24 har kvar §5.4 |
| Svk 29.a | H §4.1.9 s. 88 | Rättat till §4.1.8, även i v4 Svk 38 |

Två fel är rättade och fem står kvar. Revisionen har dessutom tre nya hänvisningsfel som inte påverkar sakinnehållet:
- U ”§5.4 s. 116” ska vara §5.5.
- T ”A.3.2.2” ska vara A.3.3 s. 45 och A.4.8 s. 54.
- ISO 9735 ”klausul 5” ska vara bilaga D.

## Numreringen

Numreringen är oförändrad. Svar nr 30 gäller fortfarande S03-skedet, som brevet inte frågade om. Svar nr 31 besvarar brevets fråga 30 om underrättelser. Brevets fråga 31 om TGT UTILTS Bilaga 1 (C513, C543 och C114 med 806/15 mot C534, C567 och C135 med timnumrering) är fortfarande obesvarad i 38-svaren. Helhetssvaret v4 rad 208 beskriver bara avvikelsen, och raden är oförändrad sedan v3.

## Vad som stängts i den här omgången

- **Svar 30, S03-skedet:** svaret anger nu exakt kvittens och den stämmer mot U.
- **Svk 24 och v4 33, UNA, delvis:** saknad UNA med Ediels tryckbara separatorer under UNOC:3 ger negativt CONTRL med 0083=4.
- **Svk 17 och v4 22, CONTRL-delen:** två korrekta UNH med rätt räknare ger 0083=1, och fel räknare ger 0083=4.
- **Svk 18 och v4 24, A509-delen:** A509 hämtas från originalets NAD.
- **v4 Ei 6:** EIFS 2025:1 gäller oförändrad efter lagbytet enligt Ei:s register.

## Fortfarande öppet per mottagare

Listan utgår från `granskning_svar_38.md`. Ingen fråga i brevet är helt stängd. Fem frågor har blivit smalare.

**Svenska kraftnät, 24 frågor (oförändrat antal).** Följande frågor ska formuleras om:
- **Nr 11, flera UNH eller MR:** fråga bara efter applikationsutfallet (kvittenstyp, ERC/A904 och `SG1/DOC`). CONTRL-nivån är klar.
- **Nr 12, 311 och 509:** fråga bara vilket A904 som gäller. A509 är klart.
- **Nr 14, E66:** lägg till frågan om bytet från S01 till E66 för U108Q är avsiktligt.
- **Nr 18, UNA:** fråga bara om avvikande men läsbar UNA, och om saknad UNA med syntaxversionens egna standardavgränsare.
- **Nr 23, underrättelser:** fråga bara om formatsambandet med 1 kap. 4 § och om §§14–16. Online Service för §17 är belagt.
- **Nr 24, TGT-testdata:** fortfarande obesvarad.

Övriga frågor, nr 1–10, 13, 15–17 och 19–22, är oförändrade. De tre icke-blockerande punkterna står kvar.

**Energimarknadsinspektionen, 3 frågor (oförändrat):**
- fält 323,
- startpunkt för tre vardagar,
- föreskrift eller tillfällig kanal för samma-dagsanmälan.

Ei:s register bekräftar att EIFS 2025:1 gäller oförändrad men anger ingen ny föreskrift om anmälan.

**Jurist eller dataskyddsombud, 3 frågor (oförändrat):**
- ändamål och raderingstid för ESCO-data,
- bevarandetid per datamängd,
- rättslig grund för personnummer och samordningsnummer.
