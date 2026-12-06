# Frågor att besvara – byggmatris v54

Allt som inte kunnat styrkas till 100 % ur Ediel-filerna, zip-arkivet, lagtexterna och testunderlaget. Skriv svaret på raden "Svar:". Samma frågor finns i `fragor_att_besvara_v54.csv` för Excel.

Underlag: manuell genomgång av alla 1 511 luckrader (2026-12-06) och beviskort per öppen fråga (`BEVISKORT_oppna_fragor_v54.md`).

## 1. Frågor till Svenska kraftnät (Ediel)

##### F-001 (L-Svk1)
- **Fråga:** UTILTS med fel NAD+MR: vilken kvittens och kod gäller när NAD+MR är en korrekt formaterad identitet för en annan aktör? U Bilaga 1 s. 122 kontrollerar bara formatet.
- **Ämne/källa:** Fel mottagare
- **Tillfälligt val tills svar finns:** Ett meddelande till fel mottagare (NAD+MR) hålls för handläggning utan affärskvittens.
- **Berörda fält (4 rader):** APERAK X, PRODAT X
- **Svar:** 

##### F-002 (L-Svk14)
- **Fråga:** Ombytta UNB 0004 och 0010 med rätt NAD: ska något negativt svar sändas, och i så fall vilket?
- **Ämne/källa:** Ombytta Ediel-id
- **Tillfälligt val tills svar finns:** Ingen affärseffekt; en ombytt UNB som inte kan bindas till transport och returväg isoleras (D2); NAD+DO som inte är den egna identiteten följer Svk1.
- **Svar:** 

##### F-003 (L-Svk21)
- **Fråga:** Elproducentens utsedda företag: med vilket meddelande, vilken undertyp och vilken roll anmäls start och avslut enligt EIFS 7 kap. 12 §, och gäller elanvändarens godkännande och 21-dagarsfristen?
- **Ämne/källa:** Elproducentens utsedda företag
- **Tillfälligt val tills svar finns:** Start begärs med PRODAT Z13 (normalt riktning E19, kunden väljer anläggningar) och avslut med Z18 som för övriga berättigade parter, men elanvändarens godkännande och 21-dagarsfristen ärvs inte automatiskt från 12 kap.; flödet byggs och testas men aktiveras inte skarpt förrän processen är bekräftad, och mottagna E66 i rollen DGI prövas mot tillstånd enligt Z14.
- **Svar:** 

##### F-004 (L-Svk22)
- **Fråga:** Avsmalnad i omgång 5: gränserna högst 999 SG5 per meddelande och 99 999 SG8 per SG5 är styrkta (U §3.9 s. 77 och 90; §3.6.20 s. 48; regel E42). Kvar gäller bara paketeringsutfallet: Flera UNH eller olika NAD+MR i ett UTILTS-kuvert: CONTRL-nivån framgår av T §2.1.2. Vilket applikationsutfall gäller: kvittenstyp, antal svar, ERC/A904 och referens i SG1/DOC?
- **Ämne/källa:** Flera UNH eller olika NAD+MR i UTILTS
- **Tillfälligt val tills svar finns:** Ett kuvert som är syntaxgiltigt men bryter den svenska paketeringsregeln importeras inte och går till larm och handläggning.
- **Berörda fält (3 rader):** E66 X
- **Svar:** 

##### F-005 (L-Svk24)
- **Fråga:** 311 och 509: när båda är giltiga men oförenliga, ska A904 vara 311 eller 509? Att A509 hämtas från originalet framgår av U §5.3.
- **Ämne/källa:** Oförenliga 311 och 509
- **Tillfälligt val tills svar finns:** Ingen affärseffekt och negativt APERAK 313 med ERC 42 och A904 509 (härledd, ej uttrycklig) tills Svk anger fältet.
- **Berörda fält (4 rader):** UTILTS 311, UTILTS 509, UTILTS ERR 509, UTILTS X
- **Svar:** 

##### F-006 (L-Svk27)
- **Fråga:** E66 för U108Q, UT304Q och UT305Q: gäller 262/510 enligt produktlistan, kan ett korrigerat exempel publiceras, och är bytet från S01 till E66 för U108Q avsiktligt?
- **Ämne/källa:** 262/510 för U108Q, UT304Q och UT305Q
- **Tillfälligt val tills svar finns:** En mottagen serie som avviker från produktlistan avvisas inte men får ingen affärseffekt förrän den handlagts.
- **Berörda fält (4 rader):** E30 262, E30 510, UTILTS X
- **Svar:** 

##### F-007 (L-Svk30)
- **Fråga:** Paketeringsfel i UTILTS: vilken kvittensnivå, kod och vilket fält gäller vid blandad upplösning, vid BPI-suffix som inte stämmer med upplösningen och vid flera anledningar i ett meddelande? | Följdfrågor från genomgången: Om E66 kommer med BPI-suffix -S men kvartsupplösning (eller -T med månad) – ska det avvisas med UTILTS-ERR, och i så fall med vilken avvisningsorsak (STS+E01/9013) och fält i A904?
- **Ämne/källa:** Tre paketeringsfel i UTILTS
- **Tillfälligt val tills svar finns:** Hela meddelandet avgränsas och handläggs när paketet är fel; egna meddelanden delas enligt U §3.6. Isolerat fel BPI-suffix: ERC 42 med A904 311.
- **Berörda fält (7 rader):** ALLM X, E66 X, S02 311, UTILTS ERR 223
- **Svar:** 

##### F-008 (L-Svk31)
- **Fråga:** S02: vilken kod gäller för negativt värde i 515, och ska S02 utan bilateral överenskommelse avvisas, och med vilken kod?
- **Ämne/källa:** S02: negativ prognos, överenskommelse och kvart
- **Tillfälligt val tills svar finns:** Ett negativt värde i 515 och S02 för dygnsavräknad anläggning utan bilateral överenskommelse kvitteras utan felkod, prognosen blir inte gällande och larm går (källan säger att S02 utan överenskommelse ”troligen” avvisas, men anger ingen kod).
- **Berörda fält (1 rader):** S02 515
- **Svar:** 

##### F-009 (L-Svk33)
- **Fråga:** UNA: saknad UNA med Ediels tecken ger negativt CONTRL. Vilket utfall gäller när UNA anger avvikande men läsbara tecken, och när UNA saknas men syntaxversionens standardavgränsare används?
- **Ämne/källa:** UNA saknas eller avviker
- **Tillfälligt val tills svar finns:** Tecknen läses enligt UNA respektive standarden, och negativt CONTRL sänds bara när en syntaxregel träffar och giltig returväg finns (E43).
- **Berörda fält (1 rader):** CONTRL X
- **Svar:** 

##### F-010 (L-Svk34)
- **Fråga:** Avsmalnad i omgång 5: CP-SVK v5 OID 1.2.752.54.9.2.16.1 och de två CA (EDIEL CA v2, O=Steria AB, och EDIEL CA v3, O=Expisoft AB, med CDP enligt T Bilaga A.3.4) är styrkta (regel E53). Kvar: vilken profil som har företräde i Gridex faktiska certifikatkedja och vad som är tillåtet vid CRL-avbrott. CRL: gäller T Bilaga A.3.2.1 (föregående lista med larm) före CP-SVK ver 5 §4.4.7 c (certifikatet godtas inte)? | Följdfrågor från genomgången: Svk – Ska förlitande part vid misslyckad CRL-hämtning använda föregående (utgången) CRL och larma enligt T A.3.2.1, eller avvisa certifikatet enligt CP §4.4.7 c? / När ny CRL inte kan hämtas från någon CDP säger T 24.A r7 bilaga A.3.2.1 s.44/A.4.5 s.53 "används närmast föregående CRL, även om dess giltighetstid gått ut", men CP-SVK v5 §4.4.7 c att certifikatet inte ska accepteras när spärrkontroll inte kan genomföras. Vilken regel gäller för PRODAT-certifikat från 2027-01-07?
- **Ämne/källa:** Oåtkomlig spärrkontroll
- **Tillfälligt val tills svar finns:** T bilaga A.3.2.1 följs: närmast föregående CRL används även om den gått ut, och larm går.
- **Berörda fält (9 rader):** ALLM X, APERAK X, PRODAT X, UNB X
- **Svar:** 

##### F-011 (L-Svk36)
- **Fråga:** Å, Ä och Ö: vilken kvittens och kod gäller per identifierare (UNB 0004/0010, subadress och NAD)?
- **Ämne/källa:** Å, Ä, Ö i identifierare
- **Tillfälligt val tills svar finns:** Ett mottaget meddelande avvisas inte enbart för detta utan går till handläggning.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-012 (L-Svk9)
- **Fråga:** Avsmalnad i omgång 5 och 6: för UTILTS är dubbletter styrkta (BGM/1004 som inte är unikt över tid ger 42/203 och IDE+24 som inte är unikt ger 42/505, U 25-A-5 Bilaga 1 s. 122–123; regel U-DUBB-01). Kvar gäller bara PRODAT: Dubblerad kvalificerare: vilken ERC, A903/A904 och omfattning gäller för upprepad CCI++Z13 respektive upprepad RFF+LI, med identiska och med olika värden? Omgång 6: luckan sitter bara på fält 223 (CCI++Z13) och 226 (RFF+LI) i PRODAT, inte på NAD-roller och DTM i SG8 (S5-09). Fältregeln för dessa fält har Säkerhet efter källan; luckan gäller bara gränsfallet vid mottagning. | Följdfrågor från genomgången: Vilken ERC, A903/A904 och omfattning gäller när ett PRODAT Z09D innehåller samma DTM-kvalificerare två gånger (två DTM+92, ingen DTM+93)? P 26.A Bilaga 4 s.123 anger kod 109 bara för paret 210+211.
- **Ämne/källa:** Dubblerad CCI++Z13 eller RFF+LI
- **Tillfälligt val tills svar finns:** ERC 42 med A904 för fältet (härledd, ej uttrycklig).
- **Berörda fält (2 rader):** CONTRL X, Z09D 210
- **Svar:** 

##### F-013
- **Fråga:** Svk/eSett: Ska en uttagspunkt med exakt 50,000 MW rapporteras som industriförbrukning (≥ 50 MW) i E31, och vilken produktkod (A04 eller B28) gäller då?
- **Ämne/källa:** Elmarknadshandboken 26B s. 146 tryckt (PDF 147)
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-014
- **Fråga:** eSett/Svk: Gäller kategori Z02 (Minor) för serier med leveransdag före 2026-11-01 även när de skickas i en fil efter 2026-11-01, och var publiceras brytdatumet?
- **Ämne/källa:** TGT-testhandledning NBS 1.4.2 s. 37 (PDF)
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (1 rader):** Z02 X
- **Svar:** 

##### F-015
- **Fråga:** Ediel/Svk: Vilken ERC/FTX-kod (A903) ska nätföretaget använda i negativ APERAK när en Z04A inte uppfyller sistahandsvillkoren efter 1 juli 2027, och publiceras ett nytt Z04A-exempel i P 27.A?
- **Ämne/källa:** Lag (2026:1282) om införande av elmarknadslagen s. 21 §
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (1 rader):** Z04A X
- **Svar:** 

##### F-016
- **Fråga:** Svk/eSett: Hör en uttagspunkt med exakt 50,000 MW till elanvändningstypen industriförbrukning ≥ 50 MW och därmed produkt L654Q, eller till vanlig kvartsmätt förbrukning?
- **Ämne/källa:** Elmarknadshandboken 26B s. 146 tryckt (PDF 147)
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (1 rader):** S02 X
- **Svar:** 

##### F-017
- **Fråga:** Ediel/Svk: Ska ett tillstånd för energidelning som skapats med S17 under 26.A och som är aktivt 1 april 2027 avslutas med Z15/Z18 med S17 eller S19, och behålls tillstånds-ID (fält 325)?
- **Ämne/källa:** PRODAT/APERAK-anvisning 27.A s. 36, 124 (PDF)
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (1 rader):** Z14 X
- **Svar:** 

##### F-018
- **Fråga:** L27-04: Ediel – Ska nätet från 2027-07-01 avvisa Z04A med ERC 42/A904=223 när mottagaren inte är sistahandsleverantör i nätområdet (fält 260), eller handlägga manuellt?
- **Ämne/källa:** PN 27.A s. 15, 125
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (1 rader):** PRODAT 260
- **Svar:** 

##### F-019
- **Fråga:** Svk: Vilken kvalitetskod ska användas i UTILTS E66 för preliminärt kvartsvärde för en kvartsmätt månadsavräknad anläggning, när kod 21 enligt U s.38 bara gäller dygnsavräkningen?
- **Ämne/källa:** U 25-A-5 s. 38
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (1 rader):** E66 X
- **Svar:** 

##### F-020
- **Fråga:** Svk (L-Svk31): Vilken avvisningsorsak (E98 eller annan) och kvittensnivå gäller för ett negativt värde i fält 515 i UTILTS S02?
- **Ämne/källa:** U 25-A-5 s. 35–36
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (1 rader):** S02 515
- **Svar:** 

##### F-021
- **Fråga:** Svk: Får en Z15C (kancellering, Z24) bära status A75 med orsak B80, eller ska Z15C alltid ha A74 som i exemplet s.141? Ingen befintlig L-Svk; hör till L-V54-13.
- **Ämne/källa:** P 26.A s. 75, 141
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (1 rader):** Z15C X
- **Svar:** 

##### F-022
- **Fråga:** Svk: Vilken ERC och A903/A904 ska ett negativt APERAK ha när en mottagen Z15C har formellt giltig ärendereferens (226) som inte motsvarar något tidigare Z15 hos mottagaren?
- **Ämne/källa:** P 26.A s. 94
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (1 rader):** Z15 203
- **Svar:** 

##### F-023
- **Fråga:** Svk (L27-04): Vad avser "i övrigt" i P §2.6 s.67 för Z26/Z04A? Krävs bilateral överenskommelse även för anvisning enligt lag och för sistahandsleverans från 2027?
- **Ämne/källa:** P 26.A s. 67
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (1 rader):** Z04A X
- **Svar:** 

##### F-024
- **Fråga:** Svk: Hur rättas en redan skickad Z15 med transaktionstyp S19 (avslut av energidelning)? Ska Z15C (Z24) användas, och med vilken ärendereferens, status (A74/A75) och orsak?
- **Ämne/källa:** P 27.A s. 77, 143
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (1 rader):** Z15S 324
- **Svar:** 

##### F-025
- **Fråga:** L27-03 (Svk): Gäller E2SE7A med S19 för nytt avslut (Z18S/Z15S) av ett energidelningstillstånd som startats med S17 före 2027-04-01, och hur ska en Z15 hanteras som kommer efter bytet när Z18V redan sänts före bytet? (TGT PRODAT el 4-0-5 är S17-baserad och avgör inte.)
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (1 rader):** Z18S X
- **Svar:** 

##### F-026
- **Fråga:** L27-02 (Svk): Hur räknas 24-timmarsfristen vid leverantörsbyte från 2027 när transaktionen sänds en fredag eller kommer fram en helgdag/nyårsafton: ETG 2026-04-28 §5 säger "oavsett dag i veckan" men TSO-DSO-vägledningen s.10–11 "on any working day". Vilken startpunkt (egen sändtid eller mottagarens ankomst) och vilken tidszon gäller?
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-027
- **Fråga:** Svk (L-Svk1): Vilken kvittensnivå och kod gäller när mottagare (NAD+MR) eller subadress är korrekt formaterad men avser en annan aktör, negativ APERAK eller negativ CONTRL?
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (1 rader):** PRODAT X
- **Svar:** 

##### F-028
- **Fråga:** Svk (L-Svk1): Vid fel mottagare respektive fel subadress, när ska negativ APERAK och när negativ CONTRL användas, och vilken kod?
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (1 rader):** APERAK X
- **Svar:** 

##### F-029
- **Fråga:** Svk/Energiföretagen (L27-02): Hur räknas 24-timmarsfristen för Z04L vid helg och över årsskiftet när ETG 2026-04-28 säger ”oavsett dag i veckan” och TSO-DSO-vägledningen säger ”on any working day”?
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (1 rader):** Z04L X
- **Svar:** 

##### F-030
- **Fråga:** Svk (L-Svk30, L-Svk22): Vilken kvittensnivå, kod och vilket fält gäller när ett UTILTS E66 innehåller byte av mätmetod/upplösning inom samma meddelande, och vilket applikationsutfall gäller för flera UNH i samma kuvert?
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (1 rader):** E66 X
- **Svar:** 

##### F-031
- **Fråga:** Svk (L-V54-13): När ett mottaget Z09D blandar avtalsstart (210) i en LIN och avtalsslut (211) i en annan, ska kod 109 i A903 anges per berörd LIN eller avvisas hela meddelandet?
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (1 rader):** Z09D 210
- **Svar:** 

##### F-032
- **Fråga:** Svk (K-03): Gäller 50 MW-gränsen för uttagsabonnemang som ”> 50 MW” (P, katalogen, NBS) eller ”≥ 50 MW” (H s.146 och blankett B15), och hur behandlas flera uttagspunkter som summerat blir exakt 50 MW?
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-033
- **Fråga:** Svk (L-V54-23): Hur fylls svarsrollen A509 i APERAK när det mottagna UTILTS har den otillåtna rollkoden BY, återges BY eller utelämnas SG3/NAD för underordnad roll?
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (1 rader):** APERAK X
- **Svar:** 

##### F-034
- **Fråga:** Svk (L-V54-23): Vilken profil (23-DDQ-E66-S, 23-DGI-E66-S eller 23-DGI-E66-T) och vilka ställningsdatum gäller i portalprovet när cellerna C189–C211/D189–D211 och U3.1.2 C34 motsäger varandra?
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (1 rader):** E66 311
- **Svar:** 

##### F-035
- **Fråga:** Svk (L-V54-22): Vilka energivärden och vilket STS+8-värde (F520) förväntas i portalprovet för kvartsmätarbyte i månadsfallet, när Bilaga 1 saknar F520 och exakta energivärden?
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (1 rader):** ALLM 520
- **Svar:** 

##### F-036
- **Fråga:** Svk (L27-03): Hur hanteras äldre aktiva tillstånd (S17) och redan skickade Z18V när Z15 eller avslut kommer efter övergången till S19 och E2SE7A?
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (1 rader):** Z13V 203
- **Svar:** 

##### F-037
- **Fråga:** Svk (L-V54-13): Vilken tillståndsstatus (fält 322, A74 eller A75) ska Z15C bära när ett avslut återtas, när enda exemplet visar A74?
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (1 rader):** Z15C X
- **Svar:** 

##### F-038
- **Fråga:** Svk (L-Svk9): Vilken ERC, A903/A904 och omfattning gäller i APERAK för en upprepning i PRODAT som UNSM tillåter men Ediel-anvisningen förbjuder (t.ex. två undertyper, två ärendereferenser eller fler än 5 DTM i SG8)?
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (1 rader):** CONTRL X
- **Svar:** 

##### F-039
- **Fråga:** Svk: Får ett E66 med månadsupplösning skickas som en enda månadstransaktion utan mätarställning när ställningsundantag gäller, eller ska det delas per dygn?
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

## 2. Frågor till Energimarknadsinspektionen

##### F-040 (L-Ei1)
- **Fråga:** Fält 323: i vilket fall ska syftet ”Giltigt tillstånd saknas” (EIFS 2025:1 12 kap. 8 §) användas, och hur anges det när PRODAT bara har B71–B76?
- **Ämne/källa:** Sjunde syftet: Giltigt tillstånd saknas
- **Tillfälligt val tills svar finns:** Syftet "Giltigt tillstånd saknas" sänds inte; det hanteras som intern avvikelse som stoppar automatisk mätvärdesåtkomst. Fält 323 får bara B71–B76.
- **Berörda fält (2 rader):** PRODAT 323, Z13 323
- **Svar:** 

##### F-041 (L-Ei3)
- **Fråga:** Tre vardagar: räknas de tre vardagarna vid saknad kvittens (EIFS 2025:1 1 kap. 4 §) från 30 minuter efter att meddelandet kom tillhanda, eller från någon annan tidpunkt?
- **Ämne/källa:** Startpunkt för tre vardagar vid saknad kvittens
- **Tillfälligt val tills svar finns:** De tre vardagarna räknas från att kvittensen uteblev, med Gridex sändtid plus 30 minuter som konservativ startpunkt, och bevakningen eskalerar innan tredje vardagen passerar.
- **Berörda fält (8 rader):** PRODAT 209, UTILTS X, Z01 X, Z04 X, Z06F X, Z09B X
- **Svar:** 

##### F-042
- **Fråga:** Ei: Har Ei beslutat eller remitterat föreskrifter med stöd av 13 kap. 4, 8, 10 och 12 §§ (handläggningsfrist, fält för andel, flera andelar, rättelse)? Ange EIFS-nummer.
- **Ämne/källa:** Elsystemförordning (2026:1522) s. 13 kap. 4, 8, 10, 12 §§
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-043 (L-V54)
- **Fråga:** -23: Svk/Ediel – Från vilket datum gäller 24-timmarskravet för Z03L i Sverige, och räknas 24 h från nätets mottagning av godkänd Z03L även över helg (kalender- eller arbetstimmar)? / -23: Ediel – Ska avslut från 1 april 2027 av energidelning som etablerats med S17 göras med Z18S/S19 (E2SE7A), eller med S17? / -14: Ediel – Är L641 en giltig produktkod i Z04D under 26.A, eller ska den avvisas med ERC 42 och A904=242? / -13: Ediel – Vilken ERC ska ett mottaget Z04L/LK få när avsändaren enligt anvisningen inte skulle ha skickat det för objektet? / -23: Ediel – Ingår Z09B (byte av balansansvarig) i TGT-slutgodkännandet för elhandlare, eller testas den bara bilateralt? / -22: Svk/eSett – Vilket värde ska anges i S02-prognosen för en saknad respektive pågående jämförelsemånad (0, tidigare månad eller annan metod)? / -22: eSett – Hur ska samma kvartsenergi klassas när DSO-registret anger motstridig klass för en punkt, och vem beslutar från-/tilldag? / -22: Svk/Ediel – Ska delvolymen av kvalificerade uttag rapporteras i en egen serie, och i så fall med vilken produktkod, mottagare och frist? / -13: Ediel – Ska Z15C alltid ha status A74 (Validated), eller får A75 användas när kancelleringen gäller ett ogiltigt tillstånd? / -23: Ediel – Vilket PRODAT-meddelande (Z04A eller annat) och vilken transaktionstyp ska användas när en leveransskyldig leverantör enligt 11 kap. 28 § tar över inmatning? / -23: Ediel – Ska ett E73/E74 utan data besvaras med tomt E66/E31, med UTILTS-ERR (vilken kod) eller bara med positivt APERAK? Hur kopplas svaret när två likalydande begäranden finns? / -22 (se rad V45-D-R-BUILD-LIMIT). / -23: Ediel – Ska S07 innehålla mätarställning (530a) tillsammans med energivolym, eller bara energi? / -21 (Svk/ägaren): När ett energitjänsteföretags Ediel-avtal upphör och senare återupprättas, upphör då befintliga Z14V-tillstånd så att nytt Z13 och nytt kundgodkännande krävs, eller kan rapporteringen återupptas på samma tillstånds-ID (fält 325)? / -21 (Svk): Om ett felaktigt Z09F hade giltighetsdatum som nu har passerat, får rättelse-Z09G ha samma (retroaktiva) datum trots spärren mot retroaktiv tidpunkt i H §4.3.2, och ska nätägaren då svara positivt eller negativt (vilken A903/ERC)? / -22 (Svk/Ei): Vilken statuskod (U s.38: 56, 21 eller ingen) och vilket meddelande ska nätägaren använda för en preliminär kvartsserie för en månadsavräknad anläggning före ordinarie månadsrapport, eller ska serien inte skickas alls? / -13 (Svk): När ett Z15 har ärendereferens (226) från ett tillstånd och tillstånds-id (325) från ett annat, ska mottagaren svara ERC 42 med A904 226 eller 325, eller ERC 40 med A903? / -23 (Svk): Samma fråga som grupp 162: ska S07 med mätarställningar bära SG11/DTM+597 (530a) vid varje ställning, och ska mottagaren avvisa när den saknas? / -01 (Svk): Samma fråga som grupp 203 (tillhandahåll UTILTS 25.A r4 med giltig fr.o.m./t.o.m.). / -22 (Svk/Ei): Samma fråga som grupp 166. / -13 (Svk): Fält 214, 218 och 259 är obligatoriska i Z04 "om mätarställningar skickas i MSCONS/UTILTS" (Uppgifter i PRODAT Q38/Q51/Q62). Hur ska mottagaren av Z04L/LK avgöra villkoret när varken 508 eller 222 anger om ställningar ska skickas, och vilket APERAK-utfall gäller om fälten saknas? / -22 (Svk): Två E73 med olika 203/505 men samma aktörspar, BPI, 223, serie och period: svaren (E66/S02) återger inte begärans 203/505 (U §3.3). Hur ska svar och UTILTS-ERR korreleras till rätt begäran, och får mottagaren slå ihop eller avvisa den andra som dubblett? / -22 (Svk): Kan Svk publicera fullständiga meddelanden (inkl. UNB/0026 = 311) för TGT-fallen U2.1.5/U5.1.4 (exempel 1h), och vilket testfall gäller för E66 utan mätarställningar när anläggningen har transformatorundantag? / -13 (Svk): Vilken ERC och vilket A904 (223 eller 202) ska negativt APERAK ha när Z14 har transaktionstyp S18 som svar på Z13 med S17 (V), eller S17 som svar på Z13 med S18 (VH)? / -23 (Svk): Vilken returhandling (UTILTS-ERR med vilken avvisningsorsak, eller annat svar) och vilken frist gäller när en korrekt och behörig E72/E73 begär en serie som är helt otillgänglig hos nätägaren, men punkt och period är giltiga? / -15 (Svk): Vilken ersättningsmetod ska nätägaren använda i S02-prognosen för en etablerad punkt där historik för motsvarande månad saknas eller är ofullständig? U 25.A-5 s.38 anger bara att statuskod 56 används "när det saknas historik, dvs typiskt för nya anläggningar". / -15 (Svk): U 25.A-5 s.59 ger DTM+597 (530a) status D i E30, E66 och S07, men noten i SG11 s.96 säger att segmentet "endast är med i E66 när mätarställningar skickas". Gäller 530a i E30 och S07, och vilken avvisning (APERAK eller UTILTS-ERR, kod) gäller om det saknas eller skickas felaktigt? / -15 (Svk): Får ett Z13S (S19) i 27.A ha retroaktivt startdatum i fält 302, hur långt bakåt, och vilket APERAK-utfall gäller annars? P 27.A Bilaga 4 s.123 förbjuder bara framtida datum i Z13VH.
- **Ämne/källa:** CELEX 2026/855; PN 27.A s. –; Elmarknadslag 2026:1281 s. 11 kap. 28 §; NEMHB (H) 26B s. 97, 106 (PDF); P 26.A / PN 27.A; T 24.A-6 s. 36; 4; P 26.A r4 s. 125; P 26.A s. 26 (fält 242), exempel med CAV+:::L641; P 26.A/27.A bilaga 4 s. –; P 26.A/27.A; TGT s. P s. 128, 135; TGT s. 11; P 27.A s. 142–143; U 25.A-5 s. 59, 96; U 25.A-5 s. –; – s. –
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (28 rader):** ALLM X, APERAK 311, E30 X, E73 223, E73 X, S02 515, S02 X, S07 530a, UTILTS X, Z03L 118, Z04A X, Z04D 242, Z04L 203, Z04L 214, Z09B 202, Z09FG 216, Z13 202, Z13 325, Z13S X, Z15 209, Z15C X
- **Svar:** 

