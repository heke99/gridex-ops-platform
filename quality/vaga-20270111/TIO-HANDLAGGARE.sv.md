# 93. Tio handläggare samtidigt

Båda provomgångarna gav 40 av 40 svar utan databasfel, renderingsfel eller dödlägen. **Fakturorna tog mellan 5,5 och 6,8 sekunder per handläggare.** Även 13 av 20 ärendeläsningar tog mer än de två sekunder som gällde i [provet med en användare](SKARMAR.sv.md). Kundlistan och kundkorten höll två sekunder för alla tio i båda omgångarna.

| Omgång | Sida | Tid i ms för handläggare 1–10 | SQL-anrop totalt | Högst antal samtidiga transaktioner |
| --- | --- | --- | ---: | ---: |
| 1 | Kundlista | 855, 990, 1 335, 1 286, 1 175, 940, 720, 1 223, 1 040, 1 092 | 190 | 25 |
| 1 | Kundkort | 741, 887, 666, 813, 834, 870, 878, 828, 866, 855 | 250 | 51 |
| 1 | Ärenden | 2 518, 1 912, 2 456, 2 358, 1 754, 1 953, 2 552, 2 480, 2 121, 2 040 | 90 | 16 |
| 1 | Fakturor | 6 774, 6 789, 6 707, 6 680, 6 723, 6 735, 6 714, 6 726, 6 782, 6 791 | 1 720 | 39 |
| 2 | Kundlista | 1 639, 1 524, 1 399, 775, 1 586, 1 164, 1 005, 1 328, 1 256, 1 725 | 190 | 23 |
| 2 | Kundkort | 742, 687, 702, 672, 745, 787, 729, 706, 767, 780 | 250 | 50 |
| 2 | Ärenden | 2 150, 2 258, 2 021, 2 195, 1 919, 1 976, 1 828, 2 047, 1 877, 2 171 | 90 | 15 |
| 2 | Fakturor | 5 541, 5 624, 5 633, 5 608, 5 611, 5 620, 5 572, 5 599, 5 587, 5 629 | 1 720 | 39 |

Fakturasidan gör 172 SQL-anrop per person. Den visar 50 underlag men hämtar hela månadens underlag, exportrader och fakturor för granskning och summering. Vid fortsatt arbete bör man mäta kostnaden för dessa läsningar och pröva om färre frågor ger samma resultat för hela månaden. Detta prov ändrar ingen sidas beteende.

## Vad som mättes

Tio olika användare med aktiva medlemskap, läsbehörigheter och egna sessionskakor öppnade en sida samtidigt. När alla fått svar gick de vidare till nästa sida. Varje handläggare öppnade sitt eget kundkort. Samma provbolag hade 5 000 kunder och lika många ärenden, mätvärden och fakturor. Ytterligare 20 bolag hade 250 kunder vardera.

Tiden går från behörighetskontroll till färdigt HTML-svar med underkomponenter i en gemensam Node 22-process. Modulerna var inlästa och användarna inloggade. Nätfördröjning och visning i webbläsaren ingår inte. Tiderna kommer från två körningar med lokal PostgreSQL 17 och ett tak på 60 anslutningar. I omprovet öppnas kundkortet utan listvyns oanvända sökparametrar efter rättad typkontroll. Tabellen räknar transaktioner medan provets databasfunktion arbetar, exklusive anslutningen för provledning. SQL-antalet utesluter sessionsinställningar och transaktionskommandon.

Varje läsning verifierar användarens identitet och att rätt datakälla anropas. Provet söker efter främmande bolags kundnummer i svaret och kontrollerar att varje kort innehåller rätt kundnummer och att fakturasidan visar 50 rader. Provet använder syntetiska data och blockerar anrop utanför den lokala datorn.

## Upprepa

Följ förutsättningarna för [det enskilda sidprovet](SKARMAR.sv.md). Kör `GRIDEX_SCREEN_OPERATORS=1 bash quality/vaga-20270111/screens/run.sh` från repots rot. Vitest väljer endast provet för tio handläggare. De fyra resultatraderna börjar med `DESK93`.
