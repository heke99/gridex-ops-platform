# SIM-65. Sparade kvartsvärden för ett dygn

De två sista jämförelserna gav tillsammans **53,9 % kortare skrivtid**. Tidsvinsten varierade mellan **44,0 % och 59,7 %** beroende på körning.

Vid det tidigare omprovet gick skrivtiden för ett dygn från **10152 till 6426 ms** i median. Det är **36,7 %** kortare tid. Den äldre mätningen på 6056 ms gjordes under andra förhållanden. Hälften av den tiden är 3028 ms. En stabil halvering i drift har inte visats.

## Första jämförelsen med 680640, 680641 och 680643

Medianen från första normaliseringen till sista sparade faktureringsbeslutet gick från **9016 till 4463 ms** för 96 kvartsvärden. Det är **50,5 %** kortare tid. Hela körningen från inkorg till färdig fil tog 11362 ms i median.

## Var tiden gick

I en separat profil av den gamla vägen tog de 96 uppslagen i `customer_contracts` mest sammanlagd svarstid i median, följda av `customer_supply_periods`. Flera uppslag pågick samtidigt så de tiderna får inte summeras till en förfluten tid. På skrivsidan tog `gridex_ingest_metering_value_atomic` mest egen tid under normaliseringen. Profilen använde `track_functions` och `pg_stat_xact_user_functions`. Två belastade profilkörningar av baskoden avbröts när ett beslut sparades separat. De ingår inte i tidsjämförelsen.

- En entydig grupp om högst 64 värden läser aktuella revisioner, leveransperiod och avtal en gång vardera. Det gav **6 läsningar i stället för 288**. Exakt radantal, identiteter och varje tidsgräns prövas. Vid olika mätpunkter, osäkra träffar eller periodbyten görs ordinarie uppslag per värde. Varje beslut prövas fortfarande i databasen under lås.
- 680640 hämtar nuvarande värden en gång per källkontroll och låter databasen återanvända frågeplaner för underlagen. 680641 återanvänder planer för leveransprövningen och kontrollen av fältnamn. Avvikelsefrågan för rader utan leveransperiod planeras bara när minst en sådan rad finns.
- 680643 återanvänder ett kontrollerat regelkvitto för samma låsta fil inom gruppen. Källrad, bolag, miljö, riktning och råinnehåll måste stämma. Ett avslag återanvänds aldrig. Fältkontrollen jämför samma 17 ursprungliga och 14 normaliserade text- och id-fält utan att omvandla hela raderna till JSON.

## Samma prov före och efter

Den 17 november är uppvärmning. Tabellen visar millisekunder. Normalisering och gruppbeslut ingår i skrivtiden som i sin tur ingår i tiden från inkorgen. Omläsning mäts separat.

| November 2026 | Skrivtid före | Skrivtid efter | Normalisering efter | Gruppbeslut efter | Inkorg före | Inkorg efter | Omläsning efter |
|---|---:|---:|---:|---:|---:|---:|---:|
| 17 | 16605 | 7974 | 4337 | 2718 | 27413 | 22048 | 1529 |
| 18 | 22695 | 4247 | 1481 | 2079 | 38816 | 11362 | 984 |
| 19 | 11401 | 4102 | 1785 | 1444 | 21915 | 10075 | 1001 |
| 20 | 9016 | 4720 | 2055 | 1973 | 16008 | 12160 | 1800 |
| 21 | 8589 | 4827 | 2389 | 1842 | 15271 | 11793 | 907 |
| 22 | 7939 | 4463 | 2140 | 1724 | 14851 | 10581 | 765 |
| **Median 18–22** | **9016** | **4463** | 2055 | 1842 | 16008 | 11362 | 984 |

Varje fil gav 96 unika kvartsvärden och 96 fakturerbara normaliserade värden med rätt bolag, kund, mätpunkt, period och 3 kWh per kvart. Samtliga sex filer lästes in igen. Inga nya mätvärden eller faktureringsbeslut skrevs och rad-id:n och kopplingar var oförändrade.

## Omprov med basen och den föreslagna versionen

På samma maskin kördes först basen, därefter en mellanvariant och sist versionen med 680640, 680641 och 680643. Mellanvarianten sparade jobbets position mer sällan. Den gav 6821 ms i median och ingår inte i förslaget. Tiderna för de fem dygnen var 6372, 7882, 6112, 6821 och 7757 ms. Det går inte att avgöra hur mycket som beror på den ändringen respektive belastningen.

