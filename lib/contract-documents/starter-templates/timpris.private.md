# Elhandelsavtal – Timpris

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

[ ] fullmakt.information: Kunden ger {{bolag.kortnamn}} fullmakt att från berört nätföretag och nuvarande elleverantör inhämta, ta emot och kontrollera följande uppgifter.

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

[ ] fullmakt.byte: Kunden ger {{bolag.kortnamn}} fullmakt att för Kundens räkning säga upp befintligt elhandelsavtal, begära uppsägningsbekräftelse och samordna övergången till {{bolag.kortnamn}} enligt detta avtal.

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

Vid utövad ångerrätt upphör {{bolag.kortnamn}} rätt att använda fullmakten för fortsatt genomförande av bytet.

Återkallelse innebär inte automatiskt återgång av redan genomförda rättshandlingar.

Fullmakten gäller endast för de alternativ som Kunden aktivt har godkänt.

**Separat godkännande av fullmakt**

[[underskrift:kund]]

Datum och tid framgår vid elektronisk signering av tillhörande signeringsintyg.

[[avsnitt:leverans]]
## 2. Beställning och pris

Kunden beställer leverans av el enligt produkten {{bolag.kortnamn}} Timpris Privat.

Kundens elförbrukning prissätts utifrån det aktuella marknadspriset under respektive leveranstimme.

|| **Avtalsvillkor** | **Överenskommet pris och villkor** ||
| Avtalsprodukt | Timpris |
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

Avtalad rabatt gäller under angiven kampanjperiod och förutsätter ett aktivt elhandelsavtal.

Efter kampanjperiodens slut tillämpas avtalade ordinarie priser och avgifter.

Vid avslut upphör rätten till framtida rabatter. Redan erhållna rabatter återkrävs inte.

Rabatter kan inte kombineras om inte annat uttryckligen avtalats.

Kampanjperioden medför ingen separat bindningstid.
{{/om}}

## 3. Prisberäkning och inköpskostnader

### 3.1 Timpris

Kundens elhandelspris baseras på det vid varje leveranstimme gällande spotpriset på Nord Pools dagen före-marknad inom Kundens elområde. När spotpriset fastställs per kvart är timpriset medelvärdet av timmens kvartspriser.

Kundens registrerade elförbrukning under respektive timme multipliceras med motsvarande spotpris.

Kostnaderna summeras för aktuell leveransperiod, varefter rörliga inköpskostnader, avtalat påslag och fast månadsavgift tillkommer, med avdrag för eventuella rabatter.

Negativa spotpriser beaktas vid prisberäkningen.

### 3.2 Rörliga inköpskostnader

Rörliga inköpskostnader omfattar följande kostnader i den utsträckning de är tillämpliga.

- Balansansvar och obalanskostnader.
- Handels- och avräkningskostnader.
- Clearing- och börsavgifter.
- Avgifter till Nord Pool.
- Avgifter till Svenska kraftnät.
- Avgifter till balansansvarig part.
- Elcertifikat.
- Ursprungsgarantier när sådana omfattas av leveransen.
- Valutaväxlingskostnader hänförliga till elinköp.

Kostnaderna beräknas utifrån {{bolag.kortnamn}} faktiska nettokostnader för berörd produkt, kundkategori, elområde och leveransperiod, fördelade på motsvarande levererad elvolym.

Erhållna krediter och kostnadsreduktioner ska beaktas.

Någon separat profilkostnad tillkommer inte för el som redan prissatts utifrån faktisk förbrukning per timme.

Rörliga inköpskostnader fastställs i efterhand och får variera mellan faktureringsperioderna enligt avtalad prismodell.

### 3.3 Påslag och månadsavgift

Avtalat påslag tillämpas på Kundens samtliga förbrukade kilowattimmar.

Månadsavgiften debiteras i sin helhet per anläggning och påbörjad kalendermånad, oavsett antalet leveransdagar, med förbehåll för tvingande konsumentskyddsregler.

Månadsavgiften gäller även vid nollförbrukning under ett aktivt avtal.

Vid utnyttjande av ångerrätten tillämpas proportionell debitering i den utsträckning Kunden är betalningsskyldig.

[[avsnitt:risker]]
### 3.4 Dynamisk prissättning och marknadsrisk

Elpriset kan förändras varje timme.

Genom att anpassa förbrukningen till perioder med lägre elpris kan Kunden minska sina kostnader.

Hög förbrukning under perioder med höga marknadspriser kan medföra högre kostnader än ett avtal med månadspris.

{{bolag.kortnamn}} lämnar ingen garanti avseende framtida prisnivåer eller besparingar.

Avtalet innehåller inget pristak.

Produkten förutsätter att nätföretaget mäter och rapporterar Kundens förbrukning per timme.

Kunden ansvarar för eventuell utrustning för egen förbrukningsstyrning. Avgifter enligt Kundens nätavtal kan påverkas av när och hur elen används.

[[avsnitt:prisandring]]
## 4. Pris- och villkorsändringar

