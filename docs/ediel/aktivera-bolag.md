# Aktivera ett bolag

## Nytt uppdragsbolag

Börja i **Bolag** som plattformsadministratör. Skapa bolaget med organisationsnummer, kontaktadress och den första administratörens adress. Inbjudan behandlas automatiskt. Administratören måste acceptera den med sitt eget konto. Välj sedan det nya bolaget och kontrollera namnet innan du sparar.

1. På **Bolagskortet** fyller du i juridiskt namn, adresser, support, kundtjänst, fakturavillkor, klagomål och dataskydd. Låt behörig granskare bekräfta uppgifterna. Kontrollera avsändaradressen och starta domänverifieringen. Följ leverantörens DNS-anvisningar och välj kontroll på nytt. En påbörjad verifiering räcker inte.
2. Registrera bolagets egna id för test och produktion, rollen elhandlare, eSett-status och teknisk kontakt i **Aktörstester**. Kontrollera också **Produktions Application Reference** mot den godkända processen. För provets leverantörsbyte användes `23-DDQ-PRODAT`. Om en äldre ruttguide sparat enbart `PRODAT` kan kontrollen ange att avsändarinställning saknas. Kontrollera profilen och gör om berörda prov innan du fortsätter. I **/admin/ediel/ny-elhandlare** väljer du uppdragsbolaget och anger ombudets separata id. Spara och förbered uppdraget. Kontrollera att guiden visar rätt gemensam brevlåda.
3. I **/admin/ediel/ombud** registrerar du avtalsreferenser, omfattning, fullmakt, personuppgiftsbiträde, startanmälan och underlag för ombud och uppdragsbolag. Kontrollera datumen mot respektive handling.
4. Spara primär balansansvarig på bolagskortet och ange alla nätområden i guiden. En registrator anger för varje område nätägare, balansansvarig, riktning, giltighet, källhänvisning och version samt bifogar underlaget. En annan handläggare med granskningsrätt prövar varje rad i **/admin/ediel/signed-brp-declarations**. Två områden med båda riktningarna ger fyra beslut. Saknas en åtgärd, kontrollera handläggarens bolagsmedlemskap och behörighet. Ytterligare inbjudningar skickas av det schemalagda jobbet.
5. Kontrollera mottagningsvillkor, priser och faktureringspartner för rätt miljö. Vid filexport visar guiden den valda partnern som `file_export (ready)`. Det är inget medgivande till utskick.
6. Aktivera det granskade ombudet och förbered PRODAT och UTILTS i ruttguiden. Använd **/admin/ediel/system-tests** för de separata testprofilerna. Kontrollera bolagets test-id, testbrevlåda, testmotpart och testpaket. Följ sedan stegen om aktörsprov och plattformens gemensamma prov nedan.

### När bolaget fortfarande står under anslutning

* Skapa webbplatsanslutningen på **/admin/platform/api-clients**. Om kontrollen stannar eftersom bolaget ännu inte är aktivt, kontrollera att rätt klient finns i listan med **Inte live**. Under **Avancerat** kontrollerar du **Diagnostisera hemsidans avtal** och väljer **Spara avancerat**. Standardvalet i provet saknade denna behörighet, vilket blockerade bolagets aktivering.
* Skapa och publicera en avtalsversion under **Avtal**. Välj **Publicera på hemsidan**. Vid beskedet att kanalen sparats men att avtalet fortfarande inte är tillgängligt, fortsätt i **Bolag**. Skapa ingen dubblett. Om en annan orsak visas behöver du rätta den först.
* Aktivera bolaget i bolagslistan. Kontrollera avtalets tillgänglighet igen. **Sätt live / revalidera** för webbplatsen prövar separat bland annat publicerade juridiska texter, kundautomation och anläggningsuppslag. Ett aktiverat bolag kan därför ha en webbplats som fortfarande är stängd.
* Provkör på bolagets driftsida med rätt roll, meddelandetyp, kod och rutt. Läs igenom allt som omfattas innan superadmin väljer **Kontrollera och aktivera**. Verifiera **Bolaget är i drift**. Vid saknad testrutt kontrollerar du att testprofilen har sparats för bolagets egen roll.
* I **/admin/ediel/route-readiness** kan två rutter från guiden stå kvar som stängda mallar. De saknar fast mottagare. Kontrollera den operativa rutten för rätt nätägare, kod och miljö. En stängd rutt till en bestämd motpart kräver egen granskning.

### Första kunden

