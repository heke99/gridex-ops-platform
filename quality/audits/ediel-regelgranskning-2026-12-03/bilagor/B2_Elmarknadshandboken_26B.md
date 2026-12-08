# R2 – Svensk Elmarknadshandbok 26B (2026-10-01) och processkartorna

> **Läsanvisning.** Detta är en läsrapport; kravspecifikationens avsnitt 1 gäller där de skiljer sig. Rättat efter att bilagan skrevs: där handboken och EIFS 2025:1 anger olika frister gäller föreskriften — Z05C efter återtaget övertagande (senast dagen före den dag leveransstart skulle ha skett), Z04C, Z04A (tre kalenderdagar från nätföretagets kännedom) och 40 kalenderdagar (från mottagen anmälan). Handboken hänvisar till ellagen, som upphävs 2027-01-01.

Källa: H = `clean/2f05f067-NEMHB.txt`; sidnummer ur `att/2f05f067-NEMHB.txt` (sidfot "Svensk Elmarknadshandbok 26B N"). Typ H = "ska", R = "bör/kan/rekommenderas". Roll EL = elhandelsföretag, ES = energitjänsteföretag/berättigad part.

## 1. LÄSKVITTO

| Dokument | Rader | Läst | Anmärkning |
|---|---|---|---|
| 2f05f067-NEMHB.txt (clean) | 9095 | 1–9095 (block 1–330, 330–760, 761–1180, 1181–1570, 1571–1960, 1961–2350, 2351–2740, 2741–3120, 3121–3480, 3481–3840, 3841–4210, 4211–4590, 4591–4960, 4961–5330, 5331–5700, 5701–6070, 6071–6440, 6441–6800, 6801–7170, 7171–7530, 7531–7900, 7901–8270, 8271–8640, 8641–9095) | Rad 50–330 (innehållsförteckning) och 8641–9095 (versionslogg) lästa avkortade till 110 resp. 200 tecken/rad. Figurer i kap. 0–9 (processdiagram, flödesbilder, tidslinjer) finns bara som utspridd text; bilderna i NEMHB.pdf är inte öppnade. Flödesbilderna i 4.1.7 (cancellering) och 7.1.7 (tidsaxel) är därför lästa som textfragment. Röd/kursiv markering går förlorad i texten; kommande ändringar har sökts på datum (2027/2028, "Fr o m", "From"). |
| PK11 (34 r), PK12 (43), PK13 (27), PK14 (52), PK21 (42), PK23 (19), PK24 (17), PK42 (15), PK61 (20), PK62 (13), PK71 (60), PK82 (22) | alla rader | text + PDF-sidan (bild) för alla tolv | Fullständigt lästa. |

## 2. REGLER SOM SAKNAS I UTKASTET

Format: ID | typ | källa | roll | villkor → utfall.

