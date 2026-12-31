# Aktivera ett bolag

## Nytt uppdragsbolag

Börja i **Bolag** som plattformsadministratör. Skapa bolaget med organisationsnummer, kontaktadress och den första administratörens adress. Inbjudan behandlas automatiskt. Administratören måste acceptera den med sitt eget konto. Välj sedan det nya bolaget och kontrollera namnet innan du sparar.

1. På **Bolagskortet** fyller du i juridiskt namn, adresser, support, kundtjänst, fakturavillkor, klagomål och dataskydd. Låt behörig granskare bekräfta uppgifterna. Kontrollera avsändaradressen och starta domänverifieringen. Följ leverantörens DNS-anvisningar och välj kontroll på nytt. En påbörjad verifiering räcker inte.
2. Registrera bolagets egna id för test och produktion, rollen elhandlare, eSett-status och teknisk kontakt i **Aktörstester**. Kontrollera också **Produktions Application Reference** mot den godkända processen. För provets leverantörsbyte användes `23-DDQ-PRODAT`. Om en äldre ruttguide sparat enbart `PRODAT` kan kontrollen ange att avsändarinställning saknas. Kontrollera profilen och gör om berörda prov innan du fortsätter. I **/admin/ediel/ny-elhandlare** väljer du uppdragsbolaget och anger ombudets separata id. Spara och förbered uppdraget. Kontrollera att guiden visar rätt gemensam brevlåda.
3. I **/admin/ediel/ombud** registrerar du avtalsreferenser, omfattning, fullmakt, personuppgiftsbiträde, startanmälan och underlag för ombud och uppdragsbolag. Kontrollera datumen mot respektive handling.
4. Spara primär balansansvarig på bolagskortet och ange alla nätområden i guiden. En registrator anger för varje område nätägare, balansansvarig, riktning, giltighet, källhänvisning och version samt bifogar underlaget. En annan handläggare med granskningsrätt prövar varje rad i **/admin/ediel/signed-brp-declarations**. Två områden med båda riktningarna ger fyra beslut. Saknas en åtgärd, kontrollera handläggarens bolagsmedlemskap och behörighet. Ytterligare inbjudningar skickas av det schemalagda jobbet.
5. Kontrollera mottagningsvillkor, priser och faktureringspartner för rätt miljö. Vid filexport visar guiden den valda partnern som `file_export (ready)`. Det är inget medgivande till utskick.
6. Aktivera det granskade ombudet. Använd **/admin/ediel/system-tests** för de separata testprofilerna. Kontrollera bolagets test-id, testbrevlåda, testmotpart och testpaket. Följ sedan stegen om aktörsprov och plattformens gemensamma prov nedan.

### När bolaget fortfarande står under anslutning

* Skapa webbplatsanslutningen på **/admin/platform/api-clients**. Om kontrollen stannar eftersom bolaget ännu inte är aktivt, kontrollera att rätt klient finns i listan med **Inte live**. Under **Avancerat** kontrollerar du **Diagnostisera hemsidans avtal** och väljer **Spara avancerat**. Standardvalet i provet saknade denna behörighet, vilket blockerade bolagets aktivering.
* Skapa och publicera en avtalsversion under **Avtal**. Välj **Publicera på hemsidan**. Vid beskedet att kanalen sparats men att avtalet fortfarande inte är tillgängligt, fortsätt i **Bolag**. Skapa ingen dubblett. Om en annan orsak visas behöver du rätta den först.
* Aktivera bolaget i bolagslistan. Kontrollera avtalets tillgänglighet igen. **Sätt live / revalidera** för webbplatsen prövar separat bland annat publicerade juridiska texter, kundautomation och anläggningsuppslag. Ett aktiverat bolag kan därför ha en webbplats som fortfarande är stängd.
* Öppna **/admin/ediel/route-readiness**. Kontrollera bolag och miljö. För verifierade nätägare hanterar systemet de fasta rutterna enligt avsnittet nedan. Kontrollera även att kvittensrutterna går till rätt brevlåda.
* Provkör på bolagets driftsida med rätt roll, meddelandetyp, kod och rutt. Läs igenom allt som omfattas innan superadmin väljer **Kontrollera och aktivera**. Verifiera **Bolaget är i drift**. Vid saknad testrutt kontrollerar du att testprofilen har sparats för bolagets egen roll.
* I **/admin/ediel/route-readiness** kan två rutter från guiden stå kvar som stängda mallar. De saknar fast mottagare. Kontrollera den operativa rutten för rätt nätägare, kod och miljö. En stängd rutt till en bestämd motpart kräver egen granskning.

