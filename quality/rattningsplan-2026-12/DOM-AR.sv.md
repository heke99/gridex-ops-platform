# Spår AR: sidan Ärenden

## Vad som är byggt
- Sidan /admin/arenden med flikarna Behöver åtgärd, Pågår, Väntar på svar och Arkiv (lösta), med antal. Filter på typ, kund eller sökord, nätägare och datum, och bolag för superadmin. Filtret ligger i adressen. Databasen räknar och delar upp i sidor.
- Ingen ny ärendetabell. Listan läser arbetsköns tabeller genom `gridex_case_overview_v1`, som körs med läsarens egna rättigheter. Radreglerna, skyddade kunder och bolagsgränsen gäller alltså som i dag.
- Arkivet får tid och person automatiskt när ett ärende går till löst. Det sparas i ett litet kvitto, `gridex_case_overview.resolutions`. För äldre ärenden används bara tider som redan finns. Annars står det "tid saknas" och "Inte sparat vem".
- Samma lista finns på kundkortet under Ärenden & historik.
- Raden visar vad det gäller, kund, läge, nästa steg, vem som gör det, senast ändrad och länk. Text med tekniska koder ersätts av en allmän text. Superadmin har koderna i en hopfälld del.
- Bolagsärenden utan kund visas. Går en källa inte att läsa visas resten, och sidan namnger det som saknas.
- Registreringspunkten är `lib/cases/caseSources.ts`. Spår E:s mätvärden via mejl är kopplade där och ersätter raderna för samma begäran.
- Menyn har en rad, Ärenden, i stället för Arbetskö, Supportärenden, Uppgiftsbegäran och Anläggningsuppgifter. De gamla sidorna och adresserna finns kvar och nås från sidan. Behörigheterna är oförändrade.

## Kontrollsumma
`20270120679900_case_overview.sql`: sha256 7e5c19a42746a3788f5b0227025a1b44f4dbb236a9d3cd9c4e9ee815f8418114

## VÄNTAR A
`__tests__/helpers/rpcCompanyCases.ts` är låst av A. Lägg till `import { ARENDEN_CASES } from './rpcCompanyCasesArenden'` och `...ARENDEN_CASES,` först i CASES. Utan raden saknar bolagsprovet av alla databasfunktioner rätt värden för den nya funktionen.

## VÄNTAR E
- Migreringen 20270120679850 skapar radregler med text som byggs vid körning. `company-rls-using-true-ratchet` godtar inte det.
- `ediel-r443-protected-read-guard`: den nya läsningen i `lib/metering/mailRequest/cases.ts` är inte inlagd i `__tests__/fixtures/protected-customer-reads.json`. Provet kan också kräva att schemat exporteras, eftersom tabellen metering_request_cases inte finns i schemafilen.
- Kommunikationsfliken på kundkortet visar också E:s lista över mätvärdesärenden. Den kan tas bort när fliken Ärenden finns.

## Att veta
- Radreglerna på uppgifter, händelser och automatiska steg prövar bolaget för varje rad (`gridex_can_read_company`). I provdatabasen tog 2 505 öppna uppgifter 4,7 s, varav 4,4 s var radregeln. Arbetskön har samma kostnad. Radreglerna är inte ändrade. Snabbare blir det om bolaget prövas en gång per fråga, men det är en egen ändring av bolagsgränsen.
- Den som inte får läsa kommunikation ser en skickad begäran som Väntar på svar, utan kontroll av processbeslutet.
- Saknade uppgifter (customer_blockers) kan bara läsas av servern enligt dagens radregel och syns därför inte, precis som i arbetskön.
- Energidelning, granskningar av regler och andra egna arbetssidor ingår inte i listan.
- `page.part-1.tsx`, `page.part-4.tsx` och `navigation.ts` var låsta av V. De är ändrade här eftersom uppdraget kräver det och grenen bygger på V.
