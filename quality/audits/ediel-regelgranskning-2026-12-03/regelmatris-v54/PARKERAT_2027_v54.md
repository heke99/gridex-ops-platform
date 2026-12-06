# Parkerat till 2027 – byggmatris v54

2026-12-06, omgång 14. Ägaren har beslutat att frågor om regler som börjar gälla 2027 och som saknar svar inte ska tas med nu. De 15 posterna nedan är parkerade. Raderna i matrisen står kvar med säkerheten LUCKA, och säkerhetsgrunden börjar med "2027, parkerad (P-nn)". Ta upp posterna när 2027-reglerna ska byggas.

| Post | Gäller från | Fråga i omgång 13 | Rader |
|---|---|---|---|
| P-01 | 2027-07-01 | F-011 | 4 |
| P-02 | 2027-04-01 | F-012 | 5 |
| P-03 | 2027-04-01 (P 27.A, E2SE7A) | F-014 delfråga (b) | 1 |
| P-04 | 2026-12-31 (EU 2026/855 art. 12); branschen anger 2027-01-01 | F-016 | 10 |
| P-05 | 2026-12-31 (EU 2026/855 art. 12); branschen anger 2027-01-01 | F-018 | 0 |
| P-06 | 2027-07-01 | F-019 | 2 |
| P-07 | 2027 (energidelning) | F-021 | 2 |
| P-08 | 2027-04-01 (P 27.A) | F-030 | 1 |
| P-09 | 2027-04-01 (E2SE7A) | F-034 | 3 |
| P-10 | 2027 (energidelning) | F-036 | 1 |
| P-11 | 2027 (elsystemförordningen 13 kap.) | F-044 | 1 |
| P-12 | 2027 (elsystemförordningen 13 kap. 11 §) | F-045 | 6 |
| P-13 | 2027-07-01 | F-046 | 1 |
| P-14 | 2027 (energidelning) | F-049 | 1 |
| P-15 | 2027 (energidelning) | F-051 | 1 |

## P-01

**Gäller från:** 2027-07-01 · **Till:** Svenska kraftnät (Ediel) · **Tidigare:** F-011 (omgång 13)

Ett mottaget Z04A (Z26, sistahandsleverantör) uppfyller inte förutsättningarna, t.ex. är fält 260 ett område där mottagaren inte är anvisad leverantör eller sistahandsleverantör, eller kommer före 2027-07-01. Ska mottagaren svara ERC 42 med A904 260 eller ERC 40 med A903 107, och inom vilken tid?

- **Vad källorna säger:** P 27.A s. 15: ”Ett PRODAT Z04A gällande sistahandsleverantör bör avvisas om inte förutsättningarna att ta emot PRODAT Z04A är uppfyllda.”
- **Tillfälligt val:** Fält 260 kontrolleras (ERC 42, A904 260, källstöd i P 27.A Bilaga 4 s. 125). När förutsättningarna uppenbart saknas: ERC 42 med A904 223 (härlett, inte uttryckligt); annars handläggning.
- **Berörda meddelanden och fält:** PRODAT 260, Z04A, Z04A 260
- **Rader i matrisen:** P27-PF-Z04A-260-LUCKA, PRODAT-F7C4506, Z04A-P27-ACK, V32-S-01-LUCKA

## P-02

**Gäller från:** 2027-04-01 · **Till:** Svenska kraftnät (Ediel) · **Tidigare:** F-012 (omgång 13)

Hur hanteras tillstånd för energidelning som startats med S17 och är aktiva 2027-04-01, när P 27.A börjar gälla (S19)? Sker avslutet (Z18, Z15) med S17 eller S19, behålls tillstånds-id (fält 325) och ärendereferens (226), och hur hanteras ett Z15 som kommer efter bytet när Z18 sändes före?

