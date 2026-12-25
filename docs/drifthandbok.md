# Drifthandbok för larm

Öppna ärendet i rätt bolag och miljö. Läs senaste händelsen. Ta hotade och passerade frister direkt. Vänta bara om någon följer ärendet och nästa kontroll ryms inom fristen. Kontrollera alltid utfallet före ett nytt försök.

## Avbrott och larm via e-post

Alla fel ger inte mejl. Följ även Systemstatus, driftlarmen och ärendena. Se **Larm via e-post** i inställningarna.

| Larm eller tecken | Vad betyder det? | Gör först | När kan du vänta? |
| --- | --- | --- | --- |
| Larm går inte att läsa | Läget är okänt. | Kontrollera bolag, behörighet och senaste lyckade läsning. | Först när bevakningen fungerar igen. |
| Databasen svarar inte | Även larmkön kan vara nere. | Kontrollera driften oberoende av systemet. Följ upp köerna efter återstart. | Vänta inte på ett mejl. |
| Ingen mottagare | Larmet kan sakna mejlmottagare. | Kontrollera ansvarig, driftkontakt och reservmottagare i den ordningen. | När någon tagit ärendet. |
| Avsändare saknas | Alla larmmejl eller bara de utan känt bolag uteblir. | Kontrollera plattformens avsändare och valt avsändande bolag. | Bevaka larmen i systemet under tiden. |
| Leverans inte bekräftad | Ett larmmejl från senaste veckan saknar leveransbesked. | Se Systemstatus och senaste försök. | Vid tillfälligt fel med planerat nytt försök. |
| Ny mottagare efter misslyckat försök | Mejlet ligger kvar i kön. | Kontrollera tidigare leverans och vem som nu tar ärendet. | Räkna inte med automatisk omdirigering. |
| Postkontrollen uteblir | Ingen körning syns på över 15 minuter. | Kontrollera schemat och senaste körningen. | När nästa körning lyckas och kön minskar. |
| Fel i postlåda | Hämtningen gav fel eller ingen lyckad hämtning syns på 30 minuter. | Kontrollera anslutningen och vilka bolag som berörs. | Vid tillfälligt fel till nästa hämtning. Följ upp olästa brev. |
| Växande kö | Över 200 poster eller äldsta posten över 30 minuter. | Kontrollera äldsta posten i berörd kö. | När kön minskar och frister hålls. |
| Intern körning saknas | Ett jobb ligger över ett dygn efter. | Se äldsta luckan under **Systemstatus → Interna körningar**. | Om nästa körning kan ta igen luckan. Be annars om hjälp med omstart. |
| Signering misslyckas | Godkännandet kan saknas. | Kontrollera om avtalet redan signerats. | Tills tjänsten fungerar. Är avtalet osignerat kan kunden prova samma giltiga länk. |
| Avtalsfil saknas | Signaturen kan vara sparad medan bekräftelsen väntar. | Kontrollera signatur, arkiv och bekräftelsekö. | Vid planerat nytt försök. Begär ingen ny signatur för ett signerat avtal. |

## Meddelanden och svar

| Larm | Vad betyder det? | Gör först | När kan du vänta? |
| --- | --- | --- | --- |
| Oklart bolag | Originalet kan inte fördelas. | Kontrollera parterna i originalet. | Utred direkt. Gissa inte bolag. |
| Fel mottagare | Meddelandet gäller en annan aktör. | Kontrollera om avvisningen gått iväg. Vidarebefordra inget. | Följ upp direkt. |
| Mandat saknas | Ombudets rätt är oklar. | Kontrollera uppdrag, parter och giltighetstid. | Fördela först när rätten är styrkt. Bevaka svarstiden. |
| Svar stoppat | Land saknas eller ett besked kräver granskning. | Kontrollera partsuppgifter och anläggning i originalet. | Besluta först när underlaget stämmer. |
| Svarstid hotad eller passerad | Vår tekniska kvittens (CONTRL) eller vårt affärssvar (APERAK) har inte gått iväg. | Kontrollera stopporsaken i utkorgen. | Agera direkt. |
| Kvittens saknas efter fristen | Vi har sänt men saknar svar. | Matcha kvittenser mot originalet och följ upp med mottagaren. | Vänta med omsändning tills utfallet är klarlagt. |
| Många negativa kvittenser | Över 20 procent av minst tio svar på ett dygn är negativa. | Jämför felorsak, motpart och meddelandetyp. | När orsaken följs upp och nya svar fungerar. |
| Sändväg saknas | Systemet hittar ingen kanal. | Kontrollera motpart och vald väg. | Sänd först när vägen är klar. |
| Gemensam avsändare används | Ingen registrerad postlåda matchade. | Kontrollera kopplingen till bolagets postlåda. | När avsändare och svarsväg är bekräftade. |
| Väntar på svar | Begäran är sänd. | Se senaste kvittens och svarsfrist. | Inom fristen. Följ upp försenade nätägarsvar direkt. |
| Sändning misslyckad | Försöket gav fel. | Läs felorsak och leveransstatus. | Om systemet visar ett nytt försök i tid. |
| Osäker leverans | Mottagaren kan ha fått meddelandet. | Kontrollera sändlogg och kvittens. | Gör inget nytt försök innan utfallet är känt. |
| Hållet enligt reservplan | En regelkontroll gav fel. | Läs vilken regel och uppgift det gäller. | Invänta beslut om meddelandet. |

