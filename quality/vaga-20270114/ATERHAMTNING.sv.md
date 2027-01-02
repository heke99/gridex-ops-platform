# 110. När en tjänst är nere

Avbrotten börjar precis när det första jobbet ska starta. Tiderna är minuter från simulerad återkomst till sista kvittot eller sista lagrade värdet. De gäller den här kön och de här starttiderna. De är inte ett löfte om tömningstid i drift.

| Kö | 5 minuter | 2 timmar | 1 dygn |
| --- | ---: | ---: | ---: |
| Före databasläsning | 5 | 5 | 5 |
| Kundmejl, tjänsten saknar nyckel | 5 | 5 | 5 |
| Kundmejl, leverantören svarar 503 | 5 | 25 | Manuell avstämning |
| Ediel, spara originalet i brevlådan | 1 | 0 | 0 |
| Ediel, skicka tre svar | 3 | 0 | 0 |
| Elbörspriser, två elområden | 55 | 0 | 0 |

## Databas och kundmejl

[Provet](../../__tests__/r4456-recovery-mail.test.ts) köar fyra kundmejl med två olika bolag och tidigare godkänt första utskick. Högst två brev kan behandlas per körning. Det simulerade databasfelet 08006 uppstår innan tjänsten kan hämta nästa omgång. När anslutningen fungerar igen ska samma fyra rader få var sitt kvitto. Provet omfattar sparad kö, inte ändringar som aldrig nått databasen.

I första körningen förbrukade en saknad nyckel ett försök trots att inget anrop var möjligt. Efter fem sådana försök riskerade mejlet att falla ur automatiken. [Kön](../../lib/email/emailOutbox.ts) släpper nu låset på det oprövade kundmejlet och väntar fem minuter. Den läser om mottagare och tillstånd inför nästa försök. Ett motprov ändrar kundens adress under avbrottet. Ändringen gäller inte särskilda godkännanden för larm, inloggning, ånger, signering eller kontrollerade omskick.

Leverantörens 503 är ett annat fall. Alla anrop måste ha samma leveransnyckel per brev. Efter fem försök stannar raden. Efter ett dygn får ingen förutsätta att en tidigare begäran saknar verkan. I provet granskas den simulerade leverantörens mottagningslista separat. Först när listan visar att inget togs emot anropas den befintliga funktionen `sendTenantEmailNow` med ursprungligt id. Under de tre avbrotten var antalet anrop utan kvitto 1, 16 respektive 20. Efter det längsta avbrottet kontrollerades först 65 minuters körningar utan automatisk omsändning. Därefter fick alla fyra breven varsitt kvitto. Ett nytt manuellt anrop med samma id hämtade kvittot utan att kontakta leverantören igen. Det är en manuell avstämning i provet, inte en automatisk funktion i driften.

När leverantören redan tagit emot brevet och databasen inte kan spara kvittot lämnas det för avstämning. Provet försöker också skicka manuellt och kräver stopp.

## Ediel

[Hämtningen](../../__tests__/r4456-dependency-outages-mailbox.test.ts) provar fel vid första och sista hämtning före återkomst. En delad brevlåda ska ge ett plattformslarm. Samma mejl med tre bolag ska bli ett sparat original, tre meddelanden, en teknisk kvittens och tre affärssvar. Tiden i tabellen avser det sparade originalet. Två extra hämtningar provar att det inte blir dubletter. Tidsfristen för svar kan ha passerat under avbrottet. De längre avbrotten ger en varning om väntande svar. Avsiktligt omatchade kunder gör att affärskvitto återstår. Originalet får då varken markeras läst eller arkiveras.

[Utkorgen](../../__tests__/r4456-outbox-unsent-retry.test.ts) får SMTP-svaret 421 vid anslutning, innan en fil kan tas emot. Tre tekniska kvittenser för två bolag väntar i samma brevlåda. Provet flyttar fram databasens väntetid till nästa tillåtna tvåminuterskörning. Vid varje nekad anslutning kontrolleras att ett omedelbart nytt försök spärras. Efter återkomst ska samma tre filer, med samma referenser, skickas i ankomstordning. Larmet ska vara löst och kön tom vid omprov. Vid fem minuter blev det tre nekade anslutningar, vid två timmar 17 och vid ett dygn 182.

## Elbörspriser

[Dygnsimporten](../../__tests__/r4456-recovery-spot.test.ts) hämtar samma dygn för SE1 och SE4 varje timme. [Tidsjobbet](../../app/api/cron/pricing/spot-prices/route.ts) använder `force: true` för både i dag och i går utan uttryckligt datum. Även efter ett dygn ingår därför det ursprungliga dygnet. För varje simulerad timme tidigareläggs enbart jobbets nästa tillåtna försök (`next_attempt_at`) en timme i provdatabasen. Ett extra omedelbart försök ska respektera väntetiden utan att fråga leverantören. Prisleverantören svarar först 503, därefter 429 med en timmes väntetid. Efter återkomst jämförs samtliga 192 kvartar med förväntat område, start, slut och pris inklusive negativa priser. Även efter en ny inläsning ska varje kvart finnas en gång och båda dygnen vara verifierade.

## Omprov

Första försöket med två timmars avbrott passerade giltighetstiden för handläggarens lokala inloggning. Den syntetiska tjänsten kunde inte förnya den. Efter ny inloggning med samma användare inför sidkontrollen klarade brevlådan både de tre avbrotten och det tidigare tolvminutersprovet.

Alla 23 berörda fall godkändes i delkörningar. De 13 mejl- och databasfallen och de tre SMTP-fallen gick igenom före avbrottet i inloggningsprovet. Efter rättningen gick de fyra hämtningarna och tre prisimporterna igenom på 148 sekunder. Lint godkändes för samtliga ändrade filer.

## Kör om lokalt

Proven använder PGlite, lokala svar och simulerad tid. Inga mejl, filer eller prisförfrågningar lämnar provmiljön.

```sh
NODE_OPTIONS="--require=$PWD/scripts/lib/unit-loopback-network-boundary.cjs" \
  node_modules/.bin/vitest run --maxWorkers=1 \
  __tests__/r4456-recovery-{mail,spot}.test.ts \
  __tests__/r4456-dependency-outages-mailbox.test.ts \
  __tests__/r4456-outbox-unsent-retry.test.ts -t 'minuter|gammal kundadress'
```