- **Vad källorna säger:** P 27.A s. 36; T 24.A §1.4 s. 4 (föregående anvisning tas emot i två veckor). Ingen särskild övergångsregel för energidelning.
- **Tillfälligt val:** Z18S med S19, E2SE7A och samma tillstånds-id i 325; E2SE6A med S17 tas emot under två veckor (till och med 2027-04-14); påbörjade S17-ärenden hanteras manuellt.
- **Berörda meddelanden och fält:** Z13 217, Z13V 203, Z14, Z18S
- **Rader i matrisen:** ES-24-LUCKA, KRAV-09923FF, FT-08-LUCKA, SENERGI-R-VERSION-OPEN, V48-U03

## P-03

**Gäller från:** 2027-04-01 (P 27.A, E2SE7A) · **Till:** Svenska kraftnät (Ediel) · **Tidigare:** F-014 delfråga (b) (omgång 13)

Ska transaktionstypen S19 upprepas i Z15C vid energidelning enligt P 27.A, och vilken status (fält 322) och orsak (fält 324) gäller för ett avslut med S19?

- **Vad källorna säger:** P 27.A s. 77 och exemplet s. 143 (A74). Ett skickat Z15 rättas med Z15C (kod Z24) med samma ärendereferens.
- **Tillfälligt val:** Ingen regel byggs för S19 i Z15C förrän frågan är besvarad.
- **Berörda meddelanden och fält:** Z15S 324
- **Rader i matrisen:** V48-U11

## P-04

**Gäller från:** 2026-12-31 (EU 2026/855 art. 12); branschen anger 2027-01-01 · **Till:** Svenska kraftnät (Ediel) · **Tidigare:** F-016 (omgång 13)

Hur tillämpas 24-timmarskravet i EU 2026/855 (steg 1.13–1.19) på Ediel-flödet vid leverantörsbyte: vilket meddelande startar fristen, vilka meddelanden ska vara sända inom 24 timmar (Z04L, Z05L, Z04A), och räknas fristen löpande över helg, helgdag och nyårsafton?

- **Vad källorna säger:** EU 2026/855 art. 1.1: ”inte får ta mer än 24 timmar och ska kunna utföras vilken arbetsdag som helst”; bilagan: ”förfarandestegen 1.13–1.19”.
- **Tillfälligt val:** Löpande 24 timmar utan helgflytt från 2026-12-31, räknat från egen sändtid för Z03L (märkt som uppskattad); tre dagar för Z03L som kom till nätet senast 2026-12-30; larm vid den tidigaste fristen. (Omgång 14: datumen följer K-19; tidigare stod 2027-01-01 och 2026-12-31.)
- **Berörda meddelanden och fält:** PRODAT 223, Z03L 118, Z04L, Z05L
- **Rader i matrisen:** VD01-CAL, P-05-LUCKA, TF-08-LUCKA, GT7-02, Z04L-Z04LK-CONFIRM-3D-LUCKA, Z04L-SWEDISH-24H-2027-01-01-LUCKA, V46-B03-LUCKA, V46-I02, Z05-2027-EU-24H-LUCKA, V46-I03

## P-05

**Gäller från:** 2026-12-31 (EU 2026/855 art. 12); branschen anger 2027-01-01 · **Till:** Svenska kraftnät (Ediel) och Energimarknadsinspektionen · **Tidigare:** F-018 (omgång 13)

Från vilken tidpunkt (datum och klockslag) ersätter 24-timmarskravet tredagarsfristen i EIFS 2025:1 11 kap. 6 § för Z04L/LK och Z05L, vilken frist gäller för ett Z03L som nätet tar emot 2026-12-30 eller 2026-12-31, och när ändras EIFS och Elmarknadshandboken?

- **Vad källorna säger:** EU 2026/855 art. 12: ”Artikel 3 ska tillämpas från och med den 31 december 2026.”
- **Tillfälligt val:** Ingen regel byggs förrän frågan är besvarad; befintliga daterade rader står kvar.
- **Berörda meddelanden och fält:** APERAK, PRODAT, PRODAT 223, Z03, Z03L, Z03L 205, Z03L 209, Z03L 210, Z04D, Z04L …
- **Rader i matrisen:** – (svaret påverkar 49 rader med annan säkerhet)

