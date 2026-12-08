> **ERSATT 2026-12-06 (omgång 14).** Den här filen gäller inte längre. Frågor som behövs nu: `FRAGOR_NU_v54.md` och `fragor_nu_v54.csv` (N-01–N-26). Parkerat till 2027: `PARKERAT_2027_v54.md` (P-01–P-15). Rättelser: `RATTELSER_TILL_EDIEL_v54.md` (R-01–R-15). Klassningen av alla frågor: `kontroll/KLASSNING_FRAGOR_omg14.tsv`.

# Öppna frågor och rader som inte är styrkta till 100 % — byggmatris v54

Underlag: LUCKLISTA.md och regler_v54.jsonl.gz (2026-12-06). Alla rader som inte är styrkta finns i `luckor_v54.csv`, med en rad per regel eller fält.

## 1. Frågor till Svenska kraftnät och Ei

### L-Ei1 — Sjunde syftet: Giltigt tillstånd saknas
- **Vad som saknas:** Fält 323: i vilket fall ska syftet ”Giltigt tillstånd saknas” (EIFS 2025:1 12 kap. 8 §) användas, och hur anges det när PRODAT bara har B71–B76?
- **Tillfälligt val:** Syftet "Giltigt tillstånd saknas" sänds inte; det hanteras som intern avvikelse som stoppar automatisk mätvärdesåtkomst. Fält 323 får bara B71–B76.
- **Vem kan svara:** Energimarknadsinspektionen
- **Rader i matrisen:** 2

### L-Ei3 — Startpunkt för tre vardagar vid saknad kvittens
- **Vad som saknas:** Tre vardagar: räknas de tre vardagarna vid saknad kvittens (EIFS 2025:1 1 kap. 4 §) från 30 minuter efter att meddelandet kom tillhanda, eller från någon annan tidpunkt?
- **Tillfälligt val:** De tre vardagarna räknas från att kvittensen uteblev, med Gridex sändtid plus 30 minuter som konservativ startpunkt, och bevakningen eskalerar innan tredje vardagen passerar.
- **Vem kan svara:** Energimarknadsinspektionen
- **Rader i matrisen:** 8

### L-Svk1 — Fel mottagare
- **Vad som saknas:** UTILTS med fel NAD+MR: vilken kvittens och kod gäller när NAD+MR är en korrekt formaterad identitet för en annan aktör? U Bilaga 1 s. 122 kontrollerar bara formatet.
- **Tillfälligt val:** Ett meddelande till fel mottagare (NAD+MR) hålls för handläggning utan affärskvittens.
- **Vem kan svara:** Svenska kraftnät (Ediel)
- **Rader i matrisen:** 4

### L-Svk14 — Ombytta Ediel-id
- **Vad som saknas:** Ombytta UNB 0004 och 0010 med rätt NAD: ska något negativt svar sändas, och i så fall vilket?
- **Tillfälligt val:** Ingen affärseffekt; en ombytt UNB som inte kan bindas till transport och returväg isoleras (D2); NAD+DO som inte är den egna identiteten följer Svk1.
- **Vem kan svara:** Svenska kraftnät (Ediel)
- **Rader i matrisen:** 0

### L-Svk21 — Elproducentens utsedda företag
- **Vad som saknas:** Elproducentens utsedda företag: med vilket meddelande, vilken undertyp och vilken roll anmäls start och avslut enligt EIFS 7 kap. 12 §, och gäller elanvändarens godkännande och 21-dagarsfristen?
- **Tillfälligt val:** Start begärs med PRODAT Z13 (normalt riktning E19, kunden väljer anläggningar) och avslut med Z18 som för övriga berättigade parter, men elanvändarens godkännande och 21-dagarsfristen ärvs inte automatiskt från 12 kap.; flödet byggs och testas men aktiveras inte skarpt förrän processen är bekräftad, och mottagna E66 i rollen DGI prövas mot tillstånd enligt Z14.
- **Vem kan svara:** Svenska kraftnät (Ediel)
- **Rader i matrisen:** 0

### L-Svk22 — Flera UNH eller olika NAD+MR i UTILTS
- **Vad som saknas:** Avsmalnad i omgång 5: gränserna högst 999 SG5 per meddelande och 99 999 SG8 per SG5 är styrkta (U §3.9 s. 77 och 90; §3.6.20 s. 48; regel E42). Kvar gäller bara paketeringsutfallet: Flera UNH eller olika NAD+MR i ett UTILTS-kuvert: CONTRL-nivån framgår av T §2.1.2. Vilket applikationsutfall gäller: kvittenstyp, antal svar, ERC/A904 och referens i SG1/DOC?
- **Tillfälligt val:** Ett kuvert som är syntaxgiltigt men bryter den svenska paketeringsregeln importeras inte och går till larm och handläggning.
- **Vem kan svara:** Svenska kraftnät (Ediel)
- **Rader i matrisen:** 3