##### F-044
- **Fråga:** L27-02 (Svk/Ei): Ersätts H 26B:s tredagarsregel för Z04L (s.89) av en 24-timmarsregel från 2027-01-01, och var publiceras den (ny handboksversion, ny EIFS)? Samma fråga som grupp 32.
- **Ämne/källa:** NEMHB (H) 26B s. 89 (PDF)
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (1 rader):** Z03L X
- **Svar:** 

##### F-045
- **Fråga:** L27-02 (Svk/Ei): Gäller tredagarsfristen för Z04L för Z03L mottagna senast 2026-12-31 även om bedömning eller sändning sker 2027-01-01 eller senare, och från vilket klockslag gäller 24-timmarsregeln?
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-046
- **Fråga:** NY (Ei): Elsystemförordningen (2026:1522) 13 kap. 11 § säger att andelen av inmatningen dras av från uttaget "under samma kvart", men inte vad som gäller när andelen är större än uppmätt uttag. Avser Ei att med stöd av 12 § föreskriva att avdraget begränsas till uppmätt uttag och att överskottet inte förs till annan kvart?
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-047
- **Fråga:** Ei/jurist: Vilken roll tar emot PRODAT för en kund med anvisat avtal den 1 juli 2027, och hur ska de två övergångsorsakerna i SFS 2026:1282 21–26 §§ mappas mot Z04A/Z26 respektive sistahandsleverantör?
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (1 rader):** PRODAT X
- **Svar:** 

##### F-048
- **Fråga:** Ei (L-V54-23): Hur och när publiceras utpekandet av sistahandsleverantör per område inför 1 juli 2027, och vilken detaljmetod ska aktörs- och områdeskopplingen följa enligt den kommande föreskriften?
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (1 rader):** Z04A X
- **Svar:** 

##### F-049
- **Fråga:** Svk/Ei: Hur ska S02-prognos (QTY+135) beräknas för en etablerad uttagspunkt när en historisk månad saknas eller pågående månad inte är tillgänglig, och vilken frist gäller?
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (1 rader):** S02 X
- **Svar:** 

##### F-050
- **Fråga:** Ei: När mätvärden rättas efter att faktura med avdrag enligt elsystemförordningen 13 kap. 11 § har ställts, från vilken kvart ska avdraget räknas om och ska rättelsen ske genom kredit/omdebitering?
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

## 3. Beslut för dig

##### F-051 (L-1a3)
- **Fråga:** datum och roll för kommersiell start av energidelning.
- **Ämne/källa:** Mikroproduktion, mottagningsplikt och energidelning
- **Tillfälligt val tills svar finns:** Energidelning byggs med förberedd datamodell och daterade regler men startas inte kommersiellt.
- **Svar:** 

##### F-052 (L-1a6)
- **Fråga:** för in det tilldelade 92xxx-id:t som referens i testprofilen.
- **Ämne/källa:** Kontakter, portalbehörighet, certifikatansvar och 92xxx
- **Tillfälligt val tills svar finns:** Testprofilen använder 92825 som systemets id för systemtest; marknadsidentiteten är 21660.
- **Svar:** 

##### F-053 (L-J1)
- **Fråga:** fastställ ändamål och raderingstid per dataklass för ESCO-data efter upphört tillstånd eller återkallat samtycke.
- **Ämne/källa:** ESCO-data efter tillståndets slut
- **Tillfälligt val tills svar finns:** Tills bolaget fastställt slutpunkt per dataklass har bara handläggare åtkomst, och ingen automatisk radering sker utöver tillståndets raderingstidsstämpel.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-054 (L-J2)
- **Fråga:** fastställ bevarandetid per ändamål för råfiler, kvittenser, mätvärden, ärenden och kunduppgifter som inte är räkenskapsinformation. | Följdfrågor från genomgången: Fastställ bevarandetid per ändamål för råfiler, kvittenser, ärenden och kunduppgifter som inte är räkenskapsinformation, samt om 30 dagar för utväxlingsloggen ska gälla. / Samma beslut som grupp 28 – bevarandetider per ändamål för Gridex kopior som inte är räkenskapsinformation. / Ägaren – Är Gridex arkivet nätföretagets arkiv enligt EIFS 2025:1 1 kap. 3 § (sex år), eller endast en kopia med kortare frist (30 dagar för utväxlingsloggen)?
- **Ämne/källa:** Bevarandetider
- **Tillfälligt val tills svar finns:** Tider för elhandelsföretagets och ESCO:s råfiler, kvittenser, ärenden och kunduppgifter beslutas per ändamål, och inget gallras förrän tiderna är fastställda. Utväxlingsloggen består av en överföringslogg, med de utväxlade meddelandena, och en händelselogg (EDI-avtalet 2016 och 2026 §1). Bevarande och utlämnande enligt EDI-avtalet gäller i två år efter att avtalet upphört (§14.3). En följesedel som underlag för självfakturering ska alltid ingå i verifikationen (BFNAR 2013:2 punkt 5.3 s. 48, se BFNAR-53). Från 2027-01-01 gäller EIFS 2026:8 5 kap. 1–2 §§ för nätets visning (se EIFS26-8-05).
- **Berörda fält (5 rader):** ALLM X
- **Svar:** 

##### F-055
- **Fråga:** Ägaren (L-J2): Vilken bevarandetid ska Gridex ha för råfiler, kvittenser, mätvärdeskopior och ärenden som inte är räkenskapsinformation, och ska utväxlingsloggen sparas längre än 30 dagar?
- **Ämne/källa:** EIFS 2025:1; Bokföringslagen (1999:1078) s.
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-056
- **Fråga:** Svk: Är mätmetod CAV+Z03 (nätägaren avgör) tillåten i Z13S, när P27 §2.3 anger att enbart mätmetod 15 minuter förekommer vid energidelning?
- **Tillfälligt val tills svar finns:** Byggs enligt matrisens tillfälliga val; ingen affärseffekt utöver det.
- **Berörda fält (1 rader):** Z03 X
- **Svar:** 

## 4. Fält och regler där källan saknas i underlaget

#### Källa som behövs: Branschbesked och ETG-protokoll

##### F-057
- **Fråga:** Den aktuella protokollsviten ger inget besked om återinförande eller ny delvolymserie. Januari 2026 anger att preliminära andelstal för nästa månad upphör om hela området övergår till dygnsavräkning från den månaden. För den kvarvarande kvartsmätta månadsgruppen står sändningsfunktionen öppen i de genomgångna officiella källorna.
- **Ämne/källa:** Branschbesked och ETG-protokoll
- **Tillfälligt val tills svar finns:** ETG-protokoll och besked om preliminära andelstal vid övergång till dygnsavräkning finns inte i underlaget.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-058
- **Fråga:** Z04L ska skickas inom 24 timmar enligt den branschnyhet som ETG-protokollet hänvisar till. Nyhetens övriga innehåll (ankare vid mottagen Z03L, 14-dagarsregeln, dygnsskifte) finns inte i underlaget och prövas separat.
- **Ämne/källa:** Branschbesked och ETG-protokoll
- **Berörda fält (1 rader):** Z03L 205
- **Svar:** 

##### F-059
- **Fråga:** Granska faktiska parter, behörighet och villkor. Ofullständig anmälan kompletteras innan egen bekräftelse. Bekräftelsen i anmälningsspåret kan i scenario 5–6 lämnas till organiseraren enligt upplägg. Fullmakten för anmälan ska bedömas separat från rättighet att ta emot mätvärden.
- **Ämne/källa:** Branschbesked och ETG-protokoll
- **Tillfälligt val tills svar finns:** Manuellt läst (regeltext).
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-060
- **Fråga:** ETG aviserade stopp i SvK:s Månadsvis tim för leveransperioder efter årsskiftet 2019/2020. Produktregistret anger utgång under 2020. Den senare avvisningen av L403 i PRODAT har sin egen start 1 april 2020. S03/PLSI, LPRI och FLSI har egna aktiva poster.
- **Ämne/källa:** Branschbesked och ETG-protokoll
- **Tillfälligt val tills svar finns:** ETG-avisering och produktregistrets historik för L403/profilkompensation.
- **Berörda fält (1 rader):** PRODAT X
- **Svar:** 

##### F-061
- **Fråga:** Vägledningens huvudgren registrerar inmatningen utan ordinarie ersättning för den delade produktionen. Pröva separat om frivillig ersättning för överskott uttryckligen avtalats.
- **Ämne/källa:** Branschbesked och ETG-protokoll
- **Tillfälligt val tills svar finns:** Energiföretagens vägledning om energidelning.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-062
- **Fråga:** Datum: 2026-09-24; Besked: ETG går igenom den kommande r5-uppdateringen; Beslut: ETG kallar den nyare anvisningen med från- och tillkopplingsändringar preliminär och anger samma oktoberstart för de förenklade avvisningsreglerna.
- **Ämne/källa:** Branschbesked och ETG-protokoll
- **Tillfälligt val tills svar finns:** ETG:s genomgång 2026-09-24.
- **Berörda fält (1 rader):** UTILTS X
- **Svar:** 

#### Källa som behövs: EIFS 2025:1

##### F-063
- **Fråga:** Webbplatsen eller appen ska ange kundgränssnittet, vilka dataprotokoll som stöds, vad det kan användas till och hur elanvändaren gör för att använda det. Elanvändarens Mina sidor ska visa om gränssnittet är aktivt. Detta är en separat informationsskyldighet. Den ger inget stöd för att ändra 2025 års rapportstatus för N eller lägga till ett krav på att dela mätarens dekrypteringsuppgifter.
- **Ämne/källa:** EIFS 2025:1
- **Tillfälligt val tills svar finns:** Webbplatsinformation om kundgränssnittets dataprotokoll och visning på Mina sidor.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

#### Källa som behövs: EU 2023/1162

##### F-064
- **Fråga:** Informera kunden genom kundportalen enligt J31. Avgränsa valet till mätpunkter med fastställd kundkoppling.
- **Ämne/källa:** EU 2023/1162
- **Tillfälligt val tills svar finns:** J31 i den svenska procedurrapporten (nationell kartläggning enligt 2023/1162) finns inte i underlaget.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-065
- **Fråga:** Förfarande 1 omfattar både konventionella och smarta mätare enligt rapportmallen. Primär aktör är slutkunden. Nätföretagets konto för kunder med nätavtal föregår identifiering och val av mätpunkt. Använd förfarande 1 när kunden begär sina egna data.
- **Ämne/källa:** EU 2023/1162
- **Tillfälligt val tills svar finns:** Rapportmallen för förfarande 1 och den svenska rapporten saknas; EU-tabell III.1 finns men nämner inte konto-ordningen.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

#### Källa som behövs: EU-vägledning (ENTSO-E/EU DSO)

##### F-066
- **Fråga:** Vägledningen lägger steg 1.19 i de 24 timmarna räknat från 1.13. Den aviserade framtida dagen styr när de nya uppgifterna används. En senare annullering eller en process som hindrar bytet kräver eget utfall.
- **Ämne/källa:** EU-vägledning (ENTSO-E/EU DSO)
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-067
- **Fråga:** Customer Switching visade ett tjeckiskt landunderlag. Den svenska posten avser 2023/1162 om mät-/förbrukningsdata. JWG-mallens exakta celler anger vilken nationell information som kan fylla de öppna fallen. Ediels publika testfall ger förväntningar på egna teststeg.
- **Ämne/källa:** EU-vägledning (ENTSO-E/EU DSO)
- **Tillfälligt val tills svar finns:** Manuellt läst (regeltext).
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-068
- **Fråga:** Tillämpligt scenario: VD-01 · svensk mappning; Exakt underlag: Svensk beskrivning av objekten och 1.13–1.19 respektive 2.1–2.12, vilka steg som kombineras, ordning, avräkningspunktstyper, aktörsroller och villkorade undantag. Ange exakt version och från-datum.; Flik i matrisen: Regler vid leverantörsbyte v46
- **Ämne/källa:** EU-vägledning (ENTSO-E/EU DSO)
- **Tillfälligt val tills svar finns:** Manuellt läst. Svensk kartläggning av steg 1.13–1.19 och 2.1–2.12 (EU 2026/855 art. 9) finns inte i underlaget. Saknad källa: Ei:s kartläggning/TSO-DSO-mallen (Template.xlsx).
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-069
- **Fråga:** F anger nationellt exempelvärde, G teknisk notation, H dokumentlänk och I kommentar. Rapportera varje svenska attribut och signifikant villkor. Läs märkningen E, G och H i kolumn A och respektive attribut i kolumn C.
- **Ämne/källa:** EU-vägledning (ENTSO-E/EU DSO)
- **Tillfälligt val tills svar finns:** manuellt läst; omgång T5-3; saknad källa: JWG-bilagan med kolumnerna E–I (nationellt exempelvärde, notation, länk) finns inte i underlaget.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-070
- **Fråga:** Customer Switching visade en tjeckisk rad daterad 1 december 2026. Svenska underlagets B1 anger 2023/1162 och dess procedurflikar gäller mätdataåtkomst. Svensk 2026/855-mappning behöver egen publicering eller annat kvalificerat svenskt styrdokument.
- **Ämne/källa:** EU-vägledning (ENTSO-E/EU DSO)
- **Tillfälligt val tills svar finns:** manuellt läst; omgång T5-4; saknad källa: JWG/ebIX Customer Switching-mappning och svensk publicering av 2026/855-mappningen.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-071
- **Fråga:** JWG placerar framtidsdaterat 1.19 i teknikfönstret från 1.13, med framtida giltighet. Förordningens tabell anger bytesdagen för 1.19 och diagrammet visar en aktiveringshändelse före 1.18–1.19. Svensk Z04L och F210 bär framtida start.
- **Ämne/källa:** EU-vägledning (ENTSO-E/EU DSO)
- **Tillfälligt val tills svar finns:** manuellt läst; omgång T5-5; saknad källa: JWG-mappningen av 2026/855; förordningen själv finns i sfs/ men anger inte JWG:s teknikfönster.
- **Berörda fält (1 rader):** Z04L 210
- **Svar:** 

#### Källa som behövs: Ei:s beslut och vägledningar

##### F-072
- **Fråga:** Ei:s ärendesammanfattning anger att myndigheten har förelagt Ellevio att erbjuda samlad nedladdning per anläggningsidentitet med uppmätt upplösning och godtagbart format senast 31 januari 2027. Historikomfång är minst tre år eller den kortare avtalsperioden. Fram till åtgärden ska Ellevio lämna uppgifterna på motsvarande sätt på begäran utan dröjsmål. Datumet gäller Ellevio i detta tillsynsärende.
- **Ämne/källa:** Ei:s beslut och vägledningar
- **Tillfälligt val tills svar finns:** Manuellt läst (regeltext).
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-073
- **Fråga:** Ei:s konsekvensutredning daterad 19 mars 2025 visar uttryckligen övergången från en samlad mätvärdesregel till preliminära rapporter även för månadsavräknade individuella kvartsvärden. Motivtexten upprepar att värdena ska märkas som preliminära och ersättas. Ei:s införandeseminarium beskriver samma krav och metodråd.
- **Ämne/källa:** Ei:s beslut och vägledningar
- **Tillfälligt val tills svar finns:** Manuellt läst EIFS 7 kap. 5 §. Raden handlar om Ei:s konsekvensutredning 2025-03-19 och införandeseminariet. Saknad källa: Ei:s konsekvensutredning och seminariematerial.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-074
- **Fråga:** Ei vägleder att ombudet är berättigad part i den situationen och att kunden ska godkänna tillstånd för den faktiska mottagaren. Nätföretaget debiterar då ombudet för sina kostnader och behöver enligt vägledningen avtala med det om avgifter. Det är ett eget aktörsbesked från delegering av sökandes administrativa arbete.
- **Ämne/källa:** Ei:s beslut och vägledningar
- **Tillfälligt val tills svar finns:** Manuellt läst. Saknad källa: Ei:s frågor och svar om ombud som berättigad part och nätföretagets avgifter.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-075
- **Fråga:** Behåll Ei:s explicit grupperade vägledning i beslutsunderlaget. Nätmyndighetens FAQ är vägledning. Vid differentialutfall behövs ett kvalificerat tillämpningsbesked med förenlig lagtolkning innan uppgifterna görs till automatisk definitiv spärr. Håll förordningens anmälningsfält aktiva även under osäker klassning.
- **Ämne/källa:** Ei:s beslut och vägledningar
- **Tillfälligt val tills svar finns:** Ei:s webbsida ”energidelning frågor och svar”.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

#### Källa som behövs: Elmarknadshandboken 26B

##### F-076
- **Fråga:** 23B behöll preliminärmeningen om timmätt delvolym. Meningen om separat timmätt delvolym togs bort ur §7.2.4, med ändringsnot att den delen inte längre gäller. 24A ersatte timmätta med kvartsmätta i den kvarvarande meningen. 26B behåller den lydelsen och hänvisar till §7.2. Bytet av ord styrker en textändring. Ett tekniskt återinförande behöver eget besluts- eller formatunderlag.
- **Ämne/källa:** Elmarknadshandboken 26B
- **Tillfälligt val tills svar finns:** manuellt läst; omgång T5-4; saknad källa: Elmarknadshandboken 23B och 24A (versionshistorik för §7.2.4); bara 26B finns i underlaget.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

#### Källa som behövs: Elsystemförordningen

##### F-077
- **Fråga:** EU-direktivet anger att relevanta mätdata ska övervakas, samlas in, valideras och kommuniceras minst månadsvis till berörda och att en kontaktpunkt ska kunna registrera arrangemang, lämna praktisk information, ta emot ändrade mätpunktsuppgifter och vid behov validera metod. Sverige bygger mätåtkomst på befintliga roller och förordningens register hos elleverantörer. Månadsvis kommunikation ersätte
- **Ämne/källa:** Elsystemförordningen
- **Tillfälligt val tills svar finns:** manuellt läst; omgång T5-4; saknad källa: direktiv (EU) 2024/1711 (mätdata minst månadsvis, kontaktpunkt) och propositionen s.154. Elsystemförordningen 13 kap. finns i sfs/ men anger inte detta.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

#### Källa som behövs: Processbeskrivningar (PK)

##### F-078
- **Fråga:** Box PK43 4.3.6 Roll, villkor och spårbart utfall M/K. Versionera bekräftad områdes-, punkt- och nätägarändring. BI hanteras per giltighetsdag och berörda mottagare enligt ST-01–06, inklusive den särskilda grenen för nätföretagsförvärv.
- **Ämne/källa:** Processbeskrivningar (PK)
- **Berörda fält (1 rader):** PRODAT X
- **Svar:** 

#### Källa som behövs: Svenska kraftnäts avtal och villkor

##### F-079
- **Fråga:** Gällande §2.1 anger anmälan av nytt reglerobjekt tre dagar före start. SvK:s strukturwebb anger 14 dagar för att lämna den länkade anläggningsförteckningen. Kvalificera eventuell överlappande handläggning för aktören och håll båda uttryckliga källutgångarna. Importera inte 14 dagar som ny generell avtalsfrist.
- **Ämne/källa:** Svenska kraftnäts avtal och villkor
- **Tillfälligt val tills svar finns:** Balansansvarsavtalet §2.1 (tre dagar) och Svenska kraftnäts strukturwebb (14 dagar) finns inte i underlaget.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-080
- **Fråga:** Hitta nätföretaget via fakturan eller Svenska kraftnäts nätområdeskarta. Ei ger vägledning och länkar till kartan. Nätföretaget ska publicera förfarande och länk till den egna kundportalen.
- **Ämne/källa:** Svenska kraftnäts avtal och villkor
- **Tillfälligt val tills svar finns:** Ei:s vägledning och Svk:s nätområdeskarta finns inte i underlaget.
- **Berörda fält (1 rader):** S01 X
- **Svar:** 

##### F-081
- **Fråga:** Ny handel 14 april 2026 och första leverans 15 april. Svenskt individuellt FCR-resultat är A38 XML 6.4 i den publicerade efterföljande profilen.
- **Ämne/källa:** Svenska kraftnäts avtal och villkor
- **Tillfälligt val tills svar finns:** Datum för ny handel (14/15 april 2026) och A38 XML 6.4 för FCR står i Svk/Nordic MMS-dokument som saknas.
- **Berörda fält (1 rader):** S08 X
- **Svar:** 

##### F-082
- **Fråga:** Använd tilldelat reglerobjekts-ID och dess anläggningslista. Knyt rätt BRP, anläggningsnamn, GS1-identitet, nätområde, elområde och realtidsmätningsstatus. SvK kan tilldela namn/ID. Avslutat ID kan inte återanvändas eller överlåtas.
- **Ämne/källa:** Svenska kraftnäts avtal och villkor
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-083
- **Fråga:** Guiden anger paketfönster M till M+1, 04.00 dagligen, ingen distribution om data inte rapporterats och inga väntade kvittenser för de distribuerade paketen. Detta är en egen distributionspolicy.
- **Ämne/källa:** Svenska kraftnäts avtal och villkor
- **Berörda fält (1 rader):** S04 X
- **Svar:** 

##### F-084
- **Fråga:** BRP rapporterar till SvK i MW per 15-minuterskvart senast D−1 16.00 och vid förändring fram till T−45 före leveranskvarten. Knyt egen förregistrerad objektidentitet. Rapportens avtalsnamn är Reglerobjektsplan. Ett aktivt meddelandeformat för den individuella BRP-vägen kräver avtalad teknisk profil. RECI rapporterar annan data.
- **Ämne/källa:** Svenska kraftnäts avtal och villkor
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-085
- **Fråga:** Uppföljning av utebliven S04-2 följer paketguidens 04.00 och regel om distribution när data rapporterats. 60→15-beskedet gäller tidsserier med båda versionerna.
- **Ämne/källa:** Svenska kraftnäts avtal och villkor
- **Berörda fält (1 rader):** S04 X
- **Svar:** 

##### F-086
- **Fråga:** BRP-index anger 5938–3 som gällande från 1 september 2026 och 5938–2 som tidigare. Samma ≥50 MW-kriterium finns i tidigare, aktuell och remitterad bilaga 2. Aktuell strukturblankett har samma bytes som V43. Remissen 5938–4 stängde 26 oktober 2026 och ändrar inte den här 50 MW-texten. Underlaget innehåller ingen bekräftad ny aktivering eller lösning av blankettens likhetsfråga.
- **Ämne/källa:** Svenska kraftnäts avtal och villkor
- **Tillfälligt val tills svar finns:** Manuellt läst (regeltext).
- **Berörda fält (1 rader):** UTILTS X
- **Svar:** 

##### F-087
- **Fråga:** Planvärdet är 15 minuters medeleffekt i MW för rätt förbrukningsreglerobjekt. Bilaga 1 utesluter Grundreglerobjekt i förbrukningsgrenen. Planfristen beräknas i aktuell tid men data tidsmärks i svensk normaltid året runt enligt §3.1. Reglerobjektsplan och E31 avräkningsvärden kräver egna vägar.
- **Ämne/källa:** Svenska kraftnäts avtal och villkor
- **Tillfälligt val tills svar finns:** Manuellt läst. H s.216 definierar bara reglerobjekt. Saknad källa: Svenska kraftnäts anvisning för planer och reglerobjekt (Bilaga 1 med förbrukningsreglerobjekt, 15-minuters medeleffekt i MW).
- **Berörda fält (1 rader):** E31 X
- **Svar:** 

##### F-088
- **Fråga:** Dela strukturen om anläggningstyp, elområde eller BRP skiljer, eller om bara den ena anläggningen har realtidsmätning. Pröva varje relevant anläggnings egna RO- och anmälningsgrenar. Exakt aritmetisk summa skapar inget gemensamt RO över dessa gränser.
- **Ämne/källa:** Svenska kraftnäts avtal och villkor
- **Tillfälligt val tills svar finns:** Manuellt läst. Delning av reglerobjekt per anläggningstyp, elområde och BRP finns inte i underlaget. Saknad källa: Svenska kraftnäts regler för reglerobjekt.
- **Berörda fält (1 rader):** UTILTS X
- **Svar:** 

##### F-089
- **Fråga:** Omfattning för elhandel eller ESCO Villkorad balans-/reservmarknad. Vad att verifiera i systemet Utbyte av planer, realtidsdata, bud, avrop och rapporter kräver den aktuella behörigheten för respektive produkt samt aktuell anslutnings- och marknadsspecifikation.
- **Ämne/källa:** Svenska kraftnäts avtal och villkor
- **Tillfälligt val tills svar finns:** Hela raden (behörighet för balans-/reservmarknad, planer, bud, avrop).
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-090
- **Fråga:** BRP ska anmäla varje kvalificerad anläggning. Vid strukturförändring ska uppgiften lämnas utan anmodan före första dagen i aktuell leveransmånad. Två separata reglerbara industrianläggningar 30 och 20 MW kvalificerar var för sig även när deras gemensamma 50 MW-RO ännu är öppet. Anmälan av nytt RO eller övertagande enligt §2.1 och strukturrapport enligt §2.2.2 är separata steg.
- **Ämne/källa:** Svenska kraftnäts avtal och villkor
- **Tillfälligt val tills svar finns:** BRP:s anmälan av reglerbara anläggningar (>5 MW, 50 MW-RO).
- **Berörda fält (1 rader):** UTILTS X
- **Svar:** 

##### F-091
- **Fråga:** Strukturera i samråd med SvK. SvK lämnar strukturrapport till BRP vid varje förändring i den gemensamma informationsstrukturen. BRP jämför med egna uppgifter och tar en felaktighet till den ursprungliga uppgiftslämnaren. För likhetsfallet behöver rapporten kunna knytas till de egna punkterna och abonnemanget. En ändring på eSett når inte denna bevisgräns.
- **Ämne/källa:** Svenska kraftnäts avtal och villkor
- **Tillfälligt val tills svar finns:** SvK:s rutin för strukturrapport till BRP.
- **Berörda fält (1 rader):** UTILTS X
- **Svar:** 

