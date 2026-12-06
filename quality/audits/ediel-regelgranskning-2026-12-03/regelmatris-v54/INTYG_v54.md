# Intygande: byggmatris v54 (2026-12-06, omgång 16)

Byggmatrisen `Ediel_regelmatris_Gridex_OPS_v54.xlsx` är klar för att bygga Gridex OPS i rollerna elhandelsföretag (DDQ) och energitjänsteföretag (DGI), och som Ediel-ombud, Ediel-id 21660. Den maskinläsbara exporten är `regler_v54.jsonl.gz` och `regler_v54.csv.gz`. Omgång 15 förde in ägarens svar på de 69 frågorna. Omgång 16, den sista rättelseomgången, rättar det som slutgranskningen av omgång 15 fann (`kontroll/SLUTGRANSKNING_v54_omg15.md`).

## Vad som intygas

Varje rad har en säkerhetsnivå. Antalet rader per nivå:

| Nivå | Rader | Betydelse |
|---|---:|---|
| KÄLLA | 31 934 | Regeln står i Ediel-källan; dokument, sida eller cell och citat anges |
| HÄRLEDD | 7 661 | Entydig sammanläsning av angivna källor, eller Gridex tolkning av källan där varken källan eller ägaren avgör valet (216 rader, märkta "Gridex tolkning 2026-12-06 (F-nnn)") |
| BESLUT | 87 | Ägarens eget val inom det källan tillåter: Beslut 2026-12-05, eller ägarens svar 2026-12-06 där svaret innehåller valet (29 rader, märkta "Ägarens beslut 2026-12-06 (F-nnn)") |
| GRIDEX | 955 | Gridex eget design- eller implementationskrav, inte en Ediel-regel |
| PROV | 5 128 | Provfall; kopplat till regel eller märkt med vad det prövar |
| INFO | 4 519 | Förklaring eller navigering |
| LUCKA | 10 | Parkerad 2027-post där svaret säger att något fortfarande saknas |

Utanför avgränsningen DDQ/DGI: 3 478 rader med säkerheten UTANFÖR (oförändrat i omgång 15 och 16), i arkivfilen (fliken Utanför avgränsning) och `regler_v54_utanfor.jsonl.gz`. De ingår inte i bygget.

Omgång 16: Omgång 16 rättar slutgranskningen av omgång 15 (`kontroll/SLUTGRANSKNING_v54_omg15.md`, R1–R6). 1076 rader är ändrade; 1052 av dem har fått ny nivå, ny märkning eller ny regeltext, och 24 har bara fått ägarens svar F-018 i grunden. Nivåbyten: BESLUT → HÄRLEDD 212, BESLUT → KÄLLA 802, HÄRLEDD → BESLUT 7, KÄLLA → BESLUT 2, KÄLLA → HÄRLEDD 1. BESLUT används nu bara där ägaren själv har gjort valet: Beslut 2026-12-05 eller "Ägarens beslut 2026-12-06 (F-nnn)" (29 rader). Där ägarens svar inte innehåller valet är raden HÄRLEDD och grunden börjar med "Gridex tolkning 2026-12-06 (F-nnn)" (216 rader). Raderna om spärrlistan följer ägarens tillfälliga driftval Svk34 (BESLUT), det svenska kravet på Z04L inom 24 timmar gäller från 2027-01-01 (ägarens svar F-018), och S07-delen av fält 530a är Gridex tolkning (T §7.5).

Två granskare gick igenom alla 1 092 BESLUT-rader (A och B, 546 var) och avgjorde om ägaren själv har gjort valet. Utfall som förts in: KÄLLA 802 (regeln står i källan; granskarens citat), Gridex tolkning 210 (HÄRLEDD; granskarna föreslog GRIDEX för 45 av dem, men uppdraget anger HÄRLEDD med märkningen Gridex tolkning), rättade mot ägarens text 13 (8 enligt granskarna och 5 F-016-rader med samma text, harmoniserade), och 67 står kvar som BESLUT (66 OK och V32-S-01-LUCKA, harmoniserad med de tre andra F-011-raderna). Där granskarens källa bara var en hänvisning har ordagranna citat hämtats ur källtexterna; för 4 rader (E1, EIFS26-8-05, N27-04, H-7.5.1-09) finns källan inte lokalt eller sammanfattar raden flera exempel, och de har bara källhänvisning.

## Faktiska resultat av stickprov och granskning

**Oberoende slutgranskning av omgång 15** (`kontroll/SLUTGRANSKNING_v54_omg15.md`, stickprov ur hela matrisen med `random.Random(20261206)`):

- **KÄLLA:** 1 fel av 100 (1,0 %, 95 % KI 0,03–5,4 %). Gränsen är 2 %. Felet var Svk34 (ägarens tillfälliga driftval med nivån KÄLLA); raden är BESLUT efter omgång 16.
- **HÄRLEDD:** 1 fel av 50 (2,0 %, 95 % KI 0,05–10,6 %). Gränsen är 3 %. Felet var Svk38 (det svenska kravet på Z04L angavs från 2026-12-31); raden gäller från 2027-01-01 efter omgång 16.
- Båda punktskattningarna ligger under gränserna, men stickprovens storlek räcker inte för att statistiskt visa att felandelen i hela matrisen ligger under gränserna.
- **De 84 rader som infördes i omgång 15:** 8 hade fel nivå (KÄLLA 1 av 6, HÄRLEDD 7 av 21): FP-04-LUCKA, T-21-LUCKA, T-24, WD-07, R-S07-530a-001, V43-I02, V47-I02-LUCKA och V36-WIRE-K06. Dessutom var märkningen "ägarens beslut" missvisande i BESLUT-rader där ägaren inte har gjort kodvalet, och två rader (Z1518-K-F226-ORIGINAL-NOTFOUND och KRAV-7E88640-LUCKA) gick emot ägarens text. Allt detta är rättat i omgång 16 (212 rader BESLUT → HÄRLEDD, varav 210 med märkningen Gridex tolkning; 11 BESLUT-rader står kvar med rättad text).

