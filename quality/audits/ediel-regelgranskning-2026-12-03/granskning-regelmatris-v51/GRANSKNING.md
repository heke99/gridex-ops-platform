# Granskning av Ediel-regelmatris för Gridex OPS, version 51

**Datum:** 2026-12-04. **Granskat:** `Ediel_regelmatris_Gridex_OPS_v51.xlsx` (SHA-256 `d3f5be87a7508c757f50e9553a6b561d94bf5bcc13e92eaaa0053ecef304e4e7`, 1 017 flikar, cirka 113 000 rader) och lathunden `Cheat_sheet_Ediel_Gridex_OPS_v51.md`. Filerna är inte ändrade; hashen är densamma före och efter.

**Källor:** de dokument som ligger till grund för [KRAVSPEC_OCH_SYSTEMDESIGN.md](../KRAVSPEC_OCH_SYSTEMDESIGN.md), kontrollerade 2026-12-04 mot Edielportalen (oförändrade): PRODAT/APERAK 26.A rev 4, 27.A rev 1, Excel-matrisen "Uppgifter i PRODAT 26-A", UTILTS/APERAK 25-A-5, generella tekniska regler 24.A **rev 7** (2026-12-03), AI-listan 14-A-3, exempelsamlingar, kodlistor, handboken 26B, EIFS 2025:1 i Ei:s tryckta original, testhandledningar och testdata, och lagtexterna för 2027.

**Filer här:** [fynd.csv](fynd.csv) (285 fynd, ett per rad, med flik, rad, regel-ID, vad matrisen säger, vad källan säger med sida och citat, förslag och säkerhet) · [tackning.csv](tackning.csv) (576 rader: vad som kontrollerats per flik och hur) · [delrapporter/](delrapporter/) (nio granskares rapporter).

## Svar i korthet

Matrisen är **i sak mycket nära källorna**. Det som går att kontrollera maskinellt stämmer nästan helt:

- **PRODAT fältstatus (R/D/O)** för alla typer och undertyper, 26.A och 27.A: tiotusentals celler i undertypsflikarna, fältmatriserna och Z06-kombinationerna jämförda mot Svenska kraftnäts Excel-matris och §2.2. Inga avvikelser.
- **Struktur:** alla 664 element för PRODAT och APERAK, och de 71 segment- och 161 elementraderna för UTILTS, stämmer i format och status.
- **Felkoder och fasta texter** för APERAK på PRODAT, och koder och felkoder i UTILTS Bilaga 1 och 2.
- **Kodlistor:** tidsserieprodukter (cirka 2 000 rader) och räkneverkskoder, cell för cell.
- **EIFS:** alla 505 rader i paragrafflikten är ordagranna mot Ei:s tryckta original, med rätt sidor.
- **Exempel:** alla 66 UTILTS-exempel har rätt segmentantal och giltiga kontrollsiffror.
- **Testfall:** alla 631 provsteg finns ordagrant i testhandledningarna.
- **Konsistens:** av 120 415 interna länkar pekar ingen på något som saknas; alla 277 loggade ändringar finns i cellerna; inga inaktuella källversioner.

Men den går **inte att bygga direkt från på alla punkter**. Felen är få och samlade, och de flesta fynd gäller uppgifter som saknas för att kunna programmera en regel. Fyndtyperna:

| Typ | Antal | Betydelse |
|---|---|---|
| FEL | 8 | Matrisen säger något som källan inte säger |
| MOTSÄGER_VÅRT_UNDERLAG | 9 | Matrisen och vår kravspecifikation säger olika; avgjort mot källan |
| INTERN_MOTSÄGELSE | 16 | Två flikar i matrisen säger olika om samma sak |
| SAKNAS_I_MATRISEN | 7 | En regel i källan saknas |
| OSÄKERT | 21 | Källan är otydlig, eller fyndet vilar på tolkning |
| FEL_HÄNVISNING | 18 | Sakinnehållet stämmer men sidan eller avsnittet är fel |
| OFULLSTÄNDIG | 206 | Det saknas något som behövs för att bygga: kodvärde, kvalificerare, position, startpunkt för frist, exakt felkod |

