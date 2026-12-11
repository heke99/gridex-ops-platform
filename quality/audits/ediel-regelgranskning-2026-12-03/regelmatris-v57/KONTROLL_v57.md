# Kontroll av regelmatris v57 (omgång 22)

Rapporten skrivs av `bygg_v57.py`. Den ändras inte för hand. Bygget skriver ingenting om någon kontroll är FEL.

## Bas

Den låsta v56 (`regelmatris-v56-omg21-8c72e1f31b3e`) under `quality/sources/ediel-regelmatris-v56/`, med sha256 enligt `EXPORT_v56.json`. Bygget kräver att v56 läst och skriven igen blir byte för byte densamma innan ändringarna i omgång 22 görs.

## Automatiska kontroller

| Kontroll | Villkor för fel | Antal fel | Utfall |
|---|---|---|---|
| `unika_id` | två rader med samma id | 0 | OK |
| `samma_falt_i_alla_rader` | rad med andra fält eller annan ordning än första raden | 0 | OK |
| `v56_rader_finns_kvar` | rad i v56 som saknas i v57 | 0 | OK |
| `ingen_andring_utan_post` | fält i en v56-rad som ändrats utan ändringspost | 0 | OK |
| `nya_rader_har_post` | ny rad utan posten (ny rad) | 0 | OK |
| `varje_post_har_kalla_och_fynd` | ändringspost utan källa, citat, motiv eller fynd-id | 0 | OK |
| `andringar_v57_stammer` | rad vars andringar_v57 inte är fynd-id:n i dess poster | 0 | OK |
| `sakerhet_tillaten` | okänd säkerhet | 0 | OK |
| `kallkategori_stammer` | kallkategori stämmer inte med säkerhet och källfält | 0 | OK |
| `kalla_harledd_har_citat` | ny eller ändrad KÄLLA- eller HÄRLEDD-rad utan dokument, sida och citat | 0 | OK |
| `kat_37_celler` | KAT-cell som saknar rad eller har fel säkerhet, status eller värden | 0 | OK |
| `oppna_fragor_har_fragetext` | ny LUCKA-rad utan "ÖPPEN fråga" och frågetecken, eller utan hantering ÖPPEN | 0 | OK |
| `beslut_har_datum` | ny BESLUT-rad utan datum i sakerhet_grund | 0 | OK |

## Räknetal

| Säkerhet | v56 | v57 | Skillnad |
|---|---|---|---|
| BESLUT | 76 | 80 | +4 |
| GRIDEX | 963 | 963 | +0 |
| HÄRLEDD | 7600 | 7604 | +4 |
| INFO | 4383 | 4383 | +0 |
| KÄLLA | 31728 | 31761 | +33 |
| LUCKA | 8 | 18 | +10 |
| PROV | 5156 | 5156 | +0 |
| **Summa** | **49914** | **49965** | **+51** |

Nya rader: 51. Ändrade v56-rader: 14. Ändringsposter: 68.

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

