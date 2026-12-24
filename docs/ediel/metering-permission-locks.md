# Kontroll av åtkomst till mätvärden

Databasen prövar åtkomsten vid läsning. Ett dygnsskifte kan ändra statusen för rapportering senare än läsrätten upphör. Ett mätvärde kan ha flera källor. Kontrollera därför vilken roll och vilket bolag som har rätt till just den källan.

## Kontroll vid installation

1. Installera 20270120170000 och därefter 20270120170001 innan läsarna byts. Båda behövs för att spärren även ska omfatta export och månadsutfall.
2. Prova i en isolerad databas med tre syntetiska bolag. Kontrollera att en återkallelse stoppar läsning, kö, körning och hämtning i berört uppdrag. Bekräfta att en styrkt egen leverans fortfarande går att läsa.
3. Kontrollera att ett värde utan styrkt koppling i energitjänsten inte blir synligt. Utred källmeddelandet och det godkända uppdraget hos rätt bolag. Lägg aldrig till en koppling utifrån enbart anläggningsnummer.
4. Kontrollera att en rättelse bara återställer åtkomsten där uppdrag och tider fortfarande medger det. Stäm av månadsutfallet före och efter.

## Daglig bevakning

Jobbet för datakvalitet redovisar antal ändrade lås i `permissionLocks.changed` per bolag. Noll är normalt även efter en återkallelse som redan har behandlats. Databasens tid används. Körningen ändrar inga mätvärden.

Vid fel, använd bolag, spårnings-id och felkod. Kontrollera att båda migreringarna är installerade och att tjänsterollen kan anropa `gridex_refresh_metering_permission_locks_v1`. Kör om kontrollen för det berörda bolaget. Ett upprepat anrop utan nya händelser ska ge noll ändringar. Kopiera inga mätvärden till logg eller ärende.

Vid återställning, stoppa åtkomst och export som kan beröra låsta värden innan läsare eller databasfunktioner byts. Behåll spärrar, källkopplingar och logg. Återuppta läsning först när spärrarna är verifierade.
