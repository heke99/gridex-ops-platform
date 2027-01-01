# 67. Tid och lås för schemalagda jobb

Mätningen använder alla poster i `vercel.json` på `1c50bfc10` i en tom lokal PostgreSQL 17.9 med högst 60 anslutningar. Två används för förberedelse och observation. Jobben använder resten genom en gemensam pool med en transaktion per databasbegäran. Provet kontrollerar att 20 bolag, 150 nätägare, 5 000 kunder och 5 000 leveransperioder finns. Varje bolag har 250 kunder med varsin anläggning och mätpunkt.

## Resultat

**Samtliga ordinarie tider och den verkliga toppminuten klarade gränsen. Det samlade provet är ändå underkänt.** När alla 37 jobb startade samtidigt överskred fyra jobb tio sekunder. Det var datakvalitetskontrollen (10 256 ms), dagsanalysen (13 125 ms), månadskörningen (13 535 ms) och driftlarmen (14 565 ms). Tidsgränsen gäller även detta extraprov. Mätningen avser koden i denna gren med migreringarna till och med 680691 enligt `load.test.ts`. De 221 riktade enhetsproven i 14 filer godkändes.

- Enskilt. Av 37 anrop tog 37 högst tio sekunder. Längst tid tog `cron/billing/monthly` med 5836 ms.
- Toppminut. Av 10 anrop tog 10 högst tio sekunder. Längst tid tog `cron/ediel/alarm-mail` med 472 ms.
- Alla samtidigt. Av 37 anrop tog 33 högst tio sekunder. Längst tid tog `cron/ediel/drift-alarms?environment=production` med 14565 ms.

Högst 46 databasbegäranden för jobben var aktiva samtidigt. 1461 stickprov gav sammanlagt 177 observationer av väntande lås. Samma väntan kan synas i flera stickprov. Inga dödlägen registrerades.

Utropstecknet i tabellen markerar HTTP 503 från hälsokontrollen. Båda anropen rapporterade en osäker Ediel-leverans, saknade priser för dagen och föregående dag och en för gammal prisförhandsvisning. Det första rapporterade även ett ofullständigt prisunderlag för referensperioden. Osäker e-postleverans gav en varning båda gångerna. Provet har avsiktligt kvar avbrutna leveranser och använder lokala prissvar. Övriga 82 anrop gav HTTP 200 utan rapporterade jobbfel. Inga anrop saknade stöd i provmiljön. Inga fakturor skapades och ingen meddelandeleverantör anropades.

## Så läser du tabellen

Varje kolumn visar **millisekunder / största observerade antal tagna lås på en anslutning / största observerade antal väntande lås på en anslutning**. Ett streck betyder att jobbet låg utanför toppminuten. Stickproven läser `pg_locks` med 20 ms paus mellan läsningarna. Korta lås kan därför saknas. Varje mätning gäller ett enskilt anrop. Den är ingen beräkning av en percentil.

- Enskilt anropas varje post vid dess första schematid under veckan 1–7 december 2026. Tiderna är i UTC.
- Toppminuten är 00.17 UTC, den första minut som har flest samtidiga starter. Samma grupp startas parallellt vid den tiden den 2 december.
- Alla samtidigt är ett extra belastningsprov där varje schemapost startar samtidigt den 3 december. De tidigare körningarnas kvitton ligger kvar.

