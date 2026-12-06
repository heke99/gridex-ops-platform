# Ediel v54 – faktasvar och källbelägg F-001–F-069

**Granskad 6 december 2026.** Den bifogade frågelistan, den ifyllda CSV-filen och rapporten har samma 69 fråge-ID:n. Varje svar anger den faktiska regeln för den namngivna situationen, inklusive kod, fält, version, frist och avsändar- eller mottagarroll där källan anger det. Vid olika formuleringar återges respektive utgivares regel med sitt tillämpningsområde. Tillämpningen för Gridex beskriver hur källornas regler kan omsättas i systemet.

## Avstämning av intyget mot frågefilen

- Frågefilen innehåller **109 unika rad-ID:n** fördelade på 69 frågor. Summan stämmer mot `INTYG_v54.md`. Reglernas radtexter hör till den separata byggmatrisen eller `regler_v54.jsonl.gz`.
- Intygets sju nivåer summerar till **50 305 rader** inom avgränsningen DDQ/DGI. Intyget anger dessutom **3 466 rader** utanför avgränsningen. Dessa totalsiffror är återgivna och summerade från intyget.
- Intyget redovisar 0 upptäckta fel i 50 KÄLLA-rader och 30 HÄRLEDD-rader. De redovisade övre konfidensgränserna är 7,1 % och 11,4 %. Stickprovet visar därför inte att felandelarna för hela matrisen understiger 2 % respektive 3 %. Bedömningarna per provrad finns enligt intyget i `kontroll/STICKPROV_omg13.tsv`.
- Intygets kontroll av versionsmärkningen för 24-timmarsregeln är en kontroll av matrisens interna konsekvens. För tillämpningen på svenska meddelanden, datum som passerar årsskiftet och eventuella helgfall, se F-016 och F-018.

## Källunderlag

Underlaget består av de senaste bifogade huvudfilerna, originalen i de två därefter bifogade zip-arkiven och de kompletterande original som hämtades på begäran. Arkiven omfattar bland annat PRODAT 26.A och 27.A, UTILTS 25-A-5, Elmarknadshandbok 26B, EIFS 2025:1, AI 14.A.3, CP/CPS, testguiderna och testarbetsböckerna för TGT/AGT samt tidsserieproduktkatalogen. Äldre tekniska regler i arkiven har den senare 24.A rev 7 som aktuell källa. Versionsbundna sid- och cellhänvisningar står vid respektive fråga. Testarbetsböckerna visar publicerade testförutsättningar och exempel. En körning i den officiella testsystemmiljön kräver ett eget provkvitto.