### Leveransstart, cancellering, ärendereferens
- EL-H01 | H | H §4.1 s. 69 | EL | Ärendereferens sätts → ska vara unik över tid för den initierande aktören; mottagna referenser kan inte antas unika mellan aktörer (nyckel = avsändare + referens).
- EL-H02 | H | §4.1 s. 69 | EL | Z03C sänds / Z04C, Z05C tas emot → cancelleringen bär samma ärendereferens som originalet (Z03L, Z03LK, Z04A, Z04D, Z05L/LK). Matchning sker på den.
- EL-H03 | H | §4.1 s. 69, 71; §4.1.7 s. 85 | EL | Startdatum eller andra förutsättningar ändras efter sänt Z03 → Z03C (samma referens) och därefter nytt Z03L/LK med NY ärendereferens, i den ordningen. Ändrat kvartsbehov kräver inte cancellering utan Z09F/Z09G.
- EL-H04 | H | §4.1 s. 69; §4.1.7 s. 87 | EL | Nätföretaget ändrar bekräftad start (t.ex. ändrat inflyttsdatum) → Z04C på ursprungligt Z04LK, därefter nytt Z04LK med nytt datum och samma ärendereferens som det ursprungliga Z03. Systemet ska kunna gå bekräftad → cancellerad → bekräftad på samma ärende. Ingen ny S02 vid Z04C; kan komma efter nytt Z04LK.
- EL-H05 | H | §4.1.7 s. 86 | EL | Kunden flyttar före avtalad start → Z04C kommer utan föregående Z03C, även efter att startdatum passerat. Ska tas emot; leveransen startar aldrig.
- EL-H06 | H | §4.1.7 s. 87 | EL | Z04C respektive Z05 mottaget → efter C-meddelande väntas inga mätvärden; efter Z05 väntas slutmätvärden.
- EL-H07 | H | §4.1.11 s. 92; §4.1 s. 71 | EL | Slutdatum ändras → Z05C (samma referens som cancellerat Z05) och nytt Z05L/LK med ny ärendereferens. Referensen från det cancellerade Z05 ska inte användas i mätvärdesrapporteringen. Retroaktiv ändring "bör inte" ske men kan förekomma.
- EL-H08 | H | §4.1.10 s. 91 | EL | Z05LK med retroaktivt utflyttsdatum → får inte avvisas.
- EL-H09 | H | §4.1.7 s. 87 | EL | Nätföretaget har sänt felaktig cancellering efter intern korrigering → nytt PRODAT kommer med samma ärendereferens som startmeddelandet, utom Z04A och Z05LK som får ny. Systemet får inte avvisa återanvänd referens efter C.
- EL-H10 | H | §4.1 s. 68; §10.2.1 s. 192 | EL | Z03L → senast 14 dagar före leveransstart (exempel: inkommer onsdag den 1:a → tidigast start onsdag den 15:e), högst 14 månader före. Byte kl 00.00 svensk normaltid, valfri dag (§1.2.3 s. 38).
- EL-H11 | H/R | §4.1.5 s. 79–82 | EL | Z03LK → ska inkomma senast inflyttsdagen. Nätföretaget godkänner om startdatum ligger inom ±15 dagar från registrerad inflytt, annars bevakas ärendet: positivt APERAK följt av besked via e-post, inget Z04 inom tre dagar. Bevakningen räknas från angivet startdatum. Z04LK kan komma med annat startdatum än begärt. Avvisning av bevakat ärende meddelas via e-post, inte APERAK. Systemet behöver tillståndet "bevakas" och manuell registrering av avvisning.
- EL-H12 | R/H | §4.1.5 s. 81 | EL | Z03LK för nyanslutning → kan bekräftas utan kontakt upp till 14 månader från angivet startdatum. EL "måste löpande säkerställa" att avtalet gäller; ogiltigt avtal → ursprunglig anmälan "ska" cancelleras (Z03C).
- EL-H13 | H | §4.1.5 s. 82 | EL | Z03L (inte LK) på ännu inte ansluten nyanslutning → negativt APERAK. Vid inflytt och nyanslutning "ska alltid Z03LK användas".
- EL-H14 | H | §1.2.2 s. 37 | EL | Två leverantörer anmäler samma anläggning och startdatum → först inkomna korrekta gäller, den andra avvisas.
- EL-H15 | H | §1.2.3 s. 38; §4.1.4 s. 76 | EL | Förlängt/förnyat avtal för befintlig kund och anläggning → inget Z03. Ändrat person-/organisationsnummer eller avtalspart (t.ex. konsument → enskild firma) → hanteras som flytt; EL "måste" sända ny leveransanmälan, annars anvisning. Undantag (samordningsnummer → personnummer, könsbyte): manuell kontakt.
- EL-H16 | H | §4.1.4 s. 77 | EL | Kund-id i Z03 → i första hand person-/samordnings-/organisationsnummer, i andra hand nätföretagets kund-id, i tredje hand födelsedata (8 siffror). Samordningsnummer: SE2, 12 siffror. Enskild firma: personnummer SE2, 12 siffror; att motparten har 10 siffror får inte ge avvisning. Z04 ska bekräfta med samma kundidentitet som i Z03.
- EL-H17 | H/R | §1.2.1 s. 32 | EL | Skyddad folkbokföring → nätföretagets kund-id ska användas i PRODAT; uppgifterna bör vara behörighetsstyrda till ett fåtal. Sekretessmarkering: ordinarie uppgifter i meddelanden men spärr mot utlämnande.
- EL-H18 | H | §4.1.4 s. 77–78 | EL | Adress i PRODAT → tre rader à 35 tecken: gata+nr; box/lgh/våning/lägestillägg; postnummer+ort.
- EL-H19 | H | §1.2.1 s. 31–32; §10.2.1 s. 192 | EL | Z01L/LK → förutsätter avtal eller fullmakt; svar Z02 inom 30 min, eller negativt APERAK inom 30 min (då ny Z01 efter rättning). APERAK behöver inte begäras i Z01. Nätföretaget begär alltid APERAK i Z02 → EL ska kvittera Z02.
- EL-H20 | H | §4.1.9 s. 90–91 | EL | Z04 mottaget → kontrolleras mot sänt Z03. Bytet är inte genomfört före Z04. Uteblivet Z04 inom tre dagar → "bör" omgående kontakta nätföretaget.
- EL-H21 | H | §4.1.8 s. 88 | EL | Positivt APERAK följt av hinder → nätföretaget meddelar inom tre dagar "på annat sätt" än negativt APERAK. Manuell avslutsväg behövs.
- EL-H22 | H | §4.1.9 s. 91; §4.3.5 s. 105–106 | EL | Kvart begärd i Z03 men Z04 anger månad → Z06 eller Z10 väntas inom 40 kalenderdagar; saknas det "ska" EL kontakta nätföretaget.
- EL-H23 | H | §4.1.6 s. 84; §2.2.2 s. 53; §4.3.5 s. 106 | EL | Z04 mottaget, leveransen inte startad → Z06/Z10 med datum före start kommer även till framtida leverantör, utan avläsning. Z06F om från-/tillkoppling har giltighetsdatum = leveransstart. Första mätvärdesrapporten bär ärendereferens "P".
- EL-H24 | H | §2.2.2 s. 53; §4.3.5 s. 106 | EL | Z04L för frånkopplad anläggning → installationsstatus closed om nätföretaget frånkopplat, active om tidigare leverantör begärt frånkopplingen (tillkopplas bytesdagen). Statusen ska lagras.
- EL-H25 | H | §4.1.8 s. 88–89; §4.3.5 s. 107 | EL | Z04 och Z06F → bär produktkod (tabell i avsnitt 5); ändras med Z06F.