### L-Svk24 — Oförenliga 311 och 509
- **Vad som saknas:** 311 och 509: när båda är giltiga men oförenliga, ska A904 vara 311 eller 509? Att A509 hämtas från originalet framgår av U §5.3.
- **Tillfälligt val:** Ingen affärseffekt och negativt APERAK 313 med ERC 42 och A904 509 (härledd, ej uttrycklig) tills Svk anger fältet.
- **Vem kan svara:** Svenska kraftnät (Ediel)
- **Rader i matrisen:** 4

### L-Svk27 — 262/510 för U108Q, UT304Q och UT305Q
- **Vad som saknas:** E66 för U108Q, UT304Q och UT305Q: gäller 262/510 enligt produktlistan, kan ett korrigerat exempel publiceras, och är bytet från S01 till E66 för U108Q avsiktligt?
- **Tillfälligt val:** En mottagen serie som avviker från produktlistan avvisas inte men får ingen affärseffekt förrän den handlagts.
- **Vem kan svara:** Svenska kraftnät (Ediel)
- **Rader i matrisen:** 4

### L-Svk30 — Tre paketeringsfel i UTILTS
- **Vad som saknas:** Paketeringsfel i UTILTS: vilken kvittensnivå, kod och vilket fält gäller vid blandad upplösning, vid BPI-suffix som inte stämmer med upplösningen och vid flera anledningar i ett meddelande?
- **Tillfälligt val:** Hela meddelandet avgränsas och handläggs när paketet är fel; egna meddelanden delas enligt U §3.6. Isolerat fel BPI-suffix: ERC 42 med A904 311.
- **Vem kan svara:** Svenska kraftnät (Ediel)
- **Rader i matrisen:** 7

### L-Svk31 — S02: negativ prognos, överenskommelse och kvart
- **Vad som saknas:** S02: vilken kod gäller för negativt värde i 515, och ska S02 utan bilateral överenskommelse avvisas, och med vilken kod?
- **Tillfälligt val:** Ett negativt värde i 515 och S02 för dygnsavräknad anläggning utan bilateral överenskommelse kvitteras utan felkod, prognosen blir inte gällande och larm går (källan säger att S02 utan överenskommelse ”troligen” avvisas, men anger ingen kod).
- **Vem kan svara:** Svenska kraftnät (Ediel)
- **Rader i matrisen:** 1

### L-Svk33 — UNA saknas eller avviker
- **Vad som saknas:** UNA: saknad UNA med Ediels tecken ger negativt CONTRL. Vilket utfall gäller när UNA anger avvikande men läsbara tecken, och när UNA saknas men syntaxversionens standardavgränsare används?
- **Tillfälligt val:** Tecknen läses enligt UNA respektive standarden, och negativt CONTRL sänds bara när en syntaxregel träffar och giltig returväg finns (E43).
- **Vem kan svara:** Svenska kraftnät (Ediel)
- **Rader i matrisen:** 1

### L-Svk34 — Oåtkomlig spärrkontroll
- **Vad som saknas:** Avsmalnad i omgång 5: CP-SVK v5 OID 1.2.752.54.9.2.16.1 och de två CA (EDIEL CA v2, O=Steria AB, och EDIEL CA v3, O=Expisoft AB, med CDP enligt T Bilaga A.3.4) är styrkta (regel E53). Kvar: vilken profil som har företräde i Gridex faktiska certifikatkedja och vad som är tillåtet vid CRL-avbrott. CRL: gäller T Bilaga A.3.2.1 (föregående lista med larm) före CP-SVK ver 5 §4.4.7 c (certifikatet godtas inte)?
- **Tillfälligt val:** T bilaga A.3.2.1 följs: närmast föregående CRL används även om den gått ut, och larm går.
- **Vem kan svara:** Svenska kraftnät (Ediel)
- **Rader i matrisen:** 9

### L-Svk36 — Å, Ä, Ö i identifierare
- **Vad som saknas:** Å, Ä och Ö: vilken kvittens och kod gäller per identifierare (UNB 0004/0010, subadress och NAD)?
- **Tillfälligt val:** Ett mottaget meddelande avvisas inte enbart för detta utan går till handläggning.
- **Vem kan svara:** Svenska kraftnät (Ediel)
- **Rader i matrisen:** 1

