# Oberoende kontroll – regelmatris v54, omgång 9

Granskare: oberoende kontrollant. Jag har inte gjort någon av ändringarna. Granskad commit: `16357d12` ("Ediel build matrix v54 round 9: final review corrections"). Datum: 2026-12-06. Den här filen är det enda som ändrats.

## 1. Utlåtande

**GODKÄND MED RÄTTELSER.**

- **Sakfel i regeltext.** KÄLLA: 1 av 150 (0,7 %, 95 % KI 0,1–3,7 %). HÄRLEDD: 0 av 80 (0 %, KI 0–4,6 %). Båda ligger under gränserna (2 % och 3 %) som punktskattning. KÄLLA:s övre KI-gräns överstiger 2 %, eftersom urvalet är mindre än i omgång 8.
- **Citaten har blivit bättre.** Alla 115 rader i urvalet som fick nytt citat i omgång 9 (statustabell eller nytt utdrag) har ett citat som belägger fältet. Citatstödet för statusen saknas bara där en undertypsnot inte är citerad. Kvarvarande citat utan stöd finns bland orörda `utdrag`: 8 av 150 KÄLLA-rader (5,3 %), och ytterligare 17 (11,3 %) har bara delvis stöd.
- **Rättelselistan.** Punkterna 1, 2, 4 och 6 är åtgärdade. Punkt 3 är i huvudsak åtgärdad, men S8-17 är inte rättad. Punkt 5 är formellt åtgärdad, men omkopplingen har gett nya felkopplingar. Punkt 7 är inte verkningsfullt åtgärdad.
- **Nya fel i omgång 9.**
  - Omkopplingen av PROV (S8-09 och S8-10) pekar på fel fält eller ämne i 5 av 27 kontrollerade fall (18,5 %). Räknas även fel variant (Z13 i stället för Z14, eller Z14N i stället för Z14V/VH) blir det 9 av 27 (33 %). Det är sämre än i omgång 8 (4 av 34).
  - KONTROLL_v54.md säger att MC-05 är "nu KÄLLA", men exporten har HÄRLEDD.

## 2. Metod

- **Underlag.**
  - `regler_v54.jsonl.gz` (53 264 poster), `regler_v54_meta.json`, `KONTROLL_v54.md`, `LUCKLISTA.md`, `kontroll/ANDRINGAR_omg9.tsv.gz`, `kontroll/RATTADE_REGLER_omg9.tsv`, `kontroll/STICKPROV_omg9.tsv` och `../beslut/BESLUTSTABELL_v54.tsv`.
  - Källtexterna: textextrakten av P 26.A r4 och P 27.A r1, U 25.A-5, T 24.A r7, EIFS 2025:1, Uppgifter i PRODAT 26-A (xlsx), Tidsserieprodukter, AGT/TGT, Elmarknadshandboken och SFS-texterna.
  - Allt lästes med `python3 -I`, utan skrivning i underlaget.
- **Urval.**
  - KÄLLA: 150 rader, seed 20261206. Av dem är 75 rader som ändrades i omgång 9 enligt ANDRINGAR_omg9 och 75 som inte ändrades. Citattyperna är 78 statustabell, 61 utdrag och 11 beslut.
  - HÄRLEDD: 80 rader, med samma uppdelning (40 ändrade och 40 orörda).
  - LUCKA: 50 rader, seed 2026120601.
  - BESLUT, GRIDEX och INFO: 30 rader var, seed 7 och 99.
  - Omkopplade PROV: 30 av 569 (seed 20261206), varav 27 kopplade och 3 okopplade.
  - Okopplade PROV: 30 (seed 5).
  - Dessutom alla namngivna poster i rättelselistan.
- **Prövning per rad.**
  1. Citatet söktes ordagrant i källtexten efter normalisering av blanksteg och avstavning. Av 230 citat hittades 226. Av de övriga 4 är ett ett avstavningsfall (EIFS-D-10-01-014, OK), två är EDIFACT-exempel som förkortats med "…", och ett gäller en källa utanför underlaget (NBS Handbook).
  2. Regeln lästes mot citatet och vid behov mot sidan.
  3. För statustabell-citat prövades statusen maskinellt mot §2.2-raden: kolumnerna Z01, Z02, Z03, Z04, Z05, Z06, Z08, Z09, Z10, Z13, Z14, Z15 och Z18. Det gjordes för hela populationen, och avvikelserna lästes mot undertypsnoterna.
- **Konfidensintervall.** Wilson, 95 %.

## 3. Felandel per nivå

