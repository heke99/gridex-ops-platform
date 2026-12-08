# Sökning efter svar på öppna frågor i Ediel-filerna (2026-12-05)

Frågorna kommer från `kontroll_svarsmatris_granskad.md`, avsnittet "Brev att skicka" (Svk 1–18 och Ei 1–5).

## Metod

Alla filer har sökts med en gemensam sökning per fråga. PDF-filerna söktes som text med sidbrytningar, så sidnumren nedan är PDF-sidor. Excelfilerna lästes read-only, cell för cell. Följande har sökts:

- PRODAT-APERAK 26.A och 27.A r1 med bilagor
- UTILTS-APERAK anvisning och User Guide 25.A-5 med Bilaga 1–2 och kap. 4–5
- Exempelsamlingarna för objekt (250430) och för aggregserier (251001)
- APERAK 05.B.5
- T 24.A r6 och r7 (Portal/Document/3314, daterad 2026-12-03)
- Elmarknadshandboken (NEMHB 26B) och PK11–PK82
- TGT-handledning och TGT-instructions 6.0.6, TGT NBS 1.4.2, AGT PRODAT 5.0.2, AGT UTILTS 5.0.0 och AGT NBS 1.4.1
- TGT-testdata i Excel: PRODAT el 4-0-5, gas 2-2 och UTILTS 3-1-0
- Tidsserieprodukter 2026-09-28, Föreskrifterna och tidsserieprodukter, Uppgifter i PRODAT 26-A, räkneverkskoder 1.7 och AI-listan 14-A-3
- CP-SVK v5 och CPS-SVK v5
- EIFS 2025:1
- Edielarkivet (zip), som innehåller samma 33 dokument som ovan

Edielarkivet innehåller inga nordiska IG, ingen FAQ och inga separata kodlistor utöver dem som räknas upp. Frågorna kunde därför inte prövas mot sådana dokument.

## Utfall

Tabellen har 23 rader, en per brevpunkt. Ei-punkterna har kvar sina ID från matrisen: brevets Ei 1–5 är Ei 1, 2, 3, 5 och 6.

| Utfall | Antal | Frågor |
|---|---|---|
| BESVARAD | 2 | Svk 13; Svk 18 (felen finns kvar i källan, så rättelsen ska fortfarande begäras) |
| BESVARAD GENOM TESTFACIT | 0 | – |
| DELVIS | 11 | Svk 1, 3, 9, 10, 11, 14, 16, 19, 20, 23; Ei 5 |
| INTE I FILERNA | 10 | Svk 4, 5, 6, 12, 21, 22; Ei 1, 2, 3, 6 |

## Tabell

