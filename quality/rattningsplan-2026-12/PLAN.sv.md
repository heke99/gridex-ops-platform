# Rättningsplan Gridex Ops, 31 december 2026

Samlar tre underlag: simuleringens 50 fynd, ägarens underlag (117 arbetspunkter, 689 källfall) och Codex överlämning. Inga kunduppgifter eller hemligheter finns här. Planen ger inget godkännande för utskick, fakturor eller beslut som är ägarens.

## Kontrollerat läge kl. 11.05 svensk tid

| Del | Läge |
|---|---|
| main | `afa164973`, med #1648–#1652. Huvudgrenens kontroller pågår, inga röda hittills |
| Produktion | Oförändrad på `699dced02`. Bolaget spärrat, tom kö. Noll kunder, avtal, mätpunkter och fakturor i bolaget |
| Staging, databas | 9 av 29 migreringar inlagda (79240–79248). Nästa är 79249. Appen ligger efter databasen |
| Testflöden | `full-e2e.yml` och `browser-quality-e2e.yml` är avstängda och måste slås på igen |
| #1653, mottagarcertifikat | Utkast, 4 röda: databastyper och migreringskontroll, uppgraderingsprov samt enhetsprov (20 fall) |
| #1647, paket A | Grön på gammal bas men krockar nu med main i 7 filer. Måste byggas om |

Inga riktiga kunder väntar på faktura. Årsskiftet kräver därför ingen särskild fakturakontroll för bolaget.

## Hur underlagen ska läsas

- De 689 källfallen är inte 689 fel. 8 kvarstår i omprov, 13 är delvis rättade, 8 är villkorade, 1 kräver beslut, 115 behöver omprov och 462 är historik. Historik blir aldrig kodändring förrän ett prov visar felet på dagens kod.
- Samma grundorsak rättas en gång, även om den finns i flera underlag.

| Samma ämne i flera underlag | Rättas i |
|---|---|
| SIM-25, B01, B02, B03, #1629 och ångerbeslutet | Paket A |
| SIM-03, SIM-04, E01, E05, E06 | Paket M |
| SIM-65, SIM-28, E03, F03 | Paket H och K |
| SIM-22, SIM-23, Q01, U03, U06: listor som tappar rader | Paket V, ett gemensamt mönster |
| SIM-07, F01, F02 | Paket F |
| #1628–#1632 och #1634 | Jämförs mot paket A och stängs först när täckningen är visad |

### Rättelser av underlagen

- **SIM-01** är kontrollerat i koden: nätägaren hämtas från vår egen anläggning och jämförs med sig själv.
- **SIM-09** har två olika facit i simuleringens rapporter. Enligt kravspecen EL-27 betyder saknat fält 259 att inga mätarställningar kommer. Då ska ett Z04 utan 214, 218 och 259 få **positivt** svar. Finns 259 men saknas 214 eller 218 ska svaret bli negativt. Kontrolleras mot originaltexten före ändring.
- **SIM-31**: kravspecen UTL-06 nämner kvartsvärden och månadsavräknade värden. MV-H02 anger högst tre decimaler för enskilda värden. Kontrolleras mot originaltexten före ändring.
- **SIM-12**: automatiskt svar införs bara där reglerna ger ett entydigt svar. Övriga fall förblir ärenden.
- **Fakturaexemplet 571 kr** i facit var fel. 546,75 kr är rätt, eftersom bolaget inte tar ut någon fakturaavgift.

## Beslut som gäller

- Ånger stoppar bytet i alla kanaler, även ett byte som ligger i kö. Är bytet redan skickat får handläggaren ett brådskande ärende om återtag.
- Inga tekniska koder på knappar, rubriker, uppgifter eller felmeddelanden för leverantörens personal. Koderna får bara finnas i en hopfälld teknisk detaljvy för superadmin.
- Första riktiga bytet skickas efter ägarens ja, därefter automatiskt.

## Vanliga ord i stället för koder

