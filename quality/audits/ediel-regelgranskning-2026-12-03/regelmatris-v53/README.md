# Regelmatris v53

v53 är v52 med den slutliga beslutstabellen från 2026-12-05 införd ([../beslut/BESLUTSTABELL_v53.tsv](../beslut/BESLUTSTABELL_v53.tsv)). v52 är inte ändrad.

| Fil | Innehåll |
|---|---|
| `Ediel_regelmatris_Gridex_OPS_v53.xlsx` | v52 med omgång 6. Ny flik **Beslut 2026-12-05** med alla 149 poster. Loggfliken heter nu **Rättningar v53** och innehåller omgång 1–6. |
| `rattningar_v53.csv` | Samma logg som fliken, med kolumnen Omgång. |
| `oppna_fragor_v53.csv` | Frågor som ska till Svenska kraftnät, Ei eller jurist, med tillfälligt driftval. |
| `Cheat_sheet_Ediel_Gridex_OPS_v53.md` | Lathunden, med de regler som har vänts. |
| `KONTROLL_v53.md` | Kontroller, utfall och SHA-256. |

I matrisens celler står en av tre märkningar:

- "Beslut 2026-12-05 (ID)": frågan är stängd genom beslut.
- "Enligt källa (ID)": källan avgör frågan.
- "ÖPPEN FRÅGA (ID, till Svk/Ei/jurist). Tills vidare: …": frågan är öppen, och texten anger det tillfälliga driftvalet.

ID:t går att slå upp i fliken Beslut 2026-12-05. Ingen cell har kvar märkningen "Eget beslut — avviker".

Bygghandboken i `bygghandbok/` sköts separat.
