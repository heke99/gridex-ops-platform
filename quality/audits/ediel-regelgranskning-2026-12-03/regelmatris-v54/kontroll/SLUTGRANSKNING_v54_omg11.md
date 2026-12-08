# Slutgranskning – regelmatris v54, omgång 11

Granskare: oberoende slutgranskare. Jag har inte gjort någon av ändringarna i v54. Den här filen är det enda jag har skrivit.

- Granskad commit: `95c57769` ("Ediel build matrix v54 round 11").
- `regler_v54.jsonl.gz`: SHA-256 börjar med `4be28453992f5af4`.
- `Ediel_regelmatris_Gridex_OPS_v54.xlsx`: SHA-256 börjar med `c0e8be085bfa542e`.
- Datum: 2026-12-06.

## 1. Utlåtande

**INTE GODKÄND.**

Felen är få till antalet och lätta att rätta. Matrisen kan godkännas efter rättelserna i avsnitt 9 och ett nytt stickprov på 80 KÄLLA- och 50 HÄRLEDD-rader som ändrats i omgång 11.

Skälen till utlåtandet:

1. **KÄLLA:** 5 FEL av 200 granskade rader (2,5 %, 95 % KI 1,1–5,7 %). Alla fem finns bland de 90 rader som ändrades i omgång 11 (5,6 %, KI 2,4–12,4 %). Bland de 110 övriga raderna fanns 0 fel (KI 0–3,4 %).
   - Viktar man med hur stora stratumen är blir felandelen 0,2 %, men den övre gränsen blir cirka 3,7 %.
   - Gränsen 2 % är alltså inte visad, varken i stickprovet som helhet eller för raderna från omgång 11.
2. **HÄRLEDD:** 4 FEL av 100 (4,0 %, KI 1,6–9,8 %). Bland raderna från omgång 11 är det 3 av 55 (5,5 %). Viktat blir felandelen cirka 2,5 %, men den övre gränsen är cirka 12 %.
   - Gränsen 3 % är inte visad.
3. **Tre rättelseposter är inte genomförda.** För K-12, K-16 och K-19 står det kvar byggregler som säger emot rättelseposten. Två av dem ger fel APERAK-utfall: Z06E vid konkurs avvisas, och Z13S med Z03 godtas.
4. **Ett kontrollutfall i KONTROLL_v54.md stämmer inte.** Där står att 0 rader har kvar "inget 242". Texten står kvar i tre rader (S11-05).
5. **LUCKA och frågefilen är felklassade i stor omfattning.**
   - 84 av 303 LUCKA-rader anger själva att det som återstår är Gridex val. I mitt urval gäller det 13 av 40 rader.
   - 89 av 280 frågor är påståenden om Gridex design, inte frågor som någon motpart kan besvara. I urvalet gäller det 14 av 40 frågor.

Detta håller: avgränsningen till arkivet (0 fel av 50), de flesta svarsdelar (`-SVAR`) och fältkatalogens status. Inga dubblerade ID finns, och ingen KÄLLA- eller HÄRLEDD-rad saknar citat.

## 2. Underlag och metod

**Underlag:**
- `regler_v54.jsonl.gz` (50 577 poster) och `regler_v54_utanfor.jsonl.gz` (3 156 poster).
- `fragor_att_besvara_v54.csv` (280 frågor).
- `KONTROLL_v54.md`, `LUCKLISTA.md` och `INTYG_v54.md`.
- `kontroll/ANDRINGAR_omg11.tsv.gz`, som bestämmer vilka rader som är ändrade i omgång 11.

**Källor:** Raderna lästes mot textextrakt av originalen med en sida per PDF-sida.
- P 26.A r4 och P 27.A r1.
- U 25.A-5 (svensk och engelsk).
- T 24.A r7.
- Elmarknadshandboken 26B och EIFS 2025:1.
- TGT 6.0.6 med Bilaga 1 PRODAT 4.0.5, AGT PRODAT och AGT UTILTS.
- AI 14.A.3, APERAK 05.B.5 och CP-SVK.
- Uppgifter i PRODAT 26-A, Tidsserieprodukter 2026-09-28 och Räkneverkskoder 1.7, som celltext per blad och rad.
- SFS 2026:1281 och 2026:1522, EU 2026/855, EU 2023/1162 och EIFS 2024:2.

Allt lästes utan att något skrevs i källorna.

**Urval:** Seed 20261206. Som ändrad i omgång 11 räknas en rad som triagen, delningen eller rättelsen har ändrat, enligt ändringsloggen.

| Nivå | Antal rader | varav från omgång 11 |
|---|---|---|
| KÄLLA | 200 | 90 |
| HÄRLEDD | 100 | 55 |
| GRIDEX | 40 | 25 |
| LUCKA | 40 | – |
| UTANFÖR i arkivet | 50 | – |
| Frågor | 40 | – |

**Bedömning per rad.** Regel, förväntat beteende och delpåståenden lästes mot den citerade sidan. När citatet inte räckte lästes de övriga angivna sidorna. Varje rad fick en av följande bedömningar:

- **FEL:** regeln eller det förväntade beteendet påstår något som inte står i källan, eller säger emot källan. Hit räknas också en KÄLLA- eller HÄRLEDD-rad vars kärna är Gridex egen implementationsregel. Det är samma felklass som i omgång 11:s eget stickprov.
- **OK med anmärkning:** sakinnehållet stämmer, men citatet täcker inte allt. Hit räknas också rader med en kvarvarande Gridex-sats som inte bär regeln, och rader med fel metadata.
- **GRIDEX:** jag prövade om regeln i själva verket står i en Ediel-källa.
- **LUCKA:** jag prövade om svaret står i källan och om raden är en verklig lucka.

Konfidensintervallen är Wilson-intervall på 95 %.

## 3. Felandel per nivå

| Nivå | n | FEL | Felandel (95 % KI) | OK med anmärkning | Bedömning |
|---|---|---|---|---|---|
| KÄLLA totalt | 200 | 5 | 2,5 % (1,1–5,7) | 52 (26 %) | Över 2 % |
| – ändrade i omgång 11 | 90 | 5 | 5,6 % (2,4–12,4) | 32 | Över 2 % |
| – övriga | 110 | 0 | 0 % (0–3,4) | 20 | – |
| – viktat efter stratum | – | – | cirka 0,2 % (övre gräns cirka 3,7) | – | Gränsen är inte visad |
| – bara regeltexten (utan förväntat beteende) | 200 | 1 | 0,5 % (0,1–2,8) | – | – |
| HÄRLEDD totalt | 100 | 4 | 4,0 % (1,6–9,8) | 33 (33 %) | Över 3 % |
| – ändrade i omgång 11 | 55 | 3 | 5,5 % (1,9–14,9) | 17 | – |
| – övriga | 45 | 1 | 2,2 % (0,4–11,6) | 16 | – |
| – viktat efter stratum | – | – | cirka 2,5 % (övre gräns cirka 12) | – | Gränsen är inte visad |
| GRIDEX: regeln står helt i en Ediel-källa | 40 | 2 | 5,0 % (1,4–16,5) | Delvis Ediel-regel: 7 (17,5 %) | Rättelse |
| LUCKA: svaret står i källan | 40 | 1 (delvis) | 2,5 % (0,4–12,9) | Ska vara GRIDEX: 13 (32,5 %, KI 20–48) | Rättelse |
| LUCKA: utanför avgränsningen (eSett) | 40 | 2 | 5 % | – | Rättelse |
| UTANFÖR: DDQ eller DGI felaktigt utflyttad | 50 | 0 | 0 % (0–7,1) | 2 gränsfall (L654Q-prov) | OK |
| Frågor som inte uppfyller kraven | 40 | 14 | 35 % (22–51) | 3 dubbletter, 2 redan härledbara, 1 vag | Rättelse |