### Anvisning, mottagningsplikt, produktion
- EL-H26 | H | §4.1.1–4.1.3 s. 73–76; §10.2.1 s. 192 | EL | Z04A → tidigast dagen efter inflyttsdagen, senast tre dagar efter påbörjad leverans. Bara nätföretaget kan cancellera (Z04C, samma referens); nytt Z04A har ny referens. Anvisad leverantör kan inte häva (§1.4.4 s. 45). Z04A får inte användas för produktion (s. 73).
- EL-H27 | H/R | §4.1.12 s. 92–94; §10.2.1 s. 192 | EL | Z04D → vid inflytt/nyanslutning tidigast dagen efter start, senast tre dagar efter; vid leverantörsbyte tidigast tre dagar före, senast tre dagar efter. Kan alltså komma före leveransstart. Bär referens till uttagspunkten och samma balansansvarig som konsumtionsanläggningen.
- EL-H28 | H | §4.1.12 s. 94; §4.2.3 s. 101 | EL | Annan balansansvarig för produktion än i Z04D → Z09B sänds direkt, giltighetsdatum = startdatum i Z04D (undantag från enmånadsregeln).
- EL-H29 | H/R | §4.1.13 s. 95–96; §10.2.1 s. 193 | EL | Z09D: start "ska" sändas senast samma dag som avtalet startar; slut "bör" sändas tidigast tio dagar före och "senast samma dag" som avtalet upphör. Har Z05L redan kommit för produktionsanläggningen sänds ingen Z09D-slut. Ingen Z09D-start om leveransen sökts med Z03L/LK. Start och slut får inte stå i samma meddelande.
- EL-H30 | H | §4.1.13 s. 96; §4.1.14 s. 96; §4.3 s. 103, 105 | EL | Z09 (alla undertyper), Z06 och Z10 kan inte cancelleras. Fel Z09D rättas med Z09D med samma datum i motsatt fält; fel Z09F med Z09G samma datum och mätmetod Z03. Fel Z06/Z10 meddelas via e-post och sänds eventuellt om.
- EL-H31 | H | §4.1.12 s. 93 | EL | Z05LK för produktionsanläggning förblir giltigt även om EL sänder Z09D. Z05L cancelleras däremot (Z05C) om EL i tid sänder Z09D eller Z03L.

### Hävning och avslut
- EL-H32 | H | §1.4.5 s. 45–46; §4.1 s. 69, 71; §10.2.1 s. 193 | EL | Z08H → hävningsdatum anges, aldrig retroaktivt, sänds senast det datum hävningen avser; endast konsumtionsanläggning. Svar Z05L senast tre dagar efter Z08H med samma ärendereferens och samma slutdatum (inte Z04C). Z08H kan inte cancelleras; återupptagen leverans kräver nytt Z03L (minst 14 dagar framåt). Z08H får inte användas för att cancellera ett avtal.
- EL-H33 | H | §1.4.4 s. 45; §4.1 s. 71 | EL | Hävning där aktivt sökt produktionsanläggning finns → EL sänder dessutom Z09D-slut med egen referens. Mottagningspliktig produktion avslutas av nätföretaget (Z05L kommer utan egen åtgärd).
- EL-H34 | H | §1.4.1 s. 43; §1.4.2 s. 44 | EL | Z05 mottaget → leveransskyldigheten gäller till slutdatum i Z05, oavsett datum i kundens uppsägning. Avtalet anses uppsagt genom Z05LK även utan kundens uppsägning.
- EL-H35 | H | §4.2.1 s. 99 | EL | Leverantörens BRP-avtal/balansansvar upphör → Z04C på bekräftade framtida leveranser; tidigare leverantör får Z05C.

### Balansansvar
- EL-H36 | H | §4.2.1 s. 97; §4.2.2 s. 100; §4.2.3 s. 101; §10.2.1 s. 193 | EL | Z09B → ett per anläggning; senast en månad före (byte 1 sept → senast 31 juli); bara första dagen i månaden (ellagen 8 kap. 27 §). Sänds för leveranser utan slutdatum eller med slut efter bytet. För bekräftade leveranser med start efter bytet: datum = leveransstart. För leveranser som tillkommer månaden före: sänds trots kortare tid. Kvitteras bara med APERAK; ingen ärendereferens från Z09B i UTILTS.
- EL-H37 | H | §4.2.3 s. 101 | EL | Obekräftat Z03 med fel balansansvarig → Z03C + nytt Z03.
- EL-H38 | H | §4.2 s. 97; §4.2.1 s. 99 | EL | En balansansvarig per leverantör och nätområde för förbrukning respektive produktion. Z03 utan balansansvarig avvisas.
- EL-H39 | R | §4.2.3 s. 101; §7.5.4 s. 168 | EL | Före och efter byte av balansansvarig, och när antal uttagspunkter i andelstal inte stämmer → begär AI-lista.

### Mätmetod och strukturdata
- EL-H40 | H | §4.1.14 s. 96; §4.3.2 s. 105; §10.2.1 s. 193–194 | EL | Z09F (mätmetod Z04) sänds alltid när avtalet kräver kvart, även om anläggningen redan kvartsmäts; Z09G (mätmetod Z03) när behovet upphör. I samband med, senast dagen för, avtalsstart/-slut. Datum får inte vara retroaktivt (dagens datum eller senare). Vid nyanslutning lämnas uppgiften i Z03LK (§2.1.1 s. 49).
- EL-H41 | H | §4.3.5 s. 105–106 | EL | Efter Z09F → Z06F, eller Z10 om mätarbyte krävs, eller bara positivt APERAK om kvart redan tillämpas. Efter Z09G → Z06F/Z10 bara om nätföretaget byter mätmetod.
- EL-H42 | H | §4.3.5 s. 105 | EL | Z06F (med avläsning) avser: räkneverkskod, konstant, sifferkapacitet, tidslängd, mätmetod, avräkningsmetod, installationsstatus, produktkod. Z06G (utan avläsning): anläggningsadress, rapporteringsfrekvens. Z10: alltid avläsning.
- EL-H43 | H/R | §2.2.2 s. 53; §2.3.2 s. 55; §4.3.5 s. 106 | EL | Från-/tillkoppling → Z06F med closed/active och avläsning; "bör" sändas samma dag, vid frånkoppling på EL:s begäran senast inom två vardagar. EL:s begäran om från-/tillkoppling görs manuellt, inte via PRODAT. Mätarbyte vid tillkoppling → både Z10 och Z06F.
- EL-H44 | H | §4.3.2 s. 104 | EL | Nollställning av mätare → Z10 med samma nya och gamla mätarnummer. Handboken säger att den "kommer avvisas med negativ APERAK" och kräver manuell hantering hos EL.
- EL-H45 | H | §4.4.2 s. 113; §4.4.3–4.4.6 s. 113–114 | EL | Z09E/Z06E om dödsfall eller konkurs → kundstatus ska finnas, annars negativt APERAK. Andra ändamål bara efter bilateral överenskommelse; den ska kunna markeras per motpart, och utan den avvisas meddelandet. Z06E = dödsboet tar över (näringsidkarvillkor). Z05LK med kundstatus = avsluta och slutfakturera, inga säljutskick.
- AI-H01 | H/R | §4.3 s. 103, 109–111 | EL, ES | BI-lista (bara nätföretaget sänder) vid byte av anläggnings-id, nätområde eller nätföretag; sänds till elhandelsföretag och energitjänsteföretag; innehåller giltighetsdatum, nuvarande och nya uppgifter. AI-lista: semikolonseparerad; datum från = från och med, till = fram till; tomma datum på detaljrad = hela perioden; flera rader per anläggning vid ändring; innehåller produktkod och anläggningsadress; kund-id som i PRODAT. AI-listan "bör" kasseras efter avstämning (GDPR).

