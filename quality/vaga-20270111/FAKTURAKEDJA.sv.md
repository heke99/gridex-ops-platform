# 77. Från mätvärde till kredit och nytt utkast

Provet i `r4456-invoice-correction-chain.test.ts` använder en lokal databas. Varje bolag börjar med 100 kWh till 1 kr/kWh före moms. Första utkastet ska visa 100 kr plus 25 kr moms. Helkrediten ska återföra samtliga 125 kr. Följande belopp är handräknade i kronor.

| Elområde | Mätserie efter rättelse, kWh | Före moms | Moms | Nytt utkast | Skillnad |
| --- | ---: | ---: | ---: | ---: | ---: |
| SE1 | 120 | 120 | 30 | 150 | +25 |
| SE2 | 80 | 80 | 20 | 100 | −25 |
| SE3 | 130 följt av 94 | 94 | 23,50 | 117,50 | −7,50 |

I SE4 provas i stället två delkrediter. Efter 25 kr återstår 100 kr. Först när de sista 100 kr har krediterats får portalen förklara att nätbolaget har rättat mätvärdena.

Mätseriens källa och leveransens behörighet är förberedda i provet. Databasen behandlar serien och rättelsen. Prisberäkningen skapar utkastet. Utfärdande och fakturarad simuleras lokalt. Inget skickas till kund eller fakturapartner.

## Vad underlaget inte visar

- Provkommun och nätområde identifierar anläggningen. Elområdet följer med till prisunderlaget. Den undersökta elhandelsberäkningen innehåller ingen kommunberoende energiskatt. Beloppen ovan är enbart elhandel med moms. De visar inget om nätägarens skatteuttag.
- Portalen har statusen Förfallen och förklarar en styrkt kredit. Ingen särskild betalningspåminnelse har kunnat verifieras i den här kedjan.
