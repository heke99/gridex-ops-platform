# Regelmatris v57 (omgång 22)

Omgång 22 rättar två punkter som stod kvar efter omgång 21 (v56): de 15 undantagsraderna i A-6 och fält 316 utanför Z14/Z15. Allt är dokumentarbete: ingen produktionskod och ingen sändning.

Status: **väntar på granskning** (`last: false` i `EXPORT_v57.json`). Bygger på v56, som granskas i PR #1366.

## Filer

| Fil | Innehåll |
|---|---|
| `regler_v57.jsonl.gz` | Matrisen. Samma fält som v56 plus `andringar_v57`. Samma antal rader som v56. |
| `regler_v57_utanfor.jsonl.gz` | Arkivet UTANFÖR, oförändrat. |
| `regler_v57_meta.json` | Metadata. |
| `ANDRINGAR_v57.tsv` | En ändringspost per rad och fält med fynd, motiv, källa och citat. |
| `KONTROLL_v57.md` | Kontroller, räknetal, rader per fynd och de 316-rader som inte ändrats. |
| `EXPORT_v57.json` | Versions-id, indata och sha256 per fil. |
| `bygg_v57.py` | Bygget. Läser v56 (sha256 kontrolleras) och återanvänder hjälpfunktionerna i `../regelmatris-v56/bygg_v56.py`. |

Bygg om från repots rot: `python3 -I quality/audits/ediel-regelgranskning-2026-12-03/regelmatris-v57/bygg_v57.py`.

## Rättelser

| Fynd | Rader | Åtgärd |
|---|---|---|
| U-1 | 10 | Raderna för profilen i fält 312 (`P-DE-043-16`, `P-DE-099-16`, `AP-PRODAT-UNH0057`, `Z03C/Z04C/Z09B-F-312`, `Z15V/Z15VH/Z15C/Z18V-F-312`) har bara 26.A som källa men beskrev också E2SE7A. De innehåller nu bara 26.A-delen (E2SE6A), slutar 2027-03-31 och hänvisar till 27.A-raden som gäller därefter (`P27-PF-<variant>-312`, `P27-AP-UNH0057`, `V55-D35-KVITTENS-APERAK-SAND`). Inga nya rader behövs. |
| U-2 | 5 | `RP-06`, `Z09FG-F-REQUEST`, `E34-SUPPLIER-BANKRUPTCY-SEPARATE-SVAR`, `V43-S02-F07` och `V49-PRO-R-FORM-G` gäller enligt texten i båda utgåvorna. Matrisens 26.A- och 27.A-rader för de berörda fälten (tryckt status, sändkrav och format) är jämförda och lika. Raderna har fått utgåvan "26.A r4 + 27.A r1" och 27.A-citat. |
| F316-R | 164 | Fält 316 där fältet är R i varianten: "Ingen kontroll, varken …" är ersatt med M2:s text (kontroll frivillig, ERC 41 med A904 316 tillåtet, positiv APERAK också tillåten). |
| F316-D | 6 | Fält 316 där fältet är D (`Z06E/Z09E/Z09B/Z09D/Z09F/Z09G-F-316`): N04:s text. Ouppfyllt villkor ger ingen negativ APERAK; uppfyllt villkor tillåter 41/42 med A904 316. |

71 rader för fält 316 har kvar "Ingen kontroll", eftersom fältet inte används i varianten (utelämna, falskt D, register 2+, O-kopia). Sådana fält ger aldrig negativ APERAK (N05). Fördelningen står i `KONTROLL_v57.md`.

## Begränsningar

- Källdokumenten finns inte i repot. U-2 bygger på jämförelse mellan matrisens egna rader, inte på en ny läsning av P 27.A r1.
- v57 förutsätter v56. Mergas v56 med ändringar ska v57 byggas om.
