# Slutgranskning – regelmatris v54, omgång 12

Granskare: oberoende slutgranskare. Jag har inte gjort någon av ändringarna i v54. Den här filen är det enda jag har skrivit.

- Granskad commit: `5e778c97` ("Ediel build matrix v54 round 12: apply full rechecks, 67 questions").
- `regler_v54.jsonl.gz`: SHA-256 börjar med `a1972eaf2ea40d93` (samma som i KONTROLL_v54.md).
- `Ediel_regelmatris_Gridex_OPS_v54.xlsx`: SHA-256 börjar med `658525f043e1780a`.
- `Ediel_regelmatris_Gridex_OPS_v54_arkiv.xlsx`: SHA-256 börjar med `0586b01beb548b4c`.
- `FRAGOR_ATT_BESVARA_v54.md`: SHA-256 börjar med `74da9ee9d9cbc25d`.
- Datum: 2026-12-06.

## 1. Utlåtande

**GODKÄND MED RÄTTELSER.**

Felandelarna ligger under gränserna. Rättelserna i avsnitt 10 är få och avgränsade och kan göras utan ett nytt fullständigt stickprov; det räcker att den som rättar visar att de listade raderna och frågorna är ändrade.

Skälen till utlåtandet:

1. **KÄLLA:** 2 FEL av 200 granskade rader (1,0 %, 95 % KI 0,3–3,6 %). Båda felen finns bland de 35 rader utanför testcellerna som ändrades i omgång 12. Bland de 100 rader som ändrades i omgång 11 eller 12 är felandelen 2,0 % (KI 0,6–7,0 %). Bland de 100 övriga raderna fanns 0 fel (KI 0–3,7 %).
   - Viktat efter stratumens storlek är felandelen under 0,1 %. Den övre gränsen styrs av stratumet med oförändrade rader och blir cirka 3,7 %.
   - Med 200 rader kan den övre gränsen hamna under 2 % bara om stickprovet har 0 fel. Jag bedömer därför gränsen på punktskattningen och redovisar intervallen.
2. **HÄRLEDD:** 0 FEL av 100 (0 %, KI 0–3,7 %). Bland de 50 rader som ändrades i omgång 11 eller 12 fanns 0 fel (KI 0–7,1 %).
3. **Rättelselistan från omgång 11:** punkt 1–11, 14 och 15 är genomförda och stämmer när jag kontrollerar dem. Punkt 12 är inte genomförd och punkt 13 bara delvis. Båda redovisas öppet i KONTROLL_v54.md och INTYG_v54.md.
4. **Ett nytt systematiskt fel:** regeln om 24 timmar för Z04L (K-19) står i sju KÄLLA- och HÄRLEDD-rader utan giltighetsdatum, och i fem andra rader med 2027-01-01 i stället för 2026-12-31 (S12-02). Kontrollen "K-19" i KONTROLL_v54.md täcker bara tredagarsregeln.
5. **Frågefilen** är kraftigt förbättrad. 64 av 67 frågor är konkreta, obesvarade i källorna och relevanta för DDQ, DGI eller Gridex som Ediel-ombud. Tre frågor ska slås ihop eller skrivas om (avsnitt 9).

Detta håller:
- Alla 113 testceller har cellens eget värde. Jag kontrollerade dem maskinellt mot TGT-bilagan, cell för cell.
- Inga LUCKA-rader har svaret i källan (0 av 30).
- Inga rader i arkivet är felaktigt utflyttade (0 av 40).
- Varje LUCKA-rad pekar på exakt en fråga, och frågornas radlistor stämmer med exporten.
- K-12 och K-16 är genomförda utan motstridiga rader.

## 2. Underlag och metod

**Underlag:**
- `regler_v54.jsonl.gz` (50 572 poster) och `regler_v54_utanfor.jsonl.gz` (3 188 poster).
- `fragor_att_besvara_v54.csv`, `FRAGOR_ATT_BESVARA_v54.md` och `FRAGOR_KORT_v54.md` (67 frågor; kort och lång version har samma nummer).
- `KONTROLL_v54.md`, `LUCKLISTA.md`, `INTYG_v54.md`, `luckor_v54.csv` och `kontroll/SLUTGRANSKNING_v54_omg11.md`.
- Exporterna efter omgång 10 och 11 ur git (commit `92edf5c8` och `95c57769`). De avgör vilka rader som ändrats i omgång 11 och 12.

**Ändrad rad:** en rad räknas som ändrad i en omgång om regel, säkerhet, förväntat beteende, testfall eller citat skiljer sig från föregående omgångs export, eller om raden är ny. Med den definitionen ändrades 390 KÄLLA-rader i omgång 11 eller 12, och 158 av dem i omgång 12. Av de 158 är 113 testceller.

**Källor:** Raderna lästes mot textextrakt av originalen med en sida per PDF-sida:
- P 26.A r4 och P 27.A r1.
- U 25.A-5 (svensk och engelsk).
- T 24.A r7 och r6.
- Elmarknadshandboken 26B och EIFS 2025:1, 2024:2 och 2025:4.
- TGT 6.0.6, AGT PRODAT och AGT UTILTS.
- AI 14.A.3, APERAK 05.B.5 och CP-SVK.
- SFS 2026:1281, 2026:1282 och 2026:1522, ellagen (1997:857), EU 2026/855 och EU 2023/1162.
- Ei:s webbsidor "Föreskrifter el" och "Energidelning – frågor och svar", och Elmarknadsutvecklings nyhet "Tekniskt leverantörsbyte på 24 h" (2026-09-04), som sparade kopior.

Uppgifter i PRODAT 26-A, Tidsserieprodukter 2026-09-28 och TGT PRODAT Bilaga 1 4-0-5 lästes som celltext. Testcellerna kontrollerades direkt mot Excel-filen, som öppnades skrivskyddad. Inget skrevs i källorna.

**Urval:** seed 20261207 (för de 35 raderna utanför testcellerna 202612071). Urvalet drogs per stratum.

| Nivå | Antal rader | Stratum |
|---|---|---|
| KÄLLA | 200 | 15 testceller och 35 andra rader ändrade i omgång 12; 50 ändrade i omgång 11; 100 övriga |
| HÄRLEDD | 100 | 30 ändrade i omgång 12; 20 ändrade i omgång 11; 50 övriga |
| GRIDEX | 40 | 20 ändrade i omgång 12; 20 övriga |
| LUCKA | 30 | slumpvis av 110 |
| UTANFÖR i arkivet | 40 | 15 från omgång 12; 25 från omgång 11 |
| Frågor | 67 | alla |

Av KÄLLA-urvalet är alltså 100 rader ändrade i omgång 11 eller 12, vilket är mer än de 80 som krävs.

**Bedömning per rad.** Jag använde samma felklass som slutgranskningen av omgång 11:
- **FEL:** regeln eller det förväntade beteendet påstår något som inte står i källan, säger emot källan, saknar ett villkor som källan anger, eller har en kärna som är Gridex egen regel.
- **OK med anmärkning (OK-ANM):** sakinnehållet stämmer, men regeltexten är bara en rubrik, citatet eller sidan täcker inte allt, en Gridex-sats som inte bär regeln står kvar, nivån borde vara HÄRLEDD (sammanläsning), eller metadata är fel.
- **GRIDEX:** jag prövade om regeln i själva verket står i en Ediel-källa.
- **LUCKA:** jag prövade om svaret står i källan, om raden är en verklig lucka och om den ligger inom avgränsningen.
- **UTANFÖR:** jag prövade om raden är något som DDQ eller DGI skickar eller tar emot.
- **Frågor:** jag prövade om frågan är konkret och fristående, obesvarad i källorna och relevant för DDQ, DGI eller Gridex som Ediel-ombud. Gridex är inte BRP.

