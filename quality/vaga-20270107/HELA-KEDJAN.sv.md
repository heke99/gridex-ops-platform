# Första kunden i ett nyskapat bolag

**I den lokala databasen tar det stopp redan vid åtkomsten till kundintaget.** Den inbjudna personen har ett aktivt medlemskap men får inga rättigheter från den tomma rättighetskatalogen. Detta säger inget säkert om en miljö med en ifylld katalog. I ett separat tjänsteprov gick det att spara ett osignerat utkast. Där saknades verifierad nätägare och avsändare för avtalsmejl.

## Vad vi körde

Vi körde [provet för den första kunden](../../__tests__/new-company-first-contract-chain.test.ts) lokalt med ett nytt bolag, en egen bolagsansvarig och en påhittad kund. Utgångspunkten var `bf582092e`.

1. En separat plattformsadministratör anropade `canonical_provision_company`. Inbjudan till bolagets första användare lades i den lokala kön. Ingen köarbetare startades. Vi använde bara påhittade adresser under `example.invalid`.
2. Den inbjudna personen accepterade lokalt via `canonical_accept_tenant_invitation`. Produkten gav personen bolagets enda aktiva medlemskap, `company_admin`. Plattformens administratör fick inget medlemskap. Provet gav ingen användare i bolaget några ytterligare rättigheter eller godkännanden.
3. **Första stoppet.** Vi bekräftade den lokala provadressen och läste `canonical_authenticated_tenant_context` som den inbjudna användaren med bolaget valt. Identitet och bolag stämde. Varken `customers.write` eller `contracts.write` fanns i svaret. Den första krävs redan i `lib/customers/adminIntakeScope.ts`. Det fanns då inget kundavtal. Här slutade användarprovet.

## Separata kontroller av tjänsterna

Vi anropade tjänsterna direkt i samma nya provbolag. Det visar vad tjänsterna kan göra, utan att säga att den inbjudna personen får utföra stegen.

1. **Katalogavtal.** Samma läsning som i kundintaget, `listContractOffers`, gav noll säljbara avtal. Rollmallen för bolagsansvarig har `contracts.write`, men saknar `contracts.create` och den särskilda roll som krävs för att skapa katalogprodukter. Se `lib/contracts/permissions.ts:4–28` och `app/admin/contracts/actions.ts:245–248`. Ett separat anrop till den interna avtalsskrivningen med bolagsanvändarens id och utan valt erbjudande gav `42501 contract_permission_denied:contracts.create` före valideringen av avtalsuppgifter.
2. **Manuellt pris.** Vi prövade därför även ett kundspecifikt avtal med fast pris på 75 öre/kWh. Bolagets standardprofil har `customers.write` och `contracts.write`. Vi använde formulärets `buildCreateCustomerParams` och den riktiga `createCustomerGraph` för ett byte med tidigast möjliga start. Vi lade inte in en färdig nätägare, fullmakt eller signatur. Ett osignerat utkast sparades.
3. **Signering.** Den sparade anläggningen saknade verifierad nätägare. I kundintaget döljs länken vidare i den situationen, se `components/admin/customers/CustomerIntakeForm.tsx:329,603`. Den separata kontrollen `signatureEmailBlocker` stoppade också signeringsmejlet. Ingen signeringsbegäran skapades.
4. **Anmälan → bekräftelse → mätvärden → faktura → rättelse → avslut.** Vi stannade före signering. Provet kontrollerade att det saknades byte, Ediel-meddelande, utskick i Ediel-kön, leveransperiod, mätvärden, fakturaunderlag och faktura. Det fanns därmed ingen faktura att rätta och ingen leverans att avsluta.

## Vad resultatet säger

Utkastet visar att ett manuellt kundavtal går att spara i registreringstjänsten. Det bevisar inte att en ny användare kommer igenom hela inloggningen eller att en anmälan kan skickas. Kontrollera först att katalogen och rollkopplingarna följer med vid en ren installation. Gör sedan om användarprovet utan personliga tillägg. Bolaget behöver också kontrollera nätägaren, välja sitt avtal och sina uppgifter samt ordna avsändaren och nödvändiga godkännanden. Registrera inte kunden en andra gång.

Den lokala schemaexporten innehåller inga bolagsdata eller tilldelningar i rättighetskatalogen. Vi laddade namnen på standardroller, produktens koppling till medlemskap, gallringsregister, registret för rättelser och den saknade funktionen för prisberäkning. Provets inloggningar är lokala. Vi jämförde standardprofilen i SQL med samma roll i applikationen och prövade användarens faktiska rättigheter separat. Vi lade inte in personliga rättigheter eller rader i `role_permissions`. Det separata SQL-avslaget gäller den lokala databasen. Det är ett eget prov av behörighetskontrollen, skilt från det manuella kundintaget.

I denna version saknar den jämförda profilen också `communication.write` och `ediel.source.review`. Det är en risk längre fram. Vi kom aldrig fram till anmälan och ändrade inga roller. Claude hanterar standardrollerna separat.

## Vad andra prov förutsätter

[Provlistan med filer och rader](PROVLISTA.sv.md) visar också prov som använder samma hjälpare. Följande rader är särskilt viktiga för kedjan. Följderna efter det första stoppet bygger på läsning av koden. De stegen kördes inte med det nya bolaget.

