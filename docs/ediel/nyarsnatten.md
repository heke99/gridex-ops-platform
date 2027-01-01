# Nyårsnatten från 31 december 2026 till 1 januari 2027

**Första leveranskontrollen på nyårsdagen är 00.01. December körs 01.20. Spotpriset för december låses tidigast vid nattens körning 04.35.** När mätdata eller låsta priser saknas 01.20 behöver den som följer faktureringen kontrollera resultatet på nytt. Nästa schematid för månadsjobbet är 07.20, efter provets slut.

Provet omfattar svensk tid 22.00–07.00, båda ändpunkterna inkluderade. Sverige ligger en timme före UTC. Det ger 541 minuter och 37 kontrollpunkter med en kvarts mellanrum. Av de 37 schemaraderna i `vercel.json` träffar 35 under natten, sammanlagt 4 126 anrop enligt schemat. Tiderna är planerade starter. Alla angivna utfall nedan kommer från lokala prov med syntetiska data.

## Leverans, mätvärden och pris

| Svensk tid | Kontrollerat utfall |
|---|---|
| 22.00 | Två olika bolag har var sin Z04-bekräftelse med start 1 januari. Ett tredje har registrerat utflytt med sista leveransdag 31 december och fått Z05LK. |
| 22.15 och 23.15 | Prisimporten för SE3 hittar 95 av 96 decemberkvartar för 31 december. Dagen förblir ofullständig. Importen inkluderar också den 1 januari. |
| 23.30 | Varje faktureringsbolag har 743 av 744 decembertimmar. Den sista saknas. |
| 23.56 | Sista kontrollen av leverans före årsskiftet. Två starter väntar och den gamla leveransen är under avslut. |
| 00.00 | Marknadsstarten infaller 23.00 UTC. Startprövningen godtar det verifierade klockslaget. Utan styrkt marknadsstart förblir den spärrad. |
| 00.01 | Båda bytena blir aktiva och utflytten avslutar den tredje leveransen. Källan till avslutet är rätt Z05LK. Tillstånden står kvar vid följande kontroller. |
| 00.15 | Första prisimporten efter midnatt läser 31 december på nytt. Alla 96 kvartarna finns nu. Sista decemberkvarten kostar 50 öre/kWh och första januarikvarten 75 öre/kWh. |
| 01.20 | Tre månadskörningar avser december. Underlagsmotorn hittar 743 värden per bolag och kräver granskning i alla tre fallen. Ingen faktura skapas. |
| 02.00 | Sista decembertimmen på 3,25 kWh kommer in. Ett sent värde startar ingen extra schemalagd månadskörning under provperioden. |
| 04.35 | Avräkningen låser december för SE3 med ett medelpris på 50 öre/kWh. |
| 05.50 | Månadsanalysen räknar om januari–december 2026 och tar med den sena timmen. |
| 07.00 | Fortfarande inga skapade fakturor i provet. Mätvärdesbevakningen kl. 08.00 och 09.00 svensk tid ligger utanför nattens intervall. |

### Varför decemberbeloppen skiljer sig i energiuppföljningen

Faktureringen följer svensk månad. Analysens månadsserie använder UTC enligt `20261003150000_portfolio_analytics_rollups_performance.sql`. Förbrukningen mellan 00.00 och 01.00 svensk tid den 1 december räknas därför till november i analysen. Motsvarande timme på nyårsdagen skulle hamna i december. I detta prov fanns ingen sådan januaritimme när analysen kördes.

Varje bolags mätserie för december omfattar 743 timmar med 1 kWh per timme och en timme med 3,25 kWh, totalt 746,25 kWh enligt svensk månad. UTC-serien visar 745,25 kWh i december. November innehåller även den första decembertimmens 1 kWh. Med en separat post på 1–11 kWh för respektive månad januari–november ger detta 812,25 kWh i tolv analysmånader per bolag. Jämför samma tidsintervall när du stämmer av mot fakturaunderlaget.

## Svar över helgdagar

Ett provmeddelande anger avsändartid 23.57 och tas emot 23.58. Bevakningen går varje minut även på nyårsdagen. Utan svar går normaltiden för CONTRL ut 00.01. Avsändarens trettiominutersfrist löper ut 00.27 och mottagningsklockan 00.28. För den senare kommer varningen 00.18 och den kritiska nivån 00.23. De båda yttre CONTRL-klockorna hör till samma uppgift.

De andra frister som provats har olika grunder.

- Ett fullständigt bytesunderlag 23.59 den 31 december ger den nominella T10-dagen 3 januari. T10 räknar kalenderdagar.
- Vid inflyttning 00.00 den 1 januari och nätets kännedom 00.01 prövar T08 ett Z04A-fönster 2–4 januari. För inflyttningen omfattar provet enbart tidsregeln.
- När M04 utgår från tillgänglighet 1 januari blir första arbetsdagen 4 januari. För M03 blir femte arbetsdagen efter december 11 januari. Även trettondedagen är helgdag.

