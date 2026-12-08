# Parkerat till 2027 – byggmatris v54

2026-12-06, omgång 19 (ägarens svar L1–L5 på de fem parkerade posterna är införda, kontrollerade mot källan i `../beslut/kontroll_svar_luckor_L1-L5.md`). Ägaren har besvarat alla 15 parkerade poster. 10 poster är stängda: regeln står i matrisen med giltighetsdatum (tabellen sist). 5 poster står kvar som parkerade, eftersom svaret säger att något fortfarande saknas. Deras rader har säkerheten LUCKA, och säkerhetsgrunden börjar med "2027, parkerad (P-nn)".

## Fortfarande parkerade

| Post | Gäller från | Fråga i omgång 13 | Rader med LUCKA |
|---|---|---|---|
| P-06 | 2027-07-01 | F-019 | 1 |
| P-08 | 2027-04-01 (P 27.A) | F-030 | 1 |
| P-11 | 2027 (elsystemförordningen 13 kap.) | F-044 | 1 |
| P-12 | 2027 (elsystemförordningen 13 kap. 11 §) | F-045 | 3 |
| P-13 | 2027-07-01 | F-046 | 1 |

### P-06

**Gäller från:** 2027-07-01 · **Till:** Svenska kraftnät (Ediel) · **Tidigare:** F-019 (omgång 13)

Skickar nätföretaget något PRODAT 2027-07-01 för en kund med anvisat avtal som enligt lag (2026:1282) 25 § stannar hos samma elleverantör? Vilket PRODAT och vilken transaktionstyp gäller när en sistahandsleverantör tar över en uttagspunkt (elmarknadslagen 11 kap. 26–27 §§) och när en leveransskyldig leverantör tar över inmatning (11 kap. 28 §)?

- **Ägarens svar och vad som saknas:** Ägarens svar F-019: inget PRODAT 2027-07-01 för kunder som stannar hos anvisad leverantör (stängt på Ö-03). Profilen för övertagande av inmatning enligt elmarknadslagen 11 kap. 28 § saknas fortfarande i Ediel-originalen (fält 513 används inte i Z04, så E18 kan inte markera inmatning).
- **Berörda meddelanden och fält:** Z04A
- **Ägarens svar 2026-12-06 (L1):** Från 2027-07-01 omfattar elmarknadslagen 11 kap. 28 § även övertagande av mottagandet av el i en inmatningspunkt. P 27.A anger Z04A med Z26 generellt, men fält 513 är oanvänt i Z04 och ingen publicerad fältprofil eller validerat exempel finns för övertagande av inmatning. Införandelagen 25–26 §§ kräver inget PRODAT för kunder som behåller sin leverantör. Luckan står kvar. (kontrollerat mot källan, se beslut/kontroll_svar_luckor_L1-L5.md)
- **Rader i matrisen (LUCKA):** Z04A-P27-INJECTION
- **Stängda rader i posten:** Ö-03 (HÄRLEDD 1)

### P-08

**Gäller från:** 2027-04-01 (P 27.A) · **Till:** Svenska kraftnät (Ediel) · **Tidigare:** F-030 (omgång 13)

Får ett Z13S (S19, energidelning) enligt P 27.A ha retroaktivt startdatum i fält 302, hur långt bakåt, och vilket APERAK gäller om det inte är tillåtet?

- **Ägarens svar och vad som saknas:** Ägarens svar F-030 (Gridex tolkning): ingen regel om retroaktiv start i Z13S finns; förbudet mot framtida datum gäller bara Z13VH. Tills vidare går en retroaktiv Z13S-start till handläggning utan retroaktiv fakturaeffekt. Regeln saknas fortfarande: ETG 2026-09-24 hänvisar frågan till Elmarknadsutveckling.
- **Berörda meddelanden och fält:** Z13S
- **Ägarens svar 2026-12-06 (L2):** Fält 302 är rapportstartdatum (DTM+90, format 203). P 27.A anger ingen regel om retroaktiv start i Z13S; datumgränsen gäller bara Z13VH. Ingen regel gör ett passerat datum i sig till 42/302; ERC 42 med A904 302 gäller bara ett datum som är ogiltigt enligt en tillämplig regel. Tillfälligt val (handläggning) oförändrat. Luckan står kvar. (kontrollerat mot källan, se beslut/kontroll_svar_luckor_L1-L5.md)
- **Rader i matrisen (LUCKA):** V48-U01

