# R8 – oberoende dubbelkontroll av KRAVSPEC_OCH_SYSTEMDESIGN.md

Kontrolläsning mot källtexterna (inte mot bilagorna B1–B5). Endast läsning; inget i repot är ändrat.
Förkortningar som i specifikationen: P, T, U, H, UX, UA, AI, TGT, AGT-P, AGT-U, EIFS.
Sidnummer: EIFS enligt Ei:s tryckta original (32 sidor); P, T, U, UX, UA enligt sidfoten "Sida N av M"; H enligt sidfoten "Svensk Elmarknadshandbok 26B N"; TGT enligt sidfoten "Sida: N" (stämmer med innehållsförteckningen).

---

## A. Omfattning

Hela specifikationen (1 583 rader) är läst.

| Del | Rader i specifikationen | Kontrollerat mot källtext | Anmärkning |
|---|---|---|---|
| 1.2 GOV | 7 | 7 | GOV-02 är designbeslut utan källtext |
| 1.2 ID | 8 | 8 | ID-04, ID-05 är designbeslut |
| 1.2 TR | 8 | 8 | |
| 1.2 ENV | 13 | 13 | |
| 1.2 ACK | 20 | 20 | ACK-20 är designbeslut |
| 1.2 EL | 18 | 18 | |
| 1.2 ES | 17 | 17 | |
| 1.2 UTL + MV | 11 + 11 | 22 | |
| 1.3 typ B (alla prefix) | 33 | 33 | paragraf, stycke, frist, adressat, kalenderdag/vardag och sida |
| 1.3 ACK (alla suffix) | 44 | 40 fullt, 4 delvis | ACK-T28, T29, T31, T32: bara rimlighet mot U kap. 4 och TGT §2.14, inte varje U-testfall |
| 1.3 GOV | 17 | 14 | inte GOV-N69, GOV-U9 (U §1.4 inte uppslaget), GOV-H01 bara sidan |
| 1.3 ID | 4 | 1 (ID-U7) | ID-U4–U6 inte kontrollerade |
| 1.3 TR | 15 | 15 | Bil. A kontrollerad genom sökning på varje tal och term, inte löpande läsning |
| 1.3 ENV | 12 | 11 | inte ENV-U8 |
| 1.3 EL | 78 | 47 | EL-19–34, EL-N4–N16, EL-T19–T22 fullt; av EL-H bara fristraderna H10, H11, H19–H22, H26, H27, H29, H30, H32, H36, H40, H43 |
| 1.3 ES | 29 | 28 | inte ES-H10 |
| 1.3 UTL | 44 | 25 | UTL-U1–U3, U10–U28, UTL-N44, N48, N55, N66, N67; inte U46, N40–N43, N45–N47, N49, N54, N56–N61, N68 |
| 1.3 MV | 39 | 22 | MV-N17–N26, N34, MV-U37, U38, U43, U45, MV-H01, H03, H06, H07, H11, H15; övriga inte |
| 1.3 AI, TEST | 8 + 36 | 2 + 12 | AI-01, AI-02; TEST-06, 07, 10, 12, 13, 16, 20, 21, 23, 25, 26, 27 |
| Avsnitt 2 | hela | tabellerna i 2.2–2.5 mot EIFS, H §10.2.1 och kap. 11 | |
| Avsnitt 3 och exempel A–H | hela | segment, kvalificerare, koder, ordning, UNT, tider, referenser mot P Bil. 5, T §2.1.4, UX Bil. 4, UA Bil. 6 | |
| 5.1 | 73 tester | alla lästa mot det krav de hänvisar till | |