## 4. Fynd: KÄLLA och HÄRLEDD

| ID | Klass | Rad eller rader | Fynd och belägg |
|---|---|---|---|
| S11-01 | FEL (systematiskt) | V24-TESTCELL-001 och -003 till -020 (19 rader, KÄLLA). I urvalet: -007, -010, -012, -020 | Det förväntade beteendet är "Z09D fält NNN: 10:e i nästa månad" för varje fält, alltså också för 209, 223, 226, 227, 260, 261 och 262. I TGT Bilaga 1 är datumet värdet för fält 210 (rad 232). Exempel: rad 263 anger 262 = "valfritt, skall finnas som balansansvarig", rad 250 anger 261 = "-" för Z09D, rad 481 anger 210 = "- (uppgiften saknas)" och rad 512 anger 262 = 91109. Bara V24-TESTCELL-002 är rätt. Ett prov som byggs ur kolumnen blir fel. |
| S11-02 | FEL | V30-DGI-12 (KÄLLA) | Regeln är "F314-sekvensfel ger BGM27 även med kända egna objektreferenser". P 26.A s. 100 anger kod 27 vid saknad eller fel sekvens, men tillägget "även med kända egna objektreferenser" står inte där. Säkerhetsgrunden säger själv: "Den angivna källsidan reglerar inte kravet i sak". Samma motsägelse mellan grund och nivå finns i V30-DGI-09. |
| S11-03 | FEL | GT7-02-SVAR (HÄRLEDD) | Regeln är "Före 2027 gäller enligt H att Z04L/LK skickas inom tre vardagar". Handboken säger "inom tre dagar" (s. 70 och tabellen s. 194), och EIFS 2025:1 säger "senast tredje dagen" (s. 21). Vardagsdefinitionen (H s. 218, EIFS 1 kap. 2 §) gäller inte här. Raden har giltig från 2027-01-01, men beskriver läget före 2027. EU 2026/855 gäller från 2026-12-31 (art. 3). |
| S11-04 | FEL | VE-03 (HÄRLEDD) | Meningarna "Knyt tillståndet …", "Komplettera en saknad kundkoppling med verifierad struktur och ärendekorrelation" och "Lagra en avvikelse …" är Gridex implementationsregler. Citatet är bara rubrikerna för objekt G, H och I i EU 2023/1162. Kvalitetssteget i omgång 11 flyttade en del till VE-03-GRIDEX men lämnade dessa meningar kvar. |
| S11-05 | FEL och felaktigt kontrollutfall | P26-R4-10-GAS-HOUR-MONTH (KÄLLA), -SVAR (HÄRLEDD) och -LUCKA | Regeln (242 = 6113, P 26.A s. 39) stämmer. Kolumnerna förväntat beteende och testfall innehåller ändå fortfarande "… 214=1, inget 242 …" i alla tre raderna. KONTROLL_v54.md anger '"inget 242" kvar: 0'. Raderna gäller dessutom naturgas, som avgränsningen lägger i en senare etapp. Samma gäller frågan F-353. |
| S11-06 | FEL | V17-Z04D-KALLA-OPAK-SAKNAS (HÄRLEDD) | Det är en provrad med JSON-indata. Facit är Gridex eget: "Lagrad boolesk uppgift får inte skapa privat källtoken …". Citatet om Z23 i Z08 på P 26.A s. 67 belägger inget av detta. Nivån ska vara GRIDEX eller PROV. |
| S11-07 | OK med anmärkning (klass) | 52 KÄLLA- och 33 HÄRLEDD-rader i urvalet | Det vanligaste är Gridex-satser i äldre KÄLLA-rader. Det gäller bland annat "Bedöm syntaktiskt giltig extra uppgift …" (134 KÄLLA-rader i hela exporten), "Vid kodval i prov, skilj TGT från live" (50) och "Matcha BPI …" (42). Kvalitetssteget i omgång 11 rättade bara triagerade rader, men INTYG_v54.md säger att felklasserna är rättade "i hela materialet". Sakinnehållet stämmer i alla dessa rader. Andra anmärkningar: <ul><li>fragment av EIFS-paragrafer (EIFS-D-07-03-004, EIFS-D-11-11-005);</li><li>källdelar som efter delningen bara är en hänvisning (Z08-EU-SWITCH-BOUNDARY "Steg 1.13–1.19 och 2.1–2.12", V46-B06, P27-AP-A208);</li><li>provrader med nivån HÄRLEDD (V16-Z06F-TUPPEL-*);</li><li>sidhänvisningar som inte finns (V30-DGI-05: "P 26.A r4 s. 200–205").</li></ul> |

## 5. Motsägelser och rättelseposter (K-01–K-19)

Jag har prövat val och radtäckning för alla nitton K-poster.

**Följer den nyaste och mest specifika källan, utan motstridiga rader:** K-01, K-02, K-03, K-05, K-06, K-07, K-08, K-09, K-10, K-11, K-13, K-15, K-17 och K-18.

- K-01 följer det nyare och allmänna T 24.A r7 före det mer specifika P Bilaga 4. Det är avgjort genom beslut Svk4 och är godtagbart som BESLUT, men det är ingen tillämpning av principen "nyast och mest specifik".
- K-14 (T före CP-SVK) är rimligt motiverat. Frågan om företräde ligger kvar som lucka (T-21-LUCKA).

**Inte genomförda:**

