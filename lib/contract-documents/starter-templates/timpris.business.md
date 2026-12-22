# {{bolag.namn}}

**Elhandel för företag**
Datum: {{avtal.avtalsdatum}}

# ELHANDELSAVTAL FÖR FÖRETAG

## Timpris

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

Avtalet avser Kundens näringsverksamhet och omfattar angiven uttagspunkt samt eventuella tillhörande anläggningsbilagor.

### 1.1 Informationsfullmakt

[ ] fullmakt.information: Kunden ger genom sin företrädare {{bolag.kortnamn}} fullmakt att från berört nätföretag och nuvarande elleverantör inhämta, ta emot och kontrollera följande uppgifter.

- Anläggnings-ID, mätpunkts-ID och områdes-ID.
- Anläggningsadress och elområde.
- Uppgifter om innehavare av nätavtalet.
- Mätmetod och förutsättningar för timmätning.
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

Fullmakten ersätter inte det särskilda samtycket till dynamiskt elpris.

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

Kunden beställer härmed leverans av el enligt produkten {{bolag.kortnamn}} Timpris Företag.

Kundens faktiska elförbrukning prissätts utifrån det aktuella marknadspriset under respektive leveranstimme.

|| **Villkor** | **Avtalade uppgifter** ||
| **Avtalsprodukt** | Timpris |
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
| **Fast påslag** | {{pris.paslag}} öre/kWh |
| **Fast månadsavgift** | {{pris.manadsavgift}} kr/månad |
| **Rörliga inköpskostnader** | Enligt avsnitt 3 |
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

Avtalad rabatt gäller under angiven kampanjperiod och förutsätter ett aktivt elhandelsavtal.

Efter kampanjperiodens slut tillämpas avtalets priser och avgifter utan rabatt.

Vid avslut upphör rätten till framtida rabatter. Redan erhållna rabatter återkrävs inte.

Rabatter kan inte kombineras om inte annat uttryckligen avtalats.

Kampanjperioden medför ingen separat bindningstid.
{{/om}}

## 3. Prisberäkning och inköpskostnader

### 3.1 Timpris

Kundens elhandelspris baseras på det vid varje leveranstimme gällande spotpriset på Nord Pools dagen före-marknad inom Kundens elområde. När spotpriset fastställs per kvart är timpriset medelvärdet av timmens kvartspriser.

Kundens registrerade elförbrukning under respektive timme multipliceras med motsvarande spotpris.

Kostnaderna summeras för aktuell leveransperiod, varefter rörliga inköpskostnader, avtalat påslag och fast månadsavgift tillkommer.

Negativa spotpriser beaktas vid prisberäkningen.

Det slutliga elhandelspriset fastställs efter leveransperiodens utgång.

### 3.2 Rörliga inköpskostnader

Utöver spotpriset tillkommer rörliga kostnader hänförliga till {{bolag.kortnamn}} anskaffning, hantering och leverans av el.

Dessa kostnader omfattar i tillämpliga delar följande.

- Balansansvar och obalanskostnader.
- Handels- och avräkningskostnader.
- Clearing- och börsavgifter.
- Avgifter till Nord Pool.
- Avgifter till Svenska kraftnät.
- Avgifter till balansansvarig part.
- Elcertifikat.
- Ursprungsgarantier när sådana omfattas av leveransen.
- Valutaväxlingskostnader hänförliga till elinköp.

Rörliga inköpskostnader beräknas utifrån {{bolag.kortnamn}} faktiska nettokostnader för berörd produkt, kundkategori, elområde och leveransperiod, fördelade på motsvarande levererad elvolym.

Gemensamma kostnader fördelas proportionellt utifrån tillämpliga leveransvolymer.

Erhållna krediter och kostnadsreduktioner ska beaktas. Samma kostnad får inte debiteras flera gånger.

Någon separat profilkostnad tillkommer inte för el som redan prissatts utifrån Kundens faktiska förbrukning per timme.

Rörliga inköpskostnader fastställs månadsvis i efterhand och får variera mellan faktureringsperioderna utan särskild förhandsavisering när variationerna följer av avtalad beräkningsmodell.

### 3.3 Fast påslag

