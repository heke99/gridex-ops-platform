# Dom för spår E: mätvärden via mejl

Utgångspunkt: `claude/ratta-m-matvarden`. Migreringen 20270120679850 måste vara körd innan koden driftsätts. Schemafil, databastyper och fingeravtryck är inte ändrade här. De tas av det vanliga exportflödet. Inget riktigt mejl har skickats.

## Kedjan

Begärt → Nekat med orsak → Mejlat → Svar → Granska värden → Klart. Ett ärende per mätpunkt och period.

| Krav | Dom | Så fungerar det |
|---|---|---|
| Nej kopplas till rätt begäran | KLART | Svaret, begäran och bolaget måste höra ihop. Ett avvisande svar lämnade tidigare begäran som "skickad". Nu visar den nej |
| Orsaken avgör | KLART | Fel anläggning, period, nätområde, nätägare eller kund rättas först. Nej till själva meddelandet eller tekniskt nej mejlas. Allt annat blir ett ärende |
| Begär via mejl | KLART | Handläggaren kan välja det själv, även utan nej. Efter fem arbetsdagar utan svar föreslås det |
| Mejlets innehåll | KLART | Anläggning, nätområde, period, upplösning, luckor, ärendenummer och svarsadress. Aldrig kundens namn, nummer eller adress |
| Saknad adress | KLART | Blir en uppgift. Mejlet går när en kontrollerad adress finns |
| Aldrig dubbelt | KLART | Databasen tillåter ett ärende och en mejlbegäran per period. Månadsflödet begär inte samma period igen under tiden |
| Stopp | KLART | Prövas när mejlet köas och igen när det skickas: värden finns, ånger, leverans saknas, skyddad kund, begränsad behandling, ändrad nätägare, utskick av |
| Påminnelser | KLART | Efter 5 och 10 arbetsdagar. Efter 15 blir det ett ärende att ringa nätägaren |
| Svar och fil | KLART | Excel och CSV blir förslag. PDF visas men läses inte in. Anläggning, period, enhet, upplösning, sommartid, luckor och dubbletter kontrolleras. Ingen AI används |
| Godkännande | KLART | Behörig person godkänner exakt det som visades. Värdet får källan mejl och länk till originalfilen |
| Senare Ediel-värde | KLART | Ersätter mejlvärdet när det täcker samma tid. Skillnaden visas på kundkortet |
| Faktura | SPÄRRAD | Mejlvärden kan inte faktureras. Befintlig fakturaspärr är oförändrad |
| Kundkort och historik | KLART | Under Fakturering visas värden per månad med källa, kedjan och arkivet. Under Kommunikation visas ärendena |
| Gemensam form | KLART | `listMeteringCases` i `lib/metering/mailRequest/cases.ts`. `MeteringCaseList` visar listan |
| Roller | KLART | Bolagsägare läser. Handläggare med rätt att ändra mätvärden handlägger. Superadmin når alla bolag. Prövas på servern och i databasen |
| Arkiv | KLART | Lösta ärenden får tid, raderas inte och kan öppnas igen |
| Utskick av från början | KLART | Superadmin slår på det per bolag på kundkortet |

## Luckor som rättades på vägen

- En öppen begäran om mätvärden per anläggning stoppade nästa månad. Nu räknas perioden också.
- De vanliga påminnelserna kräver fullmakt och skriver kundens namn. De hoppar nu över mätvärden, som har egna.
- Ett skickat mejl om mätvärden ändrade anläggningens status. Det gör det inte längre.
- Ett mejlvärde med samma nyckel som ett Ediel-värde hade stoppat det senare Ediel-värdet. Mejlvärden har därför egen nyckel.
- Stora filer från rätt avsändare fastnade i plattformens granskning. De läses nu om filen själv namnger vår anläggning.

## Gränser

- Databasen tillåter en aktiv roll per person och bolag. En bolagsägare som också ska handlägga behöver därför rätten att ändra mätvärden personligen tilldelad.
- Svar från en avsändare som inte är kontrollerad granskas av plattformens personal först.
- En begäran som hör till testmiljön mejlas aldrig till den riktiga nätägaren.
- Säger filen inte om en tid är början eller slut på ett värde stoppas den. Systemet gissar inte.

## Ägarbeslut

1. Ska godkända mejlvärden få faktureras? I dag krävs Ediel-värden.
2. När ska utskick slås på för varje bolag?

## Prov

`__tests__/ratta-e-matvarden-mejl.test.ts` (orsaker, mejltext, filer) och `__tests__/ratta-e-matvarden-mejl-sql.test.ts` (hela kedjan mot hela schemat med den riktiga mejlkön och en låtsad mejltjänst).
