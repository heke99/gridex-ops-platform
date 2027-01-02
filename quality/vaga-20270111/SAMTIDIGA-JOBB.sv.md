# 90. Samtidiga jobb och larm till driften

Alla 37 schemaposter höll tio sekunder vid samtidig start i två lokala omprov med samma anrop som jämförelseprovet. Längst tid tog månadsförberedelsen. På basen tog den 13 262 ms. Efter ändringen tog den 6 781 ms i första omprovet och 7 266 ms i det andra. Båda omproven inkluderar migrering 680704. I andra omprovet tog ett enskilt jobb högst 3 562 ms och de tio jobben under den mest belastade minuten tog som mest 473 ms vardera.

I ett tredje prov skrev alla 37 jobb dessutom sina schemakvitton, med båda migreringarna för larm tillämpade. Även då höll alla tio sekunder. Månadsförberedelsen tog längst tid med 7 036 ms. Ett enskilt jobb tog högst 3 651 ms. Med tio samtidigt under toppminuten tog larmkörningen längst tid, 4 144 ms. I det provet hoppar testklockan fram ett dygn mellan grupperna och flera kvitton saknas därför vid larmkontrollen. Högst 58 anslutningar användes för jobben och de återstående två för provledning och mätning.

## Vad som ändrats

Månadskörningen börjar med bolaget som väntat längst. När det bolaget är klart kan högst tre bolag åt gången arbeta vidare med egna lås, egna behörighetsbeslut och egen historik. Tidsgränsen kontrolleras före varje start. Resultaten följer den ursprungliga turordningen. Körningar utan tidsgräns fortsätter med ett bolag i taget. I ett mellanprov visade fem testfel att endast det första bolaget syntes i resultatet. Efter rättning passerade alla 131 regressionsprov och lastprovet kontrollerar nu att alla 20 olika bolag ingår i svaret. Ordinarie starttider, brytdatum och kravet på godkännande av fakturor är oförändrade.

När ett jobb har rapporterat fel eller när ett kvitto saknas fem minuter efter väntad tid använder plattformen samma kö och samma inställda driftadress som för övriga plattformslarm. Superadmin behöver ha ställt in mottagaradress och avsändarbolag. Systemet väljer ingen reservadress. Mejlet anger jobb och tid. Vid ett pågående avbrott föreslår det också nästa steg. Händelsens nyckel är bunden till jobbet och senaste lyckade start. Ett fortsatt avbrott, även ett uteblivet svar följt av flera fel, ger ingen ny avisering. Efter ett lyckat kvitto kan nästa fel larma på nytt.

Databasprovet jämför sju tidpunkter per jobb med panelen, även vid tidsomställning och månadsskifte. Ändras schemat i `vercel.json` behöver även nästa tid i `gridex_scheduled_watch.next_due_v1` uppdateras genom ny migrering. Den vanliga larmkörningen måste kunna gå för att mejl ska lämna kön. Om en körning lyckas innan larmet hinner köas behåller databasen avbrottets nyckel, jobb, tid och typ. Mejlet anger då att en senare körning lyckades. Mottagare och leveranskvitto hanteras av den ordinarie utkorgen. Vid nästa lyckade körning efter leverans tas hänvisningen till avbrottet bort.

Det första provet med två övergående avbrott före larmkontrollen gav noll av två väntade mejl. Efter tillägget i migrering 680705 fick provadressen ett mejl för vartdera avbrottet. Även en utebliven körning som hunnit återhämta sig gav ett enda mejl. Ett permanent avbrott i själva schemaläggaren eller hela mejltjänsten kräver en oberoende övervakare. Systemstatus visar fortfarande avbrottet.

## Belastning

PostgreSQL 17 lokalt med 60 anslutningar, 20 bolag, 150 nätägare, 5 000 kunder och 5 000 leveransperioder. Vid mätningarna användes som mest 53 anslutningar för jobben i de båda omproven utan schemakvitton och 58 i jämförelseprovet. Två var reserverade för provledning och mätning. Inga dödlägen, fakturor, externa anrop till leverantörer eller okända databasoperationer. Av 84 svar hade 82 status 200. Hälsokontrollen lämnade två väntade 503 för provets avsiktligt ofullständiga läge. Tiderna är enskilda mätningar. Andra processer på provdatorn påverkar dem.

