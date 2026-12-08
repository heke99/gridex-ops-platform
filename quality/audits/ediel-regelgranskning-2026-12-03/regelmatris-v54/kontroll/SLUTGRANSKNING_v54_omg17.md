# Slutgranskning av byggmatris v54, omgång 17

Oberoende granskning 2026-12-06 av omgång 17. Granskningen omfattar de 36 raderna om helgflytt, ett stickprov på 120 HÄRLEDD-rader och 100 KÄLLA-rader ur hela matrisen, alla 84 BESLUT-rader, spärrlisteraderna, `INTYG_v54.md` och fynden S16-01 till S16-07 i `kontroll/SLUTGRANSKNING_v54_omg16.md`.

Ägarens regel tillämpas: där ägarens svar avviker från källan gäller källan.

## Utlåtande: GODKÄND MED RÄTTELSER

| Kontroll | Granskat | Fel | Felandel | 95 % KI (Clopper–Pearson) | Gräns | Utfall |
|---|---|---:|---:|---|---:|---|
| KÄLLA, hela matrisen | 100 slumpade av 31 934 | 0 | 0,0 % | 0,0–3,6 % | 2 % | Under gränsen |
| HÄRLEDD, hela matrisen | 120 slumpade av 7 661 | 0 | 0,0 % | 0,0–3,0 % | 3 % | Under gränsen |
| HÄRLEDD, om gränsfallet Ei3 räknas | 120 | 1 | 0,8 % | 0,02–4,6 % | 3 % | Under gränsen |
| Helgflytt (S16-02) | 36 av 36 | 0 | 0,0 % | (hela populationen) | – | Stämmer |
| Spärrlistan (S16-01) | 10 av 10 | 0 | 0,0 % | (hela populationen) | – | Stämmer med ägarens regel |
| BESLUT | 84 av 84 | 6 | 7,1 % | (hela populationen) | – | 6 rader är inte ägarens val (S17-01) |
| BESLUT, med gränsfall | 84 av 84 | 8 | 9,5 % | (hela populationen) | – | – |

Motivering i korthet:

1. **KÄLLA och HÄRLEDD klarar gränserna.** Inga fel hittades i 100 KÄLLA-rader eller 120 HÄRLEDD-rader. För HÄRLEDD ligger den övre KI-gränsen på 3,0 %, alltså precis vid gränsen. För KÄLLA (3,6 %) räcker stickprovet inte för att statistiskt visa att felandelen understiger 2 %. Punktskattningarna ligger tydligt under gränserna.
2. **Helgflytten är rättad.** Alla 36 rader har nu en entydig regel. Ingen rad i matrisen säger både "Helgflytt: nej" och att åtgärden får vidtas nästa vardag. Varje rad skiljer på rätt sätt mellan frister i EIFS 2025:1, som flyttas enligt lag (1930:173) 2 §, och handbokens frister, som inte flyttas. Frist och lagtext stämmer mot källorna.
3. **Spärrlisteraderna följer källan.** De tio raderna följer T 24.A r7 Bilaga A.3.2.1 s. 44, som anger att närmast föregående CRL används och att administratören larmas. Ägarens svar om paus avviker från T. Enligt ägarens regel gäller då källan. CP-SVK v5 §4.4.7 c anger själv att användning i sådana fall sker på förlitande parts egen risk. T är därför den Ediel-specifika regeln och står inte i direkt strid med CP. Märkningen "ägarens tillfälliga driftval Svk34" finns inte längre i regel-, beteende- eller testtexten.
4. **Sex BESLUT-rader är inte ägarens val (S17-01).** VF-02, VF-04, VF-06, VF-10, VF-12 och VF-14 är märkta "Beslut 2026-12-05". De är testkrav ur källkontrollen `svar_2026-12-05_v2.md`, inte ur ägarens G- och Ä-text. Reglerna de prövar är själva HÄRLEDD med märkningen "ägaren har inte gjort valet". Syskonraderna VF-03, VF-05, VF-07, VF-09, VF-11 och VF-13 flyttades i omgång 16 till KÄLLA eller HÄRLEDD. Det är samma felklass som S16-04: granskarna läste var sin halva, och den här skillnaden harmoniserades inte. Påståendet i INTYG att BESLUT efter omgång 17 bara används där ägarens G- eller Ä-text innehåller valet stämmer därför inte.
5. **Övriga fynd är avgränsade** (S17-02 till S17-06). De ändrar inte vad som ska byggas, eller gäller enstaka rader.

Rättelserna R1–R5 nedan är mekaniska och avgränsade. De kräver ingen ny stickprovsgranskning av KÄLLA eller HÄRLEDD. Efter R1 och R3 räcker det att läsa om BESLUT-raderna.

## Underlag och metod