### P-11

**Gäller från:** 2027 (elsystemförordningen 13 kap.) · **Till:** Energimarknadsinspektionen · **Tidigare:** F-044 (omgång 13)

Har Ei beslutat eller remitterat föreskrifter med stöd av elsystemförordningen (2026:1522) 13 kap. 4, 8 och 10 §§ om anmälningar om energidelning, anmälans innehåll och registret? Ange EIFS-nummer och ikraftträdande.

- **Ägarens svar och vad som saknas:** Ägarens svar F-044: ingen EIFS om energidelning var publicerad eller remitterad 2026-12-06; från 2027-01-01 gäller förordningens minimiinnehåll (13 kap. 5–6 §§), kompletteringsrätten (7 §) och registerkravet (9 §). Handläggningsfrist, kvittens, avvisningskod och rättelseförfarande saknas fortfarande.
- **Berörda meddelanden och fält:** Allmänt (inget enskilt fält)
- **Ägarens svar 2026-12-06 (L3):** Elhandlaren granskar anmälan, begär komplettering, registrerar och bekräftar till deltagaren (scenario 1–4) eller till deltagaren eller organisatören (scenario 5–6) (Energiföretagens vägledning steg 3; elsystemförordningen 13 kap. 7 och 9 §§): införd som ED-ANM-05 (HÄRLEDD). Ingen Ei-föreskrift eller remiss anger handläggningsfrist, kvittenskod, avvisningsgrund eller rättelseförfarande (kontrollerat 2026-12-06); den delen står kvar. (kontrollerat mot källan, se beslut/kontroll_svar_luckor_L1-L5.md)
- **Rader i matrisen (LUCKA):** V48-SE-R-DELEGATION
- **Stängda eller nya rader i omgång 19:** ED-ANM-05 (HÄRLEDD)

### P-12

**Gäller från:** 2027 (elsystemförordningen 13 kap. 11 §) · **Till:** Energimarknadsinspektionen · **Tidigare:** F-045 (omgång 13)

Avser Ei att med stöd av elsystemförordningen 13 kap. 12 § föreskriva (a) att avdraget begränsas till uppmätt uttag och att överskottet inte förs till annan kvart, (b) ordning och avrundning vid flera inmatningspunkter, (c) hur avdraget räknas om när mätvärden eller andel rättas efter fakturering?

- **Ägarens svar och vad som saknas:** Ägarens svar F-045: avdraget beräknas per kvart, och inget förs över till en annan kvart (elsystemförordningen 13 kap. 11 §: "under samma kvart"). Metod för överskott, flera inmatningspunkter, avrundning och rättelse efter fakturering saknas fortfarande; Ei får föreskriva metod (13 kap. 12 §).
- **Berörda meddelanden och fält:** Z05L
- **Ägarens svar 2026-12-06 (L4):** Avdrag är huvudregel från 2027-01-01 (elmarknadslagen 14 kap. 6 §); inget avdrag bara i de fyra undantagen. a) Överskott: avdrag högst uttaget samma kvart, överskjutande energi regleras inte mot förvärvaren, och ersättning till överlåtaren är frivillig enligt avtal (Energiföretagens vägledning steg 7): stängt i SF-24-LUCKA, V48-AV-F04-LUCKA och V48-AV-R02 (HÄRLEDD). b–c) Ingen publicerad Ei-metod (13 kap. 12 §) för flera inmatningspunkter eller för omräkning efter fakturering; de står kvar. (kontrollerat mot källan, se beslut/kontroll_svar_luckor_L1-L5.md)
- **Rader i matrisen (LUCKA):** FT-07-LUCKA, V48-U07-LUCKA, V48-U08
- **Stängda eller nya rader i omgång 19:** SF-24-LUCKA (HÄRLEDD), V48-AV-F04-LUCKA (HÄRLEDD), V48-AV-R02 (HÄRLEDD)

### P-13

**Gäller från:** 2027-07-01 · **Till:** Energimarknadsinspektionen · **Tidigare:** F-046 (omgång 13)

När och i vilken form ska nätföretagen offentliggöra vilken elleverantör som är leveransskyldig sistahandsleverantör i ett område, och kommer Ei att meddela föreskrifter om detta före 2027-07-01?

