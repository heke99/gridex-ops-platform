# 101. Ärenden och fakturor med tio handläggare

Alla tio fick båda sidorna inom två sekunder i det lokala omprovet. Längsta svarstid för fakturor sjönk från 6 791 till 1 045 ms och för ärenden från 2 552 till 1 205 ms.

| Omgång | Sida | Tid i ms för handläggare 1–10 | SQL-anrop totalt | Högst antal samtidiga transaktioner |
| --- | --- | --- | ---: | ---: |
| Före | Ärenden | 2 518, 1 912, 2 456, 2 358, 1 754, 1 953, 2 552, 2 480, 2 121, 2 040 | 90 | 16 |
| Efter | Ärenden | 1 029, 1 117, 954, 1 060, 1 004, 976, 1 166, 1 149, 1 183, 1 205 | 90 | 20 |
| Före | Fakturor | 6 774, 6 789, 6 707, 6 680, 6 723, 6 735, 6 714, 6 726, 6 782, 6 791 | 1 720 | 39 |
| Efter | Fakturor | 1 011, 1 020, 1 032, 1 030, 1 026, 1 023, 1 045, 1 011, 1 035, 1 003 | 166 | 16 |

Före är [första omgången av prov 93](../vaga-20270111/TIO-HANDLAGGARE.sv.md). Samma tio separata sessioner läste samma månad och bolag med 5 000 kunder. Ytterligare 20 bolag hade 250 kunder vardera. Databasen var lokal PostgreSQL 17 med högst 60 anslutningar. Tiden gäller en gemensam Node 22-process från behörighetskontroll till färdigt HTML-svar med underkomponenter. Programmodulerna var inlästa. Nätfördröjning och visning i webbläsaren ingår inte. SQL-antalet avser anrop från sidorna och utesluter sessionsinställningar och transaktionskommandon.

En ensam användare gjorde 22 anrop för fakturor mot [tidigare 172](../vaga-20270111/SKARMAR.sv.md). Tre läsningar tog 1 248, 864 och 503 ms. Ärenden krävde fortfarande nio anrop och tog 766, 340 och 263 ms. Första fakturaläsningen var långsammare än i prov 82. Maskinen delades med ett bygge under delar av ensamanvändarprovet.

I en separat mätning med loggning av frågeplaner i PostgreSQL på 9165deb32 var motsvarande maxvärden 7 175 och 2 662 ms. I ett mellanprov med samma loggning under ett bygge tog fakturorna upp till 2 446 ms och ärendena upp till 2 062 ms. Då gjorde varje handläggare fortfarande samma beräkning på 5 000 fakturaunderlag. Databasen gjorde också hela importkontrollen vid tom kö.

## Ändringar och kontroller

- Fakturasidan läser upp till 1 000 underlag och alla deras beroenden per anrop. Efter fem sidor bekräftar ett sjätte tomt svar slutet. Summor och kontroller bygger fortsatt på hela månaden. Valet av en viss kund avgränsar fortfarande första frågan till kunden.
- Pågående läsningar och beräkningar för samma bolag, månad, fakturaleverantör och miljö samordnas inom processen. Varje läsare får egna rader. När beräkningen är klar eller misslyckas tas den bort. Behörigheter, användarens granskningslänkar och åtgärder prövas för varje handläggare. Flera processer, olika månader eller läsningar som startar senare ger fler anrop.
- Ärendelistan räknar ut fliken en gång per kombination av källa och status. PostgreSQL kan återanvända klassningen av samma uppgiftstyp inom frågan. Vid tom importkö kan läsningen avslutas efter behörighetskontrollen. Varje session kör sina egna frågor med samma radregler som tidigare.
- Vid omprovet kontrollerades alla tio identiteter, sidantal, egna filer, länkanrop för rätt användare och bolag samt att inga främmande kundnummer visades. Efter tidtagningen ändrades provdata med bland annat fel, godkännande, belopp, ersatt underlag och flera utkast. En jämförelse fält för fält i samma ordning gav identiska resultat för samtliga 4 999 kvarvarande underlag.

## Upprepa

Följ [förutsättningarna för det enskilda sidprovet](../vaga-20270111/SKARMAR.sv.md). Kör från repots rot med syntetiska data och utan andra belastningsprov.

```sh
GRIDEX_SCREEN_OPERATORS=1 GRIDEX_SCREEN_BUDGET=1 bash quality/vaga-20270111/screens/run.sh
bash quality/vaga-20270111/screens/run.sh
```

Den första körningen kräver att var och en av de 20 läsningarna av ärenden och fakturor tar mindre än 2 000 ms. Den andra körningen mäter en användare.
