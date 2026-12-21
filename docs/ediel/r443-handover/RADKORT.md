# 89 öppna verksamhetsattester

Numren följer FALTLOGG.csv. Källrader börjar på 1. Kodspår och provförslag avser tidigare granskning. Pröva dem mot aktuell kod och original före ändring. Alla hänvisningar till verklig trafik avser behöriga befintliga bevis eller separat godkänt prov.

## 26 · T25 · Extern källa eller part

- Källa `r443/fristprovning.jsonl:40`
- Delvis styrkt — Godkänd Z03L vid svenskt årsskifte ger T25 till 1 januari 2027 kl. 23 UTC. Den 31 december gäller bara intern 24-timmarsbevakning.
- **Återstår** — Bind nätets verkliga mottagning och godkännande till rätt Z04L. Pröva 24 timmar och en mikrosekund senare med T05 och KQ7 separat.
- Kodspår — lib/inbound-mail/inboundOverdueMonitor.ts:73; lib/ediel/rulebook/r443.ts:291
- Prov `__tests__/ediel-r443.test.ts` — J01/J02 distinguish internal monitoring on 31 December from the T25 trigger

## 40 · M01 · Extern källa eller part

- Källa `r443/fristprovning.jsonl:54`
- Delvis styrkt — För produktionsdygnet 30 oktober 2027 beräknas 09.00 lokal tid följande dag, 08 UTC. Mätdygnet förblir 24 timmar vid tidsomställning.
- **Återstår** — Styrk serie, faktisk rapporttid, mottagare enligt 3 § och eventuell myndighetsgren. Kvittens ensam räcker inte.
- Kodspår — lib/ediel/operations/meteringDeadlines.ts:140; supabase/schema.sql:112263
- Prov `__tests__/ediel-r443-metering-deadlines.test.ts` — M01–02 use civil 09:00 independently of fixed normal-time measurement

## 41 · M02 · Extern källa eller part

- Källa `r443/fristprovning.jsonl:55`
- Delvis styrkt — Kvartsuttag ger bevakning 28 mars 2027 kl. 07 UTC. Produktionsklass för M02 går till utredning. Startgränsen 1 juni 2025 prövas.
- **Återstår** — Verifiera punktklass, varje kvart, rätt mottagare enligt 4 § och nätets rapporttid i ordinarie flöde.
- Kodspår — lib/ediel/operations/meteringDeadlines.ts:141; supabase/schema.sql:112393
- Prov `__tests__/ediel-r443-metering-deadlines.test.ts` — M01–02 use civil 09:00 independently of fixed normal-time measurement

## 42 · M03 · Extern källa eller part

- Källa `r443/fristprovning.jsonl:56`
- Delvis styrkt — Månadsuttag december 2026 ger 11 januari 2027 med K05. Saknad avläsning behåller datum med utredning. Utan kalender krävs utredning.
- **Återstår** — Styrk leveransperiod, månadsavräkning, avvikande eller frånkopplad avläsning samt faktisk rapport och mottagare.
- Kodspår — lib/ediel/operations/meteringDeadlines.ts:147; f59352048 lib/metering/monthlyAutopilot.ts:108
- Prov `__tests__/ediel-r443-metering-deadlines.test.ts` — M03–04 separate fifth weekday and actual availability with no calendar fallback

## 43 · M04 · Extern källa eller part

- Källa `r443/fristprovning.jsonl:57`
- Delvis styrkt — Angiven tillgänglighet 30 december 2026 ger 4 januari 2027 med K05. Separat kalenderprov håller okänd kalender.
- **Återstår** — Styrk när värdet först blev tillgängligt och att rättelse rapporterades till rätt mottagare. Pröva M05–07 parallellt.
- Kodspår — lib/ediel/operations/meteringDeadlines.ts:152; supabase/schema.sql:5546
- Prov `__tests__/ediel-r443-metering-deadlines.test.ts` — M03–04 separate fifth weekday and actual availability with no calendar fallback

## 44 · M05 · Produktionsbevis

- Källa `r443/fristprovning.jsonl:58`
- Delvis styrkt — För mätdygnet 4 januari 2027 utan besök blir dag 12 den 16 januari och bevakningsdagen den 18 januari. Separata fall skiljer 63 och 64 A.
- **Återstår** — Visa när preliminärt värde faktiskt ersätts av slutrevision i rätt dygnsserie och skilj tidpunkten från mottagning.
- Kodspår — lib/ediel/operations/meteringDeadlines.ts:155; lib/metering/dailyMeteringControl.ts:77; supabase/schema.sql:112322
- Prov `__tests__/ediel-r443-metering-deadlines.test.ts` — M05/06 keep nominal and effective deadlines for 2027-01-04 visit false fuse null

## 45 · M06 · Kod och integrationsprov

- Källa `r443/fristprovning.jsonl:59`
- Delvis styrkt — För mätdygnet 1 januari 2027 ger angivet besöksbehov och 63 A nominellt 31 januari, flyttat till 1 februari. Utan besök eller med 64 A blir fristen 13 januari. Okänd säkring vid besöksbehov ger utredning.
- **Återstår** — Styrk behov av felavhjälpande besök, huvudsäkring och dygnsavräkning per punkt. Koppla individuell frist till verklig rättelse och nätföretagets slutvärde. Dygnsjobbet bevakar fortfarande 12 dagar gemensamt. Full serie med kvalitet 21 styrker inte slutvärde.
- Kodspår — lib/ediel/operations/meteringDeadlines.ts:156; lib/metering/dailyMeteringControl.ts:85; supabase/schema.sql:112264; supabase/schema.sql:112393
- Prov `__tests__/ediel-r443-metering-deadlines.test.ts` — M05/06 keep nominal and effective deadlines for 2027-01-01 visit true fuse 63
- Teknisk kontroll — Knyt aktuell E66-revision till samma bolag, kund, leverans, punkt, riktning och mätdygn. Särredovisa preliminär 21 från täckning. Pröva M05/M06 separat utan att flytta köns interna datum eller kalla 56 automatiskt slutvärde.
- Verksamhetsbevis — Nätföretagets styrkta felavhjälpande platsbesök, huvudsäkring på händelsedagen och faktisk ersättning med slutvärde.
- Föreslaget regressionstest — Utöka ediel-r443-network-flow.test.ts:137 med två punkter och 96 kvartar 21. Täckning får inte utgöra ersättningsbevis. Styrkt besök 1 januari 2027 och 63 A ger 1 februari efter helgflytt, 64 A ger 13 januari, saknad säkring ger utredning.
- Sökvägar — fristprovning.jsonl:59 | lib/metering/dailyMeteringControl.ts:85 | supabase/schema.sql:112264,112393 | lib/ediel/operations/meteringDeadlines.ts:156

## 46 · M07 · Extern källa eller part

- Källa `r443/fristprovning.jsonl:60`
- Delvis styrkt — Första senare tillfället 6 april kl. 09 lokal tid godtas även som 07 UTC. 4 maj eller ej månadsvis serie ger utredning. M04 bedöms separat.
- **Återstår** — Styrk att kalendern är fullständig för den faktiska serien och att nätet rapporterade vid rätt tillfälle.
- Kodspår — lib/ediel/operations/meteringDeadlines.ts:81
- Prov `__tests__/ediel-r443-metering-deadlines.test.ts` — M07 selects the first later instant in a complete series calendar, separately from M04

## 47 · M08 · Produktionsbevis

- Källa `r443/fristprovning.jsonl:61`
- Delvis styrkt — Råddatum 13 mars och individuellt datum 17 mars hålls isär. När båda referenserna tas bort redovisas två dokumentationsluckor utan automatisk sanktion.
- **Återstår** — Knyt den motiverade bedömningen till sparad redovisning och genomförd rättelse av samma revisionspar. Ta bort en referens i taget.
- Kodspår — lib/ediel/operations/meteringDeadlines.ts:176; lib/ediel/operations/meteringDeadlines.ts:100; supabase/schema.sql:5546 | 3a9c32abb lib/billing/invoiceReadiness.ts
- Prov `__tests__/ediel-r443-metering-deadlines.test.ts` — M08 keeps an individual review date and two independent references apart from the advisory date

## 48 · M09 · Extern källa eller part

- Källa `r443/fristprovning.jsonl:62`
- Delvis styrkt — Månadsuttag med planerat övertagande 4 januari 2027 ger 1 januari, tre kalenderdagar tidigare.
- **Återstår** — Styrk övertagande, tolvmånadersprognos, mottagare och rapporttid. Verifiera hantering av redan passerad gräns.
- Kodspår — lib/ediel/operations/meteringDeadlines.ts:183; f59352048 lib/ediel/flows/utiltsInboundPolicyProcessor.ts:242
- Prov `__tests__/ediel-r443-metering-deadlines.test.ts` — M09–10 use different anchors for forecasts

## 49 · M10 · Extern källa eller part

- Källa `r443/fristprovning.jsonl:63`
- Delvis styrkt — Månadsuttag med inmatad start 30 december 2026 ger 8 januari 2027 efter fyra K05-vardagar.
- **Återstår** — Verifiera faktisk leveransstart, prognos och rapport till berörda mottagare även vid anvisning och sent svar.
- Kodspår — lib/ediel/operations/meteringDeadlines.ts:185
- Prov `__tests__/ediel-r443-metering-deadlines.test.ts` — M09–10 use different anchors for forecasts

## 50 · M11 · Extern källa eller part

- Källa `r443/fristprovning.jsonl:64`
- Delvis styrkt — Preliminärt andelstal för förbrukning i januari 2027 ger den 24 december 2026 som frist.
- **Återstår** — Styrk förbrukning och förlust var för sig, beräknade andelstal, mottagare enligt 2–4 §§ samt faktisk rapporttid.
- Kodspår — lib/ediel/operations/meteringDeadlines.ts:187
- Prov `__tests__/ediel-r443-metering-deadlines.test.ts` — M11–13 preserve delivery month, leap day and actual next preliminary calculation

## 51 · M12 · Extern källa eller part

- Källa `r443/fristprovning.jsonl:65`
- Delvis styrkt — Förlust i december 2027 får 29 februari 2028 som sista kalenderdag i andra efterföljande månaden.
- **Återstår** — Verifiera beräknade slutliga andelstal per kategori, mottagare, faktisk rapporttid och ordinarie anrop.
- Kodspår — lib/ediel/operations/meteringDeadlines.ts:188
- Prov `__tests__/ediel-r443-metering-deadlines.test.ts` — M11–13 preserve delivery month, leap day and actual next preliminary calculation

## 52 · M13 · Extern källa eller part

- Källa `r443/fristprovning.jsonl:66`
- Delvis styrkt — Rättelse en mikrosekund före angiven preliminärberäkning ger omedelbar åtgärd med beräkningen som gräns. Samtidighet eller fel år kräver utredning.
- **Återstår** — Styrk tillämplig gren i 7 §, den första verkliga beräkningen och att rättelsen rapporterades omedelbart före gränsen.
- Kodspår — lib/ediel/operations/meteringDeadlines.ts:192
- Prov `__tests__/ediel-r443-metering-deadlines.test.ts` — M11–13 preserve delivery month, leap day and actual next preliminary calculation

## 53 · M14 · Produktionsbevis

- Källa `r443/fristprovning.jsonl:67`
- Delvis styrkt — Utan avtal den 1 oktober 2026 krävs utredning utan uppfunnen frist eller sändrätt. Med avtalsflagga blir nästa steg avtalsprövning.
- **Återstår** — Pröva verklig produkt, roll, avtalsversion och AV07/AV08 före omfråga samt teknisk kvittens oberoende av affärsfristen.
- Kodspår — lib/ediel/operations/meteringDeadlines.ts:198; f59352048 lib/ediel/flows/utiltsSupplierRequest.ts:364; f59352048 lib/ediel/flows/utiltsSupplierRequest.ts:491
- Prov `__tests__/ediel-r443-metering-deadlines.test.ts` — M14–15 impose no invented minute deadline and never authorize a request

## 68 · B05 · Produktionsbevis

- Källa `r443/fristprovning.jsonl:82`
- Delvis styrkt — Vid anmälan enligt 26 § väljer prövningen balansdag, användare eller producent och snar information även vid 100 001 kWh eller okänd prognos. Parallellfallet gäller 27 §.
- **Återstår** — Styrk verkställt övertagande och separat information om villkor samt användarens avtalsuppmaning med rätt operatör och tid.
- Kodspår — lib/ediel/rulebook/lastResort.ts:186
- Prov `__tests__/ediel-r443-last-flow.test.ts` — B05 J06 section 26 retains notification and balance day even above threshold or without forecast

