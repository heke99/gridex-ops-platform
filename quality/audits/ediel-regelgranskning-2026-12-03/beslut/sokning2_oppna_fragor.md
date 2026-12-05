# Sökning 2: öppna frågor (2026-12-05)

Detta är en uppföljning av `sokning_oppna_fragor_i_edielfiler.md`. Frågenumren följer brevet där: Svk 1–16 och Ei 1–5.

## Metod

**Steg 1 (lokalt).** All text extraherades på nytt med `pdftotext`, både med och utan `-layout`, ur samtliga PDF:er i uppladdningsmappen. Excelfilerna i uppladdningen och i Edielarkivet lästes cell för cell med openpyxl och xlrd. Det omfattade alla blad, oavsett synlighet, och cellkommentarer. Sökningen gav cirka 1,6 miljoner celler.

Sökningen gjordes med synonymer och engelska termer:

- wrong recipient/receiver, duplicate, qualifier, repeated, interchange, sender/receiver och subaddress
- CRL, revocation, ERC, 1131, fel/felaktig/okänd mottagare, dubblett, ombud och sistahand
- uppsägning, samma dag, 24 timmar, Online Service, syfte, utsett, tillhanda och vardag

Följande tabeller lästes rad för rad: P27 Bilaga 4 (s. 121–126), PRODAT-APERAK-kodlistorna A902–A905 (s. 92–95) och U 25.A-5 Bilaga 1–2 (s. 120–132). Kolumnerna för förväntat svar i TGT-Excel genomsöktes också. Där finns inga förväntade svar med A904 = 207, 208, 311 eller 509, och inget fall med fel mottagare, ombytt UNB eller dubbletter. Värdena 311 och 509 förekommer bara som fältnummer i fältlistorna.

**Steg 2 (externt).** Följande källor prövades:

- ediel.se: Info/edielanvisningar, Info/faq (33 poster), Info/ETG och Portal/Document 3314, 3376, 3377 och 3380
- energiforetagen.se: två nyheter från 2026-09-04
- lagen.nu: elmarknadslagen (2026:1281)
- webbsökning på ei.se och esett.com

ediel.org/Sider/Guides.aspx svarade 404. Elmarknadshandboken och Edielnytt (EdielNews/2325) hämtades inte.

## Tabell

