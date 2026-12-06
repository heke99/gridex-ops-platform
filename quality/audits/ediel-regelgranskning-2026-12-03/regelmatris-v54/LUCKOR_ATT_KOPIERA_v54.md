# Öppna luckor att besvara – byggmatris v54 (2026-12-06)

Det här är allt som inte kan styrkas till 100 % ur Ediel-källorna. Det gäller 5 poster och 10 rader i matrisen. Allt gäller 2027, och varje post har ett tillfälligt val tills svar finns. Skriv svaret under varje fråga. Ange källa om du har en, till exempel Ediel-svar, EIFS-nummer eller länk.

Rättelserna till Ediel (R-01–R-15) är inga luckor. Matrisen har redan valt läsning för dem. Brevet finns i `RATTELSER_TILL_EDIEL_v54.md`.

---

## L1 (P-06) – Övertagande av inmatning enligt elmarknadslagen 11 kap. 28 §, från 2027-07-01
**Till:** Svenska kraftnät (Ediel)
**Fråga:** Med vilket PRODAT-meddelande, vilken transaktionstyp och vilka fält anmäls att en leveransskyldig leverantör tar över en inmatningspunkt (produktion) enligt 11 kap. 28 §? Fält 513 används inte i Z04, så E18 kan inte markera inmatning.
**Redan klart:** Inget PRODAT sänds 2027-07-01 för kunder som stannar hos sin anvisade leverantör.
**Tillfälligt val:** Matrisen har inget val. Funktionen byggs inte förrän formatet finns.
**Rad i matrisen:** Z04A-P27-INJECTION
**Svar:**

## L2 (P-08) – Retroaktivt startdatum i Z13S (energidelning), från 2027-04-01
**Till:** Svenska kraftnät (Ediel), Elmarknadsutveckling
**Fråga:** Får ett Z13S (S19) enligt P 27.A ha retroaktivt startdatum i fält 302, och i så fall hur långt bakåt? Om det inte är tillåtet: vilken ERC och vilken A903/A904 gäller i APERAK? ETG har den 24 september 2026 hänvisat frågan till Elmarknadsutveckling.
**Tillfälligt val:** En Z13S med retroaktiv start går till handläggning och får ingen retroaktiv fakturaeffekt.
**Rad i matrisen:** V48-U01
**Svar:**

## L3 (P-11) – Ei:s föreskrifter om anmälan av energidelning, från 2027
**Till:** Energimarknadsinspektionen
**Fråga:** Kommer Ei att meddela föreskrifter enligt elsystemförordningen 13 kap. 4, 8 och 10 §§, och i så fall med vilket EIFS-nummer och från vilket datum? Det som saknas är handläggningsfrist, kvittens, avvisningsgrund och rättelseförfarande för anmälningar om energidelning.
**Redan klart:** Från 2027-01-01 gäller förordningens minimiinnehåll (13 kap. 5–6 §§), rätten att komplettera (7 §) och kravet på register (9 §).
**Tillfälligt val:** Förordningens minimiinnehåll och rätten att komplettera tillämpas. Frist, kvittenskod och rättelseförfarande sätts inte förrän en källa finns.
**Rad i matrisen:** V48-SE-R-DELEGATION
**Svar:**

## L4 (P-12) – Beräkningsmetod för avdrag vid energidelning, från 2027
**Till:** Energimarknadsinspektionen
**Fråga:** Kommer Ei, med stöd av elsystemförordningen 13 kap. 12 §, att föreskriva något av följande, och i så fall vad?
- (a) Hur överskott hanteras när andelen är större än uppmätt uttag samma kvart.
- (b) Ordning och avrundning när det finns flera inmatningspunkter.
- (c) Hur avdraget räknas om när mätvärden eller andel rättas efter fakturering.
**Redan klart:**
- Avdraget beräknas per kvart, och inget förs över till en annan kvart (13 kap. 11 §).
- Balansansvaret ändras inte, och energiskatt och nätavgift påverkas inte (Ei:s frågor och svar).
- Elhandlaren behöver inte göra avdraget (elmarknadslagen 14 kap. 6 §). Gridex gör inget avdrag, och fallet går till handläggning.
**Tillfälligt val:** Avdraget är högst lika stort som uppmätt uttag samma kvart. Överskottet hanteras som ett eget avtalsfall och ger inget avdrag i en annan kvart. Omräkning efter fakturering sätts inte förrän en källa finns.
**Rader i matrisen:** SF-24-LUCKA, V48-AV-F04-LUCKA, V48-AV-R02, FT-07-LUCKA, V48-U07-LUCKA, V48-U08
**Svar:**

## L5 (P-13) – Offentliggörande av sistahandsleverantör, från 2027-07-01
**Till:** Energimarknadsinspektionen
**Fråga:** När och i vilken form ska nätföretagen offentliggöra vilken elleverantör som är leveransskyldig sistahandsleverantör i ett område (elmarknadslagen 12 kap. 5 §)? Finns ett maskinläsbart format, och från vilket datum gäller föreskriften? Ei har uppgett att föreskrifter planeras under våren 2027.
**Tillfälligt val:** Matrisen har inget val, eftersom föreskriften inte är publicerad.
**Rad i matrisen:** Z04A-FUTURE-ACTOR
**Svar:**
