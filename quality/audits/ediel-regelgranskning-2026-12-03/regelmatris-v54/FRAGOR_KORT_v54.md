> **ERSATT 2026-12-06 (omgång 14).** Den här filen gäller inte längre. Frågor som behövs nu: `FRAGOR_NU_v54.md` och `fragor_nu_v54.csv` (N-01–N-26). Parkerat till 2027: `PARKERAT_2027_v54.md` (P-01–P-15). Rättelser: `RATTELSER_TILL_EDIEL_v54.md` (R-01–R-15). Klassningen av alla frågor: `kontroll/KLASSNING_FRAGOR_omg14.tsv`.

# Frågor att besvara – kortversion (v54, omgång 13)

Kortversionen har alla 69 frågor men bara frågetext och mottagare. Underlag, berörda rader och tidigare nummer står i FRAGOR_ATT_BESVARA_v54.md.

| Grupp | Frågor |
|---|---|
| 1. Frågor till Svenska kraftnät (Ediel) | 42 |
| 2. Frågor till Energimarknadsinspektionen (Ei) | 6 |
| 3. Beslut för ägaren | 0 |
| 4. Saknad källa (dokument som behövs) | 6 |
| 5. Rättelser att be Ediel om | 15 |
| Summa | 69 |

## 1. Frågor till Svenska kraftnät (Ediel)

**F-001** (L-Svk1) · Svenska kraftnät (Ediel)  
Ett mottaget PRODAT eller UTILTS har i NAD+MR ett korrekt formaterat Ediel-id som tillhör en annan aktör än mottagaren. Negativt APERAK ska sändas. Vilken ERC och vilken A903-kod (PRODAT) respektive vilken ERC och A904 (UTILTS) ska det negativa APERAK innehålla? A903-listan 100–110 har ingen kod för fel mottagare.  
Svar: 

**F-002** (L-Svk14) · Svenska kraftnät (Ediel)  
Ett mottaget meddelande har avsändarens och mottagarens Ediel-id ombytta i UNB (0004 och 0010), men NAD+MS och NAD+MR är korrekta. Räknas det som fel mottagare? Ska negativt CONTRL, negativt APERAK eller inget negativt svar sändas, och med vilken kod?  
Svar: 

**F-003** (L-Svk21) · Svenska kraftnät (Ediel)  
Ett företag som en elproducent har utsett enligt EIFS 2025:1 7 kap. 12 § (roll DGI) ska anmäla start och avslut av mätvärdesrapportering till nätföretaget via Ediel. Vilket PRODAT-meddelande, vilken undertyp och vilken transaktionstyp ska användas (t.ex. Z13 och Z18 med S17)? Krävs elanvändarens godkännande på Mina sidor, och gäller 21-dagarsfristen (Z14N med A76) även i detta fall?  
Svar: 

**F-004** (L-Svk22) · Svenska kraftnät (Ediel)  
Vilken kvittens ska mottagaren sända när en överföring bryter mot paketeringsreglerna: (a) UTILTS med flera UNH eller flera olika NAD+MR i samma överföring (U 25-A-5 s. 48), (b) PRODAT med olika PRODAT-funktioner inom samma UNB–UNZ (P 27.A s. 15)? Ange kvittenstyp, om svaret ges per UNH eller per överföring, samt ERC och A903/A904.  
Svar: 

**F-005** (L-Svk24) · Svenska kraftnät (Ediel)  
En mottagen UTILTS har giltiga koder i både fält 311 (BPI) och fält 509 (underordnad roll), men kombinationen är oförenlig. Ska negativt APERAK ange A904 = 311 eller 509, och med vilken ERC? (En mottagen UTILTS-ERR utan fält 509 ger ERC 41 med A904 509, se FK-U-F-066-1-16/ERR-LUCKA.)  
Svar: 

**F-006** (L-Svk30) · Svenska kraftnät (Ediel)  
Vilken kvittensnivå (APERAK eller UTILTS-ERR) och vilken kod (ERC och A904, respektive orsak i STS+E01) gäller för en mottagen UTILTS där (a) BPI-suffixet -T eller -S inte stämmer med upplösningen, (b) kvarts- och månadsvärden eller olika mätmetoder blandas i samma meddelande, (c) flera olika anledningar till transaktionen förekommer i samma meddelande?  
Svar: 

