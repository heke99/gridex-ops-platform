# Frågor till Svk, Ei och dig – kortversion (v54)

Det här är kortversionen. Den har bara frågorna till Svenska kraftnät och Ei, dina beslut och rättelserna. Fält där källan saknas eller som bara delvis är styrkta finns i FRAGOR_ATT_BESVARA_v54.md, avsnitt 4–5.

Allt som inte kunnat styrkas till 100 % ur Ediel-filerna, zip-arkivet, lagtexterna och testunderlaget. Skriv svaret på raden "Svar:". Samma frågor finns i `fragor_att_besvara_v54.csv` för Excel.

Underlag: omgång 11 (2026-12-06) – manuell triage av alla 1 511 tidigare luckrader (T1–T6), svarssyntesen (295 frågor: 97 besvarade, 172 delvis, 24 motsägelser, 2 öppna) och avgränsningen till DDQ/DGI. Besvarade frågor och 194 frågor utanför avgränsningen är borttagna. Delvis besvarade frågor gäller bara det som återstår. Motsägelser mellan källor står som rättelseposter i avsnitt 6 (K-07–K-19 är nya). En fråga som fanns i förra versionen har kvar sitt nummer; luckor i numreringen är borttagna frågor. Nya frågor har nummer efter F-556.

| Avsnitt | Frågor |
|---|---|
| 1. Frågor till Svenska kraftnät (Ediel) | 35 |
| 2. Frågor till Energimarknadsinspektionen | 6 |
| 3. Beslut för dig | 8 |
| 4. Fält och regler där källan saknas i underlaget | 27 |
| 5. Delar av regler som bara delvis är styrkta | 185 |
| 6. Rättelser att be Ediel om | 19 |
| Summa | 280 |

## 1. Frågor till Svenska kraftnät (Ediel)

##### F-001 (L-Svk1) – delvis besvarad
- **Fråga:** Återstår efter omgång 11: ERC/A903/A904-kod för UTILTS-APERAK vid fel mottagare saknas. U Bilaga 1 s. 122 prövar bara formatet.
- **Ämne/källa:** Fel mottagare
- **Tillfälligt val tills svar finns:** Styrkt i omgång 11 (F-001): Korrekt formaterad NAD+MR för annan aktör: skicka negativt APERAK (applikationsnivå), inte negativt CONTRL. Negativt CONTRL bara om meddelandet inte når någon applikation. Meddela avsändaren och radera meddelandet, men inte ur utväxlingsloggen. Tills resten är besvarat: Ett meddelande till fel mottagare (NAD+MR) hålls för handläggning utan affärskvittens.
- **Berörda fält (4 rader):** APERAK X, PRODAT X
- **Svar:** 

##### F-002 (L-Svk14) – delvis besvarad
- **Fråga:** Återstår efter omgång 11: Om ombytta UNB 0004/0010 med korrekt NAD räknas som fel mottagare, om något negativt svar alls ska sändas, och vilken kod.
- **Ämne/källa:** Ombytta Ediel-id
- **Tillfälligt val tills svar finns:** Styrkt i omgång 11 (F-002): Styrkt grundregel: meddelande till fel mottagare ger negativt APERAK; når meddelandet ingen applikation alls får negativt CONTRL sändas. Kvittens adresseras från den aktör originalet var adresserat till. Tills resten är besvarat: Ingen affärseffekt; en ombytt UNB som inte kan bindas till transport och returväg isoleras (D2); NAD+DO som inte är den egna identiteten följer Svk1.
- **Svar:** 

##### F-003 (L-Svk21) – delvis besvarad
- **Fråga:** Återstår efter omgång 11: Meddelande, undertyp och roll i PRODAT för start och avslut. Ingen källa säger uttryckligen att godkännande och 21-dagarsfristen (H s. 202, Z14N/A76) gäller eller inte gäller för utsett företag.
- **Ämne/källa:** Elproducentens utsedda företag
- **Tillfälligt val tills svar finns:** Styrkt i omgång 11 (F-003): Utsett företag anmäler start och avslut till nätföretaget via Ediel-meddelanden (EIFS 7 kap. 12 §). Nätföretaget rapporterar mätvärden via Ediel. I UTILTS är mottagarrollen DEC vid rapportering direkt till producenten och DGI vid rapportering till ombud. Rätten grundas på producentens utseende, inte på elanvändarens tillstånd enligt EIFS 12 kap. Tills resten är besvarat: Start begärs med PRODAT Z13 (normalt riktning E19, kunden väljer anläggningar) och avslut med Z18 som för övriga berättigade parter, men elanvändarens godkännande och 21-dagarsfristen ärvs inte automatiskt från 12 kap.; flödet byggs och testas men aktiveras inte skarpt förrän processen är bekräftad, och mottagna E66 i rollen DGI prövas mot tillstånd enligt Z14.
- **Svar:** 

##### F-004 (L-Svk22) – delvis besvarad
- **Fråga:** Återstår efter omgång 11: Kvittenstyp, antal svar (en kvittens per UNH eller per kuvert), ERC/A904 och referens i SG1/DOC vid paketeringsbrott.
- **Ämne/källa:** Flera UNH eller olika NAD+MR i UTILTS
- **Tillfälligt val tills svar finns:** Styrkt i omgång 11 (F-004): Flera UNH eller flera NAD+MR i ett UTILTS-kuvert är förbjudet. Fel i huvudet ger negativt APERAK på hela meddelandet. Positiva och negativa svar får aldrig blandas i samma meddelande. Tills resten är besvarat: Ett kuvert som är syntaxgiltigt men bryter den svenska paketeringsregeln importeras inte och går till larm och handläggning.
- **Berörda fält (3 rader):** E66 X
- **Svar:** 

##### F-005 (L-Svk24)
- **Fråga:** 311 och 509: när båda är giltiga men oförenliga, ska A904 vara 311 eller 509? Att A509 hämtas från originalet framgår av U §5.3.
- **Ämne/källa:** Oförenliga 311 och 509
- **Tillfälligt val tills svar finns:** Ingen affärseffekt och negativt APERAK 313 med ERC 42 och A904 509 (härledd, ej uttrycklig) tills Svk anger fältet.
- **Berörda fält (3 rader):** UTILTS 509, UTILTS ERR 509, UTILTS X
- **Svar:** 

