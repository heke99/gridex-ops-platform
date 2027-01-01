# Del 43 – vad läser de schemalagda jobben oftast?

**De tio tyngsta av 20 uppmätta läsningar gick från 5 147 712 till 720 288 lästa databassidor per dygn.** Det är 86,0 procent mindre i det lokala grundprovet. Var och en av de tio behövde mindre än hälften så många läsningar. Alla 20 gav samma svar. Den sammanlagda beräknade frågetiden för de tio gick från 64,0 till 10,2 sekunder per dygn på provmaskinen. Tiden för varje enskild fråga halverades inte alltid.

## Hur vi räknade

Utgångspunkt var `2701a2ace9b484e3df79c7413e6dc01a73bdca65`. [Schemat](../../vercel.json) har 37 poster med 10 963 starter under ett dygn som varken har veckans eller månadens extrakörning. Urvalen i provet kommer från tio poster med 9 504 starter, däribland alla fem minutjobben. Vi räknar en normal första hämtning och inga omtag. Särskilda villkor och tomma köer gör att antal verkliga frågor kan variera.

Vi mätte hur många databassidor PostgreSQL behövde besöka för att ta fram svaret. Även en sida som redan finns i minnet räknas vid varje besök. Vi tog medianen av fem varma körningar med `EXPLAIN (ANALYZE, BUFFERS, TIMING OFF)` och multiplicerade med antalet anrop enligt schemat. Detta är en rangordning av provets urval. Sällsynta jobb med stora kundmängder, extra hämtningar per kund eller hela förloppet runt en läsning kan väga mer i drift. Vi har varken läst driftdata eller anropat ett schemalagt jobb.

| Läsning | Anrop per dygn | Sidor före | Sidor efter |
| --- | ---: | ---: | ---: |
| Öppna provärenden | 1 440 | 1 015 200 | 27 360 |
| Varningar om aktörsprov | 1 440 | 997 920 | 10 080 |
| Mottagna besked | 1 440 | 532 800 | 151 200 |
| Väntande bekräftelser | 2 880 | 495 360 | 118 080 |
| Återstående historik | 1 728 | 411 264 | 36 288 |
| Bevakade återtag | 1 440 | 374 400 | 116 640 |
| Aktiva frister | 1 728 | 362 880 | 29 088 |
| Passerade frister | 1 728 | 347 328 | 52 992 |
| Svarsuppgifter | 2 880 | 334 080 | 80 640 |
| Hållna meddelanden | 1 440 | 276 480 | 97 920 |

- [Kvittensfristerna](../../lib/ediel/sla/checkAckDeadlines.ts) hämtas varje minut med högst 200 rader per lista. [Kundjobbet](../../app/api/internal/customer-operations/cron/route.ts) hämtar dessutom högst 40 var femte minut när det har en användare.
- [Aktörsproven](../../lib/ediel/sla/actorTestWatch.ts) och [återtagen](../../lib/ediel/sla/withdrawalWatch.ts) prövas varje minut. Provet räknar med att spärren för nya affärer är aktiv.
- [Larmjobbet](../../lib/ediel/operations/alarmMail.ts) går varje minut. De två läsningarna med 2 880 anrop kommer från både `covered_v1` och `alarms_v1` via `gridex_answer_alarms.open_v1`. I vissa fall mäts bara urvalet av kandidater före prövning av mottagare och leverans. För de gamla låsen i utkorgen antas fyra första arbetare.
- [Provprogrammet](cron-prov.mjs) hämtar frågorna om aktörsprov, återtag och flera larm direkt ur [databasbilden](../../supabase/schema.sql). För frågor byggda i programmet används motsvarande SQL-villkor. Övriga tio mätningar redovisas också när provet körs.

## Underlag och begränsningar

[Provuppgifterna](cron-prov.sql) ger tolv påhittade bolag och 12 000 händelser med tio minuters mellanrum. I grundprovet är öppna uppgifter och väntande utskick för aktörsprov högst tio dygn gamla. De båda körningarna jämför alla värden före och efter vid samma klockslag, inklusive ordning när frågan anger den. Lika sorteringsnycklar vid sidgränsen har inte provats. Testtabellerna har produktens kolumner och ordinarie index, men saknar verksamhetens skrivregler. Därför testas enbart läsningarna. Den ordinarie databasbilden har också tagit emot migrationen i en separat lokal transaktion som rullades tillbaka.

**Motprov med lång kö.** När öppna uppgifter och väntande utskick för aktörsprov i stället ligger kvar under hela provperioden på cirka 83 dygn ändras topp tio. De kräver tillsammans 7 585 344 → 3 466 368 sidbesök, 54,3 procent färre, med samma svar. Sex av tio når halvering var för sig. Väntande anvisningar, mottagen anvisning, svarsuppgifter och hållna meddelanden når inte dit. Mottagen anvisning tog dessutom längre tid i motprovet. Utred dessa separat om äldre öppna poster är vanliga. Den lokala provmaskinens tidsmätning är känslig för samtidig belastning.

## Så upprepar man kontrollen

Kör från projektets rot med Node 22 och installerade beroenden. Databasen skapas i minnet.

```sh
export NODE_OPTIONS=--require=$PWD/scripts/lib/unit-loopback-network-boundary.cjs
node --experimental-strip-types quality/vaga-20270108/cron-prov.mjs
node --experimental-strip-types quality/vaga-20270108/cron-prov.mjs --backlog
```

[Ändringen](../../supabase/migrations/20270120680650_cron_read_indexes.sql) lägger endast till tolv begränsade index. Frågorna och bolagsgränserna är oförändrade. Vid det lokala provet gav [förkontrollen](cron-fore.sql) och [efterkontrollen](cron-efter.sql) tolv godkända rader vardera. Ingen ändring har gjorts i drift.

Innan en eventuell installation behöver den ansvariga mäta byggtid och låstider på en kopia med rätt storlek. Vanlig indexbyggnad kan hindra skrivningar medan ändringen pågår. Nya index kostar också utrymme och arbete vid skrivning. Kontrollera frågeplanerna med den riktiga databasens förberedda frågor. Den kan välja andra index när värden inte är kända vid planeringen.
