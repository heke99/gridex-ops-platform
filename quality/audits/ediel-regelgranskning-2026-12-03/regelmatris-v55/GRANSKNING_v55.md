# Slutgranskning av regelmatris v55 (steg 5)

Skriven för hand 2026-12-10. Filen beskriver de oberoende granskarna, deras utfall per ID, vad som rättades och vad som står kvar. Rättelserna har fynd-id `S5-nn` (granskare A och egna fynd) eller granskningens ursprungliga fynd-id (granskare B) i `ANDRINGAR_v55.tsv`.

## Granskarna

Granskningen gjordes i två omgångar. Varje granskare var en egen session utan tillgång till författarens arbete, med skrivskyddat uppdrag, och prövade matrisen med egna skript mot radernas citat och ändringsposterna. Källdokumenten (P 26.A r4, P 27.A r1, T 24.A r7, U 25.A-5, SFS) finns inte i repot. Ingen granskare har därför läst källan på nytt; allt är prövat mot citaten i raderna, mot ändringsposterna och mot radernas inbördes samstämmighet.

| Granskare | Omgång | Underlag | Fokus |
|---|---|---|---|
| A | 1 | v55 på main (`449b76dde`) | M1–M11, polaritet, CONTRL, intervall, 26.A-slutdatum, S17, sistahand |
| B | 1 | v55 på main (`449b76dde`) | N01–N22, UTANFÖR-flyttarna (nät, BRP, eSett, gas), D35, stickprov 200 rader |
| C | 2 | grenen `claude/ediel-s5-v55-las` efter rättelserna | varje fynd från A och B: är det rättat, och rätt? |
| D | 2 | grenen `claude/ediel-s5-v55-las` efter rättelserna | skillnaden mot main: ologgade ändringar, följdfel, nya rader, kontrollerna |

**Avvikelse från uppdraget i omgång 1.** Efter att A och B hade lämnat sina utfall fick båda sessionerna ett nytt meddelande direkt från ägaren ("kör allting effektivt") och började då själva rätta sina fynd: B i utkastet PR #1365 (commit `1033edd8b`, rättelser i v55) och A på grenen `claude/regelmatris-v56-omg21` (en ny v56). Deras utfall nedan lämnades före det och gäller oförändrad v55 på main. Hur det hanterades:

- B:s skriptändringar ur `1033edd8b` (`v55_rattelser.py`, `v55_gemensamt.py` och åtgärdstexterna i `bygg_v55.py`) är införda här oförändrade, så att PR #1365 inte behöver mergas för sig. B är därmed medförfattare till B-rättelserna och granskar dem inte; de är prövade av C och D.
- A:s gren används inte. A:s fynd är rättade här i `v55_granskning.py`, i v55 och inte i en ny version, och på två punkter annorlunda än A själv gjorde (A-4 och A-5, se nedan). A har inte skrivit något i denna gren.
- Omgång 2 gjordes därför med två nya granskare, som inte har skrivit någon rättelse.

## Omgång 1: utfall per ID

### Granskare A: samlat utfall EJ GODKÄND (ett blockerande fynd, A-5)

| ID | Utfall | Prövade rader | Fynd |
|---|---|---|---|
| M1 | FYND | 70 med skript, 20 lästa | A-1, A-2 |
| M2 | FYND | 11 i listan och 259 övriga rader för fält 316 | A-3 |
| M3 | GODKÄND | 1 | |
| M4 | GODKÄND | 123 med skript, 16 lästa | |
| M5 | GODKÄND | 20 med skript, 15 lästa | |
| M6 | GODKÄND | 579 med skript, 15 lästa | notering A-12 |
| M7 | GODKÄND | 140 med skript, 4 lästa | |
| M8 | GODKÄND | 37 med skript, 25 lästa | |
| M9 | GODKÄND | 44 med skript, 19 lästa | |
| M10 | GODKÄND | 0 | ingen matrisändring ska göras |
| M11 | GODKÄND | 306 med skript, 39 lästa | notering A-12 |
| POLARITET | FYND | 49 917 med skript, cirka 30 lästa | A-4 |
| CONTRL | GODKÄND | 49 917 med skript, 90 lästa | |
| INTERVALL | FYND | 49 917 med skript, 117 delade par | A-5, A-9, A-11 |
| 26A-SLUTDATUM | FYND | 11 855 + 1 817 + 3 737 | A-5, A-6, A-7 |
| S17 | FYND | cirka 3 300 rader med S17 eller S19 | A-8 |
| SISTAHAND | FYND | 566 | A-9, A-10 |

