# Spår D: analys, prognos, priser, mätvärden och svep

Bas: main `afa164973`. Migreringar: 20270120679650–679656. De är bara körda på en lokal databas med main-schemat.
Schemafil, databastyper och fingeravtryck är inte ändrade. De tas i det ordinarie exportflödet.

"Prov" är ett beteendeprov med motprov. Utfallet står sist i filen.

## Äldre fall

| Id | Dom | Vad och bevis |
|---|---|---|
| PROD-123 | RÄTTAD | Prognosens utfall räknar bara gällande förbrukningsvärden. Ersatta värden, produktion och tomma rader är borta. SQL-prov. |
| PROD-124 | RÄTTAD | Månaden läses mellan svenska midnätter, även mars och oktober. |
| PROD-326 | RÄTTAD | Månadssummor, låsta månader, listan över saknade mätvärden och prognosen har samma svenska månad (744, 743 och 745 timmar). Tidigare summor räknas om vid installationen. Inga mätvärden ändras. |
| PROD-328 | RÄTTAD | En fryst månad sparar fördelningen per elområde. Äldre frysta månader utan fördelning visar streck i stället för dagens tal. |
| PROD-329 | RÄTTAD | Mätpunktens status, mätmetod och kundtyp sparas med prognosen. Filtret läser dem. Äldre rader läser dagens uppgift. |
| PROD-95 | RÄTTAD | Alla fel stänger körningen som misslyckad. En körning som har stått i mer än sex timmar stängs vid nästa start. |
| PROD-149 | RÄTTAD | Statistiken väljer bara färdiga körningar som täcker månaden. |
| PROD-162 | RÄTTAD | Månadsjobbet för in sena mätvärden i elva äldre månader. Bara utfallet ändras. Kundantal och prognos från den tiden ligger kvar. |
| PROD-131, PROD-208 | RÄTTAD | Medel över tolv månader kräver tolv hela månader. Kortare historik delas med rätt antal månader och får låg säkerhet. |
| PROD-112 | RÄTTAD | Månadskontrollen hittar nätägarens exakta väg. En tvetydig väg går till granskning. |
| PROD-80 | RÄTTAD | Spotprisjobbet svarar med fel när ett dygn eller en prisvy misslyckas. Morgondagens priser får saknas tills de är publicerade. |
| PROD-330 | RÄTTAD | Filtervalen läses från alla mätpunkter i bolaget. Prov med 2 101 mätpunkter. |
| PROD-143 | RÄTTAD | Misslyckade nyckeltal ger en misslyckad körning. |
| PROD-144 | RÄTTAD | Avvikelsen stängs först när prognosraden är sparad. |
| PROD-209 | RÄTTAD | Årsuppgift utan förbrukningsprofil får säkerhet 50 i stället för 70 och en egen anmärkning. |
| PROD-331 | RÄTTAD | Snittsäkerheten vägs med antalet prognoser per elområde. |
| PROD-81 | RÄTTAD | Prisernas färskhet prövas mot svensk dag. SQL-prov kl. 00.30. |
| PROD-65 | VÄNTAR releaseflödet | Felet finns. Sändspärrarna läser kvittot med status "verified" och skulle stängas om statusen byttes. Rätt lösning är att releaseflödet lämnar kontrollsummor för schema, typer och OpenAPI. De tas fram vid schemaexporten. |
| PROD-213 | RÄTTAD | Produktionsdomänen prövas mot samma commit efter driftsättning. Den använder den befintliga variabeln `EDIEL_RELEASE_RECEIPT_BASE_URL`. |
| E2E-01 | RÄTTAD | Ett positivt prov fanns inte. Nu går ett nytt bolag från tom databas till aktivt i ett lokalt SQL-prov. Samma övergång nekas innan underlaget är komplett. Ett upprepat kommando ändrar inget. Provet mot en körande miljö (`gridex-tenant-runtime-e2e.mjs`) prövar fortfarande bara att aktivering nekas. |
| E2E-02 | RÄTTAD | Långkörningen med k6 prövar först att staging har rätt version. Steget är detsamma som i de andra jobben. Det har inte körts mot staging. |

## Nyare fall

