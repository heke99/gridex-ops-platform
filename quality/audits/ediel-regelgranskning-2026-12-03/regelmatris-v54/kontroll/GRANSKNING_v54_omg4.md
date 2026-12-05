# Granskning av regelmatris v54, omgång 4 (oberoende)

Granskad 2026-12-05. Granskaren har inte byggt eller ändrat v54. Bara denna fil är skriven.

Underlag: `Ediel_regelmatris_Gridex_OPS_v54.xlsx` (flikarna **Fältkatalog DDQ DGI**, **Lucklista** och **PRODAT 27A per undertyp**), `LUCKLISTA.md`, `KONTROLL_v54.md`, `bygghandbok/` och `../beslut/BESLUTSTABELL_v54.tsv`. Källor: PRODAT/APERAK 26.A r4 och 27.A r1 (§2.1, §2.2, §2.6, §3.3, Bilaga 4), Excelfilen "Uppgifter i PRODAT 26.A/16.B april 2026" (läst, inte ändrad), UTILTS/APERAK 25.A-5 (§3.7, §3.9, Bilaga 1–2) och Generella tekniska regler 24.A r7 (T).

Radnummer avser Excelradens nummer i fliken **Fältkatalog DDQ DGI** (rubrikraden är rad 6, första datarad är rad 7).

Sidnummer i källorna är satta efter sidfoten "Sida N av M", som står sist på varje sida i textuttaget. Kontroll: P §3.3 börjar på s. 91 och P Bilaga 4 på s. 121. Båda stämmer med innehållsförteckningen.

## 1. Omfattning och metod

| Familj | Rader i katalogen | Slumpade stickprov (seed 54) | Helkontroll utöver stickproven |
|---|---|---|---|
| PRODAT (46 undertyper × 77) | 3 542 | 130 (från 40 av 46 undertyper) | R/D/O i källan (huvudtyp) mot "Uppgifter i PRODAT" för alla 3 542 rader. R/D/O per undertyp för alla 438 rader där undertypen avviker från huvudtypen. Kod 223 per undertyp mot P §2.1 och Bilaga 4 s. 124. |
| UTILTS (E66, S07, E31, S05, S02, S03, E73, E74, ERR) | 358 | 35 | R/D/O för alla fält i E66, S07, E31, S05, S02, S03, E73 och E74 mot U §3.7.1–3.7.3. Fältmängd per meddelandetyp mot §3.7. |
| APERAK (PRODAT och UTILTS) | 31 | 20 | Fältmängd mot P §3.3 s. 92 och U §5 (A311–A505). |
| CONTRL | 44 | 22 | – |
| Kuvert | 37 | 22 | – |
| **Summa** | **4 012 rader i familjerna, 3 704 unika** | **229** | |

Varje stickprov prövades mot källan för alla nio uppgifter:

- fält, segment och element;
- format;
- R/D/O;
- villkor;
- kodvärden;
- byggregel;
- mottagningskontroll;
- felkod;
- källa.

För byggregel och mottagningskontroll prövades bara att regeln inte strider mot källan. Om reglerna räcker för att bygga lösningen bedömdes inte.

För felkoder kontrollerades automatiskt att A904 pekar på radens eget fältnummer i alla 165 använda PRODAT- och UTILTS-stickprov. Avvikelser: 0.

Följande stämmer mot källan. Detta är utfall och inga fynd.

- **PRODAT R/D/O.** Kolumnen "R/D/O i källan (huvudtyp)" stämmer i 3 542 av 3 542 rader med "Uppgifter i PRODAT". Tabellerna i P 26.A §2.2 och P 27.A §2.2 är lika.
- **Avvikelser per undertyp.** Alla 438 kontrollerade avvikelser har stöd i källtexten. Exempel: "Frivillig i Z06E och Z06G", "Skickas i Z14, utom i Z14N", "Obligatorisk i Z04D", fält 240 som bara gäller naturgas och Elanvändare i Z06E men inte i Z06F.
- **UTILTS R/D/O.** Alla kontrollerade fält stämmer mot §3.7. Exempel: E66/209 D, S07/209 R, S05/260b –, S05/524–526 D, E73/209 D, E74/209 – och S02/520 D.
- **Undertyper.** Inga undertyper saknas. PRODAT har bara de undertyper som P §2.1 och Bilaga 4 s. 124 (fält 223) tillåter:
  - Z03: L, LK, C och H (Z25);
  - Z04: L, LK, C, H, A och D;
  - Z05: L, LK, C och H;
  - Z06: E, F och G;
  - Z08: LK och H;
  - Z09: B, D, E, F och G;
  - Z10: M;
  - Z13: V, VH och S;
  - Z14: N, V, VH och S;
  - Z15: C, V, VH och S;
  - Z18: V och S.

  Z03 och Z04 i varianterna D, F, G, A och B, liksom Z03H/Z05 i A och D, finns inte i källan. Att de saknas i katalogen är därför riktigt.