- **Matrisen:** `regler_v54.jsonl.gz` med 50 294 rader och unika ID. Nivåfördelning: KÄLLA 31 934, HÄRLEDD 7 661, PROV 5 128, INFO 4 522, GRIDEX 955, BESLUT 84 och LUCKA 10. `regler_v54_utanfor.jsonl.gz` har 3 478 rader.
- **Ändringarna i omgång 17:** `kontroll/RATTADE_RADER_omg17.tsv` har 236 rader. Skälen är R7-314 (115), S16-02 (36), S16-04 (24), GLOB (21), S16-05 (17), S16-01 (10), S16-03 (9) och S16-07 (4).
- **Källtexterna:** 249 unika textfiler, med dubbletter borttagna efter innehållshash. De omfattar T 24.A r6/r7, P 26.A r4 och 27.A r1, U 25-A-5 (anvisning och user guide), exempelsamlingarna, TGT, AGT, AI-listan, APERAK 05.B.5, CP- och CPS-SVK, Elmarknadshandboken 26B, EIFS 2025:1 och 2024:2, lag (1930:173), SFS 2026:1281, 2026:1282 och 2026:1522, äldre SFS, EU-förordningarna, EDI-avtalen, Tidsserieprodukter och TGT-bilagornas cellutdrag.
  - Arbetsfiler som innehåller matrisens egen text är uteslutna, så att ingen rad kan bekräfta sig själv.
  - Text normaliserades: versaler, mjuka bindestreck, avstavning, citattecken, tankstreck och blanktecken utjämnades.
  - Citat inom citattecken (minst 15 tecken) söktes ordagrant. Citat utan citattecken, till exempel tabellutdrag, delades i segment om minst 20 tecken, och segmenten söktes efter att skiljetecken tagits bort.
  - Därefter lästes varje rad manuellt mot källan. Fältstatus, kodlistor och kombinationstabeller kontrollerades mot P §2.2, P s. 58 och 68–71, U §3.7 s. 51 och 56, Bilaga 4 s. 121–126, AI-listan och EIFS 2025:1.
- **Ägarens texter:** `../beslut/svar_2026-12-05.md` (G, Ä och A), `../beslut/agarens_svar_69_v54.md`, `../beslut/verksamhetsbeslut_2026-12-05.md`, `../beslut/BESLUTSTABELL_v54.tsv`, `../beslut/avvikelser_i_svaren.md`, och som jämförelse `svar_2026-12-05_v2.md` och `_v4.md`.
- **Stickproven:** dragna med `random.Random(20261219)` ur de sorterade ID-listorna för hela matrisen, först 100 KÄLLA och sedan 120 HÄRLEDD. Fröet skiljer sig från tidigare omgångars. ID-listorna står i bilagan.
  - KÄLLA-stickprovets citat: statustabell 70, utdrag 24, manuellt utdrag 3, beslut 3.
  - HÄRLEDD-stickprovets citat: utdrag 55, beslut 40, statustabell 16, manuellt utdrag 9.
- **Felbegrepp:** samma som i omgång 16. En rad räknas som fel om
  - det normativa innehållet inte stöds av citatet eller källan,
  - raden säger emot sig själv, källan eller (där källan är tyst) ägarens text, eller
  - nivån eller märkningen är fel.

  Brister i citat eller formulering som inte ändrar vad som ska byggas redovisas som anmärkningar och räknas inte som fel.

## 1. Helgflytt: alla 36 rader

Raderna är Ei2, R-Z05L-X-001, R-Z03C-X-002, R-Z03C-X-003, R-Z04L-X-001, R-Z04L-X-002, V22-TID-20, V22-TID-23, R-Z09D-X-002, R-Z09D-X-003, V24-TID-08, R-Z04D-X-001, R-Z09F-216-001, R-Z09F-216-002, R-Z04A-X-001, R-Z06F-X-010, R-Z08H-226-001, R-ALLM-X-044, R-Z09B-X-002, R-Z03L-X-004, H-7.4.3-01, H-7.4.3-05, R-UTILTS-X-007, H-7.5.4-01, H-7.5.4-02, H-7.5.4-03, R-Z13V-X-001, V30-TID-KÄLLA-04, -05, -07, -09, -10, -11, -12, V28-FRIST-06 och V28-FRIST-07.

- **Nivå och märkning:** alla 36 är HÄRLEDD med "Gridex tolkning 2026-12-06 (Ei2 …)". Det stämmer: ägarens svar Ei nr 2 står i Ei-avsnittet utan G eller Ä, och ägaren skrev att tillämpningen per frist behöver Ei-besked och att en tidigare intern deadline ska sättas där tolkningen är öppen.
- **Motsägelser:** ingen rad, varken bland de 36 eller i resten av matrisen, säger både "Helgflytt: nej" och att åtgärden får vidtas nästa vardag. R-Z03L-X-004 anger båda delarna, men för olika frister: nej för Gridex egen anmälan, som bara står i handboken, och ja för nätets svar enligt EIFS 11 kap. 6 §. Det är konsekvent.
- **Fristerna mot källan:**
  - EIFS 2025:1 7 kap. 4–5 §§ (kl. 09.00, tolfte och trettionde dagen), 9 kap. 2–6 §§ (den 24:e, sista dagen i andra månaden), 10 kap. 3 § och 6 § ("omgående"), 11 kap. 6, 8, 10, 11, 12 och 13 §§, samt 12 kap. 8 § (en kalendervecka, 40 kalenderdagar) och 10 § (tre veckor). Alla stämmer ordagrant.
  - Lag (1930:173) 1–2 §§ i lydelse t.o.m. SFS 2026:1659 stämmer.
  - Handbokens frister i H 26B §4.1.13 s. 95, §4.2.2–4.2.3 s. 100–102 och tabellen §10.2.1 s. 192–194 stämmer.
  - Klassningen "nej, branschregel" för fristerna om Z05L efter Z08H, Z04D, Z06F, Z08H, Z09B och Z09D-slut är riktig. EIFS 11 kap. har ingen motsvarande frist för dem, och 10 kap. 6 § saknar sista dag.
