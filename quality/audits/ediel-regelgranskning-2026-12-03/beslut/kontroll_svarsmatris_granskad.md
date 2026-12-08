# Kontroll av den granskade svarsmatrisen (2026-12-05)

Varje svar i `svarsmatris_granskad_2026-12-05.md` har prövats mot källorna. Regeln är att källan går före svaret.

Underlag som har lästs:
- T 24.A r6 och r7 (r7 daterad 2026-12-03)
- P 26.A r4 och P 27.A r1
- U 25.A r5
- TGT 6.0.6 med Excelbilaga
- AGT PRODAT 5.0.2 och AGT UTILTS 5.0.0
- CP-SVK v5
- Elmarknadshandboken (H)
- EIFS 2025:1 och EIFS 2026:8 (hämtad)
- EDI-avtalet 2016 och 2026 (Portal/Document/2902 och 3370, hämtade)
- BFNAR 2013:2 (hämtad)
- eSett NBS-handboken 5.6 (hämtad)

UN/CEFACT Service Segments gick inte att hämta, eftersom webbplatsen blockerade nedladdningen.

## Summering

| Bedömning | Antal | ID |
|---|---|---|
| STÄNGD | 4 | Svk 8, Jurist 2, Q13, Q16 |
| STÄNGD MED HÄRLEDNING | 13 | Svk 2, 7, 15, 17, 18, 24, 25, Ei 4, Jurist 1, Jurist 3, Q14, Dok 217/242/254, Dok Z03 |
| FORTFARANDE ÖPPEN | 21 | Svk 1, 3, 4, 5, 6, 9, 10, 11, 12, 13, 14, 16, 20, 21, 22, 23, Ei 1, 3, 5, 6, Dok E2SE5A (rättelse av källan) |
| SVARET STÄMMER INTE | 2 | Svk 19, Ei 2 |

## Bedömning per fråga

