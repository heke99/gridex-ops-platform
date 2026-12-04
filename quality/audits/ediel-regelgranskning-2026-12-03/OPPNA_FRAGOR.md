# Öppna frågor: svenskt Ediel-system för elhandelsföretag och energitjänsteföretag

**Läge 2026-12-03.** Hör till [KRAVSPEC_OCH_SYSTEMDESIGN.md](KRAVSPEC_OCH_SYSTEMDESIGN.md). Allt bifogat material är läst, författningarna är hämtade och lästa, och kravspecifikationen är kontrolläst mot källorna. Det som står här är det som källorna inte svarar på, eller där de säger emot varandra.

Varje fråga är skriven så att den kan skickas vidare som den står. Numren (Q1–Q30) är desamma som i kravspecifikationen; besvarade frågor står sist.

**Förkortningar:** P = Ediel-anvisning PRODAT 26.A rev 4. T = Generella tekniska regler 24.A rev 7 (publicerad 2026-12-03; sidnummer avser rev 6). U = Ediel-anvisning UTILTS 25-A-5. H = Svensk Elmarknadshandbok 26B. EIFS = EIFS 2025:1. TGT = testhandledning systemtest 6.0.6. ESCO = energitjänsteföretag (berättigad part).

## Översikt

| Till vem | Frågor | Avgörs senast |
|---|---|---|
| Svenska kraftnät (Ediel kundtjänst) | Q3, Q22, Q24, Q25, Q10, Q30, Q26, Q29, Q20, Q19, Q18 | före bygget av kvittenser och transport |
| Svenska kraftnät, inför 2027 | Q16, Q28 | före 2027-01-01 respektive 2027-04-01 |
| Energimarknadsinspektionen | Q14, Q28 (delad), Q11 | före bygget av Z13 |
| Bolagets jurist och dataskyddsombud | Q5, Q8 | före produktionsstart för ESCO-rollen |
| Edielportalen (egen kontroll) | Q27 | före systemtest |
| Ni själva | U1–U6 (sakuppgifter), D1–D15 (beslut) | före utveckling |

---

## A. Till Svenska kraftnät

### Q3. Inkommande UTILTS-kuvert med flera meddelanden eller flera juridiska mottagare: vilken kvittens?

- **Styrkt (förs in som regel, UTL-U1):** ett UTILTS-kuvert UNB–UNZ får innehålla ett UNH–UNT, och ett meddelande får ha flera transaktioner, som kvitteras enligt transaktionsreglerna. Ett meddelande får bara ha en juridisk mottagare (`NAD+MR`). Det styr vad systemet **sänder**.
- **Öppet:** vad mottagaren ska svara när ett inkommande kuvert är giltigt enligt EDIFACT-syntaxen men innehåller två eller fler UNH–UNT, eller när meddelandena i kuvertet har olika `NAD+MR`. Positivt eller negativt CONTRL? Negativt APERAK per meddelande, och i så fall med vilket fält (UNZ 0036? `NAD+MR` fält 208)? Eller behandling av varje meddelande för sig?
- **Källversion:** UTILTS–APERAK 25-A-5 (2026-10-01) §3.6.19 s. 48 och §5.2 s. 106–107; Bilaga 1 s. 121–129 har ingen kontrollrad för fallet. Generella tekniska regler 24.A rev 7 §2.1.2 (syntaxkontrollen) säger inget om antal meddelanden.
- **Tills svar finns:** positivt CONTRL (syntaxen är riktig), ingen affärsbehandling, larm och handläggning.
- **Risk:** avsändaren får ingen affärskvittens inom 30 minuter.
- **Brådska:** före bygget av UTILTS-mottagningen.

### Q22. Vilken felkod gäller när ett PRODAT kommit till fel aktör fast mottagarfältet är riktigt ifyllt — och vad gäller för UTILTS?

