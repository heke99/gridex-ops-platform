# Dom för spår E: mätvärden via mejl

Utgångspunkt: `claude/ratta-m-matvarden`. Migreringen 20270120679850 måste vara körd innan koden driftsätts. Schemafil, databastyper och fingeravtryck är inte ändrade här. De tas av det vanliga exportflödet. Inget riktigt mejl har skickats.

## Kedjan

Begärt → Nekat med orsak → Mejlat → Svar → Automatisk kontroll → Klart eller ärende. Ett ärende per mätpunkt och period.

| Krav | Dom | Så fungerar det |
|---|---|---|
| Nej kopplas till rätt begäran | KLART | Svaret, begäran och bolaget måste höra ihop. Ett avvisande svar lämnade tidigare begäran som "skickad". Nu visar den nej |
| Nätägarens fil godkändes inte | KLART | Utgår från ärendet `e66_request_series_rejected`. Mejlet förbereds en gång. Ärendet stängs först när hela perioden har värden. En ensam serie kräver M:s migrering 679326 |
| Orsaken avgör | KLART | Fel anläggning, period, nätområde, nätägare eller kund rättas först. Nej till själva meddelandet eller tekniskt nej mejlas. Allt annat blir ett ärende |
| Begär via mejl | KLART | Handläggaren kan välja det själv, även utan nej. Efter fem arbetsdagar utan svar föreslås det |
| Mejlets innehåll | KLART | Anläggning, nätområde, period, upplösning, luckor, ärendenummer och svarsadress. Aldrig kundens namn, nummer eller adress |
| Saknad adress | KLART | Blir en uppgift. Mejlet går när en kontrollerad adress finns |
| Aldrig dubbelt | KLART | Databasen tillåter ett ärende och en mejlbegäran per period. Månadsflödet begär inte samma period igen under tiden |
| Stopp | KLART | Prövas när mejlet köas och igen när det skickas: värden finns, ånger, leverans saknas, skyddad kund, begränsad behandling, ändrad nätägare, utskick av |
| Påminnelser | KLART | Efter 5 och 10 arbetsdagar. Efter 15 blir det ett ärende att ringa nätägaren |
| Svar och fil | KLART | Excel och CSV blir förslag. PDF visas men läses inte in. Anläggning, period, enhet, upplösning, sommartid, luckor och dubbletter kontrolleras. Ingen AI används |
| Godkännande | KLART | Vid komplett och styrkt svar går värdena vidare automatiskt. En avvikelse ger ett ärende för berörd kund. Originalfilen bevaras |
| Senare Ediel-värde | KLART | Ersätter mejlvärdet när det täcker samma tid. Skillnaden visas på kundkortet |
| Faktura | KLART | Slutliga värden med giltiga kvitton prövas för fakturering. Ett senare Ediel-värde kan ge en rättelserad, se E2 |
| Kundkort och historik | KLART | Under Fakturering visas värden per månad med källa, kedjan och arkivet. Fliken Ärenden från spår AR visar dem i kundens samlade lista |
| Gemensam form | KLART | `listMeteringCases` i `lib/metering/mailRequest/cases.ts`. Spår AR:s lista använder den |
| Roller | KLART | Bolagsägare läser. Handläggare med rätt att ändra mätvärden handlägger. Superadmin når alla bolag. Prövas på servern och i databasen |
| Arkiv | KLART | Lösta ärenden får tid, raderas inte och kan öppnas igen |
| Utskick av från början | KLART | Superadmin slår på det per bolag på kundkortet |

## Luckor som rättades på vägen

- En öppen begäran om mätvärden per anläggning stoppade nästa månad. Nu räknas perioden också.
- De vanliga påminnelserna kräver fullmakt och skriver kundens namn. De hoppar nu över mätvärden, som har egna.
- Ett skickat mejl om mätvärden ändrade anläggningens status. Det gör det inte längre.
- Ett mejlvärde med samma nyckel som ett Ediel-värde hade stoppat det senare Ediel-värdet. Mejlvärden har därför egen nyckel.
- Stora filer från rätt avsändare fastnade i plattformens granskning. De läses nu om filen själv namnger vår anläggning.

## Rättat efter granskningen