### Kvittenser och kommunikation
- ACK-H01 | H | kap. 4 s. 66; §10.1.10 s. 190; kap. 10 s. 188 | alla | Eget meddelande → följ upp positivt APERAK. Negativt → åtgärda och sänd om. Saknat eller felaktigt negativt APERAK påtalas inom tre vardagar. Mottagaren uppmärksammas om kvittens saknas efter 30 minuter.
- ACK-H02 | H | §10.3.1–10.3.3 s. 197–198 | alla | CONTRL begärs alltid; negativt CONTRL sänds även obegärt; CONTRL sänds även på APERAK. APERAK begärs alltid (inte på CONTRL/APERAK). UTILTS-ERR kvitteras med CONTRL och APERAK. Negativt CONTRL, negativt APERAK och mottaget UTILTS-ERR "ska larmas automatiskt".
- ACK-H03 | H | kap. 4 s. 66 | alla | Kvittering och bakomliggande APERAK-kontroll måste vara automatiserad.
- GOV-H01 | H | kap. 10 s. 188 | alla | Avsändaren använder det vid sändningstillfället gällande Ediel-id, oavsett meddelandets giltighetsdatum.
- GOV-H02 | R/H | kap. 10 s. 188; §10.1.7 s. 190 | alla | Ändrad Ediel-adressering eller planerat driftstopp meddelas på Edielportalen minst 14 dagar före (rekommendationsrutan "bör", §10.1.7 "ska").
- GOV-H03 | H | §10.2.1 s. 192, 194 | alla | PRODAT som inte kan sändas i tid → mottagaren kontaktas på annat sätt. Fritext i PRODAT bara efter bilateral överenskommelse.
- GOV-H04 | H | §10.2.2 s. 195–196 | EL, ES | UTILTS-Request (E73, E74, S06, E72) bara efter bilateral överenskommelse.

