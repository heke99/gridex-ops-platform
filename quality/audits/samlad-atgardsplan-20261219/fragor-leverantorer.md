# Frågor till fakturaleverantörerna (betalsätt och fakturainformation)

Två färdiga mejl. De är inte skickade. Fyll i det som står inom hakparentes före utskick. Mejlen innehåller inga kunduppgifter.

Svaren behövs för två saker:

- Kundens valda betalsätt kan inte skickas automatiskt förrän vi vet vilket fält som gäller. Till dess ändrar personalen hos leverantören och kvitterar på kundkortet.
- Det går inte att säga vilken lagstadgad information som syns på kundens faktura förrän vi vet vad som trycks.

---

## Mejl 1: Capway

**Ämne:** Frågor om betalsätt och fakturainnehåll i PUT /v1/Invoices

Hej!

Vi skickar elfakturor till er genom `PUT /v1/Invoices`. Enligt ellagen ska våra kunder kunna välja mellan flera betalningssätt, och fakturan ska innehålla viss information. Vi vill därför stämma av några saker med er, så att vi skickar rätt uppgifter. Svara gärna direkt under varje fråga.

**Betalsätt**

1. Vilket fält anger hur kunden betalar: bankgiro med OCR-nummer, autogiro, e-faktura i internetbanken, Swish eller kort? Är det `paymentCode`, `paymentProductCode`, `invoiceChannel`, `preferredChannel` eller ett annat fält? Vilka värden är tillåtna, och vad betyder de?
2. Vilka av betalsätten kan ni erbjuda enligt vårt avtal, i testmiljön och i drift?
3. Sätts betalsättet per faktura eller på kunden? Finns det ett anrop för att ändra en befintlig kund utan att skapa en ny faktura?
4. Vilket svar eller vilken händelse bekräftar att ett betalsätt är ändrat?
5. Från vilken faktura gäller ett ändrat betalsätt? Vad händer med fakturor som redan är skapade?
6. Autogiro: vem hämtar in och förvarar kundens medgivande? Hur får vi veta att det är godkänt, nekat eller återkallat? Vi vill inte ta emot kontonummer, bara status och en maskerad referens.
7. Hur avslutas ett autogiro, och hur lång tid före förfallodagen måste det ske för att inget mer ska dras?
8. Tar ni ut någon avgift av kunden för något betalsätt eller för pappersfaktura? Kan avgiften i så fall stängas av för våra kunder?

**Vad som trycks på fakturan**

9. Vilka av fälten vi skickar trycks på kundens faktura? Vi undrar särskilt över `message` och `description` på skulden, fakturaraderna i `debtRows`, `extraFields` på fakturan, kunden och skulden, samt `note`. Skicka gärna ett exempel på en färdig faktura från testmiljön.
10. Vad är maxlängden för `message`? Bevaras radbrytningar, och blir en webbadress klickbar i den digitala fakturan? Vad händer om texten är för lång: kortas den eller avvisas fakturan?
11. Finns det ett annat fält eller en baksida för längre text, till exempel om energikällor, klagomål, konsumentrådgivning och jämförelse av förbrukning?
12. Kan vi bifoga vår egen PDF så att kunden får den tillsammans med fakturan? Är det `document` med `fileDataBase64` som ska användas? Vilken `documentType`, vilka filformat och vilken största filstorlek gäller, och följer bilagan med i alla kanaler (e-post, papper, e-faktura)?
13. Trycks säljaren på fakturan med juridiskt namn, organisationsnummer, momsregistreringsnummer, adress och uppgiften om F-skatt? Från vilka fält hämtas de: `claimantName`, `creditorReference`, `extraFields` eller er egen registrering av oss?
14. Kan säljarens telefonnummer, e-postadress och webbplats tryckas, och var skickar vi dem?
15. Kan vi hämta den färdiga fakturan som PDF, precis som kunden fick den, genom `GET /v1/Invoices/{guid}`?