##### F-006 (L-Svk27) – delvis besvarad
- **Fråga:** E66 för U108Q, UT304Q och UT305Q: gäller 262/510 enligt produktlistan, kan ett korrigerat exempel publiceras, och är bytet från S01 till E66 för U108Q avsiktligt?
- **Ämne/källa:** 262/510 för U108Q, UT304Q och UT305Q
- **Tillfälligt val tills svar finns:** En mottagen serie som avviker från produktlistan avvisas inte men får ingen affärseffekt förrän den handlagts.
- **Berörda fält (1 rader):** UTILTS X
- **Svar:** 

##### F-007 (L-Svk30) – delvis besvarad
- **Fråga:** Återstår efter omgång 11: Kvittensnivå (APERAK eller UTILTS-ERR), kod (t.ex. STS+E01/9013) och fält i A904 vid fel BPI-suffix, blandad upplösning och flera anledningar. | Följdfrågor från genomgången: Om E66 kommer med BPI-suffix -S men kvartsupplösning (eller -T med månad) – ska det avvisas med UTILTS-ERR, och i så fall med vilken avvisningsorsak (STS+E01/9013) och fält i A904?
- **Ämne/källa:** Tre paketeringsfel i UTILTS
- **Tillfälligt val tills svar finns:** Styrkt i omgång 11 (F-007): Kvart och månad får inte blandas i ett UTILTS-meddelande. Suffixet -T eller -S i Application Reference ska spegla upplösningen (kvart = -T). Varje meddelande får bara ha en anledning till transaktionen. Flera fel på samma anläggning eller serie anges i separata ERC+FTX med samma SG4/RFF. Närmaste prövade fall är upplösning som inte passar periodtypen. Det ger negativ APERAK med ERC 42, FTX 508 och texten INCORRECT DATA. Tills resten är besvarat: Hela meddelandet avgränsas och handläggs när paketet är fel; egna meddelanden delas enligt U §3.6. Isolerat fel BPI-suffix: ERC 42 med A904 311.
- **Berörda fält (5 rader):** E66 X, S02 311, UTILTS X
- **Svar:** 

##### F-008 (L-Svk31) – delvis besvarad
- **Fråga:** S02: vilken kod gäller för negativt värde i 515, och ska S02 utan bilateral överenskommelse avvisas, och med vilken kod?
- **Ämne/källa:** S02: negativ prognos, överenskommelse och kvart
- **Tillfälligt val tills svar finns:** Ett negativt värde i 515 och S02 för dygnsavräknad anläggning utan bilateral överenskommelse kvitteras utan felkod, prognosen blir inte gällande och larm går (källan säger att S02 utan överenskommelse ”troligen” avvisas, men anger ingen kod).
- **Berörda fält (1 rader):** S02 515
- **Svar:** 

##### F-009 (L-Svk33) – delvis besvarad
- **Fråga:** UNA: saknad UNA med Ediels tecken ger negativt CONTRL. Vilket utfall gäller när UNA anger avvikande men läsbara tecken, och när UNA saknas men syntaxversionens standardavgränsare används?
- **Ämne/källa:** UNA saknas eller avviker
- **Tillfälligt val tills svar finns:** Tecknen läses enligt UNA respektive standarden, och negativt CONTRL sänds bara när en syntaxregel träffar och giltig returväg finns (E43).
- **Berörda fält (1 rader):** CONTRL X
- **Svar:** 

##### F-011 (L-Svk36) – delvis besvarad
- **Fråga:** Å, Ä och Ö: vilken kvittens och kod gäller per identifierare (UNB 0004/0010, subadress och NAD)?
- **Ämne/källa:** Å, Ä, Ö i identifierare
- **Tillfälligt val tills svar finns:** Ett mottaget meddelande avvisas inte enbart för detta utan går till handläggning.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-012 (L-Svk9) – delvis besvarad
- **Fråga:** Återstår efter omgång 11: ERC, A903/A904 och omfattning (anläggning eller meddelande) för upprepad 223 respektive 226, med identiska och olika värden. Följdfrågan om två DTM+92 utan DTM+93 i Z09D är obesvarad. | Följdfrågor från genomgången: Vilken ERC, A903/A904 och omfattning gäller när ett PRODAT Z09D innehåller samma DTM-kvalificerare två gånger (två DTM+92, ingen DTM+93)? P 26.A Bilaga 4 s.123 anger kod 109 bara för paret 210+211.
- **Ämne/källa:** Dubblerad CCI++Z13 eller RFF+LI
- **Tillfälligt val tills svar finns:** Styrkt i omgång 11 (F-012): Upprepad CCI++Z13 eller RFF+LI som UNSM tillåter prövas inte i CONTRL. Prövningen sker i APERAK. Tills resten är besvarat: ERC 42 med A904 för fältet (härledd, ej uttrycklig).
- **Berörda fält (2 rader):** CONTRL X, Z09D 210
- **Svar:** 

##### F-015 – delvis besvarad
- **Fråga:** Uttrycklig felkod. Två tolkningar är möjliga: ERC 42/A904 260, som är härledd, eller ERC 40/A903 107 ("Aktören är inte knuten till aktuell anläggning").
- **Ämne/källa:** PRODAT 27.A r1 (3378)
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (1 rader):** Z04A X
- **Svar:** 

##### F-017 – delvis besvarad
- **Fråga:** Ingen källa reglerar övergången för S17-tillstånd som är aktiva 2027-04-01: om avslutet ska ske med S17 eller S19 och om fält 325 behålls.
- **Ämne/källa:** P 27.A r1; T 24.A r7
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (1 rader):** Z14 X
- **Svar:** 

##### F-018 – delvis besvarad
- **Fråga:** Exakt ERC: 42/A904 260 (härledd) eller 40/A903 107.
- **Ämne/källa:** PRODAT-anvisning 26.A r4
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (1 rader):** PRODAT 260
- **Svar:** 

##### F-019 – delvis besvarad
- **Fråga:** Vilken kvalitetskod som ska användas för preliminärt kvartsvärde i månadsavräknad punkt (Svk).
- **Ämne/källa:** EIFS 2025:1; UTILTS-anvisning 25.A-5
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (1 rader):** E66 X
- **Svar:** 