Konfidensintervallen är Wilson-intervall på 95 %.

## 3. Felandel per nivå

| Nivå | n | FEL | Felandel (95 % KI) | OK med anmärkning | Bedömning |
|---|---|---|---|---|---|
| KÄLLA totalt | 200 | 2 | 1,0 % (0,3–3,6) | 48 (24 %) | Under 2 % |
| – ändrade i omgång 12 | 50 | 2 | 4,0 % (1,1–13,5) | 8 | – |
| –– varav testceller | 15 | 0 | 0 % (0–20,4); hela populationen 0 av 113 (0–3,3) | 0 | – |
| –– varav övriga | 35 | 2 | 5,7 % (1,6–18,6) | 8 | Rättelse (S12-01, S12-02) |
| – ändrade i omgång 11 | 50 | 0 | 0 % (0–7,1) | 27 | – |
| – övriga | 100 | 0 | 0 % (0–3,7) | 13 | – |
| – viktat efter stratum | – | – | under 0,1 % (övre gräns cirka 3,7) | – | – |
| HÄRLEDD totalt | 100 | 0 | 0 % (0–3,7) | 18 (18 %) | Under 3 % |
| – ändrade i omgång 12 | 30 | 0 | 0 % (0–11,4) | 5 | – |
| – ändrade i omgång 11 | 20 | 0 | 0 % (0–16,1) | 7 | – |
| – övriga | 50 | 0 | 0 % (0–7,1) | 6 | – |
| GRIDEX: regeln står helt i en Ediel-källa | 40 | 0 | 0 % (0–8,8) | Delvis Ediel-regel: 3 (7,5 %); ingen byggregel: 5 | OK |
| LUCKA: svaret står i källan | 30 | 0 | 0 % (0–11,4) | Gridex-sats kvar: 3 | OK |
| LUCKA: utanför avgränsningen | 30 | 1 | 3,3 % (0,6–16,7) | – | Rättelse |
| UTANFÖR: DDQ eller DGI felaktigt utflyttad | 40 | 0 | 0 % (0–8,8) | 2 gränsfall | OK |
| Frågor som inte uppfyller kraven | 67 | 3 | 4,5 % (1,5–12,4) | 8 | Rättelse |

## 4. Fynd: KÄLLA och HÄRLEDD

| ID | Klass | Rad eller rader | Fynd och belägg |
|---|---|---|---|
| S12-01 | FEL | V48-U05-LUCKA (KÄLLA, ny i omgång 12 genom luckgenomgången) | Regeln är "En elanvändare som sysselsätter fler än 250 personer och har antingen en årsomsättning över 50 miljoner euro eller en balansomslutning över 43 miljoner euro får inte delta i energidelning." Ei:s sida "Energidelning – frågor och svar" fortsätter direkt efter den citerade meningen: "Förbudet gäller bara om den sammanlagda installerade kapaciteten hos de produktions- och energilagringsanläggningar som används för energidelningen överstiger 6 megawatt." Regeln saknar alltså villkoret om 6 MW och blir ett ovillkorligt förbud. Syskonraden V48-SE-R-SIZE-EI (HÄRLEDD) har hela regeln. V48-U05 (KÄLLA) är bara ett fragment ("Antalsvillkoret tillsammans med ett av de ekonomiska villkoren; …"). |
| S12-02 | FEL (systematiskt) | Z08-EU-SWITCH-BOUNDARY-LUCKA (KÄLLA, ny i omgång 12) och sex andra rader, se nedan | Regeln är "Z04L ska skickas inom 24 timmar från mottagen Z03L om leverantörsbytet godkänns". Raden saknar giltighetsdatum, fast nyheten inleder samma stycke med "Från och med årsskiftet, 1 januari 2027". Utan datum gäller regeln från i dag, vilket säger emot tredagarsregeln. Den regeln har giltig till 2026-12-30, till exempel i Z04L-Z04LK-CONFIRM-3D och GT7-02-SVAR. Samma brist finns i: <ul><li>Z03-SWITCH-2027-24H (HÄRLEDD, ny regeltext i omgång 12);</li><li>V46-B01 och V46-JWG-R01 (HÄRLEDD);</li><li>Z03-EU-MAPPING-SCOPE (HÄRLEDD);</li><li>Z04L-SWEDISH-24H-2027-01-01 och V46-SE-R-24-SCOPE-SVAR (KÄLLA).</li></ul> Startdatumet är dessutom olika i raderna som har ett datum: <ul><li>BD-03-SVAR, E23 och Svk38 har giltig från 2026-12-31. E23 och Svk38 säger ändå "Från 2027-01-01" i regeltexten.</li><li>BD-03, BD-03-LUCKA, TF-08-SVAR, P-05-SVAR och Z05-2027-SWEDISH-24H har 2027-01-01. TF-08-SVAR säger "från 2026-12-31" i regeltexten.</li></ul> Rättelseposten K-19 och beslutet i omgång 12 anger 2026-12-31 (EU 2026/855 art. 12). Branschnyheten anger 2027-01-01, och den skillnaden är riktigt ställd som fråga F-018. KONTROLL_v54.md anger 0 för "K-19: rader utan koppling / 'tre vardagar' för Z04L / giltig från 2027 utan slut". Den kontrollen omfattar inte raderna för 24 timmar. |
| S12-03 | OK med anmärkning (klass) | 27 av 50 KÄLLA-rader från omgång 11 i urvalet | Regeltexten är en rubrik, till exempel: <ul><li>"Attributet finns." (V49-OBJ-F-D);</li><li>"Omedelbart och utan onödigt dröjsmål." (V49-PRO-III3-02);</li><li>"Kvartskravet och S19 vid energidelning." (V48-B09);</li><li>"Sändning senast hävningsdagen." (V21-Z08-K05).</li></ul> Regeln står bara i citatet. I hela exporten har 147 KÄLLA- och 30 HÄRLEDD-delar från delningen i omgång 11 en regeltext på under 70 tecken och inte omskrivna i omgång 12. Omläsningen i omgång 12 rättade samma klass ("Regeln är en rubrik") i de rader där den valde RÄTTA, men inte konsekvent. Sakinnehållet stämmer i alla rader jag läste. |
| S12-04 | OK med anmärkning | FK-U-F-055-1-04/E31, /E66, /S07, FK-U-F-055-1-05/E31, /E66, /S07, FK-U-F-063-1-07/E73, /E74, FK-U-F-063-1-08/E73, /E74, FK-U-F-067-1-03/ERR (fält 260b och 260c) | Exportens regeltext är bara början av byggregeln: "… 1131=SVK, 3055=260. 239 anger ett område." Byggregeln och kvalificeraren (LOC+232 respektive LOC+233) står i kolumnerna, så raderna är inte fel. Omgång 12 skrev ändå om samma text i FK-U-F-066-1-22/ERR med motiveringen att "239 hör till 260a". De övriga elva raderna fick inte samma behandling. |
| S12-05 | OK med anmärkning | GT7-07 (KÄLLA) | Meningen "Alla tidsangivelser i PRODAT anges i normaltid" står på P 26.A s. 45, inte på de angivna sidorna 17 och 131. |
| S12-06 | OK med anmärkning | TF-10 och V19-Z05L-K08 (HÄRLEDD) | Tredagarsregeln gäller till och med 2026-12-30 enligt regeltexten, men fältet `giltig_till` är tomt. KONTROLL_v54.md säger att raderna "gäller till och med 2026-12-30". Det stämmer bara för texten, inte för fältet. |
| S12-07 | OK med anmärkning | 147 rader i exporten | ID som slutar på `-LUCKA` har en annan nivå: 103 GRIDEX, 29 HÄRLEDD, 8 BESLUT och 7 KÄLLA. Ett exempel är GT7-05-LUCKA (KÄLLA). Enligt `regler_v54_meta.json` är ett sådant ID "LUCKA-delen av en delad rad". Beskrivningen i meta-filen behöver säga att ID behålls när nivån ändras. |
| S12-08 | OK med anmärkning (avgränsning) | 46 naturgasrader | Bland annat 27 GRIDEX-rader för Z10M med E2SE6B (P26-R4-Z10M-E2SE6B-…), 16 INFO-rader för E2SE6B, Z04AZ25-K-F217-Z03-GAS (KÄLLA) och gasdelen av P26-R4-E2SE6A-Z04D-F218-REG2PLUS står kvar i bygget. Avgränsningen lägger naturgas i en senare etapp. Sakinnehållet stämmer (P 26.A s. 59: "På naturgasmarknaden är det enbart kod Z03"). |
| S12-09 | OK med anmärkning (avgränsning) | AGG-E31-TIM-LOSSES, UTILTS-V36-G-UNB, UTILTS-P-E73-23-DEC-E66-T (HÄRLEDD) | Raderna gäller nätföretagets nätförlustberäkning, S08 och rollen DEC. Det är samma klass som punkt 13 i föregående rättelselista. |

