# Frågor att besvara – byggmatris v54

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

## 4. Fält och regler där källan saknas i underlaget

#### Källa som behövs: Branschbesked och ETG-protokoll (L-SK-04)

##### F-058
- **Fråga:** Z04L ska skickas inom 24 timmar enligt den branschnyhet som ETG-protokollet hänvisar till. Nyhetens övriga innehåll (ankare vid mottagen Z03L, 14-dagarsregeln, dygnsskifte) finns inte i underlaget och prövas separat.
- **Ämne/källa:** Branschbesked och ETG-protokoll (L-SK-04)
- **Tillfälligt val tills svar finns:** Manuellt läst (regeltext och luckhänvisning L27-02): själva nyheten finns inte i underlaget.
- **Berörda fält (1 rader):** Z03L 205
- **Svar:** 

##### F-059 – delvis besvarad
- **Fråga:** Återstår (källan anger inte): Att bekräftelsen i anmälningsspåret får lämnas till organiseraren i scenario 5–6.
- **Ämne/källa:** Branschbesked och ETG-protokoll (L-SK-04)
- **Tillfälligt val tills svar finns:** Att bekräftelsen i anmälningsspåret får lämnas till organiseraren i scenario 5–6.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-060 – delvis besvarad
- **Fråga:** Återstår (källan anger inte): ETG-aviseringen om stoppet i Svk:s Månadsvis tim finns inte i underlaget.
- **Ämne/källa:** Branschbesked och ETG-protokoll (L-SK-04)
- **Tillfälligt val tills svar finns:** ETG-aviseringen om stoppet i Svk:s Månadsvis tim finns inte i underlaget.
- **Berörda fält (1 rader):** PRODAT X
- **Svar:** 

##### F-061 – delvis besvarad
- **Fråga:** Återstår (källan anger inte): Frivillig ersättning för överskott regleras inte och måste prövas mot det enskilda avtalet.
- **Ämne/källa:** Branschbesked och ETG-protokoll (L-SK-04)
- **Tillfälligt val tills svar finns:** Frivillig ersättning för överskott regleras inte och måste prövas mot det enskilda avtalet.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-062 – delvis besvarad
- **Fråga:** Återstår (källan anger inte): ETG-protokollet 2026-09-24 saknas i underlaget. Att anvisningen kallades preliminär och att de förenklade avvisningsreglerna har samma oktoberstart kan inte styrkas.
- **Ämne/källa:** Branschbesked och ETG-protokoll (L-SK-04)
- **Tillfälligt val tills svar finns:** ETG-protokollet 2026-09-24 saknas i underlaget. Att anvisningen kallades preliminär och att de förenklade avvisningsreglerna har samma oktoberstart kan inte styrkas.
- **Berörda fält (1 rader):** UTILTS X
- **Svar:** 

#### Källa som behövs: Ei:s beslut och vägledningar (L-SK-08)

##### F-073 – delvis besvarad
- **Fråga:** Återstår (källan anger inte): Ei:s konsekvensutredning (2025-03-19), motivtexten och införandeseminariet finns inte i underlaget. Ediel-koden saknas (se F-019).
- **Ämne/källa:** Ei:s beslut och vägledningar (L-SK-08)
- **Tillfälligt val tills svar finns:** Ei:s konsekvensutredning (2025-03-19), motivtexten och införandeseminariet finns inte i underlaget. Ediel-koden saknas (se F-019).
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-074 – delvis besvarad
- **Fråga:** Återstår (källan anger inte): Ei:s vägledning om att ombudet är berättigad part, och avtalet om avgifter, finns inte i underlaget.
- **Ämne/källa:** Ei:s beslut och vägledningar (L-SK-08)
- **Tillfälligt val tills svar finns:** Ei:s vägledning om att ombudet är berättigad part, och avtalet om avgifter, finns inte i underlaget.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-075
- **Fråga:** Behåll Ei:s explicit grupperade vägledning i beslutsunderlaget. Nätmyndighetens FAQ är vägledning. Vid differentialutfall behövs ett kvalificerat tillämpningsbesked med förenlig lagtolkning innan uppgifterna görs till automatisk definitiv spärr. Håll förordningens anmälningsfält aktiva även under osäker klassning.
- **Ämne/källa:** Ei:s beslut och vägledningar (L-SK-08)
- **Tillfälligt val tills svar finns:** Ei:s webbsida ”energidelning frågor och svar”.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

#### Källa som behövs: Elsystemförordningen (L-SK-09)

##### F-077 – delvis besvarad
- **Fråga:** Återstår (källan anger inte): EU-direktivets krav (månadsvis kommunikation, kontaktpunkt) och hur det ersätts i Sverige. Direktivet finns inte i underlaget.
- **Ämne/källa:** Elsystemförordningen (L-SK-09)
- **Tillfälligt val tills svar finns:** EU-direktivets krav (månadsvis kommunikation, kontaktpunkt) och hur det ersätts i Sverige. Direktivet finns inte i underlaget.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

#### Källa som behövs: Processbeskrivningar (PK) (L-SK-05)

##### F-078 – delvis besvarad
- **Fråga:** Återstår (källan anger inte): Box PK43 4.3.6, ST-01–06 och utfallet M/K finns inte i underlaget.
- **Ämne/källa:** Processbeskrivningar (PK) (L-SK-05)
- **Tillfälligt val tills svar finns:** Box PK43 4.3.6, ST-01–06 och utfallet M/K finns inte i underlaget.
- **Berörda fält (1 rader):** PRODAT X
- **Svar:** 

#### Källa som behövs: Sveriges rapportmall till EU (L-SK-10)

##### F-102
- **Fråga:** Sverige rapporterar Ediel push och felmeddelande till berättigad part om sändning misslyckas. J60 säger No på frågan om slutkunden underrättas om just det sändningsfelet. Välj rätt UTILTS och kvittens i egen anvisning. Skilj detta från kundens tillståndsbesked.
- **Ämne/källa:** Sveriges rapportmall till EU (L-SK-10)
- **Berörda fält (1 rader):** UTILTS X
- **Svar:** 

##### F-109
- **Fråga:** Publicerat G9 är No. K9 beskriver att tillgången ska avslutas när avtalet upphör och att det sker via meddelande till nätet. Behåll den egna triggern i EU-förfarandet. Lägg ingen artificiell väntan eller kundbegäran före avsändandet.
- **Ämne/källa:** Sveriges rapportmall till EU (L-SK-10)
- **Tillfälligt val tills svar finns:** Sveriges rapportmall (celler G9/K9).
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

#### Källa som behövs: eSett/NBS-dokumentation (L-SK-02)

##### F-157
- **Fråga:** Nätavgift och uppmätt energi följer sina egna grunder. Ei beskriver bestående balansansvar för uttagspunkten. NBS-handboken beskriver ordinarie rapportering per aktör och mätserie.
- **Ämne/källa:** eSett/NBS-dokumentation (L-SK-02)
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-168
- **Fråga:** Tillämpligt scenario: V43-B08–B09; Exakt underlag: Utpekad svensk BSP-mottagarprofil och F311, avtalad S05-produkt och faktisk S04-2-version. För eSett REST återstår endpointens dokumenterade tomretur och registrerat aktörsomfång.; Flik i matrisen: Byggfacit S01 S05 och S06
- **Ämne/källa:** eSett/NBS-dokumentation (L-SK-02)
- **Tillfälligt val tills svar finns:** Svensk BSP-mottagarprofil, F311 för S05 och eSett REST.
- **Berörda fält (1 rader):** S05 311
- **Svar:** 

#### Källa som behövs: Äldre eller andra föreskrifter (L-SK-06)

##### F-188
- **Fråga:** Område Ursprung och miljöpåverkan Operativ tolkning och verifierbart utfall Versionera föregående års energimix och tillhörande miljöpåverkan per elleverantör. Svensk residualmix används enligt EIFS 2025:4 för tillämplig ursprungsmärkning. Utgåvan gäller sedan 1 februari 2026. Senast 1 juli varje år publiceras eller lämnas uppgifterna enligt reglerna för faktura och hänvisning.
- **Ämne/källa:** Äldre eller andra föreskrifter (L-SK-06)
- **Tillfälligt val tills svar finns:** Manuellt läst (regeltext); EIFS 2025:4 saknas i sfs/ och q/.
- **Berörda fält (1 rader):** PRODAT X
- **Svar:** 

##### F-189 – delvis besvarad
- **Fråga:** Återstår (källan anger inte): Fristen femte vardagen styrks inte.
- **Ämne/källa:** Äldre eller andra föreskrifter (L-SK-06)
- **Tillfälligt val tills svar finns:** Fristen femte vardagen styrks inte.
- **Berörda fält (1 rader):** S03 X
- **Svar:** 

#### Källa som behövs: Övrigt (L-SK-01)

##### F-192
- **Fråga:** Operativ regel Införd revision ersätter bara läsprojektionen, enligt SYS-30. Vid ändringsfaktura som omfattas av mervärdesskattelagen ska den faktiska ändringen och den särskilda, otvetydiga originalhänvisningen framgå. Skatteverkets normala exempel är originalets löpnummer. En intern främmande nyckel räcker inte som kundens hänvisning. Bind fakturan till utfärdande juridisk person, bokföring och 
- **Ämne/källa:** Övrigt (L-SK-01)
- **Tillfälligt val tills svar finns:** Mervärdesskattelagen (2023:200) och Skatteverkets vägledning om ändringsfaktura finns inte i underlaget; bokföringslagen finns.
- **Berörda fält (1 rader):** PRODAT X
- **Svar:** 

##### F-196 – delvis besvarad
- **Fråga:** Återstår (källan anger inte): Att Gridex ska registrera villkoren är ett designval utan källa.
- **Ämne/källa:** Övrigt (L-SK-01)
- **Tillfälligt val tills svar finns:** Att Gridex ska registrera villkoren är ett designval utan källa.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-197 – delvis besvarad
- **Fråga:** Återstår (källan anger inte): Om 20A behöll meningarna i kapitel 7 kan inte avgöras. 19B och 20A finns inte i underlaget.
- **Ämne/källa:** Övrigt (L-SK-01)
- **Tillfälligt val tills svar finns:** Om 20A behöll meningarna i kapitel 7 kan inte avgöras. 19B och 20A finns inte i underlaget.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-198 – delvis besvarad
- **Fråga:** Återstår (källan anger inte): Direktivtexten (art. 15a, art. 3.1 med 17 juli 2026) finns inte i underlaget.
- **Ämne/källa:** Övrigt (L-SK-01)
- **Tillfälligt val tills svar finns:** Direktivtexten (art. 15a, art. 3.1 med 17 juli 2026) finns inte i underlaget.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-199
- **Fråga:** Vägledningen avgränsar detta som otillräckligt beskrivet. Officiell metod, rapporterande roll, produkt, fält, tidsordning och rättelse behöver styrkas för just kompensationen.
- **Ämne/källa:** Övrigt (L-SK-01)
- **Tillfälligt val tills svar finns:** Kompensationsmetod mellan elhandlare/BRP vid energidelning.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-200 – delvis besvarad
- **Fråga:** Återstår (källan anger inte): Hantering när bindningen är obestämd, alltså att ärendet sparas utan affärseffekt och utan kvittens. Det är Gridex design utan källa.
- **Ämne/källa:** Övrigt (L-SK-01)
- **Tillfälligt val tills svar finns:** Hantering när bindningen är obestämd, alltså att ärendet sparas utan affärseffekt och utan kvittens. Det är Gridex design utan källa.
- **Berörda fält (1 rader):** S08 X
- **Svar:** 