**F-007** (L-Svk31) · Svenska kraftnät (Ediel)  
Vilken kvittens och kod ska elleverantören sända när ett mottaget UTILTS S02 har negativt värde i fält 515, när E98 enligt U 25-A-5 s. 132 bara gäller E30 och aggregerade värden? Ska S02 för en dygnsavräknad anläggning utan bilateral överenskommelse avvisas, och i så fall med vilken kod?  
Svar: 

**F-008** (L-Svk33) · Svenska kraftnät (Ediel)  
Hur ska mottagaren kvittera ett utbyte där UNA anger andra avgränsare än Ediels fasta tecken: negativt CONTRL, positivt CONTRL och negativt APERAK, eller godtas det? (Utbyte med UNOC:3 utan UNA ger negativt CONTRL enligt T 24.A §4.1.1, se Svk33-SVAR.)  
Svar: 

**F-009** (L-Svk36) · Svenska kraftnät (Ediel)  
Vilken kvittens och kod gäller när Å, Ä eller Ö förekommer i ett identifierande fält (anläggnings-id, serie-id, mätarnummer, dokument-id) eller i en subadress i UNB? Felet hör till APERAK, men ERC och A903/A904 anges inte.  
Svar: 

**F-010** (L-Svk9) · Svenska kraftnät (Ediel)  
Ett mottaget PRODAT har samma uppgift upprepad i en och samma anläggning (LIN), t.ex. två CCI++Z13 (fält 223), två RFF+LI (fält 226) eller två DTM+92 utan DTM+93 i Z09D. Vilken ERC och A903/A904 ska ges, och avvisas anläggningen eller hela meddelandet? Gör det skillnad om värdena är lika eller olika?  
Svar: 

**F-011** · Svenska kraftnät (Ediel)  
Ett mottaget Z04A (Z26, sistahandsleverantör) uppfyller inte förutsättningarna, t.ex. fält 260 är ett område där mottagaren inte är anvisad leverantör eller sistahandsleverantör, eller Z04A kommer före 2027-07-01. Ska mottagaren svara ERC 42 med A904 260 eller ERC 40 med A903 107, och inom vilken tid ska avvisningen ske?  
Svar: 

**F-012** · Svenska kraftnät (Ediel)  
Hur hanteras tillstånd för energidelning som har startats med S17 och är aktiva 2027-04-01, när P 27.A börjar gälla (S19, ”S17 och S18 används ej”)? Ska avslut (Z18 och Z15) ske med S17 eller S19, behålls tillstånds-id (fält 325) och ärendereferens (226), och hur hanteras ett Z15 som kommer efter bytet när Z18 sändes före bytet? (Se också F-034.)  
Svar: 

**F-013** · Svenska kraftnät (Ediel)  
Vilken kvalitetskod (STS+8) ska nätföretaget använda i E66 för ett preliminärt kvartsvärde i en månadsavräknad anläggning, när EIFS 2025:1 kräver att preliminära värden märks? Kod 21 gäller bara dygnsavräkning och 56 får inte användas för preliminära högupplösta värden. Ska serien alls skickas före ordinarie månadsrapport?  
Svar: 

**F-014** · Svenska kraftnät (Ediel)  
Vad ska ett mottaget Z15C innehålla: (a) får status i fält 322 vara A75 när kancelleringen gäller ett ogiltigt tillstånd, eller ska det alltid vara A74; (b) ska transaktionstyp S19 upprepas i Z15C vid energidelning enligt 27.A; (c) ska Z15C bära originalets DTM+693 oförändrat; (d) sänds Z15C också när den berättigade parten återtar ett eget Z18?  
Svar: 

**F-015** · Svenska kraftnät (Ediel)  
Vilken ERC och A903/A904 ska energitjänsteföretaget (DGI) ge när ett mottaget Z15C har en ärendereferens (fält 226) som inte motsvarar något mottaget Z15?  
Svar: 