**Omgång 15:s eget stickprov** redovisades som 0 fel av 40. Det stämmer inte: rad 36–40 i `kontroll/STICKPROV_omg15.tsv` är K-12-rader som inte hör till de 84, så stickprovet omfattade 35 införda rader och 5 K-12-rader. Slutgranskningen fann bland de 40 raderna fel nivå i 4 (FP-04-LUCKA, R-S07-530a-001, WD-07 och V47-I02-LUCKA) och missvisande märkning i 2 (Z1518-K-F226-ORIGINAL-NOTFOUND och KRAV-7E88640-LUCKA): **6 fel av 40** (15,0 %, 95 % KI 7,1–29,1 %). Det resultatet ersätter "0 fel av 40".

**Stickprovet i omgång 13:** KÄLLA 0 fel av 50 (0,0 %, 95 % KI 0,0–7,1 %) och HÄRLEDD 0 fel av 30 (0,0 %, 95 % KI 0,0–11,4 %). 78 av de 80 raderna är oförändrade sedan dess: V48-U02 ändrades i omgång 15 från HÄRLEDD till BESLUT (K-12, ägarens beslut F-063), och V27-E-K10 finns inte längre i exporten. Bedömningen per rad står i `kontroll/STICKPROV_omg13.tsv`.

**Eget stickprov i omgång 16:** 40 av de 1076 ändrade raderna (slumpvis med `random.Random(20261216)`: 15 av granskarnas BESLUT-rader – KÄLLA 8, Gridex tolkning 5, rättade mot ägaren 2 – och 25 av övriga ändrade rader; nivå efter omgång 16: BESLUT 7, HÄRLEDD 24, KÄLLA 9) lästes rad för rad mot ägarens svar, kontrollen av svaret, slutgranskningen och källhänvisningen: **0 fel av 40** (0,0 %, 95 % KI 0,0–8,8 %). Bedömningen per rad står i `kontroll/STICKPROV_omg16.tsv`.

Därutöver gäller:

- Fältkatalogen och R/D/O stämmer cell för cell mot "Uppgifter i PRODAT" och mot UTILTS §3.7.
- Alla maskinella kontroller ger 0 fel (KONTROLL_v54.md). Bland dem: varje rad som infördes i omgång 15 har den nivå och märkning som omgång 16 anger; ingen KÄLLA- eller HÄRLEDD-rad säger "enligt ägarens beslut"; varje rad märkt Gridex tolkning är HÄRLEDD med källa och citat; ingen rad säger längre att F-018 står som fråga; raderna om spärrlistan hänvisar till Svk34 och R-11; LUCKA finns bara i parkerade P-poster; arkivfilen och flyttlistan är orörda.
- De maskinella kontrollerna kan inte upptäcka att en rad avgör en källkonflikt som ingen har avgjort. Det fångas bara av läsning, som i slutgranskningen och stickproven ovan.

## Vad som inte intygas

- **LUCKA-rader (10):** de hör till de parkerade 2027-posterna P-06, P-08, P-11, P-12, P-13 i `PARKERAT_2027_v54.md`. Bygg inte regeln förrän det som saknas finns.
- **Rader med bara källhänvisning (4):** E1, EIFS26-8-05, N27-04, H-7.5.1-09. Citatet kunde inte hämtas lokalt (EIFS 2026:8, ETG 2026-10-27) eller raden sammanfattar flera exempel eller tabellrader.
- **Gridex tolkning (216 rader):** valet står varken entydigt i källan eller i ägarens svar. Ägaren kan bekräfta eller ändra valen; listan står i `kontroll/RATTADE_RADER_omg16.tsv` (märkning "Gridex tolkning").
- **Stickprovens precision:** inget av stickproven är stort nog för att statistiskt visa att felandelen understiger 2 %; de visar punktskattningarna ovan.
- **Okopplade provfall (cirka 4 100):** de saknar uttrycklig koppling till en regel, men det står vad de prövar. Detta hindrar inte bygget.
- **Rubrikrader:** 85 KÄLLA-rader från delningen i omgång 11 vars regeltext var en rubrik har fått källans mening tillagd (S12-03). 85 sådana rader har ett citat som består av flera delar eller tabellceller och har kvar rubriken; sakinnehållet står i citatet.
- **Gridex-satser i äldre KÄLLA- och HÄRLEDD-rader:** rader som inte rättats i omgång 11–16 kan ha kvar satser som "Bedöm syntaktiskt giltig extra uppgift …" (slutgranskningen S11-07). Sakinnehållet stämmer men felklassen är inte rättad i hela materialet.
- **Rättelser att begära hos Ediel:** R-01–R-15 i `RATTELSER_TILL_EDIEL_v54.md`. Där ägarens svar anger vilken källa som gäller följer matrisen den. För R-08 (fält 530a i S07) och R-11 (spärrlistan) anger svaret inte vilken källa som har företräde: matrisen följer där Gridex tolkning (R-08) respektive ägarens tillfälliga driftval Svk34 (R-11). Handlingarna är inte rättade.
- **Hänvisningen H §4.2.2 (F-035):** rättelsen står bara i `kontroll/AGARSVAR_INFORDA_omg15.tsv`, eftersom frågans rader ligger i arkivet. Ingen aktiv rad hänvisar till §4.2.3 för regeln om Z09B och APERAK.