### L-Svk9 — Dubblerad CCI++Z13 eller RFF+LI
- **Vad som saknas:** Avsmalnad i omgång 5 och 6: för UTILTS är dubbletter styrkta (BGM/1004 som inte är unikt över tid ger 42/203 och IDE+24 som inte är unikt ger 42/505, U 25-A-5 Bilaga 1 s. 122–123; regel U-DUBB-01). Kvar gäller bara PRODAT: Dubblerad kvalificerare: vilken ERC, A903/A904 och omfattning gäller för upprepad CCI++Z13 respektive upprepad RFF+LI, med identiska och med olika värden? Omgång 6: luckan sitter bara på fält 223 (CCI++Z13) och 226 (RFF+LI) i PRODAT, inte på NAD-roller och DTM i SG8 (S5-09). Fältregeln för dessa fält har Säkerhet efter källan; luckan gäller bara gränsfallet vid mottagning.
- **Tillfälligt val:** ERC 42 med A904 för fältet (härledd, ej uttrycklig).
- **Vem kan svara:** Svenska kraftnät (Ediel)
- **Rader i matrisen:** 1

## 2. Beslut för ägaren

### L-1a3 — Mikroproduktion, mottagningsplikt och energidelning
- **Vad som saknas:** datum och roll för kommersiell start av energidelning.
- **Tillfälligt val:** Energidelning byggs med förberedd datamodell och daterade regler men startas inte kommersiellt.
- **Vem kan svara:** Ägaren (bolagsbeslut)
- **Rader i matrisen:** 0

### L-1a6 — Kontakter, portalbehörighet, certifikatansvar och 92xxx
- **Vad som saknas:** för in det tilldelade 92xxx-id:t som referens i testprofilen.
- **Tillfälligt val:** Testprofilen använder 92825 som systemets id för systemtest; marknadsidentiteten är 21660.
- **Vem kan svara:** Ägaren (bolagsbeslut)
- **Rader i matrisen:** 0

### L-J1 — ESCO-data efter tillståndets slut
- **Vad som saknas:** fastställ ändamål och raderingstid per dataklass för ESCO-data efter upphört tillstånd eller återkallat samtycke.
- **Tillfälligt val:** Tills bolaget fastställt slutpunkt per dataklass har bara handläggare åtkomst, och ingen automatisk radering sker utöver tillståndets raderingstidsstämpel.
- **Vem kan svara:** Ägaren (bolagsbeslut)
- **Rader i matrisen:** 1

### L-J2 — Bevarandetider
- **Vad som saknas:** fastställ bevarandetid per ändamål för råfiler, kvittenser, mätvärden, ärenden och kunduppgifter som inte är räkenskapsinformation.
- **Tillfälligt val:** Tider för elhandelsföretagets och ESCO:s råfiler, kvittenser, ärenden och kunduppgifter beslutas per ändamål, och inget gallras förrän tiderna är fastställda. Utväxlingsloggen består av en överföringslogg, med de utväxlade meddelandena, och en händelselogg (EDI-avtalet 2016 och 2026 §1). Bevarande och utlämnande enligt EDI-avtalet gäller i två år efter att avtalet upphört (§14.3). En följesedel som underlag för självfakturering ska alltid ingå i verifikationen (BFNAR 2013:2 punkt 5.3 s. 48, se BFNAR-53). Från 2027-01-01 gäller EIFS 2026:8 5 kap. 1–2 §§ för nätets visning (se EIFS26-8-05).
- **Vem kan svara:** Ägaren (bolagsbeslut)
- **Rader i matrisen:** 5

## 3. Rättelser att begära av Ediel

### K-01 — P Bilaga 4 fält 313
- **Vad som saknas:** Rättelse: texten "får endast avvisas om fältet saknas" i P 26.A och 27.A Bilaga 4 s. 122 säger emot T 24.A r7 §2.2 ("En utelämnad begäran om APERAK ska inte behandlas som ett fel").
- **Tillfälligt val:** T §2.2 gäller; utelämnad 313 avvisas inte. Raderna har Säkerhet BESLUT, eftersom beslutet i Beslut 2026-12-05 avgör läsningen (S5-11).
- **Vem kan svara:** Svenska kraftnät (Ediel)
- **Rader i matrisen:** 0