- **Citat:** alla 36 har nu ett ordagrant citat för sin egen frist. Ett citat i R-Z03C-X-002 och R-Z03C-X-003 ("fyra kalenderdagar") ser ut att saknas, men det beror på ett avstavningsbindestreck i PDF-texten. Citatet är ordagrant.
- **Kvar utanför de 36:** sju rader med "Helgflytt: nej — branschregel i handboken" (R-Z08H-X-001, V22-TID-25, H-7.4.3-02, R-PRODAT-209-001, R-Z06F-X-011, R-PRODAT-217-001 och -002) gäller frister som bara står i handboken eller saknar sista dag. De stämmer med den nya regeln. R-Z04-X-002 ("mätaravläsning samma dag", EIFS 3 kap. 4 §) är en tidpunkt och ingen åtgärdsfrist, så "nej" är riktigt där.

**Anmärkningar (inga fel):**

- **H1.** För frister som är knutna till leveransstarten kan lag (1930:173) 2 § flytta sista dagen till eller förbi leveransstarten. Det gäller EIFS 10 kap. 3 § andra stycket (återtagande "så långt som möjligt senast samma dag som leveransstart") och 11 kap. 8 § första stycket och 10 § ("senast dagen före leveransstart"). Raderna låter Gridex godta motpartens åtgärd nästa vardag. Det är en bokstavlig tillämpning och står som Gridex tolkning, men effekten bör prövas mot Ei-beskedet som INTYG redan nämner. Gridex egen åtgärd läggs alltid senast den ursprungliga dagen.
- **H2.** V30-TID-KÄLLA-11 har kvar "Beslut 2026-12-05 (Ei2, härlett)" i förväntat beteende och testfall. Det är märkt som härlett och säger inte emot regeln.

## 2. HÄRLEDD: 120 slumpade rader ur hela matrisen

Fördelning: Z06-kombinationer och Z06-prover 34, Flöden och byggregler 13, fältmatriser 30 och övriga 43.

- **Fältstatus och kombinationer:** 30 fältmatrisrader och 34 rader om Z06-kombinationer kontrollerades mot tabellen över tidsserieprodukter på P s. 70–71 och mot fältvillkoren på P s. 58 och 68–69. Alla stämmer:
  - 217 och 254 är obligatoriska i Z06F; 254 är obligatorisk i Z06G; 217 får utelämnas i Z06G.
  - Bara Z31 och Z32 är giltiga i 254. Produkterna L6xxQ kräver Z04 och Z32, och L917 kräver Z01 eller Z04 och Z31.
  - Z02 godtas vid mottagning enligt Bilaga 4 s. 123.
  - NAD+IT utelämnas i Z14N.
  - NAD+UD utelämnas i Z09B enligt P27: "Elanvändaren … anges inte i PRODAT Z06F, Z06G, Z09B …".
- **Övrigt:** UTILTS-, APERAK-, AGT/TGT-, EDI-avtals- och SFS-rader stämmer mot källan. Exempel: E44 = Settlement i dygnsavräkningen (U s. 39–40), S03-BPI och E74-koderna (U s. 40), FT-06 mot lag (2026:1282) 25–26 §§, och T-18 och KRAV-B6C5856 mot T §§2.2 och 3.1.

| ID | Bedömning | Skäl |
|---|---|---|
| Ei3 | Gränsfall | Raden innehåller "tillfälligt driftval: de tre vardagarna räknas från … Gridex sändtid plus 30 minuter". Den varken är märkt som Gridex tolkning eller hänvisar till ägaren. Ägarens Ei nr 3 i `svar_2026-12-05.md` säger "Starta intern konservativ bevakning från dokumenterad sändning". Raden lägger startpunkten 30 minuter senare än ägarens text. Skillnaden är liten, men märkningen är oklar. |
| Övriga 119 | Rätt | Nivån HÄRLEDD (sammanläsning) stämmer. Där raden är märkt Gridex tolkning har ägaren inte gjort valet, eller så avviker ägarens text från källan. |

**Anmärkningar om citaten (inga fel):** E-12-05, V18-Z04LK-12 och V44-VD08-R02 har citat som inte belägger regeln: ett citat om tidsstämpel för månadsvärden, ett om vänteköer och ett om 63 A-gränsen. Regeln står i den angivna källan. V44-VD08-R02:s citat finns ordagrant, men PDF-avstavningen ("krä- ver") bryter maskinsökningen.

## 3. KÄLLA: 100 slumpade rader ur hela matrisen

Fördelning: fältmatriser och fältkatalog 75, UTILTS-segment och fältceller 9, elementstruktur 4 och övriga 12.

- **Fältstatus:** varje statusuppgift (R/D/O/–/X) kontrollerades mot kolumnen för huvudtypen i §2.2-tabellen. Ordningen är Z01, Z02, Z03, Z04, Z05, Z06, Z08, Z09, Z10, Z13, Z14, Z15 och Z18. Alla 100 stämmer.
- **UTILTS-cellerna:** U35-0403 (506 R i S05), U35-0495 (526 – i S07) och U-F-051-1-13/S02 (262 – i S02) kontrollerades mot U 25-A-5 s. 51 och 56. Alla stämmer.
- **Felkod för fel kund-id:** V31-AK-Z18V-227-42 anger ERC 42, A904 227 och "Felaktigt kund-id <värde>". Det stöds av TGT 6.0.6 testfall 4.3.5 s. 63.