## Rättas före bygget — fel och motsägelser som ger fel beteende

| # | Vad | Rätt enligt källan | Fynd |
|---|---|---|---|
| 1 | **Utelämnad kvittensbegäran (fält 313)** ger ERC 41/313 — och på en rad helavvisning 27 — i flera flikar, bland annat för Z02 | Inte ett fel. Generella tekniska regler 24.A rev 7 §2.2 s. 18: "En utelämnad begäran om APERAK ska inte behandlas som ett fel." Matrisens egen huvudregel VP-07 säger samma sak. Behåll avvisning bara för andra värden än AB/NA | PV1, PV2, PV3 |
| 2 | **Mottagen mätmetod Z02 (tim) avvisas** med 42/217 i el, cirka 232 rader | Bara *sändning* av Z02 är utgången. Bilaga 4 s. 123 listar Z02 som giltigt vid mottagning, och §1.7 s. 10: L917 med Z02 ska inte ge negativt APERAK | PV3 |
| 3 | **Z13S (27.A) avvisar mätmetod Z03** med 42/217 | Modellen för Z13 i 27.A (s. 33) tillåter Z03 och Z04, och 27.A:s eget exempel använder Z03. Raden PV-005 i övergångsfliken har rätt | P |
| 4 | **40 kalenderdagar för Z09F/Z09G** räknas från giltighetsdagen i meddelandet | Räknas från mottagen anmälan, eller från det begärda datumet om det ligger senare (EIFS 11 kap. 11 §; handboken 26B §4.1.14 s. 96 och 106). Fliken "Z09FG regelmatris" rad 10 har rätt; bevakningsplanen och fältfacit för 217 har fel | PV4 |
| 5 | **Löpnummerfel (fält 314):** en flik ger funktion 27 plus ERC 42/314; fem flikar ger ingen ERC | §3.5 s. 105 kräver minst ett ERC-segment även när hela meddelandet avvisas; Bilaga 4 s. 122 anger funktion 27 men ingen kod. Välj en kod och använd den överallt; vårt förslag är ERC 42 med fält 314 (vår D10) | PV2, PV3 |
| 6 | **Z04A (anvisad leverans)** tas emot bara med bilateral överenskommelse | EIFS 11 kap. 12 § gör meddelandet obligatoriskt och föreskriften går före anvisningen (P §2.6 s. 67). Ska alltid tas emot. Kvar som fråga till Svenska kraftnät (vår Q24) | K, G |
| 7 | **E66 till energitjänsteföretag med anledning E88** avvisas med 42/223 | U §3.6.11: E23 gäller "om inte annat överenskommits", och E88 är en giltig kod i Bilaga 1. Ska inte avvisas | U |
| 8 | **E37 i Z18V** tillåts på en rad i "PRODAT per undertyp" (rad 2600) | Modellen för Z18 i både 26.A och 27.A (s. 36) visar bara B77–B80; matrisens egna Z15/Z18-flikar utesluter E37 | P |
| 9 | **Grå fält 240 och 251** ger ERC 41 i Z04L/LK-fliken | Grå fält behöver inte kontrolleras "vare sig de finns eller inte" (Bilaga 4 s. 121; vår ACK-34). Z04A/Z25-fliken har rätt | PV3 |
| 10 | **Samma fältrad-ID med olika innehåll:** 284 ID i både energidelningsfliken och Z13/Z14-fliken, lika många för Z15/Z18. Energidelningsfliken använder `S17`, som 27.A förbjuder vid energidelning | Ett ID, en regel. Från 2027-04-01 används `S19` vid energidelning (27.A §2.3) | K |
| 11 | **EU-förordningen 2026/855, dataobjekt:** objekten K och M saknar avräkningspunktens id och ny leverantörs id, L saknar avräkningspunktens id, och objekt B saknas helt | EU 2026/855 bilaga, tabell IV. Fliken "Regler vid leverantörsbyte v46" har rätt | E |
| 12 | **Kvittensfliken:** på 83 rader ur UTILTS Bilaga 1 och 2 står kodvärdet i kolumnen för fältnamn, och kolumnen för giltiga koder är tom | Innehållet stämmer, men ett program som läser kolumn för kolumn får ingenting | U |
| 13 | **"Gridex nuläge" kallar 121 VERIFIED / 231 PASSED för implementeringsstatus** | Siffrorna stämmer mot masterplanens täckningsfil, men alla 231 kontrakt står som "inte körd mot systemet". Märk dem som ledgerstatus | G |