Kunden erlägger det avtalade påslag som framgår av avsnitt 2.

Påslaget tillämpas på Kundens hela faktiska elförbrukning under respektive leveransperiod.

### 3.4 Fast månadsavgift

Månadsavgiften debiteras i sin helhet per anläggning och påbörjad kalendermånad, oavsett antalet leveransdagar.

Detta gäller även vid leveransstart, leveransavslut, flytt, ägarbyte och leverantörsbyte.

Månadsavgiften debiteras även när förbrukningen uppgår till noll kilowattimmar, förutsatt att avtalet varit aktivt.

[[avsnitt:risker]]
### 3.5 Dynamisk prissättning och marknadsrisk

Kunden är införstådd med att elpriset kan förändras varje timme och att Kundens faktiska kostnad påverkas av när elen förbrukas.

Avtalet innebär möjligheter till kostnadsbesparingar genom anpassning av förbrukningen men medför även risk för högre kostnader under perioder med höga marknadspriser.

{{bolag.kortnamn}} lämnar ingen garanti avseende framtida prisnivåer, besparingar eller ekonomiskt utfall.

Avtalet innehåller inget pristak.

Timpris förutsätter att nätföretaget mäter och rapporterar Kundens förbrukning per timme. Kunden ansvarar för eventuell utrustning för egen förbrukningsstyrning.

[[avsnitt:prisandring]]
## 4. Pris- och villkorsändringar

Vid tillsvidareavtal förbehåller sig {{bolag.kortnamn}} rätten att justera påslag, månadsavgifter och övriga avtalade prisvillkor med anledning av förändrade inköpskostnader, marknadsförutsättningar, administrativa kostnader, finansieringskostnader, balansansvar, myndighetsbeslut, förändrad lagstiftning eller andra kostnadsförändringar som påverkar leveransen och som inte redan beaktats genom övriga priskomponenter.

Vill {{bolag.kortnamn}} ändra påslaget, månadsavgiften eller andra avtalsvillkor lämnar {{bolag.kortnamn}} ett särskilt meddelande till Kunden senast två veckor innan ändringen träder i kraft.

Meddelandet anger vad som ändras, skälen till och villkoren för ändringen, vilken dag ändringen träder i kraft och att Kunden har rätt att säga upp avtalet utan avgift.

Meddelandet är skilt från fakturan. Det får skickas samtidigt som en faktura, men det räcker inte att ändringen syns på fakturan.

Förändringar av spotpriser, rörliga inköpskostnader och andra rörliga prisdelar enligt avtalad beräkningsmodell tillämpas löpande utan särskilt godkännande från Kunden.

Vid tidsbestämt avtal gäller avtalade fasta påslag och avgifter under avtalad löptid.

## 5. Leverans och avtalstid

### 5.1 Leveransstart

{{bolag.kortnamn}} ansvarar för erforderlig anmälan av leverantörsbyte till berört nätföretag.

Leveransen förutsätter att timmätning och erforderlig mätvärdesrapportering är tillgänglig.

Om tekniska förutsättningar för timpris saknas ska parterna träffa särskild överenskommelse om fortsatt hantering. Kunden får avstå från avtalet utan kostnad om produkten inte kan levereras.

Kunden ansvarar för att tidigare elhandelsavtal kan avslutas samt för kostnader som följer av tidigare avtalsförhållanden.

[[avsnitt:avtalstid]]
### 5.2 Avtalstid

Avtalstiden anges i avsnitt 2. Avtalet kan tecknas tills vidare, under 12 månader eller under 24 månader.

