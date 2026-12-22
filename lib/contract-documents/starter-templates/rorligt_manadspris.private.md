# Elhandelsavtal – Rörligt månadspris

## 1. Avtalsparter och fullmakt

### Elleverantör och fullmaktstagare

**{{bolag.namn}}**
Organisationsnummer {{bolag.orgnr}}
{{bolag.adress}}, {{bolag.postnummer_ort}}
{{bolag.epost}} | {{bolag.webb}} | Telefon: {{bolag.telefon}}

Nedan benämnd **{{bolag.kortnamn}}**.

### Kund och fullmaktsgivare

|| **Kunduppgifter** | ||
| Namn | {{kund.namn}} |
| Personnummer | {{kund.personnummer}} |
| Adress, postnummer och ort | {{kund.adress}}, {{kund.postnummer_ort}} |
{{#om kund_telefon}}
| Telefonnummer | {{kund.telefon}} |
{{/om}}
| E-postadress | {{kund.epost}} |
{{#om faktura_avvikande}}
| Fakturaadress, om avvikande | {{kund.fakturaadress}} |
{{/om}}

Nedan benämnd **Kunden**.

### Anläggningsuppgifter

|| **Leveransuppgifter** | ||
| Anläggningsadress | {{anlaggning.adress}} |
| Anläggnings-ID | {{anlaggning.id}} |
| Områdes-ID | {{anlaggning.omrades_id}} |
| Elområde | {{anlaggning.elomrade}} |

Om anläggningsuppgifter saknas vid fullmaktens utfärdande får {{bolag.kortnamn}} komplettera dessa efter kontroll med berört nätföretag. Uppgifterna ska vara verifierade innan leverantörsbytet genomförs.

### 1.1 Informationsfullmakt

[ ] fullmakt.information: Kunden ger härmed {{bolag.kortnamn}} fullmakt att för Kundens räkning inhämta, ta emot och kontrollera uppgifter från berört nätföretag och nuvarande elleverantör avseende ovan angiven anläggning.

Fullmakten omfattar följande uppgifter.

- Anläggnings-ID, mätpunkts-ID och områdes-ID.
- Anläggningsadress och tillhörande elområde.
- Uppgifter om innehavare av nätavtalet.
- Uppgifter om nuvarande elleverantör.
- Nuvarande avtalsform och avtalsperiod.
- Bindningstid och uppsägningstid.
- Avtalets slutdatum.
- Tidigaste möjliga leverantörsbyte.
- Information om eventuell brytavgift.
- Uppgifter som är direkt nödvändiga för att kontrollera och genomföra det aktuella leverantörsbytet.

### 1.2 Fullmakt för uppsägning och leverantörsbyte

[ ] fullmakt.byte: Kunden ger härmed {{bolag.kortnamn}} fullmakt att för Kundens räkning säga upp befintligt elhandelsavtal, begära uppsägningsbekräftelse och samordna övergången till {{bolag.kortnamn}} enligt detta avtal.

{{bolag.kortnamn}} får företräda Kunden gentemot tidigare elleverantör och berört nätföretag i frågor som är direkt hänförliga till uppdraget.

{{bolag.kortnamn}} ska i första hand samordna leveransstarten med den tidpunkt då tidigare avtal kan avslutas utan brytavgift.

Om tidigare avslut medför en kostnad krävs Kundens särskilda godkännande efter information om kostnaden.

Fullmakten omfattar inte rätt att säga upp Kundens nätavtal, teckna andra produkter, ingå andra elhandelsavtal eller disponera över Kundens bankmedel.

### 1.3 Fullmaktens giltighet

{{fullmakt.giltighet}}

Kunden har rätt att när som helst återkalla fullmakten genom att kontakta {{bolag.kortnamn}}.

{{bolag.kortnamn}} ska efter återkallelse upphöra med fortsatt användning av fullmakten och bekräfta återkallelsen.

Kunden bör även underrätta berörda tredje parter som har tagit del av fullmakten.

Vid utnyttjande av ångerrätten upphör {{bolag.kortnamn}} rätt att använda fullmakten för fortsatt genomförande av leverantörsbytet.

En återkallelse innebär inte automatiskt att redan genomförda rättshandlingar återgår.

Fullmakten gäller endast för de alternativ som Kunden aktivt har godkänt.

**Separat godkännande av fullmakt**

[[underskrift:kund]]

Datum och tid framgår vid elektronisk signering av tillhörande signeringsintyg.

[[avsnitt:leverans]]
## 2. Beställning och pris

Kunden beställer leverans av el enligt produkten {{bolag.kortnamn}} Rörligt Månadspris Privat.

|| **Avtalsvillkor** | **Överenskommet pris och villkor** ||
| Avtalsprodukt | Rörligt månadspris |
| Avtalstid | Tills vidare |
| Bindningstid | Ingen |
| Planerad leveransstart | {{avtal.leveransstart}} |
| Fast påslag | {{pris.paslag}} öre/kWh |
| Ordinarie månadsavgift | {{pris.manadsavgift}} kr/månad |
| Rörliga inköpskostnader | Enligt avsnitt 3 |
{{#om kampanj}}
| Kampanj och rabatt | {{pris.kampanj}} |
| Kampanjperiod | {{pris.kampanjperiod}} |
{{/om}}
| Betalningsvillkor | {{avtal.betalningsvillkor}} dagar |
| Uppsägningstid | {{avtal.uppsagningstid}} |

Samtliga angivna kundpriser och avgifter inkluderar mervärdesskatt.

{{#om kampanj}}
### 2.1 Kampanjvillkor

Eventuella rabatter gäller under den angivna kampanjperioden och förutsätter ett aktivt elhandelsavtal för den aktuella uttagspunkten.

När kampanjperioden upphör tillämpas avtalade ordinarie priser och avgifter utan att ett nytt avtal behöver ingås.

Vid avslut upphör rätten till framtida rabatter. Redan erhållna rabatter återkrävs inte på grund av uppsägningen.

Rabatter kan inte kombineras med andra erbjudanden om inte annat uttryckligen avtalats.

Kampanjperioden medför ingen separat bindningstid.
{{/om}}

## 3. Prisberäkning och inköpskostnader

### 3.1 Rörligt månadspris

Kundens elhandelspris baseras på det genomsnittliga spotpriset på Nord Pools dagen före- marknad inom det elområde där Kundens uttagspunkt är belägen.

Det genomsnittliga spotpriset beräknas som det aritmetiska medelvärdet av samtliga spotpriser under respektive kalendermånad.

Samma elhandelspris per kilowattimme tillämpas för hela månadens förbrukning inom aktuellt elområde och berörd kundgrupp.

Till det genomsnittliga spotpriset tillkommer {{bolag.kortnamn}} rörliga inköpskostnader, avtalat påslag och fast månadsavgift.

Negativa spotpriser beaktas vid beräkningen.

### 3.2 Rörliga inköpskostnader

Utöver spotpriset tillkommer rörliga kostnader hänförliga till {{bolag.kortnamn}} anskaffning, hantering och leverans av el.

Dessa kostnader omfattar i tillämpliga delar följande.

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

Profilkostnaden utgörs av skillnaden mellan det förbrukningsvägda spotpriset för {{bolag.kortnamn}} privatkunder med samma produkt inom aktuellt elområde och det genomsnittliga spotpriset inom samma elområde.

Övriga rörliga inköpskostnader beräknas utifrån {{bolag.kortnamn}} faktiska nettokostnader för berörd produkt, kundkategori, elområde och leveransperiod, fördelade på motsvarande levererad elvolym.

Gemensamma kostnader fördelas proportionellt utifrån tillämpliga leveransvolymer.

Erhållna krediter, återbetalningar och kostnadsreduktioner ska beaktas vid beräkningen.

Samma kostnad får inte debiteras genom flera priskomponenter.

Rörliga inköpskostnader fastställs månadsvis i efterhand och får variera mellan olika faktureringsperioder.

Förändringar som följer av den avtalade prisberäkningsmodellen utgör löpande prisvariationer och tillämpas utan särskild förhandsavisering.

### 3.3 Fast påslag

Kunden erlägger det avtalade påslag som framgår av avsnitt 2 med avdrag för eventuella avtalade rabatter.

Påslaget tillämpas på Kundens hela faktiska elförbrukning under respektive leveransperiod.

### 3.4 Fast månadsavgift

Månadsavgiften debiteras per anläggning och påbörjad kalendermånad med avdrag för eventuella avtalade rabatter.

Månadsavgiften debiteras i sin helhet oavsett antalet leveransdagar under den aktuella månaden, även vid leveransstart och leveransavslut, med förbehåll för tvingande konsumentskyddsregler.

Månadsavgiften debiteras även om någon elförbrukning inte har registrerats under månaden, under förutsättning att avtalet varit aktivt.

Vid utnyttjande av lagstadgad ångerrätt tillämpas proportionell debitering i den utsträckning Kunden är betalningsskyldig.

### 3.5 Slutligt elhandelspris

Det sammanlagda elhandelspriset per kilowattimme utgörs av månadens genomsnittliga spotpris, tillämpliga rörliga inköpskostnader och avtalat påslag med avdrag för eventuella rabatter.

Marknadspriser och inköpskostnader omräknas till kundpriser inklusive moms utan att moms debiteras två gånger.

Det slutliga priset för respektive leveransperiod framgår av Kundens faktura.

{{bolag.kortnamn}} lämnar ingen garanti avseende framtida marknadspriser, prisnivåer eller kostnadsbesparingar.

Avtalet innehåller inget pristak.

[[avsnitt:prisandring]]
## 4. Pris- och villkorsändringar

{{bolag.kortnamn}} förbehåller sig rätten att justera påslag och månadsavgifter vid dokumenterade förändringar i kostnader för inköp, handel, administration, finansiering, balansansvar, myndighetsbeslut eller förändrad lagstiftning.

Justeringen ska motsvara förändringen av de kostnader som berör aktuell prisdel och får inte omfatta kostnader som redan har beaktats genom avtalets övriga priskomponenter.

Vid sänkta kostnader ska motsvarande justeringsprincip tillämpas till Kundens fördel.

Vill {{bolag.kortnamn}} ändra påslaget, månadsavgiften eller andra avtalsvillkor lämnar {{bolag.kortnamn}} ett särskilt meddelande till Kunden senast två månader innan ändringen träder i kraft.

Meddelandet anger vad som ändras, skälen till och villkoren för ändringen, vilken dag ändringen träder i kraft och att Kunden har rätt att säga upp avtalet utan avgift.

Meddelandet är skilt från fakturan. Det får skickas samtidigt som en faktura, men det räcker inte att ändringen syns på fakturan.

Förändringar av spotpriser, rörliga inköpskostnader och andra rörliga prisdelar som följer av den avtalade beräkningsmodellen tillämpas löpande utan särskilt godkännande från Kunden.

## 5. Leverans och avtalstid

{{bolag.kortnamn}} ansvarar för erforderlig anmälan av leverantörsbyte till berört nätföretag.

Leverans påbörjas vid avtalad tidpunkt under förutsättning att erforderliga registreringar genomförts och förutsättningarna för leverans är uppfyllda.

{{bolag.kortnamn}} ska informera Kunden om leveransstarten försenas.

Kunden ansvarar för tidigare avtalsförhållanden i den omfattning {{bolag.kortnamn}} inte uttryckligen åtagit sig att hantera dessa enligt lämnad fullmakt.

[[avsnitt:avtalstid]]
Avtalet gäller tills vidare utan bindningstid.

[[avsnitt:uppsagning]]
Kunden har rätt att säga upp avtalet med en uppsägningstid på {{avtal.uppsagningstid}}.

Uppsägning kan lämnas muntligen eller skriftligen via telefon, e-post eller brev.

Avtalet kan avslutas utan särskild uppsägningsavgift eller brytavgift.

Ett tidigare genomfört leverantörsbyte eller definitivt upphörande av Kundens uttag beaktas enligt tillämplig lagstiftning.

Vid flytt ska Kunden underrätta {{bolag.kortnamn}} och nätföretaget.

{{bolag.kortnamn}} får avsluta avtalet i enlighet med tillämplig lagstiftning och med beaktande av gällande leveransskyldighet.

[[avsnitt:fakturering]]
## 6. Mätning, fakturering och betalning

### 6.1 Fakturering

Fakturering sker månadsvis i efterskott grundat på Kundens registrerade elförbrukning och tillämpliga priser och avgifter.

Fakturan ska innehålla föreskriven information om medelspotpris, rörliga kostnader, fasta påslag, fast avgift, rabatter och mervärdesskatt.

Närmare information om ingående priskomponenter och respektive kostnad lämnas på fakturan eller genom tydlig hänvisning till Kundens inloggade kundportal eller applikation i den omfattning gällande föreskrifter medger.

Elnätsavgifter och energiskatt som debiteras av nätföretaget omfattas inte av detta avtal.

Fakturering och obligatorisk faktureringsinformation tillhandahålls utan särskild avgift.

### 6.2 Betalningsvillkor

**Betalningsvillkoret är {{avtal.betalningsvillkor}} dagar från det att fakturan skickats.**

Betalning sker till det bankgiro som anges på respektive faktura med korrekt betalningsreferens.

Kunden får välja mellan de alternativa betalningssätt som {{bolag.kortnamn}} erbjuder enligt gällande bestämmelser.

### 6.3 Mätvärden och korrigering

Fakturering grundas på de mätvärden som rapporteras av berört nätföretag.

Om fullständiga eller korrekta mätvärden saknas får {{bolag.kortnamn}} använda tillgängliga beräknade mätvärden enligt gällande bestämmelser.

{{bolag.kortnamn}} får korrigera tidigare fakturering när nya eller rättade mätvärden eller avräkningsunderlag blir tillgängliga.

Sådan korrigering kan medföra efterdebitering eller kreditering.

Efterdebitering får endast ske inom tillämpliga konsumenträttsliga tidsfrister och villkor.

### 6.4 Försenad betalning

Vid försenad betalning har {{bolag.kortnamn}} rätt att debitera dröjsmålsränta enligt räntelagen.

{{bolag.kortnamn}} får debitera avtalad och lagligen tillåten påminnelseavgift, inkassokostnader och andra ersättningsgilla kostnader för indrivning.

### 6.5 Kreditprövning och säkerhet

{{bolag.kortnamn}} får genomföra kreditprövning när det finns ett legitimt behov.

Vid dokumenterad betalningsrisk eller tidigare väsentliga betalningsförsummelser får {{bolag.kortnamn}} begära skälig säkerhet eller förskottsbetalning under de förutsättningar som följer av gällande konsumentskyddsregler.

### 6.6 Överlåtelse av fakturor och fordringar

{{bolag.kortnamn}} får utan ytterligare godkännande från Kunden helt eller delvis sälja, överlåta, pantsätta eller på annat sätt disponera över befintliga och framtida fordringar enligt avtalet.

Överlåtelse får ske till bank, finansbolag, factoringbolag, kreditinstitut eller annan tredje part.

Efter underrättelse om överlåtelse ska betalning ske enligt de nya betalningsanvisningarna.

Kundens rätt att framställa invändningar enligt avtalet och tillämplig lag kvarstår.

### 6.7 Slutfakturering

Vid avslutad leverans ska {{bolag.kortnamn}} tillhandahålla slutfaktura inom sex veckor.

Eventuellt tillgodohavande ska återbetalas till Kunden.

Efter utfärdad slutfaktura sker ingen ytterligare fakturering för avslutad leverans.

## 7. Överlåtelse av avtal och ansvar

{{bolag.kortnamn}} får överlåta avtalet till annan elleverantör som kan fullgöra samtliga skyldigheter enligt avtalet.

Överlåtelse får ske inom eller utanför {{bolag.kortnamn}} koncern samt i samband med försäljning av hela eller delar av verksamheten.

Överlåtelsen förutsätter att den nya leverantören övertar samtliga avtalsenliga skyldigheter på oförändrade villkor, att Kundens rättigheter och säkerhet inte försämras och att tillämpliga lagkrav är uppfyllda.

Kunden informeras i förväg om överlåtelsen, tidpunkten och den nya avtalspartens kontaktuppgifter.

{{bolag.kortnamn}} får anlita externa leverantörer och samarbetspartner för fullgörandet av sina skyldigheter.

{{bolag.kortnamn}} ansvarar för elhandeln och erforderliga arrangemang avseende balansansvar.

Nätföretaget ansvarar för elnätets tekniska funktion, överföring av el, mätning och rapportering.

Kunden ansvarar för korrekta och aktuella kunduppgifter.

[[avsnitt:ersattning]]
Kunden har rätt till ersättning för skada som {{bolag.kortnamn}} ansvarar för vid felaktigt eller försenat leverantörsbyte, avtalsbrott, obefogad frånkoppling eller annan ersättningsgrundande försummelse enligt tillämplig lagstiftning.

Har {{bolag.kortnamn}} orsakat skada genom att inte uppfylla avtalet begär Kunden ersättning hos {{bolag.kortnamn}} kundservice. Kontaktuppgifterna finns i avsnitt 1.

{{bolag.kortnamn}} ansvarar för skada vid bristande fullgörelse om {{bolag.kortnamn}} inte visar att bristen beror på ett hinder utanför företagets kontroll som inte skäligen kunnat förutses, undvikas eller övervinnas, med förbehåll för tvingande rätt.

Frånkoppling får endast begäras när samtliga lagstadgade förutsättningar föreligger.

{{#om angerratt}}
[[avsnitt:angerfunktion]]
## 8. Ångerrätt

### 8.1 Hur du ångrar avtalet

I det här avsnittet kallas Kunden för du och {{bolag.kortnamn}} för vi eller oss.

**Så ångrar du avtalet**
Du har rätt att ångra avtalet inom 14 dagar från den dag du tecknade det, utan att ange något skäl. Du ångrar dig genom att lämna eller skicka ett tydligt meddelande om det till oss. Det räcker att du skickar meddelandet innan ångerfristen har gått ut. Du kan använda standardformuläret för ånger (ångerblanketten), men du måste inte göra det.

Ångerblanketten finns som bilaga sist i avtalet. Du kan också lämna meddelandet via e-post, telefon eller brev. Kontaktuppgifterna finns i avsnitt 1.

**Var ångerfunktionen finns**
Du kan ångra avtalet på webben utan att logga in, med funktionen ”Ångra avtalet här”. Den finns på sidan där du signerade avtalet: öppna signeringslänken igen. Den finns också via länken i mejlet med information om ångerrätt som du får efter att du har tecknat avtalet, och på Mina sidor under Mina avtal. När du har bekräftat att du vill ångra avtalet får du ett kvitto med tidpunkten.

**Om du inte har fått fullständig information om ångerrätten**
Då börjar ångerfristen inte löpa förrän du får informationen. Rätten att ångra avtalet upphör dock senast ett år efter den dag då ångerfristen annars skulle ha gått ut.

Information om ångerrätt och tillgängliga kontaktvägar finns på {{bolag.angerratt_webb}}.

### 8.2 Leverans under ångerfristen

**Om du har begärt att leveransen ska börja under ångerfristen**
Ångrar du avtalet efter att leveransen har börjat betalar du för den el som har levererats fram till att du ångrade dig. Har du inte begärt det betalar du inget för den elen.

Att du har begärt tidigare leveransstart innebär inte att du avstår från din ångerrätt.

### 8.3 Återbetalning

{{bolag.kortnamn}} ska återbetala mottagna betalningar utan onödigt dröjsmål och senast inom 14 dagar från mottagandet av Kundens meddelande.

Återbetalning sker med samma betalningssätt som använts vid den ursprungliga betalningen om inte Kunden uttryckligen godkänner annat.

Eventuell tillåten ersättning för redan utförd leverans hanteras enligt avsnitt 8.2.

Ingen brytavgift eller administrativ avgift tas ut för utnyttjande av ångerrätten.

### 8.4 Påbörjat leverantörsbyte

Vid utövad ångerrätt ska {{bolag.kortnamn}} utan dröjsmål vidta tillämpliga åtgärder för att stoppa eller rätta ett påbörjat leverantörsbyte.

Ett tidigare uppsagt elhandelsavtal återupptas inte automatiskt genom att Kunden ångrar avtalet med {{bolag.kortnamn}}.
{{/om}}

[[avsnitt:klagomal]]
## 9. Reklamation och tvist

Reklamation och klagomål lämnas till {{bolag.kortnamn}} kundservice via {{bolag.epost}}, telefon {{bolag.telefon}} eller brev till adressen i avsnitt 1.

Kunden bör ange berörd leveransperiod, grunden för reklamationen och önskad rättelse.

Ostridigt belopp ska betalas på förfallodagen.

{{bolag.kortnamn}} ska utreda ärendet, lämna ett motiverat besked och vid konstaterat fel genomföra erforderlig rättelse.

Är Kunden inte nöjd med svaret kan Kunden få råd av Konsumenternas Energimarknadsbyrå och kommunal konsumentvägledning.

[[avsnitt:tvist]]
Kunden kan begära att Allmänna reklamationsnämnden (ARN) prövar tvisten utanför domstol, om nämndens krav för prövning är uppfyllda. Kunden inleder förfarandet genom en skriftlig anmälan till ARN på www.arn.se.

Tvist får även prövas av behörig allmän domstol enligt svensk rätt.

## 10. Personuppgifter och övriga bestämmelser

{{bolag.kortnamn}} behandlar personuppgifter för att ingå, administrera och fullgöra avtalet samt uppfylla rättsliga förpliktelser.

Uppgifter får lämnas till nätföretag, balansansvariga, finansieringspartner, factoringbolag, inkassobolag, systemleverantörer och andra behöriga mottagare när erforderlig rättslig grund föreligger.

Personuppgifter behandlas enligt tillämplig dataskyddslagstiftning och {{bolag.kortnamn}} integritetspolicy.

Individuellt överenskomna särskilda villkor har företräde framför övriga avtalsvillkor.

Tvingande konsumentskyddslagstiftning har alltid företräde.

[[avsnitt:information]]
Aktuell information om priser, tjänster, produkter och avtalsvillkor finns på {{bolag.webb}}.

Information om konsumenträttigheter finns på www.ei.se, www.konsumentverket.se och www.energimarknadsbyran.se.

## 11. Avtalets ingående och underskrift

Vid telefonförsäljning som initierats av {{bolag.kortnamn}} eller dess ombud ingås avtalet först när Kunden efter avslutat telefonsamtal skriftligen accepterat erbjudandet.

Vid elektronisk beställning ska det tydligt framgå att beställningen medför betalningsskyldighet.

[ ] villkor.accept: Kunden bekräftar att Kunden har tagit del av och accepterar elhandelsavtalet, avtalssammanfattningen, prisvillkoren samt informationen om ångerrätt.

{{#om angerratt}}
[ ] anger.tidig_start: Kunden begär uttryckligen att leveransen får påbörjas innan ångerfristen löpt ut och är införstådd med eventuell proportionell betalningsskyldighet enligt avsnitt 8.

Begäran om tidigare leveransstart är frivillig.
{{/om}}

[[underskrift:kund]]

[[underskrift:bolag]]

[[avsnitt:avtalets_ingaende]]
Parternas identitet, datum och tid framgår vid elektronisk signering av tillhörande signeringsintyg, vilket utgör en del av avtalet. Avtalet ingås när Kunden signerar.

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