| ID | Post | Fynd |
|---|---|---|
| S11-08 | K-16 (konkurs, fält 310) | Rättelseposten säger att P gäller: konkurs meddelas utan 310 (E34-BANKRUPTCY-NO-CODE-SVAR). V27-E-K01-SVAR (HÄRLEDD, från F-380 i omgång 11) säger: "Ett Z09E eller Z06E om avliden kund **eller konkurs** utan kundstatus (310) avvisas med negativt APERAK ERC 41 och A904 310". Gridex skulle då avvisa en Z06E om konkurs som nätet skickar enligt P. Raden är inte kopplad till K-16. |
| S11-09 | K-12 (mätmetod i Z13S) | Rättelseposten säger att normtexten i P 27.A §2.3 gäller och att Z03 inte används i Z13S vid energidelning (V48-U02, V48-B09-SVAR). FT-16 (HÄRLEDD) säger "Mottagen Z13S med Z03 godtas; ingen 42/217", och Z13S-F-217 (KÄLLA, giltig från 2027-04-01) säger "Z13S med Z03 eller Z04 godtas". Båda följer exemplet på s. 139 och saknar koppling till K-12. Citatet i Z13S-F-217 är statusraden för fält 215 och 217, inte en mening om Z13S. |
| S11-10 | K-19 (24 timmar mot tre dagar) | Bara en rad är kopplad (V46-SV-KALLSTATUS). TF-10 (HÄRLEDD, "senast tre kalenderdagar efter fullständig övertagandeanmälan") och V19-Z05L-K08 (KÄLLA, "Tre dagar efter Z03L …") saknar slutdatum och koppling, fast steg 1.17 (underrätta berörda parter, även den frånträdande) omfattas av 24-timmarskravet från 2026-12-31. GT7-02-SVAR har fel startdatum (S11-03). |

## 6. GRIDEX

- **2 av 40 rader är Ediel-regler i sak:**
  - Z03C-Z04C-K-NAD-Z03-O: NAD+IT har status O i Z03 och 209 har status R (P s. 17, 23 och Bilaga 4 s. 120–121). Grunden säger själv "Ej läst mot källan".
  - VS-1303: Handboken s. 92 säger "I de fall det finns en produktionsanläggning i samma anslutningspunkt, ska även denna avslutas och Z05LK sändas till befintligt elhandelsföretag".
- **7 rader är delvis Ediel-regler:**
  - V20-K-Z05C-TID (H s. 70, P s. 125);
  - E34-SEPARATE-LEGAL-RELATIONS (H s. 67);
  - VS-9105 och VS-4404 (Handbokens processkartor);
  - PR-11 (H s. 88 och 92–93);
  - T-22 (T bilaga A.3.7);
  - FW-01 (ämnesraden, T 24.A r7 s. 20).

  För T-22 och FW-01 följer det av policyn från omgång 9 att rader med uttryckligt designval är GRIDEX. Ediel-delen bör ändå finnas som egen KÄLLA-rad.
- De övriga 31 raderna är Gridex egna design-, prov- eller driftkrav.
- Anmärkningar: V35-ÖV-38 är en flikbeskrivning och bör vara INFO. UT-S01 gäller S01.

## 7. LUCKA

- **Svaret står i källan i 1 av 40 rader, och då delvis.** Svk33-LUCKA gäller UNOC:3 utan UNA. T 24.A r7 §4.1 s. 23 säger: "UNA segmentet ska alltid skickas" (R1). Att ett utbyte utan UNA bryter mot T och ger negativt CONTRL följer av §2.1. Bara ISO-tolkningen saknas.
- **I 13 av 40 rader anger raden själv att det som återstår är Gridex design, val eller internt beslut.** Exempel: V22-C-K09-LUCKA "är Gridex kontrollval", V27-E-K02-LUCKA "GRIDEX: byggmatris, digest och bindningspunkter", V30-DGI-K09-LUCKA, V24-Z09D-K10-LUCKA och V18-Z04L-K08-LUCKA.
  - I hela exporten nämner 84 av 303 LUCKA-rader Gridex i regeltexten. 46 av dem har inget annat öppet element.
  - LUCKLISTA.md definierar LUCKA som "svaret finns inte i underlaget efter riktad sökning". Dessa rader ska vara GRIDEX eller BESLUT och inte ge frågor.
- **2 rader gäller eSett/NBS**, som avgränsningen arkiverade: V43-PROD-R05 och V43-M-F-XML-TYPE.
- **24 rader är verkliga luckor.** Jag hittade inte svaret på angivna sidor eller i övriga källor. Det gäller bland annat överskott vid energidelning (SFS 2026:1522 13 kap. 11–12 §§ reglerar det inte, och Ei får föreskriva), A903 för fel mottagare (A903-listan 100–110 saknar sådan kod) och ETG-beslutet.

## 8. Avgränsningen och frågefilen

### Avgränsningen

- **Arkivet:** 0 av 50 rader i urvalet är något som DDQ eller DGI skickar eller tar emot och som saknar motsvarighet i bygget.
  - De 23 r3-raderna har syskon med r5-hänvisning i bygget, till exempel R-E30-204-006/-008, R-S02-208-003/-004 och R-E31-245-004–006.
  - Raderna om nätföretagets skyldigheter gäller E30, E72, AGT/TGT för nätägare och nätförluster. E72 skickas enligt U s. 27 från nätägaren till mätvärdesinsamlaren.
  - Gränsfall: V43-M-T-50001 och UT-A30 är provrader om gränsen 50 MW för L654Q. De arkiverades med skälen BRP och eSett, men K-03 står kvar i bygget.
- **Riktad kontroll:** 20 rader V34-PROFIL-*-DDQ (E31, F509 = DDQ, 23-DDQ-E31-T) är arkiverade med skälet "eSett/NBS". Resultatet är riktigt, eftersom E31 TIM inte skickas till leverantörer sedan 2017-08-01 (U s. 20, not 8), men skälet är fel. E74-rader för samma produkter står kvar i bygget, till exempel V34-KOMB-318 för L653Q.
- **Kvar i bygget fast samma klass arkiverats:**
  - 101 KÄLLA- och HÄRLEDD-rader citerar TGT-bladet "Testkund 40 - 65 - nätägare". Det är nätägarens prov, till exempel 4.1.1 och 4.3.3, medan nätägarens godkännandefall (R-PRODAT-X-064, GT-4.2.4) är arkiverade.
  - Rader om S01, S04, S06 och S08 står kvar, trots avgränsningen i omgång 3: R-UTILTS-X-193 (AGT UN8, S01 från eSett), V34-UTILTS, OBJ-F506-511, V34-KOMB-063 och V35-ÖV-50.
  - 49 E72-rader står kvar (48 INFO).
  - Naturgasraden i S11-05.
  - Nätföretagets processer i HÄRLEDD: R-ALLM-X-039 och R-ALLM-X-041.

### Frågefilen

**14 av 40 frågor uppfyller inte kraven.** De är inte obesvarade källfrågor, inte konkreta eller inte relevanta för DDQ/DGI:

- **Påståenden om Gridex design** ("Saknar stöd: … är Gridex …"): F-334, F-372, F-401, F-434, F-374, F-444, F-544, F-288, F-511 och F-281.
  - I hela filen nämner 89 av 280 frågor Gridex, och 86 av dem står i avsnitt 5.
  - 83 frågor börjar med "Saknar stöd".
