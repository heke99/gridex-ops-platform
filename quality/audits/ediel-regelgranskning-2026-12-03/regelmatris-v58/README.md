# Regelmatris v58 (omgång 23)

Omgång 23 rättar granskare B:s fynd B-1–B-6 i v57. Allt är dokumentarbete: ingen produktionskod och ingen sändning.

Status: **väntar på granskning** (`last: false` i `EXPORT_v58.json`). Bygger på v57 och v56 i samma PR (#1370).

## Filer

| Fil | Innehåll |
|---|---|
| `regler_v58.jsonl.gz` | Matrisen. Samma fält som v57 plus `andringar_v58`. Samma antal rader. |
| `regler_v58_utanfor.jsonl.gz` | Arkivet UTANFÖR, oförändrat. |
| `ANDRINGAR_v58.tsv` | En ändringspost per rad och fält med fynd, motiv, källa och citat. |
| `KONTROLL_v58.md` | Kontroller, räknetal, hur A-6-urvalet omprövades och luckornas storlek. |
| `EXPORT_v58.json` | Versions-id, indata och sha256 per fil. |
| `bygg_v58.py` | Bygget. Läser v57 (sha256 kontrolleras) och v56 (för att återställa B-2-texten). |

Bygg om från repots rot: `python3 -I quality/audits/ediel-regelgranskning-2026-12-03/regelmatris-v58/bygg_v58.py`.

## Rättelser

| Fynd | Åtgärd |
|---|---|
| B-1 | Mönstret för annan källa i A-6 träffade "Bilaga" (`lag`) och "KÄLLBELAGT" (`AGT`). Med rättat mönster, och med radens källkolumner medräknade, fick 21 rader slutdatum 2027-03-31. Rader som A-6 gav slutdatum fast de har annan källa än PRODAT, till exempel Elmarknadshandboken, T 24.A eller TGT/AGT, har fått öppet slut igen. `AP-PRODAT-A204` och `BYGG-AP-P-02` fick utgåvan "26.A r4 + 27.A r1" efter jämförelse med `P27-AP-A204`. Av granskarens 40 rader i B-1-listan fick 19 slutdatum. Övriga citerar 27.A eller en annan källa i sina källkolumner, eller anger själva båda perioderna. |
| B-3 | Urvalet läser nu också källkolumnerna (Källställen, Källsidor, Källhänvisning, Tryckt 26.A/27.A, Bedömt sändkrav, Officiell källa och liknande). Rader som A-6 gav slutdatum fast de citerar P 27.A, med lika tryckt status där den anges och med text som inte är bunden till en utgåva, har fått utgåvan "26.A r4 + 27.A r1" och inget slutdatum. Rader vars tryckta status skiljer, eller vars text är bunden till en utgåva, behåller slutdatumet. Fördelningen står i KONTROLL. |
| B-4 | Täckning från 2027-04-01 räknas bara när en 27.A-rad gäller samma variant och fält (samma huvudtyp när raden saknar variant). Rader utan sådan rad står i en lucka. |
| B-5 | Rader som har en 27.A-rad för samma variant och fält är tagna ur luckorna, bland dem de fem rader för Z04D/Z10M fält 240/320 och `FK-AP-PRODAT-UNH0057` som felaktigt stod i lucka 14. Luckornas antal är omräknade. Två luckor blev tomma och är stängda (INFO). Påståendet i README för v56 om att fält 240 och 320 saknar 27.A-rad stämmer inte. |
| B-2 | `Z09B/Z09D/Z09F/Z09G-F-316` har fått tillbaka texten från v56. Fältet används inte i varianterna och ger aldrig negativ APERAK (N05). `Z06E-F-316` och `Z09E-F-316` (sändkrav R) har R-texten. |
| B-6 | `FT-16`, `FT-16-GRIDEX`, `V29-S19-21`, `SENERGI-K-Z13S-Z03`, `ENERGI-QUARTER` och `V48-U11-SVAR` har giltig_fran 2027-04-01. `BD-05` och `KRAV-09923FF-SVAR` är inte ändrade: de daterar S19 i texten, och den allmänna regeln i `BD-05` gäller före april. |

## Begränsningar

- Källdokumenten finns inte i repot. Omprövningen bygger på radernas egna källkolumner och på jämförelser mellan matrisens rader.
- 33 rader har bara 26.A som källa men anger själva båda perioderna med datum, till exempel "E2SE6A från 2026-04-01 och E2SE7A från 2027-04-01". De säger inte emot sig själva och är inte ändrade.
- B-7, som granskaren angav som notering utanför uppdraget, ingår inte.