### Mätvärden
- MV-H01 | H | §6.1.2 s. 128 | EL, ES | Mottaget kvartsvärde → mottagaren ska inte göra rimlighetsbedömning; får inte avvisas på den grunden.
- MV-H02 | H | kap. 7 s. 137–138 | EL, ES | Enskilda värden: kWh, högst tre decimaler, alltid positivt tecken, normaltid. Status 56 = fakturerbart och ersätts inte; 21 = bara kvartsvärden i dygnsavräkning, ska ersättas, ska inte faktureras; 46/NULL = saknas. Rättelse sänder om hela leveransperioden (lägst ett dygn).
- MV-H03 | H | kap. 7 s. 139 | EL, ES | Omrapportering av enskilt värde → samma "Anledning till transaktion" som originalet; nyare registreringstidpunkt markerar korrigeringen. Avisering via e-post/telefon före omrapportering när godkänt ersätts av godkänt, beräknat av godkänt eller nytt beräknat, eller godkänt av sämre status. Ingen avisering när temporärt ersätts eller värde kommer efter NULL. Skälig tid = 14 dagar.
- MV-H04 | H | kap. 7 s. 139 | EL | Summerade kvartsvärden → under 12 dagar tas meddelande med senare registreringstidpunkt emot oavsett status; får inte avvisas för samma eller sämre status.
- MV-H05 | H | §7.1.10 s. 148; kap. 4 s. 66 | EL, ES | Kvartsrapport = 96 värden per dygn. Räkneverkskod 901 anges när mätarställning rapporteras med kvartsvärden och utelämnas när bara kvartsvärden rapporteras; 901 ersätter tidigare koder (även 201/202).
- MV-H06 | H | §7.1.1 s. 145; §7.1.10 s. 149 | EL, ES | Temporärt värde får stå till och med 12:e dygnet; rättat värde rapporteras normalt inom fem vardagar.
- MV-H07 | H | §7.2.5 s. 153–155 | EL | Månadsavräknad: E66 senast femte vardagen efter leveransperioden; NULL får rapporteras först därefter. EL ska inte efterfråga uteblivna värden förrän fem vardagar passerat, och NULL-rapporterade värden tidigast efter nästkommande månadsskifte. NULL är inte utebliven rapport. När värdet blir tillgängligt kommer det inom en vardag.
- MV-H08 | H | §7.2.5 s. 153–154 | EL | Vid byte/flytt: sista rapporten till frånträdande senast femte vardagen efter leveransslut, perioden = föregående månadsskifte till slutdatum; första till tillträdande senast femte vardagen månaden efter, perioden = startdatum till nästa månadsskifte. Delade leveransperioder förekommer.
- MV-H09 | H | §7.2.5 s. 156 | EL | Delrapportering: avläst delperiod godkänd, resten NULL, i två transaktioner. Vid rättning medföljer senast korrekta mätarställning.
- MV-H10 | H | §7.2.5 s. 157 | EL | Ärendereferens i UTILTS: PRODAT-referensen i första hand, annars "P"; "P" när flera ärenden berörs; krävs inte för kvartsmätta dygnsavräknade. Vid mätarbyte: två transaktioner, båda med Z10:s giltighetsdatum.
- MV-H11 | H | kap. 7 s. 134, 140–141; §4.1 s. 69 | EL | S02: bara månadsavräknade; alltid efter Z04; senast tre dagar före start (byte) eller fjärde vardagen efter start (inflytt/nyanslutning); tolv månadsenergier, kod SCH, inga negativa värden. S02 för dygnsavräknad anläggning bara efter bilateral överenskommelse, annars "troligen" negativt APERAK.
- MV-H12 | R | kap. 7 s. 140 | EL, ES | Efterlysning av enskilda värden bör ange anläggnings-id/serie-id, period, saknat eller temporärt, eget Ediel-id; egen kommunikation kontrolleras först.
- MV-H13 | H (tabell utan "ska"/"bör") | §7.4.3 s. 165 | EL | Dygnsavräkning: saknade serier → kontrollera kommunikationen och efterlys inom 12 dagar; kvalitetsmärkta/orimliga serier → kontakta nätföretaget om rättning uteblivit inom 12 dagar; summa enskilda värden jämförs med balansansvarigs summa.
- MV-H14 | R | §7.5.4 s. 168; §8.3.1–8.3.3 s. 175 | EL | Månad: kontrollera att andelstal kommit, är riktiga och stämmer med balansansvarigs; antal uttagspunkter mot eget register (annars AI-lista); summa per nätområde mot egna anläggningar; avräkningsresultat från balansansvarig.
- MV-H15 | H | §9.2.2–9.2.3 s. 185–187 | EL | Fakturaunderlag: godkänt eller beräknat är debiteringsgrundande. Kräver avtalet kvart används kvartsvärden (upp till 40 kalenderdagar på månadsvärden vid övergång). Rapporteras kvartsvärden utan att avtalet kräver det ska de ändå användas. Preliminärfakturering högst 8 månader. Slutfaktura inom sex veckor.

### Tillgång till mätvärden (ES)
- ES-H01 | H | §11.2.3 s. 200; §11.3.1 s. 201 | ES | Z13 utan avtal med nätföretaget, eller för kund som inte är registrerad hos nätföretaget → avvisas. Avtal per nätföretag ska vara registrerat före sändning.
- ES-H02 | H/R | §11.3 s. 201 | ES | Z13V: startdatum högst tre år tillbaka (eller från nätavtalets start) och senast dagens datum; slutdatum "bör inte" anges, och ska annars vara framtida. Z13VH: start högst tre år tillbaka och senast gårdagen; slutdatum obligatoriskt och historiskt. VH får sändas vid pågående löpande rapportering; vid överlapp levereras historik bara fram till den löpande rapporteringens start.
- ES-H03 | H | §11.3.3 s. 202 | ES | Z14 startdatum = Z13 eller senare (nätavtalets start); rapporteringen börjar enligt Z14.
- ES-H04 | H | §11.3.4–11.3.5 s. 202 | ES | Hela begäran nekas aktivt → Z14N A13. Del nekas aktivt och resten godkänns → Z14 på godkända, inget för nekade. Del nekas aktivt och resten lämnas obesvarad → Z14N A13. Inget godkänt efter 21 dagar → Z14N A76.
- ES-H05 | H | §11.3.6 s. 202 | ES | Ny Z13 när inga tillkommande anläggningar finns → Z14N A13. Ej godkänd Z13 kan begäras på nytt först efter 21-dagarsfristen.
- ES-H06 | H | §11.3.7 s. 203 | ES | Inflytt → Z13 tidigast inflyttsdagen; tidigare aktiv begäran kan inte återanvändas.
- ES-H07 | H/R | §11.3.8 s. 203 | ES | Inflytt korrigeras bakåt → mätvärden från tidigare godkänt datum. Framåt → nätföretaget "bör" begära ny Z13.
- ES-H08 | H | §11.4.1–11.4.4 s. 203; §10.2.1 s. 194 | ES | Z18 sänds så snart avtalet med kunden upphört → Z15 B80. Z15 kan även komma när nätföretaget avslutar avtalet med berättigad part. Z15V/VH sänds snarast efter avslutad rapportering.
- ES-H09 | H | §11.5 s. 204; kap. 11 s. 199 | ES | Rapportering enligt Z14; begärd kvart → dygnsvis och anläggningen dygnsavräknas. Regler om validering och eftersökning i kap. 6–7 gäller även ES.
- ES-H10 | H | §4.3 s. 111 | ES | BI-lista tas emot även av ES (se AI-H01).

## 3. FEL ELLER OSÄKERHETER I UTKASTET