En plattformsadministratör öppnar det aktiva bolagets kort och kontrollerar **Egen elleverantör**. Första gången bekräftar administratören bolagets organisationsnummer och väljer **Registrera bolaget som egen elleverantör**. Ladda om kundkortet och kontrollera att rätt namn visas som ny leverantör. Öppna **/admin/network-owners** och välj **Kontrollera nätägare** om nätägarens underlag behöver kontrolleras.

Välj rätt bolag i **/admin/customers/intake**. Registrera kunden, anläggningen, mätpunkten, den verifierade nätägaren, nätområdet och elområdet. Välj leverantörsbyte och kontrollera startdatumet mot avtalet. Ange fakturaavgift även om den är 0 kr när du registrerar ett individuellt fast pris. Bifoga signerat avtal och signerad fullmakt som två separata handlingar. Om kunden redan har registrerats men dokument behöver granskas, öppna kundkortet och fortsätt där.

Den fullmakt som registreras i kundintaget gäller uppgiftsinhämtning. Vid **Fullmakt saknas** i **/admin/operations/tasks** behöver du kontrollera vilket uppdrag kunden har lämnat. När du har en separat undertecknad fullmakt för bytet, ladda upp den under **Fullmakt och komplett avtal** på kundkortet. Välj rätt anläggning och kundens signerade avtal under **Avtal för leverantörsbyte**. Ange vem som skrivit under, signeringsdatum och giltighetstid. Välj **Leverantörsbyte** under **Fullmaktens omfattning** om handlingen styrker det. Lämna automatiska utskick avstängda under provet.

För en kund som ska signera digitalt behöver det valda erbjudandet vara publicerat för intern försäljning. Kontrollera kundens e-postadress och välj **Skicka avtal för signering**. Kunden läser villkoren, kontrollerar anläggningen, tar ställning till fullmakten och signerar via sin personliga länk. Kontrollera **Avtalet är signerat**. Välj **Ladda ner verifierad avtals-PDF** under **Avtal** på kundkortet och kontrollera att rätt avtal öppnas.

Starta bytet från kundkortet när både avtalet och fullmakten är i ordning. Kontrollera kund, anläggning, ny elleverantör och önskad leveransstart i **/admin/operations/switches**. Välj **Öppna ärende** och **Förbered Z03**. Ett registrerat ärende räcker inte för att aktivera leveransen. Nätägaren måste bekräfta bytet.

### Kvarstående hinder i den lokala genomgången av 24.2

* När den fasta produktionsrutten för PRODAT Z03 har skapats kan sidan visa både **operativ route Ja** och **production lock locked**. Om **Godkänn första production-send** ger beskedet **Bolaget har redan godkänts för första utskicket** men profilen förblir låst behöver du eskalera ärendet till plattformsansvarig. Ange bolag, aktörsprofil, meddelandetyp och rutt. Fortsätt inte med någon sändning.
* Vid **Arkiverad avtals-PDF saknas** finns det uppladdade originalet under **Fullmakt och komplett avtal**. Välj **Ladda ner** vid rätt avtal. Originalet saknar en verifierad arkivkopia. Första kundens byte stoppades därför även med en giltig fullmakt för bytet (`23514 signed_pdf_not_archived_or_hash_mismatch`). Kontrollera **/admin/operations/switches** och be plattformsadministratören utreda arkivet för det befintliga avtalet. Registrera inte en ny kund och ändra inga behörigheter för att komma förbi stoppet.
* För den digitalt signerande kunden öppnades ett bytesärende. **Förbered Z03** stannade eftersom avsändarprofilen var låst och nätägarens rutt ännu inte klar för produktion. Inget Z03 skapades. Be plattformsansvarig kontrollera båda orsakerna för samma bolag och mottagare.
* På **/admin/metering** kunde handläggaren registrera ett historiskt mätvärde på 1,25 kWh för den första kundens punkt. Under **/admin/billing** gav **Uppdatera fakturaunderlag** för en månad före leveransstart inga fakturautkast. Det återstår att visa ett bekräftat byte, mottagning av nätägarens mätvärden under leveransperioden och första fakturautkastet.

### Lokalt prov för ett nytt bolag

```sh
NODE_OPTIONS="--require=$PWD/scripts/lib/unit-loopback-network-boundary.cjs" node_modules/.bin/vitest run --maxWorkers=1 --testTimeout=300000 --hookTimeout=300000 __tests__/r4456-new-principal-lifecycle.test.ts
```