| Fråga | Utfall | Svar | Dokument och plats | Citat |
|---|---|---|---|---|
| Svk 1 – UTILTS, fält 208 korrekt formaterat men tillhör annan aktör | DELVIS | Negativt APERAK ska skickas, enligt den generella regeln i APERAK 05.B.5 som gäller "oberoende av meddelandetyp". UTILTS Bilaga 1 kontrollerar bara formatet på fält 208, och Bilaga 2 har bara E55/E16/E18 för fel *avsändare*. Ingen ERC och inget A904 anges för UTILTS. PRODAT ger en analogi: Bilaga 4 kräver att fält 208 är "Mottagarens Ediel-id", vilket ger ERC 42 och A904 = 208. Den analogin är vår slutsats och står inte i källan för UTILTS. | APERAK 05.B.5 §3.2 s. 9. U 25.A-5 Bilaga 1 s. 122–123 och Bilaga 2 s. 130. P27 Bilaga 4 s. 122 (fält 208). | "Om meddelandet skickades till fel mottagare sänds negativt APERAK." / P27: "208 Recipient – Mottagarens Ediel-id" |
| Svk 2 – Z04A utan materiell grund | DELVIS | Från den 1 juli 2027 används Z04A bara i undantagsfall: elleverantörens konkurs, eller när leverantören saknar balansansvarig. I övriga fall ska Z04A avvisas. Om nätområdet inte är ett område där mottagaren är sistahandsleverantör ger Bilaga 4 ERC 42 med A904 = 260. Felkod för fallet utan materiell grund och beviskrav saknas. Processerna ska beskrivas i Handboken som publiceras 2027-04-01. | P27 Bilaga 4 s. 125 (fält 260). ETG-minnesanteckningar 2026-10-27, ediel.se/Portal/Document/3380 s. 3. Energiföretagen, "Anvisningsleverantör och anvisning (Z04A) avskaffas", 2026-09-04. | P27: "Z04A - giltigt omr.id där leverantören är anvisad leverantör / sistahandsleverantör". ETG: "Z04A används bara i speciella situationer och bör avvisas när inte förutsättningarna är uppfyllda". EF: "vi behåller meddelandet men det kommer enbart att användas i undantagsfall" |
| Svk 3 – dubblett av kvalificerare i SG14/SG16, och två DTM+92/93 i Z09D | FINNS INTE | CONTRL kontrollerar bara på UNSM-nivå, och kontroller mot anvisningen görs bara i APERAK. P:s dubblettkoder 103, 104 och 106 gäller meddelande, ärende och aktör. Kod 109 gäller bara fallet med både fält 210 och fält 211. Inget av detta täcker en upprepad kvalificerare. | T 24.A-6 §2.1.2 s. 18. P27 s. 93–94 och Bilaga 4 s. 123. | – |
| Svk 4 – UNB-avsändare och UNB-mottagare ombytta, NAD rätt | FINNS INTE | Källorna säger bara att UNB ska räcka för att hitta SMTP-adressen och att kvittenser ska adresseras från den aktör som originalet var adresserat till. Utfallet när originalets UNB är omvänt saknas. | T 24.A-6 §5.4 och §5.4.4 s. 29–30 | – |
| Svk 5 – S17 och redan skickat Z18V när Z15 kommer efter 2027-04-01 | DELVIS | Vi har bara tvåveckorsregeln och regeln om omsändning. ETG 2026-10-27 säger att meddelanden för energidelning från 2027-04-01 betecknas Z13S, Z14S och så vidare. Någon övergångsregel för S17 eller Z18V finns inte. | T §1.4. ETG 3380 s. 3. | "Meddelandena specifikt för energidelning som tas i bruk 1 april 2027 kommer betecknas Z13S, Z14S osv." |
| Svk 6 – producentens utsedda företag: roll, undertyp, BPI och fält | DELVIS | Läget är oförändrat. Rollen energitjänsteföretag (DGI/23-DGI-PRODAT) och Z13V/Z18V framgår, men ingen producentspecifik väg anges. | EIFS 2025:1 7 kap. 12 §. T §5.2.3 s. 28. | "Application Reference i PRODAT … DDQ eller energitjänsteföretaget, kod DGI" |
| Svk 7 – flera UNH eller flera NAD+MR i en UTILTS-överföring | DELVIS | Fel i huvudet ger negativt APERAK för hela meddelandet. ERC, A904 och SG1/DOC anges inte. | U §3.6.19 s. 48 och kap. 4 s. 101 | se sökning 1 |
| Svk 8 – fält 311 och 509 var för sig giltiga men kombinationen fel | DELVIS | T anger att BPI-rollen ska vara samma kod som fält 509. För PRODAT gäller att man vid fel kod i 311 anger den kod som borde ha använts i APERAK-svarets UNB. För UTILTS anges inget A904. | T §5.2.3 s. 27. P27 Bilaga 4 s. 122 (fält 311). | "Underordnad roll … anges med samma kod som i NAD/3035 (fält 509)". "Om koden är fel eller saknas anges i APERAK-svarets UNB-segment den kod det borde ha varit." |
| Svk 9 – E66 för U108Q, UT304Q och UT305Q: mottagarroll och BPI | DELVIS | Katalogen har FRAN_SVK = J och TILL_SVK = N, alltså skickas produkterna från Svk. Aktörsfälten är 262 (BR) och 510 (SU). BPI byggs som marknad, roll (509), meddelandetyp och processtyp, men vilken mottagarroll som ska anges står inte. | Tidsserieprodukter_20260928.xls, Tidsserieprodukter R114 och R123–R126, kolumn C40–C41. T §5.2.3. | R114 C40 = "N", C41 = "J" |
| Svk 10 – negativt fält 515 i S02, och S02 utan överenskommelse | DELVIS | Läget är oförändrat. E98 (Measurement has a wrong sign) gäller E30 och aggregerade värden, inte S02. | U Bilaga 2 s. 132. NEMHB s. 141. | "Kontrollera tecken på (energi-)volymen i E30 och för aggregerade värden." |
| Svk 11 – å, ä eller ö i subadressen: negativt CONTRL eller APERAK? | DELVIS (nästan besvarad) | UNOC tillåter å, ä och ö syntaktiskt, och CONTRL kontrollerar inte regler i anvisningen. Felaktig subadress ger därför negativt APERAK om meddelandet når en applikation. Om meddelandet inte når någon applikation alls får man skicka negativt CONTRL. ERC-kod saknas. | APERAK 05.B.5 §3.2 s. 9. P27 s. 90 och s. 110 §4.2. T §2.1.2 s. 18 och §5.2.3 s. 27. | "Om subadressen var felaktig och meddelandet inte når rätt applikation sänds om möjligt ett negativt APERAK. Kommer inte meddelandet till någon applikation över huvud taget får man sända ett negativt CONTRL." |
| Svk 12 – kanal och format för anmälan samma dag om uppsägning | DELVIS | Lagen kräver anmälan samma dag. Mottagare, kanal och format anges inte, och 12 kap. har inget bemyndigande för föreskrifter om anmälan. Inget Ediel-dokument behandlar frågan. | Elmarknadslag (2026:1281) 12 kap. 12 §, lagen.nu/2026:1281 | "En elleverantör som säger upp ett avtal om leverans av el i en uttagspunkt ska samma dag anmäla uppsägningen …" (citatet är avkortat och mottagaren är inte verifierad) |
| Svk 13 – 24-timmarsfristen för Z04L: årsskifte, helg och Z05L mot steg 1.17 | DELVIS | Fristen räknas från mottagen Z03L. Exempel: Z03L som tas emot tisdag kl. 09.00 ger Z04L senast onsdag kl. 09.00. Kravet gäller från 2027-01-01. Helg, årsskifte, Z05L och steg 1.17 nämns inte. | Energiföretagen, "Tekniskt leverantörsbyte på 24 h", 2026-09-04. ETG 3376 och 3377. | "Z04L ska skickas inom 24 timmar från och med mottagen Z03L om leverantörsbytet godkänns." "Från och med årsskiftet, 1 januari 2027" |
| Svk 14 – uppfyller eSett Online Service EIFS 1 kap. 4 §? | FINNS INTE | Ingen ny källa hittades. NBS Handbook v5.4 hämtades inte. | NEMHB s. 70 och s. 153. EIFS 1 kap. 4 §. | – |
| Svk 15 – CRL: T A.3.2.1 eller CP-SVK §4.4.7 c? | FINNS INTE (konflikten kvarstår) | Även T r7 (Document/3314) anger att närmast föregående CRL ska användas. Ingen källa säger vilken regel som har företräde. | T 24.A-6/7 bilaga A s. 44. CP-SVK v5 §4.4.7 c. | "Om det inte går att hämta ny CRL från någon CDP så används närmast föregående CRL" |
| Svk 16 – rättelser | BESVARAD LOKALT (felen kvarstår) | Felen finns kvar i P27 Bilaga 4 s. 122. | P27 s. 122 | "Meddelandet får endast avvisas om fältet saknas eller inte är AB eller NA." "E2SE5A (elmarknaden)" |
| Ei 1 – syftet "Giltigt tillstånd saknas" | FINNS INTE | EIFS räknar upp sju syften, men fält 323 har bara B71–B76. | EIFS 12 kap. 8 § s. 30. P27 Bilaga 4 s. 125. | EIFS: "Syfte (Samtycke, …, Intresseavvägning, Giltigt tillstånd saknas)". P27: "Giltiga koder: B71, B72, B73, B74, B75, B76" |
| Ei 2 – startpunkt för tre vardagar | DELVIS | Vardag definieras i 1 kap. 2 §. T anger att avsändaren aldrig ska behöva vänta mer än 30 minuter på kvittens. Det ger en rimlig startpunkt när 30-minutersfristen har löpt ut, men det står inte uttryckligen. | EIFS 1 kap. 2 och 4 §§ s. 2. T kap. 2 s. 11. | "Vid saknad kvittens ska mottagaren uppmärksammas på detta förhållande inom tre vardagar." "Avsändaren ska aldrig behöva vänta mer än 30 minuter" |
| Ei 3 – mottagningsväg och format för anmälan samma dag | DELVIS | Se Svk 12. | Elmarknadslag 12 kap. 12 § | se Svk 12 |
| Ei 4 – när räknas en åtgärd i Online Service som underrättelse? | FINNS INTE | Se Svk 14. | – | – |
| Ei 5 – bevisform för producentens utnämning | FINNS INTE | – | EIFS 7 kap. | – |

