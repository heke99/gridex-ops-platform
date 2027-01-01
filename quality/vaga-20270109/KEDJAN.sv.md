# 45. Första kunden i ett nytt bolag

**Hela provkedjan gick igenom i PostgreSQL.** [Körningen på 2660fc061](https://github.com/heke99/gridex-ops-platform/actions/runs/53189069671/job/164709968639) följde en kund i ett nytt bolag från registrering till avslutad leverans. Det första fakturautkastet blev 36 kr. Del 63 nedan visar hur rättelsen hanterades efter avslutet. Ingen faktura, inget mejl och ingen anmälan skickades till en verklig mottagare.

Provet följer ägarens senare beslut. Den inbjudna bolagsansvariga arbetar i sitt eget bolag. Plattformens superadmin registrerar bolaget. Grunduppgifterna för roller hämtas ur samma källor som i del 38 och kompletteras med bolagsrollens ordinarie rättigheter och ändringarna 680651, 680652, 680658, 680661 och 680663. Provet kontrollerar att bolagsansvarig fick rätt att begära underskrift och saknar rätt att skapa avtalsprodukter. Ingen personlig rättighet läggs till för provbolaget.

## Lokala förutsättningar

- [Kundprovet](../../__tests__/first-customer-followup.test.ts) körs med påhittade uppgifter i en egen databas. [Det separata omprovet](../../.github/workflows/vaga09-followup.yml) kan skapa en tillfällig PostgreSQL i arbetsmaskinens minne. Den tar bara emot anrop på samma maskin. Brevlådan, uppladdningar och inloggningen finns i provmiljön.
- I omprovet med PGlite börjar klockan för uppstart och inbjudan den 28 oktober 2026. När kundarbetet börjar den 1 november ska medlemskapet redan gälla. Den fristående databasen har en egen klocka. Även där måste inbjudan ha accepterats före kundarbetet. Provets datum ska inte användas för riktiga inbjudningar.
- En verifierad avsändare, ett aktivt bolag och ett ordnat samarbete med nätägare och ombud är förutsättningar. Vi simulerar dem. Det räcker inte att e-postadressen har fyllts i. Val av balansansvarig kräver varken avtal eller dokument.
- [Hjälparen för leverans](../../__tests__/helpers/agentSupplyChain.ts) lägger in provpriset, den valda avtalsversionen och villkoren samt simulerar att nätägaren tog emot anmälan. Hjälparens övriga provbolag används inte för kundens arbete.
- Ingen verklig inloggning, domänkontroll, e-posttjänst, nätägare eller fakturatjänst anropas. Vi kör inte sändningskön.

Kör med PGlite från projektets rot med `NODE_OPTIONS=--require=$PWD/scripts/lib/unit-loopback-network-boundary.cjs node_modules/.bin/vitest run --maxWorkers=1 __tests__/first-customer-followup.test.ts`.

## Vad provet visar

1. Ett sparat utkast utan publicerat pris och villkor går inte att skicka för underskrift. Det är en väntad spärr. När provet har kopplat avtalsversionen till samma utkast skapar bolagsansvarig en begäran i databasen. En påhittad kund godkänner betalningen och fullmakten. Databasen sparar underskriften.
2. Provet skapar innehållet i en bytesanmälan för rätt bolag och balansansvarig. Vi simulerar överlämnandet, inklusive uppgifterna om mottagen anmälan. Inga beslut eller meddelanden skickas. Ägarens godkännande före en verklig sändning återstår att kontrollera.
3. Först avvisades nätägarens svar. För mottagning krävs även rätt att skicka meddelanden, `communication.send`. Listan för bolagsansvarig i `20260519_saas_ui_tenant_admin.sql` nämnde den rätten. Om den saknades i katalogen fick rollen den ändå inte. `20260924003708` fyllde bara i katalogen. Vi fick först mottagningen att fungera genom att läsa listan från maj efter katalogen från september. Det visade var kopplingen saknades, men gav inget bevis för den ordinarie ordningen.
4. Att ge bolagsrollen endast den saknade rätten att skicka löste första hindret. Vid läsning av samma svar stannade sedan provet i `loadProdatOwnSourceReadingContext`. Bolagsansvarig behöver även den ordinarie läsrätten `communication.read`. Det gäller den som ska hantera nätägarens svar för bolaget.
5. Omprovet använder kundintagets lista från 20260522, katalogen från 20260924003708 och senare ändringar i ordning. Listan från 20260519 läses inte in på nytt. Ändring 680663 kompletterar enbart rättigheter som redan står i den aktiva bolagsrollens beskrivning. Den behåller uttryckliga avslag.

## Leverans, mätvärden och avslut

Med båda rättigheterna och rätt datum kunde bolagsansvarig ta emot nätägarens svar. Det lokala provet bekräftade att systemet skapade en enda leveransperiod för rätt avtal, anmälan och svar. Perioden blev aktiv.

Den 30 november fördelades 24 kWh på 24 timmar. Underlaget blev klart för prissättning. Systemet skapade ett enda utkast för samma kund, avtal och leveransperiod på 36 kr inklusive moms. Den 11 december ersatte en ny mätserie den första. Provet räknade 48 kWh på samma 24 timmar. I del 63 fortsätter samma prov till nya utkast.

Nätägarens besked om avslut gällde samma kund och anläggning. I PostgreSQL ändrades leveransperiodens status till avslutad och perioden kopplades till just det beskedet.

## Skillnad mellan provmiljöerna

PostgreSQL tog emot beskedet om avslut utan att någon först hade registrerat en utflytt. Den mindre minnesdatabasen PGlite avbröts i den situationen. Där provade vi i stället att bolagsansvarig först registrerar den 1 december som sista leveransdag. Provets ordinarie rättigheter för utflytt kommer från ändringarna 20261202170100 och 20261202190000. I båda fallen fick vi en avslutad period med rätt besked från nätägaren. Alla vanliga kontroller och sammanräkningar var kvar.

## 63. Rättelse och slutfaktura

[Omprovet i PostgreSQL på 0ea7834f1](https://github.com/heke99/gridex-ops-platform/actions/runs/53196074595/job/164732249911) gick igenom. Nätägaren rättade november från 24 till 48 kWh. Priset var fortfarande 1,20 kr per kWh före moms. När leveransen hade avslutats makulerade bolagsansvarig det gamla oskickade utkastet via rättelseärendet. Systemet räknade om november. Därefter kom mätvärdena för sista leveransdagen.

| Period | Förbrukning | Belopp inklusive moms | Resultat |
| --- | ---: | ---: | --- |
| 30 november före rättelsen | 24 kWh | 36 kr | Makulerat |
| 30 november efter rättelsen | 48 kWh | 72 kr | Nytt utkast |
| 1 december | 24 kWh | 36 kr | Utkast till slutfaktura |

De två giltiga utkasten blev tillsammans **108 kr**. Vi upprepade båda månadernas fakturaförberedelser. Inget ytterligare utkast skapades. Uppgiften att lämna slutfakturan var fortfarande öppen. Inga fakturanummer tilldelades och inget försök att skicka en faktura registrerades.
