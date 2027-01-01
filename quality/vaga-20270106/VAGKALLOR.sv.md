# Aktörsregistret – 300 vägar på en gång

Aktörssidan läser nu källorna för upp till 300 vägar i ett anrop. Större listor läses en grupp i taget. Samma läsning används när en leverantör kopplas till kundregistret och vid val av registrerad väg för en kundförfrågan. Ett ensamt id använder den tidigare funktionen.

Den nya läsningen är bara tillgänglig för tjänsten. Hela frågan ser samma databasbild. Den jämför filen och dess normalisering en gång per berörd fil och kräver en enda exakt träff för varje registerpost. Den behåller kontrollen av aktör, marknad, identitet, väg, giltighet, aktuell källa och båda kontrollsummorna. Den tidigare låsta prövningen vid sändning är kvar.

## Lokalt prov

Vi läste 300 syntetiska vägar med olika aktörer i samma importfil, både el och gas. Första körningen i PGlite tog 3 436 ms för 300 enskilda funktionsanrop och 1 443 ms för en gemensam fråga. Alla 300 svar stämde överens. Vi kontrollerade även ordning, dubbletter, spärrade vägar, ändrade filer, saknade källor och utgångna identifierare. Listfrågan tog inga skrivblockerande lås på aktörerna, vägarna eller identifierarna.

I ett omprov med samma provdata läste vi först in en lokal kopia av den tomma databasen och uppdaterade frågeplanerarens statistik för de nio berörda tabellerna. Vi växlade ordning och jämförde samtliga svar i varje körning.

| Par | Först | Enskilda anrop, ms | Gemensam fråga, ms |
|---|---|---:|---:|
| 1 | Gemensam | 3 015 | 172 |
| 2 | Enskilda | 3 668 | 366 |
| 3 | Gemensam | 2 517 | 272 |
| 4 | Enskilda | 6 330 | 211 |
| **Median** | | **3 341,5** | **241,5** |

Samma jämförelse låst till en processorkärna med statistik för hela databasen gav 25 464,5 ms respektive 2 836 ms i median. Den längre körningen pågick delvis samtidigt med den andra. De stora skillnaderna visar att den delade datorns tider ska tolkas försiktigt.

Tiderna mäter SQL och svar lokalt. De enskilda anropen gjordes i samma SQL-sats så nätverkstid för 300 anrop ingår inte. Provfilen är liten jämfört med en möjlig skarp registerfil. Resultatet visar ingen fast kapacitetsgräns i drift.

## Upprepa

```bash
export NODE_OPTIONS="--require=$PWD/scripts/lib/unit-loopback-network-boundary.cjs"
node_modules/.bin/vitest run --maxWorkers=1 --reporter=verbose \
  __tests__/ediel-registry-route-sources-sql.test.ts \
  __tests__/ediel-registry-route-sources.test.ts
```
