# R3 – Testhandledningar (TGT/AGT PRODAT, UTILTS, NBS) och gas-testdata

> **Läsanvisning.** Detta är en läsrapport; kravspecifikationens avsnitt 1 gäller där de skiljer sig. Rättat efter att bilagan skrevs, mot testdata för el (bilaga B6): Application Reference för ESCO i PRODAT-testen är `23-DGI-PRODAT`; testfall 1.3.1 är Z03LK; i 8.2.1 är felen datum, ärendereferens och tillstånds-id; slutdatum för Z05 i 3.1.2 är den 10:e; Z09F/Z09G har giltighet den 1:a i nästa månad. Vilket av testfallen 1.1.1 och 3.1.1 som är frivilligt är oklart (fråga Q27). Bilagans påstående att el- och UTILTS-testdata saknas gäller inte längre.

Granskat mot utkastet `quality/audits/ediel-regelgranskning-2026-12-03/KRAVSPEC_OCH_SYSTEMDESIGN.md` (läst i sin helhet, rad 1–1052).

Förkortningar: **TGT** = Testhandledning Systemtester PRODAT/UTILTS/APERAK 6.0.6 (2026-08-27); **TGT-EN** = engelsk översättning av samma; **AGT-P** = AGT PRODAT 5.0.2; **AGT-U** = AGT UTILTS 5.0.0; **NBS-T** = TGT NBS 1.4.2; **NBS-A** = AGT NBS 1.4.1; **GAS** = Excel Bilaga 1 gas 2.2. Sidnummer är dokumentens egna sidfötter ("Sida: N"), som finns kvar i clean-filerna.

---

## 1. LÄSKVITTO

| Dokument | Rader | Läst | Delvis / inte läsbart |
|---|---|---|---|
| clean/ce1b2975 TGT sv 6.0.6 | 3351 | 1–3351 (block 1–850, 850–1749, 1750–2599, 2600–3351) | Figur 1 (roller, s. 10), figur 6a–e (meddelandeflöden, s. 28–30) och skärmbilder i kap. 3–4 finns bara som bild; inte öppnade i PDF. Flödena framgår av testfallens steg a–g, som är lästa. Bilaga 1 för **el** (testkund 1–20, 40–75; UTILTS-testanläggning 1–24, 40–57) är en separat Excelfil som **inte ingår i underlaget** – bara gasversionen finns |
| clean/85ab14b2 AGT PRODAT 5.0.2 | 712 | 1–712 | Inget |
| clean/71599a38 AGT UTILTS 5.0.0 | 709 | 1–709 | Inget |
| clean/a28f417c TGT NBS 1.4.2 | 1578 | 1–1578 (1–800, 800–1578) | Skärmbilder kap. 3–4 (bild) |
| clean/c327181c AGT NBS 1.4.1 | 397 | 1–397 | Inget |
| clean/b2f30eb4 TGT-EN 6.0.6 | 3440 | Stickprov: 105–300 (versionshistorik), 370–400, 585–740 (§2.10–2.20), 2040–2052, 2175–2365 (kap. 8–9, summering 5.9), 3322–3440 (summering 6.6, bilaga). Dessutom maskinell jämförelse av **alla** testfalls-ID och **alla** ERC-/FTX-/STS-koder per testfall mot svenskan | Övrig löptext inte läst rad för rad |
| zip/TGT_PRODAT_Bilaga_1…gas-2-2.xlsx | 4 blad | Alla blad, alla icke-tomma celler: Versionshantering (A1:D83), Skillnader mot elens tester (A1:T31), Testkund 1–18 gasleverantör (A1:Q557), Testkund 40–55 nätägare (A1:IV534) | Inget. Rader där alla testkolumner är "-" lästes i bladet men återges inte |

---

## 2. REGLER SOM SAKNAS I UTKASTET

Typ TEST om inget annat anges. Roll: EL = elhandelsföretag (i testerna "leverantör"), ES = energitjänsteföretag, A = alla.

### 2.1 Godkännande, registrering, omtest

| ID | Källa | Roll | Utlösande villkor | Förväntat utfall |
|---|---|---|---|---|
| TEST-01 | TGT §1.1 s. 4; §2.7.1–2.7.2 s. 12–13; AGT-P §2.3 s. 6; AGT-U §2.3 s. 6 | A | Bolag ska bli godkänd Ediel-aktör för en meddelandetyp | Två steg i ordning: (1) TGT godkänd för systemkombinationen, (2) AGT godkänd för aktören. AGT kan inte startas förrän systemkombinationen är typgodkänd. Aktören ansvarar för att båda görs |
| TEST-02 | TGT §2.7.1 s. 12 | A | Systemkombination definieras | Systemkombination = applikation (APP) + EDI-system/modul (EDI) + mappningen mellan dem, per version. TGT görs av applikationsleverantören och gäller sedan **alla aktörer som använder samma systemkombination** (ett TGT för plattformen, inte ett per bolag) |
| TEST-03 | TGT §2.7.1 s. 12; §2.11 s. 19; §3.2.1 s. 26 | A | Tidigare godkänd systemkombination ändras eller uppgraderas (t.ex. ny applikationsversion) | Ny TGT för **samtliga** testfall. Varje registrerad version kräver egen godkännandekörning. "Vid uppgradering av system eller andra ändringar som påverkar informationsutbytet ska nya TGT- och AGT-tester genomföras" |
| TEST-04 | TGT §2.16 s. 21; §2.18 s. 21; §3.1.1 s. 25 | A | TGT ska köras | Applikationsleverantören använder eget **test-Ediel-id i serien 92xxx** (ansökan i förväg). Bolag med egenutvecklat system registreras separat som "intern systemleverantör" med namnet `<företagsnamn> (Systemleverantör)` och eget 92nnn-id. EDI-leverantör har inget eget id |
| TEST-05 | TGT §2.18 s. 21 | A | Aktör vill vara systemleverantör utan separat registrering | Möjligt bara om test- och produktionsmeddelanden går till/från samma adresser **och** systemet kan hålla isär dem; kräver kontakt med Ediel kundtjänst |
| TEST-06 | TGT §2.11 s. 18–19; §2.12 s. 19 | A | Testfall ska räknas | Måste vara markerat "del av slutgodkännande" vid start. Då gäller: hela testfallet klart inom **24 timmar** (annars avslutas det automatiskt som underkänt och körs om från början); meddelanden sänds inom gällande tidsgränser; **transaktions-id och motsvarande fält ska vara unika** |
| TEST-07 | TGT §2.14 s. 19–20 | A | Slutgodkännandetest | Testsystemet kontrollerar att testaktörens **CONTRL och APERAK sänds inom 30 minuter** |
| TEST-08 | TGT §2.11 s. 19 | A | Alla obligatoriska testfall slutgodkända | Systemet blir automatiskt godkänt i Edielportalen |
| TEST-09 | TGT §2.7.1 s. 12; §5.9 s. 79; §6.6 s. 112 | A | Testfall finns som ordinarie och b-variant | Ett av de två räcker. b-fallet görs när ordinarie inte kan göras, annars frivilligt |
| TEST-10 | AGT-P §2.4 s. 6, §2.9 s. 8; AGT-U §2.4 s. 6, §2.9 s. 8 | A | AGT körs | I aktörens **produktionsmiljö**, med aktörens **produktionsadresser** enligt Edielregistret. Motparten Ediel-id **91100** (SMTP `91100@ediel.se`) ska läggas upp i produktionssystemet med relevant roll (nätägare när vi testar som leverantör/ESCO) och rätt kommunikationsadress |
| TEST-11 | AGT-P §2.8 s. 7; AGT-U §2.8 s. 7 | A | Vem gör AGT | Varje nätägare, leverantör, energitjänsteföretag (och balansansvarig för UTILTS) med Edielavtal, **även aktörer som har ombud**. Ombud gör AGT bara i egen aktörsroll, inte i rollen ombud. Följd: AGT görs **per bolag och roll** i plattformen |
| TEST-12 | AGT-P §2.10–2.11 s. 9; AGT-U §2.10–2.11 s. 9; NBS-A §2.8–2.9 s. 8 | A | Ändring av teknisk information: EDIFACT-id i UNB, subadress, kommunikationsadress, ombud, system | Status sätts automatiskt till "Under test" för meddelandetypen. Ny AGT krävs, görs när det nya är produktionssatt, **inom två veckor** efter förlorat godkännande. Vid byte/uppgradering av applikation eller EDI-system: både ny TGT och ny AGT |
| TEST-13 | AGT-P §2.10 s. 9; TGT §2.22 s. 24 | A | Testsystemet får nya/ändrade testfall (ny godkännandeversion) | Systemet ställer om berörda aktörer till "Under test" för meddelandetypen; nya tester ska göras. Aviseras i Ediel Nytt. Testsystemet ska vara klart ca 3 månader före ändringsdatum (TGT §1.2 s. 6) |
| TEST-14 | AGT-P §3.4 s. 20; AGT-U §3.5 s. 20 | A | AGT klar | Portalen ändrar aktören till "Godkänd" för meddelandetypen automatiskt "efter någon timme". Status hålls **per meddelandetyp** (t.ex. PRODAT, UTILTS E66, UTILTS S02 …; AGT-U §2.9 p. 3, §2.10) |
| TEST-15 | AGT-P §2.9 s. 8; TGT §2.21 s. 23 | A | Test startas | Godkännandeversion kan behöva väljas; normalt "Gällande". En inloggad person med rollen testresurs krävs |
| TEST-16 | TGT §2.21 p. 5 s. 22; AGT-P §2.9 s. 8 | EL, ES | PRODAT-test startas | Portalen förväntar sig **krypterade** PRODAT som standard; okrypterat test är ett aktivt val (kryssruta) |

