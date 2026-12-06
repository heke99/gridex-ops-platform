# Parkerat till 2027 – byggmatris v54

2026-12-06, omgång 15. Ägaren har besvarat alla 15 parkerade poster. 10 poster är stängda: regeln står i matrisen med giltighetsdatum (tabellen sist). 5 poster står kvar som parkerade, eftersom svaret säger att något fortfarande saknas. Deras rader har säkerheten LUCKA, och säkerhetsgrunden börjar med "2027, parkerad (P-nn)".

## Fortfarande parkerade

| Post | Gäller från | Fråga i omgång 13 | Rader med LUCKA |
|---|---|---|---|
| P-06 | 2027-07-01 | F-019 | 1 |
| P-08 | 2027-04-01 (P 27.A) | F-030 | 1 |
| P-11 | 2027 (elsystemförordningen 13 kap.) | F-044 | 1 |
| P-12 | 2027 (elsystemförordningen 13 kap. 11 §) | F-045 | 6 |
| P-13 | 2027-07-01 | F-046 | 1 |

### P-06

**Gäller från:** 2027-07-01 · **Till:** Svenska kraftnät (Ediel) · **Tidigare:** F-019 (omgång 13)

Skickar nätföretaget något PRODAT 2027-07-01 för en kund med anvisat avtal som enligt lag (2026:1282) 25 § stannar hos samma elleverantör? Vilket PRODAT och vilken transaktionstyp gäller när en sistahandsleverantör tar över en uttagspunkt (elmarknadslagen 11 kap. 26–27 §§) och när en leveransskyldig leverantör tar över inmatning (11 kap. 28 §)?

- **Ägarens svar och vad som saknas:** Ägarens svar F-019: inget PRODAT 2027-07-01 för kunder som stannar hos anvisad leverantör (stängt på Ö-03). Profilen för övertagande av inmatning enligt elmarknadslagen 11 kap. 28 § saknas fortfarande i Ediel-originalen (fält 513 används inte i Z04, så E18 kan inte markera inmatning).
- **Berörda meddelanden och fält:** Z04A
- **Rader i matrisen (LUCKA):** Z04A-P27-INJECTION
- **Stängda rader i posten:** Ö-03 (HÄRLEDD 1)

### P-08

**Gäller från:** 2027-04-01 (P 27.A) · **Till:** Svenska kraftnät (Ediel) · **Tidigare:** F-030 (omgång 13)

Får ett Z13S (S19, energidelning) enligt P 27.A ha retroaktivt startdatum i fält 302, hur långt bakåt, och vilket APERAK gäller om det inte är tillåtet?

- **Ägarens svar och vad som saknas:** Ägarens svar F-030 (Gridex tolkning): ingen regel om retroaktiv start i Z13S finns; förbudet mot framtida datum gäller bara Z13VH. Tills vidare går en retroaktiv Z13S-start till handläggning utan retroaktiv fakturaeffekt. Regeln saknas fortfarande: ETG 2026-09-24 hänvisar frågan till Elmarknadsutveckling.
- **Berörda meddelanden och fält:** Z13S
- **Rader i matrisen (LUCKA):** V48-U01

### P-11

**Gäller från:** 2027 (elsystemförordningen 13 kap.) · **Till:** Energimarknadsinspektionen · **Tidigare:** F-044 (omgång 13)

Har Ei beslutat eller remitterat föreskrifter med stöd av elsystemförordningen (2026:1522) 13 kap. 4, 8 och 10 §§ om anmälningar om energidelning, anmälans innehåll och registret? Ange EIFS-nummer och ikraftträdande.

- **Ägarens svar och vad som saknas:** Ägarens svar F-044: ingen EIFS om energidelning var publicerad eller remitterad 2026-12-06; från 2027-01-01 gäller förordningens minimiinnehåll (13 kap. 5–6 §§), kompletteringsrätten (7 §) och registerkravet (9 §). Handläggningsfrist, kvittens, avvisningskod och rättelseförfarande saknas fortfarande.
- **Berörda meddelanden och fält:** Allmänt (inget enskilt fält)
- **Rader i matrisen (LUCKA):** V48-SE-R-DELEGATION

