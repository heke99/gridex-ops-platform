# Slutgranskning – regelmatris v54, omgång 5

Granskare: oberoende slutgranskare. Jag har inte gjort någon av ändringarna. Granskad commit: `0eb2ca44` ("Ediel build matrix v54 round 5"). Datum: 2026-12-05. Den här filen är det enda som ändrats.

## 1. Sammanfattning

**Utlåtande: INTE GODKÄND.** Matrisen är inte godkänd i sitt nuvarande skick. Rättelserna i avsnitt 10 behövs först. De flesta är mekaniska och kan göras maskinellt.

- **Fältkatalogen DDQ DGI håller.** Alla 1 921 fältrader som hänvisar till en cell i "Uppgifter i PRODAT" kontrollerades maskinellt mot cellen. Fältnummer, kolumn och R/D/O stämde i alla 1 921. Format för 3 263 prövbara KÄLLA-fältrader kontrollerades mot elementtabellerna i P26, P27, U och T, och alla värden stämde. 516 rader hade dock ett elementnamn som är vilseledande (S5-12). Inga fel hittades bland de 44 fältraderna i stickprovet.
- **CONTRL och kuvertet håller i sak.** Alla 81 rader lästes mot T 24.A r7 §§2.1, 4 och 5.2. Inget sakfel hittades. Det finns en motsägelse i säkerhetsnivån, och LUCKA används för brett (S5-08, S5-09).
- **KÄLLA i byggflikarna håller inte.** I stickprovet var 43 av 380 KÄLLA-rader fel, alltså **11,3 %** (95 % konfidensintervall 8,5–14,9 %). Det är en undre gräns. Den verkliga andelen uppskattas till 15–20 %. Felen följer fem mekaniska mönster (S5-01–S5-05). Alla fel finns i byggflikarna. I fältkatalogen var felandelen 0 %.
- **JSON-filen är giltig.** Den har 53 264 poster, samma antal som i metadata. Alla ID är unika, och filen stämmer post för post med xlsx och csv. Säkerhetsgrunden är däremot avkortad i 22 735 poster (S5-06). ID av typen R-… är inte stabila mellan versioner (S5-15).
- **JAMFORELSE_INSTRUKTION har fel.** Alla sökvägar som anges finns i repot. Kodexemplet i avsnitt 4 fungerar däremot inte, och filnamnet är förstört av en sök-och-ersätt (S5-07).
- **Lucklistan är spårbar men används för brett.** Alla 3 341 LUCKA-rader pekar på en post som finns i lucklistan. LUCKA sätts dock på hela fältet, trots att bara ett gränsfall vid mottagning är öppet. Bara L-Svk9 ger 1 833 fältrader (S5-09). I 15 av 30 prövade LUCKA-rader finns regeln som den är formulerad i källan (S5-10).

## 2. Underlag och metod

| Underlag | Användning |
|---|---|
| `Ediel_regelmatris_Gridex_OPS_v54.xlsx` (read-only, openpyxl) | Fältkatalog DDQ DGI (6 630 rader) och 40 slumpade byggflikar (5 664 rader) jämfördes cell för cell mot JSON. |
| `regler_v54.jsonl.gz`, `regler_v54_meta.json`, `regler_v54.csv.gz` | Validering och all stickprovsdragning. |
| `LUCKLISTA.md`, `JAMFORELSE_INSTRUKTION.md`, `../beslut/BESLUTSTABELL_v54.tsv`, `kontroll/GRANSKNING_v54_omg4.md` | Spårbarhet, instruktionens kvalitet och tidigare fynd. |
| Källtexterna, som är textextrakt av de uppladdade originalen med ett sidbrytningstecken per PDF-sida | P 26.A r4 och P 27.A r1 (PRODAT-APERAK), U 25.A-5 (UTILTS-APERAK), T 24.A r7 (generella tekniska regler), EIFS 2025:1, Elmarknadshandboken (NEMHB), TGT 6.0.6, CP-SVK v5, "Uppgifter i PRODAT" (cell för cell) och Tidsserieprodukter. |