- **Inte konkreta:** F-534 (påstående utan fråga), F-306 ("propositionen saknas") och F-562 ("Samma fråga som grupp 203", som hänvisar till en intern grupp och efterfrågar den ersatta U 25.A r4).
- **Utanför avgränsningen och dessutom härledbar:** F-353 gäller naturgas. 217 = Z02 följer av "timmätt" på P s. 39.

**Övriga anmärkningar:**
- Dubbletter: F-040, F-367 och F-368 (kod för "Giltigt tillstånd saknas"), samt F-210 och F-225 (startpunkten för tre vardagar).
- Redan besvarade i ämneskolumnen: F-498 (start lika med slut ger E50 enligt egen svarsdel) och F-509 (U 25.A-5 gäller från 2026-10-01 enligt s. 1 och 6).
- Vag: F-199.

**Bra frågor**, konkreta och riktade till rätt motpart: F-015, F-045, F-046, F-042, F-001, F-557 och rättelserna K-02, K-03, K-08, K-09 och K-18.

## 9. Rättelser som krävs före godkännande

1. **V24-TESTCELL-001 och -003 till -020:** sätt förväntat beteende och testfall till cellens eget värde per fält (TGT Bilaga 1). Gör samma kontroll för V23-TESTCELL-* och V25-CELL-*, där förväntat beteende bara är metadata.
2. **V30-DGI-12 och V30-DGI-09:** ta bort det som inte står på s. 100 och s. 94, eller sätt HÄRLEDD med motivering. Ta bort den motstridiga meningen i grunden.
3. **GT7-02-SVAR:** skriv "inom tre dagar" (H s. 70, EIFS "senast tredje dagen") och sätt giltig till 2026-12-30. Koppla raden till K-19.
4. **VE-03:** flytta "Knyt …", "Komplettera …" och "Lagra en avvikelse …" till VE-03-GRIDEX.
5. **P26-R4-10-GAS-HOUR-MONTH (alla tre raderna):** ta bort "inget 242" i förväntat beteende och testfall. Flytta raderna och F-353 till arkivet (naturgas). Rätta kontrollutfallet i KONTROLL_v54.md.
6. **V17-Z04D-KALLA-OPAK-SAKNAS:** sätt nivån PROV eller GRIDEX.
7. **K-16:** ta bort "eller konkurs" i V27-E-K01-SVAR, så att regeln gäller dödsfall, och koppla raden till K-16. Mottagen Z06E eller Z09E om konkurs utan 310 ska inte avvisas.
8. **K-12:** rätta FT-16 och Z13S-F-217 enligt V48-U02 och V48-B09-SVAR, eller ändra K-12. Koppla raderna till K-12 och byt citatet i Z13S-F-217.
9. **K-19:** sätt giltig till 2026-12-30 eller koppla K-19 för TF-10, V19-Z05L-K08 och andra rader med tredagarsregeln för Z04L/LK och Z05L. Skapa en motsvarande rad för 24 timmar från 2026-12-31.
10. **LUCKA:** de rader vars text anger att det som återstår är Gridex val (cirka 46–84 rader, bland annat de 13 i urvalet) ska bli GRIDEX eller BESLUT och tas bort ur lucklistan och frågefilen. Svk33-LUCKA ska få svarsdel ur T §4.1.
11. **Frågefilen:**
    - Ta bort de 89 Gridex-påståendena eller skriv om dem till frågor med mottagare.
    - Slå ihop dubbletterna F-040/F-367/F-368 och F-210/F-225.
    - Stäng F-498 och F-509.
    - Skriv om F-562 och F-534 så att de står på egen hand.
12. **GRIDEX:** gör Z03C-Z04C-K-NAD-Z03-O och VS-1303 till KÄLLA eller HÄRLEDD med citat. Dela de sju delvisa raderna, så att Ediel-delen blir en egen rad.
13. **Avgränsningen:**
    - Besluta om och genomför samma behandling för de 101 raderna från nätägarens TGT-blad som för de arkiverade nätägarproven.
    - Arkivera kvarvarande rader för S01, S04, S06 och S08 samt eSett-luckorna V43-PROD-R05 och V43-M-F-XML-TYPE.
    - Ändra skälet för de 20 raderna V34-PROFIL-*-DDQ till "E31 TIM skickas inte till leverantör (U s. 20 not 8)".
14. **INTYG_v54.md:** ta bort påståendet att felklasserna är "rättade i hela materialet" (se S11-07), eller genomför rättelsen också i fältmatriserna.
15. **Nytt stickprov:** efter rättelserna, minst 80 KÄLLA- och 50 HÄRLEDD-rader bland raderna som ändrats i omgång 11 och 12.

## 10. Bedömning per rad

Bedömningarna betyder:
- **OK:** stämmer.
- **OK-ANM:** stämmer i sak, men med anmärkning (avsnitt 4, S11-07).
- **FEL**, **DELVIS** (delvis Ediel-regel eller delvis besvarad), **NIVÅ** (ska vara GRIDEX), **AVGR** (utanför avgränsningen), **DUBBLETT**, **HÄRLEDBAR** och **VAG** (frågor).

Kommentaren till varje rad som inte är OK står i avsnitt 4–8.

### KÄLLA (200; de 90 första är ändrade i omgång 11)