- En köad påminnelse stoppas när ett svar har kommit, även innan svaret har lästs och när ett pausat mejl läggs i kö igen. Spärren sitter i databasen och i bakgrundskörningen.
- En fil med komma både mellan kolumnerna och som decimaltecken stoppas. Tidigare blev 812,4 till 812.
- Granskaren varnas för `1.234`, för nivåer som avviker från tidigare värden eller årsförbrukning, och för ovanligt höga enskilda värden var de än ligger i filen.
- Inmatning blir aldrig förbrukning.
- Efter avvisade eller ofullständiga värden finns knappen "Be om det som saknas". Bara det som saknas begärs, personen registreras som granskare av svaret och påminnelserna börjar om.
- En begäran utan tydlig period eller med återkommande fel väntar och ger en uppgift. Bolagen turas om i kön, så att ingen stängs ute.
- Provet för nätägarens värden använder den vanliga lagringen med alla tabellens regler påslagna.

## Bolagets första mejl

Första mejlet till en nätägare om mätvärden stannar i den gemensamma spärren för första mejl (`20270120679294_first_mail_gate.sql`). Bolagets utsedda ägare läser och godkänner det under Byten och flyttar (`20270120680050_first_mail_approval_page.sql` på A2:s gren). Sidan har redan slaget "Begäran om mätvärden". Det finns ingen egen spärr här. Ärendet säger att mejlet väntar på godkännande. Mejl som väntade samtidigt görs om när det första har skickats, eftersom ja:et bara gäller ett bestämt mejl.

## Inkopplat

Allt i spåret är inkopplat i grenen. Samordnaren gav spår E inkopplingen även i filer som andra spår har haft.

| Fil (tidigare spår) | Vad som är inkopplat |
|---|---|
| `app/api/internal/customer-operations/cron/route.ts` (S) | Startar genomgången: nej, uteblivna svar, mejl, påminnelser, svar och stängning |
| `app/admin/customers/[id]/page.part-4.tsx` (V) | Kedjan, värdena med källa och ärendena på kundkortet |
| `lib/metering/monthlyAutopilot.ts` (A) | Samma period begärs inte igen medan ett ärende är öppet |
| `lib/customers/protectedCustomerTables.ts` (A) | Skyddade kunder täcks även i den nya tabellen |
| `lib/email/manualEmailOutbox.ts` (W) | Ett mejl om mätvärden ändrar inte anläggningens status |
| `lib/inbound-mail/manualMailDocumentParserWorker.cjs` (I) | Läser tabeller i Excel och CSV |

D arbetar i `monthlyAutopilot.ts` och dess prov samtidigt. Ändringarna gick ihop utan krock vid kontroll mot D:s arbetskopia.

## Inte inkopplat

- Kundens samlade ärendelista och sidan Ärenden finns i spår AR (e97b90fbd), inte i den här grenen.
- Ett löst ärende av typen "rätta först" skickar ingen ny begäran direkt. Månadsflödet begär perioden igen vid nästa körning.
- En ensam avvisad serie i nätägarens fil ger ärende först när M:s migrering 679326 finns.
- Knappen Begär via mejl finns på kundkortet, inte på sidan för en enskild begäran.

## Gränser

- Databasen tillåter en aktiv roll per person och bolag. En bolagsägare som också ska handlägga behöver därför rätten att ändra mätvärden personligen tilldelad.
- Svar från en avsändare som inte är kontrollerad granskas av plattformens personal först.
- En begäran som hör till testmiljön mejlas aldrig till den riktiga nätägaren.
- Säger filen inte om en tid är början eller slut på ett värde stoppas den. Systemet gissar inte.

Kontrollsumma (sha256) för `20270120679850_metering_mail_cases.sql`: `852f616e9ca5048d6996079de0a88f6116ee4d0b86d47d87d9708514dbc6390d`

## Två olika brytare

- "Automatisk begäran om mätvärden" (spår D, bolagets sida): om systemet själv får begära värden via Ediel.
- "Mejl till nätägaren om mätvärden" (spår E, kundkortet): om mejl får skickas när nätägaren har nekat eller inte svarat.

Båda är av från början och slås på av superadmin. De styr inte varandra.

## Bolag som bara gör interna utkast

Ett bolag i läget "gör bara ett utkast" får aldrig ett mejl till nätägaren, även om bolagets mejl är på. Spärren sitter i databasen: nekade begäranden ger inget ärende, ett mejl kan inte köas och ett redan köat mejl stoppas när det ska skickas. Stängs läget av följs begäranden från de senaste 120 dagarna upp som vanligt.

