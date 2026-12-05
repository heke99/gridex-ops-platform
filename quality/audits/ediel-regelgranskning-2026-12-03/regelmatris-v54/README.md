# Regelmatris v54

v54 är v53 rensad till byggflikar. Flikar med historik, kodobservationer och innehåll utanför scope ligger i en separat arkivfil, liksom sammanslagna navigeringsflikar, borttagna kolumner och borttagna rader. v53 är inte ändrad.

v54 är byggd i tre omgångar. Omgång 2 rättar fynden i `kontroll/GRANSKNING_v54.md`: kolumner med krav är återställda, kodflikar och 681 rader utanför DDQ/DGI är arkiverade och Start här pekar på byggflikar i v54. Omgång 3 rättar fynden i `kontroll/GRANSKNING_v54_omg2.md`: Krav från kodflikar har ett krav per rad med utfall och utan masterplan och kodlänkar, ytterligare 448 rader för S01/S04/S06/S08 och 7 356 naturgasrader (senare etapp) är arkiverade, och 47 kolumner med kodutfall är flyttade till arkivet.

| Fil | Innehåll |
|---|---|
| `Ediel_regelmatris_Gridex_OPS_v54.xlsx` | 481 byggflikar i byggordning, bland dem **Krav från kodflikar** med krav ur arkiverade kodflikar (ett krav per rad, med utfall, källa och länk till byggflik). Fliken **Ändringar v54** loggar varje ändring med omgång. Länkar till arkivet står som text: "Arkiv: <flik>". |
| `Ediel_regelmatris_Gridex_OPS_v54_arkiv.xlsx` | 539 flikar som inte är byggflikar. **Arkivregister** visar klass, omgång, skäl och var raderna hamnat. **Borttagna kolumner** innehåller kolumner utan krav (kodutfall, kodbevis, SHA-256, provgränser). **Borttagna rader** innehåller rader som bara gäller S01, S04, S06, S08, stödtjänster, nätägarens egna sändningar eller naturgas (senare etapp), samt de gamla raderna på Start här. |
| `flyttlista_v54.tsv` | Varje arkiverad flik, flyttad eller arkiverad rad och borttagen eller återställd kolumn, med omgång. |
| `bygghandbok/` | Kopia av v53-handboken. Hänvisningar till arkiverade flikar har prefixet "Arkiv: ". |
| `Cheat_sheet_Ediel_Gridex_OPS_v54.md` | Lathunden, med samma rättning. |
| `KONTROLL_v54.md` | Antal flikar, rättningar per fynd, kontrollutfall och SHA-256. |
| `kontroll/GRANSKNING_v54.md` | Den oberoende granskningen av omgång 1. |
| `kontroll/GRANSKNING_v54_omg2.md` | Den oberoende granskningen av omgång 2. |

Märkningarna i cellerna ("Beslut 2026-12-05 (ID)", "Enligt källa (ID)", "ÖPPEN FRÅGA …") är desamma som i v53. Se `../regelmatris-v53/README.md`.
