# Elhandelsavtal – Portföljpris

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

Om anläggningsuppgifter saknas vid fullmaktens utfärdande får {{bolag.kortnamn}} komplettera dessa efter kontroll med berört nätföretag.

### 1.1 Informationsfullmakt

[ ] fullmakt.information: Kunden ger {{bolag.kortnamn}} fullmakt att från berört nätföretag och nuvarande elleverantör inhämta följande uppgifter.

- Anläggnings-ID, mätpunkts-ID och områdes-ID.
- Anläggningsadress och elområde.
- Uppgifter om innehavare av nätavtal.
- Nuvarande elleverantör och avtalsform.
- Avtalets start- och slutdatum.
- Bindningstid och uppsägningstid.
- Tidigaste möjliga avgiftsfria leverantörsbyte.
- Uppgift om eventuell brytavgift.
- Uppgifter som är direkt nödvändiga för det aktuella leverantörsbytet.

### 1.2 Fullmakt för uppsägning och leverantörsbyte

[ ] fullmakt.byte: Kunden ger {{bolag.kortnamn}} fullmakt att för Kundens räkning säga upp befintligt elhandelsavtal, begära uppsägningsbekräftelse och samordna leverantörsbytet enligt detta avtal.

{{bolag.kortnamn}} ska i första hand samordna leveransstarten med den tidpunkt då det tidigare avtalet kan avslutas utan brytavgift.

Om ett tidigare avslut medför kostnad krävs Kundens särskilda godkännande efter information om kostnaden.

Fullmakten omfattar inte rätt att säga upp Kundens nätavtal, ingå andra elhandelsavtal, beställa tilläggstjänster eller disponera över Kundens bankmedel.

Fullmakten ger inte {{bolag.kortnamn}} rätt att genomföra finansiella transaktioner i Kundens namn.

Fullmakten omfattar inte löpande åtkomst till historiska mätvärden för andra tjänster.

### 1.3 Giltighet och återkallelse

{{fullmakt.giltighet}}

Kunden kan när som helst återkalla fullmakten genom att kontakta {{bolag.kortnamn}}.

{{bolag.kortnamn}} ska upphöra med fortsatt användning av fullmakten och bekräfta återkallelsen.

Kunden bör även underrätta de tredje parter som tagit del av fullmakten.

Vid utnyttjande av ångerrätten upphör {{bolag.kortnamn}} rätt att använda fullmakten för fortsatt genomförande av leverantörsbytet.

Återkallelse medför inte automatiskt återgång av redan genomförda rättshandlingar.

Fullmakten gäller endast för de alternativ som Kunden aktivt har godkänt.

**Separat godkännande av fullmakt**

[[underskrift:kund]]

Datum och tid framgår vid elektronisk signering av tillhörande signeringsintyg.

[[avsnitt:leverans]]
## 2. Beställning och pris

Kunden beställer leverans av el enligt produkten {{bolag.kortnamn}} Portföljpris Privat.

Produkten innebär att hela Kundens faktiska elförbrukning prissätts genom den förvaltade inköpsportfölj som anges nedan. Avtalet har ingen rörlig spotprisandel och ingen fast prisandel.