##### F-201
- **Fråga:** Komposit. Skicka när någon komponent skickas.
- **Ämne/källa:** Övrigt (L-SK-01)
- **Berörda fält (1 rader):** UTILTS X
- **Svar:** 

##### F-203 – delvis besvarad
- **Fråga:** Återstår (källan anger inte): Belopp och giltighetsdatum (9,7 eller 1,8 kr, med flera) finns inte i författning eller H. De kräver nätföretagets egen daterade prislista.
- **Ämne/källa:** Övrigt (L-SK-01)
- **Tillfälligt val tills svar finns:** Belopp och giltighetsdatum (9,7 eller 1,8 kr, med flera) finns inte i författning eller H. De kräver nätföretagets egen daterade prislista.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-204 – delvis besvarad
- **Fråga:** Återstår (källan anger inte): Kraven på registreringsbevis, behörig firmatecknare och intresseanmälan vid ansökan. H s.190 nämner registreringsbevis bara vid överföring av Ediel-id.
- **Ämne/källa:** Övrigt (L-SK-01)
- **Tillfälligt val tills svar finns:** Kraven på registreringsbevis, behörig firmatecknare och intresseanmälan vid ansökan. H s.190 nämner registreringsbevis bara vid överföring av Ediel-id.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-563 – ny i omgång 11
- **Fråga:** Komposit. Skicka när någon komponent skickas.
- **Ämne/källa:** Övrigt (L-SK-01)
- **Berörda fält (1 rader):** UTILTS X
- **Svar:** 

##### F-564 – ny i omgång 11
- **Fråga:** Komposit. Skicka när någon komponent skickas.
- **Ämne/källa:** Övrigt (L-SK-01)
- **Berörda fält (1 rader):** APERAK X
- **Svar:** 

## 5. Delar av regler som bara delvis är styrkta

#### Delvis styrkt i: Branschbesked och ETG-protokoll

##### F-208 – delvis besvarad
- **Fråga:** Återstår efter svar: Svensk startpunkt (mottagen Z03L) och helghantering. Branschnyheten finns inte i underlaget.
- **Ämne/källa:** Branschbesked och ETG-protokoll – styrkt del: Att Z04L ska skickas inom 24 timmar och Ei:s roll.; 24 timmar räknas för steg 1.13–1.19, alltså från den nya leverantörens begäran till mätpunktsadministratören. Fristen ska kunna klaras vilken arbetsdag som hels
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z04L X
- **Svar:** 

#### Delvis styrkt i: EIFS 2025:1

##### F-210 – delvis besvarad
- **Fråga:** Återstår efter svar: Uttrycklig startpunkt för de tre vardagarna (L-Ei3). Närmaste stöd är att den räknas från när 30-minutersfristen löpt ut (EDI-avtalet 7.3/7.5). Det automatiska larmet är Gridex design.
- **Ämne/källa:** EIFS 2025:1 – styrkt del: 30-minutersfristen och Z02 inom 30 minuter.; Kvittens ska ske inom 30 minuter från att meddelandet kommit mottagaren tillhanda, alltså när filen nått mottagarens system. Avsändaren ska påtala saknad kvitte
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z01 X
- **Svar:** 

##### F-211 – delvis besvarad
- **Fråga:** Återstår efter svar: Profil per fakturaperiodsdel. Det är ett Gridex-val utan källa.
- **Ämne/källa:** EIFS 2025:1 – styrkt del: 40 kalenderdagar; Z06/Z10 efter Z04 med månad.; Ny S02 ska inte skickas i samband med Z04C. Efter en ny Z04LK kan S02 behöva skickas, beroende på hur datumet ändrats.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT X
- **Svar:** 

##### F-212 – delvis besvarad
- **Fråga:** Återstår efter svar: Att skattereduktionen upphör kräver inkomstskattelagen eller SFS 2025:539, som saknas.
- **Ämne/källa:** EIFS 2025:1 – styrkt del: Anmälningsplikten och kopplingen till skattereduktionen.; H 26B saknar text om skattereduktion. 25B lade in text om förändringar för mikroproduktion från 2026-01-01, och 26A strök mikroproduktionstexterna i 3.3.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z09D X
- **Svar:** 

##### F-213 – delvis besvarad
- **Fråga:** Återstår efter svar: Startpunkten för de tre vardagarna (L-Ei3). Att punktstatus versioneras är Gridex design.
- **Ämne/källa:** EIFS 2025:1 – styrkt del: Avveckling, historik kvar, Z06F med installationsstatus closed samma dag, kvittens inom 30 minuter.; Kvittensfristen (30 minuter) och kravet att uppmärksamma mottagaren inom tre vardagar är styrkta, som i F-210. När ett flerbostadshus går över till kollektivmät
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z06F X
- **Svar:** 

##### F-215
- **Fråga:** Saknar stöd: Övrigt är bevisbehov för provfall
- **Ämne/källa:** EIFS 2025:1 – styrkt del: Frister
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-221 – delvis besvarad
- **Fråga:** Återstår efter svar: Ändamål och raderingstid för Gridex ESCO-data efter att tillståndet upphört. Det kräver ett eget beslut.
- **Ämne/källa:** EIFS 2025:1 – styrkt del: Nätföretagets register och informationsobjekt C/K.; Ingen fast raderingstid finns. Tillståndet har en ”tidsstämpel för tillståndsgräns” som anger när den berättigade parten ska radera. GDPR kräver radering när än; Uppgifterna i nätföretagets register ska tas bort när de inte längre fyller något syfte för elanvändaren (allmänt råd: tolv månader kan vara rimligt). Den berät
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-224
- **Fråga:** Saknar stöd: Om skattereduktionen enligt 67 kap. IL fortfarande gäller.
- **Ämne/källa:** EIFS 2025:1 – styrkt del: Omgående anmälan vid mottagningsplikt.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-225 – delvis besvarad
- **Fråga:** Återstår efter svar: Startpunkten för de tre vardagarna. Larmregeln finns i T s. 11–12 och §7.7 (negativ CONTRL/APERAK larmas automatiskt), se F-222.
- **Ämne/källa:** EIFS 2025:1 – styrkt del: Separat inmatning/uttag, ≥1 MW till eSett, räkneverkskod 901, kvittens inom 30 minuter.; Fristen på 30 minuter räknas från att filen nått mottagarens system.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** UTILTS X
- **Svar:** 

##### F-226
- **Fråga:** Saknar stöd: Att Ei beskriver längre tid för vissa åtgärder och att handbokspraxis inte ger fyramånadersundantag kräver Ei:s FAQ, som saknas.
- **Ämne/källa:** EIFS 2025:1 – styrkt del: Skyldigheten till nästa rapporteringstillfälle.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** S02 X
- **Svar:** 

##### F-227 – delvis besvarad
- **Fråga:** Återstår efter svar: Svensk tillämpning för G6/H6, radering och lagring.
- **Ämne/källa:** EIFS 2025:1 – styrkt del: Stopp vid nästkommande dygnsskifte.; EU-objekten G och H har egna attribut för radering och för tillståndets livslängd (tidpunkt då tillståndet ska betraktas som utgånget eller återkallat).
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-232 – delvis besvarad
- **Fråga:** Återstår efter svar: Svensk tillämpning med löpande 24 timmar utan helgflytt, och gränsen för Z03L mottagen 2026-12-31. Det finns ingen svensk källa.
- **Ämne/källa:** EIFS 2025:1 – styrkt del: Tredagarsfristen i dag; EU-kravet på 24 timmar.; EU-kravet är 24 timmar för steg 1.13–1.19, som ska kunna genomföras vilken arbetsdag som helst från 2026-12-31.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z04L X
- **Svar:** 

##### F-233 – delvis besvarad
- **Fråga:** Återstår efter svar: Branschbeskedet om Z04L inom 24 timmar från 2027-01-01 finns inte i underlaget. Inget svenskt besked finns om helger eller om Z03L mottagen 2026-12-31.
- **Ämne/källa:** EIFS 2025:1 – styrkt del: Tredje dagen.; 24 timmar gäller stegen 1.13–1.19 (från den nya leverantörens begäran till registrering) och ska kunna klaras vilken arbetsdag som helst från 2026-12-31.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z04L X
- **Svar:** 

##### F-234 – delvis besvarad
- **Fråga:** Återstår efter svar: Branschbeskedet om Z04L inom 24 timmar från 2027-01-01, och provfallet 31 december.
- **Ämne/källa:** EIFS 2025:1 – styrkt del: Tredje dagen; SE2 tolv siffror för enskild firma och samordningsnummer; ingen avvisning på tio siffror.; Om EIFS-fristen ”tredje dagen” slutar på nyårsafton eller en helgdag får åtgärden vidtas nästa vardag. EU-kravet på 24 timmar (steg 1.13–1.19) gäller från 2026-
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT 223
- **Svar:** 

##### F-235
- **Fråga:** Saknar stöd: Innehållet i EIFS 2023:1 7 kap. 3–8 §§ (dag 12 och en vardag) finns inte i underlaget.
- **Ämne/källa:** EIFS 2025:1 – styrkt del: Äldre föreskrift gäller värden före 2025-06-01.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

#### Delvis styrkt i: EU 2026/855

##### F-265
- **Fråga:** Saknar stöd: Hur stegen 1.13–1.19 motsvarar svenska meddelanden
- **Ämne/källa:** EU 2026/855 – styrkt del: 24 h för steg 1.13–1.19
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z05L X
- **Svar:** 

##### F-267
- **Fråga:** Saknar stöd: Vilka tidpunkter som bevaras och att teknisk registrering inte raderas är Gridex designval.
- **Ämne/källa:** EU 2026/855 – styrkt del: Annullering bara före leveransstart; därefter nytt byte.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-268 – delvis besvarad
- **Fråga:** Återstår efter svar: Branschens besked om 24 timmar från 2027-01-01 (L27-02) saknar källa. Ingen svensk regel anger löpande 24 timmar eller behandlingen av Z03L som tas emot 2026-12-31.
- **Ämne/källa:** EU 2026/855 – styrkt del: Datumen 6 maj 2026, 31 december 2026 och 1 juli 2027.; 24 timmar gäller för steg 1.13–1.19, alltså från den nya leverantörens begäran till mätpunktsadministratören. Kravet ska kunna klaras vilken arbetsdag som helst
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-269 – delvis besvarad
- **Fråga:** Återstår efter svar: Svensk branschväg (Z04L inom 24 timmar från godkänd Z03L) och ett tillfälligt val om löpande 24 timmar. Det finns ingen källa.
- **Ämne/källa:** EU 2026/855 – styrkt del: EU-datum 31 december 2026 och 24 timmar för steg 1.13–1.19. APERAK 30 minuter: EIFS 2025:1 1 kap. 4 § s.2 "kvittera mottagna meddelanden inom 30 minuter".; EU-kravet är 24 timmar för steg 1.13–1.19, som ska kunna genomföras vilken arbetsdag som helst från 2026-12-31.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** APERAK X
- **Svar:** 