| I dag | Nytt |
|---|---|
| Förbered Z03, Skapa Z03-utkast | **Anmäl leverantörsbyte** eller **Anmäl inflyttning**, efter ärendets typ |
| Förbered Z09, Skapa Z09-utkast | **Skicka ändrade uppgifter** |
| Förbered Z05 | Tas bort ur leverantörens vy om granskningen bekräftar att beskedet kommer från nätägaren |
| Förbered UTILTS E73, Förbered E73 | **Begär mätvärden** |
| Begäran (Z13S) | **Begäran om energidelning** |
| Negativ APERAK, avvisad i Z02 | **Nätägaren nekade**, med orsaken i klartext |
| Sändningsväg för PRODAT/UTILTS saknas | **Kopplingen till nätägaren saknas** |
| Skapa TGT-svar för UTILTS | Endast i superadmins provvy |

Efter första bytet sker anmälan automatiskt. Knappen visas då bara när något behöver göras om. 95 filer har tekniska ord i synlig text, 47 av dem under Ediel-sidorna. Ett automatiskt prov ska stoppa nya tekniska ord i leverantörens vyer.

## Vem gör vad

| Ansvar | Samordnaren (den här chatten) | Simuleringschatten | Codex, senare |
|---|---|---|---|
| Huvudansvar | Release, #1653, paket A, F och V | Paket M, K och H, därefter omprov av allt | Paket S, delar av B och P |
| Miljö | GitHub, staging och produktion | Endast lokal påhittad miljö | Bestäms vid start |
| Får inte | Klicka ägarens beslut | Slå ihop, driftsätta eller nå riktig data | Röra filer som någon annan äger |

Regler för alla:
1. En fil har en ägare åt gången. Paketen är delade så att M, K och H inte rör filer som paket A ändrar.
2. Bara samordnaren delar ut migreringsnummer, slår ihop och driftsätter. Serien efter #1653 och paket A delas ut i block.
3. Schemafiler och databastyper skapas av det ordinarie exportflödet, sist i varje paket.
4. Varje rättning börjar med ett prov som visar felet och ett motprov som ska fungera.
5. Två oberoende granskare på exakt slutversion. De har inte skrivit ändringen.
6. Ett paket är en PR. En full kontrollomgång tar över en timme, så småändringar samlas.
7. Inga extra agenter utöver granskarna, om inte två delar verkligen kan göras samtidigt.

## Ordning

| Steg | Samordnaren | Simuleringschatten | Klart när |
|---|---|---|---|
| 1 | Slå på testflödena, lägg in de 20 återstående migreringarna i staging, kör kontroller, driftsätt #1648–#1652 | Paket M | Produktion har rätt version, tom kö och ren fellogg |
| 2 | Rätta #1653, driftsätt. **Ägarens tillfälle 1**: fil, register, utfärdare | Paket K, delen före första kund | Registerbeslut och utfärdare är sparade |
| 3 | Koppla certifikat och pröva alla nätägarvägar utan utskick. Bevisa att godkännandet inte skickar något. **Tillfälle 2**: bolaget | Paket H | Bolaget är godkänt och kön är tom |
| 4 | Paket A på ny bas, med ånger, fullmakt, startdag och knappar för byte. Därefter paket F | Kör om alla fall som M, K, H och A påverkar | Hela kedjan avtal till fakturautkast fungerar med påhittad kund |
| 5 | **Första riktiga bytet** för ägaren, efter separat ja | Bevakar i lokal kopia, inget i drift | Nätägaren har bekräftat |
| 6 | Paket V, sedan B | Bevisar eller stänger de 462 historiska källfallen, utan kodändring | Varje fall har dom och bevis |
| 7 | Paket P. Capway sist | Slutlig simulering av alla fall | Samlad slutrapport |
| Vid sidan av | | | Codex tar paket S när ägaren säger till |

### Måste vara i produktion före första riktiga bytet

SIM-01, SIM-02, SIM-03, SIM-04, SIM-06, SIM-08, SIM-09, SIM-10, SIM-11, SIM-13, SIM-25, SIM-28 steg 1, SIM-32, SIM-65 till rimlig tid, samt B01, B03, E01, M01, S02 och S03.

### Måste vara i produktion före första riktiga fakturan

SIM-07, SIM-21, SIM-27, F01, F02, F07, K01, K03 och Q01.

## Risker att hålla koll på