## Så upprepas provet

Kör `node_modules/.bin/vitest run --maxWorkers=1 __tests__/r4456-new-year-schedule.test.ts __tests__/r4456-new-year-night.test.ts __tests__/r4456-agent-supply-chain.test.ts` med Node 22. Inga externa anslutningar behövs.

Schemaprovet anropar alla 4 126 planerade GET-funktioner i tidsordning mot en och samma lokala databas med tre bolag. Flera köer saknar arbete. I början finns priser först från den 30 december. Hälsokontrollen varnar för otillräcklig prishistorik i fyra elområden och för tre osäkra Ediel-leveranser. Efter avräkningen finns 2 976 kvartar i december i varje område. En extra hälsokontroll vid slutet av provet varnar då enbart för leveranserna. Månadskörningen slutförs för alla tre bolag utan fakturerbara underlag.

Det separata provet med sena mätvärden kör månadsförberedelse, prisimport, avräkning och månadsanalys via deras GET-funktioner mot lokal PostgreSQL i PGlite. Priserna kommer från en lokal provkälla för SE3. Mätvärdena är redan kvalificerade. Provbolagen saknar nätägaruppgift på mätpunkterna, vilket också kräver granskning i mätvärdesautomatiken. Inga nya mätvärden begärs utifrån.

För leveranser körs `advanceSupplyMarketDeadlines` vid alla 108 schematider med ett separat behörigt konto per bolag. För kvittensbevakning körs `checkAckDeadlines` 541 gånger. Dessa prov med egna underlag är fristående från schemaprovet. Inga mejl, kvittenser, fakturor eller betalningar skickas. Schemat säger inget om faktisk driftfördröjning.

## Anrop enligt vercel.json

Schemat är angivet i UTC. Första och sista träff avser svensk tid. Streck betyder att jobbet saknar träff under provperioden.

| Nr | Sökväg | Schema i UTC | Första | Sista | Antal |
|---:|---|---|---:|---:|---:|
| 1 | `/api/internal/inbound-mail/cron?environment=production` | `0-58/2 * * * *` | 22.00 | 07.00 | 271 |
| 2 | `/api/internal/inbound-mail/cron?environment=test` | `3-58/5 * * * *` | 22.03 | 06.58 | 108 |
| 3 | `/api/cron/ediel/drift-alarms?environment=production` | `6-56/10 * * * *` | 22.06 | 06.56 | 54 |
| 4 | `/api/ediel/outbox/process` | `1-59/2 * * * *` | 22.01 | 06.59 | 270 |
| 5 | `/api/internal/email/outbox/process` | `2-57/5 * * * *` | 22.02 | 06.57 | 108 |
| 6 | `/api/internal/manual-email/outbox/process` | `* * * * *` | 22.00 | 07.00 | 541 |
| 7 | `/api/internal/manual-inbound/cron?environment=production` | `* * * * *` | 22.00 | 07.00 | 541 |
| 8 | `/api/cron/pricing/spot-prices` | `15 * * * *` | 22.15 | 06.15 | 9 |
| 9 | `/api/cron/pricing/spot-settlement` | `35 3 * * *` | 04.35 | 04.35 | 1 |
| 10 | `/api/cron/ediel/actor-readiness?mode=full` | `25 2 * * *` | 03.25 | 03.25 | 1 |
| 11 | `/api/cron/ediel/actor-readiness?mode=gates` | `17 * * * *` | 22.17 | 06.17 | 9 |
| 12 | `/api/cron/ediel/ack-deadlines` | `* * * * *` | 22.00 | 07.00 | 541 |
| 13 | `/api/cron/ediel/alarm-mail` | `* * * * *` | 22.00 | 07.00 | 541 |
| 14 | `/api/cron/ediel/crl-refresh` | `* * * * *` | 22.00 | 07.00 | 541 |
| 15 | `/api/cron/ediel/crl-source-proposals` | `37 4 * * *` | 05.37 | 05.37 | 1 |
| 16 | `/api/cron/ediel/recipient-checks` | `4-59/5 * * * *` | 22.04 | 06.59 | 108 |
| 17 | `/api/cron/ediel/recipient-certificate-refresh` | `49 3 * * *` | 04.49 | 04.49 | 1 |
| 18 | `/api/internal/webhooks/dispatch` | `0-55/5 * * * *` | 22.00 | 07.00 | 109 |
| 19 | `/api/internal/customer-operations/cron` | `1-56/5 * * * *` | 22.01 | 06.56 | 108 |
| 20 | `/api/internal/system/health` | `35 2 * * *` | 03.35 | 03.35 | 1 |
| 21 | `/api/internal/platform/grid-areas/import/cron` | `2-52/10 * * * *` | 22.02 | 06.52 | 54 |
| 22 | `/api/cron/billing/monthly` | `20 */6 * * *` | 01.20 | 01.20 | 1 |
| 23 | `/api/cron/billing/invoice-export-retry` | `8-53/15 * * * *` | 22.08 | 06.53 | 36 |
| 24 | `/api/cron/billing/invoice-file-reconciliation` | `4-54/10 * * * *` | 22.04 | 06.54 | 54 |
| 25 | `/api/cron/billing/invoice-dispatch-period` | `7-57/10 * * * *` | 22.07 | 06.57 | 54 |
| 26 | `/api/cron/analytics/daily` | `45 3 * * *` | 04.45 | 04.45 | 1 |
| 27 | `/api/cron/analytics/monthly` | `50 4 1 * *` | 05.50 | 05.50 | 1 |
| 28 | `/api/cron/forecast/run` | `5 4 * * 1` | – | – | 0 |
| 29 | `/api/cron/metering/deadline` | `0 7,8 * * *` | – | – | 0 |
| 30 | `/api/cron/data-quality/scan` | `25 3 * * *` | 04.25 | 04.25 | 1 |
| 31 | `/api/cron/reconciliation/daily` | `10 5 * * *` | 06.10 | 06.10 | 1 |
| 32 | `/api/cron/reconciliation/end-to-end` | `30 5 * * *` | 06.30 | 06.30 | 1 |
| 33 | `/api/cron/gdpr/customer-data-purge` | `40 1 * * *` | 02.40 | 02.40 | 1 |
| 34 | `/api/cron/gdpr/ai-retention` | `45 1 * * *` | 02.45 | 02.45 | 1 |
| 35 | `/api/cron/gdpr/portal-retention` | `50 1 * * *` | 02.50 | 02.50 | 1 |
| 36 | `/api/cron/maintenance/test-customer-wipe-storage` | `20 3 * * *` | 04.20 | 04.20 | 1 |
| 37 | `/api/internal/tenant-provisioning/cron` | `7-57/10 * * * *` | 22.07 | 06.57 | 54 |

