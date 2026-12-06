# Intygande: byggmatris v54 (2026-12-06, omgång 15)

Byggmatrisen `Ediel_regelmatris_Gridex_OPS_v54.xlsx` är klar för att bygga Gridex OPS i rollerna elhandelsföretag (DDQ) och energitjänsteföretag (DGI), och som Ediel-ombud, Ediel-id 21660. Den maskinläsbara exporten är `regler_v54.jsonl.gz` och `regler_v54.csv.gz`. Omgång 15 för in ägarens svar på de 69 frågorna.

## Vad som intygas

Varje rad har en säkerhetsnivå. Antalet rader per nivå:

| Nivå | Rader | Betydelse |
|---|---:|---|
| KÄLLA | 31 135 | Regeln står i Ediel-källan; dokument, sida eller cell och citat anges |
| HÄRLEDD | 7 455 | Entydig sammanläsning av angivna källor |
| BESLUT | 1 092 | Ägarens beslut inom det källan tillåter (Beslut 2026-12-05, eller ägarens svar 2026-12-06 med källan som tolkas) |
| GRIDEX | 955 | Gridex eget design- eller implementationskrav, inte en Ediel-regel |
| PROV | 5 128 | Provfall; kopplat till regel eller märkt med vad det prövar |
| INFO | 4 519 | Förklaring eller navigering |
| LUCKA | 10 | Parkerad 2027-post där svaret säger att något fortfarande saknas |

Utanför avgränsningen DDQ/DGI: 3 478 rader med säkerheten UTANFÖR (oförändrat i omgång 15), i arkivfilen (fliken Utanför avgränsning) och `regler_v54_utanfor.jsonl.gz`. De ingår inte i bygget.

Ägarens svar (omgång 15): Ägaren har besvarat alla 69 frågor (2026-12-06). Kontrollen av svaren gav 46 STÄMMER med uttrycklig källa, 17 STÄMMER som Gridex tolkning, 6 DELVIS och 0 STÄMMER INTE. 81 luckrader är stängda: KÄLLA 6, HÄRLEDD 18 och BESLUT 57 ("Ägarens beslut 2026-12-06 (F-nnn)"). 34 av BESLUT-raderna hör till frågor med uttrycklig källa men gäller just den punkt som kontrollen anger som Gridex beslut (oftast kodvalet). LUCKA före och efter: 91 → 10; kvar är bara raderna i de parkerade 2027-posterna P-06, P-08, P-11, P-12, P-13, där svaret säger att något fortfarande saknas. Tre GRIDEX-rader till D-frågor (OM-06-LUCKA, VS-4306, V49-SE-R-AGENT) har fått källregel (HÄRLEDD), och 12 rader under K-12 följer ägarens beslut F-063 (R-09; två av dem är BESLUT). DELVIS-svaren är rättade enligt kontrollen (F-006, F-037, F-039, F-040, F-055, F-064), och hänvisningarna §3.5 → §3.3 och H §4.2.2 (F-035) är rättade. Rättelseposterna R-01–R-15 står kvar som brev till Ediel; matrisen följer den källa svaret anger. Inga frågor som behövs nu är obesvarade.

Eget stickprov i omgång 15: 40 av de införda raderna (slumpvis, stratifierat: KÄLLA 4, HÄRLEDD 15, BESLUT 20, PROV 1) lästes rad för rad mot kontrollen av svaren och källhänvisningen: **0 fel av 40** (0,0 %, 95 % KI 0,0–8,8 %). En avvikelse i giltigheten (P27-PF-Z04A-260-LUCKA, slutdatum 2027-06-30) hittades och rättades före slutbedömningen. Bedömningen per rad står i `kontroll/STICKPROV_omg15.tsv`.

Stickprovet i omgång 13 (raderna har inte ändrats sedan dess):

- **KÄLLA:** 0 fel av 50 (0,0 %, 95 % KI 0,0–7,1 %).
- **HÄRLEDD:** 0 fel av 30 (0,0 %, 95 % KI 0,0–11,4 %).
- Bedömningen per rad står i `kontroll/STICKPROV_omg13.tsv`.

Därutöver gäller:

- Fältkatalogen och R/D/O stämmer cell för cell mot "Uppgifter i PRODAT" och mot UTILTS §3.7.
- Alla maskinella kontroller ger 0 fel (KONTROLL_v54.md). Bland dem: varje införd rad har rätt nivå, märkning och källa; frågor som kontrollen bedömt som Gridex tolkning är alltid BESLUT; LUCKA finns bara i parkerade P-poster; arkivfilen och flyttlistan är orörda.

## Vad som inte intygas

- **LUCKA-rader (10):** de hör till de parkerade 2027-posterna P-06, P-08, P-11, P-12, P-13 i `PARKERAT_2027_v54.md`. Bygg inte regeln förrän det som saknas finns.
- **Stickprovets precision:** 40 rader ger en övre konfidensgräns på 8,8 %; stickprovet visar därför inte statistiskt att felandelen bland alla införda rader understiger 2 %, bara att inget fel hittades bland de lästa.
- **Okopplade provfall (cirka 4 100):** de saknar uttrycklig koppling till en regel, men det står vad de prövar. Detta hindrar inte bygget.
- **Rubrikrader:** 85 KÄLLA-rader från delningen i omgång 11 vars regeltext var en rubrik har fått källans mening tillagd (S12-03). 85 sådana rader har ett citat som består av flera delar eller tabellceller och har kvar rubriken; sakinnehållet står i citatet.
- **Gridex-satser i äldre KÄLLA- och HÄRLEDD-rader:** rader som inte rättats i omgång 11–15 kan ha kvar satser som "Bedöm syntaktiskt giltig extra uppgift …" (slutgranskningen S11-07). Sakinnehållet stämmer men felklassen är inte rättad i hela materialet.
- **Rättelser att begära hos Ediel:** R-01–R-15 i `RATTELSER_TILL_EDIEL_v54.md`. Matrisen följer den källa ägarens svar anger, men handlingarna är inte rättade.