- Bolagsgodkännandet kan häva ett generellt sändlås. Det ska bevisas att inget då skickas.
- Registreringen av hela aktörsregistret hade som minst 0,56 sekunder kvar till tidsgränsen i ett lokalt prov. Mäts på staging före tillfälle 1.
- Stoppet vid ånger är inte bevisad för telefon, mejl och brev samtidigt med sändning.
- 53100 och 53200 saknar koppling. 44300, 52300, 44600 och 16405 saknar adress för leverantörsbyten.
- De tekniska reservationerna i #766 lämnas orörda. De hindrar inte arbetet.
- 50 tabeller och 211 databasfunktioner verkar oanvända. Inget tas bort utan kontroll i produktion.

## Beslut som behövs av ägaren

**Mätstopp och faktura (F01).** Förslag: bara den berörda kundens faktura stoppas när pris, ägare eller mätvärden är oklara. Övriga kunders fakturor fortsätter. Behövs först i paket F.

## Alla punkter per paket

Tabellerna är kontrollerade mot underlagen: 50 av 50 simuleringsfynd och 117 av 117 arbetspunkter finns med exakt en gång. För P1-kort med mest historik gäller att fallen först ska bevisas i steg 6.

### Paket R. Release och godkännande

Ansvarig: **Samordnaren**

| Arbetspunkt | Prio | Rubrik | Källfall |
|---|---|---|---|
| R02 | P1 | Verifiera databasskillnader och installationskedjan | 1 följ upp, 1 historik |
| R03 | P1 | Knyt slutproven till exakt den byggda versionen | 13 historik |
| T07 | P0 | Håll aktivering och första sändning åtskilda | 1 omprov, 5 historik |
| T08 | P0 | Byt aktör, BRP och väg utan att tappa fungerande läge | 1 omprov, 7 historik |
| T10 | P1 | Bekräfta certifikatbyte till slutligt resultat | 5 historik |

### Paket A. Paket A, nytt på ny bas: avtal, ånger, fullmakt, första bytet

Ansvarig: **Samordnaren**

| Simuleringen | Allvar | Fynd |
|---|---|---|
| SIM-25 | kritisk | Kunden ångrar sig på Mina sidor och får kvitto, men bytet sänds ändå |
| SIM-06 | hög | Knappen "sänd" saknar gränserna för startdag |
| SIM-15 | medel | Z18V går inte att sända i testmiljön |
| SIM-16 | medel | Orsaken i ett negativt APERAK visas inte för handläggaren |
| SIM-26 | medel | Ett nekat Z03 rättas genom att handläggaren skriver om EDIFACT-texten för hand |
| SIM-29 | medel | Nekat Z03 går inte att rätta om nätägaren skriver "Kund-id" med stort K i sin kvittens |

| Arbetspunkt | Prio | Rubrik | Källfall |
|---|---|---|---|
| R01 | P0 | Jämför Paket A en gång mot aktuell huvudgren | 1 följ upp |
| T11 | P0 | Avgränsa hela provkedjan till testdata | 6 historik |
| B01 | P0 | Använd en fastställd ångerfrist i alla kanaler | 2 delvis, 1 historik |
| B02 | P0 | Bevara beskedet på samma ångerkvitto | 1 delvis, 1 villkorad, 1 historik |
| B03 | P0 | Ångra endast det berörda avtalet | 1 delvis, 1 omprov, 3 historik |
| B04 | P1 | Lås bytesprocessen till rätt leverans | 2 omprov, 2 historik |
| B05 | P1 | Slutför leveransstart och bevaka uteblivna svar | 3 omprov, 5 historik |
| B06 | P1 | Säkra slutbesked och avtalsbundna frister | 1 omprov, 6 historik |
| S01 | P1 | Frys det underlag som kunden faktiskt godkänner | 1 delvis, 10 historik, 1 krav |
| S02 | P0 | Håll signeringslänk och kvitto återställbara | 2 omprov, 7 historik |
| S03 | P0 | Knyt varje godkännande till rätt person och text | 1 omprov, 13 historik |
| S04 | P1 | Styr startdatum och innehavare före anmälan | 1 historik, 1 skyddad |
| M01 | P0 | Välj fullmakt för rätt avtal och anläggning | 1 kvar, 3 omprov, 3 historik |
| M02 | P1 | Skilj fullmaktens omfattning från dokumentstatus | 9 historik |
| M03 | P1 | Kontrollera original och styrkta utdrag | 1 följ upp, 6 historik, 3 krav, 1 skyddad |
| M04 | P1 | Skicka fullmakten med rätt ändamål och kvitto | 9 historik |
| F07 | P0 | Stäm av kredit, betalning och utfärdande | 3 omprov |
| F13 | P1 | Bevara riktning och bevis för produktionsavräkning | 3 historik |
| F14 | P1 | Visa alla kundens produktionsanläggningar | 1 villkorad |
| K06 | P1 | Stäm av totalpris och varje prisrad | 2 delvis, 6 historik, 1 krav, 1 struken |
| K10 | P1 | Publicera rätt villkorsversion och bevara historik | 8 historik, 2 krav |
| K11 | P1 | Välj rätt villkor när kunden öppnar länken | 4 historik, 2 krav |