**F-016** · Svenska kraftnät (Ediel)  
Hur tillämpas 24-timmarskravet i EU 2026/855 (steg 1.13–1.19) på Ediel-flödet vid leverantörsbyte: vilket meddelande startar fristen (Z03L när det sänds eller när nätet tar emot det), vilka meddelanden ska vara sända inom 24 timmar (Z04L, Z05L, Z04A), och räknas fristen i löpande timmar eller per arbetsdag över helg, helgdag och nyårsafton? Finns branschbeskedet (ETG 2026-04-28, ”oavsett dag i veckan”) publicerat? (Se också F-018.)  
Svar: 

**F-017** (L-Ei1) · Svenska kraftnät (Ediel) och Energimarknadsinspektionen  
Hur ska syftet ”Giltigt tillstånd saknas” (EIFS 2025:1 12 kap.) kodas i PRODAT, när fält 323 bara tillåter B71–B76? Ska en ny kod införas eller A75 i fält 322 användas, och i vilka situationer ska syftet anges?  
Svar: 

**F-018** · Svenska kraftnät (Ediel) och Energimarknadsinspektionen  
Från vilken tidpunkt (datum och klockslag) ersätter 24-timmarskravet tredagarsfristen i EIFS 2025:1 11 kap. 6 § och Elmarknadshandboken s. 88 för Z04L/LK och Z05L? Vilken frist gäller för ett Z03L som nätet tar emot 2026-12-30 eller 2026-12-31, och när ändras EIFS och Elmarknadshandboken? (Se också F-016.)  
Svar: 

**F-019** · Svenska kraftnät (Ediel)  
Skickar nätföretaget något PRODAT den 2027-07-01 för en kund som har anvisat avtal och som enligt lag (2026:1282) 25 § stannar hos samma elleverantör? Vilket PRODAT-meddelande och vilken transaktionstyp (t.ex. Z04A med Z26) används när en sistahandsleverantör tar över en uttagspunkt enligt elmarknadslagen 11 kap. 26–27 §§, och när en leveransskyldig leverantör tar över inmatning enligt 11 kap. 28 §?  
Svar: 

**F-020** · Svenska kraftnät (Ediel)  
Vilken teckenkodning (t.ex. ISO 8859-1 eller UTF-8) och vilket radslut (CRLF eller LF) ska AI- och BI-listor ha? AI-listan 14.A.3 kap. 3 anger bara semikolon som avskiljare och filtypen .csv.  
Svar: 

**F-021** · Svenska kraftnät (Ediel) och Energimarknadsinspektionen  
Vid energidelning begär energitjänsteföretaget (DGI) tillgång till mätvärden med Z13S även för överlåtarens produktionsanläggning. Ska överlåtaren godkänna begäran på nätföretagets Mina sidor inom 21 dagar på samma sätt som en elanvändare, och sänds Z14N med A76 om godkännandet uteblir?  
Svar: 

**F-022** · Svenska kraftnät (Ediel)  
Vilken ERC och A903 ska ges när ett mottaget Z09E eller Z06E (E34) avser annat än dödsfall eller konkurs och det saknas bilateral överenskommelse mellan parterna?  
Svar: 

**F-023** · Svenska kraftnät (Ediel)  
Hur ska nätföretaget svara på ett korrekt och behörigt UTILTS-Request (E73) när den begärda serien helt eller delvis saknas fast punkt och period är giltiga: tomt E66, UTILTS-ERR (vilken orsakskod och vilket fält 531) eller bara positivt APERAK? Får ett svar med glapp skickas som flera transaktioner per sammanhängande intervall? Hur kopplas svaren när två begäranden med olika 203/505 gäller samma serie och period, när svaret inte återger 203/505?  
Svar: 

**F-024** (L-V54-21) · Svenska kraftnät (Ediel)  
När ett energitjänsteföretags Ediel-avtal upphör och senare återupprättas, upphör då befintliga Z14V-tillstånd så att nytt Z13 och nytt godkännande från elanvändaren krävs, eller kan rapporteringen återupptas på samma tillstånds-id (fält 325)?  
Svar: 

