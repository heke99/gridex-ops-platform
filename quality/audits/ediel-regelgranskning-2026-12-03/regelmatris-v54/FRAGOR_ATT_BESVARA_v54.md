> **ERSATT 2026-12-06 (omgång 14).** Den här filen gäller inte längre. Frågor som behövs nu: `FRAGOR_NU_v54.md` och `fragor_nu_v54.csv` (N-01–N-26). Parkerat till 2027: `PARKERAT_2027_v54.md` (P-01–P-15). Rättelser: `RATTELSER_TILL_EDIEL_v54.md` (R-01–R-15). Klassningen av alla frågor: `kontroll/KLASSNING_FRAGOR_omg14.tsv`.

# Frågor att besvara – byggmatris v54

Frågor som återstår efter omgång 13 (2026-12-06). Skriv svaret på raden **Svar:**. Samma frågor finns i `fragor_att_besvara_v54.csv` för Excel.

Omgång 13: F-027 i omgång 12 är sammanslagen med F-006 (blandade mätmetoder i E66) och F-037 med F-055 (30 + 20 MW och gränsen 50 MW för L654Q). F-024 och F-025 i omgång 12 är delade i en fråga per ämne, och F-047 är omskriven så att den står på egen hand. Numren är därför omräknade; kolumnen "Tidigare nummer" anger numret i omgång 12 först. Närliggande frågor hänvisar till varandra under "Se också".

Filen innehåller bara de frågor som omläsningen behåller: 50 frågor som genomgången av den förra frågefilen (omg12_F) beslutade att behålla, med ny formulering, och 19 frågor från genomgången av alla LUCKA-rader (omg12_L) som inte redan täcks av en behållen fråga. Dubbletter är sammanslagna. Frågor som var Gridex egna val (GRIDEX), redan besvarade eller utanför avgränsningen är borttagna. Tre behållna frågor (tidigare F-319, F-354 och F-470) besvarades av källor i luckgenomgången och är också borttagna.

Frågorna är numrerade om från F-001. Kolumnen "Tidigare nummer" visar numret i förra filen och sammanslagna frågor. Varje rad med säkerheten LUCKA i `regler_v54.jsonl.gz` pekar på exakt en fråga (fältet `sakerhet_grund` börjar med "Fråga i frågefilen: F-nnn" och raden står i kolumnen `rad_id`).

| Grupp | Frågor |
|---|---|
| 1. Frågor till Svenska kraftnät (Ediel) | 42 |
| 2. Frågor till Energimarknadsinspektionen (Ei) | 6 |
| 3. Beslut för ägaren | 0 |
| 4. Saknad källa (dokument som behövs) | 6 |
| 5. Rättelser att be Ediel om | 15 |
| Summa | 69 |

## 1. Frågor till Svenska kraftnät (Ediel)

### F-001 (L-Svk1)
- **Fråga:** Ett mottaget PRODAT eller UTILTS har i NAD+MR ett korrekt formaterat Ediel-id som tillhör en annan aktör än mottagaren. Negativt APERAK ska sändas. Vilken ERC och vilken A903-kod (PRODAT) respektive vilken ERC och A904 (UTILTS) ska det negativa APERAK innehålla? A903-listan 100–110 har ingen kod för fel mottagare.
  - Delfråga från en LUCKA-rad: Vilken ERC och vilken A903-kod ska ett negativt APERAK ha när NAD+MR är korrekt formaterad men anger en annan aktör än mottagaren? A903-listan 100–110 har ingen kod för fel mottagare.
- **Mottagare:** Svenska kraftnät (Ediel)
- **Det som källan redan säger:** Delsvar: APERAK 05.B.5 s. 9 §3.2: ”Om meddelandet skickades till fel mottagare sänds negativt APERAK.” P 26.A s. 90: ”Om PRODAT-meddelandet skickas till fel mottagare ska ett negativt APERAK sändas (applikationsfel).”
- **Post i lucklistan:** L-Svk1 – Fel mottagare
- **LUCKA-rader (4):** P-35, TK-05-LUCKA, WD-17, RW-08-LUCKA
- **Berörda meddelanden och fält:** APERAK, PRODAT
- **Tidigare nummer:** F-001, F-027, F-028, F-383, F-411
- **Svar:** 

### F-002 (L-Svk14)
- **Fråga:** Ett mottaget meddelande har avsändarens och mottagarens Ediel-id ombytta i UNB (0004 och 0010), men NAD+MS och NAD+MR är korrekta. Räknas det som fel mottagare? Ska negativt CONTRL, negativt APERAK eller inget negativt svar sändas, och med vilken kod?
- **Mottagare:** Svenska kraftnät (Ediel)
- **Post i lucklistan:** L-Svk14 – Ombytta Ediel-id
- **Rader som svaret påverkar (22, kopplade till L-Svk14):** FK-ENV-UNB-S002-0004, FK-ENV-UNB-S003-0010, Svk14, UTILTS-K-DIRECTION, V28-Z01L-083, V28-Z01LK-083, V28-Z02L-083, V28-Z02LK-083, V29-Z13S-084, V29-Z14S-084, V29-Z15S-084, V29-Z18S-084, V30-Z13V-007, V30-Z13V-008, V30-Z13VH-007, V30-Z13VH-008, V30-Z14N-007, V30-Z14N-008, V30-Z14V-007, V30-Z14V-008, V30-Z14VH-007, V30-Z14VH-008
- **Berörda meddelanden och fält:** CONTRL 207, Kuvert (UNA, UNB, UNH, UNT, UNZ) UNB/S002/0004, Kuvert (UNA, UNB, UNH, UNT, UNZ) UNB/S003/0010, UTILTS 513, Z01, Z13, Z13 207, Z13S, Z14S, Z15S, Z18S
- **Tidigare nummer:** F-002
- **Svar:** 

### F-003 (L-Svk21)
- **Fråga:** Ett företag som en elproducent har utsett enligt EIFS 2025:1 7 kap. 12 § (roll DGI) ska anmäla start och avslut av mätvärdesrapportering till nätföretaget via Ediel. Vilket PRODAT-meddelande, vilken undertyp och vilken transaktionstyp ska användas (t.ex. Z13 och Z18 med S17)? Krävs elanvändarens godkännande på Mina sidor, och gäller 21-dagarsfristen (Z14N med A76) även i detta fall?
- **Mottagare:** Svenska kraftnät (Ediel)
- **Det som källan redan säger:** Delsvar: EIFS 2025:1 7 kap. 12 §: ”Nätföretaget ska ta emot anmälningar via Ediel-meddelanden från företag som elproducenten utsett för att starta och avsluta rapportering”.
- **Post i lucklistan:** L-Svk21 – Elproducentens utsedda företag
- **Rader som svaret påverkar (5, kopplade till L-Svk21):** EIFS-D-07-03-003, EIFS-D-07-12-003, EIFS-D-07-12-004, Q20, Svk21
- **Berörda meddelanden och fält:** ALLM, PRODAT, Z13
- **Tidigare nummer:** F-003
- **Svar:** 

### F-004 (L-Svk22)
- **Fråga:** Vilken kvittens ska mottagaren sända när en överföring bryter mot paketeringsreglerna: (a) UTILTS med flera UNH eller flera olika NAD+MR i samma överföring (U 25-A-5 s. 48), (b) PRODAT med olika PRODAT-funktioner inom samma UNB–UNZ (P 27.A s. 15)? Ange kvittenstyp, om svaret ges per UNH eller per överföring, samt ERC och A903/A904.
  - Delfråga från en LUCKA-rad: Vilken ERC och A903-kod ska negativt APERAK ha när en EDIFACT-överföring blandar PRODAT-meddelanden med olika BGM-funktion (P s. 15)?
- **Mottagare:** Svenska kraftnät (Ediel)
- **Post i lucklistan:** L-Svk22 – Flera UNH eller olika NAD+MR i UTILTS
- **LUCKA-rader (1):** FP-07-LUCKA
- **Berörda meddelanden och fält:** PRODAT
- **Tidigare nummer:** F-004, F-464
- **Svar:** 

### F-005 (L-Svk24)
- **Fråga:** En mottagen UTILTS har giltiga koder i både fält 311 (BPI) och fält 509 (underordnad roll), men kombinationen är oförenlig. Ska negativt APERAK ange A904 = 311 eller 509, och med vilken ERC? (En mottagen UTILTS-ERR utan fält 509 ger ERC 41 med A904 509, se FK-U-F-066-1-16/ERR-LUCKA.)
  - Delfråga från en LUCKA-rad: När fält 311 (BPI) och fält 509 (underordnad roll) var för sig är giltiga men inte passar ihop, ska negativt APERAK ange A904 311 eller A904 509, och med vilken ERC?
- **Mottagare:** Svenska kraftnät (Ediel)
- **Post i lucklistan:** L-Svk24 – Oförenliga 311 och 509
- **LUCKA-rader (2):** U-06-S2-LUCKA, RU-02-LUCKA
- **Berörda meddelanden och fält:** UTILTS, UTILTS 509
- **Tidigare nummer:** F-005, F-507, F-522
- **Svar:** 

### F-006 (L-Svk30)
- **Fråga:** Vilken kvittensnivå (APERAK eller UTILTS-ERR) och vilken kod (ERC och A904, respektive orsak i STS+E01) gäller för en mottagen UTILTS där (a) BPI-suffixet -T eller -S inte stämmer med upplösningen, (b) kvarts- och månadsvärden eller olika mätmetoder blandas i samma meddelande, (c) flera olika anledningar till transaktionen förekommer i samma meddelande?
  - Delfråga från en LUCKA-rad: Vilken kvittensnivå (APERAK eller UTILTS ERR), vilken kod och vilket A904 gäller i UTILTS vid fel BPI-suffix, blandad upplösning eller flera anledningskoder i samma meddelande?
  - Delfråga från en LUCKA-rad: Vilken kvittensnivå och kod gäller när ett mottaget E66 blandar mätmetoderna E66-T och E66-S i samma meddelande (U s. 42 kräver två meddelanden), och vilket utfall gäller när ett kuvert innehåller flera UNH (se också F-004 a)?
