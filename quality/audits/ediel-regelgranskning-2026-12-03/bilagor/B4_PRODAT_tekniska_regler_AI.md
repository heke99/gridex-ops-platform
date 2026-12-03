# r4 – PRODAT/APERAK 26.A och 27.A, Generella tekniska regler 24.A.6, APERAK 05.B.5, AI-listan 14.A.3, Excel "Uppgifter i PRODAT 26-A"

> **Läsanvisning.** Detta är en läsrapport; kravspecifikationens avsnitt 1 gäller där de skiljer sig. Rättat efter att bilagan skrevs: orsakskoden vid avslut på ESCO:s begäran är B80 (testdata; anvisningens exempel med B79 är fel). PRODAT till fel mottagare ska ge negativt APERAK (P §3.2 s. 90), inte hållas. Z04A får inte stoppas av kravet på bilateral överenskommelse (EIFS 11 kap. 12 §, fråga Q24). Sidhänvisningarna för ACK-22, ACK-35, ENV-20, EL-22, EL-24 och EL-25 är rättade i huvuddokumentet.

Förkortningar: **P** = PRODAT/APERAK 26.A rev 4 (2026-11-04), **P27** = 27.A rev 1 (2026-11-04, gäller 2027-04-01), **T** = Generella tekniska regler 24.A rev 6 (2026-02-20), **A5** = APERAK-anvisning 05.B rev 5 (2026-08-07), **AI** = AI-listan 14.A rev 3, **PX** = Excel. Sidnummer är tagna ur att/-filernas sidfötter ("Sida N av M"); A5 och AI har sidnummer i sidhuvudet "n(26)" resp. "n(11)".

## 1. LÄSKVITTO

| Dokument | Rader | Läst | Delvis / anmärkning |
|---|---|---|---|
| P (clean/7cf0aa5d…, identisk med 58faf3d3…, cmp lika) | 4417 | 1–4417 (block 1–43, 44–893, 894–1693, 1694–2593, 2594–3493, 3494–4417) | §2.2.1 modeller är bilder: lästa som PDF s. 24–36. Bilaga 4 gråmarkering syns inte i texten: läst som PDF s. 122–127. §2.5 och §3.4 (diagram) finns som text. §2.4 naturgas läst, redovisas bara som avgränsning |
| P27 (clean/05d37d42…) | 4508 | Fullständig `diff` mot P (639 diffrader, alla lästa) + riktad läsning av rad 998–1016 och alla träffar på S19/sistahands/energidelning/E2SE5A | Oförändrade rader är inte lästa en gång till; de är per definition identiska med P |
| T (clean/ec6fce2c…) | 2239 | 1–2239 (1–760, 760–1479, 1480–2239) | Bild 1 (kvittensflöde), PKI-livscykelfigur och SMTP-scenariofigurer är bilder; bildtexterna och omgivande text är lästa, bilderna inte öppnade |
| A5 (clean/89feaf3c…) | 883 | 1–883 | Kap. 4 har trasig numrering i källan (innehållsförteckning säger kap. 5–8, texten kap. 4–7); meddelandediagrammet 3.4 läst som text |
| AI (clean/70d0f133…) | 389 | 1–389 | — |
| PX (zip/…april 2026.xlsx, båda kopiorna cmp lika) | 125 rader, 17 kolumner, 1 blad | alla celler, inga cellkommentarer | — |

## 2. REGLER SOM SAKNAS I UTKASTET

Typ T om inget annat anges. Roll A = alla.

### Styrning, version, anslutning

| ID | Typ | Källa | Roll | Villkor | Utfall |
|---|---|---|---|---|---|
| GOV-08 | T | T §1.4 s. 4 | A | Ny anvisningsversion börjar gälla | Aktuell version ska alltid användas; under två veckor från giltighetsdagen ska även närmast föregående giltiga version kunna hanteras. Gäller alla anvisningar (inte bara UTILTS som utkastet anger). För 27.A: E2SE7A från 2027-04-01, E2SE6A ska kunna tas emot t.o.m. 2027-04-14 |
| GOV-09 | T | T §1.4 s. 4 | A | Omsändning över ett versionsskifte | Den version som gäller när meddelandet sänds används, om inget annat överenskommits bilateralt |
| GOV-10 | T | P §1.5 s. 6; T §1.4 s. 4 | A | Planering | Versionsbyte högst två gånger per år (april/oktober), publiceras normalt minst 6 månader i förväg; revisioner kan komma löpande → regelkatalogen måste kunna ta en ny revision utan versionsbyte |
| GOV-11 | T | T §7.3 s. 37; §5.2.1 s. 26 | A | Bolag ska använda Ediel-id (även i NAD) | Bolaget ska ha giltigt Ediel-/EDI-avtal med Svenska kraftnät. Saknar någon part Ediel-avtal krävs separat EDI-avtal mellan parterna |
| GOV-12 | T | T §7.4 s. 37 | A | Bolag är Ediel-aktör | Per aktör (själv eller via ombud): minst en inloggning på Edielportalen; minst en kontaktperson synlig för andra (namn/roll, telefon, e-post); minst en mottagare av "Nyhetsbrev för tekniska ändringar"; en Certifikatansvarig om kryptering används. Uppgifter (SMTP-adress, ombud, subadress, kontakter) ska hållas uppdaterade löpande |
| GOV-13 | T | P §1.3 s. 5; T §7.4 s. 37 | A | Före drift | Tester ska genomföras och godkännas innan systemet används driftmässigt; först systemleverantörens test, sedan aktörens egna |
| GOV-14 | T | P §2.1 s. 15 | A | Kancellering (Z03C, Z15C) och original | Avsändare och mottagare bör ha rutiner så att meddelanden sänds och behandlas i rätt ordning (kancellering får inte behandlas före originalet) |
| GOV-15 | T | T §7.7 s. 38 | A | Utväxlingslogg | Ska innehålla: tid sänt/mottaget, från/till, interchange-id, meddelandetyp, kvitterat eller ej. Rekommenderat: internt system samt om/hur konvertering skett, så att förloppet kan återskapas. Får ligga på separat minne under de 30 dagarna |

### Transport och certifikat

| ID | Typ | Källa | Roll | Villkor | Utfall |
|---|---|---|---|---|---|
| TR-09 | T | T §3.1 s. 21 | A | Sändande maildomän | SPF ska användas (regel sedan 2024-10-01) så att mottagaren kan verifiera att meddelandet kommer från angiven domän |
| TR-10 | T | T §5.4.1 s. 29–30 | A | Adressregistrering | Exakt en SMTP-adress per aktör för alla PRODAT-typer och exakt en för alla UTILTS-typer. Olika adresser för olika roller hos samma aktör är inte tillåtet (ett bolag med DDQ och DGI har alltså samma PRODAT-adress). PRODAT- och UTILTS-adressen får vara olika; el och gas får ha olika |
| TR-11 | T | T §5.4.4 s. 30 | A | Kvittens (CONTRL, APERAK, UTILTS-ERR) sänds | Sänds från den SMTP-adress originalet sändes till och adresseras från den aktör originalet var adresserat till. Mottagaradress slås upp via Ediel-id + Application Reference (T §5.5.2 s. 31–32) |
| TR-12 | T | T §3.1 s. 21 | A | Bolaget byter SMTP-adress | Meddelas minst 14 dagar i förväg; bytesdagen ska vara vardag; gammal och ny adress ska tas emot hela bytesdagen. Motparters byten slår igenom samma dag |
| TR-13 | T | T Bil. A.4.2 s. 52 | A | SMTP-adress för krypterade meddelanden ändras | Certifikatet är knutet till adressen: nytt certifikat behövs (eller det som redan hör till nya adressen) |
| TR-14 | T | T Bil. A.3.2.1 s. 43–44; A.3.4 s. 47; A.3.7 s. 49–50 | A | PRODAT krypteras | S/MIME v2 eller senare, "enveloped-only" (ingen signering beskrivs någonstans), PKCS#7; innehållskryptering 3DES `des-ede3-cbc` (OID 1.2.840.113549.3.7), nyckelkryptering `rsaEncryption`; inre MIME-del utan `Mime-Version`; yttre `Content-Type: application/pkcs7-mime; smime-type=enveloped-data; name=smime.p7m`, base64 |
| TR-15 | T | T Bil. A.3.2.1–A.3.2.2 s. 43–45; A.3.3 s. 46; A.3.4 s. 47 | A | Mottagarens certifikat behövs | Hämtas med LDAP (v2) från `sodir01.expisoft.se:389`, sökning på attributet `mail` (motpartens SMTP-adress), attribut `userCertificate`. Certifikat och CRL cachas lokalt. Sökning efter samma identitet högst en gång per timme; ingen sökning om ett giltigt, ospärrat certifikat med återstående giltighet större än marginaltiden (2 veckor, A.4.8 s. 54) finns lokalt; sökning ska göras om lokalt certifikat spärrats |
| TR-16 | T | T Bil. A.3.2.1 s. 44; A.3.4 s. 47 | A | Före kryptering | CA-signatur verifieras; certifikatet och kedjan kontrolleras mot alla aktuella CRL (en per CA-certifikat: V2 `cn=EDIEL CA v2,o=Steria AB,c=SE`, V3 `cn=EDIEL CA v3,o=Expisoft AB,c=SE`). Kan ny CRL inte hämtas används föregående, även utgången, och administratören larmas. CRL: giltighet 24 h, ny varje timme |
| TR-17 | T | T Bil. A.3.4 s. 47–48 | A | Certifikat valideras | X.509 v3; `keyUsage` (critical) = keyEncipherment + digitalSignature; okänd critical extension → certifikatet får inte godkännas. V2-kedja SHA-1/RSA 2048, V3-kedja SHA-256, rot 4096 bitar; systemcertifikat 2048 bitar, livslängd 5 år. Systemet ska hantera mer än ett CA-certifikat |
| TR-18 | T | T Bil. A.4.2 s. 52; A.3.4 s. 47 | A | Eget certifikat | Levereras som PKCS#12 med PIN (SMS); nytt ska beställas minst två veckor före utgång och installeras snarast; komprometterat certifikat ska spärras omgående. Eget certifikat behöver inte kontrolleras mot CRL |
| TR-19 | T | T §3.1 s. 20; Bil. A.3.2.1 s. 44 | A | Inget giltigt certifikat för mottagaren / tillfälligt systemfel | Meddelandet sänds i klartext (A.3.2.1: "skall"; §3.1: "får", endast undantagsvis vid tillfälliga fel) och administratören larmas. TLS gäller ändå. Utkastets TR-04 bör skärpas till detta |
| TR-20 | T | T Bil. A.1.1 s. 40 | A | Mottagning | Mottagaren bör kunna avkoda oavsett om `Mime-Version` finns. `Content-Disposition`/filnamn är frivilligt. Filen får inte ha inledande styrtecken, radbrytningar eller vara Unicode/UTF-8 |
| TR-21 | T | T Bil. A.4.10 s. 55–56 | A | Sändning misslyckas / SMTP-relä kan inte leverera / mottagning kan inte behandlas | Larm till administratör i alla tre fallen. Systemet måste ta emot och visa leveransrapporter `multipart/report; report-type=delivery-status` |
| TR-22 | T | T Bil. A.2.2 s. 42 | A | TLS | Version 1.2 eller senare om inte annan TLS-version överenskommits bilateralt; SSL 2/3 förbjudna; STARTTLS rekommenderas; giltigt, ospärrat servercertifikat från betrodd CA; samma skyddsnivå hela vägen även via mellanhänder |
| TR-23 | T | T §7.6 s. 37 | A | Mottaget meddelande för stort att behandla | Avvisas om möjligt med negativt APERAK; kan det behandlas får det inte avvisas oavsett storlek. Större än 10 MB får överenskommas bilateralt |

### Kuvert, adressering, syntax

| ID | Typ | Källa | Roll | Villkor | Utfall |
|---|---|---|---|---|---|
| ENV-14 | T | T §4.2.1 s. 24–25; §5.2.3 s. 27; P Bil. 5 s. 128 | A | PRODAT-kuvert | Subadress (UNB 0008/0014, an..14, versaler, inga Å/Ä/Ö) får användas för PRODAT och dess APERAK parallellt med Application Reference (ex. `11111:ZZ:PRODAT+22222:ZZ:SCH`). Används inte i UTILTS. Motpartens subadress hämtas från Edielportalen |
| ENV-15 | T | T §2.1.3 s. 15–16, §2.1.4 s. 18; A5 §7.2 s. 23 | A | Kvittens byggs på original med subadresser | Avsändare och mottagare byter plats med sina subadresser; UCI S002/S003 återger originalets UNB inkl. kvalificerare och subadress. Ex.: original `…+91100:ZZ:PRODAT+88888:ZZ…` → `UNB+UNOC:3+88888:ZZ+91100:ZZ:PRODAT…`, `UCI+<ref>+91100:ZZ:PRODAT+88888:ZZ+1` |
| ENV-16 | T | T §4.2.1 s. 24 | A | UNB 0007 | `ZZ` för femsiffrigt Ediel-id, `14` för GLN, `ZZZ` för EIC. I PRODAT används femsiffriga Ediel-id om inget annat överenskommits bilateralt (P §4.4 s. 110) |
| ENV-17 | T | T §4.1.1 s. 23; §1.6 (18.A.3) s. 8 | A | Längdkontroll | Släpptecknet `?` räknas inte in i fältlängden; ett fält på 35 tecken som innehåller `:` blir 36 tecken i filen och får inte avvisas. Decimaltecken är punkt |
| ENV-18 | T | T §7.5 s. 37 | A | Segment/element som varken finns i UN/EDIFACT, Ediel-anvisning eller implementationsguide | Ska avvisas av mottagaren |
| ENV-19 | T | T §2.1.2 s. 13 | A | Syntaxkontroll (tillägg till ENV-06) | Även: inte fler element i ett segment eller sammansatt element än tillåtet. Dubblettkontroll av interchange-id görs typiskt bara mot "aktiva" meddelanden i loggen |
| ENV-20 | T | T §2.1.3 s. 15–16 | A | Original-UNB-referens längre än 14 tecken | De 14 första tecknen sätts i UCI 0020 |
| ENV-21 | T | T §6 s. 34; P §4.2 s. 110 | A | Identitetsfält | Å/Ä/Ö förbjudna i dokument-id, transaktions-id, anläggnings-id, serie-id, bud-id, nätområde, mätarnummer och subadress. NBSP bör behandlas som blanktecken vid avvisning på avslutande blanktecken |
| ENV-22 | T | T §6.1 s. 34 | A | CONTRL tas emot | CONTRL behöver inte följa UNOC (UNOB:2 eller UNOC:3 tillåtet); tolken måste klara båda |
| ENV-23 | T | T §7.9 s. 38 | A | Tidpunkt vid midnatt | Anges 0000, aldrig 2400 (2400 bara i versionen EDIEL2) |
| ENV-24 | T | T §5.5.3 s. 32–33 | A | Inkommande fil ska styras | Läs i ordning: mottagare i UNB, juridisk mottagare i NAD, Application Reference, meddelandetyp i UNH. APERAK med Application Reference är svar på PRODAT eller UTILTS; `DDQ`/`DGI` i `23-…-PRODAT` skiljer leverantörsbyte från tillståndshantering |