- P27-E2SE7A-Z18V-311-MEDD (omg. 11): OK
- V28-TGT-1.1.1-233 (omg. 11): OK
- SF-24 (omg. 11): OK-ANM
- V25-CELL-003 (omg. 11): OK
- V30-DGI-K04 (omg. 11): OK
- R-UTILTS-X-023 (omg. 11): OK
- V28-TGT-4.1.1-233 (omg. 11): OK
- P-DE-044-08 (omg. 11): OK
- V47-REV-R03 (omg. 11): OK
- V28-TGT-1.1.1-210 (omg. 11): OK
- V28-TGT-4.1.1-234 (omg. 11): OK
- EIFS-D-07-03-004 (omg. 11): OK-ANM
- Z08-EU-SWITCH-BOUNDARY (omg. 11): OK-ANM
- V24-TESTCELL-010 (omg. 11): FEL
- V27-E-K02 (omg. 11): OK
- P27-PF-Z03LK-311 (omg. 11): OK-ANM
- P26-E2SE6A-Z09E-DÖD-311-MEDD (omg. 11): OK
- V31-BESLUT-10 (omg. 11): OK-ANM
- V28-TGT-1.1.1-220 (omg. 11): OK
- PF-Z15C-311 (omg. 11): OK-ANM
- P27-PF-Z15S-217 (omg. 11): OK-ANM
- Z06E-F-207 (omg. 11): OK
- V43-M-1MW-SCOPE (omg. 11): OK
- V46-I04 (omg. 11): OK
- P-DE-044-13 (omg. 11): OK
- V28-TGT-4.1.1-261 (omg. 11): OK-ANM
- UR-048 (omg. 11): OK-ANM
- V46-B06 (omg. 11): OK-ANM
- FT-17 (omg. 11): OK
- V24-TESTCELL-002 (omg. 11): OK
- Z04C-F-324 (omg. 11): OK-ANM
- V23-TESTCELL-047 (omg. 11): OK-ANM
- V26-TGTC-2-226 (omg. 11): OK-ANM
- P27-AP-A208 (omg. 11): OK-ANM
- V28-TGT-1.1.1-234 (omg. 11): OK
- V23-TESTCELL-041 (omg. 11): OK-ANM
- V23-TESTCELL-016 (omg. 11): OK
- U-S-071-06 (omg. 11): OK
- Z03C-F-323 (omg. 11): OK-ANM
- V22-C-K06 (omg. 11): OK
- V22-C-K04 (omg. 11): OK
- V28-TGT-4.1.1-214 (omg. 11): OK-ANM
- V15-U-E66-PAKETERINGSORSAK (omg. 11): OK
- P-34 (omg. 11): OK
- V23-TESTCELL-022 (omg. 11): OK-ANM
- V30-DGI-12 (omg. 11): FEL
- KRAV-7A3B75E (omg. 11): OK-ANM
- R-UTILTS-X-472 (omg. 11): OK
- V23-TESTCELL-003 (omg. 11): OK
- R-PRODAT-X-027 (omg. 11): OK
- R-Z01-X-002 (omg. 11): OK
- UTILTS-V33-B2-E51-båda (omg. 11): OK
- FK-U-F-066-1-11/ERR (omg. 11): OK
- P26-E2SE6A-Z02L-311-MEDD (omg. 11): OK
- R-UTILTS-X-468 (omg. 11): OK
- V24-TESTCELL-007 (omg. 11): FEL
- V46-B06-SVAR (omg. 11): OK
- V25-Z09FG-R03 (omg. 11): OK
- V19-K-Z05LK-260 (omg. 11): OK
- P26-E2SE6A-Z15C-311-MEDD (omg. 11): OK
- V30-DGI-09 (omg. 11): OK-ANM
- V34-AK-E31-E29 (omg. 11): OK-ANM
- V33-AF-ERR509-LUCKA (omg. 11): OK
- V33-AF-ERR509 (omg. 11): OK
- V24-TESTCELL-027 (omg. 11): OK-ANM
- V45-BATCH-R01-SVAR (omg. 11): OK
- V21-Z08-K03 (omg. 11): OK
- PF-Z08LK-311 (omg. 11): OK-ANM
- R-UTILTS-X-387 (omg. 11): OK
- V24-TESTCELL-012 (omg. 11): FEL
- V48-B09 (omg. 11): OK
- UTILTS-V33-B2-E49-båda (omg. 11): OK
- R-Z04D-161-001 (omg. 11): OK-ANM
- KRAV-ABD02E5 (omg. 11): OK
- V28-TGT-4.1.1-211 (omg. 11): OK
- Z09E-F-324 (omg. 11): OK-ANM
- SF-18 (omg. 11): OK
- TS-R124 (omg. 11): OK
- V28-TGT-1.1.1-259 (omg. 11): OK
- V25-CELL-021 (omg. 11): OK-ANM
- RS-03 (omg. 11): OK
- V24-TESTCELL-020 (omg. 11): FEL
- V23-TESTCELL-020 (omg. 11): OK-ANM
- VW-02 (omg. 11): OK
- P26-E2SE6A-Z09F-311-MEDD (omg. 11): OK
- U-05f (omg. 11): OK-ANM
- PF-Z09F-311 (omg. 11): OK-ANM
- Z06E-F-261 (omg. 11): OK-ANM
- Z04C-F-513 (omg. 11): OK-ANM
- Z09G-F-513 (omg. 11): OK-ANM
- PF-Z08H-217: OK
- UTILTS-G-SG5/SG8/SG11/QTY: OK-ANM
- FK-U-F-054-1-14/E31: OK-ANM
- FK-PF-Z04C-323: OK
- P27-E2SE7A-Z14N-219-SG8-N: OK
- FK-PF-Z05C-251: OK
- FK-P27-PF-Z15VH-251: OK
- P27-E2SE7A-Z09D-slut-235-SG8-N: OK
- FK-PF-Z05L-NAD-IT: OK-ANM
- FK-PF-Z13V-223: OK
- UTILTS-V36-SEG-r5-SG2/NAD-3035: OK
- SENERGI-R-ROLES: OK
- P27-PF-Z13S-215: OK-ANM
- P27-PF-Z03L-232: OK
- FK-P27-PF-Z06G-253: OK
- Z04L-LK-PROV-METHOD-Z02: OK-ANM
- P-F-117/Z05: OK
- R-PRODAT-X-096: OK
- P27-E2SE7A-Z04L-258-REG1: OK
- FK-P27-PF-Z04LK-213: OK
- PF-Z04L-513: OK
- FK-P27-PF-Z06E-306: OK
- R-E30-264-004: OK-ANM
- FK-PF-Z13VH-229: OK
- V48-SE-F-CONTRACT-CONTACT: OK
- P26-E2SE6A-Z14VH-242-SG8-1: OK
- FK-P27-PF-Z14V-326: OK
- P26-E2SE6A-Z04A-el-234-SG8-N: OK
- FK-PF-Z10M-219: OK
- U35-0292: OK-ANM
- P27-E2SE7A-Z13V-218-SG8-1: OK
- FK-P27-PF-Z04D-216: OK
- Z09B-F-223: OK
- FK-P27-PF-Z13VH-209: OK
- FK-PF-Z03L-506: OK
- P-DE-103-09: OK
- P-DE-084-11: OK
- P26-E2SE6A-Z01LK-326-SG8-N: OK
- REG17-01-125: OK-ANM
- P27-PF-Z06G-207: OK
- FK-P27-PF-Z14V-213: OK
- PF-Z15C-251: OK
- P27-PF-Z09F-208: OK
- P26-E2SE6A-Z14VH-229-SG8-N: OK
- PF-Z09F-210: OK
- UTILTS-V36-SEG-r5-SG5/SG8/SG11/QTY-C186/6411: OK
- P27-E2SE7A-Z06E-BILAT-215-SG8-1: OK
- U-F-063-1-08/E74: OK
- P27-E2SE7A-Z05LK-224-SG8-N: OK-ANM
- FK-P27-PF-Z05LK-316: OK
- AB-D06-BI: OK
- P26-E2SE6A-Z05C-226-SG8-1: OK-ANM
- P27-PF-Z09E-242: OK
- PF-Z06E-250: OK
- P27-E2SE7A-Z03L-209-SG8-1: OK
- P27-PF-Z02L-319: OK
- FK-PF-Z03L-325: OK
- P27-PF-Z04D-217: OK
- EIFS-D-11-11-005: OK-ANM
- PF-Z09B-326: OK
- P26-E2SE6A-Z06E-DÖD-225-SG8-1: OK
- P27-E2SE7A-Z18S-303-SG8-N: OK
- P27-E2SE7A-Z13S-313-MEDD: OK
- P27-E2SE7A-Z04-Z25-el-217-SG8-1: OK-ANM
- U-S-081-06: OK
- Z03LK-F-219: OK
- P-S-063-21: OK
- P27-PF-Z09D-251: OK
- P27-E2SE7A-Z06E-DÖD-253-SG8-N: OK-ANM
- P26-E2SE6A-Z03C-218-SG8-1: OK
- V33-AC-F531-E51: OK-ANM
- OBJ-S07-REASON: OK
- P26-E2SE6A-Z09B-205-MEDD: OK
- R-E31-226-004: OK
- FK-P27-PF-Z13VH-260: OK
- FK-P27-PF-Z08LK-210: OK
- R-UTILTS-X-193: OK-ANM
- FK-PF-Z14N-206: OK
- P27-E2SE7A-Z09D-slut-226-SG8-1: OK-ANM
- P27-PF-Z04A-321: OK
- PF-Z08LK-326: OK
- Z03C-F-209: OK-ANM
- UTILTS-E66-INJECTION: OK
- FK-PF-Z01LK-326: OK
- FK-PF-Z09B-227: OK
- P26-E2SE6A-Z04-Z25-el-307-SG8-1: OK
- P27-E2SE7A-Z04A-el-206-MEDD: OK
- PF-Z13VH-210: OK
- FK-PF-Z02L-213: OK
- P26-E2SE6A-Z03C-251-SG8-1: OK
- P26-E2SE6A-Z04L-207-MEDD: OK-ANM
- P27-E2SE7A-Z09F-301-MEDD: OK
- P27-E2SE7A-Z08H-312-MEDD: OK
- U-DE-075-40: OK
- PF-Z08H-327: OK
- PF-Z05C-202: OK
- FK-PF-Z01L-310: OK
- P26-E2SE6A-Z04A-el-323-REG2PLUS: OK
- P-F-092/Z13: OK
- U35-0352: OK-ANM
- PF-Z05C-227: OK
- UTILTS-V35-SEG-r5-SG5/SG8/SG11/QTY-C186/6063: OK
- R-PRODAT-X-039: OK
- U-F-051-1-11/S03: OK
- P-F-026/Z08: OK
- P26-E2SE6A-Z09D-start-222-SG8-N: OK
- P26-E2SE6A-Z03L-206-MEDD: OK
- P26-E2SE6A-Z08H-253-SG8-N: OK-ANM
- U-F-051-1-13/S02: OK
- OBJ-F202: OK