### K-02 — P Bilaga 4 fält 312
- **Vad som saknas:** Rättelse: Bilaga 4 s. 122 listar fortfarande "E2SE5A (elmarknaden)". Gällande profil är E2SE6A och från 2027-04-01 E2SE7A.
- **Tillfälligt val:** E2SE6A (26.A) och E2SE7A (27.A) enligt huvudversionstabellen. Raderna har Säkerhet BESLUT, eftersom beslutet i Beslut 2026-12-05 avgör läsningen (S5-11).
- **Vem kan svara:** Svenska kraftnät (Ediel)
- **Rader i matrisen:** 0

### K-03 — Handboken om L654Q
- **Vad som saknas:** Rättelse: Elmarknadshandboken 26B s. 146 anger "≥ 50 MW", medan P, katalogen och eSett NBS 5.6 anger "> 50 MW".
- **Tillfälligt val:** Strikt > 50 MW. Rader som tillämpar gränsen har Säkerhet HÄRLEDD med K-03, eller BESLUT när beslutet Svk16 avgör.
- **Vem kan svara:** Svenska kraftnät (Ediel)
- **Rader i matrisen:** 7

### K-04 — U §3.6.18 mot Bilaga 2
- **Vad som saknas:** Förtydligande: Bilaga 2 s. 131 tillåter dygnsupplösning upp till en kalendermånad generellt, medan §3.6.18 s. 47 bara tillåter flera dygn vid månadsavräkning och månadsperiod. Inget svar behövs; kan nämnas för Svk.
- **Tillfälligt val:** §3.6.18 gäller; annars UTILTS-ERR E50. Rader som tillämpar §3.6.18 för dygnsupplösning har Säkerhet HÄRLEDD med K-04, eller BESLUT när ett beslut avgör.
- **Vem kan svara:** Svenska kraftnät (Ediel)
- **Rader i matrisen:** 2

### K-05 — Transaktionstyp för Z06E (Z34/E34)
- **Vad som saknas:** Rättelse: P 26.A r4 och 27.A r1 §2.1 s. 15 trycker transaktionstypen "Z34" för undertyp E, medan §2.6 och Bilaga 4 s. 124 (fält 223) anger E34.
- **Tillfälligt val:** E34 enligt §2.6 och Bilaga 4 s. 124; Gridex sänder aldrig Z34 i fält 223.
- **Vem kan svara:** Svenska kraftnät (Ediel)
- **Rader i matrisen:** 0

### K-06 — Mikroproduktion i "Uppgifter i PRODAT"
- **Vad som saknas:** Rättelse: Excelfilen "Uppgifter i PRODAT" (april 2026) har kvar noteringar om "mikroproduktion" (rad 98 fält 319, rad 19 Z09 fält 210, rad 21 Z09 fält 211), medan P 26.A r4 §2.2 s. 21–22 efter ändring 26.A.0 säger "produktion".
- **Tillfälligt val:** P §2.2 gäller: regeln omfattar all produktion; noteringen i Excelfilen används inte.
- **Vem kan svara:** Svenska kraftnät (Ediel)
- **Rader i matrisen:** 0

## 4. Rader som inte är styrkta till 100 %, per ämne

### L-V54-01 — Byggrader utan prövbar sid- eller cellhänvisning
- **Vad som saknas:** Raden saknar prövbar hänvisning till sida, paragraf, bilaga, rad eller cell i en källa som finns i underlaget (gällande revision), och den är inte ett ägarbeslut. En hänvisning bara till U3 räknas inte, om samma nyckeltermer inte står i U 25.A-5 (S5-05). Omgång 8: läs- och kontrollbesluten gav 697 rader med LUCKA (omgång 7: 1534); övriga rader har nu KÄLLA, HÄRLEDD, INFO, GRIDEX eller PROV. Omgång 9: riktad sökning i källan gav 363 rader med LUCKA (omgång 8: 697); övriga har nu KÄLLA eller HÄRLEDD med citat. Omgång 10: 414 rader med LUCKA (omgång 9: 363) efter prövning mot §3.3, segmenttabeller, Bilaga 2 och §2.2, delning av rader med delvis stöd och nivå för INFO-rader som är regler.
- **Tillfälligt val:** Raden får användas som stöd (provdata, navigering eller härledd uppdelning) men inte ensam motivera ett beteende som avviker från en rad med Säkerhet KÄLLA, HÄRLEDD eller BESLUT. En agent som jämför koden rapporterar avvikelse mot raden som "LUCKA", inte som fel.
- **Vem kan svara:** Granskaren (källhänvisning kompletteras ur källan) eller ägaren
- **Rader i matrisen:** 414