**Inte kontrollerat, med skäl**
- PRODAT 27.A (P27), Excel-matrisen (PX), kodlistorna TSP och RVK, testdata (TD), ombudspresentationen, CP/CPS, APERAK 05.B.5, NBS: tiden räckte inte; raderna UTL-N60, N61, N68, TEST-45–47, TR-24 och tabellen "Publicerat men inte i kraft" (utom P §2.3 s. 36 och U kap. 1 punkt 25) är därför okontrollerade.
- UX-exemplen 1b–2h och UA S03/E31 är bara stickprovade (ett E66-exempel med mätarbyte, Bil. 4 ex. 1–4, Bil. 6 ex. 3–4).
- H kap. 4 och 7: bara de meningar som bär en frist är uppslagna; övriga påståenden i EL-H och MV-H är inte lästa mot löptexten.
- Påståendet i ENV-05 att "anvisningens egna exempel har gemener" och antalet "74 numrerade fält" i 3.4 är inte räknade.
- Källregistrets länkar och "hash lika" kan inte kontrolleras härifrån.

---

## B. FEL (säkra) – viktigast först

### B1. Ingen affärskvittens när PRODAT är adresserat till fel mottagare (fel kvittens)
- **Var:** ID-05, avsnitt 3.2 sista raden i "Vad som stoppar vad", 4.2 ("Oklar bindning → håll, ingen affärskvittens"), 4.6 ("Annars håll … ingen affärskvittens sänds"), AT-07 ("CONTRL 1; ingen APERAK"), AT-12 ("relation … saknas → hållen"), D1, D2.
- **Citat ur specifikationen (AT-07):** "Z04 med NAD DO som inte är något bolags id | CONTRL `1`; ingen APERAK | hållen, obunden".
- **Källan (P §3.2 s. 90):** "Om PRODAT-meddelandet skickas till fel mottagare ska ett negativt APERAK sändas (applikationsfel). Om mottagaren är rätt men subadressen är fel, så att meddelandet inte når rätt applikation, sänds om möjligt ett negativt APERAK (applikationsfel). Kommer inte meddelandet fram till någon applikation över huvud taget får man sända ett negativt CONTRL." Samma regel står i specifikationens egen ACK-30. T §2.2 s. 18: "ska mottagaren alltid skicka negativt kvittens (negativt APERAK eller UTILTS ERR) från applikationen även om kvittensbegäran saknas."
- **Rättad text (förslag):** "PRODAT som nått plattformen men vars juridiska mottagare (NAD+DO) eller ombudsrelation inte kan fastställas: negativt APERAK inom 30 minuter (applikationsfel; förslag ERC 42 med fält 208, eftersom källan inte anger kod), ingen effekt registreras, och filen läggs dessutom i handläggning. Bara när ingen applikation alls kan ta emot filen får negativt CONTRL användas." AT-07 och AT-12 ändras på motsvarande sätt. Vilken ERC/FTX-kod som ska bäras är en öppen fråga (källan säger bara "applikationsfel").

### B2. Z05C: fristen i 2.3 följer handboken, inte föreskriften (fel frist)
- **Var:** 2.3, raden "Avslut återtas | Z05C".
- **Citat:** "snarast; bör komma före slutdatum men kan komma efter".
- **Källan (EIFS 11 kap. 10 §, s. 23):** "Nätföretaget ska, efter mottagande av meddelande om återtagande av anmälan om övertagande av elleverans och mottagande av elproduktion, meddela den befintlige elleverantören att elleverantören behåller leveransen. Meddelandet ska skickas senast dagen före den dag då leveransstart skulle ha skett." Handbokens formulering (H §10.2.1 s. 193: "Snarast möjligt, men bör dock skickas innan ursprungligt slutdatum infaller") är svagare. Specifikationens egna EL-10 och EL-N12 anger föreskriftens frist.
- **Rättad text:** "Z05C efter återtaget övertagande: senast dagen före den dag leveransstart skulle ha skett (EIFS 11 kap. 10 §). I övriga fall (t.ex. ändrat utflyttsdatum): snarast, bör komma före slutdatum (H)."

