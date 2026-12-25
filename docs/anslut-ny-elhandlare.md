# Anslut ett nytt uppdragsbolag

Handbok för dig som är superadministratör i Gridex.

Ett uppdragsbolag använder Gridex som ombud. Bolaget har egna kunder,
avtal och ett eget Ediel-id. Gridex sköter transporten av meddelandena.
Kontrollera därför alltid **bolag och miljö** innan du sparar. När du övar
väljer du **Test** och använder provuppgifter. Stegen om produktionsrutter
och drift gäller bara när bolaget ska börja använda tjänsten på riktigt.

## Samla underlaget

| Be bolaget om | Det här gör Gridex |
|---|---|
| Juridiskt namn, organisationsnummer, eget Ediel-id, roller, startdag och kontaktpersoner | Kontrollerar identiteten mot aktörsregistret och ordnar bolagsåtkomst. |
| Undertecknat uppdragsavtal, EDI-avtal, biträdesavtal, datum, referenser och uppdragets omfattning | Kontrollerar vad ombudet får göra och tar fram bevis för anmälan och Svenska kraftnäts godkännande. |
| Varje nätområde, nätägarens Ediel-id och underlag för balansansvarig för både förbrukning och produktion | Ordnar registrering och granskning av två olika personer. Även samma balansansvarig i båda riktningarna behöver två registreringar. |
| Avsändardomän, priser, faktureringsvillkor, fakturapartner och villkor för mottagen elproduktion | Verifierar domänen, kontrollerar att priset gäller från startdagen och går igenom faktureringen. |
| Underlag från Edielportalen för bolagets roller och meddelandetyper | Kontrollerar ombudets adresser, brevlåda, certifikat, testmiljö och systemversion. |

Använd referenser till underlag på avsedd plats. Lägg inga inloggningsuppgifter
eller privata nycklar i fritextfält.

## 1. Skapa bolaget och välj miljö

1. Öppna **Bolag** på `/admin/companies`. Kontrollera först om bolaget redan
   finns. För ett nytt juridiskt bolag väljer du **Nytt bolag med eget organisationsnummer**.
   Fyll i bolagsuppgifterna och välj **Skapa bolag**.
2. Kontrollera att bolaget har en aktiv bolagsadministratör och att rätt personer
   kan registrera och granska balansansvaret. En person kan inte godkänna sin egen registrering.
3. Öppna bolagskortet. Kontrollera bolagets Ediel-id i **Live Ediel-profil**.
   Om det saknas, välj rätt miljö och roll, ange bolagets eget id och välj
   **Spara live Ediel-profil**. Ange en underadress bara om den är registrerad.
4. Öppna **Anslut elhandlare** på `/admin/ediel/ny-elhandlare`. Välj **Bolag**,
   **Miljö** och sedan **Visa**. Du kan återvända hit med samma val.

Om guiden saknar ett giltigt ombud, kontrollera **Inställning för hela plattformen**
i rätt miljö. **Spara för alla bolag i miljön** påverkar alla uppdrag i den miljön.
Ändra bara uppgiften om den gemensamma inställningen verkligen ska ändras.

## 2. Registrera identitet och roller

I **Identitet och roller** väljer du **Nytt bolag**, fyller i **Startdag** och
markerar de roller som är verifierade för bolaget. Välj **Spara utkast** om
du behöver avbryta. Öppna samma bolag och miljö igen och kontrollera uppgifterna.

Välj **Registrera avstängt**. Bolaget finns nu i guiden. Det har ännu inget
godkännande för drift. Om knappen är grå behöver du kontrollera Ediel-id,
startdag och aktörens giltighet. Gäller det ett byte av ombud behöver du
också kontrollera det tidigare uppdragets slutdag och överlämning.

## 3. Dokumentera uppdraget

Välj **Uppdrag och bevis** och sedan **Kontrollera avtal och bevis eller avsluta uppdrag**.
Kontrollera miljön i rubriken för uppdraget. Varje formulär sparas för sig.

| Fyll i | Välj |
|---|---|
| EDI-avtalets referens och datum, mandat per roll och omfattning | **Spara avtal** |
| Biträdesavtalets referens och vilka funktioner uppdraget omfattar | **Spara uppdrag** |
| När starten anmäldes och vilken dag uppdraget börjar | **Spara startanmälan** |
| Ombudets gemensamma EDI-avtal och Svenska kraftnäts beslut, om dessa uppgifter behöver registreras | **Spara för alla ombudets uppdrag** |
| Bolagets anmälan, uppdragsavtal och datum för undertecknande | **Spara för bolaget** |

