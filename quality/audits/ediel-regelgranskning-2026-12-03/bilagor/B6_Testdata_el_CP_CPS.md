# R6 – Testdata PRODAT el 4-0-5, testdata UTILTS el 3-1-0-v2026, CP och CPS version 5

Rapporten är skriven stegvis. Del A (de två Excel-filerna) är klar. Del B (CP och CPS) läggs till sist i filen.

Förkortningar: TK = testkund, TA = testanläggning, SAA = "sätts av avsändaren", BA = balansansvarig. Anläggnings-id skrivs förkortat `…NNN` = `735999888000000NNN` (PRODAT) och fullt ut i UTILTS. Person- och organisationsnummer är Svenska kraftnäts påhittade testuppgifter.

---

# DEL A – EXCEL-FILERNA

## A1. LÄSKVITTO

Läst med openpyxl (formler och cachade värden), varje icke-tom cell utskriven och läst rad för rad. Inga cellkommentarer finns i någon av filerna. Inga dolda flikar. Inga definierade namn.

| Fil | Flik | Använt område | Icke-tomma celler | Läst | Anmärkning |
|---|---|---|---|---|---|
| TGT_PRODAT_Bilaga_1 … el_4-0-5.xlsx | Versionshantering | A1:E209 | 505 | allt | Rad 121 är dold (läst: "Följande testkunder påverkades: 1, 2, 3, 4, 5, 8, 11-18, 40-42, 47, 50-52, 54"). Kolumn E tom |
| | Testkund 1 - 20 - elleverantör | A1:O506 (innehåll bara i A–H) | 2360 | allt | TK 1, 3, 5, 7, 8, 9, 10, 11, 12, 13, 14, 18, 19, 20 |
| | Testkund 40 - 65 - nätägare | A1:K625 (innehåll i A–G) | 2629 | allt | TK 40, 42, 44–49, 51–53, 55–58, 60–65 |
| | Testkund 70 - 76 - ESCO | A1:F102 | 405 | allt | TK 70/72, 71, 73, 74, 75. Någon TK 76 finns inte |
| | Testfallens testkunder | A1:G89 | 441 | allt | Kolumnerna D, E, F är dolda (lästa); 8 sammanslagna rubrikceller |
| TGT_UTILTS_Bilaga_1 … el_3-1-0-v2026.xlsx | Versionshantering | A1:D87 | 210 | allt | |
| | Testanlägg 1 - 24 - lev och ba | A1:G760 | 2226 | allt | TA 1–5, 7–17, 19, 21–24 |
| | Testanlägg 40 - 57 - nätägare | A1:G463 | 1301 | allt | TA 40, 41, 43–47, 49–51, 53–57 |
| | Testanlägg 4,9,12,14 - ESCO | A1:D137 | 367 | allt | Cellerna är formler som pekar på leverantörsfliken (utom fält 311, 509 och 223); både formler och cachade värden lästa och jämförda |

Inget kunde inte läsas. Excel-filerna innehåller **inga förväntade kvittenser eller felkoder**; de står i testhandledningen (bilaga B3 §5.1–5.4). Kolumnen "kvittens" nedan hänvisar därför till B3 och är inte hämtad ur Excel.

## A2. TESTDATA PER TESTFALL

### A2.1 PRODAT – leverantör (flik "Testkund 1 - 20 - elleverantör")

Gemensamt: nätområde (fält 260) `TES` om inte annat sägs. Kund-id (227) med DE 1131=`SE2`, 3055=`260` (personnummer); TK 20 har 1131=`SE1`, 3055=`260` (organisationsnummer). "Start 10:e" = fält 210 "sätts av avsändaren (10:e i nästa månad)". "Giltighet 28:e" = fält 216 "dag 28 föregående månad, kl 00.00". Tidslängd (508): `1 (2379=802)` = månad, `15 (2379=806)` = kvart. Riktning: → = vi sänder, ← = vi tar emot.