### B3. ACK-01: källhänvisningen bär inte villkoret för positivt CONTRL
- **Citat:** "Positivt CONTRL sänds när avsändaren begärt det (UNB 0031 = `1`); negativt CONTRL sänds alltid." Källa anges som "T §2.1 s. 12; TGT 1.5.1".
- **Källan (T §2.1 s. 12):** "CONTRL-meddelande ska alltid skickas som svar på alla andra typer av Ediel-meddelanden. Detta innebär att avsändaren alltid ska begära CONTRL i avsänt meddelande (UNB/0031) och mottagaren alltid ska svara med CONTRL efter mottaget meddelande." Villkoret finns i H §10.3.1 s. 197 ("Om meddelandet är syntaktiskt korrekt ska positivt CONTRL skickas, om meddelandet är syntaktiskt felaktigt ska negativt CONTRL skickas. Det senare ska göras oavsett om CONTRL begärts eller inte.") och i TGT 1.5.1 s. 47 (omsänt Z04 utan CONTRL-begäran: bara positivt APERAK står i steget).
- **Rättad text:** "Egen sändning: CONTRL begärs alltid. Mottagning: negativt CONTRL sänds alltid; positivt CONTRL sänds alltid när det begärts. Om positivt CONTRL ska sändas även utan begäran är oklart: T §2.1 säger 'alltid', H §10.3.1 och TGT 1.5.1 förutsätter begäran (öppen fråga; T har företräde framför H och TGT)."

### B4. Exempel A: tidsangivelserna stämmer inte med varandra
- **Citat:** `UNB+…+261203:1000+…` och `DTM+137:202612030900:203'`.
- **Källan:** T §5.2.5 s. 29: "Datum och tidpunkt i UNB-segmentet ska vara angivna i lokal tid … Har meddelandet skickats under sommartid … skiljer sig tidpunkten i UNB med en eller flera timmar från meddelandetidpunkten i meddelandet." Den 3 december är lokal tid lika med normaltid. Källans exempel har en timmes skillnad bara under sommartid (P Bil. 5 s. 129: `261014:1707` mot `DTM+137:202610141603`) och ingen på vintern (UX: `251202:1607` mot `DTM+137:202512021603`). Exempel E i specifikationen har rätt (0705/0705).
- **Rättad text:** `DTM+137:202612031000:203'` (eller UNB `261203:0900`). Samma sak gäller den förväntade ordningen mot CONTRL-exemplet i 3.3 (`261203:1005`).

### B5. 2.3: Z04A "kräver överenskommelse med nätföretaget"
- **Citat:** "Anvisad leverans | Z04A | in | … kräver överenskommelse med nätföretaget (EL-31)"; D15: "utan den sänds inte Z04A-beroende flöden".
- **Källan:** P §2.6 s. 67 säger visserligen "I övrigt får koderna Z26 (Z04A) och E34 (Z06E) endast användas efter bilateral överenskommelse", men EIFS 11 kap. 12 § (s. 23) gör meddelandet obligatoriskt: "Nätföretaget ska inom tre kalenderdagar efter att nätföretaget fått kännedom om att energiuttaget påbörjats, utan att anmälan enligt 10 kap. 1 § kommit nätföretaget tillhanda, meddela anvisningsleverantören följande …", och 1 kap. 4 § kräver Ediel. Föreskrift går före teknisk anvisning.
- **Rättad text:** "Z04A tas alltid emot och behandlas av anvisad elleverantör; motpartsinställningen i EL-31/D15 får inte leda till avvisning eller stopp av mottaget Z04A. Motsägelsen mellan P §2.6 s. 67 och EIFS 11 kap. 12 § förs upp som öppen fråga."

### B6. Q21 är inte öppen – föreskriften svarar
- **Citat:** "Räknas 40 kalenderdagar från mottagen anmälan (H §4.3.5) eller från giltighetsdatum (H §10.2.1)? | **Öppen**; bevakningen räknar från det senare".
- **Källan (EIFS 11 kap. 11 §, s. 23):** "Efter mottagande av fullständig anmälan enligt 10 kap. 5 §, eller vid begäran från elanvändaren om ändrad tidslängd, ska nätföretaget omedelbart och senast inom 40 kalenderdagar meddela leveransskyldig elleverantör om …". H §4.3.5 s. 106: "senast inom 40 kalenderdagar från att meddelandet mottagits".
- **Rättad text:** "Besvarad: fristen räknas från mottagen fullständig anmälan (EIFS 11 kap. 11 §; H §4.3.5). H §10.2.1 s. 193 ('efter giltighetsdatum i Z09F/G') avviker och har lägre rang. Bevakningen räknar från anmälans mottagande."

