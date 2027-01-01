# 54. Förhandsgranskning för flera bolag

Gallringen är fortsatt avstängd i det nya flödet. Inga inställningar i drift har ändrats. Det äldre jobbet följer sina tidigare inställningar när det nya valet inte används.

Förhandsgranskningen behöver både det tidigare jobbets startvillkor och det nya valet `PORTAL_RETENTION_BATCH_PREVIEW=1`. Det nya valet saknar förvärde och tvingar alltid fram provläge, även om den som startar jobbet glömt att begära ett prov. Alla prov här var lokala. Vi har varken ändrat schemat för körningar eller lagt till en väg att radera i grupp.

## Kontroll och kvitto per bolag

[Jobbet](../../app/api/cron/gdpr/portal-retention/route.ts) använder sitt vanliga lås och sin vanliga bolagslista. [Förhandsgranskningen](../../lib/gdpr/retentionPreviewBatch.ts) skickar högst 25 bolag åt gången med samma körningsnummer. [Databasen](../../supabase/migrations/20270120680655_retention_preview_batch.sql) kontrollerar att den som kör jobbet är aktiv och har accepterat medlemskapet i just det bolaget. Vanliga användare kan inte anropa funktionen. Resultatet visar vilka poster som behöver granskas. Villkoren för bevarande och spärrar i de underliggande funktionerna är oförändrade.

Varje bolag får sitt eget svar med körningsnummer, bolag, läge och resultat. Bolagets delar för inloggningar, kundåtkomst, energidelning, avvikelser, mätvärden och lagkrav är knutna till samma kontroll. Uppgifter om enskilda kunder följer inte med. Ett fel inom ett bolag ger ett felkvitto där. Övriga bolag prövas vidare. Skulle hela svaret utebli får varje berört bolag ett felkvitto. Ett kvitto med fel körningsnummer eller fel bolag godtas aldrig. Sammanfattningen i den vanliga jobbloggen innehåller körningsnummer, bolag och utfall. Ingen historik över prov sparas i kundtabellerna.

## Anrop

Det äldre provet använde sju anrop per bolag. Kontrollen av vilka konton som ska stängas innehåller redan alla kundernas steg. Vi räknar därför stegen ur samma svar och undviker att hämta listan en gång till. Avvikelser som inte tillhör ett bolag prövas separat en enda gång. Tabellen räknar anrop från jobbet efter att bolagslistan hämtats. Arbete inne i databasen och faktisk körtid i drift är inte uppmätta.

| Bolag | Tidigare antal | Nytt antal |
| ---: | ---: | ---: |
| 1 | 8 | 2 |
| 100 | 701 | 5 |
| 1 000 | 7 001 | 41 |

## Prov

[Databasprovet](../../__tests__/retention-preview-batch-sql.test.ts) använder en lokal kopia. Ett bolag som saknar medlemskap ligger mellan två tillåtna. De två tillåtna ger samma svar i grupp och var för sig. Försök med upprepat bolag och med vanlig användare stoppas. Den gamla inloggningsraden ligger kvar och inga mejl har lagts i kö.

[Återställningsprovet](aterlasning.mjs) läste in bolag A efter B i en separat kopia. Historik över inloggningar och anrop i kundportalen ingick för båda bolagen. B:s antal och hela innehåll var oförändrade även efter tre avvisade försök. Det är en avgränsad återläsning av syntetiska rader. Före eventuell skarp gallring behövs ett nytt ägarbeslut och återställningsprov för alla berörda tabeller, inklusive kopplingar och åtkomstregler.

Kör från projektets rot med Node 22.

```sh
export NODE_OPTIONS=--require=$PWD/scripts/lib/unit-loopback-network-boundary.cjs
node_modules/.bin/vitest run --maxWorkers=1 __tests__/retention-preview-batch-sql.test.ts __tests__/portal-retention-cron.test.ts
node quality/vaga-20270109/aterlasning.mjs
```

**Utfall.** Ett lokalt databasprov och 15 prov av det schemalagda jobbet gick igenom. Antalet anrop för 1, 100 och 1 000 bolag kontrollerades med simulerade svar. Provet på den fullständiga databasbilden gällde tre bolag.