#### Källa som behövs: Sveriges rapportmall till EU

##### F-092
- **Fråga:** J35 anger 15 minuter. EIFS anger uppmätt eller registrerad energiupplösning och har uttryckliga bestämmelser om månadsmätvärden. Utgå från seriens faktiskt mätta upplösning och dess tillämpliga rapporteringsvillkor.
- **Ämne/källa:** Sveriges rapportmall till EU
- **Tillfälligt val tills svar finns:** Manuellt läst (regeltext).
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-093
- **Fråga:** Rapporten anger automatiserad kontroll vid inloggning, normalt med e-legitimation. Vilket autentiseringsprotokoll som används, exempelvis SAML, lämnas oreglerat i rapporten.
- **Ämne/källa:** Sveriges rapportmall till EU
- **Tillfälligt val tills svar finns:** Manuellt läst (regeltext).
- **Berörda fält (1 rader):** S03 X
- **Svar:** 

##### F-094
- **Fråga:** Sverige rapporterar steget som genomfört och ej integrerat i H40. Bedöm tid, omfattning och åtkomst. Rapporten anger ingen nationell standardlista för avvisningsorsaker. Intern rollöverföring kan ske inom samma nätföretag där funktionerna sammanfaller.
- **Ämne/källa:** Sveriges rapportmall till EU
- **Tillfälligt val tills svar finns:** Manuellt läst. Saknad källa: Sveriges rapportmall (cell H40).
- **Berörda fält (1 rader):** S08 X
- **Svar:** 

##### F-095
- **Fråga:** Kundens system är både producent och mottagare för modellsteget P. J12 anger vilka mätuppgifter som lämnas och K13 anger att Sverige saknar krav på ett separat dekrypteringsförfarande. Den fysiskt lagrade noten i C13 avgränsar vidare användning, behandling och överföring av bearbetningsbara uppgifter till utanför referensmodellen. Varken noten eller uppgiftslistan ändrar rapportens G12=No.
- **Ämne/källa:** Sveriges rapportmall till EU
- **Tillfälligt val tills svar finns:** Manuellt läst. Saknad källa: rapportmallens celler G12, J12, K13 och C13.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-096
- **Fråga:** Svensk rapport anger Yes. Behåll kundens autentisering i nätets kundkanal och knyt den till den återkallelse som kunden faktiskt får göra.
- **Ämne/källa:** Sveriges rapportmall till EU
- **Tillfälligt val tills svar finns:** Sveriges rapportsvar "Yes" för steget slutkund → tillståndsadministratör.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-097
- **Fråga:** Bedöm vilka uppgifter nätet behöver för att verifiera kund och mätargränssnitt. Rapporten anger identifiering före aktivering. Kundens begäran om lokalt flöde har en egen process.
- **Ämne/källa:** Sveriges rapportmall till EU
- **Tillfälligt val tills svar finns:** Uppgifter för aktiveringsbegäran av kundgränssnitt enligt svensk rapport.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-098
- **Fråga:** Sverige rapporterar No och NA. K42 förklarar att nätföretaget har båda rollerna och att kommunikationen sker inom samma kundportal. Hantera begärans utfall i den gemensamma processen. L42 har inget införandedatum.
- **Ämne/källa:** Sveriges rapportmall till EU
- **Tillfälligt val tills svar finns:** Sveriges rapportsvar No/NA i K42/L42.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-099
- **Fråga:** Rapporten mappar flera tekniska och administrativa roller till nätoperatören. Pröva varje ansvar enligt EU och den verkliga rollen. Några aktörsrader anger ett publicerat Vattenfallsexempel.
- **Ämne/källa:** Sveriges rapportmall till EU
- **Tillfälligt val tills svar finns:** Sveriges rollmappning i rapportens Table I och II.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-100
- **Fråga:** J19 anger samma autentiseringsprincip för konsument och företag. Kontrollera därefter rätt kund och berörd organisations behöriga företrädare.
- **Ämne/källa:** Sveriges rapportmall till EU
- **Tillfälligt val tills svar finns:** manuellt läst; omgång T5-4; saknad källa: Sveriges rapport till kommissionen enligt (EU) 2023/1162 (SE_template for reporting.xlsx) finns inte i underlaget; EU 2023/1162 finns i sfs/ men avgör inte rapportcellerna.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-101
- **Fråga:** J52 anger att kommunikationen sker i kundportalen. Koppla återkopplingen till den aktuella begäran. Rapporten anger ingen särskild transportkvittens, extern mottagare eller meddelandekod för portalfelet.
- **Ämne/källa:** Sveriges rapportmall till EU
- **Tillfälligt val tills svar finns:** manuellt läst; omgång T5-4; saknad källa: Sveriges rapport till kommissionen enligt (EU) 2023/1162 (SE_template for reporting.xlsx) finns inte i underlaget; EU 2023/1162 finns i sfs/ men avgör inte rapportcellerna.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-102
- **Fråga:** Sverige rapporterar Ediel push och felmeddelande till berättigad part om sändning misslyckas. J60 säger No på frågan om slutkunden underrättas om just det sändningsfelet. Välj rätt UTILTS och kvittens i egen anvisning. Skilj detta från kundens tillståndsbesked.
- **Ämne/källa:** Sveriges rapportmall till EU
- **Tillfälligt val tills svar finns:** manuellt läst; omgång T5-4; saknad källa: Sveriges rapport till kommissionen enligt (EU) 2023/1162 (SE_template for reporting.xlsx) finns inte i underlaget; EU 2023/1162 finns i sfs/ men avgör inte rapportcellerna; Ediel-underlaget anger inget meddelande för steget.
- **Berörda fält (1 rader):** UTILTS X
- **Svar:** 

##### F-103
- **Fråga:** Svensk rapport anger Yes. Ge kunden valideringsresultat och tydligt skäl vid ogiltig begäran enligt EU-steget. Detta är nätets egen kundkanal.
- **Ämne/källa:** Sveriges rapportmall till EU
- **Tillfälligt val tills svar finns:** manuellt läst; omgång T5-4; saknad källa: Sveriges rapport till kommissionen enligt (EU) 2023/1162 (SE_template for reporting.xlsx) finns inte i underlaget; EU 2023/1162 finns i sfs/ men avgör inte rapportcellerna.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-104
- **Fråga:** Informera kunden i portalen om varför den begärda dataleveransen inte godkänns. Rapportens J45 bekräftar skyldigheten att ange skäl. Detta är ett annat resultat än identifieringskontrollen i steg 1.4.
- **Ämne/källa:** Sveriges rapportmall till EU
- **Tillfälligt val tills svar finns:** manuellt läst; omgång T5-4; saknad källa: Sveriges rapport till kommissionen enligt (EU) 2023/1162 (SE_template for reporting.xlsx) finns inte i underlaget; EU 2023/1162 finns i sfs/ men avgör inte rapportcellerna (cell J45).
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-105
- **Fråga:** Slutkunden tar fram nätföretagets kontaktuppgifter från nätavtalet eller fakturan. EU-referensen anger behörig myndighet som informationsproducent och slutkunden som mottagare. F9 anger att något referensobjekt för utbytet saknas. Det svenska exemplet anger var kunden får uppgiften.
- **Ämne/källa:** Sveriges rapportmall till EU
- **Tillfälligt val tills svar finns:** manuellt läst; omgång T5-4; saknad källa: Sveriges rapport till kommissionen enligt (EU) 2023/1162 (SE_template for reporting.xlsx) finns inte i underlaget; EU 2023/1162 finns i sfs/ men avgör inte rapportcellerna (exemplet om nätavtal/faktura, F9).
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-106
- **Fråga:** O är rådatapaketet. P avser bearbetningsbara data i nästa steg. För 6.3 anger den svenska rapporten No och specificerar flera P-attribut bara som ej angivna i regleringen.
- **Ämne/källa:** Sveriges rapportmall till EU
- **Tillfälligt val tills svar finns:** manuellt läst; omgång T5-4; saknad källa: Sveriges rapport till kommissionen enligt (EU) 2023/1162 (SE_template for reporting.xlsx) finns inte i underlaget; EU 2023/1162 finns i sfs/ men avgör inte rapportcellerna (No-status för 6.3).
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-107
- **Fråga:** Tillämpligt scenario: Rapporterade No, NA och tomma procedurstatusar; Exakt underlag: Knyt bland annat III.3 3.1/3.2/3.5 och III.4 4.5/4.7–4.9 till en konkret regel eller dokumenterad motpartsprocess.; Flik i matrisen: Gränsfall för mätdata v49
- **Ämne/källa:** Sveriges rapportmall till EU
- **Tillfälligt val tills svar finns:** manuellt läst; omgång T5-5; saknad källa: Sveriges rapport (SE_template for reporting.xlsx) med procedurstatusar för tabell III.3–III.4.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-108
- **Fråga:** Portalen visar de mätpunkter som hör till kunden. Kunden kan välja de egna punkter vars uppgifter ska hämtas. Redovisa mätvärden separat per anläggningsidentitet i leveransen.
- **Ämne/källa:** Sveriges rapportmall till EU
- **Tillfälligt val tills svar finns:** Sveriges rapportmall (SE_template for reporting.xlsx).
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-109
- **Fråga:** Publicerat G9 är No. K9 beskriver att tillgången ska avslutas när avtalet upphör och att det sker via meddelande till nätet. Behåll den egna triggern i EU-förfarandet. Lägg ingen artificiell väntan eller kundbegäran före avsändandet.
- **Ämne/källa:** Sveriges rapportmall till EU
- **Tillfälligt val tills svar finns:** Sveriges rapportmall (celler G9/K9).
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-110
- **Fråga:** Sverige rapporterar ingen separat avisering eftersom nätföretaget också är tillståndsadministratör. Återkalla berörda tillstånd i enlighet med faktisk punkttilldelning. I är det tryckta stegets informations-ID.
- **Ämne/källa:** Sveriges rapportmall till EU
- **Tillfälligt val tills svar finns:** Sveriges rapportmall.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-111
- **Fråga:** Sverige rapporterar No och NA. K47 anger att sammanställningen sker inom en och samma nätföretagsplattform. J47 innehåller bara blanktecken och L47 har inget införandedatum. Leveransskyldigheten i steg 1.12 gäller.
- **Ämne/källa:** Sveriges rapportmall till EU
- **Tillfälligt val tills svar finns:** Sveriges rapportmall (J47/K47/L47).
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

#### Källa som behövs: UTILTS 25-A-5

##### F-112
- **Fråga:** Fysisk fältväg: SG11/STS/C601/9015; Fältnummer som tryckt: 535(ommöjligt); Förekomst: 1; Jämförelse: Enbart U3
- **Ämne/källa:** UTILTS 25-A-5
- **Tillfälligt val tills svar finns:** Jämförelsen gäller UTILTS 25-A-3 (U3), som inte finns i underlaget; U 25-A-5 har bara revisionsnotering om fält 535.
- **Berörda fält (1 rader):** UTILTS X
- **Svar:** 

##### F-113
- **Fråga:** Tabellgrupp: Mätning och avräkning; Fält: 534; Typ: E66; Status i U3: -; Fysisk fältväg: SG6/RFF+BD/C506/1154; Tryckt jämförelse: Cell enbart i U3
- **Ämne/källa:** UTILTS 25-A-5
- **Tillfälligt val tills svar finns:** Cell som bara finns i UTILTS 25-A-3; U3 saknas i underlaget.
- **Berörda fält (1 rader):** UTILTS 534
- **Svar:** 

##### F-114
- **Fråga:** Fysisk fältväg: SG11/STS/C556/9013; Fältnummer som tryckt: 535; Förekomst: 1; Jämförelse: Enbart U3
- **Ämne/källa:** UTILTS 25-A-5
- **Tillfälligt val tills svar finns:** UTILTS-anvisningen revision 3 (U3).
- **Berörda fält (1 rader):** UTILTS X
- **Svar:** 

#### Källa som behövs: UTILTS-anvisning 25.A r3 (äldre utgåva)

##### F-115
- **Fråga:** Bevara samma funktionsgräns för de aktuella E5SE5A-utgåvorna enligt gällande guide. Byt inte statusregeln mot en antagen äldre upplaga på grund av att samma UNH-association används.
- **Ämne/källa:** UTILTS-anvisning 25.A r3 (äldre utgåva)
- **Tillfälligt val tills svar finns:** Jämförelse mellan 2024-utgåvan, r3 och r5 av UTILTS-guiden; endast 25-A-5 finns i underlaget.
- **Berörda fält (1 rader):** UTILTS X
- **Svar:** 

##### F-116
- **Fråga:** Område: Historiska mätar- och energikontroller; Ansvar: Mottagare och sändare; Villkor: Rätt guideoriginal är styrkt till det faktiska behandlingsfallet.; Bygghantering: R3 har äldre kontrolltext i Bilaga 2. R5 utesluter kontroll mellan mätarställning och energivolym och har E19 utgången. R5 förlägger angivna energikontroller E97/E98/E90 till E30 och aggregat där villkoren gäller.; Tillämpningsgrä
- **Ämne/källa:** UTILTS-anvisning 25.A r3 (äldre utgåva)
- **Tillfälligt val tills svar finns:** Manuellt läst (regeltext); r3 finns inte i underlaget.
- **Berörda fält (1 rader):** UTILTS X
- **Svar:** 

##### F-117
- **Fråga:** Inget ändrat E31-bygge. F534 och aktiva S08-grenar återinförs inte genom den generiska RFF/BD-listan.
- **Ämne/källa:** UTILTS-anvisning 25.A r3 (äldre utgåva)
- **Tillfälligt val tills svar finns:** Manuellt läst (regeltext).
- **Berörda fält (1 rader):** UTILTS 534
- **Svar:** 

##### F-118
- **Fråga:** Använd källans egna observationstypsfält vid historisk tolkning. Produktbokens generiska värdeklassning avgör ingen ny fysisk variant.
- **Ämne/källa:** UTILTS-anvisning 25.A r3 (äldre utgåva)
- **Tillfälligt val tills svar finns:** Manuellt läst (regeltext).
- **Berörda fält (1 rader):** S08 516
- **Svar:** 

##### F-119
- **Fråga:** Tabellgrupp: Mätning och avräkning; Fält: 534; Typ: S05; Status i U3: -; Fysisk fältväg: SG6/RFF+BD/C506/1154; Tryckt jämförelse: Cell enbart i U3
- **Ämne/källa:** UTILTS-anvisning 25.A r3 (äldre utgåva)
- **Tillfälligt val tills svar finns:** Manuellt läst (regeltext).
- **Berörda fält (1 rader):** UTILTS 534
- **Svar:** 

##### F-120
- **Fråga:** Följ svensk r3 för svenskt historiskt S08. Bind F511, F532 och områdes- och aktörsvillkor till svenska tabellen. AGG-exemplet visar PIA och DTM+368.
- **Ämne/källa:** UTILTS-anvisning 25.A r3 (äldre utgåva)
- **Tillfälligt val tills svar finns:** Manuellt läst U s.6. S08-tabellerna finns bara i r3. Saknad källa: UTILTS-anvisning 25.A.3 (r3) för historiskt S08.
- **Berörda fält (1 rader):** S08 260b
- **Svar:** 

##### F-121
- **Fråga:** Jämförbara svenska 123 statusceller oförändrade. Enda borttagna raden är F534, redan streck i r3:s båda egna mätkolumner.
- **Ämne/källa:** UTILTS-anvisning 25.A r3 (äldre utgåva)
- **Tillfälligt val tills svar finns:** Manuellt läst. Jämförelsen mot r3:s statusceller kräver UTILTS 25.A.3 (r3), som saknas.
- **Berörda fält (1 rader):** UTILTS 534
- **Svar:** 

##### F-122
- **Fråga:** Placera orsakstexten i C556/9012 enligt elementordningen vid den historiska tolkningen. Behåll källornas exakta exempel och notera fältpositionsavvikelsen.
- **Ämne/källa:** UTILTS-anvisning 25.A r3 (äldre utgåva)
- **Tillfälligt val tills svar finns:** S08-tabellerna i r3 och fältpositionen C556/9012.
- **Berörda fält (1 rader):** S08 X
- **Svar:** 

##### F-123
- **Fråga:** För månadsmätt stående heltal används tolerans 1 vid konstant 1, annars konstantens belopp. För tim/kvart används den kvalificerade upplösningen enligt exemplen och den sista föränderliga siffran. Källans två exempel ger 7140 ±10 och 23456,7 ±0,1. Fastställ tolerans för egen mätare och bedöm på nytt vid byte eller förändring.
- **Ämne/källa:** UTILTS-anvisning 25.A r3 (äldre utgåva)
- **Tillfälligt val tills svar finns:** Toleransregler för registervärden (7140 ±10, 23456,7 ±0,1).
- **Berörda fält (1 rader):** UTILTS X
- **Svar:** 

##### F-124
- **Fråga:** Håll den lokala XOR-kontrollen i r3:s egna observationsgrupp och behåll S16:s textvillkor.
- **Ämne/källa:** UTILTS-anvisning 25.A r3 (äldre utgåva)
- **Tillfälligt val tills svar finns:** r3:s S08-regler.
- **Berörda fält (1 rader):** S08 535
- **Svar:** 

##### F-125
- **Fråga:** Fysisk fältväg: SG11/STS/C556/9012; Fältnummer som tryckt: 536; Förekomst: 1; Jämförelse: Enbart U3
- **Ämne/källa:** UTILTS-anvisning 25.A r3 (äldre utgåva)
- **Tillfälligt val tills svar finns:** manuellt läst; omgång T5-4; saknad källa: U 25.A r3 (jämförelsen "enbart U3" kan inte prövas). I r5 har fälten 535–538 utgått (U 25.A-5 s.6).
- **Berörda fält (1 rader):** UTILTS X
- **Svar:** 

##### F-126
- **Fråga:** Välj F537 i QTY+194 för accepterad eller F538 i QTY+195 för ej accepterad budvolym för just observationen. För ej accepterad volym kan F535 anges med STS+14 och S16 för överhoppat bud. Med orsakskod krävs F536 orsakstext i egen C556/9012.
- **Ämne/källa:** UTILTS-anvisning 25.A r3 (äldre utgåva)
- **Tillfälligt val tills svar finns:** manuellt läst; omgång T5-4; saknad källa: U 25.A r3 (S08-reglerna). Enligt U 25.A-5 s.6 upphör S08 efter 2026-04-14 och fälten 535–538 har utgått.
- **Berörda fält (1 rader):** S08 537
- **Svar:** 

##### F-127
- **Fråga:** Fält 534 i S07: -; väg SG5/SG6/RFF+BD/C506/1154; format an..70, C506/1153=BD och 1154 ej blankt i historiskt S08. Utelämna 534 i S07 enligt egen tryckt streckcell. Eventuella noter för andra varianter tillämpas i deras eget omfång.
- **Ämne/källa:** UTILTS-anvisning 25.A r3 (äldre utgåva)
- **Tillfälligt val tills svar finns:** manuellt läst; omgång T5-4; saknad källa: U 25.A r3 s.58. I r5 står 534 inte i fälttabellerna; s.8: "Det är endast i meddelandetyp S08 som referens till budidentitet, fält 534, används."
- **Berörda fält (1 rader):** S02 534
- **Svar:** 

##### F-128
- **Fråga:** Behåll historiskt BPI i r3 och lämna aktiv r5-profil till verifierad motpart eller förtydligande. Använd separat XML-villkor där eget paket stödjer det.
- **Ämne/källa:** UTILTS-anvisning 25.A r3 (äldre utgåva)
- **Tillfälligt val tills svar finns:** manuellt läst; omgång T5-5; saknad källa: U 25.A r3 (historiskt BPI); den aktiva r5-profilen anges inte i raden.
- **Berörda fält (1 rader):** UTILTS 311
- **Svar:** 

##### F-129
- **Fråga:** Bevara r3-exemplet som historisk EDIFACT och följ separat XML-flödesregel för den angivna FCR-processen.
- **Ämne/källa:** UTILTS-anvisning 25.A r3 (äldre utgåva)
- **Tillfälligt val tills svar finns:** manuellt läst; omgång T5-5; saknad källa: XML-flödesregeln för FCR-processen (eSett/Svk) och U 25.A r3.
- **Berörda fält (1 rader):** S08 535
- **Svar:** 

##### F-130
- **Fråga:** Behåll aktuella katalograden som tryckt historik. För historisk r3-tråd styr F537/F538 och egen budprocess. Generisk produktpost F516 räcker inte för att välja S08:s fysiska kvantitetsfält.
- **Ämne/källa:** UTILTS-anvisning 25.A r3 (äldre utgåva)
- **Tillfälligt val tills svar finns:** UTILTS r3 med S08 (r5 saknar S08).
- **Berörda fält (1 rader):** S08 537
- **Svar:** 

##### F-131
- **Fråga:** Tabellgrupp: Mätning och avräkning; Fält: 534; Typ: E31; Status i U3: -; Fysisk fältväg: SG6/RFF+BD/C506/1154; Tryckt jämförelse: Cell enbart i U3
- **Ämne/källa:** UTILTS-anvisning 25.A r3 (äldre utgåva)
- **Tillfälligt val tills svar finns:** UTILTS-anvisning r3 (U3).
- **Berörda fält (1 rader):** UTILTS 534
- **Svar:** 

#### Källa som behövs: eSett/NBS-dokumentation

##### F-132
- **Fråga:** Utbudsbladet för november 2026 beskriver struktur och tidsserier per intervall. Marknadsaktörens rätt och datafamilj väljs för den egna tjänsten. Underlagen dokumenterar inget exakt HTTP-svar eller schema vid tomt giltigt intervall. Ingen 200/204/404-gren läggs till E73/E74 eller till REST utan endpointens offentliga kontrakt.
- **Ämne/källa:** eSett/NBS-dokumentation
- **Tillfälligt val tills svar finns:** eSett:s utbudsblad november 2026 och Information Service/REST-kontrakt finns inte i underlaget.
- **Berörda fält (1 rader):** E73 X
- **Svar:** 

##### F-133
- **Fråga:** Nätet ska fortfarande rätta och rapportera relevant underlag enligt EIFS. En redan skapad och skickad eSett-faktura görs normalt inte om. Källan anger eSett-fel eller extraordinära omständigheter som undantag, i övrigt bilateral hantering enligt nationella regler. Spara rapportversion, stängd period och fakturastatus separat.
- **Ämne/källa:** eSett/NBS-dokumentation
- **Tillfälligt val tills svar finns:** Regeln om att eSett-faktura normalt inte görs om står i eSett:s handbok, som inte finns i underlaget. Handboken (H s.207) definierar bara balansavräkning.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-134
- **Fråga:** Använd elleverantör RE, MGA, förbrukningstyp och giltighet. NBS anger särskild BRP-kombination per månad för svensk schablonavräkning. ECP publicerar ingående NBS-CONI och NBS-ACK-CONI för struktur samt utgående Consumption MEC Active/Delta. Bevara egen strukturstatus och bevis för leveransperioden.
- **Ämne/källa:** eSett/NBS-dokumentation
- **Tillfälligt val tills svar finns:** NBS-CONI, NBS-ACK-CONI och Consumption MEC Active/Delta beskrivs i eSett:s dokumentation som saknas i underlaget.
- **Berörda fält (1 rader):** UTILTS X
- **Svar:** 

##### F-135
- **Fråga:** Dokumenttypen är E31 och EnergyBusinessProcess är E44. Rollen, partidentiteterna och ECP-profilen konfigureras för sin riktning.
- **Ämne/källa:** eSett/NBS-dokumentation
- **Berörda fält (1 rader):** E31 X
- **Svar:** 

##### F-136
- **Fråga:** Rapportera Z01 (Normal) från leveransdagen. Välj serie och MEC enligt den giltiga strukturen i eSett.
- **Ämne/källa:** eSett/NBS-dokumentation
- **Berörda fält (1 rader):** Z02 X
- **Svar:** 

##### F-137
- **Fråga:** Avläst: NBS 5.6 EN §5.4.3.3 säger svensk sammanlagd produktion <1 MW per RE, produktionstyp och MGA. Den informella svenska översättningens motsvarande Sverige-mening säger per elnätsföretag och nätavräkningsområde.; Dom: Använd avtalsgrundens EN för eSett-dimensionerna. EIFS har eget krav på per elleverantör/BRP och typ. Gör inte nätägarens id till ensam gruppnyckel för en svensk aggregerad produ
- **Ämne/källa:** eSett/NBS-dokumentation
- **Tillfälligt val tills svar finns:** Manuellt läst (regeltext); i underlaget finns bara TGT-handledningen för NBS.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-138
- **Fråga:** E02 tillsammans med A04 kan beskriva vanlig uppmätt förbrukning. E01/A04 beskriver total profilerad förbrukning och E01/A15 profilerade nätförluster. Svensk profilavräknad XML kräver BRP enligt §5.2.2. BRS rad 1.5 DSO→elleverantör och 1.6 DSO→BRP ligger utanför eSett. E01 märker inte en svensk PLSI/LPRI/FLSI-rutt eller en faktisk aktiv objektserie.
- **Ämne/källa:** eSett/NBS-dokumentation
- **Tillfälligt val tills svar finns:** Manuellt läst (regeltext).
- **Berörda fält (1 rader):** E31 X
- **Svar:** 

##### F-139
- **Fråga:** PLSI tar S03 preliminära månadsandelar per BRP/MGA och typ. LPRI tar E31/E44 kvartens områdesprofil per MGA. FLSI tar E31/E43 slutliga månadsandelar per BRP/MGA och typ. De är tre separata EDIFACT-flöden i Basse. Basse trycker E5SE1B revision 12. E5SE5A:s svenska wireguide kan inte ensam styrka vilken revision eSett har aktiverat.
- **Ämne/källa:** eSett/NBS-dokumentation
- **Tillfälligt val tills svar finns:** Manuellt läst (regeltext).
- **Berörda fält (1 rader):** S03 X
- **Svar:** 

##### F-140
- **Fråga:** Använd avsändarunik TimeSeries ID, en MGA per serie, E17 och korrekt BusinessType (A04, A72 eller B28 i respektive fastställd svensk klass). Det publicerade eSett-exemplet för E02 förmedlar RE som BalanceSupplier; håll verifierad RBR i strukturen. BRS:s separata BalanceResponsible-element är villkorligt och tabellen kräver det för svensk schablonavräkning. Rapportvärden är energi i kWh eller MWh. 
- **Ämne/källa:** eSett/NBS-dokumentation
- **Tillfälligt val tills svar finns:** Manuellt läst (regeltext).
- **Berörda fält (1 rader):** UTILTS X
- **Svar:** 