### Kontrollera vilka avsändare som är godkända

Kontrollera att rätt bolag, Ediel-id, miljö och roll visas. När en superadmin godkänner bolaget prövas även de aktiva avsändarprofilerna för produktion. Varje roll behöver ett godkänt aktörstest. Ett annat id eller en annan roll får inget godkännande genom beslutet.

Ett tidigare godkänt bolag kan fortfarande ha en låst profil. Öppna då bolaget i **/admin/platform/go-live**. En superadmin granskar underlaget, gör om provkörningen och väljer **Slutför godkännandet**. Kontrollera resultatet på driftsidan och den fasta rutten i **/admin/ediel/route-readiness**. Vid ändrade uppgifter följer du avsnittet om återaktivering.

### Första kunden

En plattformsadministratör öppnar det aktiva bolagets kort och kontrollerar **Egen elleverantör**. Första gången bekräftar administratören bolagets organisationsnummer och väljer **Registrera bolaget som egen elleverantör**. Ladda om kundkortet och kontrollera att rätt namn visas som ny leverantör. Öppna **/admin/network-owners** och välj **Kontrollera nätägare** om nätägarens underlag behöver kontrolleras.

Publicera först erbjudandet för intern försäljning. Kontrollera att avtalsversionen har ett pris för kundens elområde. Ett individuellt pris kräver särskild prisbehörighet. Utgå alltid från kundens avtal.

Välj rätt bolag i **/admin/customers/intake**. Registrera kunden, anläggningen, mätpunkten, den verifierade nätägaren, nätområdet och elområdet. Fyll i kundens fakturaadress. Om den är samma som anläggningens adress väljer du **Fakturaadress samma som eladress**. Välj leverantörsbyte och kontrollera startdatumet mot avtalet. Ange fakturaavgift även om den är 0 kr när du registrerar ett individuellt fast pris. Bifoga signerat avtal och signerad fullmakt som två separata handlingar. Om kunden redan har registrerats men dokument behöver granskas, öppna kundkortet och fortsätt där.

För kunder med katalogpris provar vi både inskannade avtal och digital signering. Om en kund sparats med ofullständigt prisunderlag öppnar en behörig handläggare **Kontrollera ofullständigt prisunderlag** under avtalet på kundkortet. Jämför prisdelar, elområde, datum och kund mot originalet och bifoga det signerade avtalet. Välj **Avvikelse eller osäkerhet, skapa ärende** om underlagen skiljer sig. Skapa inte om kunden och ändra inte priset för att komma vidare.

När nätägaren har bekräftat bytet och startdagen har kommit väljer du **Slutför leverantörsbyte**. Kontrollera att sidan visar **Leverantörsbytet är slutfört.** Vid ny import av ett inskannat avtal kopplas priskvittots kontrollsumma till avtalet. Avviker kontrollsumman avbryts importen. Äldre avtal måste granskas separat.

Handläggaren ser namn på bolagets egna och gemensamma verifierade nätägare. Saknas nätägaren, be en plattformsadministratör kontrollera registret, Ediel-id och rutten. Välj inte ett annat nät för att komma vidare. Välj elområde i listan och ange nätområdeskoden från underlaget. Kontrollera att samma område har registrerat balansansvar.

På kundkortet finns det inskannade originalet under **Fullmakt och komplett avtal**. Under **Avtal** kontrollerar du att **Ladda ner verifierad avtals-PDF** öppnar samma handling. Om arkivkopian saknas för ett tidigare avtal eller om importen avbröts, välj **Skapa arkivkopia** på det avtalet. Originalet ligger kvar. Vid fel, kontrollera filtyp och storlek. Original och arkivkopia av inskannade avtal får vara högst 10 MiB vardera. Vid avvikande innehåll ska ärendet utredas utan att originalet ersätts eller kunden registreras på nytt.

Den fullmakt som registreras i kundintaget gäller uppgiftsinhämtning. Vid **Fullmakt saknas** i **/admin/operations/tasks** behöver du kontrollera vilket uppdrag kunden har lämnat. När du har en separat undertecknad fullmakt för bytet, ladda upp den under **Fullmakt och komplett avtal** på kundkortet. Välj rätt anläggning och kundens signerade avtal under **Avtal för leverantörsbyte**. Ange vem som skrivit under, signeringsdatum och giltighetstid. Välj **Leverantörsbyte** under **Fullmaktens omfattning** om handlingen styrker det. Lämna automatiska utskick avstängda under provet.