| ID | Bedömning | Fel eller rättelse | Källa |
|---|---|---|---|
| Svk 1 | FORTFARANDE ÖPPEN | Underrättelse och radering stämmer: mottagaren ska omedelbart meddela avsändaren och radera meddelandet, men inte ur utväxlingsloggen. Formatfelet (ERC 42, A904=208) är styrkt. Öppet: vilken ERC som gäller och vilken svarspart som ska användas när mottagarens Ediel-ID är korrekt formaterat men tillhör någon annan. | EDI-avtal 2016 och 2026 §4.3. U §§5.2–5.3 |
| Svk 2 | STÄNGD MED HÄRLEDNING | Stämmer. Källorna säger emot varandra: P Bilaga 4 s. 122 säger "får endast avvisas om fältet saknas", medan T §2.2 säger "En utelämnad begäran om APERAK ska inte behandlas som ett fel". T gäller. Be Svk rätta Bilaga 4. | T 24.A r7 §2.2. P 26.A Bilaga 4. P: "obligatoriskt att begära APERAK i alla PRODAT-meddelanden utom Z01" |
| Svk 3 | FORTFARANDE ÖPPEN | Inga fel hittade. Utfallet när den materiella grunden saknas är öppet. | P27 §2.1. Elmarknadslagen 11 kap. |
| Svk 4 | FORTFARANDE ÖPPEN | Inga fel hittade. ERC 40/A903=104 gäller ett redan mottaget ärende (P s. 96). | P §3.3 |
| Svk 5 | FORTFARANDE ÖPPEN | A903=109 stämmer ("En period anges där endast en dag/tidpunkt förväntas"). Öppet: vad som gäller när samma kvalificerare förekommer två gånger. | P §3.3, kodlistan för A903 |
| Svk 6 | FORTFARANDE ÖPPEN | §4.3 stämmer. Öppet: vad som gäller när endast UNB-parterna är ombytta. | EDI-avtal §4.3. T §5.4.4 |
| Svk 7 | STÄNGD MED HÄRLEDNING | Inga fel hittade. | P §§2.2 och 3.3 |
| Svk 8 | STÄNGD | Stämmer. P 26.A, P 27.A och katalogen anger "> 50 MW", och NBS 5.6 anger "over 50 MW". Handboken (H) anger "≥ 50 MW" och behöver rättas. | P26 tabell L654Q. Produktkatalogen L654Q. NBS 5.6 kap. 4–5. H §7.1.7 |
| Svk 9 | FORTFARANDE ÖPPEN | Inga fel hittade. Övergångsgrenen är öppen. | P27. T §1.4 |
| Svk 10 | FORTFARANDE ÖPPEN | Inga fel hittade. Exakt BPI och roll för producentvägen är öppna. | EIFS 2025:1 7 kap. 3 och 12 §§ |
| Svk 11 | FORTFARANDE ÖPPEN | §4.3 stämmer. Antalet svar och ERC för de tre felpaketen är öppna. | U §3.9. EDI-avtal §§4.3, 5 och 8 |
| Svk 12 | FORTFARANDE ÖPPEN | Inga fel hittade. | T §5.2.3. U §5.3 |
| Svk 13 | FORTFARANDE ÖPPEN | Inga fel hittade. | U Bilaga 2 |
| Svk 14 | FORTFARANDE ÖPPEN | Inga fel hittade. | Produktkatalogen 2026-09-28 |
| Svk 15 | STÄNGD MED HÄRLEDNING | Det isolerade huvudfelet är härlett. Fall med kombinerade fel är öppna. | U §§3.7.1 och 5.2–5.3 |
| Svk 16 | FORTFARANDE ÖPPEN | Inga fel hittade. | H §7.1. U Bilaga 2 |
| Svk 17 | STÄNGD MED HÄRLEDNING | Stämmer. AGT: inga testflaggor i portalens filer, och testflagga avtalas vid bilaterala tester. TGT: testsystemet skickar inte testflagga. T r6: indikatorn utelämnas om den inte är "1". | AGT PRODAT 5.0.2 §2.7. TGT §2.17. T §4.2.1 |
| Svk 18 | STÄNGD MED HÄRLEDNING | Huvudregeln stämmer: "UNA segmentet ska alltid skickas" och styrtecken ger negativt CONTRL. **Rättelse:** påståendet att UNOC:3 skulle ha implicita separatorer 0x1C, 0x1D och 0x1F kunde inte styrkas, eftersom källan inte gick att hämta. Enligt ISO 9735 hör sådana separatorer till nivå B (UNOB). Stryk påståendet eller belägg det. | T §4.1 och §6 |
| Svk 19 | SVARET STÄMMER INTE | "Larma och vänta med sändningen" strider mot T: "Om det inte går att hämta ny CRL från någon CDP så används närmast föregående CRL, även om dess giltighetstid har gått ut. Detta är en händelse som skall generera ett larm." v53 (E53/Svk34) följer T. **Rättelse:** använd närmast föregående CRL och larma. CP-SVK v5 §4.4.7 c säger att certifikatet inte ska accepteras om spärrkontrollen inte kan genomföras. Vilket dokument som gäller är fortfarande en fråga till Svk. Att vänta får bara vara ett uttryckligt avsteg som bolaget har beslutat. | T 24.A r7 A.3.2.1. CP-SVK v5 §4.4.7 a–c |
| Svk 20 | FORTFARANDE ÖPPEN | Inga fel hittade. Utfallen för UNB-fälten och subadressen är öppna. | T §§2.1.2 och 6 |
| Svk 21 | FORTFARANDE ÖPPEN | Inga fel hittade. Kanal saknas. | Elmarknadslagen 12 kap. 12 § |
| Svk 22 | FORTFARANDE ÖPPEN | Inga fel hittade. Gränsfallen kring årsskiftet och helger är öppna. | ETG-protokoll. EU 2026/855 |
| Svk 23 | FORTFARANDE ÖPPEN | Inga fel hittade. | EIFS 2025:1 11 kap. 14–17 §§ |
| Svk 24 | STÄNGD MED HÄRLEDNING | Stämmer. Proven U2.2.4 och U3.2.2 godtar E87 eller E50, och U2.2.4 transaktion 2 ger E62. Excelbilagan: C513 och C543 = "806 (minuter), anger värdet 15", D73 = upplösning per kvart. Observations-ID:na 88, 90, 96 och 98 är härledda. | TGT 6.0.6, s. 96 och 103. TGT UTILTS Bilaga 1 |
| Svk 25 | STÄNGD MED HÄRLEDNING | Stämmer: Z15 med B80 vid uppsägning, B79 vid kundens återkallelse, E37 vid utflytt. Att Z18 bär 324=B80 är härlett. | H §11.4.1–3. P fält 322 och 324 |
| Ei 1 | FORTFARANDE ÖPPEN | Inga fel hittade. Koden för det sjunde syftet är öppen. | EIFS 2025:1 12 kap. 8–11 §§ |
| Ei 2 | SVARET STÄMMER INTE | **Fel hänvisning:** återkallelse står i EDI-avtalet §7.5, inte §7.3. §7.3 gäller när ett meddelande anses ha kommit mottagaren tillhanda. Sakinnehållet stämmer med §7.5: återkalla utan dröjsmål, per e-post om inget särskilt meddelande finns, annars är meddelandet bindande. Öppet: när fristen på tre vardagar börjar löpa. | EDI-avtal 2016 och 2026 §§7.2, 7.3 och 7.5. EIFS 2025:1 1 kap. 4 §. H §10.1.10 |
| Ei 3 | FORTFARANDE ÖPPEN | Inga fel hittade. | Elmarknadslagen 12 kap. 12 § |
| Ei 4 | STÄNGD MED HÄRLEDNING | Datumen stämmer. Den 16 januari och den 6 februari 2027 är båda lördagar, så frågan om framflyttning enligt lag 1930:173 är relevant. | EIFS 2025:1 1 kap. 2 § |
| Ei 5 | FORTFARANDE ÖPPEN | Inga fel hittade. | EIFS 2025:1 11 kap. |
| Ei 6 | FORTFARANDE ÖPPEN | Inga fel hittade. | Förordning 1999:716 9 a § |
| Jurist 1 | STÄNGD MED HÄRLEDNING | Inga fel hittade. Lagringstiden är ett bolagsbeslut. | GDPR. EU 2023/1162 |
| Jurist 2 | STÄNGD | Stämmer. EDI-avtalet §14.3: bevarande och utlämnande gäller i två år efter att avtalet upphört. §1: utväxlingsloggen består av en överföringslogg (med de utväxlade meddelandena) och en händelselogg. T §7.7.1: minst 30 dagar. EIFS 2026:8 5 kap. 1–2 §§ (från 2027-01-01): två år, aktuell tid och val av aggregering. BFNAR 5.3: en följesedel som underlag för självfakturering ska alltid ingå i verifikationen. | EDI-avtal 2016 och 2026 §§1 och 14.3. EIFS 2026:8. BFNAR 2013:2 punkt 5.3, s. 48 |
| Jurist 3 | STÄNGD MED HÄRLEDNING | Inga fel hittade. | P fält 260. GDPR |
| Q13 | STÄNGD | Inga fel hittade. | P §2.2. TGT |
| Q14 | STÄNGD MED HÄRLEDNING | Stämmer. ERC 41 betyder att obligatoriska data saknas och ERC 42 att innehållet i ett dataelement är fel. A904 är obligatoriskt vid 41 och 42. Fält 323 har koderna B71–B76 och ska anges för privatkunder i Z13 och Z14, utom i Z14N. Det sjunde syftet är fortfarande öppet, se Ei 1. | P 26.A fälttabellen, Bilaga 4 och APERAK-avsnittet |
| Q16 | STÄNGD | Stämmer. Tidszonen är alltid UTC+1 i PRODAT (normaltid). T §7.9: sluttidpunkter anges som 0000, och 2400 är tillåtet endast i EDIEL2. UNB anges i lokal tid. | P27 fält 206. T §7.9 och UNB-avsnittet |
| Dok E2SE5A | FORTFARANDE ÖPPEN (rättelse av källan) | Svaret stämmer. Bilaga 4 listar fortfarande "E2SE5A (elmarknaden)". Be Svk rätta texten. | P Bilaga 4 s. 122 |
| Dok 217/242/254 | STÄNGD MED HÄRLEDNING | Inga fel hittade. | P §2.6 |
| Dok Z03 | STÄNGD MED HÄRLEDNING | Inga fel hittade. | P27 §2.6 |