##### F-141
- **Fråga:** eSett anger REST-produktionsstart 6 oktober 2026 och parallellgång med SOAP till maj 2027. SOAP:s NoDataFound är dokumenterat i den separata Information Service-guiden. UTILTS E73/E74 har egen Ediel-svarskedja.
- **Ämne/källa:** eSett/NBS-dokumentation
- **Tillfälligt val tills svar finns:** Manuellt läst (regeltext).
- **Berörda fält (1 rader):** UTILTS X
- **Svar:** 

##### F-142
- **Fråga:** Tillämpligt scenario: V44-B11 · G02; Exakt underlag: Knyt PLSI, LPRI eller FLSI till rätt roll, period, avtal och kvitto. Styrk exakt produkt, mottagare och frist för handbokens särredovisade kvartsmätta månadsvolym.; Flik i matrisen: Byggfacit E31 S03 S04 och E74
- **Ämne/källa:** eSett/NBS-dokumentation
- **Tillfälligt val tills svar finns:** Manuellt läst (regeltext).
- **Berörda fält (1 rader):** E31 X
- **Svar:** 

##### F-143
- **Fråga:** Beslut, frist och förväntat utfall eSett 5.6 tabell 6 ger nätägaren 10 dagar efter leveransdagen i Sverige för konsumtion i MGA, sammanslagen produktion i MGA, produktionsenhet och PU–RE-relation när deras krav är uppfyllda. Behörig RE, MGA och giltig RBR för konsumtion eller produktion kontrolleras per strukturtyp. MGA Imbalance Retailer har separat första giltighetsdag tidigast dagen efter ändri
- **Ämne/källa:** eSett/NBS-dokumentation
- **Tillfälligt val tills svar finns:** Manuellt läst. Raden bygger på eSett NBS Handbook 5.6 tabell 6 (10 dagar, MGA Imbalance Retailer). Saknad källa: eSett NBS Handbook 5.6.
- **Berörda fält (1 rader):** PRODAT X
- **Svar:** 

##### F-144
- **Fråga:** MeteringPointType E18, SettlementMethodType E02 och BusinessType A01. Identifiera serie, part och nätavräkningsområde enligt profilens egna fält.
- **Ämne/källa:** eSett/NBS-dokumentation
- **Tillfälligt val tills svar finns:** Manuellt läst. MeteringPointType E18, SettlementMethodType E02 och BusinessType A01 hör till NBS BRS. Saknad källa: NBS BRS v4r8B och eSett:s ECP-lista.
- **Berörda fält (1 rader):** E31 X
- **Svar:** 

##### F-145
- **Fråga:** eSett anger helavvisning vid innehållsfel och återföring av fel via ACK eller Online Service. För E73/E74 enligt U5 är mottagaren i stället nätägaren i rätt roll. Tillämpa eSett:s särregel endast när kanalen faktiskt har den rollen och är vald, och håll den skild från BASSE:s paketdistribution.
- **Ämne/källa:** eSett/NBS-dokumentation
- **Tillfälligt val tills svar finns:** Manuellt läst. Helavvisning och återföring via ACK/Online Service och BASSE:s inkommande EDIFACT-kanal finns inte i underlaget. Saknad källa: eSett-dokumentation och BASSE Kom §3.8.
- **Berörda fält (1 rader):** E73 X
- **Svar:** 

##### F-146
- **Fråga:** Kontrollera aktiv DSO i MGA, MGA knutet till rätt MBA, aktiv RE, tillämplig BRP/RBR och rätt consumption MEC med typ och giltighet för leveransperioden. DSO håller strukturen, eSett validerar och aggregerar mot BRP. En annan levande serie kan inte ersätta en ogiltig egen serie bara genom ett formatbyte.
- **Ämne/källa:** eSett/NBS-dokumentation
- **Tillfälligt val tills svar finns:** Manuellt läst. MGA/MBA/RE/RBR/MEC-validering är eSett:s strukturregler. Saknad källa: eSett NBS Handbook 5.6.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-147
- **Fråga:** Dela tidsperioden i två separata meddelanden eller två tidsserier i samma meddelande. Knyt Z02 respektive Z01 till sin delperiod. Undvik överlapp och bortfall.
- **Ämne/källa:** eSett/NBS-dokumentation
- **Tillfälligt val tills svar finns:** Manuellt läst. Bytet mellan Z02 och Z01 från 2026-11-01 finns inte i P, U, H eller produktlistan. Saknad källa: det meddelande (eSett/Svk) som anger kodbytet 2026-11-01.
- **Berörda fält (1 rader):** Z02 X
- **Svar:** 

##### F-148
- **Fråga:** Välj faktiskt dataflöde. RECI och MGXI är XML-flöden i eSett:s kommunikationsguide. PLSI (preliminära S03), LPRI (E31 E44 profil) och FLSI (slutliga E31 E43) anges som UTILTS EDIFACT i samma guide.
- **Ämne/källa:** eSett/NBS-dokumentation
- **Tillfälligt val tills svar finns:** Manuellt läst. RECI, MGXI, PLSI, LPRI och FLSI står i eSett:s kommunikationsguide. Saknad källa: eSett Communication Guide/BASSE.
- **Berörda fält (1 rader):** UTILTS X
- **Svar:** 

##### F-149
- **Fråga:** MEASUREMENT_TYPE E01 tillsammans med CONSUMPTION_TYPE A04 betyder Profiled General. E01/A15 betyder Profiled Grid Losses. Dimensionerna ligger i eSetts utgående datapaket. De är skilda från ett inkommande RECI-fält och från svensk UTILTS PIA. Det äldre publika generiska GDP-exemplet är PT1H med platshållare, ingen bekräftelse av aktiv kvartfil.
- **Ämne/källa:** eSett/NBS-dokumentation
- **Tillfälligt val tills svar finns:** Manuellt läst. MEASUREMENT_TYPE/CONSUMPTION_TYPE i eSett:s datapaket finns inte i underlaget. Saknad källa: eSett:s beskrivning av datapaket (GDP).
- **Berörda fält (1 rader):** UTILTS X
- **Svar:** 

##### F-150
- **Fråga:** Gällande 5938–3 anger uppdatering till 45 minuter före leveranskvartens start. Remissen föreslår ett eget framtida intradagsskifte med 30 minuters stängningstid innan 25-minutersstycket ersätter 45-minutersstycket. För en eventuell ny driftregel krävs publicerad slutversion och det praktiska införandebeskedet för intradagsändringen.
- **Ämne/källa:** eSett/NBS-dokumentation
- **Tillfälligt val tills svar finns:** Manuellt läst. Saknad källa: Svenska kraftnäts avtal 5938-3 och remissen om 30/25 minuter. (H s.63 gäller eSett:s stängning, inte RO-planfristen.)
- **Berörda fält (1 rader):** UTILTS X
- **Svar:** 

##### F-151
- **Fråga:** Tillämpa NBS egna serier, rapportörer och motparter. Förarbetet beskriver ordinarie inrapportering via leverantörens BRP. Särskild ekonomisk kompensation för energidelning behöver separat stöd.
- **Ämne/källa:** eSett/NBS-dokumentation
- **Tillfälligt val tills svar finns:** Manuellt läst. Saknad källa: propositionen om energidelning och NBS-texten om kompensation.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-152
- **Fråga:** Fråga: NBS XML och direktrapportering; Korsreferens: V17; NBS godkännandefall; NBS XML scheman; Vad som ska verifieras: Välj roller, namespaces, XSD-versioner och tillämpliga fältvillkor enligt avräkningsutbytet. Kräv portalens utfall per meddelandetyp och korrekt registrering hos eSett.; Status eller begränsning: Svenska prov och schemarötter kartlagda. Nio äldre XML-original har validerats med e
- **Ämne/källa:** eSett/NBS-dokumentation
- **Tillfälligt val tills svar finns:** Manuellt läst. Saknad källa: NBS BRS v4r8B och NBS XML-scheman (XSD).
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-153
- **Fråga:** Fråga: eSett, S04, S01/BSP och S05; Läge: Namngivna distributionsprofiler källstyrkta; Vad som behöver beläggas: Aktivt UNH/BPI och abonnemang per motpart, svenska S01/DGG-rutten samt exakt bilateral S05.; Flik i matrisen: Request, eSett och BSP
- **Ämne/källa:** eSett/NBS-dokumentation
- **Tillfälligt val tills svar finns:** Manuellt läst. Aktivt UNH/BPI och abonnemang per motpart för S04/S01/S05 hos eSett finns inte i underlaget. Saknad källa: eSett/Basse distributionsprofiler.
- **Berörda fält (1 rader):** S04 311
- **Svar:** 

##### F-154
- **Fråga:** Information Service Guide 8 september 2025 §2.5 PDF12 anger SOAP Fault NoDataFound när inga data finns för begärt tidsintervall, separat från InsufficientPrivileges. Basse Communications §5.1 PDF37 anger ENTSO-E Status Request Document 2.0 i egen Web Service.
- **Ämne/källa:** eSett/NBS-dokumentation
- **Tillfälligt val tills svar finns:** Manuellt läst. Saknad källa: eSett Information Service Guide (2025-09-08) och Basse Communications §5.1.
- **Berörda fält (1 rader):** E73 X
- **Svar:** 

##### F-155
- **Fråga:** Tidigare Minor använder ProductionType Z02 före leveransdygn 1 november 2026 och Z01 från det dygnet. Dela en korsande period i två meddelanden eller två serier med varsitt intervall.
- **Ämne/källa:** eSett/NBS-dokumentation
- **Tillfälligt val tills svar finns:** Manuellt läst. ProductionType Z02/Z01 och bytet 2026-11-01 finns inte i underlaget. Saknad källa: eSett-meddelandet om ändringen.
- **Berörda fält (1 rader):** E31 X
- **Svar:** 

##### F-156
- **Fråga:** Tillämpligt scenario: Kompatibla flera punkter vid exakt 50 MW; Exakt underlag: Ange vilka punkter som ingår, elområde, BRP, typ, utrustning för realtidsmätning, samma effektgrund och värde samt giltig identitet och rapportkategori per kanal. Ange vem som tar emot strukturrapporten och vilket faktiskt svar som godkänner den.; Flik i matrisen: Regler för UTILTS v47
- **Ämne/källa:** eSett/NBS-dokumentation
- **Tillfälligt val tills svar finns:** Manuellt läst. Saknad källa: Svenska kraftnäts kommande BRP-avtal bilaga 2 och eSett-besked om struktur vid flera punkter kring 50 MW.
- **Berörda fält (1 rader):** UTILTS X
- **Svar:** 

##### F-157
- **Fråga:** Nätavgift och uppmätt energi följer sina egna grunder. Ei beskriver bestående balansansvar för uttagspunkten. NBS-handboken beskriver ordinarie rapportering per aktör och mätserie.
- **Ämne/källa:** eSett/NBS-dokumentation
- **Tillfälligt val tills svar finns:** Manuellt läst elmarknadslagen 14 kap. 6 §. Ei:s beskrivning av bestående balansansvar och NBS-handboken saknas. Saknad källa: Ei:s vägledning om energidelning och eSett NBS Handbook.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-158
- **Fråga:** Använd historiskt utdrag och bevara dess plats för marginalpris, budkvantiteter och referens.
- **Ämne/källa:** eSett/NBS-dokumentation
- **Tillfälligt val tills svar finns:** Manuellt läst. Historiskt utdrag med marginalpris och budkvantiteter finns inte i underlaget. Saknad källa: det historiska S08/eSett-utdraget som raden avser.
- **Berörda fält (1 rader):** S08 X
- **Svar:** 

##### F-159
- **Fråga:** Område Framtida svensk intradag och eventuell separat bilateral stängning Operativ tolkning och verifierbart utfall SvK:s beslutade införande av 30 minuter på intradagsmarknaden är 9 mars 2027 för svenska budområden, inre svenska gränser och gränser mot Finland respektive Litauen. Övriga förbindelser rullas ut senare enligt SvK. H anger också en planerad ändring från 45 till 25 minuter för bilater
- **Ämne/källa:** eSett/NBS-dokumentation
- **Tillfälligt val tills svar finns:** 30 minuters intradag från 9 mars 2027 och ändring 45→25 minuter för bilateral rapportering.
- **Berörda fält (1 rader):** PRODAT X
- **Svar:** 

##### F-160
- **Fråga:** A04 för vanlig förbrukning, A72 för avkopplingsbar last, B28 för Large installation consumption. Använd E02 Non-profiled, E17 Consumption och PT15M i den svenska kvartsmätta grenen. A04 kan även användas i andra fall med egna settlement-/assetfält, så kontrollera hela tuplen.
- **Ämne/källa:** eSett/NBS-dokumentation
- **Tillfälligt val tills svar finns:** A04/A72/B28, E02, E17, PT15M i NBS XML.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-161
- **Fråga:** Fysiskt 0..1. XSD ger Z01 och Z02. Välj kod efter varje leveransintervall när den tidigare Minor-strukturen växlar.
- **Ämne/källa:** eSett/NBS-dokumentation
- **Tillfälligt val tills svar finns:** Fysiskt 0..1 och Z01/Z02 i E31-XSD (ebIX 2014pB).
- **Berörda fält (1 rader):** E31 X
- **Svar:** 

##### F-162
- **Fråga:** 5938–3 gäller från 1 september 2026. Byteidentiska avtal, /2702 och NBS 5.6 har lästs om från officiella URL. NMEG:s gällande publicerade BRS är 4.8.B den 16 oktober 2026. Septemberpaketet innehåller 4r8A och tidigare XSD-utgåva. Separera aktuell affärsspecifikation och publicerat schemas läsbevis.
- **Ämne/källa:** eSett/NBS-dokumentation
- **Tillfälligt val tills svar finns:** Källornas publiceringsdatum (5938–3, NBS 5.6, BRS 4.8.B).
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-163
- **Fråga:** Skicka vanlig aggregerad förbrukning via RECI E31/E44 med E17, E02, A04 och PT15M om rapportvägen är avtalad. För den kvalificerade svenska produktvägen välj L639Q. Samma 50 MW-anläggning kan omfattas av BRP:s ≥50-gren. Villkoret är den styrkta klassen, inte en härledning av A04 enbart från MW.
- **Ämne/källa:** eSett/NBS-dokumentation
- **Tillfälligt val tills svar finns:** RECI E31/E44 med E17, E02, A04, PT15M och L639Q.
- **Berörda fält (1 rader):** E31 X
- **Svar:** 

##### F-164
- **Fråga:** XSD kan acceptera Z02. Kodvalet strider mot den publicerade leveransdagsregeln. Exakt funktionell eSett-retur eller registrerad MEC för en viss aktör kräver eget bevis.
- **Ämne/källa:** eSett/NBS-dokumentation
- **Tillfälligt val tills svar finns:** Z02 mot leveransdagsregeln i eSett XML.
- **Berörda fält (1 rader):** Z02 X
- **Svar:** 

##### F-165
- **Fråga:** Giltiga BRP-nivåers profilerade MEC i området behövs före leveransmånaden. eSett skapar profilserien för MGA och tillhörande preliminära/slutliga andels-MEC efter strukturen. Förlustansvarig BRP tilldelas områdets profilerade obalans. Aktuell RE/BRP-relation, eSett-id och giltighetsperiod är egna bevis.
- **Ämne/källa:** eSett/NBS-dokumentation
- **Tillfälligt val tills svar finns:** Profilerade MEC per BRP och eSett:s profilserie.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-166
- **Fråga:** 1.2 gäller DSO→ISR för uppmätt E02. 1.4 beskriver DSO→ISR för profilerad E01. 1.5 DSO→elleverantör är svensk och utanför eSett. 1.6 DSO→BRP är också utanför eSett och föreslagen att tas bort. För faktisk svensk kvarkraft har eSett en egen uttryckligt dokumenterad EDIFACT-profil. Fastställ motpartens aktiva nationella roll innan val av dataform.
- **Ämne/källa:** eSett/NBS-dokumentation
- **Tillfälligt val tills svar finns:** Rollerna 1.2–1.6 i NBS-modellen och eSett:s EDIFACT-profil för kvarkraft.
- **Berörda fält (1 rader):** E31 X
- **Svar:** 

##### F-167
- **Fråga:** eSett Commissioning Plan 3 april 2023 PDF21–22 binder Preliminary Loadshare per MGA per BRP per Type till det publicerade S04-2. Originalet i Ediel AGG PDF29 visar EDIFACT BGM S04, 23-DDK-S04-S och E5SE5A. Basse paketguide 12 december 2025 PDF194–195 anger egna månadspaketet M–M+1 till BRP, dagligen 04.00 och ingen distribution vid inga rapporterade data. Basse §2.2 har ingen förväntad kvittens på
- **Ämne/källa:** eSett/NBS-dokumentation
- **Tillfälligt val tills svar finns:** eSett Commissioning Plan och Basse paketguide om S04/Preliminary Loadshare.
- **Berörda fält (1 rader):** S04 X
- **Svar:** 

##### F-168
- **Fråga:** Tillämpligt scenario: V43-B08–B09; Exakt underlag: Utpekad svensk BSP-mottagarprofil och F311, avtalad S05-produkt och faktisk S04-2-version. För eSett REST återstår endpointens dokumenterade tomretur och registrerat aktörsomfång.; Flik i matrisen: Byggfacit S01 S05 och S06
- **Ämne/källa:** eSett/NBS-dokumentation
- **Tillfälligt val tills svar finns:** Svensk BSP-mottagarprofil, F311 för S05 och eSett REST.
- **Berörda fält (1 rader):** S05 311
- **Svar:** 

##### F-169
- **Fråga:** Område BSP och BRP vid PK51/PK81 Operativ tolkning och verifierbart utfall H använder på vissa ställen äldre samlingsbegrepp för aktörer som lämnar reglerkraftsbud. Gällande BSP-avtal 5937-3 trädde i kraft 1 september 2026. Tillåt bud och leverans först för rätt BSP, produkt- och resurskvalifikation. Kontrollera direkt rapportering per land och tjänst i NBS för aktuell roll. BRP:s egen handel och 
- **Ämne/källa:** eSett/NBS-dokumentation
- **Tillfälligt val tills svar finns:** manuellt läst; omgång T5-1; saknad källa: Svk:s BSP-avtal 5937-3 (i kraft 1 september 2026) och eSett-avtal för BRP. Resten är Gridex operativ tolkning.
- **Berörda fält (1 rader):** PRODAT X
- **Svar:** 

##### F-170
- **Fråga:** Avtalet strukturerar anläggningen i ett produktionsreglerobjekt enligt §2.1.1. Det är en separat BRP-objektregel. Avräkningens mätpunkter och respektive inkommande produkt följer egna faktiska mät-/klassvillkor.
- **Ämne/källa:** eSett/NBS-dokumentation
- **Tillfälligt val tills svar finns:** manuellt läst; omgång T5-3; saknad källa: Svk:s balansansvarsavtal (§2.1.1 om produktionsreglerobjekt). NBS-handboken anger inte regeln.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-171
- **Fråga:** Utläs Z01 efter brytet för leveransdagen. BRP och DSO har egna urval. Guiden anger inga DSO-paket när inget har rapporterats.
- **Ämne/källa:** eSett/NBS-dokumentation
- **Tillfälligt val tills svar finns:** manuellt läst; omgång T5-3; saknad källa: eSett Information Service-/BRS-guide för Z01-paket efter strukturbrytet.
- **Berörda fält (1 rader):** Z01 X
- **Svar:** 

##### F-172
- **Fråga:** eSett anger leveransslut vid utgången av oktober 2026 för timprenumerationer när motsvarande kvartspaket finns. Datapaketets leverans är separat från månatliga andelstal och strukturella datapaket. Ett äldre CONS_BRP_MBA_TYPE_HOUR/PT1H-exempel bevisar inte fortsatt tillgänglighet.
- **Ämne/källa:** eSett/NBS-dokumentation
- **Tillfälligt val tills svar finns:** manuellt läst; omgång T5-4; saknad källa: eSett:s besked om leveransslut för timprenumerationer (oktober 2026); NBS 5.6 i underlaget nämner det inte.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-173
- **Fråga:** Separera E31/E44/E02 som RECI för uppmätt uttag, LPRI E31/E44 för MGA-profil och FLSI E31/E43/E01 för slutandel. Bekräfta egen DSO-/BRP-relation, relevanta identiteter, funktion, giltig MEC och avtalad formatrevision. /2702 och BRS beskriver fält och roller men ingen individuell mottagardriftsättning.
- **Ämne/källa:** eSett/NBS-dokumentation
- **Tillfälligt val tills svar finns:** manuellt läst; omgång T5-4; saknad källa: eSett BRS (/2702) och Basse-mappningen RECI/LPRI/FLSI; finns inte i underlaget.
- **Berörda fält (1 rader):** E31 X
- **Svar:** 

##### F-174
- **Fråga:** Spara avtalsomfattning och giltighet samt vilka uttagspunkter som faktiskt ingår. D8 har egen effektdefinition i B6. K8 pekar på rapporterat reglerobjekt, L8/B13 på A eller I, M8 på elområde, N8 på nätområde och O8 på realtidsmätning. Blankettens A8:P8 har inget separat fält för avtals-ID eller en generell gruppering av alla den juridiska personens uttag.
- **Ämne/källa:** eSett/NBS-dokumentation
- **Tillfälligt val tills svar finns:** manuellt läst; omgång T5-4; saknad källa: Svk:s blankett för anläggningsförteckning (A8:P8), NBS BRS och eSett ECP-lista.
- **Berörda fält (1 rader):** UTILTS X
- **Svar:** 

##### F-175
- **Fråga:** Basse §4.4.13 PDF128–129 beskriver det namngivna FCR-paketet i XML som NEG ERRP Reserve Allocation Result Document. Det väljer data med egen RO–BSP-relation och giltighet från BSP Go-live Date +1D. Publicerad medlem Primary Frequency Containment Reserves (FCR) BSP.xml har dokumenttyp A38, process A28, mottagarroll A46 och XML-namnrymd urn:ediel:org:neg:errp:reserveallocationresultdocument:1:0. Pak
- **Ämne/källa:** eSett/NBS-dokumentation
- **Tillfälligt val tills svar finns:** manuellt läst; omgång T5-5; saknad källa: eSett/Basse §4.4.13 (FCR Reserve Allocation Result Document).
- **Berörda fält (1 rader):** S01 X
- **Svar:** 

##### F-176
- **Fråga:** Tillämpligt scenario: V43-B10 · G02; Exakt underlag: Godtagen svensk MEC och leveransintervall runt bytet, original med Z02 före och Z01 från leveransdagen samt kvittens som binder varje utfall.; Flik i matrisen: Gränsfall och felutfall v43
- **Ämne/källa:** eSett/NBS-dokumentation
- **Tillfälligt val tills svar finns:** manuellt läst; omgång T5-5; saknad källa: eSett-dokumentet "Decommissioning of Minor Production" och aktuell MEPI-struktur.
- **Berörda fält (1 rader):** Z02 X
- **Svar:** 

##### F-177
- **Fråga:** Systemregel och verifiering Kräv tillämplig BRS, User Guide, XSD, kommunikationskanal, tillåten part och miljö per utbyte. Håll NBS ACK korrelerat till XML-original och använd det profilstyrda formatet. Aktörstest AGT 1.4.2 publicerades 3 december 2026 och förtydligar att aktören efter AGT behöver kontakta eSett för registrering av identitet och kommunikationsadress. AGT, eSett-registrering och dr
- **Ämne/källa:** eSett/NBS-dokumentation
- **Tillfälligt val tills svar finns:** AGT NBS 1.4.2 och eSett:s registreringsrutin.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-178
- **Fråga:** Rapportera EnergyQuantity, leveransperiod, PT15M, positionsordning och registreringstid enligt BRS. Svensk nationell branschregel anger kWh med högst tre decimaler utan avrundning. BRS tillåter KWH/MWH generellt. Status 21/56 används enligt mätkvalitet. Behåll antal mätpunkter och korrigeringsstatus för tillämplig rapportering.
- **Ämne/källa:** eSett/NBS-dokumentation
- **Tillfälligt val tills svar finns:** NBS BRS v4r8B och eSett ECP-lista.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-179
- **Fråga:** Meddelandetyp NBS-MEPI, kvittenstyp NBS-ACK-MEPI. Autentisk rutt och faktisk retur måste beläggas per aktör.
- **Ämne/källa:** eSett/NBS-dokumentation
- **Tillfälligt val tills svar finns:** NBS BRS och eSett ECP-lista (NBS-MEPI/NBS-ACK-MEPI).
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-180
- **Fråga:** Web Service Guide §2.4–2.5 anger XML-svar eller SOAP Fault. NoDataFound gäller då begärt intervall saknar data, InsufficientPrivileges gäller egna åtkomst- och rollfel, BadRequest gäller bland annat för långt intervall. Dessa är eSett-tjänstens fel och ger ingen E73/E74-kod.
- **Ämne/källa:** eSett/NBS-dokumentation
- **Tillfälligt val tills svar finns:** eSett Web Service Guide §2.4–2.5.
- **Berörda fält (1 rader):** E73 X
- **Svar:** 

##### F-181
- **Fråga:** RECI används med E02/B28 och den egna kvartsmätta strömmen till eSett. Produktvägen L654Q prövas där svensk Ediel-profil används. Den svenska BRP-planen till SvK och DSO-rapporten till eSett får förekomma samtidigt med olika identitets- och datavillkor.
- **Ämne/källa:** eSett/NBS-dokumentation
- **Tillfälligt val tills svar finns:** eSett/NMEG RECI-dokumentation och produktväg L654Q.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-182
- **Fråga:** 2014pB XSD accepterade NMEG:s och eSetts publika RECI-original lokalt och de separata ändringarna A04/B28/A72 i eSett-exemplets E02-struktur. L654Q som XML BusinessType avvisades. eSetts exempel pekar på ett annat schemaLocation-filnamn, så dess resultat gäller uttryckligt korsval mot 2014pB. Inget exempeldokument bevisar vilket typval, vilken schemaedition eller vilken ECP-mottagning en viss aktö
- **Ämne/källa:** eSett/NBS-dokumentation
- **Tillfälligt val tills svar finns:** XSD 2014pB, NMEG/eSett RECI-exempel.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-183
- **Fråga:** eSett anger slutet av oktober 2026 för att avsluta kvarvarande timprenumerationer i den gruppen. Välj dokumenterad kvartsversion. Ett faktiskt beviljat undantag kräver eget besked.
- **Ämne/källa:** eSett/NBS-dokumentation
- **Tillfälligt val tills svar finns:** eSett:s besked om avslut av timprenumerationer oktober 2026.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-184
- **Fråga:** Basse §3.8 anger e-post för inkommande EDIFACT, med aktörens UTILTS Email och Interchange Party ID. Andra inkommande kanaler kan avvisas. Innehållsfel ger hel avvisning i den publicerade Basse-profilen. ECP-listan visar NBS-RECI på rad61 och saknar egen PLSI/LPRI/FLSI-rad. Basse §3.6 anger EDIFACT-kvittensfamiljen. Aktiv e-post, avsändarkonfiguration, exakt accepterad revision, mottagarens ACK-fac
- **Ämne/källa:** eSett/NBS-dokumentation
- **Tillfälligt val tills svar finns:** eSett Basse Communication Guidelines §3.6–3.8 och ECP-listan.
- **Berörda fält (1 rader):** UTILTS X
- **Svar:** 