- **Fält.** Inga fält saknas. Alla 76 fält och grupper i "Uppgifter i PRODAT" finns i varje PRODAT-undertyp. UTILTS-typerna har exakt fältmängden i §3.7.
- **APERAK.** PRODAT-APERAK har alla tolv fält i P §3.3 och UTILTS-APERAK alla 17 i U §5.
- **Felkoder.** PRODAT använder ERC 40/41/42 och A903 100–110, vilket stämmer med P §3.3. UTILTS använder fältspecifika ERR-koder enligt U Bilaga 2:
  - E10 för 209 och 533;
  - E49 för 260a–c;
  - E29 för 506, 511 och 262;
  - E50 för 245;
  - E73 för 264;
  - E61 för 224;
  - E62 för 527;
  - E51, E87, E97, E98 och E90 för 515–517;
  - E55, E16 och E18 för 207.

  De härledda tillfälliga valen är märkta "(härledd, ej uttrycklig)" eller går via kolumnen Lucka.
- **Lucklistan.** Antal per kategori (4 + 4 + 4 + 16 = 28) och antal per "vem kan svara" (20/4/2/1/1) stämmer med fliken. Antalet berörda rader per lucka stämmer med kolumnen Lucka för alla luckor:
  - L-Svk9: 1 134;
  - L-Ei1: 42;
  - L-Svk30: 24;
  - L-Svk24: 18;
  - L-Svk1: 9;
  - L-Svk33: 6;
  - L-Svk36: 4;
  - L-Svk14, L-Svk27 och L-Svk10: 2 vardera;
  - L-Svk31 och L27-04: 1 vardera.

  Summan av rader med hänvisning är 1 191 (3 704 − 2 513 "Ingen").

## 2. Sammanfattning av fynd

| Klass | Antal |
|---|---|
| FEL | 4 |
| SAKNAS | 5 |
| MOTSÄGELSE | 4 |
| OSÄKER | 3 |
| NOT | 7 |
| **Summa** | **23** |

De viktigaste fynden:

- **G4-01 (SAKNAS).** Katalogen saknar 27.A-rader för alla undertyper utom S. Från 2027-04-01 finns inga giltiga katalograder för Z01–Z18 utom S-varianterna.
- **G4-06 och G4-07 (MOTSÄGELSE).** Felkoden säger att fältet ska avvisas med ERC 41 där kontrollen och handboken säger att det aldrig avvisas. Det gäller fält 235/236 i 52 rader och fält 313 i 40 rader.
- **G4-02 (FEL).** Fält 508 i UTILTS får E14 med motiveringen att U Bilaga 2 saknar kontroll. Källan har en kontroll med E50.
- **G4-08 (MOTSÄGELSE).** L-Svk9 hänger på 809 fält som inte används men saknas på NAD och DTM, som handboken och beslutstabellen räknar till frågan.

## 3. Fynd

### FEL

**G4-02 FEL – UTILTS fält 508 (Upplösning) får fel ERR-kod.**
- Plats: Fältkatalog DDQ DGI rad 3285 (S02), 3286 (S03), 3423 (E31), 3424 (E66), 3425 (S05) och 3426 (S07).
- Fynd: Felkoden lyder "Ingen egen funktionskontroll i U Bilaga 2; annat fel … UTILTS-ERR E14".
- Källan: U Bilaga 2 s. 130–131 (kontrollen av Leveransperiod, E50 "Invalid period") prövar uttryckligen leveransperioden mot upplösningen. Kontrollen gäller timme högst ett dygn, dygn högst en kalendermånad, månad och år, S02 tolv framtida månader och andelstal en hel månad.
- Motsägelser: K-04 i lucklistan och handboken säger "annars UTILTS-ERR E50". Katalogens egna 245-rader använder E50.
- Rättelse: Ange E50 för 508 när perioden inte stämmer med upplösningen. Behåll E14 bara som sista utväg, eftersom U s. 133 säger att koden "ska undvikas i möjligaste mån".

