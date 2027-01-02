# 127 · Förlorat svar efter sparning

## Vad provet gör

Kör `GRIDEX_RESTART_SWEEP=1 npx vitest run __tests__/first-customer-followup.test.ts --maxWorkers=1` i den lokala provmiljön. Kör också `npx vitest run __tests__/restart-after-commit.test.ts` och den vanliga kundresan utan miljövariabel. Det förlängda läget återanvänder provets två elhandelsbolag, en privatkund och en företagskund. Databasen är lokal och all nätleverans är spärrad.

Vid underskrift ignoreras det första svaret efter sparning. Samma underskrift med samma nyckel måste sedan ge ett kvitto på att avtalet redan undertecknats. För följande delar startas respektive funktion om från början när en skrivning har sparats och svaret har gått förlorat.

- Mottagning av Z04 och aktivering av leveransen.
- E66-mottagning, kontroll, koppling till kunden, transaktionsbeslut och mätvärden.
- Fakturaunderlag, prissättning och fakturautkast.

Provbryggan frågar PostgreSQL om ändringar i den pågående transaktionen. Först när den är sparad får provet kasta bort svaret. Efterföljande anrop spärras tills jobbets omstart. Varje stopp identifieras av jobb, metod, sökväg utan parametrar och anropets ordningsnummer. När en tidigare skrivning vid omkörning redan är gjord, räknas även det anropet så att nästa skrivning på samma sökväg får sitt eget stopp. Upprepade försök som aldrig blir klara ger ett uttryckligt fel.

Provet kräver att stoppen faktiskt nås, att ett enda avtal får en undertecknad fullmakt, att ett byte ger en leveransperiod, att de 24 mätvärdena har 24 olika starttider och att en enda faktura med rätt belopp och volym ligger som utkast. En omkörning får hitta ett befintligt utkast. Ingen faktura ska ha skickats. Den ordinarie rättelsen och avslutningen fortsätter därefter.

## Verifieringsläge

Omstartshjälpen kördes isolerat i JavaScript med två samtidiga anrop och tre anrop i följd där tidigare sparningar hoppas över. Första fallet gav två stopp och slutfördes på tredje försöket. Andra fallet gav tre stopp och slutfördes på fjärde försöket. Orelaterade fel gick vidare och den lokala bryggan återställdes.

PostgreSQL, Vitest och hela omstartskörningen har ännu inte kunnat köras i denna miljö. Uppgiften är därför inte slutverifierad. Provet simulerar förlorade kvitton och ordnar databasförfrågningarna i följd. Ett riktigt processavbrott, andra samtidiga arbetare och flera ändringar inom samma atomiska transaktion kan inte särskiljas på det sättet. Det utgående Z03-meddelandet är förberett provunderlag. Verklig transport, partnerutskick och övriga jobb utanför den här kundresan är inte täckta.