### 2.2 Testflagga och adressering

| ID | Källa | Roll | Villkor | Utfall |
|---|---|---|---|---|
| TEST-20 | TGT §2.17 s. 21 | A | TGT | Testsystemet **sänder inte testflagga** i UNB och kontrollerar inte om testaktören har den. Allt som kommer till testsystemet räknas som test |
| TEST-21 | AGT-P §2.7 s. 7; AGT-U §2.7 s. 7 | A | AGT (produktionsmiljö) | **Inga testflaggor i testfilerna från Edielportalen.** Skyddet mot inblandning i produktionsdata är att avsändaren är 91100 och att testnätområden används. Det spelar ingen roll om aktören själv sätter testflagga. Systemet måste alltså ta emot och kvittera omärkta testmeddelanden på produktionsadressen utan att de får produktionseffekt |
| TEST-22 | AGT-P §2.7 s. 7; AGT-U §2.7 s. 7 | A | Bilateralt test | Parterna ska komma överens om testflagga används eller inte |
| TEST-23 | TGT §2.15 s. 20–21; AGT-P §2.6 s. 7 | EL, ES | PRODAT till testsystemet | Mottagarens Ediel-id `91100`, mottagarens **subadress = `PRODAT`** (kontrolleras). Avsändarens subadress = den som är registrerad i Edielregistret, annars felar testet |
| TEST-24 | AGT-U §2.6 s. 7; TGT §2.15 s. 20 | EL, ES | UTILTS till/från testsystemet | Ediel-id `91100`; **subadress används inte** |
| TEST-25 | TGT §2.15 s. 21 | EL | PRODAT i eltest | Application Reference `23-DDQ-PRODAT` (gas `27-DDQ-PRODAT`); fylls i av avsändaren och kontrolleras. (För ESCO-testerna anger TGT inget eget värde – se avsnitt 3 och 6) |
| TEST-26 | TGT §2.15 s. 21; GAS | EL | Balansansvarig i testdata | Testsystemets balansansvarig är test-id `91109` om inte testdata säger annat. I Z03 från testaktören: valfri, men ska finnas som balansansvarig i aktörsregistret |
| TEST-27 | TGT §2.14 s. 20 | A | Meddelande sänds i test | **CONTRL ska alltid begäras**; testsystemet kontrollerar det. APERAK begärs alltid av testsystemet, och testaktören ska göra detsamma |
| TEST-28 | TGT §2.13 s. 19 | EL | Z01→Z02, Z03→Z04 | Ärendereferensen bestäms av avsändaren av Z01/Z03; mottagaren sparar den och använder samma i svaret. Obligatorisk i alla PRODAT. Testsystemet kontrollerar även transaktionstypen |

### 2.3 Kvittensbeteende som testhandledningen preciserar