| Nivå | n | Fel | Felandel (95 % KI) | Övriga anmärkningar | Bedömning |
|---|---|---|---|---|---|
| KÄLLA | 150 | 1 sakfel (P-DE-045-22) | 0,7 % (0,1–3,7) | Citat utan stöd: 8 (5,3 %, KI 2,7–10,2), alla i orörda `utdrag`-rader. Delvis stöd: 17 (11,3 %) | Godkänd |
| HÄRLEDD | 80 | 0 | 0 % (0–4,6) | 4 provfall med HÄRLEDD (se K9-07). 1 rad vilar på en källa utanför underlaget (Z09B-ESETT-RBR-CURRENT-TABLE, NBS Handbook s. 38) | Godkänd |
| BESLUT | 30 | 2 kopplade till fel beslut | 6,7 % (1,8–21,3) | 2 OSÄKER: Svk4 används för UTILTS 313, men beslutet gäller PRODAT Z02–Z18 | Förbättrad från 16,7 % |
| GRIDEX | 30 | 0 | 0 % (0–11,4) | VS-raderna återger handbokens processrutor (till exempel "aviseras med Z04A enligt P"). Det är rimligt som systemkrav | OK |
| INFO | 30 | 3 byggbara regler | 10 % (3,5–25,6) | Z01L-F-237, Z0102-R-CORRELATE och EIFS-D-11-02-006 | NOT (oförändrat) |
| PROV, omkopplade i omgång 9 | 27 kopplade | 5 fel fält eller ämne (9 med fel variant) | 18,5 % (8,2–36,7); 33 % (18,6–52,2) | Ny felkälla, se K9-03 | Rättelse |
| LUCKA | 50 | 15 har svaret i källan | 30 % (19,1–43,8); 38 % med 4 delvis | Inte bättre än omgång 8 (26 %) | Rättelse |
| Rättade regler (omgång 9) | 4 av 4 och 4 citatbyten | 0 FEL | 0 % | MC-05 står som HÄRLEDD, inte KÄLLA som KONTROLL anger | NOT |
| Okopplade PROV | 30 | 0 trasiga `testfall` | – | 11 har förväntat utfall med null i a204, erc och fel och bara en kravmening. I populationen är förväntat lika med indata i 14 av 5 063 (förut 27) | OK med NOT |

## 4. Rättelselistan i SLUTGRANSKNING_v54_omg8 avsnitt 7

| Punkt | Utfall | Belägg |
|---|---|---|
| 1. MC-05 och BD-04 | **Åtgärdad, med en NOT.** | MC-05 lyder nu "ska vara 23-DDQ-PRODAT eller 23-DGI-PRODAT för PRODAT i elmarknaden (27-DDQ-PRODAT i naturgasmarknaden)". Citatet är ordagrant Uppgifter i PRODAT R2, som stämmer mot xlsx-texten. BD-04 skiljer DGI från DDQ i regeltexten. Men MC-05 har `sakerhet` HÄRLEDD, medan KONTROLL_v54 (S8-01) säger "nu KÄLLA". FP-02, TM-11, VT-26 och P26-R4-10-NO-OLD-METER stämmer mot källan. |
| 2. Designval och "finns inte i underlaget" | **Åtgärdad.** | AB-D03-AI, AB-D09-AI, P-21, ES-26, TF-23, R-ALLM-X-011 och R-ALLM-X-018 är GRIDEX. Z04L-SWEDISH-24H-2027-01-01 och Z03-SWITCH-2027-24H är LUCKA (L27-02). |
| 3. `citat_typ` och §2.2-citat | **I huvudsak åtgärdad.** | `citat_typ` finns i exporten: statustabell 22 799, utdrag 13 396 (KÄLLA och HÄRLEDD), beslut 3 571 och manuellt utdrag 24. Det stämmer med KONTROLL. Statusen i 18 782 statustabell-rader stämmer direkt mot den citerade §2.2-raden. Se K9-04 och K9-05 för de kvarvarande avvikelserna. **S8-17 är inte rättad:** P26-R4-E2SE6A-Z10M-F224-FÖRSTA citerar fortfarande raden för fält 225, och regeln om att 224 och 225 ska skilja sig åt (Bilaga 4) är inte citerad. Z06E-F-219 har rätt §2.2-rad, men utdraget efter " … " gäller fortfarande 223 och 259 (K9-05). |
| 4. Ei2/D14 och sammansatta beslut-ID | **Åtgärdad.** | De fem namngivna EIFS-raderna har KÄLLA med EIFS-sidan som citat. Av de 26 EIFS-rader som behåller BESLUT har alla en frist eller kvittensuppföljning. H-7.5.1-05 har fristvärden och behåller Ei2 med fog. Alla delar av de sammansatta ID:na finns i BESLUTSTABELL_v54.tsv (0 saknas). Q-D-03 är nu en egen beslutsrad. |
| 5. PROV mot INFO och de fyra felkopplade proven | **Formellt åtgärdad, men med nya fel.** | Inga PROV pekar på INFO. De fyra namngivna proven är rätt omkopplade (V24 → Z09D-F-211, V18 → Z04L-217-REG1, V27 → Z09E-F-228, V28 → okopplad). Omkopplingen av de övriga 475 har dock gett nya felkopplingar (K9-03). V30-Z13V-062 (S8-11) är OSÄKER och har kopplats om till Z1314-K-V. |
| 6. Mappningen av `testfall` | **Åtgärdad.** | IND-2 har nu ett källstyrt förväntat utfall. R-E66-X-002 har "Sänd negativ APERAK i rätt antal". V48-SE-T-LARGE har summorna 6,000 och 6,001 MW i indata. Förväntat lika med indata: 14 (förut 27). |
| 7. LUCKA för r3-element och 26.A-fält | **Inte verkningsfullt åtgärdad.** | LUCKA minskade från 2 210 till 1 509, men felandelen i mitt urval är 30 %. Det stämmer med byggarens eget stickprov (15 av 50) och är högre än omgång 8 (26 %). Se K9-06. |