##### F-020 – delvis besvarad
- **Fråga:** Kod och kvittensnivå för just S02/515. U Bilaga 2 s. 132 begränsar teckenkontrollen till E30 och aggregerade värden, medan UG App. 2 s. 134 inte begränsar den.
- **Ämne/källa:** U 25.A-5; Elmarknadshandboken
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (1 rader):** S02 515
- **Svar:** 

##### F-021 – delvis besvarad
- **Fråga:** Om A75 med B80 är tillåtet i Z15C.
- **Ämne/källa:** PRODAT 26.A r4
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (1 rader):** Z15C X
- **Svar:** 

##### F-022 – delvis besvarad
- **Fråga:** Uttrycklig ERC och A903 för Z15C med okänd ärendereferens.
- **Ämne/källa:** PRODAT-APERAK anvisning 26.A r4 / 27.A r1
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (1 rader):** Z15 203
- **Svar:** 

##### F-024 – delvis besvarad
- **Fråga:** Om S19 ska upprepas i Z15C, och status och orsak för S19-avslut.
- **Ämne/källa:** P 27.A r1
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (1 rader):** Z15S 324
- **Svar:** 

##### F-025 – delvis besvarad
- **Fråga:** Om S19 gäller för nytt avslut (Z18S/Z15S) av ett S17-tillstånd, och hur en Z15 hanteras som kommer efter bytet när Z18V sändes före bytet.
- **Ämne/källa:** PRODAT-anvisning 26.A r4; PRODAT-anvisning 27.A r1
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (1 rader):** Z18S X
- **Svar:** 

##### F-026 – delvis besvarad
- **Fråga:** Om fristen räknas från egen sändtid eller mottagarens ankomst, hur helg och nyårsafton hanteras samt tidszon. ETG 2026-04-28 (”oavsett dag i veckan”) finns inte i underlaget.
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-027 – delvis besvarad
- **Fråga:** A903-kod. Listan 100–110 har ingen kod för fel mottagare.
- **Ämne/källa:** P 26.A r4
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (1 rader):** PRODAT X
- **Svar:** 

##### F-028 – delvis besvarad
- **Fråga:** Vilken kod (ERC/A903) som ska användas.
- **Ämne/källa:** APERAK-anvisning 05.B.5
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (1 rader):** APERAK X
- **Svar:** 

##### F-029 – delvis besvarad
- **Fråga:** Hur 24 timmar räknas över helg och årsskifte för Z04L. ETG och TSO-DSO-vägledningen finns inte i underlaget.
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (1 rader):** Z04L X
- **Svar:** 

##### F-030 – delvis besvarad
- **Fråga:** Kod och fält för byte av mätmetod inom ett meddelande. Applikationsutfall för flera UNH i ett kuvert (se F-004).
- **Ämne/källa:** U 25.A-5
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (1 rader):** E66 X
- **Svar:** 

##### F-033 – delvis besvarad
- **Fråga:** Om BY ska återges i SG3/NAD i APERAK eller utelämnas.
- **Ämne/källa:** U 25.A-5; T 24.A r7
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (1 rader):** APERAK X
- **Svar:** 

##### F-035 – delvis besvarad
- **Fråga:** Förväntat STS+8 (F520) i portalprovet för månadsfallet. Bilaga 1 gäller timmar och dygn, inte månad.
- **Ämne/källa:** TGT 6.0.6
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (1 rader):** ALLM 520
- **Svar:** 

##### F-036 – delvis besvarad
- **Fråga:** Hantering av äldre aktiva S17-tillstånd och redan skickade Z18V när Z15 eller avslut kommer efter övergången.
- **Ämne/källa:** PRODAT 27.A r1
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (1 rader):** Z13V 203
- **Svar:** 

##### F-037 – delvis besvarad
- **Fråga:** Normerande regel för vilken status Z15C ska bära, och om A75 får förekomma i Z15C.
- **Ämne/källa:** PRODAT 26.A r4
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (1 rader):** Z15C X
- **Svar:** 

##### F-038 – delvis besvarad
- **Fråga:** Vilken ERC, vilken A903/A904 och vilken omfattning (meddelande eller anläggning) som gäller i APERAK.
- **Ämne/källa:** Teknisk Ediel-anvisning 24.A r7 + PRODAT 26.A r4
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (1 rader):** CONTRL X
- **Svar:** 

##### F-045 – delvis besvarad
- **Fråga:** Övergången för Z03L mottagen senast 2026-12-31 och klockslaget då 24-timmarsregeln börjar gälla.
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-047 – delvis besvarad
- **Fråga:** Mappningen av övergångsorsakerna i 21–26 §§ mot Z04A/Z26. Om något PRODAT skickas 2027-07-01 för kunder med anvisat avtal.
- **Ämne/källa:** P 27.A r1
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (1 rader):** PRODAT X
- **Svar:** 

##### F-558 (L-V54-14) – ny i omgång 11
- **Fråga:** Ediel – Är L641 en giltig produktkod i Z04D under 26.A, eller ska den avvisas med ERC 42 och A904=242?
- **Ämne/källa:** PRODAT 26.A r4 (3338)
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (1 rader):** Z04D 242
- **Svar:** 

##### F-559 (L-V54-13) – ny i omgång 11
- **Fråga:** Ediel – Vilken ERC ska ett mottaget Z04L/LK få när avsändaren enligt anvisningen inte skulle ha skickat det för objektet? / Fält 214, 218 och 259 är obligatoriska i Z04 "om mätarställningar skickas i MSCONS/UTILTS" (Uppgifter i PRODAT Q38/Q51/Q62). Hur ska mottagaren av Z04L/LK avgöra villkoret när varken 508 eller 222 anger om ställningar ska skickas, och vilket APERAK-utfall gäller om fälten saknas? / Vilken ERC och vilket A904 (223 eller 202) ska negativt APERAK ha när Z14 har transaktionstyp S18 som svar på Z13 med S17 (V), eller S17 som svar på Z13 med S18 (VH)? / Ediel – Ska Z15C alltid ha status A74 (Validated), eller får A75 användas när kancelleringen gäller ett ogiltigt tillstånd? / När ett Z15 har ärendereferens (226) från ett tillstånd och tillstånds-id (325) från ett annat, ska mottagaren svara ERC 42 med A904 226 eller 325, eller ERC 40 med A903?
- **Ämne/källa:** PRODAT 26.A r4; PRODAT-APERAK anvisning 26.A r4 / 27.A r1
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (5 rader):** Z04L 203, Z04L 214, Z13 202, Z15 209, Z15C X
- **Svar:** 