| ID | Källa | Roll | Villkor | Utfall |
|---|---|---|---|---|
| ACK-T21 | TGT §2.14 s. 20 | A | Kvittens mottagen | Aldrig kvittens på kvittens: inte APERAK på APERAK, inte APERAK på CONTRL, inte CONTRL på CONTRL. **Däremot CONTRL på APERAK** |
| ACK-T22 | TGT testfall 1.5.1 s. 47 | EL | PRODAT mottaget med syntaxfel (fel segmentantal i UNT; BGM/1004 saknas), **avsändaren har inte begärt CONTRL** | Negativt CONTRL sänds ändå. Avsändaren sänder om rättat meddelande, åter utan CONTRL-begäran; då sänds bara positivt APERAK (inget CONTRL anges i steget) |
| ACK-T23 | TGT 1.4.2 s. 44; 1.4.2b s. 46 | EL | Mottagen anläggning i PRODAT har flera fel | Minst **ett** av felen ska rapporteras per avvisad anläggning. ERC-kod och fältnummer/felkod i FTX ska vara **exakta**; feltexten får inte vara blank (innehållet i texten kontrolleras inte) |
| ACK-T24 | TGT 1.3.3 s. 40; 1.4.2 s. 44 | EL | Ärendereferens (fält 226) saknas | ERC `41`, FTX-kod `226`, text i formen `Ärendereferens saknas, kundid=<kund-id>` – kund-id anges i texten eftersom referensen inte kan anges |
| ACK-T25 | TGT 2.2.1 s. 50; 3.2.1 s. 55 | EL | Mottaget Z06/Z05 för anläggnings-id som inte finns hos oss | ERC `40` + FTX-kod `105` + "The object could not be identified"; **alternativt** (eltester) ERC `42` + fältnr `209` + "Felaktigt anläggningsid <id>". Båda godtas |
| ACK-T26 | TGT 8.2.1 s. 78 | ES | Mottaget Z14V kan inte knytas till något eget Z13V (fel rapportstartdatum, oväntat anläggnings-id, okänd ärendereferens, okänt kund-id) | Negativt APERAK, ERC `40` **eller** `42`; FTX pekar ut fältet eller, för 40, felslaget enligt PRODAT-anvisningen; relevant feltext |
| ACK-T27 | TGT 9.2.1 s. 79 | ES | Mottaget Z15V med ogiltig tillståndsstatus eller ogiltig orsakskod | Negativt APERAK, ERC `42`, fältnr `322` (tillståndets status) eller `324` (orsak till upphörande), text "Felaktigt tillståndets status <kod>" / "Felaktig orsak till tillståndets upphörande <kod>". Tillståndet måste vara aktivt före testet |
| ACK-T28 | TGT U1.2.1/b s. 83; U2.1.4/b s. 90; U2.2.1/b s. 93; §6.6 s. 112 | EL, ES | UTILTS med flera transaktioner kvitteras | Normalfall: **ett** APERAK som refererar till respektive transaktion. Ett APERAK per transaktion är tillåtet (b-testfall). Negativt APERAK har `BGM/1001 = 313`, positivt `312` |
| ACK-T29 | TGT U1.2.2/b s. 84; U2.2.3/b s. 95; U2.2.4/b s. 96 | EL, ES | Flera transaktioner i samma UTILTS har funktionsfel | Normalfall: **ett** UTILTS-ERR med alla avvisade transaktioner. Ett UTILTS-ERR per transaktion är tillåtet (b-testfall). Mottagaren av ERR svarar med APERAK (ett per ERR) |
| ACK-T30 | TGT §2.14 s. 20; AGT-U kap. 3 (alla UL/UE) | EL, ES | Fel upptäcks vid kontroll och lagring (nätområde eller mätpunkt kan inte identifieras, värden saknas bland observationerna, okänt innehåll) | Svaret ska vara UTILTS-ERR, **inte** negativt APERAK. I AGT underkänns testet om aktören svarar med negativt APERAK i stället för negativt UTILTS |
| ACK-T31 | TGT U-testfall (se 5.3–5.4) | EL, ES | APERAK på UTILTS med anvisningsfel | Fast text i FTX 4440: `MANDATORY FIELD MISSING` (ERC 41) respektive `INCORRECT DATA <felaktigt värde>` (ERC 42); fältnummer i 4441 |
| ACK-T32 | AGT-P 3.2.1–3.2.6 s. 15–17; 3.3 s. 18–20 | EL, ES | AGT: aktören sänder PRODAT och får inget APERAK | Aktören är skyldig att anmäla det till Ediel kundtjänst via e-post (ediel@svk.se). Samma i TGT §2.14 s. 20 |
| ACK-T33 | AGT-P 3.2.2–3.2.5, 3.3.3–3.3.5 | EL, ES | PRODAT (Z04, Z05, Z06, Z10, Z14V, Z14N, Z15V) från 91100 med uppgifter som inte finns i produktionsapplikationen | Positivt CONTRL och **negativt APERAK** – inte tystnad och inte "håll" |
| EL-T19 | TGT 1.1.1 s. 36 | EL | Z01 sänt | Inget APERAK kommer efter Z01; APERAK är krav först efter Z02 (och vid fel). Z02 kvitteras med CONTRL och positivt APERAK |
| EL-T20 | TGT 2.1.1 s. 48; 2.1.3 s. 49; 2.3.2 s. 51 | EL | Z06F/Z06G/Z10M mottaget | Systemet ska kunna uppdatera avräkningsmetod, mätmetod, rapporteringsfrekvens, räkneverkskod, anläggningsadress och mätare, och kvittera positivt |
| EL-T21 | TGT 2.4.1 s. 52 | EL | Z10M där nytt och gammalt mätarnummer är samma | Negativt APERAK: ERC `42`, fältnr `224`, "Felaktigt mätarnummer <nr>" |
| EL-T22 | TGT 1.4.3 s. 46 | EL | Z04D utan referens till anläggning (fält 319) | Negativt APERAK: ERC `41`, fältnr `319`, "Referens till anläggning saknas" |

### 2.4 Bilaterala tester

| ID | Typ | Källa | Roll | Villkor | Utfall |
|---|---|---|---|---|---|
| TEST-30 | R | TGT §2.7.3 s. 13; AGT-P §2.5 s. 6–7, kap. 4 s. 21; AGT-U kap. 4 s. 21 | A | Portalen har inget testfall för det som ska utbytas | Svenska kraftnät rekommenderar att bilateralt test "alltid genomförs". Görs mellan aktörernas egna system utan testsystemet; båda bör ha gjort TGT och AGT först; resultat sänds inte till Svenska kraftnät |
| TEST-31 | R | AGT-P Bilaga 1 s. 22–23 | EL | Bilateralt PRODAT-test | APERAK ska alltid användas. Leverantören sänder Z01, Z03, Z08, Z09 med **samtliga dataelement ifyllda och maximal fältlängd** där längden är variabel; nätägaren sänder Z02, Z04, Z05, Z06, Z10 på samma sätt. Dessutom Z04 med flera räkneverk och Z04 med fler än en anläggning (om möjligt en med två mätare som två "fiktiva" anläggningar); leverantören verifierar att allt tas om hand |
| TEST-32 | R | AGT-U kap. 4 s. 21 | EL, ES | Bilateralt UTILTS-test (förslag) | Fall 1: nätägare sänder E66 (helst för överenskommen anläggning); mottagare svarar positivt CONTRL och om möjligt positivt APERAK; okänd anläggning utan överenskommelse är inte ett fel i testet. Fall 2: Z04/Z06/Z10 → CONTRL+APERAK; efter Z04 även S02 (ev. med referens till PRODAT) och E66 med referens till PRODAT → CONTRL + APERAK eller negativt UTILTS |

### 2.5 Vad testsystemet inte täcker (måste verifieras lokalt eller bilateralt)

| ID | Källa | Roll | Innehåll |
|---|---|---|---|
| TEST-40 | TGT §2.5 s. 11 | EL | Ingår "tillsvidare inte": Z09B (byte av balansansvarig), Z08 (avslut av avtal), Z06E (kundinformation), Z09E (dödsfall), samt **alla kancelleringar (Z03C etc.)** |
| TEST-41 | TGT §2.10 s. 18 | EL, ES | UTILTS-fel skapas bara när portalen är avsändare; "negativa APERAK och negativa UTILTS testas inte fullt ut" |
| TEST-42 | TGT §2.5 s. 11 | A | Inga volymtester; inga andra systemfunktioner än informationsutbytet |
| TEST-43 | TGT §2.9 s. 18 | A | Koder valideras exakt; namn och adresser bara att de inte är blanka |
| TEST-44 | följer av TGT kap. 5–6 | EL, ES | Inte testat alls: Z04A, Z05C, Z04C, Z15C, Z14 med delmängd av anläggningar, Z15 med B79/E37 som särskilda fall, E73, PRODAT-funktion 27, dubblett-BGM (ERC 40/103, 104), rättelse/omsändning av E66, kryptering med flera certifikat |

---

## 3. FEL ELLER OSÄKERHETER I UTKASTET