##### F-185
- **Fråga:** Övergångsplanen räknar upp från nätets sida total kvartprofil och preliminära/slutliga andelar inklusive förlustandel. NBS 5.6 och Basse beskriver motsvarande LPRI, PLSI och FLSI. Genomgången gav ingen fjärde rapportgren för delvolymen i svensk profilering. ETG 27 oktober 2023 beskriver ett fältproblem med balansansvarig i summan av preliminära andelstal. Den noteringen gäller innehållet i den ord
- **Ämne/källa:** eSett/NBS-dokumentation
- **Tillfälligt val tills svar finns:** NBS 5.6, Basse och ETG 2023-10-27.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-186
- **Fråga:** Använd anläggningstyp, elområde och BRP samt förenlig realtidsmätning. Flera anläggningar med liknande egenskaper får i princip ingå enligt definitionen. Det gemensamma RO-ID:t behöver då vara SvK:s tilldelade ID. Blankettens elområde och nätområde är olika uppgifter. Flera nätområden inom samma elområde avgör därför inte på egen hand om RO:t kan vara gemensamt.
- **Ämne/källa:** eSett/NBS-dokumentation
- **Tillfälligt val tills svar finns:** SvK-blankett för reglerobjekt, NBS BRS och eSett ECP.
- **Berörda fält (1 rader):** UTILTS X
- **Svar:** 

##### F-187
- **Fråga:** Basse Communication Guidelines §3.5–3.8 PDF26–30 skiljer ingående XML-ACK v6r0 och dokumenterade EDIFACT-ingångar, helavvisning vid innehållsfel och utgående EDIFACT e-post till registrerad UTILTS Email med källans undantag. Basse paketguide PDF23 säger att utgående datapakets attribut täcks av den egna paketguiden och inte av BRS. NBS 5.6 §10.2 binder tillgång till roll, abonnemang och rätt att s
- **Ämne/källa:** eSett/NBS-dokumentation
- **Tillfälligt val tills svar finns:** eSett Basse Communication Guidelines och NBS 5.6.
- **Berörda fält (1 rader):** UTILTS X
- **Svar:** 

#### Källa som behövs: Äldre eller andra föreskrifter

##### F-188
- **Fråga:** Område Ursprung och miljöpåverkan Operativ tolkning och verifierbart utfall Versionera föregående års energimix och tillhörande miljöpåverkan per elleverantör. Svensk residualmix används enligt EIFS 2025:4 för tillämplig ursprungsmärkning. Utgåvan gäller sedan 1 februari 2026. Senast 1 juli varje år publiceras eller lämnas uppgifterna enligt reglerna för faktura och hänvisning.
- **Ämne/källa:** Äldre eller andra föreskrifter
- **Berörda fält (1 rader):** PRODAT X
- **Svar:** 

##### F-189
- **Fråga:** Nätet rapporterade faktiska summerade timvärden med fortsatt timupplösning senast femte vardagen efter leveransmånaden. Elleverantör fick per BRP, BRP per elleverantör och SvK BRP-total. Detta historiska dataflöde var skilt från S03:s prognos före leveransmånaden. Knyt femte vardagen enbart till det gamla regelverkets egna mätvärden.
- **Ämne/källa:** Äldre eller andra föreskrifter
- **Tillfälligt val tills svar finns:** Manuellt läst (regeltext).
- **Berörda fält (1 rader):** S03 X
- **Svar:** 

##### F-190
- **Fråga:** Använd återställt giltigt referensvärde genom 4:4 först när historikunderlaget är kvalificerat i egen gren. Använd den ursprungliga S02-fristen i 7:10. Vid saknad månadsmätning ger 7:7:s utskick av senaste mätvärde med saknadmarkör inget stöd för att driva in det som faktiskt utfall för fel månad.
- **Ämne/källa:** Äldre eller andra föreskrifter
- **Tillfälligt val tills svar finns:** Manuellt läst (regeltext); hänvisade paragrafer kunde inte knytas till en föreskrift i underlaget.
- **Berörda fält (1 rader):** S02 X
- **Svar:** 

#### Källa som behövs: Övrigt

##### F-191
- **Fråga:** Område Faktura när mätvärden eller fakturor saknas, för avtal med ELHANDEL 2025 K Operativ tolkning och verifierbart utfall Beslutsmodellen för 3.5 prövar längre än åtta månader från senaste faktura på uppmätta värden när preliminär fakturering pågått. Prisperioderna bevaras och reduktion 15 procent av skillnaden beräknas vid avstämning enligt villkoret. För helt utebliven fakturering i minst åtta
- **Ämne/källa:** Övrigt
- **Tillfälligt val tills svar finns:** Hela regeln bygger på ELHANDEL 2025 K punkt 3.5 och 3.7.
- **Berörda fält (1 rader):** PRODAT X
- **Svar:** 

##### F-192
- **Fråga:** Operativ regel Införd revision ersätter bara läsprojektionen, enligt SYS-30. Vid ändringsfaktura som omfattas av mervärdesskattelagen ska den faktiska ändringen och den särskilda, otvetydiga originalhänvisningen framgå. Skatteverkets normala exempel är originalets löpnummer. En intern främmande nyckel räcker inte som kundens hänvisning. Bind fakturan till utfärdande juridisk person, bokföring och 
- **Ämne/källa:** Övrigt
- **Tillfälligt val tills svar finns:** Mervärdesskattelagen (2023:200) och Skatteverkets vägledning om ändringsfaktura finns inte i underlaget; bokföringslagen finns.
- **Berörda fält (1 rader):** PRODAT X
- **Svar:** 

##### F-193
- **Fråga:** Timavvecklingsbeskedet omfattar tidsserier med båda versionerna. Använd produktens och mottagarens specifika regler i dessa övriga fall.
- **Ämne/källa:** Övrigt
- **Tillfälligt val tills svar finns:** Timavvecklingsbeskedet (vilka tidsserier som omfattas) finns inte i underlaget.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-194
- **Fråga:** 143 gemensamma egna svenska celler har oförändrad R/D/O/–-status. Exakt en E31-fältrad har försvunnit och hade streck.
- **Ämne/källa:** Övrigt
- **Tillfälligt val tills svar finns:** Jämförelse U3 mot U5 (143 celler); U3 finns inte i underlaget.
- **Berörda fält (1 rader):** UTILTS 311
- **Svar:** 

##### F-195
- **Fråga:** Kvalificera 50,000 MW i den egna nationella struktureringsgrenen och behåll den separata planeringsprofilen. 5938–3 anmälan om nytt reglerobjekt tre dagar före start. 5938–2 hade 14 dagar och samma gräns.
- **Ämne/källa:** Övrigt
- **Tillfälligt val tills svar finns:** Balansansvarsavtal 5938-2 och 5938-3 (tre respektive 14 dagar) finns inte i underlaget.
- **Berörda fält (1 rader):** S02 X
- **Svar:** 

##### F-196
- **Fråga:** Registrera villkor och omfattning för ersättningen enligt avtalet med överlåtaren.
- **Ämne/källa:** Övrigt
- **Tillfälligt val tills svar finns:** Manuellt läst. Ersättning enligt avtal med överlåtaren bygger på vägledningen om energidelning. Saknad källa: vägledningen för energidelning (Ei/Elmarknadsutveckling).
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-197
- **Fråga:** 19B hade samma preliminära och slutliga mening om separat timmätt månadsvolym. 20A från 1 april 2020 har kvar båda meningarna i kapitel 7. Ändringshistoriken anger samtidigt att profilkompensation avvecklades 1 januari 2020. Samma mening har därmed redan förekommit efter att den historiska rapportvägen stängts.
- **Ämne/källa:** Övrigt
- **Tillfälligt val tills svar finns:** Handbok 19B och 20A.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-198
- **Fråga:** Artikel 15a anger rättsförutsättningar för medlemsstaternas införlivande, bl.a. förnybar delning, aktörsskydd, mätuppgifter och kontaktpunkt. Artikel 3.1 gav 17 juli 2026 för artikel 2.5. Svensk rätts ikraftträdandedag följer införandelagen den 1 januari 2027. Direktivet anger ingen svensk Ediel-typ eller aktivering av en viss motpart.
- **Ämne/källa:** Övrigt
- **Tillfälligt val tills svar finns:** Artikel 15a och 3.1 i ändringsdirektivet.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-199
- **Fråga:** Vägledningen avgränsar detta som otillräckligt beskrivet. Officiell metod, rapporterande roll, produkt, fält, tidsordning och rättelse behöver styrkas för just kompensationen.
- **Ämne/källa:** Övrigt
- **Tillfälligt val tills svar finns:** Kompensationsmetod mellan elhandlare/BRP vid energidelning.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-200
- **Fråga:** Identifiering bygger på den samlade verifierade transporten, mottagaridentitet, avsändarens roll och registrerade routingbindningar. Värden som bara finns i nyttolasten får inte ensamma bestämma bolag eller ge tillgång. Är bindningen obestämd sparas ärendet för behörig handläggning utan normal affärseffekt eller fel kvittens till en obestyrkt mottagare. Ett verifierat och uppenbart felskick enligt
- **Ämne/källa:** Övrigt
- **Tillfälligt val tills svar finns:** manuellt läst; omgång T5-1; saknad källa: Ediel-avtalet (EDI-avtal) 2026 och 2016 §§2.1–2.2 (ombud). T r7 s.37 §7.3 nämner bara avtalskravet; routingbindningen är Gridex design.
- **Berörda fält (1 rader):** S08 X
- **Svar:** 

##### F-201
- **Fråga:** Komposit. Skicka när någon komponent skickas.
- **Ämne/källa:** Övrigt
- **Tillfälligt val tills svar finns:** manuellt läst; omgång T5-3; T r7 s.12 hänvisar till de internationella syntaxreglerna [7] (ISO 9735/UN/EDIFACT syntax). Saknad källa: ISO 9735 / UNECE syntaxregler för kompositer, som inte finns i underlaget.
- **Berörda fält (3 rader):** APERAK X, UTILTS X
- **Svar:** 

##### F-202
- **Fråga:** Bevara rättelsen som periodkontrollhistorik. Teknikgruppen mars och september 2026 beskriver förenklad avvisning av ställning mot energi. De granskade besluten avgör inte när F530a ska finnas i E30 eller S07.
- **Ämne/källa:** Övrigt
- **Tillfälligt val tills svar finns:** manuellt läst; omgång T5-4; saknad källa: Teknikgruppens protokoll mars/september 2026 och dokument 3151/3289.
- **Berörda fält (1 rader):** UTILTS 530
- **Svar:** 

##### F-203
- **Fråga:** Äldre länk från E46 gäller från 17 april 2025 och visar 9,7 kr per anläggning som engångskostnad för avslut. Den nu länkade PDF:en från 22 augusti 2025 visar 1,8 kr. Övriga tryckta belopp exklusive moms är 12,1 kr per anläggning för tillgångsbegäran, 2,6 kr per anläggning och månad för tillgång samt 109,2 kr per månad i administration. Kontrollera datum och eget avgiftsunderlag innan operativ anvä
- **Ämne/källa:** Övrigt
- **Tillfälligt val tills svar finns:** manuellt läst; omgång T5-4; saknad källa: Vattenfalls prisbesked (17 april 2025 och 22 augusti 2025).
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-204
- **Fråga:** Krav och tillämpning Svenska kraftnät beskriver ansökan per juridisk person med registreringsbevis, behörig firmatecknare och intresseanmälan för rollerna. En ny roll kan läggas till under ett befintligt avtal. Systemets produktionsaktivering kräver verifierad roll, registrerad Ediel-identitet och behörigt provresultat. Avtal med Svenska kraftnät, bilateral nätägarrelation och kundens godkännande 
- **Ämne/källa:** Övrigt
- **Tillfälligt val tills svar finns:** SvK:s webbsidor om ansökan och Ediel-avtal; EDI-avtal 2026.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-205
- **Fråga:** Förväntad kontroll Avgränsa först en MIME-entitet för affärsnyttolasten och validera typ och kodning. Bygg SMTP-ämnet av meddelandenamnet och UNB från den fil som skickas i just detta e-postmeddelande. Originalets UNB identifierar utbytet i ack-korrelationen. Validera rå nyttolast efter transportens base64-avkodning. Multipart DSN är en händelse i transportlagret. S/MIME skyddas med rätt yttertyp 
- **Ämne/källa:** Övrigt
- **Tillfälligt val tills svar finns:** RFC för MIME/S-MIME/DSN; Ediel e-postprofil för ämnesrad.
- **Berörda fält (1 rader):** UNB X
- **Svar:** 

##### F-206
- **Fråga:** PDF1 anger modellerna S34U18 och S12U16 och lokal RJ12-port med data var femte sekund efter aktivering. Den publicerade anvisningen säger upp till två dagar för aktivering. Följ gällande en vardag där EIFS gäller och kontrollera faktisk mätmodell, port och produktionsuppdatering. Svenska rapportceller styrker inget nationellt generellt protokoll eller påstådd leverantörsmonopol.
- **Ämne/källa:** Övrigt
- **Tillfälligt val tills svar finns:** Vattenfalls mätarbeskrivning (PDF1).
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-207
- **Fråga:** Sveriges rapport anger att det separata förfarandet för N inte är genomfört och motiverar detta med lokalt kundgränssnitt efter kundens begäran. Steg 5.2 och tillgången via ett aktivt gränssnitt är egna skyldigheter. Den svenska rapporteringen anger ingen generell, separat bekräftelse- eller nyckelleverans som kunden måste invänta för att kunna läsa.
- **Ämne/källa:** Övrigt
- **Tillfälligt val tills svar finns:** Sveriges rapport (status för N/5.3).
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

## 5. Delar av regler som bara delvis är styrkta

#### Delvis styrkt i: Branschbesked och ETG-protokoll

##### F-208
- **Fråga:** Saknar stöd: Startpunkt för 24 timmar (från mottagen Z03L) och hantering vid helg; själva branschnyheten saknas i underlaget.
- **Ämne/källa:** Branschbesked och ETG-protokoll – styrkt del: Att Z04L ska skickas inom 24 timmar och Ei:s roll.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z04L X
- **Svar:** 

#### Delvis styrkt i: EIFS 2025:1

##### F-209
- **Fråga:** Saknar stöd: GRIDEX: separation från förbrukningsklass och 50 MW-jämförelse.
- **Ämne/källa:** EIFS 2025:1 – styrkt del: 1 MW-gränsen och att H använder märkeffekt.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-210
- **Fråga:** Saknar stöd: Startpunkt för tre vardagar vid saknad kvittens och automatiskt larm: L-Ei3 respektive Gridex.
- **Ämne/källa:** EIFS 2025:1 – styrkt del: 30-minutersfristen och Z02 inom 30 minuter.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z01 X
- **Svar:** 

##### F-211
- **Fråga:** Saknar stöd: Profil per fakturaperiodsdel och S02-hantering efter Z04C är Gridex designval.
- **Ämne/källa:** EIFS 2025:1 – styrkt del: 40 kalenderdagar; Z06/Z10 efter Z04 med månad.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT X
- **Svar:** 

##### F-212
- **Fråga:** Saknar stöd: Att skattereduktionen upphör för el efter 2025-12-31 kräver inkomstskattelagen/SFS 2025:539, som saknas i underlaget.
- **Ämne/källa:** EIFS 2025:1 – styrkt del: Anmälningsplikten och kopplingen till skattereduktionen.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z09D X
- **Svar:** 

##### F-213
- **Fråga:** Saknar stöd: Startpunkt för tre vardagar vid saknad kvittens (L-Ei3); "versionerar punktstatus" och kollektiv mätning är Gridex/ej kontrollerat.
- **Ämne/källa:** EIFS 2025:1 – styrkt del: Avveckling, historik kvar, Z06F med installationsstatus closed samma dag, kvittens inom 30 minuter.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z06F X
- **Svar:** 

##### F-214
- **Fråga:** Saknar stöd: Ei:s tillsyn mot Ellevio och föreläggandets datum (källa saknas i underlaget, företagsspecifik); exportens utformning för nätrollen är Gridex design.
- **Ämne/källa:** EIFS 2025:1 – styrkt del: Format (allmänt använt, maskinläsbart, driftskompatibelt) och minst tre års historik per anläggningsidentitet, EIFS 12 kap. 4–5 §§ s.28.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-215
- **Fråga:** Saknar stöd: Övrigt är bevisbehov för provfall
- **Ämne/källa:** EIFS 2025:1 – styrkt del: Frister
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-216
- **Fråga:** Saknar stöd: Parten informeras en dag efter godkännande (rapportcell III.2 J48): svenska rapportmallen saknas.
- **Ämne/källa:** EIFS 2025:1 – styrkt del: Kalendervecka och 40 kalenderdagar.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** APERAK X
- **Svar:** 

##### F-217
- **Fråga:** Saknar stöd: Cell J40 i rapportmallen saknas.
- **Ämne/källa:** EIFS 2025:1 – styrkt del: Klockorna en vardag, 09.00 och femte vardagen.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-218
- **Fråga:** Saknar stöd: Fysisk port/trådlös enhet och adapter beskrivs i svenska rapporten, som saknas.
- **Ämne/källa:** EIFS 2025:1 – styrkt del: Kundgränssnittet och aktivering.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-219
- **Fråga:** Saknar stöd: Identitetskontroll med "lämplig tillitsnivå" och offentliggörande av förfarande står inte i E; svenska rapporten saknas.
- **Ämne/källa:** EIFS 2025:1 – styrkt del: Mina sidor; en vardag.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-220
- **Fråga:** Saknar stöd: Ei:s sjudagarsvägledning om anvisning och glappets historiska intervall.
- **Ämne/källa:** EIFS 2025:1 – styrkt del: Nätets underrättelse, innehåll och notifiering.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT X
- **Svar:** 

##### F-221
- **Fråga:** Saknar stöd: Ändamål och raderingstid för Gridex ESCO-data efter upphört tillstånd.
- **Ämne/källa:** EIFS 2025:1 – styrkt del: Nätföretagets register och informationsobjekt C/K.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-222
- **Fråga:** Saknar stöd: GRIDEX: statusuppföljning på sändarsidan.
- **Ämne/källa:** EIFS 2025:1 – styrkt del: Nätägarens tredagarsfrist.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z03 X
- **Svar:** 

##### F-223
- **Fråga:** Saknar stöd: Att E66/nättillstånd inte styr kundgränssnittet och att anslutningsuppgifter hålls skilda från EDIFACT: Gridex design.
- **Ämne/källa:** EIFS 2025:1 – styrkt del: Omfattning (12 §), tio sekunder (13 §), en vardag (14 §); EU-förordningens förfarande 5 (aktivera) och 6 (läsa).
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** E66 X
- **Svar:** 

##### F-224
- **Fråga:** Saknar stöd: Om skattereduktionen enligt 67 kap. IL fortfarande gäller.
- **Ämne/källa:** EIFS 2025:1 – styrkt del: Omgående anmälan vid mottagningsplikt.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-225
- **Fråga:** Saknar stöd: Startpunkt för tre vardagar (L-Ei3) och larm.
- **Ämne/källa:** EIFS 2025:1 – styrkt del: Separat inmatning/uttag, ≥1 MW till eSett, räkneverkskod 901, kvittens inom 30 minuter.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** UTILTS X
- **Svar:** 

##### F-226
- **Fråga:** Saknar stöd: Att Ei beskriver längre tid för vissa åtgärder och att handbokspraxis inte ger fyramånadersundantag kräver Ei:s FAQ, som saknas.
- **Ämne/källa:** EIFS 2025:1 – styrkt del: Skyldigheten till nästa rapporteringstillfälle.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** S02 X
- **Svar:** 

##### F-227
- **Fråga:** Saknar stöd: Tillämpningsbesked för EU-objekten G6/H6, radering och lagring.
- **Ämne/källa:** EIFS 2025:1 – styrkt del: Stopp vid nästkommande dygnsskifte.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-228
- **Fråga:** Saknar stöd: Separat NBS-uppgift och mottagargrind: Gridex.
- **Ämne/källa:** EIFS 2025:1 – styrkt del: Svensk frist kl. 09.00 D+1.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** UTILTS X
- **Svar:** 

##### F-229
- **Fråga:** Saknar stöd: Diggs lista över godkända lösningar.
- **Ämne/källa:** EIFS 2025:1 – styrkt del: Tillitsnivå och firmatecknare.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-230
- **Fråga:** Saknar stöd: Att en ESCO-historikbegäran inte får ge åtkomst till kundgränssnittet genom samma tillstånd: Gridex design.
- **Ämne/källa:** EIFS 2025:1 – styrkt del: Tio sekunder, en vardag och avgränsning till berörd utrustning (EIFS); EU:s förfaranden för nära realtid.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-231
- **Fråga:** Saknar stöd: EU-attributets tidformat och rapportens exempel.
- **Ämne/källa:** EIFS 2025:1 – styrkt del: Tiosekundersregeln.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-232
- **Fråga:** Saknar stöd: Den svenska tillämpningen från 2027-01-01: löpande 24 timmar utan helgflytt, och gränsen för Z03L mottagen 2026-12-31 (L27-02).
- **Ämne/källa:** EIFS 2025:1 – styrkt del: Tredagarsfristen i dag; EU-kravet på 24 timmar.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z04L X
- **Svar:** 

##### F-233
- **Fråga:** Saknar stöd: Z04L inom 24 timmar från 2027-01-01 (branschbesked) saknas i underlaget.
- **Ämne/källa:** EIFS 2025:1 – styrkt del: Tredje dagen.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z04L X
- **Svar:** 

##### F-234
- **Fråga:** Saknar stöd: Z04L inom 24 timmar från 2027-01-01 och provet för 31 december saknar källa i underlaget.
- **Ämne/källa:** EIFS 2025:1 – styrkt del: Tredje dagen; SE2 tolv siffror för enskild firma och samordningsnummer; ingen avvisning på tio siffror.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT 223
- **Svar:** 

##### F-235
- **Fråga:** Saknar stöd: Innehållet i EIFS 2023:1 7 kap. 3–8 §§ (dag 12 och en vardag) finns inte i underlaget.
- **Ämne/källa:** EIFS 2025:1 – styrkt del: Äldre föreskrift gäller värden före 2025-06-01.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

#### Delvis styrkt i: EU 2023/1162

##### F-236
- **Fråga:** Saknar stöd: Svenska tabellens "Not specified" står i rapportmallen, som saknas.
- **Ämne/källa:** EU 2023/1162 – styrkt del: A+ i Wh.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-237
- **Fråga:** Saknar stöd: Svenska rapportens kolumner.
- **Ämne/källa:** EU 2023/1162 – styrkt del: Attributet finns.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-238
- **Fråga:** Saknar stöd: Uppgiften att svensk rapport saknar nationellt wirefält kan inte prövas.
- **Ämne/källa:** EU 2023/1162 – styrkt del: Definition av P–.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-239
- **Fråga:** Saknar stöd: Att egen riktning/mätarprofil används och E66 inte blandas in: Gridex.
- **Ämne/källa:** EU 2023/1162 – styrkt del: EU-attributet A– i Wh.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** E66 X
- **Svar:** 

##### F-240
- **Fråga:** Saknar stöd: Sveriges rapport (anläggnings-ID som exempel).
- **Ämne/källa:** EU 2023/1162 – styrkt del: EU-attributet F/Slutkund.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-241
- **Fråga:** Saknar stöd: Svensk rapportkolumn T60 och wireenhet/skala för gränssnittet: Sveriges rapport till kommissionen enligt (EU) 2023/1162 (SE_template for reporting.xlsx) finns inte i underlaget; EU 2023/1162 finns i sfs/ men avgör inte rapportcellerna.
- **Ämne/källa:** EU 2023/1162 – styrkt del: EU-attributet P+ i W.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-242
- **Fråga:** Saknar stöd: Cellerna J30 och G10 i den svenska rapportmallen
- **Ämne/källa:** EU 2023/1162 – styrkt del: EU-kraven för processen
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-243
- **Fråga:** Saknar stöd: EIFS-rådet anger C ... och K hittades inte i EIFS 2025:1 vid sökning.
- **Ämne/källa:** EU 2023/1162 – styrkt del: I i III.4 och L i IV.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-244
- **Fråga:** Saknar stöd: Vilka uppgifter som faktiskt godkänts i Sverige (rapportcellerna).
- **Ämne/källa:** EU 2023/1162 – styrkt del: I innehåller H:s uppgifter.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-245
- **Fråga:** Saknar stöd: Att det svenska exemplet använder anläggnings-ID står i rapportmallen, som saknas.
- **Ämne/källa:** EU 2023/1162 – styrkt del: Identifiering av mätare/punkt.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-246
- **Fråga:** Saknar stöd: Sveriges N/A-rapportering.
- **Ämne/källa:** EU 2023/1162 – styrkt del: Kryptotext obligatorisk när avkryptering kräver det.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-247
- **Fråga:** Saknar stöd: J32:s hänvisning till webbflödet står i rapportmallen, som saknas.
- **Ämne/källa:** EU 2023/1162 – styrkt del: Kundbesked vid ogiltigförklaring.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z15 X
- **Svar:** 

##### F-248
- **Fråga:** Saknar stöd: Sveriges rapportcell J45 och kanalvalet kundportal.
- **Ämne/källa:** EU 2023/1162 – styrkt del: Kunden ska få skälet.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-249
- **Fråga:** Saknar stöd: Aktörens APERAK i eget spår (Gridex)
- **Ämne/källa:** EU 2023/1162 – styrkt del: Objekt D
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** APERAK X
- **Svar:** 

##### F-250
- **Fråga:** Saknar stöd: Cellerna H11/J11 i rapportmallen
- **Ämne/källa:** EU 2023/1162 – styrkt del: Objekt O
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-251
- **Fråga:** Saknar stöd: Att punkt-ID inte uppfyller identitetskontroll (Gridex)
- **Ämne/källa:** EU 2023/1162 – styrkt del: Objekten A och C
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-252
- **Fråga:** Saknar stöd: Svenska Table IV-rader
- **Ämne/källa:** EU 2023/1162 – styrkt del: Objekten A–E
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-253
- **Fråga:** Saknar stöd: Rapportens uppgifter om identitet/behörighet i kundflödet
- **Ämne/källa:** EU 2023/1162 – styrkt del: Objektets attribut
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-254
- **Fråga:** Saknar stöd: G10/K10 i svenska rapporten saknas.
- **Ämne/källa:** EU 2023/1162 – styrkt del: Omedelbart och utan onödigt dröjsmål.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z18 X
- **Svar:** 