Stickproven drogs med fast slumpfrö. KÄLLA-stickprovet stratifierades per meddelandefamilj (48 familjer, kvadratrotsallokering och minst 4 per familj) och inom varje familj över flikar. Det gav 380 rader i 205 flikar.

Varje rad prövades i två steg:

1. **Maskinell kontroll.** Sidhänvisningen tolkades och den angivna sidan, plus sidorna närmast före och efter, slogs upp. Därefter kontrollerades att regelns koder, kvalificerare och format står där.
2. **Manuell läsning.** Följande lästes manuellt:
   - alla rader som den maskinella kontrollen flaggade;
   - alla rader med intern formulering;
   - 40 slumpade rader utan prövbar sidhänvisning;
   - ett urval av de rader som klarade den maskinella kontrollen. Här jämfördes regeltexten mot källtexten, till exempel tidszonen på P26 s. 45, U s. 43 för 1225, P26 s. 71 för L654Q och P27 §2.2 s. 17–24 för status.

En rad räknas som **fel** när källan på angivet ställe inte säger det som står i regeln. Det gäller också när regeln inte är något källpåstående alls, till exempel en intern process, en öppen fråga, en URL eller en tom cell, men ändå är märkt KÄLLA.

## 3. Stickprov och felandel per nivå

| Nivå | Population | Stickprov | Fel | Felandel | Kommentar |
|---|---:|---:|---:|---:|---|
| KÄLLA, totalt | 48 236 | 380 | 43 | **11,3 %** (8,5–14,9) | Undre gräns, se raderna nedan. |
| – KÄLLA, fältkatalog | 4 024 | 44 | 0 | 0 % | Dessutom fullkontroll av 1 619 KÄLLA-rader mot cell i "Uppgifter i PRODAT": 0 fel. |
| – KÄLLA, byggflik med sidhänvisning till P, U, T eller EIFS | – | 160 | 13 | 8,1 % | |
| – KÄLLA, byggflik utan prövbar sidhänvisning, manuellt läst | – | 60 | 26 | 43 % | Innehåller de 20 rader som flaggades för intern formulering. |
| – KÄLLA, byggflik utan prövbar sidhänvisning, inte manuellt läst | – | 116 | 4 | ≥ 3,4 % | Bara de maskinellt upptäckta felen räknas. Med samma takt som i det lästa urvalet (12/40) blir det cirka 35 fel till, och den totala felandelen blir cirka 19 %. |
| HÄRLEDD | 419 | 30 | 0 i sak | 0 % i sak | 2 rader har en etikett i stället för en regel (S5-02). En rad borde vara KÄLLA, eftersom T s. 12 säger det ordagrant (S5-14). |
| BESLUT | 1 268 | 30 | 0 i sak | 0 % i sak | Alla 1 268 beslutshänvisningar finns i BESLUTSTABELL_v54. Stickprovets beslut ligger inom det källan tillåter. 2 rader har regeltexten "Föreskrift" (S5-02). |
| 27.A-rader | 13 523 | 50 | 0 i status | 0 % i status | 22 statusuppgifter kontrollerades mot tabellen i P27 §2.2 s. 17–24, och alla stämde. 3 regeltexter är inte normativa. 8 rader är LUCKA bara på grund av L-Svk9 (S5-09). |
| CONTRL och kuvertet | 81 | 81 (alla) | 0 i sak | 0 % i sak | Se avsnitt 5. |
| LUCKA | 3 341 | 30 | – | – | 15 av 30 har regeln i källan (S5-10). |

Felandelen för KÄLLA är över 2 %. Mönstren som orsakar felen beskrivs i S5-01–S5-05.

## 4. Fynd

### FEL