**G4-03 FEL – fel sida för A903-koderna i felkoden.**
- Plats: 168 PRODAT-rader, t.ex. rad 10, 16, 20, 59, 85, 91, 95, 134, 160, 166, 170, 209 och 545.
- Fynd: Felkodskolumnen hänvisar till "A903 103/104/105/107/108/110 (P §3.3 s. 93)".
- Källan: A903-tabellen står på s. 94. Kontrollkolumnen i samma rader (t.ex. rad 316 och 545) anger s. 94.
- Följdfel: Intervallet "P 26.A r4 §3.3 s. 92–95" i alla PRODAT-rader, och i `KONTROLL_v54.md` (tabellen "Uppgift | Ifyllt i omgång 4", raden Felkod), missar A905-regeln för ERC 41/42 ("<<Fältnamn>> saknas" och "Felaktigt <<fältnamn>> XXXX"), som står på s. 96.
- Rättelse: Ange s. 94 för A903 och s. 93–96 för §3.3.

**G4-04 FEL – fel sida för UTILTS-ERR E14.**
- Plats: alla 163 UTILTS-rader med "UTILTS-ERR E14 (U Bilaga 2 s. 132)", t.ex. rad 3241, 3424 och 3426. Dessutom `KONTROLL_v54.md` (raden Felkod), där Bilaga 2 anges som "s. 130–132".
- Källan: E14 "Other reason" står på s. 133 i U 25.A-5. Bilaga 2 omfattar s. 130–133.

**G4-05 FEL – K-02 saknas i kolumnen Lucka för fält 312.**
- Plats: 38 PRODAT 26.A-rader med fält 312, t.ex. rad 8, 158, 1208, 1358 och 2483.
- Fynd: Kolumnen "Tillåtna kodvärden" visar okommenterat det inaktuella "P Bilaga 4: Giltiga koder: E2SE5A (elmarknaden) E2SE6B". Kolumnen Lucka säger "Ingen".
- Varför det är fel: Felet i Bilaga 4 är just lucka K-02. Enligt `LUCKLISTA.md` ska varje fält som berörs av en lucka ha luckans ID. K-02 har ändå "Berörda fält –".
- Rättelse: Ange E2SE6A i kodkolumnen, med E2SE7A från 2027-04-01, och hänvisa till K-02. Samma sak gäller fält 313 och K-01, se G4-07.

### SAKNAS

**G4-01 SAKNAS – PRODAT 27.A saknas för alla undertyper utom S.**
- Plats: Fältkatalog DDQ DGI, kolumnen Giltighet.
- Fynd: 2 926 rader är märkta "PRODAT 26.A r4 (E2SE6A), gäller till och med 2027-03-31". Bara Z13S, Z14S, Z15S och Z18S (308 rader, rad 2941–3248) har 27.A. Från 2027-04-01 saknar katalogen alltså giltiga rader för Z01, Z02, Z03, Z04, Z05, Z06, Z08, Z09 och Z10 samt Z13V/VH, Z14N/V/VH, Z15C/V/VH och Z18V.
- Varför det spelar roll: Fliken **PRODAT 27A per undertyp** har 3 150 rader för alla 13 huvudtyper. P 27.A ändrar bara lite jämfört med 26.A:
  - fält 312 är E2SE7A;
  - Bilaga 4 för fält 260 i Z04A lägger till "sistahandsleverantör";
  - fält 223 får koden S19.
- Rättelse: Lägg till 27.A-rader för alla undertyper, eller skriv att 26.A-raderna gäller även från 2027-04-01 med de angivna ändringarna. Annars stämmer inte uppgiften om "alla fält som DDQ och DGI skickar eller tar emot" för perioden från 2027-04-01.

