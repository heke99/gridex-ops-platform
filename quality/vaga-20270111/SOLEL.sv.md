# 78. Delad solel på elräkningen

Provet i `r4456-compensation-month.test.ts` räknar på ett dygn i SE3. Det finns 96 uppmätta kvartar. Inmatning och uttag är noll under 92 av dem. Återstående fyra kvartar ger följande handräknade facit. Mottagaren får hälften av inmatningen, högst sitt uttag samma kvart. Avtalet ger spotpriset minus 2 öre per kWh, lägst noll. Säljaren är momsbefriad i provet.

| Kvart | Inmatat, kWh | Uttag, kWh | Delat, kWh | Ersatt, kWh | Spot, öre/kWh | Ersättning, öre |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 2 | 1 | 1 | 1 | 52 | 50 |
| 2 | 1 | 0,5 | 0,5 | 0,5 | 2 | 0 |
| 3 | 1 | 0,5 | 0,5 | 0,5 | −10 | 0 |
| 4 | 2 | 1 | 1 | 1 | 102 | 100 |
| Summa | 6 | 3 | 3 | 3 | | 150 |

En elräkning på 12,50 kr inklusive moms ska ha en produktionsrad på −1,50 kr och 11,00 kr att betala. Fakturatexten ska förklara hur mycket som matats in, hur mycket som delats och vilket prisavdrag som gäller. Den låsta avtalsversionen ska styra även om bolagets aktuella pris har ändrats.

En saknad kvart, okänd kvalitet, ett uppskattat solvärde eller ofullständigt uttagsunderlag stoppar avräkningen. En annan elhandlare får inte använda resultatet. Provet skapar prisunderlaget med avtalets prisfunktion. Det utgår från en redan godkänd delning och en låst avtalsversion. Det simulerar mätdata, spotpriser och fakturans ingående belopp. Ingen underskrift, mätinsamling, fakturaleverans eller utbetalning görs.