Sammanställning: 1 BESVARAD LOKALT, 0 BESVARAD I EXTERNT DOKUMENT, 14 DELVIS och 6 FINNS INTE.

## Uppdaterat kort brev

**Till Svenska kraftnät, Ediel**

Vi har gått igenom de gällande anvisningarna, T 24.A-7, ETG-anteckningarna 2026 och Energiföretagens nyheter från 2026-09-04. Följande frågor står kvar:

1. UTILTS till fel mottagare, när fält 208 är giltigt men avser en annan aktör: vilken ERC och vilket A904 gäller? Är 42/208 som i PRODAT Bilaga 4 rätt?
2. Z04A utanför undantagsfallen (konkurs eller saknad balansansvarig) från den 1 juli 2027: vilken ERC och vilket A903/A904 gäller, och hur styrks felet?
3. Hur ska en upprepad kvalificerare i SG14 eller SG16, och två DTM+92 eller DTM+93 i Z09D, besvaras?
4. Vilket utfall gäller när avsändare och mottagare har bytt plats i UNB men NAD är rätt?
5. Vilken övergångsregel gäller för S17 och Z18V mot Z13S/Z14S från den 1 april 2027?
6. Producentens utsedda företag: vilken roll, undertyp, BPI och vilka fält gäller?
7. Flera UNH eller flera NAD+MR i UTILTS: vilken ERC, vilket A904 och vilken SG1/DOC-referens ska användas?
8. 311 och 509 är var för sig giltiga men kombinationen är fel: vilket A904 gäller?
9. E66 för U108Q, UT304Q och UT305Q från Svk: vilken mottagarroll och vilken BPI gäller?
10. Negativt fält 515 i S02, och S02 utan överenskommelse: vilket utfall och vilken kod gäller?
11. Å, ä eller ö i subadressen: bekräfta negativt APERAK, och ange vilken ERC som gäller.
12. Anmälan samma dag enligt elmarknadslagen 12 kap. 12 §: vilken mottagare, kanal och vilket format gäller?
13. 24-timmarsfristen för Z04L vid helg och årsskifte: hur ska Z05L hanteras, och hur mappas den mot steg 1.17?
14. Uppfyller eSett Online Service kravet på Ediel i EIFS 1 kap. 4 §?
15. CRL: har T A.3.2.1 eller CP-SVK §4.4.7 c företräde?
16. Rättelser: fält 313, fält 312 (E2SE5A) och "≥ 50 MW" mot "> 50 MW".