### Kvittenser

| ID | Typ | Källa | Roll | Villkor | Utfall |
|---|---|---|---|---|---|
| ACK-21 | T | T §2 s. 11; §2.2 s. 18 | A | Negativt APERAK mottaget | Automatiskt larm; ska alltid tas om hand (P §3.2 s. 88). Positiva ska kunna hanteras automatiskt (P §3.1 s. 88) |
| ACK-22 | T | T §2.1.2 s. 13; §2.2 s. 18 | A | CONTRL eller APERAK mottaget | Aldrig CONTRL på CONTRL; aldrig APERAK på CONTRL eller på APERAK; CONTRL sänds på APERAK |
| ACK-23 | T | T §2.1 s. 12 | A | CONTRL-frist | "Senast inom 30 minuter från det att avsändaren har sänt iväg" (inte från mottagandet); normalt 3 min från ankomst till EDI-konverteraren. Utkastets ACK-01 anger inte startpunkten |
| ACK-24 | T | T §2.2 s. 18; P Bil. 4 s. 122 | A | PRODAT med kvittensbegäran `NA` eller utan begäran | Får inte avvisas för det; positivt APERAK bör sändas ändå; negativt ska alltid sändas. Avvisning endast om fält 313 saknas eller är annat än `AB`/`NA` |
| ACK-25 | T | P §3.2 s. 89 | A | Ett APERAK | Får svara på bara ett PRODAT; flera APERAK (t.ex. ett per anläggning) för samma PRODAT är tillåtet → matchningen ska klara delkvittenser som kommer i flera filer |
| ACK-26 | T | P §3.2 s. 89 | A | Samma anläggning med samma bytestidpunkt i flera PRODAT | Bara det första korrekta beaktas; senare avvisas som applikationsfel (ERC 40). Rättelser av avvisade tas om hand |
| ACK-27 | T | P §3.3 s. 94–95 | A | ERC 40 byggs/tolkas | A903 måste vara en av: 100 typ ej implementerad, 102 huvudet kunde inte läsas, 103 dubblett av meddelandet, 104 liknande meddelande mottaget tidigare, 105 anläggningen kan inte identifieras, 106 liknande meddelande från annan aktör, 107 aktören inte knuten till anläggningen, 108 aktören redan knuten till anläggningen, 109 period där bara tidpunkt förväntas, 110 okänd eller ogiltig avsändare. 101 finns inte (utkastets ACK-08 skriver "100–110"). Fasta svenska texter enligt §3.3 s. 95 |
| ACK-28 | T | P §3.3 s. 96 | A | ERC 41 / 42 | Text exakt `<Fältnamn> saknas` resp. `Felaktigt <fältnamn> <värde>`; fältnummer tre siffror utan suffix (228-1 → 228). Saknas anläggnings-id (209) eller ärendereferens (226) läggs `, kundid=<227>` till i texten |
| ACK-29 | T | P §3.2 s. 90; §3.5 s. 105 | A | Flera fel på samma anläggning | Om möjligt rapporteras alla; ett ERC+FTX(+RFF) per fel. Systemet ska kunna ta emot flera ERC-grupper för samma RFF+Z07/LI |
| ACK-30 | T | P §3.2 s. 90; A5 §3.2 s. 9 | A | PRODAT till fel mottagare / fel subadress | Negativt APERAK (applikationsfel); når det ingen applikation alls får negativt CONTRL sändas |
| ACK-31 | T | P §3.5 s. 100 | A | Mottaget APERAK med annan BGM-funktion än 27/34 | Inget syntaxfel, inget negativt CONTRL; avsändaren bör kontaktas (manuell handläggning). Funktion 34 används även när behandlingen avbrutits efter några anläggningar: då saknas kvittens för resten och manuell kontakt bör tas |
| ACK-32 | T | P Bil. 4 s. 122 | A | Application Reference fel eller saknas i mottaget PRODAT | APERAK-svarets UNB får den kod det borde ha varit. Ingen ERC-kod föreskrivs |
| ACK-33 | T | P Bil. 4 s. 121 | A | Kvalificerare eller kodlisteansvarig fel | Felet rapporteras på det fält kvalificeraren hör till (fel 1131/3055 i NAD+UD → fält 227) |
| ACK-34 | T | P Bil. 4 s. 121–127 (grå rader) | A | Fält 204, 301, 315, 258, 212, 249, 303, 215, 219, 225, 308, 240, 229, 230, 316, 237, 250–253, 317, 318 | Behöver inte kontrolleras, vare sig de finns eller inte; datumformat bör ändå kontrolleras |
| ACK-35 | T | P §3.3 s. 91; §3.5 s. 107 | A | APERAK-referenser | `RFF+Z07` obligatorisk om anläggnings-id fanns i kvitterad anläggning (alltså inte för Z13, Z14N); `RFF+LI` obligatorisk om ärendereferens fanns. `DTM+178` ankomsttid är frivillig |
| ACK-36 | T | T §7.5 s. 37 | A | Fält märkt D där noteringen inte säger vad som gäller för undertypen | Fältet är frivilligt (O); mottagaren behöver inte läsa in det |

### Elhandelsföretag

| ID | Typ | Källa | Villkor | Utfall |
|---|---|---|---|---|
| EL-19 | T | P Bil. 1 s. 111 | Z01 sänt | Nätägaren är skyldig att svara med Z02 eller negativt APERAK inom 30 minuter. Begäran om APERAK är frivillig i Z01 (fält 313 O); Z02 begär APERAK och ska kvitteras |
| EL-20 | T | P Bil. 4 s. 123 | Z01/Z03 byggs | Startdatum (210) får vara högst 14 månader framåt; annars avvisning. Anläggnings-id och nätområde ska finnas hos mottagaren |
| EL-21 | T | P §2.6 s. 59; Bil. 1 s. 114 | Mätmetod i Z03 / Z09F / Z09G | Z03: `Z04` (avtal om kvartsmätning) eller `Z03` (nätägaren avgör). Z09F: alltid `Z04`. Z09G: alltid `Z03`. `Z02` ska inte sändas på elmarknaden (utgått 2025-01-01, P §1.7 s. 8) |
| EL-22 | T | P §2.2 s. 17; §2.6 s. 52; §3.3 s. 95 | Z09D | Antingen avtalsstart (DTM+92) eller avtalsslut (DTM+93), aldrig båda; båda → ERC 40 / 109. Inget giltighetsdatum, ingen mätmetod, ingen elanvändare. Gäller all produktion från 26.A (inte bara mikroproduktion) |
| EL-23 | T | P §2.2 s. 17; §2.6 s. 52 | Z06/Z10 gäller ändring före leveransstart | DTM+92 är då obligatoriskt och meddelandet sänds till den framtida leverantören. Efter Z06F sänds dock inga mätvärden till framtida leverantör (Bil. 1 s. 113) |
| EL-24 | T | P Bil. 1 s. 112 | Z10 (E58) mottaget | Giltighetsdatum är alltid kl. 00:00 bytesdagen; två avläsningar (slut- och startställning) följer i UTILTS. Antal LIN = antal register på nya mätaren; gamla uppgifter bara för ett register |
| EL-25 | T | P Bil. 1 s. 112–113 | Z06 mottaget | E64 (F): följs alltid av UTILTS (utom till framtida leverantör; vid ändrat antal siffror bara om registret varvat). E32 (G): följs inte av avläsning. I båda sänds alla Z06-uppgifter. Framtida ändring: Z06F kan komma även när mätaren inte varvat, och mottagaren ska redan nu klara det (P kap. 1 s. 3) |
| EL-26 | R | P Bil. 1 s. 111; Bil. 3 s. 120 | Z06E / ändrad fakturaadress i Z04, Z06, Z10 | Manuell kontroll rekommenderas innan kund- eller fakturauppgifter förs in; fakturaadress ska inte föras in automatiskt |
| EL-27 | T | P §2.2 s. 20; §2.6 s. 68 | Räkneverkskod (259) finns i Z04/Z06F/Z10 | Betyder att mätarställningar kommer i UTILTS; saknas den kommer inga. Konstant (214) och antal siffror (218) är obligatoriska i samma fall |
| EL-28 | T | P Bil. 2 s. 116–118 | Flera register i Z04/Z06/Z10 | LIN upprepas per register med `+1:<n>` (n börjar om på 1 per anläggning; 314 löper vidare). Register ≥ 2 bär 209, 258, 213 (R i Z04), 214/218/259 enligt villkor; övriga uppgifter tas alltid från register 1 och ignoreras i register ≥ 2. Flera mätare på en anläggning rapporteras som skilda (fiktiva) anläggnings-id. Produktkod bara på första registret |
| EL-29 | T | P §2.6 s. 82 | Kund-id väljs | Prioritet: 1) personnummer 12 siffror (`SE2`) eller organisationsnummer 10 (`SE1`), 2) födelsedatum 8 siffror (`1`), 3) nätägarens kund-id (3055=`89`, 1131 utelämnas). Samordningsnummer = personnummer. Personnummer får bara användas efter överenskommelse med elanvändaren. Används annat id än personnummer/födelsedatum bör DTM+329 sändas |
| EL-30 | T | P Bil. 4 s. 126 | Kund-id kontrolleras | Organisationsnummer: 10 tecken och korrekt checksiffra. Personnummer/samordningsnummer: 12 tecken och korrekt checksiffra på de tio sista. Födelsedatum: CCYYMMDD |
| EL-31 | T | P §2.6 s. 67; Bil. 4 s. 124 | Undertyper som kräver bilateral överenskommelse | Z04A (`Z26`), Z06E utom vid dödsfall (`E34`), Z08LK (`Z23` i Z08), `Z25` i Z03/Z04/Z05. Systemet ska ha en uttrycklig motpartsinställning; utan den ska sådana inte sändas |
| EL-32 | T | P §3.2 s. 89 | Z03C sänt enligt kancelleringsreglerna innan nätägarens Z04 gått iväg | Besvaras alltid med positivt APERAK |
| EL-33 | T | P §2.6 s. 70–72 | Produktkod (242) i Z04/Z06/Z10 | Giltiga: L639Q, L640Q, L654Q (från 2026-10-01), L917, L633Q–L638Q, L641Q, L642Q, L651Q–L653Q, med mätmetod/avräkningsmetod enligt tabell (avsnitt 5.6). L917 med mätmetod Z02 ska inte ge negativt APERAK (P §1.7 s. 10) |
| EL-34 | T | P Bil. 3 s. 119–120 | Namn och adress byggs/tolkas | Privatperson: efternamn i fält 1, förnamn i fält 2 om de kan delas, annars allt i fält 1; omvänd ordning får inte avvisas. Företagsnamn > 35 tecken fortsätter i fält 2; vid sammanslagning läggs blanktecken in när fält 1 är exakt 34 tecken (rekommendation, 26.A.4). Adress: gata / box / c/o i fält 1/2/3; fält 1 får aldrig vara tomt om 2 eller 3 är ifyllt (sätt `.`). Postnummer utan blanksteg. Postnr/ort för anläggning anges om möjligt |

### Energitjänsteföretag

| ID | Typ | Källa | Villkor | Utfall |
|---|---|---|---|---|
| ES-18 | T | P §2.2 s. 16, 23; §2.6 s. 49, 79, 81; Bil. 5 s. 139 | Z13 byggs | `LIN+<n>` utan anläggnings-id; ingen `RFF+Z05`; `NAD+UD` med id, namn och landskod (obligatorisk sedan 25.A.3) men utan adress, postnr, ort; ingen NAD+IT, ingen NAD+Z02. Obligatoriskt: DTM+90, mätmetod (`Z03` eller `Z04`), riktning, energiprodukt, rapporteringsfrekvens, transaktionstyp, RFF+LI, RFF+ANJ. Syfte (CCI Z24) ska anges för privatkunder |
| ES-19 | T | P §2.6 s. 74 | Riktning i Z13 | Normalt `E19` (ej specificerat), eftersom kunden väljer anläggningar på Mina sidor. `E17`/`E18` används vid energidelning |
| ES-20 | T | P §2.6 s. 70; Bil. 5 s. 139 | Energiprodukt (506) | `8716867000030` i **andra** 7110-positionen: `CAV+::::8716867000030` (fyra kolon). Produktkod 242 ligger i första: `CAV+:::L917` |
| ES-21 | T | P §2.6 s. 51; Bil. 4 s. 123 | Z13VH | DTM+90 och DTM+91 får inte vara framtida; DTM+91 sänds |
| ES-22 | T | P §2.2 s. 23; §2.6 s. 83; §1.7 (26.A.0) s. 8 | Z14 V/VH mottaget | Anläggningsadress `NAD+IT` (233 = 209, 234) är obligatorisk från 26.A; postnr/ort/land frivilliga. Även energiprodukt, elanvändare (id, namn, land) och – för privatkund – samma syfte som i Z13 ingår. En LIN per anläggning |
| ES-23 | T | P §2.6 s. 75–76 | Status per typ | Z14 V/VH: `A74`. Z14N: `A76` eller `A13`. Z15: `A74` eller `A75` kan förekomma (exempel Z15: `A75`; Z15C: `A74`). Z18 har inget statusfält |
| ES-24 | T | P Bil. 4 s. 125; §2.6 s. 80 | Z18 byggs / Z15 mottaget | Tillståndets id (`RFF+Z09`) ska vara känt hos mottagaren. Z15 bär samma ärendereferens som ett eventuellt Z18. Z15C bär samma ärendereferens och samma DTM+164 som det Z15 som annulleras |
| ES-25 | T | P §2.2 s. 16, 18, 21, 22; Bil. 5 s. 142 | Z18 byggs | LIN med anläggnings-id, DTM+164 (obligatorisk), DTM+693 (frivillig), CCI Z13 `S17`, CCI Z25 orsak, RFF+Z05, RFF+LI, RFF+Z09, NAD+UD (id, namn, land). Bara `S17` är tillåten i Z18 (Bil. 4 s. 124) |
| ES-26 | T | P Bil. 4 s. 122; §3.3 s. 95 | Z13 sänt utan avtal med nätägaren, eller avsändaren inte godkänd | Negativt APERAK ERC 40 / 110 "Okänd eller ogiltig avsändare". Systemet bör kräva registrerat nätägaravtal per motpart innan Z13 köas |
| ES-27 | T | P §1.3 s. 5; T §5.4.1 s. 30; §5.5.3 s. 33 | Nätägaren har skilda system för tillstånd och leverantörsbyte | Samma SMTP-adress, men kvittenser och svar kan komma från olika system; `23-DGI-PRODAT` styr |
| ES-28 | T | P §2.3 s. 36 | Energidelning (får användas från 2027-01-01) före 27.A | Samma typer med `S17`; `S18` används inte; bara tidslängd och mätmetod 15 minuter; riktning `E18` för anläggningar vars energi delas, `E17` för mottagande, `E19` när båda finns |
| ES-29 | T | P §1.7 (25.A.2) s. 8 | Nytt Z13 medan ett tidigare från samma aktör är obesvarat | Regeln om avvisning med negativt APERAK har utgått; hur tillkommande anläggningar ska hanteras är uttryckligen inte fastställt i P |