| # | Utkastet (krav-ID, citat) | Källan säger | Rättelse |
|---|---|---|---|
| F1 | AT-49: "TGT huvudtestfall 1 (uppstart leverantör), 8 och 9 (uppstart och avslut ESCO), samt UTILTS-fallen för rollen" | Leverantör ska göra huvudtestcase **1, 2 och 3** (uppstart, drift, avslut), TGT §2.8.1.1 s. 14 och §5.9 s. 79–80; UTILTS U1 och U2 (§6.6 s. 112–113). ESCO: 8, 9 och U3 (§5.9 s. 81; §6.6 s. 113) | AT-49 ska lista 1, 2, 3 + U1, U2 för EL och 8, 9 + U3 för ES; se förteckningen i 5.1–5.4 |
| F2 | AT-47/AT-48: "AGT leverantör L1–L5, L7" / "AGT energitjänsteföretag E3–E8" | Stämmer för PRODAT (AGT-P §3.2 s. 15, §3.3 s. 18). Men UTILTS-AGT saknas: leverantör **UL1–UL4, UL6** (AGT-U §3.2 s. 15), ESCO **UE1, UE2** (AGT-U §3.4 s. 19) | Lägg till UTILTS-AGT i AT-47/AT-48 |
| F3 | ID-07 (D): "Testflagga och mottagande miljö stämmer inte → Filen hålls"; AT-08 "Fil utan testflagga till testadress → hållen"; 4.6 steg 1 "Miljö: mottagande adress; UNB 0035 ska stämma" | Testsystemet sänder **aldrig** testflagga, varken i TGT (§2.17 s. 21) eller i AGT som går mot **produktionsadressen** (AGT-P §2.7 s. 7; AGT-U §2.7 s. 7). Testet kräver CONTRL + APERAK/UTILTS-ERR inom 30 min | ID-07 behöver undantag: miljö kan inte härledas ur UNB 0035 när motparten är 91100 (eller 92xxx/91109). Föreslagen regel: trafik med avsändare 91100 klassas som testtrafik oavsett flagga, behandlas i en avgränsad "aktörstest"-kontext på produktionsadressen, kvitteras fullt ut, och får aldrig skapa leverans, tillstånd eller mätvärde i produktion |
| F4 | D1: "Avvisa bara när avsändaren bevisligen gjort fel enligt källan; allt som beror på egna register eller oklar bindning hålls" | TGT och AGT kräver **negativ kvittens** när innehållet är okänt i eget register: okänt anläggnings-id → ERC 40/105 eller 42/209 (TGT 2.2.1, 3.2.1); Z14 som inte kan knytas till Z13 → ERC 40/42 (TGT 8.2.1); alla AGT-fall L2–L5, E5–E7 → negativt APERAK "eftersom meddelandet innehåller uppgifter som testaktören inte har i sin produktionsapplikation"; UL1–UL4, UL6, UE1–UE2 → UTILTS-ERR | D1 ska begränsas till oklar **bindning till bolag/roll**. Okänd anläggning, okänt ärende, okänd kund i ett entydigt bundet meddelande ska avvisas med kvittens, inte hållas |
| F5 | ACK-01: "CONTRL sänds … Sänds även på APERAK och UTILTS-ERR" (utan villkor om begäran) | TGT 1.5.1 s. 47: när avsändaren inte begärt CONTRL sänds negativt CONTRL vid syntaxfel, men efter det rättade meddelandet bara APERAK. TGT §2.14 s. 20: testsystemet svarar med CONTRL "om aktören begärt CONTRL" (AGT-P 3.2.1 c) | Precisera: positivt CONTRL när det begärts (0031); negativt CONTRL alltid. Stäm av mot T §2.1 (inte mitt dokument) |
| F6 | ID-02: "`23-DGI-PRODAT`" för ESCO | TGT §2.15 s. 21 anger för PRODAT-test på elmarknaden bara `23-DDQ-PRODAT`, utan undantag för testfall 8.x/9.x | Osäkert vilket värde testsystemet kräver i ESCO-testerna. Utkastets värde kommer från T §5.2.3; verifiera i portalen före TGT 8.1.1 |
| F7 | AT-33: "95 kvartar … UTILTS-ERR E87" | TGT U2.2.4 s. 96 och U3.2.2 s. 103: period ett dygn men värden för 22 timmar → **E87 eller E50** godtas | E87 är rätt förstahandsval; notera att E50 också godtas |
| F8 | 4.4 `aktörsroll`: "godkänd i AGT (datum)" | Godkännande hålls per **meddelandetyp** (PRODAT, UTILTS E66, S02, S03, E31 …) och är knutet till systemkombinationens version och till tekniska adressuppgifter (AGT-P §2.10–2.11 s. 9; AGT-U §2.9–2.11 s. 8–9) | Modellera status per (bolag, roll, meddelandetyp) med värdena Under test / Godkänd, systemkombinationsversion och datum; ändrad adress, subadress, ombud eller systemversion nollställer |
| F9 | D6: "Ett eller flera Ediel-id i test → Samma id med testflagga, om inte bolaget har särskilt test-id" | TGT kräver eget test-id 92xxx för applikationsleverantören (§2.16 s. 21); AGT körs med bolagets riktiga id i produktion, utan krav på testflagga (AGT-P §2.6–2.7 s. 7) | D6 ska beskriva tre fall: TGT (plattformens 92xxx-id), AGT (bolagets produktions-id mot 91100), bilateralt (överenskommelse om flagga) |
| F10 | 3.2 Kuvert: mall utan subadress | PRODAT-test kräver mottagarens subadress `PRODAT` och avsändarens registrerade subadress i UNB (TGT §2.15 s. 20–21) | Lägg till subadress (intern routingadress i UNB) i kuvertmallen och i `kommunikationsväg` |
| F11 | Källregister AGT/TGT: "Testhandledning aktörtest PRODAT 5.0.2 … UTILTS 5.0.0" | Stämmer. Saknas: NBS-T 1.4.2 och NBS-A 1.4.1 (2026-04-30) som utanför-källa, och att Bilaga 1 testdata för el/UTILTS är egna Excelfiler | Lägg till; hämta el- och UTILTS-bilagan från portalen (Test och certifiering > Info om certifiering > Systemtest) |
| F12 | 2.1 Rollmatris: "Ta emot avräkningsvärden (S05) – balansansvarig" | Testsystemet har inget S05. Aggregerat från Svenska kraftnät/eSett testas som **S01** (avräkningsvärden) och **S04** (preliminära andelstal), bara för balansansvarig (TGT §2.4.2 s. 11; U1.5, U2.5) | Osäkerhet: kontrollera S05 mot UTILTS-anvisningen; leverantör som inte är balansansvarig har inga S01/S04-testfall |

---

## 4. SVAR PÅ ÖPPNA FRÅGOR Q1–Q12

| Fråga | Svar ur mina dokument |
|---|---|
| Q1 | Inget svar. (TGT §1.2 s. 7 nämner bara äldre versionskoder E5SE9B/E5SE1B från 2019.) |
| Q2 | Inget svar. (GAS anger `E2SE8A` som gasens UNH-kod 2008; rör inte el.) |
| Q3 | Inget direkt svar. Närliggande: flera transaktioner i **ett** UTILTS kvitteras med ett APERAK/ERR eller ett per transaktion (ACK-T28, ACK-T29). Flera meddelanden per kuvert testas inte |
| Q4 | Inget svar. Kancellering och ändrade tider testas inte (TGT §2.5 s. 11) |
| Q5, Q6, Q8, Q9, Q11, Q12 | Inget svar |
| Q7 | Delvis: i slutgodkännandetest "ska transaktions-id och motsvarande fält vara unika" (TGT §2.11 s. 19). Vilken kvittens en dubblett ger anges inte |
| Q10 | Inget svar; inget testfall med rollkonflikt |
| D6 (designbeslut) | Besvaras av TGT §2.16, §2.18 och AGT-P §2.6–2.7 – se F9 |

---

## 5. STRUKTURER: FÖRTECKNING ÖVER TESTFALL

Gemensamt för alla fall där inget annat sägs: varje mottaget PRODAT/UTILTS kvitteras med positivt CONTRL; CONTRL och APERAK begärs i allt vi sänder. PRODAT-APERAK har alltid `BGM/1225 = 34`. Positivt: `ERC/C901/9321 = 100`, `FTX+AAO/C108/4440 = OK`. UTILTS-APERAK: `BGM/1001 = 312` positivt, `313` negativt. UTILTS-ERR: `STS+E01::260+41+<kod>::260`. "Portalen" = testsystemet 91100 i rollen nätägare. O = obligatoriskt för godkännande, F = frivilligt, b = alternativ till ordinarie.