För en kund som ska signera digitalt behöver det valda erbjudandet vara publicerat för intern försäljning. Kontrollera kundens e-postadress och välj **Skicka avtal för signering**. Kunden läser villkoren, kontrollerar anläggningen, tar ställning till fullmakten och signerar via sin personliga länk. Kontrollera **Avtalet är signerat**. Välj **Ladda ner verifierad avtals-PDF** under **Avtal** på kundkortet och kontrollera att rätt avtal öppnas.

### Registrera underlaget för bytet

Starta bytet från kundkortet när både avtalet och fullmakten är i ordning. Vid vanligt leverantörsbyte ska du lämna inflyttningsdatumet tomt. Har kunden valt datum gäller det. Om datumet har passerat eller ligger för nära behöver du bekräfta ett nytt datum med kunden. Vid **Snarast** räknas den tidigaste möjliga starten om när bytet förbereds. Kontrollera kund, anläggning, ny elleverantör och önskad leveransstart i **/admin/operations/switches**.

1. Öppna **/admin/ediel/contract-originals** i rätt bolag. Registrera kunduppgifter och begärd mätmetod. Ange avtals-id, miljö, version och var i avtalet uppgiften står. Använd samma signerade PDF för båda uppgifterna. Kontrollera datumet då kunduppgifterna börjar gälla.
2. En annan handläggare granskar underlaget och fattar beslut för varje uppgift. Vid stopp, kontrollera att uppgifterna gäller rätt avtal och att balansansvarig har godkänts för samma nätområde.
3. När uppgifterna är styrkta förbereder köjobbet meddelandet. En köad begäran kan fortfarande sakna Z03. Läs i så fall ärendet och följ länken för att rätta det som saknas. Öppna sedan bytet och välj **Kontrollera uppgifter**. I **Händelser** kan en behörig handläggare välja **Kontrollera avtalsoriginal**. Om länken bara öppnar kundkortet, kontrollera valt bolag, läsrätt och vilket avtal ärendet gäller. Om en äldre köpost saknar koppling till rätt byte och miljö behöver en plattformsansvarig kontrollera den.
4. En behörig handläggare i bolaget kan även välja **Förbered utskick** om begäran står i kön utan meddelande. Finns det redan ett Z03 ska du följa det meddelandet. Vänta på nätägarens bekräftelse innan du räknar leveransen som aktiv.

### Mätvärden och fakturaunderlag

* På **/admin/metering** kunde handläggaren registrera ett historiskt mätvärde på 1,25 kWh för den första kundens punkt. Under **/admin/billing** gav **Uppdatera fakturaunderlag** för en månad före leveransstart inga fakturautkast. Efter den simulerade sändningen visade det första bytet nätägarens bekräftade startdatum och väntade till svensk midnatt. Kontrollera att anläggnings-id i intaget stämmer med mätpunktens id. För nya kunder med samma giltiga svenska anläggnings-id i båda fälten sparas det nu även på mätpunktens Ediel-koppling. Äldre rader ändras inte av intaget.
* Kontrollera att APERAK hör till rätt bolag och rätt original. En gemensam nätägare ska ha kvar sin koppling i svaret. Vid flera möjliga träffar behöver du kontrollera vilket Ediel-id och vilken miljö som hör till rutten.
* Kontrollera att nätägarens E66 gäller rätt kund och mätpunkt under leveransen. Utan styrkt historik för utfärdaren väntar värdena på granskning. Registrera inga dubbla mätvärden och skapa ingen lokal kopia av en gemensam nätägare.

### Öppna första fakturautkastet

1. Välj rätt bolag under **/admin/billing/settings**. Kontrollera betalningstid, leveranssätt, OCR och betalningsreferens. Välj **Spara faktureringsinställningar**. I provet användes 30 dagar, leverans enligt kundens avtal, OCR från fakturanumret och OCR som betalningsreferens.
2. Välj leveransmånaden under **/admin/billing**. När mätvärdena har kontrollerats och underlaget är prissatt väljer du **Uppdatera fakturaunderlag**.
3. Om raden visar **Förbereds** finns ännu inget färdigt utkast att granska. Kontrollera att raden visar **Klar för granskning** och att **Visa faktura** leder till rätt faktura. Jämför kund, period, förbrukning och belopp med underlaget. Stanna före godkännande och utskick i provet.