##### F-255
- **Fråga:** Saknar stöd: Fastställande av faktisk enhet i lokal datapaketprofil är Gridex.
- **Ämne/källa:** EU 2023/1162 – styrkt del: P+ i W och separat enhetsfält.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-256
- **Fråga:** Saknar stöd: Den svenska rapportens kommentar om rapportstopp
- **Ämne/källa:** EU 2023/1162 – styrkt del: Raderingsattributet
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-257
- **Fråga:** Saknar stöd: De tre kategorierna i cell J38 står i Sveriges rapportmall (SE_template for reporting.xlsx), som saknas.
- **Ämne/källa:** EU 2023/1162 – styrkt del: Skälet ska anges för kunden.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-258
- **Fråga:** Saknar stöd: Att J41 inte anger svensk UI-kod står i rapportmallen, som saknas.
- **Ämne/källa:** EU 2023/1162 – styrkt del: Skälet ska anges tydligt.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** APERAK X
- **Svar:** 

##### F-259
- **Fråga:** Saknar stöd: SvK:s uppgift om Ediel-avtal och test per roll.
- **Ämne/källa:** EU 2023/1162 – styrkt del: Testanläggning och SvK:s ansvar.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-260
- **Fråga:** Saknar stöd: J29 i svenska rapporten saknas.
- **Ämne/källa:** EU 2023/1162 – styrkt del: Tydliga skäl vid ogiltig begäran.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-261
- **Fråga:** Saknar stöd: Att Sverige inte rapporterar separat överföring mellan nätrollerna står i svenska rapporten, som saknas.
- **Ämne/källa:** EU 2023/1162 – styrkt del: Underrättelse till administratör av mätuppgifter.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-262
- **Fråga:** Saknar stöd: Att Sverige inte rapporterar separat J-överföring står i rapportmallen, som saknas.
- **Ämne/källa:** EU 2023/1162 – styrkt del: Underrättelse vid ogiltigförklaring.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-263
- **Fråga:** Saknar stöd: Svenska exempelsuffixet och status "No" för förfarande 5.3 står i svenska rapporten, som saknas.
- **Ämne/källa:** EU 2023/1162 – styrkt del: Villkorade behörighetsuppgifter.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-264
- **Fråga:** Saknar stöd: Skillnaden mellan frekvens, upplösning och första leverans är Gridex tolkning.
- **Ämne/källa:** EU 2023/1162 – styrkt del: Överföringsplanen gäller framtida data inom tillståndet.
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

##### F-266
- **Fråga:** Saknar stöd: Ei:s egen beskrivning att 24 timmar bara är en del av bytesprocessen saknas i underlaget.
- **Ämne/källa:** EU 2026/855 – styrkt del: 24 timmar vilken arbetsdag som helst; Ei:s och Svk:s roller.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-267
- **Fråga:** Saknar stöd: Vilka tidpunkter som bevaras och att teknisk registrering inte raderas är Gridex designval.
- **Ämne/källa:** EU 2026/855 – styrkt del: Annullering bara före leveransstart; därefter nytt byte.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-268
- **Fråga:** Saknar stöd: Branschens 24-timmarsbesked från 1 januari 2027 saknar källa (L27-02).
- **Ämne/källa:** EU 2026/855 – styrkt del: Datumen 6 maj 2026, 31 december 2026 och 1 juli 2027.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-269
- **Fråga:** Saknar stöd: Svensk branschväg från 1 januari 2027 (Z04L inom 24 timmar från godkänd Z03L), "varje arbetsdag" och tillfälligt val om löpande 24 timmar utan helgflytt har ingen källa i underlaget.
- **Ämne/källa:** EU 2026/855 – styrkt del: EU-datum 31 december 2026 och 24 timmar för steg 1.13–1.19. APERAK 30 minuter: EIFS 2025:1 1 kap. 4 § s.2 "kvittera mottagna meddelanden inom 30 minuter".
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** APERAK X
- **Svar:** 

##### F-270
- **Fråga:** Saknar stöd: Uppgiften om TSO–DSO-registrets landlistning finns inte i underlaget
- **Ämne/källa:** EU 2026/855 – styrkt del: Ei behörig myndighet, datum
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z03L X
- **Svar:** 

##### F-271
- **Fråga:** Saknar stöd: Att Gridex knyter varje funktion till svensk roll och organisation är Gridex dokumentationsval.
- **Ämne/källa:** EU 2026/855 – styrkt del: Myndighetens kartläggning av steg och roller.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-272
- **Fråga:** Saknar stöd: Branschnotisen om 24 h för Z04L finns inte i underlaget
- **Ämne/källa:** EU 2026/855 – styrkt del: Steg 1.13–1.19 och 2.1–2.12
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z08H 210
- **Svar:** 

##### F-273
- **Fråga:** Saknar stöd: GAIN/LOSS-benämningar och uppdelningen i mottagaruppföljningar är Gridex.
- **Ämne/källa:** EU 2026/855 – styrkt del: Steg 1.17/1.19 och Z04L/Z05L-flödet.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z04L X
- **Svar:** 

##### F-274
- **Fråga:** Saknar stöd: Svensk verkställighet: kanal, meddelande och ansvarig.
- **Ämne/källa:** EU 2026/855 – styrkt del: Stegens innehåll och ansvariga roller.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-275
- **Fråga:** Saknar stöd: Krav på bindning av tillstånd, avtal och balansansvar per fall och nationell profil för delavvisning är Gridex.
- **Ämne/källa:** EU 2026/855 – styrkt del: Upprepning per kund/punkt.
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

##### F-277
- **Fråga:** Saknar stöd: iCNF/fCNF, andra stängningen, engångsrättelse, tre dagar för struktur och matchningsregler står i eSett NBS Handbook 5.6, som saknas i underlaget.
- **Ämne/källa:** Elmarknadshandboken 26B – styrkt del: 45 minuter före kvarten (25 min från mars 2027) och rapport från båda parter.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT X
- **Svar:** 

##### F-278
- **Fråga:** Saknar stöd: Jämförelseordningen punktpopulation/giltighet/status/områdesrelation är Gridex.
- **Ämne/källa:** Elmarknadshandboken 26B – styrkt del: AI-begäran vid avvikande antal, nät först och sedan BRP, tvådagarsfristen.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT X
- **Svar:** 

##### F-279
- **Fråga:** Saknar stöd: Kontrollen av separat produktion/förbrukning och område är Gridex.
- **Ämne/källa:** Elmarknadshandboken 26B – styrkt del: Avtal med ny BRP, Z09B, månadsskifte och en månads framförhållning; särskild väg via SvK.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-280
- **Fråga:** Saknar stöd: Göteborg Energis fem arbetsdagar, HEM:s tio, Ei:s bedömning och avvisning när avtal saknas.
- **Ämne/källa:** Elmarknadshandboken 26B – styrkt del: Avtalskravet med varje berört nätföretag.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT X
- **Svar:** 

##### F-281
- **Fråga:** Saknar stöd: Påståendet att Z03C "inte följs av mätvärden" och valet av registerägare står inte så i källan.
- **Ämne/källa:** Elmarknadshandboken 26B – styrkt del: Cancellerad ärendereferens används inte för mätvärden (Z05C).
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z03C X
- **Svar:** 

##### F-282
- **Fråga:** Saknar stöd: Exakt 157/203 och enobjektport: Gridex.
- **Ämne/källa:** Elmarknadshandboken 26B – styrkt del: Datumgränsen dagens datum eller senare.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z09FG 216
- **Svar:** 

##### F-283
- **Fråga:** Saknar stöd: Sänd snarast efter egen Z04 och provgrenarnas utfall: Gridex.
- **Ämne/källa:** Elmarknadshandboken 26B – styrkt del: Giltighetsdatum = egen leveransstart i de beskrivna grenarna.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z04D 216
- **Svar:** 

##### F-284
- **Fråga:** Saknar stöd: Registrering av kundskydd och hänvisningen till ST-13 är Gridex.
- **Ämne/källa:** Elmarknadshandboken 26B – styrkt del: Information, socialnämnd, val mellan frånkoppling och hävning, sex månader.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-285
- **Fråga:** Saknar stöd: Separat nätavtal och punkt-ID för produktionsdel står inte i 1.1.1
- **Ämne/källa:** Elmarknadshandboken 26B – styrkt del: Nätavtal före elprisavtal, anvisning i mellanperioden
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-286
- **Fråga:** Saknar stöd: Projektdatum 2023-11-01 för kvartsprofil och Mimer-bekräftelsen saknas i underlaget.
- **Ämne/källa:** Elmarknadshandboken 26B – styrkt del: Nätet sänder, eSett tar emot.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-287
- **Fråga:** Saknar stöd: Mottagarens validering av format, täckning och status (VS-X05) är Gridex; H säger att mottagaren inte ska göra rimlighetsbedömning.
- **Ämne/källa:** Elmarknadshandboken 26B – styrkt del: Nätets rimlighetskontroll för punkt och gränspunkt.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-288
- **Fråga:** Saknar stöd: Att systemleverantör/ombud aldrig registreras som anmälande elleverantör och att accept, anmälan, acceptans och leveransdag hålls isär är Gridex designval.
- **Ämne/källa:** Elmarknadshandboken 26B – styrkt del: Omedelbar anmälan, fastkraftsundantaget och 14 månader för Z03LK.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT X
- **Svar:** 

##### F-289
- **Fråga:** Saknar stöd: Spärr vid pågående giltighetstvist är Gridex design
- **Ämne/källa:** Elmarknadshandboken 26B – styrkt del: Omedelbar anmälan, fönster, skriftlig accept
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z03L X
- **Svar:** 

##### F-290
- **Fråga:** Saknar stöd: Hänvisningen ”10 kap. 2 §” kunde inte knytas till läst text.
- **Ämne/källa:** Elmarknadshandboken 26B – styrkt del: Ordinarie bytesprocess och Z05L gäller även inmatningspunkt.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z05L 209
- **Svar:** 

##### F-291
- **Fråga:** Saknar stöd: 15-minuters medeleffekt i MW och eSett:s vidare aggregering kontrollerades inte ordagrant.
- **Ämne/källa:** Elmarknadshandboken 26B – styrkt del: Plan per reglerobjekt; DSO-summering per elhandelsföretag, BRP och typ.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** UTILTS X
- **Svar:** 

##### F-292
- **Fråga:** Saknar stöd: Behandlings-/bevakningsläge, kontaktbevis och tre separata tidpunkter: Gridex process.
- **Ämne/källa:** Elmarknadshandboken 26B – styrkt del: Positivt APERAK är bara första kontrollen; hinder meddelas inom tre dagar på annat sätt (s.89).
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT X
- **Svar:** 

##### F-293
- **Fråga:** Saknar stöd: Rättelse när samma datum inte längre kan sändas, och AI/BI-filens teckenkodning och radslut.
- **Ämne/källa:** Elmarknadshandboken 26B – styrkt del: Rättelse med Z09G samma datum.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z09F X
- **Svar:** 

##### F-294
- **Fråga:** Saknar stöd: ERC när två LI är lika saknas
- **Ämne/källa:** Elmarknadshandboken 26B – styrkt del: Separat LI mot frånträdande
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z05L 226
- **Svar:** 

##### F-295
- **Fråga:** Saknar stöd: Val av ankare (faktisk sänddag) och jämförelsen med exemplets 211/205 är Gridex tolkning.
- **Ämne/källa:** Elmarknadshandboken 26B – styrkt del: Sändning senast hävningsdagen.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z08 X
- **Svar:** 

##### F-296
- **Fråga:** Saknar stöd: Hur värdena beräknas när föregående år saknas (ny punkt) och att metoden dokumenteras är Gridex.
- **Ämne/källa:** Elmarknadshandboken 26B – styrkt del: Tolv månadsvärden i S02 och fristen vid nyanslutning.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** S02 520
- **Svar:** 

##### F-297
- **Fråga:** Saknar stöd: Samma LI, fält 211 och Z22/Z25-koppling vid hävning samt Gridex bindning.
- **Ämne/källa:** Elmarknadshandboken 26B – styrkt del: Tre dagar efter Z03L, samtidigt med Z04L/Z04A, svar på Z08H inom tre dagar.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z05L X
- **Svar:** 

##### F-298
- **Fråga:** Saknar stöd: Skyddad handläggningsväg före sändning och bedömning per AI-riktning är Gridex designval.
- **Ämne/källa:** Elmarknadshandboken 26B – styrkt del: Tre skyddsgrader; kund-id vid skyddad folkbokföring; sekretessmarkering använder ordinarie uppgifter.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT X
- **Svar:** 

##### F-299
- **Fråga:** Saknar stöd: Att återtag av främmande ärende eller fel aktörspar inte får påverka annan leverans är Gridex skyddsregel.
- **Ämne/källa:** Elmarknadshandboken 26B – styrkt del: Z03C återtar eget ärende med samma 226.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z03C 202
- **Svar:** 

##### F-300
- **Fråga:** Saknar stöd: Beräkningsregel för avdrag vid uttag mindre än tilldelad andel, rättad andel och dubblerad hösttimme.
- **Ämne/källa:** Elmarknadshandboken 26B – styrkt del: Z05L/Z04D-flödet vid avtalsslut och undantaget från mottagningsplikt vid energidelning.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z05L X
- **Svar:** 

##### F-301
- **Fråga:** Saknar stöd: Att balansansvarsbyte inte ger brytavläsning och att UTILTS saknar Z09B-ärendereferens står inte i H (Gridex tolkning)
- **Ämne/källa:** Elmarknadshandboken 26B – styrkt del: Z09B per anläggning, APERAK och AI-lista före/efter
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT X
- **Svar:** 

##### F-302
- **Fråga:** Saknar stöd: H säger inte uttryckligen att förloppet stannar vid positiv APERAK.
- **Ämne/källa:** Elmarknadshandboken 26B – styrkt del: Z09F skickas även när metoden redan är kvart.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z09FG X
- **Svar:** 

##### F-303
- **Fråga:** Saknar stöd: När ny Z03 ska skickas efter återtaget är Gridex villkor.
- **Ämne/källa:** Elmarknadshandboken 26B – styrkt del: Återtag av egen Z03 med Z03C och dess frist.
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

##### F-307
- **Fråga:** Saknar stöd: Organisatörens uppdrag medför ingen automatisk Z13-behörighet eller tillgång till mätvärden och "okänt underlag lämnas för utredning" är Gridex designval. Obs: deltagargränsen är "eller" mellan omsättning och balansomslutning, i linje med raden.
- **Ämne/källa:** Elmarknadslagen – styrkt del: Definition (förnybart, överlåtarens huvudsakliga verksamhet), 250/50/43/6 MW, samma elområde, organisatörens sex funktioner och undantag.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z13 X
- **Svar:** 

##### F-308
- **Fråga:** Saknar stöd: Riksdagsbeslut 15 juni och publicering 24 juni står inte i underlaget.
- **Ämne/källa:** Elmarknadslagen – styrkt del: Ikraftträdande och upphävande; utfärdad 2026-06-18.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-309
- **Fråga:** Saknar stöd: Märkning av affärshändelse, att ingen automatisk slutsats dras om utsett företag och val av kanal är Gridex designval. Hänvisningen "ellagen 6 kap. 3 §" i grunden är fel – regeln står i elmarknadslagen 10 kap.
- **Ämne/källa:** Elmarknadslagen – styrkt del: Roller och art. 5.3-undantaget; 10 kap. 4 §.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-310
- **Fråga:** Saknar stöd: Flytt utan byte enligt ELHANDEL 2025 K p. 3.10 saknar källa i underlaget.
- **Ämne/källa:** Elmarknadslagen – styrkt del: Sex veckor vid leverantörsbyte.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-311
- **Fråga:** Saknar stöd: Att preliminär debitering ska utgå från just kundens förbrukning och dokumentationskravet.
- **Ämne/källa:** Elmarknadslagen – styrkt del: Skillnaden fastkraftsavtal/fastpris och undantaget från fakturering på uppmätt förbrukning.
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

##### F-317
- **Fråga:** Saknar stöd: Hur överskott hanteras när andelen överstiger uttaget, och att avdraget inte påverkar energiskatt/nätavgift och BRP.
- **Ämne/källa:** Elsystemförordningen – styrkt del: Avdrag per kvart; samma elområde (elmarknadslagen 14 kap. 3 §).
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-318
- **Fråga:** Saknar stöd: Förarbetet finns inte i underlaget; ingen Ediel-fältplats för andelen.
- **Ämne/källa:** Elsystemförordningen – styrkt del: Basuppgifter och andelsavdrag.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-319
- **Fråga:** Saknar stöd: Att EIFS meddelade med stöd av upphävda förordningar fortsätter att gälla oförändrade står i Ei:s föreskriftsregister/webb, som saknas i underlaget.
- **Ämne/källa:** Elsystemförordningen – styrkt del: Bemyndigandena byter författning 2027-01-01.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-320
- **Fråga:** Saknar stöd: Hantering vid inflyttning (saknad historik, inget visande av föregående innehavares förbrukning, presentation): förordningen anger inget, Gridex design.
- **Ämne/källa:** Elsystemförordningen – styrkt del: Jämförelse med samma period föregående år och med normaliserad/riktmärkt elanvändare.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT X
- **Svar:** 

##### F-321
- **Fråga:** Saknar stöd: Att Z09F ska användas för kvartsmätning (vägledningen saknas)
- **Ämne/källa:** Elsystemförordningen – styrkt del: Kvartsunderlag
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z09F X
- **Svar:** 

##### F-322
- **Fråga:** Saknar stöd: 31 mars, 1 juli, cirkeldiagram, tre decimaler och g/kWh står i EIFS 2025:4 (H s.183 hänvisar dit), som saknas i underlaget.
- **Ämne/källa:** Elsystemförordningen – styrkt del: Skyldighet, föregående år, faktura, ursprungsgarantier/residualmix.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT X
- **Svar:** 

##### F-323
- **Fråga:** Saknar stöd: Versionering av anmälans uppgifter är Gridex design.
- **Ämne/källa:** Elsystemförordningen – styrkt del: Tre slags anmälan, hushållsfallet och försäkran.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z15 X
- **Svar:** 

#### Delvis styrkt i: Generella tekniska regler 24.A

##### F-324
- **Fråga:** Saknar stöd: Vilket värde CONTRL ska bära när originalets 0026 är tomt; ingen regel i T.
- **Ämne/källa:** Generella tekniska regler 24.A – styrkt del: 0026 används i CONTRL-svar på PRODAT.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT X
- **Svar:** 

##### F-325
- **Fråga:** Saknar stöd: Motpartens igenkänning av äldre ID, svarsprofil och LI för ärende initierat före gränsen, samt utfall vid bilateral omsändning.
- **Ämne/källa:** Generella tekniska regler 24.A – styrkt del: Aktuell version, tvåveckorsövergång och versionsregel vid omsändning.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT X
- **Svar:** 

##### F-326
- **Fråga:** Saknar stöd: Uppdelningen transportkvitto/XML-applikationskvitto/marknadsutfall och val av återförsöksregel per detaljprofil är Gridex design.
- **Ämne/källa:** Generella tekniska regler 24.A – styrkt del: Asynkron ECP utan leveransgaranti; kvittens och återsändning i affärsapplikationen.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-327
- **Fråga:** Saknar stöd: Detaljerna om UCF/UCM/UCS/UCD-positioner och ordning i D.3 står i syntaxreglerna [7] (ISO 9735/UN CONTRL D.3), som saknas i underlaget. Profilval per avtal är Gridex.
- **Ämne/källa:** Generella tekniska regler 24.A – styrkt del: Att D.3/1997 har koderna 4, 7 och 8 och att Ediel avviker med 1/4.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** CONTRL X
- **Svar:** 

##### F-328
- **Fråga:** Saknar stöd: Eget tekniskt utfall per UNB är Gridex datamodell.
- **Ämne/källa:** Generella tekniska regler 24.A – styrkt del: CONTRL refererar mottaget UNB via 0020.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z03 X
- **Svar:** 

##### F-329
- **Fråga:** Saknar stöd: Krav på BSP-produkt- och avtalskvalificering hos Svenska kraftnät saknar källa i underlaget.
- **Ämne/källa:** Generella tekniska regler 24.A – styrkt del: DELFOR/QUOTES i T; APERAK-avsnittet för QUOTES/SLSRPT borttaget.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** APERAK X
- **Svar:** 

##### F-330
- **Fråga:** Saknar stöd: Motsägelse mellan T och CP 4.4.7 c; marginaltider A.3.4/A.3.5/A.4.8 kontrollerades inte i denna omgång.
- **Ämne/källa:** Generella tekniska regler 24.A – styrkt del: Föregående CRL och larm.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT X
- **Svar:** 

##### F-331
- **Fråga:** Saknar stöd: Kvittens och kod när ett giltigt tecken (Å/Ä/Ö) bryter en identifierarregel; att Windows-1252 inte används är härlett.
- **Ämne/källa:** Generella tekniska regler 24.A – styrkt del: ISO 8859-1 för UNOC, styrtecken ger negativt CONTRL, rekommenderad konvertering av diakritik (6.1.1).
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-332
- **Fråga:** Saknar stöd: Signifikanta nollor i fast numeriskt format (UNB/S004) och decimaltolkning bygger på ISO 9735/UN R.1157, som saknas. Syntaxkontroll före normalisering är Gridex designval.
- **Ämne/källa:** Generella tekniska regler 24.A – styrkt del: Inledande nollor, avslutande blanktecken, NBSP och SHY.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** UNB X
- **Svar:** 

##### F-333
- **Fråga:** Saknar stöd: Operatörsgrind per klartextsändning är Gridex val; företräde mellan T och CP-SVK v5 4.4.7 c är öppet.
- **Ämne/källa:** Generella tekniska regler 24.A – styrkt del: Kryptering, undantag kvittenser, klartext över TLS, larm.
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

##### F-336
- **Fråga:** Saknar stöd: REV4-FLOW-04: Svk:s förhandsgodkännande av ombud, anmält ansvarsområde, eget EDI-avtal och skillnaden mellan EDI-avtal 2016 och 2026 §§2.1–2.2.
- **Ämne/källa:** Generella tekniska regler 24.A – styrkt del: REV4-FLOW-05 (separata ECP-endpoints/EIC-V per företrädd aktör), REV4-FLOW-07 (organisatör av energidelning, 14 kap. 9 §) och REV4-FLOW-08 (10 kap. 4 §).
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z13 X
- **Svar:** 

##### F-337
- **Fråga:** Saknar stöd: Krav på eget legitimt LI och egen anläggningsidentitet är Gridex.
- **Ämne/källa:** Generella tekniska regler 24.A – styrkt del: Releasetecknet ? och dess hantering i UNA.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z09D 226
- **Svar:** 

##### F-338
- **Fråga:** Saknar stöd: Val av schema, kvittensreferenser och negativkod per konkret XML-kanal: T hänvisar till Common Nordic XML rules [5] och ENTSO-E Acknowledgement [9], som inte finns i underlaget.
- **Ämne/källa:** Generella tekniska regler 24.A – styrkt del: Två XML-kvittensvarianter (eSett/ENTSO-E respektive CIM IEC 62325-451-1), T §2.3 s.20.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** CONTRL X
- **Svar:** 

##### F-339
- **Fråga:** Saknar stöd: UNOC:3 utan UNA, 0083=4 och ISO 9735 Amd.1 (ISO 9735 saknas)
- **Ämne/källa:** Generella tekniska regler 24.A – styrkt del: UNA alltid, separatorer enligt UNA
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** CONTRL X
- **Svar:** 

##### F-340
- **Fråga:** Saknar stöd: Versionera XML-schema separat per motpart och process är Gridex designval.
- **Ämne/källa:** Generella tekniska regler 24.A – styrkt del: XML-deklaration, ingen BOM, ämnesformat, application/xml.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

#### Delvis styrkt i: PRODAT 26.A

##### F-341
- **Fråga:** Saknar stöd: Felkoden ERC 42 med FTX 216.
- **Ämne/källa:** PRODAT 26.A – styrkt del: 06:00 är fel tidpunkt för Z10 i el.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z04D 216
- **Svar:** 

##### F-342
- **Fråga:** Saknar stöd: Påståendet om Handbokens förbud och XOR per dokument kontra flera dokument.
- **Ämne/källa:** PRODAT 26.A – styrkt del: 109 i A903 med A902 40 när 210 och 211 kommer samtidigt i Z09D.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z09D 210
- **Svar:** 

##### F-343
- **Fråga:** Saknar stöd: UNSM D.97A (C106 villkorat) finns inte i underlaget; källan anger inget värde för A255 när originalet saknar 1004.
- **Ämne/källa:** PRODAT 26.A – styrkt del: 203 obligatoriskt; A255 återger originalets 1004.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT 203
- **Svar:** 

##### F-344
- **Fråga:** Saknar stöd: Att 1156 inte ger alternativ källidentitet är Gridex tolkning.
- **Ämne/källa:** PRODAT 26.A – styrkt del: 208 mottagare, 226 i RFF LI högst 35, 260 treställig.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z03C X
- **Svar:** 

##### F-345
- **Fråga:** Saknar stöd: Att 1156 är X i varje C506-tillämpning lästes inte; bindning till eget SG16 är Gridex.
- **Ämne/källa:** PRODAT 26.A – styrkt del: 226 högst 35, 260 treställig, 261 i RFF+ANJ, 262 under NAD Z02.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z03 X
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

##### F-349
- **Fråga:** Saknar stöd: Portalens faktiska godkännande, motpartsväg i felgrenen och äldre tillstånds-ID är driftbevis utan källa.
- **Ämne/källa:** PRODAT 26.A – styrkt del: 23-DGI-PRODAT för DGI-fallen och 23-DDQ-PRODAT i C364.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT 364
- **Svar:** 

##### F-350
- **Fråga:** Saknar stöd: Att naturgas utesluter de fyra huvudtyperna och UNB/NAD-kontrollerna lästes inte.
- **Ämne/källa:** PRODAT 26.A – styrkt del: 23-DGI-PRODAT och energitjänsterollen.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT 311
- **Svar:** 

##### F-351
- **Fråga:** Saknar stöd: Kravet på separat korrelerad motpartskörning för EU-tekniskt byte (VD01-113–119) och vad ett kvitto styrker är Gridex verifieringsval.
- **Ämne/källa:** PRODAT 26.A – styrkt del: 24-timmarsfönstret och automatisk avslutning (§2.12).
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z03L X
- **Svar:** 

##### F-352
- **Fråga:** Saknar stöd: Att Z05C saknar 213/214/218/259/242/254/508 kontrollerades inte mot undertypsnoterna. Syskonstatus vid negativ delprojektion är Gridex designfråga.
- **Ämne/källa:** PRODAT 26.A – styrkt del: 240 bara gas, 310 bara vid dödsfall, 319 annan funktion.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z05C X
- **Svar:** 