### L-V54-02 — Syntetiskt eller lokalt provfall
- **Vad som saknas:** Raden är ett syntetiskt eller lokalt provfall (provgren, provmatris, JSON-fall). Den är inte ett påstående som står i Ediel-källan. Omgång 7: interna processer, rader markerade som öppna och öppna frågor har egna poster (L-V54-21–L-V54-23). Omgång 8: läs- och kontrollbesluten gav 67 rader med LUCKA (omgång 7: 4252); övriga rader har nu KÄLLA, HÄRLEDD, INFO, GRIDEX eller PROV.
- **Tillfälligt val:** Raden får användas som provdata eller som beskrivning av Gridex val, men inte som källregel. En avvikelse i koden mot raden rapporteras som LUCKA, inte som FEL.
- **Vem kan svara:** Ägaren (om raden ska bli ett beslut) eller granskaren (om en källa finns)
- **Rader i matrisen:** 67

### L-V54-10 — PRODAT-fältets status i raden avviker från §2.2-tabellen
- **Vad som saknas:** Raden anger en status (R, D, O, – eller UTELÄMNA) för fältet i en variant som inte är den tryckta statusen för huvudtypen i §2.2-tabellen (Uppgifter i PRODAT 26-A respektive P 27.A r1 s. 14–25). Källan anger inte att varianten avviker från huvudtypen. Omgång 8: läs- och kontrollbesluten gav 13 rader med LUCKA (omgång 7: 22); övriga rader har nu KÄLLA, HÄRLEDD, INFO, GRIDEX eller PROV. Omgång 10: 7 rader med LUCKA (omgång 9: 13) efter prövning mot §3.3, segmenttabeller, Bilaga 2 och §2.2, delning av rader med delvis stöd och nivå för INFO-rader som är regler.
- **Tillfälligt val:** Tryckt status i §2.2-tabellen gäller. Radens avvikande variantstatus används inte förrän en källa eller ett beslut stöder den. En agent rapporterar avvikelse mot raden som LUCKA.
- **Vem kan svara:** Granskaren (läsning av variantens villkor i §2.6 och Bilaga 4) eller Ediel (rättelse)
- **Rader i matrisen:** 7

### L-V54-12 — Fältets väg, format eller kod återfinns inte i fältbeskrivningen
- **Vad som saknas:** Raden beskriver ett fält (status, väg, format eller kodvärde), men segmentvägen, dataelementet eller koden står inte samlat på någon sida i fältbeskrivningen (§2.6 i PRODAT, kap. 3.7 i UTILTS) eller i tabellen. Rader som också gäller en öppen fråga har den frågans ID i kolumnen Lucka: L-Svk24 (1), L-Svk27 (3). Omgång 8: läs- och kontrollbesluten gav 346 rader med LUCKA (omgång 7: 664); övriga rader har nu KÄLLA, HÄRLEDD, INFO, GRIDEX eller PROV. Omgång 9: riktad sökning i källan gav 72 rader med LUCKA (omgång 8: 346); övriga har nu KÄLLA eller HÄRLEDD med citat. Omgång 10: 56 rader med LUCKA (omgång 9: 72) efter prövning mot §3.3, segmenttabeller, Bilaga 2 och §2.2, delning av rader med delvis stöd och nivå för INFO-rader som är regler.
- **Tillfälligt val:** Fältbeskrivningen i källan gäller. Radens väg eller kod används inte ensam.
- **Vem kan svara:** Granskaren
- **Rader i matrisen:** 56

### L-V54-13 — Utfall för fältkombinationer och produktval
- **Vad som saknas:** Raden anger utfallet för en kombination av fältvärden (undertyp, produktkod, mätmetod, avräkningsmetod, typ). Källan anger villkoren för varje fält, men inte utfallet för just kombinationen, och utfallet kan inte sammanläsas entydigt ur de angivna sidorna. Omgång 8: läs- och kontrollbesluten gav 18 rader med LUCKA (omgång 7: 647); övriga rader har nu KÄLLA, HÄRLEDD, INFO, GRIDEX eller PROV. Omgång 10: 17 rader med LUCKA (omgång 9: 18) efter prövning mot §3.3, segmenttabeller, Bilaga 2 och §2.2, delning av rader med delvis stöd och nivå för INFO-rader som är regler.
- **Tillfälligt val:** Villkoren per fält i källan gäller. Kombinationens utfall är Gridex tolkning; avvikelse rapporteras som LUCKA.
- **Vem kan svara:** Granskaren, därefter ägaren om tolkningen ska bli beslut
- **Rader i matrisen:** 17

