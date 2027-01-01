# Del 33 – tre mindre rättningar

## Rättelse av uppskattad förbrukning

På basen bf582092e har [underlayEngine.ts](../../lib/billing/underlayEngine.ts) redan ett kundbundet stopp för varje fel i `correctionIssues`. Det använder samma `stopCustomer` som månadsjobbet och ska inte göras om till ett allmänt fel. [estimateCorrections.ts](../../lib/billing/estimateCorrections.ts) låter nästa kund fortsätta. Ett gemensamt fel, till exempel en låst databas eller misslyckad lagring av ett ärende, måste fortfarande avbryta körningen.

Det befintliga provet för interna utkast och det nya för fakturafil kör två kunder. Vid en misslyckad rättelse får en kund stopp och den andra får ett utkast. Filprovet kontrollerar också att den kund som får gå vidare får med båda sina prisdelar. Ingen faktura lämnar provet. Kör [proven](../../__tests__/billing-ready-underlay-stores-contract-snapshot-json.test.ts) med namnfiltren `when a correction fails` och `estimated consumption could not be corrected`.

## Dubbelt namn på kvittensen

680340 har redan ändrat nya aviseringar. [Visningen av sparad text](../../lib/ui/plainStaffText.ts) hanterar nu även äldre meddelanden med dubbelt APERAK. Tiden behålls och originalet finns kvar för teknisk uppföljning. Ingen rad skrivs om.

## Utgångna certifikat i katalogsvaret

Själva urvalet finns på Claudes gren i en reserverad fil. [UTGANGNA.patch](UTGANGNA.patch) är ett separat tillägg för samlingen. Den är verifierad på en lokal kopia av `lib/ediel/security/expisoftCertificateDirectory.ts` från `1b9107d28559c892bd962a2c692247f01224b57c` med fil-id `c01a44d885a5baf090192b39d66f577364faa6ab`. Den är inte inlagd i den körbara koden på denna gren.

Tillägget loggar bara antalet faktiskt utelämnade certifikat när antalet är större än noll. Om alla är utgångna behåller urvalet hela svaret som tidigare. Oläsbara certifikat lämnas till prövning. Inget mottagar-id, ingen adress och inga certifikatuppgifter loggas. [Provet](prova-utelamnade.mjs) använder en simulerad statuskontroll. Efter att tillägget lagts på kopian körs `node quality/vaga-20270107/prova-utelamnade.mjs` från projektroten med sökvägen till kopian som sista argument.