- **Styrkt (förs in i ID-05):** fel mottagare ger negativt APERAK (applikationsfel). Rätt mottagare men fel subadress: negativt APERAK om möjligt. Når meddelandet ingen applikation alls får negativt CONTRL sändas. Är det själva fältet `NAD+DO` som är fel (fält 208, "Mottagarens Ediel-id") ger fältreglerna ERC 42 med fältnummer 208 och texten "Felaktigt mottagare (Ediel-ID) <värde>".
- **Öppet, scenario 1:** `NAD+DO` bär ett giltigt Ediel-id för en annan aktör än den som tog emot filen (filen har kommit till fel SMTP-adress eller fel ombud). Ska svaret vara ERC 42/208 ändå, eller ERC 40 med någon av koderna 107 ("Aktören är inte knuten till aktuell anläggning") eller 110 ("Okänd eller ogiltig avsändare")? Och sänds APERAK:et från den identitet filen var adresserad till eller från den som tog emot den?
- **Öppet, scenario 2:** samma situation för UTILTS (`NAD+MR`, fält 208): negativt APERAK som huvudfel, UTILTS-ERR, eller inget?
- **Källversion:** PRODAT–APERAK 26.A rev 4 (2026-11-04) §3.2 s. 90, §3.3 s. 93–96, Bilaga 4 s. 122 (fält 208); UTILTS–APERAK 25-A-5 Bilaga 1 s. 121.
- **Tills svar finns:** PRODAT: ERC 42 med fält 208, från den identitet filen var adresserad till, plus handläggning. UTILTS: hålls för handläggning utan affärskvittens.
- **Brådska:** före bygget av bindning och kvittensmotor.

### Q24. Kräver Z04A (anvisad leverans) bilateral överenskommelse?

- **Varför:** avgör om ett mottaget Z04A får stoppas av en inställning per motpart.
- **Källorna:** P §2.6 s. 67: koden `Z26` (Z04A) får "endast användas efter bilateral överenskommelse". EIFS 11 kap. 12 § (s. 23): nätföretaget **ska** inom tre kalenderdagar meddela anvisningsleverantören, och 1 kap. 4 § kräver att det sker i Ediel.
- **Tills svar finns:** Z04A tas alltid emot och behandlas; föreskriften går före anvisningen.
- **Brådska:** före bygget av elhandelsflödet. Efter 2027-07-01 ersätts anvisning av sistahandsleverantör (se Q28).

### Q25. Vilket fältnummer anges för enhet i negativt APERAK på UTILTS: 264 eller 264a?

- **Varför:** fältnumret står i kvittensen, och testsystemet jämför det exakt.
- **Källorna:** U Bilaga 1 s. 126 och fälttabellen i U §3.7: "264". Exempelsamlingarna (per objekt, Bilaga 4 ex. 4 s. 57; aggregerade serier, Bilaga 6 ex. 3 s. 35): `FTX+AAO++264a::260+INCORRECT DATA …`.
- **Tills svar finns:** sänd 264, ta emot båda.
- **Brådska:** före systemtest av UTILTS.

### Q10. Vilket fält pekas ut när Application Reference och rollkod i UTILTS inte stämmer överens?

- **Varför:** ett bolag med båda rollerna tar emot `23-DDQ-…` och `23-DGI-…` på samma adress; en fil där UNB säger en roll och `NAD+<roll>` en annan måste avvisas entydigt.
- **Källorna:** U Bilaga 1 har två skilda kontroller, fält 311 (UNB 0026, s. 121) och fält 509 (rollkod, s. 122), men ingen korskontroll. T §5.2.3 s. 27 säger att de ska vara lika. För PRODAT finns ingen ERC-kod alls; där bär APERAK-svarets UNB "den kod det borde ha varit" (P Bilaga 4 s. 122).
- **Tills svar finns:** UTILTS: negativt APERAK för hela meddelandet, ERC 42, fält 509.
- **Brådska:** före bygget av UTILTS-mottagningen.

### Q30. Får ett PRODAT avvisas för att kvittensbegäran saknas?

- **Varför:** styr om mottagningen avvisar eller behandlar ett meddelande där avsändaren glömt begära APERAK.
- **Källorna:** T §2.2 s. 18: "En utelämnad begäran om APERAK ska inte behandlas som ett fel." P Bilaga 4 s. 122, fält 313: "Meddelandet får endast avvisas om fältet saknas eller inte är AB eller NA." I Z01 är fältet frivilligt (P §2.2 s. 17).
- **Tills svar finns:** meddelandet avvisas inte, och APERAK sänds ändå.
- **Brådska:** låg; "får" i anvisningen är en rätt, ingen skyldighet.

### Q26. Vad gäller när spärrkontrollen av en motparts certifikat inte kan göras?

