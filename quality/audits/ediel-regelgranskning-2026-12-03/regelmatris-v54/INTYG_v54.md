# Intygande: byggmatris v54 (2026-12-06)

Byggmatrisen `Ediel_regelmatris_Gridex_OPS_v54.xlsx` är klar för att bygga Gridex OPS i rollerna elhandelsföretag (DDQ) och energitjänsteföretag (DGI), Ediel-id 21660. Den maskinläsbara exporten är `regler_v54.jsonl.gz` och `regler_v54.csv.gz`.

## Vad som intygas

Varje rad har en säkerhetsnivå. Antalet rader per nivå:

| Nivå | Rader | Betydelse |
|---|---:|---|
| KÄLLA | 32 798 | Regeln står i Ediel-källan; dokument, sida eller cell och citat anges |
| HÄRLEDD | 7 129 | Entydig sammanläsning av angivna källor |
| BESLUT | 1 076 | Ägarens beslut inom det källan tillåter |
| GRIDEX | 476 | Gridex eget design- eller implementationskrav, inte en Ediel-regel |
| PROV | 5 115 | Provfall; kopplat till regel eller märkt med vad det prövar |
| INFO | 5 170 | Förklaring eller navigering |
| LUCKA | 1 511 | Tillfälligt val; finns i LUCKLISTA.md |

Granskningarna mätte följande felandelar:

- **KÄLLA:** 0 av 300 i slutgranskningen av omgång 8, och 1 av 150 i kontrollen av omgång 9. Felet är rättat i omgång 10, liksom 81 rader med samma fel.
- **HÄRLEDD:** 0 av 150 och 0 av 80.
- **PROV-kopplingar:** 0 av 50 efter omgång 10.

Därutöver gäller:

- Fältkatalogen och R/D/O stämmer cell för cell mot "Uppgifter i PRODAT" och mot UTILTS §3.7.
- Alla maskinella kontroller ger 0 fel: länkar, R/D/O, nivåer, LUCKA-poster och exempel i handboken.

## Vad som inte intygas

- **LUCKA-rader (1 511):** de är inte styrkta till 100 %. Ungefär 450 av dem har delvis stöd i källan. Bygg enligt det tillfälliga valet och se LUCKLISTA.md.
- **Okopplade provfall (cirka 4 100):** de saknar uttrycklig koppling till en regel, men det står vad de prövar. Detta hindrar inte bygget.
- **Öppna frågor till Svenska kraftnät och Ei:** se LUCKLISTA.md och `../beslut/BREV_*`.
- **Ägarbeslut som återstår:** L-1a3 (start för energidelning), L-1a6 (92xxx-id), L-J1 (ESCO-data efter tillståndets slut) och L-J2 (bevarandetider).
- **Rättelser att begära hos Ediel:** K-01 till K-06.