## 93 · M15 · Extern källa eller part

- Källa `r443/fristprovning.jsonl:108`
- Delvis styrkt — DDQ-prövningen känner igen samma ögonblick över tidszoner. En mikrosekunds avvikelse eller tid före regelstart ger utredning.
- **Återstår** — Styrk systemansvarigs huvudrapport och samtidigt skickat underlag med innehåll, mottagare och separat publicering.
- Kodspår — lib/ediel/operations/meteringDeadlines.ts:200
- Prov `__tests__/ediel-r443-system-flow.test.ts` — M15 DDQ compares instants only, without proving two sent events

## 94 · M16 · Extern källa eller part

- Källa `r443/fristprovning.jsonl:109`
- Delvis styrkt — December 2027 ger mål januari 2028 och referens januari 2027. Verifierad bättre grund saknar referensmånad. Uppmätt grund ger utredning.
- **Återstår** — Styrk systemansvarigs månatliga beräkning per område, leverantör och BRP, inklusive underlag för eventuell bättre grund.
- Kodspår — lib/ediel/operations/meteringDeadlines.ts:203
- Prov `__tests__/ediel-r443-system-flow.test.ts` — M16 selects next month and its previous-year reference, no output volume

## 95 · M17 · Extern källa eller part

- Källa `r443/fristprovning.jsonl:110`
- Delvis styrkt — Januari 2027 med angiven uppmätt grund ger december 2026 som mål och referens. Föregående år som grund ger utredning.
- **Återstår** — Styrk faktiska uppmätta mängder och beräknade andelstal varje månad per område, leverantör och BRP.
- Kodspår — lib/ediel/operations/meteringDeadlines.ts:210
- Prov `__tests__/ediel-r443-system-flow.test.ts` — M17 label alone permits a watch for prior month, no measured data supplied

## 97 · C01 · Kod och integrationsprov

- Källa `r443/fristprovning.jsonl:112`
- Delvis styrkt — För 2026 håller C01 samma ärende när bara ett av två hinder har styrkt otillbörligt syfte. Fel ärende och inaktuell bedömning hålls. Besvarat klagomål och avslutad tvist ger endast manuell prövning. Z08H stoppas separat av saknad underrättelse.
- **Återstår** — Låt Z08H pröva aktuell invändning och tvist för samma sak med övrigt underlag komplett. Visa att kvarstående tvist efter besvarat klagomål självständigt spärrar kön och att båda undantagen bedöms separat.
- Kodspår — lib/customer-legal/disconnection.ts:43 | lib/ediel/production/supplyRescissionOperation.ts:23
- Prov `__tests__/ediel-r443-disconnect-flow.test.ts` — C01 re-evaluates same matter without auto-release, rescission route has no dispute evidence
- Teknisk kontroll — Läs samma ärende och markera att manuell kontroll behövs i den befintliga mandatprövningen. Knyt aktuell bedömning till sakfrågan, åtgärdsdagen och källan. Bevara spärr när underlaget är oklart.
- Verksamhetsbevis — Svar på klagomål, aktuell tvistlösning utanför domstol samt individuellt styrkt otillbörligt syfte för varje hinder. Ett stängt internt ärende räcker inte.
- Föreslaget regressionstest — I ediel-r443-disconnect-flow.test.ts:146 läs mandatet två gånger 2026 för samma sak. Besvara klagomålet mellan läsningarna men behåll pågående tvist. Kontrollera C01 och ingen köpost.
- Sökvägar — fristprovning.jsonl:112 | supabase/schema.sql:163744 | lib/customer-legal/disconnection.ts:34,43 | lib/ediel/production/supplyRescissionOperation.ts:23

## 98 · C02 · Produktionsbevis

- Källa `r443/fristprovning.jsonl:113`
- Delvis styrkt — C02 för 2026 stoppar vid bristande väsentlighet, ej styrkt skälig tid, rättelse, saknad varning, skaderisk eller på sista dagen. Positivt fall ger manuell prövning.
- **Återstår** — Bind dokumenterad C02 till faktiskt köbeslut för annan orsak än betalning. Köprovet stoppas av utebliven socialnämndsanmälan.
- Kodspår — lib/customer-legal/disconnection.ts:49 | __tests__/ediel-r443-disconnect-flow.test.ts:156
- Prov `__tests__/ediel-r443-disconnect-flow.test.ts` — C02 individual correction and warning cannot authorize sending

## 99 · C03 · Kod och integrationsprov

- Källa `r443/fristprovning.jsonl:114`
- Delvis styrkt — För 2026 läses sparad socialnämndsunderrättelse med rätt lagrum. Angiven delgivning 8 november ger frist 29 november och därefter endast manuell prövning. Betalning, tvist, bristande varning eller alternativ och oklart kommunbesked håller ärendet. Z08H saknar styrkt betalningsuppmaning.
- **Återstår** — Knyt rättelsefrist, betalningskrav och oberoende delgivningsbevis till rätt ärende i ordinarie flöde. Prova två krav på samma avtal, förväxlade bevis samt dag 21 och 22 med aktuell betalning, tvist och kommunbesked.
- Kodspår — lib/customer-legal/disconnection.ts:60 | lib/customer-legal/gates.ts:66
- Prov `__tests__/ediel-r443-disconnect-flow.test.ts` — C03 links persisted notice to independent service review and keeps actual Z08H queue closed
- Teknisk kontroll — Visa separat vilket underlag som saknas. Läs befintlig underrättelse i samma ärende, bind oberoende delgivningsbevis till exakt krav efter rättelsetid och pröva ny status inför åtgärd. Härled aldrig delgivning från utskick.
- Verksamhetsbevis — Faktisk delgivning, alternativ i god tid, varning, samtidig underrättelse, aktuell betalning och tvist samt socialnämndens svar.
- Föreslaget regressionstest — Utöka ediel-r443-disconnect-flow.test.ts:163 med två krav på samma avtal, endast en öppen underrättelse. Fel delgivningsreferens ger service. Rätt krav delgivet 2026 med styrkt K08 ger spärr dag 21 och högst manuell prövning dag 22.
- Sökvägar — fristprovning.jsonl:114 | lib/customer-legal/gates.ts:45,66 | lib/customer-legal/disconnection.ts:60,82

## 100 · C04 · Extern källa eller part

- Källa `r443/fristprovning.jsonl:115`
- Delvis styrkt — Skriftligt kommunalt betalningsåtagande håller ärendet. Närliggande fall håller även okänt svar, fel kommun och obestyrkt samtidighet.
- **Återstår** — Knyt båda utskicken till samma ärende och rätt kommun. Styrk delgivning, svar inom tre veckor och aktuell obetald ostridig fordran.
- Kodspår — lib/customer-legal/gates.ts:52 | lib/customer-legal/disconnection.ts:73
- Prov `__tests__/customer-legal-disconnection.test.ts` — C03/C04/C07/C08 holds missing or adverse evidence {"municipalResponse":"written_undertaking"}

## 101 · C05 · Kod och integrationsprov

- Källa `r443/fristprovning.jsonl:116`
- Delvis styrkt — För 2027 håller C05 när bara ett av två samtidiga hinder har styrkt undantag. Båda undantagen eller avslutade hinder med aktuell bedömning ger högst manuell prövning. Kön förblir stängd på separat underlagsgrund.
- **Återstår** — Koppla förnyad C05-prövning till faktisk åtgärdsdag och samma ärende över årsskiftet. Ändra ett undantag i taget med komplett övrigt underlag och verifiera beslutets orsak i ordinarie kö.
- Kodspår — lib/customer-legal/disconnection.ts:35 | __tests__/ediel-r443-disconnect-flow.test.ts:146
- Prov `__tests__/ediel-r443-disconnect-flow.test.ts` — C05 re-evaluates same matter without auto-release, rescission route has no dispute evidence
- Teknisk kontroll — Återanvänd samma ärendekoppling som C01. Kräv färsk bedömning vid nytt försök. Håll isär de två undantagen och låt aldrig en gammal bedömning frige ärendet.
- Verksamhetsbevis — Aktuellt svar, pågående alternativ tvistlösning och separata bevis för undantag avseende samma sak.
- Föreslaget regressionstest — Läs om decemberärendet i januari i ediel-r443-disconnect-flow.test.ts:146,181. Gammal bedömning ger basis. Ny bedömning med endast undantag för klagomål ger C05 när tvisten pågår. Inget automatiskt frisläppande.
- Sökvägar — fristprovning.jsonl:116 | lib/customer-legal/disconnection.ts:35,39,43 | lib/ediel/intent/supplyRescissionGateway.ts:22

## 102 · C06 · Produktionsbevis

- Källa `r443/fristprovning.jsonl:117`
- Delvis styrkt — C06 för 2027 håller vid otillräcklig tid, rättelse, utebliven varning eller skaderisk. Godtagbara uppgifter leder till manuell prövning.
- **Återstår** — Visa att den nya uppmaningens datum och innehåll, orsak och skadeprövning styr omprövning i ordinarie kö. Annan köspärr är provad.
- Kodspår — lib/customer-legal/disconnection.ts:49 | lib/ediel/production/supplyRescissionOperation.ts:23
- Prov `__tests__/ediel-r443-disconnect-flow.test.ts` — C06 individual correction and warning cannot authorize sending

## 103 · C07 · Kod och integrationsprov

- Källa `r443/fristprovning.jsonl:118`
- Delvis styrkt — För 2027 kontrolleras sparat lagrum och tre veckor från uppgiven delgivning 8 november till 29 november. Betalning, tvist, för tidig delgivning, utebliven varning eller alternativ samt kommunens åtagande eller okända svar spärrar. Z08H hålls separat för ostyrkt betalningsuppmaning.
- **Återstår** — Styrk första rättelsetid, krav, delgivning och kommunens svar i samma ordinarie ärende. Prova decemberuppmaning med januaridelgivning, rätt regel per händelse, sista dag och förnyad kontroll av betalning och tvist före åtgärd.
- Kodspår — lib/customer-legal/disconnection.ts:63 | lib/customer-legal/gates.ts:68
- Prov `__tests__/ediel-r443-disconnect-flow.test.ts` — C07 links persisted notice to independent service review and keeps actual Z08H queue closed
- Teknisk kontroll — Återanvänd C03:s beviskoppling. Beräkna tre veckor från styrkt delgivning och begär dokumenterad K08-prövning. Läs om betalning, tvist och nämndbesked före varje beslut.
- Verksamhetsbevis — Delgivningskvitto, bevis på alternativ och varning, samtidig expediering och aktuella besked från betalnings- och socialärendet.
- Föreslaget regressionstest — I ediel-r443-disconnect-flow.test.ts:163,181 använd rättelseuppmaning i december och delgivning i januari. Saknad K08 ger utredning. Ändra bara betalningsläget efter frist och kontrollera fortsatt stopp, ingen Z08H.
- Sökvägar — fristprovning.jsonl:118 | lib/customer-legal/disconnection.ts:49,63,75,82 | lib/customer-legal/gates.ts:66

## 104 · C08 · Extern källa eller part

- Källa `r443/fristprovning.jsonl:119`
- Delvis styrkt — C08 håller ärendet efter den prövade fristen 30 mars 2027 vid skriftligt åtagande, okänt svar eller obestyrkt samtidig expediering.
- **Återstår** — Verifiera båda utskickens tid och kommunens faktiska svarstid separat från registrering. Kontrollera betalning och tvist på nytt.
- Kodspår — lib/customer-legal/disconnection.ts:75 | lib/customer-legal/gates.ts:66
- Prov `__tests__/customer-legal-disconnection.test.ts` — C08 holds a written municipal undertaking or unverified simultaneous dispatch even after the 2027 deadline

## 119 · J01 · Kod och integrationsprov

