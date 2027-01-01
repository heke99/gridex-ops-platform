# 79. Roller och valt bolag

Det lokala provet kontrollerar 214 registrerade adminsidor och 86 kombinationer av metod och sökväg fördelade på 75 API-vägar. Sju roller prövas med vartdera av två fiktiva bolag. Ägaren använder samma personalprofil som bolagsansvarig. Ekonomiläsare är provets läsroll.

| Roll | Första kontrollen godkänd i admin och interna API-anrop av 61 | Godkänd rollprofil i personalens API av 25 |
| --- | ---: | ---: |
| Ägare | 56 | 25 |
| Bolagsansvarig | 56 | 25 |
| Kundtjänst | 23 | 17 |
| Kundtjänstchef | 23 | 20 |
| Driftchef | 50 | 7 |
| Ekonomiläsare | 9 | 5 |
| Plattformsadministratör | 61 | 0 |

Plattformsadministratören får välja båda bolagen genom plattformens behörighet. Personalens separata API kräver däremot en giltig lokal personalroll. En global roll ensam ger ingen sådan behörighet. Kundtjänstens båda roller får begära signering av ett sparat avtal. Provet kräver att de nekas rätt att skapa och ändra avtal, skapa avtalsversioner och ändra eller publicera priser.

[Rollprovet](../../__tests__/role-contract/two-companies.test.ts) använder sidregistret och de verkliga sidkontrollerna. Vid ett godkänt beslut prövas bolagskontrollen också mot det andra bolaget. Två sidor överlåter det slutliga beslutet åt databasen. Provet anropar varje vald API-funktion fram till första kontrollen. Det jämför beslutet med [rolltabellen](../../__tests__/role-contract/apiFirstDecision.ts). För personalens API prövas kravet på behörighetsområde samt aktiv och inaktiv medlemsprofil. De tio proven i filen godkändes.

Användaridentitet, bolagsval och medlemskap är lokala provuppgifter. Provet täcker administrations- och personalvägar samt de Ediel- och internvägar som använder de angivna adminkontrollerna. Publika webb-, kund- och maskinanrop har andra rättigheter. Provet visar inte att varje efterföljande databasfråga, visad rad eller skrivning har rätt bolag. Det skickar inga avtal. [Databasprovet för sparade avtal](../../__tests__/saved-contract-signature-sql.test.ts) är ett separat prov.