### HÄRLEDD (100; de 55 första är ändrade i omgång 11)

- V32-GRÄNS-07 (omg. 11): OK
- V28-KAT-01 (omg. 11): OK
- Z0102-G-aperak-sg4 (omg. 11): OK-ANM
- V48-PRO-Z14N (omg. 11): OK
- Z18S-F-323 (omg. 11): OK
- V48-SE-R-EU-METER-DATA-SVAR (omg. 11): OK
- R-ALLM-X-013 (omg. 11): OK-ANM
- V45-I02 (omg. 11): OK
- V20-Z05C-K09-SVAR (omg. 11): OK
- V47-REV-R05 (omg. 11): OK
- VE-04-SVAR2 (omg. 11): OK
- V48-B13 (omg. 11): OK
- V48-U03-SVAR (omg. 11): OK
- V35-ÖV-50 (omg. 11): OK-ANM
- V49-PRO-III2-03-SVAR (omg. 11): OK
- V45-D-R-OBJECT-EXIT-SVAR (omg. 11): OK
- V29-S19-K06-LUCKA (omg. 11): OK
- TF-03-SVAR (omg. 11): OK
- VW-13 (omg. 11): OK-ANM
- U-04-7A8286B (omg. 11): OK-ANM
- Z01Z02-Z02-APERAK (omg. 11): OK
- GU7-03 (omg. 11): OK-ANM
- TF-22 (omg. 11): OK
- Z04L-LK-PROV-STATUS-SOFTWARE-MSG-DUP (omg. 11): OK
- R-ALLM-X-041 (omg. 11): OK-ANM
- ACK-P-16 (omg. 11): OK-ANM
- V24-Z09D-K03-SVAR (omg. 11): OK
- P26-R4-E2SE6A-Z04D-F260-REG2PLUS (omg. 11): OK
- V21-Z08-K10-SVAR (omg. 11): OK-ANM
- V27-E-K06-LUCKA (omg. 11): OK
- Z03-START-NORMAL-TIME (omg. 11): OK-ANM
- VE-03 (omg. 11): FEL
- GT7-02-SVAR (omg. 11): FEL
- BG-04-SVAR (omg. 11): OK-ANM
- P27-E2SE7A-Z03C-250-SG8-1 (omg. 11): OK
- V34-UTILTS (omg. 11): OK-ANM
- V27-E-09 (omg. 11): OK
- V49-OBJ-F-H3 (omg. 11): OK
- Z1518-K-F327-WRONG (omg. 11): OK
- FT-11-SVAR (omg. 11): OK-ANM
- P26-R4-10-GAS-HOUR-MONTH-SVAR (omg. 11): FEL
- V37-DATE-SEP-SVAR (omg. 11): OK-ANM
- R-ALLM-X-039 (omg. 11): OK-ANM
- Z1518-K-F226-ORIGINAL-NOTFOUND-SVAR (omg. 11): OK
- GA7-02-SVAR (omg. 11): OK
- SF-19-SVAR (omg. 11): OK
- V23-Z03-K06-SVAR (omg. 11): OK
- V24-Z09D-K04 (omg. 11): OK
- Z0102-K-F223-CODE (omg. 11): OK
- P26-R4-E2SE6A-Z04D-F218-REG2PLUS (omg. 11): OK-ANM
- P26-R4-E2SE6A-Z10M-F225-REG2PLUS (omg. 11): OK
- V21-Z08-K01-SVAR (omg. 11): OK
- V46-B04 (omg. 11): OK-ANM
- U-04-785469D (omg. 11): OK
- P26-R4-E2SE6A-Z10M-F214-FÖRSTA (omg. 11): OK
- P27-E2SE7A-Z14V-Anläggning-SG8-N: OK
- P27-E2SE7A-Z14V-235-SG8-1: OK-ANM
- P26-E2SE6A-Z04LK-Anläggning-REG2PLUS: OK-ANM
- Z08-K-IT-233-MISMATCH: OK
- P26-R4-E2SE6A-Z06F-db3ec8b680f6: OK
- P26-R4-E2SE6A-Z06F-f1aa88ef22a1: OK-ANM
- Z04L-LK-PROV-ADR-MISSING-D: OK
- V34-KOMB-318: OK
- OBJ-F506-511: OK-ANM
- P26-R4-E2SE6A-Z06F-ddd16705a3c2: OK
- V16-Z06F-TUPPEL-L641Q-UTAN217-Z31: OK-ANM
- P26-R4-E2SE6A-Z06F-dd0f37324c17: OK
- V31-KOM-071: OK
- P26-E2SE6A-Z14VH-228-SG8-1: OK
- V34-KOMB-528: OK
- V30-DGI-05: OK-ANM
- Z04D-SWEDISH-2027-SELF-SHARING: OK
- P26-R4-E2SE6A-Z06G-1518d855e7e5: OK
- V16-EX-3338-140-Z15: OK
- V46-SE-R-CALENDAR-SCOPE: OK-ANM
- V16-Z06F-TUPPEL-L917-Z03-Z32: OK-ANM
- P26-R4-E2SE6A-Z06G-9095008e9dc8: OK
- R-PRODAT-X-002: OK-ANM
- Z05-K-211-ABSENT: OK
- P26-E2SE6A-Z14VH-Elanvändare-SG8-N: OK
- P26-R4-E2SE6A-Z06G-9ff82489a7e9: OK
- V34-KOMB-063: OK-ANM
- P26-E2SE6A-Z04L-320-REG1: OK-ANM
- Z03-PROD-OWN-CONTRACT: OK
- BD-09: OK
- T-23: OK-ANM
- P27-E2SE7A-Z04L-251-REG2PLUS: OK-ANM
- P26-R4-E2SE6A-Z06F-2c21d3eb64ed: OK
- Svk24: OK
- V28-UPPGIFT-34: OK-ANM
- KRAV-3FDDB5A: OK-ANM
- REV3-FLOW-03: OK
- P26-E2SE6A-Z14V-217-SG8-1: OK
- P26-R4-E2SE6A-Z06G-48bdbab48e94: OK
- V36-S-02: OK-ANM
- P26-R4-E2SE6A-Z06F-5f9bae5ba9b7: OK
- V17-Z04D-KALLA-OPAK-SAKNAS: FEL
- V34-KOMB-133: OK
- U-K-122-1-22: OK
- P26-R4-E2SE6A-Z06G-841907b85514: OK