- Källa `r443/overgangar.jsonl:1`
- Delvis styrkt — Vid svensk midnatt 31 december 2026 börjar intern 24-timmarsbevakning. T25 börjar först 1 januari. Separata T24-prov testar sju ordnade steg, tidsgräns, försenat slut, saknat steg och fel bolag.
- **Återstår** — Bind faktiska tider för steg 1.13–1.19 till samma normala byte på styrkt arbetsdag. Verifiera förloppet i drift utan att ersätta det med Z04L-bevakning eller KQ7 och utan automatisk tillämpning på Z04LK.
- Kodspår — lib/ediel/operations/switchDeadlines.ts:137 | lib/inbound-mail/inboundOverdueMonitor.ts:73
- Prov `__tests__/ediel-r443.test.ts` — J01/J02 distinguish internal monitoring on 31 December from the T25 trigger
- Teknisk kontroll — Återanvänd bytesidentitet med företag, miljö, punkt, parter, original och LI. Koppla endast belagda källhändelser till steg 13–19. Returnera utredning vid lucka. Bevara separat KQ7 och T25.
- Verksamhetsbevis — Faktiska tider och referenser för alla tekniska steg samt verifierad normal arbetsdag. Inget generellt undantag eller automatisk Z04LK-tillämpning.
- Föreslaget regressionstest — Ge samma Z03L-ärende med styrkt start från 31 december 2026 sju ordnade händelser. Pröva exakt 24 timmar och +1 µs. Byt LI i ett steg och bekräfta utredning även med mottagen Z04L.
- Sökvägar — overgangar.jsonl:1 | lib/ediel/flows/prodatSwitchCancellation.ts:20 | lib/ediel/operations/switchDeadlines.ts:10,137 | lib/inbound-mail/inboundOverdueMonitor.ts:73

## 120 · J02 · Extern källa eller part

- Källa `r443/overgangar.jsonl:2`
- Delvis styrkt — KQ7 löper från tillgänglighet till 08.30 UTC oavsett godkännande. Vid godkänd Z03L löper T25 från mottagning till 08.03 UTC nästa dag över sommartidsbyte.
- **Återstår** — Styrk tillgänglighet, nätmottagning och korrelerad Z04L i samma ärende. Kontrollera även den självständiga T05-fristen.
- Kodspår — lib/inbound-mail/inboundOverdueMonitor.ts:94 | lib/ediel/rulebook/r443.ts:291
- Prov `__tests__/ediel-r443.test.ts` — keeps KQ7 separate from the Z03L business outcome and counts elapsed time across DST

## 121 · J03 · Kod och integrationsprov

- Källa `r443/overgangar.jsonl:3`
- Delvis styrkt — T26 gäller från svensk midnatt 1 januari 2027 för uppsägande leverantör i uttagspunkt. Styrkt kanal ger bevakning samma dag. Okänd kanal kräver omedelbar handläggning. Ingen Z08H väljs.
- **Återstår** — Bind styrkt egen uppsägning vid DDQ till rätt avtal och uttagspunkt. Skilj faktisk tid från registrering och avslut. Säkerställ omedelbart ansvar vid okänd kanal samt faktisk anmälan och kvitto från systemansvarig. Knyt verklig uppsägningstid, leverantör, uttagspunkt och rätt systemansvarig till uppgiften. Styrk omedelbar eskalering och faktiskt anmälningsbevis samma dag även när registrering sker efter midnatt.
- Kodspår — lib/customer-contracts/db.ts:1438 | lib/customer-contracts/terminationGridNotice.ts:95
- Prov `__tests__/ediel-r443-switch-deadlines.test.ts` — T26 requires action on supplier termination at withdrawal point without inferring Z08H
- Teknisk kontroll — Ge behörig handläggare en separat registrering av leverantörens uppsägning vid uttag. Knyt till bolag, juridisk part, avtal, punkt och styrkt händelsetid. Behåll registreringstid och slutdag separat. Använd T26 och ange rätt systemansvarig i uppgift och vy.
- Verksamhetsbevis — Bevis på vem som sade upp, faktisk tid, mottagande systemansvarig, verifierad kanal och leveransbevis.
- Föreslaget regressionstest — Utöka ediel-s3-uppsagning-anmalan.test.ts:113 och contract-operational-dates.test.ts:280. Verifierad uppsägning 23.50 före senare registrering får ursprunglig uppsägningsdag. Enbart supply_end, kunduppsägning eller inmatning får inte utlösa T26.
- Sökvägar — overgangar.jsonl:3 | svar_r44_3.jsonl:7 | lib/customer-contracts/db.ts:1367,1442 | supabase/schema.sql:141099,163973 | lib/ediel/operations/switchDeadlines.ts:306 | #1595 383a2c9bb

## 122 · J04 · Produktionsbevis

- Källa `r443/overgangar.jsonl:4`
- Delvis styrkt — Från 1 juli 2027 väljer lokal prövning Z03LK vid båda avtal och leverantörsanmälan. Utan avtal saknas meddelandeval och separat anvisningsfall hålls isär.
- **Återstår** — Följ verkligt avtalspar och anmälan till T02, skilj återtagande T04 och balansbortfall och uteslut ordinarie Z04A i kön.
- Kodspår — lib/operations/supplierSwitchScheduler.ts:44 | lib/ediel/rulebook/deadlinePolicy.ts:60 | lib/ediel/operations/transitions166.ts:20
- Prov `__tests__/ediel-r443-transitions-166.test.ts` — J04 distinguishes ordinary move-in from assignment and requires both agreements and supplier notice

## 124 · J06 · Extern källa eller part

- Källa `r443/overgangar.jsonl:6`
- Delvis styrkt — För 26 § behålls balansdag och skyndsam information till användare respektive producent över tröskeln eller utan prognos. Manuell prövning utan marknadsmeddelande. Systerprov omfattar 27 §.
- **Återstår** — Verifiera verklig anmälan, balansövertagande, uppgift och information till rätt part enligt 29–31 §§.
- Kodspår — lib/ediel/rulebook/lastResort.ts:186 | lib/customer-notifications/assignedSupplyInformation.ts:43 | __tests__/ediel-r443-last-flow.test.ts:58
- Prov `__tests__/ediel-r443-last-flow.test.ts` — B05 J06 section 26 retains notification and balance day even above threshold or without forecast

## 125 · J07 · Produktionsbevis

- Källa `r443/overgangar.jsonl:7`
- Delvis styrkt — Vid 99 999 kWh kopplas begäran och ersättningsunderlag till historisk nätkoppling och publicerad juridisk part. Val ur marknadsfört utbud prövas separat.
- **Återstår** — Verifiera lagrat beslut med giltig prognos, område, ersättning, utbud och kundval samt separat övertagande.
- Kodspår — app/admin/ediel/regulated-supply/LastResortGuide.tsx:23 | lib/ediel/rulebook/lastResort.ts:177
- Prov `__tests__/ediel-r443-last-resort.test.ts` — J07/J08 binds a request to the historic mapping and published legal party

## 126 · J08 · Extern källa eller part

- Källa `r443/overgangar.jsonl:8`
- Delvis styrkt — Tidsriktig områdeskarta och entydig egen publicering väljs i testunderlaget. Miljövärdet production utan översättning till live ger skyndsam granskning utan leverantör.
- **Återstår** — Styrk nätets historiska intäktsramsområde, behörig publicering och leverantörens juridiska identitet vid händelsen. Kontrollera miljökopplingen.
- Kodspår — lib/ediel/rulebook/lastResort.ts:159 | lib/ediel/production/regulatedSupplyGroundIntake.ts:34
- Prov `__tests__/ediel-r443-last-flow.test.ts` — J08 Sak.S06 application environment needs explicit translation and historic evidence

## 127 · J09 · Extern källa eller part

- Källa `r443/overgangar.jsonl:9`
- Delvis styrkt — Z13V med S17 och P26 respektive Z13S med P27 prövas på var sida om svensk aprilgräns. Fel profil och inkonsekvent slutdatum hålls.
- **Återstår** — Styrk deltagarens verkliga DGI-roll, ändamål, kvart och individuella Z13-, Z14-, Z15- och Z18-prov under januari–mars. S17 ensam räcker inte.
- Kodspår — lib/ediel/energySharing/profileReview.ts:58 | lib/ediel/energySharing/manualCases.ts:62
- Prov `__tests__/ediel-r443-sharing.test.ts` — D43 DGI component review D43.1 Stockholm transition, separate quarter and purpose proof

## 128 · J10 · Kod och integrationsprov

- Källa `r443/overgangar.jsonl:10`
- Delvis styrkt — Det kopplade Z13S-provet vid svensk midnatt 1 april 2027 kräver utredning om kvartsvillkoret saknas. Ingen åtkomst, sändning eller extern felkod ges. Separata profilprov kontrollerar DGI och fält med syntetiskt underlag.
- **Återstår** — Knyt faktisk deltagare, individuell EV04, DGI och uttag respektive produktion till operativt profilval. Följ S19 och kvartsmätning genom Z13S, Z14S, Z15S och Z18S. Kontrollera F217=Z04, F302 i DTM+90 och utelämnade F508/F326/F327 i Z13S samt separat Z14N och retroaktivitetsprövning.
- Kodspår — lib/ediel/rulebook/canonicalEdielPolicy.ts:223 | lib/ediel/energySharing/profileReview.ts:83 | lib/ediel/energySharing/profileReview.ts:126
- Prov `__tests__/ediel-r443-sharing.test.ts` — D43 DGI component review D43.1 requires independent basis {"quarter":false}
- Teknisk kontroll — Koppla läsande förhandsgranskning till ärendets giltiga företagsägda punkter och faktisk transaktion. Skilj uttag och inmatning. Verifiera S19, kvart, metod och ursprung. Manuell ärendestatus får aldrig aktivera sändning.
- Verksamhetsbevis — Deltagande aktör, individuellt EV04-resultat, mandat, tillstånd, riktning och kommunikationsbevis. Retroaktivitet kräver separat Sak.S07-prövning.
- Föreslaget regressionstest — Kombinera verklig punktläsning med profilprov kring svensk midnatt 1 april 2027. Z13S kräver F217=Z04 och F302 i DTM+90. Prova förbjudna F508/F326/F327 en i taget. Håll Z14N separat. Ingen sändning.
- Sökvägar — overgangar.jsonl:10 | app/admin/ediel/energy-sharing/page.tsx:90 | lib/ediel/rulebook/canonicalEdielPolicy.ts:223 | lib/ediel/energySharing/profileReview.ts:58,73,83,126

## 130 · J12 · Extern källa eller part

- Källa `r443/overgangar.jsonl:12`
- Delvis styrkt — EIFS 2025:1 med angiven överföring går till fortsatt granskning vid svenskt årsskifte. Fel bolag, oklar eller beslutad ändring, saknad överföring och bristande tillämplighet hålls.
- **Återstår** — Bind aktuell Ei-källa och beslutad lydelse till verkligt regelval och omprövning. Kalendern avgör inte fortsatt giltighet.
- Kodspår — lib/ediel/operations/transitions166.ts:50 | lib/ediel/operations/statutoryDeadlines.ts:66
- Prov `__tests__/ediel-r443-calendar-flow.test.ts` — J12 Stockholm cutoff, authority and superseded edition

## 132 · Sak.S01 · Extern källa eller part

- Källa `r443/svar_r44_3.jsonl:14`
- Delvis styrkt — Det kopplade R21-provet skiljer två nya Z13-begäranden över mars–april. Korsat underlag, annan huvudman eller obestyrkt mandat hålls. Inget tillstånd eller sändningsbeslut ges.
- **Återstår** — Styrk januari månads DGI-beredskap separat från april månads S19 och individuella provresultat för faktisk part, roll, system, version och datum.
- Kodspår — lib/ediel/core/futureCapabilityPolicy.ts:41 | lib/ediel/rulebook/canonicalEdielPolicy.ts:226
- Prov `__tests__/ediel-r443-sharing.test.ts` — D43 DGI component review R21 binds two fresh sharing requests to their own evidence across Stockholm midnight

## 133 · Sak.S06 · Extern källa eller part

- Källa `r443/svar_r44_3.jsonl:15`
- Delvis styrkt — API använder inloggat bolag och aktör i simulerat RPC-anrop. Klientstyrt bolag eller publicering ger 400. Giltigt anrop med motsvarande UTC-tid ger 200.
- **Återstår** — Knyt verklig punkt och nät till exakt en giltig områdesversion, utgivare och juridisk part vid händelsen. Verifiera miljö och J07:s tillämpning.
- Kodspår — app/api/ediel/regulated-supply-sources/scope/route.ts:8 | lib/ediel/production/regulatedSupplyGroundIntake.ts:44 | lib/ediel/rulebook/lastResort.ts:157
- Prov `__tests__/ediel-r443-last-flow.test.ts` — Sak.S06 source route uses signed in company, rejects client authority and accepts equivalent UTC

## 141 · C07 · Produktionsbevis