- **Mottagare:** Svenska kraftnät (Ediel)
- **Det som källan redan säger:** Närmast: TGT 6.0.6 s. 83: ”ERC/C901/9321 = 42 FTX+AAO/C107/4441 = 508” (upplösning som inte passar periodtypen).
- **Post i lucklistan:** L-Svk30 – Tre paketeringsfel i UTILTS
- **LUCKA-rader (4):** V15-U-E66-SUFFIX, V15-U-E66-PAKETERINGSORSAK-LUCKA, Svk30-LUCKA, V15-U-E66-MÄTMETODSSKIFTE
- **Berörda meddelanden och fält:** E66, S02 311
- **Tidigare nummer:** F-027 i omgång 12 (sammanslagen hit), F-007, F-030, F-508, F-520, F-004
- **Svar:** 

### F-007 (L-Svk31)
- **Fråga:** Vilken kvittens och kod ska elleverantören sända när ett mottaget UTILTS S02 har negativt värde i fält 515, när E98 enligt U 25-A-5 s. 132 bara gäller E30 och aggregerade värden? Ska S02 för en dygnsavräknad anläggning utan bilateral överenskommelse avvisas, och i så fall med vilken kod?
  - Delfråga från en LUCKA-rad: Vilken kvittensnivå och kod gäller när S02 har negativt värde i fält 515, när U Bilaga 2 s. 132 begränsar teckenkontrollen (E98) till E30 och aggregat?
- **Mottagare:** Svenska kraftnät (Ediel)
- **Det som källan redan säger:** Delsvar: H 26B s. 140: ”Detta innebär att negativa värden inte ska förekomma.” H s. 141: meddelandet kommer ”troligen avvisas med negativt APERAK”.
- **Post i lucklistan:** L-Svk31 – S02: negativ prognos, överenskommelse och kvart
- **LUCKA-rader (1):** OBJ-C-SIGN-ERC
- **Berörda meddelanden och fält:** S02 515
- **Tidigare nummer:** F-008, F-020
- **Svar:** 

### F-008 (L-Svk33)
- **Fråga:** Hur ska mottagaren kvittera ett utbyte där UNA anger andra avgränsare än Ediels fasta tecken: negativt CONTRL, positivt CONTRL och negativt APERAK, eller godtas det? (Utbyte med UNOC:3 utan UNA ger negativt CONTRL enligt T 24.A §4.1.1, se Svk33-SVAR.)
- **Mottagare:** Svenska kraftnät (Ediel)
- **Det som källan redan säger:** Delsvar: T 24.A r7 s. 23 §4.1.1: ”UNA segmentet ska alltid skickas och har följande syntax och innehåll.” Utfallet vid brott anges inte.
- **Post i lucklistan:** L-Svk33 – UNA saknas eller avviker
- **LUCKA-rader (1):** Svk33-LUCKA
- **Berörda meddelanden och fält:** CONTRL
- **Tidigare nummer:** F-009, F-339
- **Svar:** 

### F-009 (L-Svk36)
- **Fråga:** Vilken kvittens och kod gäller när Å, Ä eller Ö förekommer i ett identifierande fält (anläggnings-id, serie-id, mätarnummer, dokument-id) eller i en subadress i UNB? Felet hör till APERAK, men ERC och A903/A904 anges inte.
  - Delfråga från en LUCKA-rad: Vilken kvittens (CONTRL eller APERAK), ERC och A903/A904 gäller när Å, Ä eller Ö förekommer i en identifierare (UNB 0004/0010, subadress eller NAD)?
- **Mottagare:** Svenska kraftnät (Ediel)
- **Det som källan redan säger:** Delsvar: T 24.A kap. 6 s. 34: ”inte tillåtet att använda å, ä, ö, Å, Ä, Ö i fält som används för identifiering”; T s. 12: i CONTRL görs inga kontroller av anvisningen.
- **Post i lucklistan:** L-Svk36 – Å, Ä, Ö i identifierare
- **LUCKA-rader (1):** FW-08-LUCKA
- **Berörda meddelanden och fält:** ALLM
- **Tidigare nummer:** F-011, F-331
- **Svar:** 

### F-010 (L-Svk9)
- **Fråga:** Ett mottaget PRODAT har samma uppgift upprepad i en och samma anläggning (LIN), t.ex. två CCI++Z13 (fält 223), två RFF+LI (fält 226) eller två DTM+92 utan DTM+93 i Z09D. Vilken ERC och A903/A904 ska ges, och avvisas anläggningen eller hela meddelandet? Gör det skillnad om värdena är lika eller olika?
  - Delfråga från en LUCKA-rad: Vilken ERC, A903/A904 och omfattning gäller när ett eget fält, t.ex. CCI++Z13 (223) eller RFF+LI (226), förekommer två gånger i samma objekt, med identiska respektive olika värden?
  - Delfråga från en LUCKA-rad: Vilken ERC och A904 gäller när samma LI (fält 226) förekommer två gånger i ett Z05LK, eller när LI till frånträdande är lika med LI i inflyttningens Z03LK/Z04LK?
  - Delfråga från en LUCKA-rad: Vilken ERC och A904 gäller när ett Z09D innehåller två DTM+92 (fält 210) och ingen DTM+93 (fält 211)?
  - Delfråga från en LUCKA-rad: Vilken ERC, A903/A904 och omfattning (anläggning eller hela meddelandet) gäller när CCI++Z13 (fält 223) eller RFF+LI (fält 226) upprepas i samma objekt, med identiska respektive olika värden?
- **Mottagare:** Svenska kraftnät (Ediel)
- **Det som källan redan säger:** Delsvar: T 24.A r7 s. 12 §2.1.2: upprepning som UNSM tillåter prövas inte i CONTRL utan i APERAK.
- **Post i lucklistan:** L-Svk9 – Dubblerad CCI++Z13 eller RFF+LI
- **LUCKA-rader (4):** V18-Z04L-K02-LUCKA, Z05-K-LK-SAME-LI-LUCKA, Z09D-K-DUP-92, Svk9
- **Berörda meddelanden och fält:** CONTRL, Z04L, Z05L 226, Z09D 210
- **Tidigare nummer:** F-012, F-038, F-294
- **Svar:** 

### F-011
- **Fråga:** Ett mottaget Z04A (Z26, sistahandsleverantör) uppfyller inte förutsättningarna, t.ex. fält 260 är ett område där mottagaren inte är anvisad leverantör eller sistahandsleverantör, eller Z04A kommer före 2027-07-01. Ska mottagaren svara ERC 42 med A904 260 eller ERC 40 med A903 107, och inom vilken tid ska avvisningen ske?
  - Delfråga från en LUCKA-rad: Vilken ERC och A903/A904 ska negativt APERAK på Z04A ha när mottagaren inte har rollen anvisad leverantör eller sistahandsleverantör i nätområdet i fält 260: 42 med A904 260 eller 40 med A903 107?
  - Delfråga från en LUCKA-rad: Vilken ERC och A903/A904 gäller för negativt APERAK på Z04A vid fel marknadshändelse, för tidig anvisning respektive fel aktör?
- **Mottagare:** Svenska kraftnät (Ediel)
- **Det som källan redan säger:** Delsvar: P 27.A s. 15: ”Ett PRODAT Z04A gällande sistahandsleverantör bör avvisas om inte förutsättningarna att ta emot PRODAT Z04A är uppfyllda.”
- **LUCKA-rader (4):** P27-PF-Z04A-260-LUCKA, PRODAT-F7C4506, Z04A-P27-ACK, V32-S-01-LUCKA
- **Berörda meddelanden och fält:** PRODAT 260, Z04A, Z04A 260
- **Tidigare nummer:** F-015, F-018, F-406, F-473
- **Svar:** 

### F-012
- **Fråga:** Hur hanteras tillstånd för energidelning som har startats med S17 och är aktiva 2027-04-01, när P 27.A börjar gälla (S19, ”S17 och S18 används ej”)? Ska avslut (Z18 och Z15) ske med S17 eller S19, behålls tillstånds-id (fält 325) och ärendereferens (226), och hur hanteras ett Z15 som kommer efter bytet när Z18 sändes före bytet?
  - Delfråga från en LUCKA-rad: Ska ett energidelningstillstånd som etablerats med S17 (E2SE6A) januari–mars 2027 avslutas med Z18S/Z15S och S19 i E2SE7A från 2027-04-01, och hur hanteras en Z15 som kommer efter skiftet när Z18V sändes före?
- **Mottagare:** Svenska kraftnät (Ediel)
- **Det som källan redan säger:** Delsvar: P 27.A s. 36; T 24.A §1.4 s. 4 (föregående anvisning tas emot i två veckor). Ingen särskild övergångsregel för energidelning.
- **LUCKA-rader (5):** ES-24-LUCKA, KRAV-09923FF, FT-08-LUCKA, SENERGI-R-VERSION-OPEN, V48-U03
- **Berörda meddelanden och fält:** ALLM, Z13 217, Z13V 203, Z14, Z18S
- **Se också:** F-034
- **Tidigare nummer:** F-017, F-025, F-036, F-043, F-397, F-458, F-461
- **Svar:** 

