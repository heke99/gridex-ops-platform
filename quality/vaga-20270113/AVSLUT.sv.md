# 108. Avslut i två bolag

* [Rättelse och slutfaktura](SLUTFAKTURA.sv.md) följer två kunder med både förbrukning och produktion.
* [Energiföretagets uppsägning](../../__tests__/r4456-z18v-two-companies.test.ts) följer två uppdrag hos samma nätägare. Ett avtal upphör och en annan kund återkallar sitt tillstånd.

## En faktisk rättning i uppgiftskön

Vid uppsägningen gav det första försöket att skriva handläggarens uppgift databasfelet 23514. Uppgiften hamnade i driftkön först när programmet försökte skriva till en andra tabell. Den första tabellen, customer_data_tasks, tillåter inte dessa uppgifter enligt customer_data_tasks_type_check i migrering 20260601184500.

[Uppgiftshanteringen](../../lib/customers/dataTasks.ts) läser fortfarande båda tabellerna för att kunna återanvända en tidigare uppgift hos rätt bolag och kund. För uppsägning av tillstånd, kontroll av avslutad energidelning och annullerad tillståndsbegäran skriver den direkt i customer_operation_tasks. Ett misslyckat försök i driftkön får ingen extra skrivning i en annan tabell. Övriga uppgiftstyper behåller sitt beteende. Ingen ny databasbehörighet eller ändring av schemat behövs.

Fyra nya prov var röda före ändringen. Efteråt gick alla 60 prov igenom i customer-data-task-strict, ediel-s11-z18-utlosare och billing-history-request.

## Lokalt prov med transportjournal

PGlite har en begränsning i den djupa anropskedjan för transportjournalen. För att köra även det steget används PostgreSQL 17 lokalt. Kommandot behöver initdb och pg_ctl i sökvägen, Node 22, projektets paket och pg i den modulmapp som GRIDEX_PG_MODULES anger. Använd ett vanligt användarkonto på Linux med ledig port 54879 och utrymme i /dev/shm.

```sh
bash quality/vaga-20270113/pg17.sh
```

Skriptet skapar en tom databas på 127.0.0.1 med en tillfällig inloggning. Det gör en tillfällig kopia av provfilen med en lokal adapter till samma schema och testdata. Adaptern kontrollerar att databasen tillhör provkörningen innan den läser in schemat. Efter körningen tas kopian och databasen bort. Lagring och mejltransport simuleras även här. Inget skickas till nätägaren.