- **Varför:** avgör om PRODAT krypteras med ett certifikat vars status är okänd, sänds i klartext eller stoppas.
- **Källorna:** Certifikatpolicyn version 5 (2005) avsnitt 4.4.7 c: kan spärrkontroll inte genomföras ska certifikatet inte accepteras. T Bilaga A.3.2.1 s. 44 och A.3.4 s. 47: kan ny spärrlista inte hämtas används den föregående, även utgången, och administratören larmas. Ingen av texterna anger inbördes företräde.
- **Tills svar finns:** de tekniska reglerna följs (nyare), med larm.
- **Brådska:** före bygget av transportkrypteringen.

### Q29. Behövs ett certifikat per bolag, eller räcker ett för plattformen som ombud?

- **Varför:** styr nyckelhantering, kostnad och hur dekryptering knyts till bolag.
- **Källorna:** Certifikatpolicyn 3.1.1: certifikatet knyts till aktör eller ombud, e-postadress och brevlådenummer. T Bilaga A.4.2 s. 52: certifikatet är knutet till SMTP-adressen. T §5.4.1 s. 29–30: en SMTP-adress per aktör för PRODAT.
- **Följdfråga:** får flera bolag dela SMTP-adress när ett gemensamt ombud används, eller ska varje bolag ha egen?
- **Tills svar finns:** en adress och ett certifikat per bolag och miljö.
- **Brådska:** före etapp 11 (transport).

### Q20. Med vilka meddelanden anmäler ett företag som en elproducent utsett start och avslut av rapporteringen?

- **Styrkt (förs in som regel, ES-33):** rapporteringen till företaget och företagets anmälan om start och avslut ska ske via Ediel (EIFS 2025:1 7 kap. 12 §). Mätvärdena sänds med rollkod `DGI` och Application Reference `23-DGI-E66-S` eller `23-DGI-E66-T` (UTILTS 25-A-5 §3.1.1 s. 16 och fält 311 s. 53). Rollen DEC avvecklas och används inte för detta.
- **Öppet:** är start och avslut i detta fall Z13 och Z18, som för energitjänsteföretag i allmänhet? I så fall: vilken transaktionstyp, ska riktningen vara `E18` (produktion), och gäller kundens godkännande på Mina sidor och treveckorsfristen — som EIFS 7 kap. 12 § inte nämner? Svaras det med Z14 och Z15, och med vilket tillstånds-id?
- **Källversion:** EIFS 2025:1 7 kap. 12 § s. 15; UTILTS–APERAK 25-A-5 s. 16, 53; PRODAT–APERAK 26.A rev 4 §2.1 s. 14 (Z13 och Z18 beskrivs bara för energitjänsteföretag allmänt).
- **Tills svar finns:** fallet byggs inte; mottagna E66 i rollen DGI prövas bara mot tillstånd enligt Z14.
- **Risk:** sådana mätvärden avvisas med E50.
- **Brådska:** kan vänta tills ett bolag behöver det.

### Q19. UTILTS med upplösning dygn: ett dygn per transaktion, eller upp till en kalendermånad?

- **Källorna:** U §3.6.18 s. 47: "Om Upplösning är dygn ska leveransperioden vara ett dygn." U Bilaga 2 s. 131: "minst ett dygn och högst en hel kalendermånad".
- **Tills svar finns:** mottagningen godtar båda.
- **Brådska:** låg; dygnsupplösning används bara efter överenskommelse.

### Q18. Från vilken dag räknas de 21 dagar som måste gå innan en ny Z13 får sändas?

- **Varför:** styr spärren i byggaren efter ett nekat eller obesvarat tillstånd.
- **Källorna:** H §11.3.6 s. 202: en inte godkänd Z13 "kan först efter tidsfristen på 21 dagar begäras på nytt". Texten säger inte om fristen räknas från den första Z13 eller från Z14N.
- **Tills svar finns:** från den ursprungliga Z13.
- **Brådska:** före bygget av ESCO-flödet.

---

## B. Till Svenska kraftnät, inför 2027

### Q16. Hur avslutas ett tillstånd för energidelning som skapats med `S17` före 2027-04-01?

- **Källorna:** P §2.3 s. 36: energidelning får användas från 2027-01-01 med `S17`. PRODAT 27.A §2.3: från 2027-04-01 används `S19`, och "S17 och S18 används ej". Ingen övergångsregel för Z15 och Z18 på redan skapade tillstånd.
- **Tills svar finns:** mottagningen godtar båda koderna i Z15; eget Z18 använder den kod tillståndet skapades med.
- **Brådska:** före 2027-04-01, och bara om något bolag använder energidelning.