1. **§2.2 "Ändring och återkallelse"**: "systemet ska ta emot ett nytt Z04 eller Z05 för ett redan bekräftat ärende och uppdatera datumet". Källan: ändrad start = Z04C + nytt Z04LK med samma referens som ursprungligt Z03 (§4.1 s. 69; §4.1.7 s. 87). Ändrat slut = Z05C + nytt Z05 med ny referens (§4.1 s. 71; §4.1.11 s. 92). Rättelse: datumet uppdateras aldrig på plats.
2. **Tillståndstabellen §2.2**: "Z03C sänt och Z04C mottaget → återtagen". Saknas: Z04C utan eget Z03C, även efter startdatum (s. 86); cancellerad → bekräftad igen (s. 69); "bevakas" för Z03LK (s. 79–82). "Inget Z04 efter tre dagar → larm" gäller inte ett bevakat Z03LK.
3. **§2.3 "Avslut återtas Z05C … före slutdatum (H)"**: §10.2.1 s. 193 säger "snarast möjligt, men bör" före slutdatum; §4.1.11 s. 92 säger "ska … senast dagen före" när bytet var helt fel. Z05C efter slutdatum får inte förutsättas omöjligt.
4. **EL-12 och §2.3 "Z06F väntas inom 40 kalenderdagar"**: svaret är Z06F eller Z10, eller bara positivt APERAK (s. 105–106). Fristens start är motstridig i källan (se avsnitt 6).
5. **§2.3 Z09F/Z09G "senast avtalsdagen"**: saknar förbudet mot retroaktivt datum (s. 105) och att Z09F sänds även när anläggningen redan kvartsmäts (s. 96).
6. **§2.3 Z09D "senast avtalsdagen"**: slut "bör" tidigast tio dagar före; ingen start-Z09D om leveransen sökts med Z03 (s. 95).
7. **EL-15**: saknar samma ärendereferens och slutdatum i Z05L, förbud mot retroaktiv hävning, endast konsumtionsanläggning, ingen cancellering (s. 45–46, 69).
8. **EL-18 och rollmatrisen "Ta emot S02: ja, som ny leverantör"**: gäller bara månadsavräknade; dygnsavräknade endast efter överenskommelse (s. 134, 141). Handboken skriver "tre dagar", inte "kalenderdagar".
9. **ES-04 "V: start senast dagens datum"**: ofullständigt; även V får börja högst tre år tillbaka, och slutdatum bör inte anges (s. 201).
10. **§2.4 "Uppstår inte … ny begäran spärras i 21 dagar"**: källan: "kan först efter tidsfristen på 21 dagar begäras på nytt" (s. 202). Fristen är godkännandefönstret från Z13, inte 21 dagar från Z14N. Min läsning av meningen; bör bekräftas.
11. **ES-07**: stämmer för delvis aktivt nej; saknar fallet aktivt nej på en del + passivt på resten → Z14N A13 (s. 202).
12. **Rollmatrisen "AI-lista … energitjänsteföretag: —"**: BI-lista sänds även till ES (s. 111).
13. **Rollmatrisen "dödsfall (Z09 … E)" som "måste"**: Z09E är ett alternativ till personlig kontakt ("kan", s. 113), och kräver kundstatus.
14. **ACK-04 "PRODAT (utom Z01)"**: APERAK ska sändas på Z01 om den begärs (s. 32).
15. **§1.1 "2027-01-01 EIFS 2026:8 … berör inte Ediel-meddelanden"**: bekräftat (s. 176–177, 179). Tabellen saknar "Fr o m mars 2027": bilateral handel 45 → 25 min och intradag 60 → 30 min före driftkvarten (s. 63–64).
16. **EL-04 "(s. 192)"**: rätt; regeln står också i §4.1 s. 68 med räkneexempel.
17. **MV-10**: handboken hänvisar på s. 136, 143 och 154 till EIFS 2023:1, inte 2025:1.

## 4. SVAR PÅ ÖPPNA FRÅGOR

- **Q4 – besvarad.** Se avsnitt 3 punkt 1. EL-initierad ändring: Z03C + nytt Z03 med ny referens (s. 71, 85).
- **Q6 – delvis.** Handboken anger ingen Ediel-väg för historik före leveransstart i rollen elhandelsföretag. Framtida leverantör får ingen avläsning före första rapporteringen efter start (s. 84). Ny leverantör får årsenergi i Z04/Z06/Z10 och S02 med tolv månadsenergier (s. 140). Fullmaktshanteringen för mätvärdesrapportering är ersatt av PRODAT Z13–Z18 sedan 2025-06-01 (s. 15, 199). Vägen är alltså berättigad part.
- **Q9 – inte besvarad.** Handboken säger bara att Z14 V/VH/N sänds "inom 21 dagar" och A76 efter 21 dagar (s. 194, 202).
- **Q11 – delvis.** Exemplet på s. 68 visar kalenderdagsräkning för 14 dagar, där mottagningsdagen inte räknas. "Vardagar" skrivs ut där det avses (Z10: 10 vardagar; femte vardagen; tre vardagar). För tillstånd står "21 dagar" där EIFS har tre veckor. Ordet "kalenderdagar" används bara för 40-dagarsfristen och 15-dagarsgränsen för balansansvar.
- **Q12 – inte besvarad.** §10.2.1 s. 192 märker Z03L som "Författningsreglerad" (i kolumnen Kommentar, alltså meddelandet). §4.1 s. 68 anger fristen utan paragraf. Kap. 4 s. 66 säger att påbörjande och övertagande regleras "huvudsakligen i kapitel 10 och 11 i mätföreskriften". §1.4.5 s. 46 nämner avtalslagen i anslutning till "minst 14 dagar framåt". Ellagen pekas inte ut för 14 dagar. Källan får sökas i ellagen eller förordning (2023:242), som jag inte läst.
- **Q5, Q8 – inte besvarade.** Enda lagringsregeln: AI-lista bör kasseras efter avstämning (s. 109).
- **Q1, Q2, Q3, Q7, Q10 – inte besvarade** av dessa dokument.