I övrigt stämde alla rader jag läste:
- K-16: V27-E-K01-SVAR och E34-BANKRUPTCY-NO-CODE-SVAR. Inga rader avvisar en konkurs för att fält 310 saknas.
- K-12: FT-16, Z13S-F-217, P27-E2SE7A-Z13S-217-SG8-N och ENERGI-QUARTER. Ingen KÄLLA-, HÄRLEDD- eller PROV-rad godtar Z03 i Z13S.
- Kombinationstabellen för Z06 på P 26.A s. 71 och statuskolumnerna i §2.2 för de rader jag stämde av.

Några rader har kvar Gridex-satser i förväntat beteende, till exempel "Ett extrasänt X eller falskt D …" och "Bedöm syntaktiskt giltiga fält enligt T §7.5 …". Det är samma klass som S11-07, och INTYG_v54.md redovisar den nu riktigt.

## 5. Uppföljning av avsnitt 9 i slutgranskningen av omgång 11

| Punkt | Status | Kontroll |
|---|---|---|
| 1. Testceller | Genomförd | Alla 113 testceller (V23-TESTCELL, V24-TESTCELL och V25-CELL) har cellens eget värde och rätt fältrad. Jag kontrollerade dem maskinellt mot Excel-filen TGT PRODAT Bilaga 1 4-0-5, med 0 avvikelser. Regeltexten i V24-TESTCELL har kvar "Provdatum i mall: 10:e i nästa månad …". Den meningen beskriver provmallen och är inte fel. |
| 2. V30-DGI-12 och V30-DGI-09 | Genomförd | V30-DGI-12 är HÄRLEDD och utan tillägget. V30-DGI-09 återger P 27.A s. 94 ordagrant. |
| 3. GT7-02-SVAR | Genomförd | Raden säger "inom tre dagar", har giltig till 2026-12-30 och hänvisar till BD-03-SVAR. |
| 4. VE-03 | Genomförd | Satserna står på VE-03-GRIDEX. |
| 5. Naturgas och 242 | Genomförd | Tre rader och F-353 finns i arkivet. Texten "inget 242" ger 0 träffar i jsonl, csv och dokumenten. Se ändå S12-08. |
| 6. V17-Z04D-KALLA-OPAK-SAKNAS | Genomförd | PROV. |
| 7. K-16 | Genomförd | Se avsnitt 4. |
| 8. K-12 | Genomförd | Se avsnitt 4. V48-U02 har kvar formuleringen "Förslag till byggregel: …" (anmärkning). |
| 9. K-19 | Delvis | Tredagarssidan är genomförd, men se S12-06. Raderna för 24 timmar saknar datum eller har olika datum (S12-02). |
| 10. LUCKA | Genomförd | 114 rader är GRIDEX och 110 LUCKA återstår. Svk33-SVAR finns. 5 LUCKA-rader har kvar en bisats om Gridex design, men huvudfrågan är en verklig lucka. |
| 11. Frågefilen | Genomförd | 0 frågor innehåller Gridex-påståenden eller börjar med "Saknar stöd". F-040, F-367 och F-368 är sammanslagna i F-017, och F-210 och F-225 i F-040. F-498, F-509, F-534 och F-562 är borttagna. Se avsnitt 9 för nya dubbletter. |
| 12. GRIDEX som är Ediel-regler | Inte genomförd | Z03C-Z04C-K-NAD-Z03-O och VS-1303 är fortfarande GRIDEX. KONTROLL_v54.md och INTYG_v54.md säger det öppet. |
| 13. Avgränsningen | Delvis | Naturgasraderna och 30 LUCKA-rader är arkiverade, bland dem V43-PROD-R05 och V43-M-F-XML-TYPE (eSett). Tre delar återstår: de 101 raderna från nätägarens TGT-blad, S01/S04/S06/S08-raderna (till exempel UT-S06 i mitt urval) och skälet för V34-PROFIL-*-DDQ. |
| 14. INTYG | Genomförd | Påståendet är borttaget, och det som inte är rättat redovisas. |
| 15. Nytt stickprov | Genomförd | `kontroll/STICKPROV_omg12.tsv` har fyra urval. Mitt eget stickprov ovan omfattar 100 ändrade KÄLLA-rader och 50 ändrade HÄRLEDD-rader. |

## 6. GRIDEX

- **0 av 40 rader är helt Ediel-regler.** Nivån GRIDEX håller.
- **3 rader är delvis Ediel-regler:**
  - T-26: "CONTRL kvitterar EDIFACT-syntax …" står i T s. 12.
  - SF-09: T §7.5 om extra data. Raden har nivån GRIDEX enligt policyn från omgång 9 för uttryckliga designval.
  - VS-2102: processkartan PK21 2.1.2. Raden gäller dessutom nätets process.
- **V18-Z04L-K10-GRIDEX** ("En komplett sändbar Z04L innehåller egna nationella R-fält, särskilt 242 och 254") upprepar Ediel-delen, som redan står i V18-Z04L-K10 (HÄRLEDD). Det är godtagbart som provkrav, men raden är överflödig.
- **GRIDEX-rader utan krav.** Luckgenomgången i omgång 12 gjorde 114 LUCKA-rader till GRIDEX. I 60 av dem är regeltexten fortfarande ett påstående om luckan, inte ett Gridex-krav. Jag räknade dem maskinellt efter formuleringar som "är Gridex", "saknar källa", "anges inte" och "finns inte i underlaget". Exempel:
  - "UNB/NAD-kontroller utöver 311 anges inte." (V29-S19-K10-LUCKA);
  - "Om 20A behöll meningarna i kapitel 7 kan inte avgöras. 19B och 20A finns inte i underlaget." (V45-D-R-LINEAGE-TIM);
  - "Göteborg Energis fem arbetsdagar, HEM:s tio arbetsdagar och Ei:s bedömning saknar källa." (FS-10-LUCKA).

  I urvalet gäller det 5 av 20 rader från omgång 12. Raderna bygger inget och borde vara INFO, eller skrivas om till det krav Gridex faktiskt ställer. Det är en kvalitetsbrist, inte ett sakfel.

## 7. LUCKA

- **Svaret står inte i källan i någon av de 30 raderna.** Jag sökte särskilt efter följande:
  - helg i 24-timmarsregeln: nyheten har bara exemplet tisdag–onsdag;
  - A509 med BY: kodlistan i U s. 116 saknar BY;
  - startpunkten för tre vardagar: EIFS 1 kap. 4 § anger ingen;
  - kod för "Giltigt tillstånd saknas": P s. 76 har bara B71–B76.

  Alla fyra är verkliga luckor.
