Källa: regelmatris v52 (SHA-256 a65892201fd983d3…), flikar AI och BI, AI och BI per filriktning, AI BI positionsfacit, Arkiv: AI BI filfacit, Versionsval (V16), Flöden och byggregler (BD-13, P-40–P-42, GA7-01–GA7-06, PR-12, ST-03, FS-07, KRAV-E389334, KRAV-7707528, TF-28), Avräkning och rapportering (H-7.5.1-09, H-7.5.4-04), Kanaler och ECP (T7-SMTP-TLS-OMFÅNG).

# 60 AI- och BI-listan

Förkortningar för källor som i 00_kuvert_och_transport.md. **AI** = Ediel-anvisning AI-listan 14.A rev 3, giltig från 2025-10-01.

---

## 1. Syfte och roll

| Uppgift | AI-lista | BI-lista | v52-ID | Källa |
|---|---|---|---|---|
| Vad | Strukturavstämning: anläggningar och kunder som nät- och elhandelsföretag har gemensamt under en period | Aviserar byte av anläggnings-id, nätavräkningsområde eller nätföretag | AI14-REGEL-SYFTE, AI14-REGEL-NÄTSTRUKTUR | AI §1.1 s. 3 |
| Vem sänder | Elnätsföretaget (nät → DDQ) eller elhandelsföretaget (DDQ → nät) | Endast elnätsföretaget (nät → DDQ; enligt H även till berörd DGI, se ST-03) | GA7-03, ST-03 | AI §1.1 s. 3, §3.2 s. 9 |
| Gridex roll | DDQ tar emot och kan sända | DDQ tar emot. DGI tar emot endast efter verifierad mottagarprofil (ST-03). Gridex bygger aldrig BI (AIBI15-BI01). | AB-H04-BI | AI §3.2; H §4.3.6 s. 108–111 |
| Format | Semikolonavgränsad textfil, fast fältordning, ingen EDIFACT | samma | V16 | AI §3 s. 8 |
| Filversion | `Ver20140401` i huvudfält 10 | samma | AB-H10-* | AI §1.5 s. 5 |
| Application Reference / UNH | Finns inte (ingen EDIFACT) | – | | |
| Giltighet | 14.A.3 från 2025-10-01: filtyp `.csv` i stället för `.skv`; fältinnehåll och version oförändrade. Ingen ändring 2026/2027. | samma | V16, AI14-REGEL-FILNAMN | AI §1.4 s. 4 |
| Vad listan **inte** får användas till | Automatisk uppdatering av registret. Avvikelser utreds först. | Funktioner som finns i PRODAT, t.ex. balansansvarsbyte | AI14-REGEL-SYFTE, BD-13 | AI §1.1 s. 3 |

---

## 2. När listorna sänds

| Händelse | Startpunkt | Frist | Avsändare → mottagare | Om fristen missas | v52-ID | Källa |
|---|---|---|---|---|---|---|
| Elhandelsföretaget konstaterar att nätets antal rapporterade uttagspunkter inte stämmer mot eget kundregister | Mottagna andelstal | Ingen frist i källan | DDQ → nät: begäran om AI-lista (kontakt utanför Ediel) | – | H-7.5.4-04, KRAV-E389334 | H §7.5.4 s. 168–169 |
| Nätet får begäran eller konstaterar avvikelse i antal | Påtalandet | Ingen frist i källan | nät → DDQ: AI-lista | Kontakta nätet | H-7.5.1-09 | H §7.5.1 s. 167–168 |
| Avstämning i övrigt | Vid behov | – | nät ↔ DDQ | – | PR-12 | AI §2 s. 6 |
| Ändrad nätområdesstruktur | Ny struktur gäller den 1:a i en månad | Tidig BI senast dagen före preliminär andelstalsrapportering enligt ny struktur; ny BI efter ikraftträdandet i god tid före första periodiska mätvärdesrapporteringen | nät → DDQ (och berörd DGI) | Utredning; ingen gissad strukturändring | ST-03, PR-12 | H §4.3.6 s. 108–111 |
| Nätområdesstruktur till Svenska kraftnät (N3) | Ny struktur den 1:a | Normalt senast den 22:a månaden före | nät → SvK (berör inte Gridex direkt) | – | TF-28 | H §4.3.6 s. 107–108 |
| Byte av anläggnings-id eller nätföretag | Ändringen | Vid ändringen och vid avstämning efteråt | nät → DDQ | – | AB-H07-BI | AI §2.1 s. 6 |

Period och delning: en AI-lista ska innehålla alla relevanta anläggningar under huvudets period. En längre begärd period får besvaras med flera filer, en per månad (AI §2 s. 6; AI14-REGEL-UTSÖKNING).