|| **Avtalsvillkor** | **Överenskommet pris och villkor** ||
| Avtalsprodukt | Portföljpris |
{{#om tillsvidare}}
| Avtalstid | Tills vidare |
| Bindningstid | Ingen |
{{/om}}
{{#om tidsbestamt}}
| Avtalstid | {{avtal.bindning_manader}} månader |
{{/om}}
| Planerad leveransstart | {{avtal.leveransstart}} |
{{#om tidsbestamt}}
| Avtalets slutdatum | {{avtal.slutdatum}} |
{{/om}}
| Inköpsportfölj | {{pris.inkopsportfolj}} |
| Prissättning | Hela elförbrukningen genom inköpsportföljen |
| Fast påslag | {{pris.paslag}} öre/kWh |
| Ordinarie månadsavgift | {{pris.manadsavgift}} kr/månad |
| Förvaltat elpris och rörliga inköpskostnader | Enligt avsnitt 3, fastställs i efterhand per leveransmånad |
{{#om kampanj}}
| Kampanj och rabatt | {{pris.kampanj}} |
| Kampanjperiod | {{pris.kampanjperiod}} |
{{/om}}
| Brytavgift | Ingen |
| Betalningsvillkor | {{avtal.betalningsvillkor}} dagar |
| Uppsägningstid | {{avtal.uppsagningstid}} |

Samtliga angivna kundpriser och avgifter inkluderar mervärdesskatt.

{{#om kampanj}}
### 2.1 Kampanjvillkor

Rabatten gäller under angiven kampanjperiod och förutsätter ett aktivt elhandelsavtal.

Efter kampanjperiodens slut tillämpas avtalade ordinarie priser och avgifter.

Vid avslut upphör rätten till framtida rabatter. Redan erhållna rabatter återkrävs inte.

Rabatter kan inte kombineras om inte annat uttryckligen avtalats.

Kampanjperioden medför ingen separat bindningstid.
{{/om}}

## 3. Prisberäkning, förvaltning och inköpskostnader

### 3.1 Förvaltat elpris

Hela Kundens elförbrukning prissätts genom inköpsportföljen {{pris.inkopsportfolj}}.

Det förvaltade elpriset baseras på det genomsnittliga spotpriset på Nord Pools dagen före-marknad inom Kundens elområde, justerat för det ekonomiska utfallet av {{bolag.kortnamn}} prissäkringar inom inköpsportföljen enligt avsnitt 3.3.

Spotpriset beräknas som det aritmetiska medelvärdet av samtliga tillämpliga spotpriser under respektive kalendermånad.

Negativa spotpriser beaktas vid beräkningen.

### 3.2 Förvaltning och prissäkring

{{bolag.kortnamn}} har rätt att inom ramen för denna produkt och inköpsportföljen självständigt besluta om tidpunkt, omfattning och genomförande av prissäkringar.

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

Profilkostnaden beräknas som skillnaden mellan förbrukningsvägt spotpris för relevant kundkollektiv och områdets genomsnittliga spotpris.

Övriga kostnader beräknas utifrån {{bolag.kortnamn}} faktiska nettokostnader för aktuell produkt, kundkategori, elområde och leveransperiod, fördelade på motsvarande levererad elvolym.

Kostnader som redan ingår i förvaltningens ekonomiska utfall får inte dubbeldebiteras.

Erhållna krediter och kostnadsreduktioner ska beaktas.

Rörliga inköpskostnader fastställs månadsvis i efterhand och får variera mellan faktureringsperioderna enligt avtalad beräkningsmodell.

### 3.5 Elhandelspris per leveransmånad

Kundens elhandelspris per kilowattimme för en leveransmånad är summan av det förvaltade elpriset, de rörliga inköpskostnaderna och det avtalade påslaget.

Påslaget tillkommer en gång per förbrukad kilowattimme.

Elhandelspriset tillämpas på Kundens faktiska elförbrukning under respektive leveransmånad.

Det förvaltade elpriset och de rörliga inköpskostnaderna fastställs i efterhand för varje leveransmånad.

Det slutliga elhandelspriset för varje leveransmånad framgår av Kundens faktura.

### 3.6 Månadsavgift

Månadsavgiften debiteras i sin helhet per anläggning och påbörjad kalendermånad, oavsett antalet leveransdagar, med förbehåll för tvingande konsumentskyddsregler.

Månadsavgiften gäller även vid nollförbrukning under ett aktivt avtal.

Vid lagstadgad ångerrätt tillämpas proportionell debitering i den utsträckning Kunden är betalningsskyldig.

### 3.7 Möjligheter, kostnader och risker

Förvaltningen innebär att elen prissäkras vid olika tidpunkter. Det kan jämna ut prisvariationer jämfört med ett elpris som helt följer spotpriset, men ger ingen garanti för ett lägre pris.

Kundens kostnader består av det förvaltade elpriset, de rörliga inköpskostnaderna, påslaget och månadsavgiften enligt avsnitt 2 och 3. Kostnaden för prissäkringarna ingår i det förvaltade elpriset.

Det förvaltade elpriset är inte ett fast pris. Det förändras från månad till månad och kan bli både högre och lägre än marknadens spotpris.

Avtalet har inget pristak. Det finns ingen övre gräns för det förvaltade elpriset eller för Kundens totala kostnad, som även beror på hur mycket el Kunden använder.

{{bolag.kortnamn}} lämnar ingen garanti avseende framtida prisnivåer, besparingar eller ekonomiskt utfall.

{{bolag.kortnamn}} ansvarar för att förvaltningen genomförs enligt den avtalade metoden.

### 3.8 Redovisning av utfallet

Fakturan för varje leveransmånad redovisar det förvaltade elpriset, de rörliga inköpskostnaderna, påslaget, månadsavgiften, rabatter och mervärdesskatt.

Kunden kan vända sig till {{bolag.kortnamn}} kundservice med frågor om hur elhandelspriset för en leveransmånad har beräknats.

[[avsnitt:prisandring]]
## 4. Pris- och villkorsändringar

{{#om tillsvidare}}
{{bolag.kortnamn}} får justera påslag och månadsavgift vid dokumenterade förändringar av kostnader för inköp, handel, administration, finansiering, balansansvar eller förändrad lagstiftning.

Justeringen ska motsvara relevanta kostnadsförändringar och tillämpas vid såväl ökade som minskade kostnader.
{{/om}}
{{#om tidsbestamt}}
Påslaget och månadsavgiften gäller oförändrade under avtalstiden, med undantag för i förväg avtalade kampanjperioder och förändringar som följer av tvingande lag.
{{/om}}

Förändringar av spotpriser, rörliga inköpskostnader, prissäkringsgrad och ekonomiskt utfall av förvaltningen inom ramen för avtalad prismodell är inte villkorsändringar. De tillämpas löpande enligt avsnitt 3 utan särskilt godkännande från Kunden.

Vill {{bolag.kortnamn}} ändra påslaget, månadsavgiften eller andra avtalsvillkor lämnar {{bolag.kortnamn}} ett särskilt meddelande till Kunden senast två månader innan ändringen träder i kraft.

Meddelandet anger vad som ändras, skälen till och villkoren för ändringen, vilken dag ändringen träder i kraft och att Kunden har rätt att säga upp avtalet utan avgift.

Meddelandet är skilt från fakturan. Det får skickas samtidigt som en faktura, men det räcker inte att ändringen syns på fakturan.

## 5. Leverans, avtalstid och uppsägning

### 5.1 Leveransstart

{{bolag.kortnamn}} ansvarar för erforderlig anmälan av leverantörsbyte.

Leverans påbörjas vid avtalad tidpunkt under förutsättning att erforderliga registreringar genomförts.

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

Uppsägning kan lämnas muntligen eller skriftligen via telefon, e-post eller brev.

Ett tidigare genomfört leverantörsbyte eller definitivt upphörande av Kundens uttag beaktas enligt gällande lagstiftning.

Vid flytt ska Kunden underrätta {{bolag.kortnamn}} och nätföretaget.

[[avsnitt:fortida_uppsagning]]
### 5.4 Avslut utan brytavgift

Det ekonomiska utfallet av förvaltningen fram till leveransens upphörande ingår i slutfaktureringen.

{{bolag.kortnamn}} ansvarar för kostnaden för kvarvarande prissäkringar efter Kundens leveransavslut.

Ingen särskild brytavgift utgår enligt denna produkt.

{{#om tidsbestamt}}
Det gäller även när Kunden säger upp avtalet före avtalstidens slut, eftersom det förvaltade elpriset inte är ett fast pris.
{{/om}}

Byte av elleverantör är kostnadsfritt för Kunden.

[[avsnitt:fakturering]]
## 6. Mätning, fakturering och betalning

Fakturering sker månadsvis i efterskott grundat på Kundens registrerade elförbrukning och elhandelspriset enligt avsnitt 3.

Fakturan ska redovisa tillämpliga priskomponenter enligt gällande bestämmelser, inklusive det förvaltade elpriset, rörliga kostnader, påslag, fasta avgifter, rabatter och mervärdesskatt.

Elnätsavgifter och energiskatt som debiteras av nätföretaget omfattas inte av avtalet.

Fakturering och obligatorisk faktureringsinformation tillhandahålls utan särskild avgift.

**Betalningsvillkoret är {{avtal.betalningsvillkor}} dagar från det att fakturan skickats.**

Betalning sker till det bankgiro som anges på fakturan med korrekt betalningsreferens.

{{bolag.kortnamn}} tillhandahåller alternativa betalningssätt enligt gällande bestämmelser.

{{bolag.kortnamn}} får korrigera fakturering vid rättade mätvärden, avräkningsunderlag eller korrigerade beräkningar av inköpsportföljens faktiska utfall inom tillämpliga konsumenträttsliga tidsfrister.

Vid försenad betalning får {{bolag.kortnamn}} debitera dröjsmålsränta enligt räntelagen och avtalade, lagligen tillåtna påminnelse- och inkassokostnader.

{{bolag.kortnamn}} får genomföra kreditprövning när legitimt behov föreligger samt begära skälig säkerhet under de förutsättningar som följer av gällande konsumentbestämmelser.

### 6.1 Överlåtelse av fakturor och fordringar

{{bolag.kortnamn}} får utan ytterligare godkännande sälja, överlåta eller pantsätta befintliga och framtida fordringar enligt avtalet.

Överlåtelse får ske till bank, finansbolag, factoringbolag, kreditinstitut eller annan tredje part.

Efter underrättelse ska Kunden betala enligt de nya betalningsanvisningarna.

Kundens rätt att framställa invändningar kvarstår.

Slutfaktura ska tillhandahållas inom sex veckor efter avslutad leverans. Efter utfärdad slutfaktura sker ingen ytterligare fakturering för avslutad leverans.

## 7. Överlåtelse av avtal och ansvar

{{bolag.kortnamn}} får överlåta avtalet till annan elleverantör som kan fullgöra den avtalade förvaltnings- och prisberäkningsmodellen.

Överlåtelse får ske inom eller utanför {{bolag.kortnamn}} koncern under förutsättning att avtalsvillkoren förblir oförändrade, att Kundens rättigheter och säkerhet inte försämras samt att tillämpliga lagkrav uppfylls.

Kunden informeras i förväg om överlåtelsen och den nya leverantörens kontaktuppgifter.

{{bolag.kortnamn}} får anlita externa leverantörer och samarbetspartner för elinköp, förvaltning, balansansvar, fakturering och administration.

{{bolag.kortnamn}} ansvarar för elhandeln och erforderliga arrangemang avseende balansansvar.

Nätföretaget ansvarar för överföring, mätning och elnätets tekniska funktion.

Kunden ansvarar för giltigt nätavtal och aktuella kunduppgifter.

[[avsnitt:ersattning]]
Kunden har rätt till ersättning för skada som {{bolag.kortnamn}} ansvarar för vid felaktigt eller försenat leverantörsbyte, avtalsbrott och obefogad frånkoppling.

Har {{bolag.kortnamn}} orsakat skada genom att inte uppfylla avtalet begär Kunden ersättning hos {{bolag.kortnamn}} kundservice. Kontaktuppgifterna finns i avsnitt 1.

{{bolag.kortnamn}} ansvarar för skada vid bristande fullgörelse om {{bolag.kortnamn}} inte visar att bristen beror på ett hinder utanför företagets kontroll som inte skäligen kunnat förutses, undvikas eller övervinnas, med förbehåll för tvingande rätt.

Marknadsförändringar eller ett negativt ekonomiskt utfall av en förvaltning som genomförts enligt avtalad metod utgör i sig inte avtalsbrott.

Frånkoppling får endast begäras när samtliga lagstadgade förutsättningar föreligger.

{{#om angerratt}}
[[avsnitt:angerfunktion]]
## 8. Ångerrätt

I det här avsnittet kallas Kunden för du och {{bolag.kortnamn}} för vi eller oss.

**Så ångrar du avtalet**
Du har rätt att ångra avtalet inom 14 dagar från den dag du tecknade det, utan att ange något skäl. Du ångrar dig genom att lämna eller skicka ett tydligt meddelande om det till oss. Det räcker att du skickar meddelandet innan ångerfristen har gått ut. Du kan använda standardformuläret för ånger (ångerblanketten), men du måste inte göra det.

Ångerblanketten finns som bilaga sist i avtalet. Du kan också lämna meddelandet via e-post, telefon eller brev. Kontaktuppgifterna finns i avsnitt 1.

**Var ångerfunktionen finns**
Du kan ångra avtalet på webben utan att logga in, med funktionen ”Ångra avtalet här”. Den finns på sidan där du signerade avtalet: öppna signeringslänken igen. Den finns också via länken i mejlet med information om ångerrätt som du får efter att du har tecknat avtalet, och på Mina sidor under Mina avtal. När du har bekräftat att du vill ångra avtalet får du ett kvitto med tidpunkten.

**Om du inte har fått fullständig information om ångerrätten**
Då börjar ångerfristen inte löpa förrän du får informationen. Rätten att ångra avtalet upphör dock senast ett år efter den dag då ångerfristen annars skulle ha gått ut.

Information om ångerrätt och tillgängliga kontaktvägar finns på {{bolag.angerratt_webb}}.

### 8.1 Leverans under ångerfristen

**Om du har begärt att leveransen ska börja under ångerfristen**
Ångrar du avtalet efter att leveransen har börjat betalar du för den el som har levererats fram till att du ångrade dig. Har du inte begärt det betalar du inget för den elen.

Att du har begärt tidigare leveransstart innebär inte att du avstår från din ångerrätt.

### 8.2 Återbetalning och förvaltning

Återbetalning sker utan onödigt dröjsmål och senast inom 14 dagar efter mottagandet av Kundens meddelande.

Samma betalningssätt används som vid den ursprungliga betalningen om inte Kunden uttryckligen godkänner annat.

Ingen brytavgift, administrativ avgift eller kostnad för framtida prissäkringar tas ut vid giltigt utnyttjande av ångerrätten.

{{bolag.kortnamn}} ska utan dröjsmål vidta tillämpliga åtgärder för att stoppa eller rätta ett påbörjat leverantörsbyte.

Ett tidigare uppsagt elhandelsavtal återupptas inte automatiskt genom att Kunden ångrar avtalet med {{bolag.kortnamn}}.
{{/om}}

[[avsnitt:klagomal]]
## 9. Reklamation och tvist

Reklamation och klagomål lämnas till {{bolag.kortnamn}} kundservice via {{bolag.epost}}, telefon {{bolag.telefon}} eller brev till adressen i avsnitt 1.

Ostridiga belopp ska betalas på förfallodagen.

{{bolag.kortnamn}} ska utreda reklamationen och rätta konstaterade fel.

Är Kunden inte nöjd med svaret kan Kunden få råd av Konsumenternas Energimarknadsbyrå och kommunal konsumentvägledning.

[[avsnitt:tvist]]
Kunden kan begära att Allmänna reklamationsnämnden (ARN) prövar tvisten utanför domstol, om nämndens krav för prövning är uppfyllda. Kunden inleder förfarandet genom en skriftlig anmälan till ARN på www.arn.se.

Tvist får även prövas av behörig allmän domstol enligt svensk rätt.

## 10. Personuppgifter och övriga bestämmelser

{{bolag.kortnamn}} behandlar personuppgifter enligt tillämplig dataskyddslagstiftning och {{bolag.kortnamn}} integritetspolicy.

Nödvändiga uppgifter får lämnas till nätföretag, balansansvariga, finansieringspartner, factoringbolag, inkassobolag, systemleverantörer och andra behöriga mottagare när rättslig grund föreligger.

Individuellt avtalade villkor har företräde framför övriga avtalsbestämmelser. Tvingande konsumentskyddslagstiftning har alltid företräde.

[[avsnitt:information]]
Aktuell information om priser, tjänster, produkter och avtalsvillkor finns på {{bolag.webb}}.

Information om konsumenträttigheter finns på www.ei.se, www.konsumentverket.se och www.energimarknadsbyran.se.

Vid telefonförsäljning som initierats av {{bolag.kortnamn}} eller dess ombud krävs Kundens skriftliga accept efter avslutat telefonsamtal.

## 11. Avtalets ingående och underskrift

[ ] villkor.accept: Kunden bekräftar att Kunden tagit del av och accepterar avtalsvillkoren, prisinformationen, avtalssammanfattningen och informationen om ångerrätt.

[ ] bekraftelse.forvaltning: Kunden bekräftar att Kunden har tagit del av informationen om förvaltning, prissäkring, möjligheter, kostnader och risker i avsnitt 3, att hela elförbrukningen prissätts genom inköpsportföljen och att priset inte är fast och saknar pristak.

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