- Källa `r443/sparrkontroll.jsonl:7`
- Delvis styrkt — Faktisk certifikatutgång ger sista beställningsdag 18 mars över sommartidsbyte. Separata överlappande ärenden, sen öppning och ändrad adress prövas utan privat nyckel.
- **Återstår** — Styrk faktisk ärendeöppning, ansvarig, beställning, adressbundet certifikat, installation och efterkontroll.
- Kodspår — app/admin/ediel/certificate-trust/certificates/page.tsx:41 | lib/ediel/operations/transitions166.ts:73
- Prov `__tests__/ediel-r443-transitions-166.test.ts` — C07 separates renewal cases and uses actual expiry across DST without carrying key material

## 145 · D43.1 · Kod och integrationsprov

- Källa `r443/delningsprov.jsonl:1`
- Delvis styrkt — Profilprovet för Z13S godtar F222=D när underlaget anger D. Övriga gröna fall prövar W/M/Q/Y, DGI, syfte, kvart, part, punkt, versionsskifte och förbjudna F508/F326/F327. Tidigare F302 går till Sak.S07. Ingen sändningsrätt ges.
- **Återstår** — Verifiera verklig Z13S från separat styrkt delningsuppdrag till kö. Kontrollera F223=S19, F217=Z04, F302 och utelämnade fält på tråden. Administration och databas tillåter V/VH. Profilgranskaren saknar operativ anropare.
- Kodspår — lib/ediel/services/administration.ts:14, lib/ediel/rulebook/ruleProfileSelector.ts:198, lib/ediel/energySharing/profileReview.ts:55
- Prov `__tests__/ediel-r443-sharing.test.ts` — D43 DGI component review D43.1 checks the independently requested frequency D
- Teknisk kontroll — Återanvänd verifierad DGI, avtal och kvartsmätning var för sig. Lägg till explicit S-läge i uppdrag, skyddat original och renderare tillsammans. Kör 31 mars S17 och 1 april S19, F217=Z04, F302, utan F508/F326/F327. Tidigare F302 ska till handläggning.
- Verksamhetsbevis — Externt krävs tillämpligt individuellt delningsprov och verkligt deltagande för rätt part och punkt.
- Föreslaget regressionstest — Se förslag till kod och prov samt detalj på bladet Radgranskning 917.
- Sökvägar — lib/ediel/services/administration.ts:14 | lib/ediel/intent/renderers/servicePermission.ts:59 | supabase/schema.sql:27941,48119 | lib/ediel/operations/agreements166.ts:90

## 146 · D43.2 · Kod och integrationsprov

- Källa `r443/delningsprov.jsonl:2`
- Delvis styrkt — Z14S-profilen godtar matchande Z13S, redovisar inkommande F327 som ignorerat och avvisar Z13VH som grund. Ändrade svarsfält inklusive F226, F302, F217 och F508 ger utredning. Föregående version kräver styrkt undantag inom datumgränsen.
- **Återstår** — Korrelera två verkliga Z13S via F226 och pröva avvikande start mot T.05. Kontrollera S19, Z04 och DTM+354:15:806 på mottaget meddelande samt separat åtkomstbeslut före utlämnande.
- Kodspår — lib/ediel/energySharing/profileReview.ts:62, lib/ediel/energySharing/profileReview.ts:126, lib/ediel/energySharing/profileReview.ts:136
- Prov `__tests__/ediel-r443-sharing.test.ts` — D43 DGI component review D43.2 matches original and observes incoming X
- Teknisk kontroll — Utöka original- och svarsbedömning per fysisk punkt före lagring. Pröva två Z13S med olika F226, F302, F217=Z04, DTM+354:15:806, utbytt motpart och enbart positiv APERAK. Åtkomst kräver separat rätt.
- Verksamhetsbevis — Avvikande start kräver styrkt giltig grund för aktuell punkt.
- Föreslaget regressionstest — Se förslag till kod och prov samt detalj på bladet Radgranskning 917.
- Sökvägar — lib/ediel/permissions/permissionMarketTransition.ts:85 | supabase/schema.sql:40146,40160,40185,40202 | lib/ediel/energySharing/profileReview.ts:126

## 147 · D43.3 · Kod och integrationsprov

- Källa `r443/delningsprov.jsonl:3`
- Delvis styrkt — Komponentprovet ger avslag för Z96 med A13 vid aktivt nej eller A76 efter styrkt uteblivet godkännande i 21 dagar. Otillräckligt underlag eller S19 i stället för Z96 går till utredning. Provet skapar ingen kvittens.
- **Återstår** — Kontrollera beständigt avslag och nekad åtkomst efter faktisk positiv mottagningskvittens. Pröva A209 separat enligt B.A209 i respektive svarsfall. F209-prov bevisar inte A209.
- Kodspår — lib/ediel/energySharing/profileReview.ts:106, lib/ediel/operations/r443CaseGuide.ts:77
- Prov `__tests__/ediel-r443-sharing.test.ts` — D43 DGI component review D43.3 denial stays denied independently of technical acknowledgement
- Teknisk kontroll — Använd befintligt Z14N-spår med Z13V och kontrollera beständig nekad rätt efter positiv APERAK. Upprepa med källbunden Z13S när original stöds. Jämför A226 och A255 med original och håll oklart A209 separat.
- Verksamhetsbevis — B.A209 för positivt svar på Z14N behöver externt förtydligande där ursprungsuppgift saknas. Ingen fabricerad referens.
- Föreslaget regressionstest — Se förslag till kod och prov samt detalj på bladet Radgranskning 917.
- Sökvägar — supabase/schema.sql:40160,40176,40196 | lib/ediel/rulebook/ackGuidePolicy.ts:313 | lib/ediel/operations/r443CaseGuide.ts:77

## 148 · D43.4 · Kod och integrationsprov

- Källa `r443/delningsprov.jsonl:4`
- Delvis styrkt — Z15S med S19, rätt relation, B77 och A75 går vidare för kontroll. A74 eller okänd orsak stoppas. E37 godtas på inkommande Z15S men stoppas på utgående Z18S. Provet ändrar ingen relation.
- **Återstår** — Verifiera att Z15S utan F217/F508 verkställer avslut för rätt F325 vid styrkt F327. Läs före och efter gränsen och kontrollera att andra uppdrag och bolag behåller sina rättigheter.
- Kodspår — lib/ediel/energySharing/profileReview.ts:111, lib/ediel/permissions/permissionMarketTransition.ts:85
- Prov `__tests__/ediel-r443-sharing.test.ts` — D43 DGI component review D43.4–5 limits termination to verified relation and monitors own end
- Teknisk kontroll — Återanvänd Z15-kopplingen och tidsstyrt avslut. Spela två uppdrag på samma punkt, avsluta en relation vid exakt F327 utan F217/F508. Läs före och vid gränsen, pröva återspelning och bevara oberoende rätt.
- Verksamhetsbevis — Kräver verklig Z14S-koppling för aktivering. Ingen ny extern felkod behövs.
- Föreslaget regressionstest — Se förslag till kod och prov samt detalj på bladet Radgranskning 917.
- Sökvägar — supabase/schema.sql:40218,40222,40260 | lib/ediel/permissions/permissionMarketTransition.ts:85 | lib/ediel/energySharing/profileReview.ts:111

## 149 · D43.5 · Kod och integrationsprov

- Källa `r443/delningsprov.jsonl:5`
- Delvis styrkt — Z18S med tomt eller ifyllt F222 eller F506 stoppas utan bevakning. Även F217 och F508 stoppas. Giltig separat profil ger monitorEnd=true utan sändningsrätt. Det är ett beslut om bevakning.
- **Återstår** — Verifiera köpost, bevakning, uteblivet svar och spärr från rättighetens upphörande. Pröva separat F325 vid delat tillstånd där uppdrag B tidigare hindrade Z18 för A. Kontrollera att endast avsedd relation avslutas.
- Kodspår — lib/ediel/energySharing/profileReview.ts:55, lib/ediel/energySharing/profileReview.ts:116, lib/ediel/services/administration.ts:14
- Prov `__tests__/ediel-r443-sharing.test.ts` — D43 DGI component review D43.5 forbids even an empty field 222 in Z18S
- Teknisk kontroll — Återanvänd uppgiften först när inget fristående uppdrag kräver fortsatt tillstånd. Bind Z18S till rätt orsak, relation och sluttid utan F217/F508. Pröva ett köjobb efter omtag och neka användning direkt vid bortfallen rätt även före svar.
- Verksamhetsbevis — Styrkt avslutsunderlag och aktiverad S-profil krävs för verklig sändning.
- Föreslaget regressionstest — Se förslag till kod och prov samt detalj på bladet Radgranskning 917.
- Sökvägar — lib/ediel/services/z18Trigger.ts:12 | lib/ediel/flows/prodatServicePermission.ts:99 | supabase/schema.sql:48119 | lib/ediel/energySharing/profileReview.ts:116

## 150 · D43.6 · Kod och integrationsprov

- Källa `r443/delningsprov.jsonl:6`
- Delvis styrkt — Z13VH och Z14VH med S18 och ett separat avgränsat historikintervall går vidare. Saknat styrkt slut och användning av historikunderlaget som Z13S stoppas. Separat VH-prov renderar S18.
- **Återstår** — Pröva VH följt av retroaktiv och giltig S19 för samma punkt i verksamhetsflödet. Visa att historik varken ger retroaktiv delningsrätt eller överför sin maxgräns till S och att S bedöms självständigt.
- Kodspår — lib/ediel/energySharing/profileReview.ts:71, lib/ediel/energySharing/profileReview.ts:125, lib/ediel/energySharing/profileReview.ts:134
- Prov `__tests__/ediel-r443-sharing.test.ts` — D43 DGI component review D43.6 history has separate purpose, right and interval
- Teknisk kontroll — Behåll befintlig VH-prövning. Kör godkänt VH och ny S-begäran för samma kund, först med tidigare F302 och sedan aktuell F302. Kontrollera att inget VH-tillstånd eller maxintervall kopieras och att tidigare start stannar för Sak.S07.
- Verksamhetsbevis — Extern grund för retroaktiv S19 behövs före automatisk tillämpning.
- Föreslaget regressionstest — Se förslag till kod och prov samt detalj på bladet Radgranskning 917.
- Sökvägar — lib/ediel/rulebook/applicationReview.ts:51 | lib/ediel/energySharing/profileReview.ts:71 | supabase/schema.sql:40293,48431

## 164 · IN.14 · Produktionsbevis

- Källa `r443/gemensam_inkorg.jsonl:14`
- Delvis styrkt — Efter affärssvar kvarstår separat bevakning vid minut 25 och 29 och uppföljning vid 30. Kontakt antas inte och automatiskt omskick är avstängt.
- **Återstår** — Följ ett sparat försök genom leveransstatus, motpartskontakt, avtalsvillkor, referenser och avstämning före nytt försök.
- Kodspår — app/admin/ediel/process-watches/page.tsx:13, lib/ediel/sla/ackFollowUp.ts:108
- Prov `__tests__/ediel-r443-ack-follow-up.test.ts` — KQ5 KQ13 keeps an independent watch after business response with no implied contact

## 166 · IN.16 · Kod och integrationsprov

- Källa `r443/gemensam_inkorg.jsonl:16`
- Delvis styrkt — Med simulerade RPC-svar binder exporten kö, hämtning, körning och läsning till samma aktör och mottagarbolag. Privata extrafält tas bort även ur markör och källuppgifter. Spärrat jobb ger ingen sida och fel mottagarbolag nekas.
- **Återstår** — Verifiera med faktisk behörighet och RLS i sökning, ärende, bilagor, export och loggar. Pröva två bolag, okänd ägare och återkallat mandat samt miljö, syfte och period. Kräv inga främmande data och minimerad beslutslogg.
- Kodspår — supabase/schema.sql:66944, app/api/ediel/beneficiary/exports/[jobId]/route.ts:16, app/api/admin/mail-review/[id]/attachments/[part]/route.ts:11
- Prov `__tests__/ediel-r443-e66-export.test.ts` — returns only public E66 properties after a scoped queue, lease, execution and read
- Teknisk kontroll — Bind samma källobjekt genom sökning, incident, bilaga och export. Särskilj plattformsgranskarens uppgift från bolagets rätt. Kontrollera särskilt saknad ägare och avsaknad av uppdragsbaserade träffar, metadata och logguppgifter.
- Verksamhetsbevis — Aktuella medlemskap, självständig plattformsbehörighet, miljö och ändamål behövs för driftbevis.
- Föreslaget regressionstest — Återanvänd scripts/ediel-sc-010-beneficiary-export-native.test.ts:85–105 för exporten. Kombinera bolagsbyte med sparad sökmarkör, okänd ägare och återkallelse. Jämför samma källa i incident och bilaga, också vid loggningsfel. Befintliga separata prov finns i admin-ediel-message-primary-pagination.test.ts:181, ediel-fresh-business-incident.test.ts:19–23 och manual-mail-review-attachment-access.test.ts:20–54.
- Sökvägar — gemensam_inkorg.jsonl:16 | app/admin/ediel/messages/page.tsx:150,181,216 | app/api/admin/mail-review/[id]/attachments/[part]/route.ts:11 | supabase/schema.sql:66944 | __tests__/ediel-r443-scoped-manual-note.test.ts:20