## Öppet per mottagare

**Svenska kraftnät:** Svk 1, 3, 4, 5, 6, 9, 10, 11, 12, 13, 14, 16, 20, 21, 22 och 23. Dessutom:
- Svk 19: om T A.3.2.1 eller CP §4.4.7 c gäller för S/MIME.
- Svk 2: rättelse av P Bilaga 4, fält 313.
- Svk 8: rättelse av handbokens "≥ 50 MW".
- Rättelse av E2SE5A i P Bilaga 4.

**Ei:** Ei 1, 3, 5 och 6. Dessutom när fristen på tre vardagar börjar löpa i Ei 2.

**Jurist:** inga frågor till jurist. Lagringstider per ändamål beslutas av bolaget.

## Nya regler som ska in i matrisen

1. **EDI-avtalet §4.3:** vid uppenbar feladressering ska avsändaren underrättas omedelbart och meddelandet raderas, men inte ur utväxlingsloggen. Regeln saknas i v53, som inte har något EDI-D-043.
2. **EDI-avtalet §7.5:** återkallelse vid utebliven mottagningsbekräftelse, utan dröjsmål och per e-post, annars är meddelandet bindande. Ska få eget ID.
3. **EDI-avtalet §1:** utväxlingsloggen består av överföringslogg och händelselogg. Ska ingå i lagringsregeln.
4. **EIFS 2026:8 5 kap. 1–2 §§:** nätets visning på Mina sidor från 2027-01-01. v53 har bara 4 kap. 4 §.
5. **BFNAR 2013:2 punkt 5.3:** en följesedel som underlag för självfakturering ska ingå i verifikationen. Saknas i v53.
6. **T 24.A r7:** certifikat för PRODAT-kryptering har två års giltighet från 2027-01-07. Finns i v53 (WD-07); kontrollera hänvisningen.
7. **T A.3.2.1:** ska behållas som den är i v53. Driftvalet i Svk 19 ska inte föras in.