**S5-01 FEL – Byggrader med intern formulering, processtext eller provtext är märkta KÄLLA.**
- Utgör 26 av de 43 felen i stickprovet.
- Exempel:
  - V27-E-R01 ("Krav från kodflikar" rad 794): "Behåll own tenant-/actor-/route-/receipt-gate".
  - V27-E-R09 (rad 802) och V27-E-06 (rad 750): "De rena svaren kvalificerar på sin egen resa".
  - V16-Z06G-BYGG-L641Q-test ("Z06 byggprov" rad 13).
  - V29-Z15S-BYGG-GEN-003 ("Lokala byggprov energidelning" rad 53).
  - VK-01, VK-27, S01, S02 och S04 ("Acceptans och gränsfall" rad 93, 57, 59, 60 och 62).
  - BP-02 ("Flöden och byggregler" rad 905), som är ett beslut (BD-02) men märkt KÄLLA.
  - V44-M-T-SHARE-X-PROFILE (rad 64), som är en egen beräkning och därför borde vara HÄRLEDD.
- Så stor är populationen:
  - 588 KÄLLA-rader har en säkerhetsgrund som pekar på den egna specifikationen, till exempel "Källspår i specifikationen", "Se källunderlaget i specifikationens angivna avsnitt", "Bevis som behövs" eller "Riktat syntetiskt". 426 av dem finns i "Flöden och byggregler" och 143 i "Acceptans och gränsfall".
  - 2 478 KÄLLA-rader finns i flikarna "Acceptans och gränsfall", "Krav från kodflikar" och de versionsmärkta flikarna "… vNN".

**S5-02 FEL – Regeltexten kommer från fel kolumn.**
- KÄLLA-rader där regeln och det förväntade beteendet saknar sakinnehåll:
  - 672 där regeln bara är en URL, till exempel V18-TGT-4.4.1b-01 ("TGT Z04L LK provfall" rad 34), R-Z06-X-002 och V16-EX-3378-142-Z15;
  - 282 där regeln bara är "Föreskrift", nämligen alla KÄLLA-rader i "EIFS krav per paragraf", till exempel EIFS-D-01-05-001 rad 30, EIFS-D-11-07-008 rad 344 och EIFS-D-07-05-003 rad 186;
  - 23 tomma, till exempel V24-KAT-02 ("Z09D offentliga provgränser" rad 8) och V29-KAT-01;
  - 11 med länktext av typen "Arkiv: …", till exempel V32-Z04A ("Versionsval" rad 25).
- Samma fel finns i 171 BESLUT-rader ("Föreskrift") och i 76 LUCKA-rader.
- Det förväntade beteendet blir då till exempel "CONTRL: Föreskrift". Det sakliga innehållet finns i `kolumner` (Källtext eller Källinnehåll) men har inte förts över.
- Flest fel finns i flikarna TGT Z04L LK celler (476), EIFS krav per paragraf (282) och UTILTS U3 U5 bilaga 1 (122).

**S5-03 FEL – Raden säger själv att den är öppen, syntetisk eller lokal men är märkt KÄLLA.**
- 145 KÄLLA-rader har ett eget statusfält som börjar med ÖPPEN, KÄLLÖPPEN, Öppen, Syntetisk, Lokal eller BILATERAL.
- Exempel:
  - V43-REQ-G09 ("Gränsfall och felutfall v43" rad 33) har "Stöd och läge: KÄLLÖPPEN" och regeltexten "Ingen offentligt belagd tom nyttolast, kod eller terminal affärsstatus har identifierats".
  - V32-AK-Z04A-BOTH-REF (Bedömning "ÖPPEN FELGREN").
  - V24-Z09D-START-FEL-HANDELSE ("Syntetisk källkontrast").
  - V35-AK-S06-OK och V46-T09.
- Samma typ av fel i stickprovet, där en öppen fråga är märkt KÄLLA:
  - R-S08-X-001 ("Exakt klockslag för växling … per motpart");
  - V47-F530-E30-FORETRADE ("behövs publicerad rättelse");
  - L654Q-2026-10-CUTOVER ("val av datumfält öppet");
  - V48-U02.

**S5-04 FEL – KÄLLA-rader som saknar källinnehåll eller bara är etiketter.**
- Exempel:
  - V43-I09 ("Kvalificering per driftfall");
  - V44-I02 ("Fält för mätvärden v44");
  - V43-I04;
  - V48-PROV-R03 ("Juninotisen och augustimötet beskrev en plan"), som också ingår i 27.A-stickprovet.
- Raderna är rubriker eller arkivhänvisningar och inga regler. De borde inte finnas i JSON som regelposter, och i alla fall inte som KÄLLA.

