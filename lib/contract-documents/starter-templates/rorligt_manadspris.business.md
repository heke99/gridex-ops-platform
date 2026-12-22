# {{bolag.namn}}

**Elhandel för företag**
{{avtal.avtalsdatum}}

# ELHANDELSAVTAL FÖR FÖRETAG

## Rörligt månadspris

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

Mellan {{bolag.namn}}, nedan benämnt {{bolag.kortnamn}}, och {{kund.namn}}, nedan benämnt Kunden, har följande avtal om leverans av el träffats.

Avtalet avser elleverans för Kundens näringsverksamhet och omfattar ovan angiven uttagspunkt.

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

Kunden beställer härmed leverans av el enligt produkten {{bolag.kortnamn}} Rörligt Månadspris Företag.

Samma elhandelspris per kilowattimme tillämpas för hela månadens förbrukning inom aktuellt elområde.

Priset fastställs månadsvis i efterhand och varierar mellan leveransperioderna.

|| **Villkor** | **Avtalade uppgifter** ||
| **Avtalsprodukt** | Rörligt månadspris |
| **Avtalstid** | Tills vidare |
| **Leveransstart** | {{avtal.leveransstart}} |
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

Månadsavgiften debiteras per anläggning och påbörjad kalendermånad oavsett antalet leveransdagar.

Leverans påbörjas snarast möjligt efter genomfört leverantörsbyte och erforderlig registrering hos berört nätföretag. {{bolag.kortnamn}} bekräftar planerat leveransdatum till Kunden.

