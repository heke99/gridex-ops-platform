# Intygande: byggmatris v54 (2026-12-06, omgång 11)

Byggmatrisen `Ediel_regelmatris_Gridex_OPS_v54.xlsx` är klar för att bygga Gridex OPS i rollerna elhandelsföretag (DDQ) och energitjänsteföretag (DGI), Ediel-id 21660. Den maskinläsbara exporten är `regler_v54.jsonl.gz` och `regler_v54.csv.gz`.

## Vad som intygas

Varje rad har en säkerhetsnivå. Antalet rader per nivå:

| Nivå | Rader | Betydelse |
|---|---:|---|
| KÄLLA | 31 395 | Regeln står i Ediel-källan; dokument, sida eller cell och citat anges |
| HÄRLEDD | 7 291 | Entydig sammanläsning av angivna källor |
| BESLUT | 1 033 | Ägarens beslut inom det källan tillåter |
| GRIDEX | 850 | Gridex eget design- eller implementationskrav, inte en Ediel-regel |
| PROV | 5 164 | Provfall; kopplat till regel eller märkt med vad det prövar |
| INFO | 4 541 | Förklaring eller navigering |
| LUCKA | 303 | Tillfälligt val; finns i LUCKLISTA.md och i frågefilen |

Utanför avgränsningen DDQ/DGI: 3 156 rader med säkerheten UTANFÖR, flyttade till arkivfilen (fliken Utanför avgränsning) och `regler_v54_utanfor.jsonl.gz`. De ingår inte i bygget.

Granskningarna mätte följande felandelar:

- **KÄLLA:** 0 av 300 i slutgranskningen av omgång 8 och 1 av 150 i kontrollen av omgång 9 (rättat i omgång 10). I omgång 11 gav det egna stickprovet på nya KÄLLA-rader först 8 av 50 och sedan 4 av 50 fel (Gridex egna satser i källrader, sammanläsningar märkta KÄLLA, en rad utan citat). Felklasserna är rättade i hela materialet, och ett tredje, oberoende urval på 50 gav 0 fel (0 %, 95 % KI 0–7,1 %).
- **HÄRLEDD:** 0 av 150 och 0 av 80.
- **PROV-kopplingar:** 0 av 50 efter omgång 10.

Därutöver gäller:

- Fältkatalogen och R/D/O stämmer cell för cell mot "Uppgifter i PRODAT" och mot UTILTS §3.7.
- Alla maskinella kontroller ger 0 fel: länkar, tabeller, R/D/O, nivåer, LUCKA-poster, arkivering, triage, svar och exempel i handboken (KONTROLL_v54.md).

## Vad som inte intygas

- **LUCKA-rader (303):** de är inte styrkta till 100 %. Bygg enligt det tillfälliga valet; frågorna står i `FRAGOR_ATT_BESVARA_v54.md` (280 frågor).
- **Okopplade provfall (cirka 4 200):** de saknar uttrycklig koppling till en regel, men det står vad de prövar. Detta hindrar inte bygget.
- **Öppna frågor till Svenska kraftnät och Ei:** se LUCKLISTA.md, FRAGOR_KORT_v54.md och `../beslut/BREV_*`.
- **Ägarbeslut som återstår:** L-1a6 (92xxx-id), L-J1 (ESCO-data efter tillståndets slut) och L-J2 (bevarandetider). L-1a3 (start för energidelning) är besvarad i omgång 11.
- **Rättelser att begära hos Ediel:** K-01 till K-19 (K-07–K-19 nya i omgång 11, bland annat 50 MW i K-03, E90/E98 mellan svensk och engelsk version, ERC 41/42 i TGT 9.2.1 och 23-DGI/23-DDQ i TGT).