### B7. EL-N12: inaktuell parentes
- **Citat:** "(frist saknas i EL-10)".
- **Källan/specifikationen:** EL-10 innehåller nu fristen "senast dagen före den dag leveransstart skulle ha skett".
- **Rättad text:** stryk parentesen.

### B8. EL-N6: "inkommit i tid" gäller inte anmälan enligt 10 kap. 6 §
- **Citat:** "Kontrollpunkter: Ediel-id finns; balansansvarig angiven; inkommit i tid; … för 10:6 även nätföretagets id, hänvisning …, datum för ändring".
- **Källan (EIFS 11 kap. 4 §, s. 21):** listan för 10 kap. 6 § har ingen punkt "anmälan inkommit i tid"; den finns i 1–3 §§. För 10 kap. 5 § (3 §) finns ingen punkt om balansansvarig.
- **Rättad text:** ange kontrollpunkterna per paragraf: 1 § (10:1–2) sju punkter; 2 § (10:4) fem; 3 § (10:5) Ediel-id, i tid, anläggnings-id, områdes-id, tidslängd; 4 § (10:6) Ediel-id, nätföretagets id, balansansvarig, anläggnings-id, områdes-id, hänvisning till avtal, datum.

---

## C. OSÄKERT / källan är själv otydlig

| # | Var | Citat ur specifikationen | Källans lydelse | Bör bli öppen fråga |
|---|---|---|---|---|
| C1 | UTL-07, ACK-N64, UTL-N67 | "Negativt APERAK 42 fält 264a" | U Bil. 1 s. 126: "SG5/MEA/C174/6411 264 Enhet"; fälttabellen i U §3.7 har "264". "264a" står bara i exemplen: UX Bil. 4 ex. 4 s. 57 "FTX+AAO++264a::260+INCORRECT DATA KW" och UA Bil. 6 ex. 3 s. 35. | Vilket fältnummer sänds för enhet: 264 (anvisningen, högre rang) eller 264a (exempel)? Förslag: sänd 264, ta emot båda. |
| C2 | 2.4 "Kommer för sent", D11, Q9, AT-65 | "Z14 V/VH mer än tre veckor efter Z13 … Inget tillstånd skapas automatiskt" | EIFS 12 kap. 10 § s. 31: "Om en elanvändare inte godkänt något tillstånd … inom tre veckor från det att berättigade parter meddelat nätföretaget …, ska tillståndet betraktas som ogiltigt." Fristen gäller kundens godkännande, inte när Z14 kommer fram. Z14 bär tillståndets tidsstämpel (`DTM+693`, P §2.2 fält 326). | Ska prövningen göras på `DTM+693` ≤ Z13 + tre veckor i stället för på ankomsttiden? Annars underkänns ett Z14 som sänds dagen efter ett godkännande dag 21. |
| C3 | ES-13, ES-25, 2.4 diagrammet, Q15 | "Tolken godtar B77–B80 och E37 i båda och styr inte logiken på orsakskoden"; diagrammet: "Z15 B80" | P §2.6 s. 77: "B79 Revocation (Slutkunden har återkallat tillståndet)", "B80 Termination (Tillståndet uppsagt)"; P §1.7 (25.A.2) s. 8: B80 "kan … användas såväl när berättigad part som när nätägaren har sagt upp avtalet". H §11.4.1 s. 203: Z18 → Z15 "B80 – Termination". P Bil. 5 s. 141–142 har B79 i både Z15 och Z18, med rubriken att exemplen "är manuellt redigerade, vilket innebär att det kan förekomma fel". | Specifikationen säger vad som tas emot men inte vilken kod bolaget **sänder** i eget Z18. Förslag: B80 när avtalet med kunden upphört, B79 när kunden återkallat hos bolaget. |
| C4 | GOV-08, AT-70, Q17 | GOV-08 och AT-70 anger som faktum att E2SE6A tas emot t.o.m. 2027-04-14; Q17 anger samma sak som "Öppen" | T §1.4 s. 4: "två veckor från och med att en ny anvisning börjar gälla"; T §2.2 s. 19 fotnot 2: "Upphör att gälla 2026-04-01." | Behåll frågan, men märk AT-70 som beroende av Q17. |
| C5 | ACK-28, ACK-T24 | "läggs `, kundid=<227>` till i texten" | P §3.3 s. 96: "Anläggnings-id saknas, kundid = 12345" (med blanktecken); P §3.6 s. 108: "kundid=123"; TGT 1.3.3 s. 40: "kundid=196604072782". | Ingen åtgärd utöver att tolken inte får bero på blanktecknen. |
| C6 | Exempel F | `DTM+324:202612020000202612030000:719'` i UTILTS-ERR | U Bil. 1 s. 125 kräver 719. UX Bil. 4 ex. 1 s. 55 och UA Bil. 6 ex. 3 s. 35 har `:710` i ERR-exemplen (troligt skrivfel; UX-exemplet har också `UNB+UNO3:3`). | Specifikationen följer anvisningen; mottagningen bör inte avvisa ett ERR med 710. |
| C7 | 3.4 CCI-tabellen ("E34 E") | E34 för undertyp E | P §2.1 s. 15 har "Z34" i undertypstabellen; P §2.6 s. 67 och Bil. 4 s. 124 har E34. | Skrivfel i källan; specifikationen har rätt. |
| C8 | EL-33 | "L641Q" | P §2.6 s. 71 har L641Q; P Bil. 5 s. 130 (Z04D-exemplet) har `CAV+:::L641`. | Skrivfel i exemplet; specifikationen har rätt. |
| C9 | UTL-08, beslutstabellen rad 3, 5, 7, 9 | "perioden ligger utanför bolagets rätt … UTILTS-ERR `E50`" | U Bil. 2 s. 131: "Felkoden används också för fallet att anläggningen är känd, men perioden är fel." Källan nämner inte tillstånd eller leveransperiod uttryckligen. | Rimlig tolkning; bör stå som tolkning i UTL-08. |
| C10 | MV-08 | "Tas alltid emot, oavsett om kvaliteten blir bättre eller sämre" | U §3.6.6 s. 37: "… alltid ska kunna tas emot och inte avvisas inom dessa tolv dagar, såvida det inte gäller ändring av godkända (prima) mätvärden för enskilda anläggningar, dessa måste alltid aviseras." | Lägg till undantaget (täcks i sak av MV-09). |