## Kvart för kvart

Varje rad omfattar startminuten och de följande fjorton minuterna. Sista raden omfattar bara 07.00. Jobbnumren följer tabellen ovan. Kolumnen till höger visar de jobb som körs högst en gång under natten och deras exakta svenska tider.

| Svensk tid | UTC | Antal anrop | Engångsjobb |
|---|---|---:|---|
| 22.00 | 21.00 | 113 | – |
| 22.15 | 21.15 | 116 | – |
| 22.30 | 21.30 | 113 | – |
| 22.45 | 21.45 | 114 | – |
| 23.00 | 22.00 | 113 | – |
| 23.15 | 22.15 | 116 | – |
| 23.30 | 22.30 | 113 | – |
| 23.45 | 22.45 | 114 | – |
| 00.00 | 23.00 | 113 | – |
| 00.15 | 23.15 | 116 | – |
| 00.30 | 23.30 | 113 | – |
| 00.45 | 23.45 | 114 | – |
| 01.00 | 00.00 | 113 | – |
| 01.15 | 00.15 | 117 | 01.20 nr 22 |
| 01.30 | 00.30 | 113 | – |
| 01.45 | 00.45 | 114 | – |
| 02.00 | 01.00 | 113 | – |
| 02.15 | 01.15 | 116 | – |
| 02.30 | 01.30 | 114 | 02.40 nr 33 |
| 02.45 | 01.45 | 116 | 02.45 nr 34, 02.50 nr 35 |
| 03.00 | 02.00 | 113 | – |
| 03.15 | 02.15 | 117 | 03.25 nr 10 |
| 03.30 | 02.30 | 114 | 03.35 nr 20 |
| 03.45 | 02.45 | 114 | – |
| 04.00 | 03.00 | 113 | – |
| 04.15 | 03.15 | 118 | 04.20 nr 36, 04.25 nr 30 |
| 04.30 | 03.30 | 114 | 04.35 nr 9 |
| 04.45 | 03.45 | 116 | 04.45 nr 26, 04.49 nr 17 |
| 05.00 | 04.00 | 113 | – |
| 05.15 | 04.15 | 116 | – |
| 05.30 | 04.30 | 114 | 05.37 nr 15 |
| 05.45 | 04.45 | 115 | 05.50 nr 27 |
| 06.00 | 05.00 | 114 | 06.10 nr 31 |
| 06.15 | 05.15 | 116 | – |
| 06.30 | 05.30 | 114 | 06.30 nr 32 |
| 06.45 | 05.45 | 114 | – |
| 07.00 | 06.00 | 7 | – |