Provet använder syntetiska uppgifter, serverrenderade sidor, formuläråtgärder och PGlite. Databasen börjar utan bolag. Plattformens gemensamma aktörsregister, systemversion, roller, konton, certifikat och brevlåda finns på plats. De två bolagsrollerna för balansansvar har förberedda behörigheter för registrering respektive granskning. Inbjudans efterjobb och den schemalagda behandlingen av efterföljande inbjudningar är systemsteg.

Inloggning, e-posttjänst, domänkontroll, certifikatuppslag och portalresultat simuleras lokalt. En andra provkund får sin signeringslänk i en inkorg i minnet. Den lokala lagringstjänsten behåller uppladdade filer i minnet och registrerar deras faktiska sökväg, filtyp och byteantal i tjänstens objektkatalog. Inga meddelanden eller filer lämnar provmiljön. De kvarstående stoppen ovan kontrolleras uttryckligen även vid grön provkörning.

## Återaktivering efter ändrade uppgifter

Använd den här vägen när bolaget tidigare varit i drift och har spärrats efter en ändring (`configuration_changed`). Börja med att öppna bolaget från **/admin/platform/go-live**. Läs vad som har ändrats under **Godkänn bolaget för produktion**. Kontrollera bolag och miljö före varje steg.

Bolaget i exemplet är elhandlare och transportombud åt andra elhandlare. Samma Ediel-id används för den egna elhandeln och för transporten. För egna leveranser väljer du **elhandlare**. Uppdragsbolagen behåller sina egna juridiska id, testresultat och godkännanden. Att köra transporten ger ingen rätt att aktivera dem.

## 1. Förbered och registrera aktörstesten

En plattformsadministratör öppnar **/admin/ediel/readiness**. Gör detta per meddelandetyp och roll som ska användas. I exemplet behöver elhandlaren både PRODAT och UTILTS. De svenska tiderna avser det faktiska provet.

| Avsnitt och fält | Vad du gör | Om något saknas eller avviker |
| --- | --- | --- |
| AGT readiness · Bolag, Aktörsroll, Meddelandefamilj | Välj eget bolag, supplier / DDQ för elhandel, och rätt familj. | Bolag och roll krävs. Kontrollera familjen som är förvald. |
| Approval version, Testresurs namn och Testresurs e-post | Ange version och kontaktuppgifter till den som utför provet. | Frivilliga uppgifter. Utan dem får nästa handläggare leta upp testansvarig. |
| Testresurs bekräftad, Edielportalen-login bekräftad, Application system valt, EDI system valt | Kontrollera de fyra förberedelserna och välj **Spara readiness**. | En tom ruta ger ofullständiga förberedelser. Även med fyra kryss krävs ett godkänt portalbevis. |
| System och version i Edielportalen · System och Version | Kontrollera plattformens systemnamn och version för PRODAT respektive UTILTS. Båda krävs. | Fel system gör beviset oanvändbart. En ändring i ett redan registrerat system påverkar även andra bolag. Ändra bara vid ett verkligt systembyte. |
| Registrera portalens status · Bolag och roll, Meddelandetyp | Välj samma bolag, roll och familj som i portalprovet. | Provet gäller bara den valda kombinationen. |
| Portalens status, När portalen visade det | Registrera det verkliga resultatet och datum med svensk tid. | Under test och Ej godkänd ger ingen rätt till produktion. Framtida, ogiltig eller tvetydig tid godtas inte. Efter ändring behövs ett nytt bevis. |
| Länk till skärmbild eller fil | Ange en unik hänvisning till det lagrade resultatet för just det provet. | Godkänd kräver bevis. Ett bevis från ett annat bolag får inte återanvändas. |
| Bolagets Ediel-id, Id i UNB, Ombudets Ediel-id | För egna leveranser är de två första bolagets eget id. Lämna ombudet tomt när bolaget sköter transporten självt. | Vid transport åt en annan elhandlare är första id:t uppdragsbolagets. Kontrollera UNB och ombud mot uppdraget. En avvikelse eller oklar identitet hindrar godkännande. |
| Ediel-adress, System och Version | Skriv av just det som provats i portalen. Jämför med uppgifterna i drift. | Vid avvikelse behöver rätt inställning eller nytt prov ordnas. Kontrollera också eventuell varning om faktisk avsändaradress. |

En **superadmin** jämför resultat, datum och underlag i **Status per bolag, roll och meddelandetyp** och väljer **Godkänn beviset**. Kontrollera att rätt rad blivit godkänd. Om beviset ändrats medan sidan var öppen måste du läsa det igen. Låt inställningen för nya affärer och markeringarna av testbolag vara orörda.

