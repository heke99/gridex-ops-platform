# Aktivera ett bolag efter ändrade uppgifter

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