### F-013
- **Fråga:** Vilken kvalitetskod (STS+8) ska nätföretaget använda i E66 för ett preliminärt kvartsvärde i en månadsavräknad anläggning, när EIFS 2025:1 kräver att preliminära värden märks? Kod 21 gäller bara dygnsavräkning och 56 får inte användas för preliminära högupplösta värden. Ska serien alls skickas före ordinarie månadsrapport?
  - Delfråga från en LUCKA-rad: Vilken kvalitetskod ska användas i E66 för ett preliminärt kvartsvärde i en månadsavräknad mätpunkt?
  - Delfråga från en LUCKA-rad: Vilken kod och vilket fält ska användas i E66 för ett preliminärt kvartsvärde i en månadsavräknad mätpunkt, och hur ersätts det senare av det slutliga värdet?
- **Mottagare:** Svenska kraftnät (Ediel)
- **Det som källan redan säger:** Delsvar: U 25-A-5 s. 38–39: kod 21 ”Används enbart för mätvärden i dygnsavräkningen”; ”Beräknat” ska aldrig användas för högupplösta preliminära värden.
- **LUCKA-rader (4):** RT-01, V45-VD08-R06, V45-VD08-R07, V44-I03
- **Berörda meddelanden och fält:** ALLM, E66, UTILTS
- **Tidigare nummer:** F-019, F-073, F-560
- **Svar:** 

### F-014
- **Fråga:** Vad ska ett mottaget Z15C innehålla: (a) får status i fält 322 vara A75 när kancelleringen gäller ett ogiltigt tillstånd, eller ska det alltid vara A74; (b) ska transaktionstyp S19 upprepas i Z15C vid energidelning enligt 27.A; (c) ska Z15C bära originalets DTM+693 oförändrat; (d) sänds Z15C också när den berättigade parten återtar ett eget Z18?
  - Delfråga från en LUCKA-rad: Används Z15C när DGI har återtagit en tidigare sänd Z18 (rapportavslut), och återupptas nätets mätvärdesrapportering då utan ny Z13?
  - Delfråga från en LUCKA-rad: Ska ett Z15C återge den ursprungliga Z15:ans DTM+693 (fält 326) oförändrad?
  - Delfråga från en LUCKA-rad: Vilken status (fält 322) ska Z15C bära, och får A75 (även tillsammans med B79, B80 eller E37 i fält 324) förekomma i Z15C?
  - Delfråga från en LUCKA-rad: Ska S19 upprepas i Z15C, och vilken status och orsak ska ett S19-avslut (Z15S) ha?
- **Mottagare:** Svenska kraftnät (Ediel)
- **Det som källan redan säger:** Delsvar: P 27.A s. 75: statuskoderna ”kan förekomma i PRODAT Z15”; exemplet s. 143 har A74.
- **LUCKA-rader (7):** TF-24-LUCKA, FT-17-LUCKA, V31-KOM-074, V31-KOM-076, V31-KOM-077, V31-KOM-078-LUCKA, V48-U11
- **Berörda meddelanden och fält:** Z15C, Z15S 324
- **Tidigare nummer:** F-021, F-024, F-037, F-443, F-457, F-475
- **Svar:** 

### F-015
- **Fråga:** Vilken ERC och A903/A904 ska energitjänsteföretaget (DGI) ge när ett mottaget Z15C har en ärendereferens (fält 226) som inte motsvarar något mottaget Z15?
  - Delfråga från en LUCKA-rad: Vilken ERC och A903/A904 ska negativt APERAK ha när ett Z15C refererar till ett LI som mottagaren inte känner till?
- **Mottagare:** Svenska kraftnät (Ediel)
- **Det som källan redan säger:** Närmast: P Bilaga 4 s. 125: ”Z0xC, Z1xC – samma som i motsvarande Z0x, Z1x-meddelande”; TGT 6.0.6 s. 78: okänd ärendereferens i Z14V ger ERC 40 eller 42.
- **LUCKA-rader (1):** Z1518-K-F226-ORIGINAL-NOTFOUND
- **Berörda meddelanden och fält:** Z15 203
- **Tidigare nummer:** F-022
- **Svar:** 

### F-016
- **Fråga:** Hur tillämpas 24-timmarskravet i EU 2026/855 (steg 1.13–1.19) på Ediel-flödet vid leverantörsbyte: vilket meddelande startar fristen (Z03L när det sänds eller när nätet tar emot det), vilka meddelanden ska vara sända inom 24 timmar (Z04L, Z05L, Z04A), och räknas fristen i löpande timmar eller per arbetsdag över helg, helgdag och nyårsafton? Finns branschbeskedet (ETG 2026-04-28, ”oavsett dag i veckan”) publicerat?
  - Delfråga från en LUCKA-rad: Från 2027-01-01 ska Z04L skickas inom 24 timmar från mottagen Z03L (Elmarknadsutvecklings nyhet 2026-09-04). Räknas fristen löpande även över helg och helgdag, och vilken frist gäller för en Z03L som nätet tar emot 2026-12-31 (EU 2026/855 art. 3 gäller från den dagen)?
  - Delfråga från en LUCKA-rad: Vilka svenska PRODAT-meddelanden (t.ex. Z03L, Z04L, Z05L) motsvarar stegen 1.13–1.19 i bilagan till EU 2026/855?
  - Delfråga från en LUCKA-rad: Från 2027-01-01 räknas 24-timmarsfristen för Z04L från mottagen Z03L. Räknas den löpande även över helg och nyårsafton, och i svensk lokal tid?
- **Mottagare:** Svenska kraftnät (Ediel)
- **Det som källan redan säger:** Delsvar: EU 2026/855 art. 1.1: ”inte får ta mer än 24 timmar och ska kunna utföras vilken arbetsdag som helst”; bilagan: ”förfarandestegen 1.13–1.19”.
- **LUCKA-rader (10):** VD01-CAL, P-05-LUCKA, TF-08-LUCKA, GT7-02, Z04L-Z04LK-CONFIRM-3D-LUCKA, Z04L-SWEDISH-24H-2027-01-01-LUCKA, V46-B03-LUCKA, V46-I02, Z05-2027-EU-24H-LUCKA, V46-I03
- **Berörda meddelanden och fält:** ALLM, PRODAT 223, Z03L 118, Z04L, Z05L
- **Se också:** F-018
- **Tidigare nummer:** F-026, F-029, F-043, F-058, F-208, F-232, F-233, F-265, F-269, F-272
- **Svar:** 

### F-017 (L-Ei1)
- **Fråga:** Hur ska syftet ”Giltigt tillstånd saknas” (EIFS 2025:1 12 kap.) kodas i PRODAT, när fält 323 bara tillåter B71–B76? Ska en ny kod införas eller A75 i fält 322 användas, och i vilka situationer ska syftet anges?
  - Delfråga från en LUCKA-rad: Ska syftet 'Giltigt tillstånd saknas' (EIFS 2025:1) kodas i PRODAT fält 323 i Z13/Z14, och i så fall med vilket kodvärde, när kodlistan bara har B71–B76?
- **Mottagare:** Svenska kraftnät (Ediel) och Energimarknadsinspektionen
- **Det som källan redan säger:** Delsvar: P 26.A/27.A s. 76: ”Giltiga koder: B71, B72, B73, B74, B75, B76”; s. 75: ”A75 Invalid (tillstånd ogiltigt eller saknas)”.
- **Post i lucklistan:** L-Ei1 – Sjunde syftet: Giltigt tillstånd saknas
- **LUCKA-rader (2):** GP7-06-LUCKA, ES-27-LUCKA
- **Berörda meddelanden och fält:** PRODAT 323, Z13 323
- **Tidigare nummer:** F-040, F-367, F-368
- **Svar:** 

### F-018
- **Fråga:** Från vilken tidpunkt (datum och klockslag) ersätter 24-timmarskravet tredagarsfristen i EIFS 2025:1 11 kap. 6 § och Elmarknadshandboken s. 88 för Z04L/LK och Z05L? Vilken frist gäller för ett Z03L som nätet tar emot 2026-12-30 eller 2026-12-31, och när ändras EIFS och Elmarknadshandboken?
- **Mottagare:** Svenska kraftnät (Ediel) och Energimarknadsinspektionen
- **Det som källan redan säger:** Delsvar: EU 2026/855 art. 12: ”Artikel 3 ska tillämpas från och med den 31 december 2026.”
- **Rader som svaret påverkar (49, kopplade till K-19):** BD-03, BD-03-LUCKA, BD-03-SVAR, E-11-09, E23, EIFS-D-11-06-001, EIFS-D-11-09-001, FT-01, GT7-01, GT7-02-SVAR, KRAV-9BDF039, KRAV-BA0C01F, P-05, P-05-SVAR, Svk38, TF-08, TF-08-SVAR, TF-10, V19-Z05L-K08, V46-B01, V46-B03-SVAR, V46-EU-R02, V46-EU-R19, V46-I02-SVAR, V46-I03-SVAR, V46-JWG-R01, V46-JWG-R02, V46-SE-R-24-SCOPE, V46-SE-R-24-SCOPE-SVAR, V46-SE-R-EIFS-CLOCK …
- **Berörda meddelanden och fält:** ALLM, APERAK, PRODAT, PRODAT 223, Z03, Z03L, Z03L 205, Z03L 209, Z03L 210, Z04D, Z04L, Z04L 118, Z05L, Z05L 209, Z05L 210, Z08H 210
- **Se också:** F-016
- **Tidigare nummer:** F-045, F-043, F-234, F-268, F-577
- **Svar:** 