### Q28. Lagbytet 2027: två saker är fortfarande oklara

Bakgrund: ellagen ersätts av elmarknadslagen 2027-01-01, och EU-förordningen 2026/855 om leverantörsbyte gäller redan; dess artikel 3, elföretagens skyldighet att tillämpa referensmodellen, tillämpas från 2026-12-31. Följande är klarlagt: Ei:s föreskrifter gäller oförändrat över årsskiftet; Z03L anmäls fortsatt senast 14 dagar före leveransstart; Z04L ska komma inom 24 timmar från mottagen Z03L; ingen ny Ediel-version införs vid årsskiftet (källor: ei.se; Elmarknadsutveckling 2026-09-04; bilaga B11).

- **Delfråga 1 — uppsägning samma dag.** Elmarknadslagen 12 kap. 12 §: "En elleverantör som säger upp ett avtal om leverans av el i en uttagspunkt ska samma dag anmäla uppsägningen till den systemansvariga." Med vilket Ediel-meddelande, vilken undertyp och vilka fält? Z08H är i dag hävning. Ingenting är publicerat hos Svenska kraftnät, Ei, Elmarknadsutveckling eller i handboken.
- **Delfråga 2 — Z04A efter 2027-07-01.** PRODAT 27.A säger att ett Z04A för sistahandsleverantör "bör avvisas om inte förutsättningarna … är uppfyllda". Vilka förutsättningar, och med vilken felkod? Väntas i handboken 2027-04-01.
- **Till:** Svenska kraftnät och Energimarknadsinspektionen.
- **Tills svar finns:** systemet registrerar uppsägningsdag och kan visa när anmälan gjordes, men sänder inget nytt meddelande; Z04A tas emot som i dag.
- **Källversion:** elmarknadslagen (SFS 2026:1281) 12 kap. 12 §; PRODAT–APERAK 26.A rev 4 §2.1 s. 14–15 (Z08 med undertyp H, hävning; LK bara efter överenskommelse); PRODAT–APERAK 27.A rev 1 §2.1 (Z04A).
- **Brådska:** delfråga 1 före 2027-01-01; delfråga 2 före 2027-07-01.

---

## C. Till Energimarknadsinspektionen

### Q14. Ska syftet "Giltigt tillstånd saknas" kunna sändas i Z13, och med vilken kod?

- **Styrkt:** EIFS 2025:1 12 kap. 8 § tredje stycket räknar sju syften; det sjunde är "Giltigt tillstånd saknas". I PRODAT anges syftet i fält 323, segment `CCI++Z24` med koden i `CAV`, och både 26.A och 27.A tillåter bara `B71`–`B76` (samtycke, avtal, rättslig förpliktelse, skydd av grundläggande intresse, myndighetsutövning, intresseavvägning). `B77` ("syftet uppnått") hör till fält 324, orsak till att ett tillstånd upphör, och är inte ett syfte. EU 2023/1162 har ingen lista över syften.
- **Öppet:** finns ett scenario där en berättigad part ska sända Z13 med syftet "Giltigt tillstånd saknas"? Om ja: vilken kod i fält 323? Om nej: kan värdet i föreskriften tas bort eller förklaras?
- **Källversion:** EIFS 2025:1 12 kap. 8 § s. 30; PRODAT–APERAK 26.A rev 4 §2.6 s. 76 (CCI Z24) och Bilaga 4 s. 125 (fält 323); PRODAT–APERAK 27.A rev 1 motsvarande sidor.
- **Till:** Energimarknadsinspektionen och Svenska kraftnät.
- **Tills svar finns:** bara B71–B76 kan väljas.
- **Brådska:** före bygget av Z13.

### Q11. Hur räknas frister som anges i dagar?

- **Varför:** styr alla bevakningar (tredje dagen för Z04, tolfte dagen för slutliga värden, 14 dagar för Z03L).
- **Källorna:** Lagen (1930:173) om beräkning av lagstadgad tid reglerar bara frister i veckor, månader och år (1 §) och flyttar en sista dag för en åtgärd från lördag, söndag, helgdag, midsommarafton, julafton eller nyårsafton till nästa vardag (2 §). Frister i dagar har ingen regel där. EIFS definierar "vardag" och skriver "kalenderdagar" på flera ställen men har också obestämt "tredje dagen" och "tolfte dagen". Handbokens räkneexempel räknar kalenderdagar och räknar inte mottagningsdagen.
- **Det som är oklart:** om "tredje dagen" och "tolfte dagen" i EIFS flyttas när de infaller på helg, och om den dag meddelandet kom in räknas.
- **Tills svar finns:** obestämd "dag" är kalenderdag; mottagningsdagen räknas inte; ingen flytt vid helg för nätföretagets frister (bevakningen larmar hellre en dag för tidigt).
- **Brådska:** låg.