##### F-562 (L-V54-01) – ny i omgång 11
- **Fråga:** Samma fråga som grupp 203 (tillhandahåll UTILTS 25.A r4 med giltig fr.o.m./t.o.m.).
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (1 rader):** UTILTS X
- **Svar:** 

## 2. Frågor till Energimarknadsinspektionen

##### F-040 (L-Ei1) – delvis besvarad
- **Fråga:** Återstår efter omgång 11: När syftet ska användas och hur det kodas i PRODAT (Svk/Ei).
- **Ämne/källa:** Sjunde syftet: Giltigt tillstånd saknas
- **Tillfälligt val tills svar finns:** Styrkt i omgång 11 (F-040): PRODAT fält 323 har bara B71–B76, och det finns ingen kod för ”Giltigt tillstånd saknas”. EIFS anger syftet utan att definiera det. Registret ska omfatta mätvärden som tillgängliggjorts utan giltigt tillstånd. Närmaste kod är A75 i fält 322 (status), inte 323. Tills resten är besvarat: Syftet "Giltigt tillstånd saknas" sänds inte; det hanteras som intern avvikelse som stoppar automatisk mätvärdesåtkomst. Fält 323 får bara B71–B76.
- **Berörda fält (2 rader):** PRODAT 323, Z13 323
- **Svar:** 

##### F-041 (L-Ei3) – delvis besvarad
- **Fråga:** Återstår efter omgång 11: Ingen källa anger uttryckligen startpunkten för de tre vardagarna.
- **Ämne/källa:** Startpunkt för tre vardagar vid saknad kvittens
- **Tillfälligt val tills svar finns:** Styrkt i omgång 11 (F-041): Kvittens ska ske inom 30 minuter från att meddelandet kom mottagaren tillhanda, det vill säga när filen nått mottagarens EDI- eller e-postsystem. Saknas kvittensen ska mottagaren uppmärksammas på det inom tre vardagar. Närmast stöd finns för att de tre vardagarna börjar löpa när 30-minutersfristen har gått ut. Tills resten är besvarat: De tre vardagarna räknas från att kvittensen uteblev, med Gridex sändtid plus 30 minuter som konservativ startpunkt, och bevakningen eskalerar innan tredje vardagen passerar.
- **Berörda fält (3 rader):** UTILTS X, Z01 X, Z06F X
- **Svar:** 

##### F-042
- **Fråga:** Ei: Har Ei beslutat eller remitterat föreskrifter med stöd av 13 kap. 4, 8, 10 och 12 §§ (handläggningsfrist, fält för andel, flera andelar, rättelse)? Ange EIFS-nummer.
- **Ämne/källa:** SFS 2026:1522
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-046
- **Fråga:** Elsystemförordningen (2026:1522) 13 kap. 11 § säger att andelen av inmatningen dras av från uttaget "under samma kvart", men inte vad som gäller när andelen är större än uppmätt uttag. Avser Ei att med stöd av 12 § föreskriva att avdraget begränsas till uppmätt uttag och att överskottet inte förs till annan kvart?
- **Ämne/källa:** SFS 2026:1522
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-048 – delvis besvarad
- **Fråga:** Publiceringsdatum, form och detaljmetod för aktörs- och områdeskopplingen (kommande Ei-föreskrift).
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (1 rader):** Z04A X
- **Svar:** 

##### F-050
- **Fråga:** Ei: När mätvärden rättas efter att faktura med avdrag enligt elsystemförordningen 13 kap. 11 § har ställts, från vilken kvart ska avdraget räknas om och ska rättelsen ske genom kredit/omdebitering?
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

## 3. Beslut för dig

##### F-043 (L-V54-23) – delvis besvarad
- **Fråga:** Svk/Ediel – Från vilket datum gäller 24-timmarskravet för Z03L i Sverige, och räknas 24 h från nätets mottagning av godkänd Z03L även över helg (kalender- eller arbetstimmar)? / Ediel – Ska avslut från 1 april 2027 av energidelning som etablerats med S17 göras med Z18S/S19 (E2SE7A), eller med S17? / Ediel – Ingår Z09B (byte av balansansvarig) i TGT-slutgodkännandet för elhandlare, eller testas den bara bilateralt? / Ediel – Vilket PRODAT-meddelande (Z04A eller annat) och vilken transaktionstyp ska användas när en leveransskyldig leverantör enligt 11 kap. 28 § tar över inmatning? / Vilken returhandling (UTILTS-ERR med vilken avvisningsorsak, eller annat svar) och vilken frist gäller när en korrekt och behörig E72/E73 begär en serie som är helt otillgänglig hos nätägaren, men punkt och period är giltiga? / Samma fråga som grupp 162: ska S07 med mätarställningar bära SG11/DTM+597 (530a) vid varje ställning, och ska mottagaren avvisa när den saknas? / Ediel – Ska ett E73/E74 utan data besvaras med tomt E66/E31, med UTILTS-ERR (vilken kod) eller bara med positivt APERAK? Hur kopplas svaret när två likalydande begäranden finns? / Ediel – Ska S07 innehålla mätarställning (530a) tillsammans med energivolym, eller bara energi?
- **Ämne/källa:** Genomförandeförordning (EU) 2026/855 (sv); P 26.A r4; P 27.A r1; TGT 6.0.6; PRODAT-anvisning 26.A r4; PRODAT-anvisning 27.A r1; Generella tekniska regler 24.A r7; SFS 2026:1281; U 25.A-5; U 25.A-5; Elmarknadshandboken
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (8 rader):** E73 X, S07 530a, UTILTS X, Z03L 118, Z04A X, Z09B 202, Z13 325
- **Svar:** 

##### F-052 (L-1a6) – delvis besvarad
- **Fråga:** Återstår efter omgång 11: Det faktiskt tilldelade 92xxx-id:t. Det finns inte i underlaget.
- **Ämne/källa:** Kontakter, portalbehörighet, certifikatansvar och 92xxx
- **Tillfälligt val tills svar finns:** Styrkt i omgång 11 (F-052): Test-Ediel-id för TGT har en egen nummerserie (92xxx). Id:t ansöks per applikationssystemleverantör, och EDI-leverantören använder samma id. Tills resten är besvarat: Testprofilen använder 92825 som systemets id för systemtest; marknadsidentiteten är 21660.
- **Svar:** 