### F-019
- **Fråga:** Skickar nätföretaget något PRODAT den 2027-07-01 för en kund som har anvisat avtal och som enligt lag (2026:1282) 25 § stannar hos samma elleverantör? Vilket PRODAT-meddelande och vilken transaktionstyp (t.ex. Z04A med Z26) används när en sistahandsleverantör tar över en uttagspunkt enligt elmarknadslagen 11 kap. 26–27 §§, och när en leveransskyldig leverantör tar över inmatning enligt 11 kap. 28 §?
  - Delfråga från en LUCKA-rad: Hur ska övergångsfallen i 21–26 §§ lagen (2026:1282) kommuniceras i PRODAT (Z04A eller Z26), och skickas något PRODAT 2027-07-01 för kunder med anvisat avtal?
  - Delfråga från en LUCKA-rad: Vilket PRODAT-meddelande och vilken undertyp ska användas när en leverantör enligt lag tar över inmatningen i en anläggning (11 kap. 28 § elmarknadslagen)?
- **Mottagare:** Svenska kraftnät (Ediel)
- **Det som källan redan säger:** Delsvar: P 27.A s. 66: ”Z26 Change to default supplier or to supplier of last resort (Z04A)”.
- **LUCKA-rader (2):** Ö-03, Z04A-P27-INJECTION
- **Berörda meddelanden och fält:** PRODAT, Z04A
- **Tidigare nummer:** F-047, F-043
- **Svar:** 

### F-020
- **Fråga:** Vilken teckenkodning (t.ex. ISO 8859-1 eller UTF-8) och vilket radslut (CRLF eller LF) ska AI- och BI-listor ha? AI-listan 14.A.3 kap. 3 anger bara semikolon som avskiljare och filtypen .csv.
  - Delfråga från en LUCKA-rad: Hur rättas ett Z09F vars giltighetsdatum redan har passerat, och vilken teckenkodning och vilket radslut gäller för AI- och BI-filer?
- **Mottagare:** Svenska kraftnät (Ediel)
- **Det som källan redan säger:** AI-listan 14.A.3 s. 8: ”Avslutande semikolon på detaljnivån ska alltid skickas för att tydligt markera varje enskilt fält oberoende av radslut.”
- **LUCKA-rader (1):** R-Z09F-X-001-LUCKA
- **Berörda meddelanden och fält:** Z09F
- **Tidigare nummer:** F-293
- **Svar:** 

### F-021
- **Fråga:** Vid energidelning begär energitjänsteföretaget (DGI) tillgång till mätvärden med Z13S även för överlåtarens produktionsanläggning. Ska överlåtaren godkänna begäran på nätföretagets Mina sidor inom 21 dagar på samma sätt som en elanvändare, och sänds Z14N med A76 om godkännandet uteblir?
  - Delfråga från en LUCKA-rad: Hur ska överlåtaren godkänna datatillgången till produktionsmätvärden, och hur tolkar vägledningen Z09D för produktionsavtal vid energidelning (vägledningen s. 4)?
  - Delfråga från en LUCKA-rad: Ska överlåtaren i en energidelning själv godkänna energitjänsteföretagets åtkomst till produktionsmätvärden på nätföretagets Mina sidor?
- **Mottagare:** Svenska kraftnät (Ediel) och Energimarknadsinspektionen
- **Det som källan redan säger:** Delsvar: H 26B s. 201–202 beskriver bara elanvändarens godkännande; P 27.A s. 36 §2.3: aktörer som behöver mätvärden vid energidelning ”ska ha rollen energitjänsteföretag”.
- **LUCKA-rader (2):** V48-PRO-DATA-START-LUCKA, V48-B06-LUCKA
- **Berörda meddelanden och fält:** Z09D, Z13
- **Tidigare nummer:** F-439, F-441
- **Svar:** 

### F-022
- **Fråga:** Vilken ERC och A903 ska ges när ett mottaget Z09E eller Z06E (E34) avser annat än dödsfall eller konkurs och det saknas bilateral överenskommelse mellan parterna?
  - Delfråga från en LUCKA-rad: Vilken ERC och A903 ska negativt APERAK ha när en Z06E skickas med stöd av en bilateral överenskommelse som inte finns med mottagaren?
- **Mottagare:** Svenska kraftnät (Ediel)
- **Det som källan redan säger:** H 26B s. 113: ”Gentemot de aktörer man inte har någon överenskommelse med ska meddelandet fortfarande avvisas.”
- **LUCKA-rader (1):** E34-K-BILAT-OTHER-PARTY-LUCKA
- **Berörda meddelanden och fält:** Z06E 207
- **Tidigare nummer:** F-459
- **Svar:** 

### F-023
- **Fråga:** Hur ska nätföretaget svara på ett korrekt och behörigt UTILTS-Request (E73) när den begärda serien helt eller delvis saknas fast punkt och period är giltiga: tomt E66, UTILTS-ERR (vilken orsakskod och vilket fält 531) eller bara positivt APERAK? Får ett svar med glapp skickas som flera transaktioner per sammanhängande intervall? Hur kopplas svaren när två begäranden med olika 203/505 gäller samma serie och period, när svaret inte återger 203/505?
  - Delfråga från en LUCKA-rad: Hur ska nätföretaget svara på en E73-begäran från DDQ när den begärda serien saknas helt: tomt E66, UTILTS ERR (med vilken kod i F531) eller APERAK, och avslutar svaret begäran?
  - Delfråga från en LUCKA-rad: Hur ska nätföretaget svara på en behörig E73-begäran när hela den begärda serien saknas men punkt och period är giltiga: tomt E66, UTILTS ERR (med vilken kod) eller APERAK, och inom vilken frist?
- **Mottagare:** Svenska kraftnät (Ediel)
- **Det som källan redan säger:** Delsvar: TGT 6.0.6 s. 20: UTILTS-ERR för process- och funktionsfel, bl.a. ”att det saknas mätvärden bland observationerna” (E87).
- **LUCKA-rader (3):** V43-REQ-R10-LUCKA, UTILTS-OPEN-NODATA, R-E73-X-001
- **Berörda meddelanden och fält:** E73, E73 531, UTILTS
- **Tidigare nummer:** F-529, F-043, F-554, F-560
- **Svar:** 

### F-024 (L-V54-21)
- **Fråga:** När ett energitjänsteföretags Ediel-avtal upphör och senare återupprättas, upphör då befintliga Z14V-tillstånd så att nytt Z13 och nytt godkännande från elanvändaren krävs, eller kan rapporteringen återupptas på samma tillstånds-id (fält 325)?
- **Mottagare:** Svenska kraftnät (Ediel)
- **Post i lucklistan:** L-V54-21 – Gridex interna process, kö, journal eller provtext
- **Tidigare nummer:** F-024 i omgång 12 (del a), F-557
- **Svar:** 

### F-025 (L-V54-21)
- **Fråga:** Hur rättas ett felaktigt Z09F vars giltighetsdatum redan har passerat, när Z09F och Z09G inte får ha retroaktiv tidpunkt? Får ett Z09G ha samma, nu passerade, datum, och ska nätet då svara positivt eller negativt (vilken ERC och A903)?
  - Delfråga från en LUCKA-rad: Får ett Z09G med samma, nu passerade, giltighetsdatum användas för att återta ett Z09F trots spärren mot retroaktiva datum, eller vilken rättelseväg gäller?
- **Mottagare:** Svenska kraftnät (Ediel)
- **Det som källan redan säger:** H 26B s. 104–105: ”Varken Z09F eller Z09G får innehålla retroaktiv tidpunkt”.
- **Post i lucklistan:** L-V54-21 – Gridex interna process, kö, journal eller provtext
- **LUCKA-rader (1):** Z09F-G-K-UNDO-F-PAST
- **Berörda meddelanden och fält:** Z09FG 216
- **Tidigare nummer:** F-024 i omgång 12 (del b), F-557
- **Svar:** 

### F-026 (L-V54-13)
- **Fråga:** Vilken ERC (och A903 eller A904) ska elhandelsföretaget ange i negativt APERAK på en mottagen Z04L eller Z04LK som nätet enligt anvisningen inte borde ha skickat, till exempel för en Z03 som redan avvisats med negativt APERAK?
- **Mottagare:** Svenska kraftnät (Ediel)
- **Post i lucklistan:** L-V54-13 – Utfall för fältkombinationer och produktval
- **LUCKA-rader (1):** Z04L-LK-PROV-ORIGINAL-REJECTED
- **Berörda meddelanden och fält:** Z04L 203
- **Tidigare nummer:** F-025 i omgång 12 (del a), F-559
- **Svar:** 

### F-027 (L-V54-13)
- **Fråga:** Fälten 214, 218 och 259 är obligatoriska i Z04 ”om mätarställningar skickas i MSCONS/UTILTS” (Uppgifter i PRODAT Q38, Q51 och Q62). Hur avgör mottagaren av Z04 om villkoret är uppfyllt, och vilket APERAK gäller om fälten då saknas?
- **Mottagare:** Svenska kraftnät (Ediel)
- **Post i lucklistan:** L-V54-13 – Utfall för fältkombinationer och produktval
- **Tidigare nummer:** F-025 i omgång 12 (del b), F-559
- **Svar:** 

### F-028 (L-V54-13)
- **Fråga:** Vilken ERC och A904 (223 eller 202) ska negativt APERAK ha när ett Z14 har S18 som svar på ett Z13 med S17, eller S17 som svar på ett Z13 med S18?
- **Mottagare:** Svenska kraftnät (Ediel)
- **Post i lucklistan:** L-V54-13 – Utfall för fältkombinationer och produktval
- **LUCKA-rader (1):** Z1314-K-TRANS-SWAPPED
- **Berörda meddelanden och fält:** Z13 202
- **Tidigare nummer:** F-025 i omgång 12 (del c), F-559
- **Svar:** 