---

## D. FEL SID- ELLER AVSNITTSHÄNVISNING (sakinnehållet stämmer)

| Krav | Anges | Rätt |
|---|---|---|
| ACK-22 | "T §2.1.2 s. 13" för aldrig CONTRL på CONTRL | meningen står T §2.1.2 s. 12 (även §2.1 s. 12); s. 18 för APERAK stämmer |
| ACK-35 | "P §3.3 s. 91" | tabellen med A209/A226 står s. 92 |
| ACK-U34, ACK-U35 | "U §5.2 s. 106" | texten ("Upptäcks ett eller flera fel …", "Negativa APERAK kan skapas i ett försystem") står s. 107 |
| ENV-20 | "T §2.1.3 s. 15–16" | UCI 0020 står s. 16 |
| EL-22 | "P §2.2 s. 17" | regeln för fält 211/kod 109 står s. 18 |
| EL-24 | "P Bil. 1 s. 112" | antal LIN och gamla uppgifter för ett register står s. 113 |
| EL-25 | "P Bil. 1 s. 112–113" | E32 (utan avläsning) står s. 114 |
| ES-H01 | "§11.3.1 s. 201" | meningen om kund som inte är registrerad står s. 202 |
| MV-H15 | "H §9.2.2–9.2.3 s. 185–187" | "Preliminärfakturering får ske i högst 8 månader" och slutfaktura "inom sex veckor" står s. 181 (och s. 184), inte i §9.2.2–9.2.3 |
| 2.4, stycket "Historiska mätvärden" | "(U §3.6.14)" för att UTILTS bara går till aktuell leverantör | regeln hör till U §3.6.13 (ändringsloggen: "Har förtydligat i 3.6.13 att UTILTS inte skickas till ev. framtida leverantör") |
| MV-01 | "EIFS 7 kap. 4 §" | utfallet nämner även inmatningspunkt: lägg till 7 kap. 3 § |
| Exempel B | "P §3.3, §3.6" | exemplen i §3.6 står s. 108; regeln för text s. 96 |