| Steg | Vad som redan är gjort i andra prov | Vad som återstår utan det |
| --- | --- | --- |
| Bolag och första användare | `__tests__/helpers/newBusinessGateDatabase.ts:25–40` lägger in administratörer, aktiva bolag och ombudsrelationer. `__tests__/helpers/onboardingJourney.ts:70–96,108–114` skapar behörigheter och ger användarna alla aktiva rättigheter i provet. | Plattformen måste registrera bolaget. En verklig inbjudan och ett aktivt medlemskap krävs. Standardprofilen räcker inte för alla moment. |
| Drift och godkännanden | `__tests__/helpers/onboardingJourney.ts:74–87,170–180,188–207` ordnar väg, certifikat, versionskvitto, aktör, balansansvarig, juridik och avtal. `__tests__/r4456-onb-production-journey.test.ts:40,62–67` har redan myndighetsbeslut och kontrollerar att handläggaren har skrivrätt. | Verifiering, val och riktiga beslut måste finnas. Bolaget behöver själv välja balansansvarig i registret enligt ägarens nya beslut. |
| Kund och avtal | `__tests__/r4456-browser-journey.test.ts:19–26` ersätter behörighetskontrollen för kundintag. `__tests__/helpers/intakeBrowser.ts:70–75,89–91` väljer nätägare, manuellt pris och lägger till en signerad provfullmakt. | Kontrollera inloggningen, bolagets rätt att registrera, rätt nätägare, pris och kundens fullmakt. Ett prov med manuellt pris bevisar inget om vilka produkter bolaget får sälja. |
| Signering | `__tests__/owner-first-customer-browser.test.ts:13–25,34–37` förbereder sidan, tar bort kontrollen av avsändaren och visar en redan köad begäran. `__tests__/helpers/agentSupplyChain.ts:176–183,191–216,225–236` fyller i nätägare, signatur, utgåva, säljkanal och prisunderlag. | Den verkliga kunden måste kunna få en länk eller lämna ett giltigt signerat avtal. Utan signeringen saknas kvittot som senare steg utgår från. |
| Anmälan | `__tests__/helpers/agentSupplyChain.ts:42–55,105–106,238–243` ger personliga rättigheter och lägger in leverantörsbytet och Z03 som redan skickade. `__tests__/helpers/supplyReceptionStack.ts:38–44` ger också rättigheter direkt. | Pröva avsändare, mottagare, rättigheter och första godkännandet innan anmälan kan skickas. Ett svar i provet bevisar inte att anmälan gick att skicka. |
| Bekräftelse och mätvärden | `__tests__/helpers/productionReceiptStack.ts:18–20,29–38,69` förbereder nätägare, granskare, rättigheter, underlag och leveransperiod. `__tests__/helpers/agentSupplyChain.ts:340–343` skapar ett svar från nätägaren. | Vänta på en riktig bekräftelse, kontrollera startdag och leveransperiod. Mätvärden behöver rätt källa, anläggning och period. |
| Faktura | `__tests__/r4456-two-company-chain.test.ts:111–119,300–315` ger åtkomst över flera bolag och förbereder bland annat fakturering och mejl. | Kontrollera bolagets fakturaval och ekonomibehörighet. Utan godkänt underlag kan ett utkast inte visa att export är tillåten. |
| Rättelse | `__tests__/r4456-invoice-correction-chain.test.ts:43–46,69–82` lägger in rättigheter, leverans och ursprunglig faktura. `__tests__/r4456-two-company-chain.test.ts:421` markerar fakturan som skickad. | Utan rätt faktura och behörighet går det inte att bevisa att krediteringen fungerar från början till slut. |
| Avslut | `__tests__/r4456-two-company-chain.test.ts:436` avslutar väntande uppgifter för slutfakturor direkt. | Slutfakturan och kvarvarande uppgifter måste hanteras i ordinarie flöde innan man kan bedöma avslutet. |

## Två nya prov utöver söklistorna

De här proven tillkom parallellt med kartläggningen. De ingår inte i de 4 910 filerna i söklistorna.

| Prov | Vad det förbereder | Utan förberedelsen |
| --- | --- | --- |
| [Registerändringar](../../__tests__/ediel-own-registry-changes.test.ts), rad 4–5, 17–26 och 50–65 | Hjälparen `approved` skapar ett godkänt kontrollresultat och sätter två bolag i godkänt produktionsläge. | Ett nytt bolag behöver först gå igenom sin egen kontroll och sitt godkännande. Provet gäller vad som händer vid en ändring därefter. |
| [Flytt av nätägarvägar](../../__tests__/grid-owner-route-review.test.ts), rad 10–16, 36–43 och 90 | Provet ersätter behörighetskontrollen och ger den simulerade användaren rollen superadministratör och ett aktivt bolagsval. | Utan rätt roll eller bolag visas ingen lista och inga vägar kan flyttas. Även det negativa fallet prövas. |

## Så upprepas provet

Kör `node_modules/.bin/vitest run __tests__/new-company-first-contract-chain.test.ts` i projektets lokala provmiljö med `NODE_OPTIONS=--require=$PWD/scripts/lib/unit-loopback-network-boundary.cjs`. Databasen skapas i minnet och stängs efter provet. Inga externa kopplingar används.