### F-029 (L-V54-13)
- **Fråga:** Ett Z15 har ärendereferens (fält 226) från ett tillstånd och tillstånds-id (fält 325) från ett annat. Ska mottagaren svara ERC 42 med A904 226 eller 325, eller ERC 40 med A903 (vilken kod)?
- **Mottagare:** Svenska kraftnät (Ediel)
- **Post i lucklistan:** L-V54-13 – Utfall för fältkombinationer och produktval
- **LUCKA-rader (1):** Z1518-K-F226-A209
- **Berörda meddelanden och fält:** Z15 209
- **Tidigare nummer:** F-025 i omgång 12 (del d), F-559
- **Svar:** 

### F-030 (L-V54-15)
- **Fråga:** Får ett Z13S (S19, energidelning) enligt P 27.A ha retroaktivt startdatum i fält 302, hur långt bakåt, och vilket APERAK-utfall gäller om det inte är tillåtet? P 27.A Bilaga 4 s. 123 förbjuder bara framtida datum i Z13VH.
  - Delfråga från en LUCKA-rad: Får ett Z13S från 2027-04-01 ange ett retroaktivt startdatum, och hur ska nätet då svara?
- **Mottagare:** Svenska kraftnät (Ediel)
- **Post i lucklistan:** L-V54-15 – Processregel, frist eller flöde sammanfattat i egen ordalydelse
- **LUCKA-rader (1):** V48-U01
- **Berörda meddelanden och fält:** Z13S
- **Tidigare nummer:** F-026 i omgång 12, F-561
- **Svar:** 

### F-031
- **Fråga:** Hur ska mottagaren kvittera (CONTRL, APERAK eller UTILTS ERR, med vilken kod) ett UTILTS som helt saknar BPI i UNB 0026?
- **Mottagare:** Svenska kraftnät (Ediel)
- **LUCKA-rader (1):** RU-06-LUCKA
- **Berörda meddelanden och fält:** UTILTS
- **Tidigare nummer:** F-028 i omgång 12, F-007, F-491
- **Svar:** 

### F-032
- **Fråga:** Ska A509 i negativt UTILTS-APERAK återge en otillåten rollkod från originalets fält 509 (t.ex. BY), eller ska A509 utelämnas?
- **Mottagare:** Svenska kraftnät (Ediel)
- **LUCKA-rader (1):** AP-UTILTS-A509
- **Berörda meddelanden och fält:** APERAK
- **Tidigare nummer:** F-029 i omgång 12, F-033
- **Svar:** 

### F-033
- **Fråga:** Vilket värde i F520 (STS+8) förväntas i portalprovet för månadsfallet, när TGT Bilaga 1 bara anger tim och dygn?
- **Mottagare:** Svenska kraftnät (Ediel)
- **LUCKA-rader (1):** V45-PORTAL-R04
- **Berörda meddelanden och fält:** ALLM 520
- **Tidigare nummer:** F-030 i omgång 12, F-035
- **Svar:** 

### F-034
- **Fråga:** Ska motparten efter skiftet till E2SE7A 2027-04-01 känna igen LI och tillstånds-ID (fält 325) från ärenden som påbörjades i E2SE6A, och ska svaret återge det ursprungliga LI?
- **Mottagare:** Svenska kraftnät (Ediel)
- **LUCKA-rader (3):** BD-01-LUCKA, ES-33, MC-14-LUCKA
- **Berörda meddelanden och fält:** PRODAT, PRODAT 312, Z13 325
- **Se också:** F-012
- **Tidigare nummer:** F-031 i omgång 12, F-043, F-325, F-458, F-552
- **Svar:** 

### F-035
- **Fråga:** När ingår Z09B i TGT:s testsystem, och hur ska Z09B provas så länge det ligger utanför (TGT 6.0.6 §2.5)?
- **Mottagare:** Svenska kraftnät (Ediel)
- **LUCKA-rader (1):** Z09B-R-TGT
- **Berörda meddelanden och fält:** Z09B 202
- **Tidigare nummer:** F-032 i omgång 12, F-043
- **Svar:** 

### F-036
- **Fråga:** I vilket Ediel-meddelande och fält anges den andel av inmatningen som ska tillgodoräknas en mottagare i energidelning?
- **Mottagare:** Svenska kraftnät (Ediel) och Energimarknadsinspektionen
- **LUCKA-rader (1):** V48-SE-F-SHARE-LUCKA
- **Berörda meddelanden och fält:** ALLM
- **Tidigare nummer:** F-033 i omgång 12, F-318
- **Svar:** 

### F-037
- **Fråga:** Vilket värde ska CONTRL ange i UNB 0026 när originalets 0026 (Application Reference) är tomt?
- **Mottagare:** Svenska kraftnät (Ediel)
- **LUCKA-rader (1):** KRAV-7E88640-LUCKA
- **Berörda meddelanden och fält:** PRODAT
- **Tidigare nummer:** F-034 i omgång 12, F-324
- **Svar:** 

### F-038
- **Fråga:** Motsvarar avtalsnumren AVTAL 2015/1169 och AVTAL/5686 Ediel-avtalen (ombudsavtalen) från 2016 respektive 2026?
- **Mottagare:** Svenska kraftnät (Ediel)
- **LUCKA-rader (1):** OM-06-LUCKA
- **Berörda meddelanden och fält:** Z13
- **Tidigare nummer:** F-035 i omgång 12, F-336
- **Svar:** 

### F-039
- **Fråga:** Vad ska A255 innehålla i negativt PRODAT-APERAK när det mottagna meddelandet saknar BGM 1004 (fält 203), och vilken ERC/A903 gäller?
- **Mottagare:** Svenska kraftnät (Ediel)
- **Det som källan redan säger:** TGT 6.0.6 s. 47: i provet ”PRODAT Z04 innehåller följande syntax-fel: antal segment fel i UNT, BGM/1004 saknas”, och testaktören ska sända negativ CONTRL. Saknad BGM/1004 behandlas där som syntaxfel, men tillsammans med ett annat syntaxfel; utfallet när bara fält 203 saknas anges inte.
- **LUCKA-rader (1):** FP-04-LUCKA
- **Berörda meddelanden och fält:** PRODAT 203
- **Tidigare nummer:** F-036 i omgång 12, F-343
- **Svar:** 

### F-040
- **Fråga:** Finns ett TGT- eller AGT-provfall för E66 med månadsenergi per kvart utan ställningar (transformatorundantag), och vilket F311 ska det ha?
- **Mottagare:** Svenska kraftnät (Ediel)
- **LUCKA-rader (1):** V45-PORTAL-R03
- **Berörda meddelanden och fält:** APERAK 311
- **Tidigare nummer:** F-038 i omgång 12, F-560
- **Svar:** 

### F-041
- **Fråga:** Ska kravet i P 26.A s. 67 och P 27.A s. 66 att koden Z26 (Z04A) "i övrigt" bara får användas efter bilateral överenskommelse läsas så att det också gäller Z04A vid anvisning enligt lag (Handboken s. 75, EIFS 11 kap. 12 §) och för sistahandsleverantör (P 27.A s. 15), eller gäller kravet bara andra användningar av Z26?
- **Mottagare:** Svenska kraftnät (Ediel)
- **LUCKA-rader (1):** Z04A-BILAT-CLARIFICATION
- **Berörda meddelanden och fält:** Z04A
- **Tidigare nummer:** F-039 i omgång 12
- **Svar:** 

### F-042
- **Fråga:** Ska ett elhandelsföretag som tar emot en BI-lista vid en strukturförändring i ett nätavräkningsområde (Elmarknadshandboken 26B avsnitt 4.3.6, s. 107–109) kvittera listan eller på annat sätt bekräfta den till elnätsföretaget? Hur och inom vilken tid ska elhandelsföretaget meddela avvikelser som det hittar i listan? AI-listan 14.A.3 §1.1 säger bara att upptäckta avvikelser ska utredas innan något uppdateras.
- **Mottagare:** Svenska kraftnät (Ediel)
- **Det som källan redan säger:** Elmarknadshandboken 26B s. 104: vid ändrat anläggnings-id eller nätavräkningsområde ska elnätsföretaget ”istället sända en uppdaterad BI-lista till berörda aktörer … eftersom det inte finns PRODAT-meddelande för dessa typer av förändringar”.
- **LUCKA-rader (1):** VS-4306
- **Berörda meddelanden och fält:** PRODAT
- **Tidigare nummer:** F-047 i omgång 12, F-078
- **Svar:** 

## 2. Frågor till Energimarknadsinspektionen (Ei)

### F-043 (L-Ei3)
- **Fråga:** EIFS 2025:1 1 kap. 4 § kräver att mottagaren uppmärksammas på saknad kvittens inom tre vardagar. Från vilken tidpunkt räknas de tre vardagarna: avsändningen, ankomsten till mottagarens EDI-system eller när 30-minutersfristen för kvittens har löpt ut?
  - Delfråga från en LUCKA-rad: Från vilken tidpunkt räknas de tre vardagarna när kvittens saknas: från meddelandets ankomst, från att 30-minutersfristen för kvittens löpt ut, eller från en annan tidpunkt?
- **Mottagare:** Energimarknadsinspektionen
- **Det som källan redan säger:** EIFS 2025:1 1 kap. 4 §: ”Vid saknad kvittens ska mottagaren uppmärksammas på detta förhållande inom tre vardagar.”
- **Post i lucklistan:** L-Ei3 – Startpunkt för tre vardagar vid saknad kvittens
- **LUCKA-rader (3):** R-Z01-X-002-LUCKA, R-Z06F-X-012-LUCKA, R-UTILTS-X-014-LUCKA
- **Berörda meddelanden och fält:** UTILTS, Z01, Z06F
- **Tidigare nummer:** F-040 i omgång 12, F-041, F-210, F-213, F-225
- **Svar:** 

