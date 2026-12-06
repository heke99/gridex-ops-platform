# Ägarens svar på luckorna L1–L5 (2026-12-06)

Svaren återges ordagrant från ägaren. Kontrollen mot källan finns i `kontroll_svar_luckor_L1-L5.md`. Luckorna står i `../regelmatris-v54/LUCKOR_ATT_KOPIERA_v54.md`.

---

Jag har kontrollerat L1–L5 igen mot lagtexten, PRODAT 27.A, Ei:s föreskriftsregister och Energiföretagens vägledning. Två saker ska kompletteras i mitt förra svar. Vägledningen beskriver både hur en anmälan bekräftas i L3 och ett uttryckligt tak för avdraget per kvart i L4.

## L1 – Övertagande av en inmatningspunkt

Från 1 juli 2027 omfattar elmarknadslagen 11 kap. 28 § även övertagande av mottagandet av el i en inmatningspunkt. PRODAT 27.A anger generellt Z04A med transaktionstyp Z26 för sistahandsleverantör. Fält 223 kodas med CCI++Z13 och CAV+Z26. Fält 209 är anläggnings-id och 260 är nätområdes-id. Fält 513 är markerat som oanvänt i Z04. Jag hittar ingen publicerad fältprofil eller något validerat exempel för just övertagande av inmatning enligt 28 §. PRODAT 27.A, s. 15, 17, 22, 65–66 och 125

För kunder som behåller samma leverantör kräver införandelagens 25–26 §§ ändrade avtalsvillkor och kundinformation. Paragraferna föreskriver inget PRODAT från nätet enbart för den övergången.

## L2 – Retroaktivt startdatum i Z13S

Fält 302 är rapportstartdatum, kodad som DTM+90 med format 203. PRODAT 27.A anger ingen regel om retroaktiv start för Z13S. Bilagans datumgräns gäller uttryckligen Z13VH. Ediels teknikgrupp hänvisade frågan om retroaktiv Z13S till Elmarknadsutveckling. För ett datum som är ogiltigt enligt en tillämplig regel är den generella felkodningen ERC=42, A904=302. A903 hör till ERC=40. Jag hittar ingen regel som säger att ett redan passerat datum i sig ska ge 42/302 i Z13S. PRODAT 27.A, s. 50, 93–96 och 123 · Ediels teknikgrupp, 24 september 2026, §4.1

## L3 – Anmälan och bekräftelse vid energidelning

Från 1 januari 2027 gäller förordningens krav på anmälans innehåll, möjlighet att begära komplettering och skyldighet att föra register. Energiföretagens vägledning, steg 3, beskriver dessutom att elhandlaren granskar, registrerar och bekräftar anmälan till deltagaren eller, där upplägget medger det, organisatören. Vid kontrollen 6 december 2026 hittade jag ingen publicerad Ei-föreskrift eller remiss enligt 13 kap. 4, 8 eller 10 § som anger handläggningsfrist, kvittenskod, avvisningsgrund eller rättelseförfarande. Därför finns inget verifierat EIFS-nummer eller ikraftträdandedatum för de detaljerna.

## L4 – Avdrag, överskott och fakturarättelse

Gridex ska som huvudregel göra avdrag från 1 januari 2027. Enligt 14 kap. 6 § får avdrag utebli om delningen strider mot 1–3 §§, anmälningsskyldigheten inte har fullgjorts, nödvändiga mätuppgifter saknas eller ingen har åtagit sig balansansvaret i inmatningspunkten. Ett generellt beslut att avstå från avdrag har därför inget stöd i paragrafen.

* a. Överskott. Förordningen räknar avdraget inom samma kvart. Energiföretagens vägledning, steg 7, anger uttryckligen att förvärvaren får tillgodoräkna sig högst sitt uppmätta uttag den kvarten. Överskottet regleras inte mot förvärvaren. Överlåtaren kan få ersättning om avtalet anger det. Kvartstaket har alltså direkt stöd i branschvägledningen.
* b–c. Flera inmatningspunkter och fakturarättelser. Jag hittar ingen publicerad Ei-metod enligt 13 kap. 12 § som anger prioritering, avrundning eller hur kredit och omdebitering ska beräknas efter rättade mätvärden eller andelar.

## L5 – Offentliggörande av sistahandsleverantör

Skyldigheten för den systemansvariga för distributionssystemet att offentliggöra sistahandsleverantören per område börjar 1 juli 2027 enligt 12 kap. 5 §. Ei har aviserat föreskrifter om offentliggörandet våren 2027. Det publicerade beskedet anger ingen kanal, inget maskinläsbart format och inget separat ikraftträdandedatum för föreskriften.
