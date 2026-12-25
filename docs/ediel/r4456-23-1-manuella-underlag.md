# 23.1 Manuell körning för ett bolag

Välj samma fakturamånad i samma webbläsare efter ett avbrott. Den sparade nyckeln hör till användaren, bolaget och månaden. Redan kvitterade mätpunkter hoppas över. När körningen är klar hämtas samma slutkvitto igen. Välj **Starta ny körning** om ändrade uppgifter ska prövas på nytt.

## Vad som sparas

- Vid första anropet sparas en arbetslista med en nyckel per mätpunkt. Både förbrukning och produktion, liksom byten av kund på samma mätpunkt, hör till samma del. En ny mätpunkt som tillkommer efter starten ingår först vid nästa nya körning.
- Den befintliga motorn prövar värden, leveransperiod, avtal och pris för varje del. Underlag och delkvitto sparas tillsammans. Ett ogiltigt låst avtalspris ger en granskningsrad för den berörda leveransperioden. Vid kundbyte på samma mätpunkt sparas den andra kundens giltiga underlag tillsammans med granskningsraden. Vid exempelvis en förlorad databasanslutning avbryts anropet och kvarvarande delar kan återupptas.
- Formuläret fortsätter med samma nyckel efter högst 25 punkter eller när 180 sekunder gått och en punkt är färdig. Svaret 202 innehåller bara antalet återstående punkter. Klienten fortsätter bara om antalet sjunker. Behörighet och vald aktör, bolag och månad kontrolleras på nytt.
- Slutkvittot bildas först när alla delar har ett kvitto med rätt avgränsning. Då tas arbetslistan bort. Delkvittona finns kvar så att överlappande försök kan återläsa redan sparade resultat. Körningen skapar inga fakturor.
- Äldre anrop utan nyckel får fortfarande ett synkront svar. Vid flera mätpunkter eller ett kundbyte på samma mätpunkt används då en intern nyckel. En sådan klient behöver skicka en egen beständig nyckel för att få samma kvitto över flera anrop. Månadsautomatiken använder sin tidigare väg.

## Lokalt prov

Kör `node_modules/.bin/vitest run --maxWorkers=1 __tests__/r4456-manual-underlay-{generation,receipts,transfer}.test.ts` i Bash. Provet av webbflödet ersätter motor och databas med testdubblar för 500 punkter. Databasprovet använder PGlite och kontrollerar bland annat bolagsgräns, aktör, avbruten körning och upprepad kvittering.

Volymprovet kräver en tom lokal PostgreSQL-kopia `c231bench` med migreringarna för 13.7f och 23.1, rollen `service_role` med BYPASSRLS och paketet `pg` tillgängligt för Node. Sätt `PGHOST` till katalogen för den lokala Unix-sockeln och kör `node_modules/.bin/vitest run --config scripts/r4456-manual-underlay-volume.config.ts`. Det syntetiska underlaget från 15.1 representerar redan kvalificerade värden. Alla skrivningar återställs. Två överlappande omstarter delar anslutning och databasförfrågningarna köas.

I novemberprovet gav en kund med kvartsvärden och en med timvärden tillsammans 3 600 värden. Den tidigare skrivningen tog 1 310 ms och omfattade 7 325 399 byte. Enskilda skrivningar tog 973 respektive 137 ms. En förlorad svarskvittens efter första skrivningen följdes av två omstarter. Databasen hade därefter två underlag, ett slutkvitto och noll fakturor. När första kundens avtal i stället hade ogiltig prisbindning fick den kunden en granskningsrad och den andra kundens underlag sparades.

Uppmätt storlek vid strömmande serialisering av 250 exemplar av vardera kundtypen var 1 831 271 566 byte för 900 000 värden. Node hade en gräns på 536 870 888 tecken för en sträng. Storleksprovet skapar aldrig en sammanhängande begäran i den storleken.

## Större databasprov

Sätt `GRIDEX_MANUAL_VOLUME_CUSTOMERS=30` för att prova en fortsättning över gränsen på 25 mätpunkter. Sätt värdet till `500` för hela november med 250 kunder med timvärden och 250 med kvartsvärden. Använd samma lokala kommando och en tom provdatabas med flera gigabyte ledigt utrymme. Tidsgränsen för själva underlagsskrivningarna är åtta sekunder per databasanrop. Laddningen av provdata får ta längre tid. Provskriptet simulerar ett borttappat svar, fortsätter tills slutkvittot kan läsas och återställer sedan transaktionen.

I ett separat lokalt prov med två PostgreSQL-anslutningar fick samma begäran vänta på föregående transaktion vid start, delkvittering och slutkvittering. Båda fick samma resultat. En begäran om avslut före sista delkvittot nekades.

## Resultat med 500 kunder

I en separat engångsdatabas med PostgreSQL 19 fick varje anrop en egen transaktion. Första svaret simulerades som förlorat. När provprocessen senare avbröts av minnesgränsen fanns 80 underlag, 80 delkvitton och inget slutkvitto. Efter omstart med samma nyckel läste motorn in de återstående 420 mätpunkterna. Provverktyget släppte då också sina sparade anropsargument mellan skrivningarna.

| Intervall | Kunder | Största skrivning i byte | Median i ms | Längsta tid i ms |
| --- | ---: | ---: | ---: | ---: |
| 60 minuter | 250 | 1 466 603 | 374,5 | 918 |
| 15 minuter | 250 | 5 859 223 | 1 187 | 2 132 |

Tiderna gäller anropen som sparar underlag med delkvitto i den lokala provmiljön. De omfattar inte förberedande läsningar. Det fanns exakt 500 underlag för 500 olika kunder, 500 delkvitton, ett slutkvitto och inga skapade fakturor. Samtliga 900 000 underlagsrader pekade på olika mätvärden med samma bolag, kund, mätpunkt, start, slut och kWh. Mätvärden, underlagsrader och underlag gav var för sig 548 999,58 kWh. Inga punkter återstod.

Efter att arbetslistan skapades justerades urvalet av perioder som slutar dagen före månadsskiftet. Alla perioder i provet var aktiva hela månaden. Gränsfallet provades separat. Det incheckade provverktyget använder återställbara transaktioner och provades med två och 30 kunder.
