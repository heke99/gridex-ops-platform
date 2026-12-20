# Elhandelsavtal – Rörligt månadspris

## 1. Avtalsparter och fullmakt

### Elleverantör och fullmaktstagare

**{{bolag.namn}}**
Organisationsnummer {{bolag.orgnr}}
{{bolag.adress}}, {{bolag.postnummer_ort}}
{{#om bolag_telefon}}
{{bolag.epost}} | {{bolag.webb}} | Telefon: {{bolag.telefon}}
{{/om}}
{{#om bolag_utan_telefon}}
{{bolag.epost}} | {{bolag.webb}}
{{/om}}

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
| Uppsägningstid | {{avtal.uppsagningstid}} kalenderdagar |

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

## 4. Pris- och villkorsändringar

{{bolag.kortnamn}} förbehåller sig rätten att justera påslag och månadsavgifter vid dokumenterade förändringar i kostnader för inköp, handel, administration, finansiering, balansansvar, myndighetsbeslut eller förändrad lagstiftning.

Justeringen ska motsvara förändringen av de kostnader som berör aktuell prisdel och får inte omfatta kostnader som redan har beaktats genom avtalets övriga priskomponenter.

Vid sänkta kostnader ska motsvarande justeringsprincip tillämpas till Kundens fördel.

Ändrade priser och avgifter tillämpas från respektive ikraftträdandedag och framgår av fakturan för den berörda leveransperioden.

Förändringar av spotpriser, rörliga inköpskostnader och andra rörliga prisdelar som följer av den avtalade beräkningsmodellen tillämpas löpande utan särskilt godkännande från Kunden.

Vid ändring av avtalsvillkor lämnar {{bolag.kortnamn}} ett särskilt meddelande senast två månader innan ändringen träder i kraft.

Meddelandet får lämnas som en särskild bilaga i samband med fakturering eller genom annan tillåten kommunikationskanal.

Av meddelandet ska framgå vilka villkor som ändras, när ändringen träder i kraft och Kundens rätt att säga upp avtalet. Vid prisändringar ska även skälen och villkoren för ändringen anges.

Kunden har rätt att avsluta avtalet avgiftsfritt innan ändringen träder i kraft.

## 5. Leverans och avtalstid

{{bolag.kortnamn}} ansvarar för erforderlig anmälan av leverantörsbyte till berört nätföretag.

Leverans påbörjas vid avtalad tidpunkt under förutsättning att erforderliga registreringar genomförts och förutsättningarna för leverans är uppfyllda.

{{bolag.kortnamn}} ska informera Kunden om leveransstarten försenas.

Kunden ansvarar för tidigare avtalsförhållanden i den omfattning {{bolag.kortnamn}} inte uttryckligen åtagit sig att hantera dessa enligt lämnad fullmakt.

Avtalet gäller tills vidare utan bindningstid.

Kunden har rätt att säga upp avtalet med {{avtal.uppsagningstid}} kalenderdagars uppsägningstid.

{{#om bolag_telefon}}
Uppsägning kan lämnas muntligen eller skriftligen via telefon, e-post eller brev.
{{/om}}
{{#om bolag_utan_telefon}}
Uppsägning kan lämnas skriftligen via e-post eller brev.
{{/om}}

Avtalet kan avslutas utan särskild uppsägningsavgift eller brytavgift.

Ett tidigare genomfört leverantörsbyte eller definitivt upphörande av Kundens uttag beaktas enligt tillämplig lagstiftning.

Vid flytt ska Kunden underrätta {{bolag.kortnamn}} och nätföretaget.

{{bolag.kortnamn}} får avsluta avtalet i enlighet med tillämplig lagstiftning och med beaktande av gällande leveransskyldighet.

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

Kunden har rätt till ersättning för skada som {{bolag.kortnamn}} ansvarar för vid felaktigt eller försenat leverantörsbyte, avtalsbrott, obefogad frånkoppling eller annan ersättningsgrundande försummelse enligt tillämplig lagstiftning.

{{bolag.kortnamn}} ansvarar för skada vid bristande fullgörelse om {{bolag.kortnamn}} inte visar att bristen beror på ett hinder utanför företagets kontroll som inte skäligen kunnat förutses, undvikas eller övervinnas, med förbehåll för tvingande rätt.

Frånkoppling får endast begäras när samtliga lagstadgade förutsättningar föreligger.

{{#om angerratt}}
## 8. Ångerrätt

### 8.1 Ångerfrist

Vid avtal som ingås på distans eller utanför {{bolag.kortnamn}} affärslokaler har Kunden rätt att frånträda avtalet inom 14 dagar utan att ange något skäl.

Ångerfristen börjar löpa den dag avtalet ingås, dock tidigast när Kunden fått föreskriven information om ångerrätten.

Om föreskriven information inte har lämnats kan ångerfristen förlängas med som längst ett år utöver den ordinarie ångerfristen.

### 8.2 Utövande av ångerrätt

Kunden utövar sin ångerrätt genom att lämna eller skicka ett tydligt meddelande till {{bolag.kortnamn}} via kontaktuppgifterna i avsnitt 1.

{{#om bolag_telefon}}
Meddelandet kan lämnas genom e-post, telefon, brev eller den elektroniska ångerfunktion som tillhandahålls vid avtal som ingåtts online.
{{/om}}
{{#om bolag_utan_telefon}}
Meddelandet kan lämnas genom e-post, brev eller den elektroniska ångerfunktion som tillhandahålls vid avtal som ingåtts online.
{{/om}}

Information om ångerrätt och tillgängliga kontaktvägar finns på {{bolag.angerratt_webb}}.

Kunden får använda den tillhandahållna standardblanketten men är inte skyldig att använda den.

Det är tillräckligt att Kunden lämnar eller skickar meddelandet på ett ändamålsenligt sätt innan ångerfristen löpt ut.

### 8.3 Leverans under ångerfristen

Om Kunden uttryckligen begär att leveransen ska påbörjas innan ångerfristen löpt ut får {{bolag.kortnamn}} påbörja leveransen i enlighet med tillämpliga bestämmelser.

Om Kunden därefter utövar sin ångerrätt får {{bolag.kortnamn}} begära proportionell betalning för den del av leveransen som fullgjorts fram till dess att Kunden meddelat sitt beslut att frånträda avtalet, under förutsättning att lagens informations- och samtyckeskrav är uppfyllda.

Begäran om tidigare leveransstart innebär inte att Kunden avstår från sin ångerrätt.

### 8.4 Återbetalning

{{bolag.kortnamn}} ska återbetala mottagna betalningar utan onödigt dröjsmål och senast inom 14 dagar från mottagandet av Kundens meddelande.

Återbetalning sker med samma betalningssätt som använts vid den ursprungliga betalningen om inte Kunden uttryckligen godkänner annat.

Eventuell tillåten ersättning för redan utförd leverans hanteras enligt avsnitt 8.3.

Ingen brytavgift eller administrativ avgift tas ut för utnyttjande av ångerrätten.

### 8.5 Påbörjat leverantörsbyte

Vid utövad ångerrätt ska {{bolag.kortnamn}} utan dröjsmål vidta tillämpliga åtgärder för att stoppa eller rätta ett påbörjat leverantörsbyte.

Ett tidigare uppsagt elhandelsavtal återupptas inte automatiskt genom att Kunden ångrar avtalet med {{bolag.kortnamn}}.
{{/om}}

## 9. Reklamation och tvist

Reklamation lämnas till {{bolag.kortnamn}} kundservice.

Kunden bör ange berörd leveransperiod, grunden för reklamationen och önskad rättelse.

Ostridigt belopp ska betalas på förfallodagen.

{{bolag.kortnamn}} ska utreda ärendet, lämna ett motiverat besked och vid konstaterat fel genomföra erforderlig rättelse.

Kunden får vända sig till Konsumenternas Energimarknadsbyrå och kommunal konsumentvägledning.

Tvist kan prövas av Allmänna reklamationsnämnden om nämndens prövningskrav är uppfyllda.

Anmälan görs via www.arn.se.

Tvist får även prövas av behörig allmän domstol enligt svensk rätt.

## 10. Personuppgifter och övriga bestämmelser

{{bolag.kortnamn}} behandlar personuppgifter för att ingå, administrera och fullgöra avtalet samt uppfylla rättsliga förpliktelser.

Uppgifter får lämnas till nätföretag, balansansvariga, finansieringspartner, factoringbolag, inkassobolag, systemleverantörer och andra behöriga mottagare när erforderlig rättslig grund föreligger.

Personuppgifter behandlas enligt tillämplig dataskyddslagstiftning och {{bolag.kortnamn}} integritetspolicy.

Individuellt överenskomna särskilda villkor har företräde framför övriga avtalsvillkor.

Tvingande konsumentskyddslagstiftning har alltid företräde.

Information om priser, produkter och villkor finns på {{bolag.webb}}.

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

Parternas identitet, datum och tid framgår vid elektronisk signering av tillhörande signeringsintyg, vilket utgör en del av avtalet. Avtalet ingås när Kunden signerar.
