# Åtta frågor till ägaren

Förslag utifrån [Slutläge för rättningarna](../rattningsplan-2026-12/SLUTLAGE.sv.md). Inget val är gjort här.

| Fråga | Rekommenderat svar | Punkt |
| --- | --- | --- |
| När får ett bolag börja använda AI-listan i drift? | Först när en plattformsansvarig har registrerat ett godkänt prov för bolaget med datum och referens. | FL-07 |
| Ska kundsammanfattningen normalt vara kortare? | Ja, i nästa version. Behåll dagens svar för befintliga användare. Webben kan redan välja vilka delar den behöver. | OPS-053 |
| Hur länge ska vi spara platsuppgifter och hur ska vi prova återställning? | Behåll dagens uppgifter tills vi har bestämt tiden för varje användning. Prova först i en separat kopia att vi kan återställa rätt bolag och kontrollera både antal och innehåll. | OPS-071 |
| Får flera bolags gallring förberedas i samma körning? | Ja, om varje bolag får egen kontroll och eget kvitto. Kräv ett lyckat prov där ett bolag återställs utan att något annat påverkas. | OPS-117 |
| Ska bara märkta testbolag få tas bort med funktionen för felregistreringar? | Ja. Kräv både testmärkning och kontroll att bolaget saknar verkliga kunder och affärer. | PROD-52 |
| Ska en gemensam stoppknapp kunna stoppa alla bolags utskick? | Ja, för plattformsansvarig med angiven orsak och historik. Kontrollera startläget före införandet. Den sparade inställningen står redan på stopp. | PROD-67 |
| Ska personal kunna hämta fler än 100 kontakter, adresser eller anläggningar per kund? | Ja. Lägg till nästa sida för varje lista i nästa version av personalens API. | PROD-88 |
| Ska avtalsregistret visa om avtalet gäller parten själv eller ett ombud? Vem fyller i gamla avtal? | Ja. Låt bolagets avtalsansvariga kontrollera och fylla i dem mot originalen. Stoppa sändningen om fler än ett avtal passar. | PROD-321 |