### 5.1 TGT PRODAT – leverantör (huvudtestcase 1–3; TGT s. 36–55, summering s. 79–80)

| ID | Namn | Testkund | Vi sänder | Vi tar emot | Förväntad kvittens | Krav |
|---|---|---|---|---|---|---|
| 1.1.1 | Z01LK | 20 | Z01; CONTRL och positivt APERAK på Z02 | CONTRL; Z02LK | Inget APERAK på Z01 | **F** |
| 1.2.1 | Z03L, extra info | 1 | Z03L; CONTRL + pos. APERAK på Z04 | CONTRL, pos. APERAK, Z04L | pos. | O |
| 1.2.2 | Z03LK, minsta info | 20 | Z03LK; CONTRL + pos. APERAK på Z04 | CONTRL, pos. APERAK, Z04LK | pos. | O |
| 1.2.3, 1.2.4 | utgått juni 2012 | | | | | – |
| 1.2.5 | Z04D mottagningspliktig produktion (endast el) | 19 | CONTRL + pos. APERAK | Z04D | pos. | O |
| 1.3.1 | Fel anläggningsid | 5 | Z03 med anläggningsid som inte finns hos mottagaren | CONTRL; neg. APERAK | ERC 40, FTX 105, "The object could not be identified" | O – vi ska kunna **ta emot** negativt APERAK |
| 1.3.2 | Fel nätområdesid | 7 (gas 6) | Z03LK med okänt nätområdesid | CONTRL; neg. APERAK | ERC 42, fält 260, "Felaktigt nätområdesid TEX" | O |
| 1.3.3 | Fel transaktionstyp, fel balansansvarig, ärendereferens saknas | 7 | Z03 med tre fel (filen får manipuleras manuellt) | CONTRL; neg. APERAK med tre fel | 42/223 "Felaktig transaktionstyp Z26"; 41/226 "Ärendereferens saknas, kundid=196604072782"; 42/262 "Felaktig balansansvarig 99999" | O |
| 1.3.4 | Två godkända + en avvisad (datum) | 7, 9, 10 | **Ett** Z03 med 3 anläggningar; testkund 9 har för gammalt startdatum | CONTRL; APERAK med 100 / 42 / 100 | tk 9: 42/210 "Felaktigt avtal, startdatum 20030801" | O (eller b) |
| 1.3.4b | Avvisad Z03 (en anläggning) | 9 | Z03 med en anläggning, gammalt datum | CONTRL; neg. APERAK | 42/210 | b – bara om systemet inte kan sända flera anläggningar |
| 1.4.1 | utgått | | | | | – |
| 1.4.2 | Ärendereferens, årsförbrukning, konstant saknas, fel startdatum | 12, 13, 14 | Z03 med 3 anläggningar; CONTRL; **APERAK på felaktigt Z04** | CONTRL, pos. APERAK (alla 3), Z04 med 3 anläggningar varav tk 12 och 13 felaktiga | Vi ska sända: tk 14 → 100/OK. tk 12 → 42/210 "Felaktig avtal, startdatum 2040-08-01" och/eller 41/213 "Årsförbrukning saknas". tk 13 → 41/214 "Konstant saknas" och/eller 41/226 "Ärendereferens saknas, kundid=196501022773" | O (eller b). Minst ett fel per avvisad anläggning; koder exakta; text ej blank |
| 1.4.2b | Som 1.4.2, en anläggning | 12 | Z03 (en anläggning); CONTRL; neg. APERAK på Z04 | Z04 med fyra fel | Minst ett av: 42/210, 41/213, 41/214, 41/226 ("…kundid=196805249288") | b |
| 1.4.3 | Avvisad Z04D, anläggningsreferens saknas (endast el) | 19 | CONTRL; neg. APERAK | Z04D utan fält 319 | 41/319 "Referens till anläggning saknas" | O |
| 1.5.1 | Syntaxfel – negativt CONTRL | 12 | Z03; **negativt CONTRL** på första Z04; pos. APERAK på omsänt Z04 | CONTRL, pos. APERAK, Z04 med syntaxfel (fel segmentantal i UNT; BGM/1004 saknas) utan CONTRL-begäran; därefter rättat Z04, CONTRL begärs ej | neg. CONTRL, sedan pos. APERAK | O – "hantera omsänt meddelande" |
| 2.1.1 | Z06F ändrad avräkningsmetod, mätmetod, rapporteringsfrekvens | 3 | CONTRL + pos. APERAK | Z06F | pos. | O. Före test: anläggningen har mätmetod profil, frekvens M, månadsavräknad |
| 2.1.2 | Z06F ändrad räkneverkskod (endast el) | 1 | CONTRL + pos. APERAK | Z06F | pos. | O |
| 2.1.3 | Z06G ändrad anläggningsadress | 11 | CONTRL + pos. APERAK | Z06G | pos. | O. Lagrad adress ska före testet vara en annan än filens |
| 2.2.1 | Z06F felaktigt anläggningsid | 8 | CONTRL; neg. APERAK | Z06F med okänt anläggningsid | 40/105 "The object could not be identified" **eller** 42/209 "Felaktigt anläggningsid 735999888000000055" | O |
| 2.2.2 | Z06F antal siffror saknas | 8 | CONTRL; neg. APERAK | Z06F utan antal heltalssiffror | 41/218 "Antal siffror saknas" | O |
| 2.3.1 | Z10M mätarbyte (mätarnr + antal siffror) | 8 | CONTRL + pos. APERAK | Z10M | pos. | O. Förslagsvis efter 2.4.2 |
| 2.3.2 | Z10M mätarbyte (mätarnr + avräkningsmetod + mätmetod) | 18 | CONTRL + pos. APERAK | Z10M | pos. | O |
| 2.4.1 | Z10M samma mätarnummer | 3 | CONTRL; neg. APERAK | Z10M, nytt = gammalt mätarnr | 42/224 "Felaktigt mätarnummer M13333" | O. Bör köras efter 2.1.1 |
| 2.4.2 | Z10M konstant saknas | 8 | CONTRL; neg. APERAK | Z10M utan konstant | 41/214 "Konstant saknas" | O |
| 2.5.1 | Z09F avtal om kvartsvärden (endast el) | 11 | Z09F | CONTRL, pos. APERAK | pos. | O |
| 2.5.2 | Z09G avtal om kvartsvärden upphör (endast el) | 18 | Z09G | CONTRL, pos. APERAK | pos. | O |
| 2.5.3 | Z09D nytt avtal om produktion (endast el) | 10 | Z09D | CONTRL, pos. APERAK | pos. | O |
| 3.1.1 | Z05L | 20 | CONTRL + pos. APERAK | Z05L | pos. | O |
| 3.1.2 | Z05LK | 8 | CONTRL + pos. APERAK | Z05LK | pos. | O |
| 3.2.1 | Z05LK felaktigt anläggningsid | 7 | CONTRL; neg. APERAK | Z05LK med okänt anläggningsid | 40/105 **eller** 42/209 "Felaktigt anläggningsid 735999888000000093" | O |
| 3.2.2 | utgått | | | | | – |

Fel som leverantörssystemet självt måste **upptäcka och koda** i APERAK: 41/213, 41/214, 41/218, 41/226, 41/319, 42/210 (startdatum för långt fram), 42/224 (oförändrat mätarnr), 40/105 eller 42/209 (okänd anläggning). Fel det måste kunna **framställa** i eget Z03 (ev. manuellt): okänt anläggningsid, okänt nätområdesid, fel transaktionstyp (Z26), saknad ärendereferens, okänd balansansvarig (99999), för gammalt startdatum. Syntaxfel det måste upptäcka: fel UNT-räknare, saknat BGM/1004.