##### F-053 (L-J1) – delvis besvarad
- **Fråga:** fastställ ändamål och raderingstid per dataklass för ESCO-data efter upphört tillstånd eller återkallat samtycke.
- **Ämne/källa:** ESCO-data efter tillståndets slut
- **Tillfälligt val tills svar finns:** Tills bolaget fastställt slutpunkt per dataklass har bara handläggare åtkomst, och ingen automatisk radering sker utöver tillståndets raderingstidsstämpel.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-054 (L-J2) – delvis besvarad
- **Fråga:** Återstår efter omgång 11: Ägarbeslut: om Gridex arkiv är nätföretagets arkiv (sex år) eller en kopia, och bevarandetid per ändamål för råfiler, kvittenser, ärenden och kunduppgifter. | Följdfrågor från genomgången: Fastställ bevarandetid per ändamål för råfiler, kvittenser, ärenden och kunduppgifter som inte är räkenskapsinformation, samt om 30 dagar för utväxlingsloggen ska gälla. / Samma beslut som grupp 28 – bevarandetider per ändamål för Gridex kopior som inte är räkenskapsinformation. / Ägaren – Är Gridex arkivet nätföretagets arkiv enligt EIFS 2025:1 1 kap. 3 § (sex år), eller endast en kopia med kortare frist (30 dagar för utväxlingsloggen)?
- **Ämne/källa:** Bevarandetider
- **Tillfälligt val tills svar finns:** Styrkt i omgång 11 (F-054): Golv: utväxlingsloggen ska sparas i minst 30 dagar, och åtagandet gäller i två år efter att EDI-avtalet upphört. Nätföretagets beräkningsunderlag och mätvärden sparas i minst sex år (EIFS). Räkenskapsinformation sparas till och med sjunde året (BFL). Övrigt styrs av GDPR:s lagringsminimering. AI-listan kasseras efter avstämning. Tills resten är besvarat: Tider för elhandelsföretagets och ESCO:s råfiler, kvittenser, ärenden och kunduppgifter beslutas per ändamål, och inget gallras förrän tiderna är fastställda. Utväxlingsloggen består av en överföringslogg, med de utväxlade meddelandena, och en händelselogg (EDI-avtalet 2016 och 2026 §1). Efter att EDI-avtalet upphört gäller åtagandena om utväxlingsloggen i två år (§14.3); EDI-avtalet kräver inte två års logg under avtalstiden (golvet är 30 dagar, T §7.7.1). En följesedel som underlag för självfakturering ska alltid ingå i verifikationen (BFNAR 2013:2 punkt 5.3 s. 48, se BFNAR-53). Från 2027-01-01 gäller EIFS 2026:8 5 kap. 1–2 §§ för nätets visning (se EIFS26-8-05).
- **Berörda fält (4 rader):** ALLM X
- **Svar:** 

##### F-055 – delvis besvarad
- **Fråga:** Ägarens beslut om bevarandetid för råfiler, kvittenser, mätvärdeskopior och ärenden som inte är räkenskapsinformation.
- **Ämne/källa:** EIFS 2025:1
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-557 (L-V54-21) – ny i omgång 11
- **Fråga:** När ett energitjänsteföretags Ediel-avtal upphör och senare återupprättas, upphör då befintliga Z14V-tillstånd så att nytt Z13 och nytt kundgodkännande krävs, eller kan rapporteringen återupptas på samma tillstånds-ID (fält 325)? / Om ett felaktigt Z09F hade giltighetsdatum som nu har passerat, får rättelse-Z09G ha samma (retroaktiva) datum trots spärren mot retroaktiv tidpunkt i H §4.3.2, och ska nätägaren då svara positivt eller negativt (vilken A903/ERC)?
- **Ämne/källa:** P 26.A r4; P 27.A r1; Elmarknadshandboken
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (2 rader):** ALLM X, Z09FG 216
- **Svar:** 

##### F-560 (L-V54-22) – ny i omgång 11
- **Fråga:** Svk/eSett – Vilket värde ska anges i S02-prognosen för en saknad respektive pågående jämförelsemånad (0, tidigare månad eller annan metod)? / Två E73 med olika 203/505 men samma aktörspar, BPI, 223, serie och period: svaren (E66/S02) återger inte begärans 203/505 (U §3.3). Hur ska svar och UTILTS-ERR korreleras till rätt begäran, och får mottagaren slå ihop eller avvisa den andra som dubblett? / Vilken statuskod (U s.38: 56, 21 eller ingen) och vilket meddelande ska nätägaren använda för en preliminär kvartsserie för en månadsavräknad anläggning före ordinarie månadsrapport, eller ska serien inte skickas alls? / Kan Svk publicera fullständiga meddelanden (inkl. UNB/0026 = 311) för TGT-fallen U2.1.5/U5.1.4 (exempel 1h), och vilket testfall gäller för E66 utan mätarställningar när anläggningen har transformatorundantag? / Svk/Ediel – Ska delvolymen av kvalificerade uttag rapporteras i en egen serie, och i så fall med vilken produktkod, mottagare och frist? / Samma fråga som grupp 166. / .
- **Ämne/källa:** Elmarknadshandboken; TGT 6.0.6; U 25.A-5
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (7 rader):** ALLM X, APERAK 311, E73 223, S02 515, UTILTS X
- **Svar:** 

##### F-561 (L-V54-15) – ny i omgång 11
- **Fråga:** Vilken ersättningsmetod ska nätägaren använda i S02-prognosen för en etablerad punkt där historik för motsvarande månad saknas eller är ofullständig? U 25.A-5 s.38 anger bara att statuskod 56 används "när det saknas historik, dvs typiskt för nya anläggningar". / U 25.A-5 s.59 ger DTM+597 (530a) status D i E30, E66 och S07, men noten i SG11 s.96 säger att segmentet "endast är med i E66 när mätarställningar skickas". Gäller 530a i E30 och S07, och vilken avvisning (APERAK eller UTILTS-ERR, kod) gäller om det saknas eller skickas felaktigt? / Får ett Z13S (S19) i 27.A ha retroaktivt startdatum i fält 302, hur långt bakåt, och vilket APERAK-utfall gäller annars? P 27.A Bilaga 4 s.123 förbjuder bara framtida datum i Z13VH.
- **Ämne/källa:** P 27.A r1; U 25.A-5; UTILTS exempelsamling objekt
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (3 rader):** E30 X, S02 X, Z13S X
- **Svar:** 