{{bolag.kortnamn}} får justera avtalade påslag och fasta avgifter med anledning av dokumenterade förändringar av kostnader för inköp, handel, administration, finansiering, balansansvar eller förändrad lagstiftning.

Justeringen ska motsvara kostnadsförändringen. Motsvarande princip gäller vid minskade kostnader.

Vill {{bolag.kortnamn}} ändra påslaget, månadsavgiften eller andra avtalsvillkor lämnar {{bolag.kortnamn}} ett särskilt meddelande till Kunden senast två månader innan ändringen träder i kraft.

Meddelandet anger vad som ändras, skälen till och villkoren för ändringen, vilken dag ändringen träder i kraft och att Kunden har rätt att säga upp avtalet utan avgift.

Meddelandet är skilt från fakturan. Det får skickas samtidigt som en faktura, men det räcker inte att ändringen syns på fakturan.

Förändringar av spotpriser och rörliga inköpskostnader enligt avtalad prismodell tillämpas löpande utan särskild förhandsavisering.

## 5. Leverans och avtalstid

[[avsnitt:avtalstid]]
Avtalet gäller tills vidare utan bindningstid.

{{bolag.kortnamn}} ansvarar för erforderlig anmälan av leverantörsbyte.

Leveransen förutsätter att timmätning är tillgänglig. Om produkten inte kan levereras ska Kunden informeras och ges möjlighet att avstå utan kostnad.

Byte till annan avtalsprodukt kräver en särskild överenskommelse.

Kunden ansvarar för tidigare avtalsförhållanden i den omfattning {{bolag.kortnamn}} inte åtagit sig att hantera dessa enligt lämnad fullmakt.

[[avsnitt:uppsagning]]
Kunden får säga upp avtalet med en uppsägningstid på {{avtal.uppsagningstid}} via telefon, e-post eller brev.

Avtalet kan avslutas utan brytavgift eller annan särskild uppsägningsavgift.

Vid flytt ska Kunden underrätta {{bolag.kortnamn}} och nätföretaget.

{{bolag.kortnamn}} får avsluta avtalet i enlighet med gällande lagstiftning och med beaktande av tillämplig leveransskyldighet.

[[avsnitt:fakturering]]
## 6. Mätning, fakturering och betalning

Fakturering sker månadsvis i efterskott baserat på registrerad förbrukning under respektive leveranstimme.

Spotpriset på fakturan beräknas som ett förbrukningsvägt genomsnitt av de faktiska timkostnaderna under faktureringsperioden.

Fakturan ska innehålla tillämpliga uppgifter om spotpris, rörliga kostnader, fasta påslag, fast avgift, rabatter och mervärdesskatt.

Kunden ska kunna ta del av uppgifter om förbrukning, priser och kostnader per timme enligt gällande föreskrifter.

Elnätsavgifter och energiskatt som debiteras av nätföretaget omfattas inte av elhandelspriset.

Fakturering och obligatorisk faktureringsinformation tillhandahålls utan särskild avgift.

**Betalningsvillkoret är {{avtal.betalningsvillkor}} dagar från det att fakturan skickats.**

Betalning sker till det bankgiro som anges på fakturan med korrekt betalningsreferens.

{{bolag.kortnamn}} tillhandahåller alternativa betalningssätt enligt gällande bestämmelser.

Nätföretagets rapporterade mätvärden ligger till grund för faktureringen.

Vid saknade mätvärden får tillgängliga beräknade värden användas enligt gällande bestämmelser.

{{bolag.kortnamn}} får korrigera tidigare fakturering när rättade mätvärden erhållits inom tillämpliga konsumenträttsliga tidsfrister.

Vid försenad betalning får {{bolag.kortnamn}} debitera dröjsmålsränta enligt räntelagen samt avtalade och lagligen tillåtna påminnelseavgifter, inkassokostnader och indrivningskostnader.

{{bolag.kortnamn}} får genomföra kreditprövning när legitimt behov föreligger.

Vid dokumenterad betalningsrisk får {{bolag.kortnamn}} begära skälig säkerhet eller förskottsbetalning enligt tillämpliga konsumentskyddsregler.

### 6.1 Överlåtelse av fakturor och fordringar

{{bolag.kortnamn}} får utan ytterligare godkännande sälja, överlåta eller pantsätta befintliga och framtida fordringar enligt avtalet.

Överlåtelse får ske till bank, finansbolag, factoringbolag, kreditinstitut eller annan tredje part.

Efter underrättelse ska Kunden betala enligt de nya betalningsanvisningarna.

Kundens rätt att framställa invändningar kvarstår.

Vid avslutad elleverans ska slutfaktura tillhandahållas inom sex veckor. Efter utfärdad slutfaktura sker ingen ytterligare fakturering för avslutad leverans.

## 7. Överlåtelse av avtal och ansvar

{{bolag.kortnamn}} får överlåta avtalet till annan elleverantör som kan fullgöra samtliga skyldigheter enligt avtalet.