**G4-09 SAKNAS – rättelsepost för tryckfelet Z34/E34.**
- Plats: fliken Lucklista och `LUCKLISTA.md`, kategorin "Rättelse av källan att begära".
- Källan: P 26.A §2.1 s. 15 (likadant i 27.A) trycker transaktionstypen "Z34" för undertyp E. §2.6 och Bilaga 4 s. 124 anger E34.
- Fynd: Handboken (`bygghandbok/10_PRODAT_gemensamt.md` rad 25, `15_Z06.md` rad 16 och `90_kodlistor.md` rad 160) hanterar tryckfelet. Katalogen använder E34, till exempel i rad 1168 och 1693. Lucklistan har ändå ingen K-post, fast samma slags tryckfel i Bilaga 4 har fått K-01 och K-02.

**G4-10 SAKNAS – rättelsepost för gammal text om mikroproduktion i "Uppgifter i PRODAT".**
- Källan: Excelfilen "Uppgifter i PRODAT" (april 2026) har noteringar som fortfarande säger "mikroproduktion":
  - rad 98, fält 319;
  - rad 19, Z09 fält 210;
  - rad 21, Z09 fält 211.

  P 26.A r4 §2.2 s. 21–22 säger "produktion" efter ändring 26.A.0 ("omfatta all produktion, inte bara mikroproduktion").
- Fynd: Katalogen återger den gamla noteringen i kolumnen Villkor i 42 rader, t.ex. rad 582 (Z04L/319) och rad 882 (Z04D/319). Byggregeln i rad 882 rättar texten ("avgränsar inte till mikroproduktion"), men Villkor gör det inte, och lucklistan har ingen post.
- Rättelse: Lägg till en K-post eller en "Enligt källa"-märkning i Villkor.

**G4-11 SAKNAS – L-Svk22 är inte kopplad till kuvertfältet.**
- Plats: Fältkatalog DDQ DGI rad 3698 (Kuvert UNZ/0036) och rad 3672 (CONTRL UNZ/0036).
- Fynd: Raderna anger regeln "Svensk UTILTS paketeras som ett meddelande per utbyte" och har Lucka "Ingen". L-Svk22 (flera UNH eller olika NAD+MR i ett UTILTS-kuvert) har "Berörda fält –".
- Rättelse: Hänvisa till L-Svk22 från UNZ/0036 och UNH/0062 i kuvertet, och från fält 208 i UTILTS.

**G4-12 SAKNAS – L-Svk9 saknas för NAD-roller och DTM i SG8.**
- Plats: Fältkatalog DDQ DGI. Ingen rad för SG17/NAD-fält (227, 228, 233, 250 och så vidare) eller SG8/DTM-fält (210, 211, 302, 321) har L-Svk9.
- Varför det är ett fynd: `bygghandbok/10_PRODAT_gemensamt.md` rad 322 och beslutstabellen (E25, Svk9) säger att samma CCI, RFF-kvalificerare **eller NAD-roll** bara får förekomma en gång per SG8, och att DTM i SG8 får förekomma högst 5 gånger. Dessa upprepningar ska hanteras i APERAK med samma tillfälliga val. Se också G4-08.

### MOTSÄGELSE

**G4-06 MOTSÄGELSE – fält 235/236 (Postnr- och Postort-anläggning).**
- Plats: 52 rader, t.ex. rad 71, 72 (Z01L), 146, 147, 221, 222, 296, 297, 371 och 372.
- Fynd: R/D/O i undertypen är "D". Felkoden säger "Villkoret uppfyllt men fältet saknas: ERC 41, A904 235". Kontrollkolumnen i samma rad säger "Saknat 235/236 avvisas aldrig (tryckt O, P §2.2 s. 23; vit rad utan villkor i Bilaga 4 s. 126)".
- Handboken: `10_PRODAT_gemensamt.md` rad 545 säger att saknade 235/236 inte ger någon avvisning (E52).
- Källan: Huvudtypen är O i alla PRODAT. Uppgiften "om det är möjligt" (P Bilaga 3 s. 120) är en sändregel, inte ett villkor som kan ge avvisning.
- Rättelse: Ta bort ERC 41 från felkoden, eller låt R/D/O vara O och flytta "om möjligt" till byggregeln.