## 6. Rättelser att be Ediel om

##### F-551 (K-01)
- **Fråga:** Rättelse: texten "får endast avvisas om fältet saknas" i P 26.A och 27.A Bilaga 4 s. 122 säger emot T 24.A r7 §2.2 ("En utelämnad begäran om APERAK ska inte behandlas som ett fel").
- **Ämne/källa:** P Bilaga 4 fält 313
- **Tillfälligt val tills svar finns:** Omgång 11 (svarssyntes F-551): Byggregel: en utelämnad APERAK-begäran är inte skäl för avvisning. Avvisa bara när fältet har ett annat värde än AB eller NA. Ett felaktigt meddelande ges negativt APERAK även om APERAK inte begärts.
- **Berörda fält (80 rader):** PRODAT Z01 313, PRODAT Z02 313, PRODAT Z03 313, PRODAT Z04 313, PRODAT Z05 313, PRODAT Z06 313, PRODAT Z08 313, PRODAT Z09 313, PRODAT Z10 313, PRODAT Z13 313, PRODAT Z14 313, PRODAT Z15 313, PRODAT Z18 313
- **Svar:** 

##### F-552 (K-02)
- **Fråga:** Rättelse: Bilaga 4 s. 122 listar fortfarande "E2SE5A (elmarknaden)". Gällande profil är E2SE6A och från 2027-04-01 E2SE7A. Bekräftad i omgång 11 (F-552): Rättelsen bekräftas. Bilaga 4 s. 122 anger fortfarande E2SE5A i både 26.A r4 och 27.A r1. E2SE5A upphörde 2026-04-01. E2SE6A gäller från 2026-04-01 och E2SE7A från 2027-04-01.
- **Ämne/källa:** P Bilaga 4 fält 312
- **Tillfälligt val tills svar finns:** Omgång 11 (svarssyntes F-430): P 27.A r1 säger emot sig själv. UNH-beskrivningen s. 42 anger E2SE7A för el, och Bilaga 4 s. 122 anger E2SE5A. T 24.A r7 (2026-12-03) är nyast och mest specifik: E2SE5A upphörde 2026-04-01, E2SE6A gäller från 2026-04-01 och E2SE7A från 2027-04-01. Förslag till byggregel: följ T. Bilaga 4 är inaktuell.
- **Berörda fält (82 rader):** PRODAT 312, PRODAT Z01 312, PRODAT Z02 312, PRODAT Z03 312, PRODAT Z04 312, PRODAT Z05 312, PRODAT Z06 312, PRODAT Z08 312, PRODAT Z09 312, PRODAT Z10 312, PRODAT Z13 312, PRODAT Z14 312, PRODAT Z15 312, PRODAT Z18 312, Z04LK X
- **Svar:** 

##### F-553 (K-03)
- **Fråga:** Rättelse: Elmarknadshandboken 26B s. 146 anger "≥ 50 MW", medan P, katalogen och eSett NBS 5.6 anger "> 50 MW".
- **Ämne/källa:** Handboken om L654Q
- **Tillfälligt val tills svar finns:** Omgång 11 (svarssyntes F-553): Tills Svk/eSett besvarat frågan: bygg L654Q som > 50 MW (exakt 50,000 MW omfattas inte).
- **Berörda fält (18 rader):** ALLM X, E31 X, PRODAT X, S02 X, UTILTS X, Z04C X, Z04D X, Z04L X, Z06 242
- **Svar:** 

##### F-554 (K-04) – delvis besvarad
- **Fråga:** Förtydligande: Bilaga 2 s. 131 tillåter dygnsupplösning upp till en kalendermånad generellt, medan §3.6.18 s. 47 bara tillåter flera dygn vid månadsavräkning och månadsperiod. Inget svar behövs; kan nämnas för Svk. | Följdfrågor från genomgången: Ediel – Får ett E66-svar på E73 med glapp skickas som flera transaktioner per sammanhängande intervall, eller ska saknade positioner markeras inom en transaktion?
- **Ämne/källa:** U §3.6.18 mot Bilaga 2
- **Tillfälligt val tills svar finns:** §3.6.18 gäller; annars UTILTS-ERR E50. Rader som tillämpar §3.6.18 för dygnsupplösning har Säkerhet HÄRLEDD med K-04, eller BESLUT när ett beslut avgör.
- **Berörda fält (100 rader):** ALLM X, E30 X, E31 223, E31 508, E66 245, E66 508, E66 X, S01 245, S02 245, S02 508, S02 532, S03 508, S05 508, S07 508, S07 X, UTILTS 205, UTILTS 245, UTILTS 309, UTILTS 311, UTILTS 508, UTILTS 514, UTILTS 515, UTILTS 530a, UTILTS 531, UTILTS 532 …
- **Svar:** 

##### F-555 (K-05)
- **Fråga:** Rättelse: P 26.A r4 och 27.A r1 §2.1 s. 15 trycker transaktionstypen "Z34" för undertyp E, medan §2.6 och Bilaga 4 s. 124 (fält 223) anger E34. Bekräftad i omgång 11 (F-555): Rättelsen bekräftas. §2.1 s. 15 trycker Z34 för undertyp E, men rätt kod är E34 enligt §2.6 och Bilaga 4 fält 223, s. 124.
- **Ämne/källa:** Transaktionstyp för Z06E (Z34/E34)
- **Tillfälligt val tills svar finns:** E34 enligt §2.6 och Bilaga 4 s. 124; Gridex sänder aldrig Z34 i fält 223.
- **Berörda fält (4 rader):** PRODAT Z06 223, PRODAT Z09 223
- **Svar:** 