##### F-353
- **Fråga:** Saknar stöd: Raden säger "inget 242" – källan säger "Produktkod 242 Alltid 6113". Raden är fel på den punkten. 217=Z02, 222=M och 254=Z31 kontrollerades inte i avsnittet.
- **Ämne/källa:** PRODAT 26.A – styrkt del: 259=800, 218=9, 214=1.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z04D 214
- **Svar:** 

##### F-354
- **Fråga:** Saknar stöd: Att ERC 42 och A904 314 samtidigt ska anges vid globalt sekvensfel står inte i källan.
- **Ämne/källa:** PRODAT 26.A – styrkt del: 27 vid sekvensfel; 34 när någon anläggning kan läsas.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z05C X
- **Svar:** 

##### F-355
- **Fråga:** Saknar stöd: GRIDEX: byggmatris, digest och bindningspunkter.
- **Ämne/källa:** PRODAT 26.A – styrkt del: 310 bara vid dödsfall.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z06E 310
- **Svar:** 

##### F-356
- **Fråga:** Saknar stöd: Utgående X och ignorerat inkommande F310 är Gridex provgren.
- **Ämne/källa:** PRODAT 26.A – styrkt del: 310 endast vid dödsfall.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z06 310
- **Svar:** 

##### F-357
- **Fråga:** Saknar stöd: Att ett extra 310 i Z05C inte ensamt ger negativ APERAK.
- **Ämne/källa:** PRODAT 26.A – styrkt del: 310 utelämnas utanför dödsfall.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z05C 310
- **Svar:** 

##### F-358
- **Fråga:** Saknar stöd: Bindning till eget kvalificerat original före sändning är Gridex.
- **Ämne/källa:** PRODAT 26.A – styrkt del: 321 med DTM+91, utelämnas tills vidare och i Z14N, historisk gräns i Z13VH.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z13VH 321
- **Svar:** 

##### F-359
- **Fråga:** Saknar stöd: Bör kunna representeras fysiskt i rätt produktionsprofil är Gridex.
- **Ämne/källa:** PRODAT 26.A – styrkt del: 321/323 villkorade; inga i Z14N; N = Z96.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z14N 321
- **Svar:** 

##### F-360
- **Fråga:** Saknar stöd: Att E37 inte används i Z18: P s.77 och Bilaga 4 s.125 listar E37 utan att begränsa det till Z15.
- **Ämne/källa:** PRODAT 26.A – styrkt del: 322 (A74/A75) i Z15 och utelämnad i Z18; 324 under CCI++Z25 i Z15/Z18; 326 DTM+693 villkorat; 327 R i Z15 och Z18.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z15 322
- **Svar:** 

##### F-361
- **Fråga:** Saknar stöd: Att FR/DO/BRP och 226/260/262 inte får lånas från annan källa är Gridex implementering.
- **Ämne/källa:** PRODAT 26.A – styrkt del: 89/9 och 260 med tre tecken.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z09D 207
- **Svar:** 

##### F-362
- **Fråga:** Saknar stöd: Behörig felväg när juridisk avsändare inte kan styrkas är Gridex designbeslut (står i raden).
- **Ämne/källa:** PRODAT 26.A – styrkt del: A207/NAD+FR och A208/NAD+DO med 160/SVK.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT X
- **Svar:** 

##### F-363
- **Fråga:** Saknar stöd: Fördelningen av 261, XA, UD, IT, IV, 254 och 508 på andra villkor och "subtypsvis sändurval": inte kontrollerad mot källan, Gridex byggbeslut.
- **Ämne/källa:** PRODAT 26.A – styrkt del: AB begärs; NA är giltig kod.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z09FG 261
- **Svar:** 

##### F-364
- **Fråga:** Saknar stöd: Bindning av svar till egen fysisk källa är Gridex implementering.
- **Ämne/källa:** PRODAT 26.A – styrkt del: AB vid sändning och NA tolereras vid mottagning.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z05C X
- **Svar:** 

##### F-365
- **Fråga:** Saknar stöd: För TGT av en produkt för ombud kan särskild funktionstäckning krävas stöds inte; GT säger att ombud inte berörs i TGT.
- **Ämne/källa:** PRODAT 26.A – styrkt del: AGT för egen roll; ombudsroll inget AGT; CESAR enbart U5.1.10.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-366
- **Fråga:** Saknar stöd: REV4-FLOW-01/02: EDI-avtal 2026 (§3.3 90 dagar, §14.1 giltighet). Avtalet saknas i underlaget.
- **Ämne/källa:** PRODAT 26.A – styrkt del: AGT i produktionsmiljö mot 91100 och möjligheten till gemensam adress.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT X
- **Svar:** 

##### F-367
- **Fråga:** Saknar stöd: Wirevärde för ”Giltigt tillstånd saknas”.
- **Ämne/källa:** PRODAT 26.A – styrkt del: B71–B76 i fält 323 och det felaktiga exemplet CAV+A02 direkt under kodlistan.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT 323
- **Svar:** 

##### F-368
- **Fråga:** Saknar stöd: Wirevärde för ”Giltigt tillstånd saknas”.
- **Ämne/källa:** PRODAT 26.A – styrkt del: B71–B76 och undantaget för icke-fysisk person.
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

##### F-373
- **Fråga:** Saknar stöd: Kompletterande ERC/A904 och avgränsning av fel i läsbart objekt.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Bruten LIN-sekvens ger kod 27 för hela meddelandet.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z09FG 314
- **Svar:** 

##### F-374
- **Fråga:** Saknar stöd: Prövning av två SG8 var för sig och bindning till RFF LI/Z07 är Gridex.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Bruten sekvens ger 27; register (C829) bara i Z04/Z06/Z10.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z13 258
- **Svar:** 

##### F-375
- **Fråga:** Saknar stöd: Ny ärendereferens för nytt L/LK efter C (Handboken ej läst) och kravet på autentiskt tidigare avslut är Gridex.
- **Ämne/källa:** PRODAT 26.A – styrkt del: C-meddelandet använder det annullerade ärendets 226.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z05C X
- **Svar:** 

##### F-376
- **Fråga:** Saknar stöd: Företrädet för oanvänt X/D i bilaga 4 lästes inte.
- **Ämne/källa:** PRODAT 26.A – styrkt del: CCI Z17 + CAV Z41; 1131/3055/7110 X.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z17 310
- **Svar:** 

##### F-377
- **Fråga:** Saknar stöd: Rollval för ESCO-bladets provobjekt (rad 70–76) tills portalacceptans styrkts och separat test av misstänkt DDQ från DGI: Gridex provdesign.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Cellvärdena (sju celler 23-DGI-PRODAT, C364 23-DDQ-PRODAT) och P:s regel för fel/saknad 311.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT 364
- **Svar:** 

##### F-378
- **Fråga:** Saknar stöd: Att Z09B kräver eget DTM+157 trots ”Z09 utom Z09D” stämmer; gällandedagens styrning är Gridex.
- **Ämne/källa:** PRODAT 26.A – styrkt del: DTM+157 med format 203.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z09B X
- **Svar:** 

##### F-379
- **Fråga:** Saknar stöd: Att AB är ordinarie sändregel är Gridex val. Bilaga 4 s.122 anger E2SE5A; se fråga i grupp 49.
- **Ämne/källa:** PRODAT 26.A – styrkt del: E2SE6A, och AB/NA som giltiga koder.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z08 X
- **Svar:** 

##### F-380
- **Fråga:** Saknar stöd: Utfall när status saknas eller är fel är härlett ur status D och P s.93; bindning till beständigt händelsebeslut är Gridex.
- **Ämne/källa:** PRODAT 26.A – styrkt del: E34 och Z41 vid dödsfall.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z09E 223
- **Svar:** 

##### F-381
- **Fråga:** Saknar stöd: Kod för kundstatus vid konkurs: H nämner konkurs men P har bara Z41.
- **Ämne/källa:** PRODAT 26.A – styrkt del: E34 och Z41 vid dödsfall.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z09E X
- **Svar:** 

##### F-382
- **Fråga:** Saknar stöd: Hänvisningen till Q46 i Gridex kalkyl och utelämnande av 217 i B/D/E kontrollerades inte.
- **Ämne/källa:** PRODAT 26.A – styrkt del: E64 i 223 för Z09F, E32 för Z09G, 217 obligatorisk i F/G med kvart resp. nätägaren avgör, Z02 utgått.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT 223
- **Svar:** 

##### F-383
- **Fråga:** Saknar stöd: Ingen ersättningsreferens i A255 (SF-02/VD-06), bevarade fakta och öppet beslut utan affärseffekt: Gridex process; fel mottagare enligt L-Svk1.
- **Ämne/källa:** PRODAT 26.A – styrkt del: ERC 40 med FTX 102 vid oläsbart huvud; avvikande BGM/1225 ger kontakt men inget negativt CONTRL.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT X
- **Svar:** 

##### F-384
- **Fråga:** Saknar stöd: Funktionen "Z07" finns inte bland P 26.A:s 13 funktioner (s.14); ACW-bindningen är Gridex.
- **Ämne/källa:** PRODAT 26.A – styrkt del: ERC 41 med A904 210 när obligatoriskt startdatum saknas.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z07 210
- **Svar:** 

##### F-385
- **Fråga:** Saknar stöd: PROV: att E2SE6A tar emot båda ordningarna och E2SE7A avvisar paren är lokala provresultat.
- **Ämne/källa:** PRODAT 26.A – styrkt del: ERC, FTX och RFF i samma SG3; A209 via RFF+Z07 och A226 via RFF+LI.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT X
- **Svar:** 

##### F-386
- **Fråga:** Saknar stöd: Syskons kvittensrätt och skyddad beslutskedja vid objektsfel: Gridex implementering.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Egen 314, 209 och 211 per LIN i Z05; 258 används inte i Z05 (inga senare register, jfr s.16 "se Bilaga 2").
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z05L X
- **Svar:** 

##### F-387
- **Fråga:** Saknar stöd: Felklassningen (tekniskt ogiltig komponent, saknad, dubbel, extra X/506) är Gridex.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Ett CAV per kvalificerad SG14.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z04L X
- **Svar:** 

##### F-388
- **Fråga:** Saknar stöd: GRIDEX: att historik inte skrivs om eller lämnas till obehörig leverantör.
- **Ämne/källa:** PRODAT 26.A – styrkt del: F210 villkorat obligatoriskt i Z06 före leveransstart.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z06E 209
- **Svar:** 

##### F-389
- **Fråga:** Saknar stöd: Handbokens ”idag eller senare” och övriga ankare lästes inte.
- **Ämne/källa:** PRODAT 26.A – styrkt del: F216 med DTM+157 och format 203.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z09FG 216
- **Svar:** 

##### F-390
- **Fråga:** Saknar stöd: Att F210:s krav avser verklig framtida leveransstart i Z06E-grenen är Gridex tolkning.
- **Ämne/källa:** PRODAT 26.A – styrkt del: F216 som ändringstidpunkt i Z06.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z06E 216
- **Svar:** 

##### F-391
- **Fråga:** Saknar stöd: F261, F513, F254 och FTX/F303 kontrollerades inte. Modellfiguren för Z09B (s.30) är en bild som inte gick att läsa.
- **Ämne/källa:** PRODAT 26.A – styrkt del: F217 och kundgruppen används inte i Z09B.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z09B 217
- **Svar:** 

##### F-392
- **Fråga:** Saknar stöd: Riktad positiv och negativ kontroll är Gridex provval.
- **Ämne/källa:** PRODAT 26.A – styrkt del: F222 R i Z06 som CCI Z12 och CAV/7110.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z06E 222
- **Svar:** 

##### F-393
- **Fråga:** Saknar stöd: EU-kedjan F = E + validerad serie (2023/1162 Tabell IV) lästes inte.
- **Ämne/källa:** PRODAT 26.A – styrkt del: F325 identifierar tillståndet och F226 ärendet.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** UTILTS 325
- **Svar:** 

##### F-394
- **Fråga:** Saknar stöd: C829 i Z09 och separat ERC/A904-rad kontrollerades inte. GRIDEX: separering av Z09D-dokument.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Felaktig LIN-sekvens ger helavvisning med kod 27.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z09D 314
- **Svar:** 

##### F-395
- **Fråga:** Saknar stöd: Giltigt Ediel-id och aktuellt balansansvar kräver extern källa (Edielregistret/eSett).
- **Ämne/källa:** PRODAT 26.A – styrkt del: Format för 260 och kodlisteansvarig 9/89 för 209.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z09FG 207
- **Svar:** 

##### F-396
- **Fråga:** Saknar stöd: Kontroll av produktionsmätning, BRP och nätets egen LI vid mottagning är Gridex kontrollval.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Fält 319 obligatoriskt i Z04D.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT 319
- **Svar:** 

##### F-397
- **Fråga:** Saknar stöd: Övergången S17→S19 och E2SE6A→E2SE7A för pågående energidelningsärenden 2027.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Fältregler för 217/508/222/506/513 i Z13/Z14 enligt P 26.A.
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

##### F-402
- **Fråga:** Saknar stöd: B28 och effektmåttet står i NBS BRS, som saknas; H avviker (≥).
- **Ämne/källa:** PRODAT 26.A – styrkt del: Gränsen > 50 MW i P och produktlistan.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-403
- **Fråga:** Saknar stöd: Att handboken skickar en Z09B per anläggning står inte uttryckligen (H s.97 talar om "de aktuella uttagspunkterna"); enkel per-anläggningsanmälan är Gridex val.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Helavvisning med BGM 27 vid obrukbar LIN-sekvens.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z09B X
- **Svar:** 

##### F-404
- **Fråga:** Saknar stöd: Om UNB-tiden i exemplet är lokal tid.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Iakttagelsen stämmer: UNB 15:04 och DTM 15:03 den 18 oktober (sommartid).
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT X
- **Svar:** 

##### F-405
- **Fråga:** Saknar stöd: Regeln att framtida version aldrig väljs enbart på indata och att saknad och felaktig uppgift ger olika felutfall är Gridex designval.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Kapitel 2.2 går före motstridig kontroll i bilaga 4. P s.91: om villkoren i bilaga 4 inte är uppfyllda avvisas anläggningen.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT X
- **Svar:** 

##### F-406
- **Fråga:** Saknar stöd: Separata felgrenar (fel händelse, för tidig anvisning, fel aktör) och ramar för version/sändtid: Gridex; ERC per gren anges inte (L-V54-14).
- **Ämne/källa:** PRODAT 26.A – styrkt del: Kontroll av eget område och A209/A226-referenser i APERAK.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z04A 260
- **Svar:** 

##### F-407
- **Fråga:** Saknar stöd: Lager för testflagga, kvittensbegäran och policy för verklig sändning är Gridex.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Kuvertkoder för el och gas.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z01 X
- **Svar:** 

##### F-408
- **Fråga:** Saknar stöd: PROV: portalens godkännande och motpartsväg i felgrenen. Matchningen mellan 327 och rapportstopp är öppen driftfråga.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Källfastställda delar: 23-DGI-PRODAT, värdet i APERAK vid fel 311, UTC+01.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT 364
- **Svar:** 

##### F-409
- **Fråga:** Saknar stöd: GRIDEX: separat matchning mot tidigare original.
- **Ämne/källa:** PRODAT 26.A – styrkt del: L motsvarar Z22 och LK Z23.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z01 223
- **Svar:** 

##### F-410
- **Fråga:** Saknar stöd: Omvänd namnordning och kravet på accepterat eget Z01-original lästes inte / är Gridex.
- **Ämne/källa:** PRODAT 26.A – styrkt del: NAD+UD med Namn1 och landskod.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z01 227
- **Svar:** 

##### F-411
- **Fråga:** Saknar stöd: Utfallet när positivt CONTRL redan sänts och routingfelet upptäcks senare, och när NAD+MR är en korrekt identitet för annan aktör.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Negativt APERAK vid fel mottagare/subadress och negativt CONTRL om ingen applikation nås.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** APERAK X
- **Svar:** 

##### F-412
- **Fråga:** Saknar stöd: Att även känt dödsfall ska ge 42/310 i Z09 saknar stöd i lästa sidor; Gridex provförväntan.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Ogiltig kod (t.ex. U) i 310 ger felaktigt värde.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z09 310
- **Svar:** 

##### F-413
- **Fråga:** Saknar stöd: Utfallet "känd death ger 42/310" i Z06 (ej E) står inte i källan.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Okänd kod (U) i 310 ger ERC 42/A904 310.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z06 310
- **Svar:** 

##### F-414
- **Fråga:** Saknar stöd: Hantering när UCI-korrelation når flera försök, motsägande kvittenser och oklart SMTP-utfall är Gridex process (SF-04).
- **Ämne/källa:** PRODAT 26.A – styrkt del: Omsändning efter negativt CONTRL och ny BGM efter negativt APERAK.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** CONTRL X
- **Svar:** 

##### F-415
- **Fråga:** Saknar stöd: 91109 i TGT och triage vid konflikt mellan flagga och väg är Gridex designval. L-Svk34 avser certifikat och hör inte till raden.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Portalen utan flagga; 91100/PRODAT; bilateral överenskommelse.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** UNB X
- **Svar:** 

##### F-416
- **Fråga:** Saknar stöd: Vänteläge som intern status, hantering av tidig Z04 och sent svar: Gridex process.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Positiva APERAK hanteras automatiskt; inget "väntekö"-APERAK för mottaget men obehandlat PRODAT (s.88).
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT X
- **Svar:** 

##### F-417
- **Fråga:** Saknar stöd: Registrering i provkvitto (Gridex) och TLS-kravet i drift (L-Svk34).
- **Ämne/källa:** PRODAT 26.A – styrkt del: Prov utan nyttolastkryptering via hänglåset.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT X
- **Svar:** 

##### F-418
- **Fråga:** Saknar stöd: Om ett extra sänt fält med falskt villkor ger negativ APERAK hos mottagaren.
- **Ämne/källa:** PRODAT 26.A – styrkt del: RFF+Z05 ska inte byggas i Z13.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z13 209
- **Svar:** 

##### F-419
- **Fråga:** Saknar stöd: Att Z05L ska bära samma LI och 211 kontrollerades inte. Separata led för APP och affärsprojektion är Gridex design.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Riktning för Z08 och koden Z25 för H.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z08 X
- **Svar:** 

##### F-420
- **Fråga:** Saknar stöd: GRIDEX: visning av separata fält.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Riktningar, Z24 och positiv APERAK på Z03C före Z04L/LK.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z03 X
- **Svar:** 

##### F-421
- **Fråga:** Saknar stöd: ”Dubblerad 223 är ej entydig” och egen status/LI för Z14N är Gridex kontroll.
- **Ämne/källa:** PRODAT 26.A – styrkt del: S17 i Z13/Z14/Z15/Z18, S18 aldrig i Z18, Z96 för Z14N.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z13 223
- **Svar:** 

##### F-422
- **Fråga:** Saknar stöd: Krav på unik skickad bytebunden egen originalkälla och skyddad bindning: Gridex implementering.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Samma nätområde och ärendereferens som i avsänt Z03.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z04L X
- **Svar:** 

##### F-423
- **Fråga:** Saknar stöd: Formgiltig extra X ska ej ensamt ge negativ APERAK står inte i källan.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Streck i Z01/Z02; 27 vid sekvensfel.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z01 222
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

##### F-428
- **Fråga:** Saknar stöd: Gasundantaget och skillnaden lagliga/tekniska parter lästes inte.
- **Ämne/källa:** PRODAT 26.A – styrkt del: V/S17, VH/S18, N/Z96, 23-DGI-PRODAT.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z13V 311
- **Svar:** 

##### F-429
- **Fråga:** Saknar stöd: GRIDEX: BGM-partition och kvittensregler för lokal APP-diagnos. Konflikten med E2SE5A på s.122, se grupp 49.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Versionskod och AB/NA.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** APERAK X
- **Svar:** 

##### F-430
- **Fråga:** Saknar stöd: Källan är motsägelsefull: segmentbeskrivningen anger E2SE6A, bilaga 4 E2SE5A.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Versionskoden i UNH väljer profil.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z04LK X
- **Svar:** 

##### F-431
- **Fråga:** Saknar stöd: Valet "enligt oberoende historik för egen elmätare" och provgrenarna: Gridex implementering.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Villkorlig obligatorisk 242 och 254 i Z10.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z10M 242
- **Svar:** 

##### F-432
- **Fråga:** Saknar stöd: NAD+UD/NAD+IT och anläggningsadress även när den är lika med kundens lästes inte.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Z02: 217 R, 210 och 261 utelämnas.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z01 202
- **Svar:** 

##### F-433
- **Fråga:** Saknar stöd: Bindning även via nätägare, leverantör, anläggning och område samt att ingen ERC ges: Gridex.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Z04 binds till rätt Z03 via ärendereferens.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z03L 202
- **Svar:** 

##### F-434
- **Fråga:** Saknar stöd: Bytebunden kvalificerad normalväg och skyddad kontroll av avvikande bevarat Z03-område: Gridex implementering.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Z04L/LK ska ha samma nätområde som avsänd Z03.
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

##### F-438
- **Fråga:** Saknar stöd: Att Z03LK äger uppgiften vid nyanslutning och att kundens direkta begäran är egen process är Gridex tolkning.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Z09F/G under pågående leverans och 513 i Z13/Z14.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z09FG 513
- **Svar:** 

##### F-439
- **Fråga:** Saknar stöd: Överlåtarens godkännande på Mina sidor (Ei-vägledning).
- **Ämne/källa:** PRODAT 26.A – styrkt del: Z13 i energitjänsterollen.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z13 X
- **Svar:** 

##### F-440
- **Fråga:** Saknar stöd: EU-objekt G och kopplingen till EIFS 12:8 lästes inte.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Z13 med 23-DGI-PRODAT.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT 311
- **Svar:** 

##### F-441
- **Fråga:** Saknar stöd: Att överlåtaren godkänner på Mina sidor och vägledningens Z09D-tolkning står i vägledningen s.4, som saknas.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Z13 med ANJ från behörig energitjänstpart.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z09D X
- **Svar:** 

##### F-442
- **Fråga:** Saknar stöd: Felkoden för en mottagen gas-Z13 anges inte; A903 100 ("Meddelandetyp/funktion är inte implementerad", s.94) är närmast men inte uttryckligen kopplad. Gridex val.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Z13/Z14 används inte i gas.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z13 202
- **Svar:** 

##### F-443
- **Fråga:** Saknar stöd: Om A75 i Z15C ska avvisas.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Z15C-exemplet bär A74.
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

##### F-447
- **Fråga:** Saknar stöd: A903 109 gäller dess särskilda kombination kontrollerades inte.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Z27 för B; 216/157 obligatoriskt i Z09B; 210/211 hör till Z09D.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z09B 223
- **Svar:** 

##### F-448
- **Fråga:** Saknar stöd: ”Precis en slutdebiteringsgrund” från Z05LK och bilateral prövning per motpart är Gridex provutfall.
- **Ämne/källa:** PRODAT 26.A – styrkt del: Z41 vid dödsfall; konkurs kräver besked från förvaltaren; personnummerändring är kundinformationsändring (H 4.4).
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT X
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

##### F-453
- **Fråga:** Saknar stöd: REV4-P-14 (spärr för negativ APERAK när juridisk avsändare inte kan styrkas) är Gridex.
- **Ämne/källa:** PRODAT 27.A – styrkt del: A208-vägen och format.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT X
- **Svar:** 

##### F-454
- **Fråga:** Saknar stöd: Utredning när profilerat svar saknar A255, förbudet mot påhittad A255 och ombudsrutt i UNB/TLS är Gridex tolkning
- **Ämne/källa:** PRODAT 27.A – styrkt del: A255 R och A207/A208 med Ediel-id och landskod
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT X
- **Svar:** 

##### F-455
- **Fråga:** Saknar stöd: Spegling av UNB/NAD och partiell kvittens per linje (Gridex)
- **Ämne/källa:** PRODAT 27.A – styrkt del: ACW och A255
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z01 X
- **Svar:** 

##### F-456
- **Fråga:** Saknar stöd: Versionsbunden ACW/objektgruppskontroll och att 27/100 inte ger positivt helhetsbesked: Gridex tolkning.
- **Ämne/källa:** PRODAT 27.A – styrkt del: APERAK för 27.A el har E2SE7A; RFF+Z07/LI enligt §3.5; kod 27 = hela meddelandet avvisas.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT X
- **Svar:** 

##### F-457
- **Fråga:** Saknar stöd: Bevarande av DTM+693: exemplet anger 202706150800 i Z15C men 202706150700 i Z15
- **Ämne/källa:** PRODAT 27.A – styrkt del: DTM+164 i Z15C
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z15C X
- **Svar:** 

##### F-458
- **Fråga:** Saknar stöd: Motpartens igenkänning av äldre ID och LI för ärenden påbörjade före gränsen.
- **Ämne/källa:** PRODAT 27.A – styrkt del: E2SE7A och tvåveckorsövergången.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT 312
- **Svar:** 

##### F-459
- **Fråga:** Saknar stöd: Ingen ERC för överförd överenskommelse
- **Ämne/källa:** PRODAT 27.A – styrkt del: E34 kräver bilateral överenskommelse
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z06E 207
- **Svar:** 

##### F-460
- **Fråga:** Saknar stöd: Hur konkurs kommuniceras (Gridex val)
- **Ämne/källa:** PRODAT 27.A – styrkt del: E34/f310 gäller dödsfall
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT 202
- **Svar:** 

##### F-461
- **Fråga:** Saknar stöd: Hantering av pågående S17-ärenden vid övergången (L27-03).
- **Ämne/källa:** PRODAT 27.A – styrkt del: Energidelning från 1 jan i E2SE6A med S17 och 15 min; S18 används ej; S19 i 27.A från 1 april.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-462
- **Fråga:** Saknar stöd: Att R bara gäller när överordnad NAD används, och Z14N utan positiva fält
- **Ämne/källa:** PRODAT 27.A – styrkt del: Fältstatus
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z13 209
- **Svar:** 

##### F-463
- **Fråga:** Saknar stöd: Format 90/minut för F302 och undantagsregeln för 227 ej kontrollerade
- **Ämne/källa:** PRODAT 27.A – styrkt del: Fältstatus i Z13/Z14
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z14 249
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

##### F-466
- **Fråga:** Saknar stöd: Att omvänd namnordning inte ensam får avvisas finns inte i P
- **Ämne/källa:** PRODAT 27.A – styrkt del: Kontroll av DE1131/3055
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z06E X
- **Svar:** 

##### F-467
- **Fråga:** Saknar stöd: Versionsregeln för F312 (E2SE7A mot CAV+Z03 i exemplet) kontrollerades inte.
- **Ämne/källa:** PRODAT 27.A – styrkt del: Kvartskravet och S19 vid energidelning.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z13S 312
- **Svar:** 