## 5. Fynd

| ID | Klass | Post(er) | Fynd och belägg |
|---|---|---|---|
| K9-01 | FEL | P-DE-045-22 (KÄLLA, orörd) | "Element 2005 (Date/time/period) i DTM: status M … Skriv alltid ZZZ." P 26.A r4 s. 45 har två DTM: Meddelandedatum med 2005=137 och Tidzon med 2005=ZZZ. Regeln saknar avgränsningen till Tidzon (fält 206), och citatet är sidhuvudet "DTM - Meddelandedatum (M)", som motsäger regeln. Om regeln följs blir DTM+137 fel. |
| K9-02 | NOT | MC-05 | KONTROLL_v54 (S8-01) säger "nu KÄLLA", men exporten och arbetsboken har HÄRLEDD. Sakinnehållet är rätt. Antingen ska nivån eller texten rättas. |
| K9-03 | FEL (koppling, ny i omgång 9) | V22-Z04C-LIN-226-SAKNAS-LIN2 → FK-PF-Z03C-226 (fel variant). V34-WIRE-K01 → U-F-054-1-08/E31 (fält 502, inget samband). V29-Z14S-006 (S18 i huvudtypen) → Z14S-F-321 (rapportslutdatum). V23-AGT-L1 (Z03 med negativ APERAK) → FK-PF-Z03L-262 (balansansvarig). V30-Z14VH-038 (LI med release-tecken) → P-F-015/Z13 (fält 209 i Z13). Fel variant: V30-Z14VH-063 → Z14N-227, V30-Z14VH-078 → Z14N-322, V30-Z14V-070 → Z13V-302, V30-Z14VH-108 → P-F-084/Z13 och V30-Z14V-015 → P-F-007/Z13 | Omkopplingen "samma meddelande, fält ur JSON eller kravtext, variant" faller tillbaka på huvudtyp eller ordöverlapp. Ett provutfall rapporteras då mot fel regel. |
| K9-04 | NOT (grund motsäger regel) | 495 KÄLLA- och HÄRLEDD-rader, till exempel P27-PF-Z08H-235, P27-PF-Z14N-209 och P27-PF-Z09B-211 | `sakerhet_grund` säger "status O för fält 235 i Z08 stämmer med §2.2-tabellen", men regeln anger D. Regeln är sammanläsning med en undertypsnot eller med Bilaga 3 ("om det är möjligt", P 26.A s. 120), och då är grundens påstående inaktuellt. I 94 rader för 235 och 236 är regeln D trots att den tryckta statusen är O, med nivån KÄLLA. Det borde vara HÄRLEDD, som i de motsvarande raderna med "O-OM-MÖJLIGT". |
| K9-05 | NOT (citat) | 705 statustabell-rader, till exempel FK-P27-PF-Z06G-231 och FK-P27-PF-Z09G-250. Z06E-F-219. Orörda utdrag: Z01L-F-210 (citerar DTM+93), Z14N-F-Anläggning (citerar 506), P27-E2SE7A-Z13S-Anläggning-SG8-N (citerar NAD+UD), FK-PF-Z13S-320, FK-PF-Z03L-240 och FK-P27-PF-Z04A-320 ("bara naturgas" utan den noten), U-S-116-08 och V34-AK-S04-MIX | Statustabell-raderna anger en status från en undertypsnot (till exempel "Obligatoriskt i Z09 utom i Z09D" eller "Elanvändaren anges i Z14, utom i Z14N"), men noten är inte citerad. Regeln stämmer i alla lästa fall. Filtret i omgång 9 godtar ett utdrag som bara innehåller segmentnamn eller rubrik ("SG4/NAD - Avsändare", "CCI"), och därför står grannfältets text kvar. |
| K9-06 | SAKNAS (svaret finns) | U-S-112-06 (UNH M 1, U s. 112), P-S-107-31 (UNT M 1, P s. 107), Z04L-LK-242-L917 (P s. 71: L917, Z01/Z04, Z31), Z15S-F-261 (§2.2: streck i Z15), P26-R4-E2SE6A-Z10M-F217-REG2PLUS (Bilaga 2 s. 117: "Mottagaren ska alltid använda … uppgifterna från register 1"), V24-Z09D-K01 (P §4: DTM 92 när avtal tecknas och 93 när det upphör i Z09D), V24-Z09D-11, Z03C-Z04C-K-DUP-226-OWN (A903 104 finns på s. 94), V32-AK-APP-F202-NOSUPPORT (A903 100), SENERGI-K-F506-OTHER, Z1518-K-F226-MISSING och V32-AK-Z04-Z25-F262-42 (§3.3: ERC 41/42 med A904 = fältnr), V27-E-09, Z09D-G-SG8-FTX och V32-AK-APP-F311 | Ämnena L-V54-14 ("felkod saknas i källan") och L-V54-19 ("struktur") sätts på rader som följer direkt av §3.3, segmenttabellerna eller Bilaga 2. Samma innehåll i "ANVÄND REGISTER 1"-raderna är HÄRLEDD, så klassningen är inkonsekvent. |
| K9-07 | NOT (nivå) | 307 rader som börjar med "Provgrupp:" i "Z06 fältprover" (245) och "Z04D fältprov och beslut" (62), till exempel V16-Z06F-TABELL-L638Q och V17-Z04D-FORM-242-X-1131 | Raderna är testfall med härlett facit men har HÄRLEDD, medan 20 rader av samma slag i samma flik har PROV. Det ger ingen förlorad täckning, men felandelen för HÄRLEDD blandar regler och prov. |
| K9-08 | FEL (koppling) | FK-U-F-109-1-06/APERAK (E3), FK-U-F-066-1-13/ERR (E41) | E3 gäller mottagen PRODAT-APERAK 27/34, men raden är U-text om "100 objektet är godkänt". E41 gäller ERR på egen sändning, men raden anger skede i fält 502. Samma mönster som S8-07, i mindre skala. |
| K9-09 | NOT | INFO: Z01L-F-237, Z0102-R-CORRELATE och EIFS-D-11-02-006 | Byggbara meningar i INFO. Samma fall som S8-14, där 100 rader är prövade, men mönstret finns kvar. |