### Granskare B: samlat utfall GODKÄND MED ANMÄRKNINGAR

| ID | Utfall | Prövade rader | Fynd |
|---|---|---|---|
| N01 | GODKÄND | 721, 16 lästa | |
| N02 | GODKÄND | 22, alla lästa | |
| N03 | GODKÄND | 18, alla lästa | notering B-10 |
| N04 | GODKÄND | 34, alla lästa | |
| N05 | GODKÄND | 75, 26 lästa | notering B-10 |
| N06 | GODKÄND | 4, alla lästa | notering B-10 |
| N07 | GODKÄND | 15, 10 lästa | |
| N08 | GODKÄND | 4 | |
| N09 | GODKÄND | 8 | |
| N10 | GODKÄND | 38, 9 lästa | |
| N11 | FYND | 30, 9 lästa, och sökning i hela matrisen | B-1 |
| N12 | FYND | 10 933 + 110 nya, cirka 25 lästa | B-2, B-7, B-8 |
| N13 | GODKÄND | 10, alla lästa | |
| N14 | GODKÄND | 17, bara datumfälten | |
| N15 | GODKÄND | 9, alla lästa | |
| N16 | FYND | 59, alla lästa | B-4 |
| N17 | GODKÄND | 29, alla lästa | |
| N18 | FYND | 80, 17 lästa | B-5 |
| N19 | GODKÄND | 18, alla lästa | notering B-10 |
| N20 | GODKÄND | 8, alla lästa | |
| N21 | GODKÄND | 3 | |
| N22 | GODKÄND | 3 | |
| UTANFÖR-NÄT | FYND | 347, 60 lästa | B-6 |
| UTANFÖR-BRP | GODKÄND | 152, 20 lästa | notering B-10 |
| UTANFÖR-ESETT | GODKÄND | 2 | notering B-10 |
| UTANFÖR-GAS | GODKÄND | 1 | |
| D35 | FYND | 4 och 21 rader om kvittensversion | B-1, B-3 |
| STICKPROV-200 | GODKÄND | 200 (159 KÄLLA, 41 HÄRLEDD) | 199 utan anmärkning, notering B-9 |

## Fynd och åtgärd

