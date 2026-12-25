# Samtidighetsprov i PostgreSQL

Kör som vanlig användare på Linux med projektets utvecklingsberoenden installerade.
Lägg PostgreSQL 17 eller senare med `initdb`, `postgres` och `pg_ctl` i PATH.
Vitest behöver också Node-modulen `pg` i version 8. Den kan ligga utanför repot.

```sh
deps=$(mktemp -d)
npm install --ignore-scripts --prefix "$deps" pg@8.23.1
NODE_PATH="$deps/node_modules" node_modules/.bin/vitest run --config scripts/r4456-concurrency.config.ts
```

Varje prov skapar ett nytt kluster i en privat katalog under /tmp.
Servern lyssnar bara på katalogens Unix-socket. Nio olika processnummer krävs,
en styrande anslutning och åtta arbetare. Provet stänger klustret och tar bort
provdata även när en kontroll misslyckas.

Samma hjälpkod som i minnesproven läser schemat och lägger in påhittade uppgifter.
PostgreSQL utför funktionsanropen och låser raderna. Tre bolag ingår i varje prov.
Provets korta låsväntan ska ge SQLSTATE `55P03`. Då gör provet om hela anropet
när den andra transaktionen är klar. Övriga fel får aldrig tolkas som låsväntan.

- **13.7d**. Åtta underlagskontroller väntar på en leveransperiod vid planerad
  utflytt. I omvänd ordning måste den som vill ändra perioden vänta. När låset
  släppts godtas slutet enligt normaltid. En timme för tidigt avvisas.
- **18.9**. Sista ogiltiga underlaget och åtta nya avstämningar delar nätområde.
  Båda låsordningarna provas. Ett öppet ärende ska täcka alla kvarvarande punkter.
  Efter sista bortfallet kontrolleras att ärendet är stängt och har en journalpost.
- **18.3**. Åtta återstarter använder samma bekräftelse. Bara en får återköa
  meddelandet. Övriga får versionskonflikt och behöver läsa om bolagets läge.
  Bara en arbetare får hämta meddelandet. Vid nästa paus lämnar åtta arbetare
  sena besked efter återstarten. Varje besked ska bli ett eget granskningsärende.

Inga meddelanden lämnar databasen. Provet använder en lokal ersättare för
tjänstens HTTP-gränssnitt och ett förutbestämt besked om regelutgåva.
Det mäter varken nätverk eller svarstider i drift.
