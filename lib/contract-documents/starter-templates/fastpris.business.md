# {{bolag.namn}}

**Elhandel för företag**
Datum: {{avtal.avtalsdatum}}

# ELHANDELSAVTAL FÖR FÖRETAG

## Fastpris

**{{bolag.namn}}**
Organisationsnummer {{bolag.orgnr}}
{{bolag.adress}}, {{bolag.postnummer_ort}}
Kundservice: {{bolag.epost}}
Webbplats: {{bolag.webb}}
Telefon: {{bolag.telefon}}

## 1. Avtalsparter och fullmakt

|| **Uppgifter** | **Kundens uppgifter** ||
| **Företag** | {{kund.namn}} |
| **Organisationsnummer** | {{kund.orgnr}} |
| **Adress** | {{kund.adress}} |
| **Postnummer och ort** | {{kund.postnummer_ort}} |
| **Företrädare** | {{kund.foretradare}} |
{{#om foretradare_personnummer}}
| **Personnummer** | {{kund.foretradare_personnummer}} |
{{/om}}
| **E-post** | {{kund.epost}} |
{{#om kund_telefon}}
| **Telefon** | {{kund.telefon}} |
{{/om}}
{{#om faktura_avvikande}}
| **Fakturaadress** | {{kund.fakturaadress}} |
{{/om}}
| **Anläggningsadress** | {{anlaggning.adress}} |
| **Anläggnings-ID** | {{anlaggning.id}} |
| **Områdes-ID** | {{anlaggning.omrades_id}} |
| **Elområde** | {{anlaggning.elomrade}} |
{{#om arsforbrukning}}
| **Beräknad årsförbrukning** | {{anlaggning.arsforbrukning}} kWh |
{{/om}}

Mellan {{bolag.namn}}, nedan benämnt {{bolag.kortnamn}}, och ovan angiven näringsidkare, nedan benämnd Kunden, har följande avtal om leverans av el träffats.

Avtalet omfattar angiven uttagspunkt samt eventuella anläggningar enligt tillhörande bilaga.

### 1.1 Informationsfullmakt

[ ] fullmakt.information: Kunden ger genom sin företrädare {{bolag.kortnamn}} fullmakt att från berört nätföretag och nuvarande elleverantör inhämta, ta emot och kontrollera följande uppgifter.

- Anläggnings-ID, mätpunkts-ID och områdes-ID.
- Anläggningsadress och elområde.
- Uppgifter om innehavare av nätavtalet.
- Nuvarande elleverantör och avtalsform.
- Avtalets start- och slutdatum.
- Bindningstid och uppsägningstid.
- Tidigaste möjliga leverantörsbyte.
- Information om eventuell brytavgift.
- Uppgifter som är direkt nödvändiga för det aktuella leverantörsbytet.

### 1.2 Fullmakt för uppsägning och leverantörsbyte

[ ] fullmakt.byte: Kunden ger genom sin företrädare {{bolag.kortnamn}} fullmakt att för Kundens räkning säga upp befintligt elhandelsavtal, begära uppsägningsbekräftelse och samordna övergången till {{bolag.kortnamn}} enligt detta avtal.

Fullmakten avser den eller de anläggningar för vilka Kunden innehar nätavtalet. Företrädaren intygar att nätavtalet för anläggningen innehas av Kunden och att företrädaren är behörig att lämna fullmakten för Kundens räkning.

{{bolag.kortnamn}} ska i första hand samordna leveransstarten med den tidpunkt då tidigare avtal kan avslutas utan brytavgift.

Om ett tidigare avslut medför kostnad krävs Kundens särskilda godkännande efter information om kostnaden.

Fullmakten omfattar inte rätt att säga upp Kundens nätavtal, teckna andra produkter, ingå andra elhandelsavtal eller disponera över Kundens bankmedel.

Fullmakten omfattar inte löpande åtkomst till historiska mätvärden för andra tjänster.

### 1.3 Giltighet och återkallelse

{{fullmakt.giltighet}}

Kunden kan när som helst återkalla fullmakten genom att kontakta {{bolag.kortnamn}}.

{{bolag.kortnamn}} ska då upphöra med fortsatt användning av fullmakten och bekräfta återkallelsen.

Kunden bör även underrätta berörda tredje parter som tagit del av fullmakten.

{{#om angerratt}}
Om Kunden utövar sin ångerrätt som enskild firma upphör {{bolag.kortnamn}} rätt att använda fullmakten för fortsatt genomförande av bytet.
{{/om}}

Återkallelse innebär inte automatiskt återgång av redan genomförda rättshandlingar.

Fullmakten gäller endast för de alternativ som Kunden aktivt har godkänt.

**Separat godkännande av fullmakt**

[[underskrift:kund]]

Datum och tid framgår vid elektronisk signering av tillhörande signeringsintyg.

[[avsnitt:leverans]]
## 2. Beställning och pris

Kunden beställer härmed leverans av el enligt produkten {{bolag.kortnamn}} Fastpris Företag.

Produkten innebär att Kunden betalar samma fasta elpris för varje kilowattimme under hela bindningstiden.

|| **Villkor** | **Avtalade uppgifter** ||
| **Avtalsprodukt** | Fastpris |
{{#om tidsbestamt}}
| **Bindningstid** | {{avtal.bindning_manader}} månader |
{{/om}}
| **Leveransstart** | {{avtal.leveransstart}} |
{{#om tidsbestamt}}
| **Bindningstidens slut** | {{avtal.slutdatum}} |
{{/om}}
| **Fast elpris** | {{pris.fast_elpris}} öre/kWh |
| **Fast månadsavgift** | {{pris.manadsavgift}} kr/månad |
{{#om kampanj}}
| **Kampanj och rabatt** | {{pris.kampanj}} |
| **Kampanjperiod** | {{pris.kampanjperiod}} |
{{/om}}
| **Betalningsvillkor** | {{avtal.betalningsvillkor}} dagar |
| **Betalningssätt** | {{avtal.betalningssatt}} |
| **Uppsägningstid** | {{avtal.uppsagningstid}} |
| **Avtalsdatum** | {{avtal.avtalsdatum}} |

Samtliga priser och avgifter anges exklusive mervärdesskatt.

{{#om kampanj}}
### 2.1 Kampanjvillkor

Rabatten gäller under angiven kampanjperiod och förutsätter ett aktivt avtal.

Efter kampanjperiodens slut tillämpas avtalets priser och avgifter utan rabatt.

Vid avslut upphör rätten till framtida rabatter. Redan erhållna rabatter återkrävs inte.

Kampanjen påverkar inte den bindningstid som anges i avsnitt 2.
{{/om}}

## 3. Pris, möjligheter, kostnader och risker

### 3.1 Fast elpris

Det fasta elpriset gäller för all el som levereras till Kundens uttagspunkt från leveransstart till och med bindningstidens slut.

Det fasta elpriset omfattar elen, {{bolag.kortnamn}} inköps- och balanskostnader, elcertifikat och {{bolag.kortnamn}} påslag. Inga rörliga inköpskostnader eller andra förbrukningsbaserade tillägg tillkommer.

Kundens kostnad för elen beräknas genom att det fasta elpriset multipliceras med Kundens faktiska elförbrukning under respektive leveransmånad.

### 3.2 Fast månadsavgift

Månadsavgiften debiteras i sin helhet per anläggning och påbörjad kalendermånad, oavsett antalet leveransdagar.

Detta gäller även vid leveransstart, leveransavslut, flytt, ägarbyte, leverantörsbyte och månader utan registrerad förbrukning under ett aktivt avtal.

[[avsnitt:risker]]
### 3.3 Möjligheter, kostnader och risker

Med ett fast elpris vet Kunden i förväg vad varje kilowattimme kostar under hela bindningstiden. Det ger förutsägbara kostnader och skyddar mot stigande marknadspriser.

Det fasta elpriset följer inte marknadspriset. Om marknadspriset sjunker under bindningstiden sänks inte det fasta elpriset, och Kunden kan då betala mer än med ett rörligt elpris.

Kundens totala kostnad beror på hur mycket el Kunden använder. Det fasta elpriset gäller per kilowattimme och sätter ingen gräns för den totala kostnaden.

Det fasta elpriset gäller till och med bindningstidens slut. Vad som gäller därefter framgår av avsnitt 5.2.

Om Kunden avslutar avtalet före bindningstidens slut kan Kunden behöva betala en brytavgift enligt avsnitt 5.4.

{{bolag.kortnamn}} lämnar ingen garanti för att ett fast elpris blir billigare än ett rörligt elpris.

[[avsnitt:prisandring]]
## 4. Pris- och villkorsändringar

Det fasta elpriset och månadsavgiften gäller oförändrade under hela bindningstiden, med undantag för i förväg avtalade kampanjperioder och förändringar som följer av tvingande lag.

Vill {{bolag.kortnamn}} ändra månadsavgiften eller andra avtalsvillkor efter bindningstidens slut, eller måste avtalet ändras på grund av tvingande lag, lämnar {{bolag.kortnamn}} ett särskilt meddelande till Kunden senast två veckor innan ändringen träder i kraft.

Meddelandet anger vad som ändras, skälen till och villkoren för ändringen, vilken dag ändringen träder i kraft och att Kunden har rätt att säga upp avtalet utan avgift.

Meddelandet är skilt från fakturan. Det får skickas samtidigt som en faktura, men det räcker inte att ändringen syns på fakturan.

För elpriset efter bindningstidens slut gäller den längre fristen i avsnitt 5.2.

## 5. Leverans, bindningstid och förtida upphörande

### 5.1 Leveransstart

{{bolag.kortnamn}} ansvarar för erforderlig anmälan av leverantörsbyte.

Kunden ansvarar för att tidigare avtal kan avslutas och för att lämnade kund- och anläggningsuppgifter är korrekta.

Kostnader hänförliga till Kundens tidigare elhandelsavtal belastar Kunden.

[[avsnitt:avtalstid]]
### 5.2 Bindningstid och bindningstidens slut

{{#om loper_vidare}}
Avtalet gäller tills vidare från leveransstart, med den bindningstid som anges i avsnitt 2.
{{/om}}
{{#om upphor_vid_slutdatum}}
Avtalet är tecknat från leveransstart till och med bindningstidens slut enligt avsnitt 2.
{{/om}}

Tillgängliga bindningstider är 12, 24 eller 36 månader. Parterna kan även komma överens om en annan bindningstid, som då anges i avsnitt 2.

{{#om loper_vidare}}
[[avsnitt:forlangning]]
Om Kunden inte säger upp avtalet förlängs det automatiskt när bindningstiden går ut och gäller därefter tills vidare.

Elpriset efter bindningstiden är antingen ett nytt fast elpris eller ett rörligt månadspris.

{{bolag.kortnamn}} väljer vilket av dem som ska gälla och anger det i meddelandet nedan. Timpris eller kvartspris väljs aldrig automatiskt.

- Det nya fasta elpriset är ett pris som {{bolag.kortnamn}} bestämmer för avtalet eller priset i {{bolag.kortnamn}} fastprisprodukt för Kundens elområde.
- Det rörliga månadspriset följer {{bolag.kortnamn}} publicerade produkt med rörligt månadspris för Kundens elområde. Det är månadens medelspotpris med tillägg för påslag och månadsavgift.

{{bolag.kortnamn}} lämnar ett särskilt meddelande tidigast 90 dagar och senast två månader, dock alltid minst 60 dagar, innan bindningstiden går ut. Meddelandet anger vilken dag bindningstiden går ut, det nya elpriset och månadsavgiften, skälen till och villkoren för ändringen, vad det innebär för Kunden och Kundens rätt att avsluta avtalet utan avgift. En sammanfattning av avtalsvillkoren följer med.

Det nya priset gäller från dagen efter bindningstidens slut, men bara om Kunden har fått meddelandet i tid. Annars höjs inte priset. Det tidigare priset gäller då tills tiden i ett nytt meddelande har löpt ut.

Ingen ny bindningstid och ingen ny brytavgift uppstår utan att Kunden uttryckligen har godkänt det. Kunden får avsluta avtalet till bindningstidens slut och får därefter när som helst säga upp avtalet med en uppsägningstid på {{avtal.uppsagningstid}}, utan avgift.
{{/om}}
{{#om upphor_vid_slutdatum}}
[[avsnitt:forlangning]]
Avtalet är tecknat för bindningstiden och förlängs inte till någon ny bindningstid.

Om Kunden då varken har bytt elleverantör eller sagt upp avtalet avbryts inte leveransen. Avtalet gäller i så fall tills vidare för den fortsatta leveransen, med priset nedan.

Elpriset efter bindningstiden är antingen ett nytt fast elpris eller ett rörligt månadspris.

{{bolag.kortnamn}} väljer vilket av dem som ska gälla och anger det i meddelandet nedan. Timpris eller kvartspris väljs aldrig automatiskt.

- Det nya fasta elpriset är ett pris som {{bolag.kortnamn}} bestämmer för avtalet eller priset i {{bolag.kortnamn}} fastprisprodukt för Kundens elområde.
- Det rörliga månadspriset följer {{bolag.kortnamn}} publicerade produkt med rörligt månadspris för Kundens elområde. Det är månadens medelspotpris med tillägg för påslag och månadsavgift.

{{bolag.kortnamn}} lämnar ett särskilt meddelande tidigast 90 dagar och senast två månader, dock alltid minst 60 dagar, innan bindningstiden går ut. Meddelandet anger vilken dag bindningstiden går ut, det nya elpriset och månadsavgiften, skälen till och villkoren för ändringen, vad det innebär för Kunden och Kundens rätt att avsluta avtalet utan avgift. En sammanfattning av avtalsvillkoren följer med.

Det nya priset gäller från dagen efter bindningstidens slut, men bara om Kunden har fått meddelandet i tid. Annars höjs inte priset. Det tidigare priset gäller då tills tiden i ett nytt meddelande har löpt ut.

Ingen ny bindningstid och ingen ny brytavgift uppstår utan att Kunden uttryckligen har godkänt det. Kunden får avsluta avtalet till bindningstidens slut och får därefter när som helst säga upp avtalet med en uppsägningstid på {{avtal.uppsagningstid}}, utan avgift.
{{/om}}

[[avsnitt:uppsagning]]
### 5.3 Uppsägning

Kunden får säga upp avtalet med en uppsägningstid på {{avtal.uppsagningstid}}.

Uppsägning kan lämnas via e-post, telefon eller brev.

Kunden får avsluta avtalet till bindningstidens slut utan avgift.

{{#om loper_vidare}}
Efter bindningstidens slut enligt avsnitt 5.2 utgår ingen särskild uppsägningsavgift.
{{/om}}

Vid förtida upphörande under bindningstiden gäller avsnitt 5.4.

[[avsnitt:fortida_uppsagning]]
### 5.4 Ersättning vid förtida upphörande

**Om Kunden avslutar avtalet före bindningstidens slut får {{bolag.kortnamn}} ta ut en brytavgift.**

**Brytavgiften får bara motsvara den direkta ekonomiska förlust som {{bolag.kortnamn}} kan styrka att det förtida upphörandet orsakar för leveransen av el till fast pris.**

Beräkningen grundas på följande.

- Återstående bindningstid.
- Kundens historiska eller prognostiserade förbrukning under återstående bindningstid.
- Den elvolym som {{bolag.kortnamn}} faktiskt har prissäkrat för Kunden.
- Skillnaden mellan det fasta elpriset och marknadspriset för motsvarande leveransperiod när avtalet upphör.
- Kostnaden för avveckling av hänförliga prissäkringar.

Från förlusten görs avdrag för belopp som återvinns genom avveckling, återanvändning eller försäljning av prissäkringarna samt för undvikna kostnader och andra ekonomiska fördelar.

Brytavgiften får inte omfatta framtida månadsavgifter, utebliven vinst eller administrativa schablonavgifter.

Ingen brytavgift utgår vid avsaknad av ekonomisk förlust eller när Kunden har rätt att avsluta avtalet avgiftsfritt enligt lag.

{{bolag.kortnamn}} ska på begäran redovisa beräkningen och underlaget för brytavgiften.

### 5.5 Betalningsansvar

Kunden ansvarar för levererad el, full månadsavgift för påbörjade leveransmånader samt övriga avtalsenliga fordringar.

Rätten till betalning och efterdebitering kvarstår efter avtalets upphörande.

[[avsnitt:fakturering]]
## 6. Mätning, fakturering och betalning

### 6.1 Fakturering

Fakturering sker månadsvis i efterskott utifrån Kundens faktiska förbrukning och det fasta elpriset enligt avsnitt 3.

Månadsavgift och mervärdesskatt tillkommer.

Elnätsavgifter och energiskatt som debiteras av nätföretaget omfattas inte av avtalet.

### 6.2 Betalningsvillkor

**Betalning ska vara angiven betalningsmottagare tillhanda senast {{avtal.betalningsvillkor}} dagar från fakturadatum.**

Betalning sker till det bankgiro som anges på fakturan med korrekt betalningsreferens.

{{bolag.kortnamn}} tillhandahåller alternativa betalningssätt enligt tillämplig lagstiftning.

### 6.3 Mätvärden och korrigering

Fakturering grundas på nätföretagets rapporterade mätvärden.

{{bolag.kortnamn}} får använda tillgängliga beräknade värden om korrekta mätvärden saknas enligt gällande bestämmelser.

{{bolag.kortnamn}} får korrigera tidigare fakturering när rättade mätvärden eller avräkningsunderlag erhållits.

Korrigering kan medföra efterdebitering eller kreditering, även efter avtalets upphörande inom tillämpliga preskriptionsfrister.

### 6.4 Försenad betalning

Vid försenad betalning debiteras dröjsmålsränta enligt räntelagen.

{{bolag.kortnamn}} får debitera lagligen tillåtna påminnelseavgifter, inkassokostnader, förseningsersättning och övriga ersättningsgilla indrivningskostnader.

Förfallna fordringar får överlämnas till extern inkassohantering eller rättslig indrivning.

### 6.5 Kreditprövning och säkerhet

{{bolag.kortnamn}} får genomföra kreditprövning vid avtalets ingående samt under avtalstiden när sakliga skäl föreligger.

Vid försämrad kreditvärdighet, upprepade betalningsförseningar eller dokumenterad betalningsrisk får {{bolag.kortnamn}} begära skälig säkerhet eller förskottsbetalning i den omfattning lag medger.

### 6.6 Överlåtelse av fakturor och fordringar

{{bolag.kortnamn}} får utan ytterligare godkännande från Kunden helt eller delvis sälja, överlåta, pantsätta eller på annat sätt disponera över befintliga och framtida fordringar enligt avtalet.

Överlåtelse får ske till bank, finansbolag, factoringbolag, kreditinstitut eller annan tredje part.

Efter underrättelse ska Kunden betala enligt de nya betalningsanvisningarna.

Kundens rätt att framställa invändningar enligt avtalet och tillämplig lag kvarstår.

## 7. Överlåtelse, leveransansvar och avtalsbrott

### 7.1 Överlåtelse av avtal

Kunden samtycker till att {{bolag.kortnamn}} får sälja eller överlåta hela avtalet, inklusive tillhörande rättigheter och skyldigheter, till annan elleverantör som kan fullgöra avtalet.

Överlåtelse får ske inom eller utanför {{bolag.kortnamn}} koncern samt vid försäljning av hela eller delar av verksamheten.

Överlåtelse får genomföras utan ytterligare godkännande från Kunden under förutsättning att förvärvaren övertar avtalet på oförändrade villkor och att tillämpliga lagkrav uppfylls.

Kunden informeras om överlåtelsen och den nya leverantörens kontaktuppgifter.

{{bolag.kortnamn}} får anlita externa leverantörer och samarbetspartner för fullgörandet av sina skyldigheter.

Kunden får inte överlåta avtalet utan {{bolag.kortnamn}} föregående skriftliga godkännande.

### 7.2 Parternas ansvar

{{bolag.kortnamn}} ansvarar för anskaffning och försäljning av el samt erforderliga arrangemang avseende balansansvar.

Nätföretaget ansvarar för överföring, mätning och elnätets tekniska funktion.

Kunden ansvarar för giltigt nätavtal, korrekta uppgifter och att väsentliga förändringar av verksamhet, förbrukning eller anläggningar meddelas {{bolag.kortnamn}} utan dröjsmål.

Kunden ansvarar för styrkta direkta kostnader som uppstår genom Kundens försummelse.

Vid eventuell inmatning av el gäller tillämplig lagstiftning.

### 7.3 Ansvarsbegränsning

[[avsnitt:ersattning]]
{{bolag.kortnamn}} ansvarar för styrkt direkt skada som orsakats genom {{bolag.kortnamn}} försummelse. Kunden begär ersättning hos {{bolag.kortnamn}} via {{bolag.epost}}.

{{bolag.kortnamn}} ansvarar inte för indirekt skada, produktionsbortfall, utebliven vinst, omsättningsförlust eller annan följdskada, utom vid uppsåt, grov vårdslöshet eller när tvingande lag föreskriver annat.

Den skadelidande parten ska vidta skäliga åtgärder för att begränsa sin skada.

### 7.4 Avtalsbrott och befrielsegrunder

Vid väsentligt avtalsbrott får den andra parten efter skälig rättelsefrist vidta tillåtna rättsliga åtgärder.

Part är befriad från skadeståndsansvar för hinder utanför partens kontroll som inte skäligen kunnat förutses eller övervinnas.

Lagstadgad leveransskyldighet och betalningsskyldighet för redan levererad el kvarstår.

[[avsnitt:klagomal]]
## 8. Reklamation och tvist

Reklamation och klagomål lämnas till {{bolag.epost}} eller telefon {{bolag.telefon}} med uppgift om berörd leveransperiod, grund för reklamationen och önskad rättelse.

Ostridiga fakturabelopp ska betalas på förfallodagen.

{{bolag.kortnamn}} ska utreda reklamationen och genomföra erforderlig rättelse vid konstaterat fel.

[[avsnitt:tvist]]
En tvist kan lösas utanför domstol genom frivillig medling. Part inleder medlingen genom ett skriftligt förslag till motparten. Medlingen genomförs när parterna har enats om medlare, förfarande och kostnader.

Tvist avgörs enligt svensk rätt av svensk allmän domstol med {{bolag.tingsratt}} som första instans i den utsträckning sådant forumavtal är tillåtet.

## 9. Övriga bestämmelser och underskrift

{{bolag.kortnamn}} behandlar personuppgifter enligt tillämplig dataskyddslagstiftning och {{bolag.kortnamn}} integritetspolicy.

Nödvändiga uppgifter får lämnas till nätföretag, balansansvariga, finansieringspartner, factoringbolag, inkassobolag, systemleverantörer och andra behöriga mottagare när rättslig grund föreligger.

Kunden godkänner elektronisk kommunikation genom e-post, kundportal och fakturabilagor i den omfattning lag medger.

Individuellt avtalade villkor har företräde framför övriga avtalsbestämmelser. Tvingande lag har alltid företräde.

[[avsnitt:information]]
Aktuell information om priser, tjänster, produkter och avtalsvillkor finns på {{bolag.webb}}. Information om elmarknadens regler och konsumenträttigheter finns på www.ei.se.

{{#om angerratt}}
[[avsnitt:angerfunktion]]
### Ångerrätt för enskild firma

Detta avsnitt gäller endast när Kunden är en enskild firma (enskild näringsidkare). Det gäller inte aktiebolag, handelsbolag, ekonomiska föreningar eller andra juridiska personer.

I det här avsnittet kallas Kunden för du och {{bolag.kortnamn}} för vi eller oss.

**Så ångrar du avtalet**
Du har rätt att ångra avtalet inom 14 dagar från den dag du tecknade det, utan att ange något skäl. Du ångrar dig genom att lämna eller skicka ett tydligt meddelande om det till oss. Det räcker att du skickar meddelandet innan ångerfristen har gått ut. Du kan använda standardformuläret för ånger (ångerblanketten), men du måste inte göra det.

Ångerblanketten finns som bilaga sist i avtalet. Du kan också lämna meddelandet via e-post, telefon eller brev. Kontaktuppgifterna finns först i avtalet.

**Var ångerfunktionen finns**
Du kan ångra avtalet på webben utan att logga in, med funktionen ”Ångra avtalet här”. Den finns på sidan där du signerade avtalet: öppna signeringslänken igen. Den finns också via länken i mejlet med information om ångerrätt som du får efter att du har tecknat avtalet, och på Mina sidor under Mina avtal. När du har bekräftat att du vill ångra avtalet får du ett kvitto med tidpunkten.

**Om du inte har fått fullständig information om ångerrätten**
Då börjar ångerfristen inte löpa förrän du får informationen. Rätten att ångra avtalet upphör dock senast ett år efter den dag då ångerfristen annars skulle ha gått ut.

Information om ångerrätt och tillgängliga kontaktvägar finns på {{bolag.angerratt_webb}}.

**Om du har begärt att leveransen ska börja under ångerfristen**
Ångrar du avtalet efter att leveransen har börjat betalar du för den el som har levererats fram till att du ångrade dig. Har du inte begärt det betalar du inget för den elen.

Att du har begärt tidigare leveransstart innebär inte att du avstår från din ångerrätt.

Återbetalning sker utan onödigt dröjsmål och senast inom 14 dagar efter mottagandet av Kundens meddelande. Ingen brytavgift, administrativ avgift eller kostnad för avveckling av prissäkringar tas ut när Kunden utnyttjar ångerrätten.

{{bolag.kortnamn}} ska utan dröjsmål vidta tillämpliga åtgärder för att stoppa eller rätta ett påbörjat leverantörsbyte. Ett tidigare uppsagt elhandelsavtal återupptas inte automatiskt genom att Kunden ångrar avtalet med {{bolag.kortnamn}}.
{{/om}}

## UNDERSKRIFTER

[ ] villkor.accept: Kunden bekräftar genom sin företrädare att Kunden tagit del av och accepterat avsnitt 1–9, inklusive bestämmelserna om ersättning vid förtida upphörande.

[ ] bekraftelse.fast_pris: Kunden bekräftar att Kunden tagit del av bindningstiden, det fasta priset och villkoren för förtida upphörande.

{{#om angerratt}}
[ ] anger.tidig_start: Kunden, som är en enskild firma, begär uttryckligen att leveransen får påbörjas innan ångerfristen löpt ut och är införstådd med eventuell proportionell betalningsskyldighet enligt avsnittet Ångerrätt för enskild firma.

Begäran om tidigare leveransstart är frivillig.
{{/om}}

[[avsnitt:avtalets_ingaende]]
Avtalet ingås när Kunden signerar. Elektroniskt signeringsintyg utgör en del av avtalet.

**För Kunden**
Företagsnamn: {{kund.namn}}
Organisationsnummer: {{kund.orgnr}}
Företrädare: {{kund.foretradare}}

[[underskrift:kund]]

[[underskrift:bolag]]

{{#om angerratt}}
[[avsnitt:angerblankett]]
## Bilaga: Ångerblankett

Fyll i och skicka in den här blanketten bara om du vill ångra avtalet.

Till {{bolag.namn}}
{{bolag.adress}}, {{bolag.postnummer_ort}}
E-post: {{bolag.epost}}
Telefon: {{bolag.telefon}}

Jag/Vi (*) meddelar härmed att jag/vi (*) frånträder mitt/vårt (*) avtal om leverans av el, avtalsnummer {{avtal.nummer}}.

| Avtalet ingicks den | ______________________________ |
| Konsumentens/konsumenternas namn | ______________________________ |
| Konsumentens/konsumenternas adress | ______________________________ |
| Konsumentens/konsumenternas underskrift (endast om blanketten lämnas på papper) | ______________________________ |
| Datum | ______________________________ |

(*) Stryk det som inte gäller.
{{/om}}
