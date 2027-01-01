# Sändningslistan för nätägare

När en superadministratör öppnade listan tog databasen samma lås på certifikatbesluten som när någon skulle fatta ett beslut. Läsningen låste också vägarna och ändrade tillfälligt deras sändningstillstånd. För varje väg sökte databasen igenom hela registerfilen på nytt.

## Vad som ändrats i 680645

`ediel_grid_owner_send_review_v1` kontrollerar fortfarande tjänsteroll, isoleringsnivå och en aktiv superadministratör. Den håller kvar delade radlås på användaren och behörigheterna under kontrollen. Den tar inget ändringslås på certifikatbesluten och skriver inget i vägtabellen.

En enda fråga läser aktuell fil, vägar, behöriga mottagare och senaste beslut från samma ögonblicksbild. Den går igenom filens nätägare och vägar en gång. Vid dubbletter används första träffen i filordning för källkontrollen. Alla rader räknas vid kontrollen av tvetydiga adresser. Bedömningen av mottagarcertifikat använder samma regler som tidigare.

Det var särskilt dyrt att pröva varje mottagare mot alla nätägare. För 20 nätägare ur ett register med 350 rader gav de två meddelandetyperna sammanlagt 13 960 kontroller av andra identiteter. Nu slår databasen först upp alla möjliga träffar på aktör, Ediel-id, normaliserat namn och de två fälten för organisationsnummer. Varje nätägare räknas en gång. Därefter körs hela det tidigare villkoret, även för lokala spärrar utan aktörs-id. Fyra nya index stöder de alternativa nycklarna och ett femte stöder sökning av mottagarvägar.

Godkännandet använder fortfarande den låsta prövningen. Där kontrolleras filen, listans kontrollsumma och aktuellt underlag en gång till innan några vägar får öppnas.

## Lokalt prov

Provet använder PGlite och 350 påhittade nätägare med en PRODAT-väg och en UTILTS-väg var. PRODAT saknar mottagarcertifikat och UTILTS saknar kontrollerade spärrlistor. Tiden gäller en läsning från anrop till svar i samma databas. Inläsning av schema, provdata och migrering ingår inte. Tiderna är lokala och kan inte översättas direkt till driftmiljön.

| Mätning | Före | Efter |
| --- | ---: | ---: |
| Förfluten tid | 64 451 ms | 16 245 ms |
| Processortid | 63 062 ms | 16 183 ms |

Läsningen tog 74,8 procent kortare tid. Hela svaret var lika, inklusive samtliga 700 rader i samma ordning och listans kontrollsumma.

PGlite har en enda anslutning. Provet stoppar anrop till den gamla låsrutinen och försök att uppdatera vägtabellen. Ett separat prov i `ediel-grid-owner-send-approval.test.ts` jämför även tom lista, saknade och dubbla vägar, ändrad adress, klara och tidigare godkända vägar med den låsta prövningen. Där används styrda certifikatsvar. I det befintliga tvåsessionsprovet för PostgreSQL 17 ska en andra användare nu kunna läsa certifikatbesluten medan den första användarens transaktion är öppen. Den lokala miljön saknar PostgreSQL 17, så detta samtidighetsprov har inte körts här.

För att upprepa den stora körningen i projektroten med Node 22 och lokala beroenden används följande kommando. Det vanliga provet använder 12 nätägare.

```sh
GRIDEX_SEND_REVIEW_350=1 NODE_OPTIONS="--require=$PWD/scripts/lib/unit-loopback-network-boundary.cjs" \
  node_modules/.bin/vitest run --maxWorkers=1 __tests__/ediel-grid-owner-send-review.test.ts
```