**Till Energimarknadsinspektionen**

1. Hur ska syftet "Giltigt tillstånd saknas" kodas i fält 323?
2. Från vilken tidpunkt räknas de tre vardagarna i 1 kap. 4 §?
3. Vilken mottagare, kanal och vilket format gäller för anmälan enligt 12 kap. 12 § elmarknadslagen?
4. När räknas en åtgärd i Online Service som underrättelse enligt 11 kap. 14–17 §§?
5. Vilken bevisform krävs för producentens utnämning enligt 7 kap. 3 §?

## Externa dokument som ägaren bör ladda ner och ge oss

1. Teknisk Ediel-anvisning, generella tekniska regler 24-A-7 (261203), från ediel.se under Info/edielanvisningar. Den lokala kopian är r6.
2. Kommande PRODAT-anvisning med energidelning, ediel.se/Portal/Document/3378, och Edielnytt EdielNews/2325.
3. ETG-minnesanteckningar 2025-12-05 med bilagan "Hur signalera fel i framtida meddelanden", samt 2026-01-29 till 2026-08-31, från ediel.se/Info/ETG.
4. Elmarknadshandboken, version 2027-04-01, med de nya processerna för sistahandsleverantör, 24 h-bytet och steg 1.17, när den publiceras. Eventuella ändringsförslag från elmarknadsutveckling.se.
5. Energiföretagens vägledning för energidelning, från energiforetagen.se under elmarknadsutveckling/energidelning.
6. Ärende 2009:18 på elmarknadsutveckling.se om att hålla ihop kvittenser. U hänvisar dit.
7. eSett NBS Handbook v5.4 (juni 2026), från esett.com/handbook.
8. Engelsk PRODAT-guide och nordiska IG för APERAK och UTILTS från ediel.org. Guides-sidan svarade 404.
9. Ei: konsekvensutredning eller remiss för ändring av EIFS 2025:1 inför elmarknadslagen 2027, samt Ei:s "Energidelning – frågor och svar".
10. Elmarknadslag (2026:1281) 12 kap. i fulltext och Elsystemförordning (2026:1522), för att verifiera mottagaren i 12 kap. 12 §.
