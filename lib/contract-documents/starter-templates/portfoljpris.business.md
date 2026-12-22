# {{bolag.namn}}

**Elhandel för företag**
Datum: {{avtal.avtalsdatum}}

# ELHANDELSAVTAL FÖR FÖRETAG

## Portföljpris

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

Kunden beställer härmed leverans av el enligt produkten {{bolag.kortnamn}} Portföljpris Företag.

Produkten innebär att hela Kundens faktiska elförbrukning prissätts genom den förvaltade inköpsportfölj som anges nedan. Avtalet har ingen rörlig spotprisandel och ingen fast prisandel.

|| **Villkor** | **Avtalade uppgifter** ||
| **Avtalsprodukt** | Portföljpris |
{{#om tillsvidare}}
| **Avtalstid** | Tills vidare |
{{/om}}
{{#om tidsbestamt}}
| **Avtalstid** | {{avtal.bindning_manader}} månader |
{{/om}}
| **Leveransstart** | {{avtal.leveransstart}} |
{{#om tidsbestamt}}
| **Avtalets slutdatum** | {{avtal.slutdatum}} |
{{/om}}
| **Inköpsportfölj** | {{pris.inkopsportfolj}} |
| **Prissättning** | Hela elförbrukningen genom inköpsportföljen |
| **Fast påslag** | {{pris.paslag}} öre/kWh |
| **Fast månadsavgift** | {{pris.manadsavgift}} kr/månad |
| **Förvaltat elpris och rörliga inköpskostnader** | Enligt avsnitt 3, fastställs i efterhand per leveransmånad |
{{#om kampanj}}
| **Kampanj och rabatt** | {{pris.kampanj}} |
| **Kampanjperiod** | {{pris.kampanjperiod}} |
{{/om}}
| **Brytavgift** | Ingen |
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

Kampanjperioden medför ingen separat bindningstid.
{{/om}}

## 3. Prisberäkning, förvaltning och inköpskostnader

### 3.1 Förvaltat elpris

Hela Kundens elförbrukning prissätts genom inköpsportföljen {{pris.inkopsportfolj}}.

Det förvaltade elpriset baseras på det genomsnittliga spotpriset på Nord Pools dagen före-marknad inom Kundens elområde, justerat för det ekonomiska utfallet av {{bolag.kortnamn}} prissäkringar inom inköpsportföljen enligt avsnitt 3.3.

Spotpriset beräknas som det aritmetiska medelvärdet av samtliga tillämpliga spotpriser under respektive kalendermånad.

Negativa spotpriser beaktas vid beräkningen.

### 3.2 Förvaltning och prissäkring

Kunden accepterar att {{bolag.kortnamn}} inom ramen för denna produkt och inköpsportföljen självständigt beslutar om tidpunkt, omfattning och genomförande av prissäkringar.

Prissäkringsgraden får variera mellan 0 och 100 procent av inköpsportföljens prognostiserade elvolym.

{{bolag.kortnamn}} får genomföra prissäkringar för olika leveransperioder och vid olika handelstillfällen utifrån rådande marknadsförhållanden.

Förvaltningen sker i {{bolag.kortnamn}} eget namn och för {{bolag.kortnamn}} egen räkning.

Kunden får ingen äganderätt till eller annan rätt i {{bolag.kortnamn}} prissäkringsinstrument och ingår inga egna finansiella transaktioner genom avtalet.

Kunden kan inte begära att enskilda prissäkringar genomförs, ändras eller avslutas.

### 3.3 Beräkning av det förvaltade elpriset

Det ekonomiska utfallet av prissäkringarna fördelas på inköpsportföljens elvolym inom respektive elområde och leveransperiod.

Prissäkringarnas nettokostnad beräknas genom att betalda avräkningsbelopp minskas med mottagna avräkningsbelopp.

Nettobeloppet fördelas på inköpsportföljens faktiska förbrukning under motsvarande leveransperiod och omräknas till öre per kilowattimme.

Ett positivt kostnadsutfall ökar det förvaltade elpriset. Ett negativt kostnadsutfall minskar det förvaltade elpriset.

Om den prissäkrade volymen överstiger inköpsportföljens faktiska förbrukning justeras avräkningen proportionellt. Överskjutande volym belastar {{bolag.kortnamn}}.

Endast prissäkringar som i förväg hänförts till inköpsportföljen, elområdet och leveransperioden får ingå i beräkningen.

Om inga prissäkringar genomförts för en leveransperiod motsvarar det förvaltade elpriset månadens genomsnittliga spotpris i Kundens elområde.

Det förvaltade elpriset är detsamma för all förbrukning i inköpsportföljen inom samma elområde och leveransperiod.

### 3.4 Rörliga inköpskostnader

Utöver det förvaltade elpriset tillkommer rörliga inköpskostnader.

Dessa omfattar i tillämpliga delar följande.

- Balansansvar och obalanskostnader.
- Profil- och volymkostnader.
- Handels- och avräkningskostnader.
- Clearing- och börsavgifter.
- Avgifter till Nord Pool.
- Avgifter till Svenska kraftnät.
- Avgifter till balansansvarig part.
- Elcertifikat.
- Ursprungsgarantier när sådana omfattas av leveransen.
- Valutaväxlingskostnader hänförliga till elinköp.

Profilkostnaden beräknas som skillnaden mellan förbrukningsvägt inköpspris för relevant kundkollektiv och områdets genomsnittliga spotpris.

Övriga kostnader beräknas utifrån {{bolag.kortnamn}} faktiska nettokostnader för aktuell produkt, kundkategori, elområde och leveransperiod, fördelade på motsvarande levererad elvolym.

Kostnader som redan ingår i förvaltningens ekonomiska utfall får inte dubbeldebiteras.

Erhållna krediter och kostnadsreduktioner ska beaktas.

Rörliga inköpskostnader fastställs månadsvis i efterhand och får variera mellan faktureringsperioderna utan särskild förhandsavisering när variationerna följer av avtalad beräkningsmodell.

### 3.5 Elhandelspris per leveransmånad

Kundens elhandelspris per kilowattimme för en leveransmånad är summan av det förvaltade elpriset, de rörliga inköpskostnaderna och det avtalade påslaget.

Påslaget tillkommer en gång per förbrukad kilowattimme.

Elhandelspriset tillämpas på Kundens faktiska elförbrukning under respektive leveransmånad.

Det förvaltade elpriset och de rörliga inköpskostnaderna fastställs i efterhand för varje leveransmånad.

Det slutliga elhandelspriset för varje leveransmånad framgår av Kundens faktura.

### 3.6 Fast månadsavgift

Månadsavgiften debiteras i sin helhet per anläggning och påbörjad kalendermånad oavsett antalet leveransdagar.

Detta gäller även vid leveransstart, leveransavslut, flytt, ägarbyte, leverantörsbyte och månader utan registrerad förbrukning under ett aktivt avtal.

### 3.7 Möjligheter, kostnader och risker

Förvaltningen innebär att elen prissäkras vid olika tidpunkter. Det kan jämna ut prisvariationer jämfört med ett elpris som helt följer spotpriset, men ger ingen garanti för ett lägre pris.

Kundens kostnader består av det förvaltade elpriset, de rörliga inköpskostnaderna, påslaget och månadsavgiften enligt avsnitt 2 och 3. Kostnaden för prissäkringarna ingår i det förvaltade elpriset.

Det förvaltade elpriset är inte ett fast pris. Det förändras från månad till månad och kan bli både högre och lägre än marknadens spotpris.

Avtalet har inget pristak. Det finns ingen övre gräns för det förvaltade elpriset eller för Kundens totala kostnad, som även beror på hur mycket el Kunden använder.

{{bolag.kortnamn}} lämnar ingen garanti avseende framtida prisnivåer, besparingar, avkastning eller ekonomiskt utfall.

{{bolag.kortnamn}} ansvarar för att förvaltningen genomförs enligt den avtalade metoden.

### 3.8 Redovisning av utfallet

Fakturan för varje leveransmånad redovisar det förvaltade elpriset, de rörliga inköpskostnaderna, påslaget, månadsavgiften och eventuella rabatter.

Kunden kan vända sig till {{bolag.kortnamn}} kundservice på {{bolag.epost}} med frågor om hur elhandelspriset för en leveransmånad har beräknats.

[[avsnitt:prisandring]]
## 4. Pris- och villkorsändringar

{{#om tillsvidare}}
{{bolag.kortnamn}} förbehåller sig rätten att justera påslag, månadsavgift och övriga avtalade prisvillkor med anledning av förändrade inköpskostnader, marknadsförutsättningar, administrativa kostnader, finansieringskostnader, balansansvar, myndighetsbeslut eller andra kostnadsförändringar som inte redan har beaktats genom övriga priskomponenter.
{{/om}}
{{#om tidsbestamt}}
Avtalat påslag och avtalad månadsavgift gäller oförändrade under avtalstiden, med undantag för i förväg avtalade kampanjperioder och förändringar som följer av tvingande lag.
{{/om}}

Förändringar av spotpriser, rörliga inköpskostnader, prissäkringsgrad och ekonomiskt utfall av förvaltningen inom ramen för avtalad prismodell är inte villkorsändringar. De tillämpas löpande enligt avsnitt 3 utan särskilt godkännande från Kunden.

Vill {{bolag.kortnamn}} ändra påslaget, månadsavgiften eller andra avtalsvillkor lämnar {{bolag.kortnamn}} ett särskilt meddelande till Kunden senast två månader innan ändringen träder i kraft.

Meddelandet anger vad som ändras, skälen till och villkoren för ändringen, vilken dag ändringen träder i kraft och att Kunden har rätt att säga upp avtalet utan avgift.

Meddelandet är skilt från fakturan. Det får skickas samtidigt som en faktura, men det räcker inte att ändringen syns på fakturan.

## 5. Leverans, avtalstid och uppsägning

### 5.1 Leveransstart

{{bolag.kortnamn}} ansvarar för erforderlig anmälan av leverantörsbyte till berört nätföretag.

Leverans påbörjas vid avtalad tidpunkt under förutsättning att erforderliga registreringar genomförts.

Kunden ansvarar för att tidigare elhandelsavtal kan avslutas och för kostnader som följer av tidigare avtalsförhållanden.

[[avsnitt:avtalstid]]
[[avsnitt:forlangning]]
### 5.2 Avtalstid

{{#om tillsvidare}}
Avtalet gäller tills vidare utan bindningstid.
{{/om}}
{{#om tidsbestamt}}
Avtalet gäller från leveransstart till och med avtalets slutdatum enligt avsnitt 2.

{{bolag.kortnamn}} lämnar ett särskilt meddelande tidigast 90 dagar och senast 60 dagar före avtalstidens utgång om slutdatum och konsekvenserna av att avtalet upphör.

Avtalet upphör vid avtalstidens utgång och förlängs inte automatiskt. Ingen ny bindningstid uppstår.

Om Kunden då varken har bytt elleverantör eller slutat ta ut el fortsätter {{bolag.kortnamn}} enligt lag att leverera el till Kunden, till dess att Kunden slutar ta ut el, en annan elleverantör tar över eller leveransen får avbrytas enligt lag. Priset för den fortsatta leveransen höjs inte utan att Kunden har fått ett särskilt meddelande i tid enligt avsnitt 4.
{{/om}}

[[avsnitt:uppsagning]]
### 5.3 Uppsägning

Kunden får säga upp avtalet med en uppsägningstid på {{avtal.uppsagningstid}}.

{{#om tidsbestamt}}
Uppsägning med samma uppsägningstid får ske även under avtalstiden.
{{/om}}

Uppsägning kan lämnas via e-post, telefon eller brev.

Ett tidigare genomfört leverantörsbyte eller definitivt upphörande av Kundens uttag beaktas enligt tillämplig lagstiftning.

{{bolag.kortnamn}} får säga upp avtalet enligt gällande lagstiftning och med beaktande av tillämplig leveransskyldighet.

### 5.4 Ekonomiskt ansvar vid avslut

Kunden ansvarar för levererad el, full månadsavgift för varje påbörjad leveransmånad samt övriga avtalsenliga fordringar.

Det ekonomiska utfallet av förvaltningen fram till leveransens upphörande ingår i slutfaktureringen.

{{bolag.kortnamn}} ansvarar för kostnaden för kvarvarande prissäkringar efter Kundens leveransavslut.

[[avsnitt:fortida_uppsagning]]
Ingen särskild brytavgift utgår enligt denna produkt.

{{#om tidsbestamt}}
Det gäller även när Kunden säger upp avtalet före avtalstidens slut, eftersom det förvaltade elpriset inte är ett fast pris.
{{/om}}

{{bolag.kortnamn}} rätt till betalning och efterdebitering kvarstår efter avtalets upphörande.

[[avsnitt:fakturering]]
## 6. Mätning, fakturering och betalning

### 6.1 Fakturering

Fakturering sker månadsvis i efterskott grundat på Kundens registrerade elförbrukning och elhandelspriset enligt avsnitt 3.

Fakturan redovisar det förvaltade elpriset, rörliga inköpskostnader och påslag enligt avsnitt 3.8 i den omfattning tillämpliga bestämmelser medger.

Månadsavgift och mervärdesskatt tillkommer.

Elnätsavgifter och energiskatt som debiteras av nätföretaget omfattas inte av avtalet.

### 6.2 Betalningsvillkor

**Betalning ska vara angiven betalningsmottagare tillhanda senast {{avtal.betalningsvillkor}} dagar från fakturadatum.**

Betalning sker till det bankgiro som anges på fakturan med korrekt betalningsreferens.

{{bolag.kortnamn}} tillhandahåller alternativa betalningssätt enligt tillämplig lagstiftning.

### 6.3 Mätvärden och korrigering

Fakturering grundas på nätföretagets rapporterade mätvärden.

Om fullständiga mätvärden saknas får {{bolag.kortnamn}} använda tillgängliga beräknade mätvärden enligt gällande bestämmelser.

{{bolag.kortnamn}} får korrigera tidigare fakturering när rättade mätvärden, avräkningsunderlag eller korrigerade beräkningar av inköpsportföljens faktiska utfall erhållits.

Korrigering kan medföra efterdebitering eller kreditering även efter avtalets upphörande inom tillämpliga preskriptionsfrister.

### 6.4 Försenad betalning

Vid försenad betalning debiteras dröjsmålsränta enligt räntelagen.

{{bolag.kortnamn}} får debitera lagligen tillåtna påminnelseavgifter, inkassokostnader, förseningsersättning och övriga ersättningsgilla indrivningskostnader.

Förfallna fordringar får överlämnas till extern inkassohantering eller rättslig indrivning.

### 6.5 Kreditprövning och säkerhet

{{bolag.kortnamn}} får genomföra kreditprövning vid avtalets ingående och under avtalstiden när sakliga skäl föreligger.

Vid försämrad kreditvärdighet, upprepade betalningsförseningar eller dokumenterad betalningsrisk får {{bolag.kortnamn}} begära skälig säkerhet eller förskottsbetalning i den omfattning lag medger.

### 6.6 Överlåtelse av fakturor och fordringar

{{bolag.kortnamn}} får utan ytterligare godkännande från Kunden helt eller delvis sälja, överlåta, pantsätta eller på annat sätt disponera över befintliga och framtida fordringar enligt avtalet.

Överlåtelse får ske till bank, finansbolag, factoringbolag, kreditinstitut eller annan tredje part.

Efter underrättelse ska Kunden betala enligt de nya betalningsanvisningarna.

Kundens rätt att framställa invändningar enligt avtalet och tillämplig lag kvarstår.

## 7. Överlåtelse, leveransansvar och avtalsbrott

### 7.1 Överlåtelse av avtal

Kunden samtycker till att {{bolag.kortnamn}} får sälja eller överlåta hela avtalet inklusive tillhörande rättigheter och skyldigheter till annan elleverantör som kan fullgöra avtalet.

Överlåtelse får ske inom eller utanför {{bolag.kortnamn}} koncern samt i samband med överlåtelse av hela eller delar av verksamheten.

Överlåtelse förutsätter att förvärvaren övertar avtalet på oförändrade villkor och kan fullgöra den avtalade förvaltnings- och prisberäkningsmodellen.

Kunden informeras om överlåtelsen och den nya leverantörens kontaktuppgifter.

{{bolag.kortnamn}} får anlita externa leverantörer och samarbetspartner för elinköp, förvaltning, balansansvar, fakturering och administration.

Kunden får inte överlåta avtalet utan {{bolag.kortnamn}} föregående skriftliga godkännande.

### 7.2 Parternas ansvar

{{bolag.kortnamn}} ansvarar för anskaffning och försäljning av el samt erforderliga arrangemang avseende balansansvar.

Nätföretaget ansvarar för överföring, mätning och elnätets tekniska funktion.

Kunden ansvarar för giltigt nätavtal, korrekta uppgifter och att väsentliga förändringar av verksamhet, anläggningar eller förbrukning meddelas {{bolag.kortnamn}} utan dröjsmål.

Kunden ansvarar för styrkta direkta kostnader som uppstår genom Kundens försummelse.

Vid eventuell inmatning av el gäller tillämplig lagstiftning.

### 7.3 Ansvarsbegränsning

[[avsnitt:ersattning]]
{{bolag.kortnamn}} ansvarar för styrkt direkt skada som orsakats genom {{bolag.kortnamn}} försummelse. Kunden begär ersättning hos {{bolag.kortnamn}} via {{bolag.epost}}.

Marknadsförändringar eller ett negativt ekonomiskt utfall av en förvaltning som genomförts enligt avtalad metod utgör i sig inte avtalsbrott.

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

[ ] villkor.accept: Kunden bekräftar genom sin företrädare att Kunden tagit del av och accepterat avsnitt 1–9.

[ ] bekraftelse.forvaltning: Kunden bekräftar genom sin företrädare att Kunden har tagit del av informationen om förvaltning, prissäkring, möjligheter, kostnader och risker i avsnitt 3, att hela elförbrukningen prissätts genom inköpsportföljen och att priset inte är fast och saknar pristak.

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