| Fråga | Utfall | Svar | Fil, sida/cell | Citat |
|---|---|---|---|---|
| Svk 1 – mottagar-ID korrekt formaterat men annan aktör (UTILTS) | DELVIS | Negativt APERAK ska skickas. UNB-adresserna i svaret byter plats. UTILTS-APERAK har bara acceptanskoderna 100, 41 och 42, och Bilaga 1 kontrollerar bara formatet på fält 208. Vilken ERC och vilket A904 som gäller vid fel aktör står inte någonstans. | APERAK 05.B.5 s. 9 §3.2 och s. 23 §7.2. P 27.A s. 89–90. U 25.A-5 s. 118 och s. 122. | "Om meddelandet skickades till fel mottagare sänds negativt APERAK." (05.B.5 §3.2). "Om PRODAT-meddelandet skickas till fel mottagare ska ett negativt APERAK sändas (applikationsfel)." (P27). "avsändare och mottagare byter plats med varandra" (05.B.5 §7.2) |
| Svk 3 – Z04A utan materiell grund | DELVIS | P säger att Z04A om sistahandsleverantör bör avvisas när förutsättningarna inte är uppfyllda, men anger ingen ERC eller A904. Handboken säger att en felaktig anvisning cancelleras av elnätsföretaget med Z04C och att det anvisade företaget inte kan frångå anvisningen på eget initiativ. Beviskravet saknas. | P 27.A s. 15 §2.1. NEMHB 26B §4.1.3 (PDF s. 77). | "Ett PRODAT Z04A gällande sistahandsleverantör bör avvisas om inte förutsättningarna att ta emot PRODAT Z04A är uppfyllda." "Det är endast elnätsföretaget som kan cancellera en anvisningsleverans, det anvisade elhandelsföretaget kan inte på eget initiativ frångå sin anvisningsplikt." |
| Svk 4 – identisk eller motstridig dubblett av kvalificerare i SG14/SG16 | INTE I FILERNA | CONTRL kontrollerar antalet repetitioner mot UNSM, inte mot anvisningen. P:s dubblettkoder (103, 104, 106) gäller meddelande, ärende och aktör, inte segment. Sökt i P26, P27 (Bilaga 1–5 och kap. 3), T r6 och r7, APERAK 05.B.5, TGT och PRODAT-Excel. Söktermer: dubblett, flera gånger, två gånger, endast en gång, repetition, SG14, SG16, CCI, CAV, RFF, 103, 104 och kvalificerare. | T r7 s. 13 §2.1.2. P27 s. 93–94. | – |
| Svk 5 – två DTM+92 eller DTM+93 i Z09D | INTE I FILERNA | Bara fallet med både start- och slutdatum har kod 109. Fallet med samma kvalificerare två gånger saknas. TGT 2.5.3, 5.3.3 och 5.4.1 testar inte fallet. Sökt i P26, P27, TGT, PRODAT-Excel (el och gas) och Uppgifter i PRODAT. Söktermer: DTM+92, DTM+93, Z09D, 109, 210, 211 och två gånger. | P27 s. 18 (fält 211). TGT s. 47 och s. 77. | – |
| Svk 6 – UNB-parterna ombytta, NAD rätt | INTE I FILERNA | Det enda som står är att svarets UNB ska byta plats jämfört med originalet. Utfallet när originalets UNB är omvänt saknas. Sökt i T r6 och r7 (kap. 2, 5 och UNB), APERAK 05.B.5, P27, U och TGT. Söktermer: byter plats, UNB, 0004, 0010, NAD, ombud och adressering. | APERAK 05.B.5 s. 23 §7.2 | – |
| Svk 9 – äldre S17 eller skickat Z18V när Z15 kommer efter 2027-04-01 | DELVIS | Under två veckor efter en ny version ska aktören kunna hantera den närmast föregående versionen, och vid omsändning gäller den version som gäller då meddelandet skickas. P27 innehåller inget övergångskapitel för S17 och S19. Vid energidelning används S19, inte S17. | T r7 s. 4 §1.4. P27 s. 36 §2.3. | "ska dessutom under en övergångsperiod, två veckor från och med att en ny anvisning börjar gälla, även kunna hantera den närmast föregående giltiga anvisningen." "Vid omsändningar gäller grundregeln … att den version som gäller då meddelandet skickas ska användas." "Transaktionstyp S19 … används vid energidelning, S17 och S18 används ej" |
| Svk 10 – start- och avslutsanmälan via producentens utsedda företag | DELVIS | EIFS kräver att anmälan görs med Ediel. Handboken kallar mottagaren "energitjänsteföretag", och Z13V skickas av en "berättigad part". BPI har formatet marknad-roll-meddelandetyp. Producentvägen med exakt roll, undertyp och fält är inte beskriven i P27. | EIFS 2025:1 7 kap. 12 § (s. 15). NEMHB s. 141 och s. 195. T r7 s. 27 §5.2.3. | "Nätföretaget ska ta emot anmälningar via Ediel-meddelanden från företag som elproducenten utsett för att starta och avsluta rapportering". "Rapportering sker i så fall till elanvändaren, elproducenten och/eller de energitjänsteföretag som elanvändaren eller elproducenten utsett." |
| Svk 11 – flera UNH eller flera MR i en UTILTS-överföring | DELVIS | Båda fallen är förbjudna. Per UTILTS-meddelande skickas högst ett positivt APERAK, ett negativt APERAK och ett UTILTS-ERR. Ett fel i huvudet ger ett negativt APERAK för hela meddelandet. Från april 2027 hålls kvittenserna ihop. TGT U1.2.1/U1.2.1b godtar ett eller flera APERAK. Vilken ERC, vilket A904 och vilket SG1/DOC som gäller för just dessa förbjudna fall står inte. | U 25.A-5 §3.6.19 (s. 48), kap. 4 (s. 101) och s. 4 punkt 25. TGT s. 82–83. | "Det är INTE tillåtet att … skicka flera meddelanden (UNH-UNT) i en och samma UTILTS-överföring … ange flera olika juridiska mottagare (NAD+MR) i en och samma överföring". "max ett positivt APERAK, max ett negativt APERAK och max ett UTILTS-ERR." "Om fel upptäcks i huvudet … skickas negativt APERAK i retur som svar på hela det mottagna UTILTS-meddelandet." |
| Svk 12 – fält 311 och 509 var för sig giltiga men kombinationen fel | INTE I FILERNA | Bilaga 1 kontrollerar 311 och 509 var för sig. T anger att BPI ska ha samma roll som fält 509, men ingen fil säger vilket A904 som gäller. Inget TGT-fall har 4441 = 311 eller 509. Sökt i U Bilaga 1 och 2, T §5.2.3, TGT (alla 4441-värden) och UTILTS-Excel. Söktermer: kombination, 311, 509, Application Reference och BPI. | U s. 121–123. T r7 s. 27. | – |
| Svk 13 – dygnsupplöst UTILTS över flera dygn | BESVARAD | Flera dygn är tillåtna bara när avräkningsmetoden är månad och leveransperioden är en månad. Annars är det inte tillåtet, och mottagaren svarar med UTILTS-ERR E50 (Invalid period). Bilaga 2 tillåter generellt dygn upp till en kalendermånad. Det är en spänning mot §3.6.18 som kan nämnas för Svk, men det behövs inget svar. | U 25.A-5 §3.6.18 (s. 47) och Bilaga 2 (s. 130–131) | "I annat fall om avräkningsmetoden inte är månad: … Om Upplösning är dygn ska leveransperioden vara ett dygn. Flera dygn får inte skickas i samma transaktion." Bilaga 2, Leveransperiod → "E50 Invalid period". |
| Svk 14 – E66 för U108Q, UT304Q och UT305Q | DELVIS | Katalogen anger U108Q med aktör 1 = BR (262) och anledning E44, skede E03. UT304Q och UT305Q har BR = 262 och SU = 510, anledning E88 och skede E02. Mottagarroll och BPI anges inte för dessa produkter. | Tidsserieprodukter_20260928.xls, Tidsserieprodukter!R114, R123–R126 | R114: "U108Q … UTILTS \| E66 … E44 \| E02 \| E03 … CA … BR … 260a … 262". R123: "UT304Q … E66 … E18 \| E88 … MP \| NA … BR \| SU \| 209 \| 260a … 262 \| 510" |
| Svk 16 – negativt fält 515 i S02, och S02 utan bilateral överenskommelse | DELVIS | Negativa värden ska inte förekomma i S02. S02 för en dygnsavräknad anläggning utan överenskommelse "kommer troligen" att avvisas med negativt APERAK. ERC, A904 och utfallet för negativt 515 anges inte. E98 i Bilaga 2 gäller bara E30 och aggregerade värden. | NEMHB 26B s. 139–140 (PDF s. 141). U Bilaga 2 s. 132. | "Detta innebär att negativa värden inte ska förekomma." "Finns inte en sådan överenskommelse kommer ett eventuellt meddelande troligen avvisas med negativt APERAK av mottagaren." |
| Svk 20 – å, ä och ö i UNB/0004, UNB/0010 och subadress | DELVIS | Subadresser får inte innehålla Å, Ä eller Ö. 0004 och 0010 innehåller Ediel-id, GLN eller EIC. Om utfallet blir CONTRL eller APERAK står inte. | T r7 s. 24 och s. 27 §5.2.3 | "Subadresser måste anges med VERSALER och får inte innehålla Å, Ä, Ö." |
| Svk 21 – kanal för anmälan samma dag om uppsägning (12 kap. 12 § elmarknadslagen) | INTE I FILERNA | Sökt i NEMHB, PK12, PK13, PK14, P26, P27, EIFS 2025:1 och T. Söktermer: samma dag, uppsägning, elmarknadslag, 12 kap., anmälan och Z05. Handboken (26B) är äldre än lagen. | – | – |
| Svk 22 – 24-timmarsfristen för Z04L, årsskifte, helg och Z05L mot steg 1.17 | INTE I FILERNA | Handboken anger fortfarande "inom tre dagar". Sökt i NEMHB, PK11–PK24, P27 och EIFS. Söktermer: 24 timmar, dygn, helg, årsskifte, 1.17 och Z04L. | NEMHB s. 70 och s. 89 | – (citat om den äldre regeln: "Z04L/LK och Z05L ska skickas till elhandelsföretaget inom tre dagar från mottagen Z03L/LK.") |
| Svk 23 – uppfyller eSett Online Service EIFS 1 kap. 4 § för 11 kap. 14–16 §§? | DELVIS | Handboken anger att strukturanmälan görs i Online Service. EIFS 1 kap. 4 § kräver Ediel. Om Online Service uppfyller kravet sägs inte. | NEMHB s. 70, s. 103 och s. 153. EIFS 2025:1 1 kap. 4 §. | "skall strukturanmälan göras till eSett. Struktureringen utförs på Online Service." EIFS: "anmälningar och underrättelser som ska ske till … Svenska kraftnät, eller den som Svenska kraftnät utsett … ska ske elektroniskt i meddelandeformatet Ediel." |
| Svk 19 – CRL kan inte hämtas: T A.3.2.1 eller CP §4.4.7 c | DELVIS | T säger att närmast föregående CRL används och att ett larm ska genereras. Enligt CP ska certifikatet inte accepteras, men användning sker då "på Förlitande Parts egen risk", och den förlitande parten avgör ändamålen. Ingen fil säger vilken regel som har företräde. | T r7 bilaga A.3.2.1. CP-SVK v5 §4.4.7 c (s. 17) och §1.3.5. | T: "Om det inte går att hämta ny CRL från någon CDP så används närmast föregående CRL … Detta är en händelse som skall generera ett larm". CP: "om … spärrkontroll enligt ovan inte kan genomföras, skall certifikat inte accepteras. Användandet av certifikat i sådana fall sker helt på Förlitande Parts egen risk." |
| Svk 18 – rättelser | BESVARAD (felen finns kvar) | Alla tre felen finns kvar i P 27.A r1 och i NEMHB 26B. Rättelsen ska fortfarande begäras. | P27 s. 122 (fält 312 och 313). NEMHB s. 147. P27 s. 71. | "Meddelandet får endast avvisas om fältet saknas eller inte är AB eller NA." "Giltiga koder: E2SE5A (elmarknaden)". "industriförbrukning ≥ 50 MW" mot P27 "förbrukning > 50 MW". |
| Ei 1 – sjunde syftet "Giltigt tillstånd saknas" | INTE I FILERNA | EIFS räknar upp sju syften. Fält 323 har sex koder (B71–B76). A75 i fält 322 betyder "tillstånd ogiltigt eller saknas", men det är en status och inget syfte. Sökt i P26, P27, Uppgifter i PRODAT, EIFS, NEMHB och TGT. Söktermer: syfte, 323, B71–B76, tillstånd saknas och A75. | EIFS 2025:1 12 kap. 8 § (s. 29). P27 s. 75–76 och s. 125. | – |
| Ei 2 – startpunkt för tre vardagar (EIFS 1 kap. 4 §) | INTE I FILERNA | Sökt i EIFS, T, U, P27, APERAK 05.B.5 och NEMHB. Söktermer: tre vardagar, saknad kvittens, utebliven och 30 minuter. | EIFS 2025:1 1 kap. 4 § | – |
| Ei 3 – mottagningsväg och format för anmälan samma dag från 2027-01-01 | INTE I FILERNA | Samma sökning som Svk 21. | – | – |
| Ei 5 – när gäller en åtgärd i Online Service som föreskriven underrättelse (11 kap. 14–17 §§) | DELVIS | Samma underlag som Svk 23. | NEMHB s. 103 och s. 153. EIFS 1 kap. 4 §. | se Svk 23 |
| Ei 6 – bevisform för producentens utnämning (7 kap. 3 §) | INTE I FILERNA | EIFS säger bara "på begäran till det företag som elproducenten utsett". Sökt i EIFS, NEMHB, P27 och PK-filerna. Söktermer: utsett, utse, fullmakt, producent och bevis. | EIFS 2025:1 7 kap. (s. 11) | – |

