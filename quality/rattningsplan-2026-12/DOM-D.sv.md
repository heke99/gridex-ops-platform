# Spår D: analys, prognos, priser, mätvärden och svep

Bas: main `afa164973`. Migreringar: 20270120679650–679659. De är bara körda på en lokal databas med main-schemat.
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
| PROD-162 | RÄTTAD | Månadsjobbet för in sena mätvärden i elva äldre månader. Kundantal och prognos från den tiden ligger kvar. Värdet läggs på kunden som hade leveransen den dagen, inte på kunden som har punkten i dag. Samma sak gäller elområde och nätägare. Går det inte att avgöra säkert ändras inte de raderna. Bolagets total rättas alltid. SQL-prov med flyttad punkt vid installationen och för ett sent värde. |
| PROD-131, PROD-208 | RÄTTAD | Prognosen väljer i den här ordningen: samma månad i fjol om den är hel (säkerhet 95), medel av tolv hela månader (85), medel av de tre senaste hela månaderna (75), årsuppgift (70, eller 50 utan förbrukningsprofil). Sist kommer kortare eller bruten historik. Den delas med antalet hela månader och får säkerhet 50 och en anmärkning. |
| PROD-112 | RÄTTAD, AVSTÄNGD | Månadskontrollen hittar nätägarens väg i bolagets eget läge, test eller produktion. En tvetydig väg går till granskning. Avtal och fullmakt prövas innan begäran sparas. Saknas de sparas ingen begäran, och personalens massbegäran för månaden fungerar. Automatisk utsändning är avstängd för alla bolag, se Ägarbeslut. |
| OPS-056 | RÄTTAD i spår F | Den långa listan fanns i `contractMeteringResolution`, som månadskontrollen använder. Spår F läser den i grupper om 100. Månadskontrollen har ingen egen läsning med lista av mätpunkter. |
| PROD-80 | RÄTTAD | Spotprisjobbet svarar med fel när ett dygn eller en prisvy misslyckas. Ett dygn som väntar på nytt försök räknas också som fel. Samma fel larmar högst en gång per svenskt dygn (räknas i databasen) och syns sedan i svaret. Prisvyerna byggs även om ett senare dygn avbryts. Morgondagens priser får saknas tills de är publicerade. |
| PROD-330 | RÄTTAD | Filtervalen läses från alla mätpunkter i bolaget. Prov med 2 101 mätpunkter. |
| PROD-143 | RÄTTAD | Misslyckade nyckeltal ger en misslyckad körning. |
| PROD-144 | RÄTTAD | Avvikelsen stängs först när prognosraden är sparad. |
| PROD-209 | RÄTTAD | Årsuppgift utan förbrukningsprofil får säkerhet 50 i stället för 70 och en egen anmärkning. |
| PROD-331 | RÄTTAD | Snittsäkerheten vägs med antalet prognoser per elområde. |
| PROD-81 | RÄTTAD | Prisernas färskhet prövas mot svensk dag. SQL-prov kl. 00.30. |
| PROD-65 | VÄNTAR releaseflödet | Felet finns. Sändspärrarna läser kvittot med status "verified" och skulle stängas om statusen byttes. Rätt lösning är att releaseflödet lämnar kontrollsummor för schema, typer och OpenAPI. De tas fram vid schemaexporten. |
| PROD-213 | RÄTTAD i flödet | Flödet kontrollerar variabeln `EDIEL_RELEASE_RECEIPT_BASE_URL` före driftsättningen och säger var den sätts. Efter driftsättningen prövas produktionsdomänen mot samma commit. Verklig driftsättning sker i dag via Vercels koppling till GitHub, inte via det här flödet. Då körs inte kontrollen. |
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
| OPS-059, OPS-072, OPS-074 | MÄT FÖRST | Schema och tomma köer. Kräver mätning i drift. Inget är ändrat. |
| OPS-117 | BEKRÄFTAD, INTE ÄNDRAD | Gallringsjobbet gör sju databasanrop per bolag och ett gemensamt: 8, 701 och 7 001 anrop för 1, 100 och 1 000 bolag. Det görs varje dag även när inget ska gallras. Räknat lokalt. Tiden behöver mätas i drift innan anropen slås ihop. |
| OPS-153 | BEKRÄFTAD, INTE ÄNDRAD | Datakvaliteten för samma bolag och månad kontrolleras två gånger per natt: 03.25 i kvalitetsjobbet och 03.45 i dagsanalysen (tider i UTC). Räknat lokalt. Den andra kontrollen ger larmen färska uppgifter, så den tas inte bort utan mätning. |
| OPS-149 | MÄT FÖRST | Det är inte känt vem som ställer frågorna om databasschemat. |
| OPS-071 | ÄGARBESLUT | Gallring av geodata kräver ägarens beslut och ett återläsningsprov. Inget är raderat. |
| OPS-101 | MÄT FÖRST | Det gamla grundfelet är rättat tidigare. Nya misslyckade versioner behöver följas i drift. |
| OPS-102 | RÄTTAD | Precis 250 eller 500 områden blir klart. En helt tom källa och en tom sida som säger att mer finns stoppas. |
| OPS-103 | RÄTTAD | En position som inte sparas ger ett misslyckat varv. Samma sida läses om och importen fortsätter. |
| OPS-104 | RÄTTAD | Index för pågående körningar. 3 389 körningar: 485 block och 1,19 ms blev 2 block och 0,04 ms. |
| OPS-105 | MÄT FÖRST | Ett delat uppslag skulle ge flera adresser samma kvitto. Kvittot används vidare i kundflödet. Behovet behöver mätas först. |
| EX-13 | MÄT FÖRST | Granskningen av aktörsfilen bygger även de stängda avsnitten. 2 000 aktörer gav 747 808 byte XML och 5 219 497 byte HTML i 4 006 delar. Talen kommer från underlagets lokala mätning. Tiden från filval till beslut är inte mätt. |
| OPS-135 | RÄTTAD | Nätägarregistret läses tills en tom sida kommer. Prov med tak 500 och 999. |
| OPS-136 | MÄT FÖRST | Aktörsimporten kan läsa XML-filen två gånger och sparar en nätägare i taget. 101 och 501 aktörer ger 100 och 500 skrivningar. Varje skrivning prövar tidigare värde. Inget är ändrat. |
| OPS-017 | MÄT FÖRST | Antalet steg per punkt är oförändrat. Den nya historikfrågan är jämförd på 40 punkter med 9 504 timvärden var: 389–536 ms före och 462–557 ms efter när månaden finns i fjol, 5,0–5,2 s före och 4,9 s efter annars. |
| OPS-019 | RÄTTAD | Månaden byggs en gång. Oförändrade summor skrivs inte. 520 månadsrader: 811 528 byte transaktionslogg blev 73 224. Ombyggnad av en månad: 5,2 s blev 0,45 s. |
| OPS-020, OPS-021 | MÄT FÖRST | Portföljens och portalens beräkningar är inte ändrade i omfång. |