**G4-07 MOTSÄGELSE – fält 313 (Kvittensbegäran).**
- Plats: 40 PRODAT-rader, t.ex. rad 312 (Z03L) och 2946 (Z13S).
- Fynd: Felkoden börjar med "Saknas: ERC 41, A904 313, A905 "Kvittensbegäran saknas"" och fortsätter i samma cell med "Saknad kvittensbegäran är inget fel (T 24.A r7 §2.2 s. 18; Beslut 2026-12-05 Svk4)".
- Varför det är fel: Med T §2.2 och K-01 ska den första meningen bort. Kolumnen Lucka säger dessutom "Ingen" fast K-01 gäller. I 27.A-raderna (t.ex. rad 2946) saknar kontrollkolumnen regeln om att utelämnad 313 inte avvisas.

**G4-08 MOTSÄGELSE – L-Svk9 sitter på fält som inte används.**
- Plats: 809 av de 1 134 raderna med L-Svk9 har R/D/O "–" i undertypen, t.ex. rad 582 (Z04L/319) och rad 2526 (Z15C/323).
- Fynd: Samma cell säger först "Används inte i undertypen. Medskickat fält får inte ge negativ APERAK … (T §7.5)" och sedan, via L-Svk9, att det tillfälliga valet är ERC 42 för fältet.
- Varför det är fel: Frågan i L-Svk9 gäller dubblerad CCI++Z13 (fält 223) och dubblerad RFF+LI (fält 226). Kopplingen har lagts generellt på alla 27 SG14- och SG16-fält i alla undertyper. Den är alltså för bred (fält som inte används) och samtidigt för smal (NAD och DTM saknas, se G4-12).
- Rättelse: Begränsa L-Svk9 till fält som används i undertypen, och lägg till NAD-roller och DTM i SG8.

**G4-13 MOTSÄGELSE – CONTRL UNB/0031.**
- Plats: Fältkatalog DDQ DGI rad 3646.
- Fynd: "R/D/O i undertypen" är X och "R/D/O i källan" är D i samma rad. Byggregeln ("Utelämna i CONTRL") stämmer med T rad 595 (CONTRL begär inte CONTRL). Kolumnen för källan återger däremot den generella UNB-tabellen.
- Rättelse: Märk källkolumnen eller förklara skillnaden.

### OSÄKER

**G4-14 OSÄKER – vilken A903-kod gäller för okänd anläggning: 105 eller 107?**
- Plats: 35 rader, t.ex. rad 20, 95, 170, 545 (Z04L/209) och 620. Kontrollkolumnen säger "Okänd anläggning ger ERC 40 med A903 105 (§3.3 s. 94)".
- Källan: P §3.3 s. 93–94 kopplar "Oidentifierad anläggning … kan inte (tillsammans med nätområde-id) identifieras" till 105. "Okänd anläggning, avsändaren/mottagaren känner inte till aktuell anläggning" kopplas till 107.
- Övrigt underlag: Handboken (`14_Z05.md` rad 126 och 267) väljer 105 med stöd i TGT 3.2.1 och använder 107 för "känd men Gridex inte leverantör".
- Bedömning: Katalogen använder källans ord "okänd" för den kod som källan ger "oidentifierad". Valet kan vara rimligt, men det är härlett från TGT och inte märkt som härlett.
- Rättelse: Skriv "Kan inte identifieras" i stället för "Okänd anläggning", eller märk 105 som "härledd ur TGT 3.2.1".

**G4-15 OSÄKER – Z18S fält 324.**
- Plats: Fältkatalog DDQ DGI rad 3211.
- Fynd: Tillåtna kodvärden är B77–B80. P 27.A Bilaga 4 s. 125 tillåter B77, B78, B79, B80 och E37.
- Bedömning: Att DGI inte ska sända E37 ("No valid grid access contract", som nätet anger i Z15) är rimligt, men begränsningen är inte märkt som härledd. Mottagningskontrollen nämner E37.

**G4-16 OSÄKER – CONTRL- och kuvertraderna kontrollerades bara i stickprov.**
- Plats: rad 3630–3710.
- Utfall: Ingen avvikelse hittades i 44 stickprov mot T §2.1.3, §4.1–4.3, §5.2 och §6.1–6.2. Exempel som stämmer: UNOC för PRODAT och UTILTS, UNOB eller UNOC för CONTRL, CONTRL:2:2:UN:EDIEL2, UCI/0083 1 eller 4 och UCI/0085 X.
- Begränsning: Tabellerna i T har inte jämförts rad för rad mot alla 81 rader.

