# Kravspecifikation och systemdesign: svenskt Ediel-system för flera bolag

**Granskningsdatum:** 2026-12-03. **Roller:** elhandelsföretag (rollkod DDQ) och energitjänsteföretag, ESCO (rollkod DGI), svensk elmarknad. **Form:** fristående underlag; ingen jämförelse med befintlig kod.

## Läsanvisning och avgränsning

Krav har stabila ID:n. Varje krav är märkt:

| Märkning | Betydelse |
|---|---|
| **B** | Bindande regel: föreskrift (EIFS) |
| **T** | Teknisk anvisning från Svenska kraftnät (Ediel-anvisning). Bindande genom EIFS 2025:1 1 kap. 4 § femte stycket: meddelanden ska rapporteras i av Svenska kraftnät godkända format |
| **L**, **EU** | Lag eller förordning (ellagen, mätförordningen, förordning 2023:242, bokföringslagen) respektive kommissionens genomförandeförordning (EU) 2023/1162. Går före föreskrift |
| **H** | Svensk Elmarknadshandbok. "Ska" i handboken markerar krav, "bör/kan" rekommendation (H §0.1.1) |
| **R** | Rekommendation i källan |
| **TEST** | Krav i testhandledning för aktörs- eller systemtest |
| **D** | Föreslaget designbeslut, inte en marknadsregel |

**Underlag.** Samtliga bifogade dokument är lästa i sin helhet, även testdata för el och certifikatpolicyn (bilaga B6). Författningarna utanför underlaget är hämtade från riksdagens öppna data, EU:s publikationsbyrå och ei.se och lästa i de delar som rör rollerna (bilaga B7, med källkvitto och förbehåll). Kravspecifikationen är därefter kontrolläst mot källtexterna av en oberoende granskare (bilaga B8). Gas, NBS/XML mot eSett, MSCONS, DELFOR och ECP ligger utanför. Öppna frågor står i avsnitt 5.3 och, utskrivna en och en, i [OPPNA_FRAGOR.md](OPPNA_FRAGOR.md).

**Krav-ID.** ID med rent löpnummer (GOV-01, EL-19 …) kommer ur huvudgenomgången och ur PRODAT-anvisningen och de tekniska reglerna (bilaga B4). Löpnummer med bokstav visar vilken genomläsning kravet kommer ur och i vilken bilaga den fullständiga källtexten finns: **H** = Elmarknadshandboken (B2), **U** = UTILTS-anvisningen (B1), **N** = EIFS 2025:1, exempelsamlingar och kodlistor (B5), **T** = testhandledningarna (B3). Avsnitt 1.2 är grundmatrisen; avsnitt 1.3 är tilläggen. Samma regel kan förekomma ur flera källor; vid skillnad gäller lag och förordning före föreskrift, föreskrift före teknisk anvisning, och teknisk anvisning före handbok och testhandledning.

---

# 1. Källregister och regelmatris

## 1.1 Källregister

Kontrollerat 2026-12-03 mot utgivarnas webbplatser. "Hash lika" betyder att den bifogade filen är identisk med den publicerade.