## P-06

**Gäller från:** 2027-07-01 · **Till:** Svenska kraftnät (Ediel) · **Tidigare:** F-019 (omgång 13)

Skickar nätföretaget något PRODAT 2027-07-01 för en kund med anvisat avtal som enligt lag (2026:1282) 25 § stannar hos samma elleverantör? Vilket PRODAT och vilken transaktionstyp gäller när en sistahandsleverantör tar över en uttagspunkt (elmarknadslagen 11 kap. 26–27 §§) och när en leveransskyldig leverantör tar över inmatning (11 kap. 28 §)?

- **Vad källorna säger:** P 27.A s. 66: ”Z26 Change to default supplier or to supplier of last resort (Z04A)”.
- **Tillfälligt val:** Ingen regel byggs förrän frågan är besvarad; befintliga daterade rader står kvar.
- **Berörda meddelanden och fält:** PRODAT, Z04A
- **Rader i matrisen:** Ö-03, Z04A-P27-INJECTION

## P-07

**Gäller från:** 2027 (energidelning) · **Till:** Svenska kraftnät (Ediel) och Energimarknadsinspektionen · **Tidigare:** F-021 (omgång 13)

Vid energidelning begär energitjänsteföretaget (DGI) tillgång till mätvärden med Z13S även för överlåtarens produktionsanläggning. Ska överlåtaren godkänna begäran på nätföretagets Mina sidor inom 21 dagar som en elanvändare, och sänds Z14N med A76 om godkännandet uteblir?

- **Vad källorna säger:** H 26B s. 201–202 beskriver bara elanvändarens godkännande; P 27.A s. 36 §2.3: aktörer som behöver mätvärden vid energidelning ”ska ha rollen energitjänsteföretag”.
- **Tillfälligt val:** Ingen regel byggs förrän frågan är besvarad; befintliga daterade rader står kvar.
- **Berörda meddelanden och fält:** Z09D, Z13
- **Rader i matrisen:** V48-PRO-DATA-START-LUCKA, V48-B06-LUCKA

## P-08

**Gäller från:** 2027-04-01 (P 27.A) · **Till:** Svenska kraftnät (Ediel) · **Tidigare:** F-030 (omgång 13)

Får ett Z13S (S19, energidelning) enligt P 27.A ha retroaktivt startdatum i fält 302, hur långt bakåt, och vilket APERAK gäller om det inte är tillåtet?

- **Tillfälligt val:** Ingen regel byggs förrän frågan är besvarad; befintliga daterade rader står kvar.
- **Berörda meddelanden och fält:** Z13S
- **Rader i matrisen:** V48-U01

## P-09

**Gäller från:** 2027-04-01 (E2SE7A) · **Till:** Svenska kraftnät (Ediel) · **Tidigare:** F-034 (omgång 13)

Ska motparten efter skiftet till E2SE7A 2027-04-01 känna igen LI och tillstånds-id (fält 325) från ärenden som påbörjades i E2SE6A, och ska svaret återge det ursprungliga LI?

- **Tillfälligt val:** Z18S med S19, E2SE7A och samma tillstånds-id i 325; E2SE6A med S17 tas emot under två veckor (till och med 2027-04-14); påbörjade S17-ärenden hanteras manuellt.
- **Berörda meddelanden och fält:** PRODAT, PRODAT 312, Z13 325
- **Rader i matrisen:** BD-01-LUCKA, ES-33, MC-14-LUCKA

## P-10

**Gäller från:** 2027 (energidelning) · **Till:** Svenska kraftnät (Ediel) och Energimarknadsinspektionen · **Tidigare:** F-036 (omgång 13)

I vilket Ediel-meddelande och fält anges den andel av inmatningen som ska tillgodoräknas en mottagare i energidelning?

