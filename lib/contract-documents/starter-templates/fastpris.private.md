# Elhandelsavtal – Fastpris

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

### 3.3 Möjligheter, kostnader och risker

Med ett fast elpris vet Kunden i förväg vad varje kilowattimme kostar under hela bindningstiden. Det ger förutsägbara kostnader och skyddar mot stigande marknadspriser.

Det fasta elpriset följer inte marknadspriset. Om marknadspriset sjunker under bindningstiden sänks inte det fasta elpriset, och Kunden kan då betala mer än med ett rörligt elpris.

Kundens totala kostnad beror på hur mycket el Kunden använder. Det fasta elpriset gäller per kilowattimme och sätter ingen gräns för den totala kostnaden.

Det fasta elpriset gäller till och med bindningstidens slut. Vad som gäller därefter framgår av avsnitt 5.2.

Om Kunden avslutar avtalet före bindningstidens slut kan Kunden behöva betala en brytavgift enligt avsnitt 5.4.

{{bolag.kortnamn}} lämnar ingen garanti för att ett fast elpris blir billigare än ett rörligt elpris.

## 4. Pris- och villkorsändringar

Det fasta elpriset och månadsavgiften gäller oförändrade under hela bindningstiden, med undantag för i förväg avtalade kampanjperioder och förändringar som följer av tvingande lag.

Vid villkorsändringar informeras Kunden genom ett särskilt meddelande senast två månader innan ändringen träder i kraft, med uppgift om ändringen, skälen, villkoren, ikraftträdandet och rätten att säga upp avtalet avgiftsfritt.

Meddelandet får lämnas som en särskild bilaga i samband med faktureringen.

## 5. Leverans, bindningstid och förtida upphörande

{{bolag.kortnamn}} ansvarar för erforderlig anmälan av leverantörsbyte.

{{#om loper_vidare}}
Avtalet gäller tills vidare från leveransstart, med den bindningstid som anges i avsnitt 2.
{{/om}}
{{#om upphor_vid_slutdatum}}
Avtalet gäller från leveransstart till och med bindningstidens slut enligt avsnitt 2.
{{/om}}

Tillgängliga bindningstider är 12, 24 eller 36 månader. Parterna kan även komma överens om en annan bindningstid, som då anges i avsnitt 2.

### 5.1 Uppsägning

Kunden får säga upp avtalet muntligen eller skriftligen med en uppsägningstid på {{avtal.uppsagningstid}}.

Kunden får avsluta avtalet till bindningstidens slut utan avgift.

Vid förtida upphörande kan ersättning enligt avsnitt 5.4 bli aktuell.

### 5.2 Bindningstidens slut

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

### 5.3 Flytt

Kunden ska meddela {{bolag.kortnamn}} och nätföretaget vid flytt.

Om Kunden önskar fortsatt leverans till en ny uttagspunkt kan särskild överenskommelse träffas.

Vid definitiv avflyttning ska avtalet hanteras enligt tillämpliga konsumentvillkor och gällande lagstiftning.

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

Kunden har rätt till ersättning för skada som {{bolag.kortnamn}} ansvarar för vid felaktigt eller försenat leverantörsbyte, avtalsbrott eller obefogad frånkoppling.

{{bolag.kortnamn}} ansvarar för skada vid bristande fullgörelse om {{bolag.kortnamn}} inte visar att bristen beror på ett hinder utanför företagets kontroll som inte skäligen kunnat förutses, undvikas eller övervinnas, med förbehåll för tvingande rätt.

Frånkoppling får endast begäras när samtliga lagstadgade förutsättningar föreligger.

{{#om angerratt}}
## 8. Ångerrätt

Vid avtal som ingås på distans eller utanför {{bolag.kortnamn}} affärslokaler har Kunden rätt att frånträda avtalet inom 14 dagar utan att ange något skäl.

Ångerfristen börjar löpa när avtalet ingåtts och Kunden fått föreskriven information om ångerrätten.

Om föreskriven information inte har lämnats kan ångerfristen förlängas med som längst ett år utöver den ordinarie ångerfristen.

Kunden får lämna eller skicka sitt beslut att frånträda avtalet genom ett tydligt meddelande via kontaktuppgifterna i avsnitt 1.

{{#om bolag_telefon}}
Meddelandet kan lämnas via e-post, telefon, brev eller den elektroniska ångerfunktion som tillhandahålls vid avtal som ingåtts online.
{{/om}}
{{#om bolag_utan_telefon}}
Meddelandet kan lämnas via e-post, brev eller den elektroniska ångerfunktion som tillhandahålls vid avtal som ingåtts online.
{{/om}}

Information om ångerrätt och tillgängliga kontaktvägar finns på {{bolag.angerratt_webb}}.

Kunden får använda den tillhandahållna standardblanketten men är inte skyldig att använda den.

Det är tillräckligt att Kunden lämnar eller skickar sitt meddelande på ett ändamålsenligt sätt innan ångerfristen löpt ut.

### 8.1 Leverans under ångerfristen

Om Kunden uttryckligen begär att leveransen ska påbörjas innan ångerfristen löpt ut får {{bolag.kortnamn}} påbörja leveransen.

Om Kunden därefter utnyttjar ångerrätten får {{bolag.kortnamn}} begära proportionell betalning för den del av leveransen som fullgjorts fram till dess att Kunden meddelat sitt beslut att frånträda avtalet, under förutsättning att lagens informations- och samtyckeskrav är uppfyllda.

Begäran om tidigare leveransstart innebär inte att Kunden avstår från sin ångerrätt.

### 8.2 Återbetalning och prissäkring

Återbetalning sker utan onödigt dröjsmål och senast inom 14 dagar efter mottagandet av Kundens meddelande.

Samma betalningssätt används som vid den ursprungliga betalningen om inte Kunden uttryckligen godkänner annat.

Ingen brytavgift, administrativ avgift eller kostnad för avveckling av prissäkringar får tas ut vid giltigt utnyttjande av ångerrätten.

{{bolag.kortnamn}} ska utan dröjsmål vidta tillämpliga åtgärder för att stoppa eller rätta ett påbörjat leverantörsbyte.

Ett tidigare uppsagt elhandelsavtal återupptas inte automatiskt genom att Kunden ångrar avtalet med {{bolag.kortnamn}}.
{{/om}}

## 9. Reklamation och tvist

Reklamation lämnas till {{bolag.kortnamn}} kundservice.

Ostridiga belopp ska betalas på förfallodagen.

{{bolag.kortnamn}} ska utreda reklamationen och rätta konstaterade fel.

Kunden får vända sig till Konsumenternas Energimarknadsbyrå, kommunal konsumentvägledning eller Allmänna reklamationsnämnden.

Anmälan till ARN görs på www.arn.se.

Tvist får även prövas av behörig allmän domstol enligt svensk rätt.

## 10. Personuppgifter och övriga bestämmelser

{{bolag.kortnamn}} behandlar personuppgifter enligt tillämplig dataskyddslagstiftning och {{bolag.kortnamn}} integritetspolicy.

Nödvändiga uppgifter får lämnas till behöriga mottagare när rättslig grund föreligger.

Individuellt avtalade villkor har företräde framför övriga avtalsbestämmelser. Tvingande konsumentskyddslagstiftning har alltid företräde.

Information om priser och avtalsvillkor finns på {{bolag.webb}}.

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

Parternas identitet, datum och tid framgår vid elektronisk signering av tillhörande signeringsintyg, vilket utgör en del av avtalet. Avtalet ingås när Kunden signerar.