## 5. STRUKTURER

**PRODAT – tidsfrister (§10.2.1 s. 192–194)**

| Typ | Riktning | Tidsfrist |
|---|---|---|
| Z01 L/LK | EL→nät | före Z03 |
| Z02 L/LK | nät→EL | inom 30 min från Z01 |
| Z03L | EL→nät | senast 14 dagar före, högst 14 månader före leveransstart |
| Z03LK | EL→nät | senast inflyttsdagen, högst 14 månader före |
| Z03C | EL→nät | Z03L: senast 4 dagar före start; Z03LK: senast inflyttsdagen |
| Z04A | nät→anvisad EL | tidigast dagen efter inflyttsdatum, senast tre dagar efter |
| Z04D | nät→EL | tidigast tre dagar före, senast tre dagar efter att mottagningsplikten trätt i kraft |
| Z04L | nät→EL | senast tre dagar efter Z03L |
| Z04LK | nät→EL | senast tre dagar efter Z03LK, eller snarast efter att bevakad Z03LK godkänts |
| Z04C | nät→EL | senast tre dagar efter Z03C, eller snarast efter uppgift om ändrat/felaktigt inflyttsdatum |
| Z05L | nät→nuvarande EL | senast tre dagar efter Z03L eller samtidigt med Z04A; senast tre dagar efter Z08H |
| Z05LK | nät→EL | så fort informationen är känd |
| Z05C | nät→tidigare EL | snarast, bör före ursprungligt slutdatum |
| Z06E | nät→EL | så fort känt |
| Z06F | nät→nuvarande och kommande EL | senast 10 dagar efter ändring; från-/tillkoppling samma dag som registrering; mätmetodbyte senast 40 kalenderdagar efter giltighetsdatum i Z09F/G |
| Z06G | nät→EL | senast 10 dagar efter ändring |
| Z08H | EL→nät | senast hävningsdatum |
| Z09B | EL→nät | senast en månad före |
| Z09D | EL→nät | senast dagen för avtalsstart/-slut |
| Z09E | EL→nät | så fort känt |
| Z09F / Z09G | EL→nät | i samband med, senast dagen för, avtalsstart / avtalsslut |
| Z10M | nät→EL | senast 10 vardagar efter mätarbytet |
| Z13V | ES→nät | "senast dagens datum" |
| Z13VH | ES→nät | "senast gårdagens datum" |
| Z14 V/VH/N | nät→ES | inom 21 dagar |
| Z15 V/VH | nät→ES | snarast efter avslutad rapportering |
| Z15C | nät→ES | i samband med ångrat avslut |
| Z18V | ES→nät | så snart avtalet med kunden avslutats |

**Uppgifter enligt handboken**
- Z03 (s. 76–77): eget Ediel-id, nätföretagets Ediel-id, hänvisning till avtal, anläggnings-id, områdes-id, kundens identitet, namn och adress, orsak (påbörjande/övertagande), startdatum, balansansvarig, mätmetod.
- Nätföretagets kontroll av Z03L (s. 87): leverantörens Ediel-id, balansansvarig angiven, rätt tid, anläggnings-id, områdes-id, avtalshänvisning, kund-id, mätmetod, ingen annan anmälan för samma datum.
- Z04L/LK (s. 88): anläggningsadress, kundens namn och adress, mätaridentitet, antal heltalssiffror, konstant, antal och typ av register (de tre senare om mätarställningar sänds), tidslängd, mätmetod, rapporteringsfrekvens, avräkningsmetod, mätvärdesidentitet, starttid, årsenergi, balansansvarig, produktkod. Z04A (s. 74): samma plus parter, anläggnings-id, områdes-id, kund-id. Z04D (s. 94): dessutom orsak mottagningsplikt, referens till uttagspunkt, beräknad nettoinmatning.
- Z09D (s. 96): parter, anläggnings-id, områdes-id, start- eller slutdatum.

**Produktkoder (s. 89)**: L639Q vanlig kvartsmätt förbrukning; L640Q avkopplingsbar förbrukning; L917 månadsavräknad förbrukning; L653Q energilager förbrukning; L633Q ospecificerad produktion; L634Q vatten; L635Q landbaserad vind; L636Q kärnkraft; L637Q övrig värmekraft; L638Q gasturbin/diesel; L641Q sol; L642Q vågkraft; L652Q energilager produktion; L651Q havsbaserad vind. L652Q och L653Q används bara tillsammans och bara för rena energilager.

**Mätmetod / avräkning / rapportering från 2025-01-01 (s. 143)**: konsumtion ≤ 63 A: månad/månad/månad; månad/kvart/månad; dygn/kvart/dagligen. Konsumtion > 63 A, kategori 3–5 och all produktion: dygn/kvart/dagligen.

**UTILTS-typer (s. 195–196)**: S01 SvK→nät/BA summerade avräkningsvärden; S02 nät→ny EL förbrukningsprognos per objekt, alltid månad; S03 nät→EL/BA/SvK preliminära andelstal; S04 SvK→BA; S05 BA→EL summerade avräkningsvärden; S06 förfrågan; S07 EL→EL/producent/elanvändare/BA tidsserier per objekt; E30 insamlare→nät; E31 nät→SvK/BA/EL summerade inkl. slutliga andelstal; E66 nät→EL/nät/producent/elanvändare/SvK/Energimyndigheten validerade mätdata per objekt; E72, E73, E74 förfrågningar. Energitjänsteföretag står inte som mottagare av E66 i tabellen (jfr §11.5).

