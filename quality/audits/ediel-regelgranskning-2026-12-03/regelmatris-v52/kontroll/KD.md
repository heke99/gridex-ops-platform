# Kontroll KD — omgång 3 (andringar3: R4_01–R4_04, UTILTS)

Kontrollant: KD. Jag har inte ändrat Excel, ändringsfilerna eller repot.
Underlag: `andringar3/R4_*.tsv`, loggen `rattningar_v52.csv` (Omgång = 3; alla 2 706 loggrader matchar ändringsfilerna 1:1), exporten `v52c/sheets/`, U 25-A-5 (`att/97210ae7…`), T 24.A rev 7 (`kat/T24A7_att.txt`).
Sidnumrering: raden "Sida N av 135" i textfilen är sidfoten, så text som står före den raden ligger på sida N. Jag kontrollerade regeln mot innehållsförteckningen: Bilaga 1 börjar på s. 121.
Felrader: `kontroll/KD.tsv` innehåller 3 OSÄKER och 0 FEL.

## Antal kontrollerade ändringar per fil

| Fil | Ändringar | Distinkta grupper | FEL | OSÄKER |
|---|---:|---:|---:|---:|
| R4_01 (Mottagarens kontroll, fyra fältflikar) | 1 094 | 490 (värde+källa); 408 grupper fält×variant×status | 0 | 0 |
| R4_02 (Roll för elhandel och ESCO, fyra fältflikar) | 1 098 (4 ADDCOL + 1 094 SET) | 14 | 0 | 0 |
| R4_03 (S01-flikar, prognos/bud, Segmentfält, Kvittenskoder) | 474 | 16 | 0 | 1 |
| R4_04 (E66 fältfacit, Segmentfält, Kvittensfält, UR-048) | 40 | 27 | 0 | 2 |
| **Summa** | **2 706** | **≈550** | **0** | **3** |

## Vad jag kontrollerade

### R4_01: mottagarens kontroll
- Varje distinkt kontrolltext jämfördes mot Bilaga 1 (s. 121–128) och Bilaga 2 (s. 130–133). Det gällde koder, format, framtidskontroll, GS1-kontroll och felkoder (E10, E29, E49, E50, E51, E55/E16/E18, E61, E62, E73, E87, E97/E98/E90 och E14).
- Ett skript prövade alla 1 094 rader:
  - A904 är lika med fältnumret.
  - Huvudfälten (311, 312, 202–206, 313, 501, 502, 207, 208, 509) ger "Fel i huvudet". Övriga fält ger fel på transaktionsnivå.
  - Status styr texten: R ger "Saknas fältet: ERC 41", D ger "när villkoret i §3.7 gäller", O och – ger ingen 41, och – ger "Används inte i <typ>".
  - r3-rader har prefixet "Historisk r3 …", r5-rader har det inte.
  - Avvikelserna är bara de avsedda: 226 har ingen kontroll enligt §3.6.12 s. 41, 534 finns bara i r3, 516 i aggregat gäller "när energimängd rapporteras" enligt §3.7.2 s. 61, och 530a i E30/S07 är en öppen fråga.
- Matrisens status per fält och typ stämmer med tabellerna i §3.7.1 (s. 49–52), §3.7.2 (s. 52–61) och §3.7.3 (s. 61–65). Det gäller också sidhänvisningarna "(– i §3.7 s. NN)".
- Sidhänvisningarna stämmer: s. 6, s. 19–20, s. 70, 72, 107, 118, 119, Bilaga 1 s. 121–128 och Bilaga 2 s. 130–133.
- Den öppna frågan om 530a stämmer med källan: §3.7.2 s. 59 anger D för E30, E66 och S07, medan §3.9 s. 96 säger "endast med i E66". Frågan finns också i oppna3_R4.tsv.