**F-025** (L-V54-21) · Svenska kraftnät (Ediel)  
Hur rättas ett felaktigt Z09F vars giltighetsdatum redan har passerat, när Z09F och Z09G inte får ha retroaktiv tidpunkt? Får ett Z09G ha samma, nu passerade, datum, och ska nätet då svara positivt eller negativt (vilken ERC och A903)?  
Svar: 

**F-026** (L-V54-13) · Svenska kraftnät (Ediel)  
Vilken ERC (och A903 eller A904) ska elhandelsföretaget ange i negativt APERAK på en mottagen Z04L eller Z04LK som nätet enligt anvisningen inte borde ha skickat, till exempel för en Z03 som redan avvisats med negativt APERAK?  
Svar: 

**F-027** (L-V54-13) · Svenska kraftnät (Ediel)  
Fälten 214, 218 och 259 är obligatoriska i Z04 ”om mätarställningar skickas i MSCONS/UTILTS” (Uppgifter i PRODAT Q38, Q51 och Q62). Hur avgör mottagaren av Z04 om villkoret är uppfyllt, och vilket APERAK gäller om fälten då saknas?  
Svar: 

**F-028** (L-V54-13) · Svenska kraftnät (Ediel)  
Vilken ERC och A904 (223 eller 202) ska negativt APERAK ha när ett Z14 har S18 som svar på ett Z13 med S17, eller S17 som svar på ett Z13 med S18?  
Svar: 

**F-029** (L-V54-13) · Svenska kraftnät (Ediel)  
Ett Z15 har ärendereferens (fält 226) från ett tillstånd och tillstånds-id (fält 325) från ett annat. Ska mottagaren svara ERC 42 med A904 226 eller 325, eller ERC 40 med A903 (vilken kod)?  
Svar: 

**F-030** (L-V54-15) · Svenska kraftnät (Ediel)  
Får ett Z13S (S19, energidelning) enligt P 27.A ha retroaktivt startdatum i fält 302, hur långt bakåt, och vilket APERAK-utfall gäller om det inte är tillåtet? P 27.A Bilaga 4 s. 123 förbjuder bara framtida datum i Z13VH.  
Svar: 

**F-031** · Svenska kraftnät (Ediel)  
Hur ska mottagaren kvittera (CONTRL, APERAK eller UTILTS ERR, med vilken kod) ett UTILTS som helt saknar BPI i UNB 0026?  
Svar: 

**F-032** · Svenska kraftnät (Ediel)  
Ska A509 i negativt UTILTS-APERAK återge en otillåten rollkod från originalets fält 509 (t.ex. BY), eller ska A509 utelämnas?  
Svar: 

**F-033** · Svenska kraftnät (Ediel)  
Vilket värde i F520 (STS+8) förväntas i portalprovet för månadsfallet, när TGT Bilaga 1 bara anger tim och dygn?  
Svar: 

**F-034** · Svenska kraftnät (Ediel)  
Ska motparten efter skiftet till E2SE7A 2027-04-01 känna igen LI och tillstånds-ID (fält 325) från ärenden som påbörjades i E2SE6A, och ska svaret återge det ursprungliga LI? (Se också F-012.)  
Svar: 

**F-035** · Svenska kraftnät (Ediel)  
När ingår Z09B i TGT:s testsystem, och hur ska Z09B provas så länge det ligger utanför (TGT 6.0.6 §2.5)?  
Svar: 

**F-036** · Svenska kraftnät (Ediel) och Energimarknadsinspektionen  
I vilket Ediel-meddelande och fält anges den andel av inmatningen som ska tillgodoräknas en mottagare i energidelning?  
Svar: 

**F-037** · Svenska kraftnät (Ediel)  
Vilket värde ska CONTRL ange i UNB 0026 när originalets 0026 (Application Reference) är tomt?  
Svar: 

**F-038** · Svenska kraftnät (Ediel)  
Motsvarar avtalsnumren AVTAL 2015/1169 och AVTAL/5686 Ediel-avtalen (ombudsavtalen) från 2016 respektive 2026?  
Svar: 

**F-039** · Svenska kraftnät (Ediel)  
Vad ska A255 innehålla i negativt PRODAT-APERAK när det mottagna meddelandet saknar BGM 1004 (fält 203), och vilken ERC/A903 gäller?  
Svar: 