- **1 rad ligger utanför avgränsningen.** V45-D-R-BUILD-LIMIT ("Räkna en gång in kvalificerade uttag i det ordinarie andelstalet …") gäller nätföretagets beräkning av andelstal (SFS 2026:1522 10 kap. 24 §), inte DDQ.
- **3 rader har kvar Gridex-satser i regeltexten:** R-Z06F-X-012-LUCKA, R-E73-X-001 och V47-E-R-GROUP-EQUAL. V48-AV-R12 har ingen regeltext, bara en beskrivning av vad som saknas.
- I hela exporten nämner 5 av 110 LUCKA-rader Gridex. Det är en tydlig förbättring från 84 av 303 i omgång 11.

## 8. Arkivet (UTANFÖR)

- **0 av 40 rader är något som DDQ eller DGI skickar eller tar emot och som saknar motsvarighet i bygget.**
  - Raderna ur r3 har syskon med r5-hänvisning.
  - EIFS-D-11-14-003 och EIFS-D-11-16-003 gäller nätföretagets meddelanden till Svenska kraftnät (EIFS 11 kap. 14 och 16 §§).
  - KRAV-CE29482-LUCKA gäller U108Q, som är en produkt för balansansvarig.
- **2 gränsfall:**
  - V49-B06-LUCKA: nätföretagets information till den berättigade parten, som kan vara DGI.
  - UTILTS-K-METEREVENT-LUCKA: om LI bevaras vid nätets mätarhändelse påverkar mottagarens matchning.

  Skälen är försvarbara, men frågorna berör mottagaren.

## 9. Frågefilen (alla 67 frågor)

**64 frågor uppfyller kraven.** De är konkreta, obesvarade i källorna, riktade till rätt mottagare och relevanta för DDQ, DGI eller Gridex som Ediel-ombud. Frågan F-044 (är ett ombud med fullmakt en berättigad part i rollen DGI) är särskilt viktig för Gridex som ombud.

**3 frågor uppfyller inte kraven:**
- **F-027 (dubblett):** frågan gäller byte av mätmetod inom ett E66-meddelande och flera UNH i ett kuvert. Det täcks redan av F-006 b ("olika mätmetoder blandas i samma meddelande") och F-004 a ("UTILTS med flera UNH"). U s. 42 säger dessutom att ett byte av mätmetod kräver två meddelanden. Det som återstår är koden, och den frågas i F-006.
- **F-037 (dubblett av F-055):** båda frågar om 30 + 20 MW ska summeras för L654Q och om gränsen är 50 MW eller mer än 50 MW.
- **F-047 (inte konkret):** "Vilka steg (ST-01–ST-06) och vilket utfall (M/K) gäller för box 4.3.6 i processkartan PK43?" ST-01–ST-06 och M/K är matrisens egna beteckningar, och PK43 finns inte i underlaget. Mottagaren kan inte förstå frågan utan matrisen.

**Anmärkningar:**
- F-024 och F-025 samlar orelaterade delfrågor. F-024 gäller både Ediel-avtal för DGI och rättelse av Z09F. F-025 har fyra delfrågor om Z04L, Z04, Z14 och Z15. De är lättare att besvara om de delas.
- F-016 och F-018 (båda om 24 timmar) och F-012 och F-031 (LI och tillstånds-id över versionsskiftet) ligger nära varandra. De kan stå kvar, men bör hänvisa till varandra.
- F-035 (avtalsnummer) har låg relevans för bygget.
- F-036 (A255 när BGM 1004 saknas) belyses delvis av TGT 6.0.6 s. 47. Där behandlas BGM/1004 som saknas som syntaxfel med negativt CONTRL, men tillsammans med ett annat syntaxfel. Frågan kan stå kvar, men den delen bör anges under "Det som källan redan säger".
- 15 frågor saknar LUCKA-rader. Det är rimligt för de 12 rättelseposterna, men F-002, F-003 och F-018 har ingen rad i bygget som visar vad svaret påverkar.

## 10. Rättelser som krävs (GODKÄND MED RÄTTELSER)

1. **V48-U05-LUCKA:** lägg till villkoret "förbudet gäller bara om den sammanlagda installerade kapaciteten hos de produktions- och energilagringsanläggningar som används för energidelningen överstiger 6 megawatt", eller ta bort raden och hänvisa till V48-SE-R-SIZE-EI. Skriv om eller ta bort fragmentet V48-U05 (S12-01).
2. **Regeln om 24 timmar (K-19):**
   - Sätt giltig från i Z08-EU-SWITCH-BOUNDARY-LUCKA, Z03-SWITCH-2027-24H, V46-B01, V46-JWG-R01, Z03-EU-MAPPING-SCOPE, Z04L-SWEDISH-24H-2027-01-01 och V46-SE-R-24-SCOPE-SVAR.
   - Använd ett och samma startdatum enligt K-19 (2026-12-31) i BD-03, BD-03-LUCKA, TF-08-SVAR, P-05-SVAR, Z05-2027-SWEDISH-24H, E23 och Svk38, så att fältet och regeltexten stämmer. Låt skillnaden mot branschnyheten (2027-01-01) stå kvar som fråga F-018.
   - Sätt giltig till 2026-12-30 i TF-10 och V19-Z05L-K08.
   - Utvidga kontrollen "K-19" i KONTROLL_v54.md till raderna för 24 timmar (S12-02, S12-06).
3. **Frågefilen:**
   - Slå ihop F-037 med F-055.
   - Ta bort F-027, eller slå ihop den med F-004 och F-006.
   - Skriv om F-047 så att den står på egen hand (namnge processkartan och boxen med Handbokens egna ord), eller ta bort den om PK43 inte finns i underlaget.
   - Uppdatera kortversionen och csv-filen i samma steg.
4. **V45-D-R-BUILD-LIMIT:** flytta raden till arkivet (andelstal beräknas av nätföretaget) och pröva om F-067 då ska stå kvar.
5. **Punkt 12 i föregående rättelselista:**
   - Z03C-Z04C-K-NAD-Z03-O ska bli KÄLLA eller HÄRLEDD (P s. 17 och 23 och Bilaga 4).
   - VS-1303 ska bli KÄLLA (H s. 92). Det kräver inget ägarbeslut.
   - De sju delvisa GRIDEX-raderna kan vänta.
6. **Den mekaniska delen av punkt 13:**
   - Arkivera kvarvarande rader för S01, S04, S06 och S08 (bland annat UT-S06, R-UTILTS-X-193 och UTILTS-V36-G-UNB) och de naturgasrader som räknas upp i S12-08.
   - Ändra skälet för V34-PROFIL-*-DDQ.
   - Behandlingen av de 101 raderna från nätägarens TGT-blad kräver beslut. Den kan stå som öppen post i INTYG_v54.md.

**Rekommendationer** (hindrar inte godkännandet):
- Skriv om rubrikraderna från delningen i omgång 11 (S12-03) till byggbara regler.
- Gör de 60 GRIDEX-raderna utan krav till INFO, eller skriv om dem (avsnitt 6).
- Rätta sidan i GT7-07 (S12-05).
- Förtydliga ID-suffixet `-LUCKA` i meta-filen (S12-07).
- Rätta regeltexten "239 anger ett område" i de elva raderna för 260b och 260c (S12-04).
- Ta bort "Förslag till byggregel" i V48-U02.

## 11. Bedömning per rad

Bedömningarna betyder:
- **OK:** stämmer.
- **OK-ANM:** stämmer i sak, men med anmärkning (avsnitt 4).
- **FEL:** se avsnitt 4 och 9.
- **DELVIS:** GRIDEX-rad som delvis är en Ediel-regel.
- **ANM:** för GRIDEX, LUCKA och frågor, se avsnitt 6, 7 och 9. "(INFO)" betyder att raden inte bär något krav.
- **AVGR:** utanför avgränsningen.
- **GRÄNSFALL:** arkiverad rad som berör mottagaren.