Kontrollerat och utan anmärkning:

- Fördelningen per nivå och per citattyp stämmer mot meta och KONTROLL.
- 226 av 230 citat finns ordagrant i källtexten.
- Alla 115 rader i urvalet med nytt citat i omgång 9 belägger fältet.
- Raderna "O-OM-MÖJLIGT" och "D-FALSKT" (HÄRLEDD) stämmer mot Bilaga 3 och undertypsnoterna.
- Inga KÄLLA- eller HÄRLEDD-rader har kvar "Designval" eller "finns inte i underlaget och prövas separat".

## 6. Har omgång 9 infört nya fel?

Ja, på två ställen:

1. **Omkopplingen av PROV.** K9-03 gäller 18,5–33 % av de omkopplade proven, mot 11,8 % i omgång 8.
2. **Dokumentationen av MC-05.** KONTROLL anger en annan nivå än exporten (K9-02).

Ändringarna av citat och nivå för KÄLLA och HÄRLEDD gav inga nya sakfel i urvalet.

## 7. Rättelser som krävs

1. Pröva alla 475 PROV som kopplades om i omgång 9 mot fält och variant, inte bara mot huvudtypen. Gör dem `okopplad` när ingen regel för samma fält och undertyp finns. Rätta de 10 som räknas upp i K9-03.
2. Rätta P-DE-045-22 till "DTM Tidzon (fält 206): 2005=ZZZ" med citat ur s. 45 (K9-01).
3. Rätta S8-17: citera Bilaga 4 om att 224 inte får vara lika med 225 i Z10 för P26-R4-E2SE6A-Z10M-F224-FÖRSTA. Ta bort grannfältsutdraget i Z06E-F-219.
4. Ändra nivån för MC-05 till KÄLLA, eller rätta texten i KONTROLL_v54.
5. Pröva LUCKA-ämnena L-V54-14 och L-V54-19 samt de 15 raderna i K9-06 mot §3.3, segmenttabellerna och Bilaga 2. Sätt KÄLLA eller HÄRLEDD där regeln följer direkt.

Rekommenderas men krävs inte: uppdatera `sakerhet_grund` för de 495 raderna i K9-04 och sätt HÄRLEDD på raderna för 235 och 236 med D. Citera undertypsnoten där statusen kommer från den (K9-05). Sätt PROV på raderna "Provgrupp:" (K9-07).