### 313 och märkningen "Eget beslut — avviker från U 25-A-5 §3.9 s. 70": märkningen är riktig
- U 25-A-5 §3.9 s. 70: "saknas dataelement markerat med ”R” skickas negativt APERAK". F313 (BGM/4343) är R i alla tabeller i §3.7 och i §3.9 s. 71. Bilaga 1 s. 121 anger 41 när ett obligatoriskt fält saknas.
- U säger inte själv att en utelämnad 313 inte får avvisas. Det enda källan skyddar är koden NA (§3.9 s. 72: "ett meddelande med koden ”NA” får inte avvisas") och kod 5 i 1225.
- Kap. 4 s. 100 ("negativa kvittenser … ska skickas … oavsett om avsändaren har begärt kvittenser") och s. 102 ("Om avsändaren … inte har begärt APERAK-kvittensen så bör mottagaren ändå alltid skicka den kvittensen") handlar om att svara. Ingen av dem säger att en saknad 4343 är tillåten. Stödet för v52-beslutet kommer från T 24.A rev 7 §2.2 s. 18: "En utelämnad begäran om APERAK ska inte behandlas som ett fel." Sidan har jag kontrollerat.
- Raderna följer alltså v52-beslutet, har rätt källa och är korrekt märkta som eget beslut som avviker från U. Detta gäller de 26 cellerna för 313 i R4_01 och E66 fältfacit N20 i R4_04.

### R4_02 och R4_03: rollkolumnen
- Rollmärkningen stämmer med §3.1.3. Avsändare och mottagare för S02, S03, S04, E73, E74, S06, E30, E66 och S07 står på s. 19. E31 (med fotnot 8), E72, S01, S05 och S06 (med fotnot 10) står på s. 20.
- S05 berör elhandelsföretag som mottagare: "Från Balansansvarig → Leverantör".
- S07 berör elhandelsföretag både som avsändare och mottagare: "Från leverantör → Leverantör, Producent, Elanvändare, Balansansvarig".
- ESCO berörs bara av E66 och E73. Det stämmer med §3.1.3 (E66 till Energitjänsteföretag) och §3.3 s. 27 ("UTILTS-Request kan användas av samtliga aktörer som tar emot den begärda meddelandetypen").
- S01 till nätägare, balansansvarig och BSP berör inte elhandel. S08 är märkt som utgången enligt s. 6.

### Utgångna typer och fält
- S08 och fälten 535–538 är märkta som utgångna med källan U s. 6 (25-A-4 och 25.A.3). Det gäller de 48 S08-cellerna i R4_01 och R4_02, de 48 raderna i Segmentfält prognos och bud, de 15 raderna i Segmentfält objekt, aggregat och avräkning, samt Kvittensfält prognos och bud 45–46. Allt stämmer.
- Märkningen "S06 har inte tagits i bruk (s. 19–20)" stämmer med fotnot 7 och 10.

### R4_04: E66 fältfacit
- 20 utfall kontrollerades mot Bilaga 1, Bilaga 2 och §3.6.11, §3.6.19, §3.7.2 och §3.9 s. 73. 18 är riktiga och 2 är OSÄKER (se KD.tsv). Fyra öppna frågor (rad 10, 17, 18 och 23) har rätt källa och finns i oppna3_R4.tsv.

## Steg 2 och 3: krockar och förstörda värden
- Inget tidigare riktigt värde har förstörts. De gamla cellerna i R4_01 var allmänna formuleringar, 76 distinkta, utan egna källcitat.
- En följdkrock med en flik utanför R4: `S02 prognoskombinationer` (0782, t.ex. V36-S02-KOMB-003) säger fortfarande "Mottagning: ÖPPEN FRÅGA" om negativ S02-energi. R4_03 (Svenska prognos- och budflöden I14) stänger samma fråga. Ändringen i I14 bör följas upp i 0782.

## Vad jag inte hann med
- Jag kontrollerade inte S01-flikarnas rader mot Tidsserieprodukter_20260928.xls. R4_03 ändrar där bara rollkolumnen, med samma text på alla 396 rader, och rolltexten har jag kontrollerat.
- Jag sökte inte igenom alla 1 018 flikar efter motstridiga rollmärkningar. Jag sökte bara efter 313 och E97/E98.
