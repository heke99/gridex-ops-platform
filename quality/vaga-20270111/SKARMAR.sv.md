# 82. Tid för fyra listor med 5 000 kunder

Ett provbolag har 5 000 kunder och lika många ärenden, mätvärden och fakturor. Ytterligare 20 bolag har vardera 250 kunder. Samma provanvändare är inloggad i provbolaget vid varje mätning. Provet kontrollerar antal rader, att rätt datakälla används, att varje anrop stöds av den lokala databaskopplingen och att sidorna renderas utan fel.

Tre på varandra följande sidläsningar i millisekunder före och efter ändringen. Gränsen är 2 000 ms för **varje** läsning.

| Sida | Före | Efter | SQL-anrop före | SQL-anrop efter |
| --- | --- | --- | ---: | ---: |
| Kundlista | 458, 361, 256 | 422, 302, 250 | 19 | 19 |
| Ärenden | 1 139, 823, 848 | 1 819, 798, 755 | 9 | 9 |
| Mätvärden | 229, 233, 283 | 182, 154, 158 | 9 | 9 |
| Fakturor | 4 299, 4 140, 3 904 | 1 037, 958, 980 | 271 | 172 |

Vid första mätningen låg bara fakturorna över gränsen. Sidan återgav tidigare samtliga 5 000 rader och hämtade granskningslänkar till alla berörda meddelanden. Nu visar den 50 underlag åt gången i samma ordning. Den hämtar granskningslänkar för den synliga sidan. HTML-svaret minskade från 7 084 360 till 77 771 tecken. Sidbyten behåller månad och eventuell kund. Summering, godkännande, filurval och interna utkast har kvar hela sitt tidigare underlag.

I ett mellanprov med enbart sidindelning klarade först alla fyra sidor gränsen. Vid omprov tog två fakturaläsningar 2 318 och 2 773 ms. Då ändrades även dataläsningen. Oberoende grupper av högst 200 id läses med högst fyra samtidiga frågor för exportrader och fakturor. Tre andra tabeller läses med högst två frågor vardera. Varje grupp följer sina egna sidgränser i ordning. Endast när alla begärda primärnycklar redan har återfunnits sparas en avslutande tom fråga. Bolags- och kundurval, granskning av konkurrerande utkast och behandlingen av korta svar kvarstår.

Kundlista, Ärenden och Mätvärden är oförändrade. I samma mellanprov tog den första läsningen av Ärenden 2 355 ms och följande två 944 och 876 ms. Variation mellan körningar syns särskilt för ärenden. Tiderna gäller lokal serverrendering från behörighetskontroll till färdigt HTML-svar med underkomponenter. Inläsning av programmoduler, nätfördröjning, visning i webbläsare och samtidiga användare ingår inte. Inställningar för fakturaleverantör och användarens behörigheter kan ändra vilka delar av sidan som visas.

## Kontroll med kundkortets ändringar

I ett separat lokalt prov med ändringarna från uppgift 84 inkluderade gick också samtliga tolv läsningar under två sekunder. Kundlista tog 432, 222 och 158 ms. Ärenden tog 1 344, 793 och 649 ms. Mätvärden tog 177, 308 och 238 ms. Fakturor tog 847, 757 och 760 ms. Provet öppnar Ärenden utan kundfilter, där den nya läsningen av en enskild kunds fakturautkast inte ska göras.

De fem separata testfilerna för fakturagranskning gav 94 godkända prov. De omfattar bland annat fullständiga urval med korta svar, avbruten läsning vid en upprepad sida, bevarad ordning, kundfilter samt första och sista sidan.

Första försöken att läsa hela modulträdet avbröts av minnesbrist. Den medföljande körningen använder en enda arbetare och kompilerar de fyra sidorna med Nexts kompilator. En gemensam typkontroll fick också minnesbrist. Två mindre kontroller läste beroendena och verifierade syntax och typer i samtliga nio ändrade TypeScript-filer utan anmärkning.

## Upprepa lokalt

Kör `bash quality/vaga-20270111/screens/run.sh` från repots rot som vanlig användare på Linux x64. Lägg PostgreSQL 17 med `initdb` och `pg_ctl` i sökvägen och ange den absoluta sökvägen till katalogen `node_modules` med `pg` 8.16.3 i `GRIDEX_PG_MODULES`. Provet använder projektets lokala Next-kompilator och en Vitest-arbetare. Minst en gigabyte ledigt utrymme behövs i `/dev/shm`. Ingen befintlig databas används.

Provet skapar och tar bort en tillfällig PostgreSQL-databas som bara lyssnar på datorns lokala adress. Sidorna använder sina ordinarie klienter och behörighetskontroller mot projektets lokala testbrygga. Databasfrågorna går till PostgreSQL med samma session och roller som i sidprovet. Ingen extern tjänst eller leverans ingår. Det särskilda listprovet i `r4456-admin-page-workload.test.ts` aktiveras av körskriptet. De åtta andra proven i filen ingår inte i denna mätning.