| Testfall | TK | Meddelande | Fasta fältvärden (Excel) | Kvittens |
|---|---|---|---|---|
| 1.1.1 | 20 | → Z01LK (223=`Z23`) | 209 …208; start 10:e; 261 och 226 SAA; kund 5560143041 BOLAGET XXX, BOX 55, 11820 STOCKHOLM, SE; ingen BA, ingen mätmetod | B3 §5.1 |
| | | ← Z02LK (`Z23`) | 209/233 …208; 217 `Z04` (kvart); 226 "samma som i Z01"; anl.adress Guldgränd 12, 11820 STOCKHOLM, SE; samma kund | |
| 1.2.1 | 1 | → Z03L (`Z22`) | 209 …017; start **15:e** i nästa månad; 217 `Z03` (nätägaren avgör); 261, 226 SAA; kund 194507018820 MARGIT PAULSSON, STORA VÄGEN 25, 62020 KLINTEHAMN, SE; 262 valfri, ska finnas som BA i aktörsregistret. Märkta "(optional)": 249 `19450701`, 213 `5800`, 233 …017, anl.adress VÄDERMYREN 1:22, 62020 KLINTEHAMN, SE, fakturamottagare 250 `10011`, CONNY PAULSSON, ÅGATAN 145, 11543 STOCKHOLM, SE | B3 |
| | | ← Z04L register 1 | start 15:e; 249 19450701; 508 1 (802); 213 5800; 214 `1`; 217 `Z01`; 218 `6`; 306 `Z12`; 307 `25A`; 220 `A`; 222 `M`; 259 `201` (höglast); 254 `Z31`; 242 `L917`; 224 `M12345`; 226 samma som i Z03; kund, anl.adress och fakturamottagare som ovan; 262 samma som i Z03 | |
| | | ← Z04L register 2 | 209 …017; 213 `2800`; 214 `1`; 218 `6`; 259 `202` (låglast); 242 `L917`; inget annat | |
| 1.2.2 | 20 | → Z03LK (`Z23`) | 209 …208; start 10:e; 217 `Z03`; 261, 226 SAA; kund som 1.1.1; 262 valfri giltig | B3 |
| | | ← Z04LK (`Z23`) | start 10:e; 508 15 (806); 213 `30000`; 214 `2`; 217 `Z04`; 218 `5`; 306 `Z12`; 222 `D`; 259 `901`; 254 `Z32`; 242 `L639Q`; 224 `M12020`; 226 samma som i Z03; anl.adress Guldgränd 12; 262 samma som i Z03 | |
| 1.2.5 | 19 | ← Z04D (`Z70`) | 209/233 …192; start 10:e; 508 15 (806); 213 `5000`; 214 `1`; 217 `Z04`; 218 `5`; 306 `Z12`; 222 `D`; 259 `901`; 254 `Z32`; 242 `L641Q` (solkraft); 224 `M10190`; **319 Referens till anläggning = …147** (TK 14:s anläggning); 226 SAA; kund 193001017072 Harald Hårfager, Älvsjövägen 44, 11820 STOCKHOLM, SE (samma som TK 14); 262 `91109` | B3 |
| 1.3.1 | 5 | → Z03LK (`Z23`) | 209 "Fel anl.id = …055"; start 10:e; 217 `Z03`; kund 194809072251 KRUKMAKARE ANDERSSON, BOX 55, 11820 STOCKHOLM, SE; 262 valfri giltig | B3 (40/105) |
| 1.3.2 | 7 | → Z03LK (`Z23`) | 209 …079; start 10:e; 213 `6000` (optional); 217 `Z03`; **260 "Fel nätomr.id = TEX"**; kund 196604072782 Annakarin Olsson, Lillgatan 1, 11820 STOCKHOLM, SE | B3 (42/260) |
| 1.3.3 | 7 | → Z03 | 209 …079; start 10:e; **223 "Fel trans.typ = Z26 (Z04A)"**; 260 TES; **226 saknas**; **262 "Fel bal.ansv. = 99999"**; kund som 1.3.2 | B3 (42/223, 41/226, 42/262) |
| 1.3.4 | 7 | → Z03L (`Z22`), anl. 1 | 209 …079; start 10:e; korrekt | B3 (100) |
| | 9 | anl. 2 | 209 …291; **210 "Fel datum = 2003-08-01 (gammalt)"**; kund 195211231864 Pia Bengtsson, Korvvägen 18, 11820 STOCKHOLM, SE | B3 (42/210) |
| | 10 | anl. 3 | 209 …109; start 10:e; **217 `Z04` (kvart)**; kund 195503072026 Anna Andersson, Lyckliga gatan 119, 11820 STOCKHOLM, SE | B3 (100) |
| 1.3.4B | 9 | → Z03L | som TK 9 ovan, ensam | B3 |
| 1.4.2 | 12 | → Z03L / ← Z04L | Z03L: 209 …123, start 10:e, kund 196805249288 Hanna Hållander, Öregrundsgatan 99, 11820 STOCKHOLM. Z04L: **210 `2040-08-01` (fel datum)**; **213 saknas**; 214 `2`; 508 1 (802); `Z01`; 218 `5`; `Z12`; `M`; 259 `101`; `Z31`; `L917`; 224 `M10120`; 226 samma som i Z03 | B3 (42/210, 41/213) |
| | 13 | → Z03L / ← Z04L | Z03L: 209 …130, kund 196501022773 Patrik Sjöberg, Höjdhoppsslingan 5B, 11820 STOCKHOLM. Z04L: start 10:e; 213 `6700`; **214 saknas**; **226 saknas**; 224 `M10130`; övrigt som TK 12 | B3 (41/214, 41/226) |
| | 14 | → Z03L / ← Z04L | Z03L: 209 …147, kund 193001017072 Harald Hårfager, Älvsjövägen 44; **262 `91109`** (inte "valfri"). Z04L korrekt: 213 `7000`, 214 `2`, 224 `M10140`, 226 samma som i Z03, 262 91109 | B3 (100) |
| 1.4.2B | 12 | → Z03L / ← Z04L | Z04L: 210 2040-08-01; 213 saknas; 214 saknas; 226 saknas; postnr kund och anläggning `11543` (i 1.4.2 `11820`) | B3 |
| 1.4.3 | 19 | ← Z04D | som 1.2.5 men **319 saknas** | B3 (41/319) |
| 1.5.1 | 12 | → Z03L / ← Z04L | Z04L korrekt i data: start 10:e, 213 `7000`, 214 `2`, 224 `M10120`, 226 samma som i Z03 (syntaxfelet står i testhandledningen, inte i Excel) | B3 |
| 2.1.1 | 3 | ← Z06F (`E64`) | 209/233 …031; giltighet 28:e; 508 15 (806); 214 `2`; 217 `Z04`; 218 `5`; 306 `Z12`; 222 `D`; 259 `901`; 254 `Z32`; 242 `L639Q`; 226 sätts av avsändarens system; anl.adress Ormingevägen 18, 93130 SKELLEFTEÅ, SE; 262 `91109`. **Förutsättning (kolumn E): anläggningen ska före mottagandet ha mätmetod profil, rapporteringsfrekvens M och månadsavräkning** | B3 |
| 2.1.2 | 1 | ← Z06F (`E64`) | 209/233 …017; giltighet 28:e; 508 1 (802); 214 `2`; `Z01`; 218 `6`; `Z12`; 307 `25A`; 220 `A`; `M`; **259 `101` (enkeltariff)**; `Z31`; `L917`; anl.adress och fakturamottagare som 1.2.1; 262 `91109` | B3 |
| 2.1.3 | 11 | ← Z06G (`E32`) | 209/233 …116; giltighet 28:e; 214 `2`; `Z01`; 218 `5`; `Z12`; `M`; 259 `101`; `Z31`; `L917`; ny anl.adress Folkparksvägen 101, 12677 HÄGERSTEN, SE; 262 `91109`. **Förutsättning (kolumn D): lagrad adress före testet Sulvägen 8, 12640 HÄGERSTEN, SE** | B3 |
| 2.2.1 | 8 | ← Z06F (`E64`) | **209 och 233 "Fel anl.id = …055"**; giltighet 28:e; 508 1 (802); 213 `2`; 214 `2`; `Z01`; 218 `5`; `Z12`; `M`; 259 `101`; `Z31`; `L917`; anl.adress Korvvägen 18, 11820 STOCKHOLM; 262 `91109` | B3 (40/105 eller 42/209) |
| 2.2.2 | 8 | ← Z06F (`E64`) | 209/233 …086; **218 "antal siffror saknas"**; övrigt som 2.2.1 (utan 213) | B3 (41/218) |
| 2.3.1 | 8 | ← Z10 (`E58`, Z10M) | 209 …086; giltighet 28:e; 508 1 (802); 214 `2`; `Z01`; 218 `5`; `M`; 259 `101`; `Z31`; **224 `XX-10150`, 225 `M10150`**; 262 `91109` | B3 |
| 2.3.2 | 18 | ← Z10 (`E58`) | 209 …185; giltighet 28:e; 508 15 (806); 214 `2`; `Z04`; 218 `5`; `D`; 259 `901`; `Z32`; **224 `XX-18000`, 225 `M18000`**; 262 `91109` | B3 |
| 2.4.1 | 3 | ← Z10 (`E58`) | 209 …031; giltighet 28:e; 508 15 (806); 214 `2`; `Z04`; 218 `5`; `D`; 259 `901`; `Z32`; `L639Q`; **224 `M13333` = 225 `M13333`**; 262 `91109` | B3 (42/224) |
| 2.4.2 | 8 | ← Z10 (`E58`) | som 2.3.1 men **214 "konstant saknas"** | B3 (41/214) |
| 2.5.1 | 11 | → Z09F (`E64`) | 209 …116; **216 "1:a i nästa månad"**; 217 `Z04` (kvart); 226 SAA; 262 `91109` | B3 |
| 2.5.2 | 18 | → Z09G (`E32`) | 209 …185; 216 "1:a i nästa månad"; 217 `Z03` (nätägaren avgör); 226 SAA; 262 `91109` | B3 |
| 2.5.3 | 10 | → Z09D (`Z70`) | 209 …109; **210 start 10:e**, 211 `-`; 226 SAA; 262 valfri giltig; inga kunduppgifter | B3 |
| 3.1.1 | 20 | ← Z05L (`Z22`) | 209/233 …208; **211 slut 15:e i nästa månad**; 226 sätts av avsändarens system; kund och anl.adress som 1.1.1; 262 `91109` | B3 |
| 3.1.2 | 8 | ← Z05LK (`Z23`) | 209/233 …086; **211 slut 10:e i nästa månad**; kund 195211231864 Pia Bengtsson, Korvvägen 18; 262 `91109` | B3 |
| 3.2.1 | 7 | ← Z05LK (`Z23`) | **209 och 233 …093** (okänd); 211 slut 15:e i nästa månad; kund 196604072782 Annakarin Olsson, Lillgatan 1; 262 `91109` | B3 (40/105 eller 42/209) |

Utgångna enligt testfallstabellen: 1.2.3, 1.2.4, 1.4.1, 3.2.2 ("Ej aktuell i elbranschen"). TK 2, 4, 6, 15, 16, 17 har utgått (Versionshantering).

Fliken "Testfallens testkunder", leverantörsdelen (kolumn C synlig; D "Görs av alla våren 2014?", E "2015-tester?", F "2023-tester?" dolda; G "2025-tester?"): kolumn F säger "Ja" för 1.1.1 (ny testkund), 1.2.2, 1.2.5, 1.3.4, 1.4.3, 2.1.1, 2.3.2, 2.4.1, 2.5.1 och 3.1.1 ("f.n. frivilligt"); "Nej f.n." för 2.1.3 och 2.5.2; "Nej" för övriga. Kolumn G har "Ja" bara för 1.2.2 bland leverantörsfallen.

### A2.2 PRODAT – energitjänsteföretag (flik "Testkund 70 - 76 - ESCO")

Fliken har **ingen rad för fält 311 Application Reference** och inget nätområde i Z13. Transaktionstyp (223): `S17` för Z13V, Z14V, Z15V, Z18V; `S18` för Z13VH, Z14VH; `Z96` för Z14N. Produkt-id (506) `8716867000030` (aktiv energi). Kund-id med 1131=`SE2`/3055=`260` utom TK 73 (`SE1`/`260`).

