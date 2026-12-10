# Regelmatris v56 (omgång 21)

Omgång 21 rättar granskare A:s fynd A-1–A-10 i regelmatris v55 (granskningen av omgång 20). A-11 och A-12 är noteringar och ingår inte. Allt är dokumentarbete: ingen produktionskod och ingen sändning.

Status: **väntar på granskning** (`last: false` i `EXPORT_v56.json`). Versions-id och räknetal står i `EXPORT_v56.json` och `KONTROLL_v56.md`.

## Filer

| Fil | Innehåll |
|---|---|
| `regler_v56.jsonl.gz` | Matrisen, en post per rad. Samma fält som v55 plus `andringar_v56`. |
| `regler_v56_utanfor.jsonl.gz` | Arkivet UTANFÖR, oförändrat från v55. |
| `regler_v56_meta.json` | Metadata. |
| `ANDRINGAR_v56.tsv` | En ändringspost per rad och fält: rad-id, fynd-id, fält, före, efter, motiv, källa och citat. Nya rader har fältet `ny rad`. |
| `KONTROLL_v56.md` | De automatiska kontrollerna, räknetal och utfall per fynd. |
| `EXPORT_v56.json` | Versions-id, indata och sha256 per fil. |
| `bygg_v56.py` | Bygget. Läser v55 (sha256 kontrolleras), för in rättelserna, kör kontrollerna och skriver bara om alla är OK. Samma indata ger samma utdata. |

Bygg om från repots rot: `python3 -I quality/audits/ediel-regelgranskning-2026-12-03/regelmatris-v56/bygg_v56.py`.

## Rättelser

| Fynd | Åtgärd |
|---|---|
| A-1 | Fem Z06F-rader med fält 217 (`P26-R4-E2SE6A-Z06F-6f240648b982`, `-5f9bae5ba9b7`, `-8369f0136eaa`, `-4f05eca86446`, `-07cb4af96220`) har fått M1:s förbehåll: syntaxfelet i 7111 ger negativt CONTRL för hela utbytet, så ERC 41 för 217 nås inte. |
| A-2 | `V16-VÄRDE-04`: `{felposition_i_7111}` definieras som formatfel med negativt CONTRL, i linje med M1. |
| A-3 | 18 rader för fält 316 i Z14/Z15 (PF-, P27-PF-, P27-E2SE7A-Z14V/VH och -ED-raderna): "Ingen kontroll …" ersatt med M2:s text (kontroll frivillig, 41/316 tillåtet). Övriga 316-rader med samma text (andra huvudtyper) är inte ändrade; att föra M2 dit är ägarens avgörande. |
| A-4 | `FK-U-F-057-1-05/E66` och `U-F-057-1-05/E66`: "ensamt referensfel" avgränsat till ett omatchat men formellt korrekt referensvärde; saknat fält ger 41 och innehåll som hindrar inläsning 42. Läsningen är granskarens; U §3.6.12 finns inte i repot. |
| A-5 | `P-F-003/Z01`–`Z18` (13 rader, från 2027-04-01): aktuell profil E2SE7A, utgåva 27.A r1, citat ur P 27.A r1 s. 8 och 42; mottagning av E2SE6A till och med 2027-04-14 enligt BD-01, N27-11 och V55-D35-KVITTENS-MOTTAG. |
| A-6 | KÄLLA- och HÄRLEDD-rader med bara 26.A som källa, utan utgåva och slutdatum: slutdatum 2027-03-31 och utgåva 26.A r4. Har fältet en 27.A-rad (samma huvudtyp och fält) står den i motivet; annars står täckningen från 2027-04-01 som lucka `V56-LUCKA-27A-*` (en per flik med minst 5 rader, övriga i en gemensam lucka). Rader som andra fynd ändrat, och rader vars text själv anger vad som gäller från 27.A, ingår inte (listan står i KONTROLL). |
| A-7 | Rader med utgåvan "26.A r4 + 27.A r1" i Z06-kombinationerna, Z04D/Z10M-fälten och FK-AP-PRODAT: matrisens egna 26.A- och 27.A-rader för samma fält är jämförda (tryckt status, sändkrav och format; för APERAK format, fältväg och källställe). Är de lika läggs 27.A-raden och dess citat till; annars gäller raden bara 26.A till och med 2027-03-31 med lucka (fält 240 och 320 i Z04D/Z10M saknar 27.A-rad). |
| A-8 | 41 S19-rader (Marknadsfält energidelning, `ENERGI-Z14S`, `V48-B09`, `V48-B09-SVAR`): giltig_fran 2027-04-01 och utgåva 27.A r1. Flera av dem citerar bara 26.A, vilket inte rättas här. |
| A-9 | `P27-PF-Z04A-260` delad: grundkravet och mottagningen enligt Svk5 gäller 2027-04-01–2027-06-30, och sistahandsprövningen gäller i den nya raden `P27-PF-Z04A-260-FRAN-2027-07-01` från 2027-07-01. |
| A-10 | `FK-P27-PF-Z04A-260` och `Z04AZ25-K-F260-CONTENT` skiljer rollbrist (ingen avvisning till och med 2027-06-30, ERC 42/A904 260 från 2027-07-01) från saknat fält 260 och okänt eller ogiltigt områdes-id (ERC 41 respektive 42 med A904 260). |

## Begränsningar

- Källdokumenten finns inte i repot. A-6 och A-7 vilar på matrisens egna rader och citat, inte på en ny läsning av P 27.A r1.
- Luckorna `V56-LUCKA-27A-*` är öppna och prövas i steg 7 mot P 27.A r1.
- Granskning krävs innan exporten låses (`--last`).