---

## 3. Kvittensflöde och transport

* AI-listan är en semikolonseparerad fil som mottagaren får använda fritt och ska kasseras efter avstämning. Den kvitteras inte, varken med CONTRL, APERAK eller annan extern kvittens, eftersom varken AI-anvisningen 14-A-3 eller handboken ställer krav på kvittens; Gridex sparar bara en intern mottagningsbekräftelse (Enligt källa (Svk39); H §4.3.6 s. 109; H-7.5.1-09). Samma gäller BI-listan.
* Gridex registrerar mottagning, avsändare, filhash och avstämningsresultat. Saknad lista efterlyses manuellt.
* Transport: e-post. TLS ska om möjligt användas för AI-listor (stark rekommendation) (T §3.1 s. 21, A.1 s. 39; T7-SMTP-TLS-OMFÅNG). Gridex sänder bara över TLS.
* Filen innehåller personuppgifter. Skyddad identitet följer PRODAT-reglerna (fält 18–19); oklart skyddsfall läggs i skyddad handläggning före sändning (GA7-02).
* Råfilen kasseras när avstämningen är klar, eftersom innehållet är kunduppgifter som omfattas av GDPR och inte nödvändigtvis är aktuellt senare (H §4.3.6 s. 109; J2); avstämningsbeslutet sparas (GA7-06, PR-12).
* Larm: ingen frist att larma på. Avstämningsavvikelser visas för handläggare.

---

## 4. Uppbyggnad

### 4.1 Filnamn

| Lista | Mönster | Exempel | Källa |
|---|---|---|---|
| AI | `AI_<avsändare>_<mottagare>_<FrånDatum>_<TillDatum>_<SkapatDatum>.csv` | `AI_22222_11111_20270201_20270301_202703021015.csv` | AI §2.2 s. 7 |
| BI | `BI_<avsändare>_<mottagare>_<GiltighetsDatum>_<SkapatDatum>.csv` | `BI_22222_11111_20270401_202703101400.csv` | AI §2.2 s. 7 |

Filnamnet är en rekommendation; det ersätter aldrig kontrollen av inre fält och verifierad avsändare. Ordningen i filnamnet (avsändare först) skiljer sig från huvudets ordning (nätet alltid i fält 2) (AI14-REGEL-FILNAMN, GA7-03).

### 4.2 Poststruktur

* Rad 1: huvudpost med **tio** innehållsfält. Huvudet får fyllas ut med avslutande semikolon så att antalet semikolon blir lika som på detaljraderna (21). Utfyllnaden får bara bestå av tomma fält.
* Rad 2…n: detaljrader med **21** fält och ett **obligatoriskt avslutande semikolon** – alltså exakt 21 semikolon per detaljrad, även när fälten är tomma.
* Tomma fält behåller sin position.
* Alla detaljrader för samma anläggning sänds tillsammans i datumordning: blankt FrånDatum först, blankt TillDatum sist.
* BI: högst en detaljrad per anläggning.

Källa: AI §§2.1, 3 s. 6–8; AB-H10-*, AI14-REGEL-AVGRÄNSNING, GA7-04, P-41.

### 4.3 Teckenregler

| Regel | Värde | v52-ID |
|---|---|---|
| Fältavgränsare | `;` | AI14-REGEL-AVGRÄNSNING |
| Datum | `CCYYMMDD` (D20, D21, H07, H08, H09); skapad tid `CCYYMMDDHHmm` (H06). Inga bindestreck. | AB-H06, AB-H08, AIBI15-DATE01 |
| TillDatum | Exkluderande: period 2027-02-01 t.o.m. 2027-02-28 skrivs `20270201;20270301` | AB-H09-AI, GA7-01 |
| Årsförbrukning | Hela kWh, inga decimaler | AB-D14-AI |
| Bytekodning, BOM, radslut, citering, semikolon i data | **Inte specificerat i källan.** Lås en verifierad profil per kanal och motpart. Gridex: ISO 8859-1, ingen BOM, CRLF, ingen citering; ett värde som innehåller `;` eller radbrytning stoppas för manuell hantering. | FS-07 (öppen) |

### 4.4 Huvudpost (H01–H10)