### AI-listan

| ID | Typ | Källa | Roll | Villkor | Utfall |
|---|---|---|---|---|---|
| AI-01 | T | AI §1.1 s. 3 | EL | AI-lista mottagen | Jämförs mot egna register och ger en avvikelselista; får inte uppdatera automatiskt. Avvikelser utreds först |
| AI-02 | T | AI §1.4 s. 4; §2.2 s. 7; §3 s. 8 | EL | Filformat | Semikolonseparerad textfil, filtyp `.csv` från 2025-10-01 (tidigare `.skv`), version `Ver20140401`. Filnamn (förslag): `AI_<avs>_<mott>_<från>_<till>_<skapad CCYYMMDDHHmm>.csv`, `BI_<avs>_<mott>_<giltighetsdatum>_<skapad>.csv` |
| AI-03 | T | AI §2–2.1 s. 6–7 | EL | AI-lista tolkas | En huvudpost, sedan en eller flera detaljrader per anläggning. Period i huvudet: från och med FrånDatum till (inte med) TillDatum. Detaljradens Från/Till är giltighetsperiod och fylls bara i när datumet ligger inom huvudets period. Flera rader per anläggning vid ändring av nätområde, balansansvarig, mätarnummer, avräkningsmetod, rapporteringsfrekvens, mätmetod, produktkod eller kund-id; sorterade i datumordning (tomt Från först, tomt Till sist). En fil behöver inte täcka mer än en månad |
| AI-04 | T | AI §3.1 s. 8–9 | EL | Elhandelsföretag sänder AI-lista | Fälten mätarnummer, avräkningsmetod, årsförbrukning, rapporteringsfrekvens, mätmetod och produktkod lämnas tomma; övriga "ska alltid anges". Avslutande semikolon på varje detaljrad ska alltid sändas |
| AI-05 | T | AI §1.1 s. 3; §3.2 s. 9–10 | EL | BI-lista | Sänds bara av elnätsföretag: byte av anläggnings-id, nätområde eller nätföretag, med GiltighetsDatum; en detaljrad per anläggning. Systemet ska kunna ta emot och föreslå (inte automatiskt göra) id-bytet |
| AI-06 | T | AI §1.1 s. 3 | EL | Användning | Listan får inte ersätta PRODAT-funktioner (t.ex. inte byte av balansansvarig) |
| AI-07 | T | T §3.1 s. 20–21; Bil. A.1 s. 39 | EL | Transport av AI-lista | Vanlig e-post, inte Ediel-kuvert; TLS ska användas om möjligt (stark rekommendation). Innehåller personuppgifter |

## 3. FEL ELLER OSÄKERHETER I UTKASTET

| Utkast | Källan säger | Rättelse |
|---|---|---|
| Exempel B: `UNT+14+1'` | Exemplet har 15 segment (UNH, BGM, DTM, RFF, NAD, NAD, 2×(ERC, FTX, RFF, RFF), UNT). Jfr P Bil. 5 s. 131: 11 segment → `UNT+11` | `UNT+15+1'` |
| ACK-08: "FTX med fältnummer eller kod 100–110" | P §3.3 s. 94–95: koderna är 100, 102–110; 101 finns inte | "100, 102–110" |
| ACK-01: "senast 30 min" | T §2.1 s. 12: 30 minuter räknas från att avsändaren sänt iväg meddelandet; 3 minuter från ankomst till EDI-konverteraren | Ange startpunkten (ACK-23) |
| §1.1 Övergång: tvåveckorsregeln hänförs till "U Bilaga 1" och bara UTILTS | T §1.4 s. 4: generell regel för alla Ediel-anvisningar | Hänvisa till T §1.4; gäller även PRODAT 27.A (GOV-08) |
| TR-04: "PRODAT får sändas i klartext" | T Bil. A.3.2.1 s. 44: "skall meddelandet skickas i klartext" + larm; §3.1 s. 20: får ske endast i undantagsfall vid tillfälliga fel | Skärp formuleringen (TR-19) |
| TR-03: bara "S/MIME-krypteras" | T Bil. A.3.7 s. 49–50: 3DES-EDE3-CBC, RSA, enveloped-only, S/MIME v2+ | Lägg till algoritmer (TR-14); notera att ingen signering finns |
| §3.4, tabellen CCI: `Z14 | 242 / 506` utan position; saknar Z02, Z03, Z05, Z06, Z07, Z08, Z09, Z16, Z17 | P §2.6 s. 56–73: 242 i första 7110, 506 i andra; CCI-koderna Z02 konstant, Z03 gammal konstant, Z05 antal siffror, Z06 gamla antal siffror, Z07 installationsstatus (Z11/Z12), Z08 tariff, Z09 prioritet (P/A), Z16 räkneverkskod, Z17 kundstatus (Z41) | Komplettera enligt avsnitt 5.3 |
| §3.4, tabellen RFF saknar VC, XA, Z06, Z08 | P §2.6 s. 46, 78–79 | VC = leverantörens avtalsnr (308); XA = avsändarens org.nr (315, i SG6 efter NAD+FR, bara Z03); Z06 serie-id och Z08 värmevärdesområde bara gas |
| §3.4: "DTM 354 … `15:806`, `1:802`" | P §2.6 s. 53: även `60:806`, `1:801`; format 804 (dagar) bara efter överenskommelse. Elmarknaden ska klara kvart och månad | Komplettera |
| §3.4: "75 fält × 13 typer" | PX och P §2.2: 74 numrerade fält + 3 grupprader (Elanvändare, Anläggning, Fakturamottagare). Bil. 4 har dessutom nr 230 (adress 2) som inte finns i §2.2 | "74 fält" |
| ES-08: uppräkningen av Z14 | P §2.2 s. 22–23: även energiprodukt, elanvändare och obligatorisk anläggningsadress (NAD+IT) | Komplettera (ES-22) |
| ES-13 (H): "ESCO sänder Z18 → Z15 B80" | P Bil. 5 s. 140–142: exemplen Z18 och Z15 bär båda `B79` ("Slutkunden har återkallat tillståndet"); modellen för Z18 (s. 36) listar B77–B80, Bil. 4 s. 125 tillåter B77–B80 och E37 i båda | Systemet får inte kräva B80 i Z15 efter Z18 eller låsa Z18 till B80; se motsägelse 6.9 |
| ID-02: `23-<roll>-<typ>-<T/S>` | T §5.2.3 s. 27–28: fjärde delen är T/S **eller** processtyp (A05, A47 …) för UTILTS E5SE9B och senare "se vidare UTILTS-anvisningen" | Vilka typer som bär processtyp avgörs i U; för E66 visar T-exemplen `-T`. Osäkerhet, inte fel |
| ENV-05: "Versaler, inga blanktecken" | T §6 s. 34: gäller "om inte annat överenskoms"; P Bil. 5 s. 135–136 har själv gemener i BGM-id och ärendereferens | Mottagning får inte avvisa gemener i id-fält; egen sändning använder versaler |
| ACK-07: "PRODAT-huvud oläsligt … APERAK med BGM-funktion 27" | P §3.5 s. 100 + §3.3 s. 94: funktion 27 med minst ett ERC; för oläsligt huvud ERC 40 / FTX 102; för sekvensfel anger Bil. 4 s. 122 bara "negativt APERAK (kod 27)" utan ERC-kod | Ange ERC 40/102 för huvudfel; ERC-kod för sekvensfel är inte fastställd i källan |
| Exempel D punkt 1: "samma fil sänds igen med samma UNB-referens" | P §4.1 s. 109 säger bara att omsändning får göras när meddelandet inte kom fram; T §1.4 s. 4 att omsändning följer den version som gäller vid sändningen. Samma UNB-referens föreskrivs inte | Märk som designbeslut |
| Rollmatris: "AI-lista | får sända och ta emot" utan regler | AI §3.1: elhandelsföretag sänder med sex fält tomma; BI bara nätföretag | AI-01–AI-07 |
| §1.1: "PRODAT Bilaga 4 anger E2SE5A … fel i källan" | Bekräftas: se Q2 | Behåll, stärk med Q2-svaret |

## 4. SVAR PÅ ÖPPNA FRÅGOR

| Fråga | Svar ur mina dokument |
|---|---|
| Q1 | Besvaras inte. T §2.2 s. 19 listar bara en UNH-kod för UTILTS (`E5SE5A`, från 2025-06-01). T §1.4 s. 4: aktuell version ska användas; föregående bara två veckor |
| Q2 | Ja, `E2SE6A` är enda giltiga kod för el i dag. P §2.6 UNH s. 43 och APERAK-UNH s. 99: "E2SE6A (elmarknaden)"; P §1.7 26.A.0 s. 8: "Då anges ny version i UNH-segmentet (E2SE6A)"; alla el-exempel i Bil. 5 har E2SE6A; T §2.2 s. 19: E2SE6A från 2026-04-01 och fotnot att E2SE5A "Upphör att gälla 2026-04-01". Bil. 4-raden (s. 122) är inte underhållen: P27 Bil. 4 s. 122 säger fortfarande E2SE5A trots att P27 UNH säger E2SE7A |
| Q3 | Besvaras inte (UTILTS). T §2.1.2 s. 13 säger bara att ett CONTRL skapas per överföring oavsett antal transaktioner |
| Q4 | Besvaras inte. Ledtrådar: P §3.2 s. 89 (samma anläggning med samma bytestidpunkt i senare PRODAT avvisas → ett nytt Z04/Z05 med **annan** tidpunkt omfattas inte av dubblettregeln); BGM 1225 `5` "ersättning" finns som frivillig kod (fält 204, kontrolleras inte) men ingen regel beskriver användningen |
| Q5 | Besvaras inte |
| Q6 | Besvaras inte. P §2.1 s. 14: Z13 sänds bara "från energitjänsteföretag"; Application Reference `23-DGI-PRODAT` |
| Q7 | Besvaras inte för UTILTS. För PRODAT: samma BGM-id → ERC 40 / 103 (P §3.3 s. 94); T §2.2 s. 18: aldrig två motstridiga APERAK på samma meddelande |
| Q8 | Bara utväxlingsloggen: minst 30 dagar (T §7.7.1 s. 38). Inget om råfiler, mätvärden, ärenden |
| Q9 | Besvaras inte. P känner bara `A76` "tillstånd ej givet inom tidsram" i Z14N |
| Q10 | För PRODAT finns fältnummer 311 (Bil. 4 s. 122), men föreskriven åtgärd är att APERAK-svarets UNB bär rätt kod, inte en ERC-kod. UTILTS-delen (311 mot 509) besvaras inte här; T §5.2.3 s. 27 säger bara att rollkoden i Application Reference ska vara samma som NAD/3035 (fält 509) |
| Q11 | Besvaras inte |
| Q12 | Besvaras inte. Men 14-månadersgränsen finns som teknisk kontrollregel: P Bil. 4 s. 123, fält 210, "Z01, Z03 – datum får ej vara större än 14 månader framåt" |

## 5. STRUKTURER

### 5.1 PRODAT-fältmatris (P §2.2 s. 16–24; cellvärden hämtade maskinellt ur PX och kontrollerade mot P – R/D/O-värdena är identiska i båda)

R obligatorisk, D villkorlig, O frivillig, - används inte. Gäller första registret. "Villkoren angivna i detta kapitel gäller före eventuellt motstridiga villkor angivna i bilaga 4" (P s. 16). 74 numrerade fält + 3 grupprader.

