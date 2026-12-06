# Öppna luckor att besvara – byggmatris v54 (2026-12-06)

Det här är allt som inte kan styrkas till 100 % ur Ediel-källorna. Efter ägarens svar 2026-12-06 (omgång 19) gäller det 5 poster och 7 rader i matrisen. Allt gäller 2027, och varje post har ett tillfälligt val tills svar finns. Skriv svaret under varje fråga. Ange källa om du har en, till exempel Ediel-svar, EIFS-nummer eller länk.

Rättelserna till Ediel (R-01–R-15) är inga luckor. Matrisen har redan valt läsning för dem. Brevet finns i `RATTELSER_TILL_EDIEL_v54.md`.

---

## L1 (P-06) – Övertagande av inmatning enligt elmarknadslagen 11 kap. 28 §, från 2027-07-01
**Till:** Svenska kraftnät (Ediel)
**Fråga:** Med vilket PRODAT-meddelande, vilken transaktionstyp och vilka fält anmäls att en leveransskyldig leverantör tar över en inmatningspunkt (produktion) enligt 11 kap. 28 §? Fält 513 används inte i Z04, så E18 kan inte markera inmatning.
**Redan klart:** Inget PRODAT sänds 2027-07-01 för kunder som stannar hos sin anvisade leverantör.
**Tillfälligt val:** Matrisen har inget val. Funktionen byggs inte förrän formatet finns.
**Rad i matrisen:** Z04A-P27-INJECTION
**Svar:** Ingen publicerad fältprofil eller validerat exempel finns för övertagande av inmatning enligt 11 kap. 28 §; P 27.A anger Z04A med Z26 generellt, och fält 513 är oanvänt i Z04. Luckan står kvar. Från 2027-07-01 omfattar 11 kap. 28 § även övertagande av mottagandet av el i en inmatningspunkt. (kontrollerat mot källan, se beslut/kontroll_svar_luckor_L1-L5.md)

## L2 (P-08) – Retroaktivt startdatum i Z13S (energidelning), från 2027-04-01
**Till:** Svenska kraftnät (Ediel), Elmarknadsutveckling
**Fråga:** Får ett Z13S (S19) enligt P 27.A ha retroaktivt startdatum i fält 302, och i så fall hur långt bakåt? Om det inte är tillåtet: vilken ERC och vilken A903/A904 gäller i APERAK? ETG har den 24 september 2026 hänvisat frågan till Elmarknadsutveckling.
**Tillfälligt val:** En Z13S med retroaktiv start går till handläggning och får ingen retroaktiv fakturaeffekt.
**Rad i matrisen:** V48-U01
**Svar:** P 27.A anger ingen regel om retroaktiv start i Z13S; datumgränsen gäller bara Z13VH. Ett passerat datum ger inte i sig 42/302; ERC 42 med A904 302 gäller bara ett datum som är ogiltigt enligt en tillämplig regel. Tillfälligt val (handläggning) oförändrat; luckan står kvar. A903 hör till ERC=40. Ediels teknikgrupp har hänvisat frågan till Elmarknadsutveckling (2026-09-24 §4.1). (kontrollerat mot källan, se beslut/kontroll_svar_luckor_L1-L5.md)

## L3 (P-11) – Ei:s föreskrifter om anmälan av energidelning, från 2027
**Till:** Energimarknadsinspektionen
**Fråga:** Kommer Ei att meddela föreskrifter enligt elsystemförordningen 13 kap. 4, 8 och 10 §§, och i så fall med vilket EIFS-nummer och från vilket datum? Det som saknas är handläggningsfrist, kvittens, avvisningsgrund och rättelseförfarande för anmälningar om energidelning.
**Redan klart:** Från 2027-01-01 gäller förordningens minimiinnehåll (13 kap. 5–6 §§), rätten att komplettera (7 §) och kravet på register (9 §).
**Stängt i omgång 19:** Granskning, komplettering, register och bekräftelse av anmälan (till deltagaren i scenario 1–4, till deltagaren eller organisatören i scenario 5–6) står i ED-ANM-05 (HÄRLEDD; Energiföretagens vägledning steg 3, elsystemförordningen 13 kap. 7 och 9 §§).
**Tillfälligt val:** Förordningens minimiinnehåll och rätten att komplettera tillämpas. Frist, kvittenskod, avvisningsgrund och rättelseförfarande sätts inte förrän en källa finns.
**Rader i matrisen:** V48-SE-R-DELEGATION (LUCKA); ED-ANM-05 (ny, HÄRLEDD)
**Svar:** Elhandlaren granskar anmälan, begär komplettering, registrerar och bekräftar till deltagaren eller organisatören (vägledningen steg 3; ny rad ED-ANM-05). Ingen Ei-föreskrift eller remiss om frist, kvittenskod, avvisningsgrund eller rättelse hittades 2026-12-06. Därför finns inget verifierat EIFS-nummer eller ikraftträdandedatum. (kontrollerat mot källan, se beslut/kontroll_svar_luckor_L1-L5.md)