##### F-272 – delvis besvarad
- **Fråga:** Återstår efter svar: Branschnotisen om 24 timmar för Z04L saknas i underlaget.
- **Ämne/källa:** EU 2026/855 – styrkt del: Steg 1.13–1.19 och 2.1–2.12; Som F-233: 24 timmar för stegen 1.13–1.19, vilken arbetsdag som helst, från 2026-12-31.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z08H 210
- **Svar:** 

##### F-275 – delvis besvarad
- **Fråga:** Återstår efter svar: Nationell profil för delavvisning. Det är ett Gridex-val utan källa.
- **Ämne/källa:** EU 2026/855 – styrkt del: Upprepning per kund/punkt.; Den nya leverantören ska kontrollera identitet, identifiera avräkningspunkter, säkerställa balansansvar och ha kundens tillstånd. Förfarandet ska kunna upprepas
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

#### Delvis styrkt i: Elmarknadshandboken 26B

##### F-276
- **Fråga:** Saknar stöd: Påståenden om förarbetet och Lagrådets lydelse (prop. 2025/26:240) kan inte prövas; propositionen saknas.
- **Ämne/källa:** Elmarknadshandboken 26B – styrkt del: 14 dagar i lag och handbok.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z03L X
- **Svar:** 

##### F-278
- **Fråga:** Saknar stöd: Jämförelseordningen punktpopulation/giltighet/status/områdesrelation är Gridex.
- **Ämne/källa:** Elmarknadshandboken 26B – styrkt del: AI-begäran vid avvikande antal, nät först och sedan BRP, tvådagarsfristen.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT X
- **Svar:** 

##### F-280 – delvis besvarad
- **Fråga:** Återstår efter svar: Göteborg Energis fem arbetsdagar, HEM:s tio arbetsdagar och Ei:s bedömning saknar källa.
- **Ämne/källa:** Elmarknadshandboken 26B – styrkt del: Avtalskravet med varje berört nätföretag.; Avsändaren av Z13 förutsätts ha avtal med mottagaren. Saknas avtal avvisas meddelandet med ERC 40 och A903 110 (okänd eller ogiltig avsändare).
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT X
- **Svar:** 

##### F-281 – delvis besvarad
- **Fråga:** Återstår efter svar: Valet av registerägare. Det är ett Gridex-val utan källa.
- **Ämne/källa:** Elmarknadshandboken 26B – styrkt del: Cancellerad ärendereferens används inte för mätvärden (Z05C).; Cancelleringar (undertyp C, t.ex. Z03C, Z04C, Z05C) följs inte av mätvärden. Avslut (Z05) ska följas av mätvärden.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z03C X
- **Svar:** 

##### F-283 – delvis besvarad
- **Fråga:** Återstår efter svar: ”Snarast efter egen Z04” och provgrenarnas utfall har ingen källa (Gridex).
- **Ämne/källa:** Elmarknadshandboken 26B – styrkt del: Giltighetsdatum = egen leveransstart i de beskrivna grenarna.; När elhandelsföretaget tagit emot en Z04 ska även Z06 och Z10 som avser datum före leveransstart sändas till det framtida elhandelsföretaget, men utan avläsning
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z04D 216
- **Svar:** 

##### F-284
- **Fråga:** Saknar stöd: Registrering av kundskydd och hänvisningen till ST-13 är Gridex.
- **Ämne/källa:** Elmarknadshandboken 26B – styrkt del: Information, socialnämnd, val mellan frånkoppling och hävning, sex månader.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-287 – delvis besvarad
- **Fråga:** Återstår efter svar: Formatvalideringen (VS-X05) täcks inte av träffen, utan följer de allmänna APERAK-reglerna.
- **Ämne/källa:** Elmarknadshandboken 26B – styrkt del: Nätets rimlighetskontroll för punkt och gränspunkt.; Mottagaren kontrollerar vilka serier som saknas och om värden är kvalitetsmärkta eller orimliga. Avvikelser leder till kontakt med nätet inom 12 dagar, inte til
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-288 – delvis besvarad
- **Fråga:** Återstår efter svar: Att accept, anmälan, acceptans och leveransdag hålls isär är Gridex designval.
- **Ämne/källa:** Elmarknadshandboken 26B – styrkt del: Omedelbar anmälan, fastkraftsundantaget och 14 månader för Z03LK.; Anmälande elleverantör är den som ingått elleveransavtalet med elanvändaren. Ett ombud ändrar inte EDI-användarens ansvar och registreras därför inte som anmäla
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT X
- **Svar:** 

##### F-292 – delvis besvarad
- **Fråga:** Återstår efter svar: Behandlings- och bevakningsläge, kontaktbevis och tre separata tidpunkter (Gridex process).
- **Ämne/källa:** Elmarknadshandboken 26B – styrkt del: Positivt APERAK är bara första kontrollen; hinder meddelas inom tre dagar på annat sätt (s.89).; Sändaren ska följa upp att positivt APERAK kommer in. Kvittenshanteringen och den bakomliggande APERAK-kontrollen ska vara automatiserade.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT X
- **Svar:** 

##### F-293 – delvis besvarad
- **Fråga:** Återstår efter svar: Rättelsevägen när datumet har passerat. Teckenkodning och radslut för AI- och BI-filer.
- **Ämne/källa:** Elmarknadshandboken 26B – styrkt del: Rättelse med Z09G samma datum.; Z09 kan inte cancelleras. En felaktig Z09F rättas med Z09G med samma datum. Z09F/G får inte vara retroaktiva, så rättelse med samma datum går inte när datumet h
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z09F X
- **Svar:** 

##### F-294 – delvis besvarad
- **Fråga:** Återstår efter svar: ERC när två lika LI förekommer i samma meddelande eller transaktion, eller i separat LI mot frånträdande.
- **Ämne/källa:** Elmarknadshandboken 26B – styrkt del: Separat LI mot frånträdande; En ärendedubblett, där samma ärendereferens (226) mottagits tidigare, avvisas med ERC 40/A903 104.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z05L 226
- **Svar:** 

##### F-295 – delvis besvarad
- **Fråga:** Återstår efter svar: Jämförelsen med exemplets 211/205 finns inte i H. Att den faktiska sänddagen är ankare är Gridex tolkning.
- **Ämne/källa:** Elmarknadshandboken 26B – styrkt del: Sändning senast hävningsdagen.; Ett avtal kan aldrig hävas retroaktivt. En hävning kan skickas senast det datum den avser, så sänddagen jämförs med hävningsdatumet.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z08 X
- **Svar:** 

##### F-296 – delvis besvarad
- **Fråga:** Återstår efter svar: Krav på att dokumentera metoden. Det är ett Gridex-val.
- **Ämne/källa:** Elmarknadshandboken 26B – styrkt del: Tolv månadsvärden i S02 och fristen vid nyanslutning.; För en nyansluten månadsavräknad punkt beräknar nätföretaget de tolv kommande månaderna utifrån uppskattad årsförbrukning med en tillförlitlig metod, t.ex. en l
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** S02 520
- **Svar:** 

##### F-297 – delvis besvarad
- **Fråga:** Återstår efter svar: Kopplingen Z22/Z25 står inte i H eller Bilaga 4.
- **Ämne/källa:** Elmarknadshandboken 26B – styrkt del: Tre dagar efter Z03L, samtidigt med Z04L/Z04A, svar på Z08H inom tre dagar.; Vid hävning bär Z05L samma ärendereferens och samma slutdatum (211) som Z08H. Frister gäller som vid leverantörsbyte.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z05L X
- **Svar:** 

##### F-298 – delvis besvarad
- **Fråga:** Återstår efter svar: Skyddad handläggningsväg före sändning och bedömning per AI-riktning (Gridex design).
- **Ämne/källa:** Elmarknadshandboken 26B – styrkt del: Tre skyddsgrader; kund-id vid skyddad folkbokföring; sekretessmarkering använder ordinarie uppgifter.; Vid skyddad identitet bör nätets registrerade kundidentitet användas, annars födelsedatum. Uppgifter om skyddad folkbokföring bör vara behörighetsstyrda till et
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT X
- **Svar:** 

##### F-299
- **Fråga:** Saknar stöd: Att återtag av främmande ärende eller fel aktörspar inte får påverka annan leverans är Gridex skyddsregel.
- **Ämne/källa:** Elmarknadshandboken 26B – styrkt del: Z03C återtar eget ärende med samma 226.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z03C 202
- **Svar:** 

##### F-300 – delvis besvarad
- **Fråga:** Återstår efter svar: Beräkningsregel när uttaget är mindre än den tilldelade andelen och när andelen rättas.
- **Ämne/källa:** Elmarknadshandboken 26B – styrkt del: Z05L/Z04D-flödet vid avtalsslut och undantaget från mottagningsplikt vid energidelning.; Mätvärden och andelstal registreras i normaltid utan sommartid, så ingen dubblerad hösttimme uppstår. Avdrag för delad el görs per kvart.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z05L X
- **Svar:** 

##### F-303 – delvis besvarad
- **Fråga:** Återstår efter svar: Ett generellt villkor för när ny Z03 ska skickas. H ger bara ett exempel.
- **Ämne/källa:** Elmarknadshandboken 26B – styrkt del: Återtag av egen Z03 med Z03C och dess frist.; Efter återtag (Z03C) avbryts processen. En ny Z03 skickas med ny ärendereferens, t.ex. när startdatum ska ändras.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z03L X
- **Svar:** 

#### Delvis styrkt i: Elmarknadslagen