**S5-05 FEL – Säkerhetsgrunden hänvisar till en tidigare revision än den gällande källan.**
- 2 111 KÄLLA-rader hänvisar till "U3", "U5" eller "T7" i säkerhetsgrunden. Exempel finns i flikarna Kvittensregler för prognos och för avräkning, Kvittenssamband och UTILTS U3 U5 bilaga 1.
- "U3" är en tidigare UTILTS-revision. Gällande källa enligt bygghandbokens förkortningslista är U 25.A rev 5.
- En rad som bara stöds av U3 är inte KÄLLA mot gällande källa.
- Andelen verkliga avvikelser har inte prövats.

**S5-06 FEL – Säkerhetsgrunden är avkortad.**
- 22 735 poster, alltså 43 %, har en säkerhetsgrund på exakt 180 tecken. Det gäller både JSON och kolumnen Säkerhetsgrund i xlsx.
- 3 448 av dem börjar mitt i ett ord. Fönstret har alltså klippts i början, till exempel i "Objekt per förfarande v49" rad 238: "dsuppgifter i registret … EU:s III.4 anger I i den publicerad".
- 265 slutar mitt i en URL.
- I flera rader försvinner därmed sid- eller cellhänvisningen. Det strider mot instruktionens definition av `sakerhet_grund` ("med sida eller cell").

**S5-07 FEL – Kodexemplet i JAMFORELSE_INSTRUKTION fungerar inte.**
- Avsnitt 4 punkt 1 innehåller:

  ```python
  P = json.load(open('regler_v54.jsonl.gz (en post per rad; metadata i regler_v54_meta.json)'))['poster']
  ```

- Felen i exemplet:
  - Filnamnet är förstört av en sök-och-ersätt.
  - Filen är gzip och JSON Lines, så `json.load` fungerar inte.
  - Det finns ingen nyckel `poster`.
- Samma förstörda filnamn står i tabellen i avsnitt 1 och i inledningen till `LUCKLISTA.md`.
- Inledningen till Fältkatalogen i xlsx (rad 2) hänvisar till `regler_v54.json`, en fil som inte finns.
- En agent som följer instruktionen kommer inte åt filen.

### MOTSÄGELSE

**S5-08 MOTSÄGELSE – UNA har olika säkerhetsnivå för CONTRL och för kuvertet.**
- Rad 6556 (FK-CONTRL-UNA) är KÄLLA. Rad 6600–6605 (FK-ENV-UNA-1–6) är LUCKA (L-Svk33).
- Båda gäller samma tecken och samma källa, T §4.1.1 s. 23: "UNA segmentet ska alltid skickas" med `:+.? '`.
- L-Svk33 gäller bara mottagning av en avvikande eller saknad UNA.

**S5-11 MOTSÄGELSE – Rättelseposternas koppling i lucklistan stämmer inte med raderna.**
- Enligt `LUCKLISTA.md` har rader som följer en K-post Säkerhet HÄRLEDD.
- K-01 (fält 313) och K-02 (fält 312) är kopplade till 80 rader var, men alla 160 raderna är BESLUT (Svk4 respektive Svk13).
- K-05 är kopplad till 4 rader som är LUCKA (L-Svk9).
- K-03 (L654Q, "> 50 MW") och K-04 (U §3.6.18 mot Bilaga 2) är inte kopplade till någon rad. Raderna som gäller L654Q (6 KÄLLA och 2 BESLUT) hänvisar inte till K-03. Detta är också SAKNAS.

### OSÄKER

**S5-09 OSÄKER – LUCKA sätts på hela fältet när bara ett gränsfall vid mottagning är öppet.**
- L-Svk9 (upprepad kvalificerare, NAD-roll eller DTM i SG8) gör 1 833 fältrader till LUCKA. Det är 28 % av fältkatalogen: 1 024 NAD, 374 CCI, 247 RFF och 206 DTM.
- I dessa rader är själva fältregeln källbelagd. Exempel:
  - FK-PF-Z08H-262: NAD+Z02 med 160:SVK;
  - FK-PF-Z08LK-249: O;
  - FK-PF-Z13V-321: D.
