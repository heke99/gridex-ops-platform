# Första kunden i ett nyskapat bolag

**Det går att spara ett manuellt avtalsutkast i provet. Det tar stopp före signering.** Det saknas en verifierad nätägare på anläggningen och bolagets avsändare är inte klar för avtalsmejl. Provbolaget har heller inga publicerade avtal att välja i katalogen.

## Vad vi körde

Vi körde [provet för den första kunden](../../__tests__/new-company-first-contract-chain.test.ts) lokalt med ett nytt bolag, en egen bolagsansvarig och en påhittad kund. Utgångspunkten var `bf582092e`.

1. En separat plattformsadministratör anropade `canonical_provision_company`. Inbjudan till bolagets första användare lades i den lokala kön. Ingen köarbetare startades. Vi använde bara påhittade adresser under `example.invalid`.
2. Den inbjudna personen accepterade lokalt via `canonical_accept_tenant_invitation`. Produkten gav personen bolagets enda aktiva medlemskap, `company_admin`. Plattformens administratör fick inget medlemskap. Provet gav ingen användare i bolaget några ytterligare rättigheter eller godkännanden.
3. **Katalogavtal.** Samma läsning som i kundintaget, `listContractOffers`, gav noll säljbara avtal. Bolagsansvarig har `contracts.write`, men saknar `contracts.create` och den särskilda roll som krävs för att skapa katalogprodukter. Se `lib/contracts/permissions.ts:4–28` och `app/admin/contracts/actions.ts:245–248`. Ett separat anrop till den interna avtalsskrivningen med bolagsanvändarens id och utan valt erbjudande gav `42501 contract_permission_denied:contracts.create` före valideringen av avtalsuppgifter.
4. **Manuellt pris.** Vi prövade därför även ett kundspecifikt avtal med fast pris på 75 öre/kWh. Bolagets standardprofil har `customers.write` och `contracts.write`. Vi använde formulärets `buildCreateCustomerParams` och den riktiga `createCustomerGraph` för ett byte med tidigast möjliga start. Vi lade inte in en färdig nätägare, fullmakt eller signatur. Ett osignerat utkast sparades.
5. **Signering.** Den sparade anläggningen saknade verifierad nätägare. I kundintaget döljs länken vidare i den situationen, se `components/admin/customers/CustomerIntakeForm.tsx:329,603`. Den separata kontrollen `signatureEmailBlocker` stoppade också signeringsmejlet. Ingen signeringsbegäran skapades.
6. **Anmälan → bekräftelse → mätvärden → faktura → rättelse → avslut.** Vi stannade före signering. Provet kontrollerade att det saknades byte, Ediel-meddelande, utskick i Ediel-kön, leveransperiod, mätvärden, fakturaunderlag och faktura. Det fanns därmed ingen faktura att rätta och ingen leverans att avsluta.

## Vad resultatet säger

Utkastet visar att ett manuellt kundavtal går att spara i registreringstjänsten. Det bevisar inte att en ny användare kommer igenom hela inloggningen eller att en anmälan kan skickas. Först behöver bolaget kontrollera nätägaren, välja sitt avtal och sina uppgifter samt ordna avsändaren och nödvändiga godkännanden. Registrera inte kunden en andra gång.

Den lokala schemaexporten innehåller inga bolagsdata eller tilldelningar i rättighetskatalogen. Vi laddade namnen på standardroller, produktens koppling till medlemskap, gallringsregister, registret för rättelser och den saknade funktionen för prisberäkning. Provets inloggningar är lokala. Vi jämförde standardprofilen i SQL med samma roll i applikationen och använde den för att kontrollera kundintaget. Vi lade inte in personliga rättigheter eller rader i `role_permissions`. Det separata SQL-avslaget gäller den lokala databasen. Det är ett eget prov av behörighetskontrollen, skilt från det manuella kundintaget.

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

## Så upprepas provet

Kör `node_modules/.bin/vitest run __tests__/new-company-first-contract-chain.test.ts` i projektets lokala provmiljö med `NODE_OPTIONS=--require=$PWD/scripts/lib/unit-loopback-network-boundary.cjs`. Databasen skapas i minnet och stängs efter provet. Inga externa kopplingar används.