| Testfall | TK | Meddelande | Fasta fältvärden (Excel) | Kvittens |
|---|---|---|---|---|
| 8.1.1 | 71 ("Här används anl. från Testkund 10") | → Z13V | 302 rapportstart "15:e i föregående månad"; 217 `Z04` (kvart); 222 `D`; 223 `S17`; 506; 513 `E19` (Combined); 323 `B71` (Samtycke); 261 och 226 SAA; kund 195503072026 Anna Andersson, 316 `SE`. **Inget anläggnings-id, inget nätområde, ingen adress** | B3 §5.2 |
| | | ← Z14V, första anläggningen | 209/233 **…109**; 302 samma som Z13V; 508 `15 (kvart)`; 326 "tidpunkten när tillståndet skapas"; 217 `Z04`; 222 `D`; `S17`; 513 **`E17`**; 322 **`A74`** (Validated); 323 `B71`; 260 `TES`; 226 samma som Z13V; 325 tillståndets id SAA; anl.adress Lyckliga gatan 119, 11820 STOCKHOLM, SE | |
| | | ← Z14V, andra anläggningen | 209/233 **…710**; i övrigt som första; anl.adress Lyckliga gatan 121 | |
| 8.1.2 | 70 (Z13V) och 72 (Z14N) | → Z13V | 302 "15:e i föregående månad"; 217 `Z03` (nätägaren avgör); 222 `D`; `S17`; 506; 513 `E19`; 323 `B71`; 261, 226 SAA; kund 194507018820 MARGIT PAULSSON, `SE` | B3 |
| | | ← Z14N | bara 223 **`Z96`**, 322 **`A13`** (Withdrawn), 226 "samma som Z13V"; kund-id, namn, land `-` | |
| 8.1.3 | 73 | → Z13VH | 302 "1:a i samma månad föregående år"; 321 rapportslut "1:a i föregående månad"; 217 `Z04`; 222 `D`; 223 **`S18`**; 506; 513 `E19`; 323 **`B72`** (Avtal); 261, 226 SAA; kund **5560269986 Sonjas Fröhandel AB** (SE1/260), `SE` | B3 |
| | | ← Z14VH | 209/233 **…734**; 302, 321 samma som Z13VH; 508 15 (kvart); 326; `Z04`; `D`; `S18`; 513 **`E18`** (Production); 322 `A74`; 323 `B72`; 260 `TES`; 226 samma som Z13VH; 325 SAA; anl.adress Groddgatan 2, 11820 STOCKHOLM, SE | |
| 8.2.1 | 71 | ← Z14V (felaktig) | 209/233 …710; **302 "sätts av avsändaren, ogiltigt datum"**; 326 aktuell tidpunkt; **226 "sätts av avsändaren"** (alltså inte Z13V:s referens); **325 "annat än i testfall 8.1.1"**; anl.adress Lyckliga gatan 122; övrigt som 8.1.1 | B3 (ERC 40 eller 42) |
| 9.1.1 | 74 | ← Z15V | 209 **…741**; 326 tidstämpel "1:a i föregående månad"; 327 upphör "dagens datum"; `S17`; 322 **`A75`** (Tillstånd ogiltigt); 324 **`B79`** (Tillståndet återkallat); 260 `TES`; 226 SAA; **325 `TILLST74`**; kund 194801171770 Ville Vessla, `SE` | B3 |
| 9.2.1 | 74 | ← Z15V (felaktig) | som 9.1.1 men **322 `Z75` (Ogiltig statuskod)** och **324 `Z79` (Ogiltig orsakskod)**; 325 `TILLST74` | B3 (42/322 eller 42/324) |
| 9.1.2 | 75 | → Z18V | 209 **…758**; 326 "får anges"; 327 "dagens datum"; `S17`; 324 **`B80`** (Tillståndet uppsagt); 260 `TES`; 226 SAA; 325 SAA; kund 200206012387 Petronella Persson, `SE` | B3 |
| | | ← Z15V | 209 …758; 326 "om angivet i Z18V, i så fall samma"; 327 dagens datum; `S17`; 322 `A75`; 324 **`B80`**; 260 `TES`; 226 och 325 "samma som i Z18V" | |

Testfallstabellen (rad 82–89): 8.1.1 TK "71, 10"; 8.1.2 "70, 72"; 8.1.3 "73" (beskrivningen lyder "Z13VH, Z13VH"); 8.2.1 "71"; 9.1.1 "74"; 9.1.2 "75"; 9.2.1 "74". Alla "Ja" i kolumn G (2025-tester).

Versionshantering: 4.0 (2025-04-25) lade till ESCO-fliken; 4.01 rättade rapportstartdatum till 15:e i föregående månad (TK 60, 63, 70, 71); 4.04 (2025-11-05) "Testkund 74: Tillstånds-id har fått ett fast värde för att i förväg kunna registreras i det egna systemet"; 4.05 (2026-02-26) lade till anläggningsadress för TK 60, 65, 71, 73.

### A2.3 PRODAT – nätägarens testfall (en rad, hänvisning)

Flik "Testkund 40 - 65 - nätägare": testfall 4.1.1–4.7.1, 5.1.1–5.4.1 (5.5.1 nämns bara i testfallstabellen), 6.1.1–6.3.1; nätområde `TET` (felaktigt `TEY`). Av värde för leverantör och ESCO är att fliken **anger fält 311**: `23-DDQ-PRODAT` för Z03L (4.5.1, cell C364) och `23-DGI-PRODAT` för Z13V/Z14V (4.6.1, 4.7.1; D364–F364), Z18V/Z15V (6.2.2, 6.3.1; C554–E554) och Z15V (6.2.1; C570). 6.2.1 Z15V har `B79` "Slutkunden har återkallat tillståndet"; 6.2.2 Z18V och Z15V har `B80`; tillstånds-id `TILLST61`. 4.6.3 Z14VH får ha tidslängd "15 (kvart) eller 1 (månad)", mätmetod "Z04 eller Z01", frekvens "D eller M". 4.3.5 kund-id 196408233235 (fel checksiffra).

### A2.4 UTILTS – leverantör (flik "Testanlägg 1 - 24 - lev och ba")

Alla tas emot från testsystemet. Gemensamt: produkt-id (506) `8716867000030`; nätområde `TES`; enhet (264) `KWH`; transaktions-id, period, registreringstidpunkt och värden SAA. Fliken har **ingen rad för fält 311** utom för TA 23 (balansansvarig). Mätaravläsare (309) `E27` där mätarställning finns.

| Testfall | TA | Typ | Fasta fältvärden (Excel) | Kvittens |
|---|---|---|---|---|
| U1.1.1 | 1 | S02 | anl. 735999888000001014; period "ett år framåt från kommande månadsskifte"; 508 `802` (månad); 223 `Z01` (Planning); 12 observationer (514 = 1…12, 515 planerad kvantitet) | B3 §5.3 |
| U1.2.1, U1.2.1b | 2 | S02 | tx 1: anl. 735999888000002011, **264 saknas**. tx 2: anl. 735999888000002028, **508 "802 (månad) men värdet är 60 eller 15 i stället för 1"**. Rad 62: "Felaktigt tidsformat för fältet Observationsperiod (formatkod 203), ska inte vara en enskild tidpunkt" | B3 (41/264; 42/508) |
| U1.2.2, U1.2.2b | 3 | S02 | tx 1: anl. 735999888000003018, observationer 1–11, "En månad av 12 saknas". tx 2: anl. **735999888000003025**, "Felaktig anläggning" | B3 (E87; E10) |
| U1.3.1, U1.3.1b | 15 | S03 | tre tx, period nästa månad, 508 `802`, 223 `Z01`, 254 `E01`, 513 `E17`, 515 negativt värde (≤0): (1) 262 och 510 giltiga, 511 `PC Z04, PT U82, OT Z06, LOD Z58, BAP Z01`, 507a SAA; (2) 510 samma, 511 `PT Z83, OT Z05`; (3) 511 `PT Z84, OT Z02` | B3 |
| U1.4.1 | 16 | S03 | som U1.3.1 tx 1 men **515 saknas** | B3 (41/515) |
| U1.4.2 | 16 | S03 | **260 `XYZ` (okänt nätområde)** | B3 (E49) |
| U2.1.1 | 4 | E66-S | anl. 735999888000004015; period föregående månad; 508 `802`; 223 **`E88`** (Billing Energy); 513 `E17`; obs 1: 527 `101`, 224 `M-0041`, 517 föregående mätarställning, 530a föregående månads start; obs 2: 527 `101`, 517 senaste, 530a föregående månads slut; obs 3: 516 | B3 |
| U2.1.2 | 5 | E66-S | anl. 735999888000005012; 224 `M-0051`; två räkneverk 527 `203` (obs 1–2) och `204` (obs 3–4); obs 5: 516; `E88` | B3 |
| U2.1.4, U2.1.4b | 7 | E66-S | anl. 735999888000007016, `M-0071`, 527 `101`, `E88`. tx 1: period "halva föregående månaden (1–18)", mätarställningar vid månadens början och den 18:e, energi. tx 2 (annat transaktions-id, samma meddelande): period från den 18:e, första mätarställning = sista ovan, **andra 517 `NULL`**, **516 `NULL`, 520 `46`** | B3 |
| U2.1.5 | 8 | E66-T | anl. 735999888000008013; period föregående månad; 508 `806`, värde 15; `E88`; 527 `901`; `M-0081`; mätarställningar vid månadens start och slut; kvartsvärden hela månaden (sista 514 angivet som `2986`) | B3 |
| U2.1.6 | 9 | E66-T | anl. 735999888000009010; period föregående dygn; 508 `806`/15; `E88`; `M-0091`; 527 `901`; mätarställningar dygnets start och slut; kvartsvärden obs 3–98 | B3 |
| U2.1.7 (och U2.1.7BA) | 17 | E66-T | anl. 735999888000017015; föregående dygn; `806`/15; `E88`; **inga mätarställningar**; obs 1–96 | B3 |
| U2.1.8, U2.1.8b | 10 | E66-T | anl. 735999888000010016; `806`/15; `E88`; 527 `901`. tx 1: "de första 8 timmarna av den första dagen i föregående månad", `M-0101`. tx 2 "efter bytet": resten av dygnet, **`M-0102`** | B3 |
| U2.2.1, U2.2.1b | 11 | E66-S | tx 1: anl. 735999888000011013, **224 saknas**. tx 2: anl. 735999888000011020, "Ingen mätarställning skickas" (bara 516) | B3 (41/224; 41 med 514/517/224/527) |
| U2.2.2 | 12 | E66-T | anl. 735999888000012010; `M-0121`; 527 `901`; föregående dygn; **512 saknas** | B3 (41/512) |
| U2.2.3, U2.2.3b | 13 | E66-S | tx 1: anl. 735999888000013017, registrerat mätarnummer `M-0131`, "Mätarnummer som skickas är dock något annat än M-0131". tx 2: anl. 735999888000013024, `M-0132`, **512 "tidigare än föregående månads sluttidpunkt"** | B3 (E61; E50) |
| U2.2.4, U2.2.4b | 14 | E66-T | tx 1: anl. 735999888000014014, `M-0141`, 527 `901`, period föregående dygn, värden "fram till kl 22:00 (resten av dygnet saknas)". tx 2: anl. 735999888000014021, `M-0142`, **"RegisterId som skickas är dock något annat än 901"** | B3 (E87 eller E50; E62) |
| U2.3.2 | 19 | E31-S | 262, 510 giltiga; 511 `PC Z04, PT U85, OT Z06, LOD Z58, BAP Z04`; period föregående månad; `802`; 223 `E43`; 254 `E01`; 513 `E17`; 507a SAA; 516 negativt (≤0); 507b skickas ej | B3 |
| U2.4.1 | 19 | E31-S | **511 saknas** | B3 (41/511a–e) |
| U2.4.3 | 19 | E31-S | **532 "tidigare än föregående månads sluttidpunkt"**; 507b SAA | B3 (E50) |