| Id | Dom | Vad och bevis |
|---|---|---|
| OPS-152 | RÄTTAD | Nattkontrollen läser alla profiler. Prov med 352, 1 000 och 1 001. |
| OPS-151 | MÄT FÖRST | Kräver transaktionslogg från två lika nattkörningar i drift. |
| OPS-154 | RÄTTAD | Bolagslistan slutar bara vid en tom sida. Prov med tak 250, 500, 999, 1 000 och 1 200. |
| OPS-167 | RÄTTAD | Bevakningen utgår från gällande bevis. Prov med beviset hos bolag 1, 300, 301 och 1 001. Två läsningar i stället för en per bolag. De två svepen för mätvärden i energidelning hade samma gräns på 300 bolag och är också rättade. |
| OPS-169 | RÄTTAD | Klara begäranden läses för sig med egen gräns. Spärrade kan inte dölja dem. |
| EX-09 | RÄTTAD | Samma rättning som PROD-326. |
| OPS-145 | RÄTTAD | Bara ändrade intervall skrivs. Lokalt på ett dygn, 24 omläsningar: 2 127 784 byte transaktionslogg blev 0. Prov ändrar SEK, EUR, kurs, upplösning och råunderlag var för sig. |
| OPS-070 | RÄTTAD | Prisvyerna byggs en gång per område och körning, inte en gång per dygn. |
| OPS-148 | RÄTTAD | En ny kontrolltid för samma pris flyttar giltigheten på gällande rad. Ett ändrat pris ger en ny version. Inga gamla versioner tas bort. |
| OPS-122 | RÄTTAD | Partnerns original hämtas en gång vid första arkiveringen i stället för två. |
| OPS-123 | RÄTTAD | Ett saknat original väntar 10 minuter och sedan allt längre, högst ett dygn. Andra dokument kommer fram under tiden. Ärendet står kvar som spärrat för granskning. |
| OPS-059, OPS-072, OPS-074, OPS-117, OPS-153 | MÄT FÖRST | Schema, tomma köer och dubbla kontroller. Kräver mätning i drift. Inget är ändrat. |
| OPS-149 | MÄT FÖRST | Det är inte känt vem som ställer frågorna om databasschemat. |
| OPS-071 | ÄGARBESLUT | Gallring av geodata kräver ägarens beslut och ett återläsningsprov. Inget är raderat. |
| OPS-101 | MÄT FÖRST | Det gamla grundfelet är rättat tidigare. Nya misslyckade versioner behöver följas i drift. |
| OPS-102 | RÄTTAD | Precis 250 eller 500 områden blir klart. En helt tom källa och en tom sida som säger att mer finns stoppas. |
| OPS-103 | RÄTTAD | En position som inte sparas ger ett misslyckat varv. Samma sida läses om och importen fortsätter. |
| OPS-104 | RÄTTAD | Index för pågående körningar. 3 389 körningar: 485 block och 1,19 ms blev 2 block och 0,04 ms. |
| OPS-105 | MÄT FÖRST | Ett delat uppslag skulle ge flera adresser samma kvitto. Kvittot används vidare i kundflödet. Behovet behöver mätas först. |
| EX-13 | MÄT FÖRST | Kräver mätning av hela vägen från filval till beslut. |
| OPS-135 | RÄTTAD | Nätägarregistret läses tills en tom sida kommer. Prov med tak 500 och 999. |
| OPS-136 | MÄT FÖRST | En skrivning per nätägare är kvar. Varje skrivning prövar tidigare värde. |
| OPS-017 | MÄT FÖRST | Antalet steg per punkt är oförändrat. Den nya historikfrågan är jämförd på 40 punkter med 9 504 timvärden var: 389–536 ms före och 462–557 ms efter när månaden finns i fjol, 5,0–5,2 s före och 4,9 s efter annars. |
| OPS-019 | RÄTTAD | Månaden byggs en gång. Oförändrade summor skrivs inte. 520 månadsrader: 811 528 byte transaktionslogg blev 73 224. Ombyggnad av en månad: 5,2 s blev 0,45 s. |
| OPS-020, OPS-021 | MÄT FÖRST | Portföljens och portalens beräkningar är inte ändrade i omfång. |

## Kvar efter spåret

- Exportflödet för schema, typer och fingeravtryck, efter migreringarna.
- Koden kräver migreringarna. De ska vara på plats innan koden driftsätts.
- `EDIEL_RELEASE_RECEIPT_BASE_URL` måste finnas som variabel. Annars stoppar produktionsflödet i sista steget.

## Provutfall

Före (main `afa164973` med de nya proven):

- Åtta provfiler: 46 fel, 114 godkända. Sju av felen i nätområdesimporten berodde på ofullständig testdata. Med rättad data ger de två berörda filerna 11 fel och 51 godkända. Motproven med 249, 251, 499 och 501 områden är gröna.
- SQL-provet utan migreringarna: 15 fel, 2 godkända.
- Sidproven för PROD-331 och OPS-169: 2 fel, 4 godkända. Motproven är gröna.

Efter:

- Prognos, SQL, sidor och import: 23 filer, 243 av 243 godkända.
- Bolagsgränser, nyårsnatten, mottagarkontroll och kvitton: 15 filer, 793 av 798 godkända. De fem felen fanns i `platform-analytics-receipt`. Den är rättad och ingår i raden ovan.
- Prov som använder ändrade moduler: 79 filer, 1 260 godkända, 1 överhoppat sedan tidigare och 2 fel. De två felen fanns i en attrapp i `ediel-actor-registry-grid-owner-action`. Den är rättad och har 3 av 3.
- `r4456-onb-production-journey` (E2E-01) är godkänt.
- `tsc --noEmit` och eslint: inga fel. tsc kördes före den sista attrapprättningen.

Befintliga prov är ändrade när beteendet har ändrats: svensk månad, misslyckad körning och läsning till tom sida. Nyårsprovets december är nu 744 timmar. Årssumman är densamma.

Hela provsviten är inte körd. Två regressionsskript är röda tills typfilen är exporterad: `gridex-canonical-architecture-57-point-regression` (C56) och `gridex-remaining-masterpoints-golden-path-regression`, som anropar det första. `energy-resolver-grid-owner-regression` är rött även på main.
