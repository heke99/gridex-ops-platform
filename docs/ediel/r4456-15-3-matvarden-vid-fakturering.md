# När mätvärden saknas vid fakturering

## Från lucka till underlag

1. Kontrollera bolag, kund, mätpunkt, leveransperiod och upplösning. En uppmätt nolla fyller ett intervall. En uppgift om att värdet saknas lämnar luckan öppen. Kontrollera även att det är den gällande versionen av värdet.
2. För en saknad leverans granskar månadskörningen om en begäran redan finns och om tiden är inne för E73. Den kan vänta, förbereda begäran eller lämna en uppgift till handläggaren. Kontrollera kommunikationsväg och miljö innan ett nytt försök. Se `lib/metering/monthlyAutopilot.ts`.
3. Ett inkommande E66 prövas mot källmeddelandet och rätt period. Kontrollera resultatet för varje transaktion. Den sparade filen räcker inte för att visa att alla intervall kan faktureras. En uppskattning från nätföretaget behåller sin kvalitet. Den måste prövas före slutlig fakturering.
4. Om bolaget tillåter beräkning av förbrukning använder `lib/billing/consumptionEstimate.ts` i första hand motsvarande tid förra året, sedan fyra veckors historik och sist uppgift om årsförbrukning för punkten eller anläggningen. Tidigare uppskattningar och värden i karantän får inte bli ny historik. Förbrukning och nettoförbrukning prövas var för sig.
5. Behövs historik för beräkningen väljer `lib/billing/historyRequest.ts` en tillåten referensperiod. Den förbereder ett lokalt behörighetsutkast och en uppgift om kontakt med nätföretaget. Samma öppna utkast kan återanvändas. Handläggaren behöver kontrollera aktuellt uppdrag för Z13/VH. Skilj den här begäran från efterlysningen av den saknade leveransen.
6. När slutliga värden kommer körs kontrollen av täckning och faktureringsvillkor igen. Vid rättelse gäller den nya värdeversionen. Är en preliminär faktura redan låst behöver den ursprungliga fakturan och dess rader styrkas innan belopp rättas. Se `reviewLockedEstimateReconciliations` i `lib/billing/underlayEngine.ts`.

## Kvar att följa upp

- Vid manuell körning med sparat körningskvitto kan behovet av historik bli en markering i resultatet. Kontrollera att någon verkligen tagit hand om det. Ett utkast visar varken att begäran sänts eller att ett svar kommit.
- En egen beräkning utan styrkt mätkälla ger granskning. Vid delvis täckt period kan systemet starta bevakning av preliminär fakturering när kund, avtal och leverans är styrkta. Vid helt saknad leverans finns ingen motsvarande bevakning på samma väg.
- Kontrollera den öppna kontaktuppgiften när svaret kommit. I de granskade flödena finns ingen gemensam automatisk stängning som samtidigt bekräftar full täckning, gör om alla beräkningar och rättar en redan utfärdad faktura.

## Rättat i 15.3

F520 med kod 46 räknades som ett inläst värde i förhandskontrollen. Nu syns luckan för månad, timme och kvart. Noll är fortfarande ett värde. Även om en äldre importerad rad innehåller en siffra utesluts den från beräkningshistorik när källan är UTILTS och kvaliteten anger att värdet saknas. Samma sifferkod i andra importformat har inte tolkats om.