## 177 · NK09 · Produktionsbevis

- Källa `r443/natavgifter.jsonl:9`
- Delvis styrkt — Bolag A får exakt en skickad och en signerad fullmakt samt noll begäranden, tillstånd och serier i räknaren. Svaret saknar pris och kostnad.
- **Återstår** — Verifiera ordinarie behörigheter, API, summeringar och export för flera bolag inklusive underbolag. Delar prov med rad 275.
- Kodspår — lib/analytics/activityScope.ts, activityReport.ts, activityExport.ts, activityMetrics.ts. G22 i verifieringspaketet.
- Prov `__tests__/ediel-r443-network-costs.test.ts` — NK09 G22 returns only approved statistics for the selected supplier

## 188 · R-ALLM-X-063 · Produktionsbevis

- Källa `r443/beslut_26.jsonl:11`
- Delvis styrkt — Styrd klocka ger kritisk sändarbevakning 10.25 och lokal mottagningsbevakning 10.29.00,000500. Normal CONTRL-tid löper ut 10.07.00,000500. Loggningsfel rapporteras.
- **Återstår** — Styrk omedelbart larm till ansvarig vid oklar part, uteblivet mandat eller hotad svarstid samt separat mottagningsbevis.
- Kodspår — lib/ediel/sla/createAckTimers.ts:156, lib/ediel/sla/checkAckDeadlines.ts:285, lib/ediel/sla/ackFollowUp.ts:129
- Prov `__tests__/ediel-ack-deadline-controlled-clock.test.ts` — ACK deadlines use the same evaluation clock for the timer and sent receipts R-ALLM-X-063 keeps sender and ingress alarms independent without extending normal CONTRL time

## 194 · E20 · Kod och integrationsprov

- Källa `r443/beslut_26.jsonl:17`
- Delvis styrkt — E20. Exportens GET kontrollerar användare, bolag och jobb vid båda läsningarna. Efter 200 ger simulerat behörighetsfel 403 utan äldre resultat och med private, no-store.
- **Återstår** — Styrk återkallelsens juridiska tid och faktisk fördröjning för rätt tillstånd, objekt, period, bolag och motpart. Pröva genom ordinarie tjänst.
- Kodspår — app/api/ediel/beneficiary/exports/[jobId]/route.ts (historiskt träd 26661aa18)
- Prov `__tests__/ediel-sc-010-beneficiary-export.test.ts` — SC010 reachable internal beneficiary export consumer authenticates every result read and rejects an old result alongside a current RPC denial
- Teknisk kontroll — Verifiera med styrkta händelser och faktisk transport, med bevarade tidpunkter per bolag, uppdrag och anläggning. Källor, granskning och transport simulerades.
- Verksamhetsbevis — Se avgörande prov. Kontrollera bolag, behörighet, källa och tid i aktuell miljö.
- Föreslaget regressionstest — Spara Z18 med framtida slut, tidigare återkallelse och sen Z15 för samma bolag, motpart, objekt och tillstånd. Jämför tidsstämplar och neka export från återkallelsen även efter omtag.
- Sökvägar — app/api/ediel/beneficiary/exports/[jobId]/route.ts (historiskt träd 26661aa18)

## 196 · E33 · Kod och integrationsprov

- Källa `r443/beslut_26.jsonl:19`
- Delvis styrkt — E33. Vid 23-DDK-E31-S och egen DDK begär appen intern granskning utan kvantitet eller transaktionssvar. Endast positiv CONTRL, ingen mätning, fakturering eller slutlig affärsuppdatering. Lagringsporten är simulerad.
- **Återstår** — Pröva E31 och S01 genom riktig RPC, direktskrivning och omtag med ordinarie rättigheter.
- Kodspår — lib/ediel/utilts/qualifyReceivedStructure.ts:115, lib/ediel/utilts/settlementRecipientReview.ts:22, lib/ediel/production/sendValidationSources.ts:42, quality/audits/r443-e33/README.md:3
- Prov `__tests__/ediel-utilts-persistence-processor.test.ts` — E33 keeps own BRP separate from DDQ for 23-DDK-E31-S / DDK
- Teknisk kontroll — Granska och inför skyddet för serie och kvittensbeslut med framåtmigrering. Bevara giltig DDQ när extern DDK finns i IDE. Täck befintlig kö och direktskrivning utan att omklassificera interna hinder som externa fel.
- Verksamhetsbevis — Ägarens avgränsning är fastställd. För drift behövs verifierad mottagarroll, område och period samt DB01 med verkliga rättigheter och lås.
- Föreslaget regressionstest — Återanvänd proof.mjs och s01-guard.test.ts som redan jämför lagring och omtag med förenklade behörigheter. Pröva ordinarie RPC samt INSERT och UPDATE med respektive tillåten roll, samtidiga försök och äldre positiva svar. Egen DDK ger noll otillåtna serier och positiva affärsbeslut. Giltig DDQ/S ska bestå. Appfallen finns i ediel-utilts-persistence-processor.test.ts:1835,1856,1878.
- Sökvägar — beslut_26.jsonl:19 | lib/ediel/utilts/qualifyReceivedStructure.ts:115 | lib/ediel/utilts/settlementRecipientReview.ts:22 | lib/ediel/production/sendValidationSources.ts:42 | quality/audits/r443-e33/guard.sql:62,65 | quality/audits/r443-e33/README.md:3

## 208 · PROV.A05 · Kod och integrationsprov

- Källa `r443/fallprov.jsonl:5`
- Delvis styrkt — Två syntetiska fullmakter med samma filnamn särskiljs som MIME-del 2 och 3. Bolagsanvändare får 403 innan dataläsning. Plattformens granskare får exakt vald del. Lagringen är simulerad.
- **Återstår** — Verifiera separata beslut och beständig tilldelning till rätt bolag samt loggning för varje handling. Kontrollera att bolagen efter tilldelningen varken kan läsa varandras bilagor eller det centrala råbrevet.
- Kodspår — app/api/admin/mail-review/[id]/attachments/[part]/route.ts:33, lib/inbound-mail/manualInboundRouting.ts:386
- Prov `__tests__/ediel-r443-scenarios-166.test.ts` — A05 keeps both mandates central and returns only the selected MIME part to a platform reviewer
- Teknisk kontroll — Använd ett centralt brev med två fullmakter. Fatta separata beslut, kontrollera varje lagrad handling och logg, neka korsläsning och åtkomst till råbrev som bolagsanvändare.
- Verksamhetsbevis — Se avgörande prov. Kontrollera bolag, behörighet, källa och tid i aktuell miljö.
- Föreslaget regressionstest — Använd ett centralt brev med två fullmakter. Fatta separata beslut, kontrollera varje lagrad handling och logg, neka korsläsning och åtkomst till råbrev som bolagsanvändare.
- Sökvägar — app/api/admin/mail-review/[id]/attachments/[part]/route.ts:33, lib/inbound-mail/manualInboundRouting.ts:386

## 212 · PROV.A09 · Kod och integrationsprov

- Källa `r443/fallprov.jsonl:9`
- Delvis styrkt — A09. I avgränsad PGlite sparas två ankomster och jobb. Omtag återanvänder rätt identitet. Dubbletten får en egen spärrad svarsbegäran, fel bolag och fel källkoppling nekas. Första mottagningen är endast observerad.
- **Återstår** — Pröva beständig kö med riktiga behörigheter, aktivering och transport. Inget utskick i detta prov.
- Kodspår — lib/ediel/inbound/receptions.ts:126; lib/inbound-mail/edielInboundProcessor.ts:839; __tests__/ediel-r443-a09-reception.test.ts:161
- Prov `__tests__/ediel-r443-a09-reception.test.ts` — PROV.A09 retains both arrivals, holds one duplicate response and rejects cross-tenant selectors
- Teknisk kontroll — Verifiera samma förlopp mot fullständig databas, ordinarie behörighetsprövning och kvalificerad returväg. Kontrollera att inga dubbla utskick blir möjliga.
- Verksamhetsbevis — Se avgörande prov. Kontrollera bolag, behörighet, källa och tid i aktuell miljö.
- Föreslaget regressionstest — Läs tillbaka två identiska ankomster efter simulerad omstart, kör om den andra och kontrollera två mottagningar, en affärseffekt och oförändrade svar per original utan SMTP.
- Sökvägar — lib/ediel/inbound/receptions.ts:126; lib/inbound-mail/edielInboundProcessor.ts:839; __tests__/ediel-r443-a09-reception.test.ts:161

## 213 · PROV.A10 · Produktionsbevis

- Källa `r443/fallprov.jsonl:10`
- Styrkt inom provets ram — Kund-API och SQL ger BETA endast det fullständiga egna intervallet från bytesgränsen. Tidigare kund, överlapp och annan anläggning utesluts vid samma mätpunkt.
- **Återstår** — Verifiera samma avgränsning med två verkligt autentiserade testidentiteter och ordinarie åtkomstregler. Identiteterna simulerades lokalt.
- Kodspår — app/api/v1/customer/metering-values/route.ts:84; lib/customer-portal/consumptionAccess.ts:204; __tests__/ediel-r443-a10-customer-switch.test.ts:74
- Prov `__tests__/ediel-r443-a10-customer-switch.test.ts` — PROV.A10 BETA receives only its own complete intervals after ALFA at the same point

## 217 · PROV.A14 · Kod och integrationsprov

- Källa `r443/fallprov.jsonl:14`
- Styrkt inom provets ram — A14. Inkommande flerfaldigt UTILTS hålls före bolagskoppling med en osänd CONTRL-plan och utan affärsmandat. Kompletterande grönt A14-prov skiljer paketeringen från syntaxen och ger en UCI 1 vid korrekt UNZ 2, UCI 4 vid UNZ 1 eller saknad obligatorisk DTM.
- **Återstår** — Följ ett verkligt original genom behörig returprofil, UNB-parter, ombud, underadresser, certifikat och kö till exakt ett svar. Verifiera ett UNH–UNT i det egna utgående kuvertet i samma kedja.
- Kodspår — lib/ediel/routeProfileProductionReadiness.ts + __tests__/ediel-recipient-readiness.test.ts (e861c512f)
- Prov `__tests__/ediel-s8-fel-mottagare-208.test.ts` — PROV.A14 keeps one technical plan and holds a multi-UTILTS exchange before attribution
- Teknisk kontroll — Styrk en enda tillåten returväg för verkligt original, UNB-parter, ombud, underadresser, transport, brevlåda och certifikat. Generiska profiler måste bedömas per transaktion.
- Verksamhetsbevis — Se avgörande prov. Kontrollera bolag, behörighet, källa och tid i aktuell miljö.
- Föreslaget regressionstest — Pröva dubbelt omtag från sparad plan till isolerad transportgräns, jämför kuvertets byte och en enda UCI per utbyte. Fel brevlåda ska stoppa före kö.
- Sökvägar — e861c512f, lib/ediel/routeProfileProductionReadiness.ts

## 227 · PROV.A24 · Kod och integrationsprov

