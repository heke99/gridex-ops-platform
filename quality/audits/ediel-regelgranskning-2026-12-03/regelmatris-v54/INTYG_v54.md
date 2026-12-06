# Intygande: byggmatris v54 (2026-12-06, omgång 17)

Byggmatrisen `Ediel_regelmatris_Gridex_OPS_v54.xlsx` är klar för att bygga Gridex OPS i rollerna elhandelsföretag (DDQ) och energitjänsteföretag (DGI), och som Ediel-ombud, Ediel-id 21660. Den maskinläsbara exporten är `regler_v54.jsonl.gz` och `regler_v54.csv.gz`. Omgång 15 förde in ägarens svar på de 69 frågorna, omgång 16 rättade slutgranskningen av omgång 15, och omgång 17 rättar det som slutgranskningen av omgång 16 fann (`kontroll/SLUTGRANSKNING_v54_omg16.md`, utlåtande INTE GODKÄND).

## Vad som intygas

Varje rad har en säkerhetsnivå. Antalet rader per nivå:

| Nivå | Rader | Betydelse |
|---|---:|---|
| KÄLLA | 31 934 | Regeln står i Ediel-källan; dokument, sida eller cell och citat anges |
| HÄRLEDD | 7 661 | Sammanläsning av angivna källor. 201 av raderna är märkta "Gridex tolkning 2026-12-06 (…)": ägaren har inte gjort valet, och valet är Gridex tolkning av källan eller härlett där källorna går isär |
| BESLUT | 84 | Ägarens eget val inom det källan tillåter: Beslut 2026-12-05 (punkt med G eller Ä i `svar_2026-12-05.md`) eller ägarens svar 2026-12-06 där svaret innehåller valet (30 rader, märkta "Ägarens beslut 2026-12-06 (F-nnn)") |
| GRIDEX | 955 | Gridex eget design- eller implementationskrav, inte en Ediel-regel |
| PROV | 5 128 | Provfall; kopplat till regel eller märkt med vad det prövar |
| INFO | 4 522 | Förklaring, rubrik eller navigering |
| LUCKA | 10 | Parkerad 2027-post där svaret säger att något fortfarande saknas |

Utanför avgränsningen DDQ/DGI: 3 478 rader med säkerheten UTANFÖR (oförändrat sedan omgång 14), i arkivfilen (fliken Utanför avgränsning) och `regler_v54_utanfor.jsonl.gz`. De ingår inte i bygget.

Omgång 17: Omgång 17 rättar slutgranskningen av omgång 16 (`kontroll/SLUTGRANSKNING_v54_omg16.md`, R1–R7). 236 rader är ändrade. Nivåbyten: BESLUT → HÄRLEDD 16, BESLUT → INFO 3, HÄRLEDD → BESLUT 16. Helgflytt (S16-02): 36 HÄRLEDD-rader har en entydig regel för helgflytt; lag (1930:173) 2 § gäller frister i EIFS 2025:1 (Ei2, F-043), handbokens frister är branschregler som inte flyttas, och där tolkningen är öppen lägger Gridex sin egen åtgärd senast den ursprungliga dagen (ägarens svar 2026-12-05, Ei nr 2). Spärrlistan (S16-01): de 9 raderna följer Ediel-källan T 24.A r7 Bilaga A.3.2.1 (närmast föregående spärrlista och larm till administratören) enligt ägarens stående regel att källan gäller där ägarens svar avviker; de är HÄRLEDD, ägarens svar om paus är antecknat som avvikande, och konflikten mot CP-SVK v5 §4.4.7 c står kvar som rättelsepost R-11. Svk20 är BESLUT (F-063). Rader med samma text har samma nivå (S16-04), och "Beslut 2026-12-05 (X):" står inte längre i regeltexten i någon KÄLLA- eller HÄRLEDD-rad (S16-05).

Rättade påståenden från omgång 16 (R6):