### 5.2 TGT PRODAT – energitjänsteföretag (huvudtestcase 8–9, endast el; TGT s. 76–79, summering s. 81)

| ID | Namn | Testkund | Vi sänder | Vi tar emot | Kvittens | Krav |
|---|---|---|---|---|---|---|
| 8.1.1 | Z13V, Z14V | 71 (jfr 10) | Z13V; CONTRL + pos. APERAK på Z14V | CONTRL, pos. APERAK, Z14V | pos. | O |
| 8.1.2 | Z13V, Z14N | 70 → Z14N enligt 72 | Z13V; CONTRL + pos. APERAK på Z14N | CONTRL, pos. APERAK, Z14N | pos. | O |
| 8.1.3 | Z13VH, Z14VH | 73 | Z13VH; CONTRL + pos. APERAK på Z14VH | CONTRL, pos. APERAK, Z14VH | pos. | O |
| 8.2.1 | Avvisad Z14V | 71 | CONTRL; neg. APERAK | Z14V som inte kan knytas till något Z13V (fel rapportstartdatum, oväntat anläggnings-id, okänd ärendereferens, okänt kund-id) | ERC 40 eller 42; FTX fältnr eller 40-felslag; relevant text | O |
| 9.1.1 | Z15V | 74 | CONTRL + pos. APERAK | Z15V (tillståndet måste vara aktivt; tillstånds-id har fast värde enligt Bilaga 1) | pos. | O |
| 9.1.2 | Z18V, Z15V | 75 | Z18V; CONTRL + pos. APERAK på Z15V | CONTRL, pos. APERAK, Z15V | pos. | O |
| 9.2.1 | Avvisad Z15V | 74 | CONTRL; neg. APERAK | Z15V med ogiltig statuskod/orsakskod (tillståndet aktivt) | 42/322 "Felaktigt tillståndets status <kod>" eller 42/324 "Felaktig orsak till tillståndets upphörande <kod>" | O |

Nätägarfall som visar vad motparten sänder till en ESCO/leverantör (s. 68–75): 4.7.1 Z13V utan transaktionstyp → 41/223 "Transaktionstyp saknas"; 6.3.1 Z18V utan orsak → 41/324 "Orsak till tillståndets upphörande saknas" eller 40/107 "Aktören är inte knuten till aktuell anläggning"; 5.4.1 Z09D utan både start- och slutdatum → 41/210 "Avtal, startdatum saknas" och/eller 41/211 "Avtal, slutdatum saknas"; 4.3.5 Z03 med personnummer med fel checksiffra → 42/227 "Felaktigt kund-id 196408233235"; 4.3.2 okänt nätområde → 42/260 eller 40/105. Testsystemet kontrollerar sedan version 4.1 att Z14 innehåller anläggningsadress (TGT §1.2 s. 8).

### 5.3 TGT UTILTS – leverantör (U1, U2; TGT s. 82–98, summering s. 112–113)

Alla: mottagning från Portalen. BA-märkta fall (U1.3.2BA, U1.5.1BA, U1.6.xBA, U2.1.7BA, U2.3.2BA, U2.5.xBA, U2.6.xBA) riktar sig enligt scenariotexterna till balansansvarig part och är inte med nedan; summeringstabellen är gemensam och säger det inte uttryckligen (tolkning).

| ID | Namn | Testanl. | Innehåll från portalen | Vårt svar | Krav |
|---|---|---|---|---|---|
| U1.1.1 | Korrekt S02 (exempel 4a) | 1 | S02 | pos. APERAK | O |
| U1.2.1 | S02 anvisningsfel | 2 | tx1: Enhet saknas; tx2: upplösning 60 eller 15 kombinerad med månad | ett neg. APERAK: tx1 41/264 MANDATORY FIELD MISSING; tx2 42/508 INCORRECT DATA 60 (eller 15) | O (eller b) |
| U1.2.1b | samma, två APERAK | 2 | | två neg. APERAK | b |
| U1.2.2 | S02 funktionsfel | 3 | tx1: fel antal månader; tx2: okänt anläggnings-id | ett UTILTS-ERR: tx1 **E87**, tx2 **E10**; portalen svarar APERAK | O (eller b) |
| U1.2.2b | samma, två ERR | 3 | | två UTILTS-ERR; två APERAK i retur | b |
| U1.3.1 | Korrekt S03 (exempel S03-1) | 15 | S03 | ett pos. APERAK | O (eller b) |
| U1.3.1b | samma, ett APERAK per transaktion (tre) | 15 | | flera pos. APERAK | b |
| U1.4.1 | S03 anvisningsfel | 16 | andelstal saknas | neg. APERAK 41/515 MANDATORY FIELD MISSING | O |
| U1.4.2 | S03 funktionsfel | 16 | okänt nätområde | UTILTS-ERR **E49** | O |
| U2.1.1 | Korrekt E66 periodisk månadsavläsning (ex. 1b, utan PRODAT-referens) | 4 | E66 | pos. APERAK | O |
| U2.1.2 | Korrekt E66 två register (ex. 1c) | 5 | E66 | pos. APERAK | O |
| U2.1.4 | Korrekt E66 saknat värde (ex. 1g) | 7 | två tx: mätarställningar + energi till sista avläsning; resten av månaden NULL-energi | ett pos. APERAK med referens till båda | O (eller b) |
| U2.1.4b | samma, två APERAK | 7 | | två pos. APERAK | b |
| U2.1.5 | Korrekt E66 energi per kvart, månadsavräknad (ex. 1h) | 8 | E66 | pos. APERAK | O |
| U2.1.6 | Korrekt E66 dygnsavräknad kvart (ex. 2a, första tx) | 9 | E66 | pos. APERAK | O |
| U2.1.7 | Korrekt E66 dygnsavräknad kvart utan mätarställningar (jfr ex. 3b) | 17 | E66 | pos. APERAK | O |
| U2.1.8 | Korrekt E66 mätarbyte kvartsmätare (ex. 2c) | 10 | E66, två tx | ett pos. APERAK | O (eller b) |
| U2.1.8b | samma, två APERAK | 10 | | två pos. APERAK | b |
| U2.2.1 | E66 anvisningsfel (SCH) | 11 | tx1: mätarnr saknas; tx2: mätarställning saknas (bara energi) | neg. APERAK: tx1 41/224; tx2 41 med fält **514, 517, 224 eller 527**; MANDATORY FIELD MISSING | O (eller b) |
| U2.2.1b | samma, två APERAK | 11 | | två neg. APERAK | b |
| U2.2.2 | E66 anvisningsfel (kvart) | 12 | registreringstidpunkt saknas | neg. APERAK 41/512 MANDATORY FIELD MISSING | O |
| U2.2.3 | E66 funktionsfel (SCH) | 13 | tx1: mätarnummer stämmer inte med testdata; tx2: registreringstidpunkt tidigare än datum för senaste mätarställningen | ett UTILTS-ERR: tx1 **E61**, tx2 **E50** | O (eller b) |
| U2.2.3b | samma, två ERR | 13 | | två UTILTS-ERR | b |
| U2.2.4 | E66 funktionsfel (kvart) | 14 | tx1: period ett dygn men värden för 22 timmar; tx2: okänd räkneverkskod (inte 901) | ett UTILTS-ERR: tx1 **E87 eller E50**; tx2 **E62** | O (eller b) |
| U2.2.4b | samma, två ERR | 14 | | två UTILTS-ERR | b |
| U2.3.2 | Korrekt E31 slutliga andelstal (ex. E31-4, första tx) | 19 | E31 | pos. APERAK | O |
| U2.4.1 | E31 anvisningsfel | 19 | tidsserieprodukt saknas | neg. APERAK 41, fält **511a, 511b, 511c, 511d eller 511e** | O |
| U2.4.3 | E31 funktionsfel | 19 | senaste uppdateringstidpunkt före observationsperiodens slut | UTILTS-ERR **E50** | O |

