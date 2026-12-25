# Databastid för sex administrationssidor

Mätningen använder ett bolag med 5 000 kunder och 20 andra med 250 kunder var. Varje kund har bland annat en anläggning, en mätpunkt, en fullmakt, en uppgift, ett meddelande och en faktura. Allt är lokalt och syntetiskt.

| Sida | Före, ms | Efter, ms | Ny kontroll, ms | SQL-anrop före → efter |
| --- | ---: | ---: | ---: | ---: |
| Kundlista | 30 | 30 | 28 | 19 → 19 |
| Kundkort | 48 | 50 | 47 | 25 → 25 |
| Uppgifter | 2 709 | 150 | 161 | 12 → 14 |
| Meddelanden | 574 | 496 | 546 | 103 → 8 |
| Fakturor | 399 | 397 | 485 | 265 → 265 |
| Översikt | 4 779 | 2 528 | 2 685 | 14 → 14 |

Varje kolumn visar medianen av tre läsningar. Före avser basen `d9103e910`. Efter avser samma underlag med migrering `20270120593001` och de ändrade sidläsningarna. Den sista mätningen gjordes med ytterligare databasvillkor från `r443ProductionForm` och annan lokal provlast. Tiderna summerar SQL-körning och avkodning i PGlite i sidans serverkomponent. De omfattar inte inställning av sessionen, nätverkstid eller rendering i webbläsaren. De anger inte hur lång tid en sida tar för en användare i drift.

## Vad som ändrats

- Uppgifterna hämtas i datumordning med hjälp av ett index. Bara anläggningar, mätpunkter och fullmakter som kan påverka de visade raderna behöver läsas. Urvalen delas upp för att hålla nere längden på varje anrop.
- Meddelandelistan hämtar kvittensstatus i grupper om högst 20. Det finns också ett index för ordningen på listan. Samma databasfunktion prövar varje original och läsarens behörighet vid läsningen. Ett misslyckat uppslag ger ingen bekräftad status. I provet är de 100 senaste raderna utgående Z03-utkast.
- Översikten räknar öppna uppgifter och uppgifter som kräver åtgärd i samma läsning av synliga rader. Provbolaget har 4 000 öppna och 1 000 blockerade uppgifter.

Kör `node_modules/.bin/vitest run --reporter=verbose --silent=false --maxWorkers=1 __tests__/r4456-admin-page-workload.test.ts` med Node 22. Raderna som börjar med `SQL` visar sida, antal anrop, summerad tid i millisekunder och de mest tidskrävande läsningarna. Provet kontrollerar även en indragen behörighet och att en användare utan rätt till ett bolag inte får kvittensstatus för dess meddelanden.

I en separat lokal PostgreSQL 19-kontroll fick en samtidig skrivare vänta på läslåset tills gruppen med 20 original var färdig. Skrivaren kom sedan vidare. Många samtidiga skrivare och verkliga nätverksfördröjningar har inte mätts.