| Fält | Namn | Z01 | Z02 | Z03 | Z04 | Z05 | Z06 | Z08 | Z09 | Z10 | Z13 | Z14 | Z15 | Z18 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 311 | Application Reference | R | R | R | R | R | R | R | R | R | R | R | R | R |
| 312 | Version | R | R | R | R | R | R | R | R | R | R | R | R | R |
| 202 | Meddelandenamn | R | R | R | R | R | R | R | R | R | R | R | R | R |
| 203 | Meddelandeidentifikation | R | R | R | R | R | R | R | R | R | R | R | R | R |
| 204 | Meddelandefunktion | O | O | O | O | O | O | O | O | O | O | O | O | O |
| 313 | Kvittensbegäran | O | R | R | R | R | R | R | R | R | R | R | R | R |
| 205 | Meddelandedatum | R | R | R | R | R | R | R | R | R | R | R | R | R |
| 206 | Tidszon | R | R | R | R | R | R | R | R | R | R | R | R | R |
| 301 | Fritext (huvud) | O | O | O | O | O | O | O | O | O | O | O | O | O |
| 207 | Avsändare (Ediel-ID) | R | R | R | R | R | R | R | R | R | R | R | R | R |
| 315 | Avsändarens org.nr | - | - | O | - | - | - | - | - | - | - | - | - | - |
| 208 | Mottagare (Ediel-ID) | R | R | R | R | R | R | R | R | R | R | R | R | R |
| 314 | Sekvensnummer | R | R | R | R | R | R | R | R | R | R | R | R | R |
| 209 | Anläggnings-id | R | R | R | R | R | R | R | R | R | - | D | R | R |
| 258 | Sekvensnummer | - | - | - | D | - | D | - | - | D | - | - | - | - |
| 210 | Avtal, startdatum | R | - | R | R | - | D | - | D | D | - | - | - | - |
| 211 | Avtal, slutdatum | - | - | - | - | R | O | R | D | - | - | - | - | - |
| 302 | Rapportstartdatum | - | - | - | O | - | - | - | - | - | R | D | - | - |
| 321 | Rapportslutdatum | - | - | - | - | - | - | - | - | - | D | D | - | - |
| 216 | Giltighetsdatum – giltig from | - | - | - | - | - | R | - | D | R | - | - | - | - |
| 212 | Datum för första mätaravläsning | - | - | - | O | - | - | - | - | - | - | - | - | - |
| 249 | Födelsedatum | O | O | O | O | O | O | O | - | - | - | - | - | - |
| 508 | Tidslängd (tidsperiod) | - | - | - | R | - | D | - | - | R | - | D | - | - |
| 326 | Tillståndets tidstämpel | - | - | - | - | - | - | - | - | - | - | D | O | O |
| 327 | Tjänsten/rapporteringen upphör | - | - | - | - | - | - | - | - | - | - | - | R | R |
| 303 | Fritext (per anläggning) | O | O | O | O | O | O | O | - | O | - | - | - | - |
| 213 | Uppskattad årsenergi | - | - | O | R | - | O | - | - | O | - | - | - | - |
| 214 | Konstant för mätare | - | - | - | D | - | D | - | - | D | - | - | - | - |
| 215 | Konstant, gammal mätare | - | - | - | - | - | - | - | - | O | - | - | - | - |
| 217 | Mätmetod | - | R | R | R | - | D | - | D | R | R | D | - | - |
| 218 | Antal siffror, mätare | - | - | - | D | - | D | - | - | D | - | - | - | - |
| 219 | Antal siffror, gammal mätare | - | - | - | - | - | - | - | - | O | - | - | - | - |
| 306 | Installationsstatus | - | - | - | R | - | D | - | - | - | - | - | - | - |
| 307 | Tariffkod | - | - | - | O | - | O | - | - | - | - | - | - | - |
| 220 | Prioritet | - | - | - | O | - | O | - | - | - | - | - | - | - |
| 222 | Rapporteringsfrekvens | - | - | - | R | - | R | - | - | R | R | D | - | - |
| 223 | Transaktionstyp (undertyp) | R | R | R | R | R | R | R | R | R | R | R | R | R |
| 259 | Mätare, tidsintervall (räkneverkskod) | - | - | - | D | - | D | - | - | D | - | - | - | - |
| 254 | Avräkningsmetod | - | - | - | R | - | D | - | - | D | - | - | - | - |
| 242 | Produktkod | - | - | - | R | - | D | - | - | D | - | - | - | - |
| 506 | Produkt id (Energiprodukt) | - | - | - | - | - | - | - | - | - | R | D | - | - |
| 310 | Kundstatus | - | - | - | - | D | D | - | D | - | - | - | - | - |
| 513 | Riktning (Typ av anläggning) | - | - | - | - | - | - | - | - | - | R | D | - | - |
| 322 | Tillståndets status | - | - | - | - | - | - | - | - | - | - | R | R | - |
| 323 | Tillståndets syfte | - | - | - | - | - | - | - | - | - | D | D | - | - |
| 324 | Orsak till tillståndets upphörande | - | - | - | - | - | - | - | - | - | - | - | R | R |
| 224 | Mätarnummer | - | - | - | R | O | O | O | - | R | - | - | - | - |
| 225 | Gammalt mätarnummer | - | - | - | - | - | - | - | - | R | - | - | - | - |
| 308 | Leverantörens avtalsnr | - | - | O | - | O | O | O | - | - | - | - | - | - |
| 260 | Nätområdesid | R | R | R | R | R | R | R | R | R | - | D | R | R |
| 320 | Värmevärdesområde | - | - | - | D | - | D | - | - | - | - | - | - | - |
| 240 | Serie-id | - | - | - | D | O | D | - | - | D | - | - | - | - |
| 319 | Referens till anläggning | - | - | - | D | - | - | - | - | - | - | - | - | - |
| 261 | Referens till avtal/fullmakt | R | - | R | - | - | - | - | - | - | R | - | - | - |
| 226 | Ärendereferens | R | R | R | R | R | R | R | R | R | R | R | R | R |
| 325 | Tillståndets id | - | - | - | - | - | - | - | - | - | - | D | R | R |
| - | Elanvändare | R | R | R | R | R | D | R | D | - | R | D | R | R |
| 227 | Kund-id | R | R | R | R | R | D | R | D | - | R | D | R | R |
| 228 | Namn-elanvändare | R | R | R | R | R | D | R | D | - | R | D | R | R |
| 229 | Adress-elanvändare | D | D | D | D | D | D | D | D | - | - | - | - | - |
| 231 | Postnr-elanvändare | R | R | R | R | R | D | R | D | - | - | - | - | - |
| 232 | Postort-elanvändare | R | R | R | R | R | D | R | D | - | - | - | - | - |
| 316 | Land-elanvändare | R | R | R | R | R | D | R | D | - | R | R | R | R |
| - | Anläggning | O | R | O | R | R | R | O | - | - | - | D | - | - |
| 233 | Anläggnings-id | D | R | D | R | R | R | D | - | - | - | R | - | - |
| 234 | Adress-anläggning | D | R | D | R | R | R | D | - | - | - | R | - | - |
| 235 | Postnr-anläggning | O | O | O | O | O | O | O | - | - | - | O | - | - |
| 236 | Postort-anläggning | O | O | O | O | O | O | O | - | - | - | O | - | - |
| 237 | Land-anläggning | O | O | O | O | O | O | O | - | - | - | O | - | - |
| - | Fakturamottagare | - | - | D | D | D | D | D | D | - | - | - | - | - |
| 250 | Fakturamottagare ID | - | - | D | D | D | D | D | D | - | - | - | - | - |
| 251 | Namn-fakturamottagare | - | - | D | D | D | D | D | D | - | - | - | - | - |
| 252 | Adress-fakturamottagare | - | - | D | D | D | D | D | D | - | - | - | - | - |
| 253 | Postnr-fakturamottgare | - | - | D | D | D | D | D | D | - | - | - | - | - |
| 317 | Postort-fakturamottagare | - | - | D | D | D | D | D | D | - | - | - | - | - |
| 318 | Land-fakturamottagare | - | - | D | D | D | D | D | D | - | - | - | - | - |
| 262 | Balansansvarig | - | - | R | R | R | R | R | R | R | - | - | - | - |

**Villkor för varje D (och särfall) per undertyp**

| Fält | Villkor |
|---|---|
| 313 | Z01: frivillig begäran. Alla andra: `AB` obligatoriskt |
| 209 | Z13: sänds aldrig. Z14V/VH: R. Z14N: sänds inte |
| 258 | Z04/Z06/Z10: R när mätaren har flera register, annars utelämnas |
| 210 | Z01, Z03 (L/LK/C), Z04: R. Z06/Z10: R om ändringen sker före leveransstart (sänds då till framtida leverantör). Z09: bara Z09D när produktionsavtal tecknas |
| 211 | Z05, Z08: R. Z06: O. Z09: bara Z09D när produktionsavtal upphör; aldrig tillsammans med 210 (fel 109) |
| 302 | Z04: O, bara om kvart-/timserier sänds och datumet avviker från avtalsstart. Z13: R. Z14V/VH: R. Z14N: nej. Z13VH: inte framtida |
| 321 | Z13/Z14: sänds om rapporteringen inte ska ske tills vidare. Z13VH: sänds, inte framtida. Z14N: nej |
| 216 | Z06, Z10: R. Z09B/E/F/G: R. Z09D: nej |
| 508 | Z04, Z10: R. Z06F: R; Z06E/G: O. Z14V/VH: R; Z14N: nej |
| 326 | Z14V/VH: R; Z14N: nej. Z15, Z18: O |
| 214, 218 | Z04, Z10: R om mätarställningar sänds i UTILTS. Z06F: R i samma fall; Z06E/G: O |
| 259 | Som 214; får på elmarknaden bara sändas om mätarställningar sänds i UTILTS |
| 217 | Z02, Z03, Z04, Z10, Z13: R. Z06F: R; Z06E/G: O. Z09F: R (`Z04`); Z09G: R (`Z03`); Z09B/D/E: nej. Z14V/VH: R; Z14N: nej |
| 306 | Z04: R. Z06F/G: R; Z06E: O |
| 222 | Z04, Z06 (alla), Z10, Z13: R. Z14V/VH: R; Z14N: nej |
| 254 | Z04: R. Z06F/G: R; Z06E: O. Z10: R om avräkningsmetoden ändrats eller ny mätare är under gränsen för månadsavräkning |
| 242 | Z04: R. Z06F/G: R (el); Z06E: O. Z10: R om produktkoden ändrats vid mätarbytet |
| 506, 513 | Z13: R. Z14V/VH: R; Z14N: nej |
| 310 | Bara vid dödsfall (`Z41`): Z05LK, Z06E, Z09E |
| 323 | Z13 och Z14V/VH: ska anges för privatkunder (i Z14 samma som i Z13); Z14N: nej |
| 260 | Alla utom Z13 och Z14N |
| 319 | Z04D: R (`RFF+Z07`), annars nej |
| 325 | Z14V/VH: R; Z14N: nej. Z15, Z18: R |
| 320, 240 | Bara naturgas |
| Elanvändare 227, 228, 231, 232, 316 | Z06: bara Z06E. Z09: bara Z09E. Z10: aldrig. Z14: V/VH ja, N nej. Z13/Z14/Z15/Z18: bara id, namn och land |
| 229 | När elanvändaren sänds och adress finns; aldrig i Z13/Z14/Z15/Z18 |
| Anläggning 233, 234 | Z02, Z04, Z05, Z06: R. Z01, Z03, Z08: frivillig grupp; sänds den är 233 och 234 obligatoriska. Z14V/VH: R; Z14N: nej. 233 = 209 |
| Fakturamottagare 250–253, 317, 318 | När fakturaadressen skiljer sig från elanvändarens; i Z09 bara Z09E. Sänds gruppen är id, namn, postnr, ort och land obligatoriska; adress "i förekommande fall" |
| 262 | Z03–Z10: R (Z05: gammal balansansvarig). Z01, Z02, Z13–Z18: nej |

Register 2 och högre (P Bil. 2 s. 117): 209 R/R/R (Z04/Z06/Z10), 258 R/R/R, 213 R/D/D (D = om uppgiften fanns för register 1), 214, 218, 259 D/D/D (alltid i Z04, Z06F, Z10 när mätarställningar sänds i UTILTS; i Z06E/G om uppgiften fanns för register 1).

### 5.2 PRODAT – segment i ordning (P §2.5 s. 40; §2.6 s. 42–86)

Diagram: UNH M1 · BGM M1 · DTM M2 · FTX O1 · SG4 R2 (NAD M1, SG6 O1: RFF M1) · SG8 M999 (LIN M1 · DTM D5 · FTX O1 · SG12 D1: QTY · SG14 D18: CCI M1, CAV R1 · SG16 D10: RFF · SG17 D4: NAD) · UNT M1. Segmentbeskrivningen kan sluta före sista oanvända element; konverteraren måste beskriva hela UN-meddelandet för korrekt syntaxkontroll (s. 42).

| # | Segment | Element (format) | Innehåll / koder | Fält |
|---|---|---|---|---|
| 1 | UNH | 0062 an..14; S009: 0065 `PRODAT`, 0052 `D`, 0054 `97A`, 0051 `UN`, 0057 an..6 | `E2SE6A` el, `E2SE6B` gas. Ex. `UNH+1+PRODAT:D:97A:UN:E2SE6A'` | 312 |
| 2 | BGM | C002/1001 an..3; 1004 an..35; 1225 an..3 (O); 4343 an..3 (R) | funktion Z01…Z18; unikt meddelande-id; `9` original / `5` ersättning; `AB` begär APERAK / `NA`. Ex. `BGM+Z03+SSA1234+9+AB'` | 202, 203, 204, 313 |
| 3 | DTM | C507: 2005 `137`, 2380 an..35, 2379 `203` | meddelandedatum CCYYMMDDHHmm, skapat i applikationen | 205 |
| 4 | DTM | `ZZZ`, värde `1`, format `805` | `DTM+ZZZ:1:805'`; all tid i PRODAT i normaltid (UTC+1) | 206 |
| 5 | FTX (O) | 4451 `AAI`; C108/4440 an..70 ×1–5 | `FTX+AAI+++text'`; avråds | 301 |
| 6 | SG4 NAD | 3035 `FR`; C082: 3039 an..35, 1131 `160`, 3055 `SVK`; 3207 `SE` | `NAD+FR+11111:160:SVK+++++++SE'` | 207 |
| 7 | SG6 RFF (O, bara Z03) | C506: 1153 `XA`, 1154 an..35 | `RFF+XA:5560600348'` | 315 |
| 8 | SG4 NAD | 3035 `DO`; som FR | `NAD+DO+22222:160:SVK+++++++SE'` | 208 |
| 9 | SG8 LIN | 1082 n..6; C212: 7140 an..35 (högst 25 tecken), 3055 `9` GS1 / `89` nätägaren; C829: 5495 `1`, 1082 n..6 | Löpnummer från 1, +1 per LIN. C212 obligatorisk i alla typer utom Z13 (och saknas i Z14N). C829 bara Z04/Z06/Z10 vid flera register. Ex. `LIN+1++735999888777777778:::9'`, `LIN+3++1234567:::89+1:2'`, `LIN+1'` | 314, 209, 258 |
| 10 | SG8 DTM (högst 5) | C507: kval, värde, format | `51` första avläsning (bara Z04, O) · `90` rapportstart (Z04 O, Z13, Z14) · `91` rapportslut (Z13, Z14) · `92` avtal start · `93` avtal slut · `157` giltig från · `329` födelsedatum (format `102` CCYYMMDD) · `354` tidslängd (format `801` år, `802` månader, `804` dagar, `806` minuter: `15:806`, `60:806`, `1:802`, `1:801`) · `693` tillståndets tidsstämpel · `164` tjänsten/rapporteringen upphör. Alla utom 329 och 354 i format `203` | 212, 302, 321, 210, 211, 216, 249, 508, 326, 327 |
| 11 | SG8 FTX (O) | 4451 `ACB`; 4440 an..70 ×1–5 | avråds | 303 |
| 12 | SG12 QTY | C186: 6063 `31`, 6060 n..15, 6411 `KWH` (O) | årsenergi, hela kWh. `QTY+31:300:KWH'` | 213 |
| 13 | SG14 CCI + CAV (högst 18 par) | CCI: C502/6313 an..3 → `CCI++<kod>'`. CAV: C889: 7111 an..3 (kodat) eller 7110 an..35 (fritt, 1:a eller 2:a positionen) | se 5.3 | — |
| 14 | SG16 RFF (högst 10) | C506: 1153 an..3, 1154 an..35 | `MG` mätarnummer (224) · `Z02` gammalt mätarnummer (225) · `VC` leverantörens avtalsnr (308) · `Z05` nätområde, 3 tecken (260) · `Z08` värmevärdesområde, gas (320) · `Z06` serie-id, gas (240) · `Z07` knuten förbrukningsanläggning, högst 25 tecken, Z04D (319) · `ANJ` avtal/fullmakt med elanvändaren (261) · `LI` ärendereferens (226) · `Z09` tillståndets id (325) | — |
| 15 | SG17 NAD `UD` | C082: 3039 an..35, 1131 `SE2`/`SE1`/`1` eller utelämnad, 3055 `260` eller `89`; C080: 3036 an..35 ×2; C059: 3042 an..35 ×3; 3164 an..35; 3251 an..9; 3207 an..3 | `NAD+UD+196011112775:SE2:260++ANDERS ANDERSSON+STORGATAN 8+STOCKHOLM++10100+SE'`. Finns segmentet sänds alltid C082 och landskod. Sänds inte i Z06F, Z06G, Z09B, Z09D, Z09F, Z09G, Z10, Z14N | 227, 228, 229, 232, 231, 316 |
| 16 | SG17 NAD `IT` | C082: 3039 (= 209), 3055 `9`/`89`; C059 ×3 (rad 1 M); 3164; 3251; 3207 (O) | `NAD+IT+735999888777777778::9+++SOLSTUGAN PL 820+KLINTEHAMN++62020+SE'`. Inget namn | 233, 234, 236, 235, 237 |
| 17 | SG17 NAD `IV` | som UD; C059 "anges om möjligt"; 3164, 3251, 3207 R | `NAD+IV+EL8392083203::89++ANDERS ANDERSSON+KOMETGATAN+NYBRO++43891+SE'` | 250, 251, 252, 317, 253, 318 |
| 18 | SG17 NAD `Z02` | C082: 3039, `160`, `SVK`; inget land (3207 används inte sedan 2006) | `NAD+Z02+55555:160:SVK'` | 262 |
| 19 | UNT | 0074 n..6; 0062 an..14 | antal segment inkl. UNH och UNT; samma referens som UNH | — |