**Övriga tider för EL**: enskilda kvartsvärden senast kl 09.00 dagen efter (s. 149); S03 tidigast 1:a och senast 24:e månaden före (s. 152); slutliga andelstal E31 senast sista dagen i andra månaden efter, rekommenderad första rapport 15:e (s. 152).

**Processkartorna** – ingen av de tolv nämner något Ediel-meddelande.

| Karta | Inflöden | Aktiviteter | Utflöden |
|---|---|---|---|
| PK11 | kundbehov av nätavtal (5, 31); behov av ändrat nätavtal (31) | 1.1.1–1.1.4 | behov av nyanslutning (1); tecknat elnätsavtal (2) → Hantera förändringar i leveransåtagande; uppdaterad strukturinfo (3); underlag för anläggningsförändring (4) |
| PK12 | behov hos befintlig respektive ny kund (14, 31) | 1.2.1 Kontrollera elnätsavtal; 1.2.2 Offerera; 1.2.3 Utvärdera behov av leverantörsbyte | behov av kundflytt/leverantörsbyte (7) och behov av att cancellera elprisavtal (9) → Hantera förändringar i leveransåtagande; tecknat elprisavtal (8) → Nyansluta; uppdaterad strukturinfo (6); behov av elnätsavtal (5); anläggningsförändring (?) |
| PK13 | behov av att avsluta nätavtal | 1.3.1–1.3.3 | avslutat elnätsavtal (10) → Hantera förändringar i leveransåtagande; underlag anläggningsförändring (11); frånkopplingsorder (12) |
| PK14 | kundbehov av avslut; EL:s behov att häva; meddelande om upphörande av leverans (29) och om cancellering av upphörande (30) från Hantera förändringar i leveransåtagande | 1.4.1–1.4.6 | begäran om faktura till kund (16) → Fastställa elhandelsfaktura; behov av avtalsförändring (14) → Teckna elprisavtal; information om hävning till elanvändare; meddelande om hävning (15) → Hantera förändringar i leveransåtagande |
| PK21 | behov av nyanslutning (1); tecknat elnätsavtal (2); tecknat elprisavtal (8) | 2.1.1–2.1.7 | installerad anläggning; nyansluten anläggning; kundbehov av elprisavtal |
| PK23 | behov av tillkoppling hos kund, nätföretag, elhandelsföretag | 2.3.1–2.3.2 | anläggningsförändring (16d); information till kund |
| PK24 | nätföretagets behov av avveckling (16b) | 2.4.1–2.4.2 | anläggningsförändring (16c); information till kund |
| PK42 | behov av byte av balansansvarig | 4.2.1–4.2.3 (elhandel), 4.2.4 (nät) | uppdaterad strukturdata (två) |
| PK61 | aktörers behov av mätvärden | 6.1.1–6.1.4 | mätvärden till elnätsföretag (35) |
| PK62 | aktörers behov av mätvärden | 6.2.1–6.2.3 | mätvärden till elnätsföretag (36) |
| PK71 | kvalitetssäkrade mätvärden (35); uppdaterad strukturdata; gränspunktsvärden (40) | 7.1.1–7.1.10 | summerade kvartsvärden till systemansvarig (37), balansansvarig (38), elhandelsföretag; enskilda mätvärden till elhandelsföretag (→ Fastställa elhandelsfaktura), elnätsföretag, elanvändare; förbrukningsprofil (39); gränspunktsvärden (40, 41) |
| PK82 | förbrukningsprofil; slutliga andelstal (45); preliminära schablonleveranser (47); schablonavräkningspriser | 8.2.1–8.2.3 | faktura till balansansvarig |

## 6. MOTSÄGELSER

1. **40 kalenderdagar**: räknas från mottagen anmälan, eller till angivet datum om det är senare (§4.1.14 s. 96; §4.3.5 s. 105), men från "giltighetsdatum i Z09F/G" i §10.2.1 s. 193.
2. **Z05C**: "ska … senast dagen före tidigare meddelat leveransslut" (s. 92) mot "bör" före slutdatum (s. 193).
3. **APERAK**: "avsändaren alltid ska begära APERAK" (s. 198) mot att APERAK inte behöver begäras i Z01 (s. 32).
4. **Fiktivt mätarbyte**: nätföretaget "ska" sända Z10 med samma mätarnummer, samtidigt som den "kommer avvisas med negativ APERAK" (s. 104).
5. **Ärendereferens efter cancellering**: huvudregeln (s. 69) ger ny referens för omsänt Z05L/LK; undantaget på s. 87 nämner bara Z04A och Z05LK, inte Z05L.
6. **Begreppslistan "Slutlig rapportering"**: 4:e/5:e vardagen efter mätdygnet (s. 216) mot 12:e dagen i kap. 7 (s. 145).
7. **Föreskriftshänvisning**: handboken citerar EIFS 2023:1 (s. 136, 143, 154); utkastet bygger på EIFS 2025:1.
8. **Z15C**: beskrivs i §11.3.9 s. 203 som "undertyp C (Aktivt tillstånd upphör)", men innebär enligt s. 194 att rapporteringen fortsätter.
9. **E66-mottagare**: tabellen s. 196 saknar energitjänsteföretag, medan §11.5 s. 204 säger att rapportering sker som till elhandelsföretag.
10. **Adressändring på Edielportalen**: "bör" (s. 188) mot "ska" (s. 190).
11. **Handbok mot utkastets EIFS-läsning**: handboken skriver "tre dagar" för Z04, Z05L och S02 där utkastet (EL-09, EL-14, EL-18) har "kalenderdagar"; "21 dagar" där EIFS har tre veckor.
