# 47. Tid för 817 prov

Körningen [Measure 817 cases on four clean databases](https://github.com/heke99/gridex-ops-platform/actions/workflows/ci-four-measure.yml) gäller arbetsgrenen. Den mäter de 60 filerna i den ordinarie listan. Andra kontroller i GitHub fortsätter som tidigare.

| Grupp | Filer | Prov |
| --- | ---: | ---: |
| 1 | 13 | 282 |
| 2 | 15 | 159 |
| 3 | 16 | 110 |
| 4 | 16 | 266 |
| Totalt | 60 | 817 |

Varje grupp bygger en egen lokal databas från början. Grupp 2 kör fem prov före webbläsaren och ett efter. Grupp 3 kontrollerar rollkatalogen först, innan ett personalprov lägger till en tillfällig bolagsansvarig utan rättigheter. På så sätt granskas alla roller som finns direkt efter att databasen byggts. Det gemensamma provet kontrollerar även att den tillfälliga personalrollen saknar granskningsrätt om den redan har skapats.

Varje grupp jämför filer, provnamn, antal och utfall med listan. Slutsteget kräver fyra kvitton med samma kodversion, körning och försök. Det räknar även unika prov så att en dubblett inte kan ersätta ett uteblivet prov. Tillfälliga filer med råa svar stannar på provmaskinen.

Läs tiden från när GitHub skapade körningen tills sista steget blev klart. Redovisa också tiden från första start om jobben fått stå i kö. Ett misslyckat eller överhoppat slutsteg ger ingen godkänd tid. Mätningen ersätter inte granskning inför drift.