### KÄLLA (200; 50 ändrade i omgång 12, 50 ändrade i omgång 11, 100 övriga)

- V23-TESTCELL-023 (omg. 12): OK
- V23-TESTCELL-010 (omg. 12): OK
- V23-TESTCELL-021 (omg. 12): OK
- V23-TESTCELL-020 (omg. 12): OK
- V24-TESTCELL-012 (omg. 12): OK
- V24-TESTCELL-007 (omg. 12): OK
- V24-TESTCELL-004 (omg. 12): OK
- V23-TESTCELL-005 (omg. 12): OK
- V23-TESTCELL-004 (omg. 12): OK
- V24-TESTCELL-009 (omg. 12): OK
- V23-TESTCELL-042 (omg. 12): OK
- V23-TESTCELL-035 (omg. 12): OK
- V25-CELL-008 (omg. 12): OK
- V23-TESTCELL-016 (omg. 12): OK
- V23-TESTCELL-037 (omg. 12): OK
- GT7-05-LUCKA (omg. 12): OK-ANM
- Z04L-Z04LK-CONFIRM-3D (omg. 12): OK-ANM
- V30-DGI-09 (omg. 12): OK
- V46-SE-R-TIMELINE (omg. 12): OK
- ES-24 (omg. 12): OK-ANM
- V24-Z09D-12 (omg. 12): OK
- V30-DGI-K01-SVAR (omg. 12): OK
- V48-AV-R06 (omg. 12): OK
- Z0102-R-CORRELATE (omg. 12): OK
- V47-REV-R03-LUCKA (omg. 12): OK-ANM
- R-PRODAT-X-009 (omg. 12): OK
- VT-24 (omg. 12): OK
- R-UTILTS-X-014 (omg. 12): OK
- V48-U05-LUCKA (omg. 12): FEL
- FK-U-F-066-1-22/ERR (omg. 12): OK
- UTILTS-V33-B2-E97-r5 (omg. 12): OK
- V43-PROD-F04 (omg. 12): OK-ANM
- R-ALLM-X-046 (omg. 12): OK
- KRAV-0BB795F (omg. 12): OK-ANM
- V47-REQ-R16 (omg. 12): OK
- V45-BATCH-R01-SVAR (omg. 12): OK
- KRAV-E389334 (omg. 12): OK
- V34-REGEL-07 (omg. 12): OK
- Z04L-LK-GRAY (omg. 12): OK
- V29-S19-K10 (omg. 12): OK
- E34-FUTURE-SUPPLIER-AND-PERIOD-SVAR (omg. 12): OK-ANM
- GS7-03 (omg. 12): OK
- GT7-07 (omg. 12): OK-ANM
- Svk30 (omg. 12): OK
- V29-S19-K02 (omg. 12): OK
- V26-Z09B-K02 (omg. 12): OK
- Z08-EU-SWITCH-BOUNDARY-LUCKA (omg. 12): FEL
- V28-UPPGIFT-09 (omg. 12): OK
- V23-Z03-06 (omg. 12): OK
- V27-E-K06-SVAR (omg. 12): OK
- V26-Z09B-K09 (omg. 11): OK
- V48-B09 (omg. 11): OK-ANM
- BD-01 (omg. 11): OK-ANM
- Z1314-K-GAS (omg. 11): OK
- V49-OBJ-F-D (omg. 11): OK-ANM
- V20-Z05C-K07 (omg. 11): OK-ANM
- V46-B06 (omg. 11): OK-ANM
- Z08-K-DUP-MSG (omg. 11): OK
- Z04L-SWEDISH-24H-2027-01-01 (omg. 11): OK-ANM
- V37-F530A-U3_EN (omg. 11): OK-ANM
- V21-Z08-K03 (omg. 11): OK
- V45-BATCH-R01 (omg. 11): OK-ANM
- FK-U-F-067-1-03/ERR (omg. 11): OK-ANM
- R-ALLM-X-026 (omg. 11): OK-ANM
- FT-07 (omg. 11): OK-ANM
- V49-PRO-III3-02 (omg. 11): OK-ANM
- Z05-2027-EU-24H (omg. 11): OK-ANM
- Z18V-F-Elanvändare (omg. 11): OK-ANM
- V48-B06 (omg. 11): OK-ANM
- V45-D-R-OBJECT-EXIT (omg. 11): OK
- VW-12 (omg. 11): OK-ANM
- V26-Z09B-K04 (omg. 11): OK
- Z05-SWITCH-PRODUCTION (omg. 11): OK
- V43-REQ-R10 (omg. 11): OK
- V43-S02-R16 (omg. 11): OK-ANM
- R-Z04LK-X-002 (omg. 11): OK-ANM
- AGG-2027-LEGAL (omg. 11): OK
- V15-U-E66-PAKETERINGSORSAK (omg. 11): OK-ANM
- V26-LEVERANS-15 (omg. 11): OK-ANM
- Z03L-LK-K-Z04-ON-WRONG-Z03 (omg. 11): OK
- V20-Z05C-K08 (omg. 11): OK
- V34-AK-S03-E29 (omg. 11): OK-ANM
- P27-E2SE7A-Z03LK-250-SG8-1 (omg. 11): OK-ANM
- FT-17-SVAR (omg. 11): OK-ANM
- FK-U-F-066-1-16/ERR (omg. 11): OK
- V30-DGI-K11 (omg. 11): OK
- SF-24 (omg. 11): OK-ANM
- V31-AC-E41 (omg. 11): OK
- V28-UPPGIFT-K06-SVAR (omg. 11): OK
- RW-08 (omg. 11): OK
- V29-S19-K03 (omg. 11): OK
- V34-AK-S03-F513 (omg. 11): OK
- V46-I04 (omg. 11): OK
- V18-K-Z04LK-260 (omg. 11): OK
- Z09B-ACTOR-ASSIGNMENT (omg. 11): OK
- PRODAT-15346F0 (omg. 11): OK
- UT-S06 (omg. 11): OK-ANM
- V45-D-F-PT (omg. 11): OK
- FS-10 (omg. 11): OK-ANM
- V21-Z08-K05 (omg. 11): OK-ANM
- P26-E2SE6A-Z02LK-322-SG8-N: OK-ANM
- R-UTILTS-X-157: OK
- FK-PF-Z03L-202: OK
- FK-PF-Z03LK-242: OK
- P27-PF-Z04C-311: OK-ANM
- U35-0068: OK
- P26-E2SE6A-Z13V-212-SG8-N: OK-ANM
- FK-PF-Z03-Z25-216: OK
- P27-E2SE7A-Z04C-231-SG8-1: OK
- FK-P27-PF-Z04A-250: OK-ANM
- P27-E2SE7A-Z04-Z25-el-215-SG8-1: OK
- P27-PF-Z03LK-306: OK
- PF-Z03-Z25-222: OK
- FK-PF-Z10M-254: OK
- UTILTS-V34-SEG-r5-SG5/STS-C601/3055: OK
- P26-E2SE6A-Z04LK-323-REG1: OK
- UTILTS-V35-SEG-r5-UNH-S009: OK
- P27-E2SE7A-Z14S-319-SG8-N: OK
- P27-E2SE7A-Z14N-225-SG8-1: OK
- FK-PF-Z05LK-315: OK-ANM
- PF-Z09D-216: OK
- FK-P27-PF-Z03C-234: OK-ANM
- P27-PF-Z08H-234: OK
- P27-PF-Z09D-327: OK
- FK-PF-Z13VH-320: OK
- FK-PF-Z05L-322: OK
- PF-Z03C-262: OK
- P27-E2SE7A-Z09F-224-SG8-1: OK
- FK-P27-PF-Z04LK-260: OK
- PF-Z04D-211: OK
- P27-PF-Z09E-228: OK
- P26-E2SE6A-Z14N-317-SG8-1: OK
- FK-PF-Z03L-249: OK
- P27-PF-Z01L-327: OK
- FK-PF-Z09G-235: OK
- P-DE-062-12: OK
- Z14VH-F-321: OK
- P27-E2SE7A-Z14N-310-SG8-N: OK
- P26-E2SE6A-Z02L-306-SG8-1: OK
- P27-E2SE7A-Z08LK-214-SG8-1: OK
- Z04AZ25-K-F217-Z03-GAS: OK-ANM
- P26-E2SE6A-Z05L-214-SG8-1: OK
- P27-PF-Z14V-222: OK
- P27-E2SE7A-Z15C-219-SG8-N: OK
- PF-Z05L-318: OK
- P26-E2SE6A-Z08H-223-SG8-N: OK-ANM
- FK-P27-PF-Z02L-212: OK
- P27-PF-Z04LK-249: OK
- P26-E2SE6A-Z02L-253-SG8-1: OK
- PF-Z08H-222: OK
- Z01L-F-205: OK-ANM
- P26-E2SE6A-Z09E-DÖD-251-SG8-1: OK
- V46-SV-F202-F223: OK
- P26-E2SE6A-Z18V-206-MEDD-ED: OK
- R-S01-223-002: OK
- PF-Z06F-253: OK
- R-UTILTS-X-159: OK
- FK-PF-Z06E-219: OK
- P27-PF-Z09G-214: OK
- P26-E2SE6A-Z13V-508-SG8-N: OK
- P27-E2SE7A-Z02LK-Elanvändare-SG8-1: OK
- P27-E2SE7A-Z18V-317-SG8-N: OK
- PF-Z03C-210: OK
- FK-P27-PF-Z05C-302: OK
- PF-Z06E-506: OK
- U-DE-118-11: OK
- FK-P27-PF-Z03LK-210: OK
- Z04C-F-323: OK-ANM
- P26-E2SE6A-Z05-Z25-el-506-SG8-1: OK
- FK-PF-Z10M-226: OK-ANM
- FK-P27-PF-Z03LK-259: OK
- P27-PF-Z05L-219: OK
- FK-PF-Z02L-323: OK
- P-F-077/Z01: OK
- P27-PF-Z18S-301: OK
- P26-E2SE6A-Z03C-222-SG8-1: OK
- P27-E2SE7A-Z13S-258-SG8-N: OK
- PF-Z15V-250: OK
- P27-E2SE7A-Z09B-308-SG8-1: OK
- Z03L-F-326: OK
- P-F-107/Z06: OK
- P27-E2SE7A-Z04-Z25-el-323-SG8-1: OK
- P26-E2SE6A-Z14V-324-SG8-1-ED: OK
- PF-Z09B-306: OK
- P27-E2SE7A-Z05C-313-MEDD: OK
- PF-Z03L-215: OK
- PF-Z06E-226: OK
- Z09F-F-Elanvändare: OK
- P26-E2SE6A-Z14V-312-MEDD: OK
- PF-Z04L-233: OK-ANM
- Z03-HORIZON-PRODAT-14MONTHS: OK-ANM
- FK-PF-Z08H-320: OK
- PF-Z03C-250: OK
- P26-E2SE6A-Z13VH-210-SG8-N: OK
- P27-PF-Z06E-301: OK
- FK-P27-PF-Z04LK-211: OK
- P27-E2SE7A-Z04-Z25-el-323-REG2PLUS: OK
- P-F-038/Z05: OK
- FK-CONTRL-UNB-0031: OK
- P27-PF-Z04C-250: OK

