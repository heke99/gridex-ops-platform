# SIM-65. Tid för att spara E66-värden

För 96 kvartsvärden tog det i median **6056 ms** från första normaliseringen till sista sparade faktureringsbeslutet. Från att motorn läste den lokala inkorgen tills filen var klar tog det **12371 ms**. Vid omläsning förblev alla rad-id:n och kopplingar oförändrade.

## Lokalt prov

En syntetisk E66 per svenskt dygn för samma mätpunkt, 17–22 november 2026. Varje fil gav 96 ursprungliga värden och 96 normaliserade värden med rätt kund, bolag, intervall och 3 kWh per kvart. Alla 576 kvartsvärden kunde faktureras. Samma E66 lästes in igen med ett nytt mejl-id efter varje dygn. Det gav varken nya värden eller nya anrop för att normalisera eller spara faktureringsbeslut.

Tider i millisekunder. Medianen gäller de fem dygnen efter uppvärmningen.

| November | Normalisering | Gruppbeslut | Första till sista skrivning | Inkorg till klar | Omläsning |
|---|---:|---:|---:|---:|---:|
| 17 (uppvärmning) | 2484 | 1331 | 5490 | 10831 | 541 |
| 18 | 1643 | 1396 | 4503 | 8282 | 426 |
| 19 | 1587 | 1446 | 4661 | 9022 | 466 |
| 20 | 1936 | 1438 | 7591 | 12433 | 356 |
| 21 | 2635 | 2089 | 6056 | 12371 | 440 |
| 22 | 1592 | 1618 | 7396 | 13763 | 356 |
| **Median** | **1643** | **1446** | **6056** | **12371** | **426** |

- Normalisering och gruppbeslut visar den sammanlagda tiden i fyra anrop till `gridex_normalize_e66_with_customer_outcome_v1` respektive två till `gridex_commit_e66_readiness_batch_v1` per dygn. Inget enskilt beslut behövde sparas separat.
- Första till sista skrivning innefattar även läsningar och beräkningar mellan anropen. Inkorg till klar innefattar hela körningar av mottagningsmotorn och kontrollen av `phase = complete`. Tiderna överlappar och ska inte summeras.
- Den lokala REST-bryggan kör SQL i PGlite. Tiden inkluderar bryggan, transaktionerna och deras svar. Databasens start, skapande av provdata och `ANALYZE` före varje dygn ingår inte. Nätet och mejlleverans är ersatta i provet.
- Mätningen avser en serie per fil på den delade provmaskinen. Driftens svarstid och skillnaden mot den äldre koden är inte uppmätta.

## Upprepa

Utgångspunkt `2431a03164af738d16a378a7932bf9b0a1adef58` med detta mätprov. Node 22.24.0, Vitest 4.1.9 och PGlite 0.3.14. Kör bara det angivna fallet så att det har en egen databas.

```bash
export NODE_OPTIONS="--require=$PWD/scripts/lib/unit-loopback-network-boundary.cjs"
GRIDEX_MEASURE_E66=1 node_modules/.bin/vitest run --maxWorkers=1 \
  __tests__/r4456-e66-steg.test.ts -t 'SIM-65 mäter' --reporter=verbose
```

Varje mätning skrivs på en rad med `SIM-65`. Provet använder Nodes monotona klocka även när affärsdatumet är låst. Det prövar lagrade värden och omkörningen utan att göra lokala tidsgränser till ett godkännandekrav.