## Certifikat och kryptering

| Larm | Vad betyder det? | Gör först | När kan du vänta? |
| --- | --- | --- | --- |
| Slutdatum saknas | Förnyelsevarning kan utebli. | Kontrollera datumet i certifikatet. | Vänta inte på en påminnelse. |
| Certifikatet går snart ut | Förnyelse är inte beställd. | Kontrollera sista beställningsdag och påbörja förnyelsen. | Efter bekräftad beställning med tid för installation. |
| Beställt men inte laddat | Ersättaren saknas i systemet. | Följ upp leverans och installation. | Om det gamla gäller tills bytet är klart. |
| Eget certifikat utgånget | Ersättare saknas. | Kontrollera berörda bolag och giltigt ersättningscertifikat. | Agera direkt. |
| Mottagarcertifikat spärrat eller oanvändbart | Meddelandet hålls. | Kontrollera mottagare och giltigt certifikat. | Sänd först när kontrollen lyckas. |
| Katalogen svarar inte | Sökningen efter certifikat misslyckades. | Se om utkorgen visar väntande eller stoppat. | Bara vid väntande nytt försök. Ett stopp kräver handläggning. |
| Spärrlista kan inte hämtas | Uppdateringen misslyckades. | Se vilken spärrlista (CRL) som används och hur länge den gäller. | Till nästa försök om listan fortfarande gäller. |
| Sen spärrlista eller påminnelse | Tidigare lista används fortfarande. | Följ upp hämtningen hos utfärdaren. | Utred nu även om trafiken går. |
| Oläsbar lista eller saknad tid | Giltigheten kan inte bedömas. | Kontrollera utgåvan och tiden för nästa lista. | Vänta inte på nästa varning. |
| Krypterad sändning stoppad | Användbar spärrlista saknas. | Kontrollera listans innehåll och starttid. | Sänd först när kontrollen lyckas. |
| PRODAT i klartext över TLS | Mottagarcertifikat saknades. Förbindelsen är krypterad. | Kontrollera mottagaren och det faktiska utfallet. | Följ upp direkt. Skicka inte om på grund av larmet. |
| Reservförfarande | Certifikat saknas, listan kunde inte hämtas eller krypteringen gav tillfälligt fel. | Kontrollera orsak, godkännandets giltighet och sändlogg. | Invänta faktiskt utfall. Utred okända fall direkt. |

## Aktörstest

| Larm | Vad betyder det? | Gör först | När kan du vänta? |
| --- | --- | --- | --- |
| Ny affär väntar | Godkänt test saknas. | Kontrollera vilket test som krävs. | Låt affären vänta tills kravet är uppfyllt. |
| Hållet meddelande med frist | Testet hindrar sändning. | Ta ärendet samma dag. | Om ingen tog det i tid, agera nu. |
| Högst en vecka kvar | Fristen för meddelandet närmar sig. | Kontrollera ansvarig och planerat test. | Om det finns tid för både test och handläggning. |
| Sista arbetsdag eller passerad frist | Tiden är knapp eller slut. | Ta upp ärendet för beslut direkt. | Vänta inte på testresultatet. |
| Testhindret borta | Ett tidigare stopp kan ligga kvar. | Kontrollera ärendet och utkorgen. | Ett stoppat meddelande kräver handläggning. |
| Avsändare avvisad, kod 110 | Motparten godtar inte avsändaren. | Kontrollera aktör och registrering. | Försök igen först när felet är rättat. |
| Omtest snart eller försenat | Högst en vecka återstår eller tiden är ute. | Kontrollera provtid och godkännande. | Om testet kan godkännas i tid. Annars får nya affärer vänta. |