### HÄRLEDD (100; 30 ändrade i omgång 12, 20 ändrade i omgång 11, 50 övriga)

- GW7-05 (omg. 12): OK
- TF-10 (omg. 12): OK-ANM
- R-ALLM-X-013 (omg. 12): OK
- FE-04 (omg. 12): OK
- V48-B10 (omg. 12): OK
- V36-KÄLLSKILLNAD-02-SVAR (omg. 12): OK
- V13-O05 (omg. 12): OK
- RT-14 (omg. 12): OK
- R-Z04LK-X-002-SVAR (omg. 12): OK
- VS-4306-SVAR (omg. 12): OK
- KRAV-7A3B75E (omg. 12): OK
- FT-16 (omg. 12): OK
- V48-B13 (omg. 12): OK
- VW-06 (omg. 12): OK-ANM
- V19-Z05L-K01 (omg. 12): OK
- VE-02-SVAR (omg. 12): OK
- R-Z13S-217-001 (omg. 12): OK-ANM
- ENERGI-QUARTER (omg. 12): OK
- V46-I03-SVAR (omg. 12): OK
- V31-BESLUT-10 (omg. 12): OK
- RU-12 (omg. 12): OK-ANM
- PR-04 (omg. 12): OK
- V48-SE-F-SHARE (omg. 12): OK
- P27-E2SE7A-Z13S-217-SG8-N (omg. 12): OK
- R-Z04LK-223-001 (omg. 12): OK
- RS-06 (omg. 12): OK-ANM
- V31-KOM-077-SVAR (omg. 12): OK
- PR-03 (omg. 12): OK
- R-Z06F-X-003 (omg. 12): OK
- FK-U-F-067-1-11/ERR-SVAR (omg. 12): OK
- Svk33-SVAR2 (omg. 11): OK
- V22-C-24-SVAR (omg. 11): OK
- Z15S-F-323 (omg. 11): OK
- FP-04-SVAR (omg. 11): OK
- FK-PF-Z18V-324 (omg. 11): OK-ANM
- GA7-04 (omg. 11): OK-ANM
- P26-R4-E2SE6A-Z04D-F218-REG2PLUS (omg. 11): OK-ANM
- T-39-SVAR (omg. 11): OK
- WD-06 (omg. 11): OK-ANM
- KRAV-2014149 (omg. 11): OK-ANM
- V27-E-K04-SVAR (omg. 11): OK
- Z09D-WD-CORRECTION (omg. 11): OK
- KRAV-7A3B75E-SVAR (omg. 11): OK-ANM
- V25-Z09FG-K01 (omg. 11): OK-ANM
- FW-05-SVAR (omg. 11): OK
- Z18S-F-323 (omg. 11): OK
- V22-C-K10-SVAR (omg. 11): OK
- V46-EU-R51 (omg. 11): OK
- VW-15-SVAR (omg. 11): OK
- V44-F516 (omg. 11): OK
- P26-R4-E2SE6A-Z06G-acdf1ce4204d: OK
- V34-KOMB-552: OK
- V29-AGT-E3: OK
- V46-EU-R37: OK
- PV-002: OK
- P26-R4-E2SE6A-Z06G-3f12fb8afa70: OK
- V34-KOMB-259: OK
- U-05e: OK
- P26-E2SE6A-Z04LK-Anläggning-REG2PLUS: OK-ANM
- P26-E2SE6A-Z04LK-319-REG2PLUS: OK-ANM
- P26-E2SE6A-Z05LK-235-SG8-1: OK
- Z03L-LK-K-F217-EL-NOT-Z01: OK
- P26-R4-E2SE6A-Z06G-cb8ec852439d: OK
- V34-KOMB-487: OK
- P26-R4-E2SE6A-Z06G-65eedf8c4742: OK
- KRAV-CC208D2: OK
- P26-R4-E2SE6A-Z06G-e1a3d75d30d4: OK
- P26-R4-E2SE6A-Z06G-f4a2ce4afd5f: OK
- P26-E2SE6A-Z14V-506-SG8-N: OK
- V34-KOMB-561: OK
- Z15VH-F-Anläggning: OK
- V33-BESLUT-12: OK
- P26-E2SE6A-Z09D-start-210-SG8-N: OK
- P26-R4-E2SE6A-Z06G-421b7f6306c7: OK
- FK-PF-Z18V-319: OK
- P27-E2SE7A-Z09G-227-SG8-1: OK-ANM
- V33-BESLUT-09: OK
- P26-R4-E2SE6A-Z06G-85c99ddaf1d5: OK
- R-PRODAT-217-001: OK
- V16-Z06G-TUPPEL-L641Q-Z03-Z31: OK
- P26-E2SE6A-Z04C-260-REG2PLUS: OK
- REG2-Z10-258: OK
- P26-R4-E2SE6A-Z06F-b42f07c794c8: OK
- P27-E2SE7A-Z04LK-302-REG1: OK
- Z01Z02-NO-ANSWER: OK
- FK-P27-PF-Z03LK-319: OK
- UTILTS-V36-G-UNB: OK-ANM (AVGR)
- P27-E2SE7A-Z14VH-236-SG8-1: OK
- KRAV-537E1FA: OK
- AGG-E74-ERR-ACK: OK
- Z1518-R-REF-Z18: OK
- AGG-E31-TIM-LOSSES: OK-ANM (AVGR)
- UTILTS-P-E73-23-DEC-E66-T: OK-ANM (AVGR)
- P26-R4-E2SE6A-Z06F-41802a4f93d9: OK
- P26-R4-E2SE6A-Z06F-742795481a37: OK
- P26-E2SE6A-Z06E-DÖD-224-REG2PLUS: OK
- P26-R4-E2SE6A-Z06G-8038b6b016e2: OK
- P26-R4-E2SE6A-Z06F-b635c1aa0263: OK
- P26-R4-E2SE6A-Z06G-8ef1f6a6ccce: OK
- P27-E2SE7A-Z14V-325-SG8-N: OK