---

## D. Till bolagets jurist och dataskyddsombud

### Q5. Hur länge får bolaget som ESCO behålla och använda mätvärden efter att tillståndet upphört?

- **Varför:** styr gallring och åtkomst. Varje lagrat värde bär tillståndets id och syfte, men regeln för när det ska bort saknas.
- **Källorna:** EIFS 12 kap. 10 § reglerar bara att rapporteringen upphör. EU 2023/1162 (steg 3.2 och 4.12, skäl 16) säger att den berättigade parten ska fullgöra sina skyldigheter "omedelbart, utan onödigt dröjsmål och i enlighet med förordning (EU) 2016/679". Förordningen har ett fält för den tidpunkt då mottagna uppgifter måste raderas, men ingen fast tid. Dataskyddsförordningen gäller bara personuppgifter, alltså inte mätvärden för juridiska personer.
- **Att besluta:** gallringstid per syfte (samtycke, avtal osv.), och vad som gäller när kunden återkallat ett samtycke.
- **Tills svar finns:** ingen åtkomst till värden efter tillståndets slut utom för handläggare; ingen automatisk radering.
- **Brådska:** före produktionsstart i ESCO-rollen.

### Q8. Hur länge ska råfiler, mätvärden och ärenden sparas?

- **Varför:** styr arkiv, kostnad och gallring.
- **Källorna:**
  - Utväxlingslogg: minst 30 dagar (T §7.7).
  - Historik till kunden: minst tre år, användningstid minst 24 månader (förordning 2023:242 14 §).
  - Räkenskapsinformation: till och med sjunde året efter räkenskapsårets slut, i ursprungligt format, i Sverige (bokföringslagen 7 kap. 1–2 §§). Att mätvärden som en faktura bygger på hör hit är en tolkning; lagen nämner inte mätvärden.
  - EIFS 1 kap. 3 §: räkenskapsinformation enligt bokföringslagen, övrigt beräkningsunderlag minst sex år — utan angiven adressat; kapitlet riktar sig i övrigt till nätföretag.
  - Tak: dataskyddsförordningens lagringsminimering.
- **Att besluta:** tid per datamängd (råfil, kvittens, mätvärde, ärende, kunduppgift) och per roll.
- **Tills svar finns:** inget gallras.
- **Brådska:** före produktionsstart.

---

## E. Kontrolleras i Edielportalen

### Q27. Vilket av testfallen 1.1.1 och 3.1.1 är frivilligt i systemtestet?

- **Källorna:** TGT 6.0.6 §5.9: 1.1.1 frivilligt, 3.1.1 obligatoriskt. Testdatafilen PRODAT el 4-0-5 (dold kolumn i testfallstabellen, märkt för 2023 års tester): tvärtom.
- **Tills svar finns:** båda körs.
- **Brådska:** före systemtest.

---

## F0. Uppgifter från er

Sex sakuppgifter som inte finns i något dokument och som styr vad som byggs först.

| # | Uppgift | Varför den behövs | Antas tills vidare |
|---|---|---|---|
| U1 | Vilka bolag ska in först, och i vilka roller (elhandelsföretag, energitjänsteföretag, båda)? | Aktörstestet görs per bolag, roll och meddelandetyp; ordningen styr etapp 6 och 8 | Ett elhandelsföretag först, därefter ett energitjänsteföretag |
| U2 | Ska plattformen uppträda som ombud med gemensam adress, eller har varje bolag egen Ediel-adress och eget certifikat? | Styr bindning av inkommande filer, nyckelhantering och fråga Q29 | Egen adress och eget certifikat per bolag |
| U3 | Tar något bolag emot produktion (mikroproduktion, mottagningsplikt) eller planerar energidelning? | Avgör om Z04D, Z09D, produktionsserier och `S19` (från 2027-04-01) behövs i första bygget. Från 2027-01-01 måste en elleverantör som medverkar i energidelning dessutom ha rollen energitjänsteföretag, föra register över anmälningar och göra avdrag kvart för kvart | Produktion ja, energidelning nej |
| U4 | Är något bolag också balansansvarigt, eller gasleverantör? | Då tillkommer S01/S04, NBS mot eSett respektive MSCONS — allt utanför denna specifikation | Nej |
| U5 | Vilka bilaterala överenskommelser finns med nätföretag (Z06E utöver dödsfall, Z08LK, begäran om mätvärden E73, aggregerade serier, fritext)? | Dessa flöden får bara sändas där överenskommelse finns (D15) | Inga |
| U6 | Vem har inloggning i Edielportalen, och vem är kontaktperson, certifikatansvarig och mottagare av nyhetsbrevet för tekniska ändringar? | Krav för varje Ediel-aktör (GOV-12); behövs också för systemtest, testdata och svar på Q27 | Inte utsett |