## Osäkert — bör avgöras

- **Certifikatlivslängd två år från 2027-01-07** begränsas i matrisen till PRODAT. Löptexten i rev 7 (A.3.3, A.4.8) gäller alla aktörers EDI-certifikat; i praktiken krypteras bara PRODAT.
- **Spärrkontroll som inte kan göras:** matrisen stoppar sändningen och kallar det ett designval. Rev 7 A.3.2.1 säger att föregående spärrlista används och administratören larmas; certifikatpolicyn från 2005 säger det matrisen säger. Vår Q26.
- **Energidelning:** en rad kräver balansansvar för både inmatning och uttag; elmarknadslagen 14 kap. 6 § kräver det bara för inmatningspunkten.
- **Z15C-exemplet** har en annan klocktid i tidsstämpeln (fält 326) än de andra exemplen; matrisen kopierar båda. Matcha i normaltid.
- **Fälten 235 och 236** har sändkrav D; källan säger O utan villkor. Märk som eget beslut om det är avsikten.
- **Gasfälten 320 och 240** saknas i el-flikarna. Rimligt, men skriv hur ett mottaget värde hanteras.
- **Lathunden:** "D blir O om villkoret saknas" har stöd i de tekniska reglerna (§7.5) men inte i UTILTS-anvisningen.

## Saknas i matrisen

- Mottagningsbeslut för **gemener i id-fält**: får inte avvisas; egen sändning med versaler (T §6; vår ENV-05).
- Ställningstagande till **certifikat per bolag** eller per ombud (vår Q29).
- **Procentvärden med tre decimaler** (U §3.6.4; enheten P1 tillåten i fält 264).
- Tre kodfel som vår gap-analys fann, att pröva på dagens main: ESCO-bindning (`esco` mot `energy_service_company`), utebliven kvittens för mail som behandlas i en senare körning, och omvänt tecken för E31.
- Avvikelsen **Z34/E34** i P §2.1 s. 15 i fliken för källavvikelser (matrisen använder rätt kod).

## Det som saknas för att bygga direkt (206 fynd, OFULLSTÄNDIG)

Sakinnehållet finns oftast någonstans i matrisen eller i källan, men inte i den kolumn eller form ett program behöver. De största grupperna:

| Vad som saknas | Var | Omfattning |
|---|---|---|
| **Kodvärden** för fält som ska sändas: mätmetod (217), tidslängd (508, inklusive tidsenhetskoderna 801/802/804/806), rapporteringsfrekvens (222), orsak (324), status (322) | "PRODAT per undertyp", "PRODAT 27A per undertyp" | 72 rader |
| **Fasta värden och kvalificerare** på elementnivå (t.ex. 0052=D, 0054=97A, 2379=203, koderna i 6313) och **komponentposition** | "Elementstruktur" | 100 rader |
| **Maxförekomst och ordning** för segmenten | "Segmentstruktur" | 98 rader |
| **Felkod, fältnummer och feltext** där raden bara säger "använd felkod som stöds av det faktiska felet" | tre PRODAT-flikar | 262 rader |
| **CONTRL:** värden för UNB-avsändare och mottagare, datum, UCI S002/S003 (kopieras från mottaget UNB), UNT/UNZ-referenser; sändfrister och larm vid negativt CONTRL | CONTRL-flikarna | — |
| **Frister** utan startpunkt, räknesätt (kalenderdag, vardag, obestämd "dag"), helgflytt och undantag — t.ex. "inom 12 dagar" utan EIFS 7 kap. 5 §:s trettionde dag, och tre veckor för kundens godkännande utan att de räknas från nätföretagets mottagande av Z13 | EIFS-fliken, avräkningsfliken, DGI-flikarna | — |
| **Vem sänder till vem, utlösande händelse och Ediel-meddelande** per paragraf och processteg | "EIFS krav per paragraf", "Processkartor steg" | — |
| **Villkor som beror på tidsserieprodukt** kopplade så att de går att programmera | UTILTS-flikarna | — |
| **Filnamn:** exakt tillåtna tecken (a–z, A–Z, -, _ och punkt, ej först) | kanalfliken | — |
| **Gridex:** funktion och rad (inte bara fil), test som ska skrivas och beroendeordning; tomma Gridex-kolumner i två flikar | "Byggansvar i Gridex", "Acceptans och gränsfall", "Öppna driftbevis" | 158 rader |