### Paket M. Mätvärden in: rätt avsändare, rätt tid, rätt svar

Ansvarig: **Simuleringen**

| Simuleringen | Allvar | Fynd |
|---|---|---|
| SIM-01 | kritisk | E66 från fel nätägare tas emot och sparas |
| SIM-03 | hög | E66 utanför leveranstiden sparas |
| SIM-04 | hög | E66 med EN serie och ett fel får bara CONTRL, och arbetet fastnar för alltid |
| SIM-11 | hög | E66 som ska avvisas godkänns: två dygn i en serie, tidszon +0200, fel ansvarig (DGI i en DDQ-fil) |
| SIM-31 | medel | Timvärde med fyra decimaler godtas och sparas |
| SIM-18 | låg | Period i framtiden får E50 i stället för APERAK 42/245 |

| Arbetspunkt | Prio | Rubrik | Källfall |
|---|---|---|---|
| E01 | P0 | Återställ hela E66-ärendet efter avbrott | 1 kvar |
| E05 | P0 | Knyt varje mätvärde till rätt bolag och historisk kund | 1 omprov, 3 avgränsa, 1 historik |
| E06 | P1 | Återuppta en avbruten mätserie | 1 delvis, 2 avgränsa |

### Paket K. Mottagning och svar till nätägare

Ansvarig: **Simuleringen**

| Simuleringen | Allvar | Fynd |
|---|---|---|
| SIM-02 | kritisk | Z04 från ett okänt ombud utan mandat startar en leverans |
| SIM-05 | hög | Nätägarens stopp av ett tillstånd (Z15) genomförs inte när Z15 har egen ärendereferens |
| SIM-08 | hög | Bolagets egen brevlåda: filer med flera meddelanden får inget eller bara halva svaret, och fel i kuvertet får inget CONTRL 4 |
| SIM-09 | hög | Z04 som saknar fält 214, 218 eller 259 får inget APERAK |
| SIM-10 | hög | PRODAT med trasigt segment eller utan BGM får inget svar alls |
| SIM-12 | hög | Åtta vanliga svarsfall kräver att en människa hinner svara inom 30 minuter |
| SIM-13 | hög | Ny inläsning av aktörsregistret gör nätägarens godkända registerkälla ogiltig. Då stannar alla återtag (Z04C, Z05C) |
| SIM-28 | hög | Mottagning av PRODAT och sparande av mätvärden låser hela tabeller och kan låsa varandra |
| SIM-32 | hög | Samma fil två gånger inom samma sekund: båda stoppas och ingen får svar |
| SIM-14 | medel | Fel mottagare får inget negativt APERAK i testmiljön |
| SIM-17 | medel | Motpart med underadress som inte är registrerad får inget svar |
| SIM-33 | medel | Varje mätvärdesfil blir kvar som "manuell granskning" fast den är klar |
| SIM-19 | låg | Mellanslag sist i ett fält godtas och loggas bara |

| Arbetspunkt | Prio | Rubrik | Källfall |
|---|---|---|---|
| E02 | P1 | Fördela mottagningen mellan brevlådor | 1 delvis, 4 avgränsa, 2 historik |
| E04 | P1 | Håll isär tidsfrister och kvittenstyper | 3 avgränsa, 6 historik, 1 struken |
| E07 | P1 | Spåra tekniska svar oberoende av användning | 1 följ upp, 1 avgränsa, 2 historik |
| E09 | P1 | Visa kompletta energidelningspar | 1 avgränsa, 2 historik |