- **"BESLUT används nu bara där ägaren själv har gjort valet" och "raderna om spärrlistan följer ägarens tillfälliga driftval Svk34" stämde inte.** Spärrlistans 9 rader (Svk34, E53, CERT-CRL-FEL, T-24, T-21-LUCKA, WD-07, RW-04, RW-04-SVAR, VW-12-SVAR) är nu HÄRLEDD: de följer Ediel-källan T enligt ägarens stående regel, och ägarens svar om paus avviker och förs inte in. De 9 rader som var inkonsekventa (S16-04) har nu samma nivå som raderna med samma text. Ägartexten för "Beslut 2026-12-05" är `../beslut/svar_2026-12-05.md` med G, Ä och A (ägarens val); `svar_2026-12-05_v4.md` är källkontrollen och avgör inte valet. Där ägarens svar avviker från Ediel-källan gäller källan (ägarens stående regel, `../beslut/verksamhetsbeslut_2026-12-05.md`). En rad är BESLUT när dess avgörande val, det som inte står i källan, står i ägarens G- eller Ä-text; annars är den KÄLLA eller HÄRLEDD. Efter omgång 17 är BESLUT bara rader där ägarens G- eller Ä-text eller ägarens svar 2026-12-06 innehåller valet.
- **"För 4 rader … bara källhänvisning" var underskattat.** Slutgranskningen fann 41 rader bland de 1 014 omklassade som saknade ett ordagrant citat ur källtexterna. I omgång 17 har 20 av dem fått ett ordagrant citat (raderna om helgflytt). 21 saknar det fortfarande: BESLUT 6, HÄRLEDD 12, KÄLLA 3; listan står under "Vad som inte intygas".
- **"Två granskare gick igenom alla 1 092 BESLUT-rader" var ofullständigt.** Granskarna A och B läste var sin halva (546 + 546 rader) utan överlapp, så ingen överensstämmelse mellan dem mättes. I omgång 17 lästes båda halvorna för de punkter där A och B hade bedömt olika (E2, E9, E26/Svk12, E30, E40/E44 och D14), och därefter alla HÄRLEDD-rader märkta Gridex tolkning med en D- eller E-punkt mot ägarens G/Ä-text; 16 rader blev BESLUT (Svk20 enligt F-063 och E40, E49, RT-11, D4, D11, D13, E3, E6, E12, E13, E20, E22, E38, E47, AP-UTILTS-A509 enligt ägarens G- eller Ä-text) och 7 BESLUT-rader blev HÄRLEDD (Svk12, E2, Z1518-K-F324-E37-Z18, Z18-F324-MODEL, V30-TID-KÄLLA-01, V30-TID-KÄLLA-03, V30-TID-KÄLLA-08).

## Faktiska resultat av stickprov och granskning

**Oberoende slutgranskning av omgång 16** (`kontroll/SLUTGRANSKNING_v54_omg16.md`, `random.Random(20261217)`):

- **KÄLLA (de 802 omklassade):** 0 fel av 100 (0,0 %, 95 % KI 0,0–3,6 %); 1 av 100 med gränsfallet Svk40. Gränsen är 2 %.
- **HÄRLEDD (de 212 omklassade):** 5 fel av 50 (10,0 %, 95 % KI 3,3–21,8 %); 9 av 50 med gränsfallen. Gränsen är 3 %. Felen var fyra frister som sade emot sig själva om helgflytt och Svk20. Båda felklasserna är rättade i hela populationen i omgång 17 (S16-02: 36 rader, S16-03: Svk20 och 8 rader med F-063 i grunden), och gränsfallen E40, E49, V30-TID-KÄLLA-02/-10 och V31-KOM-108/-120 är rättade.
- **BESLUT (alla 87):** 9 rader var inte ägarens val (spärrlistan), 9 var inkonsekventa och 3 var rubrikrader. Alla 21 är rättade i omgång 17.

**Eget stickprov i omgång 17:** 40 HÄRLEDD-rader (slumpvis med `random.Random(20261218)` ur de 259 rader som är HÄRLEDD efter omgång 17 och som ändrats i omgång 16 eller 17, dragna efter alla rättelser) lästes rad för rad mot källtexten, ägarens text, slutgranskningens felbegrepp och citatet: **0 fel av 40** (0,0 %, 95 % KI 0,0–8,8 %). Gränsen är 3 %. Punktskattningen ligger under gränsen; stickprovet är för litet för att statistiskt visa att felandelen i hela populationen är under 3 %. Anmärkningar (inga fel): CERT-PER-BOLAG har samma mening två gånger, VP-07 har kvar historiktext om ett ersatt driftval, och Svk18 har Gridex uppskattade starttid i samma rad. En provdragning före den sista harmoniseringen (R4) visade att E47, E6 och E22 återgav ägarens Ä-text men var märkta Gridex tolkning; den felklassen rättades i hela populationen innan stickprovet drogs. Bedömningen per rad står i `kontroll/STICKPROV_omg17.tsv`.

**Tidigare stickprov:** omgång 16:s eget stickprov (0 fel av 40) kontrollerades inte rad för rad av slutgranskningen. Omgång 15:s stickprov gav enligt slutgranskningen 6 fel av 40. Omgång 13: KÄLLA 0 av 50 och HÄRLEDD 0 av 30.