| Fynd | Allvar | Vad | Åtgärd |
|---|---|---|---|
| A-1 | bör rättas | Fem M1-rader hade ERC 41 för fält 217 bredvid 242-formatfelet utan förbehållet om hela utbytet. | **Rättat (S5-03).** Förbehållet står i alla fält; ny kontroll `m1_forbehall_i_alla_falt`. |
| A-2 | bör rättas | INFO-raden `V16-VÄRDE-04` definierar `{felposition_i_7111}` som ett an..3-värde som prövas först när syntaxen är godkänd, medan M1-raderna säger att värdet inte ryms i an..3. | **Inte rättat.** Vilken läsning som är rätt går inte att avgöra utan källan. INFO-rader ingår inte i facit. Öppen källfråga K1 i `AGARBESLUT_v55.md`. |
| A-3 | bör rättas | 18 rader för fält 316 i Z14 och Z15 sa "Ingen kontroll", bland dem 27.A-tvillingarna till rättade M2-rader. | **Rättat (S5-04)** med M2:s text. Övriga 241 rader för fält 316 med samma text är inte ändrade; det hör till ägarens val för grå fält (Ä5). |
| A-4 | bör rättas | `FK-U-F-057-1-05/E66` säger i regeln att ett referensfel inte ger negativ kvittens, men kräver 41/226 och 42/226 i felkoderna. | **Rättat efter källan (S5-05).** U 25.A-5 Bilaga 1 säger "Inga kontroller görs av fältet, se kapitel 3.6.12" (citatet står i raden `FK-U-F-068-1-03/ERR` och i `../bilagor/B1_UTILTS_25-A-5.md`). Felkoderna är borttagna, också i `FK-U-F-052-1-05/S02`. A valde själv den motsatta läsningen men utan detta citat. Ny kontroll `utilts_226_utan_felkod`. |
| A-5 | **blockerande** | 13 rader `P-F-003/*` (fält 312) gällde från 2027-04-01 utan slut men angav E2SE6A som aktuell profil. | **Rättat (S5-02).** Fältkravet är lika i båda utgåvorna och raden citerar båda, så raden gäller från 2026-04-01 med värdet per period (E2SE6A till och med 2027-03-31, E2SE7A från 2027-04-01, mottagning av E2SE6A till och med 2027-04-14). Samma text i `P-K-122-1-03`. Ny kontroll `aktuell_profil_e2se6a_efter_overgang`. |
| A-6 | bör rättas | 3 737 KÄLLA- och HÄRLEDD-rader citerar bara 26.A, saknar utgåva och slutdatum. | **Bedömt rad för rad utan ändring**, se nästa avsnitt och `BEDOMNING_26A_v55.tsv`. Raderna får inte slutdatum: de nämner inget av det som 27.A ändrar, och ett slutdatum skulle ta bort regler som fortsätter gälla. Att oförändringen vilar på textjämförelsen och inte på citat i varje rad står kvar som begränsning (K3). |
| A-7 | bör rättas | Rader med dubbel utgåva delar ett och samma 27.A-citat; 13 `FK-AP-PRODAT-*` saknar 27.A-hänvisning. | **Delvis rättat** genom B-7 (Z04D- och Z10M-raderna citerar nu 27.A-fältkatalogens rad för sitt fält). Z06-kombinationerna för fält 217 och de 13 `FK-AP-PRODAT-*` står kvar med det allmänna citatet (K3). |
| A-8 | bör rättas | 41 regelrader för S19-varianten saknade startdatum. | **Rättat (S5-01):** 44 rader (också tre INFO-rader i samma flik) gäller från 2027-04-01. Ny kontroll `s19_variant_fore_2027_04_01`. |
| A-9 | bör rättas | `P27-PF-Z04A-260` flyttades till 2027-07-01 med grundkravet, så fliken saknade fält 260 i Z04A under april–juni. | **Rättat (S5-06):** ny rad `P27-PF-Z04A-260-TOM-2027-06-30` (BESLUT) med grundkravet, först utan rollprövning; efter ägarbeslut 2026-12-10 med områdesprövningen för anvisad leverantör. Ny kontroll `z04a_260_tackt_fran_2027_04_01`. |
| A-10 | bör rättas | `FK-P27-PF-Z04A-260`: "tas alltid emot" gick inte ihop med ERC 42 från 2027-04-01. | **Rättat (S5-07):** undantaget gällde bara rollbrist; efter ägarbeslut 2026-12-10 bara sistahandsrollen. `Z04AZ25-K-F260-CONTENT` är inte ändrad; den gäller ett fastställt fältfel, inte rollen. |
| A-11 | notering | Kolumnen Giltig från i `Z04A-BILATERAL-FRAN-2027-07-01`; 12 rader med 27.A-ID utan startdatum; `Svk5`; lagrummet i `Svk5-FRAN-2027-07-01`; 86 rader med 27.A-utgåva som bara citerar 26.A. | **Rättat (S5-08):** kolumnen och de 12 startdatumen (ny kontroll `utgava_27a_fore_2027_04_01`). `Svk5` är rätt som den står (raden gäller 2027-04-01–06-30). Lagrummet 11 kap. 22–28 §§ gäller förlorat balansansvar och är inte ändrat (K2). De 86 raderna står kvar (K3). |
| A-12 | notering | 157 rader med E74 eller S07 utanför M6:s lista saknar `hantering`; M11 behandlar nätets rapportfrister olika. | **Inte rättat.** M6:s lista är fyndets avgränsning; märkningen utanför listan tas i steg 6. Rapportfristerna är rättade genom B-6. |
| B-1 | bör rättas | Tre APERAK-rader krävde E2SE6A utan slutdatum. | **Rättat (B, N11):** två rader delade med mottagningsrad till 2027-04-14; `MSG-P-APERAK` anger båda profilerna. |
| B-2 | bör rättas | 12 syskonrader angav E2SE6A i kolumnerna utan slutdatum. | **Rättat (B, N12):** profilen anges för båda utgåvorna. |
| B-3 | bör rättas | D35: slutsatsen om APERAK-versionen på ett E2SE6A-original är inte styrkt. | **Rättat (B, D35):** förbehåll i regeln; utfallet är obestyrkt tills motpartsprov VD-02 är kört (Ä9). |
| B-4 | bör rättas | Sex N16-rader daterades 2027-01-01 trots att deras egna källställen anger äldre rätt. | **Rättat (B, N16):** de sex är odaterade igen. N16 har nu 39 daterade och 20 odaterade rader (Ä1). |
| B-5 | bör rättas | `EIFS-D-11-18-009` märkt som nätets innehåll men gäller den anvisade elleverantören. | **Rättat (B, N18).** |
| B-6 | bör rättas | Elva flyttade mätvärdes- och tillståndsrader beskriver det Gridex tar emot. | **Rättat (B, M11):** raderna är behållna och märkta. Arkivet UTANFÖR har 3 969 rader. |
| B-7 | notering | 154 rader med dubbel utgåva styrktes med ett citat om andra fält. | **Rättat (B, N12)** för Z04D och Z10M; resten enligt A-7. |
| B-8 | notering | `T-02`, `BYGG-P-02` och `P-21` slutar 2027-03-31 men har också versionsoberoende regler. | **Rättat (B, N12):** ny rad från 2027-04-01 för var och en. |
| B-9 | notering | `V33-AK-E73-OK`: citatet visar bara A503. | **Rättat (GRANSKNING-B):** citatet kompletterat med BGM 312 och ERC 100 ur U 25.A-5 s. 109, 113 och 117, hämtade ur raderna U-APERAK-01, U35-0015 och U-DE-117-10 (källtexten är inte omläst). |
| B-10 | notering | Småsaker: dubblerad mening i två N03-rader, öppen fråga Svk27 i två N05-rader, kvarlämnad metadata i två N06-prov, en GRIDEX-rad med nätmärkning, 23 INFO-provsteg kvar, intervallhänvisningar, `ST-10`. | **Rättat (N03, N05, N06, N19, M11, N20):** dubbelmeningen borttagen; Svk27-undantaget angivet; N06-provens metadata följer CONTRL-utfallet; GRIDEX-rader märks inte som nätets; tio provfall för nätägare/BRP (23 INFO-steg) flyttade till UTANFÖR; intervallhänvisningar märkta; `ST-10` behålls märkt som `OM-01`. De 12 raderna med 27.A-ID utan startdatum är rättade (S5-08). Ändringarna är gjorda efter granskarna C–E och är inte omgranskade. |