### L-V54-14 — Felkod eller kvittensnivå för fallet saknas i källan
- **Vad som saknas:** Raden anger felkod (ERC), kvittensnivå (CONTRL, APERAK, UTILTS-ERR) eller gränsfall för ett fel. Felkoden eller nivån står inte i felkodstabellen eller kvittensavsnittet för just det fallet. Rader som också gäller en öppen fråga har den frågans ID i kolumnen Lucka: L-Ei3 (1), L-Svk1 (1), L-Svk27 (2). Omgång 8: läs- och kontrollbesluten gav 19 rader med LUCKA (omgång 7: 568); övriga rader har nu KÄLLA, HÄRLEDD, INFO, GRIDEX eller PROV. Omgång 9: riktad sökning i källan gav 95 rader med LUCKA (omgång 8: 19); övriga har nu KÄLLA eller HÄRLEDD med citat. Omgång 10: 70 rader med LUCKA (omgång 9: 95) efter prövning mot §3.3, segmenttabeller, Bilaga 2 och §2.2, delning av rader med delvis stöd och nivå för INFO-rader som är regler.
- **Tillfälligt val:** Använd den felkod och nivå som källan anger för närmaste beskrivna fel. Står ingen, gäller den generella regeln i APERAK 05.B.5 och T kap. 4.
- **Vem kan svara:** Granskaren, därefter motparten (L-Svk-frågorna) om felkoden behövs
- **Rader i matrisen:** 70

### L-V54-15 — Processregel, frist eller flöde sammanfattat i egen ordalydelse
- **Vad som saknas:** Raden sammanfattar en processregel, frist eller ett flöde (Elmarknadshandboken, processkartor, EIFS, PRODAT kap. 3) med egen ordalydelse. Nyckeltermerna eller ordalydelsen står inte på angiven sida eller samlat på någon annan sida. Rader som också gäller en öppen fråga har den frågans ID i kolumnen Lucka: L-Ei3 (9), L-Svk1 (2), L-Svk14 (1), L-Svk22 (2), L-Svk24 (7), L-Svk27 (1), L-Svk30 (3), L-Svk31 (1), L-Svk34 (2). Omgång 8: läs- och kontrollbesluten gav 237 rader med LUCKA (omgång 7: 1376); övriga rader har nu KÄLLA, HÄRLEDD, INFO, GRIDEX eller PROV. Omgång 9: riktad sökning i källan gav 253 rader med LUCKA (omgång 8: 237); övriga har nu KÄLLA eller HÄRLEDD med citat. Omgång 10: 267 rader med LUCKA (omgång 9: 253) efter prövning mot §3.3, segmenttabeller, Bilaga 2 och §2.2, delning av rader med delvis stöd och nivå för INFO-rader som är regler.
- **Tillfälligt val:** Källans text gäller. Raden används som läsanvisning, inte som regel.
- **Vem kan svara:** Granskaren
- **Rader i matrisen:** 267

### L-V54-16 — Krav ur kodflikar utan källtext
- **Vad som saknas:** Kravet är hämtat ur arkiverade kodflikar (fliken Krav från kodflikar) och beskriver vad koden prövar. Kravets ordalydelse eller nyckeltermer står inte i den angivna källan. Rader som också gäller en öppen fråga har den frågans ID i kolumnen Lucka: L-Ei3 (9). Omgång 8: läs- och kontrollbesluten gav 377 rader med LUCKA (omgång 7: 431); övriga rader har nu KÄLLA, HÄRLEDD, INFO, GRIDEX eller PROV. Omgång 9: riktad sökning i källan gav 376 rader med LUCKA (omgång 8: 377); övriga har nu KÄLLA eller HÄRLEDD med citat. Omgång 10: 373 rader med LUCKA (omgång 9: 376) efter prövning mot §3.3, segmenttabeller, Bilaga 2 och §2.2, delning av rader med delvis stöd och nivå för INFO-rader som är regler.
- **Tillfälligt val:** Kravet används inte som regel. Det som koden prövar jämförs med källans regel, inte med kravet.
- **Vem kan svara:** Granskaren
- **Rader i matrisen:** 373

### L-V54-17 — Exempel- eller testdatauppgift som inte står på angiven plats
- **Vad som saknas:** Raden återger ett exempel, ett testfall eller testdata (PRODAT- och UTILTS-exempel, TGT, AGT, testbilagor), men värdet eller fallet står inte på angiven sida eller cell. Omgång 8: läs- och kontrollbesluten gav 30 rader med LUCKA (omgång 7: 315); övriga rader har nu KÄLLA, HÄRLEDD, INFO, GRIDEX eller PROV. Omgång 9: riktad sökning i källan gav 6 rader med LUCKA (omgång 8: 30); övriga har nu KÄLLA eller HÄRLEDD med citat.
- **Tillfälligt val:** Exemplet eller testdatan i källan gäller. Raden används inte som facit.
- **Vem kan svara:** Granskaren
- **Rader i matrisen:** 6