### GRIDEX (40; de 25 första är ändrade i omgång 11)

- V22-C-30 (omg. 11): OK
- V24-Z09D-07 (omg. 11): OK
- Z03C-Z04C-K-NAD-Z03-O (omg. 11): FEL
- V21-Z08-R01 (omg. 11): OK
- V21-Z08-20 (omg. 11): OK
- UT-S01 (omg. 11): ANM
- V19-H-TIMER-06 (omg. 11): OK
- V23-Z03-20 (omg. 11): OK
- V24-Z09D-03 (omg. 11): OK
- P27-E2SE7A-Z03LK-250-SG8-N-GRIDEX (omg. 11): OK
- V28-UPPGIFT-36 (omg. 11): OK
- V20-K-Z05C-TID (omg. 11): DELVIS
- MC-08 (omg. 11): OK
- V28-UPPGIFT-33 (omg. 11): OK
- V19-Z05LK-23 (omg. 11): OK
- V43-I06 (omg. 11): OK
- V27-E-01 (omg. 11): OK
- V35-ÖV-38 (omg. 11): ANM
- V29-S19-R01 (omg. 11): OK
- V49-OBJ-F-L1-GRIDEX (omg. 11): OK
- R-ALLM-X-065 (omg. 11): OK
- E34-SEPARATE-LEGAL-RELATIONS (omg. 11): DELVIS
- V28-UPPGIFT-30 (omg. 11): OK
- V27-E-37 (omg. 11): OK
- R-APERAK-X-006 (omg. 11): OK
- V19-Z05LK-12: OK
- P-42: OK
- V47-REV-F01: OK
- PK41: OK
- KRAV-13DB3C8: OK
- VS-1303: FEL
- V36-S02-KOMB-048: OK
- VS-9105: DELVIS
- PR-11: DELVIS
- P26-R4-Z10M-E2SE6A-242254-NEJ-NEJ-NEJ: OK
- VS-4404: DELVIS
- T-22: DELVIS
- FW-01: DELVIS
- V17-K-Z10M-AGARE: OK
- SYS-19: OK

### LUCKA (40)

- R-E73-X-001: OK
- Svk33-LUCKA: DELVIS
- V48-AV-R02: OK
- Z04A-P27-INJECTION: OK
- V19-Z05L-K01-LUCKA: NIVÅ
- T-21-LUCKA: OK
- FW-08-LUCKA: OK
- ES-24-LUCKA: OK
- V32-S-01-LUCKA: OK
- V22-C-K09-LUCKA: NIVÅ
- V24-Z09D-K10-LUCKA: NIVÅ
- FT-07-LUCKA: OK
- U-DE-113-18: OK
- V30-DGI-K09-LUCKA: NIVÅ
- V20-Z05C-K01-LUCKA: NIVÅ
- V48-B06-LUCKA: OK
- RW-08-LUCKA: OK
- V24-Z09D-K06-LUCKA: NIVÅ
- V37-DATE-ETG-LUCKA: OK
- TK-05-LUCKA: OK
- V43-PROD-F04-LUCKA: OK
- FT-17-LUCKA: OK
- V34-AK-S03-F513-LUCKA: NIVÅ
- V18-Z04L-K08-LUCKA: NIVÅ
- RS-03-LUCKA: NIVÅ
- V23-Z03-K08-LUCKA: NIVÅ
- V48-AV-R03: OK
- TF-24-LUCKA: OK
- SENERGI-R-VERSION-OPEN: OK
- V43-PROD-R05: AVGR
- V13-O05-LUCKA: NIVÅ
- R-Z09F-X-001-LUCKA: OK
- Z03L-LK-K-Z04-ON-WRONG-Z03-LUCKA: NIVÅ
- V27-E-K02-LUCKA: NIVÅ
- KRAV-7E88640-LUCKA: OK
- GS7-03-LUCKA: OK
- V43-M-F-XML-TYPE: AVGR
- V48-SE-R-EU-METER-DATA: OK
- V36-WIRE-K06: OK
- Z1518-K-F226-A209: OK

### UTANFÖR i arkivet (50)