Balansansvarigas fall på samma flik (inte leverantör): U1.3.2BA (TA 21), U1.5.1BA/U1.6.1BA/U1.6.2BA (TA 22, S04), U2.3.2BA (TA 19), U2.5.1BA/U2.6.1BA/U2.6.3BA (TA 23, S01-T, fält 311 `23-DDK-S01-A05`, fel: upplösning 1, enhet `KWT`), U2.5.2BA/U2.6.2BA/U2.6.4BA (TA 24, S01-S, nätområde `SN3`, pris, valuta `SEK`).

### A2.5 UTILTS – energitjänsteföretag (flik "Testanlägg 4,9,12,14 - ESCO")

| Testfall | TA | Typ | Fasta fältvärden (Excel) | Kvittens |
|---|---|---|---|---|
| U3.1.1 | 4 ("Samma som i testfall U2.1.1") | E66-S | **311 `23-DGI-E66-S`**; **509 `DGI`**; anl. 735999888000004015; `TES`; period föregående månad; 508 `802`; **223 `E23` (Periodic Meter Reading)**; `KWH`; 513 `E17`; mätarställningar med 527 `101`, 224 `M-0041`, 309 `E27`; obs 3: 516 | B3 §5.4 |
| U3.1.2 | 9 ("Samma som U2.1.6") | E66-T | **311 `23-DGI-E66-T`**; 509 `DGI`; anl. 735999888000009010; föregående dygn; `806`/15; `E23`; `M-0091`, 527 `901`, mätarställningar; obs 3–98 | B3 |
| U3.2.1 | 12 ("Samma som U2.2.2") | E66-T | 311 `23-DGI-E66-T`; 509 `DGI`; anl. 735999888000012010; `E23`; **512 saknas** | B3 (41/512) |
| U3.2.2 | 14 ("Samma som U2.2.4, U2.2.4b, första transaktionen") | E66-T | 311 `23-DGI-E66-T`; 509 `DGI`; anl. 735999888000014014; `M-0141`; `E23`; värden fram till kl 22:00 | B3 (E87 eller E50) |

Enda skillnaderna mot leverantörsfallen är fält 311, fält 509 och anledning `E23` i stället för `E88` (Versionshantering 3.0.1: "Rättat anledning till transaktionen (Periodic Meter Reading)").

### A2.6 UTILTS – nätägarens testfall (en rad, hänvisning)

Flik "Testanlägg 40 - 57 - nätägare": U4.1.1, U4.2.1, U4.2.2, U5.1.1, U5.1.3–U5.1.7, U5.1.10–U5.1.12, U5.2.2–U5.2.4, U5.3.1(b), U5.4.1; nätområde `TET`/`TEU`. Av värde här: nätägaren sänder till leverantör med `23-DDQ-E66-S`, 509 `DDQ`, anledning `E88`, och till ESCO med `23-DGI-E66-S`, 509 `DGI`, anledning `E23` (TA 41: U5.1.1/U5.1.11; TA 45: U5.1.5/U5.1.12). U5.1.11 avser period "13 månader bakåt".

## A3. KRAV SOM FÖLJER AV TESTDATA

