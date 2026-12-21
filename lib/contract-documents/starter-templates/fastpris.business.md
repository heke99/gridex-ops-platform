# {{bolag.namn}}

**Elhandel för företag**
Datum: {{avtal.avtalsdatum}}

# ELHANDELSAVTAL FÖR FÖRETAG

## Fastpris

{{#om bolag_telefon}}
**{{bolag.namn}}**
Organisationsnummer {{bolag.orgnr}}
{{bolag.adress}}, {{bolag.postnummer_ort}}
Kundservice: {{bolag.epost}}
Webbplats: {{bolag.webb}}
Telefon: {{bolag.telefon}}
{{/om}}
{{#om bolag_utan_telefon}}
**{{bolag.namn}}**
Organisationsnummer {{bolag.orgnr}}
{{bolag.adress}}, {{bolag.postnummer_ort}}
Kundservice: {{bolag.epost}}
Webbplats: {{bolag.webb}}
{{/om}}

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

Efter kampanjperiodens slut tillämpas avtalade ordinarie priser och avgifter.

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

### 3.3 Möjligheter, kostnader och risker

Med ett fast elpris vet Kunden i förväg vad varje kilowattimme kostar under hela bindningstiden. Det ger förutsägbara kostnader och skyddar mot stigande marknadspriser.

Det fasta elpriset följer inte marknadspriset. Om marknadspriset sjunker under bindningstiden sänks inte det fasta elpriset, och Kunden kan då betala mer än med ett rörligt elpris.

Kundens totala kostnad beror på hur mycket el Kunden använder. Det fasta elpriset gäller per kilowattimme och sätter ingen gräns för den totala kostnaden.

Det fasta elpriset gäller till och med bindningstidens slut. Vad som gäller därefter framgår av avsnitt 5.2.

Om Kunden avslutar avtalet före bindningstidens slut kan Kunden behöva betala en brytavgift enligt avsnitt 5.4.

{{bolag.kortnamn}} lämnar ingen garanti för att ett fast elpris blir billigare än ett rörligt elpris.

## 4. Pris- och villkorsändringar

Det fasta elpriset och månadsavgiften gäller oförändrade under hela bindningstiden, med undantag för i förväg avtalade kampanjperioder och förändringar som följer av tvingande lag.

Meddelanden om villkorsändringar får lämnas som särskild bilaga i samband med fakturering och ska ske enligt tillämplig lagstiftning, inklusive regler om underrättelse, motivering och uppsägningsrätt.

## 5. Leverans, bindningstid och förtida upphörande

### 5.1 Leveransstart

{{bolag.kortnamn}} ansvarar för erforderlig anmälan av leverantörsbyte.

Kunden ansvarar för att tidigare avtal kan avslutas och för att lämnade kund- och anläggningsuppgifter är korrekta.

Kostnader hänförliga till Kundens tidigare elhandelsavtal belastar Kunden.

### 5.2 Bindningstid och bindningstidens slut

{{#om loper_vidare}}
Avtalet gäller tills vidare från leveransstart, med den bindningstid som anges i avsnitt 2.
{{/om}}
{{#om upphor_vid_slutdatum}}
Avtalet gäller från leveransstart till och med bindningstidens slut enligt avsnitt 2.
{{/om}}

Tillgängliga bindningstider är 12, 24 eller 36 månader. Parterna kan även komma överens om en annan bindningstid, som då anges i avsnitt 2.

{{#om loper_vidare}}
{{bolag.kortnamn}} lämnar ett särskilt meddelande tidigast 90 dagar och senast 60 dagar innan bindningstiden går ut. Meddelandet anger vilken dag bindningstiden går ut, det nya fasta elpriset, månadsavgiften och Kundens rätt att avsluta avtalet utan avgift.

Om Kunden inte säger upp avtalet fortsätter avtalet automatiskt att gälla tills vidare med ett nytt fast elpris. Det nya fasta elpriset är antingen ett pris som {{bolag.kortnamn}} bestämmer för avtalet eller priset i {{bolag.kortnamn}} fastprisprodukt för Kundens elområde. Det tillämpas från det att bindningstiden har gått ut.

Det tidigare fasta elpriset gäller inte efter bindningstidens slut.

Ingen ny bindningstid uppstår. Kunden får avsluta avtalet till bindningstidens slut och får därefter när som helst säga upp avtalet med en uppsägningstid på {{avtal.uppsagningstid}}, utan avgift.
{{/om}}
{{#om upphor_vid_slutdatum}}
Avtalet upphör vid bindningstidens slut och förlängs inte automatiskt. Ingen ny bindningstid uppstår.

{{bolag.kortnamn}} lämnar ett särskilt meddelande tidigast 90 dagar och senast 60 dagar innan avtalet upphör. Meddelandet anger vilken dag avtalet upphör.

Det fasta elpriset gäller inte efter bindningstidens slut.
{{/om}}

### 5.3 Uppsägning

Kunden får säga upp avtalet med en uppsägningstid på {{avtal.uppsagningstid}}.

{{#om bolag_telefon}}
Uppsägning kan lämnas via e-post, telefon eller brev.
{{/om}}
{{#om bolag_utan_telefon}}
Uppsägning kan lämnas via e-post eller brev.
{{/om}}

Kunden får avsluta avtalet till bindningstidens slut utan avgift.

{{#om loper_vidare}}
Efter bindningstidens slut enligt avsnitt 5.2 utgår ingen särskild uppsägningsavgift.
{{/om}}

Vid förtida upphörande under bindningstiden gäller avsnitt 5.4.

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

{{bolag.kortnamn}} ansvarar för styrkt direkt skada som orsakats genom {{bolag.kortnamn}} försummelse.

{{bolag.kortnamn}} ansvarar inte för indirekt skada, produktionsbortfall, utebliven vinst, omsättningsförlust eller annan följdskada, utom vid uppsåt, grov vårdslöshet eller när tvingande lag föreskriver annat.

Den skadelidande parten ska vidta skäliga åtgärder för att begränsa sin skada.

### 7.4 Avtalsbrott och befrielsegrunder

Vid väsentligt avtalsbrott får den andra parten efter skälig rättelsefrist vidta tillåtna rättsliga åtgärder.

Part är befriad från skadeståndsansvar för hinder utanför partens kontroll som inte skäligen kunnat förutses eller övervinnas.

Lagstadgad leveransskyldighet och betalningsskyldighet för redan levererad el kvarstår.

## 8. Reklamation och tvist

Reklamation lämnas till {{bolag.epost}} med uppgift om berörd leveransperiod, grund för reklamationen och önskad rättelse.

Ostridiga fakturabelopp ska betalas på förfallodagen.

{{bolag.kortnamn}} ska utreda reklamationen och genomföra erforderlig rättelse vid konstaterat fel.

Part får begära frivillig medling genom skriftligt förslag till motparten. Medling inleds när parterna enats om medlare, förfarande och kostnader.

Tvist avgörs enligt svensk rätt av svensk allmän domstol med {{bolag.tingsratt}} som första instans i den utsträckning sådant forumavtal är tillåtet.

## 9. Övriga bestämmelser och underskrift

{{bolag.kortnamn}} behandlar personuppgifter enligt tillämplig dataskyddslagstiftning och {{bolag.kortnamn}} integritetspolicy.

Nödvändiga uppgifter får lämnas till nätföretag, balansansvariga, finansieringspartner, factoringbolag, inkassobolag, systemleverantörer och andra behöriga mottagare när rättslig grund föreligger.

Kunden godkänner elektronisk kommunikation genom e-post, kundportal och fakturabilagor i den omfattning lag medger.

Individuellt avtalade villkor har företräde framför övriga avtalsbestämmelser. Tvingande lag har alltid företräde.

Information om priser och avtalsvillkor finns på {{bolag.webb}}. Information om elmarknadens regler och konsumenträttigheter finns på www.ei.se.

{{#om angerratt}}
### Ångerrätt för enskild firma

Detta avsnitt gäller endast när Kunden är en enskild firma (enskild näringsidkare). Det gäller inte aktiebolag, handelsbolag, ekonomiska föreningar eller andra juridiska personer.

Vid avtal som ingås på distans eller utanför {{bolag.kortnamn}} affärslokaler har Kunden rätt att frånträda avtalet inom 14 dagar utan att ange något skäl.

Ångerfristen börjar löpa när avtalet ingåtts och Kunden fått information om ångerrätten.

Kunden får lämna eller skicka sitt beslut att frånträda avtalet genom ett tydligt meddelande till {{bolag.kortnamn}} via kontaktuppgifterna i detta avtal.

{{#om bolag_telefon}}
Meddelandet kan lämnas via e-post, telefon, brev eller den elektroniska ångerfunktion som tillhandahålls vid avtal som ingåtts online.
{{/om}}
{{#om bolag_utan_telefon}}
Meddelandet kan lämnas via e-post, brev eller den elektroniska ångerfunktion som tillhandahålls vid avtal som ingåtts online.
{{/om}}

Information om ångerrätt och tillgängliga kontaktvägar finns på {{bolag.angerratt_webb}}.

Det är tillräckligt att Kunden lämnar eller skickar sitt meddelande innan ångerfristen löpt ut.

Om Kunden uttryckligen begär att elleveransen ska påbörjas innan ångerfristen löpt ut får {{bolag.kortnamn}} påbörja leveransen. Om Kunden därefter utnyttjar ångerrätten får {{bolag.kortnamn}} begära proportionell betalning för den del av leveransen som fullgjorts fram till dess att Kunden meddelat sitt beslut att frånträda avtalet.

Begäran om tidigare leveransstart innebär inte att Kunden avstår från sin ångerrätt.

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

Avtalet ingås när Kunden signerar. Elektroniskt signeringsintyg utgör en del av avtalet.

**För Kunden**
Företagsnamn: {{kund.namn}}
Organisationsnummer: {{kund.orgnr}}
Företrädare: {{kund.foretradare}}

[[underskrift:kund]]

[[underskrift:bolag]]