| ID | Bedömning | Skäl |
|---|---|---|
| R-ALLM-X-085 | Rätt, anmärkning | Regeln "Nuvarande anläggnings-ID: Alltid" stämmer mot AI 14.A.3 ("Nuvarande anläggningsidentitet – Ska alltid anges"). Citatet "Anges vid byte av anläggningsid, annars lämnas fältet tomt" hör däremot till fältet "Ny anläggningsidentitet" och säger emot regeln. Samma generiska citat finns i 17 rader av 25 i fliken AI BI positionsfacit (S17-05). |
| V31-AK-Z18V-227-42 | Rätt, anmärkning | Citatet handlar om specialregeln för 209 och 226, inte om felkoden. Satsen "vid mottagning godtas både … och …" är en Gridex-sats i en KÄLLA-rad, en felklass som INTYG redan anger. |
| R-UTILTS-X-255 | Rätt, anmärkning | Regeltexten är ett fragment ("… med referens till respektive"). Sakinnehållet står i citatet. |
| Övriga 97 | Rätt | – |

## 4. BESLUT: alla 84 rader

**Ägarens text för varje rad.**

- D3, D4, D7, D9, D11, D13, D15, E3–E10, E12–E16, E18, E20–E22, E33–E35, E37, E38, E40, E41 och E44–E54: punkten är märkt G eller Ä i `svar_2026-12-05.md`, och regeln återger ägarens text. Det gäller också R-UTILTS-531-001 (E7), R-ALLM-X-063 (E8), RT-11 (E9) och AP-UTILTS-A509 (E38 och F-032).
- 1a1, 1a2, 1a4 och 1a5: verksamhetsbesluten.
- 30 rader är märkta "Ägarens beslut 2026-12-06 (F-nnn)". Raderna för F-011, F-012, F-016, F-025 och F-063 kontrollerades mot avsnittet "Tillämpning i Gridex" i `agarens_svar_69_v54.md`.
- Svk20 följer ägarens tillämpning i F-063: "behandla CAV+Z03 som begärans instruktion för nätägarens val".

| Utfall | Rader | ID |
|---|---:|---|
| Ägarens val, rätt nivå | 76 | Alla utom de åtta nedan |
| **Inte ägarens val** | **6** | VF-02, VF-04, VF-06, VF-10, VF-12, VF-14 (S17-01) |
| Gränsfall | 2 | VF-08 (testkrav till D6 och 1a6, som båda är GRIDEX), PF-Z18V-324 (S17-02) |

**De 16 rader som blev BESLUT i omgång 17** (Svk20, E40, E49, RT-11, D4, D11, D13, E3, E6, E12, E13, E20, E22, E38, E47 och AP-UTILTS-A509) återger alla ägarens G- eller Ä-text ordagrant eller nästan ordagrant. De tre rubrikraderna VB-1a2, VB-1a6 och V31-TID-05 är nu INFO.

## 5. Spärrlisteraderna

Svk34, E53, CERT-CRL-FEL, T-24, T-21-LUCKA, WD-07, RW-04, RW-04-SVAR och VW-12-SVAR är HÄRLEDD. VW-12 är KÄLLA.

- **Stöd i källan:** T 24.A r7 Bilaga A.3.2.1 s. 44 och A.4.5 s. 53 säger ordagrant: "Om det inte går att hämta ny CRL från någon CDP så används närmast föregående CRL, även om dess giltighetstid har gått ut. Detta är en händelse som skall generera ett larm till administratören". För klartext säger T: "Om inget certifikat erhållits för mottagaren så skall meddelandet skickas i klartext … larm". Undantaget för tillfälligt fel i §3.1 s. 20 stämmer också.
- **CP-SVK:** CP-SVK v5 §4.4.7 c lyder "skall certifikat inte accepteras. Användandet av certifikat i sådana fall sker helt på förlitande parts egen risk", och raderna citerar detta korrekt.
- **Ägarens regel:** ägarens svar Svk 34 och E53 om paus avviker från T. Därför gäller T, och nivån HÄRLEDD är riktig, eftersom raderna läser T samman med CP och ägarens regel.
- **Övriga dokument:** `RATTELSER_TILL_EDIEL_v54.md` (R-11) och `FRAGOR_NU_v54.md` beskriver samma sak.
- **Kvar i texten:** ingen regel-, beteende- eller testtext innehåller "ägarens tillfälliga driftval Svk34". Strängen finns bara i grunden, som en beskrivning av vad som har strukits.

Utfall: 0 fel av 10.

## 6. INTYG_v54.md

| Påstående | Utfall |
|---|---|
| Antal per nivå (KÄLLA 31 934, HÄRLEDD 7 661, BESLUT 84, GRIDEX 955, PROV 5 128, INFO 4 522, LUCKA 10); UTANFÖR 3 478 | Stämmer |
| 201 rader märkta "Gridex tolkning 2026-12-06", alla HÄRLEDD; 30 rader märkta "Ägarens beslut 2026-12-06" | Stämmer (räknat på grundens inledning) |
| 236 ändrade rader; nivåbyten BESLUT → HÄRLEDD 16 (7 + 9), BESLUT → INFO 3, HÄRLEDD → BESLUT 16 | Stämmer med `RATTADE_RADER_omg17.tsv` |
| 36 HÄRLEDD-rader har en entydig regel för helgflytt | Stämmer |
| De 16 nya BESLUT-raderna och de 7 inkonsekventa raderna som blev HÄRLEDD | Stämmer |
| 20 av de 41 raderna har nu ett ordagrant citat; 21 saknar (BESLUT 6, HÄRLEDD 12, KÄLLA 3) | Stämmer. Kontrollerat rad för rad |
| Eget stickprov: 40 av 259 rader, `random.Random(20261218)`, 0 fel | Urvalet går att återskapa exakt: 259 rader, och samma 40 ID |
| "Efter omgång 17 är BESLUT bara rader där ägarens G- eller Ä-text eller ägarens svar 2026-12-06 innehåller valet" | **Stämmer inte.** VF-02, -04, -06, -10, -12 och -14 (S17-01) |
| "Rader med samma text har samma nivå (S16-04)" | Stämmer för E30-, E9- och D14-texterna. **Men** samma sakval (E37 sänds inte i Z18) är BESLUT i PF-Z18V-324 och "inte ägarens val" i elva E30-rader (S17-02) |
| "ingen KÄLLA- eller HÄRLEDD-rad har 'Beslut 2026-12-05 (X)' utan 'härlett' i regeltexten" | **Stämmer inte bokstavligt.** Sex rader har "Beslut 2026-12-05 (SvkNN/J3, stängd i omgång 4; se …)" i regeltexten (S17-04). Formen "Beslut 2026-12-05 (X):" med kolon finns inte kvar |
| Spärrlisteraderna är HÄRLEDD och anger T, ägarens stående regel och R-11; Svk20 är BESLUT | Stämmer |
| Antal LUCKA och posterna P-06, P-08, P-11, P-12 och P-13 | Stämmer. Samma 10 rader som i omgång 16 |