| Jobb | Samtidigt före, ms | Samtidigt omprov 1, ms | Samtidigt omprov 2, ms | Enskilt omprov 2, ms | Samtidigt med kvitton, ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| `internal/inbound-mail/cron?environment=production` | 2422 | 1102 | 1779 | 431 | 1134 |
| `internal/inbound-mail/cron?environment=test` | 1214 | 886 | 1530 | 90 | 1043 |
| `cron/ediel/drift-alarms?environment=production` | 9359 | 6161 | 6669 | 266 | 6560 |
| `ediel/outbox/process` | 392 | 285 | 609 | 134 | 508 |
| `internal/email/outbox/process` | 301 | 158 | 210 | 39 | 362 |
| `internal/manual-email/outbox/process` | 242 | 234 | 325 | 26 | 413 |
| `internal/manual-inbound/cron?environment=production` | 141 | 106 | 255 | 14 | 380 |
| `cron/pricing/spot-prices` | 5484 | 3474 | 4036 | 895 | 2960 |
| `cron/pricing/spot-settlement` | 558 | 335 | 601 | 3012 | 534 |
| `cron/ediel/actor-readiness?mode=full` | 1409 | 947 | 1708 | 170 | 713 |
| `cron/ediel/actor-readiness?mode=gates` | 2505 | 878 | 1803 | 150 | 1134 |
| `cron/ediel/ack-deadlines` | 795 | 649 | 842 | 99 | 658 |
| `cron/ediel/alarm-mail` | 365 | 277 | 349 | 103 | 4159 |
| `cron/ediel/crl-refresh` | 271 | 208 | 285 | 41 | 547 |
| `cron/ediel/crl-source-proposals` | 277 | 196 | 231 | 7 | 222 |
| `cron/ediel/recipient-checks` | 695 | 366 | 854 | 49 | 689 |
| `cron/ediel/recipient-certificate-refresh` | 297 | 234 | 323 | 13 | 429 |
| `internal/webhooks/dispatch` | 202 | 114 | 254 | 26 | 202 |
| `internal/customer-operations/cron` | 7704 | 6119 | 6880 | 1770 | 6019 |
| `internal/system/health` | 430 | 334 | 1192 | 160 | 467 |
| `internal/platform/grid-areas/import/cron` | 1149 | 507 | 934 | 72 | 582 |
| `cron/billing/monthly` | 13262 | 6781 | 7266 | 3562 | 7036 |
| `cron/billing/invoice-export-retry` | 605 | 345 | 460 | 192 | 525 |
| `cron/billing/invoice-file-reconciliation` | 339 | 206 | 353 | 16 | 387 |
| `cron/billing/invoice-dispatch-period` | 194 | 137 | 272 | 43 | 200 |
| `cron/analytics/daily` | 7677 | 6011 | 6235 | 2540 | 5922 |
| `cron/analytics/monthly` | 982 | 439 | 870 | 453 | 686 |
| `cron/forecast/run` | 910 | 432 | 896 | 1271 | 687 |
| `cron/metering/deadline` | 4 | 3 | 3 | 1 | 151 |
| `cron/data-quality/scan` | 6791 | 5241 | 5561 | 2202 | 5094 |
| `cron/reconciliation/daily` | 2266 | 1253 | 1831 | 245 | 1251 |
| `cron/reconciliation/end-to-end` | 1706 | 1433 | 1773 | 257 | 1301 |
| `cron/gdpr/customer-data-purge` | 4793 | 2970 | 2946 | 986 | 3295 |
| `cron/gdpr/ai-retention` | 1397 | 622 | 1687 | 116 | 732 |
| `cron/gdpr/portal-retention` | 8016 | 6538 | 7210 | 3500 | 6943 |
| `cron/maintenance/test-customer-wipe-storage` | 377 | 219 | 350 | 13 | 523 |
| `internal/tenant-provisioning/cron` | 416 | 431 | 491 | 78 | 486 |

## Upprepa

Kör `bash quality/vaga-20270109/cron/run.sh` enligt den tidigare [provbeskrivningen](../vaga-20270109/cron/RESULTAT.sv.md). Lastprovet anropar verkliga lokala GET-hanterare med simulerad transport. Som standard används samma behöriga anrop som i jämförelseprovet. För sista kolumnen, använd `GRIDEX_CRON_RECEIPTS=1 bash quality/vaga-20270109/cron/run.sh`. Då skickar testklienten även schemaläggarens användaragent och kontrollerar att samtliga 37 jobb fått kvitto. Larmens innehåll, uteblivna kvitton och simulerad leverans provas separat i `scheduled-job-watch` och `ediel-r443-alarm-mail`. Ingen tid för en verklig e-postleverantör ingår.
