# Från första kund till slutfakturautkast

Provet i `__tests__/first-customer-followup.test.ts` följer en privatkund och en företagskund hos två olika elhandlare. Varje elhandlare använder sitt första administratörskonto. Bolagen har olika avtalspriser, förbrukning och betalningsvillkor.

## Här behövs en människa

| Steg | Vem gör vad | Vad provet kontrollerar |
| --- | --- | --- |
| Start av elhandelsbolaget | Plattformens administratör registrerar bolaget. Bolagets första ansvariga accepterar inbjudan och kontrollerar avsändare, balansansvar, transportombud och nätägare. | Rätt bolag och behörigheter efter inbjudan. Provet lägger in godkänd avsändare och marknadsinställningar lokalt. |
| Registrering | Handläggaren kontrollerar kundtyp, identitet, anläggning, nätområde, startdag och pris. För företaget behöver handläggaren även kontrollera vem som får företräda det. | Kundintaget skapar kund, anläggning, mätpunkt och osignerat avtalsutkast i rätt bolag. Provet gör ingen extern kontroll av firmateckningsrätten. |
| Fullmakt och villkor | Kunden eller företagets företrädare lämnar fullmakt. Handläggaren lägger in den och måste färdigställa avtalet innan en signeringslänk kan begäras. | För tidig länk stoppas. Provet kompletterar lokalt med publicerade villkor, prisversion och fullmaktstext. |
| Underskrift | Kunden eller behörig företrädare läser villkoren och ger fullmakt. Privatkunden godtar även betalningsskyldigheten. Företagets företrädare lämnar namn, roll och ett intyg om firmateckningsrätt. | Databasens signeringsfunktioner sparar underskriften på samma avtal. Elhandlaren godtar intyget och det sparas i fullmakten. Provet använder en lokal signeringsbegäran utan att skicka en länk. |
| Anmälan och svar | Handläggaren behöver reda ut felaktiga anläggningsuppgifter eller ett uteblivet eller nekande svar. I båda provfallen svarar nätägaren positivt. | Provet simulerar övergången till skickad Z03, inklusive transporten. Det provar inte arbetet med att arkivera fullmakten och frigöra bytet. En lokal Z04 följer på Z03 med rätt identitetstyp. Mottagningsflödet knyter starten till rätt byte och avtal. |
| Mätning och rättelse | Ett komplett dygn kräver ingen manuell inmatning. När nätägaren rättar redan faktureringsgrundande värden granskar handläggaren ändringen, anger skäl och makulerar det oskickade utkastet före omräkning. | De nya 24 värdena ersätter de gamla. Båda kundernas priser ligger kvar. Det gamla utkastet är makulerat. |
| Avslut | Privatkunden flyttar. Företagets företrädare säger upp avtalet och handläggaren registrerar uppsägningen. Nätägaren bekräftar slutet. | Privatkundens flytt är föranmäld i PGlite och kommer direkt från nätägaren i PostgreSQL. För företaget sparas först uppsägningen utan slutbesked. Z05 avslutar respektive leveransperiod. |
| Slutfaktura | Handläggaren granskar slutmätningen, beloppet och mottagaren. Godkännande och leverans återstår när provet slutar. | Ett decemberutkast finns per kund och uppgiften om slutfaktura är öppen. Omkörning ger inga dubbletter. Inga fakturanummer, exportförsök eller utskick. |

## När en uppsägning behöver granskas

Handläggaren anger vem som begärt uppsägningen. Databasen knyter kundens begäran till bolag, kund, handläggare, avslutshändelse och sista leveransdag. Uppgiften är handläggarens registrering av kundens begäran. Provet omfattar ingen extern identifiering vid uppsägningen.

Nätägarens slutbesked måste avse samma leveransperiod, anläggning och kund. Den sista leveransdagen är den 1 december. Slutbeskedet avser midnatt inför den 2 december. Före beskedet, vid annat slutdatum eller om uppgiften om kundens begäran saknas får det sista dygnet inte läggas till grund för fakturering. Äldre uppsägningar utan ett sådant bevis kräver manuell utredning. Migreringen fyller inte i äldre händelser.

## Belopp att stämma av

Beloppen är i kronor inklusive moms. Den rättade novemberraden ersätter den första. December omfattar ett dygn fram till nätägarens bekräftade slut.

| Kund | Makulerat novemberutkast | Nytt novemberutkast | Decemberutkast |
| --- | --- | --- | --- |
| Privat | 24 kWh, 36 kr | 48 kWh, 72 kr | 24 kWh, 36 kr |
| Företag | 48 kWh, 84 kr | 96 kWh, 168 kr | 48 kWh, 84 kr |

Provet ersätter nät, meddelandetransport och filförvaring med lokala provdubblar. Det visar vad som händer med uppgifterna i systemet. Det verifierar inte identitetskontroll hos en extern tjänst, faktisk meddelandeleverans eller ett godkänt aktörstest.