## Testfacit

Inget testfall gav något uttryckligt svar på frågorna. Detta kontrollerades:

- TGT 1.4.1 "fel mottagare" har utgått (TGT 6.0.6 s. 43 och s. 80), så det finns inget facit för Svk 1.
- TGT U1.2.1/U1.2.1b och U2.1.8b visar att ett APERAK för alla transaktioner och ett APERAK per transaktion båda godkänns. Det stöder Svk 11, men gäller inte fallen med flera UNH eller flera MR.
- Inget förväntat svar i TGT eller UTILTS-Excel har A904 = 311, 509, 207 eller 208.

## Kvarvarande brev

**Till Svenska kraftnät, Ediel**

Hej,

Vi har gått igenom UTILTS 25.A-5, PRODAT 26.A och 27.A, T 24.A r7, APERAK 05.B.5, Elmarknadshandboken 26B, TGT 6.0.6 och CP-SVK v5. Följande frågor står inte besvarade där.

1. UTILTS: vilken ERC och vilket A904 ska användas när fält 208 har rätt format men tillhör en annan aktör? Negativt APERAK framgår av APERAK 05.B.5 §3.2, men koden saknas.
2. Z04A utan materiell grund: vilken ERC och vilket A904 gäller, och hur styrks felet? P27 §2.1 säger bara "bör avvisas".
3. PRODAT: vilket utfall och vilken omfattning gäller vid en identisk respektive en motstridig dubblett av en kvalificerare i SG14 eller SG16, och vid två DTM+92 eller DTM+93 i Z09D?
4. Vilket utfall gäller när avsändare och mottagare har bytt plats i UNB, men NAD är rätt?
5. Hur ska S17 och ett redan skickat Z18V hanteras när Z15 tas emot efter den 1 april 2027, utöver tvåveckorsregeln i T §1.4?
6. Producentens utsedda företag: vilken roll, undertyp, BPI och vilka fält gäller för start och avslut?
7. UTILTS med flera UNH eller flera NAD+MR, vilket är förbjudet enligt U §3.6.19: vilken ERC, vilket A904 och vilken SG1/DOC-referens ska användas?
8. Vilket A904 gäller när fält 311 och 509 var för sig är giltiga men kombinationen är fel?
9. E66 för U108Q, UT304Q och UT305Q: vilken mottagarroll och vilken BPI gäller? Katalogen anger bara fälten 262 och 510.
10. Vilken kvittenskod gäller för negativt fält 515 i S02, och för S02 utan överenskommelse? Handboken skriver "troligen negativt APERAK".
11. Ger å, ä eller ö i subadressen negativt CONTRL eller negativt APERAK?
12. Vilken kanal och vilket format gäller för anmälan samma dag om uppsägning enligt 12 kap. 12 § elmarknadslagen?
13. Hur ska 24-timmarsfristen för Z04L tillämpas över årsskiftet och när fristen startar under en helg, och hur mappas Z05L mot steg 1.17? Handboken 26B anger fortfarande tre dagar.
14. Uppfyller en registrering i eSett Online Service EIFS 1 kap. 4 § för 11 kap. 14–16 §§?
15. CRL för S/MIME: har T A.3.2.1 företräde framför CP-SVK v5 §4.4.7 c? CP öppnar för användning "på Förlitande Parts egen risk".
16. Vi ber er rätta följande i underlaget:
    - P27 Bilaga 4, fält 313: texten "får endast avvisas om fältet saknas" säger emot T §2.2.
    - P27 Bilaga 4, fält 312: där står fortfarande E2SE5A.
    - Handboken: där står "≥ 50 MW", men P anger "> 50 MW".

Med vänlig hälsning

**Till Energimarknadsinspektionen**

Hej,

1. Hur ska syftet "Giltigt tillstånd saknas" i EIFS 2025:1 12 kap. 8 § kodas? PRODAT fält 323 har bara B71–B76.
2. Från vilken tidpunkt räknas de tre vardagarna i 1 kap. 4 § tredje stycket?
3. Vilken mottagningsväg och vilket format gäller för anmälan samma dag om uppsägning från den 1 januari 2027?
4. När gäller en åtgärd i eSett Online Service som en underrättelse enligt 11 kap. 14–17 §§, med tanke på att 1 kap. 4 § kräver Ediel?
5. Vilken bevisform krävs för producentens utnämning av mottagare enligt 7 kap. 3 §?

Med vänlig hälsning