| Pos | Fält | Format | AI nät → DDQ | AI DDQ → nät | BI nät → DDQ | Värde / regel | v52-ID |
|---|---|---|---|---|---|---|---|
| H01 | Filtyp | an2 | R `AI` | R `AI` | R `BI` | Filtyp bestäms av H01, inte av filnamn eller innehåll | AB-H01, AIBI15-TYPE01 |
| H02 | Elnätsföretagets Ediel-id | n5 | R | R | R | Nätet står **alltid** i H02, även när DDQ sänder. I BI = befintligt, sändande nät. | AB-H02, GA7-03 |
| H03 | Elnätsföretagets namn | text | R | R | R | | AB-H03 |
| H04 | Elhandelsföretagets Ediel-id | n5 | R | R | R | | AB-H04 |
| H05 | Elhandelsföretagets namn | text | R | R | R | | AB-H05 |
| H06 | SkapatDatum | CCYYMMDDHHmm | R | R | R | | AB-H06 |
| H07 | GiltighetsDatum | CCYYMMDD | – (tomt) | – (tomt) | R | Dag då ändringen ska göras / gjordes | AB-H07 |
| H08 | FrånDatum | CCYYMMDD | R | R | – (tomt) | Utsökningsperiodens start (inkluderande) | AB-H08 |
| H09 | TillDatum | CCYYMMDD | R | R | – (tomt) | Exkluderande, senare än H08 | AB-H09 |
| H10 | Version | an11 | R `Ver20140401` | R | R | Fast | AB-H10 |

### 4.5 Detaljrad (D01–D21)

| Pos | Fält | Format | AI nät → DDQ | AI DDQ → nät | BI nät → DDQ | Värde / villkor (programmerbart) | v52-ID |
|---|---|---|---|---|---|---|---|
| D01 | Nuvarande nätavräkningsområde | an3 | R | R | R | Tre tecken, Svenska kraftnäts kod | AB-D01 |
| D02 | Nuvarande anläggnings-id | an..35 | R | R | R | GSRN (18 siffror) i första hand | AB-D02 |
| D03 | Kodlista för D02 | an..2 | R | R | R | `9` GS1/GSRN, `89` nätets eget id | AB-D03 |
| D04 | Nytt nätavräkningsområde | an3 | – | – | D | `D04 != '' ⇔ område ändras` | AB-D04 |
| D05 | Nytt anläggnings-id | an..35 | – | – | D | `D05 != '' ⇔ id ändras`; par med D06 | AB-D05, GA7-05 |
| D06 | Kodlista för D05 | an..2 | – | – | D | `D06 != '' ⇔ D05 != ''`; `9` eller `89` | AB-D06 |
| D07 | Nytt elnätsföretags Ediel-id | n5 | – | – | D | `D07 != '' ⇔ nätföretag ändras` | AB-D07 |
| D08 | Anläggningens adress | text | D | D | – | Om känd | AB-D08 |
| D09 | Anläggningens postnummer | n5 | D | D | – | Om känt | AB-D09 |
| D10 | Anläggningens ort | text | D | D | – | Om känd | AB-D10 |
| D11 | BalansansvarsID | n5 | R | R | – | Balansansvarigs Ediel-id | AB-D11 |
| D12 | Mätarnummer | an..35 | R | – (tomt) | – | | AB-D12 |
| D13 | Avräkningsmetod | an3 | R | – | – | `Z31` månad, `Z32` dygn | AB-D13 |
| D14 | Årsförbrukning | n | R | – | – | Hela kWh | AB-D14 |
| D15 | Rapporteringsfrekvens | an1 | R | – | – | `D` dygn, `W` vecka, `M` månad, `Q` kvartal, `Y` år | AB-D15 |
| D16 | Mätmetod | an3 | R | – | – | `Z01` profil, `Z02` timme, `Z04` kvart; `Z04` bara när H08 ≥ 20231101 | AB-D16 |
| D17 | Produktkod | an..8 | R | – | – | Tidsserieproduktens kod, samma som i PRODAT (t.ex. `L639Q`) | AB-D17 |
| D18 | Elanvändarens ID-nr | an..35 | R | R | – | Personnummer eller org.nr enligt PRODAT; skyddad identitet enligt PRODAT | AB-D18, GA7-02 |
| D19 | Elanvändarens namn | text | R | R | – | Skyddad identitet enligt PRODAT | AB-D19 |
| D20 | Detaljens FrånDatum | CCYYMMDD | D | D | – | `D20 != '' ⇔ H08 <= gräns < H09`. Känd ändring **exakt** på H08 anges uttryckligen. | AB-D20, GA7-01 |
| D21 | Detaljens TillDatum | CCYYMMDD | D | D | – | `D21 != '' ⇔ H08 < gräns < H09`. Exkluderande. Ändring exakt på H09 hör till nästa fil. | AB-D21, GA7-01 |
| – | Avslutande `;` | – | R | R | R | Alltid | AB-H10, GA7-04 |