##### F-304
- **Fråga:** Saknar stöd: Detaljerat innehåll, kanal och post enligt EIFS 2024:6.
- **Ämne/källa:** Elmarknadslagen – styrkt del: 90–60-dagarsfönstret och grundinnehållet.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-305
- **Fråga:** Saknar stöd: Prop. s.266 och Ei:s tillämpningsstöd saknas i underlaget.
- **Ämne/källa:** Elmarknadslagen – styrkt del: Antalsvillkoret tillsammans med ett av de ekonomiska villkoren; "överstiger" utesluter exakt tröskel.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-306
- **Fråga:** Saknar stöd: Lagrådets/regeringens ställningstagande (propositionen saknas)
- **Ämne/källa:** Elmarknadslagen – styrkt del: Avtalsordning, omedelbar anmälan, skriftlig accept
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-308 – delvis besvarad
- **Fråga:** Återstår efter svar: Datumet för riksdagsbeslutet (15 juni) finns inte i underlaget.
- **Ämne/källa:** Elmarknadslagen – styrkt del: Ikraftträdande och upphävande; utfärdad 2026-06-18.; Elmarknadslagen utfärdades 2026-06-18 och publicerades 2026-06-24. Riksdagsbeslutet anges som rskr. 2025/26:386.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-309 – delvis besvarad
- **Fråga:** Återstår efter svar: Märkning av affärshändelsen och regeln om att ingen automatisk slutsats dras om utsett företag. Det är Gridex-design utan källa.
- **Ämne/källa:** Elmarknadslagen – styrkt del: Roller och art. 5.3-undantaget; 10 kap. 4 §.; Nätföretaget ska på elproducentens begäran rapportera till det företag producenten har utsett, och kanalen är Ediel. Rätt hänvisning är elmarknadslagen 10 kap. 
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-310 – delvis besvarad
- **Fråga:** Återstår efter svar: Innehållet i p. 3.10 om flytt utan byte återges inte.
- **Ämne/källa:** Elmarknadslagen – styrkt del: Sex veckor vid leverantörsbyte.; Slutfaktura ska lämnas inom sex veckor från avtalets upphörande, och därefter får ingen ytterligare fakturering ske. ELHANDEL 2025 K punkterna 3.3–3.10 är faktu
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-311 – delvis besvarad
- **Fråga:** Återstår efter svar: Dokumentationskravet har ingen källa.
- **Ämne/källa:** Elmarknadslagen – styrkt del: Skillnaden fastkraftsavtal/fastpris och undantaget från fakturering på uppmätt förbrukning.; När mätvärden saknas faktureras beräknade mängder, utom vid fastkraftsavtal. Preliminär fakturering ska baseras på anläggningens historiska förbrukning, alltså 
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT X
- **Svar:** 

##### F-312
- **Fråga:** Saknar stöd: Modelleringen som egen motpartshändelse är Gridex byggval.
- **Ämne/källa:** Elmarknadslagen – styrkt del: Skyldigheten enligt 10 kap. 4 §.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** E66 X
- **Svar:** 

##### F-313
- **Fråga:** Saknar stöd: Hantering av önskat datum som avviker från D−14.
- **Ämne/källa:** Elmarknadslagen – styrkt del: Övertagande senast 14 dagar efter anmälan.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

#### Delvis styrkt i: Elsystemförordningen

##### F-314
- **Fråga:** Saknar stöd: Ei:s föreskriftslista om oförändrad giltighet.
- **Ämne/källa:** Elsystemförordningen – styrkt del: 63 A och månadsrapportering; mottagare enligt 10 kap. 26 §.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-315
- **Fråga:** Saknar stöd: Prioritetsordning, flera inmatningspunkter, avrundning och omfördelning.
- **Ämne/källa:** Elsystemförordningen – styrkt del: Andel av inmatningen mot uttag samma kvart.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-316
- **Fråga:** Saknar stöd: Taket „högst upp till faktiskt uttag“
- **Ämne/källa:** Elsystemförordningen – styrkt del: Avdrag per kvart
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-317 – delvis besvarad
- **Fråga:** Återstår efter svar: Hur överskott hanteras när andelen är större än uttaget, och om avdraget påverkar energiskatt, nätavgift eller BRP.
- **Ämne/källa:** Elsystemförordningen – styrkt del: Avdrag per kvart; samma elområde (elmarknadslagen 14 kap. 3 §).; Elleverantören gör avdraget för delad el från elanvändarens totala uppmätta förbrukning vid debitering.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-318
- **Fråga:** Saknar stöd: Förarbetet finns inte i underlaget; ingen Ediel-fältplats för andelen.
- **Ämne/källa:** Elsystemförordningen – styrkt del: Basuppgifter och andelsavdrag.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-319 – delvis besvarad
- **Fråga:** Återstår efter svar: Fortsatt giltighet för EIFS-föreskrifterna (Ei:s register eller webb).
- **Ämne/källa:** Elsystemförordningen – styrkt del: Bemyndigandena byter författning 2027-01-01.; Beslut enligt den upphävda ellagen gäller fortfarande. Föreskrifter nämns inte uttryckligen.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-320 – delvis besvarad
- **Fråga:** Återstår efter svar: Hur saknad historik och jämförelsen presenteras vid inflyttning (Gridex design).
- **Ämne/källa:** Elsystemförordningen – styrkt del: Jämförelse med samma period föregående år och med normaliserad/riktmärkt elanvändare.; Historiken avser tiden från att det egna elleveransavtalet respektive elnätsavtalet började gälla, om den perioden är kortare. Föregående innehavares förbruknin
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT X
- **Svar:** 

##### F-322
- **Fråga:** Saknar stöd: 31 mars, 1 juli, cirkeldiagram, tre decimaler och g/kWh står i EIFS 2025:4 (H s.183 hänvisar dit), som saknas i underlaget.
- **Ämne/källa:** Elsystemförordningen – styrkt del: Skyldighet, föregående år, faktura, ursprungsgarantier/residualmix.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT X
- **Svar:** 

#### Delvis styrkt i: Generella tekniska regler 24.A

##### F-324 – delvis besvarad
- **Fråga:** Återstår efter svar: Uttrycklig regel för fallet då originalets 0026 är tomt.
- **Ämne/källa:** Generella tekniska regler 24.A – styrkt del: 0026 används i CONTRL-svar på PRODAT.; Application Reference (0026) i CONTRL ska ha samma värde som i det mottagna meddelandet. Det talar för att ett tomt värde speglas som tomt.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT X
- **Svar:** 

##### F-325
- **Fråga:** Saknar stöd: Motpartens igenkänning av äldre ID, svarsprofil och LI för ärende initierat före gränsen, samt utfall vid bilateral omsändning.
- **Ämne/källa:** Generella tekniska regler 24.A – styrkt del: Aktuell version, tvåveckorsövergång och versionsregel vid omsändning.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT X
- **Svar:** 

##### F-328
- **Fråga:** Saknar stöd: Eget tekniskt utfall per UNB är Gridex datamodell.
- **Ämne/källa:** Generella tekniska regler 24.A – styrkt del: CONTRL refererar mottaget UNB via 0020.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z03 X
- **Svar:** 

##### F-331 – delvis besvarad
- **Fråga:** Återstår efter svar: ERC och A903 i APERAK vid brott mot regeln.
- **Ämne/källa:** Generella tekniska regler 24.A – styrkt del: ISO 8859-1 för UNOC, styrtecken ger negativt CONTRL, rekommenderad konvertering av diakritik (6.1.1).; Å, Ä och Ö är förbjudna i alla identifierande fält (dokument-id, transaktions-id, anläggnings-id, serie-id, bud-id, nätområde, mätarnummer) och i subadresser. F; Å, ä och ö får inte användas i anläggnings-id, serie-id och mätarnummer. UNOC/ISO 8859-1 används. Brott mot regeln är ett anvisningsfel och prövas i APERAK, int
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-332
- **Fråga:** Saknar stöd: Signifikanta nollor i fast numeriskt format (UNB/S004) och decimaltolkning bygger på ISO 9735/UN R.1157, som saknas. Syntaxkontroll före normalisering är Gridex designval.
- **Ämne/källa:** Generella tekniska regler 24.A – styrkt del: Inledande nollor, avslutande blanktecken, NBSP och SHY.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** UNB X
- **Svar:** 

##### F-333 – delvis besvarad
- **Fråga:** Återstår efter svar: Företräde mellan T och CP-SVK v5 4.4.7 c. Operatörsgrinden är ett internt val.
- **Ämne/källa:** Generella tekniska regler 24.A – styrkt del: Kryptering, undantag kvittenser, klartext över TLS, larm.; PRODAT med kundinformation ska krypteras med S/MIME över Internet. Saknas mottagarcertifikat skickas meddelandet i klartext över TLS med automatiskt larm, men b
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT X
- **Svar:** 

##### F-334
- **Fråga:** Saknar stöd: Funktionsnamn och provmetod (preflightEdielMessageRow m.m.) är Gridex implementation.
- **Ämne/källa:** Generella tekniska regler 24.A – styrkt del: Kuvertets obligatoriska syntax (UNA, UNB/0020, 0031, UNZ/0036) enligt T §4.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** S03 X
- **Svar:** 

##### F-335
- **Fråga:** Saknar stöd: Att kontrollen görs som grind innan meddelandet blir sändbart är Gridex designval.
- **Ämne/källa:** Generella tekniska regler 24.A – styrkt del: Obligatoriska UNB-element, fältbredd och UNOC:3.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** UNB X
- **Svar:** 

##### F-336 – delvis besvarad
- **Fråga:** Återstår efter svar: Att AVTAL 2015/1169 och AVTAL/5686 motsvarar avtalen 2016 och 2026 kan inte bekräftas.
- **Ämne/källa:** Generella tekniska regler 24.A – styrkt del: REV4-FLOW-05 (separata ECP-endpoints/EIC-V per företrädd aktör), REV4-FLOW-07 (organisatör av energidelning, 14 kap. 9 §) och REV4-FLOW-08 (10 kap. 4 §).; Båda EDI-avtalsversionerna kräver Svk:s förhandsgodkännande av ombud, ett anmält och avgränsat ansvarsområde och att ombudet tecknar eget EDI-avtal. AVTAL/5686 
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z13 X
- **Svar:** 

##### F-337
- **Fråga:** Saknar stöd: Krav på eget legitimt LI och egen anläggningsidentitet är Gridex.
- **Ämne/källa:** Generella tekniska regler 24.A – styrkt del: Releasetecknet ? och dess hantering i UNA.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z09D 226
- **Svar:** 

