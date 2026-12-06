# Intygande: byggmatris v54 (2026-12-06, omgång 12)

Byggmatrisen `Ediel_regelmatris_Gridex_OPS_v54.xlsx` är klar för att bygga Gridex OPS i rollerna elhandelsföretag (DDQ) och energitjänsteföretag (DGI), Ediel-id 21660. Den maskinläsbara exporten är `regler_v54.jsonl.gz` och `regler_v54.csv.gz`.

## Vad som intygas

Varje rad har en säkerhetsnivå. Antalet rader per nivå:

| Nivå | Rader | Betydelse |
|---|---:|---|
| KÄLLA | 31 282 | Regeln står i Ediel-källan; dokument, sida eller cell och citat anges |
| HÄRLEDD | 7 444 | Entydig sammanläsning av angivna källor |
| BESLUT | 1 033 | Ägarens beslut inom det källan tillåter |
| GRIDEX | 991 | Gridex eget design- eller implementationskrav, inte en Ediel-regel |
| PROV | 5 165 | Provfall; kopplat till regel eller märkt med vad det prövar |
| INFO | 4 547 | Förklaring eller navigering |
| LUCKA | 110 | Tillfälligt val; varje rad pekar på en fråga i frågefilen |

Utanför avgränsningen DDQ/DGI: 3 188 rader med säkerheten UTANFÖR (3 156 från omgång 11 och 32 från omgång 12), i arkivfilen (fliken Utanför avgränsning) och `regler_v54_utanfor.jsonl.gz`. De ingår inte i bygget.

Det egna stickprovet i omgång 12 lästes rad för rad mot källtexten:

- **Rader med RÄTTA eller ny KÄLLA i omgång 12:** det slutliga urvalet (urval 4) gav 1 fel av 60 (1,7 %, 95 % KI 0,3–8,9 %). Före det gav urval 1 och 2 vardera 2 fel av 60 (3,3 %); felklasserna (KÄLLA för en sammanläsning, egen slutsats i en KÄLLA-rad) rättades i alla rader som ändrats i omgång 11 och 12, och urval 3 avbröts när ett fel i den egna rättelsen av testcellerna hittades och rättades.
- **HÄRLEDD:** 1 fel av 40 (2,5 %, 95 % KI 0,4–12,9 %); felet är rättat.
- Felandelarna ligger under gränserna 2 % och 3 %, men de övre gränserna i konfidensintervallen gör det inte. Bedömningen per rad står i `kontroll/STICKPROV_omg12.tsv`.

Därutöver gäller:

- Fältkatalogen och R/D/O stämmer cell för cell mot "Uppgifter i PRODAT" och mot UTILTS §3.7.
- Alla maskinella kontroller ger 0 fel (KONTROLL_v54.md), bland dem: varje LUCKA-rad pekar på exakt en fråga, testcellerna har cellens eget värde, inga rader strider mot K-12, K-16 eller K-19 och texten om utelämnat fält 242 (S11-05) ger 0 träffar i matrisen, arkivet och exporterna.

## Vad som inte intygas

- **LUCKA-rader (110):** de är inte styrkta till 100 %. Bygg enligt det tillfälliga valet; frågorna står i `FRAGOR_ATT_BESVARA_v54.md` (67 frågor).
- **Okopplade provfall (cirka 4 200):** de saknar uttrycklig koppling till en regel, men det står vad de prövar. Detta hindrar inte bygget.
- **Gridex-satser i äldre KÄLLA- och HÄRLEDD-rader:** omgång 11 och 12 har flyttat Gridex-satser till egna GRIDEX-rader bara i rader som triagerats eller omlästs. Äldre rader (bland annat "Bedöm syntaktiskt giltig extra uppgift …", slutgranskningen S11-07) har kvar sådana satser; sakinnehållet stämmer men felklassen är inte rättad i hela materialet.
- **Ej genomfört ur rättelselistan:** punkt 12 (två GRIDEX-rader som är Ediel-regler och sju delvisa) och punkt 13 (behandlingen av de 101 raderna från nätägarens TGT-blad, kvarvarande S01/S04/S06/S08-rader och skälet för V34-PROFIL-*-DDQ) kräver beslut och är inte genomförda; se KONTROLL_v54.md.
- **Rättelser att begära hos Ediel:** K-01 till K-19; frågorna står i avsnitt 5 i frågefilen.