### L-V54-18 — Kod, produkt, BPI eller AI/BI som inte står i kodlistan
- **Vad som saknas:** Raden anger en kod, en tidsserieprodukt, en räkneverkskod, en BPI eller en AI/BI-uppgift. Koden står i kodlistan, men regeln om hur den används (fält, meddelande, riktning) står inte på angiven plats. Rader som också gäller en öppen fråga har den frågans ID i kolumnen Lucka: L-Svk27 (1). Omgång 8: läs- och kontrollbesluten gav 46 rader med LUCKA (omgång 7: 182); övriga rader har nu KÄLLA, HÄRLEDD, INFO, GRIDEX eller PROV. Omgång 9: riktad sökning i källan gav 3 rader med LUCKA (omgång 8: 46); övriga har nu KÄLLA eller HÄRLEDD med citat.
- **Tillfälligt val:** Kodlistan gäller för vilka koder som finns. Användningen följer fältbeskrivningen i anvisningen.
- **Vem kan svara:** Granskaren
- **Rader i matrisen:** 3

### L-V54-19 — Kuvert, syntax, struktur eller certifikat
- **Vad som saknas:** Raden anger en teknisk regel (UNA/UNB/UNH, segment- och elementstruktur, teckenuppsättning, certifikat, kryptering, transport). Regeln står inte på angiven sida i T 24.A eller CP-SVK, och inte samlat på någon annan sida. Rader som också gäller en öppen fråga har den frågans ID i kolumnen Lucka: L-Svk27 (1), L-Svk34 (1). Omgång 8: läs- och kontrollbesluten gav 59 rader med LUCKA (omgång 7: 130); övriga rader har nu KÄLLA, HÄRLEDD, INFO, GRIDEX eller PROV. Omgång 9: riktad sökning i källan gav 19 rader med LUCKA (omgång 8: 59); övriga har nu KÄLLA eller HÄRLEDD med citat. Omgång 10: 7 rader med LUCKA (omgång 9: 19) efter prövning mot §3.3, segmenttabeller, Bilaga 2 och §2.2, delning av rader med delvis stöd och nivå för INFO-rader som är regler.
- **Tillfälligt val:** T 24.A r7 och CP-SVK v5 gäller.
- **Vem kan svara:** Granskaren
- **Rader i matrisen:** 7

### L-V54-20 — Regeln bygger på en källa som inte finns i underlaget
- **Vad som saknas:** Regeln hänvisar till eSett, BRS, NBS, XML-format, EU-förordningar eller ENTSO-E, som inte finns i underlaget för denna matris. Rader som också gäller en öppen fråga har den frågans ID i kolumnen Lucka: L-Ei3 (3), L-Svk24 (1), L-Svk36 (1). Omgång 8: läs- och kontrollbesluten gav 73 rader med LUCKA (omgång 7: 42); övriga rader har nu KÄLLA, HÄRLEDD, INFO, GRIDEX eller PROV. Omgång 9: riktad sökning i källan gav 47 rader med LUCKA (omgång 8: 73); övriga har nu KÄLLA eller HÄRLEDD med citat.
- **Tillfälligt val:** Raden används inte som regel för DDQ/DGI. Källan måste läggas till i underlaget innan regeln byggs.
- **Vem kan svara:** Ägaren (om källan ska ingå)
- **Rader i matrisen:** 47

### L-V54-21 — Gridex interna process, kö, journal eller provtext
- **Vad som saknas:** Raden beskriver Gridex egen process (kö, journal, larm, manuell hantering, spärr) eller en provtext. Den är inte ett påstående som står i Ediel-källan. Rader som också gäller en öppen fråga har den frågans ID i kolumnen Lucka: L-Ei3 (17), L-Svk1 (2), L-Svk27 (1), L-Svk30 (1), L-Svk34 (8), L-Svk36 (1). Omgång 8: läs- och kontrollbesluten gav 173 rader med LUCKA (omgång 7: 662); övriga rader har nu KÄLLA, HÄRLEDD, INFO, GRIDEX eller PROV. Omgång 9: riktad sökning i källan gav 120 rader med LUCKA (omgång 8: 173); övriga har nu KÄLLA eller HÄRLEDD med citat.
- **Tillfälligt val:** Raden beskriver Gridex val, inte en källregel. Avvikelse rapporteras som LUCKA.
- **Vem kan svara:** Ägaren (om raden ska bli ett beslut)
- **Rader i matrisen:** 120