##### F-339 – delvis besvarad
- **Fråga:** Återstår efter svar: Utfallet för UNOC:3 utan UNA. ISO 9735 Amd.1 finns inte i underlaget.
- **Ämne/källa:** Generella tekniska regler 24.A – styrkt del: UNA alltid, separatorer enligt UNA; UNA ska alltid skickas med Ediels fasta tecken (: + . ? blank '). CONTRL kontrollerar att separatorerna stämmer med UNA.; UNA ska alltid skickas. UNOC och syntaxversion 3 gäller för UTILTS och PRODAT. Ediel använder bara koderna 1 och 4 i 0083.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** CONTRL X
- **Svar:** 

#### Delvis styrkt i: PRODAT 26.A

##### F-343 – delvis besvarad
- **Fråga:** Återstår efter svar: UNSM D.97A (villkorat C106) finns inte i underlaget.
- **Ämne/källa:** PRODAT 26.A – styrkt del: 203 obligatoriskt; A255 återger originalets 1004.; I TGT behandlas PRODAT utan BGM/1004 som syntaxfel med negativ CONTRL och omsändning. Ingen APERAK skickas, så A255 uppstår inte.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT 203
- **Svar:** 

##### F-346
- **Fråga:** Saknar stöd: Teknisk syntax mot svenska fältvillkor och samma anläggning/lista i 209/233 är Gridex kontroll.
- **Ämne/källa:** PRODAT 26.A – styrkt del: 226 i RFF LI högst 35 tecken, 260 treställig, ett CAV per CCI.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z05C X
- **Svar:** 

##### F-347
- **Fråga:** Saknar stöd: Ursprungskvalificerat avkodat LI och escaping vid utskrift: Gridex implementering.
- **Ämne/källa:** PRODAT 26.A – styrkt del: 226 som i annullerat Z05L/LK; 211 R och 210 "-" i Z05 (s.17–18).
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z05C X
- **Svar:** 

##### F-348
- **Fråga:** Saknar stöd: GRIDEX: lagring av tillgänglighet och adressjämförelse per objekt.
- **Ämne/källa:** PRODAT 26.A – styrkt del: 229 vid tillgänglig adress, IV när adressen skiljer sig, 310 bara vid dödsfall.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z05L X
- **Svar:** 

##### F-349 – delvis besvarad
- **Fråga:** Återstår efter svar: Portalens faktiska godkännande och motpartsvägen i felgrenen. Det kräver driftbevis.
- **Ämne/källa:** PRODAT 26.A – styrkt del: 23-DGI-PRODAT för DGI-fallen och 23-DDQ-PRODAT i C364.; Tillstånds-id i TGT 9.1.1/9.2.1 har det fasta värdet TILLST74 och ska registreras i förväg. Tillståndet ska vara aktivt innan testet startar.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT 364
- **Svar:** 

##### F-350 – delvis besvarad
- **Fråga:** Återstår efter svar: UNB/NAD-kontroller utöver 311 anges inte.
- **Ämne/källa:** PRODAT 26.A – styrkt del: 23-DGI-PRODAT och energitjänsterollen.; På naturgasmarknaden används inte Z09D, Z09F, Z09G, Z13, Z14, Z15 och Z18. 311 för gas är 27-DDQ-PRODAT.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT 311
- **Svar:** 

##### F-351
- **Fråga:** Saknar stöd: Kravet på separat korrelerad motpartskörning för EU-tekniskt byte (VD01-113–119) och vad ett kvitto styrker är Gridex verifieringsval.
- **Ämne/källa:** PRODAT 26.A – styrkt del: 24-timmarsfönstret och automatisk avslutning (§2.12).
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z03L X
- **Svar:** 

##### F-353 – delvis besvarad
- **Fråga:** Återstår efter svar: 217=Z02 och 254=Z31 anges inte uttryckligen i §2.4.6.2.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Gas timmätt, månadsrapporterad och schablonavräknad (P 26.A r4 avsnitt 2.4.6.2): räkneverkskod 259=800, kapacitet 218=9, konstant 214=1 och produktkod 242=6113.; För en timmätt, månadsrapporterad gasanläggning gäller räkneverkskod 800, kapacitet 9, konstant 1 och produktkod (242) 6113. Frekvensen är M.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z04D 214
- **Svar:** 

##### F-354 – delvis besvarad
- **Fråga:** Återstår efter svar: Om ERC 42/A904 314 ska anges samtidigt.
- **Ämne/källa:** PRODAT 26.A – styrkt del: 27 vid sekvensfel; 34 när någon anläggning kan läsas.; Vid sekvensfel returneras negativt APERAK med kod 27, och hela meddelandet avvisas. Minst ett ERC-segment skickas per upptäckt fel.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z05C X
- **Svar:** 

##### F-355
- **Fråga:** Saknar stöd: GRIDEX: byggmatris, digest och bindningspunkter.
- **Ämne/källa:** PRODAT 26.A – styrkt del: 310 bara vid dödsfall.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z06E 310
- **Svar:** 

##### F-359
- **Fråga:** Saknar stöd: Bör kunna representeras fysiskt i rätt produktionsprofil är Gridex.
- **Ämne/källa:** PRODAT 26.A – styrkt del: 321/323 villkorade; inga i Z14N; N = Z96.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z14N 321
- **Svar:** 

##### F-361
- **Fråga:** Saknar stöd: Att FR/DO/BRP och 226/260/262 inte får lånas från annan källa är Gridex implementering.
- **Ämne/källa:** PRODAT 26.A – styrkt del: 89/9 och 260 med tre tecken.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z09D 207
- **Svar:** 

##### F-362 – delvis besvarad
- **Fråga:** Återstår efter svar: Felväg när den juridiska avsändaren inte kan styrkas, utöver detta. Det är ett Gridex-beslut.
- **Ämne/källa:** PRODAT 26.A – styrkt del: A207/NAD+FR och A208/NAD+DO med 160/SVK.; Avsändaren ska vara en godkänd aktör i Ediel-registret. Okänd eller ogiltig avsändare ger ERC 40 med A903 110.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT X
- **Svar:** 

##### F-364
- **Fråga:** Saknar stöd: Bindning av svar till egen fysisk källa är Gridex implementering.
- **Ämne/källa:** PRODAT 26.A – styrkt del: AB vid sändning och NA tolereras vid mottagning.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z05C X
- **Svar:** 

##### F-367 – delvis besvarad
- **Fråga:** Återstår efter svar: Ett wirevärde eller kodbesked från Svk.
- **Ämne/källa:** PRODAT 26.A – styrkt del: B71–B76 i fält 323 och det felaktiga exemplet CAV+A02 direkt under kodlistan.; Fält 323 har inget wirevärde för ”Giltigt tillstånd saknas” i P 26.A eller 27.A. Det finns bara B71–B76. Närmaste kod är A75 i fält 322, men den kopplas inte ut
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT 323
- **Svar:** 

##### F-368 – delvis besvarad
- **Fråga:** Återstår efter svar: Det uttryckliga wirevärdet för ”Giltigt tillstånd saknas”. Ingen källa anger mappningen.
- **Ämne/källa:** PRODAT 26.A – styrkt del: B71–B76 och undantaget för icke-fysisk person.; Fält 323 i Z13/Z14 har bara koderna B71–B76. A75 i fält 322 betyder ”ogiltigt eller saknas”.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z13 323
- **Svar:** 

##### F-369
- **Fråga:** Saknar stöd: Bindning av transportid och juridisk roll
- **Ämne/källa:** PRODAT 26.A – styrkt del: BGM Z05, avsändare/mottagare, version
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z05L X
- **Svar:** 

##### F-370
- **Fråga:** Saknar stöd: Att K/C eller annan kod inte får ersätta Z24 utan lagrad substitution och separata grenar Z22/Z23/Z25: Gridex provdesign.
- **Ämne/källa:** PRODAT 26.A – styrkt del: BGM Z05, riktning nät→tidigare elhandlare, Z24 i 223 för C, DDQ som underordnad roll för elhandlare (T s.28).
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z05C X
- **Svar:** 

##### F-371
- **Fråga:** Saknar stöd: Att ensamt 103 inte avgör utfallet, att man avvaktar ursprungsutfallet eller utreder: Gridex designval (L-V54-23).
- **Ämne/källa:** PRODAT 26.A – styrkt del: Betydelsen av 103.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT X
- **Svar:** 

##### F-372
- **Fråga:** Saknar stöd: GRIDEX: kontroller mot LIN-position och UNA/release-skydd.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Bruten LIN-sekvens ger global 27.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z06E 314
- **Svar:** 

##### F-373 – delvis besvarad
- **Fråga:** Återstår efter svar: Kompletterande ERC/A904 för de okvitterade anläggningarna.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Bruten LIN-sekvens ger kod 27 för hela meddelandet.; Ett avvisat objekt kan få flera ERC/FTX-par, och olika fel rapporteras i olika ERC/FTX. Minst ett fel per avvisad anläggning, i valfri ordning. Kod 34 används n
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z09FG 314
- **Svar:** 

##### F-374
- **Fråga:** Saknar stöd: Prövning av två SG8 var för sig och bindning till RFF LI/Z07 är Gridex.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Bruten sekvens ger 27; register (C829) bara i Z04/Z06/Z10.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z13 258
- **Svar:** 

##### F-383 – delvis besvarad
- **Fråga:** Återstår efter svar: A903-kod för fel mottagare (se F-027).
- **Ämne/källa:** PRODAT 26.A – styrkt del: ERC 40 med FTX 102 vid oläsbart huvud; avvikande BGM/1225 ger kontakt men inget negativt CONTRL.; Fel mottagare ger negativt APERAK (applikationsfel). A255 är alltid BGM/1004 från det mottagna PRODAT, så någon ersättningsreferens finns inte.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT X
- **Svar:** 

##### F-385
- **Fråga:** Saknar stöd: PROV: att E2SE6A tar emot båda ordningarna och E2SE7A avvisar paren är lokala provresultat.
- **Ämne/källa:** PRODAT 26.A – styrkt del: ERC, FTX och RFF i samma SG3; A209 via RFF+Z07 och A226 via RFF+LI.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT X
- **Svar:** 

##### F-386 – delvis besvarad
- **Fråga:** Återstår efter svar: Skyddad beslutskedja vid objektsfel. Det är Gridex-implementering.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Egen 314, 209 och 211 per LIN i Z05; 258 används inte i Z05 (inga senare register, jfr s.16 "se Bilaga 2").; När bara en anläggning i ett PRODAT är fel avvisas den anläggningen, och korrekta syskon godkänns (ERC 100 OK i samma APERAK). Hela meddelandet avvisas inte.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z05L X
- **Svar:** 

##### F-387 – delvis besvarad
- **Fråga:** Återstår efter svar: Kod för okänt element, saknad komponent eller dubblett.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Ett CAV per kvalificerad SG14.; Extra X- eller D-fält vars villkor inte är uppfyllt får inte ge negativt APERAK. Element som varken finns i UN/EDIFACT eller i anvisningarna ska avvisas.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z04L X
- **Svar:** 

##### F-388 – delvis besvarad
- **Fråga:** Återstår efter svar: Att historik inte skrivs om saknar källa (Gridex).
- **Ämne/källa:** PRODAT 26.A – styrkt del: F210 villkorat obligatoriskt i Z06 före leveransstart.; Ett framtida elhandelsföretag får Z06F med giltighetsdatum för sin egen leveransstart, uppdaterad installationsstatus och ingen avläsning, när händelsen avser t
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z06E 209
- **Svar:** 

##### F-392
- **Fråga:** Saknar stöd: Riktad positiv och negativ kontroll är Gridex provval.
- **Ämne/källa:** PRODAT 26.A – styrkt del: F222 R i Z06 som CCI Z12 och CAV/7110.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z06E 222
- **Svar:** 

##### F-394 – delvis besvarad
- **Fråga:** Återstår efter svar: Om en separat ERC/A904-rad krävs. TGT 5.4.1 visar ERC 41 följt av FTX 210 "och/eller" 211, och det är oklart om det betyder en ERC per fel.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Felaktig LIN-sekvens ger helavvisning med kod 27.; C829 (flera register) används bara i Z04, Z06 och Z10 och alltså inte i Z09.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z09D 314
- **Svar:** 

##### F-395 – delvis besvarad
- **Fråga:** Återstår efter svar: Källan för aktuellt balansansvar (t.ex. eSett) anges inte.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Format för 260 och kodlisteansvarig 9/89 för 209.; Fält 262 och avsändare/mottagare ska vara giltiga Ediel-id enligt Ediel-registret i Edielportalen, alltså en extern källa. Svk tilldelar Ediel-id.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z09FG 207
- **Svar:** 

##### F-396 – delvis besvarad
- **Fråga:** Återstår efter svar: Kontroll av produktionsmätning och nätets eget LI. Det är Gridex-val.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Fält 319 obligatoriskt i Z04D.; Vid mottagning ska anläggningen (319) finnas i mottagarens system, och balansansvarig (262) ska vara ett giltigt Ediel-id.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT 319
- **Svar:** 

##### F-397 – delvis besvarad
- **Fråga:** Återstår efter svar: Övergång för pågående S17-ärenden 2027.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Fältregler för 217/508/222/506/513 i Z13/Z14 enligt P 26.A.; S19 används i Z13, Z14, Z15 och Z18 vid energidelning, och E2SE7A gäller från 2027-04-01. Generellt kan den föregående anvisningen tas emot i två veckor, och vi
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z13 217
- **Svar:** 

##### F-398
- **Fråga:** Saknar stöd: Full fysisk råkontroll efter generisk byggväg är Gridex kontrollval.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Fältstatus R för Z04 gäller även Z04C.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z04C X
- **Svar:** 

##### F-399
- **Fråga:** Saknar stöd: Att fysisk felbevisning bevaras även om A905 inte ryms är Gridex byggval.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Fältstatus för 211/212 och datumformatkontroll.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z04L X
- **Svar:** 

##### F-400
- **Fråga:** Saknar stöd: GRIDEX: fysisk korrelation, eget LIN och skyddad bindning.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Första registret bär gemensamma fält; senare register egna uppgifter.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z04L X
- **Svar:** 

##### F-401
- **Fråga:** Saknar stöd: PROV: faktisk portalacceptans i TGT 8/9 och AGT.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Förväntat värde 23-DGI-PRODAT för DGI-flödet åt båda håll.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT 364
- **Svar:** 

##### F-405
- **Fråga:** Saknar stöd: Regeln att framtida version aldrig väljs enbart på indata och att saknad och felaktig uppgift ger olika felutfall är Gridex designval.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Kapitel 2.2 går före motstridig kontroll i bilaga 4. P s.91: om villkoren i bilaga 4 inte är uppfyllda avvisas anläggningen.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT X
- **Svar:** 

##### F-406 – delvis besvarad
- **Fråga:** Återstår efter svar: ERC per felgren (fel händelse, för tidig anvisning, fel aktör). Ramar för version och sändtid (L-V54-14).
- **Ämne/källa:** PRODAT 26.A – styrkt del: Kontroll av eget område och A209/A226-referenser i APERAK.; För Z04A ger Bilaga 4 bara kontrollen av fält 260 (anvisad leverantör eller sistahandsleverantör i området), som täcker grenen fel aktör.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z04A 260
- **Svar:** 

##### F-407 – delvis besvarad
- **Fråga:** Återstår efter svar: Lagret för testflagga och kvittensbegäran samt policyn för verklig sändning (Gridex design).
- **Ämne/källa:** PRODAT 26.A – styrkt del: Kuvertkoder för el och gas.; Testindikatorn 0035=1 anges bara för testmeddelanden och utelämnas annars. CONTRL ska alltid begäras (0031=1). APERAK-svaret bör spegla testflaggan. TGT och AGT
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z01 X
- **Svar:** 

##### F-408 – delvis besvarad
- **Fråga:** Återstår efter svar: Portalens godkännande, motpartsvägen i felgrenen och matchningen mellan 327 och rapportstopp. Det är driftfrågor.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Källfastställda delar: 23-DGI-PRODAT, värdet i APERAK vid fel 311, UTC+01.; I Z15V-testdata är fält 327 (Tjänsten/rapporteringen upphör) dagens datum och fält 326 den första i föregående månad.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT 364
- **Svar:** 

##### F-409
- **Fråga:** Saknar stöd: GRIDEX: separat matchning mot tidigare original.
- **Ämne/källa:** PRODAT 26.A – styrkt del: L motsvarar Z22 och LK Z23.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z01 223
- **Svar:** 

##### F-411 – delvis besvarad
- **Fråga:** Återstår efter svar: Uttrycklig regel för fallet när NAD+MR är en korrekt identitet för en annan aktör.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Negativt APERAK vid fel mottagare/subadress och negativt CONTRL om ingen applikation nås.; Fel mottagare ger negativt APERAK, inte CONTRL, så länge meddelandet når en applikation. APERAK ligger på en annan nivå än CONTRL, så ett positivt CONTRL hindra
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** APERAK X
- **Svar:** 

##### F-414 – delvis besvarad
- **Fråga:** Återstår efter svar: UCI-korrelation över flera försök (Gridex process SF-04).
- **Ämne/källa:** PRODAT 26.A – styrkt del: Omsändning efter negativt CONTRL och ny BGM efter negativt APERAK.; Bara en kvittens per meddelande, och motsägande kvittenser är förbjudna. Saknas kvittens ska meddelandet sändas om. Negativt CONTRL och APERAK larmas automatisk
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** CONTRL X
- **Svar:** 

##### F-415 – delvis besvarad
- **Fråga:** Återstår efter svar: Triage vid konflikt mellan flagga och väg. Det är Gridex-val.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Portalen utan flagga; 91100/PRODAT; bilateral överenskommelse.; Testsystemet använder 91109 som balansansvarig om testdata inte anger något annat.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** UNB X
- **Svar:** 

##### F-420
- **Fråga:** Saknar stöd: GRIDEX: visning av separata fält.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Riktningar, Z24 och positiv APERAK på Z03C före Z04L/LK.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z03 X
- **Svar:** 

##### F-421 – delvis besvarad
- **Fråga:** Återstår efter svar: Kontrollen ”dubblerad 223 är ej entydig” och egen LI för Z14N saknar källa.
- **Ämne/källa:** PRODAT 26.A – styrkt del: S17 i Z13/Z14/Z15/Z18, S18 aldrig i Z18, Z96 för Z14N.; Z14N har transaktionstyp Z96, status A13 (withdrawn) vid aktivt nekande och A76 (timed out) efter 21 dagar, och samma ärendereferens som Z13V.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z13 223
- **Svar:** 

##### F-422
- **Fråga:** Saknar stöd: Krav på unik skickad bytebunden egen originalkälla och skyddad bindning: Gridex implementering.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Samma nätområde och ärendereferens som i avsänt Z03.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z04L X
- **Svar:** 

##### F-424
- **Fråga:** Saknar stöd: GRIDEX: att fysisk form, process och LIN väljer regel.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Syntax kontrolleras före affärsregler.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z06F X
- **Svar:** 

##### F-425
- **Fråga:** Saknar stöd: Profilval och förbudet mot prospektiv ACK är Gridex.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Sändaren begär APERAK (AB); inkommande NA godtas.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z04L X
- **Svar:** 

##### F-426
- **Fråga:** Saknar stöd: Exakt en fysisk 223 per SG14 är Gridex parserkrav. Bilateralkravet står i P, inte H.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Tillåtna 223-koder per huvudtyp; bilateral grund för Z23 i Z08.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z03 X
- **Svar:** 

##### F-427
- **Fråga:** Saknar stöd: Kontroll mot historisk fysisk källa och lokal App-ordning: Gridex implementering.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Tre tecken för 260.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z05LK X
- **Svar:** 

##### F-428 – delvis besvarad
- **Fråga:** Återstår efter svar: Skillnaden mellan lagliga och tekniska parter.
- **Ämne/källa:** PRODAT 26.A – styrkt del: V/S17, VH/S18, N/Z96, 23-DGI-PRODAT.; Z13, Z14, Z15 och Z18 används inte på naturgasmarknaden.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z13V 311
- **Svar:** 

##### F-429 – delvis besvarad
- **Fråga:** Återstår efter svar: BGM-partition och kvittensregler för lokal APP-diagnos (Gridex).
- **Ämne/källa:** PRODAT 26.A – styrkt del: Versionskod och AB/NA.; Versionskoden är E2SE6A från 2026-04-01 och E2SE7A från 2027-04-01. T r7 löser därmed konflikten med E2SE5A på s.122.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** APERAK X
- **Svar:** 

##### F-431
- **Fråga:** Saknar stöd: Valet "enligt oberoende historik för egen elmätare" och provgrenarna: Gridex implementering.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Villkorlig obligatorisk 242 och 254 i Z10.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z10M 242
- **Svar:** 

##### F-433 – delvis besvarad
- **Fråga:** Återstår efter svar: Bindning via nätägare och leverantör, och att ingen ERC ges (Gridex).
- **Ämne/källa:** PRODAT 26.A – styrkt del: Z04 binds till rätt Z03 via ärendereferens.; Z04L/LK binds till sänd Z03 via ärendereferens (226), anläggnings-id (209) och områdes-id (260). Elhandelsföretaget kontrollerar att uppgifterna stämmer med sän
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z03L 202
- **Svar:** 

##### F-434 – delvis besvarad
- **Fråga:** Återstår efter svar: Utfallet vid avvikelse och den bytesbundna normalvägen. Det är Gridex-implementering.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Z04L/LK ska ha samma nätområde som avsänd Z03.; Elhandelsföretaget ska kontrollera mottagen Z04L/LK mot uppgifterna i den Z03L/LK som skickats.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z04LK X
- **Svar:** 

##### F-435
- **Fråga:** Saknar stöd: Bindning av godkännande och kvittens till bilateral grund: Gridex implementering.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Z08LK bara efter bilateral överenskommelse; H 22A tog bort Z08LK ur tabellen.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z08 X
- **Svar:** 

##### F-436
- **Fråga:** Saknar stöd: Egen kontroll av faktisk utgående underrättelse är Gridex.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Z09 från leverantör till nät, Z27, DTM+157/203, AB.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z09B 202
- **Svar:** 

##### F-437
- **Fråga:** Saknar stöd: Skyddad source-, avsikts-, byte- och transportknytning är Gridex.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Z09E med E34 och Z41 vid dödsfall.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z09E X
- **Svar:** 

##### F-439 – delvis besvarad
- **Fråga:** Återstår efter svar: Överlåtarens godkännande på Mina sidor. Ei-vägledningen saknas, och H nämner bara elanvändaren.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Z13 i energitjänsterollen.; Efter Z13 informerar den berättigade parten elanvändaren, som signerar och godkänner på nätföretagets Mina sidor inom 21 dagar. Bara godkända anläggningar bekrä
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z13 X
- **Svar:** 

##### F-441 – delvis besvarad
- **Fråga:** Återstår efter svar: Överlåtarens godkännande och vägledningens tolkning av Z09D (vägledningen s. 4 saknas).
- **Ämne/källa:** PRODAT 26.A – styrkt del: Z13 med ANJ från behörig energitjänstpart.; Elanvändaren godkänner Z13 genom att logga in på nätets Mina sidor inom 21 dagar.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z09D X
- **Svar:** 

##### F-442
- **Fråga:** Saknar stöd: Felkoden för en mottagen gas-Z13 anges inte; A903 100 ("Meddelandetyp/funktion är inte implementerad", s.94) är närmast men inte uttryckligen kopplad. Gridex val.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Z13/Z14 används inte i gas.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z13 202
- **Svar:** 

##### F-443 – delvis besvarad
- **Fråga:** Återstår efter svar: Svk-besked om A75 är sakligt tillåten i Z15C (återtaget avslut).
- **Ämne/källa:** PRODAT 26.A – styrkt del: Z15C-exemplet bär A74.; A75 är en giltig kod i fält 322 för Z15, och ingen källa föreskriver avvisning av A75 i Z15C. Byggregel: avvisa inte på kodgrund.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z15C X
- **Svar:** 

##### F-444
- **Fråga:** Saknar stöd: Stärk SG14-kardinalitet och "aktoriskt kvalificerat nätområde" är Gridex byggval.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Z22, 226 i RFF+LI med 1156/4000 X och 260 som treställig kod.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z05L X
- **Svar:** 

##### F-445
- **Fråga:** Saknar stöd: Att två CAV för samma 223 inte ger entydig typ och kvalificering per uppdelad LIN: Gridex implementering.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Z24 anger undertyp C.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z03C X
- **Svar:** 

##### F-446
- **Fråga:** Saknar stöd: Om blandad sändning (H och LK i samma meddelande) är tillåten.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Z25 och bilateralt Z23 som 223-koder i Z08.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z08 X
- **Svar:** 

#### Delvis styrkt i: PRODAT 27.A

##### F-449
- **Fråga:** Saknar stöd: Uppgiften om full D.97A (SG16-RFF/DTM); UNECE D.97A saknas i underlaget
- **Ämne/källa:** PRODAT 27.A – styrkt del: 210/212 i SG8/DTM
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z04L X
- **Svar:** 

##### F-450
- **Fråga:** Saknar stöd: Typad F/G-basis och källkrav (Gridex)
- **Ämne/källa:** PRODAT 27.A – styrkt del: 216 obligatoriskt; release-tecken
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z09FG X
- **Svar:** 

##### F-451
- **Fråga:** Saknar stöd: Klassificering per ägt objekt vid blandning (Gridex)
- **Ämne/källa:** PRODAT 27.A – styrkt del: 223, 211, 226 obligatoriska
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z05C X
- **Svar:** 

##### F-452
- **Fråga:** Saknar stöd: Ägarskap för 209/226/261/262 (Gridex)
- **Ämne/källa:** PRODAT 27.A – styrkt del: 226 och ANJ
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z03 X
- **Svar:** 

##### F-453 – delvis besvarad
- **Fråga:** Återstår efter svar: REV4-P-14, alltså spärren mot negativt APERAK, är Gridex design och avviker från anvisningens väg.
- **Ämne/källa:** PRODAT 27.A – styrkt del: A208-vägen och format.; När avsändaren inte kan styrkas som godkänd aktör ger anvisningen negativt APERAK med ERC 40 och A903 110 (okänd eller ogiltig avsändare). Anvisningen anger ing
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT X
- **Svar:** 

##### F-454
- **Fråga:** Saknar stöd: Utredning när profilerat svar saknar A255, förbudet mot påhittad A255 och ombudsrutt i UNB/TLS är Gridex tolkning
- **Ämne/källa:** PRODAT 27.A – styrkt del: A255 R och A207/A208 med Ediel-id och landskod
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT X
- **Svar:** 

##### F-455 – delvis besvarad
- **Fråga:** Återstår efter svar: Spegling av UNB och NAD. Ingen källa anger den.
- **Ämne/källa:** PRODAT 27.A – styrkt del: ACW och A255; Partiell kvittens per anläggning eller transaktion är tillåten, även som flera APERAK på ett PRODAT. Ett APERAK får inte svara på flera PRODAT.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z01 X
- **Svar:** 

##### F-456 – delvis besvarad
- **Fråga:** Återstår efter svar: Positivt helhetsbesked och versionsbunden ACW- eller objektgruppskontroll definieras inte.
- **Ämne/källa:** PRODAT 27.A – styrkt del: APERAK för 27.A el har E2SE7A; RFF+Z07/LI enligt §3.5; kod 27 = hela meddelandet avvisas.; Kod 27 betyder att hela meddelandet avvisas. Kod 34 ska alltid användas om minst en anläggning kan läsas in.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT X
- **Svar:** 

##### F-457 – delvis besvarad
- **Fråga:** Återstår efter svar: Uttrycklig regel om att Z15C ska bevara originalets DTM+693 oförändrat.
- **Ämne/källa:** PRODAT 27.A – styrkt del: DTM+164 bär fält 327 (Tjänsten/rapporteringen upphör) med format 203.; DTM+164 i Z15C; Alla tider ska anges i normaltid. Z15C-exemplet i 27.A gäller ett annat tillstånd (P015855) än Z15-exemplet (P015673), så 0800 och 0700 motsäger inte varandra d
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z15C X
- **Svar:** 

##### F-458 – delvis besvarad
- **Fråga:** Återstår efter svar: Hur motparten känner igen äldre id och vilket LI som gäller för ärenden som påbörjats före gränsen.
- **Ämne/källa:** PRODAT 27.A – styrkt del: E2SE7A och tvåveckorsövergången.; Under två veckor efter att en ny anvisning börjar gälla ska aktörer kunna hantera närmast föregående anvisning. Vid omsändning gäller den version som gäller när
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT 312
- **Svar:** 

##### F-459 – delvis besvarad
- **Fråga:** Återstår efter svar: ERC/A903-kod för avvisning när överenskommelse saknas.
- **Ämne/källa:** PRODAT 27.A – styrkt del: E34 kräver bilateral överenskommelse; Z09E eller Z06E för annat än dödsfall eller konkurs kräver bilateral överenskommelse per aktör. Utan överenskommelse avvisas meddelandet med negativt APERAK.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z06E 207
- **Svar:** 

##### F-461 – delvis besvarad
- **Fråga:** Återstår efter svar: Hantering av pågående S17-ärenden (L27-03). Ingen källa anger den, se F-017.
- **Ämne/källa:** PRODAT 27.A – styrkt del: Energidelning från 1 jan i E2SE6A med S17 och 15 min; S18 används ej; S19 i 27.A från 1 april.; Från 27.A (2027-04-01) används S19, och S17/S18 används inte. Enligt den allmänna övergångsregeln ska föregående version kunna tas emot i två veckor.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-462 – delvis besvarad
- **Fråga:** Återstår efter svar: Att R-fält bara gäller när överordnad NAD används är styrkt för 26.A men inte kontrollerat i 27.A.
- **Ämne/källa:** PRODAT 27.A – styrkt del: Fältstatus; Z14N bär bara LIN, transaktionstyp (Z96), status (A13 eller A76) och ärendereferens (LI), inga positiva fält. Bland annat 209, 302, 321, 325 och elanvändare ski
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z13 209
- **Svar:** 

##### F-464
- **Fråga:** Saknar stöd: Vilken ERC/A903-kod som ska användas för blandad överföring
- **Ämne/källa:** PRODAT 27.A – styrkt del: Förbudet mot blandning
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT X
- **Svar:** 

##### F-465
- **Fråga:** Saknar stöd: Kontroll av eget LI (Gridex)
- **Ämne/källa:** PRODAT 27.A – styrkt del: Kodlista 9/89
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z09B 209
- **Svar:** 

##### F-468 – delvis besvarad
- **Fråga:** Återstår efter svar: Det egna 2020-beskedet om övergången till L639/Z06F saknas.
- **Ämne/källa:** PRODAT 27.A – styrkt del: L403 ogiltig från 2020-01-01; avvisning senast 2020-04-01.; L403 är ogiltig från 2020-01-01. L917 omfattar all schablonavräknad förbrukning, och kombinationen L917 + Z02 ska inte ge negativt APERAK. L639Q avser vanlig kv
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT X
- **Svar:** 

##### F-469
- **Fråga:** Saknar stöd: Att Z0xC återger samma LI och bevarar eget ANJ (Gridex korrelation)
- **Ämne/källa:** PRODAT 27.A – styrkt del: RFF+ANJ och release-tecken
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z03 X
- **Svar:** 

##### F-470 – delvis besvarad
- **Fråga:** Återstår efter svar: Edielnytt 2026-10-01 om ändringstest för energidelning finns inte i underlaget.
- **Ämne/källa:** PRODAT 27.A – styrkt del: Revisionsuppgifterna om fält 513, Z06E efter Z09E och ny transaktionstyp S19 (27.A.0/27.A.1, s.8).; Sistahandsrollen (elmarknadslagen 11 kap. 26–33 §§) träder i kraft 2027-07-01. Vid testets start ska normalt den gällande godkännandeversionen väljas.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT 513
- **Svar:** 

##### F-471
- **Fråga:** Saknar stöd: Att en etikett i renderinput inte ger aktivering och knytning till nationell policy: Gridex.
- **Ämne/källa:** PRODAT 27.A – styrkt del: S19 i 27.A.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-473 – delvis besvarad
- **Fråga:** Återstår efter svar: ERC/A903 och tidsgräns för avvisningen. Rollprövningen är Gridex design.
- **Ämne/källa:** PRODAT 27.A – styrkt del: Status R i Z04 (s.22), väg SG16/RFF+Z05/1154 "Nätområdesid, 3ställig nätområdeskod, fält 260" (s.79) och villkoret giltigt område för anvisad/sistahandsleverant; Ett Z04A som gäller sistahandsleverantör bör avvisas om förutsättningarna inte är uppfyllda. Fält 260 prövas mot området där leverantören är sistahandsleverantö
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT 260
- **Svar:** 

##### F-474
- **Fråga:** Saknar stöd: Att samtliga Z05L/Z05LK-fält består jämfördes inte tabell för tabell.
- **Ämne/källa:** PRODAT 27.A – styrkt del: UNH/312 byter värde till E2SE7A; segmentet är i övrigt lika.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z05L 312
- **Svar:** 

##### F-475 – delvis besvarad
- **Fråga:** Återstår efter svar: Om regeln gäller ett återtaget Z18 och vilken prövning som krävs innan rapporteringen återupptas.
- **Ämne/källa:** PRODAT 27.A – styrkt del: Z15C är kancellering av ett Z15; Nätet skickar Z15C till den berättigade parten för att meddela att rapporteringen fortsätter trots skickad Z15V/VH, t.ex. vid ångrat avslut eller felaktig utfly
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z15C X
- **Svar:** 

##### F-477
- **Fråga:** Saknar stöd: Jämförelse av avkodat värde (Gridex)
- **Ämne/källa:** PRODAT 27.A – styrkt del: Ärendereferens och escape-tecken
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z04L X
- **Svar:** 

#### Delvis styrkt i: Svenska kraftnäts avtal och villkor

##### F-478 – delvis besvarad
- **Fråga:** Återstår efter svar: RFC 5652/5280 (SignerInfo, thisUpdate/nextUpdate) finns inte i underlaget.
- **Ämne/källa:** Svenska kraftnäts avtal och villkor – styrkt del: EnvelopedData utan krav på signatur; CRL-periodicitet.; Den förlitande parten ska kontrollera spärrlistans giltighetstid och signaturkedja. CRL följer X.509 version 2.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

#### Delvis styrkt i: UTILTS 25-A-5

##### F-482 – delvis besvarad
- **Fråga:** Återstår efter svar: Bindning av skyddat underlag. Det är Gridex-val.
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: 313 är obligatoriskt; AB betyder begärd APERAK.; Utgående UTILTS (även E66) ska alltid ha AB i 4343. Mottaget NA får inte avvisas.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** UTILTS X
- **Svar:** 

##### F-487 – delvis besvarad
- **Fråga:** Återstår efter svar: Startdatum för revision 4 och själva dokumentet finns inte i underlaget.
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: Att revision 4 (daterad 2026-03-31) närmast föregick r5.; 25-A-5 gäller från 2026-10-01 och ersätter 25-A-4, som i den svenska anvisningen är daterad 2026-03-31.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** UTILTS 312
- **Svar:** 

##### F-491
- **Fråga:** Saknar stöd: D.04A-syntaxutfall för DOC++id och DOC+::260+id är lokala prov; hantering vid helt saknad BPI är öppen.
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: DOC villkorat av uppgift i original; ACW utelämnas vid huvudfel; eget RFF+DM.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** UTILTS X
- **Svar:** 

##### F-495 – delvis besvarad
- **Fråga:** Återstår efter svar: Om någon serie har sakligt nollförbud. U och tidsseriekatalogen är inte kontrollerade för detta.
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: E97 för aggregerade värden; Noll är ett giltigt värde för bortkopplad avkopplingsbar last och för tillfälligt frånkopplad anläggning. H anger inget generellt nollförbud.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** UTILTS 516
- **Svar:** 

##### F-496 – delvis besvarad
- **Fråga:** Återstår efter svar: Jämförelse mot r3, som finns inte i underlaget.
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: E97 i r5; För en tillfälligt frånkopplad anläggning upprepas den senast kända mätarställningen, så förbrukningen blir 0 för perioden. Metoden får bara användas för tillfä
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** UTILTS 516
- **Svar:** 

##### F-498 – delvis besvarad
- **Fråga:** Återstår efter svar: Uttryckligt utfall för start lika med slut, alltså E50 eller APERAK 42/245.
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: ERR återger originalets 245 när den finns.; Start lika med slut är uttryckligen otillåtet. Periodfel kvitteras som UTILTS-ERR med STS+E01::260+41+E50 (ogiltig period). E87 används när antalet observatione
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** UTILTS 245
- **Svar:** 

##### F-501
- **Fråga:** Saknar stöd: De äldre originalen E73/2703 och E74/3141 finns inte i underlaget.
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: Exemplen för begäran har utgått.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** UTILTS X
- **Svar:** 

##### F-502 – delvis besvarad
- **Fråga:** Återstår efter svar: Prövningen av 254 mot egen känd metod har inget stöd i Bilaga 2. Den är ett internt beslut och bör inte leda till avvisning utan Svk-besked.
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: F513 och F254 obligatoriska i S03; 513 alltid förbrukning.; Saknas 254 där fältet är R ges ERC 41. En ogiltig kod (annan än E01 eller E02) ger ERC 42.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** UTILTS 513
- **Svar:** 

##### F-504 – delvis besvarad
- **Fråga:** Återstår efter svar: Om 530a är tillåtet i E30 och S07. U säger emot sig själv, se F-202.
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: F530a krävs när ställning skickas.; Om 530a finns med fel format ges ERC 42 med A904 530a. Om 530a saknas när ställning skickas ges ERC 41. Saknas 530a när villkoret inte gäller är det inget fel (
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** UTILTS 530a
- **Svar:** 

##### F-507 – delvis besvarad
- **Fråga:** Återstår efter svar: Gränsfallet när ERR tas emot utan 509 (L-Svk24).
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: Fält 509 är obligatoriskt (R) i UTILTS ERR, SG2/NAD/3035, värdet hämtas från mottaget meddelande.; I UTILTS-ERR har 509 samma värde som 509 i originalet (NAD+DDQ, leverantörens roll), inte rollen för originalets avsändare.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** UTILTS ERR 509
- **Svar:** 

##### F-508
- **Fråga:** Saknar stöd: Kvittensnivå och felkod när förbudet bryts.
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: Förbudet mot flera anledningar i ett meddelande.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** E66 X
- **Svar:** 

##### F-509
- **Fråga:** Saknar stöd: ETG:s ikraftträdandebeslut 2026-03-16 finns inte i underlaget.
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: Förenklade kontroller i 25-A-4 och oförändrad version E5SE5A.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** UTILTS X
- **Svar:** 

##### F-510
- **Fråga:** Saknar stöd: Fältuppsättningen för E66 lästes inte fält för fält i denna omgång; att påhittat originaldokument-ID ger fel semantik och att BPI inte ersätter rättighetsbeslut är Gridex tolkning; 311/509-utfallet hör till L-Svk24.
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: Huvudfälten i UTILTS-Request (alla R) och E73-fälten 209/533/260a/260b+c (s.62–63).
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** UTILTS X
- **Svar:** 

##### F-511
- **Fråga:** Saknar stöd: Typade länkar och separata rader för lagren är Gridex datamodell.
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: Ingen APERAK på CONTRL eller APERAK; UTILTS-ERR begär APERAK.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z01 X
- **Svar:** 

##### F-515 – delvis besvarad
- **Fråga:** Återstår efter svar: Om det behövs ett eget besked. Det är Gridex-val.
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: Kvart inom månadsperiod vid månadsavräkning.; Ett månads-IDE utan mätarställning ger negativ APERAK (41) och får kvitteras i ett separat meddelande.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** E66 245
- **Svar:** 

##### F-516 – delvis besvarad
- **Fråga:** Återstår efter svar: Ersättningsmetod vid ofullständig historik för en etablerad punkt.
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: Märkning 56 vid saknad historik.; S02 omfattar tolv framtida kalendermånader. Det står i texten i Bilaga 2, inte bara i figur 8. Statuskod 56 används när historik saknas. Uppskattad förbrukning 
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** S02 X
- **Svar:** 

##### F-520
- **Fråga:** Saknar stöd: Kvittensnivå och kod vid paketeringsfel anges inte; delsvaret ERC 42/A904 311 är härlett.
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: Paketeringsregler och suffix.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** S02 311
- **Svar:** 

##### F-521 – delvis besvarad
- **Fråga:** Återstår efter svar: Att A17 inte ger profil för E66, och E66 för U108Q (L-Svk27, se F-006).
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: Processtyp endast S01 (vissa)/S05; U108Q har A17 och E66.; Enligt produktlistan har U108Q bara fält 262 (aktör 1 = BR), ingen 510. UT304Q och UT305Q har 262 (BR) och 510 (SU). U108 (S01) står bland borttagna produkter (; J/N/E i kolumnerna TILL_SVK och FRAN_SVK betyder att produkten skickas till eller från Svk (J), inte skickas (N) eller skickas till eller från eSett (E).
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** UTILTS X
- **Svar:** 

##### F-522
- **Fråga:** Saknar stöd: Vilket A904 (311 eller 509) negativt APERAK ska ange när 311 och 509 båda är giltiga men oförenliga.
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: RFF med begärd meddelandetyp utan referensnummer (exempel RFF+E66') i UTILTS-Request.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** UTILTS 509
- **Svar:** 

##### F-523
- **Fråga:** Saknar stöd: Kravet på kontrollerad E66-täckning vid partiellt E73-svar och val av delperioder är Gridex.
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: S08 har utgått (versionshistorik).
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** UTILTS X
- **Svar:** 

##### F-529 – delvis besvarad
- **Fråga:** Återstår efter svar: Svarsform, ERC och F531 när den begärda serien saknas helt (L-V54-22).
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: Svar ska skickas även om informationen tidigare sänts; vanlig APERAK/ERR-hantering.; UTILTS-ERR används för process- och funktionsfel, bland annat när mätvärden saknas bland observationerna (E87). CONTRL, APERAK och UTILTS-ERR skickas inom 30 mi
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** E73 531
- **Svar:** 

##### F-530 – delvis besvarad
- **Fråga:** Återstår efter svar: Separationen mottagning/beslut/leverans, partiella svar och intern trådkoppling (Gridex design).
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: Svar även om underlaget redan skickats; samma kvittenslager.; Positivt APERAK betyder att transaktionen kommit in och lagrats. Vid avisering kräver positivt APERAK inte att mätvärdena lagrats. Svar på UTILTS-Request skicka
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** UTILTS X
- **Svar:** 

##### F-534 – delvis besvarad
- **Fråga:** Återstår efter svar: Att LI bevaras är bara indirekt styrkt. Premissen om bibehållet mätarnummer stämmer inte.
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: §3.6.10 Mätarbyte och §3.6.13 UTILTS efter Z06F finns.; Vid mätarbyte mellan högupplösta mätare får värdena ligga i samma transaktion bara om upplösningen är oförändrad och varken ställningar eller mätarnummer skicka
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** UTILTS 245
- **Svar:** 

#### Delvis styrkt i: eSett/NBS-dokumentation

##### F-538
- **Fråga:** Saknar stöd: Start/End och RegistrationDateTime i XML-serien: BRS/XML-anvisningen saknas i underlaget.
- **Ämne/källa:** eSett/NBS-dokumentation – styrkt del: PT15M.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** E31 X
- **Svar:** 

#### Delvis styrkt i: Övrigt

##### F-541 – delvis besvarad
- **Fråga:** Återstår efter svar: Nollförbrukning och odefinierat viktat medelpris. Enligt EIFS 2024:2 4 kap. 2 § gäller fakturaperiodens alla timmar.
- **Ämne/källa:** Övrigt – styrkt del: Kostnad per giltigt intervall (timme/kvart) ska presenteras.; Mätvärden registreras i normaltid utan sommartid, så ingen dubblerad hösttimme uppstår. Fakturering och visning sker i aktuell tid.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT X
- **Svar:** 

##### F-543 – delvis besvarad
- **Fråga:** Återstår efter svar: Eget lagringsbeslut och auditspår (Gridex process).
- **Ämne/källa:** Övrigt – styrkt del: Behandlingsspärr vid begränsning enligt art. 18.; Vid begränsning enligt GDPR art. 18 får uppgifterna, utom lagring, bara behandlas på de angivna grunderna. Det stöder att den operativa åtkomsten stängs. Mottag
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-544
- **Fråga:** Saknar stöd: Utfallet (att båda trådvarianterna avvisas) anges inte i anvisningen; Gridex valideringsval.
- **Ämne/källa:** Övrigt – styrkt del: Datumformat och tidsordning.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-548 – delvis besvarad
- **Fråga:** Återstår efter svar: Avgränsad åtkomst per nyckelhanterare och en separat dataklass för arkivoriginal. Det är Gridex-val.
- **Ämne/källa:** Övrigt – styrkt del: PIN separat, PKCS#12, ingen arkivering, spärr, förnyelse som ny beställning.; EDI-meddelanden och utväxlingsloggen ska skyddas mot obehörig åtkomst. PIN och certifikat ska förvaras åtskilda, och privata nycklar arkiveras inte.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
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