**F-040** · Svenska kraftnät (Ediel)  
Finns ett TGT- eller AGT-provfall för E66 med månadsenergi per kvart utan ställningar (transformatorundantag), och vilket F311 ska det ha?  
Svar: 

**F-041** · Svenska kraftnät (Ediel)  
Ska kravet i P 26.A s. 67 och P 27.A s. 66 att koden Z26 (Z04A) "i övrigt" bara får användas efter bilateral överenskommelse läsas så att det också gäller Z04A vid anvisning enligt lag (Handboken s. 75, EIFS 11 kap. 12 §) och för sistahandsleverantör (P 27.A s. 15), eller gäller kravet bara andra användningar av Z26?  
Svar: 

**F-042** · Svenska kraftnät (Ediel)  
Ska ett elhandelsföretag som tar emot en BI-lista vid en strukturförändring i ett nätavräkningsområde (Elmarknadshandboken 26B avsnitt 4.3.6, s. 107–109) kvittera listan eller på annat sätt bekräfta den till elnätsföretaget? Hur och inom vilken tid ska elhandelsföretaget meddela avvikelser som det hittar i listan? AI-listan 14.A.3 §1.1 säger bara att upptäckta avvikelser ska utredas innan något uppdateras.  
Svar: 

## 2. Frågor till Energimarknadsinspektionen (Ei)

**F-043** (L-Ei3) · Energimarknadsinspektionen  
EIFS 2025:1 1 kap. 4 § kräver att mottagaren uppmärksammas på saknad kvittens inom tre vardagar. Från vilken tidpunkt räknas de tre vardagarna: avsändningen, ankomsten till mottagarens EDI-system eller när 30-minutersfristen för kvittens har löpt ut?  
Svar: 

**F-044** · Energimarknadsinspektionen  
Har Ei beslutat eller remitterat föreskrifter med stöd av elsystemförordningen (2026:1522) 13 kap. 4, 8 och 10 §§, alltså om hur elleverantören ska hantera anmälningar om energidelning (t.ex. bekräftelse och om den får lämnas till en utsedd organisatör), om anmälans innehåll (andel, flera andelar) och om registret? Ange EIFS-nummer och ikraftträdande.  
Svar: 

**F-045** · Energimarknadsinspektionen  
Elsystemförordningen 13 kap. 11 § säger att andelen av inmatningen dras av från uttaget ”under samma kvart”, men inte vad som gäller när andelen är större än uppmätt uttag. Avser Ei att med stöd av 12 § föreskriva (a) att avdraget begränsas till uppmätt uttag och att överskottet inte förs till annan kvart, (b) ordning och avrundning vid flera inmatningspunkter, och (c) hur avdraget räknas om när mätvärden eller andel rättas efter att fakturan har ställts (kredit och omdebitering)?  
Svar: 

**F-046** · Energimarknadsinspektionen  
När och i vilken form ska nätföretagen offentliggöra vilken elleverantör som är leveransskyldig sistahandsleverantör i ett område, och kommer Ei att meddela föreskrifter om detta före 2027-07-01?  
Svar: 

**F-047** · Energimarknadsinspektionen  
Är ett ombud som elanvändaren har gett fullmakt att hämta mätvärden en berättigad part enligt elmarknadslagen 10 kap. och EU 2023/1162, så att ombudet ska använda tillståndsflödet (Z13/Z14) i rollen DGI och debiteras nätföretagets avgifter enligt 10 kap. 9 §?  
Svar: 

**F-048** · Energimarknadsinspektionen  
Hur ska timviktat medelpris enligt EIFS 2024:2 4 kap. 2 § redovisas när kundens förbrukning under fakturaperioden är noll?  
Svar: 

## 3. Beslut för ägaren

Inga frågor.

## 4. Saknad källa (dokument som behövs)

**F-049** · Energimarknadsinspektionen  
Hur genomförs kravet i direktiv (EU) 2024/1711 på att mätdata för energidelning kommuniceras minst månadsvis och på en kontaktpunkt i Sverige, och har elhandelsföretaget någon roll i det?  
Svar: 

