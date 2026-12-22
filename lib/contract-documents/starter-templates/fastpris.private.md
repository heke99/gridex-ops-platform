# Elhandelsavtal – Fastpris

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

Kunden beställer leverans av el enligt produkten {{bolag.kortnamn}} Fastpris Privat.

Produkten innebär att Kunden betalar samma fasta elpris för varje kilowattimme under hela bindningstiden.

|| **Avtalsvillkor** | **Överenskommet pris och villkor** ||
| Avtalsprodukt | Fastpris |
{{#om tidsbestamt}}
| Bindningstid | {{avtal.bindning_manader}} månader |
{{/om}}
| Planerad leveransstart | {{avtal.leveransstart}} |
{{#om tidsbestamt}}
| Bindningstidens slut | {{avtal.slutdatum}} |
{{/om}}
| Fast elpris | {{pris.fast_elpris}} öre/kWh |
| Ordinarie månadsavgift | {{pris.manadsavgift}} kr/månad |
{{#om kampanj}}
| Kampanj och rabatt | {{pris.kampanj}} |
| Kampanjperiod | {{pris.kampanjperiod}} |
{{/om}}
| Betalningsvillkor | {{avtal.betalningsvillkor}} dagar |
| Uppsägningstid | {{avtal.uppsagningstid}} enligt avsnitt 5 |

Samtliga angivna kundpriser och avgifter inkluderar mervärdesskatt.

{{#om kampanj}}
### 2.1 Kampanjvillkor

Rabatten gäller under angiven kampanjperiod och förutsätter ett aktivt avtal.

Efter kampanjperiodens slut tillämpas avtalade ordinarie priser och avgifter.

Vid avslut upphör rätten till framtida rabatter. Redan erhållna rabatter återkrävs inte.

Kampanjen påverkar inte den bindningstid som anges i avsnitt 2.
{{/om}}

## 3. Pris, möjligheter, kostnader och risker

### 3.1 Fast elpris

Det fasta elpriset gäller för all el som levereras till anläggningen från leveransstart till och med bindningstidens slut.

Det fasta elpriset omfattar elen, {{bolag.kortnamn}} inköps- och balanskostnader, elcertifikat och {{bolag.kortnamn}} påslag. Inga rörliga inköpskostnader eller andra förbrukningsbaserade tillägg tillkommer.

Kundens kostnad för elen beräknas genom att det fasta elpriset multipliceras med Kundens faktiska elförbrukning under respektive leveransmånad.

### 3.2 Månadsavgift

Månadsavgiften debiteras i sin helhet per anläggning och påbörjad kalendermånad oavsett antalet leveransdagar, med förbehåll för tvingande konsumentskyddsregler.

Månadsavgiften gäller även vid nollförbrukning under ett aktivt avtal.

Vid lagstadgad ångerrätt tillämpas proportionell debitering i den utsträckning Kunden är betalningsskyldig.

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

Vill {{bolag.kortnamn}} ändra månadsavgiften eller andra avtalsvillkor efter bindningstidens slut, eller måste avtalet ändras på grund av tvingande lag, lämnar {{bolag.kortnamn}} ett särskilt meddelande till Kunden senast två månader innan ändringen träder i kraft.

Meddelandet anger vad som ändras, skälen till och villkoren för ändringen, vilken dag ändringen träder i kraft och att Kunden har rätt att säga upp avtalet utan avgift.

Meddelandet är skilt från fakturan. Det får skickas samtidigt som en faktura, men det räcker inte att ändringen syns på fakturan.

För elpriset efter bindningstidens slut gäller avsnitt 5.2.

[[avsnitt:avtalstid]]
## 5. Leverans, bindningstid och förtida upphörande

{{bolag.kortnamn}} ansvarar för erforderlig anmälan av leverantörsbyte.

{{#om loper_vidare}}
Avtalet gäller tills vidare från leveransstart, med den bindningstid som anges i avsnitt 2.
{{/om}}
{{#om upphor_vid_slutdatum}}
Avtalet är tecknat från leveransstart till och med bindningstidens slut enligt avsnitt 2.
{{/om}}

Tillgängliga bindningstider är 12, 24 eller 36 månader. Parterna kan även komma överens om en annan bindningstid, som då anges i avsnitt 2.

[[avsnitt:uppsagning]]
### 5.1 Uppsägning

Kunden får säga upp avtalet muntligen eller skriftligen med en uppsägningstid på {{avtal.uppsagningstid}}.

Kunden får avsluta avtalet till bindningstidens slut utan avgift.

Vid förtida upphörande kan ersättning enligt avsnitt 5.4 bli aktuell.

[[avsnitt:forlangning]]
### 5.2 Bindningstidens slut

{{#om loper_vidare}}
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

### 5.3 Flytt

Kunden ska meddela {{bolag.kortnamn}} och nätföretaget vid flytt.

Om Kunden önskar fortsatt leverans till en ny uttagspunkt kan särskild överenskommelse träffas.

Vid definitiv avflyttning ska avtalet hanteras enligt tillämpliga konsumentvillkor och gällande lagstiftning.

[[avsnitt:fortida_uppsagning]]
### 5.4 Brytavgift

**Om Kunden avslutar avtalet före bindningstidens slut får {{bolag.kortnamn}} ta ut en brytavgift.**

**Brytavgiften får bara motsvara den direkta ekonomiska förlust som {{bolag.kortnamn}} kan visa att det förtida upphörandet orsakar för leveransen av el till fast pris.**

Beräkningen grundas på följande.

- Återstående bindningstid.
- Kundens historiska eller beräknade förbrukning under återstående bindningstid.
- Den elvolym som {{bolag.kortnamn}} faktiskt har prissäkrat för Kunden.
- Skillnaden mellan det fasta elpriset och marknadspriset för motsvarande leveransperiod när avtalet upphör.
- Kostnaden för att avveckla prissäkringarna.

Från förlusten dras belopp som {{bolag.kortnamn}} får tillbaka genom att avveckla, återanvända eller sälja prissäkringarna samt kostnader som {{bolag.kortnamn}} undviker.

Brytavgiften får inte omfatta framtida månadsavgifter, utebliven vinst eller administrativa schablonavgifter.

Ingen brytavgift tas ut om {{bolag.kortnamn}} inte har någon förlust, när Kunden utnyttjar ångerrätten eller när Kunden har rätt att avsluta avtalet utan avgift enligt gällande rätt.

{{bolag.kortnamn}} ska på begäran redovisa beräkningen och underlaget för brytavgiften.

[[avsnitt:fakturering]]
## 6. Mätning, fakturering och betalning

Fakturering sker månadsvis i efterskott grundat på Kundens registrerade elförbrukning.

Det fasta elpriset och Kundens förbrukning redovisas enligt gällande föreskrifter.

Fasta avgifter, rörliga kostnader, påslag, rabatter och mervärdesskatt specificeras i tillämpliga delar.

Elnätsavgifter och energiskatt som debiteras av nätföretaget omfattas inte av avtalet.

Fakturering tillhandahålls utan särskild avgift.

**Betalningsvillkoret är {{avtal.betalningsvillkor}} dagar från det att fakturan skickats.**

Betalning sker till det bankgiro som anges på fakturan med korrekt betalningsreferens.

{{bolag.kortnamn}} tillhandahåller alternativa betalningssätt enligt gällande bestämmelser.

{{bolag.kortnamn}} får korrigera tidigare fakturering vid rättade mätvärden och avräkningsunderlag inom tillämpliga konsumenträttsliga tidsfrister.

Vid försenad betalning får {{bolag.kortnamn}} debitera dröjsmålsränta enligt räntelagen och avtalade, lagligen tillåtna påminnelse- och inkassokostnader.

{{bolag.kortnamn}} får genomföra kreditprövning när legitimt behov föreligger samt begära skälig säkerhet under de förutsättningar som följer av gällande konsumentbestämmelser.

### 6.1 Överlåtelse av fakturor och fordringar

{{bolag.kortnamn}} får utan ytterligare godkännande sälja, överlåta eller pantsätta befintliga och framtida fordringar enligt avtalet.

Överlåtelse får ske till bank, finansbolag, factoringbolag, kreditinstitut eller annan tredje part.

Efter underrättelse ska Kunden betala enligt de nya betalningsanvisningarna.

Kundens rätt att framställa invändningar kvarstår.

Slutfaktura ska tillhandahållas inom sex veckor efter avslutad leverans. Efter utfärdad slutfaktura sker ingen ytterligare fakturering för avslutad leverans.

## 7. Överlåtelse av avtal och ansvar

{{bolag.kortnamn}} får överlåta avtalet till annan elleverantör som kan fullgöra samtliga skyldigheter enligt avtalet.

Överlåtelse får ske inom eller utanför {{bolag.kortnamn}} koncern under förutsättning att avtalsvillkoren förblir oförändrade, att Kundens rättigheter och säkerhet inte försämras samt att tillämpliga lagkrav uppfylls.

Kunden informeras i förväg om överlåtelsen och den nya leverantörens kontaktuppgifter.

{{bolag.kortnamn}} får anlita externa leverantörer för fullgörandet av sina skyldigheter.

{{bolag.kortnamn}} ansvarar för elhandeln och erforderliga arrangemang avseende balansansvar.

Nätföretaget ansvarar för överföring, mätning och elnätets tekniska funktion.

Kunden ansvarar för giltigt nätavtal och aktuella kunduppgifter.

[[avsnitt:ersattning]]
Kunden har rätt till ersättning för skada som {{bolag.kortnamn}} ansvarar för vid felaktigt eller försenat leverantörsbyte, avtalsbrott eller obefogad frånkoppling.

Har {{bolag.kortnamn}} orsakat skada genom att inte uppfylla avtalet begär Kunden ersättning hos {{bolag.kortnamn}} kundservice. Kontaktuppgifterna finns i avsnitt 1.

{{bolag.kortnamn}} ansvarar för skada vid bristande fullgörelse om {{bolag.kortnamn}} inte visar att bristen beror på ett hinder utanför företagets kontroll som inte skäligen kunnat förutses, undvikas eller övervinnas, med förbehåll för tvingande rätt.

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

### 8.2 Återbetalning och prissäkring

Återbetalning sker utan onödigt dröjsmål och senast inom 14 dagar efter mottagandet av Kundens meddelande.

Samma betalningssätt används som vid den ursprungliga betalningen om inte Kunden uttryckligen godkänner annat.

Ingen brytavgift, administrativ avgift eller kostnad för avveckling av prissäkringar får tas ut vid giltigt utnyttjande av ångerrätten.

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

Nödvändiga uppgifter får lämnas till behöriga mottagare när rättslig grund föreligger.

Individuellt avtalade villkor har företräde framför övriga avtalsbestämmelser. Tvingande konsumentskyddslagstiftning har alltid företräde.

[[avsnitt:information]]
Aktuell information om priser, tjänster, produkter och avtalsvillkor finns på {{bolag.webb}}.

Information om konsumenträttigheter finns på www.ei.se, www.konsumentverket.se och www.energimarknadsbyran.se.

Vid telefonförsäljning som initierats av {{bolag.kortnamn}} eller dess ombud krävs Kundens skriftliga accept efter avslutat telefonsamtal.

## 11. Avtalets ingående och underskrift

[ ] villkor.accept: Kunden bekräftar att Kunden tagit del av och accepterar avtalsvillkoren, prisinformationen, avtalssammanfattningen och informationen om ångerrätt.

[ ] bekraftelse.fast_pris: Kunden bekräftar att Kunden tagit del av bindningstiden, det fasta priset och villkoren för förtida upphörande.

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
