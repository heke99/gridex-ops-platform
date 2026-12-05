# Regelmatris v52 — arbetsversion 2

Rättad version av användarens `Ediel_regelmatris_Gridex_OPS_v51.xlsx` (v51 är orörd). Underlag: granskningen i [../granskning-regelmatris-v51/](../granskning-regelmatris-v51/).

| Fil | Innehåll |
|---|---|
| `Ediel_regelmatris_Gridex_OPS_v52.xlsx` | v51 + rättelser, ifyllda kolumner, nya kolumner och rader. Ny flik **Rättningar v52** med en rad per ändrad cell |
| `rattningar_v52.csv` | samma logg som fliken: flik, cell, regel-ID, gammalt värde, nytt värde, typ, fynd-ID, källa med sida och citat |
| `oppna_fragor_v52.csv` | frågor som källorna inte besvarar, med fält, scenario och källversion; står också i de berörda cellerna som "ÖPPEN FRÅGA" |
| `Cheat_sheet_Ediel_Gridex_OPS_v52.md` | rättad lathund |

**Läge:** 28 839 loggade ändringar i två omgångar. Omgång 1 (12 823): fel och motsägelser; PRODAT; kuvert, CONTRL och kanaler; frister; UTILTS. Omgång 2 (16 016): provflikarna för Z01–Z10 och för energitjänsteföretag, energidelning och S02; mottagarkontroller med exakta villkor och felkoder; AI/BI-prov; kvittenskorrelation; Fältuppslag synkroniserad med basen; SG16; alla 22 grå fält; fristkolumner i ytterligare 11 flikar; tidsserieprodukt i 12 UTILTS-flikar. Kontroll efter körning: alla ändrade celler finns i loggen (kolumnen Omgång anger vilken), inga länkar förlorade. Täckningen per omgång 2-del står i `tackning2_*.tsv`.

**Kvar innan v52 räknas som klar:** mottagarkontrollerna i UTILTS-flikarna (76 texter) och de stora UTILTS-fältflikarna för S01–S08/E31/E74 rad för rad; en ny synkronisering av Fältuppslag efter omgång 2; oberoende kontroll av varje ändring mot källan; därefter bygghandboken.