## 7. Är fynden i omgång 16 åtgärdade?

| Fynd | Status | Kommentar |
|---|---|---|
| S16-01 Spärrlistan | **Åtgärdat** | Rättat på annat sätt än R1(a) och R1(b): raderna följer T enligt ägarens regel att källan gäller. Det är förenligt med ägarens regel, eftersom T uttryckligen reglerar fallet och CP lämnar användning på förlitande parts risk. INTYG, R-11 och FRAGOR_NU är rättade. |
| S16-02 Helgflytt | **Åtgärdat** | 36 rader. Inga motsägelser i hela matrisen. |
| S16-03 Svk20 och F-063 | **Åtgärdat, med en rest** | Svk20 är BESLUT, och "ägarens beslut 2026-12-06 F-063" är ändrat till "ägarens svar" i de åtta raderna. Samma felklass finns kvar i Z1518-K-F226-ORIGINAL-NOTFOUND, där grunden i en HÄRLEDD-rad innehåller "Ägarens beslut 2026-12-06 (F-015)" (S17-04). |
| S16-04 Granskarnas halvor | **Delvis åtgärdat** | Paren i tabellen i S16-04 är harmoniserade. VF-raderna (S17-01) och E30-valet i PF-Z18V-324 (S17-02) är det inte. Ägarens G-text E11 är inte införd, och grunden stöder sig på v4 (S17-03). |
| S16-05 "Beslut 2026-12-05 (X):" | **Åtgärdat, med anmärkning** | Formen med kolon finns inte kvar. Sex historiska hänvisningar finns kvar (S17-04). |
| S16-06 Citat | **Åtgärdat** | INTYG är rättat (21 av 41). Det generiska Z03L-citatet finns nu i 10 rader (24 tidigare), men det var inte blockerande. |
| S16-07 Rubrikrader | **Åtgärdat** | VB-1a2, VB-1a6 och V31-TID-05 är INFO, och P-36 är omskriven. V48-AV-F04-LUCKA har kvar ett fragment (LUCKA-rad, ej blockerande). |
| R6 INTYG | **Åtgärdat** | Två nya felaktiga påståenden, se avsnitt 6. |
| R7 Helavvisning vid 314-fel | **Åtgärdat** | Alla 115 rader citerar nu Bilaga 4 s. 122 ordagrant. Ingen rad med det beteendet saknar citatet. |

## Fynd

### S17-01 (fel i BESLUT): Sex VF-rader är märkta som ägarens beslut men är testkrav till härledda regler

- **Berörda rader:** VF-02, VF-04, VF-06, VF-10, VF-12 och VF-14. Alla är BESLUT med grunden "Beslut 2026-12-05 (VF-nn)".
- **Varifrån raderna kommer:** de kommer ur "Konkreta verifieringsfall för utvecklingen" i `svar_2026-12-05_v2.md` ("Förnyad källkontroll"). BESLUTSTABELL anger "Verifieringsfall i svar version 2". Ingen av dem finns i ägarens G- eller Ä-text.
- **Vilka regler de prövar:** E29 och Svk17, Svk31, E32 och Svk23, Svk29, D12, E17 samt Svk3 och D10. Alla dessa är HÄRLEDD, de flesta med "ägaren har inte gjort valet".
- **Inkonsekvens mot syskonraderna:** i omgång 16 blev VF-03, VF-05 och VF-11 KÄLLA och VF-07, VF-09 och VF-13 HÄRLEDD, med skälet "testkrav till … som är härlett". De jämna VF-raderna lämnades orörda. Det tyder på samma skillnad mellan granskarnas halvor som i S16-04.
- **Konsekvens:** INTYG:s definition av BESLUT gäller inte för sex rader, 7,1 % av BESLUT. Felet är en märkning: byggkravet i testet ändras inte. VF-14 kallar dock 42/314 för ägarens beslut, fast D10 och Svk3 säger att koden är kontrollens härledning.
- **Gränsfall:** VF-08 prövar D6 (G) och 1a6, som båda är GRIDEX. VF-01 prövar 1a2 (verksamhetsbeslut, BESLUT) och kan stå kvar.

### S17-02 (inkonsekvens): Samma E30-val är BESLUT i PF-Z18V-324 men "inte ägarens val" i elva andra rader