- Instruktionen avsnitt 3 säger att fältregeln ska prövas som KÄLLA, men filtret `sakerhet` säger LUCKA.
- Samma mönster finns för kuvertet:
  - UNB 0004/0010/0008/0014 (L-Svk14, L-Svk36);
  - UNH/0062, där T s. 15 uttryckligen säger att referensen kan börja om på 1 i nästa utbyte (L-Svk22);
  - UNZ/0036 (L-Svk22).
- Rekommendation: ge raden Säkerhet efter fältregeln och lägg lucka-ID:t i kolumnen Lucka, på samma sätt som K-posterna hanteras.

**S5-10 OSÄKER – LUCKA-rader där svaret finns i källan.**
- 30 LUCKA-rader prövades: 10 L-V54-01, 8 L-Svk9 och 12 med andra luckor.
- I 15 av de 30 finns regeln som den är formulerad i källan:
  - V17-T-Z04-4 och V17-T-Z04-8 (PRODAT datumprov v17, rad 17 och 21) är märkta L-V54-01, "saknar sid- eller cellhänvisning", men regeltexten är själva hänvisningen (NEMHB s. 94).
  - V19-TGT-3.1.1-F260 (TGT-dokumentet 3300) och V43-REQ-G25 ("HB anger …") har också en källa.
  - Alla 8 L-Svk9-raderna har en källbelagd fältregel (S5-09).
  - V36-S02-KOMB-049 och V36-S02-KOMB-093 ("S02 prognoskombinationer" rad 55 och 99, L-Svk31) säger "S02 har SCH även i avtalat dygnsfall". U 25.A-5 s. 50 anger "För S02: ska vara 23-DDQ-S02-S", så BPI-frågan är besvarad i källan.
  - FK-P27-PF-Z02LK-323 (L-Ei1) gäller fält 323 i Z02. Där används fältet inte enligt P27 §2.2, så det sjunde syftet är inte relevant.
- För själva de öppna frågorna hittades inga svar: L-Svk9 (kod vid upprepning), L-Svk31 (kod för negativ 515), L-Svk1, L-Svk14, L-Svk21, L-Ei1 och L-Svk30. Det stämmer med G4-17.
- Tre L-V54-01-rader, V22-REF-04, V35-ÖV-52 och V49-U10, är arkivhänvisningar och inga regler (S5-04).

**S5-12 OSÄKER – Kolumnen Element pekar på kvalificeraren och inte på värdeelementet.**
- 640 fältrader (fält 214, 215, 218, 219, 222, 259, 242 och 506, 80 rader per fält) har Element `C502/6313=Zxx` och Format `an..35`.
- 6313 är an..3 i P26 och P27. Värdet ligger i CAV/C889/7110 an..35, se P26 s. 56.
- Formatet är alltså rätt, men elementet som visas är kvalificeraren.
- En agent som jämför format per element får 516 falska fel bland KÄLLA-raderna.

### NOT

**S5-13 NOT – Antalen i lucklistan räknar vissa rader två gånger.**
- 11 poster i JSON har samma lucka-ID två eller tre gånger i `lucka`. Exempel: Z04A-BILATERAL har `['L27-04','L27-04','L27-04']`, och även J1, J2, Q5, Q8 och RW-04 är drabbade.
- Därför stämmer inte antalen i `LUCKLISTA.md` med antalet unika rader:

| Lucka | Lucklistan | Unika rader |
|---|---:|---:|
| L27-04 | 2+15 | 2+10 |
| L-J2 | 10 | 7 |
| L-J1 | 6 | 4 |
| L-Svk34 | 9 | 8 |
| L27-01 | 2 | 1 |

**S5-14 NOT – En HÄRLEDD-rad borde vara KÄLLA.**
- V36-AK-ACK-FRIST ("Kvittensregler för prognos" rad 66) säger "CONTRL normalt inom tre minuter … senast inom 30 minuter".
- T 24.A r7 §2.1 s. 12 säger detta ordagrant.