Välj **Tillbaka till anslutningsguiden**. Om aktiveringen väntar på balansansvar
kan du öppna nästa steg direkt. Om du i stället ser **Eget Ediel-id, inget ombud**
har du valt den egna elhandeln. Kontrollera bolagsvalet innan du fortsätter.

## 4. Kontrollera transport och balansansvar

Under **Gemensamma uppgifter** ska du se ett giltigt certifikat och adresser
för både PRODAT och UTILTS i rätt miljö. PRODAT gäller bland annat byten.
UTILTS används för mätvärden. Gridex kontrollerar den gemensamma transporten.

1. Öppna **Balansansvar**, skriv en nätområdeskod per rad och välj **Spara nätområden**.
2. Välj **Öppna registret för balansansvariga**. Den som registrerar måste
   ha valt samma bolag i sin arbetsyta. Välj miljö och riktning. Fyll i område,
   nätägare, balansansvarig och giltighetstid. Ange referens och version och
   bifoga underlaget. Välj **Registrera för godkännande**.
3. Upprepa för den andra riktningen. Gruppera bara områden med samma uppgifter
   och underlag. En annan behörig person granskar varje rad, anger skäl och väljer **Godkänn**.
4. Gå tillbaka till guiden. Kontrollera att varje område visar både förbrukning
   och produktion. Kontrollera även bolagets **Primär BRP för produktion** på
   bolagskortet. BRP betyder balansansvarig. Använd **Spara BRP** om den
   separata grundinställningen behöver fyllas i.

Öppna uppdraget igen. När underlagen är fullständiga och avtalet gäller anger
du skäl och väljer **Aktivera ombudet (kräver ny AGT)**. AGT är aktörstestet.
Ett ändrat uppdrag kräver ett nytt test. Kontrollera att uppdraget visas som aktivt.

## 5. Gör bolagets inställningar klara

Under **Bolagets inställningar** kontrollerar du kontaktadress, verifierad
avsändardomän, publicerat pris för startdagen, faktureringsvillkor och aktiv
fakturapartner. Följ anvisningarna vid varje saknad uppgift.

Välj en aktiv användare i bolaget och klicka på **Spara driftkontakt**.
Om personen saknar `communication.write` kan personen inte ta de ärenden
som kräver den rättigheten. Valet av kontakt ger inga nya behörigheter.

Kontrollera dessutom villkor och pris för mottagen elproduktion, eSett-status,
separat testmiljö och testrutt. Kontrollera att avtal, juridisk profil,
försäljningskanal och behörigheter för webbanslutningen är klara.

## 6. Förbered rutter och kontrollera aktörstester

1. Välj **Förbered rutter** i produktionsmiljön. Guiden använder bolagets
   registrerade id och roller. Om en befintlig rutt behöver granskas, utred
   vilken rutt som gäller innan du försöker igen.
2. Under **Aktörstest** väljer du **Kontrollera bolagets teststatus**.
   På `/admin/ediel/readiness#nya-affarer` finns **Registrera portalens status**.
   Kontrollera varje berörd roll och meddelandetyp mot Edielportalen.
3. Ange bolagets eget id i **Bolagets Ediel-id**. Ange transportens id i
   **Id i UNB** och ombudets id i **Ombudets Ediel-id**. Kontrollera adress,
   system, version, tid och bevis. Välj **Registrera**.
4. En superadministratör kontrollerar underlaget och väljer **Godkänn beviset**.
   Både PRODAT och UTILTS ska vara godkända för elhandlaren. Om portalen
   fortfarande visar **Under test** återstår testet.

## 7. Ge det slutliga godkännandet

**Det här steget kan öppna för verklig trafik.** Kontrollera eventuella
meddelanden som väntar i kön och säkerställ att du har rätt bolag.

1. Öppna bolagslistan. Om bolaget fortfarande är under anslutning, öppna
   **Lifecycle-åtgärder** för rätt bolag och välj **Återaktivera**. Det är
   knappens namn även vid den första aktiveringen. Åtgärda eventuella hinder
   som visas innan du fortsätter.
2. Gå till **Godkännande för drift** i guiden och välj **Öppna driftprövningen**.
   Kontrollera vilka roller som omfattas. Välj **Roll, meddelandetyp och kod**
   och en **Produktionsrutt** som hör till valet.
3. Välj **Kontrollera och aktivera**. Läs beskedet från provkörningen.
   Om något saknas, rätta uppgiften och gör en ny prövning.

**Så ser du att anslutningen är klar.** Driftprövningen visar att rätt bolag
är godkänt för produktion. Öppna guiden igen med samma bolag och miljö.
Kontrollera bockarna, inklusive **Godkännande för drift**. En förberedd
rutt räcker inte för att visa att bolaget är i drift. Du behöver inte skicka
något provmeddelande för att kontrollera godkännandet.