Alla sidhänvisningar till EIFS i 1.3 (GOV-N1–N3, EL-N4–N16, ES-N27–N33, MV-N17–N26, MV-N34) är kontrollerade mot det tryckta originalet och stämmer.

---

## E. INTERN MOTSÄGELSE och skillnader mellan källor

**E1. ACK-30 mot ID-05, 3.2, 4.2, 4.6, AT-07, AT-12, D1, D2.** Matrisen säger negativt APERAK vid fel mottagare; huvudtexten säger "ingen affärskvittens". Se B1. Företräde: P (teknisk anvisning) över designbeslutet.

**E2. EL-10/EL-N12 mot 2.3 (Z05C).** Se B2. Företräde: EIFS 11 kap. 10 § över H §10.2.1.

**E3. Z04C: EL-10 (EIFS) mot H.** EL-10: "senast dagen före leveransstart (övertagande) eller inom tre kalenderdagar (påbörjande)" (EIFS 11 kap. 8 §, s. 22). H §10.2.1 s. 193: "Senast tre dagar efter att Z03C kommit in." Specifikationen följer föreskriften; skillnaden bör nämnas eftersom bevakningen i 4.8 inte har någon rad för Z04C.

**E4. Z04A: EL-14/EL-N15 (EIFS) mot EL-H26 och 2.3.** EIFS 11 kap. 12 §: tre kalenderdagar "efter att nätföretaget fått kännedom". H §10.2.1 s. 192: "senast tre dagar efter inflyttsdatumet". 2.3 skriver bara "3 kalenderdagar; tidigast dagen efter inflytt". Företräde: EIFS (räknas från kännedom); bevakning kan därför inte räkna från inflyttsdagen.

**E5. EL-31/D15 mot EL-14 (Z04A).** Se B5.

**E6. Q21 mot EL-12.** EL-12 anger föreskriftens frist; Q21 kallar utgångspunkten öppen. Se B6.

**E7. Q17 mot GOV-08 och AT-70.** Se C4.

**E8. EL-N12 mot EL-10.** Se B7.

**E9. Kvittens på kvittens (ACK-01, ACK-18, ACK-22, ACK-U31, ACK-H02, ACK-T21).** Ingen motsägelse funnen: CONTRL på allt utom CONTRL; APERAK aldrig på APERAK eller CONTRL; UTILTS-ERR kvitteras med CONTRL och APERAK, aldrig med ERR (T §2.1.2 s. 12, §2.2 s. 18; U kap. 4 s. 103, §5.2 s. 107; TGT §2.14 s. 20; H §10.3). Den enda skillnaden är villkoret för positivt CONTRL (B3).

**E10. 30-minutersfristen (GOV-04, ACK-01, ACK-04, ACK-23, ACK-H01, TEST-07, 4.8).** Tre utgångspunkter i källorna:
- EIFS 1 kap. 4 § s. 2: "inom 30 minuter efter att rapporter och underrättelser har kommit mottagaren tillhanda".
- T §2.1 s. 12 (CONTRL): "normalt … inom 3 (tre) minuter från det att meddelandet har kommit fram till mottagarens EDI-konverterare, och senast inom 30 minuter från det att avsändaren har sänt iväg EDI-meddelandet"; T kap. 2 s. 11 säger samtidigt att kommunikationstiden "inte räknas in".
- P §3.2 s. 88–89 och U kap. 4 s. 101: 30 minuter från att meddelandet är mottagaren tillhanda.
Specifikationen redovisar skillnaden i ACK-23. Företräde: EIFS (från tillhanda). Egen sändning bör ändå hålla T:s strängare läsning; 4.8 ("3 min mål, 30 min gräns") bör säga från vilken tidpunkt gränsen räknas (förslag: från ankomst, med larm redan vid 3 min).