**S5-15 NOT – ID av typen R-… är inte stabila mellan versioner.**
- 2 231 ID är `R-<meddelande>-<fält>-<nr>`, och numret ges i flik- och radordning. Exempel: R-UTILTS-X-1 är "Flöden och byggregler" rad 1150, och -2 är "Krav från kodflikar" rad 33.
- Om en rad tillkommer eller tas bort numreras de följande om.
- 341 befintliga ID förekommer på flera rader, totalt 1 918 rader, och får därför R-ID.
- Några ID är generiska och lätta att blanda ihop med koder: `S01`, `S02`, `S04`, `Z02`, `Z04` och `BESLUT`. Det sista är "Krav från kodflikar" rad 187, där Regel-ID-cellen innehåller "BESLUT".
- Flikarna med hash-ID, till exempel `P26-R4-E2SE6A-Z06F-6ea6cb651a19`, är stabila. Instruktionens påstående "Stabilt ID" gäller alltså bara delvis.

**S5-16 NOT – Tre flikar i arbetsboken är tomma.**
- "Produktfält prognos och bud", "Z09D marknadsprofiler" och "Z09FG marknadsprofiler" har bara rubriker och inga rader.
- De nämns inte bland flikarna som saknas i JSON (instruktionen avsnitt 1).

**S5-17 NOT – Instruktionens sökvägar kontrollerades mot en tidigare commit.**
- Avsnitt 5 anger kontroll på `7a31c780`, men matrisen ligger i `0eb2ca44`.
- Jag kontrollerade alla 81 sökvägar igen på `0eb2ca44` med `git ls-files` och `ls`, och alla finns.
- `git grep -n "E2SE7A" -- lib/ediel` ger fortfarande inga träffar, som instruktionen förutser.

**S5-18 NOT – G4-16 är nu helkontrollerad.** Alla 81 CONTRL- och kuvertrader lästes mot T. Resultatet står i avsnitt 5.

## 5. CONTRL och kuvertet (rad 6556–6636), alla 81 rader

Raderna prövades mot T 24.A r7:

- §2.1–2.1.4 s. 12–18: CONTRL, kontroller, UNH, UCI, UNT och exempel;
- §2.2 s. 18–19: UNH-koder;
- §4.1–4.3 s. 23–26: UNA, UNB och UNZ;
- §5.2.3–5.2.5 s. 27–29: Application Reference, lokal tid och CONTRL med samma BPI.

| Del | Rader | Utfall |
|---|---|---|
| CONTRL UNB (0001–0035) | 6557–6574 | Stämmer: UNOB eller UNOC med 2 respektive 3; 0007 ZZ/14/ZZZ; lokal tid; 0020 unik; S005, 0029 och 0032 X; 0026 kopieras (s. 29); 0031 utelämnas (s. 25); 0035 enligt beslut Svk32. |
| CONTRL UNH, UCI, UNT och UNZ | 6575–6599 | Stämmer: CONTRL:2:2:UN:EDIEL2 (s. 12, 15); UCI 0020 kortas till 14 tecken (s. 16); 0083 är bara 1 eller 4 (s. 12, 16); 0085, 0013 och S011 X; UNT 3 (exemplen s. 18); UNZ 0036 = 1 och 0020 = egen UNB/0020. |
| CONTRL UNA | 6556 | Stämmer, men står i motsägelse till 6600–6605 (S5-08). |
| Kuvert UNB | 6606–6623 | Stämmer: UNOC krävs för PRODAT och UTILTS (s. 24); subadress används inte i UTILTS; lokal tid; 0031 = 1 och utelämnas i CONTRL; 0035 bara vid test. 0004, 0008, 0010 och 0014 är LUCKA, fast sändregeln är källbelagd (S5-09). |
| Kuvert UNH, UNT och UNZ | 6624–6636 | Stämmer: profilerna E2SE6A, E2SE7A, E2SE6B, E5SE5A, EDIEL2, E2SE5B och E2SE3B, och E2SE8A är inte giltig (T s. 19); UTILTS:D:02B och APERAK:D:04A (U s. 71 och 112); 0068 och S010 X med T §7.5. UNH/0062 och UNZ/0036 är LUCKA (L-Svk22), fast sändregeln är källbelagd (S5-09). |