- **Ägarens svar och vad som saknas:** Ägarens svar F-046: nätföretaget ska från 2027-07-01 offentliggöra vilken elleverantör som är leveransskyldig sistahandsleverantör (elmarknadslagen 12 kap. 5 §). Datum, form och format saknas fortfarande; Ei planerar föreskrifter under våren 2027.
- **Berörda meddelanden och fält:** Z04A
- **Ägarens svar 2026-12-06 (L5):** Skyldigheten att offentliggöra sistahandsleverantören gäller från 2027-07-01 (elmarknadslagen 12 kap. 5 §). Ei har aviserat föreskrifter våren 2027 utan kanal, maskinläsbart format eller ikraftträdandedatum. Luckan står kvar. (kontrollerat mot källan, se beslut/kontroll_svar_luckor_L1-L5.md)
- **Rader i matrisen (LUCKA):** Z04A-FUTURE-ACTOR

## Besvarade och stängda i omgång 15

| Post | Gäller från | Fråga | Kontrollen av svaret | Regel som införts | Rader och nivå |
|---|---|---|---|---|---|
| P-01 | 2027-04-01, 2027-07-01 | F-011 | STÄMMER, som Gridex beslut eller tolkning | Från 2027-04-01: ett Z04A (CAV+Z26) gällande sistahandsleverantör bör avvisas när förutsättningarna saknas. Fält 260 ska vara ett område där mottagaren är anvisad leverantör eller sistahandsleverantör. Enligt ägarens beslut sänds negativt APERAK med ERC 42 och A904 260 när fält 260 inte uppfyller villkoret; A903 107 används inte, eftersom den avser okänd anläggning eller en aktör som inte är knuten till anläggningen. Kvittensen sänds inom 30 minuter från att meddelandet kom mottagaren tillhanda. Till och med 2027-06-30 kan Z26 vara ett äldre anvisningsfall; från 2027-07-01 används Z04A bara när sistahandsleverantören tar över vid konkurs eller förlorat balansansvar. Kravet på bilateral överenskommelse för Z26 i övrigt (P 27.A §2.6 s. 66) prövas separat. | 4 (BESLUT 4) |
| P-02 | 2027-04-01 | F-012 | STÄMMER, med källan uttrycklig | Januari–mars 2027 används S17 i E2SE6A vid energidelning (Z13, Z14, Z15, Z18). Från 2027-04-01 används S19 i E2SE7A (Z13S, Z14S, Z15S, Z18S), och S17 och S18 används inte vid energidelning; vanlig mätvärdesdelning behåller S17. Ett nytt avslut från 2027-04-01 av en energidelning som startats med S17 sänds därför som Z18S med S19 från DGI, och nätet svarar med Z15S. Fält 325 ska vara det kända tillstånds-id:t, och Z15 återger LI från motsvarande Z18. Mottagaren ska under två veckor från 2027-04-01 också kunna hantera föregående version. | 5 (BESLUT 2, HÄRLEDD 3) |
| P-03 | 2027-04-01 | F-014 delfråga (b) | STÄMMER, med källan uttrycklig | Från 2027-04-01: Z15C har Z24 i fält 223 (Z24 är bara tillåten i Z03, Z04, Z05 och Z15). S19 identifierar Z15S och upprepas därför inte i fält 223 i samma Z15C-transaktion. I Z15S är A75 koden för ogiltigt tillstånd, och fält 324 anger orsaken till att tillståndet upphör (B77–B80 eller E37 enligt kodlistan). | 1 (HÄRLEDD 1) |
| P-04 | 2026-12-31 | F-016 | STÄMMER, med källan uttrycklig | EU 2026/855 art. 3 tillämpas från 2026-12-31 kl. 00.00: det tekniska bytet (steg 1.13–1.19) ska kunna genomföras inom 24 timmar vilken arbetsdag som helst. Svenska branschen anger från 2027-01-01 (Energiföretagen 2026-09-04) att Z04L ska skickas inom 24 timmar från nätets mottagning av Z03L vid godkänt byte; Z05L sänds samtidigt som Z04L (H §4.1.8 s. 88). APERAK har sin egen frist på 30 minuter. Enligt ägarens svar (F-016) räknas de 24 timmarna som löpande tid från nätets verifierade mottagning av Z03L, utan uppehåll för helg, helgdag eller nyårsafton (ETG 2026-04-28: oavsett dag i veckan; 1182/71 art. 3.3–3.4). Z03L som nätet tog emot till och med 2026-12-30 omfattas inte av EU-regeln; för Z03L mottagen 2026-12-31 och för Z04LK finns ingen publicerad övergångsregel, och enligt ägarens svar (F-018) redovisas fallet som övergångsfall; att ändå tillämpa 24 timmar på Z03L mottagen 2026-12-31 och på Z04LK är Gridex tolkning enligt kontrollen av F-018 (ägarens 24-timmarsregel gäller det ordinarie Z04L-svaret). Z04A följer egna regler. | 10 (BESLUT 10) |
| P-05 | 2026-12-31 (EU 2026/855 art. 12); branschen anger 2027-01-01 | F-018 | STÄMMER, med källan uttrycklig | EU 2026/855 art. 3 tillämpas från 2026-12-31 kl. 00.00. Det svenska branschbeskedet om 24 h för Z04L gäller från 2027-01-01. EIFS 11:6 (”senast tredje dagen”) och 11:9 (tre kalenderdagar) står kvar. Z03L mottagen 30 dec omfattas inte av EU-regeln. Z03L mottagen 31 dec och Z04LK är ett övergångsfall utan publicerad regel. Gridex beslut, med rekommendationen att tillämpa 24 h. Ei rapporterar senast 2027-07-01. | 0 (–) |
| P-07 | 2027-01-01 | F-021 | STÄMMER, med källan uttrycklig | Från 2027-01-01: energidelning, scenario 3, 4 och 6: om förvärvarens elhandelsföretag (som DGI) behöver produktionsanläggningens mätvärden ska överlåtaren godkänna begäran på nätföretagets Mina sidor. Från 2027-04-01 sänds Z13S med E18 i fält 513. Treveckorsfristen och Z14N med A76 gäller tillstånd från elanvändare som matat in (EIFS 12 kap. 10 §); källan anger ingen egen frist för överlåtaren. Vägledningens Z09D avser produktionsavtalet för återstående produktion när avtalet ska fortsätta gälla även om överlåtaren byter elhandelsföretag för konsumtionsanläggningen. | 2 (KÄLLA 2) |
| P-09 | 2027-04-01 | F-034 | STÄMMER (Gridex beslut/tolkning) | Vid versionsbytet E2SE6A → E2SE7A 2027-04-01 bevaras affärsreferenserna i pågående ärenden: Z14 återger LI från Z13, Z15 återger LI från Z18 och Z15C återger LI från den annullerade Z15; tillstånds-id i fält 325 ska vara känt. Bara UNH-versionen (fält 312) och profilkoder ändras. Ingen källa behandlar ärenden som pågår över versionsbytet; detta är ägarens beslut. Transaktionstypen vid avslut följer F-012 (S19 från 2027-04-01). | 3 (BESLUT 3) |
| P-10 | 2027-01-01 | F-036 | STÄMMER (källan uttrycklig) | Från 2027-01-01: Ediel har inget fält för mottagarens andel vid energidelning (P 26.A, P 27.A och U 25.A-5). Andelen ska enligt propositionen finnas i anmälan till elleverantören, som för registret. Energidelning signaleras med S19 i PRODAT 27.A från 2027-04-01, och mätvärden till energitjänsteföretag (DGI) levereras med anledningen E23. | 1 (HÄRLEDD 1) |
| P-14 | 2027-01-01 | F-049 | STÄMMER (källan uttrycklig) | Direktivets krav på mätdata för energidelning (art. 15a.6 a) uppfylls enligt propositionen genom befintliga bestämmelser. Håll isär: nätets mätvärdesrapportering (elmarknadslagen 10 kap., elsystemförordningen 10 kap. 11–19 §§), elleverantörens anmälningsregister (elsystemförordningen 13 kap. 1–9 §§) och avdrag på fakturan (elmarknadslagen 14 kap. 6 §), samt Ei:s praktiska information och frivilliga standardavtal från 2027-01-01 (SFS 2026:1788). | 1 (HÄRLEDD 1) |
| P-15 | 2027-01-01 | F-051 | STÄMMER (källan uttrycklig) | Från 2027-01-01: det finns ingen officiell metod för ersättning mellan elhandelsföretag eller balansansvariga vid energidelning. Kundens avdrag följer elmarknadslagen 14 kap. 6 § och regeln om samma kvart i elsystemförordningen 13 kap. 11 §. Mellanhavanden mellan berörda företag regleras i bilaterala avtal; Ei anger att elhandelsföretag och balansansvariga kan behöva avtal om balanskostnader. | 1 (HÄRLEDD 1) |