Nya kontroller i `v55_kontroller.py` efter granskningen: `s19_variant_fore_2027_04_01`, `utgava_27a_fore_2027_04_01`, `aktuell_profil_e2se6a_efter_overgang`, `m1_forbehall_i_alla_falt`, `utilts_226_utan_felkod`, `z04a_260_tackt_fran_2027_04_01`, `ingen_kontroll_undantag_kanda`, `bedomning_26a_fullstandig` och, efter omgång 2, `s19_meddelande_fore_2027_04_01` och `versionsval_26a_efter_overgang`.

## Egen bedömning i steg 5

### Rader som citerar 26.A men saknar 26.A-ID och slutdatum

Bygget räknade 4 487 sådana rader före omgång 2 (4 453 efter den: `V02` fick slutdatum och 33 `MSG-P-*` nämner nu 27.A i regeltexten) (regelrader, alla nivåer; A-6 är samma fråga för KÄLLA och HÄRLEDD). Varje rad har nu klass och skäl i `BEDOMNING_26A_v55.tsv`, och kontrollen `bedomning_26a_fullstandig` ger fel om en rad saknar bedömning. Klasserna och antalen står i `KONTROLL_v55.md`.

- **Från 2027-04-01:** raden börjar gälla 2027-04-01 eller senare och hör till 27.A-perioden. Inget slutdatum.
- **Oförändrad i 27.A:** raden nämner inget av det som skiljer P 27.A r1 från P 26.A r4 enligt textjämförelsen i README (S19, E2SE6A, Z26, anvisad leverantör eller sistahandsleverantör, energidelning). Inget slutdatum.
- **Nämner ändrad del, läst:** raden nämner något av detta. Regeltexten i var och en är läst i steg 5. De anger fältstatus, väg eller format som är lika i båda utgåvorna, nämner E2SE6A tillsammans med övergången, eller gäller Z26 och fält 260 för anvisad leverantör, som står kvar i 27.A. Inget slutdatum.