| Kort | Dokument | Version, datum | Giltig | Länk | Typ |
|---|---|---|---|---|---|
| EIFS | Ei:s föreskrifter och allmänna råd om mätning och rapportering av överförd el | EIFS 2025:1, beslutad 2025-04-08 | fr o m 2025-06-01; ersätter EIFS 2023:1, som gäller för mätvärden före det datumet | [ei.se](https://ei.se/om-oss/publikationer/publikationer/foreskrifter-el/2025/foreskrift-eifs-20251) | B |
| EiT | Ei: Tillgång till mätvärden (vägledning; EU 2023/1162 tillämpas från 2025-01-05) | granskad 2026-01-05 | — | [ei.se](https://ei.se/bransch/matning-av-el/tillgang-till-matvarden) | vägledning |
| T | Ediel-anvisning Generella tekniska regler | 24.A rev 7, 2026-12-03 (rev 6, 2026-02-20, lästes först; rev 7 publicerades samma dag som granskningen och är jämförd rad för rad, se 6.3) | fr o m 2024-04-01 / 2024-10-01 | [Document/3314](https://www.ediel.se/Portal/Document/3314) | T |
| P | Ediel-anvisning PRODAT och APERAK | 26.A/16.B rev 4, 2026-11-04 | fr o m 2026-04-01; UNH-kod E2SE6A | [Document/3338](https://www.ediel.se/Portal/Document/3338) | T |
| PX | Uppgifter i PRODAT 26-A (Excel) | april 2026 | med 26.A | [Document/3361](https://www.ediel.se/Portal/Document/3361) | T |
| U | Ediel-anvisning UTILTS & APERAK (svensk) | 25-A-5, 2026-10-01 | fr o m 2026-10-01; UNH-kod E5SE5A | [Document/3364](https://www.ediel.se/Portal/Document/3364) | T |
| UX | UTILTS exempelsamling per objekt | E5SE5A rev 1, 2025-04-30 | — | [Document/3336](https://www.ediel.se/Portal/Document/3336) | exempel |
| AI | AI-listan | 14-A-3, 2025-04-01 | fr o m 2025-10-01 | [Document/3344](https://www.ediel.se/Portal/Document/3344) (hash lika) | T |
| KL | Tidsserieprodukter 2026-09-28; räkneverkskoder v1.7 | — | — | [2702](https://www.ediel.se/Portal/Document/2702), [2882](https://www.ediel.se/Portal/Document/2882) | kodlistor |
| H | Svensk Elmarknadshandbok | utgåva 26B, 2026-10-01 | aktuell utgåva | [NEMHB.pdf](https://www.elmarknadshandboken.se/Dokumentation/Texter/NEMHB.pdf) (hash lika) | H |
| AGT | Testhandledning aktörtest PRODAT 5.0.2 (2025-05-22), UTILTS 5.0.0 (2025-04-25) | — | — | [aktörtest](https://www.ediel.se/Info/aktortest) | TEST |
| TGT | Testhandledning systemtest PRODAT/UTILTS/APERAK 6.0.6 (2026-08-27) | — | — | [systemtest](https://www.ediel.se/Info/systemtest) | TEST |
| P27 | Ediel-anvisning PRODAT och APERAK | 27.A/16.B rev 1, 2026-11-04 | fr o m 2027-04-01 — inte i kraft | [Document/3378](https://www.ediel.se/Portal/Document/3378) | T, framtida |
| UE | UTILTS & APERAK User Guide (engelsk översättning av U) | 25-A-5 | som U; vid skillnad gäller den svenska | bifogad fil | T |
| UA | UTILTS exempelsamling aggregerade serier | E5SE5A rev 2, 2025-10-01 | — | bifogad fil | exempel |
| A5 | Ediel-anvisning APERAK (för DELFOR och MSCONS) | 05.B rev 5, 2026-08-07 | gäller inte APERAK på PRODAT eller UTILTS | bifogad fil | T, utanför rollerna |
| FOT | Föreskrifterna och tidsserieprodukter | 2013-01-24 | äldre översikt | bifogad fil | kodlista |
| TD | Testdata systemtest: PRODAT el 4-0-5, UTILTS el 3-1-0 (v2026), PRODAT gas 2-2 | — | — | bifogade filer | TEST |
| OMB | Testfall för ombud (presentation) | 2023-02-08 | — | bifogad fil | TEST |
| NBS | Testhandledning NBS systemtest 1.4.2, aktörtest 1.4.1 | 2026-04-30 | utanför rollerna (bilaga B3 §5.7) | bifogade filer | TEST |
| CP | Certifikatpolicy och CPS för Ediel-certifikat | version 5, 2005 | — | bifogade filer | T |
| PK | Processkartor PK11–PK82 till handboken | de lästa är daterade 2015 | stödmaterial; handboken gäller vid skillnad | bifogade filer | H |
| ELL | Ellagen (1997:857) | ändrad t.o.m. SFS 2026:1298 | gäller; **upphävs 2027-01-01** | riksdagens öppna data, hämtad 2026-12-03 | L |
| MF | Förordning (1999:716) om mätning, beräkning och rapportering av överförd el | t.o.m. SFS 2025:1260 | gäller; upphävs 2027-01-01 | som ovan | L |
| F242 | Förordning (2023:242) om leverans av el och aggregeringstjänster | t.o.m. SFS 2025:1321 | gäller; upphävs 2027-01-01 | som ovan | L |
| BFL | Bokföringslagen (1999:1078) | t.o.m. SFS 2024:342 | gäller | som ovan | L |
| EU1162 | Kommissionens genomförandeförordning (EU) 2023/1162 | ursprunglig lydelse; konsoliderad version kunde inte nås | tillämpas från 2025-01-05 | EU:s publikationsbyrå | EU |
| E242 | EIFS 2024:2 om elleverantörers information till elanvändare | ursprunglig lydelse | gäller | ei.se | B |
| EML, ESF | Elmarknadslagen (2026:1281), införandelagen (2026:1282), elsystemförordningen (2026:1522) | — | **från 2027-01-01** — inte i kraft; lästa i de delar som rör leverans, mätning och balansansvar | riksdagens öppna data | L, framtida |
| TID | Lag (1930:173) om beräkning av lagstadgad tid; rådets förordning (EEG, Euratom) nr 1182/71 | — | gäller | bilaga B11 | L, EU |
| EU855 | Kommissionens genomförandeförordning (EU) 2026/855 om uppgifter och förfaranden vid leverantörsbyte | — | i kraft (tjugonde dagen efter offentliggörandet; utfärdad 2026-04-14). Artikel 3 — elföretagens skyldighet att tillämpa referensmodellen i bilagan — tillämpas från 2026-12-31 (art. 12) | bilaga B11 | EU, framtida |
| EMU | Elmarknadsutveckling, branschvägledning om lagbytet 2027 (2026-09-04) och om energidelning (2026-09-21, 2026-09-24, 2026-10-27) | — | vägledning, inte föreskrift | bilaga B11 avsnitt B6 | vägledning |

I källhänvisningar betyder AGT-P och AGT-U aktörstesthandledningen för PRODAT respektive UTILTS, TSP kodlistan Tidsserieprodukter och RVK räkneverkskoderna.

**Profiler som gäller i dag**

| Meddelande | UNH | Gäller |
|---|---|---|
| PRODAT | `PRODAT:D:97A:UN:E2SE6A` | sedan 2026-04-01 (T §2.2; P §2.6) |
| APERAK på PRODAT | `APERAK:D:96A:UN:E2SE6A` | samma |
| UTILTS | `UTILTS:D:02B:UN:E5SE5A` | sedan 2025-06-01; utgåva 25-A-5 från 2026-10-01 (T §2.2; U omslag) |
| APERAK på UTILTS | `APERAK:D:04A:UN:E5SE5A` | samma (UX) |
| CONTRL | `CONTRL:2:2:UN:EDIEL2` | T §2.1.3 |

**Övergång och rättelser.** Aktuell version ska användas, och närmast föregående ska kunna tas emot i två veckor från giltighetsdagen. Regeln är generell (T §1.4 s. 4; upprepas i U Bilaga 1 s. 121) och står som GOV-08. Övergången till UTILTS 25-A-5 löpte ut i oktober 2026. 25-A-3, 25-A-4 och 25-A-5 är revisioner med samma UNH-kod, och U anger en enda giltig utgåva från 2026-10-01; fråga Q1 är besvarad så långt källorna räcker. PRODAT Bilaga 4 anger `E2SE5A` som giltig version för el. Raden är inte underhållen — den står kvar även i 27.A, vars UNH-kod är `E2SE7A` — och `E2SE6A` är enda giltiga kod i dag (P §2.6 s. 43 och 99; T §2.2 s. 19). Fråga Q2 är besvarad.

**Publicerat men inte i kraft — hålls utanför dagens krav**

| Datum | Ändring | Källa |
|---|---|---|
| 2027-01-01 | Energidelning får användas med dagens PRODAT-typer (transaktionstyp `S17`, bara kvartsupplösning) | P §2.3 s. 36 |
| 2027-04-01 | PRODAT 27.A: UNH-kod `E2SE7A` och ny transaktionstyp `S19` (energidelning) i Z13, Z14, Z15 och Z18. Fältmatris, segment och APERAK är oförändrade | [Document/3378](https://www.ediel.se/Portal/Document/3378); bilaga B4 §5.11 |
| 2027-07-01 | Sistahandsleverantör ersätter anvisad elleverantör; Z04A kan då avse sistahandsleverantör | P27 §1.7, §2.1 |
| mars 2027 | Bilateral handel stänger 25 min och intradag 30 min före driftkvarten — berör inte Ediel-meddelanden för rollerna | H s. 63–64 |
| tidigast april 2027 | UTILTS: planerat krav på ett enda positivt APERAK per felfritt meddelande | U kap. 1 punkt 25 |
| 2027-01-01 | EIFS 2026:8 (innehåll i elnätsfaktura) — berör inte Ediel-meddelanden | H kap. 9 |
| 2027-01-01 | Ellagen, mätförordningen och förordning 2023:242 upphävs och ersätts av elmarknadslagen och elsystemförordningen, med ny numrering och ny term ("systemansvarig" för nätföretag). Lagrumshänvisningar i EIFS, handboken och denna specifikation blir föråldrade. Tabell gammalt → nytt lagrum: bilaga B7 avsnitt D | EML, ESF |
| 2027-01-01 | 14-dagarsregeln får ny ordalydelse ("ska ges möjlighet att överta … senast 14 dagar efter en anmälan"), och elleverantören ska anmäla uppsägning av ett avtal till den systemansvariga samma dag (fråga Q28) | EML 12 kap. 3 §, 12 § |
| 2027-07-01 | Anvisning upphör; leveransskyldig sistahandsleverantör tar över (störst marknadsandel i området, kunder under 100 000 kWh per år). Därefter krävs alltid Z03 för att få en leverans; Z04A finns kvar bara för undantagsfall som konkurs och förlorad balansansvarig | EML 12 kap. 4–6 §§; införandelagen 21, 25 §§; EMU |
| 2026-12-31 | EU 2026/855 artikel 3 börjar tillämpas (förordningen i övrigt gäller redan): elföretagen ska tillämpa referensmodellen i bilagan. Det tekniska bytet ska kunna slutföras inom 24 timmar, vilken arbetsdag som helst. Ny leverantör ska kontrollera kundens identitet, ha kundens tillstånd och ange startdatum i framtiden; ett pågående byte avbryts bara före leveransstart och inom ångerfristen; nuvarande leverantör får inte hindra bytet. Förordningen föreskriver inget format | EU855 art. 1, 3, 5, 6 |
| 2027-01-01 | Branschens tillämpning: Z04L ska sändas inom 24 timmar från mottagen Z03L (i dag tredje dagen), och Z03L anmäls fortsatt senast 14 dagar före leveransstart. Bevakningen av utestående Z03L kortas | EMU 2026-09-04 |
| 2027-01-01 | Energidelning: elanvändaren anmäler till sin elleverantör, som ska ta emot anmälan, föra register och göra avdrag kvart för kvart. Elleverantör som medverkar ska ha rollen energitjänsteföretag och vara godkänd för Z13, Z14, Z15 och Z18. Fram till 2027-03-31 finns ingen kod för energidelning i PRODAT, så systemet måste själv hålla reda på vilka ärenden som avser energidelning | ESF 13 kap.; EML 14 kap.; EMU |
| 2027-01-01 | Ei:s föreskrifter EIFS 2025:1 och 2024:2 gäller oförändrat över lagbytet och uppdateras successivt (webbtext utan datum, inte ett beslut). Lagrumshänvisningarna i dem blir alltså föråldrade tills vidare | ei.se, sidan Föreskrifter el |
| 2027-01-01 | Elleverantören får inte säga upp avtal eller begära avbrott medan ett klagomål eller en tvist om samma sak är obesvarad; dynamiskt elpris kräver särskilt samtycke | EML 12 kap. 24 §, 25 § |

Kravet på systemet i dag är att regelkatalogen kan bära flera utgåvor med giltighetstid (GOV-02) och att mottagningen klarar två utgåvor samtidigt under en övergång (GOV-08). Skillnaderna i 27.A står rad för rad i bilaga B4 §5.11.

## 1.2 Regelmatris

Kolumnen *Roll*: EL = elhandelsföretag, ES = energitjänsteföretag, A = alla.

### Styrning (GOV)

| ID | Typ | Källa | Roll | Utlösande villkor | Förväntat utfall |
|---|---|---|---|---|---|
| GOV-01 | B | EIFS 1 kap. 4 § | A | Rapporter, anmälningar och underrättelser till elleverantör, balansansvarig, nätföretag | Sker elektroniskt i Ediel, i av Svenska kraftnät vid var tid godkända format |
| GOV-02 | D | T §1.4; P §1.5 | A | Ny utgåva eller revision publiceras | Regelkatalogen bär flera utgåvor med giltig-från/till; varje behandlat meddelande sparar vilken utgåva det prövades mot |
| GOV-03 | B | EIFS 1 kap. 2 § | A | Tid anges | Mätvärden registreras i svensk normaltid utan sommartid. Tidpunkter för insamling, beräkning och rapportering anges i aktuell tid. Vardag = inte lördag, söndag, allmän helgdag, midsommar-, jul- eller nyårsafton |
| GOV-04 | B | EIFS 1 kap. 4 § | A | Meddelande mottaget | Kvitteras inom 30 minuter efter att det kommit mottagaren tillhanda |
| GOV-05 | B (EL), D (ES) | EIFS 1 kap. 4 § tredje stycket | A | Eget meddelande saknar kvittens | Mottagaren uppmärksammas inom tre vardagar; avsändaren ska kunna visa att meddelandet sändes i tid och att kvittens kontrollerats. Föreskriften gäller avsändare av meddelanden enligt 7–11 kap., alltså elhandelsföretaget. För energitjänsteföretagets Z13 och Z18 (12 kap.) tillämpas samma rutin som designbeslut |
| GOV-06 | T | T §7.7 | A | All trafik | Utväxlingslogg (tid, parter, UNB-referens, typ, kvittensstatus) sparas minst 30 dagar |
| GOV-07 | T | T §7.8 | A | Drift | Klockan avviker högst ±2 sekunder |

### Identitet och bolag (ID)

| ID | Typ | Källa | Roll | Villkor | Utfall |
|---|---|---|---|---|---|
| ID-01 | T | T §5.1 | A | Bolag registreras | Ett Ediel-id per juridisk person oavsett antal roller |
| ID-02 | T | T §5.2.3 s. 27–28 | A | Meddelande byggs eller tas emot | Rollen står i UNB Application Reference: `23-DDQ-PRODAT`, `23-DGI-PRODAT`; för UTILTS `23-<roll>-<typ>-<T, S eller processtyp>`. Värden per UTILTS-typ står i bilaga B1 §5.1. E66 med kvartsupplösning bär `-T`, med månadsupplösning `-S` (UTL-N40) |
| ID-03 | T | T §5.2.2 | A | Ombud används | Ombudets id i UNB; juridisk part i NAD. Systemet håller isär teknisk och juridisk part |
| ID-04 | D | — | A | Varje post | Bärs av nyckeln (bolag, miljö, roll) |
| ID-05 | T, D | P §3.2 s. 90; T §2.2 s. 18 | A | Inkommande fil kan inte knytas entydigt till ett bolag och en roll | PRODAT: negativt APERAK (applikationsfel) inom 30 min från den identitet filen var adresserad till, och filen läggs i handläggning; ingen effekt registreras. Är fältet `NAD+DO` självt fel ges ERC 42 med fält 208; när fältet är riktigt men filen hamnat hos fel aktör anger källan ingen kod (fråga Q22). Bara när ingen applikation alls kan ta emot filen får negativt CONTRL användas (ACK-30). UTILTS och kvittenser som inte kan bindas hålls för handläggning (designbeslut) |
| ID-06 | T | T §4.2 | A | UNB 0035 i eget utskick | `1` endast i test, utelämnas i produktion |
| ID-07 | TEST, D | TEST-20, TEST-21; T §4.2 | A | Mottagen fil från Edielportalens testsystem (avsändare 91100) | Klassas som testtrafik oavsett testflagga: testsystemet sänder aldrig flaggan, och aktörstestet går mot bolagets produktionsadress. Filen kvitteras fullt ut inom 30 min men får aldrig skapa leverans, tillstånd eller mätvärde i produktion. Övrig trafik där flagga och miljö inte stämmer hålls (designbeslut) |
| ID-08 | B | EIFS 12 kap. 6 § | ES | ESCO identifieras hos nätföretaget | Sker genom Ediel-systemets kontaktvägar och förutsätter godkänd Ediel-aktör |

### Transport (TR)

| ID | Typ | Källa | Villkor | Utfall |
|---|---|---|---|---|
| TR-01 | T | T §3.1, Bil. A.1.1 | Sändning | En bilaga per mail = en överföring; `Content-Type: application/EDIFACT`, base64, inte multipart |
| TR-02 | T | T §3.1, Bil. A.2 | Förbindelse | TLS 1.2 eller senare, tvingad |
| TR-03 | T | T §3.1, Bil. A.3 | PRODAT sänds | S/MIME-krypteras med mottagarens samtliga giltiga certifikat; kvittenser krypteras inte. Format och algoritmer står i TR-14; ingen signering förekommer |
| TR-04 | T | T Bil. A.3.2.1 s. 44; §3.1 s. 20 | Giltigt certifikat för mottagaren saknas, eller tillfälligt systemfel | PRODAT ska sändas i klartext och administratören larmas; får bara ske i undantagsfall. TLS gäller ändå (TR-19) |
| TR-05 | T | T Bil. A.3.2.3 | Mottagning | Systemet kan ha flera egna certifikat; nyaste nyckeln prövas först |
| TR-06 | T | T §3.1 | Ämnesrad | `<meddelandenamn> <UNB-segment>` |
| TR-07 | T | T §3.1 | Meddelande färdigt | Sänds så snart det är färdigt |
| TR-08 | T | T §7.6 | Storlek | Rekommenderat högst 10 MB; uppdelning görs av applikationen |

### Kuvert och syntax (ENV)

| ID | Typ | Källa | Villkor | Utfall |
|---|---|---|---|---|
| ENV-01 | T | T §4.1 | Fil byggs/läses | UNA sänds alltid; vid läsning gäller UNA:s separatorer; `?` släpper `' + : ?` |
| ENV-02 | T | T §4.2, §6.1 | PRODAT, UTILTS, deras APERAK | `UNOC:3`, ISO 8859-1 |
| ENV-03 | T | T §4.2 | UNB 0020 | Högst 14 tecken, unik över tid per avsändare |
| ENV-04 | T | T §5.2.5 | UNB datum/tid | Lokal tid |
| ENV-05 | T | T §6 s. 34 | Identitetsfält | Egen sändning: versaler, inga blanktecken, inga å/ä/ö. Mottagning: gemener i id-fält får inte ge avvisning; regeln gäller "om inte annat överenskoms" och anvisningens egna exempel har gemener |
| ENV-06 | T | T §2.1.2 | Syntaxkontroll | Mot UN/EDIFACT: M-element, format, repetitioner, UNT- och UNZ-räknare, referenser UNB/UNZ och UNH/UNT, separatorer. Inga kontroller mot Ediel-anvisningen |
| ENV-07 | T | T §6 | Styrtecken i filen | Negativt CONTRL |
| ENV-08 | T | T §2.1.1 | Avslutande blanktecken i dataelement | Negativt CONTRL |
| ENV-09 | T | T §2.1.2 | Inledande nollor | Godkänns i alfanumeriskt fält; negativt CONTRL i numeriskt |
| ENV-10 | T | T §4.2, §2.1.2 | UNB-referens redan mottagen från samma avsändare | Den senare avvisas med negativt CONTRL |
| ENV-11 | T | U §3.6.19 | UTILTS med fler än ett meddelande i kuvertet, eller fler än en juridisk mottagare | Inte tillåtet; se fråga Q3 om vilken kvittens |
| ENV-12 | T | P §2.1 | PRODAT-kuvert | Får innehålla flera meddelanden men bara av samma funktion |
| ENV-13 | T | T §7.5 | Segment/element som finns i UN/EDIFACT men inte används i Sverige | Får inte ge negativt CONTRL |

### Kvittenser (ACK)

| ID | Typ | Källa | Roll | Villkor | Utfall |
|---|---|---|---|---|---|
| ACK-01 | T | T §2.1 (rev 7: "mottagaren alltid ska svara med CONTRL efter mottaget meddelande"); H §10.3.1 s. 197 | A | Överföring mottagen (inte CONTRL) | Egen sändning begär alltid CONTRL. Mottagning: CONTRL sänds alltid, positivt eller negativt, även när begäran saknas. Handboken och systemtestets fall 1.5.1 förutsätter begäran för positivt CONTRL, men den tekniska anvisningen har företräde. Normalt inom 3 min från ankomst, senast 30 min. Sänds även på APERAK och UTILTS-ERR, aldrig på CONTRL |
| ACK-02 | T | T §2.1.3 | A | CONTRL byggs | Ett UCI med originalets UNB-referens (högst 14 tecken), avsändare, mottagare och kod `1` eller `4`; UNB 0031 utelämnas; Application Reference som originalet |
| ACK-03 | T | T §2.1 | A | Negativt CONTRL mottaget, eller inget inom 30 min | Larm |
| ACK-04 | T | T §2.2; P §3.2, Bil. 1 s. 111 | A | PRODAT eller UTILTS mottaget | APERAK inom 30 min; negativ kvittens sänds även om kvittens inte begärts. Z01 besvaras med Z02 eller negativt APERAK; positivt APERAK på Z01 sänds bara om det begärts |
| ACK-05 | T | T §2.2 | A | Kvittens sänd | Positivt får inte följas av negativt på samma meddelande, eller omvänt |
| ACK-06 | T | P §3.2 | A | PRODAT med flera anläggningar, en felaktig | Den felaktiga avvisas, övriga godkänns |
| ACK-07 | T | P §3.3 s. 94, §3.5 s. 100; Bil. 4 s. 122 | A | PRODAT-huvud oläsligt, eller löpnummer (fält 314) börjar inte på 1, har lucka eller står i fel ordning | APERAK med BGM-funktion `27`: hela meddelandet avvisas. Oläsligt huvud: ERC 40 med FTX 102. För löpnummerfel anger källan ingen ERC-kod (designbeslut D10: ERC 42 med fält 314) |
| ACK-08 | T | P §3.3 | A | APERAK på PRODAT byggs | `RFF+ACW` = originalets BGM-id; per anläggning ERC 100/40/41/42, FTX med fältnummer eller kod 100, 102–110 (ACK-27; 101 finns inte) och fast text, `RFF+Z07`, `RFF+LI` |
| ACK-09 | T | P §3.3 | A | Samma BGM-id från samma avsändare igen | ERC 40, FTX 103 |
| ACK-10 | T | P §3.3 | A | Samma ärende igen (typ, anläggning, kund, leverantör, ärendereferens) | ERC 40, FTX 104 |
| ACK-11 | T | P §3.2 | A | Rättat PRODAT sänds efter negativt APERAK | Nytt BGM-id |
| ACK-12 | T | P §4.1 | A | Omsändning av samma fil | Bara om den inte kom fram; efter negativt CONTRL rättas och sänds hela meddelandet om |
| ACK-13 | T | U kap. 4; §5.2 | A | UTILTS: fel i huvudet | Ett negativt APERAK (BGM `313`) för hela meddelandet; inga fler kontroller |
| ACK-14 | T | U kap. 4; Bil. 1 | A | UTILTS-transaktion bryter mot anvisningen | Negativt APERAK för transaktionen: ERC `41` eller `42`, fältnummer i FTX |
| ACK-15 | T | U kap. 4; Bil. 2 | A | UTILTS-transaktion klarar anvisningen men kan inte lagras | UTILTS-ERR med avvisningsorsak |
| ACK-16 | T | U §5.2 | A | Övriga transaktioner | Positivt APERAK (BGM `312`, ERC `100`, "OK"); positiva och negativa blandas aldrig i samma APERAK |
| ACK-17 | T | U §5.2 | A | Positivt APERAK sänds | Betyder att transaktionen är mottagen och lagrad — lagring sker före kvittens. Undantag: aviseringsfallet (MV-09, ACK-U36) |
| ACK-18 | T | U §3.4 | A | UTILTS-ERR byggs | Bara avvisade transaktioner; ett UTILTS-meddelande per ERR; `RFF+TN` = originalets transaktions-id; begär APERAK; besvaras aldrig med ERR |
| ACK-19 | T | T §7.5; P Bil. 4 | A | Fält märkt X, eller D där villkoret inte är uppfyllt, förekommer | Accepteras; innehållet får ignoreras och får inte ge negativt APERAK |
| ACK-20 | D | — | A | Kvittensbeslut fattat | Lagras beständigt före sändning; ombearbetning av samma original ger samma kvittens |

### Elhandelsföretag (EL)

| ID | Typ | Källa | Villkor | Utfall |
|---|---|---|---|---|
| EL-01 | B | EIFS 10 kap. 1 § | Giltigt avtal om påbörjande eller övertagande av leverans | Anmälan via Ediel med: egna och nätföretagets Ediel-id, anläggnings-id, områdes-id, balansansvarigs id, kundens identitet, namn och adress, orsak, tidslängd på mätvärden (kvart/månad), startdatum |
| EL-02 | B | EIFS 10 kap. 1 § | Tvist om avtalets giltighet | Anmälan får inte sändas |
| EL-03 | B | EIFS 10 kap. 1 § | Konsument har lämnat skriftlig accept | Anmälan sänds omedelbart |
| EL-04 | H | H §10.2.1 (s. 192) | Z03L sänds | Senast 14 dagar och tidigast 14 månader före leveransstart |
| EL-05 | H, B | H §10.2.1, §4.1.5; EIFS 11 kap. 18 § tredje stycket | Z03LK sänds | Senast inflyttsdagen, tidigast 14 månader före. Kommer anmälan inte nätföretaget tillhanda senast samma dag som uttaget påbörjas anses anvisad elleverantör vara leverantör |
| EL-06 | B | EIFS 10 kap. 3 § | Avtal ångras eller leveransen ska inte ske | Återtagande (Z03C) sänds omedelbart; ska så långt möjligt vara nätföretaget tillhanda senast fyra kalenderdagar före start (övertagande) respektive senast samma dag (påbörjande). Föreskriftens första stycke nämner fyra kalenderdagar för båda fallen; läsningen här stöds av 11 kap. 8 § (tolkning) |
| EL-07 | B | EIFS 11 kap. 5 § | Nätföretaget har kontrollerat anmälan | Besked: fullständig och behandlas; fullständig men bevakas i väntan på nätavtal; eller felaktig med angivna fel. Motsvarar APERAK |
| EL-08 | B | EIFS 11 kap. 6 § | Fullständig anmälan mottagen | Bekräftelse (Z04) senast tredje dagen, med anläggningsadress, kund, mätare, siffror, konstant, register, tidslängd, rapporteringsfrekvens, avräkningsmetod, mätvärdesidentitet, starttid, årsförbrukning |
| EL-09 | B | EIFS 11 kap. 9 § | Annan leverantör tar över | Befintlig leverantör får besked (Z05) inom tre kalenderdagar med orsak och sluttidpunkt |
| EL-10 | B | EIFS 11 kap. 8 §, 10 § | Återtagande mottaget | Bekräftelse (Z04C) senast dagen före leveransstart (övertagande) eller inom tre kalenderdagar (påbörjande); befintlig leverantör får besked att leveransen kvarstår (Z05C) senast dagen före den dag leveransstart skulle ha skett |
| EL-11 | B | EIFS 10 kap. 4 § | Byte av balansansvarig | Anmälan (Z09B) med anläggning, område, ny balansansvarig, starttid. H §10.2.1: senast en månad före |
| EL-12 | B | EIFS 10 kap. 5 §; 11 kap. 11 §; H §4.3.5 | Avtal som kräver kvartsmätning ingås eller upphör | Anmälan (Z09F/Z09G). Nätföretaget meddelar ändringen omedelbart och senast inom 40 kalenderdagar: Z06F, eller Z10 om mätaren byts, eller bara positivt APERAK om kvartsmätning redan tillämpas (EL-H41). Samma meddelande kan komma utan egen anmälan när elanvändaren själv begärt ändringen (EL-N13) |
| EL-13 | B | EIFS 10 kap. 2 §, 6 § | Avtal om mottagen produktion ingås eller upphör | Anmälan (Z03 respektive Z09D): innan mottagandet påbörjas, respektive omgående (EL-N9, EL-N10) |
| EL-14 | B | EIFS 11 kap. 12 §, 13 § | Uttag påbörjas utan anmälan; produktion matas in | Anvisad respektive mottagningspliktig leverantör får besked inom tre kalenderdagar (Z04A, Z04D) |
| EL-15 | H | H §1.4.5, §10.2.1 | Avtal hävs | Z08H senast hävningsdagen, aldrig retroaktivt, bara för konsumtionsanläggning; kan inte återtas. Svar Z05L inom tre dagar med samma ärendereferens och samma slutdatum (EL-H32) |
| EL-16 | T | P §3.2 | Z04 kommer före positivt APERAK på Z03 | Inget fel; Z04 gäller som kvittens |
| EL-17 | T | P §3.2 | Anläggning avvisad i APERAK | Inget Z04 väntas på den; ärendet är avslutat som avvisat |
| EL-18 | B | EIFS 7 kap. 10 §; 4 kap. 4 § | Leverans övertas eller påbörjas i månadsavräknad uttagspunkt | Uppskattad förbrukning för de tolv följande månaderna (UTILTS S02) kommer senast tre kalenderdagar före övertagande, eller fyra vardagar efter påbörjande. Gäller bara månadsavräknade punkter (MV-H11) |

### Energitjänsteföretag (ES)

| ID | Typ | Källa | Villkor | Utfall |
|---|---|---|---|---|
| ES-01 | B | EIFS 12 kap. 8 § | ESCO vill ha tillgång till en elanvändares mätvärden | Meddelande via Ediel (Z13) med: nätföretagets och eget Ediel-id, elanvändarens identitet, start, slut eller tills vidare, riktning, energiprodukt, syfte, tidsplan för överföring |
| ES-02 | B | EIFS 12 kap. 8 § | Elanvändaren är inte fysisk person | Syfte behöver inte anges |
| ES-03 | T | P §2.2, Bil. 4 | Z13 byggs | Kund-id får inte vara födelsedatum; inget anläggnings-id; avtalsreferens obligatorisk; avsändaren förutsätts ha avtal med nätägaren |
| ES-04 | H | H §10.2.1; §11.3 s. 201 | Z13V / Z13VH | V: start högst tre år tillbaka (eller från nätavtalets start) och senast dagens datum; slutdatum bör inte anges och ska annars vara framtida. VH: start högst tre år tillbaka och senast gårdagen; slutdatum obligatoriskt och historiskt (ES-21) |
| ES-05 | B | EIFS 12 kap. 9 § | Tillstånd | Giltigt om godkänt för anläggningen av elektroniskt identifierad, behörig elanvändare, och bara om giltigt elnätsavtal finns för perioden |
| ES-06 | B | EIFS 12 kap. 10 § | Inget godkännande inom tre veckor | Tillståndet är ogiltigt (Z14N, status A76) |
| ES-07 | H | H §11.3.2–11.3.4 | Kunden godkänner en delmängd | Z14 innehåller bara godkända anläggningar; för nekade sänds inget. Nekas en del aktivt och resten lämnas obesvarad kommer i stället Z14N med A13 (ES-H04) |
| ES-08 | T | P §2.2, §2.6, Bil. 5 | Z14 V/VH mottaget | Per anläggning: id, nätområde, rapportstart (DTM 90), ev. slut (DTM 91), tidslängd, mätmetod, frekvens, riktning, status A74, tidsstämpel (DTM 693), tillståndets id (`RFF+Z09`), ärendereferens som i Z13; dessutom energiprodukt, elanvändare (id, namn, land), anläggningsadress (`NAD+IT`, obligatorisk från 26.A) och för privatkund samma syfte som i Z13 (ES-22) |
| ES-09 | T | P §2.6, Bil. 5 | Z14N mottaget | Transaktionstyp `Z96`, status A13 eller A76, inget anläggnings-id; kopplas på ärendereferensen |
| ES-10 | B | EIFS 12 kap. 8 § | Tillstånd godkänt | Rapportering börjar inom en kalendervecka, eller från angivet startdatum om det är senare; krävs byte av avräkningsmetod, senast inom 40 kalenderdagar |
| ES-11 | B | EIFS 12 kap. 10 § | Tillstånd avslutas av kund eller ESCO | Rapporteringen upphör vid nästkommande dygnsskifte |
| ES-12 | B | EIFS 12 kap. 10 § | Elnätsavtalet upphör | Tillståndet ska avslutas (Z15, E37) |
| ES-13 | H, T | H §11.4; P Bil. 4 s. 125, Bil. 5 s. 140–142 | Avslut | ESCO sänder Z18 → Z15. Kund återkallar → Z15. Utflytt → Z15 med E37, sänds dagen efter. Z15C återtar felaktigt avslut. Orsakskod: handboken anger B80 för avslut på ESCO:s begäran och B79 när kunden återkallar, men anvisningens exempel har B79 i både Z18 och Z15. Testdata avgör: Z18 och det Z15 som svarar på Z18 bär B80; Z15 utan föregående Z18 bär B79. Eget Z18 sänds med B80. Mottagningen godtar B77–B80 och E37, avvisar okända koder (ERC 42 fält 324) och styr inte logiken på orsakskoden |
| ES-14 | H | H §11.3.6 s. 202 | Z13 inte godkänd | Kan begäras på nytt först efter 21-dagarsfristen, räknad från den ursprungliga Z13 (tolkning, fråga Q18); tillkommande anläggningar kräver ny Z13 |
| ES-15 | T | P §1.7 (25.A.2) | Annullering | Z13 och Z14 kan inte annulleras; undertyp C finns bara för Z15 |
| ES-16 | B | EIFS 7 kap. 3 §, 4 §, 8 § | Tillstånd aktivt | Enskilda mätvärden rapporteras även till godkända berättigade parter: kvartsmätta dygnsavräknade punkter (uttag och inmatning) senast kl 09.00 dagen efter mätdygnet; månadsavräknade på begäran (ES-N27) |
| ES-17 | H | H §11.5; U §3.6.11 | Rapportering till ESCO | Sker som till elhandelsföretag och enligt Z14; E66 med anledning `E23` och rollkod `DGI` |

### UTILTS och mätvärden (UTL, MV)

| ID | Typ | Källa | Roll | Villkor | Utfall |
|---|---|---|---|---|---|
| UTL-01 | T | U §3.6.1; EIFS 1 kap. 2 § | A | Tid i UTILTS | Svensk normaltid, `DTM+735:?+0100:406`; ett dygn har 96 kvartar året om |
| UTL-02 | T | U §3.6.2 | A | Period | Från och med start till, inte med, slut; start ≠ slut |
| UTL-03 | T | U Bil. 1 s. 122, 125; §5.2 | A | Framtida tidpunkt i meddelandedatum (205), leveransperiod (245; kontrolleras i E66, E31, E30, S01, S05, S07 men inte i S02–S04) eller registreringstid (512) | Negativt APERAK, kod 42. Fält 205 är huvudfält: hela meddelandet avvisas. Fält 245 och 512: bara transaktionen |
| UTL-04 | T | U Bil. 2; §3.6.18 | A | Slut före start; kvart/tim-period över ett dygn utan att undantaget gäller; slut senare än registreringstid | UTILTS-ERR `E50` |
| UTL-05 | T | U Bil. 2 | A | Antal observationer stämmer inte med period och upplösning | UTILTS-ERR `E87` |
| UTL-06 | T | U §3.6.4; Bil. 2 | A | Kvartsvärde med fler än 3 decimaler; månadsavräknat värde med decimaler | UTILTS-ERR `E51` |
| UTL-07 | T | U Bil. 1, Bil. 2; UX Bil. 4 ex. 4 | A | Okänd eller ogiltig enhetskod / giltig enhet som inte passar serien / okänd anläggning / fel nätområde / okänd mätare / okänt register eller fel antal register | Negativt APERAK 42, fält 264 (anvisningen; exempelsamlingarna skriver 264a — sänd 264, ta emot båda, fråga Q25) / UTILTS-ERR `E73` / `E10` / `E49` / `E61` / `E62`. Enhet kontrolleras per produkt: aktiv energi `KWH`, reaktiv `K3`, effekt `KWT` |
| UTL-08 | T | U Bil. 2 | EL, ES | Anläggningen känd men perioden ligger utanför bolagets rätt i den aktuella rollen | UTILTS-ERR `E50` (tolkning: källan säger "anläggningen är känd, men perioden är fel" utan att nämna leverans eller tillstånd) |
| UTL-09 | T | U §3.6.11; UX 2d, 3a | EL / ES | E66 mottaget | Anledning normalt `E88` till elleverantör och `E23` till energitjänsteföretag, om inte annat överenskommits. `E44` och `E23` förekommer till elleverantör (UTL-N55) och får inte avvisas. En anledning per meddelande |
| UTL-10 | T | U §3.6.12 | A | `RFF+TN` saknas eller stämmer inte | Ingen avvisning; fältet används bara för koppling |
| UTL-11 | T | U §3.6.9 | A | Kvalitet | Ingen kod = godkänt; `56` beräknat (likställs med godkänt); `21` temporärt (ska ersättas); `46` saknas (värdet `NULL`). Kodkontrollen godkänner även `113` (bara aggregerat) och `125` (bara E30) |
| MV-01 | B | EIFS 7 kap. 3 §, 4 § | EL, ES | Kvartsmätt dygnsavräknad uttagspunkt, eller inmatningspunkt (MV-N17) | Värden väntas senast kl 09.00 dagen efter mätdygnet |
| MV-02 | B | EIFS 7 kap. 5 § | EL | Slutliga värden saknas för dygnsavräknade kvartsvärden | Preliminära rapporteras och märks; slutliga senast tolfte dagen efter mätdygnet (trettionde vid platsbesök för felavhjälpning och säkring ≤ 63 A). Saknat värde som blir tillgängligt rapporteras inom en vardag (MV-N18). För energitjänsteföretag följer samma hantering av kravet på lika villkor (GOV-N3) |
| MV-03 | B | EIFS 7 kap. 7 § | EL | Månadsavräknad uttagspunkt | Värden väntas senast femte vardagen i månaden efter |
| MV-04 | B | EIFS 7 kap. 1 § | A | Rapportering | Mätarställning vid periodens början och slut (utom vid ström-/spänningstransformator); slutliga värden märkta beräknat eller uppmätt; bibehållen energiupplösning |
| MV-05 | R (allmänt råd) | EIFS 7 kap. 1 § allmänna råd | EL | Kvartsvärden rapporteras | Elleverantören är skyldig att ta emot och behandla kvartsvärden |
| MV-06 | T | U §3.6.14 | A | Ny transaktion för samma serie och period | Senaste registreringstidpunkt gäller; rättelser sänds som original (`BGM … +9`) |
| MV-07 | T | U §5.2 | A | Äldre transaktion kommer efter nyare | Får inte avvisas; positivt APERAK. Om det äldre värdet sparas avgör mottagaren (designbeslut: sparas som historik, blir inte aktuellt) |
| MV-08 | T | U §3.6.6 | A | Rättelse inom 12 dagar | Tas alltid emot, oavsett om kvaliteten blir bättre eller sämre; ändring av godkända värden för enskilda anläggningar ska dock alltid aviseras (MV-09) |
| MV-09 | T | U §3.6.6 | A | Aviseringspliktig rättelse med nyare registreringstid | Positivt APERAK även om avisering inte hunnit fram; ingen ny kvittens får sändas senare |
| MV-10 | B | EIFS 7 kap. 9 § | A | Fel i mätvärden | Nätföretaget redovisar orsak och korrigerar inom skälig tid (normalt 14 kalenderdagar, allmänt råd) |
| MV-11 | T | U Bil. 1 s. 121–122 | A | Dokument-id (203) eller transaktionsnummer (505) som avsändaren redan använt | Dokument-id: negativt APERAK (BGM `313`) för hela meddelandet, ERC 42, fält 203, utan `RFF+ACW`. Transaktionsnummer: negativt APERAK 42, fält 505, för transaktionen. Ingen ny revision. En riktig omsändning av mätvärden har nytt transaktionsnummer och oförändrad registreringstid (MV-U38) |

## 1.3 Regelmatris, tillägg ur den fullständiga genomläsningen

Raderna kompletterar 1.2. Hänvisningar som "bilaga B1 §5.4" pekar på fullständiga fält- och segmenttabeller i bilagorna.

### Styrning (GOV) — tillägg

| ID | Typ | Källa | Roll | Villkor | Utfall |
|---|---|---|---|---|---|
| GOV-08 | T | T §1.4 s. 4 | A | Ny anvisningsversion börjar gälla | Aktuell version ska alltid användas; under två veckor från giltighetsdagen ska även närmast föregående giltiga version kunna hanteras. Gäller alla anvisningar. För 27.A: E2SE7A från 2027-04-01, E2SE6A ska kunna tas emot t.o.m. 2027-04-14. Rev 7 har tagit bort fotnoten om att den gamla koden "upphör att gälla" på dagen, så tvåveckorsregeln står oemotsagd |
| GOV-09 | T | T §1.4 s. 4 | A | Omsändning över ett versionsskifte | Den version som gäller när meddelandet sänds används, om inget annat överenskommits bilateralt |
| GOV-10 | T | P §1.5 s. 6; T §1.4 s. 4 | A | Planering | Versionsbyte högst två gånger per år (april/oktober), publiceras normalt minst 6 månader i förväg; revisioner kan komma löpande → regelkatalogen måste kunna ta en ny revision utan versionsbyte |
| GOV-11 | T | T §7.3 s. 37; §5.2.1 s. 26 | A | Bolag ska använda Ediel-id (även i NAD) | Bolaget ska ha giltigt Ediel-/EDI-avtal med Svenska kraftnät. Saknar någon part Ediel-avtal krävs separat EDI-avtal mellan parterna |
| GOV-12 | T | T §7.4 s. 37 | A | Bolag är Ediel-aktör | Varje aktör: minst en egen inloggning på Edielportalen. Hos aktören eller dess ombud: minst en kontaktperson synlig för andra (namn/roll, telefon, e-post) och minst en mottagare av "Nyhetsbrev för tekniska ändringar"; en Certifikatansvarig om kryptering används. Uppgifter (SMTP-adress, ombud, subadress, kontakter) ska hållas uppdaterade löpande |
| GOV-13 | T | P §1.3 s. 5; T §7.4 s. 37 | A | Före drift | Tester ska genomföras och godkännas innan systemet används driftmässigt; först systemleverantörens test, sedan aktörens egna |
| GOV-14 | T | P §2.1 s. 15 | A | Kancellering (Z03C, Z15C) och original | Avsändare och mottagare bör ha rutiner så att meddelanden sänds och behandlas i rätt ordning (kancellering får inte behandlas före originalet) |
| GOV-15 | T | T §7.7 s. 38 | A | Utväxlingslogg | Ska innehålla: tid sänt/mottaget, från/till, interchange-id, meddelandetyp, kvitterat eller ej. Rekommenderat: internt system samt om/hur konvertering skett, så att förloppet kan återskapas. Får ligga på separat minne under de 30 dagarna |
| GOV-16 | L | EML, ESF; införandelagen (2026:1282) 1–2 §§ | A | 2027-01-01 | Ellagen, mätförordningen och förordning 2023:242 upphävs. Regelkatalogen och alla texter som visar lagrum (avvisningsorsaker, kundinformation) ska kunna bära två numreringar med giltighetstid |
| GOV-17 | L | BFL 7 kap. 1–2 §§; 1 kap. 2 § 9 | A | Uppgift är räkenskapsinformation, t.ex. underlag som en faktura hänvisar till | Bevaras till och med sjunde året efter det kalenderår då räkenskapsåret avslutades, i det format och med det innehåll den hade när den kom in, i Sverige (annat EU-land under villkor). Att mätvärden som bär en faktura hör hit är en tolkning; lagen nämner inte mätvärden (fråga Q8) |
| GOV-18 | L | Lag (1930:173) 1 § | A | Frist i veckor, månader eller år | Slutar samma veckodag respektive samma datum; saknas datumet i månaden gäller månadens sista dag. Fristräknaren får inte räkna "+7 × n" eller "+30" |
| GOV-19 | L | Lag (1930:173) 2 § | A | Sista dag för en åtgärd infaller på lördag, söndag, allmän helgdag, midsommarafton, julafton eller nyårsafton | Åtgärden får göras nästa vardag. Lagen säger inget om frister i dagar och gäller inte datum som inte är sista dag för en åtgärd (t.ex. leveransstart); tillämpas därför inte automatiskt på dem (fråga Q11) |
| GOV-H01 | H | H kap. 10 s. 188 | A | — | Avsändaren använder det vid sändningstillfället gällande Ediel-id, oavsett meddelandets giltighetsdatum. |
| GOV-H02 | R/H | H kap. 10 s. 188; §10.1.7 s. 190 | A | — | Ändrad Ediel-adressering eller planerat driftstopp meddelas på Edielportalen minst 14 dagar före (rekommendationsrutan "bör", §10.1.7 "ska"). |
| GOV-H03 | H | H §10.2.1 s. 192, 194 | A | PRODAT som inte kan sändas i tid | mottagaren kontaktas på annat sätt. Fritext i PRODAT bara efter bilateral överenskommelse. |
| GOV-H04 | H | H §10.2.2 s. 195–196 | EL, ES | — | UTILTS-Request (E73, E74, S06, E72) bara efter bilateral överenskommelse. |
| GOV-U9 | T | U §1.4 s. 5 | A | — | Versionsbyte (kräver systemändring) högst två gånger per år, normalt april och oktober, publiceras normalt minst 6 månader i förväg; revisioner (förtydliganden, rättelser) löpande. |
| GOV-N1 | B | EIFS 1 kap. 3 § (s. 2) | EL | Mätvärden/beräkningsunderlag lagras | Underlag för andelstal och mätvärden som är räkenskapsinformation arkiveras enligt bokföringslagen; annat beräkningsunderlag för andelstal och övriga mätvärden minst sex år. Paragrafen är passivt formulerad, inte uttryckligen begränsad till nätföretag (jfr Q8) |
| GOV-N2 | B | EIFS 1 kap. 4 § 3 st. (s. 2) | EL | Egen sändning enligt 7–11 kap. | Bevisregeln (sänt i tid + kontrollerat kvittens) och "tre vardagar" gäller uttryckligen "avsändaren av Ediel-meddelanden enligt 7–11 kap." – inte 12 kap. (ESCO:s Z13/Z18). Se GOV-05 |
| GOV-N3 | B | EIFS 1 kap. 4 § 4 st. (s. 2) | A | Nätföretag lämnar information | Ska ske på lika villkor oavsett mottagare (grund för att EL och ES får samma format/tider) |
| GOV-N69 | T | UA ändringslogg rev 2 (s. 2); S01-3, S08-1 | A | FCR-bud/avrop i UTILTS | Exemplen S01-3 och S08-1 inaktuella efter 2026-04-14 (ersatta av XML-anvisning, Document/3277). Utanför EL/ES – bekräftar avgränsningen |

### Identitet och bolag (ID) — tillägg

| ID | Typ | Källa | Roll | Villkor | Utfall |
|---|---|---|---|---|---|
| ID-U4 | T | U §3.9 NAD s. 75–76; §5.5 NAD s. 116 | A | NAD i UTILTS/APERAK | juridisk aktör med Ediel-id `:SVK:260`; ombud får INTE stå i NAD, bara i UNB. Rollsegmentet `NAD+<roll>` har ingen C082. I UTILTS förekommer NAD tre gånger i huvudet (MS, MR, roll); i APERAK alltid MS och MR, rollsegmentet bara om rollen fanns i det mottagna meddelandet. GLN (3055=9) eller EIC (305) bara efter bilateral överenskommelse; användes sådant id i UTILTS ska samma id användas i kvittensen. |
| ID-U5 | T | U §3.7.1–3.7.4 (fält 311) s. 50, 53, 62, 66; §5.3 s. 108 | EL, ES | Application Reference | tillåtna värden per typ (bilaga B1 §5.1). I UTILTS-Request: koden för det BEGÄRDA meddelandet. I UTILTS-ERR och APERAK: samma som i det kvitterade meddelandet. |
| ID-U6 | T | U §3.7.1/3.7.2 fält 509 s. 51, 54; §3.7.3 s. 62; §3.7.4 s. 66 | EL, ES | Underordnad roll (`NAD+DDQ`/`NAD+DGI`) | i mottagna E66/S02/S03/E31/S05 är det mottagarens (vår) roll; i E73/E74 som vi sänder och i UTILTS-ERR som vi sänder är det avsändarens (vår) roll, i ERR hämtad från mottaget meddelande. |
| ID-U7 | T | U §3.1.1 s. 15–16 (not 4), §1.8 25-A-5/25.A.3/25.A.0 s. 6 | ES | Rapportering till ombud för elanvändare/producent | rollkod DGI (inte DEC). DEC bara vid direktrapportering till elanvändaren/producenten själv. Vid energidelning får mottagaren mätvärden i rollen energitjänsteföretag. |

### Transport och certifikat (TR) — tillägg

| ID | Typ | Källa | Roll | Villkor | Utfall |
|---|---|---|---|---|---|
| TR-09 | T | T §3.1 s. 21 | A | Sändande maildomän | SPF ska användas (regel sedan 2024-10-01) så att mottagaren kan verifiera att meddelandet kommer från angiven domän |
| TR-10 | T | T §5.4.1 s. 29–30 | A | Adressregistrering | Exakt en SMTP-adress per aktör för alla PRODAT-typer och exakt en för alla UTILTS-typer. Olika adresser för olika roller hos samma aktör är inte tillåtet (ett bolag med DDQ och DGI har alltså samma PRODAT-adress). PRODAT- och UTILTS-adressen får vara olika; el och gas får ha olika |
| TR-11 | T | T §5.4.4 s. 30 | A | Kvittens (CONTRL, APERAK, UTILTS-ERR) sänds | Sänds från den SMTP-adress originalet sändes till och adresseras från den aktör originalet var adresserat till. Mottagaradress slås upp via Ediel-id + Application Reference (T §5.5.2 s. 31–32) |
| TR-12 | T | T §3.1 s. 21 | A | Bolaget byter SMTP-adress | Meddelas minst 14 dagar i förväg; bytesdagen ska vara vardag; gammal och ny adress ska tas emot hela bytesdagen. Motparters byten slår igenom samma dag |
| TR-13 | T | T Bil. A.4.2 s. 52 | A | SMTP-adress för krypterade meddelanden ändras | Certifikatet är knutet till adressen: nytt certifikat behövs (eller det som redan hör till nya adressen) |
| TR-14 | T | T Bil. A.3.2.1 s. 43–44; A.3.4 s. 47; A.3.7 s. 49–50 | A | PRODAT krypteras | S/MIME v2 eller senare, "enveloped-only" (ingen signering beskrivs någonstans), PKCS#7; innehållskryptering 3DES `des-ede3-cbc` (OID 1.2.840.113549.3.7), nyckelkryptering `rsaEncryption`; inre MIME-del utan `Mime-Version`; yttre `Content-Type: application/pkcs7-mime; smime-type=enveloped-data; name=smime.p7m`, base64 |
| TR-15 | T | T Bil. A.3.2.1–A.3.2.2 s. 43–45; A.3.3 s. 46; A.3.4 s. 47 | A | Mottagarens certifikat behövs | Hämtas med LDAP (v2) från `sodir01.expisoft.se:389`, sökning på attributet `mail` (motpartens SMTP-adress), attribut `userCertificate`. Certifikat och CRL cachas lokalt. Sökning efter samma identitet högst en gång per timme; ingen sökning om ett giltigt, ospärrat certifikat med återstående giltighet större än marginaltiden (2 veckor, A.4.8 s. 54) finns lokalt; sökning ska göras om lokalt certifikat spärrats |
| TR-16 | T | T Bil. A.3.2.1 s. 44; A.3.4 s. 47; A.3.5 s. 49 | A | Före kryptering | CA-signatur verifieras; certifikatet och kedjan kontrolleras mot alla aktuella CRL (en per CA-certifikat: V2 `cn=EDIEL CA v2,o=Steria AB,c=SE`, V3 `cn=EDIEL CA v3,o=Expisoft AB,c=SE`). Kan ny CRL inte hämtas används föregående, även utgången, och administratören larmas. Spärrlistan gäller 24 h; ny lista varje timme enligt A.3.5 s. 49, en gång per dygn enligt A.3.4 och A.4.8 — hämtningsintervallet ska vara inställbart |
| TR-17 | T | T Bil. A.3.2.3 s. 45; A.3.3 s. 45–46; A.3.4 s. 47–48; A.3.7 s. 50 | A | Certifikat valideras | X.509 v3; `keyUsage` (critical) = keyEncipherment + digitalSignature; okänd critical extension → certifikatet får inte godkännas. V2-kedja SHA-1/RSA 2048, V3-kedja SHA-256, rot 4096 bitar; systemcertifikat 2048 bitar, livslängd 5 år för certifikat utfärdade före 2027-01-07, därefter 2 år (rev 7). Systemet ska hantera mer än ett CA-certifikat |
| TR-18 | T | T Bil. A.4.2–A.4.3 s. 52; A.3.2.3 s. 45; A.4.6 s. 54 | A | Eget certifikat | Levereras som PKCS#12 med PIN (SMS); nytt ska beställas minst två veckor före utgång och installeras snarast; komprometterat certifikat ska spärras omgående. Eget certifikat behöver inte kontrolleras mot CRL |
| TR-19 | T | T §3.1 s. 20; Bil. A.3.2.1 s. 44 | A | Inget giltigt certifikat för mottagaren / tillfälligt systemfel | Meddelandet sänds i klartext (A.3.2.1: "skall"; §3.1: "får", endast undantagsvis vid tillfälliga fel) och administratören larmas. TLS gäller ändå. |
| TR-20 | T | T Bil. A.1.1 s. 40 | A | Mottagning | Mottagaren bör kunna avkoda oavsett om `Mime-Version` finns. `Content-Disposition`/filnamn är frivilligt. Filen får inte ha inledande styrtecken, radbrytningar eller vara Unicode/UTF-8 |
| TR-21 | T | T Bil. A.4.10 s. 55–56 | A | Sändning misslyckas / SMTP-relä kan inte leverera / mottagning kan inte behandlas | Larm till administratör i alla tre fallen. Systemet måste ta emot och visa leveransrapporter `multipart/report; report-type=delivery-status` |
| TR-22 | T | T Bil. A.2.2 s. 42 | A | TLS | Version 1.2 eller senare om inte annan TLS-version överenskommits bilateralt; SSL 2/3 förbjudna; STARTTLS rekommenderas; giltigt, ospärrat servercertifikat från betrodd CA; samma skyddsnivå hela vägen även via mellanhänder |
| TR-23 | T | T §7.6 s. 37–38 | A | Mottaget meddelande för stort att behandla | Avvisas om möjligt med negativt APERAK; kan det behandlas får det inte avvisas oavsett storlek. Större än 10 MB får överenskommas bilateralt |
| TR-25 | T | CP 4.4.7 c; T Bil. A.3.2.1 | A | Spärrkontroll av mottagarens certifikat kan inte genomföras | Källorna säger olika: certifikatpolicyn att certifikatet då inte ska godtas, de tekniska reglerna att föregående spärrlista används och administratören larmas. Systemet följer de tekniska reglerna (nyare) och larmar (fråga Q26) |
| TR-26 | T | CP 1.3.5, 2.1.4.2, 3.1.1, 3.2, 4.4.1, 4.7, 6.2.4 | A | Eget certifikat | Används bara för kryptering inom Ediel. PIN förvaras aldrig tillsammans med certifikatet. Spärras vid ändrad uppgift och när verksamheten i Ediel upphör. Förnyelse är ny beställning med nytt nyckelpar. Utfärdaren arkiverar inte privata nycklar, så mottagna PRODAT sparas dekrypterade. Certifikatet är knutet till aktör eller ombud och e-postadress (fråga Q29) |

### Kuvert, adressering och syntax (ENV) — tillägg

| ID | Typ | Källa | Roll | Villkor | Utfall |
|---|---|---|---|---|---|
| ENV-14 | T | T §4.2.1 s. 24–25; §5.2.3 s. 27; P Bil. 5 s. 128 | A | PRODAT-kuvert | Subadress (UNB 0008/0014, an..14, versaler, inga Å/Ä/Ö) får användas för PRODAT och dess APERAK parallellt med Application Reference (ex. `11111:ZZ:PRODAT+22222:ZZ:SCH`). Används inte i UTILTS. Motpartens subadress hämtas från Edielportalen |
| ENV-15 | T | T §2.1.3 s. 15–16, §2.1.4 s. 18; A5 §7.2 s. 23 | A | Kvittens byggs på original med subadresser | Avsändare och mottagare byter plats med sina subadresser; UCI S002/S003 återger originalets UNB inkl. kvalificerare och subadress. Ex.: original `…+91100:ZZ:PRODAT+88888:ZZ…` → `UNB+UNOC:3+88888:ZZ+91100:ZZ:PRODAT…`, `UCI+<ref>+91100:ZZ:PRODAT+88888:ZZ+1` |
| ENV-16 | T | T §4.2.1 s. 24 | A | UNB 0007 | `ZZ` för femsiffrigt Ediel-id, `14` för GLN, `ZZZ` för EIC. I PRODAT används femsiffriga Ediel-id om inget annat överenskommits bilateralt (P §4.4 s. 110) |
| ENV-17 | T | T §4.1.1 s. 23; §1.6 (18.A.3) s. 7 | A | Längdkontroll | Släpptecknet `?` räknas inte in i fältlängden; ett fält på 35 tecken som innehåller `:` blir 36 tecken i filen och får inte avvisas. Decimaltecken är punkt |
| ENV-18 | T | T §7.5 s. 37 | A | Segment/element som varken finns i UN/EDIFACT, Ediel-anvisning eller implementationsguide | Ska avvisas av mottagaren |
| ENV-19 | T | T §2.1.2 s. 13 | A | Syntaxkontroll (tillägg till ENV-06) | Även: inte fler element i ett segment eller sammansatt element än tillåtet. Dubblettkontroll av interchange-id görs typiskt bara mot "aktiva" meddelanden i loggen |
| ENV-20 | T | T §2.1.3 s. 16 | A | Original-UNB-referens längre än 14 tecken | De 14 första tecknen sätts i UCI 0020 |
| ENV-21 | T | T §6 s. 34; P §4.2 s. 110 | A | Identitetsfält | Å/Ä/Ö förbjudna i dokument-id, transaktions-id, anläggnings-id, serie-id, bud-id, nätområde, mätarnummer och subadress. NBSP bör behandlas som blanktecken vid avvisning på avslutande blanktecken |
| ENV-22 | T | T §6.1 s. 34 | A | CONTRL tas emot | CONTRL behöver inte följa UNOC (UNOB:2 eller UNOC:3 tillåtet); tolken måste klara båda |
| ENV-23 | T | T §7.9 s. 38 | A | Tidpunkt vid midnatt | Midnatt anges 0000. 2400 får bara förekomma som sluttidpunkt för en period i meddelanden med versionen EDIEL2; starttidpunkt och enskild tidpunkt är alltid 0000 |
| ENV-24 | T | T §5.5.3 s. 32–33 | A | Inkommande fil ska styras | Läs i ordning: mottagare i UNB, juridisk mottagare i NAD, Application Reference, meddelandetyp i UNH. APERAK med Application Reference är svar på PRODAT eller UTILTS; `DDQ`/`DGI` i `23-…-PRODAT` skiljer leverantörsbyte från tillståndshantering |
| ENV-U8 | T | U §3.9 inledning s. 70 | A | Saknat dataelement märkt M (UN/EDIFACT) | negativt CONTRL; saknat element märkt R (Ediel) → negativt APERAK. EDI-konverteraren ska ha hela UN/CEFACT-meddelandet (D02B resp. D04A) beskrivet, även ej använda avslutande dataelement. |

### Kvittenser (ACK) — tillägg

| ID | Typ | Källa | Roll | Villkor | Utfall |
|---|---|---|---|---|---|
| ACK-21 | T | T §2 s. 11; §2.2 s. 18 | A | Negativt APERAK mottaget | Automatiskt larm; ska alltid tas om hand (P §3.2 s. 88). Positiva ska kunna hanteras automatiskt (P §3.1 s. 88) |
| ACK-22 | T | T §2.1.2 s. 12; §2.2 s. 18 | A | CONTRL eller APERAK mottaget | Aldrig CONTRL på CONTRL; aldrig APERAK på CONTRL eller på APERAK; CONTRL sänds på APERAK |
| ACK-23 | T | T §2.1 s. 12 | A | CONTRL-frist | "Senast inom 30 minuter från det att avsändaren har sänt iväg" (inte från mottagandet); normalt 3 min från ankomst till EDI-konverteraren. |
| ACK-24 | T | T §2.2 s. 18; P Bil. 4 s. 122 | A | PRODAT med kvittensbegäran `NA` eller utan begäran | `NA`: får aldrig avvisas; positivt APERAK bör sändas ändå, negativt sänds alltid. Fält 313 saknas: i Z01 är fältet frivilligt och ger aldrig avvisning. I övriga typer säger källorna olika — T §2.2 s. 18 att utelämnad begäran inte är ett fel, P Bil. 4 s. 122 att meddelandet får avvisas. Systemet avvisar inte och sänder APERAK ändå (fråga Q30). Annat värde än `AB` eller `NA` får avvisas |
| ACK-25 | T | P §3.2 s. 89 | A | Ett APERAK | Får svara på bara ett PRODAT; flera APERAK (t.ex. ett per anläggning) för samma PRODAT är tillåtet → matchningen ska klara delkvittenser som kommer i flera filer |
| ACK-26 | T | P §3.2 s. 89 | A | Samma anläggning med samma bytestidpunkt i flera PRODAT | Bara det första korrekta beaktas; senare avvisas som applikationsfel (ERC 40). Rättelser av avvisade tas om hand |
| ACK-27 | T | P §3.3 s. 94–95 | A | ERC 40 byggs/tolkas | A903 måste vara en av: 100 typ ej implementerad, 102 huvudet kunde inte läsas, 103 dubblett av meddelandet, 104 liknande meddelande mottaget tidigare, 105 anläggningen kan inte identifieras, 106 liknande meddelande från annan aktör, 107 aktören inte knuten till anläggningen, 108 aktören redan knuten till anläggningen, 109 period där bara tidpunkt förväntas, 110 okänd eller ogiltig avsändare. 101 finns inte. Fasta svenska texter enligt §3.3 s. 95 |
| ACK-28 | T | P §3.3 s. 95–96; §3.6 s. 108 | A | ERC 41 / 42 | Text exakt `<Fältnamn> saknas` resp. `Felaktigt <fältnamn> <värde>`; fältnummer tre siffror utan suffix (228-1 → 228). Saknas anläggnings-id (209) eller ärendereferens (226) läggs `, kundid=<227>` till i texten |
| ACK-29 | T | P §3.2 s. 90; §3.5 s. 105 | A | Flera fel på samma anläggning | Om möjligt rapporteras alla; ett ERC+FTX(+RFF) per fel. Systemet ska kunna ta emot flera ERC-grupper för samma RFF+Z07/LI |
| ACK-30 | T | P §3.2 s. 90; A5 §3.2 s. 9 | A | PRODAT till fel mottagare / fel subadress | Negativt APERAK (applikationsfel); når det ingen applikation alls får negativt CONTRL sändas |
| ACK-31 | T | P §3.5 s. 100 | A | Mottaget APERAK med annan BGM-funktion än 27/34 | Inget syntaxfel, inget negativt CONTRL; avsändaren bör kontaktas (manuell handläggning). Funktion 34 används även när behandlingen avbrutits efter några anläggningar: då saknas kvittens för resten och manuell kontakt bör tas |
| ACK-32 | T | P Bil. 4 s. 122 | A | Application Reference fel eller saknas i mottaget PRODAT | APERAK-svarets UNB får den kod det borde ha varit. Ingen ERC-kod föreskrivs |
| ACK-33 | T | P Bil. 4 s. 121 | A | Kvalificerare eller kodlisteansvarig fel | Felet rapporteras på det fält kvalificeraren hör till (fel 1131/3055 i NAD+UD → fält 227) |
| ACK-34 | T | P Bil. 4 s. 121–127 (grå rader) | A | Fält 204, 301, 315, 258, 212, 249, 303, 215, 219, 225, 308, 240, 229, 230, 316, 237, 250–253, 317, 318 | Behöver inte kontrolleras, vare sig de finns eller inte; datumformat bör ändå kontrolleras |
| ACK-35 | T | P §3.3 s. 92; §3.5 s. 107 | A | APERAK-referenser | `RFF+Z07` obligatorisk om anläggnings-id fanns i kvitterad anläggning (alltså inte för Z13, Z14N); `RFF+LI` obligatorisk om ärendereferens fanns. `DTM+178` ankomsttid är frivillig |
| ACK-36 | T | T §7.5 s. 37 | A | Fält märkt D där noteringen inte säger vad som gäller för undertypen, eller där noteringens villkor inte är uppfyllt | Fältet är frivilligt (O); mottagaren behöver inte läsa in det |
| ACK-H01 | H | H kap. 4 s. 66; §10.1.10 s. 190; kap. 10 s. 188 | A | Eget meddelande | följ upp positivt APERAK. Negativt → åtgärda och sänd om. Saknat eller felaktigt negativt APERAK påtalas inom tre vardagar. Mottagaren uppmärksammas om kvittens saknas efter 30 minuter. |
| ACK-H02 | H | H §10.3.1–10.3.3 s. 197–198 | A | — | CONTRL begärs alltid; negativt CONTRL sänds även obegärt; CONTRL sänds även på APERAK. APERAK begärs alltid (inte på CONTRL/APERAK). UTILTS-ERR kvitteras med CONTRL och APERAK. Negativt CONTRL, negativt APERAK och mottaget UTILTS-ERR "ska larmas automatiskt". |
| ACK-H03 | H | H kap. 4 s. 66 | A | — | Kvittering och bakomliggande APERAK-kontroll måste vara automatiserad. |
| ACK-U29 | T | U kap. 4 s. 101–103 | A | — | Varje transaktion i mottaget UTILTS ska kvitteras med exakt en av: positivt APERAK, negativt APERAK, UTILTS-ERR. Enda undantag: huvudfel (ingen transaktion behandlas). Avsändaren ska kontrollera att SAMTLIGA sända transaktioner kvitterats; saknas kvittens efter 30 min, eller kommer negativt APERAK/UTILTS-ERR, "måste denna situation tas om hand". Det är inte säkert att APERAK kommer på alla transaktioner (vissa får ERR). |
| ACK-U30 | R | U kap. 4 s. 101–102; kap. 1 punkt 25 s. 4 | A | — | Kvittenser av samma typ bör hållas ihop: högst ett positivt APERAK, ett negativt APERAK och ett UTILTS-ERR per mottaget UTILTS, sända när alla transaktioner behandlats. Planerat krav (tidigast april 2027): ett enda positivt APERAK per felfritt meddelande. Mottagning ska klara både samlat och ett per transaktion. |
| ACK-U31 | T | U kap. 4 s. 103; §3.4 s. 29 | A | UTILTS-ERR mottaget | besvaras med CONTRL och APERAK (ERR begär APERAK), aldrig med UTILTS-ERR. APERAK mottaget → CONTRL men aldrig APERAK ("Ett APERAK får inte besvaras med ett annat APERAK", §5.2 s. 107). |
| ACK-U32 | T | U §3.4 s. 29; §3.7.4 s. 66–68 | A | — | UTILTS-ERR: sänds inom 30 min; får användas mot alla UTILTS-typer utom ERR (även mot UTILTS-Request); alla ERR-transaktioner i ett meddelande bär samma referens till ursprungligt meddelande-id; bör inte innehålla flera transaktioner som svar på en mottagen transaktion; svarskod alltid 41; identifierande fält (anläggning, nätområde, parter, tidsserieprodukt, leveransperiod, anledning) återges om de fanns i mottagen transaktion och felet inte hindrar det. Fälttabell i bilaga B1 §5.4. |
| ACK-U33 | T | U §5.2 s. 106–107; §5.3 s. 108–109; §5.5 s. 111–120 | A | APERAK på UTILTS byggs | Fullständig struktur i bilaga B1 §5.6. Ingår: `RFF+DM` (eget unikt transaktionsnr per APERAK-transaktion, R); `FTX+AAO+++OK` vid 100; fast text `MANDATORY FIELD MISSING` vid 41 och `INCORRECT DATA <felaktigt innehåll>` vid 42; fältnummer i FTX C107 4441 med `::260` (max 17 tecken); `DOC` med meddelandetyp (+`SVK` i 1131 för S01–S07) och ursprungligt dokument-id, en gång per APERAK; `NAD+<roll>` om den fanns i mottaget meddelande; `DTM+735`; BGM utan 4343. Vid huvudfel: ingen `RFF+ACW`. I positivt APERAK: `RFF+ACW` alltid. |
| ACK-U34 | T | U §5.2 s. 107 | A | — | Huvudfel: "Upptäcks ett eller flera fel skickas ett negativt APERAK … där felaktigt fält pekas ut. Inga ytterligare kontroller görs." Felaktiga transaktioner rapporteras "med aktuell(a) felkod(er) och vilket eller vilka fält som är fel" – dvs flera ERC/FTX för samma transaktion är tillåtet (Figur 28 alt 2 visar två fel med samma ref-trans). |
| ACK-U35 | T | U §5.2 s. 107 | A | — | Negativa APERAK får skapas i ett försystem. |
| ACK-U36 | T | U §3.6.6 s. 37 | EL, ES | — | Positivt APERAK i aviseringsfallet betyder INTE att värdena lagrats (undantag från ACK-17); mottagaren får vänta på aviseringen men får då inte sända ny kvittens, varken negativ eller positiv; fel i det läget meddelas avsändaren på annat sätt än Edielkvittens. |
| ACK-N62 | T | UX Bil. 4 ex. 2–4 (s. 56–57); UA Bil. 6 ex. 1–4 (s. 32–37) | A | APERAK på UTILTS byggs | Struktur i bilaga B5 §5.3: `BGM+<312/313>+<eget id>+9` (ingen AB); `DTM+735`; `DOC+<typ>::260+<originalets BGM-id>`; `NAD+MS`, `NAD+MR`, `NAD+<roll>`; per transaktion `ERC`, `FTX`, **`RFF+DM:<eget unikt id per kvittensrad>`**, `RFF+ACW:<originalets transaktions-id>`. Application Reference = originalets. Flera negativa transaktioner i samma APERAK "i enlighet med rekommendationerna" (ex. 4) |
| ACK-N63 | T | UA Bil. 6 ex. 4 (s. 37) | A | Fel i UTILTS-huvudet | Ett negativt APERAK med `ERC+41/42`, `FTX+AAO++<fältnr>::260+<text>`, `RFF+DM`; **ingen** `RFF+ACW` och (när fältet som saknas är rollen) ingen `NAD+<roll>` |
| ACK-N64 | T | UX Bil. 4 ex. 3–4; UA Bil. 6 ex. 2–3 | A | FTX-text i negativt APERAK på UTILTS | Kod 42: `FTX+AAO++<fält>::260+INCORRECT DATA <felaktigt värde>`; kod 41: `FTX+AAO++<fält>::260+MANDATORY FIELD MISSING`. Fältnummer kan ha bokstavssuffix (`264a`) |
| ACK-N65 | T | UX Bil. 4 ex. 1 (s. 55); UA Bil. 6 ex. 3 (s. 35–36) | A | UTILTS-ERR byggs | Struktur i bilaga B5 §5.4: Application Reference och `MKS` = originalets; seriens nycklar återges (LOC, och för aggregerade även `NAD+DDK` och `PIA`); `DTM+324` = originalets period; `STS+7` = originalets anledning; `STS+E01::260+41+<orsak>::260`; `RFF+TN` = originalets transaktions-id; `RFF+<originalets dokumenttyp>:<originalets BGM-id>` (`RFF+E66:` resp. `RFF+E31:`). Eget transaktions-id i IDE |
| ACK-T21 | TEST | TGT §2.14 s. 20 | A | Kvittens mottagen | Aldrig kvittens på kvittens: inte APERAK på APERAK, inte APERAK på CONTRL, inte CONTRL på CONTRL. **Däremot CONTRL på APERAK** |
| ACK-T22 | TEST | TGT testfall 1.5.1 s. 47 | EL | PRODAT mottaget med syntaxfel (fel segmentantal i UNT; BGM/1004 saknas), **avsändaren har inte begärt CONTRL** | Negativt CONTRL sänds ändå. Avsändaren sänder om rättat meddelande, åter utan CONTRL-begäran; då sänds bara positivt APERAK (inget CONTRL anges i steget) |
| ACK-T23 | TEST | TGT 1.4.2 s. 44; 1.4.2b s. 46 | EL | Mottagen anläggning i PRODAT har flera fel | Minst **ett** av felen ska rapporteras per avvisad anläggning. ERC-kod och fältnummer/felkod i FTX ska vara **exakta**; feltexten får inte vara blank (innehållet i texten kontrolleras inte) |
| ACK-T24 | TEST | TGT 1.3.3 s. 40; 1.4.2 s. 44 | EL | Ärendereferens (fält 226) saknas | ERC `41`, FTX-kod `226`, text i formen `Ärendereferens saknas, kundid=<kund-id>` – kund-id anges i texten eftersom referensen inte kan anges |
| ACK-T25 | TEST | TGT 2.2.1 s. 50; 3.2.1 s. 55 | EL | Mottaget Z06/Z05 för anläggnings-id som inte finns hos oss | ERC `40` + FTX-kod `105` + "The object could not be identified"; **alternativt** (eltester) ERC `42` + fältnr `209` + "Felaktigt anläggningsid <id>". Båda godtas |
| ACK-T26 | TEST | TGT 8.2.1 s. 78 | ES | Mottaget Z14V kan inte knytas till något eget Z13V (fel rapportstartdatum, oväntat anläggnings-id, okänd ärendereferens, okänt kund-id) | Negativt APERAK, ERC `40` **eller** `42`; FTX pekar ut fältet eller, för 40, felslaget enligt PRODAT-anvisningen; relevant feltext |
| ACK-T27 | TEST | TGT 9.2.1 s. 79 | ES | Mottaget Z15V med ogiltig tillståndsstatus eller ogiltig orsakskod | Negativt APERAK, ERC `42`, fältnr `322` (tillståndets status) eller `324` (orsak till upphörande), text "Felaktigt tillståndets status <kod>" / "Felaktig orsak till tillståndets upphörande <kod>". Tillståndet måste vara aktivt före testet |
| ACK-T28 | TEST | TGT U1.2.1/b s. 83; U2.1.4/b s. 90; U2.2.1/b s. 93; §6.6 s. 112 | EL, ES | UTILTS med flera transaktioner kvitteras | Normalfall: **ett** APERAK som refererar till respektive transaktion. Ett APERAK per transaktion är tillåtet (b-testfall). Negativt APERAK har `BGM/1001 = 313`, positivt `312` |
| ACK-T29 | TEST | TGT U1.2.2/b s. 84; U2.2.3/b s. 95; U2.2.4/b s. 96 | EL, ES | Flera transaktioner i samma UTILTS har funktionsfel | Normalfall: **ett** UTILTS-ERR med alla avvisade transaktioner. Ett UTILTS-ERR per transaktion är tillåtet (b-testfall). Mottagaren av ERR svarar med APERAK (ett per ERR) |
| ACK-T30 | TEST | TGT §2.14 s. 20; AGT-U kap. 3 (alla UL/UE) | EL, ES | Fel upptäcks vid kontroll och lagring (nätområde eller mätpunkt kan inte identifieras, värden saknas bland observationerna, okänt innehåll) | Svaret ska vara UTILTS-ERR, **inte** negativt APERAK. I AGT underkänns testet om aktören svarar med negativt APERAK i stället för negativt UTILTS |
| ACK-T31 | TEST | TGT U-testfall (se 5.3–5.4) | EL, ES | APERAK på UTILTS med anvisningsfel | Fast text i FTX 4440: `MANDATORY FIELD MISSING` (ERC 41) respektive `INCORRECT DATA <felaktigt värde>` (ERC 42); fältnummer i 4441 |
| ACK-T32 | TEST | AGT-P 3.2.1 s. 15, 3.2.6 s. 17, 3.3.1–3.3.2 s. 18, 3.3.6 s. 20; §1.4 s. 5; TGT §2.14 s. 20 | EL, ES | AGT: aktören sänder PRODAT och får inget APERAK | Aktören är skyldig att anmäla det till Ediel kundtjänst via e-post. I systemtestet ska testaktören kontakta Ediel kundtjänst (ingen form angiven) |
| ACK-T33 | TEST | AGT-P 3.2.2–3.2.5, 3.3.3–3.3.5 | EL, ES | PRODAT (Z04, Z05, Z06, Z10, Z14V, Z14N, Z15V) från 91100 med uppgifter som inte finns i produktionsapplikationen | Positivt CONTRL och **negativt APERAK** – inte tystnad och inte "håll" |

### Elhandelsföretag (EL) — tillägg

| ID | Typ | Källa | Roll | Villkor | Utfall |
|---|---|---|---|---|---|
| EL-19 | T | P Bil. 1 s. 111 | EL | Z01 sänt | Nätägaren är skyldig att svara med Z02 eller negativt APERAK inom 30 minuter. Begäran om APERAK är frivillig i Z01 (fält 313 O); Z02 begär APERAK och ska kvitteras |
| EL-20 | T | P Bil. 4 s. 123 | EL | Z01/Z03 byggs | Startdatum (210) får vara högst 14 månader framåt; annars avvisning. Anläggnings-id och nätområde ska finnas hos mottagaren |
| EL-21 | T | P §2.6 s. 59; Bil. 1 s. 114 | EL | Mätmetod i Z03 / Z09F / Z09G | Z03: `Z04` (avtal om kvartsmätning) eller `Z03` (nätägaren avgör). Z09F: alltid `Z04`. Z09G: alltid `Z03`. `Z02` ska inte sändas på elmarknaden (utgått 2025-01-01, P §1.7 s. 8) |
| EL-22 | T | P §2.2 s. 18; §2.6 s. 52; §3.3 s. 95 | EL | Z09D | Antingen avtalsstart (DTM+92) eller avtalsslut (DTM+93), aldrig båda; båda → ERC 40 / 109. Inget giltighetsdatum, ingen mätmetod, ingen elanvändare. Gäller all produktion från 26.A (inte bara mikroproduktion) |
| EL-23 | T | P §2.2 s. 17–18; §2.6 s. 52 | EL | Z06/Z10 gäller ändring före leveransstart | DTM+92 är då obligatoriskt och meddelandet sänds till den framtida leverantören. Efter Z06F sänds dock inga mätvärden till framtida leverantör (Bil. 1 s. 113) |
| EL-24 | T | P Bil. 1 s. 112–113 | EL | Z10 (E58) mottaget | Giltighetsdatum är alltid kl. 00:00 bytesdagen; två avläsningar (slut- och startställning) följer i UTILTS. Antal LIN = antal register på nya mätaren; gamla uppgifter bara för ett register |
| EL-25 | T | P Bil. 1 s. 112–114 | EL | Z06 mottaget | E64 (F): följs alltid av UTILTS (utom till framtida leverantör; vid ändrat antal siffror bara om registret varvat). E32 (G): följs inte av avläsning. I båda sänds alla Z06-uppgifter. Framtida ändring: Z06F kan komma även när mätaren inte varvat, och mottagaren ska redan nu klara det (P kap. 1 s. 3) |
| EL-26 | R | P Bil. 1 s. 111; Bil. 3 s. 120 | EL | Z06E / ändrad fakturaadress i Z04, Z06, Z10 | Manuell kontroll rekommenderas innan kund- eller fakturauppgifter förs in; fakturaadress bör inte föras in automatiskt |
| EL-27 | T | P §2.2 s. 19–21; §2.6 s. 68 | EL | Räkneverkskod (259) finns i Z04/Z06F/Z10 | Betyder att mätarställningar kommer i UTILTS; saknas den kommer inga. Konstant (214) och antal siffror (218) är obligatoriska i samma fall |
| EL-28 | T | P Bil. 2 s. 116–118 | EL | Flera register i Z04/Z06/Z10 | LIN upprepas per register med `+1:<n>` (n börjar om på 1 per anläggning; 314 löper vidare). Register ≥ 2 bär 209, 258, 213 (R i Z04), 214/218/259 enligt villkor; övriga uppgifter tas alltid från register 1 och ignoreras i register ≥ 2. Flera mätare på en anläggning rapporteras som skilda (fiktiva) anläggnings-id. Produktkod tas från första registret och ignoreras på övriga |
| EL-29 | T | P §2.6 s. 82 | EL | Kund-id väljs | Prioritet: 1) personnummer 12 siffror (`SE2`) eller organisationsnummer 10 (`SE1`), 2) födelsedatum 8 siffror (`1`), 3) nätägarens kund-id (3055=`89`, 1131 utelämnas). Samordningsnummer = personnummer. Personnummer får bara användas efter överenskommelse med elanvändaren. Används annat id än personnummer/födelsedatum bör DTM+329 sändas |
| EL-30 | T | P Bil. 4 s. 126 | EL | Kund-id kontrolleras | Organisationsnummer: 10 tecken och korrekt checksiffra. Personnummer/samordningsnummer: 12 tecken och korrekt checksiffra på de tio sista. Födelsedatum: CCYYMMDD |
| EL-31 | T | P §2.6 s. 67; Bil. 4 s. 124 | EL | Undertyper som kräver bilateral överenskommelse | Z04A (`Z26`), Z06E utom vid dödsfall (`E34`), Z08LK (`Z23` i Z08), `Z25` i Z03/Z04/Z05. Systemet ska ha en uttrycklig motpartsinställning; utan den ska sådana inte sändas |
| EL-32 | T | P §3.2 s. 89 | EL | Z03C sänt enligt kancelleringsreglerna innan nätägarens Z04 gått iväg | Besvaras alltid med positivt APERAK |
| EL-33 | T | P §2.6 s. 70–72 | EL | Produktkod (242) i Z04/Z06/Z10 | Giltiga: L639Q, L640Q, L654Q (från 2026-10-01), L917, L633Q–L638Q, L641Q, L642Q, L651Q–L653Q, med mätmetod/avräkningsmetod enligt tabell (bilaga B4 §5.6). L917 med mätmetod Z02 ska inte ge negativt APERAK (P §1.7 s. 10) |
| EL-34 | T | P Bil. 3 s. 119–120 | EL | Namn och adress byggs/tolkas | Privatperson: efternamn i fält 1, förnamn i fält 2 om de kan delas, annars allt i fält 1; omvänd ordning får inte avvisas. Företagsnamn > 35 tecken fortsätter i fält 2; vid sammanslagning läggs blanktecken in när fält 1 är exakt 34 tecken (rekommendation, 26.A.4). Adress: gata / box / c/o i fält 1/2/3; fält 1 får aldrig vara tomt om 2 eller 3 är ifyllt (sätt `.`). Postnummer utan blanksteg. Postnr/ort för anläggning anges om möjligt |
| EL-35 | L | Ellagen 9 kap. 2 § | EL | Avtal om leverans ingånget | Anmälan till nätföretaget görs omedelbart och ska ange balansansvarig. Övertagande får ske fjorton dagar efter anmälan; lagen sätter ingen gräns för hur långt i förväg anmälan får göras. Detta är grunden för EL-04 (fråga Q12 besvarad) |
| EL-36 | L | Ellagen 9 kap. 11 § | EL | Kund begär byte | Bytet ska kunna genomföras inom tre veckor från begäran, kostnadsfritt för konsumenter och små företag |
| EL-37 | L | Ellagen 8 kap. 27 § | EL | Byte av balansansvarig | Endast från första dagen i en kalendermånad; nätföretaget informeras senast en månad före. Grund för EL-11 och EL-H36 |
| EL-38 | L, B | F242 12 §, 14 §; EIFS 2024:2 3 kap. 7 § | EL | Mätvärden mottagna från nätföretaget | Lämnas till elanvändaren snarast, i aktuell tid, via inloggad webbplats eller app; faktisk förbrukning minst månadsvis; historik för minst tre år och användningstid för minst 24 månader (eller sedan avtalets start). Styr M15 och lagringstiden nedåt |
| EL-39 | L | F242 7 §, 9 §; ellagen 9 kap. 13 §, 24 § | EL | Fakturering | Minst kvartalsvis för fjärravlästa mätare; fakturan bär de mätvärden den grundas på och leveranspunktens id; bygger på uppmätt förbrukning; slutfaktura inom sex veckor från leveransens slut |
| EL-H01 | H | H §4.1 s. 69 | EL | Ärendereferens sätts | ska vara unik över tid för den initierande aktören; mottagna referenser kan inte antas unika mellan aktörer (nyckel = avsändare + referens). |
| EL-H02 | H | H §4.1 s. 69 | EL | Z03C sänds / Z04C, Z05C tas emot | cancelleringen bär samma ärendereferens som originalet (Z03L, Z03LK, Z04A, Z04D, Z05L/LK). Matchning sker på den. |
| EL-H03 | H | H §4.1 s. 69, 71; §4.1.7 s. 86 | EL | Startdatum eller andra förutsättningar ändras efter sänt Z03 | Z03C (samma referens) och därefter nytt Z03L/LK med NY ärendereferens, i den ordningen. Ändrat kvartsbehov kräver inte cancellering utan Z09F/Z09G. |
| EL-H04 | H | H §4.1 s. 69; §4.1.7 s. 87 | EL | Nätföretaget ändrar bekräftad start (t.ex. ändrat inflyttsdatum) | Z04C på ursprungligt Z04LK, därefter nytt Z04LK med nytt datum och samma ärendereferens som det ursprungliga Z03. Systemet ska kunna gå bekräftad → cancellerad → bekräftad på samma ärende. Ingen ny S02 vid Z04C; kan komma efter nytt Z04LK. |
| EL-H05 | H | H §4.1.7 s. 86 | EL | Kunden flyttar före avtalad start | Z04C kommer utan föregående Z03C, även efter att startdatum passerat. Ska tas emot; leveransen startar aldrig. |
| EL-H06 | H | H §4.1.7 s. 87 | EL | Z04C respektive Z05 mottaget | efter C-meddelande väntas inga mätvärden; efter Z05 väntas slutmätvärden. |
| EL-H07 | H | H §4.1.11 s. 92; §4.1 s. 71 | EL | Slutdatum ändras | Z05C (samma referens som cancellerat Z05) och nytt Z05L/LK med ny ärendereferens. Referensen från det cancellerade Z05 ska inte användas i mätvärdesrapporteringen. Retroaktiv ändring "bör inte" ske men kan förekomma. |
| EL-H08 | H | H §4.1.10 s. 91 | EL | Z05LK med retroaktivt utflyttsdatum | får inte avvisas. |
| EL-H09 | H | H §4.1.7 s. 87 | EL | Nätföretaget har sänt felaktig cancellering efter intern korrigering | nytt PRODAT kommer med samma ärendereferens som startmeddelandet, utom Z04A och Z05LK som får ny. Systemet får inte avvisa återanvänd referens efter C. |
| EL-H10 | H | H §4.1 s. 68; §10.2.1 s. 192 | EL | Z03L | senast 14 dagar före leveransstart (exempel: inkommer onsdag den 1:a → tidigast start onsdag den 15:e), högst 14 månader före. Byte kl 00.00 svensk normaltid, valfri dag (§1.2.3 s. 38). |
| EL-H11 | H/R | H §4.1.5 s. 79–82 | EL | Z03LK | ska inkomma senast inflyttsdagen. Nätföretaget godkänner om startdatum ligger inom ±15 dagar från registrerad inflytt, annars bevakas ärendet: positivt APERAK följt av besked via e-post, inget Z04 inom tre dagar. Bevakningen räknas från angivet startdatum. Z04LK kan komma med annat startdatum än begärt. Avvisning av bevakat ärende meddelas via e-post, inte APERAK. Systemet behöver tillståndet "bevakas" och manuell registrering av avvisning. |
| EL-H12 | R/H | H §4.1.5 s. 81 | EL | Z03LK för nyanslutning | kan bekräftas utan kontakt upp till 14 månader från angivet startdatum. EL "måste löpande säkerställa" att avtalet gäller; ogiltigt avtal → ursprunglig anmälan "ska" cancelleras (Z03C). |
| EL-H13 | H | H §4.1.5 s. 82 | EL | Z03L (inte LK) på ännu inte ansluten nyanslutning | negativt APERAK. Vid inflytt och nyanslutning "ska alltid Z03LK användas". |
| EL-H14 | H | H §1.2.2 s. 37 | EL | Två leverantörer anmäler samma anläggning och startdatum | först inkomna korrekta gäller, den andra avvisas. |
| EL-H15 | H | H §1.2.3 s. 38; §4.1.4 s. 76 | EL | Förlängt/förnyat avtal för befintlig kund och anläggning | inget Z03. Ändrat person-/organisationsnummer eller avtalspart (t.ex. konsument → enskild firma) → hanteras som flytt; EL "måste" sända ny leveransanmälan, annars anvisning. Undantag (samordningsnummer → personnummer, könsbyte): manuell kontakt. |
| EL-H16 | H | H §4.1.4 s. 77 | EL | Kund-id i Z03 | i första hand person-/samordnings-/organisationsnummer, i andra hand nätföretagets kund-id, i tredje hand födelsedata (8 siffror). Samordningsnummer: SE2, 12 siffror. Enskild firma: personnummer SE2, 12 siffror; att motparten har 10 siffror får inte ge avvisning. Z04 ska bekräfta med samma kundidentitet som i Z03. |
| EL-H17 | H/R | H §1.2.1 s. 32 | EL | Skyddad folkbokföring | nätföretagets kund-id ska användas i PRODAT; uppgifterna bör vara behörighetsstyrda till ett fåtal. Sekretessmarkering: ordinarie uppgifter i meddelanden men spärr mot utlämnande. |
| EL-H18 | H | H §4.1.4 s. 77–78 | EL | Adress i PRODAT | tre rader à 35 tecken: gata+nr; box/lgh/våning/lägestillägg; postnummer+ort. |
| EL-H19 | H | H §1.2.1 s. 31–32; §10.2.1 s. 192 | EL | Z01L/LK | förutsätter avtal eller fullmakt; svar Z02 inom 30 min, eller negativt APERAK inom 30 min (då ny Z01 efter rättning). APERAK behöver inte begäras i Z01. Nätföretaget begär alltid APERAK i Z02 → EL ska kvittera Z02. |
| EL-H20 | H | H §4.1.9 s. 91 | EL | Z04 mottaget | kontrolleras mot sänt Z03. Bytet är inte genomfört före Z04. Uteblivet Z04 inom tre dagar → "bör" omgående kontakta nätföretaget. |
| EL-H21 | H | H §4.1.8 s. 88 | EL | Positivt APERAK följt av hinder | nätföretaget meddelar inom tre dagar "på annat sätt" än negativt APERAK. Manuell avslutsväg behövs. |
| EL-H22 | H | H §4.1.9 s. 91; §4.3.5 s. 105–106 | EL | Kvart begärd i Z03 men Z04 anger månad | Z06 eller Z10 väntas inom 40 kalenderdagar; saknas det "ska" EL kontakta nätföretaget. |
| EL-H23 | H | H §4.1.6 s. 84; §2.2.2 s. 53; §4.3.5 s. 106 | EL | Z04 mottaget, leveransen inte startad | Z06/Z10 med datum före start kommer även till framtida leverantör, utan avläsning. Z06F om från-/tillkoppling har giltighetsdatum = leveransstart. Har både från- och tillkoppling skett före leveransstart bär den första ordinarie mätvärdesrapporten ärendereferens "P". |
| EL-H24 | H | H §2.2.2 s. 53; §4.3.5 s. 106 | EL | Z04L för frånkopplad anläggning | installationsstatus closed om nätföretaget frånkopplat, active om tidigare leverantör begärt frånkopplingen (tillkopplas bytesdagen). Statusen ska lagras. |
| EL-H25 | H | H §4.1.8 s. 88–89; §4.3.5 s. 107 | EL | Z04 och Z06F | bär produktkod (tabell i bilaga B2 avsnitt 5); ändras med Z06F. |
| EL-H26 | H | H §4.1.1–4.1.3 s. 73–76; §10.2.1 s. 192 | EL | Z04A | tidigast dagen efter inflyttsdagen, senast tre dagar efter påbörjad leverans. Bara nätföretaget kan cancellera (Z04C, samma referens); nytt Z04A har ny referens. Anvisad leverantör kan inte häva (§1.4.4 s. 45). Z04A får inte användas för produktion (s. 73). |
| EL-H27 | H/R | H §4.1.12 s. 92–94; §10.2.1 s. 192 | EL | Z04D | vid inflytt/nyanslutning tidigast dagen efter start, senast tre dagar efter; vid leverantörsbyte tidigast tre dagar före, senast tre dagar efter. Kan alltså komma före leveransstart. Bär referens till uttagspunkten och samma balansansvarig som konsumtionsanläggningen. |
| EL-H28 | H | H §4.1.12 s. 94; §4.2.2 s. 100; §4.2.3 s. 102 | EL | Annan balansansvarig för produktion än i Z04D | Z09B sänds direkt, giltighetsdatum = startdatum i Z04D (undantag från enmånadsregeln). |
| EL-H29 | H/R | H §4.1.13 s. 95–96; §10.2.1 s. 193 | EL | — | Z09D: start "ska" sändas senast samma dag som avtalet startar; slut "bör" sändas tidigast tio dagar före och "senast samma dag" som avtalet upphör. Har Z05L redan kommit för produktionsanläggningen sänds ingen Z09D-slut. Ingen Z09D-start om leveransen sökts med Z03L/LK. Start och slut får inte stå i samma meddelande. |
| EL-H30 | H | H §4.1.13 s. 96; §4.1.14 s. 96; §4.3 s. 103, 105 | EL | — | Z09 (alla undertyper), Z06 och Z10 kan inte cancelleras. Fel Z09D rättas med Z09D med samma datum i motsatt fält; fel Z09F med Z09G samma datum och mätmetod Z03. Fel Z06/Z10 meddelas via e-post och sänds eventuellt om. |
| EL-H31 | H | H §4.1.12 s. 93 | EL | — | Z05LK för produktionsanläggning förblir giltigt även om EL sänder Z09D. Z05L cancelleras däremot (Z05C) om EL i tid sänder Z09D eller Z03L. |
| EL-H32 | H | H §1.4.5 s. 45–46; §4.1 s. 69, 71; §10.2.1 s. 193 | EL | Z08H | hävningsdatum anges, aldrig retroaktivt, sänds senast det datum hävningen avser; endast konsumtionsanläggning. Svar Z05L senast tre dagar efter Z08H med samma ärendereferens och samma slutdatum (inte Z04C). Z08H kan inte cancelleras; återupptagen leverans kräver nytt Z03L (minst 14 dagar framåt). Z08H får inte användas för att cancellera ett avtal. |
| EL-H33 | H | H §1.4.4 s. 45; §4.1 s. 72 | EL | Hävning där aktivt sökt produktionsanläggning finns | Hävningen (Z08H) omfattar bara konsumtionsanläggningen. Vill elhandelsföretaget också avsluta en aktivt sökt produktionsleverans sänds Z09D med slutdatum och egen ärendereferens; annars ligger den kvar. Mottagningspliktig produktion avslutas av nätföretaget (Z05L kommer utan egen åtgärd) |
| EL-H34 | H | H §1.4.1 s. 43; §1.4.2 s. 44 | EL | Z05 mottaget | leveransskyldigheten gäller till slutdatum i Z05, oavsett datum i kundens uppsägning. Avtalet anses uppsagt genom Z05LK även utan kundens uppsägning. |
| EL-H35 | H | H §4.2.1 s. 99 | EL | Leverantörens BRP-avtal/balansansvar upphör | Z04C på bekräftade framtida leveranser; tidigare leverantör får Z05C. |
| EL-H36 | H | H §4.2.1 s. 97; §4.2.2 s. 100; §4.2.3 s. 101; §10.2.1 s. 193 | EL | Z09B | ett per anläggning; senast en månad före (byte 1 sept → senast 31 juli); bara första dagen i månaden (ellagen 8 kap. 27 §). Sänds för leveranser utan slutdatum eller med slut efter bytet. För bekräftade leveranser med start efter bytet: datum = leveransstart. För leveranser som tillkommer månaden före: sänds trots kortare tid. Kvitteras bara med APERAK; ingen ärendereferens från Z09B i UTILTS. |
| EL-H37 | H | H §4.2.3 s. 101 | EL | Obekräftat Z03 med fel balansansvarig | Z03C + nytt Z03. |
| EL-H38 | H | H §4.2 s. 97; §4.2.1 s. 99 | EL | — | En balansansvarig per leverantör och nätområde för förbrukning respektive produktion. Z03 utan balansansvarig avvisas. |
| EL-H39 | R | H §4.2.3 s. 101; §7.5.4 s. 168 | EL | Före och efter byte av balansansvarig, och när antal uttagspunkter i andelstal inte stämmer | begär AI-lista. |
| EL-H40 | H | H §4.1.14 s. 96; §4.3.2 s. 105; §10.2.1 s. 193–194 | EL | — | Z09F (mätmetod Z04) sänds alltid när avtalet kräver kvart, även om anläggningen redan kvartsmäts; Z09G (mätmetod Z03) när behovet upphör. I samband med, senast dagen för, avtalsstart/-slut. Datum får inte vara retroaktivt (dagens datum eller senare). Vid nyanslutning lämnas uppgiften i Z03LK (§2.1.1 s. 49). |
| EL-H41 | H | H §4.3.5 s. 105–106 | EL | Efter Z09F | Z06F, eller Z10 om mätarbyte krävs, eller bara positivt APERAK om kvart redan tillämpas. Efter Z09G → Z06F/Z10 bara om nätföretaget byter mätmetod. |
| EL-H42 | H | H §4.3.5 s. 105 | EL | — | Z06F (med avläsning) avser: räkneverkskod, konstant, sifferkapacitet, tidslängd, mätmetod, avräkningsmetod, installationsstatus, produktkod. Z06G (utan avläsning): anläggningsadress, rapporteringsfrekvens. Z10: alltid avläsning. |
| EL-H43 | H/R | H §2.2.2 s. 53; §2.3.2 s. 55; §4.3.5 s. 106 | EL | Från-/tillkoppling | Z06F med closed/active och avläsning; "bör" sändas samma dag, vid frånkoppling på EL:s begäran senast inom två vardagar. EL:s begäran om från-/tillkoppling görs manuellt, inte via PRODAT. Mätarbyte vid tillkoppling → både Z10 och Z06F. |
| EL-H44 | H | H §4.3.2 s. 104 | EL | Nollställning av mätare | Z10 med samma nya och gamla mätarnummer. Handboken säger att den "kommer avvisas med negativ APERAK" och kräver manuell hantering hos EL. |
| EL-H45 | H | H §4.4.2 s. 113; §4.4.3–4.4.6 s. 113–114 | EL | Z09E/Z06E om dödsfall eller konkurs | kundstatus ska finnas, annars negativt APERAK. Andra ändamål bara efter bilateral överenskommelse; den ska kunna markeras per motpart, och utan den avvisas meddelandet. Z06E = dödsboet tar över (näringsidkarvillkor). Z05LK med kundstatus = avsluta och slutfakturera, inga säljutskick. |
| EL-N4 | B | EIFS 11 kap. 18 § 3 st. (s. 26) | EL | Elanvändare påbörjar uttag utan att anmälan enligt 10 kap. 1 § kommit nätföretaget tillhanda **senast samma dag** | Anvisad elleverantör anses automatiskt vara leverantör. Detta är föreskriftsgrunden för att Z03LK måste vara framme senast inflyttsdagen |
| EL-N5 | B | EIFS 11 kap. 1 § sista strecksatsen (s. 20) | EL | Annan elleverantör har tidigare anmält påbörjande/övertagande i mätpunkten med samma startdatum | Nätföretaget kontrollerar detta; anmälan nr 2 är inte "fullständig" → besked enligt 11 kap. 5 § tredje strecksatsen (felaktig, med angivna fel). Systemet ska förvänta avvisning, inte Z04 |
| EL-N6 | B | EIFS 11 kap. 1–4 §§ (s. 20–21) | EL | Nätföretagets kontroll av Z03 / Z09B / Z09F-G / Z09D | Kontrollpunkter per paragraf. 11 kap. 1 § (anmälan enligt 10 kap. 1–2 §§): Ediel-id finns, balansansvarig angiven, inkommit i tid, rätt anläggnings-id, rätt områdes-id, rätt kundidentitet, ingen tidigare anmälan med samma startdatum. 2 § (10 kap. 4 §): fem punkter. 3 § (10 kap. 5 §): Ediel-id, i tid, anläggnings-id, områdes-id, tidslängd. 4 § (10 kap. 6 §): Ediel-id, nätföretagets id, balansansvarig, anläggnings-id, områdes-id, hänvisning till avtal, datum — ingen punkt om "i tid". Byggaren (M13) kontrollerar samma punkter före sändning |
| EL-N7 | R | EIFS 10 kap. 1 § allmänna råd (s. 18–19) | EL | Elanvändare med skyddad identitet eller utländsk medborgare utan personnummer | Företrädesvis nätföretagets registrerade kundidentitet; i annat fall födelsedatum |
| EL-N8 | R | EIFS 11 kap. 1 § allmänna råd (s. 20–21) | EL | Nätföretaget misstänker att giltigt avtal saknas | Nätföretaget bör säkerställa avtal innan bytet genomförs och meddela elleverantören vad som krävs → bytet kan dröja utan negativ kvittens; handläggningsfall |
| EL-N9 | B | EIFS 10 kap. 2 § (s. 19) | EL | Avtal om att ta emot inmatad produktion | Anmälan **innan** mottagandet påbörjas/övertas, via Ediel, med: eget Ediel-id, nätföretagets id, anläggnings-id, områdes-id, balansansvarig, elproducentens identitet, namn och adress, orsak (påbörjande/övertagande), startdatum. Får inte sändas vid tvist om avtalets giltighet. Gäller inte mottagningspliktig leverantör som redan tar emot inmatningen (då 10:6) |
| EL-N10 | B | EIFS 10 kap. 6 § (s. 20) | EL | (a) Mottagningspliktig leverantör ingår/avslutar avtal om inmatning; (b) icke mottagningspliktig leverantör avslutar inmatningsavtal med elanvändare som har rätt till skattereduktion för mikroproduktion | **Omgående** anmälan med: anmälande leverantör, balansansvarig, nätföretag, anläggnings-id, områdes-id, "ingånget eller avslutat avtal", datum för ändring. |
| EL-N11 | B | EIFS 11 kap. 7 § (s. 22) | EL | Fullständig anmälan om mottagen produktion | Bekräftelse senast tredje dagen med: anläggningsadress, producentens namn/adress, mätar-id, heltalssiffror, konstant, antal register och räkneverkskoder, tidslängd (kvart), rapporteringsfrekvens, avräkningsmetod, mätvärdesidentitet, tidpunkt, **beräknad nettoinmatning**. Ändrad start-/sluttid meddelas omedelbart |
| EL-N12 | B | EIFS 11 kap. 10 § (s. 23) | EL | Ny leverantör återtar övertagande | Befintlig leverantör får besked att leveransen behålls **senast dagen före den dag leveransstart skulle ha skett** |
| EL-N13 | B | EIFS 11 kap. 11 § (s. 23); 3 kap. 5 § 5 st. (s. 6) | EL | **Elanvändaren själv** begär ändrad tidslängd hos nätföretaget | Leveransskyldig elleverantör får samma meddelande (tidslängd, avräkningsmetod dygn/månad, ändringstidpunkt) omedelbart och senast inom 40 kalenderdagar – utan egen Z09F. Systemet ska ta emot oanmäld Z06F |
| EL-N14 | B | EIFS 7 kap. 1 § 3 st. (s. 10) | EL | Månadsavräknad punkt får kvartsmätning p.g.a. avtal/begäran | Avräkningsmetoden ska ändras till dygnsavräkning → rapporteringen går från månad (E66-S) till dygn (E66-T); jfr UX 2h |
| EL-N15 | B | EIFS 11 kap. 12 § (s. 23) | EL | Uttag påbörjat utan anmälan | Meddelande inom tre kalenderdagar **efter att nätföretaget fått kännedom**; innehåll: id:n, kundidentitet "om sådant kan användas", orsak = anvisningsleverans, startdatum, adress, kund, mätare, heltalssiffror, konstant, register/räkneverkskoder, tidslängd, frekvens, avräkningsmetod, mätvärdesidentitet, beräknad årsförbrukning. Kund-id kan alltså saknas i Z04A |
| EL-N16 | B | EIFS 11 kap. 13 § (s. 24) | EL | (a) El matas in första gången från anläggning med mottagningsplikt; (b) Z03 enligt 10:1 har inkommit för uttagspunkt **med tillhörande inmatningspunkt**; (c) anvisning enligt 12 § i sådan punkt | Inom tre kalenderdagar meddelande till mottagningspliktig leverantör med samma uppgifter som N15 + **referens till uttagspunkt** + beräknad nettoinmatning. Gäller inte om meddelande enligt 10:1 eller 10:6 anger att inmatningsavtal redan finns. → Efter eget Z03 på en uttagspunkt kan ett oombett Z04D komma för den knutna inmatningspunkten (RFF+Z07) |
| EL-T19 | TEST | TGT 1.1.1 s. 36 | EL | Z01 sänt | Inget APERAK kommer efter Z01; APERAK är krav först efter Z02 (och vid fel). Z02 kvitteras med CONTRL och positivt APERAK |
| EL-T20 | TEST | TGT 2.1.1 s. 48; 2.1.3 s. 49; 2.3.2 s. 51 | EL | Z06F/Z06G/Z10M mottaget | Systemet ska kunna uppdatera avräkningsmetod, mätmetod, rapporteringsfrekvens, räkneverkskod, anläggningsadress och mätare, och kvittera positivt |
| EL-T21 | TEST | TGT 2.4.1 s. 52 | EL | Z10M där nytt och gammalt mätarnummer är samma | Negativt APERAK: ERC `42`, fältnr `224`, "Felaktigt mätarnummer <nr>" |
| EL-T22 | TEST | TGT 1.4.3 s. 46 | EL | Z04D utan referens till anläggning (fält 319) | Negativt APERAK: ERC `41`, fältnr `319`, "Referens till anläggning saknas" |

### Energitjänsteföretag (ES) — tillägg

| ID | Typ | Källa | Roll | Villkor | Utfall |
|---|---|---|---|---|---|
| ES-18 | T | P §2.2 s. 17–23; §2.6 s. 49, 79, 81; Bil. 5 s. 139 | ES | Z13 byggs | `LIN+<n>` utan anläggnings-id; ingen `RFF+Z05`; `NAD+UD` med id, namn och landskod (obligatorisk sedan 25.A.3) men utan adress, postnr, ort; ingen NAD+IT, ingen NAD+Z02. Obligatoriskt: DTM+90, mätmetod (`Z03` eller `Z04`), riktning, energiprodukt, rapporteringsfrekvens, transaktionstyp, RFF+LI, RFF+ANJ. Syfte (CCI Z24) ska anges för privatkunder |
| ES-19 | T | P §2.6 s. 74 | ES | Riktning i Z13 | Normalt `E19` (ej specificerat), eftersom kunden väljer anläggningar på Mina sidor. `E17`/`E18` används vid energidelning |
| ES-20 | T | P §2.6 s. 70; Bil. 5 s. 139 | ES | Energiprodukt (506) | `8716867000030` i **andra** 7110-positionen: `CAV+::::8716867000030` (fyra kolon). Produktkod 242 ligger i första: `CAV+:::L917` |
| ES-21 | T | P §2.6 s. 51; Bil. 4 s. 123 | ES | Z13VH | DTM+90 och DTM+91 får inte vara framtida; DTM+91 sänds |
| ES-22 | T | P §2.2 s. 23; §2.6 s. 83; §1.7 (26.A.0) s. 8 | ES | Z14 V/VH mottaget | Anläggningsadress `NAD+IT` (233 = 209, 234) är obligatorisk från 26.A; postnr/ort/land frivilliga. Även energiprodukt, elanvändare (id, namn, land) och – för privatkund – samma syfte som i Z13 ingår. En LIN per anläggning |
| ES-23 | T | P §2.6 s. 75; Bil. 5 s. 141 | ES | Status per typ | Z14 V/VH: `A74`. Z14N: `A76` eller `A13`. Z15: `A74` eller `A75` kan förekomma (exempel Z15: `A75`; Z15C: `A74`). Z18 har inget statusfält |
| ES-24 | T | P Bil. 4 s. 125; §2.6 s. 80; Bil. 5 s. 141 | ES | Z18 byggs / Z15 mottaget | Tillståndets id (`RFF+Z09`) ska vara känt hos mottagaren. Z15 bär samma ärendereferens som ett eventuellt Z18. Z15C bär samma ärendereferens som det Z15 som annulleras; samma DTM+164 enligt en exempelkommentar (Bil. 5 s. 141), så mottagningen avvisar inte ett Z15C enbart för avvikande DTM+164 |
| ES-25 | T | P §2.2 s. 17–23; Bil. 5 s. 142 | ES | Z18 byggs | LIN med anläggnings-id, DTM+164 (obligatorisk), DTM+693 (frivillig), CCI Z13 `S17`, CCI Z25 orsak, RFF+Z05, RFF+LI, RFF+Z09, NAD+UD (id, namn, land). Bara `S17` är tillåten i Z18 (Bil. 4 s. 124) |
| ES-26 | T | P Bil. 4 s. 122; §3.3 s. 95 | ES | Z13 sänt utan avtal med nätägaren, eller avsändaren inte godkänd | Negativt APERAK ERC 40 / 110 "Okänd eller ogiltig avsändare". Systemet bör kräva registrerat nätägaravtal per motpart innan Z13 köas |
| ES-27 | T | P §1.3 s. 5; T §5.4.1 s. 30; §5.5.3 s. 33 | ES | Nätägaren har skilda system för tillstånd och leverantörsbyte | Samma SMTP-adress, men kvittenser och svar kan komma från olika system; `23-DGI-PRODAT` styr |
| ES-28 | T | P §2.3 s. 36 | ES | Energidelning (får användas från 2027-01-01) före 27.A | Samma typer med `S17`; `S18` används inte; bara tidslängd och mätmetod 15 minuter; riktning `E18` för anläggningar vars energi delas, `E17` för mottagande, `E19` när båda finns |
| ES-29 | T | P §1.7 (25.A.2) s. 8 | ES | Nytt Z13 medan ett tidigare från samma aktör är obesvarat | Regeln om avvisning med negativt APERAK har utgått; hur tillkommande anläggningar ska hanteras är uttryckligen inte fastställt i P |
| ES-30 | EU | EU1162 steg 3.1–3.3 | ES | Tjänsten till kunden har upphört | Berättigad part ska omedelbart och utan onödigt dröjsmål säga upp tillståndet (i Sverige: Z18) |
| ES-31 | EU | EU1162 steg 4.12, skäl 16, objekt H | ES | Tillståndet har återkallats eller löpt ut | Berättigad part fullgör sina skyldigheter enligt dataskyddsförordningen utan dröjsmål. Ingen fast lagringstid finns; ett tillstånd kan bära en tidpunkt då uppgifterna måste raderas (frågorna Q5 och Q8) |
| ES-32 | L | Ellagen 6 kap. 7 a § | ES | Begäran om tillgång, begäran om avslut, tillgång | Nätföretaget debiterar berättigad part sina kostnader; avgifterna förs i motpartsregistret (ES-N31) |
| ES-33 | L | Ellagen 6 kap. 3 a §; MF 9 a §; EIFS 7 kap. 12 §; U §3.1.1 s. 16, fält 311 s. 53 | ES | Elproducent har utsett ett företag | Nätföretaget rapporterar mätvärden i inmatningspunkten till det utsedda företaget på producentens begäran. Rapporteringen och företagets anmälan om start och avslut sker via Ediel; mätvärdena sänds med rollkod DGI och `23-DGI-E66-S` eller `-T`. Eget spår, utan tillstånd enligt EU-förordningen; vilka PRODAT-meddelanden som används för start och avslut är inte angivet (fråga Q20) |
| ES-H01 | H | H §11.2.3 s. 200; §11.3.1 s. 201–202 | ES | Z13 utan avtal med nätföretaget, eller för kund som inte är registrerad hos nätföretaget | avvisas. Avtal per nätföretag ska vara registrerat före sändning. |
| ES-H02 | H/R | H §11.3 s. 201 | ES | — | Z13V: startdatum högst tre år tillbaka (eller från nätavtalets start) och senast dagens datum; slutdatum "bör inte" anges, och ska annars vara framtida. Z13VH: start högst tre år tillbaka och senast gårdagen; slutdatum obligatoriskt och historiskt. VH får sändas vid pågående löpande rapportering; vid överlapp levereras historik bara fram till den löpande rapporteringens start. |
| ES-H03 | H | H §11.3.3 s. 202 | ES | — | Z14 startdatum = Z13 eller senare (nätavtalets start); rapporteringen börjar enligt Z14. |
| ES-H04 | H | H §11.3.4–11.3.5 s. 202 | ES | Hela begäran nekas aktivt | Z14N A13. Del nekas aktivt och resten godkänns → Z14 på godkända, inget för nekade. Del nekas aktivt och resten lämnas obesvarad → Z14N A13. Inget godkänt efter 21 dagar → Z14N A76. |
| ES-H05 | H | H §11.3.6 s. 202 | ES | Ny Z13 när inga tillkommande anläggningar finns | Z14N A13. Ej godkänd Z13 kan begäras på nytt först efter 21-dagarsfristen. |
| ES-H06 | H | H §11.3.7 s. 203 | ES | Inflytt | Z13 tidigast inflyttsdagen; tidigare aktiv begäran kan inte återanvändas. |
| ES-H07 | H/R | H §11.3.8 s. 203 | ES | Inflytt korrigeras bakåt | mätvärden från tidigare godkänt datum. Framåt → nätföretaget "bör" begära ny Z13. |
| ES-H08 | H | H §11.4.1–11.4.4 s. 203; §10.2.1 s. 194 | ES | Z18 sänds så snart avtalet med kunden upphört | Z15 B80. Z15 kan även komma när nätföretaget avslutar avtalet med berättigad part. Z15V/VH sänds snarast efter avslutad rapportering. |
| ES-H09 | H | H §11.5 s. 204; kap. 11 s. 199 | ES | Rapportering enligt Z14; begärd kvart | dygnsvis och anläggningen dygnsavräknas. Regler om validering och eftersökning i kap. 6–7 gäller även ES. |
| ES-H10 | H | H §4.3 s. 111 | ES | — | BI-lista tas emot även av ES (se AI-H01). |
| ES-N27 | B | EIFS 7 kap. 8 § (s. 13–14) | ES | Månadsavräknad uttagspunkt | Mätvärden till berättigad part bara **på begäran**, senast vid nätföretagets debitering; därutöver mätarställning vid varje månadsskifte om debiteringsperioden > 1 månad, samt årsförbrukning |
| ES-N28 | R | EIFS 12 kap. 8 § allmänna råd (s. 30) | ES | Fältet "tidsplan för överföring" i Z13 | Anger önskad rapporteringsfrekvens: dygn eller månad. Begärs kvartsmätvärden rapporteras de varje dygn och punkten dygnsavräknas (6 c § mätförordningen) → begäran kan utlösa byte av avräkningsmetod (40 kalenderdagar, ES-10) och påverkar elleverantören (N13) |
| ES-N29 | B | EIFS 12 kap. 8 § 3 st. (s. 30) | ES | Kodvärden i Z13 | Riktning: import, export, ej specificerat. Energiprodukt: aktiv energi. Syfte: Samtycke, Avtal, Rättslig förpliktelse, Skydd av grundläggande intresse, Myndighetsutövning, Intresseavvägning, **Giltigt tillstånd saknas** (sju värden; PRODAT fält 323 har sex koder B71–B76, se fråga Q14). Elanvändarens identitet: personnummer, samordningsnummer, organisationsnummer |
| ES-N30 | B | EIFS 12 kap. 9 § 1 st. (s. 30–31) | ES | Löpande rapportering | Nätföretaget kontrollerar giltigt tillstånd även vid varje löpande rapportering → rapportering kan upphöra utan föregående Z15 om nätavtalet upphört; bevakning ska inte anta att uteblivna värden är fel |
| ES-N31 | B | EIFS 12 kap. 7 § p. 6–9 (s. 29) | ES | Onboarding hos ett nätföretag | Nätföretaget publicerar på sin webbplats: tidsfrist för kundens godkännande, hur berättigad part onboardas, **avgifter** för begäran, avslut och tillgång (6 kap. 7 a § ellagen), format. Motpartsregistret bör bära dessa uppgifter per nätföretag |
| ES-N32 | B | EIFS 7 kap. 12 § 3–4 st. (s. 15); 1 kap. 1 § (s. 1) | ES | **Elproducent** har utsett ett företag (6 kap. 3 a § ellagen) | Nätföretaget rapporterar producentens mätvärden via Ediel till det utsedda företaget och tar emot dess anmälningar via Ediel om start och avslut av rapporteringen. Skilt spår från elanvändarens tillstånd i 12 kap.; inget godkännandeflöde, ingen treveckorsfrist anges. Fallet behandlas inte vidare i denna specifikation (fråga Q20) |
| ES-N33 | B | EIFS 12 kap. 8 § 1 st.; 2 kap. "Onboardas" (s. 4, 30) | ES | Begäran om tillgång | Ska göras via Ediel-meddelanden; för berättigad part är "onboarding" = de åtgärder som krävs för att kunna använda Ediel-systemet |

### UTILTS (UTL) — tillägg

| ID | Typ | Källa | Roll | Villkor | Utfall |
|---|---|---|---|---|---|
| UTL-U1 | T | U §3.6.19 s. 48 | A | UTILTS byggs (E73, UTILTS-ERR) eller tas emot | INTE tillåtet: olika meddelandetyper (BGM 1001) i ett meddelande; olika skeden (MKS 3496) i ett meddelande; kvarts- och månadsupplösning i samma meddelande (jfr -T/-S); flera olika "anledning till transaktionen" i ett meddelande; flera anläggningar i en transaktion; flera UNH–UNT i ett UNB–UNZ; flera olika NAD+MR i en överföring. Tillåtet: flera transaktioner per meddelande; dygns- och månadsavräkning i samma meddelande men en avräkningsmetod per transaktion; en upplösning per transaktion. |
| UTL-U2 | T | U §3.6.19 s. 48 | A | Flera transaktioner ska vid samma tillfälle till samma juridiska mottagare | ska paketeras i ETT meddelande (gäller sedan 2012-10-01), inom storleksgränserna. |
| UTL-U3 | R | U §3.6.20 s. 48 | A | Överföring UNB–UNZ | högst 1 Mb och högst 999 transaktioner (SG5/IDE); SG5 har max 999 repetitioner i segmentbeskrivningen (§3.9 s. 77). Skälet: kvittens på alla transaktioner inom 30 min. |
| UTL-U10 | T | U §3.9 BGM s. 71–72 | A | BGM 1225 = 5 | ska tas emot, får inte avvisas (sänds inte i Sverige; vi sänder alltid 9). BGM 4343 = NA → ska tas emot, får inte avvisas; vi sänder alltid AB. |
| UTL-U11 | T | U Bil. 1 s. 121–122; §3.9 BGM s. 72; IDE s. 77; §1.8 (10.A.2, 11.B.0) | A | Dokument-id (203) inte unikt över tid för avsändaren | negativt APERAK kod 42, fält 203, för hela meddelandet (huvudfel). Transaktionsnr (505) inte unikt över tid → negativt APERAK kod 42, fält 505, för transaktionen. Egna dokument-id, transaktionsnr och APERAK-id ska vara unika över tid över ALLA avsändarens applikationer. |
| UTL-U12 | T | U Bil. 1 s. 121 | A | UNH 0057 | `E5SE5A`; aktuell och föregående version tillåts under två veckors övergång; fel version → negativt APERAK (fält 312), och APERAK-svaret bär den FÖRVÄNTADE versionen i UNH (§5.3 A312 s. 108). UTILTS-ERR bär samma version som mottaget meddelande (§3.7.4 s. 66). |
| UTL-U13 | T | U Bil. 1 s. 122; §3.9 DTM s. 73 | A | Tidzon | `+0100` (format 406), ett värde per meddelande; annat värde från svensk avsändare = fel fält 206. "+0100 gäller endast samma tidzon som Sverige, i meddelanden från andra länder kan annan tidzon förekomma." |
| UTL-U14 | T | U §3.9 MKS s. 74; Bil. 1 | A | — | Skede per typ: E66 E02 eller E03; S02/S03/S04 E04; E31 E02 eller E03; S01/S05/S07 E03; E30/E72 E02; E73/E74/S06 = koden för begärt meddelande; ERR = samma som originalet. Marknad 23 (el) eller 27 (gas). |
| UTL-U15 | T | U §3.6.11 s. 40–41; §3.9 STS s. 83–84 | EL, ES | — | Anledning till transaktionen: S02, S03, S04 alltid `Z01` (med `:SVK:260`); E31, S01, S05: `E44` dygnsavräkning, `E43` slutavräkning (andelstal); S07 `E23`; E66 till elleverantör, producent, elanvändare `E88`; E66 till annan nätägare `E44`; E66 till balansansvarig, certifikatutfärdare, energitjänsteföretag, systemansvarig `E23` – allt "om inte annat överenskommits". UTILTS-Request: samma kod som förväntat svar. UTILTS-ERR: samma kod som i mottaget meddelande. Korrigering/omsändning: samma kod som ursprungsmeddelandet (§3.6.14 s. 43). I E66 på elmarknaden sänds aldrig transaktion utan energivolym. |
| UTL-U16 | T | U §3.6.2 s. 35 | A | Leveransperiod med start = slut | inte tillåtet. (E30 med en enda mätarställning sänds utan leveransperiod.) |
| UTL-U17 | T | U §3.6.3 s. 35–36 | EL | — | Tecken: enskilda energivärden alltid positiva. AGGREGERADE värden: produktion utan tecken; förbrukning inkl. andelstal och förluster med minustecken; avräkningsinformation: köpt volym positiv, såld negativ; belopp utgift negativ, intäkt positiv; uppreglering positiv, nedreglering negativ; undantag per tidsserieprodukt i kodlistan. Handboken (kap. 7 s. 137) säger positivt tecken även för summerad förbrukning; anvisningen, kodlistan och exemplen har minustecken och gäller. Påverkar S03, E31, S05. |
| UTL-U18 | T | U §3.6.4 s. 36 | A | — | Decimaler: aggregerade kvarts-/timvärden kWh 0–3 dec; andelstal hela kWh; mätarställning månadsmätt utan decimaler (hela kWh om konstant 1); mätarställning kvartsmätt med mätarens upplösning; procent 3 dec; pris upp till 6 dec; belopp upp till 2 dec. Gäller om inte avtal/föreskrift/Handbok säger annat. |
| UTL-U19 | T | U §3.6.7 s. 37; §3.9 QTY s. 95; §1.8 25-A-4 | EL, ES | Slutmätarställning lägre än startmätarställning | INGET fel (rundgång eller mätarbyte); ingen statuskod. Ingen kontroll görs längre mellan mätarställningar och energivolym för enskilda anläggningar (avsnittet struket ur Bil. 2; E19 utgått). Summan av registerdifferenser behöver inte vara lika med transaktionens energivolym (§3.6.8 s. 37). |
| UTL-U20 | T | U §3.6.8 s. 37; §3.9 SG8/RFF s. 91 | EL, ES | — | Register: alla register rapporteras, mätarställningar i tidsordning per register, ett register i taget; mätarnummer anges en gång per register (på första observationen med mätarställning). Månadsmätt: räkneverkskod enligt Svk:s lista (hög/låglast 201/202). Kvartsmätt: RegisterId bara om mätarställningar sänds, kod 901 om inget annat överenskommits. Samma registerid som i PRODAT Z04/Z06/Z10. |
| UTL-U21 | T | U §3.6.8 s. 37; §3.9 QTY s. 95; STS s. 97; CAV s. 99 | EL, ES | Mätarställning saknas och kan inte beräknas | `QTY+220:NULL`; i E66 då mätaravläsare `E27`; ingen STS för mätarställning i E66/S07 (STS+8 på mätarställning bara i E30). Saknat energivärde → `QTY+136:NULL` + `STS+8+46`. |
| UTL-U22 | T | U §3.6.9 s. 37–39; §3.9 SG11/STS s. 97 | EL, ES | — | Tillåtna kvalitetskoder i kodkontrollen: 21, 46, 56, 113, 125. 125 bara i E30; 113 bara aggregerat (svensk utökning); 21 bara högupplösta värden i dygnsavräkningen; inga statuskoder för andelstal, priser eller belopp. S02: ingen kod när historik finns, 56 när historik saknas. Om energimängd är märkt p g a beräknad/saknad slutmätarställning ska även nästa periods energimängd märkas likadant. Temporärt värde som inte ersatts dag 12 får inte automatiskt bli "beräknat". Aggregerat dag 1–12: senaste uppdateringstidpunkt gäller; sämre status får inte leda till avvisning. |
| UTL-U23 | T | U §3.6.12 s. 41; Bil. 1 s. 126 | EL | `RFF+TN` i E66: ska vara ifyllt för icke dygnsavräknade anläggningar när transaktionen kan knytas till PRODAT-ärende (period-start/slut sammanfaller med avtalsstart, avtalsslut eller giltighetsdatum); okänd ärendereferens eller två samtidiga ärenden | koden `P`; transaktion utan PRODAT-koppling får inte innehålla referensen. Ingen kontroll alls: varken saknat fält, fel kvalificerare eller fel värde får ge avvisning. I S02 frivilligt (O). |
| UTL-U24 | T | U §3.6.18 s. 47–48 | EL, ES | — | Ordning inom transaktion: energivolymer i sammanhängande sekvens och i tidsordning; mätarställningar hålls ihop, före eller efter energivärdena (båda ordningarna ska kunna läsas); samma mätarställning med samma tidpunkt får inte förekomma två gånger i en transaktion; ingen mätarställning får ligga utanför leveransperioden (§3.6.15 s. 46). |
| UTL-U25 | T | U §3.6.18 s. 47–48; Bil. 2 s. 130–131 | EL, ES | Leveransperiod kontra upplösning (ger E50): avräkningsmetod månad och period en månad | upplösning får vara månad, dygn, timme eller kortare (kvartsvärden månadsvis); annars: upplösning timme eller kortare → högst ett helt dygn, flera dygn får inte ligga i samma transaktion; upplösning dygn → ett dygn (§3.6.18) / minst ett dygn och högst en kalendermånad (Bil. 2); upplösning månad → högst en kalendermånad (kortare vid flytt, leverantörsbyte, mätarbyte, Z06F, avläsning mitt i månad); upplösning år → valfritt antal dagar; andelstal → hel kalendermånad; S02 → tolv framtida kalendermånader. Transaktion kvart/tim utan mätarställningar = normalt 96/24 värden; kortare än ett dygn tillåtet när mätare sätts upp/tas ned under dygnet; med mätarställningar = så många kvartar som finns mellan mätarställningarna. |
| UTL-U26 | T | U Bil. 2 s. 131 | EL, ES | — | E50 används även när värden sänts in för sent enligt Handboken, och när sluttidpunkten är senare än registreringstidpunkt/senaste uppdateringstidpunkt (utom skede planering). |
| UTL-U27 | T | U Bil. 2 s. 130 | EL, ES | Avsändaren inte behörig nätägare för nätområde/anläggning enligt strukturinformation | UTILTS-ERR `E55`. `E16` (felaktig leverantör) och `E18` (felaktig balansansvarig) används typiskt som svar på UTILTS-Request från obehörig – dvs det är vad vi får tillbaka på en E73/E74 vi inte har rätt till. |
| UTL-U28 | T | U Bil. 2 s. 130–132 | EL, ES | — | Övriga funktionskoder: `E29` produkt-id/tidsserieprodukt stämmer inte mot struktur (för aggregerat: instansens parter/områden ska finnas i strukturen och inga överflödiga fält); `E47` inget leverantörsbyte på angivet datum; `E62` även när antalet register avviker från PRODAT (för få eller för många); `E97` värdet får inte vara noll, `E98` fel tecken, `E90` orimlig storlek – dessa tre kontrolleras bara i E30 och för aggregerade värden (alltså för S03, E31, S05 hos oss, inte för E66/S02); `E14` annan orsak, ska undvikas i möjligaste mån. Fullständig kodmängd fält 531: E10, E14, E16, E18, E29, E47, E49, E50, E51, E55, E61, E62, E73, E87, E90, E97, E98. |
| UTL-U46 | T | U §3.3 s. 27–28; §3.7.3 s. 62–65 | EL, ES | — | Används bara efter bilateral överenskommelse. En begärd meddelandetyp per Request (samma `RFF+<typ>` i alla transaktioner); inte TIM och SCH i samma Request; E73 anger antingen anläggnings-id eller reglerobjekts-id; E74 måste ange tidsserieprodukt och avräkningsmetod. Svar ska sändas även om exakt samma information redan sänts. APERAK och UTILTS-ERR som för övriga UTILTS. Fälttabell i bilaga B1 §5.3. |
| UTL-N40 | T | UX 1b–1n, 2a–2h (s. 8–47) | EL, ES | Application Reference för E66 | `23-<roll>-E66-S` när energin har månadsupplösning (`DTM+354:1:802`); `23-<roll>-E66-T` när energin har kvartsupplösning – även för **månadsavräknad** kvartsmätt anläggning (1h, 1m; ändringslogg rev 6: "Rättat E66-S till E66-T i exempel 1m"). 1n kallar dem "E66-SCH" resp. "E66-TIM" |
| UTL-N41 | T | UX 1c, 1d, 1i, 1m (s. 9, 10, 21, 30); UA ändringslogg rev 14 | A | Segmentordning | Tolken får inte bero på: ordningen DTM+324/597/354 (varierar mellan exempel); ordningen NAD+MS/MR/roll ("ordningen spelar ingen roll", UA rev 14; APERAK-exempel har NAD+roll först); ordningen RFF+MG/RFF+AES inom SEQ; om mätarställningar kommer före eller efter energivärdena ("ordningen har ingen betydelse så länge de inte blandas om vartannat", 1i) |
| UTL-N42 | T | UX 1b, 1c (s. 8–9) | A | Mätarnummer | `RFF+MG` anges bara en gång per register (vid första mätarställningen); övriga observationer för registret bär bara `RFF+AES` |
| UTL-N43 | T | UX 1c, 1d (s. 9–11) | EL | Flera register | Två mätarställningar (föregående, senaste) per register, **en** gemensam energiobservation för transaktionen. Mätvärdeslagret måste skilja mätarställning per register från energi per transaktion |
| UTL-N44 | T | UX 1e, 1f, 1i (s. 12–15, 21) | EL | Delperiod inom månad (leverantörsbyte, flytt, mätarbyte) | Upplösning anges ändå som månad (`1:802`) med **en** energiobservation. Kontrollen "antal observationer mot period/upplösning" (UTL-05) får inte kräva hel kalendermånad |
| UTL-N45 | T | UX 1h, 1m, 1n, 2h (s. 20, 30–33, 46) | EL | Kvartsvärden i transaktion längre än ett dygn | Tillåtet för månadsavräknad kvartsmätt anläggning (hel månad, 2880 värden; delperioder 1306/1574/1632 värden) och för dygnen före byte månads→dygnsavräkning (2h: 1–7 dec, 672 värden). Precisering av UTL-04 |
| UTL-N46 | T | UX 2c (s. 37–38) | EL, ES | Mätarbyte, kvartsmätt dygnsavräknad | Dygnet delas i två transaktioner (00:00–08:15, 08:15–00:00) eftersom mätarnumret skiljer; 33 + 63 värden. Kontroll ska godta period < dygn. Samma meddelande eftersom anledningen är densamma |
| UTL-N47 | T | UX 2h (s. 46–47) | EL | Mätarbyte samtidigt med byte månads→dygnsavräkning | Mätarbytesdygnet sänds som **en** transaktion med bara den nya mätarens id |
| UTL-N48 | T | UX 1i, 1n, 2e (s. 21, 32, 41); ändringslogg rev 4 | EL | Mätarbyte där anläggningen är månadsavläst före och/eller efter | Avläsningstidpunkten vid bytet anges som kl. 00.00 bytesdagen; vid övergång till kvartsmätning fylls kvartarna före bytet med 0 kWh (58 nollor för byte 14:30) |
| UTL-N49 | T | UX 1m, 2c (s. 30, 37) | EL | Mätarbyte kvartsmätt→kvartsmätt | Bytestid avrundas till kvartsgräns (nedåt i båda exemplen; riktningen står inte som regel) (14.35 → 14.30); transaktionsperioden bryts vid den kvarten |
| UTL-N54 | T | UX 2f (s. 43–44) | EL | Reaktiv energi | Egen transaktion, `LIN+++8716867000047:::9`, `MEA+AAZ++K3`. Enhetskontroll (UTL-07/E73) ska göras per produktkod, inte "alltid KWH" |
| UTL-N55 | T | UX 2d, 3a (s. 39, 48) | EL | Anledning i E66 till elleverantör | Utöver `E88` förekommer `E44` (avräkning; 2d) och `E23` (maxeffekt efter bilateral överenskommelse; 3a). UTL-09 bör inte avvisa annan anledning än E88 för rollen DDQ |
| UTL-N56 | T | UX 1b, 1e, 1f, 1i, 4a (s. 8–15, 21, 51) | EL | `RFF+TN` | Bär ärendereferensen ur `RFF+LI` i PRODAT: Z05-ärendet till tidigare leverantör, Z03-ärendet till ny, Z10-ärendet vid mätarbyte, Z04-ärendet i S02; alternativt koden `P`. "Ska fyllas i när E66 kan knytas till ett PRODAT-ärende" (1b) |
| UTL-N57 | T | UX 4a (s. 51) | EL | S02 | `23-DDQ-S02-S`; `BGM+S02:SVK:260`; `MKS+23+E04`; `DTM+368` (senaste uppdateringstidpunkt) i stället för `DTM+597`; `STS+7++Z01:SVK:260`; `QTY+135` (prognos), 12 månadsobservationer, `STS+8+56` på beräknade; ingen typ av anläggning, inga mätarställningar. Ombud i UNB, juridisk avsändare i NAD |
| UTL-N58 | T | UA S03-1 (s. 23–24) | EL | S03 | `23-DDQ-S03-S`; `BGM+S03:SVK:260`; `MKS+23+E04`; per transaktion `LOC+239`, [`NAD+DDK+<BA>`], `NAD+DDQ+<lev>`, `LIN`, `PIA+1+…` (tidsserieprodukt), `DTM+324/368/354:1:802`, `STS+7++Z01:SVK:260`, `MEA`, `CCI+++E02`/`CAV+E01`, `CCI+++E12`/`CAV+E17`, [`CCI+++Z01:SVK:260`/`CAV+:::<antal>`], `SEQ`, `QTY+135:<negativt>`. Tre produkter: L915, L916 (ingen BA), M350 (inga aktörer) |
| UTL-N59 | T | UA E31-4 (s. 9–10) | EL | E31 slutliga andelstal | `23-DDQ-E31-S`; `BGM+E31::260`; `MKS+23+E02`; `STS+7++E43`; `QTY+136:<negativt>`; produkter L917 (med antal mätpunkter) och L918 (utan). Avvikande faktiskt antal anges som `CCI+++Z01:SVK:260`/`CAV+:::<n>` efter QTY i observationen (E31-2) |
| UTL-N60 | T | TSP kolumn ValueNo-SignConv | EL | Tecken | Aggregerad förbrukning och andelstal negativa (−), aggregerad produktion positiv (+); enskilda mätvärden per mätpunkt (UT304Q/UT305Q) positiva (+). Tecken ska kontrolleras per tidsserieprodukt |
| UTL-N61 | T | TSP Description; FOT blad OT | EL | Tidsseriens identitet i aggregerade meddelanden | Fem nycklar PC+PT+OT+LOD+BAP i `PIA+1+<PC>:PC:SVK:260+<PT>:PT:SVK:260+<OT>:OT:SVK:260+<LOD>:LOD:SVK:260+<BAP>:BAP:SVK:260` + de parametrar OT kräver: nätområde 260a (`LOC+239`) eller 260b/260c (`LOC+232`/`LOC+233`), balansansvarig 262 (`NAD+DDK`), elleverantör 510 (`NAD+DDQ`), köpare 524 (`NAD+BY`), säljare 525 (`NAD+SE`), mätpunkt 209 (`LOC+172`). E66/S02 bär ingen PIA |
| UTL-N66 | T | UX Bil. 4 ex. 1 (s. 55) | A | Mätarställningarnas tidpunkter ligger utanför leveransperioden | UTILTS-ERR `E50` (ogiltig period) – ytterligare utlösare för UTL-04 |
| UTL-N67 | T | UA Bil. 6 ex. 3 (s. 35) | A | Energivärde saknas i mottagen transaktion | UTILTS-ERR `E87`; okänd enhet ger däremot negativt APERAK 42 fält 264a (anvisningsfel) |
| UTL-N68 | T | RVK kodlista, rad 6–7, 12–13, 78, 80, 143 | EL | `RFF+AES` | Värdet ska vara en kod ur Svenska kraftnäts räkneverkskodlista (5.6). Koderna avser normaltid året om. Fiktivt räkneverk (402, 412) rapporteras alltid = 0. Kod 901 = timmätt/kvartsmätt förbrukning |

### Mätvärden (MV) — tillägg

| ID | Typ | Källa | Roll | Villkor | Utfall |
|---|---|---|---|---|---|
| MV-H01 | H | H §6.1.2 s. 128 | EL, ES | Mottaget kvartsvärde | mottagaren ska inte göra rimlighetsbedömning; får inte avvisas på den grunden. |
| MV-H02 | H | H kap. 7 s. 135, 137–138 | EL, ES | — | Enskilda värden: kWh, högst tre decimaler, alltid positivt tecken, normaltid. Status 56 = fakturerbart och ersätts inte; 21 = bara kvartsvärden i dygnsavräkning, ska ersättas, ska inte faktureras; 46/NULL = saknas. Rättelse sänder om hela leveransperioden (lägst ett dygn). |
| MV-H03 | H | H kap. 7 s. 139 | EL, ES | Omrapportering av enskilt värde | samma "Anledning till transaktion" som originalet; nyare registreringstidpunkt markerar korrigeringen. Avisering via e-post/telefon före omrapportering när godkänt ersätts av godkänt, beräknat av godkänt eller nytt beräknat, eller godkänt av sämre status. Ingen avisering när temporärt ersätts eller värde kommer efter NULL. Skälig tid = 14 dagar. |
| MV-H04 | H | H kap. 7 s. 139 | EL | Summerade kvartsvärden | under 12 dagar tas meddelande med senare registreringstidpunkt emot oavsett status; får inte avvisas för samma eller sämre status. |
| MV-H05 | H | H §7.1.10 s. 148; kap. 4 s. 66 | EL, ES | — | Kvartsrapport = 96 värden per dygn. Räkneverkskod 901 anges när mätarställning rapporteras med kvartsvärden och utelämnas när bara kvartsvärden rapporteras; 901 ersätter tidigare koder (även 201/202). |
| MV-H06 | H | H §7.1.1 s. 145; §7.1.10 s. 149 | EL, ES | — | Temporärt värde får stå till och med 12:e dygnet; rättat värde rapporteras normalt inom fem vardagar. |
| MV-H07 | H | H §7.2.5 s. 153–155 | EL | — | Månadsavräknad: E66 senast femte vardagen efter leveransperioden; NULL får rapporteras först därefter. EL ska inte efterfråga uteblivna värden förrän fem vardagar passerat, och NULL-rapporterade värden tidigast efter nästkommande månadsskifte. NULL är inte utebliven rapport. När värdet blir tillgängligt kommer det inom en vardag. |
| MV-H08 | H | H §7.2.5 s. 153–154 | EL | — | Vid byte/flytt: sista rapporten till frånträdande senast femte vardagen efter leveransslut, perioden = föregående månadsskifte till slutdatum; första till tillträdande senast femte vardagen månaden efter, perioden = startdatum till nästa månadsskifte. Delade leveransperioder förekommer. |
| MV-H09 | H | H §7.2.5 s. 156 | EL | — | Delrapportering: avläst delperiod godkänd, resten NULL, i två transaktioner. Vid rättning medföljer senast korrekta mätarställning. |
| MV-H10 | H | H §7.2.5 s. 157 | EL | — | Ärendereferens i UTILTS: PRODAT-referensen i första hand, annars "P"; "P" när flera ärenden berörs; krävs inte för kvartsmätta dygnsavräknade. Vid mätarbyte: två transaktioner, båda med Z10:s giltighetsdatum. |
| MV-H11 | H | H kap. 7 s. 134, 140–141; §4.1 s. 69 | EL | — | S02: bara månadsavräknade; alltid efter Z04; senast tre dagar före start (byte) eller fjärde vardagen efter start (inflytt/nyanslutning); tolv månadsenergier, kod SCH, inga negativa värden. S02 för dygnsavräknad anläggning bara efter bilateral överenskommelse, annars "troligen" negativt APERAK. |
| MV-H12 | R | H kap. 7 s. 140 | EL, ES | — | Efterlysning av enskilda värden bör ange anläggnings-id/serie-id, period, saknat eller temporärt, eget Ediel-id; egen kommunikation kontrolleras först. |
| MV-H13 | H (tabell utan "ska"/"bör") | H §7.4.3 s. 165 | EL | Dygnsavräkning: saknade serier | kontrollera kommunikationen och efterlys inom 12 dagar; kvalitetsmärkta/orimliga serier → kontakta nätföretaget om rättning uteblivit inom 12 dagar; summa enskilda värden jämförs med balansansvarigs summa. |
| MV-H14 | R | H §7.5.4 s. 168; §8.3.1–8.3.3 s. 175 | EL | — | Månad: kontrollera att andelstal kommit, är riktiga och stämmer med balansansvarigs; antal uttagspunkter mot eget register (annars AI-lista); summa per nätområde mot egna anläggningar; avräkningsresultat från balansansvarig. |
| MV-H15 | H | H kap. 9 s. 181, 184–187 | EL | — | Fakturaunderlag: godkänt eller beräknat är debiteringsgrundande. Kräver avtalet kvart används kvartsvärden (upp till 40 kalenderdagar på månadsvärden vid övergång). Rapporteras kvartsvärden utan att avtalet kräver det ska de ändå användas. Preliminärfakturering högst 8 månader. Slutfaktura inom sex veckor. |
| MV-U37 | T | U §3.6.14 s. 43–44, not 17 s. 46 | EL, ES | — | Mottagaren avgör på registreringstidpunkt (512) / senaste uppdateringstidpunkt (532) om transaktionen bär nya eller uppdaterade värden. En korrigering ska ha registreringstidpunkt SENARE än tidigare sänd för samma mätarställningstidpunkt – inte lika. Ändrade aggregerade värden ska alltid ha ny senare uppdateringstidpunkt. |
| MV-U38 | T | U §3.6.14 s. 46 (Omsändningar) | EL, ES | — | Omsändning av tidigare sända tidsserier: nytt transaktionsnr, samma period per transaktion som ursprungligen, registreringstidpunkten från tidigare sändning UPPREPAS. Systemet ska alltså ta emot transaktion med nytt transaktions-id och oförändrad registreringstidpunkt utan att skapa ny aktuell revision och utan avvisning. Omsändning av EDIFACT-FILER får bara göras efter överenskommelse. |
| MV-U39 | T | U §3.6.14 s. 44 | EL, ES | Originaltransaktion och korrigering i samma meddelande | originalet står före korrigeringen; behandla transaktioner i meddelandets ordning. |
| MV-U40 | T | U §3.6.14 s. 43, 45, 46 (scenarier) | EL, ES | Daglig rapportering: hela dygnet sänds om i egen transaktion med ny registreringstidpunkt; flera dygn i samma meddelande men ett dygn per transaktion. Månadsavräknat: bara det rättade värdet sänds; ändrad mätarställning vid månadsskifte | båda angränsande månader korrigeras i varsin transaktion; senare oförändrade månader sänds inte om. |
| MV-U41 | T/R | U §3.6.14 s. 45, Figur 23 | EL | Saknat värde vid månadsskifte: (a) ingen mätarställning i perioden | föregående mätarställning + `NULL` vid senaste månadsskifte + energi `NULL`; (b) mellanliggande mätarställning → två transaktioner (känd del; resten med NULL). Saknas värden över flera månader rapporteras varje månad efter månadsskiftet med NULL-ställningar och NULL-energi. När värden kommer: Fall 1 exakt månadsskiftesvärde → resterande energi utan statuskod; Fall 2 senare mätarställning → interpolerad ställning (E28) och energi kod 56; Fall 3 flera månader → interpolerade ställningar per månadsskifte, beräknade energier i egna transaktioner. Två register och ett saknas → NULL för båda. Systemet ska alltså klara delmånadstransaktioner, NULL-energi i månadsserie och senare korrigering med ny registreringstid. |
| MV-U42 | T, R | U §3.6.15 s. 46–47 | EL | — | Rekommendation: mätarställningar som använts vid interpolering och ligger inom leveransperioden rapporteras. Regel: ingen mätarställning får ligga utanför leveransperioden; flera mätarställningar samma dygn kan förekomma; vid samtidigt leverantörsbyte går mätarställningar före bytet bara till gammal leverantör, efter bytet bara till ny. |
| MV-U43 | T | U §3.6.10 s. 40 | EL | Mätarbyte: från lågupplöst mätare | föregående ställning, slutställning och volym i en transaktion, E88; till lågupplöst → startställning, ställning vid nästa månadsskifte och volym, E88; båda med `RFF+TN`. Mellan två högupplösta: samma transaktion bara om upplösningen är oförändrad och varken mätarställningar eller mätarnummer anges, annars egna transaktioner före/efter. Låg↔hög: olika MEDDELANDEN. PRODAT kan komma efter UTILTS (beskrivs i Handboken). |
| MV-U44 | T/R | U §3.6.13 s. 41–43 | EL | — | UTILTS efter PRODAT Z06F – se bilaga B1 §5.7. Kärnkrav på mottagaren: delperioder mitt i månad/dygn, nollvärden (inte NULL) under frånkoppling, byte E66-S↔E66-T i skilda meddelanden, `RFF+TN` mot PRODAT-ärendet bara för icke dygnsavräknade anläggningar och bara i transaktioner där en mätarställning lästs av till följd av Z06F (ingen referens när högupplösta värden sänds både före och efter ändringen; saknad eller avvikande referens ger aldrig avvisning), och att UTILTS bara går till aktuell leverantör (inte framtida). |
| MV-U45 | T | U §3.6.5 s. 36 | EL, ES | — | Kvartsvärden framräknade ur timvärde (÷4) bär timvärdets kvalitetsmärkning, ingen särskild märkning; högst 3 decimaler; summan av de fyra ska vara timvärdet. |
| MV-N17 | B | EIFS 7 kap. 3 § (s. 11) | EL, ES | Inmatningspunkt | Enskilda mätvärden senast kl. 09.00 dagen efter mätdygnet till elleverantören som tar emot inmatningen, och till berättigade parter som elanvändaren godkänt. (MV-01 nämner bara uttagspunkt) |
| MV-N18 | B | EIFS 7 kap. 5 § 3 st. (s. 12) | EL, ES | Mätvärde saknades vid ordinarie tidpunkt | Korrigerade mätvärden rapporteras **inom en vardag efter att mätvärdet är tillgängligt** till mottagare enligt 3, 4 och 7 §§ |
| MV-N19 | B | EIFS 7 kap. 5 § 5 st. (s. 12) | EL | Månadsavräknad punkt, värde saknas | Nätföretaget ska kunna rapportera senast vid nästkommande rapporteringstillfälle (bevakning: nästa femte vardag) |
| MV-N20 | B | EIFS 7 kap. 7 § 2–4 st. (s. 13) | EL | Månadsavräknad: (a) värde saknas vid registreringstidpunkten; (b) värde registrerat vid annan tid än periodslut 00.00; (c) anläggning frånkopplad | (a) senast insamlade mätvärde rapporteras med uppgift att mätvärdet saknas (UX 1g, 1j: `QTY+220:NULL`, `QTY+136:NULL`, `STS+8+46`); (b) beräknas enligt 4 kap. 2 § och märks beräknat (UX 1f, 1k: `CAV+E28`, `STS+8+56`); (c) senast kända mätarställning rapporteras; allmänt råd: energin bör bli 0 |
| MV-N21 | B | EIFS 3 kap. 5 § 2–3 st. (s. 6) | EL | Månadsmätt månadsavräknad punkt | Registrering kl. 00.00 första dagen i månaden samt när leverans övertas, påbörjas eller avslutas vid annan tidpunkt → E66 med delperiod inom månad är normalfall (UX 1e, 1f) |
| MV-N22 | B | EIFS 7 kap. 10 § (s. 14); 4 kap. 4 § (s. 7) | EL | S02 | Avser energin för de **tolv följande månaderna**; värdet per månad = registrerad energi samma period föregående år (nyansluten: beräknad). Fristen gäller även anvisad elleverantör. (EL-18 saknar tolvmånadersinnehållet; UX 4a visar 12 observationer) |
| MV-N23 | B | EIFS 9 kap. 1–4 §§ (s. 17) | EL | Preliminära andelstal (S03) | Senast **den 24:e i månaden före leveransmånaden**: förbrukning per balansansvarig (9:2), nätförluster för leverantörens försäljning till nätföretaget (9:3), totalt preliminärt andelstal i området (9:4). Hela kWh, antal uttagspunkter per andelstal för förbrukning, registreringstidpunkt |
| MV-N24 | B | EIFS 9 kap. 5–6 §§ (s. 17–18) | EL | Slutliga andelstal (E31) | Senast **sista dagen i andra månaden efter leveransmånaden**: förbrukning per balansansvarig; nätförluster |
| MV-N25 | B | EIFS 9 kap. 7 § (s. 18); 6 kap. 7 § (s. 10) | EL | Slutliga andelstal rättas | Korrigerade andelstal rapporteras omedelbart, och före beräkningen av preliminära andelstal för samma månad tolv månader senare → rättelser kan komma upp till ~11 månader efter |
| MV-N26 | B | EIFS 8 kap. 1 §, 5 §, 7 § (s. 15–16) | EL | Elleverantören levererar nätförluster | Samlat kvartsmätvärde för nätförlusterna senast kl. 09.00 dagen efter mätdygnet; ersatta värden märks "ska korrigeras"; korrigerade senast tolfte dagen efter mätdygnet (tidsserieprodukt L919Q) |
| MV-N34 | B | EIFS 7 kap. 1 § 4 st.; 2 kap. "Slutgiltiga mätvärden" (s. 5, 10) | A | Publicering till faktura | "Slutgiltiga mätvärden" = insamlade och klassificerade som slutgiltiga och **därmed godkända för slutgiltig fakturering**; "Preliminära mätvärden" = beräknade av nätföretaget och ska ersättas. Förankrar avsnitt 4.5: kvalitet 21 hålls utanför fakturaunderlag |
| MV-N50 | T | UX 1g, 1j, 1k, 1l (s. 17–29) | EL | Saknat värde vid månadsskifte | Först `QTY+220:NULL` / `QTY+136:NULL` + `STS+8+46`; senare ny transaktion för **samma period** med nyare registreringstid (`DTM+597` = tidpunkten då värdet ändrades/interpolerades) och `CAV+E28` + `STS+8+56` eller utan kvalitetskod. 1g: perioden kan vara uppdelad (godkänd del + NULL-del) i två transaktioner i samma meddelande; ersättningen gäller bara NULL-delen. 1k: första rapporten är interpolerad (E28, kod 56) och ersätts senare av avläst värde utan kvalitetskod. 1l: en sen avläsning kan ge **två** rättelsemeddelanden (två månader) |
| MV-N51 | T | UX 1g, 1j, 1k, 1l (s. 17–19, 23–29); U §3.6.14 s. 46 | A | Koppling mellan original och rättelse | Exemplen är inte konsekventa: 1g och 1k har nytt transaktions-id i rättelsen, 1j och 1l samma som originalet. Enligt U §3.6.14 ska transaktionsnumret vara nytt. Ersättning avgörs på serie, period och registreringstid, aldrig på transaktions-id; ett återanvänt transaktions-id i en rättelse med senare registreringstid avvisas inte som dubblett |
| MV-N52 | T | UX 2c, 2e (s. 37–38, 41–42) | EL, ES | Temporärt värde | `STS+8+21` per observation; ersätts av omsändning av hela transaktionen utan flaggan, med ny registreringstid |
| MV-N53 | T | UX 2d (s. 39–40) | EL | Produktion och förbrukning med **samma anläggnings-id** (efter överenskommelse; normalfallet är skilda id) | Två transaktioner som skiljs enbart av `CAV+E18` / `CAV+E17`. Mätseriens nyckel måste innehålla typ av anläggning (riktning) |

### AI- och BI-lista (AI) — tillägg

| ID | Typ | Källa | Roll | Villkor | Utfall |
|---|---|---|---|---|---|
| AI-01 | T | AI §1.1 s. 3 | EL | AI-lista mottagen | Jämförs mot egna register och ger en avvikelselista; får inte uppdatera automatiskt. Avvikelser utreds först |
| AI-02 | T | AI §1.4 s. 4; §2.2 s. 7; §3 s. 8 | EL | Filformat | Semikolonseparerad textfil, filtyp `.csv` från 2025-10-01 (tidigare `.skv`), version `Ver20140401`. Filnamn (förslag): `AI_<avs>_<mott>_<från>_<till>_<skapad CCYYMMDDHHmm>.csv`, `BI_<avs>_<mott>_<giltighetsdatum>_<skapad>.csv` |
| AI-03 | T | AI §2–2.1 s. 6–7 | EL | AI-lista tolkas | En huvudpost, sedan en eller flera detaljrader per anläggning. Period i huvudet: från och med FrånDatum till (inte med) TillDatum. Detaljradens Från/Till är giltighetsperiod och fylls bara i när datumet ligger inom huvudets period. Flera rader per anläggning vid ändring av nätområde, balansansvarig, mätarnummer, avräkningsmetod, rapporteringsfrekvens, mätmetod, produktkod eller kund-id; sorterade i datumordning (tomt Från först, tomt Till sist). En fil behöver inte täcka mer än en månad |
| AI-04 | T | AI §3.1 s. 8–9 | EL | Elhandelsföretag sänder AI-lista | Elhandelsföretaget lämnar mätarnummer, avräkningsmetod, årsförbrukning, rapporteringsfrekvens, mätmetod och produktkod tomma. Alltid: nätavräkningsområde, anläggnings-id, kodlista, balansansvarig, kundens id och namn (PRODAT-reglerna för skyddad identitet gäller) samt huvudets fält. Adress, postnummer och ort anges om de är kända. Fält som anvisningen märker som tomma lämnas tomma. Detaljradens datum enligt AI-03. Avslutande semikolon på varje detaljrad sänds alltid |
| AI-05 | T | AI §1.1 s. 3; §2 s. 6; §3.2 s. 9–10 | EL | BI-lista | Sänds bara av elnätsföretag: byte av anläggnings-id, nätområde eller nätföretag, med GiltighetsDatum; en detaljrad per anläggning. Systemet ska kunna ta emot och föreslå (inte automatiskt göra) id-bytet |
| AI-06 | T | AI §1.1 s. 3 | EL | Användning | Listan får inte ersätta PRODAT-funktioner (t.ex. inte byte av balansansvarig) |
| AI-07 | T | T §3.1 s. 20–21; Bil. A.1 s. 39 | EL | Transport av AI-lista | Vanlig e-post, inte Ediel-kuvert; TLS ska användas om möjligt (stark rekommendation). Innehåller personuppgifter |
| AI-H01 | H/R | H §4.3 s. 103, 109–111 | EL, ES | — | BI-lista (bara nätföretaget sänder) vid byte av anläggnings-id, nätområde eller nätföretag; sänds till elhandelsföretag och energitjänsteföretag; innehåller giltighetsdatum, nuvarande och nya uppgifter. AI-lista: semikolonseparerad; datum från = från och med, till = fram till; tomma datum på detaljrad = hela perioden; flera rader per anläggning vid ändring; innehåller produktkod och anläggningsadress; kund-id som i PRODAT. AI-listan "bör" kasseras efter avstämning (GDPR). |

### Godkännande och test (TEST) — tillägg

| ID | Typ | Källa | Roll | Villkor | Utfall |
|---|---|---|---|---|---|
| TEST-01 | TEST | TGT §1.1 s. 4; §2.7.1–2.7.2 s. 12–13; AGT-P §2.3 s. 6; AGT-U §2.3 s. 6 | A | Bolag ska bli godkänd Ediel-aktör för en meddelandetyp | Två steg i ordning: (1) TGT godkänd för systemkombinationen, (2) AGT godkänd för aktören. AGT kan inte startas förrän systemkombinationen är typgodkänd. Aktören ansvarar för att båda görs |
| TEST-02 | TEST | TGT §2.7.1 s. 12 | A | Systemkombination definieras | Systemkombination = applikation (APP) + EDI-system/modul (EDI) + mappningen mellan dem, per version. TGT görs av applikationsleverantören och gäller sedan **alla aktörer som använder samma systemkombination** (ett TGT för plattformen, inte ett per bolag) |
| TEST-03 | TEST | TGT §2.7.1 s. 12; §2.11 s. 19; §3.2.1 s. 26 | A | Tidigare godkänd systemkombination ändras eller uppgraderas (t.ex. ny applikationsversion) | Ny TGT för **samtliga** testfall. Varje registrerad version kräver egen godkännandekörning. "Vid uppgradering av system eller andra ändringar som påverkar informationsutbytet ska nya TGT- och AGT-tester genomföras" |
| TEST-04 | TEST | TGT §2.16 s. 21; §2.18 s. 21; §3.1.1 s. 25 | A | TGT ska köras | Applikationsleverantören använder eget **test-Ediel-id i serien 92xxx** (ansökan i förväg). Bolag med egenutvecklat system registreras separat som "intern systemleverantör" med namnet `<företagsnamn> (Systemleverantör)` och eget 92nnn-id. EDI-leverantör har inget eget id |
| TEST-05 | TEST | TGT §2.18 s. 21 | A | Aktör vill vara systemleverantör utan separat registrering | Möjligt bara om test- och produktionsmeddelanden går till/från samma adresser **och** systemet kan hålla isär dem; kräver kontakt med Ediel kundtjänst |
| TEST-06 | TEST | TGT §2.11 s. 18–19; §2.12 s. 19 | A | Testfall ska räknas | Måste vara markerat "del av slutgodkännande" vid start. Då gäller: hela testfallet klart inom **24 timmar** (annars avslutas det automatiskt som underkänt och körs om från början); meddelanden sänds inom gällande tidsgränser; **transaktions-id och motsvarande fält ska vara unika** |
| TEST-07 | TEST | TGT §2.14 s. 19–20 | A | Slutgodkännandetest | Testsystemet kontrollerar att testaktörens **CONTRL och APERAK sänds inom 30 minuter** |
| TEST-08 | TEST | TGT §2.11 s. 19 | A | Alla obligatoriska testfall slutgodkända | Systemet blir automatiskt godkänt i Edielportalen |
| TEST-09 | TEST | TGT §2.7.1 s. 12; §5.9 s. 79; §6.6 s. 112 | A | Testfall finns som ordinarie och b-variant | Ett av de två räcker. b-fallet görs när ordinarie inte kan göras, annars frivilligt |
| TEST-10 | TEST | AGT-P §2.4 s. 6, §2.9 s. 8; AGT-U §2.4 s. 6, §2.9 s. 8 | A | AGT körs | I aktörens **produktionsmiljö**, med aktörens **produktionsadresser** enligt Edielregistret. Motparten Ediel-id **91100** (SMTP `91100@ediel.se`) ska läggas upp i produktionssystemet med relevant roll (nätägare när vi testar som leverantör/ESCO) och rätt kommunikationsadress |
| TEST-11 | TEST | AGT-P §2.8 s. 7; AGT-U §2.8 s. 7 | A | Vem gör AGT | Varje nätägare, leverantör, energitjänsteföretag (och balansansvarig för UTILTS) med Edielavtal, **även aktörer som har ombud**. Ombud gör AGT bara i egen aktörsroll, inte i rollen ombud. Följd: AGT görs **per bolag och roll** i plattformen |
| TEST-12 | TEST | AGT-P §2.10–2.11 s. 9; AGT-U §2.10–2.11 s. 9; NBS-A §2.8–2.9 s. 8 | A | Ändring av teknisk information: EDIFACT-id i UNB, subadress, kommunikationsadress, ombud, system | Status sätts automatiskt till "Under test" för meddelandetypen. Ny AGT krävs, görs när det nya är produktionssatt, **inom två veckor** efter förlorat godkännande. Vid byte/uppgradering av applikation eller EDI-system: både ny TGT och ny AGT |
| TEST-13 | TEST | AGT-P §2.10 s. 9; TGT §2.22 s. 24 | A | Testsystemet får nya/ändrade testfall (ny godkännandeversion) | Systemet ställer om berörda aktörer till "Under test" för meddelandetypen; nya tester ska göras. Aviseras i Ediel Nytt. Testsystemet ska vara klart ca 3 månader före ändringsdatum (TGT §1.2 s. 6) |
| TEST-14 | TEST | AGT-P §3.4 s. 20; AGT-U §3.5 s. 20 | A | AGT klar | Portalen ändrar aktören till "Godkänd" för meddelandetypen automatiskt "efter någon timme". Status hålls **per meddelandetyp** (t.ex. PRODAT, UTILTS E66, UTILTS S02 …; AGT-U §2.9 p. 3, §2.10) |
| TEST-15 | TEST | AGT-P §2.9 s. 8; TGT §2.21 s. 23 | A | Test startas | Godkännandeversion kan behöva väljas; normalt "Gällande". En inloggad person med rollen testresurs krävs |
| TEST-16 | TEST | TGT §2.21 p. 5 s. 22; AGT-P §2.9 s. 8 | EL, ES | PRODAT-test startas | Portalen förväntar sig **krypterade** PRODAT som standard; okrypterat test är ett aktivt val (kryssruta) |
| TEST-20 | TEST | TGT §2.17 s. 21 | A | TGT | Testsystemet **sänder inte testflagga** i UNB och kontrollerar inte om testaktören har den. Allt som kommer till testsystemet räknas som test |
| TEST-21 | TEST | AGT-P §2.7 s. 7; AGT-U §2.7 s. 7 | A | AGT (produktionsmiljö) | **Inga testflaggor i testfilerna från Edielportalen.** Skyddet mot inblandning i produktionsdata är att avsändaren är 91100 och att testnätområden används. Det spelar ingen roll om aktören själv sätter testflagga. Systemet måste alltså ta emot och kvittera omärkta testmeddelanden på produktionsadressen utan att de får produktionseffekt |
| TEST-22 | R | AGT-P §2.7 s. 7; AGT-U §2.7 s. 7 | A | Bilateralt test | Enligt källan är det viktigt att parterna kommer överens om testflagga ska användas eller inte |
| TEST-23 | TEST | TGT §2.15 s. 20–21; AGT-P §2.6 s. 7 | EL, ES | PRODAT till testsystemet | Mottagarens Ediel-id `91100`, mottagarens **subadress = `PRODAT`** (kontrolleras). Avsändarens subadress = den som är registrerad i Edielregistret, annars felar testet |
| TEST-24 | TEST | AGT-U §2.6 s. 7; TGT §2.15 s. 20 | EL, ES | UTILTS till/från testsystemet | Ediel-id `91100`; **subadress används inte** |
| TEST-25 | TEST | TGT §2.15 s. 21 | EL | PRODAT i eltest | Application Reference `23-DDQ-PRODAT` (gas `27-DDQ-PRODAT`); fylls i av avsändaren och kontrolleras. (För ESCO-testerna anger TGT inget eget värde – se fråga Q13) |
| TEST-26 | TEST | TGT §2.15 s. 21; GAS | EL | Balansansvarig i testdata | Testsystemets balansansvarig är test-id `91109` om inte testdata säger annat. I Z03 från testaktören: valfri, men ska finnas som balansansvarig i aktörsregistret |
| TEST-27 | TEST | TGT §2.14 s. 20 | A | Meddelande sänds i test | **CONTRL ska alltid begäras**; testsystemet kontrollerar det. APERAK begärs alltid av testsystemet, och testaktören ska göra detsamma |
| TEST-28 | TEST | TGT §2.13 s. 19 | EL | Z01→Z02, Z03→Z04 | Ärendereferensen bestäms av avsändaren av Z01/Z03; mottagaren sparar den och använder samma i svaret. Obligatorisk i alla PRODAT. Testsystemet kontrollerar även transaktionstypen |
| TEST-30 | R | TGT §2.7.3 s. 13; AGT-P §2.5 s. 6–7, kap. 4 s. 21; AGT-U kap. 4 s. 21 | A | Portalen har inget testfall för det som ska utbytas | Svenska kraftnät rekommenderar att bilateralt test "alltid genomförs". Görs mellan aktörernas egna system utan testsystemet; båda bör ha gjort TGT och AGT först; resultat sänds inte till Svenska kraftnät |
| TEST-31 | R | AGT-P Bilaga 1 s. 22–23 | EL | Bilateralt PRODAT-test | APERAK ska alltid användas. Leverantören sänder Z01, Z03, Z08, Z09 med **samtliga dataelement ifyllda och, om möjligt, maximal fältlängd** där längden är variabel; nätägaren sänder Z02, Z04, Z05, Z06, Z10 på samma sätt. Dessutom, om möjligt, Z04 med flera räkneverk och Z04 med fler än en anläggning (om möjligt en med två mätare som två "fiktiva" anläggningar); leverantören verifierar att allt tas om hand |
| TEST-32 | R | AGT-U kap. 4 s. 21 | EL, ES | Bilateralt UTILTS-test (förslag) | Fall 1: nätägare sänder E66 (helst för överenskommen anläggning); mottagare svarar positivt CONTRL och om möjligt positivt APERAK; okänd anläggning utan överenskommelse är inte ett fel i testet. Fall 2: Z04/Z06/Z10 → CONTRL+APERAK; efter Z04 även S02 (ev. med referens till PRODAT) och E66 med referens till PRODAT → CONTRL + APERAK eller negativt UTILTS |
| TEST-40 | TEST | TGT §2.5 s. 11 | EL | — | Ingår "tillsvidare inte": Z09B (byte av balansansvarig), Z08 (avslut av avtal), Z06E (kundinformation), Z09E (dödsfall), samt **alla kancelleringar (Z03C etc.)** |
| TEST-41 | TEST | TGT §2.10 s. 18 | EL, ES | — | UTILTS-fel skapas bara när portalen är avsändare; "negativa APERAK och negativa UTILTS testas inte fullt ut" |
| TEST-42 | TEST | TGT §2.5 s. 11 | A | — | Inga volymtester; inga andra systemfunktioner än informationsutbytet |
| TEST-43 | TEST | TGT §2.9 s. 18 | A | — | Koder valideras exakt; namn och adresser bara att de inte är blanka |
| TEST-44 | TEST | följer av TGT kap. 5–6 | EL, ES | — | Inte testat alls: Z04A, Z05C, Z04C, Z15C, Z14 med delmängd av anläggningar, Z15 med B79/E37 som särskilda fall, E73, PRODAT-funktion 27, dubblett-BGM (ERC 40/103, 104), rättelse/omsändning av E66, kryptering med flera certifikat |
| TEST-48 | TEST | TD PRODAT el, flikarna för elleverantör och energitjänsteföretag | EL, ES | Systemtest ska köras | Tre förutsättningar i systemet: (1) grunddata för testanläggningar, och ett aktivt tillstånd med fast id, ska kunna läggas upp i förväg utan föregående meddelanden; (2) byggaren ska i testmiljö kunna sända avsiktligt felaktiga Z03 (startdatum i det förflutna, transaktionstyp `Z26`, utan ärendereferens, okänd balansansvarig, okänt nätområde); (3) spärren för 14 dagar ska kunna kringgås uttryckligen i test, eftersom testdata anger start "10:e/15:e i nästa månad" |
| TEST-49 | TEST | TD UTILTS el; TD PRODAT el | EL, ES | Funktionskontroll av mottagen E66 | För att kunna svara E61, E62, E10 och E49 måste mätarnummer, räkneverk, anläggning och nätområde finnas registrerade per anläggning. E66 till energitjänsteföretag kan innehålla mätarställningar. Ett Z13 kan ge två anläggningar med var sitt tillstånds-id; Z14N matchas på ärendereferensen ensam |

---

# 2. Marknadsprocesser

## 2.1 Rollmatris

| Förmåga | Elhandelsföretag | Energitjänsteföretag | Motpart |
|---|---|---|---|
| Fråga om kunden har nätavtal (Z01 → Z02) | får | — | nätföretag |
| Anmäla leveransstart/övertagande (Z03) | **måste** (EL-01) | — | nätföretag |
| Återta anmälan (Z03C) | **måste** vid ånger (EL-06) | — | nätföretag |
| Ta emot bekräftelse, avslut, strukturdata (Z04, Z05, Z06, Z10) | **måste** | — | nätföretag |
| Häva leverans (Z08H) | får | — | nätföretag |
| Anmäla balansansvar, kvartsmätning, produktion (Z09 B/F/G/D) | **måste** (EL-11–13) | — | nätföretag |
| Anmäla dödsfall (Z09E) | får; alternativ till personlig kontakt, kräver kundstatus (EL-H45) | — | nätföretag |
| Begära tillgång till mätvärden (Z13 V/VH) | bara i rollen ESCO | **måste** för tillgång (ES-01) | nätföretag |
| Ta emot tillståndsbesked (Z14, Z15) | — | **måste** | nätföretag |
| Begära avslut av rapportering (Z18) | — | **måste** när kundavtalet upphör (ES-13) | nätföretag |
| Ta emot mätvärden per anläggning (E66) | ja, för leveransperioden | ja, för tillståndsperioden | nätföretag |
| Ta emot förbrukningsprognos (S02) | ja, som ny leverantör i månadsavräknad punkt (EL-18) | — | nätföretag |
| Ta emot andelstal (S03 preliminära, E31 slutliga) | ja (MV-N23, MV-N24); övriga aggregerade serier bara efter överenskommelse | — | nätföretag |
| Ta emot avräkningsvärden (S05) | obelagt: kodlistan har ingen S05-produkt och exempel saknas; byggs inte utan överenskommelse | — | balansansvarig |
| Begära saknade mätvärden (E73) | efter överenskommelse | efter överenskommelse | nätföretag |
| Kvittera med CONTRL/APERAK/UTILTS-ERR | **måste** | **måste** | alla |
| AI-lista | får sända (sex fält lämnas tomma) och ta emot (AI-01–07) | — | nätföretag |
| BI-lista (byte av anläggnings-id, nätområde eller nätföretag) | tar emot | tar emot (ES-H10) | nätföretag |

**Ombud.** Ett bolag kan låta ett ombud sköta trafiken: ombudets Ediel-id står i UNB och bolagets i NAD (ID-03). Ett bolag i plattformen kan också själv vara ombud för ett annat bolag; då är relationen en uttrycklig post med giltighetstid, aldrig en slutsats av att två bolag delar adress (designbeslut).

**Ett bolag med båda rollerna** har ett Ediel-id. Rollen avgörs per meddelande av Application Reference. Leverans och tillstånd är skilda rättighetsgrunder för samma anläggning.

## 2.2 Leverantörsbyte och leveransstart (elhandelsföretag)

**Start:** avtal om elleverans är ingått. **Förutsättningar:** inget pågående avtalstvist (EL-02); kundens identitet, anläggnings-id, områdes-id och balansansvarig är kända; bolaget är godkänd Ediel-aktör i rollen; nätföretagets Ediel-id, adress och certifikat finns.

```mermaid
sequenceDiagram
  participant EL as Elhandelsföretag (ny)
  participant N as Nätföretag
  participant G as Befintlig leverantör
  opt Kontroll av nätavtal
    EL->>N: Z01 L/LK
    N-->>EL: CONTRL
    N-->>EL: Z02 eller negativt APERAK (30 min)
  end
  EL->>N: Z03 L/LK (krypterat)
  N-->>EL: CONTRL (3 min, senast 30)
  N-->>EL: APERAK per anläggning (30 min)
  N-->>EL: Z04 L/LK (senast tredje dagen)
  EL-->>N: CONTRL + APERAK
  N->>G: Z05 L (inom 3 kalenderdagar)
  N-->>EL: UTILTS S02 (prognos), därefter E66 löpande
```

| Steg | Tid | Källa |
|---|---|---|
| Z03L | 14 månader till 14 dagar före start | EL-04 |
| Z03LK | 14 månader före till inflyttsdagen | EL-05 |
| CONTRL / APERAK | 3 respektive 30 min | ACK-01, ACK-04 |
| Z04 | senast tredje dagen efter fullständig anmälan | EL-08 |
| S02 | tre kalenderdagar före övertagande / fyra vardagar efter påbörjande | EL-18 |

**Referenser som binds ihop**

| Referens | Var | Koppling |
|---|---|---|
| UNB-referens | kuvert | CONTRL (UCI) |
| BGM-id (fält 203) | PRODAT | APERAK (`RFF+ACW`) |
| Ärendereferens (fält 226, `RFF+LI`) | Z03 → Z04 | samma värde i svaret; återges i APERAK |
| Anläggnings-id + områdes-id | LIN, `RFF+Z05` | ska vara desamma i Z04 |
| Kund-id | `NAD+UD` | internt till kund och avtal |
| Avtalsreferens (fält 261, `RFF+ANJ`) | Z01, Z03 | internt till avtalet |
| PRODAT-ärende i UTILTS | `RFF+TN` | första E66 efter bytet |

**Tillstånd för ärendet**

| Från | Händelse | Till |
|---|---|---|
| utkast | sändfönster öppet, förutsättningar uppfyllda, köad | sänd |
| sänd | CONTRL `1` | mottagen |
| sänd | CONTRL `4` | syntaxfel → rättas, hela meddelandet sänds om (ACK-12) |
| sänd | inget CONTRL på 30 min | larm; kontakt inom tre vardagar (GOV-05) |
| mottagen | APERAK 100 | godkänd anmälan |
| godkänd (Z03LK) | nätföretaget meddelar per e-post att ärendet bevakas | bevakas: inget Z04 väntas inom tre dagar; avvisning kan komma per e-post och registreras då manuellt (EL-H11) |
| mottagen | APERAK 40/41/42 | avvisad → rättat ärende får nytt BGM-id (ACK-11) |
| mottagen eller godkänd | Z04 med samma ärendereferens | bekräftad (EL-16) |
| godkänd, inte bevakad | inget Z04 efter tre dagar | larm; nätföretaget kontaktas (EL-H20) |
| bekräftad | startdatum inträffar | leverans aktiv |
| godkänd eller bekräftad | Z03C sänt och Z04C mottaget | återtagen |
| bekräftad | Z04C mottaget utan eget Z03C, även efter startdatum (kunden flyttade aldrig in) | återtagen; leveransen startar aldrig (EL-H05) |
| återtagen | nytt Z04 med samma ärendereferens som det ursprungliga Z03 | bekräftad igen, med det nya datumet (EL-H04, EL-H09) |
| aktiv | Z05 L/LK mottaget, slutdatum inträffar | leverans avslutad |
| avslutad (väntande) | Z05C mottaget | aktiv igen |

**Ändring och återkallelse.** Ett sänt meddelande ändras aldrig på plats. Ändring är alltid återtagande följt av nytt meddelande (H §4.1 s. 69–71; fråga Q4 är besvarad).

| Vad ändras | Vem | Meddelanden | Ärendereferens |
|---|---|---|---|
| Startdatum eller kund i egen anmälan | elhandelsföretaget | Z03C, därefter nytt Z03 | Z03C: samma som originalet. Nytt Z03: ny (EL-H03) |
| Bekräftad start, t.ex. ändrat inflyttsdatum | nätföretaget | Z04C, därefter nytt Z04LK | båda: samma som det ursprungliga Z03 (EL-H04) |
| Slutdatum | nätföretaget | Z05C, därefter nytt Z05 | Z05C: samma som det återtagna Z05. Nytt Z05: ny (EL-H07) |
| Fel balansansvarig i obekräftat Z03 | elhandelsföretaget | Z03C, därefter nytt Z03 | som första raden (EL-H37) |
| Ändrat behov av kvartsmätning | elhandelsföretaget | Z09F eller Z09G, inget återtagande | egen |

Fristen för återtagande står i EL-06. Z08, Z09, Z06 och Z10 kan inte återtas (EL-H30, EL-H32). Återtagande och original ska behandlas i rätt ordning (GOV-14). Efter Z04C väntas inga mätvärden; efter Z05 väntas slutmätvärden (EL-H06).

**Omförsök.** Tekniskt omförsök av samma fil är tillåtet bara när filen inte kom fram (ACK-12). Systemet ska därför skilja "ingen kvittens och transporten misslyckades" (sänd samma fil igen; att UNB-referensen behålls är ett designbeslut, källan föreskriver det inte) från "kvittens saknas trots levererad fil" (larm, ingen omsändning).

## 2.3 Leveransavslut och löpande ändringar (elhandelsföretag)

| Händelse | Meddelande | Riktning | Frist | Effekt i systemet |
|---|---|---|---|---|
| Annan leverantör tar över | Z05L | in | 3 kalenderdagar (EL-09) | leveransen får slutdatum |
| Kunden flyttar ut | Z05LK | in | så fort känt (H) | slutdatum; ev. kundstatus dödsfall |
| Avslut återtas | Z05C | in | efter återtaget övertagande: senast dagen före den dag leveransstart skulle ha skett (EIFS 11 kap. 10 §). I övriga fall, t.ex. ändrat utflyttsdatum: snarast, bör komma före slutdatum (H) | slutdatum tas bort; nytt Z05 med ny referens kan följa (EL-H07) |
| Bolaget häver avtalet | Z08H → Z05L | ut → in | senast hävningsdagen, aldrig retroaktivt; svar inom 3 dagar | slutdatum; samma ärendereferens; kan inte återtas (EL-15) |
| Anvisad leverans | Z04A | in | inom 3 kalenderdagar efter att nätföretaget fått kännedom om uttaget (EIFS 11 kap. 12 §) | ny leverans skapas utan egen anmälan; tas alltid emot. Bara nätföretaget kan återta (EL-H26). Anvisningens krav på bilateral överenskommelse (EL-31) får inte stoppa mottagningen (fråga Q24) |
| Mottagningsplikt | Z04D | in | 3 kalenderdagar; kan komma före leveransstart, och oombett efter eget Z03 på uttagspunkten (EL-H27, EL-N16) | ny mottagning av produktion; bär referens till uttagspunkten (`RFF+Z07`) |
| Struktur ändras med avläsning | Z06F | in | 10 dagar; 40 kalenderdagar vid mätmetodbyte | uppdatera; UTILTS följer (EL-25, EL-H42). Kan komma oanmält när kunden själv begärt ändringen (EL-N13) |
| Struktur ändras utan avläsning | Z06G | in | 10 dagar | uppdatera |
| Mätarbyte | Z10M | in | 10 vardagar | ny mätare, giltig kl 00.00 bytesdagen; två avläsningar följer (EL-24) |
| Dödsfall | Z06E in / Z09E ut | båda | så fort känt | kundstatus; manuell handläggning |
| Byte av balansansvarig | Z09B | ut | en månad före; bara första dagen i en månad | ett per anläggning; kvitteras bara med APERAK (EL-H36) |
| Kvartsmätning önskas / upphör | Z09F / Z09G | ut | senast avtalsdagen; aldrig retroaktivt datum | Z09F sänds även om anläggningen redan kvartsmäts. Svar inom 40 kalenderdagar: Z06F, Z10 eller bara APERAK (EL-12, EL-H40) |
| Produktionsavtal börjar / upphör | Z09D | ut | start: senast avtalsdagen. Slut: tidigast tio dagar före, senast samma dag | start **eller** slut, aldrig båda (fel 109). Ingen start-Z09D om leveransen sökts med Z03 (EL-H29) |

Z06 och Z10 kan komma för en leverans som ännu inte börjat (P §2.2 fält 210). Systemet ska därför ta emot strukturändringar på bekräftade men inte startade ärenden.

## 2.4 Tillgång till mätvärden (energitjänsteföretag)

**Start:** avtal med elanvändaren om en energitjänst. **Förutsättningar:** godkänd Ediel-aktör i rollen (ID-08); avtal med nätföretaget (ES-03); rättslig grund för behandlingen när kunden är fysisk person (ES-01, ES-02).

```mermaid
sequenceDiagram
  participant ES as Energitjänsteföretag
  participant N as Nätföretag
  participant K as Elanvändare
  ES->>N: Z13 V eller VH (ärendereferens R1)
  N-->>ES: CONTRL, APERAK
  N->>K: begäran visas på Mina sidor
  alt Kunden godkänner (helt eller delvis) inom tre veckor
    K->>N: godkänner anläggningar
    N-->>ES: Z14 V/VH, en LIN per godkänd anläggning, R1, tillståndets id
    ES-->>N: CONTRL, APERAK
    N-->>ES: UTILTS E66 (rollkod DGI) inom en kalendervecka
  else Kunden nekar aktivt
    N-->>ES: Z14N, status A13, R1
  else Inget svar på tre veckor
    N-->>ES: Z14N, status A76, R1
  end
  opt Avslut
    ES->>N: Z18 (tillståndets id)
    N-->>ES: Z15 B80
  end
```

**Hur ett tillstånd uppstår, ändras och upphör**

| Skede | Händelse | Systemets beslut | Källa |
|---|---|---|---|
| Uppstår | Z14 V/VH med status A74 | Ett tillstånd per anläggning skapas: id från `RFF+Z09`, giltigt från `DTM+90`, till `DTM+91` eller tills vidare, typ V eller VH, upplösning från `DTM+354` | ES-08 |
| Uppstår delvis | Z14 med färre anläggningar än kunden har | Bara de listade får tillstånd; inget antas om övriga | ES-07 |
| Uppstår inte | Z14N A13 / A76 | Begäran avslutas som nekad; ny begäran är möjlig först när 21 dagar gått från den ursprungliga Z13 | ES-09, ES-14 |
| Godkänt för sent | Z14 V/VH vars tidsstämpel för godkännandet (`DTM+693`) ligger mer än tre veckor efter Z13 | Inget tillstånd skapas automatiskt: utan godkännande inom tre veckor är tillståndet ogiltigt och ny begäran krävs. Prövningen görs på godkännandets tidsstämpel, inte på ankomsttiden. Meddelandet går till handläggning (designbeslut D11) | EIFS 12 kap. 10 §; fråga Q9 |
| Startdatum senare än begärt | Z14 `DTM+90` > Z13 | Z14 gäller | H §11.3.3 |
| Ändras | — | Ett tillstånd ändras inte. Annan upplösning, period eller fler anläggningar kräver ny Z13 | H §11.3.6 |
| Upphör på egen begäran | Z18 → Z15 (orsak B80 eller B79, se ES-13) | Slut = `DTM+164` i Z15; Z15 bär samma ärendereferens som Z18 | ES-13, ES-24 |
| Upphör genom kunden | Z15 B79 | Slut = `DTM+164` | ES-13 |
| Upphör genom utflytt | Z15 E37 | Slut = `DTM+164` | ES-12 |
| Upphör av tid | slutdatum passerat (B78) | Tillståndet stängs | P §2.6 |
| Återuppstår | Z15C | Avslutet tas bort | ES-13 |

**Beslutstabell: får ett mätvärde tas emot, lagras, visas, användas?**

Rollen i meddelandet avgör vilken rätt som prövas. Period = mätvärdets leveransperiod.

| # | Roll i E66 | Läge | Ta emot (kvittens) | Lagra | Visa och använda | Härledning |
|---|---|---|---|---|---|---|
| 1 | DDQ | Perioden ligger inom en egen leveransperiod | positivt APERAK | ja | ja, i bolaget, som elhandelsföretag | EIFS 7 kap. 3–4 §, 7 § |
| 2 | DDQ | Anläggningen okänd för bolaget | UTILTS-ERR E10 | nej | nej | U Bil. 2 |
| 3 | DDQ | Anläggningen känd, perioden före leveransstart eller efter slut | UTILTS-ERR E50 | nej | nej | U Bil. 2 |
| 4 | DGI | Perioden inom aktivt tillstånd för anläggningen | positivt APERAK | ja | ja, för tillståndets syfte | EIFS 12 kap. 9 § |
| 5 | DGI | Inget tillstånd, eller perioden före `DTM+90` / efter slut | UTILTS-ERR E50 (E10 om anläggningen är okänd) | nej | nej | U Bil. 2; EIFS 12 kap. 9 § |
| 6 | DGI | Historiska värden, tillstånd av typ VH som täcker perioden | positivt APERAK | ja | ja | ES-04, ES-08 |
| 7 | DGI | Historiska värden, bara tillstånd av typ V med senare start | UTILTS-ERR E50 | nej | nej | tillståndets period styr |
| 8 | DGI | Tillståndet har upphört; värdet gäller tid **inom** tillståndsperioden (sen rapport eller rättelse) | positivt APERAK | ja | fråga Q5 | U §3.6.6; ES-11 |
| 9 | DGI | Tillståndet har upphört; värdet gäller tid **efter** slut | UTILTS-ERR E50 | nej | nej | ES-11 |
| 10 | DDQ och DGI | Samma anläggning, bolaget har båda rollerna | prövas var för sig | två skilda serier | var för sig | ID-02 |

**Historiska mätvärden.** Ett elhandelsföretag får värden för sin leveransperiod; UTILTS sänds bara till aktuell leverantör, inte till en framtida (U §3.6.13). Vill bolaget ha förbrukningshistorik före leveransstart finns ingen väg i rollen elhandelsföretag i de lästa källorna; vägen är ett tillstånd som berättigad part (Z13VH), vilket kräver rollen energitjänsteföretag (fråga Q6). Ett tillstånd ska omfatta värden från minst de tre föregående åren eller från nätavtalets start (EIFS 12 kap. 9 §), och Z13VH får gå högst tre år tillbaka (ES-04).

**Elproducentens utsedda företag.** En elproducent kan utse ett företag som får producentens mätvärden via Ediel (EIFS 7 kap. 12 §, ES-N32). Det är ett annat spår än elanvändarens tillstånd: inget godkännandeflöde och ingen treveckorsfrist anges, och de lästa anvisningarna pekar inte ut någon egen meddelandeform (fråga Q20).

**Fortsatt användning efter upphört tillstånd.** Källorna reglerar att rapporteringen upphör (ES-11), inte hur länge redan mottagna värden får behållas. Det följer av syftet som angavs i Z13 (fält 323) och av dataskyddsreglerna, inte av Ediel-reglerna. Designbeslut: varje lagrat värde bär tillståndets id och syfte, och åtkomst efter upphörande styrs av en gallringsregel per syfte som bolaget fastställer (fråga Q5).

## 2.5 Rapportering av mätvärden

| Punkt | Till elhandelsföretag | Till energitjänsteföretag |
|---|---|---|
| Meddelande | E66, `23-DDQ-E66-T` eller `-S`, anledning `E88` | E66, `23-DGI-E66-T` eller `-S`, anledning `E23` |
| Kvartsmätt, dygnsavräknad | senast kl 09.00 dagen efter (MV-01) | samma (ES-16) |
| Månadsavräknad | femte vardagen i månaden efter (MV-03) | på begäran, senast vid nätföretagets debitering (EIFS 7 kap. 8 §) |
| Kvartsmätt, månadsavräknad | kvartsvärden månadsvis i en transaktion, upp till 2 880 värden, `-T` (UTL-N45) | på begäran (ES-N27) |
| Preliminära värden | märkta (kvalitet `21`); slutliga senast dag 12 (MV-02) | samma |
| Rättelser | tas emot enligt MV-06–MV-09 | samma |
| Uteblivna värden | bevakas; månadsvärden efterfrågas tidigast efter fem vardagar och NULL-rapporterade tidigast efter nästa månadsskifte (MV-H07); E73 bara efter överenskommelse | bevakas; uteblivna värden kan bero på att nätavtalet upphört (ES-N30) |

**Bevakning (designbeslut):** systemet räknar för varje aktiv leverans och varje aktivt tillstånd fram väntade perioder och larmar när fristen passerat, samt när temporära värden inte ersatts dag 12.

---

# 3. Meddelandespecifikation

## 3.1 Nivåer av "klart"

| Nivå | Vad som är uppnått | Bevis |
|---|---|---|
| 1 Transport mottagen | Mailet har nått servern; råfilen är lagrad | mottagningstid, hash |
| 2 Syntax godkänd | Filen är korrekt EDIFACT | CONTRL kod `1` |
| 3 Anvisning och funktion godkänd | Innehållet är godkänt och lagrat | positivt APERAK per anläggning eller transaktion |
| 4 Marknadsprocess fullföljd | Motparten har gett affärssvar | Z04, Z05, Z14, Z15; eller första E66 |

Ett positivt CONTRL säger ingenting om innehållet. Ett positivt APERAK säger inte att bytet är genomfört.

## 3.2 Kuvert (alla meddelanden)

```
UNA:+.? '
UNB+UNOC:3+<avs>:ZZ[:<subadress>]+<mott>:ZZ[:<subadress>]+<YYMMDD>:<HHmm>+<ref ≤14>++<Application Reference>++1[++1]'
UNH+<ref ≤14>+<typ>'
…
UNT+<antal segment inkl. UNH och UNT>+<samma ref>'
UNZ+<antal meddelanden>+<samma ref som UNB>'
```

`++1` efter Application Reference är begäran om CONTRL (0031); avslutande `++1` är testflaggan (0035). Filen sänds utan radbrytningar (TR-01); exemplen nedan är radbrutna för läsbarhet. Subadress används bara för PRODAT och dess kvittenser, parallellt med Application Reference, och speglas i svaret (ENV-14, ENV-15). Mot Edielportalens testsystem är mottagarens subadress `PRODAT` (TEST-23).

**Vad som stoppar vad**

| Fel | Omfattning | Svar | Giltiga syskon |
|---|---|---|---|
| Syntaxfel var som helst i filen (ENV-06–10) | hela överföringen | CONTRL `4` | stoppas |
| PRODAT: huvud oläsligt eller löpnummer fel | meddelandet | APERAK funktion `27` | övriga meddelanden i kuvertet fortsätter |
| PRODAT: fel på en anläggning | anläggningen | APERAK ERC 40/41/42 för den | fortsätter, får ERC 100 |
| UTILTS: fel i huvudet | meddelandet | negativt APERAK `313` | stoppas |
| UTILTS: anvisningsfel i transaktion | transaktionen | negativt APERAK | fortsätter |
| UTILTS: funktionsfel i transaktion | transaktionen | UTILTS-ERR | fortsätter |
| Okänd anläggning, okänt ärende eller okänd kund i ett entydigt bundet meddelande | anläggningen eller transaktionen | PRODAT: APERAK ERC 40/105 eller ERC 42 med fältnummer. UTILTS: UTILTS-ERR. Aldrig tystnad (ACK-T30, ACK-T33) | fortsätter |
| Bolag eller roll kan inte fastställas | hela överföringen | PRODAT: negativt APERAK (applikationsfel) och handläggning. UTILTS och kvittenser: CONTRL enligt D2, hålls (ID-05) | stoppas |

## 3.3 CONTRL

```
UNB+UNOC:3+22222:ZZ+11111:ZZ+261203:1005+C0000000000001++23-DDQ-PRODAT'
UNH+1+CONTRL:2:2:UN:EDIEL2'
UCI+A0000000000001+11111:ZZ+22222:ZZ+1'
UNT+3+1'
UNZ+1+C0000000000001'
```

UCI: originalets UNB-referens, originalets avsändare, originalets mottagare, `1` godkänt eller `4` avvisat. Matchning av mottaget CONTRL: UCI-referens + omvända parter + bolag + miljö. Har originalet subadresser byter de plats tillsammans med parterna, och UCI återger originalets UNB-fält med kvalificerare och subadress (ENV-15). Är originalets referens längre än 14 tecken återges de 14 första (ENV-20). Mottagna CONTRL får vara kodade enligt UNOB eller UNOC (ENV-22).

## 3.4 PRODAT

### Uppbyggnad

| Ordning | Segment | Antal | Innehåll |
|---|---|---|---|
| 1 | BGM | 1 | funktion (Z01–Z18), meddelande-id ≤ 35, `9` original / `5` ersättning, `AB` begär APERAK |
| 2 | DTM+137 | 1 | meddelandedatum, format 203 |
| 3 | DTM+ZZZ | 1 | tidzon `1:805` |
| 4 | FTX+AAI | 0–1 | fritext, avråds |
| 5 | NAD+FR, [RFF+XA], NAD+DO | 2 | juridisk avsändare och mottagare, `:160:SVK`, landskod |
| 6 | **SG8** LIN | 1–999 | löpnummer från 1; anläggnings-id ≤ 25 med `9` eller `89`; register `+1:<n>` i Z04/Z06/Z10 |
| 7 | DTM | 0–5 | se tabell |
| 8 | FTX+ACB | 0–1 | fritext |
| 9 | SG12 QTY+31 | 0–1 | årsenergi, hela kWh |
| 10 | SG14 CCI/CAV | 0–18 | kodade egenskaper |
| 11 | SG16 RFF | 0–10 | referenser |
| 12 | SG17 NAD | 0–4 | UD, IT, IV, Z02 |

Källa: P §2.5–2.6. All tid i PRODAT är normaltid (P §2.6, DTM+ZZZ).

| DTM | Fält | Betydelse | | CCI | Fält | Värden |
|---|---|---|---|---|---|---|
| 92 | 210 | avtal start | | Z13 | 223 | Z22 L · Z23 LK · Z24 C · Z25 H · Z26 A · Z27 B · Z70 D · Z96 N · E34 E · E64 F · E32 G · E58 M · S17 V · S18 VH |
| 93 | 211 | avtal slut | | Z04 | 217 | Z01 profil · Z02 tim (sänds inte på el, avvisas inte) · Z03 nätägaren avgör · Z04 kvart |
| 157 | 216 | giltig från | | Z12 | 222 | D · W · M · Q · Y |
| 90 / 91 | 302 / 321 | rapport start / slut | | Z14 | 242 / 506 | produktkod i första fria positionen (`CAV+:::L917`) / energiprodukt i andra (`CAV+::::8716867000030`) |
| 354 | 508 | tidslängd `15:806`, `60:806`, `1:802`, `1:801`; dagar (804) efter överenskommelse | | Z15 | 254 | Z31 månad · Z32 dygn |
| 693 | 326 | tillståndets tidsstämpel | | Z22 | 513 | E17 · E18 · E19 |
| 164 | 327 | tjänsten upphör | | Z23 | 322 | A74 · A75 · A76 · A13 |
| 51 | 212 | första avläsning | | Z24 | 323 | B71–B76 |
| 329 | 249 | födelsedatum (format 102) | | Z25 | 324 | B77–B80 · E37 |

| RFF | Fält | Betydelse |
|---|---|---|
| LI | 226 | ärendereferens (alltid) |
| Z05 | 260 | nätområde (alla utom Z13, Z14N) |
| ANJ | 261 | avtals-/fullmaktsreferens (Z01, Z03, Z13) |
| MG / Z02 | 224 / 225 | mätarnummer / gammalt |
| Z09 | 325 | tillståndets id (Z14, Z15, Z18) |
| Z07 | 319 | knuten förbrukningsanläggning (Z04D) |
| VC | 308 | leverantörens avtalsnummer |
| XA | 315 | avsändarens organisationsnummer (i huvudet, bara Z03) |

Övriga CCI-koder: Z02 konstant (214), Z03 gammal konstant (215), Z05 antal siffror (218), Z06 antal siffror gammal mätare (219), Z07 installationsstatus (306: Z11 stängd, Z12 aktiv), Z08 tariff (307), Z09 prioritet (220: P, A), Z16 räkneverkskod (259), Z17 kundstatus (310: Z41 dödsfall). Ordningen inom CCI-, RFF- och NAD-grupperna är inte fast, och tolken får inte bero på den (bilaga B4 §5.2–5.3).

`NAD+UD+<kund-id>:<SE1|SE2|1>:260++<namn>[:<namn 2>]+<gata>[:<box>:<c/o>]+<ort>++<postnr>+<land>'`. Kund-id: personnummer 12 siffror (`SE2`), organisationsnummer 10 (`SE1`), födelsedatum 8 (`1`), eller nätägarens kundnummer (agentur `89`, ingen kvalificerare). Checksiffran kontrolleras på personnummer och organisationsnummer (EL-30). Namn- och adressfält är 35 tecken; företagsnamn över 35 fortsätter i andra fältet; första adressfältet får inte vara tomt när ett senare är ifyllt (P Bilaga 3). Tecken utanför ISO 8859-1 konverteras före sändning enligt T §6.1.1 (rekommendation).

Den fullständiga matrisen över obligatoriska (R), villkorade (D) och frivilliga (O) fält per typ — 74 numrerade fält och tre grupprader × 13 typer — finns i P §2.2 och PX och ska läsas in som data. Den är återgiven i bilaga B4 §5.1 med villkoret för varje D. Minsta giltiga meddelande per typ står i B4 §5.7 och kontrollerna i anvisningens Bilaga 4 rad för rad i B4 §5.5. R/D/O läses ur PX och noteringarna ur P, eftersom PX har fem föråldrade noteringar (B4 §5.14). Tolkningsreglerna står i ACK-19, ACK-34 och ACK-36.

### Exempel A — giltigt Z03L (bolag A, elhandelsföretag, test)

Syntetiskt; uppbyggt efter P Bilaga 5 (s. 128).

```
UNA:+.? '
UNB+UNOC:3+11111:ZZ+22222:ZZ+261203:1000+A0000000000001++23-DDQ-PRODAT++1++1'
UNH+1+PRODAT:D:97A:UN:E2SE6A'
BGM+Z03+A-Z03-000001+9+AB'
DTM+137:202612031000:203'
DTM+ZZZ:1:805'
NAD+FR+11111:160:SVK+++++++SE'
NAD+DO+22222:160:SVK+++++++SE'
LIN+1++735999000000000013:::9'
DTM+92:202612310000:203'
CCI++Z13'
CAV+Z22'
CCI++Z04'
CAV+Z03'
RFF+LI:A-CASE-0001'
RFF+Z05:TES'
RFF+ANJ:A-AVTAL-77'
NAD+UD+5560000001:SE1:260++TESTBOLAGET AB+TESTGATAN 1+TESTSTAD++11122+SE'
NAD+Z02+33333:160:SVK'
UNT+18+1'
UNZ+1+A0000000000001'
```

Förväntat: CONTRL `1` med `UCI+A0000000000001+11111:ZZ+22222:ZZ+1` (ACK-02); positivt APERAK med `RFF+ACW:A-Z03-000001`, `ERC+100::260`, `FTX+AAO+++OK`, `RFF+Z07:735999000000000013`, `RFF+LI:A-CASE-0001` (ACK-08); därefter Z04 med `RFF+LI:A-CASE-0001` senast tredje dagen (EL-08).

### Exempel B — två anläggningar, en felaktig

Mottaget Z04 till bolag A med `LIN+1` (anläggning …0013, komplett) och `LIN+2` (anläggning …0020, nätområde saknas). Systemet svarar:

```
UNH+1+APERAK:D:96A:UN:E2SE6A'
BGM+++34'
DTM+137:202612031012:203'
RFF+ACW:N-Z04-555'
NAD+FR+11111:160:SVK+++++++SE'
NAD+DO+22222:160:SVK+++++++SE'
ERC+100::260'
FTX+AAO+++OK'
RFF+Z07:735999000000000013'
RFF+LI:A-CASE-0001'
ERC+41::260'
FTX+AAO++260::260+Nätområdesid saknas'
RFF+Z07:735999000000000020'
RFF+LI:A-CASE-0002'
UNT+15+1'
```

Förankring: en felaktig anläggning avvisas och övriga godkänns (ACK-06); funktion `34` eftersom minst en anläggning kunde läsas in (P §3.5); kod 41 med fältnummer 260 och fast text (P §3.3, §3.6). Effekt: ärende 0001 blir bekräftat; ärende 0002 ligger kvar som godkänd anmälan utan bekräftelse och väntar på ett nytt Z04.

### Exempel C — rättelse efter negativt APERAK

Bolag A får `ERC+42` med `FTX+AAO++227::260+Felaktigt Kund-id 5560000009` på sitt Z03. Rätt åtgärd: nytt Z03 med **nytt** BGM-id (`A-Z03-000002`), rättat kund-id, samma eller ny ärendereferens (ACK-11). Det första ärendet avslutas som avvisat. Fel åtgärd: samma BGM-id igen, vilket ger ERC 40 / FTX 103 (ACK-09).

### Exempel D — omförsök

1. Transporten misslyckas (inget mail lämnade servern): samma fil sänds igen med samma UNB-referens och BGM-id (ACK-12; att referensen behålls är ett designbeslut).
2. Filen kom fram men vår mottagning av CONTRL missades och samma fil sänds igen: mottagaren svarar CONTRL `4` på dubbletten (ENV-10). Systemet ska då inte ändra ärendets status till syntaxfel; det första utskicket gäller. Designbeslut: ett negativt CONTRL på en överföring som redan har ett positivt CONTRL registreras som dubblettsvar och larmas inte som fel.

## 3.5 APERAK på PRODAT

Se ACK-06–ACK-11 och exempel B. Mottaget APERAK matchas: `RFF+ACW` → eget utgående PRODAT inom bolag och miljö → per `RFF+LI` (och `RFF+Z07`) → ärende. Okänd ACW, eller parter som inte är de omvända, ger manuell handläggning. Ett PRODAT kan kvitteras med flera APERAK, till exempel ett per anläggning (ACK-25), och samma anläggning kan bära flera ERC-grupper (ACK-29); matchningen ska klara båda. Ett APERAK med annan BGM-funktion än 27 och 34 ger inte negativt CONTRL utan handläggning (ACK-31). Negativt APERAK larmas alltid (ACK-21). Fullständig segmenttabell: bilaga B4 §5.4.

## 3.6 UTILTS E66

| Ordning | Segment | Fält | Krav E66 | Not |
|---|---|---|---|---|
| | BGM | 202, 203, 204, 313 | R | `E66::260`, dokument-id, `9`, `AB` |
| | DTM+137 / DTM+735 | 205 / 206 | R | meddelandedatum; `?+0100:406` |
| | MKS | 501, 502 | R | `23`, skede `E02` |
| | NAD+MS / NAD+MR / NAD+roll | 207, 208, 509 | R | juridiska parter; mottagarens roll |
| SG5 | IDE+24 | 505 | R | transaktions-id |
| | LOC+172 | 209 | D | anläggning (inte för reglerobjekt) |
| | LOC+239 | 260a | D | nätområde |
| | LIN | 506 | R | `8716867000030:::9` |
| | DTM+324 | 245 | D | period, format 719; när fler än en observation |
| | DTM+597 | 512 | R | registreringstidpunkt (S02, S03 och E31 har i stället `DTM+368`, senaste uppdateringstidpunkt) |
| | DTM+354 | 508 | D | upplösning; när energi sänds |
| | STS+7 | 223 | R | anledning |
| | MEA+AAZ | 264 | R | enhet: `KWH` aktiv energi, `K3` reaktiv, `KWT` effekt |
| SG6 | RFF+TN | 226 | D | PRODAT-ärende eller `P` |
| SG7 | CCI+++E12 / CAV | 513 | R | `E17` förbrukning, `E18` produktion |
| SG8 | SEQ | 514 | R | löpnummer från 1 |
| | RFF+AES / RFF+MG | 527 / 224 | D | register och mätare; vid mätarställning. Mätarnumret (`MG` eller `SE`) anges en gång per register |
| SG11 | QTY+220 / QTY+136 | 517 / 516 | D | mätarställning (`NULL` om saknas) / energi |
| | DTM+597 | 530a | D | tidpunkt för mätarställning |
| | STS+8 | 520 | D | kvalitet; bara när sämre än godkänt, t.ex. `STS+8+56` |
| SG12 | CCI+++E22 / CAV | 309 | D | mätaravläsare: `E26` kund, `E27` nätägare, `E28` beräknat |

Källa: U §3.7.2 (fälttabell), UX exempel 1 och 2a. Fullständiga fälttabeller för alla UTILTS-typer, segmentbeskrivningen §3.9 och kontrollerna i Bilaga 1 och 2 står i bilaga B1 §5.2–5.9. Segmentordningen varierar mellan de officiella exemplen (DTM, NAD, RFF, mätarställningar före eller efter energivärdena), och tolken får inte bero på den (UTL-N41).

| Hantering | Regel | Källa |
|---|---|---|
| Tid | Normaltid; lagras som UTC = angiven tid − 1 h; visas i aktuell tid | UTL-01, GOV-03 |
| Upplösning | `15:806` kvart, `60:806` tim (efter överenskommelse), `1:802` månad | U Bil. 1 |
| Enhet | per produkt, se UTL-07 | U Bil. 1 |
| Period och antal | kvart: normalt 96 värden och ett dygn per transaktion; kortare vid mätarbyte; längre för månadsavräknad kvartsmätt punkt. Månad: en observation även för delperiod | UTL-U25, UTL-N44–N46 |
| Mätarställningar | lagras per register, skilt från energiserien; slutställning lägre än startställning är inget fel | UTL-U19, UTL-N43 |
| Decimaler | kvart 0–3; månadsavräknat 0 | UTL-06 |
| Tecken | enskilda energivärden alltid positiva | U §3.6.3 |
| Kvalitet | UTL-11 | U §3.6.9 |
| Rättelse | MV-06–MV-09 | U §3.6.14 |

### Exempel E — giltigt dygn kvartsvärden till bolag B som ESCO

```
UNB+UNOC:3+22222:ZZ+44444:ZZ+261203:0705+N0000000000101++23-DGI-E66-T++1++1'
UNH+1+UTILTS:D:02B:UN:E5SE5A'
BGM+E66::260+N-E66-9001+9+AB'
DTM+137:202612030705:203'
DTM+735:?+0100:406'
MKS+23+E02::260'
NAD+MS+22222:SVK:260'
NAD+MR+44444:SVK:260'
NAD+DGI'
IDE+24+N-TX-0001'
LOC+172+735999000000000037::9'
LOC+239+TES:SVK:260'
LIN+++8716867000030:::9'
DTM+324:202612020000202612030000:719'
DTM+597:202612030000:203'
DTM+354:15:806'
STS+7++E23::260'
MEA+AAZ++KWH'
CCI+++E12::260'
CAV+E17::260'
SEQ++1'
QTY+136:0.412'
…
SEQ++96'
QTY+136:0.388'
UNT+<n>+1'
UNZ+1+N0000000000101'
```

Förväntat om bolag B har aktivt tillstånd för …0037 som täcker 2026-12-02: CONTRL `1`; 96 värden lagras med start 2026-12-01T23:00Z; därefter positivt APERAK (ACK-16, ACK-17, ACK-U33):

```
UNB+UNOC:3+44444:ZZ+22222:ZZ+261203:0707+B0000000000201++23-DGI-E66-T++1++1'
UNH+1+APERAK:D:04A:UN:E5SE5A'
BGM+312+B-APK-0001+9'
DTM+137:202612030707:203'
DTM+735:?+0100:406'
DOC+E66::260+N-E66-9001'
NAD+MS+44444:SVK:260'
NAD+MR+22222:SVK:260'
NAD+DGI'
ERC+100::260'
FTX+AAO+++OK'
RFF+DM:B-APKTX-0001'
RFF+ACW:N-TX-0001'
UNT+13+1'
UNZ+1+B0000000000201'
```

`RFF+DM` är kvittensradens eget unika id, `RFF+ACW` originalets transaktionsnummer. Application Reference och rollsegment är desamma som i originalet. Vid fel i huvudet sänds `BGM+313`, `ERC+41` eller `42`, `FTX+AAO++<fältnr>::260+MANDATORY FIELD MISSING` respektive `INCORRECT DATA <värde>`, och ingen `RFF+ACW` (ACK-N63, ACK-N64).

### Exempel F — två transaktioner, en utan rätt

Samma meddelande med en andra transaktion `N-TX-0002` för anläggning …0044, där bolag B saknar tillstånd men anläggningen finns i registret från en tidigare begäran. Svar: positivt APERAK för `N-TX-0001`, och ett UTILTS-ERR:

```
BGM+ERR::260+B-ERR-0001+9+AB'
…
IDE+24+B-ERRTX-0001'
LOC+172+735999000000000044::9'
LOC+239+TES:SVK:260'
DTM+324:202612020000202612030000:719'
STS+7++E23::260'
STS+E01::260+41+E50::260'
RFF+TN:N-TX-0002'
RFF+E66:N-E66-9001'
```

Förankring: UTL-08, ACK-15, ACK-18; form enligt UX (exempel 1, avvisning E50).

### Exempel G — rättelse

Dagen efter kommer `N-E66-9002` med `IDE+24+N-TX-0077`, samma anläggning och period, `DTM+597:202612040000:203` och ändrat värde i kvart 17 med `STS+8+56`. Förväntat: positivt APERAK; ny revision för alla 96 kvartar med registreringstid 2026-12-04; revisionen från 12-03 finns kvar men är inte aktuell (MV-06). Kommer därefter en försenad `N-E66-8999` med registreringstid 2026-12-03T00:00 för samma period: positivt APERAK, lagras som historik, blir inte aktuell (MV-07).

### Exempel H — omförsök

`N-E66-9001` tas emot en gång till i en ny överföring med ny UNB-referens: CONTRL `1`; dokument-id är inte unikt → negativt APERAK `313` för hela meddelandet, ERC 42, fält 203 (MV-11; fråga Q7 är besvarad). Ingen ny revision. En riktig omsändning av samma värden har nytt dokument-id och nya transaktionsnummer men oförändrad registreringstid: positivt APERAK, ingen ny aktuell revision (MV-U38). Tas exakt samma överföring emot igen (samma UNB-referens): CONTRL `4` (ENV-10), ingen affärsbehandling.

## 3.7 Spårbarhet

Varje tolkad uppgift bär en källpekare: `råfil-id → meddelandeindex (UNH) → transaktion (LIN-löpnummer eller IDE) → observation (SEQ) → segmentindex`. Råfilen sparas orörd med hash, mottagningstid, transportuppgifter och den avkodade teckenuppsättningen. För varje behandling sparas: regelutgåva som användes, kontrollresultat per nivå, kvittensens id och innehåll. Bevarandetid: minst 30 dagar för utväxlingsloggen (GOV-06); längre tid för affärsunderlag ska följa bokföringslag och dataskydd. EIFS 1 kap. 3 § kräver att mätvärden som är räkenskapsinformation arkiveras enligt bokföringslagen och att övrigt beräkningsunderlag sparas minst sex år (GOV-N1); paragrafen anger ingen adressat (fråga Q8).

## 3.8 Övriga meddelanden

| Meddelande | Kännetecken | Krav och struktur |
|---|---|---|
| UTILTS S02 (prognos) | `23-DDQ-S02-S`; `BGM+S02:SVK:260`; skede `E04`; `DTM+368`; `STS+7++Z01:SVK:260`; `QTY+135`; tolv månadsobservationer | EL-18, UTL-N57; B1 §5.2; B5 §5.1 |
| UTILTS S03 (preliminära andelstal) | `23-DDQ-S03-S`; tidsserieprodukt i `PIA`; negativa värden för förbrukning | MV-N23, UTL-N58, UTL-N60–N61; B5 §5.2, §5.5 |
| UTILTS E31 (slutliga andelstal) | `23-DDQ-E31-S`; `STS+7++E43`; produkter L917 och L918 | MV-N24, MV-N25, UTL-N59; B5 §5.2 |
| UTILTS E73/E74 (begäran) | bara efter bilateral överenskommelse; Application Reference anger det begärda meddelandet | UTL-U46, GOV-H04; B1 §5.3 |
| UTILTS-ERR | svarskod alltid 41; återger seriens nycklar; `RFF+TN` och `RFF+<typ>:<dokument-id>` | ACK-18, ACK-U32, ACK-N65; B1 §5.4 |
| AI-lista, BI-lista | semikolonseparerad `.csv`, vanlig e-post; uppdaterar aldrig register automatiskt | AI-01–07, AI-H01; B4 §5.13 |
| APERAK enligt 05.B.5 | gäller DELFOR och MSCONS, inte rollerna här | B4 §5.15 |

---

# 4. Systemdesign

## 4.1 Moduler

| Modul | In | Ut | Beslut |
|---|---|---|---|
| **M1 Mottagning** | mail | råfil-id | avvisar inget; lagrar allt |
| **M2 Originalarkiv** | byten + metadata | oföränderlig post | — |
| **M3 Kuvert och syntax** | råfil | överföring, meddelanden, syntaxutfall | CONTRL `1`/`4` |
| **M4 Bindning** | överföring | (bolag, miljö, roll) eller *håll*; testtrafik från 91100 märks (ID-07) | manuell handläggning bara när bolag eller roll är oklar |
| **M5 Regelkatalog** | familj, typ, datum | fältmatris, koder, frister | väljer utgåva |
| **M6 Tolkning** | meddelande | typade transaktioner med källpekare | — |
| **M7 Anvisningskontroll** | transaktion + katalog | godkänd / fel med kod och fält | APERAK-rad |
| **M8 Behörighet och funktion** | transaktion + register | godkänd / avvisningsorsak | APERAK 40-kod, UTILTS-ERR |
| **M9 Affärsflöden** | godkänd transaktion, tidshändelser | ärendestatus, utgående beställningar | tillståndsövergångar |
| **M10 Mätvärdeslager** | godkänd observation | revision, aktuell-markering | vilken revision som gäller |
| **M11 Kvittensmotor** | utfall per nivå | CONTRL, APERAK, UTILTS-ERR | idempotent |
| **M12 Kvittensmottagning** | mottagen kvittens | status på eget utskick | larm |
| **M13 Byggare** | beställning från M9 | färdig fil, kontrollerad med M3/M7 | stoppar ofullständigt |
| **M14 Utkorg och transport ut** | fil | sändningsbevis; leveransrapporter tas emot och larmas (TR-21) | spärr per bolag och miljö; kryptering enligt TR-14–17 |
| **M15 Publicering** | aktuell revision | kund-API, fakturaunderlag | bara fakturerbar kvalitet |
| **M16 Övervakning och handläggning** | alla | larm, arbetskö | — |

## 4.2 Inkommande

```mermaid
sequenceDiagram
  participant T as M1 Mottagning
  participant A as M2 Arkiv
  participant S as M3 Syntax
  participant B as M4 Bindning
  participant V as M7/M8 Kontroll
  participant F as M9/M10 Flöde och lager
  participant Q as M11 Kvittens
  participant H as M16 Handläggning
  T->>A: lagra råfil (hash, tid)
  A->>S: tolka kuvert
  alt Syntaxfel eller dubblett av UNB-referens
    S->>Q: CONTRL 4
  else Syntax godkänd
    S->>Q: CONTRL 1
    S->>B: bind bolag, miljö, roll
    alt Oklar bindning
      B->>Q: PRODAT: negativt APERAK (ID-05)
      B->>H: handläggning
    else Entydig
      B->>V: per meddelande och transaktion
      alt Fel i huvud
        V->>Q: negativt APERAK för meddelandet
      else Per transaktion
        V->>F: godkänd → lagra effekt
        F->>Q: positivt APERAK (efter lagring)
        V->>Q: fel → negativt APERAK eller UTILTS-ERR
      end
    end
  end
```

**Beslutspunkter**

| Punkt | Acceptera | Avvisa | Manuell handläggning |
|---|---|---|---|
| Syntax | allt i ENV-06 uppfyllt | CONTRL `4` | — |
| Bindning | exakt ett bolag med rollen; avsändare 91100 ger testkontext (ID-07) | — | noll eller flera träffar; testflagga och miljö stämmer inte för annan avsändare |
| Anvisning | alla R finns, koder giltiga | APERAK 41/42 | regelutgåva saknas för datumet |
| Funktion | anläggning, rätt och period stämmer | PRODAT: ERC 40 (105 okänd anläggning, 107 aktören inte knuten, 110 okänd avsändare) eller ERC 42 med fältnummer. UTILTS: UTILTS-ERR | motstridiga egna register |
| Kvittensmatchning | exakt ett eget utskick | — | ingen eller flera träffar |

## 4.3 Utgående

```mermaid
sequenceDiagram
  participant F as M9 Affärsflöde
  participant P as M8 Behörighet
  participant Y as M13 Byggare
  participant U as M14 Utkorg
  participant X as Motpart
  participant K as M12 Kvittensmottagning
  F->>P: får bolaget sända detta, i denna roll och miljö?
  P-->>F: ja / nej med orsak
  F->>Y: bygg (regelutgåva för sänddagen)
  Y->>Y: kontrollera med samma regler som vid mottagning
  Y->>U: köa med idempotensnyckel
  U->>X: kryptera, sänd
  X-->>K: CONTRL (30 min)
  X-->>K: APERAK (30 min)
  K->>F: uppdatera ärende; larm vid negativ eller utebliven
  X-->>F: affärssvar inom fristen (Z04, Z14 …)
```

Idempotensnyckel för utgående: (bolag, miljö, roll, ärende, meddelandetyp, version av ärendets innehåll). Samma nyckel ger samma fil och köas en gång.

## 4.4 Datamodell

```mermaid
erDiagram
  BOLAG ||--o{ AKTORSROLL : har
  BOLAG ||--o{ EDIEL_IDENTITET : har
  BOLAG ||--o{ OMBUDSRELATION : "representeras av / representerar"
  AKTORSROLL ||--o{ KOMMUNIKATIONSVAG : anvander
  AKTORSROLL ||--o{ LEVERANS : "som elhandel"
  AKTORSROLL ||--o{ TILLSTAND : "som ESCO"
  MOTPART ||--o{ KOMMUNIKATIONSVAG : nas-via
  MATPUNKT ||--o{ LEVERANS : omfattas-av
  MATPUNKT ||--o{ TILLSTAND : omfattas-av
  RAFIL ||--|{ OVERFORING : innehaller
  OVERFORING ||--|{ MEDDELANDE : innehaller
  MEDDELANDE ||--|{ TRANSAKTION : innehaller
  TRANSAKTION ||--o{ OBSERVATION : innehaller
  OVERFORING ||--o| KVITTENS : "CONTRL"
  TRANSAKTION ||--o{ KVITTENSRAD : "APERAK / ERR"
  ARENDE ||--o{ TRANSAKTION : binder
  ARENDE ||--o| LEVERANS : skapar
  ARENDE ||--o{ TILLSTAND : skapar
  OBSERVATION ||--|| MATVARDESREVISION : ger
  MATSERIE ||--|{ MATVARDESREVISION : har
  MATSERIE ||--o{ MATARSTALLNING : har
  AKTORSROLL ||--o{ GODKANNANDE : "per meddelandetyp"
  LEVERANS ||--o{ MATSERIE : rattsgrund
  TILLSTAND ||--o{ MATSERIE : rattsgrund
```

| Tabell | Ägare | Unik nyckel | Viktiga fält |
|---|---|---|---|
| bolag | plattform | org.nr | namn |
| ediel_identitet | bolag | (miljö, ediel_id, giltig_från) | ett id per bolag och miljö; samma id får inte tillhöra två bolag i samma miljö |
| aktörsroll | bolag | (bolag, miljö, roll) | roll = elhandel / ESCO; aktiverad för produktion |
| godkännande | bolag | (bolag, roll, meddelandetyp) | status Under test / Godkänd per meddelandetyp (PRODAT, UTILTS E66, S02 …), systemkombinationens version, datum. Ändrad adress, subadress, ombud eller systemversion nollställer (TEST-12, TEST-14) |
| ombudsrelation | bolag | (huvudman, ombud, miljö, familj, giltig_från) | uttrycklig; aldrig härledd |
| motpart | plattform (gemensamt register) | (miljö, ediel_id) | roller, status i Edielregistret, SMTP-adress och subadress. Per bolag och nätföretag: avtal som berättigad part (ES-26), bilaterala överenskommelser (EL-31; lista i bilaga B4 §5.10), avgifter och tidsfrister (ES-N31) |
| kommunikationsväg | bolag | (bolag, miljö, familj, riktning) | SMTP-adress, subadress, certifikat, ombud. En adress per bolag för alla PRODAT-typer och en för alla UTILTS-typer, oavsett roll (TR-10). Får delas mellan bolag bara som uttrycklig koppling |
| mätpunkt | bolag | (bolag, miljö, anläggnings_id) | nätområde, nätföretag — samma anläggnings-id får förekomma i flera bolag |
| leverans | bolag + roll | (bolag, miljö, mätpunkt, start) | slut, kund, avtal, balansansvarig, ärende |
| tillstånd | bolag + roll | (bolag, miljö, nätföretag, tillstånds_id) | mätpunkt, typ V/VH, från, till, upplösning, syfte, status, slutorsak, ärende |
| ärende | bolag + roll | (bolag, miljö, roll, motpart, ärendereferens) | typ, status, frister |
| råfil | plattform tills bunden, sedan bolag | hash + mottagningstid | bundet bolag kan vara tomt |
| överföring | bolag | (bolag, miljö, riktning, avsändare, mottagare, UNB-ref) | syntaxutfall |
| meddelande | bolag | (överföring, UNH-ref); (bolag, miljö, avsändare, BGM-id) | familj, typ, regelutgåva |
| transaktion | bolag | (meddelande, löpnr eller transaktions-id) | utfall per nivå, källpekare |
| kvittens / kvittensrad | bolag | (original, typ, originaltransaktion) | utfall, kod, fält; en per original och nivå |
| mätserie | bolag + roll | (bolag, miljö, roll, mätpunkt, produkt, typ av anläggning) | typ av anläggning = förbrukning (E17) eller produktion (E18); upplösning; rättsgrund: leverans eller tillstånd |
| mätarställning | bolag | (mätserie, mätarnummer, register, tidpunkt, registreringstid) | värde eller NULL; avläsare (E26, E27, E28). Hålls skild från energiserien (UTL-N43) |
| mätvärdesrevision | bolag | (mätserie, period_start, period_slut, registreringstid, källtransaktion) | värde (decimal), enhet, kvalitet, aktuell, mottagen |
| utkorgspost | bolag | idempotensnyckel | status, försök |

Regel för *aktuell*: per (mätserie, period) är exakt en revision aktuell — den med senast registreringstid. En transaktion med samma registreringstid som den aktuella är en omsändning och ändrar inte vilken revision som är aktuell (MV-U38). Ersättning avgörs på serie, period och registreringstid, aldrig på transaktions-id (MV-N51). Detta upprätthålls med en unik delnyckel på (mätserie, period) där aktuell = sann.

## 4.5 Från godkänt mätvärde till kund, API och faktura

1. M8 godkänner transaktionen mot rättsgrunden (leverans eller tillstånd).
2. M10 lagrar revisionerna och sätter aktuell.
3. M11 sänder positivt APERAK.
4. M15 publicerar aktuell revision:
   - **Kund-API och portal:** alla kvaliteter visas; preliminära värden (kvalitet `21`) märks som preliminära. Åtkomst kräver att anroparen hör till bolaget och att kunden hör till mätpunktens leverans eller tillstånd.
   - **Fakturaunderlag (elhandel):** bara godkänt eller beräknat (`56`) värde; temporära (`21`) och saknade (`46`) hålls utanför (MV-N34, MV-H15). Underlaget pekar på revisionens id.
   - **ESCO-tjänst:** bara serier med tillstånd som rättsgrund, inom tillståndets period.
5. En ny aktuell revision efter att underlag skapats ger en händelse "underlag ändrat" till faktureringen; redan fakturerade perioder rättas i faktureringens egen process (designbeslut).

## 4.6 Bolagsisolering

**Bindning av inkommande (M4).** Verifierade uppgifter, i ordning:

| Steg | Uppgift | Källa i filen | Krav |
|---|---|---|---|
| 1 | Miljö | mottagande adress; UNB 0035; avsändarens id | testflagga ger test; avsändare 91100 ger testkontext även utan flagga och på produktionsadressen (ID-07) |
| 2 | Juridisk mottagare | NAD DO (PRODAT), NAD MR (UTILTS); för CONTRL/APERAK: originalets parter | ska vara ett bolags Ediel-id i miljön |
| 3 | Teknisk mottagare | UNB | bolagets id eller dess registrerade ombud |
| 4 | Roll | Application Reference; i UTILTS även `NAD+<roll>` | en roll bolaget har; förenlig med meddelandetypen; i UTILTS ska de två vara lika |
| 5 | Avsändare | UNB + NAD FR/MS | känd motpart med rätt roll (nätföretag för Z04, E66 osv.) |

Utfall: exakt ett bolag → bundet. Annars läggs råfilen utan bolag i handläggning, där bara plattformens handläggare ser den, och ingen effekt registreras. För PRODAT sänds dessutom negativt APERAK (ID-05); UTILTS och kvittenser hålls utan affärskvittens. Mottagande adress får aldrig ensam avgöra bolaget. *Håll* gäller bara när bolag eller roll inte kan fastställas; ett entydigt bundet meddelande med okänt innehåll avvisas med kvittens (avsnitt 3.2).

**Genom hela kedjan**

| Yta | Regel |
|---|---|
| Lagring | Varje tabell har bolag och miljö; främmande nycklar bär bolag så att en rad inte kan peka på ett annat bolags rad |
| Databasåtkomst | Radnivåskydd på bolag för användarsessioner; tjänstekod anropar via ett lager som kräver bolag och miljö som argument |
| Sökning | Alla frågor filtrerar på bolag och miljö; sökning på referens utan bolag finns inte i användargränssnitt |
| Loggar | Loggrader bär bolag och miljö; personuppgifter och mätvärden loggas inte |
| Köer | Varje köpost bär bolag och miljö; en arbetare som hanterar bolag A kan inte plocka bolag B:s poster; gemensamma schemalagda körningar itererar per bolag |
| Kvittenser | Matchas bara mot utskick i samma bolag och miljö, med omvända parter |
| Ombearbetning | Utgår från råfilen och den bindning som fastställdes första gången; ny bindning kräver handläggarbeslut |
| API | Bolag tas från sessionen, aldrig från anropets parametrar |

**Särskilda fall**

| Fall | Hantering |
|---|---|
| Samma ärendereferens, BGM-id eller anläggnings-id i bolag A och B | Nycklarna i 4.4 innehåller bolag och miljö; ingen krock, ingen korsmatchning |
| Samma UNB-referens från samma avsändare till två bolag | Två överföringar; dubblettkontrollen görs per mottagande bolag |
| Bolag med två roller | Två aktörsroller, ett Ediel-id; Application Reference väljer; leverans och tillstånd hålls isär |
| Ombud | UNB bär ombudet, NAD bolaget; relationen ska finnas och vara giltig på meddelandedatum |
| Delad kommunikationsväg (ett ombud, flera bolag) | Samma adress tar emot för flera bolag; bindningen görs helt på steg 2–4 |
| Avsändaren är ett bolag i samma plattform | Behandlas som extern motpart; ingen intern genväg |

**Omförsök utan dubbel effekt**

| Händelse | Mekanism |
|---|---|
| Samma råfil hämtas två gånger | hash + avsändare + UNB-referens → samma överföring |
| Arbetare kraschar mitt i behandling | varje steg är idempotent på sin nyckel; kvittensbeslutet lagras före sändning (ACK-20) |
| Kvittens sänds men bekräftelse från mailservern uteblir | samma kvittensfil sänds igen; ingen ny byggs |
| Samma PRODAT-meddelande igen | ERC 40/103; ingen effekt |
| Samma UTILTS-transaktion igen | ingen ny revision (MV-11) |

**Sena och felordnade svar**

| Fall | Hantering | Källa |
|---|---|---|
| Z04 före APERAK | ärendet bekräftas; senare APERAK registreras utan att ändra status | EL-16 |
| APERAK efter att ärendet återtagits | registreras, ändrar inte status | — (D) |
| Negativt CONTRL på en redan positivt kvitterad överföring | dubblettsvar, inget fel | exempel D |
| E66 med äldre registreringstid efter nyare | lagras, blir inte aktuell | MV-07 |
| E66 för tid efter upphört tillstånd | UTILTS-ERR E50 | UTL-08 |
| Z14 mer än tre veckor efter Z13 | inget tillstånd skapas automatiskt; handläggning | D11; EIFS 12 kap. 10 § |
| Kvittens som inte matchar något | manuell handläggning | — (D) |

**Handläggning**

Handläggaren ser en arbetskö per bolag och miljö (plattformens handläggare ser dessutom obundna filer). Varje post visar: vad som hände, vilket krav-ID som utlöste stoppet, råfilen i läsbar form med det felande segmentet markerat, bindningsunderlaget (steg 1–5 med utfall), berörda ärenden, och vilka kvittenser som redan sänts.

| Åtgärd | Kräver | Spärr |
|---|---|---|
| Binda obunden fil till bolag | plattformsbehörighet; motivering | bara om steg 2–4 kan styrkas; loggas |
| Ombearbeta efter rättat register | bolagsbehörighet | redan sänd kvittens ändras inte (ACK-05) |
| Koppla kvittens till utskick | bolagsbehörighet | bara inom bolaget och miljön |
| Återta ärende (Z03C, Z18) | bolagsbehörighet, rätt roll | frist kontrolleras |
| Sända om | bolagsbehörighet | bara vid styrkt transportfel (ACK-12) |
| Kontakta motpart vid utebliven kvittens | — | larm efter 30 min; ska ske inom tre vardagar (GOV-05) |

## 4.7 Behörighetsmodell

| Nivå | Kontroll |
|---|---|
| Plattform | vilka bolag och miljöer som finns; obundna filer |
| Bolag | användarens medlemskap och rättigheter i bolaget |
| Roll | att bolaget har aktörsrollen i miljön, godkänd i aktörstest för meddelandetypen och aktiverad |
| Process | att rollen får sända eller ta emot meddelandetypen (2.1) |
| Objekt | att mätpunkt, kund, ärende, leverans eller tillstånd tillhör bolaget och rollen |
| Period | att tidpunkten ligger inom leverans eller tillstånd (2.4) |

## 4.8 Drift och övervakning

| Bevakning | Gräns | Krav |
|---|---|---|
| Egen CONTRL sänd | 3 min mål, 30 min gräns, räknat från filens ankomst; larm redan vid 3 min | ACK-01 |
| Egen APERAK/ERR sänd | 30 min | ACK-04 |
| Kvittens på eget utskick | 30 min; kontakt inom 3 vardagar | ACK-03, GOV-05 |
| Affärssvar | Z04 dag 3; Z04C dagen före leveransstart (övertagande) eller dag 3 (påbörjande); Z14 dag 21; Z05 dag 3; Z06F eller Z10 dag 40 från anmälan | EL-08, EL-10, EL-12, ES-06 |
| Sändfönster på väg att stängas | per ärende | EL-04–06 |
| Väntade mätvärden | 09.00 dagen efter; femte vardagen | MV-01, MV-03 |
| Temporära värden kvar | dag 12 | MV-02 |
| Certifikat | egna och motparters; eget förnyas minst två veckor före utgång; spärrlistor hämtas löpande; rot V2 upphör 2028-01-14 | TR-15–18; T Bil. A.3.3 |
| Misslyckad sändning, leveransrapport | omedelbart larm | TR-21 |
| Negativt CONTRL, negativt APERAK, mottaget UTILTS-ERR | omedelbart larm | ACK-21, ACK-H02 |
| Godkännandestatus i Edielregistret | "Under test" för någon meddelandetyp; ny aktörstest inom två veckor | TEST-12, TEST-13 |
| Hållna filer | ålder | ID-05 |
| Klocka | ±2 s | GOV-07 |

---

# 5. Verifiering och byggordning

## 5.1 Acceptanstester

Syntetiska bolag: **A** (Ediel-id 11111, elhandelsföretag), **B** (44444, energitjänsteföretag), **C** (55555, båda rollerna). Nätföretag **N** (22222). Miljö test om inget annat anges. *Lokal* = kan köras utan extern part.

| Test | Krav | Indata | Förväntad kvittens | Status och lagring | API / faktura | Körs |
|---|---|---|---|---|---|---|
| AT-01 | ENV-06, ACK-02 | Giltigt Z04 till A | CONTRL `1`, UCI med originalets referens och parter | överföring godkänd | — | lokal |
| AT-02 | ENV-07–09 | Tre filer: styrtecken; avslutande blanktecken; `UNT+09` | CONTRL `4` på alla tre | ingen affärsbehandling | — | lokal |
| AT-03 | ENV-09 | Alfanumeriskt fält med inledande nollor | CONTRL `1` | — | — | lokal |
| AT-04 | ENV-10 | Samma överföring två gånger | första `1`, andra `4` | en överföring | — | lokal |
| AT-05 | ENV-12, ACK-06 | PRODAT-kuvert med två Z04-meddelanden, två anläggningar | CONTRL `1`; ett APERAK per meddelande | två meddelanden, två ärenden bekräftade | — | lokal |
| AT-06 | ENV-11 | UTILTS-kuvert med två meddelanden | enligt beslut i Q3 | inga mätvärden lagras | — | lokal |
| AT-07 | ID-05, ACK-30 | Z04 med NAD DO som inte är något bolags id | CONTRL `1`; negativt APERAK (applikationsfel) | handläggningspost, obunden; ingen effekt | — | lokal |
| AT-08 | ID-07, TEST-21 | Z04 från 91100 utan testflagga till bolagets produktionsadress, med anläggning som bolaget saknar | CONTRL `1` och negativt APERAK inom 30 min | märkt som testtrafik; inget ärende och ingen leverans i produktion | syns inte i API eller faktura | lokal |
| AT-09 | ID-04 | Z04 till A och Z04 till C med samma ärendereferens och BGM-id | två positiva APERAK | två ärenden, ett per bolag; ingen korsmatchning | A ser bara sitt | lokal |
| AT-10 | ID-02 | E66 till C med `23-DDQ-E66-T` och E66 med `23-DGI-E66-T`, samma anläggning | prövas mot leverans resp. tillstånd | två skilda serier | faktura bara från DDQ-serien | lokal |
| AT-11 | ID-02 | E66 med `NAD+DGI` och `23-DDQ-E66-T` | negativt APERAK 42, fält 311 eller 509 (Q10) | inget lagras | — | lokal |
| AT-12 | ID-03 | Z04 där UNB bär ombud O och NAD DO bär A; relation finns / saknas | positivt APERAK / negativt APERAK och handläggning | — | — | lokal |
| AT-13 | EL-04 | A beställer Z03L med start om 13, 14 dagar och 14 månader + 1 dag | — | 14 dagar: köas. Övriga: stoppas med orsak | — | lokal |
| AT-14 | EL-01 | Z03L byggs (exempel A) | — | alla uppgifter i EIFS 10 kap. 1 § finns; byte för byte lika förväntad fil | — | lokal |
| AT-15 | ACK-06, ACK-08 | Exempel B | APERAK: ERC 100 + ERC 41/260 | ärende 1 bekräftat, ärende 2 oförändrat | — | lokal |
| AT-16 | ACK-07 | Z04 med LIN-löpnummer 1, 3 | APERAK funktion `27` | inget ärende ändras | — | lokal |
| AT-17 | ACK-09 | Samma Z04 (samma BGM-id) i ny överföring | ERC 40 / FTX 103 | ingen ny effekt | — | lokal |
| AT-18 | ACK-11 | Negativt APERAK på A:s Z03; handläggare rättar | — | nytt meddelande har nytt BGM-id | — | lokal |
| AT-19 | EL-16 | Z04 före APERAK | positiva kvittenser | ärendet bekräftat; senare APERAK ändrar inget | — | lokal |
| AT-20 | EL-06, EL-10 | A återtar 5 dagar före start; Z04C kommer | — | ärendet återtaget; leverans skapas inte | ingen faktura | lokal |
| AT-21 | EL-09 | Z05L till A för aktiv leverans | positivt APERAK | leveransen får slutdatum | fakturering upphör efter slut | lokal |
| AT-22 | ACK-19 | Z04 med fält märkt X som innehåller ogiltig kod | positivt APERAK | fältet ignoreras | — | lokal |
| AT-23 | ES-01, ES-03 | B bygger Z13V för privatkund utan syfte / med födelsedatum som id | — | stoppas med orsak | — | lokal |
| AT-24 | ES-04 | B bygger Z13VH med start 3 år + 1 dag tillbaka; utan slutdatum | — | stoppas | — | lokal |
| AT-25 | ES-07, ES-08 | Z14V till B med två av tre anläggningar | positivt APERAK | två tillstånd; den tredje saknar tillstånd | — | lokal |
| AT-26 | ES-08 | Z14VH (S18), och Z14V för produktionsanläggning (E18), båda status A74 | positivt APERAK | tillstånd **aktivt** i båda fallen; id från `RFF+Z09`, start från `DTM+90` | — | lokal |
| AT-27 | ES-09, ES-14 | Z14N A76 | positivt APERAK | begäran nekad; ny Z13 möjlig först 21 dagar efter den ursprungliga | — | lokal |
| AT-28 | UTL-08 | Exempel E utan tillstånd / med tillstånd | UTILTS-ERR E50 / positivt APERAK | inget / 96 revisioner | syns i B:s API först i andra fallet | lokal |
| AT-29 | UTL-08, ACK-15 | Exempel F | positivt APERAK för tx 1; UTILTS-ERR E50 för tx 2 | bara tx 1 lagras | — | lokal |
| AT-30 | ES-11, UTL-08 | Z15 B79 med slut 12-05; därefter E66 för 12-04 och 12-06 | positivt; ERR E50 | bara 12-04 lagras | — | lokal |
| AT-31 | ES-13 | Z15C efter Z15 | positivt APERAK | tillståndet aktivt igen | — | lokal |
| AT-32 | UTL-01 | E66 för 2026-03-29 och 2026-10-25, 96 kvartar vardera | positivt APERAK | 96 revisioner per dygn; första kvarten börjar 23:00Z dagen före | portalen visar aktuell tid | lokal |
| AT-33 | UTL-05, UTL-06 | 95 kvartar; värde `1.2345` | UTILTS-ERR E87 (testsystemet godtar även E50); E51 | inget lagras | — | lokal |
| AT-34 | UTL-03, UTL-04 | Framtida period; slut före start; två dygn kvart | APERAK 42/245; ERR E50; ERR E50 | inget lagras | — | lokal |
| AT-35 | MV-06 | Exempel G | positivt APERAK | ny revision aktuell; gammal kvar | API visar nytt värde; "underlag ändrat" till faktura | lokal |
| AT-36 | MV-07 | Äldre registreringstid efter nyare | positivt APERAK | lagrad, inte aktuell | API oförändrat | lokal |
| AT-37 | MV-11, MV-U38 | Samma dokument-id igen; därefter omsändning med nytt id och oförändrad registreringstid | negativt APERAK `313`, ERC 42, fält 203; därefter positivt APERAK | ingen ny revision i något fall | API oförändrat | lokal |
| AT-38 | UTL-11 | Dygn med fyra kvartar `STS+8+21` | positivt APERAK | lagrat med kvalitet 21 | visas som preliminärt; **inte** i fakturaunderlag | lokal |
| AT-39 | UTL-10 | E66 utan `RFF+TN` där ärende finns | positivt APERAK | lagrat | — | lokal |
| AT-40 | ACK-13 | Tre E66: tidzon `+0200`; tidzon saknas; ogiltigt skede | negativt APERAK `313` för meddelandet | inget lagras | — | lokal |
| AT-41 | ACK-20 | Arbetaren stoppas efter beslut, före sändning; startas om | exakt en kvittens, samma innehåll | — | — | lokal |
| AT-42 | ACK-05 | Ombearbetning efter rättat register, kvittens redan sänd | ingen ny kvittens | effekten registreras om beslutet tillåter; annars handläggning | — | lokal |
| AT-43 | ACK-03, GOV-05 | Eget Z03 utan CONTRL i 30 min | — | larm; uppgift om kontakt inom 3 vardagar | — | lokal |
| AT-44 | TR-03, TR-05 | PRODAT krypterat med äldre av två egna certifikat | dekrypteras | — | — | lokal med testcertifikat |
| AT-45 | ID-04 | Användare i A anropar API med B:s meddelande-id, ärende-id, mätpunkt | — | — | 404/403 på alla | lokal |
| AT-46 | ID-04 | Kö: post för B när arbetare kör för A | — | B:s post orörd | — | lokal |
| AT-47 | TEST-10, TEST-11 | Aktörstest elhandelsföretag, per bolag, mot 91100 på produktionsadressen: PRODAT L1–L5, L7; UTILTS UL1–UL4, UL6 | godkänt i portalen per meddelandetyp | — | — | **aktörstest** |
| AT-48 | TEST-10, TEST-11 | Aktörstest energitjänsteföretag, per bolag: PRODAT E3–E8; UTILTS UE1–UE2 | godkänt i portalen per meddelandetyp | — | — | **aktörstest** |
| AT-49 | TEST-01–09 | Systemtest, en gång för plattformens systemkombination och version: elhandelsföretag huvudtestfall 1, 2, 3 och UTILTS U1, U2; energitjänsteföretag 8, 9 och U3. Förutsättningar enligt TEST-48. Testfallen står i bilaga B3 §5.1–5.4 och testdata i B6 avsnitt A2 | godkänt | — | — | **systemtest** |
| AT-50 | TR-02, TR-03 | Riktig TLS- och S/MIME-väg mot katalogen | — | — | — | **extern motpart / portal** |
| AT-51 | EL-08, ES-10 | Verkliga svarstider och innehåll från ett nätföretag | — | — | — | **bilateral test** |
| AT-52 | ACK-T25, ACK-T33 | Z06 till A för anläggnings-id som A saknar | CONTRL `1`; negativt APERAK ERC 40/105 (eller 42/209) | inget ändras | — | lokal |
| AT-53 | ACK-T26 | Z14V till B med okänd ärendereferens | negativt APERAK ERC 40 eller 42 | inget tillstånd | — | lokal |
| AT-54 | ACK-T27 | Z15 till B med ogiltig status; med ogiltig orsakskod | ERC 42 fält 322; ERC 42 fält 324 | tillståndet oförändrat | — | lokal |
| AT-55 | EL-T21, EL-T22 | Z10 med samma nya och gamla mätarnummer; Z04D utan fält 319 | ERC 42/224; ERC 41/319 | inget ändras | — | lokal |
| AT-56 | ACK-T22 | PRODAT med fel antal i UNT, CONTRL inte begärt | negativt CONTRL ändå; ett riktigt meddelande utan begäran får positivt CONTRL | — | — | lokal |
| AT-57 | ACK-25, ACK-29 | Två APERAK-filer för samma Z03 med två anläggningar; en anläggning med två ERC-grupper | — | varje anläggning får rätt status | — | lokal |
| AT-58 | ENV-14, ENV-15 | Z04 med subadresser i UNB | CONTRL och APERAK med ombytta parter och subadresser; UCI återger originalets fält | — | — | lokal |
| AT-59 | EL-H04, EL-H05 | Z04C på bekräftat ärende utan eget Z03C; därefter nytt Z04LK med samma ärendereferens och nytt datum | positiva APERAK | återtagen, sedan bekräftad med nytt startdatum | fakturering börjar på det nya datumet | lokal |
| AT-60 | EL-H07 | Z05C följt av Z05 med ny referens och nytt slutdatum | positiva APERAK | slutdatum = det nya | — | lokal |
| AT-61 | EL-H11 | Z03LK godkänd; handläggare registrerar att ärendet bevakas | — | inget larm dag 3 | — | lokal |
| AT-62 | EL-20, EL-21, EL-22 | Byggare: Z03 med start 14 månader + 1 dag; Z09F med mätmetod Z03; Z09D med både start och slut | — | stoppas före sändning | — | lokal |
| AT-63 | ES-18, ES-20 | B bygger Z13V | — | `LIN+1` utan anläggnings-id; inget nätområde; `NAD+UD` med id, namn och landskod utan adress; `CAV+::::8716867000030`; byte för byte lika förväntad fil | — | lokal |
| AT-64 | ES-26 | B köar Z13 mot nätföretag utan registrerat avtal | — | stoppas med orsak | — | lokal |
| AT-65 | D11 | Z14V med `DTM+693` 22 dagar efter Z13; Z14V som kommer dag 22 med `DTM+693` dag 21 | enligt D11 | första: inget tillstånd, handläggningspost. Andra: tillstånd skapas | — | lokal |
| AT-66 | MV-N50, UTL-U21 | Månadstransaktion med `QTY+220:NULL`, `QTY+136:NULL`, `STS+8+46`; senare samma period med värde och nyare registreringstid | positiva APERAK | först saknat värde, sedan ny aktuell revision | fakturaunderlag först efter den andra | lokal |
| AT-67 | MV-N53 | E66 med två transaktioner, samma anläggnings-id, E17 och E18 | positivt APERAK | två skilda serier | — | lokal |
| AT-68 | UTL-N41 | E66 med NAD i ordningen roll, MR, MS och mätarställningar före energivärdena | positivt APERAK | samma lagrade resultat som med standardordning | — | lokal |
| AT-69 | UTL-N45, UTL-N46 | Kvartsvärden för hel månad (2 880) på månadsavräknad punkt; dygn delat i 33 + 63 värden vid mätarbyte | positiva APERAK | lagras | — | lokal |
| AT-70 | GOV-08 | PRODAT med `E2SE6A` den 2027-04-10 och den 2027-04-20 (simulerad klocka, regelkatalog 27.A inläst) | godkänns den 10:e; negativt APERAK den 20:e | — | — | lokal |
| AT-71 | AI-01–04 | AI-lista från N där en anläggning har annan balansansvarig än i registret | — | avvikelselista; inget register ändras | — | lokal |
| AT-72 | TR-15–17, TR-19, TR-21 | Mottagarens enda certifikat är spärrat; en leveransrapport `multipart/report` tas emot | — | klartext med larm; larm om misslyckad leverans | — | lokal med testcertifikat |
| AT-73 | TEST-31 | Alla dataelement ifyllda med maximal fältlängd; Z04 med flera register och flera anläggningar | — | — | — | **bilateral test** |

## 5.2 Byggordning

| Etapp | Innehåll | Beroende | Klar när |
|---|---|---|---|
| 0 | Beslut om de öppna frågorna och designbesluten i 5.3 | — | besluten är dokumenterade |
| 1 | Bolag, aktörsroll, identitet, motpart, ombud, miljö; behörighetslager; radnivåskydd | 0 | AT-45, AT-46 |
| 2 | M1–M3: mottagning, arkiv, kuvert, syntax, CONTRL | 1 | AT-01–04 |
| 3 | M4 bindning, M16 handläggning av hållna filer | 2 | AT-07–09, AT-12 |
| 4 | M5 regelkatalog med PRODAT 26.A (matris ur PX) och kodlistor | — | katalogen återger PX cell för cell |
| 5 | M6–M8 för PRODAT in, M11 APERAK | 3, 4 | AT-05, AT-15–17, AT-22 |
| 6 | M9 elhandel: Z03/Z04/Z05/Z03C, M13–M14 utgående, M12 | 5 | AT-13, AT-14, AT-18–21, AT-41–43 |
| 7 | Strukturdata in (Z06, Z10) och övriga utgående (Z08, Z09) | 6 | fall per typ ur AGT |
| 8 | M9 ESCO: Z13/Z14/Z15/Z18, tillståndsobjekt | 5 | AT-23–27, AT-31 |
| 9 | Regelkatalog UTILTS 25-A-5; M6–M8 för E66; M10; UTILTS-ERR | 3, 6 eller 8 | AT-10, AT-11, AT-28–40 |
| 10 | M15 publicering till API och fakturaunderlag | 9 | AT-35, AT-36, AT-38 |
| 11 | Transportkryptering, certifikat, övervakning, bevakning av väntade värden | 2 | AT-44, AT-50 |
| 12 | Övriga UTILTS (S02, S03, E31), AI- och BI-lista | 9 | AT-71 och egna fall |
| 13 | Systemtest en gång för plattformens systemkombination (eget test-id i serien 92xxx); därefter aktörstest per bolag, roll och meddelandetyp | allt | AT-47–49 |
| 14 | Produktionsaktivering per bolag och roll | 13 | godkänd i Edielregistret |

Etapp 4 kan göras parallellt med 1–3. Etapp 8 och 6 är oberoende av varandra.

**Följd för drift:** en ändrad eller uppgraderad systemkombination kräver nytt systemtest för samtliga testfall och nya aktörstester (TEST-03, TEST-12). Versionshanteringen av plattformens Ediel-del bör därför skiljas från övriga releaser, så att inte varje release utlöser omtest. Systemtestet täcker inte återtaganden, Z08, Z09B, Z09E, Z06E, Z04A, dubbletter eller rättelser av E66 (TEST-40, TEST-44); de måste bevisas lokalt och bilateralt.

## 5.3 Öppna frågor och designbeslut

**Tolkningsfrågor**

Varje fråga är utskriven för sig — vad den gäller, varför den spelar roll, vad källorna säger, vem som kan svara och vad systemet gör till dess — i [OPPNA_FRAGOR.md](OPPNA_FRAGOR.md). Tabellen här är översikten.

| # | Fråga | Läge efter fullständig genomläsning |
|---|---|---|
| Q1 | Ska UTILTS 25-A-3 tillämpas på något meddelande daterat i dag? | Besvarad så långt källorna räcker: U anger en enda giltig utgåva från 2026-10-01; 25-A-3 till 25-A-5 är revisioner med samma UNH-kod |
| Q2 | Är `E2SE6A` enda giltiga kod för el? | Besvarad: ja (P §2.6; T §2.2) |
| Q3 | Inkommande UTILTS-kuvert med flera UNH–UNT eller olika `NAD+MR`: vilken kvittens? | **Delvis.** Styrkt: vid sändning ett UNH–UNT per kuvert, flera transaktioner tillåtna, en juridisk mottagare (UTL-U1). **Öppet, för Svenska kraftnät:** utfallet för ett inkommande, syntaktiskt giltigt kuvert som bryter mot regeln. Till dess: positivt CONTRL, ingen behandling, handläggning |
| Q4 | Hur meddelas ändrad start- eller sluttid? | Besvarad: återtagande och nytt meddelande, se 2.2 |
| Q5 | Hur länge får en ESCO behålla mätvärden efter att tillståndet upphört? | **Öppen, för bolagets jurist.** Ingen fast tid i EIFS, anvisningarna eller EU 2023/1162, som är kontrollerad som oförändrad sedan den antogs; den hänvisar till dataskyddsförordningen (ES-31) |
| Q6 | Kan ett elhandelsföretag få historik före leveransstart i rollen elhandelsföretag? | Besvarad: ingen sådan väg finns. Vägen är tillstånd som berättigad part; elleverantören får S02 och årsförbrukning |
| Q7 | Samma UTILTS-dokument-id igen? | Besvarad: negativt APERAK 42, fält 203 (MV-11) |
| Q8 | Bevarandetid för råfiler, mätvärden och ärenden? | **Öppen, för bolagets jurist.** Golv: historik tre år (EL-38). Räkenskapsinformation sju år (GOV-17). EIFS 1 kap. 3 § sex år utan angiven adressat. Tak för personuppgifter: dataskyddsförordningen |
| Q9 | Får ett Z14 efter tre veckor godtas? | Besvarad i sak: nej, om kundens godkännande (`DTM+693`) ligger efter fristen. Se D11 |
| Q10 | Application Reference och rollkod stämmer inte överens: vilket fält? | Delvis. PRODAT: ingen ERC-kod; APERAK-svarets UNB bär den kod det borde ha varit (ACK-32). UTILTS: 311 och 509 är skilda huvudkontroller, ingen korskontroll är föreskriven. Förslag: fält 509 |
| Q11 | Är "dagar" kalenderdagar? | Delvis. Lagen (1930:173) reglerar bara frister i veckor, månader och år, och flyttar en sista dag från helg till nästa vardag (GOV-18, GOV-19). Frister i dagar har ingen lagregel; EIFS och ellagen skriver ut "vardagar" där det avses, så obestämd "dag" läses som kalenderdag |
| Q12 | Rättslig grund för 14-dagarsregeln för Z03L? | Besvarad: ellagen 9 kap. 2 § andra stycket (EL-35). Gränsen 14 månader finns inte i någon författning, bara som teknisk kontroll i PRODAT-anvisningen och i handboken (EL-20) |
| Q13 | Vilken Application Reference kräver testsystemet i ESCO-fallen för PRODAT? | Besvarad: `23-DGI-PRODAT` (testdata PRODAT el, fält 311 i spegelfallen 4.6.1, 4.7.1, 6.2.x, 6.3.1; bilaga B6) |
| Q14 | Ska syftet "Giltigt tillstånd saknas" (EIFS 12 kap. 8 §) kunna sändas i Z13, och med vilken kod? | **Öppen, för Ei och Svenska kraftnät.** Fält 323 (`CCI++Z24`) tillåter bara B71–B76 i 26.A och 27.A; B77 hör till fält 324. EU 2023/1162 har ingen lista |
| Q15 | Orsakskod i Z18 och Z15 vid avslut på ESCO:s begäran? | Besvarad: B80; B79 när kunden själv återkallat (testdata, handboken och anvisningens kodtext; anvisningens exempel är fel). Se ES-13 |
| Q16 | Energidelningstillstånd skapade med `S17` före 2027-04-01: avslutas de med `S17` eller `S19`? | **Öppen.** 27.A saknar övergångsregel |
| Q17 | Tas `E2SE6A` emot i två veckor efter 2027-04-01? | Besvarad: ja. T §1.4 gäller, och rev 7 (2026-12-03) har tagit bort den fotnot som sa emot. Tabellen i T §2.2 anger nu `E2SE7A` från 2027-04-01 |
| Q18 | Räknas 21-dagarsfristen för ny Z13 från den ursprungliga Z13 eller från Z14N? | **Öppen**; läsningen här är från Z13 |
| Q19 | UTILTS med upplösning dygn: ett dygn per transaktion (U §3.6.18) eller upp till en kalendermånad (U Bil. 2)? | **Öppen**; mottagningen godtar båda |
| Q20 | Med vilka meddelanden anmäler ett företag som elproducenten utsett start och avslut? | **Delvis.** Styrkt: Ediel krävs; mätvärden med rollkod DGI och `23-DGI-E66-S/-T` (ES-33). **Öppet, för Svenska kraftnät:** om Z13/Z18 används, med vilken transaktionstyp och riktning, och om kundens godkännande och treveckorsfristen gäller |
| Q21 | Från när räknas 40 kalenderdagar för byte av mätmetod? | Besvarad: från mottagen fullständig anmälan (EIFS 11 kap. 11 §; H §4.3.5). H §10.2.1 avviker och har lägre rang |
| Q22 | Felkod när PRODAT kommit till fel aktör fast `NAD+DO` är riktigt ifyllt? | **Delvis.** Styrkt: negativt APERAK; fel i själva fältet ger ERC 42 med fält 208 (ID-05). **Öppet, för Svenska kraftnät:** koden när fältet är riktigt men filen hamnat hos fel aktör (42/208, 40/107 eller 40/110), avsändaridentiteten i svaret, och motsvarande för UTILTS |
| Q23 | Ska positivt CONTRL sändas även när avsändaren inte begärt det? | Besvarad: ja. T §2.1: mottagaren ska alltid svara med CONTRL. Handboken och testfall 1.5.1 är svagare källor (ACK-01) |
| Q24 | Kräver Z04A bilateral överenskommelse? | **Öppen, för Svenska kraftnät.** P §2.6 säger ja; EIFS 11 kap. 12 § gör meddelandet obligatoriskt. Till dess: tas alltid emot |
| Q25 | Fältnummer för enhet i negativt APERAK på UTILTS: 264 eller 264a? | **Öppen, för Svenska kraftnät.** Anvisningen har 264, exempelsamlingarna 264a. Till dess: sänd 264, ta emot båda |
| Q26 | Vad gäller när spärrkontrollen av en motparts certifikat inte kan göras? | **Öppen, för Svenska kraftnät.** Certifikatpolicyn (2005): godta inte. Tekniska reglerna: använd föregående spärrlista och larma. Se TR-25 |
| Q27 | Vilket av testfallen 1.1.1 och 3.1.1 är frivilligt? | **Öppen; kontrolleras i portalen.** Testhandledningen och testdatafilen säger olika |
| Q28 | Vad innebär lagbytet 2027-01-01 för Ediel? | **Delvis öppen.** Klart: Ei:s föreskrifter gäller oförändrat; Z03L fortsatt 14 dagar före (branschvägledning); Z04L inom 24 timmar; ingen ny Ediel-version vid årsskiftet. **Öppet:** med vilket meddelande en uppsägning anmäls samma dag (EML 12 kap. 12 §) — ingenting är publicerat; och vilka förutsättningar som gäller för att avvisa ett Z04A efter 2027-07-01 (kommer i handboken 2027-04-01) |
| Q29 | Behövs ett certifikat per bolag, eller räcker ett för plattformen som ombud? | **Öppen, för Svenska kraftnät.** Certifikatet knyts till aktör eller ombud och till e-postadressen (TR-13, TR-26) |
| Q30 | Får ett PRODAT (annat än Z01) avvisas för att kvittensbegäran saknas? | **Öppen, för Svenska kraftnät.** T §2.2 s. 18: utelämnad begäran är inget fel. P Bil. 4 s. 122: meddelandet får avvisas om fältet saknas. Till dess: avvisas inte (ACK-24) |

Motsägelser i och mellan källorna är förtecknade i bilagorna (B1 §6, B2 §6, B3 §6, B4 §6, B5 §6). Huvudregeln för systemet är att sända enligt den strängaste läsningen och ta emot enligt den mest tillåtande.

**Designbeslut att fatta före utveckling**

| # | Beslut | Förslag |
|---|---|---|
| D1 | Var går gränsen mellan "avvisa" och "handläggning utan kvittens"? | Ett entydigt bundet meddelande med okänd anläggning, okänt ärende eller okänd kund avvisas med kvittens (ACK-T25, ACK-T26, ACK-T30, ACK-T33). PRODAT som inte kan bindas till något bolag får negativt APERAK och läggs i handläggning (ID-05). Bara UTILTS och kvittenser som inte kan bindas hålls utan affärskvittens |
| D2 | Ska CONTRL sändas på en överföring som inte kan bindas till ett bolag? | Ja, om syntaxen kan prövas och mottagar-id tillhör plattformen i någon miljö; annars inte |
| D3 | Lagringsform för mätvärden | Decimaltal med exakt precision, aldrig flyttal; tid i UTC |
| D4 | Hur fakturering reagerar på ny aktuell revision efter fakturering | Händelse till faktureringen; korrigering sker där |
| D5 | Gallring per syfte för ESCO-data | Regel per syfteskod, beslutad av bolaget (jfr Q5) |
| D6 | Identiteter i test | Tre fall: systemtest med plattformens eget test-id (92xxx); aktörstest med bolagets riktiga id mot 91100 på produktionsadressen, utan testflagga; bilateralt test enligt överenskommelse om flagga (TEST-04, TEST-10, TEST-21, TEST-22) |
| D7 | Hur ombudsrelationer läggs upp och styrks | Uttrycklig post med underlag och giltighetstid, godkänd av båda bolagen |
| D8 | Teckenkonvertering av namn | Enligt tabellen i T §6.1.1, med originalet sparat |
| D9 | Beredskap för 27.A | Regelkatalogen byggs för parallella utgåvor från början (GOV-02, GOV-08) |
| D10 | ERC-kod vid löpnummerfel i PRODAT | Funktion `27` med ERC 42 och fält 314; källan anger ingen kod (ACK-07) |
| D11 | Z14 vars godkännande ligger mer än tre veckor efter Z13 | Positivt APERAK om meddelandet är formellt riktigt och ärendet känt, men tillstånd skapas först när handläggaren stämt av med nätföretaget. Prövas på `DTM+693` |
| D12 | UNB-referens vid omsändning efter transportfel | Samma fil och samma referens; källan föreskriver inte detta |
| D13 | Äldre mätvärde som kommer efter nyare | Sparas som historik, blir inte aktuellt (MV-07) |
| D14 | Uppföljning av utebliven kvittens för ESCO:s Z13 och Z18 | Samma rutin som för elhandelsföretaget, fast föreskriften inte kräver det (GOV-05) |
| D15 | Bilaterala överenskommelser | Uttrycklig inställning per bolag och motpart. Utan den **sänds** inte Z06E utom vid dödsfall, Z08LK, `Z25`, E73/E74 eller fritext (EL-31, GOV-H03, GOV-H04). Inställningen stoppar aldrig mottagning av Z04A (Q24) |

---

# 6. Bilagor och läskvitto

## 6.1 Bilagor

Bilagorna är läsrapporterna från den fullständiga genomläsningen. Varje bilaga börjar med ett läskvitto (dokument, antal rader, lästa radintervall, delar som bara kunde läsas delvis) och innehåller de fullständiga tabeller som huvudtexten hänvisar till. Där en bilaga skriver "utkastet" eller "specifikationen" i en rättelse avses denna specifikation före rättelserna; rättelserna är införda här. I bilagor skrivna före den slutliga numreringen kan enstaka förslag till krav-ID avvika; ID:n i avsnitt 1 gäller. Person-, organisations- och anläggningsnummer i bilagorna är de påhittade exempeluppgifterna ur Svenska kraftnäts publicerade anvisningar och testdata, inte verkliga kunduppgifter. Filnamn som `clean/…` och `att/…` avser de textutdrag av de bifogade dokumenten som läsningen gjordes på.

| Bilaga | Dokument | Innehåll som huvudtexten hänvisar till |
|---|---|---|
| [B1](bilagor/B1_UTILTS_25-A-5.md) | UTILTS & APERAK 25-A-5, svensk och engelsk | Application Reference per typ (§5.1); fälttabeller för alla typer (§5.2–5.4); segmentbeskrivning (§5.5); APERAK (§5.6); UTILTS efter Z06F (§5.7); anvisningskontroll Bilaga 1 (§5.8); funktionskontroll Bilaga 2 (§5.9) |
| [B2](bilagor/B2_Elmarknadshandboken_26B.md) | Svensk Elmarknadshandbok 26B och processkartorna | Tidsfrister, ärendereferenser och tillståndsövergångar per process; produktkoder |
| [B3](bilagor/B3_Testhandledningar_TGT_AGT.md) | Systemtest TGT 6.0.6 (svensk och engelsk), aktörstest PRODAT 5.0.2 och UTILTS 5.0.0, NBS, testdata gas | Förteckning över alla testfall per roll (§5.1–5.5); testdata (§5.6); vad NBS innebär för rollerna (§5.7) |
| [B4](bilagor/B4_PRODAT_tekniska_regler_AI.md) | PRODAT 26.A rev 4, PRODAT 27.A, generella tekniska regler 24.A.6, APERAK 05.B.5, AI-listan 14.A.3, Excel-matrisen | Fältmatris med D-villkor (§5.1); segment (§5.2); koder (§5.3); APERAK (§5.4); kontroller (§5.5); produktkoder (§5.6); minsta meddelande per typ (§5.7); exempel (§5.8); bilaterala överenskommelser (§5.10); 27.A rad för rad (§5.11); UNB, CONTRL, MIME (§5.12); AI- och BI-lista (§5.13) |
| [B5](bilagor/B5_Exempel_kodlistor_EIFS.md) | EIFS 2025:1, UTILTS exempelsamlingar (objekt och aggregerade serier), tidsserieprodukter, räkneverkskoder | Alla exempel (§5.1–5.4); tidsserieprodukter (§5.5); räkneverkskoder (§5.6); paragrafer i EIFS som rör rollerna (§5.7) |
| [B6](bilagor/B6_Testdata_el_CP_CPS.md) | Testdata systemtest PRODAT el 4-0-5 och UTILTS el 3-1-0 (alla flikar, alla celler); certifikatpolicy och CPS version 5 (hela) | Testdata per testfall (A2); krav ur testdata (A3); krav ur certifikatpolicyn (B3); avvikelser och motsägelser |
| [B7](bilagor/B7_Forfattningar.md), [B11](bilagor/B11_Forfattningar_omforsok_2027.md) | Ellagen, mätförordningen, förordning 2023:242, bokföringslagen, EU 2023/1162, EIFS 2024:2; lagen om beräkning av lagstadgad tid; EU 2026/855; elmarknadslagen och elsystemförordningen (från 2027); branschvägledning om lagbytet | Källkvitto med förbehåll; ordagranna lydelser; svar per fråga; övriga regler; kommande ändringar med tabell gammalt → nytt lagrum (B7 avsnitt D); 46 regelrader med startdatum (B11 avsnitt C) |
| [B8](bilagor/B8_Dubbelkontroll.md), [B9](bilagor/B9_Dubbelkontroll_PRODAT_tekniska_regler.md), [B10](bilagor/B10_Dubbelkontroll_UTILTS_handbok_test.md) | Oberoende kontrolläsningar av denna specifikation mot källtexterna, i tre omgångar | Omfattning; funna fel; osäkert; felaktiga hänvisningar; interna motsägelser; kontrollerade krav som stämde |

Jämförelsen mellan denna specifikation och koden i Gridex OPS står i [GAPANALYS.md](GAPANALYS.md), med fyra delrapporter under `gap/` och körda prov under `bevis/gap/`. Specifikationen själv är fristående från koden.

## 6.2 Dokument lästa utanför bilagorna

| ID | Dokument | Läst | Vad det ger |
|---|---|---|---|
| TEST-45 | Testfall för ombud, 2023-02-08 | hela | Det finns inget aktörstest för rollen ombud. Ett system som tar emot E66 testas som leverantör (U2.1.x, U2.2.x); godkännande av ombud sker manuellt via Ediel kundtjänst |
| TEST-46 | Testdata PRODAT el 4-0-5 | alla flikar, alla celler (bilaga B6) | Testkund 70–75: 8.1.1 Z13V/Z14V med två anläggningar och var sitt tillstånds-id; 8.1.2 Z14N med `Z96` och A13; 8.1.3 Z13VH/Z14VH med `S18`, produktion (E18) och A74; 9.1.1 Z15V med A75 och B79 och fast tillstånds-id; 9.2.1 Z15V med avsiktligt ogiltiga koder (`Z75`, `Z79`) som ska avvisas; 9.1.2 Z18V → Z15V med B80. Application Reference `23-DGI-PRODAT` |
| TEST-47 | Testdata UTILTS el 3-1-0 (v2026) | alla flikar, alla celler (bilaga B6) | U3.1.1 med `23-DGI-E66-S`; U3.1.2, U3.2.1, U3.2.2 med `23-DGI-E66-T`; rollkod `DGI`, anledning `E23` (elleverantör `E88`); fasta testanläggningar i nätområde `TES` |
| TR-24 | Certifikatpolicy och CPS, version 5 (2005) | hela (bilaga B6) | Spärrlista publiceras minst dagligen; certifikat gäller högst fem år; den som förlitar sig på ett certifikat ska kontrollera äkthet och spärr; innehavaren skyddar nyckel och PIN och anmäler misstänkt röjande omedelbart. Tekniska detaljer (utfärdare, katalogadress, nyckellängd, hur PIN levereras) är föråldrade och ersatta av de tekniska reglerna; åtagandena för innehavare och förlitande part står kvar (TR-25, TR-26) |

## 6.3 Kontroll och kvarstående luckor

**Dubbelkontroll (bilaga B8).** Alla 113 rader i 1.2 och alla föreskriftskrav är kontrollerade ordagrant mot källtext, föreskriftskraven mot Ei:s tryckta original. I 1.3 är kvittensraderna, frist- och felkodsraderna och ett stickprov kontrollerade. Åtta sakfel, tolv felaktiga sid- eller avsnittshänvisningar och fem avvikande acceptanstester hittades och är rättade här. En andra kontroll tog alla 85 tilläggskrav ur PRODAT-anvisningen, de tekniska reglerna och AI-listan: fem avvikelser (ingen i frist, kod eller roll) och tretton hänvisningar rättade. En tredje kontroll tog 112 tilläggskrav ur UTILTS-anvisningen, handboken, testhandledningarna och exempelsamlingarna: inget fel i frist, kod eller fältnummer; tio andra sakfel (mest "ska" där källan säger "bör" eller "om möjligt") och fjorton hänvisningar rättade. Kodlistorna för tidsserieprodukter och räkneverk stämmer med bilaga B5. Fältmatrisen i bilaga B4 är jämförd cell för cell mot Excel-filen (1 001 celler, inga skillnader), och skillnaderna mot 27.A är bekräftade med en egen diff. Segmentantal, referenser mellan UNB och UNZ och kontrollsiffror i exemplen är kontrollerade maskinellt.

**Inte kontrolläst en andra gång:** TEST-48 och TEST-49 (ur testdata), kraven ur lag och EU-förordning (GOV-16–17, EL-35–39, ES-30–33), och den äldre översikten över föreskrifter och tidsserieprodukter från 2013. De vilar på den första läsningen.

**Författningsläsningen (bilagorna B7 och B11).** Efter ett andra försök är följande läst: EU 2023/1162 (oförändrad; rättelsen gäller bara den italienska versionen), SFS 2026:1298 (låter ändringslagen 2025:1345 utgå; ändrar ingen gällande paragraf), lagen (1930:173) om beräkning av lagstadgad tid, rådets förordning 1182/71, EU 2026/855, Ei:s förteckning över gällande föreskrifter (EIFS 2025:1 och 2024:2 är inte ändrade), och de kapitel i elmarknadslagen och elsystemförordningen som rör energidelning, aggregering, fakturering och tillsyn. **Kvarstående luckor:** EUR-Lex gick inte att nå, så uppgifterna om EU-akterna kommer från Publikationsbyråns databas; presentationerna från konferensen om de nya lagarna (november 2026) kräver inloggning; handboken för 2027 är inte publicerad. Texterna är Regeringskansliets konsoliderade version, inte den tryckta författningssamlingen.

**Ny revision av de tekniska reglerna.** Svenska kraftnät publicerade 24.A rev 7 den 2026-12-03, efter att rev 6 lästs och kontrollerats. Rev 7 är hämtad från portalen och jämförd rad för rad mot rev 6. Sakliga ändringar: certifikat utfärdade från 2027-01-07 gäller två år i stället för fem; tabellen över UNH-koder har fått `E2SE7A` från 2027-04-01 och fotnoten om `E2SE5A` är borta; "balansansvarig" heter nu "balansansvarig part"; "timvärden" är ändrat till "kvartsvärden"; länkar är uppdaterade. Reglerna om CONTRL, APERAK, kuvert, adressering och kryptering är oförändrade. Sidhänvisningar till T i regelmatrisen avser rev 6 och kan ligga någon sida fel i rev 7. PRODAT 26.A, PRODAT 27.A, UTILTS 25-A-5, Excel-matrisen och AI-listan på portalen är samma dag kontrollerade med hash och oförändrade.

**De fem filer som laddades upp sist** (PRODAT 27-A, PRODAT 26-A i två kopior, AGT PRODAT 5.0.2, EIFS 2025:1) är byte för byte lika filer som redan lästs; EIFS-texten är dessutom jämförd ord för ord mot det utdrag regelmatrisen bygger på, utan skillnader.