**F-050** · Energimarknadsinspektionen och Svenska kraftnät (Ediel)  
Ska administratören av mätuppgifter skicka ett felmeddelande till berättigad part (DGI) när en Ediel-sändning av mätvärden misslyckas, och med vilket meddelande?  
Svar: 

**F-051** · Energimarknadsinspektionen och Svenska kraftnät (Ediel)  
Finns en officiell metod för ersättning mellan elhandelsföretag eller balansansvariga vid energidelning (rapporterande roll, produkt, fält, tidsordning och rättelse)?  
Svar: 

**F-052** · Svenska kraftnät (Ediel)  
Vilka handlingar krävs när ett energitjänsteföretag ansöker om Ediel-id och rollen DGI: registreringsbevis, underskrift av behörig firmatecknare och intresseanmälan?  
Svar: 

**F-053** · Skatteverket  
Gäller skattereduktionen för mikroproduktion av förnybar el (67 kap. inkomstskattelagen) för el som matas in efter 2025-12-31, och i så fall till vilket datum?  
Svar: 

**F-054** · Svenska kraftnät (Ediel)  
Vilka tidsserier, produkter och mottagare omfattas av beskedet om avveckling av timversioner, och från vilket datum upphör timversionen av E66 till elhandelsföretag?  
Svar: 

## 5. Rättelser att be Ediel om

**F-055** (K-01) · Svenska kraftnät (Ediel)  
Rättelse: P 26.A r4 och 27.A r1 Bilaga 4 s. 122 säger att meddelandet ”får endast avvisas om fältet saknas eller inte är AB eller NA” (fält 313), medan T 24.A r7 §2.2 säger att ”En utelämnad begäran om APERAK ska inte behandlas som ett fel”. Vilken regel gäller, och kan Bilaga 4 rättas?  
Svar: 

**F-056** (K-02) · Svenska kraftnät (Ediel)  
Rättelse: P 26.A r4 och 27.A r1 Bilaga 4 s. 122 anger fortfarande versionskoden ”E2SE5A (elmarknaden)”, som upphörde 2026-04-01. Gällande koder är E2SE6A och från 2027-04-01 E2SE7A (T 24.A r7 s. 19). Kan Bilaga 4 rättas?  
Svar: 

**F-057** (K-03) · Svenska kraftnät (Ediel) och eSett  
Rättelse: Elmarknadshandboken 26B s. 146 anger L654Q för industriförbrukning ”≥ 50 MW”, medan Tidsserieprodukter 2026-09-28, P och eSett NBS anger ”> 50 MW”. Vilken gräns gäller, mäts den per uttagspunkt eller per anläggning, och ska flera abonnemang summeras (t.ex. 30 + 20 MW)?  
Svar: 

**F-058** (K-06) · Svenska kraftnät (Ediel)  
Rättelse: Excelfilen ”Uppgifter i PRODAT” (april 2026) har kvar noteringar om ”mikroproduktion” (Q19 och Q21 för Z09 fält 210/211, Q98 för fält 319), och TGT Bilaga 1 har samma notering (B32, B69), medan P 26.A r4 s. 8 säger att reglerna för Z04D och Z09D ”har ändrats till att omfatta all produktion”. Kan fältmatrisen och testdata rättas?  
Svar: 

**F-059** (K-08) · Svenska kraftnät (Ediel)  
Rättelse: i TGT-testfall 9.2.1 anger den svenska handledningen 6.0.6 ERC 42, medan den engelska anger ERC 41 för samma fall. Vilken är rätt, och kan den felaktiga versionen rättas?  
Svar: 

**F-060** (K-09) · Svenska kraftnät (Ediel)  
Rättelse: TGT-handledningen 6.0.6 s. 21 anger ”I meddelanden i tester på elmarknaden: 23-DDQ-PRODAT”, medan TGT PRODAT Bilaga 1 4-0-5 och P 26.A anger 23-DGI-PRODAT för energitjänsterollen. Kan handledningen rättas så att det framgår att DGI-fallen använder 23-DGI-PRODAT?  
Svar: 