## Brev att skicka

---

**Till Svenska kraftnät, Ediel**

Hej,

Vi bygger ett Ediel-system för elhandel och energitjänster. Vi skulle uppskatta besked i följande frågor.

1. Vilken ERC och vilken svarspart gäller i UTILTS när mottagarens Ediel-ID i NAD+MR är korrekt formaterat men tillhör en annan aktör? (Svk 1)
2. Om Z04A avser rätt roll och nätområde men det saknas materiell grund för övertagande: vilken ERC och A904 ska användas, och hur ska mottagaren styrka felet? (Svk 3)
3. Vilken kvittenskod och omfattning gäller för en identisk respektive en motstridig dubblett av en kvalificerare i SG14 eller SG16 i PRODAT? (Svk 4)
4. Vilket utfall gäller när Z09D innehåller två förekomster av samma DTM+92 eller DTM+93? (Svk 5)
5. Vilket utfall gäller när avsändare och mottagare har bytt plats i UNB, men affärsparterna i NAD är rätt? (Svk 6)
6. Hur ska äldre S17 och ett redan skickat Z18V hanteras när Z15 kommer efter övergången den 1 april 2027? (Svk 9)
7. Vilken BPI, roll, undertyp och vilka fält gäller för start- och avslutsanmälan när producenten har utsett ett företag att ta emot mätvärden? (Svk 10)
8. Hur många applikationssvar ska skickas, och med vilken ERC, A904 och SG1/DOC, när en UTILTS har flera UNH eller flera MR? (Svk 11)
9. Vilket A904 ska anges när fält 311 och 509 var för sig är giltiga men kombinationen är fel? (Svk 12)
10. Får dygnsupplöst UTILTS omfatta flera dygn, och i så fall vilket mottagarutfall gäller? (Svk 13)
11. Vilken profil gäller för E66 för U108Q, UT304Q och UT305Q: mottagarroll, BPI och segmenten för 262 och 510? (Svk 14)
12. Vilken kvittens gäller för negativt fält 515 i S02, och för S02 som skickas utan bilateral överenskommelse? (Svk 16)
13. Vilket utfall gäller för å, ä och ö i UNB/0004, UNB/0010 och i subadressen? (Svk 20)
14. Vilken kanal och vilket format gäller för elleverantörens anmälan samma dag om uppsägning enligt 12 kap. 12 § elmarknadslagen? (Svk 21)
15. Hur ska 24-timmarsfristen för Z04L tillämpas på meddelanden som tagits emot före årsskiftet och på fristen som startar under en helg? Hur mappas Z05L mot steg 1.17? (Svk 22)
16. Uppfyller en registrering i eSett Online Service underrättelsekravet i EIFS 1 kap. 4 § för fallen i 11 kap. 14–16 §§? (Svk 23)
17. När CRL inte kan hämtas för S/MIME: gäller T A.3.2.1 (använd närmast föregående CRL och larma) eller CP-SVK v5 §4.4.7 c (acceptera inte certifikatet)? (Svk 19)
18. Vi ber er rätta följande i underlaget:
    - P Bilaga 4, fält 313. Texten "får endast avvisas om fältet saknas" säger emot T §2.2.
    - P Bilaga 4, fält 312. Där står fortfarande E2SE5A.
    - Elmarknadshandboken §7.1.7. Där står "≥ 50 MW", men P och katalogen anger "> 50 MW".

Med vänlig hälsning

---

**Till Energimarknadsinspektionen**

Hej,

Vi bygger ett Ediel-system för elhandel och energitjänster. Vi skulle uppskatta besked i följande frågor.

1. Hur ska det sjunde syftet för tillstånd, "Giltigt tillstånd saknas", kodas och rapporteras? PRODAT fält 323 har bara B71–B76. (Ei 1)
2. Från vilken tidpunkt räknas de tre vardagarna i EIFS 2025:1 1 kap. 4 § tredje stycket? (Ei 2)
3. Vilken mottagningsväg och vilket format gäller för anmälan samma dag om uppsägning från den 1 januari 2027? (Ei 3)
4. När gäller en åtgärd i eSett Online Service som en föreskriven underrättelse enligt 11 kap. 14–17 §§? (Ei 5)
5. Vilken bevisform krävs för producentens utnämning av mottagare enligt 7 kap. 3 §? (Ei 6)

Med vänlig hälsning

---