- V49-OBJ-P3-P2 (Sveriges rapportmall till EU och Ei:s rapportering): OK
- R-E30-204-002 (Ersatt UTILTS-anvisning 25.A r3): OK
- V49-OBJ-G5-P2 (Sveriges rapportmall till EU och Ei:s rapportering): OK
- E-05-06 (Nätföretagets egna skyldigheter): OK
- V43-M-T-50001 (Svenska kraftnäts BRP-avtal eller reglerobjektsavtal): OK
- T7-ECP-SUBJECT (eSett/NBS och balansavräkning): OK
- V34-WIRE-K04 (eSett/NBS och balansavräkning): OK
- V49-OBJ-P4-P3 (Sveriges rapportmall till EU och Ei:s rapportering): OK
- UTILTS-V34-SEG-r3-SG5/DTM-C507/2379 (Ersatt UTILTS-anvisning 25.A r3): OK
- R-PRODAT-X-064 (Nätföretagets egna skyldigheter): OK
- UTILTS-SEG-r3-SG5/SG8/SEQ-1229 (Ersatt UTILTS-anvisning 25.A r3): OK
- V43-I04 (Ersatt UTILTS-anvisning 25.A r3): OK
- UTILTS-V35-SEG-r3-SG5/MEA-C174/6411 (Ersatt UTILTS-anvisning 25.A r3): OK
- V49-U01 (Sveriges rapportmall till EU och Ei:s rapportering): OK
- V49-OBJ-A-P1 (Sveriges rapportmall till EU och Ei:s rapportering): OK
- V49-OBJ-O-P2 (Sveriges rapportmall till EU och Ei:s rapportering): OK
- UTILTS-SEG-r3-SG5/SG7/CCI-C240/7037 (Ersatt UTILTS-anvisning 25.A r3): OK
- R-E31-313-002 (Ersatt UTILTS-anvisning 25.A r3): OK
- V49-SE-R-ELLEVIO (Nätföretagets egna skyldigheter): OK
- UTILTS-V35-SEG-r3-UNB-S003/0010 (Ersatt UTILTS-anvisning 25.A r3): OK
- R-E30-260b-001 (Ersatt UTILTS-anvisning 25.A r3): OK
- UTILTS-V35-SEG-r3-SG5/SG8/SG10/CUX-C504/6347 (Ersatt UTILTS-anvisning 25.A r3): OK
- UTILTS-V35-SEG-r3-SG5/SG8/SG10/CUX-C504/6343 (Ersatt UTILTS-anvisning 25.A r3): OK
- U-F-056-1-06/E30 (Nätföretagets egna skyldigheter): OK
- R-S02-208-001 (Ersatt UTILTS-anvisning 25.A r3): OK
- R-E30-260c-003 (Ersatt UTILTS-anvisning 25.A r3): OK
- R-E30-502-002 (Ersatt UTILTS-anvisning 25.A r3): OK
- V34-AC-produkt-U915 (eSett/NBS och balansavräkning): OK
- R-S01-516-001 (Ersatt UTILTS-anvisning 25.A r3): OK
- UTILTS-V36-SEG-r3-SG5/SG7/CCI-C240/1131 (Ersatt UTILTS-anvisning 25.A r3): OK
- U35-0091 (Nätföretagets egna skyldigheter): OK
- UTILTS-SEG-r3-SG5/DTM-C507/2380 (Ersatt UTILTS-anvisning 25.A r3): OK
- VS-3101 (BRP (balansansvarig part)): OK
- UTILTS-V34-SEG-r3-SG5/PIA-C212[2]/7140 (Ersatt UTILTS-anvisning 25.A r3): OK
- U-F-059-2-05/E30 (Nätföretagets egna skyldigheter): OK
- R-UTILTS-X-084 (Nätföretagets egna skyldigheter): OK
- U-F-057-1-04/E30 (Nätföretagets egna skyldigheter): OK
- U-F-062-1-08/E72 (Nätföretagets egna skyldigheter): OK
- UT-A30 (eSett/NBS och balansavräkning): OK
- V49-OBJ-J1-P4 (Sveriges rapportmall till EU och Ei:s rapportering): OK
- UTILTS-V35-SEG-r3-SG5/NAD-C082 (Ersatt UTILTS-anvisning 25.A r3): OK
- UTILTS-V34-SEG-r3-MKS-C332/3496 (Ersatt UTILTS-anvisning 25.A r3): OK
- R-E30-524-004 (Ersatt UTILTS-anvisning 25.A r3): OK
- GT-4.2.4 (Nätföretagets egna skyldigheter): OK
- V49-OBJ-P8-P5 (Sveriges rapportmall till EU och Ei:s rapportering): OK
- U35-0087 (Nätföretagets egna skyldigheter): OK
- V49-OBJ-B4-P3 (Sveriges rapportmall till EU och Ei:s rapportering): OK
- UTILTS-E30-DATA (Nätföretagets egna skyldigheter): OK
- UTILTS-V34-SEG-r3-SG5/SG8/SG11/SG12/CCI-C240/7037 (Ersatt UTILTS-anvisning 25.A r3): OK
- R-E31-245-001 (Ersatt UTILTS-anvisning 25.A r3): OK

### Frågefilen (40)

- F-040 L-Ei1 (Energimarknadsinspektionen): OK
- F-334 (Delvis styrkta regler): FEL
- F-372 (Delvis styrkta regler): FEL
- F-576 K-18 (Ediel (rättelse)): OK
- F-401 (Delvis styrkta regler): FEL
- F-434 (Delvis styrkta regler): FEL
- F-315 (Delvis styrkta regler): OK
- F-015 (Svenska kraftnät (Ediel)): OK
- F-478 (Delvis styrkta regler): OK
- F-367 (Delvis styrkta regler): DUBBLETT
- F-045 (Svenska kraftnät (Ediel)): OK
- F-498 (Delvis styrkta regler): HÄRLEDBAR
- F-534 (Delvis styrkta regler): FEL
- F-374 (Delvis styrkta regler): FEL
- F-210 (Delvis styrkta regler): OK
- F-444 (Delvis styrkta regler): FEL
- F-544 (Delvis styrkta regler): FEL
- F-368 (Delvis styrkta regler): DUBBLETT
- F-441 (Delvis styrkta regler): OK
- F-288 (Delvis styrkta regler): FEL
- F-225 (Delvis styrkta regler): DUBBLETT
- F-046 (Energimarknadsinspektionen): OK
- F-333 (Delvis styrkta regler): OK
- F-199 (Dokument som saknas): VAG
- F-406 (Delvis styrkta regler): OK
- F-567 K-09 (Ediel (rättelse)): OK
- F-001 L-Svk1 (Svenska kraftnät (Ediel)): OK
- F-511 (Delvis styrkta regler): FEL
- F-306 (Delvis styrkta regler): FEL
- F-269 (Delvis styrkta regler): OK
- F-332 (Delvis styrkta regler): ANM
- F-553 K-03 (Ediel (rättelse)): OK
- F-552 K-02 (Ediel (rättelse)): OK
- F-281 (Delvis styrkta regler): FEL
- F-353 (Delvis styrkta regler): FEL
- F-566 K-08 (Ediel (rättelse)): OK
- F-042 (Energimarknadsinspektionen): OK
- F-509 (Delvis styrkta regler): HÄRLEDBAR
- F-562 L-V54-01 (Svenska kraftnät (Ediel)): FEL
- F-557 L-V54-21 (Ägaren): OK