- **Raden som är BESLUT:** PF-Z18V-324 (BESLUT, E30) säger "E37 sänds inte i Z18 (Z18-modellen s. 36 visar bara B77–B80)".
- **Raderna som är HÄRLEDD:** Z1518-K-F324-E37-Z18, SENERGI-K-Z18-E37, V48-PRO-Z18-E37 och åtta andra är HÄRLEDD. De säger samma sak med motiveringen "Härlett (E30 i beslutstabellen, inte ägarens val): att E37 inte används i Z18 följer av Z18-modellen".
- **Ägarens text:** E30 (Ä) säger "Sänd Z18 med den aktuella meddelandemodellens koder". Källkontrollen v4 kallar frågan en källkonflikt (den gemensamma listan på s. 77 mot Z18-modellen på s. 36).
- **Vad som krävs:** antingen är sändningsvalet ägarens (då ska E30-raderna säga det), eller så följer det av källan (då ska PF-Z18V-324 vara HÄRLEDD). Byggkravet är detsamma i båda fallen.

### S17-03 (märkning): E11 för inte in ägarens G-text och stöder sig på källkontrollen

- **Vad ägaren skrev:** E11 i `svar_2026-12-05.md` är G: "Efter negativt CONTRL och rättat tekniskt kuvert, sänd med ny UNB-referens och behåll BGM-ID om affärsmeddelandet är oförändrat."
- **Vad raden säger:** raden E11 (HÄRLEDD, Gridex tolkning) säger att "BGM följer det konkreta flödets profil". Grunden säger "ägarens svar E11 lämnade BGM-frågan öppen", vilket är vad v4 säger. INTYG fastställer att v4 inte avgör valet.
- **När ägarens text avviker från källan:** för UTILTS ger ett återanvänt dokument-id med nytt kuvert negativt APERAK 313/42/203 (U, VF-10). Där gäller alltså källan.
- **När källan är tyst:** för PRODAT anger varken P §4.1 s. 110 eller T något om BGM-id vid omsändning, så ägarens val borde gälla.
- **Bedömning:** gränsfall. Raden ingår inte i stickprovet.

### S17-04 (märkning, mindre): Rester av beslutsmärkning i KÄLLA- och HÄRLEDD-rader

- **Beslutshänvisningar i regeltexten:** CONTRL-UNB-0035 och Z09D-ONE-DATE-ONLY (KÄLLA) samt KRAV-03B9C54, VP-07, V15-U-E66-DELNING och V31-S-08 (HÄRLEDD) har "Beslut 2026-12-05 (Svk32/J3/Svk4/Svk-TD24/Svk10, stängd i omgång 4; se Beslut 2026-12-05)" i regeltexten.
- **Ersatta driftval:** sju rader (5 HÄRLEDD och 2 KÄLLA) har kvar "Ersatt driftval:" eller "Tidigare driftval:" med det ersatta valet. INTYG nämner bara VP-07.
- **Ägarens beslut i en HÄRLEDD-rad:** Z1518-K-F226-ORIGINAL-NOTFOUND (HÄRLEDD) har "Ägarens beslut 2026-12-06 (F-015)" i grunden.

### S17-05 (citat, mindre): Generiska citat

- **AI BI positionsfacit:** 17 av 25 KÄLLA-rader har ett av två generiska citat: "Anges vid byte av anläggningsid, annars lämnas fältet tomt" (7 rader) eller "<Tomt fält> Används ej i BI-lista" (10 rader). Citatet belägger då inte radens egen position. I R-ALLM-X-084, -085 och -086 säger det emot regeln, som är "Alltid". Själva regelvärdena stämmer mot AI 14.A.3.
- **Z03L-exemplet:** exemplet om 14 dagar ur H §4.1 s. 68 är fortfarande citat i 10 rader. I sju av dem (V22-C-15 till -21 och V22-C-33) bär citatet inte regeln.

### S17-06 (anmärkning): Ei3 och GRIDEX mot BESLUT för ägarens interna designval

- **Ei3:** se gränsfallet i avsnitt 2. Raden bör antingen märkas Gridex tolkning eller följa ägarens Ei nr 3: bevakningen startar vid dokumenterad sändning.
- **GRIDEX eller BESLUT:** ägarens G- och Ä-punkter om intern design har olika nivå. D5, D6, D14, E25, E31, E39 och E43 är GRIDEX. Likartade punkter som D4, E44, E45 och E46 ("Källa: Intern design") är BESLUT. E39 (G, samma interna bevakning som D14) är GRIDEX, men E44 (G, internt larm efter 25 minuter) är BESLUT. Detta påverkar inte bygget men gör nivåerna svårare att använda.

## Rättelser

1. **R1 (S17-01).** Gör VF-02, VF-04, VF-06, VF-10, VF-12 och VF-14 till HÄRLEDD, eller till KÄLLA där testet bara återger källan, så som syskonraderna VF-03 till VF-13. Bedöm VF-08 på samma sätt.
2. **R2 (S17-02).** Ge PF-Z18V-324 och E30-raderna samma nivå och samma motivering för valet att E37 inte sänds i Z18.
3. **R3 (S17-03).** För in ägarens E11 (G) för PRODAT: behåll BGM-ID efter negativt CONTRL om affärsmeddelandet är oförändrat. Skriv att U:s regel om 42/203 gäller för UTILTS enligt ägarens regel om källan. Gör raden till BESLUT, eller ange tydligt vilken del som är ägarens val. Stryk "ägarens svar E11 lämnade BGM-frågan öppen".
4. **R4 (S17-04).** Stryk eller omformulera de sex beslutshänvisningarna i regeltexten och de ersatta driftvalen. Ändra "Ägarens beslut 2026-12-06 (F-015)" i grunden till Z1518-K-F226-ORIGINAL-NOTFOUND till "ägarens svar".
5. **R5 (INTYG).** Rätta de två påståendena i avsnitt 6 som inte stämmer. Komplettera "Vad som inte intygas" med H1, alltså att helgflytt kan flytta fristen förbi leveransstarten, i väntan på Ei-besked.
6. **Inte blockerande.** Byt de generiska citaten i AI BI positionsfacit och de sju V22-C-raderna (S17-05). Märk eller rätta Ei3. Harmonisera GRIDEX och BESLUT för ägarens interna designpunkter (S17-06).

