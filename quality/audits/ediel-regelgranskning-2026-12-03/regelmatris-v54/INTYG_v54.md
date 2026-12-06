# Intygande: byggmatris v54 (2026-12-06, omgång 13)

Byggmatrisen `Ediel_regelmatris_Gridex_OPS_v54.xlsx` är klar för att bygga Gridex OPS i rollerna elhandelsföretag (DDQ) och energitjänsteföretag (DGI), Ediel-id 21660. Den maskinläsbara exporten är `regler_v54.jsonl.gz` och `regler_v54.csv.gz`. Omgång 13 är den sista rättelseomgången.

## Vad som intygas

Varje rad har en säkerhetsnivå. Antalet rader per nivå:

| Nivå | Rader | Betydelse |
|---|---:|---|
| KÄLLA | 31 129 | Regeln står i Ediel-källan; dokument, sida eller cell och citat anges |
| HÄRLEDD | 7 436 | Entydig sammanläsning av angivna källor |
| BESLUT | 1 033 | Ägarens beslut inom det källan tillåter |
| GRIDEX | 951 | Gridex eget design- eller implementationskrav, inte en Ediel-regel |
| PROV | 5 128 | Provfall; kopplat till regel eller märkt med vad det prövar |
| INFO | 4 519 | Förklaring eller navigering |
| LUCKA | 109 | Tillfälligt val; varje rad pekar på en fråga i frågefilen |

Utanför avgränsningen DDQ/DGI: 3 466 rader med säkerheten UTANFÖR (3 156 från omgång 11, 32 från omgång 12 och 278 från omgång 13), i arkivfilen (fliken Utanför avgränsning) och `regler_v54_utanfor.jsonl.gz`. De ingår inte i bygget.

Det egna stickprovet i omgång 13 lästes rad för rad mot källtexten. Alla rader i urvalet är ändrade i omgång 11, 12 eller 13 och har inte ingått i slutgranskningen av omgång 12 eller i stickprovet för omgång 12:

- **KÄLLA:** 0 fel av 50 (0,0 %, 95 % KI 0,0–7,1 %); 28 rader stämmer i sak men har en anmärkning, oftast att regeltexten är en rubrik eller att citatet inte täcker allt.
- **HÄRLEDD:** 0 fel av 30 (0,0 %, 95 % KI 0,0–11,4 %); 14 rader har en anmärkning.
- Felandelarna ligger under gränserna 2 % och 3 %. Med 50 respektive 30 rader ligger de övre gränserna i konfidensintervallen över 2 % och 3 %; för det behövs större urval. Bedömningen per rad står i `kontroll/STICKPROV_omg13.tsv`.

Därutöver gäller:

- Fältkatalogen och R/D/O stämmer cell för cell mot "Uppgifter i PRODAT" och mot UTILTS §3.7.
- Alla maskinella kontroller ger 0 fel (KONTROLL_v54.md). Bland dem: varje LUCKA-rad pekar på exakt en fråga; alla rader med 24-timmarsregeln för leverantörsbytet har giltig från 2026-12-31 och, när de har citat, citatet ur EU 2026/855 art. 12, och tredagarsregeln har giltig till 2026-12-30 (K-19); inga rader strider mot K-12 eller K-16.
- Rättelselistan i slutgranskningen av omgång 12 är genomförd, liksom punkt 12 och 13 i slutgranskningen av omgång 11.

## Vad som inte intygas

- **LUCKA-rader (109):** de är inte styrkta till 100 %. Bygg enligt det tillfälliga valet; frågorna står i `FRAGOR_ATT_BESVARA_v54.md` (69 frågor).
- **Okopplade provfall (cirka 4 100):** de saknar uttrycklig koppling till en regel, men det står vad de prövar. Detta hindrar inte bygget.
- **Rubrikrader:** 85 KÄLLA-rader från delningen i omgång 11 vars regeltext var en rubrik har fått källans mening tillagd (S12-03). 85 sådana rader har ett citat som består av flera delar eller tabellceller och har kvar rubriken; sakinnehållet står i citatet.
- **Gridex-satser i äldre KÄLLA- och HÄRLEDD-rader:** rader som inte rättats i omgång 11–13 kan ha kvar satser som "Bedöm syntaktiskt giltig extra uppgift …" (slutgranskningen S11-07). Sakinnehållet stämmer men felklassen är inte rättad i hela materialet.
- **Rättelser att begära hos Ediel:** K-01 till K-19; frågorna står i avsnitt 5 i frågefilen.