## 2. Kontrollera plattformens gemensamma prov

På bolagets sida **/admin/platform/go-live/[companyId]** kontrollerar superadmin TGT och RESTORE_REPLAY. Ersätt [companyId] med bolagets id, eller välj bolaget i listan. Ett giltigt plattformsbevis gäller alla bolag. Registrera bara verkliga resultat och återanvänd ett befintligt giltigt godkännande.

| Fält | Vad du gör | Vid fel |
| --- | --- | --- |
| Extern referens, Dokument- eller bevisreferens | Ange ärendet eller provet och platsen för rapporten. | Båda krävs för godkännande. |
| Testdatum, Giltig till | Ange provets svenska datum och tid. Ange slutdatum och tid om det finns. | Testdatum krävs och måste vara passerat. Utgånget bevis godtas inte. |
| Tidsval vid omställning till vintertid | Välj första eller andra tillfället för en tid som förekommer två gånger. Låt automatiskt stå kvar för entydig tid. | En oklar eller obefintlig tid måste rättas. |
| Bekräftelse | Skriv `APPROVE EVIDENCE` och välj **Godkänn för hela plattformen**. | Fel text eller otillräcklig behörighet lämnar beviset oförändrat. |

Övriga kontroller hämtas eller mäts automatiskt. Om de underkänns ska ansvarig för plattformen rätta orsaken. Hitta inte på ett manuellt bevis.

## 3. Provkör utan utskick

Under **Guidade åtgärder** på bolagets driftsida kan en plattformsadministratör använda **Kör dry run**. Välj en godkänd kombination i **Roll, meddelandetyp och kod**. Välj sedan **Produktionsrutt** för samma bolag och meddelandetyp. En saknad kombination, ett saknat prov eller fel rutt stoppar provkörningen. Följ orsaken på sidan och prova igen efter rättning.

En provkörning ger ingen sändrätt. Bolagets uppgifter, balansansvar, eSett, brevlåda, certifikat och aktiva sändvägar måste stämma. För en fast mottagare behöver adressen vara entydig och mottagarcertifikatet giltigt. En lyckad provkörning öppnar inga rutter.

## 4. Pröva produktionsrutterna

Öppna **/admin/ediel/route-readiness** och läs **Produktionsrutter per bolag**. En plattformsadministratör väljer **Pröva och öppna bolagets rutter** för rätt bolag. Bolaget följer med knappen. Utan bolag går åtgärden inte att utföra.

Kontrollera kvarvarande stängda rutter och listan över motparter utan giltigt certifikat. Rätta mottagaruppgifterna eller ordna rätt certifikat. Kör igen om det återstår rutter. Kvittensrutter och affärsrutter prövas var för sig. Det går att göra en teknisk kontroll tidigt, men att en rutt är öppen betyder inte att bolaget får sända. Kontrollera bolagets eget läge på driftsidan.

## 5. Häv spärren och verifiera resultatet

Superadmin återvänder till **Godkänn bolaget för produktion**. Läs vilka roller som omfattas. Välj **Roll, meddelandetyp och kod** samt **Produktionsrutt** igen. Valet används för kontrollen. Godkännandet omfattar samtliga godkända kombinationer i listan. Avbryt om listan inte stämmer.

Finns tidigare stoppade meddelanden måste superadmin först kontrollera dem och uttryckligen bekräfta omköningen. Om listan ändras måste den granskas på nytt. En omköning kan leda till verkliga utskick. I det lokala provet var kön tom.

Välj **Häv spärren och aktivera**. Systemet gör en ny kontroll och provkörning. Vid fel, läs om sidan och rätta det som saknas. Kontrollera att **Bolaget är i drift** visas och att rätt roller och meddelandetyper anges. Kundintaget och övriga bolag har egna beslut. Ett uttryckligen pausat bolag har en annan åtgärd, **Återuppta**.

## Lokalt prov

Kör `node_modules/.bin/vitest run --maxWorkers=1 __tests__/r4456-activate-blocked-company.test.ts`. Provet använder administratörssidornas renderade formulär, riktiga behörighetskontroller, formuläråtgärder och databasfunktioner. PGlite innehåller bara påhittade uppgifter. Sessionen och nätet är lokala. Certifikattjänsten, uppslaget av regelutgåva och externa provresultat är ersatta med provsvar. Inga meddelanden skapas eller sänds.