| Jobb | Enskilt | Toppminut | Alla samtidigt |
| --- | ---: | ---: | ---: |
| `internal/inbound-mail/cron?environment=production` | 660 / 96 / 0 | — | 1703 / 101 / 0 |
| `internal/inbound-mail/cron?environment=test` | 95 / 75 / 0 | — | 1736 / 96 / 0 |
| `cron/ediel/drift-alarms?environment=production` | 371 / 23 / 0 | — | 14565 / 271 / 1 |
| `ediel/outbox/process` | 399 / 174 / 1 | 215 / 69 / 1 | 676 / 70 / 1 |
| `internal/email/outbox/process` | 58 / 27 / 0 | 87 / 1 / 0 | 162 / 50 / 0 |
| `internal/manual-email/outbox/process` | 59 / 19 / 0 | 30 / 1 / 0 | 340 / 17 / 0 |
| `internal/manual-inbound/cron?environment=production` | 8 / 0 / 0 | 38 / 1 / 0 | 119 / 1 / 0 |
| `cron/pricing/spot-prices` | 839 / 10 / 0 | — | 5632 / 10 / 0 |
| `cron/pricing/spot-settlement` | 3560 / 10 / 0 | — | 339 / 1 / 0 |
| `cron/ediel/actor-readiness?mode=full` | 112 / 141 / 0 | — | 3030 / 149 / 0 |
| `cron/ediel/actor-readiness?mode=gates` | 207 / 76 / 0 | 249 / 28 / 0 | 1567 / 71 / 0 |
| `cron/ediel/ack-deadlines` | 141 / 85 / 0 | 180 / 6 / 0 | 552 / 107 / 0 |
| `cron/ediel/alarm-mail` | 174 / 248 / 0 | 472 / 308 / 0 | 152 / 235 / 0 |
| `cron/ediel/crl-refresh` | 56 / 1 / 0 | 86 / 1 / 0 | 325 / 32 / 0 |
| `cron/ediel/crl-source-proposals` | 12 / 1 / 0 | — | 205 / 1 / 0 |
| `cron/ediel/recipient-checks` | 16 / 0 / 0 | — | 259 / 17 / 0 |
| `cron/ediel/recipient-certificate-refresh` | 22 / 1 / 0 | — | 329 / 23 / 0 |
| `internal/webhooks/dispatch` | 68 / 9 / 0 | — | 121 / 1 / 0 |
| `internal/customer-operations/cron` | 1880 / 193 / 0 | — | 9933 / 178 / 0 |
| `internal/system/health` | 113 / 257 / 0 ! | — | 1565 / 191 / 0 ! |
| `internal/platform/grid-areas/import/cron` | 90 / 1 / 0 | — | 978 / 8 / 0 |
| `cron/billing/monthly` | 5836 / 99 / 0 | — | 13535 / 99 / 0 |
| `cron/billing/invoice-export-retry` | 27 / 1 / 0 | — | 750 / 22 / 0 |
| `cron/billing/invoice-file-reconciliation` | 14 / 0 / 0 | — | 350 / 8 / 0 |
| `cron/billing/invoice-dispatch-period` | 9 / 0 / 0 | 29 / 1 / 0 | 142 / 0 / 0 |
| `cron/analytics/daily` | 3382 / 314 / 0 | — | 13125 / 279 / 1 |
| `cron/analytics/monthly` | 526 / 135 / 0 | — | 894 / 59 / 0 |
| `cron/forecast/run` | 2421 / 279 / 0 | — | 709 / 59 / 0 |
| `cron/metering/deadline` | 1 / 0 / 0 | — | 4 / 0 / 0 |
| `cron/data-quality/scan` | 3946 / 274 / 0 | — | 10256 / 274 / 1 |
| `cron/reconciliation/daily` | 173 / 280 / 0 | — | 2494 / 257 / 0 |
| `cron/reconciliation/end-to-end` | 175 / 149 / 0 | — | 2770 / 163 / 1 |
| `cron/gdpr/customer-data-purge` | 367 / 134 / 0 | — | 6545 / 140 / 0 |
| `cron/gdpr/ai-retention` | 48 / 1 / 0 | — | 1026 / 24 / 0 |
| `cron/gdpr/portal-retention` | 1413 / 318 / 0 | — | 8833 / 318 / 0 |
| `cron/maintenance/test-customer-wipe-storage` | 10 / 0 / 0 | — | 158 / 1 / 0 |
| `internal/tenant-provisioning/cron` | 59 / 1 / 0 | 181 / 42 / 0 | 567 / 49 / 0 |

## Ändringar som provas

Den första körningen tog 40 660 ms och 5 682 databasbegäranden för månadskörningen. Före första tillåtna efterlysning delar mätpunkterna en kontroll av samma bolag och mätperiod. För minst tre grupper om högst 50 punkter kontrolleras först hela bolagets period, för högst 250 punkter per gång. Vid träff kontrolleras varje grupp. Bara ett lyckat, tomt svar får återanvändas. Finns något mätvärde läses varje berörd mätpunkt för sig med ordinarie sidindelning. Interna utkast och tillåtna efterlysningar behåller individuell läsning.

Datakvalitetskontrollen pågick i mer än två minuter när den första körningen bröts. Migrering 680684 byter språk från SQL till PL/pgSQL i fem läsfunktioner så att databasen kan återanvända frågeplanen. Frågorna och behörigheterna är oförändrade.

Vid första omprovet tog dagsanalysen 127 256 ms, månadsanalysen 13 347 ms och datakvalitetskontrollen 42 608 ms. Två läsfunktioner för datakvalitet använder därför en generell frågeplan. Analysjobben kör högst fyra bolag parallellt och redovisar resultaten i bolagsordning. Datakvalitetens SQL-funktion stämmer redan av larmen i samma transaktion. Dagsanalysen gör därför inte samma avstämning en gång till efteråt. Lastprovet kräver ett öppet kvalitetslarm i varje bolag med saknade värden.