Därtill två tekniska förutsättningar: plattformens Ediel-del behöver ett eget versionsnummer, eftersom varje ny version kräver nytt systemtest och nya aktörstester; och ett test-id i serien 92xxx måste sökas hos Svenska kraftnät före systemtestet.

---

## F. Egna beslut att fatta före utveckling

Besluten är inte marknadsregler. Förslaget är det kravspecifikationen bygger på; kolumnen till höger säger vad som händer om man väljer annorlunda.

| # | Beslut | Förslag | Om man väljer annorlunda |
|---|---|---|---|
| D1 | När avvisas en fil, och när läggs den bara i handläggning? | Bundet meddelande med okänt innehåll avvisas med kvittens. PRODAT som inte kan bindas får negativt APERAK och handläggning. Bara UTILTS och kvittenser som inte kan bindas hålls utan kvittens | Att hålla mer bryter mot testkraven; att avvisa mer riskerar kvittens från fel bolag |
| D2 | CONTRL på en överföring som inte kan bindas? | Ja, om syntaxen kan prövas och mottagar-id tillhör plattformen | Utan CONTRL larmar avsändaren efter 30 min |
| D3 | Lagringsform för mätvärden | Exakt decimaltal, tid i UTC | Flyttal ger avrundningsfel i faktura |
| D4 | Fakturering när ett värde rättas efter fakturering | Händelse till faktureringen; rättning sker där | Annars måste Ediel-delen känna fakturalogiken |
| D5 | Gallring av ESCO-data | Regel per syfte, beslutad av bolaget | Beror på Q5 |
| D6 | Identiteter i test | Systemtest med plattformens test-id (92xxx); aktörstest med bolagets riktiga id mot 91100 på produktionsadressen | Ingen annan väg godkänns av testsystemet |
| D7 | Ombudsrelationer | Uttrycklig post med underlag och giltighetstid | Härledda relationer kan korsa bolag |
| D8 | Tecken utanför ISO 8859-1 | Konvertering enligt T §6.1.1, originalet sparas | Annars negativt CONTRL |
| D9 | Flera regelutgåvor | Byggs in från början | Annars ombyggnad före 2027-04-01 |
| D10 | Felkod vid löpnummerfel i PRODAT | APERAK funktion 27, ERC 42, fält 314 | Källan anger ingen kod; kan ställas till Svenska kraftnät tillsammans med Q22 |
| D11 | Z14 där kundens godkännande ligger efter tre veckor | Positivt APERAK; tillstånd skapas först efter handläggning; prövas på `DTM+693` | Automatiskt tillstånd strider mot EIFS 12 kap. 10 §; automatisk avvisning saknar felkod |
| D12 | UNB-referens vid omsändning efter transportfel | Samma fil, samma referens | Ny referens ger två överföringar att matcha kvittens mot |
| D13 | Äldre mätvärde som kommer efter nyare | Sparas som historik, blir inte aktuellt | Att kasta det är tillåtet men försämrar spårbarheten |
| D14 | Uppföljning av utebliven kvittens för ESCO:s Z13 och Z18 | Samma rutin som för elhandelsföretaget | Föreskriften kräver det bara för elhandelsföretaget |
| D15 | Bilaterala överenskommelser | Inställning per bolag och motpart; styr bara sändning | Se Q24 |

Tre testförutsättningar som också kräver beslut (krav TEST-48): grunddata för testanläggningar ska kunna läggas upp i förväg; byggaren ska i testmiljö kunna sända avsiktligt felaktiga meddelanden; 14-dagarsspärren ska kunna kringgås i test. Alla tre måste vara omöjliga att använda i produktion.