**E11. Z14N-koder (ES-06, ES-07, ES-09, ES-23, ES-H04, ES-H05, 2.4, AT-27).** Ingen motsägelse: A76 när inget godkänts efter tre veckor/21 dagar (EIFS 12 kap. 10 §; H §11.3.5 s. 202), A13 vid aktivt nekande, vid delvis aktivt nekande med resten obesvarad, och vid ny Z13 utan tillkommande anläggningar (H §11.3.4, §11.3.6 s. 202); P §2.6 s. 75: "koderna A76 och A13 i PRODAT Z14N". Diagrammet i 2.4 visar bara två av A13-fallen.

**E12. 21 dagar / tre veckor (ES-06, ES-14, ES-H04, ES-H05, 2.4, 4.8, Q18).** EIFS "tre veckor" och H "21 dagar" är samma tid. Från vilken tidpunkt ny Z13 får sändas (Q18) lämnar H §11.3.6 öppet ("först efter tidsfristen på 21 dagar"); specifikationens läsning (från ursprunglig Z13) är märkt som tolkning. Se även C2.

**E13. B79/B80 (ES-13, ES-H08, 2.4, TEST-46, Q15).** Se C3. Företräde: P:s kodbeskrivning (s. 77 och ändringslogg 25.A.2) över P:s exempel; H och testdata stöder B80 för avslut på ESCO:s begäran.

**E14. E87/E50 (UTL-04, UTL-05, UTL-N44–N46, UTL-N66, UTL-N67, AT-33).** Ingen motsägelse i sak: E87 = antal observationer stämmer inte (U Bil. 2 s. 132); E50 = perioden själv är ogiltig (s. 130–131). Samma fel kan träffa båda (95 kvartar i ett dygn); TGT anger båda som godtagna alternativ i samma steg. Egen sändning: E87 när perioden är giltig men värden saknas, E50 när perioden är fel.

**E15. Dygnsupplösning (Q19).** U §3.6.18 s. 47: "Om Upplösning är dygn ska leveransperioden vara ett dygn"; U Bil. 2 s. 131: "minst ett dygn och högst en hel kalendermånad". Samma dokument; specifikationen redovisar det som öppen fråga – stämmer.

**E16. AT-40.** Texten "E66 med tidzon `+0200` saknad eller ogiltigt skede" är språkligt trasig; avses tre fall (fel tidzon, saknad tidzon, ogiltigt skede) bör de skrivas ut.

---

## F. Kontrollerade krav-ID som stämde