## Leverans, byte och avslut

| Larm | Vad betyder det? | Gör först | När kan du vänta? |
| --- | --- | --- | --- |
| Uppgift öppen eller blockerad | Ett ärende återstår. | Kontrollera ansvarig, prioritet och hinder. | Vid planerad uppföljning inom fristen. |
| Sistahandsleverans | Anmälan har kommit in eller beslut behövs snabbt. | Registrera anmälan. Ta brådskande prövning direkt. | Först efter bedömning av fristen. |
| Anvisning eller mottagning av el | Ett besked behöver handläggas. | Kontrollera typ av besked, anläggning och period. | När nästa steg är planerat i tid. |
| Byte blockerat eller felaktigt | Ett villkor saknas eller ett steg gick fel. | Läs hindret och senaste svaret. | Försök igen först när orsaken är klar. |
| Klart byte utan begäran | Ingen utgående post syns. | Kontrollera ärendet och utkorgen före ny registrering. | Bara om en körning pågår. |
| Byte nära eller över 24 timmar | Nätföretagets besked saknas. | Sök svaret på samma begäran. | Följ upp direkt, särskilt vid passerad tid. |
| Kundbesked saknas | Kunden väntar på resultatet. | Kontrollera beslut och tidigare kundkontakt. | Ge besked så snart resultatet finns, om möjligt inom 24 timmar. |
| Hävning i dag | Z08H ska granskas och gå iväg samma dag. | Kontrollera underlag och oberoende granskare. | Följ upp direkt tills positiv APERAK kommit. |
| Ingen ansvarig eller godkännare | Hävningen saknar behörig handläggare. | Ta upp bemanningen direkt. | Vänta inte till nästa dag. |
| Sen hävning | Z08H gick inte iväg samma dag. | Begär beslut om fortsatt hantering. | Ingen automatisk sändning väntas. |
| Hävning utan svar | Positiv APERAK saknas. | Kontrollera sändning och nätföretagets svar. | Följ upp nu. |
| Hävning avvisad | Nätföretaget nekade Z08H. | Läs orsaken och rätta underlaget i dag. | Vänta inte. |
| Annan uppsägning i dag eller försenad | Skriftlig anmälan till nätföretaget krävs samma dag. | Kontrollera godkänd kontaktväg och bevis på anmälan. | Agera direkt även vid försening. |

## Mätning och fakturaunderlag

| Larm | Vad betyder det? | Gör först | När kan du vänta? |
| --- | --- | --- | --- |
| Datakvalitet | Kunduppgifter, elområde eller nätägare kan saknas. | Öppna avvikelserna och jämför med underlaget. | Efter rättning till nästa kontroll. |
| Daglig mätkontroll uteblev | Kontrollfunktionen saknas. | Be driften kontrollera databasversionen och följa upp mätdygnet. | Först när kontrollen fungerar. |
| Mätvärden saknas eller svaret är ofullständigt | Hela perioden täcks inte. | Kontrollera mätpunkt, luckor och tidigare begäran. | Vid väntande svar i tid för rätt period. |
| Hållna DGI-E66 | Alla värden kunde inte behandlas. | Kontrollera uppdrag och behörighet för automatisk hantering. | Vid uppnådd körgräns till nästa körning. Följ upp övriga fel direkt. |
| Energidelning på startdagen | Begäran om mätvärden uteblev. | Kontrollera uppdrag, behörighet och utkorg. | Ta ärendet direkt. |
| Energidelning utan avslutssvar | Sluttiden har passerat utan Z15S. | Kontrollera svaret på rätt Z18S. | Följ upp nu. |
| Prognos avviker | Uppmätt utfall skiljer sig från prognosen. | Kontrollera period och fullständiga värden. | Efter att möjliga mätfel utretts. |
| Underlag saknar data | Fakturauppgifter är ofullständiga. | Öppna listan över saknade uppgifter. | Exportera först när underlaget stämmer. |
| Mätvärde rättat efter export | Tidigare underlag kan behöva rättas. | Jämför period, export och nya värden. | Invänta beslut om rättning. |
| Redo med flagga eller för export | Underlaget är klart, ibland med en varning. | Granska flaggan och kontrollera tidigare export. | Till planerad export efter granskning. |