Priskörningen för den tomma novembermånaden tog 11 494 ms vid första omprovet. Den schemalagda importen provades först med högst två olika elområden samtidigt och behåller datumordningen inom varje område.

I nästa körning tog datakvalitetskontrollen 14 976 ms och dagsanalysen 17 124 ms. Prognosen hann inte slutföras. Utan underlag skrevs en avvikelse och alla larm stämdes av för varje enskild mätpunkt.

Migrering 680688 gäller månadsprognoser för förbrukning. För schemalagda körningar låses prognoskörningen och hela bolagets urval jämförs på nytt med databasens ordnade inventering. Först när **alla** valda punkter saknar läsbara mätvärden under de föregående tolv månaderna och prognosmånaden, och både mätpunkterna och anläggningarna saknar positiv årsförbrukning, skrivs resultaten tillsammans. Varje mätpunkt får fortfarande en egen prognosrad och en avvikelse. Annars används den ordinarie beräkningen. Larmen stäms av efter skrivningen. Migrering 680689 använder samma läsning av aktuella fynd för att stänga inaktuella larm, uppdatera enskilda larmtyper och räkna samman öppna avvikelser under bolagets lås.

Före tidtagning kontrolleras att ett annat bolags körning och ett förkortat urval avvisas, att positiv årsförbrukning på mätpunkt eller anläggning stoppar samlad skrivning och att ett mätvärde vid sommarens första historiktidpunkt i Stockholm räknas. Kontrollen kräver 250 prognosrader och 250 öppna avvikelser för ett tomt underlag, rätt antal fynd i larmsammanfattningen och stängda larm efter åtgärd. Dessa prov rullas tillbaka.

Med 680688 och 680689 tog den första fullständiga körningen 12 235 ms för prognosen, 18 440 ms för datakvalitetskontrollen, 20 805 ms för dagsanalysen och 16 507 ms för månadens prisimport. En separat `EXPLAIN ANALYZE` i en återställd transaktion för ett bolag visade 780 625 avvisade kombinationer i kontrollen mot tillfälliga fynd. Samtidigt rapporterade `pg_stat_user_functions` 5 000 anrop av kontrollen av kundkälla och 4 000 kontroller av källans existens under tre analyser av samma bolag.

Migrering 680691 ger de tillfälliga fynden ett index och uppdaterad statistik. Källans existens prövas en gång per unik kombination av typ, identitet och aktivitetskrav vid avstämningen. Vid sökning i redan lästa kundrader kontrolleras aktivitet och källa direkt med samma bolagsvillkor. Ett nytt prov kör om sökningen efter att en kund har blivit testkund. Fyra arbetare hämtar nu nästa bolag när de blir lediga. Prisimporten för skilda elområden har utökats till högst fyra i taget.

I sista körningen tog motsvarande kontroll för ett bolag 259 ms i stället för 1 458 ms. Källkontrollerna hade minskat till 1 000 respektive 2 250 anrop. Månadsjobbet gjorde 702 databasbegäranden. Priskörningen gjorde 1 556 när varje dygns tre avslutande händelser sparades tillsammans. Den lokala maskinens övriga belastning varierar. Tider från olika körningar ger därför ingen exakt jämförelse av varje enskild ändring.

## Avgränsning och omprov

De riktiga jobbens ingångar körs med provklocka och samma lokala ersättningar för nätanrop som i `__tests__/helpers/cronHarness.ts`. Provklockan styr programmet. Databasens egna tidsvillkor använder systemtid. Rollen och radskyddet sätts per transaktion. Databasbilden och utvalda nyare migreringar läses av provhjälparna. Förberedelser och inläsning av programmoduler är utanför tidtagningen. Alla tider gäller en lokal databas på minnesdisk utan synkron skrivning. Underlaget innehåller avbrutna köjobb men ingen full historik med mätvärden, fakturor eller aktiva avtal för alla kunder. Externa tjänster, verklig utskickstid och nätverksfördröjning ingår inte.

För omprov på Linux, kör från repots rot med Node 22, projektets beroenden, `openssl`, PostgreSQL 17 med `btree_gist` och `initdb` samt `pg_ctl` i sökvägen. Sätt `GRIDEX_PG_MODULES` till en absolut sökväg till en separat `node_modules` med `pg` 8.16.3 och `esbuild` 0.25.12. Kör sedan `bash quality/vaga-20270109/cron/run.sh`. Port 54893 på loopback ska vara ledig. Skriptet skapar och tar bort sin egen provdatabas. Ett jobb över tio sekunder underkänner provet.