## Rättat i mejlmottagningen

Kedjeprovet visade att nätägarens fil aldrig parades ihop med ärendet i den riktiga mottagningen. Nu känns en mätvärdestabell igen på rubrikerna, stora filer med timvärden läses, och ett svar om en annan anläggning visas i ärendet utan att innehållet används.

## Mejlvärden går automatiskt till fakturaunderlaget (E2)

Ägaren har beslutat att ingen person ska granska värdena. Databasen prövar allt på nytt och sparar bara när varje punkt stämmer:

- Avsändaren är bekräftad, är samma adress som fick begäran och är nätägarens kontrollerade adress.
- Svaret hör till ärendet, originalfilen är oförändrad och är den enda filen att välja på.
- Rätt anläggning, period, enhet, riktning och upplösning. Hela serien finns, utan dubbletter eller överlapp.
- Nivån är rimlig mot tidigare värden eller årsförbrukningen. Filen och mejlets text nämner inget preliminärt eller uppskattat.
- Kunden har en pågående leverans för hela perioden, har inte ångrat sig och har inte flyttat.

Minsta avvikelse ger ett ärende som säger vad som inte stämde. Bara då syns knappen Godkänn. Värden som är märkta som preliminära eller beräknade faktureras aldrig, även om en person godkänner dem.

Godkända värden prövas av samma fakturaspärr som alla andra. Bara kravet på ett Ediel-meddelande är ersatt, av ett kvitto som pekar på mejlet och filen och som inte kan ändras. Ändras värdet, förslaget eller kvittot slutar värdet att gälla. Kravet på övriga källor är oförändrat.

Kommer nätägarens Ediel-värden senare gäller de. Är månaden inte fakturerad görs underlaget om. Är den fakturerad går skillnaden på nästa faktura, som för en uppskattad månad (spår U).

Hela vägen är provad med de riktiga motorerna: mejlmånad, låst pris och fakturautkast, senare Ediel-värde och nästa månads faktura med raden "Rättelse för november 2026: fakturerad 812,4 kWh, verklig 800 kWh". Ediel-värdenas egen kvalificering är ersatt i det provet.

Mätt i PostgreSQL 16 med en hel månad kvartsvärden (2 880 värden): godkännandet tar 10 sekunder, fakturaspärren högst 0,6 sekunder per 100 värden och underlaget 18 sekunder. En genomgång prövar högst 1 000 värden, så en sådan månad är klar efter tre genomgångar.

Det här blir alltid ett ärende:

- Inmatad el. Ersättningen kräver Ediel-värden.
- Kund som har flyttat. Slutfakturan kräver Ediel-värden.
- Kund utan tidigare värden och utan känd årsförbrukning, eftersom nivån inte går att pröva.
- Svar från en annan adress hos nätägaren, och svar med flera filer.

Migreringen `20270120680515_mail_values_to_billing.sql` ändrar funktioner från spår U (`20270120680510`) och måste köras efter den. Numret ligger därför utanför spår E:s nummerserie.

Kontrollsumma (sha256): `b8bfc0c819a77fcd7146ca9098875ef2595e01fb18b453d1f51bef714bf6ba98`

## Ägarbeslut

Inga öppna. Mejl slås på för varje bolag av superadmin.

## Prov

`__tests__/ratta-e-matvarden-mejl.test.ts` (orsaker, mejltext, filer) och `__tests__/ratta-e-matvarden-mejl-sql.test.ts` (hela kedjan mot hela schemat med den riktiga mejlkön och en låtsad mejltjänst).

Lokalt omprov med PGlite och syntetiska data. November med 2 880 kvartsvärden om 0,25 kWh gav ett underlag om 720 kWh, med spår till alla rader och utan dubbletter efter ytterligare en körning. Det separata rättelseprovet gav en minskning med 12,4 kWh på nästa faktura. `metering-mail-tenant-invariants` återläser tabellklassningen och kör SQL-kontrollen. De fyra RPC-fallen och fullständighetsproven ligger i `r4456-rpc-company-isolation`.

Efter granskningen gäller samma försiktighet med värden märkta i mejltexten som i filen, även vid manuell bekräftelse. Årsuppgifter kontrolleras för samma kund och enligt U:s krav på källa. På ett blandat underlag räcker en rättad Ediel-rad för att skillnaden ska prövas på nästa faktura.