| # | Källa | Villkor | Utfall / krav på systemet |
|---|---|---|---|
| A3-01 | PRODAT, nätägarflik D364–F364, C554–E554, C570 | PRODAT i ESCO-flödena (Z13, Z14, Z15, Z18) | Application Reference `23-DGI-PRODAT`; för Z03L `23-DDQ-PRODAT` (C364) |
| A3-02 | UTILTS, ESCO-flik C5, C34, C71, C106; C6 m.fl. | E66 till ESCO | `23-DGI-E66-S` för månadsupplösning, `23-DGI-E66-T` för kvart; underordnad roll (509) `DGI` |
| A3-03 | UTILTS, ESCO-flik C14, C43, C80, C115; lev-flik C129 m.fl. | E66 tas emot | Anledning `E23` när mottagaren är ESCO, `E88` när mottagaren är leverantör. Mottagningen måste godta båda, var och en i sin roll |
| A3-04 | UTILTS, ESCO-flik rad 17–27, 46–56 | E66 till ESCO | Kan innehålla mätarställningar, mätarnummer, RegisterId och mätaravläsare, inte bara energivärden |
| A3-05 | PRODAT, ESCO-flik C23–C45 | Z13V byggs (8.1.1, 8.1.2) | Inget anläggnings-id, inget nätområde, ingen kundadress; kund-id, namn och landskod; `S17`, `E19`, produkt-id, syfte, rapportstart, mätmetod, frekvens |
| A3-06 | PRODAT, ESCO-flik D23/E23, D37/E37 | Z14V på ett Z13V | Ett Z13V kan ge **två anläggningar**, var och en med eget tillstånds-id, samma ärendereferens; anläggningstyp i svaret (`E17`/`E18`) skiljer sig från begärans `E19`; nätområde och anläggningsadress kommer först i Z14 |
| A3-07 | PRODAT, ESCO-flik D9, D12, D15–D18 | Z14N | Bär bara transaktionstyp `Z96`, status `A13` och ärendereferens. Matchning mot Z13 måste kunna ske på ärendereferensen ensam |
| A3-08 | PRODAT, ESCO-flik C50, C51, C56, C60 | Z13VH | `S18`, rapportstart och rapportslut båda obligatoriska (1:a i samma månad föregående år – 1:a i föregående månad), syfte `B72`; kund kan vara organisation (`SE1`) |
| A3-09 | PRODAT, ESCO-flik F24, F36, F37 | Z14V med okänd ärendereferens, annat tillstånds-id eller ogiltigt rapportstartdatum | Ska avvisas (negativt APERAK enligt B3 8.2.1); inget tillstånd får skapas |
| A3-10 | PRODAT, ESCO-flik C84, D84; Versionshantering 4.04 | Före 9.1.1 och 9.2.1 | Ett aktivt tillstånd med id `TILLST74` för anläggning …741 och kund 194801171770 måste kunna **läggas upp i förväg i systemet** utan föregående Z13/Z14 |
| A3-11 | PRODAT, ESCO-flik D80, D81 | Z15V med status `Z75` eller orsak `Z79` | Koderna ska prövas mot kodlistan och meddelandet avvisas; tillståndet förblir aktivt |
| A3-12 | PRODAT, ESCO-flik C96, D96, D98, D99; C81 | Z18V sänds; Z15V tas emot | Z18V sänds med orsak `B80`; Z15V-svaret bär samma ärendereferens, samma tillstånds-id, `A75` och `B80`. Z15V utan föregående Z18 bär `B79` |
| A3-13 | PRODAT, lev-flik D6–E44 | Z04L med två register | Samma anläggning med räkneverk `201` och `202`, egen årsenergi per register; ska lagras som en leverans |
| A3-14 | PRODAT, lev-flik C7–C43 "(optional)" | Z03L "extra info" (1.2.1) | Byggaren måste kunna sända födelsedatum, årsenergi, anläggnings-id i 233, anläggningsadress och fakturamottagare (id, namn, adress) |
| A3-15 | PRODAT, lev-flik C202, D140, D147, D159, C145, C91 | Testfall 1.3.x | Byggaren (i testmiljö) måste kunna sända avsiktligt felaktiga Z03: startdatum 2003-08-01, transaktionstyp `Z26`, utan ärendereferens, BA `99999`, nätområde `TEX`, okänt anläggnings-id. Spärrarna EL-04/EL-20 får alltså inte vara ovillkorliga i systemtest |
| A3-16 | PRODAT, lev-flik C128 m.fl. | Startdatum "10:e/15:e i nästa månad" | Körs testet sent i månaden ligger startdatum närmare än 14 dagar; se A4-07 |
| A3-17 | PRODAT, lev-flik E56, E61, E69; D294–D298 | Före 2.1.1 och 2.1.3 | Testanläggningarnas grunddata måste kunna läggas upp i förväg (mätmetod, frekvens, avräkningsmetod, adress) |
| A3-18 | PRODAT, lev-flik C455, E455 | Z04D | Fält 319 pekar på en annan anläggning (förbrukningsanläggningen …147) som måste finnas; saknat 319 avvisas |
| A3-19 | PRODAT, lev-flik D71–D72 | Z10 där nytt och gammalt mätarnummer är lika | Ska upptäckas (42/224 enligt B3) |
| A3-20 | PRODAT, lev-flik C44, C405, F44 m.fl. | BA i Z03 | Ska finnas i aktörsregistret; testsystemets BA är `91109` |
| A3-21 | UTILTS, lev-flik D470, D548, C101, D621 | Funktionskontroller U2.2.3, U2.2.4, U1.2.2, U1.4.2 | För att kunna svara E61, E62, E10 och E49 måste systemet ha **registrerat mätarnummer och räkneverk per anläggning**, anläggningsregister och nätområdesregister att jämföra mot |
| A3-22 | UTILTS, lev-flik C229, C233, C234 | E66 med `NULL` | Mätarställning `NULL` och energi `NULL` med kvalitet `46` ska tas emot med positivt APERAK |
| A3-23 | UTILTS, lev-flik rad 210–211, 337–350 | Två transaktioner för samma anläggning i ett meddelande | Delad månad (dag 1–18, 18–slut) och mätarbyte under dygnet (nytt mätarnummer `M-0102`) |
| A3-24 | Båda filerna | Testnätområden | `TES` för leverantör och ESCO, `TET` för nätägare, `TEU` för utbyte; anläggnings-id i serien 735999888… |

## A4. AVVIKELSER MOT KRAVSPECIFIKATIONEN OCH BILAGA B3 (ur Excel)

| # | Specifikationen säger | Källan säger | Rättelse |
|---|---|---|---|
| A4-01 | **Q13**: "**Öppen.** TGT §2.15 nämner bara `23-DDQ-PRODAT`; anvisningarna anger `23-DGI-PRODAT`. Testdata för UTILTS använder `23-DGI-E66`. Kontrolleras i portalen före testfall 8.1.1" | PRODAT-testdata, nätägarfliken, rad 364, 554 och 570 (fält 311): `23-DGI-PRODAT` för Z13V, Z14V, Z18V och Z15V i testfall 4.6.1, 4.7.1, 6.2.1, 6.2.2 och 6.3.1, där testsystemet uppträder som ESCO. ESCO-fliken (testfall 8–9) saknar raden | Q13 kan stängas som **besvarad med testdata**: `23-DGI-PRODAT`. Förbehåll: värdet står på nätägarens flik (spegelfallen), inte på ESCO-fliken |
| A4-02 | **Q15**: "Delvis: handboken och testdata (testfall 9.1.2) har B80; anvisningens exempel har B79. Tolken godtar båda (ES-13)" | Stämmer. Fullständigt: Z18V `B80` (9.1.2 C96; nätägare 6.2.2 C560), Z15V som svar på Z18V `B80` (D96; D560), Z15V utan Z18 `B79` (9.1.1 C81; 6.2.1 C576 "Slutkunden har återkallat tillståndet"). Ogiltig kod `Z79` ska avvisas (9.2.1 D81) | Lägg till: **sändning** av Z18 ska använda `B80`; mottagning godtar listans koder men avvisar okända. "Styr inte logiken på orsakskoden" (ES-13) står sig |
| A4-03 | **TEST-46** (6.2): "9.1.1 och 9.2.1 Z15V med A75 och B79 och fast tillstånds-id" | 9.1.1 har `A75`/`B79`; **9.2.1 har `Z75` (ogiltig statuskod) och `Z79` (ogiltig orsakskod)**; båda `TILLST74` | Rätta: 9.2.1 bär ogiltiga koder. Lägg till Z14N transaktionstyp `Z96`, 8.1.1 två anläggningar …109 och …710, och att fliken nu är läst rad för rad |
| A4-04 | **TEST-46**: "fliken för elleverantör inte rad för rad" | Nu läst i sin helhet | Uppdatera 6.2 och stryk posten i 6.3 |
| A4-05 | **TEST-47**: "U3.1.1, U3.1.2, U3.2.1, U3.2.2 med `23-DGI-E66-S` och `-T`, anledning `E23` och fasta testanläggningar" | Stämmer. Precisering: `-S` bara U3.1.1; `-T` de tre övriga; fält 509 `DGI`; övriga flikar nu lästa | Uppdatera "Läst" till alla flikar |
| A4-06 | **ID-07**: testtrafik känns igen på avsändare 91100 | Testdata bekräftar testnätområdena (`TES`/`TET`) och id-serien 735999888… men säger inget om avsändare eller testflagga | Ingen avvikelse. Nätområde `TES` kan läggas till som andra kännetecken (jfr TEST-21 "testnätområden") |
| A4-07 | **AT-13 / EL-04**: Z03L med start närmare än 14 dagar "stoppas med orsak" | Testdata föreskriver start "10:e i nästa månad" (15:e i 1.2.1) och i 1.3.4 startdatum 2003-08-01 | Spärren måste kunna kringgås uttryckligen i systemtest, annars kan 1.3.4 inte sändas och övriga fall inte köras efter ungefär den 26:e (resp. den 1:a för 1.2.1). Lägg till som krav vid AT-49 |
| A4-08 | **AT-49**: "elhandelsföretag huvudtestfall 1, 2, 3 och UTILTS U1, U2; energitjänsteföretag 8, 9 och U3" | Testfallstabellen och flikarna har just dessa grupper | Ingen avvikelse. Förutsättningar att lägga till: grunddata enligt A3-10 och A3-17 |
| A4-09 | **AT-47, AT-48** (aktörstest) | Excel-filerna rör bara systemtestet (TGT); inget om L1–L7, E3–E8, UL, UE | Inget att rätta ur dessa filer |
| A4-10 | **AT-26**: "Z14VH (S18), och Z14V för produktionsanläggning (E18), båda status A74" | Testdata: E18 förekommer i **Z14VH** (8.1.3, D58); Z14V i 8.1.1 har E17 | Formuleringen i AT-26 är inte fel som eget test men motsvarar inte testdata; TEST-46 beskriver det rätt |
| A4-11 | B3 §5.1, 1.3.1: "Z03 med anläggningsid som inte finns" | Excel C90: "Testdata - Z03LK", transaktionstyp `Z23` | Precisera till Z03LK |
| A4-12 | B3 §5.1, 2.5.1/2.5.2: "avtal om kvartsvärden" | Testfallstabellen B30/B31: "avtal om timvärden"; testdata E274 mätmetod `Z04` (kvart) | B3 följer testdata; tabellens text är föråldrad (se A5) |
| A4-13 | B3 §5.1: 1.1.1 **F** (frivilligt), 3.1.1 **O** | Testfallstabellen, dold kolumn F: 1.1.1 "Ja, ny testkund"; 3.1.1 "Ja, ny testkund, f.n. frivilligt" | Motsägelse mellan testhandledningen och Excel om vilket av 1.1.1 och 3.1.1 som är frivilligt. Excel-kolumnen är dold och avser "2023-tester"; testhandledningen 6.0.6 är nyare. Bekräftas i portalen |
| A4-14 | B3 §5.6: "Z05 slut 15:e (25:e för tk 41) i nästa månad" (ur gas-filen) | El: 3.1.1 15:e (G476), 3.2.1 15:e (F129), **3.1.2 10:e (G165)**; TK 41 har utgått, 25:e gäller TK 58 (6.1.1) | Rätta för el |
| A4-15 | B3 §5.6: giltighetsdatum "den 28:e föregående månad" | Stämmer för Z06/Z10; **Z09F och Z09G har giltighet "1:a i nästa månad"** (E273, D412) | Lägg till |
| A4-16 | B3 §5.2, 8.2.1: "Z14V som inte kan knytas till något Z13V (fel rapportstartdatum, oväntat anläggnings-id, okänd ärendereferens, okänt kund-id)" | Excel: ogiltigt rapportstartdatum, ny ärendereferens, annat tillstånds-id; anläggnings-id …710 och kund-id 195503072026 är **samma** som i 8.1.1 | Felen i testdata är datum, ärendereferens och tillstånds-id; anläggning och kund är kända |