##### F-556 (K-06)
- **Fråga:** Rättelse: Excelfilen "Uppgifter i PRODAT" (april 2026) har kvar noteringar om "mikroproduktion" (rad 98 fält 319, rad 19 Z09 fält 210, rad 21 Z09 fält 211), medan P 26.A r4 §2.2 s. 21–22 efter ändring 26.A.0 säger "produktion". Bekräftad i omgång 11 (F-556): Följ P 26.A r4: reglerna för Z04D och Z09D gäller all produktion. Noteringarna om mikroproduktion i Uppgifter i PRODAT (Q19, Q21, Q98) och i TGT Bilaga 1 (B32, B69) är inaktuella.
- **Ämne/källa:** Mikroproduktion i "Uppgifter i PRODAT"
- **Tillfälligt val tills svar finns:** P §2.2 gäller: regeln omfattar all produktion; noteringen i Excelfilen används inte.
- **Berörda fält (80 rader):** PRODAT Z01 319, PRODAT Z02 319, PRODAT Z03 319, PRODAT Z04 319, PRODAT Z05 319, PRODAT Z06 319, PRODAT Z08 319, PRODAT Z09 319, PRODAT Z10 319, PRODAT Z13 319, PRODAT Z14 319, PRODAT Z15 319, PRODAT Z18 319
- **Svar:** 

##### F-565 (K-07) – ny i omgång 11
- **Fråga:** Rättelse: engelska UTILTS-APERAK User Guide (Appendix 2, s. 134) saknar avgränsningen "i E30 och för aggregerade värden" för kontrollerna E90 (rimlighet) och E98 (tecken), som svenska U 25-A-5 s. 132 och ändring 25-A-4 (s. 6: "Energivärden kontrolleras endast i UTILTS E30 och för aggregerade värden, ej annars för enskilda anläggningars värden") har. Be Ediel rätta den engelska versionen.
- **Ämne/källa:** E90 och E98 mellan svensk och engelsk UTILTS-anvisning
- **Tillfälligt val tills svar finns:** Svenska U 25-A-5 gäller (nyast och mest specifik): E90 och E98 används bara för E30 och aggregerade värden, inte för E66 eller enskilda anläggningars värden. Kravet på positivt tecken för enskilda mätpunkter (H s. 137) gäller ändå.
- **Berörda fält (27 rader):** APERAK X, E30 531, E66 X, S01 516, S02 508, S02 515, S02 520, S02 X, S07 X, UTILTS 513, UTILTS 515, UTILTS 516, UTILTS 531, UTILTS X
- **Svar:** 

##### F-566 (K-08) – ny i omgång 11
- **Fråga:** Rättelse: i TGT-testfall 9.2.1 anger den svenska handledningen ERC 42, medan den engelska anger ERC 41 för samma fall. Be Ediel rätta den version som är fel.
- **Ämne/källa:** ERC 41 eller 42 i TGT-testfall 9.2.1
- **Tillfälligt val tills svar finns:** Kvittera enligt P 26.A/27.A §3.3 (ERC 41 när ett obligatoriskt fält saknas, ERC 42 vid fel innehåll); TGT-provet 9.2.1 jämförs mot svenska handledningen och avvikelsen mot engelsk text rapporteras, inte som fel i Gridex.
- **Berörda fält (1 rader):** Z15C X
- **Svar:** 

##### F-567 (K-09) – ny i omgång 11
- **Fråga:** Rättelse: TGT-handledningen 6.0.6 s. 21 anger "I meddelanden i tester på elmarknanden: 23-DDQ-PRODAT", medan TGT PRODAT Bilaga 1 4-0-5 (D364/C554) och P 26.A anger 23-DGI-PRODAT för energitjänsterollen. Be Ediel rätta handledningen.
- **Ämne/källa:** 23-DGI-PRODAT eller 23-DDQ-PRODAT i TGT
- **Tillfälligt val tills svar finns:** Använd 23-DGI-PRODAT för Z13V, Z14V, Z15V och Z18V i energitjänsterollen (testdata och P 26.A är mest specifika).
- **Berörda fält (1 rader):** PRODAT 364
- **Svar:** 

##### F-568 (K-10) – ny i omgång 11
- **Fråga:** Rättelse: TGT UTILTS Bilaga 1 3-1-0-v2026 motsäger sig själv (C189 "Testdata - E66-T", men C190 "23-DDQ-E66-S" och D190 "23-DGI-E66-S" för kvartsvärden). Enligt U 25-A-5 s. 53 betyder -T tim- och kvartsvärden och -S månadsvärden. Be Ediel rätta bilagan.
- **Ämne/källa:** Suffix -T och -S i TGT UTILTS Bilaga 1
- **Tillfälligt val tills svar finns:** U s. 53 gäller: kvartsupplösning ger 23-DDQ-E66-T och till ESCO 23-DGI-E66-T.
- **Berörda fält (1 rader):** E66 311
- **Svar:** 

##### F-569 (K-11) – ny i omgång 11
- **Fråga:** Rättelse: U 25-A-5 tabell 3.7.2 s. 59 anger 530a med status D i E30, E66 och S07 ("Anges om mätarställningar skickas"), men SG11/DTM-noten s. 96 säger att segmentet "endast är med i E66 när mätarställningar skickas". Be Ediel rätta noten eller tabellen.
- **Ämne/källa:** Fält 530a (DTM+597) i E30, E66 och S07
- **Tillfälligt val tills svar finns:** Tabellen och exemplen gäller (mest specifika): 530a får skickas i E30, E66 och S07 när mätarställning skickas. Mottagaren behandlar fältet som Optional när villkoret inte är uppfyllt (T §7.5) och avvisar inte. För E66 med mätarställning ger saknat 530a ERC 41 med A904 530a.
- **Berörda fält (4 rader):** S07 530a, UTILTS 530, UTILTS X
- **Svar:** 

##### F-570 (K-12) – ny i omgång 11
- **Fråga:** Rättelse: P 27.A r1 §2.3 s. 36 säger "Enbart tidslängd 15 minuter och mätmetod 15 minuter förekommer vid energidelning", men Z13S-exemplet på s. 139 har CAV+Z03 ("nätägaren avgör"). Be Ediel rätta exemplet.
- **Ämne/källa:** Mätmetod i Z13S-exemplet vid energidelning
- **Tillfälligt val tills svar finns:** Normtexten §2.3 gäller: vid energidelning (S19) förekommer bara tidslängd 15 minuter och mätmetod 15 minuter; Z03 används inte i Z13S vid energidelning. APERAK-utfallet när Z03 ändå skickas anges inte i källan.
- **Berörda fält (2 rader):** Z03 X, Z13S 312
- **Svar:** 