- Källa `r443/fallprov.jsonl:24`
- Delvis styrkt — A24. T26-funktionen ger bevakning den 1 januari 2027 vid svensk årsgräns, ingen gissad Z08H och omedelbar spärr vid okänd kanal. Sekunden före ligger utanför regeln.
- **Återstår** — Bind styrkt egen uppsägning vid DDQ till rätt avtal och uttagspunkt. Skilj faktisk tid från registrering och avslut. Säkerställ omedelbart ansvar vid okänd kanal samt faktisk anmälan och kvitto från systemansvarig. Styrk mottagare och faktisk leverans eller omedelbar eskalering samma dag före nattkörning.
- Kodspår — lib/ediel/operations/switchDeadlines.ts:306; lib/customer-contracts/terminationGridNotice.ts:59; lib/customer-contracts/terminationGridNotice.ts:121
- Prov `__tests__/ediel-r443-switch-deadlines.test.ts` — T26 requires action on supplier termination at withdrawal point without inferring Z08H
- Teknisk kontroll — Vid bekräftad J03 skapa uppgiften direkt med ansvarig eller dokumenterad omedelbar eskalering. Knyt till kanonisk händelse och återanvänd samma uppgift vid upprepad registrering. Kontrollera kanal innan avslut.
- Verksamhetsbevis — Faktiskt utsedd ansvarig samt bekräftad mottagningsväg och leveransbevis den 5 januari.
- Föreslaget regressionstest — Registrera samma uppsägning 2027-01-05 kl. 16.20 svensk tid två gånger via registreringsvägen. Läs uppgift före nattjobb. Kräv exakt en öppen uppgift med ansvar eller eskaleringsbevis och utan skickad status.
- Sökvägar — fallprov.jsonl:24 | supabase/schema.sql:71884,129632 | lib/customer-contracts/terminationGridNotice.ts:59,121 | __tests__/ediel-s3-uppsagning-anmalan.test.ts:113 | #1595 383a2c9bb

## 228 · PROV.A25 · Produktionsbevis

- Källa `r443/fallprov.jsonl:25`
- Delvis styrkt — Exakt 100 000 kWh den 1 juli 2027 faller utanför mängdkravet för begäran. Övertagande prövas separat med bibehållen balansdag och utan marknadsmeddelande.
- **Återstår** — Koppla till verklig prognos, operatör och sparat övergångsärende. Samma fall som rad 301 testar endast beslutsfunktionen.
- Kodspår — lib/ediel/rulebook/lastResort.ts:152; lib/ediel/rulebook/lastResort.ts:186; __tests__/ediel-r443-last-resort.test.ts:22
- Prov `__tests__/ediel-r443-last-resort.test.ts` — A25/R24: 100000 affects 12:4 and the 11:30 quantity check only

## 229 · PROV.A26 · Kod och integrationsprov

- Källa `r443/fallprov.jsonl:26`
- Delvis styrkt — A26. När E66 ändras från 1000 till 1001 behåller mottagaren ursprunglig och ny hash vid simulerad identitetskonflikt. Affärseffekt nekas och en felaktig klassning som identisk dubblett avvisas.
- **Återstår** — Verifiera rättad mängd och avvisad obehörig åtkomst i samma flöde på slutversionen. Följ från mottagning till faktura och export.
- Kodspår — scripts/invoice-chain-native.test.ts:328; scripts/invoice-chain-native.test.ts:348; lib/ediel/inbound/receptions.ts:95
- Prov `__tests__/ediel-r443-scenarios-166.test.ts` — A26 holds a changed E66 quantity for the same identity and retains both hashes
- Teknisk kontroll — Utgå från samma intag och neka obehörig rättelse innan godkänd revision. Läs båda versionerna och kräv en enda aktuell mängd i underlag och utkast efter omtag.
- Verksamhetsbevis — Se avgörande prov. Kontrollera bolag, behörighet, källa och tid i aktuell miljö.
- Föreslaget regressionstest — Utgå från samma intag och neka obehörig rättelse innan godkänd revision. Läs båda versionerna och kräv en enda aktuell mängd i underlag och utkast efter omtag.
- Sökvägar — scripts/invoice-chain-native.test.ts:328; scripts/invoice-chain-native.test.ts:348; lib/ediel/inbound/receptions.ts:95

## 230 · PROV.A27 · Produktionsbevis

- Källa `r443/fallprov.jsonl:27`
- Delvis styrkt — Vid avtalsfristen ger okänd leverans osäkert läge medan saknad eller sen leverans ger prövning utan sändrätt. Föreskriven kanal prövas separat.
- **Återstår** — Bind försök 1 till sparad kontakt, bevakning och återkallelseprövning. Kontrollera oförändrat original och ingen ny köpost.
- Kodspår — lib/ediel/sla/ackFollowUp.ts:159; lib/ediel/outbox/sendOutboxItem.ts:437; __tests__/ediel-r443-ack-follow-up.test.ts:139
- Prov `__tests__/ediel-r443-ack-follow-up.test.ts` — KQ16 checks the actual agreement deadline independently of KQ13 and the internal clock

## 231 · PROV.A28 · Extern källa eller part

- Källa `r443/fallprov.jsonl:28`
- Delvis styrkt — K05 ger 28 december efter tillgänglighet 23 december 2026. En kalenderdag ger 24 december. Utan kalender blir det utredning. Systerprov nekar annat bolag datum.
- **Återstår** — Visa i ordinarie flöde att rätt källas vardagsdefinition används och att separata avtalsfrister förblir oförändrade. Faktisk tillgänglighet hör till M04.
- Kodspår — lib/ediel/operations/meteringDeadlines.ts:128; lib/ediel/operations/meteringDeadlines.ts:152
- Prov `__tests__/ediel-r443-scenarios-166.test.ts` — A28 skips Christmas Eve for K05 without changing calendar days or assuming another calendar

## 232 · PROV.A29 · Kod och integrationsprov

- Källa `r443/fallprov.jsonl:29`
- Delvis styrkt — A29. Mätvärdestabellen visar en konstruerad rad den 1 juli 2027 kl. 11 +0100 som 12 i Stockholm och perioden som 11.45–12.15 med ursprungliga datetime-värden. Separat grönt A29-prov bekräftar 10 UTC utan dubbel omräkning.
- **Återstår** — Oberoende rapportkälla och ordinarie åtkomst. Återläsning av rapporttid i vy och export.
- Kodspår — app/admin/metering/_components (MeteringValuesTable) + isolerat urval av schema
- Prov `__tests__/ediel-r443-metering-stockholm-view.test.ts` — PROV.A29 renders readings and periods in Stockholm while preserving original offsets on 2027-07-01
- Teknisk kontroll — Bind rapporttiden till en styrkt källa och kör hela lagringskedjan med ordinarie åtkomstregler, triggers och rapportvy.
- Verksamhetsbevis — Separat faktiskt rapportögonblick med källa. Mottagningstid, DTM+597 och skapelsetid är inga ersättningar.
- Föreslaget regressionstest — Utöka ediel-r443-july-metering.test.ts:21,45–65 med lagring och verklig återläsning i stället för syntetisk vyrad. Vid båda rapporttiderna ska 09.45–10.00 UTC återges som 11.45–12.00 i Stockholm den 1 juli 2027 och rapporttidens differens vara 0 respektive 420 sekunder.
- Sökvägar — app/admin/metering/_components (MeteringValuesTable) + isolerat urval av schema

## 235 · R02 · Produktionsbevis

- Källa `r443/nya_prov.jsonl:2`
- Styrkt inom provets ram — För avtalslut 30 juni 2027 ingår 1 april och 1 maj. 31 mars och 2 maj ligger utanför. Hela det rena beräkningsexemplet är prövat.
- **Återstår** — Verifiera tillämplighet, faktisk ärendekoppling, sändsätt och leveranskvitto separat. Datumprovet intygar inget utskick.
- Kodspår — lib/customer-legal/contractEndNotices.ts:75; lib/customer-legal/contractEndNotices.ts:80; __tests__/ediel-r443-messages-166.test.ts:14
- Prov `__tests__/ediel-r443-messages-166.test.ts` — nya_prov R02 observes both inclusive boundaries before the June contract expires

## 237 · R04 · Kod och integrationsprov

- Källa `r443/nya_prov.jsonl:4`
- Styrkt inom provets ram — R04. Avtalsprövningen matchar ALFA:s energi med AV01 och håller båda maxeffekttyperna utan eget AV10 eller med BETA:s tillägg. Eget AV10 ger träff. Separata gröna processorprov i båda IDE-ordningarna lagrar via simulerad port endast energi och håller faktureringen.
- **Återstår** — Koppla verkliga E66-uppgifter och giltiga AV10-villkor till rätt part och punkt, även DGI med behörighet. Återläs båda serierna i beständig kö vid omtag och operatörsbeslut. Privat SQL-förslag är inte installerat.
- Kodspår — f45f292f5, lib/ediel/operationalBridge.ts + lib/ediel/utilts/consumptionSinks.ts
- Prov `__tests__/ediel-r443-messages-166.test.ts` — nya_prov R04 separates ALFA energy from both E66 peak types and requires their own terms
- Teknisk kontroll — Verifiera verkliga AV10-avtal per part och anläggning samt beständig kö, omtag och operatörens beslut med båda serierna i samma databas. Verifiera att annat bolags avtal inte används.
- Verksamhetsbevis — Styrkt energiserie och avtal för ALFA. Ingen extern bekräftelse behövs för att prova saknat eller främmande tillägg.
- Föreslaget regressionstest — Utöka scripts/ediel-utilts-consumption-native.test.ts:1608,1720–1756 med ALFA utan eget tillägg och med endast BETA:s tillägg. Läs tillbaka båda IDE, kontrollera oförändrade kvittensutkast och exakt en energipost efter omtag. Separata avtalsprov finns i ediel-r443-messages-166.test.ts:21,105.
- Sökvägar — f45f292f5, lib/ediel/operationalBridge.ts + lib/ediel/utilts/consumptionSinks.ts

## 244 · R11 · Kod och integrationsprov

- Källa `r443/nya_prov.jsonl:11`
- Styrkt inom provets ram — R11. Med simulerade strukturuppslag matchar Z31 månadsavtalet medan Z32 utan dygnsvillkor hålls. I båda ordningarna pekar varningen ut rätt IDE och båda behåller CONTRL- och APERAK-krav.
- **Återstår** — Följ verkliga registeruppslag, giltigt AV11 och daterat F254 per punkt genom samma mottagning. Kontrollera lagrad varning i rätt bolags vy och faktiska kvittensposter i kön.
- Kodspår — lib/ediel/flows/utiltsInboundPolicyProcessor.ts:211; lib/ediel/operations/s02SettlementReview.ts:37; app/admin/ediel/messages/[id]/page.tsx:922; f59352048:lib/ediel/operations/s02SwitchWarning.ts:52
- Prov `__tests__/ediel-r443-s02-settlement.test.ts` — R11 separates monthly and daily points, own first true
- Teknisk kontroll — Pröva hela den verkliga avtalskedjan och F254, inklusive fel vid registerläsning. Ett tomt uppslag styrker inte att avtal saknas.
- Verksamhetsbevis — Styrkt F254 och aktuella villkor per nät, punkt, produkt och period. Saknat dygnstillägg prövas lokalt.
- Föreslaget regressionstest — Prova båda ordningarna med verkligt avtalsuppslag, lagring och läsning utan valideringshändelse. Äldre rapporter får inte skapa nya avtalsuppmaningar.
- Sökvägar — nya_prov.jsonl:11 | lib/ediel/operations/reviewReferredS02.ts:173,194 | lib/ediel/operations/s02SettlementReview.ts:37,44 | lib/ediel/flows/utiltsInboundPolicyProcessor.ts:211,224,263 | app/admin/ediel/messages/[id]/page.tsx:922 | 8befbb1af:lib/ediel/operations/s02SwitchWarning.ts:46,52 | #1592 de9968460

## 246 · R13 · Produktionsbevis

- Källa `r443/nya_prov.jsonl:13`
- Delvis styrkt — Utgående Z14VH-validering och byggare avvisar saknat eget slut för F321 mot oberoende deklaration utan att ändra underlaget.
- **Återstår** — Knyt tidigare inkommande native-prov till aktuell källa eller förnya det. Styrk CONTRL, negativ korrelerad APERAK och oförändrade tillstånd och historik vid omtag i drift.
- Kodspår — scripts/ediel-at-z14vh-z15v-esco-native.test.ts:537; scripts/ediel-at-z14vh-z15v-esco-native.test.ts:549
- Prov `__tests__/ediel-at-z14vh-esco-profile.test.ts` — Z14VH bounded historical profile and independent prior request refuses a 'missing' bounded end against the independent historical declaration

## 247 · R14 · Produktionsbevis

