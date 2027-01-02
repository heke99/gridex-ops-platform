# 133 · Lokal återställning av Ediels utkorg

1. Använd en isolerad provmiljö utan driftuppgifter, transport eller schemaläggare. Kör nedan från repots rot med installerade beroenden. Provet bygger syntetiska data för tre bolag och tar säkerhetskopior med PGlite.
2. Jämför den två timmar gamla kopian med den fristående journalen. Avbryt vid saknade nummer, avvikande kontrollsumma eller oklar leverans. Motprovet visar att en blind start skulle erbjuda ett redan mottaget meddelande igen.
3. Läs in den senare sammanhängande kopian. Kontrollera transportkvitto, tidsfrister och nummerreservationer. Bara rad 3 och 4 ska tas av jobbet. Rad 1 är levererad och rad 2 har okänd leverans.
4. Återställ även kopian tagen mitt under arbetet. Vid giltigt lås ska inget nytt arbete lämnas ut. När låsen löper ut ska båda raderna spärras som `delivery_uncertain`. Kontrollera att ny körning också ger noll rader och att transportjournalen har kvar exakt ett försök.

```bash
./node_modules/.bin/vitest run __tests__/r4456-outbox-restore.test.ts --maxWorkers=1
```

Tom kö räcker inte för godkännande. Stäm av osäkra rader mot transportörens kvitto och motpartens svar innan någon fortsatt hantering. Rensa inga lås eller nummer manuellt. Provet anropar den verkliga SQL-funktionen för att hämta arbete, utan nätutskick. Det omfattar varken andra leveranskanaler eller återställning av en driftkopia.