### F-044
- **Fråga:** Har Ei beslutat eller remitterat föreskrifter med stöd av elsystemförordningen (2026:1522) 13 kap. 4, 8 och 10 §§, alltså om hur elleverantören ska hantera anmälningar om energidelning (t.ex. bekräftelse och om den får lämnas till en utsedd organisatör), om anmälans innehåll (andel, flera andelar) och om registret? Ange EIFS-nummer och ikraftträdande.
  - Delfråga från en LUCKA-rad: Kommer Ei att föreskriva handläggningsfrist, kvittens- och avvisningskod, fält för andelen, urval vid flera konkurrerande andelar och rättelseförfarande för energidelning, och från när?
- **Mottagare:** Energimarknadsinspektionen
- **LUCKA-rader (1):** V48-SE-R-DELEGATION
- **Berörda meddelanden och fält:** ALLM
- **Tidigare nummer:** F-041 i omgång 12, F-042, F-059, F-318
- **Svar:** 

### F-045
- **Fråga:** Elsystemförordningen 13 kap. 11 § säger att andelen av inmatningen dras av från uttaget ”under samma kvart”, men inte vad som gäller när andelen är större än uppmätt uttag. Avser Ei att med stöd av 12 § föreskriva (a) att avdraget begränsas till uppmätt uttag och att överskottet inte förs till annan kvart, (b) ordning och avrundning vid flera inmatningspunkter, och (c) hur avdraget räknas om när mätvärden eller andel rättas efter att fakturan har ställts (kredit och omdebitering)?
  - Delfråga från en LUCKA-rad: Hur hanteras överskottet när en anläggnings andel av delad el ett kvartsintervall är större än uppmätt uttag (kapas, förs till annan kvart eller annan deltagare)?
  - Delfråga från en LUCKA-rad: Hur beräknas elhandelns avdrag när kundens uttag ett kvartsintervall är mindre än den tilldelade andelen delad el, och hur hanteras en rättad andel i efterhand?
  - Delfråga från en LUCKA-rad: Vilken prioritetsordning, avrundning och omfördelning gäller när delad el från flera inmatningspunkter fördelas på flera mottagare samma kvart?
  - Delfråga från en LUCKA-rad: Hur ska ett beslutat avdrag för delad el räknas om när mätdata rättas efter att fakturan skickats, och vilken ekonomisk rättelse gäller?
- **Mottagare:** Energimarknadsinspektionen
- **LUCKA-rader (6):** (historik, omgång 15; efter omgång 19 återstår 3 LUCKA-rader i P-12: FT-07-LUCKA, V48-U07-LUCKA och V48-U08) SF-24-LUCKA, V48-AV-F04-LUCKA, V48-AV-R02, FT-07-LUCKA, V48-U07-LUCKA, V48-U08
- **Berörda meddelanden och fält:** ALLM, Z05L
- **Tidigare nummer:** F-042 i omgång 12, F-046, F-050, F-300, F-315, F-316, F-317
- **Svar:** 

### F-046
- **Fråga:** När och i vilken form ska nätföretagen offentliggöra vilken elleverantör som är leveransskyldig sistahandsleverantör i ett område, och kommer Ei att meddela föreskrifter om detta före 2027-07-01?
  - Delfråga från en LUCKA-rad: När publiceras Ei:s föreskrift om sistahandsleverantör (koppling mellan aktör och nätområde) inför 2027-07-01, och i vilken form?
- **Mottagare:** Energimarknadsinspektionen
- **Det som källan redan säger:** Delsvar: elmarknadslagen (2026:1281): ”Den systemansvariga för distributionssystem ska offentliggöra vilken elleverantör som är leveransskyldig sistahandsleverantör i ett område.”
- **LUCKA-rader (1):** Z04A-FUTURE-ACTOR
- **Berörda meddelanden och fält:** Z04A
- **Tidigare nummer:** F-043 i omgång 12, F-048
- **Svar:** 

### F-047
- **Fråga:** Är ett ombud som elanvändaren har gett fullmakt att hämta mätvärden en berättigad part enligt elmarknadslagen 10 kap. och EU 2023/1162, så att ombudet ska använda tillståndsflödet (Z13/Z14) i rollen DGI och debiteras nätföretagets avgifter enligt 10 kap. 9 §?
  - Delfråga från en LUCKA-rad: Är ett ombud som tar emot kundens mätvärden åt en berättigad part självt berättigad part, och ska kundens tillstånd då ange ombudet som mottagare?
- **Mottagare:** Energimarknadsinspektionen
- **Det som källan redan säger:** Delsvar: U 25-A-5 s. 16: ”Vid rapportering till ombud för elanvändare/producent används koden för energitjänsteföretag (DGI).”
- **LUCKA-rader (1):** V49-SE-R-AGENT
- **Berörda meddelanden och fält:** ALLM
- **Tidigare nummer:** F-044 i omgång 12, F-074
- **Svar:** 

### F-048
- **Fråga:** Hur ska timviktat medelpris enligt EIFS 2024:2 4 kap. 2 § redovisas när kundens förbrukning under fakturaperioden är noll?
- **Mottagare:** Energimarknadsinspektionen
- **LUCKA-rader (1):** GS7-03-LUCKA
- **Berörda meddelanden och fält:** PRODAT
- **Tidigare nummer:** F-045 i omgång 12, F-541
- **Svar:** 

## 3. Beslut för ägaren

Inga frågor. Ägarens tidigare beslutsfrågor (L-1a6, L-J1 och L-J2) är enligt genomgången Gridex egna beslut och står som GRIDEX i matrisen; de kräver inget svar från en motpart.

## 4. Saknad källa (dokument som behövs)

### F-049
- **Fråga:** Hur genomförs kravet i direktiv (EU) 2024/1711 på att mätdata för energidelning kommuniceras minst månadsvis och på en kontaktpunkt i Sverige, och har elhandelsföretaget någon roll i det?
- **Mottagare:** Energimarknadsinspektionen
- **LUCKA-rader (1):** V48-SE-R-EU-METER-DATA
- **Berörda meddelanden och fält:** ALLM
- **Tidigare nummer:** F-046 i omgång 12, F-077
- **Svar:** 

### F-050
- **Fråga:** Ska administratören av mätuppgifter skicka ett felmeddelande till berättigad part (DGI) när en Ediel-sändning av mätvärden misslyckas, och med vilket meddelande?
- **Mottagare:** Energimarknadsinspektionen och Svenska kraftnät (Ediel)
- **LUCKA-rader (1):** V49-PRO-III2-19
- **Berörda meddelanden och fält:** UTILTS
- **Tidigare nummer:** F-048 i omgång 12, F-102
- **Svar:** 

### F-051
- **Fråga:** Finns en officiell metod för ersättning mellan elhandelsföretag eller balansansvariga vid energidelning (rapporterande roll, produkt, fält, tidsordning och rättelse)?
- **Mottagare:** Energimarknadsinspektionen och Svenska kraftnät (Ediel)
- **LUCKA-rader (1):** V48-AV-R12
- **Berörda meddelanden och fält:** ALLM
- **Tidigare nummer:** F-049 i omgång 12, F-199
- **Svar:** 

### F-052
- **Fråga:** Vilka handlingar krävs när ett energitjänsteföretag ansöker om Ediel-id och rollen DGI: registreringsbevis, underskrift av behörig firmatecknare och intresseanmälan?
- **Mottagare:** Svenska kraftnät (Ediel)
- **LUCKA-rader (1):** VE-01
- **Berörda meddelanden och fält:** ALLM
- **Tidigare nummer:** F-050 i omgång 12, F-204
- **Svar:** 

### F-053
- **Fråga:** Gäller skattereduktionen för mikroproduktion av förnybar el (67 kap. inkomstskattelagen) för el som matas in efter 2025-12-31, och i så fall till vilket datum?
- **Mottagare:** Skatteverket
- **LUCKA-rader (2):** E-10-06-LUCKA, R-Z09D-X-001-LUCKA
- **Berörda meddelanden och fält:** ALLM, Z09D
- **Tidigare nummer:** F-051 i omgång 12, F-212, F-224
- **Svar:** 

### F-054
- **Fråga:** Vilka tidsserier, produkter och mottagare omfattas av beskedet om avveckling av timversioner, och från vilket datum upphör timversionen av E66 till elhandelsföretag?
- **Mottagare:** Svenska kraftnät (Ediel)
- **LUCKA-rader (1):** V43-KANAL-R02
- **Berörda meddelanden och fält:** ALLM
- **Tidigare nummer:** F-052 i omgång 12
- **Svar:** 

## 5. Rättelser att be Ediel om