- Källa `r443/nya_prov.jsonl:14`
- Delvis styrkt — F302 202404032345 i Z13S S19 kräver utredning. Grannfallen runt treårsgränsen och händelsedagen bevarar begärt datum, verifikation och KQ7 utan ny felkod.
- **Återstår** — Verifiera i ordinarie DGI-flöde att frågan registreras och omprövas utan automatisk sändning eller lånad VH-gräns.
- Kodspår — lib/ediel/rulebook/applicationReview.ts:40; lib/ediel/rulebook/applicationReview.ts:51; __tests__/ediel-r443-application-review.test.ts:23
- Prov `__tests__/ediel-r443-application-review.test.ts` — nya_prov R14 Sak.S07 reviews Z13S F302 202404032345 without importing the VH limit

## 249 · R16 · Extern källa eller part

- Källa `r443/nya_prov.jsonl:16`
- Delvis styrkt — Z01 med CONN-timeout ger ett sändförsök och osäker leverans. Gammal arbetare och återanvänd referens stoppas. Ny referens når simulerad RPC utan ändring av originalet.
- **Återstår** — Styrk kontakt med nätet, eventuellt medgivande, nytt underlag, beständig förnyelse och separat svarstid.
- Kodspår — lib/ediel/outbox/sendOutboxItem.ts:437; lib/ediel/outbox/requeueOutbound.ts:67; lib/ediel/outbox/requeueOutbound.ts:78
- Prov `__tests__/ediel-r443-r16-retry.test.ts` — R16 'PRODAT' 'Z01' timeout at 'CONN' holds the original, a stale worker cannot replay and manual renewal requires fresh references

## 251 · R18 · Produktionsbevis

- Källa `r443/nya_prov.jsonl:18`
- Delvis styrkt — Två sammanhängande normaltidskvartar sparas och omspelning ger fortsatt två värden. Registrering 01.30 UTC och mottagning 01.47 UTC hålls skilda från separat tillförd rapporttid.
- **Återstår** — Spara och återläs verklig rapporttid med verifierbar bolags- och transaktionskoppling. Rapportbeviset tillfördes syntetiskt.
- Kodspår — __tests__/ediel-r443-r18-spring.test.ts:145; __tests__/ediel-r443-r18-spring.test.ts:159; lib/ediel/operations/messages166.ts:59
- Prov `__tests__/ediel-r443-r18-spring.test.ts` — R18 spring E66 SQL persistence stores adjacent fixed-market-time spring quarters and separates registration and receipt from independent report evidence

## 252 · R19 · Produktionsbevis

- Källa `r443/nya_prov.jsonl:19`
- Delvis styrkt — Ordinarie juliflytt med båda avtalen och anmälan bedöms som Z03LK. Saknad anmälan leder till granskning och saknat leveransavtal ger inget meddelandeval.
- **Återstår** — Verifiera i köflödet att båda avtalen, leverantörens anmälan och kundskyddet styr beslutet och att Z04A uteblir.
- Kodspår — lib/ediel/flows/prodatSwitch.ts:63; lib/ediel/flows/prodatSwitch.ts:150; lib/ediel/prodat/customerIdentity.ts:131; __tests__/ediel-prodat-register-compat-outbound.test.ts:128; lib/ediel/operations/transitions166.ts:20
- Prov `__tests__/ediel-r443-messages-166.test.ts` — nya_prov R19 ordinary July move requires contracts and supplier notification instead of Z04A

## 253 · R20 · Kod och integrationsprov

- Källa `r443/nya_prov.jsonl:20`
- Delvis styrkt — Det kopplade R10-provet visar R20:s beslutsregel. Lördag 2 januari 2027 kl. 23.50 med okänd kanal ger omedelbar handläggning samma datum utan sändrätt eller Z08H. Styrkt kanal ger endast bevakning.
- **Återstår** — Bind styrkt egen uppsägning vid DDQ till rätt avtal och uttagspunkt. Skilj faktisk tid från registrering och avslut. Säkerställ omedelbart ansvar vid okänd kanal samt faktisk anmälan och kvitto från systemansvarig. Visa att beslutet skapar en omedelbar beständig eskalering för rätt bolag och uppsägning i ordinarie flöde. Kontrollera att uppgiften förblir öppen utan kvitto och aldrig automatiskt markeras skickad.
- Kodspår — lib/ediel/operations/switchDeadlines.ts:306; app/admin/operations/lagkrav/actions.ts:72; lib/customer-contracts/terminationGridNotice.ts:85
- Prov `__tests__/ediel-r443-messages-166.test.ts` — prov_r44_3 R10 escalates at 23.50 on the same Saturday without choosing Z08H
- Teknisk kontroll — Visa rätt systemansvarig och kanalstatus i lagkravsvyn. Separera omedelbar eskalering från registrerat leveransbevis. Kontrollera servervägen före slutförande och hindra automatisk status eller Z08H.
- Verksamhetsbevis — Från behörig part krävs bekräftad kanal och ett spårbart leveransbevis med mottagare. Ingen generell Z-kod är verifierad.
- Föreslaget regressionstest — Skapa uppgift för oklar kanal och försök avsluta med bara intern köreferens. Kontrollera öppen eskalering och ingen sändning. Upprepa från annat bolag och kräv avslag.
- Sökvägar — nya_prov.jsonl:20 | svar_r44_3.jsonl:7 | app/admin/operations/lagkrav/page.tsx:60,73 | app/admin/operations/lagkrav/actions.ts:72 | supabase/schema.sql:84315,84333 | #1595 383a2c9bb

## 256 · G03 · Kod och integrationsprov

- Källa `r443/prov_r44_2.jsonl:3`
- Delvis styrkt — När bolag B begär export för A:s rätt och serie anropas köfunktionen för B. Det simulerade avslaget ger 403 utan jobb-id eller köpost. Kontrollfallet för A ger 202. Detta gäller mottagarexport.
- **Återstår** — Pröva Gridex egen DGI-läsning med faktisk rätt för rätt punkt, ändamål och intervall. Neka efter utgång eller återkallelse och hindra ALFA utan egen rätt från att få uppgifter via gemensam inkorg eller export.
- Kodspår — lib/ediel/services/beneficiaryExport.ts:22, supabase/schema.sql:27936,167367
- Prov `__tests__/two-tenant-p3-ediel-beneficiary-export.test.ts` — EDI-08 beneficiary export queue against company A grant/series denies an admin of company B, binds the queue RPC to company B and queues nothing
- Teknisk kontroll — Bygg separat P3-prövning för egen DGI utan självgrant. Återanvänd verifierad källroll, Z13/Z14, aktuell permission och site, rätt kund, produkt, ändamål, användare och fält. Tillämpa vid lagring, positiv kvittens, läsning och omtag. Läs start inklusive och slut exklusive, återkalla och neka ALFA även via delad inkorg, rapport, sökning och export. Behåll P4 separat.
- Verksamhetsbevis — Verifierat eget DGI-register, kundavtal, rättsligt ändamål, ansökan och godkännande måste styrkas självständigt. Råfilsinnehav eller en annans uppdrag räcker inte.
- Föreslaget regressionstest — Se förslag till kod och prov samt detalj på bladet Radgranskning 917.
- Sökvägar — __tests__/ediel-r443-g03-beneficiary.test.ts:167,187 | supabase/schema.sql:19342,19743,27936,51338,53369,65854,167367,176081 | r443/ombudsmodell.jsonl:3,4 | r443/atkomst.jsonl:9

## 258 · G05 · Produktionsbevis

- Källa `r443/prov_r44_2.jsonl:5`
- Styrkt inom provets ram — Signerad fullmakt utan kundgodkännande ger 403 utan exportjobb. Efter simulerat godkännande fungerar export. Återkallad rätt stoppar köat jobb, läsning av tidigare resultat och ny beställning.
- **Återstår** — Förnya aktuell native-koppling för separat publicerad rätt och verifiera verkligt uppdrag, kundbeslut och bolagsbehörighet. Identiteter och godkännande simulerades.
- Kodspår — lib/ediel/services/beneficiaryExport.ts:36,56
- Prov `__tests__/ediel-r443-g05-revocation.test.ts` — G05 a signed POA permits no export while the customer decision is pending, even with an active grant

## 270 · G17 · Extern källa eller part

- Källa `r443/prov_r44_2.jsonl:17`
- Delvis styrkt — V32 ligger utanför före april eller utan deltagande. Utan rapport bevakas ärendet. DGI med S19, kvart och båda E2SE7A-versionerna observeras. Fel roll, version, punktfunktion eller miljö hålls.
- **Återstår** — Knyt individuellt ändringsprov för deltagaren och båda formaten till faktisk aktiveringsspärr. Observerat testunderlag ger inte i sig aktivering.
- Kodspår — lib/ediel/operations/agreements166.ts:90
- Prov `__tests__/ediel-r443-agreements-166.test.ts` — V32 scopes April sharing test evidence to participant, DGI process, point and both versions

## 272 · G19 · Produktionsbevis

- Källa `r443/prov_r44_2.jsonl:19`
- Delvis styrkt — När områdeslänk saknas väljs skyndsam manuell prövning utan leverantör eller marknadsmeddelande. Separata fall täcker motstridiga publiceringar och enbart F260.
- **Återstår** — Visa sparat skyndsamt ärende efter 1 juli 2027 och ny prövning mot periodriktig områdeskoppling och publicering.
- Kodspår — lib/ediel/rulebook/lastResort.ts:152–164
- Prov `__tests__/ediel-r443-last-flow.test.ts` — G19 R23 ambiguous or absent evidence 0: urgent manual review

## 275 · G22 · Produktionsbevis

- Källa `r443/prov_r44_2.jsonl:22`
- Delvis styrkt — Samma räknarprov som rad 177 visar avgränsad statistik för valt bolag utan prisfält. Det anropar ingen export.
- **Återstår** — Kontrollera rapport och båda exportformaten mot ordinarie roller och underbolag. Uteslut pris, kostnad och främmande bolags uppgifter.
- Kodspår — lib/analytics/activityScope.ts, activityReport.ts, activityExport.ts, activityMetrics.ts. G22 i verifieringspaketet.
- Prov `__tests__/ediel-r443-network-costs.test.ts` — NK09 G22 returns only approved statistics for the selected supplier

## 277 · G24 · Produktionsbevis

- Källa `r443/prov_r44_2.jsonl:24`
- Delvis styrkt — Dokumenterad kontroll för B.Q22, P27 och Z03LK blir klar för granskning. Fel profil, regel, giltighet, tid eller saknad källa, utgåva eller kontroll stoppar.
- **Återstår** — Verifiera att underlaget lagras före verklig profiländring, att brister stoppar ändring och att andra profiler förblir orörda.
- Kodspår — lib/ediel/operations/transitions166.ts:96
- Prov `__tests__/ediel-r443-transitions-166.test.ts` — G24 binds a new manual control to one documented rule edition and profile before review

## 280 · R03 · Produktionsbevis

- Källa `r443/prov_r44_3.jsonl:3`
- Delvis styrkt — Tidigare F302 i Z13S S19 sparas i prövningsresultatet med verifikation och ursprunglig KQ7 kl. 08.30 UTC. Frågan utreds utan automatisk extern kod.
- **Återstår** — Följ önskat datum och verifikation till sparat ärende med ansvarig, bibehållen frist och spärr mot automatisk datumändring eller sändning.
- Kodspår — lib/ediel/rulebook/applicationReview.ts:51–59
- Prov `__tests__/ediel-r443-application-review.test.ts` — R03 Sak.S07 preserves the earlier F302, subtype, verification and original KQ7

## 286 · R09 · Extern källa eller part

- Källa `r443/prov_r44_3.jsonl:9`
- Delvis styrkt — Producentfullmakt utan DGI ger manuell prövning för start. Z13 stoppas före reservation och utskick trots positiv simulerad källa. Systerprov gör motsvarande för Z18.
- **Återstår** — Styrk juridisk part, mandat, inmatningspunkt, nätets process och beständig bevakning av start och avslut.
- Kodspår — lib/ediel/rulebook/applicationReview.ts:68, lib/ediel/flows/prodatServicePermission.ts:99
- Prov `__tests__/ediel-sc-003-provider-legal-dgi.test.ts` — R09 B.Q20 producer mandate without a DGI role keeps Z13 under review and rejects the same legal actor without DGI before intent

## 287 · R10 · Kod och integrationsprov