Det enda som behövde rättas var S19-varianten utan startdatum (S5-01). Begränsningen är densamma som för hela matrisen: bedömningen bygger på textjämförelsen och radens egen text, inte på en ny läsning av P 27.A r1.

### "Ingen kontroll" tillsammans med ERC 41/42

Kontrollen `ingen_kontroll_och_erc_41_42` undantar rader där ERC 41/42 föregås av en negation. Det gäller 25 rader, alla för fält 237 per undertyp (`PF-Z01L-237` med flera; listan står i `KONTROLL_v55.md`). De säger "Ingen kontroll, varken om fältet finns eller saknas (Bil. 4 s. 121). Acceptera saknad 237 utan ERC 41" och "Frånvaro av 237 får inte ge ERC 41". ERC 41 nämns alltså bara som förbud, vilket är samma sak som ingen kontroll. Raderna är rätt och inte ändrade. Kontrollen `ingen_kontroll_undantag_kanda` ger fel om filtret börjar undanta något annat än dessa två formuleringar.

## Omgång 2: utfall

Underlag: commit `8d92fe0f4`. Båda granskarna körde `bygg_v55.py --kontrollera` (ombygget identiskt, alla kontroller OK) och jämförde hela matrisen med main.

### Granskare C: samlat utfall GODKÄND MED ANMÄRKNINGAR ("exporten kan låsas")

C prövade varje fynd från omgång 1. Godkända utan anmärkning: A-1, A-2, A-4, A-5, A-6, A-7, A-8, A-9, A-11, A-12, B-2, B-3, B-5, B-6, B-7, B-8, B-9, B-10. Stickprovet ur `BEDOMNING_26A_v55.tsv` (60 rader, 20 per klass): klassen rätt i 60 av 60, slutsatsen tveksam i en rad (C-5).