{{#om kampanj}}
### 2.1 Kampanjvillkor

Eventuella rabatter gäller under den angivna kampanjperioden och förutsätter ett aktivt elhandelsavtal för den aktuella uttagspunkten.

När kampanjperioden upphör tillämpas avtalets priser och avgifter utan rabatt utan att ett nytt avtal behöver ingås.

Vid avslut upphör rätten till framtida rabatter. Redan erhållna rabatter återkrävs inte på grund av uppsägningen.

Rabatter kan inte kombineras med andra erbjudanden om inte annat uttryckligen avtalats.

Kampanjperioden medför ingen separat bindningstid.
{{/om}}

## 3. Prisberäkning och inköpskostnader

### 3.1 Rörligt månadspris

Kundens elhandelspris baseras på det genomsnittliga spotpriset på Nord Pools dagen före-marknad inom det elområde där Kundens uttagspunkt är belägen.

Det genomsnittliga spotpriset beräknas som det aritmetiska medelvärdet av samtliga tillämpliga spotpriser under respektive kalendermånad.

Till det genomsnittliga spotpriset tillkommer {{bolag.kortnamn}} rörliga inköpskostnader, avtalat påslag och fast månadsavgift.

Det slutliga elhandelspriset fastställs efter leveransperiodens utgång.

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

Profilkostnaden utgörs av skillnaden mellan det förbrukningsvägda inköpspriset för berört kundkollektiv och det genomsnittliga spotpriset inom aktuellt elområde.

Övriga rörliga inköpskostnader beräknas utifrån {{bolag.kortnamn}} faktiska nettokostnader för berörd produkt, kundkategori, elområde och leveransperiod, fördelade på motsvarande levererad elvolym.

Gemensamma kostnader fördelas proportionellt utifrån tillämpliga leveransvolymer.

Erhållna krediter, återbetalningar och kostnadsreduktioner ska beaktas vid beräkningen. Samma kostnad får inte debiteras genom flera priskomponenter.

Rörliga inköpskostnader fastställs månadsvis i efterhand och får variera mellan olika faktureringsperioder.

Förändringar som följer av den avtalade prisberäkningsmodellen utgör löpande prisvariationer och tillämpas utan särskild förhandsavisering.

### 3.3 Fast påslag

Kunden erlägger ett avtalat påslag om {{pris.paslag}} öre per förbrukad kilowattimme.

Påslaget tillämpas på Kundens hela faktiska elförbrukning under respektive leveransperiod.

Påslaget gäller till dess att det ändras i enlighet med detta avtal.

### 3.4 Fast månadsavgift

Kunden erlägger en fast månadsavgift om {{pris.manadsavgift}} kronor per anläggning.

Månadsavgiften debiteras i sin helhet för varje påbörjad kalendermånad, oavsett antalet leveransdagar under den aktuella månaden.

Detta gäller även vid leveransstart, leveransavslut, flytt, ägarbyte och leverantörsbyte.

Månadsavgiften debiteras även om någon elförbrukning inte har registrerats under månaden, under förutsättning att leveransavtalet varit aktivt.

### 3.5 Slutligt elhandelspris

Det sammanlagda elhandelspriset per kilowattimme utgörs av månadens genomsnittliga spotpris, tillämpliga rörliga inköpskostnader och avtalat påslag.

Det slutliga elhandelspriset för respektive leveransperiod framgår av Kundens faktura.

{{bolag.kortnamn}} lämnar ingen garanti avseende framtida marknadspriser, prisnivåer eller kostnadsbesparingar.

Avtalet innehåller inget pristak.

[[avsnitt:prisandring]]
## 4. Pris- och villkorsändringar

{{bolag.kortnamn}} förbehåller sig rätten att under avtalstiden justera påslag, månadsavgifter och övriga avtalade prisvillkor med anledning av förändrade inköpskostnader, marknadsförutsättningar, administrativa kostnader, finansieringskostnader, balansansvar, myndighetsbeslut, förändrad lagstiftning eller andra kostnadsförändringar som påverkar leveransen och som inte redan har beaktats genom avtalets övriga priskomponenter.

Vill {{bolag.kortnamn}} ändra påslaget, månadsavgiften eller andra avtalsvillkor lämnar {{bolag.kortnamn}} ett särskilt meddelande till Kunden senast två veckor innan ändringen träder i kraft.

Meddelandet anger vad som ändras, skälen till och villkoren för ändringen, vilken dag ändringen träder i kraft och att Kunden har rätt att säga upp avtalet utan avgift.

Meddelandet är skilt från fakturan. Det får skickas samtidigt som en faktura, men det räcker inte att ändringen syns på fakturan.

Förändringar av spotpriser, rörliga inköpskostnader och andra rörliga prisdelar som följer av den avtalade beräkningsmodellen tillämpas löpande utan särskilt godkännande från Kunden.

Skatter och offentligrättsliga avgifter som enligt lag ska belasta Kunden tillkommer eller justeras från den tidpunkt då respektive bestämmelse träder i kraft.

## 5. Leverans och avtalstid

### 5.1 Leveransstart

{{bolag.kortnamn}} ansvarar för erforderlig anmälan av leverantörsbyte till berört nätföretag.

Leverans påbörjas snarast möjligt efter att erforderliga registreringar genomförts och förutsättningarna för leverans är uppfyllda.

Kunden ansvarar för att tidigare elhandelsavtal kan avslutas och att lämnade uppgifter är korrekta.

Eventuella kostnader som uppstår till följd av Kundens tidigare avtalsförhållanden med annan elleverantör belastar Kunden.

{{bolag.kortnamn}} ansvarar inte för försenad leveransstart som beror på felaktiga kunduppgifter, tidigare avtalsförhållanden eller omständigheter hos nätföretaget som {{bolag.kortnamn}} inte skäligen kunnat påverka.

[[avsnitt:avtalstid]]
### 5.2 Avtalstid

Avtalet gäller tills vidare från faktisk leveransstart.

Avtalet omfattar Kundens hela elförbrukning i angiven uttagspunkt under den tid {{bolag.kortnamn}} är registrerad elleverantör.

{{#om arsforbrukning}}
Den beräknade årsförbrukningen om {{anlaggning.arsforbrukning}} kWh utgör en prognos och medför ingen garanterad leveransvolym eller skyldighet att förbruka en viss minsta mängd el.
{{/om}}

[[avsnitt:uppsagning]]
### 5.3 Uppsägning

Kunden har rätt att säga upp avtalet med en uppsägningstid på {{avtal.uppsagningstid}}.

Uppsägning kan lämnas via e-post, telefon eller brev till {{bolag.kortnamn}} kundservice.

Avtalet kan avslutas utan särskild uppsägningsavgift.

Ett tidigare genomfört leverantörsbyte eller definitivt upphörande av Kundens uttag beaktas enligt tillämplig lagstiftning.

{{bolag.kortnamn}} har rätt att säga upp avtalet i enlighet med tillämplig lagstiftning och med beaktande av gällande leveransskyldighet.

### 5.4 Ekonomiskt ansvar vid avslut

Kundens betalningsansvar omfattar all levererad el, full månadsavgift för varje påbörjad leveransmånad samt övriga avtalsenliga fordringar.

Avtalets upphörande påverkar inte {{bolag.kortnamn}} rätt till betalning för redan levererad el, upplupna avgifter, efterdebiteringar eller andra fordringar som uppkommit under avtalsförhållandet.

[[avsnitt:fakturering]]
## 6. Mätning, fakturering och betalning

### 6.1 Fakturering

Fakturering sker månadsvis i efterskott grundat på Kundens registrerade elförbrukning samt de priser och avgifter som gäller för respektive leveransperiod.

Elhandelspriset får redovisas som ett sammanvägt pris per förbrukad kilowattimme för aktuell faktureringsperiod i den utsträckning gällande bestämmelser medger detta.

Tillämplig månadsavgift och mervärdesskatt tillkommer.

Elnätsavgifter och energiskatt som debiteras av nätföretaget omfattas inte av detta avtal.

### 6.2 Betalningsvillkor

**Betalning ska vara angiven betalningsmottagare tillhanda senast {{avtal.betalningsvillkor}} dagar från fakturadatum.**

Betalning sker mot faktura till det bankgiro som anges på respektive faktura.

Kunden ska vid betalning ange korrekt OCR-nummer eller annan angiven betalningsreferens.

Kunden ansvarar för att {{bolag.kortnamn}} vid varje tidpunkt har korrekta kontakt- och faktureringsuppgifter.

{{bolag.kortnamn}} tillhandahåller även alternativa betalningssätt i enlighet med tillämplig lagstiftning.

### 6.3 Mätvärden och korrigering

Fakturering grundas på de mätvärden som rapporteras av berört nätföretag.

Om fullständiga eller korrekta mätvärden saknas har {{bolag.kortnamn}} rätt att använda tillgängliga beräknade mätvärden enligt gällande bestämmelser.

{{bolag.kortnamn}} har rätt att korrigera tidigare fakturering när nya eller rättade mätvärden, avräkningsunderlag eller andra relevanta uppgifter blir tillgängliga.

Sådan korrigering kan medföra efterdebitering eller kreditering.

{{bolag.kortnamn}} rätt att korrigera fakturering kvarstår efter avtalets upphörande inom tillämpliga preskriptionsfrister.

### 6.4 Försenad betalning

Vid försenad betalning har {{bolag.kortnamn}} rätt att debitera dröjsmålsränta enligt räntelagen från förfallodagen till dess full betalning sker.

{{bolag.kortnamn}} har därutöver rätt att, i den omfattning lag medger, debitera påminnelseavgift, inkassokostnader, förseningsersättning och övriga ersättningsgilla kostnader för indrivning av fordran.

{{bolag.kortnamn}} har rätt att överlämna förfallna fordringar för extern inkassohantering eller rättslig indrivning.

### 6.5 Kreditprövning och säkerhet

{{bolag.kortnamn}} har rätt att genomföra erforderlig kreditprövning av Kunden i samband med avtalets ingående samt under avtalstiden när sakliga skäl föreligger.

Vid väsentligt försämrad kreditvärdighet, upprepade betalningsförseningar eller annan dokumenterad risk för utebliven betalning har {{bolag.kortnamn}} rätt att begära skälig säkerhet eller förskottsbetalning i den utsträckning gällande lagstiftning medger.

### 6.6 Överlåtelse av fakturor och fordringar

{{bolag.kortnamn}} har rätt att utan ytterligare godkännande från Kunden helt eller delvis sälja, överlåta, pantsätta eller på annat sätt disponera över befintliga och framtida fordringar som uppkommer med anledning av detta avtal.

Sådan överlåtelse får ske till bank, finansbolag, factoringbolag, kreditinstitut eller annan tredje part.

Efter underrättelse om överlåtelse ska betalning ske enligt de betalningsanvisningar som anges på fakturan eller i särskilt meddelande från {{bolag.kortnamn}} eller förvärvaren.

Kunden godkänner att erforderliga fakturerings-, avtals- och betalningsuppgifter får lämnas till förvärvaren i den utsträckning detta är tillåtet enligt gällande lagstiftning.

Överlåtelsen påverkar inte Kundens rätt att framställa invändningar som följer av avtalet eller tillämplig lag.

## 7. Överlåtelse, leveransansvar och avtalsbrott

### 7.1 Överlåtelse av avtal

Kunden lämnar genom ingåendet av detta avtal sitt samtycke till att {{bolag.kortnamn}} får sälja eller överlåta avtalet, inklusive tillhörande rättigheter och skyldigheter, till annat företag som har erforderliga förutsättningar att fullgöra elleveransen.

Överlåtelse får ske till företag inom eller utanför {{bolag.kortnamn}} koncern, annan elleverantör eller förvärvare av hela eller delar av {{bolag.kortnamn}} verksamhet.

Överlåtelse får ske utan ytterligare godkännande från Kunden under förutsättning att förvärvaren övertar avtalet på oförändrade villkor och att tillämpliga lagkrav är uppfyllda.

Kunden informeras om överlåtelsen, tidpunkten för denna och den nya avtalspartens kontaktuppgifter.

{{bolag.kortnamn}} har rätt att anlita externa leverantörer, underleverantörer och samarbetspartner för fullgörandet av sina skyldigheter enligt avtalet.

Kunden får inte överlåta avtalet eller sina rättigheter och skyldigheter enligt avtalet till annan fysisk eller juridisk person utan {{bolag.kortnamn}} föregående skriftliga godkännande.

### 7.2 {{bolag.kortnamn}} ansvar

{{bolag.kortnamn}} ansvarar för anskaffning och försäljning av el samt erforderliga arrangemang avseende balansansvar för avtalad uttagspunkt.

{{bolag.kortnamn}} ansvarar för att elleveransen hanteras i enlighet med tillämplig lagstiftning och detta avtal.

Nätföretaget ansvarar för elnätets tekniska funktion, överföring av el, mätning och rapportering av mätvärden.

Vid eventuell inmatning av el gäller {{bolag.kortnamn}} skyldigheter enligt vid var tid tillämplig lagstiftning.

### 7.3 Kundens ansvar

Kunden ansvarar för att lämnade uppgifter är riktiga, fullständiga och aktuella.

Kunden ska utan dröjsmål underrätta {{bolag.kortnamn}} om förändringar som kan påverka avtalsförhållandet, inklusive följande.

- Ägarbyte eller förändrad bolagsstruktur.
- Flytt eller avveckling av verksamhet.
- Ändrade kontakt- eller faktureringsuppgifter.
- Förändringar avseende nätavtal eller uttagspunkt.
- Väsentliga förändringar av förväntad elförbrukning.

Kunden ansvarar för styrkta direkta kostnader som uppstår till följd av att Kunden genom försummelse har lämnat felaktiga uppgifter eller åsidosatt sina avtalsenliga skyldigheter.

### 7.4 Ansvarsbegränsning

{{bolag.kortnamn}} ansvarar inte för avbrott, spänningsvariationer, mätfel eller andra omständigheter som omfattas av nätföretagets ansvar, om inte {{bolag.kortnamn}} genom eget vållande har medverkat till skadan.

[[avsnitt:ersattning]]
Vid avtalsbrott ansvarar {{bolag.kortnamn}} för styrkt direkt skada som orsakats genom {{bolag.kortnamn}} försummelse. Kunden begär ersättning hos {{bolag.kortnamn}} via {{bolag.epost}}.

Ersättning för indirekt skada, produktionsbortfall, utebliven vinst, omsättningsförlust, förlorade affärsmöjligheter eller annan följdskada utgår endast vid uppsåt, grov vårdslöshet eller när detta följer av tvingande lag.

Den skadelidande parten ska vidta skäliga åtgärder för att begränsa sin skada.

### 7.5 Väsentligt avtalsbrott

Om Kunden väsentligen åsidosätter sina skyldigheter enligt avtalet och inte vidtar rättelse inom skälig tid efter anmodan har {{bolag.kortnamn}} rätt att vidta de åtgärder som följer av avtalet och tillämplig lagstiftning.

{{bolag.kortnamn}} rätt till ersättning för uppkommen skada och betalning av utestående fordringar kvarstår efter avtalets upphörande.

Motsvarande rätt att göra gällande väsentligt avtalsbrott tillkommer Kunden om {{bolag.kortnamn}} väsentligen åsidosätter sina skyldigheter.

### 7.6 Befrielsegrunder

Part är befriad från skadeståndsansvar i den utsträckning fullgörandet av ett åtagande hindras av en omständighet utanför partens kontroll som parten inte skäligen kunnat förutse eller övervinna.

Sådana omständigheter kan innefatta krig, myndighetsbeslut, naturkatastrofer, omfattande tekniska störningar, arbetskonflikter, sanktioner eller allvarliga störningar i energisystemet.

Befrielsegrunden gäller endast så länge hindret består och påverkar inte lagstadgad leveransskyldighet eller betalningsskyldighet för redan levererad el.

## 8. Reklamation, klagomål och tvist

Kunden ska utan oskäligt dröjsmål uppmärksamma {{bolag.kortnamn}} på eventuella fel i fakturering, prisberäkning eller leverans.

Vid bestridande av en faktura ska Kunden ange grunden för bestridandet och vilken del av fakturan som bestrids.

Ostridigt belopp ska betalas på förfallodagen.

[[avsnitt:klagomal]]
Reklamation och klagomål lämnas till {{bolag.kortnamn}} kundservice via {{bolag.epost}} eller telefon {{bolag.telefon}}.

{{bolag.kortnamn}} ska utreda ärendet, lämna ett motiverat besked och vid konstaterat fel genomföra erforderlig rättelse.

Kunden har rätt att begära omprövning av {{bolag.kortnamn}} beslut.

[[avsnitt:tvist]]
En tvist kan lösas utanför domstol genom frivillig medling. Part inleder medlingen genom ett skriftligt förslag till motparten. Medlingen genomförs när parterna har enats om medlare, förfarande och fördelning av kostnader.

Tvist med anledning av detta avtal ska i första hand lösas genom förhandling mellan parterna och i andra hand avgöras av svensk allmän domstol med {{bolag.tingsratt}} som första instans, i den utsträckning sådant forumavtal är tillåtet.

Svensk rätt ska tillämpas på avtalet.

## 9. Övriga bestämmelser

### 9.1 Personuppgifter och informationshantering

{{bolag.kortnamn}} behandlar personuppgifter i den utsträckning det är nödvändigt för att ingå, administrera och fullgöra avtalet, hantera kundrelationen samt uppfylla rättsliga förpliktelser.

Uppgifter får lämnas till nätföretag, balansansvariga, finansieringspartner, factoringbolag, inkassobolag, systemleverantörer, samarbetspartner och andra behöriga mottagare när erforderlig rättslig grund föreligger.

Vid överlåtelse av fordringar eller avtal får erforderliga uppgifter överföras till förvärvaren i enlighet med tillämplig dataskyddslagstiftning.

Personuppgifter behandlas enligt gällande dataskyddslagstiftning och {{bolag.kortnamn}} vid var tid gällande integritetspolicy.

### 9.2 Kommunikation

Kunden godkänner att {{bolag.kortnamn}} får kommunicera elektroniskt genom e-post, digital kundportal, fakturabilagor och andra digitala kommunikationskanaler i den utsträckning tillämplig lagstiftning medger.

Kunden ansvarar för att registrerade kontaktuppgifter hålls aktuella.

### 9.3 Avtalshandlingarnas giltighet

Vid motstridiga uppgifter mellan avtalshandlingarna gäller följande prioritetsordning.

1. Individuellt överenskomna särskilda villkor.
2. Avtalade kund- och prisuppgifter i avsnitt 1–2.
3. Produktvillkoren i avsnitt 3.
4. Övriga avtalsvillkor i avsnitt 4–9.
5. Tillhörande bilagor i förekommande fall.

Om någon bestämmelse bedöms vara ogiltig eller inte kan göras gällande påverkar detta inte övriga bestämmelsers giltighet.

Tvingande lagstiftning har företräde framför avtalets bestämmelser.

[[avsnitt:information]]
### 9.4 Information och kundservice

Information om {{bolag.kortnamn}} priser, tjänster, avtalsvillkor och integritetspolicy finns på {{bolag.kortnamn}} webbplats.

{{bolag.namn}}
{{bolag.adress}}
{{bolag.postnummer_ort}}
E-post: {{bolag.epost}}
Webbplats: {{bolag.webb}}
Telefon: {{bolag.telefon}}

Information om elmarknadens regler och konsumenträttigheter finns hos Energimarknadsinspektionen på www.ei.se.

### 9.5 Avtalets ingående och elektronisk underskrift

[ ] villkor.accept: Genom undertecknande av detta avtal bekräftar Kunden att Kunden har tagit del av och accepterat samtliga avtalsvillkor i avsnitt 1–9 samt tillämpliga bilagor.

Kundens företrädare bekräftar att denne har erforderlig behörighet att ingå avtalet för Kundens räkning.

Avtalet får undertecknas elektroniskt. Elektroniska underskrifter och tillhörande signeringsintyg ska utgöra en del av avtalet.

[[avsnitt:avtalets_ingaende]]
Avtalet ingås när Kunden har undertecknat avtalet.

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

# UNDERSKRIFTER

**Avtalsdatum: {{avtal.avtalsdatum}}**

{{#om angerratt}}
[ ] anger.tidig_start: Kunden, som är en enskild firma, begär uttryckligen att leveransen får påbörjas innan ångerfristen löpt ut och är införstådd med eventuell proportionell betalningsskyldighet enligt avsnittet Ångerrätt för enskild firma.

Begäran om tidigare leveransstart är frivillig.
{{/om}}

## För Kunden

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