### GRIDEX (40; 20 ändrade i omgång 12)

- BG-04-LUCKA (omg. 12): OK
- V45-D-R-LINEAGE-TIM (omg. 12): ANM (INFO)
- Z0102-R-CORRELATE-GRIDEX (omg. 12): OK
- VE-04-LUCKA (omg. 12): OK
- V30-DGI-K11-LUCKA (omg. 12): OK
- V19-Z05L-K04-LUCKA (omg. 12): OK
- V25-Z09FG-K10-LUCKA (omg. 12): OK
- V18-Z04L-K09-LUCKA (omg. 12): OK
- V18-Z04L-K05-LUCKA (omg. 12): ANM (INFO)
- V30-DGI-K09-LUCKA (omg. 12): OK
- UT-S03-LUCKA (omg. 12): OK
- V18-Z04L-K10-GRIDEX (omg. 12): ANM
- E-01-03 (omg. 12): OK
- V49-OBJ-F-I3-LUCKA (omg. 12): ANM (INFO)
- V29-S19-K10-LUCKA (omg. 12): ANM (INFO)
- V22-C-K09-LUCKA (omg. 12): OK
- V29-S19-K02-LUCKA (omg. 12): OK
- V23-Z03-K08-LUCKA (omg. 12): OK
- P-29-LUCKA (omg. 12): OK
- V29-S19-K03-LUCKA (omg. 12): ANM (INFO)
- ES-29: OK
- V19-Z05LK-12: OK
- KRAV-4B94F8F: OK
- KRAV-925A2C8: OK
- R-PRODAT-X-004: OK
- ES-31: OK
- P26-R4-Z10M-E2SE6A-242254-OKÄNT-OKÄNT-JA: OK
- V35-WIRE-K06: OK
- V33-WIRE-K06: OK
- VS-9104: ANM (AVGR)
- V19-H-TIMER-02: OK
- T-26: DELVIS
- V27-E-01: OK
- VS-2102: DELVIS
- SF-09: DELVIS
- KRAV-6CA4FD8: OK
- P26-R4-Z10M-E2SE6B-242254-JA-OKÄNT-OKÄNT: OK
- KRAV-728AA88: OK
- V21-Z08-R08: OK
- V29-S19-27: OK

### LUCKA (30)

- AP-UTILTS-A509: OK
- V47-E-R-GROUP-EQUAL: ANM
- V46-I02: OK
- Z04A-FUTURE-ACTOR: OK
- R-Z06F-X-012-LUCKA: ANM
- KRAV-7E88640-LUCKA: OK
- WD-17: OK
- Svk9: OK
- V48-AV-R12: ANM
- V48-AV-F04-LUCKA: OK
- GS7-03-LUCKA: OK
- GT7-02: OK
- Z09F-G-K-UNDO-F-PAST: OK
- R-UTILTS-X-014-LUCKA: OK
- E-10-06-LUCKA: OK
- BD-01-LUCKA: OK
- V45-D-R-BUILD-LIMIT: AVGR
- ES-27-LUCKA: OK
- R-Z09D-X-001-LUCKA: OK
- Z04A-P27-ACK: OK
- V43-REQ-R10-LUCKA: OK
- ES-24-LUCKA: OK
- V47-I02-LUCKA: OK
- R-E73-X-001: ANM
- V48-U08: OK
- V15-U-E66-SUFFIX: OK
- V48-SE-R-DELEGATION: OK
- WD-07: OK
- V48-SE-R-EU-METER-DATA: OK
- UTILTS-OPEN-NODATA: OK

### UTANFÖR i arkivet (40; 15 från omgång 12, 25 från omgång 11)

