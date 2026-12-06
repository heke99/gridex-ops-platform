# Frågor till Svk, Ei och dig – kortversion (v54)

Det här är kortversionen. Den har bara frågorna till Svenska kraftnät och Ei, dina beslut och rättelserna. Fält där källan saknas eller som bara delvis är styrkta finns i FRAGOR_ATT_BESVARA_v54.md, avsnitt 4–5.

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