Ordningen **inom** SG14, SG16 och SG17 är inte fast: exemplen i Bil. 5 har CCI-par, RFF och NAD i olika ordning (t.ex. NAD+Z02 före NAD+IT i Z06F, efter i Z06G). Tolken ska vara ordningsoberoende inom gruppen.

### 5.3 CCI/CAV-koder (P §2.6 s. 57–77)

| CCI | Fält | CAV-form | Värden | Används i |
|---|---|---|---|---|
| Z02 | 214 konstant | `CAV+:::10'` | tal > 0 | Z04, Z06, Z10 |
| Z03 | 215 gammal konstant | `CAV+:::1'` | — | Z10 (O) |
| Z04 | 217 mätmetod | `CAV+Z04'` | Z01 profil (månads-/årsmätt) · Z02 tim (ska inte sändas på el) · Z03 nätägaren avgör · Z04 15 minuter | Z02, Z03, Z04, Z06, Z09F/G, Z10, Z13, Z14 |
| Z05 | 218 antal siffror | `CAV+:::4'` | heltal > 0 | Z04, Z06, Z10 |
| Z06 | 219 antal siffror gammal mätare | `CAV+:::3'` | — | Z10 (O) |
| Z07 | 306 installationsstatus | `CAV+Z12'` | Z11 Closed · Z12 Active | Z04, Z06 |
| Z08 | 307 tariffkod | `CAV+xxx'` | bilateralt överenskomna koder | Z04, Z06 (O) |
| Z09 | 220 prioritet | `CAV+P'` | P prioriterad · A avkopplingsbar | Z04, Z06 (O) |
| Z12 | 222 rapporteringsfrekvens | `CAV+:::M'` | D · W · M · Q · Y | Z04, Z06, Z10, Z13 (önskad), Z14 |
| Z13 | 223 transaktionstyp | `CAV+Z22'` | Z22 L · Z23 LK · Z24 C · Z25 H/ospecificerad · Z26 A · Z27 B · Z70 D · Z96 N · E34 E · E58 M · E64 F · E32 G · S17 V · S18 VH (27.A: S19 S) | alla |
| Z14 | 242 produktkod / 506 energiprodukt | `CAV+:::L917'` / `CAV+::::8716867000030'` | se 5.6 / bara `8716867000030` | 242: Z04, Z06, Z10 · 506: Z13, Z14 |
| Z15 | 254 avräkningsmetod | `CAV+Z31'` | Z31 månadsavräkning · Z32 dygnsavräkning | Z04, Z06, Z10 |
| Z16 | 259 räkneverkskod | `CAV+:::207'` | Svenska kraftnäts kodlista för räkneverkskoder | Z04, Z06, Z10 |
| Z17 | 310 kundstatus | `CAV+Z41'` | Z41 dödsfall | Z05LK, Z06E, Z09E |
| Z22 | 513 riktning | `CAV+E17'` | E17 förbrukning · E18 produktion · E19 kombination/ej specificerat | Z13, Z14 |
| Z23 | 322 status | `CAV+A74'` | A74 giltigt · A75 ogiltigt/saknas · A76 ej givet inom tidsram · A13 nekat/tillbakadraget | Z14, Z15 |
| Z24 | 323 syfte | `CAV+B72'` | B71 samtycke · B72 avtal · B73 rättslig förpliktelse · B74 skydd av grundläggande intresse · B75 myndighetsutövning · B76 intresseavvägning | Z13, Z14 |
| Z25 | 324 orsak till upphörande | `CAV+B80'` | B77 syftet uppnått · B78 sluttidpunkten nådd · B79 slutkunden har återkallat · B80 tillståndet uppsagt · E37 ej giltigt nätavtal | Z15, Z18 |

Transaktionstyp per funktion (P Bil. 4 s. 124): Z22: Z01–Z05. Z23: Z01–Z05, Z08 (Z08 bara bilateralt). Z24: Z03, Z04, Z05, Z15. Z25: Z03, Z04, Z05, Z08. Z26: Z04. Z70: Z04, Z09. Z27: Z09. Z96: Z14. E34, E32, E64: Z06, Z09. E58: Z10. S17: Z13, Z14, Z15, Z18. S18: Z13, Z14, Z15.

### 5.4 APERAK på PRODAT (P §3.3–3.5 s. 91–107)

Diagram: UNH M1 · BGM M1 · DTM R2 · SG1 R1 (RFF) · SG2 R2 (NAD) · SG3 D999 (ERC M1 · FTX R1 · SG4 D2: RFF) · UNT M1.

| # | Segment | Element | Innehåll | Fält |
|---|---|---|---|---|
| 1 | UNH | 0062 an..14; `APERAK:D:96A:UN:E2SE6A` (gas `E2SE6B`) | — | — |
| 2 | BGM | bara 1225 an..3 → `BGM+++34'` | `34` minst en anläggning kunde läsas (även vid avbruten behandling) · `27` hela meddelandet avvisas (ingen anläggning läsbar, fel i huvudet, lucka eller fel ordning i löpnummer; undantagsfall) | A204 |
| 3 | DTM | `137`, CCYYMMDDHHmm, `203` | skapat i applikationen | A205 (R) |
| 4 | DTM (O) | `178`, format `203` | ankomsttid för kvitterat PRODAT | A901 |
| 5 | SG1 RFF | `ACW`, 1154 an..35 | originalets BGM 1004 (fält 203) | A255 (R) |
| 6 | SG2 NAD | `FR`, id:`160`:`SVK`, land `SE` | `NAD+FR+11111:160:SVK+++++++SE'` | A207 (R) |
| 7 | SG2 NAD | `DO`, samma form | — | A208 (R) |
| 8 | SG3 ERC | C901: 9321 an..3, 3055 `260` | `40` kan inte bearbetas · `41` obligatorisk uppgift saknas · `42` fel innehåll · `100` godkänd. Minst ett per anläggning; upprepas per fel. Ex. `ERC+100::260'` | A902 (R) |
| 9 | SG3 FTX | 4451 `AAO`; C107: 4441 an..3, 3055 `260`; C108/4440 an..70 (en rad) | Godkänd: `FTX+AAO+++OK'` (C107 används inte). Avvisad: 4441 = A903 (vid 40) eller PRODAT-fältnummer (vid 41/42); text enligt ACK-27/28. Ex. `FTX+AAO++242::260+Produktkod saknas'` | A903/A904 (D), A905 (R) |
| 10 | SG4 RFF | `Z07`, an..35 (högst 25 tecken) | anläggnings-id; obligatorisk om det fanns i PRODAT | A209 (D) |
| 11 | SG4 RFF | `LI`, an..35 | ärendereferens; obligatorisk om den fanns | A226 (D) |
| 12 | UNT | antal segment, referens | — | — |

Exempel på fel (P §3.6 s. 108): 209 saknas → `ERC+41::260'` `FTX+AAO++209::260+Anläggnings-id saknas, kundid=123'`. 210 saknas → `FTX+AAO++210::260+Avtal, startdatum saknas'`. Fel nätområde → `ERC+42::260'` `FTX+AAO++260::260+Felaktigt nätområdes-id ABC'`. 226 saknas → `FTX+AAO++226::260+Ärendereferens saknas, kundid=123'`. Ingen träff på anläggning+område → `ERC+40::260'` `FTX+AAO++105::260+Anläggningen kan inte identifieras'`. Z10 till fel leverantör → `ERC+40::260'` `FTX+AAO++107::260+Aktören är inte knuten till aktuell anläggning'`. Vänteköer används inte i Sverige (s. 88).

### 5.5 Bilaga 4 rad för rad (P s. 121–127). *(grå)* = behöver inte kontrolleras

| Fält | Kontroll |
|---|---|
| 311 | `23-DDQ-PRODAT`, `23-DGI-PRODAT` (el), `27-DDQ-PRODAT` (gas). Fel/saknas → APERAK-svarets UNB får rätt kod |
| 312 | "E2SE5A (elmarknaden), E2SE6B (naturgas)" – föråldrat, ska läsas E2SE6A (se Q2) |
| 202 | Z01, Z02, Z03, Z04, Z05, Z06, Z08, Z09, Z10, Z13, Z14, Z15, Z18 |
| 203 | Ej blankt |
| 313 | `AB`, `NA`; `NA` får inte ge avvisning; avvisning bara om fältet saknas eller har annat värde |
| 204 | *(grå)* |
| 205 | Korrekt datum, format CCYYMMDDHHmm, ej framåt i tiden |
| 206 | Alltid `1` |
| 301 | *(grå)* |
| 207 | Giltigt Ediel-id för godkänd aktör i Edielportalen. Z13: avsändaren förutsätts ha avtal med mottagaren |
| 315 | *(grå)* |
| 208 | Mottagarens Ediel-id |
| 314 | Börjar på 1; varje LIN högre än föregående; lucka, fel ordning eller annan start → negativt APERAK (kod 27), hela meddelandet avvisas |
| 209 | Z01, Z03: ska finnas hos mottagaren; kodlisteansvarig ska stämma med identiteten. Z02, Z04L/LK ("K"): samma som i avsänt Z03. Z04A, Z04D: ej blankt. Övriga: ska finnas hos mottagaren |
| 258 | *(grå)* |
| 210 | Giltigt datum enligt Handboken. Z01, Z03: högst 14 månader framåt |
| 211 | Giltigt datum enligt Handboken. 210 + 211 i Z09D → kod 109 i A903 |
| 302 | Z13VH: ej framtida |
| 321 | Z13VH: ej framtida |
| 216 | Giltigt datum enligt Handboken |
| 212, 249 | *(grå)* |
| 508 | Numeriskt ≥ 1; format 801, 802, 804, 806 |
| 326, 327 | Giltigt datum enligt Handboken |
| 303 | *(grå)* |
| 213 | Numeriskt ≥ 0 |
| 214 | Numeriskt > 0 |
| 215 | *(grå)* |
| 217 | Z01, Z02, Z03, Z04 |
| 218 | Numeriskt > 0 |
| 219 | *(grå)* |
| 306 | Z11, Z12 |
| 307 | Enligt bilateral överenskommelse |
| 220 | P, A |
| 222 | D, W, M, Q, Y |
| 223 | Se 5.3 (tillåtna funktioner per kod) |
| 259 | Svenska kraftnäts kodlista för räkneverkskoder |
| 254 | Z31, Z32 |
| 242 | Tabell i segmentbeskrivningen (el); 6109, 6113 (gas) |
| 506 | 8716867000030 |
| 310 | Z41 |
| 513 | E17, E18, E19 |
| 322 | A74, A75, A76, A13 |
| 323 | B71–B76 |
| 324 | B77, B78, B79, B80, E37 |
| 224 | Ej blankt. Z10: får inte vara lika med 225 |
| 225, 308 | *(grå)* |
| 260 | Z01, Z03: ska finnas hos mottagaren. Z02, Z04L/LK: samma som i avsänt Z01 resp. Z03. Z04A: giltigt område där leverantören är anvisad. Övriga: ska finnas hos mottagaren |
| 320 | Bara gas: Z04, Z06G ej blankt |
| 240 | *(grå)* |
| 319 | Anläggnings-id ska finnas hos mottagaren |
| 261 | Ej blankt |
| 226 | Z02 = motsvarande Z01. Z04L/LK = motsvarande Z03. Z05L = eventuell Z08H. Z14 = motsvarande Z13. Z15 = eventuell Z18. Z0xC, Z1xC = det meddelande som annulleras. Övriga: ej blankt |
| 325 | Z15, Z18: id ska vara känt |
| Elanvändare | Ska vara med i Z01, Z02, Z03, Z04, Z05, Z06E, Z08, Z09E, Z13, Z15, Z18 |
| 227 | Ej blankt; org.nr 10 tecken + checksiffra; födelsedatum CCYYMMDD (inte i Z13); personnummer/samordningsnummer 12 tecken + checksiffra på de tio sista; i förekommande fall att elanvändaren är knuten till anläggningen |
| 228 | Ej blankt |
| 229, 230 | *(grå)* |
| 231, 232 | Ej blankt |
| 316 | *(grå)* |
| Anläggning | Ska vara med i Z02, Z04, Z05, Z06 |
| 233 | Om med: samma värde som 209 |
| 234 | Ej blankt |
| 235, 236 | (inget villkor) |
| 237 | *(grå)* |
| Fakturamottagare, 250–253, 317, 318 | *(grå)* |
| 262 | Giltigt Ediel-id för balansansvarig i Edielportalen |

### 5.6 Produktkoder, fält 242, elmarknaden (P §2.6 s. 70–72)

| Kod | Anläggning | Mätmetod | Avräkning | ENTSO-E |
|---|---|---|---|---|
| L639Q | vanlig kvartsmätt förbrukning | Z04 | Z32 | — |
| L640Q | avkopplingsbar förbrukning | Z04 | Z32 | — |
| L654Q | industriförbrukning > 50 MW (från 2026-10-01) | Z04 | Z32 | — |
| L917 | månadsavräknad förbrukning (slutliga andelstal) | Z01 och Z04 | Z31 | — |
| L633Q | ospecificerad produktion | Z04 | Z32 | B20 |
| L634Q | vattenkraft | Z04 | Z32 | B31 |
| L635Q | landbaserad vindkraft | Z04 | Z32 | B19 |
| L636Q | kärnkraft | Z04 | Z32 | B14 |
| L637Q | övrig värmekraft | Z04 | Z32 | B37 |
| L638Q | gasturbin/diesel (reservkraft) | Z04 | Z32 | ingår i B37 |
| L641Q | solkraft | Z04 | Z32 | B16 |
| L642Q | vågkraft | Z04 | Z32 | ingår i B20 |
| L651Q | havsbaserad vindkraft | Z04 | Z32 | B18 |
| L652Q | energilager, produktion | Z04 | Z32 | B25 |
| L653Q | energilager, förbrukning | Z04 | Z32 | B25 |