Felkoder ett leverantörssystem måste kunna generera: APERAK 41 med 224, 264, 512, 515, 511a–e, (514/517/527); APERAK 42 med 508; UTILTS-ERR E10, E49, E50, E61, E62, E87. (För balansansvarig tillkommer E73 fel enhet, E98 fel tecken, E29/E14, 41/223, 41/269b, 42/508 "INCORRECT DATA 1".)

### 5.4 TGT UTILTS – energitjänsteföretag (U3; TGT s. 102–103, summering s. 113)

| ID | Namn | Testanl. | Från portalen | Vårt svar | Krav |
|---|---|---|---|---|---|
| U3.1.1 | Korrekt E66 periodisk månadsavläsning (ex. 1b, utan PRODAT-referens, till ESCO) | 4 | E66 | pos. APERAK | O |
| U3.1.2 | Korrekt E66 dygnsavräknad kvart (ex. 2g, till ESCO) | 9 | E66 | pos. APERAK | O |
| U3.2.1 | E66 anvisningsfel (kvart) | 12 | registreringstidpunkt saknas | neg. APERAK 313, 41/512 MANDATORY FIELD MISSING | O |
| U3.2.2 | E66 funktionsfel (kvart) | 14, första tx | period ett dygn, värden för 22 timmar | UTILTS-ERR **E87 eller E50**; portalen svarar APERAK | O |

### 5.5 AGT – leverantör och energitjänsteföretag

Körs i produktion mot 91100. Innehållet kontrolleras inte i detalj.

| ID | Roll | Riktning | Flöde | Klart när | Motsvarar TGT |
|---|---|---|---|---|---|
| L1 | EL | ut | Vi sänder valfritt Z03 (nätägare och mottagare = 91100) → pos. CONTRL om begärt → **neg. APERAK** från portalen (innehållet okänt) | vi mottagit neg. APERAK | – |
| L2 | EL | in | Z04 från portalen, CONTRL begärs → vi sänder pos. CONTRL + **neg. APERAK** | portalen mottagit neg. APERAK | – |
| L3 | EL | in | Z05 → pos. CONTRL + neg. APERAK | d:o | – |
| L4 | EL | in | Z06 → pos. CONTRL + neg. APERAK | d:o | – |
| L5 | EL | in | Z10 → pos. CONTRL + neg. APERAK | d:o | – |
| L7 | EL (endast el) | ut | Valfritt Z09F eller Z09G till 91100 → CONTRL → neg. APERAK | vi mottagit neg. APERAK | – |
| UL1 | EL | in | S03 → pos. CONTRL + **negativt UTILTS** → APERAK från portalen | vi mottagit APERAK | U1.3.1 |
| UL2 | EL | in | E66 kvart → pos. CONTRL + neg. UTILTS → APERAK | d:o | U2.1.6 |
| UL3 | EL | in | E66 SCH → d:o | d:o | U2.1.1 |
| UL4 | EL | in | S02 → d:o | d:o | U1.1.1 |
| UL6 | EL | in | E31 SCH → d:o | d:o | U2.3.2 |
| E3 | ES | ut | Valfritt Z13V till 91100 → CONTRL → neg. APERAK | vi mottagit neg. APERAK | delvis 8.1.2 |
| E4 | ES | ut | Valfritt Z13VH → CONTRL → neg. APERAK | d:o | delvis 8.1.3 |
| E5 | ES | in | Z14V → pos. CONTRL + neg. APERAK | portalen mottagit neg. APERAK | delvis 8.1.1 |
| E6 | ES | in | Z14N → pos. CONTRL + neg. APERAK | d:o | delvis 8.1.2 |
| E7 | ES | in | Z15V → pos. CONTRL + neg. APERAK | d:o | 9.1.1 |
| E8 | ES | ut | Valfritt Z18V till 91100 → CONTRL → neg. APERAK | vi mottagit neg. APERAK | delvis 9.1.2 |
| UE1 | ES | in | E66 kvart → pos. CONTRL + neg. UTILTS → APERAK | vi mottagit APERAK | U3.1.2 |
| UE2 | ES | in | E66 SCH → d:o | d:o | U3.1.1 |

Obligatoriskt: leverantör sex PRODAT-fall (L1–L5, L7; L6 var MSCONS) och fem UTILTS-fall (UL1–UL4, UL6; UL5 utgick 2017). ESCO sex PRODAT-fall (E3–E8) och två UTILTS-fall (UE1, UE2). I UTILTS-AGT: svarar vi med negativt APERAK i stället för negativt UTILTS ska felen rättas och testet startas om.

### 5.6 Testdata och fasta värden (ur TGT-text och GAS)

| Uppgift | Värde | Källa |
|---|---|---|
| Testsystemets Ediel-id / SMTP | 91100 / 91100@ediel.se | TGT §2.15 |
| Testsystemets balansansvarig | 91109 | TGT §2.15; GAS |
| Test-Ediel-id för systemleverantör | 92xxx | TGT §2.16 |
| Felaktig balansansvarig i 1.3.3 | 99999 | TGT 1.3.3; GAS tk 7 |
| Fel transaktionstyp i 1.3.3 | Z26 (Z04A) | GAS tk 7 |
| Felaktiga startdatum | 2003-08-01 (för gammalt), 2040-08-01 (för långt fram) | TGT 1.3.4, 1.4.2; GAS tk 9, 12 |
| Dynamiska datum | avtal start 10:e eller 15:e i nästa månad; Z05 slut 15:e (25:e för tk 41) i nästa månad; giltighetsdatum Z06/Z10 den 28:e föregående månad | GAS |
| El-id som nämns i TGT | anläggning 735999888000000055 (tk 8/44), 735999888000000093 (tk 7); kund 196604072782 (tk 7), 196501022773 (tk 13), 196805249288 (tk 12), 193301205419 (tk 45), 196408233235 (tk 55, fel checksiffra); mätare M13333 (tk 3); nätområde TEX / TEY som felaktiga | TGT |
| Kund-id-kvalificerare | personnr `1131=SE2, 3055=260`; org.nr `SE1/260`; nätägarens kundnr `3055=89` | GAS |

**GAS, bladet "Skillnader mot elens tester" (visar indirekt elens regler):** el använder EAN-nummer som anläggnings-id (fält 209, 233) där gas använder egna id; serie-id (fält 240) utgick på el oktober 2011 men finns kvar på gas; el använder tidpunkten 0000 för leverantörsbyten där gas använder 0600 (0500 sommartid); elens testnätområden heter TES/TET (gas ZES/ZET); el har månadsavlästa där gas har årsavlästa; gas har produktkod 6113/6109, enhet m3 och fältet värmevärdesområde (320); inga Z09-tester på gas; gasens UNH-kod E2SE8A (2008). Testfall som saknas på gas: 2.1.2, 5.1.2 (räkneverkskod), 3.2.2; räkneverk 2 borttaget i 1.2.1/4.2.1.

### 5.7 NBS/XML mot eSett – berör det elhandelsföretag eller ESCO?