- Källa `r443/prov_r44_3.jsonl:10`
- Delvis styrkt — Det kopplade provet kontrollerar anropet till en simulerad uppgiftsfunktion. En händelse före svensk midnatt registrerad efter midnatt får intern frist vid registreringsdagens slut för rätt bolag och avtal. Separat R10-prov håller okänd kanal lördag 23.50.
- **Återstår** — Bind styrkt egen uppsägning vid DDQ till rätt avtal och uttagspunkt. Skilj faktisk tid från registrering och avslut. Säkerställ omedelbart ansvar vid okänd kanal samt faktisk anmälan och kvitto från systemansvarig. Styrk faktisk leverantörsuppsägning i uttagspunkt lördag 2 januari 2027 kl. 23.50, omedelbar eskalering och leverans till rätt systemansvarig före midnatt. Jämför verkliga kvittotider med händelsedagen även vid senare registrering. Ingen rutinmässig Z08H.
- Kodspår — lib/customer-contracts/db.ts:1349, lib/ediel/operations/switchDeadlines.ts:256
- Prov `__tests__/contract-operational-dates.test.ts` — actual notice application port with a scoped query and mocked RPC boundary keeps the OPS registration deadline for notice 2026-12-31T22:59:59Z registered at 2026-12-31T23:00:01Z
- Teknisk kontroll — Pröva leverans mot verifierad uppsägningstid och samma svenska kalenderdag. Tillåt senare registrering av styrkt kvitto utan att skriva om fristen. Registrera sena bevis som sena och håll oklar kanal eskalerad även på helg.
- Verksamhetsbevis — Verkligt meddelande med tid, mottagare och bekräftad väg till rätt systemansvarig lördagen den 2 januari.
- Föreslaget regressionstest — Uppsägning 2027-01-02 kl. 23.50 svensk tid. Registrera efter midnatt. Jämför styrkt anmälan 23.59 med 00.00 nästa dag och fel mottagare. Bara den första kan vara punktlig. Separat kontroll att ingen Z08H skapas.
- Sökvägar — prov_r44_3.jsonl:10 | svar_r44_3.jsonl:7 | supabase/schema.sql:84329,129641 | __tests__/contract-operational-dates.test.ts:280 | #1595 383a2c9bb

## 288 · R11 · Produktionsbevis

- Källa `r443/prov_r44_3.jsonl:11`
- Delvis styrkt — Inmatningsanmälan enligt 26 eller 27 § ger manuell övertagandeprövning med balansdag och producent som mottagare. Ingen PRODAT-kod väljs.
- **Återstår** — Verifiera verklig operatör och producent, genomfört övertagande och tidsatt informationsuppgift med dokumenterad manuell väg.
- Kodspår — lib/ediel/rulebook/lastResort.ts:184–191
- Prov `__tests__/ediel-r443-last-resort.test.ts` — R11 B.INM never infers a PRODAT code for injection after actual notification

## 290 · R13 · Extern källa eller part

- Källa `r443/prov_r44_3.jsonl:13`
- Delvis styrkt — Registret kräver inkommande Z14N och positiv CONTRL i både AGT E6 och TG 8.1.2. APERAK förväntas negativ i E6 och positiv i 8.1.2.
- **Återstår** — Verifiera att respektive körning använder rätt definition och bind verkliga korrelerade kvittenser och resultat till båda fallen.
- Kodspår — lib/ediel/testing/tgtRegistry.part-4.ts:13, __tests__/ediel-r443-messages-166.test.ts:92
- Prov `__tests__/ediel-r443-messages-166.test.ts` — prov_r44_3 R13 keeps AGT E6 negative and TG 8.1.2 positive on the same incoming Z14N

## 292 · R15 · Kod och integrationsprov

- Källa `r443/prov_r44_3.jsonl:15`
- Styrkt inom provets ram — R15. Vid tolkad Z13V och Z14V tillåter T.05 fortsatt prövning av senare F302 när separat tillförd nätavtalsstart styrker datumet. Saknat, avvikande eller felbundet underlag ger utredning utan extern kod. F321 hålls separat.
- **Återstår** — Kör mottagning med verkligt hämtad start för rätt punkt, part, bolag och referens. Kontrollera omprövning, F321 och K02 genom ordinarie databasport efter installation av steg 28. Uppgraderingsprov styrker inte drift.
- Kodspår — lib/ediel/rulebook/applicationReview.ts:61–66, __tests__/ediel-r443-r15-z13v-z14v.test.ts:72
- Prov `__tests__/ediel-r443-r15-z13v-z14v.test.ts` — R15 checks the parsed Z14V F302 against the original Z13V and independently supplied contract for the resolved point
- Teknisk kontroll — Före första skrivning i apply_permission_group_v1, även vid validering, matcha original och LI mot origins, bevarat request_timing_receipts och aktuell oberoende verifierad dso_contract för rätt uppdrag och punkt. Vid ändrat eller tvetydigt underlag krävs handläggning. Kör lika start, därefter senare styrkt start och ostyrkt eller annan punkt. Pröva F321 separat utan automatisk negativ kvittens.
- Verksamhetsbevis — Det ursprungliga datumbeviset kan inte förklara ett senare ändrat nätavtal. Det behövs aktuell punktbunden källa för senare datum. Bevara första beviset och ersätt det aldrig med Z14, inflytt eller leveransstart.
- Föreslaget regressionstest — Se förslag till kod och prov samt detalj på bladet Radgranskning 917.
- Sökvägar — supabase/schema.sql:40146,40185,40192,40202,48417,48435,63280,63289,157660,157680 | scripts/ediel-ten-09-resolve-timing-sql-regression.mjs:26 | lib/ediel/rulebook/applicationReview.ts:61

## 295 · R18 · Produktionsbevis

- Källa `r443/prov_r44_3.jsonl:18`
- Delvis styrkt — Två datum i båda ordningarna ger utredning av datumfrågan hos mätvärdesansvarig med ursprunglig KQ9 kl. 08.30 UTC. Ett entydigt datum går vidare.
- **Återstår** — Knyt två Z04-källor till bolagets S02, pröva avklippt läsning och omtag och verifiera synlig omedelbar uppgift med oförändrad frist och kvittenser.
- Kodspår — lib/ediel/operations/s02SwitchDates.ts:27,56,73, lib/ediel/operations/reviewReferredS02.ts:106–109, f59352048 lib/ediel/flows/utiltsInboundPolicyProcessor.ts:218–260, lib/ediel/sources/datedSourceMeasurements.ts:19
- Prov `__tests__/ediel-r443-application-review.test.ts` — R18 T.08 multiple dates always hold only the date question under the original KQ9

## 296 · R19 · Kod och integrationsprov

- Källa `r443/prov_r44_3.jsonl:19`
- Delvis styrkt — R19. Hjälpfunktionen skapar NAD+UD med syntetiskt nät-id, tom 1131 och 3055=89 för Z03L. Fel nät, kund, bolag, ostyrkt eller för långt id och otillåtet alternativ nekas. Trots namnet granskar det mappade provet ingen logg.
- **Återstår** — Styrk nätbindning, behörig registrering och rätt att använda alternativet i ordinarie Z03L. Pröva två nät, återkallelse före transport och avsaknad av id i allmän logg för hela flödet.
- Kodspår — lib/ediel/prodat/customerIdentity.ts:131–133, lib/ediel/transport/index.part-2.ts:292–301, lib/ediel/operations/messages166.ts:72, cd1ae8dc1 lib/cis/db-shared.ts:118–131
- Prov `__tests__/ediel-r443-messages-166.test.ts` — prov_r44_3 R19 selects proven network F227 without 1131 and emits no identifier in review data
- Teknisk kontroll — Kör Z03L utan ordinarie id med verifierat alternativ för nät A. Kontrollera F227, 3055=89 och utelämnat 1131 i färdigt meddelande. Byt nät eller återkalla före transport och kräv stopp utan id i loggar.
- Verksamhetsbevis — Se avgörande prov. Kontrollera bolag, behörighet, källa och tid i aktuell miljö.
- Föreslaget regressionstest — Kör Z03L utan ordinarie id med verifierat alternativ för nät A. Kontrollera F227, 3055=89 och utelämnat 1131 i färdigt meddelande. Byt nät eller återkalla före transport och kräv stopp utan id i loggar.
- Sökvägar — lib/ediel/prodat/customerIdentity.ts:131–133, lib/ediel/transport/index.part-2.ts:292–301, lib/ediel/operations/messages166.ts:72, cd1ae8dc1 lib/cis/db-shared.ts:118–131

## 298 · R21 · Kod och integrationsprov

- Källa `r443/prov_r44_3.jsonl:21`
- Delvis styrkt — Separata underlag för S17 och S19 vid svensk midnatt godtas enbart för fortsatt kontroll. Korsade referenser, avtal, parter och perioder stoppas. Förberedda meddelanden får olika könycklar. I ordinarie Z13-flöde med simulerad lagring återköas inte skickat marsoriginal. En ny ej godkänd upprepning hålls till 21 april. S godtas inte som VH.
- **Återstår** — Styrk två tillåtna nya delningsfrågor 31 mars och 1 april 2027 utan att kringgå 21-dagarsregeln. Verifiera faktiskt profilval, F223, F226, parter och perioder i varsin beständig köpost. S19 saknar operativ väg.
- Kodspår — lib/ediel/energySharing/profileReview.ts:45,79
- Prov `__tests__/ediel-r443-r21.test.ts` — R21 checks both Stockholm editions, separate F226, parties and periods without granting transport
- Teknisk kontroll — Koppla två självständigt berättigade frågor via D43.1 till versionsval, ursprungsbindning och kö. Välj S17 respektive S19 uttryckligen. Bevara spärr mot för tidig upprepning av ej godkänd Z13 och automatiskt återutskick.
- Verksamhetsbevis — Styrkt DGI-roll, deltagande, provresultat, ändamål, kvart, punkt och tidsperiod för respektive fråga.
- Föreslaget regressionstest — Utöka ediel-r443-r21.test.ts:38,55. Följ två tillåtna nya frågor 21.59.59 och 22.00 UTC den 31 mars 2027 genom verklig förberedelse. Läs EDIFACT och kö för F223, F226, juridiska parter och period. Marsfrågan ska förbli orörd. Testa väntande ej godkänd marsfråga separat.
- Sökvägar — prov_r44_3.jsonl:21 | lib/ediel/flows/prodatServicePermission.ts:46,55 | lib/ediel/services/administration.ts:14 | lib/ediel/intent/renderers/servicePermission.ts:59 | supabase/schema.sql:27941,48119 | lib/ediel/flows/shared.ts:282

## 300 · R23 · Extern källa eller part

- Källa `r443/prov_r44_3.jsonl:23`
- Delvis styrkt — Enbart F260, saknad publicering, olika områden eller överlappande uppdrag ger skyndsam granskning utan leverantörsval eller marknadsmeddelande.
- **Återstår** — Styrk historisk publicering, giltighet, behörig utgivare och beständig skyndsam handläggning med ett enda ärende vid omtag.
- Kodspår — lib/ediel/rulebook/lastResort.ts:152–164
- Prov `__tests__/ediel-r443-last-resort.test.ts` — G19/R23 F260 alone or concurrent appointments never select a supplier

## 301 · R24 · Produktionsbevis

- Källa `r443/prov_r44_3.jsonl:24`
- Delvis styrkt — Samma fall som rad 228 skiljer vid exakt 100 000 kWh mängdvillkoret i 12 kap. 4 § och valvillkoret i 11 kap. 30 § från prövning av övertagande.
- **Återstår** — Verifiera separat beslut enligt 11 kap. 28 § mot styrkt prognos och sparad anmälan vid, under och över gränsen.
- Kodspår — app/admin/ediel/regulated-supply/LastResortGuide.tsx:23, lib/ediel/rulebook/lastResort.ts:102
- Prov `__tests__/ediel-r443-last-resort.test.ts` — A25/R24: 100000 affects 12:4 and the 11:30 quantity check only

## 302 · R25 · Extern källa eller part

- Källa `r443/prov_r44_3.jsonl:25`
- Delvis styrkt — Vid svensk midnatt 7 januari 2027 växlar nominell PRODAT-löptid från fem till två år. Angivet giltighetsslut bevaras. Fel objekt, obestyrkt källa och ogiltigt intervall avvisas.
- **Återstår** — Verifiera utfärdandetid och signerad giltighet från faktiska certifikat på båda sidor om gränsen. Integrera kontrollen utan retroaktiv förkortning.
- Kodspår — lib/ediel/operations/messages166.ts:87
- Prov `__tests__/ediel-r443-messages-166.test.ts` — prov_r44_3 R25 distinguishes issue date from signed lifetime and never shortens a prior PRODAT certificate