[PRODAT 26.A rev 4](https://www.ediel.se/Portal/Document/3338) · [PRODAT 27.A rev 1](https://www.ediel.se/Portal/Document/3378) · [UTILTS 25-A-5](https://www.ediel.se/Portal/Document/3364) · [Generella tekniska regler 24.A rev 7](https://www.ediel.se/Portal/Document/3314) · [EIFS 2025:1](https://ei.se/om-oss/publikationer/publikationer/foreskrifter-el/2025/foreskrift-eifs-20251) · [Elmarknadshandboken](https://www.elmarknadshandboken.se/Dokumentation/Texter/NEMHB.pdf) · [Ediel systemtest](https://www.ediel.se/Info/systemtest)

| Bifogad fil | SHA-256 |
|---|---|
| `fragor_att_besvara_v54(1).csv` | `f53157e2525e166b30d4a3699c681144c7c31235771270418a2099162d7fd793` |
| `FRAGOR_KORT_v54.md` | `7ee8789c25bcedb76bd37cb453ab81565f7fcf7cf3febdd3c74a13c091e5424c` |
| `INTYG_v54.md` | `3cd156b99061aa22ed770274b77377b0f2fccd23066f08ac4dc8f1f8d4603c37` |
| `Version_27-A_261104_Ediel_PRODAT_APERAK_Anvisning_version_27-A_16-B.pdf` | `ef2e066f307bce0ece2190cade990ea19bacb2f58b56f0cf8071edceebd4376e` |
| `261203_Ediel-anvisning-generella_tekniska_regler_version_24-A-7.pdf` | `226b32ec5d0efa612cb5a92cdcfe5cc7f323c900873cbe0d6939347405181444` |
| `ediel dokument 2(1).zip` | `5c6cff78279196d288d1750461816eeff1a0ba8c0afe0f0a02038260dc9ef564` |
| `edieldokument(1).zip` | `36ff2ce96462389df2171b3e64a5afef8862615000a6f91ff40fc2a5330d5020` |

### Kompletterande original

- [EU 2026/855 inklusive bilaga, svensk PDF](https://eur-lex.europa.eu/legal-content/SV/TXT/PDF/?uri=CELEX%3A32026R0855). Artikel 12 och bilagan styrker EU-datumet, vilka steg som omfattas och vilka parter som ska underrättas.
- [Elmarknadslag 2026:1281](https://svenskforfattningssamling.se/doc/20261281.html), [Införandelag 2026:1282](https://svenskforfattningssamling.se/doc/20261282.html) och [Elsystemförordning 2026:1522](https://svenskforfattningssamling.se/doc/20261522.html). De kungjorda originalen och tillämpliga ändringar anges vid berörda frågor.
- [Edielavtalet 2026](https://www.ediel.se/Info/2026edielavtal), [Tidigare Edielavtal 2016](https://www.ediel.se/Info/edielavtal2016) och [Svenska kraftnäts aktuella väg för ny ansökan](https://www.svk.se/aktorsportalen/it-systemsupport/anvanda-ediel/). Se F-038 och F-052 för dokumentnummer, revisionsskillnader och intresseanmälan.
- [EIFS 2024:2](https://ei.se/om-oss/lagar-och-regler/foreskrifter/foreskrifter---el) och [SFS 2025:539](https://svenskforfattningssamling.se/doc/2025539.html). Se F-048 och F-053 för exakta bestämmelser.

| Hämtat PDF-original | SHA-256 |
|---|---|
| [EDI-avtalet 2016](https://www.ediel.se/Portal/Document/2902) | `69cc39e48e4883e029cea6da647e15e93b601e74d22e7a946a535ff8586d3e5b` |
| [EDI-avtalet 2026](https://www.ediel.se/Portal/Document/3370) | `c79b375c88022741ea957f4e531756955cb1ca163b8112558b08a316f8cc2934` |
| [EU 2026/855](https://eur-lex.europa.eu/legal-content/SV/TXT/PDF/?uri=CELEX%3A32026R0855) | `49efb4a74711afe5f665bb5e80e594fb170f14a8f7c775f0f4564ad1b767b6d7` |
| [ETG:s minnesanteckning 28 april 2026](https://www.ediel.se/Portal/Document/3368) | `09b30f258f0dbaf98295da901f28ddfab74c87ed0e475f4f5c34e509b700b4f2` |

## Svar per fråge-ID

### Svenska kraftnät (Ediel)

#### F-001

**Fråga.** Ett mottaget PRODAT eller UTILTS har i NAD+MR ett korrekt formaterat Ediel-id som tillhör en annan aktör än mottagaren. Negativt APERAK ska sändas. Vilken ERC och vilken A903-kod (PRODAT) respektive vilken ERC och A904 (UTILTS) ska det negativa APERAK innehålla? A903-listan 100–110 har ingen kod för fel mottagare.

**Delfrågor i CSV-filen**

- Vilken ERC och vilken A903-kod ska ett negativt APERAK ha när NAD+MR är korrekt formaterad men anger en annan aktör än mottagaren? A903-listan 100–110 har ingen kod för fel mottagare.

**Svar.** PRODAT anger affärsparterna i NAD+FR (avsändare, fält 207) och NAD+DO (mottagare, fält 208). UTILTS anger dem i NAD+MS respektive NAD+MR. Ombud anges i UNB. När meddelandet konstateras ha skickats till fel mottagare anger APERAK 05.B.5 §3.2 negativt APERAK även utan kvittensbegäran. PRODAT 26.A och 27.A har samma regel. För ett konstaterat felaktigt innehåll i PRODAT:s fält 208 ger §3.3 ERC 42 och A904=208. A903 krävs vid ERC 40, och A903=110 gäller okänd eller ogiltig avsändare. I UTILTS ger ett konstaterat anvisningsfel i meddelandehuvudet ett negativt APERAK för hela meddelandet. För ett konstaterat fel i en fördefinierad kod i fält 208 ger UTILTS bilaga 1 ERC 42 och A904=208. För SVK-id i NAD/3039 kontrollerar den bilagan att id:t är femsiffrigt. Vid uppenbar feladressering kräver båda EDI-avtalen dessutom att mottagaren omedelbart meddelar den faktiska avsändaren och raderar meddelandet utanför utväxlingsloggen.

**Källbelägg.** PRODAT 26.A rev 4 och 27.A rev 1 §§2.2 och 2.6 s.17–18 och 46–47 för FR/DO och 207/208, §3.2 s.90 för negativt APERAK, §3.3 s.93–95 för A902/A903/A904, bilaga 4 s.122 för mottagarens Ediel-id. APERAK 05.B.5 §§1.2 och 3.2 s.3 och 9 för specialanvisningar och negativ APERAK-regel. UTILTS 25-A-5 §§3.7 och 5.2 s.106–107 samt bilaga 1 s.121–122. T 24.A rev 7 §§5.2.2 och 5.4.4 s.27 och 30. EDI-avtal 2016 och 2026 §4.3 s.5.

[Källa 1](https://www.ediel.se/Portal/Document/3338#page=90) · [Källa 2](https://www.ediel.se/Portal/Document/3378#page=122) · [Källa 3](https://www.ediel.se/Portal/Document/3364#page=121) · [Källa 4](https://www.ediel.se/Portal/Document/3375#page=9) · [Källa 5](https://www.ediel.se/Portal/Document/3314#page=27) · [Källa 6](https://www.ediel.se/Portal/Document/2902#page=5) · [Källa 7](https://www.ediel.se/Portal/Document/3370#page=5)

**Källans omfattning.** De granskade tabellerna tilldelar ingen särskild ERC/A903/A904-kombination till fallet där Ediel-id:t är korrekt formaterat men tillhör en annan aktör.

**Tillämpning i Gridex.** Kontrollera faktisk juridisk mottagare och behörigt ombud innan affärsuppdatering eller utgående kvittens. T §5.4.4 anger att en kvittens ska sändas från det ursprungliga meddelandets destinationsadress och från den aktör meddelandet var adresserat till.

**Berörda LUCKA-rader.** P-35, TK-05-LUCKA, WD-17, RW-08-LUCKA

#### F-002

**Fråga.** Ett mottaget meddelande har avsändarens och mottagarens Ediel-id ombytta i UNB (0004 och 0010), men NAD+MS och NAD+MR är korrekta. Räknas det som fel mottagare? Ska negativt CONTRL, negativt APERAK eller inget negativt svar sändas, och med vilken kod?

**Svar.** Om UNB/0004 och UNB/0010 har bytt plats medan affärsparterna i NAD är korrekta anger UNB fel transportparter. I UTILTS står affärsparterna i NAD+MS/MR och i PRODAT i NAD+FR/DO. T avgränsar CONTRL till UNSM-syntax, där UCI/0083=1 är godkännande och 4 är avvisning på nivån och underliggande nivåer. UCI/0085 används inte i den svenska profilen. I ett CONTRL hämtas S002/S003 och UCI/0020 från originalet. Är originalets referens längre än 14 tecken används de första 14. Ett konstaterat fel mottagare ger negativt APERAK. Vid fel subadress skickas negativt APERAK om möjligt, och när meddelandet inte når en applikation kan negativt CONTRL skickas. Om det också är uppenbart att meddelandet var avsett för en annan EDI-användare kräver avtalens §4.3 omedelbar underrättelse till den faktiska avsändaren och radering utanför utväxlingsloggen.

**Källbelägg.** T 24.A rev 7 §§2.1.1–2.1.3 s.12–16 för kontrollnivå och UCI, §5.2.2 s.27 för ombud och §5.4.4 s.30 för returadress. APERAK 05.B.5 §3.2 s.9 och PRODAT 26.A/27.A §3.2 s.90 för felmottagare och subadress. EDI-avtal 2016 och 2026 §§4.1–4.3 s.5.

[Källa 1](https://www.ediel.se/Portal/Document/3314#page=12) · [Källa 2](https://www.ediel.se/Portal/Document/3375#page=9) · [Källa 3](https://www.ediel.se/Portal/Document/3338#page=90) · [Källa 4](https://www.ediel.se/Portal/Document/3378#page=90) · [Källa 5](https://www.ediel.se/Portal/Document/2902#page=5) · [Källa 6](https://www.ediel.se/Portal/Document/3370#page=5)

**Källans omfattning.** Anvisningarna anger varken negativt CONTRL, negativt APERAK eller avsiktligt uteblivet svar som särskilt utfall för enbart ombytta, syntaktiskt giltiga UNB-identiteter med rätt affärsparter.

**Tillämpning i Gridex.** Håll syntaxbedömning och kontrollen av faktiska parter åtskilda. Utred bolag, ombud och returadress innan motsägelsefulla kuvert får affärseffekter.

#### F-003

**Fråga.** Ett företag som en elproducent har utsett enligt EIFS 2025:1 7 kap. 12 § (roll DGI) ska anmäla start och avslut av mätvärdesrapportering till nätföretaget via Ediel. Vilket PRODAT-meddelande, vilken undertyp och vilken transaktionstyp ska användas (t.ex. Z13 och Z18 med S17)? Krävs elanvändarens godkännande på Mina sidor, och gäller 21-dagarsfristen (Z14N med A76) även i detta fall?

**Svar.** EIFS 2025:1 7 kap. 12 § tredje och fjärde styckena kräver Ediel både för nätföretagets rapportering till det företag som elproducenten har utsett och för företagets start- och avslutsanmälan. UTILTS 25-A-5 anger DGI för rapportering till producentens ombud och DEC för direkt rapportering till producenten av egna värden. Det normala elanvändarflödet är Z13V/S17 för löpande start och Z18V/S17 för begäran om avslut, med 23-DGI-PRODAT i UNB/0026. Elanvändaren ska i det flödet godkänna på Mina sidor och uteblivet godkännande efter tre veckor leder till Z14N/A76. EIFS 12 kap. 9–10 §§ och handboken begränsar den regeln till elanvändarens begäran om delning av dennes mätvärden. För en separat utnämning som avser producentens inmatningsvärden kräver 7 kap. 12 § att elproducenten har utsett företaget och att företaget gör Ediel-anmälan. Paragrafen utsträcker inte treveckors- eller Mina sidor-kravet till detta fall. De bifogade anvisningarna anger ingen egen giltig PRODAT-kombination för just producentens anmälan. Till och med den 31 december 2026 anger mätförordningen (1999:716) 9 a § att rapportering sker på producentens begäran. Elmarknadslagen 10 kap. 4 § och elsystemförordningen 10 kap. 18 § för vidare den skyldigheten från den 1 januari 2027. EIFS 7 kap. 3 § skiljer dessutom inmatning från en elproducent från inmatning från en elanvändare vars berättigade part har godkänts. Att mätpunkten är en inmatningspunkt avgör alltså inte vilken rättslig ansökningsväg som gäller.

**Källbelägg.** EIFS 2025:1 7 kap. 11–12 §§ s.15 och 12 kap. 8–10 §§ s.30–31. U 25-A-5 §3.1.1 fotnot 4 s.16. H 26B §§11.3.2–11.3.5 s.202 och §11.4.1 s.203. P 26.A/27.A §2.1 s.14–15 och fält 322 s.75, T 24.A rev 7 §5.2.3 s.28. Mätförordningen (1999:716) 9 a §, elmarknadslagen (2026:1281) 10 kap. 4 §, elsystemförordningen (2026:1522) 10 kap. 18 § och EIFS 7 kap. 3 §. Prop. 2024/25:32 s.29 förklarar varför producentens rätt regleras separat.

[Källa 1](https://www.riksdagen.se/sv/dokument-och-lagar/dokument/svensk-forfattningssamling/forordning-1999716-om-matning-berakning-och_sfs-1999-716/) · [Källa 2](https://data.riksdagen.se/dokument/sfs-2026-1281.html) · [Källa 3](https://data.riksdagen.se/dokument/sfs-2026-1522.html) · [Källa 4](https://ei.se/om-oss/publikationer/publikationer/foreskrifter-el/2025/foreskrift-eifs-20251) · [Källa 5](https://www.ediel.se/Portal/Document/3378) · [Källa 6](https://data.riksdagen.se/dokument/HC0332)

**Källans omfattning.** EIFS 7 kap. 12 § anger Ediel som format, men de granskade Svenska kraftnät-profilerna anger ingen separat start- eller avslutskombination, Application Reference eller standardiserat utnämningsbevis för producentens egen utnämningsväg.

**Tillämpning i Gridex.** Håll isär rapportering direkt till producenten med DEC, rapportering till producentens utsedda företag med DGI och den berättigade partens tillståndsflöde för elanvändarens uppgifter. Dokumentera producentens utnämning och mätpunkten för rapporteringen.

#### F-004

**Fråga.** Vilken kvittens ska mottagaren sända när en överföring bryter mot paketeringsreglerna: (a) UTILTS med flera UNH eller flera olika NAD+MR i samma överföring (U 25-A-5 s. 48), (b) PRODAT med olika PRODAT-funktioner inom samma UNB–UNZ (P 27.A s. 15)? Ange kvittenstyp, om svaret ges per UNH eller per överföring, samt ERC och A903/A904.

**Delfrågor i CSV-filen**

- Vilken ERC och A903-kod ska negativt APERAK ha när en EDIFACT-överföring blandar PRODAT-meddelanden med olika BGM-funktion (P s. 15)?

**Svar.** (a) Ett UTILTS-kuvert får ha en UNH–UNT och en juridisk NAD+MR. Om UNZ:s räknare är fel blir det negativt CONTRL med UCI/0083=4. Vid korrekt EDIFACT-syntax är överskridandet i sig ett brott mot UTILTS-profilen. Det dokumenterade utfallet för ett fel i ett enskilt meddelandehuvud före första transaktionen är ett negativt APERAK för hela meddelandet med BGM/1001=313. SG1/DOC anger originalets BGM/1001 i A503 och BGM/1004 i A504 när de finns. A505 utelämnas vid huvudfel. UTILTS tillåter A902=41 för obligatorisk uppgift som saknas, 42 för felaktigt innehåll och 100 för godkänt. (b) PRODAT får inte blanda funktioner, alltså olika BGM/1001, inom samma UNB–UNZ. PRODAT använder BGM/1225=27 när hela meddelandet i undantagsfall måste avvisas, och 34 när minst en anläggning läses in. A902=40/A903=102 avser ett oläsbart meddelandehuvud. Vid A902=41 eller 42 anger PRODAT A904 med konkret fältnummer.

**Källbelägg.** UTILTS 25-A-5 §§ 3.6.19–20 s. 48, 5.2–5.3 s. 106–109, SG1/DOC s. 115 och ERC s. 117. Generella tekniska regler 24.A rev 7 §§ 2.1.2–3 s. 12–16. PRODAT 27.A § 2.1 s. 15, fält A903/A904 s. 94–95 och APERAK BGM s. 100.

**Källans omfattning.** UTILTS 25-A-5 och PRODAT 27.A har ingen kontrollrad för de efterfrågade kombinationerna som tilldelar exakt ERC/A903/A904, väljer DOC-referens eller bestämmer antal applikationssvar per UNH respektive kuvert.

**Tillämpning i Gridex.** Kontrollera syntax och paketeringsprofil före affärsimport.

**Berörda LUCKA-rader.** FP-07-LUCKA

#### F-005

**Fråga.** En mottagen UTILTS har giltiga koder i både fält 311 (BPI) och fält 509 (underordnad roll), men kombinationen är oförenlig. Ska negativt APERAK ange A904 = 311 eller 509, och med vilken ERC? (En mottagen UTILTS-ERR utan fält 509 ger ERC 41 med A904 509, se FK-U-F-066-1-16/ERR-LUCKA.)

**Delfrågor i CSV-filen**

- När fält 311 (BPI) och fält 509 (underordnad roll) var för sig är giltiga men inte passar ihop, ska negativt APERAK ange A904 311 eller A904 509, och med vilken ERC?

**Svar.** Standard-BPI:s roll i 311 ska motsvara NAD/3035 i fält 509. En bilateral BPI prövas enligt det avtalade formatet. Ett innehållsfel i meddelandehuvudet ger negativt APERAK med BGM/1001=313. Kodlistans felkod för felaktigt innehåll är ERC 42. A904 ska peka ut det fält som bedömts felaktigt. A509 är rollfältet i kvittensen och har en egen mappning. Om den obligatoriska 509 i ett UTILTS-ERR saknas är utfallet ERC 41, A904 509.

**Källbelägg.** Generella tekniska regler § 5.2.3 s. 27–28. UTILTS 25-A-5 §§ 5.2–5.3 s. 106–109, ERC s. 117, UTILTS-ERR:s fälttabell § 3.7.4 och Bilaga 1 s. 121–123.

**Källans omfattning.** UTILTS Bilaga 1 väljer inget av 311 och 509 som felpekare när båda koderna är giltiga var för sig men bryter likhetsregeln.

**Tillämpning i Gridex.** Validera sambandet före affärsbehandling. Hantera saknat fält med 41/509.

**Berörda LUCKA-rader.** U-06-S2-LUCKA, RU-02-LUCKA

#### F-006

**Fråga.** Vilken kvittensnivå (APERAK eller UTILTS-ERR) och vilken kod (ERC och A904, respektive orsak i STS+E01) gäller för en mottagen UTILTS där (a) BPI-suffixet -T eller -S inte stämmer med upplösningen, (b) kvarts- och månadsvärden eller olika mätmetoder blandas i samma meddelande, (c) flera olika anledningar till transaktionen förekommer i samma meddelande?

**Delfrågor i CSV-filen**

- Vilken kvittensnivå (APERAK eller UTILTS ERR), vilken kod och vilket A904 gäller i UTILTS vid fel BPI-suffix, blandad upplösning eller flera anledningskoder i samma meddelande?
- Vilken kvittensnivå och kod gäller när ett mottaget E66 blandar mätmetoderna E66-T och E66-S i samma meddelande (U s. 42 kräver två meddelanden), och vilket utfall gäller när ett kuvert innehåller flera UNH (se också F-004 a)?

**Svar.** I standard-BPI används -T för kvart eller timme och -S för månad eller år. För dygn används normalt -T och för särskilda profiler kan processtyp eller bilateral BPI styra. Kvarts- och månadsupplösning får inte ligga i samma meddelande. Vid byte mellan E66-T och E66-S efter Z06F sänds två meddelanden med respektive period. Olika avräkningsmetoder får ligga i separata transaktioner inom ett meddelande om mätmetoden är densamma. Alla transaktioner i ett meddelande ska ha samma anledning. Det är krav i anvisningskontrollen. Den kvitteras med negativt APERAK vid innehållsfel. UTILTS-ERR gäller funktionen efter godkänd anvisningskontroll. Direkt testfacit finns för S02 med 60:802 eller 15:802, där ett annat tal än 1 har kombinerats med månadsformat. TGT ger då BGM/1001=313, ERC 42 och A904 508 på transaktionen.

**Källbelägg.** UTILTS 25-A-5 §§ 3.6.11 s. 40, 3.6.13 s. 41–42, 3.6.18–19 s. 47–48, 5.2 s. 106–107 samt Bilaga 1 och 2. Generella tekniska regler § 5.2.3 s. 27–28. TGT U1.2.1/1b s. 83 och Bilaga 1 Testanlägg 1–24, C51.

**Källans omfattning.** UTILTS:s kvittenstabeller anger ingen särskild fältpekare, STS-orsak eller omfattning för vart och ett av de tre efterfrågade paketeringsbrotten.

**Tillämpning i Gridex.** Dela de utgående meddelandena enligt anvisningen.

**Berörda LUCKA-rader.** V15-U-E66-SUFFIX, V15-U-E66-PAKETERINGSORSAK-LUCKA, Svk30-LUCKA, V15-U-E66-MÄTMETODSSKIFTE

#### F-007

**Fråga.** Vilken kvittens och kod ska elleverantören sända när ett mottaget UTILTS S02 har negativt värde i fält 515, när E98 enligt U 25-A-5 s. 132 bara gäller E30 och aggregerade värden? Ska S02 för en dygnsavräknad anläggning utan bilateral överenskommelse avvisas, och i så fall med vilken kod?

**Delfrågor i CSV-filen**

- Vilken kvittensnivå och kod gäller när S02 har negativt värde i fält 515, när U Bilaga 2 s. 132 begränsar teckenkontrollen (E98) till E30 och aggregat?

**Svar.** S02 har tolv icke-negativa månadsenergier. Det gäller även för dygnsavräkning när S02 används efter bilateral överenskommelse. UTILTS-ERR E98 gäller teckenfel i E30 och aggregerade värden. E14 gäller andra dokumenterade funktionella fel där data inte kan lagras efter godkänd anvisningskontroll och ska undvikas när en mer specificerad kod finns. Varken E98 eller E14 har en tabellrad för just negativt 515 i S02. Handboken säger att S02 för dygnsavräkning förutsätter bilateral överenskommelse och att meddelandet utan sådan överenskommelse troligen avvisas med negativt APERAK. Den föreskriver ingen viss ERC och uttrycker ingen ovillkorlig avvisningskvittens. TGT:s funktionsprov för S02 har E87 för fel antal månader och E10 för okänd punkt.

**Källbelägg.** Handboken 26B s. 140–141. U 25-A-5 versionshistorik 25-A-4 s. 6, § 5.2 s. 106–107 och Bilaga 2 s. 130 och 132–133 om E98 och E14. TGT U1.2.2 s. 84 styrker endast E87 för fel antal månader och E10 för okänd punkt.

**Källans omfattning.** De publicerade UTILTS- och TGT-tabellerna tilldelar ingen särskild negativ kvittens och kod till negativt 515 eller utebliven bilateral överenskommelse i S02.

**Tillämpning i Gridex.** Validera att egen S02-prognos är icke-negativ och att bilateral överenskommelse finns för dygnsavräkning.

**Berörda LUCKA-rader.** OBJ-C-SIGN-ERC

#### F-008

**Fråga.** Hur ska mottagaren kvittera ett utbyte där UNA anger andra avgränsare än Ediels fasta tecken: negativt CONTRL, positivt CONTRL och negativt APERAK, eller godtas det? (Utbyte med UNOC:3 utan UNA ger negativt CONTRL enligt T 24.A §4.1.1, se Svk33-SVAR.)

**Svar.** Skicka UNA enligt svensk profil som `UNA:+.? '`, med ett reservblanksteg före apostrofen. Mottagaren kontrollerar att avgränsarna i filen följer den deklarerade UNA och den underliggande EDIFACT-syntaxen. Rätt syntax ger positivt CONTRL med UCI/0083=1. Ett verkligt syntaxfel ger negativt CONTRL med 0083=4. Åtgärdskoden 0083 är separat från felkodsfält 0085, som den svenska profilen inte använder. En annan men konsekvent använd UNA ska alltså bedömas i syntaxkontrollen efter de verkliga syntaxegenskaperna. Avvikelsen från Sveriges fasta tecken är en sändarprofilfråga.

**Källbelägg.** Generella tekniska regler 24.A rev 7 §§ 2.1.2–3 s. 12–16 och § 4.1.1 s. 23. T klassificerar CONTRL som EDIFACT-syntaxkontroll och ger den obligatoriska svenska UNA-sekvensen. Den bifogade testguiden beskriver andra syntaxfel, utan ett särskilt prov för dessa UNA-varianter.

**Källans omfattning.** Generella tekniska regler § 4.1.1 föreskriver UNA vid sändning men tilldelar ingen APERAK-, ERC- eller A904-regel för läsbara alternativa servicetecken eller för ett utbyte utan UNA som fortfarande är syntaxgiltigt.

**Tillämpning i Gridex.** Generera föreskriven UNA och kontrollera faktisk syntax före svensk profilvalidering.

**Berörda LUCKA-rader.** Svk33-LUCKA

#### F-009

**Fråga.** Vilken kvittens och kod gäller när Å, Ä eller Ö förekommer i ett identifierande fält (anläggnings-id, serie-id, mätarnummer, dokument-id) eller i en subadress i UNB? Felet hör till APERAK, men ERC och A903/A904 anges inte.

**Delfrågor i CSV-filen**

- Vilken kvittens (CONTRL eller APERAK), ERC och A903/A904 gäller när Å, Ä eller Ö förekommer i en identifierare (UNB 0004/0010, subadress eller NAD)?

**Svar.** UNOC/ISO 8859-1 innehåller Å, Ä och Ö. Den svenska anvisningen förbjuder tecknen i identifierare, bland annat dokument-id, transaktions-id, anläggnings-id, serie-id, nätområde och mätarnummer, samt i subadresser. Ett förbjudet identifierartecken kan därför ge ett profilfel även om tecknet är giltigt i kodningen. För UTILTS NAD+MS/MR med 1131=SVK krävs fem siffror. Ett läsbart men självständigt ogiltigt identitetsformat i detta fält ger 42/207 för avsändaren eller 42/208 för mottagaren i negativt APERAK på meddelandenivå. I UNB/0004 och 0010 betyder kvalificerare ZZ ett femsiffrigt Ediel-id, 14 GLN och ZZZ EIC. För PRODAT med korrekt mottagare och fel subadress ska negativt APERAK sändas när någon applikation kan svara. Negativt CONTRL får sändas när ingen applikation nås. UTILTS använder ingen subadress.

**Källbelägg.** T §§ 2.1.2, 4.2.1, 5.2.3 och 6, s. 12–13, 24–25, 27 och 34. PRODAT 26.A r4 § 3.2 s. 90. UTILTS Bilaga 1 s. 121–123 för 42 och SVK-format, s. 127 för separata mätarnummerkontroller.

**Källans omfattning.** De bifogade anvisningarna anger ingen egen kod för Å, Ä eller Ö per UNB-id, subadress eller övriga identifierartyper. Fältspecifika formatkontroller gäller där de definierats.

**Tillämpning i Gridex.** Pröva identifieraren mot det deklarerade schemat och välj kvittens efter fellagret.

**Berörda LUCKA-rader.** FW-08-LUCKA

#### F-010

**Fråga.** Ett mottaget PRODAT har samma uppgift upprepad i en och samma anläggning (LIN), t.ex. två CCI++Z13 (fält 223), två RFF+LI (fält 226) eller två DTM+92 utan DTM+93 i Z09D. Vilken ERC och A903/A904 ska ges, och avvisas anläggningen eller hela meddelandet? Gör det skillnad om värdena är lika eller olika?

**Delfrågor i CSV-filen**

- Vilken ERC, A903/A904 och omfattning gäller när ett eget fält, t.ex. CCI++Z13 (223) eller RFF+LI (226), förekommer två gånger i samma objekt, med identiska respektive olika värden?
- Vilken ERC och A904 gäller när samma LI (fält 226) förekommer två gånger i ett Z05LK, eller när LI till frånträdande är lika med LI i inflyttningens Z03LK/Z04LK?
- Vilken ERC och A904 gäller när ett Z09D innehåller två DTM+92 (fält 210) och ingen DTM+93 (fält 211)?
- Vilken ERC, A903/A904 och omfattning (anläggning eller hela meddelandet) gäller när CCI++Z13 (fält 223) eller RFF+LI (fält 226) upprepas i samma objekt, med identiska respektive olika värden?

**Svar.** En dubblett av 223, 226 eller DTM+92 inom samma LIN är inget CONTRL-fel så länge EDIFACT-syntaxen tillåter förekomsterna. PRODAT behandlar anläggningsfel per LIN och godkänner övriga korrekta anläggningar. Kod 27 i APERAK-fält BGM/1225 är en separat regel för när hela meddelandet måste avvisas, exempelvis ett fel före första LIN eller bruten LIN-sekvens. A903 103, 104 och 106 gäller tidigare mottagna meddelanden eller ärenden. De beskriver därför inte två förekomster i en transaktion. 40/A903=109 gäller ett LIN med både DTM+92 och DTM+93. TGT 5.4.1 föreskriver 41/A904=210 eller 211, eller båda, när inget avtalsdatum finns. För flytt använder Z04LK samma LI som Z03LK, och Handbokens exempel ger frånträdandets Z05LK en egen LI även med samma elleverantör. En referens ska vara unik per initierande aktör.

**Källbelägg.** Generella tekniska regler 24.A rev 7 §2.1.2 s. 12–13. PRODAT 27.A §§3.2–3.5 s. 89, 91–95, §3.6 s. 100, bilaga 4 s. 123 och 125. TGT 6.0.6 fall 5.4.1 s. 73. Handboken 26B s. 69–70, exemplet med en elleverantör.

[Källa 1](https://www.ediel.se/Portal/Document/3314#page=12) · [Källa 2](https://www.ediel.se/Portal/Document/3378#page=89) · [Källa 3](https://www.ediel.se/Portal/Document/3378#page=94) · [Källa 4](https://www.ediel.se/Portal/Document/3378#page=100) · [Källa 5](https://www.ediel.se/Portal/Document/3302#page=73) · [Källa 6](https://www.elmarknadshandboken.se/Dokumentation/Texter/NEMHB.pdf#page=71)

**Källans omfattning.** PRODAT §3.5 och bilaga 4 ger ingen särskild ERC eller kvittensnivå för de angivna dubbletterna i ett LIN, och anger ingen skillnad mellan identiska och olika värden.

**Tillämpning i Gridex.** Bevara första och andra förekomsten i avvikelseunderlaget. Kör ingen automatisk affärseffekt för ett tvetydigt objekt. Korrelera LI med initiativtagare, objekt och marknadsprocess.

**Berörda LUCKA-rader.** V18-Z04L-K02-LUCKA, Z05-K-LK-SAME-LI-LUCKA, Z09D-K-DUP-92, Svk9

#### F-011

**Fråga.** Ett mottaget Z04A (Z26, sistahandsleverantör) uppfyller inte förutsättningarna, t.ex. fält 260 är ett område där mottagaren inte är anvisad leverantör eller sistahandsleverantör, eller Z04A kommer före 2027-07-01. Ska mottagaren svara ERC 42 med A904 260 eller ERC 40 med A903 107, och inom vilken tid ska avvisningen ske?

**Delfrågor i CSV-filen**

- Vilken ERC och A903/A904 ska negativt APERAK på Z04A ha när mottagaren inte har rollen anvisad leverantör eller sistahandsleverantör i nätområdet i fält 260: 42 med A904 260 eller 40 med A903 107?
- Vilken ERC och A903/A904 gäller för negativt APERAK på Z04A vid fel marknadshändelse, för tidig anvisning respektive fel aktör?

**Svar.** Ett Z04A för sistahandsleverantör bör avvisas när förutsättningarna saknas. Fält 260 kräver ett giltigt område där leverantören är anvisad eller sistahandsleverantör. För ett konstaterat fel i fältets tillämplighet följer 42/A904=260 av PRODAT:s fältfelregel. 40/A903=107 gäller okänd anläggning eller att aktören inte är knuten till den aktuella anläggningen. Koden beskriver inte behörighet i nätområdesfältet och inte att ett meddelande kom för tidigt. Från 1 juli 2027 upphör Z04A vid vanlig inflytt på elmarknaden. Energiföretagens införandebesked anger att Z04A behålls när elhandlaren går i konkurs eller blir utan balansansvarig och därför inte längre får leverera. Före 1 juli kan Z26 fortfarande vara ett äldre anvisningsfall. Kvittensen ska skickas inom 30 minuter från att meddelandet kom mottagaren till handa.

**Källbelägg.** Bifogade PRODAT 27.A ändringshistorik s. 8, §2.1 s. 15, fält 260 i bilaga 4 s. 125 och §3.5 s. 93–95. Bifogade generella regler §2.2 s. 18. Elmarknadshandboken 26B avser den äldre marknadsprocessen för anvisning, så den ger inget nytt kvittensfacit för sistahandsleverantör. ETG:s publicerade minnesanteckningar den 27 oktober 2026 §4.1 s. 3 bekräftar att Z04A bör avvisas när förutsättningarna saknas. Protokollet anger ingen kod för det materiella felet. Energiföretagen, Anvisningsleverantör och anvisning (Z04A) avskaffas, 4 september 2026, avsnitten Vad innebär det här i praktiken? och Försvinner Z04A helt?

[Källa 1](https://www.ediel.se/Portal/Document/3378#page=8) · [Källa 2](https://www.ediel.se/Portal/Document/3378#page=15) · [Källa 3](https://www.ediel.se/Portal/Document/3378#page=125) · [Källa 4](https://www.ediel.se/Portal/Document/3314#page=18) · [Källa 5](https://www.ediel.se/Portal/Document/3380#page=3) · [Källa 6](https://www.energiforetagen.se/kc/plattformar/elmarknadsutveckling/Aktuellt/anvisningsleverantor-och-anvisning-z04a-avskaffas/)

**Källans omfattning.** PRODAT §3.5 saknar en särskild kod och bevisregel för för tidig eller materiellt felaktig sistahandsanvisning när fält 260 är giltigt.

**Tillämpning i Gridex.** Kontrollera att rätt bolag innehar den aktuella rollen i nätområdet och att det finns en giltig grund för det konkreta övertagandet.

**Berörda LUCKA-rader.** P27-PF-Z04A-260-LUCKA, PRODAT-F7C4506, Z04A-P27-ACK, V32-S-01-LUCKA

#### F-012

**Fråga.** Hur hanteras tillstånd för energidelning som har startats med S17 och är aktiva 2027-04-01, när P 27.A börjar gälla (S19, ”S17 och S18 används ej”)? Ska avslut (Z18 och Z15) ske med S17 eller S19, behålls tillstånds-id (fält 325) och ärendereferens (226), och hur hanteras ett Z15 som kommer efter bytet när Z18 sändes före bytet?

**Delfrågor i CSV-filen**

- Ska ett energidelningstillstånd som etablerats med S17 (E2SE6A) januari–mars 2027 avslutas med Z18S/Z15S och S19 i E2SE7A från 2027-04-01, och hur hanteras en Z15 som kommer efter skiftet när Z18V sändes före?

**Svar.** Januari–mars 2027 använder energidelning S17/E2SE6A i Z13, Z14, Z15 och Z18. PRODAT 26.A undantar S18 och säger att den kommande energidelningstypen ersätter S17 för energidelning. Från 1 april bygger 27.A nya avslut i ett identifierat energidelningsärende som Z18S från DGI och Z15S från nätet, med S19/E2SE7A. Vanlig mätvärdesdelning fortsätter med S17. Referens 325 ska avse det kända tillståndet. Ett Z15 som svarar på Z18 ska återge LI från Z18. Enligt den generella versionsregeln ska mottagaren även kunna hantera föregående version under två veckor från och med 1 april, såvida ingen annan regel hindrar det. Vid omsändning används den då gällande versionen om inget annat avtalats bilateralt.

**Källbelägg.** Bifogade PRODAT 27.A §§2.1–2.3 s. 14–15, 35–36 och bilaga 4 s. 124–125. Bifogade generella regler 24.A §1.4 s. 4 och versionstabell s. 19. PRODAT 26.A r4 §2.3 s. 36, särskilt fotnot 1, belägger S17 före den nya profilen. TGT 6.0.6 prov 9.1.2 på s. 78–79 visar V–V. Arbetsbok PRODAT el 4-0-5, nätägarflik C554/D554 samt D562/D563 visar versionens normala BPI och korrelationsfält.

[Källa 1](https://www.ediel.se/Portal/Document/3378#page=36) · [Källa 2](https://www.ediel.se/Portal/Document/3378#page=125) · [Källa 3](https://www.ediel.se/Portal/Document/3314#page=4) · [Källa 4](https://www.ediel.se/Portal/Document/3314#page=19) · [Källa 5](https://www.ediel.se/Portal/Document/3338#page=36) · [Källa 6](https://www.ediel.se/Portal/Document/3302#page=78) · [Källa 7](https://www.ediel.se/Portal/Document/3300)

**Källans omfattning.** PRODAT 27.A och TGT 6.0.6 innehåller inget prov eller undantag för en påbörjad energidelning där ett redan sänt Z18V får sitt Z15 först efter versionsbytet.

**Tillämpning i Gridex.** Bevara 325 och 226 i Gridex ärende när profilen ändras. Kontrollera dokumenterat syfte och använd aktuell utgående profil för nya meddelanden.

**Berörda LUCKA-rader.** ES-24-LUCKA, KRAV-09923FF, FT-08-LUCKA, SENERGI-R-VERSION-OPEN, V48-U03

#### F-013

**Fråga.** Vilken kvalitetskod (STS+8) ska nätföretaget använda i E66 för ett preliminärt kvartsvärde i en månadsavräknad anläggning, när EIFS 2025:1 kräver att preliminära värden märks? Kod 21 gäller bara dygnsavräkning och 56 får inte användas för preliminära högupplösta värden. Ska serien alls skickas före ordinarie månadsrapport?

**Delfrågor i CSV-filen**

- Vilken kvalitetskod ska användas i E66 för ett preliminärt kvartsvärde i en månadsavräknad mätpunkt?
- Vilken kod och vilket fält ska användas i E66 för ett preliminärt kvartsvärde i en månadsavräknad mätpunkt, och hur ersätts det senare av det slutliga värdet?

**Svar.** Vid ordinarie leverans med saknade slutliga kvartsvärden ska nätföretaget enligt EIFS 7 kap. 5 § rapportera tillförlitligt beräknade preliminära värden och ange vilka som är preliminära och kommer att ersättas. För månadsavräknad uttagspunkt är ordinarie frist till elleverantören femte vardagen i månaden efter leveransperiodens slut. Bestämmelsen utlöser inget extra utskick före ordinarie tidpunkt. F520 är SG11/STS+8/C555/4405. Kod 21 gäller temporära högupplösta värden i dygnsavräkning. 56 betyder slutligt beräknat värde och 46 betyder saknat värde. Preliminära värden ersätts med slutliga uppmätta eller tillförlitligt framställda värden. Rapportera korrigerade värden inom en vardag från tillgänglighet. Vid fortsatt avsaknad i månadsavräkning ska åtgärder vidtas så rapport kan ske senast nästa rapporteringstillfälle. UTILTS:s korrigeringsregel använder samma berörda värdeperiod och nyare registreringstidpunkt i fält 512.

**Källbelägg.** EIFS 2025:1 7 kap. 5 och 7 §§ s. 12–13. UTILTS 25-A-5 §§ 3.6.9 s. 38–39, 3.6.14 s. 44–46 och SG11/STS s. 97.

**Källans omfattning.** UTILTS 25-A-5:s kodvillkor i § 3.6.9 och SG11/STS tilldelar inget F520-värde för en numerisk preliminär kvart i en månadsavräknad anläggning.

**Tillämpning i Gridex.** Bevara preliminär status och slutlig revision som separata värdelägen.

**Berörda LUCKA-rader.** RT-01, V45-VD08-R06, V45-VD08-R07, V44-I03

#### F-014

**Fråga.** Vad ska ett mottaget Z15C innehålla: (a) får status i fält 322 vara A75 när kancelleringen gäller ett ogiltigt tillstånd, eller ska det alltid vara A74; (b) ska transaktionstyp S19 upprepas i Z15C vid energidelning enligt 27.A; (c) ska Z15C bära originalets DTM+693 oförändrat; (d) sänds Z15C också när den berättigade parten återtar ett eget Z18?

**Delfrågor i CSV-filen**

- Används Z15C när DGI har återtagit en tidigare sänd Z18 (rapportavslut), och återupptas nätets mätvärdesrapportering då utan ny Z13?
- Ska ett Z15C återge den ursprungliga Z15:ans DTM+693 (fält 326) oförändrad?
- Vilken status (fält 322) ska Z15C bära, och får A75 (även tillsammans med B79, B80 eller E37 i fält 324) förekomma i Z15C?
- Ska S19 upprepas i Z15C, och vilken status och orsak ska ett S19-avslut (Z15S) ha?

**Svar.** Z15C skickar Z24 i fält 223. S19 identifierar Z15S och hör därför inte till fält 223 på samma Z15C-transaktion. Z15C ska ha den annullerade Z15:ans LI. Exemplet på s. 142–143 visar A74 när tillståndet fortsatt är giltigt, återger originalets DTM+164 och anger E37 som den tidigare upphörandeorsaken. A75 betyder ogiltigt eller saknat tillstånd och finns i den gemensamma Z15-modellen. DTM+693 är valfritt i Z15 och avser när tillståndet skapades. Exemplen P015673 och P015855 med olika LI visar olika tillstånd och utgör inget jämförelsepar för original och annullering. Bilaga 4 tillåter Z24 i Z03, Z04, Z05 och Z15. Där finns ingen Z18C-profil. Handboken använder Z15C när nätet annullerar en felaktig utflytt. En vanlig uppsägning från DGI bekräftas med Z15/B80. I Z15S är A75 koden för ogiltigt tillstånd och fält 324 bär orsaken till att det upphör.

**Källbelägg.** Bifogade PRODAT 27.A s. 35–36, 53, 65–66, 75, 77, 124–125 och 142–143. Annulleringskoden och korrelationen beläggs av bilaga 4 och Z15C-exemplet. Handboken 26B §§11.3.9 och 11.4.1 tryckt s. 203. TGT 6.0.6 §2.5 s. 11 utesluter annulleringsprov.

[Källa 1](https://www.ediel.se/Portal/Document/3378#page=35) · [Källa 2](https://www.ediel.se/Portal/Document/3378#page=125) · [Källa 3](https://www.ediel.se/Portal/Document/3378#page=142) · [Källa 4](https://www.elmarknadshandboken.se/Dokumentation/Texter/NEMHB.pdf#page=204) · [Källa 5](https://www.ediel.se/Portal/Document/3302#page=11)

**Källans omfattning.** PRODAT anger inte om A75 ska godtas i Z15C, om DTM+693 måste kopieras från original-Z15 eller om DGI:s återtag av Z18 leder till Z15C och återstartad rapportering.

**Tillämpning i Gridex.** Bevara korrelationen till den återtagna Z15. Modellera återställning utifrån bekräftad behörighetsstatus. Lägg inte S19 i samma transaktions fält 223 som Z24.

**Berörda LUCKA-rader.** TF-24-LUCKA, FT-17-LUCKA, V31-KOM-074, V31-KOM-076, V31-KOM-077, V31-KOM-078-LUCKA, V48-U11

#### F-015

**Fråga.** Vilken ERC och A903/A904 ska energitjänsteföretaget (DGI) ge när ett mottaget Z15C har en ärendereferens (fält 226) som inte motsvarar något mottaget Z15?

**Delfrågor i CSV-filen**

- Vilken ERC och A903/A904 ska negativt APERAK ha när ett Z15C refererar till ett LI som mottagaren inte känner till?

**Svar.** Z15C ska använda den annullerade Z15:ans LI. När en tidigare Z15 kan identifieras självständigt och det mottagna fältet 226 bevisligen har fel värde, ger den generella regeln 42/A904=226. Den är en annan situation än en LI som inte går att hitta alls. En mottagen LI som finns i den avvisade anläggningen återges som A226 i APERAK, även när LI bestrids. A255 refererar till dokument-id i den mottagna Z15C, inte till den saknade Z15. A903=104 gäller ett redan mottaget ärende och används därför inte för att beskriva själva avsaknaden av ett original.

**Källbelägg.** PRODAT 27.A §§3.3–3.6 s. 92–96, SG1/RFF+ACW s. 102, SG4/RFF+LI s. 107 och bilaga 4 s. 125. TGT 6.0.6 §2.5 s. 11 och test 8.2.1 s. 78 avser en annan meddelandetyp.

[Källa 1](https://www.ediel.se/Portal/Document/3378#page=92) · [Källa 2](https://www.ediel.se/Portal/Document/3378#page=102) · [Källa 3](https://www.ediel.se/Portal/Document/3378#page=107) · [Källa 4](https://www.ediel.se/Portal/Document/3378#page=125) · [Källa 5](https://www.ediel.se/Portal/Document/3302#page=11)

**Källans omfattning.** Den slutna A903-listan i PRODAT §3.5 har ingen kod för ett Z15C utan identifierbart original, och TGT §2.5 undantar annulleringsprov.

**Tillämpning i Gridex.** Lämna tillståndets status orörd tills originalet identifierats. Utvärdera fel mot rätt motpart och tillstånd.

**Berörda LUCKA-rader.** Z1518-K-F226-ORIGINAL-NOTFOUND

#### F-016

**Fråga.** Hur tillämpas 24-timmarskravet i EU 2026/855 (steg 1.13–1.19) på Ediel-flödet vid leverantörsbyte: vilket meddelande startar fristen (Z03L när det sänds eller när nätet tar emot det), vilka meddelanden ska vara sända inom 24 timmar (Z04L, Z05L, Z04A), och räknas fristen i löpande timmar eller per arbetsdag över helg, helgdag och nyårsafton? Finns branschbeskedet (ETG 2026-04-28, ”oavsett dag i veckan”) publicerat?

**Delfrågor i CSV-filen**

- Från 2027-01-01 ska Z04L skickas inom 24 timmar från mottagen Z03L (Elmarknadsutvecklings nyhet 2026-09-04). Räknas fristen löpande även över helg och helgdag, och vilken frist gäller för en Z03L som nätet tar emot 2026-12-31 (EU 2026/855 art. 3 gäller från den dagen)?
- Vilka svenska PRODAT-meddelanden (t.ex. Z03L, Z04L, Z05L) motsvarar stegen 1.13–1.19 i bilagan till EU 2026/855?
- Från 2027-01-01 räknas 24-timmarsfristen för Z04L från mottagen Z03L. Räknas den löpande även över helg och nyårsafton, och i svensk lokal tid?

**Svar.** Från den 1 januari 2027 anger Energiföretagens svenska införandebesked att nätföretaget vid godkänt leverantörsbyte ska sända Z04L inom 24 timmar från den tidpunkt då nätföretaget tog emot Z03L. APERAK-fristen är 30 minuter. Ediels teknikgrupp anger i sitt publicerade protokoll den 28 april 2026 sin tolkning att PRODAT Z04 ska sändas inom 24 timmar oavsett veckodag. Förordning (EEG, Euratom) nr 1182/71 artikel 3.3–4 medräknar helgdagar, lördagar och söndagar som huvudregel och undantar tidsfrister uttryckta i timmar från förskjutning till nästa arbetsdag. EU 2026/855 artikel 1.1 säger att det tekniska bytet ska kunna utföras vilken arbetsdag som helst och ta högst 24 timmar. Det svenska branschbeskedets 24 timmar från mottagningen är en förfluten tid och innehåller inget särskilt uppehåll för helgdag eller nyårsafton. Normal tid i ett Ediel-datumfält ändrar inte längden på de 24 timmarna. Handbok 26B §4.1.8 föreskriver att Z05L till den nuvarande leverantören ska sändas samtidigt som Z04L till den nya leverantören i det beskrivna flödet. Z04A är en annan process. EU-modellens steg omfattar 1.13 bytesbegäran, 1.14 validering, 1.15 resultat till ny leverantör, 1.16 ny leverantör underrättar kunden, 1.17 direkt underrättelse till alla berörda vid validerad begäran, 1.18 registrering av ny leverantör och balansansvarig med rätt ikraftdag samt 1.19 information om ändrade uppgifter i mätpunktsregistret med avtalad ikraftdag. ENTSO-E:s och EU DSO-enhetens vägledning anger att även vid ett framtida byte utförs steg 1.19 inom 24 timmar från steg 1.13. Uppgifterna som utväxlas får verkan från det framtida bytesdatumet. Z03L motsvarar begäran i 1.13, godkänt Z04L utfallet i 1.15 och Z05L den frånträdande leverantörens del av 1.17 i svensk handbok.

**Källbelägg.** Energiföretagen 4 september 2026, Tekniskt leverantörsbyte på 24 h. ETG:s protokoll 28 april 2026 §5, tryckta s. 3, anger veckodagar och refererar till arbetsdagar i EU. EU 2026/855 artikel 1.1, artikel 2.14 och bilagan s. 12 och tabell III.1 s. 16–17. Rådets förordning nr 1182/71 artikel 3.3–4. H 26B §4.1.8 s. 88 om samtidig sändning. P 27.A §2.1 s. 14–15 för Z04A. ENTSO-E och EU DSO Entity, Guidance for the Reporting of National Practices, s. 10–11, för steg 1.19 även vid framtida leveransstart. Ei och Svenska kraftnät, Ei R2026:08, tryckta s. 71, beskriver EU-kravet under arbetsdagar. T 24.A rev 7 s. 11 definierar när kommunikationsöverföringen har fullbordats och §5.2.5 s. 29 anger att UNB har lokal sändningstid.

[Källa 1](https://eur-lex.europa.eu/legal-content/SV/TXT/PDF/?uri=CELEX%3A32026R0855) · [Källa 2](https://www.ediel.se/Portal/Document/3368#page=3) · [Källa 3](https://www.energiforetagen.se/kc/plattformar/elmarknadsutveckling/Aktuellt/tekniskt-leverantorsbyte-pa-24-h/) · [Källa 4](https://ei.se/om-oss/publikationer/publikationer/foreskrifter-el/2025/foreskrift-eifs-20251) · [Källa 5](https://eur-lex.europa.eu/legal-content/SV/TXT/?uri=CELEX%3A31971R1182) · [Källa 6](https://www.svenskforfattningssamling.se/sites/default/files/sfs/2026-11/SFS2026-1849.pdf) · [Källa 7](https://www.ediel.se/Portal/Document/3368) · [Källa 8](https://www.tsodsoplatform.eu/sites/default/files/2026-07/Final_Guidance_Document.pdf#page=11) · [Källa 9](https://ei.se/download/18.4e7c83e1a0ad94097113252/1790774882523/F%C3%B6rslag-om-ett-centralt-datahanteringsverktyg-f%C3%B6r-elmarknaden-Ei-R2026-08.pdf#page=71)

**Källans omfattning.** De publicerade källorna innehåller ingen svensk regel om separat klockslagsgräns för helgdag eller nyårsafton och ingen full svensk mappning av samtliga roller i EU-steg 1.13–1.19. Ei ska rapportera den nationella mappningen senast 1 juli 2027 enligt EU 2026/855 artikel 9.4 och elsystemförordningen 10 kap. 40 §.

**Tillämpning i Gridex.** Mät Z04L:s 24 timmar från nätföretagets verifierade tidpunkt för mottagen Z03L och, i ordinarie leverantörsbyte, sänd Z05L samtidigt som Z04L. Håll APERAK:s 30-minutersregel separat och tillämpa egna processregler för Z04A.

**Berörda LUCKA-rader.** VD01-CAL, P-05-LUCKA, TF-08-LUCKA, GT7-02, Z04L-Z04LK-CONFIRM-3D-LUCKA, Z04L-SWEDISH-24H-2027-01-01-LUCKA, V46-B03-LUCKA, V46-I02, Z05-2027-EU-24H-LUCKA, V46-I03

#### F-017

**Fråga.** Hur ska syftet ”Giltigt tillstånd saknas” (EIFS 2025:1 12 kap.) kodas i PRODAT, när fält 323 bara tillåter B71–B76? Ska en ny kod införas eller A75 i fält 322 användas, och i vilka situationer ska syftet anges?

**Delfrågor i CSV-filen**

- Ska syftet 'Giltigt tillstånd saknas' (EIFS 2025:1) kodas i PRODAT fält 323 i Z13/Z14, och i så fall med vilket kodvärde, när kodlistan bara har B71–B76?

**Svar.** Det finns ingen tillåten PRODAT-kod för det sjunde syftet ”Giltigt tillstånd saknas” i P 26.A rev 4 eller P 27.A rev 1. Fält 323 är SG14/CCI++Z24 följt av CAV, dataelement 7111. När fältet används är de enda koderna B71 samtycke, B72 avtal, B73 rättslig förpliktelse, B74 skydd av grundläggande intresse, B75 myndighetsutövning och B76 intresseavvägning. Fältet ska anges i Z13 för privatkunder, återges i tillämplig Z14 som i mottaget Z13 och utelämnas i Z14N. A75 betyder ogiltigt eller saknat tillstånd, men är statusvärdet i fält 322 under SG14/CCI++Z23 vid Z15. Z14N kan ange någon av statuskoderna A76 och A13. Det finns inget stöd för A75 i fält 323. EIFS 12 kap. 8 § listar sju syften, 9 § kräver giltigt tillstånd före och under rapportering och 11 § kräver att nätföretagets register omfattar de mätvärden som faktiskt gjorts tillgängliga utan ett sådant tillstånd. Sveriges EU-rapport listar samma sjunde värde i informationsobjekt G4 och H4 som text utan Ediel-kod. P 27.A rev 1 gäller från 1 april 2027 och behåller den befintliga kodlistan för det här fältet.

**Källbelägg.** EIFS 2025:1 12 kap. 8–11 §§, tryckta s. 30–31. P 26.A/27.A kap. 2.2, fält 322–323, s. 75–76 och Bilaga 4 s. 125 i P 27.A. Matrisen i fält 323 på s. 76 och Bilaga 4 har B71–B76, oavsett det avvikande allmänt formaterade CAV-exemplet på samma sida. Sveriges rapport enligt EU 2023/1162, Table IV - info obj exchanged, G4 E33/H33 och H4 E39/H39/N39.

[Källa 1](https://ei.se/om-oss/publikationer/publikationer/foreskrifter-el/2025/foreskrift-eifs-20251) · [Källa 2](https://www.ediel.se/Portal/Document/3338) · [Källa 3](https://www.ediel.se/Portal/Document/3378) · [Källa 4](https://www.tsodsoplatform.eu/system/files/2025-07/SE_template%20for%20reporting.xlsx)

**Källans omfattning.** EIFS listar det sjunde syftet men specificerar varken när det ska väljas i en faktisk PRODAT-begäran eller ett kodvärde. Ediel-kodlistorna innehåller ingen publicerad ny kod.

**Tillämpning i Gridex.** Validera angivna fält 323 mot B71–B76. Tillåt A75 enbart på den dokumenterade platsen i Z15. Behandla konstaterat utlämnande utan tillstånd som en separat registerhändelse enligt 12 kap. 11 §.

**Berörda LUCKA-rader.** GP7-06-LUCKA, ES-27-LUCKA

#### F-018

**Fråga.** Från vilken tidpunkt (datum och klockslag) ersätter 24-timmarskravet tredagarsfristen i EIFS 2025:1 11 kap. 6 § och Elmarknadshandboken s. 88 för Z04L/LK och Z05L? Vilken frist gäller för ett Z03L som nätet tar emot 2026-12-30 eller 2026-12-31, och när ändras EIFS och Elmarknadshandboken?

**Svar.** På EU-nivå börjar artikel 3 i EU 2026/855 tillämpas vid början av den 31 december 2026. Artikel 12 anger datumet och artikel 4.2 i EU:s förordning nr 1182/71 anger att en fastställd tillämpningsdag börjar med dagens första timme, klockan 00.00. Det är EU-regelns starttid. Det svenska branschbeskedet från 4 september anger den 1 januari 2027 för högst 24 timmar från mottagen Z03L till godkänd Z04L. I gällande svensk text säger EIFS 11 kap. 6 § tre dagar efter att fullständig anmälan kommit in. 11 kap. 9 § anger tre kalenderdagar för underrättelsen till den befintliga leverantören. H 26B §4.1.8 säger att Z05L i ett vanligt leverantörsbyte sänds samtidigt som Z04L. En Z03L mottagen den 30 december kommer in före EU:s start. Vid en Z03L mottagen den 31 december har artikel 3 börjat tillämpas medan branschbeskedets svenska Z04L-datum ännu inte har inträtt. De publicerade texterna anger ingen regel som knyter de två datumen till en gemensam svensk bryttid för pågående ärenden eller tillämpar den nya Z04L-regeln på Z04LK. Ei anger att befintliga föreskrifter under de gamla bemyndigandena fortsätter gälla oförändrade vid lagbytet den 1 januari och uppdateras successivt. Det är inget besked om att EU-regelns tillämpning skjuts upp. SFS 2026:1849 ger Ei ansvar för svensk rapportering om EU-referensmodellen. EU 2026/855 artikel 9.4 sätter den 1 juli 2027 som rapporteringsdeadline.

**Källbelägg.** EU 2026/855 artiklarna 3, 9.4 och 12 samt bilagan s. 12 och s. 16–17, tabell III.1. Rådets förordning nr 1182/71 artikel 4.2 om första timmen. Energiföretagen 4 september 2026, Tekniskt leverantörsbyte på 24 h. EIFS 2025:1 11 kap. 6 och 9 §§. H 26B §4.1.8 s. 88. Ei:s publicerade föreskriftsregister, inledningen om regelövergången, och Ei:s tidsplan 22 september. SFS 2026:1849 s. 1–2 ändrar elsystemförordningen 10 kap. 21 och 40 §§.

[Källa 1](https://eur-lex.europa.eu/legal-content/SV/TXT/PDF/?uri=CELEX%3A32026R0855) · [Källa 2](https://www.ediel.se/Portal/Document/3368#page=3) · [Källa 3](https://www.energiforetagen.se/kc/plattformar/elmarknadsutveckling/Aktuellt/tekniskt-leverantorsbyte-pa-24-h/) · [Källa 4](https://ei.se/om-oss/publikationer/publikationer/foreskrifter-el/2025/foreskrift-eifs-20251) · [Källa 5](https://eur-lex.europa.eu/legal-content/SV/TXT/?uri=CELEX%3A31971R1182) · [Källa 6](https://ei.se/om-oss/lagar-och-regler/foreskrifter/foreskrifter---el) · [Källa 7](https://ei.se/om-oss/nyheter/2026/2026-09-22-nya-ellagar-och-ny-forordning--sa-har-jobbar-ei) · [Källa 8](https://www.svenskforfattningssamling.se/sites/default/files/sfs/2026-11/SFS2026-1849.pdf)

**Källans omfattning.** De publicerade originalen anger varken svensk övergångsregel för pågående Z03L över 30–31 december, viss klockslagsgräns per mottagning, en ny egen frist för Z04LK eller datum för nya lydelser av EIFS 11 kap. 6 § och H 26B. EU:s rapporteringsdeadline den 1 juli 2027 fastställer inte dessa uppgifter.

**Tillämpning i Gridex.** Tillämpa den fastställda 24-timmarsregeln på det ordinära Z04L-svaret och skilj EU:s tillämpningsdatum från det svenska branschbeskedets datum. Redovisa ett svenskt årsskiftesfall som övergångsfall när ingen publicerad särskild ärendefrist anges.

#### F-019

**Fråga.** Skickar nätföretaget något PRODAT den 2027-07-01 för en kund som har anvisat avtal och som enligt lag (2026:1282) 25 § stannar hos samma elleverantör? Vilket PRODAT-meddelande och vilken transaktionstyp (t.ex. Z04A med Z26) används när en sistahandsleverantör tar över en uttagspunkt enligt elmarknadslagen 11 kap. 26–27 §§, och när en leveransskyldig leverantör tar över inmatning enligt 11 kap. 28 §?

**Delfrågor i CSV-filen**

- Hur ska övergångsfallen i 21–26 §§ lagen (2026:1282) kommuniceras i PRODAT (Z04A eller Z26), och skickas något PRODAT 2027-07-01 för kunder med anvisat avtal?
- Vilket PRODAT-meddelande och vilken undertyp ska användas när en leverantör enligt lag tar över inmatningen i en anläggning (11 kap. 28 § elmarknadslagen)?

**Svar.** Till och med den 30 juni 2027 ska den systemansvariga enligt införandelagen 21–24 §§ fortsatt anvisa elleverantör till en elanvändare utan leveransavtal. Den leverantören ska vara rättvist, transparent och icke-diskriminerande utsedd. Den äldre anvisningsprofilen är Z04A med Z26. Från den 1 juli ska befintliga anvisade kunder fortsätta hos samma leverantör på villkor ur dess marknadsförda utbud enligt 25–26 §§. Avtalet får inte ha ett tidsbestämt kWh-pris eller en uppsägningstid över 14 dagar. Leverantören ska snarast informera kunden om avvecklingen, nu tillämpade villkor, egna avtalsalternativ och var oberoende prisinformation finns. Själva övergången är en villkorsändring hos samma leverantör och 25–26 §§ föreskriver inget PRODAT från nätet för den. Energiföretagen anger att Z04A finns kvar för undantagsfallen konkurs eller bortfallet balansansvar efter 1 juli, medan vanlig ny anvisning och Z04A på inflytt upphör. I det nya övertagandeflödet anger PRODAT 27.A för underrättelse till sistahandsleverantör funktionen Z04, undertyp A, fält 223 som SG14/CCI++Z13 och CAV+Z26, samt i fält 260 ett nätområde där mottagaren verkligen är sistahandsleverantör. Enligt elmarknadslagen 11 kap. 26–28 §§ ska det nya balansbortfallsflödet anmälas dagen efter återställandefristens utgång eller så snart som möjligt när återställandefrist saknas eller avbryts. Sistahandsleverantören övertar leveransen i uttagspunkt eller mottagandet i inmatningspunkt. Elsystemförordningen 11 kap. 2 § kräver att nätet snarast informerar både berörda elanvändare och producenter om övertagaren. Z04D/Z70 är den befintliga profilen för mottagningspliktig leverantör. Handbok 26B förbjuder Z04A vid inflytt på en produktionsanläggning i det befintliga inflyttningsflödet. Fält 513 för riktning används i Z13 och tillämplig Z14. Z04-kolumnen har streck för fältet, så profilen anger inget E18 i Z04A för att markera inmatning. 100 000-kWh-villkoret i 12 kap. 4 § gäller leverans på elanvändarens begäran i en uttagspunkt. 11 kap. 28 § anger inget sådant villkor för det särskilda övertagandet.

**Källbelägg.** SFS 2026:1282 21–26 §§, SFS 2026:1281 11 kap. 26–29 §§ och SFS 2026:1522 11 kap. 2 §. P 27.A §2.1 s. 14–15, fält 223 s. 66 och Bilaga 4 fält 260 s. 125. H 26B §4.1, tryckta s. 73 för befintligt inflyttningsflöde vid produktionsanläggning. Energiföretagen 4 september 2026, Försvinner Z04A helt? ETG 27 oktober 2026 §4.1 s. 3 för Z04A endast vid uppfyllda förutsättningar. P 27.A §2.2 s. 22 för fält 513. Elmarknadslagen 1 kap. 5 § definierar leveranspunkt som uttags- eller inmatningspunkt. Jämför 12 kap. 4 § med 11 kap. 28 och 30 §§.

[Källa 1](https://data.riksdagen.se/dokument/sfs-2026-1282.html) · [Källa 2](https://data.riksdagen.se/dokument/sfs-2026-1281.html) · [Källa 3](https://data.riksdagen.se/dokument/sfs-2026-1522.html) · [Källa 4](https://www.ediel.se/Portal/Document/3378) · [Källa 5](https://www.energiforetagen.se/kc/plattformar/elmarknadsutveckling/Aktuellt/anvisningsleverantor-och-anvisning-z04a-avskaffas/) · [Källa 6](https://www.ediel.se/Portal/Document/3380) · [Källa 7](https://www.ediel.se/Portal/Document/3378#page=22)

**Källans omfattning.** P 27.A:s Z04A-tabell specificerar generella fält för sistahandsleverantören. De granskade Ediel-originalen saknar ett tillämpningsexempel som visar produktionsuppgifter och exakt profil för övertagande av inmatning enligt 11 kap. 28 §.

**Tillämpning i Gridex.** Skapa ingen Z04A-överföring av det gamla avtalet enbart till följd av villkorsövergången. Begränsa det nya Z04A/Z26-flödet till materiellt styrkt sistahandsövertagande och rätt nätområde.

**Berörda LUCKA-rader.** Ö-03, Z04A-P27-INJECTION

#### F-020

**Fråga.** Vilken teckenkodning (t.ex. ISO 8859-1 eller UTF-8) och vilket radslut (CRLF eller LF) ska AI- och BI-listor ha? AI-listan 14.A.3 kap. 3 anger bara semikolon som avskiljare och filtypen .csv.

**Delfrågor i CSV-filen**

- Hur rättas ett Z09F vars giltighetsdatum redan har passerat, och vilken teckenkodning och vilket radslut gäller för AI- och BI-filer?

**Svar.** AI-listan 14.A.3 använder .csv från 1 oktober 2025, semikolon som fältavskiljare och avslutande semikolon på varje detaljrad oavsett radslut. Filformatets versionsvärde är fortfarande Ver20140401. ISO 8859-1 i T gäller UNOC/EDIFACT och UTF-8 i T gäller XML. För den kopplade Z09F-frågan anger Handboken att ett felaktigt Z09F rättas med Z09G, samma datum och mätmetod Z03. Den anger samtidigt att både Z09F och Z09G ska ha dagens datum eller ett framtida datum. De två villkoren kan uppfyllas samtidigt så länge Z09F-datumet inte har passerat.

**Källbelägg.** AI-listan 14.A.3 §1.4 s.4, §§2.2 och 3.1–3.2 s.7–10, exemplen §§4.1–4.2 s.11. T 24.A rev 7 §§6.1 och 6.3 s.34–36, §7.1 s.36 och bilaga A.1.1–A.1.2 s.40. Elmarknadshandboken 26B §§4.1.14 och 4.3.2 tryckt s.96 och 104–105. PRODAT 26.A/27.A för 216 (SG8/DTM+157/203) och 217 (Z04 respektive Z03).

[Källa 1](https://www.ediel.se/Portal/Document/3344#page=8) · [Källa 2](https://www.ediel.se/Portal/Document/3314#page=34) · [Källa 3](https://www.elmarknadshandboken.se/Dokumentation/Texter/NEMHB.pdf#page=106) · [Källa 4](https://www.ediel.se/Portal/Document/3378#page=51)

**Källans omfattning.** CSV-anvisningen föreskriver varken teckenkodning eller CRLF/LF, och den beskrivna Z09G-rättningen har ingen särregel för ett datum som redan passerat.

**Tillämpning i Gridex.** Lås avskiljare och fältgränser enligt AI-/BI-anvisningen. Lägg ett redan passerat Z09F-datum för handläggning. En lokal kodningsprofil kan dokumenteras som ett Gridex- eller motpartsval.

**Berörda LUCKA-rader.** R-Z09F-X-001-LUCKA

#### F-021

**Fråga.** Vid energidelning begär energitjänsteföretaget (DGI) tillgång till mätvärden med Z13S även för överlåtarens produktionsanläggning. Ska överlåtaren godkänna begäran på nätföretagets Mina sidor inom 21 dagar på samma sätt som en elanvändare, och sänds Z14N med A76 om godkännandet uteblir?

**Delfrågor i CSV-filen**

- Hur ska överlåtaren godkänna datatillgången till produktionsmätvärden, och hur tolkar vägledningen Z09D för produktionsavtal vid energidelning (vägledningen s. 4)?
- Ska överlåtaren i en energidelning själv godkänna energitjänsteföretagets åtkomst till produktionsmätvärden på nätföretagets Mina sidor?

**Svar.** Ja, i vägledningens scenarier 3, 4 och 6 ska överlåtaren godkänna på nätföretagets Mina sidor när förvärvarens elhandelsföretag behöver åtkomst till produktionsanläggningens värden. Företaget skickar Z13 och använder PRODAT 27.A:s DGI/Z13S och E18 i fält 513 från 1 april 2027. För en elanvändare som matat in och vars mätvärden en berättigad part begär anger EIFS 7 kap. 3 § och 12 kap. 10 § att tillstånd ska godkännas inom tre veckor från att den berättigade parten meddelat nätet. Handboken anger Z14N/A76 vid uteblivet godkännande i den processen. För ett företag som en elproducent utsett enligt det separata flödet anger EIFS 7 kap. 12 § start-/avslutsanmälan och rapportering via Ediel. Vägledningens Z09D avser produktionsavtalet för återstående produktion när avtalet ska fortsätta gälla även om överlåtaren byter elhandelsföretag för konsumtionsanläggningen.

**Källbelägg.** PRODAT 27.A §§2.2–2.3 och modeller s. 30, 33–34, 36, fält 513 och 322 s. 74–75 och Z14N-exempel s. 142. EIFS 2025:1 7 kap. 3 och 12 §§ s. 11 och 15, samt 12 kap. 9–10 §§ s. 30–31. Handboken 26B §§11.3.2 och 11.3.5 s. 202. Energiföretagen, Energidelning – vägledning version 2026-09-21, s. 4–5, steg 4 och 5.

[Källa 1](https://www.ediel.se/Portal/Document/3378#page=33) · [Källa 2](https://www.ediel.se/Portal/Document/3378#page=36) · [Källa 3](https://www.ediel.se/Portal/Document/3378#page=75) · [Källa 4](https://ei.se/om-oss/publikationer/publikationer/foreskrifter-el/2025/foreskrift-eifs-20251) · [Källa 5](https://www.elmarknadshandboken.se/Dokumentation/Texter/NEMHB.pdf#page=203) · [Källa 6](https://www.energiforetagen.se/4a728a/globalassets/plattformar/elmarknadsutveckling/2026/energidelning-vagledning-version-2026-09-21.pdf#page=4)

**Källans omfattning.** Energidelning – vägledning steg 5 och EIFS 7 kap. 12 § anger ingen egen treveckorsfrist eller Z14N/A76-regel för varje överlåtare oberoende av om den inmatande elanvändarens process i EIFS 12 kap. 10 § gäller.

**Tillämpning i Gridex.** Registrera begärd produktionsriktning och erforderligt tillstånd. Aktivera dataåtkomst först när det aktuella tillståndet har verifierats.

**Berörda LUCKA-rader.** V48-PRO-DATA-START-LUCKA, V48-B06-LUCKA

#### F-022

**Fråga.** Vilken ERC och A903 ska ges när ett mottaget Z09E eller Z06E (E34) avser annat än dödsfall eller konkurs och det saknas bilateral överenskommelse mellan parterna?

**Delfrågor i CSV-filen**

- Vilken ERC och A903 ska negativt APERAK ha när en Z06E skickas med stöd av en bilateral överenskommelse som inte finns med mottagaren?

**Svar.** Svara negativt APERAK med A902=40, A903=110 och ifylld A905 när ett E34-flöde som kräver bilateral överenskommelse skickas av en motpart som saknar den. Handboken föreskriver avvisning för både Z09E och Z06E när överenskommelsen som krävs för annan användning saknas. Avsaknad av ett nödvändigt avtal är ett uttryckligt exempel i kod 110. Konkursens kundstatuskod behandlas i F-067.

**Källbelägg.** PRODAT 26.A §2.6 s. 67 respektive PRODAT 27.A §2.6 s. 66, samt båda versionernas §3.5 s. 94–95. Handboken 26B §§4.4.2 och 4.4.4 s. 113–114 anger avvisning för respektive Z09E och Z06E.

[Källa 1](https://www.ediel.se/Portal/Document/3378#page=66) · [Källa 2](https://www.ediel.se/Portal/Document/3378#page=94) · [Källa 3](https://www.ediel.se/Portal/Document/3338#page=94) · [Källa 4](https://www.elmarknadshandboken.se/Dokumentation/Texter/NEMHB.pdf#page=114)

**Tillämpning i Gridex.** Kontrollera bilateral rätt per huvudman, motpart, riktning, meddelandetyp och avsett användningssätt.

**Berörda LUCKA-rader.** E34-K-BILAT-OTHER-PARTY-LUCKA

#### F-023

**Fråga.** Hur ska nätföretaget svara på ett korrekt och behörigt UTILTS-Request (E73) när den begärda serien helt eller delvis saknas fast punkt och period är giltiga: tomt E66, UTILTS-ERR (vilken orsakskod och vilket fält 531) eller bara positivt APERAK? Får ett svar med glapp skickas som flera transaktioner per sammanhängande intervall? Hur kopplas svaren när två begäranden med olika 203/505 gäller samma serie och period, när svaret inte återger 203/505?

**Delfrågor i CSV-filen**

- Hur ska nätföretaget svara på en E73-begäran från DDQ när den begärda serien saknas helt: tomt E66, UTILTS ERR (med vilken kod i F531) eller APERAK, och avslutar svaret begäran?
- Hur ska nätföretaget svara på en behörig E73-begäran när hela den begärda serien saknas men punkt och period är giltiga: tomt E66, UTILTS ERR (med vilken kod) eller APERAK, och inom vilken frist?

**Svar.** E73 används efter bilateral överenskommelse för att begära saknade validerade E66- eller S02-värden. Ett värdesvar ska skickas också om uppgifterna redan har lämnats. APERAK/UTILTS-ERR för själva begäran följer de ordinarie kvittensreglerna och 30-minutersfristen. Ett positivt APERAK bekräftar att begäran är mottagen och lagrad i applikationen. En tom E66-transaktion är ingen giltig leverans av värden i svensk el-UTILTS, som enligt § 3.6.11 ska innehålla energivolym. Fält 531 i UTILTS-ERR är SG5/STS+E01/C556/9013. E87 gäller en transaktion där period, upplösning och observationsantal inte stämmer. Orsakskoden E73 i samma lista betyder fel måttenhet. För ett avvisat E73 återger ERR den ursprungliga dokumentreferensen via RFF+E73:<203> och transaktionsreferensen via RFF+TN:<505>. Ett normalt värdesvar E66 har egna 203/505. RFF+TN i E66 används för tillämplig PRODAT-ärendereferens. BPI återger samma process men skiljer inte två identiska begäranden åt. § 3.6.18 medger vissa korta perioder eller glapp när meddelandet som besvaras själv hade kortare period eller saknade observationerna.

**Källbelägg.** UTILTS 25-A-5 §§ 3.3 s. 27–28, 3.6.11–12 s. 40–41, 3.6.18 s. 47–48, 3.7.3–4 s. 62–67, SG6/RFF s. 86, kap. 4 s. 101 och Bilaga 2 s. 132. Generella tekniska regler § 5.2.4 s. 29.

**Källans omfattning.** UTILTS:s E73-avsnitt och felkodstabell innehåller ingen särskild 531-kod, leveransfrist, slutmarkör, generell glappdelning eller obligatorisk värdesvarskorrelation för en behörig begäran om helt eller delvis saknade värden.

**Tillämpning i Gridex.** Skilj kvittensstatus och värdeleverans. Bevara både 203 och 505 och matcha E66 bara entydigt.

**Berörda LUCKA-rader.** V43-REQ-R10-LUCKA, UTILTS-OPEN-NODATA, R-E73-X-001

#### F-024

**Fråga.** När ett energitjänsteföretags Ediel-avtal upphör och senare återupprättas, upphör då befintliga Z14V-tillstånd så att nytt Z13 och nytt godkännande från elanvändaren krävs, eller kan rapporteringen återupptas på samma tillstånds-id (fält 325)?

**Svar.** Efter faktiskt upphört Ediel-avtal i DGI-rollen ska nätet stoppa pågående rapportering och avvisa nya Z13 med negativt APERAK från den dag som anges. Energiföretagens branschanvisning säger uttryckligen att ett nytt Ediel-avtal behöver följas av ett nytt avtal med nätföretaget. Därefter skickas nya Z13 och kunden godkänner enligt ordinarie process. Återstart sker därmed genom nytt godkännande och det tillstånd som nätföretaget bekräftar i Z14, utan automatisk återstart på tidigare fält 325. Det gäller faktiskt avtalsupphörande och nyteckning. EDI-avtalet 2026 gäller alla från den 1 januari 2027 enligt Svenska kraftnäts övergångsbesked.

**Källbelägg.** Energiföretagen, Avtal, fakturering och övergångsperiod, version 2025-05-30 s.2, avsnitten om uppsagt respektive nytecknat Ediel-avtal. H 26B §§11.2–11.2.3 s.200 och §11.4.4 s.203. EIFS 12 kap. 9–10 §§. P 27.A fält 325 s.80.

[Källa 1](https://www.energiforetagen.se/49c4f2/globalassets/plattformar/elmarknadsutveckling/2025/genomforandeforordningen/avtal-fakturering-och-overgangsperiod_ver-2025-05-30.pdf#page=2) · [Källa 2](https://www.energiforetagen.se/fragor-vi-driver/listsida/elnatsfragor/tillgangliggorande-av-matvarden/) · [Källa 3](https://www.elmarknadshandboken.se/Dokumentation/Texter/NEMHB.pdf) · [Källa 4](https://ei.se/om-oss/publikationer/publikationer/foreskrifter-el/2025/foreskrift-eifs-20251) · [Källa 5](https://www.ediel.se/Portal/Document/3378) · [Källa 6](https://www.ediel.se/info/2026edielavtal/1/2314)

**Tillämpning i Gridex.** Avsluta pågående utlämning vid styrkt avtalsupphörande. Använd ny nätöverenskommelse, nytt Z13 och nytt kundgodkännande för återstart. Det tidigare tillstånds-id:t används inte som genväg till förnyat utlämnande.

#### F-025

**Fråga.** Hur rättas ett felaktigt Z09F vars giltighetsdatum redan har passerat, när Z09F och Z09G inte får ha retroaktiv tidpunkt? Får ett Z09G ha samma, nu passerade, datum, och ska nätet då svara positivt eller negativt (vilken ERC och A903)?

**Delfrågor i CSV-filen**

- Får ett Z09G med samma, nu passerade, giltighetsdatum användas för att återta ett Z09F trots spärren mot retroaktiva datum, eller vilken rättelseväg gäller?

**Svar.** Använd Z09G med samma giltighetsdatum som Z09F och mätmetod Z03 när det datumet fortfarande är idag eller senare. Handboken förbjuder retroaktiva tidpunkter i både Z09F och Z09G och säger också att Z09 saknar annulleringsförfarande. Regeln att återge samma datum och förbudet mot retroaktivitet kan inte båda uppfyllas när det tidigare datumet passerat. Om ett insänt datum i fält 216 bedöms otillåtet följer 42/A904=216 av den generella fältfelregeln.

**Källbelägg.** Handboken 26B §4.3.2 s. 104–105, texten sträcker sig över sidbrytningen. PRODAT 27.A §2.2 s. 18, §3.5 s. 93–95 och bilaga 4 s. 123 hänvisar till Handboken för fält 216.

[Källa 1](https://www.ediel.se/Portal/Document/3378#page=18) · [Källa 2](https://www.ediel.se/Portal/Document/3378#page=93) · [Källa 3](https://www.ediel.se/Portal/Document/3378#page=123) · [Källa 4](https://www.elmarknadshandboken.se/Dokumentation/Texter/NEMHB.pdf#page=105)

**Källans omfattning.** Handboken §4.3.2 beskriver inget undantag och ingen separat rättelseväg eller kvittens för ett återtag med ett redan passerat ursprungsdatum.

**Tillämpning i Gridex.** Skicka samma datum och Z03 när datumet ännu är tillåtet. Ta upp redan passerad datumrättelse med nätföretaget inom det aktuella ärendet.

**Berörda LUCKA-rader.** Z09F-G-K-UNDO-F-PAST

#### F-026

**Fråga.** Vilken ERC (och A903 eller A904) ska elhandelsföretaget ange i negativt APERAK på en mottagen Z04L eller Z04LK som nätet enligt anvisningen inte borde ha skickat, till exempel för en Z03 som redan avvisats med negativt APERAK?

**Svar.** Nätet får inte skicka Z04 för en anläggning som nätet avvisat med negativt APERAK för motsvarande Z03. När Z04 kommer före en försenad positiv APERAK för Z03 beskriver anvisningen ett normalt ordningsfall som inte ska ge fel i sig. A903=104 avser ett redan mottaget liknande meddelande, exempelvis ett tidigare Z04 med samma anläggning, kund, leverantör och LI. En tidigare avvisad Z03 är inte det förhållandet. A904=226 anger ett fel i LI och gäller inte som generell invändning mot att ett läsbart och rätt refererat Z04 kom i fel ärendestatus.

**Källbelägg.** Bifogade PRODAT 27.A §3.2 s. 89, Ordningsföljd, samt §3.5 s. 93–95. TGT 6.0.6 fall 1.4.2 s. 43–44.

[Källa 1](https://www.ediel.se/Portal/Document/3378#page=89) · [Källa 2](https://www.ediel.se/Portal/Document/3378#page=93) · [Källa 3](https://www.ediel.se/Portal/Document/3302#page=43)

**Källans omfattning.** PRODAT §3.5 och TGT 6.0.6 anger ingen särskild ERC/A903/A904 för ett Z04 till en faktiskt avvisad Z03.

**Tillämpning i Gridex.** Stoppa ändringen när Z03 för samma motpart, anläggning och LI är avvisad. Håll isär avvisad Z03 och väntan på positiv APERAK.

**Berörda LUCKA-rader.** Z04L-LK-PROV-ORIGINAL-REJECTED

#### F-027

**Fråga.** Fälten 214, 218 och 259 är obligatoriska i Z04 ”om mätarställningar skickas i MSCONS/UTILTS” (Uppgifter i PRODAT Q38, Q51 och Q62). Hur avgör mottagaren av Z04 om villkoret är uppfyllt, och vilket APERAK gäller om fälten då saknas?

**Svar.** Räkneverkskod 259 i elmarknadens Z04 anger att mätarställningar kommer i UTILTS. Då krävs också 214 (konstant) och 218 (antal siffror). Vid fastställt obligatoriskt fält som saknas används 41/A904=214, 218 respektive 259 med A905. TGT 1.4.2 visar uttryckligen 41/214 på testkund 13. EIFS 7 kap. 1 § kräver mätarställningar vid leveransperiodens början och slut, med undantag för mätare med ström- eller spänningstransformator. När mottagaren har tillförlitliga uppgifter om aktuell mätare och rapporteringsfall kan den därför bedöma detta villkor. Frånvaron av alla tre i ett enskilt Z04 visar inte om nätet utelämnat en uppgift som annars var obligatorisk.

**Källbelägg.** PRODAT 26.A/27.A §2.2 s. 19–21 och §3.5 s. 93–96. Uppgifter i PRODAT 26-A, fliken Uppgifter i PRODAT, Q38, Q51 och Q62. TGT 6.0.6 fall 1.4.2 s. 43–44. EIFS 2025:1 7 kap. 1 § s. 10.

[Källa 1](https://www.ediel.se/Portal/Document/3378#page=19) · [Källa 2](https://www.ediel.se/Portal/Document/3378#page=93) · [Källa 3](https://www.ediel.se/Portal/Document/3361) · [Källa 4](https://www.ediel.se/Portal/Document/3302#page=44) · [Källa 5](https://ei.se/om-oss/publikationer/publikationer/foreskrifter-el/2025/foreskrift-eifs-20251)

**Källans omfattning.** PRODAT anger ingen separat signal i Z04 som avslöjar ett utelämnat fält 259 när både 259 och övrigt underlag för rapporteringsplikten saknas.

**Tillämpning i Gridex.** Kontrollera obligatoriska registerfält när de triggas av 259 eller när en separat styrkt regel för den aktuella anläggningen fastställer att ställningar ska skickas.

#### F-028

**Fråga.** Vilken ERC och A904 (223 eller 202) ska negativt APERAK ha när ett Z14 har S18 som svar på ett Z13 med S17, eller S17 som svar på ett Z13 med S18?

**Svar.** Z13V/S17 motsvaras av ett positivt Z14V/S17, och Z13VH/S18 av positivt Z14VH/S18. Ett nekat affärssvar är Z14N/Z96. När svaret kan kopplas säkert till originalet och bara undertypen har bytts, är den felaktiga uppgiften fält 223. Den generella fältfelregeln ger då A902=42, A904=223 och ifylld A905. Fält 202 har fortfarande rätt meddelandefunktion Z14.

**Källbelägg.** Bifogade PRODAT 27.A §2.1 s. 14–15, figurerna på s. 33–34, §2.6 s. 65–66, §3.5 s. 93–95 och bilaga 4 s. 124–125. TGT 6.0.6 fall 8.1.1 och 8.1.3 s. 76–77 bekräftar de två giltiga paren, inte en omkastad undertyp.

[Källa 1](https://www.ediel.se/Portal/Document/3378#page=33) · [Källa 2](https://www.ediel.se/Portal/Document/3378#page=65) · [Källa 3](https://www.ediel.se/Portal/Document/3378#page=124) · [Källa 4](https://www.ediel.se/Portal/Document/3302#page=76)

**Källans omfattning.** TGT 8.1.1 och 8.1.3 verifierar de två giltiga paren, utan ett separat certifieringsprov för den omkastade undertypen.

**Tillämpning i Gridex.** Matcha Z14 mot rätt Z13 och kontrollera att undertyp och begärd rapporteringsprofil stämmer innan tillståndet blir aktivt.

**Berörda LUCKA-rader.** Z1314-K-TRANS-SWAPPED

#### F-029

**Fråga.** Ett Z15 har ärendereferens (fält 226) från ett tillstånd och tillstånds-id (fält 325) från ett annat. Ska mottagaren svara ERC 42 med A904 226 eller 325, eller ERC 40 med A903 (vilken kod)?

**Svar.** Fält 325 ska vara ett känt tillstånds-id. Fält 226 ska återge LI i motsvarande Z18 när ett sådant finns. Om det korrekta originalet fastställer vilket av de mottagna värdena som är fel ger fältfelregeln 42/A904=226 respektive 42/A904=325 med ifylld A905. A226 är en annan uppgift och återger mottaget LI i APERAK när det finns i den kvitterade anläggningen. Ändra inget av tillstånden när två i sig kända värden pekar på olika tillstånd och originalet inte visar vilken uppgift som avviker.

**Källbelägg.** Bifogade PRODAT 27.A bilaga 4 s. 125 samt §3.5 s. 93–95. Z15V-exemplet s. 142 visar fält 226 och 325 på samma anläggning. TGT PRODAT Bilaga 1 nätägarflik D562 och D563 visar att Z15V i prov 6.2.2 återger motsvarande uppgifter från Z18V.

[Källa 1](https://www.ediel.se/Portal/Document/3378#page=125) · [Källa 2](https://www.ediel.se/Portal/Document/3378#page=93) · [Källa 3](https://www.ediel.se/Portal/Document/3378#page=142) · [Källa 4](https://www.ediel.se/Portal/Document/3300)

**Källans omfattning.** PRODAT bilaga 4 och den slutna A903-listan anger ingen prioritet mellan två motstridiga kända 226/325 och ingen särskild A903-kod för kombinationsfelet.

**Tillämpning i Gridex.** Ändra inget av de två tillstånden innan ett entydigt samband till rätt ärende, mätpunkt och motpart har styrkts.

**Berörda LUCKA-rader.** Z1518-K-F226-A209

#### F-030

**Fråga.** Får ett Z13S (S19, energidelning) enligt P 27.A ha retroaktivt startdatum i fält 302, hur långt bakåt, och vilket APERAK-utfall gäller om det inte är tillåtet? P 27.A Bilaga 4 s. 123 förbjuder bara framtida datum i Z13VH.

**Delfrågor i CSV-filen**

- Får ett Z13S från 2027-04-01 ange ett retroaktivt startdatum, och hur ska nätet då svara?

**Svar.** Fält 302 i Z13S anger rapportstart i SG8/DTM+90 och tidsformat 203. PRODAT 27.A:s Z13S-exempel har rapportstart efter sänddatum. Bilaga 4:s förbud mot framtida startdatum gäller uttryckligen Z13VH. Handbokens treårsgräns för ordinarie Z13V/VH och EIFS rätt till mätvärdeshistorik anger ingen retroaktiv start för Z13S. Ett faktiskt validerat ogiltigt datum i 302 skulle enligt den generella fältfelregeln ge 42/A904=302.

**Källbelägg.** Bifogade PRODAT 27.A §2.2 s. 18, §2.3 s. 36, §2.6 s. 50 och bilaga 4 s. 123, exempel s. 139. Handboken 26B §11.3 s. 201. EIFS 2025:1 12 kap. 8–9 §§ s. 30–31 gäller de tillstånds- och historikfrågor som anges där.

[Källa 1](https://www.ediel.se/Portal/Document/3378#page=36) · [Källa 2](https://www.ediel.se/Portal/Document/3378#page=123) · [Källa 3](https://www.ediel.se/Portal/Document/3378#page=139) · [Källa 4](https://www.elmarknadshandboken.se/Dokumentation/Texter/NEMHB.pdf#page=202) · [Källa 5](https://ei.se/om-oss/publikationer/publikationer/foreskrifter-el/2025/foreskrift-eifs-20251)

**Källans omfattning.** PRODAT 27.A §2.3, bilaga 4 och Handbokens Z13-process anger ingen retroaktiv gräns eller särskild APERAK-kod för Z13S.

**Tillämpning i Gridex.** Låt den ospecificerade retroaktiva energidelningsstarten gå till handläggning. Skapa inte retroaktiva fakturaeffekter enbart av ett begärt DTM+90.

**Berörda LUCKA-rader.** V48-U01

#### F-031

**Fråga.** Hur ska mottagaren kvittera (CONTRL, APERAK eller UTILTS ERR, med vilken kod) ett UTILTS som helt saknar BPI i UNB 0026?

**Svar.** Om UTILTS saknar obligatoriskt fält 311 i UNB/0026 är den dokumenterade felklassen saknad obligatorisk applikationsuppgift. Bilaga 1 ger negativt APERAK med ERC 41 och A904 311. Huvudfelet kvitteras för hela meddelandet med BGM/1001=313 och A905 MANDATORY FIELD MISSING. Använd A503 och A504 om originalets BGM-värden finns och utelämna A505. UNB/0026 är villkorligt i EDIFACT-syntax. Ett i övrigt syntaxgiltigt kuvert ger därför positivt CONTRL. UTILTS-ERR gäller ett annat kontrollsteg efter godkänd anvisningskontroll.

**Källbelägg.** UTILTS §§ 3.7.1/2 s. 49/53, 5.2–5.3 s. 106–109, ERC och FTX s. 117–118, Bilaga 1 s. 121. Generella tekniska regler §§ 2.1.2 och 4.2.1 s. 12–13 och 25.

**Källans omfattning.** Anvisningen kräver samtidigt att A311 i APERAK matchar originalets BPI och specificerar inget ersättningsvärde eller särskilt svarskuvert när originalets BPI saknas.

**Tillämpning i Gridex.** Klassificera 41/311 före import och bygg ingen ersättnings-BPI från en gissad roll.

**Berörda LUCKA-rader.** RU-06-LUCKA

#### F-032

**Fråga.** Ska A509 i negativt UTILTS-APERAK återge en otillåten rollkod från originalets fält 509 (t.ex. BY), eller ska A509 utelämnas?

**Svar.** Negativt UTILTS-APERAK för otillåtet BY i 509 har ERC 42, A904 509 och A905 INCORRECT DATA BY. U visar segmentet `FTX+AAO++509::260+INCORRECT DATA BY'`. BY ska alltså återges i feltexten A905. För A509 gäller två skilda utsagor samtidigt. § 5.3 och SG3/NAD säger att rollen hämtas från originalet när 509 finns. SG3:s tillåtna A509-koder innehåller inte BY. Om originalet saknar 509 säger villkoret att A509 utelämnas.

**Källbelägg.** U § 5.3 s. 109 och APERAK § 5.5 SG3/NAD s. 116 listar tillåtna A509 och säger att rollen anges om källfältet finns. UTILTS § 3.9 SG5/NAD s. 79 för BY och Bilaga 1 s. 121–123 för 42/509. § 5.5, FTX-exemplet s. 118, ger A904 och A905 för just BY utan att visa hela APERAK-huvudet. Den engelska guiden ger samma exempel.

**Källans omfattning.** Exemplet med BY visar FTX men inget SG3/NAD. Reglerna löser inte motsägelsen när den befintliga ursprungskoden saknas i den utgående rollkodlistan.

**Tillämpning i Gridex.** Registrera originalvärdet i A905 och i internt inspektionsunderlag. Ersätt det inte med en gissad giltig roll.

**Berörda LUCKA-rader.** AP-UTILTS-A509

#### F-033

**Fråga.** Vilket värde i F520 (STS+8) förväntas i portalprovet för månadsfallet, när TGT Bilaga 1 bara anger tim och dygn?

**Svar.** F520 ska vara 46, `STS+8+46'`, för månadsprovet med saknad energi där F516=`NULL`. Det står uttryckligen i testanläggning 7, C233–C234, i U2.1.4/1.4b och testanläggning 43, C151–C152, i U5.1.3. Testen förväntar positivt APERAK 312/100. För ett godkänt avläst månadsvärde utelämnas STS+8. Månad är en period eller upplösning och ger ingen egen kvalitetskod.

**Källbelägg.** UTILTS 25-A-5 §§ 3.6.9 s. 38–39 och SG11/STS s. 97. TGT 6.0.6 s. 90 och 106. TGT Bilaga 1 el 3.1.0, Testanlägg 1–24 C233–C234 och Testanlägg 40–57 C151–C152. Exempel 1g s. 17–19.

**Källans omfattning.** Proven för NULL anger ingen F520-kod för ett numeriskt preliminärt kvartsvärde i månadsavräkning. Det är det separata fallet i F-013.

**Tillämpning i Gridex.** Använd 46 enbart för det saknade värdet. Utelämna statussegmentet vid godkänt avläst värde.

**Berörda LUCKA-rader.** V45-PORTAL-R04

#### F-034

**Fråga.** Ska motparten efter skiftet till E2SE7A 2027-04-01 känna igen LI och tillstånds-ID (fält 325) från ärenden som påbörjades i E2SE6A, och ska svaret återge det ursprungliga LI?

**Svar.** Återge samma LI från Z13 i motsvarande Z14, från Z18 i motsvarande Z15 och från annullerad Z15 i Z15C. Fält 325 ska vara känt i Z15 och Z18. Kodversionen i UNH är en separat uppgift. Varken PRODAT:s referensregler eller den allmänna tvåveckorsregeln ersätter 226 eller 325 vid ett versionsskifte. TGT:s ordinarie exempel bekräftar att ett Z15 återger båda referenserna från Z18. Bevara därför de ursprungliga referenserna i ärendet när protokollversionen ändras.

**Källbelägg.** Bifogade PRODAT 27.A §2.2 s. 23, bilaga 4 s. 125. Generella regler §1.4 s. 4. Det normala Z15V-exemplet s. 142 anger samma LI som i ursprungligt Z18. PRODAT 26.A §2.3 s. 36 fotnot 1 belägger S17 i den äldre energidelningsprofilen. TGT PRODAT el 4-0-5, nätägarflik D562/D563, visar återanvändning i prov 6.2.2 utan versionsbyte.

[Källa 1](https://www.ediel.se/Portal/Document/3378#page=125) · [Källa 2](https://www.ediel.se/Portal/Document/3378#page=142) · [Källa 3](https://www.ediel.se/Portal/Document/3314#page=4) · [Källa 4](https://www.ediel.se/Portal/Document/3338#page=36) · [Källa 5](https://www.ediel.se/Portal/Document/3300)

**Källans omfattning.** Referensreglerna styr identiteten, medan TGT 6.0.6 saknar ett prov för Z18V som avsåg energidelning före 1 april och ett efterföljande Z15 efter skiftet.

**Tillämpning i Gridex.** Bevara affärsreferenserna oberoende av UNH-version och ändra enbart tekniskt profilvärde för ny utsändning enligt gällande anvisning.

**Berörda LUCKA-rader.** BD-01-LUCKA, ES-33, MC-14-LUCKA

#### F-035

**Fråga.** När ingår Z09B i TGT:s testsystem, och hur ska Z09B provas så länge det ligger utanför (TGT 6.0.6 §2.5)?

**Svar.** TGT 6.0.6 §2.5 säger att Z09B tills vidare inte ingår. Under tiden kan ett lokalt eller bilateralt prov byggas från PRODAT-exemplet med funktionen Z09, transaktionstyp CAV+Z27, nätområdes-id, rätt ny balansansvarig, giltighetsdatum och LI. Transporten kvitteras enligt CONTRL-reglerna. Handboken anger APERAK som applikationssvar och inget UTILTS enbart på grund av Z09B. Ett sådant prov utgör ingen TGT-certifiering.

**Källbelägg.** TGT 6.0.6 §2.5 s. 11. PRODAT 27.A s. 30, 114–115 och 135, Z09B-exemplet. Generella regler §§2.1–2.2 s. 12 och 18. Svensk Elmarknadshandbok 26B §4.2.3 s. 100 samt processkarta PK42.

[Källa 1](https://www.ediel.se/Portal/Document/3378#page=30) · [Källa 2](https://www.ediel.se/Portal/Document/3378#page=135) · [Källa 3](https://www.ediel.se/Portal/Document/3314#page=12) · [Källa 4](https://www.ediel.se/Portal/Document/3302#page=11) · [Källa 5](https://www.elmarknadshandboken.se/Dokumentation/Texter/NEMHB.pdf#page=101)

**Källans omfattning.** TGT 6.0.6 anger varken när Z09B tas in eller någon officiell ersättningsprovning.

**Tillämpning i Gridex.** Prova syntax, data, datum, avsändare, mottagare, nätområde, positiv och negativ APERAK i isolerad testmiljö. Märk provresultatet med provform.

**Berörda LUCKA-rader.** Z09B-R-TGT

#### F-036

**Fråga.** I vilket Ediel-meddelande och fält anges den andel av inmatningen som ska tillgodoräknas en mottagare i energidelning?

**Svar.** PRODAT 26.A §2.3 förbereder energidelning från 1 januari 2027 med Z13/Z14/Z15/Z18. Den anger kvartsvärden och att S18 inte används. PRODAT 27.A inför S19 i fält 223 från 1 april 2027. Fält 513 är typ av anläggning eller riktning, kodad E17, E18 eller E19. Fält 506 identifierar energiprodukten, aktiv energi. Varken P 26.A, P 27.A eller den bifogade UTILTS-profilens fälttabeller avsätter ett fält för mottagarens andel av uppmätt inmatning. Det finns alltså inget sådant Ediel-fält i det tillhandahållna paketet. Rapporterad energivolym i UTILTS är ett mätvärde och dokumenterar inte den avtalsmässiga andelen. Enligt elsystemförordningen 13 kap. 11 § ska motsvarande andel dras av från samma kvarts uttag. Propositionen anger att andelen för respektive elanvändare ska lämnas i anmälan till elleverantören. Förordningens §5 räknar upp anmälans minimiuppgifter utan att ange en Ediel-kod eller ett standardfält för andel. För själva UTILTS-mätvärdesleveransen anger Ediels teknikgrupp E23, Periodic Meter Reading, till rollen energitjänsteföretag. Det dokumenterar rapporteringsorsaken och mottagarrollen för uppmätt energi.

**Källbelägg.** P 26.A och 27.A §2.3 s.36–37, fält 223, fält 506–513 och bilaga 5. U 25-A-5 §3.7.2 s.52 ff. för E66 och §3.9 för värdefälten. SFS 2026:1522 13 kap. 5 och 11 §§ och prop. 2025/26:240 s.150 samt 153–154. UTILTS 25-A-5 §3.1.1 och ETG:s minnesanteckningar §5.1 s. 4–5 från mötet den 24 september 2026 anger mätvärdesleverans till energitjänsteföretag och rapporteringsorsak E23.

[Källa 1](https://data.riksdagen.se/dokument/sfs-2026-1522.html) · [Källa 2](https://www.riksdagen.se/sv/dokument-och-lagar/dokument/proposition/nya-lagar-om-elsystemet_hd03240/html/) · [Källa 3](https://www.ediel.se/Portal/Document/3338) · [Källa 4](https://www.ediel.se/Portal/Document/3378) · [Källa 5](https://www.ediel.se/Portal/Document/3364) · [Källa 6](https://www.ediel.se/Portal/Document/3377#page=4)

**Källans omfattning.** Varken PRODAT 26.A, PRODAT 27.A eller UTILTS 25-A-5 definierar meddelande eller fält för att lämna andelen i anmälan till elleverantören.

**Tillämpning i Gridex.** Lagra avtalad andel separat som ett underlag för energidelning kopplat till inmatnings- och uttagspunkt och andelens giltighet. Använd fält 506 och 513 för de betydelser Ediel definierar.

**Berörda LUCKA-rader.** V48-SE-F-SHARE-LUCKA

#### F-037

**Fråga.** Vilket värde ska CONTRL ange i UNB 0026 när originalets 0026 (Application Reference) är tomt?

**Svar.** CONTRL använder exakt samma UNB/0026 som originalet, och UCI återger originalets interchange-id och parter. För ett original-id längre än 14 tecken används de första 14. Om originalets 0026 är tomt finns ingen BPI att kopiera. Generella tekniska regler föreskriver samtidigt att 0026 används alltid i PRODAT och UTILTS med tillhörande CONTRL. En tom applikationsreferens ändrar inte i sig den underliggande EDIFACT-syntaxen, där fältet är villkorligt.

**Källbelägg.** T § 2.1.3 s. 16, § 4.2.1 s. 25 och § 5.2.3 s. 29. För UTILTS saknad BPI, se U 25-A-5 Bilaga 1 s. 121.

**Källans omfattning.** Generella tekniska regler §§ 4.2.1 och 5.2.3 anger både användningskravet och kopieringsregeln men ger inget standardvärde eller undantag för en tom originalreferens.

**Tillämpning i Gridex.** Knyt svaret till originalet med UCI och verifierad returväg. Gissa ingen BPI.

**Berörda LUCKA-rader.** KRAV-7E88640-LUCKA

#### F-038

**Fråga.** Motsvarar avtalsnumren AVTAL 2015/1169 och AVTAL/5686 Ediel-avtalen (ombudsavtalen) från 2016 respektive 2026?

**Svar.** EDI-avtal 2016 har numret AVTAL 2015/1169. EDI-avtal 2026 har numret AVTAL/5686. Båda är huvudavtal mellan Svenska kraftnät och EDI-användaren. Ett ombud ska vara godkänt av Svenska kraftnät i förväg, ha ett avgränsat och anmält ansvarsområde och teckna eget EDI-avtal. EDI-användaren behåller sitt ansvar för informationsutbytet och avtalar separat med ombudet om det inbördes ansvaret. 2026 års §2.2 anger dessutom att ombud bara får företräda aktörer med EDI-avtal. Den nya mallen togs i bruk 1 juli 2026 och gäller för alla aktörer från 1 januari 2027 enligt Edielportalen. Individuellt börjar 2016 års avtal gälla vid undertecknandet. Avtalet 2026 börjar enligt §14.1 gälla efter godkända tester och båda parters underskrift.

**Källbelägg.** Svenska kraftnäts EDI-avtal 2016 och 2026, försättsbladen s.1, §§2.1–2.2 s.3–4 och §14.1 s.9. Edielportalens sida EDI-avtal (2026) anger införandedatumen.

[Källa 1](https://www.ediel.se/Portal/Document/2902) · [Källa 2](https://www.ediel.se/Portal/Document/3370) · [Källa 3](https://www.ediel.se/Info/2026edielavtal)

**Tillämpning i Gridex.** Registrera bolagets huvudavtal och ombudets uppdrag separat, med tillämplig avtalsversion och faktiska signerings- och godkännandedatum.

**Berörda LUCKA-rader.** OM-06-LUCKA

#### F-039

**Fråga.** Vad ska A255 innehålla i negativt PRODAT-APERAK när det mottagna meddelandet saknar BGM 1004 (fält 203), och vilken ERC/A903 gäller?

**Svar.** Om BGM-segmentet finns och det enda felet är att BGM/1004 saknas, ger den allmänna EDIFACT-kontrollen positivt CONTRL, UCI/0083=1. BGM/C106 och dess dataelement 1004 är villkorade i UNECE D.97A. Ediel kräver däremot 1004 som fält 203 i PRODAT:s applikationsprofil. För saknat obligatoriskt applikationsfält är den generella felmappningen A902=41, A904=203 och A905 med beskrivning. A903=102 hör till A902=40 när huvudet faktiskt är oläsbart. A255 ska återge just det mottagna PRODAT:s BGM/1004 i SG1/RFF+ACW/C506/1154 och är obligatoriskt även i negativt APERAK. Vid saknad originalreferens kan därför 41/203 inte ensamt bilda ett profilgiltigt APERAK. De båda TGT-exemplen ger negativt CONTRL för meddelanden med felaktigt UNT-antal och saknat BGM/1004 samtidigt.

**Källbelägg.** P 26.A rev 4 och P 27.A rev 1, §2.6 (26.A s. 44 och 27.A s. 43) (BGM 1004, fält 203), §3.3 s. 92–96 (A255, 40/102, 41 och A904), §3.5 s. 102 (referensen måste vara det kvitterade PRODAT-meddelandets dokumentnummer), bilaga 4 s. 122 (203 ska vara ifyllt). T 24.A rev 7 §§2.1–2.1.2 s. 12–13 skiljer syntaktisk kvittens från applikationskontroll. Svensk TGT 6.0.6, test 1.5.1 s. 47 och 4.5.1 s. 67, demonstrerar samma kombination med två fel i Z04 respektive Z03. UNECE UN/EDIFACT D.97A Segment Directory, BGM position 020 och C106/1004.

[Källa 1](https://www.ediel.se/Portal/Document/3338#page=102) · [Källa 2](https://www.ediel.se/Portal/Document/3378#page=102) · [Källa 3](https://www.ediel.se/Portal/Document/3314#page=12) · [Källa 4](https://www.ediel.se/Portal/Document/3302#page=47) · [Källa 5](https://www.ediel.se/Portal/Document/3302#page=67) · [Källa 6](https://service.unece.org/trade/untdid/d97a/trsd/trsdbgm.htm) · [Källa 7](https://www.ediel.se/Portal/Document/3338#page=44) · [Källa 8](https://www.ediel.se/Portal/Document/3378#page=43)

**Källans omfattning.** PRODAT-anvisningen anger inget alternativt värde för obligatoriska A255 när BGM/1004 saknas.

**Tillämpning i Gridex.** Behandla det isolerade felet som ett PRODAT-profilfel efter syntaxkontrollen. Bygg A255 endast från verkligt BGM/1004.

**Berörda LUCKA-rader.** FP-04-LUCKA

#### F-040

**Fråga.** Finns ett TGT- eller AGT-provfall för E66 med månadsenergi per kvart utan ställningar (transformatorundantag), och vilket F311 ska det ha?

**Svar.** Ja till den tekniska kombinationen. EIFS tillåter att start- och slutmätarställningar utelämnas för ström- eller spänningstransformatormätare. En månadsavräknad kvartserie har fält 508 lika med 15/806 och F311=23-DDQ-E66-T till elhandelsföretag, eller 23-DGI-E66-T till energitjänsteföretag i det behöriga flödet. Kvartupplösningen styr suffixet även för hel månadsperiod. TGT U2.1.5 och U5.1.4 samt EDIFACT-exempel 1h visar hel månad och kvartsvärden med mätarställningar. TGT U2.1.7/7BA och U5.1.5b visar kvartsvärden utan mätarställningar för dygnsavräkning. Det förväntade positiva svaret i dessa TGT-prov är APERAK 312/100.

**Källbelägg.** EIFS 2025:1 7 kap. 1 § s. 10. U § 3.2.4 fig. 13 s. 25, §§ 3.6.18–19 s. 47–48 och F311 s. 53. TGT s. 90–91 och 107, testarbetsbokens Testanlägg 8 och 17 på leverantörsfliken och Testanlägg 44 och 46 på nätägarfliken. C230 i testanlägg 46 anger en hel dygnsperiod. AGT § 3 och exempel 1h och 3b.

**Källans omfattning.** TGT 6.0.6, testarbetsboken och AGT 5.0.0 visar inget eget publicerat prov som kombinerar hel månad, 15/806 och utelämnade mätarställningar på grund av transformatorundantaget.

**Tillämpning i Gridex.** Bygg F311 efter roll och upplösning. Använd undantaget när mätaren är dokumenterat behörig för det.

**Berörda LUCKA-rader.** V45-PORTAL-R03

#### F-041

**Fråga.** Ska kravet i P 26.A s. 67 och P 27.A s. 66 att koden Z26 (Z04A) "i övrigt" bara får användas efter bilateral överenskommelse läsas så att det också gäller Z04A vid anvisning enligt lag (Handboken s. 75, EIFS 11 kap. 12 §) och för sistahandsleverantör (P 27.A s. 15), eller gäller kravet bara andra användningar av Z26?

**Svar.** Vid vanlig anvisning är nätets meddelande till den avtalade anvisningsleverantören Z04A, med CCI++Z13 och CAV+Z26 i fält 223. Handboken 26B §4.1.2 anger Z04A tidigast dagen efter inflytt. EIFS 11 kap. 12 § anger att nätet ska underrätta anvisningsleverantören inom tre kalenderdagar efter att nätet fick kännedom om påbörjat energiuttag utan föreskriven leveransanmälan. Nätet och anvisningsleverantören har ett avtal om att leverera el på skäliga villkor i det flödet. Från den 1 juli 2027 upphör ordinarie anvisning på elmarknaden. Z04A/Z26 finns kvar för övergång till sistahandsleverantör i de undantagsfall som avser konkurs respektive förlorat balansansvar. Anvisning 27.A kräver ett giltigt område där mottagaren har den aktuella rollen i fält 260 och anger att ett Z04A bör avvisas när förutsättningarna saknas. Samma anvisning använder orden i övrigt om bilateral överenskommelse för Z26. Den definierar inget ytterligare separat tekniskt avtal i det namngivna flödet och anger ingen uttrycklig generell undantagsklausul för Z26.

**Källbelägg.** PRODAT 26.A r4 §2.6 s. 66–67. PRODAT 27.A r1 s. 8, §2.1 s. 15, §2.6 s. 65–66 och bilaga 4 s. 123 och 125. Elmarknadshandbok 26B §4.1.2 tryckta s. 74–75 och EIFS 2025:1 11 kap. 12 §. Införandelag 2026:1282 1 och 21–24 §§ samt 2026 års tillämpliga ellag (1997:857) 9 kap. 3 § för vilken ordning som gäller till och med den 30 juni 2027. Elmarknadslag 2026:1281 11 kap. 26–27 §§. Energiföretagens införandebesked 4 september 2026 under Försvinner Z04A helt? och Ediels teknikgrupp 27 oktober 2026 §4.1 s. 3.

[Källa 1](https://www.ediel.se/Portal/Document/3338#page=67) · [Källa 2](https://www.ediel.se/Portal/Document/3378#page=66) · [Källa 3](https://www.ediel.se/Portal/Document/3380#page=3) · [Källa 4](https://data.riksdagen.se/dokument/sfs-2026-1282.html) · [Källa 5](https://www.energiforetagen.se/kc/plattformar/elmarknadsutveckling/Aktuellt/anvisningsleverantor-och-anvisning-z04a-avskaffas/)

**Källans omfattning.** PRODAT §2.6 anger inget exempel som avgränsar orden i övrigt för Z26 och nämner inget separat tekniskt avtal för de två lagfallen från 1 juli 2027.

**Tillämpning i Gridex.** Kontrollera händelsedatum, marknadsprocess, nätområde och leverantörsroll för Z04A. Modellera rättsligt leveransåtagande och bilaterala tekniska överenskommelser som separata uppgifter. Se F-011 för kvittens när villkoren inte uppfylls och F-019 för inmatningsövertagande.

**Berörda LUCKA-rader.** Z04A-BILAT-CLARIFICATION

#### F-042

**Fråga.** Ska ett elhandelsföretag som tar emot en BI-lista vid en strukturförändring i ett nätavräkningsområde (Elmarknadshandboken 26B avsnitt 4.3.6, s. 107–109) kvittera listan eller på annat sätt bekräfta den till elnätsföretaget? Hur och inom vilken tid ska elhandelsföretaget meddela avvikelser som det hittar i listan? AI-listan 14.A.3 §1.1 säger bara att upptäckta avvikelser ska utredas innan något uppdateras.

**Svar.** Vid ändrat anläggnings-id eller nätavräkningsområde sänder elnätsföretaget BI-lista till berörda aktörer. För en ordinarie förändring i nätavräkningsområdets struktur ska nätföretaget sända listan till aktörer med aktiva leveranser senast dagen före rapportering av preliminära andelstal enligt den nya strukturen och igen efter ikraftträdandet, i god tid före den första periodiska mätvärdesrapporteringen. Elhandlaren stämmer av mot sina uppgifter och utreder upptäckta avvikelser före uppdatering. Handboken anger telefon eller e-post vid fel i kommunikationen. Avtalens §§6.1–6.2 kräver mottagningsbekräftelse om parterna kommit överens om den för typen eller om Ediel-anvisningen kräver den. EIFS 2025:1 1 kap. 4 § anger 30 minuter för kvittens av de Ediel-meddelanden som bestämmelsen träffar.

**Källbelägg.** Elmarknadshandboken 26B §4.3.2 tryckt s.104, §4.3.6 s.107–109 samt §10.1.5 s.189. AI-listan 14.A.3 §§1.1–1.2 s.3 samt §§3.2 och 4.2 s.9–11. EIFS 2025:1 1 kap. 4 § s.2 och T 24.A rev 7 §§2.1–2.2 s.12 och 18. EDI-avtal 2016 och 2026 §§6.1–6.2, s.5–6 respektive s.6.

[Källa 1](https://www.elmarknadshandboken.se/Dokumentation/Texter/NEMHB.pdf#page=108) · [Källa 2](https://www.elmarknadshandboken.se/Dokumentation/Texter/NEMHB.pdf#page=190) · [Källa 3](https://www.ediel.se/Portal/Document/3344#page=3) · [Källa 4](https://ei.se/om-oss/publikationer/publikationer/foreskrifter-el/2025/foreskrift-eifs-20251) · [Källa 5](https://www.ediel.se/Portal/Document/2902#page=5) · [Källa 6](https://www.ediel.se/Portal/Document/3370#page=6)

**Källans omfattning.** BI-processen och AI-/BI-anvisningen anger ingen särskild kvittens, obligatorisk kanal eller svarstid för elhandlarens återkoppling om en sakavvikelse i BI-listan.

**Tillämpning i Gridex.** Registrera mottagandet internt. Stäm av inom rätt bolag och kontrollera avvikande eller okända uppgifter före uppdatering. En särskild bilateral kvittens kan aktiveras med stöd av den överenskommelsen.

**Berörda LUCKA-rader.** VS-4306

### Energimarknadsinspektionen

#### F-043

**Fråga.** EIFS 2025:1 1 kap. 4 § kräver att mottagaren uppmärksammas på saknad kvittens inom tre vardagar. Från vilken tidpunkt räknas de tre vardagarna: avsändningen, ankomsten till mottagarens EDI-system eller när 30-minutersfristen för kvittens har löpt ut?

**Delfrågor i CSV-filen**

- Från vilken tidpunkt räknas de tre vardagarna när kvittens saknas: från meddelandets ankomst, från att 30-minutersfristen för kvittens löpt ut, eller från en annan tidpunkt?

**Svar.** För de Ediel-meddelanden som omfattas av EIFS 2025:1 7–11 kap. har avsändaren ansvar för att kontrollera att meddelandet kvitterats och uppmärksamma mottagaren på saknad kvittens inom tre vardagar. I 1 kap. 4 § andra stycket börjar den separata 30-minutersfristen när meddelandet kommit mottagaren tillhanda. Tredje stycket utlöser uppföljning vid saknad kvittens, men skriver inte att trevardagarsfristen ska räknas från avsändning, mottagning eller exakt 30 minuter efter mottagning. Lördagar, söndagar, andra allmänna helgdagar, midsommarafton, julafton och nyårsafton räknas inte som vardagar enligt 1 kap. 2 §. Lag (1930:173) 1–2 §§ innehåller allmänna regler för viss slutdagsberäkning och anger ingen starttid för uppföljningen i EIFS. Ei:s föreskriftsregister anger att befintlig EIFS fortsätter gälla oförändrad vid regelövergången den 1 januari 2027.

**Källbelägg.** EIFS 2025:1 1 kap. 2 och 4 §§, tryckta s. 2. T 24.A rev 7 §7.7.1 om utväxlingslogg. Lag (1930:173) om beräkning av lagstadgad tid 1–2 §§. Ei:s föreskriftsregister, inledningen om rättslig kontinuitet från 1 januari 2027.

[Källa 1](https://ei.se/om-oss/publikationer/publikationer/foreskrifter-el/2025/foreskrift-eifs-20251) · [Källa 2](https://www.ediel.se/Portal/Document/3314) · [Källa 3](https://data.riksdagen.se/dokument/sfs-1930-173.html) · [Källa 4](https://ei.se/om-oss/lagar-och-regler/foreskrifter/foreskrifter---el)

**Källans omfattning.** Föreskriftens tredje stycke ger ingen särskild klockslagsregel för starttidpunkten vid saknad kvittens.

**Tillämpning i Gridex.** Spara sändnings-, mottagnings- och kvittenstider och följ upp utebliven kvittens. Den vanliga kvittensens 30-minuterstidpunkt mäts från tillhanda, medan tre vardagar är den separata uppföljningsfristen.

**Berörda LUCKA-rader.** R-Z01-X-002-LUCKA, R-Z06F-X-012-LUCKA, R-UTILTS-X-014-LUCKA

#### F-044

**Fråga.** Har Ei beslutat eller remitterat föreskrifter med stöd av elsystemförordningen (2026:1522) 13 kap. 4, 8 och 10 §§, alltså om hur elleverantören ska hantera anmälningar om energidelning (t.ex. bekräftelse och om den får lämnas till en utsedd organisatör), om anmälans innehåll (andel, flera andelar) och om registret? Ange EIFS-nummer och ikraftträdande.

**Delfrågor i CSV-filen**

- Kommer Ei att föreskriva handläggningsfrist, kvittens- och avvisningskod, fält för andelen, urval vid flera konkurrerande andelar och rättelseförfarande för energidelning, och från när?

**Svar.** Från den 1 januari 2027 ska en mottagare anmäla start och avslut till sin eller sina elleverantörer. När förutsättningen i 13 kap. 1 § andra stycket är uppfylld ska anmälan även gå till elleverantören för produktions- eller lagringsfastigheten. Överlåtaren ska anmäla till sin eller sina elleverantörer. En utsedd organisatör kan göra föreskrivna anmälningar på deltagarnas uppdrag enligt elmarknadslagen 14 kap. 9 §. Det ändrar inte de mottagare som anges i förordningen. Anmälan enligt 13 kap. 1 § första stycket ska på heder och samvete ange produktions- och förbrukningsanläggningarnas elområden, om energidelning är överlåtarens huvudsakliga kommersiella eller yrkesmässiga verksamhet och balansansvarig i inmatningspunkten. Om överlåtaren eller förvärvaren är juridisk person ska antal anställda, årsomsättning och balansomslutning anges. En anmälan enligt 1 § andra stycket eller 3 § ska enligt 6 § ange att anläggningen används för energidelning och att den inmatade elen är delad. Leverantören kan begära komplettering enligt 7 § och ska enligt 9 § föra ett uppdaterat register med berörda inmatnings- och uttagspunkter. Paragraferna 4, 8 och 10 ger Ei rätt att precisera hantering, innehåll och register. Ei:s publicerade föreskriftsregister och de remisser som granskades den 6 december 2026 innehöll ingen föreskrift eller identifierad remiss med stöd av just dessa tre paragrafer. Ei:s besked den 22 september är att projektdirektiv för nya föreskrifter beslutas successivt.

**Källbelägg.** Elsystemförordningen 13 kap. 1–10 §§ och ikraftträdandebestämmelserna. Elmarknadslagen 14 kap. 8–9 §§. Ei:s föreskriftsregister och Ei:s besked 22 september 2026, avsnittet Ei uppdaterar och tar fram nya föreskrifter.

[Källa 1](https://data.riksdagen.se/dokument/sfs-2026-1522.html) · [Källa 2](https://data.riksdagen.se/dokument/sfs-2026-1281.html) · [Källa 3](https://ei.se/om-oss/lagar-och-regler/foreskrifter/foreskrifter---el) · [Källa 4](https://ei.se/om-oss/nyheter/2026/2026-09-22-nya-ellagar-och-ny-forordning--sa-har-jobbar-ei)

**Källans omfattning.** I de granskade officiella publiceringarna saknas EIFS-nummer och datum för komplettering om handläggningsfrist, kvittens, avvisningskod, flera andelar och rättelseförfarande.

**Tillämpning i Gridex.** Lagra anmälans lagstadgade uppgifter och registerbindning till båda mätpunkterna från 1 januari 2027. En organisatör kan företräda deltagaren i anmälan till den i förordningen angivna elleverantören.

**Berörda LUCKA-rader.** V48-SE-R-DELEGATION

#### F-045

**Fråga.** Elsystemförordningen 13 kap. 11 § säger att andelen av inmatningen dras av från uttaget ”under samma kvart”, men inte vad som gäller när andelen är större än uppmätt uttag. Avser Ei att med stöd av 12 § föreskriva (a) att avdraget begränsas till uppmätt uttag och att överskottet inte förs till annan kvart, (b) ordning och avrundning vid flera inmatningspunkter, och (c) hur avdraget räknas om när mätvärden eller andel rättas efter att fakturan har ställts (kredit och omdebitering)?

**Delfrågor i CSV-filen**

- Hur hanteras överskottet när en anläggnings andel av delad el ett kvartsintervall är större än uppmätt uttag (kapas, förs till annan kvart eller annan deltagare)?
- Hur beräknas elhandelns avdrag när kundens uttag ett kvartsintervall är mindre än den tilldelade andelen delad el, och hur hanteras en rättad andel i efterhand?
- Vilken prioritetsordning, avrundning och omfördelning gäller när delad el från flera inmatningspunkter fördelas på flera mottagare samma kvart?
- Hur ska ett beslutat avdrag för delad el räknas om när mätdata rättas efter att fakturan skickats, och vilken ekonomisk rättelse gäller?

**Svar.** Från den 1 januari 2027 ska elleverantören dra av delad el vid debitering av den mottagande elanvändaren. Enligt 14 kap. 6 § andra stycket behöver avdrag inte göras vid delning i strid med 1–3 §§, utebliven föreskriven anmälan, saknade nödvändiga mätuppgifter eller avsaknad av balansansvar i inmatningspunkten. Beräkningen använder uppmätt inmatning, eller elanvändarens rätt till en andel av den inmatningen, och det uppmätta uttaget under samma kvart. En tidigare kvarts återstående mängd kan således inte tillgodoräknas genom den lagreglerade formeln för en annan kvart. Elsystemförordningen 13 kap. 11 § anger inte en fördelningsformel när tillgänglig andel överstiger mottagarens uppmätta uttag eller när flera inmatningspunkter och mottagare berör samma kvart. Paragrafen anger inte heller avrundning, prioritering, efterhandsomfördelning eller fakturarättelse. §12 ger Ei rätt att föreskriva metod. Ei:s offentliga föreskriftsregister innehöll den 6 december 2026 ingen publicerad sådan specialmetod. UTILTS 25-A-5 reglerar mätvärdesrevision, vilket styr vilken mätuppgift som levereras men inte hur en andels- eller fakturarättelse ska räknas.

**Källbelägg.** Elsystemförordningen (2026:1522) 13 kap. 11–12 §§. Elmarknadslagen (2026:1281) 14 kap. 6–7 §§. Ei:s föreskriftsregister. U 25-A-5 §3.6.14 s.43–46.

[Källa 1](https://data.riksdagen.se/dokument/sfs-2026-1522.html) · [Källa 2](https://data.riksdagen.se/dokument/sfs-2026-1281.html) · [Källa 3](https://ei.se/om-oss/lagar-och-regler/foreskrifter/foreskrifter---el) · [Källa 4](https://www.ediel.se/Portal/Document/3364)

**Källans omfattning.** En särskild norm för överskottstak, omfördelning i samma kvart, prioritering, avrundning samt ekonomisk rättelse efter levererad faktura återfinns inte i de kontrollerade publiceringarna.

**Tillämpning i Gridex.** Använd den samtidiga kvarten som beräkningsnyckel och spåra både mätseriens revision och gällande andelsunderlag för fakturans beräkningskvart.

**Berörda LUCKA-rader.** SF-24-LUCKA, V48-AV-F04-LUCKA, V48-AV-R02, FT-07-LUCKA, V48-U07-LUCKA, V48-U08

#### F-046

**Fråga.** När och i vilken form ska nätföretagen offentliggöra vilken elleverantör som är leveransskyldig sistahandsleverantör i ett område, och kommer Ei att meddela föreskrifter om detta före 2027-07-01?

**Delfrågor i CSV-filen**

- När publiceras Ei:s föreskrift om sistahandsleverantör (koppling mellan aktör och nätområde) inför 2027-07-01, och i vilken form?

**Svar.** Skyldigheten för den systemansvariga för distributionssystemet att offentliggöra vilken elleverantör som är leveransskyldig sistahandsleverantör i området börjar den 1 juli 2027 enligt elmarknadslagen 12 kap. 5 §. Lagens 1 kap. 5 § utgår från leverantören med störst marknadsandel i det område som omfattas av en och samma lokalnätsintäktsram, beräknat på mängden el levererad de senaste tolv månaderna till elanvändare med förväntad årsförbrukning under 100 000 kWh. Elsystemförordningen 12 kap. 1 § ger Ei bemyndigande att föreskriva både beräkning och offentliggörande. Bemyndigandet träder enligt förordningens ikraftträdandebestämmelse också i kraft 1 juli 2027. Ei meddelade den 9 september 2026 att myndigheten planerar att publicera sina föreskrifter under våren 2027. Publiceringsplanen kan därför ligga före när bestämmelserna börjar tillämpas. Ei:s besked anger inget exakt datum under våren, publiceringsmedium, rapporteringsformat eller uppdateringsintervall.

**Källbelägg.** Elmarknadslagen 1 kap. 5 § och 12 kap. 5 §, införandelagen 1 §, elsystemförordningen 12 kap. 1 § samt ikraftträdandebestämmelse 1. Ei 9 september 2026, Ei:s arbete inför övergången, anger våren 2027 och syftet inför 1 juli.

[Källa 1](https://data.riksdagen.se/dokument/sfs-2026-1281.html) · [Källa 2](https://data.riksdagen.se/dokument/sfs-2026-1282.html) · [Källa 3](https://data.riksdagen.se/dokument/sfs-2026-1522.html) · [Källa 4](https://ei.se/om-oss/nyheter/2026/2026-09-09-1-juli-2027-ersatts-anvisade-elhandelsavtal-med-det-nya-systemet-leveransskyldig-sistahandsleverantor) · [Källa 5](https://ei.se/om-oss/lagar-och-regler/foreskrifter/foreskrifter---el)

**Källans omfattning.** Ei:s publiceringsbesked innehåller ingen fastställd föreskriftsform eller kalenderdag för publicering av nätföretagens listor.

**Tillämpning i Gridex.** Knyt sistahandsrollen till den aktuella offentliggjorda behörigheten för området och till datumet då den gäller.

**Berörda LUCKA-rader.** Z04A-FUTURE-ACTOR

#### F-047

**Fråga.** Är ett ombud som elanvändaren har gett fullmakt att hämta mätvärden en berättigad part enligt elmarknadslagen 10 kap. och EU 2023/1162, så att ombudet ska använda tillståndsflödet (Z13/Z14) i rollen DGI och debiteras nätföretagets avgifter enligt 10 kap. 9 §?

**Delfrågor i CSV-filen**

- Är ett ombud som tar emot kundens mätvärden åt en berättigad part självt berättigad part, och ska kundens tillstånd då ange ombudet som mottagare?

**Svar.** Ja för ombudet som faktiskt får tillgång till kundens mätvärden som datamottagare. Ei svarar uttryckligen att det mottagande ombudet för en berättigad part självt är en berättigad part. Elanvändaren ska godkänna just den faktiska mottagaren. Ombudet får rollen DGI, använder Z13/Z14, tecknar nätföretagets avgiftsavtal och debiteras för begäran, tillgängliggörande och avslut. Samma debiteringsgrunder fortsätter från den 1 januari 2027 i elmarknadslagen 10 kap. 9 §. En redan utfärdad fullmakt kan enligt Ei fortfarande ligga till grund för att skicka anmälan. Flödet kräver ändå det aktuella kundgodkännandet i rätt mottagares namn. Detta avser ombud som får själva mätvärdena, medan teknisk transport för en uppgiven mottagare behöver hanteras inom det egna ombudsavtalet.

**Källbelägg.** Ei Frågor och svar om elmätning, rubrikerna Vad händer med de nuvarande fullmakterna? och Om en berättigad part … använder ett ombud. EU 2023/1162 artikel 2.6 och 2.8, EIFS 12 kap. 8–9 §§, U 25-A-5 §3.1.1 fotnot 4 s.16, H 26B §§11.1–11.3, elmarknadslagen 10 kap. 9 §.

[Källa 1](https://ei.se/bransch/matning-av-el/fragor-och-svar-om-elmatning) · [Källa 2](https://eur-lex.europa.eu/legal-content/SV/TXT/?uri=CELEX%3A32023R1162) · [Källa 3](https://ei.se/om-oss/publikationer/publikationer/foreskrifter-el/2025/foreskrift-eifs-20251) · [Källa 4](https://www.ediel.se/Portal/Document/3364) · [Källa 5](https://www.elmarknadshandboken.se/Dokumentation/Texter/NEMHB.pdf) · [Källa 6](https://data.riksdagen.se/dokument/sfs-2026-1281.html)

**Tillämpning i Gridex.** Om ombudet är faktisk mottagare ska dess eget Ediel-id/DGI och kundens godkännande av ombudet användas. Låt det berörda nätföretagets avgiftsavtal styra debiteringen.

**Berörda LUCKA-rader.** V49-SE-R-AGENT

#### F-048

**Fråga.** Hur ska timviktat medelpris enligt EIFS 2024:2 4 kap. 2 § redovisas när kundens förbrukning under fakturaperioden är noll?

**Svar.** Vid verifierade 0 kWh är konsumentens individuellt förbrukningsviktade spotpris odefinierat eftersom summan av spotpris gånger kWh divideras med 0 kWh. EIFS 2024:2 4 kap. 2 § definierar viktningen över samtliga timmar eller kvartar i perioden för konsumentavtal där priset ändras flera gånger per dygn. Samma paragraf anger oviktat Medelspotpris för den kollektiva, månadsbaserade schablonmodellen. Enligt 4 kap. 4 § ska förbrukning, pris per kWh och kostnad för förbrukad el per intervall alltjämt tillhandahållas på fakturan eller via den hänvisade inloggade tjänsten.

**Källbelägg.** Ei:s originalföreskrift EIFS 2024:2, 4 kap. 1–2 §§ s. 5–6 (separat fakturaspecifikation och definitionerna av Spotpris och Medelspotpris) och 4 kap. 4 § s. 7 (intervalluppgifter). Ei:s publicerade Frågor och svar om EIFS 2024:2 tar upp enheten öre/kWh och visar fakturaexempel men anger ingen nollfallsregel. Svensk Elmarknadshandbok 26B §9.2 s. 183 hänvisar till de detaljerade fakturakraven i EIFS 2024:2.

[Källa 1](https://ei.se/download/18.121f8f3718ea7c803fb89d/1712297792073/EIFS-2024-2-om-elleverant%C3%B6rers-information-till-elanv%C3%A4ndare.pdf#page=6) · [Källa 2](https://ei.se/download/18.121f8f3718ea7c803fb89d/1712297792073/EIFS-2024-2-om-elleverant%C3%B6rers-information-till-elanv%C3%A4ndare.pdf#page=7) · [Källa 3](https://ei.se/bransch/ellagens-kundnara-bestammelser/kundnara-bestammelser---elhandelsforetag/fragor-och-svar---eifs-20242) · [Källa 4](https://www.elmarknadshandboken.se/Dokumentation/Texter/NEMHB.pdf#page=184)

**Källans omfattning.** Varken EIFS 2024:2 4 kap. 1–4 §§ eller Ei:s publicerade vägledning anger vilken text, markering eller reservberäkning en faktura ska använda vid verifierade 0 kWh.

**Tillämpning i Gridex.** Representera kvoten som odefinierad i beräkningen och bevara 4 kap. 4 §-uppgifterna för varje intervall.

**Berörda LUCKA-rader.** GS7-03-LUCKA

### Saknad källa

#### F-049

**Fråga.** Hur genomförs kravet i direktiv (EU) 2024/1711 på att mätdata för energidelning kommuniceras minst månadsvis och på en kontaktpunkt i Sverige, och har elhandelsföretaget någon roll i det?

**Svar.** Direktivets artikel 15a.6 a kräver minst månatlig kommunikation av mätuppgifter om delad el till relevanta slutkunder och marknadsaktörer. Regeringen bedömer i propositionen att nätets befintliga mät- och rapporteringsskyldigheter samt EU 2023/1162 uppfyller detta. Från 1 januari 2027 gäller nationellt elmarknadslagen 10 kap. och elsystemförordningen 10 kap. 11–19 §§ för rapportering och mätvärdeskanaler. Artikel 15a.6 b:s kontaktpunktsfunktioner fördelas. Elleverantören tar emot anmälningar, registrerar deltagande och håller information om berörda inmatnings- och uttagspunkter aktuell enligt elsystemförordningen 13 kap. 1–9 §§. Den gör också avdrag på fakturan enligt elmarknadslagen 14 kap. 6 §. Ei ansvarar från den 1 januari 2027 för praktisk information och frivilliga standardavtal enligt sin nya instruktion. Regeringen anger att beräkningsmetoden valideras genom regler och tillsyn. Regeringen bedömer att direktivet medger att kontaktpunktsfunktionerna fördelas mellan flera organ.

**Källbelägg.** Direktiv (EU) 2024/1711, artikel 15a.6 i direktiv 2019/944. Prop. 2025/26:240 §8.7 s.150–151, §8.9 s.154–155 och bilaga 11, genomförandetabellen. Elsystemförordningen 10 kap. och 13 kap. 1–12 §§. Elmarknadslagen 10 kap. och 14 kap. 6–9 §§. SFS 2026:1788 s.2 punkterna 5–6.

[Källa 1](https://eur-lex.europa.eu/legal-content/SV/TXT/?uri=CELEX%3A32024L1711) · [Källa 2](https://www.riksdagen.se/sv/dokument-och-lagar/dokument/proposition/nya-lagar-om-elsystemet_hd03240/html/) · [Källa 3](https://data.riksdagen.se/dokument/sfs-2026-1522.html) · [Källa 4](https://data.riksdagen.se/dokument/sfs-2026-1281.html) · [Källa 5](https://svenskforfattningssamling.se/sites/default/files/sfs/2026-10/SFS2026-1788.pdf)

**Tillämpning i Gridex.** Håll nätets mätvärdesrapportering, elleverantörens anmälningsregister och Ei:s informationsuppdrag som skilda ansvarsområden. Elleverantören ska debitera enligt energidelningens avdragsregel för sina berörda kunder.

**Berörda LUCKA-rader.** V48-SE-R-EU-METER-DATA

#### F-050

**Fråga.** Ska administratören av mätuppgifter skicka ett felmeddelande till berättigad part (DGI) när en Ediel-sändning av mätvärden misslyckas, och med vilket meddelande?

**Svar.** Ja. Sveriges publicerade rapport om nationell praxis för EU 2023/1162 anger att berättigad part underrättas med ett Ediel-meddelande när en mätvärdessändning misslyckas. Den anger ingen meddelandefamilj, BPI, referens eller felkod för den aviseringen. EU-bilagan, steg 2.19, beskriver riktningen från mätuppgiftsadministratör till berättigad part. CONTRL, APERAK och UTILTS-ERR i Edielanvisningarna är svar efter mottagarkontroll av mottaget meddelande och ger därför ingen bekräftad kod för avsändarens avisering. Rapporterad NULL i en mottagen UTILTS och en misslyckad överföring måste också följas som olika händelser.

**Källbelägg.** Sveriges rapport om nationell praxis, publicerad i TSO/DSO:s register, flik Table III.2-procedure 2, cell I59/J59, anger Ediel-avisering. EU 2023/1162 bilaga III.2, 2.19 anger riktningen. U 25-A-5 §3.4 och kapitel 4 samt H 26B s.155 och §11.5 skiljer mottagarsvar och saknad rapportering.

[Källa 1](https://www.tsodsoplatform.eu/system/files/2025-07/SE_template%20for%20reporting.xlsx) · [Källa 2](https://eur-lex.europa.eu/legal-content/SV/TXT/?uri=CELEX%3A32023R1162) · [Källa 3](https://www.ediel.se/Portal/Document/3364) · [Källa 4](https://www.elmarknadshandboken.se/Dokumentation/Texter/NEMHB.pdf)

**Källans omfattning.** Den svenska tabellen namnger Ediel som kanal men specificerar ingen meddelandefamilj, BPI, kod, referens eller sändningstid för avsändarens avisering.

**Tillämpning i Gridex.** Håll överföringsfel, mottaget negativt CONTRL/APERAK och en mottagen UTILTS med NULL som separata händelser för uppföljning.

**Berörda LUCKA-rader.** V49-PRO-III2-19

#### F-051

**Fråga.** Finns en officiell metod för ersättning mellan elhandelsföretag eller balansansvariga vid energidelning (rapporterande roll, produkt, fält, tidsordning och rättelse)?

**Svar.** Ei beskriver att mottagarens elleverantör ska göra avdraget för delad el och behåller balansansvaret för elanvändningen i uttagspunkten. Från den 1 januari 2027 kräver elmarknadslagen 11 kap. 4 § dessutom att någon åtagit sig balansansvaret i inmatningspunkten för den anläggning som matar in delad el. 14 kap. 5 § förbjuder sämre villkor för deltagare om skillnaden saknar objektiv och saklig motivering. Ei tillämpar detta på avgifter för hanteringen. Kundens avdrag följer 14 kap. 6 § och samma-kvartsregeln i elsystemförordningen 13 kap. 11 §. Ei beskriver att berörda elhandlare och balansansvariga kan behöva ingå avtal om hantering av balanskostnader. De granskade författningarna och nationella Edielprofilerna innehåller inget gemensamt ersättningsformat eller en pris- och rättelsemetod för den mellanhavandetypen.

**Källbelägg.** Elmarknadslagen 11 kap. 4–6 §§ och 14 kap. 5–7 §§. Elsystemförordningen 13 kap. 11–12 §§. Ei Frågor och svar om energidelning, Regler om energidelning och kostnadsfrågan. H 26B kap. 4.2 och 7 samt P 27.A §2.3 för Ediel-flödenas dokumenterade omfattning.

[Källa 1](https://ei.se/bransch/ellagens-kundnara-bestammelser/energidelning---fragor-och-svar) · [Källa 2](https://data.riksdagen.se/dokument/sfs-2026-1281.html) · [Källa 3](https://data.riksdagen.se/dokument/sfs-2026-1522.html) · [Källa 4](https://www.ediel.se/Portal/Document/3378)

**Källans omfattning.** Ingen av de kontrollerade källorna anger rapporterande roll, Ediel-produkt, fält, tidsföljd eller efterhandsrättelse för ersättningen mellan berörda företag.

**Tillämpning i Gridex.** För kundavdraget använd lagens och förordningens mätvärdesberäkning. Underlag för internt mellanhavande hämtas ur ett faktiskt avtal mellan de berörda parterna.

**Berörda LUCKA-rader.** V48-AV-R12

#### F-052

**Fråga.** Vilka handlingar krävs när ett energitjänsteföretag ansöker om Ediel-id och rollen DGI: registreringsbevis, underskrift av behörig firmatecknare och intresseanmälan?

**Svar.** En ny ESCO-aktör ska lämna aktuellt registreringsbevis från Bolagsverket där verksamheten framgår, ifyllt Ediel-avtal undertecknat av behörig firmatecknare och ifylld intresseanmälan. Svenska kraftnät godtar fysisk eller elektronisk underskrift. Välj Energitjänsteföretag (ESCO) i blanketten och ange kontaktperson, e-post, telefon och övriga obligatoriska företagsfält. En befintlig aktör som redan har eller har ansökt om Ediel-avtal lämnar en ny intresseanmälan för att lägga till rollen DGI. Anslutningssidan anger struktur@svk.se för inlämning och medger post som alternativ för ny aktör. För PRODAT provas systemkombinationen genom godkänd TGT före aktörens AGT, även när ett ombud används. Avtal 2026 §3.3 kräver godkännande inom 90 dagar från aktörens eller den nya rollens publicering på Edielportalen.

**Källbelägg.** Svenska kraftnäts Använda Ediel, avsnitten Ansöka som ny aktör, Ansökan om ny roll och Portal för Ediel-användare. Svensk intresseanmälan v9.2, s.1 för ESCO och s.3–5 för obligatoriska uppgifter. EDI-avtal 2026 §§3.3 och 14.1 s.4 och 9 samt signeringsrutan s.11. PRODAT AGT 5.0.2 §§2.3–2.4 och 2.8–2.9 s.6–9.

[Källa 1](https://www.svk.se/aktorsportalen/it-systemsupport/anvanda-ediel/) · [Källa 2](https://www.svk.se/492f3a/siteassets/aktorsportalen/it-systemupport/anvanda-ediel/standardblankett-svenska-v9.2.pdf) · [Källa 3](https://www.ediel.se/Portal/Document/3370) · [Källa 4](https://www.ediel.se/Portal/Document/3294)

**Tillämpning i Gridex.** Håll status för ansökt roll, registrerad roll, testgodkännande och aktiverad produktion åtskilda. En kod i UNB styrker ingen ansökan eller registrering.

**Berörda LUCKA-rader.** VE-01

#### F-053

**Fråga.** Gäller skattereduktionen för mikroproduktion av förnybar el (67 kap. inkomstskattelagen) för el som matas in efter 2025-12-31, och i så fall till vilket datum?

**Svar.** Nej. Skattereduktionen för mikroproduktion enligt tidigare 67 kap. 27–33 §§ inkomstskattelagen upphörde för el som matas in och tas ut i anslutningspunkten efter 31 december 2025. Den 31 december 2025 var sista möjliga inmatningsdag enligt den gamla regeln, förutsatt att övriga villkor var uppfyllda. Reduktion som avser kalenderåret 2025 kan begäras i inkomstdeklarationen efter kalenderårets slut. Det är inmatningen och uttaget som styr övergången. Den tekniska omfattningen av Z04D och Z09D breddades till all produktion 1 april 2026 enligt Ediels egen revision.

**Källbelägg.** SFS 2025:539 s. 1 upphäver 67 kap. 27–33 §§ inkomstskattelagen. Ikraftträdande- och övergångsbestämmelserna, punkterna 1–2 på s. 2, anger 1 januari 2026 och första tillämpning efter 31 december 2025. Skatteverkets Rättslig vägledning, Mikroproduktion av förnybar el, bekräftar både slutdagen och deklarationsmöjligheten för kalenderåret 2025. EIFS 2025:1, 10 kap. 6 § andra stycket hänvisar till rätt till skattereduktion som villkor. Svensk Elmarknadshandbok 26B §§3.3.1–3.3.2 s. 65 och P 26.A rev 4/P 27.A rev 1 s. 8 dokumenterar separata regler för mottagningsplikt, ersättning och Ediel-flödet.

[Källa 1](https://svenskforfattningssamling.se/sites/default/files/sfs/2025-05/SFS2025-539.pdf#page=2) · [Källa 2](https://www4.skatteverket.se/rattsligvagledning/edition/2026.7/329337.html) · [Källa 3](https://ei.se/om-oss/publikationer/publikationer/foreskrifter-el/2025/foreskrift-eifs-20251) · [Källa 4](https://www.elmarknadshandboken.se/Dokumentation/Texter/NEMHB.pdf)

**Tillämpning i Gridex.** Använd 2025-12-31 som sista möjliga dag för skattereduktionens historiska underlag. Använd Edielprofilens egna regler för mottagningsplikt och Z04D/Z09D.

**Berörda LUCKA-rader.** E-10-06-LUCKA, R-Z09D-X-001-LUCKA

#### F-054

**Fråga.** Vilka tidsserier, produkter och mottagare omfattas av beskedet om avveckling av timversioner, och från vilket datum upphör timversionen av E66 till elhandelsföretag?

**Svar.** Ordinarie kvartsmätning infördes 1 november 2023 för att ersätta timmätning. Från 1 januari 2025 ska alla mätare kunna mäta kvart. UTILTS 25-A-5 anger att fält 508 med 60 minuter används efter bilateral överenskommelse efter 1 november 2023. -T är gemensamt suffix för både timme och kvart. Tidsserieprodukter 2026-09-28 listar kvart i alla aktiva E66-rader. Katalogiserade 60/806-produkter som utgick hösten 2023 är U1009, U1010, U1011, V1009 och V1010 till Svenska kraftnät samt UT304, UT305 och UT306 från Svenska kraftnät. UT307 och UT308 har ingen Svk-riktning i katalogen. Dessa fick Q-ersättare. U108 var S01 och ersattes med E66 U108Q. PRODAT:s äldre tillåtna timmätmetod till och med 31 december 2024 avser mätmetodsfältet. Den fastställer inte användningen av 60/806 i ett bilateralt avtalat E66.

**Källbelägg.** H 26B s. 143, Kombination av mätmetod, avräkningsmetod och rapporteringsfrekvens. U 25-A-5 ändringshistorik s. 6–7, § 3.6.5 s. 36, § 3.6.18 s. 48 och SG5/DTM s. 82. Tidsserieprodukter 2026-09-28, aktiva rader 108–114 och 123–134 och borttagna rader 525–543, kolumner I/J, L/M och AN/AO samt upphörandenoten i AP. PRODAT 26.A ändringshistorik s. 9, 15.B.7/16.B.7 och 15.B.8/16.B.8, skiljer mätmetodsfältet från rapporteringen och redovisar 2024-12-31 för den historiska mätmetoden.

**Källans omfattning.** Bifogade dokument innehåller inget daterat marknadsbesked som avslutar all bilateralt avtalad E66 med 60-minutersupplösning till elhandelsföretag.

**Tillämpning i Gridex.** Använd 15 minuter för ordinarie E66 och kontrollera dokumenterat avtal samt uppdaterad produktprofil för andra upplösningar.

**Berörda LUCKA-rader.** V43-KANAL-R02

### Rättelser till Ediel

#### F-055

**Fråga.** Rättelse: P 26.A r4 och 27.A r1 Bilaga 4 s. 122 säger att meddelandet ”får endast avvisas om fältet saknas eller inte är AB eller NA” (fält 313), medan T 24.A r7 §2.2 säger att ”En utelämnad begäran om APERAK ska inte behandlas som ett fel”. Vilken regel gäller, och kan Bilaga 4 rättas?

**Svar.** Ett utelämnat BGM/4343 (fält 313) är ingen avvisningsgrund. Enligt T 24.A rev 7 §2.2 bör mottagaren ändå kvittera, och ett annat fel som kräver negativ kvittens ska kvitteras negativt även om 313 saknas. PRODAT:s §2.2 ger uttryckligen kapitelvillkoren företräde framför motstridiga villkor i bilaga 4. Fält 313 är där frivilligt i Z01 och obligatoriskt för övriga PRODAT som sänds. AB begär APERAK och NA anger att positiv APERAK inte behövs. Nätet svarar på Z01 med Z02 eller negativt APERAK inom 30 minuter. Den föreslagna rättelsen är att stryka ”saknas eller” i båda bilagornas avvisningsformulering för fält 313. Kontrollera ett närvarande värde mot AB/NA separat.

**Källbelägg.** T 24.A rev 7 §2.2 s. 18 (mottaganderegel och felkvittens). P 26.A rev 4 och P 27.A rev 1 §2.2 s. 16–17 (företräde framför bilaga 4 och O/R), §2.6 (26.A s. 44 och 27.A s. 43) (BGM/4343 och kodlista), bilaga 1 s. 111 (Z01:s svar) och bilaga 4 s. 122 (felaktig formulering). APERAK 05.B.5 §3.2 s. 10 anger att frånvaron inte räcker för avvisning.

[Källa 1](https://www.ediel.se/Portal/Document/3314#page=18) · [Källa 2](https://www.ediel.se/Portal/Document/3338#page=122) · [Källa 3](https://www.ediel.se/Portal/Document/3378#page=122) · [Källa 4](https://www.ediel.se/Info/edielanvisningar) · [Källa 5](https://www.ediel.se/Portal/Document/3338#page=44) · [Källa 6](https://www.ediel.se/Portal/Document/3378#page=43)

**Källans omfattning.** Båda publicerade PRODAT-revisionerna innehåller den felaktiga bilageformuleringen.

**Tillämpning i Gridex.** Kontrollera 313 vid utskick. Vid mottagning ska frånvaro ensam aldrig utlösa avvisning.

#### F-056

**Fråga.** Rättelse: P 26.A r4 och 27.A r1 Bilaga 4 s. 122 anger fortfarande versionskoden ”E2SE5A (elmarknaden)”, som upphörde 2026-04-01. Gällande koder är E2SE6A och från 2027-04-01 E2SE7A (T 24.A r7 s. 19). Kan Bilaga 4 rättas?

**Svar.** Svensk PRODAT och PRODAT-APERAK använder E2SE6A från 1 april 2026 och E2SE7A från 1 april 2027 i UNH/S009/0057, fält 312. E2SE6B kvarstår för naturgas. E2SE5A är en äldre svensk elprofil. Bilaga 4 behöver ange E2SE6A i 26.A och E2SE7A i 27.A. Om annan tillämplig regel inte hindrar det ska mottagaren under de första två veckorna efter ett versionsbyte även hantera närmast föregående giltiga version. Vid omsändning gäller versionen vid sändningstidpunkten, om inget annat har överenskommits bilateralt.

**Källbelägg.** T 24.A rev 7 §1.4 s. 4 (två veckor och omsändning), §2.2 s. 19 (giltiga UNH-versioner och startdatum), P 26.A rev 4 §2.5 s. 43 och P 27.A rev 1 §2.5 s. 42 (respektive UNH-profil) och bilaga 4 s. 122 (kvarstående E2SE5A).

[Källa 1](https://www.ediel.se/Portal/Document/3314#page=19) · [Källa 2](https://www.ediel.se/Portal/Document/3314#page=4) · [Källa 3](https://www.ediel.se/Portal/Document/3338#page=43) · [Källa 4](https://www.ediel.se/Portal/Document/3378#page=42)

**Tillämpning i Gridex.** Styr sändning och mottagning av fält 312 med marknad, gällandedatum och dokumenterad övergång, inklusive en eventuell giltig bilateral omsändningsregel.

#### F-057

**Fråga.** Rättelse: Elmarknadshandboken 26B s. 146 anger L654Q för industriförbrukning ”≥ 50 MW”, medan Tidsserieprodukter 2026-09-28, P och eSett NBS anger ”> 50 MW”. Vilken gräns gäller, mäts den per uttagspunkt eller per anläggning, och ska flera abonnemang summeras (t.ex. 30 + 20 MW)?

**Svar.** Ediels L654Q har en strikt gräns på över 50 MW. Exakt 50 MW ligger utanför produkten. Ediels produktbeskrivning och produktkatalog anger samma gräns, och eSett NBS 5.6 använder också över 50 MW för svensk uppmätt industriförbrukning. eSett anger eget reglerobjekt, RO, för sådan industriförbrukning och att förbrukningsplaner rapporteras per RO. Katalogen anger L654Q med kvartsmätning och dygnsavräkning samt redovisning per nätavräkningsområde, balansansvarig och leverantör. En verklig och jämförbar summa 30 + 20 MW är exakt 50 MW och ligger utanför. Ändra minst 50 MW till över 50 MW i Elmarknadshandbokens beskrivning av samma klass för rapportering till eSett.

**Källbelägg.** P 26.A rev 4 och P 27.A rev 1 s. 71 (L654Q, större än 50 MW, Z04 och Z32). Tidsserieprodukter_20260928.xls, blad Tidsserieprodukter A46/B46/J46/L46/M46 (L654Q, strikt gräns, E31, 15/806). Svensk Elmarknadshandbok 26B §7.1.7 s. 146 (industriförbrukning minst 50 MW under summerade dygnsvis dygnsavräknade uttagspunkter). Hämtat original eSett Nordic Imbalance Settlement Handbook 5.6, november 2026, §§4.1 och 5.4.3.4, anger över 50 MW och eget reglerobjekt i Sverige.

[Källa 1](https://www.ediel.se/Portal/Document/3338#page=71) · [Källa 2](https://www.ediel.se/Portal/Document/3378#page=71) · [Källa 3](https://www.ediel.se/Portal/Document/2702) · [Källa 4](https://www.elmarknadshandboken.se/Dokumentation/Texter/NEMHB.pdf#page=147) · [Källa 5](https://www.esett.com/handbook/)

**Källans omfattning.** De citerade produkt- och avräkningsreglerna definierar rapporteringsdimensionerna men anger ingen regel som avgör om tröskeln ska prövas per uttagspunkt eller anläggning eller om flera abonnemang ska summeras.

**Tillämpning i Gridex.** Använd strikt > 50 MW för L654Q. Utvärdera en gräns enbart över värden som hör till det faktiskt fastställda klassningsobjektet.

**Berörda LUCKA-rader.** V47-E-R-GROUP-EQUAL, V37-L654Q-REPORT

#### F-058

**Fråga.** Rättelse: Excelfilen ”Uppgifter i PRODAT” (april 2026) har kvar noteringar om ”mikroproduktion” (Q19 och Q21 för Z09 fält 210/211, Q98 för fält 319), och TGT Bilaga 1 har samma notering (B32, B69), medan P 26.A r4 s. 8 säger att reglerna för Z04D och Z09D ”har ändrats till att omfatta all produktion”. Kan fältmatrisen och testdata rättas?

**Svar.** Från 1 april 2026 omfattar PRODAT:s ändrade regler för Z04D och Z09D all produktion. I Z09D anger fält 210 startdatum när produktionsavtalet tecknas och 211 slutdatum när avtalet upphör. Om båda finns för samma anläggning avvisas enligt A902=40 och A903=109. Fält 319 är nätägarens identitet för förbrukningsanläggningen kopplad till produktionsanläggningen i fält 209. Det är obligatoriskt i Z04D med transaktionstyp Z70. Äldre mikroproduktionsord i de fem utpekade kalkylbladscellerna ska rättas så de inte begränsar den tekniska omfattningen. Den tekniska breddningen avgör inte vilka avtal som omfattas av mottagningsplikt.

**Källbelägg.** P 26.A rev 4 och P 27.A rev 1 s. 8 (revision 26.A.0), §2.2 s. 18 och 22 (210, 211, 319), §3.3 s. 94 och bilaga 4 s. 123 (109). Version_26-A_Uppgifter i PRODAT 26-A 16-B april 2026.xlsx, blad Uppgifter i PRODAT Q19, Q21 och Q98. TGT PRODAT Bilaga 1 el 4-0-5, blad Testfallens testkunder B32 för prov 2.5.3 och B69 för prov 5.3.3.

[Källa 1](https://www.ediel.se/Portal/Document/3338#page=8) · [Källa 2](https://www.ediel.se/Portal/Document/3378#page=8) · [Källa 3](https://www.ediel.se/Portal/Document/3361) · [Källa 4](https://www.ediel.se/Portal/Document/3300)

**Tillämpning i Gridex.** Använd den daterade anvisningen för produktion. Lägg ingen storleksbegränsning från äldre etiketter i de berörda fältreglerna.

#### F-059

**Fråga.** Rättelse: i TGT-testfall 9.2.1 anger den svenska handledningen 6.0.6 ERC 42, medan den engelska anger ERC 41 för samma fall. Vilken är rätt, och kan den felaktiga versionen rättas?

**Svar.** Rätt svar för TGT 9.2.1 är negativt APERAK med BGM/1225=34, ERC/C901/9321=A902=42 och A904=322 för ogiltig status eller A904=324 för ogiltig avslutsorsak. I A905 anges felbeskrivningen med den mottagna felaktiga koden. Testkund 74 har Z75 och Z79 som ifyllda, ogiltiga värden. PRODAT använder 41 när obligatoriska data saknas och 42 när ett ifyllt värde är ogiltigt. Byt därför 41 till 42 i den engelska TGT-handledningen för detta prov. TGT anger också CONTRL som steg b före negativt APERAK.

**Källbelägg.** Svensk TGT 6.0.6 s. 79, prov 9.2.1 b–c, anger 42. Engelsk TGT 6.0.6 s. 80, samma prov, anger 41 med samma felbeskrivning. TGT PRODAT Bilaga 1 el 4-0-5, blad Testkund 70 - 76 - ESCO, A80/B80/D80 och A81/B81/D81, visar att fälten finns och har ogiltiga värden. P 26.A rev 4 och P 27.A rev 1 §3.3 s. 93 och 95–96 definierar 41, 42, A904 och A905. P §3.2 s. 90 anger att upptäckta fel om möjligt ska tas med som separata ERC/FTX.

[Källa 1](https://www.ediel.se/Portal/Document/3302#page=79) · [Källa 2](https://www.ediel.se/Portal/Document/3300) · [Källa 3](https://www.ediel.se/Portal/Document/3338#page=93) · [Källa 4](https://www.ediel.se/Portal/Document/3378#page=93) · [Källa 5](https://www.ediel.se/Info/systemtest)

**Tillämpning i Gridex.** Använd 42 för ett ifyllt otillåtet värde. Använd 41 för saknad obligatorisk uppgift. För prov 9.2.1 följ den dokumenterade förväntan 42 med fältnummer 322 eller 324.

#### F-060

**Fråga.** Rättelse: TGT-handledningen 6.0.6 s. 21 anger ”I meddelanden i tester på elmarknaden: 23-DDQ-PRODAT”, medan TGT PRODAT Bilaga 1 4-0-5 och P 26.A anger 23-DGI-PRODAT för energitjänsterollen. Kan handledningen rättas så att det framgår att DGI-fallen använder 23-DGI-PRODAT?

**Svar.** Application Reference för svenska elprocesser i energitjänsteföretagets roll DGI är 23-DGI-PRODAT i UNB/0026, fält 311. För elleverantörsrollen DDQ används 23-DDQ-PRODAT. TGT-bilagan anger uttryckligen DGI för 4.6.1 (Z13V och Z14V), 4.7.1 (Z13V), 6.2.2 (Z18V och Z15V), 6.3.1 (Z18V) och 6.2.1 (Z15V). Beskriv båda rollstyrda referenserna i TGT-huvudhandledningen. Dess enda elreferens på s. 21 räcker inte för att beskriva prov som uttryckligen använder DGI.

**Källbelägg.** T 24.A rev 7 §5.2.3 s. 28, P 26.A rev 4 och P 27.A rev 1 §2.2 s. 17 och bilaga 4 s. 122. Svensk TGT 6.0.6 §2.15 s. 21 räknar upp DDQ för el och säger att testsystemet kontrollerar Application Reference. TGT PRODAT Bilaga 1 el 4-0-5, blad Testkund 40 - 65 - nätägare D364:F364, C554:E554 och C570, anger DGI för de angivna proven. Bladet Testkund 70 - 76 - ESCO har ingen rad för 311.

[Källa 1](https://www.ediel.se/Portal/Document/3314#page=28) · [Källa 2](https://www.ediel.se/Portal/Document/3338#page=17) · [Källa 3](https://www.ediel.se/Portal/Document/3378#page=17) · [Källa 4](https://www.ediel.se/Portal/Document/3302#page=21) · [Källa 5](https://www.ediel.se/Portal/Document/3300)

**Källans omfattning.** Testkundsbladet för ESCO 70–76 specificerar inte fält 311 per prov i serierna 8.x och 9.x, och de citerade publikationerna visar inget körkvitto från testmotorn för dessa prov.

**Tillämpning i Gridex.** Välj 311 enligt marknad och processens aktörsroll. Använd DGI för DGI-processer även när företaget har en separat DDQ-roll.

#### F-061

**Fråga.** Rättelse: TGT UTILTS Bilaga 1 3-1-0-v2026 säger emot sig själv (C189 ”Testdata - E66-T”, men C190 ”23-DDQ-E66-S” och D190 ”23-DGI-E66-S” för kvartsvärden). Enligt U 25-A-5 s. 53 betyder -T tim- och kvartsvärden. Kan bilagan rättas till -T?

**Svar.** Rätta C190 till 23-DDQ-E66-T för U5.1.5 och D190 till 23-DGI-E66-T för U5.1.12. Dessa är fält 311 i testanläggning 45. Behåll rollerna DDQ och DGI i C191/D191 och rubriken E66-T i C189/D189. C198 och D198 anger 15 minuter med formatkod 806, så suffixet följer direkt av kvartupplösningen. Avvikelsen finns i det bifogade arbetsbladet.

**Källbelägg.** TGT UTILTS Bilaga 1 el 3.1.0, Testanlägg 40–57, C188:D191 och C198:D198; U §§ 3.6.18 s. 48 och 3.7.2 s. 53.

**Tillämpning i Gridex.** Använd -T i Gridex provdata och ange de två originalcellerna i rättelseunderlaget.

#### F-062

**Fråga.** Rättelse: U 25-A-5 tabell 3.7.2 s. 59 ger fält 530a (DTM+597) status D i E30, E66 och S07 (”Anges om mätarställningar skickas”), men noten till SG11 s. 96 säger att segmentet ”endast är med i E66 när mätarställningar skickas”. Får 530a förekomma i E30 och S07, och vilken kvittens och kod gäller när fältet saknas eller är felaktigt?

**Delfrågor i CSV-filen**

- Är fält 530a tillåtet i S07 vid varje mätarställning? Fälttabellen och SG11-noten säger emot varandra (U s. 59 och 96). Vilken sänd- och felregel gäller?

**Svar.** UTILTS fälttabell ger 530a status D för E30, E66 och S07 och kräver fältet när mätarställningar skickas. Mappningen är SG11/DTM+597/C507/2380 och formatkod 203. E30-exempel 6a visar uttryckligen 530a vid den enskilda mätarställningen. Samma PDF:s SG11-not begränsar segmentet till E66, trots fälttabellen. Den engelska anvisningen återger samma källkonflikt för S07. När 530a krävs ger saknat fält negativt APERAK 41/530a, medan ogiltigt kvalificerarvärde, format eller förbjudet framtida datum ger 42/530a. Vid avvikelse mellan leveransperioden och tidsintervallet mellan mätarställningarna per register anger Bilaga 2 UTILTS-ERR E50. 530a hör till observationen. Fält 512 är transaktionens registreringstidpunkt.

**Källbelägg.** U fälttabell § 3.7.2 s. 59, SG11/DTM s. 96, Bilaga 1 s. 121, 128 och Bilaga 2 s. 130–131. Ediel exempel 6a s. 52. Engelska guiden anger både den breda tabellen och den snäva SG11-noten.

**Källans omfattning.** Inget S07-exempel i de bifogade exemplen avgör företrädet mellan fälttabellen och den motstridiga segmentnoten vid mottagarkontroll av 530a.

**Tillämpning i Gridex.** Stöd fältet för E30 och E66. Dokumentera den motstridiga S07-noten vid fastställande av skarp profil.

**Berörda LUCKA-rader.** R-S07-530a-001, V43-I02, V47-I02-LUCKA, V36-WIRE-K06

#### F-063

**Fråga.** Rättelse: P 27.A r1 §2.3 s. 36 säger att ”Enbart tidslängd 15 minuter och mätmetod 15 minuter förekommer vid energidelning”, men Z13S-exemplet på s. 139 har CAV+Z03 (”nätägaren avgör”). Kan exemplet rättas, och vilket APERAK ska ett Z13S med Z03 få?

**Svar.** PRODAT 27.A rev 1 gäller från 1 april 2027 och anger S19 för energidelning, med kvart som faktisk mätmetod och tidslängd. I den publicerade Z13S-begäran betyder CCI++Z04/CAV+Z03 att nätägaren avgör mätmetoden. CAV+Z04 anger kvart uttryckligen. I positivt Z14S visas det faktiska resultatet med CAV+Z04 och DTM+354:15:806. Z03 finns i kodlistan för fält 217 och används uttryckligen i Z13S-exemplet. Det finns därför ingen källregel för att använda 42/217 enbart därför att en Z13S innehåller Z03. När den berörda anläggningen godkänns gäller den ordinarie positiva APERAK-koden 100.

**Källbelägg.** P 27.A rev 1 §2.2 s. 19–20 (Z13 och 217), §2.3 s. 36 (S19 och faktisk kvartsmätning), §2.5 s. 57–58 (SG14/CCI/CAV och kodernas betydelser), §3.3 s. 93–96 (APERAK), bilaga 4 s. 123 (217), bilaga 5 s. 139–140 (Z13S) och s. 141 (Z14S).

[Källa 1](https://www.ediel.se/Portal/Document/3378#page=36) · [Källa 2](https://www.ediel.se/Portal/Document/3378#page=139) · [Källa 3](https://www.ediel.se/Portal/Document/3378#page=141)

**Källans omfattning.** PRODAT 27.A rev 1 anger ingen separat regel för när nätägaren får avvisa ett val delegerat med Z03 i just Z13S och ingen särskild APERAK-kod för det utfallet.

**Tillämpning i Gridex.** Följ det publicerade kvartskravet på den faktiska energidelningen. Använd CAV+Z04 vid en uttrycklig kvartbegäran och behandla CAV+Z03 som begärans instruktion för nätägarens val.

#### F-064

**Fråga.** Rättelse: Elmarknadshandboken 26B s. 96 förbjuder startdatum och slutdatum för avtal ”i samma meddelande”, medan P 26.A/27.A (s. 30 och Bilaga 4 s. 123) har villkoret per anläggning (LIN) och kod 109 i A903. Gäller förbudet per meddelande eller per anläggning?

**Svar.** Lägg ett start- eller slutdatum per LIN. Vid båda i samma LIN är den negativa APERAK-koden 40/A903=109. Det följer av modellens XOR per dokument och giltighetskontrollen. Vid utsändning, paketera avtalsstarter och avtalsavslut separat. Då följer filbyggaren även Handbokens förbud mot att lägga båda datumtyper i samma meddelande. TGT 5.4.1 styrker 41/210 och/eller 41/211 när båda datum saknas.

**Källbelägg.** PRODAT 26.A och 27.A modell Z09D s. 30, fält 210/211 i bilaga 4 s. 123 och §3.5 s. 94. Handboken 26B §4.1.13 s. 96. TGT 6.0.6 s. 73 visar separat avvisning när ett objekt saknar båda datum.

[Källa 1](https://www.ediel.se/Portal/Document/3378#page=30) · [Källa 2](https://www.ediel.se/Portal/Document/3378#page=123) · [Källa 3](https://www.ediel.se/Portal/Document/3378#page=94) · [Källa 4](https://www.ediel.se/Portal/Document/3338#page=30) · [Källa 5](https://www.elmarknadshandboken.se/Dokumentation/Texter/NEMHB.pdf#page=97) · [Källa 6](https://www.ediel.se/Portal/Document/3302#page=73)

**Källans omfattning.** PRODAT anger varken 40/109 eller annan helmeddelandekvittens enbart för att skilda giltiga LIN i samma kuvert har olika datumtyper.

**Tillämpning i Gridex.** Lägg exakt ett datum per LIN. Bygg separata utgående meddelanden för starter respektive avslut.

#### F-065

**Fråga.** Rättelse: T 24.A r7 (A.3.2.1 s. 44 och A.4.5 s. 53) säger att närmast föregående spärrlista används och att larm ges när ny spärrlista inte kan hämtas, medan CP-SVK ver 5 §4.4.7 c s. 25 säger att certifikatet då inte ska godtas. T är också motsägelsefull om marginaltider (A.3.5 s. 49 mot A.4.8 s. 54). Vilken regel har företräde, och vilka marginaltider gäller?

**Delfrågor i CSV-filen**

- Från 2027-01-07: gäller T 24.A r7 bilaga A.3.2.1 (använd närmast föregående CRL även om den gått ut, och larma) eller CP-SVK v5 §4.4.7 c (acceptera inte certifikatet) när ny CRL inte kan hämtas för ett PRODAT-certifikat?

**Svar.** Vid utgående S/MIME anger T 24.A rev 7 A.3.2.1 och A.4.5 att en utgången föregående CRL används och att administratören larmas om ny CRL inte kan hämtas från någon CDP. Under CP-SVK-1 v5 ska den förlitande parten verifiera spärrlistans signatur och kedja och kontrollera att listan är aktuell. Ett spärrat certifikat eller ett certifikat vars spärrstatus inte kan kontrolleras ska enligt den policyn inte accepteras. Policyn och CPS identifierar Steria AB och OID 1.2.752.54.9.2.16.1. T anger v2 (Steria) och v3 (Expisoft) med separata CDP:er. TLS kräver aktuell CRL. En mottagare behöver enligt T inte CRL-kontrollera sitt eget certifikat som används för S/MIME-dekryptering. A.3.5 anger timvis generering, 23 timmars genereringsmarginal och 24 timmars giltighet. A.4.8 anger tre minuter inför CRL-utställning och ett dygns giltighet. A.3.2.2 anger klientbeteendet: hämta om giltig CRL saknas, tillåt hämtning inom marginaltiden och gör ingen katalogsökning utanför den. A.4.8 anger dessutom tre månaders CA-certifikatsmarginal och två veckors systemcertifikatsmarginal. För nya certifikat som används för kryptering av PRODAT är giltighetstiden två år från den 7 januari 2027. Tidigare utfärdade certifikat behåller sin femåriga giltighet. EDI-avtalens företrädesklausul gäller motstridiga avtalsbilagor.

**Källbelägg.** T 24.A rev 7 bilaga A.2.2.1 s.42, A.3.2.1–A.3.2.3 s.43–45, A.3.4–A.3.5 s.47–49 och A.4.5/A.4.8 s.52–54 samt fotnot 6. CP-SVK-1 v5 §§1.2 och 1.3.2 tryckt s.5 (PDF s.12) samt §§4.4.6–4.4.7 tryckt s.17–18 (PDF s.24–25). CPS-SVK-1 v5 §§1.1–1.3, tryckt s.5. Edielnytt den 3 december 2026, Generella tekniska regler 24.A rev 7. EDI-avtal 2016 och 2026, inledningen och §§3.1 och 8.

[Källa 1](https://www.ediel.se/Portal/Document/3314#page=42) · [Källa 2](https://www.ediel.se/Portal/Document/3314#page=49) · [Källa 3](https://www.ediel.se/Portal/Document/3314#page=54) · [Källa 4](https://www.ediel.se/Portal/Document/451#page=25) · [Källa 5](https://www.ediel.se/Portal/Document/452) · [Källa 6](https://www.ediel.se/Portal/Document/2902) · [Källa 7](https://www.ediel.se/Portal/Document/3370) · [Källa 8](https://www.ediel.se/Portal/SystemMessage/EdielNews/2336)

**Källans omfattning.** Dokumenten fastställer varken vilken policy-OID den aktuella certifikatkedjan bär, vilken regel som har företräde vid CRL-avbrott för den kedjan eller ett enda numeriskt klientintervall.

**Tillämpning i Gridex.** Håll TLS, utgående S/MIME och dekryptering åtskilda. Läs den signerade CRL:ens faktiska giltighet, använd rätt CDP för certifikatkedjan och larma vid misslyckad hämtning enligt den aktuella profilen.

**Berörda LUCKA-rader.** T-21-LUCKA, T-24, WD-07

#### F-066

**Fråga.** Rättelse: kodlistan för fält 324 (P 26.A/27.A s. 77 och Bilaga 4 s. 125) tillåter E37 utan begränsning, medan modellen för Z18 (s. 36) bara har B77–B80 och Handboken s. 203 knyter E37 till Z15. Får E37 användas i Z18?

**Svar.** Använd B77–B80 i utgående Z18 enligt dess särskilda modell. Det faktiska Z18-exemplet i PRODAT 27.A sänder B79 vid slutkundens återkallelse, medan TGT 6.2.2 använder B80 vid uppsägning. E37 betyder att giltigt nätavtal saknas. Z15-modellen listar E37 och Handboken anger E37 i ett Z15 från nätet vid utflytt. Den gemensamma fältbeskrivningen och valideringsbilagan anger även E37 utan att särskilja Z18.

**Källbelägg.** PRODAT 27.A s. 35–36, §2.6 s. 77, bilaga 4 s. 125 och exemplet s. 143. Handboken 26B §§11.4.1 och 11.4.3 s. 203. TGT PRODAT Bilaga 1 nätägarflik C560.

[Källa 1](https://www.ediel.se/Portal/Document/3378#page=35) · [Källa 2](https://www.ediel.se/Portal/Document/3378#page=77) · [Källa 3](https://www.ediel.se/Portal/Document/3378#page=125) · [Källa 4](https://www.ediel.se/Portal/Document/3378#page=143) · [Källa 5](https://www.elmarknadshandboken.se/Dokumentation/Texter/NEMHB.pdf#page=204) · [Källa 6](https://www.ediel.se/Portal/Document/3300)

**Källans omfattning.** Z18-modellen och den gemensamma kodlistan för fält 324 ger olika besked om E37, och PRODAT fastställer ingen särskild kvittens för det mottagna fallet.

**Tillämpning i Gridex.** Bygg utgående Z18 enligt dess specifika modell B77–B80 och bygg Z15 från nätet med E37 när nätavtal saknas enligt dokumenterat fall.

#### F-067

**Fråga.** Rättelse: Elmarknadshandboken 26B s. 113–114 kräver kundstatus i Z09E, Z06E och Z05LK även vid konkurs, men P 26.A/27.A (s. 21, s. 73 och Bilaga 4 s. 124) begränsar fält 310 till dödsfall med koden Z41. Ska fält 310 utelämnas vid konkurs, eller finns en kod för konkurs?

**Svar.** Använd fält 310 med CCI++Z17 och CAV+Z41 när orsaken är dödsfall i Z09E, Z06E eller Z05LK. Z41 är den enda koden i Ediels PRODAT-lista för fältet. Handboken kräver också ifyllt kundstatusfält vid konkurs utan att ange en konkurskod. Att fylla Z41 skulle felaktigt ange att kunden är avliden. Att utelämna fältet vid konkurs skulle inte följa Handbokens skrivning.

**Källbelägg.** PRODAT 26.A och 27.A §2.2 s. 21, §2.6 s. 73 och bilaga 4 s. 124. Handboken 26B §§4.4.2–4.4.4 s. 113–114.

[Källa 1](https://www.ediel.se/Portal/Document/3378#page=73) · [Källa 2](https://www.ediel.se/Portal/Document/3378#page=124) · [Källa 3](https://www.ediel.se/Portal/Document/3338#page=73) · [Källa 4](https://www.elmarknadshandboken.se/Dokumentation/Texter/NEMHB.pdf#page=114)

**Källans omfattning.** PRODAT 26.A/27.A och Handboken 26B ger ingen gemensam teknisk konkursprofil med en giltig kod eller en regel om att konkursfältet får utelämnas.

**Tillämpning i Gridex.** I dödsfallsflödet, använd Z41 enligt PRODAT. Använd aldrig dödsfallskoden för en konkurs. Handlägg konkurs enligt dokumenterad väg tills motsägelsen rättats.

#### F-068

**Fråga.** Rättelse: Tidsserieprodukter 2026-09-28 anger fält 262 för E66-produkterna U108Q, UT304Q och UT305Q och fält 510 för UT304Q och UT305Q, medan U 25-A-5 s. 51 trycker ”-” för 262 i E66. Vilken gäller? Är bytet från S01 till E66 för U108Q avsiktligt, och kan ett korrigerat exempel publiceras?

**Svar.** Produktkatalogen anger J114=E66 och AR114 säger att U108Q ersatte U108 hösten 2023. U108 har S01 i J531 och markeras utgången samma höst. Bytet är därmed uttryckligen dokumenterat i katalogen. U108Q listar BR i 262. UT304Q (inmatning E18) och UT305Q (utmatning E17) listar både BR i 262 och SU i 510. Alla tre har 15/806 och markeras som från Svenska kraftnät. UTILTS s. 55 markerar 262 och 510 som oanvända för E66. Där fälten används i en tillämplig profil är 262 SG5/NAD+DDK/C082/3039 och 510 SG5/NAD+DDQ/C082/3039. T § 7.5 kräver mottagning av annars syntaxgiltiga nyttolaster med extra standardsegment markerade oanvända. Deras blotta förekomst ger därför inget negativt APERAK. U Bilaga 2 ger E29 när produktinstansen faktiskt strider mot relevant strukturinformation.

**Källbelägg.** Produktkatalogens Tidsserieprodukter rader 114, 123–126 och borttagna rad 531. U § 3.7.2 s. 55, SG5/NAD s. 79 och Bilaga 2 s. 130. T § 7.5 s. 37. De publicerade objekts- och aggregerade exempelsamlingarna saknar produktspecifika EDIFACT-exempel.

**Källans omfattning.** De två exempelsamlingarna har inget påvisat validerat wire-exempel för dessa tre katalograder och anger ingen företrädesregel för 262/510, produktspecifik BPI eller mottagarroll.

**Tillämpning i Gridex.** Pröva produktinstansen mot verifierad strukturinformation och följ § 7.5 för giltiga extra segment.

#### F-069

**Fråga.** Rättelse: Elmarknadshandboken 26B s. 152 säger att den summerade kvartsmätta månadsvolymen rapporteras separat (”mer om det i avsnitt 7.2”), men hanteringen togs bort (versionshistorik 23B s. 224) och produkterna utgick 2020 (Tidsserieprodukter, Borttagna A434–A444). Kan meningen tas bort?

**Delfrågor i CSV-filen**

- Ska delvolymen för kvartsmätta, månadsavräknade uttag rapporteras som egen serie, och i så fall med vilken produktkod, till vilken mottagare och med vilken frist?

**Svar.** Handboken s. 152 har kvar en uppmaning om särredovisning av kvartsmätt månadsvolym. Versionshistoriken för 23B s. 224 dokumenterar att den tidigare hanteringen i § 7.2.4 togs bort. De tidigare L403, L404, L405, L407, L408 och L410 finns i katalogens borttagna flik och markerades utgångna under 2020. L403 är dessutom ogiltig i PRODAT för tidpunkter från 1 januari 2020. PRODAT:s ändringshistorik dokumenterar att L917 utvidgades till all schablonavräknad förbrukning vid avvecklingen av Månadsvis tim. L917 ligger kvar som slutliga andelstal per BR, SU och NA genom E31. EIFS 9 kap. 1–6 §§ föreskriver ordinarie andelstal. Nätföretaget rapporterar preliminära andelstal med S03, från den 1:a till och med den 24:e i månaden före leveransperioden. Slutliga andelstal rapporteras med E31 senast sista dagen i den andra månaden efter leveransperioden. Mottagarna för andelstalen är elhandelsföretag och balansansvariga samt eSett enligt fördelningen i Handboken.

**Källbelägg.** H §§ 7.2.2–4 s. 151–152 och ändringshistorik för utgåva 23B s. 224. Tidsserieprodukters borttagna blad rader 434–444. EIFS 2025:1 6 kap. om beräkning och 9 kap. 1–6 §§ s. 17–18 om rapportering. PRODAT 26.A rev 4, ändringshistorik s. 10 (16.B.3–4) och fotnot s. 71. Aktiva Tidsserieprodukter rader 52–54 styrker L917/E31.

**Källans omfattning.** Ingen aktiv produktkod, särskild mottagare eller särskild frist anges för en obligatorisk separat rapport över denna delvolym i de bifogade aktuella reglerna.

**Tillämpning i Gridex.** Använd ordinarie S03 och E31. Föreslagen handboksrättelse är att stryka hänvisningen till särredovisning i §7.2.3.

**Berörda LUCKA-rader.** V45-I04
