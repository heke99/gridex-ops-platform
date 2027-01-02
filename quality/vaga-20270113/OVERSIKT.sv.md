# Gridex Ops · uppdrag 98–105

Underlaget bygger på 6635ede32 med 252c192af och c548ee4f6. Komplettera med Claudes ändring av 72 innan driftsättning. Koden för byte och inflytt via mejl är oförändrad från den tilldelade basen. Använd aldrig den vägen för ett verkligt byte. Även OpenSSL och GEN hanteras separat av Claude.

| Del | Underlag |
| --- | --- |
| 98 | [Körmiljö, ingående filer och startprov](KORMILJO.sv.md) |
| 99 | Övergående fel och nya försök nedan |
| 100 | [Första bolaget, avtalet, kunden och bytesärendet](KLICK.sv.md) |
| 101 | [Mättider, frågeantal och avgränsningar](SIDTIDER.sv.md) |
| 102 | [Låsning av spotpris](SPOT.sv.md) |
| 103 | [Roller, behörigheter, register och jämförelseskript](GRUNDDATA.sv.md) |
| 104 | Beteendeprov för nätägare nedan |
| 105 | Textändringar nedan |

## 99. Övergående fel

* I lib/metering/mailRequest/readFile.ts kunde ett avbrott, en utebliven modul eller ett oanvändbart svar från arbetstråden få filen att se felaktig ut. Den nya felkoden metering_reader_unavailable lämnar svaret för nästa körning. Identifierade innehållsproblem som makron går fortfarande till granskning. Ett okänt parserfel kan även bero på en skadad fil. Vid återkommande larm behöver en handläggare utreda filen.
* I lib/customer-operations/automation.part-1.ts kunde ett fel vid kontroll av en känd nätägare ge fortsatt adressletning. Kontrollen avbryter nu med grid_owner_lookup_unavailable. Jobbets ordinarie försöksgräns och återkörning gäller. En utebliven träff efter en fungerande kontroll kan fortfarande behöva granskas.
* lib/energy/resolver.ts och opsPrecisionGridOwnerResolution.ts skiljer en giltig tom träfflista från avbrutna, felaktiga eller nekade tjänstesvar. pendingExactAddressResolution.ts använder en fungerande reservtjänst när det går. När båda vägarna är uttömda finns uppgiften kvar för nytt försök. Väntetiden för exakt adress är 55 minuter. Ett sakligt svar om en okänd eller tvetydig adress kräver fortfarande uppföljning.
* app/api/internal/customer-operations/cron/route.ts markerar delfel med HTTP 207, ok=false och namnet på berört steg. Övriga steg kör klart. Den befintliga bevakningen av schemalagda körningar får därmed ett fel även före det sista försöket. Kundjobb och mätvärdesmejl ger en sammanfattande kod och antal. Ingen extern larmleverans har provats.

## 104. Nätägare

Kör `node scripts/energy-resolver-grid-owner-regression.cjs`. De fyra inaktuella textsökningarna har ersatts med körbara exempel i __tests__/energy-resolver-behaviour.test.ts. Ett nytt anläggningsnummer kan ha kommit in medan begäran förbereddes. Då kontrolleras anläggning och nätägare igen innan ett byte kan påbörjas. Provet omfattar även kartlager och uppgifter från webbansökan.

## 105. Språk

Granskningen omfattar textsträngar och visningsvärden i app, components och lib för bland annat kundkort, nätägare, anslutning, avtal, mätvärden, ärenden och godkännande. Avtalsärenden och mätvärden visas med sina relevanta koder, exempelvis Z03 och E66. Värden för formulär, databas, kvittenser och överföring behåller tekniska beteckningar. Detsamma gäller tekniska detaljer för plattformsadministratörer. Reserverade avtalsfiler, historiska texter i databasen och innehåll som andra system levererar ingår inte i textbytet.

## Integrering

Migrering 680710 ändrar månadslåsningen, 680711 läser fakturaunderlaget, 680712 uppdaterar ärendeöversikten och 680713 läser importstatus. Kontrollera genererade typer och schema efter att alla grenar har samlats. Lägg in läsfunktionerna före motsvarande applikationskod. Inga skarpa körningar eller utskick ingår.