GOV-01, GOV-03, GOV-04, GOV-05, GOV-06, GOV-07, GOV-08, GOV-09, GOV-10, GOV-11, GOV-12, GOV-13, GOV-14, GOV-15, GOV-H02, GOV-H03, GOV-H04, GOV-N1, GOV-N2, GOV-N3, ID-01, ID-02, ID-03, ID-06, ID-07, ID-08, ID-U7, TR-01, TR-02, TR-03, TR-04, TR-05, TR-06, TR-07, TR-08, TR-09, TR-10, TR-11, TR-12, TR-13, TR-14, TR-15, TR-16, TR-17, TR-18, TR-19, TR-20, TR-21, TR-22, TR-23, ENV-01, ENV-02, ENV-03, ENV-04, ENV-05, ENV-06, ENV-07, ENV-08, ENV-09, ENV-10, ENV-11, ENV-12, ENV-13, ENV-14, ENV-15, ENV-16, ENV-17, ENV-18, ENV-19, ENV-21, ENV-22, ENV-23, ENV-24, ACK-02, ACK-03, ACK-04, ACK-05, ACK-06, ACK-07, ACK-08, ACK-09, ACK-10, ACK-11, ACK-12, ACK-13, ACK-14, ACK-15, ACK-16, ACK-17, ACK-18, ACK-19, ACK-21, ACK-23, ACK-24, ACK-25, ACK-26, ACK-27, ACK-29, ACK-30, ACK-31, ACK-32, ACK-33, ACK-34, ACK-36, ACK-H01, ACK-H02, ACK-H03, ACK-U29, ACK-U30, ACK-U31, ACK-U32, ACK-U33, ACK-U36, ACK-N62, ACK-N63, ACK-N65, ACK-T21, ACK-T22, ACK-T23, ACK-T25, ACK-T26, ACK-T27, ACK-T30, ACK-T33, EL-01, EL-02, EL-03, EL-04, EL-05, EL-06, EL-07, EL-08, EL-09, EL-10, EL-11, EL-12, EL-13, EL-14, EL-15, EL-16, EL-17, EL-18, EL-19, EL-20, EL-21, EL-23, EL-26, EL-27, EL-28, EL-29, EL-30, EL-31, EL-32, EL-33, EL-34, EL-H10, EL-H11, EL-H19, EL-H21, EL-H22, EL-H27, EL-H29, EL-H30, EL-H32, EL-H36, EL-H40, EL-H43, EL-N4, EL-N5, EL-N7, EL-N8, EL-N9, EL-N10, EL-N11, EL-N13, EL-N14, EL-N15, EL-N16, EL-T19, EL-T21, EL-T22, ES-01, ES-02, ES-03, ES-04, ES-05, ES-06, ES-07, ES-08, ES-09, ES-10, ES-11, ES-12, ES-14, ES-15, ES-16, ES-17, ES-18, ES-19, ES-20, ES-21, ES-22, ES-23, ES-24, ES-25, ES-26, ES-27, ES-28, ES-29, ES-H02, ES-H03, ES-H04, ES-H05, ES-H06, ES-H07, ES-H08, ES-H09, ES-N27, ES-N28, ES-N29, ES-N30, ES-N31, ES-N32, ES-N33, UTL-01, UTL-02, UTL-03, UTL-04, UTL-05, UTL-06, UTL-09, UTL-10, UTL-11, UTL-U1, UTL-U2, UTL-U3, UTL-U10, UTL-U11, UTL-U12, UTL-U13, UTL-U15, UTL-U16, UTL-U17, UTL-U18, UTL-U19, UTL-U20, UTL-U22, UTL-U23, UTL-U24, UTL-U25, UTL-U26, UTL-U27, UTL-U28, UTL-N44, UTL-N48, UTL-N55, UTL-N66, MV-02, MV-03, MV-04, MV-05, MV-06, MV-07, MV-09, MV-10, MV-11, MV-H01, MV-H03, MV-H06, MV-H07, MV-H11, MV-U37, MV-U38, MV-U43, MV-U45, MV-N17, MV-N18, MV-N19, MV-N20, MV-N21, MV-N22, MV-N23, MV-N24, MV-N25, MV-N26, MV-N34, AI-01, AI-02, TEST-06, TEST-07, TEST-10, TEST-12, TEST-13, TEST-16, TEST-20, TEST-21, TEST-23, TEST-25, TEST-26, TEST-27.

Exemplen: A (segment, ordning, UNT+18, kvalificerare – utom tiden, se B4), B (UNT+15, funktion 34, ERC 41/260, fast text), C (fältnamn "Kund-id", 40/103), CONTRL-exemplet i 3.3 (UCI, UNT+3, parter omvända), E med APERAK (UNT+13, `RFF+DM`/`RFF+ACW`, `DOC`, start 2026-12-01T23:00Z), F (`STS+E01::260+41+E50::260`, `RFF+TN`, `RFF+E66`), G, H stämmer med P Bil. 5, T §2.1.4, UX Bil. 4 och UA Bil. 6.

Acceptanstester som stämmer med kravet de hänvisar till: AT-01–06, AT-08–11, AT-13–39, AT-41–64, AT-66–69, AT-71–73. Avviker: AT-07 och AT-12 (B1), AT-40 (E16), AT-65 (C2), AT-70 (C4).