**Kontroll efter rättelserna:** läs om alla BESLUT-rader och de rader som R2 och R3 berör. Ingen ny stickprovsgranskning av KÄLLA eller HÄRLEDD behövs.

## Bilaga: stickprovens ID (random.Random(20261219))

**KÄLLA (100):** AP-PRODAT-UNB0026, CONTRL-UNH-S010-0073, FK-CONTRL-UCI-0085, FK-P27-PF-Z01L-506, FK-P27-PF-Z03L-206, FK-P27-PF-Z04LK-218, FK-P27-PF-Z06F-240, FK-P27-PF-Z08LK-211, FK-P27-PF-Z09D-219, FK-P27-PF-Z09D-311, FK-P27-PF-Z09E-252, FK-P27-PF-Z13V-312, FK-P27-PF-Z15C-233, FK-P27-PF-Z15S-262, FK-P27-PF-Z18V-217, FK-PF-Z05C-322, FK-PF-Z05C-325, FK-PF-Z05L-220, FK-PF-Z09D-326, FK-PF-Z10M-320, FK-PF-Z14V-214, FK-PF-Z18V-206, P-DE-048-38, P-DE-069-37, P-DE-073-13, P-F-104/Z04, P-F-111/Z03, P26-E2SE6A-Z03C-228-SG8-1, P26-E2SE6A-Z03LK-226-SG8-N, P26-E2SE6A-Z03LK-250-SG8-N, P26-E2SE6A-Z03LK-319-SG8-1, P26-E2SE6A-Z04A-el-228-REG2PLUS, P26-E2SE6A-Z05-Z25-el-254-SG8-N, P26-E2SE6A-Z06E-BILAT-216-SG8-1, P26-E2SE6A-Z06E-BILAT-220-SG8-N, P26-E2SE6A-Z08LK-212-SG8-1, P26-E2SE6A-Z09E-DÖD-237-SG8-N, P26-E2SE6A-Z13V-236-SG8-N, P26-E2SE6A-Z15C-242-SG8-1, P26-E2SE6A-Z18V-261-SG8-N-ED, P27-E2SE7A-Z01LK-225-SG8-N, P27-E2SE7A-Z01LK-232-SG8-N, P27-E2SE7A-Z01LK-322-SG8-N, P27-E2SE7A-Z02LK-206-MEDD, P27-E2SE7A-Z03-Z25-el-318-SG8-N, P27-E2SE7A-Z03C-253-SG8-1, P27-E2SE7A-Z04-Z25-el-219-SG8-1, P27-E2SE7A-Z04C-229-SG8-N, P27-E2SE7A-Z05-Z25-el-314-SG8-1, P27-E2SE7A-Z05-Z25-el-315-MEDD, P27-E2SE7A-Z05L-222-SG8-1, P27-E2SE7A-Z06E-BILAT-262-SG8-N, P27-E2SE7A-Z06E-DÖD-513-SG8-1, P27-E2SE7A-Z08LK-310-SG8-1, P27-E2SE7A-Z08LK-323-SG8-1, P27-E2SE7A-Z09F-206-MEDD, P27-E2SE7A-Z09G-308-SG8-N, P27-E2SE7A-Z13S-250-SG8-1, P27-E2SE7A-Z13S-322-SG8-N, P27-E2SE7A-Z15C-252-SG8-1, P27-E2SE7A-Z15C-253-SG8-N, P27-E2SE7A-Z15S-250-SG8-N, P27-E2SE7A-Z15VH-219-SG8-1, P27-E2SE7A-Z15VH-313-MEDD, P27-E2SE7A-Z18V-213-SG8-1, P27-PF-Z02L-308, P27-PF-Z02L-323, P27-PF-Z04A-210, P27-PF-Z05LK-220, P27-PF-Z06E-260, P27-PF-Z09F-242, P27-PF-Z13VH-322, P27-PF-Z15C-237, P27-PF-Z15S-301, P27-PF-Z15V-209, P27-PF-Z18S-311, PF-Z01L-261, PF-Z04D-310, PF-Z05C-327, PF-Z13VH-207, PF-Z15V-225, R-ALLM-X-085, R-UTILTS-X-255, SF-14, TS-R134, U-DE-115-38, U-F-051-1-13/S02, U-S-090-10, U35-0056, U35-0403, U35-0495, UTILTS-SEG-r5-SG5/SG8/SG10/PRI-C509/5118, UTILTS-V35-SEG-r5-BGM-C002/3055, UTILTS-V35-SEG-r5-SG5/PIA-C212[5]/1131, V27-TGTC-1-216, V31-AK-Z18V-227-42, Z03LK-F-217, Z06E-F-229, Z09D-F-314, Z13V-F-326.