### 5.7 Minsta giltiga meddelande per typ (härlett ur 5.1; huvud alltid UNH · BGM · DTM+137 · DTM+ZZZ · NAD+FR · NAD+DO, slut UNT)

**Elhandelsföretag sänder** (`23-DDQ-PRODAT`)

| Typ | Per anläggning (SG8) | Frivilligt / villkorat |
|---|---|---|
| Z01 L/LK | LIN(209) · DTM+92 · CCI Z13/CAV Z22\|Z23 · RFF+LI · RFF+Z05 · RFF+ANJ · NAD+UD (id, namn, [adress], ort, postnr, land) | BGM 4343 `AB` eller `NA`; DTM+329; NAD+IT |
| Z03 L/LK | LIN · DTM+92 · CCI Z13/CAV Z22\|Z23 · CCI Z04/CAV Z03\|Z04 · RFF+LI · RFF+Z05 · RFF+ANJ · NAD+UD · NAD+Z02 | RFF+XA (huvud); DTM+329; QTY+31; RFF+VC; NAD+IT; NAD+IV om fakturaadressen avviker |
| Z03C | som Z03 med CAV Z24 och samma RFF+LI som det Z03 som annulleras | kancelleringar bär i dag alla anläggnings- och kunduppgifter (P kap. 1 s. 3, framtida ändring 2) |
| Z08H | LIN · DTM+93 · CCI Z13/CAV Z25 · RFF+LI · RFF+Z05 · NAD+UD · NAD+Z02 | RFF+MG; RFF+VC; NAD+IT; NAD+IV. Z08LK (Z23) bara bilateralt |
| Z09B | LIN · DTM+157 · CCI Z13/CAV Z27 · RFF+LI · RFF+Z05 · NAD+Z02 (ny balansansvarig) | — |
| Z09D | LIN · DTM+92 **eller** DTM+93 · CCI Z13/CAV Z70 · RFF+LI · RFF+Z05 · NAD+Z02 | — |
| Z09E | LIN · DTM+157 · CCI Z13/CAV E34 · CCI Z17/CAV Z41 · RFF+LI · RFF+Z05 · NAD+UD · NAD+Z02 | NAD+IV |
| Z09F | LIN · DTM+157 · CCI Z04/CAV Z04 · CCI Z13/CAV E64 · RFF+LI · RFF+Z05 · NAD+Z02 | — |
| Z09G | LIN · DTM+157 · CCI Z04/CAV Z03 · CCI Z13/CAV E32 · RFF+LI · RFF+Z05 · NAD+Z02 | — |

**Elhandelsföretag tar emot**

| Typ | Per anläggning | Villkorat |
|---|---|---|
| Z02 L/LK | LIN · CCI Z13 · CCI Z04 · RFF+LI (= Z01) · RFF+Z05 · NAD+UD · NAD+IT | DTM+329 |
| Z04 L/LK/C/A/D | LIN[+1:n] · DTM+92 · DTM+354 · QTY+31 · CCI Z04 · CCI Z07 · CCI Z12 · CCI Z13 · CCI Z14 (242) · CCI Z15 · RFF+MG · RFF+LI (= Z03 för L/LK) · RFF+Z05 · NAD+UD · NAD+IT · NAD+Z02 | CCI Z02, Z05, Z16 när mätarställningar sänds; DTM+90; DTM+51; CCI Z08, Z09; NAD+IV. Z04D: RFF+Z07. Z04A (Z26) bara bilateralt |
| Z05 L/LK/C | LIN · DTM+93 · CCI Z13 · RFF+LI · RFF+Z05 · NAD+UD · NAD+IT · NAD+Z02 (gammal balansansvarig) | CCI Z17/Z41 i Z05LK vid dödsfall; RFF+MG; RFF+VC; NAD+IV |
| Z06F | LIN[+1:n] · DTM+157 · DTM+354 · CCI Z04 · CCI Z07 · CCI Z12 · CCI Z13/E64 · CCI Z14 · CCI Z15 · RFF+LI · RFF+Z05 · NAD+IT · NAD+Z02 | DTM+92 om före leveransstart; CCI Z02, Z05, Z16 vid mätarställningar; QTY+31; ingen NAD+UD |
| Z06G | LIN · DTM+157 · CCI Z07 · CCI Z12 · CCI Z13/E32 · CCI Z14 · CCI Z15 · RFF+LI · RFF+Z05 · NAD+IT · NAD+Z02 | DTM+354, CCI Z04, Z02, Z05, Z16 frivilliga men "alla uppgifter i Z06 skickas" (Bil. 1 s. 113) |
| Z06E | LIN · DTM+157 · CCI Z12 · CCI Z13/E34 · CCI Z17/Z41 · RFF+LI · RFF+Z05 · NAD+UD · NAD+IT · NAD+Z02 | NAD+IV; annat än dödsfall bara bilateralt |
| Z10 (E58) | LIN[+1:n] · DTM+157 (kl. 0000) · DTM+354 · CCI Z04 · CCI Z12 · CCI Z13/E58 · RFF+MG · RFF+Z02 · RFF+LI · RFF+Z05 · NAD+Z02 | CCI Z02, Z05, Z16 vid mätarställningar; CCI Z15, Z14 om ändrade; CCI Z03, Z06; QTY+31; DTM+92 om före leveransstart; ingen NAD+UD, ingen NAD+IT |

**Energitjänsteföretag sänder** (`23-DGI-PRODAT`)

| Typ | Per transaktion | Villkorat |
|---|---|---|
| Z13 V/VH | `LIN+<n>'` · DTM+90 · CCI Z04/CAV Z03\|Z04 · CCI Z22/CAV E19 (E17/E18) · CCI Z14/`CAV+::::8716867000030` · CCI Z12 · CCI Z13/CAV S17\|S18 · RFF+LI · RFF+ANJ · `NAD+UD+<id>:SE2\|SE1:260++<namn>+++++<land>'` | DTM+91 (obligatoriskt i VH, annars om inte tills vidare); CCI Z24 för privatkund |
| Z18 | LIN(209) · DTM+164 · CCI Z13/CAV S17 · CCI Z25/orsak · RFF+Z05 · RFF+LI · RFF+Z09 · NAD+UD (id, namn, land) | DTM+693 |

**Energitjänsteföretag tar emot**

| Typ | Per transaktion | Villkorat |
|---|---|---|
| Z14 V/VH | LIN(209) · DTM+90 · DTM+354 · DTM+693 · CCI Z04 · CCI Z12 · CCI Z13/S17\|S18 · CCI Z14 (506) · CCI Z22 · CCI Z23/A74 · RFF+Z05 · RFF+LI (= Z13) · RFF+Z09 · NAD+UD · NAD+IT (id, adress) | DTM+91; CCI Z24 (privatkund); postnr, ort, land för anläggning |
| Z14N | `LIN+1'` · CCI Z13/CAV Z96 · CCI Z23/CAV A76\|A13 · RFF+LI | 13 segment totalt |
| Z15 V/VH | LIN(209) · DTM+164 · CCI Z13/S17\|S18 · CCI Z23 · CCI Z25 · RFF+Z05 · RFF+LI · RFF+Z09 · NAD+UD | DTM+693 |
| Z15C | som Z15 med CAV Z24, status A74, samma RFF+LI och DTM+164 som det annullerade Z15 | — |

### 5.8 Exemplen i Bilaga 5 (P s. 128–142), kompakt. Källan: "manuellt redigerade … kan förekomma fel"

Alla har `UNA:+.? '`, DTM+ZZZ:1:805, NAD+FR/DO med `:160:SVK+++++++SE`. Avvikelser mot regeltexten står under 6.

| Exempel | Kuvert | Innehåll |
|---|---|---|
| Z03L | `UNB+UNOC:3+11111:ZZ:PRODAT+22222:ZZ:SCH+261014:1601+2G5F++23-DDQ-PRODAT++1'` UNH 2A33 | BGM+Z03+03082812480004+9+AB · DTM+137:202610141248 · LIN+1++49068:::89 · DTM+92:202610310000 · Z13=Z22 · Z04=Z03 · RFF+LI:03082812480004 · RFF+Z05:SYL · RFF+ANJ:AVTALNR123 · NAD+UD+196805029268:SE2:260++Olsson Ulla+Stora kyrkvägen 126+Arkelstorp++29037+SE · NAD+Z02+13333:160:SVK · UNT+18 |
| Z04L | UNB 66666→44444, ref 331403; NAD FR 33333 → DO 44444 (ombud i UNB) | BGM+Z04+205436160319+9+AB · LIN+1++735999888777777778:::9 · DTM+92:202610310000 · DTM+329:19570517:102 · DTM+354:1:802 · QTY+31:11087:KWH · Z02=1 · Z04=Z01 · Z05=5 · Z07=Z12 · Z12=M · Z13=Z22 · Z16=101 · Z15=Z31 · Z14=L917 · RFF+MG:38230 · RFF+LI:1380197 · RFF+Z05:SUV · NAD+UD+195705172590:SE2:260++HENRIK HENRIKSSON+VANGATAN 10 LGH 2112+SUNDSVALL++85733+SE · NAD+IT+735999888777777778::9+++BRAGEGATAN 10+SUNDSVALL++85733+SE · NAD+Z02+88888:160:SVK · UNT+36 |
| Z04D | UNB 66666→44444, ref 331405 | som Z04L men LIN …999999996, DTM+354:15:806, QTY+31:987, Z04=Z02, Z12=D, Z13=Z70, Z16=901, Z15=Z32, Z14=L641, RFF+LI:1381297, **RFF+Z07:735999888777777778**, NAD+IT …999999996 · UNT+37 |
| Positivt APERAK | UNB 99999→44444, ref 1416, `23-DDQ-PRODAT` | BGM+++34 · DTM+137:202611281614 · RFF+ACW:889900203 · NAD+FR+33333 · NAD+DO+44444 · ERC+100::260 · FTX+AAO+++OK · RFF+LI:99997 · RFF+Z07:735999888777777778 · UNT+11 |
| Negativt APERAK | UNB 11111:ZZ:PRODAT→22222:ZZ:SCH, ref SWW | BGM+++34 · DTM+137:202610181503 · DTM+178:202610181503 · RFF+ACW:889900203 · ERC+41::260 · FTX+AAO++210::260+Avtal, startdatum saknas · RFF+Z07:735999888000000086 · RFF+LI:10491001 · UNT+12 |
| Z05L (gas) | `27-DDQ-PRODAT`, E2SE6B, 45600→55500 | BGM+Z05 · LIN …000000086:::9 · DTM+93:201610010500 · Z13=Z22 · RFF+Z06:ZAA6108A49068 · RFF+LI · RFF+Z05:ZAA · NAD+UD+1117888::89++Bengtsson:Pia+Korsgatan 123+LUND++22222+SE · NAD+IT+…::89+++Svanegatan 99+LUND++22222+SE · NAD+Z02+55500 · UNT+17. Inget el-exempel på Z05 finns |
| Z06F | 66666→44444, ref 201606081621 | BGM+Z06+202306081234 · LIN …000000031 · DTM+157:202610150000 · DTM+354:60:806 · Z02=2 · Z07=Z12 · Z04=Z02 · Z12=D · Z14=L917 · Z16=101 · Z15=Z32 · Z05=5 · Z13=E64 · RFF+Z05:TES · RFF+LI:201506081231 · NAD+Z02+91109 · NAD+IT+…+++Ormingevägen 18+SKELLEFTEÅ++93130+SE · UNT+32 |
| Z06G | ref S12144551958 | BGM+Z06+00123408 · LIN …000000116 · DTM+157:202610160000 · Z04=Z01 · Z02=1 · Z05=7 · Z07=Z12 · Z12=M · Z13=E32 · Z14=L917 · Z15=Z31 · Z16=101 · RFF+LI:200057131 · RFF+Z05:TES · NAD+IT · NAD+Z02+88888 · UNT+31 |
| Z08H | 11111:ZZ:PRODAT→22222:ZZ:SCH, ref 2111862 | BGM+Z08+21110497 · LIN …777777778 · DTM+93:202610180000 · Z13=Z25 · RFF+Z05:SUV · RFF+LI:211146 · NAD+UD (med adress) · NAD+Z02+88888 · UNT+15 |
| Z09B | ref P26 | BGM+Z09+699613db28eb4d19b · LIN · DTM+157:202612010000 · Z13=Z27 · RFF+LI:6e634c4b9248aca6 · RFF+Z05:SUV · NAD+Z02+88888 · UNT+14 |
| Z09D (avtal tecknas) | ref P26 | som Z09B men DTM+92:202611010000 och Z13=Z70 · UNT+14 |
| Z09F | 44444→66666, UNB-ref 20151000123457 | BGM+Z09+2015100100000124 · LIN …000000116 · DTM+157:202610150000 · Z04=Z04 · Z13=E64 · RFF+Z05:TES · RFF+LI:201512345678 · NAD+Z02+88888 · UNT+16 |
| Z09G | UNB-ref 20150400123456 | BGM+Z09+2015100100000123 · LIN …777777778 · DTM+157:202610300000 · Z04=Z03 · Z13=E32 · RFF+Z05:SUV · RFF+LI:201210011234 · NAD+Z02 · UNT+16 |
| Z10 | 66666→44444, ref 3665077 | BGM+Z10+306003665077 · LIN …000000178 · DTM+157:202605260000 · DTM+354:15:806 · Z02=1 · Z04=Z04 · Z05=6 · Z06=6 · Z12=D · Z13=E58 · Z14=L639Q · Z15=Z32 · Z16=901 · RFF+MG:187654 · RFF+Z02:14035 · RFF+Z05:TES · RFF+LI:20078350 · NAD+Z02+88888 · UNT+33 |
| Z13 (V) | `UNB+UNOC:3+11111:ZZ+22222:ZZ+260614:1601+2G6F++23-DGI-PRODAT++1'` UNH 2A34 | BGM+Z13+02382812480004+9+AB · DTM+137:202606141248 · **LIN+1** · DTM+90:202607010000 · Z04=Z03 · Z22=E19 · Z14=`CAV+::::8716867000030` · Z12=D · Z13=S17 · Z24=B72 · RFF+LI:02382812480014 · RFF+ANJ:38923 · NAD+UD+196805029268:SE2:260++Olsson Ulla+++++SE · UNT+24 |
| Z14 (V) | 22222→11111, ref MBC32 | BGM+Z14+876540005 · DTM+137:202606160701 · LIN+1++735999888999999996:::9 · DTM+90:202607010000 · DTM+354:15:806 · DTM+693:202606150700 · Z04=Z04 · Z12=D · Z13=S17 · Z14=8716867000030 · Z22=E19 · Z23=A74 · Z24=B72 · RFF+Z05:SYL · RFF+LI:02382812480014 · RFF+Z09:P015673 · NAD+UD+…++Olsson-Hammarlundh Ulla+++++SE · NAD+IT+735999888999999996::9+++BRAGEGATAN 10+SUNDSVALL++85733+SE · LIN+2++735999888000000116:::9 … · UNT+nn |
| Z14N | ref MBCD12 | BGM+Z14+876541234 · DTM+137:202607050701 · LIN+1 · Z13=Z96 · Z23=A76 · RFF+LI:02382812480014 · UNT+13 |
| Z15 | ref MBC24 | BGM+Z15+876541204 · DTM+137:202606180801 · LIN+1++735999888777777778:::9 · DTM+693:202606150700 · DTM+164:202606180000 · Z13=S17 · Z23=A75 · Z25=B79 · RFF+Z05:SYL · RFF+LI:02382812450014 (samma som i Z18) · RFF+Z09:P015673 · NAD+UD (id, namn, land) · UNT+20 |
| Z15C | ref MBC26 | BGM+Z15+876541404 · DTM+137:202611181401 · LIN · DTM+693:202606150800 · DTM+164:202611180000 (samma som i annullerat Z15) · Z13=Z24 · Z23=A74 · Z25=E37 · RFF+Z05:SYL · RFF+LI:083828412540014 (samma som annullerat Z15) · RFF+Z09:P015855 · NAD+UD · UNT+20 |
| Z18 | 11111→22222, ref 2G9F, `23-DGI-PRODAT` | BGM+Z18+0238287480004 · DTM+137:202606180511 · NAD+DO före NAD+FR · LIN+1++735999888777777778:::9 · DTM+693:202606150700 · DTM+164:202606180000 · Z13=S17 · Z25=B79 · RFF+Z05:SYL · RFF+LI:02382812450014 · RFF+Z09:P015673 · NAD+UD · UNT+18 |

