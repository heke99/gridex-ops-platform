# Kravspecifikation och systemdesign: svenskt Ediel-system för flera bolag

**Granskningsdatum:** 2026-12-03. **Roller:** elhandelsföretag (rollkod DDQ) och energitjänsteföretag, ESCO (rollkod DGI), svensk elmarknad. **Form:** fristående underlag; ingen jämförelse med befintlig kod.

## Läsanvisning och avgränsning

Krav har stabila ID:n. Varje krav är märkt:

| Märkning | Betydelse |
|---|---|
| **B** | Bindande regel: föreskrift (EIFS) |
| **T** | Teknisk anvisning från Svenska kraftnät (Ediel-anvisning). Bindande genom EIFS 2025:1 1 kap. 4 § femte stycket: meddelanden ska rapporteras i av Svenska kraftnät godkända format |
| **H** | Svensk Elmarknadshandbok. "Ska" i handboken markerar krav, "bör/kan" rekommendation (H §0.1.1) |
| **R** | Rekommendation i källan |
| **TEST** | Krav i testhandledning för aktörs- eller systemtest |
| **D** | Föreslaget designbeslut, inte en marknadsregel |

**Inte läst, och därför inte kravställt i detalj:** kommissionens genomförandeförordning (EU) 2023/1162 i original; ellagen och mätförordningen i original; UTILTS segmentbeskrivning §3.9 utöver vad fälttabellen §3.7.2 och de officiella exemplen visar; handbokens kap. 4 och 6–7 utöver enstaka avsnitt; testfallens innehåll i TGT/AGT (endast förteckningen är läst). Gas, NBS/XML mot eSett, MSCONS, DELFOR och ECP ligger utanför. Öppna frågor står i avsnitt 5.3.

---

# 1. Källregister och regelmatris

## 1.1 Källregister

Kontrollerat 2026-12-03 mot utgivarnas webbplatser. "Hash lika" betyder att den bifogade filen är identisk med den publicerade.