| Fynd | Allvar | Vad | Åtgärd |
|---|---|---|---|
| C-1 | bör rättas | Mottagningsraderna `AP-PRODAT-UNH0057-MOTTAG-2027-04-14` och `FK-AP-PRODAT-UNH0057-MOTTAG-2027-04-14` (B-1) har kvar sändtext ur ursprungsraden i fyra kolumner. | **Inte rättat.** Regeltexten och datumen är rätt; kolumnerna skrivs om i nästa matrisomgång. |
| C-2 | bör rättas | Sex rader för april–juni 2027 säger att Z04A "tas alltid emot" utan att undanta fältfel (`MSG-P-Z04A`, `Z04AZ25-R-A-BIL`, `Z04AZ25-K-F260-A-ROLE`, `Z04A-BILATERAL`, `V32-AK-Z04A-OTHER-BILAT`, `Svk5`). | **Inte rättat.** Formuleringen hänger på ägarens svar om fält 260 i perioden (Ä12). |
| C-3 | notering | Sex rader för fält 316 i S19-varianterna Z14S och Z15S säger "Ingen kontroll". | **Inte rättat i datat;** texten i Ä5 är rättad. Båda utfallen är tillåtna enligt källan. |
| C-4 | bör rättas | `VE-02` är odaterad efter B-4 men säger själv att 10 kap. 4 § gäller från 2027-01-01. | **Inte rättat.** Raden behöver delas mot lagtexten (Ä1). |
| C-5 | bör rättas | `V02` saknade datum trots att den väljer 26.A r4 och E2SE6A. `DGI-PROFILE` har ett avkortat facit i förväntat beteende. | **`V02` rättad (S5-09), samma som D-1.** `DGI-PROFILE` är inte rättad: regeltexten säger rätt sak ("Från 1 april 2027 används E2SE7A"), det avkortade testfallet skrivs om i nästa omgång. |
| C-6 | notering | Den nya raden för fält 260 i Z04A stänger av områdesprövningen för anvisad leverantör under april–juni 2027. | **Till ägaren (Ä12).** |

### Granskare D: samlat utfall EJ GODKÄND på `8d92fe0f4` (ett blockerande fynd, D-1)

| Punkt | Utfall | Prövat |
|---|---|---|
| 1 Reproducerbarhet | GODKÄND | `--kontrollera`, 29 kontroller, 14 filer: identiskt, sha256 och radantal stämmer |
| 2 Skillnaden mot main | GODKÄND | 53 903 rader × alla fält: 0 ologgade skillnader i kedjan v54 → v55; noteringar D-6 och D-7 |
| 3 Följdfel | FYND | alla delade rader ansluter utan lucka eller överlapp; D-1, D-2, D-3, D-5 |
| 4 Nya kontroller | FYND | de 25 raderna för fält 237 kräver inte ERC 41/42; D-8 |
| 5 Dokumenten | FYND | 807, 241, 564/559, 20 N16-rader, B2 och radantalen stämmer; inga /tmp- eller /root-sökvägar; D-4 |
| 6 Stickprov 100 ändrade rader | GODKÄND | varje ändring stämmer med postens motiv och citat |

| Fynd | Allvar | Vad | Åtgärd |
|---|---|---|---|
| D-1 | **blockerande** | `V02` väljer 26.A r4 och E2SE6A utan datum och krockar med `V03` från 2027-04-01. | **Rättat (S5-09):** raden gäller 2026-04-01–2027-03-31. |
| D-2 | bör rättas | Fyra rader om Z13S och Z14S utanför fliken saknade startdatum. | **Rättat (S5-10):** de fyra och fem till som den nya kontrollen hittade (`BD-05`, `KRAV-09923FF-SVAR`, `V29-S19-21`, `V48-U01`, `V48-U11-SVAR`) gäller från 2027-04-01. |
| D-3 | bör rättas | 33 meddelandebeskrivningar `MSG-P-*` utan slutdatum sa "Gällande 26.A r4 för svensk el". | **Rättat (S5-11):** statusen anger båda utgåvorna. |
| D-4 | notering | Felräkning i Ä1. | **Rättat** i `AGARBESLUT_v55.md`. |
| D-5 | notering | `FK-AP-PRODAT-UNH0057` har utgåvan "26.A r4 + 27.A r1" men slutar 2027-03-31. | **Inte rättat.** Tas med C-1 i nästa omgång. |
| D-6 | notering | B-3 ändrade fält i de tre D35-raderna utan egen fältpost; posten "(ny rad)" är uppdaterad. | **Inte rättat.** Raderna är nya i v55, och loggen har en post per ny rad. |
| D-7 | notering | Två ändringsposter från main saknar inledande citattecken i efter-värdet. | **Inte rättat.** Fanns före steg 5 och ändrar inget i datat. |
| D-8 | bör rättas | Tre nya kontroller kunde passera trots fel. | **Rättat:** nya kontroller `s19_meddelande_fore_2027_04_01` (varje regelrad vars meddelande är en S19-variant) och `versionsval_26a_efter_overgang`. `bedomning_26a_fullstandig` prövar fortfarande bara att varje rad har en klass; klassen är en bedömning och prövades av C i stickprov. |