- **Tillfälligt val:** Ingen regel byggs förrän frågan är besvarad; befintliga daterade rader står kvar.
- **Berörda meddelanden och fält:** Allmänt (inget enskilt fält)
- **Rader i matrisen:** V48-SE-F-SHARE-LUCKA

## P-11

**Gäller från:** 2027 (elsystemförordningen 13 kap.) · **Till:** Energimarknadsinspektionen · **Tidigare:** F-044 (omgång 13)

Har Ei beslutat eller remitterat föreskrifter med stöd av elsystemförordningen (2026:1522) 13 kap. 4, 8 och 10 §§ om anmälningar om energidelning, anmälans innehåll och registret? Ange EIFS-nummer och ikraftträdande.

- **Tillfälligt val:** Ingen regel byggs förrän frågan är besvarad; befintliga daterade rader står kvar.
- **Berörda meddelanden och fält:** Allmänt (inget enskilt fält)
- **Rader i matrisen:** V48-SE-R-DELEGATION

## P-12

**Gäller från:** 2027 (elsystemförordningen 13 kap. 11 §) · **Till:** Energimarknadsinspektionen · **Tidigare:** F-045 (omgång 13)

Avser Ei att med stöd av elsystemförordningen 13 kap. 12 § föreskriva (a) att avdraget begränsas till uppmätt uttag och att överskottet inte förs till annan kvart, (b) ordning och avrundning vid flera inmatningspunkter, (c) hur avdraget räknas om när mätvärden eller andel rättas efter fakturering?

- **Tillfälligt val:** Ingen regel byggs förrän frågan är besvarad; befintliga daterade rader står kvar.
- **Berörda meddelanden och fält:** Z05L
- **Rader i matrisen:** SF-24-LUCKA, V48-AV-F04-LUCKA, V48-AV-R02, FT-07-LUCKA, V48-U07-LUCKA, V48-U08

## P-13

**Gäller från:** 2027-07-01 · **Till:** Energimarknadsinspektionen · **Tidigare:** F-046 (omgång 13)

När och i vilken form ska nätföretagen offentliggöra vilken elleverantör som är leveransskyldig sistahandsleverantör i ett område, och kommer Ei att meddela föreskrifter om detta före 2027-07-01?

- **Vad källorna säger:** elmarknadslagen (2026:1281): ”Den systemansvariga för distributionssystem ska offentliggöra vilken elleverantör som är leveransskyldig sistahandsleverantör i ett område.”
- **Tillfälligt val:** Ingen regel byggs förrän frågan är besvarad; befintliga daterade rader står kvar.
- **Berörda meddelanden och fält:** Z04A
- **Rader i matrisen:** Z04A-FUTURE-ACTOR

## P-14

**Gäller från:** 2027 (energidelning) · **Till:** Energimarknadsinspektionen · **Tidigare:** F-049 (omgång 13)

Hur genomförs kravet i direktiv (EU) 2024/1711 på att mätdata för energidelning kommuniceras minst månadsvis och på en kontaktpunkt i Sverige, och har elhandelsföretaget någon roll i det?

- **Tillfälligt val:** Ingen regel byggs förrän frågan är besvarad; befintliga daterade rader står kvar.
- **Berörda meddelanden och fält:** Allmänt (inget enskilt fält)
- **Rader i matrisen:** V48-SE-R-EU-METER-DATA

## P-15

**Gäller från:** 2027 (energidelning) · **Till:** Energimarknadsinspektionen och Svenska kraftnät (Ediel) · **Tidigare:** F-051 (omgång 13)

Finns en officiell metod för ersättning mellan elhandelsföretag eller balansansvariga vid energidelning (rapporterande roll, produkt, fält, tidsordning och rättelse)?

- **Tillfälligt val:** Ingen regel byggs förrän frågan är besvarad; befintliga daterade rader står kvar.
- **Berörda meddelanden och fält:** Allmänt (inget enskilt fält)
- **Rader i matrisen:** V48-AV-R12
