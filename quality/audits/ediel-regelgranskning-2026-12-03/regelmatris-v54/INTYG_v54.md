# Intygande: byggmatris v54 (2026-12-06, omgång 14)

Byggmatrisen `Ediel_regelmatris_Gridex_OPS_v54.xlsx` är klar för att bygga Gridex OPS i rollerna elhandelsföretag (DDQ) och energitjänsteföretag (DGI), och som Ediel-ombud, Ediel-id 21660. Den maskinläsbara exporten är `regler_v54.jsonl.gz` och `regler_v54.csv.gz`. Omgång 13 var den sista rättelseomgången; omgång 14 rensar bara frågelistan.

## Vad som intygas

Varje rad har en säkerhetsnivå. Antalet rader per nivå:

| Nivå | Rader | Betydelse |
|---|---:|---|
| KÄLLA | 31 129 | Regeln står i Ediel-källan; dokument, sida eller cell och citat anges |
| HÄRLEDD | 7 436 | Entydig sammanläsning av angivna källor |
| BESLUT | 1 033 | Ägarens beslut inom det källan tillåter |
| GRIDEX | 958 | Gridex eget design- eller implementationskrav, inte en Ediel-regel |
| PROV | 5 128 | Provfall; kopplat till regel eller märkt med vad det prövar |
| INFO | 4 519 | Förklaring eller navigering |
| LUCKA | 91 | Tillfälligt val; varje rad pekar på exakt en post i frågelistan (N, P eller R) |

Utanför avgränsningen DDQ/DGI: 3 478 rader med säkerheten UTANFÖR (3 156 från omgång 11, 32 från omgång 12, 278 från omgång 13 och 12 från omgång 14), i arkivfilen (fliken Utanför avgränsning) och `regler_v54_utanfor.jsonl.gz`. De ingår inte i bygget.

Frågelistan (omgång 14): De 69 frågorna i omgång 13 är klassade: A (behövs nu) 26, B (2027) 14, C (rättelse) 15 och D (hör inte hit) 14. Avvikelse från utgångspunkten: F-028 är A, inte B (S17 och S18 är transaktionstyperna för datadelning, Z1xV och Z1xVH, som gäller i dag). Delfrågor som flyttats: delfrågan om S19 i Z15C (F-014) är parkerad som P-03, och delfrågan om passerat Z09F i F-020 hör till F-025 (N-15). Frågelistan har 26 frågor som behövs nu (N-01–N-26), 15 parkerade 2027-poster (P-01–P-15) och 15 rättelser (R-01–R-15). Luckrader till D-frågor: 7 är GRIDEX (Gridex val: F-020, F-023, F-038, F-042, F-047; en av dem är en ny rad för AI- och BI-listor) och 12 är flyttade till arkivet som UTANFÖR (F-013, F-033, F-035, F-040, F-048, F-050, F-052, F-053); F-024 hade inga luckrader.

Det egna stickprovet i omgång 13 (raderna har inte ändrats i omgång 14) lästes rad för rad mot källtexten:

- **KÄLLA:** 0 fel av 50 (0,0 %, 95 % KI 0,0–7,1 %).
- **HÄRLEDD:** 0 fel av 30 (0,0 %, 95 % KI 0,0–11,4 %).
- Bedömningen per rad står i `kontroll/STICKPROV_omg13.tsv`.

Därutöver gäller:

- Fältkatalogen och R/D/O stämmer cell för cell mot "Uppgifter i PRODAT" och mot UTILTS §3.7.
- Alla maskinella kontroller ger 0 fel (KONTROLL_v54.md). Bland dem: varje LUCKA-rad pekar på exakt en post (N, P eller R); B-raderna har texten "2027, parkerad (P-nn)"; inga luckrader finns kvar för frågor i klass D; frågelistan har bara klass A.

## Vad som inte intygas

- **LUCKA-rader (91):** de är inte styrkta till 100 %. Bygg enligt det tillfälliga valet. 42 rader väntar på svar på frågorna i `FRAGOR_NU_v54.md` (26 frågor), 39 är parkerade till 2027 (`PARKERAT_2027_v54.md`) och 10 väntar på rättelser (`RATTELSER_TILL_EDIEL_v54.md`).
- **Okopplade provfall (cirka 4 100):** de saknar uttrycklig koppling till en regel, men det står vad de prövar. Detta hindrar inte bygget.
- **Rubrikrader:** 85 KÄLLA-rader från delningen i omgång 11 vars regeltext var en rubrik har fått källans mening tillagd (S12-03). 85 sådana rader har ett citat som består av flera delar eller tabellceller och har kvar rubriken; sakinnehållet står i citatet.
- **Gridex-satser i äldre KÄLLA- och HÄRLEDD-rader:** rader som inte rättats i omgång 11–13 kan ha kvar satser som "Bedöm syntaktiskt giltig extra uppgift …" (slutgranskningen S11-07). Sakinnehållet stämmer men felklassen är inte rättad i hela materialet.
- **Rättelser att begära hos Ediel:** R-01–R-15 i `RATTELSER_TILL_EDIEL_v54.md` (K-01–K-03, K-06 och K-08–K-18). Rättelseposterna K-04, K-05 och K-07 har inga LUCKA-rader och ingår inte i brevet.