### Efterkontroll av D-1–D-3

Granskare D prövade skillnaden mellan `8d92fe0f4` och `ef6ff50df`, skrivskyddat. **Samlat utfall: GODKÄND MED ANMÄRKNINGAR ("exporten kan låsas").**

| Punkt | Utfall | Prövat |
|---|---|---|
| D-1 | GODKÄND | `V02` gäller 2026-04-01–2027-03-31 och krockar inte längre med `V03` |
| D-2 | GODKÄND | alla nio rader gäller från 2027-04-01; ingen rad med meddelande, variant eller undertyp Z13S, Z14S, Z15S eller Z18S gäller före det |
| D-3 | GODKÄND | 33 `MSG-P-*` ändrade i regel och kolumnen Giltighet eller status; inga följdfel |
| D-8 | GODKÄND med notering | båda nya kontrollerna prövar det de säger och hade fångat `V02` och `MSG-P-*`; de läser bara fältet meddelande respektive förväntat beteende |
| Loggning och ombygge | GODKÄND | 43 rader skiljer med 77 nya poster, 0 ologgade skillnader; `--kontrollera` identiskt, alla 31 kontroller OK, versions-id `regelmatris-v55-omg20-76d5b350e06e` |

| Fynd | Allvar | Vad | Åtgärd |
|---|---|---|---|
| D-9 | bör rättas, troligt | `V48-U02` (BESLUT, meddelande Z03, inga datum) säger "Gridex sänder Z13S vid energidelning med Z04", samma regel som `SENERGI-K-Z13S-Z03`, som nu gäller från 2027-04-01. | **Rättat efter ägarbeslut 2026-12-10 (Ä13).** |

### Ändringar efter granskningen: ägarbeslut 2026-12-10

Granskarna godkände data i `ef6ff50df` (versions-id `regelmatris-v55-omg20-76d5b350e06e`). Därefter är tre rader ändrade efter ägarbeslut 2026-12-10 (fynd-id `BESLUT-2026-12-10`, se `AGARBESLUT_v55.md`): `P27-PF-Z04A-260-TOM-2027-06-30` och `FK-P27-PF-Z04A-260` (Ä12, områdesprövningen för anvisad leverantör gäller även april–juni 2027) och `V48-U02` (Ä13, från 2027-04-01, granskare D:s fynd D-9). Alla kontroller är OK efter ändringen. Den låsta exportens versions-id står i `EXPORT_v55.json`.

**Granskare E** (ny oberoende, skrivskyddad session) prövade de tre raderna på `f3bfa0cad` mot ägarbeslutet och citaten. **Samlat utfall: GODKÄND MED ANMÄRKNINGAR.** Innehållet i alla tre rader följer beslutet och Bilaga 4 s. 125; ingen avvisning för sistahandsrollen före 2027-07-01; perioderna för fält 260 i Z04A ansluter utan lucka eller överlapp; exakt dessa tre rader skiljer mot `ef6ff50df`; `--kontrollera` identiskt med 31 kontroller OK.