### F-055 (K-01)
- **Fråga:** Rättelse: P 26.A r4 och 27.A r1 Bilaga 4 s. 122 säger att meddelandet ”får endast avvisas om fältet saknas eller inte är AB eller NA” (fält 313), medan T 24.A r7 §2.2 säger att ”En utelämnad begäran om APERAK ska inte behandlas som ett fel”. Vilken regel gäller, och kan Bilaga 4 rättas?
- **Mottagare:** Svenska kraftnät (Ediel)
- **Det som källan redan säger:** T 24.A r7 s. 18 §2.2; APERAK 05.B.5 s. 10 §3.2: saknad begäran ”är det dock inte tillräckligt skäl för att avvisa meddelandet”.
- **Post i lucklistan:** K-01 – P Bilaga 4 fält 313
- **Rader som svaret påverkar (80, kopplade till K-01):** FK-P27-PF-Z01L-313, FK-P27-PF-Z01LK-313, FK-P27-PF-Z02L-313, FK-P27-PF-Z02LK-313, FK-P27-PF-Z03-Z25-313, FK-P27-PF-Z03C-313, FK-P27-PF-Z03L-313, FK-P27-PF-Z03LK-313, FK-P27-PF-Z04-Z25-313, FK-P27-PF-Z04A-313, FK-P27-PF-Z04C-313, FK-P27-PF-Z04D-313, FK-P27-PF-Z04L-313, FK-P27-PF-Z04LK-313, FK-P27-PF-Z05-Z25-313, FK-P27-PF-Z05C-313, FK-P27-PF-Z05L-313, FK-P27-PF-Z05LK-313, FK-P27-PF-Z06E-313, FK-P27-PF-Z06F-313, FK-P27-PF-Z06G-313, FK-P27-PF-Z08H-313, FK-P27-PF-Z08LK-313, FK-P27-PF-Z09B-313, FK-P27-PF-Z09D-313, FK-P27-PF-Z09E-313, FK-P27-PF-Z09F-313, FK-P27-PF-Z09G-313, FK-P27-PF-Z10M-313, FK-P27-PF-Z13S-313 …
- **Berörda meddelanden och fält:** PRODAT Z01 313, PRODAT Z02 313, PRODAT Z03 313, PRODAT Z04 313, PRODAT Z05 313, PRODAT Z06 313, PRODAT Z08 313, PRODAT Z09 313, PRODAT Z10 313, PRODAT Z13 313, PRODAT Z14 313, PRODAT Z15 313, PRODAT Z18 313
- **Tidigare nummer:** F-053 i omgång 12, F-551
- **Svar:** 

### F-056 (K-02)
- **Fråga:** Rättelse: P 26.A r4 och 27.A r1 Bilaga 4 s. 122 anger fortfarande versionskoden ”E2SE5A (elmarknaden)”, som upphörde 2026-04-01. Gällande koder är E2SE6A och från 2027-04-01 E2SE7A (T 24.A r7 s. 19). Kan Bilaga 4 rättas?
- **Mottagare:** Svenska kraftnät (Ediel)
- **Post i lucklistan:** K-02 – P Bilaga 4 fält 312
- **Rader som svaret påverkar (81, kopplade till K-02):** FK-P27-PF-Z01L-312, FK-P27-PF-Z01LK-312, FK-P27-PF-Z02L-312, FK-P27-PF-Z02LK-312, FK-P27-PF-Z03-Z25-312, FK-P27-PF-Z03C-312, FK-P27-PF-Z03L-312, FK-P27-PF-Z03LK-312, FK-P27-PF-Z04-Z25-312, FK-P27-PF-Z04A-312, FK-P27-PF-Z04C-312, FK-P27-PF-Z04D-312, FK-P27-PF-Z04L-312, FK-P27-PF-Z04LK-312, FK-P27-PF-Z05-Z25-312, FK-P27-PF-Z05C-312, FK-P27-PF-Z05L-312, FK-P27-PF-Z05LK-312, FK-P27-PF-Z06E-312, FK-P27-PF-Z06F-312, FK-P27-PF-Z06G-312, FK-P27-PF-Z08H-312, FK-P27-PF-Z08LK-312, FK-P27-PF-Z09B-312, FK-P27-PF-Z09D-312, FK-P27-PF-Z09E-312, FK-P27-PF-Z09F-312, FK-P27-PF-Z09G-312, FK-P27-PF-Z10M-312, FK-P27-PF-Z13S-312 …
- **Berörda meddelanden och fält:** PRODAT Z01 312, PRODAT Z02 312, PRODAT Z03 312, PRODAT Z04 312, PRODAT Z05 312, PRODAT Z06 312, PRODAT Z08 312, PRODAT Z09 312, PRODAT Z10 312, PRODAT Z13 312, PRODAT Z14 312, PRODAT Z15 312, PRODAT Z18 312, Z04LK
- **Tidigare nummer:** F-054 i omgång 12, F-552
- **Svar:** 

### F-057 (K-03)
- **Fråga:** Rättelse: Elmarknadshandboken 26B s. 146 anger L654Q för industriförbrukning ”≥ 50 MW”, medan Tidsserieprodukter 2026-09-28, P och eSett NBS anger ”> 50 MW”. Vilken gräns gäller, mäts den per uttagspunkt eller per anläggning, och ska flera abonnemang summeras (t.ex. 30 + 20 MW)?
- **Mottagare:** Svenska kraftnät (Ediel) och eSett
- **Post i lucklistan:** K-03 – Handboken om L654Q
- **LUCKA-rader (2):** V47-E-R-GROUP-EQUAL, V37-L654Q-REPORT
- **Rader som svaret påverkar (16, kopplade till K-03):** IND-2, L654Q-EXAKT, L654Q-OVER, L654Q-UNDER, P26-R4-Z04D-Z10M-242-L654Q, P26-R4-Z06-F242-L654Q, RT-05, Svk16, V34-GRÄNS-11, V34-KÄLLSKILLNAD-02, V34-TS-046, V37-L654Q-PRODUCT, V43-M-L654Q-STRICT, V47-E-T-IKN-GROSS, Z04C-242-L654Q, Z04L-LK-242-L654Q
- **Berörda meddelanden och fält:** S02, UTILTS
- **Tidigare nummer:** F-055 i omgång 12, F-037 i omgång 12 (sammanslagen hit), F-553
- **Svar:** 

### F-058 (K-06)
- **Fråga:** Rättelse: Excelfilen ”Uppgifter i PRODAT” (april 2026) har kvar noteringar om ”mikroproduktion” (Q19 och Q21 för Z09 fält 210/211, Q98 för fält 319), och TGT Bilaga 1 har samma notering (B32, B69), medan P 26.A r4 s. 8 säger att reglerna för Z04D och Z09D ”har ändrats till att omfatta all produktion”. Kan fältmatrisen och testdata rättas?
- **Mottagare:** Svenska kraftnät (Ediel)
- **Post i lucklistan:** K-06 – Mikroproduktion i "Uppgifter i PRODAT"
- **Rader som svaret påverkar (80, kopplade till K-06):** FK-P27-PF-Z01L-319, FK-P27-PF-Z01LK-319, FK-P27-PF-Z02L-319, FK-P27-PF-Z02LK-319, FK-P27-PF-Z03-Z25-319, FK-P27-PF-Z03C-319, FK-P27-PF-Z03L-319, FK-P27-PF-Z03LK-319, FK-P27-PF-Z04-Z25-319, FK-P27-PF-Z04A-319, FK-P27-PF-Z04C-319, FK-P27-PF-Z04D-319, FK-P27-PF-Z04L-319, FK-P27-PF-Z04LK-319, FK-P27-PF-Z05-Z25-319, FK-P27-PF-Z05C-319, FK-P27-PF-Z05L-319, FK-P27-PF-Z05LK-319, FK-P27-PF-Z06E-319, FK-P27-PF-Z06F-319, FK-P27-PF-Z06G-319, FK-P27-PF-Z08H-319, FK-P27-PF-Z08LK-319, FK-P27-PF-Z09B-319, FK-P27-PF-Z09D-319, FK-P27-PF-Z09E-319, FK-P27-PF-Z09F-319, FK-P27-PF-Z09G-319, FK-P27-PF-Z10M-319, FK-P27-PF-Z13S-319 …
- **Berörda meddelanden och fält:** PRODAT Z01 319, PRODAT Z02 319, PRODAT Z03 319, PRODAT Z04 319, PRODAT Z05 319, PRODAT Z06 319, PRODAT Z08 319, PRODAT Z09 319, PRODAT Z10 319, PRODAT Z13 319, PRODAT Z14 319, PRODAT Z15 319, PRODAT Z18 319
- **Tidigare nummer:** F-056 i omgång 12, F-556
- **Svar:** 

### F-059 (K-08)
- **Fråga:** Rättelse: i TGT-testfall 9.2.1 anger den svenska handledningen 6.0.6 ERC 42, medan den engelska anger ERC 41 för samma fall. Vilken är rätt, och kan den felaktiga versionen rättas?
- **Mottagare:** Svenska kraftnät (Ediel)
- **Post i lucklistan:** K-08 – ERC 41 eller 42 i TGT-testfall 9.2.1
- **Tidigare nummer:** F-057 i omgång 12, F-566
- **Svar:** 

### F-060 (K-09)
- **Fråga:** Rättelse: TGT-handledningen 6.0.6 s. 21 anger ”I meddelanden i tester på elmarknaden: 23-DDQ-PRODAT”, medan TGT PRODAT Bilaga 1 4-0-5 och P 26.A anger 23-DGI-PRODAT för energitjänsterollen. Kan handledningen rättas så att det framgår att DGI-fallen använder 23-DGI-PRODAT?
- **Mottagare:** Svenska kraftnät (Ediel)
- **Post i lucklistan:** K-09 – 23-DGI-PRODAT eller 23-DDQ-PRODAT i TGT
- **Rader som svaret påverkar (1, kopplade till K-09):** GP7-05-SVAR
- **Berörda meddelanden och fält:** PRODAT 364
- **Tidigare nummer:** F-058 i omgång 12, F-567
- **Svar:** 

### F-061 (K-10)
- **Fråga:** Rättelse: TGT UTILTS Bilaga 1 3-1-0-v2026 säger emot sig själv (C189 ”Testdata - E66-T”, men C190 ”23-DDQ-E66-S” och D190 ”23-DGI-E66-S” för kvartsvärden). Enligt U 25-A-5 s. 53 betyder -T tim- och kvartsvärden. Kan bilagan rättas till -T?
- **Mottagare:** Svenska kraftnät (Ediel)
- **Post i lucklistan:** K-10 – Suffix -T och -S i TGT UTILTS Bilaga 1
- **Rader som svaret påverkar (1, kopplade till K-10):** V45-PORTAL-F05
- **Berörda meddelanden och fält:** E66 311
- **Tidigare nummer:** F-059 i omgång 12, F-568
- **Svar:** 