## Ägarbeslut

Månadsjobbet kan nu hitta rätt väg till nätägaren och skulle kunna skicka riktiga begäranden om mätvärden. Därför finns en inställning per bolag, `metering_request_settings.sending_enabled`. Den är av från början. Bara superadmin kan ändra den, på bolagets sida. Databasen prövar rollen och loggar ändringen.

- Av: månadsjobbet skapar uppgiften "Begär mätvärden för månaden". Ingen begäran sparas, eftersom en sparad begäran skulle spärra personalens massbegäran för samma månad. Personalens egen begäran fungerar som förut.
- På: begäran prövas, sparas och skickas.

Ingen befintlig brytare gällde detta. Namn och form följer spår E:s inställning för mejl, `metering_mail_settings.sending_enabled`.

**Ägaren behöver säga ja innan den slås på för första bolaget.**

## Installation

- Summorna räknas om i den sista migreringen, 679657, ett bolag i taget och sist. Läsning går bra under tiden.
- 679653 byter bara två ställen i `gridex_rebuild_company_analytics_month`. Den läser funktionen ur databasen och avbryter om ett ställe inte finns exakt en gång. Provad både med och utan spår T:s 20270120679555 före. De andra funktionerna som spåret ersätter ändras inte av någon annan migrering i vågen.

## Kontrollsummor för manifestet (sha256)