I det lokala provet med simulerad historik innehöll den första leveransdagen 96 kvartsvärden om 1 kWh vardera. Vid 100 öre per kWh blev utkastet 96 kr före moms och 120 kr inklusive moms. Det tidigare manuella värdet ingick inte.

### Lokalt prov för ett nytt bolag

```sh
NODE_OPTIONS="--require=$PWD/scripts/lib/unit-loopback-network-boundary.cjs" node_modules/.bin/vitest run --maxWorkers=1 --testTimeout=300000 --hookTimeout=300000 __tests__/r4456-new-principal-lifecycle.test.ts
```

Provet använder syntetiska uppgifter, serverrenderade sidor, formuläråtgärder och PGlite. Databasen börjar utan bolag. Plattformens gemensamma aktörsregister, systemversion, roller, konton, certifikat och brevlåda finns på plats. De två bolagsrollerna har förberedda behörigheter för registrering respektive granskning. I provet har driftchefen dessutom rätt att registrera ett individuellt pris och att hantera kommunikation och driftärenden. Provplattformens behörigheter gäller bara där. Inbjudans efterjobb och den schemalagda behandlingen av efterföljande inbjudningar är systemsteg.

Inloggning, e-posttjänst, domänkontroll, certifikatuppslag och portalresultat simuleras lokalt. En andra provkund får sin signeringslänk i en inkorg i minnet. Den lokala lagringstjänsten behåller uppladdade filer i minnet och registrerar deras faktiska sökväg, filtyp och byteantal i tjänstens objektkatalog. Inga meddelanden eller filer lämnar provmiljön.

### Fortsatt prov med lokal PostgreSQL

Provet körs på GitHub i flödet **New principal native**, med de tre varianterna av `R4456_SIMULATED_ISSUER`. Flödet blir rött om något prov saknas, hoppas över eller misslyckas. Bara där skickas Z03, tas Z04 emot, slutförs bytet, tas första leveransdygnets E66 emot och öppnas fakturaunderlaget eller hålls filen.

Lokalt behövs PostgreSQL 17 med `initdb`, `pg_ctl` och `postgres` i PATH, en C-kompilator och drivrutinen `pg` i en separat mapp. Kör som vanlig användare. Skriptet skapar en tom instans i en egen mapp direkt under `/tmp`, läser in schemat och alla senare migreringar och tar bort allt vid avslut. Instansen har bara en lokal socket. Ingen extern databas används.

Bara databasprocessens klocka går att ställa fram. Den läser antalet sekunder ur filen `seconds` i mappen, 0 till 31 622 400, och fortsätter sedan att gå. Datorns klocka ändras inte.

```sh
for issuer in 0 1 2; do
  PG_MODULES="$deps/node_modules" R4456_SIMULATED_ISSUER=$issuer bash scripts/r4456-new-principal-native.sh
done
```

Provet skiljer nätägarens bekräftelse från den interna aktiveringen. Det kontrollerar ett positivt APERAK med rätt nätägare och ett slutfört byte på startdagen. De tre varianterna skiljer sig i hur nätföretaget bakom mätvärdena styrks:

| `R4456_SIMULATED_ISSUER` | Avsändare | Resultat |
| --- | --- | --- |
| `0` | Brevet kommer från nätföretagets registrerade adress. Inget är registrerat i förväg. | Brevets egna kontroller styrker avsändaren. Alla 96 värden sparas och blir ett fakturautkast. |
| `1` | Samma brev, och en syntetisk extern utfärdare har dokumenterat nätföretagets historik. | Samma resultat. Provet visar inte att en handläggare kan registrera historiken i gränssnittet. |
| `2` | Samma mätvärden från en okänd adress. | Filen hålls och får ett granskningsärende. Inga värden sparas, inget underlag skapas och inget fakturautkast skrivs. |

Samtliga transportsteg körs lokalt.

## Godkänn för produktion utan bilaga

Använd den här vägen när aktörstesterna är godkända men skärmbild, fil eller testdatum saknas. Har du bevisen kan du i stället följa stegen om aktörstesten längre ned. Båda vägarna ger samma rätt att sända.