Båda körningarna startade i var sin kopia av samma tomma databas. Vi använde samma provdata, programversioner, processorkärna och mätpunkter. Båda läste in hela serien om sex dygn och sex omläsningar. Belastningen på den delade datorn går inte att styra.

| November 2026 | Skrivtid före | Skrivtid efter | Normalisering efter | Gruppbeslut efter | Inkorg före | Inkorg efter | Omläsning efter |
|---|---:|---:|---:|---:|---:|---:|---:|
| 17 | 16060 | 6754 | 3096 | 2389 | 28823 | 17862 | 1612 |
| 18 | 11415 | 6444 | 2201 | 2982 | 21255 | 14886 | 1174 |
| 19 | 9489 | 6426 | 3441 | 2180 | 17778 | 14677 | 999 |
| 20 | 10152 | 6164 | 2815 | 2584 | 20515 | 12900 | 970 |
| 21 | 11086 | 6898 | 3066 | 2676 | 21326 | 16576 | 1539 |
| 22 | 9715 | 5662 | 2206 | 2445 | 17685 | 14249 | 980 |
| **Median 18–22** | 10152 | 6426 | 2815 | 2584 | 20515 | 14677 | 999 |

## Två jämförelser i olika ordning

Vi körde den nya koden från `70abe2145` och basen `029f533ee` i ordningen ny, bas, bas, ny på samma processorkärna. Samma tomma databasbild och samma prov som ovan, med 288 kontrollerade uppslag i basen och 6 med ändringen per dygn. Samtliga 24 dygn inklusive uppvärmning och 24 omläsningar klarade kontrollerna. Webbbyggen pågick delvis parallellt på den delade datorn.

| Körordning | 18 nov | 19 nov | 20 nov | 21 nov | 22 nov | Median i ms |
|---|---:|---:|---:|---:|---:|---:|
| 1. Ny | 6145 | 5531 | 6415 | 5574 | 3547 | 5574 |
| 2. Bas | 14220 | 9957 | 9506 | 11179 | 8443 | 9957 |
| 3. Bas | 13954 | 12949 | 11716 | 10812 | 9506 | 11716 |
| 4. Ny | 4810 | 4390 | 5337 | 4088 | 4716 | 4716 |

Medianen över tio uppmätta dygn per version gick från 10 995,5 till 5 073,5 ms. Räknat på den nya medianen tar en seriell skrivkö för 1 000 kunder cirka 1 h 24 min 34 s och för 10 000 kunder 14 h 05 min 35 s. Båda siffrorna avser skrivsteget.

## Om alla filer kommer samtidigt

En fil per kund, en mätpunkt per fil, ett dygn per mätpunkt. Tabellen visar tiden för en seriell kö utifrån omprovets medianer. Den är en uppskattning och tar inte hänsyn till parallella arbetare.

| Kunder | Skrivtid före | Skrivtid efter | Inkorg till klar efter |
|---:|---:|---:|---:|
| 1 000 | 2 h 49 min 12 s | 1 h 47 min 06 s | 4 h 04 min 37 s |
| 10 000 | 28 h 12 min 00 s | 17 h 51 min 00 s | 40 h 46 min 10 s |

Det här är lokal PGlite på en delad maskin. Det tidigare provet i `quality/nasta-vag-20270104/SIM-65.sv.md` gav 6056 ms på sin maskin. En mellanversion med 680640 och 680641 gav 6860 ms i median. Belastningen varierar, vilket syns mellan dygnen. Andra lokala prov delade maskinen, så ingen enskild ändrings tidsvinst går att isolera. Räkneexemplet mäter varken samtidig belastning, nätverk eller kapacitet i drift.

## Upprepa

Den första jämförelsen utgick från `4e2a5b48436cc16579ebd8037b2b0ffd422416db`. Omprovet använde E66-koden från `029f533eec574becedc6a60521e067d924500087` som bas. Samma lokala databasbild användes efter inläsning av schemat, före provdata. Båda körningarna använde Node 22.24.0, Vitest 4.1.9, PGlite 0.3.14 och en processorkärna. Basprovet använde de tidigare enskilda uppslagen och kördes före migreringarna 680640, 680641 och 680643. Uppstart, provdata och statistikinsamling före varje dygn ingår inte i tiderna. Kör fallet separat.

```bash
export NODE_OPTIONS="--require=$PWD/scripts/lib/unit-loopback-network-boundary.cjs"
GRIDEX_MEASURE_E66=1 taskset -c 0 node_modules/.bin/vitest run --maxWorkers=1 \
  __tests__/r4456-e66-steg.test.ts -t 'SIM-65 mäter' --reporter=verbose
```