### Paket H. Hastighet för mätvärden

Ansvarig: **Simuleringen**

| Simuleringen | Allvar | Fynd |
|---|---|---|
| SIM-65 | hög | Ett dygn E66 tar för lång tid att spara |

| Arbetspunkt | Prio | Rubrik | Källfall |
|---|---|---|---|
| E03 | P2 | Tolka varje Ediel-original en gång per version | 1 omprov, 3 avgränsa |
| F03 | P2 | Begränsa arbetet för stora fakturamånader | 6 omprov, 1 avgränsa |

### Paket F. Pris och faktura

Ansvarig: **Samordnaren**

| Simuleringen | Allvar | Fynd |
|---|---|---|
| SIM-07 | hög | Rättat mätvärde efter fakturautkast stoppar utkastet men ingen får veta det |
| SIM-27 | hög | Fakturans period visas en dag för långt för kunden och i fakturafilen |
| SIM-21 | medel | Solel med 0 öre i ersättning ger fel i stället för 0 kr |
| SIM-30 | medel | Fel orsak visas när kundens e-post och adress saknas på fakturan |

| Arbetspunkt | Prio | Rubrik | Källfall |
|---|---|---|---|
| F01 | P0 | Avgör vilka mätstopp som spärrar fakturan | 1 beslut, 1 omprov, 1 avgränsa, 2 historik |
| F02 | P0 | Följ alla fakturagrupper genom månadslås och omtag | 1 villkorad, 1 avgränsa, 1 mät, 3 historik |
| F04 | P1 | Låt manuellt underlag använda samma urval som beslutet | 2 omprov, 2 avgränsa, 3 historik |
| F06 | P1 | Stäm av utlovad export mot verkliga segment | 3 historik, 1 skyddad |
| F08 | P1 | Behåll tvist även när betalning kommer | 1 avgränsa, 3 historik |
| F09 | P1 | Stäm av faktura- och betalhändelser oberoende | 2 omprov, 5 historik |
| F10 | P1 | Isolera distribution per bolag och partner | 1 avgränsa, 2 historik |
| F11 | P1 | Följ fakturafilen till verkligt kvitto | 4 historik |
| F12 | P1 | Räkna betalningsfrist och avgift en gång | 4 historik |
| K01 | P0 | Bind mixpriset till kundens faktiska val | 1 kvar |
| K02 | P0 | Låt giltighet bryta cache och villkorade svar | 1 kvar, 1 omprov, 2 historik |
| K03 | P0 | Kontrollera hela månadsprisets tidslinje | 1 villkorad, 1 omprov, 1 avgränsa |
| K05 | P1 | Använd rätt prisserie för produkt och intervall | 4 omprov, 2 avgränsa |
| K07 | P1 | Frys rabatter, bindning och förlängning | 7 historik, 1 krav |
| K09 | P1 | Rätta väntande prisval utan att skriva om ett signerat avtal | 1 delvis, 2 historik, 1 skyddad |
| K13 | P1 | Kontrollera att rätt standardval publiceras | 1 villkorad |
| K14 | P1 | Gör ett låst pris reproducerbart | 1 villkorad |
| K08 | P3 | Bevara senaste offertförsök | 2 skyddad |

### Paket V. Handläggarens vy och vanliga ord

Ansvarig: **Samordnaren**

| Simuleringen | Allvar | Fynd |
|---|---|---|
| SIM-22 | hög | Arbetskön blir ofullständig när bolaget har cirka 200 kunder eller fler |
| SIM-60 | hög | Handläggarens sidor visar klockslag i UTC, inte svensk tid |
| SIM-72 | hög | Superadmins sidor gör hundratals till över tusen frågor per sidvisning |
| SIM-23 | medel | Superadmins användarlista går inte att öppna när det finns cirka 200 användare |
| SIM-73 | medel | Handläggaren måste skriva in interna id för hand |
| SIM-75 | medel | Superadmins meny har omkring 90 länkar och flera sidor för samma sak |
| SIM-20 | låg | Kvartalsbrevet för anvisade avtal räknas tre dagar för tidigt |
| SIM-24 | låg | API-svaret "behandlas redan" säger att anropet inte får göras om |
| SIM-74 | låg | Engelska och tekniska ord i text som handläggare och superadmin ser |