| Kort | Dokument | Version, datum | Giltig | Länk | Typ |
|---|---|---|---|---|---|
| EIFS | Ei:s föreskrifter och allmänna råd om mätning och rapportering av överförd el | EIFS 2025:1, beslutad 2025-04-08 | fr o m 2025-06-01; ersätter EIFS 2023:1, som gäller för mätvärden före det datumet | [ei.se](https://ei.se/om-oss/publikationer/publikationer/foreskrifter-el/2025/foreskrift-eifs-20251) | B |
| EiT | Ei: Tillgång till mätvärden (vägledning; EU 2023/1162 tillämpas från 2025-01-05) | granskad 2026-01-05 | — | [ei.se](https://ei.se/bransch/matning-av-el/tillgang-till-matvarden) | vägledning |
| T | Ediel-anvisning Generella tekniska regler | 24.A rev 6, 2026-02-20 | fr o m 2024-04-01 / 2024-10-01 | [Document/3314](https://www.ediel.se/Portal/Document/3314) (hash lika) | T |
| P | Ediel-anvisning PRODAT och APERAK | 26.A/16.B rev 4, 2026-11-04 | fr o m 2026-04-01; UNH-kod E2SE6A | [Document/3338](https://www.ediel.se/Portal/Document/3338) | T |
| PX | Uppgifter i PRODAT 26-A (Excel) | april 2026 | med 26.A | [Document/3361](https://www.ediel.se/Portal/Document/3361) | T |
| U | Ediel-anvisning UTILTS & APERAK (svensk) | 25-A-5, 2026-10-01 | fr o m 2026-10-01; UNH-kod E5SE5A | [Document/3364](https://www.ediel.se/Portal/Document/3364) | T |
| UX | UTILTS exempelsamling per objekt | E5SE5A rev 1, 2025-04-30 | — | [Document/3336](https://www.ediel.se/Portal/Document/3336) | exempel |
| AI | AI-listan | 14-A-3, 2025-04-01 | fr o m 2025-10-01 | [Document/3344](https://www.ediel.se/Portal/Document/3344) (hash lika) | T |
| KL | Tidsserieprodukter 2026-09-28; räkneverkskoder v1.7 | — | — | [2702](https://www.ediel.se/Portal/Document/2702), [2882](https://www.ediel.se/Portal/Document/2882) | kodlistor |
| H | Svensk Elmarknadshandbok | utgåva 26B, 2026-10-01 | aktuell utgåva | [NEMHB.pdf](https://www.elmarknadshandboken.se/Dokumentation/Texter/NEMHB.pdf) (hash lika) | H |
| AGT | Testhandledning aktörtest PRODAT 5.0.2 (2025-05-22), UTILTS 5.0.0 (2025-04-25) | — | — | [aktörtest](https://www.ediel.se/Info/aktortest) | TEST |
| TGT | Testhandledning systemtest PRODAT/UTILTS/APERAK 6.0.6 (2026-08-27) | — | — | [systemtest](https://www.ediel.se/Info/systemtest) | TEST |

**Profiler som gäller i dag**

| Meddelande | UNH | Gäller |
|---|---|---|
| PRODAT | `PRODAT:D:97A:UN:E2SE6A` | sedan 2026-04-01 (T §2.2; P §2.6) |
| APERAK på PRODAT | `APERAK:D:96A:UN:E2SE6A` | samma |
| UTILTS | `UTILTS:D:02B:UN:E5SE5A` | sedan 2025-06-01; utgåva 25-A-5 från 2026-10-01 (T §2.2; U omslag) |
| APERAK på UTILTS | `APERAK:D:04A:UN:E5SE5A` | samma (UX) |
| CONTRL | `CONTRL:2:2:UN:EDIEL2` | T §2.1.3 |

**Övergång och rättelser.** UTILTS: aktuell och föregående version tillåts under två veckors övergång (U Bilaga 1, s. 121); övergången till 25-A-5 löpte ut i oktober 2026. Edielportalen listar fortfarande även 25-A-3 under UTILTS; eftersom UNH-koden är densamma syns skillnaden inte i filen (fråga Q1). PRODAT Bilaga 4 anger `E2SE5A` som giltig version för el, i strid med P §2.6 och T §2.2 som anger `E2SE6A`; det är ett fel i källan och `E2SE6A` gäller (fråga Q2). `E2SE5A` upphörde 2026-04-01 (T §2.2 not 2).

**Publicerat men inte i kraft — hålls utanför dagens krav**

| Datum | Ändring | Källa |
|---|---|---|
| 2027-01-01 | Energidelning får användas med dagens PRODAT-typer | P §2.3 |
| 2027-04-01 | PRODAT 27.A, UNH-kod `E2SE7A`, transaktionstyp `S19` | [Document/3378](https://www.ediel.se/Portal/Document/3378) |
| 2027-07-01 | Sistahandsleverantör ersätter anvisad elleverantör | P27 §1.7 |
| 2027-01-01 | EIFS 2026:8 (innehåll i elnätsfaktura) — berör inte Ediel-meddelanden | H kap. 9 |

Kravet på systemet i dag är bara att regelkatalogen kan bära flera utgåvor med giltighetstid (krav GOV-02).

## 1.2 Regelmatris

Kolumnen *Roll*: EL = elhandelsföretag, ES = energitjänsteföretag, A = alla.

### Styrning (GOV)

| ID | Typ | Källa | Roll | Utlösande villkor | Förväntat utfall |
|---|---|---|---|---|---|
| GOV-01 | B | EIFS 1 kap. 4 § | A | Rapporter, anmälningar och underrättelser till elleverantör, balansansvarig, nätföretag | Sker elektroniskt i Ediel, i av Svenska kraftnät vid var tid godkända format |
| GOV-02 | D | T §1.4; P §1.5 | A | Ny utgåva eller revision publiceras | Regelkatalogen bär flera utgåvor med giltig-från/till; varje behandlat meddelande sparar vilken utgåva det prövades mot |
| GOV-03 | B | EIFS 1 kap. 2 § | A | Tid anges | Mätvärden registreras i svensk normaltid utan sommartid. Tidpunkter för insamling, beräkning och rapportering anges i aktuell tid. Vardag = inte lördag, söndag, allmän helgdag, midsommar-, jul- eller nyårsafton |
| GOV-04 | B | EIFS 1 kap. 4 § | A | Meddelande mottaget | Kvitteras inom 30 minuter efter att det kommit mottagaren tillhanda |
| GOV-05 | B | EIFS 1 kap. 4 § | A | Eget meddelande saknar kvittens | Mottagaren uppmärksammas inom tre vardagar; avsändaren ska kunna visa att meddelandet sändes i tid och att kvittens kontrollerats |
| GOV-06 | T | T §7.7 | A | All trafik | Utväxlingslogg (tid, parter, UNB-referens, typ, kvittensstatus) sparas minst 30 dagar |
| GOV-07 | T | T §7.8 | A | Drift | Klockan avviker högst ±2 sekunder |

### Identitet och bolag (ID)

| ID | Typ | Källa | Roll | Villkor | Utfall |
|---|---|---|---|---|---|
| ID-01 | T | T §5.1 | A | Bolag registreras | Ett Ediel-id per juridisk person oavsett antal roller |
| ID-02 | T | T §5.2.3 | A | Meddelande byggs eller tas emot | Rollen står i UNB Application Reference: `23-DDQ-PRODAT`, `23-DGI-PRODAT`, `23-<roll>-<typ>-<T/S>` |
| ID-03 | T | T §5.2.2 | A | Ombud används | Ombudets id i UNB; juridisk part i NAD. Systemet håller isär teknisk och juridisk part |
| ID-04 | D | — | A | Varje post | Bärs av nyckeln (bolag, miljö, roll) |
| ID-05 | D | — | A | Inkommande fil kan inte knytas entydigt till ett bolag, en roll och en miljö | Filen hålls för handläggning; ingen affärskvittens skapas och ingen effekt registreras |
| ID-06 | T | T §4.2 | A | UNB 0035 | `1` endast i test, utelämnas i produktion |
| ID-07 | D | T §4.2 | A | Testflagga och mottagande miljö stämmer inte | Filen hålls |
| ID-08 | B | EIFS 12 kap. 6 § | ES | ESCO identifieras hos nätföretaget | Sker genom Ediel-systemets kontaktvägar och förutsätter godkänd Ediel-aktör |

### Transport (TR)

| ID | Typ | Källa | Villkor | Utfall |
|---|---|---|---|---|
| TR-01 | T | T §3.1, Bil. A.1.1 | Sändning | En bilaga per mail = en överföring; `Content-Type: application/EDIFACT`, base64, inte multipart |
| TR-02 | T | T §3.1, Bil. A.2 | Förbindelse | TLS 1.2 eller senare, tvingad |
| TR-03 | T | T §3.1, Bil. A.3 | PRODAT sänds | S/MIME-krypteras med mottagarens samtliga giltiga certifikat; kvittenser krypteras inte |
| TR-04 | T | T Bil. A.3.2.1 | Certifikat saknas eller går inte att hämta | PRODAT får sändas i klartext, med larm |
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
| ENV-05 | T | T §6 | Identitetsfält | Versaler, inga blanktecken, inga å/ä/ö |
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
| ACK-01 | T | T §2.1 | A | Överföring mottagen (inte CONTRL) | CONTRL sänds, normalt inom 3 min, senast 30 min. Sänds även på APERAK och UTILTS-ERR |
| ACK-02 | T | T §2.1.3 | A | CONTRL byggs | Ett UCI med originalets UNB-referens (högst 14 tecken), avsändare, mottagare och kod `1` eller `4`; UNB 0031 utelämnas; Application Reference som originalet |
| ACK-03 | T | T §2.1 | A | Negativt CONTRL mottaget, eller inget inom 30 min | Larm |
| ACK-04 | T | T §2.2; P §3.2 | A | PRODAT (utom Z01) eller UTILTS mottaget | APERAK inom 30 min; negativ kvittens sänds även om kvittens inte begärts |
| ACK-05 | T | T §2.2 | A | Kvittens sänd | Positivt får inte följas av negativt på samma meddelande, eller omvänt |
| ACK-06 | T | P §3.2 | A | PRODAT med flera anläggningar, en felaktig | Den felaktiga avvisas, övriga godkänns |
| ACK-07 | T | P §3.3; Bil. 4 | A | PRODAT-huvud oläsligt eller löpnummer (fält 314) fel | APERAK med BGM-funktion `27`: hela meddelandet avvisas |
| ACK-08 | T | P §3.3 | A | APERAK på PRODAT byggs | `RFF+ACW` = originalets BGM-id; per anläggning ERC 100/40/41/42, FTX med fältnummer eller kod 100–110 och fast text, `RFF+Z07`, `RFF+LI` |
| ACK-09 | T | P §3.3 | A | Samma BGM-id från samma avsändare igen | ERC 40, FTX 103 |
| ACK-10 | T | P §3.3 | A | Samma ärende igen (typ, anläggning, kund, leverantör, ärendereferens) | ERC 40, FTX 104 |
| ACK-11 | T | P §3.2 | A | Rättat PRODAT sänds efter negativt APERAK | Nytt BGM-id |
| ACK-12 | T | P §4.1 | A | Omsändning av samma fil | Bara om den inte kom fram; efter negativt CONTRL rättas och sänds hela meddelandet om |
| ACK-13 | T | U kap. 4; §5.2 | A | UTILTS: fel i huvudet | Ett negativt APERAK (BGM `313`) för hela meddelandet; inga fler kontroller |
| ACK-14 | T | U kap. 4; Bil. 1 | A | UTILTS-transaktion bryter mot anvisningen | Negativt APERAK för transaktionen: ERC `41` eller `42`, fältnummer i FTX |
| ACK-15 | T | U kap. 4; Bil. 2 | A | UTILTS-transaktion klarar anvisningen men kan inte lagras | UTILTS-ERR med avvisningsorsak |
| ACK-16 | T | U §5.2 | A | Övriga transaktioner | Positivt APERAK (BGM `312`, ERC `100`, "OK"); positiva och negativa blandas aldrig i samma APERAK |
| ACK-17 | T | U §5.2 | A | Positivt APERAK sänds | Betyder att transaktionen är mottagen och lagrad — lagring sker före kvittens |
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
| EL-05 | H | H §10.2.1 | Z03LK sänds | Senast inflyttsdagen, tidigast 14 månader före |
| EL-06 | B | EIFS 10 kap. 3 § | Avtal ångras eller leveransen ska inte ske | Återtagande (Z03C) sänds omedelbart; ska så långt möjligt vara nätföretaget tillhanda senast fyra kalenderdagar före start (övertagande) respektive senast samma dag (påbörjande) |
| EL-07 | B | EIFS 11 kap. 5 § | Nätföretaget har kontrollerat anmälan | Besked: fullständig och behandlas; fullständig men bevakas i väntan på nätavtal; eller felaktig med angivna fel. Motsvarar APERAK |
| EL-08 | B | EIFS 11 kap. 6 § | Fullständig anmälan mottagen | Bekräftelse (Z04) senast tredje dagen, med anläggningsadress, kund, mätare, siffror, konstant, register, tidslängd, rapporteringsfrekvens, avräkningsmetod, mätvärdesidentitet, starttid, årsförbrukning |
| EL-09 | B | EIFS 11 kap. 9 § | Annan leverantör tar över | Befintlig leverantör får besked (Z05) inom tre kalenderdagar med orsak och sluttidpunkt |
| EL-10 | B | EIFS 11 kap. 8 §, 10 § | Återtagande mottaget | Bekräftelse (Z04C) senast dagen före leveransstart (övertagande) eller inom tre kalenderdagar (påbörjande); befintlig leverantör får besked att leveransen kvarstår (Z05C) |
| EL-11 | B | EIFS 10 kap. 4 § | Byte av balansansvarig | Anmälan (Z09B) med anläggning, område, ny balansansvarig, starttid. H §10.2.1: senast en månad före |
| EL-12 | B | EIFS 10 kap. 5 §; 11 kap. 11 § | Avtal som kräver kvartsmätning ingås eller upphör | Anmälan (Z09F/Z09G). Nätföretaget meddelar ändringen (Z06F) omedelbart och senast inom 40 kalenderdagar |
| EL-13 | B | EIFS 10 kap. 2 §, 6 § | Avtal om mottagen produktion ingås eller upphör | Anmälan (Z03 respektive Z09D) |
| EL-14 | B | EIFS 11 kap. 12 §, 13 § | Uttag påbörjas utan anmälan; produktion matas in | Anvisad respektive mottagningspliktig leverantör får besked inom tre kalenderdagar (Z04A, Z04D) |
| EL-15 | H | H §10.2.1 | Avtal hävs | Z08H senast hävningsdagen; svar Z05L inom tre dagar |
| EL-16 | T | P §3.2 | Z04 kommer före positivt APERAK på Z03 | Inget fel; Z04 gäller som kvittens |
| EL-17 | T | P §3.2 | Anläggning avvisad i APERAK | Inget Z04 väntas på den; ärendet är avslutat som avvisat |
| EL-18 | B | EIFS 7 kap. 10 § | Leverans övertas eller påbörjas i månadsavräknad uttagspunkt | Uppskattad förbrukning (UTILTS S02) kommer senast tre kalenderdagar före övertagande, eller fyra vardagar efter påbörjande |

### Energitjänsteföretag (ES)

| ID | Typ | Källa | Villkor | Utfall |
|---|---|---|---|---|
| ES-01 | B | EIFS 12 kap. 8 § | ESCO vill ha tillgång till en elanvändares mätvärden | Meddelande via Ediel (Z13) med: nätföretagets och eget Ediel-id, elanvändarens identitet, start, slut eller tills vidare, riktning, energiprodukt, syfte, tidsplan för överföring |
| ES-02 | B | EIFS 12 kap. 8 § | Elanvändaren är inte fysisk person | Syfte behöver inte anges |
| ES-03 | T | P §2.2, Bil. 4 | Z13 byggs | Kund-id får inte vara födelsedatum; inget anläggnings-id; avtalsreferens obligatorisk; avsändaren förutsätts ha avtal med nätägaren |
| ES-04 | H | H §10.2.1; §11.3 | Z13V / Z13VH | V: start senast dagens datum. VH: start högst tre år tillbaka och senast gårdagen, slutdatum obligatoriskt och historiskt |
| ES-05 | B | EIFS 12 kap. 9 § | Tillstånd | Giltigt om godkänt för anläggningen av elektroniskt identifierad, behörig elanvändare, och bara om giltigt elnätsavtal finns för perioden |
| ES-06 | B | EIFS 12 kap. 10 § | Inget godkännande inom tre veckor | Tillståndet är ogiltigt (Z14N, status A76) |
| ES-07 | H | H §11.3.2–11.3.4 | Kunden godkänner en delmängd | Z14 innehåller bara godkända anläggningar; för nekade sänds inget |
| ES-08 | T | P §2.2, §2.6, Bil. 5 | Z14 V/VH mottaget | Per anläggning: id, nätområde, rapportstart (DTM 90), ev. slut (DTM 91), tidslängd, mätmetod, frekvens, riktning, status A74, tidsstämpel (DTM 693), tillståndets id (`RFF+Z09`), ärendereferens som i Z13 |
| ES-09 | T | P §2.6, Bil. 5 | Z14N mottaget | Transaktionstyp `Z96`, status A13 eller A76, inget anläggnings-id; kopplas på ärendereferensen |
| ES-10 | B | EIFS 12 kap. 8 § | Tillstånd godkänt | Rapportering börjar inom en kalendervecka, eller från angivet startdatum om det är senare; krävs byte av avräkningsmetod, senast inom 40 kalenderdagar |
| ES-11 | B | EIFS 12 kap. 10 § | Tillstånd avslutas av kund eller ESCO | Rapporteringen upphör vid nästkommande dygnsskifte |
| ES-12 | B | EIFS 12 kap. 10 § | Elnätsavtalet upphör | Tillståndet ska avslutas (Z15, E37) |
| ES-13 | H | H §11.4 | Avslut | ESCO sänder Z18 → Z15 B80. Kund återkallar → Z15 B79. Utflytt → Z15 E37, sänds dagen efter. Z15C återtar felaktigt avslut |
| ES-14 | H | H §11.3.6 | Z13 inte godkänd | Ny begäran tidigast efter 21 dagar; tillkommande anläggningar kräver ny Z13 |
| ES-15 | T | P §1.7 (25.A.2) | Annullering | Z13 och Z14 kan inte annulleras; undertyp C finns bara för Z15 |
| ES-16 | B | EIFS 7 kap. 3 §, 4 §, 8 § | Tillstånd aktivt | Enskilda mätvärden rapporteras även till godkända berättigade parter: kvartsmätta punkter senast kl 09.00 dagen efter mätdygnet; månadsavräknade på begäran |
| ES-17 | H | H §11.5; U §3.6.11 | Rapportering till ESCO | Sker som till elhandelsföretag och enligt Z14; E66 med anledning `E23` och rollkod `DGI` |

### UTILTS och mätvärden (UTL, MV)

| ID | Typ | Källa | Roll | Villkor | Utfall |
|---|---|---|---|---|---|
| UTL-01 | T | U §3.6.1; EIFS 1 kap. 2 § | A | Tid i UTILTS | Svensk normaltid, `DTM+735:?+0100:406`; ett dygn har 96 kvartar året om |
| UTL-02 | T | U §3.6.2 | A | Period | Från och med start till, inte med, slut; start ≠ slut |
| UTL-03 | T | U Bil. 1 | A | Meddelandedatum, leveransperiod (E66 m.fl.), registreringstid framåt i tiden | Negativt APERAK, kod 42 med fältnummer 205 / 245 / 512 |
| UTL-04 | T | U Bil. 2; §3.6.18 | A | Slut före start; kvart/tim-period över ett dygn utan att undantaget gäller; slut senare än registreringstid | UTILTS-ERR `E50` |
| UTL-05 | T | U Bil. 2 | A | Antal observationer stämmer inte med period och upplösning | UTILTS-ERR `E87` |
| UTL-06 | T | U §3.6.4; Bil. 2 | A | Kvartsvärde med fler än 3 decimaler; månadsavräknat värde med decimaler | UTILTS-ERR `E51` |
| UTL-07 | T | U Bil. 2 | A | Fel enhet / okänd anläggning / fel nätområde / okänd mätare / okänt register | `E73` / `E10` / `E49` / `E61` / `E62` |
| UTL-08 | T | U Bil. 2 | EL, ES | Anläggningen känd men perioden ligger utanför bolagets rätt i den aktuella rollen | UTILTS-ERR `E50` |
| UTL-09 | T | U §3.6.11 | EL / ES | E66 mottaget | Anledning `E88` till elleverantör, `E23` till energitjänsteföretag; en anledning per meddelande |
| UTL-10 | T | U §3.6.12 | A | `RFF+TN` saknas eller stämmer inte | Ingen avvisning; fältet används bara för koppling |
| UTL-11 | T | U §3.6.9 | A | Kvalitet | Ingen kod = godkänt; `56` beräknat (likställs med godkänt); `21` temporärt (ska ersättas); `46` saknas (värdet `NULL`) |
| MV-01 | B | EIFS 7 kap. 4 § | EL, ES | Kvartsmätt dygnsavräknad uttagspunkt | Värden väntas senast kl 09.00 dagen efter mätdygnet |
| MV-02 | B | EIFS 7 kap. 5 § | EL, ES | Slutliga värden saknas | Preliminära rapporteras och märks; slutliga senast tolfte dagen efter mätdygnet (trettionde vid platsbesök och säkring ≤ 63 A) |
| MV-03 | B | EIFS 7 kap. 7 § | EL | Månadsavräknad uttagspunkt | Värden väntas senast femte vardagen i månaden efter |
| MV-04 | B | EIFS 7 kap. 1 § | A | Rapportering | Mätarställning vid periodens början och slut (utom vid ström-/spänningstransformator); slutliga värden märkta beräknat eller uppmätt; bibehållen energiupplösning |
| MV-05 | B | EIFS 7 kap. 1 § allmänna råd | EL | Kvartsvärden rapporteras | Elleverantören är skyldig att ta emot och behandla kvartsvärden |
| MV-06 | T | U §3.6.14 | A | Ny transaktion för samma serie och period | Senaste registreringstidpunkt gäller; rättelser sänds som original (`BGM … +9`) |
| MV-07 | T | U §5.2 | A | Äldre transaktion kommer efter nyare | Får inte avvisas; lagras utan att bli aktuellt värde |
| MV-08 | T | U §3.6.6 | A | Rättelse inom 12 dagar | Tas alltid emot, oavsett om kvaliteten blir bättre eller sämre |
| MV-09 | T | U §3.6.6 | A | Aviseringspliktig rättelse med nyare registreringstid | Positivt APERAK även om avisering inte hunnit fram; ingen ny kvittens får sändas senare |
| MV-10 | B | EIFS 7 kap. 9 § | A | Fel i mätvärden | Nätföretaget redovisar orsak och korrigerar inom skälig tid (normalt 14 kalenderdagar, allmänt råd) |
| MV-11 | D | U Bil. 1 | A | Samma dokument-id och transaktions-id tas emot igen | Ingen ny revision; samma kvittens |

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
| Anmäla balansansvar, kvartsmätning, produktion, dödsfall (Z09 B/F/G/D/E) | **måste** (EL-11–13) | — | nätföretag |
| Begära tillgång till mätvärden (Z13 V/VH) | bara i rollen ESCO | **måste** för tillgång (ES-01) | nätföretag |
| Ta emot tillståndsbesked (Z14, Z15) | — | **måste** | nätföretag |
| Begära avslut av rapportering (Z18) | — | **måste** när kundavtalet upphör (ES-13) | nätföretag |
| Ta emot mätvärden per anläggning (E66) | ja, för leveransperioden | ja, för tillståndsperioden | nätföretag |
| Ta emot förbrukningsprognos (S02) | ja, som ny leverantör | — | nätföretag |
| Ta emot andelstal (S03, E31) | ja | — | nätföretag |
| Ta emot avräkningsvärden (S05) | ja | — | balansansvarig |
| Begära saknade mätvärden (E73) | efter överenskommelse | efter överenskommelse | nätföretag |
| Kvittera med CONTRL/APERAK/UTILTS-ERR | **måste** | **måste** | alla |
| AI-lista | får sända och ta emot | — | nätföretag |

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
| mottagen | APERAK 40/41/42 | avvisad → rättat ärende får nytt BGM-id (ACK-11) |
| mottagen eller godkänd | Z04 med samma ärendereferens | bekräftad (EL-16) |
| godkänd | inget Z04 efter tre dagar | larm |
| bekräftad | startdatum inträffar | leverans aktiv |
| godkänd eller bekräftad | Z03C sänt och Z04C mottaget | återtagen |
| aktiv | Z05 L/LK mottaget, slutdatum inträffar | leverans avslutad |
| avslutad (väntande) | Z05C mottaget | aktiv igen |

**Ändring och återkallelse.** Det finns ingen ändring av ett sänt Z03. Fel datum eller kund rättas genom återtagande (Z03C med samma ärendereferens) och ny anmälan. Fristen för återtagande står i EL-06. Ändrar nätföretaget start- eller sluttid efter besked från kunden ska leverantören underrättas omedelbart (EIFS 11 kap. 6 §); systemet ska ta emot ett nytt Z04 eller Z05 för ett redan bekräftat ärende och uppdatera datumet (fråga Q4 om exakt meddelandeform).

**Omförsök.** Tekniskt omförsök av samma fil är tillåtet bara när filen inte kom fram (ACK-12). Systemet ska därför skilja "ingen kvittens och transporten misslyckades" (sänd samma fil igen, samma UNB-referens) från "kvittens saknas trots levererad fil" (larm, ingen omsändning).

## 2.3 Leveransavslut och löpande ändringar (elhandelsföretag)

| Händelse | Meddelande | Riktning | Frist | Effekt i systemet |
|---|---|---|---|---|
| Annan leverantör tar över | Z05L | in | 3 kalenderdagar (EL-09) | leveransen får slutdatum |
| Kunden flyttar ut | Z05LK | in | så fort känt (H) | slutdatum; ev. kundstatus dödsfall |
| Avslut återtas | Z05C | in | före slutdatum (H) | slutdatum tas bort |
| Bolaget häver avtalet | Z08H → Z05L | ut → in | senast hävningsdagen; svar 3 dagar | slutdatum |
| Anvisad leverans | Z04A | in | 3 kalenderdagar (EL-14) | ny leverans skapas utan egen anmälan |
| Mottagningsplikt | Z04D | in | 3 kalenderdagar | ny mottagning av produktion |
| Struktur ändras med avläsning | Z06F | in | 10 dagar; 40 kalenderdagar vid mätmetodbyte | uppdatera; UTILTS följer |
| Struktur ändras utan avläsning | Z06G | in | 10 dagar | uppdatera |
| Mätarbyte | Z10M | in | 10 vardagar | ny mätare; två avläsningar följer |
| Dödsfall | Z06E in / Z09E ut | båda | så fort känt | kundstatus; manuell handläggning |
| Byte av balansansvarig | Z09B | ut | en månad före | — |
| Kvartsmätning önskas / upphör | Z09F / Z09G | ut | senast avtalsdagen | Z06F väntas inom 40 kalenderdagar |
| Produktionsavtal börjar / upphör | Z09D | ut | senast avtalsdagen | start **eller** slut, aldrig båda (fel 109) |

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
| Uppstår inte | Z14N A13 / A76 | Begäran avslutas som nekad; ny begäran spärras i 21 dagar | ES-09, ES-14 |
| Startdatum senare än begärt | Z14 `DTM+90` > Z13 | Z14 gäller | H §11.3.3 |
| Ändras | — | Ett tillstånd ändras inte. Annan upplösning, period eller fler anläggningar kräver ny Z13 | H §11.3.6 |
| Upphör på egen begäran | Z18 → Z15 B80 | Slut = `DTM+164` i Z15 | ES-13 |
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

**Historiska mätvärden.** Ett elhandelsföretag får värden för sin leveransperiod; UTILTS sänds bara till aktuell leverantör, inte till en framtida (U §3.6.14). Vill bolaget ha förbrukningshistorik före leveransstart finns ingen väg i rollen elhandelsföretag i de lästa källorna; vägen är ett tillstånd som berättigad part (Z13VH), vilket kräver rollen energitjänsteföretag (fråga Q6). Ett tillstånd ska omfatta värden från minst de tre föregående åren eller från nätavtalets start (EIFS 12 kap. 9 §), och Z13VH får gå högst tre år tillbaka (ES-04).

**Fortsatt användning efter upphört tillstånd.** Källorna reglerar att rapporteringen upphör (ES-11), inte hur länge redan mottagna värden får behållas. Det följer av syftet som angavs i Z13 (fält 323) och av dataskyddsreglerna, inte av Ediel-reglerna. Designbeslut: varje lagrat värde bär tillståndets id och syfte, och åtkomst efter upphörande styrs av en gallringsregel per syfte som bolaget fastställer (fråga Q5).

## 2.5 Rapportering av mätvärden

| Punkt | Till elhandelsföretag | Till energitjänsteföretag |
|---|---|---|
| Meddelande | E66, `23-DDQ-E66-T` eller `-S`, anledning `E88` | E66, `23-DGI-E66-T` eller `-S`, anledning `E23` |
| Kvartsmätt, dygnsavräknad | senast kl 09.00 dagen efter (MV-01) | samma (ES-16) |
| Månadsavräknad | femte vardagen i månaden efter (MV-03) | på begäran, senast vid nätföretagets debitering (EIFS 7 kap. 8 §) |
| Preliminära värden | märkta (kvalitet `21`); slutliga senast dag 12 (MV-02) | samma |
| Rättelser | tas emot enligt MV-06–MV-09 | samma |
| Uteblivna värden | bevakas; E73 där det är överenskommet | samma |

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
UNB+UNOC:3+<avs>:ZZ+<mott>:ZZ+<YYMMDD>:<HHmm>+<ref ≤14>++<Application Reference>++1[++1]'
UNH+<ref ≤14>+<typ>'
…
UNT+<antal segment inkl. UNH och UNT>+<samma ref>'
UNZ+<antal meddelanden>+<samma ref som UNB>'
```

`++1` efter Application Reference är begäran om CONTRL (0031); avslutande `++1` är testflaggan (0035). Filen sänds utan radbrytningar (TR-01); exemplen nedan är radbrutna för läsbarhet.

**Vad som stoppar vad**

| Fel | Omfattning | Svar | Giltiga syskon |
|---|---|---|---|
| Syntaxfel var som helst i filen (ENV-06–10) | hela överföringen | CONTRL `4` | stoppas |
| PRODAT: huvud oläsligt eller löpnummer fel | meddelandet | APERAK funktion `27` | övriga meddelanden i kuvertet fortsätter |
| PRODAT: fel på en anläggning | anläggningen | APERAK ERC 40/41/42 för den | fortsätter, får ERC 100 |
| UTILTS: fel i huvudet | meddelandet | negativt APERAK `313` | stoppas |
| UTILTS: anvisningsfel i transaktion | transaktionen | negativt APERAK | fortsätter |
| UTILTS: funktionsfel i transaktion | transaktionen | UTILTS-ERR | fortsätter |
| Bolag, roll eller miljö oklar | hela överföringen | CONTRL sänds om syntaxen kan prövas och avsändaren är entydig; ingen affärskvittens | hålls (ID-05) |

## 3.3 CONTRL

```
UNB+UNOC:3+22222:ZZ+11111:ZZ+261203:1005+C0000000000001++23-DDQ-PRODAT'
UNH+1+CONTRL:2:2:UN:EDIEL2'
UCI+A0000000000001+11111:ZZ+22222:ZZ+1'
UNT+3+1'
UNZ+1+C0000000000001'
```

UCI: originalets UNB-referens, originalets avsändare, originalets mottagare, `1` godkänt eller `4` avvisat. Matchning av mottaget CONTRL: UCI-referens + omvända parter + bolag + miljö.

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
| 93 | 211 | avtal slut | | Z04 | 217 | Z01 profil · Z02 tim · Z03 nätägaren avgör · Z04 kvart |
| 157 | 216 | giltig från | | Z12 | 222 | D · W · M · Q · Y |
| 90 / 91 | 302 / 321 | rapport start / slut | | Z14 | 242 / 506 | produktkod / `8716867000030` |
| 354 | 508 | tidslängd `15:806`, `1:802` | | Z15 | 254 | Z31 månad · Z32 dygn |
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

`NAD+UD+<kund-id>:<SE1|SE2|1>:260++<namn>[:<namn 2>]+<gata>[:<box>:<c/o>]+<ort>++<postnr>+<land>'`. Kund-id: personnummer 12 siffror (`SE2`), organisationsnummer 10 (`SE1`), födelsedatum 8 (`1`), eller nätägarens kundnummer (agentur `89`, ingen kvalificerare). Namn- och adressfält är 35 tecken; företagsnamn över 35 fortsätter i andra fältet; första adressfältet får inte vara tomt när ett senare är ifyllt (P Bilaga 3). Tecken utanför ISO 8859-1 konverteras före sändning enligt T §6.1.1 (rekommendation).

Den fullständiga matrisen över obligatoriska (R), villkorade (D) och frivilliga (O) fält per typ — 75 fält × 13 typer — finns i P §2.2 och PX och ska läsas in som data. Tolkningsregeln står i ACK-19.

### Exempel A — giltigt Z03L (bolag A, elhandelsföretag, test)

Syntetiskt; uppbyggt efter P Bilaga 5 (s. 128).

```
UNA:+.? '
UNB+UNOC:3+11111:ZZ+22222:ZZ+261203:1000+A0000000000001++23-DDQ-PRODAT++1++1'
UNH+1+PRODAT:D:97A:UN:E2SE6A'
BGM+Z03+A-Z03-000001+9+AB'
DTM+137:202612030900:203'
DTM+ZZZ:1:805'
NAD+FR+11111:160:SVK+++++++SE'
NAD+DO+22222:160:SVK+++++++SE'
LIN+1++735999000000000011:::9'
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

Förväntat: CONTRL `1` med `UCI+A0000000000001+11111:ZZ+22222:ZZ+1` (ACK-02); positivt APERAK med `RFF+ACW:A-Z03-000001`, `ERC+100::260`, `FTX+AAO+++OK`, `RFF+Z07:735999000000000011`, `RFF+LI:A-CASE-0001` (ACK-08); därefter Z04 med `RFF+LI:A-CASE-0001` senast tredje dagen (EL-08).

### Exempel B — två anläggningar, en felaktig

Mottaget Z04 till bolag A med `LIN+1` (anläggning …0011, komplett) och `LIN+2` (anläggning …0028, nätområde saknas). Systemet svarar:

```
UNH+1+APERAK:D:96A:UN:E2SE6A'
BGM+++34'
DTM+137:202612031012:203'
RFF+ACW:N-Z04-555'
NAD+FR+11111:160:SVK+++++++SE'
NAD+DO+22222:160:SVK+++++++SE'
ERC+100::260'
FTX+AAO+++OK'
RFF+Z07:735999000000000011'
RFF+LI:A-CASE-0001'
ERC+41::260'
FTX+AAO++260::260+Nätområdesid saknas'
RFF+Z07:735999000000000028'
RFF+LI:A-CASE-0002'
UNT+14+1'
```

Förankring: en felaktig anläggning avvisas och övriga godkänns (ACK-06); funktion `34` eftersom minst en anläggning kunde läsas in (P §3.5); kod 41 med fältnummer 260 och fast text (P §3.3, §3.6). Effekt: ärende 0001 blir bekräftat; ärende 0002 ligger kvar som godkänd anmälan utan bekräftelse och väntar på ett nytt Z04.

### Exempel C — rättelse efter negativt APERAK

Bolag A får `ERC+42` med `FTX+AAO++227::260+Felaktigt Kund-id 5560000009` på sitt Z03. Rätt åtgärd: nytt Z03 med **nytt** BGM-id (`A-Z03-000002`), rättat kund-id, samma eller ny ärendereferens (ACK-11). Det första ärendet avslutas som avvisat. Fel åtgärd: samma BGM-id igen, vilket ger ERC 40 / FTX 103 (ACK-09).

### Exempel D — omförsök

1. Transporten misslyckas (inget mail lämnade servern): samma fil sänds igen med samma UNB-referens och BGM-id (ACK-12).
2. Filen kom fram men vår mottagning av CONTRL missades och samma fil sänds igen: mottagaren svarar CONTRL `4` på dubbletten (ENV-10). Systemet ska då inte ändra ärendets status till syntaxfel; det första utskicket gäller. Designbeslut: ett negativt CONTRL på en överföring som redan har ett positivt CONTRL registreras som dubblettsvar och larmas inte som fel.

## 3.5 APERAK på PRODAT

Se ACK-06–ACK-11 och exempel B. Mottaget APERAK matchas: `RFF+ACW` → eget utgående PRODAT inom bolag och miljö → per `RFF+LI` (och `RFF+Z07`) → ärende. Okänd ACW, eller parter som inte är de omvända, ger manuell handläggning.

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
| | DTM+597 | 512 | R | registreringstidpunkt |
| | DTM+354 | 508 | D | upplösning; när energi sänds |
| | STS+7 | 223 | R | anledning |
| | MEA+AAZ | 264 | R | enhet `KWH` |
| SG6 | RFF+TN | 226 | D | PRODAT-ärende eller `P` |
| SG7 | CCI+++E12 / CAV | 513 | R | `E17` förbrukning, `E18` produktion |
| SG8 | SEQ | 514 | R | löpnummer från 1 |
| | RFF+AES / RFF+MG | 527 / 224 | D | register och mätare; vid mätarställning |
| SG11 | QTY+220 / QTY+136 | 517 / 516 | D | mätarställning (`NULL` om saknas) / energi |
| | DTM+597 | 530a | D | tidpunkt för mätarställning |
| | STS+8 | 520 | D | kvalitet; bara när sämre än godkänt, t.ex. `STS+8+56` |
| SG12 | CCI+++E22 / CAV | 309 | D | mätaravläsare: `E26` kund, `E27` nätägare, `E28` beräknat |

Källa: U §3.7.2 (fälttabell), UX exempel 1 och 2a.

| Hantering | Regel | Källa |
|---|---|---|
| Tid | Normaltid; lagras som UTC = angiven tid − 1 h; visas i aktuell tid | UTL-01, GOV-03 |
| Upplösning | `15:806` kvart, `60:806` tim (efter överenskommelse), `1:802` månad | U Bil. 1 |
| Enhet | `KWH` | U Bil. 2 (E73) |
| Decimaler | kvart 0–3; månadsavräknat 0 | UTL-06 |
| Tecken | enskilda energivärden alltid positiva | U §3.6.3 |
| Kvalitet | UTL-11 | U §3.6.9 |
| Rättelse | MV-06–MV-09 | U §3.6.14 |

### Exempel E — giltigt dygn kvartsvärden till bolag B som ESCO

```
UNB+UNOC:3+22222:ZZ+44444:ZZ+261203:0705+N0000000000101++23-DGI-E66-T++1++1'
UNH+1+UTILTS:D:02B:UN:E5SE5A'
BGM+E66::260+N-E66-9001+9+AB'
DTM+137:202612030600:203'
DTM+735:?+0100:406'
MKS+23+E02::260'
NAD+MS+22222:SVK:260'
NAD+MR+44444:SVK:260'
NAD+DGI'
IDE+24+N-TX-0001'
LOC+172+735999000000000035::9'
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

Förväntat om bolag B har aktivt tillstånd för …0035 som täcker 2026-12-02: CONTRL `1`; 96 värden lagras med start 2026-12-01T23:00Z; positivt APERAK `BGM+312`, `DOC+E66::260+N-E66-9001`, `ERC+100::260`, `RFF+ACW:N-TX-0001` (ACK-16, ACK-17).

### Exempel F — två transaktioner, en utan rätt

Samma meddelande med en andra transaktion `N-TX-0002` för anläggning …0042, där bolag B saknar tillstånd men anläggningen finns i registret från en tidigare begäran. Svar: positivt APERAK för `N-TX-0001`, och ett UTILTS-ERR:

```
BGM+ERR::260+B-ERR-0001+9+AB'
…
IDE+24+B-ERRTX-0001'
LOC+172+735999000000000042::9'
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

`N-E66-9001` tas emot en gång till i en ny överföring med ny UNB-referens (avsändaren sände om): CONTRL `1`; dokument-id är inte unikt → fråga Q7 om svaret ska vara negativt APERAK 42 på fält 203 (U Bil. 1) eller samma positiva APERAK igen. Ingen ny revision skapas i något fall (MV-11). Tas exakt samma överföring emot igen (samma UNB-referens): CONTRL `4` (ENV-10), ingen affärsbehandling.

## 3.7 Spårbarhet

Varje tolkad uppgift bär en källpekare: `råfil-id → meddelandeindex (UNH) → transaktion (LIN-löpnummer eller IDE) → observation (SEQ) → segmentindex`. Råfilen sparas orörd med hash, mottagningstid, transportuppgifter och den avkodade teckenuppsättningen. För varje behandling sparas: regelutgåva som användes, kontrollresultat per nivå, kvittensens id och innehåll. Bevarandetid: minst 30 dagar för utväxlingsloggen (GOV-06); längre tid för affärsunderlag är ett designbeslut som ska följa bokföringslag och dataskydd (fråga Q8).

---

# 4. Systemdesign

## 4.1 Moduler

| Modul | In | Ut | Beslut |
|---|---|---|---|
| **M1 Mottagning** | mail | råfil-id | avvisar inget; lagrar allt |
| **M2 Originalarkiv** | byten + metadata | oföränderlig post | — |
| **M3 Kuvert och syntax** | råfil | överföring, meddelanden, syntaxutfall | CONTRL `1`/`4` |
| **M4 Bindning** | överföring | (bolag, miljö, roll) eller *håll* | manuell handläggning vid oklarhet |
| **M5 Regelkatalog** | familj, typ, datum | fältmatris, koder, frister | väljer utgåva |
| **M6 Tolkning** | meddelande | typade transaktioner med källpekare | — |
| **M7 Anvisningskontroll** | transaktion + katalog | godkänd / fel med kod och fält | APERAK-rad |
| **M8 Behörighet och funktion** | transaktion + register | godkänd / avvisningsorsak | APERAK 40-kod, UTILTS-ERR |
| **M9 Affärsflöden** | godkänd transaktion, tidshändelser | ärendestatus, utgående beställningar | tillståndsövergångar |
| **M10 Mätvärdeslager** | godkänd observation | revision, aktuell-markering | vilken revision som gäller |
| **M11 Kvittensmotor** | utfall per nivå | CONTRL, APERAK, UTILTS-ERR | idempotent |
| **M12 Kvittensmottagning** | mottagen kvittens | status på eget utskick | larm |
| **M13 Byggare** | beställning från M9 | färdig fil, kontrollerad med M3/M7 | stoppar ofullständigt |
| **M14 Utkorg och transport ut** | fil | sändningsbevis | spärr per bolag och miljö |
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
      B->>H: håll, ingen affärskvittens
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
| Bindning | exakt ett bolag med rollen i miljön | — | noll eller flera träffar; testflagga ≠ miljö; okänd avsändare |
| Anvisning | alla R finns, koder giltiga | APERAK 41/42 | regelutgåva saknas för datumet |
| Funktion | anläggning, rätt och period stämmer | APERAK 40-kod / UTILTS-ERR | motstridiga egna register |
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
  LEVERANS ||--o{ MATSERIE : rattsgrund
  TILLSTAND ||--o{ MATSERIE : rattsgrund
```

| Tabell | Ägare | Unik nyckel | Viktiga fält |
|---|---|---|---|
| bolag | plattform | org.nr | namn |
| ediel_identitet | bolag | (miljö, ediel_id, giltig_från) | ett id per bolag och miljö; samma id får inte tillhöra två bolag i samma miljö |
| aktörsroll | bolag | (bolag, miljö, roll) | roll = elhandel / ESCO; godkänd i AGT (datum); aktiverad för produktion |
| ombudsrelation | bolag | (huvudman, ombud, miljö, familj, giltig_från) | uttrycklig; aldrig härledd |
| motpart | plattform (gemensamt register) | (miljö, ediel_id) | roller, status i Edielregistret |
| kommunikationsväg | bolag | (bolag, miljö, familj, riktning) | adress, certifikat, ombud; får delas mellan bolag bara som uttrycklig koppling |
| mätpunkt | bolag | (bolag, miljö, anläggnings_id) | nätområde, nätföretag — samma anläggnings-id får förekomma i flera bolag |
| leverans | bolag + roll | (bolag, miljö, mätpunkt, start) | slut, kund, avtal, balansansvarig, ärende |
| tillstånd | bolag + roll | (bolag, miljö, nätföretag, tillstånds_id) | mätpunkt, typ V/VH, från, till, upplösning, syfte, status, slutorsak, ärende |
| ärende | bolag + roll | (bolag, miljö, roll, motpart, ärendereferens) | typ, status, frister |
| råfil | plattform tills bunden, sedan bolag | hash + mottagningstid | bundet bolag kan vara tomt |
| överföring | bolag | (bolag, miljö, riktning, avsändare, mottagare, UNB-ref) | syntaxutfall |
| meddelande | bolag | (överföring, UNH-ref); (bolag, miljö, avsändare, BGM-id) | familj, typ, regelutgåva |
| transaktion | bolag | (meddelande, löpnr eller transaktions-id) | utfall per nivå, källpekare |
| kvittens / kvittensrad | bolag | (original, typ, originaltransaktion) | utfall, kod, fält; en per original och nivå |
| mätserie | bolag + roll | (bolag, miljö, roll, mätpunkt, produkt, register) | rättsgrund: leverans eller tillstånd |
| mätvärdesrevision | bolag | (mätserie, period_start, period_slut, registreringstid, källtransaktion) | värde (decimal), enhet, kvalitet, aktuell, mottagen |
| utkorgspost | bolag | idempotensnyckel | status, försök |

Regel för *aktuell*: per (mätserie, period) är exakt en revision aktuell — den med senast registreringstid; vid lika tid den senast mottagna. Detta upprätthålls med en unik delnyckel på (mätserie, period) där aktuell = sann.

## 4.5 Från godkänt mätvärde till kund, API och faktura

1. M8 godkänner transaktionen mot rättsgrunden (leverans eller tillstånd).
2. M10 lagrar revisionerna och sätter aktuell.
3. M11 sänder positivt APERAK.
4. M15 publicerar aktuell revision:
   - **Kund-API och portal:** alla kvaliteter visas; preliminära värden (kvalitet `21`) märks som preliminära. Åtkomst kräver att anroparen hör till bolaget och att kunden hör till mätpunktens leverans eller tillstånd.
   - **Fakturaunderlag (elhandel):** bara godkänt eller beräknat (`56`) värde; temporära (`21`) och saknade (`46`) hålls utanför. Underlaget pekar på revisionens id.
   - **ESCO-tjänst:** bara serier med tillstånd som rättsgrund, inom tillståndets period.
5. En ny aktuell revision efter att underlag skapats ger en händelse "underlag ändrat" till faktureringen; redan fakturerade perioder rättas i faktureringens egen process (designbeslut).

## 4.6 Bolagsisolering

**Bindning av inkommande (M4).** Verifierade uppgifter, i ordning:

| Steg | Uppgift | Källa i filen | Krav |
|---|---|---|---|
| 1 | Miljö | mottagande adress; UNB 0035 | ska stämma (ID-07) |
| 2 | Juridisk mottagare | NAD DO (PRODAT), NAD MR (UTILTS); för CONTRL/APERAK: originalets parter | ska vara ett bolags Ediel-id i miljön |
| 3 | Teknisk mottagare | UNB | bolagets id eller dess registrerade ombud |
| 4 | Roll | Application Reference; i UTILTS även `NAD+<roll>` | en roll bolaget har; förenlig med meddelandetypen; i UTILTS ska de två vara lika |
| 5 | Avsändare | UNB + NAD FR/MS | känd motpart med rätt roll (nätföretag för Z04, E66 osv.) |

Utfall: exakt ett bolag → bundet. Annars *håll*: råfilen ligger kvar utan bolag, syns bara för plattformens handläggare, ingen affärskvittens sänds. Mottagande adress får aldrig ensam avgöra bolaget.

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
| Z14 efter 21 dagar | tas emot om ärendereferensen finns; larm om begäran redan stängts som nekad | — (D), fråga Q9 |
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
| Roll | att bolaget har aktörsrollen i miljön, godkänd i aktörstest och aktiverad |
| Process | att rollen får sända eller ta emot meddelandetypen (2.1) |
| Objekt | att mätpunkt, kund, ärende, leverans eller tillstånd tillhör bolaget och rollen |
| Period | att tidpunkten ligger inom leverans eller tillstånd (2.4) |

## 4.8 Drift och övervakning

| Bevakning | Gräns | Krav |
|---|---|---|
| Egen CONTRL sänd | 3 min mål, 30 min gräns | ACK-01 |
| Egen APERAK/ERR sänd | 30 min | ACK-04 |
| Kvittens på eget utskick | 30 min; kontakt inom 3 vardagar | ACK-03, GOV-05 |
| Affärssvar | Z04 dag 3; Z14 dag 21; Z05 dag 3 | EL-08, ES-06 |
| Sändfönster på väg att stängas | per ärende | EL-04–06 |
| Väntade mätvärden | 09.00 dagen efter; femte vardagen | MV-01, MV-03 |
| Temporära värden kvar | dag 12 | MV-02 |
| Certifikat | egna och motparters; rot V2 upphör 2028-01-14 | T Bil. A.3.3 |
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
| AT-07 | ID-05 | Z04 med NAD DO som inte är något bolags id | CONTRL `1`; ingen APERAK | hållen, obunden | — | lokal |
| AT-08 | ID-07 | Fil utan testflagga till testadress | ingen affärskvittens | hållen | — | lokal |
| AT-09 | ID-04 | Z04 till A och Z04 till C med samma ärendereferens och BGM-id | två positiva APERAK | två ärenden, ett per bolag; ingen korsmatchning | A ser bara sitt | lokal |
| AT-10 | ID-02 | E66 till C med `23-DDQ-E66-T` och E66 med `23-DGI-E66-T`, samma anläggning | prövas mot leverans resp. tillstånd | två skilda serier | faktura bara från DDQ-serien | lokal |
| AT-11 | ID-02 | E66 med `NAD+DGI` och `23-DDQ-E66-T` | negativt APERAK 42, fält 311 eller 509 (Q10) | inget lagras | — | lokal |
| AT-12 | ID-03 | Z04 där UNB bär ombud O och NAD DO bär A; relation finns / saknas | positivt APERAK / hållen | — | — | lokal |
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
| AT-27 | ES-09, ES-14 | Z14N A76 | positivt APERAK | begäran nekad; ny Z13 spärrad i 21 dagar | — | lokal |
| AT-28 | UTL-08 | Exempel E utan tillstånd / med tillstånd | UTILTS-ERR E50 / positivt APERAK | inget / 96 revisioner | syns i B:s API först i andra fallet | lokal |
| AT-29 | UTL-08, ACK-15 | Exempel F | positivt APERAK för tx 1; UTILTS-ERR E50 för tx 2 | bara tx 1 lagras | — | lokal |
| AT-30 | ES-11, UTL-08 | Z15 B79 med slut 12-05; därefter E66 för 12-04 och 12-06 | positivt; ERR E50 | bara 12-04 lagras | — | lokal |
| AT-31 | ES-13 | Z15C efter Z15 | positivt APERAK | tillståndet aktivt igen | — | lokal |
| AT-32 | UTL-01 | E66 för 2026-03-29 och 2026-10-25, 96 kvartar vardera | positivt APERAK | 96 revisioner per dygn; första kvarten börjar 23:00Z dagen före | portalen visar aktuell tid | lokal |
| AT-33 | UTL-05, UTL-06 | 95 kvartar; värde `1.2345` | UTILTS-ERR E87; E51 | inget lagras | — | lokal |
| AT-34 | UTL-03, UTL-04 | Framtida period; slut före start; två dygn kvart | APERAK 42/245; ERR E50; ERR E50 | inget lagras | — | lokal |
| AT-35 | MV-06 | Exempel G | positivt APERAK | ny revision aktuell; gammal kvar | API visar nytt värde; "underlag ändrat" till faktura | lokal |
| AT-36 | MV-07 | Äldre registreringstid efter nyare | positivt APERAK | lagrad, inte aktuell | API oförändrat | lokal |
| AT-37 | MV-11 | Samma transaktion igen | enligt Q7 | ingen ny revision | — | lokal |
| AT-38 | UTL-11 | Dygn med fyra kvartar `STS+8+21` | positivt APERAK | lagrat med kvalitet 21 | visas som preliminärt; **inte** i fakturaunderlag | lokal |
| AT-39 | UTL-10 | E66 utan `RFF+TN` där ärende finns | positivt APERAK | lagrat | — | lokal |
| AT-40 | ACK-13 | E66 med tidzon `+0200` saknad eller ogiltigt skede | negativt APERAK `313` för meddelandet | inget lagras | — | lokal |
| AT-41 | ACK-20 | Arbetaren stoppas efter beslut, före sändning; startas om | exakt en kvittens, samma innehåll | — | — | lokal |
| AT-42 | ACK-05 | Ombearbetning efter rättat register, kvittens redan sänd | ingen ny kvittens | effekten registreras om beslutet tillåter; annars handläggning | — | lokal |
| AT-43 | ACK-03, GOV-05 | Eget Z03 utan CONTRL i 30 min | — | larm; uppgift om kontakt inom 3 vardagar | — | lokal |
| AT-44 | TR-03, TR-05 | PRODAT krypterat med äldre av två egna certifikat | dekrypteras | — | — | lokal med testcertifikat |
| AT-45 | ID-04 | Användare i A anropar API med B:s meddelande-id, ärende-id, mätpunkt | — | — | 404/403 på alla | lokal |
| AT-46 | ID-04 | Kö: post för B när arbetare kör för A | — | B:s post orörd | — | lokal |
| AT-47 | TEST | AGT leverantör L1–L5, L7 | godkänt i portalen | — | — | **aktörstest** |
| AT-48 | TEST | AGT energitjänsteföretag E3–E8 | godkänt i portalen | — | — | **aktörstest** |
| AT-49 | TEST | TGT huvudtestfall 1 (uppstart leverantör), 8 och 9 (uppstart och avslut ESCO), samt UTILTS-fallen för rollen | godkänt | — | — | **systemtest** |
| AT-50 | TR-02, TR-03 | Riktig TLS- och S/MIME-väg mot katalogen | — | — | — | **extern motpart / portal** |
| AT-51 | EL-08, ES-10 | Verkliga svarstider och innehåll från ett nätföretag | — | — | — | **bilateral test** |

## 5.2 Byggordning

| Etapp | Innehåll | Beroende | Klar när |
|---|---|---|---|
| 0 | Beslut om Q1–Q10 och designbesluten i 5.3 | — | besluten är dokumenterade |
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
| 12 | Övriga UTILTS (S02, S03, E31, S05), AI-lista | 9 | egna fall |
| 13 | Systemtest och aktörstest per bolag och roll | allt | AT-47–49 |
| 14 | Produktionsaktivering per bolag och roll | 13 | godkänd i Edielregistret |

Etapp 4 kan göras parallellt med 1–3. Etapp 8 och 6 är oberoende av varandra.

## 5.3 Öppna frågor och designbeslut

**Tolkningsfrågor som bör ställas till Svenska kraftnät eller avgöras mot olästa källor**

| # | Fråga | Varför |
|---|---|---|
| Q1 | Portalen listar UTILTS 25-A-3 jämte 25-A-5. Finns någon situation där 25-A-3 ska tillämpas på meddelanden daterade i dag? | Avgör om två utgåvor ska vara aktiva |
| Q2 | PRODAT Bilaga 4 anger `E2SE5A`. Bekräfta att `E2SE6A` är enda giltiga kod för el | Källan är motstridig |
| Q3 | UTILTS-kuvert med flera meddelanden: negativt CONTRL, negativt APERAK, eller inget svar? | U §3.6.19 förbjuder men anger inte utfall |
| Q4 | Hur meddelar nätföretaget ändrad start- eller sluttid efter Z04/Z05 (EIFS 11 kap. 6 §)? Nytt Z04/Z05 med samma ärendereferens, eller Z05C + ny? | Styr ärendemotorn; kräver H kap. 4 |
| Q5 | Hur länge får en ESCO behålla och använda mottagna mätvärden efter att tillståndet upphört? | Regleras inte i de lästa källorna; kräver EU 2023/1162 och dataskyddsbedömning |
| Q6 | Kan ett elhandelsföretag få förbrukningshistorik före leveransstart i rollen elhandelsföretag? | De lästa källorna visar bara vägen via tillstånd som berättigad part |
| Q7 | Samma UTILTS-dokument-id igen: negativt APERAK 42/203, eller upprepning av tidigare svar? | U Bil. 1 säger 42; ACK-05 förbjuder motstridig kvittens |
| Q8 | Vilken bevarandetid gäller för råfiler, mätvärden och ärenden hos elhandelsföretag respektive ESCO? | EIFS 1 kap. 3 § riktar sig till nätföretagets underlag |
| Q9 | Får ett Z14 som kommer efter tre veckor godtas? | ES-06 gör tillståndet ogiltigt utan godkännande i tid |
| Q10 | Vilket fältnummer ska anges när Application Reference och rollkod inte stämmer överens: 311 eller 509? | Styr APERAK-innehållet |
| Q11 | Räknas "dagar" i handbokens frister som kalenderdagar där EIFS inte säger det (t.ex. 14 dagar för Z03L, 21 dagar för Z14)? | EIFS anger "tre veckor" för tillstånd och kalenderdagar på flera ställen, men inte för 14-dagarsregeln |
| Q12 | Varifrån kommer 14-dagarsregeln för Z03L rättsligt? | Handboken kallar den författningsreglerad; den står inte i EIFS 2025:1 och ellagen är inte läst |

**Designbeslut att fatta före utveckling**

| # | Beslut | Förslag |
|---|---|---|
| D1 | Var går gränsen mellan "avvisa" och "håll"? | Avvisa bara när avsändaren bevisligen gjort fel enligt källan; allt som beror på egna register eller oklar bindning hålls |
| D2 | Ska CONTRL sändas på en överföring som inte kan bindas till ett bolag? | Ja, om syntaxen kan prövas och mottagar-id tillhör plattformen i någon miljö; annars inte |
| D3 | Lagringsform för mätvärden | Decimaltal med exakt precision, aldrig flyttal; tid i UTC |
| D4 | Hur fakturering reagerar på ny aktuell revision efter fakturering | Händelse till faktureringen; korrigering sker där |
| D5 | Gallring per syfte för ESCO-data | Regel per syfteskod, beslutad av bolaget (jfr Q5) |
| D6 | Ett eller flera Ediel-id i test | Samma id med testflagga, om inte bolaget har särskilt test-id |
| D7 | Hur ombudsrelationer läggs upp och styrks | Uttrycklig post med underlag och giltighetstid, godkänd av båda bolagen |
| D8 | Teckenkonvertering av namn | Enligt tabellen i T §6.1.1, med originalet sparat |
| D9 | Beredskap för 27.A | Regelkatalogen byggs för parallella utgåvor från början (GOV-02) |

**Återstående läsning innan specifikationen är fullständig:** UTILTS §3.9 (segmentbeskrivning) och fälttabellerna för S02, S03, E31, S05, E73; handbokens kap. 4 och 6–7; genomförandeförordningen (EU) 2023/1162; testfallen i TGT och AGT.