Om det finns aktuell dokumentation som svarar på frågorna räcker det bra med en hänvisning. Vi tar också gärna ett kort möte.

Tack på förhand!

Med vänlig hälsning
[Namn]
[Bolag]
[Telefon och e-post]

---

## Mejl 2: Nordfin

**Ämne:** Frågor om betalsätt och fakturainnehåll i fakturafilen (XML)

Hej!

Vi lämnar elfakturor till er som XML-fil enligt er testfilsspecifikation (`Testfile_Specification_v1`), med tillägget `Electricity`. Enligt ellagen ska våra kunder kunna välja mellan flera betalningssätt, och fakturan ska innehålla viss information. Vi vill därför stämma av några saker med er, så att filen innehåller rätt uppgifter. Svara gärna direkt under varje fråga.

**Betalsätt**

1. Vilket element i filen anger hur kunden betalar: bankgiro med OCR-nummer, autogiro, e-faktura i internetbanken, Swish eller kort? Vilka värden är tillåtna? I dag skickar vi bara `Delivery` med värdet `EMAIL` eller `PRINT`, och det anger hur fakturan skickas.
2. Vilka av betalsätten kan ni erbjuda enligt vårt avtal?
3. Hur ändras betalsättet för en befintlig kund mellan två fakturor: i nästa fakturafil, i en separat fil eller på annat sätt?
4. Vilken kvittens får vi när ett betalsätt är ändrat?
5. Från vilken faktura gäller ändringen? Vad händer med fakturor som redan är inlästa?
6. Autogiro: vem hämtar in och förvarar kundens medgivande? Hur får vi veta att det är godkänt, nekat eller återkallat? Vi vill inte ta emot kontonummer, bara status och en maskerad referens.
7. Hur avslutas ett autogiro, och hur lång tid före förfallodagen måste det ske för att inget mer ska dras?
8. Vem skapar OCR-numret? Elementet `PaymentReference` är tomt i våra filer i dag. Ska vi fylla i det, eller sätter ni numret och skickar det tillbaka?
9. Tar ni ut någon avgift av kunden för något betalsätt eller för pappersfaktura? Kan avgiften i så fall stängas av för våra kunder?

**Vad som trycks på fakturan**

10. Vilka element i filen trycks på kundens faktura? Vi undrar särskilt över allt i `Electricity` (förbrukning, period, elområde, anläggningar och avtal) och raderna i `InvoiceSpecification`. Skicka gärna ett exempel på en färdig faktura.
11. Finns det ett element för ett fritt meddelande till kunden? Vad heter det, vad är maxlängden, och bevaras radbrytningar och webbadresser? Vad händer om texten är för lång?
12. Finns det plats för längre text, till exempel om energikällor, klagomål, konsumentrådgivning och jämförelse av förbrukning?
13. Kan vi bifoga vår egen PDF så att kunden får den tillsammans med fakturan? Hur lämnas den och hur kopplas den till rätt faktura? Vilken största filstorlek gäller, och följer bilagan med både i e-post och på papper?
14. Trycks säljaren på fakturan med juridiskt namn, organisationsnummer, momsregistreringsnummer, adress och uppgiften om F-skatt? Filen innehåller i dag `ClientId` men inga andra uppgifter om säljaren. Hämtar ni dem från er registrering av oss, eller ska de skickas i filen?
15. Kan säljarens telefonnummer, e-postadress och webbplats tryckas, och hur lämnar vi dem?
16. Tar er inläsning emot ett element för uppsägningstid i dagar? I dag skickar vi bara `NoticeMonths`.
17. Kan vi hämta den färdiga fakturan som PDF, precis som kunden fick den?

Om det finns en nyare specifikation än `Testfile_Specification_v1` tar vi gärna emot den. Vi tar också gärna ett kort möte.

Tack på förhand!

Med vänlig hälsning
[Namn]
[Bolag]
[Telefon och e-post]
