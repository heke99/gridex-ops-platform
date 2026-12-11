# Regelmatris v57 (omgång 22)

Omgång 22 bygger på den låsta v56 (`regelmatris-v56-omg21-8c72e1f31b3e`). Den lägger in fältkatalogens 37 avvikande celler (`quality/sources/ediel-faltkatalog-v57/FALTKATALOG_LUCKOR_v57.json`), ägarbesluten M-01 (2026-12-11), Z09B (rättningsplanen steg 3) och G2-DGI-HOLD (E50), beläggen för M-03, M-04 och M-05 och de öppna frågorna till Svk/Ediel (M-01:s grundfråga och M-08, varav E22). Källan vinner; det som inte gick att belägga står i `GRANSKNING_v57.md`. Allt är dokumentarbete: ingen produktionskod, ingen regelgenerering och ingen sändning.

Versions-id: `regelmatris-v57-omg22-7d8af7263091`. Status: **låst** (`last: true` i `EXPORT_v57.json`). Alla automatiska kontroller: **OK** (se `KONTROLL_v57.md`).

## Filer

| Fil | Innehåll |
|---|---|
| `regler_v57.jsonl.gz` | Matrisen, en post per rad (49965 rader). Samma fält som v56 plus `andringar_v57`. |
| `regler_v57_utanfor.jsonl.gz` | Arkivet UTANFÖR (3991 rader), oförändrat från v56. |
| `regler_v57_meta.json` | Metadata och fältbeskrivning. |
| `ANDRINGAR_v57.tsv` | En ändringspost per rad och fält med fynd-id, före, efter, motiv, källa och citat (68 poster). |
| `KONTROLL_v57.md` | De automatiska kontrollerna och räknetalen. |
| `GRANSKNING_v57.md` | Diffrapporten: varje ändrad rad med källa, källdokumentens sha256 och citatkontrollen. Skrivs för hand. |
| `EXPORT_v57.json` | Export med versions-id, bas och sha256 per fil. |
| `bygg_v57.py`, `v57_rattelser.py` | Bygget med kontrollerna och ändringarna i omgång 22. |

Bygg om från repots rot: `python3 -I quality/audits/ediel-regelgranskning-2026-12-03/regelmatris-v57/bygg_v57.py`; `--kontrollera` bygger till en temporär katalog och jämför med de incheckade filerna (prövas av `__tests__/ediel-regelmatris-v57-export.test.ts`). `--last` märker exporten `last: true` och lägger den under `quality/sources/ediel-regelmatris-v57/`. v57 importerar inga v55- eller v56-skript; basen är den låsta v56-filen.

Regelgeneratorn körs inte mot v57 i denna omgång och `lib/ediel/rules` är oförändrad; det görs i ett eget steg efter två granskare.

## Ändrade rader per fynd

| Fynd | Rader | Poster | Åtgärd |
|---|---|---|---|
| KAT | 37 | 37 | Fältkatalogens 37 avvikande celler (FALTKATALOG_LUCKOR_v57.json, kalla = matris-logg) som egna rader: KÄLLA (källbelagd) där källans tabell ger värdet, annars HÄRLEDD. |
| M-01 | 5 | 5 | Ägarbeslut 2026-12-11: PRODAT-APERAK SG4 tar emot båda RFF-ordningarna och sänder Z07→LI. Grundfrågan ÖPPEN. |
| M-03 | 1 | 1 | SISTAHAND-Z04A-FONSTER: citatet är radens regeltext (ägarbeslut), inte källcitat; märkt i raden. |
| M-04 | 5 | 8 | Källcitat ifyllda för Svk31 (S02) och P-29 (Z05H); E31, E40 och U-07-B71058C märkta som Gridex-krav. |
| M-05 | 4 | 4 | Z02 fält 209: saknat fält ger ERC 41, fel innehåll ERC 42 (P §2.2 s. 17 och §3.3 s. 93); belägg i raderna. |
| Ä-Z09B | 2 | 2 | Ägarbeslut (rättningsplanen steg 3, godkänd 2026-12-07): Z09B kräver månadsstart utom vid återställning och efter sen Z04. |
| Ä-DGI | 2 | 2 | Ägarbeslut M-06 (2026-12-11): E66 från DGI utan uppdrag som täcker period och giltighet ger E50; väntande uppdrag ger intern hållning, därefter bearbetning eller E50. |
| ÖPPEN | 9 | 9 | Frågor till Svk/Ediel (M-08, varav E22) som LUCKA-rader med frågetext; inga svar. |