| Arbetspunkt | Prio | Rubrik | Källfall |
|---|---|---|---|
| Q01 | P0 | Ge varje arbetskö ett fullständigt urval | 1 kvar, 1 omprov, 1 avgränsa, 2 historik |
| Q02 | P0 | Stoppa kommandon från ett tidigare beslut | 1 kvar |
| I01 | P0 | Gör CSV-tolkningen entydig före kundmatchning | 1 kvar |
| I02 | P1 | Stäm av PDF, Excel och TGT mot förhandsvisningen | 2 omprov, 3 historik |
| I03 | P1 | Validera fakturarader före import | 2 omprov |
| U03 | P1 | Sök kunder, anläggningar och avtal före begränsning | 4 omprov, 3 historik |
| U06 | P1 | Gör administrativa listor fullständigt sökbara | 3 omprov, 1 historik |
| U07 | P1 | Validera kundidentitet och dubblettförslag | 3 omprov, 2 historik |
| E10 | P1 | Visa faktisk Ediel-status och arbetsägare | 1 omprov, 4 historik |
| D03 | P1 | Skilj noll från okänd och ofullständig driftstatus | 1 omprov, 10 historik, 1 struken |

### Paket B. Paket B: nya bolag, roller, mejl och E73

Ansvarig: **Fördelas senare**

| Arbetspunkt | Prio | Rubrik | Källfall |
|---|---|---|---|
| E08 | P1 | Förbered E73 per punkt och kommunikationsväg | 1 följ upp, 1 omprov, 1 historik |
| T01 | P1 | Skapa bolaget och återuppta samma etablering | 5 historik |
| T02 | P1 | Återställ stoppade etableringsjobb för rätt bolag | 1 omprov, 10 historik |
| T03 | P1 | Knyt inbjudan till bolagsstatus och mottagarens accept | 8 historik |
| T04 | P1 | Samordna bolagsroller och livscykel | 7 historik |
| T05 | P1 | Beräkna onboarding och detalj från samma underlag | 20 historik |
| T06 | P1 | Pröva ombud, pilot och aktivering per roll | 16 historik |
| T09 | P1 | Verifiera domän och avsändarprofil per miljö | 4 historik |
| G01 | P1 | Hitta rätt testbolag, körning och omtest | 2 omprov, 8 historik |
| G02 | P1 | Starta alla aktörstest genom samma regler | 14 historik |
| G03 | P1 | Reservera och avsluta testkörning utan förlorat bevis | 8 historik |
| G04 | P1 | Stäm av testregister, regel och förväntat utfall | 14 historik |
| G05 | P1 | Bind testkvitto till rätt original och rätt steg | 16 historik |
| G06 | P1 | Kräv aktuellt och avgränsat bevis vid attest | 12 historik |
| N01 | P1 | Välj bolagets avsändare och kundlänkar | 4 historik |
| N02 | P1 | Ta emot brev och bilagor utan att blockera nästa | 3 omprov, 1 avgränsa |
| N04 | P1 | Skilj säkert omtag från okänd mejlleverans | 1 delvis, 1 omprov, 3 avgränsa, 3 historik, 2 struken |
| Q03 | P1 | Slutför nattkontrollen över flera körningar | 1 delvis, 1 mät, 1 struken |
| Q04 | P1 | Slutför analys trots serverns radtak | 1 villkorad, 1 historik |
| Q05 | P1 | Nå sista S-bevakningen och välj rätt åtgärd | 1 kvar, 1 delvis |

### Paket P. Mina sidor, API, partner och prognos

Ansvarig: **Fördelas senare**