Inget sakfel hittades. Kolumnerna Kontroll vid mottagning och Felkod i CONTRL-raderna har samma text i alla rader, en allmän regel för mottaget CONTRL. Det är riktigt men ger inget fältspecifikt stöd.

## 6. 27.A-raderna (50 stickprov)

- **Status.** 22 statusuppgifter kontrollerades mot tabellen i P27 §2.2 s. 17–24, och alla stämde. Exempel: 212, 216 och 326 är "–" i Z01, Z03, Z04, Z05 och Z08; 314 och 203 är R; 232 är R i Z08; 513 är R i Z13; 253 är D i Z05; 251 och 252 är "–" i Z14; 261 är "–" i Z05; 310 är "–" i Z08 och Z13.
- **Ingen kontroll enligt Bilaga 4.** Påståendena "Ingen kontroll (Bil. 4 s. 121)" bygger på gråmarkering i tabellen. Gråmarkeringen syns inte i textextraktet och kunde därför inte prövas (OSÄKER, ej räknad som fel).
- **Brister:**
  - V48-PROV-R03 är ingen regel (S5-04).
  - P27-E2SE7A-Z14VH-219 har bara etiketten "Antal siffror, gammal mätare".
  - Flera regler i "PRODAT 27A per undertyp" är vaga: "Behåll kvittensbedömning på rätt nivå" och "Följ basregelns mottagningsbeslut".
  - 8 av 50 är LUCKA bara på grund av L-Svk9 (S5-09).

## 7. JSON

| Kontroll | Utfall |
|---|---|
| Kan läsas | Alla 53 264 rader är giltig JSON. Okomprimerat är filen 99,99 MB och komprimerat 7,5 MB. |
| Antal | 53 264, samma som i metadata. Uppdelningen per säkerhetsnivå stämmer exakt med metadata (KÄLLA 48 236, LUCKA 3 341, BESLUT 1 268, HÄRLEDD 419). |
| Fält | Alla poster har exakt fälten i `meta.falt`, i samma ordning. |
| Unika ID | Ja, 0 dubbletter. |
| Överensstämmelse med xlsx | Fältkatalogen: alla 6 630 rader har samma ID, säkerhet och säkerhetsgrund som i xlsx. 40 slumpade byggflikar (5 664 rader): ID och säkerhet stämmer, och det finns inga rader i flikarna som saknas i JSON. |
| Överensstämmelse med csv | 0 avvikelser i ID och säkerhet. |
| Stabila ID | Delvis (S5-15). |
| Säkerhetsgrund | Avkortad i 43 % av posterna (S5-06). |
| Lucka-fältet | 11 poster har dubbletter (S5-13). |

## 8. JAMFORELSE_INSTRUKTION

- **Användbar för en agent?** Ja i struktur: fälttabellen, nivåerna med rapportutfall, arbetsgången och karta över kodställen är tydliga och rätt avgränsade. Nej i praktiken, tills S5-07 är rättad.
- **Säkerhetsnivåerna.** Avsnitt 3 lovar att KÄLLA är "uttryckligt i källan … med sida eller cell", och en avvikelse ska rapporteras som FEL. Med den felandel och de avkortade grunder som beskrivs ovan kommer en agent att rapportera falska FEL mot koden (S5-01–S5-06, S5-12). Instruktionen behöver en varning, eller så behöver matrisen rättas först.
- **Sökvägar.** Alla finns, se S5-17. Flik- och beslutshänvisningarna finns också: CONTRL, EDIFACT-kuvert, Segmentstruktur, UNSM-flikarna, D2, D12, E11, U-DUBB-01, E41, E42, E43, E53, U-APERAK-01, Svk19, Svk32 och Svk34.

## 9. Lucklistan

| Kontroll | Utfall |
|---|---|
| Varje LUCKA-rad pekar på en post | Ja. 3 341 av 3 341 har lucka-ID, och alla ID finns bland de 29 posterna. Inget ID i JSON saknas i listan. |
| Säkerhetsgrund och ID stämmer | Ja i alla LUCKA-rader. |
| Antalen i listan | Avviker för 5 poster (S5-13). |
| K-posternas koppling | Avviker (S5-11). |
| Finns svaret i källan (30 prov) | Regeln finns i källan i 15 av 30 (S5-10). Svar på de öppna frågorna hittades inte. |