R = alltid, D = enligt villkoret, – = lämnas tomt. Källa: AI §§3.1–3.2 s. 8–10; AI14-*-H/D per riktning.

### 4.6 När flera detaljrader skapas (AI)

En ny detaljrad för samma anläggning skapas när något av följande ändras inom perioden: D01 nätavräkningsområde, D11 balansansvarig, D12 mätarnummer, D13 avräkningsmetod, D15 rapporteringsfrekvens, D16 mätmetod, D17 produktkod, D18 elanvändarens id. Övriga fält (adress, årsförbrukning, namn) anges med värdet vid H06 och skapar ingen ny rad (AI §2.1 s. 6; REV6-P-03 i AB-D01, AI14-REGEL-GILTIGHET).

---

## 5. Fälttabell per riktning (sammanfattning)

| Fältgrupp | AI nät → DDQ | AI DDQ → nät | BI nät → DDQ |
|---|---|---|---|
| H01–H06, H10 | R | R | R |
| H07 | – | – | R |
| H08–H09 | R | R | – |
| D01–D03 | R | R | R |
| D04–D07 | – | – | D (vid ändring) |
| D08–D10 | D (om känt) | D (om känt) | – |
| D11 | R | R | – |
| D12–D17 | R | – | – |
| D18–D19 | R | R | – |
| D20–D21 | D | D | – |

---

## 6. Mottagarens kontroller och svar

Det finns inga felkoder och inget svarsmeddelande. Utfallet är en avstämningsrapport (avvikelselista) för handläggare. Interna diagnoskoder nedan är Gridex egna (Arkiv: AI BI filfacit).

| Kontroll | Nivå | Utfall vid fel | v52-ID |
|---|---|---|---|
| H01 är `AI` eller `BI` | Fil | Filen läses inte (`ai_list_header_invalid`) | AIBI15-TYPE01 |
| Exakt tio innehållsfält i huvudet; eventuell utfyllnad bara tomma fält till 21 semikolon | Fil | Ogiltigt huvud (`ai_list_header_invalid`). Tillåten utfyllnad ska godtas. | AIBI15-F02, AIBI15-F03 |
| H10 = `Ver20140401` | Fil | Okänd version, läses inte | AB-H10 |
| H02/H04 matchar verifierad avsändare, mottagare och relation | Fil | Ingen tillämpning; handläggning | AB-H02, GA7-03 |
| BI kommer från nätroll | Fil | BI från annan avsändare tillämpas inte | AIBI15-BI01 |
| Detaljrad har 21 fält och avslutande `;` | Rad | Raden avvisas (`ai_list_detail_cardinality_invalid`) | AIBI15-F04, AIBI15-F05 |
| Oanvända positioner tomma (AI D04–D07; BI D08–D21) | Rad | Avvisas (`ai_list_bi_unused_field_present` m.fl.) | AIBI15-F06, AIBI15-BI05 |
| R-fält har sakinnehåll (inte bara blanksteg) | Rad | Avvisas | AIBI15-REQ11/18/19 |
| Koder i rätt fält (D13 Z31/Z32, D16 Z01/Z02/Z04, D15 D/W/M/Q/Y, D03/D06 9/89) | Rad | Avvikelse | AIBI15-DIR02 |
| DDQ-riktning: D12–D17 tomma | Rad | Ifyllda nätfält i DDQ-sänd AI stoppas av Gridex utgående vakt | AIBI15-DIR01 |
| Datum CCYYMMDD; D20 < D21; inom huvudperioden | Rad | Avvikelse | AIBI15-DATE01 |
| BI: D05 och D06 båda eller ingen; D04–D07 skiljer sig från nuvarande värden; en rad per anläggning | Rad | Avvikelse, utredning | AIBI15-BI02–BI04 |
| Jämförelse mot eget register: anläggning finns/saknas, period, BRP, avräkningsmetod, produktkod, kund | Anläggning | Avvikelselista; ingen automatisk ändring | P-42, AIBI15-TYPE04 |

---

## 7. Kompletta syntetiska exempel

Id: 22222 = nätföretag "Exempelnät AB", 11111 = Gridex elhandelsföretag "Exempel Elhandel AB", 44444 = balansansvarig. Varje rad avslutas med radbrytning (CRLF).

### AI1 – AI-lista nät → DDQ, februari 2027, en anläggning med mätarbyte

Fil `AI_22222_11111_20270201_20270301_202703021015.csv`:

```
AI;22222;Exempelnät AB;11111;Exempel Elhandel AB;202703021015;;20270201;20270301;Ver20140401;
TES;735999000000000013;9;;;;;Exempelgatan 1;11122;Exempelstad;44444;M100001;Z31;12000;M;Z01;L639Q;5560000001;Exempelbolaget AB;;20270215;
TES;735999000000000013;9;;;;;Exempelgatan 1;11122;Exempelstad;44444;M100002;Z31;12000;M;Z01;L639Q;5560000001;Exempelbolaget AB;20270215;;
TES;735999000000000020;9;;;;;Provvägen 2;11133;Exempelstad;44444;M200001;Z32;4500;D;Z04;L639Q;5560000001;Exempelbolaget AB;;;
```

Rad 2–3: mätarbyte 2027-02-15 ger två rader, första utan FrånDatum, andra utan TillDatum. Rad 4: oförändrad hela perioden, båda datum tomma.

### AI2 – AI-lista DDQ → nät

Fil `AI_11111_22222_20270201_20270301_202703031200.csv`. Nätet står i H02 trots att Gridex sänder; D12–D17 tomma:

```
AI;22222;Exempelnät AB;11111;Exempel Elhandel AB;202703031200;;20270201;20270301;Ver20140401;
TES;735999000000000013;9;;;;;Exempelgatan 1;11122;Exempelstad;44444;;;;;;;5560000001;Exempelbolaget AB;;;
TES;735999000000000037;9;;;;;;;;44444;;;;;;;5560000001;Exempelbolaget AB;20270210;;
```

### AI3 – samma huvud med tillåten utfyllnad

```
AI;22222;Exempelnät AB;11111;Exempel Elhandel AB;202703021015;;20270201;20270301;Ver20140401;;;;;;;;;;;;
```

(21 semikolon, sista elva fälten tomma.)

### BI1 – BI-lista nät → DDQ, byte av nätavräkningsområde och anläggnings-id

Fil `BI_22222_11111_20270401_202703101400.csv`:

```
BI;22222;Exempelnät AB;11111;Exempel Elhandel AB;202703101400;20270401;;;Ver20140401;
TES;735999000000000013;9;TET;735999000000000044;9;;;;;;;;;;;;;;;;
```

### N1 – negativt exempel och utfall

```
AI;22222;Exempelnät AB;11111;Exempel Elhandel AB;202703021015;;20270201;20270301;Ver20140401;
TES;735999000000000013;9;;;;;Exempelgatan 1;11122;Exempelstad;44444;M100001;Z01;12000;M;Z31;L639Q;5560000001;Exempelbolaget AB;;;
TES;735999000000000020;9;;;;;Provvägen 2;11133;Exempelstad;44444;M200001;Z32;4500;D;Z04;L639Q;5560000001;Exempelbolaget AB;;
```

* Rad 2: D13 = `Z01` och D16 = `Z31` – koderna har bytt plats. Gridex avstämningsrapport: "Rad 2, anläggning 735999000000000013: Avräkningsmetod Z01 ogiltig (tillåtet Z31, Z32); Mätmetod Z31 ogiltig (tillåtet Z01, Z02, Z04)" (AIBI15-DIR02).
* Rad 3: 20 semikolon – avslutande avgränsare saknas. Raden avvisas: "Rad 3: 21 fält och avslutande semikolon krävs" (AIBI15-F04).
* Inget svar sänds till nätet. Handläggaren kontaktar nätet på överenskommen väg.

---

## 8. Öppna frågor och beslut

Status följer [BESLUT.md](BESLUT.md).

| # | Fråga | Tills vidare | Hänvisning |
|---|---|---|---|
| 1 | Kvitteras AI-listan? | Enligt källa (Svk39): nej; ingen CONTRL, APERAK eller annan extern kvittens sänds eller väntas; bara intern mottagningsbekräftelse | Svk39, Q-D-04 |
| 2 | Bytekodning, BOM, radslut, semikolon eller radbrytning i data | Gridex: ISO 8859-1, ingen BOM, CRLF, ingen citering; värde med `;`/radbrytning stoppas för manuell hantering; verifieras per motpart | FS-07 |
| 3 | BI till energitjänsteföretag | Tas emot bara efter verifierad mottagarprofil och avgränsat till behöriga punkter | ST-03 |
| 4 | Gridex parser stoppar i dag tillåten huvudutfyllnad | Ska godtas enligt AI §3; rättas i koden | AIBI15-F02, AIBI15-BI06 |
| 5 | Gridex parser godtar i dag koder i fel fält, tomma R-fält och ofullständiga BI-par | Ska ge avvikelse enligt kapitel 6; rättas i koden | AIBI15-DIR02, -REQ*, -BI02–BI04 |
| 6 | Gallring av råfil | Kasseras efter avstämning; avstämningsbeslut sparas | GA7-06; Svk39, J2 |