### F-062 (K-11)
- **Fråga:** Rättelse: U 25-A-5 tabell 3.7.2 s. 59 ger fält 530a (DTM+597) status D i E30, E66 och S07 (”Anges om mätarställningar skickas”), men noten till SG11 s. 96 säger att segmentet ”endast är med i E66 när mätarställningar skickas”. Får 530a förekomma i E30 och S07, och vilken kvittens och kod gäller när fältet saknas eller är felaktigt?
  - Delfråga från en LUCKA-rad: Är fält 530a tillåtet i S07 vid varje mätarställning? Fälttabellen och SG11-noten säger emot varandra (U s. 59 och 96). Vilken sänd- och felregel gäller?
- **Mottagare:** Svenska kraftnät (Ediel)
- **Post i lucklistan:** K-11 – Fält 530a (DTM+597) i E30, E66 och S07
- **LUCKA-rader (4):** R-S07-530a-001, V43-I02, V47-I02-LUCKA, V36-WIRE-K06
- **Rader som svaret påverkar (4, kopplade till K-11):** V37-F530A-U24_SV-SVAR, V37-F530A-U3_EN-SVAR, V43-OBS-CHECK-SVAR, V47-F530-HISTORIK
- **Berörda meddelanden och fält:** E30, S07 530a, UTILTS 530a
- **Tidigare nummer:** F-060 i omgång 12, F-569, F-043, F-504
- **Svar:** 

### F-063 (K-12)
- **Fråga:** Rättelse: P 27.A r1 §2.3 s. 36 säger att ”Enbart tidslängd 15 minuter och mätmetod 15 minuter förekommer vid energidelning”, men Z13S-exemplet på s. 139 har CAV+Z03 (”nätägaren avgör”). Kan exemplet rättas, och vilket APERAK ska ett Z13S med Z03 få?
- **Mottagare:** Svenska kraftnät (Ediel)
- **Post i lucklistan:** K-12 – Mätmetod i Z13S-exemplet vid energidelning
- **Rader som svaret påverkar (20, kopplade till K-12):** ENERGI-QUARTER, FK-P27-PF-Z14S-217, FT-16, P27-E2SE7A-Z13S-217-SG8-1, P27-E2SE7A-Z13S-217-SG8-N, P27-PF-Z13S-217, PD-22, R-PRODAT-X-499, R-Z13S-217-001, SENERGI-K-Z13S-Z03, V12, V16-EX-3378-139-Z13S, V29-Z13S-030, V48-B09-SVAR, V48-PRO-EX13, V48-PRO-F217, V48-U02, Z13S-F-217, Z14S-F-217, Ö-02
- **Berörda meddelanden och fält:** PRODAT, PRODAT 217, PRODAT 506, PRODAT Z14 217, Z03, Z13S, Z13S 217, Z13S 312, Z14S 217
- **Tidigare nummer:** F-061 i omgång 12, F-570
- **Svar:** 

### F-064 (K-13)
- **Fråga:** Rättelse: Elmarknadshandboken 26B s. 96 förbjuder startdatum och slutdatum för avtal ”i samma meddelande”, medan P 26.A/27.A (s. 30 och Bilaga 4 s. 123) har villkoret per anläggning (LIN) och kod 109 i A903. Gäller förbudet per meddelande eller per anläggning?
- **Mottagare:** Svenska kraftnät (Ediel)
- **Post i lucklistan:** K-13 – Fält 210 och 211 i samma Z09D
- **Rader som svaret påverkar (2, kopplade till K-13):** V24-Z09D-K03-SVAR, Z09D-K-MIXED-LIN
- **Berörda meddelanden och fält:** Z09D 210
- **Tidigare nummer:** F-062 i omgång 12, F-571
- **Svar:** 

### F-065 (K-14)
- **Fråga:** Rättelse: T 24.A r7 (A.3.2.1 s. 44 och A.4.5 s. 53) säger att närmast föregående spärrlista används och att larm ges när ny spärrlista inte kan hämtas, medan CP-SVK ver 5 §4.4.7 c s. 25 säger att certifikatet då inte ska godtas. T är också motsägelsefull om marginaltider (A.3.5 s. 49 mot A.4.8 s. 54). Vilken regel har företräde, och vilka marginaltider gäller?
  - Delfråga från en LUCKA-rad: Från 2027-01-07: gäller T 24.A r7 bilaga A.3.2.1 (använd närmast föregående CRL även om den gått ut, och larma) eller CP-SVK v5 §4.4.7 c (acceptera inte certifikatet) när ny CRL inte kan hämtas för ett PRODAT-certifikat?
- **Mottagare:** Svenska kraftnät (Ediel)
- **Post i lucklistan:** K-14 – Spärrlista (CRL): T 24.A mot CP-SVK och marginaltider
- **LUCKA-rader (3):** T-21-LUCKA, T-24, WD-07
- **Rader som svaret påverkar (5, kopplade till K-14):** RW-01-SVAR, RW-02-LUCKA, RW-04-SVAR, VW-12-SVAR, WD-06
- **Berörda meddelanden och fält:** PRODAT
- **Tidigare nummer:** F-063 i omgång 12, F-572, F-333
- **Svar:** 

### F-066 (K-15)
- **Fråga:** Rättelse: kodlistan för fält 324 (P 26.A/27.A s. 77 och Bilaga 4 s. 125) tillåter E37 utan begränsning, medan modellen för Z18 (s. 36) bara har B77–B80 och Handboken s. 203 knyter E37 till Z15. Får E37 användas i Z18?
- **Mottagare:** Svenska kraftnät (Ediel)
- **Post i lucklistan:** K-15 – E37 i Z18
- **Rader som svaret påverkar (1, kopplade till K-15):** V31-BESLUT-10-SVAR
- **Berörda meddelanden och fält:** Z15 322
- **Tidigare nummer:** F-064 i omgång 12, F-573
- **Svar:** 

### F-067 (K-16)
- **Fråga:** Rättelse: Elmarknadshandboken 26B s. 113–114 kräver kundstatus i Z09E, Z06E och Z05LK även vid konkurs, men P 26.A/27.A (s. 21, s. 73 och Bilaga 4 s. 124) begränsar fält 310 till dödsfall med koden Z41. Ska fält 310 utelämnas vid konkurs, eller finns en kod för konkurs?
- **Mottagare:** Svenska kraftnät (Ediel)
- **Post i lucklistan:** K-16 – Kundstatus (fält 310) vid konkurs
- **Rader som svaret påverkar (3, kopplade till K-16):** E34-BANKRUPTCY-NO-CODE-SVAR, V27-E-K01-SVAR, V27-E-K03-SVAR
- **Berörda meddelanden och fält:** PRODAT 202, Z09E, Z09E 223
- **Tidigare nummer:** F-065 i omgång 12, F-574
- **Svar:** 

### F-068 (K-17)
- **Fråga:** Rättelse: Tidsserieprodukter 2026-09-28 anger fält 262 för E66-produkterna U108Q, UT304Q och UT305Q och fält 510 för UT304Q och UT305Q, medan U 25-A-5 s. 51 trycker ”-” för 262 i E66. Vilken gäller? Är bytet från S01 till E66 för U108Q avsiktligt, och kan ett korrigerat exempel publiceras?
- **Mottagare:** Svenska kraftnät (Ediel)
- **Det som källan redan säger:** Tidsserieprodukter_20260928, Tidsserieprodukter!AA123 = 262, AB123 = 510 (UT304Q/UT305Q).
- **Post i lucklistan:** K-17 – Fält 262 och 510 i E66 för U108Q, UT304Q och UT305Q
- **Rader som svaret påverkar (18, kopplade till K-17):** E51, KRAV-CE29482, KRAV-CE29482-SVAR, MSG-U-E66, Svk27, TS-R114, TS-R123, TS-R124, TS-R125, TS-R126, UTILTS-V33-B1-209-533, UTILTS-V33-B1-260, UTILTS-V33-B2-E10-båda, UTILTS-V33-B2-E49-båda, UTILTS-V33-B2-E51-båda, UTILTS-V33-B2-E55/E16/E18-båda, UTILTS-V33-B2-E73-båda, UTILTS-V33-B2-E87-båda
- **Berörda meddelanden och fält:** ALLM, E66, E66 202, UTILTS, UTILTS 207, UTILTS 209, UTILTS 245, UTILTS 260a, UTILTS 264, UTILTS 516
- **Tidigare nummer:** F-066 i omgång 12, F-575, F-006, F-521
- **Svar:** 

### F-069 (K-18)
- **Fråga:** Rättelse: Elmarknadshandboken 26B s. 152 säger att den summerade kvartsmätta månadsvolymen rapporteras separat (”mer om det i avsnitt 7.2”), men hanteringen togs bort (versionshistorik 23B s. 224) och produkterna utgick 2020 (Tidsserieprodukter, Borttagna A434–A444). Kan meningen tas bort?
  - Delfråga från en LUCKA-rad: Ska delvolymen för kvartsmätta, månadsavräknade uttag rapporteras som egen serie, och i så fall med vilken produktkod, till vilken mottagare och med vilken frist?
- **Mottagare:** Svenska kraftnät (Ediel)
- **Post i lucklistan:** K-18 – Separat delvolymserie i Handboken s. 152
- **LUCKA-rader (1):** V45-I04
- **Rader som svaret påverkar (1, kopplade till K-18):** V45-D-R-ETG-SEARCH
- **Berörda meddelanden och fält:** ALLM
- **Tidigare nummer:** F-067 i omgång 12, F-576
- **Svar:** 