## A5. MOTSÄGELSER INOM OCH MELLAN EXCEL-FILERNA

| # | Var | Motsägelse |
|---|---|---|
| A5-01 | PRODAT Versionshantering D140, D142 mot lev-flik F129, G165 | Versionsloggen (3.21): 3.2.1 fick datum "10:e", 3.1.2 "15:e". Testdata: 3.2.1 = 15:e, 3.1.2 = 10:e. Omkastat |
| A5-02 | PRODAT fliknamn och A2 "Testkund 70 - 76" | Någon TK 76 finns inte; TK 72 har ingen egen kolumn (delar rubrik med 70) |
| A5-03 | PRODAT Testfallens testkunder B84 | 8.1.3 beskrivs "Z13VH, Z13VH"; testdata har Z13VH och Z14VH |
| A5-04 | PRODAT Testfallens testkunder B30, B31, B67, B68 mot testdata | "avtal om timvärden"; testdata har mätmetod kvart (`Z04`) |
| A5-05 | PRODAT ESCO-flik E42 mot F42 | Samma anläggning …710 har adress Lyckliga gatan 121 i 8.1.1 och 122 i 8.2.1 |
| A5-06 | PRODAT lev-flik C326/D326/D331 mot E326/F326/F331 | TK 12: postnummer 11820 i 1.4.2 och 1.5.1, 11543 i 1.4.2B |
| A5-07 | PRODAT lev-flik D63, D64 (och nätägarflik D63, D64) | Lösa celler utan fältnummer ("samma som i Z03" / "valfritt, skall finnas…", "Groddgatan 2") i TK 3 resp. TK 42; kvarlevor, hör inte till något fält |
| A5-08 | PRODAT lev-flik C168 | 2.2.1 Z06F har "Uppskattad årsenergi = 2"; övriga Z06F har "-" |
| A5-09 | PRODAT nätägarflik E380 | Z14V-kolumnen har texten "S17 (Z13V)" |
| A5-10 | PRODAT Testfallens testkunder C4, C6, C34 | "2 (20)" – TK 2 har utgått och ersatts av TK 20 (Versionshantering D181) |
| A5-11 | PRODAT Versionshantering A175 | Versionsnummer "3.4" (2023-06-30) efter 3.31; samma nummer som 2006-10-13 (A41) |
| A5-12 | UTILTS lev-flik C267 mot nätägarflik C184 | Sista observations-id för en månad kvartsvärden: 2986 (TA 8) mot 2978 (TA 44). 2 + 31 × 96 = 2978 |
| A5-13 | UTILTS lev-flik rad 532–534, 565–567 | TA 14: upplösning 15 minuter men texten säger "timmarna" och sista observations-id är 24 resp. 26 (kvarleva från timupplösning; 98 hos TA 9) |
| A5-14 | UTILTS lev-flik B292 | TA 9: senaste mätarställningens datum har etiketten "Datum för föregående mätarställning" |
| A5-15 | UTILTS nätägarflik C189/D189 mot C190/D190 | TA 45: rubrik "E66-T" (kvart) men fält 311 `23-DDQ-E66-S` / `23-DGI-E66-S`. ESCO-fliken har `-T` för kvart |
| A5-16 | UTILTS nätägarflik C380 mot Versionshantering D79 | U5.1.10: upplösning värde 60 fast loggen säger "ändrat upplösning till per kvart" |
| A5-17 | UTILTS lev-flik rad 442–443, 526–527 | TA 12 och TA 14 tx 1 saknar rad för mätaravläsare (309) vid senaste mätarställningen; övriga har den |
| A5-18 | Mellan filerna | PRODAT anger fält 311 bara på nätägarfliken; UTILTS bara på ESCO-fliken, nätägarfliken (TA 41, 45) och för TA 23. Leverantörsflikarna anger aldrig fält 311 |
| A5-19 | PRODAT-testdata mot PRODAT-anvisningens exempel (enligt spec ES-13) | Testdata: `B80` i Z18 och i Z15 efter Z18. Anvisningens exempel: `B79` i båda (uppgiften om anvisningen är hämtad ur specifikationen, inte läst här) |

---

# DEL B – CERTIFIKATPOLICY (CP) OCH CPS, VERSION 5

## B1. LÄSKVITTO

| Fil | Omfång | Läst | Anmärkning |
|---|---|---|---|
| CP-SVK-Ver_5.pdf ("Certifikatpolicy EDIEL, Svenska kraftnät, Version 5", CP-SVK-1, OID 1.2.752.54.9.2.16.1; revisionshistorik: Version 5 daterad 2005-08-22) | 35 PDF-sidor; 1 480 textrader efter `pdftotext -layout`, varav 1 013 icke-tomma | alla rader: innehållsförteckning, definitioner, dokumentstruktur, revisionshistorik, roller, kapitel 1–8 | En bild på sidan 1 (77 × 89 punkter, logotyp) är inte tolkad. Dokumentets tryckta sidnumrering börjar om efter förtexten (förtext 1–8, därefter 1–28), så hänvisningar nedan görs till **avsnittsnummer**, inte sidor |
| CPS-SVK_Ver5.pdf ("EDIEL Certification Practice Statement, CPS-SVK-1, Version 5, Steria AB, 2005"; Version 5 daterad 2005-08-29) | 21 PDF-sidor; 823 textrader, varav 551 icke-tomma | alla rader | Två bilder på sidan 1 (logotyper) inte tolkade. Figuren i avsnitt 4.7 (överlappande utfärdarnycklar CA1–CA3) är vektorgrafik; bara dess textetiketter ("Maximal aktiv tid, när CA1/CA2 används för signering", "cert 5 år" × 5) kunde läsas, inte staplarnas längd eller läge |

Större delen av CPS består av hänvisningen "I enlighet med [CP-SVK-1]". Egna sakuppgifter har CPS bara i 1.3.4, 1.3.4.2, 1.4, 2.2.1.3, 2.3.1, 2.6.1, 2.7.5, 2.9, 4.5.1–4.5.3, 4.6.1, 4.7, 4.8, 4.9, 5.1, 5.2.1, 5.2.2, 5.3, 6.1.3, 6.1.4, 6.2.1, 6.2.2 och 8.1.

Parter enligt dokumenten: PCA (kravställare) = Svenska kraftnät; utfärdare (CA) = Steria AB; RA = Steria AB (CP 1.3.1–1.3.3).

## B3. KRAV UR CP OCH CPS SOM PÅVERKAR SYSTEMET