### 5.9 Modellerna §2.2.1 (bilder, P s. 25–36) – det som inte står i texten

Z03: transaktionstyper Z22, Z23, Z24, Z25; mätmetod Z02, Z03, Z04; årsförbrukning 0..1; anläggningsadress 0..1; fakturaadress 0..1. Z04: register 1..* med räkneverkskod, konstant, produktkod, antal siffror ("anges bara om mätarställningar skickas i UTILTS"); transaktionstyper Z22, Z23, Z24, Z25, Z70, Z26. Z05: "Transaktionstyp Z25 används bara efter bilateral överenskommelse"; kundstatus Z41. Z08: Z23, Z25. Z09D: avtal start XOR avtal slut. Z09F&G: "Z04 anges i Z09F, Z03 anges i Z09G". Z10: gammal mätare (mätarnummer, register 0..1 med konstant, antal siffror), ny mätare. **Z13:** rapporteringsfrekvens bara D och M; mätmetod Z03, Z04; typ av anläggning E17/E18/E19; syfte B71–B76 [0..1]; transaktionstyper S17, S18. **Z14:** "En transaktion per anläggning (i positiva PRODAT Z14)"; mätmetod Z01, Z04; tidslängd 802, 806; status A74, A75, A76, A13; transaktionstyper S17, S18, Z96. **Z15:** transaktionstyper Z24, S17, S18; status A74, A75; orsak B77–B80, E37. **Z18:** bara S17; orsak B77–B80 (E37 saknas).

### 5.10 Ställen som kräver bilateral överenskommelse

| # | Vad | Källa |
|---|---|---|
| 1 | Z04A (`Z26`) och Z06E (`E34`) utom vid dödsfall | P §2.6 s. 67; Bil. 1 s. 111 |
| 2 | Z08LK (`Z23` i Z08) | P §2.6 s. 67; Bil. 4 s. 124; §1.7 s. 9 |
| 3 | `Z25` (ospecificerad anledning) i Z03, Z04, Z05 | P §2.6 s. 67; modell Z05 s. 27 |
| 4 | Tariffkod (307) | P §2.6 s. 63; Bil. 4 s. 124 |
| 5 | Tidslängd i andra varianter än kvart/månad (t.ex. per dag) – "efter överenskommelse" | P §2.6 s. 53 |
| 6 | Automatisk uppdatering av kundinformation via Z06E | P Bil. 1 s. 111 |
| 7 | Annat än femsiffrigt Ediel-id för avsändare, mottagare, balansansvarig | P §4.4 s. 110; T §4.2.1 s. 24 (GLN) |
| 8 | Personnummer som kund-id – överenskommelse med **elanvändaren** | P §2.6 s. 82 |
| 9 | Annan version vid omsändning över versionsskifte | T §1.4 s. 4 |
| 10 | Andra UCI-koder än 1 och 4 i CONTRL | T §2.1.3 s. 16 |
| 11 | Kryptering av andra meddelanden än PRODAT | T §3.1 s. 20 |
| 12 | Egna Application Reference-värden | T §5.2.3 s. 28 |
| 13 | Ombudets identitet i NAD för aktör utan Ediel-id/GLN | T §5.2.2 s. 27 |
| 14 | Gemener/blanktecken i identiteter och koder ("om inte annat överenskoms") | T §6 s. 34 |
| 15 | Filer större än 10 MB | T §7.6 s. 37 |
| 16 | Annan TLS-version än 1.2+ | T Bil. A.2.2 s. 42 |
| 17 | Separat EDI-avtal när en part saknar Ediel-avtal | T §7.3 s. 37 |
| 18 | Tillfällig annan felrapportering när APERAK inte kan utbytas | A5 §3.2 s. 9 |
| 19 | Bilateral ECP-trafik: ska anmälas till Svenska kraftnät, som kan neka (utanför våra roller) | T Bil. B.2 s. 57 |

### 5.11 PRODAT 27.A (gäller 2027-04-01) – varje saklig skillnad mot 26.A rev 4

| # | Avsnitt (P27) | Skillnad |
|---|---|---|
| 1 | Omslag; §2.6 UNH s. 42; §3.5 UNH s. 99; alla el-exempel | UNH-kod `E2SE7A` i PRODAT och APERAK ("7A" = 2027 vår). Gas oförändrat `E2SE6B` |
| 2 | §2.1 s. 14; §2.6 SG14 s. 66; Bil. 4 s. 124 | Ny undertyp **S**, transaktionstyp `S19` "Start or end of energy sharing (Z1xS)", tillåten i Z13, Z14, Z15, Z18 |
| 3 | §2.3 s. 36 | Aktörer vid energidelning "ska ha" rollen energitjänsteföretag. Vid energidelning används `S19`; `S17` och `S18` används inte. Oförändrat: bara tidslängd och mätmetod 15 minuter; riktning E18 för delande, E17 för mottagande, E19 när båda. Fotnoten om kommande transaktionstyp är borttagen |
| 4 | §2.1 s. 14–15 | Z04 riktas även till sistahandsleverantör; undertyp A = "Anvisad leverantör / sistahandsleverantör". Ny text: "rutinerna för anvisad elleverantör skiljer sig helt från sistahandsleverantör … Ett PRODAT Z04A gällande sistahandsleverantör bör avvisas om inte förutsättningarna att ta emot PRODAT Z04A är uppfyllda" |
| 5 | §2.6 SG14 s. 66 | `Z26` = "Change to default supplier or to supplier of last resort" |
| 6 | Bil. 4 fält 260 s. 125 | Z04A: giltigt område där leverantören är anvisad leverantör / sistahandsleverantör |
| 7 | §1.7 s. 8 | 27.A.0 (2026-10-01): S19; sistahandsleverantör ersätter anvisad leverantör på elmarknaden per 2027-07-01 (kvarstår på gas); exempel Z13S och Z14S; tas i bruk 2027-04-01. 27.A.1 (2026-11-04): påpekandet i §2.1 + samma rättelser som 26.A.4 |
| 8 | Kap. 1 "Möjliga framtida ändringar" s. 3 | Avser nu tidigast 27.B; punkt 6 (ny transaktionstyp för energidelning) struken eftersom den är genomförd. Punkterna 1–5 kvarstår (ärendereferens → transaktionsnr + transaktionsreferens; förenklade kancelleringar; ny kontrollordning anläggning/nätområde där kod 105 utgår; alltid Z06F vid kapacitetsändring; fler berättigade parter) |
| 9 | §1.1, §1.6 | Ny referens [4] ebIX; referenserna omnumrerade ([4]→[5], [5]→[6]). Ingen sakändring |
| 10 | Bil. 5 | Rubriker "Z13V", "Z14V"; nya exempel Z13S och Z14S; årtal 2026 → 2027 i el-exemplen. I övrigt oförändrade |
| 11 | Oförändrat (kontrollerat i diff) | Fältmatrisen §2.2, alla segment och format, övriga koder, APERAK §3.2–3.6, Bil. 1–3, Bil. 4 i övrigt – inklusive den föråldrade raden 312 "E2SE5A" |

**Z13S (P27 s. 139):** `UNB+UNOC:3+11111:ZZ+22222:ZZ+270618:1601+2G6S++23-DGI-PRODAT++1'` · `UNH+2A64+PRODAT:D:97A:UN:E2SE7A'` · `BGM+Z13+02382812480004+9+AB'` · `DTM+137:202706181248:203'` · `DTM+ZZZ:1:805'` · NAD+FR+11111 · NAD+DO+22222 · `LIN+1'` · `DTM+90:202707010000:203'` · `CCI++Z04'` `CAV+Z03'` · `CCI++Z22'` `CAV+E19'` · `CCI++Z14'` `CAV+::::8716867000030'` · `CCI++Z12'` `CAV+:::D'` · `CCI++Z13'` `CAV+S19'` · `CCI++Z24'` `CAV+B72'` · `RFF+LI:02382812480914'` · `RFF+ANJ:38923'` · `NAD+UD+195705172590:SE2:260++HENRIK HENRIKSSON+++++SE'` · `UNT+24+2A64'` · `UNZ+1+2G6S`.

**Z14S (P27 s. 141):** `UNB+UNOC:3+22222:ZZ+11111:ZZ+270618:1803+MBC62++23-DGI-PRODAT++1'` · `UNH+2A74+PRODAT:D:97A:UN:E2SE7A'` · `BGM+Z14+876540005+9+AB'` · `DTM+137:202706181701:203'` · `DTM+ZZZ:1:805'` · NAD+FR+22222 · NAD+DO+11111 · `LIN+1++735999888999999996:::9'` · `DTM+90:202707010000:203'` · `DTM+354:15:806'` · `DTM+693:202706181700:203'` · `CCI++Z04'` `CAV+Z04'` · `CCI++Z12'` `CAV+:::D'` · `CCI++Z13'` `CAV+S19'` · `CCI++Z14'` `CAV+::::8716867000030'` · `CCI++Z22'` `CAV+E18'` · `CCI++Z23'` `CAV+A74'` · `CCI++Z24'` `CAV+B72'` · `RFF+Z05:SYL'` · `RFF+LI:02382812480914'` · `RFF+Z09:P018673'` · `NAD+UD+195705172590:SE2:260++Henriksson:Henrik+++++SE'` · `NAD+IT+735999888999999996::9+++Bragegatan 10+Sundsvall++85733+SE'` · `LIN+2++735999888000000116:::9'` … · `UNT+nn+2A74'` · `UNZ+1+MBC62'`.

**Att planera för övergången:** (a) regelkatalog 27.A med giltig-från 2027-04-01: UNH-kod och S19 är de enda format-/kodändringarna; (b) mottagning av både E2SE6A och E2SE7A 2027-04-01–04-14 (GOV-08), sändning i E2SE7A från 04-01; (c) energidelning: S17 fr.o.m. 2027-01-01, S19 fr.o.m. 2027-04-01 – hur tillstånd som skapats med S17 för energidelning ska avslutas efter 04-01 (S17 eller S19 i Z15/Z18) står inte i P27; (d) Z04A: fr.o.m. 2027-07-01 kan Z04A avse sistahandsleverantör; systemet behöver ett villkor "förutsättningar uppfyllda" för att kunna avvisa (reglerna finns i Handboken, inte i P27); (e) testflagga och exempel i övrigt oförändrade.

### 5.12 Generella tekniska regler – strukturer utkastet saknar

**UNB (T §4.2.1 s. 24–25):** S001 0001 a4 `UNOC`, 0002 n1 `3` · S002 0004 an..35, 0007 an..4 (`ZZ`/`14`/`ZZZ`), 0008 an..14 subadress · S003 0010, 0007, 0014 · S004 0017 n6 YYMMDD, 0019 n4 HHmm (lokal tid) · 0020 an..14 · S005 används ej · 0026 an..14 Application Reference (alltid för PRODAT/UTILTS och deras CONTRL/APERAK) · 0029 används ej · 0031 n1 `1` begär CONTRL (utelämnas i CONTRL) · 0032 används ej · 0035 n1 `1` bara test. UNA: `:` `+` `.` `?` blank `'`; `??` = frågetecken. UNZ: 0036 n..6 antal meddelanden, 0020.

**CONTRL (T §2.1.3–2.1.4 s. 14–18):** `UNH+1+CONTRL:2:2:UN:EDIEL2'` · `UCI+<0020 an..14>+<S002: 0004:0007:0008>+<S003: 0010:0007:0014>+<0083: 1|4>'` · `UNT+3+1'`. Endast UNH, UCI, UNT används (SG1–SG5 inte). Positivt, gas: `UNB+UNOC:3+88888:ZZ+91100:ZZ:PRODAT+250110:1410+125639213++27-DDQ-PRODAT'` / `UCI+E250110557641+91100:ZZ:PRODAT+88888:ZZ+1'`. Negativt, el: `UNB+UNOC:3+77777:ZZ+91100:ZZ:PRODAT+250110:1410+1929563913++23-DDQ-PRODAT'` / `UCI+E250110557641+91100:ZZ:PRODAT+77777:ZZ+4'`.

**UNH-koder (T §2.2 s. 18–19):** PRODAT och dess APERAK `E2SE6A` (från 2026-04-01; `E2SE5A` upphörde då; gas `E2SE6B`) · UTILTS och dess APERAK `E5SE5A` · MSCONS-SCH och dess APERAK `E2SE5B` · MSCONS-TIM `EDIEL2`, dess APERAK `E2SE5B` · DELFOR `EDIEL2`, dess APERAK `E2SE3B` · övriga `EDIEL2`, APERAK `E2SE3B`.