##### F-571 (K-13) – ny i omgång 11
- **Fråga:** Rättelse: Elmarknadshandboken 26B tryckt s. 96 förbjuder startdatum och slutdatum för avtal "i samma meddelande", medan P 26.A/27.A (modellen s. 30 och Bilaga 4 s. 123) har villkoret per dokument (LIN) och kod 109 i A903. Be Ediel samordna texterna.
- **Ämne/källa:** Fält 210 och 211 i samma Z09D
- **Tillfälligt val tills svar finns:** P gäller (nyast och mest specifik): när både 210 och 211 finns i samma dokument (LIN) i Z09D ges ERC 40 med 109 i A903, per anläggning; övriga korrekta anläggningar godkänns och hela meddelandet avvisas inte.
- **Berörda fält (2 rader):** Z09D 210
- **Svar:** 

##### F-572 (K-14) – ny i omgång 11
- **Fråga:** Rättelse: T 24.A r7 (A.3.2.1 s. 44, A.4.5 s. 53) säger att närmast föregående CRL används och att ett larm ges när ny CRL inte kan hämtas, medan CP-SVK ver 5 §4.4.7 c s. 25 säger att certifikatet inte ska godtas. T är också internt motsägelsefull om marginaltider och giltighet (A.3.5 s. 49 mot A.4.8 s. 54). Be Ediel ange vilken regel som har företräde och rätta värdena.
- **Ämne/källa:** Spärrlista (CRL): T 24.A mot CP-SVK och marginaltider
- **Tillfälligt val tills svar finns:** T 24.A r7 gäller (nyast och mest specifik för Ediel): använd närmast föregående CRL och larma, som förlitande parts dokumenterade riskbeslut enligt CP §1.3.5. Marginaltider konfigureras, inte hårdkodade.
- **Berörda fält (9 rader):** ALLM X, APERAK X, PRODAT X, UNB X
- **Svar:** 

##### F-573 (K-15) – ny i omgång 11
- **Fråga:** Rättelse: kodlistan för fält 324 (P 26.A/27.A s. 77 och Bilaga 4 s. 125) tillåter E37 utan begränsning, medan modellbilden för Z18 (s. 36) bara har B77–B80 och Handboken s. 203 knyter E37 till Z15. Be Ediel ange om E37 är tillåten i Z18.
- **Ämne/källa:** E37 i Z18
- **Tillfälligt val tills svar finns:** Modellbilden och Handboken gäller för Z18: skicka E37 bara i Z15 när nätavtalet upphör, inte i Z18; avvisa inte E37 i en mottagen Z18 på kodgrund.
- **Berörda fält (1 rader):** Z15 322
- **Svar:** 

##### F-574 (K-16) – ny i omgång 11
- **Fråga:** Rättelse: Elmarknadshandboken 26B tryckt s. 113–114 kräver kundstatus i Z09E, Z06E och Z05LK även vid konkurs, men P 26.A/27.A (s. 21, s. 73 och Bilaga 4 s. 124) begränsar fält 310 till dödsfall och har bara koden Z41. Be Ediel ange kod för konkurs eller att 310 utelämnas vid konkurs.
- **Ämne/källa:** Kundstatus (fält 310) vid konkurs
- **Tillfälligt val tills svar finns:** P gäller (mest specifik för meddelandet): 310 sätts till Z41 bara vid dödsfall. Konkurs kommuniceras som dödsfall via Z09E/Z06E och Z05LK, men utan 310.
- **Berörda fält (2 rader):** PRODAT 202, Z09E X
- **Svar:** 

##### F-575 (K-17) – ny i omgång 11
- **Fråga:** Rättelse: Tidsserieprodukter 2026-09-28 anger fält 262 för E66-produkterna U108Q, UT304Q och UT305Q och 510 för UT304Q och UT305Q, medan U 25-A-5 s. 51 trycker "-" för 262 i E66. Be Ediel rätta tabellen eller katalogen.
- **Ämne/källa:** Fält 262 och 510 i E66 för U108Q, UT304Q och UT305Q
- **Tillfälligt val tills svar finns:** Katalogen gäller per produkt (mest specifik): 262 i E66 godtas för U108Q, UT304Q och UT305Q, och 510 för UT304Q och UT305Q.
- **Berörda fält (19 rader):** ALLM X, E66 202, E66 X, UTILTS 207, UTILTS 209, UTILTS 245, UTILTS 260a, UTILTS 264, UTILTS 516, UTILTS X
- **Svar:** 

##### F-576 (K-18) – ny i omgång 11
- **Fråga:** Rättelse: Elmarknadshandboken 26B s. 152 säger att den summerade kvartsmätta månadsvolymen rapporteras separat ("mer om det i avsnitt 7.2"), men hanteringen togs bort (versionshistorik 23B s. 224) och produkterna utgick 2020 (Tidsserieprodukter 2026-09-28, Borttagna A434–A444). Be Ediel ta bort meningen.
- **Ämne/källa:** Separat delvolymserie i Handboken s. 152
- **Tillfälligt val tills svar finns:** Katalogen gäller (nyast och mest specifik): ingen separat delvolymserie byggs; det finns ingen aktiv produkt.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-577 (K-19) – ny i omgång 11
- **Fråga:** Rättelse: EU 2026/855 art. 12 gör 24-timmarskravet för steg 1.13–1.19 i leverantörsbytet tillämpligt från 2026-12-31, medan EIFS 2025:1 11 kap. 6 § och Elmarknadshandboken 26B s. 88 har kvar tredagarsregeln för Z04L/LK. Be Ei och Ediel ange när de svenska texterna ändras.
- **Ämne/källa:** 24 timmar (EU 2026/855) mot tre dagar (EIFS och Handboken)
- **Tillfälligt val tills svar finns:** EU-förordningen gäller från 2026-12-31 (nyast och har företräde): steg 1.13–1.19 i leverantörsbytet ska kunna slutföras inom 24 timmar.
- **Berörda fält (1 rader):** Z03L X
- **Svar:** 