### L-V54-22 — Raden är själv markerad som öppen, syntetisk, lokal eller bilateral
- **Vad som saknas:** Radens eget statusfält säger ÖPPEN, KÄLLÖPPEN, Syntetisk, Lokal, Bilateral eller Ej belagd. Rader som också gäller en öppen fråga har den frågans ID i kolumnen Lucka: L-Svk24 (2), L-Svk30 (2). Omgång 8: läs- och kontrollbesluten gav 28 rader med LUCKA (omgång 7: 278); övriga rader har nu KÄLLA, HÄRLEDD, INFO, GRIDEX eller PROV.
- **Tillfälligt val:** Raden används inte som regel. Bilaterala val kräver avtal med motparten.
- **Vem kan svara:** Ägaren eller motparten
- **Rader i matrisen:** 28

### L-V54-23 — Raden är en öppen fråga utan svar i källan
- **Vad som saknas:** Regeltexten säger själv att frågan är öppen, oklar, inte fastställd eller ska avvaktas, eller raden står i en flik för öppna källfrågor. Rader som också gäller en öppen fråga har den frågans ID i kolumnen Lucka: L-Svk24 (1), L-Svk30 (5), L-Svk31 (1). Omgång 8: läs- och kontrollbesluten gav 62 rader med LUCKA (omgång 7: 137); övriga rader har nu KÄLLA, HÄRLEDD, INFO, GRIDEX eller PROV.
- **Tillfälligt val:** Ingen regel byggs förrän frågan är besvarad. Avvikelse rapporteras som LUCKA.
- **Vem kan svara:** Ägaren eller motparten
- **Rader i matrisen:** 62

## 5. Övriga luckposter

### L27-01 — Samma-dagsanmälan av uppsägning från 2027-01-01
- **Vad som saknas:** Kanal, meddelande och format för elleverantörens anmälan samma dag till den systemansvariga (elmarknadslagen 12 kap. 12 §). Ei har bemyndigande (elsystemförordningen 12 kap. 24 § p. 1) men ingen föreskrift är publicerad.
- **Tillfälligt val:** Uppsägningsdag, mottagare och bevakning registreras; manuell rutin med kvitto och tidsstämpel; inget Ediel-meddelande sänds automatiskt.
- **Rader i matrisen:** 0

### L27-02 — Z04L inom 24 timmar
- **Vad som saknas:** Hur 24-timmarsfristen tillämpas vid helg och över årsskiftet, och hur Z05L mappas mot steg 1.17. ETG 2026-04-28 §5 ("oavsett dag i veckan") och TSO-DSO-vägledningen s. 10–11 ("on any working day") säger olika.
- **Tillfälligt val:** Löpande 24 timmar utan helgflytt från 2027-01-01, räknat från egen sändtid för Z03L (märkt som uppskattad); tre dagar för Z03L som kom till nätet senast 2026-12-31; larm vid den tidigaste fristen.
- **Rader i matrisen:** 6

### L27-03 — Påbörjade S17-ärenden efter 2027-04-01
- **Vad som saknas:** Hur påbörjade S17-ärenden och redan skickade Z18V ska hanteras när Z15 eller avslut kommer efter övergången till S19 och E2SE7A. Testdatan (TGT PRODAT el 4-0-5, ESCO-provet 9.1.2) är S17-baserad och avgör inte frågan.
- **Tillfälligt val:** Z18S med S19, E2SE7A och samma tillstånds-id i 325; E2SE6A med S17 tas emot under två veckor (till och med 2027-04-14); påbörjade S17-ärenden hanteras manuellt.
- **Rader i matrisen:** 3

### L27-04 — Z04A utan materiell grund från 2027-07-01
- **Vad som saknas:** Vilken ERC och vilket A903/A904 som gäller när förutsättningarna för sistahandsleverantör saknas, och hur mottagaren styrker felet. P 27.A §2.1 säger bara "bör avvisas".
- **Tillfälligt val:** Fält 260 kontrolleras (ERC 42, A904 260, källstöd i P 27.A Bilaga 4 s. 125). När förutsättningarna uppenbart saknas: ERC 42 med A904 223 (härlett, inte uttryckligt); annars handläggning.
- **Rader i matrisen:** 3