Överlåtelse får ske inom eller utanför {{bolag.kortnamn}} koncern under förutsättning att avtalsvillkoren förblir oförändrade, att Kundens rättigheter och säkerhet inte försämras samt att samtliga lagstadgade samtyckeskrav uppfylls.

Kunden informeras i förväg om överlåtelsen och den nya leverantörens kontaktuppgifter.

{{bolag.kortnamn}} får anlita externa leverantörer och samarbetspartner för fullgörandet av sina skyldigheter.

{{bolag.kortnamn}} ansvarar för elhandeln och erforderliga arrangemang avseende balansansvar.

Nätföretaget ansvarar för överföring, mätning och elnätets tekniska funktion.

Kunden ansvarar för giltigt nätavtal och aktuella kunduppgifter.

[[avsnitt:ersattning]]
Kunden har rätt till ersättning för skada som {{bolag.kortnamn}} ansvarar för vid felaktigt eller försenat leverantörsbyte, avtalsbrott och obefogad frånkoppling.

Har {{bolag.kortnamn}} orsakat skada genom att inte uppfylla avtalet begär Kunden ersättning hos {{bolag.kortnamn}} kundservice. Kontaktuppgifterna finns i avsnitt 1.

{{bolag.kortnamn}} ansvarar för skada vid bristande fullgörelse om {{bolag.kortnamn}} inte visar att bristen beror på ett hinder utanför företagets kontroll som inte skäligen kunnat förutses, undvikas eller övervinnas, med förbehåll för tvingande rätt.

{{bolag.kortnamn}} ansvarar inte för fel i Kundens egen styrutrustning om ansvar inte följer av {{bolag.kortnamn}} eget agerande eller lag.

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

### 8.2 Återbetalning och leverantörsbyte

Återbetalning sker utan onödigt dröjsmål och senast inom 14 dagar efter mottagandet av Kundens meddelande.

Samma betalningssätt används som vid den ursprungliga betalningen om inte Kunden uttryckligen godkänner annat.

Ingen brytavgift eller administrativ avgift tas ut.

{{bolag.kortnamn}} ska utan dröjsmål vidta tillämpliga åtgärder för att stoppa eller rätta ett påbörjat leverantörsbyte.

Ett tidigare uppsagt elhandelsavtal återupptas inte automatiskt genom att Kunden ångrar avtalet med {{bolag.kortnamn}}.
{{/om}}

[[avsnitt:klagomal]]
## 9. Reklamation och tvist

Reklamation och klagomål lämnas till {{bolag.kortnamn}} kundservice via {{bolag.epost}}, telefon {{bolag.telefon}} eller brev till adressen i avsnitt 1.

Ostridiga fakturabelopp ska betalas på förfallodagen.

{{bolag.kortnamn}} ska utreda reklamationen och rätta konstaterade fel.

Är Kunden inte nöjd med svaret kan Kunden få råd av Konsumenternas Energimarknadsbyrå och kommunal konsumentvägledning.

[[avsnitt:tvist]]
Kunden kan begära att Allmänna reklamationsnämnden (ARN) prövar tvisten utanför domstol, om nämndens krav för prövning är uppfyllda. Kunden inleder förfarandet genom en skriftlig anmälan till ARN på www.arn.se.

Tvist får även prövas av behörig allmän domstol enligt svensk rätt.

## 10. Personuppgifter och övriga bestämmelser

{{bolag.kortnamn}} behandlar personuppgifter enligt tillämplig dataskyddslagstiftning och {{bolag.kortnamn}} integritetspolicy.

Nödvändiga uppgifter får lämnas till behöriga mottagare när rättslig grund föreligger.

Individuellt avtalade villkor har företräde framför övriga avtalsbestämmelser. Tvingande konsumentskyddslagstiftning har alltid företräde.

[[avsnitt:information]]
Aktuell information om priser, tjänster, produkter och avtalsvillkor finns på {{bolag.webb}}.

Information om konsumenträttigheter finns på www.ei.se, www.konsumentverket.se och www.energimarknadsbyran.se.

Vid telefonförsäljning som initierats av {{bolag.kortnamn}} eller dess ombud krävs Kundens skriftliga accept efter avslutat telefonsamtal.

## 11. Särskilt samtycke till dynamiskt elpris

Detta samtycke ska inhämtas före avtalets ingående.

[ ] samtycke.timpris: Kunden samtycker uttryckligen till ett elhandelsavtal med dynamiskt elpris där förbrukningen prissätts per timme.

Kunden bekräftar att information om produktens möjligheter, kostnader och risker har erhållits.

Kunden förstår att priset kan variera kraftigt och att kostnaden påverkas av när elen används.

[[underskrift:kund]]

Datum och tid framgår vid elektronisk signering av tillhörande signeringsintyg.

## 12. Avtalets ingående och underskrift

[ ] villkor.accept: Kunden bekräftar att Kunden har tagit del av och accepterar avtalsvillkoren, prisinformationen, avtalssammanfattningen och informationen om ångerrätt.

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