## 10. Utlåtande

**INTE GODKÄND.**

Skälet: felandelen för KÄLLA är 11,3 % i stickprovet och troligen 15–20 % totalt. Gränsen är 2 %. Felen är systematiska och gäller tusentals rader, och instruktionen leder till att en agent rapporterar falska FEL. Fältkatalogen, CONTRL och kuvertet, 27.A-statusen och BESLUT-raderna håller däremot. Matrisen bör kunna godkännas efter följande rättelser och ett nytt stickprov:

1. **Omklassning av byggrader (S5-01, S5-03, S5-04).**
   - Rader med intern säkerhetsgrund (588) och rader vars eget statusfält är ÖPPEN, KÄLLÖPPEN, Syntetisk, Lokal eller BILATERAL (145) ska inte vara KÄLLA. De blir HÄRLEDD, BESLUT eller LUCKA.
   - Rader i "Acceptans och gränsfall", "Krav från kodflikar" och "… vNN"-flikarna prövas med samma regler.
   - Rubrik- och arkivrader tas bort ur regelposterna.
2. **Rätt regeltext (S5-02).** Hämta regeln och det förväntade beteendet från rätt kolumn, Källtext eller Källinnehåll, för de 672 rader som bara har en URL, de 282 + 171 + 8 rader med "Föreskrift", de tomma raderna och raderna med "Arkiv:". Det gäller särskilt "EIFS krav per paragraf" och "TGT Z04L LK celler".
3. **Hel säkerhetsgrund (S5-06).** Ta bort gränsen på 180 tecken, och se till att varje KÄLLA-rad har en sid- eller cellhänvisning.
4. **Gällande revision (S5-05).** KÄLLA ska hänvisa till gällande revision (U 25.A-5, T 24.A r7). Rader som bara stöds av U3 märks eller prövas om.
5. **JAMFORELSE_INSTRUKTION och filnamn (S5-07).** Rätta filnamnet i instruktionen, i `LUCKLISTA.md` och i inledningen till Fältkatalogen. Ersätt kodexemplet med:

   ```python
   import gzip, json
   P = [json.loads(l) for l in gzip.open('regler_v54.jsonl.gz', 'rt', encoding='utf-8')]
   ```

   Uppdatera också commit-hänvisningen till `0eb2ca44` (S5-17).
6. **LUCKA bara för det öppna (S5-08, S5-09, S5-10).** Fältregler med källa får säkerhetsnivå efter regeln, och lucka-ID:t står i kolumnen Lucka. Gör UNA lika för CONTRL och kuvertet. Rätta de LUCKA-rader som har svar i källan: S02/311 (23-DDQ-S02-S), Z02/323 och raderna V17 och V19.
7. **K-poster och antal (S5-11, S5-13).** Koppla K-03 till L654Q-raderna och K-04 till §3.6.18-raderna. Gör texten om K-poster i `LUCKLISTA.md` förenlig med att K-01 och K-02 är BESLUT. Ta bort dubbletterna i `lucka`, och räkna om antalen i listan.
8. **Element för CCI-fält (S5-12).** Visa värdeelementet (CAV/C889/7110) i kolumnen Element, eller lägg till en kolumn för värdeelementet.

Rättelserna S5-14–S5-16 är önskvärda men inget krav för att matrisen ska godkännas.

### Begränsningar

- Gråmarkeringen i Bilaga 4 syns inte i textextraktet, så påståendena "Ingen kontroll" kunde inte prövas.
- Källor som inte ingår i underlaget kunde inte prövas: EU 2023/1162 och 2026/855, eSett NBS och UN-katalogerna för UNSM-raderna.
- 116 rader i KÄLLA-stickprovet utan prövbar sidhänvisning lästes inte manuellt och räknas som rätt om inget maskinellt fel hittades. Felandelen 11,3 % är därför en undre gräns.