### NOT

**G4-17 NOT – L-Svk9 är rimlig i sak.** Frågan har bara delvis svar i källan. P §2.5 s. 40 anger högst 18 SG14 och högst 10 SG16. P §3.3 ger 40/104 för ett ärende som tagits emot tidigare, men det gäller ett nytt meddelande och inte en upprepning i samma SG8. Inget i P 26.A, P 27.A eller T säger vilken kod som gäller för en upprepad kvalificerare. Av de 1 191 hänvisningarna har alltså de 57 som inte gäller L-Svk9 stöd: de pekar på rätt fält och frågan saknar svar i källan. Problemet med de 1 134 L-Svk9-raderna är var hänvisningen sitter (G4-08 och G4-12), inte att luckan finns.

**G4-18 NOT – L-Svk10 kan bli icke-blockerande.** Z09D sänds av DDQ och tas aldrig emot av Gridex. Det tillfälliga valet säger själv "Gridex sänder aldrig så och tar inte emot Z09D". Det som är oklart är nätets kod i APERAK till Gridex. Gridex behöver bara kunna läsa ett negativt APERAK med vilken A904 som helst. Luckan kan stängas som "ej tillämplig för Gridex mottagning".

**G4-19 NOT – L-Q-D-03 gäller inte rollerna DDQ och DGI.** Luckan gäller nätföretagets underrättelser enligt EIFS 11 kap. 14–16 §§. Det tillfälliga valet ("raderna märks som ej tillämpliga för DDQ/DGI") gör den till en avgränsning och inte en lucka. Den kan flyttas ut ur listan.

**G4-20 NOT – summeringen per "vem kan svara".** I `LUCKLISTA.md` räknas L27-01 ("Ei (föreskrift) och Svenska kraftnät (Ediel-format)") som "Ei 1". Raden borde stå som en egen kombination, så som L27-02 gör.

**G4-21 NOT – kolumnen "Tillåtna kodvärden" för fält 262.** I rad 1731 (Z09E/262) och motsvarande rader står "160, SVK". Det är kodlistans kvalificerare (1131/3055), inte tillåtna värden. Bilaga 4 anger "Giltigt Ediel-id för balansansvarig".

**G4-22 NOT – kolumnen Villkor för Z04L/319.** Rad 582 citerar Excelnoteringen om mikroproduktion för en undertyp där fältet inte används. Felet ingår i G4-10 och nämns här bara för spårbarhetens skull.

**G4-23 NOT – granskningens gränser.** Handbokens alla 31 filer har inte jämförts fält för fält mot katalogen. Bara 10_PRODAT_gemensamt, 11–15, 22, 30, 01 och BESLUT.md har sökts på de fält som fynden gäller. Format har stickprovskontrollerats mot §2.6 och §3.9, men inte helkontrollerats.

## 4. Lucklistans 28 poster i korthet

| Post | Bedömning |
|---|---|
| L-Ei1, L-Ei3, L-Svk1, L-Svk14, L-Svk21, L-Svk22, L-Svk24, L-Svk27, L-Svk30, L-Svk31, L-Svk33, L-Svk34, L-Svk36 | Kvarstår. Inget svar hittades i P, U eller T. L-Svk22 saknar fältkoppling (G4-11). |
| L-Svk9 | Kvarstår i sak. Fältkopplingen behöver rättas (G4-08 och G4-12). |
| L-Svk10, L-Q-D-03 | Kan stängas eller avgränsas (G4-18 och G4-19). |
| L27-01 – L27-04 | Rimliga som "2027, tas inte med nu". L27-04 har rätt källa: P 27.A Bilaga 4 s. 125 med "sistahandsleverantör". |
| L-1a3, L-1a6, L-J1, L-J2 | Ägarens beslut. Ingen källa kan avgöra dem. |
| K-01 – K-04 | Riktiga. K-01 och K-02 saknar fältkoppling i katalogen (G4-05 och G4-07). Rättelseposter saknas för Z34/E34 (G4-09) och för texten om mikroproduktion (G4-10). |