### P-12

**Gäller från:** 2027 (elsystemförordningen 13 kap. 11 §) · **Till:** Energimarknadsinspektionen · **Tidigare:** F-045 (omgång 13)

Avser Ei att med stöd av elsystemförordningen 13 kap. 12 § föreskriva (a) att avdraget begränsas till uppmätt uttag och att överskottet inte förs till annan kvart, (b) ordning och avrundning vid flera inmatningspunkter, (c) hur avdraget räknas om när mätvärden eller andel rättas efter fakturering?

- **Ägarens svar och vad som saknas:** Ägarens svar F-045: avdraget beräknas per kvart, och inget förs över till en annan kvart (elsystemförordningen 13 kap. 11 §: "under samma kvart"). Metod för överskott, flera inmatningspunkter, avrundning och rättelse efter fakturering saknas fortfarande; Ei får föreskriva metod (13 kap. 12 §).
- **Berörda meddelanden och fält:** Z05L
- **Rader i matrisen (LUCKA):** SF-24-LUCKA, V48-AV-F04-LUCKA, V48-AV-R02, FT-07-LUCKA, V48-U07-LUCKA, V48-U08

### P-13

**Gäller från:** 2027-07-01 · **Till:** Energimarknadsinspektionen · **Tidigare:** F-046 (omgång 13)

När och i vilken form ska nätföretagen offentliggöra vilken elleverantör som är leveransskyldig sistahandsleverantör i ett område, och kommer Ei att meddela föreskrifter om detta före 2027-07-01?

- **Ägarens svar och vad som saknas:** Ägarens svar F-046: nätföretaget ska från 2027-07-01 offentliggöra vilken elleverantör som är leveransskyldig sistahandsleverantör (elmarknadslagen 12 kap. 5 §). Datum, form och format saknas fortfarande; Ei planerar föreskrifter under våren 2027.
- **Berörda meddelanden och fält:** Z04A
- **Rader i matrisen (LUCKA):** Z04A-FUTURE-ACTOR

## Besvarade och stängda i omgång 15