1. Logga in som **superadmin** och öppna bolaget från **/admin/platform/go-live**. En vanlig plattformsadministratör eller bolagsadministratör ser läget men kan inte godkänna.
2. Läs uppgifterna under **Godkänn för produktion**. Kontrollera bolagets Ediel-id, id i UNB och Ediel-adress. System och version är frivilliga i intyget. Kontrollera alltid att proven gäller systemet och versionen som används i drift. Rätta felaktiga uppgifter på respektive sida och läs om godkännandet.
3. Kontrollera rollerna. Bolagets registrerade roller är förvalda. Ta bort krysset för en roll eller meddelandetyp som inte är testad.
4. Saknas plattformens gemensamma prov (TGT eller RESTORE_REPLAY) finns de som egna kryss. De gäller sedan alla bolag.
5. Kryssa i att alla valda aktörstester är godkända och välj **Godkänn för produktion**. Hänvisning, testdatum och anteckning är frivilliga.

Systemet gör därefter de tekniska kontrollerna och en provkörning utan utskick. Är allt klart blir bolaget aktivt direkt. Annars sparas godkännandet och sidan visar vad som återstår, med en länk till varje sak. När det sista finns blir bolaget aktivt av sig självt, efter att du har sparat eller vid nästa schemalagda körning. Du behöver inte trycka igen.

| Fråga | Svar |
| --- | --- |
| Hur visas godkännandet? | Som **intygat av superadmin utan bilaga**, med namn, tid, roller och uppgifter. Det visas aldrig som ett portalbevis. |
| Vad måste finnas innan jag kan godkänna? | Ett Ediel-id och minst en registrerad roll för produktion. Ediel-adressen kan fyllas i senare och krävs före start. Tomma fält för system och version hindrar inte start med ett nytt intyg. De första värdena som registreras knyts till godkännandet. |
| Mitt äldre intyg väntar på system och version. Vad gör jag? | Kontrollera proven och rollerna på nytt. Välj **Godkänn för produktion** igen om du vill fortsätta utan att fylla i system och version. Äldre intyg behåller sina tidigare villkor. |
| När krävs ett nytt godkännande? | När Ediel-id, id i UNB, ombud, Ediel-adress, roll, system eller version ändras. Systemuppdateringar och nya regelversioner påverkar det inte. |
| Vad händer om jag ändrar system eller version? | **/admin/ediel/readiness** visar hur många intyg som avslutas innan du sparar. De bolagen behöver godkännas på nytt. |
| Skickas något? | Själva godkännandet skickar inget. Finns stoppade meddelanden måste du först läsa och bekräfta just dem, eftersom de köas när bolaget blir aktivt. |
| Kan jag ångra? | Ja. Välj **Ta tillbaka godkännandet** och skriv varför. Bolaget får då inte sända nya affärsmeddelanden förrän det finns ett nytt godkännande eller ett godkänt bevis. |

Pausas eller spärras ett bolag efter att det varit i drift startar det inte av sig självt. Använd **Återuppta** eller följ avsnittet nedan.

## Återaktivering efter ändrade uppgifter

Använd den här vägen när bolaget tidigare varit i drift och har spärrats efter en ändring (`configuration_changed`). Börja med att öppna bolaget från **/admin/platform/go-live**. Läs vad som har ändrats under **Godkänn med bevis från Edielportalen**. Kontrollera bolag och miljö före varje steg.

Bolaget i exemplet är elhandlare och transportombud åt andra elhandlare. Samma Ediel-id används för den egna elhandeln och för transporten. För egna leveranser väljer du **elhandlare**. Uppdragsbolagen behåller sina egna juridiska id, testresultat och godkännanden. Att köra transporten ger ingen rätt att aktivera dem.

## 1. Förbered och registrera aktörstesten

En plattformsadministratör öppnar **/admin/ediel/readiness**. Gör detta per meddelandetyp och roll som ska användas. I exemplet behöver elhandlaren både PRODAT och UTILTS. De svenska tiderna avser det faktiska provet.

| Avsnitt och fält | Vad du gör | Om något saknas eller avviker |
| --- | --- | --- |
| Förbered aktörstestet · Bolag, Aktörsroll, Meddelandefamilj | Välj eget bolag, Elhandlare, och rätt familj. | Bolag och roll krävs. Kontrollera familjen som är förvald. |
| Godkännandeversion, Testansvarigs namn och Testansvarigs e-post | Ange version och kontaktuppgifter till den som utför provet. | Versionen krävs när alla fyra förberedelser är bekräftade. Hämta den i Edielportalen. |
| Testresurs bekräftad, Inloggning i Edielportalen bekräftad, Affärssystem valt, System för meddelandeutbyte valt | Kontrollera de fyra förberedelserna och välj **Spara förberedelserna**. | En tom ruta ger ofullständiga förberedelser. Även med fyra kryss krävs ett godkänt portalbevis. |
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

