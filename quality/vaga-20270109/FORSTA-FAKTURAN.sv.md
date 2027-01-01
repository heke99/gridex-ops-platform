# 49. Första månadsfakturan

Vi provade tre avtal med påhittade värden för november och december 2026. November hade 720 timmar och december 744. Fyra timmar i november saknade mätvärden. Utan förbrukningshistorik eller årsförbrukning kunde systemet inte uppskatta dem. Underlaget med luckor gav inget utkast.

Med en årsförbrukning på 7 200 kWh blev uppskattningen 4 kWh för luckan. De övriga 716 timmarna i november hade 1 kWh vardera. Alla tre utkast hade en rad om uppskattad förbrukning. Samtliga saknade mottagande fakturatjänst och sändningstid.

## Belopp i provet

Fast pris var 1,20 kr/kWh. Timpriset var 0,80 kr/kWh under de första 360 timmarna och 1,20 kr/kWh under de sista 360. Mixavtalet bestod av halva förbrukningen till fast pris och halva till timpris. I december var timpriset 2 kr/kWh och förbrukningen 1 kWh varje timme. Alla uppgifter ovan är före moms. Månadsavgiften var 40 kr före moms och momsen 25 procent.

Tabellen visar kronor **inklusive moms**. I december provade vi två olika besked från nätägaren. De fyra uppskattade timmarna blev antingen 0 eller 8 kWh tillsammans.

| Avtal | November | December före rättelse | December vid 0 kWh | December vid 8 kWh |
| --- | ---: | ---: | ---: | ---: |
| Timpris | 950 | 1 910 | 1 906 | 1 914 |
| Fast pris | 1 130 | 1 166 | 1 160 | 1 172 |
| Mix | 1 040 | 1 538 | 1 533 | 1 543 |

Rättelsen använde novemberpriset för just de fyra timmarna. Den tog inte ut någon ny månadsavgift. Decemberutkastet hade exakt en rättelserad för november. När samma utkast räknades om blev resultatet identiskt.

## Vad provet visar

[De tre proven](../../__tests__/first-month-three-prices.test.ts) kör beräkningen för saknade värden, pris per timme, moms, omräkning, rättelse och interna utkast i produktens kod. Vi ersatte databasens läsningar, kontroller av bolagets inställningar, externa prisuppslag och avtalskonfiguration med lokala provuppgifter. Vi förde över den uträknade skillnaden till nästa månads läsning i minnet. Ingen faktura skickades eller bokfördes. Provet omfattar inte lagring av rättelser, samtidiga körningar, verkliga avtal eller automatisk tidpunkt för uppskattning.

Kör lokalt med `NODE_OPTIONS=--require=$PWD/scripts/lib/unit-loopback-network-boundary.cjs node_modules/.bin/vitest run --maxWorkers=1 __tests__/first-month-three-prices.test.ts`.