| Arbetspunkt | Prio | Rubrik | Källfall |
|---|---|---|---|
| W01 | P1 | Knyt webbansökan till ett enda kundärende | 3 omprov, 1 avgränsa, 9 historik |
| W02 | P1 | Gör händelseleverans spårbar även vid oklart svar | 3 omprov, 5 historik, 1 struken |
| W03 | P1 | Testa API-kontraktet genom kundens hela väg | 9 historik |
| W04 | P1 | Visa rätt leverans och förbrukning på Mina sidor | 7 omprov, 2 historik |
| W05 | P1 | Återläs utflyttning och kontaktändring utan dubbel verkan | 7 historik |
| W06 | P1 | Stäm av avisering, läskvitto och portalstängning | 1 omprov, 6 historik |
| W07 | P2 | Skilj mobil väntan från avslutad anslutning | 2 historik |
| W08 | P2 | Dela upp supporthistorik och bevara svarskvitto | 2 omprov, 4 historik |
| L01 | P1 | Knyt delegerade bolag till rätt partner | 2 omprov, 3 historik |
| L02 | P1 | Frys månadsstatistiken för partner och elbolag | 2 omprov, 10 historik, 1 skyddad |
| L03 | P1 | Härled intern nätägarkostnad per giltigt underlag | 7 historik |
| D06 | P1 | Bevara gallringsbeslut vid ombyggnad och radering | 5 historik |
| D07 | P1 | Använd samma timmar och mätpunkter i prognos och utfall | 1 villkorad, 7 historik |
| D09 | P1 | Publicera först när hela prognoskörningen är avstämd | 6 historik |
| D10 | P1 | Visa prognosens faktiska täckning | 4 historik |
| K12 | P2 | Avgränsa avtalspart och fakturaköp | 1 krav |

### Paket S. Snabbare prov, snabbare sidor och städning

Ansvarig: **Codex eller den som är ledig**

| Simuleringen | Allvar | Fynd |
|---|---|---|
| SIM-61 | hög | Samma enhetsprov körs två till tre gånger för varje PR |
| SIM-62 | hög | Databasproven är ojämnt delade |
| SIM-63 | medel | Databasen byggs från noll minst 20 gånger per PR |
| SIM-64 | medel | Jobbet clean-migration-replay kör allt i rad i 54 minuter och skriver inget i loggen under tiden |
| SIM-66 | medel | 704 främmande nycklar saknar ett index som hjälper |
| SIM-68 | medel | 83 produktfiler används bara av prov och skript |
| SIM-67 | låg | 24 filer används inte någonstans |
| SIM-69 | låg | 50 tabeller, 211 databasfunktioner och 24 utlösarfunktioner nämns inte i appen eller i någon annan databasfunktion |
| SIM-70 | låg | Samma hjälpfunktion finns i många olika versioner |
| SIM-71 | låg | 91 index täcks redan av ett annat index |
| SIM-76 | låg | Nattjobben går igenom alla bolag med flera frågor per bolag |

| Arbetspunkt | Prio | Rubrik | Källfall |
|---|---|---|---|
| U01 | P2 | Visa uppgifter och avvikelser före räknarna | 1 omprov, 1 mät |
| U02 | P2 | Avgränsa översikt och bolagskort från början | 3 omprov |
| U04 | P2 | Läs kvittensstatus utan hela meddelandet | 2 omprov, 1 mät |
| U05 | P2 | Hämta bara vald flik och dokument på begäran | 4 omprov, 1 mät |
| U08 | P2 | Exportera stora mätserier med begränsat minne | 1 omprov |
| D01 | P2 | Mät tomkörningar och dubbla kontroller | 3 omprov, 2 mät |
| D02 | P2 | Identifiera källan till tung schemaläsning | 1 mät |
| D04 | P2 | Återanvänd geodata utan att förlora äldre versioner | 4 omprov, 2 mät |
| D05 | P2 | Tolka aktörs-XML en gång och visa ändringar stegvis | 2 omprov, 1 mät |
| D08 | P2 | Beräkna prognosen en gång per ändrat underlag | 4 omprov, 2 historik |
| F05 | P2 | Ladda fakturalistan före tung avstämning | 1 omprov, 3 avgränsa, 1 mät |
| K04 | P2 | Undvik oförändrade prisskrivningar | 2 omprov, 1 mät, 2 historik |
| M05 | P2 | Gör dokumentkedjan sökbar på kundkortet | 7 historik |
| M06 | P2 | Låt arkivkön gå vidare vid saknat original | 2 omprov, 1 historik |
| I04 | P2 | Undvik dubbel filöverföring och upprepade uppslag | 2 omprov, 1 avgränsa, 1 historik |
| N03 | P2 | Följ AI- och OCR-kostnad till sparat resultat | 2 omprov |
| R04 | P2 | Pröva beroenden och byggminne separat | 2 följ upp |