**F-061** (K-10) · Svenska kraftnät (Ediel)  
Rättelse: TGT UTILTS Bilaga 1 3-1-0-v2026 säger emot sig själv (C189 ”Testdata - E66-T”, men C190 ”23-DDQ-E66-S” och D190 ”23-DGI-E66-S” för kvartsvärden). Enligt U 25-A-5 s. 53 betyder -T tim- och kvartsvärden. Kan bilagan rättas till -T?  
Svar: 

**F-062** (K-11) · Svenska kraftnät (Ediel)  
Rättelse: U 25-A-5 tabell 3.7.2 s. 59 ger fält 530a (DTM+597) status D i E30, E66 och S07 (”Anges om mätarställningar skickas”), men noten till SG11 s. 96 säger att segmentet ”endast är med i E66 när mätarställningar skickas”. Får 530a förekomma i E30 och S07, och vilken kvittens och kod gäller när fältet saknas eller är felaktigt?  
Svar: 

**F-063** (K-12) · Svenska kraftnät (Ediel)  
Rättelse: P 27.A r1 §2.3 s. 36 säger att ”Enbart tidslängd 15 minuter och mätmetod 15 minuter förekommer vid energidelning”, men Z13S-exemplet på s. 139 har CAV+Z03 (”nätägaren avgör”). Kan exemplet rättas, och vilket APERAK ska ett Z13S med Z03 få?  
Svar: 

**F-064** (K-13) · Svenska kraftnät (Ediel)  
Rättelse: Elmarknadshandboken 26B s. 96 förbjuder startdatum och slutdatum för avtal ”i samma meddelande”, medan P 26.A/27.A (s. 30 och Bilaga 4 s. 123) har villkoret per anläggning (LIN) och kod 109 i A903. Gäller förbudet per meddelande eller per anläggning?  
Svar: 

**F-065** (K-14) · Svenska kraftnät (Ediel)  
Rättelse: T 24.A r7 (A.3.2.1 s. 44 och A.4.5 s. 53) säger att närmast föregående spärrlista används och att larm ges när ny spärrlista inte kan hämtas, medan CP-SVK ver 5 §4.4.7 c s. 25 säger att certifikatet då inte ska godtas. T är också motsägelsefull om marginaltider (A.3.5 s. 49 mot A.4.8 s. 54). Vilken regel har företräde, och vilka marginaltider gäller?  
Svar: 

**F-066** (K-15) · Svenska kraftnät (Ediel)  
Rättelse: kodlistan för fält 324 (P 26.A/27.A s. 77 och Bilaga 4 s. 125) tillåter E37 utan begränsning, medan modellen för Z18 (s. 36) bara har B77–B80 och Handboken s. 203 knyter E37 till Z15. Får E37 användas i Z18?  
Svar: 

**F-067** (K-16) · Svenska kraftnät (Ediel)  
Rättelse: Elmarknadshandboken 26B s. 113–114 kräver kundstatus i Z09E, Z06E och Z05LK även vid konkurs, men P 26.A/27.A (s. 21, s. 73 och Bilaga 4 s. 124) begränsar fält 310 till dödsfall med koden Z41. Ska fält 310 utelämnas vid konkurs, eller finns en kod för konkurs?  
Svar: 

**F-068** (K-17) · Svenska kraftnät (Ediel)  
Rättelse: Tidsserieprodukter 2026-09-28 anger fält 262 för E66-produkterna U108Q, UT304Q och UT305Q och fält 510 för UT304Q och UT305Q, medan U 25-A-5 s. 51 trycker ”-” för 262 i E66. Vilken gäller? Är bytet från S01 till E66 för U108Q avsiktligt, och kan ett korrigerat exempel publiceras?  
Svar: 

**F-069** (K-18) · Svenska kraftnät (Ediel)  
Rättelse: Elmarknadshandboken 26B s. 152 säger att den summerade kvartsmätta månadsvolymen rapporteras separat (”mer om det i avsnitt 7.2”), men hanteringen togs bort (versionshistorik 23B s. 224) och produkterna utgick 2020 (Tidsserieprodukter, Borttagna A434–A444). Kan meningen tas bort?  
Svar: 