##### F-468
- **Fråga:** Saknar stöd: Övergången till L639/Z06F respektive L917 bygger på det egna 2020-beskedet, som saknas.
- **Ämne/källa:** PRODAT 27.A – styrkt del: L403 ogiltig från 2020-01-01; avvisning senast 2020-04-01.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT X
- **Svar:** 

##### F-469
- **Fråga:** Saknar stöd: Att Z0xC återger samma LI och bevarar eget ANJ (Gridex korrelation)
- **Ämne/källa:** PRODAT 27.A – styrkt del: RFF+ANJ och release-tecken
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z03 X
- **Svar:** 

##### F-470
- **Fråga:** Saknar stöd: Edielnytt 2026-10-01 (ändringstest för energidelning) och datum 1 juli 2027 för sistahandsrollen: källa saknas i underlaget; användning av portalprovdata efter versionsval är Gridex rutin.
- **Ämne/källa:** PRODAT 27.A – styrkt del: Revisionsuppgifterna om fält 513, Z06E efter Z09E och ny transaktionstyp S19 (27.A.0/27.A.1, s.8).
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT 513
- **Svar:** 

##### F-471
- **Fråga:** Saknar stöd: Att en etikett i renderinput inte ger aktivering och knytning till nationell policy: Gridex.
- **Ämne/källa:** PRODAT 27.A – styrkt del: S19 i 27.A.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-472
- **Fråga:** Saknar stöd: Att 250 är gråmarkerat i Bilaga 4 s.126 syns inte i textversionen; kräver PDF-vyn.
- **Ämne/källa:** PRODAT 27.A – styrkt del: Status D och regeln om gråmarkerade fält.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z03L 250
- **Svar:** 

##### F-473
- **Fråga:** Saknar stöd: Utfallet när förutsättningarna för sistahandsleverantör saknas (P27 §2.1 s.15 säger bara "bör avvisas") samt Gridex rollprövning/tidsgräns.
- **Ämne/källa:** PRODAT 27.A – styrkt del: Status R i Z04 (s.22), väg SG16/RFF+Z05/1154 "Nätområdesid, 3ställig nätområdeskod, fält 260" (s.79) och villkoret giltigt område för anvisad/sistahandsleverantör (Bilaga 4 s.125).
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT 260
- **Svar:** 

##### F-474
- **Fråga:** Saknar stöd: Att samtliga Z05L/Z05LK-fält består jämfördes inte tabell för tabell.
- **Ämne/källa:** PRODAT 27.A – styrkt del: UNH/312 byter värde till E2SE7A; segmentet är i övrigt lika.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z05L 312
- **Svar:** 

##### F-475
- **Fråga:** Saknar stöd: Att Z15C ska sändas vid återtaget rapportavslut (Z18) och prövningen före återupptagning
- **Ämne/källa:** PRODAT 27.A – styrkt del: Z15C är kancellering av ett Z15
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z15C X
- **Svar:** 

##### F-476
- **Fråga:** Saknar stöd: AB/NA-hantering och gasuteslutning ej kontrollerade; bindningskrav är Gridex
- **Ämne/källa:** PRODAT 27.A – styrkt del: Z70, F204 = O
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z09D 202
- **Svar:** 

##### F-477
- **Fråga:** Saknar stöd: Jämförelse av avkodat värde (Gridex)
- **Ämne/källa:** PRODAT 27.A – styrkt del: Ärendereferens och escape-tecken
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z04L X
- **Svar:** 

#### Delvis styrkt i: Svenska kraftnäts avtal och villkor

##### F-478
- **Fråga:** Saknar stöd: RFC 5652/5280 (SignerInfo, thisUpdate/nextUpdate) saknas i underlaget. Separering av tidsuppgifter är Gridex design.
- **Ämne/källa:** Svenska kraftnäts avtal och villkor – styrkt del: EnvelopedData utan krav på signatur; CRL-periodicitet.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-479
- **Fråga:** Saknar stöd: Konflikten med CP §4.4.7 c
- **Ämne/källa:** Svenska kraftnäts avtal och villkor – styrkt del: Fallback och larm enligt T
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT X
- **Svar:** 

#### Delvis styrkt i: UTILTS 25-A-5

##### F-480
- **Fråga:** Saknar stöd: Kvart och månad i samma UNH
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: 2379 endast 801/802/804/806
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** E66 X
- **Svar:** 

##### F-481
- **Fråga:** Saknar stöd: Metodkoderna E01/E02 per serie lästes inte. Ordet ”kvarstår” betyder här ”gäller fortsatt”, inte öppen fråga.
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: 254 R i E74 under CCI+++E02; Z01 vid S03, E44/E43 vid E31.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (2 rader):** E31 254
- **Svar:** 

##### F-482
- **Fråga:** Saknar stöd: Att utgående E66 alltid ska ha AB (inte NA) och bindning av skyddat underlag är Gridex val.
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: 313 är obligatoriskt; AB betyder begärd APERAK.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** UTILTS X
- **Svar:** 

##### F-483
- **Fråga:** Saknar stöd: Utfallet "ERC 41 med A904=530a" vid saknat 530a bygger på Svk28-svaret, som inte finns i underlaget.
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: 530a D i E30/E66/S07; noteringen s.96 nämner bara E66 (motsägelse som raden påpekar).
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** UTILTS X
- **Svar:** 

##### F-484
- **Fråga:** Saknar stöd: Intervallgränsen och att slutet följer på starten i volymserien: Gridex.
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: 530a avser tidpunkt för mätarställning.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM 530a
- **Svar:** 

##### F-485
- **Fråga:** Saknar stöd: Basse och att distribuerade paket inte kvitteras saknas i underlaget.
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: AB alltid.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** UTILTS 313
- **Svar:** 

##### F-486
- **Fråga:** Saknar stöd: Elementstatus R och format an..256 i r3: U 25.A r3 finns inte i underlaget.
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: Att 536 har utgått i gällande revision.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (4 rader):** UTILTS 536
- **Svar:** 

##### F-487
- **Fråga:** Saknar stöd: Revision 4:s egen giltighetsperiod och dokumentet självt.
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: Att revision 4 (daterad 2026-03-31) närmast föregick r5.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** UTILTS 312
- **Svar:** 

##### F-488
- **Fråga:** Saknar stöd: Raden är knuten till fält 509 (Underordnad roll), som inte är BPI – fältkopplingen är fel.
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: BPI (311) återges i ERR.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** UTILTS 509
- **Svar:** 

##### F-489
- **Fråga:** Saknar stöd: Övriga fält (511, 506, 245/508, 532, 515, 260a, 262) kontrollerades inte rad för rad i S04-tabellen.
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: BPI, 502=E04, 223=Z01.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** UTILTS 502
- **Svar:** 

##### F-490
- **Fråga:** Saknar stöd: Antalet "SG5 1–2" stöds inte av texten i figur 29 (C 9); FTX står som C 1, inte obligatorisk.
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: DM per grupp, ACW-regel, ingen blandning.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** UTILTS X
- **Svar:** 

##### F-491
- **Fråga:** Saknar stöd: D.04A-syntaxutfall för DOC++id och DOC+::260+id är lokala prov; hantering vid helt saknad BPI är öppen.
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: DOC villkorat av uppgift i original; ACW utelämnas vid huvudfel; eget RFF+DM.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** UTILTS X
- **Svar:** 

##### F-492
- **Fråga:** Saknar stöd: Exakt klockslag för växling till FCR XML, sista S08 och historisk hantering per motpart.
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: Datum för S08:s upphörande.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** S08 X
- **Svar:** 

##### F-493
- **Fråga:** Saknar stöd: r3:s toleransregel (PDF137–138) finns inte i underlaget; kolumn AE i Tidsserieprodukter lästes inte för alla elva produkter.
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: E19 har utgått i r5.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** UTILTS 517
- **Svar:** 

##### F-494
- **Fråga:** Saknar stöd: Raden bygger på r3 och tillämpar E90 på E66-produkter, vilket gällande r5 inte stöder. Raden bör rättas.
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: E90 gäller E30 och aggregat, även maxeffekt.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** UTILTS 516
- **Svar:** 

##### F-495
- **Fråga:** Saknar stöd: Vilka serier som har sakligt nollförbud
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: E97 för aggregerade värden
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** UTILTS 516
- **Svar:** 

##### F-496
- **Fråga:** Saknar stöd: Jämförelse mot r3 (saknas); nollförbrukning efter frånkoppling är Gridex tolkning
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: E97 i r5
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** UTILTS 516
- **Svar:** 

##### F-497
- **Fråga:** Saknar stöd: Att E98-kontrollen gäller de enskilda E66-produkterna bygger på r3 (dokument 3333), som saknas; 25-A-5 nämner bara E30 och aggregerade värden.
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: E98 för fel tecken.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** UTILTS 516
- **Svar:** 

##### F-498
- **Fråga:** Saknar stöd: Utfall när perioden är läsbar men otillåten (t.ex. start = slut).
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: ERR återger originalets 245 när den finns.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** UTILTS 245
- **Svar:** 

##### F-499
- **Fråga:** Saknar stöd: eSett:s och Basse:s kvittensregler för distribuerade datapaket.
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: Ediel-kvittenserna CONTRL, APERAK och UTILTS-ERR.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** S01 202
- **Svar:** 

##### F-500
- **Fråga:** Saknar stöd: Paketeringsutfallet när ställning utelämnas och en enda månadstransaktion sänds.
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: En månadstransaktion med kvartsupplösning är tillåten; ställning kan utelämnas för transformatormätare.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-501
- **Fråga:** Saknar stöd: De äldre originalen E73/2703 och E74/3141 finns inte i underlaget.
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: Exemplen för begäran har utgått.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** UTILTS X
- **Svar:** 

##### F-502
- **Fråga:** Saknar stöd: Val mellan ERC 41/42 och prövning av 254 mot egen känd metod är Gridex tillämpning.
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: F513 och F254 obligatoriska i S03; 513 alltid förbrukning.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** UTILTS 513
- **Svar:** 

##### F-503
- **Fråga:** Saknar stöd: Ingen nationell avvisningskod för formatkonflikten i §3.9.
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: F530a i SG11 med DTM+597 när ställning skickas.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** UTILTS 530a
- **Svar:** 

##### F-504
- **Fråga:** Saknar stöd: Kvittensgren vid frånvaro eller närvaro av F530a.
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: F530a krävs när ställning skickas.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** UTILTS 530a
- **Svar:** 

##### F-505
- **Fråga:** Saknar stöd: Tolkningen av F502 som UTILTSPhase och F508
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: Fem nycklar i PIA
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** UTILTS 502
- **Svar:** 

##### F-506
- **Fråga:** Saknar stöd: Källan motsäger sig själv om 530a i S07 och E30.
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: Format 597/203 för 530a.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (3 rader):** S07 530a
- **Svar:** 

##### F-507
- **Fråga:** Saknar stöd: Gränsfallet vid mottagning av ERR utan 509 (L-Svk24). OBS: regelns ord "normalt underordnad mottagarroll" stämmer inte med källan, som säger att det blir avsändarens (av originalet) roll.
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: Fält 509 är obligatoriskt (R) i UTILTS ERR, SG2/NAD/3035, värdet hämtas från mottaget meddelande.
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

##### F-512
- **Fråga:** Saknar stöd: Förbudet mot LOC+172 och kravet att styrka aktörsväg före aktivering är Gridex beslut.
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: Katalogradens värden och fält 533 (LOC+175).
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** UTILTS X
- **Svar:** 

##### F-513
- **Fråga:** Saknar stöd: Att huvudfel hanteras enligt U §4; U hänvisar i stället till T
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: Kontroll enligt bilaga 1
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** UNB X
- **Svar:** 

##### F-514
- **Fråga:** Saknar stöd: Felorsak E19 är struken i 25-A-5; raden bygger på r3 (3333) s.136–137, som saknas och inte längre gäller.
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: Kontrollen av differens finns i Bilaga 2.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** UTILTS 517
- **Svar:** 

##### F-515
- **Fråga:** Saknar stöd: Att ett enda månads-IDE utan ställning behöver eget besked är Gridex.
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: Kvart inom månadsperiod vid månadsavräkning.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** E66 245
- **Svar:** 

##### F-516
- **Fråga:** Saknar stöd: Startgräns för hel månad står bara i figur 8 (bild, ej text); ersättningsmetod vid otillräcklig historik i befintlig punkt anges inte.
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: Märkning 56 vid saknad historik.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** S02 X
- **Svar:** 

##### F-517
- **Fråga:** Saknar stöd: Negativ CONTRL vid samma UNB, positiv APERAK för äldre revision och journalhanteringen är härledning/Gridex design.
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: Nytt transaktionsnr och bevarad registreringstidpunkt vid omsändning; statuskoderna 125/56/21/46/113 och NULL (REV5-WIRE-02).
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** UTILTS 309
- **Svar:** 

##### F-518
- **Fråga:** Saknar stöd: 18 siffror utan AI och koderna 9/89 i LOC+172 kontrollerades inte i denna omgång; "735999"-mönstret i svenska rapporten saknas.
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: Objekt A och UTILTS 209 i LOC+172.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** UTILTS 209
- **Svar:** 

##### F-519
- **Fråga:** Saknar stöd: GRIDEX: att alltid sända BGM/1225=9. U s.72 tillåter 5 (Replace) och 9 (Original).
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: Originalet utgår, och om båda sänds ligger originalet först; samma anledningskod vid korrigering.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** UTILTS X
- **Svar:** 

##### F-520
- **Fråga:** Saknar stöd: Kvittensnivå och kod vid paketeringsfel anges inte; delsvaret ERC 42/A904 311 är härlett.
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: Paketeringsregler och suffix.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** S02 311
- **Svar:** 

##### F-521
- **Fråga:** Saknar stöd: Betydelsen av J/N/E som riktning och att A17 inte ger profil för E66 står inte i U; E66 för U108Q är öppen (L-Svk27).
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: Processtyp endast S01 (vissa)/S05; U108Q har A17 och E66.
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

##### F-524
- **Fråga:** Saknar stöd: R3 Bilaga 2 (ställning mot energi, E19).
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: S08 och dess fält har utgått i r5.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** UTILTS 516
- **Svar:** 

##### F-525
- **Fråga:** Saknar stöd: C556/1131=SVK används endast med Z01 står bara som exempel (1131 är D utan villkorstext). "Vid direkt rapportering" står inte i källan.
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: Samma 223 i hela meddelandet; 3055=260; E20, E24, E25, E64, E77 endast i E30.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** UTILTS ERR 223
- **Svar:** 

##### F-526
- **Fråga:** Saknar stöd: De svenska antalen (RFF 0–2) kontrollerades inte i §3.9.
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: Segmentföljd SEQ, RFF (mätare MG/SE, register AES), MOA, SG10 PRI/CUX, SG11.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** UTILTS X
- **Svar:** 

##### F-527
- **Fråga:** Saknar stöd: De svenska antalen (DTM 2, SG1 0–1, SG3 2–3) står inte i diagrammet, som visar standardantal; segmenttabellerna i §5.5 lästes inte.
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: Segmentordning och SG4 upp till 99999.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** UTILTS X
- **Svar:** 

##### F-528
- **Fråga:** Saknar stöd: eSett:s regel om ingen avräkningskorrigering efter fakturering och NBS-undantagen saknas i underlaget.
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: Senare uppdateringstid (F532) styr rättelse av aggregat.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** S01 245
- **Svar:** 

##### F-529
- **Fråga:** Saknar stöd: Svarsform, ERC/F531 och frist när data saknas helt (L-V54-22).
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: Svar ska skickas även om informationen tidigare sänts; vanlig APERAK/ERR-hantering.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** E73 531
- **Svar:** 

##### F-530
- **Fråga:** Saknar stöd: Separationen mottagning/beslut/leverans, partiella svar och intern trådkoppling är Gridex design.
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: Svar även om underlaget redan skickats; samma kvittenslager.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** UTILTS X
- **Svar:** 

##### F-531
- **Fråga:** Saknar stöd: Produktlistan anger 262 för vissa E66-produkter (U108Q, UT304Q, UT305Q).
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: Tryckt streck för 262 i E66.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** E30 262
- **Svar:** 

##### F-532
- **Fråga:** Saknar stöd: Eget F203 och att BPI/versionsprofil/marknad avser eget original är Gridex tolkning.
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: UTILTS-ERR begär APERAK.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** UTILTS 202
- **Svar:** 

##### F-533
- **Fråga:** Saknar stöd: Att distribuerade datapaket (S04) inte förväntar kvittens står i Basse §§2.2/3.6, som saknas.
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: Vanlig UTILTS-kvittens.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** UTILTS X
- **Svar:** 

##### F-534
- **Fråga:** Saknar stöd: Periodseparation och bibehållet mätnr/register/LI är Gridex sammanfattning.
- **Ämne/källa:** UTILTS 25-A-5 – styrkt del: §3.6.10 Mätarbyte och §3.6.13 UTILTS efter Z06F finns.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** UTILTS 245
- **Svar:** 

#### Delvis styrkt i: eSett/NBS-dokumentation

##### F-535
- **Fråga:** Saknar stöd: Registrering hos eSett av identitet och kommunikationsadress samt kravet att direkt NBS-anslutning kräver båda bevisen.
- **Ämne/källa:** eSett/NBS-dokumentation – styrkt del: AGT-godkännandet registreras i Edielregistret (eget bevis).
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-536
- **Fråga:** Saknar stöd: Hänvisning till eSett Online Service vid eget rapportfel, ordning vid återgång och undvikande av dubbel korrigering: Gridex design.
- **Ämne/källa:** eSett/NBS-dokumentation – styrkt del: D+2 10.00 CE(S)T och svensk slutgräns D+13 00.00 SNT.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-537
- **Fråga:** Saknar stöd: Att effekt runt 50 MW inte ändrar klass och prövning när flera villkor uppfylls: Gridex / K-03.
- **Ämne/källa:** eSett/NBS-dokumentation – styrkt del: L640Q för avkopplingsbar last; A72/E02 i NBS-exemplet.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-538
- **Fråga:** Saknar stöd: Start/End och RegistrationDateTime i XML-serien: BRS/XML-anvisningen saknas i underlaget.
- **Ämne/källa:** eSett/NBS-dokumentation – styrkt del: PT15M.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** E31 X
- **Svar:** 

##### F-539
- **Fråga:** Saknar stöd: BRS-kravet på BRP i svensk schablonavräknad XML och bilaga A:s kodschema: NBS BRS v4r8B finns inte i underlaget.
- **Ämne/källa:** eSett/NBS-dokumentation – styrkt del: RE, MGA, förbrukningstyp och giltighet i NBS-strukturen.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-540
- **Fråga:** Saknar stöd: ECP-endpoint, NBS-ACK-RECI och att ECP-värdet ligger utanför BusinessType står i eSett-dokumentation som saknas i underlaget.
- **Ämne/källa:** eSett/NBS-dokumentation – styrkt del: RECI som NBS-flöde.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

#### Delvis styrkt i: Äldre eller andra föreskrifter

##### F-541
- **Fråga:** Saknar stöd: Hantering av dubbla timmar vid sommartidens slut, nollförbrukning och odefinierat viktat medelpris är Gridex designval.
- **Ämne/källa:** Äldre eller andra föreskrifter – styrkt del: Kostnad per giltigt intervall (timme/kvart) ska presenteras.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** PRODAT X
- **Svar:** 

#### Delvis styrkt i: Övrigt

##### F-542
- **Fråga:** Saknar stöd: GRIDEX: BRP från egen händelse och bindning av 262.
- **Ämne/källa:** Övrigt – styrkt del: AI-listan används som jämförelse, inte som producerad Z09B.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** Z09B X
- **Svar:** 

##### F-543
- **Fråga:** Saknar stöd: Stängning av operativ åtkomst, eget lagringsbeslut och auditspår är Gridex process.
- **Ämne/källa:** Övrigt – styrkt del: Behandlingsspärr vid begränsning enligt art. 18.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-544
- **Fråga:** Saknar stöd: Utfallet (att båda trådvarianterna avvisas) anges inte i anvisningen; Gridex valideringsval.
- **Ämne/källa:** Övrigt – styrkt del: Datumformat och tidsordning.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-545
- **Fråga:** Saknar stöd: Att inte koda den som död kund eller utlösa E34 för alla kunder är Gridex skyddsregel.
- **Ämne/källa:** Övrigt – styrkt del: Elleverantörens konkurs/förlorat balansansvar är en egen lagreglerad process.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM 207
- **Svar:** 

##### F-546
- **Fråga:** Saknar stöd: Tillämpningsbeslutet U4-F-E66-TS-533 (LOC+175, ingen LOC+172) är Gridex tolkning.
- **Ämne/källa:** Övrigt – styrkt del: Katalogvärdena i raden.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** UTILTS X
- **Svar:** 

##### F-547
- **Fråga:** Saknar stöd: Räkningen av 133 rader och S03-raderna är inte kontrollerad
- **Ämne/källa:** Övrigt – styrkt del: L403–L405 med U83 finns bara bland borttagna produkter
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** E31 X
- **Svar:** 

##### F-548
- **Fråga:** Saknar stöd: Avgränsad åtkomst för nyckelhanterare och separat marknadsdataklass för arkivoriginal är Gridex designval.
- **Ämne/källa:** Övrigt – styrkt del: PIN separat, PKCS#12, ingen arkivering, spärr, förnyelse som ny beställning.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** ALLM X
- **Svar:** 

##### F-549
- **Fråga:** Saknar stöd: GRIDEX: separera från H:s E31 XML ≥50 MW och NBS-reglerobjekt; inget automatiskt produktbeslut vid gränsen.
- **Ämne/källa:** Övrigt – styrkt del: Produktraden för L654Q.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** UTILTS X
- **Svar:** 

##### F-550
- **Fråga:** Saknar stöd: Koppla felbeslut till den egna raden är Gridex designval.
- **Ämne/källa:** Övrigt – styrkt del: Semikolonform och kolumner enligt §3–3.2.
- **Tillfälligt val tills svar finns:** Den styrkta delen byggs; denna del är LUCKA.
- **Berörda fält (1 rader):** S06 X
- **Svar:** 

## 6. Rättelser att be Ediel om

##### F-551 (K-01)
- **Fråga:** Rättelse: texten "får endast avvisas om fältet saknas" i P 26.A och 27.A Bilaga 4 s. 122 säger emot T 24.A r7 §2.2 ("En utelämnad begäran om APERAK ska inte behandlas som ett fel").
- **Ämne/källa:** P Bilaga 4 fält 313
- **Tillfälligt val tills svar finns:** T §2.2 gäller; utelämnad 313 avvisas inte. Raderna har Säkerhet BESLUT, eftersom beslutet i Beslut 2026-12-05 avgör läsningen (S5-11).
- **Svar:** 

##### F-552 (K-02)
- **Fråga:** Rättelse: Bilaga 4 s. 122 listar fortfarande "E2SE5A (elmarknaden)". Gällande profil är E2SE6A och från 2027-04-01 E2SE7A.
- **Ämne/källa:** P Bilaga 4 fält 312
- **Tillfälligt val tills svar finns:** E2SE6A (26.A) och E2SE7A (27.A) enligt huvudversionstabellen. Raderna har Säkerhet BESLUT, eftersom beslutet i Beslut 2026-12-05 avgör läsningen (S5-11).
- **Svar:** 

##### F-553 (K-03)
- **Fråga:** Rättelse: Elmarknadshandboken 26B s. 146 anger "≥ 50 MW", medan P, katalogen och eSett NBS 5.6 anger "> 50 MW". | Följdfrågor från genomgången: Svk/eSett – Gäller 50 MW-gränsen för L654Q som ”> 50” eller ”≥ 50”, och mäts den per uttagspunkt eller per anläggning? / Raden anger ≥ 50 MW och att exakt 50,000 MW omfattas, medan eSett NBS 5.6 s.33 ("Industry consumption over 50 MW"), P och katalogen anger > 50 MW och Handboken 26B s.146 ≥ 50 MW. Vilken gräns gäller för industriförbrukning, och omfattas exakt 50 MW? / Två uttagsabonnemang i samma industri (30 MW + 20 MW) med samma typ, elområde, BRP och mätning: ska de sammanföras som industriförbrukning över 50 MW (L654Q, P s.71 "> 50 MW") när summan är exakt 50 MW, och vilket daterat besked eller vilken strukturrapport styrker grupperingen?
- **Ämne/källa:** Handboken om L654Q
- **Tillfälligt val tills svar finns:** Strikt > 50 MW. Rader som tillämpar gränsen har Säkerhet HÄRLEDD med K-03, eller BESLUT när beslutet Svk16 avgör.
- **Berörda fält (9 rader):** ALLM X, E31 X, S02 X, UTILTS X
- **Svar:** 

##### F-554 (K-04)
- **Fråga:** Förtydligande: Bilaga 2 s. 131 tillåter dygnsupplösning upp till en kalendermånad generellt, medan §3.6.18 s. 47 bara tillåter flera dygn vid månadsavräkning och månadsperiod. Inget svar behövs; kan nämnas för Svk. | Följdfrågor från genomgången: Ediel – Får ett E66-svar på E73 med glapp skickas som flera transaktioner per sammanhängande intervall, eller ska saknade positioner markeras inom en transaktion?
- **Ämne/källa:** U §3.6.18 mot Bilaga 2
- **Tillfälligt val tills svar finns:** §3.6.18 gäller; annars UTILTS-ERR E50. Rader som tillämpar §3.6.18 för dygnsupplösning har Säkerhet HÄRLEDD med K-04, eller BESLUT när ett beslut avgör.
- **Berörda fält (2 rader):** UTILTS 245, UTILTS X
- **Svar:** 

##### F-555 (K-05)
- **Fråga:** Rättelse: P 26.A r4 och 27.A r1 §2.1 s. 15 trycker transaktionstypen "Z34" för undertyp E, medan §2.6 och Bilaga 4 s. 124 (fält 223) anger E34.
- **Ämne/källa:** Transaktionstyp för Z06E (Z34/E34)
- **Tillfälligt val tills svar finns:** E34 enligt §2.6 och Bilaga 4 s. 124; Gridex sänder aldrig Z34 i fält 223.
- **Svar:** 

##### F-556 (K-06)
- **Fråga:** Rättelse: Excelfilen "Uppgifter i PRODAT" (april 2026) har kvar noteringar om "mikroproduktion" (rad 98 fält 319, rad 19 Z09 fält 210, rad 21 Z09 fält 211), medan P 26.A r4 §2.2 s. 21–22 efter ändring 26.A.0 säger "produktion".
- **Ämne/källa:** Mikroproduktion i "Uppgifter i PRODAT"
- **Tillfälligt val tills svar finns:** P §2.2 gäller: regeln omfattar all produktion; noteringen i Excelfilen används inte.
- **Svar:** 