- V49-B06-LUCKA (omg. 12) (Gäller nätföretagets information till berättigad part (rappo…): GRÄNSFALL
- V43-PROD-R05 (omg. 12) (Gäller eSett/NBS och avräkningsrapportering som avgränsninge…): OK
- P26-R4-10-GAS-HOUR-MONTH-SVAR (omg. 12) (Naturgas (E2SE6B): avgränsningen lägger gas i en senare etap…): OK
- V43-PROD-F04-LUCKA (omg. 12) (Gäller eSett/NBS och avräkningsrapportering som avgränsninge…): OK
- V43-REQ-R20 (omg. 12) (S04 från eSett; avgränsningen arkiverar S04.): OK
- VT-25-LUCKA (omg. 12) (Gäller nätföretagets rapporteringsfrister enligt upphävda EI…): OK
- V43-PROD-F03 (omg. 12) (Gäller eSett/NBS och avräkningsrapportering som avgränsninge…): OK
- V43-M-EXACT-UNCLASSIFIED (omg. 12) (Gäller eSett/NBS och avräkningsrapportering som avgränsninge…): OK
- AVR-S01-S05-ACK-LUCKA (omg. 12) (Gäller eSett/NBS och avräkningsrapportering som avgränsninge…): OK
- V43-REQ-R19 (omg. 12) (Gäller eSett/NBS och avräkningsrapportering som avgränsninge…): OK
- V43-S02-R16-LUCKA (omg. 12) (Gäller nätföretagets skyldighet att rapportera saknade månad…): OK
- V43-B10 (omg. 12) (Gäller eSett/NBS och avräkningsrapportering som avgränsninge…): OK
- UTILTS-V35-CHK-E97-LUCKA (omg. 12) (Gäller S01/S05 (aggregat till BRP och eSett); avgränsningen…): OK
- KRAV-CE29482-LUCKA (omg. 12) (U108Q är ”Bindande plan produktion per CA o BR” (Tidsseriepr…): OK
- UTILTS-K-METEREVENT-LUCKA (omg. 12) (Kvar är vad nätföretaget behåller (mätarnummer, LI) vid egen…): GRÄNSFALL
- V49-OBJ-N1-P5 (omg. 11) (Sveriges rapportmall till EU och Ei:s rapportering): OK
- V49-OBJ-A-P2 (omg. 11) (Sveriges rapportmall till EU och Ei:s rapportering): OK
- V49-OBJ-P2-P6 (omg. 11) (Sveriges rapportmall till EU och Ei:s rapportering): OK
- KRAV-D08B8B2 (omg. 11) (eSett/NBS och balansavräkning): OK
- R-S02-205-001 (omg. 11) (Ersatt UTILTS-anvisning 25.A r3): OK
- V49-OBJ-G6-P4 (omg. 11) (Sveriges rapportmall till EU och Ei:s rapportering): OK
- V49-SE-F-I-E29 (omg. 11) (Sveriges rapportmall till EU och Ei:s rapportering): OK
- UTILTS-V34-SEG-r3-SG5/LIN-1229 (omg. 11) (Ersatt UTILTS-anvisning 25.A r3): OK
- V49-OBJ-C2-P6 (omg. 11) (Sveriges rapportmall till EU och Ei:s rapportering): OK
- R-S04-X-001 (omg. 11) (eSett/NBS och balansavräkning): OK
- R-S04-X-003 (omg. 11) (eSett/NBS och balansavräkning): OK
- R-E31-502-001 (omg. 11) (Ersatt UTILTS-anvisning 25.A r3): OK
- V49-OBJ-G3-P6 (omg. 11) (Sveriges rapportmall till EU och Ei:s rapportering): OK
- EIFS-D-11-14-003 (omg. 11) (eSett/NBS och balansavräkning): OK
- UTILTS-r3-E31-F511e-DEL (omg. 11) (Ersatt UTILTS-anvisning 25.A r3): OK
- R-E31-206-003 (omg. 11) (Ersatt UTILTS-anvisning 25.A r3): OK
- UTILTS-V34-SEG-r3-SG5/SG8/SG11/STS-C555 (omg. 11) (Ersatt UTILTS-anvisning 25.A r3): OK
- R-E31-203-001 (omg. 11) (Ersatt UTILTS-anvisning 25.A r3): OK
- UTILTS-V34-SEG-r3-SG5/STS-C555/4405 (omg. 11) (Ersatt UTILTS-anvisning 25.A r3): OK
- R-E30-505-002 (omg. 11) (Ersatt UTILTS-anvisning 25.A r3): OK
- V43-M-HB-50 (omg. 11) (eSett/NBS och balansavräkning): OK
- V47-F530-E30-SG11 (omg. 11) (Nätföretagets egna skyldigheter): OK
- UTILTS-SEG-r3-SG5/SG8/SG10/CUX-C504/6345 (omg. 11) (Ersatt UTILTS-anvisning 25.A r3): OK
- UTILTS-V35-SEG-r3-BGM-C002 (omg. 11) (Ersatt UTILTS-anvisning 25.A r3): OK
- EIFS-D-11-16-003 (omg. 11) (eSett/NBS och balansavräkning): OK

### Frågefilen (alla 67)

- F-001 (Svenska kraftnät (Ediel)): OK
- F-002 (Svenska kraftnät (Ediel)): OK
- F-003 (Svenska kraftnät (Ediel)): OK
- F-004 (Svenska kraftnät (Ediel)): OK
- F-005 (Svenska kraftnät (Ediel)): OK
- F-006 (Svenska kraftnät (Ediel)): OK
- F-007 (Svenska kraftnät (Ediel)): OK
- F-008 (Svenska kraftnät (Ediel)): OK
- F-009 (Svenska kraftnät (Ediel)): OK
- F-010 (Svenska kraftnät (Ediel)): OK
- F-011 (Svenska kraftnät (Ediel)): OK
- F-012 (Svenska kraftnät (Ediel)): ANM (överlappar F-031)
- F-013 (Svenska kraftnät (Ediel)): OK
- F-014 (Svenska kraftnät (Ediel)): OK
- F-015 (Svenska kraftnät (Ediel)): OK
- F-016 (Svenska kraftnät (Ediel)): ANM (närliggande F-018)
- F-017 (Svenska kraftnät (Ediel) och Energimarknadsinspektionen): OK
- F-018 (Svenska kraftnät (Ediel) och Energimarknadsinspektionen): ANM (närliggande F-016)
- F-019 (Svenska kraftnät (Ediel)): OK
- F-020 (Svenska kraftnät (Ediel)): OK
- F-021 (Svenska kraftnät (Ediel) och Energimarknadsinspektionen): OK
- F-022 (Svenska kraftnät (Ediel)): OK
- F-023 (Svenska kraftnät (Ediel)): OK
- F-024 (Svenska kraftnät (Ediel)): ANM (två orelaterade frågor)
- F-025 (Svenska kraftnät (Ediel)): ANM (fyra orelaterade delfrågor)
- F-026 (Svenska kraftnät (Ediel)): OK
- F-027 (Svenska kraftnät (Ediel)): FEL (dubblett av F-004 a och F-006 b)
- F-028 (Svenska kraftnät (Ediel)): OK
- F-029 (Svenska kraftnät (Ediel)): OK
- F-030 (Svenska kraftnät (Ediel)): OK
- F-031 (Svenska kraftnät (Ediel)): ANM (överlappar F-012)
- F-032 (Svenska kraftnät (Ediel)): OK
- F-033 (Svenska kraftnät (Ediel) och Energimarknadsinspektionen): OK
- F-034 (Svenska kraftnät (Ediel)): OK
- F-035 (Svenska kraftnät (Ediel)): ANM (låg relevans)
- F-036 (Svenska kraftnät (Ediel)): ANM (delvis belyst av TGT 6.0.6 s. 47)
- F-037 (Svenska kraftnät (Ediel)): FEL (dubblett av F-055)
- F-038 (Svenska kraftnät (Ediel)): OK
- F-039 (Svenska kraftnät (Ediel)): OK
- F-040 (Energimarknadsinspektionen): OK
- F-041 (Energimarknadsinspektionen): OK
- F-042 (Energimarknadsinspektionen): OK
- F-043 (Energimarknadsinspektionen): OK
- F-044 (Energimarknadsinspektionen): OK
- F-045 (Energimarknadsinspektionen): OK
- F-046 (Energimarknadsinspektionen): OK
- F-047 (Elmarknadsutveckling (Energiföretagen Sverige och Svenska kraftnät)): FEL (inte konkret: interna beteckningar)
- F-048 (Energimarknadsinspektionen och Svenska kraftnät (Ediel)): OK
- F-049 (Energimarknadsinspektionen och Svenska kraftnät (Ediel)): OK
- F-050 (Svenska kraftnät (Ediel)): OK
- F-051 (Skatteverket): OK
- F-052 (Svenska kraftnät (Ediel)): OK
- F-053 (Svenska kraftnät (Ediel)): OK
- F-054 (Svenska kraftnät (Ediel)): OK
- F-055 (Svenska kraftnät (Ediel) och eSett): OK
- F-056 (Svenska kraftnät (Ediel)): OK
- F-057 (Svenska kraftnät (Ediel)): OK
- F-058 (Svenska kraftnät (Ediel)): OK
- F-059 (Svenska kraftnät (Ediel)): OK
- F-060 (Svenska kraftnät (Ediel)): OK
- F-061 (Svenska kraftnät (Ediel)): OK
- F-062 (Svenska kraftnät (Ediel)): OK
- F-063 (Svenska kraftnät (Ediel)): OK
- F-064 (Svenska kraftnät (Ediel)): OK
- F-065 (Svenska kraftnät (Ediel)): OK
- F-066 (Svenska kraftnät (Ediel)): OK
- F-067 (Svenska kraftnät (Ediel)): OK