{{#om tidsbestamt}}
[[avsnitt:forlangning]]
Avtalet gäller från leveransstart till och med avtalets slutdatum enligt avsnitt 2. Det upphör då och förlängs inte automatiskt. Ingen ny bindningstid uppstår.

{{bolag.kortnamn}} lämnar ett särskilt meddelande tidigast 90 dagar och senast 60 dagar före avtalstidens utgång om slutdatum och konsekvenserna av att avtalet upphör.

Om Kunden då varken har bytt elleverantör eller slutat ta ut el fortsätter {{bolag.kortnamn}} enligt lag att leverera el till Kunden, till dess att Kunden slutar ta ut el, en annan elleverantör tar över eller leveransen får avbrytas enligt lag. Priset för den fortsatta leveransen höjs inte utan att Kunden har fått ett särskilt meddelande i tid enligt avsnitt 4.
{{/om}}

[[avsnitt:uppsagning]]
### 5.3 Uppsägning

Kunden får säga upp avtalet med en uppsägningstid på {{avtal.uppsagningstid}}, även under en tidsbestämd avtalsperiod.

Uppsägning kan lämnas via e-post, telefon eller brev.

[[avsnitt:fortida_uppsagning]]
Avtalet kan avslutas utan särskild uppsägningsavgift.

Ett tidigare genomfört leverantörsbyte eller definitivt upphörande av Kundens uttag beaktas enligt tillämplig lagstiftning.

{{bolag.kortnamn}} får säga upp avtalet enligt tillämplig lagstiftning och med beaktande av gällande leveransskyldighet.

### 5.4 Ekonomiskt ansvar vid avslut

Kunden ansvarar för betalning av levererad el, full månadsavgift för varje påbörjad leveransmånad samt övriga avtalsenliga fordringar.

Rätten till betalning och efterdebitering kvarstår efter avtalets upphörande.

[[avsnitt:fakturering]]
## 6. Mätning, fakturering och betalning

### 6.1 Fakturering

Fakturering sker månadsvis i efterskott baserat på registrerad förbrukning under respektive leveranstimme.

Det sammanvägda elhandelspriset för faktureringsperioden får redovisas som ett genomsnittligt pris per förbrukad kilowattimme i den utsträckning gällande bestämmelser medger detta.

Genomsnittspriset beräknas genom att periodens sammanlagda förbrukningsbaserade elhandelskostnad divideras med periodens totala förbrukning.

Månadsavgift och mervärdesskatt tillkommer.

Nätavgifter och energiskatt som debiteras av nätföretaget omfattas inte av avtalet.

### 6.2 Betalningsvillkor

**Betalning ska vara angiven betalningsmottagare tillhanda senast {{avtal.betalningsvillkor}} dagar från fakturadatum.**

Betalning sker till det bankgiro som anges på fakturan med korrekt betalningsreferens.

{{bolag.kortnamn}} tillhandahåller alternativa betalningssätt i enlighet med gällande lagstiftning.

### 6.3 Mätvärden och efterdebitering

Nätföretagets rapporterade mätvärden ligger till grund för faktureringen.

Vid saknade eller ofullständiga mätvärden får {{bolag.kortnamn}} använda tillgängliga beräknade värden enligt gällande bestämmelser.

{{bolag.kortnamn}} får korrigera tidigare fakturering när nya mätvärden eller korrigerade avräkningsunderlag erhållits.

Korrigering får medföra efterdebitering eller kreditering, även efter avtalets upphörande inom tillämpliga preskriptionsfrister.

### 6.4 Försenad betalning

Vid försenad betalning debiteras dröjsmålsränta enligt räntelagen.

{{bolag.kortnamn}} har rätt att debitera lagligen tillåtna påminnelseavgifter, inkassokostnader, förseningsersättning och övriga ersättningsgilla indrivningskostnader.

Förfallna fordringar får överlämnas till extern inkassohantering eller rättslig indrivning.

### 6.5 Kreditprövning och säkerhet

{{bolag.kortnamn}} får genomföra kreditprövning vid avtalets ingående och under avtalstiden när sakliga skäl föreligger.

Vid försämrad kreditvärdighet, upprepade betalningsförseningar eller dokumenterad betalningsrisk får {{bolag.kortnamn}} begära skälig säkerhet eller förskottsbetalning i den utsträckning lag medger.

### 6.6 Överlåtelse av fakturor och fordringar

{{bolag.kortnamn}} får utan ytterligare godkännande från Kunden helt eller delvis sälja, överlåta, pantsätta eller på annat sätt disponera över befintliga och framtida fordringar enligt avtalet.

Överlåtelse får ske till bank, finansbolag, factoringbolag, kreditinstitut eller annan tredje part.

Efter underrättelse ska Kunden betala enligt de nya betalningsanvisningarna.

Kundens rätt att framställa invändningar enligt avtalet och tillämplig lag kvarstår.

## 7. Överlåtelse, leveransansvar och avtalsbrott

### 7.1 Överlåtelse av avtal

Kunden samtycker till att {{bolag.kortnamn}} får sälja eller överlåta hela avtalet, inklusive tillhörande rättigheter och skyldigheter, till annan elleverantör som kan fullgöra avtalet.

Överlåtelse får ske inom eller utanför {{bolag.kortnamn}} koncern samt i samband med överlåtelse av hela eller delar av verksamheten.

Överlåtelse får genomföras utan ytterligare godkännande under förutsättning att avtalsvillkoren förblir oförändrade och att tillämpliga lagkrav, inklusive eventuella särskilda samtyckeskrav, uppfylls.

Kunden informeras om överlåtelsen och den nya leverantörens kontaktuppgifter.

{{bolag.kortnamn}} får anlita externa leverantörer och samarbetspartner för fullgörandet av avtalet.

Kunden får inte överlåta avtalet utan {{bolag.kortnamn}} föregående skriftliga godkännande.

### 7.2 Parternas ansvar

{{bolag.kortnamn}} ansvarar för anskaffning och försäljning av el samt erforderliga arrangemang avseende balansansvar.

Nätföretaget ansvarar för överföring, mätning och elnätets tekniska funktion.

Kunden ansvarar för giltigt nätavtal, korrekta uppgifter och att förändrade förhållanden meddelas {{bolag.kortnamn}} utan dröjsmål.

Kunden ansvarar för styrkta direkta kostnader som uppstår genom Kundens försummelse.

Vid eventuell inmatning av el gäller tillämplig lagstiftning.

### 7.3 Ansvarsbegränsning

[[avsnitt:ersattning]]
{{bolag.kortnamn}} ansvarar för styrkt direkt skada som orsakats genom {{bolag.kortnamn}} försummelse. Kunden begär ersättning hos {{bolag.kortnamn}} via {{bolag.epost}}.

{{bolag.kortnamn}} ansvarar inte för indirekt skada, produktionsbortfall, utebliven vinst, omsättningsförlust eller annan följdskada, utom vid uppsåt, grov vårdslöshet eller när tvingande lag föreskriver annat.

{{bolag.kortnamn}} ansvarar inte för fel i nätföretagets tekniska system eller Kundens egen styrutrustning, om inte {{bolag.kortnamn}} genom eget vållande har medverkat till skadan.

### 7.4 Avtalsbrott och befrielsegrunder

Vid väsentligt avtalsbrott får den andra parten, efter skälig rättelsefrist, vidta tillåtna rättsliga åtgärder.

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

Nödvändiga uppgifter får lämnas till berörda nätföretag, balansansvariga, finansieringspartner, factoringbolag, inkassobolag, leverantörer och andra behöriga mottagare när rättslig grund föreligger.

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

### Särskilt samtycke till dynamiskt elpris

Detta samtycke ska inhämtas separat före avtalets ingående.

[ ] samtycke.timpris: Kunden samtycker uttryckligen till dynamisk prissättning med timpris enligt detta avtal.

Kunden bekräftar att information om möjligheter, kostnader och risker har erhållits.

[[underskrift:kund]]

Datum och tid framgår vid elektronisk signering av tillhörande signeringsintyg.

## UNDERSKRIFTER

[ ] villkor.accept: Kunden bekräftar genom sin företrädare att Kunden har tagit del av och accepterar avsnitt 1–9 samt tillhörande bilagor.

{{#om angerratt}}
[ ] anger.tidig_start: Kunden, som är en enskild firma, begär uttryckligen att leveransen får påbörjas innan ångerfristen löpt ut och är införstådd med eventuell proportionell betalningsskyldighet enligt avsnittet Ångerrätt för enskild firma.

Begäran om tidigare leveransstart är frivillig.
{{/om}}

[[avsnitt:avtalets_ingaende]]
Genom Kundens underskrift och {{bolag.kortnamn}} elektroniska utfärdande accepterar parterna avsnitt 1–9 samt tillhörande bilagor. Avtalet ingås när Kunden signerar.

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