**Application Reference (T §5.2.3 s. 27–28):** UTILTS = marknad (`23` el, `27` gas, = MKS/7293) – underordnad roll (= NAD/3035, fält 509) – meddelandetyp (= BGM/1001) – `T`/`S` eller processtyp (A01, A05, A06, A08, A17, A40, A47, A51, A52, Z05). PRODAT = marknad – `DDQ` eller `DGI` – `PRODAT`. UTILTS-request (E72, E73, E74, S06): den **begärda** typen och rollen anges (§5.2.4 s. 28–29). I APERAK och CONTRL samma värde som i originalet. UTILTS-ERR: rollen i Application Reference är ERR-avsändarens; typen visar vilken roll man själv hade som avsändare (§5.5.3 s. 33).

**MIME, klartext (T Bil. A.1.1 s. 40):** `Mime-Version: 1.0` · `Content-Type: application/EDIFACT` (semikolon bara om parametrar följer) · `Content-Transfer-Encoding: base64` · `Content-Disposition: attachment; filename=edifact` (frivillig). Filnamn bara a–z, A–Z, `-`, `_`, punkt (inte först), inga blanktecken (A.1.3). Ämnesrad, ex.: `PRODAT UNB+UNOC:3+11111:ZZ:PRODAT+22222:ZZ+111028:1601+2G5F++23-DDQ-PRODAT++1'` (§3.1 s. 20).

**Teckenkonvertering (T §6.1.1 s. 34–36, rekommendation):** behåll allt i ISO 8859-1; övriga diakriter till grundform (Ą→A, Č→C, Ł→L, Ń→N, Š→S, Ž→Z …) med undantagen Ő→Ö, ő→ö, Ű/Ǖ→Ü, ű/ǖ→ü; ligaturer ĳ→ij, Œ→OE, œ→oe; ễ→e eller ê, ế→e/é/ê, Ÿ→Y eller Ý. Folkbokförd i Sverige: folkbokföringens namnform.

**Utanför våra roller:** T §3.2, Bil. B och C (ECP/EDX, mFRR/aFRR/FCR-meddelandetyper) gäller leverantörer av balanstjänster och trafik med Svenska kraftnät, inte DDQ/DGI. T §6.2 (UNOB) gäller MSCONS/DELFOR/QUOTES; en aktör som bara har PRODAT och UTILTS behöver bara UNOC:3, utom för mottagna CONTRL (ENV-22).

### 5.13 AI- och BI-listans fält (AI §3 s. 8–10)

Huvudpost AI (10 fält): `AI` ; nätföretagets Ediel-id ; namn ; elhandelsföretagets Ediel-id ; namn ; SkapatDatum CCYYMMDDHHmm ; *(tomt)* ; FrånDatum CCYYMMDD ; TillDatum CCYYMMDD (alltid senare) ; `Ver20140401` ;

Detaljrad AI (21 fält): 1 nätavräkningsområde · 2 anläggnings-id · 3 kodlista `9`/`89` · 4–7 *(tomma)* · 8 adress · 9 postnr · 10 ort (8–10 "om känt") · 11 balansansvarigs Ediel-id · 12 mätarnummer† · 13 avräkningsmetod Z31/Z32† · 14 årsförbrukning hela kWh† · 15 rapporteringsfrekvens D/W/M/Q/Y† · 16 mätmetod Z01/Z02/Z04† · 17 produktkod† · 18 kundens id-nr · 19 kundens namn · 20 FrånDatum · 21 TillDatum ; († = sänds av nätföretag, lämnas tomt av elhandelsföretag; skyddad identitet: samma regler som i PRODAT)

Huvudpost BI: `BI` ; nätföretagets id ; namn ; elhandelsföretagets id ; namn ; SkapatDatum ; GiltighetsDatum CCYYMMDD ; *(tomt)* ; *(tomt)* ; `Ver20140401` ;

Detaljrad BI: 1 nuvarande nätavräkningsområde · 2 nuvarande anläggnings-id · 3 kodlista · 4 nytt nätavräkningsområde (vid byte) · 5 nytt anläggnings-id (vid byte) · 6 kodlista för nytt id · 7 Ediel-id för nytt nätföretag (vid byte) · 8–21 *(tomma)* ;

Exempelrader (AI §4 s. 11):
```
AI;99999;Elverket;88888;Elhandlaren;201406010832;;20140501;20140601;Ver20140401;
TES;735999888000000086;9;;;;;Korvvägen 18;11820;Stockholm;91109;M10150;Z31;11820;M;Z01;L917;195211231864;Pia Bengtsson;;20140526;
TES;735999888000000086;9;;;;;Korvvägen 18;11820;Stockholm;91109;XX-10150;Z31;11820;M;Z01;L917;195211231864;Pia Bengtsson;20140526;;
AI;99999;Elverket;88888;Elhandlaren;201406021640;;20140601;20140602;Ver20140401;
TES;735999888000000086;9;;;;;Korvvägen 18;11820;Stockholm;91109;XX-10150;Z31;11820;M;Z01;L917;195211231864;Pia Bengtsson;;;
BI;99999;Elverket;88888;Elhandlaren;201406121319;20140801;;;Ver20140401;
TET;735999888000000086;9;TES;;;;;;;;;;;;;;;;;;
```
Mätmetod Z04 får användas när huvudets FrånDatum är 2023-11-01 eller senare; Z02 kvarstår om anläggningen fortfarande är timmätt (fotnot s. 9).

### 5.14 Excel (PX) jämfört med P §2.2

Alla R/D/O/-‑celler (77 rader × 13 typer) är lika. Skillnaderna ligger i noteringskolumnen; PX är från april 2026 och saknar senare revisioners rättelser:

| PX-rad | Fält | PX | P rev 4 |
|---|---|---|---|
| 19 | 210 | "avtal om **mikroproduktion** tecknas" | "avtal om produktion tecknas" (s. 17) |
| 21 | 211 | "avtal om **mikroproduktion** avslutas" | "avtal om produktion avslutas" (s. 17) |
| 46 | 217 | "Z09F (**timvis mätning**, kvartsvis mätning)" | "Z09F (kvartsvis mätning)" (s. 19) |
| 65 | 259 | hänvisar till "kapitel **2.3.5**" | "kapitel 2.4.5" (s. 20; kap. 2.3 om energidelning tillkom i 26.A.3) |
| 98 | 319 | "knuten till **mikroproduktions**anläggningen" | "produktionsanläggningen" (s. 21) |

P gäller (senare revision; 26.A.0 ändrade Z04D/Z09D till all produktion). Regelkatalogen bör läsa R/D/O ur PX men noteringarna ur P.

### 5.15 APERAK 05.B.5 – gäller något våra roller?

Nej för DDQ/DGI på elmarknaden. Anvisningen avser APERAK på DELFOR och MSCONS; "För APERAK-svar på PRODAT och UTILTS, se separata anvisningar" (A5 §1.2 s. 3). MSCONS används i dag för gas (T §1.5 s. 5; §5.2.1 s. 26) och DELFOR för fördelningstal/handel och planer. Blir relevant bara om ett bolag också är gasleverantör eller balansansvarig med DELFOR. Skillnader mot PRODAT-APERAK som då måste hållas isär: UNH-kod `E2SE5B` (på MSCONS) resp. `E2SE3B` (övriga); BGM-funktion även `29` (godkänt utan anmärkning, då ingen SG3); ERC-koder även 50, 51, 52, 999 med kodlisteansvarig `ZZZ` i ERC men `260` i FTX; FTX-koder 400, 401, 450, 550, 999; SG4 `RFF+AES` serie-id; SG2 CTA/COM (högst två COM); ingen Application Reference i UNB; positivt APERAK bara om det begärts. De generella reglerna i A5 §3.2 (aldrig positivt efter negativt eller omvänt, nytt meddelande-id efter rättelse, alla ska kunna hantera inkommande APERAK) upprepar T §2.2 och P §3.2.

## 6. MOTSÄGELSER

| # | Motsägelse | Var | Hantering |
|---|---|---|---|
| 6.1 | UNH-kod för el: Bil. 4 "E2SE5A" mot §2.6 "E2SE6A" (och i P27 mot "E2SE7A") | P s. 122 / s. 43, 99; P27 s. 122 / s. 42, 99 | §2.6 och T §2.2 gäller (Q2) |
| 6.2 | Undertyp E: tabellen i §2.1 anger transaktionstyp "Z34"; segmentbeskrivningen och Bil. 4 anger `E34` | P s. 14 / s. 67, 124 | `E34` |
| 6.3 | Mätmetod `Z02` (tim) har utgått på elmarknaden, men står kvar som giltig kod i Bil. 4 (fält 217), i modellerna Z03/Z04/Z06F/Z10, och används i exemplen Z04D och Z06F | P §1.7 s. 8 (25.A.2, 26.A.1) / s. 123 / s. 25–32 / s. 130, 133 | Sänd aldrig Z02; avvisa inte mottaget Z02 (Bil. 4 tillåter) |
| 6.4 | Exemplen bryter mot produktkodstabellen: Z04D har `L641` (inte `L641Q`); Z06F har `L917` med avräkningsmetod `Z32`, mätmetod Z02 och `60:806` | P s. 130, 133 / s. 71–72 | Exemplen är uttryckligen opålitliga; tabellen gäller |
| 6.5 | Exempel Z09F: UNB-referens `20151000123457`, UNZ `20150400123457` – skulle ge negativt CONTRL | P s. 137 | Använd inte exemplet som testfil oförändrat |
| 6.6 | Exempel Z18: NAD+DO står före NAD+FR; segmentbeskrivningen har FR först | P s. 142 / s. 47–48 | Sänd FR först; ta emot båda ordningarna |
| 6.7 | Positivt APERAK-exempel har RFF+LI före RFF+Z07; segmentbeskrivning och negativt exempel har Z07 först | P s. 131 / s. 107 | Ordningsoberoende tolkning |
| 6.8 | Identiteter ska vara versaler (T) men P:s egna exempel har gemener i BGM-id och ärendereferens (Z09B, Z09D) | T §6 s. 34 / P s. 135–136 | Se rättelse av ENV-05 |
| 6.9 | Orsakskod i Z18: modellen tillåter B77–B80; Bil. 4 även E37; exemplet för Z18 (från ESCO) och Z15 använder B79 "slutkunden har återkallat"; utkastet (H §11.4) anger B80 för ESCO-initierat avslut | P s. 36 / s. 125 / s. 140–142 | Fråga till Svenska kraftnät; tolken ska godta B77–B80 och E37 |
| 6.10 | Rapporteringsfrekvens i Z13/Z14: modellerna bara D och M; segmentbeskrivning och Bil. 4 D, W, M, Q, Y | P s. 33–34 / s. 65, 124 | Sänd bara D eller M i Z13; ta emot alla fem |
| 6.11 | Mätmetod: Z13-modellen Z03/Z04, Z14-modellen Z01/Z04; Bil. 4 Z01–Z04 för alla typer | P s. 33–34 / s. 123 | Sänd enligt modell; ta emot enligt Bil. 4 |
| 6.12 | Bil. 4 "Elanvändare ska vara med i … Z13, Z15, Z18" utelämnar Z14; "Anläggning ska vara med i Z02, Z04, Z05, Z06" utelämnar Z14. §2.2 och §2.6 kräver båda i Z14V/VH. §2.6 s. 83 skriver "Obligatorisk i … Z14" utan undantag för Z14N | P s. 125–126 / s. 23, 81, 83 | §2.2 har företräde (s. 16): krävs i Z14V/VH, inte i Z14N |
| 6.13 | A209 "obligatoriskt i positivt APERAK utom som svar på Z13" – men även Z14N saknar anläggnings-id | P §3.3 s. 91–92 / §3.5 s. 107 | §3.5: bara om id fanns i kvitterad anläggning |
| 6.14 | Bil. 4 nämner undertyp "K" ("Z04L, LK, K"), som inte finns i §2.1 | P s. 122, 125 / s. 14–15 | Kvarleva; ignoreras |
| 6.15 | Z15-status: exemplet har A75; texten säger att "giltigt respektive ogiltigt" kan förekomma i Z15 utan att ange när A74 används i ett icke-annullerat Z15 | P s. 75, 140 | Tillståndets slut ska styras av DTM+164 och transaktionstyp, inte av statuskoden |
| 6.16 | Tidsangivelser i exempel: Z14/Z15/Z18 `DTM+693:…0700` med kommentaren "kl 08.00 (07.00 i normaltid)"; Z15C `…0800` med kommentaren "kl 08.00" | P s. 139–142 | Normaltid gäller (s. 45) |
| 6.17 | Felaktiga exempel i segmenttexten: `DTM+90:1999050000:203'` och `DTM+91:2025060000:203'` (10 siffror i format 203); `CAV+A02'` som exempel på syfte (ogiltig kod); DTM+51 beskrivs som "Meddelandedatum, fält 212" | P s. 51, 76, 51 | Format 203 = 12 siffror; koder B71–B76 |
| 6.18 | Tidslängdstexten hänvisar till EIFS 2023:1; utkastet anger EIFS 2025:1 som gällande | P s. 53 | Föråldrad hänvisning |
| 6.19 | `E2SE5A` "upphör att gälla 2026-04-01" mot regeln om två veckors mottagning av föregående version | T s. 19 / s. 4 | Tolkning: sändning upphör på dagen, mottagning tolereras två veckor. Bör bekräftas inför 27.A |
| 6.20 | CA-certifikatets giltighet 11 år (A.3.3) mot 10 år (A.4.8); CRL-marginaltid 23 timmar (A.3.5) mot 3 minuter (A.4.8); CRL "publiceras 1 gång per dygn" (A.3.4) mot periodicitet 1 timme (A.3.5); katalogsökning "skall inte ske" (A.3.2.1) mot "bör inte ske" (A.4.5) | T s. 45, 47, 48, 52–54 | Gör tiderna konfigurerbara (T A.4 s. 52 kräver det); hämta ny CRL när den lokala gått ut |
| 6.21 | Positivt APERAK: A5 "behövs endast om avsändaren begärt det"; T "bör" sändas ändå; P: alltid, och `NA` får inte avvisas | A5 s. 8–9 / T s. 18 / P s. 88, 122 | För PRODAT: sänd alltid |
| 6.22 | Kodlisteansvarig i ERC: A5 `ZZZ`; P `260` | A5 s. 16 / P s. 105 | Olika APERAK-profiler; styrs av UNH-kod |
| 6.23 | A5:s innehållsförteckning (kap. 4–8, hänvisning "FEL! BOKMÄRKET…") stämmer inte med textens numrering (kap. 4–7); interna hänvisningar "6.2", "6.3.1", "6.4" pekar ett kapitel fel | A5 s. 2, 12–17 | Redaktionellt fel i källan |
| 6.24 | P27: energidelning med S17 (26.A, från 2027-01-01) mot "S17 och S18 används ej" (27.A, från 2027-04-01) utan övergångsregel för redan skapade tillstånd | P s. 36 / P27 s. 36 | Fråga till Svenska kraftnät |
| 6.25 | PX mot P: fem noteringar (5.14) | — | P gäller |