| # | Källa | Villkor | Utfall / krav |
|---|---|---|---|
| B3-01 | CP 1.3.5.1, 1.3.5.2 | Användning av certifikatet | Avsett för "Kryptering av kommunikation inom EDIEL"; användningen begränsas till tjänsten EDIEL. Certifikatet får alltså inte användas för annat (annan signering, annan inloggning, annan TLS) |
| B3-02 | CP 1.3.5.1 | Var certifikatet används | "I en kontrollerad datamiljö som Certifikatinnehavaren kan förlita sig på" |
| B3-03 | CP 1.1, 6.2.1 | Leveransform | PKCS #12 på fil skyddad av PIN-kod, för nedladdning och lokal lagring; innehavarens privata nyckel lagras i fil skyddad med PIN-kod |
| B3-04 | CP 3.1.3, 6.1.1.2 | Nyckelgenerering | Den privata nyckeln genereras av utfärdaren, inte av innehavaren. Systemet importerar en färdig PKCS #12; det finns inget flöde med egen nyckel och certifikatbegäran |
| B3-05 | CP 2.1.4.2 | Innehavarens skydd | PIN avslöjas inte för annan; certifikatet skyddas som värdeföremål; **PIN förvaras aldrig tillsammans med certifikatet**; ett system med inläst certifikat skyddas på tillbörligt sätt. Följd: PKCS #12-fil och PIN i skilda hemlighetslager med skild behörighet |
| B3-06 | CP 2.1.4.2, 4.4.1, 4.4.3 | Misstanke om röjd nyckel eller obehörig åtkomst | Anmälan **omedelbart** till angiven instans; spärrning begärs snarast. Systemet behöver en rutin och en loggad händelse för detta, per bolag |
| B3-07 | CP 4.4.1 | Övriga spärrgrunder | Certifikat ska spärras om någon uppgift i det är eller misstänks vara felaktig (exempel: namnändring) och om organisationen upphör med sin verksamhet inom EDIEL. Följd: byte av bolagsnamn, e-postadress, brevlådenummer eller systemnamn kräver nytt certifikat; ett bolag som lämnar plattformen eller Ediel får sitt certifikat spärrat |
| B3-08 | CP 4.4.2 | Vem får begära spärr | PCA, certifikatinnehavaren eller RA; RA kontrollerar mot PCA:s register att den som begär spärr är behörig certifikatansvarig i organisationen. Följd: varje bolag behöver en registrerad certifikatansvarig; plattformens driftpersonal är inte behörig utan sådan registrering |
| B3-09 | CP 4.4.5 | Spärrtjänstens tillgänglighet | Utfärdarens webbtjänst normalt dygnet runt; helpdesk 08:00–17:00 helgfria vardagar |
| B3-10 | CP 4.4.4, 4.4.6 | Spärrlista | Spärr publiceras snarast; ny spärrlista minst en gång per dygn; CRL version 2 enligt X.509 (CP 7.2.1) |
| B3-11 | CP 2.1.5.2, 2.1.5.3, 4.4.7 a–b | Före användning av motpartens certifikat | Förlitande part ska verifiera certifikatets äkthet och tillämplighet, verifiera spärrlistans digitala signatur och certifieringskedja och kontrollera att spärrlistan är aktuell (giltighetstid) |
| B3-12 | CP 4.4.7 c | Certifikatet är spärrat, eller spärrkontroll kan inte genomföras | "Skall certifikat inte accepteras. Användandet av certifikat i sådana fall sker helt på Förlitande Parts egen risk." Se motsägelse B5-01 |
| B3-13 | CP 2.6.1; CPS 2.6.1 | Var certifikat och spärrlistor finns | Utfärdarens katalogtjänst `ldap://sodir01.steria.se`: utfärdarcertifikat, spärrlistor och publika certifikat. CP: "samtliga publika certifikat som utfärdats (ej spärrade)" – ett spärrat certifikat tas alltså ur katalogen |
| B3-14 | CP 3.2, 4.7 | Förnyelse | Förnyelse av nycklar eller certifikat är en ny beställning; byte av innehavarens nycklar kräver ny ansökan. Varje förnyelse ger alltså ett nytt nyckelpar, och gammalt och nytt certifikat finns samtidigt under en övergång |
| B3-15 | CP 6.3.2, 6.3.3 | Giltighetstid | Certifikat högst 5 år; den privata nyckelns livslängd begränsas av certifikatets giltighetstid; utfärdarcertifikat 10 år |
| B3-16 | CP 6.2.4 | Arkivering | "Certifikatinnehavarens privata nycklar skall ej arkiveras." Utfärdaren kan alltså inte återskapa en förlorad nyckel. Följd för systemet: mottagna PRODAT måste sparas i dekrypterad (och på annat sätt skyddad) form, eftersom den krypterade råfilen blir oläslig när nyckeln gått ut eller förlorats |
| B3-17 | CP 4.7; CPS 4.7 | Byte av utfärdarnyckel | Nytt egensignerat utfärdarcertifikat samt korscertifikat i båda riktningar (gammal signerad med ny, ny signerad med gammal); nya utfärdarnycklar minst tre månader före utgång; överlappande giltighet. Systemet måste klara flera samtidiga utfärdarcertifikat och korscertifikat i kedjan |
| B3-18 | CPS 4.8 c | Misstanke om röjd utfärdarnyckel | Spärrkontrolltjänsten upphör omedelbart, "detta medför att Certifikaten inte accepteras av Förlitande Part som utövar spärrkontroll". Systemet behöver ett läge där alla Ediel-certifikat behandlas som ogiltiga |
| B3-19 | CP 4.9 b–c | Utfärdaren upphör | Innehavare informeras om möjligt minst tre månader i förväg; spärrkontrolltjänsten upphör |
| B3-20 | CP 3.1.1, 3.1.2, 1.3.4 | Vad certifikatet identifierar | Obligatoriskt innehåll: land, organisation ("aktör eller ombud"), e-postadress för Ediel-kommunikation ("kan utgöras av ombud för respektive organisation/verksamhet"), brevlådenummer (unikt per aktör resp. ombud, används som serienummer), systemnamn (commonName). Uppgifterna ska unikt identifiera ett system eller en funktion hos innehavaren. Innehavaren är en juridisk person. Följd för en plattform med flera bolag: certifikatet följer e-postadress och brevlådenummer; egna adresser per bolag kräver egna certifikat per bolag, medan en gemensam ombudsadress bär ombudets certifikat |
| B3-21 | CP 1.3.4, 2.9 | Ansvar | Ansvaret för att säkerhetskraven efterlevs ligger på organisations- eller verksamhetsansvarig för den juridiska enhet certifikatet är utställt för; PCA tecknar avtal med innehavaren om rättigheter, skyldigheter och villkor |
| B3-22 | CP 4.1, 3.1.4, 6.1.2.1 | Beställning och utlämning | Ansökan via utfärdarens webbtjänst; sökanden ansvarar för uppgifterna; RA kontrollerar mot PCA:s register att sökanden är behörig att beställa för organisationen; PIN-kodskuvert lämnas ut mot legitimation och skilt från certifikatet, som sedan hämtas från webbtjänsten |
| B3-23 | CP 2.2.1.2, 2.2.1.3; CPS 2.2.1.3 | Ansvarsfördelning | Policyn "skyddar inte mot bedrägeri eller annat missbruk av Certifikatinnehavarens privata nyckel". Utfärdaren ansvarar inte för fel i certifikat eller spärrlistor annat än vid grov vårdslöshet, inte för riktigheten i lämnade uppgifter och inte för skada av att annan part inte uppfyller sina åtaganden. Risken för felaktigt eller spärrat certifikat ligger alltså hos bolaget |
| B3-24 | CP 2.8.2 | Sekretess | Utfärdade certifikat, uppgift om spärrade certifikat och publika nycklar är inte konfidentiella |
| B3-25 | CPS 6.1.3 | Nyckelstorlek (2005) | Alla RSA-nyckelpar i CA-systemet 1 024 bitar. Föråldrat, se B5-03 |
| B3-26 | CP 8.1.2, 8.1.2.1 | Ändring av policyn | Kan ske 90 dagar (mindre ändringar 30 dagar) efter underrättelse; PCA informerar innehavare skriftligen om ändringar av reell betydelse. Bevakningspunkt för GOV |
| B3-27 | CP 2.4.1, 2.4.2 | Tvist | Svensk rätt; skiljedom enligt Stockholms Handelskammares Skiljedomsinstitut |

Krav som bara rör utfärdaren och RA (CP kap. 4.5, 4.6, 5, 6.1.1.1, 6.2.2, 6.2.3, 6.5–6.7; CPS kap. 5) är lästa men påverkar inte systemet: loggning och arkivering i CA-miljön (arkiv minst 2 år), fysisk säkerhet, betrodda roller (CAA, SA, ISSO), tvåpersonskontroll, brandvägg.

## B4. AVVIKELSER MOT KRAVSPECIFIKATIONEN (CP och CPS)