En provkörning ger ingen sändrätt. Bolagets uppgifter, balansansvar, eSett, brevlåda, certifikat och aktiva sändvägar måste stämma. För en fast mottagare behöver adressen vara entydig. När S/MIME krävs ska mottagarcertifikatet vara giltigt. En lyckad provkörning öppnar inga rutter.

## 4. Pröva produktionsrutterna

### Verifierade nätägare

På **/admin/ediel/actors** granskar en plattformsadministratör aktörerna gemensamt för alla bolag. Förhandsgranska den aktuella registerfilen. Granska ändringar av identitet, mottagare, adress och underadress innan du godkänner importen. Nya och ändrade uppgifter kan behöva granskas. Använd **Verifiera för kundflöde** först när underlaget stämmer. En godkänd import ger i sig ingen sändrätt.

Vid ett nytt godkännande med **Godkänn för produktion** förbereder systemet vägar för de godkända rollerna och meddelandetyperna. För bolag i drift kompletterar den schemalagda kontrollen vägarna i omgångar. Den körs var tionde minut. Nya nätägare tas med när den gemensamma kontrollen av bland annat adress, certifikat och sändrätt är klar. Den fullständiga aktörskontrollen körs dagligen. Du behöver inte lägga in nätägaren för varje bolag.

PRODAT och UTILTS prövas var för sig. En nätägare som bara är godkänd för mätvärden kan därför få en UTILTS-väg. Bolagets identitet, roll, eventuella ombud och brevlåda måste fortfarande stämma. En manuell stängning eller en oklar träff lämnas för granskning.

UTILTS till nätägare kräver alltid TLS. Använd dessutom S/MIME om bolaget och nätägaren har kommit överens om det. På **/admin/ediel/routes/legacy** väljer plattformsadministratören rätt bolag och en förberedd, stängd profil för nätägaren. Bekräfta avtalet under **UTILTS till nätägare** och ange avtalsreferensen. Välj `smime` och `required_encrypted`, ange mottagarens publika certifikat-id och markera att certifikat krävs. Spara och pröva profilen separat. Om certifikatet saknas eller är ogiltigt ska sändningen stoppas. Utan avtal lämnar du avtalsfälten tomma. PRODAT följer sina tidigare certifikatregler.

### Kontrollera kvarvarande rutter

Öppna **/admin/ediel/route-readiness** och läs **Produktionsrutter per bolag**. En plattformsadministratör väljer **Pröva och öppna bolagets rutter** för rätt bolag. Bolaget följer med knappen. Utan bolag går åtgärden inte att utföra.

Kontrollera kvarvarande stängda rutter och listan över motparter utan giltigt certifikat. Rätta mottagaruppgifterna eller ordna rätt certifikat. Kör igen om det återstår rutter. Kvittensrutter och affärsrutter prövas var för sig. Det går att göra en teknisk kontroll tidigt, men att en rutt är öppen betyder inte att bolaget får sända. Kontrollera bolagets eget läge på driftsidan.

## 5. Häv spärren och verifiera resultatet

Superadmin återvänder till **Godkänn med bevis från Edielportalen**. Läs vilka roller som omfattas. Välj **Roll, meddelandetyp och kod** samt **Produktionsrutt** igen. Valet används för kontrollen. Godkännandet omfattar samtliga godkända kombinationer i listan. Avbryt om listan inte stämmer.

Finns tidigare stoppade meddelanden måste superadmin först kontrollera dem och uttryckligen bekräfta omköningen. Om listan ändras måste den granskas på nytt. En omköning kan leda till verkliga utskick. I det lokala provet var kön tom.

Välj **Häv spärren och aktivera**. Systemet gör en ny kontroll och provkörning. Vid fel, läs om sidan och rätta det som saknas. Kontrollera att **Bolaget är i drift** visas och att rätt roller och meddelandetyper anges. Kundintaget och övriga bolag har egna beslut. Ett uttryckligen pausat bolag har en annan åtgärd, **Återuppta**.

## Lokalt prov

Kör `node_modules/.bin/vitest run --maxWorkers=1 __tests__/r4456-activate-blocked-company.test.ts`. Provet använder administratörssidornas renderade formulär, riktiga behörighetskontroller, formuläråtgärder och databasfunktioner. PGlite innehåller bara påhittade uppgifter. Sessionen och nätet är lokala. Certifikattjänsten, uppslaget av regelutgåva och externa provresultat är ersatta med provsvar. Inga meddelanden skapas eller sänds.