**HÄRLEDD (120):** A05-FÄLT-ERC-3055, AGT-04-10-ACTOR-CONNECTIVITY, E-04-01, E-12-05, ES-15, Ei3, FK-PF-Z10M-209, FK-U-F-054-1-16/E66, FT-06, FU-05, KRAV-B6C5856, P-F-042/Z09G/E32, P26-E2SE6A-Z04C-235-REG2PLUS, P26-E2SE6A-Z04C-316-REG2PLUS, P26-E2SE6A-Z06E-BILAT-234-REG2PLUS, P26-E2SE6A-Z06E-BILAT-310-SG8-1, P26-E2SE6A-Z06E-DÖD-231-SG8-1, P26-E2SE6A-Z09D-start-250-SG8-N, P26-E2SE6A-Z09F-250-SG8-N, P26-E2SE6A-Z09G-Fakturamottagare-SG8-N, P26-E2SE6A-Z13VH-321-SG8-1, P26-E2SE6A-Z14VH-506-SG8-N, P26-R4-E2SE6A-Z04D-F218-FÖRSTA, P26-R4-E2SE6A-Z04D-F240-FÖRSTA, P26-R4-E2SE6A-Z06F-024105d64dfa, P26-R4-E2SE6A-Z06F-032011d274b5, P26-R4-E2SE6A-Z06F-16acf5ba7d37, P26-R4-E2SE6A-Z06F-74029c882aa4, P26-R4-E2SE6A-Z06F-750f56061364, P26-R4-E2SE6A-Z06F-7804b373b2a7, P26-R4-E2SE6A-Z06F-ad3b94441834, P26-R4-E2SE6A-Z06F-c0687a495971, P26-R4-E2SE6A-Z06F-c55929f27870, P26-R4-E2SE6A-Z06F-dfd1d1b95080, P26-R4-E2SE6A-Z06G-001fa16dd006, P26-R4-E2SE6A-Z06G-029efe28cd5f, P26-R4-E2SE6A-Z06G-1a21b0e03fa0, P26-R4-E2SE6A-Z06G-67d45c17026f, P26-R4-E2SE6A-Z06G-6ea2f30ebebc, P26-R4-E2SE6A-Z06G-6f1324deee76, P26-R4-E2SE6A-Z06G-70f5447d0c97, P26-R4-E2SE6A-Z06G-b60239df5ba4, P26-R4-E2SE6A-Z06G-b9b6acb70cc9, P26-R4-E2SE6A-Z06G-bc78e0a14785, P26-R4-E2SE6A-Z06G-c3e03c7377ff, P26-R4-E2SE6A-Z06G-ce108e5eddc2, P26-R4-E2SE6A-Z06G-d73de3d25155, P26-R4-E2SE6A-Z06G-dab491084631, P27-E2SE7A-Z04A-el-302-SG8-1, P27-E2SE7A-Z04C-242-REG2PLUS, P27-E2SE7A-Z04L-262-REG2PLUS, P27-E2SE7A-Z06E-BILAT-235-SG8-1, P27-E2SE7A-Z06E-BILAT-260-REG2PLUS, P27-E2SE7A-Z09B-227-SG8-1, P27-E2SE7A-Z09B-250-SG8-1, P27-E2SE7A-Z09D-slut-217-SG8-N, P27-E2SE7A-Z14N-Anläggning-SG8-1, P27-E2SE7A-Z14S-209-SG8-1, P27-E2SE7A-Z14VH-236-SG8-N, P27-E2SE7A-Z18V-el, PA-905, PF-Z14VH-321, R-ALLM-X-008, R-ALLM-X-047, R-Z05L-X-003, R-Z05L-X-004, REG2-SCOPE, REV3-FLOW-05, T-18, TD-04, TF-24-SVAR, U-05a, U-K-128-1-19, UTILTS-D-HOUR, UTILTS-V34-CODE-520-56, UTILTS-V35-CHK-E90, UTILTS-V35-CODE-223-E44, UTILTS-V36-CHK-E49, UTILTS-V36-G-SG5/SG8/SG11/QTY, V16-EX-3338-128-Z03L, V16-Z06F-DELAD-254-SENARE-SKA-IGNORERAS, V16-Z06F-FORM-242-X-1131, V16-Z06F-TABELL-L651Q, V16-Z06F-TABELL-L652Q, V16-Z06G-KALLA-FYSISK-DGI, V16-Z06G-TUPPEL-L641Q-Z01-UTAN254, V16-Z06G-TUPPEL-L641Q-Z03-Z31, V16-Z06G-TUPPEL-L641Q-Z03-Z32, V16-Z06G-TUPPEL-L917-UTAN217-UTAN254, V16-Z06G-TUPPEL-L917-Z04-UTAN254, V18-Z04LK-12, V19-Z05L-K09, V26-TGTK-1.3.3, V27-E-11-SVAR, V31-KOM-005, V32-AK-Z04A-F226-42, V32-BESLUT-10, V33-AK-E73-NO-512, V33-GRÄNS-03, V33-GRÄNS-16, V34-AK-S03-F511, V34-KOMB-184, V34-KOMB-330, V34-KOMB-421, V34-KOMB-506, V34-PROFIL-L916-DDQ, V35-AF-264254, V36-REGEL-05, V44-I02-SVAR, V44-PERIOD-NO-REGISTER, V44-VD08-F02, V44-VD08-R02, V45-D-R-LINEAGE-QH, V47-REQ-F16, Z03C-Z04C-K-FOLLOW-Z04C, Z04A-PRODUCTION-BOUNDARY, Z04AZ25-R-A-AREA, Z05-K-211-ABSENT, Z05C-ORDER-DEDUP, Z09B-K-EL-P26.
