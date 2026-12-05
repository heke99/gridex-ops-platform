# Regelmatris v53

v53 är v52 med den slutliga beslutstabellen från 2026-12-05 införd ([../beslut/BESLUTSTABELL_v53.tsv](../beslut/BESLUTSTABELL_v53.tsv)). Omgång 7 för in det som stängts genom svaren på de 38 frågorna. v52 är inte ändrad.

| Fil | Innehåll |
|---|---|
| `Ediel_regelmatris_Gridex_OPS_v53.xlsx` | v52 med omgång 6 och 7. Fliken **Beslut 2026-12-05** har alla 152 poster. Loggfliken heter **Rättningar v53** och innehåller omgång 1–7. |
| `rattningar_v53.csv` | Samma logg som fliken, med kolumnen Omgång. |
| `oppna_fragor_v53.csv` | De 30 frågorna i `../beslut/BREV_slutliga_fragor.md` (24 till Svenska kraftnät, 3 till Ei och 3 till jurist), med tabell-ID, brevfrågans nummer och tillfälligt driftval. |
| `Cheat_sheet_Ediel_Gridex_OPS_v53.md` | Lathunden, med de regler som har vänts. |
| `KONTROLL_v53.md` | Kontroller, utfall och SHA-256. |

I matrisens celler står en av tre märkningar:

- "Beslut 2026-12-05 (ID)": frågan är stängd genom beslut.
- "Beslut 2026-12-05 (ID, härlett)": frågan är stängd genom härledning ur källan (omgång 7).
- "Enligt källa (ID)": källan avgör frågan.
- "ÖPPEN FRÅGA (ID, till Svk/Ei/jurist). Tills vidare: …": frågan är öppen, och texten anger det tillfälliga driftvalet.

ID:t går att slå upp i fliken Beslut 2026-12-05. Ingen cell har kvar märkningen "Eget beslut — avviker".

Bygghandboken i `bygghandbok/` sköts separat.