| # | Specifikationen säger | Källan säger | Rättelse |
|---|---|---|---|
| B4-01 | **TR-24** (6.2): "Spärrlista publiceras minst dagligen; certifikat gäller högst fem år; den som förlitar sig på ett certifikat ska kontrollera äkthet och spärr; innehavaren skyddar nyckel och PIN och anmäler misstänkt röjande omedelbart" | Alla fyra uppgifterna stämmer (CP 4.4.6; 6.3.3; 2.1.5.2–2.1.5.3 och 4.4.7; 2.1.4.2) | Inget fel i sak. "Läst: huvuddragen" ändras till "hela" |
| B4-02 | **TR-24** saknar | CP 4.4.7 c: kan spärrkontroll inte genomföras ska certifikatet inte accepteras | Lägg till, med hänvisning till motsägelsen mot TR-16 (B5-01) |
| B4-03 | **TR-24** saknar | CP 1.3.5.1–1.3.5.2 (endast kryptering inom EDIEL); 2.1.4.2 c (PIN aldrig tillsammans med certifikatet); 4.4.1 (spärr vid ändrad uppgift och när verksamheten i EDIEL upphör); 3.2 och 4.7 (förnyelse = ny beställning, nytt nyckelpar); 6.2.4 (privata nycklar arkiveras inte); 3.1.1 (certifikatet knyts till aktör eller ombud, e-postadress och brevlådenummer); 4.4.2 (behörig certifikatansvarig) | Lägg till som TR-25–TR-31 eller motsvarande; se B3-01, -05, -07, -08, -14, -16, -20 |
| B4-04 | **TR-24**: "De tekniska reglerna (TR-14–18) är nyare och gäller vid skillnad" | CP och CPS är från 2005 och anger Steria AB som utfärdare, katalog `sodir01.steria.se`, nyckellängd 1 024 bitar, PIN i kuvert | Slutsatsen är rimlig för tekniska detaljer, men den följer inte av något av dokumenten; ingen av texterna anger inbördes företräde. Åtagandena i CP 2.1.4 och 2.1.5 (innehavare, förlitande part) är inte tekniska detaljer och ersätts inte av de tekniska reglerna |
| B4-05 | **TR-18**: certifikat "levereras som PKCS#12 med PIN (SMS)" | CP 1.1, 3.1.4, 6.1.2.1: PKCS #12; PIN i PIN-kodskuvert som lämnas ut mot legitimation | Skillnad i leveranssätt för PIN mellan 2005 års policy och de tekniska reglerna; de tekniska reglerna är nyare |
| B4-06 | **TR-15**: katalog `sodir01.expisoft.se:389` | CP 2.6.1, CPS 2.6.1: `ldap://sodir01.steria.se` | Värdnamnet i CP/CPS är äldre; ingen ändring i specifikationen, men skillnaden bör nämnas i TR-24 |
| B4-07 | **TR-17**: systemcertifikat 2 048 bitar, livslängd 5 år | CPS 6.1.3: 1 024 bitar; CP 6.3.3: högst 5 år | Livslängden stämmer; nyckellängden i CPS är föråldrad |
| B4-08 | **AT-72**: "Mottagarens enda certifikat är spärrat" → "klartext med larm" | CP 4.4.7 c säger bara att certifikatet inte får accepteras; vad som då ska ske med meddelandet regleras inte i CP/CPS | Ingen rättelse; utfallet "klartext" vilar enbart på de tekniska reglerna (TR-19) |
| B4-09 | **4.8 Drift**, certifikat: "eget förnyas minst två veckor före utgång" | CP/CPS anger ingen frist för innehavarens förnyelse; tre månader gäller utfärdarnycklar (CP 4.7) | Ingen rättelse; fristen kommer från de tekniska reglerna |

## B5. MOTSÄGELSER (CP, CPS och mot specifikationens återgivning av de tekniska reglerna)

| # | Var | Motsägelse |
|---|---|---|
| B5-01 | CP 4.4.7 c mot specifikationens TR-16 | CP: kan spärrkontroll inte genomföras ska certifikatet inte accepteras. TR-16 (ur de tekniska reglerna, inte lästa här): kan ny spärrlista inte hämtas används den föregående, även utgången, och administratören larmas |
| B5-02 | CP 4.4.6 mot TR-16 | CP: ny spärrlista minst en gång per dygn. TR-16: giltighet 24 timmar, ny varje timme. Förenligt, men olika uppgifter |
| B5-03 | CPS 6.1.3 mot TR-17 | 1 024 bitar mot 2 048 (systemcertifikat) och 4 096 (rot) |
| B5-04 | CP 2.6.1 / CPS 2.6.1 mot TR-15 | Katalogens värdnamn: steria.se mot expisoft.se |
| B5-05 | CP, interna hänvisningar | 2.1.5.3, 2.10 och 4.9 c hänvisar till "4.4.9", 2.6.2 till "4.4.8"; avsnitt 4.4 slutar med 4.4.7. Periodicitet står i 4.4.6 och spärrkontroll i 4.4.7 |
| B5-06 | CP mot CPS, numrering av 4.4 | CP har 4.4.5 Öppettid, 4.4.6 Periodicitet, 4.4.7 Spärrkontroll. CPS saknar öppettidsavsnittet och har 4.4.5 Periodicitet, 4.4.6 Spärrkontroll |
| B5-07 | CP 2.1.5.1; CPS 1.3.5 | CP hänvisar till "1.3.4.1" för lämpliga användningsområden; avsnittet heter 1.3.5.1. CPS numrerar underavsnitten till 1.3.5 som 1.3.4.1 och 1.3.4.2 |
| B5-08 | CP 6.1.2.1 mot 3.1.3 och 3.1.4 | 6.1.2.1 hänvisar till 3.1.3 för legitimering; legitimeringen står i 3.1.4 |
| B5-09 | CP "Roller", 1.3.3 och 2.1.1.1 f | Vem utser RA: "Det är PCA som tilldelar och beslutar om rollen RA" (Roller); "Utfärdaren åtar sig att … utse RA" (2.1.1.1 f); "Det är RA som utser personer behöriga att agera i rollen RA" (1.3.3) |
| B5-10 | CP 4.5.2 mot CPS 4.5.2 | Loggar granskas "kontinuerligt" (CP) mot "dagligen under systemets öppettider" (CPS) |
| B5-11 | CP 4.5.3 mot CPS 4.5.3 | CP: samtliga loggar ska ha integritetsskydd. CPS: "Dataintegriteten för manuellt förda loggar kan dock ej garanteras" |
| B5-12 | CP 5.1 mot CPS 5.1 | Säkerhetskontroll "kontinuerligt" (CP) mot "årliga säkerhetskontroller" (CPS) |
| B5-13 | CP, definitioner mot 1.1 | Definitionerna talar om aktiva kort, hårda och mjuka certifikat; "Certifikat" definieras två gånger med olika innebörd; 2.1.1.3 c nämner "e-legitimationsinnehavaren". Policyn i övrigt avser fil (PKCS #12) |
| B5-14 | CP 6.3.3 mot CPS 4.7 (figur) | CP: utfärdarcertifikat 10 år. CPS-figuren visar tre utfärdarnycklar CA1–CA3 och fem staplar "cert 5 år"; förhållandet mellan dem kunde inte läsas ur textutdraget |
| B5-15 | CP revisionshistorik mot CPS | Version 5 daterad 2005-08-22 (CP) och 2005-08-29 (CPS) |

---

# SAMMANFATTNING AV RÄTTELSER I SPECIFIKATIONEN

1. **Q13** kan stängas: `23-DGI-PRODAT` (PRODAT-testdata, nätägarfliken, fält 311, rad 364, 554, 570). Förbehåll: står inte på ESCO-fliken.
2. **Q15** står sig; lägg till att sändning av Z18 använder `B80` och att okända koder (`Z75`, `Z79`) avvisas (9.2.1).
3. **TEST-46**: 9.2.1 har `Z75`/`Z79`, inte `A75`/`B79`; hela filen nu läst.
4. **TEST-47**: hela filen nu läst; `-S` bara för U3.1.1.
5. **TR-24**: sakuppgifterna stämmer; lägg till B4-02 och B4-03; båda dokumenten nu lästa i sin helhet. Avsnitt 6.3 "Kvar att läsa" kan därmed tömmas på de två posterna.
6. **AT-49**: lägg till förutsättningarna A3-10, A3-15 och A3-17 (grunddata i förväg, förregistrerat tillstånd `TILLST74`, möjlighet att sända avsiktligt felaktiga Z03 och att kringgå 14-dagarsspärren i systemtest).
7. **B3 §5.6**: Z05-datum för el (10:e i 3.1.2), giltighet "1:a i nästa månad" för Z09F/Z09G; **B3 §5.2**, 8.2.1: felen är datum, ärendereferens och tillstånds-id.
8. Oklart och bör bekräftas i portalen: om 1.1.1 eller 3.1.1 är det frivilliga fallet (A4-13).