## Felaktiga hänvisningar (18)

Sakinnehållet stämmer. Exempel: lathunden länkar R/D/O-definitionerna i PRODAT till s. 27 (ska vara s. 16); UNH-koderna i kuvertfliken till tekniska regler s. 15 (ska vara s. 19 i rev 7); flera flikar hänvisar till handboken **26A** där gällande är **26B**; sidor i 27.A länkas till 26.A-dokumentet; certifikatbyte vid ny adress till s. 21 (ska vara s. 44 och 52–53). Källregistret saknar poster för flera länkade källor, störst UTILTS 25.A r3 (drygt 3 000 länkar). Alla står i `fynd.csv`.

## Lathunden, påstående för påstående

Sakinnehållet stämmer i nästan allt. Att rätta: länken till R/D/O-definitionerna (s. 27 → s. 16); "fasta kolumnpositioner" för AI/BI (formatet är semikolonavgränsat med fast fältordning); begäran E72–E74 används bara efter bilateral överenskommelse och med en meddelandetyp per begäran; versionsvalet nämner inte r4 och inte att föregående version tas emot 1–14 oktober 2026; länken för UTILTS-kvittens (s. 103) visar flödet — koderna 312/313 står på s. 113.

## Viktig reservation: koden har ändrats

Matrisen jämför mot main-commit `32ad5a07`. Vår gap-analys gjordes på main från 2026-11-22. Sedan dess har main fått **967 commits**, och **494 filer** i Ediel-, mail- och databaskatalogerna har ändrats (main är nu `38198dde`, 2026-12-04). Gridex-flikarnas påståenden om koden och vår [GAPANALYS.md](../GAPANALYS.md) måste prövas mot dagens main innan de används för att bygga.

## Vad som inte är kontrollerat

Se `tackning.csv`. I korthet:

- Cirka 9 000 rader i provflikarna för Z0x, ESCO, energidelning och S01/S02 är bara kontrollerade på frister och sidhänvisningar.
- I de stora fältmatriserna är byggtexterna stickprovade; knappt 190 texter för mottagarkontroll är lästa men bara cirka 30 slagna mot källan.
- Provflikarna för AI- och BI-filer är inte granskade; kvittenskorrelationen är stickprovad.
- Kolumner som bygger på UTILTS 25.A r3, Basse eller NBS kunde inte kontrolleras, eftersom de texterna inte finns i underlaget.
- Kör- och källkvitton i Gridex-flikarna kunde inte kontrolleras; arkiven finns inte lokalt.
- Påståenden ur branschnyheter och Ei:s vägledning är inte kontrollerade.
- Flikarna utanför elhandelsföretag och ESCO (NBS/XML, balans, gas) är bara inventerade. Ingen av dem påstår att den gäller rollerna, men ingen säger heller uttryckligen att den inte gör det.

## Förslag till nästa steg

1. Rätta punkterna 1–13 ovan och de 18 hänvisningarna. Allt utom punkt 6 kan rättas direkt mot källan.
2. Fyll kodvärden, kvalificerare, positioner, maxförekomster och felkoder i de kolumner som är tomma (OFULLSTÄNDIG). Uppgifterna finns i källan och för det mesta redan någon annanstans i matrisen.
3. Ge varje frist egna kolumner: utlösande händelse, startpunkt, enhet, räknesätt, helgflytt, avsändare → mottagare, meddelande.
4. Gör om gap-analysen på dagens main och uppdatera Gridex-flikarna.
5. Därefter kan en rättad matris (v52) och en bygghandbok per meddelande tas fram ur den.