| Post | Gäller från | Fråga | Kontrollen av svaret | Regel som införts | Rader och nivå |
|---|---|---|---|---|---|
| P-01 | 2027-04-01, 2027-07-01 | F-011 | STÄMMER, som Gridex beslut eller tolkning | Z04A för sistahandsleverantör bör avvisas när förutsättningarna saknas (P27 s.15, ETG 2026-10-27). Fält 260 ska vara ett område där mottagaren är anvisad leverantör eller sistahandsleverantör. Gridex beslut: 42/A904=260 när 260 inte uppfyller villkoret. 107 avser okänd anläggning. APERAK inom 30 min. Från 2027-07-01 används Z04A endast vid konkurs eller bortfallet balansansvar (Energiföretagen). | 4 (BESLUT 4) |
| P-02 | 2027-04-01 | F-012 | STÄMMER, med källan uttrycklig | Jan–mars 2027: energidelning med S17 i E2SE6A (Z13/Z14/Z15/Z18). Från 2027-04-01 används S19 (Z13S/Z14S/Z15S/Z18S) i E2SE7A, och S17/S18 används inte vid energidelning. Mottagaren ska kunna hantera föregående version i två veckor. Z15 ska ha LI från motsvarande Z18. 325 ska vara känt. Hantering av Z15 efter bytet på Z18V före bytet är Gridex beslut: acceptera inom tvåveckorsfönstret och bevara 325/226. | 5 (BESLUT 2, HÄRLEDD 3) |
| P-03 | 2027-04-01 | F-014 delfråga (b) | STÄMMER, med källan uttrycklig | Z15C: fält 223 = Z24, LI = den annullerade Z15:ans LI, DTM+164 = originalets datum, status A74 när tillståndet fortsatt gäller, 324 = originalets orsak (exempel E37). DTM+693 är valfritt i Z15. Om A75 i Z15C, kopiering av 693 och Z15C vid DGI:s återtag av Z18 är Gridex beslut. Ingen Z18C-profil finns. Annullering av Z13/Z14 används inte. | 1 (HÄRLEDD 1) |
| P-04 | 2026-12-31 | F-016 | STÄMMER, med källan uttrycklig | Från 2027-01-01 (svenskt branschbesked): Z04L senast 24 timmar efter nätets mottagning av Z03L vid godkänt byte, löpande tid oavsett veckodag. Z05L sänds samtidigt som Z04L. APERAK inom 30 min. EU-krav: tekniskt byte (steg 1.13–1.19) inom 24 h vilken arbetsdag som helst. Helgdag och nyårsafton ger inget uppehåll. Detta är Gridex tolkning, stödd av ETG och 1182/71 art. 3.3–3.4. Z04A följer egna regler. | 10 (BESLUT 10) |
| P-05 | 2026-12-31 (EU 2026/855 art. 12); branschen anger 2027-01-01 | F-018 | STÄMMER, med källan uttrycklig | EU 2026/855 art. 3 tillämpas från 2026-12-31 kl. 00.00. Det svenska branschbeskedet om 24 h för Z04L gäller från 2027-01-01. EIFS 11:6 (”senast tredje dagen”) och 11:9 (tre kalenderdagar) står kvar. Z03L mottagen 30 dec omfattas inte av EU-regeln. Z03L mottagen 31 dec och Z04LK är ett övergångsfall utan publicerad regel. Gridex beslut, med rekommendationen att tillämpa 24 h. Ei rapporterar senast 2027-07-01. | 0 (–) |
| P-07 | 2027-01-01 | F-021 | STÄMMER, med källan uttrycklig | Energidelning: om förvärvarens elhandelsföretag (som DGI) behöver produktionsanläggningens värden ska överlåtaren godkänna på nätets Mina sidor (scenario 3, 4 och 6). Från 2027-04-01: Z13S med E18 i fält 513. Treveckorsfrist och Z14N/A76 gäller tillstånd från elanvändare som matat in (EIFS 12:10, H 11.3.5). Att tillämpa dem på överlåtaren är Gridex beslut. | 2 (KÄLLA 2) |
| P-09 | 2027-04-01 | F-034 | STÄMMER (Gridex beslut/tolkning) | Bevara affärsreferenserna LI (226) och tillstånds-id (325) i pågående ärenden även när versionen byts (E2SE6A→E2SE7A). Z14 återger LI från Z13, Z15 återger LI från Z18 och Z15C återger LI från Z15. 325 ska vara känt. Endast UNH-versionen och profilkoder ändras. | 3 (BESLUT 3) |
| P-10 | 2027-01-01 | F-036 | STÄMMER (källan uttrycklig) | Inget Ediel-fält finns för mottagarens andel vid energidelning. Lagra den avtalade andelen separat och knyt den till inmatnings- och uttagspunkt och giltighet. Energidelning signaleras med S19 i PRODAT 27.A från 2027-04-01, och mätvärden till DGI levereras med E23. | 1 (HÄRLEDD 1) |
| P-14 | 2027-01-01 | F-049 | STÄMMER (källan uttrycklig) | Håll isär: nätets mätvärdesrapportering (10 kap. elmarknadslag, 10 kap. 11–19 §§ elsystemförordning), elleverantörens anmälningsregister (13 kap. 1–9 §§) och avdrag (14 kap. 6 §), Ei:s information/standardavtal från 2027-01-01. | 1 (HÄRLEDD 1) |
| P-15 | 2027-01-01 | F-051 | STÄMMER (källan uttrycklig) | Ingen officiell ersättningsmetod mellan elhandelsföretag/BRP finns; kundavdraget följer 14 kap. 6 § och samma-kvart-regeln 13 kap. 11 §; mellanhavanden regleras i bilateralt avtal. | 1 (HÄRLEDD 1) |