**Nej, inte för ett bolag som varken är nätägare, balansansvarig part eller trader.** Motivering:
- NBS-T §1.1 s. 3 riktar sig till "systemleverantörer, nätägare, balansansvariga parter/trader"; §2.2 s. 8: den som testar har rollen nätägare, balansansvarig eller trader; §2.8.1 s. 11 delar testerna i "system åt nätägare" och "system åt balansansvarig part/trader".
- NBS-A §2.6 s. 6: "Samtliga nätägare och balansansvariga parter/trader ska utföra AGT." Inga fall för leverantör eller energitjänsteföretag.
- Meddelanden: E66 produktion och E31 aggregerat (nätägare → eSett), A07/A08 bekräftelser, A12 avräkningsresultat, A01 bilateral handel. Leverantören förekommer bara som datafält (`Balance Supplier ID` i E31, NBS-T bilaga s. 34–37).

| Testfall | Roll |
|---|---|
| NBS-E66-RPMI-01, NBS-E31-RECI-01/-02, NBS-E31-MEPI-01, NBS-E31-MGXI-MGCO-03, NBS-A08-MGCO-01, NBS-A12-MGIO-01/-04/-06/-E1; AGT NBSN1–NBSN5 (+NBSN3b) | nätägare |
| NBS-A12-MGIO-02, NBS-A12-MGIO-E2; AGT NBSB1 (frivilligt) | balansansvarig part |
| NBS-A01-BITI-BICO-01, NBS-A07-BICO-BITI-02, NBS-A08-BICO-03/-04, NBS-A12-SERO-03/-05/-07/-E3; AGT NBSB2–NBSB4 | balansansvarig part och trader |

Blir ett elhandelsföretag i plattformen självt balansansvarigt eller trader gäller NBS-testerna för den rollen; det är då en tredje roll, inte DDQ. Kvittensmodellen är en annan (positiv `A01` / negativ `A02` på dokumentnivå, `999` på objektnivå) och A12 över sommartidsskiften har 100 respektive 92 kvartar (NBS-T bilaga s. 39–43) – till skillnad från UTILTS (alltid 96, UTL-01).

---

## 6. MOTSÄGELSER

**Mellan dokument**

1. **Svensk och engelsk TGT, testfall 9.2.1:** svenskan `ERC/C901/9321 = 42` (s. 79), engelskan `= 41` (s. 80). Fältnummer (322/324) och feltext är lika. Texterna ("Felaktigt …") hör till kod 42; svenskan bör gälla. Enda kodskillnaden som den maskinella jämförelsen av samtliga testfall hittade.
2. **TGT-EN §2.6** saknar testmomentet "Omsändning (av PRODAT) efter negativ CONTRL" som finns i svenskan (s. 12).
3. **TGT-EN §2.12** säger att testfallen inte kan köras parallellt; svenskan säger bara att ett testfall i taget kan vara öppet. **TGT-EN §2.14** hänvisar för 30-minutersgränsen till "the metering regulation"; svenskan till "reglerna för svarstider för APERAK". TGT-EN begränsar testsystemets CONTRL-begäran till "UTILTS-messages"; svenskan säger "de meddelanden".
4. **TGT-EN §5.9** inleds "In version 2.0 or later … performed by suppliers and gridowners" (ESCO saknas) och har 4.6.1 två gånger i nätägartabellen (andra ska vara 4.6.3). Versionshistoriken i TGT-EN är inte översatt men lika svenskan, med tillägg under 5.2.1 att text om 5.4.1 lagts in i översättningen. Testfallsuppsättningen är i övrigt identisk.
5. **Testflagga: testhandledningarna mot utkastets ID-06** (T §4.2: flagga `1` i test): testsystemet sänder aldrig flaggan (TGT §2.17; AGT-P/AGT-U §2.7).
6. **Application Reference:** TGT §2.15 anger bara `23-DDQ-PRODAT` för PRODAT på el; utkastets ID-02 (T §5.2.3) anger `23-DGI-PRODAT` för ESCO.
7. **Namn på intern systemleverantör:** TGT §2.18 "`<företag> (Systemleverantör)`"; NBS-T §2.15 "Systemleverantör för nnnnn".
8. **Tid till "Godkänd":** AGT-P/AGT-U "efter någon timme"; NBS-A "senast efter en timme".
9. **Parallella tester:** AGT-P/AGT-U §2.9 "Man kan inte ha flera tester igång samtidigt"; TGT §4.2.1 s. 33 tillåter ofta parallella testfall.

**Inom TGT**

10. §2.11 och §2.12 (s. 18–19): "Endast ett testfall i taget kan vara öppet" – mot §4.2.1 (s. 33) och testsystem 4.0 (s. 8): flera tester kan köras parallellt, med risk att portalen knyter meddelandet till fel testfall när flera väntar på samma meddelandetyp.
11. §2.8.1 (s. 14) säger "sex olika huvudtestcase" men listar åtta (1–6, 8, 9); §2.8.2 (s. 16) säger fyra och utelämnar U3.
12. §2.8.1.3 (s. 15): "9.1 Korrekt PRODAT – sändning Z15, mottagning Z18" – omvänt mot testfallen (ESCO sänder Z18, tar emot Z15).
13. Scenario 1.4 (s. 43) "Innehåller två testfall" – tre aktiva (1.4.2, 1.4.2b, 1.4.3). 3.1.2 har stegbeteckningarna e, f i stället för b, c. 6.2.2 (s. 75) "Testsystemet skapar Z09" i ett Z18-fall.
14. FTX-elementet skrivs `FTX+AAO/C108/4441` i U2.2.1, U2.2.2, U3.2.1 (s. 93–94, 103); övriga fall har `C107/4441`.
15. Datumformat i feltexter: "20030801" (1.3.4) mot "2040-08-01" (1.4.2). Texten kontrolleras inte, bara att den inte är blank.
16. Versionshistorik 3.5 (s. 8): testkund 20 och 58 "för några av testerna … f.n. frivilliga" – summeringen 5.9 märker bara 1.1.1 och 4.1.1 som frivilliga.
17. U1.3.1b: löptexten "flera APERAK" (s. 85), summeringen "tre APERAK-kvittenser" (s. 112).

**Inom AGT-P / AGT-U**

18. AGT-P §3.1 (s. 10): "sju AGT-testfall, N1–N5, N7–N8" men avsnittet beskriver även N9–N12 (elva).
19. AGT-P E7 steg b: "CONTRL begärs i avsänt Z05" (ska vara Z15V). E8 inledning: aktören ska "skicka tillbaka ett positivt CONTRL och ett negativ APERAK", men stegen a–d visar att aktören sänder Z18V och tar emot CONTRL och negativt APERAK (5.0.2 kallas "texträttelse i testfall E8").
20. AGT-U UL2, UE1, UB8: rubrik KVART men steg b säger "med timvärden".

**Inom GAS**

21. Testkund 7, kolumn 3.2.1: "sätts av avsändaren (15:e i nästa månad)" står på raden Födelsedatum (249) – radförskjutning, avser slutdatum. Testkund 12 (1.4.2B, 1.5.1): fält 233 = ANLID-10160 men fält 209 = ANLID-10120. Testkund 48 (4.4.1B): serie-id ANLID-54000. Testkund 45 (4.3.4): anläggnings-id ANLID-47000, samma som testkund 47. Testkund 8 (2.4.2): giltighetsdatum kl 00.00, övriga 06.00.

**Kvarstående luckor:** el-versionen av Bilaga 1 (testkund 19, 20, 56–75) och UTILTS-bilagan (testanläggning 1–24) saknas i underlaget; utan dem kan testdata för ESCO-fallen (tillstånds-id, anläggningsadress i Z14, status- och orsakskoder) inte anges.
