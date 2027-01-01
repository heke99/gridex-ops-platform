# 57. Fler än hundra uppgifter på en kund

Personalen kan hämta en lista i taget. Använd samma kundreferens och samma rätt att läsa kunden som på kundkortet. Sätt in kundreferensen i stället för `{ref}`.

| GET | Lista i svaret |
| --- | --- |
| `/api/v2/staff/customers/{ref}/contacts` | `data.contacts` |
| `/api/v2/staff/customers/{ref}/addresses` | `data.addresses` |
| `/api/v2/staff/customers/{ref}/sites` | `data.sites` |

Varje sida visar högst 100 rader. Första sidan heter 1. Med `?page=2&page_size=100` får du rad 101 till 200. Om `data.pagination.has_more` är sant finns en sida till. Öka då `page` med ett och behåll `page_size`. Det går att välja mellan 1 och 100 rader. Samma fält får bara anges en gång.

Kontaktpersoner med huvudansvar kommer först. I övrigt visas senast tillagda först, precis som på kundkortet. Vid lika tid avgör postens nummer ordningen. Hämtningen visar aktuella uppgifter. Om någon lägger till eller tar bort rader under tiden kan de flytta mellan sidorna. Hämta då om listan från början.

Skyddade kunder spärras som tidigare. Raderade adresser tas bort före sidindelningen. Om kontrollen misslyckas avbryts hämtningen. Dagens kundkort är oförändrat.

[Provet](../../__tests__/staff-customer-detail-retention-prerequisite.test.ts) körs lokalt med påhittade uppgifter. Det läser 205 rader per lista fördelade på tre sidor. Det kontrollerar även en borttagen adress, korta och tomma sidor, felaktiga val och åtkomst för fel bolag.

[Beskrivningen för utvecklare](api-v2.yaml) omfattar både kundlistorna och den kortare kundsammanfattningen i del 52. Filen hänvisar till befintliga fält i utgåvan 2027-01-01.2. Den är ett underlag för nästa version.