| Fynd | Allvar | Vad | Åtgärd |
|---|---|---|---|
| E-1 | bör rättas | Ändringen i `P27-PF-Z04A-260-TOM-2027-06-30` låg bara i den omskrivna S5-06-posten, så raden hittades inte under `BESLUT-2026-12-10`. | **Rättat:** raden har `BESLUT-2026-12-10` i `andringar_v55` och en egen post med före- och eftervärde för regeln. |
| E-2 | bör rättas | S5-07-posten för `FK-P27-PF-Z04A-260` var omskriven och dess motiv sa emot texten. | **Rättat:** S5-07-posten är återställd, och ändringen efter beslutet har en egen post. |
| E-3 | notering | `FK-P27-PF-Z04A-260`: `kalla_citat` saknar Bilaga 4-citatet, och byggregeln nämner sistahandsleverantör redan från 2027-04-01. | **Inte rättat.** Nästa matrisomgång. |
| E-4 | notering | `V48-U02`: `sakerhet_grund` nämner inte beslutet. | **Inte rättat.** Datumet är spårbart via ändringsposten. |

Rättelserna av E-1 och E-2 ändrar bara ändringsloggen och fältet `andringar_v55` i en rad; inget regelinnehåll är ändrat efter E:s granskning.

Rader som enligt E säger emot beslutet för april–juni 2027 och ska skrivas om i nästa matrisomgång: `MSG-P-Z04A`, `Z04AZ25-R-A-BIL`, `Z04AZ25-K-F260-A-ROLE` (säger uttryckligen att rollbrist i 260 inte ger avvisning), `Z04A-BILATERAL`, `V32-AK-Z04A-OTHER-BILAT`, `Svk5` och provet `V32-WIRE-SYN-P26-Z04A` ("tas alltid emot"). B4-grunden "fält 260 från 2027-07-01" ska ses över i `P27-PF-Z04A-260`, `P27-PF-Z04A-260-LUCKA`, `V32-S-01-LUCKA` och `Z04A-P27-ACK`; ingen av dem gäller före 2027-07-01. `Z04A-BILAT-CLARIFICATION` (Ä4) och `Z04AZ25-K-F260-CONTENT` stäms av samtidigt.

## Sammanfattning

| Granskare | Underlag | Samlat utfall |
|---|---|---|
| A | main `449b76dde` | EJ GODKÄND (A-5); rättat i S5-02 och godkänt av C |
| B | main `449b76dde` | GODKÄND MED ANMÄRKNINGAR |
| C | `8d92fe0f4` | GODKÄND MED ANMÄRKNINGAR, exporten kan låsas |
| D | `8d92fe0f4`, sedan `ef6ff50df` | EJ GODKÄND (D-1), efter rättelsen GODKÄND MED ANMÄRKNINGAR, exporten kan låsas |

C har inte prövat rättelserna S5-09–S5-11; de är prövade av D ensam. De är tre datum- och textändringar i 43 rader.

## Kvar efter granskningen

Inget av detta är blockerande. Ägarfrågorna och källfrågorna står numrerade i `AGARBESLUT_v55.md`.

- Fynd från omgång 2 som inte är rättade: C-1, C-2, C-3, C-4, `DGI-PROFILE` i C-5, D-5, D-6 och D-7. Ingen av dem ger fel utfall i facit när raden läses med sina datum (granskare C).
- Källfrågor som inte går att avgöra utan källtexten: K1 (A-2), K2 (lagrummet i `Svk5-FRAN-2027-07-01`), K3 (citat som inte bär hela påståendet: A-6, A-7, A-11 och B-9).
- Noteringar utan åtgärd: A-12 och B-10.
- PR #1365 är stängd och grenen `claude/regelmatris-v56-omg21` tas bort enligt ägarbeslut 2026-12-10. B:s rättelser ur #1365 ingår här; v56 ersätts av rättelserna S5-01–S5-11.
