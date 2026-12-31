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
- Ett nekat eller misslyckat ärende är aldrig löst. Det ligger under Behöver åtgärd tills ett nytt av samma slag finns för samma kund och anläggning. Ett avbrutet nytt försök räknas inte. Är anläggningen inte ifylld ligger ärendet kvar. Det gäller byten, uppgiftsbegäran, begäran till nätägare, anläggningsuppgifter och utskick.
- Ett nekat byte visar "Nätägaren nekade", skälet i klartext när det går att avgöra säkert, och ett konkret nästa steg.
- Det som stoppar en kund (customer_blockers) läses av servern med bolaget låst, eftersom radregeln bara släpper servern. Databasen tar bort rader för kunder som läsaren inte får se.
- Öppna ärenden för arkiverade kunder visas. Pågående inläsning av mätvärden visas. Superadmin ser också inkommande meddelanden som ska granskas.
- Sidan säger vad som inte ingår: automatiska steg som gått bra, ärenden för borttagna kunder, utskick som väntar på att skickas och, för bolaget, inkommande meddelanden som Gridex granskar.
- Lösta rader läses bara i arkivet. På övriga flikar räknas de för sig.
- "Visa alla" på kundkortet filtrerar på kundens id, så K-101 ger inte K-1010.
- Kundkortet visar mätvärdenas läge, till exempel "Mätvärden för november: 28 av 30 dagar".

## Radreglerna
`20270120679901` ändrar fem läsregler så att bolaget prövas en gång per fråga i stället för en gång per rad. Migreringen avbryts om en regel inte har den väntade texten. `case-overview-read-policies-sql.test.ts` visar att ägare, skyddsansvarig, annat bolag, superadmin och utloggad ser exakt samma rader före och efter, i alla lägen för bolag, medlemskap och inloggning.

## Kontrollsummor
- `20270120679900_case_overview.sql`: 0ae25b3050503e28ae0a2e53170831219891ad53757881bc5b8187e7b20c00b5
- `20270120679901_case_read_policies_once_per_query.sql`: 4b9c57c46dc43d20cee00be962955d190d64a1839b4644eede43c739037c082c
- `20270120679902_customer_metering_days.sql`: ef757239b721464d3b0d23e74637616ac80c26c48b38396d9305605dc59d7bae

## VÄNTAR A
`__tests__/helpers/rpcCompanyCases.ts` är låst av A. Lägg till `import { ARENDEN_CASES } from './rpcCompanyCasesArenden'` och `...ARENDEN_CASES,` först i CASES. Utan raden saknar bolagsprovet av alla databasfunktioner rätt värden för de nya funktionerna.

## Att veta
- Den som inte får läsa kommunikation ser en skickad begäran som Väntar på svar, utan kontroll av processbeslutet.
- Energidelning, granskningar av regler och andra egna arbetssidor ingår inte i listan.
- Mejlärenden läses fortfarande i sin helhet av servern, för att ett löst mejlärende ska kunna dölja begäran det gäller. Till databasen skickas bara det fliken behöver.
- `page.part-1.tsx`, `page.part-4.tsx` och `navigation.ts` var låsta av V. De är ändrade här eftersom uppdraget kräver det och grenen bygger på V.

## Tillägg: skyddade kunder och slutfakturans varning

- Fel: en medarbetare utan rätt till skyddade kunder kunde läsa kvittoraden för en sådan kunds ärende (id, tid och vem som löste det, inget namn). Nu följer kvittot samma läsregel som ärendet.
- Räknare, nätägare, sökning, filter och arkiv ger samma svar som om kunden inte fanns. Provat i `case-overview-sql`.
- Svepningen i `ediel-r443-protected-catalogue` provar varje läsbar tabell. Ingen annan kvittotabell var öppen.
- Varningen 7 dagar före sista dagen för slutfakturan läses från `lib/admin/supplyEndTaskReview.ts`. Spärrens gräns är oförändrad.
- Hinder läses bara av servern. Hindrets kund sparas därför på kvittot och prövas med samma regel som tabellens egen spärr. Den följer med när kunder slås ihop. Tabellen är fortfarande stängd för inloggade.