| Fil | Summa |
|---|---|
| 20270120679650_metering_months_stockholm.sql | `0788a7e108b48b8555feca00460d2ed86366febaec9d9b5ca82e0b90a896d3cc` |
| 20270120679651_forecast_basis.sql | `842c00af836715d9ffbdeec927bc01c9b6c43c89c19243a1b7af9994f37c5e8c` |
| 20270120679652_portfolio_zone_snapshot.sql | `af10af7a957fd1b740edd1e29f090f6f19ed4b6c0847d934e7152620ecdfe55a` |
| 20270120679653_analytics_completed_run_and_actuals.sql | `483355d89cb9826602b5d003131503634c05631a42d9e3f3dc39d92a09781636` |
| 20270120679654_price_readiness_stockholm_date.sql | `0ba2ac6c1ba013274c0f3fa848ea10db0ac892db5e747a7d588a2803786653e6` |
| 20270120679655_price_preview_same_content.sql | `49d5cf32986b0422f0228a3346904c6b2c74bd0285f6e538abb2dbdb534d5d44` |
| 20270120679656_running_import_index.sql | `073b68f4897f1436e5fa9c1aada06d6dafb202c0f3a1215d6cc5ab1dbadf690e` |
| 20270120679657_metering_months_rebuild.sql | `ece8f507a5819dcaaee54bea1d6d6791f78c417fc5c4a2fa7e2431de611cf88f` |
| 20270120679658_metering_request_sending.sql | `46ab7b78c97f799fe3ad19de76f5400bf4169dfb4fe6719166f2edcfcf31e506` |
| 20270120679659_spot_import_alarm.sql | `eec164da632569671d3cf8b27424450487b7c4298357582d0f45a5fdfebc4769` |

679650 och 679653 är ändrade sedan `373fd37ab`. 679657–679659 är nya.

## VÄNTAR på andra spår

- Spår A äger bolagssidan `app/admin/companies/[id]/page.tsx`. Inställningens ruta `MeteringRequestSettings` är klar men måste läggas in där, direkt efter `SelfBillingSettings`.
- Spår A äger undantagen i bolagsprovet. `gridex_metering_request_set_sending_v1` ska stå bland dem som kräver plattformens administratör (!). `gridex_claim_spot_import_alarm_v1` ska stå bland plattformens egna jobb där värdena stannar på formkontrollen (!). Båda är provade lokalt med de skälen.

## Kvar efter spåret

- Exportflödet för schema, typer och fingeravtryck, efter migreringarna.
- Koden kräver migreringarna. De ska vara på plats innan koden driftsätts.
- `EDIEL_RELEASE_RECEIPT_BASE_URL` måste finnas som variabel i GitHub (Settings, Secrets and variables, Actions, Variables) om produktionsflödet ska användas. Annars stoppar flödet innan något driftsätts.
- En begäran som månadsjobbet har sparat men inte kunnat skicka av annat skäl än avtal ligger kvar till nästa körning. Personalens massbegäran visar den för granskning.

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

### Andra omgången, efter granskningen

Före (`373fd37ab` med de nya proven): SQL-provet för flyttad punkt 10 fel. Månadsjobb, fullmakt, spotprislarm och driftsättning 19 fel, 457 godkända.

Efter:

- `analytics-stockholm-metering-sql`: 30 av 30, både utan och med spår T:s 20270120679555 före.
- Månadsjobb, fullmakt och nätflöde: 4 filer, 484 av 484. Provet med fullmakt kör den riktiga avtalsprövningen.
- Spotprislarm, inställningen och databasens rättigheter: 20 av 20.
- `tsc --noEmit` och eslint: inga fel.
- Nyårsnatten med spotpriser, månadskörning och årsanalys mot databasen: 5 av 5.
- Bolagsprovet är kört för de fyra ändrade eller nya funktionerna: godkänt med skälen ovan.
- `check-service-role-tenant-ratchet`: 2 334, samma som main `afa164973`. `check-ediel-service-role-company-filter`: godkänd.
- `analytics-cron-month` och `analytics-cron-company-isolation` var röda sedan första omgången. Attrapperna läste om samma sida. De är rättade.

Hela provsviten är inte körd. Två regressionsskript är röda tills typfilen är exporterad: `gridex-canonical-architecture-57-point-regression` (C56) och `gridex-remaining-masterpoints-golden-path-regression`, som anropar det första. `energy-resolver-grid-owner-regression` är rött även på main.