## L4 (P-12) – Beräkningsmetod för avdrag vid energidelning, från 2027
**Till:** Energimarknadsinspektionen
**Fråga:** Kommer Ei, med stöd av elsystemförordningen 13 kap. 12 §, att föreskriva något av följande, och i så fall vad?
- (a) Hur överskott hanteras när andelen är större än uppmätt uttag samma kvart.
- (b) Ordning och avrundning när det finns flera inmatningspunkter.
- (c) Hur avdraget räknas om när mätvärden eller andel rättas efter fakturering.
**Redan klart:**
- Avdraget beräknas per kvart, och inget förs över till en annan kvart (13 kap. 11 §).
- Balansansvaret ändras inte, och energiskatt och nätavgift påverkas inte (Ei:s frågor och svar).
- Avdrag är huvudregel (elmarknadslagen 14 kap. 6 §). Bara i lagens fyra undantag behöver elhandlaren inte göra avdraget: delningen strider mot 14 kap. 1–3 §§, anmälningsskyldigheten är inte fullgjord, nödvändiga mätuppgifter saknas, eller ingen har åtagit sig balansansvaret i inmatningspunkten. Bara då gör Gridex inget avdrag, och fallet går till handläggning.
**Stängt i omgång 19:** (a) Överskott. Avdraget är högst lika stort som uppmätt uttag samma kvart; överskjutande energi regleras inte mot förvärvaren och ger inget avdrag i en annan kvart; ersättning till överlåtaren är frivillig och ges bara enligt avtal (Energiföretagens vägledning 2026-09-21 steg 7 s. 5–6). Raderna SF-24-LUCKA, V48-AV-F04-LUCKA och V48-AV-R02 är HÄRLEDD och behåller sina ID.
**Tillfälligt val (b–c):** Ordning och avrundning vid flera inmatningspunkter och omräkning efter fakturering sätts inte förrän en källa finns.
**Rader i matrisen:** FT-07-LUCKA, V48-U07-LUCKA, V48-U08 (LUCKA); SF-24-LUCKA, V48-AV-F04-LUCKA och V48-AV-R02 (stängda, HÄRLEDD)
**Svar:** Avdrag är huvudregel (14 kap. 6 §). (a) Avdrag högst uttaget samma kvart; överskott regleras inte mot förvärvaren, och ersättning till överlåtaren är frivillig enligt avtal (vägledningen steg 7). (b–c) Ingen publicerad Ei-metod för flera inmatningspunkter eller rättelse efter fakturering. (kontrollerat mot källan, se beslut/kontroll_svar_luckor_L1-L5.md)

## L5 (P-13) – Offentliggörande av sistahandsleverantör, från 2027-07-01
**Till:** Energimarknadsinspektionen
**Fråga:** När och i vilken form ska nätföretagen offentliggöra vilken elleverantör som är leveransskyldig sistahandsleverantör i ett område (elmarknadslagen 12 kap. 5 §)? Finns ett maskinläsbart format, och från vilket datum gäller föreskriften? Ei har uppgett att föreskrifter planeras under våren 2027.
**Tillfälligt val:** Matrisen har inget val, eftersom föreskriften inte är publicerad.
**Rad i matrisen:** Z04A-FUTURE-ACTOR
**Svar:** Skyldigheten gäller från 2027-07-01 (12 kap. 5 §). Ei har aviserat föreskrifter våren 2027 utan kanal, maskinläsbart format eller ikraftträdandedatum. Luckan står kvar. (kontrollerat mot källan, se beslut/kontroll_svar_luckor_L1-L5.md)