Därutöver gäller:

- Fältkatalogen och R/D/O stämmer cell för cell mot "Uppgifter i PRODAT" och mot UTILTS §3.7.
- Alla maskinella kontroller ger 0 fel (KONTROLL_v54.md). Bland dem: ingen HÄRLEDD-rad har kvar Ei2-meningen om framflyttning, och ingen rad säger både "Helgflytt: nej" och att åtgärden får vidtas nästa vardag; ingen KÄLLA- eller HÄRLEDD-rad har "Beslut 2026-12-05 (X)" utan "härlett" i regeltexten; ingen rad säger "ägarens tillfälliga driftval Svk34"; spärrlisteraderna är HÄRLEDD och anger T, ägarens stående regel och R-11; Svk20 är BESLUT (F-063); rader med samma E30-, E9- och D14-text har samma nivå; nya citat finns ordagrant i källtexterna.
- De maskinella kontrollerna kan inte avgöra om en rad avgör en källkonflikt som ingen har avgjort. Det fångas bara av läsning, som i slutgranskningen och stickproven ovan.

## Vad som inte intygas

- **LUCKA-rader (10):** de hör till de parkerade 2027-posterna P-06, P-08, P-11, P-12, P-13 i `PARKERAT_2027_v54.md`. Bygg inte regeln förrän det som saknas finns.
- **Rader utan ordagrant källcitat (21 av de 41 som slutgranskningen fann):** BESLUT: D4, E6, E22, E38, E40, RT-11; HÄRLEDD: E1, FT-17-LUCKA, H-7.5.1-09, L654Q-EXAKT, R-Z01-X-002-LUCKA, RT-05, Svk26, Svk28, V31-KOM-076, V31-KOM-078-LUCKA, Z1314-K-TRANS-SWAPPED, Z1518-K-F226-ORIGINAL-NOTFOUND; KÄLLA: EIFS26-8-05, N27-04, VF-05. BESLUT-raderna citerar ägarens text; för KÄLLA-raderna finns källan inte lokalt (EIFS 2026:8, ETG 2026-10-27) eller sammanfattar raden flera exempel; HÄRLEDD-raderna har sidhänvisning eller ägarens svar som citat. Utanför de omklassade raderna är citaten inte prövade i hela materialet.
- **Gridex tolkning (201 rader):** ägaren har inte gjort valet. Ägaren kan bekräfta eller ändra valen; listan står i `kontroll/RATTADE_RADER_omg16.tsv` och `kontroll/RATTADE_RADER_omg17.tsv` (märkning "Gridex tolkning").
- **Helgflytt:** lag (1930:173) 2 § tillämpas på fristerna i EIFS 2025:1 som Gridex tolkning (Ei2). Ägaren skrev att tillämpningen på varje enskild marknadsfrist behöver Ei-besked; därför lägger Gridex sin egen åtgärd senast den ursprungliga dagen.
- **Stickprovens precision:** inget av stickproven är stort nog för att statistiskt visa att felandelen understiger gränserna; de visar punktskattningarna ovan.
- **Okopplade provfall (cirka 4 100):** de saknar uttrycklig koppling till en regel, men det står vad de prövar. Detta hindrar inte bygget.
- **Rubrikrader:** 85 KÄLLA-rader från delningen i omgång 11 vars regeltext var en rubrik har fått källans mening tillagd (S12-03). 85 sådana rader har ett citat som består av flera delar eller tabellceller och har kvar rubriken; sakinnehållet står i citatet.
- **Gridex-satser i äldre KÄLLA- och HÄRLEDD-rader:** rader som inte rättats i omgång 11–17 kan ha kvar satser som "Bedöm syntaktiskt giltig extra uppgift …" (slutgranskningen S11-07). Sakinnehållet stämmer men felklassen är inte rättad i hela materialet.
- **Rättelser att begära hos Ediel:** R-01–R-15 i `RATTELSER_TILL_EDIEL_v54.md`. Där ägarens svar anger vilken källa som gäller följer matrisen den. För R-08 (fält 530a i S07) följer matrisen Gridex tolkning, och för R-11 (spärrlistan) följer den Ediel-anvisningen T enligt ägarens stående regel. Handlingarna är inte rättade.
- **Hänvisningen H §4.2.2 (F-035):** rättelsen står bara i `kontroll/AGARSVAR_INFORDA_omg15.tsv`, eftersom frågans rader ligger i arkivet.