---

## G. Besvarade frågor

| # | Fråga | Svar | Källa |
|---|---|---|---|
| Q1 | Ska UTILTS 25-A-3 tillämpas i dag? | Nej. En giltig utgåva från 2026-10-01; 25-A-3 till 25-A-5 är revisioner med samma UNH-kod | U kap. 1 s. 4; §1.4; §1.8 |
| Q2 | Är `E2SE6A` enda giltiga kod för PRODAT på el? | Ja. Raden i Bilaga 4 som säger `E2SE5A` är inte underhållen | P §2.6 s. 43, 99; T §2.2 s. 19 |
| Q4 | Hur meddelas ändrad start- eller sluttid? | Alltid återtagande och nytt meddelande: Z04C + nytt Z04 med samma ärendereferens som Z03; Z05C + nytt Z05 med ny referens; Z03C + nytt Z03 med ny referens | H §4.1 s. 69–71; §4.1.7; §4.1.11 |
| Q6 | Kan ett elhandelsföretag få historik före leveransstart? | Nej, inte i rollen elhandelsföretag. Vägen är tillstånd som berättigad part. Elleverantören får prognos för tolv månader (S02) och årsförbrukning | EIFS 7 kap. 10 §, 12 kap. 9 §; U §3.6.13 |
| Q7 | Samma UTILTS-dokument-id igen? | Negativt APERAK för hela meddelandet, kod 42, fält 203. Samma transaktionsnummer igen: kod 42, fält 505 | U Bilaga 1 s. 121–122 |
| Q9 | Får ett Z14 efter tre veckor godtas? | Nej, om kundens godkännande ligger efter fristen; då är tillståndet ogiltigt och ny begäran krävs. Hanteringen står i D11 | EIFS 12 kap. 10 § |
| Q12 | Rättslig grund för 14 dagar för Z03L? | Ellagen 9 kap. 2 § andra stycket: övertagande får ske fjorton dagar efter anmälan. Gränsen 14 månader finns inte i någon författning, bara i anvisningen och handboken | Ellagen 9 kap. 2 §; P Bilaga 4 s. 123 |
| Q13 | Application Reference för ESCO i systemtestet? | `23-DGI-PRODAT` | Testdata PRODAT el 4-0-5, fält 311 |
| Q15 | Orsakskod vid avslut på ESCO:s begäran? | B80 i Z18 och i det Z15 som svarar. B79 när kunden själv återkallat. Anvisningens exempel (B79 i båda) är fel | Testdata 9.1.1, 9.1.2; H §11.4.1; P §2.6 s. 77 |
| Q21 | Från när räknas 40 kalenderdagar för byte av mätmetod? | Från mottagen fullständig anmälan | EIFS 11 kap. 11 § |
| Q17 | Tas `E2SE6A` emot i två veckor efter 2027-04-01? | Ja. Tvåveckorsregeln gäller, och den fotnot som sa emot är borttagen i rev 7 av de tekniska reglerna | T 24.A rev 7 (2026-12-03) §1.4, §2.2 |
| Q23 | Ska positivt CONTRL sändas även utan begäran? | Ja. "Mottagaren alltid ska svara med CONTRL efter mottaget meddelande." Handboken och testfall 1.5.1 är svagare källor | T 24.A rev 7 §2.1 |

---

## H. Luckor som inte är frågor till någon, men som läsaren ska känna till

- EUR-Lex gick inte att nå; uppgifterna om EU-akterna kommer från Publikationsbyråns databas. EU 2023/1162 är oförändrad sedan den antogs.
- Handboken för 2027 är inte publicerad (väntas 2027-04-01), och presentationerna från branschkonferensen om de nya lagarna kräver inloggning.
- EU 2026/855 om leverantörsbyte är i kraft; artikel 3 (referensmodellen) tillämpas från 2026-12-31. Förordningen kräver att det tekniska bytet kan slutföras inom 24 timmar; den föreskriver inget format, och Ei har inte gett ut föreskrifter till den.
- Systemtestet täcker inte återtaganden, Z08, Z09B, Z09E, Z06E, Z04A, dubbletter eller rättelser av E66. De måste bevisas lokalt och bilateralt.
- Källornas egna motsägelser är förtecknade i bilagorna (B1–B6, avsnittet "Motsägelser" i varje). Systemets huvudregel är att sända enligt den strängaste läsningen och ta emot enligt den mest tillåtande.
