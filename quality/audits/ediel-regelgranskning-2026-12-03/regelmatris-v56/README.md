# Regelmatris v56 (omgång 21)

Omgång 21 bygger på den låsta v55 (`regelmatris-v55-omg20-271b3b3921d6`) och för in ägarbesluten 2026-12-10 Ä4 och Ä12 (`../regelmatris-v55/AGARBESLUT_v55.md`), avvikelserna från spår 6a och 6b och granskarnas icke rättade punkter ur `../regelmatris-v55/GRANSKNING_v55.md`. Källan vinner; det som inte gick att rätta ur repot står i `GRANSKNING_v56.md`. Allt är dokumentarbete: ingen produktionskod och ingen sändning.

Versions-id: `regelmatris-v56-omg21-8c72e1f31b3e`. Status: **låst** (`last: true` i `EXPORT_v56.json`). Alla automatiska kontroller: **OK** (se `KONTROLL_v56.md`).

## Filer

| Fil | Innehåll |
|---|---|
| `regler_v56.jsonl.gz` | Matrisen, en post per rad (49914 rader). Samma fält som v55 plus `andringar_v56`. |
| `regler_v56_utanfor.jsonl.gz` | Arkivet UTANFÖR (3991 rader), oförändrat från v55. |
| `regler_v56_meta.json` | Metadata och fältbeskrivning. |
| `ANDRINGAR_v56.tsv` | En ändringspost per rad och fält med fynd-id, före, efter, motiv, källa och citat (177 poster). |
| `KONTROLL_v56.md` | De automatiska kontrollerna och räknetalen. |
| `GRANSKNING_v56.md` | Vad som är rättat per punkt, och vad som inte gick att rätta. Skrivs för hand. |
| `AGARBESLUT_v56.md` | Ägarbesluten som omgång 21 för in och de punkter som står kvar för ägaren. Skrivs för hand. |
| `EXPORT_v56.json` | Export med versions-id, bas och sha256 per fil. |
| `bygg_v56.py`, `v56_rattelser.py`, `v56_kontroller.py` | Bygget, rättelserna i omgång 21 och kontrollerna. |

Bygg om från repots rot: `python3 -I quality/audits/ediel-regelgranskning-2026-12-03/regelmatris-v56/bygg_v56.py`; `--kontrollera` bygger till en temporär katalog och jämför med de incheckade filerna (prövas av `__tests__/ediel-regelmatris-v56-export.test.ts`). Exporten märks `last: true` bara med `--last`, efter godkänd granskning; då läggs den också under `quality/sources/ediel-regelmatris-v56/`.

Import av v55: `bygg_v56.py` lägger `../regelmatris-v55` och den egna katalogen först i `sys.path` och importerar `v55_gemensamt`, `v55_rattelser` och `v55_granskning` därifrån. Ingen `PYTHONPATH` behövs, och `python3 -I` (som ignorerar `PYTHONPATH`) fungerar. v55-skripten måste ha den låsta exportens sha256, annars stoppar bygget.

## Ändrade rader per fynd

| Fynd | Rader | Poster | Åtgärd |
|---|---|---|---|
| Ä4 | 2 | 7 | Ägarbeslut 2026-12-10 (Ä4): Z04A-BILAT-CLARIFICATION delas i anvisning till och med 2027-06-30 och sistahand från 2027-07-01. |
| Ä12 | 13 | 27 | Ägarbeslut 2026-12-10 (Ä12): områdesprövningen av fält 260 för anvisad leverantör gäller även april–juni 2027; "tas alltid emot" och B4-grunden rättade. |
| 6B-01 | 9 | 23 | Saknat fält 313 (BGM/4343) i UTILTS är inget fel: ingen avvisning och ingen 41/313 (T 24.A r7 §2.2 s. 18; Svk4; V33-AK-HEAD-313-ABSENT). |
| 6B-02 | 6 | 6 | Citatet för fält 502 (MKS/C332/3496) avsåg fält 202; bytt mot citat för 502. |
| 6B-03 | 26 | 51 | Avhugget citat för fält 312 och UNH/S009-element utan fältnummer; citatet är fullständigt och gäller bara 0057/312. |
| 6B-04 | 4 | 19 | Fält 513: kodlistan E17–E20 står i U Bilaga 1 s. 127 (som i FK-U-F-057-1-06); "ingen kodkontroll" rättad. |
| 6B-05 | 2 | 10 | Fält 309: kodlistan E26, E27, E28 står i U Bilaga 1 s. 128; "ingen kodkontroll" rättad. |
| 6B-06 | 1 | 1 | V33-AK-HEAD-313-WRONG: citatet avsåg APERAK:s huvud; citat för 313 (AB, NA) och INCORRECT DATA tillagt. |
| 6B-07 | 1 | 1 | E14: citat ur U Bilaga 2 (E10 och E50) tillagt. |
| 6A-01 | 2 | 4 | BD-01 och Svk13: kalla_dokument och kalla_sida stämmer med citatet (T 24.A r7, P 26.A r4). |
| 6A-02 | 1 | 2 | R-Z13V-X-001: inaktuell text om kodens deadlineSource struken ur regeln. |
| C-1 | 2 | 11 | Mottagningsraderna för APERAK-versionen 2027-04-01–04-14 hade sändtext i kolumnerna. |
| C-4 | 2 | 10 | VE-02 delad: ellagen 6 kap. 3 och 3 a §§ till och med 2026-12-31, elmarknadslagen 10 kap. 3–4 §§ från 2027-01-01. |
| C-5 | 1 | 2 | DGI-PROFILE: avkortat förväntat beteende och testfall skrivna ut i sin helhet. |
| D-5 | 1 | 2 | FK-AP-PRODAT-UNH0057 slutar 2027-03-31 och har utgåvan 26.A r4; 27.A täcks av P27-AP-UNH0057. |
| D-9 | 1 | 1 | V48-U02: sakerhet_grund anger ägarbeslutet 2026-12-10 (Ä13), granskare E:s E-4. |

